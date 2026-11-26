//! Integration & parity tests for `zenith-harness`.

use serde_json::json;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use zenith_harness::{defs, describe, prompts, runtime};

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        static SEQ: AtomicU64 = AtomicU64::new(1);
        let n = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "zenith-harness-test-{}-{}-{n}",
            tag,
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create tempdir");
        Self(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn prompts_bundle_and_helpers_non_empty() {
    let b = prompts::bundle();
    assert_ne!(b.compact.len(), 0);
    assert_ne!(b.plan_judge.len(), 0);
    assert_ne!(b.hook_prompt.len(), 0);
    assert!(prompts::standing("Always use TypeScript").contains("TypeScript"));
    assert_eq!(prompts::standing("   "), "");
    assert!(prompts::standing_changed("New rule").contains("New rule"));
    assert!(prompts::goal_round("Ship v2", 2, 5).contains("Ship v2"));
    assert!(prompts::hook_stop("Fix lint").contains("Fix lint"));
    assert!(prompts::team_back("Team summary").contains("Team summary"));
    assert!(prompts::team_lost("Lost summary").contains("Lost summary"));
}

#[test]
fn tool_defs_and_describe_and_is_looking() {
    let shared = defs::shared_core_defs();
    assert!(shared.is_object());
    let ds = defs::design_studio_defs();
    assert_ne!(ds.len(), 0);

    let main_tools = defs::declared_for_role(&defs::DeclaredRoleInput {
        role: "main".to_string(),
        delegate: true,
        architect: false,
        early: false,
        coach: false,
        brain_talk: true,
        preset_ids: vec!["idea".to_string()],
        news_templates: vec!["stats".to_string()],
        news_tones: vec!["info".to_string()],
    });
    assert_ne!(main_tools.len(), 0);
    assert!(main_tools.iter().any(|d| d["name"] == "subagent_spawn"));

    let worker_tools = defs::declared_for_role(&defs::DeclaredRoleInput {
        role: "worker".to_string(),
        delegate: false,
        architect: false,
        early: false,
        coach: false,
        brain_talk: false,
        preset_ids: Vec::new(),
        news_templates: Vec::new(),
        news_tones: Vec::new(),
    });
    assert!(!worker_tools.iter().any(|d| d["name"] == "team_start"));

    assert!(describe::describe("base", "read_file", &json!({ "path": "src/lib.rs" })).is_some());
    assert!(describe::describe("base", "shell", &json!({ "command": "cargo test" })).is_some());
    assert!(!describe::is_looking("base", "read_file", &json!({ "path": "a.rs" })));
    assert!(describe::is_looking("design", "design_preview", &json!({ "action": "inspect" })));
}

#[test]
fn runtime_todos_present_ask_user_and_goal_update() {
    let env_txt = runtime::environment_text("win32", "10.0", "2026-01-01", Some("C:\\proj"), "see");
    assert!(env_txt.contains("Windows"));

    let todos = runtime::normalize_todos(&json!({
        "todos": [
            { "content": "Step 1", "status": "completed" },
            { "content": "Step 2", "status": "in_progress" },
            { "content": "   ", "status": "pending" }
        ]
    }));
    assert_eq!(todos["todos"].as_array().map(Vec::len), Some(2));
    assert!(todos["reply"].as_str().is_some_and(|s| !s.is_empty()));

    let td = TempDir::new("present");
    let f = td.0.join("report.md");
    std::fs::write(&f, "# Report").expect("write");
    let pres = runtime::prepare_present(
        Some(td.0.to_str().unwrap_or("")),
        &json!({ "files": [{ "path": "report.md", "description": "Final report" }, { "path": "missing.md" }] }),
    );
    assert_eq!(pres["shown"].as_array().map(Vec::len), Some(1));
    assert!(pres["reply"].as_str().is_some_and(|s| s.contains("report.md")));

    let q_ok = runtime::parse_ask_user(&json!({
        "title": "Pick database",
        "questions": [{ "question": "Which DB?", "options": ["SQLite", "Postgres"] }]
    }));
    assert_eq!(q_ok["questions"].as_array().map(Vec::len), Some(1));
    assert_eq!(q_ok["questions"][0]["options"].as_array().map(Vec::len), Some(2));

    let q_empty = runtime::parse_ask_user(&json!({ "questions": [] }));
    assert!(q_empty.get("error").is_some());

    let g_err = runtime::eval_goal_update("worker-1", &json!({ "status": "complete" }));
    assert!(g_err.get("error").is_some());
    let g_ok = runtime::eval_goal_update("main", &json!({ "status": "complete", "summary": "Done" }));
    assert_eq!(g_ok["status"], "complete");
    assert_eq!(g_ok["reply"], "Goal marked complete.");
}

#[test]
fn upgrade_environment_text_windows_and_no_empty_date() {
    let env = zenith_harness::runtime::environment_text("win32", "", "", Some("C:\\repo"), "");
    assert!(env.contains("Windows"));
    assert!(env.contains("PowerShell"));
    assert!(!env.contains("date ."));
}
