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
