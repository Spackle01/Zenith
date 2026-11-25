//! Left-rail News feed template math, SVG chart/ring geometry, and formatting helpers
//! matching `app/renderer/news.js`.

use serde_json::{Value, json};
use std::fmt::Write as _;

pub const CHECK_SVG: &str =
    "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M5 12.5l4.5 4.5L19 7.5\"/></svg>";

pub fn fmt_num(v: f64, u: &str) -> String {
    let a = v.abs();
    let s = if a >= 10000.0 {
        let dec = if a >= 100_000.0 {
            format!("{:.0}", v / 1000.0)
        } else {
            let r = format!("{:.1}", v / 1000.0);
            r.strip_suffix(".0").unwrap_or(&r).to_string()
        };
        format!("{dec}k")
    } else {
        let r = (v * 100.0).round() / 100.0;
        if (r - r.round()).abs() < 1e-9 {
            format!("{r:.0}")
        } else {
            let txt = format!("{r:.2}");
            txt.trim_end_matches('0').trim_end_matches('.').to_string()
        }
    };
    if u.is_empty() {
        s
    } else if u == "%" {
        format!("{s}%")
    } else {
        format!("{s} {u}")
    }
}

pub fn pct_int(v: f64) -> i64 {
    #[allow(clippy::cast_possible_truncation)]
    {
        (v * 100.0).round() as i64
    }
}

pub fn change_str(prev_val: f64, cur_val: f64) -> String {
    if prev_val == 0.0 {
        return String::new();
    }
    let pct = ((cur_val - prev_val) / prev_val.abs()) * 100.0;
    let mag = pct.abs();
    let sign = if pct >= 0.0 { "+" } else { "\u{2212}" };
    let num = if mag < 10.0 {
        let formatted = format!("{mag:.1}");
        formatted
            .strip_suffix(".0")
            .unwrap_or(&formatted)
            .to_string()
    } else {
        format!("{mag:.0}")
    };
    format!("{sign}{num}%")
}

pub fn fmt_size(b: f64) -> String {
    if b >= 1_048_576.0 {
        let r = format!("{:.1}", b / 1_048_576.0);
        format!("{} MB", r.strip_suffix(".0").unwrap_or(&r))
    } else if b >= 1024.0 {
        format!("{} KB", (b / 1024.0).round())
    } else {
        format!("{b:.0} B")
    }
}

fn smooth_pts(pts: &[[f64; 2]], lo: f64, hi: f64) -> String {
    if pts.is_empty() {
        return String::new();
    }
    let mut d = format!("M{:.1} {:.1}", pts[0][0], pts[0][1]);
    for i in 0..pts.len().saturating_sub(1) {
        let p0 = if i == 0 { pts[0] } else { pts[i - 1] };
        let p1 = pts[i];
        let p2 = pts[i + 1];
        let p3 = pts.get(i + 2).copied().unwrap_or(p2);
        let c1x = p1[0] + (p2[0] - p0[0]) / 6.0;
        let c1y = (p1[1] + (p2[1] - p0[1]) / 6.0).clamp(lo, hi);
        let c2x = p2[0] - (p3[0] - p1[0]) / 6.0;
        let c2y = (p2[1] - (p3[1] - p1[1]) / 6.0).clamp(lo, hi);
        let _ = write!(
            d,
            " C{c1x:.1} {c1y:.1} {c2x:.1} {c2y:.1} {:.1} {:.1}",
            p2[0], p2[1]
        );
    }
    d
}

pub fn chart_geometry(kind: &str, d: &Value) -> Value {
    let items = d
        .get("items")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let unit = d.get("unit").and_then(Value::as_str).unwrap_or("");
    let vals: Vec<f64> = items
        .iter()
        .map(|it| it.get("value").and_then(Value::as_f64).unwrap_or(0.0))
        .collect();
    if vals.len() < 2 {
        return json!({ "pts": [], "linePath": "", "areaPath": "", "numText": "", "delta": "", "ymax": "", "ymin": "" });
    }
    let lo = vals.iter().copied().fold(f64::INFINITY, f64::min);
    let hi = vals.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let span = if (hi - lo).abs() < 1e-12 {
        1.0
    } else {
        hi - lo
    };
    #[allow(clippy::cast_precision_loss)]
    let n_minus_1 = (vals.len() - 1) as f64;
    if kind == "spark" {
        let xy: Vec<[f64; 2]> = vals
            .iter()
            .enumerate()
            .map(|(i, &v)| {
                #[allow(clippy::cast_precision_loss)]
                let x = (i as f64 / n_minus_1) * 100.0;
                [x, 27.0 - ((v - lo) / span) * 24.0]
            })
            .collect();
        let line_path = smooth_pts(&xy, 2.0, 29.0);
        let area_path = format!("{line_path} L100 30 L0 30 Z");
        let last_v = vals[vals.len() - 1];
        let num_text = d
            .get("number")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map_or_else(|| fmt_num(last_v, unit), str::to_string);
        let delta = d
            .get("delta")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map_or_else(|| change_str(vals[0], last_v), str::to_string);
        return json!({
            "linePath": line_path, "areaPath": area_path,
            "numText": num_text, "delta": delta
        });
    }
    let w = 220.0_f64;
    let h = 78.0_f64;
    let pts: Vec<[f64; 2]> = vals
        .iter()
        .enumerate()
        .map(|(i, &v)| {
            #[allow(clippy::cast_precision_loss)]
            let x = 6.0 + (i as f64 / n_minus_1) * (w - 12.0);
            [x, h - 10.0 - ((v - lo) / span) * (h - 26.0)]
        })
        .collect();
    let line_path = smooth_pts(&pts, 6.0, h - 6.0);
    let area_path = format!(
        "{line_path} L{:.1} {h} L{:.1} {h} Z",
        pts[pts.len() - 1][0],
        pts[0][0]
    );
    let last_v = vals[vals.len() - 1];
    let prev_v = vals[vals.len() - 2];
    let num_text = d
        .get("number")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map_or_else(|| fmt_num(last_v, unit), str::to_string);
    let delta = d
        .get("delta")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map_or_else(|| change_str(prev_v, last_v), str::to_string);
    let tips: Vec<String> = items
        .iter()
        .map(|it| {
            let lbl = it.get("label").and_then(Value::as_str).unwrap_or("");
            let v = it.get("value").and_then(Value::as_f64).unwrap_or(0.0);
            if lbl.is_empty() {
                fmt_num(v, unit)
            } else {
                format!("{lbl}  {}", fmt_num(v, unit))
            }
        })
        .collect();
    json!({
        "pts": pts,
        "linePath": line_path,
        "areaPath": area_path,
        "numText": num_text,
        "delta": delta,
        "ymax": fmt_num(hi, unit),
        "ymin": fmt_num(lo, unit),
        "tips": tips,
    })
}

pub fn count_label(d: &Value) -> String {
    let tpl = d.get("template").and_then(Value::as_str).unwrap_or("");
    let items = d
        .get("items")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    if items.is_empty() {
        return String::new();
    }
    let done = items
        .iter()
        .filter(|i| i.get("state").and_then(Value::as_str) == Some("done"))
        .count();
    match tpl {
        "progress" | "bars" | "steps" => format!("{done}/{}", items.len()),
        "files" => items.len().to_string(),
        "rings" => {
            let full = items
                .iter()
                .filter(|i| i.get("value").and_then(Value::as_f64).unwrap_or(0.0) >= 1.0)
                .count();
            format!("{full}/{}", items.len())
        }
        _ => String::new(),
    }
}

const TINT: [f64; 6] = [1.0, 0.66, 0.42, 0.26, 0.16, 0.1];
const FRAME_HTML: &str = r#"<div class="nm-frame"><img alt="" draggable="false" decoding="async" loading="lazy"></div>"#;
const COPY_HTML: &str = r#"<div class="nc-copy"><h4 class="nc-title"></h4><p class="nc-text"></p></div>"#;

fn esc_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

fn sfield<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or("")
}

fn ffield(v: &Value, key: &str) -> f64 {
    v.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}

fn items_slice(d: &Value) -> &[Value] {
    d.get("items").and_then(Value::as_array).map_or(&[][..], Vec::as_slice)
}

fn zeroed_data(d: &Value) -> Value {
    let tpl = sfield(d, "template");
    if tpl == "dots" {
        let mut next = d.clone();
        if let Some(arr) = next.get_mut("items").and_then(Value::as_array_mut) {
            for item in arr {
                if let Some(obj) = item.as_object_mut() {
                    obj.insert("state".into(), json!("todo"));
                }
            }
        }
        return next;
    }
    if matches!(
        tpl,
        "progress" | "stat" | "bars" | "columns" | "donut" | "ranking" | "rings" | "compare" | "gauge"
    ) {
        let mut next = d.clone();
        if let Some(obj) = next.as_object_mut() {
            if obj.get("value").is_some_and(|v| !v.is_null()) {
                obj.insert("value".into(), json!(0));
            }
            obj.insert("number".into(), json!(""));
            if let Some(arr) = obj.get_mut("items").and_then(Value::as_array_mut) {
                for item in arr {
                    if let Some(iobj) = item.as_object_mut() {
                        iobj.insert("value".into(), json!(0));
                    }
                }
            }
        }
        return next;
    }
    d.clone()
}

fn template_sig(d: &Value) -> String {
    let items = items_slice(d);
    match sfield(d, "template") {
        "progress" | "bars" => items
            .iter()
            .map(|b| sfield(b, "label"))
            .collect::<Vec<_>>()
            .join("\u{0001}"),
        "picture" => sfield(d, "size").to_string(),
        "finding" => {
            if sfield(d, "image").is_empty() {
                String::new()
            } else {
                "i".to_string()
            }
        }
        "files" => items
            .iter()
            .map(|f| sfield(f, "path"))
            .collect::<Vec<_>>()
            .join("\u{0001}"),
        "gallery" | "steps" | "columns" | "donut" | "dots" | "rings" | "ranking" => {
            items.len().to_string()
        }
        _ => String::new(),
    }
}

fn bars_html(count: usize) -> String {
    let mut s = String::from(r#"<div class="nb-list">"#);
    for _ in 0..count {
        s.push_str(
            r#"<div class="nb"><div class="nb-top"><span class="nb-l"></span><span class="nb-n"></span></div><div class="nb-track"><i></i></div></div>"#,
        );
    }
    s.push_str("</div>");
    s
}

fn files_make_html(items: &[Value]) -> String {
    let mut rows = String::new();
    for f in items {
        let path = sfield(f, "path");
        let name = sfield(f, "name");
        let note = sfield(f, "note");
        let label = sfield(f, "label");
        let size = ffield(f, "size");
        let ext = name
            .rsplit('.')
            .next()
            .filter(|_| name.contains('.'))
            .unwrap_or("file");
        let kind: String = (if note.is_empty() { ext } else { note })
            .chars()
            .take(5)
            .collect();
        let note_attr = if note.is_empty() { "" } else { " data-note=\"\"" };
        let disp = if label.is_empty() { name } else { label };
        let sz = if size > 0.0 { fmt_size(size) } else { String::new() };
        let _ = write!(
            rows,
            r#"<button type="button" class="nfl-r" title="{p}" data-path="{p}"><span class="nfl-x"{note_attr}>{k}</span><span class="nfl-n">{d}</span><span class="nfl-s">{sz}</span></button>"#,
            p = esc_html(path),
            k = esc_html(&kind),
            d = esc_html(disp),
            sz = esc_html(&sz),
        );
    }
    format!(r#"<div>{COPY_HTML}<div class="nfl">{rows}</div></div>"#)
}

fn make_chart_html(tpl: &str, len: usize, uid: u64) -> Option<String> {
    Some(match tpl {
        "spark" => String::from(
            r#"<div class="nn"><div class="nn-row"><div class="nn-num"></div><span class="nx-chip" hidden></span></div><svg class="nsp" viewBox="0 0 100 30" aria-hidden="true"><path class="area"></path><path class="nsp-line" pathLength="1"></path></svg><h4 class="nc-title"></h4><p class="nc-text"></p></div>"#,
        ),
        "line" => format!(
            r#"<div class="nl"><div class="nl-head"><div class="nn-num"></div><span class="nx-chip" hidden></span></div><div class="nl-chart"><svg class="nl-svg" viewBox="0 0 220 78" aria-hidden="true"><defs><linearGradient id="nlg{uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="currentColor" stop-opacity="0.22"></stop><stop offset="100%" stop-color="currentColor" stop-opacity="0"></stop></linearGradient></defs><line class="nl-grid" x1="0" x2="220" y1="16" y2="16"></line><line class="nl-grid" x1="0" x2="220" y1="68" y2="68"></line><path class="nl-area" fill="url(#nlg{uid})"></path><path class="nl-line" pathLength="1"></path><line class="nl-cur" y1="4" y2="74"></line><circle class="nl-halo" r="6"></circle><circle class="nl-dot" r="3"></circle></svg><span class="nl-y nl-ymax"></span><span class="nl-y nl-ymin"></span><div class="nl-tip"></div></div><div class="nl-axis"><span></span><span></span></div>{COPY_HTML}</div>"#
        ),
        "columns" => {
            let cols = r#"<div class="nco-c"><div class="nco-w"><i class="nco-b"></i><span class="nco-v"></span></div><span class="nco-l"></span></div>"#.repeat(len);
            format!(r#"<div>{COPY_HTML}<div class="nco">{cols}</div></div>"#)
        }
        "donut" => {
            let mut segs = String::new();
            let mut rows = String::new();
            for i in 0..len {
                let tint = TINT[i % TINT.len()];
                let _ = write!(segs, r#"<i data-i="{i}" style="--t:{tint}"></i>"#);
                let _ = write!(rows, r#"<div class="ndn-r" data-i="{i}"><i style="opacity:{tint}"></i><span class="ndn-l"></span><span class="ndn-v"></span><span class="ndn-n"></span></div>"#);
            }
            format!(r#"<div><div class="ndn-head">{COPY_HTML}<div class="ndn-total"></div></div><div class="ndn-bar">{segs}</div><div class="ndn-leg">{rows}</div></div>"#)
        }
        "gauge" => String::from(
            r#"<div class="ngg"><div class="ngg-box"><svg viewBox="0 0 120 66" class="ngg-svg" aria-hidden="true"><path class="ngg-trk" d="M 14 60 A 46 46 0 0 1 106 60"></path><path class="ngg-val" d="M 14 60 A 46 46 0 0 1 106 60" pathLength="100"></path></svg><div class="ngg-n"><span></span></div></div><h4 class="nc-title"></h4><p class="nc-text"></p></div>"#,
        ),
        "dots" => {
            let mut cells = String::new();
            for i in 0..len {
                let _ = write!(cells, r#"<i style="transition-delay:{}ms"></i>"#, i * 28);
            }
            format!(r#"<div class="ndt"><div class="nn-num"></div><div class="ndt-g">{cells}</div><h4 class="nc-title"></h4><p class="nc-text"></p></div>"#)
        }
        "rings" => {
            let cells = r#"<div class="nri-c"><div class="nri-ring"><svg viewBox="0 0 44 44" class="ring" aria-hidden="true"><circle class="trk" cx="22" cy="22" r="18"></circle><circle class="arc" cx="22" cy="22" r="18" pathLength="100"></circle></svg><span class="nri-n"></span></div><span class="nri-l"></span></div>"#.repeat(len);
            format!(r#"<div>{COPY_HTML}<div class="nri">{cells}</div></div>"#)
        }
        "compare" => {
            let row = r#"<div class="ncp-r"><div class="nb-top"><span class="nb-l"></span><span class="nb-n"></span></div><div class="nb-track"><i></i></div></div>"#;
            format!(r#"<div><div class="ncp-head">{COPY_HTML}<span class="nx-chip" hidden></span></div><div class="nb-list">{row}{row}</div></div>"#)
        }
        "ranking" => {
            let mut rows = String::new();
            for i in 0..len {
                let _ = write!(rows, r#"<div class="nrk-r"><span class="nrk-k">{}</span><div class="nrk-m"><div class="nb-top"><span class="nb-l"></span><span class="nb-n"></span></div><div class="nb-track"><i></i></div></div></div>"#, i + 1);
            }
            format!(r#"<div>{COPY_HTML}<div class="nrk">{rows}</div></div>"#)
        }
        _ => return None,
    })
}

fn make_html(d: &Value, uid: u64) -> String {
    let tpl = sfield(d, "template");
    let items = items_slice(d);
    if let Some(chart) = make_chart_html(tpl, items.len(), uid) {
        return chart;
    }
    match tpl {
        "progress" => format!(
            r#"<div class="npg"><div class="npg-head"><div class="npg-v"><span></span><small>%</small></div><div class="npg-ck">{CHECK_SVG}</div><div class="npg-stack"><i data-k="done"></i><i data-k="working"></i><i data-k="queued"></i><i data-k="failed"></i></div></div><div class="npg-copy"><h4 class="nc-title"></h4><p class="nc-text"></p></div><div class="npg-leg"></div>{}<div class="npg-done"></div></div>"#,
            bars_html(items.len())
        ),
        "picture" => format!("<div>{FRAME_HTML}{COPY_HTML}</div>"),
        "gallery" => {
            let cells = format!(r#"<div class="ng-i">{FRAME_HTML}<div class="ng-c"></div></div>"#).repeat(items.len());
            format!(r#"<div><div class="ng">{cells}</div>{COPY_HTML}</div>"#)
        }
        "stat" => String::from(
            r#"<div class="nn"><div class="nn-row"><div class="nn-num"></div><span class="nx-chip" hidden></span></div><div class="nn-bar"><i></i></div><h4 class="nc-title"></h4><p class="nc-text"></p></div>"#,
        ),
        "bars" => format!("<div>{COPY_HTML}{}</div>", bars_html(items.len())),
        "milestone" => format!(
            r#"<div class="nk"><div class="nk-mark">{CHECK_SVG}</div><div class="nk-copy"><h4 class="nc-title"></h4><p class="nc-text"></p></div></div>"#
        ),
        "finding" => format!(
            r#"<div class="nf"><div class="nf-copy"><h4 class="nc-title"></h4><p class="nc-text"></p></div>{}</div>"#,
            if sfield(d, "image").is_empty() { "" } else { FRAME_HTML }
        ),
        "steps" => {
            let rows: String = (0..items.len())
                .map(|_| r#"<div class="ns-r"><i class="ns-d"></i><span class="ns-t"></span></div>"#)
                .collect();
            format!(r#"<div>{COPY_HTML}<div class="ns">{rows}</div></div>"#)
        }
        "files" => files_make_html(items),
        "alert" => String::from(
            r#"<div class="na"><i class="na-mark"></i><div class="nk-copy"><h4 class="nc-title"></h4><p class="nc-text"></p></div></div>"#,
        ),
        _ => String::new(),
    }
}

fn bar_rows_patch(items: &[Value]) -> Vec<Value> {
    items
        .iter()
        .map(|b| {
            let st = sfield(b, "state");
            let v = ffield(b, "value");
            let note = sfield(b, "note");
            let txt = if !note.is_empty() {
                note.to_string()
            } else if st == "done" {
                "✓".to_string()
            } else if st == "queued" {
                String::new()
            } else {
                format!("{}%", pct_int(v))
            };
            json!({ "state": st, "zero": st == "working" && v <= 0.0, "v": v, "label": sfield(b, "label"), "note": txt })
        })
        .collect()
}

fn is_plain_pct(s: &str) -> bool {
    let Some(prefix) = s.strip_suffix('%') else {
        return false;
    };
    let trimmed = prefix.trim_end();
    !trimmed.is_empty()
        && trimmed.split('.').count() <= 2
        && trimmed.split('.').all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()))
}

fn fill_progress(eff: &Value, eff_items: &[Value]) -> Value {
    #[allow(clippy::cast_precision_loss)]
    let avg = if eff_items.is_empty() {
        0.0
    } else {
        eff_items.iter().map(|b| ffield(b, "value")).sum::<f64>() / eff_items.len() as f64
    };
    let v = eff.get("value").and_then(Value::as_f64).unwrap_or(avg);
    let mut counts = [0_usize; 4];
    let keys = ["done", "working", "queued", "failed"];
    for b in eff_items {
        if let Some(idx) = keys.iter().position(|&k| k == sfield(b, "state")) {
            counts[idx] += 1;
        }
    }
    let legend = keys
        .iter()
        .zip(counts)
        .filter(|(_, n)| *n > 0)
        .map(|(k, n)| format!("{n} {k}"))
        .collect::<Vec<_>>()
        .join("  ·  ");
    let done_names: Vec<&str> = eff_items
        .iter()
        .filter(|b| sfield(b, "state") == "done")
        .map(|b| sfield(b, "label"))
        .collect();
    json!({
        "pct": pct_int(v),
        "segs": counts,
        "legend": legend,
        "doneLine": if done_names.is_empty() { String::new() } else { format!("✓ {}", done_names.join(" · ")) },
        "bars": bar_rows_patch(eff_items),
    })
}

fn fill_donut_and_cols(tpl: &str, eff: &Value, eff_items: &[Value], unit: &str) -> Value {
    if tpl == "columns" {
        let max = eff_items.iter().map(|i| ffield(i, "value")).fold(1e-9_f64, f64::max);
        let hi = eff_items
            .iter()
            .position(|i| sfield(i, "state") == "active")
            .or_else(|| eff_items.iter().position(|i| (ffield(i, "value") - max).abs() < 1e-12));
        let cols: Vec<Value> = eff_items
            .iter()
            .enumerate()
            .map(|(i, it)| {
                let v = ffield(it, "value");
                json!({ "ratio": v / max, "val": fmt_num(v, unit), "label": sfield(it, "label"), "hi": hi == Some(i) })
            })
            .collect();
        return json!({ "all": eff_items.len() <= 6, "cols": cols });
    }
    let sum_v: f64 = eff_items.iter().map(|i| ffield(i, "value")).sum();
    let tot = if sum_v == 0.0 { 1.0 } else { sum_v };
    let num = sfield(eff, "number");
    let total_text = if num.is_empty() { fmt_num(tot, unit) } else { num.to_string() };
    let rows: Vec<Value> = eff_items
        .iter()
        .map(|it| {
            let v = ffield(it, "value");
            json!({
                "grow": v.max(0.0),
                "label": sfield(it, "label"),
                "value": v,
                "val": fmt_num(v, unit),
                "pct": format!("{}%", pct_int(v / tot)),
            })
        })
        .collect();
    json!({ "total": total_text, "tot": tot, "rows": rows })
}

fn fill_metrics_and_compare(tpl: &str, eff: &Value, eff_items: &[Value], unit: &str, tone: &str) -> Value {
    match tpl {
        "stat" => {
            let val_opt = eff.get("value").and_then(Value::as_f64);
            let num = sfield(eff, "number");
            let num_txt = if !num.is_empty() {
                num.to_string()
            } else if let Some(v) = val_opt {
                format!("{}%", pct_int(v))
            } else {
                String::new()
            };
            json!({ "num": num_txt, "delta": sfield(eff, "delta"), "tone": tone, "hasValue": val_opt.is_some(), "value": val_opt.unwrap_or(0.0) })
        }
        "gauge" => {
            let v = eff.get("value").and_then(Value::as_f64).unwrap_or(0.0);
            let num = sfield(eff, "number");
            json!({ "v": v, "custom": !num.is_empty() && !is_plain_pct(num), "num": num, "pct": pct_int(v) })
        }
        "compare" => {
            let a = eff_items.first().unwrap_or(&Value::Null);
            let b = eff_items.get(1).unwrap_or(&Value::Null);
            let va = ffield(a, "value");
            let vb = ffield(b, "value");
            let max = va.max(vb).max(1e-9);
            let delta = sfield(eff, "delta");
            json!({
                "rows": [
                    { "label": sfield(a, "label"), "val": fmt_num(va, unit), "ratio": va / max },
                    { "label": sfield(b, "label"), "val": fmt_num(vb, unit), "ratio": vb / max },
                ],
                "delta": if delta.is_empty() { change_str(va, vb) } else { delta.to_string() },
                "tone": tone,
            })
        }
        "ranking" => {
            let mut sorted: Vec<&Value> = eff_items.iter().collect();
            sorted.sort_by(|a, b| ffield(b, "value").total_cmp(&ffield(a, "value")));
            let max = sorted.first().map_or(1e-9, |x| ffield(x, "value")).max(1e-9);
            let rows: Vec<Value> = sorted
                .iter()
                .enumerate()
                .map(|(i, it)| {
                    let v = ffield(it, "value");
                    json!({ "label": sfield(it, "label"), "val": fmt_num(v, unit), "ratio": v / max, "top": i == 0 })
                })
                .collect();
            json!({ "rows": rows })
        }
        _ => json!({}),
    }
}

fn fill_patch(d: &Value, eff: &Value) -> Value {
    let tpl = sfield(d, "template");
    let eff_items = items_slice(eff);
    let tone = sfield(eff, "tone");
    let unit = sfield(eff, "unit");
    match tpl {
        "progress" => fill_progress(eff, eff_items),
        "bars" => json!({ "bars": bar_rows_patch(eff_items) }),
        "picture" => json!({ "frames": [sfield(eff, "image")] }),
        "finding" => json!({
            "frames": if sfield(eff, "image").is_empty() { vec![] } else { vec![sfield(eff, "image")] }
        }),
        "gallery" => json!({
            "gallery": eff_items.iter().map(|im| json!({ "src": sfield(im, "src"), "caption": sfield(im, "caption") })).collect::<Vec<_>>()
        }),
        "steps" => json!({
            "steps": eff_items.iter().map(|s| json!({ "state": sfield(s, "state"), "label": sfield(s, "label") })).collect::<Vec<_>>()
        }),
        "spark" | "line" => {
            let mut g = chart_geometry(tpl, eff);
            if let Some(obj) = g.as_object_mut() {
                obj.insert("tone".into(), json!(tone));
                if tpl == "line" {
                    obj.insert("a0".into(), json!(eff_items.first().map_or("", |i| sfield(i, "label"))));
                    obj.insert("a1".into(), json!(eff_items.last().map_or("", |i| sfield(i, "label"))));
                }
            }
            g
        }
        "columns" | "donut" => fill_donut_and_cols(tpl, eff, eff_items, unit),
        "dots" => json!({
            "states": eff_items.iter().map(|i| sfield(i, "state")).collect::<Vec<_>>(),
            "num": format!("{}/{}", eff_items.iter().filter(|i| sfield(i, "state") == "done").count(), eff_items.len()),
        }),
        "rings" => json!({
            "rings": eff_items.iter().map(|it| {
                let v = ffield(it, "value");
                json!({ "v": v, "full": v >= 1.0, "pct": pct_int(v), "label": sfield(it, "label") })
            }).collect::<Vec<_>>()
        }),
        "stat" | "gauge" | "compare" | "ranking" => {
            fill_metrics_and_compare(tpl, eff, eff_items, unit, tone)
        }
        _ => json!({}),
    }
}

#[must_use]
pub fn card_spec(d: &Value, uid: u64, grow: bool) -> Value {
    let tpl = sfield(d, "template");
    let sig = format!("{tpl}|{}", template_sig(d));
    let eff = if grow { zeroed_data(d) } else { d.clone() };
    let val = eff.get("value").and_then(Value::as_f64);
    let live = d.get("live").and_then(Value::as_bool).unwrap_or(false)
        || d.get("bound").and_then(Value::as_bool).unwrap_or(false);
    let tag = if sfield(d, "tag").is_empty() {
        sfield(d, "who")
    } else {
        sfield(d, "tag")
    };
    let patch = fill_patch(d, &eff);
    let ops = build_dom_ops(d, &patch, is_new_arg(tpl));
    json!({
        "template": tpl,
        "sig": sig,
        "count": count_label(d),
        "done": tpl == "progress" && val.is_some_and(|v| v >= 1.0),
        "live": live,
        "tag": tag,
        "title": sfield(d, "title"),
        "text": sfield(d, "text"),
        "detail": sfield(d, "detail"),
        "who": sfield(d, "who"),
        "mainHtml": make_html(d, uid),
        "patch": patch,
        "ops": ops,
    })
}

fn is_new_arg(_tpl: &str) -> bool {
    true
}

fn push_bar_ops(ops: &mut Vec<Value>, bars: &[Value]) {
    for (i, b) in bars.iter().enumerate() {
        let base = format!(".nb:nth-of-type({})", i + 1);
        ops.push(json!({ "op": "row", "sel": ".nb", "idx": i, "state": sfield(b, "state"), "zero": b.get("zero").and_then(Value::as_bool).unwrap_or(false), "v": ffield(b, "v"), "label": sfield(b, "label"), "note": sfield(b, "note"), "base": base }));
    }
}

fn push_chart_and_metric_ops(ops: &mut Vec<Value>, tpl: &str, p: &Value) {
    match tpl {
        "stat" => {
            ops.push(json!({ "op": "figure", "sel": ".nn-num", "val": sfield(p, "num") }));
            ops.push(json!({ "op": "chip", "sel": ".nx-chip", "val": sfield(p, "delta"), "tone": sfield(p, "tone") }));
            ops.push(json!({ "op": "statBar", "sel": ".nn-bar", "has": p.get("hasValue").and_then(Value::as_bool).unwrap_or(false), "v": ffield(p, "value") }));
        }
        "spark" | "line" => {
            let line_sel = if tpl == "spark" { ".nsp-line" } else { ".nl-line" };
            let area_sel = if tpl == "spark" { ".area" } else { ".nl-area" };
            ops.push(json!({ "op": "chartPath", "lineSel": line_sel, "areaSel": area_sel, "linePath": sfield(p, "linePath"), "areaPath": sfield(p, "areaPath") }));
            ops.push(json!({ "op": "figure", "sel": ".nn-num", "val": sfield(p, "numText") }));
            ops.push(json!({ "op": "chip", "sel": ".nx-chip", "val": sfield(p, "delta"), "tone": sfield(p, "tone") }));
            if tpl == "line" {
                ops.push(json!({
                    "op": "lineMeta",
                    "pts": p.get("pts").cloned().unwrap_or_else(|| json!([])),
                    "tips": p.get("tips").cloned().unwrap_or_else(|| json!([])),
                    "a0": sfield(p, "a0"),
                    "a1": sfield(p, "a1"),
                    "ymax": sfield(p, "ymax"),
                    "ymin": sfield(p, "ymin"),
                }));
            }
        }
        "gauge" => {
            ops.push(json!({
                "op": "gauge",
                "v": ffield(p, "v"),
                "custom": p.get("custom").and_then(Value::as_bool).unwrap_or(false),
                "num": sfield(p, "num"),
                "pct": p.get("pct").and_then(Value::as_f64).unwrap_or(0.0),
            }));
        }
        "columns" => {
            ops.push(json!({ "op": "toggleAttr", "sel": ".nco", "attr": "data-all", "on": p.get("all").and_then(Value::as_bool).unwrap_or(false) }));
            if let Some(cols) = p.get("cols").and_then(Value::as_array) {
                for (i, col) in cols.iter().enumerate() {
                    ops.push(json!({
                        "op": "col", "idx": i, "ratio": ffield(col, "ratio"), "val": sfield(col, "val"),
                        "label": sfield(col, "label"), "hi": col.get("hi").and_then(Value::as_bool).unwrap_or(false),
                    }));
                }
            }
        }
        _ => {}
    }
}

fn build_dom_ops(d: &Value, p: &Value, _unused: bool) -> Vec<Value> {
    let mut ops = Vec::new();
    let tpl = sfield(d, "template");
    ops.push(json!({ "op": "text", "sel": ".nc-title", "val": sfield(d, "title"), "flash": true }));
    ops.push(json!({ "op": "text", "sel": ".nc-text", "val": sfield(d, "text"), "flash": true }));
    match tpl {
        "progress" => {
            let pct = p.get("pct").and_then(Value::as_f64).unwrap_or(0.0);
            ops.push(json!({ "op": "countPct", "sel": ".npg-v > span", "to": pct, "suf": "" }));
            let segs = p.get("segs").and_then(Value::as_array);
            for (i, k) in ["done", "working", "queued", "failed"].iter().enumerate() {
                let cnt = segs.and_then(|a| a.get(i)).and_then(Value::as_u64).unwrap_or(0);
                ops.push(json!({ "op": "seg", "sel": format!(".npg-stack > i[data-k=\"{k}\"]"), "cnt": cnt }));
            }
            ops.push(json!({ "op": "text", "sel": ".npg-leg", "val": sfield(p, "legend"), "flash": false }));
            ops.push(json!({ "op": "doneLine", "sel": ".npg-done", "val": sfield(p, "doneLine") }));
            if let Some(bars) = p.get("bars").and_then(Value::as_array) {
                push_bar_ops(&mut ops, bars);
            }
        }
        "bars" => if let Some(bars) = p.get("bars").and_then(Value::as_array) { push_bar_ops(&mut ops, bars); },
        "picture" | "finding" => if let Some(frames) = p.get("frames").and_then(Value::as_array) {
            for f in frames { if let Some(src) = f.as_str() { ops.push(json!({ "op": "frame", "sel": ".nm-frame", "src": src })); } }
        },
        "gallery" => if let Some(gal) = p.get("gallery").and_then(Value::as_array) {
            for (i, g) in gal.iter().enumerate() { ops.push(json!({ "op": "gallery", "idx": i, "src": sfield(g, "src"), "caption": sfield(g, "caption") })); }
        },
        "steps" => if let Some(steps) = p.get("steps").and_then(Value::as_array) {
            for (i, s) in steps.iter().enumerate() { ops.push(json!({ "op": "step", "idx": i, "state": sfield(s, "state"), "label": sfield(s, "label") })); }
        },
        "stat" | "spark" | "line" | "gauge" | "columns" => push_chart_and_metric_ops(&mut ops, tpl, p),
        "donut" => ops.push(json!({ "op": "donut", "data": p })),
        "dots" => ops.push(json!({ "op": "dots", "states": p.get("states").cloned().unwrap_or_else(|| json!([])), "num": sfield(p, "num") })),
        "rings" => if let Some(rings) = p.get("rings").and_then(Value::as_array) {
            for (i, rg) in rings.iter().enumerate() {
                ops.push(json!({ "op": "ring", "idx": i, "v": ffield(rg, "v"), "full": rg.get("full").and_then(Value::as_bool).unwrap_or(false), "pct": rg.get("pct").and_then(Value::as_f64).unwrap_or(0.0), "label": sfield(rg, "label") }));
            }
        },
        "compare" => {
            if let Some(rows) = p.get("rows").and_then(Value::as_array) {
                for (i, row) in rows.iter().enumerate() {
                    ops.push(json!({ "op": "cmpRow", "sel": ".ncp-r", "idx": i, "label": sfield(row, "label"), "val": sfield(row, "val"), "ratio": ffield(row, "ratio"), "top": false }));
                }
            }
            ops.push(json!({ "op": "chip", "sel": ".nx-chip", "val": sfield(p, "delta"), "tone": sfield(p, "tone") }));
        }
        "ranking" => if let Some(rows) = p.get("rows").and_then(Value::as_array) {
            for (i, row) in rows.iter().enumerate() {
                ops.push(json!({ "op": "cmpRow", "sel": ".nrk-r", "idx": i, "label": sfield(row, "label"), "val": sfield(row, "val"), "ratio": ffield(row, "ratio"), "top": row.get("top").and_then(Value::as_bool).unwrap_or(false) }));
            }
        },
        _ => {}
    }
    ops
}

pub fn dispatch(op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "ui.news.card_spec" => {
            let data = p.get("data").unwrap_or(&Value::Null);
            let uid = p.get("uid").and_then(Value::as_u64).unwrap_or(1);
            let grow = p.get("grow").and_then(Value::as_bool).unwrap_or(false);
            Ok(card_spec(data, uid, grow))
        }
        "ui.news.chart" => {
            let kind = p.get("kind").and_then(Value::as_str).unwrap_or("line");
            let data = p.get("data").unwrap_or(&Value::Null);
            Ok(chart_geometry(kind, data))
        }
        "ui.news.count" => {
            let data = p.get("data").unwrap_or(&Value::Null);
            Ok(json!(count_label(data)))
        }
        "ui.news.fmt" => {
            let v = p.get("v").and_then(Value::as_f64).unwrap_or(0.0);
            let u = p.get("u").and_then(Value::as_str).unwrap_or("");
            Ok(json!(fmt_num(v, u)))
        }
        "ui.news.change" => {
            let a = p.get("a").and_then(Value::as_f64).unwrap_or(0.0);
            let b = p.get("b").and_then(Value::as_f64).unwrap_or(0.0);
            Ok(json!(change_str(a, b)))
        }
        "ui.news.fmt_size" => {
            let b = p.get("b").and_then(Value::as_f64).unwrap_or(0.0);
            Ok(json!(fmt_size(b)))
        }
        "ui.news.line_idx" => {
            let x_rel = p.get("x").and_then(Value::as_f64).unwrap_or(0.0);
            let w_box = p.get("w").and_then(Value::as_f64).unwrap_or(220.0).max(1.0);
            let n = p.get("n").and_then(Value::as_u64).unwrap_or(0);
            if n < 2 {
                return Ok(Value::Null);
            }
            #[allow(clippy::cast_precision_loss)]
            let nf = (n - 1) as f64;
            let x_svg = (x_rel / w_box) * 220.0;
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let idx = (((x_svg - 6.0) / (208.0 / nf)).round()).clamp(0.0, nf) as u64;
            Ok(json!(idx))
        }
        _ => Err(format!("unknown news op: {op}")),
    }
}
