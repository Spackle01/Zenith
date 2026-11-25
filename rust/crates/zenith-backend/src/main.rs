//! Zenith native Rust backend binary (`serve` NDJSON RPC daemon & `call <op>` one-shot CLI).

mod dispatch;
mod server;

use crate::dispatch::{BackendState, RpcResponse};
use serde_json::Value;
use std::io::Read;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let exit_code = match args.first().map(String::as_str) {
        None | Some("serve") => {
            if let Err(err) = server::run_stdio_server().await {
                eprintln!("zenith-backend serve error: {err}");
                1
            } else {
                0
            }
        }
        Some("call") => run_oneshot(&args[1..]).await,
        Some("--version" | "-V" | "version") => {
            println!("zenith-backend {}", env!("CARGO_PKG_VERSION"));
            0
        }
        Some(other) => {
            eprintln!("Unknown subcommand '{other}'. Use 'serve' or 'call <op>'.");
            2
        }
    };
    if exit_code != 0 {
        std::process::exit(exit_code);
    }
}

async fn run_oneshot(cmd_args: &[String]) -> i32 {
    let Some(op) = cmd_args.first() else {
        eprintln!("Usage: zenith-backend call <op>");
        return 2;
    };
    let mut raw = String::new();
    if let Err(err) = std::io::stdin().read_to_string(&mut raw) {
        let resp =
            RpcResponse::failure(Value::Number(1.into()), format!("stdin read failed: {err}"));
        if let Ok(s) = serde_json::to_string(&resp) {
            println!("{s}");
        }
        return 1;
    }
    let params: Value = if raw.trim().is_empty() {
        Value::Object(serde_json::Map::new())
    } else {
        match serde_json::from_str(&raw) {
            Ok(v) => v,
            Err(err) => {
                let resp = RpcResponse::failure(
                    Value::Number(1.into()),
                    format!("Invalid JSON params: {err}"),
                );
                if let Ok(s) = serde_json::to_string(&resp) {
                    println!("{s}");
                }
                return 1;
            }
        }
    };
    let state = BackendState::default();
    let resp = match state.dispatch(op, params).await {
        Ok(val) => RpcResponse::success(Value::Number(1.into()), val),
        Err(err) => RpcResponse::failure(Value::Number(1.into()), err.to_string()),
    };
    state.shutdown().await;
    match serde_json::to_string(&resp) {
        Ok(line) => {
            println!("{line}");
            i32::from(!resp.ok)
        }
        Err(err) => {
            eprintln!("Serialization failed: {err}");
            1
        }
    }
}
