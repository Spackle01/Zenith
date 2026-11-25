//! Custom design archive & permanent app-bundle management matching `app/designs.cjs`.

use serde::{Deserialize, Serialize};
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};
use zenith_core::fsutil::write_json;

/// Archived custom design metadata stored in `userData/designs/<id>.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomDesignMeta {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub group: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub style: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub colors: Vec<String>,
    #[serde(default)]
    pub fonts: Vec<String>,
    #[serde(default)]
    pub guide: String,
    #[serde(default)]
    pub image: String,
    #[serde(default)]
    pub workspace_path: String,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub updated_at: u64,
}

/// Strip YAML frontmatter from `DESIGN.md` to extract clean summary text.
pub fn strip_frontmatter(md: &str) -> String {
    let normalized = md.replace("\r\n", "\n");
    if let Some(rest) = normalized.strip_prefix("---\n")
        && let Some(end) = rest.find("\n---")
    {
        return rest[end + 4..].trim().to_string();
    }
    md.to_string()
}

/// Snapshot workspace `design/<slug>/` and `components/*.html` into permanent app storage `userData/designs/<id>/`.
pub fn save_bundle(
    bundle_dir: &Path,
    ws_root: &Path,
    design_dir_rel: &str,
) -> Result<Vec<String>, String> {
    let mut copied = Vec::new();
    let src_design = ws_root.join(design_dir_rel);
    if !src_design.is_dir() {
        return Ok(copied);
    }
    let dst_design = bundle_dir.join(design_dir_rel);
    copy_dir_filtered(&src_design, &dst_design, &mut copied, ws_root)?;
    let src_comps = ws_root.join("components");
    if src_comps.is_dir() {
        let dst_comps = bundle_dir.join("components");
        copy_dir_filtered(&src_comps, &dst_comps, &mut copied, ws_root)?;
    }
    Ok(copied)
}

fn copy_dir_filtered(
    src: &Path,
    dst: &Path,
    copied: &mut Vec<String>,
    ws_root: &Path,
) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    let rd = fs::read_dir(src).map_err(|e| e.to_string())?;
    for ent in rd.flatten() {
        let p = ent.path();
        let target = dst.join(ent.file_name());
        if p.is_dir() {
            copy_dir_filtered(&p, &target, copied, ws_root)?;
        } else if p.is_file() {
            fs::copy(&p, &target).map_err(|e| e.to_string())?;
            let rel = p.strip_prefix(ws_root).map_or_else(
                |_| p.to_string_lossy().into_owned(),
                |r| r.to_string_lossy().replace('\\', "/"),
            );
            copied.push(rel);
        }
    }
    Ok(())
}

/// Update metadata JSON file atomically if it exists.
pub fn update_meta(
    designs_dir: &Path,
    id: &str,
    patch: &serde_json::Value,
) -> Result<CustomDesignMeta, String> {
    let meta_path = designs_dir.join(format!("{id}.json"));
    let raw = fs::read_to_string(&meta_path).map_err(|e| format!("Design {id} not found: {e}"))?;
    let mut doc: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    if let (Some(dst), Some(src)) = (doc.as_object_mut(), patch.as_object()) {
        for (k, v) in src {
            dst.insert(k.clone(), v.clone());
        }
    }
    write_json(&meta_path, &doc, true).map_err(|e| e.to_string())?;
    serde_json::from_value(doc).map_err(|e| e.to_string())
}

/// Remove a design metadata JSON, optional PNG cover, and permanent app bundle folder cleanly.
pub fn remove_design(designs_dir: &Path, id: &str) -> bool {
    let json_p = designs_dir.join(format!("{id}.json"));
    let png_p = designs_dir.join(format!("{id}.png"));
    let bundle_p: PathBuf = designs_dir.join(id);
    let existed = json_p.exists() || png_p.exists() || bundle_p.exists();
    let _ = fs::remove_file(json_p);
    let _ = fs::remove_file(png_p);
    if bundle_p.is_dir() {
        let _ = fs::remove_dir_all(bundle_p);
    }
    existed
}

use crate::design_docs::{
    brief as docs_brief, outline as docs_outline, parse as docs_parse, section as docs_section,
    tokens_css as docs_tokens_css,
};
use regex::Regex;
use serde_json::{Value, json};
use std::collections::BTreeSet;
use std::sync::LazyLock;
use std::time::UNIX_EPOCH;
use zenith_core::fsutil::write_atomic;

static HEX_COLOR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^#[0-9a-f]{3,8}$").expect("hex color"));
static SAFE_DOC_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(systems|templates)/[a-z0-9-]+/design\.md$").expect("safe doc"));
static ID_VALID_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-z0-9][a-z0-9-]{2,60}$").expect("id re"));
static HEX_SCAN_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)#[0-9a-f]{6}\b").expect("hex scan"));
static FONT_SCAN_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)--font-(?:display|body|sans|mono)\s*:\s*['"]?([^;,'"\n}]+)"#)
        .expect("font scan")
});

fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0];
        let b1 = *chunk.get(1).unwrap_or(&0);
        let b2 = *chunk.get(2).unwrap_or(&0);
        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 3) << 4) | (b1 >> 4)) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(b2 & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn clean_text(v: Option<&Value>, max: usize) -> String {
    let raw = v.and_then(Value::as_str).unwrap_or("");
    let one: String = raw
        .chars()
        .map(|c| if c == '\r' || c == '\n' { ' ' } else { c })
        .collect();
    one.trim().chars().take(max).collect()
}

fn norm_key(s: &str) -> String {
    s.to_ascii_lowercase()
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .collect()
}

fn norm_dir(p: &Path) -> String {
    let resolved = fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let s = resolved.to_string_lossy().replace('\\', "/");
    if cfg!(windows) {
        s.to_ascii_lowercase()
    } else {
        s
    }
}

fn data_url(file: &Path) -> String {
    let Ok(st) = fs::metadata(file) else {
        return String::new();
    };
    if st.len() == 0 || st.len() > 900_000 {
        return String::new();
    }
    let Ok(bytes) = fs::read(file) else {
        return String::new();
    };
    if bytes.is_empty() || bytes.len() > 900_000 {
        return String::new();
    }
    format!("data:image/png;base64,{}", encode_base64(&bytes))
}

/// Check if an archived bundle directory under `<custom_dir>/<id>` holds design or component artifacts.
pub fn bundle_path_of(custom_dir: &Path, id: &str) -> String {
    if !ID_VALID_RE.is_match(id) {
        return String::new();
    }
    let root = custom_dir.join(id);
    if !root.is_dir() {
        return String::new();
    }
    let d_root = root.join("design");
    if d_root.is_dir()
        && let Ok(rd) = fs::read_dir(&d_root)
    {
        for ent in rd.flatten() {
            if ent.path().is_dir() && fs::read_dir(ent.path()).is_ok_and(|mut r| r.next().is_some())
            {
                return root.to_string_lossy().into_owned();
            }
        }
    }
    let c_root = root.join("components");
    if c_root.is_dir()
        && let Ok(rd) = fs::read_dir(&c_root)
    {
        for ent in rd.flatten() {
            let is_h = ent
                .path()
                .extension()
                .and_then(|s| s.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("html") || e.eq_ignore_ascii_case("htm"));
            if is_h {
                return root.to_string_lossy().into_owned();
            }
        }
    }
    String::new()
}

struct WsDesignDir {
    name: String,
    abs: PathBuf,
    has_md: bool,
    has_kit: bool,
    has_css: bool,
}

fn find_ws_design_dir(ws_root: &Path, prefer_sub: Option<&str>) -> Option<WsDesignDir> {
    if !ws_root.is_dir() {
        return None;
    }
    let d_root = ws_root.join("design");
    if !d_root.is_dir() {
        return None;
    }
    let Ok(rd) = fs::read_dir(&d_root) else {
        return None;
    };
    let mut found: Vec<(WsDesignDir, u64)> = Vec::new();
    for ent in rd.flatten() {
        let abs = ent.path();
        if !abs.is_dir() {
            continue;
        }
        let has_md = abs.join("DESIGN.md").exists();
        let has_kit = abs.join("kit.html").exists();
        let has_css = abs.join("variables.css").exists() || abs.join("tokens.css").exists();
        if !has_md && !has_kit && !has_css {
            continue;
        }
        let mut mtime = 0u64;
        for f in ["kit.html", "variables.css", "DESIGN.md"] {
            if let Ok(m) = fs::metadata(abs.join(f)).and_then(|st| st.modified()) {
                let ms = u64::try_from(m.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis()))
                    .unwrap_or(0);
                mtime = mtime.max(ms);
            }
        }
        found.push((
            WsDesignDir {
                name: ent.file_name().to_string_lossy().into_owned(),
                abs,
                has_md,
                has_kit,
                has_css,
            },
            mtime,
        ));
    }
    if found.is_empty() {
        return None;
    }
    if let Some(pref) = prefer_sub
        && let Some(pos) = found
            .iter()
            .position(|(d, _)| d.name.eq_ignore_ascii_case(pref))
    {
        return Some(found.swap_remove(pos).0);
    }
    found.sort_by(|a, b| b.0.has_kit.cmp(&a.0.has_kit).then_with(|| b.1.cmp(&a.1)));
    Some(found.into_iter().next()?.0)
}

/// Snapshot workspace `design/<sub_dir>/` and components into `custom_dir/<id>/`.
pub fn snapshot_design_bundle(
    custom_dir: &Path,
    id: &str,
    ws_root: &Path,
    prefer_sub: Option<&str>,
) -> bool {
    if !ID_VALID_RE.is_match(id) || !ws_root.is_dir() {
        return false;
    }
    let dest = custom_dir.join(id);
    if norm_dir(ws_root) == norm_dir(&dest) {
        return true;
    }
    let picked = find_ws_design_dir(ws_root, prefer_sub);
    let mut comp_files: Vec<(String, PathBuf)> = Vec::new();
    for rel in [
        PathBuf::from("components"),
        PathBuf::from("design").join("components"),
    ] {
        let c_abs = ws_root.join(rel);
        if let Ok(rd) = fs::read_dir(&c_abs) {
            for ent in rd.flatten() {
                let p = ent.path();
                let n = ent.file_name().to_string_lossy().into_owned();
                let is_h = p.extension().and_then(|s| s.to_str()).is_some_and(|e| {
                    e.eq_ignore_ascii_case("html") || e.eq_ignore_ascii_case("htm")
                });
                if p.is_file() && is_h {
                    comp_files.push((n, p));
                }
            }
        }
    }
    if picked.is_none() && comp_files.is_empty() {
        return false;
    }
    if fs::create_dir_all(&dest).is_err() {
        return false;
    }
    if let Some(sub) = picked {
        let dest_design = dest.join("design");
        let _ = fs::remove_dir_all(&dest_design);
        let dest_sub = dest_design.join(&sub.name);
        if fs::create_dir_all(&dest_sub).is_ok()
            && let Ok(rd) = fs::read_dir(&sub.abs)
        {
            for ent in rd.flatten() {
                let p = ent.path();
                let n = ent.file_name().to_string_lossy().into_owned();
                let ext_ok = Path::new(&n)
                    .extension()
                    .and_then(|s| s.to_str())
                    .is_some_and(|e| {
                        matches!(
                            e.to_ascii_lowercase().as_str(),
                            "md" | "css" | "json" | "html" | "htm" | "txt" | "svg"
                        )
                    });
                if p.is_file()
                    && ext_ok
                    && fs::metadata(&p).is_ok_and(|m| m.len() <= 2 * 1024 * 1024)
                {
                    let _ = fs::copy(&p, dest_sub.join(n));
                }
            }
        }
    }
    if !comp_files.is_empty() {
        let dest_comp = dest.join("components");
        let _ = fs::remove_dir_all(&dest_comp);
        if fs::create_dir_all(&dest_comp).is_ok() {
            for (name, src) in comp_files {
                if fs::metadata(&src).is_ok_and(|m| m.len() <= 512 * 1024) {
                    let _ = fs::copy(&src, dest_comp.join(name));
                }
            }
        }
    }
    true
}

fn read_custom_records(custom_dir: &Path, with_images: bool) -> Vec<Value> {
    let Ok(rd) = fs::read_dir(custom_dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for ent in rd.flatten() {
        let fname = ent.file_name().to_string_lossy().into_owned();
        if !fname.to_ascii_lowercase().ends_with(".json") {
            continue;
        }
        let Ok(raw_s) = fs::read_to_string(ent.path()) else {
            continue;
        };
        let clean_s = raw_s.strip_prefix('\u{feff}').unwrap_or(&raw_s);
        let Ok(raw) = serde_json::from_str::<Value>(clean_s) else {
            continue;
        };
        let Some(id) = raw
            .get("id")
            .and_then(Value::as_str)
            .filter(|s| ID_VALID_RE.is_match(s))
        else {
            continue;
        };
        let name = clean_text(raw.get("name"), 60);
        if name.is_empty() {
            continue;
        }
        let colors: Vec<String> = raw
            .get("colors")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .filter(|s| HEX_COLOR_RE.is_match(s))
                    .take(8)
                    .collect()
            })
            .unwrap_or_default();
        let fonts: Vec<String> = raw
            .get("fonts")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .map(|v| clean_text(Some(v), 40))
                    .filter(|s| !s.is_empty())
                    .take(4)
                    .collect()
            })
            .unwrap_or_default();
        let img = if with_images {
            data_url(&custom_dir.join(format!("{id}.png")))
        } else {
            String::new()
        };
        out.push(json!({
            "id": id,
            "group": "custom",
            "name": name,
            "style": clean_text(raw.get("style"), 40),
            "description": clean_text(raw.get("description"), 300),
            "guide": raw.get("guide").and_then(Value::as_str).unwrap_or("").chars().take(6000).collect::<String>(),
            "colors": colors,
            "fonts": fonts,
            "source": raw.get("source").and_then(Value::as_str).unwrap_or("").chars().take(300).collect::<String>(),
            "workspacePath": raw.get("workspacePath").and_then(Value::as_str).unwrap_or("").chars().take(500).collect::<String>(),
            "hasBundle": !bundle_path_of(custom_dir, id).is_empty(),
            "createdAt": raw.get("createdAt").and_then(Value::as_u64).unwrap_or(0),
            "image": img,
        }));
    }
    out.sort_by(|a, b| {
        b["createdAt"]
            .as_u64()
            .unwrap_or(0)
            .cmp(&a["createdAt"].as_u64().unwrap_or(0))
            .then_with(|| {
                a["name"]
                    .as_str()
                    .unwrap_or("")
                    .cmp(b["name"].as_str().unwrap_or(""))
            })
    });
    out
}

fn read_shipped_everything(
    builtin_dir: &Path,
    custom_dir: &Path,
    thumbs_dir: &Path,
    with_images: bool,
) -> (Vec<Value>, Vec<Value>, Vec<Value>) {
    let lib_file = builtin_dir.join("library.json");
    let lib_json: Value = fs::read_to_string(&lib_file)
        .ok()
        .and_then(|s| serde_json::from_str(s.strip_prefix('\u{feff}').unwrap_or(&s)).ok())
        .unwrap_or_else(|| json!({}));

    let thumb_names: BTreeSet<String> = fs::read_dir(thumbs_dir)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();

    let parse_group = |key: &str, group: &str| -> Vec<Value> {
        lib_json
            .get(key)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|e| {
                let id = e.get("id").and_then(Value::as_str).filter(|s| ID_VALID_RE.is_match(s))?;
                let name = clean_text(e.get("name"), 60);
                if name.is_empty() {
                    return None;
                }
                let str_list = |k: &str, n: usize, len: usize| -> Vec<String> {
                    e.get(k)
                        .and_then(Value::as_array)
                        .map(|a| {
                            a.iter()
                                .map(|x| clean_text(Some(x), len))
                                .filter(|s| !s.is_empty())
                                .take(n)
                                .collect()
                        })
                        .unwrap_or_default()
                };
                let doc = e
                    .get("doc")
                    .and_then(Value::as_str)
                    .filter(|s| SAFE_DOC_RE.is_match(s))
                    .unwrap_or("");
                let thumb = if thumb_names.contains(&format!("{id}.jpg")) {
                    format!("designs/thumbs/{id}.jpg")
                } else {
                    String::new()
                };
                Some(json!({
                    "id": id,
                    "group": group,
                    "name": name,
                    "family": clean_text(e.get("family"), 30),
                    "kind": clean_text(e.get("kind"), 50),
                    "scheme": clean_text(e.get("scheme"), 30),
                    "description": clean_text(e.get("description"), 300),
                    "use": clean_text(e.get("use"), 240),
                    "avoid": clean_text(e.get("avoid"), 240),
                    "tags": str_list("tags", 6, 24),
                    "colors": str_list("colors", 6, 40),
                    "fonts": str_list("fonts", 4, 40),
                    "mood": str_list("mood", 6, 24),
                    "density": clean_text(e.get("density"), 20),
                    "slides": e.get("slides").and_then(Value::as_u64).unwrap_or(0),
                    "image": e.get("image").and_then(Value::as_str).unwrap_or(""),
                    "thumb": thumb,
                    "source": e.get("source").and_then(Value::as_str).unwrap_or("").chars().take(300).collect::<String>(),
                    "license": clean_text(e.get("license"), 80),
                    "credit": clean_text(e.get("credit"), 80),
                    "brief": e.get("brief").and_then(Value::as_str).unwrap_or("").chars().take(4000).collect::<String>(),
                    "doc": doc,
                }))
            })
            .collect()
    };

    (
        parse_group("systems", "system"),
        parse_group("templates", "template"),
        read_custom_records(custom_dir, with_images),
    )
}

/// Public design library listing matching `designs.cjs` `list()`.
pub fn list_designs(builtin_dir: &Path, custom_dir: &Path, thumbs_dir: &Path) -> Value {
    let (sys, tpl, custom) = read_shipped_everything(builtin_dir, custom_dir, thumbs_dir, true);
    let strip_doc = |v: Value| -> Value {
        let mut o = v;
        if let Some(m) = o.as_object_mut() {
            m.remove("doc");
        }
        o
    };
    json!({
        "systems": sys.into_iter().map(strip_doc).collect::<Vec<_>>(),
        "templates": tpl.into_iter().map(strip_doc).collect::<Vec<_>>(),
        "custom": custom,
    })
}

/// Find a design by exact id/name or unique substring matching `designs.cjs` `find()`.
pub fn find_design(builtin_dir: &Path, custom_dir: &Path, thumbs_dir: &Path, name: &str) -> Value {
    let key = norm_key(name);
    if key.is_empty() {
        return json!({ "error": "Say which design: a name from design_list." });
    }
    let (sys, tpl, custom) = read_shipped_everything(builtin_dir, custom_dir, thumbs_dir, false);
    let pool: Vec<Value> = sys.into_iter().chain(tpl).chain(custom).collect();
    if let Some(hit) = pool.iter().find(|e| {
        norm_key(e["id"].as_str().unwrap_or("")) == key
            || norm_key(e["name"].as_str().unwrap_or("")) == key
    }) {
        return json!({ "entry": hit });
    }
    let parts: Vec<&Value> = pool
        .iter()
        .filter(|e| {
            norm_key(e["name"].as_str().unwrap_or("")).contains(&key)
                || norm_key(e["id"].as_str().unwrap_or("")).contains(&key)
        })
        .collect();
    if parts.len() == 1 {
        return json!({ "entry": parts[0] });
    }
    if parts.len() > 1 {
        let names: Vec<&str> = parts
            .iter()
            .take(6)
            .filter_map(|e| e["name"].as_str())
            .collect();
        let shown: String = name.trim().chars().take(60).collect();
        return json!({ "error": format!("More than one design matches \"{shown}\": {}. Use the full name.", names.join(", ")) });
    }
    let shown: String = name.trim().chars().take(60).collect();
    json!({ "error": format!("No design called \"{shown}\". design_list has the names.") })
}

/// Read design document or section matching `designs.cjs` `get()`.
pub fn get_design(
    builtin_dir: &Path,
    custom_dir: &Path,
    thumbs_dir: &Path,
    name: &str,
    section: Option<&str>,
) -> Value {
    let found = find_design(builtin_dir, custom_dir, thumbs_dir, name);
    let Some(e) = found.get("entry") else {
        return json!({ "ok": false, "error": found["error"].as_str().unwrap_or("Design not found.") });
    };
    let d_name = e["name"].as_str().unwrap_or("");
    let d_group = e["group"].as_str().unwrap_or("");
    if d_group == "custom" {
        return json!({
            "ok": true,
            "name": d_name,
            "group": d_group,
            "source": e["source"],
            "license": e["license"],
            "description": e["description"],
            "colors": e["colors"],
            "fonts": e["fonts"],
            "guide": e["guide"],
        });
    }
    let doc_rel = e["doc"].as_str().unwrap_or("");
    let md = if doc_rel.is_empty() {
        String::new()
    } else {
        fs::read_to_string(builtin_dir.join(doc_rel)).unwrap_or_default()
    };
    if md.is_empty() {
        return json!({ "ok": false, "error": format!("The document of {d_name} is missing from this install.") });
    }
    let parsed = docs_parse(&md);
    let sections: Vec<String> = docs_outline(&parsed.body)
        .into_iter()
        .filter(|h| h.level == 2)
        .map(|h| h.title)
        .collect();
    let want = section.map_or("", str::trim);
    if !want.is_empty() {
        let Some(t) = docs_section(&parsed.body, want) else {
            let short_w: String = want.chars().take(40).collect();
            return json!({
                "ok": false,
                "error": format!("No section \"{short_w}\" in {d_name}. Sections: {}.", sections.join(", "))
            });
        };
        let clipped = if t.len() > 40_000 {
            let mut s: String = t.chars().take(40_000).collect();
            s.push_str("\n[cut]");
            s
        } else {
            t
        };
        return json!({
            "ok": true,
            "name": d_name,
            "group": d_group,
            "source": e["source"],
            "license": e["license"],
            "section": want,
            "text": clipped,
        });
    }
    let tokens = docs_tokens_css(&parsed.front, 60, 99);
    if md.len() <= 24_000 {
        return json!({
            "ok": true,
            "name": d_name,
            "group": d_group,
            "source": e["source"],
            "license": e["license"],
            "tokens": tokens,
            "sections": sections,
            "text": parsed.body.trim(),
        });
    }
    let brief_text = {
        let b = e["brief"].as_str().unwrap_or("");
        if b.is_empty() {
            docs_brief(e["description"].as_str().unwrap_or(""), &md, 3800)
        } else {
            b.to_string()
        }
    };
    json!({
        "ok": true,
        "name": d_name,
        "group": d_group,
        "source": e["source"],
        "license": e["license"],
        "tokens": tokens,
        "sections": sections,
        "text": brief_text,
        "note": format!("This document is long ({} characters), so this is the short version. Read one section by name (design_get with section), or design_use to copy all of it into the workspace.", md.len()),
    })
}

/// Copy design assets into `<workspace>/design/<id>/` matching `designs.cjs` `use()`.
#[allow(clippy::too_many_lines)]
pub fn use_design(
    builtin_dir: &Path,
    custom_dir: &Path,
    thumbs_dir: &Path,
    name: &str,
    ws_root: Option<&Path>,
) -> Value {
    let found = find_design(builtin_dir, custom_dir, thumbs_dir, name);
    let Some(e) = found.get("entry") else {
        return json!({ "ok": false, "error": found["error"].as_str().unwrap_or("Design not found.") });
    };
    let Some(base) = ws_root.filter(|p| p.is_dir()) else {
        return json!({ "ok": false, "error": "There is no workspace folder to copy into. Read the design with design_get instead." });
    };
    let id = e["id"].as_str().unwrap_or("");
    let d_name = e["name"].as_str().unwrap_or("");
    let d_group = e["group"].as_str().unwrap_or("");
    let rel = format!("design/{id}");
    let dest = base.join("design").join(id);
    if let Err(err) = fs::create_dir_all(&dest) {
        return json!({ "ok": false, "error": format!("The design could not be copied: {err}") });
    }
    let mut files: Vec<String> = Vec::new();
    if d_group == "custom" {
        let b_root_str = bundle_path_of(custom_dir, id);
        let mut copied_md = false;
        if !b_root_str.is_empty() {
            let b_root = Path::new(&b_root_str);
            if let Some(b_sub) = find_ws_design_dir(b_root, None)
                && let Ok(rd) = fs::read_dir(&b_sub.abs)
            {
                let mut names: Vec<_> = rd.flatten().collect();
                names.sort_by_key(std::fs::DirEntry::file_name);
                for ent in names {
                    let p = ent.path();
                    if !p.is_file() {
                        continue;
                    }
                    let fname = ent.file_name().to_string_lossy().into_owned();
                    if fs::copy(&p, dest.join(&fname)).is_ok() {
                        files.push(format!("{rel}/{fname}"));
                        if fname == "DESIGN.md" {
                            copied_md = true;
                        }
                    }
                }
            }
            let b_comps = b_root.join("components");
            if b_comps.is_dir()
                && let Ok(rd) = fs::read_dir(&b_comps)
            {
                let target_comps = base.join("components");
                let _ = fs::create_dir_all(&target_comps);
                for ent in rd.flatten() {
                    let p = ent.path();
                    let fname = ent.file_name().to_string_lossy().into_owned();
                    let fl_is_html = p.extension().and_then(|s| s.to_str()).is_some_and(|ext| {
                        ext.eq_ignore_ascii_case("html") || ext.eq_ignore_ascii_case("htm")
                    });
                    if p.is_file() && fl_is_html && fs::copy(&p, target_comps.join(&fname)).is_ok()
                    {
                        files.push(format!("components/{fname}"));
                    }
                }
            }
        }
        if !copied_md {
            let guide_desc = e["description"].as_str().unwrap_or("");
            let colors: Vec<&str> = e["colors"]
                .as_array()
                .map(|a| a.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            let fonts: Vec<&str> = e["fonts"]
                .as_array()
                .map(|a| a.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            let guide = e["guide"].as_str().unwrap_or("");
            let mut md = format!("# {d_name}\n\n");
            if !guide_desc.is_empty() {
                let _ = write!(md, "{guide_desc}\n\n");
            }
            if !colors.is_empty() {
                let _ = writeln!(md, "Colors: {}", colors.join(", "));
            }
            if !fonts.is_empty() {
                let _ = writeln!(md, "Fonts: {}", fonts.join(", "));
            }
            let _ = writeln!(md, "\n{guide}");
            if fs::write(dest.join("DESIGN.md"), md).is_err() {
                return json!({ "ok": false, "error": "The design could not be copied: write error" });
            }
            files.push(format!("{rel}/DESIGN.md"));
        }
    } else {
        let doc_rel = e["doc"].as_str().unwrap_or("");
        if doc_rel.is_empty() {
            return json!({ "ok": false, "error": format!("The files of {d_name} are missing from this install.") });
        }
        let from = builtin_dir.join(Path::new(doc_rel).parent().unwrap_or_else(|| Path::new("")));
        let Ok(rd) = fs::read_dir(&from) else {
            return json!({ "ok": false, "error": format!("The files of {d_name} are missing from this install.") });
        };
        let mut names: Vec<_> = rd.flatten().collect();
        names.sort_by_key(std::fs::DirEntry::file_name);
        for ent in names {
            let p = ent.path();
            if !p.is_file() {
                continue;
            }
            let n = ent.file_name().to_string_lossy().into_owned();
            let to = if n == "design.md" {
                "DESIGN.md"
            } else {
                n.as_str()
            };
            if fs::copy(&p, dest.join(to)).is_ok() {
                files.push(format!("{rel}/{to}"));
            }
        }
    }
    files.sort_by(|x, y| {
        let xd = x.ends_with("/DESIGN.md");
        let yd = y.ends_with("/DESIGN.md");
        yd.cmp(&xd)
    });
    json!({
        "ok": true,
        "name": d_name,
        "group": d_group,
        "dir": rel,
        "files": files,
    })
}

/// Inspect `<workspace>/design/<sub_dir>/` for workspace auto-sync (`designs.cjs` `syncFromWorkspace`).
#[allow(clippy::too_many_lines)]
pub fn sync_inspect(custom_dir: &Path, ws_root: &Path) -> Value {
    let Some(sub) = find_ws_design_dir(ws_root, None) else {
        return json!({ "action": "skip", "reason": "no-design-system" });
    };
    if !sub.has_md && !sub.has_kit {
        return json!({ "action": "skip", "reason": "no-design-system" });
    }
    let md = if sub.has_md {
        fs::read_to_string(sub.abs.join("DESIGN.md")).unwrap_or_default()
    } else {
        String::new()
    };
    let kit = if sub.has_kit {
        fs::read_to_string(sub.abs.join("kit.html")).unwrap_or_default()
    } else {
        String::new()
    };
    let css = fs::read_to_string(sub.abs.join("variables.css")).unwrap_or_default();

    let raw_name = md
        .lines()
        .find_map(|l| l.strip_prefix("# "))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map_or_else(
            || {
                let clean = sub.name.replace(['-', '_'], " ");
                if clean.trim().is_empty() {
                    ws_root
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("Design")
                        .to_string()
                } else {
                    clean
                }
            },
            str::to_string,
        );
    let name = clean_text(Some(&json!(raw_name)), 60);
    let body_no_fm = strip_frontmatter(&md);
    let desc_raw = body_no_fm
        .lines()
        .map(str::trim)
        .find(|l| {
            !l.is_empty()
                && !l.starts_with('#')
                && !l.starts_with('-')
                && !l.starts_with('*')
                && !l.starts_with('>')
        })
        .or_else(|| {
            body_no_fm
                .lines()
                .map(|l| l.trim_start_matches('>').trim())
                .find(|l| !l.is_empty() && !l.starts_with('#'))
        })
        .map_or_else(|| format!("Custom design system: {name}"), str::to_string);
    let desc = clean_text(Some(&json!(desc_raw)), 280);
    let guide_src = if !md.trim().is_empty() {
        md.trim().to_string()
    } else if !css.is_empty() {
        css.chars().take(1200).collect()
    } else {
        format!("Design system {name}")
    };
    let guide: String = guide_src.chars().take(6000).collect();
    if guide.chars().count() < 20 {
        return json!({ "action": "skip", "reason": "incomplete" });
    }

    let existing_list = read_custom_records(custom_dir, false);
    let ws_norm = norm_dir(ws_root);
    let sub_norm = norm_key(&sub.name);
    let name_norm = norm_key(&name);
    let existing = existing_list.iter().find(|d| {
        let dw = d["workspacePath"].as_str().unwrap_or("");
        (!dw.is_empty() && norm_dir(Path::new(dw)) == ws_norm)
            || norm_key(d["name"].as_str().unwrap_or("")) == name_norm
            || norm_key(
                d["id"]
                    .as_str()
                    .unwrap_or("")
                    .rsplit_once('-')
                    .map_or(d["id"].as_str().unwrap_or(""), |(head, _)| head),
            ) == sub_norm
    });

    if let Some(ex) = existing {
        let ex_id = ex["id"].as_str().unwrap_or("");
        snapshot_design_bundle(custom_dir, ex_id, ws_root, Some(&sub.name));
        let png_path = custom_dir.join(format!("{ex_id}.png"));
        let png_mtime = fs::metadata(&png_path)
            .and_then(|m| m.modified())
            .map_or(0, |mt| {
                u64::try_from(mt.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis()))
                    .unwrap_or(0)
            });
        let kit_mtime = if sub.has_kit {
            fs::metadata(sub.abs.join("kit.html"))
                .and_then(|m| m.modified())
                .map_or(0, |mt| {
                    u64::try_from(mt.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis()))
                        .unwrap_or(0)
                })
        } else {
            0
        };
        let dw = ex["workspacePath"].as_str().unwrap_or("");
        let same_ws = !dw.is_empty() && norm_dir(Path::new(dw)) == ws_norm;
        if png_path.exists() && kit_mtime <= png_mtime && same_ws {
            return json!({ "action": "done", "result": { "ok": true, "id": ex_id, "synced": "bundle-only" } });
        }
        if kit.is_empty() || (png_path.exists() && kit_mtime <= png_mtime) {
            let _ = update_meta(
                custom_dir,
                ex_id,
                &json!({ "workspacePath": ws_root.to_string_lossy() }),
            );
            return json!({ "action": "done", "result": { "ok": true, "id": ex_id, "synced": "bundle+meta" } });
        }
    } else if !(sub.has_md && (sub.has_kit || sub.has_css)) {
        return json!({ "action": "skip", "reason": "incomplete" });
    }

    let hex_src = format!("{css}\n{md}");
    let mut colors: Vec<String> = Vec::new();
    for m in HEX_SCAN_RE.find_iter(&hex_src) {
        let h = m.as_str().to_ascii_lowercase();
        if !colors.contains(&h) {
            colors.push(h);
            if colors.len() >= 6 {
                break;
            }
        }
    }
    let mut fonts: Vec<String> = Vec::new();
    for caps in FONT_SCAN_RE.captures_iter(&css) {
        let f = clean_text(caps.get(1).map(|m| json!(m.as_str())).as_ref(), 40);
        if !f.is_empty() && !fonts.contains(&f) {
            fonts.push(f);
            if fonts.len() >= 3 {
                break;
            }
        }
    }
    let sample_html = if kit.len() >= 40 {
        kit.chars().take(200_000).collect()
    } else {
        let bg = colors.first().map_or("#0b0b0c", String::as_str);
        let fg = colors.get(1).map_or("#f4f4f6", String::as_str);
        format!(
            "<!doctype html><html><body style=\"margin:0;padding:56px;background:{bg};color:{fg};font:18px/1.5 system-ui,sans-serif\"><h1 style=\"font-size:64px;margin:0 0 12px\">{name}</h1><p style=\"max-width:680px;opacity:.78\">{desc}</p></body></html>"
        )
    };

    json!({
        "action": "save",
        "payload": {
            "name": name,
            "style": existing.and_then(|e| e["style"].as_str()).filter(|s| !s.is_empty()).unwrap_or("Custom"),
            "description": desc,
            "colors": colors,
            "fonts": fonts,
            "guide": guide,
            "html": sample_html,
            "workspacePath": ws_root.to_string_lossy(),
            "designSubDir": sub.name,
        }
    })
}

/// Write finalized PNG + JSON + bundle for a rendered custom design cleanly.
pub fn commit_saved_design(
    custom_dir: &Path,
    id: &str,
    rec: &Value,
    png_bytes: &[u8],
    design_sub_dir: Option<&str>,
) -> Value {
    let png_path = custom_dir.join(format!("{id}.png"));
    let json_path = custom_dir.join(format!("{id}.json"));
    if fs::create_dir_all(custom_dir).is_err()
        || write_atomic(&png_path, png_bytes).is_err()
        || write_json(&json_path, rec, true).is_err()
    {
        return json!({ "ok": false, "error": "The design could not be written." });
    }
    if let Some(ws) = rec
        .get("workspacePath")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        snapshot_design_bundle(custom_dir, id, Path::new(ws), design_sub_dir);
    }
    let mut out = rec.clone();
    if let Some(m) = out.as_object_mut() {
        m.insert(
            "hasBundle".to_string(),
            json!(!bundle_path_of(custom_dir, id).is_empty()),
        );
        m.insert("group".to_string(), json!("custom"));
        m.insert("image".to_string(), json!(data_url(&png_path)));
    }
    json!({ "ok": true, "design": out })
}

fn same_dir_str(a: &str, b: &str) -> bool {
    !a.is_empty() && !b.is_empty() && norm_dir(Path::new(a)) == norm_dir(Path::new(b))
}

fn mtime_ms(p: &Path) -> u64 {
    #[allow(clippy::cast_possible_truncation)]
    {
        fs::metadata(p)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_millis() as u64)
    }
}

#[must_use]
pub fn scan_project_design_dirs(proj_path: &Path) -> Vec<Value> {
    let d_root = proj_path.join("design");
    let Ok(rd) = fs::read_dir(d_root) else {
        return Vec::new();
    };
    let mut entries: Vec<(u64, Value)> = Vec::new();
    for ent in rd.flatten() {
        if !ent.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        let slug = ent.file_name().to_string_lossy().into_owned();
        let abs_dir = ent.path();
        let md_path = abs_dir.join("DESIGN.md");
        let kit_path = abs_dir.join("kit.html");
        let css_path = abs_dir.join("variables.css");
        let has_md = md_path.exists();
        let has_kit = kit_path.exists();
        let has_css = css_path.exists();
        if !has_md && !has_kit && !has_css {
            continue;
        }
        let mut mtime = mtime_ms(&abs_dir);
        let mut title = String::new();
        let mut desc = String::new();
        if let Ok(md) = fs::read_to_string(&md_path) {
            mtime = mtime.max(mtime_ms(&md_path));
            for line in md.lines() {
                let t = line.trim();
                if title.is_empty() && let Some(h) = t.strip_prefix("# ") {
                    title = h.trim().to_string();
                } else if desc.is_empty()
                    && !t.is_empty()
                    && !t.starts_with('#')
                    && !t.starts_with('-')
                    && !t.starts_with('*')
                {
                    desc = t.chars().take(200).collect();
                }
            }
        }
        if has_kit {
            mtime = mtime.max(mtime_ms(&kit_path));
        }
        let mut colors: Vec<String> = Vec::new();
        if let Ok(css) = fs::read_to_string(&css_path) {
            for m in HEX_SCAN_RE.find_iter(&css) {
                let hex = m.as_str().to_ascii_lowercase();
                if !colors.contains(&hex) {
                    colors.push(hex);
                    if colors.len() >= 5 {
                        break;
                    }
                }
            }
        }
        let fallback_title = slug.replace(['-', '_'], " ");
        entries.push((
            mtime,
            json!({
                "slug": slug,
                "designDir": format!("design/{slug}"),
                "title": if title.is_empty() { fallback_title } else { title },
                "description": desc,
                "colors": colors,
                "hasKit": has_kit,
                "hasMd": has_md,
                "mtime": mtime,
            }),
        ));
    }
    entries.sort_by_key(|e| std::cmp::Reverse(e.0));
    entries.into_iter().map(|(_, v)| v).collect()
}

#[must_use]
pub fn pick_open_path(root: &Path, prefer_dir: &str) -> String {
    let scan = crate::preview::scan_workspace_previews(Some(root));
    if !prefer_dir.is_empty() {
        let pfx = format!("{}/", prefer_dir.trim_end_matches('/')).to_ascii_lowercase();
        if let Some(hit) = scan.html_files.iter().find(|f| {
            let low = f.path.to_ascii_lowercase();
            low.starts_with(&pfx) && low.ends_with("kit.html")
        }) {
            return hit.path.clone();
        }
        if let Some(hit) = scan.design_files.iter().find(|f| {
            let low = f.path.to_ascii_lowercase();
            low.starts_with(&pfx) && low.ends_with("design.md")
        }) {
            return hit.path.clone();
        }
    }
    if let Some(hit) = scan
        .html_files
        .iter()
        .find(|f| f.path.to_ascii_lowercase().ends_with("kit.html"))
    {
        return hit.path.clone();
    }
    scan.html_files
        .first()
        .or_else(|| scan.pdf_files.first())
        .or_else(|| {
            scan.design_files
                .iter()
                .find(|f| f.path.to_ascii_lowercase().ends_with("design.md"))
        })
        .map_or_else(String::new, |f| f.path.clone())
}

#[must_use]
pub fn resolve_design_workspace(rec: &Value, proj_list: &[Value]) -> Value {
    let ws_in = rec.get("workspacePath").and_then(Value::as_str).unwrap_or("");
    if !ws_in.is_empty() && Path::new(ws_in).exists() {
        let proj = proj_list
            .iter()
            .find(|p| same_dir_str(p.get("path").and_then(Value::as_str).unwrap_or(""), ws_in))
            .cloned();
        let dirs = scan_project_design_dirs(Path::new(ws_in));
        let ddir = dirs
            .first()
            .and_then(|d| d.get("designDir").and_then(Value::as_str))
            .unwrap_or("");
        return json!({ "workspacePath": ws_in, "project": proj, "designDir": ddir });
    }
    let rec_name = rec.get("name").and_then(Value::as_str).unwrap_or("");
    let target_norm = norm_key(rec_name);
    let rec_id = rec.get("id").and_then(Value::as_str).unwrap_or("");
    let id_base = rec_id
        .rsplit_once('-')
        .filter(|(_, s)| s.len() == 6 && s.chars().all(|c| c.is_ascii_hexdigit()))
        .map_or(rec_id, |(head, _)| head);
    let id_norm = norm_key(id_base);
    for p in proj_list {
        if !p.get("exists").and_then(Value::as_bool).unwrap_or(false) {
            continue;
        }
        let pp = p.get("path").and_then(Value::as_str).unwrap_or("");
        let dirs = scan_project_design_dirs(Path::new(pp));
        if let Some(m) = dirs.iter().find(|d| {
            let sn = norm_key(d.get("slug").and_then(Value::as_str).unwrap_or(""));
            let tn = norm_key(d.get("title").and_then(Value::as_str).unwrap_or(""));
            sn == id_norm || tn == target_norm || sn == target_norm
        }) {
            return json!({
                "workspacePath": pp,
                "project": p,
                "designDir": m.get("designDir").and_then(Value::as_str).unwrap_or(""),
            });
        }
    }
    for p in proj_list {
        if p.get("exists").and_then(Value::as_bool).unwrap_or(false)
            && norm_key(p.get("name").and_then(Value::as_str).unwrap_or("")) == target_norm
        {
            let pp = p.get("path").and_then(Value::as_str).unwrap_or("");
            let dirs = scan_project_design_dirs(Path::new(pp));
            return json!({
                "workspacePath": pp,
                "project": p,
                "designDir": dirs.first().and_then(|d| d.get("designDir").and_then(Value::as_str)).unwrap_or(""),
            });
        }
    }
    Value::Null
}

fn custom_system_entry(
    d: &Value,
    proj_list: &[Value],
    custom_dir: &Path,
    active_root: &str,
    linked: &mut std::collections::BTreeSet<String>,
) -> Value {
    let mut obj = d.as_object().cloned().unwrap_or_default();
    let id = d.get("id").and_then(Value::as_str).unwrap_or("");
    let resolved = resolve_design_workspace(d, proj_list);
    let ws_dir = resolved
        .get("workspacePath")
        .and_then(Value::as_str)
        .unwrap_or("");
    if !ws_dir.is_empty() {
        if bundle_path_of(custom_dir, id).is_empty() {
            snapshot_design_bundle(custom_dir, id, Path::new(ws_dir), None);
        }
        linked.insert(norm_dir(Path::new(ws_dir)));
    }
    let app_bundle = bundle_path_of(custom_dir, id);
    let effective_root = if ws_dir.is_empty() { &app_bundle } else { ws_dir };
    let proj = resolved
        .get("project")
        .filter(|v| !v.is_null())
        .or_else(|| {
            if ws_dir.is_empty() {
                None
            } else {
                proj_list.iter().find(|p| {
                    same_dir_str(p.get("path").and_then(Value::as_str).unwrap_or(""), ws_dir)
                })
            }
        });
    let design_dir = resolved
        .get("designDir")
        .and_then(Value::as_str)
        .unwrap_or("");
    let open_path = if effective_root.is_empty() {
        String::new()
    } else {
        pick_open_path(Path::new(effective_root), design_dir)
    };
    let proj_id = proj
        .and_then(|p| p.get("id").and_then(Value::as_str))
        .unwrap_or("");
    let proj_name = proj
        .and_then(|p| p.get("name").and_then(Value::as_str))
        .filter(|s| !s.is_empty())
        .map_or_else(
            || {
                if !ws_dir.is_empty() {
                    Path::new(ws_dir)
                        .file_name()
                        .map_or_else(String::new, |s| s.to_string_lossy().into_owned())
                } else if !app_bundle.is_empty() {
                    "Saved in app".to_string()
                } else {
                    String::new()
                }
            },
            str::to_string,
        );
    obj.insert("workspacePath".into(), json!(ws_dir));
    obj.insert("hasBundle".into(), json!(!app_bundle.is_empty()));
    obj.insert("projectId".into(), json!(proj_id));
    obj.insert("projectName".into(), json!(proj_name));
    obj.insert("designDir".into(), json!(design_dir));
    obj.insert("openPath".into(), json!(open_path));
    obj.insert(
        "isActive".into(),
        json!(same_dir_str(active_root, effective_root)),
    );
    obj.insert("workspaceOnly".into(), json!(false));
    Value::Object(obj)
}

#[must_use]
pub fn build_systems_list(
    custom: &[Value],
    proj_list: &[Value],
    custom_dir: &Path,
    active_root: &str,
) -> Value {
    let mut linked = std::collections::BTreeSet::new();
    let mut items: Vec<Value> = custom
        .iter()
        .map(|d| custom_system_entry(d, proj_list, custom_dir, active_root, &mut linked))
        .collect();
    for p in proj_list {
        if !p.get("exists").and_then(Value::as_bool).unwrap_or(false) {
            continue;
        }
        let pp = p.get("path").and_then(Value::as_str).unwrap_or("");
        if linked.contains(&norm_dir(Path::new(pp))) {
            continue;
        }
        let dirs = scan_project_design_dirs(Path::new(pp));
        let Some(top) = dirs.first() else {
            continue;
        };
        let pname = p.get("name").and_then(Value::as_str).unwrap_or("");
        let pid = p.get("id").and_then(Value::as_str).unwrap_or("");
        let t_title = top.get("title").and_then(Value::as_str).unwrap_or("");
        let t_desc = top.get("description").and_then(Value::as_str).unwrap_or("");
        let t_ddir = top.get("designDir").and_then(Value::as_str).unwrap_or("");
        items.push(json!({
            "id": format!("ws-{pid}"),
            "group": "workspace",
            "name": if t_title.is_empty() { pname } else { t_title },
            "style": "Project",
            "description": if t_desc.is_empty() { format!("Design system in {pname}") } else { t_desc.to_string() },
            "colors": top.get("colors").cloned().unwrap_or_else(|| json!([])),
            "fonts": [],
            "guide": "",
            "image": "",
            "workspacePath": pp,
            "hasBundle": false,
            "projectId": pid,
            "projectName": pname,
            "designDir": t_ddir,
            "openPath": pick_open_path(Path::new(pp), t_ddir),
            "isActive": same_dir_str(active_root, pp),
            "workspaceOnly": true,
            "createdAt": top.get("mtime").and_then(Value::as_u64).unwrap_or(0),
        }));
    }
    items.sort_by_key(|it| {
        let act = u8::from(!it.get("isActive").and_then(Value::as_bool).unwrap_or(false));
        let ts = it
            .get("updatedAt")
            .or_else(|| it.get("createdAt"))
            .and_then(Value::as_u64)
            .unwrap_or(0);
        (act, std::cmp::Reverse(ts))
    });
    json!({ "ok": true, "systems": items })
}

fn clean_colors(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter_map(Value::as_str)
        .filter(|s| {
            s.starts_with('#')
                && matches!(s.len(), 4 | 5 | 7 | 9)
                && s[1..].bytes().all(|b| b.is_ascii_hexdigit())
        })
        .take(8)
        .map(str::to_string)
        .collect()
}

fn clean_fonts(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .map(|f| clean_text(Some(f), 40))
        .filter(|s| !s.is_empty())
        .take(4)
        .collect()
}

/// Wrap an HTML fragment in a minimal dark preview document when it lacks `<html>`.
#[must_use]
pub fn wrap_html(html: &str) -> String {
    let trimmed = html.trim();
    if trimmed.to_ascii_lowercase().contains("<html") {
        trimmed.to_string()
    } else {
        format!(
            "<!doctype html><html><head><meta charset=\"utf-8\"><style>html,body{{margin:0;height:100%;background:#0b0b0c;color:#f4f4f4;font:16px/1.4 system-ui,sans-serif}}*{{box-sizing:border-box}}</style></head><body>{trimmed}</body></html>"
        )
    }
}

/// Validate a `designs.save()` payload and prepare record metadata before PNG capture.
#[must_use]
pub fn prepare_save(
    builtin_dir: &Path,
    custom_dir: &Path,
    thumbs_dir: &Path,
    raw: &Value,
    rand_hex: &str,
    now_ms: u64,
) -> Value {
    let name = clean_text(raw.get("name"), 60);
    if name.is_empty() {
        return json!({ "ok": false, "error": "Give the design a name." });
    }
    let guide = raw
        .get("guide")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if guide.len() < 20 {
        return json!({ "ok": false, "error": "Write the style guide first: palette, type, radii, spacing and the signature effect." });
    }
    if guide.len() > 6000 {
        return json!({ "ok": false, "error": "The style guide is too long (at most 6000 characters)." });
    }
    let html = raw.get("html").and_then(Value::as_str).unwrap_or("");
    if html.len() < 40 {
        return json!({ "ok": false, "error": "Give the sample page (html): it is rendered into the design's preview." });
    }
    if html.len() > 200_000 {
        return json!({ "ok": false, "error": "The sample page is too large (at most 200000 characters)." });
    }
    let all = list_designs(builtin_dir, custom_dir, thumbs_dir);
    let existing = all["custom"]
        .as_array()
        .and_then(|arr| {
            arr.iter().find(|d| {
                d.get("name")
                    .and_then(Value::as_str)
                    .is_some_and(|n| n.eq_ignore_ascii_case(&name))
            })
        });
    let id = existing
        .and_then(|d| d.get("id").and_then(Value::as_str))
        .map_or_else(|| {
            let raw_slug = zenith_core::textutil::slug(&name);
            let s: String = raw_slug.chars().take(40).collect();
            let base = if s.is_empty() { "design" } else { s.as_str() };
            format!("{base}-{rand_hex}")
        }, str::to_string);
    let ws_in = raw
        .get("workspacePath")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(500).collect::<String>());
    let ws = ws_in.unwrap_or_else(|| {
        existing
            .and_then(|d| d.get("workspacePath").and_then(Value::as_str))
            .unwrap_or("")
            .to_string()
    });
    json!({
        "ok": true,
        "id": id,
        "replaced": existing.is_some(),
        "wrappedHtml": wrap_html(html),
        "rec": {
            "id": id,
            "name": name,
            "style": clean_text(raw.get("style"), 40),
            "description": clean_text(raw.get("description"), 300),
            "guide": guide,
            "colors": clean_colors(raw.get("colors")),
            "fonts": clean_fonts(raw.get("fonts")),
            "source": raw.get("source").and_then(Value::as_str).unwrap_or("").chars().take(300).collect::<String>(),
            "workspacePath": ws,
            "createdAt": now_ms,
        }
    })
}

/// Validate a `designs.update()` metadata patch.
#[must_use]
pub fn prepare_update(raw: &Value, now_ms: u64) -> Value {
    let mut patch = serde_json::Map::new();
    if let Some(n) = raw.get("name") {
        let s = clean_text(Some(n), 60);
        if s.is_empty() {
            return json!({ "ok": false, "error": "Give the design a name." });
        }
        patch.insert("name".into(), json!(s));
    }
    if let Some(g) = raw.get("guide") {
        let s = g.as_str().unwrap_or("").trim();
        if s.len() < 20 {
            return json!({ "ok": false, "error": "Style guide needs at least 20 characters." });
        }
        patch.insert("guide".into(), json!(s));
    }
    if raw.get("style").is_some() {
        patch.insert("style".into(), json!(clean_text(raw.get("style"), 40)));
    }
    if raw.get("description").is_some() {
        patch.insert(
            "description".into(),
            json!(clean_text(raw.get("description"), 300)),
        );
    }
    if raw.get("colors").is_some_and(Value::is_array) {
        patch.insert("colors".into(), json!(clean_colors(raw.get("colors"))));
    }
    if raw.get("fonts").is_some_and(Value::is_array) {
        patch.insert("fonts".into(), json!(clean_fonts(raw.get("fonts"))));
    }
    if let Some(ws) = raw.get("workspacePath").and_then(Value::as_str) {
        patch.insert(
            "workspacePath".into(),
            json!(ws.chars().take(500).collect::<String>()),
        );
    }
    patch.insert("updatedAt".into(), json!(now_ms));
    json!({ "ok": true, "patch": Value::Object(patch) })
}

/// Plan `designStudio:openSystem` cleanly (resolve custom entry, bundle path, or project allocation).
#[must_use]
pub fn plan_open_system(custom: &[Value], projects: &[Value], custom_dir: &Path, req: &Value) -> Value {
    let id = req.get("id").and_then(Value::as_str).unwrap_or("").trim();
    let d = if !id.is_empty() && !id.starts_with("ws-") {
        custom.iter().find(|x| x.get("id").and_then(Value::as_str) == Some(id))
    } else {
        None
    };
    let resolved = d.map(|rec| resolve_design_workspace(rec, projects));
    let requested_ws = req.get("workspacePath").and_then(Value::as_str).unwrap_or("");
    let detected_ws = resolved
        .as_ref()
        .and_then(|v| v.get("workspacePath"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let target_root = if !requested_ws.is_empty() && Path::new(requested_ws).exists() {
        requested_ws
    } else if !detected_ws.is_empty() && Path::new(detected_ws).exists() {
        detected_ws
    } else {
        ""
    };
    let res_dir = resolved
        .as_ref()
        .and_then(|v| v.get("designDir"))
        .and_then(Value::as_str)
        .unwrap_or("");
    if !target_root.is_empty() {
        return json!({
            "action": "workspace",
            "id": d.and_then(|x| x.get("id")).and_then(Value::as_str).unwrap_or(""),
            "name": d.and_then(|x| x.get("name")).and_then(Value::as_str).or_else(|| req.get("name").and_then(Value::as_str)).unwrap_or(""),
            "hasWorkspacePath": d.and_then(|x| x.get("workspacePath")).and_then(Value::as_str).is_some_and(|s| !s.is_empty()),
            "workspacePath": target_root,
            "designDir": res_dir,
        });
    }
    let Some(design) = d else {
        return json!({ "action": "error", "error": "Design system was not found." });
    };
    let did = design.get("id").and_then(Value::as_str).unwrap_or("");
    let dname = design.get("name").and_then(Value::as_str).unwrap_or("");
    let bundle = bundle_path_of(custom_dir, did);
    if !bundle.is_empty() {
        let open_path = pick_open_path(Path::new(&bundle), "");
        return json!({
            "action": "bundle",
            "id": did,
            "name": dname,
            "bundlePath": bundle,
            "openPath": open_path,
        });
    }
    json!({
        "action": "allocate",
        "id": did,
        "name": dname,
        "designDir": res_dir,
    })
}
