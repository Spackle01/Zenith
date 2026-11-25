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
    let mut map = BTreeMap::new();
    for line in head_raw.lines() {
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            if !key.is_empty() && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
                map.insert(key, v.trim().to_string());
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
        for (id, src, head, body) in read_md_dir(dir, source) {
            by_id.insert(
                id.clone(),
                SkillDoc {
                    id: id.clone(),
                    source: src,
                    title: head
                        .get("title")
                        .filter(|s| !s.is_empty())
                        .cloned()
                        .unwrap_or(id),
                    use_for: head.get("use").cloned().unwrap_or_default(),
                    sources: head.get("sources").cloned().unwrap_or_default(),
                    brain: flag(&head, "brain", false),
                    body: body.chars().take(12_000).collect(),
                    plugin: None,
                },
            );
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
    const STOP: &[&str] = &[
        "the", "and", "for", "with", "that", "this", "use", "when", "how", "what", "from", "into",
        "your", "you", "are", "can", "make", "need", "want", "get", "using", "skill", "skills",
        "about", "some", "any", "all",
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

struct SearchRow<'a> {
    k: &'a SkillDoc,
    head: Vec<String>,
    use_w: Vec<String>,
    body: Vec<String>,
}

/// Rank skills against search terms in `query` using TF-IDF + 5-char stem matching.
pub fn search_skills<'a>(
    skills: &'a [SkillDoc],
    query: &str,
    brain: bool,
    limit: usize,
) -> Vec<&'a SkillDoc> {
    let q = words(query);
    let max_items = limit.clamp(1, 20);
    let candidates: Vec<&SkillDoc> = skills.iter().filter(|s| brain || !s.brain).collect();
    if q.is_empty() || candidates.is_empty() {
        return Vec::new();
    }
    let rows: Vec<SearchRow<'a>> = candidates
        .into_iter()
        .map(|k| SearchRow {
            k,
            head: words(&format!("{} {}", k.id.replace('-', " "), k.title)),
            use_w: words(&k.use_for),
            body: words(&k.body.chars().take(1500).collect::<String>()),
        })
        .collect();
    let has = |list: &[String], w: &str| list.iter().any(|x| near(x, w));
    let n_rows = f64::from(u32::try_from(rows.len()).unwrap_or(u32::MAX));
    let idf: Vec<f64> = q
        .iter()
        .map(|w| {
            let df = rows
                .iter()
                .filter(|r| has(&r.head, w) || has(&r.use_w, w) || has(&r.body, w))
                .count();
            let df_f = f64::from(u32::try_from(df).unwrap_or(u32::MAX));
            (1.0 + n_rows / (1.0 + df_f)).ln()
        })
        .collect();

    let mut scored: Vec<(&SkillDoc, f64)> = rows
        .iter()
        .filter_map(|r| {
            let score: f64 = q
                .iter()
                .enumerate()
                .map(|(i, w)| {
                    let tf = (if has(&r.head, w) { 5.0 } else { 0.0 })
                        + (if has(&r.use_w, w) { 2.0 } else { 0.0 })
                        + (if has(&r.body, w) { 1.0 } else { 0.0 });
                    idf[i] * tf
                })
                .sum();
            (score > 0.0).then_some((r.k, score))
        })
        .collect();

    if scored.is_empty() {
        return Vec::new();
    }
    scored.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.0.id.cmp(&b.0.id))
    });
    let floor = scored[0].1 / 3.0;
    scored
        .into_iter()
        .filter(|(_, s)| *s >= floor)
        .take(max_items)
        .map(|(k, _)| k)
        .collect()
}

/// Validate and save a custom skill document cleanly into `ext_skills_dir/<id>.md`.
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
            return json!({ "error": format!("\"{id}\" exists ({kind}). To change it, read it with skill_get, then call skill_save again with replace: true{tail}") });
        }
    }

    let file = ext_skills_dir.join(format!("{id}.md"));
    let mut lines = vec![
        "---".to_string(),
        format!("id: {id}"),
        format!("title: {title}"),
        format!("use: {use_for}"),
    ];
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
    let rest: Vec<&str> = all
        .iter()
        .filter(|k| !seen.contains(k.id.as_str()))
        .map(|k| k.id.as_str())
        .collect();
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
    if !rest.is_empty() {
        lines.push(format!(
            "More (skill_get {{id|query}}): {}",
            rest.join(", ")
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
