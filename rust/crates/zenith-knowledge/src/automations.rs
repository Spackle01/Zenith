//! Scheduled automation command parsing & next-due evaluation matching `app/automations.cjs`.

use chrono::{Local, TimeZone};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::Path;
use std::sync::LazyLock;
use zenith_core::fsutil::write_json;
use zenith_core::textutil::one_line;

pub const MAX_TASKS: usize = 20;

const MIN_MINUTES: i64 = 5;
const MAX_MINUTES: i64 = 30 * 24 * 60;
const MAX_PROMPT: usize = 4000;
const SYNTAX: &str = "Write /schedule every 2h <what to do>, or /schedule daily 09:00 <what to do>. Add --changes first to let it change files.";

static FLAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^--(changes|write)\b\s*").expect("flag regex"));
static EVERY_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^every\s+(\d+(?:\.\d+)?)\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?)\b\s*")
        .expect("every regex")
});
static HOURLY_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^hourly\b\s*").expect("hourly regex"));
static DAILY_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^daily(?:\s+at)?\s+(\d{1,2}):(\d{2})\b\s*").expect("daily regex")
});

/// Parsed automation cadence.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Cadence {
    Every { minutes: i64 },
    Daily { at: String },
}

/// Parsed `/schedule` invocation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ParsedSchedule {
    pub cadence: Cadence,
    pub changes: bool,
    pub prompt: String,
    pub name: String,
}

/// Parse `/schedule` text arguments cleanly.
pub fn parse_schedule(text: &str) -> Result<ParsedSchedule, String> {
    let mut rest = text.trim();
    let mut changes = false;
    while let Some(m) = FLAG_RE.find(rest) {
        changes = true;
        rest = &rest[m.end()..];
    }

    let (cadence, consumed) = if let Some(caps) = EVERY_RE.captures(rest) {
        let val: f64 = caps
            .get(1)
            .and_then(|m| m.as_str().parse().ok())
            .unwrap_or(0.0);
        let unit = caps
            .get(2)
            .and_then(|m| m.as_str().chars().next())
            .unwrap_or('m')
            .to_ascii_lowercase();
        let mult = match unit {
            'd' => 1440.0,
            'h' => 60.0,
            _ => 1.0,
        };
        #[allow(clippy::cast_possible_truncation)]
        let minutes = (val * mult).round() as i64;
        if minutes < MIN_MINUTES {
            return Err(format!("Not more often than every {MIN_MINUTES} minutes."));
        }
        if minutes > MAX_MINUTES {
            return Err("Not less often than every 30 days.".to_string());
        }
        (
            Cadence::Every { minutes },
            caps.get(0).map_or(0, |m| m.end()),
        )
    } else if let Some(m) = HOURLY_RE.find(rest) {
        (Cadence::Every { minutes: 60 }, m.end())
    } else if let Some(caps) = DAILY_RE.captures(rest) {
        let h: u32 = caps
            .get(1)
            .and_then(|m| m.as_str().parse().ok())
            .unwrap_or(99);
        let min: u32 = caps
            .get(2)
            .and_then(|m| m.as_str().parse().ok())
            .unwrap_or(99);
        if h > 23 || min > 59 {
            return Err("That is not a time of day: write it as 09:00.".to_string());
        }
        (
            Cadence::Daily {
                at: format!("{h:02}:{min:02}"),
            },
            caps.get(0).map_or(0, |m| m.end()),
        )
    } else {
        return Err(SYNTAX.to_string());
    };

    let prompt: String = rest[consumed..].trim().chars().take(MAX_PROMPT).collect();
    if prompt.is_empty() {
        return Err(format!("What should it do? {SYNTAX}"));
    }
    let name = one_line(&prompt, Some(48));
    Ok(ParsedSchedule {
        cadence,
        changes,
        prompt,
        name,
    })
}

/// Compute next run epoch milliseconds for `cadence` from `base_ms`.
pub fn next_run_ms(cadence: &Cadence, base_ms: i64) -> i64 {
    match cadence {
        Cadence::Every { minutes } => base_ms.saturating_add(minutes.saturating_mul(60_000)),
        Cadence::Daily { at } => {
            let mut parts = at.split(':');
            let h: u32 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(9);
            let m: u32 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
            let Some(dt) = Local.timestamp_millis_opt(base_ms).earliest() else {
                return base_ms + 86_400_000;
            };
            let date = dt.date_naive();
            let target_naive = date
                .and_hms_opt(h, m, 0)
                .unwrap_or_else(|| dt.naive_local());
            let mut cand = Local
                .from_local_datetime(&target_naive)
                .earliest()
                .map_or(base_ms, |d| d.timestamp_millis());
            if cand <= base_ms
                && let Some(next_day) = date.succ_opt()
                && let Some(nt) = next_day.and_hms_opt(h, m, 0)
            {
                cand = Local
                    .from_local_datetime(&nt)
                    .earliest()
                    .map_or(cand + 86_400_000, |d| d.timestamp_millis());
            }
            cand
        }
    }
}

fn id_ok(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 40
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

#[must_use]
pub fn when_of(t: &Value) -> String {
    if let Some(at) = t
        .get("daily")
        .and_then(|d| d.get("at"))
        .and_then(Value::as_str)
    {
        return format!("daily {at}");
    }
    let m = t
        .get("every")
        .and_then(|e| e.get("minutes"))
        .and_then(Value::as_i64)
        .unwrap_or(60);
    if m % 1440 == 0 {
        format!("every {} d", m / 1440)
    } else if m % 60 == 0 {
        format!("every {} h", m / 60)
    } else {
        format!("every {m} min")
    }
}

#[must_use]
pub fn next_run_of(t: &Value) -> i64 {
    let last_at = t
        .get("lastRun")
        .and_then(|l| l.get("at"))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let since = t.get("since").and_then(Value::as_i64).unwrap_or(0);
    let base = last_at.max(since);
    let cadence = if let Some(at) = t
        .get("daily")
        .and_then(|d| d.get("at"))
        .and_then(Value::as_str)
    {
        Cadence::Daily { at: at.to_string() }
    } else {
        let m = t
            .get("every")
            .and_then(|e| e.get("minutes"))
            .and_then(Value::as_i64)
            .unwrap_or(60);
        Cadence::Every { minutes: m }
    };
    next_run_ms(&cadence, base)
}

#[must_use]
pub fn is_model_spec(m: &Value) -> bool {
    m.as_object().is_some_and(|o| {
        o.get("provider")
            .and_then(Value::as_str)
            .is_some_and(|s| s.len() < 80)
            && o.get("id")
                .and_then(Value::as_str)
                .is_some_and(|s| s.len() < 160)
    })
}

#[must_use]
pub fn clean_task(t: &Value, now_ms: i64) -> Option<Value> {
    let obj = t.as_object()?;
    let id = obj.get("id").and_then(Value::as_str).filter(|s| id_ok(s))?;
    let prompt = obj
        .get("prompt")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())?;
    let folder = obj.get("folder").and_then(Value::as_str)?;
    let model = obj.get("model")?;
    if !is_model_spec(model) {
        return None;
    }
    let every = obj
        .get("every")
        .and_then(|e| e.get("minutes"))
        .and_then(Value::as_f64)
        .filter(|&m| m >= 5.0)
        .map(|m| {
            #[allow(clippy::cast_possible_truncation)]
            let mins = (m.round() as i64).min(MAX_MINUTES);
            json!({ "minutes": mins })
        });
    let daily = obj
        .get("daily")
        .and_then(|d| d.get("at"))
        .and_then(Value::as_str)
        .filter(|at| at.len() == 5 && at.as_bytes()[2] == b':' && at[..2].bytes().all(|b| b.is_ascii_digit()) && at[3..].bytes().all(|b| b.is_ascii_digit()))
        .map(|at| json!({ "at": at }));
    if every.is_none() && daily.is_none() {
        return None;
    }
    let last_run = obj
        .get("lastRun")
        .and_then(Value::as_object)
        .filter(|l| l.get("at").and_then(Value::as_i64).is_some_and(|a| a > 0))
        .map_or(Value::Null, |l| {
            let cid = l
                .get("chatId")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
                .unwrap_or("");
            json!({
                "at": l.get("at").and_then(Value::as_i64).unwrap_or(0),
                "ok": l.get("ok").and_then(Value::as_bool).unwrap_or(false),
                "chatId": cid,
                "summary": one_line(l.get("summary").and_then(Value::as_str).unwrap_or(""), Some(300)),
                "ms": l.get("ms").and_then(Value::as_i64).unwrap_or(0).max(0),
            })
        });
    let since = obj
        .get("since")
        .and_then(Value::as_i64)
        .or_else(|| obj.get("createdAt").and_then(Value::as_i64))
        .unwrap_or(now_ms);
    let mid = model.get("id").and_then(Value::as_str).unwrap_or("");
    let prompt_clamped: String = prompt.chars().take(MAX_PROMPT).collect();
    let name_src = obj.get("name").and_then(Value::as_str).unwrap_or(prompt);
    let effort: String = obj
        .get("effort")
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .take(20)
        .collect();
    Some(json!({
        "id": id,
        "name": one_line(name_src, Some(48)),
        "prompt": prompt_clamped,
        "folder": folder,
        "model": {
            "group": model.get("group").and_then(Value::as_str).unwrap_or(""),
            "provider": model.get("provider").and_then(Value::as_str).unwrap_or(""),
            "id": mid,
            "name": model.get("name").and_then(Value::as_str).unwrap_or(mid),
        },
        "effort": effort,
        "changes": obj.get("changes").and_then(Value::as_bool) == Some(true),
        "every": every.unwrap_or(Value::Null),
        "daily": if obj.get("every").and_then(|e| e.get("minutes")).and_then(Value::as_f64).is_some_and(|m| m >= 5.0) { Value::Null } else { daily.unwrap_or(Value::Null) },
        "enabled": obj.get("enabled").and_then(Value::as_bool) != Some(false),
        "since": since,
        "lastRun": last_run,
    }))
}

#[must_use]
pub fn view_task(t: &Value, running: &str, queued: &[String]) -> Value {
    let id = t.get("id").and_then(Value::as_str).unwrap_or("");
    let enabled = t.get("enabled").and_then(Value::as_bool).unwrap_or(false);
    json!({
        "id": id,
        "name": t.get("name").cloned().unwrap_or(json!("")),
        "prompt": t.get("prompt").cloned().unwrap_or(json!("")),
        "folder": t.get("folder").cloned().unwrap_or(json!("")),
        "when": when_of(t),
        "changes": t.get("changes").and_then(Value::as_bool).unwrap_or(false),
        "enabled": enabled,
        "next": if enabled { next_run_of(t) } else { 0 },
        "running": running == id,
        "queued": queued.iter().any(|q| q == id),
        "lastRun": t.get("lastRun").cloned().unwrap_or(Value::Null),
        "model": t.get("model").and_then(|m| m.get("name")).cloned().unwrap_or(json!("")),
    })
}

#[must_use]
pub fn load_state_file(file: Option<&Path>, now_ms: i64) -> Value {
    let mut settings = json!({ "background": true, "login": false, "told": false });
    let mut tasks = Vec::new();
    if let Some(f) = file
        && let Ok(raw) = std::fs::read_to_string(f)
        && let Ok(j) = serde_json::from_str::<Value>(&raw)
        && let Some(obj) = j.as_object()
    {
        if let Some(s) = obj.get("settings").and_then(Value::as_object) {
            settings = json!({
                "background": s.get("background").and_then(Value::as_bool) != Some(false),
                "login": s.get("login").and_then(Value::as_bool) == Some(true),
                "told": s.get("told").and_then(Value::as_bool) == Some(true),
            });
        }
        if let Some(arr) = obj.get("tasks").and_then(Value::as_array) {
            for item in arr {
                if tasks.len() >= MAX_TASKS {
                    break;
                }
                if let Some(c) = clean_task(item, now_ms) {
                    tasks.push(c);
                }
            }
        }
    }
    json!({ "version": 1, "settings": settings, "tasks": tasks })
}

pub fn save_state_file(file: Option<&Path>, data: &Value) {
    let Some(f) = file else {
        return;
    };
    if let Some(parent) = f.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = write_json(f, data, true);
}

#[must_use]
pub fn pick_due_task(data: &Value, queued: &[String], now_ms: i64) -> Option<Value> {
    let tasks = data.get("tasks").and_then(Value::as_array)?;
    for q in queued {
        if let Some(t) = tasks
            .iter()
            .find(|x| x.get("id").and_then(Value::as_str) == Some(q.as_str()))
        {
            return Some(t.clone());
        }
    }
    tasks
        .iter()
        .filter(|t| {
            t.get("enabled").and_then(Value::as_bool) == Some(true) && now_ms >= next_run_of(t)
        })
        .min_by_key(|t| next_run_of(t))
        .cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_cadences_cleanly() {
        let p = parse_schedule("--changes every 2h audit tests").unwrap();
        assert!(p.changes);
        assert_eq!(p.cadence, Cadence::Every { minutes: 120 });
        assert_eq!(p.prompt, "audit tests");
        assert!(parse_schedule("every 1m bad").is_err());
    }
}
