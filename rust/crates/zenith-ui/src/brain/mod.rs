//! Stateful WASM RPC module for Zenith Brain View (`ui.brain.*`).

pub mod draw;
pub mod query;
pub mod sim;

use serde_json::{Value, json};
use std::cell::RefCell;
use std::collections::HashMap;

use query::{COLORS, GroupRule, RawEdge, RawNode, groups_html, shell_html, tree_html};
use sim::{ALPHA_MIN, BrainSim, DisplayOpts, FilterOpts, ForceOpts, TimelapseState};

thread_local! {
    static BRAIN_SIM: RefCell<BrainSim> = RefCell::new(BrainSim::new());
}

fn parse_rgb(arr: Option<&Value>, fallback: [u8; 3]) -> [u8; 3] {
    let Some(a) = arr.and_then(Value::as_array) else {
        return fallback;
    };
    if a.len() < 3 {
        return fallback;
    }
    let ch = |v: &Value, def: u8| -> u8 {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let c = v.as_u64().unwrap_or(u64::from(def)).min(255) as u8;
        c
    };
    [
        ch(&a[0], fallback[0]),
        ch(&a[1], fallback[1]),
        ch(&a[2], fallback[2]),
    ]
}

fn apply_colors(sim: &mut BrainSim, cols: &Value) {
    sim.colors.node = parse_rgb(cols.get("node"), sim.colors.node);
    sim.colors.line = parse_rgb(cols.get("line"), sim.colors.line);
    sim.colors.text = parse_rgb(cols.get("text"), sim.colors.text);
    sim.colors.accent = parse_rgb(cols.get("accent"), sim.colors.accent);
    sim.colors.faint = parse_rgb(cols.get("faint"), sim.colors.faint);
    if let Some(pal) = cols.get("palette").and_then(Value::as_object) {
        sim.colors.palette.clear();
        for (k, v) in pal {
            sim.colors
                .palette
                .insert(k.clone(), parse_rgb(Some(v), sim.colors.node));
        }
    }
}

fn apply_opts(sim: &mut BrainSim, opts: &Value) {
    if let Some(f) = opts.get("filters") {
        if let Ok(parsed) = serde_json::from_value::<FilterOpts>(f.clone()) {
            sim.filters = parsed;
        }
    }
    if let Some(d) = opts.get("display") {
        if let Ok(parsed) = serde_json::from_value::<DisplayOpts>(d.clone()) {
            sim.display = parsed;
        }
    }
    if let Some(fc) = opts.get("forces") {
        if let Ok(parsed) = serde_json::from_value::<ForceOpts>(fc.clone()) {
            sim.forces = parsed;
        }
    }
    if let Some(gs) = opts.get("groups") {
        if let Ok(parsed) = serde_json::from_value::<Vec<GroupRule>>(gs.clone()) {
            sim.groups = parsed;
        }
    }
}

type TopoNodeUpdate = (usize, String, String, String, String, Option<[u8; 3]>);

fn parse_adopted_groups(graph: &Value) -> Vec<GroupRule> {
    let raw_groups = graph
        .get("groups")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    raw_groups
        .into_iter()
        .filter_map(|g| {
            let query = g.get("query")?.as_str()?.to_string();
            let raw_c = g.get("color").and_then(Value::as_str).unwrap_or("blue");
            let color = if COLORS.contains(&raw_c) {
                raw_c.to_string()
            } else {
                "blue".to_string()
            };
            Some(GroupRule { query, color })
        })
        .collect()
}

fn try_reuse_topology(sim: &mut BrainSim, adopted_groups: &[GroupRule]) -> Option<Value> {
    let (vis_nodes, vis_edges) = sim.visible();
    if !sim.same_topology(&vis_nodes, &vis_edges) {
        return None;
    }
    let updates: Vec<TopoNodeUpdate> = vis_nodes
        .iter()
        .filter_map(|rn| {
            sim.by_id.get(&rn.path).map(|&idx| {
                (
                    idx,
                    rn.title.clone(),
                    rn.kind.clone(),
                    rn.color.clone(),
                    rn.path.clone(),
                    sim.group_color(rn),
                )
            })
        })
        .collect();
    for (idx, title, kind, color, path, tint) in updates {
        let n = &mut sim.nodes[idx];
        n.title = title;
        n.kind = kind;
        n.color = color;
        n.path = path;
        n.tint = tint;
    }
    Some(json!({
        "sameTopology": true,
        "stat": sim.stat_payload(),
        "adoptedGroups": adopted_groups
    }))
}

fn set_data(sim: &mut BrainSim, p: &Value) -> Value {
    if let Some(c) = p.get("colors") {
        apply_colors(sim, c);
    }
    if let Some(o) = p.get("opts") {
        apply_opts(sim, o);
    }
    let fresh = p.get("fresh").and_then(Value::as_bool).unwrap_or(false);
    let now_ms = p.get("nowMs").and_then(Value::as_f64).unwrap_or(0.0);
    let graph = p.get("graph").unwrap_or(&Value::Null);
    sim.raw_brain = graph
        .get("brain")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    sim.raw_nodes = graph
        .get("nodes")
        .and_then(|v| serde_json::from_value::<Vec<RawNode>>(v.clone()).ok())
        .unwrap_or_default();
    sim.raw_edges = graph
        .get("edges")
        .and_then(|v| serde_json::from_value::<Vec<RawEdge>>(v.clone()).ok())
        .unwrap_or_default();

    let adopted_groups = parse_adopted_groups(graph);
    let can_adopt = p.get("canAdopt").and_then(Value::as_bool).unwrap_or(true);
    if fresh {
        sim.by_id.clear();
        sim.nodes.clear();
        sim.links.clear();
        sim.hover = None;
        sim.drag_node = None;
        sim.timelapse = None;
        sim.focus_path.clear();
    }
    if can_adopt {
        sim.groups.clone_from(&adopted_groups);
    }

    if !fresh && !sim.nodes.is_empty() && sim.timelapse.is_none() {
        if let Some(reused) = try_reuse_topology(sim, &adopted_groups) {
            return reused;
        }
    }

    sim.rebuild(now_ms);
    if fresh {
        sim.rot_drag = None;
        sim.spin_x = 0.0;
        sim.spin_y = 0.0;
        if sim.display.d3 {
            sim.mix3 = 1.0;
            sim.rot_mat = BrainSim::tilt_matrix();
            sim.rot_goal = None;
            sim.flatten = false;
            sim.pivoted = true;
        }
        sim.alpha = 1.0;
        sim.alpha_target = 0.0;
        let settle_max = if sim.nodes.len() > 250 { 120 } else { 260 };
        for _ in 0..settle_max {
            if sim.nodes.is_empty() || sim.alpha <= 0.015 {
                break;
            }
            sim.tick();
        }
        sim.want_fit = true;
        for (i, n) in sim.nodes.iter_mut().enumerate() {
            #[allow(clippy::cast_precision_loss)]
            let delay = (i.min(60) * 7) as f64;
            n.born = now_ms + delay;
        }
    } else {
        sim.alpha = sim.alpha.max(0.3);
    }

    json!({
        "sameTopology": false,
        "stat": sim.stat_payload(),
        "adoptedGroups": adopted_groups
    })
}

fn animate_timelapse(sim: &mut BrainSim, now_ms: f64) -> Value {
    let mut notes: Vec<(&str, f64)> = sim
        .raw_nodes
        .iter()
        .filter(|n| n.kind == "note")
        .map(|n| (n.path.as_str(), n.ctime))
        .collect();
    notes.sort_by(|a, b| a.1.total_cmp(&b.1));
    if notes.is_empty() {
        return json!({ "started": false });
    }
    let total = notes.len();
    let order: HashMap<String, usize> = notes
        .into_iter()
        .enumerate()
        .map(|(i, (path, _))| (path.to_string(), i))
        .collect();
    #[allow(clippy::cast_precision_loss)]
    let every = (4800.0_f64 / (total as f64)).clamp(30.0, 420.0);
    sim.by_id.clear();
    sim.nodes.clear();
    sim.links.clear();
    sim.timelapse = Some(TimelapseState {
        order,
        count: 0,
        total,
        t: 0.0,
        every,
    });
    sim.alpha = 1.0;
    sim.rebuild(now_ms);
    sim.cam_goal = true;
    json!({ "started": true, "stat": sim.stat_payload() })
}

/// Dispatch `ui.brain.*` RPC operations.
#[allow(clippy::too_many_lines)]
pub fn dispatch(op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "ui.brain.shell" => Ok(shell_html()),
        "ui.brain.tree_html" => Ok(tree_html(p)),
        "ui.brain.groups_html" => {
            let gs = p
                .get("groups")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice);
            Ok(json!({ "html": groups_html(gs) }))
        }
        "ui.brain.colors" => BRAIN_SIM.with(|cell| {
            apply_colors(&mut cell.borrow_mut(), p);
            Ok(json!(true))
        }),
        "ui.brain.set_data" => BRAIN_SIM.with(|cell| Ok(set_data(&mut cell.borrow_mut(), p))),
        "ui.brain.set_opts" => BRAIN_SIM.with(|cell| {
            let mut sim = cell.borrow_mut();
            apply_opts(&mut sim, p);
            let now_ms = p.get("nowMs").and_then(Value::as_f64).unwrap_or(0.0);
            if p.get("refilter").and_then(Value::as_bool).unwrap_or(false) {
                sim.timelapse = None;
                sim.rebuild(now_ms);
                sim.reheat(0.3);
            } else if let Some(a) = p.get("reheat").and_then(Value::as_f64) {
                sim.reheat(a);
            }
            if p.get("sync3d").and_then(Value::as_bool).unwrap_or(false) {
                sim.sync_3d();
            }
            Ok(sim.stat_payload())
        }),
        "ui.brain.focus" => BRAIN_SIM.with(|cell| {
            let mut sim = cell.borrow_mut();
            let next = p.get("path").and_then(Value::as_str).unwrap_or("");
            let now_ms = p.get("nowMs").and_then(Value::as_f64).unwrap_or(0.0);
            let changed = next != sim.focus_path;
            sim.focus_path = next.to_string();
            if changed && sim.filters.local {
                sim.rebuild(now_ms);
                sim.reheat(0.3);
            }
            Ok(sim.stat_payload())
        }),
        "ui.brain.fit" => BRAIN_SIM.with(|cell| {
            cell.borrow_mut().want_fit = true;
            Ok(json!(true))
        }),
        "ui.brain.hidden" => BRAIN_SIM.with(|cell| {
            cell.borrow_mut().hidden();
            Ok(json!(true))
        }),
        "ui.brain.animate" => BRAIN_SIM.with(|cell| {
            let now_ms = p.get("nowMs").and_then(Value::as_f64).unwrap_or(0.0);
            Ok(animate_timelapse(&mut cell.borrow_mut(), now_ms))
        }),
        "ui.brain.calm" => BRAIN_SIM.with(|cell| {
            let sim = cell.borrow();
            Ok(json!({ "calm": !sim.animating && sim.alpha <= ALPHA_MIN }))
        }),
        "ui.brain.stat" => BRAIN_SIM.with(|cell| Ok(cell.borrow().stat_payload())),
        "ui.brain.frame" => BRAIN_SIM.with(|cell| Ok(draw::step_frame(&mut cell.borrow_mut(), p))),
        "ui.brain.pointer_down" => BRAIN_SIM.with(|cell| {
            let px = p.get("px").and_then(Value::as_f64).unwrap_or(0.0);
            let py = p.get("py").and_then(Value::as_f64).unwrap_or(0.0);
            let btn = p.get("button").and_then(Value::as_i64).unwrap_or(0);
            let now_ms = p.get("nowMs").and_then(Value::as_f64).unwrap_or(0.0);
            Ok(cell.borrow_mut().pointer_down(px, py, btn, now_ms))
        }),
        "ui.brain.pointer_move" => BRAIN_SIM.with(|cell| {
            let px = p.get("px").and_then(Value::as_f64).unwrap_or(0.0);
            let py = p.get("py").and_then(Value::as_f64).unwrap_or(0.0);
            let now_ms = p.get("nowMs").and_then(Value::as_f64).unwrap_or(0.0);
            Ok(cell.borrow_mut().pointer_move(px, py, now_ms))
        }),
        "ui.brain.pointer_up" => BRAIN_SIM.with(|cell| {
            let px = p.get("px").and_then(Value::as_f64).unwrap_or(0.0);
            let py = p.get("py").and_then(Value::as_f64).unwrap_or(0.0);
            let now_ms = p.get("nowMs").and_then(Value::as_f64).unwrap_or(0.0);
            Ok(cell.borrow_mut().pointer_up(px, py, now_ms))
        }),
        "ui.brain.pointer_leave" => BRAIN_SIM.with(|cell| {
            let mut sim = cell.borrow_mut();
            if sim.drag_node.is_none() && sim.panning.is_none() && sim.rot_drag.is_none() {
                sim.hover = None;
            }
            Ok(json!(true))
        }),
        "ui.brain.wheel" => BRAIN_SIM.with(|cell| {
            let px = p.get("px").and_then(Value::as_f64).unwrap_or(0.0);
            let py = p.get("py").and_then(Value::as_f64).unwrap_or(0.0);
            let dy = p.get("deltaY").and_then(Value::as_f64).unwrap_or(0.0);
            let mode = p.get("deltaMode").and_then(Value::as_u64).unwrap_or(0);
            cell.borrow_mut().wheel(px, py, dy, mode);
            Ok(json!(true))
        }),
        "ui.brain.dblclick" => BRAIN_SIM.with(|cell| {
            let px = p.get("px").and_then(Value::as_f64).unwrap_or(0.0);
            let py = p.get("py").and_then(Value::as_f64).unwrap_or(0.0);
            cell.borrow_mut().dblclick(px, py);
            Ok(json!(true))
        }),
        "ui.brain.parse_colors" => BRAIN_SIM.with(|cell| {
            let parsed = parse_css_colors(p);
            apply_colors(&mut cell.borrow_mut(), &parsed);
            Ok(parsed)
        }),
        "ui.brain.defaults" => Ok(default_opts()),
        "ui.brain.empty_spec" => Ok(empty_view_spec(p)),
        _ => Err(format!("unknown brain op: {op}")),
    }
}

fn parse_css_rgb(raw: &str, fallback: [u8; 3]) -> [u8; 3] {
    let s = raw.trim();
    if let Some(hex) = s.strip_prefix('#') {
        if hex.len() == 6
            && let (Ok(r), Ok(g), Ok(b)) = (
                u8::from_str_radix(&hex[0..2], 16),
                u8::from_str_radix(&hex[2..4], 16),
                u8::from_str_radix(&hex[4..6], 16),
            )
        {
            return [r, g, b];
        }
        if hex.len() == 3 {
            let d = |i: usize| u8::from_str_radix(&hex[i..=i], 16).map(|v| v * 17).ok();
            if let (Some(r), Some(g), Some(b)) = (d(0), d(1), d(2)) {
                return [r, g, b];
            }
        }
    }
    if let Some(inner) = s.strip_prefix("rgb(").or_else(|| s.strip_prefix("rgba(")) {
        let nums: Vec<u8> = inner
            .split([',', ' ', ')'])
            .filter_map(|t| t.trim().parse::<u8>().ok())
            .take(3)
            .collect();
        if nums.len() == 3 {
            return [nums[0], nums[1], nums[2]];
        }
    }
    fallback
}

fn parse_css_colors(p: &Value) -> Value {
    let g = |k: &str| p.get(k).and_then(Value::as_str).unwrap_or("");
    let node = parse_css_rgb(g("node"), [179, 179, 179]);
    let line = parse_css_rgb(g("line"), [63, 63, 63]);
    let text = parse_css_rgb(g("text"), [218, 218, 218]);
    let accent = parse_css_rgb(g("accent"), [139, 124, 246]);
    let faint = parse_css_rgb(g("faint"), [124, 124, 124]);
    let mut palette = serde_json::Map::new();
    if let Some(pal) = p.get("palette").and_then(Value::as_object) {
        for (name, v) in pal {
            palette.insert(name.clone(), json!(parse_css_rgb(v.as_str().unwrap_or(""), node)));
        }
    }
    json!({ "node": node, "line": line, "text": text, "accent": accent, "faint": faint, "palette": palette })
}

fn default_opts() -> Value {
    let center = 1.0 - (0.1_f64 * 0.99 + 0.01).ln() / 0.01_f64.ln();
    json!({
        "filters": { "search": "", "orphans": true, "existingOnly": false, "local": false, "depth": 1 },
        "groups": [],
        "display": { "arrows": false, "textFade": 0, "nodeSize": 1, "linkSize": 1, "d3": false },
        "forces": { "center": center, "repel": 10, "link": 1, "distance": 250 },
        "open": { "filters": false, "groups": false, "display": false, "forces": false }
    })
}

fn empty_view_spec(p: &Value) -> Value {
    let open = p.get("open").and_then(Value::as_bool).unwrap_or(false);
    if !open {
        return json!({ "hidden": true, "kind": "" });
    }
    let proj_count = p.get("projCount").and_then(Value::as_u64).unwrap_or(0);
    let active_exists = p.get("activeExists").and_then(Value::as_bool).unwrap_or(false);
    let brain_count = p.get("brainCount").and_then(Value::as_u64).unwrap_or(0);
    let nodes_len = p.get("nodesLen").and_then(Value::as_u64).unwrap_or(0);
    let raw_len = p.get("rawNodesLen").and_then(Value::as_u64).unwrap_or(0);
    let kind = if proj_count == 0 {
        "folder"
    } else if active_exists && brain_count == 0 {
        "brain"
    } else if !active_exists {
        "missing"
    } else if nodes_len == 0 && raw_len > 0 {
        "filtered"
    } else {
        ""
    };
    let hidden = kind.is_empty() || kind == "missing";
    let label = match kind {
        "folder" => "New Folder",
        "brain" => "New brain",
        "filtered" => "Nothing in this view",
        _ => "",
    };
    json!({ "hidden": hidden, "kind": kind, "label": label })
}
