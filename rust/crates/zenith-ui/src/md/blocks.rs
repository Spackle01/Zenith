//! Block Markdown + Obsidian callouts/comments/tables/fences + UTF-16 `split` matching `app/renderer/md.js`.

use serde::Serialize;

use super::inline::{InlineCtx, esc_html, inline, unesc_html};

#[derive(Debug, Clone, Serialize)]
pub struct SplitBlock {
    #[serde(rename = "type")]
    pub kind: &'static str,
    pub from: usize,
    pub to: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub level: Option<usize>,
}

const KEYWORDS: &[&str] = &[
    "if",
    "else",
    "for",
    "while",
    "return",
    "const",
    "let",
    "var",
    "function",
    "class",
    "new",
    "await",
    "async",
    "import",
    "from",
    "export",
    "default",
    "try",
    "catch",
    "throw",
    "type",
    "interface",
    "extends",
    "implements",
    "public",
    "private",
    "static",
    "void",
    "null",
    "true",
    "false",
    "undefined",
    "this",
    "super",
    "def",
    "elif",
    "in",
    "not",
    "and",
    "or",
    "is",
    "None",
    "True",
    "False",
    "lambda",
    "pass",
    "with",
    "as",
    "yield",
    "raise",
    "except",
    "finally",
    "global",
    "nonlocal",
    "assert",
    "int",
    "str",
    "float",
    "bool",
    "list",
    "dict",
    "set",
    "tuple",
    "print",
    "fn",
    "pub",
    "impl",
    "use",
    "mut",
    "struct",
    "enum",
    "match",
    "loop",
    "break",
    "continue",
    "switch",
    "case",
    "package",
    "func",
    "go",
    "defer",
    "chan",
    "map",
    "range",
    "select",
];

fn is_keyword(w: &str) -> bool {
    KEYWORDS.contains(&w)
}

fn lang_kind(lang: &str) -> u8 {
    match lang.to_ascii_lowercase().as_str() {
        "py" | "python" | "rb" | "ruby" | "sh" | "bash" | "zsh" | "shell" | "ps1"
        | "powershell" | "yml" | "yaml" | "toml" | "ini" | "conf" => b'h',
        "html" | "xml" | "svg" | "vue" | "svelte" | "css" | "scss" | "less" => b'm',
        _ => b'c',
    }
}

#[allow(clippy::too_many_lines)]
fn highlight_code(code: &str, lang: &str) -> String {
    let kind = lang_kind(lang);
    let mut out = String::with_capacity(code.len());
    let push = |out: &mut String, cls: &str, text: &str| {
        if cls.is_empty() {
            out.push_str(&esc_html(text));
        } else {
            out.push_str("<span class=\"tk-");
            out.push_str(cls);
            out.push_str("\">");
            out.push_str(&esc_html(text));
            out.push_str("</span>");
        }
    };
    let mut i = 0;
    let b = code.as_bytes();
    while i < b.len() {
        // Comments
        if kind == b'h' && (b[i] == b'#' || code[i..].starts_with("//")) {
            let end = code[i..].find('\n').map_or(b.len(), |r| i + r);
            push(&mut out, "c", &code[i..end]);
            i = end;
            continue;
        }
        if kind == b'm' && code[i..].starts_with("<!--") {
            let end = code[i + 4..].find("-->").map_or(i + 4, |r| i + 4 + r + 3);
            if end > i + 4 {
                push(&mut out, "c", &code[i..end]);
                i = end;
                continue;
            }
        }
        if kind != b'h' && code[i..].starts_with("//") && kind != b'm' {
            let end = code[i..].find('\n').map_or(b.len(), |r| i + r);
            push(&mut out, "c", &code[i..end]);
            i = end;
            continue;
        }
        if kind != b'h' && code[i..].starts_with("/*") {
            if let Some(rel) = code[i + 2..].find("*/") {
                let end = i + 2 + rel + 2;
                push(&mut out, "c", &code[i..end]);
                i = end;
                continue;
            }
        }
        // Quoted strings
        if b[i] == b'"' || b[i] == b'\'' || (kind == b'c' && b[i] == b'`') {
            let q = b[i];
            let mut k = i + 1;
            let mut closed = false;
            while k < b.len() {
                if b[k] == b'\\' && k + 1 < b.len() {
                    k += 2;
                    continue;
                }
                if q != b'`' && b[k] == b'\n' {
                    break;
                }
                if b[k] == q {
                    k += 1;
                    closed = true;
                    break;
                }
                k += 1;
            }
            if closed {
                push(&mut out, "s", &code[i..k]);
                i = k;
                continue;
            }
        }
        // Hex colors for markup mode
        if kind == b'm' && b[i] == b'#' {
            let mut k = i + 1;
            while k < b.len() && b[k].is_ascii_hexdigit() && k - (i + 1) < 8 {
                k += 1;
            }
            if k - (i + 1) >= 3 && (k == b.len() || !(b[k].is_ascii_alphanumeric() || b[k] == b'_'))
            {
                push(&mut out, "n", &code[i..k]);
                i = k;
                continue;
            }
        }
        // Numbers on word boundary
        let prev_word = i > 0 && (b[i - 1].is_ascii_alphanumeric() || b[i - 1] == b'_');
        if !prev_word && b[i].is_ascii_digit() {
            let mut k = i + 1;
            while k < b.len() && b[k].is_ascii_digit() {
                k += 1;
            }
            if k + 1 < b.len() && b[k] == b'.' && b[k + 1].is_ascii_digit() {
                k += 2;
                while k < b.len() && b[k].is_ascii_digit() {
                    k += 1;
                }
            }
            if k == b.len() || !(b[k].is_ascii_alphanumeric() || b[k] == b'_') {
                push(&mut out, "n", &code[i..k]);
                i = k;
                continue;
            }
        }
        // Words
        if b[i].is_ascii_alphabetic() || b[i] == b'_' || b[i] == b'$' {
            let mut k = i + 1;
            while k < b.len()
                && (b[k].is_ascii_alphanumeric()
                    || b[k] == b'_'
                    || b[k] == b'$'
                    || (kind != b'c' && b[k] == b'-'))
            {
                k += 1;
            }
            let word = &code[i..k];
            push(&mut out, if is_keyword(word) { "k" } else { "" }, word);
            i = k;
            continue;
        }
        let ch = code[i..].chars().next().unwrap_or('\0');
        let mut buf = [0u8; 4];
        push(&mut out, "", ch.encode_utf8(&mut buf));
        i += ch.len_utf8();
    }
    out
}

fn ext_for(lang: &str) -> Option<&'static str> {
    Some(match lang {
        "js" | "javascript" => "js",
        "jsx" => "jsx",
        "ts" | "typescript" => "ts",
        "tsx" => "tsx",
        "py" | "python" => "py",
        "bash" | "sh" | "zsh" | "shell" => "sh",
        "ps1" | "powershell" => "ps1",
        "json" => "json",
        "yaml" | "yml" => "yml",
        "html" => "html",
        "css" => "css",
        "sql" => "sql",
        "svg" => "svg",
        "md" | "markdown" => "md",
        "rb" | "ruby" => "rb",
        "go" => "go",
        "rs" | "rust" => "rs",
        "c" => "c",
        "cpp" => "cpp",
        _ => return None,
    })
}

fn parse_code_meta(raw_lang: &str, raw_rest: &str) -> (String, String) {
    let token = raw_lang.trim();
    let rest = raw_rest.trim();
    if let Some(colon) = token.find(':')
        && colon > 0
        && colon + 1 < token.len()
    {
        return (
            token[..colon].to_ascii_lowercase(),
            token[colon + 1..].trim().to_string(),
        );
    }
    let lang = token.to_ascii_lowercase();
    let file = if !rest.is_empty()
        && let Some((stem, ext)) = rest.rsplit_once('.')
        && !stem.is_empty()
        && !ext.is_empty()
        && ext.len() <= 8
        && ext.bytes().all(|b| b.is_ascii_alphanumeric())
        && stem
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'/' | b'-'))
    {
        rest.to_string()
    } else {
        String::new()
    };
    (lang, file)
}

fn contains_svg_open(code: &str) -> bool {
    let low = code.to_ascii_lowercase();
    let mut from = 0;
    while let Some(pos) = low[from..].find("<svg") {
        let after = from + pos + 4;
        if let Some(&b) = low.as_bytes().get(after)
            && (b.is_ascii_whitespace() || b == b'>')
        {
            return true;
        }
        from += pos + 4;
    }
    false
}

fn code_block(code: &str, lang: &str, open: bool, file: &str) -> String {
    let body = if code.encode_utf16().count() > 24000 || open {
        esc_html(code)
    } else {
        highlight_code(code, lang)
    };
    let lines = if code.is_empty() {
        0
    } else {
        code.split('\n').count()
    };
    let fold = !open && lines > 18;
    let is_svg = lang == "svg" && !open && contains_svg_open(code);
    let fallback_ext = ext_for(lang).unwrap_or_else(|| {
        if !lang.is_empty() && lang.len() <= 6 && lang.bytes().all(is_lower_or_digit) {
            lang
        } else {
            "txt"
        }
    });
    let suggest = if file.is_empty() {
        format!("snippet.{fallback_ext}")
    } else {
        file.to_string()
    };
    let title = if file.is_empty() {
        esc_html(if lang.is_empty() { "text" } else { lang })
    } else {
        esc_html(file)
    };
    let sub = if !file.is_empty() && !lang.is_empty() {
        format!("<span class=\"md-code-sub\">{}</span>", esc_html(lang))
    } else {
        String::new()
    };
    let count = if lines > 4 {
        format!("<span class=\"md-code-lines\">{lines} lines</span>")
    } else {
        String::new()
    };
    let svg_btn = if is_svg {
        "<button type=\"button\" class=\"md-code-btn md-svg-toggle\" aria-pressed=\"false\">Preview</button>"
    } else {
        ""
    };
    let save_btn = if !open && !code.trim().is_empty() {
        format!(
            "<button type=\"button\" class=\"md-code-btn md-save\" data-name=\"{}\" aria-label=\"Save script\">Save</button>",
            esc_html(&suggest)
        )
    } else {
        String::new()
    };
    let head = format!(
        "<div class=\"md-code-head\"><span class=\"md-code-meta\"><span class=\"md-code-lang\">{title}</span>{sub}{count}</span><span class=\"md-code-acts\">{svg_btn}{save_btn}<button type=\"button\" class=\"md-copy\" aria-label=\"Copy code\">Copy</button></span></div>"
    );
    let preview = if is_svg {
        "<div class=\"md-svg-preview\" hidden></div>"
    } else {
        ""
    };
    let more = if fold {
        format!(
            "<button type=\"button\" class=\"md-code-more\" aria-expanded=\"false\">Show all ({lines} lines)</button>"
        )
    } else {
        String::new()
    };
    let data_file = if file.is_empty() {
        String::new()
    } else {
        format!(" data-file=\"{}\"", esc_html(file))
    };
    let data_fold = if fold { " data-fold=\"closed\"" } else { "" };
    format!(
        "<div class=\"md-code\" data-lang=\"{}\"{data_file}{data_fold}>{head}{preview}<pre class=\"md-pre\"><code>{body}</code></pre>{more}</div>",
        esc_html(lang)
    )
}

fn is_lower_or_digit(b: u8) -> bool {
    b.is_ascii_lowercase() || b.is_ascii_digit()
}

fn diff_block(code: &str) -> String {
    let mut rows = String::new();
    for line in code.split('\n') {
        let cls = if line.starts_with('+') && !line.starts_with("+++") {
            "add"
        } else if line.starts_with('-') && !line.starts_with("---") {
            "del"
        } else if line.starts_with("@@") {
            "hunk"
        } else {
            ""
        };
        rows.push_str("<i class=\"dl");
        if !cls.is_empty() {
            rows.push(' ');
            rows.push_str(cls);
        }
        rows.push_str("\">");
        rows.push_str(&esc_html(if line.is_empty() { " " } else { line }));
        rows.push_str("</i>");
    }
    format!(
        "<div class=\"md-code\" data-lang=\"diff\"><div class=\"md-code-head\"><span class=\"md-code-lang\">diff</span><button type=\"button\" class=\"md-copy\" aria-label=\"Copy diff\">Copy</button></div><pre class=\"md-pre md-diff\"><code>{rows}</code></pre></div>"
    )
}

fn is_diagram_lang(lang: &str) -> bool {
    matches!(
        lang,
        "mindmap"
            | "flow"
            | "bars"
            | "chart"
            | "line"
            | "area"
            | "columns"
            | "column"
            | "donut"
            | "pie"
            | "gauge"
            | "compare"
            | "spark"
            | "options"
            | "choices"
    )
}

fn diagram_html(kind: &str, text: &str) -> String {
    format!(
        "<div class=\"md-dg\" data-dg=\"{kind}\"><pre class=\"md-dg-src\" hidden>{}</pre><div class=\"md-dg-canvas\"></div></div>",
        esc_html(text)
    )
}

pub fn indent_of(raw: &str) -> usize {
    let mut n = 0;
    for ch in raw.chars() {
        match ch {
            ' ' => n += 1,
            '\t' => n += 2,
            _ => break,
        }
    }
    n
}

fn parse_fence_open(line: &str) -> Option<(u8, usize, &str, &str)> {
    let trimmed = line.trim_start_matches([' ', '\t']);
    let b = trimmed.as_bytes();
    let ch = *b.first()?;
    if ch != b'`' && ch != b'~' {
        return None;
    }
    let mut count = 0;
    while count < b.len() && b[count] == ch {
        count += 1;
    }
    if count < 3 {
        return None;
    }
    let after = trimmed[count..].trim_start_matches([' ', '\t']);
    let mut lang_end = after.len();
    for (idx, c) in after.char_indices() {
        if c.is_whitespace() || c == '`' || c == '~' {
            lang_end = idx;
            break;
        }
    }
    let raw_lang = &after[..lang_end];
    let rest = after[lang_end..].trim_start_matches([' ', '\t']);
    Some((ch, count, raw_lang, rest))
}

fn fence_close(line: &str, ch: u8, min_len: usize) -> bool {
    let trimmed = line.trim();
    let b = trimmed.as_bytes();
    b.len() >= min_len && b.iter().all(|&x| x == ch)
}

fn parse_heading(line: &str) -> Option<(usize, &str)> {
    let lead = line.bytes().take_while(|&b| b == b' ').count();
    if lead > 3 {
        return None;
    }
    let after_lead = &line[lead..];
    let level = after_lead.bytes().take_while(|&b| b == b'#').count();
    if !(1..=6).contains(&level) {
        return None;
    }
    let after_hash = &after_lead[level..];
    let next = after_hash.chars().next()?;
    if !next.is_whitespace() {
        return None;
    }
    let body = after_hash
        .trim_start()
        .trim_end()
        .trim_end_matches('#')
        .trim_end();
    Some((level, body))
}

fn is_hr(line: &str) -> bool {
    let t = line.trim();
    let mut mark = None;
    let mut count = 0;
    for ch in t.chars() {
        if ch.is_whitespace() {
            continue;
        }
        if !matches!(ch, '-' | '*' | '_') {
            return false;
        }
        if let Some(m) = mark {
            if m != ch {
                return false;
            }
        } else {
            mark = Some(ch);
        }
        count += 1;
    }
    count >= 3
}

fn is_quote_line(line: &str) -> bool {
    let lead = line
        .bytes()
        .take_while(|&b| b.is_ascii_whitespace())
        .count();
    lead <= 3 && line.as_bytes().get(lead) == Some(&b'>')
}

fn strip_quote_prefix(line: &str) -> &str {
    let lead = line
        .bytes()
        .take_while(|&b| b.is_ascii_whitespace())
        .count();
    let after = &line[lead + 1..];
    after.strip_prefix([' ', '\t']).unwrap_or(after)
}

fn parse_list_item(raw: &str) -> Option<(bool, &str)> {
    let after_ind = raw.trim_start_matches([' ', '\t']);
    let b = after_ind.as_bytes();
    let first = *b.first()?;
    let (ordered, after_marker) = if matches!(first, b'-' | b'*' | b'+') {
        (false, &after_ind[1..])
    } else if first.is_ascii_digit() {
        let mut digits = 0;
        while digits < b.len() && b[digits].is_ascii_digit() && digits < 9 {
            digits += 1;
        }
        if digits == 0 || digits >= b.len() || !matches!(b[digits], b'.' | b')') {
            return None;
        }
        (true, &after_ind[digits + 1..])
    } else {
        return None;
    };
    let ws = after_marker
        .bytes()
        .take_while(|&c| c == b' ' || c == b'\t')
        .count();
    if ws == 0 {
        return None;
    }
    Some((ordered, &after_marker[ws..]))
}

fn starts_block(line: &str) -> bool {
    parse_fence_open(line).is_some()
        || parse_heading(line).is_some()
        || is_quote_line(line)
        || is_hr(line)
        || parse_list_item(line).is_some()
}

fn is_table_sep(line: &str) -> bool {
    if !line.contains('|') || !line.contains("--") {
        return false;
    }
    line.bytes()
        .all(|b| b.is_ascii_whitespace() || matches!(b, b':' | b'|' | b'-'))
}

fn split_table_cells(row: &str) -> Vec<String> {
    let mut s = row.trim();
    s = s.strip_prefix('|').unwrap_or(s);
    s = s.strip_suffix('|').unwrap_or(s);
    let mut out = Vec::new();
    let mut cur = String::new();
    let chars: Vec<char> = s.chars().collect();
    let mut k = 0;
    while k < chars.len() {
        if chars[k] == '\\' && chars.get(k + 1) == Some(&'|') {
            cur.push('|');
            k += 2;
            continue;
        }
        if chars[k] == '|' {
            out.push(cur.trim().to_string());
            cur.clear();
            k += 1;
            continue;
        }
        cur.push(chars[k]);
        k += 1;
    }
    out.push(cur.trim().to_string());
    out
}

fn table_block(lines: &[&str], start: usize, ctx: InlineCtx<'_>) -> (String, usize) {
    let head = split_table_cells(lines[start]);
    let align: Vec<&'static str> = split_table_cells(lines[start + 1])
        .into_iter()
        .map(|c| {
            let b = c.as_bytes();
            let left = b.first() == Some(&b':');
            let right = b.last() == Some(&b':');
            let dashes = b
                .iter()
                .skip(usize::from(left))
                .take(
                    b.len()
                        .saturating_sub(usize::from(left) + usize::from(right)),
                )
                .all(|&x| x == b'-')
                && b.len() > usize::from(left) + usize::from(right);
            if dashes && left && right {
                "center"
            } else if dashes && right {
                "right"
            } else if dashes && left {
                "left"
            } else {
                ""
            }
        })
        .collect();
    let mut j = start + 2;
    let mut rows = Vec::new();
    while j < lines.len() && !lines[j].trim().is_empty() && lines[j].contains('|') {
        rows.push(split_table_cells(lines[j]));
        j += 1;
    }
    let style = |k: usize| -> String {
        align
            .get(k)
            .copied()
            .filter(|a| !a.is_empty())
            .map_or_else(String::new, |a| format!(" style=\"text-align:{a}\""))
    };
    let labels: Vec<String> = head
        .iter()
        .map(|c| {
            let cleaned: String = unesc_html(c)
                .chars()
                .filter(|ch| !matches!(ch, '*' | '`' | '_' | '~' | '[' | ']'))
                .collect();
            cleaned.trim().chars().take(40).collect()
        })
        .collect();
    let mut html =
        String::from("<div class=\"md-table-wrap\"><table class=\"md-table\"><thead><tr>");
    for (k, c) in head.iter().enumerate() {
        html.push_str("<th");
        html.push_str(&style(k));
        html.push('>');
        html.push_str(&inline(c, ctx));
        html.push_str("</th>");
    }
    html.push_str("</tr></thead><tbody>");
    for r in rows {
        html.push_str("<tr>");
        for (k, lbl) in labels.iter().enumerate() {
            let cell = r.get(k).map_or("", String::as_str);
            html.push_str("<td data-label=\"");
            html.push_str(&esc_html(lbl));
            html.push('"');
            html.push_str(&style(k));
            html.push('>');
            html.push_str(&inline(cell, ctx));
            html.push_str("</td>");
        }
        html.push_str("</tr>");
    }
    html.push_str("</tbody></table></div>");
    (html, j)
}

fn list_rows<'a>(lines: &[&'a str], start: usize) -> (Vec<&'a str>, usize) {
    let base_indent = indent_of(lines[start]);
    let mut rows = Vec::new();
    let mut i = start;
    while i < lines.len() {
        let line = lines[i];
        if line.trim().is_empty() {
            let mut j = i + 1;
            while j < lines.len() && lines[j].trim().is_empty() {
                j += 1;
            }
            if j >= lines.len() {
                break;
            }
            if parse_list_item(lines[j]).is_none() || indent_of(lines[j]) < base_indent {
                break;
            }
            i = j;
            continue;
        }
        let ind = indent_of(line);
        if ind < base_indent {
            break;
        }
        let has_two_lead = line.bytes().take_while(u8::is_ascii_whitespace).count() >= 2;
        if ind == base_indent && parse_list_item(line).is_none() && !has_two_lead {
            break;
        }
        rows.push(line);
        i += 1;
    }
    (rows, i)
}

struct ListItem {
    text: String,
    ordered: bool,
    body: Vec<String>,
}

fn slice_from_char(s: &str, count: usize) -> &str {
    match s.char_indices().nth(count) {
        Some((idx, _)) => &s[idx..],
        None => "",
    }
}

#[allow(clippy::too_many_lines)]
fn render_list(rows: &[&str], base_indent: usize, ctx: InlineCtx<'_>) -> String {
    let mut items: Vec<ListItem> = Vec::new();
    for &raw in rows {
        let ind = indent_of(raw);
        if let Some((ordered, text)) = parse_list_item(raw)
            && ind <= base_indent
        {
            items.push(ListItem {
                text: text.to_string(),
                ordered,
                body: Vec::new(),
            });
            continue;
        }
        if let Some(cur) = items.last_mut() {
            let strip = ind.min(base_indent + 2);
            cur.body.push(slice_from_char(raw, strip).to_string());
        }
    }
    let mut groups: Vec<(bool, Vec<ListItem>)> = Vec::new();
    for it in items {
        if let Some((ord, list)) = groups.last_mut()
            && *ord == it.ordered
        {
            list.push(it);
        } else {
            groups.push((it.ordered, vec![it]));
        }
    }

    let mut out = String::new();
    for (ordered, list) in groups {
        let tag = if ordered { "ol" } else { "ul" };
        out.push('<');
        out.push_str(tag);
        out.push_str(" class=\"md-list\">");
        for it in list {
            let task = it.text.strip_prefix('[').and_then(|after| {
                let b = after.as_bytes();
                let mark = *b.first()?;
                if !matches!(mark, b' ' | b'x' | b'X' | b'/' | b'!' | b'-')
                    || b.get(1) != Some(&b']')
                {
                    return None;
                }
                let rest = after[2..].trim_start_matches([' ', '\t']);
                if rest.len() == after[2..].len() {
                    return None;
                }
                Some((mark, rest))
            });
            let head = if let Some((mark, rest)) = task {
                let state_cls = match mark {
                    b'x' | b'X' => " on",
                    b'/' => " doing",
                    b'!' => " blocked",
                    b'-' => " dropped",
                    _ => "",
                };
                format!(
                    "<span class=\"md-task{state_cls}\" aria-hidden=\"true\"></span>{}",
                    inline(rest, ctx)
                )
            } else {
                inline(&it.text, ctx)
            };
            let body_refs: Vec<&str> = it.body.iter().map(String::as_str).collect();
            let first_nested = body_refs
                .iter()
                .copied()
                .find(|l| parse_list_item(l).is_some());
            let rest: Vec<&str> = body_refs
                .iter()
                .copied()
                .filter(|l| !l.trim().is_empty())
                .collect();
            let extra = if let Some(first_item) = first_nested {
                let sub = render_list(&body_refs, indent_of(first_item), ctx);
                let loose: Vec<&str> = rest
                    .into_iter()
                    .filter(|l| parse_list_item(l).is_none())
                    .collect();
                let loose_html = if loose.is_empty() {
                    String::new()
                } else {
                    let rendered: Vec<String> = loose.into_iter().map(|l| inline(l, ctx)).collect();
                    format!(
                        "<span class=\"md-li-more\">{}</span>",
                        rendered.join("<br>")
                    )
                };
                format!("{loose_html}{sub}")
            } else if !rest.is_empty() {
                let rendered: Vec<String> = rest.into_iter().map(|l| inline(l, ctx)).collect();
                format!(
                    "<span class=\"md-li-more\">{}</span>",
                    rendered.join("<br>")
                )
            } else {
                String::new()
            };
            out.push_str("<li class=\"md-li");
            if task.is_some() {
                out.push_str(" md-li-task");
            }
            out.push_str("\">");
            out.push_str(&head);
            out.push_str(&extra);
            out.push_str("</li>");
        }
        out.push_str("</");
        out.push_str(tag);
        out.push('>');
    }
    out
}

fn callout_kind_and_icon(raw_type: &str) -> (&'static str, &'static str) {
    let kind = match raw_type {
        "abstract" | "summary" | "tldr" => "abstract",
        "info" => "info",
        "todo" => "todo",
        "tip" | "hint" | "important" => "tip",
        "success" | "check" | "done" => "success",
        "question" | "help" | "faq" => "question",
        "warning" | "caution" | "attention" => "warning",
        "failure" | "fail" | "missing" => "failure",
        "danger" | "error" => "danger",
        "bug" => "bug",
        "example" => "example",
        "quote" | "cite" => "quote",
        _ => "note",
    };
    let path = match kind {
        "abstract" => "<path d=\"M3 4.5h10M3 8h10M3 11.5h6\"/>",
        "info" => "<circle cx=\"8\" cy=\"8\" r=\"5.6\"/><path d=\"M8 7.4v3.4M8 5.3v.1\"/>",
        "todo" => "<circle cx=\"8\" cy=\"8\" r=\"5.6\"/><path d=\"M5.6 8.2 7.3 9.9l3.1-3.4\"/>",
        "tip" => {
            "<path d=\"M8 1.9c1.4 1.7 3.3 3.1 3.3 5.5A3.3 3.3 0 0 1 4.7 7.4C4.7 5 6.6 3.6 8 1.9z\"/><path d=\"M6.5 12.8h3\"/>"
        }
        "success" => "<path d=\"M3 8.5 6.4 12 13 4.6\"/>",
        "question" => {
            "<circle cx=\"8\" cy=\"8\" r=\"5.6\"/><path d=\"M6.3 6.4a1.8 1.8 0 1 1 2.6 1.6c-.6.3-.9.7-.9 1.4M8 11.2v.1\"/>"
        }
        "warning" => "<path d=\"M8 2.6 14 12.8H2z\"/><path d=\"M8 6.7v2.8M8 11.2v.1\"/>",
        "failure" => "<circle cx=\"8\" cy=\"8\" r=\"5.6\"/><path d=\"M6 6l4 4M10 6l-4 4\"/>",
        "danger" => "<path d=\"M9 1.9 3.6 9h4l-1 5.1L12.4 7h-4z\"/>",
        "bug" => {
            "<path d=\"M5.4 5.6a2.6 2.6 0 0 1 5.2 0v3.2a2.6 2.6 0 0 1-5.2 0zM2.4 7h3M10.6 7h3M3.2 11l2.3-1M12.8 11l-2.3-1M3.2 3.4l2.3 1.4M12.8 3.4l-2.3 1.4\"/>"
        }
        "example" => "<path d=\"M3 4h.01M3 8h.01M3 12h.01M6 4h7M6 8h7M6 12h7\"/>",
        "quote" => {
            "<path d=\"M3.4 10.5c-.3-3 1-5.2 3.4-6M9.2 10.5c-.3-3 1-5.2 3.4-6\"/><path d=\"M3.4 10.5h2.4v2.4H3.4zM9.2 10.5h2.4v2.4H9.2z\"/>"
        }
        _ => "<path d=\"M10.8 2.7a1.5 1.5 0 0 1 2.1 2.1L5.6 12.1l-3 .8.8-3z\"/>",
    };
    (kind, path)
}

fn parse_callout_head(line: &str) -> Option<(String, &'static str, &str)> {
    let rest = line.strip_prefix("[!")?;
    let close = rest.find(']')?;
    let ty = &rest[..close];
    if ty.is_empty() || !ty.bytes().all(|b| b.is_ascii_alphabetic() || b == b'-') {
        return None;
    }
    let after = &rest[close + 1..];
    let (fold, title_raw) = if let Some(s) = after.strip_prefix('+') {
        ("+", s)
    } else if let Some(s) = after.strip_prefix('-') {
        ("-", s)
    } else {
        ("", after)
    };
    Some((
        ty.to_ascii_lowercase(),
        fold,
        title_raw.trim_start_matches([' ', '\t']),
    ))
}

fn render_callout(
    kind_raw: &str,
    fold: &str,
    title: &str,
    lines: &[&str],
    ctx: InlineCtx<'_>,
) -> String {
    let (kind, icon_path) = callout_kind_and_icon(kind_raw);
    let icon = format!(
        "<svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\" stroke-linejoin=\"round\">{icon_path}</svg>"
    );
    let fallback_name = {
        let mut chars = kind_raw.chars();
        chars.next().map_or_else(String::new, |c| {
            let mut s = c.to_uppercase().to_string();
            s.extend(chars);
            s
        })
    };
    let name = if title.trim().is_empty() {
        fallback_name.as_str()
    } else {
        title.trim()
    };
    let folded = fold == "-";
    let body = if lines.iter().any(|l| !l.trim().is_empty()) {
        format!(
            "<div class=\"md-callout-body\">{}</div>",
            blocks(lines, ctx)
        )
    } else {
        String::new()
    };
    let data_fold = if fold.is_empty() {
        String::new()
    } else if folded {
        " data-fold=\"closed\"".to_string()
    } else {
        " data-fold=\"open\"".to_string()
    };
    let title_attrs = if fold.is_empty() {
        String::new()
    } else {
        format!(
            " role=\"button\" tabindex=\"0\" aria-expanded=\"{}\"",
            if folded { "false" } else { "true" }
        )
    };
    let chev = if fold.is_empty() {
        ""
    } else {
        "<span class=\"md-callout-chev\" aria-hidden=\"true\"></span>"
    };
    format!(
        "<div class=\"md-callout\" data-callout=\"{kind}\"{data_fold}><div class=\"md-callout-title\"{title_attrs}><span class=\"md-callout-icon\">{icon}</span><span class=\"md-callout-name\">{}</span>{chev}</div>{body}</div>",
        inline(name, ctx)
    )
}

fn strip_leading_mindmap(code: &str) -> String {
    let mut lines = code.split('\n');
    if let Some(first) = lines.next() {
        let t = first.trim();
        if t.eq_ignore_ascii_case("mindmap") {
            return lines.collect::<Vec<_>>().join("\n");
        }
    }
    code.to_string()
}

#[allow(clippy::too_many_lines)]
pub fn blocks(lines: &[&str], ctx: InlineCtx<'_>) -> String {
    let mut out = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        if line.trim().is_empty() {
            i += 1;
            continue;
        }
        if let Some((mark_ch, mark_len, raw_lang, raw_rest)) = parse_fence_open(line) {
            let (lang, file) = parse_code_meta(raw_lang, raw_rest);
            let mut body = Vec::new();
            let mut j = i + 1;
            let mut closed = false;
            while j < lines.len() {
                if fence_close(lines[j], mark_ch, mark_len) {
                    closed = true;
                    j += 1;
                    break;
                }
                body.push(lines[j]);
                j += 1;
            }
            let code = body.join("\n");
            let html = if closed && is_diagram_lang(&lang) {
                diagram_html(&lang, &code)
            } else if closed && lang == "mermaid" {
                let head = code
                    .split('\n')
                    .map(str::trim)
                    .find(|l| !l.is_empty() && !l.starts_with("%%") && !l.starts_with("//"))
                    .unwrap_or("");
                let head_low = head.to_ascii_lowercase();
                if head_low == "mindmap" || head_low.starts_with("mindmap ") {
                    diagram_html("mindmap", &strip_leading_mindmap(&code))
                } else if head_low == "flowchart"
                    || head_low.starts_with("flowchart ")
                    || head_low == "graph"
                    || head_low.starts_with("graph ")
                {
                    diagram_html("flow", &code)
                } else {
                    code_block(&code, &lang, false, &file)
                }
            } else if closed && lang == "diff" {
                diff_block(&code)
            } else {
                code_block(&code, &lang, !closed, &file)
            };
            out.push(html);
            i = j;
            continue;
        }
        if let Some((n, body)) = parse_heading(line) {
            out.push(format!(
                "<h{n} class=\"md-h md-h{n}\">{}</h{n}>",
                inline(body, ctx)
            ));
            i += 1;
            continue;
        }
        if is_hr(line) {
            out.push("<hr class=\"md-hr\">".to_string());
            i += 1;
            continue;
        }
        if ctx.obs && line.trim_start().starts_with("%%") {
            let rest = line.trim_start().trim_start_matches('%');
            if !rest.contains("%%") {
                i += 1;
                while i < lines.len() && !lines[i].contains("%%") {
                    i += 1;
                }
            }
            i += 1;
            continue;
        }
        if is_quote_line(line) {
            let mut inner = Vec::new();
            while i < lines.len() && is_quote_line(lines[i]) {
                inner.push(strip_quote_prefix(lines[i]));
                i += 1;
            }
            if ctx.obs
                && let Some(first) = inner.first()
                && let Some((ty, fold, title)) = parse_callout_head(first)
            {
                out.push(render_callout(&ty, fold, title, &inner[1..], ctx));
            } else {
                out.push(format!(
                    "<blockquote class=\"md-q\">{}</blockquote>",
                    blocks(&inner, ctx)
                ));
            }
            continue;
        }
        if line.contains('|') && i + 1 < lines.len() && is_table_sep(lines[i + 1]) {
            let (html, next) = table_block(lines, i, ctx);
            out.push(html);
            i = next;
            continue;
        }
        if parse_list_item(line).is_some() {
            let (rows, next) = list_rows(lines, i);
            out.push(render_list(&rows, indent_of(lines[i]), ctx));
            i = next;
            continue;
        }
        let mut para = vec![line];
        i += 1;
        while i < lines.len() && !lines[i].trim().is_empty() && !starts_block(lines[i]) {
            para.push(lines[i]);
            i += 1;
        }
        out.push(format!(
            "<p class=\"md-p\">{}</p>",
            inline(&para.join("\n"), ctx)
        ));
    }
    out.join("")
}

pub fn split_blocks(src: &str, obsidian: bool) -> Vec<SplitBlock> {
    let lines: Vec<&str> = src.split('\n').collect();
    let mut offs = Vec::with_capacity(lines.len());
    let mut pos = 0usize;
    for l in &lines {
        offs.push(pos);
        pos += l.encode_utf16().count() + 1;
    }
    let mut out = Vec::new();
    let push_block = |out: &mut Vec<SplitBlock>,
                      kind: &'static str,
                      a: usize,
                      b: usize,
                      level: Option<usize>| {
        let from = offs[a];
        let to = offs[b - 1] + lines[b - 1].encode_utf16().count();
        out.push(SplitBlock {
            kind,
            from,
            to,
            level,
        });
        b
    };
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        if line.trim().is_empty() {
            i = push_block(&mut out, "blank", i, i + 1, None);
            continue;
        }
        if let Some((mark_ch, mark_len, _, _)) = parse_fence_open(line) {
            let mut j = i + 1;
            while j < lines.len() && !fence_close(lines[j], mark_ch, mark_len) {
                j += 1;
            }
            i = push_block(&mut out, "fence", i, (j + 1).min(lines.len()), None);
            continue;
        }
        if let Some((lvl, _)) = parse_heading(line) {
            i = push_block(&mut out, "heading", i, i + 1, Some(lvl));
            continue;
        }
        if is_hr(line) {
            i = push_block(&mut out, "hr", i, i + 1, None);
            continue;
        }
        if obsidian && line.trim_start().starts_with("%%") {
            let mut j = i;
            let rest = line.trim_start().trim_start_matches('%');
            if !rest.contains("%%") {
                j += 1;
                while j < lines.len() && !lines[j].contains("%%") {
                    j += 1;
                }
            }
            i = push_block(&mut out, "comment", i, (j + 1).min(lines.len()), None);
            continue;
        }
        if is_quote_line(line) {
            let mut j = i;
            while j < lines.len() && is_quote_line(lines[j]) {
                j += 1;
            }
            let kind = if obsidian && parse_callout_head(strip_quote_prefix(line)).is_some() {
                "callout"
            } else {
                "quote"
            };
            i = push_block(&mut out, kind, i, j, None);
            continue;
        }
        if line.contains('|') && i + 1 < lines.len() && is_table_sep(lines[i + 1]) {
            let mut j = i + 2;
            while j < lines.len() && !lines[j].trim().is_empty() && lines[j].contains('|') {
                j += 1;
            }
            i = push_block(&mut out, "table", i, j, None);
            continue;
        }
        if parse_list_item(line).is_some() {
            let (_, next) = list_rows(&lines, i);
            i = push_block(&mut out, "list", i, next, None);
            continue;
        }
        let mut j = i + 1;
        while j < lines.len() && !lines[j].trim().is_empty() && !starts_block(lines[j]) {
            j += 1;
        }
        i = push_block(&mut out, "para", i, j, None);
    }
    out
}

pub fn tidy(text: &str) -> String {
    let cleaned: String = text
        .split('\n')
        .map(|l| l.trim_start_matches(['\u{FEFF}', '\u{200B}']))
        .collect::<Vec<_>>()
        .join("\n");
    let unescaped = if !cleaned.contains('\n') && cleaned.matches("\\n").count() > 1 {
        cleaned
            .replace("\\r\\n", "\n")
            .replace("\\n", "\n")
            .replace("\\t", "  ")
    } else {
        cleaned
    };
    let mut lines: Vec<&str> = unescaped.split('\n').collect();
    let mut a = 0;
    while a < lines.len() && lines[a].trim().is_empty() {
        a += 1;
    }
    if a < lines.len()
        && let Some((mark_ch, mark_len, lang, rest)) = parse_fence_open(lines[a])
        && rest.is_empty()
        && matches!(lang.to_ascii_lowercase().as_str(), "markdown" | "md")
    {
        let mut z = lines.len().saturating_sub(1);
        while z > a && lines[z].trim().is_empty() {
            z -= 1;
        }
        let mut c = a + 1;
        while c < lines.len() && !fence_close(lines[c], mark_ch, mark_len) {
            c += 1;
        }
        if c == lines.len() {
            lines = lines[a + 1..].to_vec();
        } else if c == z {
            lines = lines[a + 1..c].to_vec();
        }
    }
    let mut min_ind = usize::MAX;
    for &l in &lines {
        if !l.trim().is_empty() {
            let lead = l.chars().take_while(|&c| c == ' ' || c == '\t').count();
            min_ind = min_ind.min(lead);
        }
    }
    if min_ind > 0 && min_ind < usize::MAX {
        return lines
            .into_iter()
            .map(|l| {
                let lead = l.chars().take_while(|&c| c == ' ' || c == '\t').count();
                slice_from_char(l, min_ind.min(lead))
            })
            .collect::<Vec<_>>()
            .join("\n");
    }
    lines.join("\n")
}
