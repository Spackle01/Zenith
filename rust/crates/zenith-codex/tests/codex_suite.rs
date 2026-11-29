//! Comprehensive integration & parity test suite for `zenith-codex`.

use serde_json::{Value, json};
use zenith_codex::{catalog, chat, engine, history, patch, retry, scheduler, truncation};

#[test]
fn retry_parsing_and_backoff_bounds() {
    assert_eq!(retry::parse_retry_after_ms(Some("5"), 1_000), 5_000);
    assert_eq!(retry::parse_retry_after_ms(Some("0"), 1_000), 0);
    assert_eq!(retry::parse_retry_after_ms(Some("not-a-date"), 1_000), 0);
    assert_eq!(retry::parse_retry_after_ms(None, 1_000), 0);

    let wait_low = retry::compute_retry_wait_ms(1_500, 0, 0.0);
    let wait_high = retry::compute_retry_wait_ms(1_500, 0, 1.0);
    assert!(wait_low <= wait_high);
    assert!(retry::compute_retry_wait_ms(1_500, 10_000, 0.5) >= 10_000);
}

#[test]
fn truncation_head_tail_and_ansi_cleaning() {
    let dirty = "\x1b[31mError:\x1b[0m line1\r\nline2\x07";
    let clean = truncation::clean_terminal(dirty);
    assert!(clean.contains("Error: line1"));
    assert!(!clean.contains("\x1b[31m"));

    let short = truncation::truncate_head_tail("hello", 50, 50, "omitted");
    assert_eq!(short, "hello");

    let long = "a".repeat(2000);
    let cut = truncation::truncate_head_tail(&long, 80, 80, "omitted");
    assert!(cut.len() < long.len());
    assert!(cut.contains("omitted"));
}

#[test]
fn patch_parse_targets_and_apply_hunks() {
    let sample = "\
*** Begin Patch
*** Update File: src/main.rs
@@ fn main()
-    println!(\"old\");
+    println!(\"new\");
*** End Patch";
    let targets = patch::patch_targets(sample);
    assert_eq!(targets.len(), 1);
    assert_eq!(targets[0].path, "src/main.rs");

    let ops = patch::parse_patch(sample).expect("parse_patch");
    assert_eq!(ops.len(), 1);

    let hunks = vec![patch::Hunk {
        header: "fn main() {".to_string(),
        eof: false,
        lines: vec![
            patch::HunkLine {
                kind: patch::HunkLineKind::Remove,
                text: "    println!(\"old\");".to_string(),
            },
            patch::HunkLine {
                kind: patch::HunkLineKind::Add,
                text: "    println!(\"new\");".to_string(),
            },
        ],
    }];
    let applied = patch::apply_hunks(
        "fn main() {\n    println!(\"old\");\n}\n",
        &hunks,
        "src/main.rs",
    )
    .expect("apply_hunks");
    assert!(applied.contains("println!(\"new\")"));
    assert!(!applied.contains("println!(\"old\")"));

    let norm = patch::normalize_unicode_punctuation("\u{201C}hi\u{201D} \u{2014} \u{2018}ok\u{2019}");
    assert_eq!(norm, "\"hi\" - 'ok'");
}

#[test]
fn history_prepare_normalize_compact_and_transcript() {
    let raw = vec![
        json!({ "role": "user", "content": "Hello" }),
        json!({ "role": "assistant", "content": "Hi!" }),
        json!({ "role": "user", "content": "Do X" }),
    ];
    let prepared = history::prepare_history("System prompt", &raw);
    assert_eq!(prepared.len(), 4);
    assert_eq!(prepared[0]["role"], "system");

    let norm = history::normalize_history(prepared);
    assert_eq!(norm.len(), 4);
    assert!(history::history_size_chars(&norm) > 20);

    let tx = history::transcript_text(&raw);
    assert!(tx.contains("Hello") && tx.contains("Do X"));
    assert!(history::history_text(&raw).contains("Hi!"));

    let big_msgs: Vec<Value> = (0..12)
        .map(|i| {
            if i % 2 == 0 {
                json!({ "role": "user", "content": format!("msg {i} {}", "x".repeat(500)) })
            } else {
                json!({ "role": "tool", "tool_call_id": format!("t{i}"), "content": "y".repeat(4000) })
            }
        })
        .collect();
    let compacted = history::compact_history(big_msgs, true, 1000);
    assert!(compacted.changed);
    assert_ne!(compacted.messages.len(), 0);
}

#[test]
fn catalog_prefs_roster_pick_efforts_and_filter() {
    let prefs = catalog::clean_prefs(&json!({
        "off": ["openai/gpt-4o-mini"],
        "tiers": { "high": ["openai/gpt-5"], "medium": [], "low": [] },
        "notes": "Prefer Claude for writing"
    }));
    assert_eq!(prefs["off"], json!(["openai/gpt-4o-mini"]));
    assert_eq!(prefs["notes"], "Prefer Claude for writing");

    let raw = json!({
        "api": [{
            "id": "openai",
            "name": "OpenAI",
            "models": [
                { "id": "gpt-5", "name": "GPT-5", "efforts": ["low", "medium", "high"] },
                { "id": "gpt-4o-mini", "name": "GPT-4o mini" }
            ]
        }],
        "subs": []
    });
    let roster = catalog::build_roster(&raw, &prefs);
    assert_eq!(roster.len(), 1);
    assert_eq!(roster[0]["id"], "gpt-5");

    let found = catalog::find_model(&roster, "openai/gpt-5");
    assert_eq!(found["id"], "gpt-5");
    let picked = catalog::pick_model(&roster, "high", &json!({}));
    assert_eq!(picked["id"], "gpt-5");

    assert_eq!(catalog::lift("low"), "medium");
    assert_eq!(catalog::lift("medium"), "high");
    assert_eq!(catalog::lift_level("low"), "medium");

    let text = catalog::roster_text(&roster, None, &json!({}), "Prefer fast", &[]);
    assert!(text.contains("openai/gpt-5"));
    assert!(text.contains("Prefer fast"));

    let filtered = catalog::filter_enabled(
        raw["api"].as_array().expect("api"),
        &[],
        &["openai/gpt-4o-mini".to_string()],
    );
    assert_eq!(filtered["api"][0]["models"].as_array().map(Vec::len), Some(1));
    assert_eq!(
        catalog::find_efforts(raw["api"].as_array().expect("api"), &[], "openai", "gpt-5"),
        json!(["low", "medium", "high"])
    );
}

#[test]
fn engine_specs_errors_and_chat_helpers() {
    assert_eq!(engine::retry_schedule(0, "normal").len(), 0);
    assert_eq!(engine::retry_schedule(3, "short").len(), 3);
    assert!(engine::is_retryable_message("503 service temporarily overloaded"));
    assert!(!engine::is_retryable_message("invalid_api_key"));

    let ladder = engine::effort_ladder(Some("max"));
    assert_ne!(ladder.len(), 0);

    let cls = engine::classify_http_error(429, "rate limit exceeded", false);
    assert_eq!(cls["limited"], true);
    assert_eq!(cls["transient"], true);

    let cls_vis = engine::classify_http_error(400, "image_url is not supported", true);
    assert_eq!(cls_vis["visionRefusal"], true);

    let agy = engine::build_agy_spec(&json!({
        "slug": "gemini-pro",
        "sys": "You are Zen.",
        "canDelegate": false,
        "withTools": true,
        "timeoutSeconds": 60,
        "input": "Hello",
        "toolNames": ["read_file"],
        "bridgeNode": "node",
        "bridgeScript": "bridge.cjs",
        "bridgeRun": "run.json"
    }));
    assert_eq!(agy["agentFileName"], "zenith.md");
    assert!(agy["mcpJson"].is_string());

    let msgs = chat::clean_messages(&[
        json!({ "role": "user", "content": "Hello" }),
        json!({ "role": "system", "content": "ignored" }),
        json!({ "role": "assistant", "content": "World" }),
    ]);
    assert_eq!(msgs.len(), 2);

    let mdl = chat::clean_model(&json!({ "group": "api", "provider": "openai", "id": "gpt-5", "name": "GPT-5" }))
        .expect("clean_model");
    assert_eq!(mdl["id"], "gpt-5");

    let ap = chat::format_approval(&json!({
        "key": "a1",
        "agent": "main",
        "who": "",
        "command": "npm test",
        "description": "Run tests"
    }));
    assert_eq!(ap["payload"]["key"], "a1");
    assert!(ap["notify"].as_str().unwrap_or("").contains("npm test"));

    let mut sched = scheduler::Scheduler::new(4, 2, 2);
    let (ticket, granted) = sched.enqueue("openai", scheduler::ProviderGroup::Api, 10, 1_000);
    assert!(ticket > 0);
    assert_eq!(granted.len(), 1);
    assert_eq!(granted[0].0, ticket);
}

#[test]
fn upgrade_schema_compaction_image_bounding_overflow_and_output_limit() {
    use zenith_codex::engine::{compact_tool_schema, output_token_limit};
    use zenith_codex::history::{bound_images, normalize_history, shrink_for_overflow};

    // 1. Codex 4-pass JSON Schema compaction
    let mut props = serde_json::Map::new();
    for i in 0..20 {
        props.insert(
            format!("field_{i}"),
            serde_json::json!({
                "type": "object",
                "description": "Very verbose MCP schema field description ".repeat(12),
                "properties": {
                    "nested": {
                        "type": "object",
                        "properties": {
                            "leaf": { "$ref": "#/$defs/Item" }
                        }
                    }
                }
            }),
        );
    }
    let big = serde_json::json!({
        "type": "object",
        "$defs": { "Item": { "type": "string", "description": "desc".repeat(50) } },
        "properties": props,
    });
    let raw_len = serde_json::to_string(&big).expect("serialize").len();
    assert!(raw_len > 5_000);
    let compact = compact_tool_schema(big, 5_000);
    let compact_len = serde_json::to_string(&compact).expect("serialize").len();
    assert!(compact_len < raw_len / 2);
    assert!(compact["properties"]["field_0"].is_object());

    // 2. Deterministic synthetic IDs on missing tool_call IDs
    let msgs = vec![
        serde_json::json!({"role": "system", "content": "sys"}),
        serde_json::json!({
            "role": "assistant",
            "content": null,
            "tool_calls": [{"type": "function", "function": {"name": "read", "arguments": "{}"}}]
        }),
    ];
    let n1 = normalize_history(msgs.clone());
    let n2 = normalize_history(msgs);
    assert_eq!(n1, n2);
    let id = n1[1]["tool_calls"][0]["id"].as_str().expect("id");
    assert!(id.starts_with("tc_"));

    // 3. Graduated overflow shrinking & dynamic output_token_limit
    let long_out = "x".repeat(4_000);
    let conv = vec![
        serde_json::json!({"role": "system", "content": "sys"}),
        serde_json::json!({"role": "user", "content": "go"}),
        serde_json::json!({"role": "tool", "tool_call_id": "1", "content": long_out}),
        serde_json::json!({"role": "user", "content": "a"}),
        serde_json::json!({"role": "assistant", "content": "b"}),
        serde_json::json!({"role": "user", "content": "c"}),
        serde_json::json!({"role": "assistant", "content": "d"}),
    ];
    let s1 = shrink_for_overflow(conv.clone(), 1);
    assert!(s1[2]["content"].as_str().expect("s1").contains("clipped"));
    let s2 = shrink_for_overflow(conv, 2);
    assert!(s2[2]["content"].as_str().expect("s2").contains("omitted"));

    assert_eq!(output_token_limit(100_000, 32_000, 90_000, 0), 9_000);
    assert_eq!(output_token_limit(100_000, 32_000, 99_500, 0), 1_024);

    // 4. bound_images leaves small payloads untouched
    let small_img = vec![serde_json::json!({
        "role": "user",
        "content": [{"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}}]
    })];
    assert_eq!(bound_images(small_img.clone()), small_img);
}

#[test]
fn prep_send_scopes_optional_tool_groups_by_the_conversation() {
    let opts = |texts: &[&str]| {
        let messages: Vec<Value> = texts.iter().map(|t| json!({ "role": "user", "content": t })).collect();
        chat::prep_send(&json!({
            "req": { "messages": messages, "work": "subagents" },
            "studioId": "base", "studioCaps": { "subagents": true }, "hasRoot": true,
            "hasDecision": false, "reqId": "r1", "modelName": "M", "messages": messages,
        }))["opts"]
            .clone()
    };
    let build = opts(&["Build a landing page for my bakery with a menu and an order form."]);
    assert_eq!(build["scoped"], true);
    assert_eq!(build["browser"], false, "building a page with a form is not browsing");
    assert_eq!(build["portions"], false);
    assert_eq!(build["skills"], false);
    assert_eq!(opts(&["Open https://example.com and read the pricing"])["browser"], true);
    assert_eq!(opts(&["log in to my dashboard on localhost:3000"])["browser"], true);
    assert_eq!(opts(&["Caption every image in dataset/"])["portions"], true);
    assert_eq!(opts(&["Übersetze alle Dateien in docs/"])["portions"], true);
    assert_eq!(opts(&["review these 40 files for typos"])["portions"], true);
    assert_eq!(opts(&["What is a mutex?"])["portions"], false);
    // once a message asks for a group it stays on for the rest of the conversation
    let later = opts(&["Caption every image in dataset/", "now fix the readme"]);
    assert_eq!(later["portions"], true);
    assert_eq!(opts(&["save this as a skill"])["skills"], true);
    // the page checks come with web work; a bug fix in a library or a plain question goes without them
    assert_eq!(build["web"], true);
    assert_eq!(opts(&["Make a snake game"])["web"], true);
    assert_eq!(opts(&["Baue mir eine Webseite für mein Café"])["web"], true);
    assert_eq!(opts(&["fix the off-by-one in src/parser.rs and run cargo test"])["web"], false);
    assert_eq!(opts(&["What is a mutex?"])["web"], false);
    // the Design Studio's specialists: the font foundry and the Remotion workflow
    assert_eq!(build["fonts"], false);
    assert_eq!(build["video"], false);
    assert_eq!(opts(&["design a custom display typeface for the brand"])["fonts"], true);
    assert_eq!(opts(&["Entwirf eine eigene Schrift"])["fonts"], true);
    assert_eq!(opts(&["render a 10 second launch video as mp4"])["video"], true);
}
