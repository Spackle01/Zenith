//! Page inspection & visual audit helpers (`app/harness/view-tools.cjs`).

use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

pub const FACTS_SCRIPT: &str = r#"(() => { const r = (e) => { const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; }; return { title: document.title, text: (document.body ? document.body.innerText || "" : "").trim().length, elements: document.querySelectorAll("*").length, modules: location.protocol === "file:" && document.querySelectorAll("script[type=module]").length > 0, canvases: [...document.querySelectorAll("canvas")].slice(0, 6).map((c) => ({ ...r(c), pixels: c.width + "x" + c.height })) }; })()"#;

fn clip(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        s.to_string()
    } else {
        let head: String = s.chars().take(n.saturating_sub(1)).collect();
        format!("{head}\u{2026}")
    }
}

fn decode_b64(input: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity((input.len() / 4) * 3);
    let mut buf = 0u32;
    let mut bits = 0u8;
    for &b in input.as_bytes() {
        let v = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => break,
            _ => continue,
        };
        buf = (buf << 6) | u32::from(v);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            #[allow(clippy::cast_possible_truncation)]
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    out
}

/// Measure distinct coarse colours & dominant-colour share in a captured RGBA bitmap region.
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::cast_precision_loss
)]
pub fn picture_stats(
    bitmap_b64: &str,
    width: usize,
    height: usize,
    rect: Option<(f64, f64, f64, f64)>,
) -> Value {
    let bitmap = decode_b64(bitmap_b64);
    let (x0, y0, x1, y1) = match rect {
        Some((rx, ry, rw, rh)) => (
            (rx.floor().max(0.0) as usize).min(width),
            (ry.floor().max(0.0) as usize).min(height),
            ((rx + rw).ceil().max(0.0) as usize).min(width),
            ((ry + rh).ceil().max(0.0) as usize).min(height),
        ),
        None => (0, 0, width, height),
    };
    if x1.saturating_sub(x0) < 2 || y1.saturating_sub(y0) < 2 {
        return Value::Null;
    }
    let area = (x1 - x0) * (y1 - y0);
    let step = ((area as f64 / 40_000.0).sqrt().floor() as usize).max(1);
    let mut seen: HashMap<u16, usize> = HashMap::new();
    let mut samples = 0usize;
    let mut row = y0;
    while row < y1 {
        let mut col = x0;
        while col < x1 {
            let offset = (row * width + col) * 4;
            if offset + 2 < bitmap.len() {
                let red = u16::from(bitmap[offset] >> 4);
                let green = u16::from(bitmap[offset + 1] >> 4);
                let blue = u16::from(bitmap[offset + 2] >> 4);
                let key = (red << 8) | (green << 4) | blue;
                *seen.entry(key).or_insert(0) += 1;
                samples += 1;
            }
            col += step;
        }
        row += step;
    }
    let top = seen.values().copied().max().unwrap_or(0);
    let flat = if samples > 0 {
        ((top as f64 / samples as f64) * 100.0).round() / 100.0
    } else {
        1.0
    };
    json!({ "colors": seen.len(), "flat": flat })
}

fn collect_view_issues(j: &Value) -> (Vec<String>, usize, u64) {
    let mut issues = Vec::new();
    let mut errors = 0usize;
    let mut words = 0u64;
    if let Some(err) = j.get("error").and_then(Value::as_str) {
        issues.push(err.to_string());
        return (issues, errors, words);
    }
    if j.get("loaded").and_then(Value::as_bool) != Some(true) {
        issues.push("did not load".to_string());
    }
    if let Some(errs) = j.get("errors").and_then(Value::as_array) {
        for e in errs {
            errors += 1;
            issues.push(format!("console error: {}", e.as_str().unwrap_or("")));
        }
    }
    if let Some(ee) = j.get("expression_error").and_then(Value::as_str) {
        issues.push(format!("could not be measured: {}", clip(ee, 160)));
    }
    if let Some(val) = j.get("value").and_then(Value::as_object) {
        words += val.get("words").and_then(Value::as_u64).unwrap_or(0);
        if let Some(vi) = val.get("issues").and_then(Value::as_array) {
            for i in vi {
                if let Some(s) = i.as_str() {
                    issues.push(s.to_string());
                }
            }
        }
        if let Some(more) = val.get("more").and_then(Value::as_u64)
            && more > 0
        {
            issues.push(format!("\u{2026} and {more} more"));
        }
    }
    if let Some(canvases) = j.get("canvases").and_then(Value::as_array) {
        for c in canvases {
            if c.get("drawn").and_then(Value::as_bool) != Some(true) {
                let px = c.get("pixels").and_then(Value::as_str).unwrap_or("0x0");
                issues.push(format!("a canvas ({px}) has nothing drawn on it"));
            }
        }
    }
    if j.get("picture")
        .and_then(|p| p.get("blank"))
        .and_then(Value::as_bool)
        == Some(true)
    {
        issues.push("the view is one flat colour: nothing is shown".to_string());
    }
    (issues, errors, words)
}

/// Format multi-view `page_audit` summary report matching `app/harness/view-tools.cjs`.
pub fn format_audit_report(
    shown: &str,
    views: &[Value],
    width: u64,
    height: u64,
    fits_window: bool,
) -> String {
    let mut lines = Vec::new();
    let mut bad = 0usize;
    let mut errors = 0usize;
    let mut words = 0u64;
    let mut seen: HashSet<String> = HashSet::new();

    for r in views {
        let view = r.get("view").and_then(Value::as_str).unwrap_or("(page)");
        let j = r.get("j").unwrap_or(&Value::Null);
        let (issues, v_errs, v_words) = collect_view_issues(j);
        errors += v_errs;
        words += v_words;
        let mut fresh = Vec::new();
        for iss in &issues {
            if seen.insert(iss.clone()) {
                fresh.push(iss.clone());
            }
        }
        if !issues.is_empty() {
            bad += 1;
        }
        let count_txt = if issues.is_empty() {
            "clean".to_string()
        } else {
            format!(
                "{} finding{}",
                issues.len(),
                if issues.len() > 1 { "s" } else { "" }
            )
        };
        let meta_txt = if let Some(val) = j.get("value").and_then(Value::as_object) {
            let w = val.get("words").and_then(Value::as_u64).unwrap_or(0);
            let m = val.get("media").and_then(Value::as_u64).unwrap_or(0);
            format!(
                "  ({w} words, {m} picture{})",
                if m == 1 { "" } else { "s" }
            )
        } else {
            String::new()
        };
        let tail = if !fresh.is_empty() {
            format!(
                "\n{}",
                fresh
                    .iter()
                    .map(|i| format!("    - {}", clip(i, 260)))
                    .collect::<Vec<_>>()
                    .join("\n")
            )
        } else if !issues.is_empty() {
            "\n    - the same as on an earlier view".to_string()
        } else {
            String::new()
        };
        lines.push(format!("{view}  {count_txt}{meta_txt}{tail}"));
    }

    let n = views.len();
    let plural_v = if n > 1 { "s" } else { "" };
    let fit_note = if fits_window {
        ", each expected to fit the window"
    } else {
        ""
    };
    let head =
        format!("Audit of {shown}: {n} view{plural_v} at {width}\u{00D7}{height}{fit_note}.");
    let summary_bad = if bad > 0 {
        format!("{bad} of {n} views have findings")
    } else {
        "No findings on any view".to_string()
    };
    let err_s = if errors == 1 { "" } else { "s" };
    format!(
        "{head}\n{}\n{summary_bad}; {errors} console error{err_s}; {words} words in all.\nMeasured: text outside the window or cut off, overlapping texts, contrast, very small text, pictures that fail or are stretched, sideways scrolling, empty views, console errors. Not measured: whether it looks good, and whether the content is right.",
        lines.join("\n")
    )
}

fn cdp_file_name(u: &str) -> &str {
    u.rsplit(['\\', '/'])
        .next()
        .unwrap_or("")
        .split('?')
        .next()
        .unwrap_or("")
}

fn cdp_at(u: &str, line: Option<u64>) -> String {
    let f = cdp_file_name(u);
    if f.is_empty() {
        return String::new();
    }
    match line.filter(|&l| l > 0) {
        Some(l) => format!(" ({f}:{l})"),
        None => format!(" ({f})"),
    }
}

/// Normalize a Chromium CDP console/exception/log event into `{ level, text }`.
#[must_use]
pub fn parse_cdp_event(method: &str, p: &Value) -> Option<Value> {
    match method {
        "Runtime.consoleAPICalled" => {
            let text = p
                .get("args")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .map(|x| {
                            if let Some(v) = x.get("value") {
                                if let Some(s) = v.as_str() {
                                    s.to_string()
                                } else {
                                    v.to_string()
                                }
                            } else {
                                x.get("description")
                                    .or_else(|| x.get("type"))
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                                    .to_string()
                            }
                        })
                        .collect::<Vec<_>>()
                        .join(" ")
                })
                .unwrap_or_default();
            let top = p
                .get("stackTrace")
                .and_then(|s| s.get("callFrames"))
                .and_then(Value::as_array)
                .and_then(|a| a.first());
            let loc = top.map_or_else(String::new, |t| {
                let u = t.get("url").and_then(Value::as_str).unwrap_or("");
                let ln = t.get("lineNumber").and_then(Value::as_u64).map(|n| n + 1);
                cdp_at(u, ln)
            });
            let ptype = p.get("type").and_then(Value::as_str).unwrap_or("");
            let level = match ptype {
                "error" | "assert" => "error",
                "warning" => "warning",
                _ => "log",
            };
            Some(json!({ "level": level, "text": format!("{text}{loc}") }))
        }
        "Runtime.exceptionThrown" => {
            let d = p.get("exceptionDetails").unwrap_or(&Value::Null);
            let exc = d
                .get("exception")
                .and_then(|e| e.get("description"))
                .and_then(Value::as_str)
                .and_then(|s| s.lines().next())
                .filter(|s| !s.is_empty());
            let what = exc
                .or_else(|| d.get("text").and_then(Value::as_str))
                .unwrap_or("Uncaught exception");
            let pref = if what.starts_with("Uncaught") {
                what.to_string()
            } else {
                format!("Uncaught {what}")
            };
            let u = d.get("url").and_then(Value::as_str).unwrap_or("");
            let ln = d.get("lineNumber").and_then(Value::as_u64).map(|n| n + 1);
            Some(json!({ "level": "error", "text": format!("{pref}{}", cdp_at(u, ln)) }))
        }
        "Log.entryAdded" => {
            let en = p.get("entry").unwrap_or(&Value::Null);
            let level = match en.get("level").and_then(Value::as_str).unwrap_or("") {
                "error" => "error",
                "warning" => "warning",
                _ => "log",
            };
            let msg = en.get("text").and_then(Value::as_str).unwrap_or("");
            let u = en.get("url").and_then(Value::as_str).unwrap_or("");
            let ln = en.get("lineNumber").and_then(Value::as_u64);
            let suffix = if !u.is_empty() && !msg.contains(cdp_file_name(u)) {
                cdp_at(u, ln)
            } else {
                String::new()
            };
            Some(json!({ "level": level, "text": format!("{msg}{suffix}") }))
        }
        _ => None,
    }
}

/// Build the two safe `executeJavaScript` wrapper forms for a `page_check` expression.
#[must_use]
pub fn eval_wrap_forms(code: &str) -> Vec<String> {
    let wrap = |body: &str| {
        format!(
            "(async (f) => {{ try {{ const v = await f(); let s; try {{ s = JSON.stringify(v === undefined ? null : v); }} catch (e) {{ s = JSON.stringify(String(v)); }} return {{ ok: true, v: s }}; }} catch (e) {{ return {{ ok: false, e: String((e && e.stack) || e) }}; }} }})(async () => {{ {body} }})"
        )
    };
    let expr = format!("return ({code}\n);");
    let has_ret = code.split(|c: char| !c.is_alphanumeric() && c != '_').any(|w| w == "return");
    if has_ret {
        vec![wrap(code), wrap(&expr)]
    } else {
        vec![wrap(&expr), wrap(code)]
    }
}

/// Finalize `page_check` result JSON string (`verdict`, `errors`, `warnings`, `console`).
#[must_use]
pub fn finish_page_report(
    out: &Value,
    errors: &[String],
    warnings: &[String],
    logs: &[String],
    loaded: bool,
) -> String {
    let mut obj = out.as_object().cloned().unwrap_or_default();
    obj.insert("errors".to_string(), json!(errors));
    if !warnings.is_empty() {
        obj.insert("warnings".to_string(), json!(warnings));
    }
    if !logs.is_empty() {
        obj.insert("console".to_string(), json!(logs));
    }
    let is_blank = obj
        .get("picture")
        .and_then(|p| p.get("blank"))
        .and_then(Value::as_bool)
        == Some(true);
    let verdict = if !loaded {
        "did not load".to_string()
    } else if !errors.is_empty() {
        format!("loaded with {} error(s)", errors.len())
    } else if is_blank {
        "loaded, but the page is blank".to_string()
    } else {
        "loaded without errors".to_string()
    };
    obj.insert("verdict".to_string(), json!(verdict));
    Value::Object(obj).to_string()
}
