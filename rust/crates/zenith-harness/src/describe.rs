//! Single-line human-readable action summaries for every tool call matching `app/harness/index.cjs`.

use crate::prompts::squash_ws;
use serde_json::Value;
use zenith_studios::codesign::{describe as describe_codesign, is_looking as is_looking_codesign};
use zenith_studios::preview::{describe_design_tool, is_looking_design_tool};

fn rel(v: &Value) -> String {
    let raw = v.as_str().unwrap_or("");
    let cut = raw
        .split(['\r', '\n', '"', '<', '>'])
        .next()
        .unwrap_or("")
        .replace('\\', "/");
    let stripped = cut.strip_prefix("./").unwrap_or(&cut);
    if stripped.is_empty() {
        ".".to_string()
    } else {
        stripped.to_string()
    }
}

fn cut(s: &str, n: usize) -> String {
    let flat = squash_ws(s, n + 1);
    if flat.chars().count() > n {
        format!(
            "{}…",
            flat.chars().take(n.saturating_sub(1)).collect::<String>()
        )
    } else {
        flat
    }
}

fn s_arg<'a>(args: &'a Value, key: &str) -> &'a str {
    args.get(key).and_then(Value::as_str).unwrap_or("")
}

/// Whether `name` + `args` is a read-only inspection operation.
pub fn is_looking(studio: &str, name: &str, args: &Value) -> bool {
    if name == "smart_call" {
        return true;
    }
    if studio == "design" {
        return is_looking_codesign(name, args) || is_looking_design_tool(name, args);
    }
    if studio == "trader" {
        return zenith_studios::trader::is_looking(name, args);
    }
    if studio == "skillcreator" {
        return zenith_studios::skillcreator::is_looking(name, args);
    }
    if studio == "content" {
        return zenith_studios::content::is_looking(name, args);
    }
    false
}

/// Describe a tool call cleanly (returns `None` when intentionally suppressed like `todo_write`).
#[allow(clippy::too_many_lines)]
pub fn describe(studio: &str, name: &str, args: &Value) -> Option<String> {
    if studio == "design" {
        if let Some(d) = describe_codesign(name, args) {
            return Some(d);
        }
        if let Some(d) = describe_design_tool(name, args) {
            return Some(d);
        }
        if name == "design_save" {
            return Some(format!(
                "Saved custom design {}",
                cut(s_arg(args, "name"), 36)
            ));
        }
    }
    if studio == "trader" {
        return zenith_studios::trader::describe(name, args);
    }
    if studio == "skillcreator" {
        if let Some(d) = zenith_studios::skillcreator::describe(name, args) {
            return Some(d);
        }
    }
    if studio == "content" {
        return zenith_studios::content::describe(name, args);
    }
    base_describe(name, args)
}

#[allow(clippy::too_many_lines)]
pub fn base_describe(name: &str, args: &Value) -> Option<String> {
    match name {
        "read" => Some(format!("Read {}", rel(&args["path"]))),
        "write" => {
            if s_arg(args, "path").trim().is_empty() {
                None
            } else {
                Some(format!("Wrote {}", rel(&args["path"])))
            }
        }
        "edit" => Some(format!("Edited {}", rel(&args["path"]))),
        "apply_patch" => {
            let p = s_arg(args, "patch");
            if p.trim().is_empty() {
                return None;
            }
            let count = p
                .lines()
                .filter(|l| {
                    l.starts_with("*** Add File: ")
                        || l.starts_with("*** Update File: ")
                        || l.starts_with("*** Delete File: ")
                })
                .count();
            let suffix = match count {
                0 => "some files".to_string(),
                1 => "1 file".to_string(),
                n => format!("{n} files"),
            };
            Some(format!("Patched {suffix}"))
        }
        "list" => {
            let p = if args.get("path").is_some_and(Value::is_string) {
                rel(&args["path"])
            } else {
                ".".to_string()
            };
            Some(format!("Listed {p}"))
        }
        "glob" => Some(format!(
            "Searched files {}",
            cut(s_arg(args, "pattern"), 40)
        )),
        "grep" => Some(format!("Searched for {}", cut(s_arg(args, "pattern"), 40))),
        "shell" => {
            let txt = if s_arg(args, "description").is_empty() {
                s_arg(args, "command")
            } else {
                s_arg(args, "description")
            };
            Some(cut(txt, 70))
        }
        "job_output" => Some(format!("Checked job {}", cut(s_arg(args, "id"), 12))),
        "job_input" => Some(format!("Sent input to job {}", cut(s_arg(args, "id"), 12))),
        "job_kill" => Some(format!("Stopped job {}", cut(s_arg(args, "id"), 12))),
        "page_check" => {
            if !s_arg(args, "html").is_empty() && s_arg(args, "path").is_empty() {
                Some("Tried a page".to_string())
            } else {
                let p = s_arg(args, "path").split(['?', '#']).next().unwrap_or("");
                Some(format!("Checked {}", rel(&Value::String(p.to_string()))))
            }
        }
        "page_audit" => {
            let p = s_arg(args, "path").split(['?', '#']).next().unwrap_or("");
            Some(format!("Audited {}", rel(&Value::String(p.to_string()))))
        }
        "view_image" => {
            if let Some(arr) = args.get("paths").and_then(Value::as_array) {
                if arr.len() > 1 {
                    Some(format!("Looked at {} pictures", arr.len()))
                } else if let Some(first) = arr.first() {
                    Some(format!("Looked at {}", rel(first)))
                } else {
                    Some(format!("Looked at {}", rel(&args["path"])))
                }
            } else {
                Some(format!("Looked at {}", rel(&args["path"])))
            }
        }
        "web_search" => Some(format!(
            "Searched the web for {}",
            cut(s_arg(args, "query"), 50)
        )),
        "image_search" => Some(format!(
            "Looked for pictures of {}",
            cut(s_arg(args, "query"), 50)
        )),
        "web_fetch" => {
            let save_as = s_arg(args, "save_as");
            if save_as.is_empty() {
                let url = s_arg(args, "url");
                let cleaned = url
                    .strip_prefix("https://")
                    .or_else(|| url.strip_prefix("http://"))
                    .unwrap_or(url);
                let no_www = cleaned.strip_prefix("www.").unwrap_or(cleaned);
                Some(format!("Read {}", cut(no_www, 60)))
            } else {
                Some(format!(
                    "Saved {}",
                    rel(&Value::String(save_as.to_string()))
                ))
            }
        }
        "browser_open" => {
            let p = s_arg(args, "path");
            let u = s_arg(args, "url");
            let target = if p.is_empty() {
                let c = u
                    .strip_prefix("https://")
                    .or_else(|| u.strip_prefix("http://"))
                    .unwrap_or(u);
                c.strip_prefix("www.").unwrap_or(c)
            } else {
                p
            };
            Some(format!("Opened browser · {}", cut(target, 50)))
        }
        "browser_snapshot" => Some("Inspected browser page".to_string()),
        "browser_click" => {
            let detail = if let Some(idx) = args.get("index").filter(|v| !v.is_null()) {
                format!("[{idx}]")
            } else {
                let sel = s_arg(args, "selector");
                cut(if sel.is_empty() { "in browser" } else { sel }, 36)
            };
            Some(format!("Clicked {detail}"))
        }
        "browser_type" => {
            let suffix = args
                .get("index")
                .filter(|v| !v.is_null())
                .map_or_else(String::new, |idx| format!(" [{idx}]"));
            Some(format!("Typed in browser{suffix}"))
        }
        "browser_key" => Some(format!(
            "Pressed {} in browser",
            cut(s_arg(args, "key"), 24)
        )),
        "browser_scroll" => {
            let dir = s_arg(args, "direction");
            Some(format!(
                "Scrolled browser {}",
                if dir.is_empty() { "down" } else { dir }
            ))
        }
        "browser_select" => Some("Selected option in browser".to_string()),
        "browser_eval" => Some("Evaluated JS in browser".to_string()),
        "browser_screenshot" => Some("Captured browser view".to_string()),
        "browser_tabs" => {
            let act = s_arg(args, "action");
            Some(format!(
                "Browser tabs · {}",
                if act.is_empty() { "list" } else { act }
            ))
        }
        "browser_close" => {
            if args.get("tab").is_some_and(|v| !v.is_null() && v != "") {
                Some("Closed browser tab".to_string())
            } else {
                Some("Closed browser".to_string())
            }
        }
        "decision_ask" => {
            let count = args
                .get("questions")
                .and_then(Value::as_array)
                .map_or(1, Vec::len);
            let plur = if count == 1 { "" } else { "s" };
            Some(format!("Decided {count} question{plur}"))
        }
        "design_get" => {
            let sec = s_arg(args, "section");
            let tail = if sec.is_empty() {
                String::new()
            } else {
                format!(" › {}", cut(sec, 24))
            };
            Some(format!(
                "Read the design {}{tail}",
                cut(s_arg(args, "name"), 40)
            ))
        }
        "design_use" => Some(format!(
            "Copied the design {} into the workspace",
            cut(s_arg(args, "name"), 40)
        )),
        "design_save" => Some(format!(
            "Saved custom design {}",
            cut(s_arg(args, "name"), 36)
        )),
        "get_skill" | "skill_get" => {
            let id = s_arg(args, "id");
            let query = s_arg(args, "query");
            if !id.is_empty() {
                Some(format!("Read skill {}", cut(id, 40)))
            } else if !query.is_empty() {
                Some(format!("Searched skills · {}", cut(query, 44)))
            } else {
                Some("Listed skills".to_string())
            }
        }
        "skill_save" => Some(format!("Saved the skill {}", cut(s_arg(args, "id"), 40))),
        "manager_list" => Some("Checked available managers".to_string()),
        "manager_get" => Some(format!("Inspected manager {}", cut(s_arg(args, "id"), 40))),
        "manager_save" => {
            let lbl = if s_arg(args, "title").is_empty() {
                s_arg(args, "id")
            } else {
                s_arg(args, "title")
            };
            Some(format!("Saved manager {}", cut(lbl, 40)))
        }
        "manager_node" => {
            let act = s_arg(args, "action");
            Some(format!(
                "Updated {} node graph ({})",
                cut(s_arg(args, "id"), 24),
                if act.is_empty() { "edit" } else { act }
            ))
        }
        "manager_section" => {
            let act = s_arg(args, "action");
            Some(format!(
                "Organized managers ({})",
                if act.is_empty() { "section" } else { act }
            ))
        }
        "manager_delete" => Some(format!("Removed manager {}", cut(s_arg(args, "id"), 40))),
        "manager_open" => {
            let id = s_arg(args, "id");
            if id.is_empty() {
                Some("Opened Managers".to_string())
            } else {
                Some(format!("Opened manager {}", cut(id, 40)))
            }
        }
        "brain_search" => Some(format!(
            "Searched the brain for {}",
            cut(s_arg(args, "query"), 45)
        )),
        "brain_read" => {
            let br = s_arg(args, "brain");
            let prefix = if br.is_empty() {
                "brain › ".to_string()
            } else {
                format!("{} › ", cut(br, 24))
            };
            Some(format!("Read {prefix}{}", rel(&args["path"])))
        }
        "brain_write" => {
            let br = s_arg(args, "brain");
            let prefix = if br.is_empty() {
                "brain › ".to_string()
            } else {
                format!("{} › ", cut(br, 24))
            };
            Some(format!("Wrote {prefix}{}", rel(&args["path"])))
        }
        "brain_new" => Some(format!("Made the brain {}", cut(s_arg(args, "name"), 40))),
        "brain_group" => {
            let folder = cut(s_arg(args, "folder"), 30);
            if args.get("remove").and_then(Value::as_bool) == Some(true) {
                Some(format!("Took off the group {folder}"))
            } else {
                Some(format!(
                    "Coloured {folder} {}",
                    cut(s_arg(args, "color"), 12)
                ))
            }
        }
        "brain_list" => Some("Browsed the brain".to_string()),
        "brain_tasks" => {
            let f = s_arg(args, "file");
            if f.is_empty() {
                Some("Read the task list".to_string())
            } else {
                Some(format!("Read the task list {}", cut(f, 30)))
            }
        }
        "brain_task_plan" => Some(format!(
            "Made the task list {}",
            cut(s_arg(args, "name"), 40)
        )),
        "brain_task" => {
            let ids = match args.get("ids") {
                Some(Value::Array(arr)) => arr
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .take(4)
                    .collect::<Vec<_>>()
                    .join(", "),
                Some(Value::String(st)) => st
                    .split(|c: char| c == ',' || c.is_whitespace())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .take(4)
                    .collect::<Vec<_>>()
                    .join(", "),
                _ => String::new(),
            };
            let n = if let Some(arr) = args.get("items").and_then(Value::as_array) {
                arr.len()
            } else {
                usize::from(!s_arg(args, "text").is_empty())
            };
            Some(match s_arg(args, "action") {
                "claim" => format!("Took {}", if ids.is_empty() { "a task" } else { &ids }),
                "done" => format!("Ticked {}", if ids.is_empty() { "a task" } else { &ids }),
                "block" => format!("Blocked {}", if ids.is_empty() { "a task" } else { &ids }),
                "add" => {
                    let plural = if n == 1 || n == 0 { "" } else { "s" };
                    let count_str = if n == 0 {
                        "a".to_string()
                    } else {
                        n.to_string()
                    };
                    format!("Added {count_str} task{plural}")
                }
                "assign" => format!(
                    "Gave {} to {}",
                    if ids.is_empty() { "tasks" } else { &ids },
                    cut(s_arg(args, "owner"), 20)
                ),
                "reopen" => format!("Reopened {}", if ids.is_empty() { "a task" } else { &ids }),
                "drop" => format!("Dropped {}", if ids.is_empty() { "a task" } else { &ids }),
                _ => "Worked the task list".to_string(),
            })
        }
        "todo_write" => None,
        "present" => {
            let n = args
                .get("files")
                .and_then(Value::as_array)
                .map_or(1, Vec::len);
            let word = if n == 1 { "file" } else { "files" };
            Some(format!("Handed over {n} {word}"))
        }
        "goal_update" => Some(if s_arg(args, "status") == "complete" {
            "Goal complete".to_string()
        } else {
            "Goal blocked".to_string()
        }),
        "goal_set" => Some(format!("Goal · {}", cut(s_arg(args, "goal"), 110))),
        "ask_user" => {
            let q = args
                .get("questions")
                .and_then(Value::as_array)
                .and_then(|a| a.first())
                .and_then(|q| q.get("question"))
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| s_arg(args, "question"));
            if q.is_empty() {
                Some("Asked the user".to_string())
            } else {
                Some(format!("Asking: {}", cut(q, 50)))
            }
        }
        "request_workspace" => {
            let reason = s_arg(args, "reason");
            if reason.is_empty() {
                Some("Asking for a workspace folder".to_string())
            } else {
                Some(format!("Workspace needed · {}", cut(reason, 48)))
            }
        }
        "team_start" => Some("Started team".to_string()),
        "team_portions" => Some("Started portion workers".to_string()),
        "subagent_spawn" => Some(format!("Spawned {}", cut(s_arg(args, "name"), 36))),
        "subagent_fork" => Some(format!("Forked {}", cut(s_arg(args, "name"), 36))),
        "subagent_message" => Some(format!("Messaged {}", cut(s_arg(args, "agent"), 28))),
        "subagent_status" => Some("Checked agent status".to_string()),
        "subagent_wait" => Some("Waited for agents".to_string()),
        "subagent_result" => Some(format!("Read result of {}", cut(s_arg(args, "agent"), 28))),
        "subagent_stop" => Some(format!("Stopped {}", cut(s_arg(args, "agent"), 28))),
        "blueprint_write" => Some("Updated blueprint".to_string()),
        "board_post" => Some("Posted to board".to_string()),
        "board_read" => Some("Read board".to_string()),
        "team_message" => Some(format!("Messaged {}", cut(s_arg(args, "to"), 28))),
        "team_wait" => Some(format!("Waited for {}", cut(s_arg(args, "for"), 28))),
        "brain_talk" => Some(format!("Brain talk · {}", cut(s_arg(args, "topic"), 32))),
        "brain_talks" => Some("Read brain talks".to_string()),
        "plugin_list" => Some("Listed plugins".to_string()),
        "plugin_read" => Some(format!("Read plugin {}", cut(s_arg(args, "id"), 30))),
        "plugin_write" => Some(format!("Updated plugin {}", cut(s_arg(args, "id"), 30))),
        "plugin_reload" => Some(format!("Reloaded plugin {}", cut(s_arg(args, "id"), 30))),
        "connect_mcp" => Some("Connected MCP server".to_string()),
        "smart_call" => {
            let need = s_arg(args, "need").trim();
            let action = s_arg(args, "action").trim();
            let intent = s_arg(args, "intent").trim();
            let q = if !need.is_empty() { need } else { intent };
            let q_low = q.to_ascii_lowercase();
            if action == "list"
                || (q_low == "list" || q_low.starts_with("list "))
                || (q.is_empty() && action != "unlock" && args.get("unlock_tools").is_none())
            {
                Some("Listed capabilities".to_string())
            } else if action == "unlock" {
                let list = args
                    .get("unlock_tools")
                    .and_then(Value::as_array)
                    .map(|a| {
                        a.iter()
                            .filter_map(Value::as_str)
                            .collect::<Vec<_>>()
                            .join(", ")
                    })
                    .unwrap_or_default();
                Some(if list.is_empty() {
                    "Unlocked capabilities".to_string()
                } else {
                    format!("Unlocked {}", cut(&list, 40))
                })
            } else if !q.is_empty() {
                Some(format!("smart_call · {}", cut(q, 42)))
            } else {
                Some("Routed capabilities via Jev".to_string())
            }
        }
        _ => Some(name.to_string()),
    }
}
