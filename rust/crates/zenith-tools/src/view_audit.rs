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
    stats_of(&decode_b64(bitmap_b64), width, height, rect)
}

/// The whole picture and each rect, from one copy of the bitmap (it is decoded once, not per canvas).
pub fn picture_stats_many(
    bitmap_b64: &str,
    width: usize,
    height: usize,
    rects: &[(f64, f64, f64, f64)],
) -> Value {
    let bitmap = decode_b64(bitmap_b64);
    json!({
        "whole": stats_of(&bitmap, width, height, None),
        "rects": rects.iter().map(|r| stats_of(&bitmap, width, height, Some(*r))).collect::<Vec<_>>(),
    })
}

fn stats_of(bitmap: &[u8], width: usize, height: usize, rect: Option<(f64, f64, f64, f64)>) -> Value {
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

/// Visual audit script injected into `page_audit` views (`__FITS__` replaced by `true`/`false`).
pub const AUDIT_SCRIPT: &str = r#"const FITS = __FITS__;
const W = innerWidth, H = innerHeight, out = [];
const cs = (el) => getComputedStyle(el);
const shown = (el) => {
  for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const s = cs(e); if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity < 0.05) return false; }
  const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1;
};
const name = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '');
const say = (el) => { const t = (el.textContent || '').replace(/\s+/g, ' ').trim(); return name(el) + (t ? ' "' + (t.length > 28 ? t.slice(0, 27) + '…' : t) + '"' : ''); };
const rgb = (v) => { const m = /rgba?\(([^)]+)\)/.exec(v || ''); if (!m) return null; const p = m[1].split(/[,\/ ]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
const lum = (c) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
const hex = (c) => '#' + [c.r, c.g, c.b].map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
const all = [...document.querySelectorAll('body *')].filter((el) => !/^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(el.tagName));
const texts = all.filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1) && shown(el)).slice(0, 160);
for (const el of texts) {
  const r = el.getBoundingClientRect(), s = cs(el);
  const over = Math.max(-r.left, r.right - W, -r.top, FITS ? r.bottom - H : 0);
  if (over > 3) out.push('outside the window by ' + Math.round(over) + ' px: ' + say(el));
  if (s.overflow !== 'visible' && (el.scrollWidth > el.clientWidth + 3 || el.scrollHeight > el.clientHeight + 6)) out.push('text cut off inside its own box (needs ' + el.scrollWidth + '×' + el.scrollHeight + ', has ' + el.clientWidth + '×' + el.clientHeight + '): ' + say(el));
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const ps = cs(p);
    if (ps.overflow === 'visible' && ps.overflowX === 'visible' && ps.overflowY === 'visible') continue;
    const pr = p.getBoundingClientRect();
    const cut = Math.max(pr.left - r.left, r.right - pr.right, pr.top - r.top, r.bottom - pr.bottom);
    if (cut > 3) { out.push('cut off by ' + name(p) + ' (' + Math.round(cut) + ' px hidden): ' + say(el)); break; }
  }
  const k = el.offsetHeight ? r.height / el.offsetHeight : 1;
  const size = parseFloat(s.fontSize) * (k > 0.05 && k < 20 ? k : 1);
  if (size < 11) out.push('text only ' + size.toFixed(1) + ' px high on screen: ' + say(el));
  const fg = rgb(s.color);
  let bg = null, picture = false;
  for (let p = el; p; p = p.parentElement) {
    const ps = cs(p);
    if (ps.backgroundImage && ps.backgroundImage !== 'none') { picture = true; break; }
    const c = rgb(ps.backgroundColor);
    if (c && c.a > 0.6) { bg = c; break; }
  }
  if (!bg && !picture) bg = { r: 255, g: 255, b: 255, a: 1 };
  if (fg && bg && fg.a > 0.6) {
    const a = lum(fg), b = lum(bg), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const large = size >= 24 || (size >= 18.6 && +s.fontWeight >= 700);
    if (ratio < (large ? 3 : 4.5)) out.push('contrast ' + ratio.toFixed(1) + ':1 (needs ' + (large ? '3' : '4.5') + '): ' + say(el) + ' ' + hex(fg) + ' on ' + hex(bg));
  }
}
const boxes = texts.slice(0, 70).map((el) => ({ el, r: el.getBoundingClientRect() }));
let overlaps = 0;
for (let i = 0; i < boxes.length && overlaps < 4; i++) for (let j = i + 1; j < boxes.length && overlaps < 4; j++) {
  const a = boxes[i], b = boxes[j];
  if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
  const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
  if (w <= 2 || h <= 2) continue;
  if (w * h > 0.3 * Math.min(a.r.width * a.r.height, b.r.width * b.r.height)) { overlaps++; out.push('texts overlap: ' + say(a.el) + ' and ' + say(b.el)); }
}
const media = all.filter((el) => /^(IMG|CANVAS|SVG|VIDEO)$/i.test(el.tagName) && shown(el));
for (const img of document.images) {
  if (!shown(img)) continue;
  const src = (img.getAttribute('src') || '').split('/').pop();
  if (img.complete && img.naturalWidth === 0) { out.push('picture does not load: ' + src); continue; }
  const r = img.getBoundingClientRect(), fit = cs(img).objectFit;
  if (img.naturalWidth && (fit === 'fill' || !fit) && Math.abs(r.width / r.height - img.naturalWidth / img.naturalHeight) / (img.naturalWidth / img.naturalHeight) > 0.03) out.push('picture stretched out of proportion: ' + src);
}
const de = document.documentElement;
if (de.scrollWidth > W + 3) out.push('the page scrolls sideways (' + de.scrollWidth + ' px wide in a ' + W + ' px window)');
if (FITS && de.scrollHeight > H + 3) out.push('the page is taller than the window (' + de.scrollHeight + ' px in ' + H + ' px) although it should fit');
if (!texts.length && !media.length) out.push('nothing visible on this view');
const slopRe = /\b(lorem ipsum|dolor sit amet|title here|your headline|acme corp|coming soon placeholder)\b/i;
for (const el of texts) {
  const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
  if (slopRe.test(txt)) { out.push('placeholder copy found: ' + say(el)); break; }
}
const words = texts.reduce((n, el) => n + [...el.childNodes].filter((x) => x.nodeType === 3).map((x) => x.textContent.trim()).join(' ').split(/\s+/).filter(Boolean).length, 0);
return { texts: texts.length, words, media: media.length, issues: [...new Set(out)].slice(0, 14), more: Math.max(0, new Set(out).size - 14) };"#;

/// Build the audit script with `fits_window` substituted.
#[must_use]
pub fn audit_script(fits_window: bool) -> String {
    AUDIT_SCRIPT.replace("__FITS__", if fits_window { "true" } else { "false" })
}

/// Prepare `page_audit` parameters (views list, clamped dimensions, wait, script).
#[must_use]
pub fn prep_audit(p: &Value) -> Value {
    let raw_path = p.get("path").and_then(Value::as_str).map_or("", str::trim);
    if raw_path.is_empty() {
        return json!({ "error": "path is required." });
    }
    let base = raw_path.split('#').next().unwrap_or("");
    let clamp_u64 = |key: &str, lo: i64, hi: i64, dflt: i64| -> i64 {
        p.get(key)
            .and_then(Value::as_f64)
            .filter(|v| v.is_finite())
            .map_or(dflt, |v| {
                #[allow(clippy::cast_possible_truncation)]
                {
                    (v.round() as i64).clamp(lo, hi)
                }
            })
    };
    let mut views: Vec<String> = p
        .get("views")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .take(40)
                .map(|v| match v {
                    Value::String(s) => s.trim().to_string(),
                    Value::Null => String::new(),
                    other => other.to_string().trim().to_string(),
                })
                .collect()
        })
        .unwrap_or_default();
    let slides = clamp_u64("slides", 1, 40, 0);
    if views.is_empty() && slides > 0 {
        views = (1..=slides).map(|i| format!("#{i}")).collect();
    }
    if views.is_empty() {
        views.push(String::new());
    }
    let fits_window = p.get("fits_window").and_then(Value::as_bool) != Some(false);
    json!({
        "base": base,
        "views": views,
        "width": clamp_u64("width", 200, 2560, 1440),
        "height": clamp_u64("height", 200, 1600, 810),
        "waitMs": clamp_u64("wait_ms", 0, 8000, 1500),
        "fitsWindow": fits_window,
        "expression": audit_script(fits_window),
    })
}

fn path_within(root: &std::path::Path, abs: &std::path::Path) -> bool {
    let r = root.to_string_lossy();
    let a = abs.to_string_lossy();
    if cfg!(windows) {
        let rl = r.to_ascii_lowercase();
        let al = a.to_ascii_lowercase();
        let sep = std::path::MAIN_SEPARATOR;
        let prefix = if rl.ends_with(sep) {
            rl.clone()
        } else {
            format!("{rl}{sep}")
        };
        al == rl || al.starts_with(&prefix)
    } else {
        let sep = std::path::MAIN_SEPARATOR;
        let prefix = if r.ends_with(sep) {
            r.to_string()
        } else {
            format!("{r}{sep}")
        };
        a == r || a.starts_with(&prefix)
    }
}

fn normalize_lexical(p: &std::path::Path) -> std::path::PathBuf {
    use std::path::Component;
    let mut out = std::path::PathBuf::new();
    for comp in p.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// Clamp `page_check` viewport & wait parameters cleanly.
#[must_use]
pub fn clamp_viewport(p: &Value) -> Value {
    let clamp = |key: &str, lo: i64, hi: i64, dflt: i64| -> i64 {
        p.get(key)
            .and_then(Value::as_f64)
            .filter(|v| v.is_finite())
            .map_or(dflt, |v| {
                #[allow(clippy::cast_possible_truncation)]
                {
                    (v.round() as i64).clamp(lo, hi)
                }
            })
    };
    json!({
        "width": clamp("width", 200, 2560, 1280),
        "height": clamp("height", 200, 1600, 800),
        "wait": clamp("wait_ms", 0, 15000, 1500),
    })
}

/// Validate an inline HTML page check request (`view-tools.cjs` `inline`).
#[must_use]
pub fn resolve_inline_check(root: &str, html_len: usize, base: &str, pid: u64, seq: u64) -> Value {
    const MAX_HTML: usize = 200_000;
    if root.is_empty() {
        return json!({ "error": "No workspace folder is open." });
    }
    let root_p = normalize_lexical(std::path::Path::new(root));
    let rel_base = if base.trim().is_empty() { "." } else { base.trim() };
    let dir = normalize_lexical(&root_p.join(rel_base));
    if !path_within(&root_p, &dir) {
        return json!({ "error": "base is outside the workspace." });
    }
    if !std::fs::metadata(&dir).is_ok_and(|m| m.is_dir()) {
        return json!({ "error": format!("No such folder: {base}") });
    }
    if html_len > MAX_HTML {
        return json!({
            "error": format!("html is too long (over {MAX_HTML} characters); write the page to a file and give its path.")
        });
    }
    let file = dir.join(format!(".zenith-check-{pid}-{seq}.html"));
    json!({ "file": file.to_string_lossy().into_owned(), "shown": "(html)" })
}

/// Validate a URL or workspace file path target for `page_check` (`view-tools.cjs` `target`).
#[must_use]
pub fn resolve_target_check(root: &str, raw: &str) -> Value {
    let s = raw.trim();
    if s.is_empty() {
        return json!({ "error": "Give path (a page that exists) or html (a page as text)." });
    }
    let lower = s.to_ascii_lowercase();
    if let Some(after_scheme) = lower
        .strip_prefix("http://")
        .or_else(|| lower.strip_prefix("https://"))
    {
        let authority = after_scheme
            .split(['/', '?', '#'])
            .next()
            .unwrap_or("");
        if authority.is_empty() || authority.contains(char::is_whitespace) {
            return json!({ "error": "Not a valid URL." });
        }
        let host = if let Some(rest) = authority.strip_prefix('[') {
            rest.split(']').next().unwrap_or("")
        } else {
            authority.split(':').next().unwrap_or("")
        };
        if host != "localhost" && host != "127.0.0.1" && host != "::1" {
            return json!({ "error": "Only pages of the workspace and http://localhost can be checked." });
        }
        return json!({ "kind": "url", "url": s, "shown": s });
    }
    if root.is_empty() {
        return json!({ "error": "No workspace folder is open." });
    }
    let (file_part, suffix) = match s.find(['?', '#']) {
        Some(idx) => (&s[..idx], &s[idx..]),
        None => (s, ""),
    };
    let root_p = normalize_lexical(std::path::Path::new(root));
    let abs = normalize_lexical(&root_p.join(file_part));
    if !path_within(&root_p, &abs) {
        return json!({ "error": "The page is outside the workspace." });
    }
    if !std::fs::metadata(&abs).is_ok_and(|m| m.is_file()) {
        return json!({ "error": format!("No such file: {file_part}") });
    }
    let rel = abs
        .strip_prefix(&root_p)
        .unwrap_or(&abs)
        .to_string_lossy()
        .replace('\\', "/");
    json!({
        "kind": "file",
        "abs": abs.to_string_lossy().into_owned(),
        "suffix": suffix,
        "shown": format!("{rel}{suffix}"),
    })
}

/// Format an Electron `console-message` event into `{ level, text }`.
#[must_use]
pub fn format_console_event(level: &Value, message: &str, source_id: &str, line: u64) -> Value {
    let lv = match level {
        Value::String(s) => s.as_str(),
        Value::Number(n) => match n.as_u64() {
            Some(0) => "debug",
            Some(2) => "warning",
            Some(3) => "error",
            _ => "info",
        },
        _ => "info",
    };
    let bucket = match lv {
        "error" => "error",
        "warning" => "warning",
        _ => "log",
    };
    let loc = cdp_at(source_id, (line > 0).then_some(line));
    json!({ "level": bucket, "text": format!("{message}{loc}") })
}

#[cfg(test)]
mod view_extra_tests {
    use super::*;

    #[test]
    fn clamp_viewport_and_console_event() {
        let vp = clamp_viewport(&json!({ "width": 5000, "height": 50, "wait_ms": -10 }));
        assert_eq!(vp["width"], 2560);
        assert_eq!(vp["height"], 200);
        assert_eq!(vp["wait"], 0);

        let ev = format_console_event(&json!(3), "Boom", "file:///app/index.js?v=1", 42);
        assert_eq!(ev["level"], "error");
        assert_eq!(ev["text"], "Boom (index.js:42)");
    }

    #[test]
    fn target_check_rejects_remote_urls_and_allows_localhost() {
        let bad = resolve_target_check("", "https://example.com/page");
        assert!(bad.get("error").is_some());
        let ok = resolve_target_check("", "http://127.0.0.1:8080/test");
        assert_eq!(ok["kind"], "url");
        assert_eq!(ok["url"], "http://127.0.0.1:8080/test");
    }
}
