//! Compact, workspace-scoped session handoff persistence for seamless future AI pickup.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use zenith_core::fsutil::write_json;

pub const DEFAULT_MAX_AGE_SECS: u64 = 7 * 24 * 60 * 60;
const MAX_GOAL_CHARS: usize = 300;
const MAX_SUMMARY_CHARS: usize = 600;
const MAX_FILES: usize = 12;
const MAX_TODOS: usize = 8;
const MAX_SKILLS: usize = 8;
const MAX_GROUPS: usize = 8;
const MAX_TOOLS: usize = 24;
const MAX_NOTE_CHARS: usize = 900;

/// Compact session handoff snapshot stored per workspace root.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionHandoff {
    pub version: u32,
    pub updated_at: u64,
    pub workspace: String,
    pub session: String,
    pub studio: String,
    pub goal: String,
    pub summary: String,
    #[serde(default)]
    pub changed_files: Vec<String>,
    #[serde(default)]
    pub open_todos: Vec<String>,
    #[serde(default)]
    pub active_skills: Vec<String>,
    #[serde(default)]
    pub unlocked_groups: Vec<String>,
    #[serde(default)]
    pub unlocked_tools: Vec<String>,
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

fn clip(s: &str, max: usize) -> String {
    let flat: String = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        flat
    } else {
        let head: String = flat.chars().take(max.saturating_sub(1)).collect();
        format!("{head}…")
    }
}

fn clean_list(v: Option<&Value>, max_items: usize, max_item_chars: usize) -> Vec<String> {
    let Some(arr) = v.and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in arr {
        let s = match item {
            Value::String(st) => clip(st, max_item_chars),
            Value::Object(map) => {
                let path = map
                    .get("path")
                    .or_else(|| map.get("content"))
                    .or_else(|| map.get("id"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                clip(path, max_item_chars)
            }
            _ => String::new(),
        };
        if !s.is_empty() && !out.contains(&s) {
            out.push(s);
            if out.len() >= max_items {
                break;
            }
        }
    }
    out
}

/// Deterministic FNV-1a 64-bit hex key for a normalized workspace path.
#[must_use]
pub fn workspace_key(root: &str) -> String {
    let trimmed = root.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let norm = fs::canonicalize(trimmed).map_or_else(
        |_| trimmed.replace('\\', "/").to_ascii_lowercase(),
        |p| p.to_string_lossy().replace('\\', "/").to_ascii_lowercase(),
    );
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for b in norm.as_bytes() {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{hash:016x}")
}

fn handoff_path(dir: &Path, root: &str) -> Option<(String, PathBuf)> {
    let key = workspace_key(root);
    if key.is_empty() {
        return None;
    }
    Some((key.clone(), dir.join(format!("{key}.json"))))
}

/// Save a compact workspace handoff atomically. Refuses empty root or completely empty payload.
pub fn save_handoff(dir: &Path, root: &str, payload: &Value) -> Value {
    let Some((key, path)) = handoff_path(dir, root) else {
        return json!({ "ok": false, "error": "Missing workspace root." });
    };
    let studio = payload
        .get("studio")
        .and_then(Value::as_str)
        .map_or("base", str::trim)
        .to_ascii_lowercase();
    let session = clip(
        payload
            .get("session")
            .and_then(Value::as_str)
            .unwrap_or(""),
        80,
    );
    let goal = clip(
        payload.get("goal").and_then(Value::as_str).unwrap_or(""),
        MAX_GOAL_CHARS,
    );
    let summary = clip(
        payload
            .get("summary")
            .and_then(Value::as_str)
            .unwrap_or(""),
        MAX_SUMMARY_CHARS,
    );
    let changed_files = clean_list(payload.get("changedFiles"), MAX_FILES, 160);
    if goal.is_empty() && summary.is_empty() && changed_files.is_empty() {
        return json!({ "ok": false, "error": "Empty handoff payload skipped." });
    }
    let updated_at = payload
        .get("updatedAt")
        .and_then(Value::as_u64)
        .unwrap_or_else(now_secs);
    let doc = SessionHandoff {
        version: 1,
        updated_at,
        workspace: root.trim().to_string(),
        session,
        studio: if studio.is_empty() {
            "base".to_string()
        } else {
            studio
        },
        goal,
        summary,
        changed_files,
        open_todos: clean_list(payload.get("openTodos"), MAX_TODOS, 140),
        active_skills: clean_list(payload.get("activeSkills"), MAX_SKILLS, 60),
        unlocked_groups: clean_list(payload.get("unlockedGroups"), MAX_GROUPS, 40),
        unlocked_tools: clean_list(payload.get("unlockedTools"), MAX_TOOLS, 50),
    };
    let Ok(val) = serde_json::to_value(&doc) else {
        return json!({ "ok": false, "error": "Failed to serialize handoff." });
    };
    if let Err(err) = write_json(&path, &val, false) {
        return json!({ "ok": false, "error": err.to_string() });
    }
    json!({
        "ok": true,
        "key": key,
        "path": path.to_string_lossy(),
        "updatedAt": doc.updated_at,
    })
}

/// Load a workspace handoff if present, valid, and newer than `max_age_secs`.
#[must_use]
pub fn load_handoff(dir: &Path, root: &str, max_age_secs: u64) -> Option<SessionHandoff> {
    let (_, path) = handoff_path(dir, root)?;
    let raw = fs::read_to_string(&path).ok()?;
    let doc: SessionHandoff = serde_json::from_str(&raw).ok()?;
    let limit = if max_age_secs == 0 {
        DEFAULT_MAX_AGE_SECS
    } else {
        max_age_secs
    };
    let age = now_secs().saturating_sub(doc.updated_at);
    if age > limit {
        return None;
    }
    if doc.goal.is_empty() && doc.summary.is_empty() && doc.changed_files.is_empty() {
        return None;
    }
    Some(doc)
}

/// Format a concise `<= 900` char handoff block for injection into a new session's first user message.
#[must_use]
pub fn format_handoff_note(handoff: &SessionHandoff) -> String {
    let mut lines = vec![format!(
        "[Zenith Previous Session Handoff · studio={}]",
        handoff.studio
    )];
    if !handoff.goal.is_empty() {
        lines.push(format!("Last goal: {}", handoff.goal));
    }
    if !handoff.changed_files.is_empty() {
        lines.push(format!("Touched files: {}", handoff.changed_files.join(", ")));
    }
    if !handoff.open_todos.is_empty() {
        lines.push(format!("Open todos: {}", handoff.open_todos.join("; ")));
    }
    if !handoff.active_skills.is_empty() {
        lines.push(format!("Skills used: {}", handoff.active_skills.join(", ")));
    }
    if !handoff.unlocked_groups.is_empty() {
        lines.push(format!(
            "Prior capability groups: {}",
            handoff.unlocked_groups.join(", ")
        ));
    }
    if !handoff.summary.is_empty() {
        lines.push(format!("Outcome: {}", handoff.summary));
    }
    lines.push(
        "Pick up smoothly if the user is continuing this work; otherwise ignore and handle the new request."
            .to_string(),
    );
    let joined = lines.join("\n");
    if joined.chars().count() <= MAX_NOTE_CHARS {
        joined
    } else {
        let mut head: String = joined.chars().take(MAX_NOTE_CHARS - 1).collect();
        head.push('…');
        head
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct TempDir(PathBuf);
    impl TempDir {
        fn new() -> Self {
            static SEQ: AtomicU64 = AtomicU64::new(1);
            let n = SEQ.fetch_add(1, Ordering::Relaxed);
            let d = std::env::temp_dir().join(format!("zenith-handoff-test-{}-{n}", std::process::id()));
            let _ = fs::remove_dir_all(&d);
            fs::create_dir_all(&d).expect("mkdir");
            Self(d)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn handoff_save_load_expiry_and_formatting() {
        let dir = TempDir::new();
        let ws = dir.0.join("ws");
        fs::create_dir_all(&ws).expect("ws mkdir");
        let ws_str = ws.to_string_lossy().to_string();

        let saved = save_handoff(
            &dir.0,
            &ws_str,
            &json!({
                "session": "sess-1",
                "studio": "base",
                "goal": "Implement smart_call auto-injection",
                "summary": "Added Jev router integration and verified tests.",
                "changedFiles": ["rust/crates/zenith-harness/src/jev_router.rs", "app/chat.cjs"],
                "openTodos": ["Run Windows cross-build"],
                "activeSkills": ["rust-clean-code"],
                "unlockedGroups": ["web_research"],
                "unlockedTools": ["web_search"],
            }),
        );
        assert_eq!(saved["ok"], true);

        let loaded = load_handoff(&dir.0, &ws_str, DEFAULT_MAX_AGE_SECS).expect("loaded handoff");
        assert_eq!(loaded.studio, "base");
        assert_eq!(loaded.changed_files.len(), 2);
        assert_eq!(loaded.unlocked_groups, vec!["web_research"]);

        let note = format_handoff_note(&loaded);
        assert!(note.starts_with("[Zenith Previous Session Handoff · studio=base]"));
        assert!(note.contains("Touched files:"));
        assert!(note.chars().count() <= MAX_NOTE_CHARS);

        // Expired handoff returns None
        save_handoff(
            &dir.0,
            &ws_str,
            &json!({
                "goal": "Old goal",
                "summary": "Old summary",
                "updatedAt": 1000,
            }),
        );
        assert!(load_handoff(&dir.0, &ws_str, DEFAULT_MAX_AGE_SECS).is_none());
    }
}
