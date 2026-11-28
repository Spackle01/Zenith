//! Bounded NDJSON async stdio server loop for `zenith-backend`.

use crate::dispatch::{BackendState, RpcRequest, RpcResponse};
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{Semaphore, mpsc};

const MAX_INFLIGHT_REQUESTS: usize = 64;
const OUTBOUND_QUEUE_CAP: usize = 256;

/// Run the persistent NDJSON RPC server until stdin hits EOF cleanly.
pub async fn run_stdio_server() -> anyhow::Result<()> {
    let state = Arc::new(BackendState::default());
    let sem = Arc::new(Semaphore::new(MAX_INFLIGHT_REQUESTS));
    let (tx, mut rx) = mpsc::channel::<String>(OUTBOUND_QUEUE_CAP);

    let writer = tokio::spawn(async move {
        let mut stdout = tokio::io::stdout();
        while let Some(mut line) = rx.recv().await {
            line.push('\n');
            if stdout.write_all(line.as_bytes()).await.is_err() {
                break;
            }
            if stdout.flush().await.is_err() {
                break;
            }
        }
    });

    let stdin = tokio::io::stdin();
    let mut lines = BufReader::new(stdin).lines();
    let mut join_handles = Vec::new();

    while let Some(line) = lines.next_line().await? {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let req: RpcRequest = match serde_json::from_str(trimmed) {
            Ok(r) => r,
            Err(e) => {
                let err_resp = RpcResponse::failure(
                    serde_json::Value::Null,
                    format!("Malformed request JSON: {e}"),
                );
                if let Ok(json_line) = serde_json::to_string(&err_resp) {
                    let _ = tx.send(json_line).await;
                }
                continue;
            }
        };

        let Ok(permit) = Arc::clone(&sem).acquire_owned().await else {
            break;
        };
        let state_ref = Arc::clone(&state);
        let tx_ref = tx.clone();

        join_handles.retain(|h: &tokio::task::JoinHandle<()>| !h.is_finished());
        let handle = tokio::spawn(async move {
            let _permit = permit;
            let resp = match state_ref.dispatch(&req.op, req.params).await {
                Ok(val) => RpcResponse::success(req.id, val),
                Err(err) => RpcResponse::failure(req.id, err.to_string()),
            };
            if let Ok(json_line) = serde_json::to_string(&resp) {
                let _ = tx_ref.send(json_line).await;
            }
        });
        join_handles.push(handle);
    }

    state.close_sessions().await;
    for handle in join_handles {
        let _ = handle.await;
    }
    state.shutdown().await;
    drop(tx);
    let _ = writer.await;
    Ok(())
}
