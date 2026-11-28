//! Pure renderer state machines and physics helpers for `app.js` (`ui.app.state.*`).

use serde_json::{Value, json};
use std::fmt::Write as _;

const ARROW_UP: [f64; 14] = [
    12.0, 4.5, 18.5, 11.0, 14.25, 11.0, 14.25, 19.5, 9.75, 19.5, 9.75, 11.0, 5.5, 11.0,
];
const SQUARE: [f64; 14] = [
    12.0, 6.0, 18.0, 6.0, 18.0, 12.0, 18.0, 18.0, 6.0, 18.0, 6.0, 12.0, 6.0, 6.0,
];
const EFFORTS: [&str; 5] = ["Low", "Medium", "High", "Extra", "Max"];

fn f64_arg(p: &Value, k: &str, dflt: f64) -> f64 {
    p.get(k).and_then(Value::as_f64).filter(|v| v.is_finite()).unwrap_or(dflt)
}

fn str_arg<'a>(p: &'a Value, k: &str) -> &'a str {
    p.get(k).and_then(Value::as_str).unwrap_or("")
}

fn bool_arg(p: &Value, k: &str) -> bool {
    p.get(k).and_then(Value::as_bool).unwrap_or(false)
}

fn smoothstep(a: f64, b: f64, v: f64) -> f64 {
    ((v - a) / (b - a)).clamp(0.0, 1.0)
}

/// Advance the Agent Orb transition spring-damper physics (`app.js` `frame()`).
#[must_use]
pub fn orb_transition_step(p: &Value) -> Value {
    let dt = f64_arg(p, "dt", 0.016).clamp(0.0, 0.05);
    let solo = bool_arg(p, "solo");
    let brain = bool_arg(p, "brain");
    let stage_view = str_arg(p, "stageView");
    let orb_moving = bool_arg(p, "orbMoving");
    let view = if brain {
        "brain"
    } else if solo {
        "agent"
    } else {
        "swarm"
    };
    let changed = view != stage_view;
    let target = if solo { 1.0 } else { 0.0 };
    let previous = f64_arg(p, "orbProgress", 0.0);
    let mut progress = previous;
    let mut growth = f64_arg(p, "orbGrowth", 0.0);
    let mut speed = f64_arg(p, "orbSpeed", 0.0);

    if stage_view.is_empty() || brain || stage_view == "brain" || !orb_moving {
        progress = target;
        growth = target;
        speed = 0.0;
    } else if !changed {
        let dir = if solo { 1.0 } else { -1.0 };
        progress = (progress + dir * dt / 1.3).clamp(0.0, 1.0);
        let w = if solo { 7.2 } else { 7.5 };
        let z = if solo { 0.5 } else { 1.0 };
        let mut left = dt;
        while left > 0.0 {
            let h = left.min(0.004);
            speed += (w * w * (target - growth) - 2.0 * z * w * speed) * h;
            growth += speed * h;
            left -= 0.004;
        }
        if (target - growth).abs() < 0.0006 && speed.abs() < 0.004 {
            growth = target;
            speed = 0.0;
        }
    }

    let expansion = progress.powi(3) * (progress * (progress * 6.0 - 15.0) + 10.0);
    let transitioning = (progress - target).abs() > f64::EPSILON
        || (progress - previous).abs() > f64::EPSILON
        || (growth - target).abs() > f64::EPSILON;
    let only_orb = solo && (progress - 1.0).abs() <= f64::EPSILON;
    let show_orb = solo || progress > 0.0;
    let opacity = 1.0 - smoothstep(0.05, 0.75, growth.clamp(0.0, 1.0));
    let mix_changed = changed || (progress - previous).abs() > f64::EPSILON;

    json!({
        "view": view,
        "changed": changed,
        "orbProgress": progress,
        "orbGrowth": growth,
        "orbSpeed": speed,
        "expansion": expansion,
        "transitioning": transitioning,
        "onlyOrb": only_orb,
        "showOrb": show_orb,
        "opacity": opacity,
        "mixChanged": mix_changed,
        "orbMix": format!("{:.3}%", expansion * 100.0),
    })
}

/// Compute SVG send/stop morph path and transform (`app.js` `applyGlyph`).
#[must_use]
pub fn morph_glyph(progress: f64, dir: f64, reduce: bool) -> Value {
    let mut path = String::with_capacity(128);
    let mut idx = 0;
    while idx < ARROW_UP.len() {
        let px = ARROW_UP[idx] + (SQUARE[idx] - ARROW_UP[idx]) * progress;
        let py = ARROW_UP[idx + 1] + (SQUARE[idx + 1] - ARROW_UP[idx + 1]) * progress;
        let cmd = if idx == 0 { 'M' } else { 'L' };
        let _ = write!(path, "{cmd}{px:.2} {py:.2}");
        idx += 2;
    }
    path.push('Z');
    let goo = if reduce {
        0.0
    } else {
        (progress * std::f64::consts::PI).sin()
    };
    let transform = if goo.abs() > f64::EPSILON {
        let sx = 1.0 - 0.12 * goo;
        format!("rotate({}deg) scale({sx}, {})", dir * 8.0 * goo, 1.0 / sx)
    } else {
        String::new()
    };
    json!({ "d": path, "transform": transform })
}

/// Evaluate cubic-bezier easing `(x1, y1, x2, y2)` at `t`.
#[must_use]
pub fn cubic_bezier(x1: f64, y1: f64, x2: f64, y2: f64, t: f64) -> f64 {
    let mut s = t.clamp(0.0, 1.0);
    for _ in 0..8 {
        let u = 1.0 - s;
        let x = 3.0 * u * u * s * x1 + 3.0 * u * s * s * x2 + s * s * s - t;
        let dx = 3.0 * u * u * x1 + 6.0 * u * s * (x2 - x1) + 3.0 * s * s * (1.0 - x2);
        if dx.abs() < 1e-6 {
            break;
        }
        s = (s - x / dx).clamp(0.0, 1.0);
    }
    let u = 1.0 - s;
    3.0 * u * u * s * y1 + 3.0 * u * s * s * y2 + s * s * s
}

/// Decide how `PB.send()` should handle the current composer input and attachments.
#[must_use]
pub fn pb_send_plan(p: &Value) -> Value {
    let raw = str_arg(p, "value");
    let typed = raw.trim();
    let busy = bool_arg(p, "busy");
    let adding = bool_arg(p, "adding");
    let attachments = p
        .get("attachments")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let can_send = !typed.is_empty() || !attachments.is_empty();
    let lower = typed.to_ascii_lowercase();
    let stopping = lower == "/stop"
        || (lower.starts_with("/loop") && lower[5..].trim() == "stop")
        || (lower.starts_with("/goal") && lower[5..].trim() == "stop");

    if busy && !stopping {
        if !typed.is_empty() && !typed.starts_with('/') {
            return json!({ "action": "note", "text": typed });
        }
        return json!({ "action": "noop" });
    }
    if !can_send || adding {
        return json!({ "action": "noop" });
    }
    let only_images = !attachments.is_empty()
        && attachments
            .iter()
            .all(|f| f.get("image").and_then(Value::as_bool) == Some(true));
    let text = if !typed.is_empty() {
        typed.to_string()
    } else if attachments.len() > 1 {
        if only_images {
            "Look at the attached pictures.".to_string()
        } else {
            "See the attached files.".to_string()
        }
    } else if only_images {
        "Look at the attached picture.".to_string()
    } else {
        "See the attached file.".to_string()
    };
    let effort_idx = usize::try_from(p.get("effortIndex").and_then(Value::as_u64).unwrap_or(2))
        .unwrap_or(2)
        .min(EFFORTS.len() - 1);
    json!({
        "action": "send",
        "text": text,
        "autoText": typed.is_empty(),
        "effort": EFFORTS[effort_idx],
    })
}

/// Format a quoted text snippet for appending into the composer input (`PB.quote`).
#[must_use]
pub fn pb_quote_text(current_val: &str, quote: &str) -> Value {
    let trimmed = quote.trim();
    if trimmed.is_empty() {
        return json!({ "changed": false });
    }
    let q_txt: String = trimmed
        .split('\n')
        .map(|l| format!("> {l}"))
        .collect::<Vec<_>>()
        .join("\n");
    let next = if current_val.trim().is_empty() {
        format!("{q_txt}\n\n")
    } else {
        format!("{}\n\n{q_txt}\n\n", current_val.trim_end())
    };
    json!({ "changed": true, "value": next })
}

/// Collect answers and settled summary items for `Questions.show()` (`app.js:750-755`).
#[must_use]
pub fn questions_collect(p: &Value) -> Value {
    let skipped = bool_arg(p, "skipped");
    let items = p
        .get("state")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let mut answers = serde_json::Map::new();
    let mut summary = Vec::with_capacity(items.len());
    for entry in items {
        let id = str_arg(entry, "id");
        let question = str_arg(entry, "question");
        let multi = bool_arg(entry, "multi");
        let mut vals: Vec<String> = entry
            .get("picked")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(Value::as_str)
                    .map(String::from)
                    .collect()
            })
            .unwrap_or_default();
        let custom = str_arg(entry, "custom").trim();
        if !custom.is_empty() {
            vals.push(custom.to_string());
        }
        let txt = if skipped || vals.is_empty() {
            "Skipped".to_string()
        } else {
            vals.join(", ")
        };
        if !skipped && !vals.is_empty() && !id.is_empty() {
            if multi {
                answers.insert(id.to_string(), json!(vals));
            } else {
                answers.insert(id.to_string(), json!(vals[0]));
            }
        }
        summary.push(json!({ "question": question, "answer": txt }));
    }
    let reply = if skipped {
        json!({ "skipped": true })
    } else {
        json!({ "answered": true, "answers": answers })
    };
    json!({ "reply": reply, "items": summary })
}

/// Format loop interval duration (`app.js` `Loop`).
#[must_use]
pub fn format_loop_interval(ms: u64) -> String {
    if ms > 0 && ms % 3_600_000 == 0 {
        format!("{}h", ms / 3_600_000)
    } else if ms > 0 && ms % 60_000 == 0 {
        format!("{}m", ms / 60_000)
    } else {
        format!("{}s", (ms + 500) / 1000)
    }
}

/// Prune draft dictionary to at most 50 most recent entries (`app.js` `Drafts.set`).
#[must_use]
pub fn prune_drafts(p: &Value) -> Value {
    let mut map = p
        .get("drafts")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let id = str_arg(p, "id");
    let text = str_arg(p, "text");
    let now_ms = p.get("nowMs").and_then(Value::as_u64).unwrap_or(0);
    if text.trim().is_empty() {
        if map.remove(id).is_none() {
            return json!({ "changed": false });
        }
    } else {
        map.insert(id.to_string(), json!({ "text": text, "t": now_ms }));
    }
    if map.len() > 50 {
        let mut keys: Vec<(String, u64)> = map
            .iter()
            .map(|(k, v)| (k.clone(), v.get("t").and_then(Value::as_u64).unwrap_or(0)))
            .collect();
        keys.sort_by_key(|a| std::cmp::Reverse(a.1));
        for (k, _) in keys.into_iter().skip(50) {
            map.remove(&k);
        }
    }
    json!({ "changed": true, "drafts": Value::Object(map) })
}

/// Compute adaptive reveal step size for streaming markdown (`app.js` `chatReveal`).
#[must_use]
pub fn chat_reveal_step(gap: usize, spent_ms: f64) -> Value {
    let step = if gap > 1200 {
        gap
    } else {
        gap.min(12_usize.max(gap.div_ceil(2)))
    };
    let skip = if spent_ms > 8.0 {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        {
            ((spent_ms / 4.0).floor() as usize).min(6)
        }
    } else {
        0
    };
    json!({ "step": step, "skip": skip })
}

/// Format error message appended to history on turn error (`app.js` `onChatEvent`).
#[must_use]
pub fn format_chat_error_history(said: &str, error_text: &str, unsent: bool) -> Value {
    let err = if error_text.is_empty() {
        "Something went wrong."
    } else {
        error_text
    };
    let lower = err.to_ascii_lowercase();
    let show_continue = !lower.contains("not connected")
        && !lower.contains("nothing to send")
        && !lower.contains("no model");
    let text = if unsent {
        String::new()
    } else {
        let trimmed = said.trim();
        if trimmed.is_empty() {
            format!("[The turn stopped here with an error: {err}]")
        } else {
            format!("{trimmed}\n\n[The turn stopped here with an error: {err}]")
        }
    };
    json!({ "showContinue": show_continue, "text": text, "display": err })
}

fn esc_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            other => out.push(other),
        }
    }
    out
}

/// Plan `PB.pick()` input mutation for non-model menu rows (`app.js:491-502`).
#[must_use]
pub fn pb_pick_plan(p: &Value) -> Value {
    let kind = str_arg(p, "kind");
    let val = str_arg(p, "value");
    let row = &p["row"];
    let tok_start = p
        .get("tokenStart")
        .and_then(Value::as_u64)
        .and_then(|n| usize::try_from(n).ok());
    let head: String = match tok_start {
        Some(n) => val.chars().take(n).collect(),
        None => val.to_string(),
    };
    if kind == "plugin" || kind == "design" {
        let picked = if kind == "plugin" {
            str_arg(row, "id")
        } else {
            str_arg(row, "value")
        };
        if row.is_null() || bool_arg(row, "disabled") || picked.is_empty() {
            return json!({ "action": "noop" });
        }
        return json!({
            "action": "set",
            "remember": [kind, picked],
            "value": format!("/{kind} {picked} "),
            "dismissed": true,
            "resetActive": false,
        });
    }
    if kind == "arg" {
        let insert = str_arg(row, "insert");
        if row.is_null() || bool_arg(row, "disabled") || insert.is_empty() {
            return json!({ "action": "noop" });
        }
        let remember = insert.strip_prefix('/').and_then(|rest| {
            let mut parts = rest.splitn(2, char::is_whitespace);
            let cmd = parts.next()?.trim();
            let arg = parts.next()?.trim();
            if !cmd.is_empty()
                && !arg.is_empty()
                && cmd.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
            {
                Some(json!([cmd, arg]))
            } else {
                None
            }
        });
        return json!({
            "action": "set",
            "remember": remember,
            "value": insert,
            "dismissed": !bool_arg(row, "keepOpen"),
            "resetActive": true,
        });
    }
    if bool_arg(row, "attach") {
        return json!({
            "action": "attach",
            "value": head,
            "dismissed": false,
            "resetActive": true,
        });
    }
    let name = str_arg(row, "name");
    let next_val = if kind == "at" {
        format!("{head}@{name} ")
    } else {
        format!("{head}{name} ")
    };
    json!({
        "action": "set",
        "value": next_val,
        "dismissed": false,
        "resetActive": true,
    })
}

/// Flatten catalog groups and pick the active model (`app.js:307, 411`).
#[must_use]
pub fn pb_catalog_select(p: &Value) -> Value {
    let catalog = &p["catalog"];
    let stored_key = p["stored"]["key"].as_str().unwrap_or("");
    let current_key = p["current"]["key"].as_str().unwrap_or("");
    let mut all = Vec::new();
    for group in ["api", "subs"] {
        if let Some(provs) = catalog.get(group).and_then(Value::as_array) {
            for prov in provs {
                let pid = str_arg(prov, "id");
                let pname = str_arg(prov, "name");
                if let Some(models) = prov.get("models").and_then(Value::as_array) {
                    for m in models {
                        let mid = str_arg(m, "id");
                        let mname = str_arg(m, "name");
                        all.push(json!({
                            "key": format!("{group}:{pid}:{mid}"),
                            "group": group,
                            "provider": pid,
                            "providerName": pname,
                            "id": mid,
                            "name": mname,
                        }));
                    }
                }
            }
        }
    }
    let find_key = |k: &str| {
        if k.is_empty() {
            None
        } else {
            all.iter().find(|m| m["key"].as_str() == Some(k)).cloned()
        }
    };
    if let Some(hit) = find_key(stored_key).or_else(|| find_key(current_key)) {
        json!({ "all": all, "picked": hit, "fallback": false })
    } else if let Some(first) = all.first().cloned() {
        json!({ "all": all, "picked": first, "fallback": true })
    } else {
        json!({ "all": all, "picked": Value::Null, "fallback": false })
    }
}

/// Compute effort slider CSS variables and ARIA values (`app.js:351, 413-424`).
#[must_use]
pub fn pb_effort_spec(p: &Value) -> Value {
    let idx = usize::try_from(p.get("index").and_then(Value::as_u64).unwrap_or(2))
        .unwrap_or(2)
        .min(EFFORTS.len() - 1);
    let frac = p.get("frac").and_then(Value::as_f64);
    let (x, fill) = if let Some(f) = frac {
        let c = f.clamp(0.0, 1.0);
        let x_expr = format!("calc(11px + (100% - 22px) * {c})");
        let fill_expr = if c >= 1.0 {
            "100%".to_string()
        } else {
            format!("calc({x_expr} + 11px)")
        };
        (x_expr, fill_expr)
    } else {
        let ratio = f64::from(u32::try_from(idx).unwrap_or(0)) / 4.0;
        let x_expr = format!("calc(11px + (100% - 22px) * {ratio})");
        let fill_expr = if idx == 4 {
            "100%".to_string()
        } else {
            format!("calc({x_expr} + 11px)")
        };
        (x_expr, fill_expr)
    };
    json!({
        "index": idx,
        "label": EFFORTS[idx],
        "x": x,
        "fill": fill,
    })
}

/// Plan `chatFinish()` history mutation (`app.js:643-649`).
#[must_use]
pub fn chat_finish_plan(p: &Value) -> Value {
    let text = str_arg(p, "text").trim();
    let last_is_user = bool_arg(p, "lastIsUser");
    let unsent = bool_arg(p, "unsent");
    let incognito = bool_arg(p, "incognito");
    if !text.is_empty() {
        json!({
            "action": "push",
            "entry": { "role": "assistant", "content": text },
            "save": !incognito,
        })
    } else if last_is_user {
        if unsent {
            json!({ "action": "pop", "save": false })
        } else {
            json!({
                "action": "push",
                "entry": { "role": "assistant", "content": "[The user stopped this turn before any answer came.]" },
                "save": !incognito,
            })
        }
    } else {
        json!({ "action": "none", "save": false })
    }
}

/// Format goal toast HTML (`app.js:674`).
#[must_use]
pub fn goal_toast_html(state: &str, round: u64) -> String {
    match state {
        "complete" => "<b>Goal</b> · <span class=\"ok\">complete</span>".to_string(),
        "blocked" => "<b>Goal</b> · blocked".to_string(),
        _ => format!("<b>Goal</b> · stopped after {round} rounds"),
    }
}

/// Compute `WorkMode.paint()` view state (`app.js:783-787`).
#[must_use]
pub fn work_mode_view(mode: &str, incognito: bool) -> Value {
    let active = if incognito || mode == "agent" {
        "agent"
    } else {
        "subagents"
    };
    let label = if active == "agent" {
        "Agent"
    } else {
        "Subagents"
    };
    let title = if incognito {
        "AI work mode: Agent (subagents disabled in Incognito)"
    } else {
        "AI work mode"
    };
    json!({
        "active": active,
        "label": label,
        "title": title,
        "ariaLabel": format!("AI work mode, current: {label}"),
    })
}

/// Format `GitUI.doCommit()` status note and toast HTML (`app.js:914-915, 931`).
#[must_use]
pub fn git_commit_view(res: &Value) -> Value {
    if bool_arg(res, "ok") {
        let hash = str_arg(res, "hash");
        let count = res.get("committed").and_then(Value::as_u64).unwrap_or(0);
        let msg = str_arg(res, "message");
        let plural = if count == 1 { "" } else { "s" };
        json!({
            "ok": true,
            "note": format!("Committed {hash} · {count} file{plural}"),
            "toast": format!("<b>Committed</b> · <code>{}</code> {}", esc_html(hash), esc_html(msg)),
        })
    } else {
        let err = res
            .get("error")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or("Commit failed.");
        json!({
            "ok": false,
            "note": err,
            "toast": format!("<b>Commit</b> · {}", esc_html(err)),
        })
    }
}

/// Filter history items by title search query (`app.js:1042-1045`).
#[must_use]
pub fn hm_filter_titles(p: &Value) -> Value {
    let query = str_arg(p, "query").trim();
    let non_ws: usize = query.chars().filter(|c| !c.is_whitespace()).count();
    if non_ws < 2 {
        return json!({ "active": false, "ids": [] });
    }
    let words: Vec<String> = query
        .to_lowercase()
        .split_whitespace()
        .map(String::from)
        .collect();
    let ids: Vec<String> = p
        .get("items")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|c| {
            let title = str_arg(c, "title").to_lowercase();
            words.iter().all(|w| title.contains(w.as_str()))
        })
        .filter_map(|c| c.get("id").and_then(Value::as_str).map(String::from))
        .collect();
    json!({ "active": true, "ids": ids })
}

/// Dispatch `ui.app.state.*` ops.
pub fn dispatch(op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "ui.app.state.orb_step" => Ok(orb_transition_step(p)),
        "ui.app.state.morph_glyph" => Ok(morph_glyph(
            f64_arg(p, "t", 0.0),
            f64_arg(p, "dir", -1.0),
            bool_arg(p, "reduce"),
        )),
        "ui.app.state.bezier" => Ok(json!(cubic_bezier(
            f64_arg(p, "x1", 0.77),
            f64_arg(p, "y1", 0.0),
            f64_arg(p, "x2", 0.175),
            f64_arg(p, "y2", 1.0),
            f64_arg(p, "t", 0.0),
        ))),
        "ui.app.state.pb_send" => Ok(pb_send_plan(p)),
        "ui.app.state.pb_quote" => Ok(pb_quote_text(str_arg(p, "value"), str_arg(p, "quote"))),
        "ui.app.state.pb_pick" => Ok(pb_pick_plan(p)),
        "ui.app.state.pb_catalog" => Ok(pb_catalog_select(p)),
        "ui.app.state.pb_effort" => Ok(pb_effort_spec(p)),
        "ui.app.state.questions_collect" => Ok(questions_collect(p)),
        "ui.app.state.loop_fmt" => Ok(json!(format_loop_interval(
            p.get("ms").and_then(Value::as_u64).unwrap_or(0),
        ))),
        "ui.app.state.prune_drafts" => Ok(prune_drafts(p)),
        "ui.app.state.chat_reveal" => Ok(chat_reveal_step(
            usize::try_from(p.get("gap").and_then(Value::as_u64).unwrap_or(0)).unwrap_or(0),
            f64_arg(p, "spentMs", 0.0),
        )),
        "ui.app.state.chat_error" => Ok(format_chat_error_history(
            str_arg(p, "said"),
            str_arg(p, "errorText"),
            bool_arg(p, "unsent"),
        )),
        "ui.app.state.chat_finish" => Ok(chat_finish_plan(p)),
        "ui.app.state.goal_toast" => Ok(json!(goal_toast_html(
            str_arg(p, "state"),
            p.get("round").and_then(Value::as_u64).unwrap_or(0),
        ))),
        "ui.app.state.work_mode" => Ok(work_mode_view(str_arg(p, "mode"), bool_arg(p, "incognito"))),
        "ui.app.state.git_commit" => Ok(git_commit_view(p)),
        "ui.app.state.hm_filter" => Ok(hm_filter_titles(p)),
        _ => Err(format!("unknown app state op: {op}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn orb_step_snaps_when_brain_or_reduced() {
        let r = orb_transition_step(&json!({
            "dt": 0.016, "solo": true, "brain": false, "stageView": "", "orbMoving": true,
            "orbProgress": 0.0, "orbGrowth": 0.0, "orbSpeed": 0.0
        }));
        assert_eq!(r["view"], json!("agent"));
        assert_eq!(r["orbProgress"], json!(1.0));
        assert_eq!(r["onlyOrb"], json!(true));
    }

    #[test]
    fn pb_send_handles_images_and_notes() {
        let img = pb_send_plan(&json!({
            "value": "", "busy": false, "adding": false,
            "attachments": [{ "image": true }], "effortIndex": 2
        }));
        assert_eq!(img["action"], json!("send"));
        assert_eq!(img["text"], json!("Look at the attached picture."));
        let note = pb_send_plan(&json!({ "value": "steer left", "busy": true }));
        assert_eq!(note["action"], json!("note"));
        let stop = pb_send_plan(&json!({ "value": "/stop", "busy": true }));
        assert_eq!(stop["action"], json!("send"));
    }

    #[test]
    fn questions_collect_and_loop_fmt() {
        let q = questions_collect(&json!({
            "skipped": false,
            "state": [{ "id": "q1", "question": "Pick?", "multi": false, "picked": ["A"], "custom": "" }]
        }));
        assert_eq!(q["reply"]["answers"]["q1"], json!("A"));
        assert_eq!(format_loop_interval(3_600_000), "1h");
        assert_eq!(format_loop_interval(120_000), "2m");
        assert_eq!(format_loop_interval(15_000), "15s");
    }
}
