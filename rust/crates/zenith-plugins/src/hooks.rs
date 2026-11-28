//! Claude Code hook tool identity mapper, matcher, JSON verdict extractor & argument reverser
//! matching `app/hooks.cjs`.

use regex::Regex;
use serde::Serialize;
use serde_json::{Value, json};
use std::path::{Component, Path, PathBuf};
use zenith_codex::patch::patch_targets;

/// Claude Code tool identity (`Write`, `Edit`, `Bash`, `mcp__...`).
#[derive(Debug, Clone, Serialize)]
pub struct HookIdentity {
    pub tool: String,
    pub input: Value,
}

/// Extracted hook decision verdict from `ok` field in JSON or `ok: true|false` text.
#[derive(Debug, Clone, Serialize)]
pub struct Verdict {
    pub ok: Option<bool>,
    pub reason: String,
}

/// Evaluated hook outcome passed back to the harness loop.
#[derive(Debug, Clone, Serialize)]
pub struct JudgedHook {
    pub block: String,
    pub context: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub allow: Option<bool>,
}

fn normalize_path_lexical(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in p.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                if matches!(out.components().next_back(), Some(Component::Normal(_))) {
                    out.pop();
                } else {
                    out.push(comp);
                }
            }
            other => out.push(other),
        }
    }
    out
}

fn abs_str(root: Option<&Path>, raw: Option<&str>) -> Value {
    let Some(s) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Value::Null;
    };
    let p = Path::new(s);
    let joined = if p.is_absolute() {
        p.to_path_buf()
    } else {
        let base = root.unwrap_or_else(|| Path::new("."));
        base.join(p)
    };
    json!(
        normalize_path_lexical(&joined)
            .to_string_lossy()
            .into_owned()
    )
}

/// Convert Zenith tool name & args into Claude Code hook event `{ tool, input }`.
#[allow(clippy::too_many_lines)]
pub fn identity(name: &str, args: &Value, root: Option<&Path>) -> HookIdentity {
    let a = args.as_object();
    let get = |k: &str| a.and_then(|m| m.get(k));
    let get_str = |k: &str| get(k).and_then(Value::as_str);
    match name {
        "write" => HookIdentity {
            tool: "Write".to_string(),
            input: json!({
                "file_path": abs_str(root, get_str("path")),
                "content": get("content").cloned().unwrap_or(Value::Null),
            }),
        },
        "edit" => HookIdentity {
            tool: "Edit".to_string(),
            input: json!({
                "file_path": abs_str(root, get_str("path")),
                "old_string": get("old_string").cloned().unwrap_or(Value::Null),
                "new_string": get("new_string").cloned().unwrap_or(Value::Null),
                "replace_all": get("replace_all").cloned().unwrap_or(Value::Null),
            }),
        },
        "apply_patch" => {
            let patch = get_str("patch").unwrap_or("");
            let targets = patch_targets(patch);
            let first = targets
                .first()
                .map_or(Value::Null, |t| abs_str(root, Some(&t.path)));
            HookIdentity {
                tool: "Edit".to_string(),
                input: json!({ "patch": patch, "file_path": first }),
            }
        }
        "read" => HookIdentity {
            tool: "Read".to_string(),
            input: json!({
                "file_path": abs_str(root, get_str("path")),
                "offset": get("offset").cloned().unwrap_or(Value::Null),
                "limit": get("limit").cloned().unwrap_or(Value::Null),
            }),
        },
        "shell" => HookIdentity {
            tool: "Bash".to_string(),
            input: json!({
                "command": get("command").cloned().unwrap_or(Value::Null),
                "description": get("description").cloned().unwrap_or(Value::Null),
                "timeout": get("timeout_ms").cloned().unwrap_or(Value::Null),
                "run_in_background": get("background").cloned().unwrap_or(Value::Null),
            }),
        },
        "grep" => HookIdentity {
            tool: "Grep".to_string(),
            input: json!({
                "pattern": get("pattern").cloned().unwrap_or(Value::Null),
                "path": abs_str(root, get_str("path")),
                "glob": get("include").cloned().unwrap_or(Value::Null),
            }),
        },
        "glob" => HookIdentity {
            tool: "Glob".to_string(),
            input: json!({
                "pattern": get("pattern").cloned().unwrap_or(Value::Null),
                "path": abs_str(root, get_str("path")),
            }),
        },
        "list" => HookIdentity {
            tool: "LS".to_string(),
            input: json!({
                "path": abs_str(root, get_str("path")),
            }),
        },
        _ => {
            if let Some(rest) = name.strip_prefix("mcp_") {
                let (server, special) = if let Some(s) = rest.strip_suffix("_tools") {
                    (s, Some("tools"))
                } else if let Some(s) = rest.strip_suffix("_resources") {
                    (s, Some("resources"))
                } else {
                    (rest, None)
                };
                if !server.is_empty() {
                    let tool_part = special
                        .map_or_else(|| get_str("tool").unwrap_or("").to_string(), str::to_string);
                    let input = if special.is_some() {
                        args.clone()
                    } else if let Some(inner) = get("arguments").filter(|v| v.is_object()) {
                        inner.clone()
                    } else {
                        json!({})
                    };
                    return HookIdentity {
                        tool: format!("mcp__{server}__{tool_part}"),
                        input,
                    };
                }
            }
            let mapped = match name {
                "web_fetch" => "WebFetch",
                "web_search" => "WebSearch",
                other => other,
            };
            HookIdentity {
                tool: mapped.to_string(),
                input: args.clone(),
            }
        }
    }
}

/// Full-string anchor regex matcher (`Write|Edit` or `*`).
pub fn matches_tool(matcher: &str, tool: &str) -> bool {
    let m = matcher.trim();
    if m.is_empty() || m == "*" {
        return true;
    }
    Regex::new(&format!("^(?:{m})$")).map_or_else(|_| m == tool, |re| re.is_match(tool))
}

/// Extract first `{ ok: bool, reason }` verdict JSON object from LLM hook response.
pub fn verdict_of(text: &str) -> Verdict {
    let bytes = text.as_bytes();
    for (i, &b) in bytes.iter().enumerate() {
        if b != b'{' {
            continue;
        }
        for j in (i + 1)..bytes.len() {
            if bytes[j] != b'}' {
                continue;
            }
            if let Ok(v) = serde_json::from_str::<Value>(&text[i..=j])
                && let Some(ok) = v.get("ok").and_then(Value::as_bool)
            {
                let reason = v
                    .get("reason")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim()
                    .to_string();
                return Verdict {
                    ok: Some(ok),
                    reason,
                };
            }
        }
    }
    let low = text.to_ascii_lowercase();
    if let Ok(re) = Regex::new(r#"(?i)"?ok"?\s*[:=]\s*(true|false)"#)
        && let Some(caps) = re.captures(&low)
    {
        return Verdict {
            ok: Some(caps.get(1).is_some_and(|m| m.as_str() == "true")),
            reason: String::new(),
        };
    }
    Verdict {
        ok: None,
        reason: String::new(),
    }
}

/// Interpret exit code, stdout JSON, stderr, and event rules matching `app/hooks.cjs::judge`.
#[allow(clippy::too_many_lines)]
pub fn judge(code: Option<i32>, stdout: &str, stderr: &str, event: &str) -> JudgedHook {
    const MAX_CONTEXT: usize = 8000;
    let json_val = if code == Some(0) {
        let trimmed = stdout.trim();
        if trimmed.starts_with('{') {
            serde_json::from_str::<Value>(trimmed).ok()
        } else {
            None
        }
    } else {
        None
    };
    let special = json_val
        .as_ref()
        .and_then(|v| v.get("hookSpecificOutput"))
        .and_then(Value::as_object);
    let said = json_val
        .as_ref()
        .and_then(|v| v.get("systemMessage"))
        .and_then(Value::as_str)
        .map_or("", str::trim);
    let mut context = special
        .and_then(|s| s.get("additionalContext"))
        .and_then(Value::as_str)
        .map_or("", str::trim)
        .to_string();
    if json_val.is_none() && code == Some(0) && matches!(event, "UserPromptSubmit" | "SessionStart")
    {
        context = stdout.trim().to_string();
    }
    let join_ctx = |a: &str, b: &str| -> String {
        let mut s = String::new();
        if !a.is_empty() {
            s.push_str(a);
        }
        if !b.is_empty() {
            if !s.is_empty() {
                s.push('\n');
            }
            s.push_str(b);
        }
        s.chars().take(MAX_CONTEXT).collect()
    };
    let updated = if event == "PreToolUse" {
        special
            .and_then(|s| s.get("updatedInput"))
            .filter(|v| v.is_object())
            .cloned()
    } else {
        None
    };

    if code == Some(2) {
        let err_t = stderr.trim();
        let fallback = if err_t.is_empty() {
            let one: String = stdout
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(600)
                .collect();
            if one.is_empty() {
                "a plugin hook refused it".to_string()
            } else {
                one
            }
        } else {
            err_t.to_string()
        };
        return JudgedHook {
            block: fallback,
            context: join_ctx(&context, ""),
            updated: None,
            output: None,
            allow: None,
        };
    }

    if event == "PermissionRequest"
        && let Some(dec) = special
            .and_then(|s| s.get("decision"))
            .and_then(Value::as_object)
        && let Some(beh) = dec.get("behavior").and_then(Value::as_str)
    {
        if beh == "allow" {
            return JudgedHook {
                block: String::new(),
                context: join_ctx(&context, ""),
                updated: None,
                output: None,
                allow: Some(true),
            };
        }
        if beh == "deny" {
            let msg = dec
                .get("message")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(if said.is_empty() {
                    "a plugin hook refused it"
                } else {
                    said
                });
            return JudgedHook {
                block: msg.trim().to_string(),
                context: join_ctx(&context, ""),
                updated: None,
                output: None,
                allow: None,
            };
        }
    }

    if let Some(jv) = &json_val {
        let dec_block = jv.get("decision").and_then(Value::as_str) == Some("block");
        let perm_deny = special
            .and_then(|s| s.get("permissionDecision"))
            .and_then(Value::as_str)
            == Some("deny");
        let stop_false =
            jv.get("continue").and_then(Value::as_bool) == Some(false) && event != "Stop";
        if dec_block || perm_deny || stop_false {
            let reason = jv
                .get("reason")
                .and_then(Value::as_str)
                .or_else(|| {
                    special
                        .and_then(|s| s.get("permissionDecisionReason"))
                        .and_then(Value::as_str)
                })
                .or_else(|| jv.get("stopReason").and_then(Value::as_str))
                .map_or("", str::trim);
            let block = if !reason.is_empty() {
                reason.to_string()
            } else if !said.is_empty() {
                said.to_string()
            } else {
                "a plugin hook refused it".to_string()
            };
            let extra = if said == block { "" } else { said };
            return JudgedHook {
                block,
                context: join_ctx(&context, extra),
                updated: None,
                output: None,
                allow: None,
            };
        }
    }

    let output = if event == "PostToolUse" {
        special
            .and_then(|s| s.get("updatedMCPToolOutput"))
            .filter(|v| !v.is_null())
            .cloned()
    } else {
        None
    };

    JudgedHook {
        block: String::new(),
        context: join_ctx(&context, said),
        updated: Some(updated.unwrap_or(Value::Null)),
        output,
        allow: None,
    }
}

/// Map `updatedInput` back onto Zenith's native tool argument names cleanly.
pub fn reverse_input(name: &str, args: &Value, input: &Value, root: Option<&Path>) -> Value {
    let mut next = args.as_object().cloned().unwrap_or_default();
    let Some(inp) = input.as_object() else {
        return Value::Object(next);
    };
    let rel_or_keep = |raw: &str| -> String {
        let p = PathBuf::from(raw);
        if let Some(r) = root
            && p.is_absolute()
            && let Ok(rel) = p.strip_prefix(r)
        {
            let clean = rel
                .components()
                .filter(|c| !matches!(c, Component::CurDir))
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");
            if !clean.is_empty() && !clean.starts_with("..") {
                return clean;
            }
        }
        raw.to_string()
    };

    let map: &[(&str, &str, &str)] = match name {
        "write" => &[("file_path", "path", "str"), ("content", "content", "str")],
        "edit" => &[
            ("file_path", "path", "str"),
            ("old_string", "old_string", "str"),
            ("new_string", "new_string", "str"),
            ("replace_all", "replace_all", "bool"),
        ],
        "apply_patch" => &[("patch", "patch", "str")],
        "read" => &[
            ("file_path", "path", "str"),
            ("offset", "offset", "num"),
            ("limit", "limit", "num"),
        ],
        "shell" => &[
            ("command", "command", "str"),
            ("description", "description", "str"),
            ("timeout", "timeout_ms", "num"),
            ("run_in_background", "background", "bool"),
        ],
        "grep" => &[
            ("pattern", "pattern", "str"),
            ("path", "path", "str"),
            ("glob", "include", "str"),
        ],
        "glob" => &[("pattern", "pattern", "str"), ("path", "path", "str")],
        "list" => &[("path", "path", "str")],
        _ => {
            if name.starts_with("mcp_")
                && !name.ends_with("_tools")
                && !name.ends_with("_resources")
            {
                next.insert("arguments".to_string(), input.clone());
            }
            return Value::Object(next);
        }
    };

    for &(from, to, kind) in map {
        let Some(v) = inp.get(from) else {
            continue;
        };
        let valid = match kind {
            "str" => v.as_str().map(|s| {
                if to == "path" {
                    Value::String(rel_or_keep(s))
                } else {
                    Value::String(s.to_string())
                }
            }),
            "bool" => v.as_bool().map(Value::Bool),
            "num" => v.as_f64().filter(|n| n.is_finite()).map(|_| v.clone()),
            _ => None,
        };
        if let Some(val) = valid {
            next.insert(to.to_string(), val);
        }
    }
    Value::Object(next)
}

/// Format Claude Code JSONL hook transcript lines from `{ role, text }` messages.
pub fn transcript_jsonl(list: &[Value], timestamp: &str) -> String {
    let start = list.len().saturating_sub(200);
    let mut out = String::new();
    for m in &list[start..] {
        let role = if m.get("role").and_then(Value::as_str) == Some("assistant") {
            "assistant"
        } else {
            "user"
        };
        let raw_text = m.get("text").and_then(Value::as_str).unwrap_or("");
        let text: String = raw_text.chars().take(20000).collect();
        let line = json!({
            "type": role,
            "message": {
                "role": role,
                "content": [{ "type": "text", "text": text }],
            },
            "timestamp": timestamp,
        });
        out.push_str(&line.to_string());
        out.push('\n');
    }
    out
}

/// Normalize a `PostToolUse` tool response object (`{ output, success }` or spread fields).
pub fn tool_response_value(result: &Value) -> Value {
    if let Some(s) = result.as_str() {
        let clipped: String = s.chars().take(20000).collect();
        return json!({ "output": clipped, "success": true });
    }
    let mut obj = result.as_object().cloned().unwrap_or_default();
    obj.insert("success".to_string(), json!(true));
    Value::Object(obj)
}

/// Check whether a tool name is an MCP tool invocation (not `*_tools` or `*_resources`).
pub fn is_mcp_call(name: &str) -> bool {
    name.starts_with("mcp_")
        && name.len() > "mcp_".len()
        && !name.ends_with("_tools")
        && !name.ends_with("_resources")
}

/// Clamp `updatedMCPToolOutput` to string/plain-object limits (100 KB).
pub fn clamp_mcp_output(output: &Value) -> Value {
    if let Some(s) = output.as_str() {
        return Value::String(s.chars().take(100_000).collect());
    }
    if output.is_object() {
        return output.clone();
    }
    Value::String(output.to_string().chars().take(100_000).collect())
}

/// Build the prompt string for an LLM/agent hook (`hooks.cjs` `evaluate`).
#[must_use]
pub fn build_eval_prompt(prompt: &str, payload: &Value) -> String {
    let ev = payload.to_string();
    if prompt.contains("$ARGUMENTS") {
        prompt.replace("$ARGUMENTS", &ev)
    } else {
        format!("{prompt}\n\n{ev}")
    }
}

/// Build the runlog entry for a completed hook invocation (`hooks.cjs` `note`).
#[must_use]
pub fn build_hook_log(p: &Value) -> Value {
    let squash_160 = |s: &str| -> String {
        s.split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(160)
            .collect()
    };
    let mut obj = json!({
        "event": p.get("event").cloned().unwrap_or(Value::Null),
        "plugin": p.get("plugin").cloned().unwrap_or(Value::Null),
        "tool": p.get("tool").cloned().unwrap_or(Value::Null),
        "ms": p.get("ms").cloned().unwrap_or(Value::Null),
        "code": p.get("code").cloned().unwrap_or(Value::Null),
    });
    if p.get("timedOut").and_then(Value::as_bool) == Some(true) {
        obj["timedOut"] = json!(true);
    }
    if let Some(b) = p.get("block").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        obj["blocked"] = json!(squash_160(b));
    }
    if let Some(e) = p.get("error").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        obj["error"] = json!(squash_160(e));
    }
    obj
}

#[cfg(test)]
mod hooks_extra_tests {
    use super::*;

    #[test]
    fn eval_prompt_substitutes_arguments_or_appends() {
        let p = json!({ "a": 1 });
        assert_eq!(build_eval_prompt("Check: $ARGUMENTS!", &p), "Check: {\"a\":1}!");
        assert_eq!(build_eval_prompt("Check", &p), "Check\n\n{\"a\":1}");
    }
}
