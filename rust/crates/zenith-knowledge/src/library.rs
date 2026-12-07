//! Skill and Manager Preset Markdown frontmatter library, TF-IDF search, and persistence
//! matching `app/harness/library.cjs`.

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use zenith_core::fsutil::write_atomic;
use zenith_core::secrets::contains_secret;

pub const LEVELS: &[&str] = &["low", "medium", "high"];
pub const EFFORTS: &[&str] = &["low", "medium", "high", "xhigh", "max"];
pub const PHASES: &[&str] = &[
    "concept", "research", "design", "build", "compose", "review",
];

const ORDER: &[&str] = &[
    "idea",
    "research",
    "design",
    "writing",
    "motion-designer",
    "build3d",
    "logic",
    "backend",
    "composition",
    "efficiency",
    "tidy",
    "kritik",
];

static WORD_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[a-z0-9]{3,}").expect("word re"));
static UNFINISHED_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(TODO|TBD|FIXME|lorem ipsum)\b|\[(describe|insert|fill in|your)\b")
        .expect("unfinished re")
});

fn valid_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 40
        && bytes[0].is_ascii_alphanumeric()
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
}

fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn clean_ids(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| valid_id(s))
        .collect()
}

fn flag(map: &BTreeMap<String, String>, key: &str, default: bool) -> bool {
    match map.get(key) {
        Some(v) => {
            let clean = v.trim().to_ascii_lowercase();
            matches!(clean.as_str(), "true" | "yes" | "1")
        }
        None => default,
    }
}

/// Parsed YAML frontmatter skill record.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillDoc {
    pub id: String,
    pub source: String,
    pub title: String,
    #[serde(rename = "use")]
    pub use_for: String,
    #[serde(default)]
    pub sources: String,
    #[serde(default)]
    pub brain: bool,
    pub body: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub triggers: Vec<String>,
    #[serde(default, rename = "isFolder")]
    pub is_folder: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub license: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub compatibility: Option<String>,
    #[serde(default, rename = "allowedTools", skip_serializing_if = "Vec::is_empty")]
    pub allowed_tools: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rules: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
}

/// Clean an explicit frontmatter `category` / `folder` string.
/// Ignores blank values and `"custom"` / `"custom skills"` so custom skills are always
/// sorted into semantic domain folders rather than a separate Custom bucket.
#[must_use]
pub fn clean_category(raw: Option<&str>) -> Option<String> {
    let s = raw?;
    let parts: Vec<String> = s
        .split('/')
        .map(|p| one_line(p.trim()))
        .filter(|p| !p.is_empty())
        .collect();
    if parts.is_empty() {
        return None;
    }
    let first_low = parts[0].to_ascii_lowercase();
    if matches!(first_low.as_str(), "custom" | "custom skills" | "customs" | "my skills") {
        return None;
    }
    Some(parts.into_iter().take(2).collect::<Vec<_>>().join(" / "))
}

/// Infer a clean domain folder (`Group` or `Group / Subfolder`) for any skill when no explicit
/// `category:` frontmatter is provided. Never returns `"Custom"`.
#[must_use]
pub fn infer_skill_category(
    id: &str,
    title: &str,
    tags: &[String],
    use_for: &str,
    explicit: Option<&str>,
    plugin: Option<&str>,
) -> String {
    if let Some(p) = plugin.map(str::trim).filter(|s| !s.is_empty()) {
        return format!("Plugins / {p}");
    }
    if let Some(cat) = clean_category(explicit) {
        return cat;
    }
    let hay = format!(
        "{} {} {} {}",
        id,
        title,
        tags.join(" "),
        use_for
    )
    .to_ascii_lowercase();
    let tokens: BTreeSet<&str> = hay
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect();
    let has_word = |words: &[&str]| words.iter().any(|w| tokens.contains(w));
    let has_prefix = |prefixes: &[&str]| {
        prefixes
            .iter()
            .any(|p| tokens.iter().any(|t| t.starts_with(p)))
    };

    if has_word(&["brain", "memory", "vault", "recall", "wikilink", "wikilinks", "note", "notes"]) {
        return "Brain & Memory".to_string();
    }
    if has_word(&["remotion", "motion", "video", "film", "audio", "3d", "three", "threejs", "shader", "shaders", "webgl"])
        || has_prefix(&["animat"])
    {
        return "Design & Media / Motion & Video".to_string();
    }
    if has_word(&["slide", "slides", "deck", "decks", "demo", "demos", "stageshow", "pptx", "mockup", "mockups"])
        || has_prefix(&["present"])
    {
        return "Design & Media / Decks & Demos".to_string();
    }
    if has_word(&["design", "ui", "ux", "css", "color", "colors", "typography", "font", "fonts", "poster", "brand", "visual", "a11y", "layout", "component", "components", "svg", "icon", "icons", "canvas"])
        || has_prefix(&["accessib", "typo"])
    {
        return "Design & Media / UI & Systems".to_string();
    }
    if has_word(&["debug", "debugging", "test", "tests", "testing", "audit", "security", "qa", "error", "errors", "fix", "bug", "bugs"])
        || has_prefix(&["verif"])
    {
        return "Engineering / Debugging & QA".to_string();
    }
    if has_word(&["architecture", "clean", "refactor", "refactoring", "code", "codebase", "module", "api", "backend", "data", "sql", "db", "database", "perf", "performance", "cli", "git", "script", "scripts", "rust", "python", "typescript", "javascript"])
        || has_prefix(&["arch", "deepen"])
    {
        return "Engineering / Architecture & Code".to_string();
    }
    if has_word(&["skill", "skills", "author", "authoring", "trigger", "triggers", "eval", "evaluation", "prompt", "prompts", "grill", "spec", "plan", "planning", "workflow", "workflows", "usage", "cost", "token", "tokens", "governance"]) {
        return "Workflow & Planning".to_string();
    }
    if has_word(&["writing", "write", "writer", "edit", "editing", "doc", "docs", "copy", "copywriting", "research", "report", "story", "content", "slop"])
        || has_prefix(&["summar"])
    {
        return "Writing & Research".to_string();
    }
    "General".to_string()
}

/// Ranked smart-search match returned by [`smart_search_skills`].
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartSkillHit {
    pub skill: SkillDoc,
    pub score: f64,
    pub matched_on: Vec<String>,
    pub exact: bool,
    /// How many distinct query words this skill matched outside its body (title, tags, use, and trigger words
    /// whose phrase the query mostly contains). One word of a long request is a weak reason to suggest a skill.
    #[serde(default)]
    pub terms: usize,
}

/// Smart-search response with ranked hits and graceful fallback suggestions.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartSearchResult {
    pub hits: Vec<SmartSkillHit>,
    pub suggestions: Vec<SkillDoc>,
    pub total: usize,
    /// How many words of the query counted (stop words left out).
    #[serde(default)]
    pub query_terms: usize,
}

fn parse_list_field(raw: Option<&String>) -> Vec<String> {
    let Some(s) = raw else {
        return Vec::new();
    };
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    let trimmed = s.trim().trim_start_matches('[').trim_end_matches(']');
    for part in trimmed.split([',', '\n']) {
        let clean = part
            .trim()
            .trim_start_matches('-')
            .trim()
            .trim_matches('"')
            .trim_matches('\'')
            .trim();
        let norm = one_line(clean);
        if !norm.is_empty() && seen.insert(norm.to_ascii_lowercase()) {
            out.push(norm);
        }
    }
    out
}

fn value_string_list(v: Option<&Value>) -> Vec<String> {
    match v {
        Some(Value::Array(arr)) => {
            let mut seen = BTreeSet::new();
            let mut out = Vec::new();
            for item in arr {
                if let Some(s) = item.as_str() {
                    let norm = one_line(s);
                    if !norm.is_empty() && seen.insert(norm.to_ascii_lowercase()) {
                        out.push(norm);
                    }
                }
            }
            out
        }
        Some(Value::String(s)) => parse_list_field(Some(s)),
        _ => Vec::new(),
    }
}

/// Parsed YAML frontmatter manager preset record.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_excessive_bools)]
pub struct PresetDoc {
    pub id: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub title: String,
    #[serde(rename = "use", default)]
    pub use_for: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub skills: Vec<String>,
    #[serde(default)]
    pub worker_skills: Vec<String>,
    /// Skills inlined only when the manager's brief asks for an investigation (compare, derive, verify,
    /// find out ...); otherwise the manager loads them with get_skill if it turns out to need them.
    #[serde(default)]
    pub deep_skills: Vec<String>,
    #[serde(default)]
    pub level: String,
    #[serde(default)]
    pub effort: String,
    #[serde(default)]
    pub phase: String,
    #[serde(default)]
    pub minutes: u32,
    #[serde(default)]
    pub delegate: bool,
    #[serde(default)]
    pub architect: bool,
    #[serde(default)]
    pub early: bool,
    #[serde(default)]
    pub reopen: bool,
    #[serde(default)]
    pub tests: bool,
    #[serde(default)]
    pub coach: bool,
    #[serde(default)]
    pub alone: bool,
    #[serde(default)]
    pub beside: bool,
    #[serde(default)]
    pub after: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
}

/// Parse frontmatter header and markdown body (`---\nkey: val\n---\nbody`).
pub fn parse_frontmatter(text: &str) -> Option<(BTreeMap<String, String>, String)> {
    let normalized = text.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let rest = normalized.strip_prefix("---\n")?;
    let end = rest.find("\n---")?;
    let head_raw = &rest[..end];
    let after = &rest[end + 4..];
    let body_raw = after.strip_prefix('\n').unwrap_or(after).trim().to_string();
    let mut map: BTreeMap<String, String> = BTreeMap::new();
    let mut active_list_key: Option<String> = None;
    for line in head_raw.lines() {
        let trimmed = line.trim();
        if let Some(item) = trimmed.strip_prefix("- ") {
            if let Some(ref key) = active_list_key {
                let entry = map.entry(key.clone()).or_default();
                if !entry.is_empty() {
                    entry.push('\n');
                }
                entry.push_str(item.trim());
            }
            continue;
        }
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            if !key.is_empty()
                && key
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            {
                let val = v.trim().to_string();
                if val.is_empty() {
                    active_list_key = Some(key.clone());
                } else {
                    active_list_key = None;
                }
                map.insert(key, val);
            }
        }
    }
    Some((map, body_raw))
}

fn read_md_dir(
    dir: &Path,
    source: &str,
) -> Vec<(String, String, BTreeMap<String, String>, String)> {
    let mut out = Vec::new();
    let Ok(rd) = fs::read_dir(dir) else {
        return out;
    };
    let mut names: Vec<_> = rd
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            p.extension()
                .and_then(|s| s.to_str())
                .is_some_and(|s| s.eq_ignore_ascii_case("md"))
                .then_some(p)
        })
        .collect();
    names.sort();
    for p in names {
        let Ok(raw) = fs::read_to_string(&p) else {
            continue;
        };
        let Some((head, body)) = parse_frontmatter(&raw) else {
            continue;
        };
        let fallback_id = p
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let id = head
            .get("id")
            .map_or(fallback_id, |s| s.to_ascii_lowercase());
        if !valid_id(&id) || body.is_empty() {
            continue;
        }
        out.push((id, source.to_string(), head, body));
    }
    out
}

/// Load skill documents from built-in, extension directory, and optional plugin contributions.
pub fn load_skills(builtin_dir: &Path, extension_dir: Option<&Path>) -> Vec<SkillDoc> {
    load_skills_with_extras(builtin_dir, extension_dir, &[])
}

fn collect_skill_folder_files(root: &Path, base: &Path, out: &mut Vec<String>) {
    let Ok(rd) = fs::read_dir(base) else {
        return;
    };
    let mut entries: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
    entries.sort();
    for p in entries {
        let Some(name) = p.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if name.starts_with('.') || name == "node_modules" || name == "__pycache__" {
            continue;
        }
        if p.is_dir() {
            collect_skill_folder_files(root, &p, out);
        } else if p.is_file() {
            if let Ok(rel) = p.strip_prefix(root) {
                let s = rel.to_string_lossy().replace('\\', "/");
                out.push(s);
            }
        }
    }
}

fn find_skill_entry_md(folder: &Path) -> Option<PathBuf> {
    let primary = folder.join("SKILL.md");
    if primary.is_file() {
        return Some(primary);
    }
    let fallback = folder.join("skill.md");
    if fallback.is_file() {
        return Some(fallback);
    }
    None
}

#[allow(clippy::too_many_lines)]
/// What a skill folder looks like on disk, cheaply: every top-level entry's name, size and change time, and for a
/// folder skill also its entry file's. Reading and parsing every skill (and listing every file in every folder
/// skill) costs tens of milliseconds, and it ran on every send (the request's skill note), every skill search and
/// every load; a stat per entry is a small fraction of that.
fn skill_dir_stamp(dir: &Path) -> Option<Vec<(String, u64, u128)>> {
    let stamp = |p: &Path| {
        fs::metadata(p).ok().map(|m| {
            let t = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_nanos());
            (m.len(), t)
        })
    };
    let mut out = Vec::new();
    let (len, t) = stamp(dir)?;
    out.push((String::new(), len, t));
    for e in fs::read_dir(dir).ok()?.flatten() {
        let p = e.path();
        let name = e.file_name().to_string_lossy().into_owned();
        let (len, t) = stamp(&p).unwrap_or((0, 0));
        out.push((name.clone(), len, t));
        if p.is_dir() {
            if let Some(entry) = find_skill_entry_md(&p) {
                let (len, t) = stamp(&entry).unwrap_or((0, 0));
                out.push((name + "/", len, t));
            }
        }
    }
    out.sort();
    Some(out)
}

type SkillDirCache = std::collections::HashMap<(PathBuf, String), (Vec<(String, u64, u128)>, std::time::Instant, Vec<SkillDoc>)>;
static SKILL_DIR_CACHE: LazyLock<std::sync::Mutex<SkillDirCache>> = LazyLock::new(Default::default);

/// [`read_skill_dir`] from memory while the folder's stamp is unchanged. A file added deep inside a folder skill
/// does not change the stamp, so an entry is also read again once it is a minute old.
fn read_skill_dir_cached(dir: &Path, source: &str) -> Vec<SkillDoc> {
    let Some(stamp) = skill_dir_stamp(dir) else {
        return Vec::new();
    };
    let key = (dir.to_path_buf(), source.to_string());
    if let Ok(cache) = SKILL_DIR_CACHE.lock() {
        if let Some((s, at, docs)) = cache.get(&key) {
            if *s == stamp && at.elapsed() < std::time::Duration::from_secs(60) {
                return docs.clone();
            }
        }
    }
    let docs = read_skill_dir(dir, source);
    if let Ok(mut cache) = SKILL_DIR_CACHE.lock() {
        if cache.len() > 16 {
            cache.clear();
        }
        cache.insert(key, (stamp, std::time::Instant::now(), docs.clone()));
    }
    docs
}

fn read_skill_dir(dir: &Path, source: &str) -> Vec<SkillDoc> {
    let mut by_id: BTreeMap<String, SkillDoc> = BTreeMap::new();
    let Ok(rd) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut paths: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
    paths.sort();

    // Pass 1: flat <id>.md files
    for p in &paths {
        if !p.is_file()
            || !p
                .extension()
                .and_then(|s| s.to_str())
                .is_some_and(|s| s.eq_ignore_ascii_case("md"))
        {
            continue;
        }
        let Ok(raw) = fs::read_to_string(p) else {
            continue;
        };
        let Some((head, body)) = parse_frontmatter(&raw) else {
            continue;
        };
        let fallback_id = p
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let id = head
            .get("id")
            .or_else(|| head.get("name"))
            .map_or(fallback_id, |s| s.to_ascii_lowercase());
        if !valid_id(&id) || body.is_empty() {
            continue;
        }
        let use_for = head
            .get("use")
            .or_else(|| head.get("description"))
            .cloned()
            .unwrap_or_default();
        let file_name = p
            .file_name()
            .and_then(|s| s.to_str())
            .map_or_else(|| format!("{id}.md"), str::to_string);
        by_id.insert(
            id.clone(),
            SkillDoc {
                id: id.clone(),
                source: source.to_string(),
                title: head
                    .get("title")
                    .filter(|s| !s.is_empty())
                    .cloned()
                    .unwrap_or_else(|| id.clone()),
                use_for,
                sources: head.get("sources").cloned().unwrap_or_default(),
                brain: flag(&head, "brain", false),
                body: body.chars().take(12_000).collect(),
                plugin: None,
                tags: parse_list_field(head.get("tags")),
                triggers: parse_list_field(head.get("triggers")),
                is_folder: false,
                files: vec![file_name],
                license: head.get("license").filter(|s| !s.is_empty()).cloned(),
                compatibility: head.get("compatibility").filter(|s| !s.is_empty()).cloned(),
                allowed_tools: head
                    .get("allowed-tools")
                    .or_else(|| head.get("allowed_tools"))
                    .map(|s| s.split_whitespace().map(str::to_string).collect())
                    .unwrap_or_default(),
                rules: parse_list_field(head.get("rules").or_else(|| head.get("constraints"))),
                category: clean_category(
                    head.get("category")
                        .or_else(|| head.get("folder"))
                        .map(String::as_str),
                ),
            },
        );
    }

    // Pass 2: folder <id>/SKILL.md (overrides flat file of same id in same dir)
    for p in &paths {
        if !p.is_dir() {
            continue;
        }
        let Some(folder_name) = p.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if folder_name.starts_with('.') {
            continue;
        }
        let Some(entry) = find_skill_entry_md(p) else {
            continue;
        };
        let Ok(raw) = fs::read_to_string(&entry) else {
            continue;
        };
        let (head, body) = match parse_frontmatter(&raw) {
            Some(pair) => pair,
            None => (BTreeMap::new(), raw.trim().to_string()),
        };
        let fallback_id = folder_name.to_ascii_lowercase();
        let id = head
            .get("id")
            .or_else(|| head.get("name"))
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| valid_id(s))
            .unwrap_or(fallback_id);
        if !valid_id(&id) || body.is_empty() {
            continue;
        }
        let mut files = Vec::new();
        collect_skill_folder_files(p, p, &mut files);
        files.sort_by(|a, b| {
            let a_main = a.eq_ignore_ascii_case("SKILL.md");
            let b_main = b.eq_ignore_ascii_case("SKILL.md");
            b_main.cmp(&a_main).then_with(|| a.cmp(b))
        });
        let use_for = head
            .get("use")
            .or_else(|| head.get("description"))
            .cloned()
            .unwrap_or_default();
        by_id.insert(
            id.clone(),
            SkillDoc {
                id: id.clone(),
                source: source.to_string(),
                title: head
                    .get("title")
                    .filter(|s| !s.is_empty())
                    .cloned()
                    .unwrap_or_else(|| id.clone()),
                use_for,
                sources: head.get("sources").cloned().unwrap_or_default(),
                brain: flag(&head, "brain", false),
                body: body.chars().take(12_000).collect(),
                plugin: None,
                tags: parse_list_field(head.get("tags")),
                triggers: parse_list_field(head.get("triggers")),
                is_folder: true,
                files,
                license: head.get("license").filter(|s| !s.is_empty()).cloned(),
                compatibility: head.get("compatibility").filter(|s| !s.is_empty()).cloned(),
                allowed_tools: head
                    .get("allowed-tools")
                    .or_else(|| head.get("allowed_tools"))
                    .map(|s| s.split_whitespace().map(str::to_string).collect())
                    .unwrap_or_default(),
                rules: parse_list_field(head.get("rules").or_else(|| head.get("constraints"))),
                category: clean_category(
                    head.get("category")
                        .or_else(|| head.get("folder"))
                        .map(String::as_str),
                ),
            },
        );
    }

    by_id.into_values().collect()
}

/// Load skill documents including extra plugin-contributed skills.
pub fn load_skills_with_extras(
    builtin_dir: &Path,
    extension_dir: Option<&Path>,
    extras: &[SkillDoc],
) -> Vec<SkillDoc> {
    let mut by_id: BTreeMap<String, SkillDoc> = BTreeMap::new();
    let mut dirs: Vec<(&Path, &str)> = vec![(builtin_dir, "harness")];
    if let Some(ext) = extension_dir {
        dirs.push((ext, "extension"));
    }
    for (dir, source) in dirs {
        for doc in read_skill_dir_cached(dir, source) {
            by_id.insert(doc.id.clone(), doc);
        }
    }
    for skill in extras {
        let mut s = skill.clone();
        s.source = "extension".to_string();
        by_id.insert(s.id.clone(), s);
    }
    by_id.into_values().collect()
}

/// Load manager preset documents ordered identically to `app/harness/library.cjs`.
pub fn load_presets(
    builtin_presets_dir: &Path,
    ext_presets_dir: Option<&Path>,
    skills: &[SkillDoc],
    extra_presets: &[PresetDoc],
) -> Vec<PresetDoc> {
    let skill_ids: BTreeSet<&str> = skills.iter().map(|s| s.id.as_str()).collect();
    let mut map: BTreeMap<String, PresetDoc> = BTreeMap::new();
    let mut dirs: Vec<(&Path, &str)> = vec![(builtin_presets_dir, "harness")];
    if let Some(ext) = ext_presets_dir {
        dirs.push((ext, "extension"));
    }
    for (dir, source) in dirs {
        for (id, src, h, body) in read_md_dir(dir, source) {
            let own: Vec<String> = h
                .get("skills")
                .map(|v| clean_ids(v))
                .unwrap_or_default()
                .into_iter()
                .filter(|s| skill_ids.contains(s.as_str()))
                .collect();
            let worker_skills = match h.get("worker_skills") {
                None => own.clone(),
                Some(v) => clean_ids(v)
                    .into_iter()
                    .filter(|s| skill_ids.contains(s.as_str()))
                    .collect(),
            };
            let deep_skills: Vec<String> = h
                .get("deep_skills")
                .map(|v| clean_ids(v))
                .unwrap_or_default()
                .into_iter()
                .filter(|s| skill_ids.contains(s.as_str()) && !own.contains(s))
                .collect();
            let level = h
                .get("level")
                .filter(|s| LEVELS.contains(&s.as_str()))
                .cloned()
                .unwrap_or_else(|| "medium".to_string());
            let effort = h
                .get("effort")
                .filter(|s| EFFORTS.contains(&s.as_str()))
                .cloned()
                .unwrap_or_else(|| "medium".to_string());
            let phase_raw = h
                .get("phase")
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            let phase = if PHASES.contains(&phase_raw.as_str()) {
                phase_raw
            } else {
                "build".to_string()
            };
            let minutes = h
                .get("minutes")
                .and_then(|s| s.parse::<u32>().ok())
                .filter(|&m| m > 0 && m <= 120)
                .unwrap_or(6);
            map.insert(
                id.clone(),
                PresetDoc {
                    id: id.clone(),
                    source: src,
                    title: h
                        .get("title")
                        .filter(|s| !s.is_empty())
                        .cloned()
                        .unwrap_or(id),
                    use_for: h.get("use").cloned().unwrap_or_default(),
                    body: body.chars().take(24_000).collect(),
                    skills: own,
                    worker_skills,
                    deep_skills,
                    level,
                    effort,
                    phase,
                    minutes,
                    delegate: flag(&h, "delegate", true),
                    architect: flag(&h, "architect", false),
                    early: flag(&h, "early", false),
                    reopen: flag(&h, "reopen", false),
                    tests: flag(&h, "tests", false),
                    coach: flag(&h, "coach", false),
                    alone: flag(&h, "alone", false),
                    beside: flag(&h, "beside", false),
                    after: h.get("after").map(|v| clean_ids(v)).unwrap_or_default(),
                    plugin: None,
                },
            );
        }
    }
    for p in extra_presets {
        let mut copy = p.clone();
        copy.source = "extension".to_string();
        map.insert(copy.id.clone(), copy);
    }
    let rank = |id: &str| ORDER.iter().position(|&k| k == id).unwrap_or(ORDER.len());
    let mut list: Vec<PresetDoc> = map.into_values().collect();
    list.sort_by(|a, b| rank(&a.id).cmp(&rank(&b.id)).then_with(|| a.id.cmp(&b.id)));
    list
}

fn words(t: &str) -> Vec<String> {
    // Words that say nothing about the domain of a request; matching them only adds noise.
    const STOP: &[&str] = &[
        "the", "and", "for", "with", "that", "this", "use", "when", "how", "what", "from", "into",
        "your", "you", "are", "can", "make", "need", "want", "get", "using", "skill", "skills",
        "about", "some", "any", "all", "build", "create", "write", "add", "new", "these", "those",
        "there", "their", "them", "then", "than", "have", "has", "had", "will", "would", "should",
        "could", "just", "like", "also", "very", "more", "most", "best", "good", "better", "please",
        "help", "why", "who", "which", "where", "our", "its", "not", "but", "was", "were", "been",
        "does", "did", "done", "let", "lets", "one", "two", "each", "every", "other", "only",
        "file", "files", "thing", "things", "something", "way", "work", "working", "works", "out",
        "via", "per", "too", "own", "same", "sure", "able", "really", "much", "many", "here",
    ];
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    let lower = t.to_ascii_lowercase();
    for m in WORD_RE.find_iter(&lower) {
        let w = m.as_str();
        if !STOP.contains(&w) && seen.insert(w.to_string()) {
            out.push(w.to_string());
        }
    }
    out
}

fn near(a: &str, b: &str) -> bool {
    a == b || (a.len() >= 5 && b.len() >= 5 && a.as_bytes()[..5] == b.as_bytes()[..5])
}

/// Bounded Levenshtein edit distance for fuzzy typo matching.
fn levenshtein_bounded(a: &str, b: &str, max_dist: usize) -> Option<usize> {
    let ab: Vec<char> = a.chars().collect();
    let bb: Vec<char> = b.chars().collect();
    let (m, n) = (ab.len(), bb.len());
    if m.abs_diff(n) > max_dist {
        return None;
    }
    let mut prev: Vec<usize> = (0..=n).collect();
    let mut curr = vec![0usize; n + 1];
    for (i, &ac) in ab.iter().enumerate() {
        curr[0] = i + 1;
        let mut row_min = curr[0];
        for (j, &bc) in bb.iter().enumerate() {
            let cost = usize::from(ac != bc);
            let del = prev[j + 1] + 1;
            let ins = curr[j] + 1;
            let sub = prev[j] + cost;
            curr[j + 1] = del.min(ins).min(sub);
            row_min = row_min.min(curr[j + 1]);
        }
        if row_min > max_dist {
            return None;
        }
        std::mem::swap(&mut prev, &mut curr);
    }
    (prev[n] <= max_dist).then_some(prev[n])
}

fn fuzzy_match(a: &str, b: &str) -> bool {
    if near(a, b) {
        return true;
    }
    // Typos keep the first letter; short words are too close to each other to guess at
    // ("slow" would match "flow", "page" would match "sage").
    let min_len = a.len().min(b.len());
    if min_len < 5 || a.as_bytes()[0] != b.as_bytes()[0] {
        return false;
    }
    let max_dist = if min_len >= 7 { 2 } else { 1 };
    levenshtein_bounded(a, b, max_dist).is_some()
}

fn expand_synonyms(terms: &[String]) -> Vec<String> {
    const SYNONYMS: &[(&[&str], &[&str])] = &[
        (&["bug", "bugs", "error", "errors", "crash", "broken", "fail", "failing", "troubleshoot"], &["debugging", "systematic", "root"]),
        (&["test", "tests", "testing", "tdd", "verify", "verification", "assert"], &["verification", "test", "quality"]),
        (&["spec", "specs", "prd", "requirements", "design-doc", "milestone"], &["spec", "planning", "architecture"]),
        (&["context", "window", "compact", "compaction", "handoff", "prompt"], &["context", "engineering", "session"]),
        (&["memory", "remember", "recall", "lesson", "lessons", "vault"], &["memory", "discipline", "brain"]),
        (&["cost", "costs", "pricing", "billing", "tokens", "usage", "ccusage", "spend"], &["usage", "cost", "tracking"]),
        (&["demo", "faux", "mockup", "stageshow", "cursor", "walkthrough", "bento", "shot"], &["stageshow", "product", "demos"]),
        (&["grill", "interview", "clarify", "questions", "interrogate"], &["grill", "interview", "planning"]),
        (&["refactor", "deepen", "shallow", "architecture", "module", "seam"], &["codebase", "deepening", "refactoring"]),
        (&["author", "authoring", "creator", "triggers", "evals"], &["skill", "creator", "authoring"]),
        (&["video", "motion", "remotion", "film", "animation"], &["remotion", "motion", "film"]),
        (&["slide", "slides", "deck", "presentation", "pptx"], &["slide", "decks"]),
    ];
    let mut seen: BTreeSet<String> = terms.iter().cloned().collect();
    let mut extras = Vec::new();
    for term in terms {
        for &(keys, vals) in SYNONYMS {
            if keys.iter().any(|k| near(term, k)) {
                for &v in vals {
                    if seen.insert(v.to_string()) {
                        extras.push(v.to_string());
                    }
                }
            }
        }
    }
    extras
}

struct SearchRow<'a> {
    k: &'a SkillDoc,
    w: std::sync::Arc<RowWords>,
}

/// One word list for exact matching: [`near`] is "the same word, or the same first five letters", so a set of
/// the words and a set of their five-letter heads answer it without scanning the list.
#[derive(Default)]
struct WordIndex {
    exact: std::collections::HashSet<String>,
    heads: std::collections::HashSet<[u8; 5]>,
}

impl WordIndex {
    fn new(words: &[String]) -> Self {
        let mut ix = Self::default();
        for w in words {
            if let Some(h) = w.as_bytes().get(..5).and_then(|b| <[u8; 5]>::try_from(b).ok()) {
                ix.heads.insert(h);
            }
            ix.exact.insert(w.clone());
        }
        ix
    }
    fn has(&self, w: &str) -> bool {
        self.exact.contains(w)
            || w.as_bytes()
                .get(..5)
                .and_then(|b| <[u8; 5]>::try_from(b).ok())
                .is_some_and(|h| self.heads.contains(&h))
    }
}

/// What the search reads from a skill, prepared once per version of the skill: splitting every body into words
/// on every search was most of its cost, and the search runs with every request.
struct RowWords {
    id_low: String,
    head: Vec<String>,
    tags: Vec<String>,
    /// Each trigger phrase as " word word " (letters and digits only), for whole-word phrase matching.
    trigger_phrases: Vec<String>,
    /// The words of each trigger phrase.
    trigger_sets: Vec<Vec<String>>,
    trigger_w: Vec<String>,
    use_w: Vec<String>,
    full_haystack: String,
    head_ix: WordIndex,
    tags_ix: WordIndex,
    trigger_w_ix: WordIndex,
    use_w_ix: WordIndex,
    body_ix: WordIndex,
}

static ROW_CACHE: LazyLock<std::sync::Mutex<std::collections::HashMap<u64, std::sync::Arc<RowWords>>>> =
    LazyLock::new(Default::default);

/// " word word " from any text: lower case, every run of other characters one space, padded, so a phrase can
/// be found as whole words ("date" is not in "update", "three.js scene" is in "a three js scene").
fn spaced(t: &str) -> String {
    let mut out = String::from(" ");
    for c in t.chars().flat_map(char::to_lowercase) {
        if c.is_alphanumeric() {
            out.push(c);
        } else if !out.ends_with(' ') {
            out.push(' ');
        }
    }
    if !out.ends_with(' ') {
        out.push(' ');
    }
    out
}

fn row_words(k: &SkillDoc) -> std::sync::Arc<RowWords> {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    (&k.id, &k.title, &k.tags, &k.triggers, &k.use_for, &k.body).hash(&mut h);
    let key = h.finish();
    if let Some(w) = ROW_CACHE.lock().ok().and_then(|c| c.get(&key).cloned()) {
        return w;
    }
    let id_low = k.id.to_ascii_lowercase();
    let trigger_low: Vec<String> = k
        .triggers
        .iter()
        .map(|t| t.trim().to_ascii_lowercase())
        .filter(|t| !t.is_empty())
        .collect();
    let trigger_phrases: Vec<String> = trigger_low.iter().map(|t| spaced(t)).collect();
    let trigger_sets: Vec<Vec<String>> = trigger_low.iter().map(|t| words(t)).collect();
    let tags_joined = k.tags.join(" ");
    let triggers_joined = trigger_low.join(" ");
    let body_slice: String = k.body.chars().take(3500).collect();
    let full_haystack = format!(
        "{} {} {} {} {} {}",
        id_low.replace('-', " "),
        k.title.to_ascii_lowercase(),
        tags_joined.to_ascii_lowercase(),
        triggers_joined,
        k.use_for.to_ascii_lowercase(),
        body_slice.to_ascii_lowercase(),
    );
    let head = words(&format!("{} {}", k.id.replace('-', " "), k.title));
    let tags = words(&tags_joined);
    let trigger_w = words(&triggers_joined);
    let use_w = words(&k.use_for);
    let body = words(&body_slice);
    let w = std::sync::Arc::new(RowWords {
        head_ix: WordIndex::new(&head),
        tags_ix: WordIndex::new(&tags),
        trigger_w_ix: WordIndex::new(&trigger_w),
        use_w_ix: WordIndex::new(&use_w),
        body_ix: WordIndex::new(&body),
        id_low,
        head,
        tags,
        trigger_phrases,
        trigger_sets,
        trigger_w,
        use_w,
        full_haystack,
    });
    if let Ok(mut c) = ROW_CACHE.lock() {
        if c.len() > 4096 {
            c.clear();
        }
        c.insert(key, w.clone());
    }
    w
}

/// Smart multi-signal skill search matching across id, title, tags, triggers, use, and body
/// with exact/prefix/phrase/TF-IDF/synonym/fuzzy ranking and graceful fallback suggestions.
#[must_use]
#[allow(clippy::too_many_lines)]
pub fn smart_search_skills(
    skills: &[SkillDoc],
    query: &str,
    tag_filters: &[String],
    brain: bool,
    limit: usize,
) -> SmartSearchResult {
    let max_items = limit.clamp(1, 20);
    let clean_filters: Vec<String> = tag_filters
        .iter()
        .map(|t| t.trim().to_ascii_lowercase())
        .filter(|t| !t.is_empty())
        .collect();
    let candidates: Vec<&SkillDoc> = skills
        .iter()
        .filter(|s| brain || !s.brain)
        .filter(|s| {
            if clean_filters.is_empty() {
                return true;
            }
            clean_filters.iter().all(|f| {
                s.tags.iter().any(|t| t.to_ascii_lowercase().contains(f))
                    || s.id.contains(f)
                    || s.use_for.to_ascii_lowercase().contains(f)
            })
        })
        .collect();
    let total = candidates.len();
    let q_raw = query.trim().to_ascii_lowercase();
    let q_slug = q_raw
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .split('-')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    let q_terms = words(&q_raw);
    let mut syn_terms = expand_synonyms(&q_terms);
    // "create/write/make a skill" is about authoring one; the verbs alone are not.
    let about_skills = q_raw.contains("skill");
    let making = ["create", "write", "make", "new ", "build", "author", "save"]
        .iter()
        .any(|v| q_raw.contains(v));
    if about_skills && making {
        for w in ["skill", "creator", "authoring"] {
            if !q_terms.iter().any(|t| t == w) && !syn_terms.iter().any(|t| t == w) {
                syn_terms.push(w.to_string());
            }
        }
    }

    if q_raw.is_empty() && clean_filters.is_empty() {
        return SmartSearchResult {
            hits: Vec::new(),
            suggestions: candidates.into_iter().take(max_items).cloned().collect(),
            total,
            query_terms: q_terms.len(),
        };
    }
    if candidates.is_empty() {
        let fallback: Vec<SkillDoc> = skills
            .iter()
            .filter(|s| brain || !s.brain)
            .take(5)
            .cloned()
            .collect();
        return SmartSearchResult {
            hits: Vec::new(),
            suggestions: fallback,
            total: 0,
            query_terms: q_terms.len(),
        };
    }

    if q_raw.is_empty() && !clean_filters.is_empty() {
        let hits = candidates
            .into_iter()
            .take(max_items)
            .map(|k| SmartSkillHit {
                skill: k.clone(),
                score: 10.0,
                matched_on: vec!["tag".to_string()],
                exact: false,
                terms: 0,
            })
            .collect();
        return SmartSearchResult {
            hits,
            suggestions: Vec::new(),
            total,
            query_terms: q_terms.len(),
        };
    }

    let q_spaced = spaced(&q_raw);
    let q_ix = WordIndex::new(&q_terms);
    let bigrams: Vec<String> = q_terms
        .windows(2)
        .map(|w| format!("{} {}", w[0], w[1]))
        .collect();

    let rows: Vec<SearchRow<'_>> = candidates
        .into_iter()
        .map(|k| SearchRow { k, w: row_words(k) })
        .collect();

    let has_fuzzy = |list: &[String], w: &str| list.iter().any(|x| fuzzy_match(x, w));
    let n_rows = f64::from(u32::try_from(rows.len()).unwrap_or(u32::MAX));

    let calc_idf = |term: &str| -> f64 {
        let df = rows
            .iter()
            .filter(|r| {
                r.w.head_ix.has(term)
                    || r.w.tags_ix.has(term)
                    || r.w.trigger_w_ix.has(term)
                    || r.w.use_w_ix.has(term)
                    || r.w.body_ix.has(term)
            })
            .count();
        let df_f = f64::from(u32::try_from(df).unwrap_or(u32::MAX));
        (1.0 + n_rows / (1.0 + df_f)).ln()
    };

    let q_idfs: Vec<f64> = q_terms.iter().map(|w| calc_idf(w)).collect();
    let syn_idfs: Vec<f64> = syn_terms.iter().map(|w| calc_idf(w)).collect();

    let mut scored: Vec<SmartSkillHit> = rows
        .iter()
        .filter_map(|r| {
            let mut score = 0.0_f64;
            let mut reasons = BTreeSet::new();
            let mut exact = false;

            if !q_slug.is_empty() && (r.w.id_low == q_raw || r.w.id_low == q_slug) {
                score += 100.0;
                exact = true;
                reasons.insert("exact-id");
            } else if !q_slug.is_empty() && r.w.id_low.starts_with(&q_slug) {
                score += 36.0;
                reasons.insert("id");
            } else if !q_slug.is_empty() && q_slug.len() >= 3 && r.w.id_low.contains(&q_slug) {
                score += 22.0;
                reasons.insert("id");
            } else if !q_slug.is_empty() && levenshtein_bounded(&r.w.id_low, &q_slug, 2).is_some() {
                score += 18.0;
                reasons.insert("fuzzy");
            }

            if r.w.trigger_phrases
                .iter()
                .any(|tp| tp == &q_spaced || (tp.len() >= 6 && (q_spaced.contains(tp.as_str()) || (q_spaced.len() >= 6 && tp.contains(&q_spaced)))))
            {
                score += 32.0;
                reasons.insert("trigger");
            }

            for bg in &bigrams {
                if r.w.full_haystack.contains(bg.as_str()) {
                    score += 12.0;
                    reasons.insert("phrase");
                }
            }

            // A trigger word counts as a trigger only when the query holds most of its phrase: "python" alone
            // does not make "blender python bpy headless" a match for a Python script.
            let covered = WordIndex::new(
                &r.w.trigger_sets
                    .iter()
                    .filter(|set| {
                        let hit = set.iter().filter(|x| q_ix.has(x)).count();
                        hit > 0 && hit * 2 >= set.len()
                    })
                    .flatten()
                    .cloned()
                    .collect::<Vec<_>>(),
            );
            let mut terms = 0usize;
            for (i, w) in q_terms.iter().enumerate() {
                let idf = q_idfs[i];
                let mut tf = 0.0;
                let mut strong = false;
                if r.w.head_ix.has(w) {
                    tf += 6.0;
                    strong = true;
                    reasons.insert("title");
                }
                if covered.has(w) {
                    tf += 5.5;
                    strong = true;
                    reasons.insert("trigger");
                } else if r.w.trigger_w_ix.has(w) {
                    tf += 1.5;
                    reasons.insert("trigger-word");
                }
                if r.w.tags_ix.has(w) {
                    tf += 4.5;
                    strong = true;
                    reasons.insert("tag");
                }
                if r.w.use_w_ix.has(w) {
                    tf += 3.0;
                    strong = true;
                    reasons.insert("use");
                }
                if strong {
                    terms += 1;
                }
                if r.w.body_ix.has(w) {
                    tf += 0.8;
                    reasons.insert("body");
                }
                if tf == 0.0
                    && (has_fuzzy(&r.w.head, w)
                        || has_fuzzy(&r.w.tags, w)
                        || has_fuzzy(&r.w.trigger_w, w)
                        || has_fuzzy(&r.w.use_w, w))
                {
                    tf += 2.2;
                    reasons.insert("fuzzy");
                }
                score += idf * tf;
            }

            for (i, w) in syn_terms.iter().enumerate() {
                let idf = syn_idfs[i];
                let mut tf = 0.0;
                if r.w.head_ix.has(w) || r.w.tags_ix.has(w) || r.w.trigger_w_ix.has(w) {
                    tf += 2.0;
                    reasons.insert("related");
                } else if r.w.use_w_ix.has(w) {
                    tf += 1.0;
                    reasons.insert("related");
                }
                score += idf * tf;
            }

            (score > 0.0).then(|| SmartSkillHit {
                skill: r.k.clone(),
                score: (score * 100.0).round() / 100.0,
                matched_on: reasons.into_iter().map(str::to_string).collect(),
                exact,
                terms,
            })
        })
        .collect();

    scored.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.skill.id.cmp(&b.skill.id))
    });

    if scored.is_empty() {
        // Graceful fallback suggestions via loose character-overlap / edit distance on id+title
        let mut fallback: Vec<(&SkillDoc, usize)> = rows
            .iter()
            .map(|r| {
                let overlap = q_raw
                    .chars()
                    .filter(|c| c.is_ascii_alphanumeric() && r.w.id_low.contains(*c))
                    .count();
                (r.k, overlap)
            })
            .collect();
        fallback.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.id.cmp(&b.0.id)));
        let suggestions = fallback
            .into_iter()
            .take(max_items.min(5))
            .map(|(k, _)| k.clone())
            .collect();
        return SmartSearchResult {
            hits: Vec::new(),
            suggestions,
            total,
            query_terms: q_terms.len(),
        };
    }

    // Keep hits that are close to the best one; a lone body-word match is noise.
    let floor = (scored[0].score / 3.0).max(2.0);
    // A skill that only mentions a word somewhere in its body is a suggestion, not a hit.
    let (hits, weak): (Vec<SmartSkillHit>, Vec<SmartSkillHit>) =
        scored.into_iter().partition(|h| {
            h.exact || (h.score >= floor && h.matched_on.iter().any(|m| m != "body"))
        });
    let hits: Vec<SmartSkillHit> = hits.into_iter().take(max_items).collect();
    let suggestions = if hits.is_empty() {
        weak.into_iter().take(max_items.min(5)).map(|h| h.skill).collect()
    } else {
        Vec::new()
    };
    SmartSearchResult {
        hits,
        suggestions,
        total,
        query_terms: q_terms.len(),
    }
}

/// Rank skills against search terms in `query` using smart multi-signal ranking.
pub fn search_skills<'a>(
    skills: &'a [SkillDoc],
    query: &str,
    brain: bool,
    limit: usize,
) -> Vec<&'a SkillDoc> {
    let res = smart_search_skills(skills, query, &[], brain, limit);
    let by_id: BTreeMap<&str, &SkillDoc> = skills.iter().map(|s| (s.id.as_str(), s)).collect();
    res.hits
        .into_iter()
        .filter_map(|h| by_id.get(h.skill.id.as_str()).copied())
        .collect()
}

/// Validate and save a custom skill document cleanly into `ext_skills_dir/<id>.md`.
#[allow(clippy::too_many_lines)]
pub fn save_skill(
    builtin_dir: &Path,
    ext_skills_dir: &Path,
    existing_extras: &[SkillDoc],
    spec: &Value,
    replace: bool,
) -> Value {
    let Some(obj) = spec.as_object() else {
        return json!({ "error": "Invalid skill payload." });
    };
    let id = obj
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let title = one_line(obj.get("title").and_then(Value::as_str).unwrap_or(""));
    let use_for = one_line(obj.get("use").and_then(Value::as_str).unwrap_or(""));
    let sources = one_line(obj.get("sources").and_then(Value::as_str).unwrap_or(""));
    let tags = value_string_list(obj.get("tags"));
    let triggers = value_string_list(obj.get("triggers"));
    let body = obj
        .get("body")
        .and_then(Value::as_str)
        .unwrap_or("")
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .trim()
        .to_string();

    if !valid_id(&id) {
        return json!({ "error": "id: lowercase letters, digits and hyphens, at most 40 characters, starting with a letter or digit (e.g. \"release-notes\")." });
    }
    if title.is_empty() || title.chars().count() > 60 {
        return json!({ "error": "title: one line of 1 to 60 characters." });
    }
    if use_for.is_empty() || use_for.chars().count() > 220 {
        return json!({ "error": "use: one sentence of at most 220 characters that says when to use the skill and for what (the lead and the managers choose skills by this line alone)." });
    }
    if sources.chars().count() > 240 {
        return json!({ "error": "sources: at most 240 characters (where it comes from, with the licence)." });
    }
    if body.is_empty() {
        return json!({ "error": "body: the instructions an agent works by, as short imperative lines." });
    }
    let body_chars = body.chars().count();
    if body_chars > 8000 {
        return json!({ "error": format!("body is {body_chars} characters; the limit is 8000 and about 4000 is plenty. Cut what an agent would do without being told: generic advice, repeated rules, examples that change no decision.") });
    }
    let combined = format!("{title} {use_for} {body}");
    if UNFINISHED_RE.is_match(&combined) {
        return json!({ "error": "The skill still has an unfinished placeholder (TODO, TBD, [describe ...]). Write it out or remove it." });
    }
    let secret_check = format!("{combined} {sources}");
    if contains_secret(&secret_check) {
        return json!({ "error": "The skill contains what looks like a key or a private key. Never put secrets in a skill: leave it out." });
    }

    let current = load_skills_with_extras(builtin_dir, Some(ext_skills_dir), existing_extras);
    let now = current.into_iter().find(|s| s.id == id);
    if let Some(ref cur) = now {
        if let Some(ref plug) = cur.plugin {
            return json!({ "error": format!("\"{id}\" is a skill of the plugin {plug} and stays with it. Use another id.") });
        }
        if !replace {
            let kind = if cur.source == "extension" {
                "your own"
            } else {
                "built in"
            };
            let tail = if cur.source == "extension" {
                "."
            } else {
                " (yours then takes its place for every agent; the built-in one comes back when the file is deleted), or use another id."
            };
            return json!({ "error": format!("\"{id}\" exists ({kind}). To change it, read it with get_skill, then call skill_save again with replace: true{tail}") });
        }
    }

    let explicit_cat = spec
        .get("category")
        .or_else(|| spec.get("folder"))
        .and_then(Value::as_str);
    let category = infer_skill_category(&id, &title, &tags, &use_for, explicit_cat, None);

    let file = ext_skills_dir.join(format!("{id}.md"));
    let mut lines = vec![
        "---".to_string(),
        format!("id: {id}"),
        format!("title: {title}"),
        format!("category: {category}"),
        format!("use: {use_for}"),
    ];
    if !tags.is_empty() {
        lines.push(format!("tags: {}", tags.join(", ")));
    }
    if !triggers.is_empty() {
        lines.push(format!("triggers: {}", triggers.join(", ")));
    }
    if !sources.is_empty() {
        lines.push(format!("sources: {sources}"));
    }
    lines.push("---".to_string());
    lines.push(body);
    lines.push(String::new());
    let text = lines.join("\n");
    if let Err(e) = write_atomic(&file, text.as_bytes()) {
        return json!({ "error": format!("The skill could not be saved: {e}") });
    }
    let shadows = now.as_ref().is_some_and(|n| n.source != "extension");
    json!({
        "ok": true,
        "id": id,
        "file": file.to_string_lossy().into_owned(),
        "chars": body_chars,
        "replaced": now.is_some(),
        "shadows": shadows,
    })
}

/// Serialize one preset document to YAML-frontmatter Markdown matching `library.cjs`.
pub fn serialize_preset(p: &PresetDoc) -> String {
    let head = [
        format!("id: {}", p.id),
        format!("title: {}", p.title),
        format!("use: {}", p.use_for),
        format!("phase: {}", p.phase),
        format!("skills: {}", p.skills.join(", ")),
        format!("worker_skills: {}", p.worker_skills.join(", ")),
        format!("level: {}", p.level),
        format!("effort: {}", p.effort),
        format!("minutes: {}", p.minutes),
        format!("delegate: {}", p.delegate),
        format!("architect: {}", p.architect),
        format!("early: {}", p.early),
        format!("reopen: {}", p.reopen),
        format!("tests: {}", p.tests),
        format!("coach: {}", p.coach),
        format!("alone: {}", p.alone),
        format!("beside: {}", p.beside),
    ];
    let mut lines = vec!["---".to_string()];
    lines.extend(head);
    if !p.after.is_empty() {
        lines.push(format!("after: {}", p.after.join(", ")));
    }
    if !p.deep_skills.is_empty() {
        lines.push(format!("deep_skills: {}", p.deep_skills.join(", ")));
    }
    lines.push("---".to_string());
    lines.push(p.body.clone());
    lines.push(String::new());
    lines.join("\n")
}

/// Save a manager preset Markdown file cleanly into `presets_dir/<id>.md`.
pub fn save_preset(presets_dir: &Path, spec: &PresetDoc) -> Result<PathBuf, String> {
    if !valid_id(&spec.id) {
        return Err(
            "id: lowercase letters, digits and hyphens, max 40 chars (e.g. \"api-auditor\")."
                .to_string(),
        );
    }
    let use_clean = one_line(&spec.use_for);
    if use_clean.is_empty() {
        return Err(
            "use: write a short selection instruction so the main AI knows when to choose this manager."
                .to_string(),
        );
    }
    let body_clean = spec
        .body
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .trim()
        .to_string();
    if body_clean.is_empty() {
        return Err("body: manager system prompt / instructions cannot be empty.".to_string());
    }
    let mut record = spec.clone();
    let title_clean = one_line(&spec.title);
    record.title = if title_clean.is_empty() {
        spec.id.clone()
    } else {
        title_clean.chars().take(80).collect()
    };
    record.use_for = use_clean.chars().take(320).collect();
    let phase_l = spec.phase.to_ascii_lowercase();
    record.phase = if PHASES.contains(&phase_l.as_str()) {
        phase_l
    } else {
        "build".to_string()
    };
    record.level = if LEVELS.contains(&spec.level.as_str()) {
        spec.level.clone()
    } else {
        "medium".to_string()
    };
    record.effort = if EFFORTS.contains(&spec.effort.as_str()) {
        spec.effort.clone()
    } else {
        "medium".to_string()
    };
    record.minutes = if spec.minutes > 0 && spec.minutes <= 120 {
        spec.minutes
    } else {
        6
    };
    record.skills = spec
        .skills
        .iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| valid_id(s))
        .collect();
    record.worker_skills = spec
        .worker_skills
        .iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| valid_id(s))
        .collect();
    record.after = spec
        .after
        .iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| valid_id(s))
        .collect();
    record.body = body_clean.chars().take(24_000).collect();

    let file = presets_dir.join(format!("{}.md", record.id));
    write_atomic(&file, serialize_preset(&record).as_bytes())
        .map_err(|e| format!("The preset could not be saved: {e}"))?;
    Ok(file)
}

/// Delete a custom/override preset Markdown file cleanly.
pub fn delete_preset(
    builtin_presets_dir: &Path,
    ext_presets_dir: &Path,
    builtin_skills_dir: &Path,
    ext_skills_dir: Option<&Path>,
    id: &str,
) -> Result<bool, String> {
    let clean = id.trim().to_ascii_lowercase();
    if !valid_id(&clean) {
        return Err("Invalid manager id.".to_string());
    }
    let file = ext_presets_dir.join(format!("{clean}.md"));
    if let Err(e) = fs::remove_file(&file)
        && e.kind() != std::io::ErrorKind::NotFound
    {
        return Err(e.to_string());
    }
    let skills = load_skills(builtin_skills_dir, ext_skills_dir);
    let presets = load_presets(builtin_presets_dir, Some(ext_presets_dir), &skills, &[]);
    Ok(presets.iter().any(|p| p.id == clean))
}

pub fn known_ids(skills: &[SkillDoc], ids: &[String]) -> Vec<String> {
    let valid: BTreeSet<&str> = skills.iter().map(|s| s.id.as_str()).collect();
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for raw in ids {
        let id = raw.trim().to_ascii_lowercase();
        if valid.contains(id.as_str()) && seen.insert(id.clone()) {
            out.push(id);
        }
    }
    out
}

pub fn unknown_ids(skills: &[SkillDoc], ids: &[String]) -> Vec<String> {
    let valid: BTreeSet<&str> = skills.iter().map(|s| s.id.as_str()).collect();
    ids.iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|id| !id.is_empty() && !valid.contains(id.as_str()))
        .collect()
}

pub fn skill_text(skills: &[SkillDoc], ids: &[String]) -> String {
    let by_id: BTreeMap<&str, &SkillDoc> = skills.iter().map(|s| (s.id.as_str(), s)).collect();
    known_ids(skills, ids)
        .into_iter()
        .filter_map(|id| by_id.get(id.as_str()))
        .map(|k| format!("## Skill: {} ({})\n{}", k.title, k.id, k.body))
        .collect::<Vec<_>>()
        .join("\n\n")
}

fn mark_tag(source: &str, plugin: Option<&str>) -> String {
    if let Some(p) = plugin {
        format!(" [plugin: {p}]")
    } else if source == "extension" {
        " [extension]".to_string()
    } else {
        String::new()
    }
}

pub fn preset_list_text(presets: &[PresetDoc]) -> String {
    presets
        .iter()
        .map(|p| {
            let m = mark_tag(&p.source, p.plugin.as_deref());
            format!("- {} — {}{}: {}", p.id, p.title, m, p.use_for)
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn compact_skill_list_text(skills: &[SkillDoc], query: &str, brain: bool) -> String {
    let all: Vec<&SkillDoc> = skills.iter().filter(|k| !k.brain || brain).collect();
    if all.is_empty() {
        return String::new();
    }
    let all_owned: Vec<SkillDoc> = all.iter().map(|&k| k.clone()).collect();
    let matched: Vec<String> = if query.trim().is_empty() {
        Vec::new()
    } else {
        search_skills(&all_owned, query, brain, 7)
            .into_iter()
            .map(|k| k.id.clone())
            .collect()
    };
    let mut seen = BTreeSet::new();
    let mut featured: Vec<&SkillDoc> = Vec::new();
    for k in all.iter().copied() {
        if (k.source == "extension" || k.plugin.is_some()) && seen.insert(k.id.as_str()) {
            featured.push(k);
        }
    }
    for mid in &matched {
        if let Some(k) = all.iter().copied().find(|s| s.id == *mid)
            && seen.insert(k.id.as_str())
        {
            featured.push(k);
        }
    }
    for core_id in ["test-and-verify", "visual-qa", "clean-code"] {
        if let Some(k) = all.iter().copied().find(|s| s.id == core_id)
            && seen.insert(k.id.as_str())
        {
            featured.push(k);
        }
    }
    let rest = all
        .iter()
        .filter(|k| !seen.contains(k.id.as_str()))
        .count();
    let mut lines: Vec<String> = featured
        .into_iter()
        .map(|k| {
            let m = mark_tag(&k.source, k.plugin.as_deref());
            let label = if k.use_for.is_empty() {
                &k.title
            } else {
                &k.use_for
            };
            format!("- {}{m}: {label}", k.id)
        })
        .collect();
    // A count, not every id: the ids cost every request hundreds of tokens, and a search by task finds
    // the right ones (the skills that match a request are named with that request).
    if rest > 0 {
        lines.push(format!(
            "More (get_skill {{query|id}}): {rest} other skills; get_skill {{ query }} finds them by task."
        ));
    }
    lines.join("\n")
}

/// Load a studio-specific skill directory + shared base fallbacks + user extension/plugin skills.
#[must_use]
pub fn load_studio_skills(
    studio_dir: Option<&Path>,
    fallback_ids: &[String],
    builtin_skills_dir: &Path,
    ext_skills_dir: Option<&Path>,
    extra_skills: &[Value],
) -> Vec<SkillDoc> {
    let mut lib = load_skills(builtin_skills_dir, ext_skills_dir);
    for v in extra_skills {
        if let Ok(sd) = serde_json::from_value::<SkillDoc>(v.clone()) {
            lib.push(sd);
        }
    }
    let mut by_id: BTreeMap<String, SkillDoc> = BTreeMap::new();
    for fid in fallback_ids {
        let low = fid.trim().to_ascii_lowercase();
        if let Some(mut s) = lib.iter().find(|k| k.id == low).cloned() {
            s.source = "shared".to_string();
            by_id.insert(s.id.clone(), s);
        }
    }
    if let Some(dir) = studio_dir
        && let Ok(rd) = fs::read_dir(dir)
    {
        let mut names: Vec<String> = rd
            .flatten()
            .filter_map(|e| {
                let n = e.file_name().to_string_lossy().into_owned();
                Path::new(&n)
                    .extension()
                    .is_some_and(|x| x.eq_ignore_ascii_case("md"))
                    .then_some(n)
            })
            .collect();
        names.sort();
        for name in names {
            let p = dir.join(&name);
            let Ok(raw) = fs::read_to_string(&p) else {
                continue;
            };
            let Some((head, body)) = parse_frontmatter(&raw) else {
                continue;
            };
            let stem = name.get(..name.len().saturating_sub(3)).unwrap_or(&name);
            let id = head
                .get("id")
                .map_or(stem, String::as_str)
                .trim()
                .to_ascii_lowercase();
            let b_trim = body.trim();
            if id.is_empty() || b_trim.is_empty() {
                continue;
            }
            let title = head
                .get("title")
                .filter(|s| !s.is_empty())
                .cloned()
                .unwrap_or_else(|| id.clone());
            by_id.insert(
                id.clone(),
                SkillDoc {
                    id,
                    source: "studio".to_string(),
                    title,
                    use_for: head.get("use").cloned().unwrap_or_default(),
                    sources: head.get("sources").cloned().unwrap_or_default(),
                    brain: false,
                    plugin: None,
                    body: b_trim.chars().take(12_000).collect(),
                    tags: parse_list_field(head.get("tags")),
                    triggers: parse_list_field(head.get("triggers")),
                    is_folder: false,
                    files: Vec::new(),
                    license: head.get("license").filter(|s| !s.is_empty()).cloned(),
                    compatibility: head.get("compatibility").filter(|s| !s.is_empty()).cloned(),
                    allowed_tools: head
                        .get("allowed-tools")
                        .or_else(|| head.get("allowed_tools"))
                        .map(|s| s.split_whitespace().map(str::to_string).collect())
                        .unwrap_or_default(),
                    rules: parse_list_field(head.get("rules").or_else(|| head.get("constraints"))),
                    category: clean_category(
                        head.get("category")
                            .or_else(|| head.get("folder"))
                            .map(String::as_str),
                    ),
                },
            );
        }
    }
    for k in lib {
        if k.source == "extension" || k.plugin.is_some() {
            by_id.insert(k.id.clone(), k);
        }
    }
    by_id.into_values().collect()
}

/// Score and filter studio skills matching `app/studios/shared.cjs` `searchSkills`.
#[must_use]
pub fn search_studio_skills(skills: &[Value], query: &str, limit: usize) -> Vec<Value> {
    let cap = if limit == 0 { 10 } else { limit };
    let cleaned: String = query
        .to_ascii_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c.is_whitespace() || c == '-' {
                c
            } else {
                ' '
            }
        })
        .collect();
    let terms: Vec<&str> = cleaned
        .split_whitespace()
        .filter(|t| t.len() >= 2)
        .collect();
    if terms.is_empty() {
        return skills.iter().take(cap).cloned().collect();
    }
    let mut scored: Vec<(usize, u32)> = skills
        .iter()
        .enumerate()
        .filter_map(|(idx, k)| {
            let id = k.get("id").and_then(Value::as_str).unwrap_or("");
            let title = k.get("title").and_then(Value::as_str).unwrap_or("");
            let use_for = k.get("use").and_then(Value::as_str).unwrap_or("");
            let body: String = k
                .get("body")
                .and_then(Value::as_str)
                .unwrap_or("")
                .chars()
                .take(500)
                .collect();
            let title_use = format!("{title} {use_for}").to_ascii_lowercase();
            let hay = format!("{id} {title} {use_for} {body}").to_ascii_lowercase();
            let mut score = 0u32;
            for t in &terms {
                if id.contains(t) {
                    score += 4;
                } else if title_use.contains(t) {
                    score += 2;
                } else if hay.contains(t) {
                    score += 1;
                }
            }
            (score > 0).then_some((idx, score))
        })
        .collect();
    scored.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    scored
        .into_iter()
        .take(cap)
        .map(|(idx, _)| skills[idx].clone())
        .collect()
}

fn sanitize_rel_path(raw: &str) -> Result<String, String> {
    let norm = raw.trim().replace('\\', "/");
    let clean = norm.trim_start_matches("./").trim_start_matches('/');
    if clean.is_empty() {
        return Ok("SKILL.md".to_string());
    }
    if clean.len() > 180 || clean.contains('\0') {
        return Err("Invalid file path inside skill folder.".to_string());
    }
    let parts: Vec<&str> = clean.split('/').collect();
    if parts.iter().any(|p| p.is_empty() || *p == "." || *p == "..") {
        return Err("Relative path must not contain '..' or empty segments.".to_string());
    }
    if parts[0].contains(':') {
        return Err("Absolute paths are not allowed inside a skill folder.".to_string());
    }
    Ok(parts.join("/"))
}

fn file_kind_label(rel: &str) -> &'static str {
    if rel.eq_ignore_ascii_case("SKILL.md") {
        "entry"
    } else if rel.starts_with("scripts/") {
        "script"
    } else if rel.starts_with("references/") {
        "reference"
    } else if rel.starts_with("assets/") {
        "asset"
    } else {
        "file"
    }
}

fn resolve_skill_read_path(
    builtin_dir: &Path,
    ext_dir: Option<&Path>,
    id: &str,
    rel: &str,
) -> Option<(PathBuf, &'static str, bool)> {
    let is_entry = rel.eq_ignore_ascii_case("SKILL.md") || rel.eq_ignore_ascii_case(&format!("{id}.md"));
    if let Some(ext) = ext_dir {
        let folder_path = ext.join(id).join(rel);
        if folder_path.is_file() {
            return Some((folder_path, "extension", true));
        }
        if is_entry {
            if let Some(entry) = find_skill_entry_md(&ext.join(id)) {
                return Some((entry, "extension", true));
            }
            let flat = ext.join(format!("{id}.md"));
            if flat.is_file() {
                return Some((flat, "extension", false));
            }
        }
    }
    let b_folder = builtin_dir.join(id).join(rel);
    if b_folder.is_file() {
        return Some((b_folder, "harness", true));
    }
    if is_entry {
        if let Some(entry) = find_skill_entry_md(&builtin_dir.join(id)) {
            return Some((entry, "harness", true));
        }
        let b_flat = builtin_dir.join(format!("{id}.md"));
        if b_flat.is_file() {
            return Some((b_flat, "harness", false));
        }
    }
    None
}

/// Return a structured folder-tree representation of all Zenith skills on disk.
#[must_use]
pub fn skill_tree(
    builtin_dir: &Path,
    ext_dir: Option<&Path>,
    extras: &[SkillDoc],
) -> Value {
    let mut docs = load_skills_with_extras(builtin_dir, ext_dir, extras);
    docs.sort_by(|a, b| {
        let a_ext = a.source == "extension" && a.plugin.is_none();
        let b_ext = b.source == "extension" && b.plugin.is_none();
        b_ext.cmp(&a_ext).then_with(|| a.id.cmp(&b.id))
    });
    let mut items = Vec::with_capacity(docs.len());
    let mut folder_counts: BTreeMap<String, usize> = BTreeMap::new();
    for d in docs {
        let effective_category = infer_skill_category(
            &d.id,
            &d.title,
            &d.tags,
            &d.use_for,
            d.category.as_deref(),
            d.plugin.as_deref(),
        );
        *folder_counts.entry(effective_category.clone()).or_insert(0) += 1;
        let base_dir = if d.source == "extension" {
            ext_dir.map(|e| e.join(&d.id))
        } else {
            Some(builtin_dir.join(&d.id))
        };
        let file_entries: Vec<Value> = if d.is_folder {
            d.files
                .iter()
                .map(|rel| {
                    let size = base_dir
                        .as_ref()
                        .and_then(|dir| fs::metadata(dir.join(rel)).ok())
                        .map_or(0, |m| m.len());
                    json!({
                        "path": rel,
                        "kind": file_kind_label(rel),
                        "size": size,
                    })
                })
                .collect()
        } else {
            vec![json!({
                "path": "SKILL.md",
                "kind": "entry",
                "size": d.body.len(),
            })]
        };
        items.push(json!({
            "id": d.id,
            "title": d.title,
            "use": d.use_for,
            "source": d.source,
            "plugin": d.plugin,
            "category": effective_category,
            "explicitCategory": d.category,
            "isFolder": d.is_folder,
            "tags": d.tags,
            "triggers": d.triggers,
            "sources": d.sources,
            "chars": d.body.chars().count(),
            "lines": d.body.lines().count(),
            "files": file_entries,
        }));
    }
    let folders: Vec<Value> = folder_counts
        .into_iter()
        .map(|(name, count)| json!({ "folder": name, "count": count }))
        .collect();
    json!({
        "ok": true,
        "extDir": ext_dir.map(|p| p.to_string_lossy().into_owned()),
        "builtinDir": builtin_dir.to_string_lossy().into_owned(),
        "folders": folders,
        "skills": items,
    })
}

/// Read `SKILL.md` or any companion file inside a skill folder.
#[must_use]
pub fn read_skill_file(
    builtin_dir: &Path,
    ext_dir: Option<&Path>,
    id_raw: &str,
    rel_raw: &str,
) -> Value {
    let id = id_raw.trim().to_ascii_lowercase();
    if !valid_id(&id) {
        return json!({ "error": "Invalid skill id." });
    }
    let rel = match sanitize_rel_path(rel_raw) {
        Ok(r) => r,
        Err(e) => return json!({ "error": e }),
    };
    let Some((abs, source, is_folder)) = resolve_skill_read_path(builtin_dir, ext_dir, &id, &rel)
    else {
        return json!({ "error": format!("File \"{rel}\" not found in skill \"{id}\".") });
    };
    match fs::read_to_string(&abs) {
        Ok(content) => {
            let norm_rel = if !is_folder && rel.eq_ignore_ascii_case(&format!("{id}.md")) {
                "SKILL.md".to_string()
            } else {
                rel
            };
            json!({
                "ok": true,
                "id": id,
                "path": norm_rel,
                "file": abs.to_string_lossy().into_owned(),
                "source": source,
                "isFolder": is_folder,
                "chars": content.chars().count(),
                "lines": content.lines().count(),
                "content": content,
            })
        }
        Err(e) => json!({ "error": format!("Could not read \"{rel}\": {e}") }),
    }
}

/// Write `SKILL.md` or a companion file into `ext_dir/<id>/<rel_path>`.
/// If editing a flat skill or adding a companion file, automatically promotes it to folder layout.
#[must_use]
pub fn write_skill_file(
    builtin_dir: &Path,
    ext_dir: &Path,
    id_raw: &str,
    rel_raw: &str,
    content_raw: &str,
) -> Value {
    let id = id_raw.trim().to_ascii_lowercase();
    if !valid_id(&id) {
        return json!({ "error": "id must be lowercase kebab-case (1-40 chars, starting with letter or digit)." });
    }
    let rel = match sanitize_rel_path(rel_raw) {
        Ok(r) => r,
        Err(e) => return json!({ "error": e }),
    };
    let content = content_raw.replace("\r\n", "\n").replace('\r', "\n");
    if contains_secret(&content) {
        return json!({ "error": "Refused to write: content appears to contain a secret or private key." });
    }
    let folder = ext_dir.join(&id);
    let mut promoted = false;
    // If writing a companion file and SKILL.md does not exist in ext folder yet, copy existing entry into folder/SKILL.md.
    if !rel.eq_ignore_ascii_case("SKILL.md")
        && !folder.join("SKILL.md").is_file()
        && let Some((existing, _, _)) = resolve_skill_read_path(builtin_dir, Some(ext_dir), &id, "SKILL.md")
        && let Ok(raw) = fs::read_to_string(&existing)
    {
        let _ = write_atomic(&folder.join("SKILL.md"), raw.as_bytes());
        promoted = true;
    }
    // Remove stale flat extension file when promoting to folder layout so there is no ambiguity.
    let stale_flat = ext_dir.join(format!("{id}.md"));
    if stale_flat.is_file() && rel.eq_ignore_ascii_case("SKILL.md") {
        let _ = fs::remove_file(&stale_flat);
        promoted = true;
    }
    let target = folder.join(&rel);
    if let Err(e) = write_atomic(&target, content.as_bytes()) {
        return json!({ "error": format!("Could not write \"{rel}\": {e}") });
    }
    json!({
        "ok": true,
        "id": id,
        "path": rel,
        "file": target.to_string_lossy().into_owned(),
        "chars": content.chars().count(),
        "lines": content.lines().count(),
        "promoted": promoted,
    })
}

/// Apply an exact find-and-replace patch to a skill file (`SKILL.md` or companion file).
#[must_use]
pub fn patch_skill_file(
    builtin_dir: &Path,
    ext_dir: &Path,
    id_raw: &str,
    rel_raw: &str,
    old_str: &str,
    new_str: &str,
    replace_all: bool,
) -> Value {
    if old_str.is_empty() {
        return json!({ "error": "old_str cannot be empty." });
    }
    let read_res = read_skill_file(builtin_dir, Some(ext_dir), id_raw, rel_raw);
    if read_res.get("error").is_some() {
        return read_res;
    }
    let current = read_res
        .get("content")
        .and_then(Value::as_str)
        .unwrap_or("")
        .replace("\r\n", "\n");
    let needle = old_str.replace("\r\n", "\n");
    let repl = new_str.replace("\r\n", "\n");
    let count = current.matches(&needle).count();
    if count == 0 {
        return json!({ "error": "old_str was not found in the target skill file. Read the file first to match exact text." });
    }
    if count > 1 && !replace_all {
        return json!({ "error": format!("old_str matched {count} places. Provide more surrounding context or pass replace_all: true.") });
    }
    let updated = if replace_all {
        current.replace(&needle, &repl)
    } else {
        current.replacen(&needle, &repl, 1)
    };
    let mut w = write_skill_file(builtin_dir, ext_dir, id_raw, rel_raw, &updated);
    if let Some(obj) = w.as_object_mut() {
        obj.insert("replacements".to_string(), json!(if replace_all { count } else { 1 }));
    }
    w
}

/// Rename a custom skill folder (updating `id:` in `SKILL.md`) or rename a companion file inside it.
#[must_use]
pub fn rename_skill_entry(
    ext_dir: &Path,
    old_id_raw: &str,
    new_id_raw: Option<&str>,
    old_rel_raw: Option<&str>,
    new_rel_raw: Option<&str>,
) -> Value {
    let old_id = old_id_raw.trim().to_ascii_lowercase();
    if !valid_id(&old_id) {
        return json!({ "error": "Invalid source skill id." });
    }
    // Companion file rename inside the same skill folder
    if let (Some(o_rel), Some(n_rel)) = (old_rel_raw, new_rel_raw) {
        let o = match sanitize_rel_path(o_rel) {
            Ok(v) => v,
            Err(e) => return json!({ "error": e }),
        };
        let n = match sanitize_rel_path(n_rel) {
            Ok(v) => v,
            Err(e) => return json!({ "error": e }),
        };
        let src = ext_dir.join(&old_id).join(&o);
        let dst = ext_dir.join(&old_id).join(&n);
        if !src.is_file() {
            return json!({ "error": format!("Custom file \"{o}\" does not exist in \"{old_id}\".") });
        }
        if let Some(parent) = dst.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Err(e) = fs::rename(&src, &dst) {
            return json!({ "error": format!("Rename failed: {e}") });
        }
        return json!({ "ok": true, "id": old_id, "oldPath": o, "newPath": n });
    }

    // Skill folder / flat file rename
    let new_id = new_id_raw.unwrap_or("").trim().to_ascii_lowercase();
    if !valid_id(&new_id) {
        return json!({ "error": "new_id must be lowercase kebab-case (1-40 chars)." });
    }
    if old_id == new_id {
        return json!({ "ok": true, "oldId": old_id, "newId": new_id });
    }
    let src_folder = ext_dir.join(&old_id);
    let dst_folder = ext_dir.join(&new_id);
    let src_flat = ext_dir.join(format!("{old_id}.md"));
    if dst_folder.exists() || ext_dir.join(format!("{new_id}.md")).exists() {
        return json!({ "error": format!("A custom skill named \"{new_id}\" already exists.") });
    }
    if src_folder.is_dir() {
        if let Err(e) = fs::rename(&src_folder, &dst_folder) {
            return json!({ "error": format!("Could not rename skill folder: {e}") });
        }
        if let Some(entry) = find_skill_entry_md(&dst_folder)
            && let Ok(raw) = fs::read_to_string(&entry)
        {
            let updated = raw.replacen(&format!("id: {old_id}"), &format!("id: {new_id}"), 1);
            let _ = write_atomic(&entry, updated.as_bytes());
        }
        return json!({ "ok": true, "oldId": old_id, "newId": new_id, "isFolder": true });
    }
    if src_flat.is_file() {
        let Ok(raw) = fs::read_to_string(&src_flat) else {
            return json!({ "error": "Could not read source skill file." });
        };
        let updated = raw.replacen(&format!("id: {old_id}"), &format!("id: {new_id}"), 1);
        if let Err(e) = write_atomic(&dst_folder.join("SKILL.md"), updated.as_bytes()) {
            return json!({ "error": format!("Could not write renamed skill: {e}") });
        }
        let _ = fs::remove_file(&src_flat);
        return json!({ "ok": true, "oldId": old_id, "newId": new_id, "isFolder": true });
    }
    json!({ "error": format!("Custom skill \"{old_id}\" not found (built-in skills cannot be renamed in place; clone or edit to create a custom skill).") })
}

/// Delete a custom skill folder/file or a single companion file inside a custom skill.
#[must_use]
pub fn delete_skill_entry(
    builtin_dir: &Path,
    ext_dir: &Path,
    id_raw: &str,
    rel_raw: Option<&str>,
) -> Value {
    let id = id_raw.trim().to_ascii_lowercase();
    if !valid_id(&id) {
        return json!({ "error": "Invalid skill id." });
    }
    if let Some(r) = rel_raw.map(str::trim).filter(|s| !s.is_empty()) {
        let rel = match sanitize_rel_path(r) {
            Ok(v) => v,
            Err(e) => return json!({ "error": e }),
        };
        if !rel.eq_ignore_ascii_case("SKILL.md") {
            let target = ext_dir.join(&id).join(&rel);
            if !target.is_file() {
                return json!({ "error": format!("Custom file \"{rel}\" not found in \"{id}\".") });
            }
            if let Err(e) = fs::remove_file(&target) {
                return json!({ "error": format!("Could not delete \"{rel}\": {e}") });
            }
            return json!({ "ok": true, "id": id, "path": rel, "deletedFile": true });
        }
    }
    let folder = ext_dir.join(&id);
    let flat = ext_dir.join(format!("{id}.md"));
    let mut removed = false;
    if folder.is_dir() {
        if let Err(e) = fs::remove_dir_all(&folder) {
            return json!({ "error": format!("Could not delete skill folder \"{id}\": {e}") });
        }
        removed = true;
    }
    if flat.is_file() {
        if let Err(e) = fs::remove_file(&flat) {
            return json!({ "error": format!("Could not delete skill file \"{id}.md\": {e}") });
        }
        removed = true;
    }
    if !removed {
        return json!({ "error": format!("No custom skill \"{id}\" to delete (built-in skills are protected).") });
    }
    let reverted = builtin_dir.join(format!("{id}.md")).is_file()
        || find_skill_entry_md(&builtin_dir.join(&id)).is_some();
    json!({ "ok": true, "id": id, "reverted": reverted })
}

/// Validate a Zenith skill against synthesized best-practice rules (frontmatter, triggers, progressive disclosure, links, hygiene).
#[must_use]
pub fn validate_skill(builtin_dir: &Path, ext_dir: Option<&Path>, id_raw: &str) -> Value {
    let id = id_raw.trim().to_ascii_lowercase();
    if !valid_id(&id) {
        return json!({ "ok": false, "score": 0, "errors": ["Invalid skill id: use lowercase kebab-case (1-40 chars)."], "warnings": [], "tips": [] });
    }
    let read_res = read_skill_file(builtin_dir, ext_dir, &id, "SKILL.md");
    if let Some(err) = read_res.get("error").and_then(Value::as_str) {
        return json!({ "ok": false, "score": 0, "errors": [err], "warnings": [], "tips": [] });
    }
    let raw = read_res.get("content").and_then(Value::as_str).unwrap_or("");
    let is_folder = read_res.get("isFolder").and_then(Value::as_bool).unwrap_or(false);
    let source = read_res.get("source").and_then(Value::as_str).unwrap_or("harness");

    let mut errors: Vec<String> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    let mut tips: Vec<String> = Vec::new();

    if id.contains("--") {
        errors.push("Skill id contains consecutive hyphens ('--').".to_string());
    }

    let Some((head, body)) = parse_frontmatter(raw) else {
        errors.push("Missing or malformed YAML frontmatter (`--- ... ---`).".to_string());
        return json!({ "ok": false, "score": 15, "id": id, "errors": errors, "warnings": warnings, "tips": tips });
    };

    let fm_id = head.get("id").or_else(|| head.get("name")).cloned().unwrap_or_default();
    if fm_id.is_empty() {
        errors.push("Frontmatter is missing `id:`.".to_string());
    } else if fm_id.to_ascii_lowercase() != id {
        errors.push(format!("Frontmatter id `{fm_id}` does not match folder/file id `{id}`."));
    }

    let title = head.get("title").cloned().unwrap_or_default();
    if title.is_empty() {
        warnings.push("Missing `title:` in frontmatter.".to_string());
    } else if title.chars().count() > 60 {
        errors.push("`title` exceeds 60 characters.".to_string());
    }

    let use_for = head.get("use").or_else(|| head.get("description")).cloned().unwrap_or_default();
    if use_for.is_empty() {
        errors.push("Missing `use:` trigger description in frontmatter.".to_string());
    } else {
        if use_for.chars().count() > 220 {
            warnings.push(format!("`use` is {} chars (Zenith target <= 220 chars for crisp routing).", use_for.chars().count()));
        }
        if use_for.chars().count() < 25 {
            warnings.push("`use` is very short; add concrete trigger contexts so `get_skill` matches reliably.".to_string());
        }
        if !use_for.to_ascii_lowercase().contains("use when") {
            warnings.push("Open `use:` with \"Use when...\" so agents route on trigger conditions rather than summaries.".to_string());
        }
        if use_for.contains('<') || use_for.contains('>') {
            errors.push("Frontmatter `use:` must not contain XML angle brackets (`<` / `>`).".to_string());
        }
    }

    let tags = parse_list_field(head.get("tags"));
    let triggers = parse_list_field(head.get("triggers"));
    if tags.is_empty() {
        warnings.push("Add 3-8 `tags:` in frontmatter to boost smart-search recall.".to_string());
    } else if tags.len() > 10 {
        tips.push("Keep `tags:` focused (4-8 terms) to avoid false-positive matches.".to_string());
    }
    if triggers.is_empty() {
        warnings.push("Add 3-6 realistic `triggers:` phrases that users naturally say.".to_string());
    }

    let body_chars = body.chars().count();
    let body_lines = body.lines().count();
    if body.is_empty() {
        errors.push("Skill body is empty.".to_string());
    }
    if body_chars > 8000 {
        errors.push(format!("Body is {body_chars} chars (hard limit 8,000). Move deep docs into `references/` files."));
    } else if body_chars > 4000 || body_lines > 300 {
        warnings.push(format!("Body is {body_lines} lines / {body_chars} chars. Consider progressive disclosure: offload detailed reference tables to `references/*.md`."));
    }

    if UNFINISHED_RE.is_match(raw) {
        errors.push("Skill contains unfinished placeholders (TODO, TBD, FIXME, or `[describe...]`).".to_string());
    }
    if contains_secret(raw) {
        errors.push("Skill appears to contain a secret or private key.".to_string());
    }

    // Folder structure & link integrity checks
    let mut folder_files: Vec<String> = Vec::new();
    let folder_root = if source == "extension" {
        ext_dir.map(|d| d.join(&id))
    } else {
        Some(builtin_dir.join(&id))
    };
    if is_folder
        && let Some(ref root) = folder_root
        && root.is_dir()
    {
        collect_skill_folder_files(root, root, &mut folder_files);
        for f in &folder_files {
            let lower = f.to_ascii_lowercase();
            if lower == "readme.md" || lower == "changelog.md" {
                warnings.push(format!("Remove `{f}` from the skill folder — skills are for agents, not human repo docs."));
            }
            if f.matches('/').count() > 1 {
                warnings.push(format!("`{f}` is nested deeper than 1 level; keep `references/`, `scripts/`, and `assets/` flat."));
            }
        }
        // Check that backticked references/... scripts/... assets/... paths exist
        let link_re = Regex::new(r"`((?:references|scripts|assets)/[A-Za-z0-9._/-]+)`").ok();
        if let Some(re) = link_re {
            let file_set: BTreeSet<&str> = folder_files.iter().map(String::as_str).collect();
            for cap in re.captures_iter(&body) {
                if let Some(m) = cap.get(1) {
                    let target = m.as_str();
                    if !file_set.contains(target) {
                        warnings.push(format!("`SKILL.md` references `{target}` which does not exist in the skill folder."));
                    }
                }
            }
        }
    }

    if !body.contains("## ") && !body.contains("- ") {
        tips.push("Use concise headings and imperative bullet/numbered steps instead of dense prose.".to_string());
    }
    if !use_for.to_ascii_lowercase().contains("not ") && !body.to_ascii_lowercase().contains("avoid") {
        tips.push("Consider adding a brief boundary / negative trigger ('Do not use for...' or 'What to Avoid') to prevent over-triggering.".to_string());
    }

    let penalty = errors.len() * 25 + warnings.len() * 8 + tips.len() * 2;
    let score = 100 - i32::try_from(penalty).unwrap_or(i32::MAX).min(100);

    let judge = crate::governance::judge_skill_quality(
        &use_for,
        &body,
        tags.len(),
        triggers.len(),
        is_folder,
        folder_files.len().max(1),
    );

    json!({
        "ok": errors.is_empty(),
        "id": id,
        "score": score,
        "judge": judge,
        "errors": errors,
        "warnings": warnings,
        "tips": tips,
        "stats": {
            "lines": body_lines,
            "chars": body_chars,
            "tags": tags.len(),
            "triggers": triggers.len(),
            "isFolder": is_folder,
            "files": folder_files.len().max(1),
        }
    })
}

#[cfg(test)]
mod smart_search_tests {
    use super::*;

    fn sample_skills() -> Vec<SkillDoc> {
        vec![
            SkillDoc {
                id: "systematic-debugging".into(),
                source: "harness".into(),
                title: "Systematic Debugging".into(),
                use_for: "Use when encountering any bug, failing test, build error, or crash.".into(),
                sources: String::new(),
                brain: false,
                body: "NO FIXES WITHOUT ROOT CAUSE INVESTIGATION FIRST. Instrument boundaries and trace backward.".into(),
                plugin: None,
                tags: vec!["debugging".into(), "root-cause".into(), "errors".into()],
                triggers: vec!["fix bug".into(), "test failing".into(), "root cause".into()],
                is_folder: false,
                files: vec!["systematic-debugging.md".into()],
                license: None,
                compatibility: None,
                allowed_tools: Vec::new(),
                rules: Vec::new(),
                category: None,
            },
            SkillDoc {
                id: "usage-cost-tracking".into(),
                source: "harness".into(),
                title: "LLM Usage & Cost Tracking".into(),
                use_for: "Use when implementing token accounting, pricing tables, or billing windows.".into(),
                sources: String::new(),
                brain: false,
                body: "Separate Request vs Aggregate granularity and add reasoning tokens into output.".into(),
                plugin: None,
                tags: vec!["usage".into(), "cost".into(), "tokens".into(), "pricing".into()],
                triggers: vec!["token usage".into(), "cost tracking".into(), "ccusage".into()],
                is_folder: false,
                files: vec!["usage-cost-tracking.md".into()],
                license: None,
                compatibility: None,
                allowed_tools: Vec::new(),
                rules: Vec::new(),
                category: None,
            },
            SkillDoc {
                id: "stageshow-product-demos".into(),
                source: "harness".into(),
                title: "Stageshow Faux Product UI & Demos".into(),
                use_for: "Use when building faux product UI illustrations or cursor walkthrough animations.".into(),
                sources: String::new(),
                brain: false,
                body: "Budget 3-7 real strings, use Bar filler, crop with intent, set poster frame first.".into(),
                plugin: None,
                tags: vec!["ui".into(), "product-demo".into(), "stageshow".into()],
                triggers: vec!["faux ui".into(), "product demo".into(), "animated cursor".into()],
                is_folder: true,
                files: vec!["SKILL.md".into(), "references/patterns.md".into()],
                license: None,
                compatibility: None,
                allowed_tools: Vec::new(),
                rules: Vec::new(),
                category: None,
            },
        ]
    }

    #[test]
    fn infer_category_ignores_custom_bucket_and_supports_new_folders() {
        assert_eq!(clean_category(Some("Custom")), None);
        assert_eq!(clean_category(Some("custom skills")), None);
        assert_eq!(
            clean_category(Some("Finance & Trading / Options")),
            Some("Finance & Trading / Options".to_string())
        );
        assert_eq!(
            infer_skill_category(
                "my-rust-linter",
                "Rust Linter",
                &["rust".into(), "cli".into()],
                "Use when linting Rust code.",
                Some("Custom"),
                None
            ),
            "Engineering / Architecture & Code"
        );
        assert_eq!(
            infer_skill_category(
                "options-greeks",
                "Options Greeks",
                &["options".into()],
                "Use when pricing options.",
                Some("Finance & Trading / Derivatives"),
                None
            ),
            "Finance & Trading / Derivatives"
        );
    }

    #[test]
    fn smart_search_ranks_exact_id_and_triggers_and_fuzzy_typos() {
        let skills = sample_skills();

        // Exact ID match
        let exact = smart_search_skills(&skills, "systematic-debugging", &[], false, 5);
        assert_eq!(exact.hits[0].skill.id, "systematic-debugging");
        assert!(exact.hits[0].exact);
        assert!(exact.hits[0].matched_on.iter().any(|m| m == "exact-id"));

        // Trigger phrase match
        let trig = smart_search_skills(&skills, "build an animated cursor product demo", &[], false, 5);
        assert_eq!(trig.hits[0].skill.id, "stageshow-product-demos");
        assert!(trig.hits[0].matched_on.iter().any(|m| m == "trigger"));

        // Typo tolerance ("stgeshow")
        let fuzzy = smart_search_skills(&skills, "stgeshow", &[], false, 5);
        assert_eq!(fuzzy.hits[0].skill.id, "stageshow-product-demos");

        // Synonym expansion ("billing spend")
        let syn = smart_search_skills(&skills, "billing spend", &[], false, 5);
        assert_eq!(syn.hits[0].skill.id, "usage-cost-tracking");

        // Tag filter
        let tagged = smart_search_skills(&skills, "", &["pricing".into()], false, 5);
        assert_eq!(tagged.hits.len(), 1);
        assert_eq!(tagged.hits[0].skill.id, "usage-cost-tracking");

        // Graceful fallback suggestions on unmatched query
        let miss = smart_search_skills(&skills, "zzzzquantumxyz", &[], false, 5);
        assert!(miss.hits.is_empty());
        assert!(!miss.suggestions.is_empty());
    }

    #[test]
    fn parse_frontmatter_handles_yaml_lists_for_tags_and_triggers() {
        let md = "---\nid: demo-skill\ntitle: Demo Skill\nuse: Use when testing lists.\ntags:\n  - alpha\n  - beta\ntriggers:\n  - run demo\n  - check list\n---\nBody line.";
        let (head, body) = parse_frontmatter(md).expect("frontmatter");
        assert_eq!(body, "Body line.");
        assert_eq!(parse_list_field(head.get("tags")), vec!["alpha", "beta"]);
        assert_eq!(
            parse_list_field(head.get("triggers")),
            vec!["run demo", "check list"]
        );
    }

    #[test]
    fn folder_skill_crud_and_validation_roundtrip() {
        let tmp = std::env::temp_dir().join(format!("zenith-skill-test-{}", std::process::id()));
        let builtin = tmp.join("builtin");
        let ext = tmp.join("ext");
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&builtin).unwrap();
        fs::create_dir_all(&ext).unwrap();

        let content = "---\nid: demo-folder\ntitle: Demo Folder\nuse: Use when testing folder skills. Do not use for unrelated tasks.\ntags: testing, folder, demo\ntriggers: test folder skill, demo folder\n---\n## Workflow\n1. Read `references/guide.md` when needed.\n";
        let w = write_skill_file(&builtin, &ext, "demo-folder", "SKILL.md", content);
        assert_eq!(w["ok"], true);
        let w2 = write_skill_file(&builtin, &ext, "demo-folder", "references/guide.md", "# Guide\nDetails.");
        assert_eq!(w2["ok"], true);

        let loaded = load_skills(&builtin, Some(&ext));
        let doc = loaded.iter().find(|d| d.id == "demo-folder").expect("loaded folder skill");
        assert!(doc.is_folder);
        assert!(doc.files.contains(&"SKILL.md".to_string()));
        assert!(doc.files.contains(&"references/guide.md".to_string()));

        let patched = patch_skill_file(&builtin, &ext, "demo-folder", "SKILL.md", "when needed", "on demand", false);
        assert_eq!(patched["ok"], true);
        let read = read_skill_file(&builtin, Some(&ext), "demo-folder", "SKILL.md");
        assert!(read["content"].as_str().unwrap().contains("on demand"));

        let val = validate_skill(&builtin, Some(&ext), "demo-folder");
        assert_eq!(val["ok"], true);
        assert!(val["score"].as_i64().unwrap() >= 90);

        let ren = rename_skill_entry(&ext, "demo-folder", Some("demo-renamed"), None, None);
        assert_eq!(ren["ok"], true);
        let del = delete_skill_entry(&builtin, &ext, "demo-renamed", None);
        assert_eq!(del["ok"], true);

        let _ = fs::remove_dir_all(&tmp);
    }
}
