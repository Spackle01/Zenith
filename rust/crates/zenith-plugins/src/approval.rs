//! Plugin & MCP server installation approval dialog copy (`app/plugin-approval.cjs`).

use serde_json::{Value, json};
use std::fmt::Write as _;

fn format_kind(kind: &str) -> Option<&'static str> {
    match kind {
        "zenith" => Some("Zenith plugin"),
        "dsh" => Some("DeepSeek Harness plugin"),
        "claude" => Some("Claude Code plugin"),
        "skill" => Some("Agent skill"),
        _ => None,
    }
}

fn adds_label(cap: &str) -> &str {
    match cap {
        "mcp-servers" => "MCP servers",
        "hooks" => "commands that run on tool calls and messages",
        "provider" => "a model provider",
        other => other,
    }
}

fn hook_when(h: &Value) -> String {
    let event = h.get("event").and_then(Value::as_str).unwrap_or("");
    let matcher = h.get("matcher").and_then(Value::as_str).unwrap_or("");
    match event {
        "UserPromptSubmit" => "each time you send a message (it can refuse the message)".to_string(),
        "Stop" => "when the lead agent has finished an answer (it can send the agent back to work)".to_string(),
        "SessionStart" => "when a conversation starts".to_string(),
        "SubagentStop" => "when a manager or worker has finished (it can send the agent back to work)".to_string(),
        "Notification" => "when Zenith asks you something, such as a permission".to_string(),
        "PreCompact" => "before a conversation is summed up".to_string(),
        "PostToolUseFailure" => {
            let target = if !matcher.is_empty() && matcher != "*" {
                format!("the tools {matcher}")
            } else {
                "any tool".to_string()
            };
            format!("after {target} failed")
        }
        "TeammateIdle" => "when a manager or worker is about to stop (it can keep the agent working)".to_string(),
        "TaskCompleted" => "when an agent ticks a step off as completed (it can refuse)".to_string(),
        "SessionEnd" => "when a conversation ends (a new chat, or Zenith closing)".to_string(),
        "PermissionRequest" => "before you are asked to allow a command (it can answer for you: allow or refuse)".to_string(),
        _ => {
            let tools = if !matcher.is_empty() && matcher != "*" {
                format!("the tools {matcher}")
            } else {
                "every tool".to_string()
            };
            if event == "PreToolUse" {
                format!("before {tools} (it can refuse or change the call)")
            } else {
                format!("after {tools}")
            }
        }
    }
}

fn str_val(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    }
}

/// Build `{ title, message, detail, confirm }` for the plugin/MCP installation confirmation dialog.
#[must_use]
#[allow(clippy::too_many_lines)]
pub fn describe(info: &Value) -> Value {
    let mut facts: Vec<String> = Vec::new();
    if let Some(repo) = info.get("repository").filter(|v| !v.is_null() && *v != false && *v != "") {
        let mut line = str_val(Some(repo));
        if let Some(folder) = info
            .get("source")
            .and_then(|s| s.get("folder"))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            let _ = write!(line, " \u{00b7} {folder}");
        }
        facts.push(line);
    }
    if let Some(ver) = info.get("version").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        let mut line = format!("Version {ver}");
        if let Some(commit) = info.get("commit").filter(|v| !v.is_null() && *v != false && *v != "") {
            let short: String = str_val(Some(commit)).chars().take(7).collect();
            if !short.is_empty() {
                let _ = write!(line, " \u{00b7} {short}");
            }
        }
        facts.push(line);
    }

    let mcp = info.get("mcp").filter(|v| v.is_object());
    let arg_text = mcp
        .and_then(|m| m.get("args"))
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty())
        .map(|a| {
            format!(
                " {}",
                a.iter()
                    .map(|v| str_val(Some(v)))
                    .collect::<Vec<_>>()
                    .join(" ")
            )
        })
        .unwrap_or_default();
    let remote = mcp
        .and_then(|m| m.get("url"))
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty());

    if remote {
        let url = mcp
            .and_then(|m| m.get("url"))
            .and_then(Value::as_str)
            .unwrap_or("");
        facts.push(format!("MCP server: connects to {url}"));
        let names: Vec<&str> = mcp
            .and_then(|m| m.get("headers"))
            .and_then(Value::as_object)
            .map(|o| o.keys().map(String::as_str).collect())
            .unwrap_or_default();
        if !names.is_empty() {
            facts.push(format!("Sends the headers: {}", names.join(", ")));
        }
        if !names.iter().any(|n| n.eq_ignore_ascii_case("authorization")) {
            facts.push("If the server asks for a sign-in, it opens in your browser; the sign-in is kept encrypted on this computer".to_string());
        }
    } else if let Some(cmd) = mcp
        .and_then(|m| m.get("command"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        facts.push(format!("MCP server: runs {cmd}{arg_text}"));
        if let Some(cwd) = mcp
            .and_then(|m| m.get("cwd"))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            facts.push(format!("In the folder: {cwd}"));
        }
        let names: Vec<&str> = mcp
            .and_then(|m| m.get("env"))
            .and_then(Value::as_object)
            .map(|o| o.keys().map(String::as_str).collect())
            .unwrap_or_default();
        if !names.is_empty() {
            facts.push(format!("Given the environment variables: {}", names.join(", ")));
        }
    } else if let Some(m) = mcp {
        let pkg = str_val(m.get("package"));
        let ver = m
            .get("version")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(|v| format!("@{v}"))
            .unwrap_or_default();
        facts.push(format!("MCP server: runs npx -y {pkg}{ver}{arg_text}"));
    }

    if let Some(kind) = info.get("kind").and_then(Value::as_str).and_then(format_kind) {
        facts.push(format!("Format: {kind}"));
    }
    if let Some(caps) = info.get("capabilities").and_then(Value::as_array) {
        let filtered: Vec<&str> = caps
            .iter()
            .filter_map(Value::as_str)
            .filter(|&c| c != "mcp")
            .map(adds_label)
            .collect();
        if !filtered.is_empty() {
            facts.push(format!("Adds: {}", filtered.join(", ")));
        }
    }
    if let Some(counts) = info.get("counts").and_then(Value::as_object) {
        let mut parts = Vec::new();
        for (k, lbl) in [("skills", "skills"), ("commands", "commands"), ("agents", "agents")] {
            if let Some(n) = counts.get(k).and_then(Value::as_u64).filter(|&n| n > 0) {
                parts.push(format!("{n} {lbl}"));
            }
        }
        if !parts.is_empty() {
            facts.push(format!("Contains: {}", parts.join(", ")));
        }
    }
    let hooks = info
        .get("hooks")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    for h in hooks.iter().take(6) {
        let when = hook_when(h);
        if let Some(kind) = h.get("kind").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            let prefix = if kind == "agent" {
                "Has the model check, with the read-only tools, "
            } else {
                "Asks the model "
            };
            let prompt = str_val(h.get("prompt"));
            facts.push(format!("{prefix}{when}: {prompt}"));
        } else {
            let cmd = str_val(h.get("command"));
            facts.push(format!("Runs this command {when}: {cmd}"));
        }
    }
    if hooks.len() > 6 {
        facts.push(format!(
            "\u{2026} and {} more commands that run on tool calls and messages.",
            hooks.len() - 6
        ));
    }
    if let Some(servers) = info.get("servers").and_then(Value::as_array) {
        for sv in servers.iter().take(6) {
            if let Some(url) = sv.get("url").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                let hdrs = sv
                    .get("headers")
                    .and_then(Value::as_array)
                    .filter(|a| !a.is_empty())
                    .map(|a| {
                        format!(
                            " (sends the headers: {})",
                            a.iter()
                                .map(|v| str_val(Some(v)))
                                .collect::<Vec<_>>()
                                .join(", ")
                        )
                    })
                    .unwrap_or_default();
                facts.push(format!("Connects to {url}{hdrs}"));
            } else {
                let cmd = str_val(sv.get("command"));
                facts.push(format!("Starts this program: {cmd}"));
            }
        }
    }
    if info.get("requiresDependencies").and_then(Value::as_bool) == Some(true) {
        let deps: Vec<&str> = info
            .get("dependencies")
            .and_then(Value::as_object)
            .map(|o| o.keys().map(String::as_str).collect())
            .unwrap_or_default();
        facts.push(format!("Installs npm dependencies: {}", deps.join(", ")));
    }
    let notes = info
        .get("notes")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    for note in notes.iter().take(6) {
        facts.push(format!("Not available in Zenith: {}", str_val(Some(note))));
    }
    if notes.len() > 6 {
        facts.push(format!(
            "\u{2026} and {} more things Zenith cannot do of it.",
            notes.len() - 6
        ));
    }

    let warning = if remote {
        "This adds tools from a server on the network: whatever your agents pass to its tools is sent to it, and what it returns is read by your agents as if it were true. Only connect servers you trust.".to_string()
    } else if let Some(m) = mcp {
        let how = if m
            .get("command")
            .and_then(Value::as_str)
            .is_some_and(|s| !s.is_empty())
        {
            "this program"
        } else {
            "it with Node/npx"
        };
        format!(
            "This adds tools from an external MCP server: Zenith runs {how} on this computer, with your access. Only connect servers you trust."
        )
    } else if info.get("runsCode").and_then(Value::as_bool) == Some(false) {
        "This plugin adds instructions and roles for your agents and runs no code of its own. Agents follow what it says, so install it only from a source you trust.".to_string()
    } else {
        "Plugins run code with access to your computer and may change Zenith\u{2019}s appearance and agent behaviour. Install only from a source you trust. Dependency lifecycle scripts are not run.".to_string()
    };

    let name = info
        .get("name")
        .or_else(|| info.get("id"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or("this plugin");
    let is_mcp = mcp.is_some();
    json!({
        "title": if is_mcp { "Connect MCP server?" } else { "Install plugin?" },
        "message": format!("{}{name}?", if is_mcp { "Connect " } else { "Trust and install " }),
        "detail": format!("{}\n\n{warning}", facts.join("\n")),
        "confirm": if is_mcp { "Connect" } else { "Trust & install" },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn describes_remote_mcp_and_skill_plugins() {
        let mcp = describe(&json!({
            "name": "Linear",
            "mcp": { "url": "https://mcp.linear.app", "headers": { "X-Team": "1" } }
        }));
        assert_eq!(mcp["title"], "Connect MCP server?");
        assert!(mcp["detail"].as_str().unwrap_or("").contains("opens in your browser"));

        let skill = describe(&json!({
            "name": "My Skill",
            "kind": "skill",
            "runsCode": false,
            "counts": { "skills": 2 },
            "hooks": [{ "event": "PreToolUse", "matcher": "write", "command": "echo ok" }]
        }));
        assert_eq!(skill["title"], "Install plugin?");
        assert!(skill["detail"].as_str().unwrap_or("").contains("runs no code"));
        assert!(skill["detail"].as_str().unwrap_or("").contains("before the tools write"));
    }
}
