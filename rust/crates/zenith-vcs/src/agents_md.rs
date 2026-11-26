//! Hierarchical `ZENITH.md` / `AGENTS.md` instruction loader matching `app/agents-md.cjs`.

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

// Precedence: ZENITH.md > AGENTS.override.md (Codex agents_md.rs, Apache-2.0) >
// AGENTS.md > CLAUDE.md fallback (OpenCode instruction-discovery.ts, MIT).
const NAMES: [&str; 4] = ["ZENITH.md", "AGENTS.override.md", "AGENTS.md", "CLAUDE.md"];
pub const GLOBAL_CHARS: usize = 6000;
pub const PROJECT_CHARS: usize = 12000;
pub const NESTED_CHARS: usize = 4000;
const NESTED_PER_CALL: usize = 3;
const SKIP: [&str; 6] = [
    ".git",
    "node_modules",
    ".hg",
    ".svn",
    "__pycache__",
    "target",
];

fn cut(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        text.to_string()
    } else {
        let head: String = text.chars().take(max_chars).collect();
        format!("{head}\n[… cut at {max_chars} characters]")
    }
}

/// Read the first non-empty `ZENITH.md` or `AGENTS.md` inside `dir`.
pub fn note_of(dir: &Path) -> Option<(String, String)> {
    for name in NAMES {
        let Ok(raw) = fs::read_to_string(dir.join(name)) else {
            continue;
        };
        let clean = raw.trim_start_matches('\u{FEFF}').trim();
        if !clean.is_empty() {
            return Some((name.to_string(), clean.to_string()));
        }
    }
    None
}

/// Global user notes plus workspace root notes with dedicated character budgets.
pub fn project_notes(global_dir: &Path, root: Option<&Path>) -> String {
    let mut parts = Vec::new();
    if let Some((name, text)) = note_of(global_dir) {
        parts.push(format!(
            "Global notes ({name} of the user, for every project):\n{}",
            cut(&text, GLOBAL_CHARS)
        ));
    }
    if let Some(ws) = root
        && let Some((name, text)) = note_of(ws)
    {
        parts.push(format!(
            "Project notes ({name} in the workspace):\n{}",
            cut(&text, PROJECT_CHARS)
        ));
    }
    parts.join("\n\n")
}

/// Collect subfolder chain from strictly below `root` down to parent directory of `file`.
pub fn folders_below(root: &Path, file: &Path) -> Vec<PathBuf> {
    let root_abs = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let file_parent = file.parent().unwrap_or(file);
    let parent_abs = fs::canonicalize(file_parent).unwrap_or_else(|_| file_parent.to_path_buf());
    let Ok(rel) = parent_abs.strip_prefix(&root_abs) else {
        return Vec::new();
    };
    let mut dirs = Vec::new();
    let mut cur = root_abs;
    for comp in rel.components() {
        let name = comp.as_os_str().to_string_lossy();
        if SKIP.contains(&name.as_ref()) {
            return Vec::new();
        }
        cur = cur.join(comp);
        dirs.push(cur.clone());
    }
    dirs
}

/// Collect unseen nested notes triggered on first file access inside subdirectories.
pub fn nested_notes(root: &Path, file: &Path, seen: &mut BTreeSet<String>) -> String {
    let root_abs = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let mut out = Vec::new();
    for dir in folders_below(&root_abs, file) {
        let key = dir.to_string_lossy().to_ascii_lowercase();
        if seen.contains(&key) {
            continue;
        }
        let Some((name, text)) = note_of(&dir) else {
            continue;
        };
        seen.insert(key);
        let rel = dir.strip_prefix(&root_abs).map_or_else(
            |_| String::new(),
            |r| r.to_string_lossy().replace('\\', "/"),
        );
        out.push(format!(
            "Notes for {rel}/ ({name}):\n{}",
            cut(&text, NESTED_CHARS)
        ));
        if out.len() >= NESTED_PER_CALL {
            break;
        }
    }
    if out.is_empty() {
        String::new()
    } else {
        format!("\n\n[{}]", out.join("\n\n"))
    }
}
