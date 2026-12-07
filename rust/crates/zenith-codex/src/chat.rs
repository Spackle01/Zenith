//! Pure chat message cleaning, effort normalization, model sanitization, and reminder formatting
//! backing `app/chat.cjs`.

use serde_json::{Value, json};

const MAX_PER_MESSAGE: usize = 8;

/// Select the last prior user message when the new turn follows an assistant answer.
fn continuation_anchor(messages: &[Value]) -> Option<&str> {
    let (_, prior) = messages.split_last()?;
    if prior.last()?["role"].as_str() != Some("assistant") {
        return None;
    }
    prior
        .iter()
        .rev()
        .find(|m| m["role"].as_str() == Some("user"))?["content"]
        .as_str()
}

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

/// Which optional tool groups the conversation asks for. Each flag scans every message, so once on it stays on
/// for the rest of the conversation: the tool list only grows, and the prompt cache breaks at most once per group.
#[allow(clippy::struct_excessive_bools)] // independent switches, one per tool group
struct Scope {
    plugins: bool,
    managers: bool,
    design: bool,
    browser: bool,
    skills: bool,
    portions: bool,
    web: bool,
    web_research: bool,
    fonts: bool,
    video: bool,
    query: String,
}

fn extract_explicit_commands(latest: &str) -> Vec<String> {
    let re_cmd = regex::Regex::new(
        r"(?i)(?:^|\s)(/(?:design|brand|component|plugin|managers?|skill-creator|font))\b",
    )
    .expect("explicit cmd re");
    let mut out = Vec::new();
    for cap in re_cmd.captures_iter(latest) {
        if let Some(m) = cap.get(1) {
            let cmd = m.as_str().to_ascii_lowercase();
            if !out.contains(&cmd) {
                out.push(cmd);
            }
        }
    }
    out
}

fn build_skill_query(design_format: &str, msgs: &[Value]) -> Scope {
    let re_plugins = regex::Regex::new(r"(?i)\b(?:plugins?|mcp)\b|/plugin").expect("plugins re");
    let re_managers =
        regex::Regex::new(r"(?i)\b(?:managers?|presets?|node\s+graph)\b|/managers?").expect("managers re");
    let re_design =
        regex::Regex::new(r"(?i)/design\b|/brand\b|/component\b|\bdesign\s+(?:system|guide|tokens?|style)\b|\bstyle\s+guide\b")
            .expect("design re");
    // The browser_* set is for using real pages (open, click, fill, read). Building a website, form or login page
    // is not that: page_check/page_audit verify a build, and browser_open stays gated unless browser work is needed.
    let re_browser = regex::Regex::new(
        r"(?i)https?://|\b(?:www\.|localhost|127\.0\.0\.1|browser|click|navigate|scrape|screenshot)\b|\b(?:log|sign)\s*in\s*to\b|\bfill\s+(?:in|out)\b",
    )
    .expect("browser re");
    let mut wants_plugins = false;
    let mut wants_managers = false;
    let mut wants_design = !design_format.is_empty();
    let mut wants_browser = false;
    // skill_save is offered only when the conversation is about skills (/skill-creator, "save this as a skill").
    let re_skills = regex::Regex::new(r"(?i)\bskills?\b|skill-creator|skill\.md").expect("skills re");
    let mut wants_skills = false;
    // team_portions (the same work on many existing items) only when the conversation sounds like such a job;
    // generous on purpose: a false hit costs one tool definition, a miss costs the job its right tool.
    let re_portions = regex::Regex::new(
        r"(?i)\b(?:each|every|batch|bulk|dataset|portions?|caption\w*|tag(?:s|ging)?|label\w*|classif\w*|categori[sz]\w*|translat\w*|transcri\w*|annotat\w*|renam\w*|resiz\w*|convert\w*|jede[nrms]?|alle|übersetz\w*|beschrift\w*)\b|\b\d{2,}\s+(?:\w+\s+)?\w+s\b",
    )
    .expect("portions re");
    let mut wants_portions = false;
    // page_check/page_audit (556 tokens) for work on pages; the harness also turns them on once an agent writes
    // a page or stylesheet, so a build that never said "page" still gets them before it needs to check one.
    let re_web = regex::Regex::new(
        r"(?i)\.(?:html?|css|jsx|tsx|vue|svelte)\b|\b(?:html|css|web\w*|sites?|pages?|landing|front-?end|ui|ux|layouts?|components?|buttons?|forms?|dashboards?|slides?|decks?|presentations?|games?|canvas|svg|three(?:\.js)?|webgl|3d|charts?|animat\w*|react|vue|svelte|vite|next\.?js|tailwind|browser|localhost|https?|responsive|mobile|apps?|screens?|seiten?|webseiten?|spiele?|folien|präsentation\w*|oberfläche\w*)\b",
    )
    .expect("web re");
    let mut wants_web = !design_format.is_empty();
    let re_web_research = regex::Regex::new(
        r"(?i)https?://|\b(?:web\s*search|search\s+the\s+web|research|lookup|look\s+up|fetch|github|docs|documentation|best\s+practices|wikimedia|reference\s+image|scout)\b",
    )
    .expect("web research re");
    let mut wants_web_research = false;
    // design_font (1,095 tokens) and design_remotion (767) are Design Studio specialists; reading a skill that
    // names one also turns it on (harness unlock), so a poster that ends up needing a font still gets it.
    let re_fonts = regex::Regex::new(
        r"(?i)/font\b|\b(?:fonts?|typefaces?|typo\w*|glyphs?|letter(?:ing|forms?)|alphabets?|ttf|otf|woff2?|schrift\w*)\b",
    )
    .expect("fonts re");
    let mut wants_fonts = false;
    let re_video = regex::Regex::new(
        r"(?i)\b(?:videos?|remotion|mp4|webm|prores|films?|reels?|clips?|trailers?|motion|animat\w*|render\w*|frames?|intro|outro|kinetic)\b",
    )
    .expect("video re");
    let mut wants_video = design_format == "animation";
    for m in msgs {
        if let Some(s) = m.get("content").and_then(Value::as_str) {
            if !wants_plugins && re_plugins.is_match(s) {
                wants_plugins = true;
            }
            if !wants_managers && re_managers.is_match(s) {
                wants_managers = true;
            }
            if !wants_design && re_design.is_match(s) {
                wants_design = true;
            }
            if !wants_browser && re_browser.is_match(s) {
                wants_browser = true;
            }
            if !wants_skills && re_skills.is_match(s) {
                wants_skills = true;
            }
            if !wants_portions && re_portions.is_match(s) {
                wants_portions = true;
            }
            if !wants_web && re_web.is_match(s) {
                wants_web = true;
            }
            if !wants_web_research && re_web_research.is_match(s) {
                wants_web_research = true;
            }
            if !wants_fonts && re_fonts.is_match(s) {
                wants_fonts = true;
            }
            if !wants_video && re_video.is_match(s) {
                wants_video = true;
            }
        }
    }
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
    Scope {
        plugins: wants_plugins,
        managers: wants_managers,
        design: wants_design,
        browser: wants_browser,
        skills: wants_skills,
        portions: wants_portions,
        web: wants_web,
        web_research: wants_web_research,
        fonts: wants_fonts,
        video: wants_video,
        query: q_parts.join(" ").chars().take(800).collect(),
    }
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
    let scope = build_skill_query(&design_format, msgs);
    let explicit_commands = extract_explicit_commands(latest);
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
        "continuationAnchor": continuation_anchor(msgs),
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
            "hasDecision": has_decision,
            "grant": has_decision && !solo && !planning,
            "brain": brain_on,
            "scoped": true,
            "explicitCommands": explicit_commands,
            "plugins": scope.plugins,
            "managers": scope.managers,
            "design": scope.design,
            "browser": scope.browser,
            "skills": scope.skills,
            "portions": scope.portions,
            "web": scope.web,
            "webResearch": scope.web_research,
            "fonts": scope.fonts,
            "video": scope.video,
            "skillQuery": scope.query,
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

/// Assemble the user turn input string and CLI resume input for `chat.cjs` `send()`.
#[must_use]
pub fn assemble_send_input(p: &Value) -> Value {
    let latest = p.get("latest").and_then(Value::as_str).unwrap_or("");
    let with_files = p.get("withFiles").and_then(Value::as_str).unwrap_or("");
    let mut input = format!("{latest}{with_files}");

    let pb = p.get("projectBrief").and_then(Value::as_str).unwrap_or("");
    let wm = p.get("workspaceMap").and_then(Value::as_str).unwrap_or("");
    if !pb.is_empty() || !wm.is_empty() {
        let mut overview = Vec::new();
        if !pb.is_empty() {
            overview.push(pb);
        }
        if !wm.is_empty() {
            overview.push(wm);
        }
        input.push_str("\n\n[Workspace overview]\n");
        input.push_str(&overview.join("\n"));
    }

    for key in ["stateNote", "teamRestoredNote"] {
        if let Some(s) = p.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()) {
            input.push_str("\n\n");
            input.push_str(s);
        }
    }
    if let Some(hc) = p
        .get("hookContext")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        input.push_str("\n\nFrom a plugin hook, with the message:\n");
        input.push_str(hc);
    }
    if let Some(sc) = p
        .get("sessionStartContext")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        input.push_str("\n\nFrom a plugin hook, at the start of the conversation:\n");
        input.push_str(sc);
    }
    if let Some(rn) = p
        .get("resumedNote")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        input.push_str("\n\n");
        input.push_str(rn);
        if let Some(mw) = p
            .get("meanwhile")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            input.push_str("\n\n");
            input.push_str(mw);
        }
    }
    if let Some(gr) = p
        .get("goalRoundNote")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        input.push_str("\n\n");
        input.push_str(gr);
    }

    json!({ "input": input })
}

/// Build the CLI resume input after `messageWithPictures` completes.
#[must_use]
pub fn build_resume_input(p: &Value) -> String {
    let continued = p.get("continued").and_then(Value::as_bool).unwrap_or(false);
    if !continued {
        return String::new();
    }
    let cli_input = p.get("cliInput").and_then(Value::as_str).unwrap_or("");
    let mode_changed = p.get("modeChanged").and_then(Value::as_bool).unwrap_or(false);
    let has_cli_ref = p.get("hasCliRef").and_then(Value::as_bool).unwrap_or(false);
    if mode_changed && has_cli_ref {
        let sys = p.get("sys").and_then(Value::as_str).unwrap_or("");
        format!(
            "Zenith changed the work configuration. These instructions apply from this turn onward:\n\n{sys}\n\nLatest user message:\n{cli_input}"
        )
    } else {
        cli_input.to_string()
    }
}

/// Assemble team news messages after waiting for pending subagents.
#[must_use]
pub fn assemble_team_news(p: &Value) -> Value {
    let mut parts: Vec<String> = Vec::new();
    for key in ["progressNote", "reportsMessage"] {
        if let Some(s) = p.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()) {
            parts.push(s.to_string());
        }
    }
    if let Some(inbox) = p.get("inbox").and_then(Value::as_array) {
        for item in inbox {
            if let Some(s) = item.as_str().filter(|s| !s.is_empty()) {
                parts.push(s.to_string());
            }
        }
    }
    if let Some(still) = p.get("still").and_then(Value::as_array)
        && !still.is_empty()
    {
        let labels: Vec<String> = still
            .iter()
            .map(|a| {
                let id = a.get("id").and_then(Value::as_str).unwrap_or("");
                let name = a.get("name").and_then(Value::as_str).unwrap_or("");
                format!("{id} \u{201c}{name}\u{201d}")
            })
            .collect();
        parts.push(format!("Still working: {}.", labels.join(", ")));
    }
    if parts.is_empty() {
        Value::Null
    } else {
        Value::String(parts.join("\n\n"))
    }
}

/// Format an approval request payload and hook notification line.
#[must_use]
pub fn format_approval(p: &Value) -> Value {
    let key = p.get("key").and_then(Value::as_str).unwrap_or("");
    let agent = p.get("agent").and_then(Value::as_str).unwrap_or("");
    let who = p.get("who").and_then(Value::as_str).unwrap_or("");
    let cmd: String = p
        .get("command")
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .take(4000)
        .collect();
    let desc: String = p
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .take(200)
        .collect();
    let summary_src = if cmd.is_empty() { &desc } else { &cmd };
    let one: String = summary_src
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(300)
        .collect();
    let for_who = if who.is_empty() {
        String::new()
    } else {
        format!(" for {who}")
    };
    json!({
        "payload": {
            "key": key,
            "agent": agent,
            "name": who,
            "command": cmd,
            "description": desc,
        },
        "notify": format!("Zenith asks for permission{for_who}: {one}"),
    })
}

/// Normalize an error message into a compact `mem.broken` string.
#[must_use]
pub fn format_broken_reason(stopped: bool, message: &str) -> String {
    if stopped {
        return "the user stopped it".to_string();
    }
    let src = if message.is_empty() { "an error" } else { message };
    src.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(200)
        .collect()
}
