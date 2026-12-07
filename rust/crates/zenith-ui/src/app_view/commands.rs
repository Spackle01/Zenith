//! Slash command registry, token parsing, argument suggestions, highlighting, and command routing.

use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;

use crate::md::inline::esc_html;

#[derive(Clone, Copy, Debug)]
pub struct ChatCmdDef {
    pub key: &'static str,
    pub group: &'static str,
    pub name: &'static str,
    pub usage: &'static str,
    pub desc: &'static str,
    pub instant: bool,
    pub examples: &'static [&'static str],
}

pub const CHAT_COMMANDS: &[ChatCmdDef] = &[
    ChatCmdDef {
        key: "goal",
        group: "Agent",
        name: "/goal",
        usage: "/goal [rounds] <objective>",
        desc: "Work autonomously until done",
        instant: false,
        examples: &["/goal 25 ", "/goal stop"],
    },
    ChatCmdDef {
        key: "plan",
        group: "Agent",
        name: "/plan",
        usage: "/plan <task>",
        desc: "Explore read-only and draft a plan",
        instant: false,
        examples: &["/plan Architecture & module plan for "],
    },
    ChatCmdDef {
        key: "loop",
        group: "Agent",
        name: "/loop",
        usage: "/loop <interval> <prompt>",
        desc: "Repeat a prompt on an interval",
        instant: false,
        examples: &["/loop 10m check tests", "/loop status", "/loop stop"],
    },
    ChatCmdDef {
        key: "schedule",
        group: "Agent",
        name: "/schedule",
        usage: "/schedule [--changes] <when> <task>",
        desc: "Background scheduled automation",
        instant: false,
        examples: &[
            "/schedule every 2h check tests",
            "/schedule daily 09:00 ",
            "/schedule list",
        ],
    },
    ChatCmdDef {
        key: "review",
        group: "Code & Git",
        name: "/review",
        usage: "/review [target]",
        desc: "Audit git diff or files for bugs",
        instant: false,
        examples: &["/review uncommitted changes", "/review last commit"],
    },
    ChatCmdDef {
        key: "debug",
        group: "Code & Git",
        name: "/debug",
        usage: "/debug <issue>",
        desc: "Trace root cause, fix & verify",
        instant: false,
        examples: &["/debug failing tests", "/debug latest error"],
    },
    ChatCmdDef {
        key: "test",
        group: "Code & Git",
        name: "/test",
        usage: "/test [all|changed|smoke|filter]",
        desc: "Run tests & report results",
        instant: false,
        examples: &["/test all", "/test changed"],
    },
    ChatCmdDef {
        key: "explain",
        group: "Code & Git",
        name: "/explain",
        usage: "/explain [what]",
        desc: "Map app architecture cleanly",
        instant: false,
        examples: &["/explain architecture", "/explain recent changes"],
    },
    ChatCmdDef {
        key: "commit",
        group: "Code & Git",
        name: "/commit",
        usage: "/commit [message]",
        desc: "Stage & commit Git changes",
        instant: false,
        examples: &["/commit ", "/commit fix: "],
    },
    ChatCmdDef {
        key: "mode",
        group: "Controls",
        name: "/mode",
        usage: "/mode [team|agent|brain|turbo|ask]",
        desc: "Switch work, brain, or access mode",
        instant: false,
        examples: &["/mode team", "/mode agent", "/mode brain on", "/mode ask"],
    },
    ChatCmdDef {
        key: "stats",
        group: "Controls",
        name: "/stats",
        usage: "/stats [steps]",
        desc: "Token, cache & timing usage",
        instant: true,
        examples: &["/stats", "/stats steps"],
    },
    ChatCmdDef {
        key: "compact",
        group: "Controls",
        name: "/compact",
        usage: "/compact",
        desc: "Compress older chat history",
        instant: true,
        examples: &[],
    },
    ChatCmdDef {
        key: "copy",
        group: "Controls",
        name: "/copy",
        usage: "/copy",
        desc: "Copy chat as Markdown",
        instant: true,
        examples: &[],
    },
    ChatCmdDef {
        key: "export",
        group: "Controls",
        name: "/export",
        usage: "/export",
        desc: "Save chat as a .md file",
        instant: true,
        examples: &[],
    },
    ChatCmdDef {
        key: "new",
        group: "Controls",
        name: "/new",
        usage: "/new",
        desc: "Start a fresh conversation",
        instant: true,
        examples: &[],
    },
    ChatCmdDef {
        key: "stop",
        group: "Controls",
        name: "/stop",
        usage: "/stop",
        desc: "Stop the active run",
        instant: true,
        examples: &[],
    },
    ChatCmdDef {
        key: "design",
        group: "Customize",
        name: "/design",
        usage: "/design <name> [request]",
        desc: "Build with a Zenith design system",
        instant: false,
        examples: &[],
    },
    ChatCmdDef {
        key: "design-system",
        group: "Customize",
        name: "/design-system",
        usage: "/design-system [create|validate|extract <url>] <brief>",
        desc: "Architect or validate a 3-tier DESIGN.md system",
        instant: false,
        examples: &[
            "/design-system create ",
            "/design-system validate",
            "/design-system extract ",
        ],
    },
    ChatCmdDef {
        key: "component",
        group: "Customize",
        name: "/component",
        usage: "/component [build|use] <name/brief>",
        desc: "Build or reuse a UI component",
        instant: false,
        examples: &["/component build ", "/component use "],
    },
    ChatCmdDef {
        key: "brand",
        group: "Customize",
        name: "/brand",
        usage: "/brand <url or palette/brief>",
        desc: "Extract brand tokens & DESIGN.md kit",
        instant: false,
        examples: &[],
    },
    ChatCmdDef {
        key: "preview",
        group: "Customize",
        name: "/preview",
        usage: "/preview [file.html]",
        desc: "Open or refresh Preview Board artifact",
        instant: false,
        examples: &[],
    },
    ChatCmdDef {
        key: "remotion",
        group: "Customize",
        name: "/remotion",
        usage: "/remotion [init|validate|studio|render] <brief>",
        desc: "Create, audit, preview, or render a Remotion video",
        instant: false,
        examples: &["/remotion init ", "/remotion render", "/remotion validate"],
    },
    ChatCmdDef {
        key: "design-creator",
        group: "Customize",
        name: "/design-creator",
        usage: "/design-creator <idea>",
        desc: "Create a custom design system",
        instant: false,
        examples: &[],
    },
    ChatCmdDef {
        key: "plugin",
        group: "Customize",
        name: "/plugin",
        usage: "/plugin <id> [request]",
        desc: "Inspect or edit an installed plugin",
        instant: false,
        examples: &[],
    },
    ChatCmdDef {
        key: "skill-creator",
        group: "Customize",
        name: "/skill-creator",
        usage: "/skill-creator [idea]",
        desc: "Save a reusable agent skill",
        instant: false,
        examples: &[],
    },
    ChatCmdDef {
        key: "managers",
        group: "Customize",
        name: "/managers",
        usage: "/managers [request]",
        desc: "Open Managers studio or engineer a manager",
        instant: false,
        examples: &["/managers", "/managers create a "],
    },
    ChatCmdDef {
        key: "help",
        group: "Controls",
        name: "/help",
        usage: "/help [command]",
        desc: "Show commands & shortcuts",
        instant: true,
        examples: &["/help schedule", "/help mode"],
    },
];

pub const CHAT_CMD_NAMES: &[&str] = &[
    "design-creator",
    "design-system",
    "skill-creator",
    "component",
    "managers",
    "manager",
    "schedule",
    "compact",
    "preview",
    "remotion",
    "explain",
    "design",
    "review",
    "commit",
    "export",
    "plugin",
    "brand",
    "debug",
    "stats",
    "clear",
    "goal",
    "loop",
    "plan",
    "test",
    "mode",
    "copy",
    "help",
    "stop",
    "new",
];

fn bool_field(v: &Value, k: &str, def: bool) -> bool {
    v.get(k).and_then(Value::as_bool).unwrap_or(def)
}

fn str_field<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

/// Whether a slash command is allowed in the given studio & capability mask.
#[must_use]
pub fn is_command_allowed(key: &str, studio: &str, caps: &Value) -> bool {
    let k = key.trim().to_ascii_lowercase();
    let s = studio.trim().to_ascii_lowercase();
    let studio_id = if s.is_empty() { "base" } else { s.as_str() };

    // Universal chat & agent controls available in every studio
    if matches!(
        k.as_str(),
        "goal" | "plan" | "stats" | "compact" | "copy" | "export" | "new" | "clear" | "stop" | "help"
    ) {
        return true;
    }

    let managers = bool_field(caps, "managers", studio_id == "base");
    let design = bool_field(caps, "design", matches!(studio_id, "base" | "design"));

    match studio_id {
        "content" => false,
        "trader" => matches!(k.as_str(), "loop" | "schedule"),
        "skillcreator" => k == "skill-creator",
        "design" => match k.as_str() {
            "mode" => true,
            "design" | "design-system" | "component" | "brand" | "preview" | "remotion" | "design-creator" => design,
            _ => false,
        },
        "automation" => matches!(
            k.as_str(),
            "loop" | "schedule" | "review" | "debug" | "test" | "explain" | "commit" | "mode" | "plugin"
        ),
        _ => match k.as_str() {
            "loop" | "schedule" | "review" | "debug" | "test" | "explain" | "commit" | "mode" | "plugin"
            | "skill-creator" => true,
            "design" | "design-creator" => design,
            "managers" | "manager" => managers,
            _ => false,
        },
    }
}

pub fn available_commands(caps: &Value) -> Vec<Value> {
    let studio = str_field(caps, "studio");
    let subagents = bool_field(caps, "subagents", true);
    let brain = bool_field(caps, "brain", true);

    CHAT_COMMANDS
        .iter()
        .filter(|c| is_command_allowed(c.key, studio, caps))
        .map(|c| {
            if c.key == "mode" && (!subagents || !brain) {
                let mut parts: Vec<&str> = Vec::new();
                if subagents {
                    parts.extend_from_slice(&["team", "agent"]);
                }
                if brain {
                    parts.push("brain");
                }
                parts.extend_from_slice(&["turbo", "ask"]);
                json!({
                    "key": c.key,
                    "group": c.group,
                    "name": c.name,
                    "usage": format!("/mode [{}]", parts.join("|")),
                    "desc": "Switch tool access mode",
                    "instant": c.instant,
                    "examples": ["/mode turbo", "/mode ask"]
                })
            } else {
                json!({
                    "key": c.key,
                    "group": c.group,
                    "name": c.name,
                    "usage": c.usage,
                    "desc": c.desc,
                    "instant": c.instant,
                    "examples": c.examples
                })
            }
        })
        .collect()
}

fn is_boundary_after(s: &str) -> bool {
    s.chars()
        .next()
        .is_none_or(|ch| ch.is_whitespace() || matches!(ch, '.' | ',' | ';' | ':' | '!' | '?'))
}

fn is_cmd_delim(ch: char) -> bool {
    ch.is_whitespace() || matches!(ch, '.' | ',' | ';' | ':' | '!' | '?' | ')')
}

fn match_schedule_prefix(lower: &str) -> Option<usize> {
    let mut off = 0usize;
    if let Some(after) = lower
        .strip_prefix("--changes")
        .or_else(|| lower.strip_prefix("--write"))
    {
        let ws = after.len() - after.trim_start().len();
        if ws == 0 {
            if is_boundary_after(after) {
                return Some(lower.len() - after.len());
            }
            return None;
        }
        let next = &after[ws..];
        if let Some(len) = match_schedule_time_only(next) {
            return Some(lower.len() - next.len() + len);
        }
        return Some(lower.len() - after.len());
    }
    if let Some(len) = match_schedule_time_only(lower) {
        off += len;
        return Some(off);
    }
    if lower.starts_with("list") && is_boundary_after(&lower[4..]) {
        return Some(4);
    }
    None
}

fn match_num_unit_prefix(lower: &str, units: &[&str]) -> Option<usize> {
    let bytes = lower.as_bytes();
    let mut idx = 0usize;
    let mut digits = 0usize;
    while idx < bytes.len() && bytes[idx].is_ascii_digit() {
        idx += 1;
        digits += 1;
    }
    if digits == 0 {
        return None;
    }
    if idx < bytes.len() && bytes[idx] == b'.' {
        idx += 1;
        let mut frac = 0usize;
        while idx < bytes.len() && bytes[idx].is_ascii_digit() {
            idx += 1;
            frac += 1;
        }
        if frac == 0 {
            return None;
        }
    }
    while idx < bytes.len() && bytes[idx].is_ascii_whitespace() {
        idx += 1;
    }
    for u in units {
        if let Some(rest) = lower[idx..].strip_prefix(u) {
            if is_boundary_after(rest) {
                return Some(idx + u.len());
            }
        }
    }
    None
}

fn match_schedule_time_only(lower: &str) -> Option<usize> {
    if let Some(after) = lower.strip_prefix("every") {
        let ws = after.len() - after.trim_start().len();
        if ws > 0 {
            if let Some(u) = match_num_unit_prefix(
                &after[ws..],
                &[
                    "minutes", "minute", "mins", "min", "hours", "hour", "hrs", "hr", "days",
                    "day", "m", "h", "d",
                ],
            ) {
                return Some(5 + ws + u);
            }
        }
    }
    if lower.starts_with("hourly") && is_boundary_after(&lower[6..]) {
        return Some(6);
    }
    if lower.starts_with("daily") {
        let mut cur = 5usize;
        let after = &lower[cur..];
        let ws = after.len() - after.trim_start().len();
        if ws > 0 {
            cur += ws;
            if let Some(a2) = lower[cur..].strip_prefix("at") {
                let ws2 = a2.len() - a2.trim_start().len();
                if ws2 > 0 {
                    cur += 2 + ws2;
                }
            }
            let tail = &lower[cur..];
            let b = tail.as_bytes();
            let hlen = if b.len() >= 4 && b[0].is_ascii_digit() && b[1] == b':' {
                1
            } else if b.len() >= 5 && b[0].is_ascii_digit() && b[1].is_ascii_digit() && b[2] == b':'
            {
                2
            } else {
                0
            };
            if hlen > 0 && b[hlen + 1].is_ascii_digit() && b[hlen + 2].is_ascii_digit() {
                let end = cur + hlen + 3;
                if is_boundary_after(&lower[end..]) {
                    return Some(end);
                }
            }
        }
    }
    None
}

fn match_loop_prefix(lower: &str) -> Option<usize> {
    for kw in ["status", "stop"] {
        if let Some(rest) = lower.strip_prefix(kw) {
            if is_boundary_after(rest) {
                return Some(kw.len());
            }
        }
    }
    let mut start = 0usize;
    if let Some(after) = lower.strip_prefix("every") {
        let ws = after.len() - after.trim_start().len();
        if ws > 0 {
            start = 5 + ws;
        }
    }
    match_num_unit_prefix(&lower[start..], &["sec", "min", "hr", "s", "m", "h"]).map(|u| start + u)
}

fn match_static_arg<'a>(cmd: &str, rest: &'a str) -> &'a str {
    let lower = rest.to_ascii_lowercase();
    let len = match cmd {
        "design-system" => ["create", "validate", "extract"]
            .into_iter()
            .find(|kw| lower.starts_with(kw) && is_boundary_after(&lower[kw.len()..]))
            .map_or(0, str::len),
        "component" => ["build", "use", "list"]
            .into_iter()
            .find(|kw| lower.starts_with(kw) && is_boundary_after(&lower[kw.len()..]))
            .map_or(0, str::len),
        "mode" => {
            if let Some(after) = lower.strip_prefix("brain") {
                let ws = after.len() - after.trim_start().len();
                if ws > 0 {
                    let sub = &after[ws..];
                    ["on", "off"]
                        .into_iter()
                        .find(|kw| sub.starts_with(kw) && is_boundary_after(&sub[kw.len()..]))
                        .map_or(0, |kw| 5 + ws + kw.len())
                } else {
                    0
                }
            } else {
                ["team", "agent", "turbo", "ask"]
                    .into_iter()
                    .find(|kw| lower.starts_with(kw) && is_boundary_after(&lower[kw.len()..]))
                    .map_or(0, str::len)
            }
        }
        "stats" => ["steps", "summary"]
            .into_iter()
            .find(|kw| lower.starts_with(kw) && is_boundary_after(&lower[kw.len()..]))
            .map_or(0, str::len),
        "test" => ["all", "changed", "smoke"]
            .into_iter()
            .find(|kw| lower.starts_with(kw) && is_boundary_after(&lower[kw.len()..]))
            .map_or(0, str::len),
        "goal" => {
            if let Some(after) = lower.strip_prefix("stop") {
                if is_boundary_after(after) { 4 } else { 0 }
            } else {
                let digs = lower.bytes().take_while(u8::is_ascii_digit).count();
                if (1..=3).contains(&digs) && is_boundary_after(&lower[digs..]) {
                    digs
                } else {
                    0
                }
            }
        }
        "loop" => match_loop_prefix(&lower).unwrap_or(0),
        "schedule" => match_schedule_prefix(&lower).unwrap_or(0),
        "commit" => ["feat:", "fix:", "refactor:", "style:", "test:"]
            .into_iter()
            .find(|kw| {
                lower.starts_with(kw)
                    && lower[kw.len()..]
                        .chars()
                        .next()
                        .is_none_or(char::is_whitespace)
            })
            .map_or(0, str::len),
        "review" => [
            "uncommitted changes",
            "last commit",
            "security &amp; edge cases",
        ]
        .into_iter()
        .find(|kw| lower.starts_with(kw) && is_boundary_after(&lower[kw.len()..]))
        .map_or(0, str::len),
        "debug" => ["failing tests", "latest error", "ui layout &amp; rendering"]
            .into_iter()
            .find(|kw| lower.starts_with(kw) && is_boundary_after(&lower[kw.len()..]))
            .map_or(0, str::len),
        "explain" => [
            "architecture",
            "recent changes",
            "commands &amp; agent pipeline",
        ]
        .into_iter()
        .find(|kw| lower.starts_with(kw) && is_boundary_after(&lower[kw.len()..]))
        .map_or(0, str::len),
        "plan" => [
            "architecture &amp; module plan for",
            "refactor plan for",
            "safe bug fix plan for",
        ]
        .into_iter()
        .find(|kw| lower.starts_with(kw) && is_boundary_after(&lower[kw.len()..]))
        .map_or(0, str::len),
        "help" => CHAT_CMD_NAMES
            .iter()
            .find(|kw| lower.starts_with(*kw) && is_boundary_after(&lower[kw.len()..]))
            .map_or(0, |kw| kw.len()),
        _ => 0,
    };
    rest.get(..len).unwrap_or("")
}

/// Highlight `/cmd` and matched static or user-picked argument inside escaped HTML.
pub fn mark_cmds<S: ::std::hash::BuildHasher>(
    html: &str,
    picked: &HashMap<String, Vec<String>, S>,
    studio: &str,
    caps: &Value,
) -> String {
    let mut out = String::with_capacity(html.len());
    let mut i = 0usize;
    while i < html.len() {
        let Some(rel_slash) = html[i..].find('/') else {
            out.push_str(&html[i..]);
            break;
        };
        let slash = i + rel_slash;
        let prev_ok = slash == 0
            || html[..slash]
                .chars()
                .next_back()
                .is_some_and(|ch| ch.is_whitespace() || ch == '(' || ch == '>');
        if !prev_ok {
            out.push_str(&html[i..=slash]);
            i = slash + 1;
            continue;
        }
        let after_slash = &html[slash + 1..];
        let matched = CHAT_CMD_NAMES.iter().copied().find(|&kw| {
            is_command_allowed(kw, studio, caps)
                && after_slash.len() >= kw.len()
                && after_slash.is_char_boundary(kw.len())
                && after_slash[..kw.len()].eq_ignore_ascii_case(kw)
                && after_slash[kw.len()..]
                    .chars()
                    .next()
                    .is_none_or(|ch| !ch.is_ascii_alphanumeric() && ch != '_' && ch != '-')
        });
        let Some(cmd_key) = matched else {
            out.push_str(&html[i..=slash]);
            i = slash + 1;
            continue;
        };
        let cmd_end = slash + 1 + cmd_key.len();
        out.push_str(&html[i..slash]);
        out.push_str("<span class=\"chat-cmd\">");
        out.push_str(&html[slash..cmd_end]);
        out.push_str("</span>");

        let after_cmd = &html[cmd_end..];
        let sp_len = after_cmd
            .bytes()
            .take_while(|&b| b == b' ' || b == b'\t')
            .count();
        if sp_len > 0 {
            let tail = &after_cmd[sp_len..];
            let seg_end = tail.find(['\n', '<']).unwrap_or(tail.len());
            let seg = &tail[..seg_end];
            let key_low = cmd_key.to_ascii_lowercase();
            let mut best = "";
            if let Some(cands) = picked.get(&key_low) {
                let mut sorted: Vec<String> = cands.iter().map(|s| esc_html(s)).collect();
                sorted.sort_by_key(|s| std::cmp::Reverse(s.len()));
                let seg_low = seg.to_lowercase();
                for cand in &sorted {
                    let cl = cand.to_lowercase();
                    if seg_low.starts_with(&cl) {
                        let byte_len = cand.len();
                        if seg.is_char_boundary(byte_len)
                            && seg[byte_len..].chars().next().is_none_or(is_cmd_delim)
                        {
                            best = &seg[..byte_len];
                            break;
                        }
                    }
                }
            }
            let st_hit = match_static_arg(&key_low, seg);
            if st_hit.len() > best.len() {
                best = st_hit;
            }
            if !best.is_empty() {
                out.push_str(&after_cmd[..sp_len]);
                out.push_str("<span class=\"chat-cmd-arg\">");
                out.push_str(best);
                out.push_str("</span>");
                i = cmd_end + sp_len + best.len();
                continue;
            }
        }
        i = cmd_end;
    }
    out
}

pub fn picked_map(p: &Value) -> HashMap<String, Vec<String>> {
    let mut map = HashMap::new();
    if let Some(obj) = p.get("picked").and_then(Value::as_object) {
        for (k, v) in obj {
            if let Some(arr) = v.as_array() {
                let vals: Vec<String> = arr
                    .iter()
                    .filter_map(Value::as_str)
                    .map(ToString::to_string)
                    .collect();
                map.insert(k.to_lowercase(), vals);
            }
        }
    }
    map
}

#[allow(clippy::too_many_lines)]
pub fn parse_tokens(val: &str, dismissed: bool) -> Value {
    if dismissed {
        return json!({ "token": null, "plugin": null, "design": null, "arg": null });
    }
    // token: trailing (^|\s)([@/])([\w-]*)$
    let token = {
        let mut idx = val.len();
        while idx > 0 {
            let Some(ch) = val[..idx].chars().next_back() else {
                break;
            };
            if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
                idx -= ch.len_utf8();
            } else {
                break;
            }
        }
        if idx > 0 {
            let prefix = val[..idx].chars().next_back().unwrap_or(' ');
            let before = idx - prefix.len_utf8();
            let boundary = before == 0
                || val[..before]
                    .chars()
                    .next_back()
                    .is_some_and(char::is_whitespace);
            if boundary && (prefix == '@' || prefix == '/') {
                json!({
                    "kind": if prefix == '@' { "at" } else { "slash" },
                    "query": val[idx..].to_lowercase(),
                    "start": before
                })
            } else {
                Value::Null
            }
        } else {
            Value::Null
        }
    };

    let lower_trim = val.trim_end();
    let plugin = if let Some(rest) = lower_trim
        .get(..7)
        .filter(|s| s.eq_ignore_ascii_case("/plugin"))
        .map(|_| &lower_trim[7..])
    {
        if rest.is_empty() || rest.starts_with(char::is_whitespace) {
            let t = rest.trim();
            if t.contains(char::is_whitespace) {
                Value::Null
            } else {
                json!({ "query": t.to_lowercase() })
            }
        } else {
            Value::Null
        }
    } else {
        Value::Null
    };

    let design = if let Some(rest) = lower_trim
        .get(..7)
        .filter(|s| s.eq_ignore_ascii_case("/design"))
        .map(|_| &lower_trim[7..])
    {
        if rest.is_empty() || rest.starts_with(char::is_whitespace) {
            let t = rest.trim();
            if t.contains(char::is_whitespace) {
                Value::Null
            } else {
                json!({ "query": t.to_lowercase() })
            }
        } else {
            Value::Null
        }
    } else {
        Value::Null
    };

    let arg = if let Some(after) = val.strip_prefix('/') {
        let cmd_len = after
            .bytes()
            .take_while(|&b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            .count();
        if cmd_len > 0 {
            let rest = &after[cmd_len..];
            let ws = rest.len() - rest.trim_start().len();
            if ws > 0 {
                json!({
                    "cmd": after[..cmd_len].to_lowercase(),
                    "rest": &rest[ws..]
                })
            } else {
                Value::Null
            }
        } else {
            Value::Null
        }
    } else {
        Value::Null
    };

    json!({
        "token": token,
        "plugin": plugin,
        "design": design,
        "arg": arg
    })
}

fn filter_arg_rows(
    rows: Vec<Value>,
    rest: &str,
    cmd: &str,
    mono: bool,
    strict: bool,
) -> Vec<Value> {
    let q = rest.to_lowercase();
    let trimmed = q.trim();
    let mut out = Vec::new();
    for mut r in rows {
        let lbl = str_field(&r, "name").to_lowercase();
        let val = {
            let m = str_field(&r, "match");
            if m.is_empty() {
                lbl.trim().to_string()
            } else {
                m.to_lowercase().trim().to_string()
            }
        };
        let desc = str_field(&r, "desc").to_lowercase();
        let keep_open = bool_field(&r, "keepOpen", false);
        if !trimmed.is_empty() && val == trimmed && !keep_open {
            return Vec::new();
        }
        if q.is_empty()
            || lbl.contains(&q)
            || val.starts_with(trimmed)
            || (!strict && desc.contains(&q))
        {
            if let Some(obj) = r.as_object_mut() {
                obj.insert("key".into(), json!(format!("arg:{cmd}:{lbl}")));
                obj.insert("mono".into(), json!(mono));
            }
            out.push(r);
        }
    }
    out
}

#[allow(clippy::too_many_lines)]
pub fn arg_suggestions(p: &Value) -> Vec<Value> {
    let cmd = str_field(p, "cmd");
    let raw = str_field(p, "rest");
    let caps = p.get("caps").unwrap_or(&Value::Null);
    let studio = {
        let s = str_field(p, "studio");
        if s.is_empty() { str_field(caps, "studio") } else { s }
    };
    if !is_command_allowed(cmd, studio, caps) {
        return Vec::new();
    }
    let work = str_field(p, "work");
    let acc = str_field(p, "access");
    let br = bool_field(p, "brain", false);
    let incog = bool_field(p, "incognito", false);

    match cmd {
        "mode" => {
            let mut rows = Vec::new();
            if bool_field(caps, "subagents", true) {
                rows.push(json!({
                    "name": "team",
                    "desc": if incog { "Disabled in Incognito".to_string() } else { format!("Subagents delegate{}", if work == "subagents" { " · active" } else { "" }) },
                    "insert": "/mode team"
                }));
                rows.push(json!({
                    "name": "agent",
                    "desc": format!("Solo agent{}", if work == "agent" { " · active" } else { "" }),
                    "insert": "/mode agent"
                }));
            }
            if bool_field(caps, "brain", true) {
                rows.push(json!({
                    "name": "brain on",
                    "desc": format!("Enable Brain vault{}", if br { " · active" } else { "" }),
                    "insert": "/mode brain on"
                }));
                rows.push(json!({
                    "name": "brain off",
                    "desc": format!("Disable Brain vault{}", if br { "" } else { " · active" }),
                    "insert": "/mode brain off"
                }));
            }
            rows.push(json!({
                "name": "turbo",
                "desc": format!("Auto-run tools{}", if acc == "turbo" { " · active" } else { "" }),
                "insert": "/mode turbo"
            }));
            rows.push(json!({
                "name": "ask",
                "desc": format!("Confirm shell commands{}", if acc == "ask" { " · active" } else { "" }),
                "insert": "/mode ask"
            }));
            filter_arg_rows(rows, raw, cmd, true, true)
        }
        "stats" => filter_arg_rows(
            vec![
                json!({ "name": "summary", "desc": "Totals per agent & cache rate", "insert": "/stats" }),
                json!({ "name": "steps", "desc": "Last 40 requests with timing", "insert": "/stats steps" }),
            ],
            raw,
            cmd,
            true,
            true,
        ),
        "loop" => {
            let low = raw.to_ascii_lowercase();
            if let Some(iv_len) = match_loop_prefix(&low) {
                if low[iv_len..].starts_with(char::is_whitespace)
                    && !["status", "stop"].contains(&&low[..iv_len])
                {
                    let iv = raw[..iv_len].trim();
                    let rest = raw[iv_len..].trim_start();
                    return filter_arg_rows(
                        vec![
                            json!({ "name": "check tests and report regressions", "desc": "Run test watch", "insert": format!("/loop {iv} check tests and report regressions") }),
                            json!({ "name": "check git status and summarize changes", "desc": "Watch git status", "insert": format!("/loop {iv} check git status and summarize changes") }),
                            json!({ "name": "check build and lint status", "desc": "Watch build health", "insert": format!("/loop {iv} check build and lint status") }),
                        ],
                        rest,
                        "loop-task",
                        false,
                        true,
                    );
                }
            }
            filter_arg_rows(
                vec![
                    json!({ "name": "5m", "desc": "Every 5 minutes", "insert": "/loop 5m ", "keepOpen": true }),
                    json!({ "name": "10m", "desc": "Every 10 minutes", "insert": "/loop 10m ", "keepOpen": true }),
                    json!({ "name": "30m", "desc": "Every 30 minutes", "insert": "/loop 30m ", "keepOpen": true }),
                    json!({ "name": "1h", "desc": "Every hour", "insert": "/loop 1h ", "keepOpen": true }),
                    json!({ "name": "status", "desc": "Show active loop interval", "insert": "/loop status" }),
                    json!({ "name": "stop", "desc": "Stop repeating loop", "insert": "/loop stop" }),
                ],
                raw,
                cmd,
                true,
                true,
            )
        }
        "schedule" => {
            let low = raw.to_ascii_lowercase();
            if let Some(t_len) = match_schedule_prefix(&low) {
                let after = &raw[t_len..];
                let ws = after.len() - after.trim_start().len();
                let is_flag_only = matches!(low[..t_len].trim(), "--changes" | "--write" | "list");
                if ws > 0 && !is_flag_only {
                    let when = raw[..t_len].trim();
                    let task = &after[ws..];
                    return filter_arg_rows(
                        vec![
                            json!({ "name": "check whether the tests still pass", "desc": "Automated test check", "insert": format!("/schedule {when} check whether the tests still pass") }),
                            json!({ "name": "summarize recent git changes and risks", "desc": "Periodic code digest", "insert": format!("/schedule {when} summarize recent git changes and risks") }),
                            json!({ "name": "audit dependencies and build warnings", "desc": "Workspace health check", "insert": format!("/schedule {when} audit dependencies and build warnings") }),
                        ],
                        task,
                        "schedule-task",
                        false,
                        true,
                    );
                }
                if low.starts_with("--changes") || low.starts_with("--write") {
                    let after_flag = raw.trim_start()[t_len.min(9)..].trim_start();
                    return filter_arg_rows(
                        vec![
                            json!({ "name": "every 2h", "desc": "Every 2 hours (may edit files)", "insert": "/schedule --changes every 2h ", "keepOpen": true }),
                            json!({ "name": "every 30m", "desc": "Every 30 minutes (may edit files)", "insert": "/schedule --changes every 30m ", "keepOpen": true }),
                            json!({ "name": "hourly", "desc": "Every hour (may edit files)", "insert": "/schedule --changes hourly ", "keepOpen": true }),
                            json!({ "name": "daily 09:00", "desc": "Daily at 09:00 (may edit files)", "insert": "/schedule --changes daily 09:00 ", "keepOpen": true }),
                        ],
                        after_flag,
                        "schedule-flag",
                        true,
                        true,
                    );
                }
            }
            filter_arg_rows(
                vec![
                    json!({ "name": "every 2h", "desc": "Every 2 hours (read-only)", "insert": "/schedule every 2h ", "keepOpen": true }),
                    json!({ "name": "every 30m", "desc": "Every 30 minutes (read-only)", "insert": "/schedule every 30m ", "keepOpen": true }),
                    json!({ "name": "hourly", "desc": "Every hour (read-only)", "insert": "/schedule hourly ", "keepOpen": true }),
                    json!({ "name": "daily 09:00", "desc": "Daily at 09:00 (read-only)", "insert": "/schedule daily 09:00 ", "keepOpen": true }),
                    json!({ "name": "--changes", "desc": "Allow editing files & commands", "insert": "/schedule --changes ", "keepOpen": true }),
                    json!({ "name": "list", "desc": "Show scheduled automations", "insert": "/schedule list" }),
                ],
                raw,
                cmd,
                true,
                true,
            )
        }
        "goal" => {
            let d = raw.bytes().take_while(u8::is_ascii_digit).count();
            if (1..=3).contains(&d) && raw[d..].starts_with(char::is_whitespace) {
                return Vec::new();
            }
            filter_arg_rows(
                vec![
                    json!({ "name": "15", "desc": "Focused goal (max 15 rounds)", "insert": "/goal 15 ", "keepOpen": true }),
                    json!({ "name": "30", "desc": "Standard goal (max 30 rounds)", "insert": "/goal 30 ", "keepOpen": true }),
                    json!({ "name": "60", "desc": "Deep goal (max 60 rounds)", "insert": "/goal 60 ", "keepOpen": true }),
                    json!({ "name": "stop", "desc": "Stop running goal", "insert": "/goal stop" }),
                ],
                raw,
                cmd,
                true,
                true,
            )
        }
        "commit" => {
            let mut rows = Vec::new();
            let auto = str_field(p, "gitAuto");
            let total = p.get("gitTotal").and_then(Value::as_u64).unwrap_or(0);
            if !auto.is_empty() && total > 0 {
                rows.push(json!({
                    "name": auto,
                    "desc": format!("Auto · {total} change{}", if total == 1 { "" } else { "s" }),
                    "insert": format!("/commit {auto}")
                }));
            }
            rows.extend([
                json!({ "name": "feat:", "desc": "New feature prefix", "insert": "/commit feat: " }),
                json!({ "name": "fix:", "desc": "Bug fix prefix", "insert": "/commit fix: " }),
                json!({ "name": "refactor:", "desc": "Refactor prefix", "insert": "/commit refactor: " }),
                json!({ "name": "style:", "desc": "UI / styling prefix", "insert": "/commit style: " }),
                json!({ "name": "test:", "desc": "Tests prefix", "insert": "/commit test: " }),
            ]);
            filter_arg_rows(rows, raw, cmd, false, true)
        }
        "review" => {
            let mut rows = vec![
                json!({ "name": "uncommitted changes", "desc": "Audit working tree & git diff", "insert": "/review uncommitted changes" }),
                json!({ "name": "last commit", "desc": "Review latest commit", "insert": "/review last commit" }),
                json!({ "name": "security & edge cases", "desc": "Audit safety & failure modes", "insert": "/review security & edge cases" }),
            ];
            if let Some(files) = p.get("gitFiles").and_then(Value::as_array) {
                for f in files.iter().take(6) {
                    let path = str_field(f, "path");
                    let label = {
                        let l = str_field(f, "label");
                        if l.is_empty() { "Changed file" } else { l }
                    };
                    if !path.is_empty() {
                        rows.push(json!({ "name": path, "desc": label, "insert": format!("/review {path}") }));
                    }
                }
            }
            filter_arg_rows(rows, raw, cmd, false, true)
        }
        "test" => filter_arg_rows(
            vec![
                json!({ "name": "all", "desc": "Run full test suite", "insert": "/test all" }),
                json!({ "name": "changed", "desc": "Test modified files", "insert": "/test changed" }),
                json!({ "name": "smoke", "desc": "Startup & core smoke tests", "insert": "/test smoke" }),
            ],
            raw,
            cmd,
            true,
            true,
        ),
        "debug" => filter_arg_rows(
            vec![
                json!({ "name": "failing tests", "desc": "Run suite & fix failures", "insert": "/debug failing tests" }),
                json!({ "name": "latest error", "desc": "Diagnose recent error", "insert": "/debug latest error" }),
                json!({ "name": "ui layout & rendering", "desc": "Inspect DOM, CSS & layout", "insert": "/debug ui layout & rendering" }),
            ],
            raw,
            cmd,
            false,
            true,
        ),
        "explain" => filter_arg_rows(
            vec![
                json!({ "name": "architecture", "desc": "Entry points, modules & flow diagram", "insert": "/explain architecture" }),
                json!({ "name": "recent changes", "desc": "Walk through uncommitted diff", "insert": "/explain recent changes" }),
                json!({ "name": "commands & agent pipeline", "desc": "How prompts, tools & agents work", "insert": "/explain commands & agent pipeline" }),
            ],
            raw,
            cmd,
            false,
            true,
        ),
        "plan" => {
            let rows = match studio.trim().to_ascii_lowercase().as_str() {
                "content" => vec![
                    json!({ "name": "Short-form video & shot list for", "desc": "Hook, scenes, prompts & pacing", "insert": "/plan Short-form video & shot list for " }),
                    json!({ "name": "Image series & visual style for", "desc": "Consistent prompts, framing & look", "insert": "/plan Image series & visual style for " }),
                    json!({ "name": "Multi-post campaign plan for", "desc": "Angles, formats & publishing cadence", "insert": "/plan Multi-post campaign plan for " }),
                ],
                "trader" => vec![
                    json!({ "name": "Trade thesis & risk plan for", "desc": "Entry, invalidation, sizing & targets", "insert": "/plan Trade thesis & risk plan for " }),
                    json!({ "name": "Market regime & watchlist for", "desc": "Key levels, catalysts & bias", "insert": "/plan Market regime & watchlist for " }),
                ],
                "design" => vec![
                    json!({ "name": "Visual direction & layout plan for", "desc": "Typography, palette, motion & sections", "insert": "/plan Visual direction & layout plan for " }),
                    json!({ "name": "Design system architecture for", "desc": "3-tier tokens, components & states", "insert": "/plan Design system architecture for " }),
                ],
                "skillcreator" => vec![
                    json!({ "name": "Skill structure & trigger plan for", "desc": "Frontmatter, workflow & references", "insert": "/plan Skill structure & trigger plan for " }),
                ],
                _ => vec![
                    json!({ "name": "Architecture & module plan for", "desc": "Design modules & interfaces", "insert": "/plan Architecture & module plan for " }),
                    json!({ "name": "Refactor plan for", "desc": "Safe cleanup & migration plan", "insert": "/plan Refactor plan for " }),
                    json!({ "name": "Safe bug fix plan for", "desc": "Reproduce, isolate & patch plan", "insert": "/plan Safe bug fix plan for " }),
                ],
            };
            filter_arg_rows(rows, raw, cmd, false, true)
        }
        "design-system" => filter_arg_rows(
            vec![
                json!({ "name": "create", "desc": "Architect a 3-tier DESIGN.md + tokens + kit.html", "insert": "/design-system create ", "keepOpen": true }),
                json!({ "name": "validate", "desc": "Audit DESIGN.md against 8 OpenDesign rules", "insert": "/design-system validate" }),
                json!({ "name": "extract", "desc": "Extract brand palette & DESIGN.md from URL", "insert": "/design-system extract ", "keepOpen": true }),
            ],
            raw,
            cmd,
            true,
            true,
        ),
        "component" => filter_arg_rows(
            vec![
                json!({ "name": "build", "desc": "Create reusable UI component for Components Board", "insert": "/component build ", "keepOpen": true }),
                json!({ "name": "use", "desc": "Insert existing component into workspace", "insert": "/component use ", "keepOpen": true }),
                json!({ "name": "list", "desc": "List Components Board library", "insert": "/component list" }),
            ],
            raw,
            cmd,
            true,
            true,
        ),
        "help" => {
            let cmds = available_commands(caps);
            let rows: Vec<Value> = cmds
                .into_iter()
                .filter(|c| str_field(c, "key") != "help")
                .map(|c| {
                    let key = str_field(&c, "key");
                    let desc = str_field(&c, "desc");
                    json!({ "name": key, "desc": desc, "insert": format!("/help {key}") })
                })
                .collect();
            filter_arg_rows(rows, raw, cmd, true, false)
        }
        _ => Vec::new(),
    }
}

pub fn help_card_html(topic: &str, caps: &Value) -> Value {
    let q = topic.trim().trim_start_matches('/').to_lowercase();
    let cmds = available_commands(caps);
    if !q.is_empty() {
        if let Some(m) = cmds.iter().find(|c| str_field(c, "key") == q) {
            let name = str_field(m, "name");
            let usage = {
                let u = str_field(m, "usage");
                if u.is_empty() { name } else { u }
            };
            let desc = str_field(m, "desc");
            let mut exs: Vec<String> = m
                .get("examples")
                .and_then(Value::as_array)
                .map(|a| {
                    a.iter()
                        .filter_map(Value::as_str)
                        .map(ToString::to_string)
                        .collect()
                })
                .unwrap_or_default();
            if exs.is_empty() {
                let instant = bool_field(m, "instant", false);
                exs.push(format!("{name}{}", if instant { "" } else { " " }));
            }
            let mut html = format!(
                "<div class=\"cmd-note\"><code>{}</code> — {}</div><div class=\"cmd-pills\">",
                esc_html(usage),
                esc_html(desc)
            );
            for ex in &exs {
                let _ = write!(
                    html,
                    "<button type=\"button\" class=\"cmd-pill\" data-ex=\"{}\">{}</button>",
                    esc_html(ex),
                    esc_html(ex.trim())
                );
            }
            html.push_str("<button type=\"button\" class=\"cmd-pill\" data-back=\"1\">All commands</button></div>");
            return json!({ "title": name, "html": html });
        }
    }

    let mut html = String::new();
    for grp in ["Agent", "Code & Git", "Controls", "Customize"] {
        let items: Vec<&Value> = cmds
            .iter()
            .filter(|c| str_field(c, "group") == grp && str_field(c, "key") != "help")
            .collect();
        if items.is_empty() {
            continue;
        }
        let _ = write!(
            html,
            "<div class=\"cmd-sec\"><div class=\"cmd-sec-lbl\">{grp}</div><div class=\"cmd-grid\">"
        );
        for c in items {
            let name = str_field(c, "name");
            let usage = {
                let u = str_field(c, "usage");
                if u.is_empty() { name } else { u }
            };
            let desc = str_field(c, "desc");
            let instant = bool_field(c, "instant", false);
            let _ = write!(
                html,
                "<button type=\"button\" class=\"cmd-item\" title=\"{}\" data-cmd=\"{}\" data-instant=\"{instant}\">\
                   <span class=\"cmd-item-k\">{}</span>\
                   <span class=\"cmd-item-d\">{}</span>\
                 </button>",
                esc_html(usage),
                esc_html(name),
                esc_html(name),
                esc_html(desc)
            );
        }
        html.push_str("</div></div>");
    }
    html.push_str("<div class=\"cmd-note\">Type <code>/</code> for commands, add a space for options, <code>@</code> for sources, or send while running to nudge the agent.</div>");
    json!({ "title": "Commands", "html": html })
}

pub fn design_tag(d: &Value) -> &str {
    match str_field(d, "group") {
        "template" => "Slide template",
        "system" => {
            let f = str_field(d, "family");
            if f.is_empty() { "Design system" } else { f }
        }
        _ => str_field(d, "style"),
    }
}

pub fn resolve_design<'a>(arg: &str, list: &'a [Value]) -> Option<(&'a Value, String)> {
    let raw = arg.trim();
    if raw.is_empty() {
        return None;
    }
    let lower = raw.to_lowercase();
    let named = |d: &&Value| -> bool {
        let n = str_field(d, "name").to_lowercase();
        if n.is_empty() || !lower.starts_with(&n) {
            return false;
        }
        let next_ch = lower[n.len()..].chars().next();
        !next_ch.is_some_and(|ch| ch.is_ascii_alphanumeric())
    };
    let mut starts: Vec<&Value> = list.iter().filter(named).collect();
    starts.sort_by_key(|d| std::cmp::Reverse(str_field(d, "name").len()));
    let hit = if let Some(&best) = starts.first() {
        best
    } else {
        let mut partial: Vec<&Value> = list
            .iter()
            .filter(|d| str_field(d, "name").to_lowercase().contains(&lower))
            .collect();
        partial.sort_by_key(|d| str_field(d, "name").len());
        *partial.first()?
    };
    let rest = if named(&hit) {
        let after = raw[str_field(hit, "name").len()..].trim_start_matches(|ch: char| {
            ch.is_whitespace() || matches!(ch, '—' | '–' | ':' | ',' | '-')
        });
        after.trim().to_string()
    } else {
        String::new()
    };
    Some((hit, rest))
}

pub fn design_prompt(d: &Value, rest: &str, solo: bool) -> String {
    let grp = str_field(d, "group");
    let kind = match grp {
        "template" => "slide template",
        "system" => "design system",
        _ => "custom design",
    };
    let name = str_field(d, "name");
    let tag = design_tag(d);
    let mut lines: Vec<String> = vec![
        format!(
            "Design: {name} ({kind}{})",
            if !tag.is_empty() && grp == "system" {
                format!(", {tag}")
            } else {
                String::new()
            }
        ),
        str_field(d, "description").to_string(),
        String::new(),
    ];
    if grp == "custom" {
        lines.push("Build in this design: the colours, type, spacing, shapes and signature effect below are the brief, not a suggestion. Do not fall back to a default look.".into());
        lines.push(String::new());
        lines.push(str_field(d, "guide").into());
        if let Some(cols) = d.get("colors").and_then(Value::as_array) {
            let joined: Vec<&str> = cols.iter().filter_map(Value::as_str).collect();
            if !joined.is_empty() {
                lines.push(format!("\nPalette: {}", joined.join(" ")));
            }
        }
        if let Some(fonts) = d.get("fonts").and_then(Value::as_array) {
            let joined: Vec<&str> = fonts.iter().filter_map(Value::as_str).collect();
            if !joined.is_empty() {
                lines.push(format!("Type: {}", joined.join(", ")));
            }
        }
        let src = str_field(d, "source");
        if !src.is_empty() {
            lines.push(format!("Reference: {src}"));
        }
    } else {
        let dir = format!("design/{}", str_field(d, "id"));
        lines.push(if grp == "template" {
            format!("Build the deck in this slide template. Call design_use \"{name}\" first: it copies {dir}/ into the workspace (DESIGN.md and template.html). Build from template.html: keep its fonts, colours, grid, slide classes, decoration and navigation, and replace the placeholder content with the real content; do not restyle it.")
        } else {
            format!("Build in this design system. Call design_use \"{name}\" first: it copies {dir}/DESIGN.md into the workspace (the tokens, the component CSS and markup, the do and don't). The tokens go in :root and every colour, size, radius and shadow comes from them; no values outside them.")
        });
        lines.push(String::new());
        lines.push(str_field(d, "brief").into());
        let u = str_field(d, "use");
        if !u.is_empty() {
            lines.push(format!("\nFits: {u}"));
        }
        let av = str_field(d, "avoid");
        if !av.is_empty() {
            lines.push(format!("Avoid for: {av}"));
        }
        let src = str_field(d, "source");
        if !src.is_empty() {
            lines.push(format!("Reference: {src}"));
        }
    }
    lines.push(if solo {
        if grp == "custom" {
            "Use the guide above while building; verify the result against it.".into()
        } else {
            format!(
                "Read design/{}/DESIGN.md before styling and check the result against the guide.",
                str_field(d, "id")
            )
        }
    } else if grp == "custom" {
        "Give this to the team: put the palette and the rules that matter into the plan, and into the task of every manager that builds or designs.".into()
    } else {
        format!(
            "Give this to the team: the plan names the design, and the task of every manager that builds or designs says to follow design/{}/DESIGN.md (read it with the file tools) before it styles anything.",
            str_field(d, "id")
        )
    });
    let want = if rest.is_empty() {
        "Apply it to what we build in this chat; if nothing has been asked yet, say in one line what you will make and in which form."
    } else {
        rest
    };
    let filtered: Vec<String> = lines.into_iter().filter(|l| !l.is_empty()).collect();
    format!("{}\n\n{want}", filtered.join("\n"))
}

pub fn parse_interval(s: &str) -> u64 {
    let trimmed = s.trim();
    let mut i = 0usize;
    let b = trimmed.as_bytes();
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    if i == 0 {
        return 0;
    }
    if i < b.len() && b[i] == b'.' {
        i += 1;
        let d0 = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if i == d0 {
            return 0;
        }
    }
    let Ok(val) = trimmed[..i].parse::<f64>() else {
        return 0;
    };
    let rest = trimmed[i..].trim().to_ascii_lowercase();
    let unit = match rest.as_str() {
        "" | "m" | "min" => 'm',
        "s" | "sec" => 's',
        "h" | "hr" => 'h',
        _ => return 0,
    };
    let mult = match unit {
        's' => 1000.0,
        'h' => 3_600_000.0,
        _ => 60_000.0,
    };
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let ms = (val * mult).round() as u64;
    ms
}

pub fn design_creator_prompt(idea: &str, solo: bool) -> String {
    [
        "Create an original, high-craft design system for Zenith and save it so it appears under Custom designs and can be picked with /design <name>.".to_string(),
        if idea.is_empty() {
            "Invent an unmistakable domain-grounded aesthetic (e.g. analog audio lab, botanical herbarium, Japanese rail timetable, precision dark instrument) — never a generic gray SaaS dashboard or neon purple template.".to_string()
        } else {
            format!("Direction requested: {idea}")
        },
        String::new(),
        "Do it cleanly in one pass:".into(),
        "1. design_list first so you never collide with existing names.".into(),
        "2. Write a sharp concrete guide: palette hex roles (ground, surface, ink, muted, accent), typography pairing + sizes/weights/tracking, concentric radii (`inner = outer - pad`), spacing unit, depth/rim treatment, motion curve rule (`ease-out` on enter), one concrete Do and one concrete Avoid.".into(),
        "3. Build a self-contained 1200x630 HTML/CSS sample UI screen (no external scripts or remote fonts; inline SVG only): design a real, authentic interface with realistic domain data (`tabular-nums`), clear visual hierarchy, and zero AI-slop tells (no Lorem, no \"99.9% Uptime\", no purple glow gradients, no uniform 3-card icon grids, no captions under visuals). This screenshot becomes the Design pane cover.".into(),
        "4. Call design_save with name, description, style, colors, fonts, guide and html. Fix and retry if it returns an error.".into(),
        "5. Answer in one crisp line: the design name and its visual signature.".into(),
        if solo {
            "Create and save the design yourself in this turn.".into()
        } else {
            "Do it yourself in this turn or delegate to one design manager (no multi-team build).".into()
        },
        "The name should be short and distinct from built-in designs; saving an existing name updates it.".into(),
    ]
    .join("\n")
}

pub fn skill_creator_prompt(idea: &str) -> String {
    [
        "Make a Zenith skill and save it, so every agent can use it.".to_string(),
        if idea.is_empty() {
            "Nothing was named: take the working method from this conversation (steps that worked, corrections I made, formats I asked for) and make a skill of it. If there is none, ask me in one line what the skill is for.".to_string()
        } else {
            format!("What it is for: {idea}")
        },
        String::new(),
        "1. get_skill with id \"skill-creator\" for the method; get_skill without arguments for the skills that exist, so you extend one instead of duplicating it.".into(),
        "2. Write it by that method: compact, only what changes what an agent does.".into(),
        "3. Call skill_save. If it returns an error, fix what it names and call it again.".into(),
        "4. Answer in one line: the id, what it is for, and how it is used.".into(),
        "This is not a build job: do it yourself in this turn, with no team.".into(),
    ]
    .join("\n")
}

#[allow(clippy::too_many_lines)]
pub fn route_command(p: &Value) -> Value {
    let text = str_field(p, "text").trim();
    if !text.starts_with('/') {
        return json!({ "kind": "ask", "prompt": text });
    }
    let after = &text[1..];
    let cmd_len = after
        .bytes()
        .take_while(|&b| b.is_ascii_alphanumeric() || b == b'-')
        .count();
    let name = after[..cmd_len].to_lowercase();
    let valid: HashSet<&str> = [
        "goal",
        "loop",
        "plan",
        "review",
        "debug",
        "test",
        "explain",
        "commit",
        "mode",
        "compact",
        "copy",
        "export",
        "stats",
        "schedule",
        "help",
        "new",
        "clear",
        "stop",
        "plugin",
        "design-creator",
        "design-system",
        "component",
        "brand",
        "preview",
        "remotion",
        "skill-creator",
        "design",
        "manager",
        "managers",
    ]
    .into_iter()
    .collect();
    if !valid.contains(name.as_str()) {
        return json!({ "kind": "ask", "prompt": text });
    }
    let caps = p.get("caps").unwrap_or(&Value::Null);
    let studio = {
        let s = str_field(p, "studio");
        if s.is_empty() { str_field(caps, "studio") } else { s }
    };
    if !is_command_allowed(&name, studio, caps) {
        return json!({ "kind": "ask", "prompt": text });
    }
    let rest = &after[cmd_len..];
    if !rest.is_empty() && !rest.starts_with(char::is_whitespace) {
        return json!({ "kind": "ask", "prompt": text });
    }
    let arg = rest.trim();

    match name.as_str() {
        "stop" => json!({ "kind": "stop" }),
        "new" | "clear" => json!({ "kind": "new" }),
        "help" => json!({ "kind": "help", "arg": arg }),
        "commit" => json!({ "kind": "commit", "arg": arg }),
        "mode" => json!({ "kind": "mode", "arg": arg }),
        "compact" => json!({ "kind": "compact" }),
        "copy" => json!({ "kind": "copy" }),
        "export" => json!({ "kind": "export" }),
        "stats" => {
            json!({ "kind": "stats", "steps": arg.eq_ignore_ascii_case("step") || arg.eq_ignore_ascii_case("steps") })
        }
        "schedule" => json!({ "kind": "schedule", "arg": arg }),
        "plan" => {
            if arg.is_empty() {
                json!({ "kind": "draft", "draft": "/plan " })
            } else {
                json!({ "kind": "ask", "prompt": arg, "extra": { "mode": "plan" }, "shown": text })
            }
        }
        "review" => {
            let target = if arg.is_empty() {
                "the uncommitted changes (inspect git status/diff via shell if present) and touched modules"
            } else {
                arg
            };
            json!({
                "kind": "ask",
                "prompt": format!("Review {target} for bugs, edge cases, security issues, and regressions. Change nothing unless asked. Cite exact files/lines, severity order, and a concise verdict."),
                "extra": {},
                "shown": text
            })
        }
        "debug" => {
            if arg.is_empty() {
                json!({ "kind": "draft", "draft": "/debug " })
            } else {
                json!({
                    "kind": "ask",
                    "prompt": format!("Diagnose and fix: {arg}. Reproduce or inspect the error/logs first, isolate the exact root cause, apply a minimal clean fix, verify with tests or real checks, and summarize root cause, fix, and verification."),
                    "extra": {},
                    "shown": text
                })
            }
        }
        "test" => {
            let scope = if arg.is_empty() || arg.eq_ignore_ascii_case("all") {
                "the full project test suite".to_string()
            } else if arg.eq_ignore_ascii_case("changed") {
                "tests covering the uncommitted/changed files".to_string()
            } else if arg.eq_ignore_ascii_case("smoke") {
                "the fast startup and core smoke tests".to_string()
            } else {
                format!("tests matching \"{arg}\"")
            };
            json!({
                "kind": "ask",
                "prompt": format!("Run {scope} using the project test script or runner. Summarize pass/fail results concisely (use a compact chart or table if helpful) and diagnose any failures."),
                "extra": {},
                "shown": text
            })
        }
        "explain" => json!({
            "kind": "ask",
            "prompt": format!("Explain how {} works: entry points, core modules, data and control flow. Be concise and include a ```flow or ```mindmap diagram when clarifying architecture.", if arg.is_empty() { "this app/codebase".to_string() } else { format!("\"{arg}\"") }),
            "extra": {},
            "shown": text
        }),
        "goal" => {
            let al = arg.to_ascii_lowercase();
            if matches!(al.as_str(), "stop" | "clear" | "pause") {
                return json!({ "kind": "stop_only" });
            }
            if arg.is_empty() {
                return json!({ "kind": "draft", "draft": "/goal " });
            }
            let d = arg.bytes().take_while(u8::is_ascii_digit).count();
            if (1..=3).contains(&d) && arg[d..].starts_with(char::is_whitespace) {
                let obj = arg[d..].trim();
                if !obj.is_empty() {
                    let max: u64 = arg[..d].parse().unwrap_or(0);
                    return json!({
                        "kind": "ask",
                        "prompt": obj,
                        "extra": { "goal": { "objective": obj, "max": max } },
                        "shown": text
                    });
                }
            }
            json!({
                "kind": "ask",
                "prompt": arg,
                "extra": { "goal": { "objective": arg, "max": 0 } },
                "shown": text
            })
        }
        "loop" => {
            let al = arg.to_ascii_lowercase();
            if matches!(al.as_str(), "stop" | "off" | "clear") {
                return json!({ "kind": "loop_stop" });
            }
            if arg.is_empty() || al == "status" {
                return json!({ "kind": "loop_status" });
            }
            let cleaned = if arg.len() >= 6
                && arg[..5].eq_ignore_ascii_case("every")
                && arg[5..].starts_with(char::is_whitespace)
            {
                arg[5..].trim_start()
            } else {
                arg
            };
            let sp = cleaned.find(' ');
            let first_iv = sp.map_or(cleaned, |idx| &cleaned[..idx]);
            let parsed_ms = parse_interval(first_iv);
            let prompt = match (sp, parsed_ms > 0) {
                (Some(idx), true) => cleaned[idx + 1..].trim(),
                (None, true) => "",
                _ => cleaned,
            };
            let ms = if parsed_ms > 0 {
                parsed_ms
            } else {
                10 * 60_000
            }
            .clamp(30_000, 24 * 3_600_000);
            if prompt.is_empty() {
                return json!({ "kind": "draft", "draft": format!("/loop {first_iv} ") });
            }
            json!({ "kind": "loop_start", "ms": ms, "prompt": prompt })
        }
        "plugin" => {
            if arg.is_empty() {
                return json!({ "kind": "draft", "draft": "/plugin " });
            }
            let mut parts = arg.splitn(2, char::is_whitespace);
            let pid = parts.next().unwrap_or("").trim();
            let req = parts.next().unwrap_or("").trim();
            let tail = if req.is_empty() {
                "Look at what it provides and report; change nothing yet."
            } else {
                req
            };
            json!({
                "kind": "ask",
                "prompt": format!("Use the plugin tools to work on the installed plugin \"{pid}\". {tail}"),
                "extra": {},
                "shown": text
            })
        }
        "design-creator" => {
            let solo = str_field(p, "work") == "agent";
            json!({ "kind": "ask", "prompt": design_creator_prompt(arg, solo), "extra": {}, "shown": text })
        }
        // These commands name only tools that exist: the Design Studio's skill, scaffold, preview, done,
        // inspect_workspace and decompose_to_ui_kit, and shell/web tools every agent has. (They used to send
        // the model to design_validate, design_component, design_brand_extract, design_preview and
        // design_remotion, which no studio offers any more.)
        "design-system" => {
            if arg.is_empty() {
                return json!({ "kind": "draft", "draft": "/design-system create " });
            }
            let low = arg.to_ascii_lowercase();
            if low.starts_with("validate") && is_boundary_after(&low[8..]) {
                return json!({
                    "kind": "ask",
                    "prompt": "Read the active DESIGN.md and the workspace stylesheets and pages (inspect_workspace first in the Design Studio), audit the token hierarchy (primitive -> semantic -> component), WCAG contrast and the DESIGN.md sections, check the result with preview, and fix or report every gap.",
                    "extra": {},
                    "shown": text
                });
            }
            if low.starts_with("extract") && arg[7..].starts_with(char::is_whitespace) {
                let tgt = arg[7..].trim();
                return json!({
                    "kind": "ask",
                    "prompt": format!("Extract a 3-tier design system (primitive, semantic, component tokens) from: {tgt} (web_fetch a URL; read files you are given; for a known brand load its brand:<slug> reference first). Load the design-system-baton skill, then write DESIGN.md (Google DESIGN.md format), tokens.css with light/dark variables, and a kit showcase page with EDITMODE tweaks; check it with preview and finish with done."),
                    "extra": {},
                    "shown": text
                });
            }
            json!({
                "kind": "ask",
                "prompt": format!("Build a production-grade 3-tier design system (primitive, semantic, component tokens; light/dark tokens.css; DESIGN.md in Google DESIGN.md format; an interactive kit showcase with EDITMODE tweaks). Load the design-system-baton skill first, check the kit with preview and finish with done. Request: {arg}"),
                "extra": {},
                "shown": text
            })
        }
        "component" => {
            if arg.is_empty() {
                return json!({ "kind": "draft", "draft": "/component build " });
            }
            let low = arg.to_ascii_lowercase();
            if low == "list" {
                return json!({
                    "kind": "ask",
                    "prompt": "List the reusable UI components in the workspace (inspect_workspace, or glob for components/ and ui_kits/) and summarize them briefly: name, file, what it is for.",
                    "extra": {},
                    "shown": text
                });
            }
            if low.starts_with("use") && arg[3..].starts_with(char::is_whitespace) {
                let rest = arg[3..].trim();
                return json!({
                    "kind": "ask",
                    "prompt": format!("Find the component in the workspace (or a matching pattern:<id> snippet), integrate it into the entry file, make its tokens match the active DESIGN.md, and check the result with preview. Request: {rest}"),
                    "extra": {},
                    "shown": text
                });
            }
            let brief = if low.starts_with("build") && arg[5..].starts_with(char::is_whitespace) {
                arg[5..].trim()
            } else {
                arg
            };
            json!({
                "kind": "ask",
                "prompt": format!("Design and build a reusable UI component in components/<Name>.jsx (tokens from the active DESIGN.md, every interactive state, data-od-id targets), show it in the entry file, check it with preview (with steps for its states) and finish with done. Brief: {brief}"),
                "extra": {},
                "shown": text
            })
        }
        "brand" => {
            if arg.is_empty() {
                return json!({ "kind": "draft", "draft": "/brand " });
            }
            json!({
                "kind": "ask",
                "prompt": format!("Build the brand kit for: {arg}. Load its brand:<slug> reference if one matches, otherwise research it (web_search, web_fetch). Derive a 10-step accent ramp, tokens.css, an 8-section DESIGN.md and a kit showcase page; check it with preview and finish with done."),
                "extra": {},
                "shown": text
            })
        }
        "preview" => json!({
            "kind": "preview",
            "arg": arg,
            "prompt": format!("Open the main visual deliverable with preview (App.jsx or index.html unless named) and report what it shows and any problems.{}", if arg.is_empty() { String::new() } else { format!(" Target: {arg}") })
        }),
        "remotion" => {
            if arg.is_empty() {
                return json!({ "kind": "draft", "draft": "/remotion " });
            }
            let low = arg.to_ascii_lowercase();
            let prompt = if low == "validate" || low.starts_with("validate ") {
                "Load the remotion-engineering skill and audit the Remotion project against it (frame determinism, inline Composition metadata, no CSS transitions or Math.random, TransitionSeries invariants); run its type check with shell, and fix or report every issue.".to_string()
            } else if low == "studio" || low.starts_with("studio ") {
                "Start Remotion Studio for the project with shell as a background job (npx remotion studio) and report the local preview URL.".to_string()
            } else if low == "render" || low.starts_with("render ") {
                format!("Load the remotion-engineering skill. Type-check the project, render a few QA stills with shell (npx remotion still) and look at them with view_image, then render the final MP4 (npx remotion render) as a background job and report where it is. Request: {arg}")
            } else {
                format!("Load the remotion-engineering skill. Check the workspace for a Remotion project; create or update one (TypeScript, tokens from the active DESIGN.md), write frame-accurate compositions with interpolate(), spring() and <TransitionSeries>, type-check it with shell, and preview or render as asked. Brief: {arg}")
            };
            json!({
                "kind": "ask",
                "prompt": prompt,
                "extra": { "format": "animation" },
                "shown": text
            })
        }
        "skill-creator" => json!({
            "kind": "ask",
            "prompt": skill_creator_prompt(arg),
            "extra": {},
            "shown": text
        }),
        "managers" | "manager" => json!({
            "kind": "managers",
            "arg": arg,
            "prompt": format!("Check available managers with manager_list (and manager_get where relevant). Reuse an existing manager if one fits the request, or build/customize one using manager_save, manager_node, manager_section, and skill_save, then open it with manager_open. User request: {arg}")
        }),
        "design" => {
            if arg.is_empty() {
                return json!({ "kind": "draft", "draft": "/design " });
            }
            let designs = p
                .get("designs")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice);
            let solo = str_field(p, "work") == "agent";
            if let Some((d, rest)) = resolve_design(arg, designs) {
                json!({ "kind": "ask", "prompt": design_prompt(d, &rest, solo), "extra": {}, "shown": text })
            } else {
                json!({ "kind": "draft", "draft": "/design " })
            }
        }
        _ => json!({ "kind": "ask", "prompt": text }),
    }
}

#[must_use]
pub fn menu_list_items(p: &Value) -> Value {
    let kind = str_field(p, "kind");
    let q = str_field(p, "query").to_ascii_lowercase();
    match kind {
        "design" => {
            let Some(arr) = p.get("designs").and_then(Value::as_array) else {
                return json!([{ "key": "loading", "name": "Loading…", "disabled": true }]);
            };
            let mut rows = Vec::new();
            for (i, d) in arr.iter().enumerate() {
                let grp = str_field(d, "group");
                let tag = match grp {
                    "template" => "Slide template",
                    "system" => {
                        let f = str_field(d, "family");
                        if f.is_empty() { "Design system" } else { f }
                    }
                    _ => str_field(d, "style"),
                };
                let name = str_field(d, "name");
                let hay_tags: String = d.get("tags").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" ")).unwrap_or_default();
                let hay = format!("{name} {tag} {} {hay_tags}", str_field(d, "kind")).to_ascii_lowercase();
                if q.is_empty() || hay.contains(&q) {
                    let full_name = if tag.is_empty() { name.to_string() } else { format!("{name} · {tag}") };
                    rows.push(json!({
                        "key": format!("design:{}:{i}", str_field(d, "id")),
                        "name": full_name,
                        "value": name,
                        "image": str_field(d, "image"),
                        "disabled": false,
                    }));
                }
            }
            if rows.is_empty() {
                json!([{ "key": "none", "name": "No matching design", "disabled": true }])
            } else {
                Value::Array(rows)
            }
        }
        "plugin" => {
            let Some(arr) = p.get("plugins").and_then(Value::as_array) else {
                return json!([{ "key": "loading", "name": "Loading…", "disabled": true }]);
            };
            let mut rows = Vec::new();
            for (i, item) in arr.iter().enumerate() {
                let id = str_field(item, "id");
                let pname = str_field(item, "name");
                let disp = if pname.is_empty() { id } else { pname };
                if q.is_empty() || disp.to_ascii_lowercase().contains(&q) || id.to_ascii_lowercase().contains(&q) {
                    let has_mcp = item.get("capabilities").and_then(Value::as_array).is_some_and(|c| c.iter().any(|v| v.as_str() == Some("mcp")));
                    rows.push(json!({
                        "key": format!("plugin:{id}:{i}"),
                        "name": if has_mcp { format!("{disp} · MCP") } else { disp.to_string() },
                        "id": id,
                        "disabled": false,
                    }));
                }
            }
            if rows.is_empty() {
                json!([{ "key": "none", "name": "No matching plugin", "disabled": true }])
            } else {
                Value::Array(rows)
            }
        }
        _ => Value::Array(Vec::new()),
    }
}

#[must_use]
pub fn mode_action_plan(p: &Value) -> Value {
    let arg = str_field(p, "arg").trim().to_ascii_lowercase();
    let caps = p.get("caps").unwrap_or(&Value::Null);
    let cap_sub = caps.get("subagents").and_then(Value::as_bool).unwrap_or(true);
    let cap_brain = caps.get("brain").and_then(Value::as_bool).unwrap_or(true);
    let incog = p.get("incognito").and_then(Value::as_bool).unwrap_or(false);
    let work = str_field(p, "work");
    let access = str_field(p, "access");
    let brain = p.get("brain").and_then(Value::as_bool).unwrap_or(false);

    if arg.is_empty() {
        let mut secs = Vec::new();
        if cap_sub {
            secs.push(json!({
                "label": "Work",
                "opts": [
                    { "val": "team", "txt": "Subagents", "on": work == "subagents", "off": incog },
                    { "val": "agent", "txt": "Solo agent", "on": work == "agent", "off": false },
                ]
            }));
        }
        secs.push(json!({
            "label": "Access",
            "opts": [
                { "val": "turbo", "txt": "Turbo (auto-run)", "on": access == "turbo", "off": false },
                { "val": "ask", "txt": "Ask shell", "on": access == "ask", "off": false },
            ]
        }));
        if cap_brain {
            secs.push(json!({
                "label": "Brain vault",
                "opts": [
                    { "val": "brain on", "txt": "On", "on": brain, "off": false },
                    { "val": "brain off", "txt": "Off", "on": !brain, "off": false },
                ]
            }));
        }
        return json!({ "kind": "pills", "sections": secs });
    }

    let cleaned = arg.replace(',', " ");
    let tokens: Vec<&str> = cleaned.split_whitespace().collect();
    let mut actions = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        let t = tokens[i];
        match t {
            "team" | "subagents" => actions.push(json!({ "op": "work", "val": "subagents" })),
            "agent" | "solo" => actions.push(json!({ "op": "work", "val": "agent" })),
            "brain" => {
                let next = tokens.get(i + 1).copied();
                let mode = match next {
                    Some("on") => { i += 1; "on" }
                    Some("off") => { i += 1; "off" }
                    _ => "toggle",
                };
                actions.push(json!({ "op": "brain", "val": mode }));
            }
            "turbo" | "ask" => actions.push(json!({ "op": "access", "val": t })),
            other => return json!({ "kind": "error", "unknown": other }),
        }
        i += 1;
    }
    json!({ "kind": "apply", "actions": actions })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys_for(studio: &str) -> Vec<String> {
        available_commands(&json!({ "studio": studio }))
            .into_iter()
            .filter_map(|v| v.get("key").and_then(Value::as_str).map(ToString::to_string))
            .collect()
    }

    #[test]
    fn studio_command_scoping_blocks_irrelevant_commands() {
        let content = keys_for("content");
        assert!(content.contains(&"goal".to_string()));
        assert!(content.contains(&"plan".to_string()));
        assert!(content.contains(&"help".to_string()));
        for forbidden in [
            "remotion", "design", "design-system", "component", "brand", "preview",
            "review", "debug", "test", "explain", "commit", "managers", "plugin",
            "skill-creator", "loop", "schedule", "mode",
        ] {
            assert!(!content.contains(&forbidden.to_string()), "content should not expose /{forbidden}");
        }

        let trader = keys_for("trader");
        assert!(trader.contains(&"loop".to_string()));
        assert!(trader.contains(&"schedule".to_string()));
        for forbidden in [
            "remotion", "design", "design-system", "component", "brand", "preview",
            "review", "debug", "test", "explain", "commit", "managers", "plugin",
            "skill-creator", "mode",
        ] {
            assert!(!trader.contains(&forbidden.to_string()), "trader should not expose /{forbidden}");
        }

        let design = keys_for("design");
        assert!(design.contains(&"remotion".to_string()));
        assert!(design.contains(&"design-system".to_string()));
        assert!(design.contains(&"component".to_string()));
        assert!(!design.contains(&"commit".to_string()));
        assert!(!design.contains(&"review".to_string()));
        assert!(!design.contains(&"managers".to_string()));

        let sc = keys_for("skillcreator");
        assert!(sc.contains(&"skill-creator".to_string()));
        assert!(!sc.contains(&"remotion".to_string()));
        assert!(!sc.contains(&"commit".to_string()));

        let base = keys_for("base");
        assert!(base.contains(&"commit".to_string()));
        assert!(base.contains(&"managers".to_string()));
        assert!(base.contains(&"design".to_string()));
        assert!(!base.contains(&"remotion".to_string()));
        assert!(!base.contains(&"component".to_string()));
        assert!(!base.contains(&"preview".to_string()));

        // Routing a forbidden command in trader/content falls back to plain ask
        let r_trader = route_command(&json!({ "text": "/remotion init test", "studio": "trader" }));
        assert_eq!(r_trader["kind"], "ask");
        assert_eq!(r_trader["prompt"], "/remotion init test");

        let r_content = route_command(&json!({ "text": "/commit fix", "studio": "content" }));
        assert_eq!(r_content["kind"], "ask");
        assert_eq!(r_content["prompt"], "/commit fix");
    }
}
