//! Open `CoDesign` workspace inspection, templates/brand-refs/scaffolds, JSX/HTML lint,
//! and UI Kit decomposition (`app/studios/design/workspace.cjs` + pure `tools.cjs`).

use crate::codesign_design_md::{extract_summary_from_design_md, validate_design_md};
use crate::codesign_editmode::normalize_legacy_editmode_block;
use regex::Regex;
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;
use std::time::UNIX_EPOCH;

const IGNORE_DIRS: &[&str] = &[
    "node_modules",
    ".git",
    ".next",
    "dist",
    "build",
    ".cache",
    ".turbo",
    ".zenith",
];

const VOID_TAGS: &[&str] = &[
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source",
    "track", "wbr",
];

static TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?s)<(/?)([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(/?)>").expect("tag re"));
static IMG_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<img\b[^>]*>").expect("img re"));
static ALT_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\balt\s*=").expect("alt re"));
static DEAD_HREF_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"href\s*=\s*["']#["']"#).expect("href re"));
static FULL_HTML_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)<!doctype\s+html|<html[\s>]").expect("full html re"));
static HEAD_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<head[\s>]").expect("head re"));
static BODY_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<body[\s>]").expect("body re"));
static APP_DECL_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?:function\s+App\s*\(|(?:const|let)\s+App\s*=)").expect("app decl"));
static ES_IMPORT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?m)^\s*import\s+[^'"]+from\s+['"]"#).expect("es import"));
static JSX_TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"<[A-Z][A-Za-z0-9]*(?:\s|>|/)").expect("jsx tag"));
static FENCE_LINE_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^```").expect("fence re"));
static DESC_FM_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?m)^description:\s*(.+)$").expect("desc fm re"));
static USE_FM_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?m)^use:\s*(.+)$").expect("use fm re"));
static TITLE_FM_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?m)^title:\s*(.+)$").expect("title fm re"));

fn normalize_lexical(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in p.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            c => out.push(c.as_os_str()),
        }
    }
    out
}

/// Safely resolve `rel_path` strictly inside `root`.
#[must_use]
pub fn safe_inside(root: &str, rel_path: &str) -> Option<(PathBuf, String)> {
    if root.trim().is_empty() {
        return None;
    }
    let clean = rel_path
        .trim()
        .replace('\\', "/")
        .trim_start_matches("./")
        .trim_start_matches('/')
        .to_string();
    if clean.is_empty() || clean.split('/').any(|seg| seg == "..") {
        return None;
    }
    let abs_root = normalize_lexical(Path::new(root));
    let abs = normalize_lexical(&abs_root.join(&clean));
    let fold = cfg!(windows);
    let r_str = if fold {
        abs_root.to_string_lossy().to_ascii_lowercase()
    } else {
        abs_root.to_string_lossy().to_string()
    };
    let a_str = if fold {
        abs.to_string_lossy().to_ascii_lowercase()
    } else {
        abs.to_string_lossy().to_string()
    };
    let sep = std::path::MAIN_SEPARATOR;
    let prefix = if r_str.ends_with(sep) {
        r_str.clone()
    } else {
        format!("{r_str}{sep}")
    };
    if a_str != r_str && !a_str.starts_with(&prefix) {
        return None;
    }
    Some((abs, clean))
}

#[derive(Debug, Clone)]
struct WalkFile {
    path: String,
    ext: String,
    size: u64,
    mtime_ms: u64,
}

fn walk_dir_entries(
    dir: &Path,
    prefix: &str,
    max_files: usize,
    files: &mut Vec<WalkFile>,
    truncated: &mut bool,
) {
    if *truncated {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    let mut dirs: Vec<(String, PathBuf)> = Vec::new();
    let mut fls: Vec<(String, PathBuf)> = Vec::new();
    for ent in rd.flatten() {
        let name = ent.file_name().to_string_lossy().to_string();
        if name.starts_with('.') && name != ".env.example" {
            continue;
        }
        let Ok(ft) = ent.file_type() else {
            continue;
        };
        if ft.is_dir() {
            if !IGNORE_DIRS.contains(&name.as_str()) {
                dirs.push((name, ent.path()));
            }
        } else if ft.is_file() {
            fls.push((name, ent.path()));
        }
    }
    dirs.sort_by(|a, b| a.0.cmp(&b.0));
    fls.sort_by(|a, b| a.0.cmp(&b.0));
    for (name, p) in dirs {
        let next_prefix = if prefix.is_empty() {
            name
        } else {
            format!("{prefix}/{name}")
        };
        walk_dir_entries(&p, &next_prefix, max_files, files, truncated);
        if *truncated {
            return;
        }
    }
    for (name, p) in fls {
        if files.len() >= max_files {
            *truncated = true;
            return;
        }
        let rel = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        let ext = p
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| format!(".{}", s.to_ascii_lowercase()))
            .unwrap_or_default();
        let (size, mtime_ms) = fs::metadata(&p).map_or((0, 0), |m| {
            let ms = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(0));
            (m.len(), ms)
        });
        files.push(WalkFile {
            path: rel,
            ext,
            size,
            mtime_ms,
        });
    }
}

fn walk_workspace(root: &Path, max_files: usize) -> (Vec<WalkFile>, bool) {
    if !root.exists() {
        return (Vec::new(), false);
    }
    let mut files = Vec::new();
    let mut truncated = false;
    walk_dir_entries(root, "", max_files, &mut files, &mut truncated);
    (files, truncated)
}

fn has_ext(low: &str, exts: &[&str]) -> bool {
    exts.iter().any(|e| low.ends_with(e))
}

/// Inspect a Design Studio workspace directory and return classified files & `DESIGN.md` summary.
#[must_use]
#[allow(clippy::too_many_lines)]
pub fn inspect_workspace(root: &str) -> Value {
    let root_path = Path::new(root);
    if root.trim().is_empty() || !root_path.exists() {
        return json!({
            "ok": false,
            "root": if root.trim().is_empty() { Value::Null } else { json!(root) },
            "totalFiles": 0,
            "truncated": false,
            "entries": [],
            "sources": [],
            "styles": [],
            "docs": [],
            "data": [],
            "assets": [],
            "uiKits": [],
            "designMd": Value::Null,
        });
    }
    let (walk_files, truncated) = walk_workspace(root_path, 200);
    let mut entries: Vec<String> = Vec::new();
    let mut sources: Vec<String> = Vec::new();
    let mut styles: Vec<String> = Vec::new();
    let mut docs: Vec<String> = Vec::new();
    let mut data: Vec<String> = Vec::new();
    let mut assets: Vec<String> = Vec::new();
    let mut ui_kits: Vec<String> = Vec::new();

    for f in &walk_files {
        let low = f.path.to_ascii_lowercase();
        if low.starts_with("ui_kits/") {
            ui_kits.push(f.path.clone());
        }
        if low == "app.jsx"
            || low == "app.tsx"
            || low == "index.html"
            || low.ends_with("/app.jsx")
            || low.ends_with("/index.html")
        {
            entries.push(f.path.clone());
        }
        if has_ext(&low, &[".jsx", ".tsx", ".html", ".htm", ".js", ".ts"]) {
            sources.push(f.path.clone());
        } else if has_ext(&low, &[".css", ".scss"]) {
            styles.push(f.path.clone());
        } else if has_ext(&low, &[".md", ".txt"]) {
            docs.push(f.path.clone());
        } else if has_ext(&low, &[".json", ".csv", ".yaml", ".yml"]) {
            data.push(f.path.clone());
        } else if has_ext(
            &low,
            &[
                ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".pdf", ".mp4", ".webm",
                ".woff", ".woff2", ".ttf",
            ],
        ) {
            assets.push(f.path.clone());
        }
    }

    entries.sort_by(|a, b| {
        let rank = |p: &str| match p {
            "App.jsx" => 0,
            "App.tsx" => 1,
            "index.html" => 2,
            _ => 3,
        };
        rank(a).cmp(&rank(b)).then_with(|| a.cmp(b))
    });

    let files_json: Vec<Value> = walk_files
        .iter()
        .map(|f| {
            let name = Path::new(&f.path)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or(&f.path);
            json!({
                "path": f.path,
                "name": name,
                "ext": f.ext,
                "size": f.size,
                "mtimeMs": f.mtime_ms,
            })
        })
        .collect();

    let design_md_path = root_path.join("DESIGN.md");
    let design_md_info = if design_md_path.exists() {
        fs::read_to_string(&design_md_path).ok().map(|raw| {
            let mut sum = extract_summary_from_design_md(&raw);
            if let Some(m) = sum.as_object_mut() {
                m.insert("path".to_string(), json!("DESIGN.md"));
            }
            sum
        })
    } else {
        None
    };

    json!({
        "ok": true,
        "root": root,
        "totalFiles": walk_files.len(),
        "truncated": truncated,
        "files": files_json,
        "entries": entries,
        "sources": sources,
        "styles": styles,
        "docs": docs,
        "data": data,
        "assets": assets,
        "uiKits": ui_kits,
        "designMd": design_md_info,
    })
}

fn join_slice(arr: Option<&Vec<Value>>, limit: usize) -> String {
    let Some(a) = arr else {
        return "none".to_string();
    };
    let s: Vec<&str> = a.iter().take(limit).filter_map(Value::as_str).collect();
    if s.is_empty() {
        "none".to_string()
    } else {
        s.join(", ")
    }
}

/// Format workspace inspection summary string for the agent.
#[must_use]
pub fn summarize_workspace_inspection(info: &Value) -> String {
    if info.get("ok").and_then(Value::as_bool) != Some(true) {
        return "No workspace folder is currently open.".to_string();
    }
    let root = info.get("root").and_then(Value::as_str).unwrap_or("");
    let total = info.get("totalFiles").and_then(Value::as_u64).unwrap_or(0);
    let trunc = if info.get("truncated").and_then(Value::as_bool) == Some(true) {
        ", truncated"
    } else {
        ""
    };
    let mut lines = vec![
        format!("Workspace: {root} ({total} file(s){trunc})"),
        format!("Entry candidates: {}", join_slice(info.get("entries").and_then(Value::as_array), 50)),
        format!("Source files: {}", join_slice(info.get("sources").and_then(Value::as_array), 20)),
        format!("Style files: {}", join_slice(info.get("styles").and_then(Value::as_array), 12)),
        format!("Docs: {}", join_slice(info.get("docs").and_then(Value::as_array), 12)),
        format!("Data files: {}", join_slice(info.get("data").and_then(Value::as_array), 12)),
        format!("Assets: {}", join_slice(info.get("assets").and_then(Value::as_array), 16)),
    ];
    if let Some(kits) = info.get("uiKits").and_then(Value::as_array)
        && !kits.is_empty()
    {
        lines.push(format!("UI Kits: {}", join_slice(Some(kits), 12)));
    }
    if let Some(d) = info.get("designMd").filter(|v| v.is_object()) {
        let name = d
            .get("name")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or("present");
        let status = if d.get("ok").and_then(Value::as_bool) == Some(true) {
            "valid Google DESIGN.md".to_string()
        } else {
            let n = d.get("errors").and_then(Value::as_array).map_or(0, Vec::len);
            format!("{n} error(s)")
        };
        let colors: Vec<&str> = d
            .get("colors")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        let cpart = if colors.is_empty() {
            String::new()
        } else {
            format!(", colors: {}", colors.join(" "))
        };
        lines.push(format!("DESIGN.md: {name} ({status}{cpart})"));
    } else {
        lines.push("DESIGN.md: absent".to_string());
    }
    lines.join("\n")
}

/// Load `templates/scaffolds/manifest.json` scaffolds map.
pub fn load_scaffold_manifest(templates_dir: &Path) -> Result<Map<String, Value>, String> {
    let p = templates_dir.join("scaffolds").join("manifest.json");
    let raw = fs::read_to_string(&p).map_err(|e| format!("Failed to read scaffolds manifest: {e}"))?;
    let parsed: Value = serde_json::from_str(&raw).map_err(|e| format!("Invalid scaffolds manifest: {e}"))?;
    Ok(parsed
        .get("scaffolds")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default())
}

fn resolve_scaffold_kind<'a>(
    scaffolds: &'a Map<String, Value>,
    raw_kind: &str,
) -> Option<(&'a str, &'a Value)> {
    let key = raw_kind.trim();
    if key.is_empty() {
        return None;
    }
    if let Some(v) = scaffolds.get(key) {
        return Some((scaffolds.get_key_value(key)?.0.as_str(), v));
    }
    let low = key.to_ascii_lowercase();
    for (k, entry) in scaffolds {
        if k.to_ascii_lowercase() == low {
            return Some((k.as_str(), entry));
        }
        if entry
            .get("aliases")
            .and_then(Value::as_array)
            .is_some_and(|arr| {
                arr.iter()
                    .filter_map(Value::as_str)
                    .any(|a| a.to_ascii_lowercase() == low)
            })
        {
            return Some((k.as_str(), entry));
        }
    }
    None
}

/// Copy an Open `CoDesign` starter scaffold into the workspace, preserving extension and normalizing legacy EDITMODE.
#[must_use]
pub fn run_scaffold(kind: &str, dest_path: &str, workspace_root: &str, templates_dir: &Path) -> Value {
    if workspace_root.trim().is_empty() {
        return json!({ "ok": false, "error": "No workspace folder is open." });
    }
    let Ok(scaffolds) = load_scaffold_manifest(templates_dir) else {
        return json!({ "ok": false, "error": "Scaffold manifest missing." });
    };
    let Some((hit_key, hit_entry)) = resolve_scaffold_kind(&scaffolds, kind) else {
        let avail: Vec<&str> = scaffolds.keys().take(20).map(String::as_str).collect();
        return json!({
            "ok": false,
            "error": format!("Unknown scaffold kind \"{kind}\". Available: {}", avail.join(", "))
        });
    };
    let rel_src = hit_entry.get("path").and_then(Value::as_str).unwrap_or("");
    let scaffolds_dir = templates_dir.join("scaffolds");
    let source_abs = normalize_lexical(&scaffolds_dir.join(rel_src));
    let templates_norm = normalize_lexical(templates_dir);
    if !source_abs.starts_with(&templates_norm) || !source_abs.exists() {
        return json!({ "ok": false, "error": format!("Scaffold source missing for {hit_key}") });
    }
    let Ok(mut contents) = fs::read_to_string(&source_abs) else {
        return json!({ "ok": false, "error": format!("Failed reading scaffold {hit_key}") });
    };
    let normalized_editmode = if let Some(norm) = normalize_legacy_editmode_block(&contents) {
        contents = norm;
        true
    } else {
        false
    };

    let src_ext = source_abs
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| format!(".{s}"))
        .unwrap_or_default();
    let mut target_rel = dest_path
        .trim()
        .replace('\\', "/")
        .trim_start_matches("./")
        .to_string();
    if target_rel.is_empty() {
        target_rel = source_abs
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("App.jsx")
            .to_string();
    }
    if !src_ext.is_empty() {
        let cur_ext = Path::new(&target_rel)
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| format!(".{s}"))
            .unwrap_or_default();
        if !cur_ext.eq_ignore_ascii_case(&src_ext) {
            let stem = Path::new(&target_rel)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("App");
            let parent = Path::new(&target_rel)
                .parent()
                .and_then(|p| p.to_str())
                .unwrap_or("");
            target_rel = if parent.is_empty() || parent == "." {
                format!("{stem}{src_ext}")
            } else {
                format!("{parent}/{stem}{src_ext}")
            };
        }
    }
    let Some((loc_abs, loc_rel)) = safe_inside(workspace_root, &target_rel) else {
        return json!({ "ok": false, "error": "Destination path must be inside the workspace." });
    };
    if let Some(parent) = loc_abs.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let bytes = contents.len();
    if fs::write(&loc_abs, contents).is_err() {
        return json!({ "ok": false, "error": "Failed writing scaffold file." });
    }
    json!({
        "ok": true,
        "kind": hit_key,
        "destPath": loc_rel,
        "bytes": bytes,
        "normalizedEditmode": normalized_editmode,
    })
}

/// List available brand references from `templates/brand-refs/`.
#[must_use]
pub fn list_brand_refs(templates_dir: &Path) -> Vec<Value> {
    let brand_dir = templates_dir.join("brand-refs");
    let manifest_path = brand_dir.join("manifest.json");
    let Ok(raw) = fs::read_to_string(&manifest_path) else {
        return Vec::new();
    };
    let Ok(parsed) = serde_json::from_str::<Value>(&raw) else {
        return Vec::new();
    };
    let brands = parsed
        .get("brands")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    brands
        .iter()
        .filter_map(|b| {
            let slug = b.get("slug").and_then(Value::as_str)?.to_string();
            let name = b.get("name").and_then(Value::as_str).unwrap_or(&slug).to_string();
            let category = b.get("category").and_then(Value::as_str).unwrap_or("Brand").to_string();
            let rel_path = b.get("path").and_then(Value::as_str).unwrap_or("");
            let abs = brand_dir.join(rel_path);
            let sum = fs::read_to_string(&abs).ok().map_or_else(
                || json!({ "colors": [], "fonts": [], "description": "" }),
                |s| extract_summary_from_design_md(&s),
            );
            Some(json!({
                "slug": slug,
                "name": name,
                "category": category,
                "path": rel_path,
                "colors": sum["colors"],
                "fonts": sum["fonts"],
                "description": sum["description"],
            }))
        })
        .collect()
}

/// Read a brand reference `DESIGN.md` by slug or name.
#[must_use]
pub fn read_brand_ref(slug: &str, templates_dir: &Path) -> Option<Value> {
    let clean = slug.trim().to_ascii_lowercase();
    let clean = clean.strip_prefix("brand:").unwrap_or(&clean);
    let brands = list_brand_refs(templates_dir);
    let hit = brands.into_iter().find(|b| {
        b.get("slug").and_then(Value::as_str) == Some(clean)
            || b.get("name")
                .and_then(Value::as_str)
                .is_some_and(|n| n.eq_ignore_ascii_case(clean))
    })?;
    let rel_path = hit.get("path").and_then(Value::as_str)?;
    let content = fs::read_to_string(templates_dir.join("brand-refs").join(rel_path)).ok()?;
    let mut obj = hit.as_object()?.clone();
    obj.insert("content".to_string(), Value::String(content));
    Some(Value::Object(obj))
}

/// Write a brand reference into `<workspace>/DESIGN.md`.
#[must_use]
pub fn apply_brand_ref_to_workspace(
    slug: &str,
    workspace_root: &str,
    templates_dir: &Path,
) -> Value {
    if workspace_root.trim().is_empty() {
        return json!({ "ok": false, "error": "Open a workspace folder first." });
    }
    let Some(ref_obj) = read_brand_ref(slug, templates_dir) else {
        return json!({ "ok": false, "error": format!("Unknown brand reference: {slug}") });
    };
    let content = ref_obj
        .get("content")
        .and_then(Value::as_str)
        .unwrap_or("");
    let dest = Path::new(workspace_root).join("DESIGN.md");
    if fs::write(&dest, content).is_err() {
        return json!({ "ok": false, "error": "Failed writing DESIGN.md." });
    }
    json!({
        "ok": true,
        "path": "DESIGN.md",
        "brand": ref_obj["name"],
        "slug": ref_obj["slug"],
    })
}

/// List Open `CoDesign` method skills under `templates/skills/`.
#[must_use]
pub fn list_method_skills(templates_dir: &Path) -> Vec<Value> {
    let dir = templates_dir.join("skills");
    let Ok(rd) = fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut files: Vec<String> = rd
        .flatten()
        .filter_map(|e| {
            let n = e.file_name().to_string_lossy().to_string();
            Path::new(&n)
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
                .then_some(n)
        })
        .collect();
    files.sort();
    files
        .into_iter()
        .map(|name| {
            let id = name.trim_end_matches(".md").to_string();
            let full = dir.join(&name);
            let raw = fs::read_to_string(&full).unwrap_or_default();
            let desc = DESC_FM_RE
                .captures(&raw)
                .or_else(|| USE_FM_RE.captures(&raw))
                .and_then(|c| c.get(1))
                .map_or_else(
                    || id.clone(),
                    |m| m.as_str().trim().trim_matches(['"', '\'']).to_string(),
                );
            let title = TITLE_FM_RE
                .captures(&raw)
                .and_then(|c| c.get(1))
                .map_or_else(
                    || id.clone(),
                    |m| m.as_str().trim().trim_matches(['"', '\'']).to_string(),
                );
            json!({
                "id": id,
                "name": id,
                "title": title,
                "description": desc,
                "use": desc,
                "path": full.to_string_lossy(),
            })
        })
        .collect()
}

fn list_jsx_dir(dir: &Path) -> Vec<Value> {
    let Ok(rd) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files: Vec<String> = rd
        .flatten()
        .filter_map(|e| {
            let n = e.file_name().to_string_lossy().to_string();
            Path::new(&n)
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("jsx"))
                .then_some(n)
        })
        .collect();
    files.sort();
    files
        .into_iter()
        .map(|file| {
            let id = file.trim_end_matches(".jsx").to_string();
            json!({
                "id": id,
                "file": file,
                "path": dir.join(&file).to_string_lossy(),
            })
        })
        .collect()
}

/// List Open `CoDesign` pattern snippets (`templates/design-skills/*.jsx`).
#[must_use]
pub fn list_patterns(templates_dir: &Path) -> Vec<Value> {
    list_jsx_dir(&templates_dir.join("design-skills"))
}

/// List Open `CoDesign` device frames (`templates/frames/*.jsx`).
#[must_use]
pub fn list_frames(templates_dir: &Path) -> Vec<Value> {
    list_jsx_dir(&templates_dir.join("frames"))
}

/// Return full Design Studio catalog resources (method skills, brands, scaffolds, patterns, frames).
#[must_use]
pub fn list_resources(templates_dir: &Path) -> Value {
    let skills = list_method_skills(templates_dir);
    let brands = list_brand_refs(templates_dir);
    let scaffolds_map = load_scaffold_manifest(templates_dir).unwrap_or_default();
    let mut scaffold_keys: Vec<String> = scaffolds_map.keys().cloned().collect();
    scaffold_keys.sort();
    let patterns = list_patterns(templates_dir);
    let frames = list_frames(templates_dir);

    let mut inv_res = Vec::new();
    for b in &brands {
        if let Some(slug) = b.get("slug").and_then(Value::as_str) {
            let name = b.get("name").and_then(Value::as_str).unwrap_or(slug);
            inv_res.push(json!({
                "id": format!("brand:{slug}"),
                "kind": "brand",
                "label": format!("{name} DESIGN.md"),
            }));
        }
    }
    for sk in &scaffold_keys {
        inv_res.push(json!({
            "id": sk,
            "kind": "scaffold",
            "label": format!("Scaffold: {sk}"),
        }));
    }
    for p in &patterns {
        if let Some(id) = p.get("id").and_then(Value::as_str) {
            inv_res.push(json!({
                "id": format!("pattern:{id}"),
                "kind": "pattern",
                "label": format!("Pattern: {id}"),
            }));
        }
    }
    for f in &frames {
        if let Some(id) = f.get("id").and_then(Value::as_str) {
            inv_res.push(json!({
                "id": format!("frame:{id}"),
                "kind": "pattern",
                "label": format!("Frame: {id}"),
            }));
        }
    }

    json!({
        "skills": skills,
        "brands": brands,
        "scaffolds": scaffold_keys,
        "patterns": patterns,
        "frames": frames,
        "inventoryResources": inv_res,
    })
}

/// Load a Design Studio method skill, `brand:<slug>`, `pattern:<id>`, or `frame:<id>`.
#[must_use]
pub fn load_skill_by_name(raw_name: &str, templates_dir: &Path) -> Value {
    let name = raw_name.trim();
    if name.is_empty() {
        return json!({ "status": "not-found", "reason": "Provide a skill name." });
    }
    let low = name.to_ascii_lowercase();
    if let Some(rest) = low.strip_prefix("brand:") {
        return match read_brand_ref(rest, templates_dir) {
            Some(r) => json!({
                "status": "loaded",
                "name": format!("brand:{}", r["slug"].as_str().unwrap_or(rest)),
                "body": r["content"],
                "category": "brand",
            }),
            None => json!({ "status": "not-found", "reason": format!("Brand reference not found: {name}") }),
        };
    }
    if let Some(rest) = low.strip_prefix("pattern:") {
        let id = rest.trim().trim_end_matches(".jsx");
        for p in list_patterns(templates_dir) {
            if p.get("id").and_then(Value::as_str).is_some_and(|x| x.eq_ignore_ascii_case(id))
                && let Some(path) = p.get("path").and_then(Value::as_str)
                && let Ok(body) = fs::read_to_string(path)
            {
                return json!({
                    "status": "loaded",
                    "name": format!("pattern:{}", p["id"].as_str().unwrap_or(id)),
                    "body": body,
                    "category": "pattern",
                });
            }
        }
        return json!({ "status": "not-found", "reason": format!("Pattern not found: {name}") });
    }
    if let Some(rest) = low.strip_prefix("frame:") {
        let id = rest.trim().trim_end_matches(".jsx");
        for f in list_frames(templates_dir) {
            if f.get("id").and_then(Value::as_str).is_some_and(|x| x.eq_ignore_ascii_case(id))
                && let Some(path) = f.get("path").and_then(Value::as_str)
                && let Ok(body) = fs::read_to_string(path)
            {
                return json!({
                    "status": "loaded",
                    "name": format!("frame:{}", f["id"].as_str().unwrap_or(id)),
                    "body": body,
                    "category": "frame",
                });
            }
        }
        return json!({ "status": "not-found", "reason": format!("Frame not found: {name}") });
    }

    let clean_id = low.trim_end_matches(".md");
    for sk in list_method_skills(templates_dir) {
        if sk.get("id").and_then(Value::as_str).is_some_and(|x| x.eq_ignore_ascii_case(clean_id))
            && let Some(path) = sk.get("path").and_then(Value::as_str)
            && let Ok(body) = fs::read_to_string(path)
        {
            return json!({
                "status": "loaded",
                "name": sk["id"],
                "body": body,
                "category": "design",
            });
        }
    }
    if let Some(br) = read_brand_ref(clean_id, templates_dir) {
        return json!({
            "status": "loaded",
            "name": format!("brand:{}", br["slug"].as_str().unwrap_or(clean_id)),
            "body": br["content"],
            "category": "brand",
        });
    }
    json!({ "status": "not-found", "reason": format!("No skill registered as \"{name}\".") })
}

fn is_full_html(src: &str) -> bool {
    FULL_HTML_RE.is_match(src) || (HEAD_RE.is_match(src) && BODY_RE.is_match(src))
}

fn is_jsx_shaped(src: &str) -> bool {
    if is_full_html(src) {
        return false;
    }
    src.contains("ReactDOM.createRoot")
        || src.contains("EDITMODE-BEGIN")
        || APP_DECL_RE.is_match(src)
        || JSX_TAG_RE.is_match(src)
}

/// Static JSX/HTML/DESIGN.md validation matching `tools.cjs` `lintJsxStructure` + `lintHtmlBasic`.
#[must_use]
pub fn lint_artifact(src: &str, design_md_raw: Option<&str>) -> Value {
    let mut errors: Vec<Value> = Vec::new();
    let mut warnings: Vec<Value> = Vec::new();

    if is_jsx_shaped(src) {
        if FENCE_LINE_RE.is_match(src) {
            errors.push(json!({ "source": "syntax", "message": "Leftover markdown code fence (```) inside JSX — remove it." }));
        }
        if !src.contains("ReactDOM.createRoot") {
            errors.push(json!({ "source": "syntax", "message": "Missing ReactDOM.createRoot(document.getElementById('root')).render(<App />) mount call." }));
        }
        if !APP_DECL_RE.is_match(src) {
            errors.push(json!({ "source": "syntax", "message": "Missing `function App()` or `const App = ...` declaration." }));
        }
        if ES_IMPORT_RE.is_match(src) {
            errors.push(json!({ "source": "syntax", "message": "Remove ES `import` statements — React, ReactDOM, IOSDevice, and DesignCanvas are global in the host runtime." }));
        }
    } else {
        let mut stack: Vec<String> = Vec::new();
        for cap in TAG_RE.captures_iter(src) {
            let is_close = cap.get(1).is_some_and(|m| m.as_str() == "/");
            let tag = cap.get(2).map_or("", |m| m.as_str()).to_ascii_lowercase();
            let self_close = cap.get(3).is_some_and(|m| m.as_str() == "/");
            if self_close || VOID_TAGS.contains(&tag.as_str()) {
                continue;
            }
            if is_close {
                if stack.last().is_some_and(|t| t == &tag) {
                    stack.pop();
                } else {
                    errors.push(json!({
                        "source": "html",
                        "message": format!("Closing </{tag}> without matching open tag."),
                    }));
                }
            } else {
                stack.push(tag);
            }
        }
        let start = stack.len().saturating_sub(5);
        for tag in &stack[start..] {
            errors.push(json!({ "source": "html", "message": format!("Unclosed <{tag}>.") }));
        }
    }

    for m in IMG_RE.find_iter(src) {
        if !ALT_RE.is_match(m.as_str()) {
            errors.push(json!({ "source": "html", "message": "<img> missing alt attribute." }));
            break;
        }
    }
    if DEAD_HREF_RE.is_match(src) {
        errors.push(json!({
            "source": "html",
            "message": "Anchor href=\"#\" has no destination; use a <button> for interactive actions.",
        }));
    }

    if let Some(dm) = design_md_raw {
        for f in validate_design_md(dm) {
            let sev = f.get("severity").and_then(Value::as_str).unwrap_or("");
            let path = f.get("path").and_then(Value::as_str).unwrap_or("");
            let msg = f.get("message").and_then(Value::as_str).unwrap_or("");
            if sev == "error" {
                errors.push(json!({ "source": "DESIGN.md", "message": format!("{path}: {msg}") }));
            } else if sev == "warning" {
                warnings.push(json!({ "source": "DESIGN.md", "message": format!("{path}: {msg}") }));
            }
        }
    }

    json!({ "errors": errors, "warnings": warnings })
}

fn sanitize_slug(raw: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in raw.trim().to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "untitled".to_string()
    } else {
        trimmed
    }
}

/// Write a componentized UI kit bundle under `ui_kits/<slug>/` cleanly inside `root`.
#[must_use]
#[allow(clippy::too_many_lines)]
pub fn decompose_to_ui_kit(args: &Value, root: &str, generated_at: &str) -> Value {
    if root.trim().is_empty() {
        return json!({ "error": "Open a workspace folder first." });
    }
    let slug = sanitize_slug(args.get("slug").and_then(Value::as_str).unwrap_or(""));
    let base_dir = format!("ui_kits/{slug}");
    let comps = args
        .get("components")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let tokens = args
        .get("tokens")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);

    let mut written: Vec<String> = Vec::new();
    let write_rel = |rel: &str, content: &str, written: &mut Vec<String>| -> Result<(), String> {
        let Some((abs, clean_rel)) = safe_inside(root, rel) else {
            return Err(format!("Unsafe output path: {rel}"));
        };
        if let Some(p) = abs.parent() {
            fs::create_dir_all(p).map_err(|e| format!("Failed creating folder: {e}"))?;
        }
        fs::write(&abs, content).map_err(|e| format!("Failed writing {clean_rel}: {e}"))?;
        written.push(clean_rel);
        Ok(())
    };

    if let Err(e) = write_rel(
        &format!("{base_dir}/index.html"),
        args.get("indexHtml").and_then(Value::as_str).unwrap_or(""),
        &mut written,
    ) {
        return json!({ "error": e });
    }
    let mut comp_names = Vec::new();
    let mut comp_bullets = Vec::new();
    for c in comps {
        let cname = c.get("name").and_then(Value::as_str).unwrap_or("Component");
        comp_names.push(cname.to_string());
        let raw_fname = c
            .get("filename")
            .and_then(Value::as_str)
            .map_or_else(|| format!("{cname}.tsx"), str::to_string);
        let fname = Path::new(&raw_fname)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("Component.tsx")
            .to_string();
        if let Err(e) = write_rel(
            &format!("{base_dir}/components/{fname}"),
            c.get("source").and_then(Value::as_str).unwrap_or(""),
            &mut written,
        ) {
            return json!({ "error": e });
        }
        let props_sum = c.get("propsSummary").and_then(Value::as_str).unwrap_or("");
        let suffix = if props_sum.is_empty() {
            String::new()
        } else {
            format!(" — {props_sum}")
        };
        comp_bullets.push(format!("- **{cname}** (`components/{fname}`){suffix}"));
    }

    let mut grouped: BTreeMap<String, Vec<(&str, &str)>> = BTreeMap::new();
    let mut token_counts: BTreeMap<String, usize> = BTreeMap::new();
    for t in tokens {
        let cat = t
            .get("category")
            .and_then(Value::as_str)
            .unwrap_or("color")
            .to_string();
        let name = t.get("name").and_then(Value::as_str).unwrap_or("");
        let val = t.get("value").and_then(Value::as_str).unwrap_or("");
        *token_counts.entry(cat.clone()).or_insert(0) += 1;
        grouped.entry(cat).or_default().push((name, val));
    }

    let mut css = String::from(":root {\n");
    for (cat, list) in &grouped {
        let _ = writeln!(css, "  /* {cat} */");
        for (name, val) in list {
            if name.starts_with("--") {
                let _ = writeln!(css, "  {name}: {val};");
            } else {
                let _ = writeln!(css, "  --{name}: {val};");
            }
        }
    }
    css.push_str("}\n");
    if let Err(e) = write_rel(&format!("{base_dir}/tokens.css"), &css, &mut written) {
        return json!({ "error": e });
    }

    let manifest = json!({
        "schemaVersion": 1,
        "generator": "zenith-open-codesign decompose_to_ui_kit",
        "generatedAt": generated_at,
        "slug": slug,
        "components": comp_names,
        "tokens": token_counts,
    });
    let manifest_str = format!(
        "{}\n",
        serde_json::to_string_pretty(&manifest).unwrap_or_else(|_| "{}".to_string())
    );
    if let Err(e) = write_rel(&format!("{base_dir}/manifest.json"), &manifest_str, &mut written) {
        return json!({ "error": e });
    }

    let mut readme = format!(
        "# UI Kit: {slug}\n\nGenerated by Zenith Design Studio (Open CoDesign `decompose_to_ui_kit`).\n\n## Components\n{}\n",
        comp_bullets.join("\n")
    );
    if let Some(notes) = args
        .get("readmeNotes")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        let _ = write!(readme, "\n## Handoff Notes\n\n{notes}\n");
    }
    if let Err(e) = write_rel(&format!("{base_dir}/README.md"), &readme, &mut written) {
        return json!({ "error": e });
    }

    json!({
        "ok": true,
        "slug": slug,
        "componentCount": comps.len(),
        "tokenCount": tokens.len(),
        "outputPaths": written,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_inside_prevents_traversal() {
        assert!(safe_inside("/tmp/ws", "App.jsx").is_some());
        assert!(safe_inside("/tmp/ws", "../secret").is_none());
        assert!(safe_inside("", "App.jsx").is_none());
    }

    #[test]
    fn lint_artifact_flags_jsx_and_html_defects() {
        let bad_jsx = lint_artifact("import React from 'react';\nfunction Foo() { return <Widget/>; }", None);
        let errs = bad_jsx["errors"].as_array().expect("errors");
        assert!(errs.len() >= 3);

        let bad_html = lint_artifact("<a href=\"#\">x</a><img src=\"a.png\">", None);
        assert_eq!(bad_html["errors"].as_array().map(Vec::len), Some(2));
    }
}
