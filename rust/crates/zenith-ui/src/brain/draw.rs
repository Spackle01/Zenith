//! 2D and 3D `Canvas2D` batch render command generation for Obsidian Brain graphs.

use serde_json::{Value, json};
use std::collections::{BTreeMap, HashSet};

use super::sim::{ALPHA_MIN, BrainSim, DIM};

const FONT: &str = "\"DM Sans\", \"Segoe UI\", system-ui, sans-serif";

fn grow(born: f64, now_ms: f64) -> f64 {
    let t = (now_ms - born) / 520.0;
    if t >= 1.0 {
        return 1.0;
    }
    if t <= 0.0 {
        return 0.0;
    }
    let u = 1.0 - t;
    1.0 - u * u * u
}

fn rgba_q(col: [u8; 3], a: f64) -> String {
    let q = (a * 32.0).round().clamp(0.0, 32.0);
    format!("rgba({},{},{},{:.3})", col[0], col[1], col[2], q / 32.0)
}

fn clip_title(title: &str) -> String {
    if title.chars().count() > 38 {
        let mut s: String = title.chars().take(37).collect();
        s.push('…');
        s
    } else {
        title.to_string()
    }
}

pub fn step_frame(sim: &mut BrainSim, p: &Value) -> Value {
    sim.w = p.get("w").and_then(Value::as_f64).unwrap_or(800.0);
    sim.h = p.get("h").and_then(Value::as_f64).unwrap_or(600.0);
    sim.cx = p.get("cx").and_then(Value::as_f64).unwrap_or(sim.w * 0.5);
    sim.cy = p.get("cy").and_then(Value::as_f64).unwrap_or(sim.h * 0.5);
    sim.dpr = p.get("dpr").and_then(Value::as_f64).unwrap_or(1.0);
    let dt = p
        .get("dt")
        .and_then(Value::as_f64)
        .unwrap_or(0.016)
        .min(0.05);
    let now_ms = p.get("nowMs").and_then(Value::as_f64).unwrap_or(0.0);

    let k60 = |a: f64| 1.0 - a.powf(dt * 60.0);
    let ease = k60(0.9);
    let zoom_ease = k60(0.85);

    if sim.want_fit {
        sim.want_fit = false;
        sim.fit_now();
    }
    if sim.cam_goal {
        let (gs, gpx, gpy) = sim.fit_goal();
        let e = k60(0.9);
        let back = sim.in_3d() && !sim.display.d3;
        let gx = gpx + if back { sim.pivot[0] * gs } else { 0.0 };
        let gy = gpy + if back { sim.pivot[1] * gs } else { 0.0 };
        sim.scale += (gs - sim.scale) * e;
        sim.target_scale = sim.scale;
        sim.pan_x += (gx - sim.pan_x) * e;
        sim.pan_y += (gy - sim.pan_y) * e;
        if (gs / sim.scale - 1.0).abs() < 0.004
            && (gx - sim.pan_x).abs() < 0.5
            && (gy - sim.pan_y).abs() < 0.5
        {
            sim.cam_goal = false;
        }
    }

    let mut stat_changed = false;
    let mut timelapse_step = false;
    if let Some(ref mut tl) = sim.timelapse {
        tl.t += dt * 1000.0;
        if tl.t >= tl.every {
            tl.t = 0.0;
            tl.count += 1;
            timelapse_step = true;
            if tl.count > tl.total {
                sim.timelapse = None;
            }
        }
    }
    if timelapse_step {
        sim.rebuild(now_ms);
        sim.reheat(0.3);
        sim.cam_goal = true;
        stat_changed = true;
    }

    sim.acc += dt;
    let mut steps = 0usize;
    while sim.acc >= 1.0 / 60.0 && steps < 3 {
        if sim.alpha > ALPHA_MIN {
            sim.tick();
        }
        sim.acc -= 1.0 / 60.0;
        steps += 1;
    }
    if sim.acc > 0.1 {
        sim.acc = 0.0;
    }
    sim.step_zoom(zoom_ease);
    sim.step3(dt);

    sim.animating = sim.alpha > ALPHA_MIN
        || sim.cam_goal
        || sim.timelapse.is_some()
        || sim.drag_node.is_some()
        || sim.panning.is_some()
        || sim.mix3 > 0.0
        || (sim.scale / sim.target_scale - 1.0).abs() >= 0.01;

    if sim.nodes.is_empty() {
        sim.animating = false;
        return json!({ "empty": true, "animating": false, "statChanged": stat_changed });
    }

    if sim.in_3d() {
        return draw_3d(sim, dt, ease, now_ms, stat_changed);
    }
    draw_2d(sim, ease, now_ms, stat_changed)
}

fn near_set(sim: &BrainSim, hl: Option<usize>) -> HashSet<usize> {
    let mut set = HashSet::new();
    if let Some(h) = hl {
        set.insert(h);
        for l in &sim.links {
            if l.s == h {
                set.insert(l.t);
            } else if l.t == h {
                set.insert(l.s);
            }
        }
    }
    set
}

#[allow(clippy::too_many_lines)]
fn draw_2d(sim: &mut BrainSim, ease: f64, now_ms: f64, stat_changed: bool) -> Value {
    let sc_d = sim.dpr * sim.scale;
    let transform = [
        sc_d,
        0.0,
        0.0,
        sc_d,
        sim.dpr * (sim.cx + sim.pan_x),
        sim.dpr * (sim.cy + sim.pan_y),
    ];

    let node_scale = (1.0_f64 / sim.scale).sqrt();
    let margin = 80.0 / sim.scale;
    let x0 = (-sim.cx - sim.pan_x) / sim.scale - margin;
    let x1 = (sim.w - sim.cx - sim.pan_x) / sim.scale + margin;
    let y0 = (-sim.cy - sim.pan_y) / sim.scale - margin;
    let y1 = (sim.h - sim.cy - sim.pan_y) / sim.scale + margin;
    let hl = sim.drag_node.or(sim.hover);
    let near = near_set(sim, hl);

    let mut dot_buckets: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    for i in 0..sim.nodes.len() {
        let target_fade = if hl.is_none() || near.contains(&i) {
            1.0
        } else {
            DIM
        };
        sim.nodes[i].fade += (target_fade - sim.nodes[i].fade) * ease;
        let sz = sim.size_of(&sim.nodes[i]);
        let g = grow(sim.nodes[i].born, now_ms);
        let r = sz * node_scale * g;
        sim.nodes[i].r = r;

        let n = &sim.nodes[i];
        if hl == Some(i)
            || n.x < x0 - r
            || n.x > x1 + r
            || n.y < y0 - r
            || n.y > y1 + r
            || r <= 0.01
        {
            continue;
        }
        let mut a = n.fade;
        let col = if n.path == sim.focus_path && n.kind == "note" {
            sim.colors.accent
        } else if n.kind == "unresolved" {
            a *= 0.5;
            sim.colors.faint
        } else {
            n.tint.unwrap_or(sim.colors.node)
        };
        let style = rgba_q(col, a);
        let arr = dot_buckets.entry(style).or_default();
        arr.push(n.x);
        arr.push(n.y);
        arr.push(r);
    }

    let line_w = sim.display.link_size / sim.scale;
    let arrow_a = ((sim.scale - 0.3) * 2.0).clamp(0.0, 1.0);
    let show_arrows = sim.display.arrows && arrow_a > 0.01 && line_w > 0.0;

    let mut link_buckets: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    let mut arrow_buckets: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    let mut incident_lines: Vec<(String, f64, f64, f64, f64)> = Vec::new();

    for i in 0..sim.links.len() {
        let (si, ti) = (sim.links[i].s, sim.links[i].t);
        let incident = hl.is_some_and(|h| si == h || ti == h);
        let target_a = if hl.is_none() || incident { 1.0 } else { DIM };
        sim.links[i].a += (target_a - sim.links[i].a) * ease;

        let la = sim.links[i].a;
        let (s, t) = (&sim.nodes[si], &sim.nodes[ti]);
        if (s.x < x0 && t.x < x0)
            || (s.x > x1 && t.x > x1)
            || (s.y < y0 && t.y < y0)
            || (s.y > y1 && t.y > y1)
        {
            continue;
        }
        let dx = t.x - s.x;
        let dy = t.y - s.y;
        let d = dx.hypot(dy);
        let (rs, rt) = (s.r, t.r);
        if d <= rs + rt + 0.5 {
            continue;
        }
        let sx = s.x + dx * rs / d;
        let sy = s.y + dy * rs / d;
        let tx = t.x - dx * rt / d;
        let ty = t.y - dy * rt / d;
        let min_f = s.fade.min(t.fade);
        if incident {
            incident_lines.push((rgba_q(sim.colors.accent, la * min_f), sx, sy, tx, ty));
        } else {
            let style = rgba_q(sim.colors.line, la * min_f);
            let arr = link_buckets.entry(style).or_default();
            arr.push(sx);
            arr.push(sy);
            arr.push(tx);
            arr.push(ty);
        }
        if show_arrows && d > line_w {
            let k = 2.0 * sim.display.link_size.sqrt() / sim.scale;
            let inv_d = 1.0 / d;
            let tip = rt + 1.0;
            let ca = dx * inv_d;
            let sa = dy * inv_d;
            let ax = t.x - dx * tip * inv_d;
            let ay = t.y - dy * tip * inv_d;
            let style = rgba_q(sim.colors.text, 0.5 * arrow_a * la);
            let pts = arrow_buckets.entry(style).or_default();
            pts.push(ax);
            pts.push(ay);
            pts.push(ax + (-4.0 * ca + 2.0 * sa) * k);
            pts.push(ay + (-4.0 * sa - 2.0 * ca) * k);
            pts.push(ax + (-3.0 * ca) * k);
            pts.push(ay + (-3.0 * sa) * k);
            pts.push(ax + (-4.0 * ca - 2.0 * sa) * k);
            pts.push(ay + (-4.0 * sa + 2.0 * ca) * k);
        }
    }

    let hover_info = hl.and_then(|h| {
        let hn = sim.nodes.get(h)?;
        if hn.r <= 0.01 {
            return None;
        }
        let dot = if hn.x >= x0 - hn.r && hn.x <= x1 + hn.r && hn.y >= y0 - hn.r && hn.y <= y1 + hn.r
        {
            Some(json!({ "x": hn.x, "y": hn.y, "r": hn.r, "style": rgba_q(sim.colors.accent, hn.fade) }))
        } else {
            None
        };
        let ring = (1.0_f64 / sim.scale / node_scale).max(1.0);
        let ring_r = (sim.size_of(hn) + ring * 0.5) * node_scale * grow(hn.born, now_ms);
        Some(json!({
            "dot": dot,
            "ring": {
                "x": hn.x,
                "y": hn.y,
                "r": ring_r,
                "width": ring * node_scale,
                "style": rgba_q(sim.colors.accent, 1.0)
            }
        }))
    });

    let text_alpha = (sim.scale.log2() + 1.0 - sim.display.text_fade).clamp(0.0, 1.0);
    let mut label_batches: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    for i in 0..sim.nodes.len() {
        let is_hl = hl == Some(i);
        let mut v = if is_hl {
            1.0
        } else {
            sim.nodes[i].fade * text_alpha
        };
        sim.nodes[i].move_text +=
            ((if is_hl { 15.0 } else { 0.0 }) - sim.nodes[i].move_text) * ease;
        let n = &sim.nodes[i];
        if v < 0.01 || n.r <= 0.01 {
            continue;
        }
        if n.x < x0 - 300.0 || n.x > x1 + 300.0 || n.y < y0 - 40.0 || n.y > y1 + 200.0 {
            continue;
        }
        let sz = sim.size_of(n);
        let mult = if is_hl && sim.scale < 1.0 {
            1.0 / node_scale / sim.scale
        } else {
            1.0
        };
        let fs = (14.0 + sz / 4.0) * node_scale * mult;
        let px = (fs * 4.0).round() / 4.0;
        let font = format!("400 {px}px {FONT}");
        if n.kind == "unresolved" {
            v *= 0.6;
        }
        let style = rgba_q(sim.colors.text, v);
        let key = format!("{font}\u{0000}{style}");
        let items = label_batches.entry(key).or_default();
        items.push(json!(clip_title(&n.title)));
        items.push(json!(n.x));
        items.push(json!(
            n.y + (sz + 5.0) * node_scale + n.move_text / sim.scale
        ));
    }

    let lines: Vec<Value> = link_buckets
        .into_iter()
        .map(|(style, coords)| json!({ "style": style, "coords": coords }))
        .collect();
    let inc_out: Vec<Value> = incident_lines
        .into_iter()
        .map(|(style, sx, sy, tx, ty)| json!({ "style": style, "coords": [sx, sy, tx, ty] }))
        .collect();
    let dots: Vec<Value> = dot_buckets
        .into_iter()
        .map(|(style, coords)| json!({ "style": style, "coords": coords }))
        .collect();
    let arrows: Vec<Value> = arrow_buckets
        .into_iter()
        .map(|(style, pts)| json!({ "style": style, "pts": pts }))
        .collect();
    let labels = finish_label_batches(label_batches);

    json!({
        "empty": false,
        "d3": false,
        "animating": sim.animating,
        "statChanged": stat_changed,
        "transform": transform,
        "lineW": line_w,
        "lines": lines,
        "incidentLines": inc_out,
        "dots": dots,
        "arrows": arrows,
        "hover": hover_info,
        "labels": labels
    })
}

fn finish_label_batches(batches: BTreeMap<String, Vec<Value>>) -> Vec<Value> {
    batches
        .into_iter()
        .filter_map(|(k, items)| {
            let (font, style) = k.split_once('\u{0000}')?;
            Some(json!({ "font": font, "style": style, "items": items }))
        })
        .collect()
}

#[allow(clippy::too_many_lines, clippy::similar_names)]
fn draw_3d(sim: &mut BrainSim, dt: f64, ease: f64, now_ms: f64, stat_changed: bool) -> Value {
    let e3 = 1.0 - 0.92_f64.powf(dt * 60.0);
    let (mx, my, mz, mr) = sim.measure3();
    let settling = (mx - sim.pivot[0]).abs()
        + (my - sim.pivot[1]).abs()
        + (mz - sim.pivot[2]).abs()
        + (mr - sim.bound).abs()
        > 0.05;
    sim.pivot[0] += (mx - sim.pivot[0]) * e3;
    sim.pivot[1] += (my - sim.pivot[1]) * e3;
    sim.pivot[2] += (mz - sim.pivot[2]) * e3;
    sim.bound += (mr - sim.bound) * e3;

    let mut turning = false;
    if sim.rot_drag.is_some() {
        turning = true;
    } else if let Some(goal) = sim.rot_goal {
        let mut diff = 0.0_f64;
        for i in 0..9 {
            let d = goal[i] - sim.rot_mat[i];
            sim.rot_mat[i] += d * e3;
            diff = diff.max(d.abs());
        }
        BrainSim::orthonormal(&mut sim.rot_mat);
        turning = true;
        if diff < 0.0015 {
            sim.rot_mat = goal;
            sim.rot_goal = None;
        }
    } else if sim.spin_x != 0.0 || sim.spin_y != 0.0 {
        if sim.spin_x.abs() + sim.spin_y.abs() < 0.03 {
            sim.spin_x = 0.0;
            sim.spin_y = 0.0;
        } else {
            let sy = sim.spin_y * dt;
            let sx = sim.spin_x * dt;
            BrainSim::turn_mat(&mut sim.rot_mat, sy, sx);
            let f = 0.965_f64.powf(dt * 60.0);
            sim.spin_x *= f;
            sim.spin_y *= f;
            turning = true;
        }
    }

    let changing = turning
        || settling
        || sim.flatten
        || sim.alpha > ALPHA_MIN
        || (sim.mix3 > 0.0 && sim.mix3 < 1.0)
        || sim.drag_node.is_some()
        || sim.timelapse.is_some();
    sim.animating = changing
        || sim.cam_goal
        || sim.panning.is_some()
        || (sim.scale / sim.target_scale - 1.0).abs() >= 0.01;

    let node_cnt = sim.nodes.len();
    let link_cnt = sim.links.len();
    let persp = sim.mix3;
    let cam_d = sim.cam_dist();
    let ox = sim.cx + sim.pan_x;
    let oy = sim.cy + sim.pan_y;
    let rot_m = sim.rot_mat;
    for node_item in &mut sim.nodes {
        let (vx, vy, vz) = (
            node_item.x - sim.pivot[0],
            node_item.y - sim.pivot[1],
            node_item.z - sim.pivot[2],
        );
        let cz = rot_m[6] * vx + rot_m[7] * vy + rot_m[8] * vz;
        let fac = cam_d / (cam_d * 0.2).max(cam_d + cz * persp);
        node_item.sx = ox + (rot_m[0] * vx + rot_m[1] * vy + rot_m[2] * vz) * fac * sim.scale;
        node_item.sy = oy + (rot_m[3] * vx + rot_m[4] * vy + rot_m[5] * vz) * fac * sim.scale;
        node_item.sz = cz;
        node_item.sf = fac;
    }

    let hl = sim.drag_node.or(sim.hover);
    let near = near_set(sim, hl);
    for (i, node_item) in sim.nodes.iter_mut().enumerate() {
        let tgt = if hl.is_none() || near.contains(&i) {
            1.0
        } else {
            DIM
        };
        node_item.fade += (tgt - node_item.fade) * ease;
    }
    for link in &mut sim.links {
        let inc = hl.is_some_and(|h| link.s == h || link.t == h);
        link.a += ((if hl.is_none() || inc { 1.0 } else { DIM }) - link.a) * ease;
    }

    let total = node_cnt + link_cnt;
    #[allow(clippy::cast_possible_wrap)]
    let gen_i64 = sim.topo_gen as i64;
    if changing || sim.sorted_gen != gen_i64 || sim.order.len() != total {
        sim.depth_arr.resize(total, 0.0);
        for i in 0..node_cnt {
            sim.depth_arr[i] = sim.nodes[i].sz;
        }
        for j in 0..link_cnt {
            let link = &sim.links[j];
            sim.depth_arr[node_cnt + j] =
                f64::midpoint(sim.nodes[link.s].sz, sim.nodes[link.t].sz) + 0.5;
        }
        sim.order = (0..total).collect();
        let depth = &sim.depth_arr;
        sim.order.sort_by(|&a, &b| depth[b].total_cmp(&depth[a]));
        sim.sorted_gen = gen_i64;
    }

    let sc = sim.scale.sqrt();
    let bnd = sim.bound.max(60.0);
    let cue = |z: f64| 1.0 - 0.5 * persp * ((z + bnd) / (2.0 * bnd)).clamp(0.0, 1.0);
    let line_k = sim.display.link_size;
    let mut ops: Vec<Value> = Vec::new();

    for k in 0..total {
        let id = sim.order[k];
        if id >= node_cnt {
            let link = &sim.links[id - node_cnt];
            let (src, dst) = (&sim.nodes[link.s], &sim.nodes[link.t]);
            if (src.sx < -80.0 && dst.sx < -80.0)
                || (src.sx > sim.w + 80.0 && dst.sx > sim.w + 80.0)
                || (src.sy < -80.0 && dst.sy < -80.0)
                || (src.sy > sim.h + 80.0 && dst.sy > sim.h + 80.0)
            {
                continue;
            }
            let (dx, dy) = (dst.sx - src.sx, dst.sy - src.sy);
            let dist = dx.hypot(dy);
            let rs = sim.size_of(src) * sc * src.sf * grow(src.born, now_ms);
            let rt = sim.size_of(dst) * sc * dst.sf * grow(dst.born, now_ms);
            if dist <= rs + rt + 0.5 {
                continue;
            }
            let incident = hl.is_some_and(|h| link.s == h || link.t == h);
            let col = if incident {
                sim.colors.accent
            } else {
                sim.colors.line
            };
            let style = rgba_q(
                col,
                link.a * src.fade.min(dst.fade) * cue(f64::midpoint(src.sz, dst.sz)),
            );
            let lw = line_k * (0.55 + 0.45 * f64::midpoint(src.sf, dst.sf));
            ops.push(json!([
                0,
                lw,
                style,
                src.sx + dx * rs / dist,
                src.sy + dy * rs / dist,
                dst.sx - dx * rt / dist,
                dst.sy - dy * rt / dist
            ]));
            if sim.display.arrows && dist > 12.0 {
                let k2 = 2.0 * line_k.sqrt() * dst.sf;
                let ang = dy.atan2(dx);
                let tip = rt + 1.0;
                let (ax, ay, ca, sa) = (
                    dst.sx - dx * tip / dist,
                    dst.sy - dy * tip / dist,
                    ang.cos(),
                    ang.sin(),
                );
                let astyle = rgba_q(sim.colors.text, 0.5 * link.a * cue(dst.sz));
                ops.push(json!([
                    1,
                    astyle,
                    ax,
                    ay,
                    ax + (-4.0 * ca + 2.0 * sa) * k2,
                    ay + (-4.0 * sa - 2.0 * ca) * k2,
                    ax + (-3.0 * ca) * k2,
                    ay + (-3.0 * sa) * k2,
                    ax + (-4.0 * ca - 2.0 * sa) * k2,
                    ay + (-4.0 * sa + 2.0 * ca) * k2
                ]));
            }
        } else {
            let rad = sim.size_of(&sim.nodes[id])
                * sc
                * sim.nodes[id].sf
                * grow(sim.nodes[id].born, now_ms);
            sim.nodes[id].r = rad;
            let node_ref = &sim.nodes[id];
            if rad <= 0.01
                || node_ref.sx < -rad
                || node_ref.sx > sim.w + rad
                || node_ref.sy < -rad
                || node_ref.sy > sim.h + rad
            {
                continue;
            }
            let mut al = node_ref.fade * cue(node_ref.sz);
            let col =
                if hl == Some(id) || (node_ref.path == sim.focus_path && node_ref.kind == "note") {
                    sim.colors.accent
                } else if node_ref.kind == "unresolved" {
                    al *= 0.5;
                    sim.colors.faint
                } else {
                    node_ref.tint.unwrap_or(sim.colors.node)
                };
            ops.push(json!([2, rgba_q(col, al), node_ref.sx, node_ref.sy, rad]));
            if rad > 4.0 && persp > 0.05 {
                ops.push(json!([
                    2,
                    rgba_q(sim.colors.text, 0.13 * al * persp),
                    node_ref.sx - rad * 0.28,
                    node_ref.sy - rad * 0.3,
                    rad * 0.42
                ]));
            }
        }
    }

    let hover_ring = hl.and_then(|h| {
        let hn = sim.nodes.get(h)?;
        if hn.r > 0.0 {
            Some(json!({
                "x": hn.sx,
                "y": hn.sy,
                "r": hn.r + 1.5,
                "width": 1.0,
                "style": rgba_q(sim.colors.accent, 1.0)
            }))
        } else {
            None
        }
    });

    let fade = sim.display.text_fade;
    let mut drawn = 0usize;
    let mut label_batches: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    for (i, node_item) in sim.nodes.iter_mut().enumerate().take(node_cnt) {
        let tgt = if hl == Some(i) { 15.0 } else { 0.0 };
        node_item.move_text += (tgt - node_item.move_text) * ease;
    }
    for k in (0..total).rev() {
        if drawn >= 120 {
            break;
        }
        let id = sim.order[k];
        if id >= node_cnt {
            continue;
        }
        let node_ref = &sim.nodes[id];
        let is_hl = hl == Some(id);
        let mut vis = if is_hl {
            1.0
        } else {
            node_ref.fade
                * ((sim.scale * node_ref.sf).log2() + 1.0 - fade).clamp(0.0, 1.0)
                * cue(node_ref.sz)
        };
        if vis < 0.03 || node_ref.r <= 0.01 {
            continue;
        }
        if node_ref.sx < -200.0
            || node_ref.sx > sim.w + 200.0
            || node_ref.sy < -40.0
            || node_ref.sy > sim.h + 60.0
        {
            continue;
        }
        let sz = sim.size_of(node_ref);
        let mut px = ((14.0 + sz / 4.0) * sc * node_ref.sf * 2.0).round() / 2.0;
        if is_hl && px < 13.0 {
            px = 13.0;
        }
        let font = format!("400 {px}px {FONT}");
        if node_ref.kind == "unresolved" {
            vis *= 0.6;
        }
        let style = rgba_q(sim.colors.text, vis);
        let key = format!("{font}\u{0000}{style}");
        let items = label_batches.entry(key).or_default();
        items.push(json!(clip_title(&node_ref.title)));
        items.push(json!(node_ref.sx));
        items.push(json!(
            node_ref.sy + (sz + 5.0) * sc * node_ref.sf + node_ref.move_text
        ));
        drawn += 1;
    }

    json!({
        "empty": false,
        "d3": true,
        "animating": sim.animating,
        "statChanged": stat_changed,
        "transform": [sim.dpr, 0.0, 0.0, sim.dpr, 0.0, 0.0],
        "ops3d": ops,
        "hoverRing": hover_ring,
        "labels": finish_label_batches(label_batches)
    })
}
