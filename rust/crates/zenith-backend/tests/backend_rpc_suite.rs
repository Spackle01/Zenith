//! End-to-end NDJSON stdio RPC integration suite for `zenith-backend` Wave 2 & Wave 3 ports.

use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};

fn backend_bin() -> &'static str {
    env!("CARGO_BIN_EXE_zenith-backend")
}

#[test]
#[allow(clippy::too_many_lines)]
fn wave2_and_wave3_rpc_endpoints_over_ndjson_daemon() {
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
    let mut next_id = 1u64;

    let mut rpc = |op: &str, params: Value| -> Value {
        let id = next_id;
        next_id += 1;
        let line = serde_json::to_string(&json!({ "id": id, "op": op, "params": params }))
            .expect("serialize");
        writeln!(stdin, "{line}").expect("write");
        stdin.flush().expect("flush");
        let mut resp_line = String::new();
        reader.read_line(&mut resp_line).expect("read");
        let resp: Value = serde_json::from_str(&resp_line).expect("parse");
        assert_eq!(resp["id"], id);
        assert_eq!(resp["ok"], true, "RPC {op} failed: {resp}");
        resp["result"].clone()
    };

    assert_eq!(rpc("core.meta.tray_automation_label", json!({ "count": 1 })), "1 automation on");
    assert_eq!(rpc("core.meta.tray_automation_label", json!({ "count": 3 })), "3 automations on");

    let notif = rpc(
        "core.meta.automation_notification",
        json!({ "name": "Nightly", "ok": true, "summary": "All green" }),
    );
    assert!(notif["title"].as_str().unwrap_or("").contains("Nightly"));

    let _ = rpc(
        "core.vision.state.push",
        json!({ "agent": "main", "entry": { "name": "screen.png", "mime": "image/png", "data": "AA==" } }),
    );
    let vis_take = rpc("core.vision.state.take", json!({ "agent": "main" }));
    assert_eq!(vis_take.as_array().map(Vec::len), Some(1));

    let appr = rpc(
        "plugins.approval.describe",
        json!({ "info": { "name": "Linear", "mcp": { "url": "https://mcp.linear.app" } } }),
    );
    assert_eq!(appr["title"], "Connect MCP server?");

    let ajv = rpc(
        "plugins.runtime.format_ajv_errors",
        json!({ "toolName": "search", "errors": [{ "instancePath": "/q", "message": "must be string" }] }),
    );
    assert!(ajv.as_str().unwrap_or("").contains("search"));

    let hprompt = rpc(
        "plugins.hooks.build_eval_prompt",
        json!({ "prompt": "Check $ARGUMENTS", "payload": { "x": 1 } }),
    );
    assert!(hprompt.as_str().unwrap_or("").contains("{\"x\":1}"));

    let init = rpc(
        "tools.mcp.normalize_init",
        json!({ "res": { "protocolVersion": "2025-06-18", "instructions": "hi" }, "protocolVersion": "2025-06-18" }),
    );
    assert_eq!(init["instructions"], "hi");

    let cb = rpc("tools.oauth.callback_html", json!({ "text": "Connected" }));
    assert!(cb.as_str().unwrap_or("").contains("Connected"));

    let search_fmt = rpc(
        "tools.web.format_search",
        json!({ "query": "rust", "hits": [{ "title": "Rust", "url": "https://rust-lang.org", "snippet": "Safe" }], "limit": 5 }),
    );
    assert!(search_fmt.as_str().unwrap_or("").contains("https://rust-lang.org"));

    let img_fmt = rpc("tools.web.format_image", json!({ "query": "cat", "items": [] }));
    assert!(img_fmt.get("error").is_some());

    let page_fmt = rpc(
        "tools.web.format_fetch_page",
        json!({ "reqUrl": "https://example.com", "finalUrl": "https://example.com", "contentType": "text/plain", "raw": "Hello from web", "maxChars": 1000, "offset": 0 }),
    );
    assert!(page_fmt.as_str().unwrap_or("").contains("Hello from web"));

    let vp = rpc("tools.view.clamp_viewport", json!({ "width": 5000, "height": 50 }));
    assert_eq!(vp["width"], 2560);
    assert_eq!(vp["height"], 200);

    let goal_ev = rpc(
        "harness.eval_goal_update",
        json!({ "agent": "main", "args": { "status": "complete", "summary": "Done" } }),
    );
    assert_eq!(goal_ev["status"], "complete");

    let sk_defs = rpc("harness.skill_tool_defs", json!({}));
    assert!(sk_defs.is_object() || sk_defs.is_array());

    let sk_search = rpc(
        "knowledge.library.search_studio_skills",
        json!({ "skills": [{ "id": "rust-perf", "title": "Rust Perf", "use": "Optimize", "body": "SIMD" }], "query": "rust", "limit": 5 }),
    );
    assert_eq!(sk_search.as_array().map(Vec::len), Some(1));

    let brand = rpc(
        "studios.brand.generate_system",
        json!({ "opts": { "name": "Nordic", "write": false }, "fetchedHtml": "" }),
    );
    assert_eq!(brand["ok"], true);
    assert_eq!(brand["seed"]["name"], "Nordic");

    let cat_f = rpc(
        "codex.catalog.filter_enabled",
        json!({
            "api": [{ "id": "openai", "name": "OpenAI", "models": [{ "id": "gpt-5", "name": "GPT-5" }, { "id": "gpt-4o-mini", "name": "Mini" }] }],
            "subs": [],
            "off": ["openai/gpt-4o-mini"]
        }),
    );
    assert_eq!(cat_f["api"][0]["models"].as_array().map(Vec::len), Some(1));

    let hist = rpc(
        "codex.history.prepare",
        json!({ "system": "You are Zen.", "messages": [{ "role": "user", "content": "Hi" }] }),
    );
    assert_eq!(hist.as_array().map(Vec::len), Some(2));

    let retry = rpc("codex.engine.retry_schedule", json!({ "count": 3, "waitMode": "short" }));
    assert_eq!(retry.as_array().map(Vec::len), Some(3));

    let http_err = rpc(
        "codex.engine.classify_http_error",
        json!({ "status": 429, "failure": "rate limit exceeded", "hasImages": false }),
    );
    assert_eq!(http_err["limited"], true);
    assert_eq!(http_err["transient"], true);

    let targets = rpc(
        "codex.patch.targets",
        json!({ "text": "*** Begin Patch\n*** Add File: demo.txt\n+hello\n*** End Patch" }),
    );
    assert_eq!(targets.as_array().map(Vec::len), Some(1));

    let git_msg = rpc("vcs.git.suggest_message", json!({ "files": [] }));
    assert!(git_msg.as_str().is_some_and(|s| !s.is_empty()));

    let val = rpc(
        "studios.validate.design_md",
        json!({ "source": "---\nname: Demo\n---\n# Demo\n\n## Palette\n- Primary: `#2563eb`\n" }),
    );
    assert!(val["bytes"].as_u64().unwrap_or(0) > 10);

    let wiki = rpc(
        "knowledge.brain.extract_wikilinks",
        json!({ "markdown": "See [[Plan]] and [[Notes/Arch|Arch]]" }),
    );
    assert_eq!(wiki.as_array().map(Vec::len), Some(2));

    let swarm_begin = rpc(
        "swarm.orch.begin",
        json!({
            "model": { "group": "api", "provider": "openai", "id": "gpt-5", "name": "GPT-5" },
            "opts": { "solo": false },
            "request": "Verify RPC"
        }),
    );
    assert_eq!(swarm_begin["ok"], true);

    let swarm_info = rpc("swarm.orch.info", json!({ "caller": "main" }));
    assert_eq!(swarm_info["role"], "main");

    let _ = rpc("swarm.orch.reset", json!({}));

    drop(stdin);
    let status = child.wait().expect("wait backend");
    assert!(status.success());
}
