//! Comprehensive integration & parity test suite for `zenith-knowledge`.

use serde_json::json;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use zenith_knowledge::{automations, brain, brain_talk, history, library, news, projects};

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        static SEQ: AtomicU64 = AtomicU64::new(1);
        let n = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "zenith-kb-test-{}-{}-{n}",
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
fn automations_schedule_parsing_and_next_run() {
    let daily = automations::parse_schedule("daily 09:30 check logs").expect("daily");
    assert!(matches!(daily.cadence, automations::Cadence::Daily { .. }));
    let next = automations::next_run_ms(&daily.cadence, 1_700_000_000_000);
    assert!(next > 1_700_000_000_000);

    let hourly = automations::parse_schedule("every 2h run healthcheck").expect("hourly");
    let next_h = automations::next_run_ms(&hourly.cadence, 1_700_000_000_000);
    assert!(next_h > 1_700_000_000_000);
}

#[test]
fn brain_wikilinks_paths_validation_and_scan() {
    let links = brain::extract_wikilinks("See [[Architecture]] and [[Decisions/Auth|Auth Note]] and ![[Diagram]].");
    assert!(links.iter().any(|l| l == "Architecture"));
    assert!(links.iter().any(|l| l == "Decisions/Auth"));

    assert!(brain::validate_brain_name("Main Brain").is_some());
    assert!(brain::validate_brain_name("../escape").is_none());
    assert!(brain::validate_brain_name("").is_none());

    assert!(brain::safe_note_rel("Decisions/Cache.md").is_some());
    assert!(brain::safe_note_rel("../../secret.md").is_none());

    let td = TempDir::new("brain-scan");
    std::fs::create_dir_all(td.path().join("Decisions")).expect("mkdir");
    std::fs::write(
        td.path().join("Decisions/Auth.md"),
        "---\ntitle: Auth\ntags: [security]\n---\nUses [[Tokens]].\n",
    )
    .expect("write note");
    let scanned = brain::scan_brain(td.path());
    assert_eq!(scanned.len(), 1);
    assert_eq!(scanned[0].title, "Auth");
}

#[test]
fn brain_talk_topic_key_and_clean_text() {
    assert_eq!(brain_talk::topic_key("  API   Design / v2! "), "api design / v2!");
    assert_eq!(brain_talk::clean_text("  hello\r\nworld  "), "hello\nworld");
}

#[test]
fn history_save_get_list_remove_and_title() {
    let td = TempDir::new("history");
    let messages = vec![
        json!({ "role": "user", "content": "Build a Rust parser for JSON" }),
        json!({ "role": "assistant", "content": "Here is the implementation." }),
    ];
    let doc = json!({
        "id": "chat-1",
        "session": "chat-1",
        "messages": messages,
    });
    assert!(history::save_chat(td.path(), &doc));

    let list = history::list_chats(td.path());
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].id, "chat-1");

    let got = history::get_chat(td.path(), "chat-1").expect("get_chat");
    assert_eq!(got["id"], "chat-1");

    let title = history::title_of(&messages);
    assert!(title.contains("Rust parser"));

    assert!(history::remove_chat(td.path(), "chat-1"));
    assert_eq!(history::list_chats(td.path()).len(), 0);
}

#[test]
fn library_frontmatter_and_projects_helpers() {
    let (head, body) = library::parse_frontmatter("---\nid: test-skill\ntitle: Test Skill\n---\nBody line")
        .expect("parse_frontmatter");
    assert_eq!(head.get("id").map(String::as_str), Some("test-skill"));
    assert!(body.contains("Body line"));

    assert_eq!(projects::clean_name("  My   Project!! ").as_deref(), Some("My Project!!"));
    assert_eq!(projects::folder_name("My Project").as_deref(), Some("My Project"));

    let td = TempDir::new("projects");
    let state_file = td.path().join("projects.json");
    let base_dir = td.path().join("workspaces");
    let (created, rec) = projects::ensure_project(&state_file, &base_dir, "Alpha", "proj-1")
        .expect("ensure_project");
    assert!(created);
    assert_eq!(rec.name, "Alpha");
    let st = projects::load_state(&state_file);
    assert_eq!(st.active, "proj-1");

    let mut eng = news::NewsEngine::default();
    let alive = BTreeMap::new();
    let posted = eng.post(
        "main",
        "Lead",
        &json!({ "key": "k1", "template": "stat", "title": "Build", "number": "100%" }),
        1_700_000_000_000,
        &alive,
        &json!({}),
        &json!({}),
    );
    assert!(posted.get("error").is_none(), "unexpected error: {posted}");
    assert_eq!(eng.list().len(), 1);
    eng.reset();
    assert_eq!(eng.list().len(), 0);
}
