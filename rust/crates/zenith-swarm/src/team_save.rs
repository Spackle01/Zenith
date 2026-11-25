//! Interrupted-team snapshot persistence & pruning matching `app/team-save.cjs`.

use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use zenith_core::fsutil::write_atomic;
use zenith_core::secrets::redact_secrets;

const MAX_AGE_MS: u64 = 14 * 24 * 3600 * 1000;
const MAX_FILES: usize = 60;
const MAX_BYTES: usize = 8 * 1024 * 1024;

fn valid_session(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn file_of(dir: &Path, session: &str) -> Option<PathBuf> {
    valid_session(session).then(|| dir.join(format!("{session}.json")))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

fn prune(dir: &Path, now: u64) {
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<(PathBuf, u64)> = rd
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            let is_json = p
                .extension()
                .and_then(|s| s.to_str())
                .is_some_and(|s| s.eq_ignore_ascii_case("json"));
            if !is_json {
                return None;
            }
            let t = fs::metadata(&p).and_then(|m| m.modified()).map_or(0, |mt| {
                mt.duration_since(UNIX_EPOCH)
                    .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(0))
            });
            Some((p, t))
        })
        .collect();
    entries.sort_by_key(|a| std::cmp::Reverse(a.1));
    for (idx, (p, t)) in entries.into_iter().enumerate() {
        if idx >= MAX_FILES - 1 || now.saturating_sub(t) > MAX_AGE_MS {
            let _ = fs::remove_file(p);
        }
    }
}

/// Persist one team snapshot atomically, masking embedded API keys cleanly.
pub fn save(dir: &Path, session: &str, text: &str, agents: &Value, team: &Value) -> bool {
    let Some(file) = file_of(dir, session) else {
        return false;
    };
    let body: String = text.trim().chars().take(12_000).collect();
    if body.is_empty() {
        let _ = fs::remove_file(&file);
        return true;
    }
    if fs::create_dir_all(dir).is_err() {
        return false;
    }
    let now = now_ms();
    prune(dir, now);
    let list = agents.as_array().cloned().unwrap_or_default();
    let team_val = if team.is_object() {
        team.clone()
    } else {
        Value::Null
    };
    let payload = json!({
        "at": now,
        "text": body,
        "agents": list,
        "team": team_val,
    });
    let mut masked = redact_secrets(&payload.to_string());
    if masked.len() > MAX_BYTES {
        masked = json!({
            "at": now,
            "text": body,
            "agents": [],
            "team": Value::Null,
        })
        .to_string();
    }
    write_atomic(&file, masked.as_bytes()).is_ok()
}

/// Consume a saved snapshot once and delete its backing file cleanly.
pub fn take(dir: &Path, session: &str) -> Value {
    let none = json!({ "text": "", "agents": [], "team": Value::Null });
    let Some(file) = file_of(dir, session) else {
        return none;
    };
    let Ok(raw) = fs::read_to_string(&file) else {
        return none;
    };
    let _ = fs::remove_file(&file);
    let Ok(rec) = serde_json::from_str::<Value>(&raw) else {
        return none;
    };
    let Some(text) = rec.get("text").and_then(Value::as_str) else {
        return none;
    };
    let at = rec.get("at").and_then(Value::as_u64).unwrap_or(0);
    if now_ms().saturating_sub(at) >= MAX_AGE_MS {
        return none;
    }
    let agents = rec
        .get("agents")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let team = rec
        .get("team")
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or(Value::Null);
    json!({
        "text": text,
        "agents": agents,
        "team": team,
    })
}
