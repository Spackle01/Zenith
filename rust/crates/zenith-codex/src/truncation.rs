//! Terminal escape stripping & UTF-8 char-safe head/tail output truncation.

use regex::Regex;
use std::sync::LazyLock;
use zenith_core::textutil::{safe_head, safe_tail};

static OSC_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)").expect("valid osc regex"));
static CSI_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\x1b\[[0-9;?]*[ -/]*[@-~]").expect("valid csi regex"));

/// Strip OSC/CSI ANSI escapes and carriage-return spinner overwrites cleanly.
pub fn clean_terminal(raw: &str) -> String {
    let no_osc = OSC_RE.replace_all(raw, "");
    let no_csi = CSI_RE.replace_all(&no_osc, "");
    let lf = no_csi.replace("\r\n", "\n");
    let mut lines = Vec::new();
    for line in lf.split('\n') {
        lines.push(line.rsplit('\r').next().unwrap_or(""));
    }
    lines
        .join("\n")
        .trim_end_matches([' ', '\t', '\r', '\n'])
        .to_string()
}

/// Split `text` preserving `head_bytes` and `tail_bytes` cleanly on UTF-8 char boundaries.
pub fn truncate_head_tail(text: &str, head_bytes: usize, tail_bytes: usize, note: &str) -> String {
    if text.len() <= head_bytes.saturating_add(tail_bytes) {
        return text.to_string();
    }
    let head = safe_head(text, head_bytes);
    let tail = safe_tail(text, tail_bytes);
    format!("{head}{note}{tail}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_ansi_and_progress_overwrites() {
        let raw = "\x1b[31mERROR\x1b[0m\nloading 10%\rloading 100%\n";
        assert_eq!(clean_terminal(raw), "ERROR\nloading 100%");
    }
}
