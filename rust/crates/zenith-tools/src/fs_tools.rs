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
/// One read's text budget. 2000 long lines can reach megabytes, which no context holds: past this the
/// read stops at a whole line and says where to go on (a shell result stops at 30k for the same reason).
const MAX_READ_CHARS: usize = 100_000;

/// Lines `off..=end` (1-based) numbered for a read, and the last line shown: the text budget can stop it
/// early, never inside a line and never before the first.
fn numbered_lines(lines: &[String], off: usize, end: usize) -> (Vec<String>, usize) {
    // numbers padded to the widest one shown, not to six: a 300-line file read is ~20% smaller
    let width = end.to_string().len();
    let mut out = Vec::with_capacity(end - off + 2);
    let mut used = 0usize;
    for line_no in off..=end {
        let line = &lines[line_no - 1];
        let row = if line.chars().count() > MAX_LINE_CHARS {
            format!("{line_no:>width$}\t{}…", line.chars().take(MAX_LINE_CHARS).collect::<String>())
        } else {
            format!("{line_no:>width$}\t{line}")
        };
        used += row.len() + 1;
        if used > MAX_READ_CHARS && line_no > off {
            return (out, line_no - 1);
        }
        out.push(row);
    }
    (out, end)
}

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
        let (mut out, last) = numbered_lines(&lines, off, end);
        if last < end {
            out.push(format!(
                "[lines {off}-{last} of {total}; stopped at {}k characters; read more with offset {}]",
                MAX_READ_CHARS / 1000,
                last + 1
            ));
        } else if end < total {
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
        let (matches, file_ending) = find_edit_matches(&text, old_string);
        let count = matches.len();
        if count == 0 {
            let mut msg = format!("old_string was not found in {rel}.");
            if let Some(hint) = miss_hint(&text, old_string, new_string) {
                let _ = write!(msg, "\n{hint}");
            }
            return Err(msg);
        }
        if count > 1 && !replace_all {
            let match_lines: Vec<String> = matches
                .iter()
                .take(10)
                .map(|(start, _)| {
                    text[..*start]
                        .bytes()
                        .filter(|&b| b == b'\n')
                        .count()
                        .saturating_add(1)
                        .to_string()
                })
                .collect();
            return Err(format!(
                "old_string appears {count} times in {rel} (lines {}); add surrounding context to make it unique, or set replace_all.",
                match_lines.join(", ")
            ));
        }

        let new_lf = new_string.replace("\r\n", "\n");
        let to_apply: &[(usize, usize)] = if replace_all { &matches } else { &matches[..1] };
        let mut updated = String::with_capacity(text.len());
        let mut cursor = 0usize;
        for &(start, end) in to_apply {
            updated.push_str(&text[cursor..start]);
            let region = &text[start..end];
            let fallback = dominant_line_ending(region).unwrap_or(file_ending);
            updated.push_str(&with_region_endings(region, &new_lf, fallback));
            cursor = end;
        }
        updated.push_str(&text[cursor..]);
        fs::write(abs, updated.as_bytes()).map_err(|e| e.to_string())?;
        self.remember(agent_id, abs);
        let notes = root
            .map(|r| self.folder_notes(r, agent_id, abs))
            .unwrap_or_default();
        let syntax_note = post_edit_syntax_note(abs, &updated);
        Ok(format!(
            "Edited {rel} ({} replacement(s)){syntax_note}{notes}",
            to_apply.len()
        ))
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
    pub fn list_dir(abs: &Path, rel: &str, depth: usize) -> Result<String, String> {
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
    pub fn glob_files(root: &Path, abs: &Path, pattern: &str) -> Result<String, String> {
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
            &mut |full, rel, _dir| {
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
    ///
    /// It holds no engine state, so the backend runs it without the engine lock: a search over a big
    /// tree no longer holds every other agent's read and edit. Files are read and tested a batch at a
    /// time on several threads, and a file whose text has no match at all is never split into lines;
    /// the output keeps the walk's order and stops where the one-file-at-a-time search stopped.
    #[allow(clippy::too_many_arguments)]
    pub fn grep(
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
        // the same pattern over the whole text, `^` and `$` at every line end, CRLF included: a file
        // it finds nothing in has no matching line
        // (none for a pattern anchored to the text's own start or end, or turning multi-line off)
        let whole = if ["\\A", "\\z", "(?-"].iter().any(|t| pattern.contains(t)) {
            None
        } else {
            RegexBuilder::new(pattern)
                .case_insensitive(ignore_case)
                .multi_line(true)
                .crlf(true)
                .build()
                .ok()
        };
        let inc_glob = include
            .filter(|s| !s.is_empty())
            .map(|p| Glob::new(p).map(|g| g.compile_matcher()))
            .transpose()
            .map_err(|e| format!("Invalid include glob: {e}"))?;
        let mut found = GrepOut {
            out: Vec::new(),
            count: 0,
            stopped: false,
            ctx_n: context.min(5),
            files_only,
        };
        let mut skipped = BTreeSet::new();

        let st = fs::metadata(abs).map_err(|_| "Target does not exist.".to_string())?;
        if st.is_file() {
            let rel = to_slash(abs.strip_prefix(root).unwrap_or(abs));
            found.flush(&mut vec![(abs.to_path_buf(), rel)], &re, whole.as_ref());
        } else if st.is_dir() {
            let mut pending: Vec<(PathBuf, String)> = Vec::new();
            walk_collect(
                abs,
                root,
                &mut |full, rel, _| {
                    let included = inc_glob.as_ref().is_none_or(|m| {
                        full.file_name()
                            .is_some_and(|n| m.is_match(n.to_string_lossy().as_ref()))
                    });
                    if included {
                        pending.push((full.to_path_buf(), rel));
                    }
                    pending.len() < GREP_BATCH || found.flush(&mut pending, &re, whole.as_ref())
                },
                &mut skipped,
            );
            found.flush(&mut pending, &re, whole.as_ref());
        }

        let mut out = found.out;
        if out.is_empty() {
            out.push("No matches.".to_string());
        }
        if found.stopped {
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

/// Files a search reads and tests together before it writes their lines in walk order.
const GREP_BATCH: usize = 96;

/// The text of a file the whole-text test matched, or `None` (too big, unreadable, binary, no match).
fn grep_text(full: &Path, whole: Option<&regex::Regex>) -> Option<String> {
    let st = fs::metadata(full).ok()?;
    if st.len() > MAX_GREP_BYTES {
        return None;
    }
    let bytes = fs::read(full).ok()?;
    let text = decode_text(&bytes)?;
    whole.is_none_or(|w| w.is_match(&text)).then_some(text)
}

/// A search's output so far.
struct GrepOut {
    out: Vec<String>,
    count: usize,
    stopped: bool,
    ctx_n: usize,
    files_only: bool,
}

impl GrepOut {
    /// Read and test `batch` on several threads, write its matches in order and empty it. False once the
    /// search has its `MAX_GREP` matches.
    fn flush(
        &mut self,
        batch: &mut Vec<(PathBuf, String)>,
        re: &regex::Regex,
        whole: Option<&regex::Regex>,
    ) -> bool {
        if self.stopped || batch.is_empty() {
            batch.clear();
            return !self.stopped;
        }
        let texts: Vec<Option<String>> = if batch.len() == 1 {
            vec![grep_text(&batch[0].0, whole)]
        } else {
            let threads = std::thread::available_parallelism()
                .map_or(4, std::num::NonZeroUsize::get)
                .clamp(1, 8)
                .min(batch.len());
            let next = std::sync::atomic::AtomicUsize::new(0);
            let slots: Vec<std::sync::Mutex<Option<String>>> =
                batch.iter().map(|_| std::sync::Mutex::new(None)).collect();
            std::thread::scope(|sc| {
                for _ in 0..threads {
                    sc.spawn(|| {
                        loop {
                            let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                            let Some((full, _)) = batch.get(i) else { break };
                            let text = grep_text(full, whole);
                            if let Ok(mut slot) = slots[i].lock() {
                                *slot = text;
                            }
                        }
                    });
                }
            });
            slots
                .into_iter()
                .map(|m| m.into_inner().ok().flatten())
                .collect()
        };
        for ((_, rel), text) in batch.drain(..).zip(texts) {
            if let Some(text) = text {
                self.file(rel, &text, re);
            }
            if self.stopped {
                break;
            }
        }
        batch.clear();
        !self.stopped
    }

    /// One file's matching lines, with context, up to the search's `MAX_GREP` matches.
    fn file(&mut self, rel: String, text: &str, re: &regex::Regex) {
        let lines: Vec<&str> = text.split('\n').map(|l| l.trim_end_matches('\r')).collect();
        let mut matched = Vec::new();
        for (idx, line) in lines.iter().enumerate() {
            if re.is_match(line) {
                matched.push(idx);
                self.count += 1;
                if self.count >= MAX_GREP {
                    self.stopped = true;
                    break;
                }
            }
        }
        if matched.is_empty() {
            return;
        }
        let out = &mut self.out;
        if self.files_only {
            let word = if matched.len() == 1 {
                "match"
            } else {
                "matches"
            };
            out.push(format!("{rel} ({} {word})", matched.len()));
        } else if self.ctx_n == 0 {
            out.push(rel);
            for idx in matched {
                let snippet: String = lines[idx].trim().chars().take(300).collect();
                out.push(format!("  {}: {snippet}", idx + 1));
            }
        } else {
            let ctx_n = self.ctx_n;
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

// Lightweight zero-subprocess post-edit syntax check (inspired by `OpenCode` `formatter.ts`, MIT).
fn post_edit_syntax_note(abs: &Path, text: &str) -> String {
    let ext = abs
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase);
    if matches!(ext.as_deref(), Some("json"))
        && let Err(err) = serde_json::from_str::<serde_json::Value>(text)
    {
        return format!("\n[syntax error in JSON: {err}]");
    }
    String::new()
}

// 3-tier edit matching, LCS line-ending preservation, and whitespace-voting missHint
// rewritten in Rust from OpenCode `packages/core/src/tool/plugin/edit.ts` (MIT) and
// Codex `codex-rs/apply-patch/src/seek_sequence.rs` (Apache-2.0).

fn normalize_edit_char(c: char) -> char {
    match c {
        '\u{2018}' | '\u{2019}' | '\u{201A}' | '\u{201B}' => '\'',
        '\u{201C}' | '\u{201D}' | '\u{201E}' | '\u{201F}' => '"',
        '\u{2010}' | '\u{2011}' | '\u{2012}' | '\u{2013}' | '\u{2014}' | '\u{2015}'
        | '\u{2212}' => '-',
        '\u{00A0}'
        | '\u{2002}'..='\u{200A}'
        | '\u{202F}'
        | '\u{205F}'
        | '\u{3000}' => ' ',
        other => other,
    }
}

fn normalize_for_match(s: &str) -> String {
    s.chars().map(normalize_edit_char).collect()
}

fn dominant_line_ending(text: &str) -> Option<&'static str> {
    let crlf = text.matches("\r\n").count();
    let lf = text.bytes().filter(|&b| b == b'\n').count().saturating_sub(crlf);
    match crlf.cmp(&lf) {
        std::cmp::Ordering::Equal => None,
        std::cmp::Ordering::Greater => Some("\r\n"),
        std::cmp::Ordering::Less => Some("\n"),
    }
}

fn count_before(sorted: &[usize], offset: usize) -> usize {
    sorted.partition_point(|&pos| pos < offset)
}

fn find_exact_occurrences(haystack: &str, needle: &str) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut pos = 0;
    while let Some(idx) = haystack[pos..].find(needle) {
        let start = pos + idx;
        let end = start + needle.len();
        out.push((start, end));
        pos = end;
    }
    out
}

fn find_unicode_occurrences(view: &str, search: &str) -> Vec<(usize, usize)> {
    let norm_search = normalize_for_match(search);
    if norm_search.is_empty() {
        return Vec::new();
    }
    let mut norm_view = String::with_capacity(view.len());
    let mut norm_to_orig: Vec<(usize, usize)> = Vec::new();
    for (orig_byte, ch) in view.char_indices() {
        let mapped = normalize_edit_char(ch);
        let norm_byte = norm_view.len();
        norm_view.push(mapped);
        norm_to_orig.push((norm_byte, orig_byte));
    }
    norm_to_orig.push((norm_view.len(), view.len()));

    let map_byte = |nb: usize| -> usize {
        let idx = norm_to_orig.partition_point(|&(n, _)| n < nb);
        norm_to_orig.get(idx).map_or(view.len(), |&(_, ob)| ob)
    };

    find_exact_occurrences(&norm_view, &norm_search)
        .into_iter()
        .map(|(s, e)| (map_byte(s), map_byte(e)))
        .collect()
}

struct LineSpan {
    start: usize,
    end: usize,
    content_end: usize,
    has_nl: bool,
    key: String,
}

fn find_line_occurrences(view: &str, search: &str) -> Vec<(usize, usize)> {
    let trailing_nl = search.ends_with('\n');
    let mut expected: Vec<String> = search
        .split('\n')
        .map(|l| normalize_for_match(l.trim_end()))
        .collect();
    if trailing_nl {
        expected.pop();
    }
    if expected.is_empty() {
        return Vec::new();
    }

    let mut lines = Vec::new();
    let mut offset = 0usize;
    for chunk in view.split_inclusive('\n') {
        let has_nl = chunk.ends_with('\n');
        let text = if has_nl { &chunk[..chunk.len() - 1] } else { chunk };
        lines.push(LineSpan {
            start: offset,
            end: offset + chunk.len(),
            content_end: offset + text.len(),
            has_nl,
            key: normalize_for_match(text.trim_end()),
        });
        offset += chunk.len();
    }

    let mut result: Vec<(usize, usize)> = Vec::new();
    let need = expected.len();
    if lines.len() < need {
        return result;
    }
    for i in 0..=lines.len() - need {
        let slice = &lines[i..i + need];
        if slice.iter().zip(expected.iter()).all(|(l, e)| l.key == *e) {
            let last = &slice[need - 1];
            if trailing_nl && !last.has_nl {
                continue;
            }
            let cand = (slice[0].start, if trailing_nl { last.end } else { last.content_end });
            if !result.iter().any(|&(s, e)| e > cand.0 && s < cand.1) {
                result.push(cand);
            }
        }
    }
    result
}

fn find_edit_matches(source: &str, old_string: &str) -> (Vec<(usize, usize)>, &'static str) {
    let mut view = String::with_capacity(source.len());
    let mut removed_cr: Vec<usize> = Vec::new();
    let bytes = source.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'\r' && i + 1 < bytes.len() && bytes[i + 1] == b'\n' {
            removed_cr.push(view.len());
            view.push('\n');
            i += 2;
        } else {
            let ch = source[i..].chars().next().unwrap_or('\0');
            view.push(ch);
            i += ch.len_utf8();
        }
    }
    let file_ending = dominant_line_ending(source).unwrap_or("\n");
    let search = old_string.replace("\r\n", "\n");
    let exact = find_exact_occurrences(&view, &search);
    let found = if exact.is_empty() {
        let unicode = find_unicode_occurrences(&view, &search);
        if unicode.is_empty() {
            find_line_occurrences(&view, &search)
        } else {
            unicode
        }
    } else {
        exact
    };
    let mapped = found
        .into_iter()
        .map(|(s, e)| (s + count_before(&removed_cr, s), e + count_before(&removed_cr, e)))
        .collect();
    (mapped, file_ending)
}

fn align_lines(before: &[String], after: &[String]) -> Vec<Option<usize>> {
    let n = before.len();
    let m = after.len();
    let width = m + 1;
    let mut table = vec![0u32; (n + 1) * width];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            table[i * width + j] = if before[i] == after[j] {
                table[(i + 1) * width + (j + 1)] + 1
            } else {
                table[(i + 1) * width + j].max(table[i * width + (j + 1)])
            };
        }
    }
    let mut result = vec![None; m];
    let mut gap_before = Vec::new();
    let mut gap_after = Vec::new();
    let flush = |gb: &mut Vec<usize>, ga: &mut Vec<usize>, res: &mut [Option<usize>]| {
        for (k, &j) in ga.iter().enumerate() {
            res[j] = gb.get(k).copied();
        }
        gb.clear();
        ga.clear();
    };
    let (mut i, mut j) = (0usize, 0usize);
    while i < n && j < m {
        if before[i] == after[j] {
            flush(&mut gap_before, &mut gap_after, &mut result);
            result[j] = Some(i);
            i += 1;
            j += 1;
        } else if table[(i + 1) * width + j] >= table[i * width + (j + 1)] {
            gap_before.push(i);
            i += 1;
        } else {
            gap_after.push(j);
            j += 1;
        }
    }
    while i < n {
        gap_before.push(i);
        i += 1;
    }
    while j < m {
        gap_after.push(j);
        j += 1;
    }
    flush(&mut gap_before, &mut gap_after, &mut result);
    result
}

fn with_region_endings(region: &str, replacement_lf: &str, fallback: &str) -> String {
    let mut before_keys = Vec::new();
    let mut endings: Vec<&str> = Vec::new();
    let mut start = 0usize;
    let bytes = region.as_bytes();
    let mut idx = 0usize;
    while idx < bytes.len() {
        if bytes[idx] == b'\r' && idx + 1 < bytes.len() && bytes[idx + 1] == b'\n' {
            before_keys.push(normalize_for_match(region[start..idx].trim_end()));
            endings.push("\r\n");
            idx += 2;
            start = idx;
        } else if bytes[idx] == b'\n' {
            before_keys.push(normalize_for_match(region[start..idx].trim_end()));
            endings.push("\n");
            idx += 1;
            start = idx;
        } else {
            idx += 1;
        }
    }
    before_keys.push(normalize_for_match(region[start..].trim_end()));

    let after_lines: Vec<&str> = replacement_lf.split('\n').collect();
    let after_keys: Vec<String> = after_lines
        .iter()
        .map(|l| normalize_for_match(l.trim_end()))
        .collect();
    let aligned = align_lines(&before_keys, &after_keys);

    let mut out = String::with_capacity(replacement_lf.len() + endings.len());
    for (k, line) in after_lines.iter().enumerate() {
        out.push_str(line);
        if k + 1 < after_lines.len() {
            let ending = aligned[k]
                .and_then(|src_idx| endings.get(src_idx).copied())
                .unwrap_or(fallback);
            out.push_str(ending);
        }
    }
    out
}

fn collapse_ws_key(line: &str) -> String {
    normalize_for_match(line)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn miss_hint(source: &str, old_string: &str, new_string: &str) -> Option<String> {
    const HINT_LINES: usize = 12;
    const HINT_LINE_LEN: usize = 200;

    let view = source.replace("\r\n", "\n");
    let repl = new_string.replace("\r\n", "\n");
    if repl.trim().len() >= 20 && normalize_for_match(&view).contains(&normalize_for_match(&repl)) {
        return Some("new_string is already in the file, so this edit may already be applied.".to_string());
    }

    let lines: Vec<&str> = view.split('\n').collect();
    let old_lf = old_string.replace("\r\n", "\n");
    let search: Vec<&str> = old_lf.split('\n').collect();
    let mut positions: std::collections::HashMap<String, Vec<usize>> =
        std::collections::HashMap::new();
    for (idx, line) in lines.iter().enumerate() {
        let key = collapse_ws_key(line);
        if key.chars().any(char::is_alphanumeric) {
            positions.entry(key).or_default().push(idx);
        }
    }

    let mut votes: std::collections::HashMap<isize, usize> = std::collections::HashMap::new();
    let mut wanted = 0usize;
    for (offset, line) in search.iter().enumerate() {
        let key = collapse_ws_key(line);
        if !key.chars().any(char::is_alphanumeric) {
            continue;
        }
        wanted += 1;
        if let Some(idxs) = positions.get(&key) {
            let off = isize::try_from(offset).unwrap_or(0);
            for &idx in idxs {
                let start = isize::try_from(idx).unwrap_or(0) - off;
                *votes.entry(start).or_insert(0) += 1;
            }
        }
    }

    if let Some((best_start, best_count)) = votes.into_iter().max_by_key(|&(_, c)| c)
        && best_count > 0
        && best_count * 2 >= wanted
    {
        let matched: Vec<usize> = search
            .iter()
            .enumerate()
            .filter_map(|(offset, line)| {
                let key = collapse_ws_key(line);
                if key.is_empty() {
                    return None;
                }
                let idx = best_start + isize::try_from(offset).unwrap_or(0);
                usize::try_from(idx)
                    .ok()
                    .filter(|&u| u < lines.len() && collapse_ws_key(lines[u]) == key)
            })
            .collect();
        if let (Some(&first), Some(&last)) = (matched.first(), matched.last()) {
            let to = (last + 1).min(first + HINT_LINES);
            let mut out = vec!["The closest lines in the file:".to_string()];
            for (i, line) in lines[first..to].iter().enumerate() {
                let clipped: String = if line.chars().count() > HINT_LINE_LEN {
                    format!("{}…", line.chars().take(HINT_LINE_LEN).collect::<String>())
                } else {
                    (*line).to_string()
                };
                out.push(format!("{}: {clipped}", first + i + 1));
            }
            return Some(out.join("\n"));
        }
    }

    find_nearest_line(&view, old_string)
        .map(|(line_no, line_txt)| format!("Possible match near:\n{line_no}: {line_txt}"))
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
