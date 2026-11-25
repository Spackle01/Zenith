//! News column feed extractors (CSV, JSON, log tail) & template validation matching `app/news.cjs`.

use regex::Regex;
use serde::Serialize;
use serde_json::{Map, Value, json};
use std::sync::LazyLock;

static RATIO_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)(\d+)\s*(?:/|of)\s*(\d+)").expect("ratio re"));
static PCT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(\d+(?:\.\d+)?)\s*%").expect("pct re"));
static NUM_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"-?\d+(?:\.\d+)?").expect("num re"));
static KV_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(.+?)\s*[:=]\s*(-?\d+(?:[.,]\d+)?)\s*%?$").expect("kv re"));

pub const TEMPLATES: &[&str] = &[
    "progress",
    "picture",
    "gallery",
    "stat",
    "bars",
    "milestone",
    "finding",
    "steps",
    "files",
    "alert",
    "line",
    "spark",
    "columns",
    "donut",
    "gauge",
    "dots",
    "rings",
    "compare",
    "ranking",
];
pub const TONES: &[&str] = &["plain", "good", "warn"];

fn is_half(template: &str) -> bool {
    matches!(
        template,
        "stat" | "spark" | "milestone" | "picture" | "gauge" | "dots"
    )
}

fn keep_limit(template: &str) -> usize {
    match template {
        "steps" => 7,
        "gallery" => 4,
        "line" | "spark" | "dots" => 24,
        "columns" => 8,
        "compare" => 2,
        "rings" => 3,
        _ => 6,
    }
}

/// Extract chart/metric fields from CSV or TSV file contents.
pub fn csv_fields(text: &str) -> Value {
    let rows: Vec<Vec<String>> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(|l| {
            l.split([',', ';', '\t'])
                .map(|c| c.trim().to_string())
                .collect()
        })
        .collect();
    if rows.is_empty() {
        return json!({});
    }
    let parse_f = |s: &str| {
        s.replace(',', ".")
            .parse::<f64>()
            .ok()
            .filter(|n| n.is_finite())
    };
    let has_header = rows[0].len() > 1 && parse_f(&rows[0][1]).is_none();
    let body = if has_header { &rows[1..] } else { &rows[..] };
    if body.is_empty() {
        return json!({});
    }
    if body[0].len() == 1 {
        let items: Vec<f64> = body.iter().filter_map(|r| parse_f(&r[0])).collect();
        return json!({ "items": items });
    }
    let items: Vec<Value> = body
        .iter()
        .filter_map(|r| {
            let label = r.first()?;
            let val = r.get(1).and_then(|s| parse_f(s))?;
            Some(json!({ "label": label, "value": val }))
        })
        .collect();
    json!({ "items": items })
}

/// Extract number/value/last line summary from a plain-text log file.
pub fn text_fields(text: &str, template: &str) -> Value {
    let last = text
        .lines()
        .map(str::trim)
        .rfind(|l| !l.is_empty())
        .unwrap_or("");
    let mut out = Map::new();
    if matches!(template, "finding" | "milestone" | "alert") {
        let clipped: String = last.chars().take(100).collect();
        out.insert("text".to_string(), json!(clipped));
    }
    if let Some(c) = RATIO_RE.captures(last) {
        let a = c.get(1).map_or("", |m| m.as_str());
        let b = c.get(2).map_or("", |m| m.as_str());
        out.insert("number".to_string(), json!(format!("{a}/{b}")));
        if let (Ok(an), Ok(bn)) = (a.parse::<f64>(), b.parse::<f64>())
            && bn > 0.0
        {
            out.insert("value".to_string(), json!(an / bn));
        }
    } else if let Some(c) = PCT_RE.captures(last) {
        let p = c.get(1).map_or("", |m| m.as_str());
        out.insert("number".to_string(), json!(format!("{p}%")));
        if let Ok(pn) = p.parse::<f64>() {
            out.insert("value".to_string(), json!(pn / 100.0));
        }
    } else if let Some(m) = NUM_RE.find(last) {
        out.insert("number".to_string(), json!(m.as_str()));
    }
    Value::Object(out)
}

/// Extract recognized news fields from raw JSON text.
pub fn json_fields(text: &str) -> Result<Value, String> {
    let j: Value = serde_json::from_str(text).map_err(|_| "is not valid JSON".to_string())?;
    match j {
        Value::Array(arr) => Ok(json!({ "items": arr })),
        Value::Object(obj) => {
            let mut out = Map::new();
            for k in [
                "title", "text", "tag", "detail", "tone", "value", "number", "delta", "unit",
                "items", "bars", "steps", "files", "images", "points", "values",
            ] {
                if let Some(v) = obj.get(k) {
                    out.insert(k.to_string(), v.clone());
                }
            }
            Ok(Value::Object(out))
        }
        other => Ok(json!({ "number": other.to_string() })),
    }
}

/// Normalize heterogeneous news `items` list entries cleanly for UI charts & lists.
#[derive(Debug, Clone, Serialize)]
pub struct NormalizedDot {
    pub state: String,
}

/// Parse `"6/10"`, `"6 of 10"`, `"6 von 10"` into dot states.
pub fn cells_of(text: &str) -> Option<Vec<NormalizedDot>> {
    let c = RATIO_RE.captures(text.trim())?;
    let a: usize = c.get(1)?.as_str().parse().ok()?;
    let b: usize = c.get(2)?.as_str().parse().ok()?;
    if b == 0 {
        return None;
    }
    let total = b.clamp(1, keep_limit("dots"));
    let done = ((a * total + (b / 2)) / b).min(total);
    Some(
        (0..total)
            .map(|i| NormalizedDot {
                state: match i.cmp(&done) {
                    std::cmp::Ordering::Less => "done",
                    std::cmp::Ordering::Equal => "active",
                    std::cmp::Ordering::Greater => "todo",
                }
                .to_string(),
            })
            .collect(),
    )
}

/// Normalize a single string `"Label: 42%"` or object/number into a map.
pub fn obj_of(v: &Value) -> Map<String, Value> {
    if let Some(obj) = v.as_object() {
        return obj.clone();
    }
    if let Some(n) = v.as_f64() {
        let mut m = Map::new();
        m.insert("value".to_string(), json!(n));
        return m;
    }
    let s = v.as_str().unwrap_or("").trim();
    if let Ok(n) = s
        .trim_end_matches('%')
        .trim()
        .replace(',', ".")
        .parse::<f64>()
        && n.is_finite()
    {
        let mut m = Map::new();
        m.insert("value".to_string(), json!(n));
        return m;
    }
    if let Some(c) = KV_RE.captures(s) {
        let lbl = c.get(1).map_or("", |m| m.as_str());
        let val = c
            .get(2)
            .map_or("", |m| m.as_str())
            .replace(',', ".")
            .parse::<f64>()
            .unwrap_or(0.0);
        let mut m = Map::new();
        m.insert("label".to_string(), json!(lbl));
        m.insert("value".to_string(), json!(val));
        return m;
    }
    let mut m = Map::new();
    m.insert("label".to_string(), json!(s));
    m
}

pub fn default_size_for(template: &str) -> &'static str {
    if is_half(template) && template != "picture" {
        "half"
    } else {
        "full"
    }
}

use std::collections::{BTreeMap, BTreeSet};

const SUGGEST: &[&str] = &[
    "line",
    "columns",
    "donut",
    "gauge",
    "dots",
    "rings",
    "compare",
    "ranking",
    "stat",
    "picture",
    "gallery",
    "bars",
    "steps",
    "files",
    "spark",
    "finding",
    "milestone",
    "alert",
    "progress",
];
const BAR_STATES: &[&str] = &["done", "working", "queued", "failed"];
const STEP_STATES: &[&str] = &["done", "active", "todo"];
pub const MAX_ITEMS: usize = 10;
pub const MAX_LEAD: usize = 4;
pub const MAX_MANAGER: usize = 3;
pub const SAME_MAX: usize = 2;
pub const CROWDED: usize = 8;
const OLD_MS: i64 = 15 * 60_000;
const CROWD_OLD_MS: i64 = 2 * 60_000;

fn one_clean(v: Option<&Value>, max: usize) -> String {
    let raw = match v {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    };
    let s: String = raw
        .chars()
        .map(|c| {
            if matches!(c, '\u{0000}'..='\u{001f}' | '\u{007f}') {
                ' '
            } else {
                c
            }
        })
        .collect();
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim()
        .chars()
        .take(max)
        .collect()
}

fn long_clean(v: Option<&Value>, max: usize) -> String {
    let raw = match v {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    };
    raw.chars()
        .filter(|&c| {
            c != '\r'
                && !matches!(
                    c,
                    '\u{0000}'..='\u{0008}' | '\u{000b}' | '\u{000c}' | '\u{000e}'..='\u{001f}' | '\u{007f}'
                )
        })
        .collect::<String>()
        .trim()
        .chars()
        .take(max)
        .collect()
}

fn slug_of(raw: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = true;
    for ch in raw.to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_dash = false;
        } else if !prev_dash {
            out.push('-');
            prev_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    out.chars().take(40).collect()
}

fn one_of<'a>(v: Option<&Value>, list: &[&'a str], fallback: &'a str) -> &'a str {
    let s = v.and_then(Value::as_str).unwrap_or("").to_ascii_lowercase();
    list.iter().find(|&&x| x == s).copied().unwrap_or(fallback)
}

fn round3(x: f64) -> f64 {
    (x * 1000.0).round() / 1000.0
}

fn parse_unit(v: Option<&Value>) -> Option<f64> {
    let val = v?;
    if val.is_null() || val.is_boolean() {
        return None;
    }
    let mut x = if let Some(n) = val.as_f64() {
        n
    } else {
        let t = val.as_str()?.trim();
        if t.is_empty() {
            return None;
        }
        t.trim_end_matches('%')
            .trim()
            .replace(',', ".")
            .parse::<f64>()
            .ok()?
    };
    if !x.is_finite() {
        return None;
    }
    if x > 1.0 && x <= 100.0 {
        x /= 100.0;
    }
    Some(x.clamp(0.0, 1.0))
}

fn parse_num(v: Option<&Value>) -> Option<f64> {
    let val = v?;
    if val.is_null() || val.is_boolean() {
        return None;
    }
    let x = if let Some(n) = val.as_f64() {
        n
    } else {
        let t = val.as_str()?.trim();
        if t.is_empty() {
            return None;
        }
        t.replace(',', ".").parse::<f64>().ok()?
    };
    if x.is_finite() { Some(round3(x)) } else { None }
}

fn pick<'a>(o: &'a Map<String, Value>, names: &[&str]) -> Option<&'a Value> {
    for &n in names {
        if let Some(v) = o.get(n)
            && !v.is_null()
            && v.as_str() != Some("")
        {
            return Some(v);
        }
    }
    None
}

fn raw_list(o: &Value) -> Option<&Value> {
    for k in [
        "items", "bars", "steps", "files", "images", "points", "values",
    ] {
        if let Some(v) = o.get(k) {
            return Some(v);
        }
    }
    None
}

fn list_of(raw: Option<&Value>) -> Vec<Value> {
    match raw {
        Some(Value::Array(arr)) => arr.clone(),
        Some(Value::String(s)) => s
            .split(['\n', ';', ','])
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(|t| json!(t))
            .collect(),
        Some(Value::Object(map)) => map
            .iter()
            .map(|(k, v)| json!({ "label": k, "value": v }))
            .collect(),
        _ => Vec::new(),
    }
}

fn needs_desc_and_example(template: &str) -> (&'static str, Value) {
    match template {
        "progress" => (
            "value (0-1) or items",
            json!({ "key": "build", "template": "progress", "value": 0.4, "title": "Page build", "items": [{ "label": "Hero", "value": 1 }, { "label": "Footer", "value": 0.2 }] }),
        ),
        "picture" => (
            "image (a workspace path or https link)",
            json!({ "key": "hero", "template": "picture", "image": "site/hero.png", "title": "Hero section", "text": "First look" }),
        ),
        "gallery" => (
            "items: pictures",
            json!({ "key": "looks", "template": "gallery", "title": "Looks tried", "items": [{ "src": "a.png", "caption": "Forest" }, { "src": "b.png", "caption": "Mono" }] }),
        ),
        "stat" => (
            "number (or value)",
            json!({ "key": "species", "template": "stat", "number": "46", "title": "species found", "delta": "+3" }),
        ),
        "bars" => (
            "items: [{label, value 0-1}]",
            json!({ "key": "parts", "template": "bars", "title": "Parts", "items": [{ "label": "Intro", "value": 1 }, { "label": "Habitat", "value": 0.5 }] }),
        ),
        "milestone" => (
            "title",
            json!({ "key": "facts", "template": "milestone", "title": "Facts verified", "text": "Three sources agree." }),
        ),
        "finding" => (
            "title or text",
            json!({ "key": "father", "template": "finding", "title": "The male carries the young", "text": "Only animals where the father gets pregnant." }),
        ),
        "steps" => (
            "items: [{text, state: done|active|todo}]",
            json!({ "key": "plan", "template": "steps", "title": "Plan", "items": [{ "text": "Facts", "state": "done" }, { "text": "Build", "state": "active" }, { "text": "Check" }] }),
        ),
        "files" => (
            "items: workspace paths of finished files",
            json!({ "key": "out", "template": "files", "title": "Ready", "items": ["site/index.html", "site/facts.md"] }),
        ),
        "alert" => (
            "title or text",
            json!({ "key": "blocked", "template": "alert", "title": "Slide 7 is hard to read", "text": "Contrast 3.1:1, needs 4.5:1." }),
        ),
        "line" => (
            "items: at least 2 numbers",
            json!({ "key": "speed", "template": "line", "title": "Seconds per slide", "unit": "s", "items": [4.2, 3.9, 3.1, 2.6, 2.1] }),
        ),
        "spark" => (
            "items: at least 2 numbers",
            json!({ "key": "render", "template": "spark", "number": "2.1 s", "title": "per slide", "items": [4.2, 3.1, 2.1] }),
        ),
        "columns" => (
            "items: [{label, value}]",
            json!({ "key": "week", "template": "columns", "title": "Slides per day", "items": [{ "label": "Mon", "value": 4 }, { "label": "Tue", "value": 7 }, { "label": "Wed", "value": 6 }] }),
        ),
        "donut" => (
            "items: [{label, value}] (shares)",
            json!({ "key": "mix", "template": "donut", "title": "Where the time went", "items": [{ "label": "Research", "value": 12 }, { "label": "Build", "value": 30 }, { "label": "Check", "value": 8 }] }),
        ),
        "gauge" => (
            "value (0-1) or number \"72%\"",
            json!({ "key": "quality", "template": "gauge", "value": 0.72, "title": "Quality score" }),
        ),
        "dots" => (
            "number \"6/10\"",
            json!({ "key": "slides", "template": "dots", "number": "6/10", "title": "Slides built" }),
        ),
        "rings" => (
            "items: up to 3 [{label, value 0-1}]",
            json!({ "key": "goals", "template": "rings", "title": "Goals", "items": [{ "label": "Facts", "value": 1 }, { "label": "Look", "value": 0.6 }, { "label": "Build", "value": 0.3 }] }),
        ),
        "compare" => (
            "items: two [{label, value}] (before, after)",
            json!({ "key": "speed-up", "template": "compare", "title": "Render time", "unit": "s", "items": [{ "label": "Before", "value": 4.2 }, { "label": "After", "value": 1.6 }] }),
        ),
        _ => (
            "items: [{label, value}]",
            json!({ "key": "sources", "template": "ranking", "title": "Best sources", "items": [{ "label": "NOAA", "value": 9 }, { "label": "FishBase", "value": 7 }] }),
        ),
    }
}

fn refuse(template: &str) -> String {
    let (need, ex) = needs_desc_and_example(template);
    let mut parts = Vec::new();
    if let Some(obj) = ex.as_object() {
        for k in [
            "key", "template", "image", "number", "value", "delta", "unit", "title", "text",
            "items",
        ] {
            if let Some(v) = obj.get(k) {
                parts.push(format!("\"{k}\":{v}"));
            }
        }
    }
    let ordered = if parts.is_empty() {
        ex.to_string()
    } else {
        format!("{{{}}}", parts.join(","))
    };
    format!("{template} needs {need}. Example: {ordered}")
}

/// Expose all 19 template `NEEDS` entries matching `app/news.cjs`.
pub fn all_needs() -> Value {
    let mut map = serde_json::Map::new();
    for &t in TEMPLATES {
        let (desc, ex) = needs_desc_and_example(t);
        map.insert(t.to_string(), json!([desc, ex]));
    }
    Value::Object(map)
}

fn bar_shape(o: &Map<String, Value>) -> Value {
    let val = parse_unit(pick(
        o,
        &["value", "v", "y", "n", "count", "amount", "score"],
    ));
    let def_state = if val.is_some_and(|x| x >= 1.0) {
        "done"
    } else {
        "working"
    };
    let state = one_of(o.get("state"), BAR_STATES, def_state);
    let final_val = round3(val.unwrap_or(if state == "done" { 1.0 } else { 0.0 }));
    json!({
        "label": one_clean(pick(o, &["label", "name", "text", "title", "x"]), 36),
        "value": final_val,
        "state": state,
        "note": one_clean(o.get("note"), 24),
    })
}

fn shape_item(template: &str, o: &Map<String, Value>, resolved: &Value) -> Option<Value> {
    match template {
        "progress" | "bars" => Some(bar_shape(o)),
        "steps" => Some(json!({
            "label": one_clean(pick(o, &["label", "name", "text", "title", "x"]), 72),
            "state": one_of(o.get("state").or_else(|| o.get("status")), STEP_STATES, "todo"),
        })),
        "files" => {
            let raw_p = one_clean(
                pick(o, &["path", "file", "src", "name"]).or_else(|| o.get("label")),
                400,
            );
            let f = resolved
                .get("files")
                .and_then(|m| m.get(&raw_p))
                .filter(|v| v.is_object())?;
            let path = f["path"].as_str()?;
            let name = f["name"].as_str().unwrap_or("");
            let label = one_clean(o.get("label"), 36);
            let note = one_clean(o.get("note"), 24);
            let mut out = json!({ "path": path, "name": name });
            if let Some(m) = out.as_object_mut() {
                if let Some(sz) = f.get("size").filter(|v| v.as_u64().unwrap_or(0) > 0) {
                    m.insert("size".to_string(), sz.clone());
                }
                if !label.is_empty() && label != name {
                    m.insert("label".to_string(), json!(label));
                }
                if !note.is_empty() {
                    m.insert("note".to_string(), json!(note));
                }
            }
            Some(out)
        }
        "gallery" => {
            let raw_s = one_clean(pick(o, &["src", "image", "path", "url", "label"]), 400);
            let src = resolved
                .get("images")
                .and_then(|m| m.get(&raw_s))
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())?;
            Some(json!({
                "src": src,
                "caption": one_clean(pick(o, &["caption", "text", "title"]), 36),
            }))
        }
        "line" | "spark" => {
            let v = parse_num(pick(
                o,
                &["value", "v", "y", "n", "count", "amount", "score"],
            ))?;
            Some(json!({
                "label": one_clean(pick(o, &["label", "name", "text", "title", "x"]), 36),
                "value": v,
            }))
        }
        "columns" | "donut" | "ranking" | "compare" => {
            let v = parse_num(pick(
                o,
                &["value", "v", "y", "n", "count", "amount", "score"],
            ))?;
            Some(json!({
                "label": one_clean(pick(o, &["label", "name", "text", "title", "x"]), 36),
                "value": v.max(0.0),
                "note": one_clean(o.get("note"), 24),
                "state": if o.get("state").and_then(Value::as_str) == Some("active") { "active" } else { "" },
            }))
        }
        "rings" => {
            let v = parse_unit(pick(
                o,
                &["value", "v", "y", "n", "count", "amount", "score"],
            ))?;
            Some(json!({
                "label": one_clean(pick(o, &["label", "name", "text", "title", "x"]), 36),
                "value": round3(v),
                "note": one_clean(o.get("note"), 24),
            }))
        }
        "dots" => Some(json!({
            "state": one_of(o.get("state").or_else(|| o.get("status")).or_else(|| o.get("label")), STEP_STATES, "todo"),
        })),
        _ => None,
    }
}

fn items_of(template: &str, raw: Option<&Value>, resolved: &Value) -> Vec<Value> {
    let all: Vec<Map<String, Value>> = list_of(raw).into_iter().map(|x| obj_of(&x)).collect();
    let cap = keep_limit(template);
    let sliced: &[Map<String, Value>] = if matches!(template, "line" | "spark") && all.len() > cap {
        &all[all.len() - cap..]
    } else if all.len() > cap {
        &all[..cap]
    } else {
        &all
    };
    let named = matches!(template, "progress" | "bars" | "steps");
    sliced
        .iter()
        .filter_map(|o| shape_item(template, o, resolved))
        .filter(|i| !named || !i["label"].as_str().unwrap_or("").is_empty())
        .collect()
}

fn kind_of(from: &str) -> &'static str {
    if from == "workers" {
        return "workers";
    }
    if from == "files" {
        return "files";
    }
    let ext = std::path::Path::new(from.trim())
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "avif" | "bmp" => "image",
        "json" => "json",
        "csv" | "tsv" => "csv",
        _ => "text",
    }
}

fn empty_block(template: &str) -> Value {
    json!({
        "template": template,
        "title": "",
        "text": "",
        "detail": "",
        "tag": "",
        "tone": "plain",
        "size": default_size_for(template),
        "image": "",
        "value": Value::Null,
        "number": "",
        "delta": "",
        "unit": "",
        "items": [],
        "from": "",
    })
}

fn holds(b: &Value) -> bool {
    let items_len = b["items"].as_array().map_or(0, Vec::len);
    match b["template"].as_str().unwrap_or("") {
        "progress" => !b["value"].is_null() || items_len > 0,
        "picture" => !b["image"].as_str().unwrap_or("").is_empty(),
        "stat" => !b["number"].as_str().unwrap_or("").is_empty() || !b["value"].is_null(),
        "milestone" => !b["title"].as_str().unwrap_or("").is_empty(),
        "finding" | "alert" => {
            !b["title"].as_str().unwrap_or("").is_empty()
                || !b["text"].as_str().unwrap_or("").is_empty()
        }
        "line" | "spark" | "compare" => items_len >= 2,
        "donut" => b["items"]
            .as_array()
            .is_some_and(|a| a.iter().any(|i| i["value"].as_f64().unwrap_or(0.0) > 0.0)),
        "gauge" => !b["value"].is_null(),
        _ => items_len > 0,
    }
}

fn fill_block(
    prev: Option<&Value>,
    f: &Value,
    template: &str,
    in_job: bool,
    resolved: &Value,
) -> Result<Value, String> {
    let mut b = prev.cloned().unwrap_or_else(|| empty_block(template));
    let Some(m) = b.as_object_mut() else {
        return Err("Invalid block".to_string());
    };
    m.insert("template".to_string(), json!(template));
    if let Some(v) = f.get("title") {
        m.insert("title".to_string(), json!(one_clean(Some(v), 64)));
    }
    if let Some(v) = f.get("text") {
        m.insert("text".to_string(), json!(one_clean(Some(v), 100)));
    }
    if let Some(v) = f.get("detail") {
        m.insert("detail".to_string(), json!(long_clean(Some(v), 600)));
    }
    if let Some(v) = f.get("tag") {
        m.insert("tag".to_string(), json!(one_clean(Some(v), 16)));
    }
    if let Some(v) = f.get("tone") {
        m.insert("tone".to_string(), json!(one_of(Some(v), TONES, "plain")));
    }
    if let Some(v) = f.get("size") {
        let cur = m
            .get("size")
            .and_then(Value::as_str)
            .unwrap_or("full")
            .to_string();
        let next = one_of(Some(v), &["half", "full"], &cur);
        m.insert("size".to_string(), json!(next));
    }
    if !is_half(template) {
        m.insert("size".to_string(), json!("full"));
    }
    if let Some(v) = f.get("value") {
        m.insert("value".to_string(), json!(parse_unit(Some(v)).map(round3)));
    }
    if let Some(v) = f.get("number") {
        m.insert("number".to_string(), json!(one_clean(Some(v), 12)));
    }
    if let Some(v) = f.get("delta") {
        m.insert("delta".to_string(), json!(one_clean(Some(v), 8)));
    }
    if let Some(v) = f.get("unit") {
        m.insert("unit".to_string(), json!(one_clean(Some(v), 6)));
    }
    if in_job {
        return Ok(b);
    }
    if let Some(v) = f.get("image") {
        let src = one_clean(Some(v), 400);
        let mapped = if src.is_empty() {
            String::new()
        } else {
            resolved
                .get("images")
                .and_then(|im| im.get(&src))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string()
        };
        if !src.is_empty() && mapped.is_empty() {
            return Err(format!(
                "The picture \"{src}\" could not be read. Give a path of an image file in the workspace (png, jpg, gif, webp) or an https link."
            ));
        }
        m.insert("image".to_string(), json!(mapped));
    }
    let has_list = raw_list(f).cloned();
    if let Some(ref raw) = has_list {
        let shaped = items_of(template, Some(raw), resolved);
        let non_empty_raw = !list_of(Some(raw)).is_empty();
        if shaped.is_empty() && non_empty_raw && template != "dots" {
            return Err(match template {
                "files" => "None of those files could be found in the workspace. Give paths of files that exist.".to_string(),
                "gallery" => "None of those pictures could be read. Give image files in the workspace or https links.".to_string(),
                _ => refuse(template),
            });
        }
        m.insert("items".to_string(), Value::Array(shaped));
    }
    if template == "dots" && (f.get("number").is_some() || has_list.is_some() || prev.is_none()) {
        let cur_empty = m
            .get("items")
            .and_then(Value::as_array)
            .is_none_or(Vec::is_empty);
        if has_list.is_none() || cur_empty {
            let num_s = m.get("number").and_then(Value::as_str).unwrap_or("");
            if let Some(cells) = cells_of(num_s)
                && let Ok(val) = serde_json::to_value(cells)
            {
                m.insert("items".to_string(), val);
            }
        }
    }
    if template == "gauge" && m.get("value").is_none_or(Value::is_null) {
        let num_v = m.get("number").cloned();
        if let Some(u) = parse_unit(num_v.as_ref()) {
            m.insert("value".to_string(), json!(round3(u)));
        }
    }
    Ok(b)
}

/// Stateful News column engine matching `app/news.cjs`.
#[derive(Debug, Default)]
pub struct NewsEngine {
    pub items: BTreeMap<String, Value>,
    pub live: Option<Value>,
    pub seq: u64,
}

impl NewsEngine {
    pub fn reset(&mut self) {
        self.items.clear();
        self.live = None;
        self.seq = 0;
    }

    fn others(&self) -> Vec<&Value> {
        self.items
            .iter()
            .filter(|(k, _)| k.as_str() != "job")
            .map(|(_, v)| v)
            .collect()
    }

    pub fn count(&self) -> usize {
        self.others().len()
    }

    fn unused(&self) -> Vec<String> {
        let used: BTreeSet<&str> = self
            .others()
            .iter()
            .filter_map(|b| b["template"].as_str())
            .collect();
        SUGGEST
            .iter()
            .filter(|t| !used.contains(**t))
            .take(5)
            .map(|t| format!("{t} ({})", needs_desc_and_example(t).0))
            .collect()
    }

    fn evict_for(&self, by: &str, alive: &BTreeMap<String, bool>) -> Option<(String, String)> {
        let cap = if by == "main" { MAX_LEAD } else { MAX_MANAGER };
        let mut all: Vec<&Value> = self.others();
        all.sort_by_key(|b| b["at"].as_i64().unwrap_or(0));
        let mine: Vec<&Value> = all
            .iter()
            .copied()
            .filter(|b| b["by"].as_str() == Some(by))
            .collect();
        if let Some(first) = mine.first().filter(|_| mine.len() >= cap) {
            let label = first["title"]
                .as_str()
                .filter(|s| !s.is_empty())
                .or_else(|| first["template"].as_str())
                .unwrap_or("");
            return Some((
                first["id"].as_str().unwrap_or("").to_string(),
                label.to_string(),
            ));
        }
        if all.len() >= MAX_ITEMS {
            let pick_b = all
                .iter()
                .copied()
                .find(|b| {
                    !alive
                        .get(b["by"].as_str().unwrap_or(""))
                        .copied()
                        .unwrap_or(true)
                })
                .or_else(|| all.first().copied());
            if let Some(b) = pick_b {
                let label = b["title"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .or_else(|| b["template"].as_str())
                    .unwrap_or("");
                return Some((
                    b["id"].as_str().unwrap_or("").to_string(),
                    label.to_string(),
                ));
            }
        }
        None
    }

    pub fn sweep(&mut self, now_ms: i64, alive: &BTreeMap<String, bool>) -> usize {
        let mut removed = 0usize;
        let ids: Vec<String> = self
            .items
            .iter()
            .filter(|(k, b)| {
                k.as_str() != "job"
                    && !alive
                        .get(b["by"].as_str().unwrap_or(""))
                        .copied()
                        .unwrap_or(true)
                    && now_ms - b["at"].as_i64().unwrap_or(0) > OLD_MS
            })
            .map(|(k, _)| k.clone())
            .collect();
        for id in ids {
            if self.items.remove(&id).is_some() {
                removed += 1;
            }
        }
        if self.count() >= CROWDED {
            let mut old_gone: Vec<(i64, String)> = self
                .items
                .iter()
                .filter(|(k, b)| {
                    k.as_str() != "job"
                        && !alive
                            .get(b["by"].as_str().unwrap_or(""))
                            .copied()
                            .unwrap_or(true)
                        && now_ms - b["at"].as_i64().unwrap_or(0) > CROWD_OLD_MS
                })
                .map(|(k, b)| (b["at"].as_i64().unwrap_or(0), k.clone()))
                .collect();
            old_gone.sort_by_key(|(at, _)| *at);
            for (_, id) in old_gone {
                if self.count() < CROWDED {
                    break;
                }
                if self.items.remove(&id).is_some() {
                    removed += 1;
                }
            }
        }
        removed
    }

    fn apply_source(b: &mut Value, src_payload: &Value, resolved: &Value) -> Result<(), String> {
        let from = b["from"].as_str().unwrap_or("").to_string();
        let kind = kind_of(&from);
        let tpl = b["template"].as_str().unwrap_or("").to_string();
        let fields = if kind == "workers" || kind == "files" {
            let Some(arr) = src_payload.get("builtinItems").and_then(Value::as_array) else {
                return Err("waiting".to_string());
            };
            if arr.is_empty() {
                return Err("waiting".to_string());
            }
            json!({ "items": arr })
        } else {
            let Some(sig) = src_payload.get("sig").filter(|v| !v.is_null()) else {
                return Err("waiting".to_string());
            };
            let sig_str = sig.as_str().map_or_else(|| sig.to_string(), str::to_string);
            if let Some(m) = b.as_object_mut() {
                m.insert("fromSig".to_string(), json!(sig_str));
            }
            if kind == "image" {
                json!({ "image": from })
            } else {
                let Some(text) = src_payload.get("text").and_then(Value::as_str) else {
                    return Err("waiting".to_string());
                };
                match kind {
                    "json" => json_fields(text).map_err(|e| format!("{from} {e}"))?,
                    "csv" => csv_fields(text),
                    _ => text_fields(text, &tpl),
                }
            }
        };
        let next = fill_block(Some(b), &fields, &tpl, false, resolved)?;
        if !holds(&next) {
            return Err(refuse(&tpl));
        }
        *b = next;
        Ok(())
    }

    #[allow(clippy::too_many_lines, clippy::too_many_arguments)]
    pub fn post(
        &mut self,
        by: &str,
        who: &str,
        f: &Value,
        now_ms: i64,
        alive: &BTreeMap<String, bool>,
        resolved: &Value,
        src_payload: &Value,
    ) -> Value {
        let slug = slug_of(f["key"].as_str().unwrap_or(""));
        if slug.is_empty() {
            return json!({ "error": "key is missing: give the topic a short id of one to three words (e.g. \"hero-image\"). The same key later updates the block." });
        }
        let id = if by == "main" && slug == "job" {
            "job".to_string()
        } else {
            format!("{}/{slug}", if by == "main" { "lead" } else { by })
        };
        if f["drop"].as_bool() == Some(true) {
            if self.items.remove(&id).is_none() {
                return json!({ "error": format!("No block \"{slug}\" of yours to remove.") });
            }
            return json!({ "_emit": true, "removed": slug, "count": self.count() });
        }
        let prev = self.items.get(&id).cloned();
        let given_tpl = f
            .get("template")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let template = if let Some(t) = given_tpl {
            t.to_ascii_lowercase()
        } else if let Some(ref p) = prev {
            p["template"].as_str().unwrap_or("").to_string()
        } else {
            return json!({ "error": format!("template is missing for a new block. One of: {}.", TEMPLATES.join(", ")) });
        };
        if !TEMPLATES.contains(&template.as_str()) {
            return json!({ "error": format!("Unknown template \"{}\". One of: {}.", one_clean(f.get("template"), 20), TEMPLATES.join(", ")) });
        }
        if id == "job" && template != "progress" {
            return json!({ "error": "The block \"job\" is the whole-task donut: it stays a progress block. Post other news under another key." });
        }
        let in_job = id == "job";
        if !in_job {
            let same = self
                .items
                .iter()
                .filter(|(k, b)| {
                    k.as_str() != "job"
                        && k.as_str() != id
                        && b["template"].as_str() == Some(template.as_str())
                })
                .count();
            if same >= SAME_MAX {
                return json!({
                    "error": format!(
                        "The column already shows {same} {template} blocks. Show this news with another template (not on the column yet: {}), or update or drop one of the {template} blocks.",
                        self.unused().join("; ")
                    )
                });
            }
        }
        let base = prev
            .as_ref()
            .filter(|p| p["template"].as_str() == Some(template.as_str()));
        let fields = if in_job {
            let mut m = serde_json::Map::new();
            for k in ["title", "text", "detail", "tag"] {
                if let Some(v) = f.get(k) {
                    m.insert(k.to_string(), v.clone());
                }
            }
            Value::Object(m)
        } else {
            f.clone()
        };
        let mut b = match fill_block(base, &fields, &template, in_job, resolved) {
            Ok(v) => v,
            Err(e) => return json!({ "error": e }),
        };
        let clean_who = one_clean(Some(&json!(who)), 40);
        let final_who = if !clean_who.is_empty() {
            clean_who
        } else if by == "main" {
            "Lead".to_string()
        } else {
            by.to_string()
        };
        let mut waiting = false;
        let mut bound = "";
        if let Some(bm) = b.as_object_mut() {
            bm.insert("id".to_string(), json!(id));
            bm.insert("key".to_string(), json!(slug));
            bm.insert("by".to_string(), json!(by));
            bm.insert("who".to_string(), json!(final_who));
        }
        if !in_job {
            if let Some(from_v) = f.get("from")
                && let Some(bm) = b.as_object_mut()
            {
                bm.insert("from".to_string(), json!(one_clean(Some(from_v), 400)));
            }
            let from_s = b["from"].as_str().unwrap_or("").to_string();
            if !from_s.is_empty() {
                bound = kind_of(&from_s);
                if let Err(why) = Self::apply_source(&mut b, src_payload, resolved) {
                    if why == "waiting" {
                        waiting = true;
                    } else {
                        return json!({ "error": format!("The source \"{from_s}\" does not fit a {template} block: {why}") });
                    }
                }
            }
            if !waiting && !holds(&b) {
                return json!({ "error": refuse(&template) });
            }
            let pending = waiting && !holds(&b);
            if let Some(bm) = b.as_object_mut() {
                bm.insert("pending".to_string(), json!(pending));
            }
        }
        let mut dropped = Value::Null;
        if prev.is_none()
            && !in_job
            && let Some((ev_id, ev_title)) = self.evict_for(by, alive)
        {
            self.items.remove(&ev_id);
            dropped = json!(ev_title);
        }
        let born = prev
            .as_ref()
            .and_then(|p| p["born"].as_i64())
            .unwrap_or(now_ms);
        let bseq = prev
            .as_ref()
            .and_then(|p| p["seq"].as_u64())
            .unwrap_or_else(|| {
                self.seq += 1;
                self.seq
            });
        let rev = prev.as_ref().and_then(|p| p["rev"].as_u64()).unwrap_or(0) + 1;
        if let Some(bm) = b.as_object_mut() {
            bm.insert("at".to_string(), json!(now_ms));
            bm.insert("born".to_string(), json!(born));
            bm.insert("seq".to_string(), json!(bseq));
            bm.insert("rev".to_string(), json!(rev));
        }
        self.items.insert(id, b.clone());
        let cnt = self.count();
        let mine: Vec<String> = self
            .others()
            .iter()
            .filter(|i| i["by"].as_str() == Some(by))
            .filter_map(|i| i["key"].as_str().map(str::to_string))
            .collect();
        let b_from = b["from"].as_str().unwrap_or("");
        let bound_out = if bound.is_empty() {
            ""
        } else if b_from == "workers" || b_from == "files" {
            b_from
        } else {
            "file"
        };
        json!({
            "_emit": true,
            "key": slug,
            "template": template,
            "created": prev.is_none(),
            "count": cnt,
            "cap": MAX_ITEMS,
            "dropped": dropped,
            "mine": mine,
            "crowded": cnt >= CROWDED,
            "bound": bound_out,
            "waiting": waiting,
        })
    }

    pub fn set_live(&mut self, l: Option<&Value>, resolved: &Value) -> bool {
        let next = l.map(|v| {
            json!({
                "value": round3(parse_unit(v.get("value")).unwrap_or(0.0)),
                "title": one_clean(v.get("title"), 64),
                "text": one_clean(v.get("text"), 100),
                "bars": items_of("progress", v.get("bars"), resolved),
            })
        });
        if next == self.live {
            return false;
        }
        self.live = next;
        true
    }

    pub fn list(&self) -> Vec<Value> {
        let mut rest: Vec<Value> = self
            .items
            .iter()
            .filter(|(k, b)| k.as_str() != "job" && b["pending"].as_bool() != Some(true))
            .map(|(_, b)| b.clone())
            .collect();
        rest.sort_by(|a, b| {
            let ra = i32::from(
                !(a["tone"].as_str() == Some("warn") || a["template"].as_str() == Some("alert")),
            );
            let rb = i32::from(
                !(b["tone"].as_str() == Some("warn") || b["template"].as_str() == Some("alert")),
            );
            ra.cmp(&rb).then_with(|| {
                b["born"]
                    .as_i64()
                    .unwrap_or(0)
                    .cmp(&a["born"].as_i64().unwrap_or(0))
            })
        });
        let mut out = Vec::with_capacity(rest.len() + 1);
        if let Some(ref live) = self.live {
            let own = self.items.get("job");
            let all_done = live["value"].as_f64().unwrap_or(0.0) >= 1.0;
            let title = own
                .and_then(|o| o["title"].as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| live["title"].as_str().unwrap_or(""));
            let text = own
                .and_then(|o| o["text"].as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| live["text"].as_str().unwrap_or(""));
            let detail = own.and_then(|o| o["detail"].as_str()).unwrap_or("");
            let tag = own
                .and_then(|o| o["tag"].as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or("Whole task");
            let mut jb = empty_block("progress");
            if let Some(m) = jb.as_object_mut() {
                m.insert("id".to_string(), json!("job"));
                m.insert("key".to_string(), json!("job"));
                m.insert("by".to_string(), json!("main"));
                m.insert("who".to_string(), json!("Lead"));
                m.insert("size".to_string(), json!("full"));
                m.insert("title".to_string(), json!(title));
                m.insert("text".to_string(), json!(text));
                m.insert("detail".to_string(), json!(detail));
                m.insert("tag".to_string(), json!(tag));
                m.insert(
                    "tone".to_string(),
                    json!(if all_done { "good" } else { "plain" }),
                );
                m.insert("value".to_string(), live["value"].clone());
                m.insert("items".to_string(), live["bars"].clone());
                m.insert(
                    "at".to_string(),
                    json!(own.and_then(|o| o["at"].as_i64()).unwrap_or(0)),
                );
                m.insert("born".to_string(), json!(0));
                m.insert("seq".to_string(), json!(0));
                m.insert(
                    "rev".to_string(),
                    json!(own.and_then(|o| o["rev"].as_u64()).unwrap_or(0)),
                );
                m.insert("live".to_string(), json!(true));
            }
            out.push(jb);
        }
        out.extend(rest);
        for b in &mut out {
            let from_s = b["from"].as_str().unwrap_or("");
            let bound = if from_s.is_empty() {
                ""
            } else if from_s == "workers" || from_s == "files" {
                from_s
            } else {
                "file"
            }
            .to_string();
            if let Some(m) = b.as_object_mut() {
                m.insert("bound".to_string(), json!(bound));
            }
        }
        out
    }

    pub fn live_sources(&self) -> Vec<Value> {
        self.items
            .iter()
            .filter(|(k, b)| k.as_str() != "job" && !b["from"].as_str().unwrap_or("").is_empty())
            .map(|(k, b)| {
                json!({
                    "id": k,
                    "from": b["from"],
                    "by": b["by"],
                    "template": b["template"],
                    "fromSig": b.get("fromSig").cloned().unwrap_or(Value::Null),
                })
            })
            .collect()
    }

    pub fn apply_refresh(&mut self, updates: &[Value], now_ms: i64) -> bool {
        let mut changed = false;
        for u in updates {
            let Some(id) = u["id"].as_str() else {
                continue;
            };
            let Some(b) = self.items.get(id).cloned() else {
                continue;
            };
            let resolved = u.get("resolved").cloned().unwrap_or_else(|| json!({}));
            let src_payload = u.get("srcPayload").cloned().unwrap_or_else(|| json!({}));
            let before = serde_json::to_string(&json!([
                b["items"],
                b["value"],
                b["number"],
                b["delta"],
                b["text"],
                b["image"],
                b["title"]
            ]))
            .unwrap_or_default();
            let was_pending = b["pending"].as_bool() == Some(true);
            let mut copy = b;
            match Self::apply_source(&mut copy, &src_payload, &resolved) {
                Err(w) if w == "waiting" => {}
                Err(why) => {
                    if let Some(cur) = self.items.get_mut(id)
                        && cur["fromError"].as_str() != Some(why.as_str())
                        && let Some(cm) = cur.as_object_mut()
                    {
                        cm.insert("fromError".to_string(), json!(why));
                    }
                }
                Ok(()) => {
                    if let Some(cm) = copy.as_object_mut() {
                        cm.insert("fromError".to_string(), json!(""));
                        cm.insert("pending".to_string(), json!(false));
                    }
                    let after = serde_json::to_string(&json!([
                        copy["items"],
                        copy["value"],
                        copy["number"],
                        copy["delta"],
                        copy["text"],
                        copy["image"],
                        copy["title"]
                    ]))
                    .unwrap_or_default();
                    if was_pending || after != before {
                        let next_rev = copy["rev"].as_u64().unwrap_or(0) + 1;
                        if let Some(cm) = copy.as_object_mut() {
                            cm.insert("rev".to_string(), json!(next_rev));
                            cm.insert("at".to_string(), json!(now_ms));
                        }
                        changed = true;
                    }
                    self.items.insert(id.to_string(), copy);
                }
            }
        }
        changed
    }

    pub fn shelf(
        &mut self,
        by: &str,
        who: &str,
        entries: &[Value],
        now_ms: i64,
        alive: &BTreeMap<String, bool>,
        resolved: &Value,
    ) -> Option<Value> {
        let normalized: Vec<Value> = entries
            .iter()
            .map(|e| {
                if e.is_string() {
                    json!({ "path": e })
                } else {
                    e.clone()
                }
            })
            .collect();
        let fresh = items_of("files", Some(&Value::Array(normalized)), resolved);
        if fresh.is_empty() {
            return None;
        }
        let id = format!("{}/shelf", if by == "main" { "lead" } else { by });
        let prev_items: Vec<Value> = self
            .items
            .get(&id)
            .filter(|b| b["template"].as_str() == Some("files"))
            .and_then(|b| b["items"].as_array())
            .cloned()
            .unwrap_or_default();
        let mut combined = fresh.clone();
        for o in prev_items {
            let op = o["path"].as_str().unwrap_or("");
            if !fresh.iter().any(|f| f["path"].as_str() == Some(op)) {
                combined.push(o);
            }
        }
        combined.truncate(keep_limit("files"));
        let mut merged_resolved = resolved.clone();
        if merged_resolved.get("files").is_none()
            && let Some(m) = merged_resolved.as_object_mut()
        {
            m.insert("files".to_string(), json!({}));
        }
        if let Some(files_map) = merged_resolved
            .get_mut("files")
            .and_then(Value::as_object_mut)
        {
            for item in &combined {
                if let Some(p) = item.get("path").and_then(Value::as_str)
                    && !files_map.contains_key(p)
                {
                    files_map.insert(p.to_string(), item.clone());
                }
            }
        }
        let res = self.post(
            by,
            who,
            &json!({
                "key": "shelf",
                "template": "files",
                "tag": "Files",
                "title": "Ready to open",
                "items": combined,
            }),
            now_ms,
            alive,
            &merged_resolved,
            &json!({}),
        );
        if res.get("error").is_some() {
            None
        } else {
            Some(res)
        }
    }
}
