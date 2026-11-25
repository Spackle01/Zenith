//! Pure chat message cleaning, effort normalization, model sanitization, and reminder formatting
//! backing `app/chat.cjs`.

use serde_json::{Value, json};

const MAX_PER_MESSAGE: usize = 8;

/// Keep up to 60 valid non-empty user/assistant chat messages and bounded attachment paths.
pub fn clean_messages(list: &[Value]) -> Vec<Value> {
    let filtered: Vec<&Value> = list
        .iter()
        .filter(|m| {
            let role = m.get("role").and_then(Value::as_str).unwrap_or("");
            let content = m.get("content").and_then(Value::as_str).unwrap_or("");
            (role == "user" || role == "assistant") && !content.trim().is_empty()
        })
        .collect();
    let start = filtered.len().saturating_sub(60);
    filtered[start..]
        .iter()
        .map(|m| {
            let role = m.get("role").and_then(Value::as_str).unwrap_or("");
            let content: String = m
                .get("content")
                .and_then(Value::as_str)
                .unwrap_or("")
                .chars()
                .take(40_000)
                .collect();
            let mut obj = serde_json::Map::new();
            obj.insert("role".to_string(), json!(role));
            obj.insert("content".to_string(), json!(content));
            if role == "user"
                && let Some(atts) = m.get("attachments").and_then(Value::as_array)
                && !atts.is_empty()
            {
                let cleaned_atts: Vec<Value> = atts
                    .iter()
                    .take(MAX_PER_MESSAGE)
                    .filter_map(|a| {
                        let p: String = a
                            .get("path")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .chars()
                            .take(600)
                            .collect();
                        if p.is_empty() {
                            None
                        } else {
                            Some(json!({ "path": p }))
                        }
                    })
                    .collect();
                if !cleaned_atts.is_empty() {
                    obj.insert("attachments".to_string(), Value::Array(cleaned_atts));
                }
            }
            Value::Object(obj)
        })
        .collect()
}

/// Normalize a UI-supplied model reference for safe main-process usage and persistence.
pub fn clean_model(m: &Value) -> Option<Value> {
    let id = m.get("id").and_then(Value::as_str)?;
    let group = m.get("group").cloned().unwrap_or(Value::Null);
    let provider = m.get("provider").cloned().unwrap_or(Value::Null);
    let name: String = m
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or(id)
        .chars()
        .take(80)
        .collect();
    Some(json!({
        "group": group,
        "provider": provider,
        "id": id,
        "name": name,
    }))
}

/// Normalize prompt bar effort strings (`"Extra"` -> `"xhigh"`, etc.).
pub fn map_effort(want: &str) -> &'static str {
    match want {
        "Low" | "low" => "low",
        "Medium" | "medium" => "medium",
        "Extra" | "xhigh" => "xhigh",
        "Max" | "max" => "max",
        _ => "high",
    }
}

/// Format goal continuation / stop-hook reminder prompts cleanly.
pub fn build_turn_note(kind: &str, objective: &str, round: u32, max: u32, reason: &str) -> String {
    match kind {
        "goal_round" => format!(
            "Goal check ({round}/{max}): your objective is still active: {objective}. Continue working toward it, or call goal_update once verified complete or blocked."
        ),
        "hook_stop" => reason.to_string(),
        _ => String::new(),
    }
}

fn is_valid_session_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn extract_design_hint(latest: &str, design_format: &str) -> Option<String> {
    let re_cmd = regex::Regex::new(r#"(?i)/design-system\s+(?:create\s+)?["']?([^"'\n\u{2014}]+)["']?"#)
        .expect("cmd regex");
    let re_named = regex::Regex::new(r#"(?i)named\s+["']([^"'\n]+)["']"#).expect("named regex");
    let re_wants = regex::Regex::new(
        r"(?i)^/(?:design-system|brand|design-creator|component)\b|Create a complete, custom Design System",
    )
    .expect("wants regex");

    let wants_build = !design_format.is_empty() || re_wants.is_match(latest);
    if !wants_build {
        return None;
    }
    let from_cmd = re_cmd
        .captures(latest)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .filter(|s| !s.is_empty());
    let from_named = re_named
        .captures(latest)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .filter(|s| !s.is_empty());
    let fallback = if design_format.is_empty() {
        "Design System".to_string()
    } else {
        let mut chars = design_format.chars();
        match chars.next() {
            Some(first) => format!("{}{} Project", first.to_uppercase(), chars.as_str()),
            None => "Design System".to_string(),
        }
    };
    Some(from_cmd.or(from_named).unwrap_or(fallback))
}

fn parse_goal_arg(req: &Value) -> Option<Value> {
    let goal_obj = req.get("goal")?;
    let obj_raw = goal_obj
        .get("objective")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?;
    let objective: String = obj_raw.chars().take(4000).collect();
    let max = goal_obj
        .get("max")
        .and_then(Value::as_u64)
        .unwrap_or(40)
        .clamp(1, 200);
    Some(json!({ "objective": objective, "max": max }))
}

fn build_skill_query(design_format: &str, msgs: &[Value]) -> (bool, String) {
    let re_plugins = regex::Regex::new(r"(?i)\b(?:plugins?|mcp)\b|/plugin").expect("plugins re");
    let wants_plugins = msgs.iter().any(|m| {
        m.get("content")
            .and_then(Value::as_str)
            .is_some_and(|s| re_plugins.is_match(s))
    });
    let mut q_parts = Vec::new();
    if !design_format.is_empty() {
        q_parts.push(design_format);
    }
    for m in &msgs[msgs.len().saturating_sub(2)..] {
        if let Some(c) = m.get("content").and_then(Value::as_str)
            && !c.is_empty()
        {
            q_parts.push(c);
        }
    }
    (wants_plugins, q_parts.join(" ").chars().take(800).collect())
}

/// Prepare normalized chat send flags, session id, goal parameters, and prompt options.
#[must_use]
pub fn prep_send(params: &Value) -> Value {
    let req = params.get("req").unwrap_or(&Value::Null);
    let studio_id = params.get("studioId").and_then(Value::as_str).unwrap_or("base");
    let studio_caps = params.get("studioCaps").unwrap_or(&Value::Null);
    let has_root = params.get("hasRoot").and_then(Value::as_bool).unwrap_or(false);
    let has_decision = params.get("hasDecision").and_then(Value::as_bool).unwrap_or(false);
    let req_id = params.get("reqId").and_then(Value::as_str).unwrap_or("");
    let model_name = params.get("modelName").and_then(Value::as_str).unwrap_or("");
    let msgs = params.get("messages").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);

    let goal = parse_goal_arg(req);
    let mode = req.get("mode").and_then(Value::as_str).unwrap_or("");
    let planning = (mode == "plan" || mode == "report") && goal.is_none();
    let cap_sub = studio_caps.get("subagents").and_then(Value::as_bool).unwrap_or(false);
    let cap_incog = studio_caps.get("incognito").and_then(Value::as_bool).unwrap_or(false);
    let cap_brain = studio_caps.get("brain").and_then(Value::as_bool).unwrap_or(false);
    let incognito = cap_incog && req.get("incognito").and_then(Value::as_bool) == Some(true);
    let solo = !cap_sub || incognito || req.get("work").and_then(Value::as_str) == Some("agent");
    let brain_on = cap_brain && req.get("brain").and_then(Value::as_bool) == Some(true);

    let raw_fmt = req.get("designFormat").and_then(Value::as_str).unwrap_or("");
    let design_format = if matches!(raw_fmt.to_ascii_lowercase().as_str(), "slides" | "website" | "animation" | "document") {
        raw_fmt.to_ascii_lowercase()
    } else {
        String::new()
    };
    let latest = msgs.last().and_then(|m| m.get("content")).and_then(Value::as_str).unwrap_or("");
    let is_auto = req.get("automation").and_then(Value::as_bool) == Some(true);
    let project_hint = if studio_id == "design" && !planning && !has_root && !is_auto {
        extract_design_hint(latest, &design_format)
    } else {
        None
    };
    let (wants_plugins, skill_query) = build_skill_query(&design_format, msgs);
    let session = req.get("session").and_then(Value::as_str).filter(|s| is_valid_session_id(s)).unwrap_or(req_id).to_string();
    let effort_want = map_effort(req.get("effort").and_then(Value::as_str).unwrap_or("high"));

    json!({
        "goal": goal,
        "planning": planning,
        "incognito": incognito,
        "solo": solo,
        "brainOn": brain_on,
        "designFormat": design_format,
        "projectHint": project_hint,
        "session": session,
        "effortWant": effort_want,
        "opts": {
            "studio": studio_id,
            "format": design_format,
            "plan": planning,
            "report": mode == "report",
            "goal": goal.is_some(),
            "solo": solo,
            "soloModel": model_name,
            "decision": has_decision && !planning,
            "grant": has_decision && !solo && !planning,
            "brain": brain_on,
            "plugins": wants_plugins,
            "skillQuery": skill_query,
        }
    })
}

/// Format follow-up brain/todo/talk nudges after the main agent turn matching `prompts.cjs`.
#[must_use]
pub fn follow_up_nudges(params: &Value) -> Option<Value> {
    use std::fmt::Write as _;
    let work = params.get("work").and_then(Value::as_u64).unwrap_or(0);
    let wrote = params.get("wrote").and_then(Value::as_u64).unwrap_or(0);
    let open_tasks = params.get("openTasks").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
    let asked = params.get("asked").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);

    let mut owned: Vec<String> = Vec::new();
    if work >= 4 && wrote == 0 {
        owned.push(
            "Brain checkpoint: real work, no brain write. Before finishing, record reusable decisions and reasons, verified facts, working commands and gotchas; one linked brain_write per thing. Do not answer the user again."
                .to_string(),
        );
    }
    let has_open = !open_tasks.is_empty();
    let has_asked = !asked.is_empty();
    if has_open {
        let mut out = String::from("Task list checkpoint: open items in the brain:\n");
        for t in open_tasks.iter().take(12) {
            if let Some(s) = t.as_str() {
                let _ = writeln!(out, "- {s}");
            } else {
                let id = t["id"].as_str().unwrap_or("");
                let text: String = t["text"]
                    .as_str()
                    .unwrap_or("")
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .chars()
                    .take(120)
                    .collect();
                let file = t["file"].as_str().unwrap_or("");
                let _ = writeln!(out, "- {id} {text} ({file})");
            }
        }
        out.push_str("Use brain_task: done with result, block with reason, or drop if unnecessary. Do skipped work that remains necessary. Do not answer the user again.");
        owned.push(out);
    }
    if has_asked {
        let mut out = String::from("Talk checkpoint: unanswered team questions in the brain:\n");
        for q in asked.iter().take(8) {
            if let Some(s) = q.as_str() {
                let _ = writeln!(out, "- {s}");
            } else {
                let name = q["name"].as_str().unwrap_or("");
                let from = q["from"].as_str().unwrap_or("");
                let text: String = q["text"]
                    .as_str()
                    .unwrap_or("")
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .chars()
                    .take(140)
                    .collect();
                let _ = writeln!(out, "- [[{name}]] {from}: {text}");
            }
        }
        out.push_str("Answer in each brain_talk thread (same topic; decide: true if others build on it), or say why you cannot. Do not answer the user again.");
        owned.push(out);
    }
    if owned.is_empty() {
        return None;
    }
    let label = if owned.len() > 1 || has_open {
        "Closing the task list"
    } else if has_asked && work == 0 {
        "Answering the team"
    } else {
        "Writing to the brain"
    };
    Some(json!({ "nudge": owned.join("\n\n"), "label": label }))
}
