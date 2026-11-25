//! Live-preview Markdown editor highlighter, note window template/tools/icons,
//! word counter, and Brain note tree helpers matching `app/renderer/note-window.js`.

use serde_json::{Value, json};
use std::collections::HashSet;
use std::fmt::Write as _;

use crate::md::inline::esc_html;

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
    "typeof",
    "instanceof",
    "in",
    "of",
    "switch",
    "case",
    "break",
    "continue",
    "yield",
    "delete",
    "void",
    "this",
    "super",
    "null",
    "true",
    "false",
    "undefined",
    "interface",
    "type",
    "extends",
    "implements",
    "public",
    "private",
    "protected",
    "static",
    "readonly",
    "enum",
    "namespace",
    "declare",
    "abstract",
    "as",
    "satisfies",
    "def",
    "elif",
    "lambda",
    "pass",
    "with",
    "raise",
    "except",
    "finally",
    "global",
    "nonlocal",
    "assert",
    "and",
    "or",
    "not",
    "is",
    "None",
    "True",
    "False",
    "fn",
    "pub",
    "impl",
    "use",
    "mut",
    "struct",
    "match",
    "loop",
    "package",
    "func",
    "go",
    "defer",
    "chan",
    "map",
    "range",
    "select",
];

const COLORS: &[&str] = &[
    "red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink",
];

const ICON_MIN: &str = "<svg width=\"14\" height=\"14\" viewBox=\"0 0 12 12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\"><path d=\"M2.5 6h7\"/></svg>";
const ICON_MAX: &str = "<svg width=\"14\" height=\"14\" viewBox=\"0 0 12 12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\"><rect x=\"2.4\" y=\"2.4\" width=\"7.2\" height=\"7.2\" rx=\"2\"/></svg>";
const ICON_RESTORE: &str = "<svg width=\"14\" height=\"14\" viewBox=\"0 0 12 12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\"><rect x=\"2.2\" y=\"3.8\" width=\"6\" height=\"6\" rx=\"1.6\"/><path d=\"M4.2 2.4h3.9a1.7 1.7 0 0 1 1.7 1.7V8\"/></svg>";
const ICON_CLOSE: &str = "<svg width=\"14\" height=\"14\" viewBox=\"0 0 12 12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\"><path d=\"M3 3l6 6M9 3l-6 6\"/></svg>";
const ICON_TRASH: &str = "<svg width=\"14\" height=\"14\" viewBox=\"0 0 16 16\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.25\" stroke-linecap=\"round\"><path d=\"M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M6.7 7v3.8M9.3 7v3.8\"/></svg>";
const ICON_CHEV: &str = "<svg width=\"10\" height=\"10\" viewBox=\"0 0 12 12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4.5 2.5L8 6l-3.5 3.5\"/></svg>";
const BRANCH_SVG: &str = "<svg class=\"bt-br\" width=\"24\" height=\"28\" aria-hidden=\"true\"><path class=\"s\" d=\"M 10 -4 V 0\"/><path class=\"d\" d=\"M 10 7 V 28\"/><path class=\"t\" d=\"M 10 0 V 7\"/><path class=\"c\" d=\"M 10 7 A 7 7 0 0 0 17 14 H 22\"/></svg>";
const PLUS_SVG: &str = "<svg width=\"11\" height=\"11\" viewBox=\"0 0 12 12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\"><path d=\"M6 2.2v7.6M2.2 6h7.6\"/></svg>";

pub fn window_shell() -> Value {
    let tools: &[(&str, &str, &str)] = &[
        ("h1", "H1", "Heading 1"),
        ("h2", "H2", "Heading 2"),
        ("bold", "B", "Bold (Ctrl+B)"),
        ("italic", "I", "Italic (Ctrl+I)"),
        ("strike", "S", "Strikethrough"),
        ("code", "<>", "Code"),
        ("quote", "\u{201C}", "Quote"),
        ("ul", "\u{2022}", "List"),
        ("ol", "1.", "Numbered list"),
        ("task", "\u{2610}", "Task"),
        ("link", "\u{2197}", "Link (Ctrl+K)"),
        ("wiki", "[[", "Brain link"),
        ("table", "\u{229E}", "Table"),
        ("hr", "\u{2014}", "Divider"),
    ];
    let tpl = format!(
        "<header class=\"nw-bar\">\
           <span class=\"nw-dot\" aria-hidden=\"true\"></span>\
           <span class=\"nw-spacer\"></span>\
           <div class=\"nw-acts\">\
             <button type=\"button\" class=\"nw-icon\" data-act=\"color\" title=\"Note colour\" aria-label=\"Note colour\" aria-expanded=\"false\"><span class=\"nw-colordot\"></span></button>\
             <button type=\"button\" class=\"nw-icon nw-del\" data-act=\"delete\" title=\"Delete note\" aria-label=\"Delete note\">{ICON_TRASH}</button>\
           </div>\
           <div class=\"winctl\">\
             <button type=\"button\" class=\"wc-min\" data-act=\"min\" title=\"Minimize\" aria-label=\"Minimize\">{ICON_MIN}</button>\
             <button type=\"button\" class=\"wc-max\" data-act=\"max\" title=\"Maximize\" aria-label=\"Maximize\">{ICON_MAX}</button>\
             <button type=\"button\" class=\"wc-close\" data-act=\"close\" title=\"Close\" aria-label=\"Close\">{ICON_CLOSE}</button>\
           </div>\
           <div class=\"nw-colors\" hidden></div>\
         </header>\
         <div class=\"nw-main\">\
           <aside class=\"nw-side\"><nav class=\"bt nw-tree\" aria-label=\"Notes of this brain\"></nav></aside>\
           <main class=\"nw-stage\">\
             <div class=\"nw-doc\"><div class=\"nw-col\">\
               <input class=\"nw-title\" type=\"text\" aria-label=\"Note title\" autocomplete=\"off\" spellcheck=\"false\">\
               <div class=\"nw-props\"></div>\
               <div class=\"lp\"></div>\
               <div class=\"nw-links\" hidden></div>\
             </div></div>\
             <footer class=\"nw-foot\"><div class=\"nw-tools\"></div><div class=\"nw-stat\"><span class=\"nw-words\">0 words</span><span class=\"nw-saved\">Saved</span></div></footer>\
           </main>\
         </div>"
    );
    json!({
        "template": tpl,
        "tools": tools,
        "colors": COLORS,
        "icons": {
            "min": ICON_MIN, "max": ICON_MAX, "restore": ICON_RESTORE,
            "close": ICON_CLOSE, "trash": ICON_TRASH, "chev": ICON_CHEV,
            "branch": BRANCH_SVG, "plus": PLUS_SVG
        }
    })
}

fn hl_code_line(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let b = line.as_bytes();
    let mut i = 0usize;
    while i < b.len() {
        if line[i..].starts_with("//") {
            let _ = write!(
                out,
                "<span class=\"hl-com\">{}</span>",
                esc_html(&line[i..])
            );
            break;
        }
        if line[i..].starts_with("/*")
            && let Some(end) = line[i + 2..].find("*/")
        {
            let slice = &line[i..i + 2 + end + 2];
            let _ = write!(out, "<span class=\"hl-com\">{}</span>", esc_html(slice));
            i += slice.len();
            continue;
        }
        if matches!(b[i], b'"' | b'\'' | b'`') {
            let q = b[i];
            let mut k = i + 1;
            let mut closed = false;
            while k < b.len() {
                if b[k] == b'\\' && k + 1 < b.len() {
                    k += 2;
                    continue;
                }
                if b[k] == q {
                    k += 1;
                    closed = true;
                    break;
                }
                k += 1;
            }
            if closed {
                let _ = write!(
                    out,
                    "<span class=\"hl-str\">{}</span>",
                    esc_html(&line[i..k])
                );
                i = k;
                continue;
            }
        }
        let prev_w = i > 0 && (b[i - 1].is_ascii_alphanumeric() || b[i - 1] == b'_');
        if !prev_w && b[i].is_ascii_digit() {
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
                let _ = write!(
                    out,
                    "<span class=\"hl-num\">{}</span>",
                    esc_html(&line[i..k])
                );
                i = k;
                continue;
            }
        }
        if b[i].is_ascii_alphabetic() || b[i] == b'_' || b[i] == b'$' {
            let mut k = i + 1;
            while k < b.len()
                && (b[k].is_ascii_alphanumeric() || matches!(b[k], b'_' | b'$' | b'-'))
            {
                k += 1;
            }
            let word = &line[i..k];
            if KEYWORDS.contains(&word) {
                let _ = write!(out, "<span class=\"hl-key\">{}</span>", esc_html(word));
            } else {
                out.push_str(&esc_html(word));
            }
            i = k;
            continue;
        }
        let ch = line[i..].chars().next().unwrap_or('\0');
        let mut buf = [0u8; 4];
        out.push_str(&esc_html(ch.encode_utf8(&mut buf)));
        i += ch.len_utf8();
    }
    out
}

#[allow(clippy::too_many_lines)]
fn hl_inline(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut buf = String::new();
    let flush = |out: &mut String, buf: &mut String| {
        if !buf.is_empty() {
            out.push_str(&esc_html(buf));
            buf.clear();
        }
    };
    let mut i = 0usize;
    while i < raw.len() {
        let rest = &raw[i..];
        let ch = rest.chars().next().unwrap_or('\0');
        let prev = if i == 0 {
            None
        } else {
            raw[..i].chars().next_back()
        };
        if ch == '`'
            && let Some(rel) = rest[1..].find('`')
        {
            flush(&mut out, &mut buf);
            let _ = write!(
                out,
                "<span class=\"hl-code\">{}</span>",
                esc_html(&rest[..=rel + 1])
            );
            i += rel + 2;
            continue;
        }
        if rest.starts_with("[[")
            && let Some(rel) = rest[2..].find("]]")
        {
            flush(&mut out, &mut buf);
            let _ = write!(
                out,
                "<span class=\"hl-wiki\">{}</span>",
                esc_html(&rest[..rel + 4])
            );
            i += rel + 4;
            continue;
        }
        if ch == '['
            && let Some(close_br) = rest[1..].find([']', '\n'])
            && rest.as_bytes().get(1 + close_br) == Some(&b']')
            && rest[2 + close_br..].starts_with('(')
            && let Some(close_p) =
                rest[3 + close_br..].find(|c: char| c == ')' || c.is_whitespace())
            && rest.as_bytes().get(3 + close_br + close_p) == Some(&b')')
        {
            flush(&mut out, &mut buf);
            let end = 4 + close_br + close_p;
            let _ = write!(
                out,
                "<span class=\"hl-link\">{}</span>",
                esc_html(&rest[..end])
            );
            i += end;
            continue;
        }
        if rest.starts_with("**")
            && let Some(rel) = rest[2..].find("**")
        {
            flush(&mut out, &mut buf);
            let _ = write!(
                out,
                "<span class=\"hl-b\">{}</span>",
                esc_html(&rest[..rel + 4])
            );
            i += rel + 4;
            continue;
        }
        if rest.starts_with("~~")
            && let Some(rel) = rest[2..].find("~~")
        {
            flush(&mut out, &mut buf);
            let _ = write!(
                out,
                "<span class=\"hl-s\">{}</span>",
                esc_html(&rest[..rel + 4])
            );
            i += rel + 4;
            continue;
        }
        if matches!(ch, '*' | '_')
            && prev.is_none_or(|p| p.is_whitespace() || matches!(p, '(' | '[' | '{'))
            && let Some(rel) = rest[1..].find(ch)
            && rel > 0
            && rel + 1 < 180
        {
            flush(&mut out, &mut buf);
            let _ = write!(
                out,
                "<span class=\"hl-i\">{}</span>",
                esc_html(&rest[..=rel + 1])
            );
            i += rel + 2;
            continue;
        }
        if ch == '#'
            && prev.is_none_or(|p| p.is_whitespace() || matches!(p, '(' | '[' | '{' | '>'))
            && let Some(first) = rest[1..].chars().next()
            && first.is_alphanumeric()
        {
            let mut end = 1 + first.len_utf8();
            for (idx, c) in rest[end..].char_indices() {
                if c.is_alphanumeric() || matches!(c, '/' | '_' | '-') {
                    end = 1 + first.len_utf8() + idx + c.len_utf8();
                } else {
                    break;
                }
            }
            flush(&mut out, &mut buf);
            let _ = write!(
                out,
                "<span class=\"hl-tag\">{}</span>",
                esc_html(&rest[..end])
            );
            i += end;
            continue;
        }
        buf.push(ch);
        i += ch.len_utf8();
    }
    flush(&mut out, &mut buf);
    out
}

fn is_hl_hr(line: &str) -> bool {
    let t = line.trim();
    let mut mark = None;
    let mut cnt = 0usize;
    for ch in t.chars() {
        if ch.is_whitespace() {
            continue;
        }
        if !matches!(ch, '*' | '-' | '_') {
            return false;
        }
        if let Some(m) = mark {
            if m != ch {
                return false;
            }
        } else {
            mark = Some(ch);
        }
        cnt += 1;
    }
    cnt >= 3
}

fn hl_line(line: &str) -> String {
    if line.is_empty() {
        return String::new();
    }
    let hashes = line.bytes().take_while(|&b| b == b'#').count();
    if (1..=6).contains(&hashes) {
        let after_h = &line[hashes..];
        let ws = after_h.bytes().take_while(u8::is_ascii_whitespace).count();
        if ws > 0 {
            return format!(
                "<span class=\"hl-hash\">{}</span>{}<span class=\"hl-head\">{}</span>",
                esc_html(&line[..hashes]),
                esc_html(&after_h[..ws]),
                hl_inline(&after_h[ws..])
            );
        }
    }
    if is_hl_hr(line) {
        return format!("<span class=\"hl-hr\">{}</span>", esc_html(line));
    }
    let lead_ws = line.bytes().take_while(u8::is_ascii_whitespace).count();
    if line.as_bytes().get(lead_ws) == Some(&b'>') {
        let mut qend = lead_ws + 1;
        if line
            .as_bytes()
            .get(qend)
            .is_some_and(u8::is_ascii_whitespace)
        {
            qend += 1;
        }
        return format!(
            "<span class=\"hl-quotemark\">{}</span><span class=\"hl-quote\">{}</span>",
            esc_html(&line[..qend]),
            hl_inline(&line[qend..])
        );
    }
    let after_ind = &line[lead_ws..];
    let mark_len = if after_ind.starts_with(['-', '*', '+']) {
        1
    } else {
        let d = after_ind.bytes().take_while(u8::is_ascii_digit).count();
        if d > 0
            && after_ind
                .as_bytes()
                .get(d)
                .is_some_and(|&x| x == b'.' || x == b')')
        {
            d + 1
        } else {
            0
        }
    };
    if mark_len > 0 {
        let after_m = &after_ind[mark_len..];
        let m_ws = after_m.bytes().take_while(u8::is_ascii_whitespace).count();
        if m_ws > 0 {
            let body = &after_m[m_ws..];
            let task_len = if body.starts_with('[')
                && body
                    .as_bytes()
                    .get(1)
                    .is_some_and(|&c| matches!(c, b' ' | b'x' | b'X' | b'/' | b'!' | b'-'))
                && body.as_bytes().get(2) == Some(&b']')
            {
                let tws = body[3..]
                    .bytes()
                    .take_while(u8::is_ascii_whitespace)
                    .count();
                if tws > 0 { 3 + tws } else { 0 }
            } else {
                0
            };
            return format!(
                "{}<span class=\"hl-list\">{}</span>{}{}{}",
                esc_html(&line[..lead_ws]),
                esc_html(&after_ind[..mark_len]),
                esc_html(&after_m[..m_ws]),
                if task_len > 0 {
                    format!(
                        "<span class=\"hl-task\">{}</span>",
                        esc_html(&body[..task_len])
                    )
                } else {
                    String::new()
                },
                hl_inline(&body[task_len..])
            );
        }
    }
    let trimmed = line.trim();
    if trimmed.starts_with('|') && trimmed.ends_with('|') {
        return line
            .split('|')
            .map(hl_inline)
            .collect::<Vec<_>>()
            .join("<span class=\"hl-pipe\">|</span>");
    }
    if trimmed.starts_with("%%") || trimmed.ends_with("%%") {
        return format!("<span class=\"hl-meta\">{}</span>", esc_html(line));
    }
    hl_inline(line)
}

pub fn hl_markdown(src: &str) -> String {
    let mut out = Vec::new();
    let mut in_fence = false;
    for line in src.split('\n') {
        let trimmed_start = line.trim_start();
        if in_fence {
            if trimmed_start.starts_with("```") {
                in_fence = false;
                out.push(format!(
                    "<span class=\"hl-fence\">{}</span>",
                    esc_html(line)
                ));
            } else {
                out.push(format!(
                    "<span class=\"hl-codeline\">{}</span>",
                    hl_code_line(line)
                ));
            }
            continue;
        }
        if trimmed_start.starts_with("```") {
            in_fence = true;
            out.push(format!(
                "<span class=\"hl-fence\">{}</span>",
                esc_html(line)
            ));
            continue;
        }
        out.push(hl_line(line));
    }
    out.join("\n")
}

pub fn word_count(src: &str) -> usize {
    let mut count = 0usize;
    let mut in_word = false;
    for ch in src.chars() {
        let is_start = ch.is_alphanumeric();
        let is_cont = is_start || matches!(ch, '\'' | '\u{2019}' | '_' | '-');
        if in_word {
            if !is_cont {
                in_word = false;
            }
        } else if is_start {
            in_word = true;
            count += 1;
        }
    }
    count
}

fn note_backlinks_html(note: &Value, all_notes: &[Value]) -> String {
    let me_path = note.get("path").and_then(Value::as_str).unwrap_or("");
    let me_title = note
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_lowercase();
    let me_base = me_path
        .rsplit_once('/')
        .map_or(me_path, |(_, b)| b)
        .strip_suffix(".md")
        .or_else(|| {
            me_path
                .rsplit_once('/')
                .map_or(me_path, |(_, b)| b)
                .strip_suffix(".MD")
        })
        .unwrap_or_else(|| me_path.rsplit_once('/').map_or(me_path, |(_, b)| b))
        .to_lowercase();
    let me_noext = me_path
        .strip_suffix(".md")
        .or_else(|| me_path.strip_suffix(".MD"))
        .unwrap_or(me_path)
        .to_lowercase();
    let mut backlinks = Vec::new();
    let mut seen: HashSet<&str> = HashSet::new();
    for n in all_notes {
        let p = n.get("path").and_then(Value::as_str).unwrap_or("");
        if p == me_path || p.is_empty() || !seen.insert(p) {
            continue;
        }
        let matches = n.get("links").and_then(Value::as_array).is_some_and(|arr| {
            arr.iter().filter_map(Value::as_str).any(|l| {
                let tl = l.to_lowercase();
                tl == me_title || tl == me_base || tl == me_noext
            })
        });
        if matches {
            backlinks.push(n);
            if backlinks.len() >= 10 {
                break;
            }
        }
    }
    if backlinks.is_empty() {
        return String::new();
    }
    let mut s = String::from("<span class=\"nw-links-label\">Linked from</span>");
    for n in backlinks {
        let p = n.get("path").and_then(Value::as_str).unwrap_or("");
        let title = n.get("title").and_then(Value::as_str).unwrap_or("");
        let sum = n.get("summary").and_then(Value::as_str).unwrap_or(p);
        let _ = write!(
            s,
            "<button type=\"button\" class=\"nw-backlink\" data-path=\"{}\" title=\"{}\">{}</button>",
            esc_html(p),
            esc_html(sum),
            esc_html(title)
        );
    }
    s
}

pub fn note_props_and_links_html(note: &Value, all_notes: &[Value], closed_props: bool) -> Value {
    let summary = note.get("summary").and_then(Value::as_str).unwrap_or("");
    let color = note.get("color").and_then(Value::as_str).unwrap_or("");
    let updated = note.get("updated").and_then(Value::as_str).unwrap_or("");
    let tags: Vec<&str> = note
        .get("tags")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let has_props =
        !summary.is_empty() || !tags.is_empty() || !color.is_empty() || !updated.is_empty();
    let props_html = if has_props {
        let mut s = format!(
            "<button type=\"button\" class=\"nw-props-head\" aria-expanded=\"{}\"><span class=\"nw-props-chev\">{ICON_CHEV}</span><span>Properties</span></button><div class=\"nw-props-list\">",
            !closed_props
        );
        if !summary.is_empty() {
            let _ = write!(
                s,
                "<div class=\"nw-prop\"><span class=\"nw-prop-key\">summary</span><span class=\"nw-prop-val\">{}</span></div>",
                esc_html(summary)
            );
        }
        if !tags.is_empty() {
            s.push_str("<div class=\"nw-prop\"><span class=\"nw-prop-key\">tags</span><span class=\"nw-prop-val\">");
            for t in &tags {
                let _ = write!(s, "<span class=\"md-tag\">#{}</span>", esc_html(t));
            }
            s.push_str("</span></div>");
        }
        if !color.is_empty() {
            let _ = write!(
                s,
                "<div class=\"nw-prop\"><span class=\"nw-prop-key\">color</span><span class=\"nw-prop-val\"><i class=\"nw-prop-dot\" data-color=\"{}\"></i>{}</span></div>",
                esc_html(color),
                esc_html(color)
            );
        }
        if !updated.is_empty() {
            let _ = write!(
                s,
                "<div class=\"nw-prop\"><span class=\"nw-prop-key\">updated</span><span class=\"nw-prop-val\">{}</span></div>",
                esc_html(updated)
            );
        }
        s.push_str("</div>");
        s
    } else {
        String::new()
    };
    let links_html = note_backlinks_html(note, all_notes);
    json!({
        "hasProps": has_props,
        "propsHtml": props_html,
        "hasLinks": !links_html.is_empty(),
        "linksHtml": links_html,
    })
}

#[derive(Default)]
struct NoteTreeDir<'a> {
    name: String,
    path: String,
    dirs: std::collections::BTreeMap<String, NoteTreeDir<'a>>,
    notes: Vec<&'a Value>,
}

fn tree_dir_insert<'a>(root: &mut NoteTreeDir<'a>, folder: &str, note: Option<&'a Value>) {
    let mut cur = root;
    let mut acc = String::new();
    for part in folder.split('/').filter(|s| !s.is_empty()) {
        if !acc.is_empty() {
            acc.push('/');
        }
        acc.push_str(part);
        let key = part.to_lowercase();
        let dir_path = acc.clone();
        cur = cur.dirs.entry(key).or_insert_with(|| NoteTreeDir {
            name: part.to_string(),
            path: dir_path,
            ..Default::default()
        });
    }
    if let Some(n) = note {
        cur.notes.push(n);
    }
}

fn tree_dir_count(d: &NoteTreeDir<'_>) -> usize {
    d.notes.len() + d.dirs.values().map(tree_dir_count).sum::<usize>()
}

fn tree_label(n: &Value) -> String {
    if let Some(t) = n
        .get("title")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        return t.to_string();
    }
    if let Some(nm) = n
        .get("name")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        return nm.to_string();
    }
    let p = n.get("path").and_then(Value::as_str).unwrap_or("");
    let base = p.rsplit_once('/').map_or(p, |(_, b)| b);
    base.strip_suffix(".md")
        .or_else(|| base.strip_suffix(".MD"))
        .unwrap_or(base)
        .to_string()
}

fn tree_group_color<'a>(groups: &'a [Value], folder_path: &str) -> &'a str {
    let target = folder_path.to_lowercase();
    for g in groups {
        let q = g.get("query").and_then(Value::as_str).unwrap_or("").trim();
        if let Some(rest) = q.strip_prefix("path:").or_else(|| q.strip_prefix("PATH:")) {
            let trimmed = rest.trim().trim_matches('"').trim_end_matches('/');
            if trimmed.to_lowercase() == target {
                return g.get("color").and_then(Value::as_str).unwrap_or("");
            }
        }
    }
    ""
}

fn branch_svg(lit_c_first: bool) -> &'static str {
    if lit_c_first {
        "<svg class=\"bt-br\" width=\"24\" height=\"28\" aria-hidden=\"true\"><path class=\"c\" d=\"M 10 7 A 7 7 0 0 0 17 14 H 22\"/><path class=\"s\" d=\"M 10 -4 V 0\"/><path class=\"d\" d=\"M 10 7 V 28\"/><path class=\"t\" d=\"M 10 0 V 7\"/></svg>"
    } else {
        BRANCH_SVG
    }
}

struct TreeRenderCtx<'a> {
    active_path: &'a str,
    closed: &'a HashSet<String>,
    seen: &'a HashSet<String>,
    groups: &'a [Value],
    now_keys: Vec<String>,
}

#[allow(clippy::too_many_lines)]
fn write_tree_rows(
    s: &mut String,
    dir: &NoteTreeDir<'_>,
    key_base: &str,
    fresh: bool,
    ctx: &mut TreeRenderCtx<'_>,
) {
    let mut dirs_vec: Vec<&NoteTreeDir<'_>> = dir.dirs.values().collect();
    dirs_vec.sort_by_key(|a| a.name.to_lowercase());
    let mut notes_vec = dir.notes.clone();
    notes_vec.sort_by_key(|a| tree_label(a).to_lowercase());

    let total = dirs_vec.len() + notes_vec.len();
    let mut lit_idx: Option<usize> = None;
    for (idx, d) in dirs_vec.iter().enumerate() {
        if ctx.active_path.starts_with(&format!("{}/", d.path)) {
            lit_idx = Some(idx);
            break;
        }
    }
    if lit_idx.is_none() {
        for (idx, n) in notes_vec.iter().enumerate() {
            let p = n.get("path").and_then(Value::as_str).unwrap_or("");
            if p == ctx.active_path {
                lit_idx = Some(dirs_vec.len() + idx);
                break;
            }
        }
    }

    let push_enter =
        |buf: &mut String, full_key: String, idx: usize, ctx: &mut TreeRenderCtx<'_>| {
            let is_new = !ctx.seen.contains(&full_key);
            ctx.now_keys.push(full_key);
            if is_new {
                let delay = (if fresh { 50 } else { 0 }) + idx * 30;
                buf.push_str(" data-enter=\"\"");
                if delay > 0 {
                    let _ = write!(buf, " style=\"animation-delay:{delay}ms\"");
                }
            }
        };

    for (idx, d) in dirs_vec.iter().enumerate() {
        let key = format!("{key_base}d:{}", d.path);
        let in_trail = lit_idx.is_some_and(|l| idx < l);
        s.push_str("<div class=\"bt-row");
        if !ctx.closed.contains(&d.path) {
            s.push_str(" nw-has-sub");
        }
        s.push('"');
        if in_trail {
            s.push_str(" data-trail=\"\"");
        }
        push_enter(s, key.clone(), idx, ctx);
        s.push('>');
        let open = !ctx.closed.contains(&d.path);
        let _ = write!(
            s,
            "<button type=\"button\" class=\"bt-item nw-dir\" data-dir=\"{}\" aria-expanded=\"{open}\"{}{}>{}\
             <span class=\"lbl\">",
            esc_html(&d.path),
            if open { " data-open=\"\"" } else { "" },
            if lit_idx == Some(idx) {
                " data-on=\"\""
            } else {
                ""
            },
            branch_svg(in_trail)
        );
        let gc = tree_group_color(ctx.groups, &d.path);
        if !gc.is_empty() {
            let _ = write!(
                s,
                "<i class=\"nw-gdot\" data-color=\"{}\"></i>",
                esc_html(gc)
            );
        }
        let _ = write!(
            s,
            "{}</span><span class=\"lv\">{}</span></button>",
            esc_html(&d.name),
            tree_dir_count(d)
        );
        if open {
            s.push_str("<div class=\"nw-sub\">");
            write_tree_rows(s, d, &format!("{key}/"), false, ctx);
            s.push_str("</div>");
        }
        s.push_str("</div>");
    }

    for (nidx, n) in notes_vec.iter().enumerate() {
        let idx = dirs_vec.len() + nidx;
        let p = n.get("path").and_then(Value::as_str).unwrap_or("");
        let lbl = tree_label(n);
        let sum = n.get("summary").and_then(Value::as_str).unwrap_or(p);
        let color = n.get("color").and_then(Value::as_str).unwrap_or("");
        let key = format!("{key_base}n:{p}");
        let in_trail = lit_idx.is_some_and(|l| idx < l);
        let active = p == ctx.active_path;
        s.push_str("<div class=\"bt-row\"");
        if in_trail {
            s.push_str(" data-trail=\"\"");
        }
        push_enter(s, key, idx, ctx);
        s.push('>');
        let _ = write!(
            s,
            "<button type=\"button\" class=\"bt-item\" data-open-path=\"{}\" title=\"{}\"{}{}>{}\
             <span class=\"lbl\">{}</span><span class=\"lv\">{}</span></button></div>",
            esc_html(p),
            esc_html(sum),
            if active { " data-active=\"\"" } else { "" },
            if active { " aria-current=\"true\"" } else { "" },
            branch_svg(in_trail),
            esc_html(&lbl),
            if color.is_empty() {
                String::new()
            } else {
                format!(
                    "<i class=\"nw-gdot\" data-color=\"{}\"></i>",
                    esc_html(color)
                )
            }
        );
    }

    let plus_key = format!("{key_base}add:{}", dir.path);
    ctx.now_keys.push(plus_key.clone());
    let aria = if dir.path.is_empty() {
        "New note".to_string()
    } else {
        format!("New note in {}", dir.path)
    };
    let _ = write!(
        s,
        "<div class=\"bt-row last\"><button type=\"button\" class=\"bt-item bt-add\" data-add-folder=\"{}\" data-edit-key=\"{}\" aria-label=\"{}\" title=\"New note\">{BRANCH_SVG}<span class=\"lbl\">{PLUS_SVG}</span></button></div>",
        esc_html(&dir.path),
        esc_html(&plus_key),
        esc_html(&aria)
    );
    let _ = total;
}

#[allow(clippy::too_many_lines)]
pub fn note_tree_html(p: &Value) -> Value {
    let brain_name = p.get("brain").and_then(Value::as_str).unwrap_or("");
    let active_path = p.get("activePath").and_then(Value::as_str).unwrap_or("");
    let notes = p
        .get("notes")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let folders = p
        .get("folders")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let groups = p
        .get("groups")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let closed: HashSet<String> = p
        .get("closed")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(String::from)
                .collect()
        })
        .unwrap_or_default();
    let seen: HashSet<String> = p
        .get("seen")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(String::from)
                .collect()
        })
        .unwrap_or_default();

    let mut root = NoteTreeDir::default();
    for f in folders {
        if let Some(fs) = f.as_str() {
            tree_dir_insert(&mut root, fs, None);
        }
    }
    for n in notes {
        let np = n.get("path").and_then(Value::as_str).unwrap_or("");
        let folder = np.rsplit_once('/').map_or("", |(d, _)| d);
        tree_dir_insert(&mut root, folder, Some(n));
    }

    let mut top_notes = root.notes.clone();
    top_notes.sort_by(|a, b| {
        let ap = a.get("path").and_then(Value::as_str).unwrap_or("");
        let bp = b.get("path").and_then(Value::as_str).unwrap_or("");
        let ah = ap.eq_ignore_ascii_case("home.md");
        let bh = bp.eq_ignore_ascii_case("home.md");
        bh.cmp(&ah).then_with(|| {
            tree_label(a)
                .to_lowercase()
                .cmp(&tree_label(b).to_lowercase())
        })
    });
    let mut top_dirs: Vec<&NoteTreeDir<'_>> = root.dirs.values().collect();
    top_dirs.sort_by_key(|a| a.name.to_lowercase());

    let mut ctx = TreeRenderCtx {
        active_path,
        closed: &closed,
        seen: &seen,
        groups,
        now_keys: Vec::new(),
    };
    let mut s = format!(
        "<div class=\"bt-root\"><div class=\"bt-title\">{}</div><div class=\"bt-group\"{}",
        esc_html(if brain_name.is_empty() {
            "Brain"
        } else {
            brain_name
        }),
        if top_notes.is_empty() && top_dirs.is_empty() {
            " data-empty=\"\""
        } else {
            ""
        }
    );
    s.push('>');

    for n in top_notes {
        let np = n.get("path").and_then(Value::as_str).unwrap_or("");
        let sum = n.get("summary").and_then(Value::as_str).unwrap_or(np);
        let key = format!("top:n:{np}");
        let is_new = !ctx.seen.contains(&key);
        ctx.now_keys.push(key);
        s.push_str("<div class=\"bt-sec\"");
        if is_new {
            s.push_str(" data-enter=\"\"");
        }
        if np == active_path {
            s.push_str(" data-current=\"\"");
        }
        let _ = write!(
            s,
            "><div class=\"bt-head-wrap\"><button type=\"button\" class=\"bt-head\" data-open-path=\"{}\" title=\"{}\"{}><span class=\"hl\">{}</span></button></div></div>",
            esc_html(np),
            esc_html(sum),
            if np == active_path {
                " aria-current=\"true\""
            } else {
                ""
            },
            esc_html(&tree_label(n))
        );
    }

    for d in top_dirs {
        let key = format!("top:d:{}", d.path);
        let fresh = !ctx.seen.contains(&key);
        ctx.now_keys.push(key.clone());
        let open = !closed.contains(&d.path);
        s.push_str("<div class=\"bt-sec\"");
        if fresh {
            s.push_str(" data-enter=\"\"");
        }
        if open {
            s.push_str(" data-open=\"\"");
        }
        let _ = write!(
            s,
            " data-top-dir=\"{}\"><div class=\"bt-head-wrap\"><button type=\"button\" class=\"bt-head\" data-toggle-top-dir=\"{}\" aria-expanded=\"{open}\"><span class=\"hl\">",
            esc_html(&d.path),
            esc_html(&d.path)
        );
        let gc = tree_group_color(groups, &d.path);
        if !gc.is_empty() {
            let _ = write!(
                s,
                "<i class=\"nw-gdot\" data-color=\"{}\"></i>",
                esc_html(gc)
            );
        }
        let _ = write!(
            s,
            "{}</span><span class=\"tag\">{}</span></button></div><div class=\"bt-body\"><div class=\"bt-fold\"><div class=\"bt-tree\">",
            esc_html(&d.name),
            tree_dir_count(d)
        );
        write_tree_rows(&mut s, d, &format!("{key}/"), fresh, &mut ctx);
        s.push_str("</div></div></div></div>");
    }

    ctx.now_keys.push("top:add".to_string());
    let _ = write!(
        s,
        "<div class=\"bt-sec\"><div class=\"bt-head-wrap\"><button type=\"button\" class=\"bt-head bt-add\" data-add-folder=\"\" data-edit-key=\"top:add\" aria-label=\"New note\" title=\"New note\"><span class=\"hl\">{PLUS_SVG}</span></button></div></div>\
         </div></div>"
    );

    json!({ "html": s, "seen": ctx.now_keys })
}

fn utf16_to_byte(s: &str, u16_pos: usize) -> usize {
    let mut u16_acc = 0usize;
    for (bidx, ch) in s.char_indices() {
        if u16_acc >= u16_pos {
            return bidx;
        }
        u16_acc += ch.len_utf16();
    }
    s.len()
}

fn byte_to_utf16(s: &str, byte_pos: usize) -> usize {
    s[..byte_pos.min(s.len())].encode_utf16().count()
}

#[allow(clippy::too_many_lines)]
fn format_edit(v: &str, s16: usize, e16: usize, fmt: &str) -> Value {
    let sb = utf16_to_byte(v, s16);
    let eb = utf16_to_byte(v, e16.max(s16));
    let make_out = |start_b: usize, end_b: usize, text: String, sel_sb: usize, sel_eb: usize| {
        let prefix_u16 = byte_to_utf16(v, start_b);
        let text_u16 = text.encode_utf16().count();
        let ss = if sel_sb >= start_b {
            byte_to_utf16(v, start_b)
                + text[..sel_sb.saturating_sub(start_b).min(text.len())]
                    .encode_utf16()
                    .count()
        } else {
            prefix_u16
        };
        let se = if sel_eb >= start_b {
            byte_to_utf16(v, start_b)
                + text[..sel_eb.saturating_sub(start_b).min(text.len())]
                    .encode_utf16()
                    .count()
        } else {
            prefix_u16 + text_u16
        };
        json!({
            "start": byte_to_utf16(v, start_b),
            "end": byte_to_utf16(v, end_b),
            "text": text,
            "selStart": ss,
            "selEnd": se,
        })
    };

    let wrap_sel = |before: &str, after: &str, placeholder: &str| {
        let chosen = if eb > sb { &v[sb..eb] } else { placeholder };
        let rep = format!("{before}{chosen}{after}");
        let start_b = sb + before.len();
        let end_b = start_b + chosen.len();
        make_out(sb, eb, rep, start_b, end_b)
    };

    let ls = v[..sb].rfind('\n').map_or(0, |i| i + 1);
    let le = v[eb..].find('\n').map_or(v.len(), |i| eb + i);

    let prefix_lines = |prefix: &str, numbered: bool| {
        let lines: Vec<&str> = v[ls..le].split('\n').collect();
        let all_have = lines
            .iter()
            .all(|l| l.trim().is_empty() || l.starts_with(prefix));
        let next = if all_have {
            lines
                .iter()
                .map(|l| l.strip_prefix(prefix).unwrap_or(l).to_string())
                .collect::<Vec<_>>()
                .join("\n")
        } else {
            lines
                .iter()
                .enumerate()
                .map(|(i, l)| {
                    if l.trim().is_empty() {
                        (*l).to_string()
                    } else if numbered {
                        format!("{}. {l}", i + 1)
                    } else {
                        format!("{prefix}{l}")
                    }
                })
                .collect::<Vec<_>>()
                .join("\n")
        };
        let end_sel = ls + next.len();
        make_out(ls, le, next, ls, end_sel)
    };

    match fmt {
        "h1" | "h2" => {
            let level = if fmt == "h1" { 1 } else { 2 };
            let h_le = v[sb..].find('\n').map_or(v.len(), |i| sb + i);
            let line = &v[ls..h_le];
            let prefix = format!("{} ", "#".repeat(level));
            let stripped = line.trim_start_matches('#');
            let rest = if stripped.len() < line.len()
                && line.len() - stripped.len() <= 6
                && stripped.starts_with(char::is_whitespace)
            {
                stripped.trim_start()
            } else {
                line
            };
            let next = if line.starts_with(&prefix) {
                rest.to_string()
            } else {
                format!("{prefix}{rest}")
            };
            let pos = ls + next.len();
            make_out(ls, h_le, next, pos, pos)
        }
        "bold" => wrap_sel("**", "**", "bold"),
        "italic" => wrap_sel("*", "*", "italic"),
        "strike" => wrap_sel("~~", "~~", "text"),
        "code" => {
            let sel = &v[sb..eb];
            if sel.contains('\n') {
                let rep = format!("```\n{sel}\n```");
                make_out(sb, eb, rep, sb + 4, sb + 4 + sel.len())
            } else {
                wrap_sel("`", "`", "code")
            }
        }
        "quote" => prefix_lines("> ", false),
        "ul" => prefix_lines("- ", false),
        "ol" => prefix_lines("1. ", true),
        "task" => prefix_lines("- [ ] ", false),
        "link" => {
            let sel = if eb > sb { &v[sb..eb] } else { "text" };
            let rep = format!("[{sel}](url)");
            let url_start = sb + sel.len() + 3;
            make_out(sb, eb, rep, url_start, url_start + 3)
        }
        "wiki" => wrap_sel("[[", "]]", "Note"),
        "table" => {
            let t = "\n| Column | Column |\n| -- | -- |\n|  |  |\n".to_string();
            let pos = sb + t.len();
            make_out(sb, eb, t, pos, pos)
        }
        "hr" => make_out(sb, eb, "\n---\n".to_string(), sb + 5, sb + 5),
        "indent" | "outdent" => {
            let add = fmt == "indent";
            let next = v[ls..le]
                .split('\n')
                .map(|l| {
                    if l.trim().is_empty() {
                        l.to_string()
                    } else if add {
                        format!("  {l}")
                    } else if let Some(r) = l.strip_prefix("  ") {
                        r.to_string()
                    } else if let Some(r) = l.strip_prefix('\t') {
                        r.to_string()
                    } else {
                        l.to_string()
                    }
                })
                .collect::<Vec<_>>()
                .join("\n");
            let end_sel = ls + next.len();
            make_out(ls, le, next, ls, end_sel)
        }
        _ => json!(null),
    }
}

pub fn parse_blocks_at(text: &str, at: i64) -> Value {
    let mut list = crate::md::split(text, true);
    let mut idx_opt: Option<usize> = None;
    if at >= 0 {
        let total = text.encode_utf16().count();
        let p = usize::try_from(at).unwrap_or(0).min(total);
        let mut cur = list
            .iter()
            .position(|b| p >= b.from && p <= b.to)
            .unwrap_or_else(|| list.len().saturating_sub(1));
        if cur > 0 && cur < list.len() {
            let prev_extend = matches!(
                list[cur - 1].kind,
                "para" | "list" | "quote" | "callout" | "table"
            );
            if list[cur].kind == "blank" && prev_extend {
                list[cur - 1].to = list[cur].to;
                list.remove(cur);
                cur -= 1;
            }
        }
        if !list.is_empty() {
            idx_opt = Some(cur);
        }
    }
    let idx: Value = idx_opt.and_then(|i| i64::try_from(i).ok()).map_or(json!(-1), |i| json!(i));
    json!({ "list": list, "idx": idx })
}

pub fn same_shape(old: &[Value], oa: i64, blocks: &[Value], active: i64) -> bool {
    if old.len() != blocks.len() || oa != active {
        return false;
    }
    let uoa = usize::try_from(oa).ok();
    let delta = uoa
        .and_then(|i| {
            let new_to = blocks.get(i)?.get("to")?.as_i64()?;
            let old_to = old.get(i)?.get("to")?.as_i64()?;
            Some(new_to - old_to)
        })
        .unwrap_or(0);
    for (i, (a, b)) in old.iter().zip(blocks.iter()).enumerate() {
        if a.get("type") != b.get("type")
            || a.get("level").and_then(Value::as_i64).unwrap_or(0)
                != b.get("level").and_then(Value::as_i64).unwrap_or(0)
        {
            return false;
        }
        let af = a.get("from").and_then(Value::as_i64).unwrap_or(0);
        let at_v = a.get("to").and_then(Value::as_i64).unwrap_or(0);
        let bf = b.get("from").and_then(Value::as_i64).unwrap_or(0);
        let bt = b.get("to").and_then(Value::as_i64).unwrap_or(0);
        if oa < 0 || i < uoa.unwrap_or(0) {
            if af != bf || at_v != bt {
                return false;
            }
        } else if Some(i) == uoa {
            if af != bf {
                return false;
            }
        } else if bf != af + delta || bt != at_v + delta {
            return false;
        }
    }
    true
}

pub fn diff_caret_replace(src: &str, next: &str, had: bool, caret: i64, sel_end: i64) -> Value {
    if !had {
        return json!({ "caret": -1, "selEnd": -1 });
    }
    let a: Vec<u16> = src.encode_utf16().collect();
    let b: Vec<u16> = next.encode_utf16().collect();
    let mut pre = 0usize;
    while pre < a.len() && pre < b.len() && a[pre] == b[pre] {
        pre += 1;
    }
    let mut suf = 0usize;
    while suf < a.len() - pre && suf < b.len() - pre && a[a.len() - 1 - suf] == b[b.len() - 1 - suf] {
        suf += 1;
    }
    let mv = |n: i64| -> usize {
        let un = usize::try_from(n).unwrap_or(0);
        let res = if un <= pre {
            un
        } else if un >= a.len().saturating_sub(suf) {
            un.saturating_add(b.len()).saturating_sub(a.len())
        } else {
            un.min(b.len().saturating_sub(suf))
        };
        res.min(b.len())
    };
    json!({ "caret": mv(caret), "selEnd": mv(sel_end) })
}

pub fn toggle_task_line(text: &str, nth: usize) -> String {
    let mut k = 0usize;
    let mut out = String::with_capacity(text.len());
    for (idx, line) in text.split('\n').enumerate() {
        if idx > 0 {
            out.push('\n');
        }
        let mut replaced = false;
        let bytes = line.as_bytes();
        let mut i = 0usize;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let m_len = if i < bytes.len() && matches!(bytes[i], b'-' | b'*' | b'+') {
            Some(i + 1)
        } else {
            let mut j = i;
            while j < bytes.len() && bytes[j].is_ascii_digit() {
                j += 1;
            }
            if j > i && j < bytes.len() && matches!(bytes[j], b'.' | b')') {
                Some(j + 1)
            } else {
                None
            }
        };
        if let Some(after_m) = m_len
            && after_m < bytes.len()
            && bytes[after_m].is_ascii_whitespace()
        {
            let mut sp = after_m + 1;
            while sp < bytes.len() && bytes[sp].is_ascii_whitespace() {
                sp += 1;
            }
            if sp + 3 < bytes.len()
                && bytes[sp] == b'['
                && matches!(bytes[sp + 1], b' ' | b'x' | b'X' | b'/' | b'!' | b'-')
                && bytes[sp + 2] == b']'
                && bytes[sp + 3].is_ascii_whitespace()
            {
                if k == nth {
                    let next_mark = if matches!(bytes[sp + 1], b' ' | b'/' | b'!') {
                        'x'
                    } else {
                        ' '
                    };
                    out.push_str(&line[..=sp]);
                    out.push(next_mark);
                    out.push_str(&line[sp + 2..]);
                    replaced = true;
                }
                k += 1;
            }
        }
        if !replaced {
            out.push_str(line);
        }
    }
    out
}

pub fn enter_list_edit(value: &str, s_u16: usize) -> Value {
    let mut prefix_chars = 0usize;
    let mut u16_acc = 0usize;
    for ch in value.chars() {
        let len16 = ch.len_utf16();
        if u16_acc + len16 > s_u16 {
            break;
        }
        u16_acc += len16;
        prefix_chars += ch.len_utf8();
    }
    let slice = &value[..prefix_chars];
    let ls_byte = slice.rfind('\n').map_or(0, |i| i + 1);
    let ls_u16 = slice[..ls_byte].encode_utf16().count();
    let line = &slice[ls_byte..];
    let bytes = line.as_bytes();
    let mut indent_end = 0usize;
    while indent_end < bytes.len() && bytes[indent_end].is_ascii_whitespace() {
        indent_end += 1;
    }
    let indent = &line[..indent_end];
    let rest = &line[indent_end..];
    let rbytes = rest.as_bytes();
    let (marker_end, ordered_num): (usize, Option<u64>) = if !rbytes.is_empty() && matches!(rbytes[0], b'-' | b'*' | b'+') {
        (1, None)
    } else {
        let mut d = 0usize;
        while d < rbytes.len() && rbytes[d].is_ascii_digit() {
            d += 1;
        }
        if d > 0 && d < rbytes.len() && matches!(rbytes[d], b'.' | b')') {
            (d + 1, rest[..d].parse::<u64>().ok())
        } else {
            return json!({ "handled": false });
        }
    };
    let mut ws_end = marker_end;
    while ws_end < rbytes.len() && rbytes[ws_end].is_ascii_whitespace() {
        ws_end += 1;
    }
    if ws_end == marker_end {
        return json!({ "handled": false });
    }
    let marker = &rest[..marker_end];
    let after_ws = &rest[ws_end..];
    let ab = after_ws.as_bytes();
    let (has_task, content) = if ab.len() >= 4
        && ab[0] == b'['
        && matches!(ab[1], b' ' | b'x' | b'X' | b'/' | b'!' | b'-')
        && ab[2] == b']'
        && ab[3].is_ascii_whitespace()
    {
        let mut k = 4usize;
        while k < ab.len() && ab[k].is_ascii_whitespace() {
            k += 1;
        }
        (true, &after_ws[k..])
    } else {
        (false, after_ws)
    };
    if content.trim().is_empty() {
        return json!({ "handled": true, "start": ls_u16, "end": s_u16, "text": "", "sel": ls_u16 });
    }
    let next_marker = match ordered_num {
        Some(n) => format!("{}. ", n + 1),
        None => format!("{marker} "),
    };
    let insert = format!("\n{indent}{next_marker}{}", if has_task { "[ ] " } else { "" });
    let ins_u16 = insert.encode_utf16().count();
    json!({ "handled": true, "start": s_u16, "end": s_u16, "text": insert, "sel": s_u16 + ins_u16 })
}

pub fn nav_offset(text: &str, dir: &str, col: usize) -> usize {
    if dir == "up" {
        let nl = text.rfind('\n').map_or(0, |i| text[..i].encode_utf16().count() + 1);
        let tail_len = text.encode_utf16().count().saturating_sub(nl);
        nl + col.min(tail_len)
    } else {
        let nl = text.find('\n').map_or_else(|| text.encode_utf16().count(), |i| text[..i].encode_utf16().count());
        col.min(nl)
    }
}

pub fn swatches_html(active_color: &str) -> String {
    let mut out = String::from(
        "<button type=\"button\" class=\"nw-swatch nw-swatch-none\" data-color=\"\" title=\"No colour\" aria-label=\"No colour\"></button>",
    );
    for color in COLORS {
        let mut chars = color.chars();
        let title = match chars.next() {
            Some(c) => format!("{}{}", c.to_ascii_uppercase(), chars.as_str()),
            None => String::new(),
        };
        let on = if active_color == *color { " data-on=\"\"" } else { "" };
        let _ = write!(
            out,
            "<button type=\"button\" class=\"nw-swatch\" data-color=\"{color}\" title=\"{title}\" aria-label=\"{title}\"{on}></button>"
        );
    }
    out
}

pub fn dispatch(op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "ui.note.shell" => Ok(window_shell()),
        "ui.note.hl_markdown" => {
            let src = p.get("src").and_then(Value::as_str).unwrap_or("");
            Ok(json!(hl_markdown(src)))
        }
        "ui.note.word_count" => {
            let src = p.get("src").and_then(Value::as_str).unwrap_or("");
            Ok(json!(word_count(src)))
        }
        "ui.note.props_links" => {
            let note = p.get("note").unwrap_or(&Value::Null);
            let notes = p
                .get("notes")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice);
            let closed = p.get("closed").and_then(Value::as_bool).unwrap_or(false);
            Ok(note_props_and_links_html(note, notes, closed))
        }
        "ui.note.tree_html" => Ok(note_tree_html(p)),
        "ui.note.parse" => {
            let text = p.get("text").and_then(Value::as_str).unwrap_or("");
            let at = p.get("at").and_then(Value::as_i64).unwrap_or(-1);
            Ok(parse_blocks_at(text, at))
        }
        "ui.note.same_shape" => {
            let old = p.get("old").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
            let oa = p.get("oa").and_then(Value::as_i64).unwrap_or(-1);
            let blocks = p.get("blocks").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
            let active = p.get("active").and_then(Value::as_i64).unwrap_or(-1);
            Ok(json!(same_shape(old, oa, blocks, active)))
        }
        "ui.note.diff_caret" => {
            let src = p.get("src").and_then(Value::as_str).unwrap_or("");
            let next = p.get("next").and_then(Value::as_str).unwrap_or("");
            let had = p.get("had").and_then(Value::as_bool).unwrap_or(false);
            let caret = p.get("caret").and_then(Value::as_i64).unwrap_or(-1);
            let sel_end = p.get("selEnd").and_then(Value::as_i64).unwrap_or(-1);
            Ok(diff_caret_replace(src, next, had, caret, sel_end))
        }
        "ui.note.toggle_task" => {
            let text = p.get("text").and_then(Value::as_str).unwrap_or("");
            let nth = p.get("nth").and_then(Value::as_u64).and_then(|n| usize::try_from(n).ok()).unwrap_or(usize::MAX);
            Ok(json!(toggle_task_line(text, nth)))
        }
        "ui.note.enter_list" => {
            let value = p.get("value").and_then(Value::as_str).unwrap_or("");
            let s = p.get("s").and_then(Value::as_u64).and_then(|n| usize::try_from(n).ok()).unwrap_or(0);
            Ok(enter_list_edit(value, s))
        }
        "ui.note.nav_offset" => {
            let text = p.get("text").and_then(Value::as_str).unwrap_or("");
            let dir = p.get("dir").and_then(Value::as_str).unwrap_or("down");
            let col = p.get("col").and_then(Value::as_u64).and_then(|n| usize::try_from(n).ok()).unwrap_or(0);
            Ok(json!(nav_offset(text, dir, col)))
        }
        "ui.note.swatches_html" => Ok(json!(swatches_html(
            p.get("activeColor").and_then(Value::as_str).unwrap_or("")
        ))),
        "ui.note.format_edit" => {
            let v = p.get("value").and_then(Value::as_str).unwrap_or("");
            let s = p
                .get("start")
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
                .unwrap_or(0);
            let e = p
                .get("end")
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
                .unwrap_or(0);
            let fmt = p.get("fmt").and_then(Value::as_str).unwrap_or("");
            Ok(format_edit(v, s, e, fmt))
        }
        "ui.note.words_label" => {
            let n = word_count(p.get("src").and_then(Value::as_str).unwrap_or(""));
            Ok(json!(format!("{n} {}", if n == 1 { "word" } else { "words" })))
        }
        "ui.note.resolve_link" => Ok(resolve_note_link(p)),
        "ui.note.wikilink_states" => Ok(wikilink_states(p)),
        "ui.note.tools_html" => Ok(json!(tools_html())),
        _ => Err(format!("unknown note op: {op}")),
    }
}

fn note_matches_target(note: &Value, lower: &str) -> bool {
    let f = |k: &str| note.get(k).and_then(Value::as_str).unwrap_or("").to_ascii_lowercase();
    let path = f("path");
    let no_ext = path.strip_suffix(".md").unwrap_or(&path);
    f("title") == lower || f("name") == lower || no_ext == lower
}

fn resolve_note_link(p: &Value) -> Value {
    let target = p.get("target").and_then(Value::as_str).unwrap_or("").trim().to_ascii_lowercase();
    if target.is_empty() {
        return Value::Null;
    }
    let notes = p.get("notes").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
    notes
        .iter()
        .find(|n| note_matches_target(n, &target))
        .and_then(|n| n.get("path").cloned())
        .unwrap_or(Value::Null)
}

fn wikilink_states(p: &Value) -> Value {
    let targets = p.get("targets").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
    let notes = p.get("notes").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
    let out: Vec<Value> = targets
        .iter()
        .map(|t| {
            let raw = t.as_str().unwrap_or("");
            let low = raw.to_ascii_lowercase();
            let exists = !low.is_empty() && notes.iter().any(|n| note_matches_target(n, &low));
            json!({ "missing": !exists, "title": if exists { String::new() } else { format!("Create \u{201c}{raw}\u{201d}") } })
        })
        .collect();
    Value::Array(out)
}

fn tools_html() -> String {
    let tools = [
        ("h1", "H1", "Heading 1"),
        ("h2", "H2", "Heading 2"),
        ("bold", "B", "Bold (Ctrl+B)"),
        ("italic", "I", "Italic (Ctrl+I)"),
        ("strike", "S", "Strikethrough"),
        ("code", "</>", "Code"),
        ("bullet", "•", "Bullet list"),
        ("task", "☐", "Task list"),
        ("quote", "❝", "Quote"),
        ("link", "[[ ]]", "Link to a note (Ctrl+K)"),
    ];
    let mut out = String::new();
    for (id, label, title) in tools {
        let _ = write!(
            out,
            "<button type=\"button\" class=\"nw-tool\" data-fmt=\"{id}\" title=\"{}\" aria-label=\"{}\">{}</button>",
            esc_html(title),
            esc_html(title),
            esc_html(label),
        );
    }
    out
}
