//! Decision model question validation and preferences cleaner matching `app/decision.cjs`.

use serde_json::{Map, Value, json};
use std::collections::BTreeSet;

const MAX_Q: usize = 32;
const MAX_TEXT: usize = 4000;

fn valid_model_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 60
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b':' | b'-'))
}

fn valid_q_name(s: &str) -> bool {
    let bytes = s.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 40
        && bytes[0].is_ascii_lowercase()
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_')
}

/// Sanitize persisted decision model preferences.
pub fn clean_prefs(raw: &Value) -> Value {
    let enabled = raw.get("enabled").and_then(Value::as_bool).unwrap_or(false);
    let model = raw
        .get("model")
        .and_then(Value::as_str)
        .filter(|s| valid_model_id(s))
        .unwrap_or("jev-latest");
    json!({ "enabled": enabled, "model": model })
}

fn descriptions(v: Option<&Value>) -> Map<String, Value> {
    let mut out = Map::new();
    if let Some(obj) = v.and_then(Value::as_object) {
        for (k, d) in obj {
            if let Some(s) = d.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                out.insert(k.clone(), Value::String(s.chars().take(400).collect()));
            }
        }
    }
    out
}

/// Validate and normalize typed Choice / Score / Noul questions for `api/v1/systemone`.
pub fn questions_of(list: &Value) -> Option<Value> {
    let arr = list.as_array()?;
    if arr.is_empty() || arr.len() > MAX_Q {
        return None;
    }
    let mut out = Map::new();
    for q in arr {
        let obj = q.as_object()?;
        let name = obj.get("name").and_then(Value::as_str).unwrap_or("").trim();
        let typ = obj
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let instructions = obj
            .get("instructions")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        if !valid_q_name(name)
            || !matches!(typ.as_str(), "choice" | "score" | "noul")
            || instructions.is_empty()
        {
            return None;
        }
        let mut entry = Map::new();
        entry.insert("type".to_string(), json!(typ));
        entry.insert(
            "instructions".to_string(),
            json!(instructions.chars().take(MAX_TEXT).collect::<String>()),
        );
        match typ.as_str() {
            "choice" => {
                let mut seen = BTreeSet::new();
                let mut options = Vec::new();
                for o in obj.get("options").and_then(Value::as_array)? {
                    let s = o.as_str().unwrap_or("").trim().to_string();
                    if !s.is_empty() && seen.insert(s.clone()) {
                        options.push(s);
                    }
                }
                if options.len() < 2 || options.len() > 255 {
                    return None;
                }
                let desc = descriptions(obj.get("descriptions"));
                let mut crit = Map::new();
                for o in options {
                    let val = desc.get(&o).cloned().unwrap_or(Value::Null);
                    crit.insert(o.chars().take(120).collect(), val);
                }
                entry.insert("criteria".to_string(), Value::Object(crit));
            }
            "score" => {
                let levels: Vec<String> = obj
                    .get("levels")
                    .and_then(Value::as_array)?
                    .iter()
                    .filter_map(|v| v.as_str().map(str::trim).filter(|s| !s.is_empty()))
                    .map(|s| s.chars().take(200).collect())
                    .collect();
                if levels.len() < 2 || levels.len() > 10 {
                    return None;
                }
                entry.insert("criteria".to_string(), json!(levels));
            }
            _ => {
                let desc = descriptions(obj.get("criteria"));
                let mut crit = Map::new();
                if let Some(t) = desc.get("true") {
                    crit.insert("true".to_string(), t.clone());
                }
                if let Some(f) = desc.get("false") {
                    crit.insert("false".to_string(), f.clone());
                }
                if !crit.is_empty() {
                    entry.insert("criteria".to_string(), Value::Object(crit));
                }
            }
        }
        out.insert(name.to_string(), Value::Object(entry));
    }
    Some(Value::Object(out))
}
