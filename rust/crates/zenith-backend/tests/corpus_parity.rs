//! Differential parity & end-to-end integration test suite for `zenith-backend`.
//! Streams >= 200 golden JS-oracle cases over live NDJSON stdio RPC and verifies exact parity,
//! plus validates one-shot CLI `call` and stateful Fs/Shell tool roundtrips.

use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};

fn backend_bin() -> &'static str {
    env!("CARGO_BIN_EXE_zenith-backend")
}

#[derive(Debug)]
struct ParityFailure {
    id: u64,
    op: String,
    expected: Value,
    actual: Value,
}

#[test]
#[allow(clippy::too_many_lines)]
fn differential_corpus_parity_over_ndjson_daemon() {
    let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let corpus_path = manifest_dir
        .join("tests")
        .join("corpus")
        .join("parity.jsonl");
    let raw = std::fs::read_to_string(&corpus_path)
        .unwrap_or_else(|e| panic!("Failed to read corpus {}: {e}", corpus_path.display()));
    let cases: Vec<Value> = raw
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| serde_json::from_str(l).expect("valid corpus line"))
        .collect();
    assert!(
        cases.len() >= 200,
        "Expected >= 200 parity cases, found {}",
        cases.len()
    );

    let mut child = Command::new(backend_bin())
        .arg("serve")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn zenith-backend serve");

    let mut stdin = child.stdin.take().expect("piped stdin");
    let stdout = child.stdout.take().expect("piped stdout");
    let mut reader = BufReader::new(stdout);

    let mut failures = Vec::new();
    let mut verified_count = 0usize;

    let mut send_rpc = |id: u64, op: &str, params: Value| -> Value {
        let line = serde_json::to_string(&json!({ "id": id, "op": op, "params": params }))
            .expect("serialize request");
        writeln!(stdin, "{line}").expect("write stdin");
        stdin.flush().expect("flush stdin");
        let mut resp_line = String::new();
        reader.read_line(&mut resp_line).expect("read stdout");
        serde_json::from_str(&resp_line).expect("parse response json")
    };

    // Ping handshake first
    let ping = send_rpc(999_001, "system.ping", json!({}));
    assert_eq!(ping.get("ok").and_then(Value::as_bool), Some(true));

    for case in &cases {
        let id = case.get("id").and_then(Value::as_u64).unwrap_or(0);
        let op = case.get("op").and_then(Value::as_str).unwrap_or("");
        let params = case.get("params").cloned().unwrap_or_else(|| json!({}));
        let expected = case.get("expected").cloned().unwrap_or(Value::Null);
        let mode = case.get("mode").and_then(Value::as_str).unwrap_or("exact");

        let (actual_ok, actual_val) = match op {
            "codex.patch.parse_summary" => {
                let r = send_rpc(id, "codex.patch.parse", params);
                let ok = r.get("ok").and_then(Value::as_bool).unwrap_or(false);
                let types = r
                    .get("result")
                    .and_then(Value::as_array)
                    .map_or(Value::Null, |arr| {
                        Value::Array(arr.iter().filter_map(|o| o.get("type").cloned()).collect())
                    });
                (ok, types)
            }
            "codex.patch.apply_from_raw" => {
                let patch_text = params.get("patch").cloned().unwrap_or(Value::Null);
                let text = params.get("text").cloned().unwrap_or(Value::Null);
                let parsed = send_rpc(
                    id * 10 + 1,
                    "codex.patch.parse",
                    json!({ "text": patch_text }),
                );
                let hunks = parsed
                    .get("result")
                    .and_then(Value::as_array)
                    .and_then(|arr| {
                        arr.iter()
                            .find(|o| o.get("type").and_then(Value::as_str) == Some("update"))
                    })
                    .and_then(|u| u.get("hunks").cloned())
                    .unwrap_or_else(|| json!([]));
                let r = send_rpc(
                    id * 10 + 2,
                    "codex.patch.apply_hunks",
                    json!({ "text": text, "hunks": hunks, "label": "Update File" }),
                );
                let ok = r.get("ok").and_then(Value::as_bool).unwrap_or(false);
                (ok, r.get("result").cloned().unwrap_or(Value::Null))
            }
            "codex.patch.parse_error" => {
                let r = send_rpc(id, "codex.patch.parse", params);
                let threw = !r.get("ok").and_then(Value::as_bool).unwrap_or(false);
                (true, Value::Bool(threw))
            }
            _ => {
                let r = send_rpc(id, op, params);
                let ok = r.get("ok").and_then(Value::as_bool).unwrap_or(false);
                (
                    ok,
                    r.get("result")
                        .cloned()
                        .unwrap_or_else(|| r.get("error").cloned().unwrap_or(Value::Null)),
                )
            }
        };

        verified_count += 1;
        if !actual_ok {
            failures.push(ParityFailure {
                id,
                op: op.to_string(),
                expected,
                actual: actual_val,
            });
            continue;
        }
        if !values_match(op, mode, &expected, &actual_val) {
            failures.push(ParityFailure {
                id,
                op: op.to_string(),
                expected,
                actual: actual_val,
            });
        }
    }

    drop(stdin);
    let status = child.wait().expect("wait backend");
    assert!(status.success(), "zenith-backend exited with {status}");

    assert_eq!(verified_count, cases.len());
    if !failures.is_empty() {
        let mut msg = format!(
            "{} / {} parity cases diverged:\n",
            failures.len(),
            cases.len()
        );
        for f in failures.iter().take(25) {
            let _ = writeln!(
                msg,
                "  #{} [{}]\n    expected: {}\n    actual:   {}",
                f.id, f.op, f.expected, f.actual
            );
        }
        panic!("{msg}");
    }
}

fn values_match(op: &str, mode: &str, expected: &Value, actual: &Value) -> bool {
    if mode == "ms_near"
        && let (Some(e), Some(a)) = (expected.as_u64(), actual.as_u64())
    {
        return e.abs_diff(a) <= 1000;
    }
    if mode == "float_near"
        && let (Some(e), Some(a)) = (expected.as_f64(), actual.as_f64())
    {
        return (e - a).abs() < 0.05;
    }
    if op == "vcs.changes.unified"
        && let (Some(e), Some(a)) = (expected.as_str(), actual.as_str())
    {
        return e == a;
    }
    if expected == actual {
        return true;
    }
    // Check field-by-field semantic equivalence where JS omits optional fields cleanly.
    if let (Some(eo), Some(ao)) = (expected.as_object(), actual.as_object()) {
        for (k, ev) in eo {
            if let Some(av) = ao.get(k) {
                if !values_match(op, mode, ev, av) {
                    return false;
                }
            } else {
                return false;
            }
        }
        return true;
    }
    if let (Some(ea), Some(aa)) = (expected.as_array(), actual.as_array()) {
        return ea.len() == aa.len()
            && ea
                .iter()
                .zip(aa.iter())
                .all(|(ev, av)| values_match(op, mode, ev, av));
    }
    false
}

#[test]
fn oneshot_call_and_fs_shell_roundtrip() {
    let tmp = std::env::temp_dir().join(format!("zenith_rust_it_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).expect("mkdir tmp");

    // 1. One-shot CLI test
    let mut oneshot = Command::new(backend_bin())
        .args(["call", "core.slug"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("spawn oneshot");
    oneshot
        .stdin
        .take()
        .unwrap()
        .write_all(br#"{"text":"Hello Rust v2!"}"#)
        .unwrap();
    let out = oneshot.wait_with_output().unwrap();
    assert!(out.status.success());
    let parsed: Value = serde_json::from_slice(&out.stdout).expect("oneshot json");
    assert_eq!(
        parsed.get("result").and_then(Value::as_str),
        Some("hello-rust-v2")
    );

    // 2. Persistent Fs + Shell RPC test
    let mut child = Command::new(backend_bin())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("spawn daemon");
    let mut stdin = child.stdin.take().unwrap();
    let mut reader = BufReader::new(child.stdout.take().unwrap());

    let mut rpc = |id: u64, op: &str, params: Value| -> Value {
        let req = serde_json::to_string(&json!({ "id": id, "op": op, "params": params })).unwrap();
        writeln!(stdin, "{req}").unwrap();
        stdin.flush().unwrap();
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    };

    let root_s = tmp.to_string_lossy().into_owned();
    let r1 = rpc(
        1,
        "tools.fs.write",
        json!({ "root": root_s, "path": "hello.txt", "content": "alpha\nbeta\ngamma\n" }),
    );
    assert_eq!(r1["ok"], true);
    let r2 = rpc(
        2,
        "tools.fs.read",
        json!({ "root": root_s, "path": "hello.txt" }),
    );
    assert!(r2["result"]["output"].as_str().unwrap().contains("beta"));
    let r3 = rpc(
        3,
        "tools.fs.apply_patch",
        json!({
            "root": root_s,
            "patch": "*** Begin Patch\n*** Update File: hello.txt\n@@\n alpha\n-beta\n+beta-rust\n gamma\n*** End Patch"
        }),
    );
    assert_eq!(r3["ok"], true, "apply_patch failed: {r3}");
    let r4 = rpc(
        4,
        "tools.fs.grep",
        json!({ "root": root_s, "pattern": "beta-rust" }),
    );
    assert!(
        r4["result"]["output"]
            .as_str()
            .unwrap()
            .contains("beta-rust")
    );

    // Interactive/background shell test
    let sh = rpc(
        5,
        "tools.shell.run",
        json!({ "cwd": root_s, "command": "echo zenith-shell-ok", "timeoutMs": 10000 }),
    );
    assert_eq!(sh["ok"], true);
    assert!(
        sh["result"]["output"]
            .as_str()
            .unwrap()
            .contains("zenith-shell-ok")
    );

    // Verify scheduler AIMD RPC
    let s1 = rpc(
        6,
        "codex.scheduler.enqueue",
        json!({ "provider": "deepseek", "nowMs": 1000 }),
    );
    assert_eq!(s1["ok"], true);
    let s2 = rpc(7, "codex.scheduler.stats", json!({}));
    assert_eq!(s2["result"]["active"], 1);

    let _: BTreeMap<String, Value> = serde_json::from_value(s2).unwrap_or_default();
    drop(stdin);
    let st = child.wait().unwrap();
    assert!(st.success());
    let _ = std::fs::remove_dir_all(&tmp);
}
