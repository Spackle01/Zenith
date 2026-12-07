//! Zenith Design Studio (Open `CoDesign` Engine) — WASM UI shell templates & HTML helpers.

use serde_json::{Value, json};
use std::collections::HashSet;
use std::fmt::Write as _;

use crate::md::inline::esc_html;

const SIDEBAR_HTML: &str = "\
    <div class=\"ds-sb-head\">\
      <div class=\"ds-sb-title-wrap\">\
        <span class=\"ds-sb-title\" id=\"dsWsName\">Design Workspace</span>\
        <span class=\"ds-sb-count\" id=\"dsFileCount\">0</span>\
      </div>\
      <button type=\"button\" class=\"ds-sb-btn\" id=\"dsNewProjBtn\" title=\"New workspace folder\">+ New</button>\
    </div>\
    <div class=\"ds-sb-actions\" aria-label=\"Design Studio views\">\
      <button type=\"button\" class=\"ds-sb-act\" id=\"dsActExamples\" aria-pressed=\"false\">\
        <svg width=\"13\" height=\"13\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linejoin=\"round\"><rect x=\"2\" y=\"2.5\" width=\"5\" height=\"5\" rx=\"1.1\"/><rect x=\"9\" y=\"2.5\" width=\"5\" height=\"5\" rx=\"1.1\"/><rect x=\"2\" y=\"9.5\" width=\"5\" height=\"4\" rx=\"1.1\"/><rect x=\"9\" y=\"9.5\" width=\"5\" height=\"4\" rx=\"1.1\"/></svg>\
        <span>Examples</span>\
      </button>\
      <button type=\"button\" class=\"ds-sb-act\" id=\"dsActBrands\" aria-pressed=\"false\">\
        <svg width=\"13\" height=\"13\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\"><circle cx=\"5.5\" cy=\"6\" r=\"3\"/><circle cx=\"10.5\" cy=\"6\" r=\"3\"/><circle cx=\"8\" cy=\"10.5\" r=\"3\"/></svg>\
        <span>Brands</span>\
      </button>\
      <button type=\"button\" class=\"ds-sb-act\" id=\"dsActMySystems\" aria-pressed=\"false\">\
        <svg width=\"13\" height=\"13\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linejoin=\"round\"><path d=\"M2.5 3.5h11v9h-11z\"/><path d=\"M2.5 6.8h11\"/></svg>\
        <span>My Systems</span>\
      </button>\
      <button type=\"button\" class=\"ds-sb-act\" id=\"dsActNewSys\" aria-pressed=\"false\">\
        <svg width=\"13\" height=\"13\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\"><path d=\"M8 3v10M3 8h10\"/></svg>\
        <span>New System</span>\
      </button>\
    </div>\
    <button type=\"button\" class=\"ds-dm-card\" id=\"dsDesignMdCard\" hidden>\
      <div class=\"ds-dm-top\"><span class=\"ds-dm-name\" id=\"dsDmName\">DESIGN.md</span><span class=\"ds-dm-badge\" id=\"dsDmBadge\">Valid</span></div>\
      <div class=\"ds-dm-swatches\" id=\"dsDmSwatches\"></div>\
    </button>\
    <div class=\"ds-sb-sec-lbl\"><span>Workspace Files</span><button type=\"button\" class=\"ds-sb-mini\" id=\"dsRefreshFilesBtn\" title=\"Refresh files\">\u{21bb}</button></div>\
    <div class=\"ds-file-scroll\" id=\"dsFileList\" aria-label=\"Workspace files\"></div>\
    <div class=\"ds-pins-tray\" id=\"dsPinsTray\" hidden>\
      <div class=\"ds-pins-head\">\
        <span class=\"ds-pins-title\">Comment Pins <b id=\"dsPinsCount\">0</b></span>\
        <button type=\"button\" class=\"ds-sb-mini\" id=\"dsPinsClearBtn\">Clear</button>\
      </div>\
      <div class=\"ds-pins-list\" id=\"dsPinsList\"></div>\
      <button type=\"button\" class=\"ds-pins-send\" id=\"dsPinsSendBtn\">Send Pins to Chat</button>\
    </div>";

const PREVIEW_PANE_HTML: &str = "\
    <div class=\"ds-mid-layer ds-mid-canvas\">\
      <div class=\"ds-pv-head\" id=\"dsPvHead\" hidden>\
        <div class=\"ds-pv-tabs\" id=\"dsPvTabs\" role=\"tablist\" aria-label=\"Workspace artifacts\"></div>\
        <div class=\"ds-pv-tools\" id=\"dsPvTools\">\
          <div class=\"ds-seg\" role=\"group\" aria-label=\"View mode\">\
            <button type=\"button\" class=\"ds-seg-btn\" id=\"dsModePreview\" aria-pressed=\"true\">Preview</button>\
            <button type=\"button\" class=\"ds-seg-btn\" id=\"dsModeCode\" aria-pressed=\"false\">Code</button>\
          </div>\
          <div class=\"ds-seg\" role=\"group\" aria-label=\"Viewport\">\
            <button type=\"button\" class=\"ds-seg-btn\" data-vp=\"desktop\" aria-pressed=\"true\" title=\"Desktop (100%)\">Desk</button>\
            <button type=\"button\" class=\"ds-seg-btn\" data-vp=\"tablet\" aria-pressed=\"false\" title=\"Tablet (768px)\">Tab</button>\
            <button type=\"button\" class=\"ds-seg-btn\" data-vp=\"mobile\" aria-pressed=\"false\" title=\"Mobile (390px)\">Mob</button>\
          </div>\
          <button type=\"button\" class=\"ds-pv-pill\" id=\"dsZoomBtn\" title=\"Cycle preview zoom\">100%</button>\
          <button type=\"button\" class=\"ds-pv-pill\" id=\"dsCommentBtn\" aria-pressed=\"false\" title=\"Comment Mode: click any element to pin feedback\">Comment</button>\
          <button type=\"button\" class=\"ds-pv-pill\" id=\"dsTweaksBtn\" aria-pressed=\"false\" title=\"Source-backed EDITMODE Tweaks\">Tweaks<span class=\"ds-pill-dot\" id=\"dsTweaksCount\" hidden></span></button>\
          <button type=\"button\" class=\"ds-pv-pill\" id=\"dsUiKitBtn\" title=\"Decompose artifact into a coding-agent UI Kit\">UI Kit</button>\
          <button type=\"button\" class=\"ds-pv-pill\" id=\"dsVerifyBtn\" title=\"Verify syntax, runtime, and layout\">Verify</button>\
          <div class=\"ds-export-wrap\">\
            <button type=\"button\" class=\"ds-pv-pill\" id=\"dsExportBtn\" aria-expanded=\"false\">Export</button>\
            <div class=\"ds-export-menu\" id=\"dsExportMenu\" hidden>\
              <button type=\"button\" data-fmt=\"html\">Standalone HTML</button>\
              <button type=\"button\" data-fmt=\"pdf\">PDF Document</button>\
              <button type=\"button\" data-fmt=\"png\">PNG Screenshot</button>\
              <button type=\"button\" data-fmt=\"zip\">Portable ZIP</button>\
              <button type=\"button\" data-fmt=\"markdown\">Markdown</button>\
            </div>\
          </div>\
          <button type=\"button\" class=\"ds-pv-icon\" id=\"dsReloadBtn\" title=\"Reload preview\">\u{21bb}</button>\
          <button type=\"button\" class=\"ds-pv-icon\" id=\"dsFullscreenBtn\" aria-pressed=\"false\" title=\"Fullscreen preview (Esc exits)\">\u{26f6}</button>\
        </div>\
      </div>\
      <div class=\"ds-pv-stage\" id=\"dsPvStage\">\
        <div class=\"ds-pv-empty\" id=\"dsPvEmpty\">\
          <h2>Design Studio</h2>\
          <p class=\"ds-pv-sub\">Prompt on the right for live React/JSX &amp; HTML prototypes with instant tweaks, comment pins, and exports.</p>\
          <div class=\"ds-pv-starters\">\
            <button type=\"button\" class=\"ds-pv-starter\" id=\"dsStartExamples\">Example Packs</button>\
            <button type=\"button\" class=\"ds-pv-starter\" id=\"dsStartBrands\">25 Brand Systems</button>\
            <button type=\"button\" class=\"ds-pv-starter\" id=\"dsStartNewSys\">Create DESIGN.md</button>\
            <button type=\"button\" class=\"ds-pv-starter\" id=\"dsStartMySys\">Your Design Systems</button>\
          </div>\
        </div>\
        <div class=\"ds-pv-canvas-scroll\" id=\"dsPvCanvasScroll\" hidden>\
          <div class=\"ds-pv-frame-wrap\" id=\"dsPvFrameWrap\" data-vp=\"desktop\">\
            <iframe class=\"ds-pv-iframe\" id=\"dsPvIframe\" title=\"Live Open CoDesign preview\" sandbox=\"allow-scripts allow-same-origin allow-forms\"></iframe>\
            <div class=\"ds-pin-layer\" id=\"dsPinLayer\"></div>\
            <div class=\"ds-pin-popover\" id=\"dsPinPopover\" hidden>\
              <div class=\"ds-pin-pop-head\"><span id=\"dsPinPopTag\">element</span><button type=\"button\" id=\"dsPinPopClose\">\u{2715}</button></div>\
              <textarea id=\"dsPinPopInput\" rows=\"2\" placeholder=\"Leave a note for this element...\"></textarea>\
              <div class=\"ds-pin-pop-foot\"><button type=\"button\" class=\"ds-btn-soft ds-sm\" id=\"dsPinPopCancel\">Cancel</button><button type=\"button\" class=\"ds-btn-primary ds-sm\" id=\"dsPinPopAdd\">Add Pin</button></div>\
            </div>\
          </div>\
        </div>\
        <div class=\"ds-pv-doc\" id=\"dsPvDoc\" hidden></div>\
        <div class=\"ds-err-banner\" id=\"dsErrBanner\" hidden>\
          <span class=\"ds-err-txt\" id=\"dsErrTxt\"></span>\
          <button type=\"button\" class=\"ds-err-fix\" id=\"dsErrFixBtn\">Fix with AI</button>\
          <button type=\"button\" class=\"ds-err-x\" id=\"dsErrCloseBtn\">\u{2715}</button>\
        </div>\
        <aside class=\"ds-tweaks-drawer\" id=\"dsTweaksDrawer\" hidden aria-label=\"Source-backed Tweaks\">\
          <div class=\"ds-tw-head\">\
            <span class=\"ds-tw-title\">Tweaks</span>\
            <button type=\"button\" class=\"ds-sb-mini\" id=\"dsTwCloseBtn\">\u{2715}</button>\
          </div>\
          <div class=\"ds-tw-body\" id=\"dsTwBody\"></div>\
          <div class=\"ds-tw-foot\" id=\"dsTwFoot\" hidden>\
            <button type=\"button\" class=\"ds-btn-soft ds-sm\" id=\"dsTwResetBtn\">Reset</button>\
            <button type=\"button\" class=\"ds-btn-primary ds-sm\" id=\"dsTwSaveBtn\">Save to Source</button>\
          </div>\
        </aside>\
        <div class=\"ds-toast\" id=\"dsToast\" hidden></div>\
      </div>\
    </div>\
    <div class=\"ds-mid-layer ds-mid-examples\" id=\"dsExamplesView\" aria-hidden=\"true\">\
      <div class=\"ds-mid-head\">\
        <div class=\"ds-mid-head-l\">\
          <button type=\"button\" class=\"ds-pv-pill\" id=\"dsExBackBtn\">Canvas</button>\
          <span class=\"ds-mid-title\">Example Starter Packs</span>\
        </div>\
      </div>\
      <div class=\"ds-mid-body\" id=\"dsExBody\"></div>\
    </div>\
    <div class=\"ds-mid-layer ds-mid-brands\" id=\"dsBrandsView\" aria-hidden=\"true\">\
      <div class=\"ds-mid-head\">\
        <div class=\"ds-mid-head-l\">\
          <button type=\"button\" class=\"ds-pv-pill\" id=\"dsBrBackBtn\">Canvas</button>\
          <span class=\"ds-mid-title\">Brand DESIGN.md References</span>\
        </div>\
        <input type=\"search\" class=\"ds-search-in\" id=\"dsBrSearch\" placeholder=\"Filter 25 brands...\" autocomplete=\"off\">\
      </div>\
      <div class=\"ds-mid-body\" id=\"dsBrBody\"></div>\
    </div>\
    <div class=\"ds-mid-layer ds-mid-mysys\" id=\"dsMySystemsView\" aria-hidden=\"true\">\
      <div class=\"ds-mid-head\">\
        <div class=\"ds-mid-head-l\">\
          <button type=\"button\" class=\"ds-pv-pill\" id=\"dsMsBackBtn\">Canvas</button>\
          <span class=\"ds-mid-title\" id=\"dsMsTitle\">Your Design Systems</span>\
        </div>\
        <button type=\"button\" class=\"ds-pv-pill\" id=\"dsMsNewBtn\">+ New System</button>\
      </div>\
      <div class=\"ds-mid-body\" id=\"dsMsBody\"></div>\
    </div>\
    <div class=\"ds-mid-layer ds-mid-create\" id=\"dsCreateView\" aria-hidden=\"true\">\
      <div class=\"ds-mid-head\">\
        <div class=\"ds-mid-head-l\">\
          <button type=\"button\" class=\"ds-pv-pill\" id=\"dsCsBackBtn\">Canvas</button>\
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
            <label class=\"ds-field-label\">Reference files</label>\
            <div class=\"ds-dropzone\" id=\"dsCsDrop\" tabindex=\"0\" role=\"button\" aria-label=\"Drop reference files or click to select\">\
              <span class=\"ds-zone-txt ds-dropzone-lbl\">Drop reference screenshots or CSS/JSON tokens here</span>\
              <div class=\"ds-file-chips\" id=\"dsCsFiles\" hidden></div>\
            </div>\
            <input type=\"file\" id=\"dsCsFilePick\" multiple hidden>\
          </div>\
          <div class=\"ds-field\">\
            <label class=\"ds-field-label\" for=\"dsCsInstructions\">Direction &amp; rules</label>\
            <textarea class=\"ds-textarea\" id=\"dsCsInstructions\" placeholder=\"Colors, typography, spacing, surfaces, components, or tone...\"></textarea>\
          </div>\
          <div class=\"ds-field\">\
            <label class=\"ds-field-label\">Workspace folder</label>\
            <div class=\"ds-folder-row\">\
              <span class=\"ds-folder-val\" id=\"dsCsFolderVal\">Auto-create folder on start</span>\
              <div class=\"ds-folder-btns\">\
                <button type=\"button\" class=\"ds-btn-soft ds-folder-btn\" id=\"dsCsNewFolder\">New folder</button>\
                <button type=\"button\" class=\"ds-btn-soft ds-folder-btn\" id=\"dsCsPickFolder\">Choose folder</button>\
              </div>\
            </div>\
          </div>\
          <div class=\"ds-form-actions\">\
            <button type=\"submit\" class=\"ds-btn-primary\" id=\"dsCsStartBtn\">Create DESIGN.md + Showcase</button>\
            <button type=\"button\" class=\"ds-btn-soft\" id=\"dsCsCancelBtn\">Cancel</button>\
          </div>\
        </form>\
      </div>\
    </div>";

pub fn shell_html() -> Value {
    json!({
        "compBoard": SIDEBAR_HTML,
        "previewPane": PREVIEW_PANE_HTML
    })
}

fn edit_system_html(d: &Value) -> Value {
    let name = d.get("name").and_then(Value::as_str).unwrap_or("");
    let style = d.get("style").and_then(Value::as_str).unwrap_or("");
    let desc = d.get("description").and_then(Value::as_str).unwrap_or("");
    let guide = d.get("guide").and_then(Value::as_str).unwrap_or("");
    let img = d.get("image").and_then(Value::as_str).unwrap_or("");
    let colors = d.get("colors").and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", "))
        .unwrap_or_default();
    let fonts = d.get("fonts").and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", "))
        .unwrap_or_default();
    let cov = if img.is_empty() {
        String::new()
    } else {
        format!("<div class=\"ds-edit-cover\"><img src=\"{}\" alt=\"{}\"></div>", esc_html(img), esc_html(name))
    };
    let html = format!(
        "<div class=\"ds-form-wrap\">{cov}\
           <div class=\"ds-form-row2\">\
             <div class=\"ds-field\"><label class=\"ds-field-label\" for=\"dsEditName\">Name</label><input type=\"text\" class=\"ds-input\" id=\"dsEditName\" value=\"{}\"></div>\
             <div class=\"ds-field\"><label class=\"ds-field-label\" for=\"dsEditStyle\">Style</label><input type=\"text\" class=\"ds-input\" id=\"dsEditStyle\" value=\"{}\"></div>\
           </div>\
           <div class=\"ds-field\"><label class=\"ds-field-label\" for=\"dsEditDesc\">Description</label><input type=\"text\" class=\"ds-input\" id=\"dsEditDesc\" value=\"{}\"></div>\
           <div class=\"ds-form-row2\">\
             <div class=\"ds-field\"><label class=\"ds-field-label\" for=\"dsEditColors\">Colors</label><input type=\"text\" class=\"ds-input\" id=\"dsEditColors\" value=\"{}\"></div>\
             <div class=\"ds-field\"><label class=\"ds-field-label\" for=\"dsEditFonts\">Fonts</label><input type=\"text\" class=\"ds-input\" id=\"dsEditFonts\" value=\"{}\"></div>\
           </div>\
           <div class=\"ds-field\"><label class=\"ds-field-label\" for=\"dsEditGuide\">Style guide</label><textarea class=\"ds-textarea mono\" id=\"dsEditGuide\">{}</textarea></div>\
           <div class=\"ds-form-actions\">\
             <button type=\"button\" class=\"ds-btn-primary\" id=\"dsEditOpenBtn\">Open System</button>\
             <button type=\"button\" class=\"ds-btn-soft\" id=\"dsEditSaveBtn\">Save Changes</button>\
             <button type=\"button\" class=\"ds-btn-soft\" id=\"dsEditAiBtn\">Edit with AI</button>\
             <button type=\"button\" class=\"ds-btn-soft\" id=\"dsEditAllBtn\">All Systems</button>\
             <button type=\"button\" class=\"ds-btn-danger\" id=\"dsEditDelBtn\">Delete</button>\
           </div>\
         </div>",
        esc_html(name), esc_html(style), esc_html(desc), esc_html(&colors), esc_html(&fonts), esc_html(guide),
    );
    json!({ "title": if name.is_empty() { "Edit Design System" } else { name }, "html": html })
}

pub fn my_systems_html(custom_designs: &[Value], editing: Option<&Value>) -> Value {
    if let Some(d) = editing {
        return edit_system_html(d);
    }
    if custom_designs.is_empty() {
        return json!({
            "title": "Your Design Systems",
            "html": "<div class=\"ds-mysys-empty\"><h3>No saved design systems yet</h3><button type=\"button\" class=\"ds-btn-primary\" id=\"dsMsEmptyNewBtn\">Create Design System</button></div>"
        });
    }
    let mut cards = String::from("<div class=\"ds-mysys-grid\">");
    for d in custom_designs {
        let id = d.get("id").and_then(Value::as_str).unwrap_or("");
        let name = d.get("name").and_then(Value::as_str).unwrap_or("");
        let style = d.get("style").and_then(Value::as_str).unwrap_or("Custom");
        let image = d.get("image").and_then(Value::as_str).unwrap_or("");
        let active = d.get("isActive").and_then(Value::as_bool).unwrap_or(false);
        let ws_only = d.get("workspaceOnly").and_then(Value::as_bool).unwrap_or(false);
        let proj = d.get("projectName").and_then(Value::as_str).unwrap_or("Standalone");
        let colors: Vec<&str> = d.get("colors").and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        let cov = if image.is_empty() {
            let sw_cols: Vec<&str> = if colors.is_empty() { vec!["#111111", "#f4f4f4"] } else { colors.iter().copied().take(5).collect() };
            let mut bands = String::new();
            for h in sw_cols { let _ = write!(bands, "<span style=\"background:{}\"></span>", esc_html(h)); }
            format!("<div class=\"ds-mysys-cover\"><div class=\"ds-mysys-swatches\">{bands}</div></div>")
        } else {
            format!("<div class=\"ds-mysys-cover\"><img src=\"{}\" alt=\"\"></div>", esc_html(image))
        };
        let mut dots = String::new();
        for h in colors.iter().take(6) { let _ = write!(dots, "<i style=\"background:{}\"></i>", esc_html(h)); }
        let edit_btn = if ws_only { "" } else { "<button type=\"button\" class=\"ds-mysys-edit\" data-act=\"edit\">Edit</button>" };
        let _ = write!(
            cards,
            "<div class=\"ds-mysys-card\" data-custom-design=\"{}\"{}>{cov}\
               <div class=\"ds-mysys-row\"><span class=\"ds-mysys-name\">{}</span><span class=\"ds-mysys-style\">{}</span></div>\
               <div class=\"ds-mysys-meta\"><div class=\"ds-mysys-dots\">{dots}</div><span class=\"ds-mysys-folder\">{}</span></div>\
               <div class=\"ds-mysys-foot\"><button type=\"button\" class=\"ds-mysys-open\" data-open-system=\"{}\">{}</button>{edit_btn}</div>\
             </div>",
            esc_html(id), if active { " data-active=\"1\"" } else { "" },
            esc_html(name), esc_html(if active { "Active" } else { style }),
            esc_html(proj), esc_html(id), if active { "Resume" } else { "Open" },
        );
    }
    cards.push_str("</div>");
    json!({ "title": "Your Design Systems", "html": cards })
}

pub fn spec_or_code_html(content: &str, view_mode: &str) -> String {
    let mut swatches = String::new();
    if view_mode == "spec" || view_mode == "code" {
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
                if seen.insert(low.clone()) { list.push(low); }
                i += 7;
                continue;
            }
            i += 1;
        }
        if !list.is_empty() {
            swatches.push_str("<div class=\"ds-pv-spec-swatches\">");
            for h in list { let _ = write!(swatches, "<span class=\"ds-pv-sw\"><i style=\"background:{h}\"></i>{h}</span>"); }
            swatches.push_str("</div>");
        }
    }
    format!("{swatches}<pre class=\"ds-pv-pre\">{}</pre>", esc_html(content))
}

pub fn create_prompt(sys_name: &str, custom_instr: &str, file_names: &[&str]) -> Value {
    let shown = if custom_instr.is_empty() {
        format!("/design-system create \"{sys_name}\"")
    } else {
        format!("/design-system create \"{sys_name}\" \u{2014} {custom_instr}")
    };
    let mut lines = vec![
        format!("Create a complete Google-compatible DESIGN.md and interactive React showcase (`App.jsx`) for the design system \"{sys_name}\"."),
        if custom_instr.is_empty() {
            "Invent a cohesive, purposeful visual identity suited to the name and brief.".to_string()
        } else {
            format!("User direction:\n{custom_instr}")
        },
    ];
    if !file_names.is_empty() {
        lines.push(format!("Inspect all attached reference files first ({}) and extract real colors, typography, and spacing.", file_names.join(", ")));
    }
    lines.extend([
        String::new(),
        "Steps:".to_string(),
        "1. Load `skill({ name: \"design-system-baton\" })` and `skill({ name: \"craft-polish\" })`.".to_string(),
        "2. Write a valid Google `DESIGN.md` with YAML frontmatter (`version: alpha`, `name`, `colors`, `typography`, `rounded`, `spacing`, `components`) and ordered sections (`## Overview`, `## Colors`, `## Typography`, `## Layout`, `## Components`, `## Do's and Don'ts`).".to_string(),
        "3. Build an interactive showcase in `App.jsx` with `TWEAK_DEFAULTS` (`/*EDITMODE-BEGIN*/.../*EDITMODE-END*/`) and `TWEAK_SCHEMA` (`/*TWEAK-SCHEMA-BEGIN*/.../*TWEAK-SCHEMA-END*/`) exposing 3-5 consequential design tokens.".to_string(),
        "4. Self-check via `preview({ path: \"App.jsx\" })` and finish via `done({ path: \"App.jsx\" })`.".to_string(),
    ]);
    json!({ "shown": shown, "prompt": lines.join("\n") })
}

fn create_files_html(files: &[Value]) -> String {
    let mut out = String::new();
    for (idx, f) in files.iter().enumerate() {
        let name = f.get("name").and_then(Value::as_str).unwrap_or("");
        let _ = write!(
            out,
            "<span class=\"ds-file-chip\"><span>{}</span><button type=\"button\" data-rm=\"{idx}\" aria-label=\"Remove {}\">\u{2715}</button></span>",
            esc_html(name), esc_html(name),
        );
    }
    out
}

pub fn dispatch(op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "ui.ds.shell" => Ok(shell_html()),
        "ui.ds.mysystems_html" => {
            let list = p.get("designs").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
            let edit = p.get("editing").filter(|v| v.is_object());
            Ok(my_systems_html(list, edit))
        }
        "ui.ds.spec_html" => {
            let content = p.get("content").and_then(Value::as_str).unwrap_or("");
            let mode = p.get("mode").and_then(Value::as_str).unwrap_or("code");
            Ok(json!(spec_or_code_html(content, mode)))
        }
        "ui.ds.create_prompt" => {
            let name = p.get("name").and_then(Value::as_str).unwrap_or("Untitled Design System");
            let instr = p.get("instr").and_then(Value::as_str).unwrap_or("");
            let files: Vec<&str> = p.get("files").and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
            Ok(create_prompt(name, instr, &files))
        }
        "ui.ds.create_files_html" => Ok(json!(create_files_html(p.get("files").and_then(Value::as_array).map_or(&[][..], Vec::as_slice)))),
        _ => Err(format!("unknown design-studio op: {op}")),
    }
}
