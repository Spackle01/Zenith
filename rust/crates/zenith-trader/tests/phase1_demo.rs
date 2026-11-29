//! The roadmap's phase 1 demo on a synthetic day: a hand-written bracket after the first 5-minute close
//! of the New York window, Zenith Paper fills it, the trade manager moves the stop, and the audit log
//! records every step. Run with `--nocapture` to see the story.

use serde_json::{Value, json};
use zenith_trader::rpc::{TraderState, dispatch};

fn story(lines: &[String]) -> Vec<String> {
    lines
        .iter()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .filter_map(|v| {
            let kind = v["kind"].as_str()?.to_string();
            let d = &v["data"];
            let what = match kind.as_str() {
                "oms" => match d["kind"].as_str()? {
                    "order_status" => format!("{} {} → {}", d["id"].as_str()?, d["from"].as_str()?, d["to"].as_str()?),
                    "fill" => format!("fill {} {} @ {} (position {})", d["fill"]["order_id"].as_str()?, d["fill"]["qty"], d["fill"]["price"], d["position_after"]),
                    "protection_confirmed" => format!("protection confirmed after {} ms", d["after_ms"]),
                    "order_modified" => format!("modified {} {}", d["id"].as_str()?, d["change"]),
                    "flatten" => format!("flatten: {}", d["reason"].as_str()?),
                    other => other.to_string(),
                },
                "manager" => format!("manager {} → stop {}", d["action"].as_str()?, d["new_stop"]),
                "action" => format!("action {}", d["action"].as_str()?),
                _ => return None,
            };
            Some(format!("{:>20} {kind:8} {what}", v["ts"]))
        })
        .collect()
}

#[test]
fn phase1_demo_story() {
    let dir = std::env::temp_dir().join(format!("zenith-trader-demo-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let mut runs = Vec::new();
    for run in 0..2 {
        let mut st = TraderState::default();
        let out = dispatch(&mut st, "trader.replay.demo", &json!({
            "source": { "kind": "synthetic", "date": "2026-12-01", "seed": 42 },
            "auditDir": dir.join(format!("run{run}")).to_string_lossy(),
        }))
        .unwrap();
        runs.push(out);
    }
    let (a, b) = (&runs[0]["summary"], &runs[1]["summary"]);
    // Same input → byte-identical audit content, even in another folder.
    assert_ne!(a["audit_path"], b["audit_path"]);
    assert_eq!(a["audit_last_hash"], b["audit_last_hash"]);
    let path = a["audit_path"].as_str().unwrap();
    let verify = dispatch(&mut TraderState::default(), "trader.audit.verify", &json!({ "path": path })).unwrap();
    assert_eq!(verify["ok"], json!(true));
    let lines: Vec<String> = std::fs::read_to_string(path).unwrap().lines().map(str::to_string).collect();
    let story = story(&lines);
    println!("plan: {}", runs[0]["plan"]);
    for line in &story {
        println!("{line}");
    }
    println!("summary: {a}");
    let text = story.join("\n");
    assert!(text.contains("fill demo-20261201-c1-a1-E"), "the entry filled");
    assert!(text.contains("protection confirmed"), "stop and target went live at the broker");
    assert_eq!(a["position"], json!(0), "flat at the end");
    assert!(a["alarms"].as_array().unwrap().is_empty(), "{a}");
    let _ = std::fs::remove_dir_all(&dir);
}
