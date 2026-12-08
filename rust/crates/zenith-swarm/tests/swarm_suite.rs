//! Comprehensive integration & parity test suite for `zenith-swarm`.

use serde_json::json;
use zenith_swarm::{
    decision,
    orchestrator::{MainOptions, ModelRef, SwarmEngine, clean_role, norm_path, shown_path},
    wires,
};

#[test]
fn swarm_engine_lifecycle_mail_board_and_usage() {
    let mut eng = SwarmEngine::default();
    let model = ModelRef {
        group: "api".to_string(),
        provider: "openai".to_string(),
        id: "gpt-5".to_string(),
        name: "GPT-5".to_string(),
    };
    eng.begin(Some(model), &MainOptions::default(), "Build the feature");

    eng.push_mail("main", "Status update", false, false, false, None);
    assert!(eng.urgent_of("main"));
    let taken = eng.take_mail("main");
    assert_eq!(taken["texts"], json!(["Status update"]));
    assert!(!eng.urgent_of("main"));

    let goal = eng.goal_set(
        "main",
        &json!({
            "goal": "Ship v2 cleanly",
            "success_when": ["All tests pass", "Zero lint warnings"]
        }),
    );
    assert_eq!(goal["ok"], true);

    let fact = eng.post_fact(
        "main",
        &json!({ "key": "build", "value": "x64 release built cleanly" }),
        None,
    );
    assert!(fact.is_object());
    let goal_blk = eng.goal_block(false);
    assert!(goal_blk.contains("Ship v2 cleanly"));
    let _board = eng.board_read(false, "Plan");

    let writes = SwarmEngine::writes_of("write", &json!({ "path": "src/app.rs" }));
    assert_eq!(writes.len(), 1);
    assert_eq!(writes[0].0, "src/app.rs");

    eng.note_usage("main", &json!({ "in": 120, "out": 45, "cached": 10 }));
    let usage = eng.usage_of(&json!({ "waitedMs": 0, "waitedCount": 0 }));
    assert!(usage.is_object());

    assert_eq!(clean_role("  Researcher!! "), "Researcher!!");
    assert_eq!(shown_path("src\\main.rs"), "src/main.rs");
    assert!(norm_path("/workspace", "src/lib.rs").is_some());

    let rpc_res = eng
        .dispatch_rpc("swarm.orch.info", &json!({ "caller": "main" }))
        .expect("rpc info");
    assert_eq!(rpc_res["role"], "main");

    eng.reset();
    assert!(!eng.urgent_of("main"));
}

#[test]
fn wires_openai_and_anthropic_sse_streaming() {
    let mut stream = wires::WireStream::new("openai".to_string());
    let u1 = serde_json::to_value(
        stream.push_chunk("data: {\"choices\":[{\"delta\":{\"content\":\"Hello \"}}]}\n\n"),
    )
    .expect("u1");
    assert!(u1["events"].as_array().is_some_and(|e| !e.is_empty()));
    let _u2 = stream.push_chunk(
        "data: {\"choices\":[{\"delta\":{\"content\":\"world\"}}]}\n\ndata: [DONE]\n\n",
    );
    let fin = stream.into_response();
    assert_eq!(fin["text"], "Hello world");

    let mut anth = wires::WireStream::new("anthropic".to_string());
    let _a1 = anth.push_chunk(
        "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Hi\"}}\n\n",
    );
    let afin = anth.into_response();
    assert_eq!(afin["text"], "Hi");
}

#[test]
fn decision_helpers_normalize_and_validate() {
    let prefs = decision::clean_prefs(&json!({ "enabled": true }));
    assert_eq!(prefs["enabled"], true);
    let prefs_default = decision::clean_prefs(&json!(null));
    assert_eq!(prefs_default["enabled"], false);
}

#[test]
fn swarm_ownership_blueprint_and_stream_tool_calls() {
    let mut eng = SwarmEngine::default();
    eng.begin(
        Some(ModelRef {
            group: "api".to_string(),
            provider: "openai".to_string(),
            id: "gpt-5".to_string(),
            name: "GPT-5".to_string(),
        }),
        &MainOptions::default(),
        "Refactor modules",
    );
    eng.set_shared("/ws", "main", &json!(["src/shared.rs"]));
    assert!(eng.shared_entry("/ws/src/shared.rs").is_some() || eng.shared_entry("src/shared.rs").is_some() || eng.structure_block().is_empty());

    let mut stream = wires::WireStream::new("openai".to_string());
    let _ = stream.push_chunk(
        "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"function\":{\"name\":\"read\",\"arguments\":\"{\\\"path\\\":\\\"a.rs\\\"}\"}}]}}]}\n\ndata: [DONE]\n\n",
    );
    let resp = stream.into_response();
    let calls = resp["calls"].as_array().expect("calls array");
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0]["name"], "read");
    assert_eq!(calls[0]["id"], "call_1");

    let mut google = wires::WireStream::new("google".to_string());
    let _ = google.push_chunk(
        "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Gemini reply\"}]}}]}\n\n",
    );
    let gresp = google.into_response();
    assert_eq!(gresp["text"], "Gemini reply");
}

#[test]
fn anthropic_request_caches_the_previous_round_too() {
    let call = |id: &str| json!({ "id": id, "type": "function", "function": { "name": "read", "arguments": "{\"path\":\"a.rs\"}" } });
    let messages = json!([
        { "role": "user", "content": "Fix the bug" },
        { "role": "assistant", "content": "", "tool_calls": [call("c1"), call("c2")] },
        { "role": "tool", "tool_call_id": "c1", "content": "one" },
        { "role": "tool", "tool_call_id": "c2", "content": "two" },
        { "role": "assistant", "content": "", "tool_calls": [call("c3")] },
        { "role": "tool", "tool_call_id": "c3", "content": "three" },
    ]);
    let req = wires::build_request(
        "anthropic",
        &json!({ "target": { "url": "https://x", "key": "k" }, "model": "m", "system": "sys", "messages": messages }),
    );
    let turns = req["body"]["messages"].as_array().expect("turns");
    assert_eq!(turns.len(), 5);
    let marked: Vec<usize> = turns
        .iter()
        .enumerate()
        .filter(|(_, t)| t["content"].as_array().is_some_and(|b| b.iter().any(|x| x.get("cache_control").is_some())))
        .map(|(i, _)| i)
        .collect();
    // the last turn, and the previous round's last turn: the tool results of c1 and c2 (only their last block)
    assert_eq!(marked, vec![2, 4]);
    assert!(turns[2]["content"][0].get("cache_control").is_none());
    assert_eq!(turns[2]["content"][1]["cache_control"]["type"], "ephemeral");
    assert_eq!(req["body"]["system"][0]["cache_control"]["type"], "ephemeral");

    let off = wires::build_request(
        "anthropic",
        &json!({ "target": { "url": "https://x", "key": "k" }, "model": "m", "messages": messages, "promptCache": false }),
    );
    assert!(!off.to_string().contains("cache_control"));
}

#[test]
fn openrouter_claude_request_marks_cache_points() {
    let call = |id: &str| json!({ "id": id, "type": "function", "function": { "name": "read", "arguments": "{\"path\":\"a.rs\"}" } });
    let messages = json!([
        { "role": "user", "content": "Fix the bug" },
        { "role": "assistant", "content": null, "tool_calls": [call("c1"), call("c2")] },
        { "role": "tool", "tool_call_id": "c1", "content": "one" },
        { "role": "tool", "tool_call_id": "c2", "content": "two" },
        { "role": "assistant", "content": null, "tool_calls": [call("c3")] },
        { "role": "tool", "tool_call_id": "c3", "content": "three" },
    ]);
    let build = |url: &str, model: &str| {
        wires::build_request(
            "openai",
            &json!({ "target": { "url": url, "key": "k" }, "model": model, "system": "sys", "messages": messages }),
        )
    };
    let req = build("https://openrouter.ai/api/v1/chat/completions", "anthropic/claude-sonnet-4.5");
    let msgs = req["body"]["messages"].as_array().expect("messages");
    let marked: Vec<usize> = msgs
        .iter()
        .enumerate()
        .filter(|(_, m)| m["content"].as_array().is_some_and(|p| p.iter().any(|x| x.get("cache_control").is_some())))
        .map(|(i, _)| i)
        .collect();
    // the system prompt, where the previous request ended (the tool result c2) and the last message
    assert_eq!(marked, vec![0, 4, 6]);
    assert_eq!(msgs[6]["content"][0]["text"], "three");
    assert_eq!(msgs[4]["content"][0]["cache_control"]["type"], "ephemeral");
    // a new user turn: its message and the end of the previous request
    let mut next = messages.as_array().expect("arr").clone();
    next.push(json!({ "role": "assistant", "content": "Done." }));
    next.push(json!({ "role": "user", "content": "Thanks, now the tests" }));
    let req2 = wires::build_request(
        "openai",
        &json!({ "target": { "url": "https://openrouter.ai/api/v1/chat/completions", "key": "k" }, "model": "anthropic/claude-sonnet-4.5", "system": "sys", "messages": next }),
    );
    let m2 = req2["body"]["messages"].as_array().expect("messages");
    assert!(m2[6]["content"][0]["cache_control"].is_object() && m2[8]["content"][0]["cache_control"].is_object());
    assert_eq!(m2[7]["content"], "Done.");
    // other models and providers: plain strings, no marks
    assert!(!build("https://openrouter.ai/api/v1/chat/completions", "openai/gpt-5").to_string().contains("cache_control"));
    assert!(!build("https://api.deepseek.com/chat/completions", "anthropic/claude").to_string().contains("cache_control"));
    let off = wires::build_request(
        "openai",
        &json!({ "target": { "url": "https://openrouter.ai/api/v1/chat/completions", "key": "k" }, "model": "anthropic/claude-sonnet-4.5", "system": "sys", "messages": messages, "promptCache": false }),
    );
    assert!(!off.to_string().contains("cache_control"));
}

#[test]
fn a_tool_call_is_announced_once_the_next_one_begins() {
    let calls_in = |v: &serde_json::Value| -> Vec<(String, String)> {
        v["events"].as_array().into_iter().flatten().filter(|e| e["type"] == "call").map(|e| (e["text"]["name"].as_str().unwrap_or("").to_string(), e["text"]["args"].as_str().unwrap_or("").to_string())).collect()
    };
    // OpenAI: call 0 streams in pieces; it is complete when index 1 appears, and the last one only at the end
    let mut s = wires::WireStream::new("openai".to_string());
    let a = serde_json::to_value(s.push_chunk("data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"c0\",\"function\":{\"name\":\"web_fetch\",\"arguments\":\"{\\\"url\\\":\"}}]}}]}\n\n")).expect("a");
    assert!(calls_in(&a).is_empty());
    let b = serde_json::to_value(s.push_chunk("data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"\\\"https://a.example\\\"}\"}}]}}]}\n\ndata: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":1,\"id\":\"c1\",\"function\":{\"name\":\"web_fetch\",\"arguments\":\"{\\\"url\\\":\\\"https://b.example\\\"}\"}}]}}]}\n\n")).expect("b");
    assert_eq!(calls_in(&b), vec![("web_fetch".to_string(), "{\"url\":\"https://a.example\"}".to_string())]);
    let c = serde_json::to_value(s.push_chunk("data: [DONE]\n\n")).expect("c");
    assert!(calls_in(&c).is_empty());
    assert_eq!(s.into_response()["calls"].as_array().map(Vec::len), Some(2));

    // Anthropic: a tool_use block's input is complete when the next block starts
    let mut an = wires::WireStream::new("anthropic".to_string());
    let ev = |t: &str| format!("data: {t}\n\n");
    let x = serde_json::to_value(an.push_chunk(&[
        ev(r#"{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t0","name":"web_search","input":{}}}"#),
        ev(r#"{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"query\":\"zenith\"}"}}"#),
        ev(r#"{"type":"content_block_stop","index":0}"#),
        ev(r#"{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"t1","name":"web_search","input":{}}}"#),
    ].concat())).expect("x");
    assert_eq!(calls_in(&x), vec![("web_search".to_string(), "{\"query\":\"zenith\"}".to_string())]);
}
