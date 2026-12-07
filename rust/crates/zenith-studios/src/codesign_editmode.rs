//! Open `CoDesign` `EDITMODE` and `TWEAK-SCHEMA` source protocol in Rust (`app/studios/design/editmode.cjs`).

use serde_json::{Map, Value, json};
use std::fs;
use std::path::Path;

fn compact_marker_name(value: &str) -> String {
    value.chars().filter(|c| !c.is_whitespace()).collect()
}

#[derive(Debug, Clone, Copy)]
struct MarkerSpan {
    start: usize,
    end: usize,
    inner_start: usize,
    inner_end: usize,
}

fn find_marker(source: &str, marker: &str, from: usize) -> Option<(usize, usize)> {
    let mut pos = from;
    while let Some(rel_start) = source[pos..].find("/*") {
        let start = pos + rel_start;
        let rest = &source[start + 2..];
        let rel_end = rest.find("*/")?;
        let end = start + 2 + rel_end;
        if compact_marker_name(&source[start + 2..end]) == marker {
            return Some((start, end + 2));
        }
        pos = end + 2;
    }
    None
}

fn find_marker_block(source: &str, kind: &str) -> Option<MarkerSpan> {
    let begin_tag = format!("{kind}-BEGIN");
    let end_tag = format!("{kind}-END");
    let (b_start, b_end) = find_marker(source, &begin_tag, 0)?;
    let (e_start, e_end) = find_marker(source, &end_tag, b_end)?;
    Some(MarkerSpan {
        start: b_start,
        end: e_end,
        inner_start: b_end,
        inner_end: e_start,
    })
}

fn replace_marker_block(source: &str, kind: &str, replacement: &str) -> String {
    let Some(block) = find_marker_block(source, kind) else {
        return source.to_string();
    };
    format!(
        "{}/*{kind}-BEGIN*/{replacement}/*{kind}-END*/{}",
        &source[..block.start],
        &source[block.end..]
    )
}

fn has_partial_marker(source: &str, kind: &str) -> bool {
    let begin = format!("{kind}-BEGIN");
    let end = format!("{kind}-END");
    find_marker(source, &begin, 0).is_some() || find_marker(source, &end, 0).is_some()
}

/// Parse `/*EDITMODE-BEGIN*/.../*EDITMODE-END*/` JSON tokens.
pub fn parse_editmode_block(source: &str) -> Result<Option<Value>, String> {
    let Some(block) = find_marker_block(source, "EDITMODE") else {
        return Ok(None);
    };
    let raw = source[block.inner_start..block.inner_end].trim();
    if raw.is_empty() {
        return Ok(Some(json!({ "tokens": {}, "raw": raw, "source": "marked" })));
    }
    let parsed: Value = serde_json::from_str(raw)
        .map_err(|e| format!("EDITMODE block contains invalid JSON: {e}"))?;
    let Some(obj) = parsed.as_object() else {
        return Err("EDITMODE block must contain a JSON object".to_string());
    };
    for (k, v) in obj {
        if !(v.is_string() || v.is_number() || v.is_boolean()) {
            return Err(format!(
                "EDITMODE token \"{k}\" must be a string, number, or boolean"
            ));
        }
    }
    Ok(Some(json!({ "tokens": parsed, "raw": raw, "source": "marked" })))
}

/// Replace `/*EDITMODE-BEGIN*/.../*EDITMODE-END*/` contents with serialized `new_tokens`.
#[must_use]
pub fn replace_editmode_block(source: &str, new_tokens: &Value) -> String {
    let json_text = serde_json::to_string_pretty(new_tokens).unwrap_or_else(|_| "{}".to_string());
    replace_marker_block(source, "EDITMODE", &json_text)
}

fn parse_legacy_string_literal(raw: &str) -> Option<String> {
    if raw.len() < 2 {
        return None;
    }
    let b = raw.as_bytes();
    let quote = b[0];
    if (quote != b'"' && quote != b'\'') || b[b.len() - 1] != quote {
        return None;
    }
    if quote == b'"' {
        return serde_json::from_str::<String>(raw).ok();
    }
    Some(
        raw[1..raw.len() - 1]
            .replace("\\'", "'")
            .replace("\\\\", "\\"),
    )
}

fn parse_legacy_primitive(raw: &str) -> Option<Value> {
    let text = raw.trim();
    if let Some(s) = parse_legacy_string_literal(text) {
        return Some(Value::String(s));
    }
    if text == "true" {
        return Some(Value::Bool(true));
    }
    if text == "false" {
        return Some(Value::Bool(false));
    }
    if let Ok(n) = text.parse::<f64>()
        && n.is_finite()
        && text
            .trim_start_matches('-')
            .chars()
            .all(|c| c.is_ascii_digit() || c == '.')
    {
        if !text.contains('.')
            && let Ok(i) = text.parse::<i64>()
        {
            return Some(json!(i));
        }
        return serde_json::Number::from_f64(n).map(Value::Number);
    }
    None
}

fn parse_legacy_key(raw: &str) -> Option<String> {
    let text = raw.trim();
    if let Some(q) = parse_legacy_string_literal(text) {
        return (!q.trim().is_empty()).then_some(q);
    }
    let mut chars = text.chars();
    let first = chars.next()?;
    if !(first.is_ascii_alphabetic() || first == '_' || first == '$') {
        return None;
    }
    if chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$') {
        Some(text.to_string())
    } else {
        None
    }
}

fn parse_legacy_editmode_object(raw: &str) -> Option<Value> {
    let text = raw.trim();
    if !text.starts_with('{') || !text.ends_with('}') {
        return None;
    }
    let body = text[1..text.len() - 1].trim();
    if body.is_empty() {
        return Some(json!({}));
    }
    let mut tokens = Map::new();
    for raw_line in body.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        let entry = line.strip_suffix(',').map_or(line, str::trim_end);
        let (k_raw, v_raw) = entry.split_once(':')?;
        if k_raw.is_empty() {
            return None;
        }
        let k = parse_legacy_key(k_raw)?;
        let v = parse_legacy_primitive(v_raw)?;
        tokens.insert(k, v);
    }
    Some(Value::Object(tokens))
}

/// Normalize JS-literal legacy `/*EDITMODE-BEGIN*/{ ... }/*EDITMODE-END*/` blocks into strict JSON.
#[must_use]
pub fn normalize_legacy_editmode_block(source: &str) -> Option<String> {
    let block = find_marker_block(source, "EDITMODE")?;
    let raw = source[block.inner_start..block.inner_end].trim();
    if raw.is_empty() || serde_json::from_str::<Value>(raw).is_ok() {
        return None;
    }
    let tokens = parse_legacy_editmode_object(raw)?;
    let json_text = serde_json::to_string_pretty(&tokens).ok()?;
    Some(replace_marker_block(source, "EDITMODE", &json_text))
}

fn validate_schema_entry(value: &Value) -> Option<Value> {
    let obj = value.as_object()?;
    let kind = obj.get("kind").and_then(Value::as_str)?;
    match kind {
        "color" | "boolean" => Some(json!({ "kind": kind })),
        "number" => {
            let mut out = Map::new();
            out.insert("kind".to_string(), json!("number"));
            for k in ["min", "max", "step"] {
                if let Some(v) = obj.get(k) {
                    let n = v.as_f64().filter(|f| f.is_finite())?;
                    out.insert(k.to_string(), json!(n));
                }
            }
            if let Some(u) = obj.get("unit") {
                out.insert("unit".to_string(), Value::String(u.as_str()?.to_string()));
            }
            Some(Value::Object(out))
        }
        "enum" => {
            let arr = obj.get("options").and_then(Value::as_array)?;
            if arr.is_empty() || !arr.iter().all(Value::is_string) {
                return None;
            }
            Some(json!({ "kind": "enum", "options": arr }))
        }
        "string" => {
            let mut out = Map::new();
            out.insert("kind".to_string(), json!("string"));
            if let Some(p) = obj.get("placeholder") {
                out.insert("placeholder".to_string(), Value::String(p.as_str()?.to_string()));
            }
            Some(Value::Object(out))
        }
        _ => None,
    }
}

/// Parse `/*TWEAK-SCHEMA-BEGIN*/.../*TWEAK-SCHEMA-END*/` schema declarations.
pub fn parse_tweak_schema(source: &str) -> Result<Option<Value>, String> {
    let Some(block) = find_marker_block(source, "TWEAK-SCHEMA") else {
        return Ok(None);
    };
    let raw = source[block.inner_start..block.inner_end].trim();
    if raw.is_empty() {
        return Ok(Some(json!({})));
    }
    let parsed: Value = serde_json::from_str(raw)
        .map_err(|e| format!("TWEAK_SCHEMA block contains invalid JSON: {e}"))?;
    let Some(obj) = parsed.as_object() else {
        return Err("TWEAK_SCHEMA block must contain a JSON object".to_string());
    };
    let mut out = Map::new();
    for (k, v) in obj {
        let valid = validate_schema_entry(v)
            .ok_or_else(|| format!("TWEAK_SCHEMA entry \"{k}\" is invalid"))?;
        out.insert(k.clone(), valid);
    }
    Ok(Some(Value::Object(out)))
}

/// Replace or insert `/*TWEAK-SCHEMA-BEGIN*/.../*TWEAK-SCHEMA-END*/` after `EDITMODE`.
#[must_use]
pub fn replace_tweak_schema(source: &str, schema: &Value) -> String {
    let json_text = serde_json::to_string_pretty(schema).unwrap_or_else(|_| "{}".to_string());
    if find_marker_block(source, "TWEAK-SCHEMA").is_some() {
        return replace_marker_block(source, "TWEAK-SCHEMA", &json_text);
    }
    if let Some(marked) = find_marker_block(source, "EDITMODE") {
        let insert_at = source[marked.end..]
            .find(';')
            .map_or(marked.end, |off| marked.end + off + 1);
        let block = format!("\nconst TWEAK_SCHEMA = /*TWEAK-SCHEMA-BEGIN*/{json_text}/*TWEAK-SCHEMA-END*/;");
        return format!("{}{block}{}", &source[..insert_at], &source[insert_at..]);
    }
    source.to_string()
}

fn is_hex_color(s: &str) -> bool {
    let t = s.trim();
    let Some(hex) = t.strip_prefix('#') else {
        return false;
    };
    matches!(hex.len(), 3..=8) && hex.bytes().all(|b| b.is_ascii_hexdigit())
}

fn infer_control_for_token(value: &Value, schema_entry: Option<&Value>) -> Value {
    if let Some(se) = schema_entry {
        return se.clone();
    }
    if value.is_boolean() {
        return json!({ "kind": "boolean" });
    }
    if let Some(num) = value.as_f64() {
        let abs = num.abs();
        let is_float = (num - num.trunc()).abs() > f64::EPSILON;
        let min = if num < 0.0 { (num * 2.0).floor() } else { 0.0 };
        let max = if abs <= 2.0 {
            if is_float { 3.0 } else { 4.0 }
        } else if abs <= 24.0 {
            48.0
        } else if abs <= 100.0 {
            120.0
        } else {
            (abs * 2.0).ceil()
        };
        let step = if is_float { 0.05 } else { 1.0 };
        return json!({ "kind": "number", "min": min, "max": max, "step": step });
    }
    if let Some(s) = value.as_str()
        && is_hex_color(s)
    {
        return json!({ "kind": "color" });
    }
    json!({ "kind": "string" })
}

/// Inspect a workspace source file's `EDITMODE` and `TWEAK_SCHEMA` declarations.
#[must_use]
#[allow(clippy::too_many_lines)]
pub fn inspect_tweak_source(source: &str) -> Value {
    let block = match parse_editmode_block(source) {
        Ok(b) => b,
        Err(err) => {
            return json!({
                "status": "invalid",
                "block": Value::Null,
                "schema": Value::Null,
                "controls": [],
                "error": err,
            });
        }
    };
    let schema = match parse_tweak_schema(source) {
        Ok(s) => s,
        Err(err) => {
            return json!({
                "status": "invalid",
                "block": Value::Null,
                "schema": Value::Null,
                "controls": [],
                "error": err,
            });
        }
    };
    if schema.is_none() && has_partial_marker(source, "TWEAK-SCHEMA") {
        return json!({
            "status": "invalid",
            "block": Value::Null,
            "schema": Value::Null,
            "controls": [],
            "error": "TWEAK_SCHEMA requires matching BEGIN and END markers.",
        });
    }
    let Some(block) = block else {
        if has_partial_marker(source, "EDITMODE") {
            return json!({
                "status": "invalid",
                "block": Value::Null,
                "schema": Value::Null,
                "controls": [],
                "error": "EDITMODE requires matching BEGIN and END markers.",
            });
        }
        return json!({
            "status": "missing",
            "block": Value::Null,
            "schema": schema,
            "controls": [],
        });
    };

    let Some(tokens) = block.get("tokens").and_then(Value::as_object) else {
        return json!({
            "status": "invalid",
            "block": Value::Null,
            "schema": Value::Null,
            "controls": [],
            "error": "EDITMODE block must contain a JSON object",
        });
    };

    let mut controls = Vec::new();
    for (key, value) in tokens {
        let entry = schema.as_ref().and_then(|s| s.get(key));
        if let Some(se) = entry {
            let kind = se.get("kind").and_then(Value::as_str).unwrap_or("string");
            let type_ok = match kind {
                "number" => value.is_number(),
                "boolean" => value.is_boolean(),
                _ => value.is_string(),
            };
            let enum_bad = kind == "enum"
                && !se
                    .get("options")
                    .and_then(Value::as_array)
                    .is_some_and(|opts| {
                        let vs = value.as_str().unwrap_or("");
                        opts.iter().any(|o| o.as_str() == Some(vs))
                    });
            let num_bad = if kind == "number" {
                let Some(n) = value.as_f64() else {
                    return invalid_tweak(key);
                };
                let min = se.get("min").and_then(Value::as_f64).unwrap_or(f64::NEG_INFINITY);
                let max = se.get("max").and_then(Value::as_f64).unwrap_or(f64::INFINITY);
                let step = se.get("step").and_then(Value::as_f64).unwrap_or(1.0);
                !n.is_finite() || n < min || n > max || step <= 0.0
            } else {
                false
            };
            if !type_ok || enum_bad || num_bad {
                return invalid_tweak(key);
            }
        }
        let ctrl = infer_control_for_token(value, entry);
        let mut item = Map::new();
        item.insert("key".to_string(), Value::String(key.clone()));
        item.insert("value".to_string(), value.clone());
        if let Some(obj) = ctrl.as_object() {
            for (ck, cv) in obj {
                item.insert(ck.clone(), cv.clone());
            }
        }
        controls.push(Value::Object(item));
    }

    json!({
        "status": if controls.is_empty() { "empty" } else { "ready" },
        "block": block,
        "schema": schema,
        "controls": controls,
    })
}

fn invalid_tweak(key: &str) -> Value {
    json!({
        "status": "invalid",
        "block": Value::Null,
        "schema": Value::Null,
        "controls": [],
        "error": format!("Tweak \"{key}\" does not match its declared control type, options, or range."),
    })
}

/// Apply validated `EDITMODE` token updates directly to a file on disk.
#[must_use]
pub fn apply_tweak_patch_to_file(abs_path: &Path, patch_tokens: &Value) -> Value {
    let Ok(raw) = fs::read_to_string(abs_path) else {
        return json!({ "ok": false, "error": "Source file not found." });
    };
    let state = inspect_tweak_source(&raw);
    let st_name = state.get("status").and_then(Value::as_str).unwrap_or("");
    if st_name != "ready" && st_name != "empty" {
        return json!({
            "ok": false,
            "error": state.get("error").and_then(Value::as_str).unwrap_or("No valid EDITMODE block found in source file.")
        });
    }
    let Some(mut next) = state
        .get("block")
        .and_then(|b| b.get("tokens"))
        .and_then(Value::as_object)
        .cloned()
    else {
        return json!({ "ok": false, "error": "No valid EDITMODE block found in source file." });
    };
    if let Some(patch) = patch_tokens.as_object() {
        for (k, val) in patch {
            let Some(orig) = next.get(k) else {
                continue;
            };
            if orig.is_number() {
                if let Some(n) = val
                    .as_f64()
                    .or_else(|| val.as_str().and_then(|s| s.parse::<f64>().ok()))
                    && n.is_finite()
                {
                    let num_val = if !val.is_f64() && val.as_i64().is_some() {
                        val.clone()
                    } else if (n - n.trunc()).abs() <= f64::EPSILON && n.abs() < 9e15 {
                        #[allow(clippy::cast_possible_truncation)]
                        let int_val = n as i64;
                        json!(int_val)
                    } else {
                        json!(n)
                    };
                    next.insert(k.clone(), num_val);
                }
            } else if orig.is_boolean() {
                let b = match val {
                    Value::Bool(b) => *b,
                    Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0),
                    Value::String(s) => !s.is_empty(),
                    Value::Null => false,
                    Value::Array(_) | Value::Object(_) => true,
                };
                next.insert(k.clone(), Value::Bool(b));
            } else if let Some(s) = val.as_str() {
                next.insert(k.clone(), Value::String(s.to_string()));
            }
        }
    }
    let next_val = Value::Object(next);
    let updated = replace_editmode_block(&raw, &next_val);
    let verify = inspect_tweak_source(&updated);
    if verify.get("status").and_then(Value::as_str) == Some("invalid") {
        return json!({
            "ok": false,
            "error": verify.get("error").and_then(Value::as_str).unwrap_or("Updated tweaks failed validation.")
        });
    }
    if fs::write(abs_path, updated).is_err() {
        return json!({ "ok": false, "error": "Failed writing updated tweaks." });
    }
    json!({ "ok": true, "tokens": next_val, "controls": verify["controls"] })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn editmode_inspect_and_normalize_legacy() {
        let legacy = "const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{\n  accent: '#28665c',\n  density: 1,\n}/*EDITMODE-END*/;";
        let norm = normalize_legacy_editmode_block(legacy).expect("normalized");
        let parsed = parse_editmode_block(&norm).expect("valid").expect("present");
        assert_eq!(parsed["tokens"]["accent"], "#28665c");
        assert_eq!(parsed["tokens"]["density"], 1);

        let inspected = inspect_tweak_source(&norm);
        assert_eq!(inspected["status"], "ready");
        assert_eq!(inspected["controls"].as_array().map(Vec::len), Some(2));
    }
}
