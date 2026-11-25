//! Obsidian Brain UI shells, project/brain tree HTML builder, search query parser, and group matching.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::fmt::Write as _;

use crate::md::inline::esc_html;

pub const COLORS: [&str; 8] = [
    "red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink",
];

const PLUS_SVG: &str = "<svg width=\"11\" height=\"11\" viewBox=\"0 0 12 12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\"><path d=\"M6 2.2v7.6M2.2 6h7.6\"/></svg>";
const FOLDER_SVG: &str = "<svg width=\"13\" height=\"13\" viewBox=\"0 0 16 16\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linejoin=\"round\" stroke-linecap=\"round\"><path d=\"M1.8 4.2c0-.7.5-1.2 1.2-1.2h3l1.5 1.7H13c.7 0 1.2.5 1.2 1.2v5.9c0 .7-.5 1.2-1.2 1.2H3c-.7 0-1.2-.5-1.2-1.2z\"/></svg>";
const CROSS_SVG: &str = "<svg width=\"9\" height=\"9\" viewBox=\"0 0 10 10\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\"><path d=\"M2 2l6 6M8 2L2 8\"/></svg>";
const GEAR_SVG: &str = "<svg width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/></svg>";
const RESET_SVG: &str = "<svg width=\"14\" height=\"14\" viewBox=\"0 0 16 16\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M13 8a5 5 0 1 1-1.6-3.7\"/><path d=\"M11.6 1.8v2.8H8.8\"/></svg>";
const CLOSE_SVG: &str = "<svg width=\"13\" height=\"13\" viewBox=\"0 0 16 16\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\"><path d=\"M4 4l8 8M12 4l-8 8\"/></svg>";
const CHEV_SVG: &str = "<svg width=\"10\" height=\"10\" viewBox=\"0 0 12 12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4.5 2.5L8 6l-3.5 3.5\"/></svg>";

fn branch_svg(c_first: bool) -> &'static str {
    if c_first {
        "<svg class=\"bt-br\" width=\"24\" height=\"28\" aria-hidden=\"true\"><path class=\"c\" d=\"M 10 12 A 7 7 0 0 0 17 14 H 22\"/><path class=\"s\" d=\"M 10 -4 V 0\"/><path class=\"d\" d=\"M 10 12 V 28\"/><path class=\"t\" d=\"M 10 0 V 12\"/></svg>"
    } else {
        "<svg class=\"bt-br\" width=\"24\" height=\"28\" aria-hidden=\"true\"><path class=\"s\" d=\"M 10 -4 V 0\"/><path class=\"d\" d=\"M 10 12 V 28\"/><path class=\"t\" d=\"M 10 0 V 12\"/><path class=\"c\" d=\"M 10 12 A 7 7 0 0 0 17 14 H 22\"/></svg>"
    }
}

pub fn branch_svg_exact(c_first: bool) -> String {
    // ROW=28, TRUNK=10, END=22, r=7, mid=14, mid-r=7
    if c_first {
        "<svg class=\"bt-br\" width=\"24\" height=\"28\" aria-hidden=\"true\"><path class=\"c\" d=\"M 10 7 A 7 7 0 0 0 17 14 H 22\"/><path class=\"s\" d=\"M 10 -4 V 0\"/><path class=\"d\" d=\"M 10 7 V 28\"/><path class=\"t\" d=\"M 10 0 V 7\"/></svg>".to_string()
    } else {
        "<svg class=\"bt-br\" width=\"24\" height=\"28\" aria-hidden=\"true\"><path class=\"s\" d=\"M 10 -4 V 0\"/><path class=\"d\" d=\"M 10 7 V 28\"/><path class=\"t\" d=\"M 10 0 V 7\"/><path class=\"c\" d=\"M 10 7 A 7 7 0 0 0 17 14 H 22\"/></svg>".to_string()
    }
}

pub fn shell_html() -> Value {
    let np_inner = "<input class=\"np-in\" type=\"text\" maxlength=\"60\" placeholder=\"Project name\" aria-label=\"Project name\" autocomplete=\"off\" spellcheck=\"false\">\
         <button class=\"np-go\" type=\"submit\">Create</button>\
         <button class=\"np-browse\" type=\"button\" title=\"Use a folder from your computer\" aria-label=\"Use a folder from your computer\">\
           <svg width=\"15\" height=\"15\" viewBox=\"0 0 16 16\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linejoin=\"round\"><path d=\"M1.5 3.5h4.5l1.5 1.5h7v8.5h-13z\"/></svg>\
         </button>\
         <div class=\"np-err\" role=\"alert\" hidden></div>";

    let gv_html = format!(
        "<div class=\"gv-top\">\
           <button type=\"button\" class=\"gv-gear\" aria-label=\"Graph settings\" aria-expanded=\"false\" aria-controls=\"gvPanel\" title=\"Graph settings\">{GEAR_SVG}</button>\
           <div class=\"gv-title\"><span class=\"gv-name\"></span><span class=\"gv-stat\"></span></div>\
         </div>\
         <div class=\"gv-panel\" id=\"gvPanel\" hidden>\
           <div class=\"gv-bar\">\
             <button type=\"button\" class=\"gv-icon\" data-act=\"reset\" title=\"Restore default settings\" aria-label=\"Restore default settings\">{RESET_SVG}</button>\
             <button type=\"button\" class=\"gv-icon\" data-act=\"close\" title=\"Close\" aria-label=\"Close\">{CLOSE_SVG}</button>\
           </div>\
           <section class=\"gv-sec\" data-sec=\"filters\">\
             <button type=\"button\" class=\"gv-head\" aria-expanded=\"false\"><span class=\"gv-chev\">{CHEV_SVG}</span><span>Filters</span></button>\
             <div class=\"gv-body\"><div class=\"gv-inner\">\
               <input type=\"text\" class=\"gv-search\" placeholder=\"Search files…\" aria-label=\"Search files\" autocomplete=\"off\" spellcheck=\"false\">\
               <div class=\"gv-row\"><span class=\"gv-label\">Orphans</span><button type=\"button\" class=\"gv-sw\" role=\"switch\" aria-label=\"Orphans\" data-key=\"filters.orphans\"><i></i></button></div>\
               <div class=\"gv-row\"><span class=\"gv-label\">Existing files only</span><button type=\"button\" class=\"gv-sw\" role=\"switch\" aria-label=\"Existing files only\" data-key=\"filters.existingOnly\"><i></i></button></div>\
               <div class=\"gv-row\"><span class=\"gv-label\">Local graph</span><button type=\"button\" class=\"gv-sw\" role=\"switch\" aria-label=\"Local graph\" data-key=\"filters.local\"><i></i></button></div>\
               <div class=\"gv-row gv-slider\"><span class=\"gv-label\">Depth</span><input type=\"range\" min=\"1\" max=\"5\" step=\"1\" aria-label=\"Depth\" data-key=\"filters.depth\"></div>\
             </div></div>\
           </section>\
           <section class=\"gv-sec\" data-sec=\"groups\">\
             <button type=\"button\" class=\"gv-head\" aria-expanded=\"false\"><span class=\"gv-chev\">{CHEV_SVG}</span><span>Groups</span></button>\
             <div class=\"gv-body\"><div class=\"gv-inner\">\
               <div class=\"gv-groups\"></div>\
               <button type=\"button\" class=\"gv-btn\" data-act=\"new-group\">New group</button>\
             </div></div>\
           </section>\
           <section class=\"gv-sec\" data-sec=\"display\">\
             <button type=\"button\" class=\"gv-head\" aria-expanded=\"false\"><span class=\"gv-chev\">{CHEV_SVG}</span><span>Display</span></button>\
             <div class=\"gv-body\"><div class=\"gv-inner\">\
               <div class=\"gv-row\"><span class=\"gv-label\">3D</span><button type=\"button\" class=\"gv-sw\" role=\"switch\" aria-label=\"3D\" data-key=\"display.d3\"><i></i></button></div>\
               <div class=\"gv-row\"><span class=\"gv-label\">Arrows</span><button type=\"button\" class=\"gv-sw\" role=\"switch\" aria-label=\"Arrows\" data-key=\"display.arrows\"><i></i></button></div>\
               <div class=\"gv-row gv-slider\"><span class=\"gv-label\">Text fade threshold</span><input type=\"range\" min=\"-3\" max=\"3\" step=\"0.1\" aria-label=\"Text fade threshold\" data-key=\"display.textFade\"></div>\
               <div class=\"gv-row gv-slider\"><span class=\"gv-label\">Node size</span><input type=\"range\" min=\"0.1\" max=\"5\" step=\"0.05\" aria-label=\"Node size\" data-key=\"display.nodeSize\"></div>\
               <div class=\"gv-row gv-slider\"><span class=\"gv-label\">Link thickness</span><input type=\"range\" min=\"0.1\" max=\"5\" step=\"0.05\" aria-label=\"Link thickness\" data-key=\"display.linkSize\"></div>\
               <button type=\"button\" class=\"gv-btn\" data-act=\"animate\">Animate</button>\
             </div></div>\
           </section>\
           <section class=\"gv-sec\" data-sec=\"forces\">\
             <button type=\"button\" class=\"gv-head\" aria-expanded=\"false\"><span class=\"gv-chev\">{CHEV_SVG}</span><span>Forces</span></button>\
             <div class=\"gv-body\"><div class=\"gv-inner\">\
               <div class=\"gv-row gv-slider\"><span class=\"gv-label\">Center force</span><input type=\"range\" min=\"0\" max=\"1\" step=\"0.001\" aria-label=\"Center force\" data-key=\"forces.center\"></div>\
               <div class=\"gv-row gv-slider\"><span class=\"gv-label\">Repel force</span><input type=\"range\" min=\"0\" max=\"20\" step=\"0.05\" aria-label=\"Repel force\" data-key=\"forces.repel\"></div>\
               <div class=\"gv-row gv-slider\"><span class=\"gv-label\">Link force</span><input type=\"range\" min=\"0\" max=\"1\" step=\"0.001\" aria-label=\"Link force\" data-key=\"forces.link\"></div>\
               <div class=\"gv-row gv-slider\"><span class=\"gv-label\">Link distance</span><input type=\"range\" min=\"30\" max=\"500\" step=\"1\" aria-label=\"Link distance\" data-key=\"forces.distance\"></div>\
             </div></div>\
           </section>\
         </div>\
         <div class=\"gv-empty\" hidden></div>"
    );

    json!({
        "np_html": np_inner,
        "gv_html": gv_html,
        "close_svg": CLOSE_SVG,
        "plus_svg": PLUS_SVG,
        "branch_svg": branch_svg(false)
    })
}

pub fn groups_html(groups: &[Value]) -> String {
    let mut out = String::new();
    for (i, g) in groups.iter().enumerate() {
        let color = g.get("color").and_then(Value::as_str).unwrap_or("blue");
        let query = g.get("query").and_then(Value::as_str).unwrap_or("");
        let _ = write!(
            out,
            "<div class=\"gv-group\" data-idx=\"{i}\">\
               <button type=\"button\" class=\"gv-dot\" title=\"Colour\" aria-label=\"Colour\" data-color=\"{}\"></button>\
               <input type=\"text\" class=\"gv-gq\" value=\"{}\" placeholder=\"path:Decisions/\" aria-label=\"Group search\" autocomplete=\"off\" spellcheck=\"false\">\
               <button type=\"button\" class=\"gv-icon gv-gx\" title=\"Remove group\" aria-label=\"Remove group\">{CLOSE_SVG}</button>\
             </div>",
            esc_html(color),
            esc_html(query)
        );
    }
    out
}

#[allow(clippy::too_many_lines)]
pub fn tree_html(p: &Value) -> Value {
    let projects = p
        .get("projects")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let active = p.get("active").and_then(Value::as_str).unwrap_or("");
    let active_brain = p.get("brain").and_then(Value::as_str).unwrap_or("");
    let closed: HashSet<&str> = p
        .get("closed")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let seen: HashSet<&str> = p
        .get("seen")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let initial = p
        .get("seen")
        .and_then(Value::as_array)
        .is_some_and(Vec::is_empty);
    let has_seen_filter = !initial && !seen.is_empty();

    let mut now_keys: Vec<String> = Vec::new();
    let mut html = String::from(
        "<div class=\"bt-root\"><div class=\"bt-title\">Projects</div><div class=\"bt-group\"",
    );
    if projects.is_empty() {
        html.push_str(" data-empty");
    }
    html.push('>');

    for proj in projects {
        let pid = proj.get("id").and_then(Value::as_str).unwrap_or("");
        let pname = proj.get("name").and_then(Value::as_str).unwrap_or("");
        let ppath = proj.get("path").and_then(Value::as_str).unwrap_or("");
        let exists = proj.get("exists").and_then(Value::as_bool).unwrap_or(false);
        let brains = proj
            .get("brains")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice);

        let key = format!("p:{pid}");
        let fresh = initial || (has_seen_filter && !seen.contains(key.as_str()));
        now_keys.push(key.clone());

        let open = !closed.contains(pid);
        let lit_idx = if pid == active {
            brains
                .iter()
                .position(|b| b.get("id").and_then(Value::as_str).unwrap_or("") == active_brain)
        } else {
            None
        };

        let mut attrs = format!(" data-project=\"{}\"", esc_html(pid));
        if open {
            attrs.push_str(" data-open");
        }
        if pid == active {
            attrs.push_str(" data-current");
        }
        if !exists {
            attrs.push_str(" data-missing");
        }
        if fresh {
            attrs.push_str(" data-enter");
        }
        if lit_idx.is_some() {
            attrs.push_str(" data-lit");
        }

        let _ = write!(
            html,
            "<div class=\"bt-sec\"{attrs}>\
               <div class=\"bt-head-wrap\">\
                 <button type=\"button\" class=\"bt-head\" aria-expanded=\"{open}\" title=\"{}\">\
                   <span class=\"hl\">{}</span>\
                   <span class=\"tag\">{}</span>\
                 </button>\
                 <div class=\"bt-acts\">\
                   <button type=\"button\" class=\"bt-act bt-x\" title=\"Remove project\" aria-label=\"Remove project\">{CROSS_SVG}</button>\
                 </div>\
               </div>\
               <div class=\"bt-body\"><div class=\"bt-fold\"><div class=\"bt-tree\">",
            esc_html(ppath),
            esc_html(pname),
            brains.len()
        );

        for (i, br) in brains.iter().enumerate() {
            let bid = br.get("id").and_then(Value::as_str).unwrap_or("");
            let bname = br.get("name").and_then(Value::as_str).unwrap_or("");
            let notes = br.get("notes").and_then(Value::as_u64).unwrap_or(0);
            let bk = format!("{key}:b:{bid}");
            let b_fresh = initial || (has_seen_filter && !seen.contains(bk.as_str()));
            now_keys.push(bk);

            let is_trail = lit_idx.is_some_and(|lit| i < lit);
            let is_active = pid == active && bid == active_brain;
            let trail_attr = if is_trail { " data-trail" } else { "" };
            let enter_attr = if b_fresh {
                let delay = (if fresh { 50 } else { 0 }) + i * 30;
                format!(" data-enter style=\"animation-delay:{delay}ms\"")
            } else {
                String::new()
            };
            let active_attrs = if is_active {
                " data-active aria-current=\"true\""
            } else {
                ""
            };
            let branch = branch_svg_exact(is_trail);

            let _ = write!(
                html,
                "<div class=\"bt-row\"{trail_attr}{enter_attr}>\
                   <button type=\"button\" class=\"bt-item\" draggable=\"true\" data-project=\"{epid}\" data-brain=\"{ebid}\"{active_attrs}>\
                     {branch}\
                     <span class=\"lbl\">{}</span>\
                     <span class=\"lv\">{notes}</span>\
                   </button>\
                   <div class=\"bt-acts\">\
                     <button type=\"button\" class=\"bt-act bt-open\" title=\"Open folder\" aria-label=\"Open folder\">{FOLDER_SVG}</button>\
                     <button type=\"button\" class=\"bt-act bt-x\" title=\"Remove brain\" aria-label=\"Remove brain\">{CROSS_SVG}</button>\
                   </div>\
                 </div>",
                esc_html(bname),
                epid = esc_html(pid),
                ebid = esc_html(bid)
            );
        }

        let add_key = format!("{key}:add");
        now_keys.push(add_key);
        let _ = write!(
            html,
            "<div class=\"bt-row last\">\
               <button type=\"button\" class=\"bt-item bt-add\" aria-label=\"New brain in {}\" title=\"New brain\" data-project=\"{}\">\
                 {}\
                 <span class=\"lbl\">{PLUS_SVG}</span>\
               </button>\
             </div>\
           </div></div></div></div>",
            esc_html(pname),
            esc_html(pid),
            branch_svg_exact(false)
        );
    }

    html.push_str("</div></div>");
    json!({ "html": html, "seen": now_keys })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum QueryOp {
    Path,
    File,
    Tag,
    Text,
}

#[derive(Clone, Debug)]
pub struct QueryToken {
    pub op: QueryOp,
    pub neg: bool,
    pub value: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RawNode {
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub name: String,
    #[serde(rename = "type", default)]
    pub kind: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub ctime: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RawEdge {
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub target: String,
    #[serde(default)]
    pub both: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct GroupRule {
    #[serde(default)]
    pub query: String,
    #[serde(default)]
    pub color: String,
}

/// Pure safe Rust replacement for Obsidian query regex `/(-?)(path|file|tag):("[^"]*"|\S+)|(-?)"([^"]*)"|(-?)(\S+)/gi`.
#[allow(clippy::too_many_lines)]
pub fn parse_query(text: &str) -> Vec<QueryToken> {
    let bytes = text.as_bytes();
    let len = bytes.len();
    let mut i = 0usize;
    let mut out = Vec::new();

    while i < len {
        while i < len && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= len {
            break;
        }
        let neg = if bytes[i] == b'-' {
            i += 1;
            true
        } else {
            false
        };
        if i >= len || bytes[i].is_ascii_whitespace() {
            if neg {
                out.push(QueryToken {
                    op: QueryOp::Text,
                    neg: false,
                    value: "-".to_string(),
                });
            }
            continue;
        }

        // Check quoted string `-"..."` or `"..."`
        if bytes[i] == b'"' {
            let start = i + 1;
            let mut end = start;
            while end < len && bytes[end] != b'"' {
                end += 1;
            }
            if end < len {
                let val = text[start..end].to_lowercase();
                if !val.is_empty() {
                    out.push(QueryToken {
                        op: QueryOp::Text,
                        neg,
                        value: val,
                    });
                }
                i = end + 1;
                continue;
            }
        }

        // Check prefix `path:`, `file:`, `tag:` (case-insensitive)
        let rest_lower = text[i..]
            .get(..5)
            .unwrap_or(&text[i..])
            .to_ascii_lowercase();
        let op_match = if rest_lower.starts_with("path:") {
            Some((QueryOp::Path, 5))
        } else if rest_lower.starts_with("file:") {
            Some((QueryOp::File, 5))
        } else if rest_lower.starts_with("tag:") {
            Some((QueryOp::Tag, 4))
        } else {
            None
        };

        if let Some((op, plen)) = op_match {
            let vstart = i + plen;
            if vstart < len && !bytes[vstart].is_ascii_whitespace() {
                let raw_val = if bytes[vstart] == b'"' {
                    let qstart = vstart + 1;
                    let mut qend = qstart;
                    while qend < len && bytes[qend] != b'"' {
                        qend += 1;
                    }
                    if qend < len {
                        i = qend + 1;
                        &text[qstart..qend]
                    } else {
                        let mut vend = vstart;
                        while vend < len && !bytes[vend].is_ascii_whitespace() {
                            vend += 1;
                        }
                        i = vend;
                        &text[vstart..vend]
                    }
                } else {
                    let mut vend = vstart;
                    while vend < len && !bytes[vend].is_ascii_whitespace() {
                        vend += 1;
                    }
                    i = vend;
                    &text[vstart..vend]
                };
                let cleaned = raw_val.trim_start_matches('#').to_lowercase();
                if !cleaned.is_empty() {
                    out.push(QueryToken {
                        op,
                        neg,
                        value: cleaned,
                    });
                }
                continue;
            }
        }

        // Fallback whitespace-delimited token
        let start = i;
        while i < len && !bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let val = text[start..i].to_lowercase();
        if !val.is_empty() {
            out.push(QueryToken {
                op: QueryOp::Text,
                neg,
                value: val,
            });
        }
    }
    out
}

pub fn matches_tokens(node: &RawNode, tokens: &[QueryToken]) -> bool {
    if tokens.is_empty() {
        return false;
    }
    let title = node.title.to_lowercase();
    let path = node.path.to_lowercase();
    let name = if node.name.is_empty() {
        title.clone()
    } else {
        node.name.to_lowercase()
    };
    let summary = node.summary.to_lowercase();

    for t in tokens {
        let hit = match t.op {
            QueryOp::Path => path.contains(&t.value),
            QueryOp::File => name.contains(&t.value),
            QueryOp::Tag => node.tags.iter().any(|tag| {
                let tl = tag.to_lowercase();
                tl == t.value || tl.starts_with(&format!("{}/", t.value))
            }),
            QueryOp::Text => {
                title.contains(&t.value) || path.contains(&t.value) || summary.contains(&t.value)
            }
        };
        if hit == t.neg {
            return false;
        }
    }
    true
}
