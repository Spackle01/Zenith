//! Native manifest validation, MCP registry extraction, sparse checkout pattern compilation,
//! and plugin registry sanitization/projection matching `app/plugin-store.cjs`.

use crate::{claude, store};
use regex::Regex;
use serde::Serialize;
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;
use std::sync::LazyLock;

const MAX_MANIFEST_BYTES: u64 = 256 * 1024;
const MAX_CONFIG_BYTES: usize = 64 * 1024;

const CAPABILITIES: &[&str] = &[
    "code",
    "skills",
    "instructions",
    "tools",
    "styles",
    "renderer",
    "presets",
    "mcp",
    "mcp-servers",
    "hooks",
    "provider",
];

const KINDS: &[&str] = &["zenith", "dsh", "claude", "skill", "mcp"];
const STATUSES: &[&str] = &["enabled", "disabled", "error"];

const NOT_A_PLUGIN: &str = "Not a Zenith plugin: it has no \"zenith\" or \"dsh\" manifest in package.json and no Claude Code plugin or skill layout (.claude-plugin/plugin.json, skills/, commands/, agents/, .mcp.json or SKILL.md).";

static ID_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$").expect("id re"));
static NAME_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:@[a-z0-9][a-z0-9._~-]*/)?[a-z0-9][a-z0-9._~-]*$").expect("name re")
});
static VERSION_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$")
        .expect("version re")
});
static VERSION_RANGE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[\^~<>=*v0-9A-Za-z.+ -]+$").expect("range re"));
static ENV_KEY_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z_][A-Za-z0-9_]{0,99}$").expect("env key re"));
static FN_PREFIX_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*\(?\s*(?:async\s+)?function\b").expect("fn re"));

#[derive(Debug, Clone, Serialize)]
pub struct McpRegistryEntry {
    pub name: String,
    pub version: String,
    pub description: String,
    pub package: String,
    pub args: Vec<String>,
}

/// Extract NPM + stdio MCP descriptor from a `server.json` registry document.
pub fn parse_mcp_registry(doc: &Value) -> Option<McpRegistryEntry> {
    let obj = doc.as_object()?;
    let packages = obj.get("packages")?.as_array()?;
    let pkg = packages.iter().find(|p| {
        let Some(po) = p.as_object() else {
            return false;
        };
        let is_npm = po.get("registryType").and_then(Value::as_str) == Some("npm");
        let ident = po
            .get("identifier")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let valid_ident = !ident.is_empty() && ident.len() <= 214 && NAME_RE.is_match(ident);
        let is_stdio = po
            .get("transport")
            .and_then(Value::as_object)
            .and_then(|t| t.get("type"))
            .and_then(Value::as_str)
            == Some("stdio");
        is_npm && valid_ident && is_stdio
    })?;
    let po = pkg.as_object()?;
    let ident = po.get("identifier").and_then(Value::as_str)?.to_string();
    let args: Vec<String> = po
        .get("packageArguments")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|a| {
                    let ao = a.as_object()?;
                    if ao.get("type").and_then(Value::as_str) != Some("positional") {
                        return None;
                    }
                    let val = ao.get("value").and_then(Value::as_str)?;
                    if !val.is_empty() && val.len() <= 300 {
                        Some(val.to_string())
                    } else {
                        None
                    }
                })
                .take(20)
                .collect()
        })
        .unwrap_or_default();

    let title = obj
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map_or_else(
            || ident.clone(),
            |s| s.chars().take(120).collect::<String>(),
        );
    let ver = po
        .get("version")
        .and_then(Value::as_str)
        .filter(|v| VERSION_RE.is_match(v))
        .map_or_else(
            || {
                obj.get("version")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .chars()
                    .take(64)
                    .collect()
            },
            ToString::to_string,
        );
    let description = obj
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .take(500)
        .collect();

    Some(McpRegistryEntry {
        name: title,
        version: ver,
        description,
        package: ident,
        args,
    })
}

fn list_of_strings(val: Option<&Value>) -> Vec<String> {
    match val {
        Some(Value::String(s)) => vec![s.clone()],
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(Value::as_str)
            .map(ToString::to_string)
            .collect(),
        _ => Vec::new(),
    }
}

fn value_as_list(val: &Value) -> Vec<&Value> {
    match val {
        Value::String(_) => vec![val],
        Value::Array(arr) => arr.iter().collect(),
        _ => Vec::new(),
    }
}

fn string_array(value: Option<&Value>, field: &str) -> Result<Vec<String>, String> {
    let Some(v) = value else {
        return Ok(Vec::new());
    };
    let arr = value_as_list(v);
    if arr.is_empty() {
        return Err(format!(
            "Manifest field \"{field}\" must be a string or an array of strings."
        ));
    }
    if arr.len() > 200 {
        return Err(format!(
            "Manifest field \"{field}\" lists too many entries."
        ));
    }
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let Some(s) = item.as_str() else {
            return Err(format!("Manifest field \"{field}\" has an invalid entry."));
        };
        if s.trim().is_empty() || s.len() > 300 {
            return Err(format!("Manifest field \"{field}\" has an invalid entry."));
        }
        out.push(s.to_string());
    }
    Ok(out)
}

fn is_renderer_script(v: &str) -> bool {
    FN_PREFIX_RE.is_match(v) || v.contains("=>")
}

/// Validate a manifest file reference inside `root`.
pub fn declared_file(root: &Path, raw: &str, field: &str, kind: &str) -> Result<String, String> {
    let mut rel = raw.to_string();
    while let Some(stripped) = rel.strip_prefix("./") {
        rel = stripped.trim_start_matches('/').to_string();
    }
    if rel.is_empty() && raw.starts_with("./") {
        rel = ".".to_string();
    }
    if rel == "." {
        if kind == "file" {
            return Err(format!(
                "Manifest field \"{field}\" must name a file, not the repository root."
            ));
        }
        return Ok(".".to_string());
    }
    if !store::safe_relative(&rel) {
        return Err(format!(
            "Manifest field \"{field}\" must be a safe relative path inside the repository."
        ));
    }
    let mut candidate = root.to_path_buf();
    for seg in rel.split('/') {
        candidate.push(seg);
    }
    let st = fs::symlink_metadata(&candidate)
        .map_err(|_| format!("Manifest field \"{field}\" points to a missing file: {rel}"))?;
    if st.file_type().is_symlink() {
        return Err(format!(
            "Manifest field \"{field}\" is a symlink or junction: {rel}"
        ));
    }
    if kind == "file" && !st.is_file() {
        return Err(format!("Manifest field \"{field}\" must be a file: {rel}"));
    }
    if !st.is_file() && !st.is_dir() {
        return Err(format!(
            "Manifest field \"{field}\" has an unsupported type: {rel}"
        ));
    }
    Ok(rel)
}

fn value_as_manifest_str(val: &Value) -> String {
    match val {
        Value::String(s) => s.clone(),
        Value::Null => "null".to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        _ => "[object Object]".to_string(),
    }
}

/// Inspect a directory as either a native Zenith/DSH package or a Claude plugin / skill bundle.
pub fn inspect_package(root: &Path, extra: Option<&Value>) -> Result<Value, String> {
    let pkg_path = root.join("package.json");
    let mut pkg: Option<Value> = None;
    if let Ok(st) = fs::symlink_metadata(&pkg_path)
        && st.is_file()
        && !st.file_type().is_symlink()
        && st.len() <= MAX_MANIFEST_BYTES
        && let Ok(raw) = fs::read_to_string(&pkg_path)
        && let Ok(parsed) = serde_json::from_str::<Value>(&raw)
    {
        pkg = Some(parsed);
    }
    let native = pkg
        .as_ref()
        .and_then(Value::as_object)
        .is_some_and(|o| o.contains_key("zenith") || o.contains_key("dsh"));
    if !native && (extra.is_some_and(|e| !e.is_null()) || claude::looks_like_plugin(root)) {
        return inspect_claude(root, extra);
    }
    inspect_native(root)
}

#[allow(clippy::too_many_lines)]
fn inspect_claude(root: &Path, extra: Option<&Value>) -> Result<Value, String> {
    let found = claude::read_plugin(root, extra)?.ok_or_else(|| NOT_A_PLUGIN.to_string())?;
    let mut caps = BTreeSet::new();
    if !found.skills.is_empty() || !found.commands.is_empty() {
        caps.insert("skills");
    }
    if !found.agents.is_empty() {
        caps.insert("presets");
    }
    if !found.mcp.is_empty() {
        caps.insert("mcp-servers");
    }
    if !found.hook_list.is_empty() {
        caps.insert("hooks");
    }
    if caps.is_empty() {
        let detail = if found.unsupported.is_empty() {
            String::new()
        } else {
            let preview: Vec<&str> = found
                .unsupported
                .iter()
                .take(3)
                .map(String::as_str)
                .collect();
            format!(" ({})", preview.join("; "))
        };
        return Err(format!(
            "Nothing in this plugin can run in Zenith: it has no skills, commands, agents, MCP servers or tool hooks{detail}."
        ));
    }
    let kind = if found.layout == "skill" {
        "skill"
    } else {
        "claude"
    };
    let mut manifest = serde_json::to_value(&found.manifest).unwrap_or_else(|_| json!({}));
    if let Some(obj) = manifest.as_object_mut() {
        obj.insert(
            "claude".to_string(),
            json!({ "layout": found.layout, "counts": found.counts }),
        );
    }
    let capabilities: Vec<&str> = CAPABILITIES
        .iter()
        .copied()
        .filter(|c| caps.contains(c))
        .collect();
    let notes: Vec<String> = found.unsupported.iter().take(12).cloned().collect();
    let runs_code = !found.mcp.is_empty() || found.hook_list.iter().any(|h| !h.command.is_empty());
    let hooks: Vec<Value> = found
        .hook_list
        .iter()
        .map(|h| {
            if let Some(kind) = h.kind.as_deref()
                && !kind.is_empty()
            {
                let prompt_preview: String = h
                    .prompt
                    .as_deref()
                    .unwrap_or("")
                    .chars()
                    .take(300)
                    .collect();
                json!({
                    "event": h.event,
                    "matcher": h.matcher,
                    "command": "",
                    "kind": kind,
                    "prompt": prompt_preview,
                })
            } else {
                json!({
                    "event": h.event,
                    "matcher": h.matcher,
                    "command": h.command.chars().take(300).collect::<String>(),
                })
            }
        })
        .collect();
    let servers: Vec<Value> = found
        .mcp
        .iter()
        .map(|s| {
            if let Some(url) = &s.url {
                let header_keys: Vec<String> = s
                    .headers
                    .as_ref()
                    .map(|m| m.keys().cloned().collect())
                    .unwrap_or_default();
                json!({ "name": s.name, "url": url, "headers": header_keys })
            } else {
                let mut parts = vec![s.command.clone().unwrap_or_default()];
                if let Some(args) = &s.args {
                    parts.extend(args.iter().cloned());
                }
                let cmd_line: String = parts.join(" ").chars().take(300).collect();
                json!({ "name": s.name, "command": cmd_line })
            }
        })
        .collect();

    Ok(json!({
        "kind": kind,
        "manifest": manifest,
        "capabilities": capabilities,
        "entry": Value::Null,
        "dependencies": {},
        "notes": notes,
        "runsCode": runs_code,
        "hooks": hooks,
        "servers": servers,
        "counts": found.counts,
    }))
}

#[allow(clippy::too_many_lines)]
fn inspect_native(root: &Path) -> Result<Value, String> {
    let pkg_path = root.join("package.json");
    let st = fs::symlink_metadata(&pkg_path)
        .map_err(|_| format!("package.json is missing. {NOT_A_PLUGIN}"))?;
    if st.file_type().is_symlink() {
        return Err("package.json may not be a symlink or junction.".to_string());
    }
    if !st.is_file() {
        return Err("package.json is not a regular file.".to_string());
    }
    if st.len() > MAX_MANIFEST_BYTES {
        return Err(format!(
            "package.json is too large (limit {} KB).",
            MAX_MANIFEST_BYTES / 1024
        ));
    }
    let raw = fs::read_to_string(&pkg_path)
        .map_err(|e| format!("package.json could not be read: {e}"))?;
    let pkg: Value =
        serde_json::from_str(&raw).map_err(|e| format!("package.json is not valid JSON: {e}"))?;
    let Some(pkg_obj) = pkg.as_object() else {
        return Err("package.json must contain a JSON object.".to_string());
    };
    let name = pkg_obj
        .get("name")
        .and_then(Value::as_str)
        .filter(|s| NAME_RE.is_match(s) && s.len() <= 214)
        .ok_or_else(|| "package.json \"name\" must be a valid package name.".to_string())?;
    let _ = name;
    let ver = pkg_obj
        .get("version")
        .and_then(Value::as_str)
        .filter(|s| VERSION_RE.is_match(s))
        .ok_or_else(|| "package.json \"version\" must be a semantic version.".to_string())?;
    let _ = ver;
    if let Some(desc) = pkg_obj.get("description") {
        let Some(ds) = desc.as_str() else {
            return Err("package.json \"description\" must be a string.".to_string());
        };
        if ds.len() > 1000 {
            return Err("package.json \"description\" is too long.".to_string());
        }
    }

    let zen = pkg_obj.get("zenith");
    let dsh = pkg_obj.get("dsh");
    if zen.is_none() && dsh.is_none() {
        return Err(NOT_A_PLUGIN.to_string());
    }
    if let Some(z) = zen
        && !z.is_object()
    {
        return Err("package.json \"zenith\" must be an object.".to_string());
    }
    if let Some(d) = dsh
        && !d.is_object()
    {
        return Err("package.json \"dsh\" must be an object.".to_string());
    }

    let mut declared: BTreeSet<&'static str> = BTreeSet::new();
    let mut entry: Option<String> = None;

    if let Some(zen_obj) = zen.and_then(Value::as_object) {
        if let Some(m) = zen_obj.get("main") {
            let checked = declared_file(root, &value_as_manifest_str(m), "zenith.main", "file")?;
            declared.insert("code");
            entry = Some(checked);
        }
        if let Some(r) = zen_obj.get("renderer") {
            claim_renderer(root, r, "zenith.renderer", &mut declared)?;
        }
        for (field, cap) in [
            ("skills", "skills"),
            ("presets", "presets"),
            ("instructions", "instructions"),
            ("styles", "styles"),
        ] {
            let full_field = format!("zenith.{field}");
            for rel in string_array(zen_obj.get(field), &full_field)? {
                declared_file(root, &rel, &full_field, "any")?;
                declared.insert(cap);
            }
        }
        if let Some(cfg) = zen_obj.get("config") {
            if !cfg.is_object() {
                return Err("\"zenith.config\" must be an object.".to_string());
            }
            if serde_json::to_string(cfg).map_or(0, |s| s.len()) > MAX_CONFIG_BYTES {
                return Err("\"zenith.config\" is too large.".to_string());
            }
        }
    }

    if let Some(dsh_obj) = dsh.and_then(Value::as_object) {
        if let Some(dsh_entry) = dsh_obj.get("main").or_else(|| pkg_obj.get("main")) {
            let checked =
                declared_file(root, &value_as_manifest_str(dsh_entry), "dsh main", "file")?;
            declared.insert("code");
            entry = Some(checked);
        }
        if let Some(bundle) = dsh_obj.get("bundle") {
            let Some(bo) = bundle.as_object() else {
                return Err("\"dsh.bundle\" must be an object.".to_string());
            };
            if let Some(patch) = bo.get("patch") {
                declared_file(
                    root,
                    &value_as_manifest_str(patch),
                    "dsh.bundle.patch",
                    "file",
                )?;
                declared.insert("code");
            }
        }
        for (field, cap) in [
            ("skills", "skills"),
            ("presets", "presets"),
            ("instructions", "instructions"),
            ("styles", "styles"),
        ] {
            let full_field = format!("dsh.{field}");
            for rel in string_array(dsh_obj.get(field), &full_field)? {
                declared_file(root, &rel, &full_field, "any")?;
                declared.insert(cap);
            }
        }
        if let Some(r) = dsh_obj.get("renderer") {
            claim_renderer(root, r, "dsh.renderer", &mut declared)?;
        }
        if let Some(tools) = dsh_obj.get("tools") {
            if tools.is_array() || tools.is_string() {
                for rel in string_array(Some(tools), "dsh.tools")? {
                    declared_file(root, &rel, "dsh.tools", "any")?;
                    declared.insert("tools");
                }
            } else {
                let sz = serde_json::to_string(tools).map_or(usize::MAX, |s| s.len());
                if (!tools.is_object() && !tools.is_array()) || sz > MAX_CONFIG_BYTES {
                    return Err(
                        "\"dsh.tools\" must be an object, a path or a list of paths.".to_string(),
                    );
                }
                declared.insert("tools");
            }
        }
    }

    if declared.is_empty() {
        return Err("Not a Zenith plugin: the manifest declares no entry point, tools, skills, instructions, styles or presets.".to_string());
    }
    if pkg_obj.contains_key("workspaces") {
        return Err("package.json \"workspaces\" is not supported for plugins.".to_string());
    }

    let mut deps: BTreeMap<String, String> = BTreeMap::new();
    for field in ["dependencies", "optionalDependencies"] {
        let Some(d) = pkg_obj.get(field) else {
            continue;
        };
        let Some(d_obj) = d.as_object() else {
            return Err(format!("package.json \"{field}\" must be an object."));
        };
        for (dep_name, spec_val) in d_obj {
            if !NAME_RE.is_match(dep_name) || dep_name.len() > 214 {
                return Err(format!(
                    "Invalid dependency name in package.json: {dep_name}"
                ));
            }
            let Some(spec) = spec_val.as_str() else {
                return Err(format!(
                    "Dependency \"{dep_name}\" must use a plain registry version range; git, file, workspace, alias and URL specs are refused."
                ));
            };
            if spec.trim().is_empty() || spec.len() > 100 || !VERSION_RANGE_RE.is_match(spec) {
                return Err(format!(
                    "Dependency \"{dep_name}\" must use a plain registry version range; git, file, workspace, alias and URL specs are refused."
                ));
            }
            deps.insert(dep_name.clone(), spec.to_string());
        }
    }

    if root.join(".npmrc").exists() {
        return Err(
            "Repository contains .npmrc; npm configuration from a plugin is refused.".to_string(),
        );
    }

    let has_peer_dsh = pkg_obj
        .get("peerDependencies")
        .and_then(Value::as_object)
        .is_some_and(|p| p.contains_key("@deepseek-ai/dsh-llm"));
    let has_kw = list_of_strings(pkg_obj.get("keywords"))
        .iter()
        .any(|k| k == "llm-provider");
    if dsh.is_some() && (has_peer_dsh || has_kw) {
        declared.insert("provider");
    }

    let mut notes: Vec<String> = Vec::new();
    let zen_has_renderer = zen
        .and_then(Value::as_object)
        .and_then(|z| z.get("renderer"))
        .is_some_and(|v| !v.is_null());
    if let Some(d_obj) = dsh.and_then(Value::as_object) {
        let dsh_has_renderer = d_obj.contains_key("renderer");
        if d_obj
            .get("client")
            .is_some_and(|v| !v.is_null() && *v != Value::Bool(false))
            && !zen_has_renderer
            && !dsh_has_renderer
        {
            notes.push("Its browser UI (dsh.client: settings page, dashboard) is not shown in Zenith; only the part that runs here is used.".to_string());
        }
        if d_obj
            .get("bundle")
            .is_some_and(|v| !v.is_null() && *v != Value::Bool(false))
        {
            notes.push("A DeepSeek Harness bundle: Zenith supplies the agents, tools and llm services; others (credentials, commands, web server) are not available, so those features stay off.".to_string());
        }
    }

    let capabilities: Vec<&str> = CAPABILITIES
        .iter()
        .copied()
        .filter(|c| declared.contains(c))
        .collect();
    let kind = if dsh.is_some() && zen.is_none() {
        "dsh"
    } else {
        "zenith"
    };

    Ok(json!({
        "kind": kind,
        "manifest": pkg,
        "capabilities": capabilities,
        "entry": entry,
        "dependencies": deps,
        "notes": notes,
        "runsCode": true,
        "servers": [],
        "counts": {},
    }))
}

fn claim_renderer(
    root: &Path,
    value: &Value,
    field: &str,
    declared: &mut BTreeSet<&'static str>,
) -> Result<(), String> {
    let text = value_as_manifest_str(value);
    match declared_file(root, &text, field, "file") {
        Ok(_) => {
            declared.insert("renderer");
            Ok(())
        }
        Err(e) => {
            if !value.is_string() || !is_renderer_script(&text) {
                return Err(e);
            }
            if text.len() > MAX_CONFIG_BYTES {
                return Err(format!("Manifest field \"{field}\" is too large."));
            }
            declared.insert("renderer");
            Ok(())
        }
    }
}

pub fn sparse_literal(rel: &str, dir: bool) -> String {
    let trimmed = rel.trim_matches('/');
    let mut esc = String::with_capacity(trimmed.len() + 4);
    for (idx, ch) in trimmed.chars().enumerate() {
        if idx == 0 && (ch == '#' || ch == '!') {
            esc.push('\\');
        }
        if matches!(ch, '\\' | '*' | '?' | '[' | ']') {
            esc.push('\\');
        }
        esc.push(ch);
    }
    if dir {
        format!("/{esc}/")
    } else {
        format!("/{esc}")
    }
}

/// Build sparse checkout lines for a `package.json` manifest (or `None` to take everything).
pub fn package_patterns(pkg: &Value) -> Option<Vec<String>> {
    let obj = pkg.as_object()?;
    let files = obj.get("files")?.as_array()?;
    let mut out = vec![
        "/package.json".to_string(),
        "/README*".to_string(),
        "/LICENSE*".to_string(),
        "/LICENCE*".to_string(),
        "/NOTICE*".to_string(),
    ];
    let clean = |raw: &str| -> String {
        let mut s = raw.to_string();
        while let Some(rest) = s.strip_prefix("./") {
            s = rest.trim_start_matches('/').to_string();
        }
        s.trim_end_matches('/').to_string()
    };
    for entry in files {
        let Some(raw) = entry.as_str() else {
            continue;
        };
        let rel = clean(raw);
        if rel.is_empty()
            || rel.starts_with('!')
            || rel.starts_with('/')
            || rel.contains('\\')
            || rel.split('/').any(|s| s == "..")
        {
            continue;
        }
        out.push(format!("/{rel}"));
    }

    let mut declared: Vec<String> = Vec::new();
    let mut take = |v: Option<&Value>| {
        for item in list_of_strings(v) {
            declared.push(item);
        }
    };
    let zen = obj.get("zenith").and_then(Value::as_object);
    let dsh = obj.get("dsh").and_then(Value::as_object);
    take(obj.get("main"));
    if let Some(z) = zen {
        for f in [
            "main",
            "skills",
            "presets",
            "instructions",
            "styles",
            "renderer",
        ] {
            take(z.get(f));
        }
    }
    if let Some(d) = dsh {
        for f in [
            "main",
            "skills",
            "presets",
            "instructions",
            "styles",
            "renderer",
            "tools",
        ] {
            take(d.get(f));
        }
        take(
            d.get("bundle")
                .and_then(Value::as_object)
                .and_then(|b| b.get("patch")),
        );
    }

    for item in declared {
        let rel = clean(&item);
        if !rel.is_empty() && rel != "." && store::safe_relative(&rel) {
            out.push(sparse_literal(&rel, false));
        }
    }
    Some(out)
}

/// Remove files outside `patterns` (simulating sparse checkout pruning for injected downloaders).
pub fn prune_to(dir: &Path, patterns: &[String]) -> Result<(), String> {
    fn walk_prune(folder: &Path, prefix: &str, keeps: &dyn Fn(&str) -> bool) -> Result<(), String> {
        let entries = fs::read_dir(folder).map_err(|e| format!("prune read_dir failed: {e}"))?;
        for ent in entries {
            let ent = ent.map_err(|e| format!("prune entry failed: {e}"))?;
            let name = ent.file_name().to_string_lossy().into_owned();
            let rel = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };
            if keeps(&rel) {
                continue;
            }
            let p = ent.path();
            let Ok(st) = fs::symlink_metadata(&p) else {
                continue;
            };
            if st.is_dir() && !st.file_type().is_symlink() {
                walk_prune(&p, &rel, keeps)?;
                if fs::read_dir(&p).is_ok_and(|mut it| it.next().is_none()) {
                    let _ = fs::remove_dir(&p);
                }
            } else {
                let _ = fs::remove_file(&p);
            }
        }
        Ok(())
    }

    let mut rules = Vec::with_capacity(patterns.len());
    for line in patterns {
        let trimmed = line.trim_matches('/');
        let mut unescaped = String::with_capacity(trimmed.len());
        let mut chars = trimmed.chars().peekable();
        while let Some(c) = chars.next() {
            if c == '\\'
                && let Some(&next) = chars.peek()
                && matches!(next, '\\' | '*' | '?' | '[' | ']' | '#' | '!')
            {
                unescaped.push(next);
                chars.next();
                continue;
            }
            unescaped.push(c);
        }
        let mut re_src = String::from("^");
        let bytes = unescaped.as_bytes();
        let mut i = 0;
        while i < bytes.len() {
            let ch = unescaped[i..].chars().next().unwrap_or_default();
            if unescaped[i..].starts_with("**") {
                re_src.push_str(".*");
                i += 2;
                continue;
            }
            if ch == '*' {
                re_src.push_str("[^/]*");
            } else if ch == '?' {
                re_src.push_str("[^/]");
            } else if matches!(
                ch,
                '.' | '+' | '^' | '$' | '{' | '}' | '(' | ')' | '|' | '\\'
            ) {
                re_src.push('\\');
                re_src.push(ch);
            } else {
                re_src.push(ch);
            }
            i += ch.len_utf8();
        }
        re_src.push_str("(?:/|$)");
        let re = Regex::new(&re_src).map_err(|e| format!("Invalid prune pattern: {e}"))?;
        rules.push(re);
    }

    let keeps = |rel: &str| rules.iter().any(|r| r.is_match(rel));
    walk_prune(dir, "", &keeps)
}

/// Sanitize a persisted plugin registry entry.
#[allow(clippy::too_many_lines)]
pub fn sanitize_record(raw: &Value, root_dir: &Path) -> Option<Value> {
    let obj = raw.as_object()?;
    let id = obj.get("id").and_then(Value::as_str)?;
    if !ID_RE.is_match(id) {
        return None;
    }
    let mut cap_set = BTreeSet::new();
    let mut capabilities: Vec<String> = Vec::new();
    if let Some(arr) = obj.get("capabilities").and_then(Value::as_array) {
        for c in arr.iter().filter_map(Value::as_str) {
            if CAPABILITIES.contains(&c) && cap_set.insert(c) {
                capabilities.push(c.to_string());
            }
        }
    }
    let is_mcp = capabilities.iter().any(|c| c == "mcp");
    let repo_url = obj
        .get("repository")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .and_then(|s| store::parse_repository(s).ok().map(|p| p.url));
    if repo_url.is_none() && !is_mcp {
        return None;
    }

    let name = obj
        .get("name")
        .and_then(Value::as_str)
        .map_or_else(|| id.to_string(), |s| s.chars().take(214).collect());
    let version = obj
        .get("version")
        .and_then(Value::as_str)
        .map_or_else(|| "0.0.0".to_string(), |s| s.chars().take(64).collect());
    let description: String = obj
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .take(1000)
        .collect();
    let commit: Value = obj
        .get("commit")
        .and_then(Value::as_str)
        .map_or(Value::Null, |s| {
            json!(s.chars().take(64).collect::<String>())
        });
    let directory = if is_mcp {
        Value::Null
    } else {
        json!(root_dir.join(id).to_string_lossy().into_owned())
    };
    let enabled = obj.get("enabled").and_then(Value::as_bool) == Some(true);
    let mut status = obj
        .get("status")
        .and_then(Value::as_str)
        .filter(|s| STATUSES.contains(s))
        .unwrap_or("disabled")
        .to_string();
    if status == "enabled" && !enabled {
        status = "disabled".to_string();
    } else if enabled && status == "disabled" {
        status = "enabled".to_string();
    }
    let error: Value = obj
        .get("error")
        .and_then(Value::as_str)
        .map_or(Value::Null, |s| {
            json!(s.chars().take(2000).collect::<String>())
        });
    let manifest = obj
        .get("manifest")
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or(Value::Null);
    let kind = obj
        .get("kind")
        .and_then(Value::as_str)
        .filter(|k| KINDS.contains(k))
        .map_or_else(
            || {
                if is_mcp {
                    "mcp"
                } else if manifest
                    .as_object()
                    .is_some_and(|m| m.contains_key("dsh") && !m.contains_key("zenith"))
                {
                    "dsh"
                } else {
                    "zenith"
                }
            },
            |k| k,
        );
    let notes: Vec<String> = obj
        .get("notes")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(|n| n.chars().take(400).collect())
                .take(12)
                .collect()
        })
        .unwrap_or_default();
    let source = obj
        .get("source")
        .and_then(Value::as_object)
        .map_or(Value::Null, |s| {
            json!({
                "plugin": s.get("plugin").and_then(Value::as_str).unwrap_or("").chars().take(80).collect::<String>(),
                "folder": s.get("folder").and_then(Value::as_str).unwrap_or("").chars().take(300).collect::<String>(),
                "from": s.get("from").and_then(Value::as_str).unwrap_or("").chars().take(200).collect::<String>(),
            })
        });
    let extra = obj
        .get("extra")
        .filter(|v| v.is_object() && serde_json::to_string(v).is_ok_and(|s| s.len() <= 16384))
        .cloned()
        .unwrap_or(Value::Null);

    let mcp = if is_mcp {
        obj.get("mcp").and_then(Value::as_object).map_or(Value::Null, |m| {
            let take_map = |val: Option<&Value>| -> BTreeMap<String, String> {
                val.and_then(Value::as_object)
                    .map(|o| {
                        o.iter()
                            .filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string())))
                            .take(20)
                            .collect()
                    })
                    .unwrap_or_default()
            };
            json!({
                "package": m.get("package").and_then(Value::as_str).unwrap_or("").chars().take(214).collect::<String>(),
                "version": m.get("version").and_then(Value::as_str).unwrap_or("").chars().take(64).collect::<String>(),
                "args": m.get("args").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(ToString::to_string).take(20).collect::<Vec<_>>()).unwrap_or_default(),
                "command": m.get("command").and_then(Value::as_str).unwrap_or("").chars().take(500).collect::<String>(),
                "env": take_map(m.get("env")),
                "cwd": m.get("cwd").and_then(Value::as_str).unwrap_or("").chars().take(600).collect::<String>(),
                "url": m.get("url").and_then(Value::as_str).unwrap_or("").chars().take(2000).collect::<String>(),
                "headers": take_map(m.get("headers")),
            })
        })
    } else {
        Value::Null
    };

    Some(json!({
        "id": id,
        "name": name,
        "version": version,
        "description": description,
        "repository": repo_url.unwrap_or_default(),
        "commit": commit,
        "directory": directory,
        "enabled": enabled,
        "status": status,
        "error": error,
        "capabilities": capabilities,
        "manifest": manifest,
        "mcp": mcp,
        "kind": kind,
        "notes": notes,
        "source": source,
        "extra": extra,
    }))
}

/// Project full plugin store records into the safe agent-facing `catalog()` list.
pub fn project_catalog(records: &[Value]) -> Vec<Value> {
    records
        .iter()
        .filter_map(Value::as_object)
        .map(|r| {
            let mcp = r
                .get("mcp")
                .and_then(Value::as_object)
                .map_or(Value::Null, |m| {
                    let mut obj = Map::new();
                    obj.insert(
                        "package".to_string(),
                        m.get("package").cloned().unwrap_or_else(|| json!("")),
                    );
                    obj.insert(
                        "version".to_string(),
                        m.get("version").cloned().unwrap_or_else(|| json!("")),
                    );
                    obj.insert(
                        "args".to_string(),
                        m.get("args").cloned().unwrap_or_else(|| json!([])),
                    );
                    if let Some(url) = m
                        .get("url")
                        .and_then(Value::as_str)
                        .filter(|u| !u.is_empty())
                    {
                        obj.insert("url".to_string(), json!(url));
                        let header_keys: Vec<String> = m
                            .get("headers")
                            .and_then(Value::as_object)
                            .map(|h| h.keys().cloned().collect())
                            .unwrap_or_default();
                        obj.insert("headers".to_string(), json!(header_keys));
                    }
                    Value::Object(obj)
                });
            json!({
                "id": r.get("id").cloned().unwrap_or(Value::Null),
                "name": r.get("name").cloned().unwrap_or(Value::Null),
                "version": r.get("version").cloned().unwrap_or(Value::Null),
                "description": r.get("description").cloned().unwrap_or(Value::Null),
                "enabled": r.get("enabled").cloned().unwrap_or(Value::Bool(false)),
                "status": r.get("status").cloned().unwrap_or(Value::Null),
                "error": r.get("error").cloned().unwrap_or(Value::Null),
                "capabilities": r.get("capabilities").cloned().unwrap_or_else(|| json!([])),
                "kind": r.get("kind").cloned().unwrap_or(Value::Null),
                "notes": r.get("notes").cloned().unwrap_or_else(|| json!([])),
                "mcp": mcp,
            })
        })
        .collect()
}

/// Validate local stdio MCP server specification before approval.
pub fn validate_local_server(input: &Value) -> Result<Value, String> {
    let command = input
        .get("command")
        .and_then(Value::as_str)
        .map_or("", str::trim);
    if command.is_empty() || command.len() > 400 || command.bytes().any(|b| b < 0x20) {
        return Err("The command must be one program (a name on the PATH, or a full path) on one line; its arguments go in args.".to_string());
    }
    let args: Vec<String> = input
        .get("args")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .map(|a| match a {
                    Value::String(s) => s.clone(),
                    other => other.to_string(),
                })
                .filter(|s| !s.is_empty() && s.len() <= 600 && !s.contains('\0'))
                .take(30)
                .collect()
        })
        .unwrap_or_default();

    let mut env = Map::new();
    if let Some(given) = input.get("env").and_then(Value::as_object) {
        for (k, v) in given.iter().take(20) {
            let Some(vs) = v.as_str() else {
                return Err("env: names like API_KEY with text values, at most 20.".to_string());
            };
            if !ENV_KEY_RE.is_match(k) || vs.len() > 4000 || vs.contains('\0') {
                return Err("env: names like API_KEY with text values, at most 20.".to_string());
            }
            env.insert(k.clone(), json!(vs));
        }
    }

    let mut cwd = String::new();
    if let Some(raw_cwd) = input.get("cwd")
        && !raw_cwd.is_null()
    {
        let s = match raw_cwd {
            Value::String(st) => st.trim().to_string(),
            other => other.to_string(),
        };
        if !s.is_empty() {
            let p = Path::new(&s);
            let is_dir = p.is_absolute() && fs::metadata(p).is_ok_and(|m| m.is_dir());
            if !is_dir {
                return Err("cwd must be the full path of an existing folder.".to_string());
            }
            cwd = s;
        }
    }

    Ok(json!({
        "command": command,
        "args": args,
        "env": env,
        "cwd": cwd,
    }))
}

/// Read or write a relative file inside an installed file plugin folder safely.
pub fn read_plugin_file(
    root: &Path,
    plugin_id: &str,
    plugin_name: &str,
    capabilities: &[String],
    rel: &str,
) -> Result<Value, String> {
    if capabilities.iter().any(|c| c == "mcp") {
        return Err(format!(
            "\"{plugin_name}\" is an MCP server, not a file plugin; it has no files to edit."
        ));
    }
    if !store::safe_relative(rel) {
        return Err("The path must be a safe relative path inside the plugin.".to_string());
    }
    let plugin_dir = root.join(plugin_id);
    let real_dir = fs::canonicalize(&plugin_dir)
        .map_err(|_| "The path leaves the plugin folder.".to_string())?;
    let mut joined = plugin_dir.clone();
    for seg in rel.split('/') {
        joined.push(seg);
    }
    let lst = fs::symlink_metadata(&joined).map_err(|e| e.to_string())?;
    if lst.file_type().is_symlink() || !lst.is_file() {
        return Err(format!("Not a plain file: {rel}"));
    }
    let real_file = fs::canonicalize(&joined)
        .map_err(|_| "The path leaves the plugin folder.".to_string())?;
    if !real_file.starts_with(&real_dir) {
        return Err("The path leaves the plugin folder.".to_string());
    }
    if lst.len() > 512 * 1024 {
        return Err("The file is too large to read (limit 512 KB).".to_string());
    }
    let content = fs::read_to_string(&real_file).map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true, "path": rel, "content": content }))
}

/// Write a relative file inside an installed file plugin folder safely (512 KB cap).
pub fn write_plugin_file(
    root: &Path,
    plugin_id: &str,
    plugin_name: &str,
    capabilities: &[String],
    rel: &str,
    content: &str,
) -> Result<Value, String> {
    if capabilities.iter().any(|c| c == "mcp") {
        return Err(format!(
            "\"{plugin_name}\" is an MCP server, not a file plugin; it has no files to edit."
        ));
    }
    if !store::safe_relative(rel) {
        return Err("The path must be a safe relative path inside the plugin.".to_string());
    }
    if content.chars().count() > 512 * 1024 {
        return Err("The content is too large to write (limit 512 KB).".to_string());
    }
    let plugin_dir = root.join(plugin_id);
    let mut joined = plugin_dir.clone();
    for seg in rel.split('/') {
        joined.push(seg);
    }
    if let Some(parent) = joined.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let real_dir = fs::canonicalize(&plugin_dir)
        .map_err(|_| "The path leaves the plugin folder.".to_string())?;
    let real_parent = joined
        .parent()
        .and_then(|p| fs::canonicalize(p).ok())
        .ok_or_else(|| "The path leaves the plugin folder.".to_string())?;
    if !real_parent.starts_with(&real_dir) {
        return Err("The path leaves the plugin folder.".to_string());
    }
    fs::write(&joined, content.as_bytes()).map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true, "path": rel, "bytes": content.len() }))
}

/// Verify an installed npm MCP server specification (`package`, `version`, `args`, `title`, `description`).
pub fn validate_npm_mcp(input: &Value) -> Result<Value, String> {
    let pkg = input
        .get("package")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if pkg.is_empty() || pkg.len() > 214 || !NAME_RE.is_match(pkg) {
        return Err("A valid npm package name is required (for example \"rea-agents\"), or the program of a server on this computer as \"command\" with its \"args\".".to_string());
    }
    let version = input
        .get("version")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if !version.is_empty() && !VERSION_RE.is_match(version) {
        return Err("The version must be a semantic version.".to_string());
    }
    let args: Vec<String> = input
        .get("args")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|a| match a {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        })
        .filter(|s| !s.is_empty() && s.len() <= 300)
        .take(20)
        .collect();
    Ok(json!({ "package": pkg, "version": version, "args": args }))
}
