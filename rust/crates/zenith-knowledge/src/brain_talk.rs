//! Team discussion threads (`Talk/` notes in the brain), status/entry parsing,
//! formatting, overview/open-block ranking, and manual user-entry diffing matching `app/brain-talk.cjs`.

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::sync::LazyLock;
use zenith_core::textutil::{name_of, one_line};

pub const FOLDER: &str = "Talk";
pub const MAX_TEXT: usize = 2400;
pub const MAX_ENTRIES: usize = 80;
pub const ESCALATE: usize = 6;
pub const READ_CHARS: usize = 7000;

static ENTRY_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^- (\d\d:\d\d) ([^\s:]+)(?: → ((?:@[^\s,:]+)(?:, @[^\s,:]+)*))?( ✔ decided(?: \{([^}]*)\})?)?: ?(.*)$")
        .expect("entry regex")
});
static THREAD_HEAD_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^##\s+thread\s*$").expect("thread head regex"));
static INDENT_CONT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s{2,}\S").expect("indent cont regex"));
static RAW_BULLET_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*[-*+]\s+").expect("raw bullet regex"));
static PEOPLE_SPLIT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r",\s*").expect("people split"));
static TOPIC_STRIP_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^\s*\[\[|\]\]\s*$|\.md$|^talk/").expect("topic strip regex")
});
static WS_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").expect("ws regex"));

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TalkEntry {
    pub at: String,
    pub who: String,
    pub to: Vec<String>,
    pub decided: bool,
    pub key: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedThread {
    pub head: Vec<String>,
    pub entries: Vec<TalkEntry>,
    pub topic: String,
    pub people: String,
}

#[must_use]
pub fn topic_key(t: &str) -> String {
    let stripped = TOPIC_STRIP_RE.replace_all(t, "");
    WS_RE
        .replace_all(&stripped, " ")
        .trim()
        .to_ascii_lowercase()
}

#[must_use]
pub fn clean_text(s: &str) -> String {
    let norm = s.replace("\r\n", "\n").replace('\r', "\n");
    let joined = norm
        .split('\n')
        .map(str::trim_end)
        .filter(|l| !l.trim().is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    joined.trim().chars().take(MAX_TEXT).collect()
}

fn header_field(head: &[String], name: &str) -> String {
    let prefix = format!("{}:", name.to_ascii_lowercase());
    for line in head {
        if line.len() >= prefix.len() && line[..prefix.len()].eq_ignore_ascii_case(&prefix) {
            return line[prefix.len()..].trim().to_string();
        }
    }
    String::new()
}

#[must_use]
pub fn parse_thread(body: &str) -> ParsedThread {
    let lines: Vec<String> = body.split('\n').map(str::to_string).collect();
    let at = lines.iter().position(|l| THREAD_HEAD_RE.is_match(l));
    let head = match at {
        Some(idx) => lines[..idx].to_vec(),
        None => lines.clone(),
    };
    let mut entries: Vec<TalkEntry> = Vec::new();
    if let Some(idx) = at {
        for l in &lines[idx + 1..] {
            if let Some(cap) = ENTRY_RE.captures(l) {
                let to = cap.get(3).map_or_else(Vec::new, |m| {
                    PEOPLE_SPLIT_RE
                        .split(m.as_str())
                        .map(|x| x.trim_start_matches('@').to_ascii_lowercase())
                        .collect()
                });
                entries.push(TalkEntry {
                    at: cap[1].to_string(),
                    who: cap[2].to_string(),
                    to,
                    decided: cap.get(4).is_some(),
                    key: cap.get(5).map_or("", |m| m.as_str()).to_string(),
                    text: cap[6].to_string(),
                    raw: None,
                });
            } else if INDENT_CONT_RE.is_match(l) && !entries.is_empty() {
                if let Some(last) = entries.last_mut() {
                    last.text.push('\n');
                    last.text.push_str(l.trim());
                }
            } else if !l.trim().is_empty() {
                entries.push(TalkEntry {
                    at: String::new(),
                    who: "user".to_string(),
                    to: Vec::new(),
                    decided: false,
                    key: String::new(),
                    text: RAW_BULLET_RE.replace(l, "").trim().to_string(),
                    raw: Some(l.clone()),
                });
            }
        }
    }
    let topic = header_field(&head, "Topic");
    let people = header_field(&head, "People");
    ParsedThread {
        head,
        entries,
        topic,
        people,
    }
}

#[must_use]
pub fn entry_line(e: &TalkEntry) -> String {
    if let Some(raw) = &e.raw {
        return raw.clone();
    }
    let to = if e.to.is_empty() {
        String::new()
    } else {
        format!(
            " → {}",
            e.to.iter()
                .map(|t| format!("@{t}"))
                .collect::<Vec<_>>()
                .join(", ")
        )
    };
    let dec = if e.decided {
        if e.key.is_empty() {
            " ✔ decided".to_string()
        } else {
            format!(" ✔ decided {{{}}}", e.key)
        }
    } else {
        String::new()
    };
    let mut lines = e.text.split('\n');
    let first = lines.next().unwrap_or("");
    let mut out = format!("- {} {}{to}{dec}: {first}", e.at, e.who);
    for l in lines {
        out.push_str("\n  ");
        out.push_str(l);
    }
    out
}

#[must_use]
pub fn status_of(entries: &[TalkEntry]) -> &'static str {
    let last_dec = entries.iter().rposition(|e| e.decided);
    match last_dec {
        Some(idx) if !entries[idx + 1..].iter().any(|e| !e.to.is_empty()) => "settled",
        _ => "open",
    }
}

pub fn set_field(head: &mut Vec<String>, name: &str, value: &str) {
    let prefix = format!("{}:", name.to_ascii_lowercase());
    let line = format!("{name}: {value}");
    if let Some(pos) = head
        .iter()
        .position(|l| l.len() >= prefix.len() && l[..prefix.len()].eq_ignore_ascii_case(&prefix))
    {
        head[pos] = line;
    } else {
        let at = head
            .iter()
            .position(|l| l.starts_with("- "))
            .unwrap_or(head.len());
        head.insert(at, line);
    }
}

#[must_use]
pub fn text_of(doc: &ParsedThread) -> String {
    let mut head = Vec::new();
    let mut prev_nonempty = false;
    for l in &doc.head {
        let nonempty = !l.trim().is_empty();
        if nonempty || prev_nonempty {
            head.push(l.clone());
        }
        prev_nonempty = nonempty;
    }
    while head.last().is_some_and(|l| l.trim().is_empty()) {
        head.pop();
    }
    let mut out = head;
    out.push(String::new());
    out.push("## Thread".to_string());
    for e in &doc.entries {
        out.push(entry_line(e));
    }
    out.join("\n")
}

#[must_use]
pub fn summary_of(doc: &ParsedThread) -> String {
    let suffix = doc.entries.last().map_or_else(String::new, |last| {
        format!(" · {}: {}", last.who, one_line(&last.text, Some(90)))
    });
    let noun = if doc.entries.len() == 1 {
        "entry"
    } else {
        "entries"
    };
    format!(
        "{} · {} {noun}{suffix}",
        status_of(&doc.entries),
        doc.entries.len()
    )
}

#[must_use]
pub fn people_line(existing: &str, id: &str, name: &str) -> String {
    let mut have: Vec<String> = Vec::new();
    let mut cur = String::new();
    for part in existing.split(',') {
        let trimmed = part.trim_start();
        let is_id = !cur.is_empty()
            && (trimmed.starts_with("lead")
                || trimmed.starts_with("user")
                || trimmed.starts_with('m') && trimmed.as_bytes().get(1).is_some_and(u8::is_ascii_digit));
        if is_id {
            if !cur.trim().is_empty() {
                have.push(cur.trim().to_string());
            }
            cur = part.to_string();
        } else {
            if !cur.is_empty() {
                cur.push(',');
            }
            cur.push_str(part);
        }
    }
    if !cur.trim().is_empty() {
        have.push(cur.trim().to_string());
    }
    let space_prefix = format!("{id} ");
    if have.iter().any(|p| p == id || p.starts_with(&space_prefix)) {
        return have.join(", ");
    }
    if name.is_empty() {
        have.push(id.to_string());
    } else {
        have.push(format!("{id} “{}”", one_line(name, Some(30))));
    }
    have.join(", ")
}

#[must_use]
pub fn participants_of(entries: &[TalkEntry]) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for e in entries {
        let low = e.who.to_ascii_lowercase();
        if seen.insert(low.clone()) {
            out.push(low);
        }
    }
    out
}

#[must_use]
pub fn thread_text(rel_path: &str, doc: &ParsedThread) -> String {
    let lines: Vec<String> = doc.entries.iter().map(entry_line).collect();
    let mut cut = 0usize;
    let mut out = lines.join("\n");
    while out.chars().count() > READ_CHARS && lines.len().saturating_sub(cut) > 3 {
        cut += 1;
        out = lines[cut..].join("\n");
    }
    let cut_line = if cut > 0 {
        format!(
            "… {cut} earlier {} cut; open the note for them.\n",
            if cut == 1 { "entry" } else { "entries" }
        )
    } else {
        String::new()
    };
    let people_part = if doc.people.is_empty() {
        String::new()
    } else {
        format!(" · {}", doc.people)
    };
    format!(
        "[[{}]] — {}{people_part}\n{cut_line}{out}",
        name_of(rel_path),
        status_of(&doc.entries)
    )
}

#[must_use]
pub fn describe_thread(rel_path: &str, doc: &ParsedThread) -> Value {
    let name = name_of(rel_path);
    let last = doc.entries.last().cloned();
    let asked = doc
        .entries
        .iter()
        .rev()
        .find(|e| !e.to.is_empty())
        .cloned();
    json!({
        "name": name,
        "topic": if doc.topic.is_empty() { name } else { doc.topic.clone() },
        "status": status_of(&doc.entries),
        "count": doc.entries.len(),
        "last": last,
        "asked": asked,
        "people": participants_of(&doc.entries),
    })
}

#[must_use]
pub fn line_of_desc(d: &Value) -> String {
    let name = d.get("name").and_then(Value::as_str).unwrap_or("");
    let status = d.get("status").and_then(Value::as_str).unwrap_or("open");
    let count = d.get("count").and_then(Value::as_u64).unwrap_or(0);
    let noun = if count == 1 { "entry" } else { "entries" };
    let mut line = format!("- [[{name}]] — {status} · {count} {noun}");
    if status == "open"
        && let Some(asked) = d.get("asked").filter(|v| !v.is_null())
    {
        let who = asked.get("who").and_then(Value::as_str).unwrap_or("");
        let tos = asked
            .get("to")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .filter_map(Value::as_str)
            .map(|t| if t == "lead" { "the lead" } else { t })
            .collect::<Vec<_>>()
            .join(", ");
        let _ = write!(line, " · {who} asks {tos}");
    }
    if let Some(last) = d.get("last").filter(|v| !v.is_null()) {
        let at = last.get("at").and_then(Value::as_str).unwrap_or("");
        let who = last.get("who").and_then(Value::as_str).unwrap_or("");
        let txt = last.get("text").and_then(Value::as_str).unwrap_or("");
        let _ = write!(line, " · last {at} {who}: {}", one_line(txt, Some(100)));
    }
    line
}

#[must_use]
pub fn user_entries(before: &str, body: &str) -> Vec<TalkEntry> {
    let mut had: BTreeMap<String, usize> = BTreeMap::new();
    for l in before.split('\n') {
        *had.entry(l.trim().to_string()).or_insert(0) += 1;
    }
    let doc = parse_thread(body);
    let mut out = Vec::new();
    for mut e in doc.entries {
        let full = entry_line(&e);
        let first_line = full.split('\n').next().unwrap_or("").trim().to_string();
        if let Some(n) = had.get_mut(&first_line)
            && *n > 0
        {
            *n -= 1;
            continue;
        }
        if e.raw.is_some() {
            e.who = "user".to_string();
        }
        out.push(e);
    }
    out
}

#[must_use]
pub fn overview(list: &[Value]) -> String {
    if list.is_empty() {
        return String::new();
    }
    let mut lines = vec!["# Threads (Talk/ in the brain)".to_string()];
    for d in list.iter().filter(|d| d.get("status").and_then(Value::as_str) == Some("open")) {
        lines.push(line_of_desc(d));
    }
    let settled: Vec<&Value> = list
        .iter()
        .filter(|d| d.get("status").and_then(Value::as_str) == Some("settled"))
        .collect();
    let skip = settled.len().saturating_sub(8);
    for d in &settled[skip..] {
        lines.push(line_of_desc(d));
    }
    lines.join("\n")
}

#[must_use]
pub fn open_block(list: &[Value], asks: &[Value], agent: &str, limit: usize, header: bool) -> String {
    let me = if agent == "main" {
        "lead".to_string()
    } else {
        agent.to_ascii_lowercase()
    };
    let mut open: Vec<&Value> = list
        .iter()
        .filter(|d| d.get("status").and_then(Value::as_str) == Some("open"))
        .collect();
    if open.is_empty() {
        return String::new();
    }
    let score = |d: &&Value| -> usize {
        let name = d.get("name").and_then(Value::as_str).unwrap_or("");
        let in_people = d
            .get("people")
            .and_then(Value::as_array)
            .is_some_and(|arr| arr.iter().any(|x| x.as_str() == Some(me.as_str())));
        let has_ask = asks.iter().any(|q| {
            !q.get("answered").and_then(Value::as_bool).unwrap_or(false)
                && q.get("to").and_then(Value::as_str) == Some(me.as_str())
                && q.get("name").and_then(Value::as_str) == Some(name)
        });
        usize::from(in_people) + if has_ask { 2 } else { 0 }
    };
    open.sort_by_key(|a| std::cmp::Reverse(score(a)));
    let n = if limit == 0 { 6 } else { limit };
    let head = if header {
        "# Open threads in the brain (Talk/; read one with brain_talks, answer with brain_talk)\n"
    } else {
        "Open threads:\n"
    };
    let mut body = open.iter().take(n).map(|d| line_of_desc(d)).collect::<Vec<_>>().join("\n");
    if open.len() > n {
        let _ = write!(body, "\n… {} more.", open.len() - n);
    }
    format!("{head}{body}")
}

/// Render `Plan/<Job> plan.md` body Markdown from plan fields and recent changes.
#[must_use]
pub fn render_plan_note(o: &Value, changes: &[String]) -> String {
    let goal = o
        .get("goal")
        .or_else(|| o.get("request"))
        .or_else(|| o.get("plan"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let mut out = vec![format!("Goal: {}", one_line(goal, Some(600)))];
    if let Some(arr) = o.get("success").and_then(Value::as_array)
        && !arr.is_empty()
    {
        let items: Vec<String> = arr
            .iter()
            .filter_map(Value::as_str)
            .map(|s| one_line(s, Some(200)))
            .collect();
        out.push(format!("Done when: {}", items.join(" \u{00B7} ")));
    }
    let ver = o.get("version").and_then(Value::as_u64).unwrap_or(0);
    out.push(format!("Version: {ver}"));
    if let Some(master) = o.get("master").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        out.push(format!("- tasks [[{master}]]"));
    }
    let plan_txt = o
        .get("plan")
        .and_then(Value::as_str)
        .unwrap_or("(not written yet)")
        .trim();
    out.push(String::new());
    out.push("## Plan".to_string());
    out.push(plan_txt.to_string());

    if let Some(st) = o.get("structure").and_then(Value::as_str).filter(|s| !s.trim().is_empty()) {
        let by = o.get("structureBy").and_then(Value::as_str).unwrap_or("a manager");
        out.push(String::new());
        out.push("## Structure".to_string());
        out.push(format!("> By {by}"));
        out.push(String::new());
        out.push(st.trim().to_string());
    }
    if let Some(sh) = o.get("shared").and_then(Value::as_array)
        && !sh.is_empty()
    {
        out.push(String::new());
        out.push("## Shared files".to_string());
        for s in sh {
            let p = s.get("path").and_then(Value::as_str).unwrap_or("");
            let ow = s.get("owner").and_then(Value::as_str).unwrap_or("");
            out.push(format!("- `{p}` ({ow})"));
        }
    }
    let keep = usize::try_from(o.get("keep").and_then(Value::as_u64).unwrap_or(40)).unwrap_or(40);
    let start = changes.len().saturating_sub(keep);
    out.push(String::new());
    out.push("## Changes".to_string());
    for c in &changes[start..] {
        out.push(format!("- {c}"));
    }
    out.join("\n")
}

/// Extract updated `## Plan` and `## Structure` blocks from a hand-edited plan note.
#[must_use]
pub fn parse_plan_note(body: &str) -> Value {
    const SECTIONS: &[&str] = &["Plan", "Structure", "Shared files", "Changes"];
    let clean = body.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<&str> = clean.split('\n').collect();
    let mut at: [Option<usize>; 4] = [None; 4];
    let mut from = 0usize;
    for (idx, sec) in SECTIONS.iter().enumerate() {
        let want = sec.to_ascii_lowercase();
        if let Some(pos) = lines[from..].iter().position(|l| {
            l.strip_prefix("##")
                .is_some_and(|rest| rest.trim().eq_ignore_ascii_case(&want))
        }) {
            at[idx] = Some(from + pos);
            from = from + pos + 1;
        }
    }
    let extract = |idx: usize| -> String {
        let Some(start) = at[idx] else {
            return String::new();
        };
        let end = at.iter().flatten().copied().filter(|&p| p > start).min().unwrap_or(lines.len());
        lines[start + 1..end].join("\n").trim().to_string()
    };
    let mut plan = extract(0);
    if plan == "(not written yet)" {
        plan.clear();
    }
    let raw_struct = extract(1);
    let structure = if let Some(after) = raw_struct.strip_prefix("> By ") {
        after.split_once('\n').map_or("", |x| x.1).trim().to_string()
    } else if raw_struct.starts_with('>') && raw_struct.contains("By ") {
        raw_struct.split_once('\n').map_or("", |x| x.1).trim().to_string()
    } else {
        raw_struct
    };
    json!({ "plan": plan, "structure": structure })
}
