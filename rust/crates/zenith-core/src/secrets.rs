//! Secret detection and masking before logs/history persistence.

use regex::Regex;
use std::sync::LazyLock;

static SECRET_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?x)
        \b(
            sk-[A-Za-z0-9_-]{20,}
          | sk-ant-[A-Za-z0-9_-]{20,}
          | gh[pousr]_[A-Za-z0-9]{30,}
          | AKIA[0-9A-Z]{16}
          | AIza[0-9A-Za-z_-]{35}
          | xox[baprs]-[A-Za-z0-9-]{16,}
        )\b
        | -----BEGIN\s+[A-Z\s]*PRIVATE\s+KEY-----
        ",
    )
    .expect("valid secret regex")
});

/// Return true if `text` contains a known credential or private key marker.
pub fn contains_secret(text: &str) -> bool {
    SECRET_RE.is_match(text)
}

/// Mask known secret tokens in `text`, replacing sensitive sequences with `[REDACTED]`.
pub fn redact_secrets(text: &str) -> String {
    SECRET_RE.replace_all(text, "[REDACTED]").into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_api_keys_and_leaves_clean_text_intact() {
        assert!(!contains_secret("normal message without keys"));
        let sample = "use sk-abcdefghijklmnopqrstuvwxyz0123 here";
        assert!(contains_secret(sample));
        assert_eq!(redact_secrets(sample), "use [REDACTED] here");
    }
}
