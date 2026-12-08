//! Comprehensive integration & parity test suite for `zenith-tools`.

use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use zenith_tools::{browser, fs_tools, mcp, mcp_oauth, portions, tool_defs, view_audit, web_tools};

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        static SEQ: AtomicU64 = AtomicU64::new(1);
        let n = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "zenith-tools-test-{}-{}-{n}",
            tag,
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create tempdir");
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn browser_session_tabs_bounds_and_scripts() {
    assert!(browser::is_local_target("http://localhost:3000/app"));
    assert!(browser::is_local_target("http://127.0.0.1:8080"));
    assert!(!browser::is_local_target("https://example.com"));

    assert_eq!(browser::clean_title("", "https://example.com/docs", false), "example.com/docs");
    assert_eq!(browser::clean_title("", "", true), "New Tab");

    let cls = browser::classify_input("https://example.com", "");
    assert_eq!(cls["kind"], "url");
    let cls_search = browser::classify_input("rust async runtime", "");
    assert_eq!(cls_search["kind"], "search");

    let combo = browser::parse_key_combo("Ctrl+Shift+K", &[]);
    assert_eq!(combo["keyCode"], "K");

    let mut sess = browser::BrowserSession::default();
    let created = sess.create_tab("https://example.com", false);
    let tid = created["id"].as_str().expect("tab id").to_string();
    assert_eq!(sess.state_json()["tabs"].as_array().map(Vec::len), Some(1));

    let _upd = sess.update_tab(&tid, &json!({ "title": "Example", "loading": false }));
    assert_eq!(sess.tab_info(Some(&tid))["title"], "Example");

    let bounds = sess.set_bounds(&json!({ "x": 10, "y": 20, "width": 1200, "height": 800 }));
    assert_eq!(bounds["width"], 1200);
    let _ = sess.set_open(true);
    let _ = sess.ai_delta(1);
    assert_eq!(sess.state_json()["aiActive"], true);

    let sliced = browser::slice_snapshot_text(&"a".repeat(500), 100, 120);
    assert!(sliced.is_object());

    let _ = sess.destroy_tab(&tid);
    assert_eq!(sess.state_json()["tabs"].as_array().map(Vec::len), Some(0));
}

#[test]
fn fs_tools_read_write_edit_list_glob_and_grep() {
    let td = TempDir::new("fs");
    let mut state = fs_tools::FsToolEngine::default();
    let root = td.path();

    let file = root.join("src/hello.txt");
    let wr = state
        .write("main", Some(root), &file, "src/hello.txt", "line one\nline two\nline three\n", false)
        .expect("write");
    assert_ne!(wr, "");
    assert!(file.exists());

    let rd = state
        .read("main", Some(root), &file, "src/hello.txt", None, None)
        .expect("read");
    assert!(rd.contains("line one"));
    assert!(rd.contains("line two"));

    let ed = state
        .edit("main", Some(root), &file, "src/hello.txt", "line two", "line TWO", false)
        .expect("edit");
    assert_ne!(ed, "");

    let listed = state.list_dir(root, ".", 2).expect("list");
    assert!(listed.contains("src"));

    let globbed = state.glob_files(root, root, "**/*.txt").expect("glob");
    assert!(globbed.contains("hello.txt"));

    let grepped = state
        .grep(root, root, "TWO", None, false, 10, false)
        .expect("grep");
    assert!(grepped.contains("line TWO"));

    state.forget("main");
}

#[test]
fn mcp_and_oauth_helpers() {
    assert!(mcp::check_endpoint("https://mcp.example.com/sse").is_ok());
    assert!(mcp::check_endpoint("http://169.254.169.254/latest").is_err());
    assert_eq!(mcp::slug_of("My Server!! 01"), "my_server_01");

    let hdrs = mcp::check_headers(&json!({ "Authorization": "Bearer tok", "X-Custom": "1" }))
        .expect("headers");
    assert_eq!(hdrs.get("X-Custom").map(String::as_str), Some("1"));

    let init = mcp::normalize_init_result(
        &json!({ "protocolVersion": "2025-03-26", "serverInfo": { "name": "srv" }, "instructions": "Be nice" }),
        "2024-11-05",
    );
    assert_eq!(init["protocolVersion"], "2025-03-26");
    assert_eq!(init["instructions"], "Be nice");

    let cls = mcp::classify_jsonrpc_message(&json!({ "jsonrpc": "2.0", "id": 7, "result": { "ok": true } }));
    assert!(cls.is_object());

    let ch = mcp_oauth::parse_challenge("Bearer realm=\"mcp\", resource_metadata=\"https://a.test/.well-known\"");
    assert_eq!(ch.get("realm").map(String::as_str), Some("mcp"));
    assert_eq!(
        mcp_oauth::canonical_resource("https://api.example.com/v1/mcp#frag"),
        "https://api.example.com/v1/mcp"
    );
    let html = mcp_oauth::callback_html("Signed in!");
    assert!(html.contains("Signed in!"));
    assert!(mcp_oauth::format_oauth_error("token", 401, &json!({ "error_description": "expired" })).contains("expired"));
}

#[test]
fn portions_view_audit_tool_defs_and_web_tools() {
    assert_eq!(portions::slash_path("a\\b\\c.rs"), "a/b/c.rs");
    assert_eq!(portions::output_for("src/foo.rs", "out/{stem}.md"), "out/foo.md");
    assert_eq!(portions::clamp_per(Some(500.0)), 40);
    let chunks = portions::split(&[json!(1), json!(2), json!(3), json!(4), json!(5)], 2);
    assert_eq!(chunks.len(), 3);

    assert!(tool_defs::defs_for("web").is_some());
    assert!(tool_defs::defs_for("fs").is_some());
    assert!(tool_defs::defs_for("nonexistent_group").is_none());

    let vp = view_audit::clamp_viewport(&json!({ "width": 5000, "height": 50 }));
    assert_eq!(vp["width"], 2560);
    assert_eq!(vp["height"], 200);
    let ce = view_audit::format_console_event(&json!(3), "TypeError: x", "app.js", 42);
    assert_eq!(ce["level"], "error");
    assert!(ce["text"].as_str().unwrap_or("").contains("TypeError"));

    assert!(web_tools::validate_public_url("https://example.com/page").is_ok());
    assert!(web_tools::validate_public_url("http://127.0.0.1/secret").is_err());

    let formatted = web_tools::format_search_results(
        "rust",
        &[
            json!({ "title": "Rust Lang", "url": "https://rust-lang.org", "snippet": "Fast & safe" }),
            json!({ "title": "Duplicate", "url": "https://rust-lang.org", "snippet": "Ignored" }),
        ],
        5,
    );
    let text = formatted.as_str().expect("search string");
    assert!(text.contains("Rust Lang"));
    assert!(!text.contains("Duplicate"));

    let img_err = web_tools::format_image_results("unicorns", &[]);
    assert!(img_err.get("error").is_some());

    let page = web_tools::format_fetch_page(
        "https://example.com",
        "https://example.com",
        "text/html",
        "<!doctype html><html><head><title>Hi</title></head><body><p>Hello world</p></body></html>",
        1000,
        0,
    );
    assert!(page.as_str().unwrap_or("").contains("Hello world"));

    let bin = web_tools::format_fetch_page(
        "https://example.com/a.pdf",
        "https://example.com/a.pdf",
        "application/pdf",
        "%PDF-1.7",
        1000,
        0,
    );
    assert!(bin.get("error").is_some());
}

#[test]
fn upgrade_fuzzy_edit_miss_hint_json_check_and_command_risk() {
    use zenith_tools::fs_tools::FsToolEngine;
    use zenith_tools::mcp::truncate_mcp_result;
    use zenith_tools::shell_tools::{CommandRisk, classify_command_risk};

    let tmp = std::env::temp_dir().join(format!("zenith-upg-tools-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).expect("mkdir");

    // 1. 3-tier fuzzy edit + CRLF preservation + multi-line missHint
    let messy = tmp.join("messy.txt");
    std::fs::write(
        &messy,
        "const title = \u{201C}Hello \u{2014} World\u{201D};   \r\nconst count = 1;\r\nconst done = false;\r\n",
    )
    .expect("write");
    let mut eng = FsToolEngine::default();
    eng.read("a", Some(&tmp), &messy, "messy.txt", None, None)
        .expect("read");
    let res = eng
        .edit(
            "a",
            Some(&tmp),
            &messy,
            "messy.txt",
            "const title = \"Hello - World\";\nconst count = 1;",
            "const title = \"Hello - Zenith\";\nconst count = 2;",
            false,
        )
        .expect("fuzzy edit");
    assert!(res.contains("Edited messy.txt"));
    let updated = std::fs::read_to_string(&messy).expect("read back");
    assert!(updated.contains("\r\n"));
    assert!(updated.contains("Hello - Zenith"));

    let err = eng
        .edit(
            "a",
            Some(&tmp),
            &messy,
            "messy.txt",
            "const title = \"Hello - Zenith\";\nconst count = 999;\nconst done = false;",
            "const done = true;",
            false,
        )
        .expect_err("should miss");
    assert!(err.contains("The closest lines in the file:"));

    // 2. Zero-subprocess post-edit JSON syntax feedback
    let cfg = tmp.join("config.json");
    std::fs::write(&cfg, "{\n  \"retries\": 3\n}\n").expect("write json");
    eng.read("a", Some(&tmp), &cfg, "config.json", None, None)
        .expect("read json");
    let json_res = eng
        .edit("a", Some(&tmp), &cfg, "config.json", "\"retries\": 3", "\"retries\": 3,", false)
        .expect("json edit");
    assert!(json_res.contains("syntax error in JSON"));

    // 3. MCP truncation & command risk classifier
    let huge = serde_json::json!({ "isError": false, "content": [{"type": "text", "text": "a".repeat(60_000)}] });
    let truncated = truncate_mcp_result(huge, 4_000);
    assert!(serde_json::to_string(&truncated).expect("ser").len() <= 5_000);

    assert_eq!(classify_command_risk("git status").0, CommandRisk::Safe);
    assert_eq!(classify_command_risk("cargo build").0, CommandRisk::Standard);
    assert_eq!(
        classify_command_risk("git reset --hard HEAD~1").0,
        CommandRisk::Destructive
    );

    let _ = std::fs::remove_dir_all(&tmp);
}

#[test]
fn read_stops_at_its_text_budget_and_says_where_to_go_on() {
    use zenith_tools::fs_tools::FsToolEngine;

    let tmp = std::env::temp_dir().join(format!("zenith-read-budget-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).expect("mkdir");
    // 2000 lines of 1000 characters: two megabytes, all within the default 2000-line window.
    let wide = tmp.join("wide.csv");
    let row = "x".repeat(996);
    let body = (0..2000).fold(String::new(), |mut b, i| {
        use std::fmt::Write as _;
        let _ = writeln!(b, "{i:04}{row}");
        b
    });
    std::fs::write(&wide, &body).expect("write");
    let mut eng = FsToolEngine::default();
    let out = eng
        .read("a", Some(&tmp), &wide, "wide.csv", None, None)
        .expect("read");
    assert!(out.len() < 110_000, "one read stays near its budget, got {}", out.len());
    let tail = out.lines().last().unwrap_or_default();
    assert!(tail.starts_with("[lines 1-") && tail.contains("of 2000; stopped at 100k characters; read more with offset"), "{tail}");
    let next: usize = tail.rsplit("offset ").next().unwrap().trim_end_matches(']').parse().expect("offset");
    let shown = out.lines().filter(|l| !l.starts_with('[')).count();
    assert_eq!(next, shown + 1, "the offset it names is the first line it left out");
    let more = eng
        .read("a", Some(&tmp), &wide, "wide.csv", Some(next), None)
        .expect("read on");
    assert!(more.trim_start().starts_with(&format!("{next}\t{:04}", next - 1)), "it goes on where the first stopped");

    // A short file is untouched: no note at all.
    let small = tmp.join("small.txt");
    std::fs::write(&small, "a\nb\n").expect("write");
    let s = eng.read("a", Some(&tmp), &small, "small.txt", None, None).expect("read small");
    assert_eq!(s, "1\ta\n2\tb");
    let _ = std::fs::remove_dir_all(&tmp);
}
