//! Desktop main-process constants & path guards matching `app/main.cjs`.

use regex::Regex;
use serde_json::{Value, json};
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

static UPDATER_HOSTS_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:github\.com|api\.github\.com|(?:[a-z0-9-]+\.)*githubusercontent\.com)$")
        .expect("updater hosts re")
});
static URL_PARTS_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^([A-Za-z][A-Za-z0-9+.-]*)://([^/?#\s]+)").expect("url parts re")
});

pub const EXTENSIONS_README: &str = "# Your own manager presets and skills\n\nZenith reads the files in this folder next to its built-in ones and marks them as extensions.\nA file with the id of a built-in preset or skill replaces it. A change takes effect the next time an agent starts.\n\n## A skill: skills/<id>.md\n\n    ---\n    id: house-style\n    title: House style\n    use: One line that says when this skill helps.\n    ---\n    The rules and methods, as plain Markdown. Keep it under a page.\n\n## A manager preset: presets/<id>.md\n\n    ---\n    id: sound\n    title: Sound Manager\n    use: One or two sentences: when the lead should pick this manager, and what it delivers.\n    skills: house-style, clean-code\n    worker_skills: clean-code\n    level: medium\n    effort: medium\n    minutes: 5\n    delegate: true\n    ---\n    How this manager works, written as instructions to it: what it does first,\n    what it delivers and where, what it hands to workers.\n\n## Header fields of a preset\n\n- skills: the skills the manager works by (ids, comma separated).\n- worker_skills: what its workers get when the manager names none.\n- level (low, medium, high) and effort (low, medium, high, xhigh, max): the defaults for its model.\n- minutes: how long its work should take.\n- delegate: false for a manager that works alone.\n- after: the presets it waits for when the lead gives no order, for example \"idea, design\".\n- architect: true for a manager that publishes the structure others build into.\n- tests: true for a manager that only starts on finished results.\n- reopen: true for a manager that may send finished work back to its owner.\n- phase (concept, research, design, build, compose, review): the section of Settings > Managers it is listed under. Anything else is listed under build.\n";

#[must_use]
pub fn mime_for_ext(ext: &str) -> &'static str {
    let e = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    match e.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "pdf" => "application/pdf",
        "json" => "application/json",
        "txt" => "text/plain; charset=utf-8",
        "md" => "text/markdown; charset=utf-8",
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" | "jsx" => "text/javascript; charset=utf-8",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        _ => "application/octet-stream",
    }
}

fn strip_win_verbatim(p: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let s = p.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    p
}

fn norm_cmp_path(p: &Path) -> String {
    let raw = p.to_string_lossy().replace('\\', "/");
    let s = if cfg!(windows) {
        if let Some(rest) = raw.strip_prefix("//?/UNC/").or_else(|| raw.strip_prefix("//?/unc/")) {
            format!("//{rest}")
        } else if let Some(rest) = raw.strip_prefix("//?/") {
            rest.to_string()
        } else {
            raw
        }
    } else {
        raw
    };
    if cfg!(windows) {
        s.to_ascii_lowercase()
    } else {
        s
    }
}

fn inside(root: &Path, target: &Path) -> bool {
    let r = norm_cmp_path(root);
    let t = norm_cmp_path(target);
    let r_sep = if r.ends_with('/') { r.clone() } else { format!("{r}/") };
    t == r || t.starts_with(&r_sep)
}

#[must_use]
pub fn allowed_path(raw: &str, workspace: Option<&Path>, home: &Path) -> Option<PathBuf> {
    if raw.trim().is_empty() {
        return None;
    }
    let candidate = Path::new(raw);
    let abs = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        std::env::current_dir().ok()?.join(candidate)
    };
    let clean = strip_win_verbatim(std::fs::canonicalize(&abs).unwrap_or(abs));
    let home_clean = strip_win_verbatim(std::fs::canonicalize(home).unwrap_or_else(|_| home.to_path_buf()));
    let ws_clean = workspace.map(|w| strip_win_verbatim(std::fs::canonicalize(w).unwrap_or_else(|_| w.to_path_buf())));
    if ws_clean.as_deref().is_some_and(|w| inside(w, &clean)) || inside(&home_clean, &clean) {
        Some(clean)
    } else {
        None
    }
}

#[must_use]
pub fn safe_studio_path(root: &Path, raw: &str) -> Option<Value> {
    let clean = raw.trim().trim_start_matches(['/', '\\']);
    if clean.is_empty() {
        return None;
    }
    let abs = root.join(clean);
    let abs_norm = std::fs::canonicalize(&abs).unwrap_or_else(|_| normalize_dotdot(&abs));
    let root_norm = std::fs::canonicalize(root).unwrap_or_else(|_| normalize_dotdot(root));
    if !inside(&root_norm, &abs_norm) {
        return None;
    }
    Some(json!({
        "abs": abs.to_string_lossy().into_owned(),
        "rel": clean.replace('\\', "/"),
    }))
}

fn normalize_dotdot(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            std::path::Component::ParentDir => {
                out.pop();
            }
            std::path::Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

#[must_use]
pub fn note_bounds(geo: &Value, count: usize, area: Option<&Value>) -> Value {
    let gw = geo.get("width").and_then(Value::as_i64).unwrap_or(0);
    let gh = geo.get("height").and_then(Value::as_i64).unwrap_or(0);
    let w = if gw > 0 { gw } else { 760 };
    let h = if gh > 0 { gh } else { 720 };
    let gx = geo.get("x").and_then(Value::as_i64);
    let gy = geo.get("y").and_then(Value::as_i64);
    if let (Some(px), Some(py)) = (gx, gy) {
        let off = i64::try_from(count % 6).unwrap_or(0) * 28;
        let x = px + off;
        let y = py + off;
        if let Some(a) = area {
            let ax = a.get("x").and_then(Value::as_i64).unwrap_or(0);
            let ay = a.get("y").and_then(Value::as_i64).unwrap_or(0);
            let aw = a.get("width").and_then(Value::as_i64).unwrap_or(1920);
            let ah = a.get("height").and_then(Value::as_i64).unwrap_or(1080);
            if x < ax - w + 120 || x > ax + aw - 120 || y < ay || y > ay + ah - 60 {
                return json!({ "width": w, "height": h });
            }
        }
        return json!({ "width": w, "height": h, "x": x, "y": y });
    }
    json!({ "width": w, "height": h })
}

#[must_use]
pub fn check_update_url(raw: &str, allow_http: bool) -> Value {
    let Some(caps) = URL_PARTS_RE.captures(raw.trim()) else {
        return json!({ "ok": false, "error": "Not an address." });
    };
    let proto = caps.get(1).map_or("", |m| m.as_str()).to_ascii_lowercase();
    let authority = caps.get(2).map_or("", |m| m.as_str());
    let host_no_auth = authority.rsplit('@').next().unwrap_or("");
    let hostname = if let Some(rest) = host_no_auth.strip_prefix('[') {
        rest.split(']').next().map_or(host_no_auth, |h| h)
    } else {
        host_no_auth.split(':').next().unwrap_or("")
    };
    let ok_https = proto == "https" && UPDATER_HOSTS_RE.is_match(hostname);
    let ok_local = allow_http
        && proto == "http"
        && matches!(hostname, "127.0.0.1" | "localhost" | "::1");
    if ok_https || ok_local {
        json!({ "ok": true })
    } else {
        json!({ "ok": false, "error": "Not an address updates may come from." })
    }
}

#[must_use]
pub fn format_updater_http_err(kind: &str, status: u16) -> String {
    if kind == "download" {
        return format!("The download was refused ({status}).");
    }
    match status {
        403 | 429 => "GitHub is limiting requests right now.".to_string(),
        _ => format!("GitHub answered {status}."),
    }
}

#[must_use]
pub fn updater_confirm_spec(current: &str, version: &str, size: u64, notes: &str) -> Value {
    let mut detail = format!("Installed: {current}\nNew: {version}");
    if size > 0 {
        let mb = size * 10 / (1024 * 1024);
        let _ = write!(detail, "\nSize: {}.{} MB", mb / 10, mb % 10);
    }
    let clean_notes = notes.trim();
    if !clean_notes.is_empty() {
        let _ = write!(detail, "\n\n{clean_notes}");
    }
    json!({
        "title": "Install update",
        "message": format!("Install Zenith {version}?"),
        "detail": detail,
        "buttons": ["Cancel", "Install and restart"],
    })
}

fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(hi), Some(lo)) = ((bytes[i + 1] as char).to_digit(16), (bytes[i + 2] as char).to_digit(16))
            && let Ok(b) = u8::try_from(hi * 16 + lo)
        {
            out.push(b);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[must_use]
pub fn parse_zenith_url(url_str: &str, workspace: Option<&Path>, home: &Path) -> Value {
    let rest = url_str.trim().strip_prefix("zenith://").unwrap_or("");
    let (host_part, tail) = rest.split_once('/').unwrap_or((rest, ""));
    let host = host_part.split(['?', '#']).next().unwrap_or("");
    let path_only = tail.split(['?', '#']).next().unwrap_or("");
    if host == "component" {
        return json!({ "kind": "component", "id": percent_decode(path_only) });
    }
    if host == "preview" {
        let rel = percent_decode(path_only).trim_start_matches('/').to_string();
        let Some(ws) = workspace else {
            return json!({ "kind": "denied" });
        };
        let Some(loc) = safe_studio_path(ws, &rel) else {
            return json!({ "kind": "denied" });
        };
        let abs = loc["abs"].as_str().unwrap_or("");
        let clean_rel = loc["rel"].as_str().unwrap_or("");
        let ext = Path::new(abs).extension().and_then(|s| s.to_str()).unwrap_or("");
        let is_html = ext.eq_ignore_ascii_case("html") || ext.eq_ignore_ascii_case("htm");
        return json!({
            "kind": "preview",
            "abs": abs,
            "rel": clean_rel,
            "mime": mime_for_ext(ext),
            "isHtml": is_html,
            "injectTokens": is_html && clean_rel.to_ascii_lowercase().starts_with("components/"),
        });
    }
    let q_val = url_str
        .split_once('?')
        .and_then(|(_, q)| q.split('#').next())
        .into_iter()
        .flat_map(|q| q.split('&'))
        .find_map(|kv| kv.strip_prefix("p="))
        .map(percent_decode)
        .unwrap_or_default();
    let Some(abs) = allowed_path(&q_val, workspace, home) else {
        return json!({ "kind": "denied" });
    };
    let ext = abs.extension().and_then(|s| s.to_str()).unwrap_or("");
    json!({
        "kind": "local",
        "abs": abs.to_string_lossy().into_owned(),
        "mime": mime_for_ext(ext),
    })
}

const MD_MAX_BYTES: u64 = 4 * 1024 * 1024;

/// Read a markdown file for the standalone markdown viewer window (`main.cjs`).
#[must_use]
pub fn read_markdown_file(abs: &Path) -> Value {
    let meta = match std::fs::metadata(abs) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return json!({ "ok": false, "error": "This file is gone." });
        }
        Err(_) => return json!({ "ok": false, "error": "This file could not be read." }),
    };
    if !meta.is_file() {
        return json!({ "ok": false, "error": "This is not a file." });
    }
    if meta.len() > MD_MAX_BYTES {
        return json!({ "ok": false, "error": "This file is too large to draw." });
    }
    match std::fs::read_to_string(abs) {
        Ok(text) => json!({
            "ok": true,
            "path": abs.to_string_lossy().into_owned(),
            "name": abs.file_name().map_or_else(String::new, |s| s.to_string_lossy().into_owned()),
            "dir": abs.parent().map_or_else(String::new, |s| s.to_string_lossy().into_owned()),
            "text": text,
        }),
        Err(_) => json!({ "ok": false, "error": "This file could not be read." }),
    }
}

/// Compute cascaded bounds for a standalone markdown viewer window.
#[must_use]
pub fn md_window_bounds(area: &Value, open_count: usize) -> Value {
    let ax = area.get("x").and_then(Value::as_i64).unwrap_or(0);
    let ay = area.get("y").and_then(Value::as_i64).unwrap_or(0);
    let aw = area.get("width").and_then(Value::as_i64).unwrap_or(1200);
    let ah = area.get("height").and_then(Value::as_i64).unwrap_or(900);
    let width = 760_i64.min((aw - 80).max(380));
    let height = 780_i64.min((ah - 80).max(280));
    let n = i64::try_from(open_count % 6).unwrap_or(0);
    json!({
        "width": width,
        "height": height,
        "x": ax + (aw - width) / 2 + n * 28,
        "y": ay + (ah - height) / 2 + n * 28,
    })
}

/// Compute centered settings window bounds relative to parent window bounds.
#[must_use]
pub fn settings_window_bounds(parent: Option<&Value>, width: i64, height: i64) -> Value {
    if let Some(b) = parent.filter(|v| v.is_object()) {
        let bx = b.get("x").and_then(Value::as_i64).unwrap_or(0);
        let by = b.get("y").and_then(Value::as_i64).unwrap_or(0);
        let bw = b.get("width").and_then(Value::as_i64).unwrap_or(width);
        let bh = b.get("height").and_then(Value::as_i64).unwrap_or(height);
        json!({
            "width": width,
            "height": height,
            "x": bx + (bw - width) / 2,
            "y": by + (bh - height) / 2,
        })
    } else {
        json!({ "width": width, "height": height, "center": true })
    }
}

/// Sanitize a filename suggested to the save-as dialog (`main.cjs`).
#[must_use]
pub fn sanitize_save_filename(raw: &str) -> String {
    let mut out = String::new();
    let mut prev_us = false;
    for ch in raw.chars() {
        let bad = matches!(ch, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
            || (ch as u32) <= 0x1f;
        if bad {
            if !prev_us {
                out.push('_');
                prev_us = true;
            }
        } else {
            out.push(ch);
            prev_us = false;
        }
    }
    let trimmed = out.trim();
    if trimmed.is_empty() {
        "snippet.txt".to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

/// Classify how `fs:open` should open an allowed local file path.
#[must_use]
pub fn classify_open_target(path_str: &str) -> &'static str {
    let ext = Path::new(path_str)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    if ext.eq_ignore_ascii_case("html") || ext.eq_ignore_ascii_case("htm") {
        "browser"
    } else if ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown") {
        "markdown"
    } else {
        "external"
    }
}

/// Project plugin records merged with UI appearance error overlays (`main.cjs` `pluginState`).
#[must_use]
pub fn project_plugin_state(records: &[Value], ui_errors: &Value) -> Value {
    let err_map = ui_errors.as_object();
    let out: Vec<Value> = records
        .iter()
        .map(|rec| {
            let id = rec.get("id").and_then(Value::as_str).unwrap_or("");
            let ui_err = err_map.and_then(|m| m.get(id)).and_then(Value::as_str);
            let status = if ui_err.is_some() {
                Value::String("error".to_string())
            } else {
                rec.get("status").cloned().unwrap_or(Value::Null)
            };
            let error = ui_err.map_or_else(
                || rec.get("error").cloned().unwrap_or(Value::Null),
                |s| Value::String(s.to_string()),
            );
            json!({
                "id": rec.get("id").cloned().unwrap_or(Value::Null),
                "name": rec.get("name").cloned().unwrap_or(Value::Null),
                "version": rec.get("version").cloned().unwrap_or(Value::Null),
                "description": rec.get("description").cloned().unwrap_or(Value::Null),
                "repository": rec.get("repository").cloned().unwrap_or(Value::Null),
                "enabled": rec.get("enabled").cloned().unwrap_or(Value::Null),
                "status": status,
                "error": error,
                "capabilities": rec.get("capabilities").cloned().unwrap_or(Value::Null),
                "kind": rec.get("kind").cloned().unwrap_or(Value::Null),
                "notes": rec.get("notes").cloned().unwrap_or(Value::Null),
            })
        })
        .collect();
    Value::Array(out)
}

/// Read or write a workspace-relative Design Studio file safely.
#[must_use]
pub fn studio_file_op(op: &str, root: &Path, rel: &str, content: Option<&str>) -> Value {
    let Some(loc) = safe_studio_path(root, rel) else {
        return json!({ "ok": false, "error": "Invalid workspace file path." });
    };
    let abs = loc["abs"].as_str().unwrap_or("");
    let clean_rel = loc["rel"].as_str().unwrap_or("");
    match op {
        "read" => match std::fs::read_to_string(abs) {
            Ok(text) => json!({ "ok": true, "path": clean_rel, "content": text }),
            Err(_) => json!({ "ok": false, "error": format!("Could not read {clean_rel}") }),
        },
        "write" => {
            let Some(text) = content else {
                return json!({ "ok": false, "error": "Missing content." });
            };
            let abs_path = Path::new(abs);
            if let Some(parent) = abs_path.parent()
                && let Err(e) = std::fs::create_dir_all(parent)
            {
                return json!({ "ok": false, "error": e.to_string() });
            }
            if let Err(e) = std::fs::write(abs_path, text) {
                return json!({ "ok": false, "error": e.to_string() });
            }
            let lower = clean_rel.to_ascii_lowercase();
            let is_component =
                lower.starts_with("components/") || lower.starts_with("design/components/");
            json!({ "ok": true, "path": clean_rel, "isComponent": is_component })
        }
        _ => json!({ "ok": false, "error": "Unknown studio file op." }),
    }
}

/// Format tray automation count label (`main.cjs` `refreshTray`).
#[must_use]
pub fn tray_automation_label(count: usize) -> String {
    if count == 1 {
        "1 automation on".to_string()
    } else {
        format!("{count} automations on")
    }
}

/// Format an automation completion notification `{ title, body }`.
#[must_use]
pub fn automation_notification(task_name: &str, ok: bool, summary: &str) -> Value {
    let body = if ok {
        summary.to_string()
    } else {
        format!("The run did not finish: {summary}")
    };
    json!({
        "title": format!("Zenith \u{00b7} {task_name}"),
        "body": body,
    })
}

#[cfg(test)]
mod meta_extra_tests {
    use super::*;

    #[test]
    fn sanitize_and_classify_helpers() {
        assert_eq!(sanitize_save_filename("foo/bar:baz?.md"), "foo_bar_baz_.md");
        assert_eq!(sanitize_save_filename("   "), "snippet.txt");
        assert_eq!(classify_open_target("index.HTML"), "browser");
        assert_eq!(classify_open_target("README.md"), "markdown");
        assert_eq!(classify_open_target("photo.png"), "external");
    }

    #[test]
    fn window_bounds_and_plugin_projection() {
        let md = md_window_bounds(&json!({ "x": 0, "y": 0, "width": 1440, "height": 900 }), 1);
        assert_eq!(md["width"], json!(760));
        assert_eq!(md["height"], json!(780));
        let proj = project_plugin_state(
            &[json!({ "id": "p1", "name": "P1", "status": "enabled", "error": null })],
            &json!({ "p1": "Appearance: bad css" }),
        );
        assert_eq!(proj[0]["status"], json!("error"));
        assert_eq!(proj[0]["error"], json!("Appearance: bad css"));
    }
}
