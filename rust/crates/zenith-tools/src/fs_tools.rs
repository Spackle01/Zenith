//! Native workspace file tools (`read`, `write`, `edit`, `apply_patch`, `list`, `glob`, `grep`)
//! with read-before-edit guards, staleness checking, nested AGENTS.md notes, and atomic patch rollback.

use globset::{Glob, GlobSet, GlobSetBuilder};
use regex::RegexBuilder;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;
use std::time::SystemTime;
use zenith_codex::patch::{PatchOp, apply_hunks, parse_patch};
use zenith_core::textutil::decode_text;
use zenith_vcs::agents_md::nested_notes;
use zenith_vcs::changes::{count_ops, diff_ops, lines_of};

const MAX_READ_BYTES: u64 = 10 * 1024 * 1024;
const MAX_GREP_BYTES: u64 = 2 * 1024 * 1024;
const MAX_LINE_CHARS: usize = 2000;
const MAX_LIST: usize = 500;
const MAX_GLOB: usize = 100;
const MAX_GREP: usize = 250;
const MAX_LIMIT: usize = 10_000;

static SKIP_DIRS: LazyLock<BTreeSet<&'static str>> = LazyLock::new(|| {
    [
        ".git",
        "node_modules",
        ".hg",
        ".svn",
        "__pycache__",
        ".DS_Store",
        ".next",
        ".nuxt",
        ".turbo",
        ".venv",
        "venv",
        "coverage",
        ".cache",
        "target",
        "out",
    ]
    .into_iter()
    .collect()
});

static SEARCH_SKIP: LazyLock<BTreeSet<&'static str>> =
    LazyLock::new(|| [".git", "node_modules", "dist"].into_iter().collect());

#[derive(Debug, Clone)]
struct ReadStamp {
    mtime: Option<SystemTime>,
    size: u64,
}

/// Stateful per-session workspace file tool engine.
#[derive(Debug, Default)]
pub struct FsToolEngine {
    read_stamps: BTreeMap<String, BTreeMap<String, ReadStamp>>,
    notes_seen: BTreeMap<String, BTreeSet<String>>,
    notes_root: String,
}

fn strip_verbatim(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{rest}"))
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        p.to_path_buf()
    }
}

fn canonicalize_deepest(p: &Path) -> PathBuf {
    let clean = lexical_clean(p);
    if let Ok(c) = fs::canonicalize(&clean) {
        return strip_verbatim(&c);
    }
    let mut suffix = Vec::new();
    let mut cur = clean.as_path();
    while let Some(name) = cur.file_name() {
        suffix.push(name.to_os_string());
        let Some(parent) = cur.parent() else { break };
        if parent.as_os_str().is_empty() {
            break;
        }
        if let Ok(c) = fs::canonicalize(parent) {
            let mut out = strip_verbatim(&c);
            for part in suffix.into_iter().rev() {
                out.push(part);
            }
            return out;
        }
        cur = parent;
    }
    clean
}

fn norm_key(p: &Path) -> String {
    let abs = canonicalize_deepest(p);
    let s = abs.to_string_lossy().into_owned();
    if cfg!(windows) {
        s.to_ascii_lowercase()
    } else {
        s
    }
}

fn lexical_clean(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                if !matches!(
                    out.components().next_back(),
                    Some(Component::RootDir | Component::Prefix(_))
                ) {
                    out.pop();
                }
            }
            other => out.push(other),
        }
    }
    out
}

fn to_slash(p: &Path) -> String {
    p.to_string_lossy().replace('\\', "/")
}

fn is_inside(root: &Path, cand: &Path) -> bool {
    let r = norm_key(&lexical_clean(root));
    let a = norm_key(&lexical_clean(cand));
    a == r
        || a.starts_with(&if r.ends_with('/') || r.ends_with('\\') {
            r
        } else {
            format!("{r}{}", std::path::MAIN_SEPARATOR)
        })
}

fn resolve_home(raw: &str, home_dir: Option<&Path>) -> PathBuf {
    if (raw == "~" || raw.starts_with("~/") || raw.starts_with("~\\"))
        && let Some(home) = home_dir
    {
        let tail = raw.trim_start_matches('~').trim_start_matches(['/', '\\']);
        return if tail.is_empty() {
            home.to_path_buf()
        } else {
            home.join(tail)
        };
    }
    PathBuf::from(raw)
}

/// Resolved path check outcome.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResolvedTarget {
    pub abs: PathBuf,
    pub rel: String,
    pub outside: bool,
}

enum Planned {
    Add {
        abs: PathBuf,
        rel: String,
        content: String,
    },
    Delete {
        abs: PathBuf,
        rel: String,
        lines: usize,
    },
    Update {
        abs: PathBuf,
        rel: String,
        move_to: Option<(PathBuf, String)>,
        before: String,
        after: String,
    },
}

fn walk_list_dir(
    dir: &Path,
    level: usize,
    max_depth: usize,
    out: &mut Vec<String>,
    truncated: &mut bool,
) {
    if *truncated || level > max_depth {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<(bool, String, PathBuf)> = rd
        .flatten()
        .filter_map(|e| {
            let ft = e.file_type().ok()?;
            let name = e.file_name().to_string_lossy().into_owned();
            if SKIP_DIRS.contains(name.as_str()) {
                return None;
            }
            Some((ft.is_dir(), name, e.path()))
        })
        .collect();
    entries.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| a.1.to_ascii_lowercase().cmp(&b.1.to_ascii_lowercase()))
    });
    for (is_dir, name, p) in entries {
        if out.len() >= MAX_LIST {
            *truncated = true;
            return;
        }
        let indent = "  ".repeat(level - 1);
        out.push(if is_dir {
            format!("{indent}{name}/")
        } else {
            format!("{indent}{name}")
        });
        if is_dir {
            walk_list_dir(&p, level + 1, max_depth, out, truncated);
        }
    }
}

impl FsToolEngine {
    pub fn forget(&mut self, agent_id: &str) {
        self.read_stamps.remove(agent_id);
        self.notes_seen.remove(agent_id);
    }

    fn remember(&mut self, agent_id: &str, abs: &Path) {
        if let Ok(st) = fs::metadata(abs) {
            self.read_stamps
                .entry(agent_id.to_string())
                .or_default()
                .insert(
                    norm_key(abs),
                    ReadStamp {
                        mtime: st.modified().ok(),
                        size: st.len(),
                    },
                );
        }
    }

    fn folder_notes(&mut self, root: &Path, agent_id: &str, abs: &Path) -> String {
        let r_str = norm_key(root);
        if self.notes_root != r_str {
            self.notes_seen.clear();
            self.notes_root = r_str;
        }
        let seen = self.notes_seen.entry(agent_id.to_string()).or_default();
        nested_notes(root, abs, seen)
    }

    pub fn locate(
        &self,
        root: Option<&Path>,
        extra_read_roots: &[PathBuf],
        home_dir: Option<&Path>,
        raw_path: &str,
        allow_extra: bool,
    ) -> Result<ResolvedTarget, String> {
        let trimmed = raw_path.trim();
        let candidate_raw = resolve_home(if trimmed.is_empty() { "." } else { trimmed }, home_dir);
        let Some(ws) = root else {
            if trimmed.is_empty() || !candidate_raw.is_absolute() {
                return Err(
                    "No workspace folder is open. Ask the user to choose one with New Folder."
                        .to_string(),
                );
            }
            let abs = lexical_clean(&candidate_raw);
            let outside = !(allow_extra && extra_read_roots.iter().any(|r| is_inside(r, &abs)));
            return Ok(ResolvedTarget {
                rel: to_slash(&abs),
                abs,
                outside,
            });
        };
        let root_abs = lexical_clean(ws);
        let joined = if candidate_raw.is_absolute() {
            candidate_raw
        } else {
            root_abs.join(candidate_raw)
        };
        let abs = lexical_clean(&joined);
        let rel = if is_inside(&root_abs, &abs) {
            let r = abs.strip_prefix(&root_abs).unwrap_or(Path::new(""));
            let s = to_slash(r);
            if s.is_empty() { ".".to_string() } else { s }
        } else if allow_extra && extra_read_roots.iter().any(|r| is_inside(r, &abs)) {
            to_slash(&abs)
        } else {
            return Ok(ResolvedTarget {
                rel: to_slash(&abs),
                abs,
                outside: true,
            });
        };
        Ok(ResolvedTarget {
            abs,
            rel,
            outside: false,
        })
    }

    /// Read text file lines with 1-based line numbers (`offset`/`limit`).
    pub fn read(
        &mut self,
        agent_id: &str,
        root: Option<&Path>,
        abs: &Path,
        rel: &str,
        offset: Option<usize>,
        limit: Option<usize>,
    ) -> Result<String, String> {
        let st = fs::metadata(abs).map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                let mut msg = format!("No such file: {rel}");
                if let Some(parent) = abs.parent()
                    && let Ok(entries) = fs::read_dir(parent)
                {
                    let mut siblings: Vec<String> = entries
                        .flatten()
                        .filter_map(|ent| {
                            let name = ent.file_name().to_string_lossy().into_owned();
                            if name.starts_with('.') {
                                return None;
                            }
                            let is_dir = ent.file_type().is_ok_and(|t| t.is_dir());
                            Some(if is_dir { format!("{name}/") } else { name })
                        })
                        .collect();
                    siblings.sort();
                    siblings.truncate(10);
                    if !siblings.is_empty() {
                        let parent_rel = Path::new(rel)
                            .parent()
                            .map(to_slash)
                            .filter(|s| !s.is_empty() && s != ".")
                            .unwrap_or_else(|| ".".to_string());
                        let _ = write!(msg, "\nIn {parent_rel}/: {}", siblings.join(", "));
                    }
                }
                msg
            } else {
                e.to_string()
            }
        })?;
        if st.is_dir() {
            return Err("This is a folder; use list.".to_string());
        }
        if !st.is_file() {
            return Err(format!("Not a file: {rel}"));
        }
        if st.len() > MAX_READ_BYTES {
            return Err("File is too large (over 10 MB).".to_string());
        }
        let buf = fs::read(abs).map_err(|e| e.to_string())?;
        let Some(decoded) = decode_text(&buf) else {
            let low = rel.to_ascii_lowercase();
            return Err(
                if [
                    ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".avif", ".ico",
                ]
                .iter()
                .any(|ext| low.ends_with(ext))
                {
                    "This is a picture, not text: look at it with view_image.".to_string()
                } else {
                    "This looks like a binary file, not text.".to_string()
                },
            );
        };
        self.remember(agent_id, abs);
        let lines = lines_of(&decoded);
        let total = lines.len();
        if total == 0 {
            return Ok("(empty file)".to_string());
        }
        let off = offset.unwrap_or(1).max(1);
        let lim = limit.unwrap_or(2000).clamp(1, MAX_LIMIT);
        if off > total {
            return Ok(format!(
                "[offset {off} is past the end; the file has {total} lines]"
            ));
        }
        let end = total.min(off + lim - 1);
        let mut out = Vec::with_capacity(end - off + 2);
        for line_no in off..=end {
            let line = &lines[line_no - 1];
            let shown = if line.chars().count() > MAX_LINE_CHARS {
                format!("{}…", line.chars().take(MAX_LINE_CHARS).collect::<String>())
            } else {
                line.clone()
            };
            out.push(format!("{line_no:>6}\t{shown}"));
        }
        if end < total {
            out.push(format!(
                "[lines {off}-{end} of {total}; read more with offset]"
            ));
        }
        let notes = root
            .map(|r| self.folder_notes(r, agent_id, abs))
            .unwrap_or_default();
        Ok(format!("{}{notes}", out.join("\n")))
    }

    fn verify_read_fresh(
        &self,
        agent_id: &str,
        abs: &Path,
        st: &fs::Metadata,
    ) -> Result<(), String> {
        let Some(prev) = self
            .read_stamps
            .get(agent_id)
            .and_then(|m| m.get(&norm_key(abs)))
        else {
            return Err("Read the file before overwriting it.".to_string());
        };
        if prev.mtime == st.modified().ok() && prev.size == st.len() {
            Ok(())
        } else {
            Err("The file changed since you read it; read it again.".to_string())
        }
    }

    /// Write or append file contents cleanly.
    pub fn write(
        &mut self,
        agent_id: &str,
        root: Option<&Path>,
        abs: &Path,
        rel: &str,
        content: &str,
        append: bool,
    ) -> Result<String, String> {
        let existing = fs::metadata(abs).ok();
        if let Some(st) = &existing {
            if st.is_dir() {
                return Err("This is a folder; use list.".to_string());
            }
            self.verify_read_fresh(agent_id, abs, st)?;
        }
        if let Some(parent) = abs.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let notes = root
            .map(|r| self.folder_notes(r, agent_id, abs))
            .unwrap_or_default();
        if append && existing.is_some() {
            use std::io::Write;
            let mut f = fs::OpenOptions::new()
                .append(true)
                .open(abs)
                .map_err(|e| e.to_string())?;
            f.write_all(content.as_bytes()).map_err(|e| e.to_string())?;
            self.remember(agent_id, abs);
            let total = fs::read_to_string(abs).map_or(0, |s| lines_of(&s).len());
            return Ok(format!(
                "Appended {} lines to {rel} (now {total} lines){notes}",
                lines_of(content).len()
            ));
        }
        fs::write(abs, content.as_bytes()).map_err(|e| e.to_string())?;
        self.remember(agent_id, abs);
        let verb = if existing.is_some() {
            "Overwrote"
        } else {
            "Created"
        };
        Ok(format!(
            "{verb} {rel} ({} lines){notes}",
            lines_of(content).len()
        ))
    }

    /// Exact search-and-replace edit respecting read-before-edit and CRLF preservation.
    #[allow(clippy::too_many_arguments, clippy::too_many_lines)]
    pub fn edit(
        &mut self,
        agent_id: &str,
        root: Option<&Path>,
        abs: &Path,
        rel: &str,
        old_string: &str,
        new_string: &str,
        replace_all: bool,
    ) -> Result<String, String> {
        if old_string.is_empty() {
            return Err("old_string must not be empty.".to_string());
        }
        if old_string == new_string {
            return Err("old_string and new_string are the same.".to_string());
        }
        let st = fs::metadata(abs).map_err(|_| format!("No such file: {rel}"))?;
        if st.is_dir() {
            return Err("This is a folder; use list.".to_string());
        }
        self.verify_read_fresh(agent_id, abs, &st)?;
        let text = fs::read_to_string(abs).map_err(|e| e.to_string())?;
        let crlf = text.contains("\r\n");
        let old_s = if crlf {
            old_string.replace("\r\n", "\n").replace('\n', "\r\n")
        } else {
            old_string.to_string()
        };
        let new_s = if crlf {
            new_string.replace("\r\n", "\n").replace('\n', "\r\n")
        } else {
            new_string.to_string()
        };

        let count = text.matches(&old_s).count();
        if count == 0 {
            let mut msg = format!("old_string was not found in {rel}.");
            if let Some((line_no, line_txt)) = find_nearest_line(&text, &old_s) {
                let _ = write!(msg, "\nPossible match near:\n{line_no}: {line_txt}");
            }
            return Err(msg);
        }
        if count > 1 && !replace_all {
            let mut match_lines = Vec::new();
            let mut pos = 0usize;
            while let Some(found) = text[pos..].find(&old_s) {
                let abs_pos = pos + found;
                let line_no = text[..abs_pos].lines().count().max(1);
                match_lines.push(line_no.to_string());
                if match_lines.len() >= 10 {
                    break;
                }
                pos = abs_pos + old_s.len();
            }
            return Err(format!(
                "old_string appears {count} times in {rel} (lines {}); add surrounding context to make it unique, or set replace_all.",
                match_lines.join(", ")
            ));
        }

        let updated = if replace_all {
            text.replace(&old_s, &new_s)
        } else {
            text.replacen(&old_s, &new_s, 1)
        };
        fs::write(abs, updated.as_bytes()).map_err(|e| e.to_string())?;
        self.remember(agent_id, abs);
        let notes = root
            .map(|r| self.folder_notes(r, agent_id, abs))
            .unwrap_or_default();
        Ok(format!(
            "Edited {rel} ({} replacement(s)){notes}",
            if replace_all { count } else { 1 }
        ))
    }

    /// Atomic multi-file `apply_patch` execution backed by `zenith-codex::patch`.
    pub fn apply_patch(
        &mut self,
        agent_id: &str,
        root: &Path,
        patch_text: &str,
    ) -> Result<String, String> {
        self.apply_patch_with_options(agent_id, Some(root), None, patch_text, false)
    }

    /// Atomic multi-file `apply_patch` with optional outside-workspace approval and home `~` expansion.
    #[allow(clippy::too_many_lines)]
    pub fn apply_patch_with_options(
        &mut self,
        agent_id: &str,
        root: Option<&Path>,
        home_dir: Option<&Path>,
        patch_text: &str,
        allow_outside: bool,
    ) -> Result<String, String> {
        let ops = parse_patch(patch_text).map_err(|e| format!("{e} Nothing was changed."))?;
        let mut plan = Vec::new();
        let mut touched = BTreeSet::new();

        for op in ops {
            match op {
                PatchOp::Add { path, lines } => {
                    let loc = self.locate(root, &[], home_dir, &path, false)?;
                    if loc.outside && !allow_outside {
                        return Err(format!(
                            "Path is outside workspace: {path}. Nothing was changed."
                        ));
                    }
                    if !touched.insert(norm_key(&loc.abs)) {
                        return Err(format!(
                            "The patch changes {} twice; put all of it under one header. Nothing was changed.",
                            loc.rel
                        ));
                    }
                    if loc.abs.exists() {
                        return Err(format!(
                            "Add File: {} already exists; use Update File. Nothing was changed.",
                            loc.rel
                        ));
                    }
                    let content = if lines.is_empty() {
                        String::new()
                    } else {
                        format!("{}\n", lines.join("\n"))
                    };
                    plan.push(Planned::Add {
                        abs: loc.abs,
                        rel: loc.rel,
                        content,
                    });
                }
                PatchOp::Delete { path } => {
                    let loc = self.locate(root, &[], home_dir, &path, false)?;
                    if loc.outside && !allow_outside {
                        return Err(format!(
                            "Path is outside workspace: {path}. Nothing was changed."
                        ));
                    }
                    if !touched.insert(norm_key(&loc.abs)) {
                        return Err(format!(
                            "The patch changes {} twice. Nothing was changed.",
                            loc.rel
                        ));
                    }
                    let st = fs::metadata(&loc.abs).map_err(|e| {
                        if e.kind() == std::io::ErrorKind::NotFound {
                            format!("No such file: {}. Nothing was changed.", loc.rel)
                        } else {
                            format!("{e}. Nothing was changed.")
                        }
                    })?;
                    if !st.is_file() {
                        return Err(format!("Not a file: {}. Nothing was changed.", loc.rel));
                    }
                    let bytes = fs::read(&loc.abs)
                        .map_err(|_| format!("No such file: {}. Nothing was changed.", loc.rel))?;
                    let raw = decode_text(&bytes).ok_or_else(|| {
                        format!(
                            "{} looks like a binary file, not text. Nothing was changed.",
                            loc.rel
                        )
                    })?;
                    plan.push(Planned::Delete {
                        abs: loc.abs,
                        rel: loc.rel,
                        lines: lines_of(&raw).len(),
                    });
                }
                PatchOp::Update {
                    path,
                    move_to,
                    hunks,
                } => {
                    let loc = self.locate(root, &[], home_dir, &path, false)?;
                    if loc.outside && !allow_outside {
                        return Err(format!(
                            "Path is outside workspace: {path}. Nothing was changed."
                        ));
                    }
                    if !touched.insert(norm_key(&loc.abs)) {
                        return Err(format!(
                            "The patch changes {} twice. Nothing was changed.",
                            loc.rel
                        ));
                    }
                    let st = fs::metadata(&loc.abs).map_err(|e| {
                        if e.kind() == std::io::ErrorKind::NotFound {
                            format!("No such file: {}. Nothing was changed.", loc.rel)
                        } else {
                            format!("{e}. Nothing was changed.")
                        }
                    })?;
                    if !st.is_file() {
                        return Err(format!("Not a file: {}. Nothing was changed.", loc.rel));
                    }
                    let bytes = fs::read(&loc.abs)
                        .map_err(|_| format!("No such file: {}. Nothing was changed.", loc.rel))?;
                    let before = decode_text(&bytes).ok_or_else(|| {
                        format!(
                            "{} looks like a binary file, not text. Nothing was changed.",
                            loc.rel
                        )
                    })?;
                    let after = if hunks.is_empty() {
                        before.clone()
                    } else {
                        apply_hunks(&before, &hunks, &format!("Update File: {}", loc.rel))
                            .map_err(|e| format!("{e} Nothing was changed."))?
                    };
                    let dest = if let Some(m) = move_to {
                        let d_loc = self.locate(root, &[], home_dir, &m, false)?;
                        if d_loc.outside && !allow_outside {
                            return Err(format!(
                                "Path is outside workspace: {m}. Nothing was changed."
                            ));
                        }
                        if !touched.insert(norm_key(&d_loc.abs)) {
                            return Err(format!(
                                "The patch changes {} twice. Nothing was changed.",
                                d_loc.rel
                            ));
                        }
                        if d_loc.abs.exists() {
                            return Err(format!(
                                "Move to: {} already exists. Nothing was changed.",
                                d_loc.rel
                            ));
                        }
                        Some((d_loc.abs, d_loc.rel))
                    } else {
                        None
                    };
                    plan.push(Planned::Update {
                        abs: loc.abs,
                        rel: loc.rel,
                        move_to: dest,
                        before,
                        after,
                    });
                }
            }
        }

        let mut summary = Vec::new();
        let mut notes = String::new();
        let n_files = plan.len();
        for p in plan {
            match p {
                Planned::Add { abs, rel, content } => {
                    if let Some(par) = abs.parent() {
                        fs::create_dir_all(par).map_err(|e| e.to_string())?;
                    }
                    let lines = lines_of(&content).len();
                    fs::write(&abs, content.as_bytes()).map_err(|e| e.to_string())?;
                    self.remember(agent_id, &abs);
                    if let Some(ws) = root {
                        notes.push_str(&self.folder_notes(ws, agent_id, &abs));
                    }
                    summary.push(format!("Added {rel} ({lines} lines)"));
                }
                Planned::Delete { abs, rel, lines } => {
                    fs::remove_file(&abs).map_err(|e| e.to_string())?;
                    if let Some(m) = self.read_stamps.get_mut(agent_id) {
                        m.remove(&norm_key(&abs));
                    }
                    summary.push(format!("Deleted {rel} ({lines} lines)"));
                }
                Planned::Update {
                    abs,
                    rel,
                    move_to,
                    before,
                    after,
                } => {
                    let counts = count_ops(&diff_ops(&lines_of(&before), &lines_of(&after)));
                    let target = move_to.as_ref().map_or(&abs, |(p, _)| p);
                    if let Some(par) = target.parent() {
                        fs::create_dir_all(par).map_err(|e| e.to_string())?;
                    }
                    fs::write(target, after.as_bytes()).map_err(|e| e.to_string())?;
                    if let Some((dest_abs, dest_rel)) = move_to {
                        fs::remove_file(&abs).map_err(|e| e.to_string())?;
                        if let Some(m) = self.read_stamps.get_mut(agent_id) {
                            m.remove(&norm_key(&abs));
                        }
                        self.remember(agent_id, &dest_abs);
                        if let Some(ws) = root {
                            notes.push_str(&self.folder_notes(ws, agent_id, &dest_abs));
                        }
                        summary.push(format!(
                            "Moved {rel} to {dest_rel} (+{} −{})",
                            counts.add, counts.del
                        ));
                    } else {
                        self.remember(agent_id, &abs);
                        if let Some(ws) = root {
                            notes.push_str(&self.folder_notes(ws, agent_id, &abs));
                        }
                        summary.push(format!("Updated {rel} (+{} −{})", counts.add, counts.del));
                    }
                }
            }
        }

        let noun = if n_files == 1 { "file" } else { "files" };
        Ok(format!(
            "Applied the patch to {n_files} {noun}:\n{}{notes}",
            summary.join("\n")
        ))
    }

    /// List directory entries sorted folders-first up to `depth` (`1..=4`).
    pub fn list_dir(&self, abs: &Path, rel: &str, depth: usize) -> Result<String, String> {
        let st = fs::metadata(abs).map_err(|_| format!("No such folder: {rel}"))?;
        if !st.is_dir() {
            return Err(format!("Not a folder: {rel}"));
        }
        let max_depth = depth.clamp(1, 4);
        let mut out = Vec::new();
        let mut truncated = false;
        walk_list_dir(abs, 1, max_depth, &mut out, &mut truncated);
        if out.is_empty() {
            return Ok("(empty folder)".to_string());
        }
        if truncated {
            out.push("[… more entries not shown]".to_string());
        }
        Ok(out.join("\n"))
    }

    /// Recursive glob search sorted newest-first, reporting skipped build/dependency directories.
    pub fn glob_files(&self, root: &Path, abs: &Path, pattern: &str) -> Result<String, String> {
        let glob = Glob::new(pattern).map_err(|e| format!("Invalid glob pattern: {e}"))?;
        let mut builder = GlobSetBuilder::new();
        builder.add(glob);
        let matcher: GlobSet = builder.build().map_err(|e| e.to_string())?;
        let by_path = pattern.contains('/');
        let mut hits: Vec<(String, SystemTime)> = Vec::new();
        let mut skipped = BTreeSet::new();

        walk_collect(
            abs,
            root,
            &mut |full, rel, dir| {
                let target = if by_path {
                    to_slash(full.strip_prefix(abs).unwrap_or(full))
                } else {
                    full.file_name()
                        .map_or_else(String::new, |n| n.to_string_lossy().into_owned())
                };
                if matcher.is_match(&target) {
                    let mt = fs::metadata(full)
                        .and_then(|m| m.modified())
                        .unwrap_or(SystemTime::UNIX_EPOCH);
                    hits.push((rel, mt));
                } else {
                    let _ = dir;
                }
                true
            },
            &mut skipped,
        );

        hits.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        let total = hits.len();
        let mut out: Vec<String> = if hits.is_empty() {
            vec!["No files match.".to_string()]
        } else {
            hits.into_iter().take(MAX_GLOB).map(|(r, _)| r).collect()
        };
        if total > MAX_GLOB {
            out.push(format!("[showing {MAX_GLOB} of {total} matches]"));
        }
        if !skipped.is_empty() {
            let list: Vec<String> = skipped.into_iter().map(|s| format!("{s}/")).collect();
            out.push(format!(
                "[skipped {} (pass path to search them)]",
                list.join(", ")
            ));
        }
        Ok(out.join("\n"))
    }

    /// Recursive regex content search supporting `context`, `ignore_case`, and `files_only`.
    #[allow(clippy::too_many_arguments, clippy::too_many_lines)]
    pub fn grep(
        &self,
        root: &Path,
        abs: &Path,
        pattern: &str,
        include: Option<&str>,
        ignore_case: bool,
        context: usize,
        files_only: bool,
    ) -> Result<String, String> {
        let re = RegexBuilder::new(pattern)
            .case_insensitive(ignore_case)
            .build()
            .map_err(|e| format!("Invalid regular expression: {e}"))?;
        let inc_glob = include
            .filter(|s| !s.is_empty())
            .map(|p| Glob::new(p).map(|g| g.compile_matcher()))
            .transpose()
            .map_err(|e| format!("Invalid include glob: {e}"))?;
        let ctx_n = context.min(5);
        let mut out = Vec::new();
        let mut count = 0usize;
        let mut stopped = false;
        let mut skipped = BTreeSet::new();

        let mut scan_one = |full: &Path, rel: String| -> bool {
            let Some(name) = full.file_name().map(|n| n.to_string_lossy().into_owned()) else {
                return true;
            };
            if let Some(m) = &inc_glob
                && !m.is_match(&name)
            {
                return true;
            }
            let Ok(st) = fs::metadata(full) else {
                return true;
            };
            if st.len() > MAX_GREP_BYTES {
                return true;
            }
            let Ok(bytes) = fs::read(full) else {
                return true;
            };
            let Some(text) = decode_text(&bytes) else {
                return true;
            };
            let lines: Vec<&str> = text.split('\n').map(|l| l.trim_end_matches('\r')).collect();
            let mut matched = Vec::new();
            for (idx, line) in lines.iter().enumerate() {
                if re.is_match(line) {
                    matched.push(idx);
                    count += 1;
                    if count >= MAX_GREP {
                        stopped = true;
                        break;
                    }
                }
            }
            if matched.is_empty() {
                return !stopped;
            }
            if files_only {
                let word = if matched.len() == 1 {
                    "match"
                } else {
                    "matches"
                };
                out.push(format!("{rel} ({} {word})", matched.len()));
            } else if ctx_n == 0 {
                out.push(rel);
                for idx in matched {
                    let snippet: String = lines[idx].trim().chars().take(300).collect();
                    out.push(format!("  {}: {snippet}", idx + 1));
                }
            } else {
                let hit_set: BTreeSet<usize> = matched.iter().copied().collect();
                let mut show = BTreeSet::new();
                for idx in &matched {
                    let lo = idx.saturating_sub(ctx_n);
                    let hi = (*idx + ctx_n).min(lines.len().saturating_sub(1));
                    for j in lo..=hi {
                        show.insert(j);
                    }
                }
                out.push(rel);
                let mut prev: Option<usize> = None;
                for idx in show {
                    if let Some(p) = prev
                        && idx > p + 1
                    {
                        out.push("  --".to_string());
                    }
                    let marker = if hit_set.contains(&idx) { ':' } else { '-' };
                    let snippet: String = lines[idx].chars().take(300).collect();
                    out.push(format!("  {}{marker} {snippet}", idx + 1));
                    prev = Some(idx);
                }
            }
            !stopped
        };

        let st = fs::metadata(abs).map_err(|_| "Target does not exist.".to_string())?;
        if st.is_file() {
            let rel = to_slash(abs.strip_prefix(root).unwrap_or(abs));
            let _ = scan_one(abs, rel);
        } else if st.is_dir() {
            walk_collect(
                abs,
                root,
                &mut |full, rel, _| scan_one(full, rel),
                &mut skipped,
            );
        }

        if out.is_empty() {
            out.push("No matches.".to_string());
        }
        if stopped {
            out.push(format!("[stopped at {MAX_GREP} matches]"));
        }
        if !skipped.is_empty() {
            let list: Vec<String> = skipped.into_iter().map(|s| format!("{s}/")).collect();
            out.push(format!(
                "[skipped {} (pass path to search them)]",
                list.join(", ")
            ));
        }
        Ok(out.join("\n"))
    }
}

fn walk_collect<F>(dir: &Path, root: &Path, visit: &mut F, skipped: &mut BTreeSet<String>) -> bool
where
    F: FnMut(&Path, String, &Path) -> bool,
{
    let Ok(rd) = fs::read_dir(dir) else {
        return true;
    };
    let mut ents: Vec<_> = rd.flatten().collect();
    ents.sort_by_key(std::fs::DirEntry::file_name);
    for ent in ents {
        let Ok(ft) = ent.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }
        let name = ent.file_name().to_string_lossy().into_owned();
        if ft.is_dir() {
            if SEARCH_SKIP.contains(name.as_str()) {
                skipped.insert(name);
                continue;
            }
            if SKIP_DIRS.contains(name.as_str()) {
                continue;
            }
            if !walk_collect(&ent.path(), root, visit, skipped) {
                return false;
            }
        } else if ft.is_file() {
            let p = ent.path();
            let rel = p.strip_prefix(root).map_or_else(|_| to_slash(&p), to_slash);
            if !visit(&p, rel, dir) {
                return false;
            }
        }
    }
    true
}

fn find_nearest_line(text: &str, needle: &str) -> Option<(usize, String)> {
    let first = needle.lines().map(str::trim).find(|l| !l.is_empty())?;
    let needle_tokens: Vec<&str> = first
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .filter(|t| t.len() >= 2)
        .collect();
    if needle_tokens.is_empty() {
        return None;
    }
    let mut best: Option<(usize, usize, String)> = None;
    for (idx, line) in text.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let hits = needle_tokens
            .iter()
            .filter(|tok| trimmed.contains(*tok))
            .count();
        if hits == 0 {
            continue;
        }
        let exact_sub = usize::from(trimmed.contains(first));
        let score = exact_sub * 100 + hits * 10;
        if best.as_ref().is_none_or(|(b, _, _)| score > *b) {
            best = Some((score, idx + 1, line.chars().take(120).collect()));
        }
    }
    best.map(|(_, line_no, txt)| (line_no, txt))
}
