//! DESIGN.md frontmatter parser, heading outliner, CSS token emitter, and prompt brief extractor
//! matching `app/design-docs.cjs` cleanly without external YAML dependencies.

use regex::Regex;
use serde::Serialize;
use serde_json::{Map, Value};
use std::sync::LazyLock;

static FRONTMATTER_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\u{feff}?---\r?\n([\s\S]*?)\r?\n---\r?\n?").expect("fm re"));
static HEADING_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(#{1,6})\s+(.+?)\s*#*\s*$").expect("hd re"));
static REF_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\{([a-z-]+)\.([\w-]+)\}").expect("ref re"));
static NON_WORD_DASH_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[^\w-]+").expect("nwd re"));
static BOLD_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\*\*([^*]+)\*\*").expect("bold"));
static CODE_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"`([^`]+)`").expect("code"));
static BULLET_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*(?:[-*]|\d+\.)\s+(.*)$").expect("bullet re"));
static NO_LEAD_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^(don.?t|do not|never|avoid)\b\s*:?\s*").expect("no lead"));
static DECIMAL_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^-?\d+\.\d+$").expect("decimal re"));

/// A front matter scalar as the brief prints it: numbers the way JavaScript's `String()` does
/// (`1.0` -> `1`), empty strings and other values as nothing.
fn scalar_text(v: &Value) -> Option<String> {
    match v {
        Value::String(s) if !s.trim().is_empty() => Some(s.clone()),
        Value::Number(n) => Some(match n.as_f64() {
            Some(f) if n.is_f64() => format!("{f}"),
            _ => n.to_string(),
        }),
        _ => None,
    }
}

/// Parsed DESIGN.md document (YAML frontmatter as JSON object + remaining markdown body).
#[derive(Debug, Clone, Serialize)]
pub struct ParsedDesignDoc {
    pub front: Value,
    pub body: String,
}

/// Markdown heading outside code fences with character byte offsets.
#[derive(Debug, Clone, Serialize)]
pub struct OutlineHeading {
    pub level: usize,
    pub title: String,
    pub start: usize,
    pub end: usize,
}

/// Do / Don't rule lists extracted from a DESIGN.md section.
#[derive(Debug, Clone, Default, Serialize)]
pub struct DesignRules {
    pub dos: Vec<String>,
    pub donts: Vec<String>,
}

/// Parse DESIGN.md YAML frontmatter + Markdown body cleanly.
pub fn parse(md: &str) -> ParsedDesignDoc {
    let text = md.strip_prefix('\u{feff}').unwrap_or(md);
    if let Some(caps) = FRONTMATTER_RE.captures(text) {
        let full = caps.get(0).map_or(0, |m| m.end());
        let yaml_block = caps.get(1).map_or("", |m| m.as_str());
        let front = parse_simple_yaml(yaml_block);
        return ParsedDesignDoc {
            front,
            body: text[full..].to_string(),
        };
    }
    ParsedDesignDoc {
        front: Value::Object(Map::new()),
        body: text.to_string(),
    }
}

fn unquote(raw: &str) -> String {
    let t = raw.trim();
    if t.len() >= 2
        && ((t.starts_with('"') && t.ends_with('"')) || (t.starts_with('\'') && t.ends_with('\'')))
    {
        return t[1..t.len() - 1].replace("\\\"", "\"");
    }
    t.to_string()
}

fn parse_scalar(raw: &str) -> Value {
    let t = raw.trim();
    if t.is_empty() || t == "null" || t == "~" {
        return Value::String(String::new());
    }
    if t == "true" {
        return Value::Bool(true);
    }
    if t == "false" {
        return Value::Bool(false);
    }
    if t.starts_with('[') && t.ends_with(']') {
        let inner = &t[1..t.len() - 1];
        let items: Vec<Value> = inner
            .split(',')
            .map(|s| Value::String(unquote(s)))
            .collect();
        return Value::Array(items);
    }
    if !t.starts_with('"')
        && !t.starts_with('\'')
        && let Ok(n) = t.parse::<i64>()
    {
        return serde_json::json!(n);
    }
    // A plain decimal (`lineHeight: 1.0`, `1.32`) is a number in YAML too.
    if DECIMAL_RE.is_match(t)
        && let Ok(f) = t.parse::<f64>()
    {
        return serde_json::json!(f);
    }
    Value::String(unquote(t))
}

fn parse_simple_yaml(src: &str) -> Value {
    // Support nested indent maps up to depth 3 used by DESIGN.md frontmatter tokens.
    let mut stack: Vec<(usize, Map<String, Value>, Option<String>)> = vec![(0, Map::new(), None)];
    for raw_line in src.lines() {
        let line = raw_line.trim_end();
        if line.trim().is_empty() || line.trim_start().starts_with('#') {
            continue;
        }
        let indent = line.len() - line.trim_start().len();
        let trimmed = line.trim_start();
        while stack.len() > 1 && indent < stack.last().map_or(0, |s| s.0) {
            let (_, completed_map, _) = stack.pop().unwrap_or_default();
            if let Some((_, parent_map, Some(key))) = stack.last_mut() {
                parent_map.insert(key.clone(), Value::Object(completed_map));
            }
        }
        if let Some(colon) = trimmed.find(':') {
            let key = unquote(&trimmed[..colon]);
            if key.is_empty() || key.starts_with([':', '[', '{', '-']) {
                return Value::Object(Map::new());
            }
            let rest = trimmed[colon + 1..].trim();
            if rest.is_empty() {
                if let Some((_, map, slot)) = stack.last_mut() {
                    *slot = Some(key.clone());
                    map.insert(key, Value::Object(Map::new()));
                }
                stack.push((indent + 2, Map::new(), None));
            } else if let Some((_, map, _)) = stack.last_mut() {
                map.insert(key, parse_scalar(rest));
            }
        }
    }
    while stack.len() > 1 {
        let (_, completed_map, _) = stack.pop().unwrap_or_default();
        if let Some((_, parent_map, Some(key))) = stack.last_mut() {
            parent_map.insert(key.clone(), Value::Object(completed_map));
        }
    }
    Value::Object(stack.into_iter().next().map(|s| s.1).unwrap_or_default())
}

/// Extract headings outside fenced code blocks with offsets.
pub fn outline(body: &str) -> Vec<OutlineHeading> {
    let mut out = Vec::new();
    let mut fence = false;
    let mut pos = 0usize;
    for line in body.split('\n') {
        let tr = line.trim_start();
        if tr.starts_with("```") || tr.starts_with("~~~") {
            fence = !fence;
        } else if !fence && let Some(caps) = HEADING_RE.captures(line) {
            let level = caps.get(1).map_or(1, |m| m.as_str().len());
            let title = caps
                .get(2)
                .map_or("", |m| m.as_str())
                .replace(['*', '_', '`'], "")
                .trim()
                .to_string();
            out.push(OutlineHeading {
                level,
                title,
                start: pos,
                end: body.len(),
            });
        }
        pos += line.len() + 1;
    }
    for i in 0..out.len() {
        if i + 1 < out.len() {
            out[i].end = out[i + 1].start;
        }
    }
    out
}

/// Extract a named Markdown section down to next equal-or-higher heading.
pub fn section(body: &str, name: &str) -> Option<String> {
    let want = name
        .to_ascii_lowercase()
        .replace(['*', '_', '`'], "")
        .trim()
        .to_string();
    if want.is_empty() {
        return None;
    }
    let heads = outline(body);
    let idx = heads
        .iter()
        .position(|h| h.title.to_ascii_lowercase() == want)
        .or_else(|| {
            heads
                .iter()
                .position(|h| h.title.to_ascii_lowercase().contains(&want))
        })?;
    let level = heads[idx].level;
    let end = heads[idx + 1..]
        .iter()
        .find(|h| h.level <= level)
        .map_or(body.len(), |h| h.start);
    let start = heads[idx].start.min(body.len());
    let stop = end.min(body.len());
    Some(body[start..stop].trim().to_string())
}

fn replace_token_refs(v: &str) -> String {
    REF_RE
        .replace_all(v, |caps: &regex::Captures<'_>| {
            let g = caps.get(1).map_or("", |m| m.as_str()).to_ascii_lowercase();
            let k = caps.get(2).map_or("", |m| m.as_str());
            let prefix = match g.as_str() {
                "colors" | "color" => Some("color"),
                "shadows" | "shadow" => Some("shadow"),
                "spacing" => Some("space"),
                "rounded" | "radii" => Some("radius"),
                _ => None,
            };
            prefix.map_or_else(|| k.to_string(), |p| format!("var(--{p}-{k})"))
        })
        .into_owned()
}

fn add_ordered_keys<'a>(
    obj: &'a Map<String, Value>,
    order: &[String],
) -> Vec<(&'a String, &'a Value)> {
    let mut out = Vec::with_capacity(obj.len());
    let mut used = std::collections::BTreeSet::new();
    for k in order {
        if let Some((mk, mv)) = obj.get_key_value(k.as_str())
            && used.insert(mk.as_str())
        {
            out.push((mk, mv));
        }
    }
    for (mk, mv) in obj {
        if used.insert(mk.as_str()) {
            out.push((mk, mv));
        }
    }
    out
}

fn yaml_child_order(src: &str, group_name: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut in_group = false;
    let mut base_indent = 0usize;
    let mut child_indent: Option<usize> = None;
    for raw in src.lines() {
        let line = raw.trim_end();
        if line.trim().is_empty() || line.trim_start().starts_with('#') {
            continue;
        }
        let indent = line.len() - line.trim_start().len();
        let tr = line.trim_start();
        if !in_group {
            if let Some(colon) = tr.find(':')
                && unquote(&tr[..colon]).eq_ignore_ascii_case(group_name)
                && tr[colon + 1..].trim().is_empty()
            {
                in_group = true;
                base_indent = indent;
                child_indent = None;
            }
            continue;
        }
        if indent <= base_indent {
            break;
        }
        if child_indent.is_none() {
            child_indent = Some(indent);
        }
        if child_indent == Some(indent)
            && let Some(colon) = tr.find(':')
        {
            let k = unquote(&tr[..colon]);
            if !k.is_empty() {
                out.push(k);
            }
        }
    }
    out
}

/// Emit `:root { ... }` CSS custom properties from DESIGN.md frontmatter preserving optional YAML order.
pub fn tokens_css(front: &Value, max: usize, type_max: usize) -> String {
    tokens_css_with_yaml(front, max, type_max, None)
}

fn tokens_css_with_yaml(
    front: &Value,
    max: usize,
    type_max: usize,
    raw_yaml: Option<&str>,
) -> String {
    let mut lines = Vec::new();
    let add_map = |lines: &mut Vec<String>, key: &str, prefix: &str| {
        if let Some(obj) = front.get(key).and_then(Value::as_object) {
            let order = raw_yaml
                .map(|y| yaml_child_order(y, key))
                .unwrap_or_default();
            for (k, v) in add_ordered_keys(obj, &order) {
                if k.eq_ignore_ascii_case("description") {
                    continue;
                }
                let Some(val_str) = scalar_text(v) else {
                    continue;
                };
                let clean_key = NON_WORD_DASH_RE.replace_all(k, "-");
                lines.push(format!(
                    "  --{prefix}-{clean_key}: {};",
                    replace_token_refs(&val_str)
                ));
            }
        }
    };
    add_map(&mut lines, "colors", "color");
    if let Some(typo) = front.get("typography").and_then(Value::as_object) {
        let mut shown = 0usize;
        let t_order = raw_yaml
            .map(|y| yaml_child_order(y, "typography"))
            .unwrap_or_default();
        for (k, t) in add_ordered_keys(typo, &t_order) {
            if shown >= type_max {
                break;
            }
            let Some(tobj) = t.as_object() else {
                continue;
            };
            shown += 1;
            let mut bits = Vec::new();
            for field in ["fontFamily", "fontSize", "fontWeight"] {
                if let Some(s) = tobj.get(field).and_then(scalar_text) {
                    bits.push(s);
                }
            }
            // `lineHeight: 1` and `lineHeight: 1.0` are numbers, not strings: print them too.
            // A zero says nothing (as in the JavaScript original: `t.lineHeight ? ... : ''`).
            let nonzero = |v: &Value| -> Option<String> {
                if v.as_f64() == Some(0.0) {
                    None
                } else {
                    scalar_text(v)
                }
            };
            if let Some(lh) = tobj.get("lineHeight").and_then(nonzero) {
                bits.push(format!("/{lh}"));
            }
            if let Some(ls) = tobj.get("letterSpacing").and_then(nonzero) {
                bits.push(format!("tracking {ls}"));
            }
            if !bits.is_empty() {
                lines.push(format!("  /* type {k}: {} */", bits.join(" ")));
            }
        }
    }
    add_map(&mut lines, "rounded", "radius");
    add_map(&mut lines, "radii", "radius");
    add_map(&mut lines, "spacing", "space");
    add_map(&mut lines, "shadows", "shadow");
    lines.truncate(max);
    format!(":root {{\n{}\n}}", lines.join("\n"))
}

fn clean_inline(s: &str) -> String {
    let a = BOLD_RE.replace_all(s, "$1");
    let b = CODE_RE.replace_all(&a, "$1");
    b.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn cut_str(s: &str, n: usize) -> String {
    if s.chars().count() > n {
        let head: String = s.chars().take(n.saturating_sub(1)).collect();
        format!("{}…", head.trim_end())
    } else {
        s.to_string()
    }
}

/// Extract Do and Don't bullet rules from body markdown.
pub fn rules(body: &str) -> DesignRules {
    let sec = section(body, "do's and don'ts")
        .or_else(|| section(body, "dos and donts"))
        .or_else(|| section(body, "don'ts"))
        .unwrap_or_default();
    let mut out = DesignRules::default();
    if sec.is_empty() {
        return out;
    }
    let mut mode = "";
    for raw in sec.lines() {
        let trimmed = raw.trim_start();
        if trimmed.starts_with("##")
            && let Some(sp) = trimmed.find(char::is_whitespace)
        {
            let t = trimmed[sp..].trim().to_ascii_lowercase();
            if t.starts_with("don") || t.starts_with("avoid") || t.starts_with("never") {
                mode = "donts";
            } else if t.starts_with("do") || t.starts_with("always") {
                mode = "dos";
            }
            continue;
        }
        if let Some(caps) = BULLET_RE.captures(raw) {
            let text = replace_token_refs(&clean_inline(caps.get(1).map_or("", |m| m.as_str())));
            let low = text.to_ascii_lowercase();
            let has_negative = NO_LEAD_RE.is_match(&text);
            let has_positive = low.starts_with("do ") || low.starts_with("do:");
            let target = if has_negative {
                "donts"
            } else if has_positive {
                "dos"
            } else if mode == "donts" {
                "donts"
            } else {
                "dos"
            };
            let stripped = NO_LEAD_RE.replace(&text, "").into_owned();
            let final_txt = stripped
                .strip_prefix("Do:")
                .or_else(|| stripped.strip_prefix("do:"))
                .or_else(|| stripped.strip_prefix("Do "))
                .or_else(|| stripped.strip_prefix("do "))
                .map_or(stripped.clone(), |s| s.trim_start().to_string());
            if target == "donts" {
                out.donts.push(final_txt);
            } else {
                out.dos.push(final_txt);
            }
        }
    }
    out
}

/// Compact DESIGN.md brief injected into model context.
pub fn brief(entry_desc: &str, md: &str, limit: usize) -> String {
    let n = if limit == 0 { 3800 } else { limit };
    let text_clean = md.strip_prefix('\u{feff}').unwrap_or(md);
    let raw_yaml = FRONTMATTER_RE
        .captures(text_clean)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str());
    let parsed = parse(md);
    let mut parts = Vec::new();
    let css = tokens_css_with_yaml(&parsed.front, 30, 6, raw_yaml);
    parts.push(format!(
        "Tokens (put these in :root and use the variables, do not invent values):\n{css}"
    ));
    let idea = if let Some(ov) = section(&parsed.body, "overview") {
        let without_h = ov.find('\n').map_or(ov.as_str(), |i| &ov[i + 1..]);
        clean_inline(without_h)
    } else {
        let fd = parsed
            .front
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or(entry_desc);
        clean_inline(fd)
    };
    if !idea.is_empty() {
        parts.push(format!("The idea: {}", cut_str(&idea, 650)));
    }
    let r = rules(&parsed.body);
    if !r.dos.is_empty() {
        let list: Vec<String> = r
            .dos
            .iter()
            .take(6)
            .map(|l| format!("- {}", cut_str(l, 170)))
            .collect();
        parts.push(format!("Do:\n{}", list.join("\n")));
    }
    if !r.donts.is_empty() {
        let list: Vec<String> = r
            .donts
            .iter()
            .take(6)
            .map(|l| format!("- {}", cut_str(l, 170)))
            .collect();
        parts.push(format!("Don't:\n{}", list.join("\n")));
    }
    while parts.join("\n\n").chars().count() > n && parts.len() > 2 {
        parts.pop();
    }
    let mut text = parts.join("\n\n");
    if text.chars().count() > n {
        let head: String = text.chars().take(n.saturating_sub(1)).collect();
        text = format!("{head}…");
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numeric_line_heights_are_printed_like_javascript() {
        let md = "---\nname: T\ncolors:\n  ink: \"#111111\"\ntypography:\n  a:\n    fontFamily: Inter\n    fontWeight: 700\n    lineHeight: 1\n  b:\n    fontFamily: Inter\n    lineHeight: 1.0\n  c:\n    fontFamily: Inter\n    lineHeight: 1.32\n    letterSpacing: \"-0.02em\"\n  d:\n    fontFamily: Inter\n    lineHeight: 0.9\n    letterSpacing: 0\n---\n# T\n";
        let css = tokens_css(&parse(md).front, 30, 6);
        assert!(css.contains("/* type a: Inter 700 /1 */"), "{css}");
        assert!(css.contains("/* type b: Inter /1 */"), "{css}");
        assert!(
            css.contains("/* type c: Inter /1.32 tracking -0.02em */"),
            "{css}"
        );
        assert!(css.contains("/* type d: Inter /0.9 */"), "{css}");
    }
}
