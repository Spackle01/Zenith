//! Design Studio board templates, component thumbnail srcdoc composer, My Systems / Edit
//! HTML generators, and spec swatch extraction matching `app/renderer/studios/design/design-studio.js`.

use serde_json::{Value, json};
use std::collections::HashSet;
use std::fmt::Write as _;

use crate::md::inline::esc_html;

const CATEGORIES: &[(&str, &str)] = &[
    ("all", "All"),
    ("buttons", "Buttons"),
    ("cards", "Cards"),
    ("inputs", "Inputs"),
    ("navigation", "Nav"),
    ("data", "Data"),
    ("overlays", "Overlays"),
    ("sections", "Sections"),
];

const COMP_BOARD_HTML: &str = "\
    <div class=\"ds-cb-head\">\
      <div class=\"ds-cb-title-wrap\">\
        <span class=\"ds-cb-title\">Components</span>\
        <span class=\"ds-cb-count\" id=\"dsCbCount\">0</span>\
      </div>\
      <button type=\"button\" class=\"ds-cb-build\" id=\"dsCbBuildBtn\">+ Build</button>\
    </div>\
    <div class=\"ds-cb-actions\" aria-label=\"Design actions\">\
      <button type=\"button\" class=\"ds-cb-act\" id=\"dsActSystems\">\
        <svg width=\"13\" height=\"13\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\"><rect x=\"2\" y=\"2\" width=\"5\" height=\"5\" rx=\"1.2\"/><rect x=\"9\" y=\"2\" width=\"5\" height=\"5\" rx=\"1.2\"/><rect x=\"2\" y=\"9\" width=\"12\" height=\"5\" rx=\"1.2\"/></svg>\
        <span>Systems</span>\
      </button>\
      <button type=\"button\" class=\"ds-cb-act\" id=\"dsActAudit\">\
        <svg width=\"13\" height=\"13\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M3 8.5l3 3 7-7\"/></svg>\
        <span>Validate</span>\
      </button>\
      <button type=\"button\" class=\"ds-cb-act span-2\" id=\"dsActNewSys\">\
        <svg width=\"13\" height=\"13\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\"><path d=\"M8 3v10M3 8h10\"/></svg>\
        <span>Create Design System</span>\
      </button>\
      <button type=\"button\" class=\"ds-cb-act span-2\" id=\"dsActMySystems\">\
        <svg width=\"13\" height=\"13\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linejoin=\"round\"><path d=\"M2.5 3.5h11v9h-11z\"/><path d=\"M2.5 6.8h11\"/></svg>\
        <span>Your Design Systems</span>\
      </button>\
    </div>\
    <div class=\"ds-cb-cats\" id=\"dsCbCats\" role=\"toolbar\" aria-label=\"Component categories\"></div>\
    <div class=\"ds-cb-scroll\" id=\"dsCbList\" aria-label=\"UI components list\"></div>";

const PREVIEW_PANE_HTML: &str = "\
    <div class=\"ds-mid-layer ds-mid-canvas\">\
      <div class=\"ds-pv-head\" id=\"dsPvHead\" hidden>\
        <div class=\"ds-pv-tabs\" id=\"dsPvTabs\" role=\"tablist\" aria-label=\"Preview artifacts\"></div>\
      </div>\
      <div class=\"ds-pv-stage\" id=\"dsPvStage\">\
        <div class=\"ds-pv-empty\" id=\"dsPvEmpty\">\
          <h2>Design Preview Board</h2>\
          <div class=\"ds-pv-starters\">\
            <button type=\"button\" class=\"ds-pv-starter\" id=\"dsStartSys\">Browse Systems</button>\
            <button type=\"button\" class=\"ds-pv-starter\" id=\"dsStartNewSys\">Create Design System</button>\
            <button type=\"button\" class=\"ds-pv-starter\" id=\"dsStartMySys\">Your Design Systems</button>\
            <button type=\"button\" class=\"ds-pv-starter\" id=\"dsStartAnim\">/remotion</button>\
            <button type=\"button\" class=\"ds-pv-starter\" id=\"dsStartComp\">/component</button>\
          </div>\
        </div>\
        <div class=\"ds-pv-frame-wrap\" id=\"dsPvFrameWrap\" hidden>\
          <iframe class=\"ds-pv-iframe\" id=\"dsPvIframe\" title=\"Live design preview\" sandbox=\"allow-scripts allow-same-origin\"></iframe>\
        </div>\
        <div class=\"ds-pv-doc\" id=\"dsPvDoc\" hidden></div>\
        <div class=\"ds-pv-inspect-bar\" id=\"dsPvInspectBar\" hidden>\
          <span class=\"ds-pv-ins-sel\" id=\"dsPvInsSel\"></span>\
          <span class=\"ds-pv-ins-meta\" id=\"dsPvInsMeta\"></span>\
          <button type=\"button\" class=\"ds-pv-ins-ask\" id=\"dsPvInsAsk\">Edit in Chat</button>\
          <button type=\"button\" class=\"ds-pv-ins-x\" id=\"dsPvInsClose\" aria-label=\"Clear selection\">\u{2715}</button>\
        </div>\
      </div>\
    </div>\
    <div class=\"ds-mid-layer ds-mid-mysys\" id=\"dsMySystemsView\" aria-hidden=\"true\">\
      <div class=\"ds-mid-head\">\
        <div class=\"ds-mid-head-l\">\
          <button type=\"button\" class=\"ds-pv-pill\" id=\"dsMsBackBtn\">Preview Board</button>\
          <span class=\"ds-mid-title\" id=\"dsMsTitle\">Your Design Systems</span>\
        </div>\
        <button type=\"button\" class=\"ds-pv-pill\" id=\"dsMsNewBtn\">+ Create Design System</button>\
      </div>\
      <div class=\"ds-mid-body\" id=\"dsMsBody\"></div>\
    </div>\
    <div class=\"ds-mid-layer ds-mid-create\" id=\"dsCreateView\" aria-hidden=\"true\">\
      <div class=\"ds-mid-head\">\
        <div class=\"ds-mid-head-l\">\
          <button type=\"button\" class=\"ds-pv-pill\" id=\"dsCsBackBtn\">Preview Board</button>\
          <span class=\"ds-mid-title\">Create Design System</span>\
        </div>\
      </div>\
      <div class=\"ds-mid-body\">\
        <form class=\"ds-form-wrap\" id=\"dsCsForm\" novalidate>\
          <div class=\"ds-field\">\
            <label class=\"ds-field-label\" for=\"dsCsName\">Design system name</label>\
            <input type=\"text\" class=\"ds-input\" id=\"dsCsName\" placeholder=\"e.g. Obsidian Lab\" autocomplete=\"off\" spellcheck=\"false\">\
          </div>\
          <div class=\"ds-field\">\
            <label class=\"ds-field-label\">Files</label>\
            <div class=\"ds-dropzone\" id=\"dsCsDrop\" tabindex=\"0\" role=\"button\" aria-label=\"Drop reference files or click to select\">\
              <span class=\"ds-zone-txt ds-dropzone-lbl\">Drop files here or click to add</span>\
              <div class=\"ds-file-chips\" id=\"dsCsFiles\" hidden></div>\
            </div>\
            <input type=\"file\" id=\"dsCsFilePick\" multiple hidden>\
          </div>\
          <div class=\"ds-field\">\
            <label class=\"ds-field-label\" for=\"dsCsInstructions\">Custom instructions</label>\
            <textarea class=\"ds-textarea\" id=\"dsCsInstructions\" placeholder=\"Colors, typography, surfaces, layout rules, components, or tone...\"></textarea>\
          </div>\
          <div class=\"ds-field\">\
            <label class=\"ds-field-label\">Folder</label>\
            <div class=\"ds-folder-row\">\
              <span class=\"ds-folder-val\" id=\"dsCsFolderVal\">Auto-create folder on start</span>\
              <div class=\"ds-folder-btns\">\
                <button type=\"button\" class=\"ds-btn-soft ds-folder-btn\" id=\"dsCsNewFolder\">New folder</button>\
                <button type=\"button\" class=\"ds-btn-soft ds-folder-btn\" id=\"dsCsPickFolder\">Choose folder</button>\
              </div>\
            </div>\
          </div>\
          <div class=\"ds-form-actions\">\
            <button type=\"submit\" class=\"ds-btn-primary\" id=\"dsCsStartBtn\">Start Creating</button>\
            <button type=\"button\" class=\"ds-btn-soft\" id=\"dsCsCancelBtn\">Cancel</button>\
          </div>\
        </form>\
      </div>\
    </div>";

pub fn shell_html() -> Value {
    json!({
        "compBoard": COMP_BOARD_HTML,
        "previewPane": PREVIEW_PANE_HTML,
        "categories": CATEGORIES
    })
}

fn contains_ci_tag(hay: &str, needle: &str) -> Option<usize> {
    let low = hay.to_ascii_lowercase();
    let idx = low.find(needle)?;
    let after = idx + needle.len();
    if let Some(&b) = low.as_bytes().get(after)
        && !(b.is_ascii_whitespace() || b == b'>')
    {
        return None;
    }
    Some(idx)
}

fn strip_default_dark_root(doc: &str) -> String {
    let mut out = String::with_capacity(doc.len());
    let mut from = 0usize;
    while let Some(rel) = doc[from..].find(":root") {
        let start = from + rel;
        let rest = &doc[start..];
        if let Some(open_b) = rest.find('{')
            && rest[5..open_b].bytes().all(|b| b.is_ascii_whitespace())
            && let Some(close_b) = rest[open_b..].find('}')
            && close_b <= 300
        {
            let inner = &rest[open_b + 1..open_b + close_b].to_ascii_lowercase();
            if inner.contains("--bg")
                && (inner.contains("#0d0d0f") || inner.contains("#0d0e11"))
                && inner.contains("--accent")
            {
                out.push_str(&doc[from..start]);
                from = start + open_b + close_b + 1;
                continue;
            }
        }
        out.push_str(&doc[from..start + 5]);
        from = start + 5;
    }
    out.push_str(&doc[from..]);
    out
}

pub fn comp_preview_srcdoc(body: &str, css: &str, tokens_css: &str) -> String {
    const THUMB_LAYOUT: &str = "<style data-zenith-thumb=\"1\">html,body{margin:0 !important;padding:12px !important;min-height:100% !important;overflow:hidden !important;display:grid !important;grid-template-columns:minmax(0,1fr) !important;align-content:center !important;justify-items:center !important;}</style>";
    if contains_ci_tag(body, "<html").is_some() {
        let mut doc = body.to_string();
        if !tokens_css.is_empty() && !doc.to_ascii_lowercase().contains("data-zenith-tokens") {
            doc = strip_default_dark_root(&doc);
            let token_tag = format!("<style data-zenith-tokens=\"1\">{tokens_css}</style>");
            let low = doc.to_ascii_lowercase();
            if let Some(hpos) = low.find("<head")
                && let Some(gt) = doc[hpos..].find('>')
            {
                let ins = hpos + gt + 1;
                doc = format!("{}{token_tag}{}", &doc[..ins], &doc[ins..]);
            } else if let Some(spos) = contains_ci_tag(&doc, "<style") {
                doc = format!("{}{token_tag}{}", &doc[..spos], &doc[spos..]);
            } else {
                doc = format!("{token_tag}{doc}");
            }
        }
        if let Some(end_h) = doc.to_ascii_lowercase().find("</head>") {
            return format!("{}{THUMB_LAYOUT}{}", &doc[..end_h], &doc[end_h..]);
        }
        return format!("{THUMB_LAYOUT}{doc}");
    }
    let token_block = if tokens_css.is_empty() {
        "<style>:root{--bg:#0d0e11;--surface:#16171c;--fg:#f4f4f6;--muted:#8d9099;--accent:#f4f4f6;--radius-md:8px}</style>".to_string()
    } else {
        format!("<style data-zenith-tokens=\"1\">{tokens_css}</style>")
    };
    format!(
        "<!doctype html><html><head><meta charset=\"utf-8\">{token_block}<style>*{{box-sizing:border-box}}html,body{{margin:0;min-height:100%;background:var(--bg,#0d0e11);color:var(--fg,#f4f4f6);font:13px/1.4 var(--font-body,system-ui,sans-serif);}}{css}</style>{THUMB_LAYOUT}</head><body>{body}</body></html>"
    )
}

pub fn components_html(
    components: &[Value],
    category: &str,
    active_id: &str,
    tokens_css: &str,
) -> String {
    let filtered: Vec<&Value> = if category == "all" {
        components.iter().collect()
    } else {
        components
            .iter()
            .filter(|c| c.get("category").and_then(Value::as_str) == Some(category))
            .collect()
    };
    if filtered.is_empty() {
        let msg = if components.is_empty() {
            "No components yet".to_string()
        } else {
            format!("No components in {}", esc_html(category))
        };
        return format!(
            "<div class=\"ds-cb-empty\"><div class=\"ds-cb-empty-t\">{msg}</div><button type=\"button\" class=\"ds-cb-build\" data-act=\"starter\">Build Starter UI Kit</button></div>"
        );
    }
    let mut out = String::new();
    for c in filtered {
        let id = c.get("id").and_then(Value::as_str).unwrap_or("");
        let name = c.get("name").and_then(Value::as_str).unwrap_or("");
        let cat = c.get("category").and_then(Value::as_str).unwrap_or("");
        let body = c.get("html").and_then(Value::as_str).unwrap_or("");
        let css = c.get("css").and_then(Value::as_str).unwrap_or("");
        let srcdoc = comp_preview_srcdoc(body, css, tokens_css);
        let active_attr = if !active_id.is_empty() && id == active_id {
            " data-active=\"1\""
        } else {
            ""
        };
        let _ = write!(
            out,
            "<div class=\"ds-comp-card\" data-id=\"{}\"{active_attr}>\
               <div class=\"ds-comp-thumb\"><iframe sandbox=\"\" srcdoc=\"{}\" title=\"{}\"></iframe></div>\
               <div class=\"ds-comp-meta\"><span class=\"ds-comp-name\">{}</span><span class=\"ds-comp-cat\">{}</span></div>\
               <div class=\"ds-comp-btns\">\
                 <button type=\"button\" class=\"ds-comp-mini\" data-act=\"preview\">Preview</button>\
                 <button type=\"button\" class=\"ds-comp-mini\" data-act=\"use\">Use</button>\
                 <button type=\"button\" class=\"ds-comp-mini del\" data-act=\"del\" title=\"Remove component\">\u{2715}</button>\
               </div>\
             </div>",
            esc_html(id),
            esc_html(&srcdoc),
            esc_html(name),
            esc_html(name),
            esc_html(cat),
        );
    }
    out
}

fn edit_system_html(d: &Value) -> Value {
    let name = d.get("name").and_then(Value::as_str).unwrap_or("");
    let style = d.get("style").and_then(Value::as_str).unwrap_or("");
    let desc = d.get("description").and_then(Value::as_str).unwrap_or("");
    let guide = d.get("guide").and_then(Value::as_str).unwrap_or("");
    let img = d.get("image").and_then(Value::as_str).unwrap_or("");
    let colors = d
        .get("colors")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_default();
    let fonts = d
        .get("fonts")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_default();
    let cov = if img.is_empty() {
        String::new()
    } else {
        format!(
            "<div class=\"ds-edit-cover\"><img src=\"{}\" alt=\"{}\"></div>",
            esc_html(img),
            esc_html(name)
        )
    };
    let html = format!(
        "<div class=\"ds-form-wrap\">\
           {cov}\
           <div class=\"ds-form-row2\">\
             <div class=\"ds-field\"><label class=\"ds-field-label\" for=\"dsEditName\">Name</label><input type=\"text\" class=\"ds-input\" id=\"dsEditName\" value=\"{}\"></div>\
             <div class=\"ds-field\"><label class=\"ds-field-label\" for=\"dsEditStyle\">Style</label><input type=\"text\" class=\"ds-input\" id=\"dsEditStyle\" value=\"{}\"></div>\
           </div>\
           <div class=\"ds-field\"><label class=\"ds-field-label\" for=\"dsEditDesc\">Description</label><input type=\"text\" class=\"ds-input\" id=\"dsEditDesc\" value=\"{}\"></div>\
           <div class=\"ds-form-row2\">\
             <div class=\"ds-field\"><label class=\"ds-field-label\" for=\"dsEditColors\">Colors</label><input type=\"text\" class=\"ds-input\" id=\"dsEditColors\" placeholder=\"#0b0b0c, #ffffff, #2563eb\" value=\"{}\"></div>\
             <div class=\"ds-field\"><label class=\"ds-field-label\" for=\"dsEditFonts\">Fonts</label><input type=\"text\" class=\"ds-input\" id=\"dsEditFonts\" placeholder=\"Space Grotesk, DM Sans\" value=\"{}\"></div>\
           </div>\
           <div class=\"ds-field\"><label class=\"ds-field-label\" for=\"dsEditGuide\">Style guide</label><textarea class=\"ds-textarea mono\" id=\"dsEditGuide\">{}</textarea></div>\
           <div class=\"ds-form-actions\">\
             <button type=\"button\" class=\"ds-btn-primary\" id=\"dsEditOpenBtn\">Open System</button>\
             <button type=\"button\" class=\"ds-btn-soft\" id=\"dsEditSaveBtn\">Save Changes</button>\
             <button type=\"button\" class=\"ds-btn-soft\" id=\"dsEditAiBtn\">Change with AI</button>\
             <button type=\"button\" class=\"ds-btn-soft\" id=\"dsEditAllBtn\">All Systems</button>\
             <button type=\"button\" class=\"ds-btn-danger\" id=\"dsEditDelBtn\">Delete</button>\
           </div>\
         </div>",
        esc_html(name),
        esc_html(style),
        esc_html(desc),
        esc_html(&colors),
        esc_html(&fonts),
        esc_html(guide),
    );
    json!({
        "title": if name.is_empty() { "Edit Design System" } else { name },
        "html": html
    })
}

pub fn my_systems_html(custom_designs: &[Value], editing: Option<&Value>) -> Value {
    if let Some(d) = editing {
        return edit_system_html(d);
    }
    if custom_designs.is_empty() {
        return json!({
            "title": "Your Design Systems",
            "html": "<div class=\"ds-mysys-empty\"><h3>No custom design systems yet</h3><button type=\"button\" class=\"ds-btn-primary\" id=\"dsMsEmptyNewBtn\">Create Design System</button></div>"
        });
    }
    let mut cards = String::from("<div class=\"ds-mysys-grid\">");
    for d in custom_designs {
        let id = d.get("id").and_then(Value::as_str).unwrap_or("");
        let name = d.get("name").and_then(Value::as_str).unwrap_or("");
        let style = d.get("style").and_then(Value::as_str).unwrap_or("Custom");
        let image = d.get("image").and_then(Value::as_str).unwrap_or("");
        let active = d.get("isActive").and_then(Value::as_bool).unwrap_or(false);
        let ws_only = d
            .get("workspaceOnly")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let proj = d
            .get("projectName")
            .and_then(Value::as_str)
            .unwrap_or("Standalone");
        let colors: Vec<&str> = d
            .get("colors")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        let cov = if image.is_empty() {
            let sw_cols: Vec<&str> = if colors.is_empty() {
                vec!["#111111", "#f4f4f4"]
            } else {
                colors.iter().copied().take(5).collect()
            };
            let mut bands = String::new();
            for h in sw_cols {
                let _ = write!(bands, "<span style=\"background:{}\"></span>", esc_html(h));
            }
            format!(
                "<div class=\"ds-mysys-cover\"><div class=\"ds-mysys-swatches\">{bands}</div></div>"
            )
        } else {
            format!(
                "<div class=\"ds-mysys-cover\"><img src=\"{}\" alt=\"\"></div>",
                esc_html(image)
            )
        };
        let mut dots = String::new();
        for h in colors.iter().take(6) {
            let _ = write!(dots, "<i style=\"background:{}\"></i>", esc_html(h));
        }
        let edit_btn = if ws_only {
            ""
        } else {
            "<button type=\"button\" class=\"ds-mysys-edit\" data-act=\"edit\">Edit</button>"
        };
        let _ = write!(
            cards,
            "<div class=\"ds-mysys-card\" data-custom-design=\"{}\"{}>\
               {cov}\
               <div class=\"ds-mysys-row\"><span class=\"ds-mysys-name\">{}</span><span class=\"ds-mysys-style\">{}</span></div>\
               <div class=\"ds-mysys-meta\"><div class=\"ds-mysys-dots\">{dots}</div><span class=\"ds-mysys-folder\">{}</span></div>\
               <div class=\"ds-mysys-foot\">\
                 <button type=\"button\" class=\"ds-mysys-open\" data-open-system=\"{}\">{}</button>\
                 {edit_btn}\
               </div>\
             </div>",
            esc_html(id),
            if active { " data-active=\"1\"" } else { "" },
            esc_html(name),
            esc_html(if active { "Active" } else { style }),
            esc_html(proj),
            esc_html(id),
            if active { "Resume" } else { "Open" },
        );
    }
    cards.push_str("</div>");
    json!({ "title": "Your Design Systems", "html": cards })
}

pub fn spec_or_code_html(content: &str, view_mode: &str) -> String {
    let mut swatches = String::new();
    if view_mode == "spec" {
        let mut seen = HashSet::new();
        let mut list = Vec::new();
        let bytes = content.as_bytes();
        let mut i = 0usize;
        while i + 6 < bytes.len() && list.len() < 12 {
            if bytes[i] == b'#'
                && bytes[i + 1..i + 7].iter().all(u8::is_ascii_hexdigit)
                && !bytes.get(i + 7).is_some_and(u8::is_ascii_alphanumeric)
            {
                let low = content[i..i + 7].to_ascii_lowercase();
                if seen.insert(low.clone()) {
                    list.push(low);
                }
                i += 7;
                continue;
            }
            i += 1;
        }
        if !list.is_empty() {
            swatches.push_str("<div class=\"ds-pv-spec-swatches\">");
            for h in list {
                let _ = write!(
                    swatches,
                    "<span class=\"ds-pv-sw\"><i style=\"background:{h}\"></i>{h}</span>"
                );
            }
            swatches.push_str("</div>");
        }
    }
    format!(
        "{swatches}<pre class=\"ds-pv-pre\">{}</pre>",
        esc_html(content)
    )
}

pub fn create_prompt(sys_name: &str, custom_instr: &str, file_names: &[&str]) -> Value {
    let shown = if custom_instr.is_empty() {
        format!("/design-system create \"{sys_name}\"")
    } else {
        format!("/design-system create \"{sys_name}\" \u{2014} {custom_instr}")
    };
    let mut lines = vec![
        format!("Create a complete, custom Design System named \"{sys_name}\"."),
        if custom_instr.is_empty() {
            "Invent a distinctive, domain-authentic visual identity with zero AI-slop defaults."
                .to_string()
        } else {
            format!("Custom Instructions from the user (follow strictly):\n{custom_instr}")
        },
    ];
    if !file_names.is_empty() {
        lines.push(format!(
            "Inspect every attached reference file first ({}) and extract real color values, typography, spacing, and posture from them.",
            file_names.join(", ")
        ));
    }
    lines.extend([
        String::new(),
        "Required Deliverables:".to_string(),
        "0. First read `skill_get { id: \"anti-ai-slop\" }`, `skill_get { id: \"design-craft-gates\" }`, and `skill_get { id: \"kinetic-poster-ui\" }`: reject boring white/gray SaaS boxes; make the showcase kit an interactive graphic instrument with bold poster typography, color-blocked specimen tiles, reactive SVGs, and working live sliders/controls.".to_string(),
        "1. Architect 3-tier tokens (primitive -> semantic -> component) in variables.css + tokens.json, a compliant 8-section DESIGN.md (>=800 bytes), and a bold interactive kit.html showcase with data-od-id attributes and /*EDITMODE-BEGIN*/.../*EDITMODE-END*/ tweaks (you may call design_brand_extract or craft directly).".to_string(),
        "2. Build initial core UI components via design_component { action: \"save\", ... } so they appear in the Left Components Board.".to_string(),
        format!("3. Call design_save with name \"{sys_name}\", colors, fonts, style, description, guide, and sample 1200x630 HTML so Zenith permanently archives the full system (tokens, kit, and components) inside the app (\"Your Design Systems\") independently of any project folder."),
        "4. Run design_validate on both DESIGN.md and kit.html, then open kit.html on the Middle Preview Board via design_preview { action: \"open\" }.".to_string(),
    ]);
    json!({ "shown": shown, "prompt": lines.join("\n") })
}

pub fn parse_tweaks(source: &str) -> Value {
    let Some(start) = source.find("/*EDITMODE-BEGIN*/") else {
        return Value::Null;
    };
    let rest = &source[start + "/*EDITMODE-BEGIN*/".len()..];
    let Some(end) = rest.find("/*EDITMODE-END*/") else {
        return Value::Null;
    };
    let candidate = rest[..end].trim();
    match serde_json::from_str::<Value>(candidate) {
        Ok(v) if v.is_object() => v,
        _ => Value::Null,
    }
}

pub fn tabs_spec(
    html_files: &[Value],
    pdf_files: &[Value],
    video_files: &[Value],
    design_files: &[Value],
    active_target: Option<&Value>,
) -> Value {
    let mut items = Vec::new();
    if let Some(at) = active_target
        && at.get("kind").and_then(Value::as_str) == Some("component")
    {
        items.push(json!({
            "kind": "component",
            "id": at.get("id").and_then(Value::as_str).unwrap_or(""),
            "name": at.get("name").and_then(Value::as_str).unwrap_or(""),
        }));
    }
    for f in html_files {
        items.push(json!({
            "kind": "file",
            "path": f.get("path").and_then(Value::as_str).unwrap_or(""),
            "name": f.get("name").and_then(Value::as_str).unwrap_or(""),
        }));
    }
    for v in video_files {
        items.push(json!({
            "kind": "file",
            "path": v.get("path").and_then(Value::as_str).unwrap_or(""),
            "name": v.get("name").and_then(Value::as_str).unwrap_or(""),
        }));
    }
    for p in pdf_files {
        items.push(json!({
            "kind": "file",
            "path": p.get("path").and_then(Value::as_str).unwrap_or(""),
            "name": p.get("name").and_then(Value::as_str).unwrap_or(""),
        }));
    }
    for d in design_files {
        let name = d.get("name").and_then(Value::as_str).unwrap_or("");
        let low = name.to_ascii_lowercase();
        if low.ends_with("design.md") || low.ends_with("motion.md") {
            let path = d.get("path").and_then(Value::as_str).unwrap_or("");
            items.push(json!({ "kind": "file", "path": path, "name": path }));
        }
    }
    let at_kind = active_target.and_then(|v| v.get("kind").and_then(Value::as_str)).unwrap_or("");
    let at_path = active_target.and_then(|v| v.get("path").and_then(Value::as_str)).unwrap_or("");
    let at_id = active_target.and_then(|v| v.get("id").and_then(Value::as_str)).unwrap_or("");
    let mut html = String::new();
    let count = items.len();
    for it in items.into_iter().take(16) {
        let kind = it["kind"].as_str().unwrap_or("file");
        let name = it["name"].as_str().unwrap_or("");
        let path = it["path"].as_str().unwrap_or("");
        let id = it["id"].as_str().unwrap_or("");
        let cur = if kind == "file" {
            at_kind == "file" && at_path == path
        } else {
            at_kind == "component" && at_id == id
        };
        let title = if path.is_empty() { name } else { path };
        let _ = write!(
            html,
            "<button type=\"button\" class=\"ds-pv-tab\" data-kind=\"{}\" data-path=\"{}\" data-id=\"{}\" aria-selected=\"{}\" title=\"{}\">{}</button>",
            esc_html(kind),
            esc_html(path),
            esc_html(id),
            if cur { "true" } else { "false" },
            esc_html(title),
            esc_html(name),
        );
    }
    json!({ "empty": count == 0, "html": html })
}

fn uri_encode_seg(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        let safe = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')');
        if safe {
            out.push(b as char);
        } else {
            let _ = write!(out, "%{b:02X}");
        }
    }
    out
}

pub fn preview_plan(active_target: Option<&Value>, view_mode: &str, reload_nonce: u64) -> Value {
    let Some(at) = active_target.filter(|v| v.is_object()) else {
        return json!({ "empty": true });
    };
    let kind = at.get("kind").and_then(Value::as_str).unwrap_or("");
    let path = at.get("path").and_then(Value::as_str).unwrap_or("");
    let id = at.get("id").and_then(Value::as_str).unwrap_or("");
    let ext_is = |ext_want: &str| {
        std::path::Path::new(path)
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case(ext_want))
    };
    let is_md = kind == "file" && ext_is("md");
    let is_pdf = kind == "file" && ext_is("pdf");
    let is_video = kind == "file" && (ext_is("mp4") || ext_is("webm") || ext_is("mov") || ext_is("gif"));
    let mode = if is_pdf || is_video {
        "preview"
    } else if is_md && view_mode == "preview" {
        "spec"
    } else {
        view_mode
    };
    let url = if mode == "preview" {
        if kind == "component" {
            format!("zenith://component/{}?v={reload_nonce}", uri_encode_seg(id))
        } else {
            let encoded = path.split('/').map(uri_encode_seg).collect::<Vec<_>>().join("/");
            format!("zenith://preview/{encoded}?v={reload_nonce}")
        }
    } else {
        String::new()
    };
    json!({
        "empty": false,
        "mode": mode,
        "isPdf": is_pdf,
        "isVideo": is_video,
        "url": url,
    })
}

pub fn audit_summary(r: &Value) -> Value {
    let kind = r.get("kind").and_then(Value::as_str).unwrap_or("");
    let ok = r.get("ok").and_then(Value::as_bool) == Some(true);
    let summary = if kind == "design-md" {
        if ok {
            format!("8/8 \u{00b7} {}B", r.get("bytes").and_then(Value::as_u64).unwrap_or(0))
        } else {
            let n = r.get("missingSections").and_then(Value::as_array).map_or(0, Vec::len);
            format!("{n} missing")
        }
    } else if kind == "remotion" {
        if ok {
            let n = r.get("compositions").and_then(Value::as_array).map_or(0, Vec::len);
            format!("OK \u{00b7} {n} comp(s)")
        } else {
            let n = r.get("errors").and_then(Value::as_array).map_or(0, Vec::len);
            format!("{n} error(s)")
        }
    } else if ok {
        let n = r.get("odIds").and_then(Value::as_array).map_or(0, Vec::len);
        format!("OK \u{00b7} {n} od-id")
    } else {
        let n = r.get("errors").and_then(Value::as_array).map_or(0, Vec::len);
        format!("{n} error(s)")
    };
    let mut parts: Vec<String> = r
        .get("errors")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|v| v.as_str().map(str::to_string))
        .collect();
    for w in r.get("warnings").and_then(Value::as_array).into_iter().flatten() {
        if let Some(s) = w.as_str() {
            parts.push(s.to_string());
        }
    }
    let title = if parts.is_empty() {
        "Passes OpenDesign rules".to_string()
    } else {
        parts.join(" | ")
    };
    json!({ "summary": summary, "title": title })
}

pub fn dispatch(op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "ui.ds.shell" => Ok(shell_html()),
        "ui.ds.components_html" => {
            let comps = p
                .get("components")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice);
            let cat = p.get("category").and_then(Value::as_str).unwrap_or("all");
            let active = p.get("activeId").and_then(Value::as_str).unwrap_or("");
            let tokens = p.get("tokensCss").and_then(Value::as_str).unwrap_or("");
            Ok(json!(components_html(comps, cat, active, tokens)))
        }
        "ui.ds.mysystems_html" => {
            let list = p
                .get("designs")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice);
            let edit = p.get("editing").filter(|v| v.is_object());
            Ok(my_systems_html(list, edit))
        }
        "ui.ds.spec_html" => {
            let content = p.get("content").and_then(Value::as_str).unwrap_or("");
            let mode = p.get("mode").and_then(Value::as_str).unwrap_or("spec");
            Ok(json!(spec_or_code_html(content, mode)))
        }
        "ui.ds.create_prompt" => {
            let name = p
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("Untitled Design System");
            let instr = p.get("instr").and_then(Value::as_str).unwrap_or("");
            let files: Vec<&str> = p
                .get("files")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            Ok(create_prompt(name, instr, &files))
        }
        "ui.ds.tweaks_parse" => Ok(parse_tweaks(p.get("source").and_then(Value::as_str).unwrap_or(""))),
        "ui.ds.tabs_spec" => {
            let empty = Vec::new();
            let hf = p.get("htmlFiles").and_then(Value::as_array).unwrap_or(&empty);
            let pf = p.get("pdfFiles").and_then(Value::as_array).unwrap_or(&empty);
            let vf = p.get("videoFiles").and_then(Value::as_array).unwrap_or(&empty);
            let df = p.get("designFiles").and_then(Value::as_array).unwrap_or(&empty);
            let at = p.get("activeTarget").filter(|v| v.is_object());
            Ok(tabs_spec(hf, pf, vf, df, at))
        }
        "ui.ds.preview_plan" => Ok(preview_plan(
            p.get("activeTarget").filter(|v| v.is_object()),
            p.get("viewMode").and_then(Value::as_str).unwrap_or("preview"),
            p.get("reloadNonce").and_then(Value::as_u64).unwrap_or(0),
        )),
        "ui.ds.audit_summary" => Ok(audit_summary(p.get("result").unwrap_or(&Value::Null))),
        "ui.ds.categories_html" => Ok(json!(categories_html(p.get("active").and_then(Value::as_str).unwrap_or("all")))),
        "ui.ds.create_files_html" => Ok(json!(create_files_html(p.get("files").and_then(Value::as_array).map_or(&[][..], Vec::as_slice)))),
        "ui.ds.default_target" => Ok(default_target_plan(p)),
        _ => Err(format!("unknown design-studio op: {op}")),
    }
}

fn categories_html(active: &str) -> String {
    let mut out = String::new();
    for (id, label) in CATEGORIES {
        let on = if *id == active { "true" } else { "false" };
        let _ = write!(
            out,
            "<button type=\"button\" class=\"ds-cb-cat\" data-cat=\"{id}\" aria-pressed=\"{on}\">{label}</button>"
        );
    }
    out
}

fn create_files_html(files: &[Value]) -> String {
    let mut out = String::new();
    for (idx, f) in files.iter().enumerate() {
        let name = f.get("name").and_then(Value::as_str).unwrap_or("");
        let _ = write!(
            out,
            "<span class=\"ds-file-chip\"><span>{}</span><button type=\"button\" data-rm=\"{idx}\" aria-label=\"Remove {}\">\u{2715}</button></span>",
            esc_html(name),
            esc_html(name),
        );
    }
    out
}

fn default_target_plan(p: &Value) -> Value {
    fn path_of(v: &Value) -> &str {
        v.get("path").and_then(Value::as_str).unwrap_or("")
    }
    let empty = Vec::new();
    let hf = p.get("htmlFiles").and_then(Value::as_array).unwrap_or(&empty);
    let pf = p.get("pdfFiles").and_then(Value::as_array).unwrap_or(&empty);
    let vf = p.get("videoFiles").and_then(Value::as_array).unwrap_or(&empty);
    let df = p.get("designFiles").and_then(Value::as_array).unwrap_or(&empty);
    let cur = p.get("activeTarget").filter(|v| v.is_object());
    if let Some(at) = cur {
        let kind = at.get("kind").and_then(Value::as_str).unwrap_or("");
        let path = path_of(at);
        if kind == "file"
            && !hf.iter().any(|f| path_of(f) == path)
            && !pf.iter().any(|f| path_of(f) == path)
            && !vf.iter().any(|f| path_of(f) == path)
            && !df.iter().any(|f| path_of(f) == path)
        {
            return json!({ "action": "clear" });
        }
        return json!({ "action": "keep" });
    }
    let pref = hf
        .iter()
        .find(|f| path_of(f).to_ascii_lowercase().ends_with("kit.html"))
        .or_else(|| hf.first())
        .or_else(|| vf.first())
        .or_else(|| pf.first())
        .or_else(|| df.iter().find(|f| path_of(f).to_ascii_lowercase().ends_with("design.md")));
    if let Some(f) = pref {
        json!({ "action": "open", "path": path_of(f) })
    } else {
        json!({ "action": "none" })
    }
}
