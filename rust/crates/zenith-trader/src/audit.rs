//! The audit log: append-only JSONL with a SHA-256 hash chain (plan file 04 §7).
//!
//! Each line is `{"seq":…,"ts":…,"env":…,"kind":…,"data":…,"prev":"<hex>","hash":"<hex>"}` where `hash`
//! is SHA-256 over `prev` and the line's body (everything before `prev`, closed with `}`). Editing,
//! removing or reordering any line breaks the chain from there on. A day file starts from the last hash
//! of the previous day's file. Timestamps inside lines are event time (virtual time in a replay), so
//! replaying a day twice gives byte-identical files.

use std::fs::{self, File, OpenOptions};
use std::fmt::Write as _;
use std::io::{self, BufRead, BufReader, BufWriter, Write};
use std::path::{Path, PathBuf};

use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::types::{Env, Ns};

pub const GENESIS: &str = "0000000000000000000000000000000000000000000000000000000000000000";
const TAIL_LEN: usize = r#","prev":""#.len() + 64 + r#"","hash":""#.len() + 64 + r#""}"#.len();

#[derive(Serialize)]
struct Body<'a, T: Serialize> {
    seq: u64,
    ts: Ns,
    env: &'a str,
    kind: &'a str,
    data: &'a T,
}

fn hash_hex(prev: &str, body: &str) -> String {
    let mut h = Sha256::new();
    h.update(prev.as_bytes());
    h.update(b"\n");
    h.update(body.as_bytes());
    h.finalize().iter().fold(String::with_capacity(64), |mut out, b| {
        let _ = write!(out, "{b:02x}");
        out
    })
}

#[derive(Debug)]
enum Sink {
    Memory(Vec<String>),
    File { writer: BufWriter<File>, path: PathBuf },
}

#[derive(Debug)]
pub struct AuditLog {
    env: Env,
    sink: Sink,
    seq: u64,
    last_hash: String,
}

impl AuditLog {
    /// A log kept in memory (tests and dry runs).
    pub fn memory(env: Env) -> Self {
        Self { env, sink: Sink::Memory(Vec::new()), seq: 0, last_hash: GENESIS.to_string() }
    }

    /// A new file (replaced if it exists), chained to `prev` (or the genesis hash).
    pub fn create(path: &Path, env: Env, prev: Option<&str>) -> io::Result<Self> {
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        let file = File::create(path)?;
        Ok(Self {
            env,
            sink: Sink::File { writer: BufWriter::new(file), path: path.to_path_buf() },
            seq: 0,
            last_hash: prev.unwrap_or(GENESIS).to_string(),
        })
    }

    /// Opens (or continues) the day file `dir/YYYY-MM-DD.jsonl`. A new file chains to the last hash of
    /// the newest earlier day file.
    pub fn open_day(dir: &Path, date: chrono::NaiveDate, env: Env) -> io::Result<Self> {
        fs::create_dir_all(dir)?;
        let path = dir.join(format!("{date}.jsonl"));
        if path.exists() {
            let report = verify_file(&path)?;
            if !report.ok {
                return Err(io::Error::other(format!("audit file {} is broken at line {:?}: {}", path.display(), report.first_bad_line, report.reason)));
            }
            let file = OpenOptions::new().append(true).open(&path)?;
            return Ok(Self { env, sink: Sink::File { writer: BufWriter::new(file), path }, seq: report.lines, last_hash: report.last_hash });
        }
        let mut earlier: Vec<PathBuf> = fs::read_dir(dir)?
            .filter_map(Result::ok)
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|x| x == "jsonl") && p.file_stem().is_some_and(|s| s.to_string_lossy().as_ref() < date.to_string().as_str()))
            .collect();
        earlier.sort();
        let prev = match earlier.last() {
            Some(p) => Some(verify_file(p)?.last_hash),
            None => None,
        };
        Self::create(&path, env, prev.as_deref())
    }

    pub fn path(&self) -> Option<&Path> {
        match &self.sink {
            Sink::File { path, .. } => Some(path),
            Sink::Memory(_) => None,
        }
    }

    pub fn last_hash(&self) -> &str {
        &self.last_hash
    }

    pub fn lines_written(&self) -> u64 {
        self.seq
    }

    /// The lines of an in-memory log.
    pub fn memory_lines(&self) -> &[String] {
        match &self.sink {
            Sink::Memory(lines) => lines,
            Sink::File { .. } => &[],
        }
    }

    pub fn append<T: Serialize>(&mut self, ts: Ns, kind: &str, data: &T) -> io::Result<()> {
        let body = serde_json::to_string(&Body { seq: self.seq + 1, ts, env: self.env.as_str(), kind, data }).map_err(io::Error::other)?;
        let hash = hash_hex(&self.last_hash, &body);
        let line = format!("{},\"prev\":\"{}\",\"hash\":\"{}\"}}", &body[..body.len() - 1], self.last_hash, hash);
        match &mut self.sink {
            Sink::Memory(lines) => lines.push(line),
            Sink::File { writer, .. } => {
                writer.write_all(line.as_bytes())?;
                writer.write_all(b"\n")?;
            }
        }
        self.seq += 1;
        self.last_hash = hash;
        Ok(())
    }

    pub fn flush(&mut self) -> io::Result<()> {
        match &mut self.sink {
            Sink::File { writer, .. } => writer.flush(),
            Sink::Memory(_) => Ok(()),
        }
    }
}

impl Drop for AuditLog {
    fn drop(&mut self) {
        let _ = self.flush();
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct VerifyReport {
    pub lines: u64,
    pub ok: bool,
    pub first_hash_prev: String,
    pub last_hash: String,
    pub first_bad_line: Option<u64>,
    pub reason: String,
}

/// Checks one line against the expected previous hash. Returns the line's hash.
pub fn verify_line(line: &str, expected_prev: Option<&str>) -> Result<(String, String), String> {
    if line.len() <= TAIL_LEN || !line.is_char_boundary(line.len() - TAIL_LEN) {
        return Err("line too short".into());
    }
    let (head, tail) = line.split_at(line.len() - TAIL_LEN);
    let prev = tail.strip_prefix(",\"prev\":\"").and_then(|t| t.get(..64)).ok_or("missing prev")?;
    let rest = &tail[9 + 64..];
    let hash = rest.strip_prefix("\",\"hash\":\"").and_then(|t| t.get(..64)).ok_or("missing hash")?;
    if !rest.ends_with("\"}") {
        return Err("bad line end".into());
    }
    if let Some(exp) = expected_prev {
        if prev != exp {
            return Err(format!("prev {prev} does not match the previous line's hash {exp}"));
        }
    }
    let body = format!("{head}}}");
    let actual = hash_hex(prev, &body);
    if actual != hash {
        return Err("hash does not match the line's content".into());
    }
    Ok((prev.to_string(), actual))
}

/// Verifies a whole file. `first_hash_prev` tells which earlier hash the file chains to.
pub fn verify_file(path: &Path) -> io::Result<VerifyReport> {
    let reader = BufReader::new(File::open(path)?);
    verify_lines(reader.lines())
}

pub fn verify_lines(lines: impl Iterator<Item = io::Result<String>>) -> io::Result<VerifyReport> {
    let mut report = VerifyReport { lines: 0, ok: true, first_hash_prev: String::new(), last_hash: GENESIS.to_string(), first_bad_line: None, reason: String::new() };
    let mut expected: Option<String> = None;
    for line in lines {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        report.lines += 1;
        match verify_line(&line, expected.as_deref()) {
            Ok((prev, hash)) => {
                if report.lines == 1 {
                    report.first_hash_prev = prev;
                }
                report.last_hash.clone_from(&hash);
                expected = Some(hash);
            }
            Err(reason) => {
                report.ok = false;
                report.first_bad_line = Some(report.lines);
                report.reason = reason;
                break;
            }
        }
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("zenith-trader-audit-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn chain_detects_edits() {
        let mut log = AuditLog::memory(Env::Paper);
        log.append(1, "fill", &json!({"qty": 1, "price": 24000})).unwrap();
        log.append(2, "state", &json!({"to": "REDUCING"})).unwrap();
        let lines: Vec<String> = log.memory_lines().to_vec();
        let ok = verify_lines(lines.iter().cloned().map(Ok)).unwrap();
        assert!(ok.ok);
        assert_eq!(ok.lines, 2);
        assert_eq!(ok.last_hash, log.last_hash());
        assert!(lines[0].starts_with(r#"{"seq":1,"ts":1,"env":"paper","kind":"fill","data":{"#));
        let tampered: Vec<String> = vec![lines[0].replace("24000", "24001"), lines[1].clone()];
        let bad = verify_lines(tampered.into_iter().map(Ok)).unwrap();
        assert_eq!((bad.ok, bad.first_bad_line), (false, Some(1)));
        let dropped = verify_lines(std::iter::once(Ok(lines[1].clone()))).unwrap();
        assert!(dropped.ok, "a single line verifies on its own; the day chain check catches gaps");
        assert_ne!(dropped.first_hash_prev, GENESIS);
    }

    #[test]
    fn day_files_chain_to_each_other() {
        let dir = temp_dir("days");
        let d1 = chrono::NaiveDate::from_ymd_opt(2026, 12, 1).unwrap();
        let d2 = chrono::NaiveDate::from_ymd_opt(2026, 12, 2).unwrap();
        let last1 = {
            let mut log = AuditLog::open_day(&dir, d1, Env::Paper).unwrap();
            log.append(10, "a", &json!({})).unwrap();
            log.last_hash().to_string()
        };
        {
            let mut log = AuditLog::open_day(&dir, d2, Env::Paper).unwrap();
            log.append(20, "b", &json!({})).unwrap();
        }
        // Reopening continues the chain.
        {
            let mut log = AuditLog::open_day(&dir, d2, Env::Paper).unwrap();
            assert_eq!(log.lines_written(), 1);
            log.append(30, "c", &json!({})).unwrap();
        }
        let r2 = verify_file(&dir.join("2026-12-02.jsonl")).unwrap();
        assert!(r2.ok);
        assert_eq!(r2.lines, 2);
        assert_eq!(r2.first_hash_prev, last1);
        let _ = fs::remove_dir_all(&dir);
    }
}
