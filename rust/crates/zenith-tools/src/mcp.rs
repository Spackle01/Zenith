//! MCP transport & tool normalization helpers matching `app/mcp-client.cjs` and `app/mcp.cjs`.

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::LazyLock;

pub mod stdio;

const MAX_INSTRUCTIONS: usize = 8000;
const MAX_LINE: usize = 4 * 1024 * 1024;

/// Normalize a tools or resources page from the same envelope that holds its cursor.
pub fn normalize_page(method: &str, page: &Value) -> Option<Value> {
    let list = |key: &str| page[key].as_array().map_or(&[][..], Vec::as_slice);
    let items = match method {
        "tools/list" => normalize_tools(list("tools")),
        "resources/list" => normalize_resources(list("resources")),
        "resources/templates/list" => normalize_templates(list("resourceTemplates")),
        _ => return None,
    };
    Some(json!({ "items": items, "cursor": page["nextCursor"].as_str().unwrap_or_default() }))
}

static HEADER_NAME_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$").expect("hdr name re"));
static URL_PORT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^([A-Za-z][A-Za-z0-9+.-]*)://([^/?#\s]+)(.*)$").expect("url re"));
static LOOPBACK_HOST_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?i)(?:localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)(?::\d+)?$").expect("loopback re")
});

/// Validate remote MCP HTTP/HTTPS endpoint URL cleanly (rejecting user/pass and non-loopback HTTP).
pub fn check_endpoint(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("The address of the MCP server is not a valid URL.".to_string());
    }
    let Some(caps) = URL_PORT_RE.captures(trimmed) else {
        return Err("The address of the MCP server is not a valid URL.".to_string());
    };
    if raw.len() > 2000 {
        return Err("The address of the MCP server is too long.".to_string());
    }
    let scheme = caps.get(1).map_or("", |m| m.as_str()).to_ascii_lowercase();
    let authority = caps.get(2).map_or("", |m| m.as_str());
    let rest = caps.get(3).map_or("", |m| m.as_str());
    if authority.contains('@') {
        return Err(
            "The address must not hold a user name or password: give them as headers.".to_string(),
        );
    }
    if scheme != "https" && !(scheme == "http" && LOOPBACK_HOST_RE.is_match(authority)) {
        return Err(
            "A remote MCP server must be reached over https (http is only for a server on this computer)."
                .to_string(),
        );
    }
    let clean_rest = rest.split('#').next().unwrap_or(rest);
    let normalized_rest =
        if clean_rest.is_empty() || !clean_rest.starts_with('/') && !clean_rest.starts_with('?') {
            format!("/{clean_rest}")
        } else {
            clean_rest.to_string()
        };
    Ok(format!("{scheme}://{authority}{normalized_rest}"))
}

/// Validate MCP HTTP request headers (token names, single-line string values, max 20).
pub fn check_headers(input: &Value) -> Result<BTreeMap<String, String>, String> {
    let Some(obj) = input.as_object() else {
        return Ok(BTreeMap::new());
    };
    if obj.len() > 20 {
        return Err("At most 20 headers.".to_string());
    }
    let mut out = BTreeMap::new();
    for (k, v) in obj {
        let Some(vs) = v.as_str() else {
            return Err("headers: names like Authorization with one-line text values.".to_string());
        };
        if !HEADER_NAME_RE.is_match(k) || vs.len() > 4000 || vs.contains(['\r', '\n', '\0']) {
            return Err("headers: names like Authorization with one-line text values.".to_string());
        }
        out.insert(k.clone(), vs.to_string());
    }
    Ok(out)
}

/// Deterministic `slugOf(id)` matching JS SHA-1 truncation for >40-char IDs.
pub fn slug_of(id: &str) -> String {
    let lower = id.to_ascii_lowercase();
    let mut s = String::with_capacity(lower.len());
    let mut prev_us = true;
    for ch in lower.chars() {
        if ch.is_ascii_alphanumeric() {
            s.push(ch);
            prev_us = false;
        } else if !prev_us {
            s.push('_');
            prev_us = true;
        }
    }
    let trimmed = s.trim_matches('_').to_string();
    let base = if trimmed.is_empty() {
        "server".to_string()
    } else {
        trimmed
    };
    if base.len() > 40 {
        let h = &sha1_hex(id.as_bytes())[..5];
        format!("{}_{h}", &base[..34])
    } else {
        base
    }
}

const MAX_MCP_RESULT_BYTES: usize = 40_000;

/// Bound an oversized MCP tool result to `max_bytes` while preserving `isError` status
/// (adapted from `openai/codex` `utils/output-truncation/src/lib.rs`, Apache-2.0).
#[must_use]
pub fn truncate_mcp_result(result: Value, max_bytes: usize) -> Value {
    let Ok(serialized) = serde_json::to_string(&result) else {
        return result;
    };
    if serialized.len() <= max_bytes {
        return result;
    }
    let head = (max_bytes * 2) / 5;
    let tail = max_bytes.saturating_sub(head + 128);
    let preview = zenith_codex::truncation::truncate_head_tail(
        &serialized,
        head,
        tail,
        "\n[... MCP tool output truncated to stay within context budget ...]\n",
    );
    if result.get("isError").and_then(Value::as_bool) == Some(true) {
        json!({ "error": preview })
    } else {
        Value::String(preview)
    }
}

/// Flatten MCP tool result `content[]` array into plain text / error object.
pub fn flatten_result(result: Value) -> Value {
    let Some(obj) = result.as_object() else {
        return truncate_mcp_result(result, MAX_MCP_RESULT_BYTES);
    };
    let Some(content) = obj.get("content").and_then(Value::as_array) else {
        return truncate_mcp_result(result, MAX_MCP_RESULT_BYTES);
    };
    let texts: Vec<&str> = content
        .iter()
        .filter_map(|c| {
            let co = c.as_object()?;
            if co.get("type").and_then(Value::as_str) == Some("text") {
                co.get("text").and_then(Value::as_str)
            } else {
                None
            }
        })
        .collect();
    if texts.is_empty() {
        return truncate_mcp_result(result, MAX_MCP_RESULT_BYTES);
    }
    let joined = texts.join("\n\n");
    let bounded = if joined.len() > MAX_MCP_RESULT_BYTES {
        zenith_codex::truncation::truncate_head_tail(
            &joined,
            16_000,
            20_000,
            "\n[... MCP tool output truncated to stay within context budget ...]\n",
        )
    } else {
        joined
    };
    if obj.get("isError").and_then(Value::as_bool) == Some(true) {
        json!({ "error": bounded })
    } else {
        Value::String(bounded)
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct McpToolMeta {
    pub name: String,
    #[serde(default)]
    pub description: String,
}

/// Filter and format tools for `mcp_<id>_tools` search calls.
pub fn search_tools(tools: &[McpToolMeta], query: &str, limit: usize) -> String {
    let cap = limit.clamp(1, 100);
    let norm = |s: &str| s.to_lowercase().replace(['_', '-'], " ");
    let q_lower = query.trim().to_lowercase();
    let words: Vec<&str> = q_lower.split_whitespace().collect();
    let matched: Vec<&McpToolMeta> = if words.is_empty() {
        tools.iter().collect()
    } else {
        tools
            .iter()
            .filter(|t| {
                let hay = format!("{} {}", norm(&t.name), norm(&t.description));
                words.iter().all(|w| hay.contains(w))
            })
            .collect()
    };
    let lines: Vec<String> = matched
        .iter()
        .take(cap)
        .map(|t| {
            let clean_desc: String = t
                .description
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(200)
                .collect();
            format!("- {} — {clean_desc}", t.name)
        })
        .collect();
    let more = if matched.len() > lines.len() {
        format!(
            "\n… {} more; narrow the query.",
            matched.len() - lines.len()
        )
    } else {
        String::new()
    };
    if lines.is_empty() {
        format!("No tool matches \"{q_lower}\".{more}")
    } else {
        format!("{}{more}", lines.join("\n"))
    }
}

/// Build `defs` schemas for connected MCP servers (`mcp_<slug>`, `mcp_<slug>_tools`, `mcp_<slug>_resources`).
#[derive(Debug, Clone, Deserialize)]
pub struct McpServerDefInfo {
    pub title: String,
    #[serde(rename = "callName")]
    pub call_name: String,
    #[serde(rename = "listName")]
    pub list_name: String,
    #[serde(default, rename = "resName")]
    pub res_name: String,
    #[serde(rename = "toolCount")]
    pub tool_count: usize,
}

pub fn build_mcp_defs(servers: &[McpServerDefInfo], plan: bool) -> Vec<Value> {
    if plan {
        return Vec::new();
    }
    let mut out = Vec::with_capacity(servers.len() * 3);
    for entry in servers {
        out.push(json!({
            "name": entry.call_name,
            "description": format!(
                "Call a tool on the MCP server \"{}\". It offers {} tools: use {} to find the exact name, then pass it as \"tool\" with its arguments.",
                entry.title, entry.tool_count, entry.list_name
            ),
            "parameters": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "tool": {
                        "type": "string",
                        "description": format!("Exact MCP tool name, as listed by {}.", entry.list_name),
                    },
                    "arguments": {
                        "type": "object",
                        "description": "Arguments for that tool.",
                        "additionalProperties": true,
                    },
                },
                "required": ["tool"],
            },
            "readOnly": false,
        }));
        out.push(json!({
            "name": entry.list_name,
            "description": format!(
                "Search the {} tools of the MCP server \"{}\" by name or description.",
                entry.tool_count, entry.title
            ),
            "parameters": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "Words to look for; empty lists the first tools.",
                    },
                    "limit": {
                        "type": "number",
                        "description": "How many to return (default 30, max 100).",
                    },
                },
            },
            "readOnly": true,
        }));
        if !entry.res_name.is_empty() {
            out.push(json!({
                "name": entry.res_name,
                "description": format!(
                    "Read what the MCP server \"{}\" offers as resources (documents, records, pages). Without uri it lists them; with uri it returns that resource.",
                    entry.title
                ),
                "parameters": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                        "uri": {
                            "type": "string",
                            "description": "Resource URI from the list (or filled from a template the list shows); omit to list.",
                        },
                        "query": {
                            "type": "string",
                            "description": "Without uri: words to look for in names and descriptions.",
                        },
                    },
                },
                "readOnly": true,
            }));
        }
    }
    out
}

/// Format combined server `instructions()` block clipped to 8000 chars.
#[derive(Debug, Clone, Deserialize)]
pub struct McpInstructionEntry {
    pub title: String,
    pub instructions: String,
}

pub fn format_instructions(entries: &[McpInstructionEntry]) -> String {
    let mut blocks = Vec::new();
    for entry in entries {
        if entry.instructions.is_empty() {
            continue;
        }
        blocks.push(format!(
            "## MCP server: {}\n{}",
            entry.title, entry.instructions
        ));
    }
    let text = blocks.join("\n\n");
    if text.chars().count() > MAX_INSTRUCTIONS {
        let head: String = text.chars().take(MAX_INSTRUCTIONS - 1).collect();
        format!("{head}…")
    } else {
        text
    }
}

/// Quote a Windows `.cmd`/`.bat` executable and argument list safely.
pub fn resolve_win_cmd_quote(found: &str, args: &[String]) -> Result<String, String> {
    if found.contains(['"', '%', '\r', '\n']) {
        return Err("command path has unsafe cmd.exe characters".to_string());
    }
    for a in args {
        if a.contains(['"', '%', '\r', '\n']) {
            return Err(format!(
                "\"{found}\" is a .cmd program and an argument has characters (quotes or %) that cannot be passed to it safely."
            ));
        }
    }
    let mut parts = Vec::with_capacity(args.len() + 1);
    parts.push(format!("\"{found}\""));
    for a in args {
        parts.push(format!("\"{a}\""));
    }
    Ok(format!("\"{}\"", parts.join(" ")))
}

/// Normalize resource contents returned by `resources/read`.
pub fn format_resource_parts(uri: &str, contents: &[Value]) -> Result<String, String> {
    if contents.is_empty() {
        return Err(format!("The server returned nothing for {uri}."));
    }
    let mut out = Vec::with_capacity(contents.len());
    let multi = contents.len() > 1;
    for item in contents {
        let Some(obj) = item.as_object() else {
            continue;
        };
        let u = obj.get("uri").and_then(Value::as_str).unwrap_or(uri);
        let text = if let Some(t) = obj.get("text").and_then(Value::as_str) {
            t.to_string()
        } else if let Some(b) = obj.get("blob").and_then(Value::as_str) {
            let approx = (b.len().saturating_mul(3) + 2) / 4;
            format!("[binary content, {approx} bytes, not shown]")
        } else {
            String::new()
        };
        out.push(if multi {
            format!("## {u}\n{text}")
        } else {
            text
        });
    }
    Ok(out.join("\n\n"))
}

fn compact_desc(desc: &str) -> String {
    if desc.is_empty() {
        return String::new();
    }
    let clean: String = desc
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(160)
        .collect();
    format!(" — {clean}")
}

/// Filter & format `resources/list` + `resources/templates/list`.
pub fn format_resources_list(list: &[Value], templates: &[Value], query: &str) -> String {
    let q_lower = query.to_lowercase();
    let words: Vec<&str> = q_lower.split_whitespace().collect();
    let matched: Vec<&Map<String, Value>> = list
        .iter()
        .filter_map(Value::as_object)
        .filter(|r| {
            let uri = r.get("uri").and_then(Value::as_str).unwrap_or("");
            if uri.is_empty() {
                return false;
            }
            if words.is_empty() {
                return true;
            }
            let name = r.get("name").and_then(Value::as_str).unwrap_or("");
            let desc = r.get("description").and_then(Value::as_str).unwrap_or("");
            let hay = format!("{uri} {name} {desc}").to_lowercase();
            words.iter().all(|w| hay.contains(w))
        })
        .collect();
    let lines: Vec<String> = matched
        .iter()
        .take(100)
        .map(|r| {
            let uri = r.get("uri").and_then(Value::as_str).unwrap_or("");
            let name = r.get("name").and_then(Value::as_str).unwrap_or("");
            let desc = r.get("description").and_then(Value::as_str).unwrap_or("");
            let mime = r.get("mimeType").and_then(Value::as_str).unwrap_or("");
            let name_part = if !name.is_empty() && name != uri {
                format!(" · {name}")
            } else {
                String::new()
            };
            let desc_part = compact_desc(desc);
            let mime_part = if mime.is_empty() {
                String::new()
            } else {
                format!(" [{mime}]")
            };
            format!("- {uri}{name_part}{desc_part}{mime_part}")
        })
        .collect();

    let tmpls: Vec<String> = templates
        .iter()
        .filter_map(Value::as_object)
        .filter(|t| t.get("uriTemplate").and_then(Value::as_str).is_some())
        .take(20)
        .map(|t| {
            let ut = t.get("uriTemplate").and_then(Value::as_str).unwrap_or("");
            let name = t.get("name").and_then(Value::as_str).unwrap_or("");
            let desc = t.get("description").and_then(Value::as_str).unwrap_or("");
            let name_part = if name.is_empty() {
                String::new()
            } else {
                format!(" · {name}")
            };
            let desc_part = compact_desc(desc);
            format!("- {ut}{name_part}{desc_part}")
        })
        .collect();

    let main_part = if lines.is_empty() {
        let q_part = if words.is_empty() {
            String::new()
        } else {
            format!(" \"{}\"", words.join(" "))
        };
        format!("No resource matches{q_part}.")
    } else {
        let more = if matched.len() > 100 {
            format!("\n… {} more; narrow the query.", matched.len() - 100)
        } else {
            String::new()
        };
        format!("{}{more}", lines.join("\n"))
    };

    if tmpls.is_empty() {
        main_part
    } else {
        format!(
            "{main_part}\n\nURI templates (fill in the parts in braces, then pass the result as uri):\n{}",
            tmpls.join("\n")
        )
    }
}

fn sha1_hex(data: &[u8]) -> String {
    use std::fmt::Write as _;
    let mut state: [u32; 5] = [
        0x6745_2301,
        0xefcd_ab89,
        0x98ba_dcfe,
        0x1032_5476,
        0xc3d2_e1f0,
    ];
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks_exact(64) {
        let mut schedule = [0u32; 80];
        for i in 0..16 {
            let b = &chunk[i * 4..i * 4 + 4];
            schedule[i] = u32::from_be_bytes([b[0], b[1], b[2], b[3]]);
        }
        for i in 16..80 {
            schedule[i] = (schedule[i - 3] ^ schedule[i - 8] ^ schedule[i - 14] ^ schedule[i - 16])
                .rotate_left(1);
        }
        let [mut va, mut vb, mut vc, mut vd, mut ve] = state;
        for (i, &wi) in schedule.iter().enumerate() {
            let (mixed, round_k) = match i {
                0..=19 => ((vb & vc) | ((!vb) & vd), 0x5a82_7999u32),
                20..=39 => (vb ^ vc ^ vd, 0x6ed9_eba1u32),
                40..=59 => ((vb & vc) | (vb & vd) | (vc & vd), 0x8f1b_bcdc_u32),
                _ => (vb ^ vc ^ vd, 0xca62_c1d6u32),
            };
            let temp = va
                .rotate_left(5)
                .wrapping_add(mixed)
                .wrapping_add(ve)
                .wrapping_add(round_k)
                .wrapping_add(wi);
            ve = vd;
            vd = vc;
            vc = vb.rotate_left(30);
            vb = va;
            va = temp;
        }
        state[0] = state[0].wrapping_add(va);
        state[1] = state[1].wrapping_add(vb);
        state[2] = state[2].wrapping_add(vc);
        state[3] = state[3].wrapping_add(vd);
        state[4] = state[4].wrapping_add(ve);
    }
    let mut out = String::with_capacity(40);
    for word in state {
        let _ = write!(out, "{word:08x}");
    }
    out
}

#[must_use]
pub fn normalize_tools(batch: &[Value]) -> Vec<Value> {
    batch
        .iter()
        .filter_map(|tool| {
            let name = tool
                .get("name")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())?;
            let desc = tool.get("description").and_then(Value::as_str).unwrap_or("");
            let schema = tool
                .get("inputSchema")
                .filter(|v| v.is_object())
                .cloned()
                .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
            Some(json!({ "name": name, "description": desc, "inputSchema": schema }))
        })
        .collect()
}

#[must_use]
pub fn normalize_resources(batch: &[Value]) -> Vec<Value> {
    batch
        .iter()
        .filter_map(|r| {
            let uri = r
                .get("uri")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())?;
            Some(json!({
                "uri": uri,
                "name": r.get("name").and_then(Value::as_str).unwrap_or(""),
                "description": r.get("description").and_then(Value::as_str).unwrap_or(""),
                "mimeType": r.get("mimeType").and_then(Value::as_str).unwrap_or(""),
            }))
        })
        .collect()
}

#[must_use]
pub fn normalize_templates(batch: &[Value]) -> Vec<Value> {
    batch
        .iter()
        .filter_map(|t| {
            let ut = t.get("uriTemplate").and_then(Value::as_str)?;
            Some(json!({
                "uriTemplate": ut,
                "name": t.get("name").and_then(Value::as_str).unwrap_or(""),
                "description": t.get("description").and_then(Value::as_str).unwrap_or(""),
            }))
        })
        .collect()
}

#[must_use]
pub fn normalize_resource_contents(contents: &[Value], fallback_uri: &str) -> Vec<Value> {
    contents
        .iter()
        .map(|c| {
            let uri = c
                .get("uri")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or(fallback_uri);
            let mime = c.get("mimeType").and_then(Value::as_str).unwrap_or("");
            let text = if let Some(t) = c.get("text").and_then(Value::as_str) {
                t.to_string()
            } else if let Some(b) = c.get("blob").and_then(Value::as_str) {
                #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let approx = (b.len() as f64 * 0.75).round() as usize;
                format!("[binary content, {approx} bytes, not shown]")
            } else {
                String::new()
            };
            json!({ "uri": uri, "mimeType": mime, "text": text })
        })
        .collect()
}

#[must_use]
pub fn parse_sse_lines(buf: &str, name_in: &str, data_in: &[String]) -> Value {
    let normalized = buf.replace("\r\n", "\n");
    let mut name = if name_in.is_empty() {
        "message".to_string()
    } else {
        name_in.to_string()
    };
    let mut data = data_in.to_vec();
    let mut events = Vec::new();
    let mut last_end = 0usize;
    for (idx, _) in normalized.match_indices('\n') {
        let line = &normalized[last_end..idx];
        last_end = idx + 1;
        if line.is_empty() {
            if !data.is_empty() {
                events.push(json!({ "name": name, "data": data.join("\n") }));
            }
            name = "message".to_string();
            data.clear();
            continue;
        }
        if line.starts_with(':') {
            continue;
        }
        let (field, val) = match line.find(':') {
            Some(c) => (&line[..c], line[c + 1..].strip_prefix(' ').unwrap_or(&line[c + 1..])),
            None => (line, ""),
        };
        if field == "event" {
            name = val.to_string();
        } else if field == "data" {
            data.push(val.to_string());
        }
    }
    json!({
        "events": events,
        "rest": &normalized[last_end..],
        "name": name,
        "data": data,
    })
}

#[must_use]
pub fn build_http_headers(
    base: &Value,
    protocol_version: &str,
    session_id: &str,
    token: Option<&str>,
) -> Value {
    let mut map = Map::new();
    let mut has_auth = false;
    if let Some(obj) = base.as_object() {
        for (k, v) in obj {
            if k.eq_ignore_ascii_case("authorization") {
                has_auth = true;
            }
            map.insert(k.clone(), v.clone());
        }
    }
    map.insert("Content-Type".to_string(), json!("application/json"));
    map.insert(
        "Accept".to_string(),
        json!("application/json, text/event-stream"),
    );
    let pv = if protocol_version.is_empty() {
        "2025-06-18"
    } else {
        protocol_version
    };
    map.insert("MCP-Protocol-Version".to_string(), json!(pv));
    if !session_id.is_empty() {
        map.insert("Mcp-Session-Id".to_string(), json!(session_id));
    }
    if !has_auth && let Some(tok) = token.filter(|s| !s.is_empty()) {
        map.insert("Authorization".to_string(), json!(format!("Bearer {tok}")));
    }
    Value::Object(map)
}

#[must_use]
pub fn parse_http_status_err(status: u16, body_text: &str) -> String {
    let collapsed: String = body_text.split_whitespace().collect::<Vec<_>>().join(" ");
    let clipped: String = collapsed.chars().take(200).collect();
    if clipped.is_empty() {
        format!("HTTP {status}")
    } else {
        format!("HTTP {status}: {clipped}")
    }
}

#[must_use]
pub fn extract_jsonrpc_reply(parsed: &Value, req_id: &Value, method: &str) -> Value {
    let items: &[Value] = if let Some(arr) = parsed.as_array() {
        arr
    } else {
        std::slice::from_ref(parsed)
    };
    let found = items.iter().find(|m| {
        m.as_object().is_some_and(|o| {
            o.get("id") == Some(req_id)
                && (o.contains_key("result") || o.contains_key("error"))
        })
    });
    if let Some(m) = found {
        json!({ "ok": true, "message": m })
    } else {
        let label = if method.is_empty() {
            "the request"
        } else {
            method
        };
        json!({ "ok": false, "error": format!("The server did not answer \"{label}\".") })
    }
}

#[must_use]
pub fn check_stream_endpoint(data: &str, base_url: &str) -> Value {
    let Some(base_caps) = URL_PORT_RE.captures(base_url.trim()) else {
        return json!({ "ok": false, "error": "The server named an address on another host." });
    };
    let base_scheme = base_caps.get(1).map_or("", |m| m.as_str()).to_ascii_lowercase();
    let base_host = base_caps
        .get(2)
        .map_or("", |m| m.as_str())
        .to_ascii_lowercase();
    let trimmed = data.trim();
    if trimmed.is_empty() {
        return json!({ "ok": false, "error": "The server named an address that is not a URL." });
    }
    let resolved = if URL_PORT_RE.is_match(trimmed) {
        trimmed.to_string()
    } else if trimmed.starts_with('/') {
        format!("{base_scheme}://{base_host}{trimmed}")
    } else {
        let base_no_q = base_url.split(['?', '#']).next().unwrap_or(base_url);
        let dir = base_no_q
            .rfind('/')
            .map_or(base_no_q, |idx| &base_no_q[..=idx]);
        format!("{dir}{trimmed}")
    };
    let Some(res_caps) = URL_PORT_RE.captures(&resolved) else {
        return json!({ "ok": false, "error": "The server named an address that is not a URL." });
    };
    let res_scheme = res_caps.get(1).map_or("", |m| m.as_str()).to_ascii_lowercase();
    let res_host = res_caps
        .get(2)
        .map_or("", |m| m.as_str())
        .to_ascii_lowercase();
    if res_scheme != base_scheme || res_host != base_host {
        return json!({ "ok": false, "error": "The server named an address on another host." });
    }
    json!({ "ok": true, "url": resolved })
}

/// Locate an MCP executable on PATH and build safe spawn coordinates (Windows `.cmd`/`.bat` quoting).
pub fn resolve_command(
    command: &str,
    args: &[String],
    path_env: &str,
    pathext_env: &str,
    is_windows: bool,
    comspec: &str,
) -> Result<Value, String> {
    if !is_windows {
        return Ok(json!({ "command": command, "args": args, "verbatim": false }));
    }
    let pathext_raw = if pathext_env.is_empty() {
        ".COM;.EXE;.BAT;.CMD"
    } else {
        pathext_env
    };
    let exts: Vec<&str> = pathext_raw.split(';').filter(|s| !s.is_empty()).collect();
    let has_sep = command.contains('\\') || command.contains('/');
    let dirs: Vec<&str> = if has_sep {
        vec![""]
    } else {
        path_env.split(';').filter(|s| !s.is_empty()).collect()
    };
    let has_ext = Path::new(command).extension().is_some();
    let mut names: Vec<String> = Vec::new();
    if has_ext {
        names.push(command.to_string());
    } else {
        for e in &exts {
            names.push(format!("{command}{e}"));
        }
        names.push(command.to_string());
    }
    let mut found: Option<String> = None;
    'outer: for dir in dirs {
        for name in &names {
            let p = if dir.is_empty() {
                std::fs::canonicalize(Path::new(name)).ok()
            } else {
                Some(Path::new(dir).join(name))
            };
            if let Some(cand) = p
                && std::fs::metadata(&cand).is_ok_and(|m| m.is_file())
            {
                let s = cand.to_string_lossy();
                found = Some(s.strip_prefix(r"\\?\").unwrap_or(&s).to_string());
                break 'outer;
            }
        }
    }
    let Some(f) = found else {
        return Ok(json!({ "command": command, "args": args, "verbatim": false }));
    };
    let is_batch = Path::new(&f)
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"));
    if is_batch {
        let quoted = resolve_win_cmd_quote(&f, args)?;
        let shell = if comspec.is_empty() { "cmd.exe" } else { comspec };
        Ok(json!({ "command": shell, "args": ["/d", "/s", "/c", quoted], "verbatim": true }))
    } else {
        Ok(json!({ "command": f, "args": args, "verbatim": false }))
    }
}

fn find_npx_cli(npm_execpath: &str, dirs: &[std::path::PathBuf]) -> Option<std::path::PathBuf> {
    let mut cands: Vec<std::path::PathBuf> = Vec::new();
    if !npm_execpath.is_empty() {
        let ep = Path::new(npm_execpath);
        let is_js = ep.extension().is_some_and(|ext| {
            ext.eq_ignore_ascii_case("js")
                || ext.eq_ignore_ascii_case("cjs")
                || ext.eq_ignore_ascii_case("mjs")
        });
        if is_js
            && let Some(parent) = ep.parent()
        {
            cands.push(parent.join("npx-cli.js"));
        }
    }
    for d in dirs {
        cands.push(d.join("node_modules").join("npm").join("bin").join("npx-cli.js"));
        cands.push(
            d.join("..")
                .join("lib")
                .join("node_modules")
                .join("npm")
                .join("bin")
                .join("npx-cli.js"),
        );
    }
    cands
        .into_iter()
        .find(|c| std::fs::metadata(c).is_ok_and(|m| m.is_file()))
}

fn is_valid_mcp_pkg(pkg: &str) -> bool {
    let seg_ok = |s: &str| {
        let b = s.as_bytes();
        !b.is_empty()
            && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
            && b.iter().all(|&c| {
                c.is_ascii_lowercase()
                    || c.is_ascii_digit()
                    || matches!(c, b'.' | b'_' | b'~' | b'-')
            })
    };
    if let Some(rest) = pkg.strip_prefix('@') {
        rest.split_once('/')
            .is_some_and(|(sc, nm)| seg_ok(sc) && seg_ok(nm))
    } else {
        seg_ok(pkg)
    }
}

/// Locate `npx-cli.js` and `node` executable and build the MCP runner command (`mcp.cjs` `runnerFor`).
pub fn resolve_mcp_runner(p: &Value) -> Result<Value, String> {
    let config = &p["config"];
    if let Some(cmd_val) = config
        .get("command")
        .filter(|v| !v.is_null() && *v != false && *v != "")
    {
        let Some(cmd) = cmd_val.as_str().map(str::trim).filter(|s| !s.is_empty()) else {
            return Err("The MCP server command is empty.".to_string());
        };
        let args: Vec<String> = config
            .get("args")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .map(|v| v.as_str().map_or_else(|| v.to_string(), str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        let env = config
            .get("env")
            .filter(|v| v.is_object())
            .cloned()
            .unwrap_or_else(|| json!({}));
        return Ok(json!({ "command": cmd, "args": args, "env": env }));
    }

    let exec_path = p.get("execPath").and_then(Value::as_str).unwrap_or("");
    let npm_execpath = p.get("npmExecPath").and_then(Value::as_str).unwrap_or("");
    let path_env = p.get("pathEnv").and_then(Value::as_str).unwrap_or("");
    let sep = if cfg!(windows) { ';' } else { ':' };

    let mut dirs: Vec<std::path::PathBuf> = Vec::new();
    if let Some(p_dir) = Path::new(exec_path).parent() {
        dirs.push(p_dir.to_path_buf());
    }
    for d in path_env.split(sep).filter(|s| !s.is_empty()) {
        let pb = Path::new(d);
        if pb.is_absolute() {
            dirs.push(pb.to_path_buf());
        }
    }
    let Some(npx) = find_npx_cli(npm_execpath, &dirs) else {
        return Err(
            "npm/npx was not found, so this MCP server cannot be started. Install Node.js and try again."
                .to_string(),
        );
    };

    let pkg = config.get("package").and_then(Value::as_str).unwrap_or("");
    if !is_valid_mcp_pkg(pkg) {
        return Err("The MCP server package name is invalid.".to_string());
    }

    let ver = config.get("version").and_then(Value::as_str).unwrap_or("");
    let pkg_spec = if ver.is_empty() {
        pkg.to_string()
    } else {
        format!("{pkg}@{ver}")
    };
    let mut args = vec![npx.to_string_lossy().into_owned(), "-y".to_string(), pkg_spec];
    if let Some(extra) = config.get("args").and_then(Value::as_array) {
        for v in extra {
            args.push(v.as_str().map_or_else(|| v.to_string(), str::to_string));
        }
    }

    let mut node_dirs: Vec<std::path::PathBuf> = Vec::new();
    if let Some(base) = npx
        .parent()
        .and_then(Path::parent)
        .and_then(Path::parent)
        .and_then(Path::parent)
    {
        node_dirs.push(base.to_path_buf());
    }
    node_dirs.extend(dirs);
    let node = node_dirs.into_iter().find_map(|d| {
        for name in ["node.exe", "node"] {
            let cand = d.join(name);
            if std::fs::metadata(&cand).is_ok_and(|m| m.is_file()) {
                return Some(cand.to_string_lossy().into_owned());
            }
        }
        None
    });

    if let Some(node_bin) = node {
        Ok(json!({ "command": node_bin, "args": args, "env": {} }))
    } else {
        Ok(json!({
            "command": exec_path,
            "args": args,
            "env": { "ELECTRON_RUN_AS_NODE": "1" },
        }))
    }
}

/// Normalize an MCP `initialize` result payload into `{ serverInfo, protocolVersion, instructions, capabilities }`.
#[must_use]
pub fn normalize_init_result(res: &Value, default_protocol: &str) -> Value {
    let server_info = res
        .get("serverInfo")
        .filter(|v| !v.is_null() && *v != false)
        .cloned()
        .unwrap_or(Value::Null);
    let protocol_version = res
        .get("protocolVersion")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or(default_protocol);
    let instructions = res
        .get("instructions")
        .and_then(Value::as_str)
        .unwrap_or("");
    let capabilities = res
        .get("capabilities")
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or_else(|| json!({}));
    json!({
        "serverInfo": server_info,
        "protocolVersion": protocol_version,
        "instructions": instructions,
        "capabilities": capabilities,
    })
}

/// Classify a JSON-RPC reply message (`{ ok: true, result }` or `{ ok: false, error }`).
#[must_use]
pub fn classify_jsonrpc_message(msg: &Value) -> Value {
    if let Some(err) = msg.get("error").filter(|v| !v.is_null() && *v != false) {
        let message = err
            .get("message")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map_or_else(
                || {
                    let code = err
                        .get("code")
                        .map_or_else(String::new, Value::to_string);
                    format!("MCP error {code}")
                },
                str::to_string,
            );
        json!({ "ok": false, "error": message })
    } else {
        json!({
            "ok": true,
            "result": msg.get("result").cloned().unwrap_or(Value::Null),
        })
    }
}

#[cfg(test)]
mod mcp_client_extra_tests {
    use super::*;

    #[test]
    fn normalize_init_and_classify_jsonrpc() {
        let init = normalize_init_result(
            &json!({ "serverInfo": { "name": "s" }, "instructions": "hi" }),
            "2025-06-18",
        );
        assert_eq!(init["protocolVersion"], "2025-06-18");
        assert_eq!(init["instructions"], "hi");
        assert_eq!(init["serverInfo"]["name"], "s");

        let ok = classify_jsonrpc_message(&json!({ "result": { "tools": [] } }));
        assert_eq!(ok["ok"], true);
        let err = classify_jsonrpc_message(&json!({ "error": { "code": -32601 } }));
        assert_eq!(err["ok"], false);
        assert_eq!(err["error"], "MCP error -32601");
    }

    #[test]
    fn valid_mcp_pkg_checks() {
        assert!(is_valid_mcp_pkg("@modelcontextprotocol/server-filesystem"));
        assert!(is_valid_mcp_pkg("mcp-server"));
        assert!(!is_valid_mcp_pkg("../bad"));
        assert!(!is_valid_mcp_pkg("@scope/"));
    }
}

#[cfg(test)]
mod mcp_runner_tests {
    use super::*;

    #[test]
    fn runner_handles_explicit_command() {
        let r = resolve_mcp_runner(&json!({
            "config": { "command": "python", "args": ["-m", "srv"], "env": { "A": "1" } },
            "execPath": "", "npmExecPath": "", "pathEnv": ""
        }))
        .expect("runner");
        assert_eq!(r["command"], json!("python"));
        assert_eq!(r["args"], json!(["-m", "srv"]));
    }

    #[test]
    fn runner_rejects_empty_command() {
        let err = resolve_mcp_runner(&json!({
            "config": { "command": "   " },
            "execPath": "", "npmExecPath": "", "pathEnv": ""
        }))
        .unwrap_err();
        assert!(err.contains("empty"));
    }
}
