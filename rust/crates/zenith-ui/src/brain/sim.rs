//! Force-directed 2D/3D Obsidian graph simulation with Barnes-Hut trees and spatial hash-grid collision.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

use super::query::{COLORS, GroupRule, RawEdge, RawNode, matches_tokens, parse_query};

pub const EXACT_MAX: usize = 700;
const THETA2: f64 = 0.81;
const COLLIDE_D: f64 = 120.0;
const COLLIDE_D2: f64 = 14400.0;
const INV_CELL: f64 = 1.0 / COLLIDE_D;
const BH_MAX_DEPTH: usize = 24;
pub const ALPHA_MIN: f64 = 0.001;
const ALPHA_DECAY: f64 = 0.022_762_779_044_237_5; // 1 - 0.001^(1/300)
const VEL_DECAY: f64 = 0.6;
pub const DIM: f64 = 0.2;
const TILT_X: f64 = 0.34;
const TILT_Y: f64 = -0.62;
const TURN: f64 = 0.0062;

pub fn jne(p: f64) -> f64 {
    let t = 0.01_f64;
    (t.powf(1.0 - p) - t) / (1.0 - t)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterOpts {
    #[serde(default)]
    pub search: String,
    #[serde(default = "yes")]
    pub orphans: bool,
    #[serde(default)]
    pub existing_only: bool,
    #[serde(default)]
    pub local: bool,
    #[serde(default = "one_i")]
    pub depth: usize,
}

fn yes() -> bool {
    true
}
fn one_i() -> usize {
    1
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayOpts {
    #[serde(default)]
    pub arrows: bool,
    #[serde(default)]
    pub text_fade: f64,
    #[serde(default = "one_f")]
    pub node_size: f64,
    #[serde(default = "one_f")]
    pub link_size: f64,
    #[serde(default)]
    pub d3: bool,
}

fn one_f() -> f64 {
    1.0
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ForceOpts {
    #[serde(default = "def_center")]
    pub center: f64,
    #[serde(default = "ten_f")]
    pub repel: f64,
    #[serde(default = "one_f")]
    pub link: f64,
    #[serde(default = "dist_f")]
    pub distance: f64,
}

fn def_center() -> f64 {
    // 1 - ln(0.1*0.99 + 0.01)/ln(0.01)
    let t = 0.01_f64;
    1.0 - (0.1 * (1.0 - t) + t).ln() / t.ln()
}
fn ten_f() -> f64 {
    10.0
}
fn dist_f() -> f64 {
    250.0
}

impl Default for FilterOpts {
    fn default() -> Self {
        Self {
            search: String::new(),
            orphans: true,
            existing_only: false,
            local: false,
            depth: 1,
        }
    }
}

impl Default for DisplayOpts {
    fn default() -> Self {
        Self {
            arrows: false,
            text_fade: 0.0,
            node_size: 1.0,
            link_size: 1.0,
            d3: false,
        }
    }
}

impl Default for ForceOpts {
    fn default() -> Self {
        Self {
            center: def_center(),
            repel: 10.0,
            link: 1.0,
            distance: 250.0,
        }
    }
}

#[derive(Clone, Debug)]
pub struct SimNode {
    pub id: String,
    pub title: String,
    pub kind: String,
    pub color: String,
    pub path: String,
    pub tint: Option<[u8; 3]>,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub vx: f64,
    pub vy: f64,
    pub vz: f64,
    pub fx: Option<f64>,
    pub fy: Option<f64>,
    pub fz: Option<f64>,
    pub fade: f64,
    pub move_text: f64,
    pub born: f64,
    pub deg: usize,
    pub base_size: f64,
    pub r: f64,
    pub sx: f64,
    pub sy: f64,
    pub sz: f64,
    pub sf: f64,
}

#[derive(Clone, Debug)]
pub struct SimLink {
    pub s: usize,
    pub t: usize,
    pub a: f64,
    pub both: bool,
}

#[derive(Clone, Debug, Default)]
pub struct PaletteColors {
    pub node: [u8; 3],
    pub line: [u8; 3],
    pub text: [u8; 3],
    pub accent: [u8; 3],
    pub faint: [u8; 3],
    pub palette: HashMap<String, [u8; 3]>,
}

#[derive(Clone, Debug)]
pub struct DragRot {
    pub x: f64,
    pub y: f64,
    pub t: f64,
    pub vx: f64,
    pub vy: f64,
}

#[derive(Clone, Debug)]
pub struct PanDrag {
    pub x: f64,
    pub y: f64,
    pub pan_x: f64,
    pub pan_y: f64,
}

#[derive(Clone, Debug)]
pub struct TimelapseState {
    pub order: HashMap<String, usize>,
    pub count: usize,
    pub total: usize,
    pub t: f64,
    pub every: f64,
}

#[derive(Debug)]
#[allow(clippy::struct_excessive_bools)]
pub struct BrainSim {
    pub rng: u64,
    pub raw_brain: String,
    pub raw_nodes: Vec<RawNode>,
    pub raw_edges: Vec<RawEdge>,
    pub nodes: Vec<SimNode>,
    pub links: Vec<SimLink>,
    pub by_id: HashMap<String, usize>,
    pub filters: FilterOpts,
    pub groups: Vec<GroupRule>,
    pub display: DisplayOpts,
    pub forces: ForceOpts,
    pub colors: PaletteColors,
    pub focus_path: String,
    pub timelapse: Option<TimelapseState>,
    pub want_fit: bool,
    pub w: f64,
    pub h: f64,
    pub cx: f64,
    pub cy: f64,
    pub dpr: f64,
    pub scale: f64,
    pub target_scale: f64,
    pub pan_x: f64,
    pub pan_y: f64,
    pub zoom_x: f64,
    pub zoom_y: f64,
    pub hover: Option<usize>,
    pub drag_node: Option<usize>,
    pub drag_moved: bool,
    pub drag_start: [f64; 2],
    pub grab_2d: [f64; 2],
    pub grab_3d: Option<[f64; 3]>,
    pub panning: Option<PanDrag>,
    pub cam_goal: bool,
    pub alpha: f64,
    pub alpha_target: f64,
    pub acc: f64,
    pub animating: bool,
    pub rot_mat: [f64; 9],
    pub rot_goal: Option<[f64; 9]>,
    pub mix3: f64,
    pub flatten: bool,
    pub pivoted: bool,
    pub rot_drag: Option<DragRot>,
    pub spin_x: f64,
    pub spin_y: f64,
    pub topo_gen: u64,
    pub sorted_gen: i64,
    pub pivot: [f64; 3],
    pub bound: f64,
    pub order: Vec<usize>,
    pub depth_arr: Vec<f64>,
    // Spatial scratch buffers
    pub qt_x: Vec<f64>,
    pub qt_y: Vec<f64>,
    pub qt_z: Vec<f64>,
    pub qt_half: Vec<f64>,
    pub qt_mx: Vec<f64>,
    pub qt_my: Vec<f64>,
    pub qt_mz: Vec<f64>,
    pub qt_mass: Vec<i32>,
    pub qt_head: Vec<i32>,
    pub qt_child: Vec<i32>,
    pub q_next: Vec<i32>,
    pub gx_arr: Vec<i32>,
    pub gy_arr: Vec<i32>,
    pub gz_arr: Vec<i32>,
    pub grid_next: Vec<i32>,
    pub grid_head: Vec<i32>,
}

impl Default for BrainSim {
    fn default() -> Self {
        Self::new()
    }
}

impl BrainSim {
    pub fn new() -> Self {
        Self {
            rng: 0x9e37_79b9_7f4a_7c15,
            raw_brain: String::new(),
            raw_nodes: Vec::new(),
            raw_edges: Vec::new(),
            nodes: Vec::new(),
            links: Vec::new(),
            by_id: HashMap::new(),
            filters: FilterOpts::default(),
            groups: Vec::new(),
            display: DisplayOpts::default(),
            forces: ForceOpts::default(),
            colors: PaletteColors {
                node: [179, 179, 179],
                line: [63, 63, 63],
                text: [218, 218, 218],
                accent: [139, 124, 246],
                faint: [124, 124, 124],
                palette: HashMap::new(),
            },
            focus_path: String::new(),
            timelapse: None,
            want_fit: false,
            w: 800.0,
            h: 600.0,
            cx: 400.0,
            cy: 300.0,
            dpr: 1.0,
            scale: 1.0,
            target_scale: 1.0,
            pan_x: 0.0,
            pan_y: 0.0,
            zoom_x: 0.0,
            zoom_y: 0.0,
            hover: None,
            drag_node: None,
            drag_moved: false,
            drag_start: [0.0, 0.0],
            grab_2d: [0.0, 0.0],
            grab_3d: None,
            panning: None,
            cam_goal: false,
            alpha: 1.0,
            alpha_target: 0.0,
            acc: 0.0,
            animating: true,
            rot_mat: [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0],
            rot_goal: None,
            mix3: 0.0,
            flatten: false,
            pivoted: false,
            rot_drag: None,
            spin_x: 0.0,
            spin_y: 0.0,
            topo_gen: 0,
            sorted_gen: -1,
            pivot: [0.0, 0.0, 0.0],
            bound: 400.0,
            order: Vec::new(),
            depth_arr: Vec::new(),
            qt_x: Vec::new(),
            qt_y: Vec::new(),
            qt_z: Vec::new(),
            qt_half: Vec::new(),
            qt_mx: Vec::new(),
            qt_my: Vec::new(),
            qt_mz: Vec::new(),
            qt_mass: Vec::new(),
            qt_head: Vec::new(),
            qt_child: Vec::new(),
            q_next: Vec::new(),
            gx_arr: Vec::new(),
            gy_arr: Vec::new(),
            gz_arr: Vec::new(),
            grid_next: Vec::new(),
            grid_head: vec![-1; 4096],
        }
    }

    pub fn rand01(&mut self) -> f64 {
        let mut x = self.rng;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.rng = x;
        #[allow(clippy::cast_precision_loss)]
        let u = ((x >> 11) as f64) / ((1_u64 << 53) as f64);
        u
    }

    pub fn jiggle(&mut self) -> f64 {
        (self.rand01() - 0.5) * 1e-6
    }

    pub fn size_of(&self, n: &SimNode) -> f64 {
        self.display.node_size * n.base_size
    }

    pub fn in_3d(&self) -> bool {
        self.display.d3 || self.mix3 > 0.002 || self.flatten
    }

    pub fn cam_dist(&self) -> f64 {
        (self.bound * 3.4).max(500.0)
    }

    pub fn group_color(&self, rn: &RawNode) -> Option<[u8; 3]> {
        for g in &self.groups {
            let q = g.query.trim();
            if !q.is_empty() {
                let toks = parse_query(q);
                if matches_tokens(rn, &toks) {
                    if let Some(&col) = self.colors.palette.get(&g.color) {
                        return Some(col);
                    }
                    return None;
                }
            }
        }
        if !rn.color.is_empty() {
            if let Some(&col) = self.colors.palette.get(&rn.color) {
                return Some(col);
            }
        }
        None
    }

    pub fn visible(&self) -> (Vec<&RawNode>, Vec<&RawEdge>) {
        let mut ns: Vec<&RawNode> = self.raw_nodes.iter().collect();
        let mut es: Vec<&RawEdge> = self.raw_edges.iter().collect();

        if let Some(tl) = &self.timelapse {
            let shown: HashSet<&str> = ns
                .iter()
                .filter(|n| {
                    n.kind == "note" && tl.order.get(&n.path).is_some_and(|&idx| idx < tl.count)
                })
                .map(|n| n.path.as_str())
                .collect();
            ns.retain(|n| {
                shown.contains(n.path.as_str())
                    || (n.kind == "unresolved"
                        && es
                            .iter()
                            .any(|e| e.target == n.path && shown.contains(e.source.as_str())))
            });
        }

        if self.filters.existing_only {
            ns.retain(|n| n.kind == "note");
        }
        let sq = self.filters.search.trim();
        if !sq.is_empty() {
            let toks = parse_query(sq);
            ns.retain(|n| matches_tokens(n, &toks));
        }

        let mut keep: HashSet<&str> = ns.iter().map(|n| n.path.as_str()).collect();
        es.retain(|e| keep.contains(e.source.as_str()) && keep.contains(e.target.as_str()));

        let centre = if !self.focus_path.is_empty() && keep.contains(self.focus_path.as_str()) {
            self.focus_path.as_str()
        } else if keep.contains("Home.md") {
            "Home.md"
        } else {
            ""
        };

        if self.filters.local && !centre.is_empty() {
            let mut near: HashSet<&str> = HashSet::new();
            near.insert(centre);
            let mut ring: Vec<&str> = vec![centre];
            for _ in 0..self.filters.depth {
                let mut next = Vec::new();
                for e in &es {
                    if near.contains(e.source.as_str()) && !near.contains(e.target.as_str()) {
                        near.insert(e.target.as_str());
                        next.push(e.target.as_str());
                    }
                    if near.contains(e.target.as_str()) && !near.contains(e.source.as_str()) {
                        near.insert(e.source.as_str());
                        next.push(e.source.as_str());
                    }
                }
                ring = next;
                if ring.is_empty() {
                    break;
                }
            }
            ns.retain(|n| near.contains(n.path.as_str()));
            keep = ns.iter().map(|n| n.path.as_str()).collect();
            es.retain(|e| keep.contains(e.source.as_str()) && keep.contains(e.target.as_str()));
        }

        if !self.filters.orphans {
            let mut linked: HashSet<&str> = HashSet::new();
            for e in &es {
                linked.insert(e.source.as_str());
                linked.insert(e.target.as_str());
            }
            ns.retain(|n| linked.contains(n.path.as_str()));
        }

        (ns, es)
    }

    pub fn same_topology(&self, ns: &[&RawNode], es: &[&RawEdge]) -> bool {
        if ns.len() != self.nodes.len() || es.len() != self.links.len() {
            return false;
        }
        if !ns.iter().all(|n| self.by_id.contains_key(&n.path)) {
            return false;
        }
        let ordered = es.iter().enumerate().all(|(i, e)| {
            let l = &self.links[i];
            self.nodes[l.s].id == e.source && self.nodes[l.t].id == e.target && l.both == e.both
        });
        if ordered {
            return true;
        }
        let link_keys: HashSet<(&str, &str, bool)> = self
            .links
            .iter()
            .map(|l| {
                (
                    self.nodes[l.s].id.as_str(),
                    self.nodes[l.t].id.as_str(),
                    l.both,
                )
            })
            .collect();
        if link_keys.len() != self.links.len() {
            return false;
        }
        es.iter()
            .all(|e| link_keys.contains(&(e.source.as_str(), e.target.as_str(), e.both)))
    }

    #[allow(clippy::too_many_lines)]
    pub fn rebuild(&mut self, now_ms: f64) {
        let (vis_nodes, vis_edges) = self.visible();
        let owned_nodes: Vec<RawNode> = vis_nodes.into_iter().cloned().collect();
        let owned_edges: Vec<RawEdge> = vis_edges.into_iter().cloned().collect();

        let prev_map = std::mem::take(&mut self.by_id);
        let prev_nodes = std::mem::take(&mut self.nodes);
        let hover_id = self
            .hover
            .and_then(|i| prev_nodes.get(i))
            .map(|n| n.id.clone());
        let drag_id = self
            .drag_node
            .and_then(|i| prev_nodes.get(i))
            .map(|n| n.id.clone());

        let mut next_nodes: Vec<SimNode> = Vec::with_capacity(owned_nodes.len());
        let mut next_by_id: HashMap<String, usize> = HashMap::with_capacity(owned_nodes.len());
        let mut fresh = 0usize;

        for (idx, rn) in owned_nodes.iter().enumerate() {
            let tint = self.group_color(rn);
            let node = if let Some(&old_idx) = prev_map.get(&rn.path) {
                let mut existing = prev_nodes[old_idx].clone();
                existing.title.clone_from(&rn.title);
                existing.kind.clone_from(&rn.kind);
                existing.color.clone_from(&rn.color);
                existing.path.clone_from(&rn.path);
                existing.tint = tint;
                existing.deg = 0;
                existing
            } else {
                #[allow(clippy::cast_precision_loss)]
                let born = now_ms + (fresh as f64) * 6.0;
                fresh += 1;
                SimNode {
                    id: rn.path.clone(),
                    title: rn.title.clone(),
                    kind: rn.kind.clone(),
                    color: rn.color.clone(),
                    path: rn.path.clone(),
                    tint,
                    x: f64::NAN,
                    y: f64::NAN,
                    z: 0.0,
                    vx: 0.0,
                    vy: 0.0,
                    vz: 0.0,
                    fx: None,
                    fy: None,
                    fz: None,
                    fade: 1.0,
                    move_text: 0.0,
                    born,
                    deg: 0,
                    base_size: 8.0,
                    r: 0.0,
                    sx: 0.0,
                    sy: 0.0,
                    sz: 0.0,
                    sf: 1.0,
                }
            };
            next_by_id.insert(rn.path.clone(), idx);
            next_nodes.push(node);
        }

        if fresh > 0 {
            let mut neighbours: HashMap<usize, Vec<usize>> = HashMap::new();
            for e in &owned_edges {
                let (Some(&si), Some(&ti)) = (next_by_id.get(&e.source), next_by_id.get(&e.target))
                else {
                    continue;
                };
                if !next_nodes[si].x.is_finite() {
                    neighbours.entry(si).or_default().push(ti);
                }
                if !next_nodes[ti].x.is_finite() {
                    neighbours.entry(ti).or_default().push(si);
                }
            }
            let spread_z = self.forces.distance * 0.5;
            let golden = std::f64::consts::PI * (3.0 - 5.0_f64.sqrt());
            for i in 0..next_nodes.len() {
                if next_nodes[i].x.is_finite() {
                    continue;
                }
                let mut sx = 0.0;
                let mut sy = 0.0;
                let mut sz = 0.0;
                let mut cnt = 0usize;
                if let Some(list) = neighbours.get(&i) {
                    for &m in list {
                        let mn = &next_nodes[m];
                        if mn.x.is_finite() {
                            sx += mn.x;
                            sy += mn.y;
                            sz += mn.z;
                            cnt += 1;
                        }
                    }
                }
                if cnt > 0 {
                    #[allow(clippy::cast_precision_loss)]
                    let cf = cnt as f64;
                    let rx = (self.rand01() - 0.5) * 40.0;
                    let ry = (self.rand01() - 0.5) * 40.0;
                    let rz = if self.display.d3 {
                        (self.rand01() - 0.5) * 40.0
                    } else {
                        0.0
                    };
                    next_nodes[i].x = sx / cf + rx;
                    next_nodes[i].y = sy / cf + ry;
                    next_nodes[i].z = if self.display.d3 { sz / cf + rz } else { 0.0 };
                } else {
                    #[allow(clippy::cast_precision_loss)]
                    let idx1 = (i + 1) as f64;
                    let rad = 10.0 * (0.5 + idx1).sqrt();
                    let ang = idx1 * golden;
                    let rz = if self.display.d3 {
                        (self.rand01() - 0.5) * spread_z
                    } else {
                        0.0
                    };
                    next_nodes[i].x = rad * ang.cos();
                    next_nodes[i].y = rad * ang.sin();
                    next_nodes[i].z = rz;
                }
            }
        }

        let mut next_links = Vec::with_capacity(owned_edges.len());
        for e in &owned_edges {
            let (Some(&si), Some(&ti)) = (next_by_id.get(&e.source), next_by_id.get(&e.target))
            else {
                continue;
            };
            next_links.push(SimLink {
                s: si,
                t: ti,
                a: 1.0,
                both: e.both,
            });
            next_nodes[si].deg += 1;
            next_nodes[ti].deg += 1;
        }

        for n in &mut next_nodes {
            #[allow(clippy::cast_precision_loss)]
            let d1 = (n.deg + 1) as f64;
            n.base_size = (d1.sqrt() * 3.0).clamp(8.0, 30.0);
        }

        self.hover = hover_id.and_then(|id| next_by_id.get(&id).copied());
        self.drag_node = drag_id.and_then(|id| next_by_id.get(&id).copied());
        self.by_id = next_by_id;
        self.nodes = next_nodes;
        self.links = next_links;
        self.topo_gen += 1;
    }

    pub fn reheat(&mut self, a: f64) {
        if a > self.alpha {
            self.alpha = a;
        }
    }

    fn ensure_spatial(&mut self, n: usize) {
        if self.q_next.len() < n {
            self.q_next.resize(n, -1);
            self.gx_arr.resize(n, 0);
            self.gy_arr.resize(n, 0);
            self.gz_arr.resize(n, 0);
            self.grid_next.resize(n, -1);
        }
        let mut h = self.grid_head.len().max(4096);
        while h < n * 4 {
            h *= 2;
        }
        if h > self.grid_head.len() {
            self.grid_head.resize(h, -1);
        }
    }

    fn alloc_bh_cell(&mut self, cx: f64, cy: f64, cz: f64, half: f64) -> usize {
        let c = self.qt_x.len();
        self.qt_x.push(cx);
        self.qt_y.push(cy);
        self.qt_z.push(cz);
        self.qt_half.push(half);
        self.qt_mx.push(0.0);
        self.qt_my.push(0.0);
        self.qt_mz.push(0.0);
        self.qt_mass.push(0);
        self.qt_head.push(-1);
        for _ in 0..8 {
            self.qt_child.push(-1);
        }
        c
    }

    fn reset_bh(&mut self, cx: f64, cy: f64, cz: f64, half: f64) {
        self.qt_x.clear();
        self.qt_y.clear();
        self.qt_z.clear();
        self.qt_half.clear();
        self.qt_mx.clear();
        self.qt_my.clear();
        self.qt_mz.clear();
        self.qt_mass.clear();
        self.qt_head.clear();
        self.qt_child.clear();
        let _ = self.alloc_bh_cell(cx, cy, cz, half);
    }

    #[allow(clippy::too_many_lines)]
    fn repel2(&mut self, k_alpha: f64) {
        let n = self.nodes.len();
        if n <= EXACT_MAX {
            for i in 0..n {
                for j in (i + 1)..n {
                    let mut dx = self.nodes[j].x - self.nodes[i].x;
                    let mut dy = self.nodes[j].y - self.nodes[i].y;
                    if dx == 0.0 {
                        dx = self.jiggle();
                    }
                    if dy == 0.0 {
                        dy = self.jiggle();
                    }
                    let mut d2 = dx * dx + dy * dy;
                    if d2 < 900.0 {
                        d2 = (900.0_f64 * d2).sqrt();
                    }
                    let w = k_alpha / d2;
                    self.nodes[i].vx += dx * w;
                    self.nodes[i].vy += dy * w;
                    self.nodes[j].vx -= dx * w;
                    self.nodes[j].vy -= dy * w;
                }
            }
            return;
        }
        self.ensure_spatial(n);
        let (mut min_x, mut min_y, mut max_x, mut max_y) = (
            f64::INFINITY,
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::NEG_INFINITY,
        );
        for a in &self.nodes {
            min_x = min_x.min(a.x);
            max_x = max_x.max(a.x);
            min_y = min_y.min(a.y);
            max_y = max_y.max(a.y);
        }
        let half = (max_x - min_x).max(max_y - min_y).max(1.0) * 0.501;
        self.reset_bh(
            f64::midpoint(min_x, max_x),
            f64::midpoint(min_y, max_y),
            0.0,
            half,
        );

        for i in 0..n {
            let ax = self.nodes[i].x;
            let ay = self.nodes[i].y;
            let mut c = 0usize;
            let mut depth = 0usize;
            loop {
                self.qt_mx[c] += ax;
                self.qt_my[c] += ay;
                self.qt_mass[c] += 1;
                let head = self.qt_head[c];
                if head == -1 {
                    #[allow(clippy::cast_possible_wrap, clippy::cast_possible_truncation)]
                    {
                        self.qt_head[c] = i as i32;
                    }
                    self.q_next[i] = -1;
                    break;
                }
                if head >= 0 {
                    #[allow(clippy::cast_sign_loss)]
                    let first = &self.nodes[head as usize];
                    if depth >= BH_MAX_DEPTH
                        || ((first.x - ax).abs() < 1e-6 && (first.y - ay).abs() < 1e-6)
                    {
                        self.q_next[i] = head;
                        #[allow(clippy::cast_possible_wrap, clippy::cast_possible_truncation)]
                        {
                            self.qt_head[c] = i as i32;
                        }
                        break;
                    }
                    self.qt_head[c] = -2;
                    let ch_half = self.qt_half[c] * 0.5;
                    let cx = self.qt_x[c];
                    let cy = self.qt_y[c];
                    let mut cur = head;
                    while cur != -1 {
                        #[allow(clippy::cast_sign_loss)]
                        let cu = cur as usize;
                        let nxt = self.q_next[cu];
                        let (cnx, cny) = (self.nodes[cu].x, self.nodes[cu].y);
                        let q = usize::from(cnx >= cx) | (usize::from(cny >= cy) << 1);
                        let ch = self.ensure_quad_child(c, q, cx, cy, ch_half);
                        self.qt_mx[ch] += cnx;
                        self.qt_my[ch] += cny;
                        self.qt_mass[ch] += 1;
                        self.q_next[cu] = self.qt_head[ch];
                        self.qt_head[ch] = cur;
                        cur = nxt;
                    }
                }
                let ch_half = self.qt_half[c] * 0.5;
                let cx = self.qt_x[c];
                let cy = self.qt_y[c];
                let q = usize::from(ax >= cx) | (usize::from(ay >= cy) << 1);
                c = self.ensure_quad_child(c, q, cx, cy, ch_half);
                depth += 1;
            }
        }

        for c in 0..self.qt_mass.len() {
            let m = self.qt_mass[c];
            if m > 0 {
                let mf = f64::from(m);
                self.qt_mx[c] /= mf;
                self.qt_my[c] /= mf;
            }
        }

        let mut stack = Vec::with_capacity(64);
        for i in 0..n {
            let ax = self.nodes[i].x;
            let ay = self.nodes[i].y;
            stack.clear();
            stack.push(0usize);
            while let Some(c) = stack.pop() {
                let mass = self.qt_mass[c];
                if mass == 0 {
                    continue;
                }
                let head = self.qt_head[c];
                if head == -2 {
                    let dx = self.qt_mx[c] - ax;
                    let dy = self.qt_my[c] - ay;
                    let size = self.qt_half[c] * 2.0;
                    let mut d2 = dx * dx + dy * dy;
                    if size * size < THETA2 * d2 {
                        if d2 < 900.0 {
                            d2 = (900.0_f64 * d2).sqrt();
                        }
                        let w = f64::from(mass) * k_alpha / d2;
                        self.nodes[i].vx += dx * w;
                        self.nodes[i].vy += dy * w;
                    } else {
                        let base = c * 8;
                        for q in 0..4 {
                            let ch = self.qt_child[base + q];
                            if ch >= 0 {
                                #[allow(clippy::cast_sign_loss)]
                                stack.push(ch as usize);
                            }
                        }
                    }
                } else {
                    let mut j = head;
                    while j != -1 {
                        #[allow(clippy::cast_sign_loss)]
                        let ju = j as usize;
                        if ju != i {
                            let mut dx = self.nodes[ju].x - ax;
                            let mut dy = self.nodes[ju].y - ay;
                            if dx == 0.0 {
                                dx = self.jiggle();
                            }
                            if dy == 0.0 {
                                dy = self.jiggle();
                            }
                            let mut d2 = dx * dx + dy * dy;
                            if d2 < 900.0 {
                                d2 = (900.0_f64 * d2).sqrt();
                            }
                            let w = k_alpha / d2;
                            self.nodes[i].vx += dx * w;
                            self.nodes[i].vy += dy * w;
                        }
                        j = self.q_next[ju];
                    }
                }
            }
        }
    }

    fn ensure_quad_child(
        &mut self,
        parent: usize,
        q: usize,
        cx: f64,
        cy: f64,
        ch_half: f64,
    ) -> usize {
        let idx = parent * 8 + q;
        let existing = self.qt_child[idx];
        if existing >= 0 {
            #[allow(clippy::cast_sign_loss)]
            return existing as usize;
        }
        let nx = cx + if q & 1 != 0 { ch_half } else { -ch_half };
        let ny = cy + if q & 2 != 0 { ch_half } else { -ch_half };
        let ch = self.alloc_bh_cell(nx, ny, 0.0, ch_half);
        #[allow(clippy::cast_possible_wrap, clippy::cast_possible_truncation)]
        {
            self.qt_child[idx] = ch as i32;
        }
        ch
    }

    fn collide2(&mut self) {
        let n = self.nodes.len();
        if n <= EXACT_MAX {
            for i in 0..n {
                for j in (i + 1)..n {
                    self.apply_collide2_pair(i, j);
                }
            }
            return;
        }
        self.ensure_spatial(n);
        #[allow(clippy::cast_possible_wrap, clippy::cast_possible_truncation)]
        let mask = (self.grid_head.len() - 1) as i32;
        self.grid_head.fill(-1);
        for i in (0..n).rev() {
            let a = &self.nodes[i];
            #[allow(clippy::cast_possible_truncation)]
            let gx = ((a.x + a.vx) * INV_CELL).floor() as i32;
            #[allow(clippy::cast_possible_truncation)]
            let gy = ((a.y + a.vy) * INV_CELL).floor() as i32;
            self.gx_arr[i] = gx;
            self.gy_arr[i] = gy;
            let h = (gx.wrapping_mul(73_856_093) ^ gy.wrapping_mul(19_349_663)) & mask;
            #[allow(clippy::cast_sign_loss)]
            let hu = h as usize;
            self.grid_next[i] = self.grid_head[hu];
            #[allow(clippy::cast_possible_wrap, clippy::cast_possible_truncation)]
            {
                self.grid_head[hu] = i as i32;
            }
        }
        for i in 0..n {
            let gxi = self.gx_arr[i];
            let gyi = self.gy_arr[i];
            for dx in -1..=1 {
                let nx = gxi + dx;
                for dy in -1..=1 {
                    let ny = gyi + dy;
                    let h = (nx.wrapping_mul(73_856_093) ^ ny.wrapping_mul(19_349_663)) & mask;
                    #[allow(clippy::cast_sign_loss)]
                    let mut j = self.grid_head[h as usize];
                    while j != -1 {
                        #[allow(clippy::cast_sign_loss)]
                        let ju = j as usize;
                        if ju > i && self.gx_arr[ju] == nx && self.gy_arr[ju] == ny {
                            self.apply_collide2_pair(i, ju);
                        }
                        j = self.grid_next[ju];
                    }
                }
            }
        }
    }

    fn apply_collide2_pair(&mut self, i: usize, j: usize) {
        let xi = self.nodes[i].x + self.nodes[i].vx;
        let yi = self.nodes[i].y + self.nodes[i].vy;
        let mut dx = xi - self.nodes[j].x - self.nodes[j].vx;
        let mut dy = yi - self.nodes[j].y - self.nodes[j].vy;
        let mut len2 = dx * dx + dy * dy;
        if len2 >= COLLIDE_D2 {
            return;
        }
        if dx == 0.0 {
            dx = self.jiggle();
            len2 += dx * dx;
        }
        if dy == 0.0 {
            dy = self.jiggle();
            len2 += dy * dy;
        }
        let dist = len2.sqrt();
        let fac = (COLLIDE_D - dist) / dist * 0.5;
        dx *= fac;
        dy *= fac;
        self.nodes[i].vx += dx * 0.5;
        self.nodes[i].vy += dy * 0.5;
        self.nodes[j].vx -= dx * 0.5;
        self.nodes[j].vy -= dy * 0.5;
    }

    #[allow(clippy::too_many_lines)]
    fn repel3(&mut self, k_alpha: f64) {
        let n = self.nodes.len();
        if n <= EXACT_MAX {
            for i in 0..n {
                for j in (i + 1)..n {
                    let mut dx = self.nodes[j].x - self.nodes[i].x;
                    let mut dy = self.nodes[j].y - self.nodes[i].y;
                    let mut dz = self.nodes[j].z - self.nodes[i].z;
                    if dx == 0.0 {
                        dx = self.jiggle();
                    }
                    if dy == 0.0 {
                        dy = self.jiggle();
                    }
                    if dz == 0.0 {
                        dz = self.jiggle();
                    }
                    let mut d2 = dx * dx + dy * dy + dz * dz;
                    if d2 < 900.0 {
                        d2 = (900.0_f64 * d2).sqrt();
                    }
                    let w = k_alpha / d2;
                    self.nodes[i].vx += dx * w;
                    self.nodes[i].vy += dy * w;
                    self.nodes[i].vz += dz * w;
                    self.nodes[j].vx -= dx * w;
                    self.nodes[j].vy -= dy * w;
                    self.nodes[j].vz -= dz * w;
                }
            }
            return;
        }
        self.ensure_spatial(n);
        let (mut min_x, mut min_y, mut min_z) = (f64::INFINITY, f64::INFINITY, f64::INFINITY);
        let (mut max_x, mut max_y, mut max_z) =
            (f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for a in &self.nodes {
            min_x = min_x.min(a.x);
            max_x = max_x.max(a.x);
            min_y = min_y.min(a.y);
            max_y = max_y.max(a.y);
            min_z = min_z.min(a.z);
            max_z = max_z.max(a.z);
        }
        let half = (max_x - min_x)
            .max(max_y - min_y)
            .max(max_z - min_z)
            .max(1.0)
            * 0.501;
        self.reset_bh(
            f64::midpoint(min_x, max_x),
            f64::midpoint(min_y, max_y),
            f64::midpoint(min_z, max_z),
            half,
        );

        for i in 0..n {
            let (ax, ay, az) = (self.nodes[i].x, self.nodes[i].y, self.nodes[i].z);
            let mut c = 0usize;
            let mut depth = 0usize;
            loop {
                self.qt_mx[c] += ax;
                self.qt_my[c] += ay;
                self.qt_mz[c] += az;
                self.qt_mass[c] += 1;
                let head = self.qt_head[c];
                if head == -1 {
                    #[allow(clippy::cast_possible_wrap, clippy::cast_possible_truncation)]
                    {
                        self.qt_head[c] = i as i32;
                    }
                    self.q_next[i] = -1;
                    break;
                }
                if head >= 0 {
                    #[allow(clippy::cast_sign_loss)]
                    let first = &self.nodes[head as usize];
                    if depth >= BH_MAX_DEPTH
                        || ((first.x - ax).abs() < 1e-6
                            && (first.y - ay).abs() < 1e-6
                            && (first.z - az).abs() < 1e-6)
                    {
                        self.q_next[i] = head;
                        #[allow(clippy::cast_possible_wrap, clippy::cast_possible_truncation)]
                        {
                            self.qt_head[c] = i as i32;
                        }
                        break;
                    }
                    self.qt_head[c] = -2;
                    let ch_half = self.qt_half[c] * 0.5;
                    let (cx, cy, cz) = (self.qt_x[c], self.qt_y[c], self.qt_z[c]);
                    let mut cur = head;
                    while cur != -1 {
                        #[allow(clippy::cast_sign_loss)]
                        let cu = cur as usize;
                        let nxt = self.q_next[cu];
                        let (cnx, cny, cnz) =
                            (self.nodes[cu].x, self.nodes[cu].y, self.nodes[cu].z);
                        let q = usize::from(cnx >= cx)
                            | (usize::from(cny >= cy) << 1)
                            | (usize::from(cnz >= cz) << 2);
                        let ch = self.ensure_oct_child(c, q, cx, cy, cz, ch_half);
                        self.qt_mx[ch] += cnx;
                        self.qt_my[ch] += cny;
                        self.qt_mz[ch] += cnz;
                        self.qt_mass[ch] += 1;
                        self.q_next[cu] = self.qt_head[ch];
                        self.qt_head[ch] = cur;
                        cur = nxt;
                    }
                }
                let ch_half = self.qt_half[c] * 0.5;
                let (cx, cy, cz) = (self.qt_x[c], self.qt_y[c], self.qt_z[c]);
                let q = usize::from(ax >= cx)
                    | (usize::from(ay >= cy) << 1)
                    | (usize::from(az >= cz) << 2);
                c = self.ensure_oct_child(c, q, cx, cy, cz, ch_half);
                depth += 1;
            }
        }

        for c in 0..self.qt_mass.len() {
            let m = self.qt_mass[c];
            if m > 0 {
                let mf = f64::from(m);
                self.qt_mx[c] /= mf;
                self.qt_my[c] /= mf;
                self.qt_mz[c] /= mf;
            }
        }

        let mut stack = Vec::with_capacity(64);
        for i in 0..n {
            let (ax, ay, az) = (self.nodes[i].x, self.nodes[i].y, self.nodes[i].z);
            stack.clear();
            stack.push(0usize);
            while let Some(c) = stack.pop() {
                let mass = self.qt_mass[c];
                if mass == 0 {
                    continue;
                }
                let head = self.qt_head[c];
                if head == -2 {
                    let dx = self.qt_mx[c] - ax;
                    let dy = self.qt_my[c] - ay;
                    let dz = self.qt_mz[c] - az;
                    let size = self.qt_half[c] * 2.0;
                    let mut d2 = dx * dx + dy * dy + dz * dz;
                    if size * size < THETA2 * d2 {
                        if d2 < 900.0 {
                            d2 = (900.0_f64 * d2).sqrt();
                        }
                        let w = f64::from(mass) * k_alpha / d2;
                        self.nodes[i].vx += dx * w;
                        self.nodes[i].vy += dy * w;
                        self.nodes[i].vz += dz * w;
                    } else {
                        let base = c * 8;
                        for q in 0..8 {
                            let ch = self.qt_child[base + q];
                            if ch >= 0 {
                                #[allow(clippy::cast_sign_loss)]
                                stack.push(ch as usize);
                            }
                        }
                    }
                } else {
                    let mut j = head;
                    while j != -1 {
                        #[allow(clippy::cast_sign_loss)]
                        let ju = j as usize;
                        if ju != i {
                            let mut dx = self.nodes[ju].x - ax;
                            let mut dy = self.nodes[ju].y - ay;
                            let mut dz = self.nodes[ju].z - az;
                            if dx == 0.0 {
                                dx = self.jiggle();
                            }
                            if dy == 0.0 {
                                dy = self.jiggle();
                            }
                            if dz == 0.0 {
                                dz = self.jiggle();
                            }
                            let mut d2 = dx * dx + dy * dy + dz * dz;
                            if d2 < 900.0 {
                                d2 = (900.0_f64 * d2).sqrt();
                            }
                            let w = k_alpha / d2;
                            self.nodes[i].vx += dx * w;
                            self.nodes[i].vy += dy * w;
                            self.nodes[i].vz += dz * w;
                        }
                        j = self.q_next[ju];
                    }
                }
            }
        }
    }

    fn ensure_oct_child(
        &mut self,
        parent: usize,
        q: usize,
        cx: f64,
        cy: f64,
        cz: f64,
        ch_half: f64,
    ) -> usize {
        let idx = parent * 8 + q;
        let existing = self.qt_child[idx];
        if existing >= 0 {
            #[allow(clippy::cast_sign_loss)]
            return existing as usize;
        }
        let nx = cx + if q & 1 != 0 { ch_half } else { -ch_half };
        let ny = cy + if q & 2 != 0 { ch_half } else { -ch_half };
        let nz = cz + if q & 4 != 0 { ch_half } else { -ch_half };
        let ch = self.alloc_bh_cell(nx, ny, nz, ch_half);
        #[allow(clippy::cast_possible_wrap, clippy::cast_possible_truncation)]
        {
            self.qt_child[idx] = ch as i32;
        }
        ch
    }

    fn collide3(&mut self) {
        let n = self.nodes.len();
        if n <= EXACT_MAX {
            for i in 0..n {
                for j in (i + 1)..n {
                    self.apply_collide3_pair(i, j);
                }
            }
            return;
        }
        self.ensure_spatial(n);
        #[allow(clippy::cast_possible_wrap, clippy::cast_possible_truncation)]
        let mask = (self.grid_head.len() - 1) as i32;
        self.grid_head.fill(-1);
        for i in (0..n).rev() {
            let a = &self.nodes[i];
            #[allow(clippy::cast_possible_truncation)]
            let gx = ((a.x + a.vx) * INV_CELL).floor() as i32;
            #[allow(clippy::cast_possible_truncation)]
            let gy = ((a.y + a.vy) * INV_CELL).floor() as i32;
            #[allow(clippy::cast_possible_truncation)]
            let gz = ((a.z + a.vz) * INV_CELL).floor() as i32;
            self.gx_arr[i] = gx;
            self.gy_arr[i] = gy;
            self.gz_arr[i] = gz;
            let h = (gx.wrapping_mul(73_856_093)
                ^ gy.wrapping_mul(19_349_663)
                ^ gz.wrapping_mul(83_492_791))
                & mask;
            #[allow(clippy::cast_sign_loss)]
            let hu = h as usize;
            self.grid_next[i] = self.grid_head[hu];
            #[allow(clippy::cast_possible_wrap, clippy::cast_possible_truncation)]
            {
                self.grid_head[hu] = i as i32;
            }
        }
        for i in 0..n {
            let (gxi, gyi, gzi) = (self.gx_arr[i], self.gy_arr[i], self.gz_arr[i]);
            for dx in -1..=1 {
                let nx = gxi + dx;
                for dy in -1..=1 {
                    let ny = gyi + dy;
                    for dz in -1..=1 {
                        let nz = gzi + dz;
                        let h = (nx.wrapping_mul(73_856_093)
                            ^ ny.wrapping_mul(19_349_663)
                            ^ nz.wrapping_mul(83_492_791))
                            & mask;
                        #[allow(clippy::cast_sign_loss)]
                        let mut j = self.grid_head[h as usize];
                        while j != -1 {
                            #[allow(clippy::cast_sign_loss)]
                            let ju = j as usize;
                            if ju > i
                                && self.gx_arr[ju] == nx
                                && self.gy_arr[ju] == ny
                                && self.gz_arr[ju] == nz
                            {
                                self.apply_collide3_pair(i, ju);
                            }
                            j = self.grid_next[ju];
                        }
                    }
                }
            }
        }
    }

    fn apply_collide3_pair(&mut self, i: usize, j: usize) {
        let xi = self.nodes[i].x + self.nodes[i].vx;
        let yi = self.nodes[i].y + self.nodes[i].vy;
        let zi = self.nodes[i].z + self.nodes[i].vz;
        let mut dx = xi - self.nodes[j].x - self.nodes[j].vx;
        let mut dy = yi - self.nodes[j].y - self.nodes[j].vy;
        let mut dz = zi - self.nodes[j].z - self.nodes[j].vz;
        let mut len2 = dx * dx + dy * dy + dz * dz;
        if len2 >= COLLIDE_D2 {
            return;
        }
        if dx == 0.0 {
            dx = self.jiggle();
            len2 += dx * dx;
        }
        if dy == 0.0 {
            dy = self.jiggle();
            len2 += dy * dy;
        }
        if dz == 0.0 {
            dz = self.jiggle();
            len2 += dz * dz;
        }
        let dist = len2.sqrt();
        let fac = (COLLIDE_D - dist) / dist * 0.5;
        dx *= fac;
        dy *= fac;
        dz *= fac;
        self.nodes[i].vx += dx * 0.5;
        self.nodes[i].vy += dy * 0.5;
        self.nodes[i].vz += dz * 0.5;
        self.nodes[j].vx -= dx * 0.5;
        self.nodes[j].vy -= dy * 0.5;
        self.nodes[j].vz -= dz * 0.5;
    }

    pub fn tick(&mut self) {
        if self.display.d3 {
            self.tick3();
        } else {
            self.tick2();
        }
    }

    fn tick2(&mut self) {
        self.alpha += (self.alpha_target - self.alpha) * ALPHA_DECAY;
        let count = self.nodes.len();
        if count == 0 {
            return;
        }
        let centre = jne(self.forces.center);
        let link_k = jne(self.forces.link);
        let distance = self.forces.distance;
        let r3 = self.forces.repel.powi(3);
        let repel = -(if r3.abs() < 1.0 { 1.0 } else { r3 });

        for a in &mut self.nodes {
            a.vx += -a.x * centre * self.alpha;
            a.vy += -a.y * centre * self.alpha;
        }

        for i in 0..self.links.len() {
            let (si, ti) = (self.links[i].s, self.links[i].t);
            let mut dx =
                self.nodes[ti].x + self.nodes[ti].vx - self.nodes[si].x - self.nodes[si].vx;
            if dx == 0.0 {
                dx = self.jiggle();
            }
            let mut dy =
                self.nodes[ti].y + self.nodes[ti].vy - self.nodes[si].y - self.nodes[si].vy;
            if dy == 0.0 {
                dy = self.jiggle();
            }
            let dist = dx.hypot(dy);
            #[allow(clippy::cast_precision_loss)]
            let cs = self.nodes[si].deg as f64;
            #[allow(clippy::cast_precision_loss)]
            let ct = self.nodes[ti].deg as f64;
            let fac = (dist - distance) / dist * self.alpha * link_k / cs.min(ct);
            dx *= fac;
            dy *= fac;
            let bias = cs / (cs + ct);
            self.nodes[ti].vx -= dx * bias;
            self.nodes[ti].vy -= dy * bias;
            self.nodes[si].vx += dx * (1.0 - bias);
            self.nodes[si].vy += dy * (1.0 - bias);
        }

        self.repel2(repel * self.alpha);
        self.collide2();

        for a in &mut self.nodes {
            if let Some(fx) = a.fx {
                a.x = fx;
                a.vx = 0.0;
            } else {
                a.vx *= VEL_DECAY;
                a.x += a.vx;
            }
            if let Some(fy) = a.fy {
                a.y = fy;
                a.vy = 0.0;
            } else {
                a.vy *= VEL_DECAY;
                a.y += a.vy;
            }
        }
    }

    fn tick3(&mut self) {
        self.alpha += (self.alpha_target - self.alpha) * ALPHA_DECAY;
        let count = self.nodes.len();
        if count == 0 {
            return;
        }
        let centre = jne(self.forces.center);
        let link_k = jne(self.forces.link);
        let distance = self.forces.distance;
        let r3 = self.forces.repel.powi(3);
        let repel = -(if r3.abs() < 1.0 { 1.0 } else { r3 });

        for a in &mut self.nodes {
            a.vx -= a.x * centre * self.alpha;
            a.vy -= a.y * centre * self.alpha;
            a.vz -= a.z * centre * self.alpha;
        }

        for i in 0..self.links.len() {
            let (si, ti) = (self.links[i].s, self.links[i].t);
            let mut dx =
                self.nodes[ti].x + self.nodes[ti].vx - self.nodes[si].x - self.nodes[si].vx;
            if dx == 0.0 {
                dx = self.jiggle();
            }
            let mut dy =
                self.nodes[ti].y + self.nodes[ti].vy - self.nodes[si].y - self.nodes[si].vy;
            if dy == 0.0 {
                dy = self.jiggle();
            }
            let mut dz =
                self.nodes[ti].z + self.nodes[ti].vz - self.nodes[si].z - self.nodes[si].vz;
            if dz == 0.0 {
                dz = self.jiggle();
            }
            let dist = (dx * dx + dy * dy + dz * dz).sqrt();
            #[allow(clippy::cast_precision_loss)]
            let cs = self.nodes[si].deg as f64;
            #[allow(clippy::cast_precision_loss)]
            let ct = self.nodes[ti].deg as f64;
            let fac = (dist - distance) / dist * self.alpha * link_k / cs.min(ct);
            dx *= fac;
            dy *= fac;
            dz *= fac;
            let bias = cs / (cs + ct);
            self.nodes[ti].vx -= dx * bias;
            self.nodes[ti].vy -= dy * bias;
            self.nodes[ti].vz -= dz * bias;
            self.nodes[si].vx += dx * (1.0 - bias);
            self.nodes[si].vy += dy * (1.0 - bias);
            self.nodes[si].vz += dz * (1.0 - bias);
        }

        self.repel3(repel * self.alpha);
        self.collide3();

        for a in &mut self.nodes {
            if let Some(fx) = a.fx {
                a.x = fx;
                a.vx = 0.0;
            } else {
                a.vx *= VEL_DECAY;
                a.x += a.vx;
            }
            if let Some(fy) = a.fy {
                a.y = fy;
                a.vy = 0.0;
            } else {
                a.vy *= VEL_DECAY;
                a.y += a.vy;
            }
            if let Some(fz) = a.fz {
                a.z = fz;
                a.vz = 0.0;
            } else {
                a.vz *= VEL_DECAY;
                a.z += a.vz;
            }
        }
    }

    pub fn orthonormal(m: &mut [f64; 9]) {
        let mut l = m[0].hypot(m[1]).hypot(m[2]);
        if l == 0.0 {
            l = 1.0;
        }
        m[0] /= l;
        m[1] /= l;
        m[2] /= l;
        let d = m[0] * m[3] + m[1] * m[4] + m[2] * m[5];
        m[3] -= d * m[0];
        m[4] -= d * m[1];
        m[5] -= d * m[2];
        l = m[3].hypot(m[4]).hypot(m[5]);
        if l == 0.0 {
            l = 1.0;
        }
        m[3] /= l;
        m[4] /= l;
        m[5] /= l;
        m[6] = m[1] * m[5] - m[2] * m[4];
        m[7] = m[2] * m[3] - m[0] * m[5];
        m[8] = m[0] * m[4] - m[1] * m[3];
    }

    pub fn turn_mat(m: &mut [f64; 9], ay: f64, ax: f64) {
        let (cy, sy) = (ay.cos(), ay.sin());
        let (cx, sx) = (ax.cos(), ax.sin());
        let (a0, a2) = (cy, sy);
        let (b0, b1, b2) = (sx * sy, cx, -sx * cy);
        let (c0, c1, c2) = (-cx * sy, sx, cx * cy);
        let mut tm = [0.0; 9];
        for j in 0..3 {
            tm[j] = a0 * m[j] + a2 * m[6 + j];
            tm[3 + j] = b0 * m[j] + b1 * m[3 + j] + b2 * m[6 + j];
            tm[6 + j] = c0 * m[j] + c1 * m[3 + j] + c2 * m[6 + j];
        }
        *m = tm;
        Self::orthonormal(m);
    }

    pub fn tilt_matrix() -> [f64; 9] {
        let mut o = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
        Self::turn_mat(&mut o, TILT_Y, TILT_X);
        o
    }

    pub fn measure3(&self) -> (f64, f64, f64, f64) {
        let count = self.nodes.len();
        if count == 0 {
            return (0.0, 0.0, 0.0, 200.0);
        }
        #[allow(clippy::cast_precision_loss)]
        let nf = count as f64;
        let (mut sx, mut sy, mut sz) = (0.0, 0.0, 0.0);
        for a in &self.nodes {
            sx += a.x;
            sy += a.y;
            sz += a.z;
        }
        let (mx, my, mz) = (sx / nf, sy / nf, sz / nf);
        let mut r2 = 0.0_f64;
        for a in &self.nodes {
            let d = (a.x - mx).powi(2) + (a.y - my).powi(2) + (a.z - mz).powi(2);
            if d > r2 {
                r2 = d;
            }
        }
        (mx, my, mz, r2.sqrt().max(120.0))
    }

    pub fn sync_3d(&mut self) {
        if self.display.d3 {
            if self.mix3 >= 0.999 && !self.flatten && self.rot_goal.is_none() && self.pivoted {
                return;
            }
            let spread = self.forces.distance * 0.9;
            for idx in 0..self.nodes.len() {
                if self.nodes[idx].z == 0.0 {
                    let rz = (self.rand01() - 0.5) * 2.0 * spread;
                    self.nodes[idx].z = rz;
                }
                self.nodes[idx].vz = 0.0;
                self.nodes[idx].fz = None;
            }
            if !self.pivoted {
                let (mx, my, mz, mr) = self.measure3();
                self.pivot = [mx, my, mz];
                self.bound = mr;
                self.pan_x += mx * self.scale;
                self.pan_y += my * self.scale;
                self.pivoted = true;
            }
            self.flatten = false;
            self.rot_goal = Some(Self::tilt_matrix());
            self.spin_x = 0.0;
            self.spin_y = 0.0;
            self.reheat(0.6);
            self.cam_goal = true;
        } else if self.in_3d() {
            self.rot_goal = Some([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]);
            self.flatten = true;
            self.spin_x = 0.0;
            self.spin_y = 0.0;
            self.rot_drag = None;
            self.reheat(0.3);
            self.cam_goal = true;
        }
    }

    pub fn step3(&mut self, dt: f64) {
        let k = 1.0 - 0.92_f64.powf(dt * 60.0);
        let goal = if self.display.d3 { 1.0 } else { 0.0 };
        self.mix3 += (goal - self.mix3) * k;
        if (goal - self.mix3).abs() < 0.002 {
            self.mix3 = goal;
        }
        if self.flatten {
            let z = 0.88_f64.powf(dt * 60.0);
            let mut left = 0usize;
            for a in &mut self.nodes {
                a.vz = 0.0;
                if a.fz.is_some() {
                    a.fz = None;
                }
                a.z *= z;
                if a.z.abs() < 0.4 {
                    a.z = 0.0;
                } else {
                    left += 1;
                }
            }
            if left == 0 {
                self.flatten = false;
            }
        }
        if !self.display.d3
            && self.mix3 == 0.0
            && !self.flatten
            && self.rot_goal.is_none()
            && self.pivoted
        {
            self.pan_x -= self.pivot[0] * self.scale;
            self.pan_y -= self.pivot[1] * self.scale;
            self.pivot = [0.0, 0.0, 0.0];
            self.pivoted = false;
            self.rot_mat = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
            self.spin_x = 0.0;
            self.spin_y = 0.0;
        }
    }

    pub fn fit_goal(&self) -> (f64, f64, f64) {
        if self.nodes.is_empty() {
            return (1.0, 0.0, 0.0);
        }
        if self.display.d3 {
            let (_, _, _, mr) = self.measure3();
            let aw = (self.cx * 2.0 - 260.0).max(160.0);
            let ah = (self.h - 170.0).max(160.0);
            let s = (aw.min(ah) / (2.0 * mr * 1.3)).clamp(1.0 / 16.0, 1.1);
            return (s, 0.0, 0.0);
        }
        let (mut min_x, mut min_y, mut max_x, mut max_y) = (
            f64::INFINITY,
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::NEG_INFINITY,
        );
        for n in &self.nodes {
            min_x = min_x.min(n.x);
            max_x = max_x.max(n.x);
            min_y = min_y.min(n.y);
            max_y = max_y.max(n.y);
        }
        let bw = (max_x - min_x).max(80.0);
        let bh = (max_y - min_y).max(80.0);
        let aw = (self.cx * 2.0 - 260.0).max(160.0);
        let ah = (self.h - 170.0).max(160.0);
        let s = (aw / bw).min(ah / bh).clamp(1.0 / 16.0, 1.1);
        (
            s,
            -(f64::midpoint(min_x, max_x)) * s,
            -(f64::midpoint(min_y, max_y)) * s,
        )
    }

    pub fn fit_now(&mut self) {
        if self.display.d3 {
            let (mx, my, mz, mr) = self.measure3();
            self.pivot = [mx, my, mz];
            self.bound = mr;
            self.pivoted = true;
        }
        let (s, px, py) = self.fit_goal();
        self.scale = s;
        self.target_scale = s;
        self.pan_x = px;
        self.pan_y = py;
        self.cam_goal = false;
    }

    pub fn step_zoom(&mut self, k: f64) {
        self.target_scale = self.target_scale.clamp(1.0 / 128.0, 8.0);
        let ratio = if self.scale > self.target_scale {
            self.scale / self.target_scale
        } else {
            self.target_scale / self.scale
        };
        if ratio - 1.0 >= 0.01 {
            let wx = (self.zoom_x - self.pan_x) / self.scale;
            let wy = (self.zoom_y - self.pan_y) / self.scale;
            self.scale = self.scale * (1.0 - k) + self.target_scale * k;
            self.pan_x = self.zoom_x - wx * self.scale;
            self.pan_y = self.zoom_y - wy * self.scale;
        }
    }

    pub fn to_world(&self, px: f64, py: f64) -> (f64, f64) {
        (
            (px - self.cx - self.pan_x) / self.scale,
            (py - self.cy - self.pan_y) / self.scale,
        )
    }

    pub fn pick(&self, px: f64, py: f64) -> Option<usize> {
        let (wx, wy) = self.to_world(px, py);
        let node_scale = (1.0_f64 / self.scale).sqrt();
        let mut best = None;
        let mut bd = f64::INFINITY;
        for (i, n) in self.nodes.iter().enumerate() {
            let reach = self.size_of(n) * node_scale + 3.0 / self.scale;
            let d = (n.x - wx).hypot(n.y - wy);
            if d <= reach && d < bd {
                bd = d;
                best = Some(i);
            }
        }
        best
    }

    pub fn pick3(&self, px: f64, py: f64) -> Option<usize> {
        let sc = self.scale.sqrt();
        let mut best = None;
        let mut bz = f64::INFINITY;
        for (i, n) in self.nodes.iter().enumerate() {
            if n.sf <= 0.0 || !n.sx.is_finite() {
                continue;
            }
            let reach = self.size_of(n) * sc * n.sf + 3.0;
            let d = (n.sx - px).hypot(n.sy - py);
            if d <= reach && n.sz < bz {
                bz = n.sz;
                best = Some(i);
            }
        }
        best
    }

    pub fn pick_at(&self, px: f64, py: f64) -> Option<usize> {
        if self.in_3d() {
            self.pick3(px, py)
        } else {
            self.pick(px, py)
        }
    }

    fn cam_of(&self, i: usize) -> [f64; 3] {
        let a = &self.nodes[i];
        let (vx, vy, vz) = (
            a.x - self.pivot[0],
            a.y - self.pivot[1],
            a.z - self.pivot[2],
        );
        let m = &self.rot_mat;
        [
            m[0] * vx + m[1] * vy + m[2] * vz,
            m[3] * vx + m[4] * vy + m[5] * vz,
            m[6] * vx + m[7] * vy + m[8] * vz,
        ]
    }

    fn cam_at(&self, px: f64, py: f64, cz: f64) -> (f64, f64) {
        let cd = self.cam_dist();
        let f = cd / (cd * 0.2).max(cd + cz * self.mix3);
        (
            (px - self.cx - self.pan_x) / (self.scale * f),
            (py - self.cy - self.pan_y) / (self.scale * f),
        )
    }

    fn move_grabbed(&mut self, i: usize, g: [f64; 3], px: f64, py: f64) {
        let (ax, ay) = self.cam_at(px, py, g[2]);
        let (cx, cy, cz) = (ax + g[0], ay + g[1], g[2]);
        let m = &self.rot_mat;
        self.nodes[i].fx = Some(m[0] * cx + m[3] * cy + m[6] * cz + self.pivot[0]);
        self.nodes[i].fy = Some(m[1] * cx + m[4] * cy + m[7] * cz + self.pivot[1]);
        self.nodes[i].fz = Some(m[2] * cx + m[5] * cy + m[8] * cz + self.pivot[2]);
    }

    pub fn pointer_down(&mut self, px: f64, py: f64, button: i64, now_ms: f64) -> Value {
        if button == 2 {
            if !self.display.d3 || self.drag_node.is_some() || self.panning.is_some() {
                return json!({ "handled": false });
            }
            self.cam_goal = false;
            self.rot_goal = None;
            self.spin_x = 0.0;
            self.spin_y = 0.0;
            self.rot_drag = Some(DragRot {
                x: px,
                y: py,
                t: now_ms,
                vx: 0.0,
                vy: 0.0,
            });
            return json!({ "handled": true, "cursor": "grabbing", "capture": true });
        }
        if button != 0 || self.rot_drag.is_some() {
            return json!({ "handled": false });
        }
        self.cam_goal = false;
        let d3 = self.in_3d();
        if let Some(i) = self.pick_at(px, py) {
            self.drag_node = Some(i);
            self.drag_moved = false;
            self.nodes[i].fx = Some(self.nodes[i].x);
            self.nodes[i].fy = Some(self.nodes[i].y);
            if d3 {
                self.nodes[i].fz = Some(self.nodes[i].z);
                let c = self.cam_of(i);
                let p = self.cam_at(px, py, c[2]);
                self.grab_3d = Some([c[0] - p.0, c[1] - p.1, c[2]]);
            } else {
                let (wx, wy) = self.to_world(px, py);
                self.grab_2d = [wx - self.nodes[i].x, wy - self.nodes[i].y];
                self.grab_3d = None;
            }
            self.alpha_target = 0.3;
            self.reheat(0.3);
            self.drag_start = [px, py];
        } else {
            self.panning = Some(PanDrag {
                x: px,
                y: py,
                pan_x: self.pan_x,
                pan_y: self.pan_y,
            });
        }
        json!({ "handled": true, "cursor": "grabbing", "capture": true })
    }

    pub fn pointer_move(&mut self, px: f64, py: f64, now_ms: f64) -> Value {
        if let Some(i) = self.drag_node {
            if (px - self.drag_start[0]).hypot(py - self.drag_start[1]) > 3.0 {
                self.drag_moved = true;
            }
            if self.in_3d() {
                if let Some(g) = self.grab_3d {
                    self.move_grabbed(i, g, px, py);
                }
            } else {
                let (wx, wy) = self.to_world(px, py);
                self.nodes[i].fx = Some(wx - self.grab_2d[0]);
                self.nodes[i].fy = Some(wy - self.grab_2d[1]);
            }
            return json!({ "cursor": "" });
        }
        if let Some(ref mut r) = self.rot_drag {
            let dt = ((now_ms - r.t) / 1000.0).max(0.004);
            let dx = px - r.x;
            let dy = py - r.y;
            let ay = -dx * TURN;
            let ax = dy * TURN;
            Self::turn_mat(&mut self.rot_mat, ay, ax);
            r.vy += (ay / dt - r.vy) * 0.5;
            r.vx += (ax / dt - r.vx) * 0.5;
            r.x = px;
            r.y = py;
            r.t = now_ms;
            return json!({ "cursor": "" });
        }
        if let Some(ref p) = self.panning {
            self.pan_x = p.pan_x + (px - p.x);
            self.pan_y = p.pan_y + (py - p.y);
            return json!({ "cursor": "" });
        }
        self.hover = self.pick_at(px, py);
        json!({ "cursor": if self.hover.is_some() { "pointer" } else { "default" } })
    }

    pub fn pointer_up(&mut self, px: f64, py: f64, now_ms: f64) -> Value {
        let mut clicked = Value::Null;
        if let Some(i) = self.drag_node.take() {
            if let Some(n) = self.nodes.get_mut(i) {
                n.fx = None;
                n.fy = None;
                n.fz = None;
                if !self.drag_moved {
                    clicked = json!({
                        "type": n.kind,
                        "path": n.path,
                        "title": n.title
                    });
                }
            }
            self.grab_3d = None;
            self.alpha_target = 0.0;
        }
        if let Some(r) = self.rot_drag.take() {
            if now_ms - r.t < 90.0 {
                self.spin_y = r.vy.clamp(-9.0, 9.0);
                self.spin_x = r.vx.clamp(-9.0, 9.0);
            }
        }
        self.panning = None;
        self.hover = self.pick_at(px, py);
        json!({
            "cursor": if self.hover.is_some() { "pointer" } else { "default" },
            "click": clicked
        })
    }

    pub fn wheel(&mut self, px: f64, py: f64, delta_y: f64, delta_mode: u64) {
        let mult = match delta_mode {
            1 => 40.0,
            2 => 800.0,
            _ => 1.0,
        };
        let dy = delta_y * mult;
        let next = self.target_scale * 1.5_f64.powf(-dy / 120.0);
        if self.in_3d() || next < self.scale {
            self.zoom_x = 0.0;
            self.zoom_y = 0.0;
        } else {
            self.zoom_x = px - self.cx;
            self.zoom_y = py - self.cy;
        }
        self.target_scale = next;
        self.cam_goal = false;
    }

    pub fn dblclick(&mut self, px: f64, py: f64) {
        if self.pick_at(px, py).is_none() {
            self.want_fit = true;
            if self.display.d3 {
                self.rot_goal = Some(Self::tilt_matrix());
                self.spin_x = 0.0;
                self.spin_y = 0.0;
            }
        }
    }

    pub fn hidden(&mut self) {
        self.hover = None;
        self.drag_node = None;
        self.panning = None;
        self.rot_drag = None;
        self.grab_3d = None;
    }

    pub fn stat_payload(&self) -> Value {
        let note_count = self.nodes.iter().filter(|n| n.kind == "note").count();
        let stat_text = if self.nodes.is_empty() {
            String::new()
        } else {
            format!(
                "{note_count} {} · {} {}",
                if note_count == 1 { "note" } else { "notes" },
                self.links.len(),
                if self.links.len() == 1 {
                    "link"
                } else {
                    "links"
                }
            )
        };
        let mut free_col = COLORS[self.groups.len() % COLORS.len()];
        for c in COLORS {
            if !self.groups.iter().any(|g| g.color == c) {
                free_col = c;
                break;
            }
        }
        json!({
            "brain": self.raw_brain,
            "stat": stat_text,
            "nodes_len": self.nodes.len(),
            "raw_nodes_len": self.raw_nodes.len(),
            "free_color": free_col
        })
    }
}
