//! Chat conversation persistence and fast cached full-text search matching `app/history.cjs`.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};
use zenith_core::fsutil::write_json;
use zenith_core::textutil::one_line;

const SEARCH_TEXT_MAX: usize = 300_000;

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Chat summary item returned by `list_chats`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatListEntry {
    pub id: String,
    pub title: String,
    pub created_at: u64,
    pub updated_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
}

/// Derive concise chat title from first user message.
pub fn title_of(messages: &[Value]) -> String {
    let first = messages
        .iter()
        .find(|m| m.get("role").and_then(Value::as_str) == Some("user"))
        .and_then(|m| m.get("content").and_then(Value::as_str))
        .unwrap_or("");
    one_line(first, Some(80))
}

/// List saved conversations sorted newest first.
pub fn list_chats(chats_dir: &Path) -> Vec<ChatListEntry> {
    let Ok(rd) = fs::read_dir(chats_dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for ent in rd.flatten() {
        let p = ent.path();
        if p.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Some(stem) = p.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if !valid_id(stem) {
            continue;
        }
        if let Ok(raw) = fs::read_to_string(&p)
            && let Ok(doc) = serde_json::from_str::<Value>(&raw)
            && let Some(id) = doc.get("id").and_then(Value::as_str)
        {
            out.push(ChatListEntry {
                id: id.to_string(),
                title: doc
                    .get("title")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                created_at: doc.get("createdAt").and_then(Value::as_u64).unwrap_or(0),
                updated_at: doc.get("updatedAt").and_then(Value::as_u64).unwrap_or(0),
                project_id: doc
                    .get("projectId")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string),
            });
        }
    }
    out.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then_with(|| a.id.cmp(&b.id))
    });
    out
}

/// Read full conversation JSON by ID.
pub fn get_chat(chats_dir: &Path, id: &str) -> Option<Value> {
    if !valid_id(id) {
        return None;
    }
    let raw = fs::read_to_string(chats_dir.join(format!("{id}.json"))).ok()?;
    serde_json::from_str(&raw).ok()
}

/// Save sanitized conversation document atomically.
pub fn save_chat(chats_dir: &Path, chat: &Value) -> bool {
    let Some(id) = chat
        .get("id")
        .and_then(Value::as_str)
        .filter(|s| valid_id(s))
    else {
        return false;
    };
    let Some(raw_msgs) = chat.get("messages").and_then(Value::as_array) else {
        return false;
    };
    let msgs: Vec<Value> = raw_msgs
        .iter()
        .filter_map(|m| {
            let role = m.get("role").and_then(Value::as_str)?;
            if role != "user" && role != "assistant" {
                return None;
            }
            let content = m.get("content").and_then(Value::as_str)?;
            let cut: String = content.chars().take(50_000).collect();
            let mut obj = serde_json::Map::new();
            obj.insert("role".to_string(), Value::String(role.to_string()));
            obj.insert("content".to_string(), Value::String(cut));
            if role == "user"
                && let Some(atts) = m.get("attachments").and_then(Value::as_array)
            {
                let clean_atts: Vec<Value> = atts
                    .iter()
                    .take(8)
                    .filter_map(|a| {
                        let p = a.get("path").and_then(Value::as_str).filter(|s| !s.is_empty())?;
                        Some(serde_json::json!({
                            "path": p.chars().take(600).collect::<String>(),
                            "name": a.get("name").and_then(Value::as_str).unwrap_or("").chars().take(160).collect::<String>(),
                            "image": a.get("image").and_then(Value::as_bool) == Some(true),
                        }))
                    })
                    .collect();
                if !clean_atts.is_empty() {
                    obj.insert("attachments".to_string(), Value::Array(clean_atts));
                }
            }
            Some(Value::Object(obj))
        })
        .collect();

    if msgs.is_empty() {
        return false;
    }

    let prev_doc = get_chat(chats_dir, id);
    let prev_created = prev_doc
        .as_ref()
        .and_then(|d| d.get("createdAt").and_then(Value::as_u64));
    let prev_project = prev_doc
        .as_ref()
        .and_then(|d| d.get("projectId").and_then(Value::as_str))
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(0));
    let session = chat
        .get("session")
        .and_then(Value::as_str)
        .filter(|s| valid_id(s))
        .unwrap_or(id);
    let project_id = chat
        .get("projectId")
        .and_then(Value::as_str)
        .filter(|s| valid_id(s))
        .map(str::to_string)
        .or(prev_project);

    let mut doc = serde_json::json!({
        "id": id,
        "title": title_of(&msgs),
        "createdAt": prev_created.unwrap_or(now),
        "updatedAt": now,
        "session": session,
        "model": chat.get("model").cloned().unwrap_or(Value::Null),
        "messages": msgs,
    });
    if let Some(obj) = doc.as_object_mut() {
        if let Some(pid) = project_id {
            obj.insert("projectId".to_string(), Value::String(pid));
        }
        for opt_key in ["presented", "changed", "questions"] {
            if let Some(arr) = chat.get(opt_key).and_then(Value::as_array)
                && !arr.is_empty()
            {
                obj.insert(
                    opt_key.to_string(),
                    Value::Array(arr.iter().take(40).cloned().collect()),
                );
            }
        }
    }
    write_json(&chats_dir.join(format!("{id}.json")), &doc, false).is_ok()
}

/// Remove a chat file from disk.
pub fn remove_chat(chats_dir: &Path, id: &str) -> bool {
    if !valid_id(id) {
        return false;
    }
    let _ = fs::remove_file(chats_dir.join(format!("{id}.json")));
    true
}

/// Cached mtime-indexed keyword search over all saved chat histories.
#[derive(Debug, Default)]
pub struct HistoryIndex {
    entries: BTreeMap<String, (Option<SystemTime>, u64, String)>,
}

impl HistoryIndex {
    pub fn search(&mut self, chats_dir: &Path, query: &str, limit: usize) -> Vec<String> {
        let words: Vec<String> = query
            .to_ascii_lowercase()
            .split_whitespace()
            .filter(|w| !w.is_empty())
            .take(8)
            .map(str::to_string)
            .collect();
        if words.is_empty() || words.iter().map(String::len).sum::<usize>() < 2 {
            return Vec::new();
        }
        let Ok(rd) = fs::read_dir(chats_dir) else {
            return Vec::new();
        };
        let mut live = Vec::new();
        for ent in rd.flatten() {
            let p = ent.path();
            if p.extension().and_then(|e| e.to_str()) == Some("json")
                && let Some(stem) = p.file_stem().and_then(|s| s.to_str())
                && valid_id(stem)
            {
                live.push((stem.to_string(), p));
            }
        }
        let live_names: std::collections::HashSet<&str> =
            live.iter().map(|(s, _)| s.as_str()).collect();
        self.entries.retain(|k, _| live_names.contains(k.as_str()));

        let mut matches = Vec::new();
        for (id, p) in &live {
            let Ok(st) = fs::metadata(p) else {
                self.entries.remove(id);
                continue;
            };
            let mtime = st.modified().ok();
            let size = st.len();
            let needs_reload = match self.entries.get(id) {
                Some((m, s, _)) => *m != mtime || *s != size,
                None => true,
            };
            if needs_reload {
                let Ok(raw) = fs::read_to_string(p) else {
                    self.entries.remove(id);
                    continue;
                };
                let Ok(doc) = serde_json::from_str::<Value>(&raw) else {
                    self.entries.remove(id);
                    continue;
                };
                let body: String = doc
                    .get("messages")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|m| m.get("content").and_then(Value::as_str))
                            .collect::<Vec<_>>()
                            .join("\n")
                    })
                    .unwrap_or_default()
                    .to_ascii_lowercase()
                    .chars()
                    .take(SEARCH_TEXT_MAX)
                    .collect();
                self.entries.insert(id.clone(), (mtime, size, body));
            }
            if let Some((_, _, text)) = self.entries.get(id)
                && words.iter().all(|w| text.contains(w))
            {
                matches.push(id.clone());
                if matches.len() >= limit.max(1) {
                    break;
                }
            }
        }
        matches
    }
}
