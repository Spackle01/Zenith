//! Safe UTF-8 / UTF-16 text utilities matching Zenith's Node behavior without surrogate splits.

use regex::Regex;
use std::path::Path;
use std::sync::LazyLock;

static WS_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\s+").expect("valid whitespace regex"));
static SLUG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[^a-z0-9]+").expect("valid slug regex"));
static SHOWN_VER_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)-([a-z])").expect("valid version regex"));

/// Collapse whitespace, trim ends, and truncate cleanly to `max_chars` with `…` when exceeded.
pub fn one_line(input: &str, max_chars: Option<usize>) -> String {
    let collapsed = WS_RE.replace_all(input, " ");
    let s = collapsed.trim();
    match max_chars {
        Some(n) if n > 0 && s.chars().count() > n => {
            let mut prefix: String = s.chars().take(n.saturating_sub(1)).collect();
            while prefix.ends_with(char::is_whitespace) {
                prefix.pop();
            }
            prefix.push('…');
            prefix
        }
        _ => s.to_string(),
    }
}

/// Truncate to `max_chars` without collapsing whitespace, appending `…` if truncated.
pub fn clip(input: &str, max_chars: usize) -> String {
    if input.chars().count() <= max_chars {
        return input.to_string();
    }
    let mut out: String = input.chars().take(max_chars).collect();
    out.push('…');
    out
}

/// Collapse whitespace and hard-cut to `max_chars` without ellipsis.
pub fn squash(input: &str, max_chars: usize) -> String {
    let collapsed = WS_RE.replace_all(input, " ");
    collapsed.trim().chars().take(max_chars).collect()
}

/// Normalize to lowercase ASCII slug (`[a-z0-9-]+`).
pub fn slug(input: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let replaced = SLUG_RE.replace_all(&lower, "-");
    replaced.trim_matches('-').to_string()
}

/// Strip folder prefix and trailing `.md` (case-insensitive) from a relative note path.
pub fn name_of(rel: &str) -> String {
    let base = rel.rsplit('/').next().unwrap_or(rel);
    if base.len() >= 3 && base.as_bytes()[base.len() - 3..].eq_ignore_ascii_case(b".md") {
        base[..base.len() - 3].to_string()
    } else {
        base.to_string()
    }
}

/// Render human-facing Zenith version (`0.0.33-a` -> `0.0.33a`).
pub fn shown_version(version: &str) -> String {
    SHOWN_VER_RE.replace(version, "$1").into_owned()
}

/// Decode UTF-8 (with optional BOM) or UTF-16 LE/BE with BOM; return `None` for binary data.
pub fn decode_text(bytes: &[u8]) -> Option<String> {
    if bytes.is_empty() {
        return Some(String::new());
    }
    if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
        let pairs = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]));
        return Some(String::from_utf16_lossy(&pairs.collect::<Vec<_>>()));
    }
    if bytes.len() >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF {
        let pairs = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]));
        return Some(String::from_utf16_lossy(&pairs.collect::<Vec<_>>()));
    }
    let probe_len = bytes.len().min(8000);
    if bytes[..probe_len].contains(&0) {
        return None;
    }
    let text = String::from_utf8_lossy(bytes);
    let clean = text.strip_prefix('\u{FEFF}').unwrap_or(&text);
    Some(clean.to_string())
}

/// Return true if `path` exists and is a directory without following symlinks into errors.
pub fn is_dir(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|m| m.is_dir())
}

/// Safe head slice respecting UTF-8 char boundaries.
pub fn safe_head(s: &str, max_bytes: usize) -> &str {
    if s.len() <= max_bytes {
        return s;
    }
    let mut idx = max_bytes;
    while idx > 0 && !s.is_char_boundary(idx) {
        idx -= 1;
    }
    &s[..idx]
}

/// Safe tail slice respecting UTF-8 char boundaries.
pub fn safe_tail(s: &str, max_bytes: usize) -> &str {
    if s.len() <= max_bytes {
        return s;
    }
    let mut idx = s.len() - max_bytes;
    while idx < s.len() && !s.is_char_boundary(idx) {
        idx += 1;
    }
    &s[idx..]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handles_one_line_clip_slug_and_bom() {
        assert_eq!(one_line("  hello \n\t world  ", Some(20)), "hello world");
        assert_eq!(one_line("hello world", Some(6)), "hello…");
        assert_eq!(clip("abc", 2), "ab…");
        assert_eq!(squash("  a   b  c ", 3), "a b");
        assert_eq!(slug("Linear Precision v2!"), "linear-precision-v2");
        assert_eq!(name_of("Design/Auth Rules.MD"), "Auth Rules");
        assert_eq!(shown_version("0.0.33-a"), "0.0.33a");
        assert_eq!(
            decode_text(&[0xEF, 0xBB, 0xBF, b'h', b'i']).as_deref(),
            Some("hi")
        );
        assert_eq!(
            decode_text(&[0xFF, 0xFE, b'h', 0, b'i', 0]).as_deref(),
            Some("hi")
        );
        assert_eq!(
            decode_text(&[0xFE, 0xFF, 0, b'h', 0, b'i']).as_deref(),
            Some("hi")
        );
        assert_eq!(decode_text(&[0, 1, 2]), None);
    }

    #[test]
    fn char_boundaries_never_split_multibyte() {
        let emoji = "a😀b";
        assert_eq!(safe_head(emoji, 2), "a");
        assert_eq!(safe_tail(emoji, 2), "b");
    }
}
