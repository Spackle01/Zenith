//! Myers O(ND) line diffing, unified hunk rendering, and turn change tracking
//! matching `app/changes.cjs`.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::{Duration, Instant, SystemTime};
use zenith_core::textutil::decode_text;

const MYERS_MAX: usize = 1200;
const DIFF_LINES: usize = 160;
const TEXT_MAX: u64 = 512 * 1024;
const MAX_FILES: usize = 30_000;
const MAX_ROWS: usize = 200;
const DIFF_FILES: usize = 24;
const DIFF_CHARS: usize = 160_000;

static IGNORE_DIRS: LazyLock<BTreeSet<&'static str>> = LazyLock::new(|| {
    [
        ".git",
        "node_modules",
        ".hg",
        ".svn",
        "__pycache__",
        ".venv",
        "venv",
        ".cache",
        ".next",
        ".nuxt",
        ".turbo",
        ".parcel-cache",
        "coverage",
        "dist",
        "build",
        "out",
        "target",
        "Brains",
    ]
    .into_iter()
    .collect()
});

/// Single operation emitted by Myers diff.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiffOp {
    pub kind: char,
    pub line: String,
}

/// Line counts summary (`+add -del`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiffCounts {
    pub add: usize,
    pub del: usize,
}

/// Split `text` into lines stripping trailing empty sentinel on final newline.
pub fn lines_of(text: &str) -> Vec<String> {
    if text.is_empty() {
        return Vec::new();
    }
    let normalized = text.replace("\r\n", "\n");
    let mut lines: Vec<&str> = normalized.split('\n').collect();
    if lines.last().is_some_and(|l| l.is_empty()) {
        lines.pop();
    }
    lines.into_iter().map(str::to_string).collect()
}

fn myers(left: &[String], right: &[String]) -> Option<Vec<DiffOp>> {
    let left_len = left.len();
    let right_len = right.len();
    if left_len.abs_diff(right_len) > MYERS_MAX {
        return None;
    }
    let off = MYERS_MAX + 1;
    let width = 2 * MYERS_MAX + 3;
    let mut frontier = vec![0isize; width];
    let mut trace: Vec<Vec<isize>> = Vec::new();

    for edit_dist in 0..=MYERS_MAX {
        trace.push(frontier.clone());
        let d_i = isize::try_from(edit_dist).ok()?;
        let mut diag = -d_i;
        while diag <= d_i {
            let idx = usize::try_from(isize::try_from(off).ok()? + diag).ok()?;
            let mut cur_x =
                if diag == -d_i || (diag != d_i && frontier[idx - 1] < frontier[idx + 1]) {
                    frontier[idx + 1]
                } else {
                    frontier[idx - 1] + 1
                };
            let mut cur_y = cur_x - diag;
            while let (Ok(xi), Ok(yi)) = (usize::try_from(cur_x), usize::try_from(cur_y))
                && xi < left_len
                && yi < right_len
                && left[xi] == right[yi]
            {
                cur_x += 1;
                cur_y += 1;
            }
            frontier[idx] = cur_x;
            if usize::try_from(cur_x).is_ok_and(|xi| xi >= left_len)
                && usize::try_from(cur_y).is_ok_and(|yi| yi >= right_len)
            {
                return Some(backtrack(&trace, left, right, off, edit_dist));
            }
            diag += 2;
        }
    }
    None
}

fn backtrack(
    trace: &[Vec<isize>],
    left: &[String],
    right: &[String],
    off: usize,
    last: usize,
) -> Vec<DiffOp> {
    let mut ops = Vec::new();
    let mut cur_x = isize::try_from(left.len()).unwrap_or(0);
    let mut cur_y = isize::try_from(right.len()).unwrap_or(0);
    let off_i = isize::try_from(off).unwrap_or(0);

    for edit_dist in (0..=last).rev() {
        let trace_row = &trace[edit_dist];
        let diag = cur_x - cur_y;
        let d_i = isize::try_from(edit_dist).unwrap_or(0);
        let k_idx = usize::try_from(off_i + diag).unwrap_or(0);
        let prev_diag =
            if diag == -d_i || (diag != d_i && trace_row[k_idx - 1] < trace_row[k_idx + 1]) {
                diag + 1
            } else {
                diag - 1
            };
        let prev_idx = usize::try_from(off_i + prev_diag).unwrap_or(0);
        let prev_x = trace_row[prev_idx];
        let prev_y = prev_x - prev_diag;

        while cur_x > prev_x && cur_y > prev_y {
            if let Ok(xi) = usize::try_from(cur_x - 1)
                && let Some(line) = left.get(xi)
            {
                ops.push(DiffOp {
                    kind: ' ',
                    line: line.clone(),
                });
            }
            cur_x -= 1;
            cur_y -= 1;
        }
        if edit_dist > 0 {
            if cur_x == prev_x {
                if let Ok(yi) = usize::try_from(cur_y - 1)
                    && let Some(line) = right.get(yi)
                {
                    ops.push(DiffOp {
                        kind: '+',
                        line: line.clone(),
                    });
                }
            } else if let Ok(xi) = usize::try_from(cur_x - 1)
                && let Some(line) = left.get(xi)
            {
                ops.push(DiffOp {
                    kind: '-',
                    line: line.clone(),
                });
            }
        }
        cur_x = prev_x;
        cur_y = prev_y;
    }

    ops.reverse();
    ops
}

/// Compute minimal edit script between two line slices.
pub fn diff_ops(a: &[String], b: &[String]) -> Vec<DiffOp> {
    let mut s = 0usize;
    while s < a.len() && s < b.len() && a[s] == b[s] {
        s += 1;
    }
    let mut ea = a.len();
    let mut eb = b.len();
    while ea > s && eb > s && a[ea - 1] == b[eb - 1] {
        ea -= 1;
        eb -= 1;
    }
    let ma = &a[s..ea];
    let mb = &b[s..eb];
    let mid = if ma.is_empty() && mb.is_empty() {
        Vec::new()
    } else if let Some(found) = myers(ma, mb) {
        found
    } else {
        let mut fallback = Vec::with_capacity(ma.len() + mb.len());
        for l in ma {
            fallback.push(DiffOp {
                kind: '-',
                line: l.clone(),
            });
        }
        for l in mb {
            fallback.push(DiffOp {
                kind: '+',
                line: l.clone(),
            });
        }
        fallback
    };

    let mut out = Vec::with_capacity(s + mid.len() + (a.len() - ea));
    for l in &a[..s] {
        out.push(DiffOp {
            kind: ' ',
            line: l.clone(),
        });
    }
    out.extend(mid);
    for l in &a[ea..] {
        out.push(DiffOp {
            kind: ' ',
            line: l.clone(),
        });
    }
    out
}

/// Count added and deleted lines in `ops`.
pub fn count_ops(ops: &[DiffOp]) -> DiffCounts {
    let mut add = 0;
    let mut del = 0;
    for o in ops {
        match o.kind {
            '+' => add += 1,
            '-' => del += 1,
            _ => {}
        }
    }
    DiffCounts { add, del }
}

/// Format `ops` as a unified diff with `context` lines and `max_lines` limit.
pub fn unified_diff(ops: &[DiffOp], context: usize, max_lines: usize) -> String {
    let mut keep = vec![false; ops.len()];
    for (i, o) in ops.iter().enumerate() {
        if o.kind == ' ' {
            continue;
        }
        let lo = i.saturating_sub(context);
        let hi = (i + context).min(ops.len().saturating_sub(1));
        for k in &mut keep[lo..=hi] {
            *k = true;
        }
    }

    let mut out = Vec::new();
    let mut old_no = 1usize;
    let mut new_no = 1usize;
    let mut i = 0usize;
    while i < ops.len() {
        if !keep[i] {
            if ops[i].kind != '+' {
                old_no += 1;
            }
            if ops[i].kind != '-' {
                new_no += 1;
            }
            i += 1;
            continue;
        }
        let mut body = Vec::new();
        let old_start = old_no;
        let new_start = new_no;
        let mut old_count = 0usize;
        let mut new_count = 0usize;
        while i < ops.len() && keep[i] {
            let op = &ops[i];
            body.push(format!("{}{}", op.kind, op.line));
            if op.kind != '+' {
                old_count += 1;
                old_no += 1;
            }
            if op.kind != '-' {
                new_count += 1;
                new_no += 1;
            }
            i += 1;
        }
        out.push(format!(
            "@@ -{old_start},{old_count} +{new_start},{new_count} @@"
        ));
        out.extend(body);
    }

    if out.len() <= max_lines {
        out.join("\n")
    } else {
        let extra = out.len() - max_lines;
        let mut head = out[..max_lines].join("\n");
        let _ = write!(head, "\n@@ … {extra} more lines @@");
        head
    }
}

/// Metadata collected for directory snapshot diffing.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileStamp {
    pub abs: PathBuf,
    pub size: u64,
    pub mtime: Option<SystemTime>,
}

fn path_key(p: &Path) -> String {
    let norm = p.to_string_lossy().replace('\\', "/");
    if cfg!(windows) {
        norm.to_ascii_lowercase()
    } else {
        norm
    }
}

/// Bounded directory scan matching `changes.scan`.
pub fn scan_dir(root: &Path, timeout_ms: u64) -> Option<BTreeMap<String, FileStamp>> {
    let start = Instant::now();
    let budget = Duration::from_millis(timeout_ms);
    let mut files = BTreeMap::new();
    let mut queue = vec![root.to_path_buf()];

    while let Some(dir) = queue.pop() {
        if start.elapsed() > budget {
            return None;
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if ft.is_symlink() {
                continue;
            }
            let name = entry.file_name();
            let name_str = name.to_string_lossy();
            let abs = entry.path();
            if ft.is_dir() {
                if !IGNORE_DIRS.contains(name_str.as_ref()) {
                    queue.push(abs);
                }
            } else if ft.is_file()
                && let Ok(st) = fs::metadata(&abs)
            {
                files.insert(
                    path_key(&abs),
                    FileStamp {
                        abs,
                        size: st.len(),
                        mtime: st.modified().ok(),
                    },
                );
                if files.len() > MAX_FILES {
                    return None;
                }
            }
        }
    }
    Some(files)
}

/// File entry surfaced in end-of-turn changed-files summary.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChangedFile {
    pub path: String,
    pub abs: String,
    pub status: String,
    pub add: Option<usize>,
    pub del: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diff: Option<String>,
}

/// Summary returned after finishing a change tracker pass.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChangesSummary {
    pub files: Vec<ChangedFile>,
    pub more: usize,
}

fn read_text_opt(abs: &Path) -> (bool, Option<String>) {
    let Ok(st) = fs::metadata(abs) else {
        return (false, None);
    };
    if !st.is_file() {
        return (false, None);
    }
    if st.len() > TEXT_MAX {
        return (true, None);
    }
    match fs::read(abs) {
        Ok(bytes) => (true, decode_text(&bytes)),
        Err(_) => (false, None),
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "kind", content = "text", rename_all = "camelCase")]
pub enum BeforeFile {
    Missing,
    Opaque,
    Text(String),
}

impl BeforeFile {
    pub fn read(path: &Path) -> Self {
        match read_text_opt(path) {
            (true, Some(text)) => Self::Text(text),
            (true, None) => Self::Opaque,
            (false, _) => Self::Missing,
        }
    }
}

const MAX_TURN_HISTORY: usize = 8;

type WrittenFiles = BTreeMap<String, (PathBuf, BeforeFile)>;

#[derive(Debug)]
pub struct TurnTracker {
    root: Option<PathBuf>,
    before_scan: Option<BTreeMap<String, FileStamp>>,
    written: WrittenFiles,
    history: Vec<WrittenFiles>,
}

impl TurnTracker {
    pub fn new(root: Option<PathBuf>) -> Self {
        Self {
            root,
            before_scan: None,
            written: BTreeMap::new(),
            history: Vec::new(),
        }
    }

    pub fn root(&self) -> Option<&Path> {
        self.root.as_deref()
    }

    pub fn set_baseline(&mut self, files: Option<BTreeMap<String, FileStamp>>) {
        self.before_scan = files;
    }

    pub fn record(&mut self, path: PathBuf, before: Option<BeforeFile>) {
        self.written.entry(path_key(&path)).or_insert_with(|| {
            let before = before.unwrap_or_else(|| BeforeFile::read(&path));
            (path, before)
        });
    }

    pub fn finish(&mut self) -> ChangesSummary {
        let written = std::mem::take(&mut self.written);
        if !written.is_empty() {
            self.history.push(written.clone());
            if self.history.len() > MAX_TURN_HISTORY {
                self.history.remove(0);
            }
        }
        compute_turn_changes(
            self.root.as_deref(),
            self.before_scan.take().as_ref(),
            written,
        )
    }

    /// Restore files modified in the most recent completed turn (or active turn if not finished),
    /// optionally restricted to `filter_paths` (inspired by `OpenCode` `snapshot.ts`, MIT).
    pub fn revert_last_turn(&mut self, filter_paths: Option<&[String]>) -> Result<Vec<String>, String> {
        let snapshot = if self.written.is_empty() {
            self.history
                .pop()
                .ok_or_else(|| "No recorded turn changes available to revert.".to_string())?
        } else {
            std::mem::take(&mut self.written)
        };
        let mut reverted = Vec::new();
        for (abs, before) in snapshot.into_values() {
            let rel = self
                .root
                .as_deref()
                .and_then(|r| abs.strip_prefix(r).ok())
                .map_or_else(
                    || abs.to_string_lossy().replace('\\', "/"),
                    |p| p.to_string_lossy().replace('\\', "/"),
                );
            if let Some(filters) = filter_paths
                && !filters.is_empty()
                && !filters.iter().any(|f| {
                    let norm = f.replace('\\', "/");
                    norm == rel || norm == abs.to_string_lossy().replace('\\', "/")
                })
            {
                continue;
            }
            match before {
                BeforeFile::Text(text) => {
                    if let Some(parent) = abs.parent() {
                        let _ = fs::create_dir_all(parent);
                    }
                    fs::write(&abs, text.as_bytes())
                        .map_err(|e| format!("Failed to restore {rel}: {e}"))?;
                    reverted.push(rel);
                }
                BeforeFile::Missing => {
                    match fs::remove_file(&abs) {
                        Ok(()) => reverted.push(rel),
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => reverted.push(rel),
                        Err(e) => return Err(format!("Failed to remove newly created {rel}: {e}")),
                    }
                }
                BeforeFile::Opaque => {}
            }
        }
        Ok(reverted)
    }
}

struct TurnChangeRow {
    rel_path: String,
    abs: String,
    status: &'static str,
    add: Option<usize>,
    del: Option<usize>,
    ops: Option<Vec<DiffOp>>,
}

fn strip_verbatim_path(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{rest}"))
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        p.to_path_buf()
    }
}

fn canonical_path(p: &Path) -> PathBuf {
    if let Ok(c) = fs::canonicalize(p) {
        return strip_verbatim_path(&c);
    }
    let mut suffix = Vec::new();
    let mut cur = p;
    while let Some(name) = cur.file_name() {
        suffix.push(name.to_os_string());
        let Some(parent) = cur.parent() else { break };
        if parent.as_os_str().is_empty() {
            break;
        }
        if let Ok(c) = fs::canonicalize(parent) {
            let mut out = strip_verbatim_path(&c);
            for part in suffix.into_iter().rev() {
                out.push(part);
            }
            return out;
        }
        cur = parent;
    }
    p.to_path_buf()
}

/// Compute net turn changes from baseline file map + tool-recorded before-snapshots.
#[allow(clippy::too_many_lines)]
fn compute_turn_changes(
    root: Option<&Path>,
    before_scan: Option<&BTreeMap<String, FileStamp>>,
    mut found: WrittenFiles,
) -> ChangesSummary {
    let after_scan = before_scan.and_then(|_| root.and_then(|r| scan_dir(r, 3000)));

    if let (Some(before), Some(after)) = (before_scan, &after_scan) {
        for (k, f) in after {
            let norm_k = path_key(&f.abs);
            if found.contains_key(&norm_k) {
                continue;
            }
            match before.get(k) {
                None => {
                    found.insert(norm_k, (f.abs.clone(), BeforeFile::Missing));
                }
                Some(prev) if prev.size != f.size || prev.mtime != f.mtime => {
                    found.insert(norm_k, (f.abs.clone(), BeforeFile::Opaque));
                }
                Some(_) => {}
            }
        }
        for (k, prev) in before {
            let norm_k = path_key(&prev.abs);
            if !after.contains_key(k) && !found.contains_key(&norm_k) {
                found.insert(norm_k, (prev.abs.clone(), BeforeFile::Opaque));
            }
        }
    }

    let root_canon = root.map(canonical_path);
    let mut rows = Vec::new();
    for (abs, was) in found.into_values() {
        let (now_exists, now_text) = read_text_opt(&abs);
        if matches!(was, BeforeFile::Missing) && !now_exists {
            continue;
        }
        let status = if matches!(was, BeforeFile::Missing) {
            "added"
        } else if now_exists {
            "modified"
        } else {
            "deleted"
        };

        let mut add = None;
        let mut del = None;
        let mut ops = None;

        if let BeforeFile::Text(was) = &was
            && now_exists
            && let Some(now_t) = &now_text
        {
            if was == now_t {
                continue;
            }
            let d = diff_ops(&lines_of(was), &lines_of(now_t));
            let c = count_ops(&d);
            add = Some(c.add);
            del = Some(c.del);
            ops = Some(d);
        } else if status == "added"
            && let Some(now_t) = &now_text
        {
            add = Some(lines_of(now_t).len());
            del = Some(0);
        } else if status == "deleted"
            && let BeforeFile::Text(was) = &was
        {
            add = Some(0);
            del = Some(lines_of(was).len());
        }

        let abs_str = abs.to_string_lossy().into_owned();
        let rel_path = if let Some(rc) = &root_canon {
            let abs_norm = canonical_path(&abs);
            if let Ok(rel) = abs_norm.strip_prefix(rc) {
                rel.to_string_lossy().replace('\\', "/")
            } else {
                abs_str.replace('\\', "/")
            }
        } else {
            abs_str.replace('\\', "/")
        };

        rows.push(TurnChangeRow {
            rel_path,
            abs: abs_str,
            status,
            add,
            del,
            ops,
        });
    }

    rows.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
    let total = rows.len();
    let mut diff_files = 0usize;
    let mut diff_chars = 0usize;

    let files = rows
        .into_iter()
        .take(MAX_ROWS)
        .map(|r| {
            let mut diff = None;
            if let Some(ops) = r.ops
                && (r.add.unwrap_or(0) > 0 || r.del.unwrap_or(0) > 0)
                && diff_files < DIFF_FILES
                && diff_chars < DIFF_CHARS
            {
                let rendered = unified_diff(&ops, 2, DIFF_LINES);
                diff_chars += rendered.len();
                diff_files += 1;
                diff = Some(rendered);
            }
            ChangedFile {
                path: r.rel_path,
                abs: r.abs,
                status: r.status.to_string(),
                add: r.add,
                del: r.del,
                diff,
            }
        })
        .collect();

    ChangesSummary {
        files,
        more: total.saturating_sub(MAX_ROWS),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn myers_and_unified_round_trip() {
        let a = lines_of("alpha\nbeta\ngamma\ndelta\n");
        let b = lines_of("alpha\nbeta2\ngamma\nepsilon\ndelta\n");
        let ops = diff_ops(&a, &b);
        let counts = count_ops(&ops);
        assert_eq!(counts, DiffCounts { add: 2, del: 1 });
        let uni = unified_diff(&ops, 2, 160);
        assert!(uni.contains("-beta"));
        assert!(uni.contains("+beta2"));
        assert!(uni.contains("+epsilon"));
    }
}
