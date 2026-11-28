//! Harness execution helpers: environment banner, spill/middle-cut fitting,
//! `todo_write`, `present`, and `ask_user` schema normalization matching `app/harness/index.cjs`.

use serde_json::{Value, json};
use std::fmt::Write as _;
use std::fs;
use std::path::Path;

const MAX_RESULT: usize = 40000;
const KEEP_HEAD: usize = 30000;
const KEEP_TAIL: usize = 6000;

fn clip_chars(s: &str, max: usize) -> String {
    s.trim().chars().take(max).collect()
}

/// Build the environment lines injected into every agent prompt.
pub fn environment_text(
    platform: &str,
    release: &str,
    date: &str,
    root: Option<&str>,
    see_prompt: &str,
) -> String {
    environment_text_with_scratch(platform, release, date, root, see_prompt, false)
}

/// Build the environment lines, distinguishing a temporary per-chat scratch workspace from an open project.
pub fn environment_text_with_scratch(
    platform: &str,
    release: &str,
    date: &str,
    root: Option<&str>,
    see_prompt: &str,
    scratch: bool,
) -> String {
    let shell_name = if platform == "win32" { "PowerShell" } else { "bash" };
    let os_name = match platform {
        "win32" => "Windows",
        "darwin" => "macOS",
        _ => "Linux",
    };
    let workspace_line = match (root.filter(|s| !s.is_empty()), scratch) {
        (Some(r), true) => format!(
            "No project folder is open; you have a temporary chat workspace at {r} for standalone tasks (PDFs, Word, PowerPoint, Excel, scripts, charts, etc.). Every file tool and shell command works inside it with relative paths \u{2014} create deliverables there and hand them to the user with the present tool so they can open or download them directly from chat. If the task genuinely needs a real project folder (e.g., editing an existing codebase or building a multi-file project the user wants saved as a project), call request_workspace so the user can create or choose one right in chat."
        ),
        (Some(r), false) => format!(
            "Workspace: {r} \u{2014} every file tool and shell command works inside it; use relative paths."
        ),
        (None, _) => "No workspace folder is open, so relative workspace paths and project shell work need a folder (ask the user to choose one with New Folder if needed); read and view_image still work on attached files and explicit absolute paths.".to_string(),
    };
    let os_part = if release.is_empty() {
        os_name.to_string()
    } else {
        format!("{os_name} ({release})")
    };
    let date_part = if date.is_empty() {
        String::new()
    } else {
        format!(", date {date}")
    };
    let mut out = format!("Environment: {os_part}, shell {shell_name}{date_part}.\n{workspace_line}");
    if !see_prompt.is_empty() {
        out.push('\n');
        out.push_str(see_prompt);
    }
    out
}

/// Fit an oversized tool output string within `MAX_RESULT` UTF-16 code units, spilling full text to `spill_file`.
pub fn fit_result(text: &str, spill_file: &Path) -> String {
    let utf16: Vec<u16> = text.encode_utf16().collect();
    let total = utf16.len();
    if total <= MAX_RESULT {
        return text.to_string();
    }
    let head_len = if (0xd800..=0xdbff).contains(&utf16[KEEP_HEAD - 1]) {
        KEEP_HEAD - 1
    } else {
        KEEP_HEAD
    };
    let t_raw = total - KEEP_TAIL;
    let t_start = if (0xdc00..=0xdfff).contains(&utf16[t_raw]) {
        t_raw + 1
    } else {
        t_raw
    };
    let head = String::from_utf16_lossy(&utf16[..head_len]);
    let tail = String::from_utf16_lossy(&utf16[t_start..]);
    let cut_len = total - head_len - (total - t_start);
    let note = match spill_file.parent().and_then(|p| fs::create_dir_all(p).ok()).and_then(|()| fs::write(spill_file, text.as_bytes()).ok()) {
        Some(()) => format!(
            "\n\n[... middle cut: {cut_len} of {total} characters; the full result is in {} (use read with offset)]\n\n",
            spill_file.display()
        ),
        None => "\n\n[... middle cut ...]\n\n".to_string(),
    };
    format!("{head}{note}{tail}")
}

/// Normalize `todo_write` list (<= 50 items, trimmed `<= 200` chars, valid statuses) + summary message.
pub fn normalize_todos(args: &Value) -> Value {
    let list: Vec<Value> = args
        .get("todos")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|t| {
            let content = t.get("content").and_then(Value::as_str)?.trim();
            if content.is_empty() {
                return None;
            }
            let status = t
                .get("status")
                .and_then(Value::as_str)
                .filter(|s| matches!(*s, "pending" | "in_progress" | "completed"))
                .unwrap_or("pending");
            Some(json!({
                "content": clip_chars(content, 200),
                "status": status,
            }))
        })
        .take(50)
        .collect();
    let done = list
        .iter()
        .filter(|t| t.get("status").and_then(Value::as_str) == Some("completed"))
        .count();
    let reply = format!("Todo list saved ({done}/{} done).", list.len());
    json!({ "todos": list, "reply": reply })
}

/// Validate workspace deliverable files for `present`.
pub fn prepare_present(root: Option<&str>, args: &Value) -> Value {
    let asked: Vec<&Value> = args
        .get("files")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .take(6)
        .collect();
    if asked.is_empty() {
        return json!({
            "error": "present needs at least one file. Write the file first, then hand it over."
        });
    }
    let Some(root_str) = root.filter(|s| !s.trim().is_empty()) else {
        return json!({
            "error": "No workspace folder is open, so there is nothing to hand over."
        });
    };
    let root_path = Path::new(root_str);
    let real_root = fs::canonicalize(root_path).unwrap_or_else(|_| root_path.to_path_buf());
    let mut shown = Vec::new();
    let mut missing = Vec::new();
    for item in asked {
        let p = item.get("path").and_then(Value::as_str).unwrap_or("").trim();
        if p.is_empty() {
            continue;
        }
        let abs = root_path.join(p);
        let real = fs::canonicalize(&abs).ok();
        let meta = real.as_ref().and_then(|r| {
            if r.starts_with(&real_root) {
                fs::metadata(r).ok()
            } else {
                None
            }
        });
        let Some((real_path, info)) = real.zip(meta).filter(|(_, m)| m.is_file()) else {
            missing.push(p.to_string());
            continue;
        };
        let name = real_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();
        let desc = clip_chars(
            item.get("description").and_then(Value::as_str).unwrap_or(""),
            160,
        );
        shown.push(json!({
            "path": abs.to_string_lossy(),
            "name": name,
            "size": info.len(),
            "description": desc,
        }));
    }
    let names: Vec<&str> = shown
        .iter()
        .filter_map(|f| f.get("name").and_then(Value::as_str))
        .collect();
    let mut reply = if names.is_empty() {
        "Nothing was shown.".to_string()
    } else {
        format!("The user can open: {}.", names.join(", "))
    };
    if !missing.is_empty() {
        let _ = write!(
            reply,
            " Not handed over because they are not files in the workspace: {}.",
            missing.join(", ")
        );
    }
    json!({ "shown": shown, "reply": reply })
}

/// Normalize flexible `ask_user` question/option inputs (`1..=4` questions, `<= 6` options each).
pub fn parse_ask_user(args: &Value) -> Value {
    let mut q_input = args.get("questions").cloned().unwrap_or(Value::Null);
    if let Some(s) = q_input.as_str() {
        q_input = serde_json::from_str::<Value>(s).unwrap_or_else(|_| {
            json!([{ "question": s, "options": args.get("options").cloned().unwrap_or(Value::Null) }])
        });
    }
    let raw_qs: Vec<Value> = if let Some(arr) = q_input.as_array() {
        arr.clone()
    } else if q_input.is_object() {
        vec![q_input]
    } else if let Some(qstr) = args.get("question").and_then(Value::as_str) {
        vec![json!({
            "question": qstr,
            "options": args.get("options").cloned().unwrap_or(Value::Null),
            "multi": args.get("multi").cloned().unwrap_or(Value::Null),
            "allow_custom": args.get("allow_custom").cloned().unwrap_or(Value::Null),
        })]
    } else {
        Vec::new()
    };
    let questions: Vec<Value> = raw_qs
        .into_iter()
        .take(4)
        .enumerate()
        .filter_map(|(idx, q)| normalize_single_question(idx, q))
        .collect();
    if questions.is_empty() {
        return json!({ "error": "ask_user needs 1-4 questions." });
    }
    let title = args
        .get("title")
        .and_then(Value::as_str)
        .map_or_else(String::new, |s| clip_chars(s, 64));
    json!({ "title": title, "questions": questions })
}

fn normalize_single_question(idx: usize, raw: Value) -> Option<Value> {
    let q = match raw {
        Value::String(s) if !s.trim().is_empty() => json!({ "question": s }),
        Value::Object(_) => raw,
        _ => return None,
    };
    let q_text = q.get("question").and_then(Value::as_str)?.trim();
    if q_text.is_empty() {
        return None;
    }
    let raw_opts: Vec<Value> = match q.get("options") {
        Some(Value::Array(arr)) => arr.clone(),
        Some(Value::String(s)) => s
            .split(['\n', ',', '|'])
            .map(str::trim)
            .filter(|x| !x.is_empty())
            .map(|x| Value::String(x.to_string()))
            .collect(),
        _ => Vec::new(),
    };
    let mut opts: Vec<Value> = raw_opts
        .into_iter()
        .take(6)
        .filter_map(|o| {
            if let Some(s) = o.as_str() {
                let t = s.trim();
                return (!t.is_empty()).then(|| json!({ "label": clip_chars(t, 80), "description": "" }));
            }
            let obj = o.as_object()?;
            let lbl_val = ["label", "name", "text", "value", "title"]
                .iter()
                .find_map(|k| obj.get(*k))
                .filter(|v| !v.is_null())?;
            let lbl_owned = match lbl_val {
                Value::String(s) => s.clone(),
                other => other.to_string(),
            };
            let lbl = lbl_owned.trim();
            if lbl.is_empty() {
                return None;
            }
            let desc_val = obj.get("description").or_else(|| obj.get("desc"));
            let desc = match desc_val {
                Some(Value::String(s)) => clip_chars(s, 140),
                Some(other) if !other.is_null() => clip_chars(&other.to_string(), 140),
                _ => String::new(),
            };
            Some(json!({ "label": clip_chars(lbl, 80), "description": desc }))
        })
        .collect();
    if opts.is_empty() {
        opts = vec![
            json!({ "label": "Yes", "description": "" }),
            json!({ "label": "No", "description": "" }),
        ];
    }
    let id = q
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map_or_else(|| format!("q{}", idx + 1), |s| clip_chars(s, 40));
    Some(json!({
        "id": id,
        "question": clip_chars(q_text, 240),
        "options": opts,
        "multi": q.get("multi").and_then(Value::as_bool) == Some(true),
        "allowCustom": q.get("allow_custom").and_then(Value::as_bool) != Some(false),
    }))
}

/// Evaluate a `goal_update` tool call (`harness/index.cjs`).
#[must_use]
pub fn eval_goal_update(agent: &str, args: &Value) -> Value {
    if agent != "main" {
        return json!({ "error": "Only the main agent reports on the goal." });
    }
    let status = if args.get("status").and_then(Value::as_str) == Some("blocked") {
        "blocked"
    } else {
        "complete"
    };
    let summary = clip_chars(
        args.get("summary").and_then(Value::as_str).unwrap_or(""),
        600,
    );
    let reply = if status == "blocked" {
        "Goal marked blocked."
    } else {
        "Goal marked complete."
    };
    json!({ "status": status, "summary": summary, "reply": reply })
}

/// Return `[GET_SKILL, SKILL_SAVE]` tool schemas (`app/harness/skill-tools.cjs`).
#[must_use]
pub fn skill_tool_defs() -> Value {
    let get = json!({
        "name": "get_skill",
        "description": "Smart-search Zenith's skill library by natural-language task/domain/symptom (`query`), filter by `tags`, read a specific skill in full (`id`), or list all skills (no arguments). Proactively call this BEFORE starting domain, workflow, debugging, planning, design, memory, usage, or verification tasks instead of guessing or re-deriving procedures from scratch.",
        "parameters": {
            "type": "object",
            "properties": {
                "query": { "type": "string", "description": "Natural-language task, domain, symptom, or keywords (e.g. \"debug flaky test\", \"faux product ui demo\", \"context budget\", \"token cost tracking\"). Ranked across names, descriptions, tags, triggers, and content with typo/synonym matching." },
                "id": { "type": "string", "description": "Exact skill id to read in full (e.g. \"systematic-debugging\")." },
                "tags": { "type": "array", "items": { "type": "string" }, "description": "Optional tag filter(s), e.g. [\"debugging\", \"testing\"]." },
                "limit": { "type": "integer", "minimum": 1, "maximum": 15, "description": "Maximum ranked matches to return (default 6)." },
                "full": { "type": "boolean", "description": "When searching by query, include the top matching skill's full body inline (auto-enabled on exact/unambiguous matches)." }
            },
            "required": [],
            "additionalProperties": false
        }
    });
    let save = json!({
        "name": "skill_save",
        "description": "Save a custom skill for all agents (only when user asks or in Skillcreator; see skill-creator). Keep body short since every using agent loads it. Needs replace: true to overwrite.",
        "parameters": {
            "type": "object",
            "properties": {
                "id": { "type": "string", "description": "Lowercase kebab-case (<=40 chars), e.g. \"release-notes\"." },
                "title": { "type": "string", "description": "Short title (<=60 chars)." },
                "use": { "type": "string", "description": "One sentence (<=220 chars) opening with \"Use when...\": trigger and scope (used to select skills)." },
                "body": { "type": "string", "description": "Short imperative rules, numbers, checks, traps (15-45 lines, <4000 chars; max 8000)." },
                "tags": { "type": "array", "items": { "type": "string" }, "description": "Optional domain tags for smart search." },
                "triggers": { "type": "array", "items": { "type": "string" }, "description": "Optional realistic trigger phrases for smart search." },
                "sources": { "type": "string", "description": "Optional origin/licence." },
                "replace": { "type": "boolean", "description": "true to overwrite existing id (read first)." }
            },
            "required": ["id", "title", "use", "body"],
            "additionalProperties": false
        }
    });
    json!({ "defs": [get.clone(), save], "readDefs": [get] })
}

/// Format a `skill_save` success result into the agent-facing payload (`skill-tools.cjs`).
#[must_use]
pub fn format_skill_save(r: &Value) -> Value {
    let id = r.get("id").and_then(Value::as_str).unwrap_or("");
    let chars = r.get("chars").and_then(Value::as_u64).unwrap_or(0);
    let shadows = r.get("shadows").and_then(Value::as_bool) == Some(true);
    let mut note = String::new();
    if shadows {
        note.push_str("It takes the place of the built-in skill of that id for every agent; deleting the file brings the built-in one back. ");
    }
    let _ = write!(
        note,
        "It is in the library now: the lead sees it in its skill list, a manager gets it with skills: [\"{id}\"], any agent reads it with get_skill."
    );
    if chars > 4000 {
        note.push_str(" It is long: every agent that uses it pays for every line, so cut what would be done anyway.");
    }
    json!({
        "saved": true,
        "id": id,
        "replaced": r.get("replaced").cloned().unwrap_or(Value::Bool(false)),
        "chars": chars,
        "file": r.get("file").cloned().unwrap_or(Value::Null),
        "note": note,
    })
}

/// Format a `design_list` / `design_use` / `design_save` response (`design-tools.cjs`).
#[must_use]
pub fn format_design_tool_reply(kind: &str, data: &Value) -> Value {
    const TEMPLATE_NOTE: &str = "Build the deck from template.html: keep its fonts, :root colours, grid, slide classes, decorations and navigation script; replace every headline, paragraph, number, name, date and image placeholder with the real content; duplicate a slide to add one, drop slides from the end, update the page numbers. A layout it lacks is designed with the same fonts, colours, decoration and spacing, never taken from another template.";
    const SYSTEM_NOTE: &str = "Put the tokens in :root and take every colour, size, radius and shadow from them. Start from the Component CSS and markup, and follow the do and don't.";
    match kind {
        "list" => {
            let systems: Vec<Value> = data
                .get("systems")
                .and_then(Value::as_array)
                .map(|a| {
                    a.iter()
                        .map(|d| json!({ "name": d["name"], "family": d["family"], "description": d["description"], "use": d["use"] }))
                        .collect()
                })
                .unwrap_or_default();
            let templates: Vec<Value> = data
                .get("templates")
                .and_then(Value::as_array)
                .map(|a| {
                    a.iter()
                        .map(|d| json!({ "name": d["name"], "description": d["description"], "scheme": d["scheme"], "density": d["density"], "slides": d["slides"] }))
                        .collect()
                })
                .unwrap_or_default();
            let custom: Vec<Value> = data
                .get("custom")
                .and_then(Value::as_array)
                .map(|a| {
                    a.iter()
                        .map(|d| json!({ "name": d["name"], "style": d["style"], "description": d["description"] }))
                        .collect()
                })
                .unwrap_or_default();
            json!({ "systems": systems, "templates": templates, "custom": custom })
        }
        "use" => {
            let group = data.get("group").and_then(Value::as_str).unwrap_or("");
            let dir = data.get("dir").and_then(Value::as_str).unwrap_or("");
            let base = match group {
                "template" => TEMPLATE_NOTE,
                "system" => SYSTEM_NOTE,
                _ => "Follow the style guide in it.",
            };
            json!({
                "copied": true,
                "name": data["name"],
                "group": group,
                "dir": dir,
                "files": data["files"],
                "read": format!("{dir}/DESIGN.md"),
                "note": format!("{base} Tell the builders to read {dir}/DESIGN.md first."),
            })
        }
        "save" => {
            let name = data
                .get("design")
                .and_then(|d| d.get("name"))
                .and_then(Value::as_str)
                .unwrap_or("");
            json!({
                "saved": true,
                "name": name,
                "replaced": data.get("replaced").and_then(Value::as_bool) == Some(true),
                "note": format!("It is under Custom designs now; the user picks it with /design {name}. The preview is the sample page you wrote."),
            })
        }
        _ => Value::Null,
    }
}

#[cfg(test)]
mod runtime_extra_tests {
    use super::*;

    #[test]
    fn goal_update_only_allows_main() {
        let denied = eval_goal_update("worker-1", &json!({ "status": "complete" }));
        assert!(denied.get("error").is_some());
        let ok = eval_goal_update("main", &json!({ "status": "blocked", "summary": "need key" }));
        assert_eq!(ok["status"], "blocked");
        assert_eq!(ok["reply"], "Goal marked blocked.");
    }
}
