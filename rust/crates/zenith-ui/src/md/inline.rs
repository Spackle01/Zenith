//! Inline Markdown + Obsidian inline tokenizer matching `app/renderer/md.js`.

#[derive(Debug, Clone, Copy)]
pub struct InlineCtx<'a> {
    pub workspace: &'a str,
    pub wiki: bool,
    pub obs: bool,
}

pub fn esc_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(ch),
        }
    }
    out
}

pub fn unesc_html(s: &str) -> String {
    s.replace("&quot;", "\"")
        .replace("&gt;", ">")
        .replace("&lt;", "<")
        .replace("&amp;", "&")
}

pub fn is_win_abs(p: &str) -> bool {
    let b = p.as_bytes();
    b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/')
}

pub fn is_abs(p: &str) -> bool {
    is_win_abs(p) || (p.starts_with('/') && !p.starts_with("//"))
}

pub fn has_scheme(p: &str) -> bool {
    if is_win_abs(p) {
        return false;
    }
    let Some(colon) = p.find(':') else {
        return false;
    };
    let head = &p.as_bytes()[..colon];
    !head.is_empty()
        && head[0].is_ascii_alphabetic()
        && head[1..]
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'.' | b'-'))
}

pub fn resolve_path(p: &str, ws: &str) -> String {
    let mut s = p.trim();
    if s.starts_with('<') && s.ends_with('>') && s.len() >= 2 {
        s = &s[1..s.len() - 1];
    }
    if s.is_empty() || is_abs(s) || ws.is_empty() {
        return s.to_string();
    }
    let sep = if ws.contains('\\') { '\\' } else { '/' };
    let mut rel = s;
    if let Some(after_dot) = rel.strip_prefix('.')
        && after_dot.starts_with(['\\', '/'])
    {
        rel = after_dot;
    }
    rel = rel.trim_start_matches(['\\', '/']);
    let replaced: String = rel
        .chars()
        .map(|c| if c == '\\' || c == '/' { sep } else { c })
        .collect();
    let base = ws.trim_end_matches(['\\', '/']);
    format!("{base}{sep}{replaced}")
}

pub fn base_name(p: &str) -> &str {
    let s = p.trim_end_matches(['\\', '/']);
    match s.rfind(['/', '\\']) {
        Some(idx) => &s[idx + 1..],
        None => s,
    }
}

fn is_safe_url(u: &str) -> bool {
    let low = u.to_ascii_lowercase();
    low.starts_with("http:") || low.starts_with("https:") || low.starts_with("mailto:")
}

fn short_url(u: &str) -> String {
    let lower = u.to_ascii_lowercase();
    let stripped = if lower.starts_with("https://") {
        &u[8..]
    } else if lower.starts_with("http://") {
        &u[7..]
    } else {
        u
    };
    let trimmed = stripped.strip_suffix('/').unwrap_or(stripped);
    if trimmed.chars().count() > 46 {
        let head: String = trimmed.chars().take(44).collect();
        format!("{head}\u{2026}")
    } else {
        trimmed.to_string()
    }
}

fn file_chip(raw: &str, label: &str, ws: &str) -> String {
    let p = resolve_path(raw, ws);
    let bn = base_name(&p);
    let name = if !label.is_empty() && !has_scheme(label) {
        label
    } else {
        bn
    };
    let ext = bn
        .rsplit_once('.')
        .map(|(_, e)| e)
        .filter(|e| !e.is_empty() && e.len() <= 5 && e.chars().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or("file");
    let badge: String = ext.chars().take(4).collect::<String>().to_ascii_uppercase();
    format!(
        "<button type=\"button\" class=\"md-file\" data-path=\"{}\" title=\"{} (Shift-click to show in folder)\"><span class=\"md-file-badge\">{}</span><span class=\"md-file-name\">{}</span></button>",
        esc_html(&p),
        esc_html(&p),
        esc_html(&badge),
        esc_html(name)
    )
}

fn render_link(label: &str, raw: &str, ws: &str) -> String {
    let url = unesc_html(raw);
    if url.starts_with('#') {
        return format!("<span class=\"md-ref\">{label}</span>");
    }
    if is_safe_url(&url) {
        return format!(
            "<a class=\"md-a\" href=\"{}\" target=\"_blank\" rel=\"noreferrer noopener\">{label}</a>",
            esc_html(&url)
        );
    }
    if has_scheme(&url) {
        return label.to_string();
    }
    file_chip(&url, &unesc_html(label), ws)
}

fn encode_uri_component(s: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(s.len());
    for &b in s.as_bytes() {
        if b.is_ascii_alphanumeric()
            || matches!(
                b,
                b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')'
            )
        {
            out.push(char::from(b));
        } else {
            out.push('%');
            out.push(char::from(HEX[(b >> 4) as usize]));
            out.push(char::from(HEX[(b & 15) as usize]));
        }
    }
    out
}

fn render_image(alt: &str, raw: &str, ctx: InlineCtx<'_>) -> String {
    let url = unesc_html(raw);
    let low = url.to_ascii_lowercase();
    let src = if low.starts_with("http:")
        || low.starts_with("https:")
        || low.starts_with("data:image/")
    {
        url
    } else {
        format!(
            "zenith://local/?p={}",
            encode_uri_component(&resolve_path(&url, ctx.workspace))
        )
    };
    format!(
        "<img class=\"md-img\" src=\"{}\" alt=\"{}\" loading=\"lazy\" decoding=\"async\">",
        esc_html(&src),
        esc_html(&unesc_html(alt))
    )
}

fn hold_token(held: &mut Vec<String>, html: String) -> String {
    let idx = held.len();
    held.push(html);
    format!("\x01{idx}\x01")
}

fn pass_backticks(s: &str, held: &mut Vec<String>) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    let b = s.as_bytes();
    while i < b.len() {
        if b[i] == b'`'
            && let Some(rel) = s[i + 1..].find(['`', '\n'])
            && b[i + 1 + rel] == b'`'
            && rel > 0
        {
            let code = &s[i + 1..i + 1 + rel];
            out.push_str(&hold_token(
                held,
                format!("<code class=\"md-ic\">{code}</code>"),
            ));
            i += rel + 2;
            continue;
        }
        let ch = s[i..].chars().next().unwrap_or('\0');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn pass_obs_comments(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i..].starts_with("%%") {
            let rest = &s[i + 2..];
            if let Some(rel) = rest.find('\n') {
                if let Some(end) = rest[..rel].find("%%") {
                    i += 2 + end + 2;
                    continue;
                }
            } else if let Some(end) = rest.find("%%") {
                i += 2 + end + 2;
                continue;
            }
        }
        let ch = s[i..].chars().next().unwrap_or('\0');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn pass_wikilinks(s: &str, held: &mut Vec<String>) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        let (bang, start) = if s[i..].starts_with("![[") {
            (true, i + 3)
        } else if s[i..].starts_with("[[") {
            (false, i + 2)
        } else {
            let ch = s[i..].chars().next().unwrap_or('\0');
            out.push(ch);
            i += ch.len_utf8();
            continue;
        };
        let rest = &s[start..];
        let limit = rest.find('\n').unwrap_or(rest.len());
        if let Some(close) = rest[..limit].find("]]") {
            let inner = &rest[..close];
            if !inner.is_empty() && inner.chars().count() <= 160 {
                let text = unesc_html(inner);
                let (target_part, alias) = match text.split_once('|') {
                    Some((a, b)) => (a, Some(b)),
                    None => (text.as_str(), None),
                };
                let target = target_part
                    .split('#')
                    .next()
                    .unwrap_or("")
                    .split('^')
                    .next()
                    .unwrap_or("")
                    .trim();
                let label = if let Some(a) = alias {
                    a.trim().to_string()
                } else {
                    let without_block = text.split('^').next().unwrap_or("").trim();
                    without_block.replacen('#', " > ", 1)
                };
                let shown = if label.is_empty() {
                    target
                } else {
                    label.as_str()
                };
                let cls = if bang {
                    "md-wikilink md-embed"
                } else {
                    "md-wikilink"
                };
                out.push_str(&hold_token(
                    held,
                    format!(
                        "<button type=\"button\" class=\"{cls}\" data-note=\"{}\">{}</button>",
                        esc_html(target),
                        esc_html(shown)
                    ),
                ));
                i = start + close + 2;
                continue;
            }
        }
        let ch = s[i..].chars().next().unwrap_or('\0');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn parse_md_dest(rest: &str) -> Option<(&str, usize)> {
    // Expect `](url)` or `](url &quot;title&quot;)` at start of `rest` (right after `[label]`'s `[`).
    // Here `rest` starts right after `(`.
    let mut url_end = None;
    for (idx, ch) in rest.char_indices() {
        if ch == '(' || ch == ')' || ch.is_ascii_whitespace() {
            if idx == 0 {
                return None;
            }
            url_end = Some(idx);
            break;
        }
    }
    let url_end = url_end?;
    let url = &rest[..url_end];
    let after_url = &rest[url_end..];
    if let Some(after_paren) = after_url.strip_prefix(')') {
        let _ = after_paren;
        return Some((url, url_end + 1));
    }
    // Optional ` &quot;title&quot;`
    let trimmed = after_url.trim_start_matches([' ', '\t']);
    let ws_len = after_url.len() - trimmed.len();
    if ws_len > 0
        && let Some(after_q) = trimmed.strip_prefix("&quot;")
        && let Some(end_q) = after_q.find("&quot;)")
        && !after_q[..end_q].contains('&')
    {
        return Some((url, url_end + ws_len + 6 + end_q + 7));
    }
    None
}

fn pass_md_links_and_images(
    s: &str,
    is_img: bool,
    held: &mut Vec<String>,
    ctx: InlineCtx<'_>,
) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    let prefix = if is_img { "![" } else { "[" };
    while i < s.len() {
        if s[i..].starts_with(prefix) {
            let label_start = i + prefix.len();
            if let Some(close_br) = s[label_start..].find(']') {
                let label = &s[label_start..label_start + close_br];
                if s[label_start + close_br + 1..].starts_with('(') {
                    let paren_start = label_start + close_br + 2;
                    if let Some((url, consumed)) = parse_md_dest(&s[paren_start..]) {
                        let html = if is_img {
                            render_image(label, url, ctx)
                        } else {
                            render_link(label, url, ctx.workspace)
                        };
                        out.push_str(&hold_token(held, html));
                        i = paren_start + consumed;
                        continue;
                    }
                }
            }
        }
        let ch = s[i..].chars().next().unwrap_or('\0');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn pass_autolinks(s: &str, held: &mut Vec<String>, ctx: InlineCtx<'_>) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i..].starts_with("&lt;") {
            let body = &s[i + 4..];
            let low = body.to_ascii_lowercase();
            if (low.starts_with("http:") || low.starts_with("https:") || low.starts_with("mailto:"))
                && let Some(gt) = body.find("&gt;")
            {
                let url = &body[..gt];
                if !url.chars().any(char::is_whitespace)
                    && !url.contains('&')
                    && !url.contains('<')
                    && !url.contains('>')
                {
                    out.push_str(&hold_token(
                        held,
                        render_link(&esc_html(url), url, ctx.workspace),
                    ));
                    i += 4 + gt + 4;
                    continue;
                }
            }
        }
        let ch = s[i..].chars().next().unwrap_or('\0');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn pass_bare_urls(s: &str, held: &mut Vec<String>, ctx: InlineCtx<'_>) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        let prev_ok = if i == 0 {
            true
        } else {
            s[..i]
                .chars()
                .next_back()
                .is_some_and(|c| c.is_whitespace() || c == '(')
        };
        let rest_low = s
            .get(i..i + 8)
            .map_or_else(String::new, str::to_ascii_lowercase);
        if prev_ok && (rest_low.starts_with("http://") || rest_low.starts_with("https://")) {
            let mut end = s[i..].len();
            for (idx, ch) in s[i..].char_indices() {
                if ch.is_whitespace() || ch == '\x01' || ch == '<' || ch == '>' || ch == '"' {
                    end = idx;
                    break;
                }
            }
            let full = &s[i..i + end];
            let trimmed = full.trim_end_matches(['.', ',', ';', ':', '!', '?', ')', ']']);
            if !trimmed.is_empty() && trimmed.len() > "http://".len() {
                let tail = &full[trimmed.len()..];
                out.push_str(&hold_token(
                    held,
                    render_link(&short_url(trimmed), trimmed, ctx.workspace),
                ));
                out.push_str(tail);
                i += end;
                continue;
            }
        }
        let ch = s[i..].chars().next().unwrap_or('\0');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn replace_br_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i..].len() >= 10
            && s.get(i..i + 6)
                .is_some_and(|p| p.eq_ignore_ascii_case("&lt;br"))
        {
            let mut k = i + 6;
            while k < s.len() && matches!(s.as_bytes()[k], b' ' | b'\t') {
                k += 1;
            }
            if k < s.len() && s.as_bytes()[k] == b'/' {
                k += 1;
            }
            if s[k..].starts_with("&gt;") {
                out.push('\n');
                i = k + 4;
                continue;
            }
        }
        let ch = s[i..].chars().next().unwrap_or('\0');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn replace_delim_inline(
    s: &str,
    open: &str,
    close: &str,
    tag_open: &str,
    tag_close: &str,
    allow_newline: bool,
) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i..].starts_with(open) {
            let body_start = i + open.len();
            let mut cur = body_start;
            let mut matched = None;
            while cur < s.len() {
                if s[cur..].starts_with("\n\n") || (!allow_newline && s[cur..].starts_with('\n')) {
                    break;
                }
                if s[cur..].starts_with(close) && cur > body_start {
                    matched = Some(cur);
                    break;
                }
                let ch = s[cur..].chars().next().unwrap_or('\0');
                cur += ch.len_utf8();
            }
            if let Some(end) = matched {
                out.push_str(tag_open);
                out.push_str(&s[body_start..end]);
                out.push_str(tag_close);
                i = end + close.len();
                continue;
            }
        }
        let ch = s[i..].chars().next().unwrap_or('\0');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn replace_bold_double_star(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i..].starts_with("**") {
            let start = i + 2;
            let mut k = start;
            let mut found = None;
            while k < s.len() {
                if s[k..].starts_with("\n\n") {
                    break;
                }
                if s[k..].starts_with("**") && k > start {
                    found = Some(k);
                    break;
                }
                let ch = s[k..].chars().next().unwrap_or('\0');
                k += ch.len_utf8();
            }
            if let Some(end) = found {
                out.push_str("<b>");
                out.push_str(&s[start..end]);
                out.push_str("</b>");
                i = end + 2;
                continue;
            }
        }
        let ch = s[i..].chars().next().unwrap_or('\0');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn replace_single_delim_italic(s: &str, ch_mark: char) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        let prev_ok = if i == 0 {
            true
        } else {
            s[..i]
                .chars()
                .next_back()
                .is_some_and(|c| c.is_whitespace() || c == '(')
        };
        let rest = &s[i..];
        if prev_ok && rest.starts_with(ch_mark) && !rest[1..].starts_with(ch_mark) {
            let body_start = i + 1;
            let limit = s[body_start..].find('\n').unwrap_or(s.len() - body_start);
            let slice = &s[body_start..body_start + limit];
            let mut end_rel = None;
            for (idx, ch) in slice.char_indices() {
                if ch == ch_mark && idx > 0 {
                    let after = &slice[idx + 1..];
                    let next_ok = after.is_empty()
                        || after.chars().next().is_some_and(|c| {
                            c.is_whitespace()
                                || matches!(c, ')' | '.' | ',' | ';' | ':' | '!' | '?')
                        });
                    if next_ok {
                        end_rel = Some(idx);
                        break;
                    }
                }
            }
            if let Some(rel) = end_rel {
                out.push_str("<i>");
                out.push_str(&slice[..rel]);
                out.push_str("</i>");
                i = body_start + rel + 1;
                continue;
            }
        }
        let ch = s[i..].chars().next().unwrap_or('\0');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn replace_obs_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        let prev_ok = if i == 0 {
            true
        } else {
            s[..i]
                .chars()
                .next_back()
                .is_some_and(|c| c.is_whitespace() || c == '(')
        };
        if prev_ok && s[i..].starts_with('#') {
            let rest = &s[i + 1..];
            if let Some(first) = rest.chars().next()
                && first.is_alphanumeric()
            {
                let mut end = first.len_utf8();
                for (idx, ch) in rest[end..].char_indices() {
                    if ch.is_alphanumeric() || matches!(ch, '/' | '_' | '-') {
                        end = first.len_utf8() + idx + ch.len_utf8();
                    } else {
                        break;
                    }
                }
                let tag = &rest[..end];
                if !tag.chars().all(|c| c.is_ascii_digit()) {
                    out.push_str("<span class=\"md-tag\">#");
                    out.push_str(tag);
                    out.push_str("</span>");
                    i += 1 + end;
                    continue;
                }
            }
        }
        let ch = s[i..].chars().next().unwrap_or('\0');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn strip_trailing_block_id(s: &str) -> String {
    s.split('\n')
        .map(|line| {
            let trimmed = line.trim_end_matches([' ', '\t']);
            if let Some(caret) = trimmed.rfind('^')
                && caret > 0
                && matches!(trimmed.as_bytes()[caret - 1], b' ' | b'\t')
            {
                let id = &trimmed[caret + 1..];
                if id.len() >= 2 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
                    return &trimmed[..caret - 1];
                }
            }
            line
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn restore_held(s: &str, held: &[String]) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s.as_bytes()[i] == 1
            && let Some(rel) = s[i + 1..].find('\x01')
            && let Ok(idx) = s[i + 1..i + 1 + rel].parse::<usize>()
            && rel > 0
        {
            if let Some(html) = held.get(idx) {
                out.push_str(html);
            }
            i += 1 + rel + 1;
            continue;
        }
        let ch = s[i..].chars().next().unwrap_or('\0');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Convert inline markdown (and optional Obsidian syntax) into safe HTML.
pub fn inline(src: &str, ctx: InlineCtx<'_>) -> String {
    let mut held = Vec::new();
    let mut s = esc_html(src);
    s = pass_backticks(&s, &mut held);
    if ctx.obs {
        s = pass_obs_comments(&s);
    }
    if ctx.wiki {
        s = pass_wikilinks(&s, &mut held);
    }
    s = pass_md_links_and_images(&s, true, &mut held, ctx);
    s = pass_md_links_and_images(&s, false, &mut held, ctx);
    s = pass_autolinks(&s, &mut held, ctx);
    s = pass_bare_urls(&s, &mut held, ctx);
    s = replace_br_tags(&s);
    s = replace_delim_inline(&s, "***", "***", "<b><i>", "</i></b>", false);
    s = replace_bold_double_star(&s);
    s = replace_single_delim_italic(&s, '*');
    s = replace_delim_inline(&s, "__", "__", "<b>", "</b>", false);
    s = replace_single_delim_italic(&s, '_');
    s = replace_delim_inline(&s, "~~", "~~", "<del>", "</del>", false);
    if ctx.obs {
        s = replace_delim_inline(&s, "==", "==", "<mark class=\"md-mark\">", "</mark>", false);
        s = replace_obs_tags(&s);
        s = strip_trailing_block_id(&s);
    }
    restore_held(&s, &held).replace('\n', "<br>")
}
