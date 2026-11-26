//! Crash-safe atomic file writer with Windows AV/indexer retry backoff and mtime-cached JSON store.

use crate::error::{Result, ZenithError};
use serde_json::Value;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, SystemTime};

static TMP_SEQ: AtomicU64 = AtomicU64::new(1);

/// Common VCS and build/dependency directories skipped during workspace scans.
pub const COMMON_SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    ".hg",
    ".svn",
    "__pycache__",
    "target",
];

/// Strip Windows verbatim path prefixes (`\\?\` and `\\?\UNC\`) for readable/comparable paths.
#[must_use]
pub fn strip_verbatim_path(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{rest}"))
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        p.to_path_buf()
    }
}

fn io_err(op: &'static str, path: &Path, source: std::io::Error) -> ZenithError {
    ZenithError::Io {
        op,
        path: path.to_path_buf(),
        source,
    }
}

fn is_retryable_rename_err(err: &std::io::Error) -> bool {
    matches!(
        err.kind(),
        std::io::ErrorKind::PermissionDenied | std::io::ErrorKind::WouldBlock
    ) || matches!(err.raw_os_error(), Some(5 | 32 | 33))
}

/// Atomically write `data` to `target` by staging in a sibling temp file and renaming over.
///
/// Retries short transient rename denials caused on Windows by virus scanners or indexers.
pub fn write_atomic(target: &Path, data: &[u8]) -> Result<()> {
    if let Some(parent) = target.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent).map_err(|e| io_err("create parent dir", parent, e))?;
    }
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let mut tmp_name = target.as_os_str().to_os_string();
    tmp_name.push(format!(".{pid}-{seq}.tmp"));
    let tmp = PathBuf::from(tmp_name);

    {
        let mut f = fs::File::create(&tmp).map_err(|e| io_err("create temp file", &tmp, e))?;
        if let Err(e) = f.write_all(data).and_then(|()| f.flush()) {
            drop(f);
            let _ = fs::remove_file(&tmp);
            return Err(io_err("write temp file", &tmp, e));
        }
    }

    for attempt in 0..6u64 {
        match fs::rename(&tmp, target) {
            Ok(()) => return Ok(()),
            Err(err) if attempt < 5 && is_retryable_rename_err(&err) => {
                thread::sleep(Duration::from_millis(20 * (attempt + 1)));
            }
            Err(err) => {
                let _ = fs::remove_file(&tmp);
                return Err(io_err("rename temp file", target, err));
            }
        }
    }
    let _ = fs::remove_file(&tmp);
    Ok(())
}

/// Serialize `value` as JSON and write it atomically (`pretty = true` indents with 2 spaces).
pub fn write_json(target: &Path, value: &Value, pretty: bool) -> Result<()> {
    let bytes = if pretty {
        serde_json::to_vec_pretty(value)
    } else {
        serde_json::to_vec(value)
    }
    .map_err(|source| ZenithError::Json {
        context: "serialize json store",
        source,
    })?;
    write_atomic(target, &bytes)
}

/// Mtime-cached JSON object store matching `app/fsutil.cjs jsonStore`.
#[derive(Debug, Default)]
pub struct JsonStore {
    path: Option<PathBuf>,
    mtime: Option<SystemTime>,
    data: Value,
}

impl JsonStore {
    /// Load JSON object from `path`, reusing in-memory cache when path and mtime match.
    pub fn load(&mut self, path: &Path) -> Value {
        let mtime = fs::metadata(path).ok().and_then(|m| m.modified().ok());
        if self.path.as_deref() == Some(path) && self.mtime == mtime && mtime.is_some() {
            return self.data.clone();
        }
        let mut data = serde_json::json!({});
        if mtime.is_some()
            && let Ok(raw) = fs::read_to_string(path)
            && let Ok(parsed) = serde_json::from_str::<Value>(&raw)
            && parsed.is_object()
        {
            data = parsed;
        }
        self.path = Some(path.to_path_buf());
        self.mtime = mtime;
        self.data = data.clone();
        data
    }

    /// Write JSON object atomically and refresh the mtime cache.
    pub fn save(&mut self, path: &Path, data: Value) -> Result<()> {
        write_json(path, &data, true)?;
        let mtime = fs::metadata(path).ok().and_then(|m| m.modified().ok());
        self.path = Some(path.to_path_buf());
        self.mtime = mtime;
        self.data = data;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn atomic_write_replaces_and_leaves_no_tmp() {
        let dir = std::env::temp_dir().join(format!("zenith-fsutil-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let target = dir.join("config.json");
        write_json(&target, &serde_json::json!({"ok": 1}), true).unwrap();
        write_json(&target, &serde_json::json!({"ok": 2}), false).unwrap();
        let got = fs::read_to_string(&target).unwrap();
        assert_eq!(got, "{\"ok\":2}");
        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(std::result::Result::ok)
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty());
        let _ = fs::remove_dir_all(&dir);
    }
}
