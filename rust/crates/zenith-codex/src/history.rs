//! Conversation history normalization and compaction adapted from
//! `openai/codex` (`context_manager/normalize.rs`, Apache-2.0) and Zenith `engine.cjs`.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

const SYNTHETIC_OUTPUT_NAMESPACE: Uuid = Uuid::from_u128(0x90d3_8d3e_6a5b_4d52_bfe2_2f1e_634b_fac4);

/// Strip/truncate old tool outputs when total history exceeds `context_chars` (`320_000`).
const KEEP_TOOL_RESULTS: usize = 8;
const FORCE_KEEP_TOOL_RESULTS: usize = 3;
const OLD_RESULT_HEAD: usize = 1200;
const OLD_RESULT_TAIL: usize = 300;
const OLD_ARG_CHARS: usize = 600;
const TRIM_NOTE: &str = "\n… [middle of an older tool output cut to save context; run the tool again if you need it] …\n";

/// Deterministic synthetic tool call ID for normalization when a provider or crash left an ID empty.
#[must_use]
pub fn deterministic_synthetic_id(prefix: &str, seed: &str) -> String {
    let digest = Uuid::new_v5(
        &SYNTHETIC_OUTPUT_NAMESPACE,
        format!("{prefix}:{seed}").as_bytes(),
    );
    format!("{prefix}_{}", digest.simple())
}

/// Normalize open-history JSON array (`messages`) before sending to any LLM provider:
/// - drops orphaned `tool` messages whose `tool_call_id` lacks a matching assistant `tool_call`,
/// - injects synthetic `"[aborted: missing tool output]"` responses directly after dangling `tool_calls`.
pub fn normalize_history(mut messages: Vec<Value>) -> Vec<Value> {
    if messages.len() <= 1 {
        return messages;
    }

    // Repair any missing/empty tool_call IDs deterministically (Codex normalize.rs, Apache-2.0)
    // so retries and resumes keep identical model-visible IDs and preserve prompt-cache hits.
    for (msg_idx, msg) in messages.iter_mut().enumerate().skip(1) {
        if msg.get("role").and_then(Value::as_str) != Some("assistant") {
            continue;
        }
        if let Some(calls) = msg.get_mut("tool_calls").and_then(Value::as_array_mut) {
            for (call_idx, call) in calls.iter_mut().enumerate() {
                let missing_id = call
                    .get("id")
                    .and_then(Value::as_str)
                    .is_none_or(str::is_empty);
                if missing_id {
                    let name = call
                        .get("function")
                        .and_then(|f| f.get("name"))
                        .and_then(Value::as_str)
                        .unwrap_or("tool");
                    let id = deterministic_synthetic_id("tc", &format!("{msg_idx}:{call_idx}:{name}"));
                    if let Some(obj) = call.as_object_mut() {
                        obj.insert("id".to_string(), Value::String(id));
                    }
                }
            }
        }
    }

    let mut call_ids = HashSet::new();
    let mut output_ids = HashSet::new();

    for msg in messages.iter().skip(1) {
        let Some(role) = msg.get("role").and_then(Value::as_str) else {
            continue;
        };
        if role == "assistant"
            && let Some(calls) = msg.get("tool_calls").and_then(Value::as_array)
        {
            for call in calls {
                if let Some(id) = call.get("id").and_then(Value::as_str)
                    && !id.is_empty()
                {
                    call_ids.insert(id.to_string());
                }
            }
        } else if role == "tool"
            && let Some(id) = msg.get("tool_call_id").and_then(Value::as_str)
            && !id.is_empty()
        {
            output_ids.insert(id.to_string());
        }
    }

    let mut out = Vec::with_capacity(messages.len());
    out.push(messages[0].clone());

    for msg in messages.into_iter().skip(1) {
        let role = msg.get("role").and_then(Value::as_str).unwrap_or("");
        if role == "tool" {
            let cid = msg
                .get("tool_call_id")
                .and_then(Value::as_str)
                .unwrap_or("");
            if cid.is_empty() || !call_ids.contains(cid) {
                continue;
            }
            out.push(msg);
            continue;
        }

        let pending_calls: Vec<String> = if role == "assistant" {
            msg.get("tool_calls")
                .and_then(Value::as_array)
                .map(|calls| {
                    calls
                        .iter()
                        .filter_map(|c| c.get("id").and_then(Value::as_str))
                        .filter(|id| !id.is_empty() && !output_ids.contains(*id))
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default()
        } else {
            Vec::new()
        };

        out.push(msg);
        for cid in pending_calls {
            output_ids.insert(cid.clone());
            out.push(serde_json::json!({
                "role": "tool",
                "tool_call_id": cid,
                "content": "[aborted: missing tool output]",
            }));
        }
    }

    out
}

const IMAGE_BYTES_TRIGGER: usize = 25 * 1024 * 1024;
const IMAGE_BYTES_TARGET: usize = 15 * 1024 * 1024;
const IMAGE_REMOVED_NOTE: &str = "[This image was removed to reduce the request size and is no longer visible. Do not make claims about its contents from memory. If needed, retrieve it again with view_image or ask the user to attach it again.]";

/// Hysteresis-based inline image pruning rewritten in Rust from `OpenCode`
/// `packages/core/src/session/model-request.ts` (`boundImages`, MIT).
/// Triggers at 25 MiB and trims oldest inline images down to 15 MiB so the
/// replaced prefix stays stable between cuts, preserving prompt-cache hits.
#[must_use]
pub fn bound_images(mut messages: Vec<Value>) -> Vec<Value> {
    let mut sizes: Vec<usize> = Vec::new();
    for msg in &messages {
        if let Some(parts) = msg.get("content").and_then(Value::as_array) {
            for part in parts {
                if part.get("type").and_then(Value::as_str) == Some("image_url")
                    && let Some(url) = part
                        .get("image_url")
                        .and_then(|u| u.get("url"))
                        .and_then(Value::as_str)
                {
                    sizes.push(url.len());
                }
            }
        }
    }
    let mut cut = 0usize;
    let mut kept = 0usize;
    for &sz in &sizes {
        kept += sz;
        if kept <= IMAGE_BYTES_TRIGGER {
            continue;
        }
        while kept > IMAGE_BYTES_TARGET && cut < sizes.len() {
            kept = kept.saturating_sub(sizes[cut]);
            cut += 1;
        }
    }
    if cut == 0 {
        return messages;
    }
    let mut seen = 0usize;
    for msg in &mut messages {
        if let Some(parts) = msg.get_mut("content").and_then(Value::as_array_mut) {
            for part in parts.iter_mut() {
                if part.get("type").and_then(Value::as_str) == Some("image_url") {
                    if seen < cut {
                        *part = json!({ "type": "text", "text": IMAGE_REMOVED_NOTE });
                    }
                    seen += 1;
                }
            }
        }
    }
    messages
}

/// Graduated transcript shrinking for context-overflow recovery (rewritten from
/// `OpenCode` `packages/core/src/session/compaction.ts`, MIT).
/// - `level == 1`: clip older tool outputs to 1,000 head + 1,000 tail chars
/// - `level == 2`: replace older tool outputs with omission markers & clip tool args
/// - `level >= 3`: keep system + initial user + newest 4 messages verbatim
#[must_use]
pub fn shrink_for_overflow(mut messages: Vec<Value>, level: u8) -> Vec<Value> {
    if messages.len() <= 2 || level == 0 {
        return messages;
    }
    let keep_tail = messages.len().saturating_sub(4).max(2);
    for msg in messages.iter_mut().take(keep_tail).skip(1) {
        let is_tool = msg.get("role").and_then(Value::as_str) == Some("tool");
        let is_assistant = msg.get("role").and_then(Value::as_str) == Some("assistant");
        if is_tool
            && let Some(obj) = msg.as_object_mut()
            && let Some(raw) = obj.get("content").and_then(Value::as_str).map(str::to_string)
        {
            if level == 1 && raw.len() > 2_200 {
                let head: String = raw.chars().take(1_000).collect();
                let tail_skip = raw.chars().count().saturating_sub(1_000);
                let tail: String = raw.chars().skip(tail_skip).collect();
                obj.insert(
                    "content".to_string(),
                    Value::String(format!("{head}\n[... clipped for context fit ...]\n{tail}")),
                );
            } else if level >= 2 && raw.len() > 160 {
                obj.insert(
                    "content".to_string(),
                    Value::String("[tool output omitted to fit context window]".to_string()),
                );
            }
        } else if level >= 3
            && is_assistant
            && let Some(obj) = msg.as_object_mut()
            && let Some(raw) = obj.get("content").and_then(Value::as_str)
            && raw.len() > 400
        {
            let head: String = raw.chars().take(300).collect();
            obj.insert(
                "content".to_string(),
                Value::String(format!("{head}… [trimmed for context fit]")),
            );
        }
    }
    messages
}

/// Create provider history with the current system prompt and transient fields removed.
pub fn prepare_history(system: &str, messages: &[Value]) -> Vec<Value> {
    let mut history = Vec::with_capacity(messages.len() + 1);
    history.push(json!({ "role": "system", "content": system }));
    history.extend(messages.iter().cloned().map(|mut message| {
        if let Some(fields) = message.as_object_mut() {
            fields.remove("trimmed");
            fields.remove("reasoning_content");
        }
        message
    }));
    bound_images(normalize_history(history))
}

/// Select a complete history prefix to summarize, keeping the initial user request if small.
pub fn prepare_checkpoint(messages: &[Value], tail: usize) -> Option<Value> {
    let cut = checkpoint_cut(messages, tail);
    let first = messages
        .get(1)
        .map_or(0, |m| history_size_chars(std::slice::from_ref(m)));
    let from = if first <= 20_000 { 2 } else { 1 };
    let head = messages.get(from..cut)?;
    if cut >= messages.len() || history_size_chars(head) < 8000 {
        return None;
    }
    Some(
        json!({ "from": from, "cut": cut, "prompt": format!("{}\n\nWrite the checkpoint now.", history_text(head)) }),
    )
}

#[inline]
fn fast_char_len(s: &str) -> usize {
    if s.is_ascii() {
        s.len()
    } else {
        s.chars().count()
    }
}

/// Measure history character length identically to Zenith `engine.cjs sizeOf`.
pub fn history_size_chars(messages: &[Value]) -> usize {
    const IMAGE_CHAR_BUDGET: usize = 6000;
    let mut total = 0usize;
    for msg in messages {
        if let Some(s) = msg.get("content").and_then(Value::as_str) {
            total += fast_char_len(s);
        } else if let Some(parts) = msg.get("content").and_then(Value::as_array) {
            for part in parts {
                if part.get("type").and_then(Value::as_str) == Some("image_url") {
                    total += IMAGE_CHAR_BUDGET;
                } else if let Some(txt) = part.get("text").and_then(Value::as_str) {
                    total += fast_char_len(txt);
                }
            }
        }
        if let Some(rc) = msg.get("reasoning_content").and_then(Value::as_str) {
            total += fast_char_len(rc);
        }
        if let Some(calls) = msg.get("tool_calls").and_then(Value::as_array) {
            for c in calls {
                if let Some(args) = c
                    .get("function")
                    .and_then(|f| f.get("arguments"))
                    .and_then(Value::as_str)
                {
                    total += fast_char_len(args);
                }
            }
        }
    }
    total
}

/// Compact response summary containing updated messages and whether any item changed.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CompactOutcome {
    pub changed: bool,
    pub messages: Vec<Value>,
}

#[derive(Clone)]
struct CallMeta {
    fn_name: String,
    path: String,
    rk: String,
}

/// Prune old tool outputs, shrink oversized `write` args, strip old images, and collapse superseded reads.
#[allow(clippy::too_many_lines)]
pub fn compact_history(
    mut messages: Vec<Value>,
    force: bool,
    context_chars: usize,
) -> CompactOutcome {
    if !force && history_size_chars(&messages) < context_chars {
        return CompactOutcome {
            changed: false,
            messages,
        };
    }

    let tool_indices: Vec<usize> = messages
        .iter()
        .enumerate()
        .filter_map(|(i, m)| (m.get("role").and_then(Value::as_str) == Some("tool")).then_some(i))
        .collect();
    let keep = if force {
        KEEP_TOOL_RESULTS.min(FORCE_KEEP_TOOL_RESULTS)
    } else {
        KEEP_TOOL_RESULTS
    };
    let until = if tool_indices.len() > keep {
        tool_indices[tool_indices.len() - keep]
    } else {
        0
    };

    let mut latest_read: HashMap<String, usize> = HashMap::new();
    let mut call_meta: HashMap<String, CallMeta> = HashMap::new();

    for (i, msg) in messages.iter().enumerate().skip(1) {
        if msg.get("role").and_then(Value::as_str) != Some("assistant") {
            continue;
        }
        let Some(calls) = msg.get("tool_calls").and_then(Value::as_array) else {
            continue;
        };
        for c in calls {
            let fn_name = c
                .get("function")
                .and_then(|f| f.get("name"))
                .and_then(Value::as_str)
                .unwrap_or("");
            if fn_name != "read" && fn_name != "write" {
                continue;
            }
            let raw_args = c
                .get("function")
                .and_then(|f| f.get("arguments"))
                .and_then(Value::as_str)
                .unwrap_or("{}");
            let Ok(parsed) = serde_json::from_str::<Value>(raw_args) else {
                continue;
            };
            let Some(p) = parsed
                .get("path")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            let offset = parsed.get("offset").and_then(Value::as_u64).unwrap_or(1);
            let limit = parsed.get("limit").and_then(Value::as_u64).unwrap_or(2000);
            let rk = if fn_name == "read" {
                format!("{p}|{offset}|{limit}")
            } else {
                format!("W|{p}")
            };
            if let Some(id) = c.get("id").and_then(Value::as_str) {
                call_meta.insert(
                    id.to_string(),
                    CallMeta {
                        fn_name: fn_name.to_string(),
                        path: p.to_string(),
                        rk: rk.clone(),
                    },
                );
            }
            latest_read.insert(p.to_string(), i);
            if fn_name == "read" {
                latest_read.insert(rk, i);
            }
        }
    }

    let mut changed = false;
    for i in 1..until.min(messages.len()) {
        let role = messages[i]
            .get("role")
            .and_then(Value::as_str)
            .unwrap_or("");
        if role == "tool" {
            let cid = messages[i]
                .get("tool_call_id")
                .and_then(Value::as_str)
                .map(str::to_string);
            let content_len = messages[i]
                .get("content")
                .and_then(Value::as_str)
                .map_or(0, |s| s.chars().count());
            if content_len == 0 {
                continue;
            }
            if let Some(cid) = cid
                && let Some(meta) = call_meta.get(&cid)
                && meta.fn_name == "read"
                && content_len > 240
                && (latest_read.get(&meta.rk).copied().unwrap_or(0) > i
                    || latest_read.get(&meta.path).copied().unwrap_or(0) > i)
                && let Some(obj) = messages[i].as_object_mut()
            {
                obj.insert(
                    "content".to_string(),
                    Value::String(format!(
                        "[earlier read of {} superseded later in this conversation]",
                        meta.path
                    )),
                );
                changed = true;
                continue;
            }
            let min_trim = OLD_RESULT_HEAD + OLD_RESULT_TAIL + TRIM_NOTE.chars().count();
            if content_len > min_trim
                && let Some(raw) = messages[i]
                    .get("content")
                    .and_then(Value::as_str)
                    .map(str::to_string)
                && let Some(obj) = messages[i].as_object_mut()
            {
                let head: String = raw.chars().take(OLD_RESULT_HEAD).collect();
                let tail_skip = content_len.saturating_sub(OLD_RESULT_TAIL);
                let tail: String = raw.chars().skip(tail_skip).collect();
                obj.insert(
                    "content".to_string(),
                    Value::String(format!("{head}{TRIM_NOTE}{tail}")),
                );
                changed = true;
            }
        } else if role == "user"
            && let Some(parts) = messages[i]
                .get("content")
                .and_then(Value::as_array)
                .cloned()
            && parts
                .iter()
                .any(|p| p.get("type").and_then(Value::as_str) == Some("image_url"))
        {
            let text_only: Vec<String> = parts
                .iter()
                .filter_map(|p| {
                    if p.get("type").and_then(Value::as_str) == Some("image_url") {
                        None
                    } else {
                        p.get("text").and_then(Value::as_str).map(str::to_string)
                    }
                })
                .collect();
            let note = "[the pictures above were removed from the history to save context; look at them again with view_image if you need them]";
            let joined = if text_only.is_empty() {
                note.to_string()
            } else {
                format!("{}\n\n{note}", text_only.join("\n"))
            };
            if let Some(obj) = messages[i].as_object_mut() {
                obj.insert("content".to_string(), Value::String(joined));
                changed = true;
            }
        } else if role == "assistant" {
            let mut local_change = false;
            if let Some(rc) = messages[i].get("reasoning_content").and_then(Value::as_str)
                && rc.chars().count() > 400
            {
                let short_rc = format!("{}…", rc.chars().take(300).collect::<String>());
                if let Some(obj) = messages[i].as_object_mut() {
                    obj.insert("reasoning_content".to_string(), Value::String(short_rc));
                    local_change = true;
                }
            }
            if let Some(calls) = messages[i]
                .get_mut("tool_calls")
                .and_then(Value::as_array_mut)
            {
                for c in calls.iter_mut() {
                    let Some(args_str) = c
                        .get("function")
                        .and_then(|f| f.get("arguments"))
                        .and_then(Value::as_str)
                        .map(str::to_string)
                    else {
                        continue;
                    };
                    if args_str.chars().count() <= OLD_ARG_CHARS * 2 {
                        continue;
                    }
                    if let Ok(Value::Object(mut map)) = serde_json::from_str::<Value>(&args_str) {
                        let mut arg_changed = false;
                        for v in map.values_mut() {
                            if let Some(s) = v.as_str()
                                && s.chars().count() > OLD_ARG_CHARS
                            {
                                let prefix: String = s.chars().take(200).collect();
                                let count = s.chars().count();
                                *v = Value::String(format!(
                                    "{prefix}… [{count} characters; shortened to save context]"
                                ));
                                arg_changed = true;
                            }
                        }
                        if arg_changed
                            && let Ok(serialized) = serde_json::to_string(&Value::Object(map))
                            && let Some(fn_obj) =
                                c.get_mut("function").and_then(Value::as_object_mut)
                        {
                            fn_obj.insert("arguments".to_string(), Value::String(serialized));
                            local_change = true;
                        }
                    }
                }
            }
            if local_change {
                changed = true;
            }
        }
    }

    // Hysteresis: when normal compaction triggers at `context_chars`, compact past the
    // high-water mark down toward 70% (`low_water`) so the next several turns do not
    // re-mutate older history and bust the provider's prompt cache on every round.
    let low_water = (context_chars * 7) / 10;
    if !force && changed && history_size_chars(&messages) > low_water {
        let aggressive = compact_history(messages, true, context_chars);
        return CompactOutcome {
            changed: true,
            messages: aggressive.messages,
        };
    }

    CompactOutcome { changed, messages }
}

const CHECKPOINT_INPUT: usize = 260_000;

/// Compute the cut index where the newest `tail` chars remain verbatim during checkpointing.
pub fn checkpoint_cut(messages: &[Value], tail: usize) -> usize {
    let mut size = 0usize;
    let mut cut = messages.len();
    for i in (2..messages.len()).rev() {
        size += history_size_chars(&messages[i..=i]);
        cut = i;
        if size >= tail {
            break;
        }
    }
    while cut < messages.len() && messages[cut].get("role").and_then(Value::as_str) == Some("tool")
    {
        cut += 1;
    }
    cut
}

/// Flatten history slice into condensed plain-text log for summarization checkpoints.
pub fn history_text(messages: &[Value]) -> String {
    let mut out = Vec::new();
    for m in messages {
        let Some(obj) = m.as_object() else {
            continue;
        };
        let role = obj.get("role").and_then(Value::as_str).unwrap_or("");
        let text = message_plain_text(obj.get("content"));
        if role == "user" {
            out.push(format!("User: {text}"));
        } else if role == "assistant" {
            if !text.is_empty() {
                out.push(format!("Assistant: {text}"));
            }
            if let Some(calls) = obj.get("tool_calls").and_then(Value::as_array) {
                for c in calls {
                    let fname = c
                        .get("function")
                        .and_then(|f| f.get("name"))
                        .and_then(Value::as_str)
                        .unwrap_or("?");
                    let fargs = c
                        .get("function")
                        .and_then(|f| f.get("arguments"))
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    let clipped = zenith_core::textutil::clip(fargs, 300);
                    out.push(format!("Assistant called {fname}({clipped})"));
                }
            }
        } else if role == "tool" {
            let clipped = zenith_core::textutil::clip(&text, 700);
            out.push(format!("Result: {clipped}"));
        }
    }
    let all = out.join("\n\n");
    if all.chars().count() <= CHECKPOINT_INPUT {
        all
    } else {
        let head: String = all.chars().take(30_000).collect();
        let tail_len = CHECKPOINT_INPUT - 30_000;
        let total = all.chars().count();
        let tail: String = all.chars().skip(total.saturating_sub(tail_len)).collect();
        format!("{head}\n\n[… the middle of the earlier conversation is left out …]\n\n{tail}")
    }
}

/// Fold conversation user/assistant turns into a single CLI prompt transcript.
pub fn transcript_text(messages: &[Value]) -> String {
    let mut flat: Vec<(&str, String)> = Vec::new();
    for m in messages {
        let Some(obj) = m.as_object() else {
            continue;
        };
        let role = obj.get("role").and_then(Value::as_str).unwrap_or("");
        if role != "user" && role != "assistant" {
            continue;
        }
        let text = message_plain_text(obj.get("content"));
        if !text.is_empty() {
            flat.push((role, text));
        }
    }
    let Some((_, last_text)) = flat.last() else {
        return String::new();
    };
    if flat.len() == 1 {
        return last_text.clone();
    }
    let prior: Vec<String> = flat[..flat.len() - 1]
        .iter()
        .map(|(role, txt)| {
            format!(
                "{}: {txt}",
                if *role == "user" { "User" } else { "Assistant" }
            )
        })
        .collect();
    format!(
        "Conversation so far:\n\n{}\n\nLatest message:\n\n{last_text}",
        prior.join("\n\n")
    )
}

fn message_plain_text(val: Option<&Value>) -> String {
    match val {
        Some(v) => zenith_core::vision::plain_content(v),
        None => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn normalize_removes_orphans_and_synthesizes_aborted_outputs() {
        let msgs = vec![
            json!({"role": "system", "content": "sys"}),
            json!({"role": "tool", "tool_call_id": "orphan", "content": "x"}),
            json!({"role": "assistant", "content": null, "tool_calls": [{"id": "c1", "function": {"name": "read", "arguments": "{}"}}]}),
            json!({"role": "user", "content": "next"}),
        ];
        let norm = normalize_history(msgs);
        assert_eq!(norm.len(), 4);
        assert_eq!(norm[1]["role"], "assistant");
        assert_eq!(norm[2]["role"], "tool");
        assert_eq!(norm[2]["tool_call_id"], "c1");
        assert_eq!(norm[3]["content"], "next");
    }

    #[test]
    fn compact_deduplicates_superseded_reads() {
        let msgs = vec![
            json!({"role": "system", "content": "sys"}),
            json!({"role": "assistant", "tool_calls": [{"id": "c1", "function": {"name": "read", "arguments": "{\"path\":\"a.js\"}"}}]}),
            json!({"role": "tool", "tool_call_id": "c1", "content": "x".repeat(500)}),
            json!({"role": "assistant", "tool_calls": [{"id": "c2", "function": {"name": "read", "arguments": "{\"path\":\"a.js\"}"}}]}),
            json!({"role": "tool", "tool_call_id": "c2", "content": "latest"}),
            json!({"role": "assistant", "tool_calls": [{"id": "c3", "function": {"name": "read", "arguments": "{\"path\":\"b.js\"}"}}]}),
            json!({"role": "tool", "tool_call_id": "c3", "content": "b"}),
            json!({"role": "assistant", "tool_calls": [{"id": "c4", "function": {"name": "read", "arguments": "{\"path\":\"c.js\"}"}}]}),
            json!({"role": "tool", "tool_call_id": "c4", "content": "c"}),
            json!({"role": "assistant", "tool_calls": [{"id": "c5", "function": {"name": "read", "arguments": "{\"path\":\"d.js\"}"}}]}),
            json!({"role": "tool", "tool_call_id": "c5", "content": "d"}),
        ];
        let res = compact_history(msgs, true, 320_000);
        assert!(res.changed);
        assert!(
            res.messages[2]["content"]
                .as_str()
                .unwrap()
                .contains("earlier read of a.js superseded later")
        );
        assert_eq!(res.messages[4]["content"], "latest");
    }
}
