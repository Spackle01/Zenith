//! Obsidian-compatible Brain Markdown vault engine matching `app/brain.cjs`.

use chrono::Utc;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::{SystemTime, UNIX_EPOCH};
use zenith_core::fsutil::write_atomic;

pub const FOLDER: &str = "Brains";
const LEGACY: &str = "Brain";
const HOME: &str = "Home.md";
const DEFAULT_NAME: &str = "Main";
pub const COLORS: &[&str] = &[
    "red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink",
];
pub const MAX_CHARS: usize = 6000;
pub const MAX_LINES: usize = 140;
const MAX_INDEX_CHARS: usize = 24_000;
const MAX_INDEX_LINES: usize = 400;
const MAX_NOTES: usize = 800;
const MAX_DEPTH: usize = 8;
const MAX_TITLE: usize = 90;
const MAX_BRAIN_NAME: usize = 48;
const SETTINGS_DIR: &str = ".zenith";
const GROUP_FILE: &str = "graph.json";
const GROUP_COLORS: &[&str] = &[
    "blue", "green", "orange", "purple", "red", "cyan", "yellow", "pink",
];
const MAX_GROUPS: usize = 16;
const KIND_GROUPS: &[(&str, &str)] = &[
    ("Tasks", "yellow"),
    ("Plan", "yellow"),
    ("Talk", "pink"),
    ("Project", "blue"),
    ("Decisions", "green"),
    ("Gotchas", "red"),
    ("How-to", "orange"),
    ("Concepts", "purple"),
    ("Sources", "cyan"),
];
const TEAM_GROUPS: usize = 3;

static WIKILINK_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"!?\[\[([^\]\n]{1,160})\]\]").expect("wikilink regex"));
static WIKILINK_SIMPLE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[\[([^\]|]+)(?:\|[^\]]+)?\]\]").expect("wikilink simple"));
static FENCED_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"```[\s\S]*?```").expect("fenced re"));
static INLINE_CODE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"`[^`\n]*`").expect("inline code re"));
static IMG_MD_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"!\[([^\]]*)\]\([^)]*\)").expect("img md re"));
static LINK_MD_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[([^\]]*)\]\([^)]*\)").expect("link md re"));
static WIKI_DISP_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]").expect("wiki disp re"));
static INLINE_TAG_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(^|[\s(\[{>])#([\p{L}\p{N}][\p{L}\p{N}/_-]*)").expect("inline tag re")
});
static H1_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?m)^\s*#\s+(.+?)\s*#*\s*$").expect("h1 re"));
static HEAD_KV_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^([A-Za-z_][\w-]*)\s*:\s*(.*)$").expect("kv re"));

fn one_line(s: &str) -> String {
    s.chars()
        .map(|c| {
            if matches!(c, '\r' | '\n' | '\t') {
                ' '
            } else {
                c
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn cut(s: &str, max_chars: usize) -> String {
    let line = one_line(s);
    if line.chars().count() <= max_chars {
        return line;
    }
    let prefix: String = line.chars().take(max_chars.saturating_sub(1)).collect();
    format!("{prefix}…")
}

fn strip_md(s: &str) -> String {
    let no_img = IMG_MD_RE.replace_all(s, "$1");
    let no_link = LINK_MD_RE.replace_all(&no_img, "$1");
    let no_wiki = WIKI_DISP_RE.replace_all(&no_link, |caps: &regex::Captures<'_>| {
        caps.get(2)
            .or_else(|| caps.get(1))
            .map_or(String::new(), |m| m.as_str().to_string())
    });
    let cleaned: String = no_wiki
        .chars()
        .filter(|ch| !matches!(ch, '*' | '_' | '~' | '`' | '>' | '#'))
        .collect();
    one_line(&cleaned)
}

fn sys_time_ms(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

fn today_iso() -> String {
    Utc::now().format("%Y-%m-%d").to_string()
}

fn date_iso_from_ms(ms: u64) -> String {
    chrono::DateTime::<Utc>::from(UNIX_EPOCH + std::time::Duration::from_millis(ms))
        .format("%Y-%m-%d")
        .to_string()
}

fn bad_part(part: &str) -> bool {
    if part.is_empty()
        || part == "."
        || part == ".."
        || part.starts_with('.')
        || part.ends_with(['.', ' '])
    {
        return true;
    }
    if part
        .chars()
        .any(|c| (c as u32) < 0x20 || "<>:\"|?*".contains(c))
    {
        return true;
    }
    let stem = part.split('.').next().unwrap_or("").to_ascii_lowercase();
    matches!(
        stem.as_str(),
        "con"
            | "prn"
            | "aux"
            | "nul"
            | "com1"
            | "com2"
            | "com3"
            | "com4"
            | "com5"
            | "com6"
            | "com7"
            | "com8"
            | "com9"
            | "lpt1"
            | "lpt2"
            | "lpt3"
            | "lpt4"
            | "lpt5"
            | "lpt6"
            | "lpt7"
            | "lpt8"
            | "lpt9"
    )
}

/// Validate a brain vault directory name.
pub fn validate_brain_name(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .chars()
        .map(|c| if (c as u32) < 0x20 { ' ' } else { c })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(MAX_BRAIN_NAME)
        .collect();
    let s = cleaned.trim();
    if s.is_empty()
        || s.starts_with('.')
        || s.chars().any(|c| "\\/:*?\"<>|".contains(c))
        || s.ends_with(['.', ' '])
        || bad_part(s)
    {
        return None;
    }
    Some(s.to_string())
}

/// Validate and normalize a folder path inside a brain.
pub fn safe_folder(value: &str) -> Option<String> {
    let clean = value
        .replace('\\', "/")
        .trim()
        .trim_matches('/')
        .to_string();
    if clean.is_empty() || clean == "." {
        return Some(String::new());
    }
    let parts: Vec<&str> = clean.split('/').collect();
    if parts.len() > MAX_DEPTH {
        return None;
    }
    if parts.iter().any(|p| bad_part(p)) {
        return None;
    }
    Some(parts.join("/"))
}

/// Validate and normalize a note path inside a brain (`*.md`).
pub fn safe_note_rel(raw: &str) -> Option<String> {
    let mut clean = raw
        .replace('\\', "/")
        .trim()
        .trim_start_matches('/')
        .to_string();
    if clean.is_empty()
        || (clean.len() >= 2
            && clean.as_bytes()[0].is_ascii_alphabetic()
            && clean.as_bytes()[1] == b':')
    {
        return None;
    }
    if !clean.to_ascii_lowercase().ends_with(".md") {
        clean.push_str(".md");
    }
    let parts: Vec<&str> = clean.split('/').collect();
    if parts.len() > MAX_DEPTH + 1 {
        return None;
    }
    if parts.iter().any(|p| bad_part(p)) || clean.len() > 180 {
        return None;
    }
    Some(parts.join("/"))
}

/// Sanitize a note title into a Windows/POSIX safe filename stem matching `fileNameOf`.
pub fn file_name_of(title: &str) -> String {
    let replaced: String = one_line(title)
        .chars()
        .map(|c| if "\\/:*?\"<>|".contains(c) { '-' } else { c })
        .collect();
    let collapsed = one_line(&replaced);
    let trimmed = collapsed
        .trim_start_matches(['.', ' ', '-'])
        .trim_end_matches(['.', ' ']);
    let clipped: String = trimmed.chars().take(MAX_TITLE).collect();
    let out = clipped.trim();
    if out.is_empty() {
        "Untitled".to_string()
    } else {
        out.to_string()
    }
}

/// Normalize one `#tag` matching `brain.cjs` `tagOf`.
pub fn tag_of(raw: &str) -> String {
    let trimmed = raw.trim().trim_start_matches('#').to_ascii_lowercase();
    let dashed = trimmed.split_whitespace().collect::<Vec<_>>().join("-");
    let cleaned: String = dashed
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, '/' | '_' | '-'))
        .collect();
    let trimmed_dashes = cleaned.trim_matches('-');
    let mut collapsed = String::with_capacity(trimmed_dashes.len());
    let mut prev_slash = false;
    for ch in trimmed_dashes.chars() {
        if ch == '/' {
            if !prev_slash {
                collapsed.push('/');
            }
            prev_slash = true;
        } else {
            collapsed.push(ch);
            prev_slash = false;
        }
    }
    if collapsed.is_empty()
        || collapsed.chars().count() > 48
        || !collapsed.chars().next().is_some_and(char::is_alphanumeric)
    {
        String::new()
    } else {
        collapsed
    }
}

fn normalize_tags(values: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = BTreeSet::new();
    for raw in values {
        let t = tag_of(raw);
        if !t.is_empty() && seen.insert(t.clone()) {
            out.push(t);
            if out.len() >= 12 {
                break;
            }
        }
    }
    out
}

fn tags_of(val: Option<&str>) -> Vec<String> {
    let Some(s) = val.map(str::trim).filter(|s| !s.is_empty()) else {
        return Vec::new();
    };
    let inner = s
        .strip_prefix('[')
        .and_then(|rest| rest.strip_suffix(']'))
        .unwrap_or(s);
    let parts: Vec<String> = inner.split(',').map(str::to_string).collect();
    normalize_tags(&parts)
}

fn body_inline_tags(body: &str) -> Vec<String> {
    let no_fences = FENCED_RE.replace_all(body, " ");
    let no_code = INLINE_CODE_RE.replace_all(&no_fences, " ");
    let text = LINK_MD_RE.replace_all(&no_code, "[$1]");
    let mut out = Vec::new();
    for caps in INLINE_TAG_RE.captures_iter(&text) {
        if let Some(m) = caps.get(2) {
            let t = tag_of(m.as_str());
            if !t.is_empty() && !t.chars().all(|c| c.is_ascii_digit()) {
                out.push(t);
                if out.len() >= 30 {
                    break;
                }
            }
        }
    }
    out
}

/// Split YAML frontmatter lines and body matching `brain.cjs` `splitText`.
pub fn split_text(text: &str) -> (Vec<String>, String, bool) {
    let source = text
        .strip_prefix('\u{feff}')
        .unwrap_or(text)
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    let Some(rest) = source.strip_prefix("---\n") else {
        return (Vec::new(), source, false);
    };
    if let Some(idx) = rest.find("\n---") {
        let after = &rest[idx + 4..];
        if after.is_empty() || after.starts_with('\n') {
            let head: Vec<String> = rest[..idx].lines().map(str::to_string).collect();
            let body = after.trim_start_matches('\n').to_string();
            return (head, body, true);
        }
    }
    (Vec::new(), source, false)
}

fn unquote(v: &str) -> String {
    let s = v.trim();
    if s.len() >= 2
        && ((s.starts_with('"') && s.ends_with('"')) || (s.starts_with('\'') && s.ends_with('\'')))
    {
        return s[1..s.len() - 1].replace("\\\"", "\"");
    }
    s.to_string()
}

fn head_get(head: &[String], key: &str) -> Option<String> {
    let want = key.to_ascii_lowercase();
    for line in head.iter().rev() {
        if let Some(caps) = HEAD_KV_RE.captures(line)
            && caps
                .get(1)
                .is_some_and(|m| m.as_str().eq_ignore_ascii_case(&want))
        {
            return Some(unquote(caps.get(2).map_or("", |m| m.as_str())));
        }
    }
    None
}

fn head_set(head: &mut Vec<String>, key: &str, value: &str) {
    let want = key.to_ascii_lowercase();
    let at = head.iter().position(|line| {
        HEAD_KV_RE
            .captures(line)
            .and_then(|c| c.get(1))
            .is_some_and(|m| m.as_str().eq_ignore_ascii_case(&want))
    });
    let text = one_line(value);
    if text.is_empty() {
        if let Some(idx) = at {
            head.remove(idx);
        }
        return;
    }
    let list_val = want == "tags" && text.starts_with('[') && text.ends_with(']');
    let needs_quote = !list_val
        && (text
            .chars()
            .next()
            .is_some_and(|c| " \t#-:[]{}&*!|>'\"%@`".contains(c))
            || text.contains(": ")
            || text.contains(" #")
            || matches!(
                text.to_ascii_lowercase().as_str(),
                "true" | "false" | "null" | "~"
            )
            || text.parse::<f64>().is_ok());
    let safe = if needs_quote {
        format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""))
    } else {
        text
    };
    let line = format!("{key}: {safe}");
    if let Some(idx) = at {
        head[idx] = line;
    } else {
        head.push(line);
    }
}

fn compose(head: &[String], body: &str) -> String {
    let clean = body
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .trim_start_matches('\n')
        .trim_end()
        .to_string();
    if head.is_empty() {
        return if clean.is_empty() {
            String::new()
        } else {
            format!("{clean}\n")
        };
    }
    let mut out = String::from("---\n");
    out.push_str(&head.join("\n"));
    out.push_str("\n---\n\n");
    if !clean.is_empty() {
        out.push_str(&clean);
        out.push('\n');
    }
    out
}

/// Extract wiki-links (`[[Target]]` / `[[Target|Alias]]`) deterministically outside code blocks.
pub fn extract_wikilinks(markdown: &str) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    let no_fences = FENCED_RE.replace_all(markdown, " ");
    let clean = INLINE_CODE_RE.replace_all(&no_fences, " ");
    for cap in WIKILINK_RE.captures_iter(&clean) {
        if let Some(m) = cap.get(1) {
            let target = m
                .as_str()
                .split('|')
                .next()
                .unwrap_or("")
                .split('#')
                .next()
                .unwrap_or("")
                .split('^')
                .next()
                .unwrap_or("")
                .trim();
            let low = target.to_ascii_lowercase();
            if !target.is_empty() && !low.starts_with("http:") && !low.starts_with("https:") {
                let clipped: String = target.chars().take(120).collect();
                if seen.insert(clipped.clone()) {
                    out.push(clipped);
                    if out.len() >= 60 {
                        break;
                    }
                }
            }
        }
    }
    if out.is_empty() {
        // Legacy fallback matcher preserved if code blocks skipped simple test cases
        for cap in WIKILINK_SIMPLE_RE.captures_iter(&clean) {
            if let Some(m) = cap.get(1) {
                let target: String = m.as_str().trim().chars().take(120).collect();
                if !target.is_empty() && seen.insert(target.clone()) {
                    out.push(target);
                }
            }
        }
    }
    out
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteMeta {
    pub brain: String,
    pub path: String,
    pub name: String,
    pub title: String,
    pub tags: Vec<String>,
    pub color: String,
    pub summary: String,
    pub links: Vec<String>,
    pub updated: String,
    pub mtime_ms: u64,
    pub ctime_ms: u64,
    pub size: u64,
    pub lines: usize,
    pub chars: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BrainNoteSummary {
    pub path: String,
    pub name: String,
    pub title: String,
    pub summary: String,
    pub color: String,
    pub links: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GroupEntry {
    pub query: String,
    pub color: String,
}

#[derive(Debug, Clone, Default)]
struct GroupSettings {
    exists: bool,
    groups: Vec<GroupEntry>,
    ignored: Vec<String>,
}

fn title_of(head: &[String], body: &str, file: &str) -> String {
    if let Some(t) = head_get(head, "title")
        && !t.is_empty()
    {
        return cut(&strip_md(&t), MAX_TITLE);
    }
    if let Some(caps) = H1_RE.captures(body)
        && let Some(m) = caps.get(1)
    {
        return cut(&strip_md(m.as_str()), MAX_TITLE);
    }
    let stem = file
        .strip_suffix(".md")
        .or_else(|| file.strip_suffix(".MD"))
        .unwrap_or(file)
        .replace(['-', '_'], " ");
    cut(&stem, MAX_TITLE)
}

fn summary_of(head: &[String], body: &str) -> String {
    if let Some(s) = head_get(head, "summary")
        && !s.is_empty()
    {
        return cut(&strip_md(&s), 180);
    }
    for block in body.split("\n\n") {
        let first = block.trim();
        if first.is_empty()
            || first.starts_with("---")
            || first.starts_with('#')
            || first.starts_with('|')
            || first.starts_with("```")
            || first.starts_with('>')
            || first.starts_with("- ")
            || first.starts_with("* ")
            || first.starts_with("+ ")
        {
            continue;
        }
        let text = strip_md(first);
        if text.chars().count() >= 12 {
            return cut(&text, 160);
        }
    }
    for line in body.lines() {
        let trimmed = line.trim();
        if !trimmed.is_empty() && !trimmed.starts_with('#') {
            return cut(&strip_md(trimmed), 160);
        }
    }
    String::new()
}

/// Migrate legacy `<project>/Brain` into `<project>/Brains/Main` if needed.
pub fn migrate(project: &Path) {
    let old = project.join(LEGACY);
    let dir = project.join(FOLDER);
    if !old.is_dir() || dir.exists() {
        return;
    }
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let target = dir.join(DEFAULT_NAME);
    if fs::rename(&old, &target).is_err() {
        return;
    }
    let old_home = target.join("Brain.md");
    let new_home = target.join(HOME);
    if old_home.exists()
        && !new_home.exists()
        && fs::rename(&old_home, &new_home).is_ok()
        && let Ok(text) = fs::read_to_string(&new_home)
    {
        let next = text
            .lines()
            .map(|l| {
                if l.trim().eq_ignore_ascii_case("title: Brain") {
                    "title: Home"
                } else {
                    l
                }
            })
            .collect::<Vec<_>>()
            .join("\n");
        let _ = write_atomic(&new_home, format!("{next}\n").as_bytes());
    }
}

/// Return sorted brain names in `<project>/Brains`.
pub fn brain_names(project: &Path) -> Vec<String> {
    migrate(project);
    let dir = project.join(FOLDER);
    let Ok(rd) = fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = rd
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || name == "node_modules" {
                return None;
            }
            e.file_type()
                .ok()
                .filter(fs::FileType::is_dir)
                .map(|_| name)
        })
        .collect();
    names.sort_by_key(|a| a.to_ascii_lowercase());
    names
}

/// Resolve brain name by id, active selection, sole/Main default.
pub fn resolve_name(project: &Path, id: Option<&str>, selected: Option<&str>) -> Option<String> {
    let names = brain_names(project);
    if names.is_empty() {
        return None;
    }
    if let Some(want) = id
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
    {
        return names.into_iter().find(|n| n.to_ascii_lowercase() == want);
    }
    if let Some(sel) = selected
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        && let Some(hit) = names.iter().find(|n| n.to_ascii_lowercase() == sel)
    {
        return Some(hit.clone());
    }
    if names.len() == 1 {
        return Some(names[0].clone());
    }
    names
        .iter()
        .find(|n| *n == DEFAULT_NAME)
        .cloned()
        .or_else(|| Some(names[0].clone()))
}

fn brain_ctx(
    project: &Path,
    id: Option<&str>,
    selected: Option<&str>,
) -> Option<(String, PathBuf)> {
    let name = resolve_name(project, id, selected)?;
    let dir = project.join(FOLDER).join(&name);
    dir.is_dir().then_some((name, dir))
}

fn walk_notes_tree(
    dir: &Path,
    root: &Path,
    depth: usize,
    files: &mut Vec<PathBuf>,
    folders: &mut Vec<String>,
    folder_filter: &str,
) {
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    for ent in rd.flatten() {
        let fname = ent.file_name().to_string_lossy().into_owned();
        if fname.starts_with('.') || fname == "node_modules" {
            continue;
        }
        let Ok(ft) = ent.file_type() else {
            continue;
        };
        let abs = ent.path();
        if ft.is_dir() {
            if !folder_filter.is_empty() && fname.to_ascii_lowercase() != folder_filter {
                continue;
            }
            if let Ok(rel) = abs.strip_prefix(root) {
                folders.push(rel.to_string_lossy().replace('\\', "/"));
            }
            if depth < MAX_DEPTH {
                walk_notes_tree(&abs, root, depth + 1, files, folders, "");
            }
        } else if folder_filter.is_empty()
            && ft.is_file()
            && fname.to_ascii_lowercase().ends_with(".md")
        {
            files.push(abs);
        }
    }
}

fn read_note_entry(
    brain_name: &str,
    brain_dir: &Path,
    abs: &Path,
) -> Option<(NoteMeta, Vec<String>, String)> {
    let meta = fs::metadata(abs).ok()?;
    if !meta.is_file() || meta.len() > 400 * 1024 {
        return None;
    }
    let text = fs::read_to_string(abs).ok()?;
    let (head, body, _has) = split_text(&text);
    let rel = abs
        .strip_prefix(brain_dir)
        .unwrap_or(abs)
        .to_string_lossy()
        .replace('\\', "/");
    let file = abs
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("note.md");
    let mut tag_inputs = tags_of(head_get(&head, "tags").as_deref());
    tag_inputs.extend(body_inline_tags(&body));
    let color_word = head_get(&head, "color")
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let mtime_ms = meta.modified().map_or(0, sys_time_ms);
    let ctime_ms = meta.created().map_or(mtime_ms, sys_time_ms);
    let updated = head_get(&head, "updated")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| date_iso_from_ms(mtime_ms));
    let lines = if body.is_empty() {
        0
    } else {
        body.lines().count()
    };
    let nm = NoteMeta {
        brain: brain_name.to_string(),
        path: rel,
        name: file
            .strip_suffix(".md")
            .or_else(|| file.strip_suffix(".MD"))
            .unwrap_or(file)
            .to_string(),
        title: title_of(&head, &body, file),
        tags: normalize_tags(&tag_inputs),
        color: if COLORS.contains(&color_word.as_str()) {
            color_word
        } else {
            String::new()
        },
        summary: summary_of(&head, &body),
        links: extract_wikilinks(&body),
        updated,
        mtime_ms,
        ctime_ms,
        size: meta.len(),
        lines,
        chars: body.chars().count(),
    };
    Some((nm, head, body))
}

fn scan_notes_full(
    brain_name: &str,
    brain_dir: &Path,
    folder_filter: &str,
    names_only: bool,
) -> (Vec<NoteMeta>, Vec<String>, bool) {
    let mut files = Vec::new();
    let mut folders = Vec::new();
    walk_notes_tree(
        brain_dir,
        brain_dir,
        0,
        &mut files,
        &mut folders,
        &folder_filter.to_ascii_lowercase(),
    );
    let truncated = files.len() > MAX_NOTES;
    let mut notes = Vec::new();
    for abs in files.into_iter().take(MAX_NOTES) {
        if names_only {
            let Ok(st) = fs::metadata(&abs) else {
                continue;
            };
            if !st.is_file() || st.len() > 400 * 1024 {
                continue;
            }
            let rel = abs
                .strip_prefix(brain_dir)
                .unwrap_or(&abs)
                .to_string_lossy()
                .replace('\\', "/");
            let file = abs.file_name().and_then(|s| s.to_str()).unwrap_or("");
            let name = file
                .strip_suffix(".md")
                .or_else(|| file.strip_suffix(".MD"))
                .unwrap_or(file)
                .to_string();
            notes.push(NoteMeta {
                brain: brain_name.to_string(),
                path: rel,
                name,
                title: String::new(),
                tags: Vec::new(),
                color: String::new(),
                summary: String::new(),
                links: Vec::new(),
                updated: String::new(),
                mtime_ms: 0,
                ctime_ms: 0,
                size: st.len(),
                lines: 0,
                chars: 0,
            });
        } else if let Some((nm, _, _)) = read_note_entry(brain_name, brain_dir, &abs) {
            notes.push(nm);
        }
    }
    let uniq_folders: Vec<String> = folders
        .into_iter()
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    (notes, uniq_folders, truncated)
}

/// Scan a single brain folder into lightweight summaries (backward compatibility helper).
pub fn scan_brain(brain_dir: &Path) -> Vec<BrainNoteSummary> {
    let name = brain_dir
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(DEFAULT_NAME);
    scan_notes_full(name, brain_dir, "", false)
        .0
        .into_iter()
        .map(|m| BrainNoteSummary {
            path: m.path,
            name: m.name,
            title: m.title,
            summary: m.summary,
            color: m.color,
            links: m.links,
        })
        .collect()
}

fn link_index(notes: &[NoteMeta]) -> BTreeMap<String, String> {
    let mut index = BTreeMap::new();
    for note in notes {
        let no_ext = note
            .path
            .strip_suffix(".md")
            .or_else(|| note.path.strip_suffix(".MD"))
            .unwrap_or(&note.path);
        for key in [&note.name, no_ext, &note.title] {
            let k = key.trim().to_ascii_lowercase();
            if !k.is_empty() && !index.contains_key(&k) {
                index.insert(k, note.path.clone());
            }
        }
    }
    index
}

fn resolve_link(index: &BTreeMap<String, String>, link: &str) -> Option<String> {
    let k = link.trim().to_ascii_lowercase();
    if let Some(hit) = index.get(&k) {
        return Some(hit.clone());
    }
    let no_md = k.strip_suffix(".md").unwrap_or(&k);
    if let Some(hit) = index.get(no_md) {
        return Some(hit.clone());
    }
    let tail = k.rsplit('/').next().unwrap_or(&k);
    index.get(tail).cloned()
}

fn is_index_note(rel: &str) -> bool {
    let tail = rel.rsplit('/').next().unwrap_or(rel);
    tail.eq_ignore_ascii_case("home.md") || tail.eq_ignore_ascii_case("index.md")
}

fn is_task_note(rel: &str) -> bool {
    rel.to_ascii_lowercase().starts_with("tasks/")
}

pub fn is_plan_note(rel: &str) -> bool {
    rel.to_ascii_lowercase().starts_with("plan/")
}

pub fn is_talk_note(rel: &str) -> bool {
    rel.to_ascii_lowercase().starts_with("talk/")
}

fn is_work_note(rel: &str) -> bool {
    is_task_note(rel) || is_plan_note(rel) || is_talk_note(rel)
}

fn clean_groups(list: &[Value]) -> Vec<GroupEntry> {
    let mut out = Vec::new();
    let mut seen = BTreeSet::new();
    for g in list {
        let query: String = one_line(g.get("query").and_then(Value::as_str).unwrap_or(""))
            .chars()
            .take(80)
            .collect();
        let color = g
            .get("color")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if query.is_empty()
            || !COLORS.contains(&color.as_str())
            || !seen.insert(query.to_ascii_lowercase())
        {
            continue;
        }
        out.push(GroupEntry { query, color });
        if out.len() >= MAX_GROUPS {
            break;
        }
    }
    out
}

fn read_settings(brain_dir: &Path) -> GroupSettings {
    let path = brain_dir.join(SETTINGS_DIR).join(GROUP_FILE);
    let Ok(raw_str) = fs::read_to_string(&path) else {
        return GroupSettings::default();
    };
    let Ok(raw) = serde_json::from_str::<Value>(&raw_str) else {
        return GroupSettings::default();
    };
    let Some(obj) = raw.as_object() else {
        return GroupSettings::default();
    };
    let groups = obj
        .get("groups")
        .and_then(Value::as_array)
        .map(|a| clean_groups(a))
        .unwrap_or_default();
    let ignored = obj
        .get("ignored")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| !s.is_empty())
                .take(64)
                .collect()
        })
        .unwrap_or_default();
    GroupSettings {
        exists: true,
        groups,
        ignored,
    }
}

fn save_settings(brain_dir: &Path, s: &GroupSettings) -> bool {
    let path = brain_dir.join(SETTINGS_DIR).join(GROUP_FILE);
    let payload = serde_json::to_string_pretty(&json!({
        "groups": s.groups,
        "ignored": s.ignored,
    }))
    .unwrap_or_default()
        + "\n";
    write_atomic(&path, payload.as_bytes()).is_ok()
}

fn folder_query(folder: &str) -> String {
    if folder.chars().any(char::is_whitespace) {
        format!("path:\"{folder}/\"")
    } else {
        format!("path:{folder}/")
    }
}

fn next_color(groups: &[GroupEntry]) -> String {
    for &c in GROUP_COLORS {
        if !groups.iter().any(|g| g.color == c) {
            return c.to_string();
        }
    }
    GROUP_COLORS[groups.len() % GROUP_COLORS.len()].to_string()
}

fn add_folder_group(s: &mut GroupSettings, folder: &str) -> bool {
    let query = folder_query(folder);
    let ql = query.to_ascii_lowercase();
    if s.ignored.contains(&ql)
        || s.groups.iter().any(|g| g.query.to_ascii_lowercase() == ql)
        || s.groups.len() >= MAX_GROUPS
    {
        return false;
    }
    let color = next_color(&s.groups);
    s.groups.push(GroupEntry { query, color });
    true
}

fn groups_of(brain_name: &str, brain_dir: &Path, notes: Option<&[NoteMeta]>) -> GroupSettings {
    let mut s = read_settings(brain_dir);
    if s.exists {
        return s;
    }
    let owned_notes;
    let list = if let Some(n) = notes {
        n
    } else {
        owned_notes = scan_notes_full(brain_name, brain_dir, "", false).0;
        &owned_notes
    };
    let tops: BTreeSet<String> = list
        .iter()
        .filter_map(|n| n.path.split_once('/').map(|(top, _)| top.to_string()))
        .collect();
    let mut changed = false;
    for folder in tops {
        if add_folder_group(&mut s, &folder) {
            changed = true;
        }
    }
    if changed && save_settings(brain_dir, &s) {
        s.exists = true;
    }
    s
}

/// Format query label matching `brain.cjs` `groupName`.
pub fn group_name(query: &str) -> String {
    let q = query.trim();
    if q.len() >= 5 && q[..5].eq_ignore_ascii_case("path:") {
        let mut inner = q[5..].trim();
        inner = inner.trim_start_matches('"');
        inner = inner.trim_end_matches('"');
        inner = inner.trim_end_matches('/');
        inner = inner.trim_end_matches('"');
        return inner.to_string();
    }
    q.to_string()
}

/// List brains in a project with note counts.
pub fn list_brains(project: &Path) -> Vec<Value> {
    brain_names(project)
        .into_iter()
        .map(|name| {
            let dir = project.join(FOLDER).join(&name);
            let count = count_notes(&dir);
            json!({ "id": name, "name": name, "notes": count })
        })
        .collect()
}

fn count_notes(dir: &Path) -> usize {
    let mut files = Vec::new();
    let mut folders = Vec::new();
    walk_notes_tree(dir, dir, 0, &mut files, &mut folders, "");
    files.len()
}

/// Generate a unique default brain name like `Untitled brain 2`.
pub fn fresh_name(base: &str, project: &Path) -> String {
    let taken: BTreeSet<String> = brain_names(project)
        .into_iter()
        .map(|s| s.to_ascii_lowercase())
        .collect();
    let root = validate_brain_name(base).unwrap_or_else(|| "Untitled brain".to_string());
    if !taken.contains(&root.to_ascii_lowercase()) {
        return root;
    }
    for n in 2..200 {
        let next: String = format!("{root} {n}").chars().take(MAX_BRAIN_NAME).collect();
        if !taken.contains(&next.to_ascii_lowercase()) {
            return next;
        }
    }
    format!("{root} 200")
}

/// Create a new brain vault folder with starter `Home.md`.
pub fn create_brain(project: &Path, name: &str, purpose: &str) -> Value {
    let Some(clean) = validate_brain_name(name) else {
        return json!({ "ok": false, "error": "Give the brain a name without slashes or colons." });
    };
    let taken = brain_names(project);
    if let Some(existing) = taken.into_iter().find(|n| n.eq_ignore_ascii_case(&clean)) {
        return json!({ "ok": false, "error": "There is a brain with that name already.", "id": existing });
    }
    let line = {
        let s = cut(&strip_md(purpose), 160);
        if s.is_empty() {
            "Start here. Every note in this brain is listed below or linked from a note that is."
                .to_string()
        } else {
            s
        }
    };
    let sum = {
        let s = cut(&strip_md(purpose), 120);
        if s.is_empty() {
            format!("{clean}: what this brain holds and where to find it.")
        } else {
            s
        }
    };
    let home_md = format!("---\ntitle: Home\nsummary: {sum}\n---\n# {clean}\n{line}\n");
    let dir = project.join(FOLDER).join(&clean);
    if fs::create_dir_all(&dir).is_err() || fs::write(dir.join(HOME), home_md).is_err() {
        return json!({ "ok": false, "error": "The brain could not be made." });
    }
    json!({ "ok": true, "id": clean, "name": clean, "home": HOME })
}

/// Rename a brain vault cleanly (handling case-only renames).
pub fn rename_brain(
    project: &Path,
    id: Option<&str>,
    new_name: &str,
    selected: Option<&str>,
) -> Value {
    let Some(from) = resolve_name(project, id, selected) else {
        return json!({ "ok": false, "error": "That brain does not exist." });
    };
    let Some(clean) = validate_brain_name(new_name) else {
        return json!({ "ok": false, "error": "Give the brain a name without slashes or colons." });
    };
    if clean == from {
        return json!({ "ok": true, "id": from });
    }
    let taken = brain_names(project);
    if taken
        .iter()
        .any(|n| n.eq_ignore_ascii_case(&clean) && !n.eq_ignore_ascii_case(&from))
    {
        return json!({ "ok": false, "error": "There is a brain with that name already." });
    }
    let root = project.join(FOLDER);
    let a = root.join(&from);
    let b = root.join(&clean);
    if from.eq_ignore_ascii_case(&clean) {
        let tmp = root.join(format!("{clean}.rename-{}", sys_time_ms(SystemTime::now())));
        if fs::rename(&a, &tmp).is_err() || fs::rename(&tmp, &b).is_err() {
            return json!({ "ok": false, "error": "The brain could not be renamed." });
        }
    } else if fs::rename(&a, &b).is_err() {
        return json!({ "ok": false, "error": "The brain could not be renamed." });
    }
    json!({ "ok": true, "id": clean })
}

/// List all notes, folders, and sorted tag counts of one brain.
pub fn list_notes(
    project: &Path,
    id: Option<&str>,
    selected: Option<&str>,
    folder_filter: &str,
    names_only: bool,
) -> Value {
    let Some((brain_name, dir)) = brain_ctx(project, id, selected) else {
        return json!({
            "root": project.join(FOLDER).to_string_lossy().into_owned(),
            "brain": "",
            "exists": false,
            "notes": [],
            "folders": [],
            "tags": [],
            "truncated": false,
            "count": 0,
        });
    };
    let (mut notes, folders, truncated) =
        scan_notes_full(&brain_name, &dir, folder_filter, names_only);
    if names_only {
        return json!({
            "root": dir.to_string_lossy().into_owned(),
            "brain": brain_name,
            "exists": true,
            "notes": notes,
            "folders": folders,
            "tags": [],
            "truncated": truncated,
            "count": notes.len(),
        });
    }
    notes.sort_by(|a, b| a.path.cmp(&b.path));
    let mut tag_counts: BTreeMap<String, usize> = BTreeMap::new();
    for n in &notes {
        for t in &n.tags {
            *tag_counts.entry(t.clone()).or_insert(0) += 1;
        }
    }
    let mut tags: Vec<(String, usize)> = tag_counts.into_iter().collect();
    tags.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let tag_json: Vec<Value> = tags
        .into_iter()
        .map(|(tag, count)| json!({ "tag": tag, "count": count }))
        .collect();
    json!({
        "root": dir.to_string_lossy().into_owned(),
        "brain": brain_name,
        "exists": true,
        "notes": notes,
        "folders": folders,
        "tags": tag_json,
        "truncated": truncated,
        "count": notes.len(),
    })
}

/// Read one note by relative path inside a brain.
pub fn read_note(
    project: &Path,
    id: Option<&str>,
    selected: Option<&str>,
    note_path: &str,
) -> Value {
    let Some((brain_name, dir)) = brain_ctx(project, id, selected) else {
        return json!({ "ok": false, "error": "That brain does not exist." });
    };
    let Some(rel) = safe_note_rel(note_path) else {
        return json!({ "ok": false, "error": "That is not a note path in the brain." });
    };
    let abs = rel.split('/').fold(dir.clone(), |acc, p| acc.join(p));
    if !abs.exists() {
        return json!({ "ok": false, "error": "That note does not exist." });
    }
    let Some((meta, _head, body)) = read_note_entry(&brain_name, &dir, &abs) else {
        return json!({ "ok": false, "error": "That note could not be read." });
    };
    json!({
        "ok": true,
        "brain": brain_name,
        "path": rel,
        "body": body,
        "title": meta.title,
        "tags": meta.tags,
        "color": meta.color,
        "summary": meta.summary,
        "updated": meta.updated,
        "links": meta.links,
        "lines": meta.lines,
        "chars": meta.chars,
    })
}

/// Move a brain vault folder into another project safely without overwrites.
pub fn move_brain(from_project: &Path, id: Option<&str>, to_project: &Path) -> Value {
    let Some(from) = resolve_name(from_project, id, None) else {
        return json!({ "ok": false, "error": "That brain does not exist." });
    };
    if from_project == to_project {
        return json!({ "ok": false, "error": "Pick another project." });
    }
    migrate(to_project);
    let taken: BTreeSet<String> = brain_names(to_project)
        .into_iter()
        .map(|n| n.to_ascii_lowercase())
        .collect();
    let mut name = from.clone();
    let mut n = 2usize;
    while taken.contains(&name.to_ascii_lowercase()) && n < 200 {
        name = format!("{from} {n}").chars().take(MAX_BRAIN_NAME).collect();
        n += 1;
    }
    let src = from_project.join(FOLDER).join(&from);
    let dst_root = to_project.join(FOLDER);
    let dst = dst_root.join(&name);
    if fs::create_dir_all(&dst_root).is_err() {
        return json!({ "ok": false, "error": "The brain could not be moved." });
    }
    if fs::rename(&src, &dst).is_err() {
        return json!({ "ok": false, "error": "The brain could not be moved." });
    }
    json!({ "ok": true, "id": name, "from": from })
}

fn check_length(rel_path: &str, body: &str) -> String {
    let lines = if body.is_empty() {
        0
    } else {
        body.split('\n').count()
    };
    let index = is_index_note(rel_path) || is_work_note(rel_path);
    let max_chars = if index { MAX_INDEX_CHARS } else { MAX_CHARS };
    let max_lines = if index { MAX_INDEX_LINES } else { MAX_LINES };
    let advice = if is_task_note(rel_path) {
        "Split the list: make a second task file for another area and link it from this one."
    } else if is_talk_note(rel_path) {
        "Settle the thread and go on in a new one for what is left."
    } else if is_plan_note(rel_path) {
        "Shorten the plan: the details of structure and interfaces belong to the managers."
    } else if index {
        "Move a section into a folder index (Folder/Index.md) and link it from here."
    } else {
        "Split it into notes that each answer one thing."
    };
    let char_count = body.chars().count();
    if char_count > max_chars {
        return format!("Too long: {char_count} characters (the cap is {max_chars}). {advice}");
    }
    if lines > max_lines {
        return format!("Too long: {lines} lines (the cap is {max_lines}). {advice}");
    }
    String::new()
}

fn add_to_section(body: &str, section: &str, entry: &str) -> String {
    let mut lines: Vec<String> = body.trim_end().split('\n').map(str::to_string).collect();
    let heading_at = lines.iter().position(|l| {
        l.strip_prefix("## ")
            .map(str::trim)
            .is_some_and(|rest| rest.eq_ignore_ascii_case(section.trim()))
    });
    let Some(at) = heading_at else {
        let base = lines.join("\n").trim().to_string();
        return if base.is_empty() {
            format!("## {section}\n{entry}")
        } else {
            format!("{base}\n\n## {section}\n{entry}")
        };
    };
    let mut end = lines.len();
    for (idx, line) in lines.iter().enumerate().skip(at + 1) {
        if line.starts_with("# ") || line.starts_with("## ") {
            end = idx;
            break;
        }
    }
    let mut last = at;
    for (idx, line) in lines.iter().enumerate().take(end).skip(at + 1) {
        if !line.trim().is_empty() {
            last = idx;
        }
    }
    lines.insert(last + 1, entry.to_string());
    lines.join("\n")
}

fn index_for(brain_dir: &Path, rel_path: &str) -> String {
    let mut parts: Vec<&str> = rel_path.split('/').collect();
    if !parts.is_empty() {
        parts.pop();
    }
    while !parts.is_empty() {
        let prefix = parts.join("/");
        for name in ["Index.md", "index.md"] {
            let candidate = format!("{prefix}/{name}");
            let abs = candidate
                .split('/')
                .fold(brain_dir.to_path_buf(), |acc, p| acc.join(p));
            if abs.exists() {
                return candidate;
            }
        }
        parts.pop();
    }
    HOME.to_string()
}

fn link_into_index(
    brain_name: &str,
    brain_dir: &Path,
    me: &NoteMeta,
    notes: &[NoteMeta],
    index: &BTreeMap<String, String>,
) -> Option<String> {
    if is_index_note(&me.path) {
        return None;
    }
    for n in notes {
        if n.path == me.path {
            continue;
        }
        if n.links
            .iter()
            .any(|l| resolve_link(index, l).as_deref() == Some(me.path.as_str()))
        {
            return None;
        }
    }
    let target = index_for(brain_dir, &me.path);
    let abs = target
        .split('/')
        .fold(brain_dir.to_path_buf(), |acc, p| acc.join(p));
    let (mut head, body) = if abs.exists() {
        let (_meta, h, b) = read_note_entry(brain_name, brain_dir, &abs)?;
        (h, b)
    } else {
        (vec!["title: Home".to_string()], format!("# {brain_name}"))
    };
    let section = me.path.split_once('/').map_or("Notes", |(top, _)| top);
    let sum_part = if me.summary.is_empty() {
        String::new()
    } else {
        format!(" — {}", cut(&me.summary, 90))
    };
    let entry = format!("- [[{}]]{sum_part}", me.name);
    let next = add_to_section(&body, section, &entry);
    head_set(&mut head, "updated", &today_iso());
    let text = compose(&head, &next);
    write_atomic(&abs, text.as_bytes()).ok()?;
    Some(target)
}

fn ensure_folder_group(
    brain_name: &str,
    brain_dir: &Path,
    rel_path: &str,
    notes: Option<&[NoteMeta]>,
) -> Option<Value> {
    let (folder, _) = rel_path.split_once('/')?;
    let query_lower = folder_query(folder).to_ascii_lowercase();
    let raw = read_settings(brain_dir);
    let had = raw
        .groups
        .iter()
        .any(|g| g.query.to_ascii_lowercase() == query_lower);
    let mut s = if raw.exists {
        raw
    } else {
        groups_of(brain_name, brain_dir, notes)
    };
    if !s
        .groups
        .iter()
        .any(|g| g.query.to_ascii_lowercase() == query_lower)
        && add_folder_group(&mut s, folder)
    {
        save_settings(brain_dir, &s);
    }
    let found = s
        .groups
        .into_iter()
        .find(|g| g.query.to_ascii_lowercase() == query_lower)?;
    (!had).then(|| json!({ "folder": folder, "color": found.color }))
}

/// Write or append a note atomically with length check, frontmatter update, and index linking.
#[allow(clippy::too_many_lines)]
pub fn write_note(project: &Path, selected: Option<&str>, input: &Value) -> Value {
    let Some(obj) = input.as_object() else {
        return json!({ "ok": false, "error": "Invalid input." });
    };
    let brain_arg = obj.get("brain").and_then(Value::as_str);
    let create_brain_flag = obj
        .get("createBrain")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let mut ctx = brain_ctx(project, brain_arg, selected);
    if ctx.is_none()
        && brain_arg.is_none_or(|s| s.trim().is_empty())
        && create_brain_flag
        && brain_names(project).is_empty()
    {
        let fallback_name = project
            .file_name()
            .and_then(|s| s.to_str())
            .and_then(validate_brain_name)
            .unwrap_or_else(|| DEFAULT_NAME.to_string());
        let made = create_brain(project, &fallback_name, "");
        if let Some(id) = made.get("id").and_then(Value::as_str) {
            ctx = brain_ctx(project, Some(id), selected);
        }
    }
    let Some((brain_name, brain_dir)) = ctx else {
        let names = brain_names(project);
        let msg = if brain_arg.is_some_and(|s| !s.trim().is_empty()) {
            let list = if names.is_empty() {
                "none".to_string()
            } else {
                names.join(", ")
            };
            format!("That brain does not exist. Brains in this project: {list}.")
        } else {
            "This project has no brain yet. Make one first.".to_string()
        };
        return json!({ "ok": false, "error": msg });
    };

    let rel_opt = obj
        .get("path")
        .and_then(Value::as_str)
        .and_then(safe_note_rel);
    let Some(rel_path) = rel_opt else {
        return json!({ "ok": false, "error": "Give the note a path in the brain, like Decisions/Refresh tokens rotate on use.md." });
    };
    let abs = rel_path
        .split('/')
        .fold(brain_dir.clone(), |acc, p| acc.join(p));
    let mut head: Vec<String> = Vec::new();
    let mut old_body = String::new();
    let mut existed = false;
    if abs.exists() {
        let Some((_meta, h, b)) = read_note_entry(&brain_name, &brain_dir, &abs) else {
            return json!({ "ok": false, "error": "That note could not be read." });
        };
        head = h;
        old_body = b;
        existed = true;
    }

    let incoming = obj.get("body").and_then(Value::as_str).unwrap_or("");
    let allow_empty = obj
        .get("allowEmpty")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if incoming.is_empty() && old_body.is_empty() && !allow_empty {
        return json!({ "ok": false, "error": "A note needs a body." });
    }
    let raw_body = if obj.get("append").and_then(Value::as_bool).unwrap_or(false) {
        let a = old_body.trim_end();
        let b = incoming.trim_start_matches('\n').trim_end();
        match (a.is_empty(), b.is_empty()) {
            (true, true) => String::new(),
            (true, false) => b.to_string(),
            (false, true) => a.to_string(),
            (false, false) => format!("{a}\n\n{b}"),
        }
    } else {
        incoming.to_string()
    };
    let body = raw_body
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .trim_start_matches('\n')
        .trim_end()
        .to_string();
    let bad = check_length(&rel_path, &body);
    if !bad.is_empty() {
        return json!({ "ok": false, "error": bad });
    }

    if let Some(t) = obj.get("title").and_then(Value::as_str) {
        head_set(&mut head, "title", &cut(&strip_md(&one_line(t)), MAX_TITLE));
    }
    if let Some(tags_v) = obj.get("tags") {
        let raw_list: Vec<String> = match tags_v {
            Value::Array(arr) => arr
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect(),
            Value::String(s) => s.split(',').map(str::to_string).collect(),
            _ => Vec::new(),
        };
        let clean = normalize_tags(&raw_list);
        if clean.is_empty() {
            head_set(&mut head, "tags", "");
        } else {
            head_set(&mut head, "tags", &format!("[{}]", clean.join(", ")));
        }
    }
    if let Some(col) = obj.get("color").and_then(Value::as_str) {
        let cl = col.trim().to_ascii_lowercase();
        head_set(
            &mut head,
            "color",
            if COLORS.contains(&cl.as_str()) {
                &cl
            } else {
                ""
            },
        );
    }
    if let Some(sum) = obj.get("summary").and_then(Value::as_str) {
        head_set(&mut head, "summary", &cut(&strip_md(&one_line(sum)), 180));
    } else if obj
        .get("autoSummary")
        .and_then(Value::as_bool)
        .unwrap_or(false)
        || head_get(&head, "summary").is_none_or(|s| s.is_empty())
    {
        let computed = summary_of(&head, &body);
        head_set(&mut head, "summary", &computed);
    }
    head_set(&mut head, "updated", &today_iso());

    let text = compose(&head, &body);
    if let Err(e) = write_atomic(&abs, text.as_bytes()) {
        return json!({ "ok": false, "error": format!("The note could not be written: {e}") });
    }

    let auto_link = obj
        .get("autoLink")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let mut notes = if auto_link {
        Some(scan_notes_full(&brain_name, &brain_dir, "", false).0)
    } else {
        None
    };
    let new_group = if existed {
        None
    } else {
        ensure_folder_group(&brain_name, &brain_dir, &rel_path, notes.as_deref())
    };
    let (indexed, dead) = if let Some(ref mut nlist) = notes {
        if let Some(me) = nlist.iter().find(|n| n.path == rel_path).cloned() {
            let mut idx = link_index(nlist);
            let idx_target = link_into_index(&brain_name, &brain_dir, &me, nlist, &idx);
            if let Some(ref it) = idx_target {
                let it_abs = it.split('/').fold(brain_dir.clone(), |acc, p| acc.join(p));
                if let Some((updated_idx_meta, _, _)) =
                    read_note_entry(&brain_name, &brain_dir, &it_abs)
                {
                    if let Some(slot) = nlist.iter_mut().find(|n| n.path == *it) {
                        *slot = updated_idx_meta;
                    } else {
                        nlist.push(updated_idx_meta);
                    }
                    idx = link_index(nlist);
                }
            }
            let unresolved: Vec<String> = me
                .links
                .iter()
                .filter(|l| resolve_link(&idx, l).is_none())
                .cloned()
                .collect();
            (idx_target, unresolved)
        } else {
            (None, Vec::new())
        }
    } else {
        (None, Vec::new())
    };

    let meta = notes
        .as_ref()
        .and_then(|v| v.iter().find(|n| n.path == rel_path).cloned())
        .or_else(|| read_note_entry(&brain_name, &brain_dir, &abs).map(|(m, _, _)| m));

    let mut out = json!({
        "ok": true,
        "brain": brain_name,
        "path": rel_path,
        "created": !existed,
        "indexed": indexed,
        "dead": dead,
        "newGroup": new_group,
        "body": body,
    });
    if let Some(m) = meta
        && let Some(map) = out.as_object_mut()
    {
        map.insert("title".to_string(), json!(m.title));
        map.insert("tags".to_string(), json!(m.tags));
        map.insert("color".to_string(), json!(m.color));
        map.insert("summary".to_string(), json!(m.summary));
        map.insert("updated".to_string(), json!(m.updated));
        map.insert("lines".to_string(), json!(m.lines));
        map.insert("chars".to_string(), json!(m.chars));
        map.insert("links".to_string(), json!(m.links));
    }
    out
}

/// Create an empty uniquely named note matching `brain.cjs` `create`.
pub fn create_note(project: &Path, selected: Option<&str>, input: &Value) -> Value {
    let Some(obj) = input.as_object() else {
        return json!({ "ok": false, "error": "Invalid input." });
    };
    let brain_arg = obj.get("brain").and_then(Value::as_str);
    let Some((brain_name, brain_dir)) = brain_ctx(project, brain_arg, selected) else {
        return json!({ "ok": false, "error": "That brain does not exist." });
    };
    let Some(folder) = safe_folder(obj.get("folder").and_then(Value::as_str).unwrap_or("")) else {
        return json!({ "ok": false, "error": "That folder name is not allowed." });
    };
    let title = {
        let s = cut(
            &strip_md(&one_line(
                obj.get("title")
                    .and_then(Value::as_str)
                    .unwrap_or("Untitled"),
            )),
            MAX_TITLE,
        );
        if s.is_empty() {
            "Untitled".to_string()
        } else {
            s
        }
    };
    let base = file_name_of(&title);
    let mut chosen = String::new();
    for n in 1..200 {
        let name = if n == 1 {
            format!("{base}.md")
        } else {
            format!("{base} {n}.md")
        };
        let candidate = if folder.is_empty() {
            name
        } else {
            format!("{folder}/{name}")
        };
        if safe_note_rel(&candidate).is_none() {
            break;
        }
        let abs = candidate
            .split('/')
            .fold(brain_dir.clone(), |acc, p| acc.join(p));
        if !abs.exists() {
            chosen = candidate;
            break;
        }
    }
    if chosen.is_empty() {
        return json!({ "ok": false, "error": "That name is not allowed or taken too often." });
    }
    write_note(
        project,
        selected,
        &json!({
            "brain": brain_name,
            "path": chosen,
            "title": title,
            "body": "",
            "allowEmpty": true,
            "summary": "",
            "autoLink": obj.get("autoLink").and_then(Value::as_bool).unwrap_or(false),
        }),
    )
}

/// Remove a note file cleanly.
pub fn remove_note(
    project: &Path,
    id: Option<&str>,
    selected: Option<&str>,
    note_path: &str,
) -> Value {
    let Some((brain_name, dir)) = brain_ctx(project, id, selected) else {
        return json!({ "ok": false, "error": "That brain does not exist." });
    };
    let Some(rel) = safe_note_rel(note_path) else {
        return json!({ "ok": false, "error": "That is not a note path in the brain." });
    };
    let abs = rel.split('/').fold(dir, |acc, p| acc.join(p));
    match fs::remove_file(&abs) {
        Ok(()) => json!({ "ok": true, "brain": brain_name, "path": rel }),
        Err(e) => json!({
            "ok": false,
            "error": if e.kind() == std::io::ErrorKind::NotFound {
                "That note does not exist."
            } else {
                "The note could not be removed."
            }
        }),
    }
}

/// Create a folder inside one brain.
pub fn mkdir_folder(
    project: &Path,
    id: Option<&str>,
    selected: Option<&str>,
    folder: &str,
) -> Value {
    let Some((brain_name, dir)) = brain_ctx(project, id, selected) else {
        return json!({ "ok": false, "error": "That brain does not exist." });
    };
    let Some(clean) = safe_folder(folder) else {
        return json!({ "ok": false, "error": "That folder name is not allowed." });
    };
    if clean.is_empty() {
        return json!({ "ok": false, "error": "Give the folder a name." });
    }
    let abs = clean.split('/').fold(dir, |acc, p| acc.join(p));
    if fs::create_dir_all(&abs).is_err() {
        return json!({ "ok": false, "error": "The folder could not be made." });
    }
    json!({ "ok": true, "brain": brain_name, "path": clean })
}

fn snippet_of(body: &str, terms: &[String]) -> String {
    let text = one_line(body);
    let low = text.to_ascii_lowercase();
    let mut best_char_idx: Option<usize> = None;
    for t in terms {
        if let Some(byte_at) = low.find(&t.to_ascii_lowercase()) {
            let char_at = low[..byte_at].chars().count();
            if best_char_idx.is_none_or(|b| char_at < b) {
                best_char_idx = Some(char_at);
            }
        }
    }
    let Some(at) = best_char_idx else {
        return cut(&text, 170);
    };
    let chars: Vec<char> = text.chars().collect();
    let from = at.saturating_sub(60);
    let to = (at + 150).min(chars.len());
    let slice: String = chars[from..to].iter().collect();
    format!(
        "{}{}{}",
        if from > 0 { "…" } else { "" },
        slice.trim(),
        if to < chars.len() { "…" } else { "" }
    )
}

/// Search notes across one or all brains of a project.
#[allow(clippy::too_many_lines)]
pub fn search_brains(project: &Path, query: &str, limit: usize, id: Option<&str>) -> Vec<Value> {
    let q = one_line(query);
    let max = limit.clamp(1, 20);
    let all_names = brain_names(project);
    let names: Vec<String> = match id
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
    {
        Some(want) => all_names
            .into_iter()
            .filter(|n| n.to_ascii_lowercase() == want)
            .collect(),
        None => all_names,
    };
    let root = project.join(FOLDER);
    let mut pool: Vec<(NoteMeta, String)> = Vec::new();
    for name in names {
        let dir = root.join(&name);
        if !dir.is_dir() {
            continue;
        }
        let (notes, _, _) = scan_notes_full(&name, &dir, "", false);
        for note in notes {
            let abs = note.path.split('/').fold(dir.clone(), |acc, p| acc.join(p));
            let body = fs::read_to_string(&abs)
                .map(|t| split_text(&t).1)
                .unwrap_or_default();
            pool.push((note, body));
        }
    }
    if q.is_empty() {
        pool.sort_by_key(|a| std::cmp::Reverse(a.0.mtime_ms));
        return pool
            .into_iter()
            .take(max)
            .map(|(note, _)| {
                let mut v = serde_json::to_value(&note).unwrap_or_else(|_| json!({}));
                if let Some(m) = v.as_object_mut() {
                    m.insert("score".to_string(), json!(0));
                    m.insert("snippet".to_string(), json!(note.summary));
                }
                v
            })
            .collect();
    }

    let tokens: Vec<&str> = q.split_whitespace().collect();
    let tags: Vec<String> = tokens
        .iter()
        .filter(|t| t.starts_with('#'))
        .map(|t| tag_of(t))
        .filter(|t| !t.is_empty())
        .collect();
    let words: Vec<String> = tokens
        .iter()
        .filter(|t| !t.starts_with('#'))
        .map(|t| {
            t.chars()
                .filter(|c| c.is_alphanumeric() || matches!(c, '/' | '_' | '-'))
                .collect::<String>()
        })
        .filter(|w| w.chars().count() > 1)
        .collect();

    let mut terms = tags.clone();
    terms.extend(words.iter().cloned());

    let mut scored: Vec<(NoteMeta, usize, String)> = Vec::new();
    for (note, body) in pool {
        let title_l = note.title.to_ascii_lowercase();
        let summary_l = note.summary.to_ascii_lowercase();
        let path_l = note.path.to_ascii_lowercase();
        let hay = body.to_ascii_lowercase();
        let mut score = 0usize;
        let mut tag_hits = 0usize;
        for tag in &tags {
            if note.tags.contains(tag) {
                score += 12;
                tag_hits += 1;
            } else if note.tags.iter().any(|t| t.starts_with(&format!("{tag}/"))) {
                score += 7;
                tag_hits += 1;
            } else if note.tags.iter().any(|t| t.contains(tag.as_str())) {
                score += 2;
            }
        }
        if !tags.is_empty() && tag_hits == 0 {
            continue;
        }
        for w in &words {
            let wl = w.to_ascii_lowercase();
            if title_l.contains(&wl) {
                score += 8;
            }
            if summary_l.contains(&wl) {
                score += 4;
            }
            if path_l.contains(&wl) {
                score += 3;
            }
            let mut hits = 0usize;
            let mut pos = 0usize;
            while hits < 3
                && let Some(found) = hay[pos..].find(&wl)
            {
                hits += 1;
                pos += found + wl.len();
            }
            score += hits;
        }
        if score == 0 && (!tags.is_empty() || !words.is_empty()) {
            continue;
        }
        let snip = snippet_of(&body, &terms);
        scored.push((note, score, snip));
    }
    scored.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.0.updated.cmp(&a.0.updated)));
    scored
        .into_iter()
        .take(max)
        .map(|(note, score, snip)| {
            let mut v = serde_json::to_value(&note).unwrap_or_else(|_| json!({}));
            if let Some(m) = v.as_object_mut() {
                m.insert("score".to_string(), json!(score));
                m.insert("snippet".to_string(), json!(snip));
            }
            v
        })
        .collect()
}

struct BrainDigest {
    name: String,
    count: usize,
    top: Vec<String>,
    recent: Vec<NoteMeta>,
    groups: Vec<GroupEntry>,
    updated: u64,
}

/// Produce agent system-prompt digest of brains in a project matching `brain.cjs` `digest`.
pub fn digest(project: &Path, selected: Option<&str>) -> String {
    let names = brain_names(project);
    if names.is_empty() {
        return "This project has no brain yet. Make one with brain_new (name it after the project or its subject) before you write notes.".to_string();
    }
    let root = project.join(FOLDER);
    let sel = resolve_name(project, None, selected).unwrap_or_else(|| names[0].clone());
    let mut infos = Vec::new();
    for name in &names {
        let dir = root.join(name);
        if !dir.is_dir() {
            infos.push(BrainDigest {
                name: name.clone(),
                count: 0,
                top: Vec::new(),
                recent: Vec::new(),
                groups: Vec::new(),
                updated: 0,
            });
            continue;
        }
        let (notes, folders, _) = scan_notes_full(name, &dir, "", false);
        let top: Vec<String> = folders
            .into_iter()
            .filter(|f| !f.contains('/'))
            .take(8)
            .collect();
        let count = notes.len();
        let updated = notes.iter().map(|n| n.mtime_ms).max().unwrap_or(0);
        let groups = groups_of(name, &dir, Some(&notes)).groups;
        let mut recent: Vec<NoteMeta> = notes
            .into_iter()
            .filter(|n| !is_work_note(&n.path))
            .collect();
        recent.sort_by_key(|a| std::cmp::Reverse(a.mtime_ms));
        recent.truncate(4);
        infos.push(BrainDigest {
            name: name.clone(),
            count,
            top,
            recent,
            groups,
            updated,
        });
    }
    let summary_parts: Vec<String> = infos
        .iter()
        .map(|b| {
            let unit = if b.count == 1 { "note" } else { "notes" };
            format!("{} ({} {unit})", b.name, b.count)
        })
        .collect();
    let mut lines = vec![format!(
        "Brains in this project ({}): {}. Selected: {sel}.",
        infos.len(),
        summary_parts.join(", ")
    )];
    infos.sort_by(|a, b| {
        let a_sel = u8::from(a.name == sel);
        let b_sel = u8::from(b.name == sel);
        b_sel.cmp(&a_sel).then_with(|| b.updated.cmp(&a.updated))
    });
    for b in infos.into_iter().take(4) {
        let group_str = if !b.groups.is_empty() {
            let parts: Vec<String> = b
                .groups
                .iter()
                .map(|g| format!("{} ({})", group_name(&g.query), g.color))
                .collect();
            format!(" · groups: {}", parts.join(", "))
        } else if !b.top.is_empty() {
            let parts: Vec<String> = b.top.iter().map(|f| format!("{f}/")).collect();
            format!(" · folders: {}", parts.join(" "))
        } else {
            String::new()
        };
        let rec_str = if b.recent.is_empty() {
            String::new()
        } else {
            let parts: Vec<String> = b
                .recent
                .iter()
                .map(|n| format!("{} ({})", n.path, cut(&n.title, 40)))
                .collect();
            format!(" · latest: {}", parts.join("; "))
        };
        lines.push(format!("{} — start at Home.md{group_str}{rec_str}", b.name));
    }
    lines.join("\n")
}

/// Build the full graph JSON for UI / agent inspection matching `brain.cjs` `graph`.
pub fn graph(project: &Path, id: Option<&str>, selected: Option<&str>) -> Value {
    let Some((brain_name, dir)) = brain_ctx(project, id, selected) else {
        return json!({ "brain": "", "nodes": [], "edges": [], "folders": [] });
    };
    let (notes, folders, _) = scan_notes_full(&brain_name, &dir, "", false);
    let index = link_index(&notes);
    let mut edge_map: BTreeMap<(String, String), (String, String, bool)> = BTreeMap::new();
    let mut dangling: BTreeMap<String, (String, Vec<String>)> = BTreeMap::new();

    for note in &notes {
        for link in &note.links {
            if let Some(target) = resolve_link(&index, link) {
                if target == note.path {
                    continue;
                }
                let pair = if note.path < target {
                    (note.path.clone(), target.clone())
                } else {
                    (target.clone(), note.path.clone())
                };
                edge_map
                    .entry(pair)
                    .and_modify(|e| {
                        if e.0 != note.path {
                            e.2 = true;
                        }
                    })
                    .or_insert_with(|| (note.path.clone(), target, false));
            } else {
                let stem = link
                    .trim()
                    .strip_suffix(".md")
                    .or_else(|| link.trim().strip_suffix(".MD"))
                    .unwrap_or(link.trim())
                    .to_string();
                let k = stem.to_ascii_lowercase();
                if k.is_empty() {
                    continue;
                }
                dangling
                    .entry(k)
                    .or_insert_with(|| (stem, Vec::new()))
                    .1
                    .push(note.path.clone());
            }
        }
    }

    let mut graph_nodes: Vec<Value> = notes
        .iter()
        .map(|n| {
            let folder = n.path.split_once('/').map_or("", |(top, _)| top);
            json!({
                "path": n.path,
                "title": n.title,
                "name": n.name,
                "color": n.color,
                "tags": n.tags,
                "summary": n.summary,
                "folder": folder,
                "type": "note",
                "ctime": n.ctime_ms,
                "mtime": n.mtime_ms,
            })
        })
        .collect();
    let mut edges: Vec<Value> = edge_map
        .into_values()
        .map(|(source, target, both)| json!({ "source": source, "target": target, "both": both }))
        .collect();
    for (_k, (title, froms)) in dangling {
        let upath = format!("unresolved:{title}");
        graph_nodes.push(json!({
            "path": upath,
            "title": title,
            "name": title,
            "color": "",
            "tags": [],
            "summary": "",
            "folder": "",
            "type": "unresolved",
            "ctime": 0,
            "mtime": 0,
        }));
        for from in froms {
            edges.push(json!({ "source": from, "target": upath }));
        }
    }
    let top_folders: Vec<String> = folders.into_iter().filter(|f| !f.contains('/')).collect();
    let grp = groups_of(&brain_name, &dir, Some(&notes)).groups;
    json!({
        "brain": brain_name,
        "nodes": graph_nodes,
        "edges": edges,
        "folders": top_folders,
        "groups": grp,
    })
}

/// Return unresolved `[[links]]` inside a note cleanly.
pub fn dead_links(
    project: &Path,
    id: Option<&str>,
    selected: Option<&str>,
    rel_path: &str,
) -> Vec<String> {
    let Some((brain_name, dir)) = brain_ctx(project, id, selected) else {
        return Vec::new();
    };
    let notes = scan_notes_full(&brain_name, &dir, "", false).0;
    let Some(me) = notes.iter().find(|n| n.path == rel_path) else {
        return Vec::new();
    };
    let index = link_index(&notes);
    me.links
        .iter()
        .filter(|l| resolve_link(&index, l).is_none())
        .cloned()
        .collect()
}

pub fn get_groups(project: &Path, id: Option<&str>, selected: Option<&str>) -> Value {
    let Some((brain_name, dir)) = brain_ctx(project, id, selected) else {
        return json!({ "ok": false, "error": "That brain does not exist.", "groups": [] });
    };
    let s = groups_of(&brain_name, &dir, None);
    json!({ "ok": true, "brain": brain_name, "groups": s.groups })
}

pub fn save_groups(
    project: &Path,
    id: Option<&str>,
    selected: Option<&str>,
    list: &[Value],
) -> Value {
    let Some((brain_name, dir)) = brain_ctx(project, id, selected) else {
        return json!({ "ok": false, "error": "That brain does not exist." });
    };
    let prev = groups_of(&brain_name, &dir, None);
    let groups = clean_groups(list);
    let now: BTreeSet<String> = groups
        .iter()
        .map(|g| g.query.to_ascii_lowercase())
        .collect();
    let mut ignored: BTreeSet<String> = prev.ignored.into_iter().collect();
    for g in &prev.groups {
        let ql = g.query.to_ascii_lowercase();
        if !now.contains(&ql) && ql.starts_with("path:") {
            ignored.insert(ql);
        }
    }
    for q in &now {
        ignored.remove(q);
    }
    let next = GroupSettings {
        exists: true,
        groups: groups.clone(),
        ignored: ignored.into_iter().take(64).collect(),
    };
    if !save_settings(&dir, &next) {
        return json!({ "ok": false, "error": "The groups could not be saved." });
    }
    json!({ "ok": true, "brain": brain_name, "groups": groups })
}

pub fn set_group(project: &Path, id: Option<&str>, selected: Option<&str>, input: &Value) -> Value {
    let Some((brain_name, dir)) = brain_ctx(project, id, selected) else {
        return json!({ "ok": false, "error": "That brain does not exist." });
    };
    let mut query = one_line(input.get("query").and_then(Value::as_str).unwrap_or(""));
    if query.is_empty() {
        let Some(folder) = input
            .get("folder")
            .and_then(Value::as_str)
            .and_then(safe_folder)
            .filter(|f| !f.is_empty())
        else {
            return json!({ "ok": false, "error": "Name a folder of the brain, like Decisions." });
        };
        query = folder_query(&folder);
    }
    let color = input
        .get("color")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if !COLORS.contains(&color.as_str()) {
        return json!({ "ok": false, "error": format!("Colour is one of: {}.", COLORS.join(", ")) });
    }
    let mut s = groups_of(&brain_name, &dir, None);
    let ql = query.to_ascii_lowercase();
    if let Some(pos) = s
        .groups
        .iter()
        .position(|g| g.query.to_ascii_lowercase() == ql)
    {
        s.groups[pos].color = color;
    } else if s.groups.len() >= MAX_GROUPS {
        return json!({ "ok": false, "error": format!("A brain has up to {MAX_GROUPS} groups. Remove one first.") });
    } else if ql.starts_with("path:")
        && ql[5..].trim_matches('"').contains('/')
        && !ql
            .trim_end_matches('"')
            .trim_end_matches('/')
            .ends_with(':')
    {
        let trimmed = ql[5..].trim_matches('"').trim_end_matches('/');
        if trimmed.contains('/') {
            s.groups.insert(
                0,
                GroupEntry {
                    query: query.clone(),
                    color,
                },
            );
        } else {
            s.groups.push(GroupEntry {
                query: query.clone(),
                color,
            });
        }
    } else {
        s.groups.push(GroupEntry {
            query: query.clone(),
            color,
        });
    }
    s.ignored.retain(|q| q != &ql);
    if !save_settings(&dir, &s) {
        return json!({ "ok": false, "error": "The group could not be saved." });
    }
    json!({ "ok": true, "brain": brain_name, "groups": s.groups, "label": group_name(&query) })
}

pub fn remove_group(
    project: &Path,
    id: Option<&str>,
    selected: Option<&str>,
    input: &Value,
) -> Value {
    let Some((brain_name, dir)) = brain_ctx(project, id, selected) else {
        return json!({ "ok": false, "error": "That brain does not exist." });
    };
    let mut query = one_line(input.get("query").and_then(Value::as_str).unwrap_or(""));
    if query.is_empty() {
        let Some(folder) = input
            .get("folder")
            .and_then(Value::as_str)
            .and_then(safe_folder)
            .filter(|f| !f.is_empty())
        else {
            return json!({ "ok": false, "error": "Name a folder of the brain, like Decisions." });
        };
        query = folder_query(&folder);
    }
    let prev = groups_of(&brain_name, &dir, None);
    let ql = query.to_ascii_lowercase();
    if !prev
        .groups
        .iter()
        .any(|g| g.query.to_ascii_lowercase() == ql)
    {
        return json!({ "ok": false, "error": "That folder has no group." });
    }
    let remaining: Vec<Value> = prev
        .groups
        .into_iter()
        .filter(|g| g.query.to_ascii_lowercase() != ql)
        .filter_map(|g| serde_json::to_value(g).ok())
        .collect();
    save_groups(project, Some(&brain_name), selected, &remaining)
}

pub fn ensure_kind_groups(project: &Path, id: Option<&str>, selected: Option<&str>) -> Value {
    let Some((brain_name, dir)) = brain_ctx(project, id, selected) else {
        return json!({ "ok": false, "error": "That brain does not exist.", "groups": [] });
    };
    let first = !read_settings(&dir).exists;
    let mut s = groups_of(&brain_name, &dir, None);
    let mut changed = false;
    let slice = if first {
        KIND_GROUPS
    } else {
        &KIND_GROUPS[..TEAM_GROUPS]
    };
    for &(folder, color) in slice {
        let query = folder_query(folder);
        let ql = query.to_ascii_lowercase();
        if s.ignored.contains(&ql)
            || s.groups.iter().any(|g| g.query.to_ascii_lowercase() == ql)
            || s.groups.len() >= MAX_GROUPS
        {
            continue;
        }
        let chosen_color = if !first && s.groups.iter().any(|g| g.color == color) {
            next_color(&s.groups)
        } else {
            color.to_string()
        };
        s.groups.push(GroupEntry {
            query,
            color: chosen_color,
        });
        changed = true;
    }
    if changed {
        save_settings(&dir, &s);
    }
    json!({ "ok": true, "brain": brain_name, "groups": s.groups, "changed": changed })
}

fn read_seed_text(file: &Path, max_chars: usize) -> String {
    let Ok(st) = fs::metadata(file) else {
        return String::new();
    };
    if !st.is_file() || st.len() > 2 * 1024 * 1024 {
        return String::new();
    }
    let Ok(raw) = fs::read_to_string(file) else {
        return String::new();
    };
    raw.chars().take(max_chars).collect()
}

fn seed_stack_note(root: &Path, entries: &[(String, bool)], today: &str) -> Option<Value> {
    const MANIFESTS: &[&str] = &[
        "package.json", "requirements.txt", "pyproject.toml", "Cargo.toml", "go.mod", "pom.xml",
        "build.gradle", "composer.json", "Gemfile", "CMakeLists.txt", "Makefile", "Dockerfile",
    ];
    let names: std::collections::BTreeSet<&str> = entries.iter().map(|(n, _)| n.as_str()).collect();
    let found: Vec<&str> = MANIFESTS.iter().copied().filter(|m| names.contains(m)).collect();
    let extra: Vec<&str> = entries
        .iter()
        .filter(|(n, dir)| {
            !dir && Path::new(n)
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("sln") || e.eq_ignore_ascii_case("csproj"))
        })
        .map(|(n, _)| n.as_str())
        .collect();
    let mut lines = Vec::new();
    if names.contains("package.json")
        && let Ok(pkg) = serde_json::from_str::<Value>(&read_seed_text(&root.join("package.json"), 200_000))
        && pkg.is_object()
    {
        let pname = zenith_core::textutil::one_line(pkg.get("name").and_then(Value::as_str).unwrap_or(""), Some(60));
        let pver = zenith_core::textutil::one_line(pkg.get("version").and_then(Value::as_str).unwrap_or(""), Some(20));
        let pdesc = zenith_core::textutil::one_line(pkg.get("description").and_then(Value::as_str).unwrap_or(""), Some(140));
        let ver_part = if pver.is_empty() { String::new() } else { format!(" {pver}") };
        let desc_part = if pdesc.is_empty() { String::new() } else { format!(" \u{2014} {pdesc}") };
        lines.push(format!("- package: `{pname}`{ver_part}{desc_part}"));
        if let Some(m) = pkg.get("main").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            lines.push(format!("- entry: `{}`", zenith_core::textutil::one_line(m, Some(80))));
        }
        if let Some(sc) = pkg.get("scripts").and_then(Value::as_object)
            && !sc.is_empty()
        {
            lines.push("- scripts:".to_string());
            for (k, v) in sc.iter().take(14) {
                lines.push(format!(
                    "  - `npm run {}` \u{2014} `{}`",
                    zenith_core::textutil::one_line(k, Some(30)),
                    zenith_core::textutil::one_line(v.as_str().unwrap_or(""), Some(90))
                ));
            }
        }
        if let Some(deps) = pkg.get("dependencies").and_then(Value::as_object)
            && !deps.is_empty()
        {
            let list: Vec<String> = deps.keys().take(24).map(|k| format!("`{k}`")).collect();
            lines.push(format!("- dependencies: {}", list.join(", ")));
        }
        if let Some(dev) = pkg.get("devDependencies").and_then(Value::as_object)
            && !dev.is_empty()
        {
            let list: Vec<String> = dev.keys().take(16).map(|k| format!("`{k}`")).collect();
            lines.push(format!("- dev dependencies: {}", list.join(", ")));
        }
    }
    let others: Vec<&str> = found.into_iter().filter(|m| *m != "package.json").chain(extra).collect();
    if !others.is_empty() {
        let joined: Vec<String> = others.into_iter().map(|m| format!("`{m}`")).collect();
        lines.push(format!("- also present: {}", joined.join(", ")));
    }
    if lines.is_empty() {
        return None;
    }
    let body = format!(
        "Read from the project's own manifests on {today}. Commands that were actually run and worked belong in How-to notes.\n\n{}\n\n- part of [[Home]]\n- see [[Layout]]",
        lines.join("\n")
    );
    Some(json!({
        "path": "Project/Stack and commands.md",
        "summary": "Manifests, scripts and dependencies as the project files state them.",
        "body": body,
    }))
}

fn seed_overview_note(root: &Path, entries: &[(String, bool)], today: &str) -> Option<Value> {
    const DOCS: &[&str] = &["README.md", "README.txt", "README", "AGENTS.md", "ZENITH.md", "CLAUDE.md"];
    let names: std::collections::BTreeSet<&str> = entries.iter().map(|(n, _)| n.as_str()).collect();
    let doc = DOCS.iter().copied().find(|d| names.contains(d))?;
    let raw = read_seed_text(&root.join(doc), 6000);
    let html_tag_re = Regex::new(r"(?i)^\s*(!\[|\[!\[|<img|<p\b|</p>|<div|</div>|<br|<a\b|</a>|<h\d|</h\d)").expect("html tag re");
    let kept: Vec<&str> = raw
        .lines()
        .map(|l| l.trim_end_matches('\r'))
        .filter(|l| !html_tag_re.is_match(l))
        .collect();
    let mut joined = kept.join("\n");
    while joined.contains("\n\n\n") {
        joined = joined.replace("\n\n\n", "\n\n");
    }
    let clean = joined.trim();
    if clean.is_empty() {
        return None;
    }
    let first28: String = clean.lines().take(28).collect::<Vec<_>>().join("\n");
    let capped: String = first28.chars().take(1800).collect();
    let h_re = Regex::new(r"(?m)^#{1,6}\s+").expect("heading re");
    let excerpt = h_re.replace_all(&capped, "").into_owned();
    let sum_line = excerpt
        .lines()
        .find(|l| {
            let t = l.trim();
            !t.is_empty() && !t.starts_with(['-', '*', '>', '|', '`'])
        })
        .unwrap_or("What the project is.");
    let body = format!(
        "> [!info] Seeded from {doc} on {today}. Agents correct it when they learn better.\n\n{excerpt}\n\n- part of [[Home]]\n- see [[Layout]], [[Stack and commands]]"
    );
    Some(json!({
        "path": "Project/Overview.md",
        "summary": zenith_core::textutil::one_line(sum_line, Some(140)),
        "body": body,
    }))
}

/// Inspect `root` and build the initial workspace seed notes (`Layout.md`, `Stack and commands.md`, `Overview.md`).
#[must_use]
pub fn seed_notes_for_workspace(root: &Path, today: &str) -> Vec<Value> {
    const SKIP: &[&str] = &[
        "node_modules", "brains", "dist", "build", "out", "coverage", "target", "venv", "__pycache__",
    ];
    let Ok(rd) = fs::read_dir(root) else {
        return Vec::new();
    };
    let mut entries: Vec<(String, bool)> = rd
        .flatten()
        .filter_map(|ent| {
            let name = ent.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || SKIP.contains(&name.to_ascii_lowercase().as_str()) {
                return None;
            }
            let is_dir = ent.file_type().is_ok_and(|t| t.is_dir());
            Some((name, is_dir))
        })
        .collect();
    entries.sort_by(|a, b| {
        b.1.cmp(&a.1)
            .then_with(|| a.0.to_ascii_lowercase().cmp(&b.0.to_ascii_lowercase()))
    });
    if entries.is_empty() {
        return Vec::new();
    }
    let mut l_lines: Vec<String> = entries
        .iter()
        .take(40)
        .map(|(n, d)| format!("- `{n}{}`", if *d { "/" } else { "" }))
        .collect();
    if entries.len() > 40 {
        l_lines.push(format!("- \u{2026} and {} more", entries.len() - 40));
    }
    let layout = json!({
        "path": "Project/Layout.md",
        "summary": "What sits at the top of the project folder.",
        "body": format!(
            "What is at the top level of the project folder (read from the files on {today}; agents add what each part is for as they learn it).\n\n{}\n\n- part of [[Home]]\n- see [[Stack and commands]]",
            l_lines.join("\n")
        ),
    });
    let mut notes = vec![layout];
    if let Some(s) = seed_stack_note(root, &entries, today) {
        notes.push(s);
    }
    if let Some(o) = seed_overview_note(root, &entries, today) {
        notes.push(o);
    }
    if notes.len() == 1 && entries.len() <= 1 {
        Vec::new()
    } else {
        notes
    }
}

fn format_outline(data: &Value, folder: &str, limit: usize) -> String {
    let notes = data["notes"].as_array().map_or(&[][..], Vec::as_slice);
    let brain_name = data["brain"].as_str().unwrap_or("");
    let dir = folder.trim_matches('/');
    let filtered: Vec<&Value> = notes
        .iter()
        .filter(|n| {
            dir.is_empty()
                || n["path"]
                    .as_str()
                    .is_some_and(|p| p.starts_with(&format!("{dir}/")))
        })
        .collect();
    if filtered.is_empty() {
        let in_dir = if dir.is_empty() {
            String::new()
        } else {
            format!(" in {dir}/")
        };
        return format!("No notes{in_dir} in {brain_name}.");
    }
    let count = filtered.len();
    let plural = if count == 1 { "" } else { "s" };
    let in_dir = if dir.is_empty() {
        String::new()
    } else {
        format!(" in {dir}/")
    };
    let mut lines = vec![format!("{brain_name} \u{2014} {count} note{plural}{in_dir}.")];
    let mut last: Option<&str> = None;
    for note in filtered.into_iter().take(limit) {
        let path = note["path"].as_str().unwrap_or("");
        let at = path.rsplit_once('/').map_or("", |(p, _)| p);
        if !at.is_empty() && last != Some(at) {
            lines.push(format!("{at}/"));
        }
        last = Some(at);
        let summary = note["summary"].as_str().unwrap_or("");
        let tail = if summary.is_empty() {
            String::new()
        } else {
            format!(" \u{2014} {summary}")
        };
        lines.push(format!("  {path}{tail}"));
    }
    if count > limit {
        lines.push(format!(
            "\u{2026} and {} more; narrow it with folder.",
            count - limit
        ));
    }
    lines.join("\n")
}

fn tool_list_text(project: &Path, selected: Option<&str>, args: &Value) -> Value {
    let vault_names = brain_names(project);
    if vault_names.is_empty() {
        return json!("This project has no brain yet. Make one with brain_new.");
    }
    let limit = usize::try_from(args["limit"].as_i64().unwrap_or(80))
        .unwrap_or(80)
        .clamp(1, 200);
    let target_brain = args["brain"].as_str().unwrap_or("").trim();
    let folder = args["folder"].as_str().unwrap_or("");
    if !target_brain.is_empty() {
        let data = list_notes(project, Some(target_brain), selected, "", false);
        if data["exists"].as_bool() != Some(true) {
            return json!({
                "error": format!(
                    "No brain called \u{201c}{target_brain}\u{201d}. Brains in this project: {}.",
                    vault_names.join(", ")
                )
            });
        }
        return json!(format_outline(&data, folder, limit));
    }
    let sel = resolve_name(project, None, selected).unwrap_or_default();
    let head: Vec<String> = vault_names
        .iter()
        .map(|n| {
            let d = list_notes(project, Some(n), selected, "", false);
            let cnt = d["count"].as_u64().unwrap_or(0);
            let mark = if n == &sel { " \u{2190} selected" } else { "" };
            format!("{n} ({cnt}){mark}")
        })
        .collect();
    let sel_data = list_notes(project, Some(&sel), selected, "", false);
    json!(format!(
        "Brains in this project: {}.\n\n{}",
        head.join(", "),
        format_outline(&sel_data, folder, limit)
    ))
}

fn where_is_note(project: &Path, selected: Option<&str>, note_path: &str, brain_hint: &str) -> Result<String, String> {
    if !brain_hint.trim().is_empty() {
        return Ok(brain_hint.trim().to_string());
    }
    let vault_names = brain_names(project);
    let sel = resolve_name(project, None, selected);
    let mut order: Vec<String> = Vec::new();
    if let Some(ref s) = sel {
        order.push(s.clone());
    }
    for n in vault_names {
        if sel.as_deref() != Some(n.as_str()) {
            order.push(n);
        }
    }
    let hits: Vec<String> = order
        .into_iter()
        .filter(|n| read_note(project, Some(n), selected, note_path)["ok"].as_bool() == Some(true))
        .collect();
    if hits.len() > 1 && sel.as_deref() != Some(hits[0].as_str()) {
        return Err(format!(
            "More than one brain has that note: {}. Name the brain.",
            hits.join(", ")
        ));
    }
    Ok(hits.into_iter().next().or(sel).unwrap_or_default())
}

fn tool_write_note(project: &Path, selected: Option<&str>, args: &Value, by: &str) -> Value {
    let raw_body = match &args["body"] {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    };
    let body = if raw_body.starts_with("---\n") {
        split_text(&raw_body).1
    } else {
        raw_body
    };
    let rel = args["path"].as_str().unwrap_or("").replace('\\', "/");
    let rel_clean = rel.trim_start_matches("./").trim_start_matches('/');
    if is_plan_note(rel_clean) {
        return json!({ "error": "Plan/ is the job's plan, kept by Zenith: the lead changes it with blueprint_write (say what changed and why). To propose a change, write to the lead with brain_talk." });
    }
    if is_talk_note(rel_clean) {
        return json!({ "error": "Talk/ holds the team's threads, kept by Zenith: add to one with brain_talk (topic, text), read them with brain_talks." });
    }
    let r = write_note(
        project,
        selected,
        &json!({
            "brain": args["brain"],
            "path": args["path"],
            "title": args["title"],
            "tags": args["tags"],
            "summary": args["summary"],
            "color": args["color"],
            "body": body,
            "append": args["append"].as_bool() == Some(true),
            "autoLink": true,
            "createBrain": true,
            "by": by,
        }),
    );
    if r["ok"].as_bool() != Some(true) {
        return json!({ "error": r["error"].as_str().unwrap_or("Error.") });
    }
    let verb = if r["created"].as_bool() == Some(true) { "Created " } else { "Updated " };
    let b_out = r["brain"].as_str().unwrap_or("");
    let p_out = r["path"].as_str().unwrap_or("");
    let n_lines = r["lines"].as_u64().unwrap_or(0);
    let n_chars = r["chars"].as_u64().unwrap_or(0);
    let mut out = vec![format!("{verb}[{b_out}] {p_out} ({n_lines} lines, {n_chars} characters).")];
    if let Some(idx) = r["indexed"].as_str().filter(|s| !s.is_empty()) {
        out.push(format!("Listed in {idx} because nothing linked to it yet; link it from the notes it belongs with."));
    }
    if let Some(dead) = r["dead"].as_array().filter(|a| !a.is_empty()) {
        let d: Vec<String> = dead.iter().filter_map(Value::as_str).map(|l| format!("[[{l}]]")).collect();
        out.push(format!("Dead links: {} \u{2014} create those notes or correct the names.", d.join(", ")));
    }
    if r["links"].as_array().is_none_or(Vec::is_empty) {
        out.push("This note links to nothing. Add [[links]] to the notes it relates to.".to_string());
    }
    if let Some(ng) = r.get("newGroup").filter(|v| v.is_object()) {
        let folder = ng["folder"].as_str().unwrap_or("");
        let color = ng["color"].as_str().unwrap_or("");
        out.push(format!("New group \u{201c}{folder}\u{201d} ({color}). Choose another colour with brain_group if the colour should mean something."));
    }
    let lower_p = p_out.to_ascii_lowercase();
    if !p_out.contains('/') && lower_p != "home.md" && lower_p != "index.md" {
        out.push("This note is in no group: move it into a folder (Project, Decisions, How-to, Gotchas, Concepts or Sources) so the graph colours it with its kind.".to_string());
    }
    json!({
        "text": out.join("\n"),
        "_write": {
            "op": if r["created"].as_bool() == Some(true) { "create" } else { "update" },
            "brain": b_out,
            "path": p_out,
            "title": r["title"].as_str().unwrap_or(p_out),
            "by": by,
            "body": r["body"].as_str().unwrap_or(""),
        }
    })
}

fn tool_group(project: &Path, selected: Option<&str>, args: &Value) -> Value {
    let target_brain = args["brain"].as_str().unwrap_or("").trim();
    let target = if target_brain.is_empty() {
        resolve_name(project, None, selected).unwrap_or_default()
    } else {
        target_brain.to_string()
    };
    if target.is_empty() {
        return json!({ "error": "This project has no brain yet. Make one with brain_new." });
    }
    let is_rm = args["remove"].as_bool() == Some(true);
    let r = if is_rm {
        remove_group(project, Some(&target), selected, &json!({ "folder": args["folder"] }))
    } else {
        set_group(project, Some(&target), selected, &json!({ "folder": args["folder"], "color": args["color"] }))
    };
    if r["ok"].as_bool() != Some(true) {
        return json!({ "error": r["error"].as_str().unwrap_or("Error.") });
    }
    let list = r["groups"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .map(|g| format!("{} ({})", group_name(g["query"].as_str().unwrap_or("")), g["color"].as_str().unwrap_or("")))
                .collect::<Vec<_>>()
                .join(", ")
        })
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "none".to_string());
    let folder_clean = args["folder"].as_str().unwrap_or("").trim_end_matches('/');
    let col_low = args["color"].as_str().unwrap_or("").to_ascii_lowercase();
    let head = if is_rm {
        format!("Took off the group \u{201c}{folder_clean}\u{201d}. ")
    } else {
        format!("Group \u{201c}{folder_clean}\u{201d} is {col_low}. ")
    };
    json!(format!("{head}[{}] groups: {list}.", r["brain"].as_str().unwrap_or("")))
}

/// Dispatch synchronous knowledge-vault tool calls matching `app/harness/brain-tools.cjs`.
#[must_use]
pub fn tool_call(project: &Path, selected: Option<&str>, name: &str, args: &Value, by: &str) -> Value {
    match name {
        "brain_list" => tool_list_text(project, selected, args),
        "brain_write" => tool_write_note(project, selected, args, by),
        "brain_group" => tool_group(project, selected, args),
        "brain_new" => {
            let r = create_brain(project, args["name"].as_str().unwrap_or(""), args["purpose"].as_str().unwrap_or(""));
            if r["ok"].as_bool() != Some(true) {
                let err = r["error"].as_str().unwrap_or("Failed.");
                let id_hint = r["id"].as_str().filter(|s| !s.is_empty()).map_or(String::new(), |id| format!(" Use it as brain: \u{201c}{id}\u{201d}."));
                return json!({ "error": format!("{err}{id_hint}") });
            }
            let bname = r["name"].as_str().unwrap_or("");
            json!(format!("Made the brain \u{201c}{bname}\u{201d} with Home.md. Write its notes with brain_write and brain: \u{201c}{bname}\u{201d} (seed it as the brain-start skill says). Its folders are its groups: each gets a colour in the graph, and brain_group chooses it."))
        }
        "brain_search" => {
            let query = args["query"].as_str().unwrap_or("").trim();
            if query.is_empty() {
                return json!({ "error": "Give brain_search a query." });
            }
            if brain_names(project).is_empty() {
                return json!("This project has no brain yet, so nothing is recorded. Make one with brain_new when you have something to keep.");
            }
            let limit = usize::try_from(args["limit"].as_i64().unwrap_or(8)).unwrap_or(8);
            let found = search_brains(project, query, limit, args["brain"].as_str());
            if found.is_empty() {
                return json!(format!("Nothing recorded in the brains matches \u{201c}{query}\u{201d}. Use brain_list to see what they hold, or go on and write what you learn."));
            }
            let lines: Vec<String> = found.iter().enumerate().map(|(i, n)| {
                let b = n["brain"].as_str().unwrap_or("");
                let p = n["path"].as_str().unwrap_or("");
                let title = n["title"].as_str().unwrap_or("");
                let body = n["snippet"].as_str().filter(|s| !s.is_empty()).or_else(|| n["summary"].as_str()).unwrap_or("");
                format!("{}. [{b}] {p} \u{2014} {title}\n   {body}", i + 1)
            }).collect();
            json!(lines.join("\n"))
        }
        "brain_read" => {
            let note_path = args["path"].as_str().unwrap_or("");
            let target = match where_is_note(project, selected, note_path, args["brain"].as_str().unwrap_or("")) {
                Ok(b) => b,
                Err(e) => return json!({ "error": e }),
            };
            let r = read_note(project, Some(&target), selected, note_path);
            if r["ok"].as_bool() != Some(true) {
                let names = brain_names(project);
                let hint = if names.len() > 1 { format!(" Brains: {}.", names.join(", ")) } else { String::new() };
                return json!({ "error": format!("{}{hint}", r["error"].as_str().unwrap_or("Error.")) });
            }
            let b = r["brain"].as_str().unwrap_or("");
            let p = r["path"].as_str().unwrap_or("");
            let title = r["title"].as_str().unwrap_or("");
            let updated = r["updated"].as_str().unwrap_or("");
            let links = r["links"].as_array().map_or(&[][..], Vec::as_slice);
            let link_str = if links.is_empty() {
                String::new()
            } else {
                let joined: Vec<String> = links.iter().filter_map(Value::as_str).map(|l| format!("[[{l}]]")).collect();
                format!(" \u{00b7} links: {}", joined.join(", "))
            };
            let body = r["body"].as_str().unwrap_or("");
            let cut_msg = if body.chars().count() > 9000 { "\n\n[note cut; open it in the brain]" } else { "" };
            json!(format!("[{b}] {p} \u{2014} {title}\nUpdated {updated}{link_str}\n\n{body}{cut_msg}"))
        }
        _ => json!({ "error": "Unknown brain tool." }),
    }
}
