//! Workspace preview artifact scanner, inspector, tweak patcher, and tool metadata matching `app/studios/design/tools.cjs`.

use regex::Regex;
use serde::Serialize;
use serde_json::{Value, json};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;
use std::time::UNIX_EPOCH;

static OD_ELEM_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?is)<([a-z0-9-]+)([^>]*\bdata-od-id=["']([^"']+)["'][^>]*)>"#).expect("od elem")
});
static SCREEN_LABEL_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)\bdata-screen-label=["']([^"']+)["']"#).expect("screen lbl")
});
static EDITMODE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"/\*EDITMODE-BEGIN\*/([\s\S]*?)/\*EDITMODE-END\*/").expect("editmode re")
});

/// Single previewable file entry discovered in workspace.
#[derive(Debug, Clone, Serialize)]
pub struct PreviewFileEntry {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub mtime: u64,
}

/// Complete scan of workspace HTML, PDF, video, and design token files.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePreviews {
    pub html_files: Vec<PreviewFileEntry>,
    pub pdf_files: Vec<PreviewFileEntry>,
    pub video_files: Vec<PreviewFileEntry>,
    pub design_files: Vec<PreviewFileEntry>,
}

/// Inspectable `[data-od-id]` element extracted from HTML.
#[derive(Debug, Clone, Serialize)]
pub struct OdTarget {
    pub id: String,
    pub tag: String,
    pub selector: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

/// Result of inspecting an HTML deliverable.
#[derive(Debug, Clone, Serialize)]
pub struct InspectResult {
    pub targets: Vec<OdTarget>,
    pub tweaks: Option<Value>,
}

/// Scan workspace up to depth 4 for previewable HTML, PDF, video, and design files.
pub fn scan_workspace_previews(root: Option<&Path>) -> WorkspacePreviews {
    let mut out = WorkspacePreviews {
        html_files: Vec::new(),
        pdf_files: Vec::new(),
        video_files: Vec::new(),
        design_files: Vec::new(),
    };
    let Some(base) = root else {
        return out;
    };
    walk_previews(base, base, 0, &mut out);
    out.html_files.sort_by_key(|a| std::cmp::Reverse(a.mtime));
    out.pdf_files.sort_by_key(|a| std::cmp::Reverse(a.mtime));
    out.video_files.sort_by_key(|a| std::cmp::Reverse(a.mtime));
    out.design_files.sort_by(|a, b| a.path.cmp(&b.path));
    out
}

fn walk_previews(base: &Path, dir: &Path, depth: usize, out: &mut WorkspacePreviews) {
    if depth > 4 {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    for ent in rd.flatten() {
        let name = ent.file_name().to_string_lossy().into_owned();
        if matches!(
            name.as_str(),
            "node_modules" | ".git" | "dist" | "build" | ".next"
        ) {
            continue;
        }
        let abs = ent.path();
        if abs.is_dir() {
            walk_previews(base, &abs, depth + 1, out);
            continue;
        }
        if !abs.is_file() {
            continue;
        }
        let rel = abs
            .strip_prefix(base)
            .unwrap_or(&abs)
            .to_string_lossy()
            .replace('\\', "/");
        let Ok(st) = fs::metadata(&abs) else {
            continue;
        };
        let mtime = st
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));
        let ext = abs
            .extension()
            .and_then(|s| s.to_str())
            .map(str::to_ascii_lowercase)
            .unwrap_or_default();
        let entry = PreviewFileEntry {
            path: rel,
            name: name.clone(),
            size: st.len(),
            mtime,
        };
        let low = name.to_ascii_lowercase();
        if ext == "html" || ext == "htm" {
            out.html_files.push(entry);
        } else if ext == "pdf" {
            out.pdf_files.push(entry);
        } else if matches!(ext.as_str(), "mp4" | "webm" | "mov" | "gif") {
            out.video_files.push(entry);
        } else if low == "design.md"
            || low == "motion.md"
            || low == "variables.css"
            || low == "tokens.css"
            || low == "tokens.json"
        {
            out.design_files.push(entry);
        }
    }
}

/// Extract `[data-od-id]` targets and `/*EDITMODE*/` defaults from HTML source.
pub fn inspect_html_file(html: &str) -> InspectResult {
    let mut targets = Vec::new();
    for caps in OD_ELEM_RE.captures_iter(html) {
        let tag = caps.get(1).map_or("", |m| m.as_str()).to_ascii_lowercase();
        let attrs = caps.get(2).map_or("", |m| m.as_str());
        let id = caps.get(3).map_or("", |m| m.as_str()).to_string();
        let label = SCREEN_LABEL_RE
            .captures(attrs)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().to_string());
        targets.push(OdTarget {
            selector: format!("[data-od-id=\"{id}\"]"),
            id,
            tag,
            label,
        });
        if targets.len() >= 120 {
            break;
        }
    }
    let tweaks = EDITMODE_RE.captures(html).and_then(|caps| {
        caps.get(1).map(|m| {
            serde_json::from_str::<Value>(m.as_str().trim())
                .unwrap_or_else(|e| serde_json::json!({ "_parseError": e.to_string() }))
        })
    });
    InspectResult { targets, tweaks }
}

/// Patch `/*EDITMODE-BEGIN*/.../*EDITMODE-END*/` JSON block in HTML with new key/value pairs.
pub fn patch_html_tweaks(html: &str, patch: &Value) -> Result<(String, Value), String> {
    let Some(caps) = EDITMODE_RE.captures(html) else {
        return Err("No /*EDITMODE-BEGIN*/ ... /*EDITMODE-END*/ block found".to_string());
    };
    let mut merged = caps
        .get(1)
        .and_then(|m| serde_json::from_str::<Value>(m.as_str().trim()).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| serde_json::json!({}));
    if let (Some(dst), Some(src)) = (merged.as_object_mut(), patch.as_object()) {
        for (k, v) in src {
            dst.insert(k.clone(), v.clone());
        }
    }
    let serialized = serde_json::to_string_pretty(&merged).map_err(|e| e.to_string())?;
    let replaced = EDITMODE_RE
        .replacen(
            html,
            1,
            format!("/*EDITMODE-BEGIN*/{serialized}/*EDITMODE-END*/"),
        )
        .into_owned();
    Ok((replaced, merged))
}

/// Whether a Design Studio tool invocation is read-only / safe to run alongside looking tools.
pub fn is_looking_design_tool(name: &str, args: &Value) -> bool {
    if name == "design_validate" {
        return true;
    }
    if name == "design_component" {
        return matches!(
            args.get("action").and_then(Value::as_str),
            Some("list" | "get")
        );
    }
    if name == "design_preview" {
        return matches!(
            args.get("action").and_then(Value::as_str),
            Some("list" | "inspect")
        );
    }
    if name == "design_remotion" {
        return matches!(
            args.get("action").and_then(Value::as_str),
            Some("status" | "compositions" | "validate")
        );
    }
    if name == "design_font" {
        return matches!(
            args.get("action").and_then(Value::as_str),
            Some("inspect" | "list")
        );
    }
    false
}

/// Human-readable one-line summary for tool logs.
pub fn describe_design_tool(name: &str, args: &Value) -> Option<String> {
    let cut_s = |s: &str, n: usize| {
        let flat = s.split_whitespace().collect::<Vec<_>>().join(" ");
        if flat.chars().count() > n {
            format!(
                "{}…",
                flat.chars().take(n.saturating_sub(1)).collect::<String>()
            )
        } else {
            flat
        }
    };
    let rel_s = |s: &str| {
        let clean = s
            .split(['\r', '\n', '"', '<', '>'])
            .next()
            .unwrap_or("")
            .replace('\\', "/");
        clean.strip_prefix("./").unwrap_or(&clean).to_string()
    };
    let path_arg = args.get("path").and_then(Value::as_str).unwrap_or("");
    let act = args.get("action").and_then(Value::as_str).unwrap_or("");
    let id_or_name = args
        .get("id")
        .and_then(Value::as_str)
        .or_else(|| args.get("name").and_then(Value::as_str))
        .unwrap_or("");
    match name {
        "design_brand_extract" => {
            let label = args
                .get("name")
                .and_then(Value::as_str)
                .or_else(|| args.get("url").and_then(Value::as_str))
                .unwrap_or("");
            Some(format!("Extracted brand system {}", cut_s(label, 36)))
        }
        "design_validate" => Some(format!("Audited {}", rel_s(path_arg))),
        "design_scaffold" => {
            let tpl = args
                .get("template")
                .and_then(Value::as_str)
                .unwrap_or("design");
            Some(format!("Scaffolded {tpl} -> {}", rel_s(path_arg)))
        }
        "design_export_pdf" => Some(format!("Exported PDF {}", rel_s(path_arg))),
        "design_component" => Some(match act {
            "list" => "Listed UI components".to_string(),
            "get" => format!("Read component {}", cut_s(id_or_name, 36)),
            "save" => format!(
                "Saved component {}",
                cut_s(args.get("name").and_then(Value::as_str).unwrap_or(""), 36)
            ),
            "use" => format!(
                "Inserted component {}",
                cut_s(args.get("id").and_then(Value::as_str).unwrap_or(""), 36)
            ),
            "remove" => format!(
                "Removed component {}",
                cut_s(args.get("id").and_then(Value::as_str).unwrap_or(""), 36)
            ),
            _ => "Updated components".to_string(),
        }),
        "design_preview" => Some(match act {
            "open" => format!("Previewed {}", rel_s(path_arg)),
            "inspect" => format!("Inspected elements in {}", rel_s(path_arg)),
            "tweak" => format!("Tweaked controls in {}", rel_s(path_arg)),
            _ => "Scanned preview board artifacts".to_string(),
        }),
        "design_remotion" => {
            let comp = args
                .get("compositionId")
                .and_then(Value::as_str)
                .unwrap_or("");
            let pdir = args
                .get("projectDir")
                .and_then(Value::as_str)
                .unwrap_or("video");
            Some(match act {
                "status" => format!("Checked Remotion project in {}", rel_s(pdir)),
                "init" => format!("Scaffolded Remotion project in {}", rel_s(pdir)),
                "compositions" => "Listed Remotion compositions".to_string(),
                "validate" => format!("Audited Remotion project in {}", rel_s(pdir)),
                "studio" => "Launched Remotion Studio preview".to_string(),
                "still" => format!("Rendered Remotion still {}", cut_s(comp, 32)),
                "frames" => format!("Rendered Remotion QA frames {}", cut_s(comp, 32)),
                "render" => format!("Rendered Remotion video {}", cut_s(comp, 32)),
                "install" => format!("Installed Remotion dependencies in {}", rel_s(pdir)),
                _ => "Ran Remotion workflow".to_string(),
            })
        }
        "design_font" => Some(match act {
            "list" => "Listed custom fonts".to_string(),
            "inspect" => format!("Inspected font {}", rel_s(path_arg)),
            _ => format!(
                "Forged custom font {}",
                cut_s(args.get("name").and_then(Value::as_str).unwrap_or("Custom"), 36)
            ),
        }),
        _ => None,
    }
}

fn safe_inside(root: Option<&Path>, raw_rel: &str) -> Option<(PathBuf, String)> {
    let base = root?;
    let clean = raw_rel.trim().trim_start_matches(['/', '\\']).replace('\\', "/");
    if clean.is_empty() {
        return None;
    }
    let rel_path = Path::new(&clean);
    let mut joined = base.to_path_buf();
    for c in rel_path.components() {
        match c {
            Component::Normal(seg) => joined.push(seg),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    Some((joined, clean))
}

fn design_validate_tool(args: &Value, root: Option<&Path>) -> Value {
    let Some((abs, rel)) = safe_inside(root, args["path"].as_str().unwrap_or("")) else {
        return json!({ "result": { "error": "Provide a workspace-relative path (and open a workspace folder first)." } });
    };
    let kind = args["kind"].as_str().unwrap_or("auto");
    let is_remotion_ext = Path::new(&rel)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "tsx" | "ts" | "jsx"));
    if kind == "remotion" || (kind == "auto" && (abs.is_dir() || is_remotion_ext)) {
        let res = if abs.is_dir() {
            root.map_or_else(
                || json!({ "error": "Open a workspace folder first." }),
                |r| serde_json::to_value(crate::remotion::audit_remotion_project(r, Some(&rel))).unwrap_or_else(|_| json!({})),
            )
        } else if let Ok(content) = fs::read_to_string(&abs) {
            serde_json::to_value(crate::remotion::audit_remotion_source(&content, &rel)).unwrap_or_else(|_| json!({}))
        } else {
            json!({ "error": format!("Could not read \"{rel}\".") })
        };
        return json!({ "result": res });
    }
    let Ok(content) = fs::read_to_string(&abs) else {
        return json!({ "result": { "error": format!("Could not read \"{rel}\".") } });
    };
    let is_md = kind == "design-md"
        || (!matches!(kind, "html" | "slides" | "animation" | "document")
            && Path::new(&rel).extension().is_some_and(|e| e.eq_ignore_ascii_case("md")));
    let res = if is_md {
        serde_json::to_value(crate::validate::validate_design_md(&content))
    } else {
        serde_json::to_value(crate::validate::validate_html_artifact(&content, kind))
    };
    json!({ "result": res.unwrap_or_else(|_| json!({})) })
}

fn design_scaffold_tool(args: &Value, root: Option<&Path>) -> Value {
    let tpl = args["template"].as_str().unwrap_or("").to_ascii_lowercase();
    if tpl == "remotion" {
        let Some(base) = root else {
            return json!({ "result": { "error": "Open a workspace folder first." } });
        };
        let mut opts: crate::remotion::RemotionInitOptions =
            serde_json::from_value(args.clone()).unwrap_or_default();
        if opts.project_dir.as_deref().is_none_or(|s| s.trim().is_empty())
            && let Some(p) = args["path"].as_str().map(str::trim).filter(|s| !s.is_empty())
        {
            opts.project_dir = Some(p.to_string());
        }
        return match crate::remotion::scaffold_remotion_project(base, &opts) {
            Ok(rep) => json!({
                "result": {
                    "ok": true,
                    "template": "remotion",
                    "projectDir": rep.project_dir,
                    "compositionId": rep.composition_id,
                    "width": rep.width,
                    "height": rep.height,
                    "fps": rep.fps,
                    "durationInFrames": rep.duration_in_frames,
                    "writtenFiles": rep.written_files,
                    "skippedFiles": rep.skipped_files,
                    "note": "Scaffolded Remotion 4 TypeScript project synced to active DESIGN.md. Run `design_remotion { action: \"install\" }` or `npm install` in the project folder, then `design_remotion { action: \"frames\" }` or `render`.",
                },
                "preview": { "type": "open", "path": format!("{}/Motion.md", rep.project_dir), "mode": "spec" },
            }),
            Err(e) => json!({ "result": { "error": e } }),
        };
    }
    let Some((abs, rel)) = safe_inside(root, args["path"].as_str().unwrap_or("")) else {
        return json!({ "result": { "error": "Provide a valid workspace-relative path (with a project folder open)." } });
    };
    let opts: crate::scaffolds::ScaffoldOptions = serde_json::from_value(args.clone()).unwrap_or_default();
    let html = match tpl.as_str() {
        "slides" => crate::scaffolds::build_slides_scaffold(&opts, root),
        "animation" => crate::scaffolds::build_animation_scaffold(&opts, root),
        "website" => crate::scaffolds::build_website_scaffold(&opts, root),
        "3d" => crate::scaffolds::build_3d_scaffold(&opts, root),
        "document" => crate::scaffolds::build_document_scaffold(&opts),
        _ => return json!({ "result": { "error": format!("Unknown scaffold template: {tpl}") } }),
    };
    if let Some(parent) = abs.parent() && let Err(e) = fs::create_dir_all(parent) {
        return json!({ "result": { "error": e.to_string() } });
    }
    if let Err(e) = fs::write(&abs, &html) {
        return json!({ "result": { "error": e.to_string() } });
    }
    json!({
        "result": {
            "ok": true,
            "template": tpl,
            "path": rel,
            "bytes": html.len(),
            "note": "Scaffold written and opened on Preview Board. Customize the placeholder sections with domain content, visuals, and active DESIGN.md tokens.",
        },
        "preview": { "type": "open", "path": rel, "mode": "preview" },
    })
}

fn design_component_tool(args: &Value, root: Option<&Path>, lib_dir: &Path) -> Value {
    let act = args["action"].as_str().unwrap_or("");
    let key = args["id"].as_str().or_else(|| args["name"].as_str()).unwrap_or("");
    match act {
        "list" => json!({ "result": crate::components::list_components_full(lib_dir, root) }),
        "get" => {
            let r = crate::components::get_component_full(lib_dir, key, root);
            json!({ "result": if r.is_null() { json!({ "error": "Component not found." }) } else { r } })
        }
        "save" => {
            if args["name"].as_str().unwrap_or("").trim().is_empty() {
                return json!({ "result": { "ok": false, "error": "Give the component a name." } });
            }
            if args["html"].as_str().unwrap_or("").trim().chars().count() < 8 {
                return json!({ "result": { "ok": false, "error": "Provide component HTML markup (at least 8 characters)." } });
            }
            let Ok(comp) = serde_json::from_value::<crate::components::DesignComponent>(args.clone()) else {
                return json!({ "result": { "ok": false, "error": "Could not save component." } });
            };
            match crate::components::save_component(lib_dir, comp, root) {
                Ok((saved, rel_path)) => {
                    let mut comp_v = serde_json::to_value(&saved).unwrap_or_else(|_| json!({}));
                    if let Some(m) = comp_v.as_object_mut() {
                        m.insert("scope".to_string(), json!(if rel_path.is_empty() { "library" } else { "workspace" }));
                        m.insert("relPath".to_string(), json!(rel_path));
                    }
                    let preview = if rel_path.is_empty() { Value::Null } else { json!({ "type": "open", "path": rel_path, "mode": "preview" }) };
                    json!({ "result": { "ok": true, "component": comp_v, "relPath": rel_path }, "preview": preview, "notifyComponents": true })
                }
                Err(e) => json!({ "result": { "ok": false, "error": e } }),
            }
        }
        "use" => {
            let r = crate::components::use_component_full(lib_dir, key, root, args["targetPath"].as_str());
            let preview = if r["ok"].as_bool() == Some(true) && let Some(p) = r["path"].as_str() && !p.is_empty() {
                json!({ "type": "open", "path": p, "mode": "preview" })
            } else {
                Value::Null
            };
            json!({ "result": r, "preview": preview, "notifyComponents": r["ok"].as_bool() == Some(true) })
        }
        "remove" => {
            let r = crate::components::remove_component_full(lib_dir, key, root);
            json!({ "result": r, "notifyComponents": r["ok"].as_bool() == Some(true) })
        }
        _ => json!({ "result": { "error": "Unknown component action." } }),
    }
}

fn design_preview_tool(args: &Value, root: Option<&Path>, lib_dir: &Path) -> Value {
    let act = args["action"].as_str().unwrap_or("");
    if act == "list" {
        let mut scan = serde_json::to_value(scan_workspace_previews(root)).unwrap_or_else(|_| json!({}));
        let comps: Vec<Value> = crate::components::list_components_full(lib_dir, root)["components"]
            .as_array()
            .map(|arr| arr.iter().map(|c| json!({
                "id": c["id"], "name": c["name"], "category": c["category"],
                "relPath": c.get("relPath").cloned().unwrap_or(Value::Null),
            })).collect())
            .unwrap_or_default();
        if let Some(m) = scan.as_object_mut() { m.insert("components".to_string(), Value::Array(comps)); }
        return json!({ "result": scan });
    }
    let Some((abs, rel)) = safe_inside(root, args["path"].as_str().unwrap_or("")) else {
        return json!({ "result": { "error": "Provide a valid workspace-relative path." } });
    };
    if !abs.exists() {
        return json!({ "result": { "error": format!("File not found: {rel}") } });
    }
    match act {
        "open" => {
            let is_md = Path::new(&rel).extension().is_some_and(|e| e.eq_ignore_ascii_case("md"));
            let mode = args["mode"].as_str().filter(|s| !s.is_empty()).unwrap_or(if is_md { "spec" } else { "preview" });
            let vp = args["viewport"].as_str().filter(|s| !s.is_empty()).unwrap_or("fill");
            json!({ "result": { "ok": true, "opened": rel, "viewport": vp }, "preview": { "type": "open", "path": rel, "mode": mode, "viewport": vp } })
        }
        "inspect" => {
            let insp = inspect_html_file(&fs::read_to_string(&abs).unwrap_or_default());
            json!({ "result": { "ok": true, "path": rel, "targets": insp.targets, "tweaks": insp.tweaks } })
        }
        "tweak" => {
            let html = fs::read_to_string(&abs).unwrap_or_default();
            let patch = args.get("tweaks").cloned().unwrap_or_else(|| json!({}));
            match patch_html_tweaks(&html, &patch) {
                Ok((updated, tweaks)) => match fs::write(&abs, &updated) {
                    Ok(()) => json!({ "result": { "ok": true, "path": rel, "tweaks": tweaks }, "preview": { "type": "open", "path": rel, "mode": "preview", "reload": true } }),
                    Err(e) => json!({ "result": { "error": format!("{e} in {rel}") } }),
                },
                Err(e) => json!({ "result": { "error": format!("{e} in {rel}") } }),
            }
        }
        _ => json!({ "result": { "error": "Unknown preview action." } }),
    }
}

/// Dispatch deterministic Design Studio tools matching `app/studios/design/tools.cjs`.
#[must_use]
pub fn call_design_tool(name: &str, args: &Value, root: Option<&Path>, lib_dir: &Path) -> Value {
    match name {
        "design_validate" => design_validate_tool(args, root),
        "design_scaffold" => design_scaffold_tool(args, root),
        "design_component" => design_component_tool(args, root, lib_dir),
        "design_preview" => design_preview_tool(args, root, lib_dir),
        "design_font" => crate::font_foundry::call_design_font(args, root),
        _ => json!({ "result": { "error": format!("Unknown design studio tool: {name}") } }),
    }
}
