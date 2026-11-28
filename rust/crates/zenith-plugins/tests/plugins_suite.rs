//! Comprehensive integration & parity test suite for `zenith-plugins`.

use serde_json::json;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use zenith_plugins::{approval, hooks, inspect, llm, runtime_helpers, store};

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        static SEQ: AtomicU64 = AtomicU64::new(1);
        let n = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "zenith-plugins-test-{}-{}-{n}",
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
fn approval_description_for_npm_and_github() {
    let npm_desc = approval::describe(&json!({
        "name": "Filesystem MCP",
        "version": "1.2.3",
        "mcp": {
            "package": "@modelcontextprotocol/server-filesystem",
            "args": ["/tmp"]
        }
    }));
    assert_eq!(npm_desc["title"], "Connect MCP server?");
    assert!(npm_desc["detail"].as_str().unwrap_or("").contains("1.2.3"));

    let gh_desc = approval::describe(&json!({
        "name": "Zen Plugin",
        "repository": "acme/zen-plugin",
        "version": "0.1.0",
        "commit": "abcdef1234567890",
        "files": 12,
        "bytes": 4096,
        "hasCode": true
    }));
    assert_eq!(gh_desc["title"], "Install plugin?");
    assert!(gh_desc["detail"].as_str().unwrap_or("").contains("acme/zen-plugin"));
}

#[test]
fn hooks_identity_matching_verdict_and_logs() {
    let id = hooks::identity("shell", &json!({ "command": "cargo test" }), None);
    assert_eq!(id.tool, "Bash");
    assert!(hooks::matches_tool("Bash|Read", "Bash"));
    assert!(!hooks::matches_tool("Write", "Bash"));

    let v_block = hooks::verdict_of("{\"ok\":false,\"reason\":\"Unsafe rm\"}");
    assert_eq!(v_block.ok, Some(false));
    assert_eq!(v_block.reason, "Unsafe rm");

    let judged = hooks::judge(Some(2), "", "Blocked by policy", "PreToolUse");
    assert_ne!(judged.block, "");

    let prompt = hooks::build_eval_prompt("Check safety: $ARGUMENTS", &json!({ "cmd": "ls" }));
    assert!(prompt.contains("\"cmd\""));

    let log = hooks::build_hook_log(&json!({
        "event": "PreToolUse",
        "tool": "Bash",
        "plugin": "sec",
        "block": "denied"
    }));
    assert_eq!(log["event"], "PreToolUse");
    assert_eq!(log["blocked"], "denied");
}

#[test]
fn store_repo_parsing_ids_and_tree_inspection() {
    let parsed = store::parse_repository("https://github.com/acme/tools-plugin").expect("parse repo");
    assert_eq!(parsed.owner, "acme");
    assert_eq!(parsed.repo, "tools-plugin");

    assert!(store::is_safe_plugin_id("acme-tools-1"));
    assert!(!store::is_safe_plugin_id("../escape"));
    assert!(store::is_valid_npm_name("@scope/pkg-name"));
    assert!(!store::is_valid_npm_name("bad name!"));
    assert!(store::safe_relative("skills/intro.md"));
    assert!(!store::safe_relative("../outside.md"));

    let id = store::id_for("acme", "tools-plugin", Some("sub"));
    assert!(id.contains("acme"));

    let td = TempDir::new("tree");
    std::fs::write(td.path().join("README.md"), "# Hello").expect("write");
    let stats = store::inspect_tree(td.path(), false).expect("inspect_tree");
    assert_eq!(stats.files, 1);
    assert!(stats.bytes >= 7);

    let hex = store::sha256_hex(b"hello");
    assert_eq!(hex.len(), 64);
}

#[test]
fn runtime_helpers_frontmatter_schema_and_llm_helpers() {
    let fm = runtime_helpers::parse_frontmatter("---\nname: demo\ndescription: Demo tool\n---\nBody text");
    assert_eq!(fm.head.get("name").map(String::as_str), Some("demo"));
    assert_eq!(fm.body, "Body text");

    let ok = BTreeSet::from(["llm".to_string(), "agents".to_string()]);
    assert!(runtime_helpers::required_inject(&json!(["llm"]), &ok).is_ok());
    assert!(runtime_helpers::check_inject_services("demo", &json!(["database"]), &ok).is_err());

    let errs = runtime_helpers::format_ajv_errors(
        "my_tool",
        &[json!({ "instancePath": "/query", "message": "must be string" })],
    );
    assert!(errs.contains("my_tool"));
    assert!(errs.contains("/query"));

    let td = TempDir::new("modtype");
    let mjs = td.path().join("index.mjs");
    let cjs = td.path().join("index.cjs");
    std::fs::write(&mjs, "export default 1;").expect("write mjs");
    std::fs::write(&cjs, "module.exports = 1;").expect("write cjs");
    assert_eq!(runtime_helpers::module_type_for(&mjs), "module");
    assert_eq!(runtime_helpers::module_type_for(&cjs), "commonjs");

    let req = llm::to_request(
        "System",
        &[json!({ "role": "user", "content": "Hello" })],
        "openai",
        "gpt-5",
    );
    assert_eq!(req.len(), 2);
    assert_eq!(llm::pick_effort("high", Some(&json!({ "efforts": ["low", "high"] }))).as_deref(), Some("high"));

    let local = inspect::validate_local_server(&json!({
        "command": "node",
        "args": ["server.js"],
        "title": "Local MCP"
    }));
    assert!(local.is_ok());
}
