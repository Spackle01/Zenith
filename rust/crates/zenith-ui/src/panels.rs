//! Panel HTML/SVG builders and validators for `mdview`, `edges`, `designs`, `plugins`, and `settings`.

use serde_json::{Value, json};
use std::collections::HashSet;
use std::fmt::Write as _;

use crate::md::inline::esc_html;

const MIN_ICON: &str = "<svg width=\"14\" height=\"14\" viewBox=\"0 0 12 12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\"><path d=\"M2.5 6h7\"/></svg>";
const MAX_ICON: &str = "<svg width=\"14\" height=\"14\" viewBox=\"0 0 12 12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\"><rect x=\"2.4\" y=\"2.4\" width=\"7.2\" height=\"7.2\" rx=\"2\"/></svg>";
const RESTORE_ICON: &str = "<svg width=\"14\" height=\"14\" viewBox=\"0 0 12 12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\"><rect x=\"2.2\" y=\"3.8\" width=\"6\" height=\"6\" rx=\"1.6\"/><path d=\"M4.2 2.4h3.9a1.7 1.7 0 0 1 1.7 1.7V8\"/></svg>";
const CLOSE_ICON: &str = "<svg width=\"14\" height=\"14\" viewBox=\"0 0 12 12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\"><path d=\"M3 3l6 6M9 3l-6 6\"/></svg>";
const OUT_ICON: &str = "<svg width=\"14\" height=\"14\" viewBox=\"0 0 16 16\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.25\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M9.5 2.5h4v4M13.5 2.5L7.5 8.5M12 9.5v2.2a1.8 1.8 0 0 1-1.8 1.8H4.3a1.8 1.8 0 0 1-1.8-1.8V5.8A1.8 1.8 0 0 1 4.3 4h2.2\"/></svg>";
const CHEV_12: &str = "<svg width=\"12\" height=\"12\" viewBox=\"0 0 12 12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4.5 2.5L8 6l-3.5 3.5\"/></svg>";
const X_10: &str = "<svg width=\"10\" height=\"10\" viewBox=\"0 0 10 10\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\"><path d=\"M2 2l6 6M8 2L2 8\"/></svg>";
const REMOVE_PL: &str = "<svg width=\"10\" height=\"10\" viewBox=\"0 0 10 10\" aria-hidden=\"true\"><path d=\"M2.5 2.5l5 5M7.5 2.5l-5 5\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\"/></svg>";
const CHEV_MG: &str = "<svg class=\"chev\" width=\"12\" height=\"12\" viewBox=\"0 0 12 12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4.5 2.5L8 6l-3.5 3.5\"/></svg>";
const ST_BRANCH: &str = "<svg class=\"st-br\" width=\"24\" height=\"28\" aria-hidden=\"true\"><path class=\"t\" d=\"M 10 0 V 7\"/><path class=\"c\" d=\"M 10 7 A 7 7 0 0 0 17 14 H 22\"/><path class=\"d\" d=\"M 10 7 V 28\"/></svg>";

pub fn mdview_shell() -> Value {
    let html = format!(
        "<div class=\"mv\">\
         <header class=\"mv-bar\">\
           <span class=\"mv-name\"></span>\
           <span class=\"mv-spacer\"></span>\
           <button type=\"button\" class=\"mv-icon\" data-act=\"out\" title=\"Open in editor\" aria-label=\"Open in editor\">{OUT_ICON}</button>\
           <div class=\"winctl\">\
             <button type=\"button\" class=\"wc-min\" data-act=\"min\" title=\"Minimize\" aria-label=\"Minimize\">{MIN_ICON}</button>\
             <button type=\"button\" class=\"wc-max\" data-act=\"max\" title=\"Maximize\" aria-label=\"Maximize\">{MAX_ICON}</button>\
             <button type=\"button\" class=\"wc-close\" data-act=\"close\" title=\"Close\" aria-label=\"Close\">{CLOSE_ICON}</button>\
           </div>\
         </header>\
         <main class=\"mv-card\" tabindex=\"-1\"><article class=\"mv-doc\"></article></main>\
         </div>"
    );
    json!({ "html": html, "max": MAX_ICON, "restore": RESTORE_ICON })
}

pub fn edges_veil_strips(side: &str) -> String {
    const BLUR: [f64; 3] = [0.9, 2.5, 4.2];
    let dir = if side == "top" { "to top" } else { "to bottom" };
    let step = 100.0 / 5.0;
    let mut out = String::new();
    for (i, px) in BLUR.iter().enumerate() {
        #[allow(clippy::cast_precision_loss)]
        let a = (i as f64) * step;
        let mask = if i == 0 {
            format!(
                "linear-gradient({dir}, transparent {:.2}%, #000 {:.2}%, #000 {:.2}%, transparent {:.2}%)",
                a,
                a + step,
                a + 2.0 * step,
                a + 3.0 * step
            )
        } else {
            format!(
                "linear-gradient({dir}, transparent {:.2}%, #000 {:.2}%)",
                a,
                a + step
            )
        };
        let _ = write!(
            out,
            "<i style=\"-webkit-backdrop-filter:blur(calc(var(--k, 0) * {px}px));backdrop-filter:blur(calc(var(--k, 0) * {px}px));-webkit-mask-image:{mask};mask-image:{mask}\"></i>"
        );
    }
    out
}

fn design_subline(d: &Value) -> String {
    let group = d.get("group").and_then(Value::as_str).unwrap_or("");
    let s = |k: &str| d.get(k).and_then(Value::as_str).unwrap_or("");
    let parts: Vec<String> = match group {
        "system" => [s("family"), s("scheme")]
            .into_iter()
            .filter(|x| !x.is_empty())
            .map(str::to_string)
            .collect(),
        "template" => {
            let dens = s("density");
            let d_str = if dens.is_empty() {
                String::new()
            } else {
                format!("{dens} density")
            };
            [s("scheme"), d_str.as_str()]
                .into_iter()
                .filter(|x| !x.is_empty())
                .map(str::to_string)
                .collect()
        }
        _ => [s("style"), "made here"]
            .into_iter()
            .filter(|x| !x.is_empty())
            .map(str::to_string)
            .collect(),
    };
    parts.join(" \u{00B7} ")
}

pub fn designs_html(data: &Value, open_map: &Value) -> String {
    let sections = [
        ("systems", "Design systems", false, ""),
        ("templates", "Slide templates", true, ""),
        (
            "custom",
            "Custom designs",
            false,
            "Nothing made here yet \u{2014} press Create your own.",
        ),
    ];
    let mut out = String::new();
    for (key, title, closed_default, hint) in sections {
        let items = data
            .get(key)
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice);
        if items.is_empty() && key != "custom" {
            continue;
        }
        let is_open = match open_map.get(key) {
            Some(Value::Bool(b)) => *b,
            _ => !closed_default,
        };
        let _ = write!(
            out,
            "<div class=\"ds-sec\" data-sec=\"{key}\" data-open=\"{is_open}\">\
             <button type=\"button\" class=\"ds-sec-head\" aria-expanded=\"{is_open}\">\
               <span class=\"ds-chev\">{CHEV_12}</span>\
               <span class=\"ds-sec-name\">{}</span>\
               <span class=\"ds-count\">{}</span>\
             </button><div class=\"ds-rows\">",
            esc_html(title),
            items.len()
        );
        for d in items {
            let id = d.get("id").and_then(Value::as_str).unwrap_or("");
            let name = d.get("name").and_then(Value::as_str).unwrap_or("");
            let group = d.get("group").and_then(Value::as_str).unwrap_or("");
            let desc = d.get("description").and_then(Value::as_str).unwrap_or(name);
            let src = d
                .get("thumb")
                .or_else(|| d.get("image"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let img_attr = if src.is_empty() {
                " data-none=\"1\"".to_string()
            } else {
                format!(" src=\"{}\"", esc_html(src))
            };
            let rm_html = if group == "custom" {
                format!(
                    "<span class=\"ds-x\" role=\"button\" tabindex=\"0\" title=\"Remove {}\" aria-label=\"Remove {}\">{X_10}</span>",
                    esc_html(name),
                    esc_html(name)
                )
            } else {
                String::new()
            };
            let _ = write!(
                out,
                "<button type=\"button\" class=\"ds-row\" data-id=\"{}\" data-group=\"{}\" title=\"{}\">\
                   <img class=\"ds-thumb\" alt=\"\" decoding=\"async\"{img_attr}>\
                   <span class=\"ds-row-text\"><span class=\"ds-name\">{}</span><span class=\"ds-sub\">{}</span></span>\
                   {rm_html}\
                 </button>",
                esc_html(id),
                esc_html(group),
                esc_html(desc),
                esc_html(name),
                esc_html(&design_subline(d))
            );
        }
        if items.is_empty() && !hint.is_empty() {
            let _ = write!(out, "<div class=\"ds-hint\">{}</div>", esc_html(hint));
        }
        out.push_str("</div></div>");
    }
    out
}

pub fn validate_github_url(value: &str) -> Option<String> {
    let mut v = value.trim().to_string();
    if v.is_empty() {
        return None;
    }
    let has_scheme = v.contains("://");
    if !has_scheme {
        v = format!("https://{v}");
    }
    let rest = v.strip_prefix("https://").or_else(|| {
        v.get(..8)
            .filter(|p| p.eq_ignore_ascii_case("https://"))
            .map(|_| &v[8..])
    })?;
    if rest.contains(['@', '?', '#', ':']) {
        return None;
    }
    let (host, path) = rest.split_once('/')?;
    if !host.eq_ignore_ascii_case("github.com") {
        return None;
    }
    let trimmed_path = path.trim_end_matches('/');
    let segs: Vec<&str> = trimmed_path.split('/').collect();
    let seg_ok = |s: &str| {
        !s.is_empty()
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
    };
    if segs.len() < 2 || !seg_ok(segs[0]) || !seg_ok(segs[1]) {
        return None;
    }
    if segs.len() == 2 {
        return Some(v);
    }
    if segs.len() >= 4 && segs[2] == "tree" && segs[3..].iter().copied().all(seg_ok) {
        return Some(v);
    }
    None
}

pub fn plugin_row_html(item: &Value, is_busy: bool) -> String {
    let id = item.get("id").and_then(Value::as_str).unwrap_or("");
    let name = item.get("name").and_then(Value::as_str).unwrap_or("");
    let ver_raw = item.get("version").and_then(Value::as_str).unwrap_or("");
    let ver = if ver_raw.is_empty() {
        String::new()
    } else if ver_raw.starts_with(['v', 'V']) {
        ver_raw.to_string()
    } else {
        format!("v{ver_raw}")
    };
    let caps = item
        .get("capabilities")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let has_cap = |k: &str| caps.iter().any(|c| c.as_str() == Some(k));
    let kind = item.get("kind").and_then(Value::as_str).unwrap_or("");
    let tag_label = if has_cap("mcp") {
        "MCP"
    } else if has_cap("provider") {
        "Models"
    } else if kind == "claude" {
        "Claude"
    } else if kind == "skill" {
        "Skill"
    } else {
        ""
    };
    let notes: String = item
        .get("notes")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default();
    let enabled = item
        .get("enabled")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let error = item.get("error").and_then(Value::as_str).unwrap_or("");
    let status = item.get("status").and_then(Value::as_str).unwrap_or("");
    let state_text = if !status.is_empty() {
        status
    } else if !error.is_empty() {
        "Error"
    } else if enabled {
        "Enabled"
    } else {
        "Disabled"
    };
    let data_state = if is_busy {
        "busy"
    } else if !error.is_empty() {
        "error"
    } else if enabled {
        "enabled"
    } else {
        "disabled"
    };
    let dis_attr = if is_busy { " disabled" } else { "" };
    format!(
        "<div class=\"pl-row\" data-id=\"{}\" data-state=\"{data_state}\" title=\"{}\" style=\"animation:none\">\
           <div class=\"pl-top\">\
             <button type=\"button\" class=\"pl-name\" title=\"Change {} with Zen\">{}</button>\
             <span class=\"pl-ver\"{}>{}</span>\
             <span class=\"pl-tag\"{}>{}</span>\
           </div>\
           <div class=\"pl-sub\">\
             <span class=\"pl-dot\" aria-hidden=\"true\"></span>\
             <span class=\"pl-state\" title=\"{}\">{}</span>\
             <div class=\"pl-actions\">\
               <button type=\"button\" class=\"pl-toggle\" role=\"switch\" aria-checked=\"{enabled}\" aria-label=\"{} {}\"{dis_attr}><i aria-hidden=\"true\"></i></button>\
               <button type=\"button\" class=\"pl-remove\" aria-label=\"Remove {}\"{dis_attr}>{REMOVE_PL}</button>\
             </div>\
           </div>\
           <div class=\"pl-err\"{}>{}</div>\
         </div>",
        esc_html(id),
        esc_html(&notes),
        esc_html(name),
        esc_html(name),
        if ver.is_empty() { " hidden" } else { "" },
        esc_html(&ver),
        if tag_label.is_empty() { " hidden" } else { "" },
        esc_html(tag_label),
        esc_html(state_text),
        esc_html(state_text),
        if enabled { "Disable" } else { "Enable" },
        esc_html(name),
        esc_html(name),
        if error.is_empty() { " hidden" } else { "" },
        esc_html(error),
    )
}

pub fn plugin_choices_html(list: &[Value]) -> String {
    let mut out = String::new();
    for p in list {
        let name = p.get("name").and_then(Value::as_str).unwrap_or("").trim();
        if name.is_empty() {
            continue;
        }
        let ok = p.get("ok").and_then(Value::as_bool).unwrap_or(false);
        let desc = if ok {
            p.get("description")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
        } else {
            let w = p.get("why").and_then(Value::as_str).unwrap_or("").trim();
            if w.is_empty() {
                "Cannot be installed here"
            } else {
                w
            }
        };
        let dis = if ok { "" } else { " disabled" };
        let _ = write!(
            out,
            "<button type=\"button\" class=\"pl-pick\" data-plugin=\"{}\"{dis}>\
               <span class=\"pl-pick-name\">{}</span>\
               <span class=\"pl-pick-desc\" title=\"{}\">{}</span>\
             </button>",
            esc_html(name),
            esc_html(name),
            esc_html(desc),
            esc_html(desc)
        );
    }
    out
}

pub fn settings_tree_html(cat: &Value, closed: &[String], seen: &[String]) -> Value {
    let closed_set: HashSet<&str> = closed.iter().map(String::as_str).collect();
    let seen_set: HashSet<&str> = seen.iter().map(String::as_str).collect();
    let mut now_seen = Vec::new();
    let mut html = String::new();
    let mut known = Vec::new();
    for (tk, title) in [("api", "API models"), ("subs", "Connected models")] {
        let provs = cat
            .get(tk)
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice);
        let _ = write!(
            html,
            "<div class=\"st-root\"><div class=\"st-title\">{}</div><div class=\"st-group\"{}>",
            esc_html(title),
            if provs.is_empty() {
                " data-empty=\"\""
            } else {
                ""
            }
        );
        for p in provs {
            let pid = p.get("id").and_then(Value::as_str).unwrap_or("");
            let pname = p.get("name").and_then(Value::as_str).unwrap_or("");
            let models = p
                .get("models")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice);
            let key = format!("{tk}:{pid}");
            let open = !closed_set.contains(key.as_str());
            let fresh = !seen_set.contains(key.as_str());
            now_seen.push(key.clone());
            let _ = write!(
                html,
                "<div class=\"st-sec\" data-key=\"{}\"{}{}>\
                   <button type=\"button\" class=\"st-head\" aria-expanded=\"{open}\"><span class=\"hl\">{}</span><span class=\"tag\">{}</span></button>\
                   <div class=\"st-body\"><div class=\"st-fold\"><div class=\"st-tree\">",
                esc_html(&key),
                if open { " data-open=\"\"" } else { "" },
                if fresh { " data-enter=\"\"" } else { "" },
                esc_html(pname),
                models.len()
            );
            for (i, m) in models.iter().enumerate() {
                let mid = m.get("id").and_then(Value::as_str).unwrap_or("");
                let mname = m.get("name").and_then(Value::as_str).unwrap_or("");
                let mk = format!("{key}:{mid}");
                let ref_id = format!("{pid}/{mid}");
                let fresh_m = !seen_set.contains(mk.as_str());
                now_seen.push(mk.clone());
                known.push(json!({ "ref": ref_id, "name": mname, "provider": pname }));
                let last_cls = if i + 1 == models.len() { " last" } else { "" };
                let enter_attr = if fresh_m {
                    format!(
                        " data-enter=\"\" style=\"animation-delay:{}ms\"",
                        (if fresh { 80 } else { 0 }) + i * 45
                    )
                } else {
                    String::new()
                };
                let _ = write!(
                    html,
                    "<div class=\"st-row{last_cls}\"{enter_attr}>\
                       <button type=\"button\" class=\"st-item\" draggable=\"true\" data-key=\"{}\" data-ref=\"{}\">{ST_BRANCH}<span class=\"lbl\">{}</span><span class=\"lv\"></span></button>\
                     </div>",
                    esc_html(&mk),
                    esc_html(&ref_id),
                    esc_html(mname)
                );
            }
            html.push_str("</div></div></div></div>");
        }
        html.push_str("</div></div>");
    }
    json!({ "html": html, "seen": now_seen, "known": known })
}

pub fn settings_managers_html(list: &[Value], open_ids: &[String]) -> String {
    const PHASES: &[(&str, &str)] = &[
        ("concept", "Concept"),
        ("research", "Research"),
        ("design", "Design"),
        ("build", "Build"),
        ("compose", "Compose"),
        ("review", "Review"),
    ];
    let open_set: HashSet<&str> = open_ids.iter().map(String::as_str).collect();
    let mut out = String::new();
    for (title, want_own) in [("Built-in", false), ("Extensions", true)] {
        let items: Vec<&Value> = list
            .iter()
            .filter(|p| p.get("own").and_then(Value::as_bool).unwrap_or(false) == want_own)
            .collect();
        if items.is_empty() {
            continue;
        }
        let _ = write!(
            out,
            "<div class=\"mg-sec\"><div class=\"mg-sec-head\">{title}</div>"
        );
        let mut order: Vec<String> = PHASES.iter().map(|(k, _)| (*k).to_string()).collect();
        for p in &items {
            if let Some(ph) = p.get("phase").and_then(Value::as_str)
                && !order.iter().any(|x| x == ph)
            {
                order.push(ph.to_string());
            }
        }
        for key in order {
            let in_phase: Vec<&&Value> = items
                .iter()
                .filter(|p| p.get("phase").and_then(Value::as_str) == Some(key.as_str()))
                .collect();
            if in_phase.is_empty() {
                continue;
            }
            let phase_lbl = PHASES
                .iter()
                .find(|(k, _)| *k == key)
                .map_or(key.as_str(), |(_, v)| *v);
            let _ = write!(out, "<div class=\"mg-phase\">{}</div>", esc_html(phase_lbl));
            for p in in_phase {
                let id = p.get("id").and_then(Value::as_str).unwrap_or("");
                let ptitle = p.get("title").and_then(Value::as_str).unwrap_or("");
                let skills = p
                    .get("skills")
                    .and_then(Value::as_array)
                    .map_or(&[][..], Vec::as_slice);
                let is_open = open_set.contains(id);
                let _ = write!(
                    out,
                    "<div class=\"grp\" data-id=\"{}\"{}>\
                       <button type=\"button\" class=\"grp-head\" aria-expanded=\"{is_open}\"><span>{}</span><i class=\"mg-n\">{}</i>{CHEV_MG}</button>\
                       <div class=\"grp-body\"><div class=\"grp-inner\"><div class=\"mg-skills\">",
                    esc_html(id),
                    if is_open { " data-open=\"\"" } else { "" },
                    esc_html(ptitle),
                    skills.len()
                );
                for sk in skills {
                    let st = sk.get("title").and_then(Value::as_str).unwrap_or("");
                    let own = sk.get("own").and_then(Value::as_bool).unwrap_or(false);
                    let _ = write!(
                        out,
                        "<span class=\"mg-chip\"{}>{}</span>",
                        if own { " data-own=\"\"" } else { "" },
                        esc_html(st)
                    );
                }
                out.push_str("</div></div></div></div>");
            }
        }
        out.push_str("</div>");
    }
    out
}

pub fn settings_automations_html(rows: &[Value]) -> String {
    if rows.is_empty() {
        return "<div class=\"au-empty\">/schedule every 2h \u{2026}</div>".to_string();
    }
    let mut out = String::new();
    for t in rows {
        let id = t.get("id").and_then(Value::as_str).unwrap_or("");
        let name = t.get("name").and_then(Value::as_str).unwrap_or("");
        let when = t.get("when").and_then(Value::as_str).unwrap_or("");
        let model = t.get("model").and_then(Value::as_str).unwrap_or("");
        let enabled = t.get("enabled").and_then(Value::as_bool).unwrap_or(false);
        let changes = t.get("changes").and_then(Value::as_bool).unwrap_or(false);
        let running = t.get("running").and_then(Value::as_bool).unwrap_or(false);
        let queued = t.get("queued").and_then(Value::as_bool).unwrap_or(false);
        let last_run = t.get("lastRun");
        let last_ok = last_run.and_then(|r| r.get("ok")).and_then(Value::as_bool);
        let bad = last_ok == Some(false);
        let last_txt = if running {
            "Running\u{2026}".to_string()
        } else if queued {
            "Waiting".to_string()
        } else if let Some(lr) = last_run.filter(|v| v.is_object()) {
            let sum = lr.get("summary").and_then(Value::as_str).unwrap_or("");
            let fmt_at = lr.get("atText").and_then(Value::as_str).unwrap_or("");
            format!(
                "{}{fmt_at} \u{00B7} {sum}",
                if bad { "Failed \u{00B7} " } else { "" }
            )
        } else if enabled {
            let next_txt = t.get("nextText").and_then(Value::as_str).unwrap_or("");
            format!("Next {next_txt}")
        } else {
            "Off".to_string()
        };
        let sub = format!(
            "{when} \u{00B7} {} \u{00B7} {model}",
            if changes {
                "may change files"
            } else {
                "read-only"
            }
        );
        let _ = write!(
            out,
            "<div class=\"au-row\" data-id=\"{}\"{}>\
               <div class=\"au-main\">\
                 <span class=\"au-name\">{}</span>\
                 <span class=\"au-sub\">{}</span>\
                 <span class=\"au-last{}\">{}</span>\
               </div>\
               <button type=\"button\" class=\"au-btn\" data-act=\"run\">Run now</button>\
               <button type=\"button\" class=\"au-btn\" data-act=\"toggle\">{}</button>\
               <button type=\"button\" class=\"au-btn\" data-act=\"remove\">Remove</button>\
             </div>",
            esc_html(id),
            if enabled { "" } else { " data-off=\"\"" },
            esc_html(name),
            esc_html(&sub),
            if bad && !running { " bad" } else { "" },
            esc_html(&last_txt),
            if enabled { "Switch off" } else { "Switch on" }
        );
    }
    out
}

pub fn prov_card_html(item: &Value, go_icon: &str) -> String {
    let id = esc_html(item.get("id").and_then(Value::as_str).unwrap_or(""));
    let name = esc_html(item.get("name").and_then(Value::as_str).unwrap_or(""));
    format!(
        "<div class=\"prov\" data-id=\"{id}\">\
         <div class=\"prov-row\"><i class=\"prov-dot\" aria-hidden=\"true\"></i><span class=\"prov-name\">{name}</span>\
         <button type=\"button\" class=\"prov-act\" aria-expanded=\"false\" aria-label=\"Connect {name}\">\
         <span class=\"pa pa-connect\">Connect</span><span class=\"pa pa-on\">Connected</span><span class=\"pa pa-off\">Disconnect</span>\
         </button></div>\
         <div class=\"prov-form\"><div class=\"prov-form-in\"><div class=\"prov-field\">\
         <input type=\"password\" class=\"prov-key\" autocomplete=\"off\" spellcheck=\"false\" maxlength=\"512\" aria-label=\"{name} API key\">\
         <button type=\"button\" class=\"prov-go\" aria-label=\"Connect {name}\">{go_icon}</button>\
         </div></div></div>\
         </div>"
    )
}

pub fn tiers_chip_html(ref_id: &str, info: Option<&Value>) -> String {
    let name_raw = info
        .and_then(|v| v.get("name").and_then(Value::as_str))
        .unwrap_or_else(|| ref_id.split_once('/').map_or(ref_id, |x| x.1));
    let prov_raw = info
        .and_then(|v| v.get("provider").and_then(Value::as_str))
        .unwrap_or_else(|| ref_id.split_once('/').map_or("", |x| x.0));
    let missing = if info.is_none() { " data-missing=\"\"" } else { "" };
    format!(
        "<div class=\"chip\" draggable=\"true\" tabindex=\"0\" role=\"listitem\" data-ref=\"{}\"{missing}>\
         <span class=\"nm\">{}</span><span class=\"pv\">{}</span>\
         <button type=\"button\" class=\"x\" tabindex=\"-1\" aria-label=\"Remove\">\
         <svg width=\"8\" height=\"8\" viewBox=\"0 0 8 8\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.1\" stroke-linecap=\"round\"><path d=\"M1.5 1.5l5 5M6.5 1.5l-5 5\"/></svg>\
         </button></div>",
        esc_html(ref_id),
        esc_html(name_raw),
        esc_html(prov_raw),
    )
}

pub fn tiers_place(mut state: Value, ref_id: &str, lv: Option<&str>, before: Option<&str>) -> Value {
    let levels = ["low", "medium", "high"];
    let Some(obj) = state.as_object_mut() else {
        return state;
    };
    let tiers_val = obj
        .entry("tiers")
        .or_insert_with(|| json!({ "low": [], "medium": [], "high": [] }));
    let Some(tiers) = tiers_val.as_object_mut() else {
        return state;
    };
    for l in levels {
        if let Some(arr) = tiers.get_mut(l).and_then(Value::as_array_mut) {
            arr.retain(|v| v.as_str() != Some(ref_id));
        }
    }
    if let Some(target_lv) = lv.filter(|l| levels.contains(l)) {
        let arr_val = tiers.entry(target_lv).or_insert_with(|| json!([]));
        if let Some(arr) = arr_val.as_array_mut() {
            let pos = before
                .and_then(|b| arr.iter().position(|v| v.as_str() == Some(b)))
                .unwrap_or(arr.len());
            arr.insert(pos, json!(ref_id));
        }
    }
    state
}

#[must_use]
pub fn ds_peek_meta_html(p: &Value) -> String {
    let colors = p.get("colors").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
    let fonts: Vec<String> = p
        .get("fonts")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).take(2).collect())
        .unwrap_or_default();
    let mut html = String::new();
    for c in colors.iter().take(6) {
        let s = c.as_str().unwrap_or("");
        let ok = s.len() >= 3
            && s.len() <= 40
            && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"#(),.% -".contains(&b));
        if ok {
            let _ = write!(html, "<span class=\"sw\" style=\"background:{}\"></span>", esc_html(s));
        }
    }
    if !fonts.is_empty() {
        let _ = write!(html, "<span class=\"fn\">{}</span>", esc_html(&fonts.join(" · ")));
    }
    html
}

#[must_use]
pub fn plugin_normalize_list(list: &[Value]) -> Value {
    let s_val = |v: Option<&Value>| -> String {
        match v {
            Some(Value::String(s)) => s.clone(),
            Some(Value::Null) | None => String::new(),
            Some(other) => other.to_string(),
        }
    };
    let out: Vec<Value> = list
        .iter()
        .filter_map(|raw| {
            let o = raw.as_object()?;
            let id = s_val(o.get("id"));
            if id.is_empty() {
                return None;
            }
            let name = s_val(o.get("name"));
            let repo = s_val(o.get("repository"));
            let disp = if !name.is_empty() { name } else if !repo.is_empty() { repo } else { id.clone() };
            let caps = o.get("capabilities").and_then(Value::as_array).map(|a| a.iter().map(|v| s_val(Some(v))).collect::<Vec<_>>()).unwrap_or_default();
            let notes = o.get("notes").and_then(Value::as_array).map(|a| a.iter().map(|v| s_val(Some(v))).filter(|s| !s.is_empty()).collect::<Vec<_>>()).unwrap_or_default();
            Some(json!({
                "id": id,
                "name": disp,
                "version": s_val(o.get("version")),
                "status": s_val(o.get("status")),
                "error": s_val(o.get("error")),
                "enabled": o.get("enabled").and_then(Value::as_bool).unwrap_or(false),
                "capabilities": caps,
                "kind": s_val(o.get("kind")),
                "notes": notes,
            }))
        })
        .collect();
    Value::Array(out)
}

pub fn dispatch(op: &str, p: &Value) -> Result<Value, String> {
    if op.starts_with("ui.panel.settings_") || op == "ui.panel.prov_card_html" || op.starts_with("ui.panel.tiers_") {
        return dispatch_settings_panel(op, p);
    }
    match op {
        "ui.panel.mdview_shell" => Ok(mdview_shell()),
        "ui.panel.edges_veils" => Ok(json!(edges_veil_strips(p.get("side").and_then(Value::as_str).unwrap_or("top")))),
        "ui.panel.designs_html" => Ok(json!(designs_html(p.get("data").unwrap_or(&Value::Null), p.get("open").unwrap_or(&Value::Null)))),
        "ui.panel.github_url" => Ok(json!(validate_github_url(p.get("value").and_then(Value::as_str).unwrap_or("")))),
        "ui.panel.plugin_row_html" => Ok(json!(plugin_row_html(p.get("item").unwrap_or(&Value::Null), p.get("busy").and_then(Value::as_bool).unwrap_or(false)))),
        "ui.panel.plugin_choices_html" => Ok(json!(plugin_choices_html(p.get("list").and_then(Value::as_array).map_or(&[][..], Vec::as_slice)))),
        "ui.panel.ds_peek_meta" => Ok(json!(ds_peek_meta_html(p))),
        "ui.panel.plugin_normalize" => Ok(plugin_normalize_list(p.get("list").and_then(Value::as_array).map_or(&[][..], Vec::as_slice))),
        "ui.panel.browser_tab_html" => Ok(json!(
            "<span class=\"bw-tab-dot\" aria-hidden=\"true\"></span>\
             <span class=\"bw-tab-title\"></span>\
             <button type=\"button\" class=\"bw-tab-x\" aria-label=\"Close tab\">\
               <svg width=\"10\" height=\"10\" viewBox=\"0 0 12 12\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\"><path d=\"M3 3l6 6M9 3l-6 6\"/></svg>\
             </button>"
        )),
        "ui.panel.browser_state_plan" => Ok(browser_state_plan(p)),
        "ui.panel.browser_bounds" => Ok(browser_bounds_plan(p)),
        "ui.panel.designs_peek_pos" => Ok(designs_peek_pos(p)),
        "ui.panel.edges_frame" => Ok(edges_frame_plan(p)),
        "ui.panel.plugin_install_outcome" => Ok(plugin_install_outcome(p)),
        _ => Err(format!("unknown panel op: {op}")),
    }
}

fn dispatch_settings_panel(op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "ui.panel.settings_tree_html" => {
            let cat = p.get("cat").unwrap_or(&Value::Null);
            let closed: Vec<String> = p.get("closed").and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect()).unwrap_or_default();
            let seen: Vec<String> = p.get("seen").and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect()).unwrap_or_default();
            Ok(settings_tree_html(cat, &closed, &seen))
        }
        "ui.panel.settings_managers_html" => {
            let list = p.get("list").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
            let open_ids: Vec<String> = p.get("open").and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect()).unwrap_or_default();
            Ok(json!(settings_managers_html(list, &open_ids)))
        }
        "ui.panel.settings_automations_html" => Ok(json!(settings_automations_html(p.get("rows").and_then(Value::as_array).map_or(&[][..], Vec::as_slice)))),
        "ui.panel.prov_card_html" => Ok(json!(prov_card_html(p.get("item").unwrap_or(&Value::Null), p.get("goIcon").and_then(Value::as_str).unwrap_or("")))),
        "ui.panel.tiers_chip_html" => Ok(json!(tiers_chip_html(p.get("ref").and_then(Value::as_str).unwrap_or(""), p.get("info").filter(|v| v.is_object())))),
        "ui.panel.tiers_place" => Ok(tiers_place(p.get("state").cloned().unwrap_or(Value::Null), p.get("ref").and_then(Value::as_str).unwrap_or(""), p.get("lv").and_then(Value::as_str), p.get("before").and_then(Value::as_str))),
        "ui.panel.settings_seg_defaults" => Ok(json!({
            "zenith-access": "turbo",
            "zenith-retries": "3",
            "zenith-retry-wait": "normal",
            "zenith-au-background": "on",
            "zenith-au-login": "off",
        })),
        _ => Err(format!("unknown panel op: {op}")),
    }
}

#[allow(clippy::cast_possible_truncation)]
fn browser_bounds_plan(params: &Value) -> Value {
    let open = params.get("open").and_then(Value::as_bool).unwrap_or(false);
    let reveal_done = params.get("revealDone").and_then(Value::as_bool).unwrap_or(true);
    let last = params.get("last").unwrap_or(&Value::Null);
    let next = if !open {
        Some(json!({ "x": 0, "y": 0, "width": 0, "height": 0 }))
    } else if !reveal_done {
        None
    } else {
        let rect = params.get("rect").unwrap_or(&Value::Null);
        let width = rect.get("width").and_then(Value::as_f64).unwrap_or(0.0);
        let height = rect.get("height").and_then(Value::as_f64).unwrap_or(0.0);
        if width < 10.0 || height < 10.0 {
            None
        } else {
            let left = rect.get("left").and_then(Value::as_f64).unwrap_or(0.0);
            let top = rect.get("top").and_then(Value::as_f64).unwrap_or(0.0);
            Some(json!({
                "x": left.round() as i64,
                "y": top.round() as i64,
                "width": width.round() as i64,
                "height": height.round() as i64,
            }))
        }
    };
    let send = next.as_ref().is_some_and(|n| {
        ["x", "y", "width", "height"].iter().any(|k| n.get(k) != last.get(k))
    });
    if send { next.unwrap_or(Value::Null) } else { Value::Null }
}

fn browser_state_plan(p: &Value) -> Value {
    let state = p.get("state").filter(|v| v.is_object()).cloned().unwrap_or_else(|| json!({}));
    let open = state.get("open").and_then(Value::as_bool).unwrap_or(false);
    let active_id = state.get("activeId").and_then(Value::as_str).unwrap_or("");
    let ai_active = state.get("aiActive").and_then(Value::as_bool).unwrap_or(false);
    let raw_tabs = state.get("tabs").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
    let tabs: Vec<Value> = raw_tabs
        .iter()
        .filter_map(|t| {
            let id = t.get("id").and_then(Value::as_str)?;
            let url = t.get("url").and_then(Value::as_str).unwrap_or("");
            let title_raw = t.get("title").and_then(Value::as_str).unwrap_or("");
            let title = if title_raw.is_empty() { "New Tab" } else { title_raw };
            let hint = if url.is_empty() { title } else { url };
            Some(json!({
                "id": id,
                "active": id == active_id,
                "loading": t.get("loading").and_then(Value::as_bool).unwrap_or(false),
                "title": title,
                "hint": hint,
                "url": url,
                "canGoBack": t.get("canGoBack").and_then(Value::as_bool).unwrap_or(false),
                "canGoForward": t.get("canGoForward").and_then(Value::as_bool).unwrap_or(false),
            }))
        })
        .collect();
    let active = tabs.iter().find(|t| t.get("id").and_then(Value::as_str) == Some(active_id));
    json!({
        "open": open,
        "activeId": active_id,
        "aiHidden": !ai_active,
        "barLoading": active.and_then(|t| t.get("loading")).and_then(Value::as_bool).unwrap_or(false),
        "backDisabled": !active.and_then(|t| t.get("canGoBack")).and_then(Value::as_bool).unwrap_or(false),
        "fwdDisabled": !active.and_then(|t| t.get("canGoForward")).and_then(Value::as_bool).unwrap_or(false),
        "urlVal": active.and_then(|t| t.get("url")).and_then(Value::as_str).unwrap_or(""),
        "tabs": tabs,
    })
}

#[allow(clippy::cast_possible_truncation)]
fn designs_peek_pos(p: &Value) -> Value {
    let px = p.get("px").and_then(Value::as_f64).unwrap_or(0.0);
    let py = p.get("py").and_then(Value::as_f64).unwrap_or(0.0);
    let w = p.get("w").and_then(Value::as_f64).filter(|v| *v > 0.0).unwrap_or(380.0);
    let h = p.get("h").and_then(Value::as_f64).filter(|v| *v > 0.0).unwrap_or(200.0);
    let win_w = p.get("winW").and_then(Value::as_f64).unwrap_or(1200.0);
    let win_h = p.get("winH").and_then(Value::as_f64).unwrap_or(800.0);
    let pad = 20.0;
    let mut left = px + pad;
    if left + w > win_w - 10.0 {
        left = px - w - pad;
    }
    if left < 10.0 {
        left = 10.0;
    }
    let top = (py - h / 2.0).clamp(10.0, (win_h - h - 10.0).max(10.0));
    json!(format!("translate3d({}px, {}px, 0)", left.round() as i64, top.round() as i64))
}

fn edges_frame_plan(p: &Value) -> Value {
    let zone = 48.0_f64;
    let client_h = p.get("clientH").and_then(Value::as_f64).unwrap_or(0.0);
    let scroll_h = p.get("scrollH").and_then(Value::as_f64).unwrap_or(0.0);
    let scroll_top = p.get("scrollTop").and_then(Value::as_f64).unwrap_or(0.0);
    let off_l = p.get("offL").and_then(Value::as_f64).unwrap_or(0.0);
    let off_t = p.get("offT").and_then(Value::as_f64).unwrap_or(0.0);
    let off_w = p.get("offW").and_then(Value::as_f64).unwrap_or(0.0);
    let off_h = p.get("offH").and_then(Value::as_f64).unwrap_or(0.0);
    let visible = p.get("visible").and_then(Value::as_bool).unwrap_or(false);
    let reduce = p.get("reduce").and_then(Value::as_bool).unwrap_or(false);

    let h = zone.min(client_h * 0.28).round();
    let max_s = scroll_h - client_h;
    if !visible || h < 12.0 || max_s <= 2.0 {
        return json!({
            "shown": false,
            "topHidden": true,
            "botHidden": true,
            "et": "0px",
            "eb": "0px",
        });
    }
    let kt = if scroll_top <= 2.0 { 0.0 } else { (scroll_top / h).clamp(0.0, 1.0) };
    let kb = if max_s - scroll_top <= 2.0 { 0.0 } else { ((max_s - scroll_top) / h).clamp(0.0, 1.0) };
    let key = format!("{off_l},{off_t},{off_w},{off_h},{h}");
    let box_css = format!("left:{off_l}px;width:{off_w}px;height:{h}px;");
    json!({
        "shown": true,
        "key": key,
        "topCss": format!("{box_css}top:{off_t}px;"),
        "botCss": format!("{box_css}top:{}px;", off_t + off_h - h),
        "topHidden": reduce || kt < 0.01,
        "botHidden": reduce || kb < 0.01,
        "kt": format!("{kt:.3}"),
        "kb": format!("{kb:.3}"),
        "et": format!("{:.1}px", kt * h),
        "eb": format!("{:.1}px", kb * h),
    })
}

fn plugin_install_outcome(p: &Value) -> Value {
    let res = p.get("res").unwrap_or(&Value::Null);
    let ok = res.get("ok").and_then(Value::as_bool).unwrap_or(false);
    if ok {
        return json!({ "mode": "ok", "status": "", "statusKind": "", "refresh": true });
    }
    if let Some(choose) = res.get("choose").and_then(Value::as_array) {
        let items: Vec<Value> = choose
            .iter()
            .filter_map(|c| {
                let name = c.get("name").and_then(Value::as_str).unwrap_or("").trim();
                if name.is_empty() {
                    return None;
                }
                Some(json!({
                    "name": name,
                    "description": c.get("description").and_then(Value::as_str).unwrap_or(""),
                    "ok": c.get("ok").and_then(Value::as_bool).unwrap_or(false),
                    "why": c.get("why").and_then(Value::as_str).unwrap_or(""),
                }))
            })
            .collect();
        if !items.is_empty() {
            return json!({
                "mode": "choose",
                "choicesHtml": plugin_choices_html(&items),
                "status": "Choose a plugin",
                "statusKind": "",
                "refresh": false,
            });
        }
    }
    if res.get("record").and_then(|r| r.get("id")).and_then(Value::as_str).is_some_and(|s| !s.is_empty()) {
        return json!({ "mode": "record", "status": "", "statusKind": "", "refresh": true });
    }
    let err = res
        .get("error")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("Install failed");
    json!({ "mode": "error", "status": err, "statusKind": "error", "refresh": false })
}
