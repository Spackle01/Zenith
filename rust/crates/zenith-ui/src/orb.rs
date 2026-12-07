//! Geodesic particle orb geometry, camera matrices, simulation state, and 2D fallback
//! matching `app/renderer/agent-orb.js`.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::f64::consts::PI;

pub const SIZE: f64 = 504.0;
pub const RADIUS: f64 = SIZE * 0.41;
pub const FACE_N: usize = 54;
pub const CAM_DIST: f64 = 5.55;
pub const FOV: f64 = 40.0 * PI / 180.0;
pub const ORB_R: f64 = 128.0;
pub const HIT_R: f64 = RADIUS * 0.78;
pub const INCOGNITO_DOT_CHROMA: f64 = 1.0;

pub const BASE_SPEED: f64 = 0.4;
pub const BASE_MORPH: f64 = 0.7;
pub const BASE_DOT_SCALE: f64 = 1.0;
pub const BASE_GLOW: f64 = 0.55;
pub const BASE_CHROMA: f64 = 0.65;

const FACES: [([f64; 3], [f64; 3], [f64; 3]); 6] = [
    ([0.0, 0.0, 1.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]),
    ([0.0, 0.0, -1.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0]),
    ([1.0, 0.0, 0.0], [0.0, 0.0, -1.0], [0.0, 1.0, 0.0]),
    ([-1.0, 0.0, 0.0], [0.0, 0.0, 1.0], [0.0, 1.0, 0.0]),
    ([0.0, 1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, -1.0]),
    ([0.0, -1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]),
];

fn encode_b64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = u32::from(*chunk.get(1).unwrap_or(&0));
        let b2 = u32::from(*chunk.get(2).unwrap_or(&0));
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(char::from(TABLE[((triple >> 18) & 63) as usize]));
        out.push(char::from(TABLE[((triple >> 12) & 63) as usize]));
        out.push(if chunk.len() > 1 {
            char::from(TABLE[((triple >> 6) & 63) as usize])
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            char::from(TABLE[(triple & 63) as usize])
        } else {
            '='
        });
    }
    out
}

#[derive(Debug, Clone, Serialize)]
pub struct OrbGeometryB64 {
    pub unit_b64: String,
    pub indices_b64: String,
    pub dots_b64: String,
    pub dot_count: usize,
    pub num_indices: usize,
}

#[allow(clippy::cast_possible_truncation)]
fn push_f32_le(buf: &mut Vec<u8>, v: f64) {
    buf.extend_from_slice(&(v as f32).to_le_bytes());
}

#[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
pub fn geometry_b64() -> OrbGeometryB64 {
    let stride = FACE_N + 1;
    let quarter_pi = PI * 0.25;
    let total_verts = 6 * stride * stride;
    let num_indices = 6 * FACE_N * FACE_N * 6;
    let mut unit_bytes = Vec::with_capacity(total_verts * 3 * 4);
    let mut idx_bytes = Vec::with_capacity(num_indices * 4);
    let mut dot_bytes = Vec::with_capacity((6 * FACE_N * FACE_N + 2) * 3 * 4);
    let mut seen: HashSet<(i64, i64, i64)> = HashSet::with_capacity(6 * FACE_N * FACE_N + 8);
    let mut dot_count = 0usize;

    for (f, &(normal, right, up)) in FACES.iter().enumerate() {
        let base_vertex = u32::try_from(f * stride * stride).unwrap_or(0);
        for iy in 0..=FACE_N {
            let ty = (((iy as f64 / FACE_N as f64) * 2.0 - 1.0) * quarter_pi).tan();
            for ix in 0..=FACE_N {
                let tx = (((ix as f64 / FACE_N as f64) * 2.0 - 1.0) * quarter_pi).tan();
                let px = normal[0] + tx * right[0] + ty * up[0];
                let py = normal[1] + tx * right[1] + ty * up[1];
                let pz = normal[2] + tx * right[2] + ty * up[2];
                let len = (px * px + py * py + pz * pz).sqrt();
                let ux = px / len;
                let uy = py / len;
                let uz = pz / len;
                push_f32_le(&mut unit_bytes, ux);
                push_f32_le(&mut unit_bytes, uy);
                push_f32_le(&mut unit_bytes, uz);
                let key = (
                    (ux * 10000.0).round() as i64,
                    (uy * 10000.0).round() as i64,
                    (uz * 10000.0).round() as i64,
                );
                if seen.insert(key) {
                    push_f32_le(&mut dot_bytes, ux);
                    push_f32_le(&mut dot_bytes, uy);
                    push_f32_le(&mut dot_bytes, uz);
                    dot_count += 1;
                }
            }
        }
        let s32 = u32::try_from(stride).unwrap_or(0);
        for iy in 0..FACE_N {
            let iy32 = u32::try_from(iy).unwrap_or(0);
            for ix in 0..FACE_N {
                let a = base_vertex + iy32 * s32 + u32::try_from(ix).unwrap_or(0);
                let b = a + 1;
                let c = a + s32;
                let d = c + 1;
                for v in [a, b, d, a, d, c] {
                    idx_bytes.extend_from_slice(&v.to_le_bytes());
                }
            }
        }
    }

    OrbGeometryB64 {
        unit_b64: encode_b64(&unit_bytes),
        indices_b64: encode_b64(&idx_bytes),
        dots_b64: encode_b64(&dot_bytes),
        dot_count,
        num_indices,
    }
}

pub fn make_perspective(fov_rad: f64, aspect: f64, near: f64, far: f64) -> [f64; 16] {
    let f = 1.0 / (fov_rad * 0.5).tan();
    let nf = 1.0 / (near - far);
    [
        f / aspect,
        0.0,
        0.0,
        0.0,
        0.0,
        f,
        0.0,
        0.0,
        0.0,
        0.0,
        (far + near) * nf,
        -1.0,
        0.0,
        0.0,
        (2.0 * far * near) * nf,
        0.0,
    ]
}

#[derive(Debug, Clone, Serialize)]
pub struct ModelViewOut {
    pub mv: [f64; 16],
    pub nm: [f64; 9],
}

pub fn make_model_view(rot_x: f64, rot_y: f64, rot_z: f64, cam_dist: f64) -> ModelViewOut {
    let (sx, cx) = rot_x.sin_cos();
    let (sy, cy) = rot_y.sin_cos();
    let (sz, cz) = rot_z.sin_cos();
    let m00 = cz * cy - sz * sx * sy;
    let m01 = -sz * cx;
    let m02 = cz * sy + sz * sx * cy;
    let m10 = sz * cy + cz * sx * sy;
    let m11 = cz * cx;
    let m12 = sz * sy - cz * sx * cy;
    let m20 = -cx * sy;
    let m21 = sx;
    let m22 = cx * cy;
    ModelViewOut {
        mv: [
            m00, m10, m20, 0.0, m01, m11, m21, 0.0, m02, m12, m22, 0.0, 0.0, 0.0, -cam_dist, 1.0,
        ],
        nm: [m00, m10, m20, m01, m11, m21, m02, m12, m22],
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrbSimState {
    pub time: f64,
    #[serde(rename = "rotX")]
    pub rot_x: f64,
    #[serde(rename = "rotY")]
    pub rot_y: f64,
    pub energy: f64,
    pub pulse: f64,
    #[serde(rename = "dotChroma")]
    pub dot_chroma: f64,
    pub ptr: [f64; 2],
    #[serde(rename = "hoverPos", default)]
    pub hover_pos: [f64; 2],
    #[serde(rename = "hoverStrength", default)]
    pub hover_strength: f64,
    /// Music the orb moves to, as smoothed envelopes: loudness, bass, sparkle (mids and highs), beat; each 0..1.
    #[serde(default)]
    pub music: [f64; 4],
    pub was: Option<bool>,
    #[serde(rename = "wasIncognito")]
    pub was_incognito: Option<bool>,
    pub last: f64,
    #[serde(rename = "stateKey")]
    pub state_key: String,
    pub style: String,
    pub grown: String,
}

#[derive(Debug, Clone, Deserialize)]
#[allow(clippy::struct_excessive_bools)]
pub struct OrbFrameIn {
    pub now: f64,
    pub x: f64,
    pub y: f64,
    pub scale: f64,
    pub dpr: f64,
    #[serde(default)]
    pub light: bool,
    #[serde(default)]
    pub active: bool,
    #[serde(default)]
    pub incognito: bool,
    #[serde(default)]
    pub expansion: f64,
    #[serde(default)]
    pub growth: f64,
    #[serde(rename = "dotRadius", default)]
    pub dot_radius: f64,
    #[serde(default)]
    pub animate: bool,
    #[serde(rename = "hoverX", default)]
    pub hover_x: Option<f64>,
    #[serde(rename = "hoverY", default)]
    pub hover_y: Option<f64>,
    /// Latest music levels from the `YouTube` Music panel: loudness, bass, mids, highs, beat (0..1); absent when nothing plays.
    /// Read leniently: anything that is not an array of numbers counts as silence, never as a bad frame.
    #[serde(default)]
    pub audio: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize)]
pub struct OrbDrawParams {
    pub size: usize,
    pub proj: [f64; 16],
    pub mv: [f64; 16],
    pub nm: [f64; 9],
    #[serde(rename = "pointerDir")]
    pub pointer_dir: [f64; 3],
    #[serde(rename = "hoverDir")]
    pub hover_dir: [f64; 3],
    #[serde(rename = "hoverStrength")]
    pub hover_strength: f64,
    pub time: f64,
    #[serde(rename = "rotX")]
    pub rot_x: f64,
    #[serde(rename = "rotY")]
    pub rot_y: f64,
    pub morph: f64,
    #[serde(rename = "dotScale")]
    pub dot_scale: f64,
    pub glow: f64,
    pub chroma: f64,
    #[serde(rename = "dotChroma")]
    pub dot_chroma: f64,
    pub strength: f64,
    pub ink: f64,
    /// `uAudio`: loudness, bass swell, spike height, beat.
    pub audio: [f64; 4],
}

#[derive(Debug, Clone, Serialize)]
pub struct OrbFrameOut {
    pub state: OrbSimState,
    #[serde(rename = "fieldScale")]
    pub field_scale: f64,
    pub placement: Option<String>,
    #[serde(rename = "canvasTransform")]
    pub canvas_transform: Option<String>,
    #[serde(rename = "canvasOpacity")]
    pub canvas_opacity: Option<String>,
    #[serde(rename = "labelOpacity")]
    pub label_opacity: Option<String>,
    pub draw: Option<OrbDrawParams>,
}

/// What the music envelopes head for: loudness, bass, sparkle (highs weigh a little more than mids), beat.
fn music_goal(inp: &OrbFrameIn) -> [f64; 4] {
    let Some(a) = inp.audio.as_ref().and_then(serde_json::Value::as_array) else {
        return [0.0; 4];
    };
    let at = |i: usize| {
        a.get(i)
            .and_then(serde_json::Value::as_f64)
            .filter(|v| v.is_finite())
            .unwrap_or(0.0)
            .clamp(0.0, 1.0)
    };
    [at(0), at(1), at(2) * 0.45 + at(3) * 0.55, at(4)]
}

/// Envelopes jump up with the music and settle back slower, so the orb hits on the beat and does not flicker after it.
fn follow_music(music: &mut [f64; 4], goal: [f64; 4], dt: f64) {
    const RISE: [f64; 4] = [14.0, 18.0, 8.0, 12.0];
    const FALL: [f64; 4] = [3.5, 4.0, 3.0, 3.0];
    for i in 0..4 {
        let rate = if goal[i] > music[i] { RISE[i] } else { FALL[i] };
        music[i] += (goal[i] - music[i]) * (1.0 - (-dt * rate).exp());
        if music[i] < 0.0005 {
            music[i] = 0.0;
        }
    }
}

fn advance_state(
    st: &mut OrbSimState,
    dt: f64,
    inp: &OrbFrameIn,
    field_scale: f64,
    target_dot_chroma: f64,
) {
    if !inp.animate {
        st.energy = 0.0;
        st.hover_strength = 0.0;
        st.music = [0.0; 4];
        st.dot_chroma = target_dot_chroma;
        return;
    }
    let target_energy = if inp.active { 1.0 } else { 0.0 };
    st.energy += (target_energy - st.energy) * (1.0 - (-dt * 2.8).exp());
    follow_music(&mut st.music, music_goal(inp), dt);
    // louder music: the surface flows faster
    let speed = BASE_SPEED * (1.0 + 0.3 * st.energy + 1.6 * st.music[0]);
    st.time += dt * speed;
    st.rot_y += dt * 0.024 * speed;
    st.rot_x += (st.time * 0.12).sin() * dt * 0.007 * speed;
    st.pulse *= (-dt * 1.7).exp();
    if st.was_incognito.is_none() || dt == 0.0 {
        st.dot_chroma = target_dot_chroma;
    } else {
        st.dot_chroma += (target_dot_chroma - st.dot_chroma) * (1.0 - (-dt * 9.0).exp());
    }
    if let (Some(hx_px), Some(hy_px)) = (inp.hover_x, inp.hover_y) {
        let r_px = (ORB_R * inp.scale * field_scale).max(1.0);
        let nx = (hx_px - inp.x) / r_px;
        let ny = -(hy_px - inp.y) / r_px;
        let dist = nx.hypot(ny);
        let t = ((1.45 - dist) / 0.45).clamp(0.0, 1.0);
        let target_hover = t * t * (3.0 - 2.0 * t);
        if target_hover > 0.001 {
            let (tx, ty) = if dist > 1.0 {
                (nx / dist, ny / dist)
            } else {
                (nx, ny)
            };
            if st.hover_strength < 0.01 || dt == 0.0 {
                st.hover_pos = [tx, ty];
            } else {
                let k = 1.0 - (-dt * 18.0).exp();
                st.hover_pos[0] += (tx - st.hover_pos[0]) * k;
                st.hover_pos[1] += (ty - st.hover_pos[1]) * k;
            }
        }
        let rate = if target_hover > st.hover_strength { 14.0 } else { 7.5 };
        st.hover_strength += (target_hover - st.hover_strength) * (1.0 - (-dt * rate).exp());
    } else {
        st.hover_strength *= (-dt * 7.5).exp();
    }
    if st.hover_strength < 0.0005 {
        st.hover_strength = 0.0;
    }
    if let Some(was_active) = st.was
        && was_active != inp.active
        && dt != 0.0
    {
        st.pulse = st.pulse.max(if inp.active { 2.4 } else { 1.2 });
        st.ptr = [0.0, 0.0];
    }
    if let Some(was_incog) = st.was_incognito
        && was_incog != inp.incognito
        && dt != 0.0
    {
        st.pulse = st.pulse.max(if inp.incognito { 1.8 } else { 0.9 });
        st.ptr = [0.0, 0.0];
    }
    st.was = Some(inp.active);
    st.was_incognito = Some(inp.incognito);
}

fn build_draw_params(st: &OrbSimState, size: usize, inp: &OrbFrameIn) -> OrbDrawParams {
    let rot_z = if inp.animate {
        (st.time * 0.15).sin() * 0.022
    } else {
        0.0
    };
    let proj = make_perspective(FOV, 1.0, 0.1, 20.0);
    let mv_out = make_model_view(st.rot_x, st.rot_y, rot_z, CAM_DIST);
    let vx = st.ptr[0] * 0.75;
    let vy = st.ptr[1] * 0.75;
    let vl = (vx * vx + vy * vy + 1.0).sqrt();
    let (vdx, vdy, vdz) = (vx / vl, vy / vl, 1.0 / vl);
    let nm = &mv_out.nm;
    let pointer_dir = [
        nm[0] * vdx + nm[1] * vdy + nm[2] * vdz,
        nm[3] * vdx + nm[4] * vdy + nm[5] * vdz,
        nm[6] * vdx + nm[7] * vdy + nm[8] * vdz,
    ];
    let (hx, hy) = (st.hover_pos[0], st.hover_pos[1]);
    let hr2 = hx * hx + hy * hy;
    let (hvx, hvy, hvz) = if hr2 < 1.0 {
        (hx, hy, (1.0 - hr2).sqrt())
    } else {
        let inv = hr2.sqrt().max(1e-6);
        (hx / inv, hy / inv, 0.0)
    };
    let hover_dir = [
        nm[0] * hvx + nm[1] * hvy + nm[2] * hvz,
        nm[3] * hvx + nm[4] * hvy + nm[5] * hvz,
        nm[6] * hvx + nm[7] * hvy + nm[8] * hvz,
    ];
    let [loud, bass, sparkle, beat] = st.music;
    let morph = BASE_MORPH * (1.0 + 0.08 * st.energy + 0.35 * bass);
    let glow = if inp.light {
        0.3
    } else {
        BASE_GLOW + 0.3 * st.energy + 0.2 * st.pulse.min(1.5) + 0.25 * loud + 0.2 * beat
    };
    let chroma = if inp.light { 0.0 } else { BASE_CHROMA };
    OrbDrawParams {
        size,
        proj,
        mv: mv_out.mv,
        nm: mv_out.nm,
        pointer_dir,
        hover_dir,
        hover_strength: st.hover_strength,
        time: st.time,
        rot_x: st.rot_x,
        rot_y: st.rot_y,
        morph,
        dot_scale: BASE_DOT_SCALE,
        glow,
        chroma,
        dot_chroma: st.dot_chroma,
        strength: st.pulse.min(2.6),
        ink: if inp.light { 1.0 } else { 0.0 },
        audio: [loud, bass, sparkle, beat],
    }
}

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
pub fn step_frame(mut st: OrbSimState, inp: &OrbFrameIn) -> OrbFrameOut {
    let placement_str = format!(
        "translate3d({:.2}px,{:.2}px,0) scale({:.3}) translate(-50%,-50%)",
        inp.x, inp.y, inp.scale
    );
    let placement = if placement_str == st.style {
        None
    } else {
        st.style.clone_from(&placement_str);
        Some(placement_str)
    };

    let seed_scale = (inp.dot_radius / (ORB_R * inp.scale)).min(1.0);
    let field_scale = seed_scale + (1.0 - seed_scale) * inp.growth.max(0.0);
    let keyframe = format!("{field_scale:.4}|{:.4}", inp.expansion);
    let (canvas_transform, canvas_opacity, label_opacity) = if keyframe == st.grown {
        (None, None, None)
    } else {
        st.grown = keyframe;
        (
            Some(format!("scale({field_scale:.4})")),
            Some(format!("{:.3}", (inp.growth.max(0.0) / 0.12).min(1.0))),
            Some(format!("{:.3}", ((inp.expansion - 0.58) / 0.42).max(0.0))),
        )
    };

    let ratio = (inp.dpr * inp.scale.max(1.0)).min(2.0);
    let size = (SIZE * ((ratio * 4.0).round() / 4.0)).round().max(2.0) as usize;
    let target_dot_chroma = if inp.incognito {
        INCOGNITO_DOT_CHROMA
    } else {
        0.0
    };
    let key = format!(
        "{size}|{}|{}|{}|{}",
        inp.light, inp.active, inp.incognito, inp.animate
    );

    let hover_active = st.hover_strength > 0.005
        || matches!((inp.hover_x, inp.hover_y), (Some(hx), Some(hy)) if {
            let r_px = (ORB_R * inp.scale * field_scale).max(1.0);
            ((hx - inp.x) / r_px).hypot((hy - inp.y) / r_px) < 1.45
        });
    let music_on = inp.animate
        && (st.music.iter().any(|m| *m > 0.0) || music_goal(inp).iter().any(|m| *m > 0.0));
    let min_ms = if hover_active || music_on {
        14.0
    } else if inp.active || (target_dot_chroma - st.dot_chroma).abs() > 0.01 {
        33.0
    } else {
        41.0
    };
    let skip_draw =
        st.last != 0.0 && st.state_key == key && (!inp.animate || inp.now - st.last < min_ms);

    if skip_draw {
        return OrbFrameOut {
            state: st,
            field_scale,
            placement,
            canvas_transform,
            canvas_opacity,
            label_opacity,
            draw: None,
        };
    }

    let dt = if st.last == 0.0 {
        0.0
    } else {
        ((inp.now - st.last) / 1000.0).min(0.12)
    };
    st.state_key = key;
    st.last = inp.now;

    advance_state(&mut st, dt, inp, field_scale, target_dot_chroma);
    let draw = build_draw_params(&st, size, inp);

    OrbFrameOut {
        state: st,
        field_scale,
        placement,
        canvas_transform,
        canvas_opacity,
        label_opacity,
        draw: Some(draw),
    }
}

/// Project every second unit-sphere dot for the 2D canvas fallback, returning SVG-less `[x, y, level]` triples per depth bucket `1..=7`.
#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
pub fn project_2d(rot_x: f64, rot_y: f64) -> Vec<Vec<f64>> {
    let mut bins = vec![Vec::new(); 8];
    let (sx, cx) = rot_x.sin_cos();
    let (sy, cy) = rot_y.sin_cos();
    let r = RADIUS * 0.8;
    let stride = FACE_N + 1;
    let quarter_pi = PI * 0.25;
    let mut seen: HashSet<(i64, i64, i64)> = HashSet::with_capacity(6 * stride * stride);
    let mut dot_idx = 0usize;

    for &(normal, right, up) in &FACES {
        for iy in 0..=FACE_N {
            #[allow(clippy::cast_precision_loss)]
            let ty = (((iy as f64 / FACE_N as f64) * 2.0 - 1.0) * quarter_pi).tan();
            for ix in 0..=FACE_N {
                #[allow(clippy::cast_precision_loss)]
                let tx = (((ix as f64 / FACE_N as f64) * 2.0 - 1.0) * quarter_pi).tan();
                let px = normal[0] + tx * right[0] + ty * up[0];
                let py = normal[1] + tx * right[1] + ty * up[1];
                let pz = normal[2] + tx * right[2] + ty * up[2];
                let len = (px * px + py * py + pz * pz).sqrt();
                let ux = px / len;
                let uy = py / len;
                let uz = pz / len;
                let key = (
                    (ux * 10000.0).round() as i64,
                    (uy * 10000.0).round() as i64,
                    (uz * 10000.0).round() as i64,
                );
                if !seen.insert(key) {
                    continue;
                }
                if dot_idx % 2 == 0 {
                    let x1 = ux * cy + uz * sy;
                    let z1 = -ux * sy + uz * cy;
                    let y1 = uy * cx - z1 * sx;
                    let z2 = uy * sx + z1 * cx;
                    let depth = ((z2 + 0.3) / 1.3).max(0.0);
                    let level = ((0.15 + 0.85 * depth) * 7.0).round().clamp(0.0, 7.0) as usize;
                    if level > 0 {
                        bins[level].push((x1 * r * 100.0).round() / 100.0);
                        bins[level].push((y1 * r * 100.0).round() / 100.0);
                    }
                }
                dot_idx += 1;
            }
        }
    }
    bins
}

const NOISE_AND_DEFORM_GLSL: &str = r"
    vec4 permute(vec4 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
    vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

    float snoise(vec3 v) {
      const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
      const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

      vec3 i  = floor(v + dot(v, C.yyy));
      vec3 x0 = v - i + dot(i, C.xxx);

      vec3 g = step(x0.yzx, x0.xyz);
      vec3 l = 1.0 - g;
      vec3 i1 = min(g.xyz, l.zxy);
      vec3 i2 = max(g.xyz, l.zxy);

      vec3 x1 = x0 - i1 + C.xxx;
      vec3 x2 = x0 - i2 + C.yyy;
      vec3 x3 = x0 - D.yyy;

      i = mod(i, 289.0);
      vec4 p = permute(permute(permute(
                i.z + vec4(0.0, i1.z, i2.z, 1.0))
              + i.y + vec4(0.0, i1.y, i2.y, 1.0))
              + i.x + vec4(0.0, i1.x, i2.x, 1.0));

      float n_ = 1.0 / 7.0;
      vec3 ns = n_ * D.wyz - D.xzx;

      vec4 j = p - 49.0 * floor(p * ns.z * ns.z);

      vec4 x_ = floor(j * ns.z);
      vec4 y_ = floor(j - 7.0 * x_);

      vec4 x = x_ * ns.x + ns.yyyy;
      vec4 y = y_ * ns.x + ns.yyyy;
      vec4 h = 1.0 - abs(x) - abs(y);

      vec4 b0 = vec4(x.xy, y.xy);
      vec4 b1 = vec4(x.zw, y.zw);

      vec4 s0 = floor(b0) * 2.0 + 1.0;
      vec4 s1 = floor(b1) * 2.0 + 1.0;
      vec4 sh = -step(h, vec4(0.0));

      vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
      vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

      vec3 p0 = vec3(a0.xy, h.x);
      vec3 p1 = vec3(a0.zw, h.y);
      vec3 p2 = vec3(a1.xy, h.z);
      vec3 p3 = vec3(a1.zw, h.w);

      vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
      p0 *= norm.x;
      p1 *= norm.y;
      p2 *= norm.z;
      p3 *= norm.w;

      vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
      m = m * m;
      return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
    }

    void deformOrb(
      vec3 unitDir,
      float time,
      float morphAmp,
      vec3 pointerDir,
      float pointerStrength,
      vec4 audio,
      out vec3 outPos,
      out float outDisp
    ) {
      float t = time;
      float breath = 1.0 + 0.009 * sin(t * 0.28);
      vec3 pWarp = unitDir * 0.62 + vec3(1.4, -0.7, 2.0);
      vec3 warp = vec3(
        snoise(pWarp + vec3(t * 0.042, -t * 0.030, t * 0.034)),
        snoise(pWarp + vec3(4.8 - t * 0.033, t * 0.039, 1.2 + t * 0.026)),
        snoise(pWarp + vec3(-2.3 + t * 0.028, 3.1 + t * 0.035, -t * 0.041))
      );
      float n1 = snoise(unitDir * 0.74 + warp * 0.23 + vec3(t * 0.040, -t * 0.029, t * 0.035));
      float n2 = snoise(unitDir * 1.24 - warp * 0.15 + vec3(-t * 0.046, t * 0.038, -t * 0.031));
      float disp = (n1 * 0.325 + n2 * 0.060) * morphAmp;
      float ptrDot = max(0.0, dot(unitDir, pointerDir));
      float ptrRipple = pow(ptrDot, 4.0) * 0.045 * pointerStrength;
      disp += ptrRipple;
      // music (uAudio: loudness, bass, sparkle, beat): bass swells the whole sphere, highs and beats raise a few broad lobes.
      // One broad, smooth wave over the whole surface (no threshold, so no flat base and no crease where a lobe starts); an
      // S-curve keeps both crests and valleys round, and the offset leans it outward while the orb keeps its overall size.
      if (audio.y + audio.z + audio.w > 0.001) {
        float lobeN = snoise(unitDir * 0.95 + warp * 0.1 + vec3(t * 0.30, -t * 0.26, t * 0.28));
        float lobe = smoothstep(0.0, 1.0, lobeN * 0.5 + 0.5);
        disp += audio.y * 0.05 + (lobe - 0.42) * (audio.z * 0.55 + audio.w * 0.45);
      }
      float radius = breath + disp;
      vec3 tangentFlow = (warp - dot(warp, unitDir) * unitDir) * (0.088 * morphAmp);
      outPos = unitDir * radius + tangentFlow;
      outDisp = disp;
    }
";

const OCCLUDER_FS: &str = r"#version 300 es
    precision highp float;
    out vec4 fragColor;
    void main() {
      fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    }
";

const DOT_FS: &str = r"#version 300 es
    precision highp float;
    in vec3 vColor;
    in float vAlpha;
    in float vDotExpand;
    uniform int uPass;
    uniform float uDotChroma;
    out vec4 fragColor;

    void main() {
      vec2 p = (gl_PointCoord * 2.0 - 1.0) * vDotExpand;
      float shift = 0.58 * clamp(uDotChroma, 0.0, 1.5);
      float rB = length(p - vec2(-shift, 0.0));
      float rG = length(p);
      float rR = length(p - vec2(shift, 0.0));

      if (uPass == 0) {
        if (vAlpha < 0.04) discard;
        if (shift < 0.001) {
          if (rG > 0.72) discard;
          float coreLift = 1.0 + 0.10 * (1.0 - rG * rG);
          fragColor = vec4(vColor * coreLift, vAlpha);
          return;
        }
        float cR = 1.0 - smoothstep(0.56, 0.78, rR);
        float cG = 1.0 - smoothstep(0.56, 0.78, rG);
        float cB = 1.0 - smoothstep(0.56, 0.78, rB);
        float m = max(cR, max(cG, cB));
        if (m < 0.02) discard;
        float coreLift = 1.0 + 0.10 * (1.0 - min(1.0, rG * rG));
        fragColor = vec4(vColor * (vec3(cR, cG, cB) / m) * coreLift, m * vAlpha);
      } else {
        if (shift < 0.001) {
          if (rG > 1.0) discard;
          float aa = 1.0 - smoothstep(0.55, 1.0, rG);
          float alpha = aa * vAlpha;
          if (alpha < 0.01) discard;
          fragColor = vec4(vColor * alpha, alpha);
          return;
        }
        float aaR = (1.0 - smoothstep(0.52, 1.0, rR)) * vAlpha;
        float aaG = (1.0 - smoothstep(0.52, 1.0, rG)) * vAlpha;
        float aaB = (1.0 - smoothstep(0.52, 1.0, rB)) * vAlpha;
        float alpha = max(aaR, max(aaG, aaB));
        if (alpha < 0.01) discard;
        fragColor = vec4(vColor * vec3(aaR, aaG, aaB), alpha);
      }
    }
";

const QUAD_VS: &str = r"#version 300 es
    precision highp float;
    const vec2 POS[3] = vec2[3](
      vec2(-1.0, -1.0),
      vec2( 3.0, -1.0),
      vec2(-1.0,  3.0)
    );
    out vec2 vUv;
    void main() {
      vec2 p = POS[gl_VertexID];
      vUv = p * 0.5 + 0.5;
      gl_Position = vec4(p, 0.0, 1.0);
    }
";

const BRIGHT_FS: &str = r"#version 300 es
    precision highp float;
    in vec2 vUv;
    uniform sampler2D uTex;
    out vec4 fragColor;
    void main() {
      vec3 col = texture(uTex, vUv).rgb;
      float lum = max(col.r, max(col.g, col.b));
      float soft = smoothstep(0.28, 1.08, lum);
      vec3 rich = pow(max(col, 0.0), vec3(1.18));
      fragColor = vec4(rich * (0.12 + 0.88 * soft), 1.0);
    }
";

const BLUR_FS: &str = r"#version 300 es
    precision highp float;
    in vec2 vUv;
    uniform sampler2D uTex;
    uniform vec2 uDir;
    out vec4 fragColor;
    void main() {
      const float w0 = 0.19648255;
      const float w1 = 0.29690696;
      const float w2 = 0.09447039;
      const float w3 = 0.01038136;
      vec3 sum = texture(uTex, vUv).rgb * w0;
      sum += texture(uTex, vUv + uDir * 1.4117647).rgb * w1;
      sum += texture(uTex, vUv - uDir * 1.4117647).rgb * w1;
      sum += texture(uTex, vUv + uDir * 3.2941176).rgb * w2;
      sum += texture(uTex, vUv - uDir * 3.2941176).rgb * w2;
      sum += texture(uTex, vUv + uDir * 5.1764706).rgb * w3;
      sum += texture(uTex, vUv - uDir * 5.1764706).rgb * w3;
      fragColor = vec4(sum, 1.0);
    }
";

const COMPOSITE_FS: &str = r"#version 300 es
    precision highp float;
    in vec2 vUv;
    uniform sampler2D uScene;
    uniform sampler2D uBloomTight;
    uniform sampler2D uBloomMid;
    uniform sampler2D uBloomWide;
    uniform float uGlowStrength;
    uniform float uChromaStrength;
    uniform float uInk;
    out vec4 fragColor;

    void main() {
      vec2 fromCenter = vUv - 0.5;
      float r2 = dot(fromCenter, fromCenter);
      vec2 caOffset = fromCenter * (0.0024 + 0.011 * r2) * uChromaStrength;

      vec2 uvR = clamp(vUv + caOffset, 0.0, 1.0);
      vec2 uvG = vUv;
      vec2 uvB = clamp(vUv - caOffset, 0.0, 1.0);

      vec3 sharp = vec3(texture(uScene, uvR).r, texture(uScene, uvG).g, texture(uScene, uvB).b);
      vec3 bTight = vec3(texture(uBloomTight, uvR).r, texture(uBloomTight, uvG).g, texture(uBloomTight, uvB).b);
      vec3 bMid = vec3(texture(uBloomMid, clamp(vUv + caOffset * 1.25, 0.0, 1.0)).r, texture(uBloomMid, uvG).g, texture(uBloomMid, clamp(vUv - caOffset * 1.25, 0.0, 1.0)).b);
      vec3 bWide = vec3(texture(uBloomWide, clamp(vUv + caOffset * 1.45, 0.0, 1.0)).r, texture(uBloomWide, uvG).g, texture(uBloomWide, clamp(vUv - caOffset * 1.45, 0.0, 1.0)).b);

      vec3 bloom = (bTight * 0.28 + bMid * 0.36 + bWide * 0.42) * uGlowStrength;
      vec3 col = sharp + bloom;
      float peak = max(col.r, max(col.g, col.b));
      float scale = peak > 0.0001 ? (peak / (1.0 + peak * 0.24)) / peak : 1.0;
      vec3 mapped = clamp(col * scale, 0.0, 1.0);

      float a = max(mapped.r, max(mapped.g, mapped.b));
      if (uInk > 0.5) {
        float core = min(mapped.r, min(mapped.g, mapped.b));
        vec3 inkCol = vec3(0.045, 0.06, 0.1) * core
          + vec3(0.96, 0.16, 0.18) * max(0.0, mapped.r - core)
          + vec3(0.12, 0.36, 1.0) * max(0.0, mapped.b - core);
        fragColor = vec4(min(inkCol, vec3(a)), a);
      } else {
        fragColor = vec4(mapped, a);
      }
    }
";

const OCCLUDER_VS_TEMPLATE: &str = r"#version 300 es
    precision highp float;
    layout(location = 0) in vec3 aUnitPos;
    uniform mat4 uProjection;
    uniform mat4 uModelView;
    uniform float uTime;
    uniform float uMorphAmp;
    uniform vec3 uPointerDir;
    uniform float uPointerStrength;
    uniform vec4 uAudio;
    __NOISE__
    void main() {
      vec3 pos; float disp;
      deformOrb(aUnitPos, uTime, uMorphAmp, uPointerDir, uPointerStrength, uAudio, pos, disp);
      vec3 up = abs(aUnitPos.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
      vec3 T = normalize(cross(up, aUnitPos));
      vec3 B = cross(aUnitPos, T);
      float eps = 0.022;
      vec3 posT, posB; float dT, dB;
      deformOrb(normalize(aUnitPos + T * eps), uTime, uMorphAmp, uPointerDir, uPointerStrength, uAudio, posT, dT);
      deformOrb(normalize(aUnitPos + B * eps), uTime, uMorphAmp, uPointerDir, uPointerStrength, uAudio, posB, dB);
      vec3 normal = normalize(cross(posT - pos, posB - pos));
      if (dot(normal, aUnitPos) < 0.0) normal = -normal;
      vec3 insetPos = pos - normal * 0.020;
      gl_Position = uProjection * uModelView * vec4(insetPos, 1.0);
    }";

const DOT_VS_TEMPLATE: &str = r"#version 300 es
    precision highp float;
    layout(location = 0) in vec3 aUnitPos;
    uniform mat4 uProjection;
    uniform mat4 uModelView;
    uniform mat3 uNormalMatrix;
    uniform float uTime;
    uniform float uMorphAmp;
    uniform float uDotScale;
    uniform float uViewportHeight;
    uniform vec3 uPointerDir;
    uniform float uPointerStrength;
    uniform vec4 uAudio;
    uniform float uDotChroma;
    uniform vec3 uHoverDir;
    uniform float uHoverStrength;
    out vec3 vColor;
    out float vAlpha;
    out float vDotExpand;
    __NOISE__
    void main() {
      vec3 pos; float disp;
      deformOrb(aUnitPos, uTime, uMorphAmp, uPointerDir, uPointerStrength, uAudio, pos, disp);
      vec3 up = abs(aUnitPos.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
      vec3 T = normalize(cross(up, aUnitPos));
      vec3 B = cross(aUnitPos, T);
      float eps = 0.02;
      vec3 posT, posB; float dT, dB;
      deformOrb(normalize(aUnitPos + T * eps), uTime, uMorphAmp, uPointerDir, uPointerStrength, uAudio, posT, dT);
      deformOrb(normalize(aUnitPos + B * eps), uTime, uMorphAmp, uPointerDir, uPointerStrength, uAudio, posB, dB);
      vec3 dP_T = posT - pos; vec3 dP_B = posB - pos;
      vec3 crossTB = cross(dP_T, dP_B);
      float areaStretch = length(crossTB) / (eps * eps);
      float linearStretch = sqrt(max(areaStretch, 0.05));
      vec3 objNormal = normalize(crossTB);
      if (dot(objNormal, aUnitPos) < 0.0) objNormal = -objNormal;
      if (uHoverStrength > 0.001) {
        float hDot = dot(aUnitPos, uHoverDir);
        float hFront = smoothstep(0.0, 0.25, hDot);
        float hDist2 = max(0.0, 1.0 - hDot);
        float hFalloff = exp(-hDist2 * 16.0) * hFront;
        vec3 hAway = aUnitPos - uHoverDir * hDot;
        float hAwayLen = length(hAway);
        if (hAwayLen > 0.0001) {
          vec3 hDir = hAway / hAwayLen;
          vec3 hTangent = hDir - dot(hDir, objNormal) * objNormal;
          float hTanLen = length(hTangent);
          if (hTanLen > 0.0001) {
            hTangent /= hTanLen;
            float hPush = 0.13 * hFalloff * smoothstep(0.0, 0.03, hAwayLen) * uHoverStrength;
            pos += hTangent * hPush + objNormal * (0.015 * hFalloff * uHoverStrength);
          }
        }
      }
      vec4 mvPos = uModelView * vec4(pos, 1.0);
      vec3 viewPos = mvPos.xyz;
      vec3 orbCenterView = (uModelView * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      vec3 relView = viewPos - orbCenterView;
      vec3 viewNormal = normalize(uNormalMatrix * objNormal);
      vec3 viewDir = normalize(-viewPos);
      float ndotv = clamp(abs(dot(viewNormal, viewDir)), 0.0, 1.0);
      float fresnel = 1.0 - ndotv;
      vec3 colDarkGrey = vec3(0.40, 0.40, 0.40);
      vec3 colMidGrey = vec3(0.72, 0.72, 0.72);
      vec3 colPureWhite = vec3(0.99, 0.99, 0.99);
      vec3 lightDir = normalize(vec3(0.35 + 0.25 * cos(uTime * 0.14), 0.48 + 0.20 * sin(uTime * 0.11), 0.78));
      float diffuse = clamp(dot(viewNormal, lightDir) * 0.5 + 0.5, 0.0, 1.0);
      float waveTint = smoothstep(-0.28, 0.32, disp);
      float tone = clamp(diffuse * 0.58 + waveTint * 0.42, 0.0, 1.0);
      vec3 baseColor = mix(colDarkGrey, colMidGrey, smoothstep(0.0, 0.55, tone));
      baseColor = mix(baseColor, colPureWhite, smoothstep(0.42, 0.96, tone));
      float frontBias = smoothstep(-0.45, 0.52, relView.z);
      float ridgeLift = pow(fresnel, 2.0) * frontBias;
      vec3 color = mix(baseColor, colPureWhite, ridgeLift * 0.62);
      float depthFade = pow(smoothstep(-1.12, 0.28, relView.z), 1.25);
      float hdrEmission = 0.74 + 0.20 * waveTint + 0.32 * ridgeLift;
      color *= mix(0.14, 1.04, depthFade) * hdrEmission;
      vColor = color;
      vAlpha = smoothstep(-1.20, -0.26, relView.z);
      gl_Position = uProjection * mvPos;
      float basePt = uViewportHeight * 0.0072 * uDotScale;
      float distScale = 4.35 / max(1.2, -mvPos.z);
      float depthSize = mix(0.66, 1.00, smoothstep(-1.05, 0.65, relView.z));
      float stretchScale = clamp(pow(1.0 / max(linearStretch, 0.55), 1.15), 0.36, 1.10);
      float ptExpand = 1.0 + 1.05 * clamp(uDotChroma, 0.0, 1.5);
      vDotExpand = ptExpand;
      gl_PointSize = clamp(basePt * distScale * depthSize * stretchScale * ptExpand, 1.3, 30.0);
    }";

#[must_use]
pub fn shaders() -> serde_json::Value {
    serde_json::json!({
        "occluderVs": OCCLUDER_VS_TEMPLATE.replace("__NOISE__", NOISE_AND_DEFORM_GLSL),
        "occluderFs": OCCLUDER_FS,
        "dotVs": DOT_VS_TEMPLATE.replace("__NOISE__", NOISE_AND_DEFORM_GLSL),
        "dotFs": DOT_FS,
        "quadVs": QUAD_VS,
        "brightFs": BRIGHT_FS,
        "blurFs": BLUR_FS,
        "compositeFs": COMPOSITE_FS,
    })
}

#[must_use]
pub fn gl_plan() -> serde_json::Value {
    serde_json::json!({
        "shaders": shaders(),
        "tiers": [0.5_f64, 0.25, 0.125],
        "blurPasses": [
            [0, 0, 1.15_f64],
            [0, 1, 1.45],
            [1, 1, 1.85],
            [1, 2, 1.65],
            [2, 2, 2.25],
        ],
        "uniforms": {
            "occ": ["projection", "modelView", "time", "morphAmp", "pointerDir", "pointerStrength", "audio"],
            "dot": ["projection", "modelView", "normalMatrix", "time", "morphAmp", "dotScale", "viewportHeight", "pointerDir", "pointerStrength", "dotChroma", "hoverDir", "hoverStrength", "pass", "audio"],
            "bright": ["tex"],
            "blur": ["tex", "dir"],
            "comp": ["scene", "bloomTight", "bloomMid", "bloomWide", "glowStrength", "chromaStrength", "ink"],
        }
    })
}

#[must_use]
pub fn paint2d_plan(rot_x: f64, rot_y: f64, dot_chroma: f64, ink: bool) -> serde_json::Value {
    let bins = project_2d(rot_x, rot_y);
    let mut shifts: Vec<serde_json::Value> = Vec::new();
    if dot_chroma > 0.05 {
        let shift = (dot_chroma * 1.6).min(2.2);
        let c1 = if ink { "rgba(28,88,255,0.45)" } else { "rgba(56,145,255,0.55)" };
        let c2 = if ink { "rgba(240,42,48,0.45)" } else { "rgba(255,68,72,0.55)" };
        shifts.push(serde_json::json!({ "dx": -shift, "color": c1 }));
        shifts.push(serde_json::json!({ "dx": shift, "color": c2 }));
    }
    let colors: Vec<String> = (0..bins.len())
        .map(|lvl| {
            #[allow(clippy::cast_precision_loss)]
            let lf = lvl as f64 / 7.0;
            if ink {
                format!("rgba(12,15,26,{:.3})", lf * 0.7)
            } else {
                format!("rgba(235,240,255,{:.3})", lf * 0.6)
            }
        })
        .collect();
    serde_json::json!({
        "op": if ink { "source-over" } else { "lighter" },
        "bins": bins,
        "shifts": shifts,
        "colors": colors,
    })
}
