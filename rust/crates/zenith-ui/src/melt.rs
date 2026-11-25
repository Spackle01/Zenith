//! Liquid waiting mark geometry matching `app/renderer/melt.js`.

use serde::Serialize;
use std::f64::consts::{FRAC_PI_2, PI, TAU};

pub const LOOP_SEC: f64 = 6.1;
const STAGGER: f64 = 0.45;
const CORE: f64 = 9.3;
const DROP: f64 = 5.2;
const REACH: f64 = 18.5;
const BASE_DEG: [f64; 3] = [-90.0, 30.0, 150.0];

#[derive(Debug, Clone, Serialize)]
pub struct MeltDrop {
    pub cx: String,
    pub cy: String,
    pub r: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct MeltFrame {
    pub core_r: String,
    pub drops: Vec<MeltDrop>,
    pub necks: Vec<String>,
}

fn smooth(x: f64) -> f64 {
    if x <= 0.0 {
        0.0
    } else if x >= 1.0 {
        1.0
    } else {
        x * x * x * (x * (x * 6.0 - 15.0) + 10.0)
    }
}

fn out(p: f64) -> f64 {
    if p < 1.4 {
        smooth(p / 1.4)
    } else if p < 3.3 {
        let s = (PI * (p - 1.4) / 1.9).sin();
        1.0 - 0.04 * s * s
    } else if p < 4.7 {
        1.0 - smooth((p - 3.3) / 1.4)
    } else {
        0.0
    }
}

fn fmt2(v: f64) -> String {
    format!("{v:.2}")
}

fn pt(cx: f64, cy: f64, ang: f64, r: f64) -> (f64, f64) {
    (cx + ang.cos() * r, cy + ang.sin() * r)
}

fn neck(ax: f64, ay: f64, r1: f64, bx: f64, by: f64, r2: f64) -> String {
    let dx = bx - ax;
    let dy = by - ay;
    let d = dx.hypot(dy);
    let far = r1 + r2 * 2.5;
    if r1 == 0.0 || r2 == 0.0 || d > far || d <= (r1 - r2).abs() + 0.01 {
        return "M0 0".to_string();
    }
    let v = 0.5
        * if d <= r1 + r2 {
            1.5
        } else {
            ((far - d) / (far - r1 - r2)).max(0.42)
        };
    let handle = 2.4_f64;
    let (u1, u2) = if d < r1 + r2 {
        (
            ((r1 * r1 + d * d - r2 * r2) / (2.0 * r1 * d))
                .clamp(-1.0, 1.0)
                .acos(),
            ((r2 * r2 + d * d - r1 * r1) / (2.0 * r2 * d))
                .clamp(-1.0, 1.0)
                .acos(),
        )
    } else {
        (0.0, 0.0)
    };
    let base = dy.atan2(dx);
    let spread = ((r1 - r2) / d).clamp(-1.0, 1.0).acos();
    let a1 = base + u1 + (spread - u1) * v;
    let a2 = base - u1 - (spread - u1) * v;
    let a3 = base + PI - u2 - (PI - u2 - spread) * v;
    let a4 = base - PI + u2 + (PI - u2 - spread) * v;

    let p1a = pt(ax, ay, a1, r1);
    let p1b = pt(ax, ay, a2, r1);
    let p2a = pt(bx, by, a3, r2);
    let p2b = pt(bx, by, a4, r2);

    let k = (v * handle).min((p1a.0 - p2a.0).hypot(p1a.1 - p2a.1) / (r1 + r2))
        * ((d * 2.0) / (r1 + r2)).min(1.0);
    let h1 = pt(p1a.0, p1a.1, a1 - FRAC_PI_2, r1 * k);
    let h2 = pt(p2a.0, p2a.1, a3 + FRAC_PI_2, r2 * k);
    let h3 = pt(p2b.0, p2b.1, a4 - FRAC_PI_2, r2 * k);
    let h4 = pt(p1b.0, p1b.1, a2 + FRAC_PI_2, r1 * k);

    format!(
        "M{} {}C{} {} {} {} {} {}L{} {}C{} {} {} {} {} {}Z",
        fmt2(p1a.0),
        fmt2(p1a.1),
        fmt2(h1.0),
        fmt2(h1.1),
        fmt2(h2.0),
        fmt2(h2.1),
        fmt2(p2a.0),
        fmt2(p2a.1),
        fmt2(p2b.0),
        fmt2(p2b.1),
        fmt2(h3.0),
        fmt2(h3.1),
        fmt2(h4.0),
        fmt2(h4.1),
        fmt2(p1b.0),
        fmt2(p1b.1),
    )
}

/// Compute exact SVG neck paths and drop/core circle attributes for time `t` seconds.
pub fn frame(t: f64, cx: f64, cy: f64) -> MeltFrame {
    let mut ks = [0.0_f64; 3];
    let mut ps = [0.0_f64; 3];
    let mut swell = 0.0_f64;
    for (i, &st) in [0.0_f64, 1.0, 2.0].iter().enumerate() {
        let p = (t - st * STAGGER).rem_euclid(LOOP_SEC);
        ps[i] = p;
        ks[i] = out(p);
        let z = (p - 4.6) / 0.3;
        swell += (-(z * z)).exp();
    }
    let turn = (t * TAU) / 44.0;
    let r0 = CORE - (1.1 * (ks[0] + ks[1] + ks[2])) / 3.0 + 0.45 * swell;

    let mut drops = Vec::with_capacity(3);
    let mut necks = Vec::with_capacity(3);
    for (i, deg) in BASE_DEG.iter().enumerate() {
        let k = ks[i];
        let p = ps[i];
        let ang = deg.to_radians() + turn;
        let sway = 1.7 * ((TAU * p) / LOOP_SEC).sin() * smooth(k);
        let px = cx + ang.cos() * REACH * k - ang.sin() * sway;
        let py = cy + ang.sin() * REACH * k + ang.cos() * sway;
        let r = DROP * (0.72 + 0.28 * k.min(1.0));
        drops.push(MeltDrop {
            cx: fmt2(px),
            cy: fmt2(py),
            r: fmt2(r),
        });
        necks.push(neck(cx, cy, r0, px, py, r));
    }

    MeltFrame {
        core_r: fmt2(r0),
        drops,
        necks,
    }
}
