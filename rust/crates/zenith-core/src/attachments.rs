//! User attachment validation, deduplication, and inline text formatting matching `app/attachments.cjs`.

use crate::textutil::decode_text;
use crate::vision::{mime_for_name, sniff_bytes};
use serde_json::{Value, json};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

const MAX_FILE: usize = 25 * 1024 * 1024;
const MAX_PER_MESSAGE: usize = 8;
const MAX_INLINE_FILE: usize = 48 * 1024;
const MAX_INLINE_TOTAL: usize = 120 * 1024;

const BAD_EXTS: &[&str] = &[
    "exe", "dll", "bat", "cmd", "ps1", "msi", "lnk", "scr", "com", "vbs", "jar", "sys",
];

fn b64_decode(raw: &str) -> Option<Vec<u8>> {
    let clean: Vec<u8> = raw.bytes().filter(|byte| !byte.is_ascii_whitespace()).collect();
    if clean.len() % 4 != 0 {
        return None;
    }
    let val = |byte: u8| -> Option<u8> {
        match byte {
            b'A'..=b'Z' => Some(byte - b'A'),
            b'a'..=b'z' => Some(byte - b'a' + 26),
            b'0'..=b'9' => Some(byte - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let mut out = Vec::with_capacity(clean.len() * 3 / 4);
    for chunk in clean.chunks_exact(4) {
        let b0 = val(chunk[0])?;
        let b1 = val(chunk[1])?;
        out.push((b0 << 2) | (b1 >> 4));
        if chunk[2] != b'=' {
            let b2 = val(chunk[2])?;
            out.push((b1 << 4) | (b2 >> 2));
            if chunk[3] != b'=' {
                let b3 = val(chunk[3])?;
                out.push((b2 << 6) | b3);
            }
        }
    }
    Some(out)
}

#[must_use]
pub fn attach_dir(root: Option<&Path>, user_data: &Path) -> PathBuf {
    match root {
        Some(r) if !r.as_os_str().is_empty() => r.join(".zenith").join("attachments"),
        _ => user_data.join("attachments"),
    }
}

fn norm_cmp(p: &Path) -> String {
    let s = p.to_string_lossy().replace('\\', "/");
    if cfg!(windows) {
        s.to_ascii_lowercase()
    } else {
        s
    }
}

fn within(base: &Path, target: &Path) -> bool {
    let b = norm_cmp(base);
    let t = norm_cmp(target);
    let b_sep = if b.ends_with('/') { b.clone() } else { format!("{b}/") };
    t == b || t.starts_with(&b_sep)
}

fn safe_name(raw: &str, sniffed: &str, stamp: &str) -> String {
    let file_name = Path::new(raw)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    let cleaned: String = file_name
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
                || (c as u32) < 0x20
            {
                '_'
            } else {
                c
            }
        })
        .collect::<String>()
        .trim_start_matches('.')
        .trim()
        .chars()
        .take(120)
        .collect();
    let lower = cleaned.to_ascii_lowercase();
    let is_generic_img = matches!(lower.as_str(), "image.png" | "image.jpg" | "image.jpeg");
    if cleaned.is_empty() || is_generic_img {
        let ext = if is_generic_img {
            Path::new(&cleaned)
                .extension()
                .and_then(|e| e.to_str())
                .map_or_else(
                    || if sniffed == "image/jpeg" { ".jpg".to_string() } else { ".png".to_string() },
                    |e| format!(".{e}"),
                )
        } else if sniffed == "image/jpeg" {
            ".jpg".to_string()
        } else {
            ".png".to_string()
        };
        format!("pasted-{stamp}{ext}")
    } else {
        cleaned
    }
}

#[must_use]
pub fn add_attachment(
    root: Option<&Path>,
    user_data: &Path,
    raw_name: &str,
    data_b64: &str,
    stamp: &str,
) -> Value {
    let Some(buf) = b64_decode(data_b64) else {
        return json!({ "ok": false, "error": "Nothing to attach." });
    };
    if buf.is_empty() {
        return json!({ "ok": false, "error": "The file is empty." });
    }
    if buf.len() > MAX_FILE {
        return json!({
            "ok": false,
            "error": format!("Files over {} MB are not attached.", MAX_FILE / 1_048_576)
        });
    }
    let sniffed = sniff_bytes(&buf);
    let name0 = safe_name(raw_name, sniffed, stamp);
    let ext = Path::new(&name0)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if BAD_EXTS.iter().any(|b| *b == ext) {
        return json!({ "ok": false, "error": "This kind of file is not attached." });
    }
    let folder = attach_dir(root, user_data);
    if fs::create_dir_all(&folder).is_err() {
        return json!({ "ok": false, "error": "The folder for attachments could not be made." });
    }
    let ext_dot = if ext.is_empty() {
        String::new()
    } else {
        format!(".{ext}")
    };
    let raw_ext = Path::new(&name0)
        .extension()
        .and_then(|e| e.to_str())
        .map_or(0, |e| e.len() + 1);
    let stem = &name0[..name0.len().saturating_sub(raw_ext)];
    let mut name = name0.clone();
    for n in 2..=201 {
        let abs = folder.join(&name);
        match fs::read(&abs) {
            Ok(have) if have == buf => break,
            Ok(_) => {
                if n > 200 {
                    return json!({ "ok": false, "error": "Too many files with this name." });
                }
                name = format!("{stem}-{n}{ext_dot}");
            }
            Err(_) => break,
        }
    }
    let abs = folder.join(&name);
    if fs::write(&abs, &buf).is_err() {
        return json!({ "ok": false, "error": "The file could not be saved." });
    }
    json!({
        "ok": true,
        "path": abs.to_string_lossy().into_owned(),
        "name": name,
        "size": buf.len(),
        "image": !mime_for_name(&name).is_empty(),
    })
}

#[must_use]
pub fn resolve_attachments(root: Option<&Path>, user_data: &Path, list: &[Value]) -> Vec<Value> {
    let fallback_dir = attach_dir(None, user_data);
    let mut out = Vec::new();
    for a in list.iter().take(MAX_PER_MESSAGE) {
        let Some(p_str) = a.get("path").and_then(Value::as_str) else {
            continue;
        };
        let cand = Path::new(p_str);
        if !cand.is_absolute() {
            continue;
        }
        let abs = fs::canonicalize(cand).unwrap_or_else(|_| cand.to_path_buf());
        let ok_root = root.is_some_and(|r| {
            let rr = fs::canonicalize(r).unwrap_or_else(|_| r.to_path_buf());
            within(&rr, &abs)
        });
        let fb_norm = fs::canonicalize(&fallback_dir).unwrap_or_else(|_| fallback_dir.clone());
        if !ok_root && !within(&fb_norm, &abs) {
            continue;
        }
        let Ok(st) = fs::metadata(&abs) else {
            continue;
        };
        if !st.is_file() {
            continue;
        }
        let rel = if let Some(r) = root.filter(|_| ok_root) {
            let rr = fs::canonicalize(r).unwrap_or_else(|_| r.to_path_buf());
            abs.strip_prefix(&rr)
                .map_or_else(|_| abs.to_string_lossy().into_owned(), |s| {
                    s.to_string_lossy().replace('\\', "/")
                })
        } else {
            abs.to_string_lossy().into_owned()
        };
        let name = abs
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();
        out.push(json!({
            "abs": abs.to_string_lossy().into_owned(),
            "rel": rel,
            "name": name,
            "image": !mime_for_name(&abs.to_string_lossy()).is_empty(),
        }));
    }
    out
}

#[must_use]
pub fn format_note(files: &[Value]) -> String {
    if files.is_empty() {
        return String::new();
    }
    let mut pics = 0usize;
    let labels: Vec<String> = files
        .iter()
        .map(|f| {
            let rel = f.get("rel").and_then(Value::as_str).unwrap_or("");
            let img = f.get("image").and_then(Value::as_bool) == Some(true);
            if img {
                pics += 1;
                format!("{rel} (picture)")
            } else {
                rel.to_string()
            }
        })
        .collect();
    let tail = if pics > 0 {
        if files.len() > pics {
            "Look at a picture with view_image; read the other files with read."
        } else {
            "Look at a picture with view_image."
        }
    } else {
        "Read them with read."
    };
    format!("\n\n[Attached by the user: {}. {tail}]", labels.join(", "))
}

#[must_use]
pub fn inline_text(files: &[Value], max_per_file: Option<usize>, max_total: Option<usize>) -> String {
    let per_file = max_per_file.unwrap_or(MAX_INLINE_FILE).max(2000);
    let mut remaining = max_total.unwrap_or(MAX_INLINE_TOTAL).max(per_file);
    let mut blocks = Vec::new();
    for f in files {
        if f.get("image").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        let Some(abs) = f.get("abs").and_then(Value::as_str).filter(|s| !s.is_empty()) else {
            continue;
        };
        let rel = f.get("rel").and_then(Value::as_str).unwrap_or(abs);
        let Ok(st) = fs::metadata(abs) else {
            continue;
        };
        if !st.is_file() {
            continue;
        }
        if st.len() == 0 {
            blocks.push(format!("[Attached file: {rel} (empty file, 0 bytes)]"));
            continue;
        }
        #[allow(clippy::cast_possible_truncation)]
        let cap_bytes = (st.len() as usize).min(per_file * 2 + 4096);
        let mut buf = vec![0_u8; cap_bytes];
        let Ok(bytes_read) = File::open(abs).and_then(|mut fd| fd.read(&mut buf)) else {
            blocks.push(format!(
                "[Attached file: {rel} (could not be read; try read)]"
            ));
            continue;
        };
        buf.truncate(bytes_read);
        let Some(text) = decode_text(&buf) else {
            let kb = (st.len().saturating_add(512) / 1024).max(1);
            blocks.push(format!("[Attached file: {rel} (binary file, {kb} KB)]"));
            continue;
        };
        let budget = per_file.min(remaining);
        if budget == 0 {
            let kb = (st.len().saturating_add(512) / 1024).max(1);
            blocks.push(format!(
                "[Attached file: {rel} ({kb} KB; read with read)]"
            ));
            continue;
        }
        let char_len = text.chars().count();
        let truncated = char_len > budget || st.len() > u64::try_from(bytes_read).unwrap_or(u64::MAX);
        let body: String = text.chars().take(budget).collect();
        let used = body.chars().count();
        remaining = remaining.saturating_sub(used);
        let nl = if body.ends_with('\n') { "" } else { "\n" };
        let trunc_note = if truncated {
            format!("... [truncated at {used} chars; read the rest of {rel} with read]\n")
        } else {
            String::new()
        };
        blocks.push(format!(
            "[Attached file: {rel}]\n{body}{nl}{trunc_note}[End of {rel}]"
        ));
    }
    blocks.join("\n\n")
}
