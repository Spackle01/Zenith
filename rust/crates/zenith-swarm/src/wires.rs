//! Provider wire translators (`openai`, `anthropic`, `google`) matching `app/wires.cjs`.

use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::fmt::Write as _;

fn count_val(v: Option<&Value>) -> u64 {
    match v {
        Some(Value::Number(n)) => n
            .as_f64()
            .filter(|f| f.is_finite() && *f >= 0.0)
            .and_then(|f| {
                let r = f.round();
                if (0.0..=1e15).contains(&r) {
                    let s = format!("{r:.0}");
                    s.parse::<u64>().ok()
                } else {
                    None
                }
            })
            .unwrap_or(0),
        Some(Value::String(s)) => s
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|f| f.is_finite() && *f >= 0.0)
            .and_then(|f| format!("{:.0}", f.round()).parse::<u64>().ok())
            .unwrap_or(0),
        _ => 0,
    }
}

/// Extract OpenAI/DeepSeek token usage including prompt-cache hits.
pub fn openai_usage(u: &Value) -> Value {
    let details = u.get("prompt_tokens_details").and_then(Value::as_object);
    let cached = details
        .and_then(|d| d.get("cached_tokens"))
        .or_else(|| u.get("prompt_cache_hit_tokens"));
    json!({
        "in": count_val(u.get("prompt_tokens")),
        "out": count_val(u.get("completion_tokens")),
        "cached": count_val(cached),
    })
}

fn parsed_args(raw: Option<&Value>) -> Value {
    match raw {
        Some(Value::String(s)) => serde_json::from_str::<Value>(s)
            .ok()
            .filter(Value::is_object)
            .unwrap_or_else(|| json!({})),
        Some(v @ Value::Object(_)) => v.clone(),
        _ => json!({}),
    }
}

fn split_data_url(url: &str) -> Option<(String, String)> {
    let rest = url.strip_prefix("data:")?;
    let (media, data) = rest.split_once(";base64,")?;
    if media.is_empty() || media.contains(';') || media.contains(',') {
        return None;
    }
    Some((media.to_string(), data.to_string()))
}

fn push_turn(list: &mut Vec<Map<String, Value>>, role: &str, mut blocks: Vec<Value>) {
    if blocks.is_empty() {
        return;
    }
    if let Some(last) = list.last_mut()
        && last.get("role").and_then(Value::as_str) == Some(role)
        && let Some(Value::Array(arr)) = last.get_mut("content")
    {
        arr.append(&mut blocks);
        return;
    }
    let mut turn = Map::new();
    turn.insert("role".to_string(), json!(role));
    turn.insert("content".to_string(), Value::Array(blocks));
    list.push(turn);
}

fn id_names(messages: &[Value]) -> BTreeMap<String, String> {
    let mut names = BTreeMap::new();
    for m in messages {
        if let Some(calls) = m.get("tool_calls").and_then(Value::as_array) {
            for c in calls {
                if let Some(id) = c.get("id").and_then(Value::as_str)
                    && !id.is_empty()
                {
                    let fname = c
                        .get("function")
                        .and_then(|f| f.get("name"))
                        .and_then(Value::as_str)
                        .unwrap_or("tool");
                    names.insert(id.to_string(), fname.to_string());
                }
            }
        }
    }
    names
}

fn anthropic_user_blocks(content: Option<&Value>) -> Vec<Value> {
    let Some(Value::Array(arr)) = content else {
        let s = match content {
            None | Some(Value::Null) => String::new(),
            Some(Value::String(st)) => st.clone(),
            Some(other) => other.to_string(),
        };
        return vec![json!({ "type": "text", "text": s })];
    };
    let mut out = Vec::new();
    for p in arr {
        let Some(po) = p.as_object() else {
            continue;
        };
        let typ = po.get("type").and_then(Value::as_str).unwrap_or("");
        if typ == "text" {
            if let Some(t) = po.get("text").and_then(Value::as_str)
                && !t.is_empty()
            {
                out.push(json!({ "type": "text", "text": t }));
            }
            continue;
        }
        if typ == "image_url"
            && let Some(url) = po
                .get("image_url")
                .and_then(|iu| iu.get("url"))
                .and_then(Value::as_str)
            && let Some((media_type, data)) = split_data_url(url)
        {
            out.push(json!({
                "type": "image",
                "source": { "type": "base64", "media_type": media_type, "data": data },
            }));
        }
    }
    if out.is_empty() {
        vec![json!({ "type": "text", "text": "(empty)" })]
    } else {
        out
    }
}

/// Convert `OpenAI` chat messages into merged Anthropic turn blocks.
pub fn anthropic_turns(messages: &[Value]) -> Vec<Value> {
    let mut out: Vec<Map<String, Value>> = Vec::new();
    for m in messages {
        let Some(role) = m.get("role").and_then(Value::as_str) else {
            continue;
        };
        match role {
            "user" => push_turn(&mut out, "user", anthropic_user_blocks(m.get("content"))),
            "assistant" => {
                let mut blocks = Vec::new();
                if let Some(txt) = m.get("content").and_then(Value::as_str)
                    && !txt.is_empty()
                {
                    blocks.push(json!({ "type": "text", "text": txt }));
                }
                if let Some(calls) = m.get("tool_calls").and_then(Value::as_array) {
                    for c in calls {
                        let Some(fn_obj) = c.get("function").and_then(Value::as_object) else {
                            continue;
                        };
                        let Some(name) = fn_obj.get("name").and_then(Value::as_str) else {
                            continue;
                        };
                        let id = c
                            .get("id")
                            .and_then(Value::as_str)
                            .filter(|s| !s.is_empty())
                            .map_or_else(|| format!("call_{}", blocks.len()), str::to_string);
                        blocks.push(json!({
                            "type": "tool_use",
                            "id": id,
                            "name": name,
                            "input": parsed_args(fn_obj.get("arguments")),
                        }));
                    }
                }
                push_turn(&mut out, "assistant", blocks);
            }
            "tool" => {
                let id = m.get("tool_call_id").and_then(Value::as_str).unwrap_or("");
                let content = match m.get("content") {
                    None | Some(Value::Null) => String::new(),
                    Some(Value::String(s)) => s.clone(),
                    Some(other) => other.to_string(),
                };
                push_turn(
                    &mut out,
                    "user",
                    vec![json!({
                        "type": "tool_result",
                        "tool_use_id": id,
                        "content": content,
                    })],
                );
            }
            _ => {}
        }
    }
    out.into_iter().map(Value::Object).collect()
}

/// Strip unsupported JSON Schema keywords for Google Gemini function declarations.
pub fn gemini_schema(schema: Option<&Value>) -> Value {
    let Some(obj) = schema.and_then(Value::as_object) else {
        return json!({ "type": "object", "properties": {} });
    };
    let mut out = Map::new();
    for k in [
        "type",
        "description",
        "enum",
        "items",
        "properties",
        "required",
        "nullable",
        "format",
    ] {
        let Some(val) = obj.get(k) else {
            continue;
        };
        if k == "required" && val.as_array().is_none_or(Vec::is_empty) {
            continue;
        }
        if k == "properties"
            && let Some(props) = val.as_object()
        {
            let mut next = Map::new();
            for (name, pv) in props {
                next.insert(name.clone(), gemini_schema(Some(pv)));
            }
            out.insert("properties".to_string(), Value::Object(next));
            continue;
        }
        if k == "items" {
            out.insert("items".to_string(), gemini_schema(Some(val)));
            continue;
        }
        out.insert(k.to_string(), val.clone());
    }
    if !out.contains_key("type") {
        out.insert("type".to_string(), json!("object"));
    }
    Value::Object(out)
}

fn gemini_user_parts(content: Option<&Value>) -> Vec<Value> {
    let Some(Value::Array(arr)) = content else {
        let s = match content {
            None | Some(Value::Null) => String::new(),
            Some(Value::String(st)) => st.clone(),
            Some(other) => other.to_string(),
        };
        return vec![json!({ "text": s })];
    };
    let mut out = Vec::new();
    for p in arr {
        let Some(po) = p.as_object() else {
            continue;
        };
        let typ = po.get("type").and_then(Value::as_str).unwrap_or("");
        if typ == "text" {
            if let Some(t) = po.get("text").and_then(Value::as_str)
                && !t.is_empty()
            {
                out.push(json!({ "text": t }));
            }
            continue;
        }
        if typ == "image_url"
            && let Some(url) = po
                .get("image_url")
                .and_then(|iu| iu.get("url"))
                .and_then(Value::as_str)
            && let Some((mime_type, data)) = split_data_url(url)
        {
            out.push(json!({
                "inlineData": { "mimeType": mime_type, "data": data },
            }));
        }
    }
    if out.is_empty() {
        vec![json!({ "text": "(empty)" })]
    } else {
        out
    }
}

/// Convert `OpenAI` chat messages into Google Gemini `{ role, parts }` turns.
pub fn gemini_contents(messages: &[Value]) -> Vec<Value> {
    let names = id_names(messages);
    let mut out: Vec<Map<String, Value>> = Vec::new();
    for m in messages {
        let Some(role) = m.get("role").and_then(Value::as_str) else {
            continue;
        };
        match role {
            "user" => push_turn(&mut out, "user", gemini_user_parts(m.get("content"))),
            "assistant" => {
                let mut parts = Vec::new();
                if let Some(txt) = m.get("content").and_then(Value::as_str)
                    && !txt.is_empty()
                {
                    parts.push(json!({ "text": txt }));
                }
                if let Some(calls) = m.get("tool_calls").and_then(Value::as_array) {
                    for c in calls {
                        let Some(fn_obj) = c.get("function").and_then(Value::as_object) else {
                            continue;
                        };
                        let Some(name) = fn_obj.get("name").and_then(Value::as_str) else {
                            continue;
                        };
                        parts.push(json!({
                            "functionCall": { "name": name, "args": parsed_args(fn_obj.get("arguments")) },
                        }));
                    }
                }
                push_turn(&mut out, "model", parts);
            }
            "tool" => {
                let id = m.get("tool_call_id").and_then(Value::as_str).unwrap_or("");
                let name = names.get(id).map_or("tool", String::as_str);
                let content = match m.get("content") {
                    None | Some(Value::Null) => String::new(),
                    Some(Value::String(s)) => s.clone(),
                    Some(other) => other.to_string(),
                };
                push_turn(
                    &mut out,
                    "user",
                    vec![json!({
                        "functionResponse": { "name": name, "response": { "content": content } },
                    })],
                );
            }
            _ => {}
        }
    }
    out.into_iter()
        .map(|mut turn| {
            let role = turn.remove("role").unwrap_or_else(|| json!("user"));
            let parts = turn.remove("content").unwrap_or_else(|| json!([]));
            json!({ "role": role, "parts": parts })
        })
        .collect()
}

/// Cache breakpoints for an Anthropic request: the last block of the last turn and of the user turn before it.
/// That earlier block is where the previous round's request put its breakpoint, so this round reads its prefix
/// from the cache however many blocks the round added (the API looks back only about 20 blocks on its own, and a
/// round of eight parallel calls adds seventeen).
fn mark_cache_points(turns: &mut [Value]) {
    let last = turns.len().saturating_sub(1);
    let earlier = turns[..last]
        .iter()
        .rposition(|t| t.get("role").and_then(Value::as_str) == Some("user"));
    for at in std::iter::once(last).chain(earlier) {
        if let Some(Value::Array(blocks)) = turns.get_mut(at).and_then(|t| t.get_mut("content"))
            && let Some(block) = blocks.last_mut().and_then(Value::as_object_mut)
        {
            block.insert("cache_control".to_string(), json!({ "type": "ephemeral" }));
        }
    }
}

/// Claude on `OpenRouter` caches only at explicit `cache_control` marks on content blocks, which `OpenRouter` passes on to
/// every Claude backend (Anthropic, Bedrock, Vertex). Like the Anthropic wire, the marks go where this request ends
/// and where the previous one ended: right before the newest assistant message.
fn openrouter_claude(url: &str, model: &str) -> bool {
    url.starts_with("https://openrouter.ai/") && model.starts_with("anthropic/")
}

fn mark_openai_cache_points(msgs: &mut [Value]) {
    let mark = |m: &mut Value| {
        let Some(obj) = m.as_object_mut() else { return };
        let cc = json!({ "type": "ephemeral" });
        match obj.get_mut("content") {
            Some(Value::String(text)) if !text.is_empty() => {
                let text = std::mem::take(text);
                obj.insert("content".to_string(), json!([{ "type": "text", "text": text, "cache_control": cc }]));
            }
            Some(Value::Array(parts)) => {
                if let Some(part) = parts.last_mut().and_then(Value::as_object_mut)
                    && part.get("type").and_then(Value::as_str) == Some("text")
                {
                    part.insert("cache_control".to_string(), cc);
                }
            }
            _ => {}
        }
    };
    let Some(last) = msgs.len().checked_sub(1) else { return };
    let earlier = msgs
        .iter()
        .rposition(|m| m.get("role").and_then(Value::as_str) == Some("assistant"))
        .and_then(|a| a.checked_sub(1))
        .filter(|&e| e != last);
    for at in std::iter::once(last).chain(earlier) {
        mark(&mut msgs[at]);
    }
}

fn pct_encode_segment(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(*b as char);
        } else {
            let _ = write!(out, "%{b:02X}");
        }
    }
    out
}

/// Build provider HTTP `{ url, headers, body }` cleanly in Rust.
#[allow(clippy::too_many_lines)]
pub fn build_request(wire_id: &str, params: &Value) -> Value {
    let target = params.get("target").and_then(Value::as_object);
    let url = target
        .and_then(|t| t.get("url").or_else(|| t.get("chatUrl")))
        .and_then(Value::as_str)
        .unwrap_or("");
    let key = target
        .and_then(|t| t.get("key"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let base_raw = target
        .and_then(|t| t.get("base"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let model = params.get("model").and_then(Value::as_str).unwrap_or("");
    let system = params.get("system").and_then(Value::as_str).unwrap_or("");
    let messages = params
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let tools = params
        .get("tools")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let max_tokens = params.get("maxTokens").and_then(Value::as_u64);
    let include_usage = params
        .get("includeUsage")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let prompt_cache = params
        .get("promptCache")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let cache_tools = params
        .get("cacheTools")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    match wire_id {
        "anthropic" => {
            let mut turns = anthropic_turns(&messages);
            if prompt_cache {
                mark_cache_points(&mut turns);
            }
            let mut body = Map::new();
            body.insert("model".to_string(), json!(model));
            body.insert("max_tokens".to_string(), json!(max_tokens.unwrap_or(16384)));
            body.insert("stream".to_string(), json!(true));
            body.insert("messages".to_string(), Value::Array(turns));
            if !system.is_empty() {
                body.insert(
                    "system".to_string(),
                    if prompt_cache {
                        json!([{ "type": "text", "text": system, "cache_control": { "type": "ephemeral" } }])
                    } else {
                        json!(system)
                    },
                );
            }
            if !tools.is_empty() {
                let mut mapped: Vec<Value> = tools
                    .iter()
                    .filter_map(|t| t.get("function"))
                    .map(|f| {
                        json!({
                            "name": f.get("name").cloned().unwrap_or(Value::Null),
                            "description": f.get("description").cloned().unwrap_or(Value::Null),
                            "input_schema": f.get("parameters").cloned().unwrap_or_else(|| json!({ "type": "object", "properties": {} })),
                        })
                    })
                    .collect();
                if prompt_cache
                    && cache_tools
                    && let Some(last) = mapped.last_mut().and_then(Value::as_object_mut)
                {
                    last.insert("cache_control".to_string(), json!({ "type": "ephemeral" }));
                }
                body.insert("tools".to_string(), Value::Array(mapped));
            }
            json!({
                "url": url,
                "headers": {
                    "x-api-key": key,
                    "anthropic-version": "2023-06-01",
                    "content-type": "application/json",
                    "accept": "text/event-stream",
                },
                "body": Value::Object(body),
            })
        }
        "google" => {
            let mut body = Map::new();
            body.insert(
                "contents".to_string(),
                Value::Array(gemini_contents(&messages)),
            );
            if !system.is_empty() {
                body.insert(
                    "systemInstruction".to_string(),
                    json!({ "parts": [{ "text": system }] }),
                );
            }
            if !tools.is_empty() {
                let decls: Vec<Value> = tools
                    .iter()
                    .filter_map(|t| t.get("function"))
                    .map(|f| {
                        json!({
                            "name": f.get("name").cloned().unwrap_or(Value::Null),
                            "description": f.get("description").cloned().unwrap_or(Value::Null),
                            "parameters": gemini_schema(f.get("parameters")),
                        })
                    })
                    .collect();
                body.insert(
                    "tools".to_string(),
                    json!([{ "functionDeclarations": decls }]),
                );
            }
            if let Some(mt) = max_tokens
                && mt > 0
            {
                body.insert(
                    "generationConfig".to_string(),
                    json!({ "maxOutputTokens": mt }),
                );
            }
            let base = base_raw.trim_end_matches('/');
            let full_url = format!(
                "{base}/models/{}:streamGenerateContent?alt=sse",
                pct_encode_segment(model)
            );
            json!({
                "url": full_url,
                "headers": {
                    "x-goog-api-key": key,
                    "Content-Type": "application/json",
                    "Accept": "text/event-stream",
                },
                "body": Value::Object(body),
            })
        }
        _ => {
            let marks = prompt_cache && openrouter_claude(url, model);
            let mut msgs = Vec::with_capacity(messages.len() + 1);
            msgs.push(if marks && !system.is_empty() {
                json!({ "role": "system", "content": [{ "type": "text", "text": system, "cache_control": { "type": "ephemeral" } }] })
            } else {
                json!({ "role": "system", "content": system })
            });
            msgs.extend(messages);
            if marks && msgs.len() > 1 {
                mark_openai_cache_points(&mut msgs[1..]);
            }
            let mut body = Map::new();
            body.insert("model".to_string(), json!(model));
            body.insert("stream".to_string(), json!(true));
            body.insert("messages".to_string(), Value::Array(msgs));
            if include_usage {
                body.insert(
                    "stream_options".to_string(),
                    json!({ "include_usage": true }),
                );
            }
            if !tools.is_empty() {
                body.insert("tools".to_string(), Value::Array(tools));
            }
            if let Some(mt) = max_tokens
                && mt > 0
            {
                body.insert("max_tokens".to_string(), json!(mt));
            }
            json!({
                "url": url,
                "headers": {
                    "Authorization": format!("Bearer {key}"),
                    "Content-Type": "application/json",
                    "Accept": "text/event-stream",
                },
                "body": Value::Object(body),
            })
        }
    }
}

fn sse_count(v: Option<&Value>) -> u64 {
    v.and_then(Value::as_f64)
        .filter(|n| n.is_finite() && *n >= 0.0)
        .map_or(0, |n| {
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            {
                n.round() as u64
            }
        })
}

fn sse_step_anthropic(ev: &Value) -> Value {
    let ty = ev.get("type").and_then(Value::as_str).unwrap_or("");
    if ty == "error" {
        let msg = ev
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(Value::as_str)
            .unwrap_or("The provider reported an error.");
        return json!({ "error": msg });
    }
    if ty == "message_start"
        && let Some(u) = ev.get("message").and_then(|m| m.get("usage"))
    {
        let cached = sse_count(u.get("cache_read_input_tokens"));
        let in_tok = sse_count(u.get("input_tokens"))
            + cached
            + sse_count(u.get("cache_creation_input_tokens"));
        let out_tok = sse_count(u.get("output_tokens"));
        return json!({ "usageInit": { "in": in_tok, "out": out_tok, "cached": cached } });
    }
    if ty == "content_block_start" {
        let b = ev.get("content_block").unwrap_or(&Value::Null);
        let bt = b.get("type").and_then(Value::as_str).unwrap_or("");
        if bt == "tool_use" {
            return json!({
                "blockTool": {
                    "index": ev.get("index").cloned().unwrap_or(json!(0)),
                    "id": b.get("id").and_then(Value::as_str).unwrap_or(""),
                    "name": b.get("name").and_then(Value::as_str).unwrap_or(""),
                }
            });
        }
        return json!({});
    }
    if ty == "content_block_delta" {
        let d = ev.get("delta").unwrap_or(&Value::Null);
        let dt = d.get("type").and_then(Value::as_str).unwrap_or("");
        if dt == "text_delta"
            && let Some(t) = d.get("text").and_then(Value::as_str)
            && !t.is_empty()
        {
            return json!({ "text": t });
        }
        if dt == "thinking_delta"
            && let Some(t) = d.get("thinking").and_then(Value::as_str)
            && !t.is_empty()
        {
            return json!({ "think": true });
        }
        if dt == "input_json_delta"
            && let Some(pj) = d.get("partial_json").and_then(Value::as_str)
        {
            return json!({
                "toolDelta": {
                    "index": ev.get("index").cloned().unwrap_or(json!(0)),
                    "args": pj,
                }
            });
        }
        return json!({});
    }
    if ty == "message_delta" {
        let finish = ev
            .get("delta")
            .and_then(|d| d.get("stop_reason"))
            .and_then(Value::as_str)
            .map(|r| match r {
                "end_turn" | "stop_sequence" | "refusal" => "stop".to_string(),
                "tool_use" => "tool_calls".to_string(),
                "max_tokens" => "length".to_string(),
                other => other.to_string(),
            });
        let out_tok = ev
            .get("usage")
            .and_then(|u| u.get("output_tokens"))
            .map(|v| sse_count(Some(v)));
        return json!({ "finish": finish, "outTok": out_tok });
    }
    if ty == "message_stop" {
        return json!({ "stop": "stop" });
    }
    json!({})
}

fn sse_step_google(ev: &Value) -> Value {
    if let Some(err) = ev.get("error") {
        let msg = err
            .get("message")
            .and_then(Value::as_str)
            .map_or_else(|| err.to_string(), str::to_string);
        return json!({ "error": msg });
    }
    if let Some(br) = ev
        .get("promptFeedback")
        .and_then(|pf| pf.get("blockReason"))
        .and_then(Value::as_str)
    {
        return json!({ "error": format!("The prompt was blocked ({br}).") });
    }
    let usage = ev.get("usageMetadata").map(|u| {
        json!({
            "in": sse_count(u.get("promptTokenCount")),
            "out": sse_count(u.get("candidatesTokenCount")) + sse_count(u.get("thoughtsTokenCount")),
            "cached": sse_count(u.get("cachedContentTokenCount")),
        })
    });
    let cand = ev
        .get("candidates")
        .and_then(Value::as_array)
        .and_then(|a| a.first());
    let finish = cand
        .and_then(|c| c.get("finishReason"))
        .and_then(Value::as_str)
        .map(|r| if r == "MAX_TOKENS" { "length" } else { "stop" });
    let mut texts = String::new();
    let mut think = false;
    let mut calls = Vec::new();
    if let Some(parts) = cand
        .and_then(|c| c.get("content"))
        .and_then(|ct| ct.get("parts"))
        .and_then(Value::as_array)
    {
        for p in parts {
            if let Some(t) = p.get("text").and_then(Value::as_str)
                && !t.is_empty()
            {
                if p.get("thought").and_then(Value::as_bool) == Some(true) {
                    think = true;
                } else {
                    texts.push_str(t);
                }
            }
            if let Some(fc) = p.get("functionCall")
                && let Some(name) = fc.get("name").and_then(Value::as_str)
                && !name.is_empty()
            {
                let args = fc
                    .get("args")
                    .map_or_else(|| "{}".to_string(), Value::to_string);
                calls.push(json!({ "name": name, "args": args }));
            }
        }
    }
    json!({
        "usage": usage,
        "finish": finish,
        "text": texts,
        "think": think,
        "googleCalls": calls,
    })
}

fn sse_step_openai(ev: &Value) -> Value {
    if let Some(err) = ev.get("error") {
        let msg = err
            .get("message")
            .and_then(Value::as_str)
            .map_or_else(|| err.to_string(), str::to_string);
        return json!({ "error": msg });
    }
    let usage = ev
        .get("usage")
        .filter(|u| u.is_object())
        .map(openai_usage);
    let ch = ev
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|a| a.first());
    let finish = ch
        .and_then(|c| c.get("finish_reason"))
        .and_then(Value::as_str);
    let d = ch.and_then(|c| c.get("delta"));
    let text = d
        .and_then(|x| x.get("content"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let think = d
        .and_then(|x| x.get("reasoning_content").or_else(|| x.get("reasoning")))
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty());
    let tcs = d
        .and_then(|x| x.get("tool_calls"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    json!({
        "usage": usage,
        "finish": finish,
        "text": text,
        "think": think,
        "toolCalls": tcs,
    })
}

/// Reduce a single SSE JSON event into delta actions (`text`, `think`, `calls`, `usage`, `finish`, `error`, `stop`).
#[must_use]
pub fn sse_step(wire_id: &str, ev: &Value) -> Value {
    match wire_id {
        "anthropic" => sse_step_anthropic(ev),
        "google" => sse_step_google(ev),
        _ => sse_step_openai(ev),
    }
}

mod stream;
pub use stream::WireStream;
