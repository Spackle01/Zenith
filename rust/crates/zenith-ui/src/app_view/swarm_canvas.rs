//! Force-directed Swarm graph simulation, retraction physics, Branched Menu snapshot, and Max-effort spark particles.

use serde_json::{Value, json};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug)]
#[allow(dead_code)]
struct SNode {
    id: u64,
    role: String,
    agent_id: String,
    parent_id: String,
    name: String,
    model: String,
    effort: String,
    preset: String,
    status: String,
    activity: String,
    path: String,
    r: f64,
    x: f64,
    y: f64,
    vx: f64,
    vy: f64,
    fx: Option<f64>,
    fy: Option<f64>,
    a: f64,
    out: bool,
    out_at: Option<f64>,
    h: f64,
    state: String,
    done: bool,
    done_at: Option<f64>,
    manager_id: Option<u64>,
    tokens: f64,
    checks: u64,
    files_len: usize,
}

#[derive(Debug)]
#[allow(clippy::struct_excessive_bools)]
struct SwarmSim {
    rng: u64,
    next_id: u64,
    nodes: Vec<SNode>,
    alpha: f64,
    target: f64,
    sim_t: f64,
    cam_x: f64,
    cam_y: f64,
    cam_k: f64,
    cam_tx: f64,
    cam_ty: f64,
    cam_tk: f64,
    w: f64,
    h: f64,
    cx: f64,
    cy: f64,
    dpr: f64,
    hover: Option<u64>,
    selected: Option<u64>,
    selected_path: Option<String>,
    drag_id: Option<u64>,
    drag_sx: f64,
    drag_sy: f64,
    drag_moved: bool,
    pan_sx: f64,
    pan_sy: f64,
    pan_cx: f64,
    pan_cy: f64,
    panning: bool,
    pan_moved: bool,
    tap_id: Option<u64>,
    tap_sx: f64,
    tap_sy: f64,
    tap_moved: bool,
    main_name: String,
    main_model: String,
    main_effort: String,
    sparks: Vec<Spark>,
    spark_due: f64,
    spark_speed: f64,
    spark_pulse: f64,
    spark_w: f64,
    spark_h: f64,
}

#[derive(Clone, Debug)]
struct Spark {
    x: f64,
    y: f64,
    r: f64,
    vy: f64,
    sway: f64,
    phase: f64,
    life: f64,
    span: f64,
}

const DECAY: f64 = 0.0228;
const KEEP: f64 = 0.6;
const RETRACT_WS: (f64, f64) = (0.0, 0.28);
const RETRACT_MW: (f64, f64) = (0.12, 0.62);
const RETRACT_WORKER_END: f64 = 0.7;
const RETRACT_MS: (f64, f64) = (0.0, 0.32);
const RETRACT_MM: (f64, f64) = (0.2, 0.78);
const RETRACT_MANAGER_END: f64 = 0.85;

thread_local! {
    static SWARM: RefCell<SwarmSim> = RefCell::new(SwarmSim::new());
}

fn esc_simple(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(c),
        }
    }
    out
}

fn repel_of(role: &str) -> f64 {
    match role {
        "main" => 320.0,
        "manager" => 150.0,
        "site" => 60.0,
        _ => 30.0,
    }
}

fn smooth(a: f64, b: f64, v: f64) -> f64 {
    ((v - a) / (b - a)).clamp(0.0, 1.0)
}

fn clip(t: &str, max: usize) -> String {
    if t.chars().count() > max {
        let mut s: String = t.chars().take(max.saturating_sub(1)).collect();
        s.push('…');
        s
    } else {
        t.to_string()
    }
}

fn retract_at(n: &SNode, sim_t: f64, (t0, t1): (f64, f64)) -> f64 {
    let out_at = n.out_at.unwrap_or(sim_t);
    let v = ((sim_t - out_at) / (t1 - t0) - t0 / (t1 - t0)).clamp(0.0, 1.0);
    if v < 0.5 {
        4.0 * v * v * v
    } else {
        1.0 - (-2.0 * v + 2.0).powi(3) / 2.0
    }
}

impl SwarmSim {
    fn new() -> Self {
        let main = SNode {
            id: 1,
            role: "main".into(),
            agent_id: String::new(),
            parent_id: String::new(),
            name: "Zen".into(),
            model: "Zen".into(),
            effort: String::new(),
            preset: String::new(),
            status: "idle".into(),
            activity: String::new(),
            path: String::new(),
            r: 8.0,
            x: 0.0,
            y: 0.0,
            vx: 0.0,
            vy: 0.0,
            fx: None,
            fy: None,
            a: 1.0,
            out: false,
            out_at: None,
            h: 1.0,
            state: "active".into(),
            done: false,
            done_at: None,
            manager_id: None,
            tokens: 0.0,
            checks: 0,
            files_len: 0,
        };
        let mut sim = Self {
            rng: 0x517c_c1b7_2722_0a95,
            next_id: 2,
            nodes: vec![main],
            alpha: 1.0,
            target: 0.0,
            sim_t: 0.0,
            cam_x: 0.0,
            cam_y: 0.0,
            cam_k: 1.0,
            cam_tx: 0.0,
            cam_ty: 0.0,
            cam_tk: 1.0,
            w: 800.0,
            h: 600.0,
            cx: 400.0,
            cy: 300.0,
            dpr: 1.0,
            hover: None,
            selected: None,
            selected_path: None,
            drag_id: None,
            drag_sx: 0.0,
            drag_sy: 0.0,
            drag_moved: false,
            pan_sx: 0.0,
            pan_sy: 0.0,
            pan_cx: 0.0,
            pan_cy: 0.0,
            panning: false,
            pan_moved: false,
            tap_id: None,
            tap_sx: 0.0,
            tap_sy: 0.0,
            tap_moved: false,
            main_name: "Zen".into(),
            main_model: String::new(),
            main_effort: String::new(),
            sparks: Vec::new(),
            spark_due: 0.0,
            spark_speed: 1.0,
            spark_pulse: 0.0,
            spark_w: 0.0,
            spark_h: 0.0,
        };
        sim.seed();
        sim
    }

    fn rand01(&mut self) -> f64 {
        let mut x = self.rng;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.rng = x;
        #[allow(clippy::cast_precision_loss)]
        let u = ((x >> 11) as f64) / ((1_u64 << 53) as f64);
        u
    }

    fn seed(&mut self) {
        for n in &mut self.nodes {
            n.a = 1.0;
        }
        self.alpha = 1.0;
        for _ in 0..300 {
            self.tick();
        }
        self.alpha = 0.15;
    }

    fn mk_node_pos(&mut self, near: Option<(f64, f64)>, dist: f64) -> (f64, f64) {
        let ang = self.rand01() * std::f64::consts::TAU;
        let radius = dist * (0.6 + self.rand01() * 0.6);
        let (nx, ny) = near.unwrap_or((0.0, 0.0));
        (nx + ang.cos() * radius, ny + ang.sin() * radius)
    }

    fn idx_of(&self, id: u64) -> Option<usize> {
        self.nodes.iter().position(|n| n.id == id)
    }

    fn links(&self) -> Vec<(usize, usize, f64, &'static str)> {
        let mut out = Vec::new();
        for (i, n) in self.nodes.iter().enumerate() {
            match n.role.as_str() {
                "manager" => out.push((0, i, 150.0, "mm")),
                "site" => {
                    if let Some(mi) = n.manager_id.and_then(|mid| self.idx_of(mid)) {
                        out.push((mi, i, 80.0, "ms"));
                    }
                }
                "worker" => {
                    if let Some(mi) = n.manager_id.and_then(|mid| self.idx_of(mid)) {
                        out.push((mi, i, 42.0, "mw"));
                    }
                }
                _ => {}
            }
        }
        out
    }

    fn tick(&mut self) {
        self.alpha += (self.target - self.alpha) * DECAY;
        let al = self.alpha;
        let links = self.links();
        let len = self.nodes.len();
        let mut deg = vec![0usize; len];
        for &(s, t, _, _) in &links {
            deg[s] += 1;
            deg[t] += 1;
        }
        for &(s, t, dist, _) in &links {
            let mut dx = self.nodes[t].x + self.nodes[t].vx - self.nodes[s].x - self.nodes[s].vx;
            let mut dy = self.nodes[t].y + self.nodes[t].vy - self.nodes[s].y - self.nodes[s].vy;
            let l = dx.hypot(dy).max(0.01);
            #[allow(clippy::cast_precision_loss)]
            let ds = deg[s].max(1) as f64;
            #[allow(clippy::cast_precision_loss)]
            let dt = deg[t].max(1) as f64;
            let fac = (l - dist) / l * al / ds.min(dt);
            dx *= fac;
            dy *= fac;
            let bias = ds / (ds + dt);
            self.nodes[t].vx -= dx * bias;
            self.nodes[t].vy -= dy * bias;
            self.nodes[s].vx += dx * (1.0 - bias);
            self.nodes[s].vy += dy * (1.0 - bias);
        }

        for i in 0..len {
            for j in (i + 1)..len {
                let mut dx = self.nodes[j].x - self.nodes[i].x;
                let mut dy = self.nodes[j].y - self.nodes[i].y;
                let mut l2 = dx * dx + dy * dy;
                if l2 > 360_000.0 {
                    continue;
                }
                if l2 < 1.0 {
                    dx = self.rand01() - 0.5;
                    dy = self.rand01() - 0.5;
                    l2 = dx * dx + dy * dy + 1.0;
                }
                let wq = repel_of(&self.nodes[j].role) * al / l2;
                let wp = repel_of(&self.nodes[i].role) * al / l2;
                self.nodes[i].vx -= dx * wq;
                self.nodes[i].vy -= dy * wq;
                self.nodes[j].vx += dx * wp;
                self.nodes[j].vy += dy * wp;
            }
        }

        for n in &mut self.nodes {
            n.vx -= n.x * 0.04 * al;
            n.vy -= n.y * 0.04 * al;
            if let (Some(fx), Some(fy)) = (n.fx, n.fy) {
                n.x = fx;
                n.y = fy;
                n.vx = 0.0;
                n.vy = 0.0;
                continue;
            }
            n.vx *= KEEP;
            n.vy *= KEEP;
            n.x += n.vx;
            n.y += n.vy;
        }
    }

    #[allow(clippy::too_many_lines)]
    fn update(&mut self, dt: f64) {
        self.sim_t += dt;
        let busy = self.nodes.iter().any(|n| n.role == "worker" && !n.out);
        if self.drag_id.is_none() {
            self.target = if busy { 0.012 } else { 0.0 };
        }
        let now_t = self.sim_t;
        let mut need_reheat = false;
        for n in &mut self.nodes {
            if n.role == "worker" && !n.out {
                if let Some(dat) = n.done_at {
                    if now_t - dat > 0.8 {
                        n.out = true;
                        n.out_at = Some(now_t);
                        need_reheat = true;
                    }
                }
            }
        }
        if need_reheat {
            self.reheat(0.05);
        }

        let live_workers_of_mgr: HashSet<u64> = self
            .nodes
            .iter()
            .filter(|n| n.role == "worker")
            .filter_map(|n| n.manager_id)
            .collect();
        let mut leaving_mgrs: HashSet<u64> = HashSet::new();
        for n in &mut self.nodes {
            if n.role == "manager" && n.state == "done" && !live_workers_of_mgr.contains(&n.id) {
                if let Some(dat) = n.done_at {
                    if now_t - dat > 1.5 {
                        n.state = "leaving".into();
                        n.out = true;
                        n.out_at = Some(now_t);
                        leaving_mgrs.insert(n.id);
                    }
                }
            }
        }
        if !leaving_mgrs.is_empty() {
            for n in &mut self.nodes {
                if n.role == "site" && n.manager_id.is_some_and(|mid| leaving_mgrs.contains(&mid)) {
                    n.out = true;
                    n.out_at = Some(now_t);
                }
            }
        }

        let fade_in = 1.0 - (-dt * 4.0).exp();
        let fade_out = 1.0 - (-dt * 11.0).exp();
        for n in &mut self.nodes {
            let tgt = if n.out { 0.0 } else { 1.0 };
            let k = if n.out { fade_out } else { fade_in };
            n.a += (tgt - n.a) * k;
        }

        let before = self
            .nodes
            .iter()
            .filter(|n| n.role == "worker" || n.role == "manager")
            .count();
        let mut gone_mgrs: HashSet<u64> = HashSet::new();
        self.nodes.retain(|n| {
            if n.role == "worker"
                && n.out
                && n.out_at.is_some_and(|ot| now_t - ot > RETRACT_WORKER_END)
            {
                return false;
            }
            if n.role == "manager"
                && n.out
                && n.out_at.is_some_and(|ot| now_t - ot > RETRACT_MANAGER_END)
            {
                gone_mgrs.insert(n.id);
                return false;
            }
            true
        });
        if !gone_mgrs.is_empty() {
            self.nodes.retain(|n| {
                !(n.role == "site" && n.manager_id.is_some_and(|mid| gone_mgrs.contains(&mid)))
            });
            if let Some(sel) = self.selected {
                if gone_mgrs.contains(&sel) || self.idx_of(sel).is_none() {
                    self.selected = None;
                }
            }
        }
        let after = self
            .nodes
            .iter()
            .filter(|n| n.role == "worker" || n.role == "manager")
            .count();
        if after != before {
            self.reheat(0.08);
        }
        if let Some(h) = self.hover {
            if self.idx_of(h).is_none() {
                self.hover = None;
            }
        }
        self.tick();
    }

    fn reheat(&mut self, v: f64) {
        if v > self.alpha {
            self.alpha = v;
        }
    }

    fn glide_camera(&mut self, dt: f64) -> bool {
        let ck = 1.0 - (-dt * 14.0).exp();
        self.cam_x += (self.cam_tx - self.cam_x) * ck;
        self.cam_y += (self.cam_ty - self.cam_y) * ck;
        self.cam_k += (self.cam_tk - self.cam_k) * ck;
        (self.cam_tx - self.cam_x).abs() > 0.05
            || (self.cam_ty - self.cam_y).abs() > 0.05
            || (self.cam_tk - self.cam_k).abs() > 0.0004
    }

    fn to_world(&self, px: f64, py: f64) -> (f64, f64) {
        (
            (px - self.cx - self.cam_x) / self.cam_k,
            (py - self.cy - self.cam_y) / self.cam_k,
        )
    }

    fn hit(&self, px: f64, py: f64, orb_hit: bool, only_orb: bool) -> Option<u64> {
        if orb_hit {
            return Some(1);
        }
        if only_orb {
            return None;
        }
        let (wx, wy) = self.to_world(px, py);
        let mut best = None;
        let mut bd = f64::INFINITY;
        for n in &self.nodes {
            if n.a < 0.3 {
                continue;
            }
            let d = (n.x - wx).hypot(n.y - wy);
            let reach = n.r + 5.0 / self.cam_k;
            if d < reach && d < bd {
                bd = d;
                best = Some(n.id);
            }
        }
        best
    }

    fn run_of<'a>(&'a self, n: &'a SNode) -> (&'a str, &'a str) {
        if n.role == "main" {
            let mdl = if self.main_model.is_empty() {
                self.main_name.as_str()
            } else {
                self.main_model.as_str()
            };
            (mdl, self.main_effort.as_str())
        } else {
            (n.model.as_str(), n.effort.as_str())
        }
    }

    fn spend_str(n: &SNode) -> String {
        let tok = if n.tokens > 0.0 {
            format!(" · ≈{}k tok", (n.tokens / 1000.0).round())
        } else {
            String::new()
        };
        let unchk = if n.checks == 0 && n.files_len > 0 {
            " · no check"
        } else {
            ""
        };
        format!("{tok}{unchk}")
    }

    fn ended_html(status: &str) -> String {
        match status {
            "done" => "<span class=\"ok\">done</span>".to_string(),
            "failed" => "failed".to_string(),
            "stopped" => "stopped".to_string(),
            "blocked" => "blocked".to_string(),
            other => esc_simple(other),
        }
    }

    #[allow(clippy::too_many_lines)]
    fn apply_swarm(&mut self, list: &[Value]) -> Value {
        let mut toasts: Vec<Value> = Vec::new();
        let mut open_for: Vec<String> = Vec::new();
        let mut by_aid: HashMap<String, &Value> = HashMap::new();
        for a in list {
            if let Some(id) = a.get("id").and_then(Value::as_str) {
                by_aid.insert(id.to_string(), a);
            }
        }

        let mut reheat_v = 0.0_f64;
        // Pass 1: managers
        for a in list
            .iter()
            .filter(|x| x.get("role").and_then(Value::as_str) == Some("manager"))
        {
            let aid = a.get("id").and_then(Value::as_str).unwrap_or("");
            let name = a.get("name").and_then(Value::as_str).unwrap_or("");
            let model = a.get("model").and_then(Value::as_str).unwrap_or("");
            let effort = a.get("effort").and_then(Value::as_str).unwrap_or("");
            let preset = a.get("preset").and_then(Value::as_str).unwrap_or("");
            let status = a.get("status").and_then(Value::as_str).unwrap_or("");
            let act = a.get("activity").and_then(Value::as_str).unwrap_or("");
            let tok = a.get("tokens").and_then(Value::as_f64).unwrap_or(0.0);
            let chk = a.get("checks").and_then(Value::as_u64).unwrap_or(0);
            let flen = a.get("files").and_then(Value::as_array).map_or(0, Vec::len);

            let mut idx = self
                .nodes
                .iter()
                .position(|n| n.role == "manager" && n.agent_id == aid && !n.out);
            if idx.is_none() && status == "working" {
                let (px, py) = self.mk_node_pos(Some((self.nodes[0].x, self.nodes[0].y)), 90.0);
                let id = self.next_id;
                self.next_id += 1;
                self.nodes.push(SNode {
                    id,
                    role: "manager".into(),
                    agent_id: aid.into(),
                    parent_id: String::new(),
                    name: name.into(),
                    model: model.into(),
                    effort: effort.into(),
                    preset: preset.into(),
                    status: status.into(),
                    activity: act.into(),
                    path: String::new(),
                    r: 5.0,
                    x: px,
                    y: py,
                    vx: 0.0,
                    vy: 0.0,
                    fx: None,
                    fy: None,
                    a: 0.0,
                    out: false,
                    out_at: None,
                    h: 1.0,
                    state: "active".into(),
                    done: false,
                    done_at: None,
                    manager_id: Some(1),
                    tokens: tok,
                    checks: chk,
                    files_len: flen,
                });
                idx = Some(self.nodes.len() - 1);
                reheat_v = reheat_v.max(0.5);
                open_for.push(name.to_string());
                let preset_s = if preset.is_empty() {
                    String::new()
                } else {
                    format!(" · {}", esc_simple(preset))
                };
                let mdl_s = if model.is_empty() {
                    String::new()
                } else {
                    format!(
                        " · {}{}",
                        esc_simple(model),
                        if effort.is_empty() {
                            String::new()
                        } else {
                            format!(" · {}", esc_simple(effort))
                        }
                    )
                };
                toasts.push(json!({
                    "kind": "mgr",
                    "html": format!("<b>{}</b>{preset_s} · started{mdl_s}", esc_simple(name))
                }));
            }
            if let Some(i) = idx {
                let m = &mut self.nodes[i];
                m.model = model.into();
                m.effort = effort.into();
                m.status = status.into();
                m.activity = act.into();
                m.tokens = tok;
                m.checks = chk;
                m.files_len = flen;
                if status == "working" && m.state == "done" {
                    m.state = "active".into();
                } else if status != "working" && m.state == "active" {
                    m.state = "done".into();
                    m.done_at = Some(self.sim_t);
                    toasts.push(json!({
                        "kind": "mgr",
                        "html": format!("<b>{}</b> · {}{}", esc_simple(name), Self::ended_html(status), Self::spend_str(m))
                    }));
                }
            }
        }

        // Pass 2: workers
        for a in list
            .iter()
            .filter(|x| x.get("role").and_then(Value::as_str) == Some("worker"))
        {
            let aid = a.get("id").and_then(Value::as_str).unwrap_or("");
            let parent = a.get("parent").and_then(Value::as_str).unwrap_or("");
            let name = a.get("name").and_then(Value::as_str).unwrap_or("");
            let model = a.get("model").and_then(Value::as_str).unwrap_or("");
            let effort = a.get("effort").and_then(Value::as_str).unwrap_or("");
            let status = a.get("status").and_then(Value::as_str).unwrap_or("");
            let act = a.get("activity").and_then(Value::as_str).unwrap_or("");
            let tok = a.get("tokens").and_then(Value::as_f64).unwrap_or(0.0);
            let chk = a.get("checks").and_then(Value::as_u64).unwrap_or(0);
            let flen = a.get("files").and_then(Value::as_array).map_or(0, Vec::len);

            let mut w_idx = self
                .nodes
                .iter()
                .position(|n| n.role == "worker" && n.agent_id == aid && !n.out);
            if w_idx.is_none() && status == "working" {
                let mut m_idx = self
                    .nodes
                    .iter()
                    .position(|n| n.role == "manager" && n.agent_id == parent && !n.out);
                if m_idx.is_none() {
                    if let Some(pa) = by_aid.get(parent) {
                        let paname = pa.get("name").and_then(Value::as_str).unwrap_or("");
                        let (px, py) =
                            self.mk_node_pos(Some((self.nodes[0].x, self.nodes[0].y)), 90.0);
                        let mid = self.next_id;
                        self.next_id += 1;
                        self.nodes.push(SNode {
                            id: mid,
                            role: "manager".into(),
                            agent_id: parent.into(),
                            parent_id: String::new(),
                            name: paname.into(),
                            model: pa.get("model").and_then(Value::as_str).unwrap_or("").into(),
                            effort: pa
                                .get("effort")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .into(),
                            preset: pa
                                .get("preset")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .into(),
                            status: "working".into(),
                            activity: pa
                                .get("activity")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .into(),
                            path: String::new(),
                            r: 5.0,
                            x: px,
                            y: py,
                            vx: 0.0,
                            vy: 0.0,
                            fx: None,
                            fy: None,
                            a: 0.0,
                            out: false,
                            out_at: None,
                            h: 1.0,
                            state: "active".into(),
                            done: false,
                            done_at: None,
                            manager_id: Some(1),
                            tokens: 0.0,
                            checks: 0,
                            files_len: 0,
                        });
                        open_for.push(paname.to_string());
                        m_idx = Some(self.nodes.len() - 1);
                    }
                }
                let Some(mi) = m_idx else {
                    continue;
                };
                if self.nodes[mi].state == "done" {
                    self.nodes[mi].state = "active".into();
                }
                let m_id = self.nodes[mi].id;
                let (wx, wy) = self.mk_node_pos(Some((self.nodes[mi].x, self.nodes[mi].y)), 20.0);
                let wid = self.next_id;
                self.next_id += 1;
                self.nodes.push(SNode {
                    id: wid,
                    role: "worker".into(),
                    agent_id: aid.into(),
                    parent_id: parent.into(),
                    name: name.into(),
                    model: model.into(),
                    effort: effort.into(),
                    preset: String::new(),
                    status: status.into(),
                    activity: act.into(),
                    path: String::new(),
                    r: 2.4,
                    x: wx,
                    y: wy,
                    vx: 0.0,
                    vy: 0.0,
                    fx: None,
                    fy: None,
                    a: 0.0,
                    out: false,
                    out_at: None,
                    h: 1.0,
                    state: "active".into(),
                    done: false,
                    done_at: None,
                    manager_id: Some(m_id),
                    tokens: tok,
                    checks: chk,
                    files_len: flen,
                });
                w_idx = Some(self.nodes.len() - 1);
                reheat_v = reheat_v.max(0.3);
                let mdl_s = if model.is_empty() {
                    String::new()
                } else {
                    format!(
                        " · {}{}",
                        esc_simple(model),
                        if effort.is_empty() {
                            String::new()
                        } else {
                            format!(" · {}", esc_simple(effort))
                        }
                    )
                };
                toasts.push(json!({
                    "kind": "wk",
                    "html": format!("<b>{}</b> · started{mdl_s}", esc_simple(name))
                }));
            }
            if let Some(wi) = w_idx {
                let w = &mut self.nodes[wi];
                w.model = model.into();
                w.effort = effort.into();
                w.status = status.into();
                w.activity = act.into();
                w.tokens = tok;
                w.checks = chk;
                w.files_len = flen;
                if status == "working" {
                    w.done_at = None;
                } else if w.done_at.is_none() {
                    w.done_at = Some(self.sim_t);
                    toasts.push(json!({
                        "kind": "wk",
                        "html": format!("<b>{}</b> · {}{}", esc_simple(name), Self::ended_html(status), Self::spend_str(w))
                    }));
                }
            }
        }

        // Retract disappeared swarm entries
        for n in &mut self.nodes {
            if !n.agent_id.is_empty() && !by_aid.contains_key(&n.agent_id) {
                if n.role == "manager" && n.state == "active" {
                    n.state = "done".into();
                    n.done_at = Some(self.sim_t);
                } else if n.role == "worker" && n.done_at.is_none() {
                    n.done_at = Some(self.sim_t);
                }
            }
        }

        if reheat_v > 0.0 {
            self.reheat(reheat_v);
        }
        json!({
            "toasts": toasts,
            "openFor": open_for,
            "reheated": reheat_v > 0.0
        })
    }

    fn bm_snapshot(&self, swarm_list: &[Value]) -> Value {
        let mut secs = Vec::new();
        let marks = |st: &str| match st {
            "stopped" => "–",
            "failed" | "blocked" => "!",
            _ => "✓",
        };
        let run_line = |mdl: &str, eff: &str, self_name: &str| -> String {
            let m_html = if !mdl.is_empty() && mdl != self_name {
                format!("<span class=\"m\">{}</span>", esc_simple(mdl))
            } else {
                String::new()
            };
            if !mdl.is_empty() && !eff.is_empty() {
                format!("{m_html}<span class=\"e\">{}</span>", esc_simple(eff))
            } else {
                m_html
            }
        };

        for m in self.nodes.iter().filter(|n| n.role == "manager") {
            let done = m.state != "active";
            let kids: Vec<&Value> = swarm_list
                .iter()
                .filter(|a| a.get("parent").and_then(Value::as_str) == Some(m.agent_id.as_str()))
                .collect();
            let end_mark = if !m.status.is_empty() && m.status != "working" {
                marks(&m.status)
            } else {
                ""
            };
            let tag = if done {
                if end_mark.is_empty() {
                    "✓".to_string()
                } else {
                    end_mark.to_string()
                }
            } else if !kids.is_empty() {
                let fin = kids
                    .iter()
                    .filter(|a| {
                        let s = a.get("status").and_then(Value::as_str).unwrap_or("");
                        s != "working" && s != "queued"
                    })
                    .count();
                format!("{fin}/{}", kids.len())
            } else {
                m.activity.clone()
            };

            let ws: Vec<Value> = self
                .nodes
                .iter()
                .filter(|w| w.role == "worker" && w.manager_id == Some(m.id))
                .map(|w| {
                    let working = w.status == "working";
                    let act = if working {
                        format!(
                            "<span class=\"f\">{}</span><i></i>",
                            esc_simple(&w.activity)
                        )
                    } else {
                        marks(&w.status).to_string()
                    };
                    json!({
                        "name": w.name,
                        "out": w.out,
                        "working": working,
                        "actHtml": act,
                        "runLine": run_line(&w.model, &w.effort, &w.name)
                    })
                })
                .collect();

            secs.push(json!({
                "name": m.name,
                "leaving": m.state == "leaving",
                "done": done,
                "tag": tag,
                "runLine": run_line(&m.model, &m.effort, &m.name),
                "workers": ws
            }));
        }

        let main_node = &self.nodes[0];
        let (mm, me) = self.run_of(main_node);
        let sig: String = self
            .nodes
            .iter()
            .map(|n| format!("{}|{}", n.name, self.run_of(n).0))
            .collect::<Vec<_>>()
            .join(";");

        json!({
            "mainName": main_node.name,
            "mainRunLine": run_line(mm, me, ""),
            "managersCount": self.nodes.iter().filter(|n| n.role == "manager" && n.state != "leaving").count(),
            "workersCount": self.nodes.iter().filter(|n| n.role == "worker").count(),
            "sections": secs,
            "sig": sig
        })
    }

    #[allow(clippy::too_many_lines, clippy::many_single_char_names)]
    fn draw_step(&mut self, p: &Value) -> Value {
        let dt = p.get("dt").and_then(Value::as_f64).unwrap_or(0.016);
        let opacity = p.get("opacity").and_then(Value::as_f64).unwrap_or(1.0);
        let paused = p.get("paused").and_then(Value::as_bool).unwrap_or(false);
        let solo = p.get("solo").and_then(Value::as_bool).unwrap_or(false);
        let only_orb = p.get("onlyOrb").and_then(Value::as_bool).unwrap_or(false);

        if solo {
            self.cam_tx = 0.0;
            self.cam_ty = 0.0;
            self.cam_tk = 1.0;
        }
        let has_agents = self
            .nodes
            .iter()
            .any(|n| n.role == "manager" || n.role == "worker");
        if !paused && (!solo || self.alpha > 0.004 || has_agents) {
            self.update(dt);
        }
        let mut moving = self.glide_camera(dt);
        if only_orb {
            return json!({ "moving": moving, "onlyOrb": true });
        }

        let focus = self.hover.or(self.drag_id);
        let links = self.links();
        let mut lit: Option<HashSet<u64>> = None;
        if let Some(fid) = focus {
            let mut s = HashSet::new();
            s.insert(fid);
            for &(si, ti, _, _) in &links {
                let sid = self.nodes[si].id;
                let tid = self.nodes[ti].id;
                if sid == fid {
                    s.insert(tid);
                } else if tid == fid {
                    s.insert(sid);
                }
            }
            lit = Some(s);
        }

        let hk = 1.0 - (-dt * 10.0).exp();
        for n in &mut self.nodes {
            let goal = match &lit {
                Some(set) => {
                    if set.contains(&n.id) {
                        1.0
                    } else {
                        0.15
                    }
                }
                None => 1.0,
            };
            n.h += (goal - n.h) * hk;
            if (goal - n.h).abs() > 0.004 || n.out || (1.0 - n.a).abs() > 0.004 {
                moving = true;
            }
        }

        let line_w = 1.0 / self.cam_k;
        let mut line_cmds = Vec::new();
        for &(si, ti, _, kind) in &links {
            let s = &self.nodes[si];
            let t = &self.nodes[ti];
            let on = lit.as_ref().is_some_and(|set| {
                set.contains(&s.id)
                    && set.contains(&t.id)
                    && (focus == Some(s.id) || focus == Some(t.id))
            });
            let (from, to, prog) = if kind == "mm" && t.out {
                (s, t, retract_at(t, self.sim_t, RETRACT_MM))
            } else if kind == "ms" && t.out {
                (s, t, retract_at(s, self.sim_t, RETRACT_MS))
            } else if kind == "mw" && t.out {
                (s, t, retract_at(t, self.sim_t, RETRACT_MW))
            } else if kind == "ws" && s.out {
                (t, s, retract_at(s, self.sim_t, RETRACT_WS))
            } else {
                (s, t, 0.0)
            };
            if prog >= 1.0 {
                continue;
            }
            let alive = if prog > 0.0 {
                if from.a > 0.0 { from.a } else { 1.0 }
            } else {
                s.a.min(t.a)
            };
            let a = (if prog > 0.0 { 1.0 } else { alive })
                * (if on { 0.55 } else { 0.16 * s.h.min(t.h) });
            let ex = from.x + (to.x - from.x) * (1.0 - prog);
            let ey = from.y + (to.y - from.y) * (1.0 - prog);
            line_cmds.push(json!([a, from.x, from.y, ex, ey]));
        }

        let mut dot_cmds = Vec::new();
        for n in &self.nodes {
            let is_sel = self.selected == Some(n.id)
                || (n.role == "site" && self.selected_path.as_deref() == Some(n.path.as_str()));
            let strong =
                focus == Some(n.id) || is_sel || n.role == "main" || (n.role == "site" && n.done);
            let tone = if strong {
                0
            } else if n.role == "site" {
                2
            } else {
                1
            };
            dot_cmds.push(json!([tone, n.a * n.h, n.x, n.y, n.r * (0.4 + 0.6 * n.a)]));
        }

        let k = self.cam_k;
        let fs = 10.5 / k.powf(0.65);
        let mfs = fs * 0.8;
        let zoom_in = smooth(0.3, 0.6, k);

        let mut shown_la: Vec<f64> = Vec::with_capacity(self.nodes.len());
        let mut taken: Vec<[f64; 4]> = Vec::new();
        let mut label_cmds = Vec::new();
        for n in &self.nodes {
            let is_sel = self.selected == Some(n.id)
                || (n.role == "site" && self.selected_path.as_deref() == Some(n.path.as_str()));
            let mut la = match n.role.as_str() {
                "main" => 1.0,
                "manager" => smooth(0.75, 1.05, k),
                "site" => smooth(1.3, 1.7, k),
                _ => 0.0,
            };
            if lit.as_ref().is_some_and(|set| set.contains(&n.id)) || is_sel {
                la = 1.0;
            }
            shown_la.push(la);
            la *= n.a
                * if lit.as_ref().is_some_and(|set| !set.contains(&n.id)) {
                    0.15
                } else {
                    1.0
                };
            if la < 0.02 {
                continue;
            }
            let lbl = if n.role == "site" {
                n.path.rsplit('/').next().unwrap_or(&n.path)
            } else {
                &n.name
            };
            let tone = i32::from(!(focus == Some(n.id) || is_sel));
            let y0 = n.y + n.r + 4.0 / k;
            label_cmds.push(json!([lbl, tone, la, n.x, y0]));
            if la > 0.3 {
                #[allow(clippy::cast_precision_loss)]
                let hw = (lbl.chars().count() as f64) * fs * 0.28;
                taken.push([n.x - hw, y0, n.x + hw, y0 + fs * 1.2]);
            }
        }

        let meets = |boxs: &[[f64; 4]], x0: f64, y0: f64, x1: f64, y1: f64| -> bool {
            boxs.iter()
                .any(|b| x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1])
        };

        let mut model_cmds = Vec::new();
        for (idx, n) in self.nodes.iter().enumerate() {
            if n.role == "site" {
                continue;
            }
            let a = n.a
                * zoom_in
                * if lit.as_ref().is_some_and(|set| !set.contains(&n.id)) {
                    0.15
                } else {
                    1.0
                };
            if a < 0.02 {
                continue;
            }
            let model = self.run_of(n).0;
            if model.is_empty() || model == n.name {
                continue;
            }
            let is_sel = self.selected == Some(n.id);
            let text = clip(model, 22);
            let x = n.x;
            let mut y = n.y + n.r + 4.0 / k + fs * 1.25 * shown_la[idx];
            #[allow(clippy::cast_precision_loss)]
            let half = (text.chars().count() as f64) * mfs * 0.28;
            let h = mfs * 1.2;
            if meets(&taken, x - half, y, x + half, y + h) {
                let above = n.y - n.r - 4.0 / k - h;
                for cand_y in [y + mfs * 1.3, above, y + mfs * 2.6] {
                    if !meets(&taken, x - half, cand_y, x + half, cand_y + h) {
                        y = cand_y;
                        break;
                    }
                }
            }
            taken.push([x - half, y, x + half, y + h]);
            let tone = i32::from(!(focus == Some(n.id) || is_sel));
            model_cmds.push(json!([text, tone, a, x, y]));
        }

        json!({
            "moving": moving,
            "onlyOrb": false,
            "rest": self.drag_id.is_none() && !self.panning && !moving && self.alpha <= 0.004 && !has_agents,
            "transform": [self.dpr * self.cam_k, 0.0, 0.0, self.dpr * self.cam_k, self.dpr * (self.cx + self.cam_x), self.dpr * (self.cy + self.cam_y)],
            "opacity": opacity,
            "lineW": line_w,
            "haloW": 3.0 / k,
            "fs": fs,
            "mfs": mfs,
            "lines": line_cmds,
            "dots": dot_cmds,
            "labels": label_cmds,
            "modelLabels": model_cmds,
            "mainPos": {
                "x": self.cx + self.cam_x + self.nodes[0].x * self.cam_k,
                "y": self.cy + self.cam_y + self.nodes[0].y * self.cam_k,
                "camK": self.cam_k,
                "mainR": self.nodes[0].r
            }
        })
    }

    fn spawn_spark(&mut self, burst: bool) {
        let x = self.rand01() * self.spark_w.max(1.0);
        let y = if burst {
            self.spark_h * (0.2 + self.rand01() * 0.8)
        } else {
            self.spark_h + 3.0
        };
        let r = 0.6 + self.rand01() * 0.8;
        let vy = -(7.0 + self.rand01() * 9.0);
        let sway = (self.rand01() - 0.5) * 10.0;
        let phase = self.rand01() * std::f64::consts::TAU;
        let life = if burst { self.rand01() * 1.2 } else { 0.0 };
        let span = 2.4 + self.rand01() * 2.4;
        self.sparks.push(Spark {
            x,
            y,
            r,
            vy,
            sway,
            phase,
            life,
            span,
        });
    }

    #[allow(clippy::many_single_char_names)]
    fn step_sparks(&mut self, p: &Value) -> Value {
        let init = p.get("init").and_then(Value::as_bool).unwrap_or(false);
        let w = p.get("w").and_then(Value::as_f64).unwrap_or(self.spark_w);
        let h = p.get("h").and_then(Value::as_f64).unwrap_or(self.spark_h);
        if w > 0.0 {
            self.spark_w = w;
        }
        if h > 0.0 {
            self.spark_h = h;
        }
        if init {
            self.sparks.clear();
            self.spark_due = 0.0;
            self.spark_speed = 1.0;
            self.spark_pulse = 0.0;
            for _ in 0..26 {
                self.spawn_spark(true);
            }
            return json!({ "pts": [] });
        }
        let dt = p
            .get("dt")
            .and_then(Value::as_f64)
            .unwrap_or(0.016)
            .min(0.05);
        let now = p.get("nowMs").and_then(Value::as_f64).unwrap_or(0.0);
        let mut energy = p.get("energy").and_then(Value::as_f64).unwrap_or(0.0);
        let strokes = p.get("strokes").and_then(Value::as_u64).unwrap_or(0);
        energy *= (-dt / 0.8).exp();
        self.spark_pulse *= (-dt / 0.16).exp();
        if strokes > 0 {
            self.spark_pulse = 1.0;
        }
        self.spark_speed += (1.0 + energy * 6.0 - self.spark_speed) * (1.0 - (-dt / 0.15).exp());
        self.spark_due += dt;
        while self.spark_due > 0.14 {
            self.spark_due -= 0.14;
            if self.sparks.len() < 30 {
                self.spawn_spark(false);
            }
        }
        let mut pts = Vec::with_capacity(self.sparks.len());
        let mut keep = Vec::with_capacity(self.sparks.len());
        let mut idx = 0usize;
        while idx < self.sparks.len() {
            let mut sp = self.sparks[idx].clone();
            idx += 1;
            sp.life += dt;
            if sp.life > sp.span {
                continue;
            }
            let k = sp.life / sp.span;
            let tw = 0.7 + 0.3 * ((now / 160.0) * (1.0 + energy) + sp.phase).sin();
            sp.y += sp.vy * dt * self.spark_speed;
            if sp.y < -4.0 {
                sp.y = self.spark_h + 3.0;
                sp.x = self.rand01() * self.spark_w.max(1.0);
            }
            let edge = 1.0_f64
                .min((sp.y / 14.0).max(0.0))
                .min(((self.spark_h - sp.y) / 14.0).max(0.0));
            let alpha =
                1.0_f64.min((k * std::f64::consts::PI).sin() * (0.8 + energy * 0.25) * tw) * edge;
            let x = sp.x + ((now / 900.0) * (1.0 + energy * 0.8) + sp.phase).sin() * sp.sway;
            let rad = sp.r * tw * (1.0 + energy * 0.35);
            pts.push(json!([alpha, x, sp.y, rad]));
            keep.push(sp);
        }
        self.sparks = keep;
        json!({
            "energy": energy,
            "blur": 3.0 + energy * 6.0 + self.spark_pulse * 3.0,
            "pts": pts
        })
    }
}

/// Dispatch `ui.app.swarm.*` and `ui.app.sparks` calls.
#[allow(clippy::too_many_lines)]
pub fn dispatch(op: &str, p: &Value) -> Result<Value, String> {
    SWARM.with(|cell| {
        let mut s = cell.borrow_mut();
        match op {
            "ui.app.swarm.resize" => {
                s.w = p.get("w").and_then(Value::as_f64).unwrap_or(s.w);
                s.h = p.get("h").and_then(Value::as_f64).unwrap_or(s.h);
                s.cx = p.get("cx").and_then(Value::as_f64).unwrap_or(s.cx);
                s.cy = p.get("cy").and_then(Value::as_f64).unwrap_or(s.cy);
                s.dpr = p.get("dpr").and_then(Value::as_f64).unwrap_or(s.dpr);
                Ok(json!(true))
            }
            "ui.app.swarm.set_main" => {
                if let Some(m) = p.get("name").and_then(Value::as_str) {
                    s.main_name = m.into();
                    s.nodes[0].name = m.into();
                }
                if let Some(m) = p.get("model").and_then(Value::as_str) {
                    s.main_model = m.into();
                    s.nodes[0].model = m.into();
                }
                if let Some(e) = p.get("effort").and_then(Value::as_str) {
                    s.main_effort = e.into();
                }
                Ok(json!(true))
            }
            "ui.app.swarm.apply" => {
                let list = p.get("list").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
                Ok(s.apply_swarm(list))
            }
            "ui.app.swarm.reheat" => {
                s.reheat(p.get("v").and_then(Value::as_f64).unwrap_or(0.3));
                Ok(json!(true))
            }
            "ui.app.swarm.lock_release" => {
                if let Some(did) = s.drag_id.take() {
                    if let Some(i) = s.idx_of(did) {
                        s.nodes[i].fx = None;
                        s.nodes[i].fy = None;
                    }
                }
                s.panning = false;
                Ok(json!(true))
            }
            "ui.app.swarm.pointer_down" => {
                let px = p.get("px").and_then(Value::as_f64).unwrap_or(0.0);
                let py = p.get("py").and_then(Value::as_f64).unwrap_or(0.0);
                let orb_locked = p.get("orbLocked").and_then(Value::as_bool).unwrap_or(false);
                let orb_hit = p.get("orbHit").and_then(Value::as_bool).unwrap_or(false);
                let only_orb = p.get("onlyOrb").and_then(Value::as_bool).unwrap_or(false);
                let hit = s.hit(px, py, orb_hit, only_orb);
                if orb_locked {
                    s.tap_id = hit;
                    s.tap_sx = px;
                    s.tap_sy = py;
                    s.tap_moved = false;
                    return Ok(json!({ "capture": false, "cursor": "" }));
                }
                if let Some(nid) = hit {
                    s.drag_id = Some(nid);
                    s.drag_sx = px;
                    s.drag_sy = py;
                    s.drag_moved = false;
                    if let Some(i) = s.idx_of(nid) {
                        s.nodes[i].fx = Some(s.nodes[i].x);
                        s.nodes[i].fy = Some(s.nodes[i].y);
                    }
                    s.target = 0.3;
                    s.reheat(0.3);
                } else {
                    s.panning = true;
                    s.pan_sx = px;
                    s.pan_sy = py;
                    s.pan_cx = s.cam_tx;
                    s.pan_cy = s.cam_ty;
                    s.pan_moved = false;
                }
                Ok(json!({ "capture": true, "cursor": "grabbing" }))
            }
            "ui.app.swarm.pointer_move" => {
                let px = p.get("px").and_then(Value::as_f64).unwrap_or(0.0);
                let py = p.get("py").and_then(Value::as_f64).unwrap_or(0.0);
                let orb_hit = p.get("orbHit").and_then(Value::as_bool).unwrap_or(false);
                let only_orb = p.get("onlyOrb").and_then(Value::as_bool).unwrap_or(false);
                if s.tap_id.is_some() {
                    if (px - s.tap_sx).hypot(py - s.tap_sy) > 3.0 {
                        s.tap_moved = true;
                    }
                    return Ok(json!({ "wakeMs": 0 }));
                }
                if let Some(did) = s.drag_id {
                    if (px - s.drag_sx).hypot(py - s.drag_sy) > 3.0 {
                        s.drag_moved = true;
                    }
                    let (wx, wy) = s.to_world(px, py);
                    if let Some(i) = s.idx_of(did) {
                        s.nodes[i].fx = Some(wx);
                        s.nodes[i].fy = Some(wy);
                    }
                    return Ok(json!({ "wakeMs": 0 }));
                }
                if s.panning {
                    if (px - s.pan_sx).hypot(py - s.pan_sy) > 3.0 {
                        s.pan_moved = true;
                    }
                    let nx = s.pan_cx + (px - s.pan_sx);
                    let ny = s.pan_cy + (py - s.pan_sy);
                    s.cam_x = nx;
                    s.cam_tx = nx;
                    s.cam_y = ny;
                    s.cam_ty = ny;
                    return Ok(json!({ "wakeMs": 100 }));
                }
                let was = s.hover;
                s.hover = s.hit(px, py, orb_hit, only_orb);
                let wake_ms = if s.hover == was { 0 } else { 250 };
                Ok(json!({ "wakeMs": wake_ms, "cursor": if s.hover.is_some() { "pointer" } else { "default" } }))
            }
            "ui.app.swarm.pointer_up" => {
                let is_up = p.get("isUp").and_then(Value::as_bool).unwrap_or(true);
                let mut select_name: Option<Option<String>> = None;
                if let Some(tid) = s.tap_id.take() {
                    if !s.tap_moved && is_up {
                        s.selected = Some(tid);
                        select_name = Some(s.idx_of(tid).filter(|&i| s.nodes[i].role != "site").map(|i| s.nodes[i].name.clone()));
                    }
                } else if let Some(did) = s.drag_id.take() {
                    if let Some(i) = s.idx_of(did) {
                        s.nodes[i].fx = None;
                        s.nodes[i].fy = None;
                        if !s.drag_moved {
                            s.selected = Some(did);
                            select_name = Some(if s.nodes[i].role == "site" { None } else { Some(s.nodes[i].name.clone()) });
                        }
                    }
                } else if s.panning {
                    if !s.pan_moved {
                        s.selected = None;
                        select_name = Some(None);
                    }
                    s.panning = false;
                }
                let cursor = if s.hover.is_some() { "pointer" } else { "default" };
                Ok(json!({ "cursor": cursor, "selectedChanged": select_name.is_some(), "selectedName": select_name.flatten() }))
            }
            "ui.app.swarm.pointer_leave" => {
                s.tap_id = None;
                let wake_ms = if s.drag_id.is_none() && !s.panning {
                    s.hover = None;
                    250
                } else {
                    0
                };
                Ok(json!({ "wakeMs": wake_ms }))
            }
            "ui.app.swarm.wheel" => {
                let px = p.get("px").and_then(Value::as_f64).unwrap_or(0.0);
                let py = p.get("py").and_then(Value::as_f64).unwrap_or(0.0);
                let dy = p.get("dy").and_then(Value::as_f64).unwrap_or(0.0);
                let nk = (s.cam_tk * (-dy * 0.0016).exp()).clamp(0.3, 4.0);
                let wx = (px - s.cx - s.cam_tx) / s.cam_tk;
                let wy = (py - s.cy - s.cam_ty) / s.cam_tk;
                s.cam_tx = px - s.cx - wx * nk;
                s.cam_ty = py - s.cy - wy * nk;
                s.cam_tk = nk;
                Ok(json!(true))
            }
            "ui.app.swarm.dblclick" => {
                s.cam_tx = 0.0;
                s.cam_ty = 0.0;
                s.cam_tk = 1.0;
                Ok(json!(true))
            }
            "ui.app.swarm.select" => {
                let name = p.get("name").and_then(Value::as_str);
                s.selected = name.and_then(|nm| s.nodes.iter().find(|n| n.name == nm).map(|n| n.id));
                Ok(json!(s.selected.and_then(|id| s.idx_of(id).filter(|&i| s.nodes[i].role != "site").map(|i| s.nodes[i].name.clone()))))
            }
            "ui.app.swarm.bm" => {
                let list = p.get("list").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
                Ok(s.bm_snapshot(list))
            }
            "ui.app.swarm.draw" => Ok(s.draw_step(p)),
            "ui.app.sparks" => Ok(s.step_sparks(p)),
            _ => Err(format!("unknown swarm op: {op}")),
        }
    })
}
