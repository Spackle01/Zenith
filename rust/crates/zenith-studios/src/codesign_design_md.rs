//! Open `CoDesign` `DESIGN.md` parser, validator, serializer, and CSS var extractor (`app/studios/design/design-md.cjs`).

use regex::Regex;
use serde_json::{Map, Value, json};
use std::collections::BTreeSet;
use std::fmt::Write as _;
use std::sync::LazyLock;

const FRONTMATTER_MAX_CHARS: usize = 64 * 1024;
const BODY_PROMPT_MAX_CHARS: usize = 2200;

const FRONTMATTER_FIELDS: &[&str] = &[
    "version",
    "name",
    "description",
    "colors",
    "typography",
    "rounded",
    "spacing",
    "components",
];

const TYPOGRAPHY_KEYS: &[&str] = &[
    "fontFamily",
    "fontSize",
    "fontWeight",
    "lineHeight",
    "letterSpacing",
    "fontFeature",
    "fontVariation",
];

const COMPONENT_KEYS: &[&str] = &[
    "backgroundColor",
    "textColor",
    "typography",
    "rounded",
    "padding",
    "size",
    "height",
    "width",
];

const KNOWN_SECTION_ORDER: &[&str] = &[
    "Overview",
    "Colors",
    "Typography",
    "Layout",
    "Elevation & Depth",
    "Shapes",
    "Components",
    "Do's and Don'ts",
];

static HEX_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$").expect("hex re"));
static HEX6_SCAN_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"#[0-9a-fA-F]{6}\b").expect("hex6 scan"));
static DIM_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^-?(?:\d+(?:\.\d+)?|\.\d+)(?:px|em|rem)$").expect("dim re")
});
static HEADING_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?m)^##[ \t]+(.+?)[ \t]*$").expect("heading re"));
static CSS_VAR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"--([a-zA-Z0-9_-]+)\s*:\s*([^;}{]+);").expect("css var re"));

fn canonical_heading(h: &str) -> &str {
    match h {
        "Brand & Style" => "Overview",
        "Layout & Spacing" => "Layout",
        "Elevation" => "Elevation & Depth",
        other => other,
    }
}

fn known_section_index(h: &str) -> Option<usize> {
    KNOWN_SECTION_ORDER.iter().position(|&k| k == h)
}

fn frontmatter_block(raw: &str) -> Result<(String, String), String> {
    let normalized = raw.replace("\r\n", "\n");
    if !normalized.starts_with("---\n") {
        return Err("DESIGN.md must start with YAML frontmatter delimited by ---".to_string());
    }
    let Some(rel_end) = normalized[4..].find("\n---") else {
        return Err("DESIGN.md frontmatter closing --- delimiter is missing".to_string());
    };
    let end = 4 + rel_end;
    let after_end = if normalized.as_bytes().get(end + 4) == Some(&b'\n') {
        end + 5
    } else {
        end + 4
    };
    let fm_text = normalized[4..end].to_string();
    if fm_text.chars().count() > FRONTMATTER_MAX_CHARS {
        return Err("DESIGN.md YAML frontmatter exceeds 64KB".to_string());
    }
    let body = normalized[after_end..].trim().to_string();
    Ok((fm_text, body))
}

fn strip_yaml_comment(s: &str) -> &str {
    let bytes = s.as_bytes();
    let mut in_single = false;
    let mut in_double = false;
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\\' && in_double {
            i += 2;
            continue;
        }
        if b == b'\'' && !in_double {
            in_single = !in_single;
        } else if b == b'"' && !in_single {
            in_double = !in_double;
        } else if b == b'#' && !in_single && !in_double && (i == 0 || bytes[i - 1].is_ascii_whitespace()) {
            return s[..i].trim_end();
        }
        i += 1;
    }
    s.trim()
}

fn parse_yaml_scalar(raw: &str) -> Value {
    let s = strip_yaml_comment(raw.trim());
    if s.is_empty() || s == "null" || s == "~" {
        return Value::Null;
    }
    if s == "true" {
        return Value::Bool(true);
    }
    if s == "false" {
        return Value::Bool(false);
    }
    if s.len() >= 2 && s.starts_with('"') && s.ends_with('"') {
        if let Ok(parsed) = serde_json::from_str::<String>(s) {
            return Value::String(parsed);
        }
        return Value::String(s[1..s.len() - 1].to_string());
    }
    if s.len() >= 2 && s.starts_with('\'') && s.ends_with('\'') {
        return Value::String(s[1..s.len() - 1].replace("''", "'"));
    }
    if s.starts_with('[') && s.ends_with(']') {
        let inner = s[1..s.len() - 1].trim();
        if inner.is_empty() {
            return Value::Array(Vec::new());
        }
        return Value::Array(split_top_level(inner).into_iter().map(|p| parse_yaml_scalar(&p)).collect());
    }
    if s.starts_with('{') && s.ends_with('}') {
        let inner = s[1..s.len() - 1].trim();
        let mut map = Map::new();
        for part in split_top_level(inner) {
            if let Some((k, v)) = part.split_once(':') {
                let key = unquote_key(k.trim());
                if !key.is_empty() {
                    map.insert(key, parse_yaml_scalar(v));
                }
            }
        }
        return Value::Object(map);
    }
    if !s.contains('.') && !s.contains('e') && !s.contains('E') {
        if let Ok(i) = s.parse::<i64>() {
            return json!(i);
        }
    }
    if (s.starts_with('-') || s.starts_with('+') || s.as_bytes()[0].is_ascii_digit())
        && let Ok(f) = s.parse::<f64>()
        && f.is_finite()
        && !s.contains("px")
        && !s.contains("em")
        && !s.contains("rem")
    {
        return json!(f);
    }
    Value::String(s.to_string())
}

fn unquote_key(k: &str) -> String {
    if k.len() >= 2 && ((k.starts_with('"') && k.ends_with('"')) || (k.starts_with('\'') && k.ends_with('\''))) {
        k[1..k.len() - 1].to_string()
    } else {
        k.to_string()
    }
}

fn split_top_level(inner: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut cur = String::new();
    let mut in_single = false;
    let mut in_double = false;
    let mut depth = 0i32;
    let mut prev_esc = false;
    for ch in inner.chars() {
        if prev_esc {
            cur.push(ch);
            prev_esc = false;
            continue;
        }
        if ch == '\\' && in_double {
            cur.push(ch);
            prev_esc = true;
            continue;
        }
        if ch == '\'' && !in_double {
            in_single = !in_single;
            cur.push(ch);
        } else if ch == '"' && !in_single {
            in_double = !in_double;
            cur.push(ch);
        } else if !in_single && !in_double {
            match ch {
                '[' | '{' => {
                    depth += 1;
                    cur.push(ch);
                }
                ']' | '}' => {
                    depth = (depth - 1).max(0);
                    cur.push(ch);
                }
                ',' if depth == 0 => {
                    let t = cur.trim().to_string();
                    if !t.is_empty() {
                        parts.push(t);
                    }
                    cur.clear();
                }
                _ => cur.push(ch),
            }
        } else {
            cur.push(ch);
        }
    }
    let t = cur.trim().to_string();
    if !t.is_empty() {
        parts.push(t);
    }
    parts
}

fn insert_nested(root: &mut Map<String, Value>, path: &[String], val: Value) {
    let Some((first, rest)) = path.split_first() else {
        return;
    };
    if rest.is_empty() {
        root.insert(first.clone(), val);
        return;
    }
    let entry = root
        .entry(first.clone())
        .or_insert_with(|| Value::Object(Map::new()));
    if !entry.is_object() {
        *entry = Value::Object(Map::new());
    }
    if let Some(m) = entry.as_object_mut() {
        insert_nested(m, rest, val);
    }
}

fn push_nested(root: &mut Map<String, Value>, path: &[String], val: Value) {
    let Some((first, rest)) = path.split_first() else {
        return;
    };
    if rest.is_empty() {
        let entry = root
            .entry(first.clone())
            .or_insert_with(|| Value::Array(Vec::new()));
        if !entry.is_array() {
            *entry = Value::Array(Vec::new());
        }
        if let Some(arr) = entry.as_array_mut() {
            arr.push(val);
        }
        return;
    }
    let entry = root
        .entry(first.clone())
        .or_insert_with(|| Value::Object(Map::new()));
    if !entry.is_object() {
        *entry = Value::Object(Map::new());
    }
    if let Some(m) = entry.as_object_mut() {
        push_nested(m, rest, val);
    }
}

fn parse_yaml_object(yaml: &str) -> Result<Map<String, Value>, String> {
    let mut root = Map::new();
    let mut stack: Vec<(usize, String)> = Vec::new();
    for raw_line in yaml.lines() {
        let no_comment_if_blank = raw_line.trim();
        if no_comment_if_blank.is_empty() || no_comment_if_blank.starts_with('#') {
            continue;
        }
        let indent = raw_line.len() - raw_line.trim_start_matches(' ').len();
        let trimmed = raw_line.trim_start();
        while stack.last().is_some_and(|(ind, _)| *ind >= indent) {
            stack.pop();
        }
        if let Some(item_raw) = trimmed.strip_prefix("- ") {
            let path: Vec<String> = stack.iter().map(|(_, k)| k.clone()).collect();
            if path.is_empty() {
                return Err("DESIGN.md frontmatter must be a YAML object".to_string());
            }
            push_nested(&mut root, &path, parse_yaml_scalar(item_raw));
            continue;
        }
        let Some((k_raw, v_raw)) = trimmed.split_once(':') else {
            continue;
        };
        let key = unquote_key(k_raw.trim());
        if key.is_empty() {
            continue;
        }
        let v_clean = strip_yaml_comment(v_raw.trim());
        let mut path: Vec<String> = stack.iter().map(|(_, k)| k.clone()).collect();
        path.push(key.clone());
        if v_clean.is_empty() {
            insert_nested(&mut root, &path, Value::Object(Map::new()));
            stack.push((indent, key));
        } else {
            insert_nested(&mut root, &path, parse_yaml_scalar(v_clean));
        }
    }
    Ok(root)
}

#[derive(Debug, Clone)]
struct BodySection {
    heading: String,
    content: String,
}

fn parse_body_sections(body: &str) -> Vec<BodySection> {
    let caps: Vec<_> = HEADING_RE.captures_iter(body).collect();
    let mut sections = Vec::with_capacity(caps.len());
    for i in 0..caps.len() {
        let Some(full) = caps[i].get(0) else {
            continue;
        };
        let heading = caps[i]
            .get(1)
            .map_or("", |m| m.as_str().trim())
            .to_string();
        let start = full.end();
        let end = caps
            .get(i + 1)
            .and_then(|c| c.get(0))
            .map_or(body.len(), |m| m.start());
        let content = body[start..end].trim().to_string();
        sections.push(BodySection { heading, content });
    }
    sections
}

/// Parse `DESIGN.md` into `{ frontmatter, frontmatterText, body, bodySections }`.
pub fn parse_design_md(raw: &str) -> Result<Value, String> {
    let (fm_text, body) = frontmatter_block(raw)?;
    let fm = parse_yaml_object(&fm_text)?;
    let sections: Vec<Value> = parse_body_sections(&body)
        .into_iter()
        .map(|s| json!({ "heading": s.heading, "content": s.content }))
        .collect();
    Ok(json!({
        "frontmatter": Value::Object(fm),
        "frontmatterText": fm_text,
        "body": body,
        "bodySections": sections,
    }))
}

fn err_finding(path: &str, msg: &str) -> Value {
    json!({ "severity": "error", "path": path, "message": msg })
}

fn validate_dimension(findings: &mut Vec<Value>, val: &Value, path: &str) {
    if val == 0 || val.as_str() == Some("0") {
        return;
    }
    if let Some(s) = val.as_str()
        && DIM_RE.is_match(s)
    {
        return;
    }
    findings.push(err_finding(
        path,
        "Expected 0 or a dimension with px, em, or rem unit, e.g. \"8px\" or \"0.02em\"",
    ));
}

fn validate_dimension_or_number(findings: &mut Vec<Value>, val: &Value, path: &str) {
    if val.as_f64().is_some_and(f64::is_finite) {
        return;
    }
    validate_dimension(findings, val, path);
}

/// Validate a `DESIGN.md` document and return structured error/warning findings.
#[must_use]
#[allow(clippy::too_many_lines)]
pub fn validate_design_md(raw: &str) -> Vec<Value> {
    let mut findings = Vec::new();
    let (fm_text, body) = match frontmatter_block(raw) {
        Ok(x) => x,
        Err(e) => {
            findings.push(err_finding("frontmatter", &e));
            return findings;
        }
    };
    let fm = match parse_yaml_object(&fm_text) {
        Ok(x) => x,
        Err(e) => {
            findings.push(err_finding("frontmatter", &e));
            return findings;
        }
    };
    let sections = parse_body_sections(&body);

    for key in fm.keys() {
        if !FRONTMATTER_FIELDS.contains(&key.as_str()) {
            let hint = if key == "radius" {
                "Prefer \"rounded\" for portable corner-radius tokens"
            } else if key == "shadows" {
                "Describe shadows in the Markdown \"Elevation & Depth\" section"
            } else {
                "Prefer supported token groups for portable design data"
            };
            findings.push(json!({
                "severity": "warning",
                "path": key,
                "message": format!("Unknown top-level field \"{key}\" preserved as extension; {hint}.")
            }));
        }
    }

    if fm
        .get("name")
        .and_then(Value::as_str)
        .is_none_or(|s| s.trim().is_empty())
    {
        findings.push(err_finding("name", "name is required"));
    }
    if let Some(v) = fm.get("version")
        && !v.is_string()
    {
        findings.push(err_finding("version", "version must be a string"));
    }
    if let Some(d) = fm.get("description")
        && !d.is_string()
    {
        findings.push(err_finding("description", "description must be a string"));
    }
    if let Some(colors) = fm.get("colors") {
        if let Some(map) = colors.as_object() {
            for (name, color) in map {
                if color.as_str().is_none_or(|s| !HEX_RE.is_match(s)) {
                    findings.push(err_finding(
                        &format!("colors.{name}"),
                        "Color tokens must be sRGB hex values",
                    ));
                }
            }
        } else {
            findings.push(err_finding("colors", "colors must be a map of token names to hex colors"));
        }
    }
    if let Some(typo) = fm.get("typography") {
        if let Some(map) = typo.as_object() {
            for (token_name, raw_token) in map {
                let Some(tobj) = raw_token.as_object() else {
                    findings.push(err_finding(
                        &format!("typography.{token_name}"),
                        "Typography token must be an object, e.g. { fontFamily: \"system-ui\", fontSize: \"16px\" }",
                    ));
                    continue;
                };
                for k in tobj.keys() {
                    if !TYPOGRAPHY_KEYS.contains(&k.as_str()) {
                        findings.push(err_finding(
                            &format!("typography.{token_name}.{k}"),
                            "Unknown typography property",
                        ));
                    }
                }
                if tobj
                    .get("fontFamily")
                    .and_then(Value::as_str)
                    .is_none_or(|s| s.trim().is_empty())
                {
                    findings.push(err_finding(
                        &format!("typography.{token_name}.fontFamily"),
                        "fontFamily is required",
                    ));
                }
                if let Some(fsz) = tobj.get("fontSize") {
                    validate_dimension(&mut findings, fsz, &format!("typography.{token_name}.fontSize"));
                }
                if let Some(fw) = tobj.get("fontWeight")
                    && fw.as_f64().is_none_or(|n| !n.is_finite())
                {
                    findings.push(err_finding(
                        &format!("typography.{token_name}.fontWeight"),
                        "fontWeight must be a number",
                    ));
                }
                if let Some(lh) = tobj.get("lineHeight") {
                    validate_dimension_or_number(&mut findings, lh, &format!("typography.{token_name}.lineHeight"));
                }
                if let Some(ls) = tobj.get("letterSpacing") {
                    validate_dimension(&mut findings, ls, &format!("typography.{token_name}.letterSpacing"));
                }
            }
        } else {
            findings.push(err_finding(
                "typography",
                "typography must be a map of token names to typography objects",
            ));
        }
    }
    if let Some(rounded) = fm.get("rounded") {
        if let Some(map) = rounded.as_object() {
            for (k, v) in map {
                validate_dimension(&mut findings, v, &format!("rounded.{k}"));
            }
        } else {
            findings.push(err_finding("rounded", "rounded must be a map"));
        }
    }
    if let Some(spacing) = fm.get("spacing") {
        if let Some(map) = spacing.as_object() {
            for (k, v) in map {
                validate_dimension_or_number(&mut findings, v, &format!("spacing.{k}"));
            }
        } else {
            findings.push(err_finding("spacing", "spacing must be a map"));
        }
    }
    if let Some(comps) = fm.get("components") {
        if let Some(map) = comps.as_object() {
            for (comp_name, comp) in map {
                let Some(cobj) = comp.as_object() else {
                    findings.push(err_finding(
                        &format!("components.{comp_name}"),
                        "Component token group must be an object",
                    ));
                    continue;
                };
                for (prop, val) in cobj {
                    if !COMPONENT_KEYS.contains(&prop.as_str()) && val.is_string() {
                        findings.push(json!({
                            "severity": "warning",
                            "path": format!("components.{comp_name}.{prop}"),
                            "message": "Unknown component property preserved as extension.",
                        }));
                    }
                    if !val.is_string() {
                        findings.push(err_finding(
                            &format!("components.{comp_name}.{prop}"),
                            "Expected a string or token reference",
                        ));
                    }
                }
            }
        } else {
            findings.push(err_finding("components", "components must be a map"));
        }
    }

    let mut seen = BTreeSet::new();
    let mut last_known: Option<usize> = None;
    for s in &sections {
        let canon = canonical_heading(&s.heading).to_string();
        let Some(idx) = known_section_index(&canon) else {
            continue;
        };
        if !seen.insert(canon.clone()) {
            findings.push(err_finding(
                &format!("body.{canon}"),
                &format!("Duplicate DESIGN.md section \"{canon}\""),
            ));
            continue;
        }
        if last_known.is_some_and(|lk| idx < lk) {
            findings.push(err_finding(
                &format!("body.{canon}"),
                &format!("Section \"{canon}\" appears out of order"),
            ));
        }
        last_known = Some(last_known.map_or(idx, |lk| lk.max(idx)));
    }
    findings
}

fn ordered_sections(sections: Vec<BodySection>) -> Vec<BodySection> {
    let mut known: Vec<(usize, BodySection)> = Vec::new();
    let mut unknown: Vec<BodySection> = Vec::new();
    for s in sections {
        let canon = canonical_heading(&s.heading).to_string();
        if let Some(idx) = known_section_index(&canon) {
            known.push((
                idx,
                BodySection {
                    heading: canon,
                    content: s.content,
                },
            ));
        } else {
            unknown.push(s);
        }
    }
    known.sort_by_key(|(idx, _)| *idx);
    let mut out: Vec<BodySection> = known.into_iter().map(|(_, s)| s).collect();
    out.extend(unknown);
    out
}

fn yaml_scalar_str(v: &Value) -> String {
    match v {
        Value::Null => "null".to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        Value::String(s) => {
            if s.is_empty()
                || s.contains('\n')
                || s.contains(':')
                || s.contains('#')
                || s.starts_with(['"', '\'', '-', '[', '{', '*', '&', '!'])
            {
                serde_json::to_string(s).unwrap_or_else(|_| format!("\"{s}\""))
            } else {
                s.clone()
            }
        }
        Value::Array(_) | Value::Object(_) => serde_json::to_string(v).unwrap_or_default(),
    }
}

fn write_yaml_value(out: &mut String, key: &str, v: &Value, indent: usize) {
    let pad = " ".repeat(indent);
    match v {
        Value::Object(map) => {
            let _ = writeln!(out, "{pad}{key}:");
            for (ck, cv) in map {
                write_yaml_value(out, ck, cv, indent + 2);
            }
        }
        Value::Array(arr) => {
            let _ = writeln!(out, "{pad}{key}:");
            for item in arr {
                let _ = writeln!(out, "{pad}  - {}", yaml_scalar_str(item));
            }
        }
        other => {
            let _ = writeln!(out, "{pad}{key}: {}", yaml_scalar_str(other));
        }
    }
}

/// Serialize frontmatter + ordered body sections back to `DESIGN.md` format.
#[must_use]
pub fn serialize_design_md(frontmatter: &Value, sections_val: &Value) -> String {
    let mut fm_yaml = String::new();
    if let Some(obj) = frontmatter.as_object() {
        for &k in FRONTMATTER_FIELDS {
            if let Some(v) = obj.get(k) {
                write_yaml_value(&mut fm_yaml, k, v, 0);
            }
        }
    }
    let fm_trim = fm_yaml.trim_end();
    let raw_sections: Vec<BodySection> = sections_val
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|s| {
                    let h = s.get("heading").and_then(Value::as_str)?.trim().to_string();
                    let c = s.get("content").and_then(Value::as_str).unwrap_or("").to_string();
                    Some(BodySection { heading: h, content: c })
                })
                .collect()
        })
        .unwrap_or_default();
    let body = ordered_sections(raw_sections)
        .into_iter()
        .map(|s| format!("## {}\n\n{}", s.heading, s.content).trim_end().to_string())
        .collect::<Vec<_>>()
        .join("\n\n");
    if body.is_empty() {
        format!("---\n{fm_trim}\n---\n")
    } else {
        format!("---\n{fm_trim}\n---\n\n{body}\n")
    }
}

/// Format `DESIGN.md` compactly for system prompt injection.
#[must_use]
pub fn format_design_md_for_prompt(raw: &str) -> String {
    let Ok((fm_text, body)) = frontmatter_block(raw) else {
        return if raw.chars().count() > 3000 {
            let head: String = raw.chars().take(3000).collect();
            format!("{head}\n[truncated]")
        } else {
            raw.to_string()
        };
    };
    let sections = parse_body_sections(&body);
    let rendered = if sections.is_empty() {
        body
    } else {
        ordered_sections(sections)
            .into_iter()
            .map(|s| format!("## {}\n\n{}", s.heading, s.content).trim_end().to_string())
            .collect::<Vec<_>>()
            .join("\n\n")
    };
    let body_out = if rendered.chars().count() > BODY_PROMPT_MAX_CHARS {
        let head: String = rendered.chars().take(BODY_PROMPT_MAX_CHARS).collect();
        format!(
            "{}\n\n[DESIGN.md body truncated to {BODY_PROMPT_MAX_CHARS} chars]",
            head.trim_end()
        )
    } else {
        rendered
    };
    format!("---\n{}\n---\n\n{body_out}", fm_text.trim_end())
}

/// Extract summary metadata (`ok`, `name`, `description`, `colors`, `fonts`, `errors`, `warnings`).
#[must_use]
pub fn extract_summary_from_design_md(raw: &str) -> Value {
    let findings = validate_design_md(raw);
    let errors: Vec<Value> = findings
        .iter()
        .filter(|f| f.get("severity").and_then(Value::as_str) == Some("error"))
        .cloned()
        .collect();
    let warnings: Vec<Value> = findings
        .iter()
        .filter(|f| f.get("severity").and_then(Value::as_str) == Some("warning"))
        .cloned()
        .collect();
    let mut name = String::new();
    let mut description = String::new();
    let mut colors: Vec<String> = Vec::new();
    let mut fonts: Vec<String> = Vec::new();

    if let Ok((fm_text, _)) = frontmatter_block(raw)
        && let Ok(fm) = parse_yaml_object(&fm_text)
    {
        name = fm
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        description = fm
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        if let Some(cmap) = fm.get("colors").and_then(Value::as_object) {
            for v in cmap.values() {
                if let Some(s) = v.as_str()
                    && HEX_RE.is_match(s)
                {
                    colors.push(s.to_string());
                    if colors.len() >= 8 {
                        break;
                    }
                }
            }
        }
        if let Some(tmap) = fm.get("typography").and_then(Value::as_object) {
            let mut seen_fonts = BTreeSet::new();
            for v in tmap.values() {
                if let Some(ff) = v.get("fontFamily").and_then(Value::as_str)
                    && seen_fonts.insert(ff.to_string())
                {
                    fonts.push(ff.to_string());
                    if fonts.len() >= 5 {
                        break;
                    }
                }
            }
        }
    } else {
        let mut seen = BTreeSet::new();
        for m in HEX6_SCAN_RE.find_iter(raw) {
            let low = m.as_str().to_ascii_lowercase();
            if seen.insert(low.clone()) {
                colors.push(low);
                if colors.len() >= 8 {
                    break;
                }
            }
        }
    }

    json!({
        "ok": errors.is_empty(),
        "name": name,
        "description": description,
        "colors": colors,
        "fonts": fonts,
        "errors": errors,
        "warnings": warnings,
    })
}

/// Extract `--var: val;` declarations from CSS text.
#[must_use]
pub fn extract_from_css_vars(css_text: &str) -> Value {
    let mut vars = Map::new();
    for cap in CSS_VAR_RE.captures_iter(css_text) {
        if let (Some(k), Some(v)) = (cap.get(1), cap.get(2)) {
            vars.insert(k.as_str().to_string(), Value::String(v.as_str().trim().to_string()));
        }
    }
    Value::Object(vars)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_linear_style_design_md_cleanly() {
        let sample = "---\nversion: alpha\nname: Linear\ndescription: Clean UI.\ncolors:\n  primary: \"#5E6AD2\"\n  background: \"#08090A\"\ntypography:\n  body:\n    fontFamily: Inter, sans-serif\n    fontWeight: 400\n    lineHeight: 1.5\nrounded:\n  sm: 4px\nspacing:\n  unit: 4\n---\n\n## Overview\nCrisp.\n\n## Colors\nDark.\n";
        let sum = extract_summary_from_design_md(sample);
        assert_eq!(sum["ok"], true);
        assert_eq!(sum["name"], "Linear");
        let colors = sum["colors"].as_array().expect("colors array");
        assert!(colors.contains(&json!("#5E6AD2")));
        assert!(colors.contains(&json!("#08090A")));
        assert_eq!(sum["fonts"][0], "Inter, sans-serif");
    }

    #[test]
    fn catches_out_of_order_sections_and_bad_hex() {
        let bad = "---\nname: Bad\ncolors:\n  accent: red\n---\n\n## Colors\nHi\n\n## Overview\nOut of order\n";
        let findings = validate_design_md(bad);
        assert!(findings.iter().any(|f| f["path"] == "colors.accent"));
        assert!(findings.iter().any(|f| f["path"] == "body.Overview"));
    }

    #[test]
    fn css_vars_and_serialize_roundtrip() {
        let vars = extract_from_css_vars(":root { --accent: #2563eb; --gap: 12px; }");
        assert_eq!(vars["accent"], "#2563eb");
        assert_eq!(vars["gap"], "12px");

        let md = serialize_design_md(
            &json!({ "name": "Test", "colors": { "accent": "#111111" } }),
            &json!([{ "heading": "Brand & Style", "content": "Clean." }]),
        );
        assert!(md.contains("## Overview"));
        assert_eq!(extract_summary_from_design_md(&md)["ok"], true);
    }
}
