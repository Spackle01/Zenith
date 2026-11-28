//! API-key / secret detection with UTF-16 code unit indices (`app/renderer/secrets.js`).
//! Implemented without `regex` crate tables to keep `zenith_ui_wasm.wasm` compact.

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct SecretHit {
    pub start: usize,
    pub end: usize,
    pub kind: &'static str,
    pub text: String,
}

fn utf16_offset_at(text: &str, byte_idx: usize) -> usize {
    text[..byte_idx].encode_utf16().count()
}

/// Mask a single extracted secret string matching `secrets.js` `hide()`.
pub fn hide(secret: &str) -> String {
    if secret.is_empty() {
        return String::new();
    }
    if secret.contains("PRIVATE KEY") {
        return "••• private key •••".to_string();
    }
    let chars: Vec<char> = secret.chars().collect();
    if chars.len() <= 10 {
        return "•".repeat(chars.len());
    }
    let head: String = chars[..4].iter().collect();
    let tail: String = chars[chars.len() - 2..].iter().collect();
    format!("{head}••••••{tail}")
}

fn is_tok(b: u8, dash: bool, underscore: bool, dot: bool) -> bool {
    b.is_ascii_alphanumeric()
        || (underscore && b == b'_')
        || (dash && b == b'-')
        || (dot && b == b'.')
}

fn scan_run(
    bytes: &[u8],
    start: usize,
    min_len: usize,
    dash: bool,
    underscore: bool,
) -> Option<usize> {
    let mut k = start;
    while k < bytes.len() && is_tok(bytes[k], dash, underscore, false) {
        k += 1;
    }
    if k - start >= min_len { Some(k) } else { None }
}

fn is_word_boundary_before(bytes: &[u8], i: usize) -> bool {
    i == 0
        || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_' || bytes[i - 1] == b'-')
}

fn scan_pem(text: &str, start: usize) -> Option<usize> {
    if !text.is_char_boundary(start) || !text.as_bytes()[start..].starts_with(b"-----BEGIN ") {
        return None;
    }
    let rest = &text[start..];
    let header_end = rest.find("PRIVATE KEY-----")?;
    let after_header = &rest[header_end + "PRIVATE KEY-----".len()..];
    // Validate header only contains uppercase ASCII / spaces between BEGIN and PRIVATE KEY
    let label = &rest["-----BEGIN ".len()..header_end];
    if !label.bytes().all(|b| b.is_ascii_uppercase() || b == b' ') {
        return None;
    }
    if let Some(end_idx) = after_header.find("-----END ") {
        let tail = &after_header[end_idx + "-----END ".len()..];
        if let Some(pk_end) = tail.find("PRIVATE KEY-----") {
            return Some(
                start
                    + header_end
                    + "PRIVATE KEY-----".len()
                    + end_idx
                    + "-----END ".len()
                    + pk_end
                    + "PRIVATE KEY-----".len(),
            );
        }
    }
    Some(text.len())
}

fn scan_jwt(bytes: &[u8], start: usize) -> Option<usize> {
    if !is_word_boundary_before(bytes, start) || !bytes[start..].starts_with(b"eyJ") {
        return None;
    }
    let is_b64u = |b: u8| b.is_ascii_alphanumeric() || b == b'_' || b == b'-';
    let mut k = start;
    while k < bytes.len() && is_b64u(bytes[k]) {
        k += 1;
    }
    if k - start < 8 || k >= bytes.len() || bytes[k] != b'.' {
        return None;
    }
    k += 1;
    let p2 = k;
    while k < bytes.len() && is_b64u(bytes[k]) {
        k += 1;
    }
    if k - p2 < 8 || k >= bytes.len() || bytes[k] != b'.' {
        return None;
    }
    k += 1;
    let p3 = k;
    while k < bytes.len() && is_b64u(bytes[k]) {
        k += 1;
    }
    if k - p3 >= 10 { Some(k) } else { None }
}

fn scan_conn_pw(bytes: &[u8], hits: &mut Vec<(usize, usize, &'static str)>) {
    // Scheme://user:PASS@host
    let mut i = 0usize;
    while i + 5 < bytes.len() {
        if bytes[i..].starts_with(b"://") {
            let mut k = i + 3;
            while k < bytes.len()
                && !matches!(
                    bytes[k],
                    b':' | b'@' | b'/' | b'?' | b'#' | b' ' | b'\n' | b'\r'
                )
            {
                k += 1;
            }
            if k > i + 3 && k < bytes.len() && bytes[k] == b':' {
                let pass_start = k + 1;
                let mut m = pass_start;
                while m < bytes.len()
                    && !matches!(
                        bytes[m],
                        b'@' | b'/' | b'?' | b'#' | b' ' | b'\n' | b'\r' | b'"' | b'\''
                    )
                {
                    m += 1;
                }
                if m < bytes.len() && bytes[m] == b'@' && m - pass_start >= 4 {
                    hits.push((pass_start, m, "Password"));
                }
                i = m;
                continue;
            }
        }
        i += 1;
    }
}

fn match_known_at(text: &str, bytes: &[u8], i: usize) -> Option<(usize, &'static str)> {
    if let Some(end) = scan_pem(text, i) {
        return Some((end, "Private key"));
    }
    if !is_word_boundary_before(bytes, i) {
        return None;
    }
    let rest = &bytes[i..];
    if rest.starts_with(b"sk_live_") || rest.starts_with(b"sk_test_") {
        return scan_run(bytes, i + 8, 16, false, true).map(|e| (e, "API key"));
    }
    if rest.starts_with(b"sk-ant-") {
        return scan_run(bytes, i + 7, 16, true, true).map(|e| (e, "API key"));
    }
    if rest.starts_with(b"sk-") {
        return scan_run(bytes, i + 3, 16, true, true).map(|e| (e, "API key"));
    }
    if rest.len() >= 4
        && rest[..2].eq_ignore_ascii_case(b"gh")
        && matches!(rest[2], b'p' | b'o' | b'u' | b's' | b'r')
        && rest[3] == b'_'
    {
        return scan_run(bytes, i + 4, 20, false, true).map(|e| (e, "GitHub token"));
    }
    if rest.starts_with(b"github_pat_") {
        return scan_run(bytes, i + 11, 20, false, true).map(|e| (e, "GitHub token"));
    }
    if rest.len() >= 5
        && rest.starts_with(b"xox")
        && matches!(rest[3], b'b' | b'a' | b'p' | b'r' | b's')
        && rest[4] == b'-'
    {
        return scan_run(bytes, i + 5, 16, true, true).map(|e| (e, "Slack token"));
    }
    if rest.len() >= 20 && rest.starts_with(b"AKIA") {
        let ok_body = bytes[i + 4..i + 20]
            .iter()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit());
        if ok_body && (i + 20 == bytes.len() || !bytes[i + 20].is_ascii_alphanumeric()) {
            return Some((i + 20, "AWS key"));
        }
    }
    if rest.starts_with(b"AIza") {
        return scan_run(bytes, i + 4, 30, true, true).map(|e| (e, "API key"));
    }
    if rest.starts_with(b"glpat-") {
        return scan_run(bytes, i + 6, 16, true, true).map(|e| (e, "API key"));
    }
    if rest.starts_with(b"npm_") {
        return scan_run(bytes, i + 4, 20, false, false).map(|e| (e, "API key"));
    }
    if let Some(end) = scan_jwt(bytes, i) {
        return Some((end, "JSON web token"));
    }
    if rest.len() >= 7
        && rest[..6].eq_ignore_ascii_case(b"bearer")
        && (rest[6] == b' ' || rest[6] == b'\t')
    {
        let mut k = i + 6;
        while k < bytes.len() && (bytes[k] == b' ' || bytes[k] == b'\t') {
            k += 1;
        }
        let val_start = k;
        while k < bytes.len()
            && (bytes[k].is_ascii_alphanumeric()
                || matches!(bytes[k], b'.' | b'_' | b'-' | b'+' | b'/' | b'='))
        {
            k += 1;
        }
        if k - val_start >= 16 {
            // Skip ahead to `val_start` instead of `k` so specific token matchers can refine overlaps cleanly;
            // handled in loop when needed. Return sentinel here:
            return Some((k, "Bearer token"));
        }
    }
    None
}

fn scan_known(text: &str) -> Vec<(usize, usize, &'static str)> {
    let bytes = text.as_bytes();
    let len = bytes.len();
    let mut hits = Vec::new();
    let mut i = 0usize;
    while i < len {
        if !bytes[i].is_ascii() {
            i += 1;
            continue;
        }
        if let Some((end, kind)) = match_known_at(text, bytes, i) {
            if kind == "Bearer token" {
                let mut vs = i + 6;
                while vs < len && (bytes[vs] == b' ' || bytes[vs] == b'\t') {
                    vs += 1;
                }
                hits.push((vs, end, kind));
                i = vs;
                continue;
            }
            hits.push((i, end, kind));
            i = end;
            continue;
        }
        i += 1;
    }
    scan_conn_pw(bytes, &mut hits);
    hits
}

fn scan_assignments(text: &str, hits: &mut Vec<(usize, usize, &'static str)>) {
    let bytes = text.as_bytes();
    let len = bytes.len();
    let mut i = 0usize;
    while i < len {
        if (i > 0 && (bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_'))
            || !(bytes[i].is_ascii_alphabetic() || bytes[i] == b'_')
        {
            i += 1;
            continue;
        }
        let mut end_ident = i + 1;
        while end_ident < len
            && (bytes[end_ident].is_ascii_alphanumeric()
                || matches!(bytes[end_ident], b'_' | b'.' | b'-'))
        {
            end_ident += 1;
        }
        let ident = text[i..end_ident].to_ascii_lowercase();
        let kind_opt = if ident.ends_with("password") || ident.ends_with("passwd") {
            Some("Password")
        } else if ident.ends_with("apikey")
            || ident.ends_with("api_key")
            || ident.ends_with("secret")
            || ident.ends_with("token")
        {
            Some("Secret")
        } else {
            None
        };
        let Some(kind) = kind_opt else {
            i = end_ident;
            continue;
        };
        let mut k = end_ident;
        // Skip optional closing quote in JSON `"client_secret": "..."`
        if k < len && (bytes[k] == b'"' || bytes[k] == b'\'') {
            k += 1;
        }
        while k < len && (bytes[k] == b' ' || bytes[k] == b'\t') {
            k += 1;
        }
        if k >= len || (bytes[k] != b':' && bytes[k] != b'=') {
            i = end_ident;
            continue;
        }
        k += 1;
        while k < len && (bytes[k] == b' ' || bytes[k] == b'\t') {
            k += 1;
        }
        let mut quoted = false;
        if k < len && (bytes[k] == b'"' || bytes[k] == b'\'') {
            quoted = true;
            k += 1;
        }
        let val_start = k;
        while k < len
            && (bytes[k].is_ascii_alphanumeric()
                || matches!(bytes[k], b'.' | b'_' | b'+' | b'/' | b'=' | b'-'))
        {
            k += 1;
        }
        let val_len = k - val_start;
        let _ = quoted;
        if val_len >= 8 {
            hits.push((val_start, k, kind));
            i = k;
        } else {
            i = end_ident;
        }
    }
}

fn collect_byte_hits(text: &str) -> Vec<(usize, usize, &'static str)> {
    if text.len() < 12 {
        return Vec::new();
    }
    let mut hits = scan_known(text);
    scan_assignments(text, &mut hits);
    // Merge/deduplicate overlaps: keep earlier/higher-specificity known hit (non-"Bearer token" beats "Bearer token" on identical span!)
    hits.sort_by_key(|h| (h.0, std::cmp::Reverse(h.1 - h.0)));
    let mut out: Vec<(usize, usize, &'static str)> = Vec::new();
    for h in hits {
        if let Some(prev) = out.last_mut()
            && h.0 < prev.1
        {
            // Same start/end: prefer specific key kind over generic Bearer/Secret
            if h.0 == prev.0 && h.1 == prev.1 && prev.2 == "Bearer token" {
                *prev = h;
            }
            continue;
        }
        out.push(h);
    }
    out
}

/// Find secrets in `text` returning UTF-16 `start` / `end` code-unit indices.
pub fn find(text: &str) -> Vec<SecretHit> {
    collect_byte_hits(text)
        .into_iter()
        .map(|(s, e, kind)| SecretHit {
            start: utf16_offset_at(text, s),
            end: utf16_offset_at(text, e),
            kind,
            text: text[s..e].to_string(),
        })
        .collect()
}

pub fn mask(text: &str) -> String {
    let byte_hits = collect_byte_hits(text);
    if byte_hits.is_empty() {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    let mut cur = 0usize;
    for (s, e, _) in byte_hits {
        if s < cur {
            continue;
        }
        out.push_str(&text[cur..s]);
        out.push_str(&hide(&text[s..e]));
        cur = e;
    }
    out.push_str(&text[cur..]);
    out
}
