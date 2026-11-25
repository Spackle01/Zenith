//! Workspace-isolated UI components and `:root` token injection matching `app/studios/design/components.cjs`.

use regex::Regex;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::{SystemTime, UNIX_EPOCH};
use zenith_core::fsutil::write_json;
use zenith_core::textutil::slug;

static GENERIC_ROOT_STUB_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?is):root\s*\{[^}]*--bg:\s*#0d0(?:d0f|e11)[^}]*--fg:\s*#f(?:2f2f2|4f4f6)[^}]*\}")
        .expect("stub regex")
});
static HEAD_CLOSE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)</head>").expect("head close regex"));

/// Component metadata & source record.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignComponent {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub html: String,
    #[serde(default)]
    pub css: String,
    #[serde(default)]
    pub variants: Vec<String>,
    #[serde(default)]
    pub tokens: Vec<String>,
    #[serde(default)]
    pub rel_path: String,
    #[serde(default)]
    pub workspace_root: String,
    #[serde(default)]
    pub updated_at: u64,
}

fn norm_root(p: &str) -> String {
    let abs = fs::canonicalize(p).unwrap_or_else(|_| PathBuf::from(p));
    let s = abs.to_string_lossy().replace('\\', "/");
    if cfg!(windows) {
        s.to_ascii_lowercase()
    } else {
        s
    }
}

/// Discover `variables.css` / `tokens.css` inside `design/` or root/styles of `root`.
pub fn find_workspace_token_files(root: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(root.join("design")) {
        for ent in rd.flatten() {
            let p = ent.path();
            if p.is_dir() {
                for name in ["variables.css", "tokens.css"] {
                    let f = p.join(name);
                    if f.is_file() && !out.contains(&f) {
                        out.push(f);
                    }
                }
            }
        }
    }
    if out.is_empty() {
        for cand in [
            "variables.css",
            "tokens.css",
            "styles/variables.css",
            "styles/tokens.css",
            "css/variables.css",
            "design/variables.css",
            "design/tokens.css",
        ] {
            let p = root.join(cand);
            if p.is_file() && !out.contains(&p) {
                out.push(p);
            }
        }
    }
    out
}

/// Concatenate active workspace CSS custom property files.
pub fn read_workspace_tokens_css(root: Option<&Path>) -> String {
    let Some(r) = root else {
        return String::new();
    };
    let mut parts = Vec::new();
    for f in find_workspace_token_files(r) {
        if let Ok(txt) = fs::read_to_string(&f)
            && !txt.trim().is_empty()
        {
            parts.push(txt);
        }
    }
    parts.join("\n")
}

/// Strip generic fallback `:root` dark/gray stub and inject active workspace tokens cleanly.
pub fn inject_workspace_tokens(html: &str, root: Option<&Path>) -> String {
    if html.to_ascii_lowercase().contains("data-zenith-tokens") {
        return html.to_string();
    }
    let tok = read_workspace_tokens_css(root);
    if tok.trim().is_empty() {
        return html.to_string();
    }
    let cleaned = GENERIC_ROOT_STUB_RE.replace_all(html, "");
    let style_tag = format!("<style data-zenith-tokens=\"1\">\n{tok}\n</style>");
    if HEAD_CLOSE_RE.is_match(&cleaned) {
        HEAD_CLOSE_RE
            .replace(&cleaned, format!("{style_tag}\n</head>"))
            .into_owned()
    } else {
        format!("{style_tag}\n{cleaned}")
    }
}

/// Save a standalone component JSON in `lib_dir` and renderable HTML inside `root/components/<id>.html`.
pub fn save_component(
    lib_dir: &Path,
    mut comp: DesignComponent,
    root: Option<&Path>,
) -> std::result::Result<(DesignComponent, String), String> {
    if comp.name.trim().is_empty() && comp.id.trim().is_empty() {
        return Err("Component name or id is required.".to_string());
    }
    let mut id = slug(if comp.id.is_empty() {
        &comp.name
    } else {
        &comp.id
    });
    if id.is_empty() {
        id = format!(
            "comp-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |d| d.as_secs())
        );
    }
    comp.id.clone_from(&id);
    if comp.name.is_empty() {
        comp.name.clone_from(&id);
    }
    comp.updated_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(0));

    let preview = wrap_component_preview(&comp, root);
    let mut rel_path = String::new();
    if let Some(ws) = root {
        comp.workspace_root = norm_root(&ws.to_string_lossy());
        let dir = ws.join("components");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let out_file = dir.join(format!("{id}.html"));
        fs::write(&out_file, &preview).map_err(|e| e.to_string())?;
        rel_path = format!("components/{id}.html");
        comp.rel_path.clone_from(&rel_path);
    }
    fs::create_dir_all(lib_dir).map_err(|e| e.to_string())?;
    let val = serde_json::to_value(&comp).map_err(|e| e.to_string())?;
    write_json(&lib_dir.join(format!("{id}.json")), &val, true).map_err(|e| e.to_string())?;
    Ok((comp, rel_path))
}

/// List components strictly belonging to `root` (or `[]` when no workspace is active).
pub fn list_components(lib_dir: &Path, root: Option<&Path>) -> Vec<DesignComponent> {
    let Some(ws) = root else {
        return Vec::new();
    };
    let root_norm = norm_root(&ws.to_string_lossy());
    let Ok(rd) = fs::read_dir(lib_dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for ent in rd.flatten() {
        let p = ent.path();
        if p.extension().and_then(|s| s.to_str()) != Some("json") {
            continue;
        }
        if let Ok(raw) = fs::read_to_string(&p)
            && let Ok(c) = serde_json::from_str::<DesignComponent>(&raw)
            && !c.workspace_root.is_empty()
            && norm_root(&c.workspace_root) == root_norm
        {
            out.push(c);
        }
    }
    out.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then_with(|| a.id.cmp(&b.id))
    });
    out
}

/// Wrap standalone component fragment into an inspectable preview HTML page with workspace tokens.
pub fn wrap_component_preview(comp: &DesignComponent, root: Option<&Path>) -> String {
    let lower_html = comp.html.to_ascii_lowercase();
    if lower_html.contains("<html") || lower_html.contains("<!doctype") {
        return inject_workspace_tokens(&comp.html, root);
    }
    let tok = read_workspace_tokens_css(root);
    let tok_block = if tok.is_empty() {
        String::new()
    } else {
        format!("<style data-zenith-tokens=\"1\">\n{tok}\n</style>\n")
    };
    let fallback = if tok.is_empty() {
        ":root{--bg:#0d0e11;--surface:#15181e;--fg:#f4f4f6;--muted:#8c919c;--border:#242731;--accent:#ff7a1a;--radius-md:10px;--font-body:'DM Sans',system-ui,sans-serif;}"
    } else {
        ""
    };
    format!(
        "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<title>{}</title>\n{tok_block}<style>\n{fallback}\n*{{box-sizing:border-box}}\nbody{{margin:0;min-height:100vh;display:grid;place-items:center;padding:32px;background:var(--bg,#0d0e11);color:var(--fg,#f4f4f6);font-family:var(--font-body,system-ui,sans-serif);}}\n{}\n</style>\n</head>\n<body>\n<div class=\"z-comp-stage\" data-od-id=\"component-{}\">\n{}\n</div>\n</body>\n</html>",
        comp.name, comp.css, comp.id, comp.html
    )
}

use serde_json::{Value, json};
use std::collections::BTreeSet;

pub const CATEGORIES: &[&str] = &[
    "buttons",
    "cards",
    "inputs",
    "navigation",
    "data",
    "overlays",
    "sections",
    "other",
];

static COMP_META_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"<!--\s*od-component:\s*([\s\S]*?)-->").expect("comp meta re"));
static TITLE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?is)<title>\s*([^<]+?)\s*</title>").expect("title re"));

fn norm_cat(c: &str) -> String {
    let s = c.trim().to_ascii_lowercase();
    if CATEGORIES.contains(&s.as_str()) {
        return s;
    }
    if s.contains("btn")
        || s.contains("button")
        || s.contains("cta")
        || s.contains("toggle")
        || s.contains("pill")
    {
        return "buttons".to_string();
    }
    if s.contains("card") || s.contains("tile") || s.contains("panel") {
        return "cards".to_string();
    }
    if s.contains("input")
        || s.contains("form")
        || s.contains("field")
        || s.contains("select")
        || s.contains("slider")
    {
        return "inputs".to_string();
    }
    if s.contains("nav")
        || s.contains("header")
        || s.contains("tab")
        || s.contains("menu")
        || s.contains("bar")
        || s.contains("sidebar")
    {
        return "navigation".to_string();
    }
    if s.contains("chart")
        || s.contains("table")
        || s.contains("metric")
        || s.contains("stat")
        || s.contains("kpi")
    {
        return "data".to_string();
    }
    if s.contains("modal")
        || s.contains("dialog")
        || s.contains("drawer")
        || s.contains("toast")
        || s.contains("popover")
    {
        return "overlays".to_string();
    }
    if s.contains("hero")
        || s.contains("footer")
        || s.contains("section")
        || s.contains("grid")
        || s.contains("layout")
    {
        return "sections".to_string();
    }
    "other".to_string()
}

fn clean_c_text(raw: &str, max: usize) -> String {
    let one: String = raw
        .chars()
        .map(|c| if c == '\r' || c == '\n' { ' ' } else { c })
        .collect();
    one.trim().chars().take(max).collect()
}

/// Scan `<workspace>/components/*.html` and `<workspace>/design/components/*.html`.
pub fn scan_workspace_components(root: &Path) -> Vec<Value> {
    let dirs = [
        PathBuf::from("components"),
        PathBuf::from("design").join("components"),
    ];
    let mut out = Vec::new();
    for rel_dir in dirs {
        let abs_dir = root.join(&rel_dir);
        let Ok(rd) = fs::read_dir(&abs_dir) else {
            continue;
        };
        for ent in rd.flatten() {
            let p = ent.path();
            let fname = ent.file_name().to_string_lossy().into_owned();
            let is_h = p
                .extension()
                .and_then(|s| s.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("html") || e.eq_ignore_ascii_case("htm"));
            if !p.is_file() || !is_h {
                continue;
            }
            let Ok(html) = fs::read_to_string(&p) else {
                continue;
            };
            let mtime = fs::metadata(&p).and_then(|m| m.modified()).map_or(0, |mt| {
                u64::try_from(mt.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis()))
                    .unwrap_or(0)
            });
            let meta: Value = COMP_META_RE
                .captures(&html)
                .and_then(|c| c.get(1))
                .and_then(|m| serde_json::from_str(m.as_str()).ok())
                .unwrap_or_else(|| json!({}));
            let base = fname
                .strip_suffix(".html")
                .or_else(|| fname.strip_suffix(".htm"))
                .or_else(|| fname.strip_suffix(".HTML"))
                .unwrap_or(&fname);
            let rel_path = format!("{}/{fname}", rel_dir.to_string_lossy().replace('\\', "/"));
            let title_fallback = TITLE_RE
                .captures(&html)
                .and_then(|c| c.get(1))
                .map(|m| m.as_str().trim().to_string())
                .filter(|s| !s.is_empty());
            let name = meta["name"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .or(title_fallback)
                .unwrap_or_else(|| base.replace(['-', '_'], " "));
            let cat = meta["category"].as_str().unwrap_or(base);
            let desc = meta["description"]
                .as_str()
                .filter(|s| !s.is_empty())
                .unwrap_or(&rel_path);
            let mut slug_id = slug(base);
            if slug_id.is_empty() {
                slug_id = "component".to_string();
            }
            out.push(json!({
                "id": format!("ws-{slug_id}"),
                "name": clean_c_text(&name, 60),
                "category": norm_cat(cat),
                "description": clean_c_text(desc, 220),
                "html": html.chars().take(80_000).collect::<String>(),
                "css": meta["css"].as_str().unwrap_or(""),
                "variants": meta.get("variants").and_then(Value::as_array).cloned().unwrap_or_default(),
                "tokens": meta.get("tokens").and_then(Value::as_array).cloned().unwrap_or_default(),
                "scope": "workspace",
                "relPath": rel_path,
                "updatedAt": mtime,
            }));
        }
    }
    out.sort_by(|a, b| {
        b["updatedAt"]
            .as_u64()
            .unwrap_or(0)
            .cmp(&a["updatedAt"].as_u64().unwrap_or(0))
            .then_with(|| {
                a["name"]
                    .as_str()
                    .unwrap_or("")
                    .cmp(b["name"].as_str().unwrap_or(""))
            })
    });
    out
}

/// Complete workspace-isolated components listing matching `components.cjs` `list()`.
pub fn list_components_full(lib_dir: &Path, root: Option<&Path>) -> Value {
    let lib_raw: Vec<DesignComponent> = fs::read_dir(lib_dir)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if p.extension().and_then(|s| s.to_str()) != Some("json") {
                return None;
            }
            let raw = fs::read_to_string(&p).ok()?;
            serde_json::from_str::<DesignComponent>(raw.strip_prefix('\u{feff}').unwrap_or(&raw))
                .ok()
        })
        .collect();
    let Some(ws) = root else {
        return json!({
            "components": [],
            "workspaceCount": 0,
            "libraryCount": lib_raw.len(),
            "categories": CATEGORIES,
        });
    };
    let ws_comps = scan_workspace_components(ws);
    let ws_count = ws_comps.len();
    let mut seen: BTreeSet<String> = ws_comps
        .iter()
        .map(|c| c["name"].as_str().unwrap_or("").to_ascii_lowercase())
        .collect();
    let root_norm = norm_root(&ws.to_string_lossy());
    let mut merged = ws_comps;
    for c in &lib_raw {
        if !c.workspace_root.is_empty()
            && norm_root(&c.workspace_root) == root_norm
            && seen.insert(c.name.to_ascii_lowercase())
            && let Ok(mut v) = serde_json::to_value(c)
        {
            if let Some(m) = v.as_object_mut() {
                m.insert("scope".to_string(), json!("library"));
            }
            merged.push(v);
        }
    }
    json!({
        "components": merged,
        "workspaceCount": ws_count,
        "libraryCount": lib_raw.len(),
        "categories": CATEGORIES,
    })
}

/// Look up one component by id, name, or relPath matching `components.cjs` `get()`.
pub fn get_component_full(lib_dir: &Path, id_or_name: &str, root: Option<&Path>) -> Value {
    let key = id_or_name.trim().to_ascii_lowercase();
    if key.is_empty() {
        return Value::Null;
    }
    let scoped = list_components_full(lib_dir, root)["components"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let lib_all: Vec<Value> = fs::read_dir(lib_dir)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if p.extension().and_then(|s| s.to_str()) != Some("json") {
                return None;
            }
            let raw = fs::read_to_string(&p).ok()?;
            serde_json::from_str::<Value>(raw.strip_prefix('\u{feff}').unwrap_or(&raw)).ok()
        })
        .collect();
    let mut pool = scoped;
    for lc in lib_all {
        let lid = lc["id"].as_str().unwrap_or("");
        if !pool.iter().any(|s| s["id"].as_str() == Some(lid)) {
            pool.push(lc);
        }
    }
    pool.iter()
        .find(|c| {
            c["id"]
                .as_str()
                .is_some_and(|s| s.eq_ignore_ascii_case(&key))
                || c["name"]
                    .as_str()
                    .is_some_and(|s| s.eq_ignore_ascii_case(&key))
                || c["relPath"]
                    .as_str()
                    .is_some_and(|s| s.eq_ignore_ascii_case(&key))
        })
        .or_else(|| {
            pool.iter().find(|c| {
                c["name"]
                    .as_str()
                    .is_some_and(|s| s.to_ascii_lowercase().contains(&key))
                    || c["id"]
                        .as_str()
                        .is_some_and(|s| s.to_ascii_lowercase().contains(&key))
            })
        })
        .cloned()
        .unwrap_or(Value::Null)
}

/// Insert a component file cleanly into `<root>/components/<slug>.html` or `target_rel`.
pub fn use_component_full(
    lib_dir: &Path,
    id_or_name: &str,
    root: Option<&Path>,
    target_rel: Option<&str>,
) -> Value {
    let comp_val = get_component_full(lib_dir, id_or_name, root);
    if comp_val.is_null() {
        return json!({ "ok": false, "error": "Component not found." });
    }
    let Some(ws) = root else {
        return json!({ "ok": false, "error": "Open a workspace folder first to insert a component." });
    };
    let name = comp_val["name"].as_str().unwrap_or("component");
    let default_rel = format!("components/{}.html", slug(name));
    let dest_rel = target_rel
        .filter(|s| !s.trim().is_empty())
        .map_or(default_rel, |s| {
            s.trim_start_matches(['\\', '/']).replace('\\', "/")
        });
    let dest_abs = dest_rel
        .split('/')
        .fold(ws.to_path_buf(), |acc, p| acc.join(p));
    let ws_norm = norm_root(&ws.to_string_lossy());
    if !norm_root(&dest_abs.to_string_lossy()).starts_with(&ws_norm) {
        return json!({ "ok": false, "error": "Invalid target path outside workspace." });
    }
    let dc = DesignComponent {
        id: comp_val["id"].as_str().unwrap_or("").to_string(),
        name: name.to_string(),
        category: comp_val["category"].as_str().unwrap_or("other").to_string(),
        description: comp_val["description"].as_str().unwrap_or("").to_string(),
        html: comp_val["html"].as_str().unwrap_or("").to_string(),
        css: comp_val["css"].as_str().unwrap_or("").to_string(),
        variants: Vec::new(),
        tokens: Vec::new(),
        rel_path: dest_rel.clone(),
        workspace_root: ws.to_string_lossy().into_owned(),
        updated_at: 0,
    };
    let html_out = if dc.html.to_ascii_lowercase().contains("<html") {
        inject_workspace_tokens(&dc.html, Some(ws))
    } else {
        wrap_component_preview(&dc, Some(ws))
    };
    if let Some(parent) = dest_abs.parent()
        && let Err(e) = fs::create_dir_all(parent)
    {
        return json!({ "ok": false, "error": e.to_string() });
    }
    if let Err(e) = fs::write(&dest_abs, html_out) {
        return json!({ "ok": false, "error": e.to_string() });
    }
    json!({ "ok": true, "path": dest_rel, "component": comp_val })
}

/// Remove a component from library JSON and/or active workspace cleanly.
pub fn remove_component_full(lib_dir: &Path, id_or_name: &str, root: Option<&Path>) -> Value {
    let key = id_or_name.trim().to_ascii_lowercase();
    let mut removed = false;
    if let Ok(rd) = fs::read_dir(lib_dir) {
        let root_norm = root.map(|r| norm_root(&r.to_string_lossy()));
        for ent in rd.flatten() {
            let p = ent.path();
            if p.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            if let Ok(raw) = fs::read_to_string(&p)
                && let Ok(c) = serde_json::from_str::<DesignComponent>(
                    raw.strip_prefix('\u{feff}').unwrap_or(&raw),
                )
                && (c.id.eq_ignore_ascii_case(&key) || c.name.eq_ignore_ascii_case(&key))
                && (root_norm.is_none()
                    || c.workspace_root.is_empty()
                    || root_norm.as_deref() == Some(norm_root(&c.workspace_root).as_str()))
                && fs::remove_file(&p).is_ok()
            {
                removed = true;
                break;
            }
        }
    }
    if let Some(ws) = root {
        for c in scan_workspace_components(ws) {
            let cid = c["id"].as_str().unwrap_or("");
            let cid_bare = cid.strip_prefix("ws-").unwrap_or(cid);
            let match_id = cid.eq_ignore_ascii_case(&key) || cid_bare.eq_ignore_ascii_case(&key);
            let match_name = c["name"]
                .as_str()
                .is_some_and(|s| s.eq_ignore_ascii_case(&key));
            let match_rel = c["relPath"]
                .as_str()
                .is_some_and(|s| s.eq_ignore_ascii_case(&key));
            if (match_id || match_name || match_rel)
                && let Some(rel) = c["relPath"].as_str()
            {
                let target = rel.split('/').fold(ws.to_path_buf(), |acc, p| acc.join(p));
                if fs::remove_file(target).is_ok() {
                    removed = true;
                }
            }
        }
    }
    if removed {
        json!({ "ok": true })
    } else {
        json!({ "ok": false, "error": "Component not found." })
    }
}
