//! Bounded NDJSON async stdio server loop for `zenith-backend`.

use crate::dispatch::{BackendState, RpcRequest, RpcResponse};
use std::io::{BufRead, Write};
use std::sync::Arc;
use tokio::sync::Semaphore;
use tokio::task::JoinHandle;

const MAX_INFLIGHT_REQUESTS: usize = 64;

/// One reply, written whole under the stdout lock by the task that made it.
fn emit(resp: &RpcResponse) {
    if let Ok(mut line) = serde_json::to_string(resp) {
        line.push('\n');
        let mut out = std::io::stdout().lock();
        let _ = out.write_all(line.as_bytes()).and_then(|()| out.flush());
    }
}

/// Run the persistent NDJSON RPC server until stdin hits EOF cleanly.
///
/// Every call from the app waits on this loop (most of them with the app's main thread blocked), so a
/// request takes as few thread hand-offs as it can: a plain thread blocks on stdin and starts each request
/// on the runtime, and the request's task writes its own reply. Tokio's stdin and stdout run every read and
/// write on its blocking pool, and replies went through a channel to a writer task: two more threads woken
/// per call, most of a call's ~115 µs round trip.
pub async fn run_stdio_server() -> anyhow::Result<()> {
    let state = Arc::new(BackendState::default());
    let sem = Arc::new(Semaphore::new(MAX_INFLIGHT_REQUESTS));
    let rt = tokio::runtime::Handle::current();
    let reader_state = Arc::clone(&state);
    let reader = std::thread::spawn(move || -> std::io::Result<Vec<JoinHandle<()>>> {
        let mut join_handles: Vec<JoinHandle<()>> = Vec::new();
        for line in std::io::stdin().lock().lines() {
            let line = line?;
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let req: RpcRequest = match serde_json::from_str(trimmed) {
                Ok(r) => r,
                Err(e) => {
                    // Answer with the request's id when it can still be read, so the caller fails at once
                    // instead of waiting out its timeout for a reply it cannot match.
                    emit(&RpcResponse::failure(
                        leading_id(trimmed),
                        format!("Malformed request JSON: {e}"),
                    ));
                    continue;
                }
            };
            let Ok(permit) = rt.block_on(Arc::clone(&sem).acquire_owned()) else {
                break;
            };
            let state_ref = Arc::clone(&reader_state);
            join_handles.retain(|h| !h.is_finished());
            join_handles.push(rt.spawn(async move {
                let _permit = permit;
                let resp = match state_ref.dispatch(&req.op, req.params).await {
                    Ok(val) => RpcResponse::success(req.id, val),
                    Err(err) => RpcResponse::failure(req.id, err.to_string()),
                };
                emit(&resp);
            }));
        }
        Ok(join_handles)
    });
    let join_handles = tokio::task::spawn_blocking(move || reader.join())
        .await?
        .map_err(|_| anyhow::anyhow!("stdin reader thread panicked"))??;

    state.close_sessions().await;
    for handle in join_handles {
        let _ = handle.await;
    }
    state.shutdown().await;
    Ok(())
}

/// The id of a request line that starts `{"id":N`, the way the Zenith worker writes every request.
fn leading_id(line: &str) -> serde_json::Value {
    let digits: String = line
        .strip_prefix("{\"id\":")
        .unwrap_or("")
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    digits
        .parse::<u64>()
        .map_or(serde_json::Value::Null, serde_json::Value::from)
}

#[cfg(test)]
mod tests {
    use super::leading_id;

    #[test]
    fn a_malformed_request_still_names_its_id() {
        assert_eq!(leading_id(r#"{"id":42,"op":"x","params":{"t":"\ud800"}}"#), 42);
        assert!(leading_id("not json").is_null());
        assert!(leading_id(r#"{"op":"x"}"#).is_null());
    }
}
