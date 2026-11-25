//! CLI detection, path tables, login output parsers, and model list parsers matching `app/clis.cjs`.

use regex::Regex;
use serde_json::{Value, json};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

static VERSION_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(\d+\.\d+\.\d+[\w.+-]*)").expect("version re"));
static LOGGED_IN_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)logged in").expect("logged in re"));
static NOT_LOGGED_IN_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)not logged in").expect("not logged in re"));

pub fn cli_ids() -> &'static [&'static str] {
    &["claude-code", "codex", "agy"]
}

pub fn binary_name(id: &str) -> Option<&'static str> {
    match id {
        "claude-code" => Some("claude"),
        "codex" => Some("codex"),
        "agy" => Some("agy"),
        _ => None,
    }
}

pub fn known_paths(id: &str, is_windows: bool, home: &str, app_data: &str, local_app_data: &str) -> Vec<String> {
    let join = |parts: &[&str]| -> String {
        let mut pb = PathBuf::new();
        for p in parts {
            pb.push(p);
        }
        pb.to_string_lossy().into_owned()
    };
    match (id, is_windows) {
        ("claude-code", true) => vec![
            join(&[home, ".local", "bin", "claude.exe"]),
            join(&[app_data, "npm", "claude.cmd"]),
            join(&[local_app_data, "Programs", "claude", "claude.exe"]),
        ],
        ("claude-code", false) => vec![
            join(&[home, ".local", "bin", "claude"]),
            join(&[home, ".claude", "local", "claude"]),
            "/usr/local/bin/claude".to_string(),
            "/opt/homebrew/bin/claude".to_string(),
        ],
        ("codex", true) => vec![
            join(&[app_data, "npm", "codex.cmd"]),
            join(&[home, ".local", "bin", "codex.exe"]),
            join(&[local_app_data, "Programs", "codex", "codex.exe"]),
        ],
        ("codex", false) => vec![
            join(&[home, ".local", "bin", "codex"]),
            "/usr/local/bin/codex".to_string(),
            "/opt/homebrew/bin/codex".to_string(),
        ],
        ("agy", true) => vec![
            join(&[local_app_data, "agy", "bin", "agy.exe"]),
            join(&[home, ".local", "bin", "agy.exe"]),
        ],
        ("agy", false) => vec![
            join(&[home, ".local", "bin", "agy"]),
            "/usr/local/bin/agy".to_string(),
            "/opt/homebrew/bin/agy".to_string(),
        ],
        _ => Vec::new(),
    }
}

pub fn parse_version(text: &str) -> Option<String> {
    VERSION_RE
        .captures(text)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
}

pub fn parse_which_output(stdout: &str, is_windows: bool) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for line in stdout.lines() {
        let p = line.trim();
        if p.is_empty() {
            continue;
        }
        if is_windows {
            let ok = std::path::Path::new(p)
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("exe") || e.eq_ignore_ascii_case("cmd"));
            if !ok {
                continue;
            }
        }
        let key = p.to_ascii_lowercase();
        if seen.insert(key) {
            out.push(p.to_string());
        }
    }
    out
}

pub fn parse_logged_in(id: &str, code: i32, stdout: &str) -> bool {
    match id {
        "claude-code" => {
            let Some(idx) = stdout.find('{') else {
                return false;
            };
            serde_json::from_str::<Value>(&stdout[idx..])
                .ok()
                .and_then(|v| v.get("loggedIn").and_then(Value::as_bool))
                == Some(true)
        }
        "codex" => code == 0 && LOGGED_IN_RE.is_match(stdout) && !NOT_LOGGED_IN_RE.is_match(stdout),
        _ => false,
    }
}

pub fn claude_models() -> Vec<Value> {
    vec![
        json!({ "id": "fable", "name": "Fable" }),
        json!({ "id": "opus", "name": "Opus" }),
        json!({ "id": "sonnet", "name": "Sonnet" }),
        json!({ "id": "haiku", "name": "Haiku" }),
    ]
}

pub fn parse_codex_models(stdout: &str) -> Vec<Value> {
    let Some(idx) = stdout.find('{') else {
        return Vec::new();
    };
    let Ok(parsed) = serde_json::from_str::<Value>(&stdout[idx..]) else {
        return Vec::new();
    };
    let Some(raw) = parsed.get("models").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut items: Vec<&Value> = raw
        .iter()
        .filter(|m| {
            m.get("slug").and_then(Value::as_str).is_some_and(|s| !s.is_empty())
                && m.get("visibility").and_then(Value::as_str) == Some("list")
        })
        .collect();
    items.sort_by_key(|m| m.get("priority").and_then(Value::as_i64).unwrap_or(99));
    items
        .into_iter()
        .map(|m| {
            let slug = m["slug"].as_str().unwrap_or("");
            let name = m["display_name"].as_str().filter(|s| !s.is_empty()).unwrap_or(slug);
            let description = m["description"].as_str().unwrap_or("");
            let efforts: Value = match m.get("supported_reasoning_levels").and_then(Value::as_array) {
                Some(arr) => Value::Array(
                    arr.iter()
                        .filter_map(|l| l.get("effort").and_then(Value::as_str).map(|s| json!(s)))
                        .collect(),
                ),
                None => Value::Null,
            };
            json!({
                "id": slug,
                "name": name,
                "description": description,
                "efforts": efforts,
            })
        })
        .collect()
}

pub fn build_cli_list(
    stored: &Value,
    file_ok: &Value,
    live: &Value,
) -> Vec<Value> {
    cli_ids()
        .iter()
        .map(|&id| {
            let e = stored.get(id);
            let p = e.and_then(|v| v.get("path")).and_then(Value::as_str).unwrap_or("");
            let exists = !p.is_empty() && file_ok.get(p).and_then(Value::as_bool) == Some(true);
            let live_ok = live.get(id).and_then(Value::as_bool) != Some(false);
            let connected = exists && live_ok;
            let version = if connected {
                e.and_then(|v| v.get("version"))
                    .and_then(Value::as_str)
                    .map_or(Value::Null, |s| json!(s))
            } else {
                Value::Null
            };
            json!({ "id": id, "connected": connected, "version": version })
        })
        .collect()
}

/// Prepare OS-safe command + args for invoking a CLI binary (`.cmd`/`.bat` shims via `cmd.exe` on Windows).
#[must_use]
pub fn build_spawn_cmd(bin: &str, args: &[String], is_windows: bool, comspec: &str) -> Value {
    let is_batch = bin.len() >= 4
        && (bin.eq_ignore_ascii_case(&format!("{}.cmd", &bin[..bin.len() - 4]))
            || bin.eq_ignore_ascii_case(&format!("{}.bat", &bin[..bin.len() - 4])));
    if is_windows && is_batch {
        let mut quoted = Vec::with_capacity(args.len() + 1);
        quoted.push(format!("\"{bin}\""));
        for a in args {
            quoted.push(a.clone());
        }
        let line = format!("\"{}\"", quoted.join(" "));
        let shell = if comspec.is_empty() { "cmd.exe" } else { comspec };
        json!({
            "cmd": shell,
            "argv": ["/d", "/s", "/c", line],
            "verbatim": true,
        })
    } else {
        json!({
            "cmd": bin,
            "argv": args,
            "verbatim": false,
        })
    }
}

/// Filter and deduplicate CLI path candidates case-insensitively while excluding temporary directories.
#[must_use]
pub fn filter_candidates(known: &[String], on_path: &[String], tmp_dir: &str) -> Vec<String> {
    let mut seen = std::collections::BTreeSet::new();
    let tmp_low = Path::new(tmp_dir).to_string_lossy().to_ascii_lowercase();
    let mut out = Vec::new();
    for cand in known.iter().chain(on_path.iter()) {
        let k = cand.to_ascii_lowercase();
        if !seen.insert(k) {
            continue;
        }
        let Ok(canon) = std::fs::canonicalize(Path::new(cand)) else {
            continue;
        };
        if !canon.is_file() {
            continue;
        }
        let c_str = canon.to_string_lossy();
        let clean = c_str.strip_prefix(r"\\?\").unwrap_or(&c_str);
        if !tmp_low.is_empty() && clean.to_ascii_lowercase().starts_with(&tmp_low) {
            continue;
        }
        out.push(cand.clone());
    }
    out
}
