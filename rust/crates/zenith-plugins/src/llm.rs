//! `DeepSeek` Harness plugin LLM contract helpers matching `app/plugin-llm.cjs`:
//! route validation, `OpenAI` -> adapter request translation, effort mapping, failure classification,
//! model catalog filtering, and stream chunk reduction.

use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};

const EFFORTS: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];
const RETRYABLE_CODES: [&str; 5] = [
    "EMPTY_RESPONSE",
    "SERVER",
    "TIMEOUT",
    "TRANSPORT",
    "RATE_LIMIT",
];
const RETRYABLE_STATUSES: [i64; 9] = [408, 409, 425, 429, 500, 502, 503, 504, 529];

static MSG_SEQ: AtomicU64 = AtomicU64::new(1);

fn next_id(prefix: &str) -> String {
    let n = MSG_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}-{n}")
}

fn text_block(t: &str) -> Value {
    json!({ "type": "text", "text": t })
}

fn content_blocks(content: &Value) -> Vec<Value> {
    if let Some(s) = content.as_str() {
        return if s.is_empty() { vec![] } else { vec![text_block(s)] };
    }
    let Some(arr) = content.as_array() else {
        return vec![];
    };
    let mut out = Vec::new();
    for part in arr {
        if let Some(s) = part.as_str() {
            out.push(text_block(s));
        } else if part.get("type").and_then(Value::as_str) == Some("text")
            && let Some(t) = part.get("text").and_then(Value::as_str)
        {
            out.push(text_block(t));
        } else if part.get("type").and_then(Value::as_str) == Some("image_url") {
            out.push(text_block(
                "[a picture was attached here; this model is given a description instead]",
            ));
        }
    }
    out
}

#[must_use]
pub fn to_request(system: &str, messages: &[Value], route: &str, model: &str) -> Vec<Value> {
    let mut out = Vec::new();
    if !system.is_empty() {
        out.push(json!({
            "id": next_id("sys"),
            "role": "system",
            "content": [text_block(system)],
            "source": { "kind": "system-prompt" }
        }));
    }
    for m in messages {
        let Some(role) = m.get("role").and_then(Value::as_str) else {
            continue;
        };
        match role {
            "system" => out.push(json!({
                "id": next_id("sys"),
                "role": "system",
                "content": content_blocks(m.get("content").unwrap_or(&Value::Null)),
                "source": { "kind": "system-prompt" }
            })),
            "user" => out.push(json!({
                "id": next_id("usr"),
                "role": "user",
                "content": content_blocks(m.get("content").unwrap_or(&Value::Null)),
                "source": { "kind": "user" }
            })),
            "assistant" => {
                let mut blocks = Vec::new();
                if let Some(r) = m.get("reasoning_content").and_then(Value::as_str)
                    && !r.is_empty()
                {
                    blocks.push(json!({ "type": "reasoning", "text": r }));
                }
                blocks.extend(content_blocks(m.get("content").unwrap_or(&Value::Null)));
                if let Some(calls) = m.get("tool_calls").and_then(Value::as_array) {
                    for c in calls {
                        let f = c.get("function").unwrap_or(&Value::Null);
                        let id = c
                            .get("id")
                            .and_then(Value::as_str)
                            .filter(|s| !s.is_empty())
                            .map_or_else(|| next_id("call"), str::to_string);
                        let name = f.get("name").and_then(Value::as_str).unwrap_or("");
                        let args_val = f.get("arguments");
                        let args = match args_val {
                            Some(Value::String(s)) => s.clone(),
                            Some(v) => v.to_string(),
                            None => "{}".to_string(),
                        };
                        blocks.push(json!({
                            "type": "tool-call",
                            "id": id,
                            "name": name,
                            "arguments": args,
                        }));
                    }
                }
                out.push(json!({
                    "id": next_id("ast"),
                    "role": "assistant",
                    "content": blocks,
                    "source": { "kind": "model", "provider": route, "model": model }
                }));
            }
            "tool" => {
                let cid = m
                    .get("tool_call_id")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let content = match m.get("content") {
                    Some(Value::String(s)) => s.clone(),
                    Some(v) => v.to_string(),
                    None => "undefined".to_string(),
                };
                out.push(json!({
                    "id": next_id("tool"),
                    "role": "tool",
                    "toolCallId": cid,
                    "content": [text_block(&content)],
                    "source": { "kind": "tool", "callId": cid }
                }));
            }
            _ => {}
        }
    }
    out
}

#[must_use]
pub fn pick_effort(want: &str, reasoning: Option<&Value>) -> Option<String> {
    let want_idx = EFFORTS.iter().position(|&e| e == want)?;
    let list: Vec<&str> = reasoning?
        .get("efforts")?
        .as_array()?
        .iter()
        .filter_map(|e| e.get("id").and_then(Value::as_str).or_else(|| e.as_str()))
        .collect();
    if list.is_empty() {
        return None;
    }
    if list.contains(&want) {
        return Some(want.to_string());
    }
    #[allow(clippy::cast_precision_loss)]
    let at = want_idx as f64 / (EFFORTS.len() - 1) as f64;
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss, clippy::cast_precision_loss)]
    let idx = ((at * (list.len() - 1) as f64).round() as usize).min(list.len() - 1);
    Some(list[idx].to_string())
}

#[must_use]
pub fn classify_failure(failure: &Value) -> Value {
    let code = failure.get("code").and_then(Value::as_str).unwrap_or("");
    let status = failure.get("status").and_then(Value::as_i64).unwrap_or(0);
    let retry_after_ms = failure
        .get("providerRetryAfterMs")
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let retryable = RETRYABLE_CODES.contains(&code) || RETRYABLE_STATUSES.contains(&status);
    json!({
        "code": code,
        "status": status,
        "retryAfterMs": retry_after_ms,
        "retryable": retryable,
    })
}

#[must_use]
pub fn filter_models(models: &[Value]) -> Vec<Value> {
    models
        .iter()
        .filter_map(|m| {
            let id = m.get("id").and_then(Value::as_str).filter(|s| !s.is_empty())?;
            let name = m
                .get("name")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or(id);
            let vision = m
                .get("inputModalities")
                .and_then(Value::as_array)
                .is_some_and(|arr| arr.iter().any(|x| x.as_str() == Some("image")));
            let mut obj = serde_json::Map::new();
            obj.insert("id".into(), json!(id));
            obj.insert("name".into(), json!(name));
            if let Some(desc) = m.get("description").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                obj.insert(
                    "description".into(),
                    json!(desc.chars().take(300).collect::<String>()),
                );
            }
            obj.insert("vision".into(), json!(vision));
            Some(Value::Object(obj))
        })
        .take(400)
        .collect()
}

fn finish_reduced_chunks(
    text: &str,
    reasoning: &str,
    calls: BTreeMap<i64, (String, String, String)>,
    usage: Option<&Value>,
    reason: Option<&Value>,
) -> Value {
    let reason_kind = reason
        .and_then(|r| r.get("kind").and_then(Value::as_str))
        .unwrap_or("stop");
    if reason_kind == "aborted" {
        return json!({ "error": "Stopped.", "aborted": true });
    }
    if reason_kind == "error" {
        let f = reason.and_then(|r| r.get("failure")).unwrap_or(&Value::Null);
        let msg = f
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("The provider failed.");
        let status = f.get("status").and_then(Value::as_i64).unwrap_or(0);
        let full = if status != 0 {
            format!("{msg} ({status})")
        } else {
            msg.to_string()
        };
        return json!({ "error": full, "failure": f, "classified": classify_failure(f) });
    }
    let call_list: Vec<Value> = calls
        .into_values()
        .filter(|(_, name, _)| !name.is_empty())
        .map(|(id, name, args)| json!({ "id": id, "name": name, "args": args }))
        .collect();
    let finish = if reason_kind == "tool-calls" || !call_list.is_empty() {
        "tool_calls"
    } else if reason_kind == "max-tokens" {
        "length"
    } else {
        "stop"
    };
    let norm_usage = usage.map(|u| {
        let inp = u.get("inputTokens").and_then(Value::as_i64).unwrap_or(0)
            + u.get("cacheReadTokens").and_then(Value::as_i64).unwrap_or(0);
        let out = u.get("outputTokens").and_then(Value::as_i64).unwrap_or(0);
        json!({ "in": inp, "out": out })
    });
    json!({
        "text": text,
        "reasoning": reasoning,
        "calls": call_list,
        "finish": finish,
        "usage": norm_usage,
    })
}

#[must_use]
pub fn reduce_chunks(chunks: &[Value]) -> Value {
    let mut text = String::new();
    let mut reasoning = String::new();
    let mut usage: Option<&Value> = None;
    let mut reason: Option<&Value> = None;
    let mut calls: BTreeMap<i64, (String, String, String)> = BTreeMap::new();
    for chunk in chunks {
        let Some(kind) = chunk.get("type").and_then(Value::as_str) else {
            continue;
        };
        match kind {
            "text-delta" => {
                if let Some(t) = chunk.get("text").and_then(Value::as_str) {
                    text.push_str(t);
                }
            }
            "reasoning-delta" => {
                if let Some(t) = chunk.get("text").and_then(Value::as_str) {
                    reasoning.push_str(t);
                }
            }
            "tool-call-delta" => {
                let idx = chunk.get("index").and_then(Value::as_i64).unwrap_or(0);
                let entry = calls.entry(idx).or_default();
                if entry.0.is_empty()
                    && let Some(id) = chunk.get("id").and_then(Value::as_str)
                {
                    entry.0 = id.to_string();
                }
                if let Some(name) = chunk.get("name").and_then(Value::as_str)
                    && !name.is_empty()
                {
                    entry.1 = name.to_string();
                }
                if let Some(delta) = chunk.get("argumentsDelta").and_then(Value::as_str) {
                    entry.2.push_str(delta);
                }
            }
            "block-end" => {
                if let Some(blk) = chunk.get("block")
                    && blk.get("type").and_then(Value::as_str) == Some("tool-call")
                {
                    let idx = chunk.get("index").and_then(Value::as_i64).unwrap_or(0);
                    let prev_args = calls.get(&idx).map(|e| e.2.clone()).unwrap_or_default();
                    let id = blk.get("id").and_then(Value::as_str).unwrap_or("").to_string();
                    let name = blk.get("name").and_then(Value::as_str).unwrap_or("").to_string();
                    let args = match blk.get("arguments") {
                        Some(Value::String(s)) if !s.trim().is_empty() => s.clone(),
                        Some(Value::Object(m)) if !m.is_empty() => Value::Object(m.clone()).to_string(),
                        Some(v) if !v.is_null() && !v.is_object() && !v.is_string() => v.to_string(),
                        _ if !prev_args.trim().is_empty() => prev_args,
                        _ => "{}".to_string(),
                    };
                    calls.insert(idx, (id, name, args));
                }
            }
            "usage" => usage = chunk.get("usage"),
            "finish" => {
                reason = chunk.get("reason");
                break;
            }
            _ => {}
        }
    }
    finish_reduced_chunks(&text, &reasoning, calls, usage, reason)
}
