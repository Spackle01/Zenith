//! Pure safe Rust UI engine, stylesheet/template store, Markdown/Obsidian renderer,
//! WebGL `AgentOrb` simulation/shaders, and studio/panel view generators for Zenith's renderer.

pub mod app_view;
pub mod brain;
pub mod css;
pub mod design_studio_view;
pub mod html;
pub mod managers_view;
pub mod md;
pub mod melt;
pub mod news_view;
pub mod note_view;
pub mod orb;
pub mod panels;
pub mod registry;
pub mod secrets;
pub mod transcript;

use serde_json::{Value, json};

fn dispatch_orb(op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "ui.orb.geometry" => serde_json::to_value(orb::geometry_b64()).map_err(|e| e.to_string()),
        "ui.orb.shaders" => Ok(orb::shaders()),
        "ui.orb.gl_plan" => Ok(orb::gl_plan()),
        "ui.orb.paint2d" => {
            let rx = p.get("rx").and_then(Value::as_f64).unwrap_or(0.0);
            let ry = p.get("ry").and_then(Value::as_f64).unwrap_or(0.0);
            let dot_chroma = p.get("dotChroma").and_then(Value::as_f64).unwrap_or(0.0);
            let ink = p.get("ink").and_then(Value::as_bool).unwrap_or(false);
            Ok(orb::paint2d_plan(rx, ry, dot_chroma, ink))
        }
        "ui.orb.perspective" => {
            let fov = p.get("fov").and_then(Value::as_f64).unwrap_or(orb::FOV);
            let aspect = p.get("aspect").and_then(Value::as_f64).unwrap_or(1.0);
            let near = p.get("near").and_then(Value::as_f64).unwrap_or(0.1);
            let far = p.get("far").and_then(Value::as_f64).unwrap_or(20.0);
            Ok(json!(orb::make_perspective(fov, aspect, near, far)))
        }
        "ui.orb.model_view" => {
            let rx = p.get("rx").and_then(Value::as_f64).unwrap_or(0.0);
            let ry = p.get("ry").and_then(Value::as_f64).unwrap_or(0.0);
            let rz = p.get("rz").and_then(Value::as_f64).unwrap_or(0.0);
            let dist = p
                .get("dist")
                .and_then(Value::as_f64)
                .unwrap_or(orb::CAM_DIST);
            serde_json::to_value(orb::make_model_view(rx, ry, rz, dist)).map_err(|e| e.to_string())
        }
        "ui.orb.frame" => {
            let st: orb::OrbSimState =
                serde_json::from_value(p.get("state").cloned().unwrap_or(Value::Null))
                    .map_err(|e| e.to_string())?;
            let inp: orb::OrbFrameIn =
                serde_json::from_value(p.get("input").cloned().unwrap_or(Value::Null))
                    .map_err(|e| e.to_string())?;
            serde_json::to_value(orb::step_frame(st, &inp)).map_err(|e| e.to_string())
        }
        "ui.orb.dots2d" => {
            let rx = p.get("rx").and_then(Value::as_f64).unwrap_or(0.0);
            let ry = p.get("ry").and_then(Value::as_f64).unwrap_or(0.0);
            Ok(json!(orb::project_2d(rx, ry)))
        }
        _ => Err(format!("unknown ui op: {op}")),
    }
}

fn dispatch_md(op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "ui.md.render" | "ui.md.inline" => {
            let src = p.get("src").and_then(Value::as_str).unwrap_or("");
            let ctx = md::InlineCtx {
                workspace: p.get("ws").and_then(Value::as_str).unwrap_or(""),
                wiki: p.get("wiki").and_then(Value::as_bool).unwrap_or(false),
                obs: p.get("obs").and_then(Value::as_bool).unwrap_or(false),
            };
            Ok(json!(if op == "ui.md.render" { md::render(src, ctx) } else { md::inline_html(src, ctx) }))
        }
        "ui.md.split" => Ok(serde_json::to_value(md::split(p.get("src").and_then(Value::as_str).unwrap_or(""), p.get("obs").and_then(Value::as_bool).unwrap_or(false))).map_err(|e| e.to_string())?),
        "ui.md.diagram" => {
            let kind = p.get("kind").and_then(Value::as_str).unwrap_or("");
            let src = p.get("src").and_then(Value::as_str).unwrap_or("");
            let avail = p.get("avail").and_then(Value::as_f64).unwrap_or(320.0);
            let uid = p.get("uid").and_then(Value::as_u64).unwrap_or(1);
            Ok(serde_json::to_value(md::diagram(kind, src, avail, uid)).map_err(|e| e.to_string())?)
        }
        "ui.md.svg_data_uri" => Ok(json!(md::svg_data_uri(p.get("raw").and_then(Value::as_str).unwrap_or("")))),
        _ => Err(format!("Unknown md op: {op}")),
    }
}

/// Route JSON RPC calls from `dom.js` (`ZWASM`) into pure safe Rust UI functions.
pub fn dispatch(op: &str, p: &Value) -> Result<Value, String> {
    if op.starts_with("ui.orb.") {
        return dispatch_orb(op, p);
    }
    if op.starts_with("ui.md.") {
        return dispatch_md(op, p);
    }
    if op.starts_with("ui.panel.") {
        return panels::dispatch(op, p);
    }
    if op.starts_with("ui.note.") {
        return note_view::dispatch(op, p);
    }
    if op.starts_with("ui.news.") {
        return news_view::dispatch(op, p);
    }
    if op.starts_with("ui.ds.") {
        return design_studio_view::dispatch(op, p);
    }
    if op.starts_with("ui.mgr.") {
        return managers_view::dispatch(op, p);
    }
    if op.starts_with("ui.brain.") {
        return brain::dispatch(op, p);
    }
    if op.starts_with("ui.app.") {
        return app_view::dispatch(op, p);
    }
    match op {
        "ui.css.page" => {
            let page = p.get("page").and_then(Value::as_str).unwrap_or("index");
            Ok(json!(css::for_page(page)))
        }
        "ui.html.body" => {
            let page = p.get("page").and_then(Value::as_str).unwrap_or("index");
            Ok(json!(html::body_for_page(page)))
        }
        "ui.studios.list" => Ok(serde_json::to_value(registry::list()).map_err(|e| e.to_string())?),
        "ui.studios.get" => {
            let id = p.get("id").and_then(Value::as_str).unwrap_or("base");
            Ok(serde_json::to_value(registry::get(id)).map_err(|e| e.to_string())?)
        }
        "ui.studios.capabilities" => {
            let id = p.get("id").and_then(Value::as_str).unwrap_or("base");
            Ok(serde_json::to_value(registry::get(id).capabilities).map_err(|e| e.to_string())?)
        }
        "ui.secrets.find" => {
            let text = p.get("text").and_then(Value::as_str).unwrap_or("");
            Ok(serde_json::to_value(secrets::find(text)).map_err(|e| e.to_string())?)
        }
        "ui.secrets.hide" => {
            let secret = p.get("secret").and_then(Value::as_str).unwrap_or("");
            Ok(json!(secrets::hide(secret)))
        }
        "ui.secrets.mask" => {
            let text = p.get("text").and_then(Value::as_str).unwrap_or("");
            Ok(json!(secrets::mask(text)))
        }
        "ui.transcript.to_markdown" => {
            let messages = p
                .get("messages")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice);
            let opts = p.get("opts").unwrap_or(&Value::Null);
            Ok(json!(transcript::to_markdown(messages, opts)))
        }

        "ui.melt.frame" => {
            let sec = p.get("t").and_then(Value::as_f64).unwrap_or(0.0);
            let cx = p.get("cx").and_then(Value::as_f64).unwrap_or(40.0);
            let cy = p.get("cy").and_then(Value::as_f64).unwrap_or(40.0);
            Ok(serde_json::to_value(melt::frame(sec, cx, cy)).map_err(|e| e.to_string())?)
        }
        _ => Err(format!("Unknown zenith-ui op: {op}")),
    }
}
