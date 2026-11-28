//! Pure-Rust Custom Font Foundry (`design_font`) v2:
//! - Parses arbitrary SVG `d` paths (`M/L/H/V/Q/T/C/S/A/Z`, absolute & relative, multi-contour holes)
//! - Synthesizes crisp, artifact-free 95-glyph printable ASCII typefaces using real typographic
//!   constructive geometry (superellipse rings, smooth Bezier arc ribbons, horizontal-cut diagonals,
//!   optical overshoots, proper x-height/ascender/descender proportions, and proportional sidebearings)
//! - Supports 11 base styles + combinable extreme/absurd mutations (`weight`, `width`, `slant`,
//!   `contrast`, `roundness`, `spikes`, `drip`, `jitter`, `glitch`, `pixelate`, `outline`, `seed`)
//! - Compiles spec-compliant TrueType (`.ttf`) binaries (`OS/2`, `cmap`, `glyf`, `head`, `hhea`,
//!   `hmtx`, `kern`, `loca`, `maxp`, `name`, `post`) with valid checksums & `checkSumAdjustment`
//! - Emits `@font-face` CSS + interactive Preview Board `specimen.html`.

// Glyph geometry: coordinates are small f64s (no midpoint overflow), counts stay far below 2^52, and the
// x/y/w/h/cx/cy names are the domain's own; the outline and table builders are long by nature.
#![allow(
    clippy::manual_midpoint,
    clippy::cast_precision_loss,
    clippy::similar_names,
    clippy::many_single_char_names,
    clippy::too_many_lines,
    clippy::struct_excessive_bools
)]

use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::f64::consts::PI;
use std::fmt::Write as _;
use std::fs;
use std::path::{Component, Path, PathBuf};

const UNITS_PER_EM: i16 = 1000;
const DEFAULT_ASCENDER: i16 = 800;
const DEFAULT_DESCENDER: i16 = -200;

#[derive(Debug, Clone, Copy)]
struct Pt {
    x: f64,
    y: f64,
    on: bool,
}

#[derive(Debug, Clone)]
struct GlyphData {
    cp: u32,
    advance: u16,
    contours: Vec<Vec<Pt>>,
}

#[derive(Debug, Clone)]
struct FoundryParams {
    name: String,
    style_name: String,
    slug: String,
    base_style: String,
    weight: f64,
    width_scale: f64,
    slant_deg: f64,
    contrast: f64,
    roundness: f64,
    spikes: f64,
    drip: f64,
    jitter: f64,
    glitch: f64,
    pixelate: f64,
    outline: bool,
    seed: u64,
    ascender: i16,
    descender: i16,
    y_up: bool,
    embed_base64: bool,
    fill_ascii: bool,
}

fn slugify(s: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in s.trim().chars() {
        let low = ch.to_ascii_lowercase();
        if low.is_ascii_alphanumeric() {
            out.push(low);
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "custom-font".to_string()
    } else {
        trimmed.chars().take(48).collect()
    }
}

fn safe_rel(root: &Path, rel_str: &str) -> Option<(PathBuf, String)> {
    let clean = rel_str.trim().trim_start_matches(['/', '\\']);
    if clean.is_empty() {
        return None;
    }
    let mut norm = PathBuf::new();
    for c in Path::new(clean).components() {
        match c {
            Component::Normal(p) => norm.push(p),
            Component::CurDir => {}
            _ => return None,
        }
    }
    if norm.as_os_str().is_empty() {
        return None;
    }
    Some((root.join(&norm), norm.to_string_lossy().replace('\\', "/")))
}

/* ---------- Deterministic PRNG ---------- */

struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Self(if seed == 0 { 0x9E37_79B9_7F4A_7C15 } else { seed })
    }
    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }
    #[allow(clippy::cast_precision_loss)]
    fn next_f64(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / ((1u64 << 53) as f64)
    }
    fn signed(&mut self) -> f64 {
        self.next_f64() * 2.0 - 1.0
    }
}

/* ---------- SVG Path Parser (Full M/L/H/V/Q/T/C/S/A/Z) ---------- */

#[derive(Debug)]
enum Tok {
    Cmd(char),
    Num(f64),
}

fn tokenize_svg_path(d: &str) -> Vec<Tok> {
    let bytes = d.as_bytes();
    let mut i = 0;
    let mut out = Vec::new();
    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_whitespace() || b == b',' {
            i += 1;
            continue;
        }
        if b.is_ascii_alphabetic() {
            out.push(Tok::Cmd(b as char));
            i += 1;
            continue;
        }
        let start = i;
        if b == b'+' || b == b'-' {
            i += 1;
        }
        let mut seen_dot = false;
        while i < bytes.len() {
            let c = bytes[i];
            if c.is_ascii_digit() {
                i += 1;
            } else if c == b'.' && !seen_dot {
                seen_dot = true;
                i += 1;
            } else {
                break;
            }
        }
        if i < bytes.len() && (bytes[i] == b'e' || bytes[i] == b'E') {
            i += 1;
            if i < bytes.len() && (bytes[i] == b'+' || bytes[i] == b'-') {
                i += 1;
            }
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
        }
        if i == start {
            i += 1;
            continue;
        }
        if let Ok(v) = d[start..i].parse::<f64>()
            && v.is_finite()
        {
            out.push(Tok::Num(v));
        }
    }
    out
}

fn cubic_to_quads(p0: (f64, f64), c1: (f64, f64), c2: (f64, f64), p3: (f64, f64), out: &mut Vec<Pt>) {
    let eval = |t: f64| -> (f64, f64) {
        let u = 1.0 - t;
        let x = u * u * u * p0.0 + 3.0 * u * u * t * c1.0 + 3.0 * u * t * t * c2.0 + t * t * t * p3.0;
        let y = u * u * u * p0.1 + 3.0 * u * u * t * c1.1 + 3.0 * u * t * t * c2.1 + t * t * t * p3.1;
        (x, y)
    };
    let steps = 4usize;
    for s in 0..steps {
        let t0 = s as f64 / steps as f64;
        let t1 = (s + 1) as f64 / steps as f64;
        let a = eval(t0);
        let m = eval((t0 + t1) * 0.5);
        let b = eval(t1);
        out.push(Pt { x: 2.0 * m.0 - 0.5 * (a.0 + b.0), y: 2.0 * m.1 - 0.5 * (a.1 + b.1), on: false });
        out.push(Pt { x: b.0, y: b.1, on: true });
    }
}

#[allow(clippy::too_many_arguments)]
fn arc_to_quads(
    p0: (f64, f64),
    rx_in: f64,
    ry_in: f64,
    x_rot_deg: f64,
    large_arc: bool,
    sweep: bool,
    p1: (f64, f64),
    out: &mut Vec<Pt>,
) {
    let mut rx = rx_in.abs();
    let mut ry = ry_in.abs();
    if rx < 1e-4 || ry < 1e-4 || ((p0.0 - p1.0).abs() < 1e-4 && (p0.1 - p1.1).abs() < 1e-4) {
        out.push(Pt { x: p1.0, y: p1.1, on: true });
        return;
    }
    let phi = x_rot_deg.to_radians();
    let (sin_p, cos_p) = phi.sin_cos();
    let dx2 = (p0.0 - p1.0) * 0.5;
    let dy2 = (p0.1 - p1.1) * 0.5;
    let x1p = cos_p * dx2 + sin_p * dy2;
    let y1p = -sin_p * dx2 + cos_p * dy2;
    let lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if lambda > 1.0 {
        let s = lambda.sqrt();
        rx *= s;
        ry *= s;
    }
    let num = (rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p).max(0.0);
    let den = (rx * rx * y1p * y1p + ry * ry * x1p * x1p).max(1e-9);
    let coef = (num / den).sqrt() * if large_arc == sweep { -1.0 } else { 1.0 };
    let cxp = coef * (rx * y1p / ry);
    let cyp = coef * -(ry * x1p / rx);
    let cx = cos_p * cxp - sin_p * cyp + (p0.0 + p1.0) * 0.5;
    let cy = sin_p * cxp + cos_p * cyp + (p0.1 + p1.1) * 0.5;

    let ang = |ux: f64, uy: f64, vx: f64, vy: f64| -> f64 {
        let dot = ux * vx + uy * vy;
        let len = ((ux * ux + uy * uy) * (vx * vx + vy * vy)).sqrt().max(1e-9);
        let a = (dot / len).clamp(-1.0, 1.0).acos();
        if ux * vy - uy * vx < 0.0 { -a } else { a }
    };
    let theta1 = ang(1.0, 0.0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let mut dtheta = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if !sweep && dtheta > 0.0 {
        dtheta -= 2.0 * PI;
    } else if sweep && dtheta < 0.0 {
        dtheta += 2.0 * PI;
    }
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let segs = ((dtheta.abs() / (PI / 4.0)).ceil() as usize).clamp(1, 16);
    let dt = dtheta / segs as f64;
    let pt_at = |t: f64| -> (f64, f64) {
        let (st, ct) = t.sin_cos();
        (cx + cos_p * rx * ct - sin_p * ry * st, cy + sin_p * rx * ct + cos_p * ry * st)
    };
    for k in 0..segs {
        let t0 = theta1 + k as f64 * dt;
        let t1 = t0 + dt;
        let a = pt_at(t0);
        let m = pt_at((t0 + t1) * 0.5);
        let b = pt_at(t1);
        out.push(Pt { x: 2.0 * m.0 - 0.5 * (a.0 + b.0), y: 2.0 * m.1 - 0.5 * (a.1 + b.1), on: false });
        out.push(Pt { x: b.0, y: b.1, on: true });
    }
}

#[allow(clippy::too_many_lines)]
fn parse_svg_path(d: &str, y_up: bool, ascender: f64) -> Vec<Vec<Pt>> {
    let toks = tokenize_svg_path(d);
    let mut contours: Vec<Vec<Pt>> = Vec::new();
    let mut cur: Vec<Pt> = Vec::new();
    let mut idx = 0usize;
    let mut cmd = ' ';
    let (mut cx, mut cy, mut sx, mut sy) = (0.0, 0.0, 0.0, 0.0);
    let mut last_ctrl: Option<(f64, f64)> = None;
    let mut last_cmd = ' ';

    let next_num = |i: &mut usize| -> Option<f64> {
        match toks.get(*i) {
            Some(Tok::Num(v)) => {
                *i += 1;
                Some(*v)
            }
            _ => None,
        }
    };

    while idx < toks.len() {
        if let Tok::Cmd(c) = toks[idx] {
            cmd = c;
            idx += 1;
            if cmd == 'Z' || cmd == 'z' {
                if cur.len() >= 2 {
                    contours.push(std::mem::take(&mut cur));
                } else {
                    cur.clear();
                }
                cx = sx;
                cy = sy;
                last_ctrl = None;
                last_cmd = cmd;
                continue;
            }
        }
        let rel = cmd.is_ascii_lowercase();
        let up = cmd.to_ascii_uppercase();
        match up {
            'M' => {
                let (Some(x), Some(y)) = (next_num(&mut idx), next_num(&mut idx)) else { break };
                if cur.len() >= 2 {
                    contours.push(std::mem::take(&mut cur));
                } else {
                    cur.clear();
                }
                cx = if rel { cx + x } else { x };
                cy = if rel { cy + y } else { y };
                sx = cx;
                sy = cy;
                cur.push(Pt { x: cx, y: cy, on: true });
                cmd = if rel { 'l' } else { 'L' };
                last_ctrl = None;
                last_cmd = up;
            }
            'L' => {
                let (Some(x), Some(y)) = (next_num(&mut idx), next_num(&mut idx)) else { break };
                cx = if rel { cx + x } else { x };
                cy = if rel { cy + y } else { y };
                cur.push(Pt { x: cx, y: cy, on: true });
                last_ctrl = None;
                last_cmd = up;
            }
            'H' => {
                let Some(x) = next_num(&mut idx) else { break };
                cx = if rel { cx + x } else { x };
                cur.push(Pt { x: cx, y: cy, on: true });
                last_ctrl = None;
                last_cmd = up;
            }
            'V' => {
                let Some(y) = next_num(&mut idx) else { break };
                cy = if rel { cy + y } else { y };
                cur.push(Pt { x: cx, y: cy, on: true });
                last_ctrl = None;
                last_cmd = up;
            }
            'Q' => {
                let (Some(x1), Some(y1), Some(x), Some(y)) = (
                    next_num(&mut idx), next_num(&mut idx), next_num(&mut idx), next_num(&mut idx),
                ) else { break };
                let (ax1, ay1) = if rel { (cx + x1, cy + y1) } else { (x1, y1) };
                let (ax, ay) = if rel { (cx + x, cy + y) } else { (x, y) };
                cur.push(Pt { x: ax1, y: ay1, on: false });
                cur.push(Pt { x: ax, y: ay, on: true });
                last_ctrl = Some((ax1, ay1));
                cx = ax;
                cy = ay;
                last_cmd = up;
            }
            'T' => {
                let (Some(x), Some(y)) = (next_num(&mut idx), next_num(&mut idx)) else { break };
                let (ax1, ay1) = if matches!(last_cmd, 'Q' | 'T')
                    && let Some((lx, ly)) = last_ctrl
                {
                    (2.0 * cx - lx, 2.0 * cy - ly)
                } else {
                    (cx, cy)
                };
                let (ax, ay) = if rel { (cx + x, cy + y) } else { (x, y) };
                cur.push(Pt { x: ax1, y: ay1, on: false });
                cur.push(Pt { x: ax, y: ay, on: true });
                last_ctrl = Some((ax1, ay1));
                cx = ax;
                cy = ay;
                last_cmd = up;
            }
            'C' => {
                let (Some(x1), Some(y1), Some(x2), Some(y2), Some(x), Some(y)) = (
                    next_num(&mut idx), next_num(&mut idx), next_num(&mut idx),
                    next_num(&mut idx), next_num(&mut idx), next_num(&mut idx),
                ) else { break };
                let (ax1, ay1) = if rel { (cx + x1, cy + y1) } else { (x1, y1) };
                let (ax2, ay2) = if rel { (cx + x2, cy + y2) } else { (x2, y2) };
                let (ax, ay) = if rel { (cx + x, cy + y) } else { (x, y) };
                cubic_to_quads((cx, cy), (ax1, ay1), (ax2, ay2), (ax, ay), &mut cur);
                last_ctrl = Some((ax2, ay2));
                cx = ax;
                cy = ay;
                last_cmd = up;
            }
            'S' => {
                let (Some(x2), Some(y2), Some(x), Some(y)) = (
                    next_num(&mut idx), next_num(&mut idx), next_num(&mut idx), next_num(&mut idx),
                ) else { break };
                let (ax1, ay1) = if matches!(last_cmd, 'C' | 'S')
                    && let Some((lx, ly)) = last_ctrl
                {
                    (2.0 * cx - lx, 2.0 * cy - ly)
                } else {
                    (cx, cy)
                };
                let (ax2, ay2) = if rel { (cx + x2, cy + y2) } else { (x2, y2) };
                let (ax, ay) = if rel { (cx + x, cy + y) } else { (x, y) };
                cubic_to_quads((cx, cy), (ax1, ay1), (ax2, ay2), (ax, ay), &mut cur);
                last_ctrl = Some((ax2, ay2));
                cx = ax;
                cy = ay;
                last_cmd = up;
            }
            'A' => {
                let (Some(rx), Some(ry), Some(rot), Some(la), Some(sw), Some(x), Some(y)) = (
                    next_num(&mut idx), next_num(&mut idx), next_num(&mut idx),
                    next_num(&mut idx), next_num(&mut idx), next_num(&mut idx), next_num(&mut idx),
                ) else { break };
                let (ax, ay) = if rel { (cx + x, cy + y) } else { (x, y) };
                arc_to_quads((cx, cy), rx, ry, rot, la != 0.0, sw != 0.0, (ax, ay), &mut cur);
                last_ctrl = None;
                cx = ax;
                cy = ay;
                last_cmd = up;
            }
            _ => {
                idx += 1;
            }
        }
    }
    if cur.len() >= 2 {
        contours.push(cur);
    }
    if !y_up {
        for c in &mut contours {
            for p in c.iter_mut() {
                p.y = ascender - p.y;
            }
            c.reverse();
        }
    }
    // If single contour was wound CCW by mistake, normalize to CW so TrueType renders it solid
    if contours.len() == 1 && signed_area(&contours[0]) > 0.0 {
        contours[0].reverse();
    }
    contours
}

/* ---------- Clean Typographic Constructive Geometry Primitives ---------- */

fn signed_area(pts: &[Pt]) -> f64 {
    let n = pts.len();
    if n < 3 {
        return 0.0;
    }
    let mut a = 0.0;
    for i in 0..n {
        let p = pts[i];
        let q = pts[(i + 1) % n];
        a += p.x * q.y - q.x * p.y;
    }
    a * 0.5
}

fn ensure_cw(mut pts: Vec<Pt>) -> Vec<Pt> {
    if signed_area(&pts) > 0.0 {
        pts.reverse();
    }
    pts
}

fn ensure_ccw(mut pts: Vec<Pt>) -> Vec<Pt> {
    if signed_area(&pts) < 0.0 {
        pts.reverse();
    }
    pts
}

/// Clean axis-aligned rectangle (CW).
fn rect_cw(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<Pt> {
    let (lx, rx) = (x0.min(x1), x0.max(x1));
    let (by, ty) = (y0.min(y1), y0.max(y1));
    vec![
        Pt { x: lx, y: by, on: true },
        Pt { x: lx, y: ty, on: true },
        Pt { x: rx, y: ty, on: true },
        Pt { x: rx, y: by, on: true },
    ]
}

/// Horizontal-cut diagonal parallelogram (exact horizontal top/bottom caps — zero ugly corners!).
fn diag_hcut(x0: f64, y0: f64, x1: f64, y1: f64, width: f64) -> Vec<Pt> {
    let hw = width * 0.5;
    ensure_cw(vec![
        Pt { x: x0 - hw, y: y0, on: true },
        Pt { x: x1 - hw, y: y1, on: true },
        Pt { x: x1 + hw, y: y1, on: true },
        Pt { x: x0 + hw, y: y0, on: true },
    ])
}

/// Perpendicular-cut bar between two arbitrary points (CW).
fn bar_cw(x0: f64, y0: f64, x1: f64, y1: f64, width: f64) -> Vec<Pt> {
    let dx = x1 - x0;
    let dy = y1 - y0;
    let len = (dx * dx + dy * dy).sqrt().max(1e-4);
    let nx = -dy / len * (width * 0.5);
    let ny = dx / len * (width * 0.5);
    ensure_cw(vec![
        Pt { x: x0 + nx, y: y0 + ny, on: true },
        Pt { x: x1 + nx, y: y1 + ny, on: true },
        Pt { x: x1 - nx, y: y1 - ny, on: true },
        Pt { x: x0 - nx, y: y0 - ny, on: true },
    ])
}

/// Superellipse point at angle `t` (radians): `n=2.0` circle, `n=3.2` neo-grotesk squircle, `n=8.0` brutalist.
fn super_pt(cx: f64, cy: f64, rx: f64, ry: f64, n: f64, t: f64) -> (f64, f64) {
    let (s, c) = t.sin_cos();
    let exp = 2.0 / n.clamp(1.6, 12.0);
    let x = cx + rx * c.signum() * c.abs().powf(exp);
    let y = cy + ry * s.signum() * s.abs().powf(exp);
    (x, y)
}

/// Smooth closed superellipse contour (16 quadratic Bezier segments).
fn oval_contour(cx: f64, cy: f64, rx: f64, ry: f64, n: f64, cw: bool) -> Vec<Pt> {
    let segs = 16usize;
    let mut pts = Vec::with_capacity(segs * 2);
    for k in 0..segs {
        let t0 = 2.0 * PI * (k as f64) / (segs as f64);
        let t1 = 2.0 * PI * ((k + 1) as f64) / (segs as f64);
        let a = super_pt(cx, cy, rx, ry, n, t0);
        let m = super_pt(cx, cy, rx, ry, n, (t0 + t1) * 0.5);
        let b = super_pt(cx, cy, rx, ry, n, t1);
        pts.push(Pt { x: a.0, y: a.1, on: true });
        pts.push(Pt { x: 2.0 * m.0 - 0.5 * (a.0 + b.0), y: 2.0 * m.1 - 0.5 * (a.1 + b.1), on: false });
    }
    if cw { ensure_cw(pts) } else { ensure_ccw(pts) }
}

/// Flawless ring (outer CW + inner CCW hole) — zero overlapping ends!
fn ring_contours(cx: f64, cy: f64, rx: f64, ry: f64, sw_x: f64, sw_y: f64, n: f64) -> Vec<Vec<Pt>> {
    let outer = oval_contour(cx, cy, rx, ry, n, true);
    let irx = (rx - sw_x).max(16.0);
    let iry = (ry - sw_y).max(16.0);
    if irx < rx - 6.0 && iry < ry - 6.0 {
        vec![outer, oval_contour(cx, cy, irx, iry, n, false)]
    } else {
        vec![outer]
    }
}

/// Smooth curved arc ribbon from `start_deg` to `end_deg` (outer arc + reversed inner arc, CW).
#[allow(clippy::too_many_arguments)]
fn arc_ribbon(cx: f64, cy: f64, rx: f64, ry: f64, sw_x: f64, sw_y: f64, n: f64, start_deg: f64, end_deg: f64) -> Vec<Pt> {
    let irx = (rx - sw_x).max(10.0);
    let iry = (ry - sw_y).max(10.0);
    let a0 = start_deg.to_radians();
    let a1 = end_deg.to_radians();
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let segs = (((end_deg - start_deg).abs() / 22.5).ceil() as usize).clamp(3, 18);
    let mut pts = Vec::with_capacity(segs * 4 + 4);
    // Outer arc
    let p_start = super_pt(cx, cy, rx, ry, n, a0);
    pts.push(Pt { x: p_start.0, y: p_start.1, on: true });
    for k in 0..segs {
        let t0 = a0 + (a1 - a0) * (k as f64 / segs as f64);
        let t1 = a0 + (a1 - a0) * ((k + 1) as f64 / segs as f64);
        let a = super_pt(cx, cy, rx, ry, n, t0);
        let m = super_pt(cx, cy, rx, ry, n, (t0 + t1) * 0.5);
        let b = super_pt(cx, cy, rx, ry, n, t1);
        pts.push(Pt { x: 2.0 * m.0 - 0.5 * (a.0 + b.0), y: 2.0 * m.1 - 0.5 * (a.1 + b.1), on: false });
        pts.push(Pt { x: b.0, y: b.1, on: true });
    }
    // Inner arc reversed
    let ip_end = super_pt(cx, cy, irx, iry, n, a1);
    pts.push(Pt { x: ip_end.0, y: ip_end.1, on: true });
    for k in (0..segs).rev() {
        let t0 = a0 + (a1 - a0) * ((k + 1) as f64 / segs as f64);
        let t1 = a0 + (a1 - a0) * (k as f64 / segs as f64);
        let a = super_pt(cx, cy, irx, iry, n, t0);
        let m = super_pt(cx, cy, irx, iry, n, (t0 + t1) * 0.5);
        let b = super_pt(cx, cy, irx, iry, n, t1);
        pts.push(Pt { x: 2.0 * m.0 - 0.5 * (a.0 + b.0), y: 2.0 * m.1 - 0.5 * (a.1 + b.1), on: false });
        pts.push(Pt { x: b.0, y: b.1, on: true });
    }
    ensure_cw(pts)
}

/// D-bowl (left straight vertical stem + smooth right half-superellipse, with clean inner counter).
fn d_bowl_contours(x_left: f64, y_bot: f64, y_top: f64, x_right: f64, sw_x: f64, sw_y: f64, n: f64) -> Vec<Vec<Pt>> {
    let cy = (y_bot + y_top) * 0.5;
    let ry = (y_top - y_bot) * 0.5;
    let cx = x_left + (x_right - x_left) * 0.42;
    let rx = (x_right - cx).max(sw_x + 16.0);
    let build_half = |xl: f64, r_x: f64, r_y: f64, cw: bool| -> Vec<Pt> {
        let mut pts = vec![Pt { x: xl, y: cy - r_y, on: true }, Pt { x: xl, y: cy + r_y, on: true }];
        let segs = 8usize;
        for k in 0..segs {
            let t0 = PI * 0.5 - PI * (k as f64 / segs as f64);
            let t1 = PI * 0.5 - PI * ((k + 1) as f64 / segs as f64);
            let a = super_pt(cx, cy, r_x, r_y, n, t0);
            let m = super_pt(cx, cy, r_x, r_y, n, (t0 + t1) * 0.5);
            let b = super_pt(cx, cy, r_x, r_y, n, t1);
            if k == 0 {
                pts.push(Pt { x: a.0, y: a.1, on: true });
            }
            pts.push(Pt { x: 2.0 * m.0 - 0.5 * (a.0 + b.0), y: 2.0 * m.1 - 0.5 * (a.1 + b.1), on: false });
            pts.push(Pt { x: b.0, y: b.1, on: true });
        }
        if cw { ensure_cw(pts) } else { ensure_ccw(pts) }
    };
    let outer = build_half(x_left, rx, ry, true);
    let irx = (rx - sw_x).max(12.0);
    let iry = (ry - sw_y).max(12.0);
    let ixl = x_left + sw_x;
    if ixl < cx + irx - 10.0 && iry > 16.0 {
        vec![outer, build_half(ixl, irx, iry, false)]
    } else {
        vec![outer]
    }
}

/// Complete, crisp, zero-artifact glyph builder for every printable ASCII character (32..=126).
#[allow(clippy::too_many_lines)]
fn build_ascii_glyph(ch: char, p: &FoundryParams) -> GlyphData {
    let cp = ch as u32;
    let cap = f64::from(p.ascender) - 80.0; // ~720
    let xh = cap * 0.72; // ~518
    let desc = f64::from(p.descender) + 10.0; // ~-190
    let ov = 12.0; // optical overshoot for round bowls

    // Vertical stem width vs horizontal bar width (calligraphic contrast)
    let sw = p.weight.clamp(28.0, 165.0);
    let sh = (sw * (1.0 - p.contrast.clamp(0.0, 0.85) * 0.78)).max(16.0);
    // Superellipse exponent driven by base style + roundness
    let n = match p.base_style.as_str() {
        "brutalist" | "pixel" => 6.5,
        "modular" => 3.8,
        "geometric" | "liquid" => 2.05,
        _ => 2.2 + (1.0 - p.roundness) * 1.4,
    };

    // Proportional glyph box width
    let rel_w = match ch {
        ' ' => 0.44,
        'i' | 'l' | '!' | '.' | ',' | ':' | ';' | '\'' | '|' => 0.42,
        'I' | 'j' | 'f' | 't' | 'r' | '(' | ')' | '[' | ']' | '"' | '1' => 0.56,
        'M' | 'W' | 'm' | 'w' | '@' | '%' => 1.24,
        'A' | 'G' | 'H' | 'N' | 'O' | 'Q' | 'U' | 'V' | 'X' | 'Y' | '&' | '#' => 1.02,
        _ => 0.92,
    };
    let adv_f = (620.0 * rel_w * p.width_scale).clamp(200.0, 1600.0);
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let advance = adv_f.round() as u16;
    if ch == ' ' {
        return GlyphData { cp, advance, contours: Vec::new() };
    }

    let sb = (adv_f * 0.095).clamp(32.0, 95.0);
    let x0 = sb;
    let x1 = (adv_f - sb).max(x0 + sw * 1.5);
    let xm = (x0 + x1) * 0.5;
    let w = x1 - x0;
    let mut c: Vec<Vec<Pt>> = Vec::new();
    let sw_safe = sw.min(w * 0.36);
    let sh_safe = sh.min(cap * 0.22);

    match ch {
        // ---- UPPERCASE A-Z ----
        'A' => {
            c.push(diag_hcut(x0 + sw_safe * 0.5, 0.0, xm, cap, sw_safe));
            c.push(diag_hcut(xm, cap, x1 - sw_safe * 0.5, 0.0, sw_safe));
            let by = cap * 0.30;
            c.push(rect_cw(x0 + w * 0.22, by, x1 - w * 0.22, by + sh_safe));
        }
        'B' => {
            let mid = cap * 0.52;
            c.extend(d_bowl_contours(x0, mid - sh_safe * 0.5, cap, x1 - w * 0.05, sw_safe, sh_safe, n));
            c.extend(d_bowl_contours(x0, 0.0, mid + sh_safe * 0.5, x1, sw_safe, sh_safe, n));
        }
        'C' => {
            c.push(arc_ribbon(xm + w * 0.03, cap * 0.5, w * 0.52, cap * 0.5 + ov, sw_safe, sh_safe, n, 40.0, 320.0));
        }
        'D' => {
            c.extend(d_bowl_contours(x0, 0.0, cap, x1, sw_safe, sh_safe, n));
        }
        'E' => {
            c.push(rect_cw(x0, 0.0, x0 + sw_safe, cap));
            c.push(rect_cw(x0, cap - sh_safe, x1, cap));
            c.push(rect_cw(x0, cap * 0.52 - sh_safe * 0.5, x1 - w * 0.12, cap * 0.52 + sh_safe * 0.5));
            c.push(rect_cw(x0, 0.0, x1, sh_safe));
        }
        'F' => {
            c.push(rect_cw(x0, 0.0, x0 + sw_safe, cap));
            c.push(rect_cw(x0, cap - sh_safe, x1, cap));
            c.push(rect_cw(x0, cap * 0.52 - sh_safe * 0.5, x1 - w * 0.14, cap * 0.52 + sh_safe * 0.5));
        }
        'G' => {
            c.push(arc_ribbon(xm, cap * 0.5, w * 0.50, cap * 0.5 + ov, sw_safe, sh_safe, n, 38.0, 355.0));
            c.push(rect_cw(xm, cap * 0.44 - sh_safe * 0.5, x1, cap * 0.44 + sh_safe * 0.5));
            c.push(rect_cw(x1 - sw_safe, 0.0, x1, cap * 0.44 + sh_safe * 0.5));
        }
        'H' => {
            c.push(rect_cw(x0, 0.0, x0 + sw_safe, cap));
            c.push(rect_cw(x1 - sw_safe, 0.0, x1, cap));
            c.push(rect_cw(x0, cap * 0.52 - sh_safe * 0.5, x1, cap * 0.52 + sh_safe * 0.5));
        }
        'I' => {
            c.push(rect_cw(xm - sw_safe * 0.5, 0.0, xm + sw_safe * 0.5, cap));
            if w > sw_safe * 1.8 {
                c.push(rect_cw(x0 + w * 0.14, cap - sh_safe, x1 - w * 0.14, cap));
                c.push(rect_cw(x0 + w * 0.14, 0.0, x1 - w * 0.14, sh_safe));
            }
        }
        'J' => {
            let jr = w * 0.48;
            let jy = jr - ov * 0.4;
            c.push(rect_cw(x1 - sw_safe, jy, x1, cap));
            c.push(arc_ribbon(x1 - jr, jy, jr, jr, sw_safe, sh_safe, n, 185.0, 360.0));
        }
        'K' => {
            c.push(rect_cw(x0, 0.0, x0 + sw_safe, cap));
            c.push(diag_hcut(x0 + sw_safe * 0.7, cap * 0.36, x1 - sw_safe * 0.4, cap, sw_safe));
            c.push(diag_hcut(x0 + sw_safe * 1.15, cap * 0.54, x1 - sw_safe * 0.4, 0.0, sw_safe));
        }
        'L' => {
            c.push(rect_cw(x0, 0.0, x0 + sw_safe, cap));
            c.push(rect_cw(x0, 0.0, x1, sh_safe));
        }
        'M' => {
            c.push(rect_cw(x0, 0.0, x0 + sw_safe, cap));
            c.push(rect_cw(x1 - sw_safe, 0.0, x1, cap));
            c.push(diag_hcut(x0 + sw_safe * 0.55, cap, xm, cap * 0.16, sw_safe * 0.88));
            c.push(diag_hcut(x1 - sw_safe * 0.55, cap, xm, cap * 0.16, sw_safe * 0.88));
        }
        'N' => {
            c.push(rect_cw(x0, 0.0, x0 + sw_safe, cap));
            c.push(rect_cw(x1 - sw_safe, 0.0, x1, cap));
            c.push(diag_hcut(x0 + sw_safe * 0.55, cap, x1 - sw_safe * 0.55, 0.0, sw_safe * 0.92));
        }
        'O' => {
            c.extend(ring_contours(xm, cap * 0.5, w * 0.5, cap * 0.5 + ov, sw_safe, sh_safe, n));
        }
        'P' => {
            let mid = cap * 0.44;
            c.push(rect_cw(x0, 0.0, x0 + sw_safe, cap));
            c.extend(d_bowl_contours(x0, mid, cap, x1, sw_safe, sh_safe, n));
        }
        'Q' => {
            c.extend(ring_contours(xm, cap * 0.5, w * 0.5, cap * 0.5 + ov, sw_safe, sh_safe, n));
            c.push(diag_hcut(xm + w * 0.06, cap * 0.22, x1 + w * 0.04, -cap * 0.08, sw_safe * 0.85));
        }
        'R' => {
            let mid = cap * 0.44;
            c.push(rect_cw(x0, 0.0, x0 + sw_safe, cap));
            c.extend(d_bowl_contours(x0, mid, cap, x1, sw_safe, sh_safe, n));
            c.push(diag_hcut(xm + w * 0.02, mid + sh_safe * 0.4, x1 - sw_safe * 0.45, 0.0, sw_safe));
        }
        'S' => {
            let r_top = cap * 0.265;
            let r_bot = cap * 0.285;
            let cy_top = cap - r_top + ov;
            let cy_bot = r_bot - ov;
            c.push(arc_ribbon(xm, cy_top, w * 0.48, r_top, sw_safe, sh_safe, n, 25.0, 270.0));
            c.push(arc_ribbon(xm, cy_bot, w * 0.50, r_bot, sw_safe, sh_safe, n, -155.0, 90.0));
        }
        'T' => {
            c.push(rect_cw(x0, cap - sh_safe, x1, cap));
            c.push(rect_cw(xm - sw_safe * 0.5, 0.0, xm + sw_safe * 0.5, cap));
        }
        'U' => {
            let ur = w * 0.5;
            c.push(rect_cw(x0, ur, x0 + sw_safe, cap));
            c.push(rect_cw(x1 - sw_safe, ur, x1, cap));
            c.push(arc_ribbon(xm, ur - ov * 0.5, ur, ur, sw_safe, sh_safe, n, 180.0, 360.0));
        }
        'V' => {
            c.push(diag_hcut(x0 + sw_safe * 0.5, cap, xm, 0.0, sw_safe));
            c.push(diag_hcut(x1 - sw_safe * 0.5, cap, xm, 0.0, sw_safe));
        }
        'W' => {
            let q1 = x0 + w * 0.26;
            let q3 = x0 + w * 0.74;
            c.push(diag_hcut(x0 + sw_safe * 0.45, cap, q1, 0.0, sw_safe * 0.88));
            c.push(diag_hcut(q1, 0.0, xm, cap * 0.72, sw_safe * 0.85));
            c.push(diag_hcut(xm, cap * 0.72, q3, 0.0, sw_safe * 0.85));
            c.push(diag_hcut(q3, 0.0, x1 - sw_safe * 0.45, cap, sw_safe * 0.88));
        }
        'X' => {
            c.push(diag_hcut(x0 + sw_safe * 0.5, cap, x1 - sw_safe * 0.5, 0.0, sw_safe));
            c.push(diag_hcut(x1 - sw_safe * 0.5, cap, x0 + sw_safe * 0.5, 0.0, sw_safe));
        }
        'Y' => {
            let my = cap * 0.44;
            c.push(diag_hcut(x0 + sw_safe * 0.5, cap, xm, my, sw_safe));
            c.push(diag_hcut(x1 - sw_safe * 0.5, cap, xm, my, sw_safe));
            c.push(rect_cw(xm - sw_safe * 0.5, 0.0, xm + sw_safe * 0.5, my + sh_safe * 0.5));
        }
        'Z' => {
            c.push(rect_cw(x0, cap - sh_safe, x1, cap));
            c.push(rect_cw(x0, 0.0, x1, sh_safe));
            c.push(diag_hcut(x1 - sw_safe * 0.5, cap - sh_safe * 0.2, x0 + sw_safe * 0.5, sh_safe * 0.2, sw_safe));
        }

        // ---- LOWERCASE a-z ----
        'a' => {
            let ry = xh * 0.5 + ov * 0.8;
            c.extend(ring_contours(xm - sw_safe * 0.15, xh * 0.5, w * 0.46, ry, sw_safe * 0.92, sh_safe * 0.92, n));
            c.push(rect_cw(x1 - sw_safe * 0.94, 0.0, x1, xh));
        }
        'b' => {
            c.push(rect_cw(x0, 0.0, x0 + sw_safe * 0.94, cap));
            c.extend(ring_contours(xm + sw_safe * 0.14, xh * 0.5, w * 0.46, xh * 0.5 + ov * 0.8, sw_safe * 0.92, sh_safe * 0.92, n));
        }
        'c' => {
            c.push(arc_ribbon(xm + w * 0.03, xh * 0.5, w * 0.5, xh * 0.5 + ov * 0.8, sw_safe * 0.92, sh_safe * 0.92, n, 40.0, 320.0));
        }
        'd' => {
            c.push(rect_cw(x1 - sw_safe * 0.94, 0.0, x1, cap));
            c.extend(ring_contours(xm - sw_safe * 0.14, xh * 0.5, w * 0.46, xh * 0.5 + ov * 0.8, sw_safe * 0.92, sh_safe * 0.92, n));
        }
        'e' => {
            c.push(arc_ribbon(xm, xh * 0.5, w * 0.5, xh * 0.5 + ov * 0.8, sw_safe * 0.92, sh_safe * 0.92, n, 0.0, 328.0));
            c.push(rect_cw(x0 + sw_safe * 0.3, xh * 0.48, x1, xh * 0.48 + sh_safe * 0.88));
        }
        'f' => {
            let fx = x0 + w * 0.28;
            c.push(rect_cw(fx, 0.0, fx + sw_safe * 0.92, cap * 0.80));
            c.push(arc_ribbon(fx + w * 0.34, cap * 0.78, w * 0.34, cap * 0.22, sw_safe * 0.9, sh_safe * 0.9, n, 50.0, 180.0));
            c.push(rect_cw(x0, xh - sh_safe * 0.9, x1 - w * 0.06, xh));
        }
        'g' => {
            let gr = w * 0.48;
            let gy = desc + gr * 0.78;
            c.extend(ring_contours(xm - sw_safe * 0.12, xh * 0.52, w * 0.46, xh * 0.48 + ov * 0.6, sw_safe * 0.9, sh_safe * 0.9, n));
            c.push(rect_cw(x1 - sw_safe * 0.92, gy, x1, xh));
            c.push(arc_ribbon(x1 - gr, gy, gr, gr * 0.78, sw_safe * 0.92, sh_safe * 0.9, n, 200.0, 360.0));
        }
        'h' => {
            let hr = w * 0.48;
            c.push(rect_cw(x0, 0.0, x0 + sw_safe * 0.94, cap));
            c.push(rect_cw(x1 - sw_safe * 0.94, 0.0, x1, xh - hr * 0.55));
            c.push(arc_ribbon(xm, xh - hr * 0.55, hr, hr * 0.58 + ov * 0.5, sw_safe * 0.92, sh_safe * 0.92, n, 0.0, 180.0));
        }
        'i' => {
            c.push(rect_cw(xm - sw_safe * 0.46, 0.0, xm + sw_safe * 0.46, xh));
            c.push(oval_contour(xm, cap * 0.89, sw_safe * 0.54, sw_safe * 0.54, n, true));
        }
        'j' => {
            let jx = xm + w * 0.10;
            c.push(rect_cw(jx - sw_safe * 0.46, desc + w * 0.36, jx + sw_safe * 0.46, xh));
            c.push(arc_ribbon(jx - w * 0.36, desc + w * 0.36, w * 0.36 + sw_safe * 0.46, w * 0.36, sw_safe * 0.9, sh_safe * 0.9, n, 210.0, 360.0));
            c.push(oval_contour(jx, cap * 0.89, sw_safe * 0.54, sw_safe * 0.54, n, true));
        }
        'k' => {
            c.push(rect_cw(x0, 0.0, x0 + sw_safe * 0.94, cap));
            c.push(diag_hcut(x0 + sw_safe * 0.7, xh * 0.42, x1 - sw_safe * 0.4, xh, sw_safe * 0.88));
            c.push(diag_hcut(x0 + sw_safe * 1.0, xh * 0.58, x1 - sw_safe * 0.4, 0.0, sw_safe * 0.92));
        }
        'l' => {
            c.push(rect_cw(xm - sw_safe * 0.46, 0.0, xm + sw_safe * 0.46, cap));
        }
        'm' => {
            let swm = sw_safe * 0.88;
            let mid_x = xm;
            c.push(rect_cw(x0, 0.0, x0 + swm, xh));
            c.push(rect_cw(mid_x - swm * 0.5, 0.0, mid_x + swm * 0.5, xh * 0.76));
            c.push(rect_cw(x1 - swm, 0.0, x1, xh * 0.76));
            let r1 = (mid_x - x0) * 0.5 + swm * 0.25;
            c.push(arc_ribbon((x0 + mid_x) * 0.5 + swm * 0.22, xh * 0.72, r1, xh * 0.28 + ov * 0.4, swm, sh_safe * 0.88, n, 0.0, 180.0));
            c.push(arc_ribbon((mid_x + x1) * 0.5 - swm * 0.22, xh * 0.72, r1, xh * 0.28 + ov * 0.4, swm, sh_safe * 0.88, n, 0.0, 180.0));
        }
        'n' => {
            let nr = w * 0.48;
            c.push(rect_cw(x0, 0.0, x0 + sw_safe * 0.94, xh));
            c.push(rect_cw(x1 - sw_safe * 0.94, 0.0, x1, xh - nr * 0.55));
            c.push(arc_ribbon(xm, xh - nr * 0.55, nr, nr * 0.58 + ov * 0.5, sw_safe * 0.92, sh_safe * 0.92, n, 0.0, 180.0));
        }
        'o' => {
            c.extend(ring_contours(xm, xh * 0.5, w * 0.5, xh * 0.5 + ov * 0.8, sw_safe * 0.92, sh_safe * 0.92, n));
        }
        'p' => {
            c.push(rect_cw(x0, desc, x0 + sw_safe * 0.94, xh));
            c.extend(ring_contours(xm + sw_safe * 0.14, xh * 0.5, w * 0.46, xh * 0.5 + ov * 0.8, sw_safe * 0.92, sh_safe * 0.92, n));
        }
        'q' => {
            c.push(rect_cw(x1 - sw_safe * 0.94, desc, x1, xh));
            c.extend(ring_contours(xm - sw_safe * 0.14, xh * 0.5, w * 0.46, xh * 0.5 + ov * 0.8, sw_safe * 0.92, sh_safe * 0.92, n));
        }
        'r' => {
            c.push(rect_cw(x0, 0.0, x0 + sw_safe * 0.94, xh));
            c.push(arc_ribbon(x0 + w * 0.56, xh * 0.68, w * 0.56, xh * 0.34, sw_safe * 0.9, sh_safe * 0.9, n, 60.0, 180.0));
        }
        's' => {
            let r_top = xh * 0.27;
            let r_bot = xh * 0.29;
            c.push(arc_ribbon(xm, xh - r_top + ov * 0.6, w * 0.48, r_top, sw_safe * 0.9, sh_safe * 0.9, n, 25.0, 270.0));
            c.push(arc_ribbon(xm, r_bot - ov * 0.6, w * 0.50, r_bot, sw_safe * 0.9, sh_safe * 0.9, n, -155.0, 90.0));
        }
        't' => {
            let tx = xm - sw_safe * 0.22;
            let tr = w * 0.36;
            let ty = xh * 0.24;
            c.push(rect_cw(tx - sw_safe * 0.45, ty, tx + sw_safe * 0.45, cap * 0.92));
            c.push(arc_ribbon(tx - sw_safe * 0.45 + tr, ty, tr, ty + ov * 0.4, sw_safe * 0.9, sh_safe * 0.9, n, 180.0, 290.0));
            c.push(rect_cw(x0, xh - sh_safe * 0.9, x1 - w * 0.05, xh));
        }
        'u' => {
            let ur = w * 0.48;
            c.push(rect_cw(x0, ur * 0.55, x0 + sw_safe * 0.94, xh));
            c.push(rect_cw(x1 - sw_safe * 0.94, 0.0, x1, xh));
            c.push(arc_ribbon(xm, ur * 0.55, ur, ur * 0.58 + ov * 0.5, sw_safe * 0.92, sh_safe * 0.92, n, 180.0, 360.0));
        }
        'v' => {
            c.push(diag_hcut(x0 + sw_safe * 0.46, xh, xm, 0.0, sw_safe * 0.92));
            c.push(diag_hcut(x1 - sw_safe * 0.46, xh, xm, 0.0, sw_safe * 0.92));
        }
        'w' => {
            let q1 = x0 + w * 0.26;
            let q3 = x0 + w * 0.74;
            c.push(diag_hcut(x0 + sw_safe * 0.42, xh, q1, 0.0, sw_safe * 0.84));
            c.push(diag_hcut(q1, 0.0, xm, xh * 0.72, sw_safe * 0.80));
            c.push(diag_hcut(xm, xh * 0.72, q3, 0.0, sw_safe * 0.80));
            c.push(diag_hcut(q3, 0.0, x1 - sw_safe * 0.42, xh, sw_safe * 0.84));
        }
        'x' => {
            c.push(diag_hcut(x0 + sw_safe * 0.46, xh, x1 - sw_safe * 0.46, 0.0, sw_safe * 0.92));
            c.push(diag_hcut(x1 - sw_safe * 0.46, xh, x0 + sw_safe * 0.46, 0.0, sw_safe * 0.92));
        }
        'y' => {
            c.push(diag_hcut(x0 + sw_safe * 0.46, xh, xm, 0.0, sw_safe * 0.92));
            c.push(diag_hcut(x1 - sw_safe * 0.46, xh, x0 + w * 0.22, desc, sw_safe * 0.92));
        }
        'z' => {
            c.push(rect_cw(x0, xh - sh_safe * 0.92, x1, xh));
            c.push(rect_cw(x0, 0.0, x1, sh_safe * 0.92));
            c.push(diag_hcut(x1 - sw_safe * 0.46, xh - sh_safe * 0.15, x0 + sw_safe * 0.46, sh_safe * 0.15, sw_safe * 0.92));
        }

        // ---- DIGITS 0-9 ----
        '0' => {
            c.extend(ring_contours(xm, cap * 0.5, w * 0.48, cap * 0.5 + ov, sw_safe, sh_safe, n));
            c.push(bar_cw(xm - w * 0.18, cap * 0.28, xm + w * 0.18, cap * 0.72, sw_safe * 0.58));
        }
        '1' => {
            let sx = xm + w * 0.06;
            c.push(rect_cw(sx - sw_safe * 0.5, 0.0, sx + sw_safe * 0.5, cap));
            c.push(diag_hcut(x0 + w * 0.12, cap * 0.74, sx, cap, sw_safe * 0.82));
            c.push(rect_cw(x0 + w * 0.08, 0.0, x1 - w * 0.04, sh_safe));
        }
        '2' => {
            let ry = cap * 0.27;
            c.push(arc_ribbon(xm, cap - ry + ov, w * 0.48, ry, sw_safe, sh_safe, n, -15.0, 175.0));
            c.push(diag_hcut(x1 - sw_safe * 0.52, cap - ry * 1.12, x0 + sw_safe * 0.52, sh_safe * 0.5, sw_safe));
            c.push(rect_cw(x0, 0.0, x1, sh_safe));
        }
        '3' => {
            let r_top = cap * 0.265;
            let r_bot = cap * 0.285;
            c.push(arc_ribbon(xm, cap - r_top + ov, w * 0.48, r_top, sw_safe, sh_safe, n, -90.0, 165.0));
            c.push(arc_ribbon(xm, r_bot - ov, w * 0.50, r_bot, sw_safe, sh_safe, n, -165.0, 90.0));
        }
        '4' => {
            let sx = x1 - w * 0.24;
            let by = cap * 0.28;
            c.push(rect_cw(sx - sw_safe * 0.5, 0.0, sx + sw_safe * 0.5, cap));
            c.push(rect_cw(x0, by, x1, by + sh_safe));
            c.push(diag_hcut(sx - sw_safe * 0.2, cap, x0 + sw_safe * 0.5, by + sh_safe * 0.4, sw_safe * 0.92));
        }
        '5' => {
            let r_bot = cap * 0.30;
            c.push(rect_cw(x0 + w * 0.06, cap - sh_safe, x1 - w * 0.04, cap));
            c.push(rect_cw(x0 + w * 0.06, r_bot * 1.52, x0 + w * 0.06 + sw_safe, cap));
            c.push(arc_ribbon(xm, r_bot - ov, w * 0.50, r_bot, sw_safe, sh_safe, n, -165.0, 130.0));
        }
        '6' => {
            let r_bot = cap * 0.29;
            c.extend(ring_contours(xm, r_bot - ov * 0.5, w * 0.49, r_bot, sw_safe, sh_safe, n));
            c.push(arc_ribbon(xm + w * 0.02, cap * 0.5, w * 0.50, cap * 0.5 + ov, sw_safe, sh_safe, n, 48.0, 200.0));
        }
        '7' => {
            c.push(rect_cw(x0, cap - sh_safe, x1, cap));
            c.push(diag_hcut(x1 - sw_safe * 0.5, cap - sh_safe * 0.2, xm - w * 0.14, 0.0, sw_safe));
        }
        '8' => {
            let r_top = cap * 0.255;
            let r_bot = cap * 0.285;
            c.extend(ring_contours(xm, cap - r_top + ov * 0.7, w * 0.44, r_top, sw_safe * 0.94, sh_safe * 0.94, n));
            c.extend(ring_contours(xm, r_bot - ov * 0.7, w * 0.49, r_bot, sw_safe * 0.94, sh_safe * 0.94, n));
        }
        '9' => {
            let r_top = cap * 0.29;
            c.extend(ring_contours(xm, cap - r_top + ov * 0.5, w * 0.49, r_top, sw_safe, sh_safe, n));
            c.push(arc_ribbon(xm - w * 0.02, cap * 0.5, w * 0.50, cap * 0.5 + ov, sw_safe, sh_safe, n, -132.0, 20.0));
        }

        // ---- PUNCTUATION & SYMBOLS ----
        '.' => c.push(oval_contour(xm, sw_safe * 0.55, sw_safe * 0.58, sw_safe * 0.58, n, true)),
        ',' => {
            c.push(oval_contour(xm, sw_safe * 0.55, sw_safe * 0.55, sw_safe * 0.55, n, true));
            c.push(diag_hcut(xm + sw_safe * 0.1, sw_safe * 0.4, xm - sw_safe * 0.4, -sw_safe * 1.1, sw_safe * 0.6));
        }
        '!' => {
            c.push(rect_cw(xm - sw_safe * 0.48, cap * 0.24, xm + sw_safe * 0.48, cap));
            c.push(oval_contour(xm, sw_safe * 0.55, sw_safe * 0.56, sw_safe * 0.56, n, true));
        }
        '?' => {
            let ry = cap * 0.23;
            c.push(arc_ribbon(xm, cap - ry + ov, w * 0.46, ry, sw_safe * 0.92, sh_safe * 0.92, n, -80.0, 175.0));
            c.push(rect_cw(xm - sw_safe * 0.45, cap * 0.24, xm + sw_safe * 0.45, cap - ry * 1.75));
            c.push(oval_contour(xm, sw_safe * 0.55, sw_safe * 0.56, sw_safe * 0.56, n, true));
        }
        ':' => {
            c.push(oval_contour(xm, xh * 0.78, sw_safe * 0.54, sw_safe * 0.54, n, true));
            c.push(oval_contour(xm, sw_safe * 0.55, sw_safe * 0.54, sw_safe * 0.54, n, true));
        }
        ';' => {
            c.push(oval_contour(xm, xh * 0.78, sw_safe * 0.54, sw_safe * 0.54, n, true));
            c.push(oval_contour(xm, sw_safe * 0.55, sw_safe * 0.54, sw_safe * 0.54, n, true));
            c.push(diag_hcut(xm + sw_safe * 0.1, sw_safe * 0.4, xm - sw_safe * 0.4, -sw_safe * 1.1, sw_safe * 0.6));
        }
        '-' => c.push(rect_cw(x0 + w * 0.12, cap * 0.42 - sh_safe * 0.5, x1 - w * 0.12, cap * 0.42 + sh_safe * 0.5)),
        '_' => c.push(rect_cw(x0, -sh_safe * 1.1, x1, -sh_safe * 0.1)),
        '+' => {
            c.push(rect_cw(x0 + w * 0.08, cap * 0.44 - sh_safe * 0.5, x1 - w * 0.08, cap * 0.44 + sh_safe * 0.5));
            c.push(rect_cw(xm - sw_safe * 0.5, cap * 0.14, xm + sw_safe * 0.5, cap * 0.74));
        }
        '=' => {
            c.push(rect_cw(x0 + w * 0.08, cap * 0.56 - sh_safe * 0.5, x1 - w * 0.08, cap * 0.56 + sh_safe * 0.5));
            c.push(rect_cw(x0 + w * 0.08, cap * 0.30 - sh_safe * 0.5, x1 - w * 0.08, cap * 0.30 + sh_safe * 0.5));
        }
        '/' => c.push(diag_hcut(x0 + sw_safe * 0.5, -cap * 0.08, x1 - sw_safe * 0.5, cap * 1.04, sw_safe * 0.85)),
        '\\' => c.push(diag_hcut(x0 + sw_safe * 0.5, cap * 1.04, x1 - sw_safe * 0.5, -cap * 0.08, sw_safe * 0.85)),
        '|' => c.push(rect_cw(xm - sw_safe * 0.44, desc * 0.6, xm + sw_safe * 0.44, cap * 1.04)),
        '(' => c.push(arc_ribbon(x1 + w * 0.2, cap * 0.46, w * 0.95, cap * 0.58, sw_safe * 0.88, sh_safe * 0.88, n, 125.0, 235.0)),
        ')' => c.push(arc_ribbon(x0 - w * 0.2, cap * 0.46, w * 0.95, cap * 0.58, sw_safe * 0.88, sh_safe * 0.88, n, -55.0, 55.0)),
        '[' => {
            c.push(rect_cw(x0 + w * 0.18, -cap * 0.08, x0 + w * 0.18 + sw_safe * 0.85, cap * 1.04));
            c.push(rect_cw(x0 + w * 0.18, cap * 1.04 - sh_safe * 0.85, x1 - w * 0.1, cap * 1.04));
            c.push(rect_cw(x0 + w * 0.18, -cap * 0.08, x1 - w * 0.1, -cap * 0.08 + sh_safe * 0.85));
        }
        ']' => {
            c.push(rect_cw(x1 - w * 0.18 - sw_safe * 0.85, -cap * 0.08, x1 - w * 0.18, cap * 1.04));
            c.push(rect_cw(x0 + w * 0.1, cap * 1.04 - sh_safe * 0.85, x1 - w * 0.18, cap * 1.04));
            c.push(rect_cw(x0 + w * 0.1, -cap * 0.08, x1 - w * 0.18, -cap * 0.08 + sh_safe * 0.85));
        }
        '<' => {
            c.push(bar_cw(x1 - w * 0.08, cap * 0.72, x0 + w * 0.12, cap * 0.44, sw_safe * 0.84));
            c.push(bar_cw(x0 + w * 0.12, cap * 0.44, x1 - w * 0.08, cap * 0.16, sw_safe * 0.84));
        }
        '>' => {
            c.push(bar_cw(x0 + w * 0.08, cap * 0.72, x1 - w * 0.12, cap * 0.44, sw_safe * 0.84));
            c.push(bar_cw(x1 - w * 0.12, cap * 0.44, x0 + w * 0.08, cap * 0.16, sw_safe * 0.84));
        }
        '*' => {
            let cy = cap * 0.72;
            let r = w * 0.36;
            for deg in [0.0_f64, 60.0, 120.0] {
                let (s, cs) = deg.to_radians().sin_cos();
                c.push(bar_cw(xm - r * cs, cy - r * s, xm + r * cs, cy + r * s, sw_safe * 0.65));
            }
        }
        '#' => {
            c.push(diag_hcut(x0 + w * 0.24, 0.0, x0 + w * 0.34, cap, sw_safe * 0.76));
            c.push(diag_hcut(x0 + w * 0.66, 0.0, x0 + w * 0.76, cap, sw_safe * 0.76));
            c.push(rect_cw(x0, cap * 0.64 - sh_safe * 0.45, x1, cap * 0.64 + sh_safe * 0.45));
            c.push(rect_cw(x0, cap * 0.32 - sh_safe * 0.45, x1, cap * 0.32 + sh_safe * 0.45));
        }
        '@' => {
            c.push(arc_ribbon(xm, cap * 0.5, w * 0.50, cap * 0.5, sw_safe * 0.78, sh_safe * 0.78, n, -35.0, 345.0));
            c.extend(ring_contours(xm - w * 0.02, cap * 0.5, w * 0.24, cap * 0.24, sw_safe * 0.72, sh_safe * 0.72, n));
        }
        '&' => {
            c.extend(ring_contours(xm - w * 0.04, cap * 0.73, w * 0.28, cap * 0.22, sw_safe * 0.86, sh_safe * 0.86, n));
            c.extend(ring_contours(xm - w * 0.08, cap * 0.27, w * 0.38, cap * 0.28, sw_safe * 0.9, sh_safe * 0.9, n));
            c.push(diag_hcut(xm - w * 0.12, cap * 0.55, x1 - sw_safe * 0.4, 0.0, sw_safe * 0.86));
        }
        '$' => {
            let r_top = cap * 0.24;
            let r_bot = cap * 0.26;
            c.push(arc_ribbon(xm, cap * 0.94 - r_top, w * 0.46, r_top, sw_safe * 0.88, sh_safe * 0.88, n, 25.0, 270.0));
            c.push(arc_ribbon(xm, cap * 0.06 + r_bot, w * 0.48, r_bot, sw_safe * 0.88, sh_safe * 0.88, n, -155.0, 90.0));
            c.push(rect_cw(xm - sw_safe * 0.36, -cap * 0.06, xm + sw_safe * 0.36, cap * 1.06));
        }
        '%' => {
            c.push(diag_hcut(x0 + w * 0.16, 0.0, x1 - w * 0.16, cap, sw_safe * 0.76));
            c.extend(ring_contours(x0 + w * 0.22, cap * 0.78, w * 0.18, cap * 0.18, sw_safe * 0.65, sh_safe * 0.65, n));
            c.extend(ring_contours(x1 - w * 0.22, cap * 0.22, w * 0.18, cap * 0.18, sw_safe * 0.65, sh_safe * 0.65, n));
        }
        '\'' => c.push(rect_cw(xm - sw_safe * 0.42, cap * 0.68, xm + sw_safe * 0.42, cap)),
        '"' => {
            c.push(rect_cw(xm - sw_safe * 1.1, cap * 0.68, xm - sw_safe * 0.3, cap));
            c.push(rect_cw(xm + sw_safe * 0.3, cap * 0.68, xm + sw_safe * 1.1, cap));
        }
        '~' => {
            c.push(arc_ribbon(xm - w * 0.2, cap * 0.46, w * 0.26, cap * 0.12, sw_safe * 0.75, sh_safe * 0.75, n, 10.0, 170.0));
            c.push(arc_ribbon(xm + w * 0.2, cap * 0.50, w * 0.26, cap * 0.12, sw_safe * 0.75, sh_safe * 0.75, n, 190.0, 350.0));
        }
        '^' => {
            c.push(diag_hcut(x0 + w * 0.14, cap * 0.64, xm, cap, sw_safe * 0.8));
            c.push(diag_hcut(xm, cap, x1 - w * 0.14, cap * 0.64, sw_safe * 0.8));
        }
        '{' => {
            c.push(rect_cw(xm - sw_safe * 0.38, -cap * 0.04, xm + sw_safe * 0.38, cap * 1.04));
            c.push(rect_cw(xm, cap * 1.04 - sh_safe * 0.8, x1 - w * 0.08, cap * 1.04));
            c.push(rect_cw(xm, -cap * 0.04, x1 - w * 0.08, -cap * 0.04 + sh_safe * 0.8));
            c.push(rect_cw(x0 + w * 0.08, cap * 0.48 - sh_safe * 0.4, xm, cap * 0.48 + sh_safe * 0.4));
        }
        '}' => {
            c.push(rect_cw(xm - sw_safe * 0.38, -cap * 0.04, xm + sw_safe * 0.38, cap * 1.04));
            c.push(rect_cw(x0 + w * 0.08, cap * 1.04 - sh_safe * 0.8, xm, cap * 1.04));
            c.push(rect_cw(x0 + w * 0.08, -cap * 0.04, xm, -cap * 0.04 + sh_safe * 0.8));
            c.push(rect_cw(xm, cap * 0.48 - sh_safe * 0.4, x1 - w * 0.08, cap * 0.48 + sh_safe * 0.4));
        }
        '`' => c.push(diag_hcut(xm - sw_safe * 0.4, cap, xm + sw_safe * 0.3, cap * 0.76, sw_safe * 0.68)),
        _ => {
            c.extend(ring_contours(xm, cap * 0.5, w * 0.44, cap * 0.44, sw_safe * 0.8, sh_safe * 0.8, n));
        }
    }

    // Stencil style: add clean horizontal stencil cut gap across mid-height? Keep crisp!
    if p.base_style == "wireframe" || p.outline {
        // Convert each solid contour into a clean thin hairline frame (skip already-CCW holes)
        let mut wire = Vec::new();
        for cont in &c {
            if signed_area(cont) >= 0.0 {
                continue;
            }
            wire.push(cont.clone());
            // Inset along vertex normals cleanly
            let inset = (sw_safe * 0.24).clamp(10.0, 26.0);
            let m = cont.len();
            if m >= 3 {
                let mut inner = Vec::with_capacity(m);
                for i in 0..m {
                    let prev = cont[(i + m - 1) % m];
                    let curr = cont[i];
                    let next = cont[(i + 1) % m];
                    let (dx1, dy1) = (curr.x - prev.x, curr.y - prev.y);
                    let (dx2, dy2) = (next.x - curr.x, next.y - curr.y);
                    let l1 = (dx1 * dx1 + dy1 * dy1).sqrt().max(1e-4);
                    let l2 = (dx2 * dx2 + dy2 * dy2).sqrt().max(1e-4);
                    // For CW contour in y-up space, inward normal is (dy, -dx)
                    let nx = (dy1 / l1 + dy2 / l2) * 0.5;
                    let ny = (-dx1 / l1 - dx2 / l2) * 0.5;
                    let nl = (nx * nx + ny * ny).sqrt().max(0.25);
                    inner.push(Pt { x: curr.x + nx / nl * inset, y: curr.y + ny / nl * inset, on: curr.on });
                }
                if signed_area(&inner).abs() > 400.0 {
                    wire.push(ensure_ccw(inner));
                }
            }
        }
        c = wire;
    }

    mutate_contours(&mut c, p, cp);
    GlyphData { cp, advance, contours: c }
}

/// Apply clean, controlled extreme/absurd mutations without creating self-intersecting inversions.
fn mutate_contours(contours: &mut Vec<Vec<Pt>>, p: &FoundryParams, cp: u32) {
    let mut rng = Rng::new(p.seed ^ (u64::from(cp).wrapping_mul(0x9E37_79B9_7F4A_7C15)));
    let slant_tan = p.slant_deg.clamp(-40.0, 40.0).to_radians().tan();

    // 1. Slant + jitter + glitch + pixelate
    for c in contours.iter_mut() {
        for pt in c.iter_mut() {
            pt.x += pt.y * slant_tan;
            if p.jitter > 0.001 {
                let amp = p.jitter.clamp(0.0, 1.5) * 24.0;
                pt.x += rng.signed() * amp;
                pt.y += rng.signed() * amp;
            }
            if p.glitch > 0.001 {
                let band = (pt.y / 145.0).floor();
                let mut brng = Rng::new(p.seed ^ (band.to_bits().wrapping_mul(31)) ^ u64::from(cp));
                if brng.next_f64() < 0.42 {
                    pt.x += brng.signed() * p.glitch.clamp(0.0, 1.5) * 85.0;
                }
            }
            if p.pixelate >= 6.0 {
                let g = p.pixelate.clamp(6.0, 140.0);
                pt.x = (pt.x / g).round() * g;
                pt.y = (pt.y / g).round() * g;
                pt.on = true;
            }
        }
    }

    // 2. Spikes: extrude outward ONLY on outer CW contours (never inward across stems or holes!)
    if p.spikes > 0.05 {
        let amp = p.spikes.clamp(0.0, 1.5) * 95.0;
        for c in contours.iter_mut() {
            if c.len() < 3 || signed_area(c) >= 0.0 {
                continue;
            }
            let mut next = Vec::with_capacity(c.len() * 2);
            for i in 0..c.len() {
                let a = c[i];
                let b = c[(i + 1) % c.len()];
                next.push(a);
                let dx = b.x - a.x;
                let dy = b.y - a.y;
                let len = (dx * dx + dy * dy).sqrt();
                if a.on && b.on && len > 85.0 && rng.next_f64() < (0.32 + p.spikes * 0.38) {
                    // For CW contour in y-up space, outward normal is (-dy, dx)
                    let nx = -dy / len;
                    let ny = dx / len;
                    let spike_len = amp * (0.55 + rng.next_f64() * 0.65);
                    next.push(Pt { x: a.x + dx * 0.36, y: a.y + dy * 0.36, on: true });
                    next.push(Pt { x: (a.x + b.x) * 0.5 + nx * spike_len, y: (a.y + b.y) * 0.5 + ny * spike_len, on: true });
                    next.push(Pt { x: a.x + dx * 0.64, y: a.y + dy * 0.64, on: true });
                }
            }
            *c = next;
        }
    }

    // 3. Drip: smooth melting teardrops hanging below baseline
    if p.drip > 0.05 {
        let mut drips = Vec::new();
        let max_drop = p.drip.clamp(0.0, 1.5) * 185.0;
        for c in contours.iter() {
            if signed_area(c) >= 0.0 {
                continue;
            }
            for pt in c {
                if pt.on && pt.y <= 35.0 && pt.y >= -30.0 && rng.next_f64() < (0.28 * p.drip) && drips.len() < 2 {
                    let drop = max_drop * (0.45 + rng.next_f64() * 0.55);
                    let r = 18.0 + rng.next_f64() * 18.0;
                    let top_y = pt.y + 18.0;
                    let bot_y = (pt.y - drop).max(f64::from(p.descender) - 40.0);
                    drips.push(ensure_cw(vec![
                        Pt { x: pt.x - r * 0.55, y: top_y, on: true },
                        Pt { x: pt.x + r * 0.55, y: top_y, on: true },
                        Pt { x: pt.x + r * 0.85, y: bot_y + r, on: true },
                        Pt { x: pt.x + r, y: bot_y, on: false },
                        Pt { x: pt.x, y: bot_y - r * 0.55, on: true },
                        Pt { x: pt.x - r, y: bot_y, on: false },
                        Pt { x: pt.x - r * 0.85, y: bot_y + r, on: true },
                    ]));
                }
            }
        }
        contours.extend(drips);
    }
}

/* ---------- Spec-Compliant TrueType (.ttf) Binary Compiler ---------- */

fn push_u16(b: &mut Vec<u8>, v: u16) {
    b.extend_from_slice(&v.to_be_bytes());
}
fn push_i16(b: &mut Vec<u8>, v: i16) {
    b.extend_from_slice(&v.to_be_bytes());
}
fn push_u32(b: &mut Vec<u8>, v: u32) {
    b.extend_from_slice(&v.to_be_bytes());
}

fn table_checksum(data: &[u8]) -> u32 {
    let mut sum: u32 = 0;
    let mut i = 0;
    while i < data.len() {
        let b0 = u32::from(data[i]);
        let b1 = u32::from(*data.get(i + 1).unwrap_or(&0));
        let b2 = u32::from(*data.get(i + 2).unwrap_or(&0));
        let b3 = u32::from(*data.get(i + 3).unwrap_or(&0));
        sum = sum.wrapping_add((b0 << 24) | (b1 << 16) | (b2 << 8) | b3);
        i += 4;
    }
    sum
}

#[allow(clippy::cast_possible_truncation)]
fn clamp_i16(v: f64) -> i16 {
    v.round().clamp(-30000.0, 30000.0) as i16
}

fn encode_glyf_entry(contours: &[Vec<Pt>]) -> (Vec<u8>, (i16, i16, i16, i16), u16, u16) {
    let valid: Vec<&Vec<Pt>> = contours.iter().filter(|c| c.len() >= 2).collect();
    if valid.is_empty() {
        return (Vec::new(), (0, 0, 0, 0), 0, 0);
    }
    let mut all_pts: Vec<(i16, i16, bool)> = Vec::new();
    let mut end_pts: Vec<u16> = Vec::new();
    let (mut xmin, mut ymin, mut xmax, mut ymax) = (i16::MAX, i16::MAX, i16::MIN, i16::MIN);
    for c in &valid {
        for pt in *c {
            let x = clamp_i16(pt.x);
            let y = clamp_i16(pt.y);
            xmin = xmin.min(x);
            ymin = ymin.min(y);
            xmax = xmax.max(x);
            ymax = ymax.max(y);
            all_pts.push((x, y, pt.on));
        }
        #[allow(clippy::cast_possible_truncation)]
        end_pts.push((all_pts.len() - 1) as u16);
    }
    let mut out = Vec::new();
    #[allow(clippy::cast_possible_truncation, clippy::cast_possible_wrap)]
    push_i16(&mut out, valid.len() as i16);
    push_i16(&mut out, xmin);
    push_i16(&mut out, ymin);
    push_i16(&mut out, xmax);
    push_i16(&mut out, ymax);
    for ep in &end_pts {
        push_u16(&mut out, *ep);
    }
    push_u16(&mut out, 0);
    for &(_, _, on) in &all_pts {
        out.push(u8::from(on));
    }
    let mut prev_x: i16 = 0;
    for &(x, _, _) in &all_pts {
        push_i16(&mut out, x.wrapping_sub(prev_x));
        prev_x = x;
    }
    let mut prev_y: i16 = 0;
    for &(_, y, _) in &all_pts {
        push_i16(&mut out, y.wrapping_sub(prev_y));
        prev_y = y;
    }
    while out.len() % 4 != 0 {
        out.push(0);
    }
    #[allow(clippy::cast_possible_truncation)]
    (out, (xmin, ymin, xmax, ymax), all_pts.len() as u16, valid.len() as u16)
}

fn build_cmap_table(cp_to_gid: &BTreeMap<u32, u16>) -> Vec<u8> {
    let mut bmp: Vec<(u16, u16)> = cp_to_gid
        .iter()
        .filter(|&(&cp, _)| cp <= 0xFFFF)
        .map(|(&cp, &gid)| {
            #[allow(clippy::cast_possible_truncation)]
            (cp as u16, gid)
        })
        .collect();
    bmp.sort_by_key(|&(c, _)| c);

    let mut segs: Vec<(u16, u16, i16)> = Vec::new();
    for (cp, gid) in bmp {
        #[allow(clippy::cast_possible_wrap)]
        let delta = gid.wrapping_sub(cp) as i16;
        if let Some(last) = segs.last_mut()
            && last.1.checked_add(1) == Some(cp)
            && last.2 == delta
        {
            last.1 = cp;
        } else {
            segs.push((cp, cp, delta));
        }
    }
    segs.push((0xFFFF, 0xFFFF, 1));
    #[allow(clippy::cast_possible_truncation)]
    let seg_count = segs.len() as u16;
    let seg_count_x2 = seg_count * 2;
    let mut entry_selector: u16 = 0;
    let mut pow2: u16 = 1;
    while pow2 * 2 <= seg_count {
        pow2 *= 2;
        entry_selector += 1;
    }
    let search_range = pow2 * 2;
    let range_shift = seg_count_x2 - search_range;

    let mut f4 = Vec::new();
    push_u16(&mut f4, 4);
    push_u16(&mut f4, 0);
    push_u16(&mut f4, 0);
    push_u16(&mut f4, seg_count_x2);
    push_u16(&mut f4, search_range);
    push_u16(&mut f4, entry_selector);
    push_u16(&mut f4, range_shift);
    for &(_, end, _) in &segs {
        push_u16(&mut f4, end);
    }
    push_u16(&mut f4, 0);
    for &(start, _, _) in &segs {
        push_u16(&mut f4, start);
    }
    for &(_, _, delta) in &segs {
        push_i16(&mut f4, delta);
    }
    for _ in &segs {
        push_u16(&mut f4, 0);
    }
    #[allow(clippy::cast_possible_truncation)]
    let f4_len = (f4.len() as u16).to_be_bytes();
    f4[2] = f4_len[0];
    f4[3] = f4_len[1];

    let mut groups: Vec<(u32, u32, u32)> = Vec::new();
    for (&cp, &gid) in cp_to_gid {
        if let Some(last) = groups.last_mut()
            && last.1 + 1 == cp
            && last.2 + (last.1 - last.0) + 1 == u32::from(gid)
        {
            last.1 = cp;
        } else {
            groups.push((cp, cp, u32::from(gid)));
        }
    }
    let mut f12 = Vec::new();
    push_u16(&mut f12, 12);
    push_u16(&mut f12, 0);
    #[allow(clippy::cast_possible_truncation)]
    let f12_len = 16 + (groups.len() as u32) * 12;
    push_u32(&mut f12, f12_len);
    push_u32(&mut f12, 0);
    #[allow(clippy::cast_possible_truncation)]
    push_u32(&mut f12, groups.len() as u32);
    for (s, e, g) in groups {
        push_u32(&mut f12, s);
        push_u32(&mut f12, e);
        push_u32(&mut f12, g);
    }

    let mut out = Vec::new();
    push_u16(&mut out, 0);
    push_u16(&mut out, 3);
    let f4_off: u32 = 4 + 3 * 8;
    #[allow(clippy::cast_possible_truncation)]
    let f12_off: u32 = f4_off + f4.len() as u32;
    push_u16(&mut out, 0);
    push_u16(&mut out, 3);
    push_u32(&mut out, f4_off);
    push_u16(&mut out, 3);
    push_u16(&mut out, 1);
    push_u32(&mut out, f4_off);
    push_u16(&mut out, 3);
    push_u16(&mut out, 10);
    push_u32(&mut out, f12_off);
    out.extend_from_slice(&f4);
    out.extend_from_slice(&f12);
    out
}

fn build_name_table(family: &str, subfamily: &str, ps_name: &str) -> Vec<u8> {
    let full = if subfamily.eq_ignore_ascii_case("Regular") {
        family.to_string()
    } else {
        format!("{family} {subfamily}")
    };
    let entries: &[(u16, &str)] = &[
        (0, "Created with Zenith Design Studio Custom Font Foundry"),
        (1, family),
        (2, subfamily),
        (3, &format!("Zenith:{ps_name}:2.0")),
        (4, &full),
        (5, "Version 2.000"),
        (6, ps_name),
        (16, family),
        (17, subfamily),
    ];
    let mut records: Vec<(u16, u16, u16, u16, Vec<u8>)> = Vec::new();
    for &(nid, text) in entries {
        let mac: Vec<u8> = text.bytes().map(|b| if b < 128 { b } else { b'?' }).collect();
        records.push((1, 0, 0, nid, mac));
        let mut utf16 = Vec::with_capacity(text.len() * 2);
        for u in text.encode_utf16() {
            push_u16(&mut utf16, u);
        }
        records.push((3, 1, 0x0409, nid, utf16));
    }
    records.sort_by_key(|r| (r.0, r.1, r.2, r.3));
    let mut out = Vec::new();
    let mut storage = Vec::new();
    push_u16(&mut out, 0);
    #[allow(clippy::cast_possible_truncation)]
    push_u16(&mut out, records.len() as u16);
    #[allow(clippy::cast_possible_truncation)]
    push_u16(&mut out, 6 + (records.len() as u16) * 12);
    for (plat, enc, lang, nid, bytes) in records {
        #[allow(clippy::cast_possible_truncation)]
        let off = storage.len() as u16;
        #[allow(clippy::cast_possible_truncation)]
        let len = bytes.len() as u16;
        push_u16(&mut out, plat);
        push_u16(&mut out, enc);
        push_u16(&mut out, lang);
        push_u16(&mut out, nid);
        push_u16(&mut out, len);
        push_u16(&mut out, off);
        storage.extend_from_slice(&bytes);
    }
    out.extend_from_slice(&storage);
    out
}

fn build_kern_table(pairs: &[(u16, u16, i16)]) -> Vec<u8> {
    let mut sorted = pairs.to_vec();
    sorted.sort_by_key(|&(l, r, _)| (l, r));
    sorted.dedup_by_key(|p| (p.0, p.1));
    #[allow(clippy::cast_possible_truncation)]
    let n = sorted.len() as u16;
    let mut es: u16 = 0;
    let mut pow2: u16 = 1;
    while pow2 * 2 <= n {
        pow2 *= 2;
        es += 1;
    }
    let sr = pow2 * 6;
    let rs = n * 6 - sr;
    let mut out = Vec::new();
    push_u16(&mut out, 0);
    push_u16(&mut out, 1);
    push_u16(&mut out, 0);
    #[allow(clippy::cast_possible_truncation)]
    push_u16(&mut out, 14 + n * 6);
    push_u16(&mut out, 1);
    push_u16(&mut out, n);
    push_u16(&mut out, sr);
    push_u16(&mut out, es);
    push_u16(&mut out, rs);
    for (l, r, v) in sorted {
        push_u16(&mut out, l);
        push_u16(&mut out, r);
        push_i16(&mut out, v);
    }
    out
}

#[allow(clippy::too_many_lines)]
fn compile_ttf(
    family: &str,
    subfamily: &str,
    ascender: i16,
    descender: i16,
    glyphs: &[GlyphData],
    kern_pairs: &[(u32, u32, i16)],
) -> Vec<u8> {
    let notdef_contours = vec![
        rect_cw(80.0, 0.0, 460.0, 700.0),
        ensure_ccw(rect_cw(140.0, 60.0, 400.0, 640.0)),
    ];
    let mut all_glyphs: Vec<GlyphData> = Vec::with_capacity(glyphs.len() + 1);
    all_glyphs.push(GlyphData { cp: 0, advance: 540, contours: notdef_contours });
    all_glyphs.extend_from_slice(glyphs);

    let mut cp_to_gid: BTreeMap<u32, u16> = BTreeMap::new();
    for (idx, g) in all_glyphs.iter().enumerate().skip(1) {
        if g.cp > 0 && u16::try_from(idx).is_ok() {
            #[allow(clippy::cast_possible_truncation)]
            cp_to_gid.insert(g.cp, idx as u16);
        }
    }

    let mut glyf = Vec::new();
    let mut loca = Vec::new();
    let mut hmtx = Vec::new();
    let (mut g_xmin, mut g_ymin, mut g_xmax, mut g_ymax) = (0i16, 0i16, 0i16, 0i16);
    let mut max_pts: u16 = 0;
    let mut max_contours: u16 = 0;
    let mut max_adv: u16 = 0;

    for g in &all_glyphs {
        #[allow(clippy::cast_possible_truncation)]
        push_u32(&mut loca, glyf.len() as u32);
        let (raw, (x0, y0, x1, y1), npts, ncnt) = encode_glyf_entry(&g.contours);
        glyf.extend_from_slice(&raw);
        if npts > 0 {
            g_xmin = g_xmin.min(x0);
            g_ymin = g_ymin.min(y0);
            g_xmax = g_xmax.max(x1);
            g_ymax = g_ymax.max(y1);
        }
        max_pts = max_pts.max(npts);
        max_contours = max_contours.max(ncnt);
        max_adv = max_adv.max(g.advance);
        push_u16(&mut hmtx, g.advance);
        push_i16(&mut hmtx, x0);
    }
    #[allow(clippy::cast_possible_truncation)]
    push_u32(&mut loca, glyf.len() as u32);

    #[allow(clippy::cast_possible_truncation)]
    let num_glyphs = all_glyphs.len() as u16;

    let mut head = Vec::with_capacity(54);
    push_u32(&mut head, 0x0001_0000);
    push_u32(&mut head, 0x0002_0000);
    push_u32(&mut head, 0);
    push_u32(&mut head, 0x5F0F_3CF5);
    push_u16(&mut head, 0x000B);
    #[allow(clippy::cast_sign_loss)]
    push_u16(&mut head, UNITS_PER_EM as u16);
    head.extend_from_slice(&[0u8; 16]);
    push_i16(&mut head, g_xmin);
    push_i16(&mut head, g_ymin);
    push_i16(&mut head, g_xmax);
    push_i16(&mut head, g_ymax);
    push_u16(&mut head, 0);
    push_u16(&mut head, 8);
    push_i16(&mut head, 2);
    push_i16(&mut head, 1);
    push_i16(&mut head, 0);

    let mut hhea = Vec::with_capacity(36);
    push_u32(&mut hhea, 0x0001_0000);
    push_i16(&mut hhea, ascender);
    push_i16(&mut hhea, descender);
    push_i16(&mut hhea, 0);
    push_u16(&mut hhea, max_adv);
    push_i16(&mut hhea, g_xmin);
    push_i16(&mut hhea, 0);
    push_i16(&mut hhea, g_xmax);
    push_i16(&mut hhea, 1);
    push_i16(&mut hhea, 0);
    push_i16(&mut hhea, 0);
    for _ in 0..4 {
        push_i16(&mut hhea, 0);
    }
    push_i16(&mut hhea, 0);
    push_u16(&mut hhea, num_glyphs);

    let mut maxp = Vec::with_capacity(32);
    push_u32(&mut maxp, 0x0001_0000);
    push_u16(&mut maxp, num_glyphs);
    push_u16(&mut maxp, max_pts);
    push_u16(&mut maxp, max_contours);
    for _ in 0..12 {
        push_u16(&mut maxp, 0);
    }

    let mut os2 = Vec::with_capacity(96);
    push_u16(&mut os2, 4);
    push_i16(&mut os2, 560);
    push_u16(&mut os2, 400);
    push_u16(&mut os2, 5);
    push_u16(&mut os2, 0);
    push_i16(&mut os2, 650);
    push_i16(&mut os2, 600);
    push_i16(&mut os2, 0);
    push_i16(&mut os2, 75);
    push_i16(&mut os2, 650);
    push_i16(&mut os2, 600);
    push_i16(&mut os2, 0);
    push_i16(&mut os2, 350);
    push_i16(&mut os2, 50);
    push_i16(&mut os2, 300);
    push_i16(&mut os2, 0);
    os2.extend_from_slice(&[0u8; 10]);
    push_u32(&mut os2, 1);
    push_u32(&mut os2, 0);
    push_u32(&mut os2, 0);
    push_u32(&mut os2, 0);
    os2.extend_from_slice(b"ZNTH");
    push_u16(&mut os2, 0x0040);
    let first_ch = cp_to_gid.keys().next().copied().unwrap_or(32).min(0xFFFF);
    let last_ch = cp_to_gid.keys().next_back().copied().unwrap_or(126).min(0xFFFF);
    #[allow(clippy::cast_possible_truncation)]
    push_u16(&mut os2, first_ch as u16);
    #[allow(clippy::cast_possible_truncation)]
    push_u16(&mut os2, last_ch as u16);
    push_i16(&mut os2, ascender);
    push_i16(&mut os2, descender);
    push_i16(&mut os2, 0);
    #[allow(clippy::cast_sign_loss)]
    push_u16(&mut os2, ascender.max(0) as u16);
    #[allow(clippy::cast_sign_loss)]
    push_u16(&mut os2, (-descender).max(0) as u16);
    push_u32(&mut os2, 1);
    push_u32(&mut os2, 0);
    push_i16(&mut os2, 518);
    push_i16(&mut os2, 720);
    push_u16(&mut os2, 0);
    push_u16(&mut os2, 32);
    push_u16(&mut os2, 1);

    let mut post = Vec::with_capacity(32);
    push_u32(&mut post, 0x0003_0000);
    push_u32(&mut post, 0);
    push_i16(&mut post, -100);
    push_i16(&mut post, 50);
    push_u32(&mut post, 0);
    for _ in 0..4 {
        push_u32(&mut post, 0);
    }

    let cmap = build_cmap_table(&cp_to_gid);
    let ps_name: String = family
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .chain(std::iter::once('-'))
        .chain(subfamily.chars().filter(char::is_ascii_alphanumeric))
        .collect();
    let name_tbl = build_name_table(family, subfamily, &ps_name);

    let mut tables: BTreeMap<[u8; 4], Vec<u8>> = BTreeMap::new();
    tables.insert(*b"OS/2", os2);
    tables.insert(*b"cmap", cmap);
    tables.insert(*b"glyf", glyf);
    tables.insert(*b"head", head);
    tables.insert(*b"hhea", hhea);
    tables.insert(*b"hmtx", hmtx);
    tables.insert(*b"loca", loca);
    tables.insert(*b"maxp", maxp);
    tables.insert(*b"name", name_tbl);
    tables.insert(*b"post", post);

    let mapped_kern: Vec<(u16, u16, i16)> = kern_pairs
        .iter()
        .filter_map(|&(l, r, v)| Some((*cp_to_gid.get(&l)?, *cp_to_gid.get(&r)?, v)))
        .collect();
    if !mapped_kern.is_empty() {
        tables.insert(*b"kern", build_kern_table(&mapped_kern));
    }

    #[allow(clippy::cast_possible_truncation)]
    let num_tables = tables.len() as u16;
    let mut es: u16 = 0;
    let mut pow2: u16 = 1;
    while pow2 * 2 <= num_tables {
        pow2 *= 2;
        es += 1;
    }
    let sr = pow2 * 16;
    let rs = num_tables * 16 - sr;

    let mut sfnt = Vec::new();
    push_u32(&mut sfnt, 0x0001_0000);
    push_u16(&mut sfnt, num_tables);
    push_u16(&mut sfnt, sr);
    push_u16(&mut sfnt, es);
    push_u16(&mut sfnt, rs);

    let mut offset = 12usize + usize::from(num_tables) * 16;
    let mut head_offset = 0usize;
    let mut padded_tables: Vec<Vec<u8>> = Vec::with_capacity(tables.len());
    for (tag, mut data) in tables {
        let orig_len = data.len();
        let csum = table_checksum(&data);
        while data.len() % 4 != 0 {
            data.push(0);
        }
        if &tag == b"head" {
            head_offset = offset;
        }
        sfnt.extend_from_slice(&tag);
        push_u32(&mut sfnt, csum);
        #[allow(clippy::cast_possible_truncation)]
        push_u32(&mut sfnt, offset as u32);
        #[allow(clippy::cast_possible_truncation)]
        push_u32(&mut sfnt, orig_len as u32);
        offset += data.len();
        padded_tables.push(data);
    }
    for data in padded_tables {
        sfnt.extend_from_slice(&data);
    }
    let whole_sum = table_checksum(&sfnt);
    let adj = 0xB1B0_AFBAu32.wrapping_sub(whole_sum);
    sfnt[head_offset + 8..head_offset + 12].copy_from_slice(&adj.to_be_bytes());
    sfnt
}

fn b64_encode(bytes: &[u8]) -> String {
    const TAB: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = u32::from(*chunk.get(1).unwrap_or(&0));
        let b2 = u32::from(*chunk.get(2).unwrap_or(&0));
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TAB[((n >> 18) & 63) as usize] as char);
        out.push(TAB[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TAB[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TAB[(n & 63) as usize] as char } else { '=' });
    }
    out
}

fn parse_char_key(k: &str) -> Option<u32> {
    let trimmed = k.trim();
    if let Some(hex) = trimmed.strip_prefix("U+").or_else(|| trimmed.strip_prefix("u+")).or_else(|| trimmed.strip_prefix("0x")) {
        return u32::from_str_radix(hex, 16).ok();
    }
    let mut chars = trimmed.chars();
    let first = chars.next()?;
    if chars.next().is_none() {
        return Some(first as u32);
    }
    None
}

fn parse_params(args: &Value) -> FoundryParams {
    let name = args["name"].as_str().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("Zenith Custom").to_string();
    let style_name = args["styleName"].as_str().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("Regular").to_string();
    let base_style = args["style"].as_str().map_or("geometric", str::trim).to_ascii_lowercase();
    let (def_w, def_wd, def_sl, def_co, def_rd, def_sp, def_dr, def_jt, def_gl, def_px, def_ol) = match base_style.as_str() {
        "brutalist" => (118.0, 1.12, 0.0, 0.14, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, false),
        "modular" => (96.0, 1.04, 0.0, 0.05, 0.4, 0.0, 0.0, 0.0, 0.0, 0.0, false),
        "pixel" => (86.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 44.0, false),
        "stencil" => (94.0, 1.04, 0.0, 0.22, 0.1, 0.0, 0.0, 0.0, 0.0, 0.0, false),
        "calligraphic" => (94.0, 0.96, 12.0, 0.72, 0.45, 0.0, 0.0, 0.0, 0.0, 0.0, false),
        "grotesk" => (86.0, 1.0, 0.0, 0.16, 0.25, 0.0, 0.0, 0.0, 0.0, 0.0, false),
        "blackletter" => (104.0, 0.88, 6.0, 0.75, 0.0, 0.38, 0.0, 0.04, 0.0, 0.0, false),
        "alien" => (88.0, 1.16, -12.0, 0.42, 0.0, 0.65, 0.25, 0.16, 0.30, 0.0, false),
        "liquid" => (116.0, 1.08, 4.0, 0.18, 0.9, 0.0, 0.85, 0.08, 0.0, 0.0, false),
        "wireframe" => (92.0, 1.04, 0.0, 0.0, 0.15, 0.0, 0.0, 0.0, 0.0, 0.0, true),
        _ => (88.0, 1.0, 0.0, 0.10, 0.3, 0.0, 0.0, 0.0, 0.0, 0.0, false),
    };
    let num = |k: &str, d: f64| args[k].as_f64().filter(|v| v.is_finite()).unwrap_or(d);
    let slug = slugify(&name);
    let has_custom = args.get("glyphs").and_then(Value::as_object).is_some_and(|m| !m.is_empty())
        || args.get("specFile").and_then(Value::as_str).is_some_and(|s| !s.trim().is_empty());
    let fill_ascii = args["fillAscii"].as_bool().unwrap_or(!has_custom);
    #[allow(clippy::cast_possible_truncation)]
    let ascender = num("ascender", f64::from(DEFAULT_ASCENDER)).clamp(400.0, 1200.0) as i16;
    #[allow(clippy::cast_possible_truncation)]
    let descender = num("descender", f64::from(DEFAULT_DESCENDER)).clamp(-600.0, 0.0) as i16;
    FoundryParams {
        name,
        style_name,
        slug,
        base_style,
        weight: num("weight", def_w).clamp(24.0, 220.0),
        width_scale: num("width", def_wd).clamp(0.4, 2.4),
        slant_deg: num("slant", def_sl).clamp(-40.0, 40.0),
        contrast: num("contrast", def_co).clamp(0.0, 0.92),
        roundness: num("roundness", def_rd).clamp(0.0, 1.0),
        spikes: num("spikes", def_sp).clamp(0.0, 1.5),
        drip: num("drip", def_dr).clamp(0.0, 1.5),
        jitter: num("jitter", def_jt).clamp(0.0, 1.5),
        glitch: num("glitch", def_gl).clamp(0.0, 1.5),
        pixelate: num("pixelate", def_px).clamp(0.0, 140.0),
        outline: args["outline"].as_bool().unwrap_or(def_ol),
        seed: args["seed"].as_u64().unwrap_or(42),
        ascender,
        descender,
        y_up: args["yUp"].as_bool().unwrap_or(true),
        embed_base64: args["embedBase64"].as_bool().unwrap_or(false),
        fill_ascii,
    }
}

fn build_specimen_html(p: &FoundryParams, ttf_rel: &str, css_rel: &str, glyphs: &[GlyphData], sample: &str) -> String {
    let mut cells = String::new();
    for g in glyphs.iter().take(160) {
        if let Some(ch) = char::from_u32(g.cp)
            && !ch.is_control()
        {
            let esc = match ch {
                '<' => "&lt;".to_string(),
                '>' => "&gt;".to_string(),
                '&' => "&amp;".to_string(),
                '"' => "&quot;".to_string(),
                c => c.to_string(),
            };
            let _ = write!(
                cells,
                "<div class=\"gcell\" title=\"U+{:04X} · adv {}\"><span class=\"gchar\">{esc}</span><span class=\"gmeta\">U+{:04X}</span></div>",
                g.cp, g.advance, g.cp
            );
        }
    }
    format!(
        r##"<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>{name} — Custom Font Specimen</title>
<link rel="stylesheet" href="./{slug}.css" />
<style>
  :root {{ --bg:#0d0d0f; --surface:#16161b; --fg:#f5f5f7; --muted:#9a9aa6; --accent:#ff3b30; --border:#2a2a33; }}
  body.light {{ --bg:#f6f5f0; --surface:#ffffff; --fg:#111113; --muted:#5a5a66; --accent:#d92d20; --border:#dcdad2; }}
  * {{ box-sizing:border-box; }}
  body {{ margin:0; background:var(--bg); color:var(--fg); font-family:system-ui,-apple-system,sans-serif; padding:28px 32px 64px; }}
  .top {{ display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:16px; border-bottom:1px solid var(--border); padding-bottom:18px; margin-bottom:28px; }}
  .badge {{ font:600 11px/1 ui-monospace,monospace; letter-spacing:.12em; text-transform:uppercase; color:var(--accent); }}
  .meta {{ font:400 12px/1.4 ui-monospace,monospace; color:var(--muted); }}
  .controls {{ display:flex; flex-wrap:wrap; align-items:center; gap:14px; }}
  .controls label {{ display:flex; align-items:center; gap:8px; font:500 12px/1 ui-monospace,monospace; color:var(--muted); }}
  button {{ background:var(--surface); color:var(--fg); border:1px solid var(--border); padding:7px 12px; border-radius:6px; cursor:pointer; font:600 12px/1 ui-monospace,monospace; }}
  .hero {{ font-family:'{name}',sans-serif; font-size:clamp(44px,9vw,132px); line-height:1.05; outline:none; padding:20px 0 28px; border-bottom:1px solid var(--border); word-break:break-word; }}
  .waterfall {{ display:grid; gap:14px; padding:24px 0; border-bottom:1px solid var(--border); }}
  .wf-row {{ display:grid; grid-template-columns:64px 1fr; align-items:baseline; gap:14px; }}
  .wf-sz {{ font:500 11px/1 ui-monospace,monospace; color:var(--muted); }}
  .wf-txt {{ font-family:'{name}',sans-serif; line-height:1.15; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }}
  .grid {{ display:grid; grid-template-columns:repeat(auto-fill,minmax(74px,1fr)); gap:8px; margin-top:24px; }}
  .gcell {{ background:var(--surface); border:1px solid var(--border); border-radius:8px; padding:12px 6px 8px; text-align:center; }}
  .gchar {{ display:block; font-family:'{name}',sans-serif; font-size:32px; line-height:1.2; }}
  .gmeta {{ display:block; margin-top:6px; font:400 10px/1 ui-monospace,monospace; color:var(--muted); }}
</style>
</head>
<body>
  <header class="top" data-od-id="foundry-header">
    <div>
      <div class="badge">ZENITH CUSTOM FONT FOUNDRY · {style}</div>
      <div class="meta">{name} · {count} glyphs · <code>{ttf_rel}</code> · <code>{css_rel}</code></div>
    </div>
    <div class="controls">
      <label>Size <input id="sz" type="range" min="28" max="180" value="96" /></label>
      <label>Track <input id="tr" type="range" min="-10" max="30" value="0" /></label>
      <button id="themeBtn" type="button" data-od-id="foundry-theme-toggle">Invert Theme</button>
    </div>
  </header>
  <main>
    <div id="hero" class="hero" contenteditable="true" spellcheck="false" data-od-id="foundry-hero-tester">{sample}</div>
    <section class="waterfall" data-od-id="foundry-waterfall">
      <div class="wf-row"><span class="wf-sz">72px</span><span class="wf-txt" style="font-size:72px">{name} 0123456789</span></div>
      <div class="wf-row"><span class="wf-sz">48px</span><span class="wf-txt" style="font-size:48px">THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG</span></div>
      <div class="wf-row"><span class="wf-sz">32px</span><span class="wf-txt" style="font-size:32px">Sphinx of black quartz, judge my vow! #?&amp;@</span></div>
      <div class="wf-row"><span class="wf-sz">20px</span><span class="wf-txt" style="font-size:20px">abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ 0123456789</span></div>
    </section>
    <section class="grid" data-od-id="foundry-glyph-grid">{cells}</section>
  </main>
<script>
  const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{{"accent":"#ff3b30","radius":8,"dark":true}}/*EDITMODE-END*/;
  const hero = document.getElementById('hero');
  document.getElementById('sz').addEventListener('input', (e) => {{ hero.style.fontSize = e.target.value + 'px'; }});
  document.getElementById('tr').addEventListener('input', (e) => {{ hero.style.letterSpacing = e.target.value + 'px'; }});
  document.getElementById('themeBtn').addEventListener('click', () => document.body.classList.toggle('light'));
</script>
</body>
</html>"##,
        name = p.name,
        slug = p.slug,
        style = p.base_style,
        count = glyphs.len(),
        ttf_rel = ttf_rel,
        css_rel = css_rel,
        sample = sample,
        cells = cells,
    )
}

fn inspect_ttf_bytes(bytes: &[u8]) -> Value {
    if bytes.len() < 12 {
        return json!({ "ok": false, "error": "File is too small to be a valid TTF font." });
    }
    let sfnt_ver = u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
    let num_tables = u16::from_be_bytes([bytes[4], bytes[5]]);
    let mut tables = Vec::new();
    let mut num_glyphs: Option<u16> = None;
    let mut upm: Option<u16> = None;
    for i in 0..usize::from(num_tables) {
        let pos = 12 + i * 16;
        if pos + 16 > bytes.len() {
            break;
        }
        let tag = String::from_utf8_lossy(&bytes[pos..pos + 4]).to_string();
        let off = u32::from_be_bytes([bytes[pos + 8], bytes[pos + 9], bytes[pos + 10], bytes[pos + 11]]) as usize;
        let len = u32::from_be_bytes([bytes[pos + 12], bytes[pos + 13], bytes[pos + 14], bytes[pos + 15]]) as usize;
        if tag == "maxp" && off + 6 <= bytes.len() {
            num_glyphs = Some(u16::from_be_bytes([bytes[off + 4], bytes[off + 5]]));
        }
        if tag == "head" && off + 20 <= bytes.len() {
            upm = Some(u16::from_be_bytes([bytes[off + 18], bytes[off + 19]]));
        }
        tables.push(json!({ "tag": tag, "offset": off, "length": len }));
    }
    let whole_checksum = table_checksum(bytes);
    json!({
        "ok": sfnt_ver == 0x0001_0000 || sfnt_ver == 0x4F54_544F,
        "sfntVersion": format!("0x{sfnt_ver:08X}"),
        "bytes": bytes.len(),
        "numTables": num_tables,
        "numGlyphs": num_glyphs,
        "unitsPerEm": upm,
        "checksumValid": whole_checksum == 0xB1B0_AFBA,
        "tables": tables,
    })
}

/// Execute `design_font` tool (`build` | `inspect` | `list`).
#[allow(clippy::too_many_lines)]
#[must_use]
pub fn call_design_font(args: &Value, root: Option<&Path>) -> Value {
    let act = args["action"].as_str().unwrap_or("build").to_ascii_lowercase();
    let Some(ws) = root else {
        return json!({ "result": { "error": "Open a workspace folder first to use design_font." } });
    };
    if act == "list" {
        let mut fonts = Vec::new();
        let fdir = ws.join("fonts");
        if let Ok(rd) = fs::read_dir(&fdir) {
            for ent in rd.flatten() {
                let p = ent.path();
                if p.is_dir() {
                    let slug = ent.file_name().to_string_lossy().to_string();
                    let ttf = p.join(format!("{slug}.ttf"));
                    let css = p.join(format!("{slug}.css"));
                    let spec = p.join("specimen.html");
                    if ttf.is_file() {
                        fonts.push(json!({
                            "slug": slug,
                            "ttf": format!("fonts/{slug}/{slug}.ttf"),
                            "css": if css.is_file() { Some(format!("fonts/{slug}/{slug}.css")) } else { None },
                            "specimen": if spec.is_file() { Some(format!("fonts/{slug}/specimen.html")) } else { None },
                            "bytes": fs::metadata(&ttf).map_or(0, |m| m.len()),
                        }));
                    }
                }
            }
        }
        return json!({ "result": { "ok": true, "fonts": fonts } });
    }
    if act == "inspect" {
        let raw_p = args["path"].as_str().unwrap_or("");
        let Some((abs, rel)) = safe_rel(ws, raw_p) else {
            return json!({ "result": { "error": "Provide a workspace-relative `.ttf` path to inspect." } });
        };
        let Ok(bytes) = fs::read(&abs) else {
            return json!({ "result": { "error": format!("Font file not found: {rel}") } });
        };
        let mut info = inspect_ttf_bytes(&bytes);
        if let Some(m) = info.as_object_mut() {
            m.insert("path".to_string(), json!(rel));
        }
        return json!({ "result": info });
    }
    if act != "build" {
        return json!({ "result": { "error": format!("Unknown design_font action: {act}. Use build, inspect, or list.") } });
    }

    let p = parse_params(args);
    let mut by_cp: BTreeMap<u32, GlyphData> = BTreeMap::new();
    if p.fill_ascii {
        for code in 32u32..=126u32 {
            if let Some(ch) = char::from_u32(code) {
                by_cp.insert(code, build_ascii_glyph(ch, &p));
            }
        }
    } else {
        by_cp.insert(32, GlyphData { cp: 32, advance: 280, contours: Vec::new() });
    }

    let mut merged_glyphs: BTreeMap<String, Value> = BTreeMap::new();
    let mut merged_kern: BTreeMap<String, f64> = BTreeMap::new();
    if let Some(sf) = args["specFile"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
        if let Some((abs, _)) = safe_rel(ws, sf)
            && let Ok(txt) = fs::read_to_string(&abs)
            && let Ok(v) = serde_json::from_str::<Value>(&txt)
        {
            if let Some(gm) = v.get("glyphs").and_then(Value::as_object) {
                for (k, val) in gm {
                    merged_glyphs.insert(k.clone(), val.clone());
                }
            }
            if let Some(km) = v.get("kerning").and_then(Value::as_object) {
                for (k, val) in km {
                    if let Some(n) = val.as_f64() {
                        merged_kern.insert(k.clone(), n);
                    }
                }
            }
        } else {
            return json!({ "result": { "error": format!("Could not read valid JSON specFile: {sf}") } });
        }
    }
    if let Some(gm) = args.get("glyphs").and_then(Value::as_object) {
        for (k, val) in gm {
            merged_glyphs.insert(k.clone(), val.clone());
        }
    }
    if let Some(km) = args.get("kerning").and_then(Value::as_object) {
        for (k, val) in km {
            if let Some(n) = val.as_f64() {
                merged_kern.insert(k.clone(), n);
            }
        }
    }

    let mutate_custom = args["mutateCustom"].as_bool().unwrap_or(false);
    let mut custom_count = 0usize;
    for (k, val) in &merged_glyphs {
        let Some(cp) = parse_char_key(k) else { continue };
        let (path_str, adv_opt, local_yup) = match val {
            Value::String(s) => (s.as_str(), None, p.y_up),
            Value::Object(m) => (
                m.get("path").or_else(|| m.get("d")).and_then(Value::as_str).unwrap_or(""),
                m.get("width").or_else(|| m.get("advance")).and_then(Value::as_f64),
                m.get("yUp").and_then(Value::as_bool).unwrap_or(p.y_up),
            ),
            _ => continue,
        };
        let mut contours = parse_svg_path(path_str, local_yup, f64::from(p.ascender));
        if mutate_custom {
            mutate_contours(&mut contours, &p, cp);
        }
        let max_x = contours.iter().flatten().map(|pt| pt.x).fold(0.0_f64, f64::max);
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let advance = adv_opt.unwrap_or_else(|| (max_x + 60.0).max(320.0)).clamp(100.0, 2400.0).round() as u16;
        by_cp.insert(cp, GlyphData { cp, advance, contours });
        custom_count += 1;
    }

    let glyphs: Vec<GlyphData> = by_cp.into_values().collect();
    let mut kern_pairs: Vec<(u32, u32, i16)> = Vec::new();
    for (pair, val) in merged_kern {
        let cs: Vec<char> = pair.chars().collect();
        if cs.len() == 2 {
            kern_pairs.push((cs[0] as u32, cs[1] as u32, clamp_i16(val)));
        }
    }

    let ttf_bytes = compile_ttf(&p.name, &p.style_name, p.ascender, p.descender, &glyphs, &kern_pairs);
    let out_dir_rel = args["outDir"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map_or_else(|| format!("fonts/{}", p.slug), str::to_string);
    let Some((out_dir_abs, out_dir_clean)) = safe_rel(ws, &out_dir_rel) else {
        return json!({ "result": { "error": "Invalid outDir path." } });
    };
    if let Err(e) = fs::create_dir_all(&out_dir_abs) {
        return json!({ "result": { "error": format!("Could not create font directory: {e}") } });
    }

    let ttf_rel = format!("{out_dir_clean}/{}.ttf", p.slug);
    let css_rel = format!("{out_dir_clean}/{}.css", p.slug);
    let spec_rel = format!("{out_dir_clean}/specimen.html");

    if let Err(e) = fs::write(out_dir_abs.join(format!("{}.ttf", p.slug)), &ttf_bytes) {
        return json!({ "result": { "error": format!("Failed to write TTF: {e}") } });
    }
    let src_rule = if p.embed_base64 {
        format!("url('data:font/ttf;base64,{}') format('truetype')", b64_encode(&ttf_bytes))
    } else {
        format!("url('./{}.ttf') format('truetype')", p.slug)
    };
    let css_text = format!(
        "@font-face {{\n  font-family: '{}';\n  src: {src_rule};\n  font-weight: 100 900;\n  font-style: normal;\n  font-display: swap;\n}}\n",
        p.name
    );
    if let Err(e) = fs::write(out_dir_abs.join(format!("{}.css", p.slug)), &css_text) {
        return json!({ "result": { "error": format!("Failed to write CSS: {e}") } });
    }
    let sample = args["sampleText"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&p.name);
    let spec_html = build_specimen_html(&p, &ttf_rel, &css_rel, &glyphs, sample);
    if let Err(e) = fs::write(out_dir_abs.join("specimen.html"), &spec_html) {
        return json!({ "result": { "error": format!("Failed to write specimen.html: {e}") } });
    }

    let covered: BTreeSet<u32> = glyphs.iter().map(|g| g.cp).collect();
    json!({
        "result": {
            "ok": true,
            "name": p.name,
            "slug": p.slug,
            "style": p.base_style,
            "ttfPath": ttf_rel,
            "cssPath": css_rel,
            "specimenPath": spec_rel,
            "ttfBytes": ttf_bytes.len(),
            "glyphCount": covered.len(),
            "customGlyphs": custom_count,
            "fontFaceCss": css_text,
            "note": format!("Compiled real TrueType font `{}` ({} glyphs, {} bytes) and opened specimen.html on Preview Board. Link `{}` or copy `@font-face` into your HTML/DESIGN.md.", p.name, covered.len(), ttf_bytes.len(), css_rel),
        },
        "preview": { "type": "open", "path": spec_rel, "mode": "preview" },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_valid_ttf_from_custom_svg_paths_and_extreme_mutations() {
        let tmp = std::env::temp_dir().join(format!("zenith-foundry-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).expect("mkdir");

        let res = call_design_font(
            &json!({
                "action": "build",
                "name": "Acid Spike",
                "style": "alien",
                "fillAscii": true,
                "spikes": 0.9,
                "drip": 0.8,
                "glitch": 0.4,
                "slant": -15,
                "glyphs": {
                    "A": { "path": "M 40 0 L 320 740 L 600 0 L 470 0 L 320 420 L 170 0 Z", "width": 640 },
                    "C": { "path": "M 540 620 C 440 740 160 740 100 500 C 40 260 160 0 440 0 L 540 120 L 420 200 C 260 120 200 280 220 440 C 240 580 380 620 460 540 Z", "width": 600 }
                },
                "kerning": { "AC": -45 }
            }),
            Some(&tmp),
        );
        assert_eq!(res["result"]["ok"].as_bool(), Some(true), "res={res}");
        assert_eq!(res["result"]["glyphCount"].as_u64(), Some(95));
        assert_eq!(res["result"]["customGlyphs"].as_u64(), Some(2));
        let ttf_rel = res["result"]["ttfPath"].as_str().expect("ttfPath");
        let insp = call_design_font(&json!({ "action": "inspect", "path": ttf_rel }), Some(&tmp));
        assert_eq!(insp["result"]["ok"].as_bool(), Some(true), "insp={insp}");
        assert_eq!(insp["result"]["checksumValid"].as_bool(), Some(true), "checksum must match 0xB1B0AFBA");
        assert_eq!(insp["result"]["numGlyphs"].as_u64(), Some(96));

        let _ = fs::remove_dir_all(&tmp);
    }
}
