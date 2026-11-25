//! Claude Code plugin / skill / marketplace directory loader matching `app/plugin-claude.cjs`.

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use zenith_core::textutil::{slug, squash};

const MAX_FILES: usize = 400;
const MAX_TEXT_BYTES: u64 = 256 * 1024;
const MAX_JSON_BYTES: u64 = 256 * 1024;
const MAX_DEPTH: usize = 4;

static VAR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}").expect("var re"));
static NAME_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$").expect("name re"));
static FRONT_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^\u{feff}?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$").expect("front re")
});
static VERSION_START_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\d+\.\d+\.\d+").expect("ver re"));
static URL_SCHEME_OR_VAR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(?i)(?:https?://|\$\{)").expect("url re"));
static GITHUB_REPO_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^https://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?/?$")
        .expect("gh repo re")
});

/// Expand `${CLAUDE_PLUGIN_ROOT}` and `${VAR:-fallback}` templates against `vars` + `env`.
pub fn expand_vars(
    text: &str,
    vars: &BTreeMap<String, String>,
    env: &BTreeMap<String, String>,
) -> String {
    VAR_RE
        .replace_all(text, |caps: &regex::Captures<'_>| {
            let name = caps.get(1).map_or("", |m| m.as_str());
            let fallback = caps.get(2).map(|m| m.as_str());
            if let Some(v) = vars.get(name) {
                return v.clone();
            }
            if let Some(v) = env.get(name)
                && !v.is_empty()
            {
                return v.clone();
            }
            fallback.unwrap_or("").to_string()
        })
        .into_owned()
}

/// Server descriptor in `.mcp.json` or manifest `mcpServers`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClaudeMcpServer {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub headers: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub args: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub env: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
}

/// Expanded MCP server launch specification.
#[derive(Debug, Clone, Serialize)]
pub struct LaunchSpec {
    pub command: String,
    pub args: Vec<String>,
    pub env: BTreeMap<String, String>,
    pub cwd: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub headers: Option<BTreeMap<String, String>>,
}

/// Expand all environment placeholders in `server` config cleanly.
pub fn launch(server: &ClaudeMcpServer, root: &str, env: &BTreeMap<String, String>) -> LaunchSpec {
    let mut vars = BTreeMap::new();
    vars.insert("CLAUDE_PLUGIN_ROOT".to_string(), root.to_string());
    let fix = |s: &str| expand_vars(s, &vars, env);
    if let Some(url) = &server.url {
        let headers = server
            .headers
            .as_ref()
            .map(|h| {
                h.iter()
                    .map(|(k, v)| (k.clone(), fix(v)))
                    .collect::<BTreeMap<_, _>>()
            })
            .unwrap_or_default();
        return LaunchSpec {
            command: String::new(),
            args: Vec::new(),
            env: BTreeMap::new(),
            cwd: String::new(),
            url: Some(fix(url)),
            headers: Some(headers),
        };
    }
    LaunchSpec {
        command: fix(server.command.as_deref().unwrap_or("")),
        args: server
            .args
            .as_deref()
            .unwrap_or(&[])
            .iter()
            .map(|a| fix(a))
            .collect(),
        env: server
            .env
            .as_ref()
            .map(|m| m.iter().map(|(k, v)| (k.clone(), fix(v))).collect())
            .unwrap_or_default(),
        cwd: server.cwd.as_deref().map_or_else(String::new, fix),
        url: None,
        headers: None,
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ClaudeSkill {
    pub id: String,
    pub title: String,
    #[serde(rename = "use")]
    pub use_for: String,
    pub body: String,
    pub file: String,
    pub dir: String,
    pub extras: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct ClaudeCommand {
    pub id: String,
    pub name: String,
    #[serde(rename = "use")]
    pub use_for: String,
    pub body: String,
    pub hint: String,
    pub file: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ClaudeAgent {
    pub id: String,
    pub name: String,
    #[serde(rename = "use")]
    pub use_for: String,
    pub body: String,
    pub model: String,
    pub file: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ClaudeHookEntry {
    pub event: String,
    pub matcher: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    pub command: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
    pub timeout: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeManifest {
    pub name: String,
    pub display_name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    pub license: String,
    pub homepage: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ClaudeCounts {
    pub skills: usize,
    pub commands: usize,
    pub agents: usize,
    pub mcp: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedClaudePlugin {
    pub layout: String,
    pub manifest: ClaudeManifest,
    pub skills: Vec<ClaudeSkill>,
    pub commands: Vec<ClaudeCommand>,
    pub agents: Vec<ClaudeAgent>,
    pub mcp: Vec<ClaudeMcpServer>,
    pub hooks: usize,
    pub hook_list: Vec<ClaudeHookEntry>,
    pub unsupported: Vec<String>,
    pub counts: ClaudeCounts,
}

#[derive(Debug, Clone, Serialize)]
pub struct MarketplacePlugin {
    pub name: String,
    pub description: String,
    pub version: String,
    pub category: String,
    pub source: Value,
    pub entry: Value,
}

#[derive(Debug, Clone, Serialize)]
pub struct LoadedMarketplace {
    pub name: String,
    pub description: String,
    pub plugins: Vec<MarketplacePlugin>,
}

fn under(root: &Path, rel: &str) -> Option<PathBuf> {
    let clean = rel.trim().replace('\\', "/");
    let mut stripped = clean.as_str();
    while let Some(next) = stripped.strip_prefix("./") {
        stripped = next.trim_start_matches('/');
    }
    if stripped.is_empty() || stripped == "." {
        return Some(root.to_path_buf());
    }
    if stripped.starts_with('/') || clean.contains('\0') {
        return None;
    }
    let bytes = stripped.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return None;
    }
    let mut cur = root.to_path_buf();
    for seg in stripped.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return None;
        }
        cur.push(seg);
        let st = fs::symlink_metadata(&cur).ok()?;
        if st.file_type().is_symlink() {
            return None;
        }
    }
    Some(cur)
}

fn read_text(file: &Path) -> Option<String> {
    let st = fs::symlink_metadata(file).ok()?;
    if !st.is_file() || st.file_type().is_symlink() || st.len() > MAX_TEXT_BYTES {
        return None;
    }
    fs::read_to_string(file)
        .ok()
        .map(|s| s.strip_prefix('\u{feff}').unwrap_or(&s).to_string())
}

fn read_json_raw_doc(file: &Path) -> Result<Option<(String, Value)>, String> {
    let Ok(st) = fs::symlink_metadata(file) else {
        return Ok(None);
    };
    let base = file.file_name().and_then(|s| s.to_str()).unwrap_or("file");
    if !st.is_file() || st.file_type().is_symlink() || st.len() > MAX_JSON_BYTES {
        return Err(format!("{base} is not a plain file of a sensible size."));
    }
    let raw = fs::read_to_string(file).map_err(|e| format!("{base} read error: {e}"))?;
    let clean = raw.strip_prefix('\u{feff}').unwrap_or(&raw).to_string();
    let parsed: Value =
        serde_json::from_str(&clean).map_err(|e| format!("{base} is not valid JSON: {e}"))?;
    Ok(Some((clean, parsed)))
}

fn read_json_doc(file: &Path) -> Result<Option<Value>, String> {
    Ok(read_json_raw_doc(file)?.map(|(_, v)| v))
}

fn json_string_at(bytes: &[u8], start: usize) -> Option<(String, usize)> {
    if bytes.get(start).copied() != Some(b'"') {
        return None;
    }
    let mut i = start + 1;
    let mut raw = Vec::new();
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\\' {
            if i + 1 < bytes.len() {
                raw.push(b);
                raw.push(bytes[i + 1]);
                i += 2;
                continue;
            }
            return None;
        }
        if b == b'"' {
            let quoted = format!("\"{}\"", String::from_utf8_lossy(&raw));
            let s = serde_json::from_str::<String>(&quoted)
                .unwrap_or_else(|_| String::from_utf8_lossy(&raw).into_owned());
            return Some((s, i + 1));
        }
        raw.push(b);
        i += 1;
    }
    None
}

/// Extract JSON object key names in source appearance order (matching V8/JS property order).
fn ordered_json_keys(raw: &str, target_key: Option<&str>) -> Vec<String> {
    let bytes = raw.as_bytes();
    let mut i = 0usize;
    let mut depth = 0i32;
    let mut target_depth: Option<i32> = if target_key.is_none() { Some(1) } else { None };
    let mut expect_key_at: Option<i32> = None;
    let mut keys = Vec::new();
    let mut last_key_at_depth1: Option<String> = None;

    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        if b == b'"' {
            if let Some((s, next)) = json_string_at(bytes, i) {
                if let Some(d) = target_depth
                    && depth == d
                    && expect_key_at == Some(d)
                {
                    keys.push(s.clone());
                    expect_key_at = None;
                } else if target_depth.is_none() && depth == 1 && expect_key_at == Some(1) {
                    last_key_at_depth1 = Some(s);
                    expect_key_at = None;
                }
                i = next;
                continue;
            }
        }
        match b {
            b'{' => {
                depth += 1;
                if target_depth.is_none()
                    && depth == 2
                    && last_key_at_depth1.as_deref() == target_key
                {
                    target_depth = Some(2);
                }
                if target_depth == Some(depth) {
                    expect_key_at = Some(depth);
                } else if target_depth.is_none() && depth == 1 {
                    expect_key_at = Some(1);
                }
            }
            b'}' => {
                if target_depth == Some(depth) && target_key.is_some() {
                    break;
                }
                if expect_key_at == Some(depth) {
                    expect_key_at = None;
                }
                depth -= 1;
            }
            b'[' => depth += 1,
            b']' => depth -= 1,
            b',' if (target_depth == Some(depth) || (target_depth.is_none() && depth == 1)) => {
                expect_key_at = Some(depth);
            }
            _ => {}
        }
        i += 1;
    }
    keys
}

fn ordered_map_keys<'a>(
    map: &'a Map<String, Value>,
    raw: Option<&str>,
    wrapper_key: Option<&str>,
) -> Vec<&'a String> {
    if let Some(text) = raw {
        let ordered = ordered_json_keys(text, wrapper_key);
        if !ordered.is_empty() {
            let mut out = Vec::with_capacity(map.len());
            let mut used = BTreeSet::new();
            for k in &ordered {
                if let Some((mk, _)) = map.get_key_value(k.as_str())
                    && used.insert(mk.as_str())
                {
                    out.push(mk);
                }
            }
            for mk in map.keys() {
                if used.insert(mk.as_str()) {
                    out.push(mk);
                }
            }
            return out;
        }
    }
    map.keys().collect()
}

fn parse_markdown_fm(raw: &str) -> (BTreeMap<String, String>, String) {
    let mut head = BTreeMap::new();
    let Some(caps) = FRONT_RE.captures(raw) else {
        return (head, raw.trim().to_string());
    };
    let fm = caps.get(1).map_or("", |m| m.as_str());
    let body = caps.get(2).map_or("", |m| m.as_str()).trim().to_string();
    let lines: Vec<&str> = fm.lines().collect();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        if !line.starts_with([' ', '\t'])
            && let Some((k, v)) = line.split_once(':')
        {
            let key = k.trim();
            if !key.is_empty()
                && key
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            {
                let v_trim = v.trim();
                if matches!(v_trim, ">" | ">-" | "|" | "|-") {
                    let mut folded = Vec::new();
                    i += 1;
                    while i < lines.len()
                        && (lines[i].starts_with([' ', '\t']) || lines[i].trim().is_empty())
                    {
                        let t = lines[i].trim();
                        if !t.is_empty() {
                            folded.push(t);
                        }
                        i += 1;
                    }
                    head.insert(key.to_string(), folded.join(" "));
                    continue;
                }
                let val = v_trim.trim_matches(['"', '\'']).to_string();
                head.insert(key.to_string(), val);
            }
        }
        i += 1;
    }
    (head, body)
}

fn as_str_list(v: Option<&Value>) -> Vec<String> {
    match v {
        Some(Value::String(s)) if !s.trim().is_empty() => vec![s.clone()],
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect(),
        _ => Vec::new(),
    }
}

fn rel_str(root: &Path, abs: &Path) -> String {
    abs.strip_prefix(root)
        .unwrap_or(abs)
        .to_string_lossy()
        .replace('\\', "/")
}

fn collect_md(root: &Path, spec: &str, skill_only: bool) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let Some(start) = under(root, spec) else {
        return out;
    };
    let Ok(st) = fs::symlink_metadata(&start) else {
        return out;
    };
    if st.is_file() {
        let is_md = start
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(|s| s.eq_ignore_ascii_case("md"));
        if is_md {
            out.push(start);
        }
        return out;
    }
    walk_md(&start, 0, skill_only, &mut out);
    out
}

fn walk_md(dir: &Path, depth: usize, skill_only: bool, out: &mut Vec<PathBuf>) {
    if out.len() >= MAX_FILES || depth > MAX_DEPTH {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    let mut ents: Vec<_> = rd.flatten().collect();
    ents.sort_by_key(std::fs::DirEntry::file_name);
    for ent in ents {
        let name = ent.file_name().to_string_lossy().into_owned();
        if name == "node_modules" || name.starts_with('.') {
            continue;
        }
        let p = ent.path();
        let Ok(lst) = fs::symlink_metadata(&p) else {
            continue;
        };
        if lst.file_type().is_symlink() {
            continue;
        }
        if lst.is_dir() {
            walk_md(&p, depth + 1, skill_only, out);
        } else if lst.is_file() {
            let is_md = p
                .extension()
                .and_then(|s| s.to_str())
                .is_some_and(|s| s.eq_ignore_ascii_case("md"));
            if is_md && (!skill_only || name.eq_ignore_ascii_case("SKILL.md")) {
                out.push(p);
            }
        }
    }
}

fn is_hook_event(event: &str) -> bool {
    matches!(
        event,
        "PreToolUse"
            | "PostToolUse"
            | "PostToolUseFailure"
            | "UserPromptSubmit"
            | "Stop"
            | "SubagentStop"
            | "TeammateIdle"
            | "TaskCompleted"
            | "SessionStart"
            | "SessionEnd"
            | "Notification"
            | "PreCompact"
            | "PermissionRequest"
    )
}

fn val_str(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        _ => String::new(),
    }
}

/// Does directory appear to contain a Claude Code plugin or skill layout?
pub fn looks_like_plugin(root: &Path) -> bool {
    if fs::symlink_metadata(root.join(".claude-plugin").join("plugin.json")).is_ok()
        || fs::symlink_metadata(root.join("SKILL.md")).is_ok()
        || fs::symlink_metadata(root.join(".mcp.json")).is_ok()
        || fs::symlink_metadata(root.join("hooks").join("hooks.json")).is_ok()
    {
        return true;
    }
    ["commands", "agents", "skills"]
        .iter()
        .any(|d| fs::symlink_metadata(root.join(d)).is_ok_and(|st| st.is_dir()))
}

/// Parse complete Claude Code plugin or standalone `SKILL.md` folder cleanly.
#[allow(clippy::too_many_lines)]
pub fn read_plugin(
    root: &Path,
    extra: Option<&Value>,
) -> Result<Option<LoadedClaudePlugin>, String> {
    let mut unsupported = Vec::new();
    let mut manifest = Map::new();
    let mfile = root.join(".claude-plugin").join("plugin.json");
    let has_manifest = fs::symlink_metadata(&mfile).is_ok();
    let mut raw_manifest: Option<String> = None;
    if has_manifest && let Some((raw, Value::Object(doc))) = read_json_raw_doc(&mfile)? {
        raw_manifest = Some(raw);
        manifest = doc;
    }
    if let Some(Value::Object(ex)) = extra {
        let mut merged = Map::new();
        for (k, v) in ex {
            if k != "name" && k != "source" {
                merged.insert(k.clone(), v.clone());
            }
        }
        for (k, v) in manifest {
            merged.insert(k, v);
        }
        if !merged.contains_key("name")
            && let Some(n) = ex.get("name")
        {
            merged.insert("name".to_string(), n.clone());
        }
        manifest = merged;
    }
    let only = |key: &str| -> bool {
        extra
            .and_then(Value::as_object)
            .is_some_and(|ex| ex.get("strict") == Some(&Value::Bool(false)) && ex.contains_key(key))
    };

    let mut skills = Vec::new();
    let mut seen_files = BTreeSet::new();
    let mut add_skill = |abs: &Path, fallback: &str| {
        if skills.len() >= MAX_FILES {
            return;
        }
        let abs_key = abs.to_string_lossy().into_owned();
        if !seen_files.insert(abs_key) {
            return;
        }
        let Some(text) = read_text(abs) else {
            return;
        };
        let (head, body) = parse_markdown_fm(&text);
        if body.is_empty() {
            return;
        }
        let name = head
            .get("name")
            .map(String::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(fallback);
        let dir = abs.parent().unwrap_or(root);
        let base_name = abs.file_name().and_then(|s| s.to_str()).unwrap_or("");
        let extras = fs::read_dir(dir).map_or(0, |rd| {
            rd.flatten()
                .filter(|e| {
                    let n = e.file_name().to_string_lossy().into_owned();
                    n != base_name && !n.starts_with('.')
                })
                .count()
        });
        let id_raw = slug(name);
        let id = if id_raw.is_empty() {
            let fb = slug(fallback);
            if fb.is_empty() {
                "skill".to_string()
            } else {
                fb
            }
        } else {
            id_raw
        };
        let use_raw = head
            .get("description")
            .or_else(|| head.get("when_to_use"))
            .map_or("", String::as_str);
        let dir_rel = rel_str(root, dir);
        skills.push(ClaudeSkill {
            id,
            title: squash(name, 120),
            use_for: squash(use_raw, 600),
            body,
            file: rel_str(root, abs),
            dir: if dir_rel.is_empty() {
                ".".to_string()
            } else {
                dir_rel
            },
            extras,
        });
    };

    if !only("skills") && fs::symlink_metadata(root.join("SKILL.md")).is_ok() {
        let fb = val_str(manifest.get("name"));
        let root_name = root
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("plugin");
        add_skill(
            &root.join("SKILL.md"),
            if fb.is_empty() { root_name } else { &fb },
        );
    }
    let mut skill_dirs = as_str_list(manifest.get("skills"));
    if !only("skills") {
        skill_dirs.insert(0, "skills".to_string());
    }
    for spec in skill_dirs {
        for abs in collect_md(root, &spec, true) {
            let fb = abs
                .parent()
                .and_then(|p| p.file_name())
                .and_then(|s| s.to_str())
                .unwrap_or("skill");
            add_skill(&abs, fb);
        }
    }

    let mut commands = Vec::new();
    let mut cmd_dirs = as_str_list(manifest.get("commands"));
    if !only("commands") {
        cmd_dirs.insert(0, "commands".to_string());
    }
    for spec in cmd_dirs {
        for abs in collect_md(root, &spec, false) {
            let Some(text) = read_text(&abs) else {
                continue;
            };
            let (head, body) = parse_markdown_fm(&text);
            if body.is_empty() {
                continue;
            }
            let base = under(root, &spec);
            let nested = if let Some(b) = base
                && fs::symlink_metadata(&b).is_ok_and(|s| s.is_dir())
            {
                let r = rel_str(&b, &abs);
                let no_ext = r
                    .strip_suffix(".md")
                    .or_else(|| r.strip_suffix(".MD"))
                    .unwrap_or(&r);
                no_ext.split('/').collect::<Vec<_>>().join(":")
            } else {
                abs.file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_string()
            };
            let name = head
                .get("name")
                .map(String::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or(&nested)
                .to_string();
            if commands.iter().any(|c: &ClaudeCommand| c.name == name) {
                continue;
            }
            let use_raw = head.get("description").map_or("", String::as_str);
            let hint_raw = head.get("argument-hint").map_or("", String::as_str);
            commands.push(ClaudeCommand {
                id: slug(&name),
                name,
                use_for: squash(use_raw, 600),
                body,
                hint: squash(hint_raw, 120),
                file: rel_str(root, &abs),
            });
        }
    }

    let mut agents = Vec::new();
    let mut agent_dirs = as_str_list(manifest.get("agents"));
    if !only("agents") {
        agent_dirs.insert(0, "agents".to_string());
    }
    for spec in agent_dirs {
        for abs in collect_md(root, &spec, false) {
            let Some(text) = read_text(&abs) else {
                continue;
            };
            let (head, body) = parse_markdown_fm(&text);
            if body.is_empty() {
                continue;
            }
            let fb = abs.file_stem().and_then(|s| s.to_str()).unwrap_or("");
            let name = head
                .get("name")
                .map(String::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or(fb)
                .to_string();
            if agents.iter().any(|a: &ClaudeAgent| a.name == name) {
                continue;
            }
            let use_raw = head.get("description").map_or("", String::as_str);
            let model = head
                .get("model")
                .map_or("", String::as_str)
                .to_ascii_lowercase();
            agents.push(ClaudeAgent {
                id: slug(&name),
                name,
                use_for: squash(use_raw, 600),
                body,
                model,
                file: rel_str(root, &abs),
            });
        }
    }

    let mcp = collect_mcp_servers(root, &manifest, raw_manifest.as_deref(), &mut unsupported);
    let (hooks_count, hook_list) =
        collect_hooks(root, &manifest, raw_manifest.as_deref(), &mut unsupported);
    if manifest.contains_key("lspServers") {
        unsupported.push("LSP servers: Zenith has none".to_string());
    }
    if manifest.contains_key("outputStyles") {
        unsupported.push("output styles: Zenith has none".to_string());
    }

    let root_skill = !only("skills")
        && fs::symlink_metadata(root.join("SKILL.md")).is_ok()
        && !has_manifest
        && commands.is_empty()
        && agents.is_empty()
        && mcp.is_empty();
    let any = has_manifest
        || !skills.is_empty()
        || !commands.is_empty()
        || !agents.is_empty()
        || !mcp.is_empty()
        || hooks_count > 0
        || extra.is_some_and(Value::is_object);
    if !any {
        return Ok(None);
    }

    let m_name = val_str(manifest.get("name"));
    let fallback_title = if root_skill {
        skills.first().map_or("", |s| s.title.as_str())
    } else {
        ""
    };
    let root_folder = root
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("plugin");
    let raw_name = if !m_name.is_empty() {
        m_name
    } else if !fallback_title.is_empty() {
        fallback_title.to_string()
    } else {
        root_folder.to_string()
    };
    let pkg_name = if NAME_RE.is_match(&raw_name) {
        raw_name.clone()
    } else {
        let s = slug(&raw_name);
        if s.is_empty() {
            "plugin".to_string()
        } else {
            s
        }
    };
    let ver = val_str(manifest.get("version"));
    let version = if VERSION_START_RE.is_match(&ver) {
        ver
    } else {
        "0.0.0".to_string()
    };
    let desc_src = val_str(manifest.get("description"));
    let desc = if desc_src.is_empty() {
        skills
            .first()
            .map_or("", |s| s.use_for.as_str())
            .to_string()
    } else {
        desc_src
    };
    let author = match manifest.get("author") {
        Some(Value::Object(o)) => val_str(o.get("name")),
        other => val_str(other),
    };
    let display_name = {
        let dn = val_str(manifest.get("displayName"));
        if dn.is_empty() { raw_name } else { dn }
    };

    Ok(Some(LoadedClaudePlugin {
        layout: if root_skill { "skill" } else { "plugin" }.to_string(),
        manifest: ClaudeManifest {
            name: pkg_name,
            display_name,
            version,
            description: squash(&desc, 1000),
            author,
            license: val_str(manifest.get("license")),
            homepage: val_str(manifest.get("homepage")),
        },
        counts: ClaudeCounts {
            skills: skills.len(),
            commands: commands.len(),
            agents: agents.len(),
            mcp: mcp.len(),
        },
        skills,
        commands,
        agents,
        mcp,
        hooks: hooks_count,
        hook_list,
        unsupported,
    }))
}

#[allow(clippy::too_many_lines)]
fn take_mcp_doc(
    raw_json: Option<&str>,
    doc: &Value,
    where_str: &str,
    found: &mut Vec<ClaudeMcpServer>,
    unsupported: &mut Vec<String>,
) {
    let Some(obj) = doc.as_object() else {
        return;
    };
    let (map, wrapper) = if let Some(inner) = obj.get("mcpServers").and_then(Value::as_object) {
        (inner, Some("mcpServers"))
    } else {
        (obj, None)
    };
    for name in ordered_map_keys(map, raw_json, wrapper) {
        let Some(raw) = map.get(name) else {
            continue;
        };
        if !NAME_RE.is_match(name) {
            continue;
        }
        let Some(ro) = raw.as_object() else {
            continue;
        };
        let kind = ro
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_ascii_lowercase();
        if kind == "ws" || kind == "websocket" {
            unsupported.push(format!(
                "MCP server \"{name}\" is a WebSocket server ({where_str}); Zenith reaches servers over stdio, https and SSE"
            ));
            continue;
        }
        if ro.contains_key("url") || matches!(kind.as_str(), "http" | "sse" | "streamable-http") {
            let url = ro
                .get("url")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            if !URL_SCHEME_OR_VAR_RE.is_match(&url) {
                unsupported.push(format!(
                    "MCP server \"{name}\" has no usable address ({where_str})"
                ));
                continue;
            }
            let headers = ro
                .get("headers")
                .and_then(Value::as_object)
                .map(|hm| {
                    hm.iter()
                        .filter_map(|(k, v)| match v {
                            Value::String(s) => Some((k.clone(), s.clone())),
                            Value::Number(n) => Some((k.clone(), n.to_string())),
                            Value::Bool(b) => Some((k.clone(), b.to_string())),
                            _ => None,
                        })
                        .take(20)
                        .collect()
                })
                .unwrap_or_default();
            found.push(ClaudeMcpServer {
                name: name.clone(),
                url: Some(url),
                headers: Some(headers),
                command: None,
                args: None,
                env: None,
                cwd: None,
            });
            continue;
        }
        let Some(cmd) = ro
            .get("command")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            unsupported.push(format!("MCP server \"{name}\" has no command"));
            continue;
        };
        let args = ro
            .get("args")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .map(|v| match v {
                        Value::String(s) => s.clone(),
                        other => other.to_string(),
                    })
                    .take(40)
                    .collect()
            })
            .unwrap_or_default();
        let env = ro
            .get("env")
            .and_then(Value::as_object)
            .map(|em| {
                em.iter()
                    .filter_map(|(k, v)| match v {
                        Value::String(s) => Some((k.clone(), s.clone())),
                        Value::Number(n) => Some((k.clone(), n.to_string())),
                        Value::Bool(b) => Some((k.clone(), b.to_string())),
                        _ => None,
                    })
                    .take(40)
                    .collect()
            })
            .unwrap_or_default();
        let cwd = ro
            .get("cwd")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        found.push(ClaudeMcpServer {
            name: name.clone(),
            url: None,
            headers: None,
            command: Some(cmd.to_string()),
            args: Some(args),
            env: Some(env),
            cwd: Some(cwd),
        });
    }
}

fn collect_mcp_servers(
    root: &Path,
    manifest: &Map<String, Value>,
    raw_manifest: Option<&str>,
    unsupported: &mut Vec<String>,
) -> Vec<ClaudeMcpServer> {
    let mut found = Vec::new();
    match read_json_raw_doc(&root.join(".mcp.json")) {
        Ok(Some((raw, doc))) => {
            take_mcp_doc(Some(&raw), &doc, ".mcp.json", &mut found, unsupported);
        }
        Ok(None) => {}
        Err(e) => unsupported.push(e),
    }
    match manifest.get("mcpServers") {
        Some(Value::String(_) | Value::Array(_)) => {
            for spec in as_str_list(manifest.get("mcpServers")) {
                let Some(file) = under(root, &spec) else {
                    unsupported.push(format!("mcpServers path \"{spec}\" is outside the plugin"));
                    continue;
                };
                match read_json_raw_doc(&file) {
                    Ok(Some((raw, doc))) => {
                        take_mcp_doc(Some(&raw), &doc, &spec, &mut found, unsupported);
                    }
                    Ok(None) => {}
                    Err(e) => unsupported.push(e),
                }
            }
        }
        Some(doc @ Value::Object(_)) => {
            take_mcp_doc(raw_manifest, doc, "plugin.json", &mut found, unsupported);
        }
        _ => {}
    }

    let mut seen = BTreeSet::new();
    found
        .into_iter()
        .filter(|s| seen.insert(s.name.clone()))
        .collect()
}

#[allow(clippy::too_many_lines)]
fn collect_hooks(
    root: &Path,
    manifest: &Map<String, Value>,
    raw_manifest: Option<&str>,
    unsupported: &mut Vec<String>,
) -> (usize, Vec<ClaudeHookEntry>) {
    let mut n = 0usize;
    let mut skipped = 0usize;
    let mut list = Vec::new();
    let mut take = |raw_json: Option<&str>, doc: Value| {
        let Some(obj) = doc.as_object() else {
            return;
        };
        let (h, wrapper) = if let Some(inner) = obj.get("hooks").and_then(Value::as_object) {
            (inner, Some("hooks"))
        } else {
            (obj, None)
        };
        for event in ordered_map_keys(h, raw_json, wrapper) {
            let Some(groups_val) = h.get(event) else {
                continue;
            };
            let groups: Vec<&Value> = match groups_val {
                Value::Array(arr) => arr.iter().collect(),
                other => vec![other],
            };
            for g in groups {
                n += 1;
                let g_obj = g.as_object();
                let cmds: Vec<&Map<String, Value>> = g_obj
                    .and_then(|o| o.get("hooks"))
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(Value::as_object)
                            .filter(|x| {
                                let t = x.get("type").and_then(Value::as_str).unwrap_or("");
                                (t == "command"
                                    && x.get("command")
                                        .and_then(Value::as_str)
                                        .is_some_and(|s| !s.trim().is_empty()))
                                    || ((t == "prompt" || t == "agent")
                                        && x.get("prompt")
                                            .and_then(Value::as_str)
                                            .is_some_and(|s| !s.trim().is_empty()))
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                if !is_hook_event(event) || cmds.is_empty() {
                    skipped += 1;
                    continue;
                }
                let matcher: String = g_obj
                    .and_then(|o| o.get("matcher"))
                    .map(|v| val_str(Some(v)))
                    .unwrap_or_default()
                    .chars()
                    .take(200)
                    .collect();
                for x in cmds.into_iter().take(8) {
                    let t_num = match x.get("timeout").and_then(Value::as_u64) {
                        Some(0) | None => 30,
                        Some(v) => v.clamp(1, 120),
                    };
                    let typ = x.get("type").and_then(Value::as_str).unwrap_or("");
                    if typ == "command" {
                        let cmd: String = x
                            .get("command")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .trim()
                            .chars()
                            .take(2000)
                            .collect();
                        list.push(ClaudeHookEntry {
                            event: event.clone(),
                            matcher: matcher.clone(),
                            kind: None,
                            command: cmd,
                            prompt: None,
                            timeout: t_num,
                        });
                    } else {
                        let prompt: String = x
                            .get("prompt")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .trim()
                            .chars()
                            .take(4000)
                            .collect();
                        list.push(ClaudeHookEntry {
                            event: event.clone(),
                            matcher: matcher.clone(),
                            kind: Some(typ.to_string()),
                            command: String::new(),
                            prompt: Some(prompt),
                            timeout: t_num,
                        });
                    }
                }
            }
        }
    };

    if let Ok(Some((raw, doc))) = read_json_raw_doc(&root.join("hooks").join("hooks.json")) {
        take(Some(&raw), doc);
    }
    for spec in as_str_list(manifest.get("hooks")) {
        if let Some(file) = under(root, &spec)
            && let Ok(Some((raw, doc))) = read_json_raw_doc(&file)
        {
            take(Some(&raw), doc);
        }
    }
    if let Some(val @ Value::Object(_)) = manifest.get("hooks") {
        take(raw_manifest, val.clone());
    }
    if skipped > 0 {
        let suf = if skipped == 1 { "y" } else { "ies" };
        unsupported.push(format!(
            "hooks ({skipped} entr{suf}): Zenith runs the hooks (commands, prompts and agents) of PreToolUse, PostToolUse, PostToolUseFailure, UserPromptSubmit, Stop, SubagentStop, TeammateIdle, TaskCompleted, SessionStart, SessionEnd, Notification, PreCompact and PermissionRequest only, so these never run"
        ));
    }
    list.truncate(32);
    (n, list)
}

/// Parse `.claude-plugin/marketplace.json` catalogue cleanly.
pub fn read_marketplace(root: &Path) -> Result<Option<LoadedMarketplace>, String> {
    let file = root.join(".claude-plugin").join("marketplace.json");
    let Some(doc) = read_json_doc(&file)? else {
        return Ok(None);
    };
    let Some(obj) = doc.as_object() else {
        return Err("marketplace.json has no plugins list.".to_string());
    };
    let Some(arr) = obj.get("plugins").and_then(Value::as_array) else {
        return Err("marketplace.json has no plugins list.".to_string());
    };
    let meta = obj.get("metadata").and_then(Value::as_object);
    let raw_root = meta
        .and_then(|m| m.get("pluginRoot"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .replace('\\', "/");
    let plugin_root = raw_root
        .trim_start_matches("./")
        .trim_end_matches('/')
        .to_string();

    let mut plugins = Vec::new();
    for raw in arr.iter().take(500) {
        let Some(po) = raw.as_object() else {
            continue;
        };
        let name = po.get("name").and_then(Value::as_str).unwrap_or("");
        if !NAME_RE.is_match(name) {
            continue;
        }
        let desc = po.get("description").and_then(Value::as_str).unwrap_or("");
        let source = parse_marketplace_source(po.get("source"), &plugin_root);
        plugins.push(MarketplacePlugin {
            name: name.to_string(),
            description: squash(desc, 400),
            version: val_str(po.get("version")),
            category: val_str(po.get("category")),
            source,
            entry: raw.clone(),
        });
    }
    let m_name = val_str(obj.get("name"));
    let m_desc = meta
        .and_then(|m| m.get("description"))
        .or_else(|| obj.get("description"))
        .and_then(Value::as_str)
        .unwrap_or("");
    Ok(Some(LoadedMarketplace {
        name: if m_name.is_empty() {
            "marketplace".to_string()
        } else {
            m_name
        },
        description: squash(m_desc, 400),
        plugins,
    }))
}

#[allow(clippy::too_many_lines)]
fn parse_marketplace_source(raw: Option<&Value>, plugin_root: &str) -> Value {
    if let Some(Value::String(s)) = raw {
        let text = s.trim().replace('\\', "/");
        let explicit = text == "." || text.starts_with("./");
        let bare = !explicit
            && !plugin_root.is_empty()
            && text
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '/' | '-'))
            && text
                .chars()
                .next()
                .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
        if !explicit && !bare {
            return serde_json::json!({
                "kind": "unsupported",
                "why": format!("source \"{}\" is not a path inside the repository", squash(s, 80)),
            });
        }
        let tail = text.trim_start_matches("./").trim_end_matches('/');
        let joined = if bare && !plugin_root.is_empty() {
            if tail.is_empty() || tail == "." {
                plugin_root.to_string()
            } else {
                format!("{plugin_root}/{tail}")
            }
        } else if tail == "." {
            String::new()
        } else {
            tail.to_string()
        };
        let clean = joined
            .split('/')
            .filter(|seg| !seg.is_empty())
            .collect::<Vec<_>>()
            .join("/");
        if clean.split('/').any(|seg| seg == ".." || seg == ".") {
            return serde_json::json!({
                "kind": "unsupported",
                "why": "the source path leaves the repository",
            });
        }
        return serde_json::json!({ "kind": "path", "path": clean });
    }
    let Some(obj) = raw.and_then(Value::as_object) else {
        return serde_json::json!({ "kind": "unsupported", "why": "no source" });
    };
    let kind = obj
        .get("source")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    let github_spec = |repo: String| -> Value {
        let git_ref = val_str(obj.get("ref"));
        let folder = val_str(obj.get("path"))
            .trim_start_matches("./")
            .trim_end_matches('/')
            .to_string();
        if !git_ref.is_empty()
            && (git_ref.len() > 200
                || git_ref.starts_with('-')
                || git_ref
                    .split('/')
                    .any(|x| x.is_empty() || x == "." || x == "..")
                || !git_ref
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '/' | '-')))
        {
            return serde_json::json!({
                "kind": "unsupported",
                "why": format!("the branch or tag \"{}\" is not a plain name", squash(&git_ref, 60)),
            });
        }
        if !folder.is_empty()
            && (folder.starts_with('/')
                || folder.contains('\\')
                || folder.bytes().any(|b| b < 0x20 || b == 0x7f)
                || (folder.len() >= 2
                    && folder.as_bytes()[0].is_ascii_alphabetic()
                    && folder.as_bytes()[1] == b':')
                || folder
                    .split('/')
                    .any(|x| x.is_empty() || x == "." || x == ".."))
        {
            return serde_json::json!({
                "kind": "unsupported",
                "why": format!("the folder \"{}\" is not a path inside the repository", squash(&folder, 60)),
            });
        }
        serde_json::json!({ "kind": "github", "repo": repo, "ref": git_ref, "path": folder })
    };

    if kind == "github" {
        let repo = obj.get("repo").and_then(Value::as_str).unwrap_or("");
        let valid = repo.split_once('/').is_some_and(|(a, b)| {
            !a.is_empty()
                && !b.is_empty()
                && !b.contains('/')
                && NAME_RE.is_match(a)
                && NAME_RE.is_match(b)
        });
        if !valid {
            return serde_json::json!({ "kind": "unsupported", "why": "a GitHub source without a valid repo" });
        }
        return github_spec(repo.to_string());
    }
    if matches!(kind.as_str(), "url" | "git" | "git-subdir") {
        let u = obj.get("url").and_then(Value::as_str).unwrap_or("").trim();
        if let Some(caps) = GITHUB_REPO_RE.captures(u) {
            let repo = format!(
                "{}/{}",
                caps.get(1).map_or("", |m| m.as_str()),
                caps.get(2).map_or("", |m| m.as_str())
            );
            return github_spec(repo);
        }
        return serde_json::json!({
            "kind": "unsupported",
            "why": format!("only GitHub repositories can be installed (this one is {})", squash(u, 80)),
        });
    }
    serde_json::json!({
        "kind": "unsupported",
        "why": format!("a \"{kind}\" source, which Zenith cannot install"),
    })
}
