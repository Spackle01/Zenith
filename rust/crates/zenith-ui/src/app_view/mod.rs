//! Main renderer `app.js` WASM RPC entry points (`ui.app.*`).

pub mod commands;
pub mod state;
pub mod swarm_canvas;
pub mod ui_html;

use serde_json::{Value, json};

/// Dispatch `ui.app.*` RPC operations.
pub fn dispatch(op: &str, p: &Value) -> Result<Value, String> {
    if op.starts_with("ui.app.swarm.") || op == "ui.app.sparks" {
        return swarm_canvas::dispatch(op, p);
    }
    if op.starts_with("ui.app.state.") {
        return state::dispatch(op, p);
    }
    match op {
        "ui.app.shell" => Ok(ui_html::shell_bundle()),
        "ui.app.pb.rows" => Ok(ui_html::pb_rows_html(p)),
        "ui.app.pb.models" => Ok(ui_html::pb_models_html(p)),
        "ui.app.pb.chips" => Ok(ui_html::pb_chips_html(p)),
        "ui.app.user_msg" => Ok(ui_html::user_msg_html(p)),
        "ui.app.fmt_msg" => Ok(ui_html::fmt_fallback_msg(p)),
        "ui.app.present_cards" => Ok(ui_html::present_cards_html(p)),
        "ui.app.changes_card" => Ok(ui_html::changes_card_html(p)),
        "ui.app.changes_diff" => Ok(ui_html::changes_diff_html(
            p.get("diff").and_then(Value::as_str).unwrap_or(""),
        )),
        "ui.app.stats" => Ok(ui_html::stats_html(p)),
        "ui.app.git_menu" => Ok(ui_html::git_menu_html(p)),
        "ui.app.history_tree" => Ok(ui_html::history_tree_html(p)),
        "ui.app.chats_sidebar" => Ok(ui_html::chats_sidebar_html(p)),
        "ui.app.studios_veils" => Ok(ui_html::studios_veils()),
        "ui.app.bar_path" => Ok(ui_html::bar_path_parts(p)),
        "ui.app.update_btn" => Ok(ui_html::update_btn_spec(p)),
        "ui.app.approval_html" => Ok(json!(ui_html::approval_html(p))),
        "ui.app.settled_question_html" => Ok(json!(ui_html::settled_question_html(
            p.get("title").and_then(Value::as_str).unwrap_or(""),
            p.get("items").and_then(Value::as_array).map_or(&[][..], Vec::as_slice),
        ))),
        "ui.app.questions_html" => Ok(ui_html::questions_html(p)),
        "ui.app.workspace_prompt_html" => Ok(ui_html::workspace_prompt_html(p)),
        "ui.app.schedule_card_html" => Ok(ui_html::schedule_card_html(
            p.get("tasks").and_then(Value::as_array).map_or(&[][..], Vec::as_slice),
        )),
        "ui.app.studios_opts_html" => Ok(json!(ui_html::studios_opts_html(
            p.get("studios").and_then(Value::as_array).map_or(&[][..], Vec::as_slice),
        ))),
        "ui.app.fmt_timer" => Ok(ui_html::fmt_timer(
            p.get("ds").and_then(Value::as_u64).unwrap_or(0),
        )),
        "ui.app.thought_html" => Ok(json!(ui_html::thought_html(
            p.get("chev").and_then(Value::as_str).unwrap_or(""),
        ))),
        "ui.app.pb.effort_html" => Ok(json!(ui_html::effort_slider_html(
            p.get("count").and_then(Value::as_u64).and_then(|n| usize::try_from(n).ok()).unwrap_or(5),
        ))),
        "ui.app.studios_edges" => Ok(ui_html::studios_edge_calc(p)),
        "ui.app.git_badge" => Ok(ui_html::git_badge_spec(p)),
        "ui.app.pb.menu_list" => Ok(commands::menu_list_items(p)),
        "ui.app.cmd.switch_mode" => Ok(commands::mode_action_plan(p)),
        "ui.app.cmd.available" => Ok(json!(commands::available_commands(p))),
        "ui.app.cmd.tokens" => Ok(commands::parse_tokens(
            p.get("val").and_then(Value::as_str).unwrap_or(""),
            p.get("dismissed").and_then(Value::as_bool).unwrap_or(false),
        )),
        "ui.app.cmd.args" => Ok(json!(commands::arg_suggestions(p))),
        "ui.app.cmd.mark" => Ok(json!(commands::mark_cmds(
            p.get("html").and_then(Value::as_str).unwrap_or(""),
            &commands::picked_map(p),
            p.get("studio").and_then(Value::as_str).unwrap_or(""),
            p.get("caps").unwrap_or(&Value::Null),
        ))),
        "ui.app.cmd.help" => Ok(commands::help_card_html(
            p.get("topic").and_then(Value::as_str).unwrap_or(""),
            p.get("caps").unwrap_or(&Value::Null),
        )),
        "ui.app.cmd.route" => Ok(commands::route_command(p)),
        _ => Err(format!("unknown app op: {op}")),
    }
}
