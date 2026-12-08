//! Runtime plugin helpers: Cordis/DSH schema conversion, inject checks,
//! YAML-ish markdown scanning, and deterministic plugin tool naming (`app/plugin-runtime.cjs`).

use crate::store;
use regex::Regex;
use serde::Serialize;
use serde_json::{Map, Value, json};
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;
use std::sync::LazyLock;
use zenith_core::textutil::slug;

const MAX_BODY: usize = 32768;

static FRONT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$").expect("front re"));
static KEY_VAL_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^([A-Za-z_][\w-]*)\s*:\s*(.*)$").expect("kv re"));
static PARAM_NAME_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z_$][\w$.-]*$").expect("param name re"));
static NATIVE_TOOLS: LazyLock<BTreeSet<&'static str>> = LazyLock::new(|| {
    BTreeSet::from([
        "read",
        "write",
        "edit",
        "list",
        "glob",
        "grep",
        "shell",
        "job_output",
        "job_kill",
        "page_check",
        "page_audit",
        "web_search",
        "web_fetch",
        "image_search",
        "todo_write",
        "goal_update",
    ])
});

#[derive(Debug, Clone, Serialize)]
pub struct ParsedFrontmatter {
    pub head: BTreeMapString,
    pub body: String,
}

type BTreeMapString = std::collections::BTreeMap<String, String>;

/// Split YAML-ish frontmatter from a markdown file body.
pub fn parse_frontmatter(text: &str) -> ParsedFrontmatter {
    let raw = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Some(caps) = FRONT_RE.captures(raw) else {
        return ParsedFrontmatter {
            head: BTreeMapString::new(),
            body: text.trim().to_string(),
        };
    };
    let head_str = caps.get(1).map_or("", |m| m.as_str());
    let body = caps.get(2).map_or("", |m| m.as_str()).trim().to_string();
    let mut head = BTreeMapString::new();
    for line in head_str.split('\n') {
        let trimmed = line.trim_end_matches('\r');
        let Some(c) = KEY_VAL_RE.captures(trimmed) else {
            continue;
        };
        let key = c.get(1).map_or("", |m| m.as_str()).to_lowercase();
        let mut val = c.get(2).map_or("", |m| m.as_str()).trim().to_string();
        if (val.starts_with('"') && val.ends_with('"') && val.len() >= 2)
            || (val.starts_with('\'') && val.ends_with('\'') && val.len() >= 2)
        {
            val = val[1..val.len() - 1].to_string();
        }
        head.insert(key, val);
    }
    ParsedFrontmatter { head, body }
}

#[derive(Debug, Clone, Serialize)]
pub struct ScannedMarkdown {
    pub rel: String,
    pub head: BTreeMapString,
    pub body: String,
    pub fallback: String,
}

/// Safely list & parse `.md` files referenced under `root` by relative entries.
pub fn scan_markdown_tree(root: &Path, rels: &[String]) -> Result<Vec<ScannedMarkdown>, String> {
    let real_root =
        fs::canonicalize(root).map_err(|e| format!("Failed to resolve plugin root: {e}"))?;
    let mut files = Vec::new();
    for rel in rels {
        if rel.is_empty() {
            continue;
        }
        let target = if rel == "." {
            root.to_path_buf()
        } else {
            if rel.trim().is_empty() {
                return Err("A plugin file path must be a non-empty string.".to_string());
            }
            if Path::new(rel).is_absolute() {
                return Err(format!(
                    "Plugin path \"{rel}\" must be relative to the plugin folder."
                ));
            }
            if !store::safe_relative(rel) {
                return Err(format!("Plugin path \"{rel}\" leaves the plugin folder."));
            }
            let mut p = root.to_path_buf();
            for seg in rel.split('/') {
                p.push(seg);
            }
            p
        };
        let lst = fs::symlink_metadata(&target)
            .map_err(|_| format!("Plugin path \"{rel}\" does not exist."))?;
        if lst.file_type().is_symlink() {
            return Err(format!(
                "Plugin path \"{rel}\" is a symbolic link, which is not allowed."
            ));
        }
        let resolved = fs::canonicalize(&target)
            .map_err(|_| format!("Plugin path \"{rel}\" does not exist."))?;
        if !resolved.starts_with(&real_root) {
            return Err(format!("Plugin path \"{rel}\" leaves the plugin folder."));
        }
        if !lst.is_dir()
            && !target
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("md"))
        {
            return Err(format!(
                "Plugin path \"{rel}\" must be a Markdown file or a folder."
            ));
        }
        collect_md(&target, &real_root, &mut files)?;
    }
    Ok(files)
}

fn collect_md(
    target: &Path,
    real_root: &Path,
    out: &mut Vec<ScannedMarkdown>,
) -> Result<(), String> {
    let Ok(lst) = fs::symlink_metadata(target) else {
        return Ok(());
    };
    if lst.file_type().is_symlink() {
        return Err(format!(
            "Plugin path \"{}\" is a symbolic link, which is not allowed.",
            target.display()
        ));
    }
    let Ok(real) = fs::canonicalize(target) else {
        return Ok(());
    };
    if !real.starts_with(real_root) {
        return Err("Plugin path escapes its root.".to_string());
    }
    if lst.is_dir() {
        let Ok(rd) = fs::read_dir(&real) else {
            return Ok(());
        };
        let mut children: Vec<_> = rd.flatten().map(|e| e.path()).collect();
        children.sort();
        for ch in children {
            collect_md(&ch, real_root, out)?;
        }
        return Ok(());
    }
    if lst.is_file()
        && target
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("md"))
    {
        if lst.len() > MAX_BODY as u64 {
            return Err(format!("Markdown file exceeds limit: {}", target.display()));
        }
        let raw =
            fs::read_to_string(&real).map_err(|e| format!("Could not read markdown file: {e}"))?;
        let parsed = parse_frontmatter(&raw);
        let rel_path = real
            .strip_prefix(real_root)
            .unwrap_or(&real)
            .to_string_lossy()
            .replace('\\', "/");
        let file_name = target.file_name().and_then(|s| s.to_str()).unwrap_or("");
        let fallback = if file_name.eq_ignore_ascii_case("skill.md") {
            target
                .parent()
                .and_then(|p| p.file_name())
                .and_then(|s| s.to_str())
                .unwrap_or("skill")
                .to_string()
        } else {
            target
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("skill")
                .to_string()
        };
        out.push(ScannedMarkdown {
            rel: rel_path,
            head: parsed.head,
            body: parsed.body,
            fallback,
        });
    }
    Ok(())
}

/// Extract required unsupported services from a Cordis `inject` declaration.
pub fn required_inject(inject: &Value, ok: &BTreeSet<String>) -> Result<Vec<String>, String> {
    if let Some(obj) = inject.as_object()
        && (obj.contains_key("required") || obj.contains_key("optional"))
    {
        let mut out = Vec::new();
        if let Some(req) = obj.get("required").and_then(Value::as_array) {
            for raw in req {
                let name = if let Some(s) = raw.as_str() {
                    Some(s.to_string())
                } else if let Some(ro) = raw.as_object() {
                    ro.get("name")
                        .or_else(|| ro.get("service"))
                        .or_else(|| ro.get("id"))
                        .and_then(Value::as_str)
                        .map(ToString::to_string)
                } else {
                    None
                };
                let Some(n) = name else {
                    return Err("An injected service has no name.".to_string());
                };
                out.push(n.to_lowercase());
            }
        }
        return Ok(out);
    }

    let pairs: Vec<(String, Value)> = match inject {
        Value::Array(arr) => arr
            .iter()
            .filter_map(Value::as_str)
            .map(|k| (k.to_string(), Value::Bool(true)))
            .collect(),
        Value::Object(obj) => obj.iter().map(|(k, v)| (k.clone(), v.clone())).collect(),
        _ => Vec::new(),
    };

    Ok(pairs
        .into_iter()
        .filter(|(name, value)| {
            let low = name.to_lowercase();
            if ok.contains(&low) || *value == Value::Bool(false) {
                return false;
            }
            *value == Value::Bool(true)
                || value.is_string()
                || value
                    .as_object()
                    .is_some_and(|o| o.get("required") != Some(&Value::Bool(false)))
        })
        .map(|(name, _)| name.to_lowercase())
        .collect())
}

/// Convert either JSON schema or DSH flat parameter map into JSON schema.
pub fn to_json_schema(parameters: &Value) -> Result<Value, String> {
    if parameters.is_null() {
        return Ok(json!({ "type": "object", "properties": {}, "additionalProperties": false }));
    }
    let Some(obj) = parameters.as_object() else {
        return Err("Tool parameters must be a JSON schema or a property map.".to_string());
    };
    if obj.contains_key("type")
        || obj.contains_key("properties")
        || obj.contains_key("anyOf")
        || obj.contains_key("oneOf")
        || obj.contains_key("allOf")
        || obj.contains_key("$ref")
    {
        return Ok(parameters.clone());
    }
    let mut properties = Map::new();
    let mut required = Vec::new();
    for (key, value) in obj {
        if !PARAM_NAME_RE.is_match(key) {
            return Err(format!("Invalid tool parameter name \"{key}\"."));
        }
        if *value == Value::Bool(true) {
            properties.insert(key.clone(), json!({}));
            required.push(json!(key));
            continue;
        }
        let Some(vo) = value.as_object() else {
            return Err(format!("Tool parameter \"{key}\" must be a schema object."));
        };
        let mut schema = vo.clone();
        let req = schema.remove("required") == Some(Value::Bool(true));
        properties.insert(key.clone(), Value::Object(schema));
        if req {
            required.push(json!(key));
        }
    }
    let mut out = Map::new();
    out.insert("type".to_string(), json!("object"));
    out.insert("properties".to_string(), Value::Object(properties));
    if !required.is_empty() {
        out.insert("required".to_string(), Value::Array(required));
    }
    out.insert("additionalProperties".to_string(), json!(false));
    Ok(Value::Object(out))
}

/// Compute `plugin_<repo>_<tool>` up to 64 chars with SHA-1 disambiguation matching Node.
pub fn tool_name(
    plugin_id: &str,
    tool: &str,
    active_tools: &BTreeMapString,
) -> Result<String, String> {
    let mut clean: String = tool
        .to_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    // collapse runs of '_'
    let mut name = String::with_capacity(clean.len());
    let mut prev_us = false;
    for ch in clean.chars() {
        let ok = tool_char_ok(ch);
        if ok {
            name.push(ch);
            prev_us = false;
        } else if !prev_us {
            name.push('_');
            prev_us = true;
        }
    }
    let _ = &mut clean;
    let name_trimmed = name.trim_matches('_').to_string();
    if name_trimmed.is_empty() {
        return Err("A plugin tool needs a name.".to_string());
    }
    let final_name = if name_trimmed.len() > 48 {
        let h = &sha1_hex(name_trimmed.as_bytes())[..5];
        format!("{}_{h}", &name_trimmed[..42])
    } else {
        name_trimmed
    };

    let mut repo = slug(plugin_id).replace('-', "_");
    if repo.is_empty() {
        repo = "plugin".to_string();
    }
    if format!("plugin_{repo}_{final_name}").len() > 64 {
        let keep = 46usize.saturating_sub(final_name.len()).max(1);
        let h = &sha1_hex(plugin_id.as_bytes())[..5];
        let cut: String = repo.chars().take(keep).collect();
        repo = format!("{cut}_{h}");
    }
    let full: String = format!("plugin_{repo}_{final_name}")
        .chars()
        .take(64)
        .collect();
    if NATIVE_TOOLS.contains(full.as_str())
        || active_tools
            .get(&full)
            .is_some_and(|owner| owner != plugin_id)
    {
        return Err(format!(
            "Plugin tool \"{full}\" would override an existing tool."
        ));
    }
    Ok(full)
}

fn tool_char_ok(ch: char) -> bool {
    ch.is_ascii_alphanumeric() || ch == '_' || ch == '-'
}

/// FIPS 180-4 SHA-1 hex digest (matching Node `crypto.createHash('sha1').digest('hex')` for legacy IDs).
#[allow(clippy::many_single_char_names)]
pub fn sha1_hex(data: &[u8]) -> String {
    use std::fmt::Write as _;
    let mut state: [u32; 5] = [
        0x6745_2301,
        0xefcd_ab89,
        0x98ba_dcfe,
        0x1032_5476,
        0xc3d2_e1f0,
    ];
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks_exact(64) {
        let mut schedule = [0u32; 80];
        for i in 0..16 {
            let b = &chunk[i * 4..i * 4 + 4];
            schedule[i] = u32::from_be_bytes([b[0], b[1], b[2], b[3]]);
        }
        for i in 16..80 {
            schedule[i] = (schedule[i - 3] ^ schedule[i - 8] ^ schedule[i - 14] ^ schedule[i - 16])
                .rotate_left(1);
        }
        let [mut va, mut vb, mut vc, mut vd, mut ve] = state;
        for (i, &wi) in schedule.iter().enumerate() {
            let (mixed, round_k) = match i {
                0..=19 => ((vb & vc) | ((!vb) & vd), 0x5a82_7999u32),
                20..=39 => (vb ^ vc ^ vd, 0x6ed9_eba1u32),
                40..=59 => ((vb & vc) | (vb & vd) | (vc & vd), 0x8f1b_bcdc_u32),
                _ => (vb ^ vc ^ vd, 0xca62_c1d6u32),
            };
            let temp = va
                .rotate_left(5)
                .wrapping_add(mixed)
                .wrapping_add(ve)
                .wrapping_add(round_k)
                .wrapping_add(wi);
            ve = vd;
            vd = vc;
            vc = vb.rotate_left(30);
            vb = va;
            va = temp;
        }
        state[0] = state[0].wrapping_add(va);
        state[1] = state[1].wrapping_add(vb);
        state[2] = state[2].wrapping_add(vc);
        state[3] = state[3].wrapping_add(vd);
        state[4] = state[4].wrapping_add(ve);
    }
    let mut out = String::with_capacity(40);
    for word in state {
        let _ = write!(out, "{word:08x}");
    }
    out
}

const MAX_RUNTIME_INSTRUCTIONS: usize = 16000;
const MAX_RUNTIME_INSTR: usize = 12000;
const MAX_RUNTIME_BODY: usize = 12000;
const MAX_SKILL_TEXT: usize = 2500;
const MAX_CLAUDE_BODY: usize = 40000;

fn clip_ellipsis(text: &str, max_chars: usize) -> String {
    let count = text.chars().count();
    if count <= max_chars {
        return text.to_string();
    }
    if max_chars <= 1 {
        return "\u{2026}".repeat(max_chars);
    }
    let mut out: String = text.chars().take(max_chars - 1).collect();
    out.push('\u{2026}');
    out
}

fn flag_val(v: Option<&Value>, dflt: bool) -> bool {
    let Some(val) = v else {
        return dflt;
    };
    if val.is_null() {
        return dflt;
    }
    if let Some(b) = val.as_bool() {
        return b;
    }
    let s = match val {
        Value::String(s) => s.trim().to_ascii_lowercase(),
        Value::Number(n) => n.to_string(),
        _ => return false,
    };
    matches!(s.as_str(), "true" | "yes" | "1")
}

fn lower_list(v: Option<&Value>) -> Vec<String> {
    let items: Vec<String> = match v {
        Some(Value::String(s)) => vec![s.clone()],
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(|x| x.as_str().map(str::to_string))
            .collect(),
        _ => Vec::new(),
    };
    items
        .into_iter()
        .flat_map(|s| s.split(',').map(str::to_string).collect::<Vec<_>>())
        .map(|s| slug(&s))
        .filter(|s| !s.is_empty())
        .collect()
}

/// Safely resolve a plugin-relative path, rejecting symlinks and escapes outside `root`.
pub fn safe_plugin_path(root: &Path, rel: &str) -> Result<std::path::PathBuf, String> {
    if rel.trim().is_empty() {
        return Err("A plugin file path must be a non-empty string.".to_string());
    }
    if Path::new(rel).is_absolute() {
        return Err(format!(
            "Plugin path \"{rel}\" must be relative to the plugin folder."
        ));
    }
    let real_root =
        fs::canonicalize(root).map_err(|e| format!("Failed to resolve plugin root: {e}"))?;
    let mut joined = root.to_path_buf();
    for comp in rel.split(['/', '\\']) {
        if comp.is_empty() || comp == "." {
            continue;
        }
        joined.push(comp);
    }
    let abs = fs::canonicalize(&joined).map_err(|_| {
        if joined.exists() {
            format!("Plugin path \"{rel}\" leaves the plugin folder.")
        } else {
            format!("Plugin path \"{rel}\" does not exist.")
        }
    })?;
    let lst = fs::symlink_metadata(&joined)
        .map_err(|_| format!("Plugin path \"{rel}\" does not exist."))?;
    if lst.file_type().is_symlink() {
        return Err(format!(
            "Plugin path \"{rel}\" is a symbolic link, which is not allowed."
        ));
    }
    if !abs.starts_with(&real_root) {
        return Err(format!("Plugin path \"{rel}\" leaves the plugin folder."));
    }
    Ok(abs)
}

/// Read instruction, style, or renderer files for a plugin with path/type validation.
pub fn read_plugin_assets(root: &Path, rels: &[String], kind: &str) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    for rel in rels {
        if kind == "renderer" {
            let trimmed = rel.trim();
            if trimmed.is_empty() {
                return Err("Plugin has an empty renderer.".to_string());
            }
            let joined = root.join(trimmed);
            let real_root = fs::canonicalize(root).ok();
            let inside = real_root.as_ref().is_some_and(|rr| {
                fs::canonicalize(&joined).is_ok_and(|c| c.starts_with(rr))
            });
            if !inside || !joined.exists() {
                out.push(trimmed.to_string());
                continue;
            }
            let abs = safe_plugin_path(root, trimmed)?;
            if !fs::symlink_metadata(&abs).is_ok_and(|m| m.is_file()) {
                return Err("Plugin renderer must be a plain file.".to_string());
            }
            out.push(
                fs::read_to_string(&abs)
                    .map_err(|e| format!("Failed reading renderer \"{rel}\": {e}"))?
                    .trim()
                    .to_string(),
            );
            continue;
        }
        let abs = safe_plugin_path(root, rel)?;
        let is_file = fs::symlink_metadata(&abs).is_ok_and(|m| m.is_file());
        let ext_ok = if kind == "styles" {
            abs.extension().is_some_and(|e| e.eq_ignore_ascii_case("css"))
        } else {
            abs.extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("txt"))
        };
        if !is_file || !ext_ok {
            return Err(if kind == "styles" {
                format!("Plugin styles \"{rel}\" must be a CSS file.")
            } else {
                format!("Plugin instructions \"{rel}\" must be a Markdown or text file.")
            });
        }
        let text = fs::read_to_string(&abs)
            .map_err(|e| format!("Failed reading \"{rel}\": {e}"))?;
        if kind == "styles" {
            out.push(text);
        } else {
            let trimmed = text.trim();
            if !trimmed.is_empty() {
                out.push(clip_ellipsis(trimmed, MAX_RUNTIME_INSTR));
            }
        }
    }
    Ok(out)
}

/// Normalize one skill entry from manifest markdown or runtime API.
pub fn normalize_skill(
    plugin_id: &str,
    raw: &Value,
    fallback_id: &str,
    existing_ids: &BTreeSet<String>,
) -> Result<Option<Value>, String> {
    let raw_id = raw
        .get("id")
        .or_else(|| raw.get("name"))
        .and_then(Value::as_str)
        .unwrap_or(fallback_id);
    let mut local = slug(raw_id);
    if local.is_empty() {
        local = "skill".to_string();
    }
    let mut id: String = format!("{}-{local}", slug(plugin_id))
        .chars()
        .take(80)
        .collect();
    id = id.trim_end_matches('-').to_string();
    let limit = raw
        .get("limit")
        .and_then(Value::as_u64)
        .and_then(|n| usize::try_from(n).ok())
        .filter(|&n| n > 0)
        .unwrap_or(MAX_RUNTIME_BODY);
    let body_raw = raw.get("body").and_then(Value::as_str).unwrap_or("").trim();
    let body = clip_ellipsis(body_raw, limit);
    if body.is_empty() {
        return Ok(None);
    }
    if existing_ids.contains(&id) {
        return Err(format!(
            "Plugin \"{plugin_id}\" has two skills with the id \"{id}\"."
        ));
    }
    let title_src = raw
        .get("title")
        .or_else(|| raw.get("name"))
        .and_then(Value::as_str)
        .unwrap_or(&local);
    let use_src = raw
        .get("use")
        .or_else(|| raw.get("description"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let sources_src = raw.get("sources").and_then(Value::as_str).unwrap_or("");
    Ok(Some(json!({
        "id": id,
        "source": "extension",
        "plugin": plugin_id,
        "inline": raw.get("inline").and_then(Value::as_bool) != Some(false),
        "title": clip_ellipsis(title_src, 200),
        "use": clip_ellipsis(use_src, 1000),
        "body": body,
        "sources": clip_ellipsis(sources_src, 500),
    })))
}

/// Normalize one preset entry with `afterRaw` pending dep linking.
pub fn normalize_preset(
    plugin_id: &str,
    raw: &Value,
    fallback_id: &str,
    own_skills: &BTreeSet<String>,
    builtin_skills: &BTreeSet<String>,
    existing_ids: &BTreeSet<String>,
) -> Result<Option<Value>, String> {
    let local = slug(raw.get("id").and_then(Value::as_str).unwrap_or(fallback_id));
    if local.is_empty() {
        return Ok(None);
    }
    let plugin_slug = slug(plugin_id);
    let mut id: String = format!("{plugin_slug}-{local}").chars().take(80).collect();
    id = id.trim_end_matches('-').to_string();
    let body = clip_ellipsis(
        raw.get("body").and_then(Value::as_str).unwrap_or("").trim(),
        MAX_RUNTIME_BODY,
    );
    if body.is_empty() {
        return Ok(None);
    }
    if existing_ids.contains(&id) {
        return Err(format!(
            "Plugin \"{plugin_id}\" has two presets with the id \"{id}\"."
        ));
    }
    let resolve_skills = |v: Option<&Value>, dflt: Option<&Value>| -> Vec<String> {
        let mut out = Vec::new();
        for r in lower_list(v.or(dflt)) {
            let ns = format!("{plugin_slug}-{r}")
                .chars()
                .take(80)
                .collect::<String>()
                .trim_end_matches('-')
                .to_string();
            let pick = if own_skills.contains(&ns) {
                Some(ns)
            } else if builtin_skills.contains(&r) {
                Some(r)
            } else {
                None
            };
            if let Some(p) = pick
                && !out.contains(&p)
            {
                out.push(p);
            }
        }
        out
    };
    let level = match raw.get("level").and_then(Value::as_str).unwrap_or("") {
        s @ ("low" | "medium" | "high") => s,
        _ => "medium",
    };
    let effort = match raw.get("effort").and_then(Value::as_str).unwrap_or("") {
        s @ ("low" | "medium" | "high" | "xhigh" | "max") => s,
        _ => "medium",
    };
    let phase = match raw.get("phase").and_then(Value::as_str).unwrap_or("") {
        s @ ("concept" | "research" | "design" | "build" | "compose" | "review") => s,
        _ => "build",
    };
    let minutes = raw
        .get("minutes")
        .and_then(|v| {
            v.as_f64()
                .or_else(|| v.as_str().and_then(|s| s.trim().parse::<f64>().ok()))
        })
        .filter(|&m| m > 0.0 && m <= 120.0)
        .unwrap_or(6.0);
    let minutes_val = if minutes.fract() == 0.0
        && let Ok(n) = format!("{minutes:.0}").parse::<i64>()
    {
        json!(n)
    } else {
        json!(minutes)
    };
    Ok(Some(json!({
        "id": id,
        "source": "extension",
        "plugin": plugin_id,
        "title": clip_ellipsis(raw.get("title").and_then(Value::as_str).unwrap_or(&local), 200),
        "use": clip_ellipsis(raw.get("use").and_then(Value::as_str).unwrap_or(""), 1000),
        "body": body,
        "skills": resolve_skills(raw.get("skills"), None),
        "workerSkills": resolve_skills(raw.get("worker_skills"), raw.get("skills")),
        "level": level,
        "effort": effort,
        "phase": phase,
        "minutes": minutes_val,
        "delegate": flag_val(raw.get("delegate"), true),
        "architect": flag_val(raw.get("architect"), false),
        "reopen": flag_val(raw.get("reopen"), false),
        "tests": flag_val(raw.get("tests"), false),
        "after": [],
        "afterRaw": lower_list(raw.get("after")),
    })))
}

/// Resolve `afterRaw` references across a plugin's presets and built-in preset IDs.
pub fn link_presets(
    plugin_id: &str,
    presets: &[Value],
    known_presets: &BTreeSet<String>,
) -> Vec<Value> {
    let plugin_slug = slug(plugin_id);
    let own_ids: BTreeSet<String> = presets
        .iter()
        .filter_map(|p| p.get("id").and_then(Value::as_str).map(str::to_string))
        .collect();
    presets
        .iter()
        .filter_map(|p| {
            let mut obj = p.as_object()?.clone();
            let raw_after: Vec<String> = obj
                .remove("afterRaw")
                .and_then(|v| v.as_array().cloned())
                .unwrap_or_default()
                .into_iter()
                .filter_map(|x| x.as_str().map(str::to_string))
                .collect();
            let linked: Vec<String> = raw_after
                .into_iter()
                .filter_map(|r| {
                    let ns = format!("{plugin_slug}-{r}")
                        .chars()
                        .take(80)
                        .collect::<String>()
                        .trim_end_matches('-')
                        .to_string();
                    if own_ids.contains(&ns) {
                        Some(ns)
                    } else if known_presets.contains(&r) {
                        Some(r)
                    } else {
                        None
                    }
                })
                .collect();
            obj.insert("after".to_string(), json!(linked));
            Some(Value::Object(obj))
        })
        .collect()
}

/// Validate a parsed `dsh.bundle.patch` document (`insert`-only) and extract normalized rows.
pub fn extract_patch_rows(
    doc: &Value,
    label: &str,
    ok: &BTreeSet<String>,
) -> Result<Vec<Value>, String> {
    let mut rows = Vec::new();
    visit_patch_node(doc, 0, label, ok, &mut rows)?;
    if rows.is_empty() {
        return Err(format!(
            "Plugin \"{label}\" has a dsh.bundle.patch with no insert rows."
        ));
    }
    Ok(rows)
}

fn patch_op_err(key: &str, label: &str) -> String {
    if key.to_ascii_lowercase().contains("service") {
        format!("Plugin \"{label}\" requires DeepSeek Harness service \"{key}\", not supported by Zenith.")
    } else {
        format!("Plugin \"{label}\" uses the DeepSeek Harness patch operation \"{key}\", which Zenith does not support. Only insert is applied.")
    }
}

fn visit_patch_node(
    node: &Value,
    depth: usize,
    label: &str,
    ok: &BTreeSet<String>,
    rows: &mut Vec<Value>,
) -> Result<(), String> {
    if depth > 8 {
        return Err(format!(
            "Plugin \"{label}\" has a dsh.bundle.patch nested too deeply."
        ));
    }
    if node.is_null() {
        return Ok(());
    }
    if let Some(arr) = node.as_array() {
        for item in arr {
            visit_patch_node(item, depth + 1, label, ok, rows)?;
        }
        return Ok(());
    }
    let Some(obj) = node.as_object() else {
        return Err(format!(
            "Plugin \"{label}\" has an invalid dsh.bundle.patch: expected mappings."
        ));
    };
    if let Some(ins) = obj.get("insert") {
        let list: Vec<&Value> = match ins {
            Value::Array(arr) => arr.iter().collect(),
            other => vec![other],
        };
        if list.is_empty() || list.iter().any(|r| !r.is_object()) {
            return Err(format!(
                "Plugin \"{label}\" has an empty dsh.bundle.patch insert."
            ));
        }
        for r in list {
            rows.push(parse_patch_row(r, label, ok)?);
        }
        for key in obj.keys() {
            if key != "insert" {
                return Err(patch_op_err(key, label));
            }
        }
        return Ok(());
    }
    for (key, value) in obj {
        if matches!(
            key.as_str(),
            "patch"
                | "patches"
                | "bundle"
                | "bundles"
                | "plugins"
                | "bundlePatch"
                | "entries"
                | "version"
                | "name"
                | "description"
        ) {
            visit_patch_node(value, depth + 1, label, ok, rows)?;
        } else {
            return Err(patch_op_err(key, label));
        }
    }
    Ok(())
}

fn parse_patch_row(row: &Value, label: &str, ok: &BTreeSet<String>) -> Result<Value, String> {
    let obj = row.as_object().ok_or_else(|| {
        format!("Plugin \"{label}\" has an empty dsh.bundle.patch insert.")
    })?;
    let inject = obj
        .get("inject")
        .or_else(|| obj.get("services"))
        .or_else(|| obj.get("service"))
        .unwrap_or(&Value::Null);
    for svc in required_inject(inject, ok)? {
        if !ok.contains(&svc) {
            return Err(format!(
                "Plugin \"{label}\" requires DeepSeek Harness service \"{svc}\", not supported by Zenith."
            ));
        }
    }
    if let Some(s) = obj.get("services").or_else(|| obj.get("service"))
        && !s.is_null()
        && s != &json!(false)
    {
        return Err(format!(
            "Plugin \"{label}\" requires DeepSeek Harness service \"{s}\", not supported by Zenith."
        ));
    }
    for key in obj.keys() {
        if !matches!(
            key.as_str(),
            "id" | "name" | "config" | "disabled" | "inject" | "services" | "service" | "description"
        ) && matches!(
            key.as_str(),
            "replace"
                | "remove"
                | "update"
                | "delete"
                | "move"
                | "copy"
                | "register"
                | "unregister"
                | "enable"
                | "disable"
                | "hooks"
        ) {
            return Err(patch_op_err(key, label));
        }
    }
    let required: Vec<String> = obj
        .get("inject")
        .and_then(|v| v.get("required"))
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .map(|x| x.as_str().unwrap_or("").to_ascii_lowercase())
                .collect()
        })
        .unwrap_or_default();
    let id = match obj.get("id") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(other) => other.to_string(),
    };
    let name = obj
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let config = obj
        .get("config")
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or_else(|| json!({}));
    Ok(json!({
        "id": id,
        "name": name,
        "config": config,
        "disabled": obj.get("disabled").and_then(Value::as_bool) == Some(true),
        "required": required,
    }))
}

fn next_unique_id(used: &mut BTreeSet<String>, base: &str) -> String {
    let root = if base.is_empty() { "item" } else { base };
    let mut candidate = root.to_string();
    let mut n = 2usize;
    while !used.insert(candidate.clone()) {
        candidate = format!("{root}-{n}");
        n += 1;
    }
    candidate
}

fn collect_claude_skills(
    plugin_id: &str,
    found: &Value,
    used: &mut BTreeSet<String>,
) -> Result<(Vec<Value>, BTreeSet<String>), String> {
    let mut skills = Vec::new();
    let mut skill_ids = BTreeSet::new();
    for sk in found
        .get("skills")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let sk_id = sk.get("id").and_then(Value::as_str).unwrap_or("");
        let id_pick = next_unique_id(used, sk_id);
        let note = if sk.get("extras").and_then(Value::as_bool) == Some(true) {
            format!(
                "\n\n(This skill has more files next to it: {}/ in the plugin folder.)",
                sk.get("dir").and_then(Value::as_str).unwrap_or("")
            )
        } else {
            String::new()
        };
        let raw = json!({
            "id": id_pick,
            "title": sk.get("title").cloned().unwrap_or(Value::Null),
            "use": sk.get("use").cloned().unwrap_or(Value::Null),
            "body": format!("{}{note}", sk.get("body").and_then(Value::as_str).unwrap_or("")),
            "limit": MAX_CLAUDE_BODY,
            "inline": false,
        });
        if let Some(norm) = normalize_skill(plugin_id, &raw, sk_id, &skill_ids)? {
            if let Some(s) = norm.get("id").and_then(Value::as_str) {
                skill_ids.insert(s.to_string());
            }
            skills.push(norm);
        }
    }
    for cmd in found
        .get("commands")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let c_id = cmd.get("id").and_then(Value::as_str).unwrap_or("");
        let c_name = cmd.get("name").and_then(Value::as_str).unwrap_or("");
        let hint = cmd.get("hint").and_then(Value::as_str).unwrap_or("");
        let c_use = cmd.get("use").and_then(Value::as_str).unwrap_or("");
        let c_body = cmd.get("body").and_then(Value::as_str).unwrap_or("");
        let hint_part = if hint.is_empty() {
            String::new()
        } else {
            format!(" {hint}")
        };
        let use_tail = if c_use.is_empty() {
            String::new()
        } else {
            format!(" \u{2014} {c_use}")
        };
        let id_pick = next_unique_id(used, &format!("cmd-{c_id}"));
        let raw = json!({
            "id": id_pick,
            "title": format!("/{c_name}"),
            "use": format!("Command /{c_name}{hint_part}{use_tail}"),
            "body": format!("This is the command /{c_name}{hint_part} of a plugin. Do what it says when the user runs it or asks for this; $ARGUMENTS stands for what the user wrote after the command.\n\n{c_body}"),
            "limit": MAX_CLAUDE_BODY,
            "inline": false,
        });
        if let Some(norm) = normalize_skill(plugin_id, &raw, c_id, &skill_ids)? {
            if let Some(s) = norm.get("id").and_then(Value::as_str) {
                skill_ids.insert(s.to_string());
            }
            skills.push(norm);
        }
    }
    Ok((skills, skill_ids))
}

/// Convert a parsed Claude Code plugin descriptor into Zenith skills and manager presets.
pub fn adapt_claude_plugin(
    plugin_id: &str,
    found: &Value,
    builtin_skills: &BTreeSet<String>,
) -> Result<Value, String> {
    let manifest = found.get("manifest").unwrap_or(&Value::Null);
    let name = manifest
        .get("displayName")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .or_else(|| manifest.get("name").and_then(Value::as_str))
        .unwrap_or("")
        .to_string();
    let version = manifest
        .get("version")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let mut used = BTreeSet::new();
    let (skills, skill_ids) = collect_claude_skills(plugin_id, found, &mut used)?;
    let mut presets = Vec::new();
    let mut preset_ids = BTreeSet::new();
    for ag in found
        .get("agents")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let a_id = ag.get("id").and_then(Value::as_str).unwrap_or("");
        let a_name = ag.get("name").and_then(Value::as_str).unwrap_or("");
        let a_use = ag
            .get("use")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(a_name);
        let a_model = ag
            .get("model")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_ascii_lowercase();
        let level = if a_model.contains("opus") || a_model.contains("fable") {
            "high"
        } else if a_model.contains("haiku") {
            "low"
        } else {
            "medium"
        };
        let id_pick = next_unique_id(&mut used, &format!("agent-{a_id}"));
        let raw = json!({
            "id": id_pick,
            "title": a_name,
            "use": a_use,
            "body": ag.get("body").cloned().unwrap_or(json!("")),
            "level": level,
            "effort": "medium",
            "phase": "build",
            "delegate": false,
        });
        if let Some(norm) =
            normalize_preset(plugin_id, &raw, a_id, &skill_ids, builtin_skills, &preset_ids)?
        {
            if let Some(p) = norm.get("id").and_then(Value::as_str) {
                preset_ids.insert(p.to_string());
            }
            presets.push(norm);
        }
    }
    Ok(json!({
        "name": name,
        "version": version,
        "skills": skills,
        "presets": presets,
        "servers": found.get("mcp").cloned().unwrap_or_else(|| json!([])),
        "hookList": found.get("hookList").cloned().unwrap_or_else(|| json!([])),
        "notes": found.get("unsupported").cloned().unwrap_or_else(|| json!([])),
    }))
}

/// Build the combined plugin instructions + inline skill prompt block clipped to 16 KB.
pub fn build_instructions(entries: &[Value]) -> String {
    let mut blocks = Vec::new();
    let mut inventory = Vec::new();
    for entry in entries {
        let id = entry.get("id").and_then(Value::as_str).unwrap_or("");
        let tools: Vec<&str> = entry
            .get("tools")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        if !tools.is_empty() {
            inventory.push(format!("- {id}: {}", tools.join(", ")));
        }
        let instr_text = entry
            .get("instructions")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect::<Vec<_>>()
            .join("\n\n");
        let text = instr_text.trim();
        let inline: Vec<&Value> = entry
            .get("skills")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|s| s.get("inline").and_then(Value::as_bool) != Some(false))
            .collect();
        if text.is_empty() && inline.is_empty() {
            continue;
        }
        let mut lines = vec![format!("## Plugin: {id}")];
        if !text.is_empty() {
            lines.push(text.to_string());
        }
        if !inline.is_empty() {
            lines.push("Skills this plugin brings (their ids are already namespaced):".to_string());
            for s in inline {
                let sid = s.get("id").and_then(Value::as_str).unwrap_or("");
                let desc = s
                    .get("use")
                    .and_then(Value::as_str)
                    .filter(|u| !u.is_empty())
                    .or_else(|| s.get("title").and_then(Value::as_str))
                    .unwrap_or("");
                let sbody = clip_ellipsis(
                    s.get("body").and_then(Value::as_str).unwrap_or(""),
                    MAX_SKILL_TEXT,
                );
                lines.push(format!("- {sid} \u{2014} {desc}\n{sbody}"));
            }
        }
        blocks.push(lines.join("\n\n"));
    }
    let head = if inventory.is_empty() {
        String::new()
    } else {
        format!(
            "Plugin tools you can call right now (exact names):\n{}",
            inventory.join("\n")
        )
    };
    let mut parts = Vec::new();
    if !head.is_empty() {
        parts.push(head);
    }
    let joined_blocks = blocks.join("\n\n");
    if !joined_blocks.is_empty() {
        parts.push(joined_blocks);
    }
    clip_ellipsis(&parts.join("\n\n"), MAX_RUNTIME_INSTRUCTIONS)
}

/// Filter and collect active plugin skills and preset skill references cleanly.
pub fn filter_contributions(entries: &[Value], builtin_skills: &BTreeSet<String>) -> Value {
    let mut skills = Vec::new();
    let mut presets = Vec::new();
    for entry in entries {
        let mut own = BTreeSet::new();
        for s in entry
            .get("skills")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            if let Some(sid) = s.get("id").and_then(Value::as_str) {
                own.insert(sid.to_string());
            }
            skills.push(s.clone());
        }
        let keep = |arr: Option<&Value>| -> Vec<Value> {
            arr.and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter(|v| {
                    v.as_str()
                        .is_some_and(|s| own.contains(s) || builtin_skills.contains(s))
                })
                .cloned()
                .collect()
        };
        for p in entry
            .get("presets")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let Some(mut pobj) = p.as_object().cloned() else {
                continue;
            };
            pobj.insert("skills".to_string(), Value::Array(keep(pobj.get("skills"))));
            pobj.insert(
                "workerSkills".to_string(),
                Value::Array(keep(pobj.get("workerSkills"))),
            );
            presets.push(Value::Object(pobj));
        }
    }
    json!({ "skills": skills, "presets": presets })
}

/// Validate a plugin record header and extract normalized id + canonical folder path.
pub fn validate_record_header(
    record: &Value,
    active_ids: &BTreeSet<String>,
) -> Result<Value, String> {
    let Some(obj) = record.as_object() else {
        return Err("A plugin record is required.".to_string());
    };
    let id = obj
        .get("id")
        .and_then(Value::as_str)
        .map_or("", str::trim);
    let id_ok = !id.is_empty()
        && id.len() <= 120
        && id.bytes().next().is_some_and(|b| b.is_ascii_alphanumeric())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'/' | b'-'))
        && !id.split('/').any(|seg| seg == "." || seg == "..");
    if !id_ok {
        return Err("A plugin record needs a plain, unique id.".to_string());
    }
    if active_ids.contains(id) {
        return Err(format!("Plugin \"{id}\" is already active."));
    }
    let directory = obj
        .get("directory")
        .and_then(Value::as_str)
        .map_or("", str::trim);
    if directory.is_empty() {
        return Err(format!("Plugin \"{id}\" has no directory."));
    }
    let canon = fs::canonicalize(Path::new(directory))
        .map_err(|_| format!("Plugin \"{id}\" has no readable directory."))?;
    if !canon.is_dir() {
        return Err(format!("Plugin \"{id}\" directory is not a folder."));
    }
    let canon_str = canon.to_string_lossy();
    let clean_dir = canon_str.strip_prefix(r"\\?\").unwrap_or(&canon_str);
    Ok(json!({ "id": id, "directory": clean_dir }))
}

/// Inspect a normalized package manifest for Zenith/DSH loading rules.
pub fn check_native_manifest(
    pkg: Option<&Value>,
    entry_id: &str,
    ok: &BTreeSet<String>,
) -> Result<Value, String> {
    let Some(pkg_obj) = pkg.and_then(Value::as_object) else {
        return Ok(json!({ "tryClaude": true }));
    };
    let pkg_name = pkg_obj.get("name").and_then(Value::as_str).unwrap_or("");
    let pkg_ver = pkg_obj.get("version").and_then(Value::as_str).unwrap_or("");

    let zenith = pkg_obj.get("zenith");
    if let Some(z) = zenith
        && !z.is_object()
    {
        return Err(format!("Plugin \"{entry_id}\" has an invalid zenith field."));
    }
    if zenith.is_none() && !pkg_obj.contains_key("dsh") {
        return Ok(json!({ "tryClaude": true, "name": pkg_name, "version": pkg_ver }));
    }
    let dsh = pkg_obj.get("dsh");
    if let Some(d) = dsh
        && !d.is_object()
    {
        return Err(format!("Plugin \"{entry_id}\" has an invalid dsh field."));
    }
    let d_obj = dsh.and_then(Value::as_object);
    if let Some(eng) = d_obj
        .and_then(|d| d.get("engines"))
        .and_then(|e| e.get("dsh"))
        .filter(|v| !v.is_null())
    {
        let eng_str = eng.as_str().map_or_else(|| eng.to_string(), str::to_string);
        return Err(format!(
            "Plugin \"{entry_id}\" declares DeepSeek Harness engine {eng_str}; Zenith is not a DeepSeek Harness runtime and its dsh support is partial."
        ));
    }

    let mut merged = Map::new();
    if let Some(d) = d_obj {
        for (k, v) in d {
            merged.insert(k.clone(), v.clone());
        }
    }
    if let Some(z) = zenith.and_then(Value::as_object) {
        for (k, v) in z {
            merged.insert(k.clone(), v.clone());
        }
    }

    let unsupported_inject: Vec<String> = if let Some(d) = d_obj
        && let Some(inject_val) = d
            .get("inject")
            .or_else(|| d.get("services"))
            .or_else(|| d.get("service"))
    {
        required_inject(inject_val, ok)?
            .into_iter()
            .filter(|s| !ok.contains(s))
            .collect()
    } else {
        Vec::new()
    };

    Ok(json!({
        "tryClaude": false,
        "name": pkg_name,
        "version": pkg_ver,
        "z": Value::Object(merged),
        "hasBundle": d_obj.is_some_and(|d| d.contains_key("bundle")),
        "hasDshTools": d_obj.is_some_and(|d| d.contains_key("tools")),
        "unsupportedInject": unsupported_inject,
    }))
}

pub const DSH_COMPAT_VERSION: &str = "1";

const DSH_SCHEMASTERY_CJS: &str = r"'use strict';
const DEFAULT = Symbol('zenith.default');
function make(kind, meta) {
  const schema = {
    kind, meta,
    default(value) { return make(kind, { ...meta, [DEFAULT]: value }); },
    min() { return schema; }, max() { return schema; }, step() { return schema; },
    description() { return schema; }, role() { return schema; }, pattern() { return schema; },
    required() { return schema; }, optional() { return schema; }, hidden() { return schema; },
    defaultOf() { return meta[DEFAULT]; },
    toString() { return '[schemastery ' + kind + ']'; },
  };
  return schema;
}
const z = {
  object(shape) { return make('object', { shape: shape || {} }); },
  number() { return make('number', {}); },
  string() { return make('string', {}); },
  boolean() { return make('boolean', {}); },
  array(inner) { return make('array', { inner }); },
  dict(inner) { return make('dict', { inner }); },
  tuple(...items) { return make('tuple', { items }); },
  union(...items) { return make('union', { items }); },
  intersect(...items) { return make('intersect', { items }); },
  any() { return make('any', {}); },
  never() { return make('never', {}); },
  const(value) { return make('const', { value }); },
  literal(value) { return make('literal', { value }); },
  lazy(fn) { return make('lazy', { fn }); },
};
module.exports = z;
module.exports.default = z;
module.exports.object = z.object;
module.exports.number = z.number;
module.exports.string = z.string;
module.exports.boolean = z.boolean;
module.exports.array = z.array;
module.exports.dict = z.dict;
module.exports.tuple = z.tuple;
module.exports.union = z.union;
module.exports.intersect = z.intersect;
module.exports.any = z.any;
module.exports.never = z.never;
module.exports.const = z.const;
module.exports.literal = z.literal;
module.exports.lazy = z.lazy;
";

const DSH_TOOLS_CJS: &str = r"'use strict';
function defineTool(definition) {
  if (!definition || typeof definition !== 'object' || Array.isArray(definition)) throw new TypeError('defineTool expects a tool definition object.');
  return { ...definition };
}
module.exports = { defineTool };
module.exports.default = { defineTool };
module.exports.defineTool = defineTool;
";

/// Return DSH compatibility shim descriptors (`name`, `pkgJson`, `indexCjs`, `version`) for `ensureHostModules`.
#[must_use]
pub fn dsh_compat_specs() -> Value {
    let entries = [
        ("@deepseek-ai/schemastery", DSH_SCHEMASTERY_CJS),
        ("@deepseek-ai/dsh-tools", DSH_TOOLS_CJS),
    ];
    let list: Vec<Value> = entries
        .into_iter()
        .map(|(name, body)| {
            let pkg_json = serde_json::to_string_pretty(&json!({
                "name": name,
                "version": "0.0.0-zenith",
                "private": true,
                "main": "index.cjs",
                "exports": { ".": "./index.cjs" },
            }))
            .unwrap_or_default();
            json!({
                "parts": name.split('/').collect::<Vec<_>>(),
                "pkgJson": pkg_json,
                "indexCjs": body,
            })
        })
        .collect();
    json!({ "version": DSH_COMPAT_VERSION, "packages": list })
}

/// Resolve a plugin-relative path via `safe_plugin_path` and strip any Windows `\\?\` UNC prefix.
pub fn safe_path_str(root: &Path, rel: &str) -> Result<String, String> {
    let abs = safe_plugin_path(root, rel)?;
    let raw = abs.to_string_lossy();
    Ok(raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_string())
}

/// Scan builtin skill (`with_frontmatter = true`) or preset markdown filenames into slugified IDs.
#[must_use]
pub fn scan_builtin_ids(dir: &Path, with_frontmatter: bool, extra: &[String]) -> Vec<String> {
    let mut ids: BTreeSet<String> = extra.iter().map(|s| slug(s)).filter(|s| !s.is_empty()).collect();
    if let Ok(rd) = fs::read_dir(dir) {
        for ent in rd.flatten() {
            let name = ent.file_name().to_string_lossy().into_owned();
            if !name.to_ascii_lowercase().ends_with(".md") {
                continue;
            }
            let stem = &name[..name.len() - 3];
            let raw_id = if with_frontmatter {
                fs::read_to_string(ent.path())
                    .ok()
                    .map_or_else(|| stem.to_string(), |text| {
                        let parsed = parse_frontmatter(&text);
                        parsed
                            .head
                            .get("id")
                            .or_else(|| parsed.head.get("name"))
                            .map_or(stem, String::as_str)
                            .to_string()
                    })
            } else {
                stem.to_string()
            };
            let id = slug(&raw_id);
            if !id.is_empty() {
                ids.insert(id);
            }
        }
    }
    ids.into_iter().collect()
}

/// Detect whether `abs` is an ES module (`"module"`) or `CommonJS` (`"commonjs"`) by walking up to 8 `package.json` ancestors.
#[must_use]
pub fn module_type_for(abs: &Path) -> &'static str {
    if abs.extension().is_some_and(|ext| {
        ext.eq_ignore_ascii_case("mjs") || ext.eq_ignore_ascii_case("mts")
    }) {
        return "module";
    }
    let mut cur = abs.parent();
    for _ in 0..8 {
        let Some(dir) = cur else { break };
        let pkg_path = dir.join("package.json");
        if let Ok(raw) = fs::read_to_string(&pkg_path)
            && let Ok(v) = serde_json::from_str::<Value>(&raw)
        {
            return if v.get("type").and_then(Value::as_str) == Some("module") {
                "module"
            } else {
                "commonjs"
            };
        }
        let next = dir.parent();
        if next == Some(dir) {
            break;
        }
        cur = next;
    }
    "commonjs"
}

/// Format AJV validation errors into a concise single-line message.
#[must_use]
pub fn format_ajv_errors(tool_name: &str, errors: &[Value]) -> String {
    let joined: Vec<String> = errors
        .iter()
        .map(|e| {
            let path = e
                .get("instancePath")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or("/");
            let msg = e.get("message").and_then(Value::as_str).unwrap_or("invalid");
            format!("{path} {msg}")
        })
        .collect();
    format!("Invalid arguments for {tool_name}: {}", joined.join("; "))
}

/// Validate `inject` requirements against allowed services, returning an error message if any unsupported service is required.
pub fn check_inject_services(
    label: &str,
    inject: &Value,
    ok: &BTreeSet<String>,
) -> Result<(), String> {
    let req = required_inject(inject, ok)?;
    for name in req {
        if !ok.contains(&name) {
            return Err(format!(
                "Plugin \"{label}\" requires DeepSeek Harness service \"{name}\", not supported by Zenith."
            ));
        }
    }
    Ok(())
}

/// Read `package.json` from `dir`, returning `Ok(None)` if missing or `Err` on invalid JSON.
pub fn read_package_json(dir: &Path) -> Result<Option<Value>, String> {
    let file = dir.join("package.json");
    let Ok(raw) = fs::read_to_string(&file) else {
        return Ok(None);
    };
    serde_json::from_str(&raw)
        .map(Some)
        .map_err(|e| format!("Plugin package.json is not valid JSON: {e}"))
}

#[cfg(test)]
mod runtime_extra_tests {
    use super::*;

    #[test]
    fn module_type_and_ajv_errors() {
        assert_eq!(module_type_for(Path::new("foo/bar.mjs")), "module");
        assert_eq!(module_type_for(Path::new("foo/bar.mts")), "module");
        assert_eq!(module_type_for(Path::new("foo/bar.cjs")), "commonjs");
        let msg = format_ajv_errors(
            "my_tool",
            &[
                json!({ "instancePath": "/x", "message": "must be string" }),
                json!({ "instancePath": "", "message": "must have required property 'y'" }),
            ],
        );
        assert_eq!(
            msg,
            "Invalid arguments for my_tool: /x must be string; / must have required property 'y'"
        );
    }

    #[test]
    fn check_inject_rejects_unknown_service() {
        let ok: BTreeSet<String> = ["tools", "ui"].into_iter().map(str::to_string).collect();
        assert!(check_inject_services("demo", &json!(["tools"]), &ok).is_ok());
        let err = check_inject_services("demo", &json!(["database"]), &ok).unwrap_err();
        assert!(err.contains("database"));
    }
}
