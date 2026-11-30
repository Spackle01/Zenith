//! HTML builders and formatters for `PromptBar`, Chat cards, Git menu, History tree, Studios tray, and Status pills.

use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;

use crate::app_view::commands::{mark_cmds, picked_map};
use crate::md::inline::esc_html;
use crate::secrets::{find as find_secrets, hide as hide_secret};

const ICON_PLUS: &str = "<svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\"><path d=\"M8 3v10M3 8h10\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\"/></svg>";
const ICON_CHEV: &str = "<svg width=\"10\" height=\"10\" viewBox=\"0 0 10 10\"><path d=\"M2.5 4l2.5 2.5L7.5 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>";
const ICON_MIC: &str = "<svg width=\"15\" height=\"15\" viewBox=\"0 0 16 16\"><rect x=\"5.5\" y=\"1.5\" width=\"5\" height=\"8.5\" rx=\"2.5\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\"/><path d=\"M3 7.5a5 5 0 0 0 10 0M8 12.5v2\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\"/></svg>";
const ICON_CHECK: &str = "<svg width=\"13\" height=\"13\" viewBox=\"0 0 14 14\"><path d=\"M3 7.5l2.6 2.6L11 4.5\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>";
const ICON_X: &str = "<svg width=\"10\" height=\"10\" viewBox=\"0 0 10 10\"><path d=\"M2.5 2.5l5 5M7.5 2.5l-5 5\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\"/></svg>";
const ICON_FILE: &str = "<svg width=\"15\" height=\"15\" viewBox=\"0 0 16 16\"><path d=\"M4 1.5h5.5L12.5 4.5v10H4z M9.5 1.5v3h3\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linejoin=\"round\"/></svg>";
const ICON_FILE_SM: &str = "<svg width=\"12\" height=\"12\" viewBox=\"0 0 16 16\"><path d=\"M4 1.5h5.5L12.5 4.5v10H4z M9.5 1.5v3h3\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linejoin=\"round\"/></svg>";
const ICON_FOLDER: &str = "<svg width=\"15\" height=\"15\" viewBox=\"0 0 16 16\"><path d=\"M1.5 3.5h4.5l1.5 1.5h7v8.5h-13z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linejoin=\"round\"/></svg>";
const ICON_GLOBE: &str = "<svg width=\"15\" height=\"15\" viewBox=\"0 0 16 16\"><circle cx=\"8\" cy=\"8\" r=\"6.3\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\"/><path d=\"M1.7 8h12.6M8 1.7c-3.6 3.6-3.6 9 0 12.6M8 1.7c3.6 3.6 3.6 9 0 12.6\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\"/></svg>";
const ICON_MEMORY: &str = "<svg width=\"15\" height=\"15\" viewBox=\"0 0 16 16\"><circle cx=\"8\" cy=\"8\" r=\"2\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\"/><circle cx=\"8\" cy=\"8\" r=\"5.8\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-dasharray=\"2 2\"/></svg>";
const ICON_TERM: &str = "<svg width=\"15\" height=\"15\" viewBox=\"0 0 16 16\"><rect x=\"1.5\" y=\"2.5\" width=\"13\" height=\"11\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\"/><path d=\"M4.5 6l2 2-2 2M8 10.5h3.5\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>";
const ICON_SWARM: &str = "<svg width=\"15\" height=\"15\" viewBox=\"0 0 16 16\"><circle cx=\"8\" cy=\"8\" r=\"2\" fill=\"currentColor\"/><circle cx=\"3\" cy=\"4\" r=\"1\" fill=\"currentColor\"/><circle cx=\"13\" cy=\"5\" r=\"1\" fill=\"currentColor\"/><circle cx=\"12\" cy=\"12.5\" r=\"1\" fill=\"currentColor\"/><circle cx=\"3.5\" cy=\"12\" r=\"1\" fill=\"currentColor\"/></svg>";
const ICON_CHEV_R: &str = "<svg class=\"pb-mchev\" width=\"10\" height=\"10\" viewBox=\"0 0 12 12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4.5 2.5L8 6l-3.5 3.5\"/></svg>";

const ICON_RESTORE: &str = "<svg width=\"14\" height=\"14\" viewBox=\"0 0 12 12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\"><rect x=\"2.2\" y=\"3.8\" width=\"6\" height=\"6\" rx=\"1.6\"/><path d=\"M4.2 2.4h3.9a1.7 1.7 0 0 1 1.7 1.7V8\"/></svg>";
const CHG_OPEN: &str = "<svg width=\"13\" height=\"13\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M6 3H3.6A1.6 1.6 0 0 0 2 4.6v7.8A1.6 1.6 0 0 0 3.6 14h7.8a1.6 1.6 0 0 0 1.6-1.6V10M9 2h5v5M14 2L7.5 8.5\"/></svg>";
const CHG_CHEV: &str = "<svg width=\"12\" height=\"12\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 6l4 4 4-4\"/></svg>";

const DLV_IMG: &str = "<svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linejoin=\"round\"><rect x=\"2\" y=\"2.6\" width=\"12\" height=\"10.8\" rx=\"2\"/><path d=\"M2 10.4l3.2-3.1 2.6 2.5 2.1-2.2L14 10\"/><circle cx=\"5.6\" cy=\"5.6\" r=\"1.05\" fill=\"currentColor\" stroke=\"none\"/></svg>";
const DLV_DOC: &str = "<svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linejoin=\"round\"><path d=\"M3.4 1.8h5.2l4 4v8.4H3.4z\"/><path d=\"M8.4 1.9v4h3.9\"/><path d=\"M5.6 9.2h4.8M5.6 11.4h4.8\"/></svg>";
const DLV_CODE: &str = "<svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M5.6 4.4L2.6 8l3 3.6M10.4 4.4l3 3.6-3 3.6\"/></svg>";
const DLV_PAGE: &str = "<svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linejoin=\"round\"><rect x=\"2.2\" y=\"2.6\" width=\"11.6\" height=\"10.8\" rx=\"2\"/><path d=\"M2.4 5.6h11.2\"/><path d=\"M5.4 8.4h5.2M5.4 10.6h3.4\"/></svg>";
const DLV_DECK: &str = "<svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linejoin=\"round\"><rect x=\"2\" y=\"2.8\" width=\"12\" height=\"8.4\" rx=\"1.6\"/><path d=\"M5.6 13.4h4.8\"/></svg>";
const DLV_FILE: &str = "<svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linejoin=\"round\"><path d=\"M3.4 1.8h5.2l4 4v8.4H3.4z\"/><path d=\"M8.4 1.9v4h3.9\"/></svg>";

const BM_BRANCH: &str = "<svg class=\"bm-br\" width=\"24\" height=\"38\" aria-hidden=\"true\"><path class=\"t\" d=\"M 10 0 V 12\"/><path class=\"c\" d=\"M 10 12 A 7 7 0 0 0 17 19 H 22\"/><path class=\"d\" d=\"M 10 12 V 38\"/></svg>";
const HM_BRANCH: &str = "<svg class=\"hm-br\" width=\"24\" height=\"28\" aria-hidden=\"true\"><path class=\"t\" d=\"M 10 0 V 7\"/><path class=\"c\" d=\"M 10 7 A 7 7 0 0 0 17 14 H 22\"/><path class=\"d\" d=\"M 10 7 V 28\"/></svg>";

fn str_field<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for b in s.as_bytes() {
        let keep = b.is_ascii_alphanumeric()
            || matches!(
                b,
                b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')'
            );
        if keep {
            out.push(*b as char);
        } else {
            let _ = write!(out, "%{b:02X}");
        }
    }
    out
}

fn file_url(p: &str) -> String {
    if p.is_empty() {
        String::new()
    } else {
        format!("zenith://local/?p={}", encode_uri_component(p))
    }
}

pub fn shell_bundle() -> Value {
    let pb_html = format!(
        "<div class=\"pb-field\" id=\"pbField\">\
           <canvas class=\"pb-sparks\" aria-hidden=\"true\"></canvas>\
           <div class=\"pb-chips\"></div>\
           <div class=\"pb-type\">\
             <div class=\"pb-hl\" aria-hidden=\"true\"></div>\
             <textarea class=\"pb-input\" rows=\"1\" aria-label=\"Prompt\"></textarea>\
           </div>\
           <div class=\"pb-bar\">\
             <button type=\"button\" class=\"pb-tool\" data-act=\"plus\" aria-label=\"Add files and sources\" aria-expanded=\"false\">{ICON_PLUS}</button>\
             <button type=\"button\" class=\"pb-pick\" data-act=\"model\" aria-label=\"Choose model\" aria-expanded=\"false\"><span class=\"v\"></span>{ICON_CHEV}</button>\
             <button type=\"button\" class=\"pb-pick\" data-act=\"effort\" aria-label=\"Choose effort\" aria-expanded=\"false\"><span class=\"v\"></span></button>\
             <span class=\"pb-spacer\"></span>\
             <button type=\"button\" class=\"pb-tool\" data-act=\"mic\" aria-label=\"Dictate\" aria-pressed=\"false\">{ICON_MIC}</button>\
             <button type=\"button\" class=\"pb-send\" data-act=\"send\" aria-label=\"Send\" disabled>\
               <svg class=\"pb-glyph\" viewBox=\"0 0 24 24\" aria-hidden=\"true\" fill=\"currentColor\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linejoin=\"round\"><path></path></svg>\
             </button>\
           </div>\
         </div>"
    );

    let icons = json!({
        "plus": ICON_PLUS, "chev": ICON_CHEV, "mic": ICON_MIC, "check": ICON_CHECK, "x": ICON_X,
        "file": ICON_FILE, "folder": ICON_FOLDER, "globe": ICON_GLOBE, "memory": ICON_MEMORY,
        "term": ICON_TERM, "swarm": ICON_SWARM, "restore": ICON_RESTORE,
        "bm_branch": BM_BRANCH, "hm_branch": HM_BRANCH
    });

    let sources = json!([
        { "key": "files", "name": "Files", "icon": ICON_FILE, "attach": true },
        { "key": "workspace", "name": "Workspace", "icon": ICON_FOLDER },
        { "key": "swarm", "name": "Swarm", "icon": ICON_SWARM },
        { "key": "memory", "name": "Memory", "icon": ICON_MEMORY },
        { "key": "web", "name": "Web", "icon": ICON_GLOBE },
        { "key": "terminal", "name": "Terminal", "icon": ICON_TERM },
    ]);

    let mut glb_w = [0.0_f64; 19];
    let mut wsum = 0.0_f64;
    for (i, slot) in glb_w.iter_mut().enumerate() {
        let f = f64::from(u16::try_from(i).unwrap_or(0)) / 6.0;
        let v = (-0.5 * f * f).exp();
        *slot = v;
        wsum += if i == 0 { v } else { 2.0 * v };
    }
    let glb_weights: Vec<f64> = glb_w.iter().map(|v| v / wsum).collect();
    let glb = json!({
        "vs": "attribute vec2 p; varying vec2 uv; void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }",
        "fs": "precision highp float;\nuniform sampler2D tex; uniform vec2 res; uniform vec2 dir;\nuniform float x0, x1, maxSigma, fadeMax, last;\nuniform float wgt[19];\nvarying vec2 uv;\nvoid main(){\n  float t = clamp((uv.x * res.x - x0) / (x1 - x0), 0.0, 1.0);\n  float r = t * t * (3.0 - 2.0 * t);\n  float sigma = r * maxSigma;\n  vec4 c;\n  if (sigma < 0.35) { c = texture2D(tex, uv); }\n  else {\n    vec4 acc = texture2D(tex, uv) * wgt[0];\n    vec2 d = dir * (sigma / 6.0) / res;\n    for (int i = 1; i <= 18; i++) {\n      vec2 o = d * float(i);\n      acc += (texture2D(tex, uv + o) + texture2D(tex, uv - o)) * wgt[i];\n    }\n    c = acc;\n  }\n  if (last > 0.5) c *= 1.0 - r * fadeMax;\n  gl_FragColor = c;\n}",
        "weights": glb_weights,
    });

    json!({ "pb_html": pb_html, "icons": icons, "sources": sources, "glb": glb })
}

pub fn pb_rows_html(p: &Value) -> Value {
    let kind = str_field(p, "kind");
    let rows = p
        .get("rows")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let mut out = String::new();
    for (i, row) in rows.iter().enumerate() {
        let disabled = if row
            .get("disabled")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            " disabled"
        } else {
            ""
        };
        let icon = if kind == "at" {
            format!(
                "<span class=\"pb-row-icon\">{}</span>",
                str_field(row, "icon")
            )
        } else {
            String::new()
        };
        let thumb = if kind == "design" {
            let img = str_field(row, "image");
            if img.is_empty() {
                String::new()
            } else {
                format!(
                    "<img class=\"pb-row-thumb\" src=\"{}\" alt=\"\">",
                    esc_html(img)
                )
            }
        } else {
            String::new()
        };
        let mono = kind == "slash"
            || (kind == "arg" && row.get("mono").and_then(Value::as_bool).unwrap_or(false));
        let desc = str_field(row, "desc");
        let desc_html = if (kind == "slash" || kind == "arg") && !desc.is_empty() {
            format!("<span class=\"pb-row-desc\">{}</span>", esc_html(desc))
        } else {
            String::new()
        };
        let _ = write!(
            out,
            "<button type=\"button\" role=\"option\" class=\"pb-row\" data-i=\"{i}\"{disabled}>\
               {icon}{thumb}\
               <span class=\"pb-row-name{}\">{}</span>\
               {desc_html}\
             </button>",
            if mono { " mono" } else { "" },
            esc_html(str_field(row, "name"))
        );
    }
    json!({ "html": out })
}

pub fn pb_models_html(p: &Value) -> Value {
    let catalog = p.get("catalog").unwrap_or(&Value::Null);
    let sel = str_field(p, "sel");
    let open_prov: HashSet<&str> = p
        .get("open_prov")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();

    let mut html = String::new();
    for (grp, title) in [("api", "API models"), ("subs", "Connected models")] {
        let _ = write!(html, "<div class=\"pb-mtitle\">{title}</div>");
        let provs = catalog
            .get(grp)
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice);
        for prov in provs {
            let pid = str_field(prov, "id");
            let pname = str_field(prov, "name");
            let pk = format!("{grp}:{pid}");
            let is_open = open_prov.contains(pk.as_str());
            let models = prov
                .get("models")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice);
            let _ = write!(
                html,
                "<div class=\"pb-msec\"{}>\
                   <button type=\"button\" class=\"pb-row pb-mprov\" aria-expanded=\"{is_open}\" data-prov=\"{}\">\
                     {ICON_CHEV_R}\
                     <span class=\"pb-row-name\">{}</span>\
                     <span class=\"pb-row-tag\">{}</span>\
                   </button>\
                   <div class=\"pb-mfold\"><div class=\"pb-mfold-in\">",
                if is_open { " data-open" } else { "" },
                esc_html(&pk),
                esc_html(pname),
                models.len()
            );
            for m in models {
                let mid = str_field(m, "id");
                let mname = str_field(m, "name");
                let mkey = format!("{pk}:{mid}");
                let _ = write!(
                    html,
                    "<button type=\"button\" class=\"pb-row pb-mrow\" role=\"option\" data-model=\"{}\">\
                       <span class=\"pb-row-name\">{}</span>\
                       <span class=\"pb-row-check\"{}>{ICON_CHECK}</span>\
                     </button>",
                    esc_html(&mkey),
                    esc_html(mname),
                    if mkey == sel { " data-on" } else { "" }
                );
            }
            html.push_str("</div></div></div>");
        }
    }
    json!({ "html": html })
}

pub fn pb_chips_html(p: &Value) -> Value {
    let atts = p
        .get("attachments")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let mut html = String::new();
    for (i, f) in atts.iter().enumerate() {
        let name = str_field(f, "name");
        let path = str_field(f, "path");
        let is_img = f.get("image").and_then(Value::as_bool).unwrap_or(false);
        let en = esc_html(name);
        let x = format!(
            "<button type=\"button\" class=\"pb-chip-x\" data-i=\"{i}\" aria-label=\"Remove {en}\">{ICON_X}</button>"
        );
        if is_img {
            let _ = write!(
                html,
                "<span class=\"pb-chip pb-chip-img\"><img src=\"{}\" alt=\"\"><span class=\"pb-chip-name\">{en}</span>{x}</span>",
                esc_html(&file_url(path))
            );
        } else {
            let _ = write!(
                html,
                "<span class=\"pb-chip\">{ICON_FILE_SM}<span class=\"pb-chip-name\">{en}</span>{x}</span>"
            );
        }
    }
    json!({ "html": html })
}

fn plain_text_html(s: &str, picked: &HashMap<String, Vec<String>>) -> String {
    let escaped = esc_html(s).replace('\n', "<br>");
    mark_cmds(&escaped, picked, "", &Value::Null)
}

fn with_secrets_hidden_html(text: &str, picked: &HashMap<String, Vec<String>>) -> String {
    let hits = find_secrets(text);
    if hits.is_empty() {
        return plain_text_html(text, picked);
    }
    // Convert UTF-16 hit offsets (find_secrets uses UTF-16 code-unit offsets) safely back via cumulative mapping.
    let utf16_to_byte = build_utf16_offset_map(text);
    let mut out = String::new();
    let mut at = 0usize;
    for h in hits {
        let start = utf16_to_byte.get(h.start).copied().unwrap_or(text.len());
        let end = utf16_to_byte.get(h.end).copied().unwrap_or(text.len());
        if start < at || end <= start || end > text.len() {
            continue;
        }
        out.push_str(&plain_text_html(&text[at..start], picked));
        let full = &text[start..end];
        let masked = hide_secret(full);
        let _ = write!(
            out,
            "<button type=\"button\" class=\"secret\" data-hidden data-full=\"{}\" title=\"{}: click to show\">{}</button>",
            esc_html(full),
            esc_html(h.kind),
            esc_html(&masked)
        );
        at = end;
    }
    out.push_str(&plain_text_html(&text[at..], picked));
    out
}

fn build_utf16_offset_map(s: &str) -> Vec<usize> {
    let mut map = Vec::with_capacity(s.len() + 1);
    for (byte_idx, ch) in s.char_indices() {
        let units = ch.len_utf16();
        for _ in 0..units {
            map.push(byte_idx);
        }
    }
    map.push(s.len());
    map
}

fn bubble_html(text: &str, picked: &HashMap<String, Vec<String>>) -> String {
    let lines: Vec<&str> = text.split('\n').collect();
    let mut i = 0usize;
    while i < lines.len() && (lines[i].starts_with('>') || lines[i].trim().is_empty()) {
        i += 1;
    }
    let quote: Vec<String> = lines[..i]
        .iter()
        .filter(|l| l.starts_with('>'))
        .map(|l| {
            l.strip_prefix("> ")
                .unwrap_or_else(|| l.strip_prefix('>').unwrap_or(l))
                .to_string()
        })
        .collect();
    let quote_joined = quote.join("\n").trim().to_string();
    if quote_joined.is_empty() {
        return with_secrets_hidden_html(text, picked);
    }
    let rest = lines[i..].join("\n");
    let mut html = format!(
        "<div class=\"quote\" title=\"Click to show all\">{}</div>",
        with_secrets_hidden_html(&quote_joined, picked)
    );
    if !rest.trim().is_empty() {
        html.push_str(&with_secrets_hidden_html(&rest, picked));
    }
    html
}

pub fn user_msg_html(p: &Value) -> Value {
    let text = str_field(p, "text");
    let picked = picked_map(p);
    let atts = p
        .get("attachments")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let mut html = if text.is_empty() {
        String::new()
    } else {
        bubble_html(text, &picked)
    };
    if !atts.is_empty() {
        html.push_str("<div class=\"files-att\">");
        for a in atts {
            if let Some(s) = a.as_str() {
                let _ = write!(html, "<span>{}</span>", esc_html(s));
                continue;
            }
            let apath = str_field(a, "path");
            let aname = str_field(a, "name");
            let is_img = a.get("image").and_then(Value::as_bool).unwrap_or(false);
            if is_img {
                let _ = write!(
                    html,
                    "<button type=\"button\" class=\"att-pic\" data-path=\"{}\" aria-label=\"{}\"><img src=\"{}\" alt=\"{}\"></button>",
                    esc_html(apath),
                    esc_html(aname),
                    esc_html(&file_url(apath)),
                    esc_html(aname)
                );
            } else {
                let _ = write!(
                    html,
                    "<span class=\"att-file\" data-path=\"{}\">{}</span>",
                    esc_html(apath),
                    esc_html(aname)
                );
            }
        }
        html.push_str("</div>");
    }
    json!({ "html": html })
}

pub fn fmt_fallback_msg(p: &Value) -> Value {
    let text = str_field(p, "text");
    let picked = picked_map(p);
    let esc = esc_html(text);
    // Inline `code` and **bold** replacement on single-line tokens + newlines -> <br>
    let with_code = replace_inline_delim(&esc, "`", "<code>", "</code>");
    let with_bold = replace_inline_delim(&with_code, "**", "<b>", "</b>");
    let br = with_bold.replace('\n', "<br>");
    let studio = str_field(p, "studio");
    let caps = p.get("caps").unwrap_or(&Value::Null);
    json!({ "html": mark_cmds(&br, &picked, studio, caps) })
}

fn replace_inline_delim(s: &str, delim: &str, open_tag: &str, close_tag: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0usize;
    while i < s.len() {
        if s[i..].starts_with(delim) {
            let start = i + delim.len();
            if let Some(rel_end) = s[start..].find(delim) {
                let content = &s[start..start + rel_end];
                if !content.is_empty() && !content.contains('\n') {
                    out.push_str(open_tag);
                    out.push_str(content);
                    out.push_str(close_tag);
                    i = start + rel_end + delim.len();
                    continue;
                }
            }
        }
        let ch = s[i..].chars().next().unwrap_or(' ');
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn dlv_icon_for(name: &str) -> &'static str {
    let ext = name
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "svg" | "avif" | "bmp" | "ico" => DLV_IMG,
        "html" | "htm" => DLV_PAGE,
        "pptx" | "ppt" | "key" | "odp" => DLV_DECK,
        "js" | "mjs" | "cjs" | "ts" | "tsx" | "jsx" | "css" | "json" | "md" | "py" | "sh"
        | "ps1" | "yml" | "yaml" | "toml" | "c" | "cpp" | "h" | "rs" | "go" | "java" => DLV_CODE,
        "pdf" | "docx" | "doc" | "txt" | "rtf" | "odt" | "xlsx" | "xls" | "csv" => DLV_DOC,
        _ => DLV_FILE,
    }
}

fn format_bytes(n: u64) -> String {
    if n < 1024 {
        return format!("{n} B");
    }
    #[allow(clippy::cast_precision_loss)]
    let f = n as f64;
    if n < 1024 * 1024 {
        let kb = f / 1024.0;
        if n < 10240 {
            format!("{kb:.1} KB")
        } else {
            format!("{kb:.0} KB")
        }
    } else {
        format!("{:.1} MB", f / (1024.0 * 1024.0))
    }
}

pub fn present_cards_html(p: &Value) -> Value {
    let files = p
        .get("files")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let mut html = String::new();
    for f in files {
        let fpath = str_field(f, "path");
        let fname = {
            let n = str_field(f, "name");
            if n.is_empty() { "file" } else { n }
        };
        let desc = str_field(f, "description");
        let sz = f.get("size").and_then(Value::as_u64).unwrap_or(0);
        let mut bits = Vec::new();
        if !desc.is_empty() {
            bits.push(desc.to_string());
        }
        if sz > 0 {
            bits.push(format_bytes(sz));
        }
        let tip = format!("{fpath}\nClick to open · Shift-click to show in folder");
        let safe_path = esc_html(fpath);
        let safe_name = esc_html(fname);
        let _ = write!(
            html,
            "<div class=\"dlv-card\" data-path=\"{safe_path}\">\
               <button type=\"button\" class=\"dlv-main\" title=\"{}\">\
                 <span class=\"dlv-ico\">{}</span>\
                 <span class=\"dlv-txt\"><span class=\"dlv-name\">{safe_name}</span><span class=\"dlv-desc\">{}</span></span>\
                 <span class=\"dlv-act\">Open</span>\
               </button>\
               <button type=\"button\" class=\"dlv-dl\" title=\"Download {safe_name}\" aria-label=\"Download {safe_name}\">\
                 <svg width=\"13\" height=\"13\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.45\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M8 2.5v7.5M5 7.5 8 10.5l3-3M3 13h10\"/></svg>\
               </button>\
             </div>",
            esc_html(&tip),
            dlv_icon_for(fname),
            esc_html(&bits.join(" · "))
        );
    }
    json!({ "html": html })
}

fn chg_counts_html(add: Option<u64>, del: Option<u64>) -> String {
    let mut out = String::from("<span class=\"chg-n\">");
    if let Some(a) = add.filter(|&v| v > 0) {
        let _ = write!(out, "<i class=\"a\">+{a}</i>");
    }
    if let Some(d) = del.filter(|&v| v > 0) {
        let _ = write!(out, "<i class=\"d\">−{d}</i>");
    }
    out.push_str("</span>");
    out
}

pub fn changes_card_html(p: &Value) -> Value {
    let files = p
        .get("files")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let more = p.get("more").and_then(Value::as_u64).unwrap_or(0);
    let mut add_tot = 0u64;
    let mut del_tot = 0u64;
    for f in files {
        add_tot += f.get("add").and_then(Value::as_u64).unwrap_or(0);
        del_tot += f.get("del").and_then(Value::as_u64).unwrap_or(0);
    }
    let total = files.len() as u64 + more;
    let folded = files.len() > 6;
    let title = format!(
        "{total} {}",
        if total == 1 {
            "file changed"
        } else {
            "files changed"
        }
    );
    let mut html = format!(
        "<button type=\"button\" class=\"chg-head\" aria-expanded=\"{}\">\
           <span class=\"chg-title\">{title}</span>{}\
           <span class=\"chg-chev\">{CHG_CHEV}</span>\
         </button>\
         <div class=\"chg-list\">",
        !folded,
        chg_counts_html(Some(add_tot), Some(del_tot))
    );

    for (idx, f) in files.iter().enumerate() {
        let st = str_field(f, "status");
        let letter = match st {
            "added" => "A",
            "deleted" => "D",
            _ => "M",
        };
        let fpath = str_field(f, "path");
        let (dir_p, base_p) = match fpath.rfind('/') {
            Some(pos) => (&fpath[..=pos], &fpath[pos + 1..]),
            None => ("", fpath),
        };
        let abs = str_field(f, "abs");
        let has_diff = !str_field(f, "diff").is_empty();
        let dis = if st == "deleted" || abs.is_empty() {
            " disabled"
        } else {
            ""
        };
        let counts = chg_counts_html(
            f.get("add").and_then(Value::as_u64),
            f.get("del").and_then(Value::as_u64),
        );
        let _ = write!(
            html,
            "<div class=\"chg-row\" data-idx=\"{idx}\" data-s=\"{}\"{}>\
               <button type=\"button\" class=\"chg-line\" title=\"{}\"{}>\
                 <span class=\"chg-s\">{letter}</span>\
                 <span class=\"chg-p\"><span class=\"chg-dir\">{}</span><span class=\"chg-name\">{}</span></span>\
                 {counts}\
               </button>\
               <button type=\"button\" class=\"chg-open\" aria-label=\"Open {}\"{dis}>{CHG_OPEN}</button>\
             </div>",
            esc_html(st),
            if has_diff { " data-diff=\"\"" } else { "" },
            esc_html(fpath),
            if has_diff {
                " aria-expanded=\"false\""
            } else {
                ""
            },
            esc_html(dir_p),
            esc_html(base_p),
            esc_html(fpath)
        );
    }
    if more > 0 {
        let _ = write!(html, "<div class=\"chg-more\">+{more} more</div>");
    }
    html.push_str("</div>");
    json!({ "html": html, "folded": folded })
}

pub fn changes_diff_html(diff: &str) -> Value {
    let mut html = String::from("<pre class=\"md-pre md-diff chg-diff-pre\"><code>");
    for line in diff.split('\n') {
        let cls = match line.as_bytes().first().copied() {
            Some(b'+') => "dl add",
            Some(b'-') => "dl del",
            Some(b'@') => "dl hunk",
            _ => "dl",
        };
        let text = if line.is_empty() { " " } else { line };
        let _ = write!(html, "<i class=\"{cls}\">{}</i>", esc_html(text));
    }
    html.push_str("</code></pre>");
    json!({ "html": html })
}

fn kilo(n: f64) -> String {
    if n >= 1_000_000.0 {
        format!("{:.1}M", n / 1_000_000.0)
    } else if n >= 10_000.0 {
        format!("{}k", (n / 1000.0).round())
    } else if n >= 1000.0 {
        format!("{:.1}k", n / 1000.0)
    } else {
        #[allow(clippy::cast_possible_truncation)]
        let i = n.round() as i64;
        format!("{i}")
    }
}

#[allow(clippy::too_many_lines)]
pub fn stats_html(p: &Value) -> Value {
    let u = p.get("u").unwrap_or(&Value::Null);
    let steps_mode = p.get("steps").and_then(Value::as_bool).unwrap_or(false);
    let reqs = u.get("requests").and_then(Value::as_u64).unwrap_or(0);
    if reqs == 0 {
        return json!({ "empty": true });
    }
    let mut html = String::new();
    let cell = |out: &mut String, cls: &str, text: &str| {
        let _ = write!(out, "<span class=\"{cls}\">{}</span>", esc_html(text));
    };
    if steps_mode {
        for h in ["", "Read", "Cached", "Written", "Time"] {
            cell(&mut html, "h", h);
        }
        for s in u
            .get("steps")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice)
        {
            let exact = s.get("exact").and_then(Value::as_bool).unwrap_or(false);
            let mark = if exact { "" } else { "≈" };
            let in_t = s.get("in").and_then(Value::as_f64).unwrap_or(0.0);
            let out_t = s.get("out").and_then(Value::as_f64).unwrap_or(0.0);
            let cached = s.get("cached").and_then(Value::as_f64);
            let ms = s.get("ms").and_then(Value::as_f64);
            let cached_s = match cached {
                Some(c) if in_t > 0.0 => format!("{}%", (100.0 * c / in_t).round()),
                _ => "–".to_string(),
            };
            let ms_s = match ms {
                None => "–".to_string(),
                Some(v) if v < 10_000.0 => format!("{:.1} s", v / 1000.0),
                Some(v) => format!("{} s", (v / 1000.0).round()),
            };
            cell(&mut html, "n", str_field(s, "who"));
            cell(&mut html, "v", &format!("{mark}{}", kilo(in_t)));
            cell(&mut html, "v", &cached_s);
            cell(&mut html, "v", &format!("{mark}{}", kilo(out_t)));
            cell(&mut html, "v", &ms_s);
        }
    } else {
        for h in ["", "Requests", "Read", "Cached", "Written"] {
            cell(&mut html, "h", h);
        }
        let mut add_line = |name: &str, t: &Value, total: bool| {
            let r = t.get("requests").and_then(Value::as_u64).unwrap_or(0);
            let exact = t.get("exact").and_then(Value::as_u64).unwrap_or(0);
            let mark = if (r > 0 && exact == r) || r == 0 {
                ""
            } else {
                "≈"
            };
            let suf = if total { " t" } else { "" };
            let in_t = t.get("in").and_then(Value::as_f64).unwrap_or(0.0);
            let out_t = t.get("out").and_then(Value::as_f64).unwrap_or(0.0);
            let cpct = t
                .get("cachedPct")
                .and_then(Value::as_u64)
                .map_or_else(|| "–".to_string(), |v| format!("{v}%"));
            cell(&mut html, &format!("n{suf}"), name);
            cell(&mut html, &format!("v{suf}"), &r.to_string());
            cell(
                &mut html,
                &format!("v{suf}"),
                &format!("{mark}{}", kilo(in_t)),
            );
            cell(&mut html, &format!("v{suf}"), &cpct);
            cell(
                &mut html,
                &format!("v{suf}"),
                &format!("{mark}{}", kilo(out_t)),
            );
        };
        if let Some(lead) = u.get("lead") {
            if lead.get("requests").and_then(Value::as_u64).unwrap_or(0) > 0 {
                add_line("Lead", lead, false);
            }
        }
        for a in u
            .get("agents")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice)
        {
            if a.get("requests").and_then(Value::as_u64).unwrap_or(0) > 0 {
                let nm = {
                    let n = str_field(a, "name");
                    if n.is_empty() { str_field(a, "id") } else { n }
                };
                add_line(nm, a, false);
            }
        }
        add_line("All", u, true);
    }

    let queue_html = u
        .get("queue")
        .and_then(|q| {
            let slow = q.get("slow").and_then(Value::as_u64).unwrap_or(0);
            if slow == 0 {
                return None;
            }
            let tot = q.get("requests").and_then(Value::as_u64).unwrap_or(0);
            let max = q.get("max").and_then(Value::as_f64).unwrap_or(0.0);
            Some(format!(
                "<b>Queue</b> · {slow} of {tot} requests waited over a second for a free slot at their provider (longest {:.1} s)",
                max / 1000.0
            ))
        })
        .unwrap_or_default();

    json!({ "empty": false, "cls": if steps_mode { "stats steps" } else { "stats" }, "html": html, "queue_html": queue_html })
}

#[allow(clippy::too_many_lines)]
pub fn git_menu_html(p: &Value) -> Value {
    let st = p.get("state").unwrap_or(&Value::Null);
    let busy = p.get("busy").and_then(Value::as_bool).unwrap_or(false);
    let msg_draft = str_field(p, "msgDraft");
    let diff_file = str_field(p, "diffFile");
    let diff_text = str_field(p, "diffText");
    let status_note = str_field(p, "statusNote");
    let status_err = p.get("statusErr").and_then(Value::as_bool).unwrap_or(false);

    if !st
        .get("installed")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        let msg = {
            let e = str_field(st, "error");
            if e.is_empty() {
                "Open a workspace folder with Git to track and commit changes."
            } else {
                e
            }
        };
        return json!({
            "html": format!("<div class=\"git-status-msg\">{}</div>", esc_html(msg)),
            "autoSuggestion": "Update files"
        });
    }

    if !st.get("isRepo").and_then(Value::as_bool).unwrap_or(false) {
        let mut html = format!(
            "<div class=\"git-head\"><span class=\"git-branch\">No Git repo</span></div>\
             <button type=\"button\" class=\"git-act\" data-act=\"init\"{}>{}</button>",
            if busy { " disabled" } else { "" },
            if busy {
                "Initializing…"
            } else {
                "Initialize Git repository"
            }
        );
        if !status_note.is_empty() {
            let _ = write!(
                html,
                "<div class=\"git-status-msg\"{}>{}</div>",
                if status_err { " data-err" } else { "" },
                esc_html(status_note)
            );
        }
        return json!({ "html": html, "autoSuggestion": "Update files" });
    }

    let branch = {
        let b = str_field(st, "branch");
        if b.is_empty() { "HEAD" } else { b }
    };
    let total = st.get("total").and_then(Value::as_u64).unwrap_or(0);
    let count_lbl = if total > 0 {
        format!("{total} change{}", if total == 1 { "" } else { "s" })
    } else {
        "Clean".to_string()
    };
    let files = st
        .get("files")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let auto = {
        if files.is_empty() {
            "Update files".to_string()
        } else {
            let names: Vec<&str> = files
                .iter()
                .take(3)
                .filter_map(|f| {
                    str_field(f, "path")
                        .rsplit('/')
                        .next()
                        .filter(|s| !s.is_empty())
                })
                .collect();
            let all_new = files
                .iter()
                .all(|f| matches!(str_field(f, "code"), "?" | "A"));
            let all_del = files.iter().all(|f| str_field(f, "code") == "D");
            let prefix = if all_new {
                "Add "
            } else if all_del {
                "Remove "
            } else {
                "Update "
            };
            format!(
                "{prefix}{}{}",
                names.join(", "),
                if files.len() > 3 {
                    format!(" (+{} more)", files.len() - 3)
                } else {
                    String::new()
                }
            )
        }
    };

    let mut html = format!(
        "<div class=\"git-head\"><span class=\"git-branch\">{}</span><span class=\"git-count\">{count_lbl}</span></div>",
        esc_html(branch)
    );
    if total > 0 {
        html.push_str("<div class=\"git-list\">");
        for f in files {
            let fp = str_field(f, "path");
            let lbl = str_field(f, "label");
            let code = str_field(f, "code");
            let is_open = diff_file == fp;
            let _ = write!(
                html,
                "<button type=\"button\" class=\"git-file\" aria-expanded=\"{is_open}\" title=\"{}\" data-path=\"{}\">\
                   <span class=\"git-code\" data-c=\"{}\">{}</span>\
                   <span class=\"git-path\">{}</span>\
                 </button>",
                esc_html(&format!("{lbl}: {fp}")),
                esc_html(fp),
                esc_html(code),
                esc_html(code),
                esc_html(fp)
            );
            if is_open {
                let _ = write!(
                    html,
                    "<pre class=\"git-diff\">{}</pre>",
                    esc_html(diff_text)
                );
            }
        }
        let dis = if busy { " disabled" } else { "" };
        let _ = write!(
            html,
            "</div>\
             <div class=\"git-form\">\
               <input type=\"text\" class=\"git-input\" placeholder=\"Commit message (auto if blank)\" value=\"{}\"{dis}>\
               <div class=\"git-acts\">\
                 <button type=\"button\" class=\"git-sub\" data-act=\"auto\" title=\"Fill summary from changed files\"{dis}>Auto</button>\
                 <button type=\"button\" class=\"git-act\" data-act=\"commit\"{dis}>{}</button>\
               </div>\
             </div>",
            esc_html(msg_draft),
            if busy {
                "Committing…".to_string()
            } else {
                format!("Commit {total}")
            }
        );
    }
    if !status_note.is_empty() {
        let _ = write!(
            html,
            "<div class=\"git-status-msg\"{}>{}</div>",
            if status_err { " data-err" } else { "" },
            esc_html(status_note)
        );
    }
    let commits = st
        .get("commits")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    if !commits.is_empty() {
        html.push_str("<div class=\"git-commits\">");
        for cm in commits.iter().take(3) {
            let _ = write!(
                html,
                "<div class=\"git-commit-row\"><code>{}</code><span>{}</span></div>",
                esc_html(str_field(cm, "hash")),
                esc_html(str_field(cm, "subject"))
            );
        }
        html.push_str("</div>");
    }
    json!({ "html": html, "autoSuggestion": auto })
}

pub fn history_tree_html(p: &Value) -> Value {
    let items = p
        .get("items")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let matches_opt: Option<HashSet<&str>> = p
        .get("matches")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect());
    let opened = p.get("opened").and_then(Value::as_object);
    let chat_id = str_field(p, "chatId");
    let animate = p.get("animate").and_then(Value::as_bool).unwrap_or(false);
    let today_ms = p.get("todayMs").and_then(Value::as_f64).unwrap_or(0.0);
    let tz_offset_min = p.get("tzOffsetMin").and_then(Value::as_i64).unwrap_or(0);

    let shown: Vec<&Value> = items
        .iter()
        .filter(|c| match &matches_opt {
            Some(m) => m.contains(str_field(c, "id")),
            None => true,
        })
        .collect();

    let mut buckets: HashMap<&str, Vec<(&Value, f64)>> = HashMap::new();
    for c in &shown {
        let ts = c
            .get("updatedAt")
            .and_then(Value::as_f64)
            .or_else(|| c.get("createdAt").and_then(Value::as_f64))
            .unwrap_or(0.0);
        let key = bucket_of(ts, today_ms, tz_offset_min);
        buckets.entry(key).or_default().push((c, ts));
    }

    let groups = [
        ("today", "Today", true),
        ("yesterday", "Yesterday", true),
        ("week", "Last week", true),
        ("month", "Last month", false),
        ("year", "Last year", false),
        ("older", "Older", false),
    ];

    let mut html = String::new();
    let mut delay = 0u64;
    for (gkey, gname, def_open) in groups {
        let Some(list) = buckets.get(gkey) else {
            continue;
        };
        let is_open = if matches_opt.is_some() {
            true
        } else {
            opened
                .and_then(|o| o.get(gkey))
                .and_then(Value::as_bool)
                .unwrap_or(def_open)
        };
        let _ = write!(
            html,
            "<div class=\"hm-section\" data-g=\"{gkey}\"{}{}>\
               <button type=\"button\" class=\"hm-head\" aria-expanded=\"{is_open}\"><span class=\"hl\">{gname}</span><span class=\"tag\">{}</span></button>\
               <div class=\"hm-body\"><div class=\"hm-fold\"><div class=\"hm-tree\">",
            if is_open { " data-open" } else { "" },
            if animate {
                format!(" data-enter style=\"animation-delay:{delay}ms\"")
            } else {
                String::new()
            },
            list.len()
        );
        delay += 60;
        for (i, (c, ts)) in list.iter().enumerate() {
            let cid = str_field(c, "id");
            let ctitle = str_field(c, "title");
            let is_last = i + 1 == list.len();
            let row_anim = if animate && is_open {
                let s = format!(" data-enter style=\"animation-delay:{delay}ms\"");
                delay += 34;
                s
            } else {
                String::new()
            };
            let stamp = format_hm_stamp(*ts, gkey, tz_offset_min);
            let _ = write!(
                html,
                "<div class=\"hm-row{}\"{row_anim}>\
                   <div class=\"hm-row-in\">\
                     <button type=\"button\" class=\"hm-item\" data-id=\"{}\"{}>\
                       {HM_BRANCH}\
                       <span class=\"lbl\">{}</span>\
                       <span class=\"when\">{stamp}</span>\
                     </button>\
                   </div>\
                 </div>",
                if is_last { " last" } else { "" },
                esc_html(cid),
                if cid == chat_id { " data-active" } else { "" },
                esc_html(ctitle)
            );
        }
        html.push_str("</div></div></div></div>");
    }

    json!({ "html": html, "empty": shown.is_empty() })
}

fn compact_age(ts_ms: f64, now_ms: f64) -> String {
    if ts_ms <= 0.0 || now_ms <= 0.0 {
        return String::new();
    }
    let diff_s = ((now_ms - ts_ms) / 1000.0).max(0.0);
    if diff_s < 60.0 {
        return "now".to_string();
    }
    let mins = (diff_s / 60.0).floor();
    if mins < 60.0 {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        return format!("{}m", mins as u64);
    }
    let hours = (mins / 60.0).floor();
    if hours < 24.0 {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        return format!("{}h", hours as u64);
    }
    let days = (hours / 24.0).floor();
    if days < 365.0 {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        return format!("{}d", days as u64);
    }
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let years = (days / 365.0).floor() as u64;
    format!("{years}y")
}

const FOLDER_SVG: &str = r#"<svg class="ch-proj-ico" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="M1.8 3.6h4.4l1.4 1.4h6.6v7.6H1.8z"/></svg>"#;
const PLUS_MINI_SVG: &str = r#"<svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>"#;
const X_MINI_SVG: &str = r#"<svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>"#;

#[allow(clippy::too_many_lines)]
pub fn chats_sidebar_html(p: &Value) -> Value {
    let projects = p
        .get("projects")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let items = p
        .get("items")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let matches_opt: Option<HashSet<&str>> = p
        .get("matches")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect());
    let closed: HashSet<&str> = p
        .get("closed")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let chat_id = str_field(p, "chatId");
    let active_project = str_field(p, "activeProject");
    let now_ms = p.get("nowMs").and_then(Value::as_f64).unwrap_or(0.0);
    let filtering = matches_opt.is_some();

    let known_projects: HashSet<&str> = projects.iter().map(|pr| str_field(pr, "id")).collect();
    let mut by_proj: HashMap<&str, Vec<&Value>> = HashMap::new();
    let mut unassigned: Vec<&Value> = Vec::new();

    for c in items {
        let cid = str_field(c, "id");
        if let Some(ref m) = matches_opt
            && !m.contains(cid)
        {
            continue;
        }
        let pid = str_field(c, "projectId");
        if !pid.is_empty() && known_projects.contains(pid) {
            by_proj.entry(pid).or_default().push(c);
        } else {
            unassigned.push(c);
        }
    }

    let mut html = String::new();
    let mut rendered_any = false;

    let render_rows = |out: &mut String, list: &[&Value], pid_attr: &str| {
        for c in list {
            let cid = str_field(c, "id");
            let raw_title = str_field(c, "title").trim();
            let title = if raw_title.is_empty() { "Untitled" } else { raw_title };
            let ts = c
                .get("updatedAt")
                .and_then(Value::as_f64)
                .or_else(|| c.get("createdAt").and_then(Value::as_f64))
                .unwrap_or(0.0);
            let age = compact_age(ts, now_ms);
            let active_attr = if cid == chat_id { " data-active" } else { "" };
            let _ = write!(
                out,
                "<div class=\"ch-row\"{active_attr} data-id=\"{}\" data-project=\"{}\">\
                   <button type=\"button\" class=\"ch-item\" data-id=\"{}\" data-project=\"{}\">\
                     <span class=\"ch-t\">{}</span>\
                     <span class=\"ch-age\">{}</span>\
                   </button>\
                   <button type=\"button\" class=\"ch-del\" data-id=\"{}\" title=\"Delete conversation\" aria-label=\"Delete conversation\">{X_MINI_SVG}</button>\
                 </div>",
                esc_html(cid),
                esc_html(pid_attr),
                esc_html(cid),
                esc_html(pid_attr),
                esc_html(title),
                esc_html(&age),
                esc_html(cid),
            );
        }
    };

    for pr in projects {
        let pid = str_field(pr, "id");
        let pname = str_field(pr, "name");
        let list = by_proj.get(pid).map_or(&[][..], Vec::as_slice);
        if filtering && list.is_empty() {
            continue;
        }
        rendered_any = true;
        let is_open = filtering || !closed.contains(pid);
        let is_active_proj = !active_project.is_empty() && pid == active_project;
        let _ = write!(
            html,
            "<section class=\"ch-proj\" data-project=\"{}\"{}{}>\
               <div class=\"ch-proj-top\">\
                 <button type=\"button\" class=\"ch-proj-head\" aria-expanded=\"{is_open}\">{FOLDER_SVG}<span class=\"ch-proj-name\">{}</span></button>\
                 <div class=\"ch-proj-acts\">\
                   <button type=\"button\" class=\"ch-proj-new\" data-project=\"{}\" title=\"New conversation in {}\" aria-label=\"New conversation in {}\">{PLUS_MINI_SVG}</button>\
                   <button type=\"button\" class=\"ch-proj-del\" data-project=\"{}\" title=\"Delete project (click twice)\" aria-label=\"Delete project {}\">{X_MINI_SVG}</button>\
                 </div>\
               </div>\
               <div class=\"ch-proj-body\"><div class=\"ch-proj-fold\"><div class=\"ch-proj-items\">",
            esc_html(pid),
            if is_open { " data-open" } else { "" },
            if is_active_proj { " data-current" } else { "" },
            esc_html(pname),
            esc_html(pid),
            esc_html(pname),
            esc_html(pname),
            esc_html(pid),
            esc_html(pname),
        );
        if list.is_empty() {
            html.push_str("<div class=\"ch-empty-proj\">No conversations yet</div>");
        } else {
            render_rows(&mut html, list, pid);
        }
        html.push_str("</div></div></div></section>");
    }

    if !unassigned.is_empty() {
        rendered_any = true;
        let other_key = "__other__";
        let is_open = filtering || !closed.contains(other_key);
        let _ = write!(
            html,
            "<section class=\"ch-proj\" data-project=\"{other_key}\"{}>\
               <div class=\"ch-proj-top\">\
                 <button type=\"button\" class=\"ch-proj-head\" aria-expanded=\"{is_open}\">{FOLDER_SVG}<span class=\"ch-proj-name\">Other</span></button>\
               </div>\
               <div class=\"ch-proj-body\"><div class=\"ch-proj-fold\"><div class=\"ch-proj-items\">",
            if is_open { " data-open" } else { "" },
        );
        render_rows(&mut html, &unassigned, "");
        html.push_str("</div></div></div></section>");
    }

    if !rendered_any {
        if filtering {
            html.push_str("<div class=\"ch-none\">No matching conversations</div>");
        } else {
            html.push_str("<div class=\"ch-none\">No projects yet</div>");
        }
    }

    json!({ "html": html, "empty": !rendered_any })
}

fn unix_ms_to_ymd_hm(ms: f64, tz_offset_min: i64) -> (i64, usize, usize, i64, i64) {
    #[allow(clippy::cast_possible_truncation)]
    let total_sec = (ms / 1000.0).floor() as i64 - tz_offset_min * 60;
    let secs_in_day = total_sec.rem_euclid(86400);
    let hour = secs_in_day / 3600;
    let minute = (secs_in_day % 3600) / 60;
    let z = total_sec.div_euclid(86400) + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    let year = y + i64::from(m <= 2);
    #[allow(clippy::cast_sign_loss, clippy::cast_possible_truncation)]
    (
        year,
        (m as usize).saturating_sub(1),
        d as usize,
        hour,
        minute,
    )
}

fn bucket_of(ts: f64, today_start_ms: f64, tz_offset_min: i64) -> &'static str {
    let (y, m, d, _, _) = unix_ms_to_ymd_hm(ts, tz_offset_min);
    let day_num = civil_days(y, m + 1, d);
    let (ty, tm, td, _, _) = unix_ms_to_ymd_hm(today_start_ms, tz_offset_min);
    let today_num = civil_days(ty, tm + 1, td);
    let days = today_num - day_num;
    if days <= 0 {
        "today"
    } else if days == 1 {
        "yesterday"
    } else if days <= 7 {
        "week"
    } else if days <= 31 {
        "month"
    } else if days <= 365 {
        "year"
    } else {
        "older"
    }
}

fn civil_days(y: i64, m: usize, d: usize) -> i64 {
    #[allow(clippy::cast_possible_wrap)]
    let m_i = m as i64;
    #[allow(clippy::cast_possible_wrap)]
    let d_i = d as i64;
    let y_adj = y - i64::from(m_i <= 2);
    let era = if y_adj >= 0 { y_adj } else { y_adj - 399 } / 400;
    let yoe = y_adj - era * 400;
    let doy = (153 * (m_i + if m_i > 2 { -3 } else { 9 }) + 2) / 5 + d_i - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn format_hm_stamp(ts: f64, key: &str, tz_offset_min: i64) -> String {
    const MON: [&str; 12] = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    let (y, m_idx, day, hr, min) = unix_ms_to_ymd_hm(ts, tz_offset_min);
    let mon = MON.get(m_idx).copied().unwrap_or("Jan");
    if key == "today" || key == "yesterday" {
        format!("{hr:02}:{min:02}")
    } else if key == "older" {
        format!("{mon} {y}")
    } else {
        format!("{day} {mon}")
    }
}

pub fn studios_veils() -> Value {
    let build = |side: &str| -> String {
        let dir = if side == "left" {
            "to left"
        } else {
            "to right"
        };
        let blurs = [1.0_f64, 2.8, 4.8];
        let step = 20.0_f64;
        let mut out = String::new();
        for (i, px) in blurs.iter().enumerate() {
            #[allow(clippy::cast_precision_loss)]
            let a = (i as f64) * step;
            let mask = if i < blurs.len() - 2 {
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
            let blur = format!("blur(calc(var(--k, 0) * {px}px))");
            let _ = write!(
                out,
                "<i style=\"-webkit-backdrop-filter:{blur};backdrop-filter:{blur};-webkit-mask-image:{mask};mask-image:{mask}\"></i>"
            );
        }
        out
    };
    json!({ "left": build("left"), "right": build("right") })
}

#[must_use]
pub fn bar_path_parts(st: &Value) -> Value {
    let p = str_field(st, "path");
    if p.is_empty() {
        return json!({ "on": false });
    }
    let sep = str_field(st, "sep");
    let sep = if sep.is_empty() { "\\" } else { sep };
    let home = str_field(st, "home");
    let mut shown = if !home.is_empty()
        && p.len() >= home.len()
        && p.get(..home.len())
            .is_some_and(|head| head.eq_ignore_ascii_case(home))
    {
        format!("~{}", &p[home.len()..])
    } else {
        p.to_string()
    };
    if shown.len() > 1 && shown.ends_with(sep) {
        let b = shown.as_bytes();
        let is_drive_root =
            b.len() == 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && b[2] == sep.as_bytes()[0];
        if !is_drive_root {
            shown.truncate(shown.len() - sep.len());
        }
    }
    let (dir, name) = match shown.rfind(sep) {
        Some(i) if i + sep.len() < shown.len() => (&shown[..=i], &shown[i + sep.len()..]),
        _ => ("", shown.as_str()),
    };
    json!({ "on": true, "dir": dir, "name": name })
}

#[must_use]
pub fn update_btn_spec(st: &Value) -> Value {
    let busy = st.get("busy").and_then(Value::as_bool).unwrap_or(false);
    let avail = st.get("available").and_then(Value::as_bool).unwrap_or(false);
    let phase = str_field(st, "phase");
    let prog = st.get("progress").and_then(Value::as_f64);
    let upd = prog.map_or_else(
        || "0".to_string(),
        |v| format!("{}", v.clamp(0.0, 1.0)),
    );
    #[allow(clippy::cast_possible_truncation)]
    let pct = prog.map_or_else(String::new, |v| format!(" {}%", (v * 100.0).round() as i64));
    let label = if busy {
        match phase {
            "checking" => "Checking for updates".to_string(),
            "downloading" => format!("Downloading the update{pct}"),
            "confirming" => "Update".to_string(),
            _ => "Installing the update".to_string(),
        }
    } else if avail {
        let latest = str_field(st, "latestShown");
        let latest = if latest.is_empty() {
            str_field(st, "latest")
        } else {
            latest
        };
        format!("Update to {latest}")
    } else if !str_field(st, "error").is_empty() {
        "Could not check for updates".to_string()
    } else {
        let cur = str_field(st, "current");
        if cur.is_empty() {
            "Zenith is up to date".to_string()
        } else {
            let shown = str_field(st, "currentShown");
            let shown = if shown.is_empty() { cur } else { shown };
            format!("Zenith is up to date ({shown})")
        }
    };
    json!({
        "ready": avail && !busy,
        "busy": busy,
        "ring": busy && phase == "downloading" && prog.is_some(),
        "upd": upd,
        "label": label,
    })
}

#[must_use]
pub fn approval_html(a: &Value) -> String {
    let name = str_field(a, "name");
    let cmd = str_field(a, "command");
    let who = if name.is_empty() {
        String::new()
    } else {
        format!("<span class=\"ap-who\">{}</span>", esc_html(name))
    };
    format!(
        "<div>{who}<pre class=\"ap-cmd\">{}</pre><div class=\"ap-row\"><button type=\"button\" class=\"ap-btn\" data-ok>Allow</button><button type=\"button\" class=\"ap-btn\">Deny</button></div></div>",
        esc_html(cmd)
    )
}

#[must_use]
pub fn settled_question_html(title: &str, items: &[Value]) -> String {
    let mut inner = String::new();
    let heading = if title.is_empty() { "Answered" } else { title };
    let _ = write!(
        inner,
        "<div class=\"qc-done-head\">\
           <span class=\"qc-done-ico\" aria-hidden=\"true\"><svg width=\"12\" height=\"12\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M3.5 8.5 6.5 11.5 12.5 5\"/></svg></span>\
           <span class=\"qc-title\">{}</span>\
         </div>",
        esc_html(heading)
    );
    for it in items {
        let q = str_field(it, "question");
        let a = str_field(it, "answer");
        let _ = write!(
            inner,
            "<div class=\"qc-ans\"><span class=\"qc-ans-q\">{}</span><span class=\"qc-ans-v\">{}</span></div>",
            esc_html(q),
            esc_html(a)
        );
    }
    format!("<div>{inner}</div>")
}

#[must_use]
pub fn questions_html(q: &Value) -> Value {
    let list = q
        .get("questions")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let title = str_field(q, "title");
    let heading = if !title.is_empty() {
        title
    } else if list.len() > 1 {
        "A few quick questions"
    } else {
        "Quick question"
    };
    let mut box_html = String::new();
    let prog_html = if list.len() > 1 {
        format!("<span class=\"qc-prog\" data-total=\"{}\">0 / {}</span>", list.len(), list.len())
    } else {
        String::new()
    };
    let _ = write!(
        box_html,
        "<div class=\"qc-head\">\
           <span class=\"qc-badge\" aria-hidden=\"true\"><svg width=\"13\" height=\"13\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"8\" cy=\"8\" r=\"6.2\"/><path d=\"M6.4 6.2a1.6 1.6 0 1 1 2.2 1.5c-.4.2-.6.5-.6 1v.3\"/><circle cx=\"8\" cy=\"11.4\" r=\".5\" fill=\"currentColor\" stroke=\"none\"/></svg></span>\
           <span class=\"qc-title\">{}</span>\
           {prog_html}\
         </div>",
        esc_html(heading)
    );
    let multi_q = list.len() > 1;
    for (qi, item) in list.iter().enumerate() {
        let question = str_field(item, "question");
        let multi = item.get("multi").and_then(Value::as_bool).unwrap_or(false);
        let allow_custom = item
            .get("allowCustom")
            .and_then(Value::as_bool)
            .unwrap_or(true);
        let hint = if multi {
            "<span class=\"qc-q-hint\">Select multiple</span>"
        } else {
            "<span class=\"qc-q-hint\">Choose one</span>"
        };
        let num_html = if multi_q {
            format!("<span class=\"qc-q-num\">{}</span>", qi + 1)
        } else {
            String::new()
        };
        let mut opts_html = String::new();
        let mut has_desc = false;
        if let Some(opts) = item.get("options").and_then(Value::as_array) {
            has_desc = opts
                .iter()
                .any(|o| !str_field(o, "description").is_empty());
            for (oi, opt) in opts.iter().enumerate() {
                let lbl = str_field(opt, "label");
                let desc = str_field(opt, "description");
                let desc_html = if desc.is_empty() {
                    String::new()
                } else {
                    format!("<span class=\"qc-opt-desc\">{}</span>", esc_html(desc))
                };
                let check_kind = if multi { "box" } else { "dot" };
                let _ = write!(
                    opts_html,
                    "<button type=\"button\" class=\"qc-opt\" aria-pressed=\"false\" data-qi=\"{qi}\" data-oi=\"{oi}\" data-kind=\"{check_kind}\">\
                       <span class=\"qc-check\" aria-hidden=\"true\"><svg width=\"10\" height=\"10\" viewBox=\"0 0 12 12\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M2.5 6.3 5 8.8 9.5 3.5\"/></svg></span>\
                       <span class=\"qc-opt-body\"><span class=\"qc-opt-lbl\">{}</span>{desc_html}</span>\
                     </button>",
                    esc_html(lbl)
                );
            }
        }
        let opts_cls = if has_desc { "qc-opts qc-opts-grid" } else { "qc-opts" };
        let custom_html = if allow_custom {
            format!(
                "<div class=\"qc-custom-wrap\">\
                   <svg class=\"qc-custom-ico\" width=\"12\" height=\"12\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M11.2 2.8a1.5 1.5 0 0 1 2.1 2.1L5.8 12.4 2.8 13.2l.8-3z\"/></svg>\
                   <input type=\"text\" class=\"qc-custom\" data-qi=\"{qi}\" placeholder=\"Or type your own answer…\">\
                 </div>"
            )
        } else {
            String::new()
        };
        let _ = write!(
            box_html,
            "<div class=\"qc-q\" data-qi=\"{qi}\">\
               <div class=\"qc-q-head\"><div class=\"qc-q-title\">{num_html}<span class=\"qc-q-text\">{}</span></div>{hint}</div>\
               <div class=\"{opts_cls}\">{opts_html}</div>\
               {custom_html}\
             </div>",
            esc_html(question)
        );
    }
    box_html.push_str(
        "<div class=\"qc-foot\">\
           <button type=\"button\" class=\"qc-btn\" data-skip>Skip</button>\
           <span class=\"qc-foot-gap\"></span>\
           <button type=\"button\" class=\"qc-btn\" data-ok disabled><span>Continue</span><svg width=\"12\" height=\"12\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M3.5 8h9M9 4.5 12.5 8 9 11.5\"/></svg></button>\
         </div>",
    );
    json!({ "html": format!("<div>{box_html}</div>") })
}

#[must_use]
pub fn workspace_prompt_html(p: &Value) -> Value {
    let reason = str_field(p, "reason");
    let suggested = str_field(p, "suggestedName");
    let projects = p
        .get("projects")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let reason_text = if reason.is_empty() {
        "This task needs a project folder so Zenith can create and manage files cleanly."
    } else {
        reason
    };
    let mut existing_html = String::new();
    let usable: Vec<&Value> = projects
        .iter()
        .filter(|pr| pr.get("exists").and_then(Value::as_bool).unwrap_or(true))
        .take(6)
        .collect();
    if !usable.is_empty() {
        existing_html.push_str("<div class=\"qc-ws-sec\"><span class=\"qc-ws-lbl\">Or open an existing project</span><div class=\"qc-ws-chips\">");
        for pr in usable {
            let pid = esc_html(str_field(pr, "id"));
            let pname = esc_html(str_field(pr, "name"));
            if pid.is_empty() || pname.is_empty() {
                continue;
            }
            let _ = write!(
                existing_html,
                "<button type=\"button\" class=\"qc-ws-chip\" data-pick-proj=\"{pid}\">\
                   <svg width=\"12\" height=\"12\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.4 1.6H12.5A1.5 1.5 0 0 1 14 6.1v5.4A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5z\"/></svg>\
                   <span>{pname}</span>\
                 </button>"
            );
        }
        existing_html.push_str("</div></div>");
    }
    let html = format!(
        "<div>\
           <div class=\"qc-head\">\
             <span class=\"qc-badge\" aria-hidden=\"true\"><svg width=\"13\" height=\"13\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.45\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.4 1.6H12.5A1.5 1.5 0 0 1 14 6.1v5.4A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5z\"/></svg></span>\
             <span class=\"qc-title\">Workspace needed</span>\
           </div>\
           <p class=\"qc-ws-reason\">{}</p>\
           <div class=\"qc-ws-create\">\
             <input type=\"text\" class=\"qc-ws-input\" placeholder=\"New project name…\" value=\"{}\" maxlength=\"80\">\
             <button type=\"button\" class=\"qc-btn\" data-ws-create data-ok>Create Project</button>\
           </div>\
           {existing_html}\
           <div class=\"qc-ws-err\" hidden></div>\
           <div class=\"qc-foot\">\
             <button type=\"button\" class=\"qc-btn\" data-ws-cancel>Not now</button>\
             <span class=\"qc-foot-gap\"></span>\
             <button type=\"button\" class=\"qc-btn qc-btn-sec\" data-ws-browse>\
               <svg width=\"12\" height=\"12\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.45\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.4 1.6H12.5A1.5 1.5 0 0 1 14 6.1v5.4A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5z\"/></svg>\
               <span>Choose Folder…</span>\
             </button>\
           </div>\
         </div>",
        esc_html(reason_text),
        esc_html(suggested),
    );
    json!({ "html": html })
}

#[must_use]
pub fn schedule_card_html(tasks: &[Value]) -> Value {
    if tasks.is_empty() {
        return json!({
            "empty": true,
            "html": "<div class=\"cmd-note\">No scheduled automations yet. Try <code>/schedule every 2h check tests</code>.</div><div class=\"cmd-pills\"><button type=\"button\" class=\"cmd-pill\" data-draft=\"/schedule \">Create schedule…</button></div>"
        });
    }
    let mut rows = String::new();
    for t in tasks {
        let name = str_field(t, "name");
        let main = if name.is_empty() {
            str_field(t, "prompt")
        } else {
            name
        };
        let when = str_field(t, "when");
        let mode = if t.get("changes").and_then(Value::as_bool).unwrap_or(false) {
            "edits"
        } else {
            "read-only"
        };
        let on = if t.get("enabled").and_then(Value::as_bool) == Some(false) {
            "paused"
        } else {
            "on"
        };
        let badge = [when, mode, on]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" · ");
        let _ = write!(
            rows,
            "<div class=\"cmd-list-row\"><span class=\"cmd-list-main\">{}</span><span class=\"cmd-badge\">{}</span></div>",
            esc_html(main),
            esc_html(&badge)
        );
    }
    json!({ "empty": false, "html": format!("<div class=\"cmd-list\">{rows}</div>") })
}

#[must_use]
pub fn studios_opts_html(studios: &[Value]) -> String {
    let mut out = String::new();
    for s in studios {
        let id = str_field(s, "id");
        let name = str_field(s, "name");
        let _ = write!(
            out,
            "<button type=\"button\" class=\"studio-opt\" role=\"option\" data-studio-opt=\"{}\"><span class=\"studio-opt-dot\" aria-hidden=\"true\"></span><span>{}</span></button>",
            esc_html(id),
            esc_html(name)
        );
    }
    out
}

#[must_use]
pub fn fmt_timer(ds: u64) -> Value {
    let timer = if ds < 600 {
        format!("{}.{}s", ds / 10, ds % 10)
    } else {
        let r = ds % 600;
        format!("{}m {}.{}s", ds / 600, r / 10, r % 10)
    };
    let spoken = if ds < 600 {
        format!("{}.{} seconds", ds / 10, ds % 10)
    } else {
        let r = ds % 600;
        format!("{} minutes {}.{} seconds", ds / 600, r / 10, r % 10)
    };
    json!({ "timer": timer, "spoken": spoken })
}

#[must_use]
pub fn thought_html(chev: &str) -> String {
    format!(
        "<button type=\"button\" class=\"tl-head\" aria-expanded=\"true\" tabindex=\"-1\"><span class=\"tl-label\" aria-hidden=\"true\"><span class=\"tl-text tl-work\" data-active><span class=\"tl-breath\">Thinking…</span></span><span class=\"tl-text tl-done\">Thought for</span></span><span class=\"tl-timer\" aria-hidden=\"true\">0.0s</span><span class=\"tl-chev\" aria-hidden=\"true\">{chev}</span><span class=\"tl-sr\" role=\"status\">Thinking…</span></button><div class=\"tl-trace\" data-open aria-hidden=\"false\"><div class=\"tl-fold\"><div class=\"tl-steps\"></div></div></div>"
    )
}

#[must_use]
pub fn effort_slider_html(efforts: usize) -> String {
    let denom = efforts.saturating_sub(1).max(1);
    let mut dots = String::new();
    for i in 0..efforts {
        #[allow(clippy::cast_precision_loss)]
        let frac = i as f64 / denom as f64;
        let _ = write!(dots, "<i class=\"pb-effort-dot\" style=\"left:calc(11px + (100% - 22px) * {frac})\"></i>");
    }
    format!(
        "<div class=\"pb-effort-track\" role=\"slider\" tabindex=\"0\" aria-label=\"Effort\" aria-valuemin=\"0\" aria-valuemax=\"{denom}\"><span class=\"pb-effort-fill\"></span>{dots}<span class=\"pb-effort-thumb\"></span></div><span class=\"pb-effort-level\"></span>"
    )
}

#[must_use]
pub fn studios_edge_calc(p: &Value) -> Value {
    let open = p.get("open").and_then(Value::as_bool).unwrap_or(false);
    let w = p.get("w").and_then(Value::as_f64).unwrap_or(0.0);
    let sw = p.get("sw").and_then(Value::as_f64).unwrap_or(0.0);
    let sl = p.get("sl").and_then(Value::as_f64).unwrap_or(0.0);
    let reduce = p.get("reduce").and_then(Value::as_bool).unwrap_or(false);
    let max_s = (sw - w).max(0.0);
    let zone = (w * 0.18).round().clamp(18.0, 34.0);
    if !open || w < 24.0 || max_s <= 2.0 {
        return json!({ "sl": "0px", "sr": "0px", "leftHidden": true, "rightHidden": true, "kl": "0", "kr": "0" });
    }
    let kl = (sl / 22.0).clamp(0.0, 1.0);
    let kr = ((max_s - sl) / 22.0).clamp(0.0, 1.0);
    json!({
        "leftHidden": reduce || kl < 0.01,
        "rightHidden": reduce || kr < 0.01,
        "kl": format!("{kl:.3}"),
        "kr": format!("{kr:.3}"),
        "sl": format!("{:.1}px", kl * zone),
        "sr": format!("{:.1}px", kr * zone),
    })
}

#[must_use]
pub fn git_badge_spec(p: &Value) -> Value {
    let st = p.get("state").filter(|v| v.is_object());
    let is_repo = st.and_then(|s| s.get("isRepo")).and_then(Value::as_bool).unwrap_or(false);
    let total = st.and_then(|s| s.get("total")).and_then(Value::as_u64).unwrap_or(0);
    let branch = st.and_then(|s| s.get("branch")).and_then(Value::as_str).filter(|b| !b.is_empty()).unwrap_or("Git");
    let installed = st.and_then(|s| s.get("installed")).and_then(Value::as_bool).unwrap_or(true);
    let title = if is_repo {
        if total > 0 {
            format!("{branch} \u{00b7} {total} uncommitted change{}", if total == 1 { "" } else { "s" })
        } else {
            format!("{branch} \u{00b7} Clean")
        }
    } else if !installed {
        "Git is not installed".to_string()
    } else {
        "Git status & commit".to_string()
    };
    json!({
        "hidden": !is_repo,
        "count": if is_repo { total.to_string() } else { "0".to_string() },
        "dirty": is_repo && total > 0,
        "title": title,
    })
}
