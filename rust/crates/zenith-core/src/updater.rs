//! GitHub release version comparison & Windows installer selection for `app/updater.cjs`.

use regex::Regex;
use serde_json::{Value, json};
use std::sync::LazyLock;

const MAX_NOTES: usize = 4000;

static VER_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(\d+)\.(\d+)\.(\d+)(?:[-._]?([0-9A-Za-z][0-9A-Za-z.-]*))?$")
        .expect("version regex")
});
static PRE_TOK_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\d+|[A-Za-z]+").expect("prerelease token regex"));
static SHA256_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^sha256:([0-9a-f]{64})$").expect("sha256 regex"));
static EXE_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\.exe$").expect("exe regex"));
static SKIP_EXE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)portable|uninstall").expect("skip exe regex"));
static SETUP_EXE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)setup|install").expect("setup exe regex"));

/// Parsed semver-like release version.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedVersion {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub pre: String,
    pub text: String,
}

impl ParsedVersion {
    /// Convert to JSON object matching `app/updater.cjs` `parseVersion` output.
    #[must_use]
    pub fn to_value(&self) -> Value {
        json!({
            "major": self.major,
            "minor": self.minor,
            "patch": self.patch,
            "pre": self.pre,
            "text": self.text,
        })
    }
}

/// Parse `"v0.0.9a"`, `"0.0.9-a"`, or `"1.2.3"` into structured fields.
pub fn parse_version(input: &str) -> Option<ParsedVersion> {
    let trimmed = input.trim();
    let no_v = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    let no_build = no_v.split('+').next().unwrap_or("");
    let caps = VER_RE.captures(no_build)?;
    let major = caps.get(1)?.as_str().parse::<u64>().ok()?;
    let minor = caps.get(2)?.as_str().parse::<u64>().ok()?;
    let patch = caps.get(3)?.as_str().parse::<u64>().ok()?;
    let pre = caps.get(4).map_or("", |m| m.as_str()).to_string();
    let text = if pre.is_empty() {
        format!("{major}.{minor}.{patch}")
    } else {
        format!("{major}.{minor}.{patch}-{pre}")
    };
    Some(ParsedVersion {
        major,
        minor,
        patch,
        pre,
        text,
    })
}

fn compare_pre(a: &str, b: &str) -> i32 {
    if a == b {
        return 0;
    }
    if a.is_empty() {
        return 1;
    }
    if b.is_empty() {
        return -1;
    }
    let ta: Vec<&str> = PRE_TOK_RE.find_iter(a).map(|m| m.as_str()).collect();
    let tb: Vec<&str> = PRE_TOK_RE.find_iter(b).map(|m| m.as_str()).collect();
    for i in 0..ta.len().max(tb.len()) {
        let Some(&x) = ta.get(i) else {
            return -1;
        };
        let Some(&y) = tb.get(i) else {
            return 1;
        };
        let nx = x.as_bytes().first().is_some_and(u8::is_ascii_digit);
        let ny = y.as_bytes().first().is_some_and(u8::is_ascii_digit);
        if nx && ny {
            let xv = x.parse::<u128>().unwrap_or(0);
            let yv = y.parse::<u128>().unwrap_or(0);
            if xv != yv {
                return if xv < yv { -1 } else { 1 };
            }
        } else if nx != ny {
            return if nx { -1 } else { 1 };
        } else {
            let lx = x.to_ascii_lowercase();
            let ly = y.to_ascii_lowercase();
            if lx != ly {
                return if lx < ly { -1 } else { 1 };
            }
        }
    }
    0
}

/// Compare two version strings: `-1`, `0`, or `1` (`0` when either is invalid).
pub fn compare_versions(a: &str, b: &str) -> i32 {
    let (Some(x), Some(y)) = (parse_version(a), parse_version(b)) else {
        return 0;
    };
    if x.major != y.major {
        return if x.major < y.major { -1 } else { 1 };
    }
    if x.minor != y.minor {
        return if x.minor < y.minor { -1 } else { 1 };
    }
    if x.patch != y.patch {
        return if x.patch < y.patch { -1 } else { 1 };
    }
    compare_pre(&x.pre, &y.pre)
}

/// Choose the Windows installer asset from a GitHub release `assets` list.
pub fn pick_asset(assets: &[Value]) -> Option<Value> {
    let exes: Vec<&Value> = assets
        .iter()
        .filter(|a| {
            let name = a.get("name").and_then(Value::as_str).unwrap_or("");
            let url = a
                .get("browser_download_url")
                .and_then(Value::as_str)
                .unwrap_or("");
            !name.is_empty()
                && !url.is_empty()
                && EXE_RE.is_match(name)
                && !SKIP_EXE_RE.is_match(name)
        })
        .collect();
    let picked = exes
        .iter()
        .copied()
        .find(|a| {
            a.get("name")
                .and_then(Value::as_str)
                .is_some_and(|n| SETUP_EXE_RE.is_match(n))
        })
        .or_else(|| exes.first().copied())?;
    let name = picked.get("name").and_then(Value::as_str).unwrap_or("");
    let url = picked
        .get("browser_download_url")
        .and_then(Value::as_str)
        .unwrap_or("");
    let size = picked.get("size").and_then(Value::as_u64).unwrap_or(0);
    let sha256 = picked
        .get("digest")
        .and_then(Value::as_str)
        .and_then(|d| SHA256_RE.captures(d))
        .and_then(|c| c.get(1))
        .map_or_else(String::new, |m| m.as_str().to_ascii_lowercase());
    Some(json!({
        "name": name,
        "size": size,
        "url": url,
        "sha256": sha256,
    }))
}

/// Select the newest non-draft GitHub release carrying a valid Windows `.exe` installer.
pub fn pick_release(list: &[Value]) -> Option<Value> {
    let mut best: Option<(String, Value)> = None;
    for r in list {
        let Some(obj) = r.as_object() else {
            continue;
        };
        if obj.get("draft").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        let tag = obj.get("tag_name").and_then(Value::as_str).unwrap_or("");
        let name = obj.get("name").and_then(Value::as_str).unwrap_or("");
        let Some(v) = parse_version(if tag.is_empty() { name } else { tag }) else {
            continue;
        };
        let assets = obj
            .get("assets")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice);
        let Some(asset) = pick_asset(assets) else {
            continue;
        };
        if let Some((cur_ver, _)) = &best
            && compare_versions(&v.text, cur_ver) <= 0
        {
            continue;
        }
        let notes: String = obj
            .get("body")
            .and_then(Value::as_str)
            .unwrap_or("")
            .chars()
            .take(MAX_NOTES)
            .collect();
        let html_url = obj.get("html_url").and_then(Value::as_str).unwrap_or("");
        let page =
            if html_url.len() >= 19 && html_url[..19].eq_ignore_ascii_case("https://github.com/") {
                html_url
            } else {
                ""
            };
        let rec = json!({
            "tag": tag,
            "version": v.text,
            "notes": notes,
            "page": page,
            "prerelease": obj.get("prerelease").and_then(Value::as_bool) == Some(true),
            "asset": asset,
        });
        best = Some((v.text, rec));
    }
    best.map(|(_, v)| v)
}
