//! Workspace preview scanner: the HTML, PDF, video and design-token files a design workspace holds.

use serde::Serialize;
use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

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
