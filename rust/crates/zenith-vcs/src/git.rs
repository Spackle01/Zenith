//! Safe argv-only Git helper matching `app/git.cjs`.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::process::Command;

const MAX_DIFF: usize = 24_000;

/// Git commit log entry.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitCommit {
    pub hash: String,
    pub subject: String,
    pub when: String,
}

/// Changed file row inside git status.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitFileEntry {
    pub path: String,
    pub code: String,
    pub label: String,
    pub staged: bool,
    pub unstaged: bool,
}

/// Workspace git repository status response.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_excessive_bools)]
pub struct GitStatus {
    pub ok: bool,
    pub installed: bool,
    pub is_repo: bool,
    #[serde(default)]
    pub branch: String,
    #[serde(default)]
    pub unborn: bool,
    #[serde(default)]
    pub ahead: u32,
    #[serde(default)]
    pub behind: u32,
    pub total: usize,
    #[serde(default)]
    pub staged: usize,
    #[serde(default)]
    pub modified: usize,
    #[serde(default)]
    pub untracked: usize,
    pub files: Vec<GitFileEntry>,
    pub commits: Vec<GitCommit>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

struct GitOut {
    ok: bool,
    not_installed: bool,
    stdout: String,
    stderr: String,
}

fn run_git(root: &Path, args: &[&str]) -> GitOut {
    let out = Command::new("git")
        .arg("-c")
        .arg("core.quotepath=false")
        .args(args)
        .current_dir(root)
        .output();
    match out {
        Ok(o) => GitOut {
            ok: o.status.success(),
            not_installed: false,
            stdout: String::from_utf8_lossy(&o.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&o.stderr).into_owned(),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => GitOut {
            ok: false,
            not_installed: true,
            stdout: String::new(),
            stderr: "Git is not installed.".to_string(),
        },
        Err(e) => GitOut {
            ok: false,
            not_installed: false,
            stdout: String::new(),
            stderr: e.to_string(),
        },
    }
}

fn label_for(x: char, y: char) -> (&'static str, &'static str) {
    if x == '?' && y == '?' {
        return ("?", "Untracked");
    }
    if x == '!' && y == '!' {
        return ("!", "Ignored");
    }
    if x == 'U' || y == 'U' || (x == 'A' && y == 'A') || (x == 'D' && y == 'D') {
        return ("U", "Conflict");
    }
    let c = if x == ' ' { y } else { x };
    match c {
        'A' => ("A", "Added"),
        'D' => ("D", "Deleted"),
        'R' => ("R", "Renamed"),
        'C' => ("C", "Copied"),
        _ => ("M", "Modified"),
    }
}

fn parse_branch(line: &str) -> (String, bool, u32, u32) {
    let mut raw = line.trim_start_matches("##").trim().to_string();
    let mut ahead = 0u32;
    let mut behind = 0u32;
    if let Some(start) = raw.rfind('[')
        && raw.ends_with(']')
    {
        let meta = &raw[start + 1..raw.len() - 1];
        for part in meta.split(',') {
            let p = part.trim();
            if let Some(n) = p.strip_prefix("ahead ") {
                ahead = n.trim().parse().unwrap_or(0);
            } else if let Some(n) = p.strip_prefix("behind ") {
                behind = n.trim().parse().unwrap_or(0);
            }
        }
        raw = raw[..start].trim().to_string();
    }
    if let Some(branch) = raw.strip_prefix("No commits yet on ") {
        return (branch.trim().to_string(), true, ahead, behind);
    }
    let branch = raw
        .split("...")
        .next()
        .unwrap_or("HEAD")
        .replace("HEAD (no branch)", "detached HEAD");
    (
        if branch.trim().is_empty() {
            "HEAD".to_string()
        } else {
            branch.trim().to_string()
        },
        false,
        ahead,
        behind,
    )
}

/// Recent commits log.
pub fn git_log(root: &Path, limit: usize) -> Vec<GitCommit> {
    let n = limit.clamp(1, 20);
    let r = run_git(root, &["log", &format!("-{n}"), "--format=%h%x09%s%x09%cr"]);
    if !r.ok || r.stdout.trim().is_empty() {
        return Vec::new();
    }
    r.stdout
        .replace("\r\n", "\n")
        .trim()
        .lines()
        .filter_map(|line| {
            let mut parts = line.split('\t');
            let hash = parts.next()?.trim().to_string();
            if hash.is_empty() {
                return None;
            }
            let subject = parts.next().unwrap_or("").to_string();
            let when = parts.next().unwrap_or("").to_string();
            Some(GitCommit {
                hash,
                subject,
                when,
            })
        })
        .collect()
}

/// Inspect workspace git repository status.
#[allow(clippy::too_many_lines)]
pub fn status(root: Option<&Path>) -> GitStatus {
    let empty_non_repo = GitStatus {
        ok: true,
        installed: true,
        is_repo: false,
        branch: String::new(),
        unborn: false,
        ahead: 0,
        behind: 0,
        total: 0,
        staged: 0,
        modified: 0,
        untracked: 0,
        files: Vec::new(),
        commits: Vec::new(),
        error: None,
    };
    let Some(root) = root else {
        return empty_non_repo;
    };
    if !root.exists() {
        return empty_non_repo;
    }
    let r = run_git(root, &["status", "--porcelain=v1", "--branch"]);
    if r.not_installed {
        return GitStatus {
            ok: false,
            installed: false,
            error: Some("Git is not installed on this system.".to_string()),
            ..empty_non_repo
        };
    }
    if !r.ok {
        if r.stderr
            .to_ascii_lowercase()
            .contains("not a git repository")
        {
            return empty_non_repo;
        }
        return GitStatus {
            ok: false,
            installed: true,
            error: Some(r.stderr.trim().to_string()),
            ..empty_non_repo
        };
    }

    let norm = r.stdout.replace("\r\n", "\n");
    let mut lines = norm.lines().filter(|l| !l.is_empty()).peekable();
    let (branch, unborn, ahead, behind) = if lines.peek().is_some_and(|l| l.starts_with("##")) {
        parse_branch(lines.next().unwrap_or(""))
    } else {
        ("HEAD".to_string(), false, 0, 0)
    };

    let mut files = Vec::new();
    let mut staged = 0;
    let mut modified = 0;
    let mut untracked = 0;

    for line in lines {
        if line.len() < 4 {
            continue;
        }
        let mut chars = line.chars();
        let x = chars.next().unwrap_or(' ');
        let y = chars.next().unwrap_or(' ');
        let mut p = line[3..].trim().to_string();
        if let Some((_before, after)) = p.rsplit_once(" -> ") {
            p = after.trim().to_string();
        }
        if p.starts_with('"') && p.ends_with('"') && p.len() >= 2 {
            p = p[1..p.len() - 1].to_string();
        }
        let (code, label) = label_for(x, y);
        let is_staged = x != ' ' && x != '?';
        if x == '?' {
            untracked += 1;
        } else {
            if is_staged {
                staged += 1;
            }
            if y != ' ' {
                modified += 1;
            }
        }
        files.push(GitFileEntry {
            path: p,
            code: code.to_string(),
            label: label.to_string(),
            staged: is_staged,
            unstaged: y != ' ' && x != '?',
        });
    }

    let commits = if unborn { Vec::new() } else { git_log(root, 5) };
    let total = files.len();
    files.truncate(200);

    GitStatus {
        ok: true,
        installed: true,
        is_repo: true,
        branch,
        unborn,
        ahead,
        behind,
        total,
        staged,
        modified,
        untracked,
        files,
        commits,
        error: None,
    }
}

/// Initialize a git repository in `root`.
pub fn init(root: Option<&Path>) -> Result<GitStatus, String> {
    let Some(r_path) = root.filter(|p| p.exists()) else {
        return Err("No workspace folder is open.".to_string());
    };
    let res = run_git(r_path, &["init"]);
    if !res.ok {
        return Err(if res.stderr.trim().is_empty() {
            "git init failed.".to_string()
        } else {
            res.stderr.trim().to_string()
        });
    }
    Ok(status(Some(r_path)))
}

/// Generate a readable commit message summary from changed file entries.
pub fn suggest_message(files: &[GitFileEntry]) -> String {
    if files.is_empty() {
        return "Update workspace files".to_string();
    }
    let names: Vec<String> = files
        .iter()
        .take(3)
        .map(|f| {
            Path::new(&f.path)
                .file_name()
                .map_or_else(|| f.path.clone(), |n| n.to_string_lossy().into_owned())
        })
        .collect();
    let all_new = files.iter().all(|f| f.code == "?" || f.code == "A");
    let all_del = files.iter().all(|f| f.code == "D");
    let verb = if all_new {
        "Add"
    } else if all_del {
        "Remove"
    } else {
        "Update"
    };
    let more = if files.len() > 3 {
        format!(" (+{} more)", files.len() - 3)
    } else {
        String::new()
    };
    format!("{verb} {}{more}", names.join(", "))
}

/// Inspect file or repo git diff bounded to `MAX_DIFF`.
pub fn diff(root: Option<&Path>, file_path: &str) -> Result<String, String> {
    let Some(root) = root else {
        return Err("No workspace folder is open.".to_string());
    };
    let mut r = if file_path.is_empty() {
        run_git(root, &["diff", "HEAD"])
    } else {
        run_git(root, &["diff", "HEAD", "--", file_path])
    };
    let low = r.stderr.to_ascii_lowercase();
    if !r.ok && (low.contains("unknown revision") || low.contains("bad revision")) {
        r = if file_path.is_empty() {
            run_git(root, &["diff"])
        } else {
            run_git(root, &["diff", "--", file_path])
        };
    }
    if !r.ok {
        return Err(if r.stderr.trim().is_empty() {
            "Could not read diff.".to_string()
        } else {
            r.stderr.trim().to_string()
        });
    }
    let mut text = r.stdout;
    if text.trim().is_empty()
        && !file_path.is_empty()
        && let Ok(root_c) = fs::canonicalize(root)
    {
        let cand = root.join(file_path);
        if let Ok(cand_c) = fs::canonicalize(&cand)
            && cand_c.starts_with(&root_c)
            && fs::metadata(&cand_c).is_ok_and(|m| m.len() < 100_000)
            && let Ok(raw) = fs::read_to_string(&cand_c)
        {
            text = raw
                .lines()
                .take(120)
                .map(|l| format!("+ {l}"))
                .collect::<Vec<_>>()
                .join("\n");
        }
    }
    if text.chars().count() > MAX_DIFF {
        let head: String = text.chars().take(MAX_DIFF).collect();
        Ok(format!("{head}\n[... truncated]"))
    } else {
        Ok(text)
    }
}

/// Stage changes (unless `staged_only`) and commit with generated fallback message.
pub fn commit(
    root: Option<&Path>,
    message: &str,
    staged_only: bool,
) -> Result<serde_json::Value, String> {
    let st = status(root);
    if !st.ok {
        return Err(st.error.unwrap_or_else(|| "Git status failed.".to_string()));
    }
    if !st.is_repo {
        return Err("This folder is not a Git repository yet.".to_string());
    }
    if st.total == 0 {
        return Err("Working tree is clean; nothing to commit.".to_string());
    }
    let Some(r_path) = root else {
        return Err("No workspace folder is open.".to_string());
    };
    if !staged_only {
        let add = run_git(r_path, &["add", "-A"]);
        if !add.ok {
            return Err(add.stderr.trim().to_string());
        }
    }
    let msg = if message.trim().is_empty() {
        suggest_message(&st.files)
    } else {
        message.trim().to_string()
    };
    let c = run_git(r_path, &["commit", "-m", &msg]);
    if !c.ok {
        let out = format!("{} {}", c.stderr, c.stdout).trim().to_string();
        let low = out.to_ascii_lowercase();
        if low.contains("author identity unknown") || low.contains("please tell me who you are") {
            return Err(
                "Git identity not configured (run git config user.name & user.email).".to_string(),
            );
        }
        return Err(if out.is_empty() {
            "Commit failed.".to_string()
        } else {
            out
        });
    }
    let next = status(Some(r_path));
    let hash = next
        .commits
        .first()
        .map(|cm| cm.hash.clone())
        .unwrap_or_default();
    Ok(serde_json::json!({
        "ok": true,
        "hash": hash,
        "message": msg,
        "committed": st.total,
        "status": next,
    }))
}
