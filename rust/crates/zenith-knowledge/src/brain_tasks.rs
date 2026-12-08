//! Brain Markdown checklist parser & serializer matching `app/brain-tasks.cjs`.

use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::sync::LazyLock;

static TASK_LINE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(\s*)[-*+]\s+\[([ xX/!-])\]\s+(.*)$").expect("task line re"));
static OWNER_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:^|\s)@(lead|user|m\d+(?:\.w\d+)?)(?:$|[\s,.;)])").expect("owner re")
});
static AFTER_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\s*\(after ([^)]*)\)").expect("after re"));
static ID_PREFIX_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^(T\d+)\s+").expect("id prefix re"));
static TASKS_HEAD_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^##\s+tasks\s*$").expect("tasks head re"));
static LOG_HEAD_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^##\s+log\s*$").expect("log head re"));

const LOG_KEEP: usize = 12;

fn status_of_mark(ch: char) -> &'static str {
    match ch {
        '/' => "doing",
        'x' | 'X' => "done",
        '!' => "blocked",
        '-' => "dropped",
        _ => "open",
    }
}

fn mark_of_status(status: &str) -> char {
    match status {
        "doing" => '/',
        "done" => 'x',
        "blocked" => '!',
        "dropped" => '-',
        _ => ' ',
    }
}

fn token_of(agent: &str) -> &str {
    if agent == "main" { "lead" } else { agent }
}

fn agent_of(token: &str) -> String {
    if token.eq_ignore_ascii_case("lead") {
        "main".to_string()
    } else {
        token.to_ascii_lowercase()
    }
}

/// One checklist task row parsed from a `Tasks/*.md` file.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BrainTaskItem {
    pub no: isize,
    pub indent: String,
    pub status: String,
    pub id: String,
    pub text: String,
    pub owner: String,
    #[serde(default)]
    pub after: Vec<String>,
    #[serde(default)]
    pub result: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub fresh: bool,
}

/// Parsed checklist document with original non-task lines and assigned task IDs.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedTaskDoc {
    pub lines: Vec<String>,
    pub items: Vec<BrainTaskItem>,
}

/// Checklist progress counts.
#[derive(Debug, Clone, Serialize)]
pub struct TaskCounts {
    pub total: usize,
    pub done: usize,
    pub doing: usize,
    pub blocked: usize,
    pub open: usize,
}

/// Parse one checklist line into a [`BrainTaskItem`].
pub fn parse_item(line: &str, no: isize) -> Option<BrainTaskItem> {
    let caps = TASK_LINE_RE.captures(line)?;
    let indent = caps.get(1).map_or("", |m| m.as_str()).to_string();
    let mark = caps
        .get(2)
        .and_then(|m| m.as_str().chars().next())
        .unwrap_or(' ');
    let mut rest = caps.get(3).map_or("", |m| m.as_str()).to_string();
    let mut result = String::new();
    if let Some(arrow) = rest.find(" → ") {
        result = rest[arrow + " → ".len()..].trim().to_string();
        rest.truncate(arrow);
    }
    let mut owner = String::new();
    if let Some(m) = OWNER_RE.find(&rest)
        && let Some(om) = OWNER_RE.captures(&rest)
    {
        owner = agent_of(om.get(1).map_or("", |c| c.as_str()));
        rest = format!("{}{}", &rest[..m.start()], &rest[m.end()..]);
    }
    let mut after = Vec::new();
    if let Some(am) = AFTER_RE.captures(&rest) {
        let raw_list = am.get(1).map_or("", |m| m.as_str());
        let mut seen = BTreeSet::new();
        for tok in raw_list.split(|c: char| c == ',' || c.is_whitespace()) {
            let up = tok.trim().to_ascii_uppercase();
            if up.starts_with('T')
                && up.len() >= 2
                && up[1..].bytes().all(|b| b.is_ascii_digit())
                && seen.insert(up.clone())
            {
                after.push(up);
            }
        }
        if let Some(full) = am.get(0) {
            rest = format!("{}{}", &rest[..full.start()], &rest[full.end()..]);
        }
    }
    let trimmed = rest.trim().to_string();
    let mut id = String::new();
    let mut text = trimmed.clone();
    let padded = format!("{trimmed} ");
    if let Some(im) = ID_PREFIX_RE.captures(&padded)
        && let Some(full) = im.get(0)
    {
        id = im.get(1).map_or("", |m| m.as_str()).to_ascii_uppercase();
        let cut = full.len().saturating_sub(1).min(trimmed.len());
        text = trimmed[cut..].trim().to_string();
    }
    Some(BrainTaskItem {
        no,
        indent,
        status: status_of_mark(mark).to_string(),
        id,
        text,
        owner,
        after,
        result,
        fresh: false,
    })
}

/// Format one [`BrainTaskItem`] back into a Markdown checklist line.
pub fn line_of(it: &BrainTaskItem) -> String {
    let mut out = format!("{}- [{}] ", it.indent, mark_of_status(&it.status));
    if !it.id.is_empty() {
        out.push_str(&it.id);
        out.push(' ');
    }
    out.push_str(&it.text);
    if !it.owner.is_empty() {
        out.push_str(" @");
        out.push_str(token_of(&it.owner));
    }
    if !it.after.is_empty() {
        out.push_str(" (after ");
        out.push_str(&it.after.join(", "));
        out.push(')');
    }
    if !it.result.is_empty() {
        out.push_str(" → ");
        out.push_str(&it.result);
    }
    out
}

/// Parse complete Markdown checklist body and assign sequential IDs (`T1..`) to unnumbered items.
pub fn parse_doc(body: &str) -> ParsedTaskDoc {
    let lines: Vec<String> = body.split('\n').map(str::to_string).collect();
    let mut items = Vec::new();
    for (idx, line) in lines.iter().enumerate() {
        if let Some(it) = parse_item(line, isize::try_from(idx).unwrap_or(0)) {
            items.push(it);
        }
    }
    let mut max_n: usize = items
        .iter()
        .filter_map(|it| {
            it.id
                .strip_prefix('T')
                .and_then(|s| s.parse::<usize>().ok())
        })
        .max()
        .unwrap_or(0);
    let mut seen = BTreeSet::new();
    for it in &mut items {
        if it.id.is_empty() || seen.contains(&it.id) {
            max_n += 1;
            it.id = format!("T{max_n}");
            it.fresh = true;
        }
        seen.insert(it.id.clone());
    }
    ParsedTaskDoc { lines, items }
}

/// Serialize modified task items & optional timestamped log line back to Markdown.
pub fn serialize_doc(doc: &ParsedTaskDoc, log_entry: Option<&str>, clock_str: &str) -> String {
    let mut lines = doc.lines.clone();
    let mut added = Vec::new();
    let mut last_line: isize = -1;
    for it in &doc.items {
        if it.no >= 0 {
            if let Ok(idx) = usize::try_from(it.no)
                && idx < lines.len()
            {
                lines[idx] = line_of(it);
            }
            if it.no > last_line {
                last_line = it.no;
            }
        } else {
            added.push(line_of(it));
        }
    }
    if !added.is_empty() {
        let insert_at = if last_line >= 0 {
            usize::try_from(last_line + 1).unwrap_or(lines.len())
        } else if let Some(h) = lines.iter().position(|l| TASKS_HEAD_RE.is_match(l)) {
            h + 1
        } else {
            lines.push(String::new());
            lines.push("## Tasks".to_string());
            lines.len()
        };
        let pos = insert_at.min(lines.len());
        lines.splice(pos..pos, added);
    }
    if let Some(log_txt) = log_entry
        && !log_txt.is_empty()
    {
        let h = if let Some(idx) = lines.iter().position(|l| LOG_HEAD_RE.is_match(l)) {
            idx
        } else {
            while lines.last().is_some_and(|l| l.trim().is_empty()) {
                lines.pop();
            }
            lines.push(String::new());
            lines.push("## Log".to_string());
            lines.len() - 1
        };
        let end = lines[h + 1..]
            .iter()
            .position(|l| l.starts_with("# ") || l.starts_with("## "))
            .map_or(lines.len(), |off| h + 1 + off);
        let mut tail = end;
        while tail > h + 1 && lines[tail - 1].trim().is_empty() {
            tail -= 1;
        }
        lines.insert(tail, format!("- {clock_str} {log_txt}"));
        let mut entry_indices = Vec::new();
        for (idx, line) in lines.iter().enumerate().skip(h + 1) {
            if line.starts_with("# ") || line.starts_with("## ") {
                break;
            }
            if line.starts_with("- ") {
                entry_indices.push(idx);
            }
        }
        let excess = entry_indices.len().saturating_sub(LOG_KEEP);
        for &idx in entry_indices.iter().take(excess).rev() {
            lines.remove(idx);
        }
    }
    lines.join("\n")
}

/// Summarize task counts (excluding dropped tasks).
pub fn count_of(items: &[BrainTaskItem]) -> TaskCounts {
    let mut c = TaskCounts {
        total: 0,
        done: 0,
        doing: 0,
        blocked: 0,
        open: 0,
    };
    for it in items {
        if it.status == "dropped" {
            continue;
        }
        c.total += 1;
        match it.status.as_str() {
            "done" => c.done += 1,
            "doing" => c.doing += 1,
            "blocked" => c.blocked += 1,
            _ => c.open += 1,
        }
    }
    c
}

/// Format `"X of Y done[, Z blocked]"`.
pub fn progress(items: &[BrainTaskItem]) -> String {
    let c = count_of(items);
    if c.blocked > 0 {
        format!("{} of {} done, {} blocked", c.done, c.total, c.blocked)
    } else {
        format!("{} of {} done", c.done, c.total)
    }
}

/// Extract `Goal: ...` line from checklist lines.
pub fn goal_of(lines: &[String]) -> String {
    for l in lines {
        if let Some(rest) = l.strip_prefix("Goal:").or_else(|| l.strip_prefix("goal:")) {
            return rest.trim().to_string();
        }
    }
    String::new()
}

use crate::brain as kb;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::Path;
use zenith_core::textutil::name_of;

fn one_line(input: &str, max: usize) -> String {
    zenith_core::textutil::one_line(input, Some(max))
}

const FOLDER: &str = "Tasks";
const MAX_ITEMS: usize = 60;
const MAX_NEW: usize = 30;
const MAX_TEXT: usize = 220;
const MAX_RESULT: usize = 180;

static TASK_LINE_STRIP_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*[-*+]\s+(?:\[[ xX/!-]\]\s+)?").expect("strip mark re"));
static TASK_ID_STRIP_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^T\d+[\s.:)-]+").expect("strip id re"));
static WIKI_STRIP_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[\[([^\]|]+)(?:\|[^\]]+)?\]\]").expect("wiki strip re"));
static TITLE_JUNK_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"[“”"'`*_#<>|\\/:?]+"#).expect("title junk re"));
static TITLE_LEAD_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:please|pls|ok|okay|now)\b[\s,]*").expect("title lead re")
});
static MANAGER_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^m\d+$").expect("manager re"));
static OWNER_ID_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^m\d+(?:\.w\d+)?$").expect("owner id re"));
static SENT_END_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[.!?](?:\s|$)").expect("sent end re"));

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BrainRef {
    pub brain: String,
    pub path: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TasksState {
    #[serde(default)]
    pub brain: String,
    #[serde(default)]
    pub master: Option<BrainRef>,
    #[serde(default)]
    pub by_agent: BTreeMap<String, BrainRef>,
    #[serde(default)]
    pub file_owner: BTreeMap<String, String>,
}

fn ref_key(r: &BrainRef) -> String {
    format!("{}/{}", r.brain, r.path)
}

fn first_sentence(s: &str, max: usize) -> String {
    let first_line = s.split('\n').next().unwrap_or("");
    let t = one_line(first_line, 400);
    let prefix = if let Some(m) = SENT_END_RE.find(&t)
        && m.start() >= 8
    {
        &t[..m.start()]
    } else {
        t.as_str()
    };
    let trimmed = prefix.trim_end_matches(['.', '!', '?', ':', ';', ',', ' ']);
    one_line(trimmed, max)
}

pub fn job_title(text: &str) -> String {
    let no_junk = TITLE_JUNK_RE.replace_all(text, " ");
    let no_lead = TITLE_LEAD_RE.replace(&no_junk, "");
    let t = one_line(&no_lead, 200);
    if t.is_empty() {
        return "Job".to_string();
    }
    let mut s = if t.chars().count() > 44 {
        let sliced: String = t.chars().take(44).collect();
        if let Some(sp) = sliced.rfind(char::is_whitespace) {
            let candidate = sliced[..sp].trim_end();
            if candidate.is_empty() {
                sliced
            } else {
                candidate.to_string()
            }
        } else {
            sliced
        }
    } else {
        t
    };
    s = s
        .trim_end_matches(['.', ',', ';', ':', '!', '-', ' '])
        .to_string();
    let mut chars = s.chars();
    match chars.next() {
        Some(c) => format!("{}{}", c.to_uppercase(), chars.as_str()),
        None => "Job".to_string(),
    }
}

fn resolve_brain_name(project: &Path, selected: Option<&str>, st: &TasksState) -> String {
    let names = kb::brain_names(project);
    if names.is_empty() {
        return String::new();
    }
    if !st.brain.is_empty() && names.iter().any(|n| n == &st.brain) {
        return st.brain.clone();
    }
    kb::resolve_name(project, None, selected).unwrap_or_default()
}

fn files_in(project: &Path, brain_name: &str) -> Vec<Value> {
    let listed = kb::list_notes(project, Some(brain_name), None, FOLDER, false);
    listed["notes"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter(|n| {
                    !n["path"]
                        .as_str()
                        .unwrap_or("")
                        .to_ascii_lowercase()
                        .ends_with("/index.md")
                })
                .cloned()
                .collect()
        })
        .unwrap_or_default()
}

fn find_in(list: &[Value], rref: &str, brain_name: &str) -> Option<BrainRef> {
    let stripped = rref
        .trim()
        .trim_start_matches("[[")
        .trim_end_matches("]]")
        .to_string();
    let no_md = stripped
        .strip_suffix(".md")
        .or_else(|| stripped.strip_suffix(".MD"))
        .unwrap_or(&stripped);
    let no_prefix = no_md
        .strip_prefix("tasks/")
        .or_else(|| no_md.strip_prefix("Tasks/"))
        .unwrap_or(no_md);
    let want = no_prefix.trim().to_ascii_lowercase();
    if want.is_empty() {
        return None;
    }
    list.iter()
        .find(|n| {
            let p = n["path"].as_str().unwrap_or("");
            let t = n["title"].as_str().unwrap_or("");
            name_of(p).eq_ignore_ascii_case(&want) || t.eq_ignore_ascii_case(&want)
        })
        .map(|n| BrainRef {
            brain: brain_name.to_string(),
            path: n["path"].as_str().unwrap_or("").to_string(),
        })
}

pub fn find_task(
    project: &Path,
    selected: Option<&str>,
    st: &TasksState,
    rref: &str,
    brain_override: Option<&str>,
) -> Option<BrainRef> {
    let name = brain_override
        .filter(|s| !s.is_empty())
        .map_or_else(|| resolve_brain_name(project, selected, st), str::to_string);
    if name.is_empty() {
        return None;
    }
    find_in(&files_in(project, &name), rref, &name)
}

fn taken_names(project: &Path, brain_name: &str) -> BTreeSet<String> {
    let listed = kb::list_notes(project, Some(brain_name), None, "", true);
    listed["notes"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|n| {
                    let fallback = name_of(n["path"].as_str().unwrap_or(""));
                    let s = n["name"]
                        .as_str()
                        .filter(|x| !x.is_empty())
                        .unwrap_or(&fallback);
                    s.to_ascii_lowercase()
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn unique_name(
    _project: &Path,
    _brain_name: &str,
    wanted: &str,
    taken: &mut BTreeSet<String>,
) -> String {
    let base_raw = kb::file_name_of(wanted);
    let base = if base_raw.is_empty() {
        "Task list"
    } else {
        base_raw.as_str()
    };
    for n in 1..100 {
        let cand = if n == 1 {
            base.to_string()
        } else {
            format!("{base} {n}")
        };
        if taken.insert(cand.to_ascii_lowercase()) {
            return cand;
        }
    }
    let fallback = format!("{base} {}", taken.len() + 100);
    taken.insert(fallback.to_ascii_lowercase());
    fallback
}

struct LoadedTaskDoc {
    rref: BrainRef,
    #[allow(dead_code)]
    title: String,
    doc: ParsedTaskDoc,
}

fn load_doc(project: &Path, rref: &BrainRef) -> Option<LoadedTaskDoc> {
    let r = kb::read_note(project, Some(&rref.brain), None, &rref.path);
    if r["ok"].as_bool() != Some(true) {
        return None;
    }
    let body = r["body"].as_str().unwrap_or("");
    let title = r["title"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map_or_else(|| name_of(&rref.path), str::to_string);
    Some(LoadedTaskDoc {
        rref: rref.clone(),
        title,
        doc: parse_doc(body),
    })
}

fn commit_doc(
    project: &Path,
    doc: &LoadedTaskDoc,
    log: Option<&str>,
    summary: Option<&str>,
    clock_str: &str,
    events: &mut Vec<Value>,
) -> std::result::Result<(), String> {
    let body = serialize_doc(&doc.doc, log, clock_str);
    let live = doc
        .doc
        .items
        .iter()
        .filter(|it| it.status != "dropped")
        .count();
    let goal = goal_of(&doc.doc.lines);
    let sum = summary.map_or_else(
        || {
            let p = progress(&doc.doc.items);
            if goal.is_empty() {
                p
            } else {
                format!("{p} · {}", one_line(&goal, 110))
            }
        },
        str::to_string,
    );
    let r = kb::write_note(
        project,
        None,
        &json!({
            "brain": doc.rref.brain,
            "path": doc.rref.path,
            "body": body,
            "summary": sum,
            "autoLink": true,
            "bookkeeping": true,
        }),
    );
    if r["ok"].as_bool() != Some(true) {
        return Err(r["error"].as_str().unwrap_or("Write failed.").to_string());
    }
    events.push(json!({
        "type": "changed",
        "ref": doc.rref,
        "count": live,
    }));
    Ok(())
}

fn owner_id(rref: &str, resolve_map: &BTreeMap<String, String>) -> String {
    let clean = rref.trim().trim_start_matches('@');
    let low = clean.to_ascii_lowercase();
    if low.is_empty() {
        return String::new();
    }
    if low == "lead" || low == "main" {
        return "main".to_string();
    }
    if low == "user" {
        return "user".to_string();
    }
    if OWNER_ID_RE.is_match(&low) {
        return low;
    }
    resolve_map
        .get(&low)
        .or_else(|| resolve_map.get(clean))
        .cloned()
        .unwrap_or_default()
}

fn build_new_items(
    input: &[Value],
    existing: &[BrainTaskItem],
    default_owner: &str,
    resolve_map: &BTreeMap<String, String>,
) -> (Vec<BrainTaskItem>, Vec<String>) {
    let mut have: BTreeSet<String> = existing.iter().map(|it| it.id.clone()).collect();
    let mut n = existing
        .iter()
        .filter_map(|it| it.id.get(1..)?.parse::<usize>().ok())
        .max()
        .unwrap_or(0);
    let mut out = Vec::new();
    let mut problems = Vec::new();
    for raw in input {
        let (raw_text, raw_owner, raw_after) = if let Some(s) = raw.as_str() {
            (s, None, None)
        } else if let Some(obj) = raw.as_object() {
            (
                obj.get("text").and_then(Value::as_str).unwrap_or(""),
                obj.get("owner").and_then(Value::as_str),
                obj.get("after"),
            )
        } else {
            continue;
        };
        let s1 = TASK_LINE_STRIP_RE.replace(raw_text, "");
        let s2 = TASK_ID_STRIP_RE.replace(&s1, "");
        let mut text = one_line(&s2, MAX_TEXT);
        if text.is_empty() {
            continue;
        }
        text = text.replace(" → ", " - ");
        let mut who = String::new();
        if let Some(ow) = raw_owner.map(str::trim).filter(|s| !s.is_empty()) {
            who = owner_id(ow, resolve_map);
            if who.is_empty() {
                problems.push(format!(
                    "“{}” is nobody on the team (use an id like m1.w2, lead or user)",
                    one_line(ow, 30)
                ));
            }
        } else if !default_owner.is_empty() {
            who = default_owner.to_string();
        }
        let after_tokens: Vec<String> = if let Some(arr) = raw_after.and_then(Value::as_array) {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.trim().to_ascii_uppercase()))
                .filter(|t| {
                    t.starts_with('T') && t.len() >= 2 && t[1..].bytes().all(|b| b.is_ascii_digit())
                })
                .collect()
        } else if let Some(s) = raw_after.and_then(Value::as_str) {
            s.split(|c: char| c == ',' || c.is_whitespace())
                .map(|t| t.trim().to_ascii_uppercase())
                .filter(|t| {
                    t.starts_with('T') && t.len() >= 2 && t[1..].bytes().all(|b| b.is_ascii_digit())
                })
                .collect()
        } else {
            Vec::new()
        };
        n += 1;
        let id = format!("T{n}");
        let mut after = Vec::new();
        for a in after_tokens {
            if have.contains(&a) || out.iter().any(|o: &BrainTaskItem| o.id == a) {
                if !after.contains(&a) {
                    after.push(a);
                }
            } else {
                problems.push(format!("{a} is not in this list (after)"));
            }
        }
        have.insert(id.clone());
        out.push(BrainTaskItem {
            no: -1,
            indent: String::new(),
            status: "open".to_string(),
            id,
            text,
            owner: who,
            after,
            result: String::new(),
            fresh: false,
        });
    }
    (out, problems)
}

pub fn ready_items(items: &[BrainTaskItem]) -> Vec<&BrainTaskItem> {
    let done: BTreeSet<&str> = items
        .iter()
        .filter(|it| it.status == "done" || it.status == "dropped")
        .map(|it| it.id.as_str())
        .collect();
    items
        .iter()
        .filter(|it| it.status == "open" && it.after.iter().all(|a| done.contains(a.as_str())))
        .collect()
}

fn item_text(it: &BrainTaskItem) -> String {
    format!(
        "- [{}] {} {}{}{}{}",
        mark_of_status(&it.status),
        it.id,
        one_line(&it.text, 160),
        if it.owner.is_empty() {
            String::new()
        } else {
            format!(" @{}", token_of(&it.owner))
        },
        if it.after.is_empty() {
            String::new()
        } else {
            format!(" (after {})", it.after.join(", "))
        },
        if it.result.is_empty() {
            String::new()
        } else {
            format!(" → {}", one_line(&it.result, 100))
        }
    )
}

fn is_alive_default(id: &str, alive_map: Option<&BTreeMap<String, bool>>) -> bool {
    if id == "main" || id == "user" {
        return true;
    }
    if let Some(m) = alive_map
        && let Some(&b) = m.get(id)
    {
        return b;
    }
    true
}

fn collect_missing_alive(
    items: &[BrainTaskItem],
    alive_map: &BTreeMap<String, bool>,
) -> Vec<String> {
    let mut missing = Vec::new();
    for it in items {
        if !it.owner.is_empty()
            && it.owner != "main"
            && it.owner != "user"
            && !alive_map.contains_key(&it.owner)
            && !missing.contains(&it.owner)
        {
            missing.push(it.owner.clone());
        }
    }
    missing
}

fn file_of_agent<'a>(st: &'a TasksState, agent: &str) -> Option<&'a BrainRef> {
    st.by_agent.get(agent).or_else(|| {
        if agent == "main" {
            st.master.as_ref()
        } else {
            None
        }
    })
}

fn ensure_master(
    project: &Path,
    selected: Option<&str>,
    st: &mut TasksState,
    opts: &Value,
    taken: &mut BTreeSet<String>,
) -> Option<BrainRef> {
    if let Some(ref m) = st.master
        && load_doc(project, m).is_some()
    {
        return Some(m.clone());
    }
    let b = resolve_brain_name(project, selected, st);
    if b.is_empty() {
        return None;
    }
    let req = opts["request"].as_str().unwrap_or("");
    let plan = opts["plan"].as_str().unwrap_or("");
    let raw_title = opts["title"].as_str().filter(|s| !s.is_empty());
    let fallback_title = job_title(if req.is_empty() { plan } else { req });
    let title = unique_name(project, &b, raw_title.unwrap_or(&fallback_title), taken);
    let mut head = vec![
        format!(
            "Goal: {}",
            one_line(
                if !req.is_empty() {
                    req
                } else if !plan.is_empty() {
                    plan
                } else {
                    title.as_str()
                },
                400
            )
        ),
        "Owner: lead".to_string(),
    ];
    if !plan.trim().is_empty() {
        head.push(String::new());
        head.push("> [!abstract] Plan".to_string());
        let clipped: String = plan.trim().chars().take(700).collect();
        for l in clipped.split('\n').filter(|l| !l.trim().is_empty()).take(8) {
            head.push(format!("> {}", one_line(l, 160)));
        }
    }
    head.push(String::new());
    head.push("## Tasks".to_string());
    let rref = BrainRef {
        brain: b.clone(),
        path: format!("{FOLDER}/{title}.md"),
    };
    let sum = format!(
        "Job list: {}",
        one_line(
            if !req.is_empty() {
                req
            } else if !plan.is_empty() {
                plan
            } else {
                title.as_str()
            },
            120
        )
    );
    let wr = kb::write_note(
        project,
        None,
        &json!({
            "brain": rref.brain,
            "path": rref.path,
            "body": head.join("\n"),
            "summary": sum,
            "autoLink": true,
            "bookkeeping": true,
        }),
    );
    if wr["ok"].as_bool() != Some(true) {
        return None;
    }
    st.master = Some(rref.clone());
    st.file_owner.insert(ref_key(&rref), "main".to_string());
    st.by_agent.insert("main".to_string(), rref.clone());
    Some(rref)
}

#[allow(clippy::too_many_lines)]
pub fn start_job(
    project: &Path,
    selected: Option<&str>,
    st: &mut TasksState,
    opts: &Value,
    clock_str: &str,
) -> (Value, Vec<Value>) {
    let mut events = Vec::new();
    let b0 = resolve_brain_name(project, selected, st);
    let mut taken = if b0.is_empty() {
        BTreeSet::new()
    } else {
        taken_names(project, &b0)
    };
    let Some(master) = ensure_master(project, selected, st, opts, &mut taken) else {
        return (Value::Null, events);
    };
    let Some(mut mdoc) = load_doc(project, &master) else {
        return (Value::Null, events);
    };
    let mut used_names = if master.brain == b0 {
        taken
    } else {
        taken_names(project, &master.brain)
    };
    let managers = opts["managers"].as_array().cloned().unwrap_or_default();
    let mut plan_rows: Vec<(Value, String)> = managers
        .iter()
        .map(|m| {
            let un = unique_name(
                project,
                &master.brain,
                m["name"].as_str().unwrap_or("Manager"),
                &mut used_names,
            );
            (m.clone(), un)
        })
        .collect();
    let mut used = BTreeSet::new();
    used.insert(name_of(&master.path).to_ascii_lowercase());
    for (_, pname) in &mut plan_rows {
        let base = pname.clone();
        let mut cand = base.clone();
        let mut k = 2usize;
        while !used.insert(cand.to_ascii_lowercase()) {
            cand = format!("{base} {k}");
            k += 1;
        }
        *pname = cand;
    }
    let mut max_n = mdoc
        .doc
        .items
        .iter()
        .filter_map(|it| it.id.get(1..)?.parse::<usize>().ok())
        .max()
        .unwrap_or(0);
    let mut line_for = BTreeMap::new();
    for (m, _) in &plan_rows {
        max_n += 1;
        line_for.insert(
            m["id"].as_str().unwrap_or("").to_string(),
            format!("T{max_n}"),
        );
    }
    for (m, pname) in &plan_rows {
        let mid = m["id"].as_str().unwrap_or("");
        let mut after = Vec::new();
        if let Some(needs) = m["needs"].as_array() {
            for nv in needs {
                if let Some(nid) = nv.as_str() {
                    let dep = line_for.get(nid).cloned().or_else(|| {
                        mdoc.doc
                            .items
                            .iter()
                            .find(|it| it.owner == nid)
                            .map(|it| it.id.clone())
                    });
                    if let Some(d) = dep
                        && !after.contains(&d)
                    {
                        after.push(d);
                    }
                }
            }
        }
        let mtitle = m["title"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or(pname);
        let mtask = m["task"].as_str().unwrap_or("");
        mdoc.doc.items.push(BrainTaskItem {
            no: -1,
            indent: String::new(),
            status: "open".to_string(),
            id: line_for.get(mid).cloned().unwrap_or_default(),
            text: format!(
                "[[{pname}]] {}: {}",
                one_line(mtitle, 40),
                first_sentence(mtask, 110)
            ),
            owner: mid.to_string(),
            after,
            result: String::new(),
            fresh: false,
        });
    }
    let master_title = name_of(&master.path);
    let mut files = serde_json::Map::new();
    for (m, pname) in &plan_rows {
        let mid = m["id"].as_str().unwrap_or("");
        let mtask = m["task"].as_str().unwrap_or("");
        let checks: Vec<String> = m["done"].as_array().filter(|a| !a.is_empty()).map_or_else(
            || vec![first_sentence(mtask, 160)],
            |a| {
                a.iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .take(12)
                    .collect()
            },
        );
        let head = [
            format!("Goal: {}", one_line(mtask, 400)),
            format!(
                "Owner: {mid} {}",
                one_line(m["name"].as_str().unwrap_or(""), 40)
            ),
            format!("- part of [[{master_title}]]"),
            String::new(),
            "## Tasks".to_string(),
        ];
        let items: Vec<String> = checks
            .iter()
            .enumerate()
            .map(|(i, c)| {
                line_of(&BrainTaskItem {
                    no: -1,
                    indent: String::new(),
                    status: "open".to_string(),
                    id: format!("T{}", i + 1),
                    text: one_line(c, MAX_TEXT).replace(" → ", " - "),
                    owner: mid.to_string(),
                    after: Vec::new(),
                    result: String::new(),
                    fresh: false,
                })
            })
            .collect();
        let body = head
            .iter()
            .cloned()
            .chain(items.iter().cloned())
            .collect::<Vec<_>>()
            .join("\n");
        let rref = BrainRef {
            brain: master.brain.clone(),
            path: format!("{FOLDER}/{pname}.md"),
        };
        let r = kb::write_note(
            project,
            None,
            &json!({
                "brain": rref.brain,
                "path": rref.path,
                "body": body,
                "summary": format!("0 of {} done · {}", items.len(), one_line(mtask, 110)),
                "autoLink": true,
                "bookkeeping": true,
            }),
        );
        if r["ok"].as_bool() != Some(true) {
            continue;
        }
        st.file_owner.insert(ref_key(&rref), mid.to_string());
        st.by_agent.insert(mid.to_string(), rref.clone());
        files.insert(mid.to_string(), json!({ "name": pname, "path": rref.path }));
    }
    let log_str = format!(
        "lead started {}",
        plan_rows
            .iter()
            .map(|(m, _)| m["id"].as_str().unwrap_or(""))
            .collect::<Vec<_>>()
            .join(", ")
    );
    if commit_doc(project, &mdoc, Some(&log_str), None, clock_str, &mut events).is_err() {
        return (Value::Null, events);
    }
    (
        json!({
            "master": { "name": master_title, "path": master.path },
            "files": Value::Object(files),
        }),
        events,
    )
}

pub fn for_worker(
    project: &Path,
    st: &mut TasksState,
    manager: &str,
    w: &Value,
    clock_str: &str,
) -> (Value, Vec<Value>) {
    let mut events = Vec::new();
    let Some(rref) = st.by_agent.get(manager).cloned() else {
        return (Value::Null, events);
    };
    let Some(mut doc) = load_doc(project, &rref) else {
        return (Value::Null, events);
    };
    let wid = w["id"].as_str().unwrap_or("");
    let wname = w["name"].as_str().unwrap_or("");
    let wtask = w["task"].as_str().unwrap_or("");
    st.by_agent.insert(wid.to_string(), rref.clone());
    let tid_re = Regex::new(r"\bT\d+\b").expect("tid re");
    let mut asked = Vec::new();
    for m in tid_re.find_iter(wtask) {
        let up = m.as_str().to_ascii_uppercase();
        if !asked.contains(&up)
            && doc
                .doc
                .items
                .iter()
                .any(|it| it.id == up && it.status == "open")
        {
            asked.push(up);
        }
    }
    let mut ids = Vec::new();
    for tid in asked {
        if let Some(it) = doc.doc.items.iter_mut().find(|x| x.id == tid)
            && (it.owner.is_empty() || it.owner == manager)
        {
            it.owner = wid.to_string();
            ids.push(tid);
        }
    }
    if ids.is_empty() {
        let mut after = Vec::new();
        if let Some(needs) = w["needs"].as_array() {
            for nv in needs {
                if let Some(nid) = nv.as_str()
                    && let Some(found) = doc
                        .doc
                        .items
                        .iter()
                        .find(|it| it.owner == nid && it.status != "dropped")
                {
                    after.push(json!(found.id));
                }
            }
        }
        // the spawn's first done-when check goes on its line, so the list says how the piece is checked
        // without a brain_task add before the spawn
        let check = w["done"]
            .as_array()
            .and_then(|d| d.iter().filter_map(Value::as_str).find(|x| !x.trim().is_empty()))
            .map(|c| format!(" (check: {})", one_line(c, 100)))
            .unwrap_or_default();
        let spec = json!({
            "text": format!("{}: {}{check}", one_line(wname, 40), first_sentence(wtask, 140)),
            "owner": wid,
            "after": after,
        });
        let (made, _) = build_new_items(&[spec], &doc.doc.items, "", &BTreeMap::new());
        for it in &made {
            ids.push(it.id.clone());
        }
        doc.doc.items.extend(made);
    }
    let log_str = format!("{manager} gave {} to {wid}", ids.join(", "));
    if commit_doc(project, &doc, Some(&log_str), None, clock_str, &mut events).is_err() {
        return (Value::Null, events);
    }
    (
        json!({
            "ref": rref,
            "ids": ids,
            "name": name_of(&rref.path),
        }),
        events,
    )
}

#[allow(clippy::too_many_arguments)]
fn touch_owned(
    project: &Path,
    rref: &BrainRef,
    agent: &str,
    from: &[&str],
    to: &str,
    result: Option<&str>,
    log: &str,
    clock_str: &str,
    events: &mut Vec<Value>,
) -> usize {
    let Some(mut doc) = load_doc(project, rref) else {
        return 0;
    };
    let mut n = 0usize;
    for it in &mut doc.doc.items {
        if it.owner == agent && from.contains(&it.status.as_str()) {
            it.status = to.to_string();
            if let Some(res) = result {
                it.result = one_line(res, MAX_RESULT);
            }
            n += 1;
        }
    }
    if n == 0 {
        return 0;
    }
    let _ = commit_doc(project, &doc, Some(log), None, clock_str, events);
    n
}

pub fn begin(project: &Path, st: &TasksState, agent: &str, clock_str: &str) -> Vec<Value> {
    let mut events = Vec::new();
    let mut refs = Vec::new();
    if let Some(ref m) = st.master {
        refs.push(m.clone());
    }
    if let Some(own) = st.by_agent.get(agent)
        && !refs.iter().any(|r| ref_key(r) == ref_key(own))
        && st.file_owner.get(&ref_key(own)).map(String::as_str) != Some(agent)
    {
        refs.push(own.clone());
    }
    let log = format!("{agent} started");
    for rref in refs {
        touch_owned(
            project,
            &rref,
            agent,
            &["open"],
            "doing",
            None,
            &log,
            clock_str,
            &mut events,
        );
    }
    events
}

pub fn finish(
    project: &Path,
    st: &TasksState,
    agent: &str,
    status: &str,
    report: &str,
    clock_str: &str,
) -> (usize, Vec<Value>) {
    let mut events = Vec::new();
    let mut refs = Vec::new();
    if let Some(ref m) = st.master {
        refs.push(m.clone());
    }
    if let Some(own) = st.by_agent.get(agent)
        && !refs.iter().any(|r| ref_key(r) == ref_key(own))
    {
        refs.push(own.clone());
    }
    let clean_report = report
        .trim_start()
        .strip_prefix("BLOCKED:")
        .or_else(|| report.trim_start().strip_prefix("blocked:"))
        .unwrap_or(report)
        .trim_start();
    let line = first_sentence(clean_report, 140);
    let mut total = 0usize;
    for rref in refs {
        if status == "done" {
            let msg = if line.is_empty() {
                "finished"
            } else {
                line.as_str()
            };
            total += touch_owned(
                project,
                &rref,
                agent,
                &["open", "doing"],
                "done",
                Some(msg),
                &format!("{agent} finished"),
                clock_str,
                &mut events,
            );
        } else {
            let prefix = match status {
                "failed" => "failed: ",
                "blocked" => "blocked: ",
                _ => "stopped: ",
            };
            let msg = format!(
                "{prefix}{}",
                if line.is_empty() {
                    status
                } else {
                    line.as_str()
                }
            );
            total += touch_owned(
                project,
                &rref,
                agent,
                &["open", "doing"],
                "blocked",
                Some(&msg),
                &format!("{agent} {status}"),
                clock_str,
                &mut events,
            );
        }
    }
    (total, events)
}

pub fn resumed(
    project: &Path,
    st: &TasksState,
    agent: &str,
    clock_str: &str,
) -> (usize, Vec<Value>) {
    let mut events = Vec::new();
    let Some(ref m) = st.master else {
        return (0, events);
    };
    let n = touch_owned(
        project,
        m,
        agent,
        &["done", "blocked"],
        "doing",
        Some(""),
        &format!("{agent} picked the work up again"),
        clock_str,
        &mut events,
    );
    (n, events)
}

// Task files read once per call: views asks the same few files for every agent (3 lookups each).
#[derive(Default)]
struct DocCache(std::cell::RefCell<std::collections::HashMap<String, Option<std::rc::Rc<LoadedTaskDoc>>>>);

fn load_cached(cache: &DocCache, project: &Path, rref: &BrainRef) -> Option<std::rc::Rc<LoadedTaskDoc>> {
    let key = ref_key(rref);
    if let Some(hit) = cache.0.borrow().get(&key) {
        return hit.clone();
    }
    let doc = load_doc(project, rref).map(std::rc::Rc::new);
    cache.0.borrow_mut().insert(key, doc.clone());
    doc
}

pub fn open_for(
    project: &Path,
    st: &TasksState,
    agent: &str,
    alive_map: &BTreeMap<String, bool>,
) -> Value {
    open_for_in(&DocCache::default(), project, st, agent, alive_map)
}

fn open_for_in(
    cache: &DocCache,
    project: &Path,
    st: &TasksState,
    agent: &str,
    alive_map: &BTreeMap<String, bool>,
) -> Value {
    let Some(rref) = file_of_agent(st, agent) else {
        return json!({ "items": [] });
    };
    let Some(doc) = load_cached(cache, project, rref) else {
        return json!({ "items": [] });
    };
    let missing = collect_missing_alive(&doc.doc.items, alive_map);
    if !missing.is_empty() {
        return json!({ "needAlive": missing });
    }
    let keeper = st.file_owner.get(&ref_key(rref)).map(String::as_str) == Some(agent);
    let mut out = Vec::new();
    for it in &doc.doc.items {
        if it.status != "open" && it.status != "doing" {
            continue;
        }
        if it.owner == agent
            || (keeper && (it.owner.is_empty() || !is_alive_default(&it.owner, Some(alive_map))))
        {
            out.push(json!({
                "file": name_of(&rref.path),
                "id": it.id,
                "text": it.text,
                "status": it.status,
            }));
        }
    }
    json!({ "items": out })
}

pub fn free_for(project: &Path, st: &TasksState, agent: &str) -> Vec<Value> {
    free_for_in(&DocCache::default(), project, st, agent)
}

fn free_for_in(cache: &DocCache, project: &Path, st: &TasksState, agent: &str) -> Vec<Value> {
    let Some(rref) = file_of_agent(st, agent) else {
        return Vec::new();
    };
    if agent != "main" && st.file_owner.get(&ref_key(rref)).map(String::as_str) != Some(agent) {
        return Vec::new();
    }
    let Some(doc) = load_cached(cache, project, rref) else {
        return Vec::new();
    };
    ready_items(&doc.doc.items)
        .into_iter()
        .filter(|it| it.owner.is_empty())
        .map(|it| {
            json!({
                "file": name_of(&rref.path),
                "id": it.id,
                "text": it.text,
            })
        })
        .collect()
}

pub fn todos_of(project: &Path, st: &TasksState, agent: &str) -> Vec<Value> {
    todos_of_in(&DocCache::default(), project, st, agent)
}

fn todos_of_in(cache: &DocCache, project: &Path, st: &TasksState, agent: &str) -> Vec<Value> {
    let Some(rref) = file_of_agent(st, agent) else {
        return Vec::new();
    };
    let Some(doc) = load_cached(cache, project, rref) else {
        return Vec::new();
    };
    let mine =
        agent != "main" && st.file_owner.get(&ref_key(rref)).map(String::as_str) != Some(agent);
    doc.doc
        .items
        .iter()
        .filter(|it| it.status != "dropped" && (!mine || it.owner == agent))
        .take(50)
        .map(|it| {
            let cleaned = WIKI_STRIP_RE.replace_all(&it.text, "$1");
            let ui_status = match it.status.as_str() {
                "doing" => "in_progress",
                "done" | "dropped" => "completed",
                _ => "pending",
            };
            json!({
                "content": format!(
                    "{}{}",
                    if it.status == "blocked" { "Blocked: " } else { "" },
                    one_line(&cleaned, 120)
                ),
                "status": ui_status,
            })
        })
        .collect()
}

// Everything a swarm snapshot shows, for all agents in one call: open items, free work and to-dos
// ({ needAlive } first when an owner's state is unknown).
pub fn views(
    project: &Path,
    st: &TasksState,
    agents: &[String],
    alive_map: &BTreeMap<String, bool>,
) -> Value {
    let cache = DocCache::default();
    let mut need: Vec<Value> = Vec::new();
    let mut open = serde_json::Map::new();
    for a in agents {
        let v = open_for_in(&cache, project, st, a, alive_map);
        if let Some(m) = v.get("needAlive").and_then(Value::as_array) {
            for x in m {
                if !need.contains(x) {
                    need.push(x.clone());
                }
            }
            continue;
        }
        open.insert(a.clone(), v.get("items").cloned().unwrap_or_else(|| json!([])));
    }
    if !need.is_empty() {
        return json!({ "needAlive": need });
    }
    let mut free = serde_json::Map::new();
    let mut todos = serde_json::Map::new();
    for a in agents.iter().map(String::as_str).chain(std::iter::once("main")) {
        free.insert(a.to_string(), Value::Array(free_for_in(&cache, project, st, a)));
        todos.insert(a.to_string(), Value::Array(todos_of_in(&cache, project, st, a)));
    }
    json!({ "open": open, "free": free, "todos": todos })
}

fn job_refs(st: &TasksState, agent: Option<&str>) -> Vec<BrainRef> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    let mut push = |rref: Option<&BrainRef>| {
        if let Some(r) = rref
            && seen.insert(ref_key(r))
        {
            out.push(r.clone());
        }
    };
    if let Some(a) = agent {
        push(st.by_agent.get(a));
    }
    push(st.master.as_ref());
    if agent.is_none() || agent == Some("main") {
        for (id, rref) in &st.by_agent {
            if MANAGER_RE.is_match(id) {
                push(Some(rref));
            }
        }
    }
    out
}

fn unfinished(project: &Path, st: &TasksState, b: &str, limit: usize) -> Vec<(String, usize)> {
    let mut mine = BTreeSet::new();
    for r in st.by_agent.values() {
        mine.insert(ref_key(r));
    }
    if let Some(ref m) = st.master {
        mine.insert(ref_key(m));
    }
    let mut notes = files_in(project, b);
    notes.sort_by(|x, y| {
        let ym = y["mtimeMs"].as_f64().unwrap_or(0.0);
        let xm = x["mtimeMs"].as_f64().unwrap_or(0.0);
        ym.partial_cmp(&xm).unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut out = Vec::new();
    for n in notes {
        let npath = n["path"].as_str().unwrap_or("");
        if mine.contains(&format!("{b}/{npath}")) {
            continue;
        }
        let r = kb::read_note(project, Some(b), None, npath);
        if r["ok"].as_bool() != Some(true) {
            continue;
        }
        let body = r["body"].as_str().unwrap_or("");
        let open = parse_doc(body)
            .items
            .iter()
            .filter(|it| it.status == "open" || it.status == "doing")
            .count();
        if open > 0 {
            out.push((name_of(npath), open));
            if out.len() >= limit {
                break;
            }
        }
    }
    out
}

#[allow(clippy::too_many_lines)]
pub fn read_tasks(
    project: &Path,
    selected: Option<&str>,
    st: &TasksState,
    agent: &str,
    args: &Value,
) -> Value {
    let b = resolve_brain_name(project, selected, st);
    if b.is_empty() {
        return json!({ "error": "This project has no brain yet." });
    }
    let show_raw = args["show"].as_str().unwrap_or("open");
    let mode = if matches!(show_raw, "open" | "mine" | "all") {
        show_raw
    } else {
        "open"
    };
    let file_arg = args["file"].as_str().unwrap_or("").trim();
    let refs = if file_arg.is_empty() {
        let jrefs = job_refs(st, Some(agent));
        if jrefs.is_empty() {
            let open = unfinished(project, st, &b, 6);
            let old_part = if open.is_empty() {
                String::new()
            } else {
                format!(
                    " Unfinished lists from earlier: {}. Read one with brain_tasks and file.",
                    open.iter()
                        .map(|(n, o)| format!("{n} ({o} open)"))
                        .collect::<Vec<_>>()
                        .join(", ")
                )
            };
            let hint = if agent == "main" {
                " To make a list for work you will do yourself, use brain_task_plan."
            } else {
                " Ask your manager, or look for a file with brain_tasks and file."
            };
            return json!(format!("You have no task file yet.{old_part}{hint}"));
        }
        jrefs
    } else {
        let list = files_in(project, &b);
        let Some(rref) = find_in(&list, file_arg, &b) else {
            let names: Vec<String> = list
                .iter()
                .map(|n| name_of(n["path"].as_str().unwrap_or("")))
                .collect();
            return json!({
                "error": format!(
                    "No task file “{}”. Task files: {}.",
                    one_line(file_arg, 60),
                    if names.is_empty() { "none yet; make one with brain_task_plan".to_string() } else { names.join(", ") }
                )
            });
        };
        vec![rref]
    };
    let mut out = Vec::new();
    let mut chars = 0usize;
    for (idx, rref) in refs.iter().enumerate() {
        let Some(doc) = load_doc(project, rref) else {
            continue;
        };
        let mine_first = idx == 0;
        let items: Vec<&BrainTaskItem> = doc
            .doc
            .items
            .iter()
            .filter(|it| {
                (mode == "all" || (it.status != "done" && it.status != "dropped"))
                    && (mode != "mine" || it.owner == agent)
            })
            .collect();
        let keeper_part = st
            .file_owner
            .get(&ref_key(rref))
            .map(|o| format!(" · kept by {}", token_of(o)))
            .unwrap_or_default();
        let head = format!(
            "[[{}]] ({}) — {}{}",
            name_of(&rref.path),
            rref.path,
            progress(&doc.doc.items),
            keeper_part
        );
        let free: Vec<&BrainTaskItem> = ready_items(&doc.doc.items)
            .into_iter()
            .filter(|it| it.owner.is_empty())
            .collect();
        let limit = if mine_first { 40 } else { 12 };
        let shown: Vec<String> = items.iter().take(limit).map(|it| item_text(it)).collect();
        let mut lines = vec![head];
        if shown.is_empty() {
            lines.push("(nothing open)".to_string());
        } else {
            lines.extend(shown.iter().cloned());
        }
        if items.len() > shown.len() {
            lines.push(format!(
                "… {} more; read it with file: “{}”.",
                items.len() - shown.len(),
                name_of(&rref.path)
            ));
        }
        if !free.is_empty() && mode != "mine" {
            let fids: Vec<&str> = free.iter().take(8).map(|it| it.id.as_str()).collect();
            lines.push(format!("Free to take now: {}", fids.join(", ")));
        }
        let block = lines.join("\n");
        if chars + block.len() > 7000 && !out.is_empty() {
            let rest: Vec<String> = refs[out.len()..].iter().map(|r| name_of(&r.path)).collect();
            out.push(format!(
                "… more lists: {} (read one with file).",
                rest.join(", ")
            ));
            break;
        }
        chars += block.len();
        out.push(block);
    }
    if out.is_empty() {
        json!("Nothing to show.")
    } else {
        json!(out.join("\n\n"))
    }
}

pub fn digest(project: &Path, selected: Option<&str>, st: &TasksState, solo: bool) -> String {
    let b = resolve_brain_name(project, selected, st);
    if b.is_empty() {
        return String::new();
    }
    let mut refs = Vec::new();
    if let Some(ref m) = st.master {
        refs.push(m.clone());
    }
    if !solo {
        for (id, rref) in &st.by_agent {
            if MANAGER_RE.is_match(id) && !refs.iter().any(|r| ref_key(r) == ref_key(rref)) {
                refs.push(rref.clone());
            }
        }
    }
    let mut parts = Vec::new();
    for rref in refs.into_iter().take(8) {
        if let Some(doc) = load_doc(project, &rref) {
            parts.push(format!(
                "[[{}]] {}",
                name_of(&rref.path),
                progress(&doc.doc.items).replace(" done", "")
            ));
        }
    }
    let mut lines = Vec::new();
    if !parts.is_empty() {
        lines.push(format!("Task lists of this job: {}.", parts.join(" · ")));
    }
    let old = unfinished(project, st, &b, 3);
    if !old.is_empty() {
        lines.push(format!(
            "Earlier task lists with open items: {}. Reuse a list if it matches the current request.",
            old.iter()
                .map(|(n, o)| format!("[[{n}]] ({o} open)"))
                .collect::<Vec<_>>()
                .join(", ")
        ));
    }
    lines.join("\n")
}

pub fn brief(project: &Path, st: &TasksState, agent: &str) -> String {
    let Some(rref) = st.by_agent.get(agent) else {
        return String::new();
    };
    let Some(doc) = load_doc(project, rref) else {
        return String::new();
    };
    let keeper = st.file_owner.get(&ref_key(rref)).map(String::as_str) == Some(agent);
    let mine: Vec<&BrainTaskItem> = doc
        .doc
        .items
        .iter()
        .filter(|it| it.owner == agent && it.status != "done" && it.status != "dropped")
        .collect();
    let free: Vec<&BrainTaskItem> = ready_items(&doc.doc.items)
        .into_iter()
        .filter(|it| it.owner.is_empty())
        .collect();
    let master_suffix = st
        .master
        .as_ref()
        .filter(|m| ref_key(m) != ref_key(rref))
        .map(|m| format!(" The job’s list is [[{}]].", name_of(&m.path)))
        .unwrap_or_default();
    let prefix = if keeper {
        "Your list: ".to_string()
    } else {
        let who = st
            .file_owner
            .get(&ref_key(rref))
            .map_or("your manager", |o| token_of(o));
        format!("The list you work in, kept by {who}: ")
    };
    let mut lines = vec![
        "# The team’s task list (in the brain, Tasks/)".to_string(),
        format!(
            "{prefix}[[{}]] — {}.{}",
            name_of(&rref.path),
            progress(&doc.doc.items),
            master_suffix
        ),
    ];
    if !mine.is_empty() {
        lines.push(if keeper {
            "Your items:".to_string()
        } else {
            "Your items (marked started for you as you begin; tick each done with its checked result):".to_string()
        });
        for it in mine.into_iter().take(12) {
            lines.push(item_text(it));
        }
    }
    if !free.is_empty() {
        let fparts: Vec<String> = free
            .into_iter()
            .take(10)
            .map(|it| format!("{} {}", it.id, one_line(&it.text, 70)))
            .collect();
        lines.push(format!("Free to take: {}", fparts.join("; ")));
    }
    lines.push("Use brain_task: claim before you start a piece, done with the result when you have checked it, block with the reason, add what is missing (the list grows as the work shows what it needs). brain_tasks reads the list.".to_string());
    lines.join("\n")
}

#[allow(clippy::too_many_lines)]
pub fn plan_tasks(
    project: &Path,
    selected: Option<&str>,
    st: &mut TasksState,
    agent: &str,
    args: &Value,
    resolve_map: &BTreeMap<String, String>,
    clock_str: &str,
) -> (Value, Vec<Value>) {
    let mut events = Vec::new();
    let b = resolve_brain_name(project, selected, st);
    if b.is_empty() {
        return (json!({ "error": "This project has no brain yet." }), events);
    }
    let name = one_line(args["name"].as_str().unwrap_or(""), 60);
    if name.is_empty() {
        return (
            json!({ "error": "Give the task file a name (the job or the area it covers)." }),
            events,
        );
    }
    let items = args["items"].as_array().cloned().unwrap_or_default();
    if items.is_empty() {
        return (
            json!({ "error": "Give it items: one line per piece of work, each something that can be checked off." }),
            events,
        );
    }
    if items.len() > MAX_ITEMS {
        return (
            json!({ "error": format!("At most {MAX_ITEMS} items in one list. Make a second list for another area.") }),
            events,
        );
    }
    let part_of = args["part_of"].as_str().unwrap_or("");
    let up = if part_of.is_empty() {
        None
    } else {
        find_task(project, selected, st, part_of, Some(&b))
    };
    if !part_of.is_empty() && up.is_none() {
        return (
            json!({ "error": format!("No task file “{}” to link it to.", one_line(part_of, 60)) }),
            events,
        );
    }
    let parent_ref = up.or_else(|| file_of_agent(st, agent).cloned());
    let first = parent_ref.is_none();
    let mut taken = taken_names(project, &b);
    let title = unique_name(project, &b, &name, &mut taken);
    let (made_items, problems) = build_new_items(&items, &[], "", resolve_map);
    if made_items.is_empty() {
        return (json!({ "error": "The items were empty." }), events);
    }
    let goal = args["goal"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or(&name);
    let mut head = vec![
        format!("Goal: {}", one_line(goal, 400)),
        format!("Owner: {}", token_of(agent)),
    ];
    if let Some(ref pr) = parent_ref {
        head.push(format!("- part of [[{}]]", name_of(&pr.path)));
    }
    head.push(String::new());
    head.push("## Tasks".to_string());
    let rref = BrainRef {
        brain: b.clone(),
        path: format!("{FOLDER}/{title}.md"),
    };
    let item_lines: Vec<String> = made_items.iter().map(line_of).collect();
    let body = head
        .into_iter()
        .chain(item_lines)
        .collect::<Vec<_>>()
        .join("\n");
    let wr = kb::write_note(
        project,
        None,
        &json!({
            "brain": rref.brain,
            "path": rref.path,
            "body": body,
            "summary": format!("{} · {}", progress(&made_items), one_line(goal, 110)),
            "autoLink": true,
            "bookkeeping": true,
        }),
    );
    if wr["ok"].as_bool() != Some(true) {
        return (json!({ "error": wr["error"] }), events);
    }
    st.file_owner.insert(ref_key(&rref), agent.to_string());
    if first {
        if agent == "main" {
            st.master = Some(rref.clone());
        }
        st.by_agent.insert(agent.to_string(), rref.clone());
    }
    if let Some(pr) = parent_ref
        && let Some(mut pd) = load_doc(project, &pr)
        && !pd
            .doc
            .lines
            .iter()
            .any(|l| l.contains(&format!("[[{title}]]")))
    {
        let (added, _) = build_new_items(
            &[json!({
                "text": format!("[[{title}]] {}", one_line(goal, 120)),
                "owner": agent,
            })],
            &pd.doc.items,
            agent,
            resolve_map,
        );
        pd.doc.items.extend(added);
        let _ = commit_doc(
            project,
            &pd,
            Some(&format!("{agent} made [[{title}]]")),
            None,
            clock_str,
            &mut events,
        );
    }
    events.push(json!({
        "type": "changed",
        "ref": rref,
        "count": made_items.len(),
    }));
    let plural = if made_items.len() == 1 { "" } else { "s" };
    let id_list = made_items
        .iter()
        .map(|it| it.id.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    let first_note = if first { "; it is your list now" } else { "" };
    let left_out = if problems.is_empty() {
        String::new()
    } else {
        format!(" Left out: {}.", problems.join("; "))
    };
    (
        json!(format!(
            "Made {} with {} item{plural} ({id_list}){first_note}. Claim an item with brain_task before you start it, tick it with the result when it is checked, and add items as the work shows what is missing.{left_out}",
            rref.path,
            made_items.len()
        )),
        events,
    )
}

fn finish_text(
    action: &str,
    rref: &BrainRef,
    items: &[BrainTaskItem],
    touched: &[BrainTaskItem],
    notes: &[String],
) -> String {
    let verb = match action {
        "claim" => "Took",
        "done" => "Done",
        "block" => "Blocked",
        "add" => "Added",
        "assign" => "Gave",
        "reopen" => "Reopened",
        "drop" => "Dropped",
        _ => "Updated",
    };
    let free: Vec<&BrainTaskItem> = ready_items(items)
        .into_iter()
        .filter(|it| it.owner.is_empty())
        .collect();
    let c = count_of(items);
    let ids = touched
        .iter()
        .map(|it| it.id.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    let mut lines = vec![format!(
        "{verb} {ids} in [[{}]]: {}.",
        name_of(&rref.path),
        progress(items)
    )];
    if c.total > 0 && c.done == c.total {
        lines.push("Every item is done.".to_string());
    } else if !free.is_empty() {
        let fparts: Vec<String> = free
            .into_iter()
            .take(6)
            .map(|it| format!("{} {}", it.id, one_line(&it.text, 60)))
            .collect();
        lines.push(format!("Free to take: {}.", fparts.join("; ")));
    }
    lines.extend(notes.iter().cloned());
    lines.join(" ")
}

#[allow(clippy::too_many_lines, clippy::too_many_arguments)]
pub fn act_tasks(
    project: &Path,
    selected: Option<&str>,
    st: &TasksState,
    agent: &str,
    args: &Value,
    alive_map: &BTreeMap<String, bool>,
    resolve_map: &BTreeMap<String, String>,
    clock_str: &str,
) -> (Value, Vec<Value>) {
    let mut events = Vec::new();
    let b = resolve_brain_name(project, selected, st);
    if b.is_empty() {
        return (json!({ "error": "This project has no brain yet." }), events);
    }
    let action = args["action"]
        .as_str()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if !matches!(
        action.as_str(),
        "claim" | "done" | "block" | "add" | "assign" | "reopen" | "drop"
    ) {
        return (
            json!({ "error": "action is one of: claim, done, block, add, assign, reopen, drop." }),
            events,
        );
    }
    let file_arg = args["file"].as_str().unwrap_or("").trim();
    let rref = if !file_arg.is_empty() {
        let list = files_in(project, &b);
        let Some(hit) = find_in(&list, file_arg, &b) else {
            let names: Vec<String> = list
                .iter()
                .map(|n| name_of(n["path"].as_str().unwrap_or("")))
                .collect();
            return (
                json!({
                    "error": format!(
                        "No task file “{}”. Task files: {}.",
                        one_line(file_arg, 60),
                        if names.is_empty() { "none".to_string() } else { names.join(", ") }
                    )
                }),
                events,
            );
        };
        hit
    } else if let Some(own) = file_of_agent(st, agent) {
        own.clone()
    } else {
        let hint = if agent == "main" {
            "Make one with brain_task_plan."
        } else {
            "Name one with file (brain_tasks lists them)."
        };
        return (
            json!({ "error": format!("You have no task file. {hint}") }),
            events,
        );
    };
    let Some(mut doc) = load_doc(project, &rref) else {
        return (
            json!({ "error": "That task file could not be read." }),
            events,
        );
    };
    let missing_alive = collect_missing_alive(&doc.doc.items, alive_map);
    if action != "add" && !missing_alive.is_empty() {
        return (json!({ "needAlive": missing_alive }), events);
    }
    let who = token_of(agent);
    let mut note = Vec::new();
    let mut touched = Vec::new();

    if action == "add" {
        let list: Vec<Value> = if let Some(arr) = args["items"].as_array().filter(|a| !a.is_empty())
        {
            arr.clone()
        } else if args["text"].as_str().is_some_and(|s| !s.is_empty()) {
            vec![json!({
                "text": args["text"],
                "owner": args["owner"],
                "after": args["after"],
            })]
        } else {
            Vec::new()
        };
        if list.is_empty() {
            return (
                json!({ "error": "add needs text, or items: [{ text, owner?, after? }]." }),
                events,
            );
        }
        if list.len() > MAX_NEW {
            return (
                json!({ "error": format!("At most {MAX_NEW} items at once.") }),
                events,
            );
        }
        let live_cnt = doc
            .doc
            .items
            .iter()
            .filter(|it| it.status != "dropped")
            .count();
        if live_cnt + list.len() > MAX_ITEMS {
            return (
                json!({
                    "error": format!(
                        "This list has {} items; the limit is {MAX_ITEMS}. Make a second list for another area with brain_task_plan (part_of this one).",
                        doc.doc.items.len()
                    )
                }),
                events,
            );
        }
        let mut filtered = Vec::new();
        let mut dupe_cnt = 0usize;
        for entry in list {
            let raw_t = entry
                .as_str()
                .or_else(|| entry.get("text").and_then(Value::as_str))
                .unwrap_or("");
            let t = one_line(raw_t, MAX_TEXT).to_ascii_lowercase();
            let is_dup = !t.is_empty()
                && doc
                    .doc
                    .items
                    .iter()
                    .any(|it| it.text.eq_ignore_ascii_case(&t) && it.status != "dropped");
            if is_dup {
                dupe_cnt += 1;
            } else {
                filtered.push(entry);
            }
        }
        let (made, problems) = build_new_items(&filtered, &doc.doc.items, "", resolve_map);
        if made.is_empty() {
            return (
                json!({
                    "error": if dupe_cnt > 0 { "Those items are in the list already." } else { "The items were empty." }
                }),
                events,
            );
        }
        for it in &made {
            if !it.owner.is_empty() && it.owner != agent && it.owner != "user" {
                events.push(json!({
                    "type": "assigned",
                    "to": it.owner,
                    "by": agent,
                    "ref": rref,
                    "id": it.id,
                    "text": it.text,
                }));
            }
        }
        let id_str = made
            .iter()
            .map(|it| it.id.as_str())
            .collect::<Vec<_>>()
            .join(", ");
        doc.doc.items.extend(made.iter().cloned());
        touched = made;
        if !problems.is_empty() {
            note.push(format!("Left out: {}.", problems.join("; ")));
        }
        if dupe_cnt > 0 {
            note.push(format!("{dupe_cnt} already in the list."));
        }
        if let Err(e) = commit_doc(
            project,
            &doc,
            Some(&format!("{who} added {id_str}")),
            None,
            clock_str,
            &mut events,
        ) {
            return (json!({ "error": e }), events);
        }
        return (
            json!(finish_text(&action, &rref, &doc.doc.items, &touched, &note)),
            events,
        );
    }

    let raw_ids = if args["ids"].is_null() {
        &args["id"]
    } else {
        &args["ids"]
    };
    let joined_ids = if let Some(arr) = raw_ids.as_array() {
        arr.iter()
            .map(std::string::ToString::to_string)
            .collect::<Vec<_>>()
            .join(" ")
    } else if raw_ids.is_null() {
        String::new()
    } else {
        raw_ids
            .as_str()
            .map_or_else(|| raw_ids.to_string(), str::to_string)
    };
    let digits_re = Regex::new(r"\d+").expect("digits re");
    let mut ids = Vec::new();
    for m in digits_re.find_iter(&joined_ids) {
        if let Ok(n) = m.as_str().parse::<usize>() {
            let tid = format!("T{n}");
            if !ids.contains(&tid) {
                ids.push(tid);
            }
        }
    }
    if ids.is_empty() {
        return (
            json!({ "error": format!("{action} needs ids: the T numbers, like [\"T2\",\"T3\"].") }),
            events,
        );
    }
    let missing: Vec<&String> = ids
        .iter()
        .filter(|id| !doc.doc.items.iter().any(|it| it.id == **id))
        .collect();
    if !missing.is_empty() {
        let m_joined = missing
            .iter()
            .map(|s| s.as_str())
            .collect::<Vec<_>>()
            .join(", ");
        let verb = if missing.len() > 1 { "are" } else { "is" };
        let have: Vec<&str> = doc.doc.items.iter().map(|it| it.id.as_str()).collect();
        return (
            json!({
                "error": format!(
                    "{m_joined} {verb} not in “{}”. Its items: {}.",
                    name_of(&rref.path),
                    have.join(", ")
                )
            }),
            events,
        );
    }
    let res_raw = args["result"]
        .as_str()
        .or_else(|| args["reason"].as_str())
        .unwrap_or("");
    let result = one_line(res_raw, MAX_RESULT);
    let target = if action == "assign" {
        owner_id(args["owner"].as_str().unwrap_or(""), resolve_map)
    } else {
        String::new()
    };
    if action == "assign" && target.is_empty() {
        return (
            json!({ "error": "assign needs owner: an agent id like m1.w2, lead or user." }),
            events,
        );
    }
    if (action == "block" || action == "drop") && result.is_empty() {
        return (
            json!({ "error": format!("{action} needs the reason (result): what is in the way, or why the item goes.") }),
            events,
        );
    }
    if action == "done" && result.is_empty() {
        note.push("A result (a path, a command that passed, a number) makes the tick checkable; add one next time.".to_string());
    }
    let keeper = st.file_owner.get(&ref_key(&rref)).map(String::as_str) == Some(agent);
    let mut refused = Vec::new();
    for tid in &ids {
        let Some(it) = doc.doc.items.iter_mut().find(|x| x.id == *tid) else {
            continue;
        };
        let may = agent == "main"
            || it.owner.is_empty()
            || it.owner == agent
            || keeper
            || !is_alive_default(&it.owner, Some(alive_map));
        if !may {
            refused.push(format!(
                "{tid} belongs to {} (brain_talk them, or ask the keeper of the list)",
                token_of(&it.owner)
            ));
            continue;
        }
        match action.as_str() {
            "claim" => {
                if it.status == "done" || it.status == "dropped" {
                    refused.push(format!("{tid} is {}", it.status));
                    continue;
                }
                if !it.owner.is_empty()
                    && it.owner != agent
                    && is_alive_default(&it.owner, Some(alive_map))
                    && it.status == "doing"
                {
                    refused.push(format!("{tid} is taken by {}", token_of(&it.owner)));
                    continue;
                }
                it.owner = agent.to_string();
                it.status = "doing".to_string();
                it.result.clear();
            }
            "done" => {
                if it.owner.is_empty() {
                    it.owner = agent.to_string();
                }
                it.status = "done".to_string();
                it.result.clone_from(&result);
            }
            "block" => {
                it.status = "blocked".to_string();
                it.result.clone_from(&result);
                if it.owner.is_empty() {
                    it.owner = agent.to_string();
                }
            }
            "drop" => {
                it.status = "dropped".to_string();
                it.result.clone_from(&result);
            }
            "reopen" => {
                it.status = "open".to_string();
                it.result.clone_from(&result);
            }
            "assign" => {
                it.owner.clone_from(&target);
                if it.status == "doing" || it.status == "blocked" {
                    it.status = "open".to_string();
                }
                if target != agent && target != "user" {
                    events.push(json!({
                        "type": "assigned",
                        "to": target,
                        "by": agent,
                        "ref": rref,
                        "id": it.id,
                        "text": it.text,
                    }));
                }
            }
            _ => {}
        }
        touched.push(it.clone());
    }
    if touched.is_empty() {
        return (
            json!({ "error": format!("{}.", refused.join("; ")) }),
            events,
        );
    }
    if !refused.is_empty() {
        note.push(format!("Not changed: {}.", refused.join("; ")));
    }
    if action == "done" || action == "drop" {
        let done_ids: BTreeSet<String> = doc
            .doc
            .items
            .iter()
            .filter(|it| it.status == "done" || it.status == "dropped")
            .map(|it| it.id.clone())
            .collect();
        let touched_ids: BTreeSet<String> = touched.iter().map(|it| it.id.clone()).collect();
        let because: Vec<String> = touched.iter().map(|it| it.id.clone()).collect();
        let fo = st
            .file_owner
            .get(&ref_key(&rref))
            .map_or("", String::as_str);
        for it in &doc.doc.items {
            if it.status == "open"
                && !it.after.is_empty()
                && it.after.iter().all(|x| done_ids.contains(x))
                && it.after.iter().any(|x| touched_ids.contains(x))
            {
                let to = if it.owner.is_empty() { fo } else { &it.owner };
                events.push(json!({
                    "type": "ready",
                    "to": to,
                    "ref": rref,
                    "id": it.id,
                    "text": it.text,
                    "because": because,
                }));
            }
        }
    }
    let tid_list: Vec<&str> = touched.iter().map(|it| it.id.as_str()).collect();
    let res_suffix = if !result.is_empty() && action != "done" {
        format!(" ({})", one_line(&result, 60))
    } else {
        String::new()
    };
    let log_str = format!("{who} {action} {}{res_suffix}", tid_list.join(", "));
    if let Err(e) = commit_doc(project, &doc, Some(&log_str), None, clock_str, &mut events) {
        return (json!({ "error": e }), events);
    }
    (
        json!(finish_text(&action, &rref, &doc.doc.items, &touched, &note)),
        events,
    )
}
