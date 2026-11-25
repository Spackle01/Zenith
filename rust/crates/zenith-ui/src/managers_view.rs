//! Manager Studio UI HTML builders, cubic bezier wiring math, viewport fit, and placement geometry.

use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;

use crate::md::inline::esc_html;

const ICON_CLOSE: &str = "<svg width=\"13\" height=\"13\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.35\" stroke-linecap=\"round\"><path d=\"M4 4l8 8M12 4l-8 8\"/></svg>";
const ICON_CHEV: &str = "<svg width=\"11\" height=\"11\" viewBox=\"0 0 12 12\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4.2 2.6 7.8 6l-3.6 3.4\"/></svg>";
const ICON_CHEV_SEC: &str = "<svg class=\"mgr-sec-chev\" width=\"11\" height=\"11\" viewBox=\"0 0 12 12\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4.2 2.6 7.8 6l-3.6 3.4\"/></svg>";
const ICON_BACK: &str = "<svg width=\"12\" height=\"12\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M10 3.5 5.5 8 10 12.5\"/></svg>";
const ICON_GRIP: &str = "<svg width=\"10\" height=\"14\" viewBox=\"0 0 10 14\" fill=\"currentColor\"><circle cx=\"3\" cy=\"3\" r=\"1\"/><circle cx=\"7\" cy=\"3\" r=\"1\"/><circle cx=\"3\" cy=\"7\" r=\"1\"/><circle cx=\"7\" cy=\"7\" r=\"1\"/><circle cx=\"3\" cy=\"11\" r=\"1\"/><circle cx=\"7\" cy=\"11\" r=\"1\"/></svg>";
const ICON_EDIT: &str = "<svg width=\"11\" height=\"11\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M11.5 2.5a1.5 1.5 0 0 1 2.1 2.1L6 12.2l-3 .8.8-3z\"/></svg>";
const ICON_PLUS: &str = "<svg width=\"12\" height=\"12\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\"><path d=\"M8 3.2v9.6M3.2 8h9.6\"/></svg>";

fn str_field<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or("")
}

fn bool_field(v: &Value, key: &str) -> bool {
    v.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn num_field(v: &Value, key: &str, default: f64) -> f64 {
    v.get(key).and_then(Value::as_f64).unwrap_or(default)
}

fn round_i64(v: f64) -> i64 {
    #[allow(clippy::cast_possible_truncation)]
    let out = v.round() as i64;
    out
}

pub fn shell() -> Value {
    let html = format!(
        "<div class=\"mgr-view mgr-list-view\">\
           <div class=\"mgr-head\">\
             <span class=\"mgr-title\">Managers</span>\
             <input type=\"search\" class=\"mgr-search\" id=\"mgrSearch\" placeholder=\"Search managers…\" autocomplete=\"off\" spellcheck=\"false\" aria-label=\"Search managers\">\
             <span class=\"mgr-spacer\"></span>\
             <button type=\"button\" class=\"mgr-pill\" id=\"mgrBtnSec\">{ICON_PLUS}<span>Section</span></button>\
             <button type=\"button\" class=\"mgr-pill primary\" id=\"mgrBtnNew\">{ICON_PLUS}<span>New Manager</span></button>\
             <button type=\"button\" class=\"mgr-close\" id=\"mgrClose\" aria-label=\"Close managers\">{ICON_CLOSE}</button>\
           </div>\
           <div class=\"mgr-inline-bar\" id=\"mgrSecBar\">\
             <div class=\"mgr-inline-bar-in\">\
               <form class=\"mgr-creator\" id=\"mgrSecForm\">\
                 <div class=\"mgr-creator-row\">\
                   <input type=\"text\" class=\"mgr-input\" id=\"mgrSecInput\" placeholder=\"Section name (e.g. Security &amp; Ops)\" maxlength=\"60\" style=\"flex:1\">\
                   <button type=\"submit\" class=\"mgr-pill primary\">Create section</button>\
                   <button type=\"button\" class=\"mgr-pill\" id=\"mgrSecCancel\">Cancel</button>\
                 </div>\
               </form>\
             </div>\
           </div>\
           <div class=\"mgr-inline-bar\" id=\"mgrNewBar\">\
             <div class=\"mgr-inline-bar-in\">\
               <form class=\"mgr-creator\" id=\"mgrNewForm\">\
                 <div class=\"mgr-creator-row\">\
                   <input type=\"text\" class=\"mgr-input\" id=\"mgrNewTitle\" placeholder=\"Manager name (e.g. API Architect)\" maxlength=\"80\" style=\"flex:1;min-width:160px\">\
                   <select class=\"mgr-select\" id=\"mgrNewSection\" style=\"width:170px\" aria-label=\"Section\"></select>\
                 </div>\
                 <input type=\"text\" class=\"mgr-input\" id=\"mgrNewUse\" placeholder=\"Short instruction for main AI: when should the main AI pick this manager?\" maxlength=\"320\">\
                 <textarea class=\"mgr-textarea\" id=\"mgrNewPrompt\" placeholder=\"System prompt (optional — you can wire prompts, skills, files, and folders visually next)\" rows=\"2\"></textarea>\
                 <div class=\"mgr-creator-row\" style=\"justify-content:flex-end\">\
                   <button type=\"button\" class=\"mgr-pill\" id=\"mgrNewCancel\">Cancel</button>\
                   <button type=\"submit\" class=\"mgr-pill primary\">Create &amp; Engineer</button>\
                 </div>\
               </form>\
             </div>\
           </div>\
           <div class=\"mgr-list-scroll\" id=\"mgrListScroll\"></div>\
         </div>\
         <div class=\"mgr-view mgr-studio-view\">\
           <div class=\"mgr-studio-head\">\
             <button type=\"button\" class=\"mgr-pill\" id=\"mgrBack\">{ICON_BACK}<span>Managers</span></button>\
             <input type=\"text\" class=\"mgr-title-edit\" id=\"mgrEditTitle\" aria-label=\"Manager name\" spellcheck=\"false\">\
             <span class=\"mgr-save-state\" id=\"mgrSaveState\">Saved</span>\
             <span class=\"mgr-spacer\"></span>\
             <button type=\"button\" class=\"mgr-pill primary\" id=\"mgrCreateBtn\" aria-haspopup=\"menu\" aria-expanded=\"false\">{ICON_PLUS}<span>Create</span></button>\
             <button type=\"button\" class=\"mgr-pill\" id=\"mgrTogglePal\">Skills</button>\
             <button type=\"button\" class=\"mgr-pill\" id=\"mgrFit\">Fit</button>\
             <button type=\"button\" class=\"mgr-pill danger\" id=\"mgrDeleteBtn\">Delete</button>\
             <button type=\"button\" class=\"mgr-close\" id=\"mgrStudioClose\" aria-label=\"Close managers\">{ICON_CLOSE}</button>\
           </div>\
           <div class=\"mgr-studio-body\">\
             <div class=\"mgr-canvas-wrap\" id=\"mgrCanvasWrap\" tabindex=\"0\">\
               <div class=\"mgr-world\" id=\"mgrWorld\">\
                 <div class=\"mgr-spaces\" id=\"mgrSpaces\"></div>\
                 <svg class=\"mgr-wires\" id=\"mgrWires\"></svg>\
                 <div class=\"mgr-nodes\" id=\"mgrNodes\"></div>\
               </div>\
               <div class=\"mgr-hint\" id=\"mgrHint\">Drag nodes or spaces · Drag port to port to connect · Right-click to create · Wheel to zoom</div>\
             </div>\
             <aside class=\"mgr-palette\" id=\"mgrPalette\" hidden>\
               <div class=\"mgr-pal-head\">\
                 <input type=\"search\" class=\"mgr-input\" id=\"mgrPalSearch\" placeholder=\"Filter skills…\" spellcheck=\"false\" autocomplete=\"off\">\
               </div>\
               <div class=\"mgr-pal-list\" id=\"mgrPalList\"></div>\
             </aside>\
             <div class=\"mgr-ctx-menu\" id=\"mgrCtxMenu\" role=\"menu\" aria-label=\"Create in manager studio\" hidden>\
               <div class=\"mgr-ctx-list\" id=\"mgrCtxList\">\
                 <button type=\"button\" class=\"mgr-ctx-row\" data-act=\"prompt\" role=\"menuitem\"><span class=\"mgr-ctx-name\">Prompt</span><span class=\"mgr-ctx-desc\">Instructions node</span></button>\
                 <button type=\"button\" class=\"mgr-ctx-row\" data-act=\"skill\" role=\"menuitem\"><span class=\"mgr-ctx-name\">Skill</span><span class=\"mgr-ctx-desc\">Capability node</span></button>\
                 <button type=\"button\" class=\"mgr-ctx-row\" data-act=\"subskill\" role=\"menuitem\"><span class=\"mgr-ctx-name\">Sub Skill</span><span class=\"mgr-ctx-desc\">Read when triggered</span></button>\
                 <button type=\"button\" class=\"mgr-ctx-row\" data-act=\"new-file\" role=\"menuitem\"><span class=\"mgr-ctx-name\">New File</span><span class=\"mgr-ctx-desc\">Create file &amp; attach</span></button>\
                 <button type=\"button\" class=\"mgr-ctx-row\" data-act=\"pick-file\" role=\"menuitem\"><span class=\"mgr-ctx-name\">Add File</span><span class=\"mgr-ctx-desc\">Browse existing file</span></button>\
                 <button type=\"button\" class=\"mgr-ctx-row\" data-act=\"folder\" role=\"menuitem\"><span class=\"mgr-ctx-name\">Add Folder</span><span class=\"mgr-ctx-desc\">Attach directory</span></button>\
                 <button type=\"button\" class=\"mgr-ctx-row\" data-act=\"space\" role=\"menuitem\"><span class=\"mgr-ctx-name\">Space</span><span class=\"mgr-ctx-desc\">Group nodes</span></button>\
               </div>\
               <form class=\"mgr-ctx-newfile\" id=\"mgrCtxNewFile\" hidden>\
                 <label class=\"mgr-fld-lbl\" for=\"mgrCtxFileName\">Create file</label>\
                 <input type=\"text\" class=\"mgr-input\" id=\"mgrCtxFileName\" placeholder=\"notes.md\" maxlength=\"80\" spellcheck=\"false\" autocomplete=\"off\">\
                 <textarea class=\"mgr-textarea\" id=\"mgrCtxFileBody\" rows=\"3\" placeholder=\"File contents (optional)…\"></textarea>\
                 <div class=\"mgr-creator-row\" style=\"justify-content:flex-end\">\
                   <button type=\"button\" class=\"mgr-pill\" id=\"mgrCtxFileBack\">Back</button>\
                   <button type=\"submit\" class=\"mgr-pill primary\" id=\"mgrCtxFileSubmit\">Create File</button>\
                 </div>\
               </form>\
             </div>\
           </div>\
         </div>"
    );
    json!({
        "html": html,
        "icons": {
            "close": ICON_CLOSE,
            "chev": ICON_CHEV,
            "back": ICON_BACK,
            "grip": ICON_GRIP,
            "edit": ICON_EDIT,
            "plus": ICON_PLUS
        }
    })
}

pub fn list_html(p: &Value) -> Value {
    let sections = p
        .get("sections")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let managers = p
        .get("managers")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let q = str_field(p, "query").trim().to_lowercase();

    let mut by_id: HashMap<&str, &Value> = HashMap::with_capacity(managers.len());
    for m in managers {
        let id = str_field(m, "id");
        if !id.is_empty() {
            by_id.insert(id, m);
        }
    }

    let mut options_html = String::new();
    let mut default_section = String::new();
    for sec in sections {
        let sid = str_field(sec, "id");
        let stitle = str_field(sec, "title");
        if sid == "sec-custom" {
            default_section = "sec-custom".to_string();
        }
        let _ = write!(
            options_html,
            "<option value=\"{}\">{}</option>",
            esc_html(sid),
            esc_html(stitle)
        );
    }

    let mut list_html = String::new();
    for sec in sections {
        let sid = str_field(sec, "id");
        let stitle = str_field(sec, "title");
        let custom = bool_field(sec, "custom");
        let collapsed = bool_field(sec, "collapsed");
        let items = sec
            .get("items")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice);

        let matching: Vec<&Value> = items
            .iter()
            .filter_map(|idv| idv.as_str().and_then(|id| by_id.get(id).copied()))
            .filter(|m| {
                if q.is_empty() {
                    return true;
                }
                let id = str_field(m, "id");
                let title = str_field(m, "title").to_lowercase();
                let use_s = str_field(m, "use").to_lowercase();
                title.contains(&q) || id.contains(&q) || use_s.contains(&q)
            })
            .collect();

        if !q.is_empty() && matching.is_empty() {
            continue;
        }

        let open_attr = if !q.is_empty() || !collapsed {
            " data-open=\"1\""
        } else {
            ""
        };
        let del_btn = if custom {
            format!(
                "<button type=\"button\" class=\"mgr-sec-act mgr-sec-del\" title=\"Delete section\" aria-label=\"Delete section\">{ICON_CLOSE}</button>"
            )
        } else {
            String::new()
        };

        let _ = write!(
            list_html,
            "<div class=\"mgr-sec\" data-sec-id=\"{}\"{open_attr}>\
               <div class=\"mgr-sec-head\">\
                 {ICON_CHEV_SEC}\
                 <span class=\"mgr-sec-title\">{}</span>\
                 <span class=\"mgr-sec-count\">{}</span>\
                 <button type=\"button\" class=\"mgr-sec-act mgr-sec-ren\" title=\"Rename section\" aria-label=\"Rename section\">{ICON_EDIT}</button>\
                 {del_btn}\
               </div>\
               <div class=\"mgr-sec-body\"><div class=\"mgr-sec-fold\"><div class=\"mgr-cards\">",
            esc_html(sid),
            esc_html(stitle),
            matching.len()
        );

        if matching.is_empty() {
            list_html.push_str("<div class=\"mgr-cards-empty\">Drag a manager here</div>");
        } else {
            for m in matching {
                append_manager_card(&mut list_html, m);
            }
        }
        list_html.push_str("</div></div></div></div>");
    }

    json!({
        "list_html": list_html,
        "options_html": options_html,
        "default_section": default_section
    })
}

fn append_manager_card(out: &mut String, m: &Value) {
    let id = str_field(m, "id");
    let title = str_field(m, "title");
    let use_text = {
        let u = str_field(m, "use");
        if u.is_empty() {
            "No selection instruction set yet."
        } else {
            u
        }
    };
    let built_in = bool_field(m, "builtIn");
    let customized = bool_field(m, "customized");
    let badge_text = if customized {
        "Edited"
    } else if built_in {
        "Built-in"
    } else {
        "Custom"
    };
    let badge_cls = if !built_in || customized {
        "mgr-tag custom"
    } else {
        "mgr-tag"
    };
    let skills_len = m
        .get("skills")
        .and_then(Value::as_array)
        .map_or(0, Vec::len);
    let files_cnt = m.get("filesCount").and_then(Value::as_u64).unwrap_or(0);
    let nodes_cnt = m.get("nodesCount").and_then(Value::as_u64).unwrap_or(0);
    let files_chip = if files_cnt > 0 {
        format!(
            "<span class=\"mgr-chip\">{files_cnt} file{}</span>",
            if files_cnt == 1 { "" } else { "s" }
        )
    } else {
        String::new()
    };

    let _ = write!(
        out,
        "<div class=\"mgr-card\" draggable=\"true\" data-id=\"{eid}\">\
           <span class=\"mgr-grip\" aria-hidden=\"true\">{ICON_GRIP}</span>\
           <div class=\"mgr-card-main\">\
             <div class=\"mgr-card-top\">\
               <span class=\"mgr-card-name\">{etitle}</span>\
               <span class=\"{badge_cls}\">{badge_text}</span>\
               <span class=\"mgr-tag\">{eid}</span>\
             </div>\
             <div class=\"mgr-card-use\">{euse}</div>\
             <div class=\"mgr-card-meta\">\
               <span class=\"mgr-chip\">{skills_len} skill{ss}</span>\
               {files_chip}\
               <span class=\"mgr-chip\">{nodes_cnt} nodes</span>\
             </div>\
           </div>\
         </div>",
        eid = esc_html(id),
        etitle = esc_html(title),
        euse = esc_html(use_text),
        ss = if skills_len == 1 { "" } else { "s" }
    );
}

pub fn palette_html(p: &Value) -> Value {
    let skills = p
        .get("skills")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let q = str_field(p, "query").trim().to_lowercase();
    let mut html = String::new();
    for sk in skills {
        let id = str_field(sk, "id");
        let title = str_field(sk, "title");
        let use_s = str_field(sk, "use");
        if !q.is_empty()
            && !id.contains(&q)
            && !title.to_lowercase().contains(&q)
            && !use_s.to_lowercase().contains(&q)
        {
            continue;
        }
        let label = format!("{title} · {id}");
        let _ = write!(
            html,
            "<button type=\"button\" class=\"mgr-pal-item\" draggable=\"true\" data-skill-id=\"{}\">\
               <span class=\"mgr-pal-name\">{}</span>\
               <span class=\"mgr-pal-use\">{}</span>\
             </button>",
            esc_html(id),
            esc_html(&label),
            esc_html(use_s)
        );
    }
    json!({ "html": html })
}

fn port_row_html(out: &mut String, node_id: &str, dir: &str, port_name: &str, label: &str) {
    let tip = format!(
        "{}{label}",
        if dir == "in" {
            "Connect to "
        } else {
            "Drag from "
        }
    );
    let _ = write!(
        out,
        "<div class=\"mgr-port-row {dir}\">\
           <button type=\"button\" class=\"mgr-port\" data-node=\"{}\" data-dir=\"{dir}\" data-port=\"{}\" title=\"{}\"></button>\
           <span class=\"mgr-port-lbl\">{}</span>\
         </div>",
        esc_html(node_id),
        esc_html(port_name),
        esc_html(&tip),
        esc_html(label)
    );
}

fn append_node_card(out: &mut String, node: &Value, edges: &[Value], active_id: &str) {
    let nid = str_field(node, "id");
    let ntype = str_field(node, "type");
    let open = bool_field(node, "_open");
    let x = round_i64(num_field(node, "x", 0.0));
    let y = round_i64(num_field(node, "y", 0.0));
    let w = node.get("w").and_then(Value::as_f64);
    let h = node.get("h").and_then(Value::as_f64);

    let mut style = format!("left:{x}px;top:{y}px;");
    if let Some(wv) = w.filter(|&v| v > 0.0) {
        let _ = write!(style, "width:{}px;", round_i64(wv));
    }
    if let Some(hv) = h.filter(|&v| v > 0.0) {
        let _ = write!(style, "min-height:{}px;", round_i64(hv));
    }

    let open_attr = if open { " data-open=\"1\"" } else { "" };
    let kind_lbl = match ntype {
        "manager" => "MANAGER".to_string(),
        "subskill" => "SUB SKILL".to_string(),
        other => other.to_uppercase(),
    };
    let can_toggle = ntype == "file" || ntype == "folder";
    let title_str = str_field(node, "title");
    let htitle = if title_str.is_empty() {
        let nm = str_field(node, "name");
        if nm.is_empty() { active_id } else { nm }
    } else {
        title_str
    };

    let _ = write!(
        out,
        "<div class=\"mgr-node\" data-id=\"{enid}\" data-type=\"{entype}\"{open_attr} style=\"{style}\">\
           <div class=\"mgr-node-head\">\
             <span class=\"mgr-node-kind\">{kind_lbl}</span>\
             <span class=\"mgr-node-htitle\">{}</span>",
        esc_html(htitle),
        enid = esc_html(nid),
        entype = esc_html(ntype)
    );
    if can_toggle {
        let _ = write!(
            out,
            "<button type=\"button\" class=\"mgr-node-toggle\">{}</button>",
            if open { "Done" } else { "Open" }
        );
    }
    if ntype != "manager" {
        let _ = write!(
            out,
            "<button type=\"button\" class=\"mgr-node-x\" aria-label=\"Delete node\">{ICON_CLOSE}</button>"
        );
    }
    out.push_str("</div>");

    let sub_count = append_node_ports(out, node, edges, nid, ntype);
    append_node_body(out, node, ntype, open, sub_count);
    out.push_str(
        "<div class=\"mgr-node-resize\" title=\"Scale node\" aria-hidden=\"true\">◢</div></div>",
    );
}

fn append_node_ports(
    out: &mut String,
    _node: &Value,
    edges: &[Value],
    nid: &str,
    ntype: &str,
) -> usize {
    let sub_count = if ntype == "skill" {
        edges
            .iter()
            .filter(|e| str_field(e, "to") == nid && str_field(e, "toPort") == "subskills")
            .count()
    } else {
        0
    };
    out.push_str("<div class=\"mgr-node-ports\"><div class=\"mgr-ports-col in\">");
    match ntype {
        "manager" => {
            port_row_html(out, nid, "in", "prompt", "Prompt");
            port_row_html(out, nid, "in", "skills", "Skills");
            port_row_html(out, nid, "in", "context", "Files");
        }
        "skill" => {
            port_row_html(out, nid, "in", "context", "Files");
            let sub_lbl = if sub_count > 0 {
                format!("Sub Skills ({sub_count})")
            } else {
                "Sub Skills".to_string()
            };
            port_row_html(out, nid, "in", "subskills", &sub_lbl);
        }
        "prompt" | "subskill" => {
            port_row_html(out, nid, "in", "context", "Files");
        }
        _ => {}
    }
    out.push_str("</div><div class=\"mgr-ports-col out\">");
    if ntype != "manager" {
        port_row_html(out, nid, "out", "out", "Output");
    }
    out.push_str("</div></div>");
    sub_count
}

fn append_node_body(out: &mut String, node: &Value, ntype: &str, open: bool, sub_count: usize) {
    out.push_str("<div class=\"mgr-node-body\">");
    match ntype {
        "manager" => {
            let _ = write!(
                out,
                "<label class=\"mgr-fld-lbl\">Name</label>\
                 <input type=\"text\" class=\"mgr-input mgr-n-title\" value=\"{}\" maxlength=\"80\">\
                 <label class=\"mgr-fld-lbl\">When to pick (Main AI hint)</label>\
                 <textarea class=\"mgr-textarea mgr-n-use\" rows=\"3\" maxlength=\"320\" placeholder=\"Short instruction telling the main AI when to choose this manager…\">{}</textarea>",
                esc_html(str_field(node, "title")),
                esc_html(str_field(node, "use"))
            );
        }
        "prompt" => {
            let _ = write!(
                out,
                "<textarea class=\"mgr-textarea mgr-p-text\" rows=\"2\" placeholder=\"Write system instructions or drop files here…\">{}</textarea>",
                esc_html(str_field(node, "text"))
            );
        }
        "skill" | "subskill" => {
            let ph_name = if ntype == "subskill" {
                "Sub-skill name"
            } else {
                "Skill name"
            };
            let ph_use = if ntype == "subskill" {
                "When to read this sub-skill…"
            } else {
                "What this skill holds / when to read it…"
            };
            let sub_stat = if sub_count > 0 {
                format!(
                    "<span class=\"mgr-node-substat\">{sub_count} sub-skill{}</span>",
                    if sub_count == 1 { "" } else { "s" }
                )
            } else {
                "<span></span>".to_string()
            };
            let _ = write!(
                out,
                "<input type=\"text\" class=\"mgr-input mgr-s-title\" value=\"{}\" placeholder=\"{ph_name}\" maxlength=\"80\">\
                 <textarea class=\"mgr-textarea mgr-s-use\" rows=\"2\" maxlength=\"280\" placeholder=\"{ph_use}\">{}</textarea>\
                 <div class=\"mgr-node-foot\">{sub_stat}<button type=\"button\" class=\"mgr-pill mgr-s-open\">Open</button></div>",
                esc_html(str_field(node, "title")),
                esc_html(str_field(node, "use"))
            );
        }
        _ => {
            let path = str_field(node, "path");
            let show_path = if path.is_empty() {
                "Drop or pick a file…"
            } else {
                path
            };
            let file_note = str_field(node, "note");
            let preview = str_field(node, "preview");
            let _ = write!(
                out,
                "<div class=\"mgr-node-path\"><span>{}</span><button type=\"button\" class=\"mgr-pill\" style=\"height:22px;padding:0 8px;font-size:10.5px\">Browse</button></div>",
                esc_html(show_path)
            );
            if open {
                let _ = write!(
                    out,
                    "<input type=\"text\" class=\"mgr-input mgr-f-note\" value=\"{}\" placeholder=\"Optional note…\">",
                    esc_html(file_note)
                );
            }
            if !preview.is_empty() {
                let cls_open = if open { " open" } else { "" };
                let _ = write!(
                    out,
                    "<pre class=\"mgr-node-preview{cls_open}\">{}</pre>",
                    esc_html(preview)
                );
            }
        }
    }
    out.push_str("</div>");
}

pub fn studio_html(p: &Value) -> Value {
    let graph = p.get("graph").unwrap_or(&Value::Null);
    let active_id = str_field(p, "active_id");
    let active_built_in = bool_field(p, "active_built_in");

    let spaces = graph
        .get("spaces")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let nodes = graph
        .get("nodes")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let edges = graph
        .get("edges")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);

    let hub_title = nodes
        .iter()
        .find(|n| str_field(n, "type") == "manager")
        .map(|n| str_field(n, "title"))
        .filter(|s| !s.is_empty())
        .unwrap_or(active_id);

    let mut spaces_html = String::new();
    for sp in spaces {
        let id = str_field(sp, "id");
        let title = {
            let t = str_field(sp, "title");
            if t.is_empty() { "Space" } else { t }
        };
        let px = round_i64(num_field(sp, "x", 0.0));
        let py = round_i64(num_field(sp, "y", 0.0));
        let pw = round_i64(num_field(sp, "w", 300.0));
        let ph = round_i64(num_field(sp, "h", 220.0));
        let _ = write!(
            spaces_html,
            "<div class=\"mgr-space\" data-id=\"{}\" style=\"left:{px}px;top:{py}px;width:{pw}px;height:{ph}px;\">\
               <div class=\"mgr-space-head\">\
                 <input type=\"text\" class=\"mgr-space-title\" value=\"{}\" aria-label=\"Space title\" spellcheck=\"false\">\
                 <button type=\"button\" class=\"mgr-node-x\" aria-label=\"Remove space\">{ICON_CLOSE}</button>\
               </div>\
               <div class=\"mgr-space-resize\" title=\"Resize space\" aria-hidden=\"true\">◢</div>\
             </div>",
            esc_html(id),
            esc_html(title)
        );
    }

    let mut nodes_html = String::new();
    for node in nodes {
        append_node_card(&mut nodes_html, node, edges, active_id);
    }

    json!({
        "title": hub_title,
        "delete_label": if active_built_in { "Revert Default" } else { "Delete" },
        "spaces_html": spaces_html,
        "nodes_html": nodes_html
    })
}

pub fn ghost_html(p: &Value) -> Value {
    let items = p
        .get("items")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let Some(first) = items.first() else {
        return json!({ "cls": "", "w": 0, "h": 0, "html": "" });
    };
    let is_space = str_field(first, "kind") == "space";
    let w = round_i64(num_field(first, "w", if is_space { 340.0 } else { 258.0 }));
    let h = if is_space {
        round_i64(num_field(first, "h", 260.0))
    } else {
        0
    };
    let html = if is_space {
        let title = {
            let t = str_field(first, "title");
            if t.is_empty() { "New Space" } else { t }
        };
        format!(
            "<div class=\"mgr-space-head\"><span class=\"mgr-space-title\">{}</span></div>",
            esc_html(title)
        )
    } else {
        let spec = first.get("spec").unwrap_or(&Value::Null);
        let t = {
            let st = str_field(spec, "type");
            if st.is_empty() { "node" } else { st }
        };
        let kind_lbl = if t == "subskill" {
            "SUB SKILL".to_string()
        } else {
            t.to_uppercase()
        };
        let title = {
            let t1 = str_field(spec, "title");
            let t2 = str_field(spec, "name");
            if !t1.is_empty() {
                t1
            } else if !t2.is_empty() {
                t2
            } else {
                "New Node"
            }
        };
        let extra = if items.len() > 1 {
            format!(" (+{})", items.len() - 1)
        } else {
            String::new()
        };
        let full_title = format!("{title}{extra}");
        format!(
            "<div class=\"mgr-node-head\"><span class=\"mgr-node-kind\">{}</span><span class=\"mgr-node-htitle\">{}</span></div>\
             <div class=\"mgr-place-sub\">Click anywhere on canvas to place</div>",
            esc_html(&kind_lbl),
            esc_html(&full_title)
        )
    };
    json!({
        "cls": if is_space { "mgr-place-ghost space" } else { "mgr-place-ghost node" },
        "w": w,
        "h": h,
        "html": html
    })
}

fn bezier_path(x1: f64, y1: f64, x2: f64, y2: f64) -> String {
    let dx = (x2 - x1).abs() * 0.48;
    let dx = if dx < 48.0 { 48.0 } else { dx };
    format!(
        "M {x1:.1} {y1:.1} C {:.1} {y1:.1}, {:.1} {y2:.1}, {x2:.1} {y2:.1}",
        x1 + dx,
        x2 - dx
    )
}

pub fn wires(p: &Value) -> Value {
    let edges = p
        .get("edges")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let nodes = p
        .get("nodes")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let ports = p.get("ports").and_then(Value::as_object);

    let mut node_types: HashMap<&str, &str> = HashMap::with_capacity(nodes.len());
    for n in nodes {
        let id = str_field(n, "id");
        if !id.is_empty() {
            node_types.insert(id, str_field(n, "type"));
        }
    }

    let lookup_port = |nid: &str, dir: &str, port: &str| -> Option<(f64, f64)> {
        let key = format!("{nid}|{dir}|{port}");
        let v = ports?.get(&key)?;
        Some((v.get("x")?.as_f64()?, v.get("y")?.as_f64()?))
    };

    let mut connected: HashSet<String> = HashSet::new();
    let mut wire_list: Vec<Value> = Vec::new();
    for edge in edges {
        let from = str_field(edge, "from");
        let to = str_field(edge, "to");
        let from_port = {
            let fp = str_field(edge, "fromPort");
            if fp.is_empty() { "out" } else { fp }
        };
        let raw_to = {
            let tp = str_field(edge, "toPort");
            if tp.is_empty() { "prompt" } else { tp }
        };
        let target_type = node_types.get(to).copied().unwrap_or("");
        let vis_to = if target_type == "manager" && raw_to == "worker_skills" {
            "skills"
        } else {
            raw_to
        };
        let (Some(a), Some(b)) = (
            lookup_port(from, "out", from_port),
            lookup_port(to, "in", vis_to),
        ) else {
            continue;
        };
        connected.insert(format!("{from}|out|{from_port}"));
        connected.insert(format!("{to}|in|{vis_to}"));
        wire_list.push(json!({
            "id": str_field(edge, "id"),
            "d": bezier_path(a.0, a.1, b.0, b.1),
            "mx": format!("{:.1}", f64::midpoint(a.0, b.0)),
            "my": format!("{:.1}", f64::midpoint(a.1, b.1)),
        }));
    }

    let draft_d = p.get("wire_drag").and_then(|wd| {
        if wd.is_null() {
            return None;
        }
        let nid = str_field(wd, "nodeId");
        let dir = str_field(wd, "dir");
        let port = str_field(wd, "port");
        let wx = num_field(wd, "worldX", 0.0);
        let wy = num_field(wd, "worldY", 0.0);
        let origin = lookup_port(nid, dir, port)?;
        let (p1, p2) = if dir == "out" {
            (origin, (wx, wy))
        } else {
            ((wx, wy), origin)
        };
        Some(bezier_path(p1.0, p1.1, p2.0, p2.1))
    });

    let mut svg_html = String::new();
    for w in &wire_list {
        let wid = w.get("id").and_then(Value::as_str).unwrap_or("");
        let d = w.get("d").and_then(Value::as_str).unwrap_or("");
        let mx = w.get("mx").and_then(Value::as_str).unwrap_or("0");
        let my = w.get("my").and_then(Value::as_str).unwrap_or("0");
        let _ = write!(
            svg_html,
            "<g class=\"mgr-wire-group\" data-wid=\"{}\"><path class=\"mgr-wire-hit\" d=\"{}\"></path><path class=\"mgr-wire\" d=\"{}\"></path><g class=\"mgr-wire-del\" transform=\"translate({mx}, {my})\"><circle r=\"8\"></circle><path d=\"M-3 -3 L3 3 M3 -3 L-3 3\"></path></g></g>",
            esc_html(wid),
            esc_html(d),
            esc_html(d)
        );
    }
    if let Some(ref dd) = draft_d {
        let _ = write!(svg_html, "<path class=\"mgr-wire-draft\" d=\"{}\"></path>", esc_html(dd));
    }

    let connected_vec: Vec<String> = connected.into_iter().collect();
    json!({
        "connected": connected_vec,
        "wires": wire_list,
        "draft_d": draft_d,
        "svgHtml": svg_html,
    })
}

pub fn fit(p: &Value) -> Value {
    let nodes = p
        .get("nodes")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let spaces = p
        .get("spaces")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let rw = num_field(p, "width", 800.0);
    let rh = num_field(p, "height", 600.0);
    if nodes.is_empty() || rw < 40.0 || rh < 40.0 {
        return json!(null);
    }

    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;

    for n in nodes {
        let def_w = match str_field(n, "type") {
            "manager" => 272.0,
            "subskill" => 224.0,
            _ => 236.0,
        };
        let w = n
            .get("w")
            .and_then(Value::as_f64)
            .filter(|&v| v > 0.0)
            .unwrap_or(def_w);
        let h = n
            .get("h")
            .and_then(Value::as_f64)
            .filter(|&v| v > 0.0)
            .unwrap_or(210.0);
        let nx = num_field(n, "x", 0.0);
        let ny = num_field(n, "y", 0.0);
        min_x = min_x.min(nx);
        min_y = min_y.min(ny);
        max_x = max_x.max(nx + w);
        max_y = max_y.max(ny + h);
    }
    for sp in spaces {
        let sx = num_field(sp, "x", 0.0);
        let sy = num_field(sp, "y", 0.0);
        let sw = num_field(sp, "w", 0.0);
        let sh = num_field(sp, "h", 0.0);
        min_x = min_x.min(sx);
        min_y = min_y.min(sy);
        max_x = max_x.max(sx + sw);
        max_y = max_y.max(sy + sh);
    }

    let bw = (max_x - min_x + 80.0).max(200.0);
    let bh = (max_y - min_y + 80.0).max(200.0);
    let k = ((rw - 40.0) / bw).min((rh - 40.0) / bh).clamp(0.42, 1.05);
    let cx = min_x + (max_x - min_x) * 0.5;
    let cy = min_y + (max_y - min_y) * 0.5;
    json!({
        "x": round_i64(rw * 0.5 - cx * k),
        "y": round_i64(rh * 0.5 - cy * k),
        "k": k
    })
}

pub fn center_coords(p: &Value) -> Value {
    let nodes = p
        .get("nodes")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let kind = str_field(p, "type");
    let is_skill = kind == "skill";
    let nx = if is_skill { 432.0 } else { 60.0 };
    let min_band = if is_skill { 360.0 } else { f64::NEG_INFINITY };
    let max_band = if is_skill { 730.0 } else { 380.0 };
    let max_y = nodes
        .iter()
        .filter(|n| {
            let x = num_field(n, "x", 0.0);
            str_field(n, "type") != "manager" && x >= min_band && x <= max_band
        })
        .fold(-140.0_f64, |m, n| m.max(num_field(n, "y", 0.0)));
    json!({ "x": round_i64(nx), "y": round_i64(max_y + 230.0) })
}

pub fn space_kids(nodes: &[Value], sp: &Value) -> Vec<String> {
    let sx = num_field(sp, "x", 0.0);
    let sy = num_field(sp, "y", 0.0);
    let sw = num_field(sp, "w", 0.0);
    let sh = num_field(sp, "h", 0.0);
    nodes
        .iter()
        .filter_map(|n| {
            let cx = num_field(n, "x", 0.0)
                + if str_field(n, "type") == "manager" {
                    160.0
                } else {
                    129.0
                };
            let cy = num_field(n, "y", 0.0) + 60.0;
            (cx >= sx && cx <= sx + sw && cy >= sy && cy <= sy + sh)
                .then(|| str_field(n, "id").to_string())
        })
        .collect()
}

pub fn ctx_action_items(act: &str) -> Vec<Value> {
    match act {
        "prompt" => vec![json!({
            "kind": "node",
            "spec": { "type": "prompt", "title": "Prompt Rules", "text": "" },
            "autoPort": "prompt"
        })],
        "skill" => vec![json!({
            "kind": "node",
            "spec": { "type": "skill", "skillId": "", "title": "New Skill", "use": "", "text": "" },
            "autoPort": "skills"
        })],
        "subskill" => vec![json!({
            "kind": "node",
            "spec": { "type": "subskill", "skillId": "", "title": "New Sub Skill", "use": "", "text": "" },
            "autoPort": ""
        })],
        "space" => vec![json!({
            "kind": "space", "title": "New Space", "w": 340, "h": 260
        })],
        _ => Vec::new(),
    }
}

/// Dispatch `ui.mgr.*` RPC operations.
pub fn dispatch(op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "ui.mgr.shell" => Ok(shell()),
        "ui.mgr.list_html" => Ok(list_html(p)),
        "ui.mgr.palette_html" => Ok(palette_html(p)),
        "ui.mgr.studio_html" => Ok(studio_html(p)),
        "ui.mgr.ghost_html" => Ok(ghost_html(p)),
        "ui.mgr.wires" => Ok(wires(p)),
        "ui.mgr.fit" => Ok(fit(p)),
        "ui.mgr.center_coords" => Ok(center_coords(p)),
        "ui.mgr.space_kids" => {
            let nodes = p.get("nodes").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
            let sp = p.get("sp").unwrap_or(&Value::Null);
            Ok(json!(space_kids(nodes, sp)))
        }
        "ui.mgr.ctx_items" => Ok(Value::Array(ctx_action_items(str_field(p, "act")))),
        "ui.mgr.world_css" => Ok(world_css_plan(p)),
        "ui.mgr.wheel_zoom" => Ok(wheel_zoom_plan(p)),
        "ui.mgr.ctx_pos" => Ok(ctx_pos_plan(p)),
        "ui.mgr.connect_edge" => Ok(connect_edge_plan(p)),
        "ui.mgr.place_items" => Ok(place_items_plan(p)),
        _ => Err(format!("unknown mgr op: {op}")),
    }
}

fn world_css_from_pan(px: f64, py: f64, k: f64) -> Value {
    json!({
        "transform": format!("translate3d({px:.1}px, {py:.1}px, 0) scale({k})"),
        "bgSize": format!("{:.2}px {:.2}px", 24.0 * k, 24.0 * k),
        "bgPos": format!("{px:.1}px {py:.1}px"),
    })
}

fn world_css_plan(p: &Value) -> Value {
    let pan = p.get("pan").unwrap_or(&Value::Null);
    world_css_from_pan(
        num_field(pan, "x", 0.0),
        num_field(pan, "y", 0.0),
        num_field(pan, "k", 1.0),
    )
}

fn wheel_zoom_plan(p: &Value) -> Value {
    let pan = p.get("pan").unwrap_or(&Value::Null);
    let old_k = num_field(pan, "k", 1.0);
    let ox = num_field(pan, "x", 0.0);
    let oy = num_field(pan, "y", 0.0);
    let mx = num_field(p, "mx", 0.0);
    let my = num_field(p, "my", 0.0);
    let dy = num_field(p, "deltaY", 0.0);
    let next_k = (old_k * (-dy * 0.0014).exp()).clamp(0.35, 1.85);
    let nx = mx - (mx - ox) * (next_k / old_k);
    let ny = my - (my - oy) * (next_k / old_k);
    let mut out = world_css_from_pan(nx, ny, next_k);
    if let Some(obj) = out.as_object_mut() {
        obj.insert("pan".into(), json!({ "x": nx, "y": ny, "k": next_k }));
    }
    out
}

fn ctx_pos_plan(p: &Value) -> Value {
    let bw = num_field(p, "bw", 800.0);
    let bh = num_field(p, "bh", 600.0);
    let mut x = 12.0;
    let mut y = 8.0;
    if let Some(ar) = p.get("ar").filter(|v| v.is_object()) {
        x = num_field(ar, "right", 0.0) - num_field(p, "bl", 0.0) - 220.0;
        y = num_field(ar, "bottom", 0.0) - num_field(p, "bt", 0.0) + 6.0;
    } else if let (Some(cx), Some(cy)) = (p.get("cx").and_then(Value::as_f64), p.get("cy").and_then(Value::as_f64)) {
        x = cx - num_field(p, "bl", 0.0);
        y = cy - num_field(p, "bt", 0.0);
    }
    json!({
        "left": format!("{}px", round_i64(x).clamp(8, (round_i64(bw) - 236).max(8))),
        "top": format!("{}px", round_i64(y).clamp(6, (round_i64(bh) - 250).max(8))),
    })
}

fn connect_edge_plan(p: &Value) -> Value {
    let drag = p.get("drag").unwrap_or(&Value::Null);
    let tgt = p.get("tgt").unwrap_or(&Value::Null);
    let d_node = str_field(drag, "nodeId");
    let t_node = str_field(tgt, "node");
    let d_dir = str_field(drag, "dir");
    let t_dir = str_field(tgt, "dir");
    if d_node.is_empty() || t_node.is_empty() || d_node == t_node || d_dir == t_dir {
        return Value::Null;
    }
    let (from, from_port, to, to_port) = if d_dir == "out" {
        (d_node, str_field(drag, "port"), t_node, str_field(tgt, "port"))
    } else {
        (t_node, str_field(tgt, "port"), d_node, str_field(drag, "port"))
    };
    let exists = p.get("edges").and_then(Value::as_array).is_some_and(|arr| {
        arr.iter().any(|e| {
            str_field(e, "from") == from
                && str_field(e, "fromPort") == from_port
                && str_field(e, "to") == to
                && str_field(e, "toPort") == to_port
        })
    });
    if exists { Value::Null } else { json!({ "from": from, "fromPort": from_port, "to": to, "toPort": to_port }) }
}

fn place_items_plan(p: &Value) -> Value {
    let items = p.get("items").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
    let wx = num_field(p, "wx", 0.0);
    let wy = num_field(p, "wy", 0.0);
    let mut spaces = Vec::new();
    let mut nodes = Vec::new();
    for (idx, entry) in items.iter().enumerate() {
        #[allow(clippy::cast_precision_loss)]
        let off = (idx as f64 * 28.0).round();
        if str_field(entry, "kind") == "space" {
            let w = num_field(entry, "w", 340.0);
            let h = num_field(entry, "h", 260.0);
            let title = str_field(entry, "title");
            spaces.push(json!({
                "title": if title.is_empty() { "New Space" } else { title },
                "x": round_i64(wx - w * 0.5 + off),
                "y": round_i64(wy - 22.0 + off),
                "w": round_i64(w),
                "h": round_i64(h),
            }));
        } else {
            let spec = entry.get("spec").cloned().unwrap_or_else(|| json!({}));
            let is_mgr = spec.get("type").and_then(Value::as_str) == Some("manager");
            let w = if is_mgr { 320.0 } else { 258.0 };
            nodes.push(json!({
                "spec": spec,
                "x": round_i64(wx - w * 0.5 + off),
                "y": round_i64(wy - 22.0 + off),
                "autoPort": entry.get("autoPort").and_then(Value::as_str).unwrap_or(""),
            }));
        }
    }
    json!({ "spaces": spaces, "nodes": nodes })
}
