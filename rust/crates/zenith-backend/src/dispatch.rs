//! Request routing and stateful backend context for Zenith's Rust engine.

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use zenith_codex::{
    catalog as codex_catalog, chat as codex_chat, clis as codex_clis, engine as codex_engine,
    history::{
        checkpoint_cut, compact_history, history_size_chars, history_text, normalize_history,
        prepare_checkpoint, prepare_history, shrink_for_overflow, transcript_text,
    },
    patch::{Hunk, apply_hunks, normalize_unicode_punctuation, parse_patch, patch_targets},
    retry::{compute_retry_wait_ms, parse_retry_after_ms},
    scheduler::{ProviderGroup, Scheduler},
    truncation::{clean_terminal, truncate_head_tail},
};
use zenith_core::{
    app_meta as core_meta,
    attachments as core_attachments,
    fsutil::{write_atomic, write_json},
    providers as core_providers,
    secrets::{contains_secret, redact_secrets},
    textutil::{
        clip, decode_text, name_of, one_line, safe_head, safe_tail, shown_version, slug, squash,
    },
    updater as core_updater, vision as core_vision,
};
use zenith_harness::{
    defs::{DeclaredRoleInput, declared_for_role, design_studio_defs, shared_core_defs},
    describe::{describe as describe_tool, is_looking as is_looking_tool},
    jev_router as harness_jev, policy as harness_policy, prompts as harness_prompts,
    runtime as harness_runtime,
};
use zenith_knowledge::{
    automations::{Cadence, next_run_ms, parse_schedule},
    brain::{self as kb_brain, extract_wikilinks, safe_note_rel, scan_brain, validate_brain_name},
    brain_talk as kb_talk,
    brain_tasks::{self, ParsedTaskDoc, TasksState},
    history::{HistoryIndex, get_chat, list_chats, remove_chat, save_chat, title_of},
    library::{
        self as kb_library, PresetDoc, SkillDoc, load_skills, parse_frontmatter, search_skills,
    },
    projects::{ProjectsState, clean_name, ensure_project, folder_name, load_state, save_state},
};
use zenith_plugins::{
    claude as plugin_claude, hooks as plugin_hooks, inspect as plugin_inspect, llm as plugin_llm,
    runtime_helpers as plugin_runtime, store as plugin_store,
};
use zenith_studios::{
    brand_engine::{
        Hsl, Rgb, build_design_md, build_kit_html, build_seed, build_tokens_json,
        build_variables_css, contrast_ratio, generate_ladder, hex_to_rgb, hsl_to_rgb, luminance,
        rgb_to_hex, rgb_to_hsl, scrape_css_and_html,
    },
    bridge::inject_preview_bridge,
    codesign as studio_codesign, codesign_design_md as studio_codesign_dm,
    codesign_editmode as studio_codesign_em, codesign_workspace as studio_codesign_ws,
    components::{
        self as studio_components, DesignComponent, find_workspace_token_files,
        inject_workspace_tokens, list_components, read_workspace_tokens_css, save_component,
        wrap_component_preview,
    },
    design_docs,
    designs::{self as studio_designs, remove_design, save_bundle, strip_frontmatter, update_meta},
    preview::{inspect_html_file, patch_html_tweaks, scan_workspace_previews},
    prompt::{DesignPromptInput, build_design_prompt},
    registry,
    scaffolds::{
        ScaffoldOptions, build_animation_scaffold, build_document_scaffold, build_slides_scaffold,
        build_website_scaffold, read_active_tokens,
    },
    validate::{validate_design_md, validate_html_artifact},
};
use zenith_swarm::{
    decision as swarm_decision, managers as swarm_managers, team_save as swarm_team_save,
    wires as swarm_wires,
};
use zenith_tools::{
    browser as tools_browser,
    fs_tools::FsToolEngine,
    mcp as tools_mcp,
    mcp_oauth as tools_oauth,
    portions as tools_portions,
    shell_tools::ShellManager,
    tool_defs as tools_defs, view_audit as tools_view_audit,
    web_tools::{
        compact_github_json, html_to_text, parse_bing, parse_duck, parse_wikimedia,
        rewrite_github_blob, validate_public_url,
    },
};
use zenith_vcs::{
    agents_md::{folders_below, nested_notes, note_of, project_notes},
    changes::{
        BeforeFile, DiffOp, TurnTracker, count_ops, diff_ops, lines_of, scan_dir, unified_diff,
    },
    git::{GitFileEntry, commit, diff, init, status, suggest_message},
    workspace_map::{project_brief, workspace_map},
};

/// Wire request frame parsed from NDJSON stdin.
#[derive(Debug, Deserialize)]
pub struct RpcRequest {
    pub id: Value,
    pub op: String,
    #[serde(default)]
    pub params: Value,
}

/// Wire response frame written to NDJSON stdout.
#[derive(Debug, Serialize)]
pub struct RpcResponse {
    pub id: Value,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl RpcResponse {
    pub fn success(id: Value, result: Value) -> Self {
        Self {
            id,
            ok: true,
            result: Some(result),
            error: None,
        }
    }

    pub fn failure(id: Value, error: impl Into<String>) -> Self {
        Self {
            id,
            ok: false,
            result: None,
            error: Some(error.into()),
        }
    }
}

/// Long-lived stateful backend shared safely across requests.
#[derive(Debug, Default)]
pub struct BackendState {
    history_index: Mutex<HistoryIndex>,
    schedulers: Mutex<BTreeMap<String, Scheduler>>,
    fs_tools: Mutex<FsToolEngine>,
    shell: ShellManager,
    swarm_orch: Mutex<zenith_swarm::orchestrator::SwarmEngine>,
    wire_streams: Mutex<BTreeMap<u64, swarm_wires::WireStream>>,
    cli_outputs: Mutex<BTreeMap<u64, codex_engine::CliOutput>>,
    mcp_stdio: tools_mcp::stdio::StdioServers,
    changes: Mutex<BTreeMap<u64, Arc<Mutex<TurnTracker>>>>,
    cli_probes: codex_clis::probe::Probes,
    browser_sessions: Mutex<BTreeMap<u64, tools_browser::BrowserSession>>,
    vision_state: Mutex<core_vision::VisionState>,
    session_guards: Mutex<BTreeMap<String, harness_policy::SessionGuard>>,
}

impl BackendState {
    /// Cleanly terminate all child processes managed by this backend.
    pub async fn shutdown(&self) {
        self.close_sessions().await;
        self.shell.kill_all().await;
    }

    pub async fn close_sessions(&self) {
        self.cli_probes.shutdown();
        self.mcp_stdio.shutdown().await;
    }

    /// Execute one RPC operation cleanly and return JSON result or structured error.
    pub async fn dispatch(&self, op: &str, params: Value) -> Result<Value> {
        let p = if params.is_null() { json!({}) } else { params };
        match op {
            "system.ping" => Ok(json!({
                "ok": true,
                "version": env!("CARGO_PKG_VERSION"),
                "arch": std::env::consts::ARCH,
                "os": std::env::consts::OS,
            })),
            "system.redact_secrets" => {
                let text = req_str(&p, "text")?;
                Ok(json!({
                    "containsSecret": contains_secret(text),
                    "text": redact_secrets(text),
                }))
            }
            "codex.clis.probe" => {
                let probe = serde_json::from_value(p)?;
                Ok(self.cli_probes.call(probe).await.unwrap_or(Value::Null))
            }
            _ if op.starts_with("core.vision.state.") => self.dispatch_vision_state(op, &p),
            _ if op.starts_with("core.") => dispatch_core(op, &p),
            _ if op.starts_with("codex.") => self.dispatch_codex(op, &p),
            _ if op.starts_with("vcs.changes.track.") => self.dispatch_change_tracker(op, &p).await,
            _ if op.starts_with("vcs.") => dispatch_vcs(op, &p),
            _ if op.starts_with("studios.") => dispatch_studios(op, &p),
            _ if op.starts_with("swarm.") => self.dispatch_swarm(op, &p),
            _ if op.starts_with("harness.policy.guard_") => self.dispatch_harness_guard(op, &p),
            _ if op.starts_with("harness.") => dispatch_harness(op, &p),
            _ if op.starts_with("plugins.acquire.") => dispatch_plugin_acquisition(op, p).await,
            _ if op.starts_with("plugins.") => dispatch_plugins(op, &p),
            _ if op.starts_with("knowledge.") => self.dispatch_knowledge(op, &p),
            _ if op.starts_with("tools.mcp.stdio.") => self.dispatch_mcp_stdio(op, p).await,
            _ if op.starts_with("tools.") => self.dispatch_tools(op, &p).await,
            _ => bail!("Unknown RPC operation: {op}"),
        }
    }

    fn dispatch_vision_state(&self, op: &str, p: &Value) -> Result<Value> {
        let mut st = self
            .vision_state
            .lock()
            .map_err(|_| anyhow::anyhow!("Vision state mutex poisoned"))?;
        match op {
            "core.vision.state.declare" => {
                let list = p.get("list").and_then(Value::as_array).cloned().unwrap_or_default();
                st.declare_providers(&list);
                Ok(json!(true))
            }
            "core.vision.state.can_see" => {
                let model = p.get("model").filter(|v| !v.is_null());
                Ok(json!(st.can_see_model(model)))
            }
            "core.vision.state.learn" => {
                let model = p.get("model").filter(|v| !v.is_null());
                let sees = p.get("sees").and_then(Value::as_bool).unwrap_or(false);
                st.learn(model, sees);
                Ok(json!(true))
            }
            "core.vision.state.learned_for" => {
                let model = p.get("model").filter(|v| !v.is_null());
                Ok(st.learned_for(model).map_or(Value::Null, Value::Bool))
            }
            "core.vision.state.push" => {
                let caller = opt_str(p, "caller").unwrap_or("");
                let img = p.get("img").cloned().unwrap_or(Value::Null);
                st.push_queue(caller, img);
                Ok(json!(true))
            }
            "core.vision.state.take" => {
                let caller = opt_str(p, "caller").unwrap_or("");
                Ok(Value::Array(st.take_queue(caller)))
            }
            "core.vision.state.forget" => {
                let caller = opt_str(p, "caller").unwrap_or("");
                st.forget_queue(caller);
                Ok(json!(true))
            }
            "core.vision.state.cache_get" => {
                let key = opt_str(p, "key").unwrap_or("");
                Ok(st.cache_get(key).map_or(Value::Null, Value::String))
            }
            "core.vision.state.cache_set" => {
                let key = opt_str(p, "key").unwrap_or("").to_string();
                let text = opt_str(p, "text").unwrap_or("").to_string();
                st.cache_set(key, text);
                Ok(json!(true))
            }
            "core.vision.state.plan_describers" => {
                let models = p.get("models").and_then(Value::as_array).cloned().unwrap_or_default();
                let limited = opt_str_vec(p, "limited");
                Ok(st.plan_describers_state(&models, &limited))
            }
            _ => bail!("Unknown core.vision.state RPC operation: {op}"),
        }
    }

    fn dispatch_harness_guard(&self, op: &str, p: &Value) -> Result<Value> {
        let mut guards = self
            .session_guards
            .lock()
            .map_err(|_| anyhow::anyhow!("Session guards mutex poisoned"))?;
        let session = opt_str(p, "session").unwrap_or("default");
        match op {
            "harness.policy.guard_pre" => {
                let agent = opt_str(p, "agent").unwrap_or("main");
                let name = opt_str(p, "name").unwrap_or("");
                let args = p.get("args").unwrap_or(&Value::Null);
                Ok(guards.get(session).map_or_else(
                    || json!({ "blocked": false }),
                    |g| g.pre_call(agent, name, args),
                ))
            }
            "harness.policy.guard_post" => {
                if guards.len() >= 256
                    && !guards.contains_key(session)
                    && let Some(first_k) = guards.keys().next().cloned()
                {
                    guards.remove(&first_k);
                }
                let agent = opt_str(p, "agent").unwrap_or("main");
                let name = opt_str(p, "name").unwrap_or("");
                let args = p.get("args").unwrap_or(&Value::Null);
                let err_msg = p.get("error").and_then(Value::as_str);
                Ok(guards
                    .entry(session.to_string())
                    .or_default()
                    .post_call(agent, name, args, err_msg))
            }
            "harness.policy.guard_drop" => {
                guards.remove(session);
                Ok(json!({ "ok": true }))
            }
            _ => bail!("Unknown harness policy guard RPC operation: {op}"),
        }
    }

    async fn dispatch_change_tracker(&self, op: &str, p: &Value) -> Result<Value> {
        if op == "vcs.changes.track.read" {
            let path = PathBuf::from(req_str(p, "path")?);
            return Ok(json!(
                tokio::task::spawn_blocking(move || BeforeFile::read(&path)).await?
            ));
        }
        let id = p
            .get("id")
            .and_then(Value::as_u64)
            .context("Missing change tracker id")?;
        let tracker = {
            let mut trackers = self
                .changes
                .lock()
                .map_err(|_| anyhow::anyhow!("Change trackers unavailable"))?;
            match op {
                "vcs.changes.track.open" => {
                    let root = opt_str(p, "root")
                        .filter(|s| !s.is_empty())
                        .map(PathBuf::from);
                    if trackers.contains_key(&id) {
                        bail!("Change tracker already exists");
                    }
                    trackers.insert(id, Arc::new(Mutex::new(TurnTracker::new(root))));
                    return Ok(Value::Null);
                }
                "vcs.changes.track.drop" => {
                    trackers.remove(&id);
                    return Ok(Value::Null);
                }
                "vcs.changes.track.finish" => trackers.remove(&id),
                _ => trackers.get(&id).cloned(),
            }
            .context("Change tracker unavailable")?
        };
        match op {
            "vcs.changes.track.baseline" => {
                let root = tracker
                    .lock()
                    .map_err(|_| anyhow::anyhow!("Change tracker unavailable"))?
                    .root()
                    .map(Path::to_path_buf);
                let files = tokio::task::spawn_blocking(move || {
                    root.as_deref().and_then(|root| scan_dir(root, 10_000))
                })
                .await?;
                tracker
                    .lock()
                    .map_err(|_| anyhow::anyhow!("Change tracker unavailable"))?
                    .set_baseline(files);
                Ok(Value::Null)
            }
            "vcs.changes.track.record" => {
                let path = PathBuf::from(req_str(p, "path")?);
                let before = p
                    .get("before")
                    .cloned()
                    .map(serde_json::from_value)
                    .transpose()?;
                tokio::task::spawn_blocking(move || -> Result<()> {
                    tracker
                        .lock()
                        .map_err(|_| anyhow::anyhow!("Change tracker unavailable"))?
                        .record(path, before);
                    Ok(())
                })
                .await??;
                Ok(Value::Null)
            }
            "vcs.changes.track.finish" => {
                tokio::task::spawn_blocking(move || {
                    let summary = tracker
                        .lock()
                        .map_err(|_| anyhow::anyhow!("Change tracker unavailable"))?
                        .finish();
                    Ok(json!(summary))
                })
                .await?
            }
            "vcs.changes.track.revert" => {
                let paths = opt_str_vec(p, "paths");
                tokio::task::spawn_blocking(move || {
                    let filter = (!paths.is_empty()).then_some(paths.as_slice());
                    let reverted = tracker
                        .lock()
                        .map_err(|_| anyhow::anyhow!("Change tracker unavailable"))?
                        .revert_last_turn(filter)
                        .map_err(|e| anyhow::anyhow!("{e}"))?;
                    Ok(json!({ "reverted": reverted }))
                })
                .await?
            }
            _ => bail!("Unknown change tracking operation: {op}"),
        }
    }

    async fn dispatch_mcp_stdio(&self, op: &str, params: Value) -> Result<Value> {
        if op == "tools.mcp.stdio.start" {
            let options: tools_mcp::stdio::LaunchOptions = serde_json::from_value(params)?;
            return Ok(json!(self.mcp_stdio.start(&options).map_err(anyhow::Error::msg)?));
        }
        let id = params["id"].as_u64().context("Missing MCP connection ID")?;
        match op {
            "tools.mcp.stdio.request" => self.mcp_stdio.request(
                id, req_str(&params, "method")?, &params["params"],
                params["timeoutMs"].as_u64().unwrap_or(60_000),
            ).await.map_err(anyhow::Error::msg),
            "tools.mcp.stdio.ready" => {
                self.mcp_stdio.notify_ready(id).await.map_err(anyhow::Error::msg)?;
                Ok(Value::Null)
            }
            "tools.mcp.stdio.stop" => {
                self.mcp_stdio.stop(id);
                Ok(Value::Null)
            }
            _ => bail!("Unknown MCP stdio operation: {op}"),
        }
    }

    fn dispatch_cli_output(&self, op: &str, p: &Value) -> Result<Value> {
        let id = p["id"].as_u64().context("Missing CLI output ID")?;
        let mut outputs = self.cli_outputs.lock()
            .map_err(|_| anyhow::anyhow!("CLI output lock poisoned"))?;
        match op {
            "codex.engine.cli_output.start" => {
                if outputs.len() >= 256 || outputs.contains_key(&id) {
                    bail!("Too many active CLI outputs or duplicate output ID");
                }
                let config = serde_json::from_value::<codex_engine::CliOutputConfig>(p["config"].clone())?;
                outputs.insert(id, codex_engine::CliOutput::new(config));
                Ok(Value::Null)
            }
            "codex.engine.cli_output.push" => {
                let stream = outputs.get_mut(&id).context("CLI output is closed")?;
                Ok(serde_json::to_value(stream.push(
                    req_str(p, "chunk")?,
                    p["eof"].as_bool().unwrap_or_default(),
                ))?)
            }
            "codex.engine.cli_output.finish" => {
                let output = outputs.remove(&id).context("CLI output is closed")?;
                Ok(output.finish(p))
            }
            _ => bail!("Unknown CLI output operation: {op}"),
        }
    }

    #[allow(clippy::too_many_lines)]
    fn dispatch_codex(&self, op: &str, p: &Value) -> Result<Value> {
        match op {
            "codex.patch.parse" => {
                let text = req_str(p, "text")?;
                let ops = parse_patch(text).map_err(|e| anyhow::anyhow!("{e}"))?;
                Ok(serde_json::to_value(ops)?)
            }
            "codex.patch.apply_hunks" => {
                let text = req_str(p, "text")?;
                let label = opt_str(p, "label").unwrap_or("patch");
                let hunks: Vec<Hunk> =
                    serde_json::from_value(p.get("hunks").cloned().unwrap_or_else(|| json!([])))?;
                let out = apply_hunks(text, &hunks, label).map_err(|e| anyhow::anyhow!("{e}"))?;
                Ok(json!({ "text": out }))
            }
            "codex.patch.targets" => {
                let text = req_str(p, "text")?;
                Ok(serde_json::to_value(patch_targets(text))?)
            }
            "codex.patch.norm_unicode" => {
                let text = req_str(p, "text")?;
                Ok(json!(normalize_unicode_punctuation(text)))
            }
            "codex.history.normalize" => {
                let msgs = req_array(p, "messages")?;
                Ok(Value::Array(normalize_history(msgs)))
            }
            "codex.history.size_chars" => {
                let msgs = req_array(p, "messages")?;
                Ok(json!(history_size_chars(&msgs)))
            }
            "codex.history.compact" => {
                let msgs = req_array(p, "messages")?;
                let force = p.get("force").and_then(Value::as_bool).unwrap_or(false);
                let context_chars = opt_usize(p, "contextChars").unwrap_or(320_000);
                Ok(serde_json::to_value(compact_history(
                    msgs,
                    force,
                    context_chars,
                ))?)
            }
            "codex.history.checkpoint_cut" => {
                let msgs = req_array(p, "messages")?;
                let tail = opt_usize(p, "tail").unwrap_or(0);
                Ok(json!(checkpoint_cut(&msgs, tail)))
            }
            "codex.history.history_text" => {
                let msgs = req_array(p, "messages")?;
                Ok(json!(history_text(&msgs)))
            }
            "codex.history.transcript" => {
                let msgs = req_array(p, "messages")?;
                Ok(json!(transcript_text(&msgs)))
            }
            "codex.retry.parse_after_ms" => {
                let header = p.get("header").and_then(Value::as_str);
                let now_ms = p.get("nowMs").and_then(Value::as_i64).unwrap_or(0);
                Ok(json!(parse_retry_after_ms(header, now_ms)))
            }
            "codex.retry.wait_ms" => {
                let base_ms = p.get("baseMs").and_then(Value::as_u64).unwrap_or(1000);
                let retry_after_ms = p.get("retryAfterMs").and_then(Value::as_u64).unwrap_or(0);
                let jitter_unit = p.get("jitterUnit").and_then(Value::as_f64).unwrap_or(0.5);
                Ok(json!(compute_retry_wait_ms(
                    base_ms,
                    retry_after_ms,
                    jitter_unit
                )))
            }
            "codex.truncation.clean_terminal" => {
                let raw = req_str(p, "raw")?;
                Ok(json!(clean_terminal(raw)))
            }
            "codex.truncation.head_tail" => {
                let text = req_str(p, "text")?;
                let head_bytes = opt_usize(p, "headBytes").unwrap_or(1500);
                let tail_bytes = opt_usize(p, "tailBytes").unwrap_or(1500);
                let note = opt_str(p, "note").unwrap_or("\n… [truncated] …\n");
                Ok(json!(truncate_head_tail(
                    text, head_bytes, tail_bytes, note
                )))
            }
            "codex.scheduler.init" => {
                let id = opt_str(p, "schedulerId").unwrap_or("default").to_string();
                let global_cap = opt_usize(p, "globalCap").unwrap_or(16).max(1);
                let api_cap = opt_usize(p, "apiCap").unwrap_or(6).max(1);
                let subs_cap = opt_usize(p, "subsCap").unwrap_or(2).max(1);
                let probe_api = opt_usize(p, "probeApi").unwrap_or(8).max(1);
                let probe_subs = opt_usize(p, "probeSubs").unwrap_or(4).max(1);
                let mut guard = self
                    .schedulers
                    .lock()
                    .map_err(|_| anyhow::anyhow!("Scheduler lock poisoned"))?;
                guard.insert(
                    id,
                    Scheduler::new(global_cap, api_cap, subs_cap).with_probe(probe_api, probe_subs),
                );
                Ok(json!(true))
            }
            "codex.scheduler.enqueue" => {
                let id = opt_str(p, "schedulerId").unwrap_or("default");
                let provider = req_str(p, "provider")?;
                let group = parse_group(opt_str(p, "group"));
                let priority = p.get("priority").and_then(Value::as_i64).unwrap_or(0);
                let now_ms = p.get("nowMs").and_then(Value::as_i64).unwrap_or(0);
                let mut guard = self
                    .schedulers
                    .lock()
                    .map_err(|_| anyhow::anyhow!("Scheduler lock poisoned"))?;
                let sched = guard.entry(id.to_string()).or_default();
                let (ticket, granted) = sched.enqueue(provider, group, priority, now_ms);
                Ok(json!({ "ticketId": ticket, "granted": granted }))
            }
            "codex.scheduler.release" => {
                let id = opt_str(p, "schedulerId").unwrap_or("default");
                let provider = req_str(p, "provider")?;
                let now_ms = p.get("nowMs").and_then(Value::as_i64).unwrap_or(0);
                let mut guard = self
                    .schedulers
                    .lock()
                    .map_err(|_| anyhow::anyhow!("Scheduler lock poisoned"))?;
                let sched = guard.entry(id.to_string()).or_default();
                Ok(json!({ "granted": sched.release(provider, now_ms) }))
            }
            "codex.scheduler.cancel" => {
                let id = opt_str(p, "schedulerId").unwrap_or("default");
                let ticket = p.get("ticketId").and_then(Value::as_u64).unwrap_or(0);
                let mut guard = self
                    .schedulers
                    .lock()
                    .map_err(|_| anyhow::anyhow!("Scheduler lock poisoned"))?;
                let cancelled = guard.get_mut(id).is_some_and(|s| s.cancel_waiter(ticket));
                Ok(json!(cancelled))
            }
            "codex.scheduler.note" => {
                let id = opt_str(p, "schedulerId").unwrap_or("default");
                let provider = req_str(p, "provider")?;
                let group = parse_group(opt_str(p, "group"));
                let limited = p.get("limited").and_then(Value::as_bool).unwrap_or(false);
                let ok = p.get("ok").and_then(Value::as_bool).unwrap_or(!limited);
                let sent_at_ms = p.get("sentAtMs").and_then(Value::as_i64).unwrap_or(0);
                let now_ms = p.get("nowMs").and_then(Value::as_i64).unwrap_or(0);
                let mut guard = self
                    .schedulers
                    .lock()
                    .map_err(|_| anyhow::anyhow!("Scheduler lock poisoned"))?;
                let sched = guard.entry(id.to_string()).or_default();
                let (cap, granted, event, queued) =
                    sched.note_with_event(provider, group, limited, ok, sent_at_ms, now_ms);
                Ok(json!({ "cap": cap, "granted": granted, "event": event, "queued": queued }))
            }
            "codex.scheduler.stats" => {
                let id = opt_str(p, "schedulerId").unwrap_or("default");
                let mut guard = self
                    .schedulers
                    .lock()
                    .map_err(|_| anyhow::anyhow!("Scheduler lock poisoned"))?;
                let sched = guard.entry(id.to_string()).or_default();
                Ok(serde_json::to_value(sched.stats())?)
            }
            "codex.scheduler.reset" => {
                let id = opt_str(p, "schedulerId").unwrap_or("default");
                let mut guard = self
                    .schedulers
                    .lock()
                    .map_err(|_| anyhow::anyhow!("Scheduler lock poisoned"))?;
                let dropped = guard.get_mut(id).map_or_else(Vec::new, Scheduler::reset);
                Ok(json!({ "droppedTickets": dropped }))
            }
            "codex.catalog.clean_prefs" => {
                let raw = p.get("raw").cloned().unwrap_or(Value::Null);
                Ok(codex_catalog::clean_prefs(&raw))
            }
            "codex.catalog.note_failure" => {
                let provider = opt_str(p, "provider").unwrap_or("");
                let message = opt_str(p, "message").unwrap_or("");
                let now_ms = p.get("nowMs").and_then(Value::as_i64).unwrap_or(0);
                Ok(json!(codex_catalog::note_failure(
                    provider, message, now_ms
                )))
            }
            "codex.catalog.build_roster" => {
                let raw = p.get("raw").cloned().unwrap_or_else(|| json!({}));
                let prefs = p.get("prefs").cloned().unwrap_or_else(|| json!({}));
                Ok(Value::Array(codex_catalog::build_roster(&raw, &prefs)))
            }
            "codex.catalog.build_models" => {
                let raw = p.get("raw").cloned().unwrap_or_else(|| json!({}));
                let prefs = p.get("prefs").cloned().unwrap_or_else(|| json!({}));
                Ok(Value::Array(codex_catalog::build_models(&raw, &prefs)))
            }
            "codex.catalog.find" => {
                let list = req_array(p, "list")?;
                let r = opt_str(p, "ref").unwrap_or("");
                Ok(codex_catalog::find_model(&list, r))
            }
            "codex.catalog.pick" => {
                let list = req_array(p, "list")?;
                let level = opt_str(p, "level").unwrap_or("high");
                let loads = p.get("loads").cloned().unwrap_or_else(|| json!({}));
                Ok(codex_catalog::pick_model(&list, level, &loads))
            }
            "codex.catalog.effort_for" => {
                let model = p.get("model").cloned().unwrap_or(Value::Null);
                let want = opt_str(p, "want").unwrap_or("high");
                Ok(json!(codex_catalog::effort_for(&model, want)))
            }
            "codex.catalog.lift" => {
                Ok(json!(codex_catalog::lift(opt_str(p, "want").unwrap_or(""))))
            }
            "codex.catalog.lift_level" => Ok(json!(codex_catalog::lift_level(
                opt_str(p, "want").unwrap_or("")
            ))),
            "codex.catalog.roster_text" => {
                let list = req_array(p, "list")?;
                let self_model = p.get("self").filter(|v| !v.is_null());
                let loads = p.get("loads").cloned().unwrap_or_else(|| json!({}));
                let notes = opt_str(p, "notes").unwrap_or("");
                let limited = opt_str_vec(p, "limited");
                Ok(json!(codex_catalog::roster_text(
                    &list, self_model, &loads, notes, &limited
                )))
            }
            "codex.catalog.filter_enabled" => {
                let api = p.get("api").and_then(Value::as_array).cloned().unwrap_or_default();
                let subs = p.get("subs").and_then(Value::as_array).cloned().unwrap_or_default();
                let off = opt_str_vec(p, "off");
                Ok(codex_catalog::filter_enabled(&api, &subs, &off))
            }
            "codex.catalog.find_efforts" => {
                let api = p.get("api").and_then(Value::as_array).cloned().unwrap_or_default();
                let subs = p.get("subs").and_then(Value::as_array).cloned().unwrap_or_default();
                let provider = opt_str(p, "provider").unwrap_or("");
                let id = opt_str(p, "id").unwrap_or("");
                Ok(codex_catalog::find_efforts(&api, &subs, provider, id))
            }
            "codex.engine.retry_schedule" => {
                let count = p.get("count").and_then(Value::as_i64).unwrap_or(0);
                let wait_mode = opt_str(p, "waitMode").unwrap_or("normal");
                Ok(json!(codex_engine::retry_schedule(count, wait_mode)))
            }
            "codex.engine.prepare_tool_round" => Ok(codex_engine::prepare_tool_round(
                &p["response"],
                p["round"].as_u64().unwrap_or_default(),
            )),
            "codex.engine.function_schemas" => Ok(json!(codex_engine::function_schemas(
                p["definitions"].as_array().map_or(&[], Vec::as_slice),
            ))),
            "codex.engine.output_limit" => {
                let max_output = opt_usize(p, "maxOutput").unwrap_or(32_768);
                let min_output = opt_usize(p, "minOutput").unwrap_or(1_024).min(max_output.max(1));
                let context_window = opt_usize(p, "contextWindow")
                    .unwrap_or_else(|| opt_usize(p, "contextChars").unwrap_or(320_000) / 4);
                let measured_input = opt_usize(p, "measuredInput")
                    .unwrap_or_else(|| opt_usize(p, "usedChars").unwrap_or(0) / 4);
                let estimated_input = opt_usize(p, "estimatedInput").unwrap_or(0);
                Ok(json!(
                    codex_engine::output_token_limit(
                        context_window,
                        max_output,
                        measured_input,
                        estimated_input
                    )
                    .max(min_output)
                    .min(max_output)
                ))
            }
            "codex.history.shrink_overflow" => {
                let messages = p
                    .get("messages")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let level = u8::try_from(p.get("level").and_then(Value::as_u64).unwrap_or(1))
                    .unwrap_or(1);
                Ok(Value::Array(shrink_for_overflow(messages, level)))
            }
            "codex.history.prepare" => Ok(json!(prepare_history(
                opt_str(p, "system").unwrap_or_default(),
                p["messages"].as_array().map_or(&[], Vec::as_slice),
            ))),
            "codex.history.prepare_checkpoint" => Ok(json!(prepare_checkpoint(
                p["messages"].as_array().map_or(&[], Vec::as_slice),
                p["tail"].as_u64().and_then(|value| usize::try_from(value).ok()).unwrap_or_default(),
            ))),
            "codex.engine.effort_ladder" => {
                let effort = p.get("effort").and_then(Value::as_str);
                Ok(json!(codex_engine::effort_ladder(effort)))
            }
            "codex.engine.classify_http_error" => {
                let status = u16::try_from(p.get("status").and_then(Value::as_u64).unwrap_or(0))
                    .unwrap_or(0);
                let failure = opt_str(p, "failure").unwrap_or("");
                let has_images = p.get("hasImages").and_then(Value::as_bool).unwrap_or(false);
                Ok(codex_engine::classify_http_error(
                    status, failure, has_images,
                ))
            }
            "codex.engine.is_retryable_message" => Ok(json!(codex_engine::is_retryable_message(
                opt_str(p, "message").unwrap_or("")
            ))),
            "codex.engine.codex_feature_args" => {
                let agent_keys = p.get("agentKeys").and_then(Value::as_bool).unwrap_or(false);
                Ok(json!(codex_engine::codex_feature_args(agent_keys)))
            }
            "codex.engine.codex_config_refused" => Ok(json!(codex_engine::codex_config_refused(
                opt_str(p, "text").unwrap_or("")
            ))),
            "codex.engine.build_codex_spec" => Ok(codex_engine::build_codex_spec(p)),
            "codex.engine.build_claude_spec" => Ok(codex_engine::build_claude_spec(p)),
            "codex.engine.build_agy_spec" => Ok(codex_engine::build_agy_spec(p)),
            "codex.engine.estimate_usage" => Ok(codex_engine::estimate_usage(p)),
            "codex.engine.prepare_turn_cli" => Ok(codex_engine::prepare_turn_cli(p)),
            "codex.engine.format_bridge_call" => Ok(codex_engine::format_bridge_call(p)),
            "codex.engine.format_looked_at" => Ok(json!(codex_engine::format_looked_at(p))),
            "codex.engine.sweep_stale" => {
                let dir = Path::new(req_str(p, "dir")?);
                let max_age_secs = p.get("maxAgeSecs").and_then(Value::as_u64).unwrap_or(86_400);
                Ok(json!(codex_engine::sweep_stale(dir, max_age_secs)))
            }
            "codex.engine.quote_win_cmd" => {
                let bin = req_str(p, "bin")?;
                let args = opt_str_vec(p, "args");
                Ok(json!(codex_engine::quote_win_cmd(bin, &args)))
            }
            "codex.engine.parse_codex_line" => Ok(codex_engine::parse_codex_line(
                opt_str(p, "line").unwrap_or(""),
            )),
            "codex.engine.parse_claude_line" => Ok(codex_engine::parse_claude_line(
                opt_str(p, "line").unwrap_or(""),
            )),
            "codex.engine.agy_parse_models" => Ok(Value::Array(codex_engine::agy_parse_models(
                opt_str(p, "text").unwrap_or(""),
            ))),
            "codex.engine.agy_slug_for" => {
                let models = p
                    .get("models")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let id = opt_str(p, "id").unwrap_or("");
                let effort = p.get("effort").and_then(Value::as_str);
                Ok(json!(codex_engine::agy_slug_for(&models, id, effort)))
            }
            "codex.engine.agy_agent_file" => Ok(json!(codex_engine::agy_agent_file(
                opt_str(p, "system").unwrap_or("")
            ))),
            "codex.engine.agy_mcp_config" => Ok(codex_engine::agy_mcp_config(p)),
            "codex.engine.agy_settings" => Ok(codex_engine::agy_settings()),
            "codex.engine.agy_parse_line" => Ok(codex_engine::agy_parse_line(
                opt_str(p, "line").unwrap_or(""),
            )),
            "codex.engine.agy_filter_text" => Ok(codex_engine::filter_agy_text(p)),
            _ if op.starts_with("codex.engine.cli_output.") => self.dispatch_cli_output(op, p),
            "codex.clis.claude_models" => Ok(Value::Array(codex_clis::claude_models())),
            "codex.clis.list" => Ok(Value::Array(codex_clis::build_cli_list(
                p.get("stored").unwrap_or(&Value::Null),
                p.get("fileOk").unwrap_or(&Value::Null),
                p.get("live").unwrap_or(&Value::Null),
            ))),
            "codex.chat.clean_messages" => {
                let list = p
                    .get("messages")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                Ok(Value::Array(codex_chat::clean_messages(&list)))
            }
            "codex.chat.clean_model" => {
                let m = p.get("model").cloned().unwrap_or(Value::Null);
                Ok(codex_chat::clean_model(&m).unwrap_or(Value::Null))
            }
            "codex.chat.map_effort" => Ok(json!(codex_chat::map_effort(
                opt_str(p, "want").unwrap_or("")
            ))),
            "codex.chat.build_turn_note" => {
                let kind = opt_str(p, "kind").unwrap_or("");
                let objective = opt_str(p, "objective").unwrap_or("");
                let round =
                    u32::try_from(p.get("round").and_then(Value::as_u64).unwrap_or(0)).unwrap_or(0);
                let max =
                    u32::try_from(p.get("max").and_then(Value::as_u64).unwrap_or(0)).unwrap_or(0);
                let reason = opt_str(p, "reason").unwrap_or("");
                Ok(json!(codex_chat::build_turn_note(
                    kind, objective, round, max, reason
                )))
            }
            "codex.chat.prep_send" => Ok(codex_chat::prep_send(p)),
            "codex.chat.follow_up_nudges" => Ok(codex_chat::follow_up_nudges(p).unwrap_or(Value::Null)),
            "codex.chat.assemble_send_input" => Ok(codex_chat::assemble_send_input(p)),
            "codex.chat.build_resume_input" => Ok(json!(codex_chat::build_resume_input(p))),
            "codex.chat.assemble_team_news" => Ok(codex_chat::assemble_team_news(p)),
            "codex.chat.format_approval" => Ok(codex_chat::format_approval(p)),
            "codex.chat.format_broken_reason" => Ok(json!(codex_chat::format_broken_reason(
                p.get("stopped").and_then(Value::as_bool).unwrap_or(false),
                opt_str(p, "message").unwrap_or(""),
            ))),
            _ => bail!("Unknown codex RPC operation: {op}"),
        }
    }

    #[allow(clippy::too_many_lines)]
    fn dispatch_knowledge(&self, op: &str, p: &Value) -> Result<Value> {
        match op {
            "knowledge.history.title_of" => {
                let msgs = req_array(p, "messages")?;
                Ok(json!(title_of(&msgs)))
            }
            "knowledge.history.list" => {
                let dir = Path::new(req_str(p, "chatsDir")?);
                Ok(serde_json::to_value(list_chats(dir))?)
            }
            "knowledge.history.get" => {
                let dir = Path::new(req_str(p, "chatsDir")?);
                let id = req_str(p, "id")?;
                Ok(serde_json::to_value(get_chat(dir, id))?)
            }
            "knowledge.history.save" => {
                let dir = Path::new(req_str(p, "chatsDir")?);
                let chat = p
                    .get("chat")
                    .ok_or_else(|| anyhow::anyhow!("Missing chat"))?;
                Ok(json!(save_chat(dir, chat)))
            }
            "knowledge.history.remove" => {
                let dir = Path::new(req_str(p, "chatsDir")?);
                let id = req_str(p, "id")?;
                Ok(json!(remove_chat(dir, id)))
            }
            "knowledge.history.search" => {
                let dir = Path::new(req_str(p, "chatsDir")?);
                let query = opt_str(p, "query").unwrap_or("");
                let limit = opt_usize(p, "limit").unwrap_or(40);
                let mut guard = self
                    .history_index
                    .lock()
                    .map_err(|_| anyhow::anyhow!("HistoryIndex lock poisoned"))?;
                Ok(serde_json::to_value(guard.search(dir, query, limit))?)
            }
            "knowledge.projects.clean_name" => {
                Ok(json!(clean_name(opt_str(p, "raw").unwrap_or(""))))
            }
            "knowledge.projects.folder_name" => {
                Ok(json!(folder_name(opt_str(p, "name").unwrap_or(""))))
            }
            "knowledge.projects.load_state" => {
                let file = Path::new(req_str(p, "file")?);
                Ok(serde_json::to_value(load_state(file))?)
            }
            "knowledge.projects.save_state" => {
                let file = Path::new(req_str(p, "file")?);
                let state: ProjectsState =
                    serde_json::from_value(p.get("state").cloned().unwrap_or_else(|| json!({})))?;
                save_state(file, &state).map_err(|e| anyhow::anyhow!("{e}"))?;
                Ok(json!(true))
            }
            "knowledge.projects.ensure" => {
                let state_file = Path::new(req_str(p, "stateFile")?);
                let base_dir = Path::new(req_str(p, "baseDir")?);
                let suggested = opt_str(p, "suggestedName").unwrap_or("Design System");
                let uid = req_str(p, "uid")?;
                let (created, project) = ensure_project(state_file, base_dir, suggested, uid)
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                Ok(json!({ "created": created, "project": project }))
            }
            "knowledge.projects.op" => {
                let cmd = req_str(p, "cmd")?;
                let state_file = Path::new(opt_str(p, "file").unwrap_or(""));
                let legacy_path = opt_str(p, "legacy").filter(|s| !s.is_empty()).map(Path::new);
                let base_dir = Path::new(opt_str(p, "base").unwrap_or(""));
                let uid = opt_str(p, "uid").unwrap_or("p1");
                let args = p.get("args").unwrap_or(&Value::Null);
                Ok(zenith_knowledge::projects::projects_op(
                    cmd,
                    state_file,
                    legacy_path,
                    base_dir,
                    args,
                    uid,
                ))
            }
            "knowledge.automations.parse_schedule" => {
                let text = req_str(p, "text")?;
                match parse_schedule(text) {
                    Ok(parsed) => {
                        let (every, daily) = match parsed.cadence {
                            Cadence::Every { minutes } => {
                                (json!({ "minutes": minutes }), Value::Null)
                            }
                            Cadence::Daily { at } => (Value::Null, json!({ "at": at })),
                        };
                        Ok(json!({
                            "ok": true,
                            "changes": parsed.changes,
                            "every": every,
                            "daily": daily,
                            "prompt": parsed.prompt,
                            "name": parsed.name,
                        }))
                    }
                    Err(msg) => Ok(json!({ "error": msg })),
                }
            }
            "knowledge.automations.next_run_ms" => {
                let cadence: Cadence =
                    serde_json::from_value(p.get("cadence").cloned().unwrap_or_else(|| json!({})))?;
                let base_ms = p.get("baseMs").and_then(Value::as_i64).unwrap_or(0);
                Ok(json!(next_run_ms(&cadence, base_ms)))
            }
            "knowledge.automations.when_of" => Ok(json!(zenith_knowledge::automations::when_of(
                p.get("task").unwrap_or(&Value::Null)
            ))),
            "knowledge.automations.next_run_of" => Ok(json!(
                zenith_knowledge::automations::next_run_of(p.get("task").unwrap_or(&Value::Null))
            )),
            "knowledge.automations.clean_task" => Ok(
                zenith_knowledge::automations::clean_task(
                    p.get("task").unwrap_or(&Value::Null),
                    p.get("nowMs").and_then(Value::as_i64).unwrap_or(0),
                )
                .unwrap_or(Value::Null),
            ),
            "knowledge.automations.view_task" => {
                let queued = opt_str_vec(p, "queued");
                Ok(zenith_knowledge::automations::view_task(
                    p.get("task").unwrap_or(&Value::Null),
                    opt_str(p, "running").unwrap_or(""),
                    &queued,
                ))
            }
            "knowledge.automations.load" => {
                let f = opt_str(p, "file").filter(|s| !s.is_empty()).map(Path::new);
                let now_ms = p.get("nowMs").and_then(Value::as_i64).unwrap_or(0);
                Ok(zenith_knowledge::automations::load_state_file(f, now_ms))
            }
            "knowledge.automations.save" => {
                let f = opt_str(p, "file").filter(|s| !s.is_empty()).map(Path::new);
                zenith_knowledge::automations::save_state_file(
                    f,
                    p.get("data").unwrap_or(&Value::Null),
                );
                Ok(json!(true))
            }
            "knowledge.automations.pick_due" => {
                let queued = opt_str_vec(p, "queued");
                let now_ms = p.get("nowMs").and_then(Value::as_i64).unwrap_or(0);
                Ok(zenith_knowledge::automations::pick_due_task(
                    p.get("data").unwrap_or(&Value::Null),
                    &queued,
                    now_ms,
                )
                .unwrap_or(Value::Null))
            }
            "knowledge.brain.validate_name" => {
                Ok(json!(validate_brain_name(opt_str(p, "raw").unwrap_or(""))))
            }
            "knowledge.brain.safe_note_rel" => {
                Ok(json!(safe_note_rel(opt_str(p, "raw").unwrap_or(""))))
            }
            "knowledge.brain.extract_wikilinks" => {
                let md = opt_str(p, "markdown").unwrap_or("");
                Ok(serde_json::to_value(extract_wikilinks(md))?)
            }
            "knowledge.brain.scan" => {
                let dir = Path::new(req_str(p, "brainDir")?);
                Ok(serde_json::to_value(scan_brain(dir))?)
            }
            "knowledge.brain.names" => {
                let proj = Path::new(req_str(p, "project")?);
                Ok(json!(kb_brain::brain_names(proj)))
            }
            "knowledge.brain.resolve_name" => {
                let proj = Path::new(req_str(p, "project")?);
                Ok(json!(kb_brain::resolve_name(
                    proj,
                    opt_str(p, "id"),
                    opt_str(p, "selected")
                )))
            }
            "knowledge.brain.fresh_name" => {
                let proj = Path::new(req_str(p, "project")?);
                Ok(json!(kb_brain::fresh_name(
                    opt_str(p, "base").unwrap_or("Untitled brain"),
                    proj
                )))
            }
            "knowledge.brain.brains" => {
                let proj = Path::new(req_str(p, "project")?);
                Ok(Value::Array(kb_brain::list_brains(proj)))
            }
            "knowledge.brain.create_brain" => {
                let proj = Path::new(req_str(p, "project")?);
                Ok(kb_brain::create_brain(
                    proj,
                    opt_str(p, "name").unwrap_or(""),
                    opt_str(p, "purpose").unwrap_or(""),
                ))
            }
            "knowledge.brain.rename_brain" => {
                let proj = Path::new(req_str(p, "project")?);
                Ok(kb_brain::rename_brain(
                    proj,
                    opt_str(p, "id"),
                    opt_str(p, "name").unwrap_or(""),
                    opt_str(p, "selected"),
                ))
            }
            "knowledge.brain.move_brain" => {
                let from_proj = Path::new(req_str(p, "fromProject")?);
                let to_proj = Path::new(req_str(p, "toProject")?);
                Ok(kb_brain::move_brain(from_proj, opt_str(p, "id"), to_proj))
            }
            "knowledge.brain.list" => {
                let proj = Path::new(req_str(p, "project")?);
                Ok(kb_brain::list_notes(
                    proj,
                    opt_str(p, "id"),
                    opt_str(p, "selected"),
                    opt_str(p, "folder").unwrap_or(""),
                    p.get("namesOnly").and_then(Value::as_bool).unwrap_or(false),
                ))
            }
            "knowledge.brain.read" => {
                let proj = Path::new(req_str(p, "project")?);
                Ok(kb_brain::read_note(
                    proj,
                    opt_str(p, "id"),
                    opt_str(p, "selected"),
                    opt_str(p, "path").unwrap_or(""),
                ))
            }
            "knowledge.brain.write" => {
                let proj = Path::new(req_str(p, "project")?);
                let input = p.get("input").cloned().unwrap_or_else(|| json!({}));
                Ok(kb_brain::write_note(proj, opt_str(p, "selected"), &input))
            }
            "knowledge.brain.create" => {
                let proj = Path::new(req_str(p, "project")?);
                let input = p.get("input").cloned().unwrap_or_else(|| json!({}));
                Ok(kb_brain::create_note(proj, opt_str(p, "selected"), &input))
            }
            "knowledge.brain.remove" => {
                let proj = Path::new(req_str(p, "project")?);
                Ok(kb_brain::remove_note(
                    proj,
                    opt_str(p, "id"),
                    opt_str(p, "selected"),
                    opt_str(p, "path").unwrap_or(""),
                ))
            }
            "knowledge.brain.mkdir" => {
                let proj = Path::new(req_str(p, "project")?);
                Ok(kb_brain::mkdir_folder(
                    proj,
                    opt_str(p, "id"),
                    opt_str(p, "selected"),
                    opt_str(p, "folder").unwrap_or(""),
                ))
            }
            "knowledge.brain.search" => {
                let proj = Path::new(req_str(p, "project")?);
                Ok(Value::Array(kb_brain::search_brains(
                    proj,
                    opt_str(p, "query").unwrap_or(""),
                    opt_usize(p, "limit").unwrap_or(8),
                    opt_str(p, "id"),
                )))
            }
            "knowledge.brain.digest" => {
                let proj = Path::new(req_str(p, "project")?);
                Ok(json!(kb_brain::digest(proj, opt_str(p, "selected"))))
            }
            "knowledge.brain.graph" => {
                let proj = Path::new(req_str(p, "project")?);
                Ok(kb_brain::graph(
                    proj,
                    opt_str(p, "id"),
                    opt_str(p, "selected"),
                ))
            }
            "knowledge.brain.dead_links" => {
                let proj = Path::new(req_str(p, "project")?);
                Ok(json!(kb_brain::dead_links(
                    proj,
                    opt_str(p, "id"),
                    opt_str(p, "selected"),
                    opt_str(p, "path").unwrap_or("")
                )))
            }
            "knowledge.brain.groups" => {
                let proj = Path::new(req_str(p, "project")?);
                Ok(kb_brain::get_groups(
                    proj,
                    opt_str(p, "id"),
                    opt_str(p, "selected"),
                ))
            }
            "knowledge.brain.save_groups" => {
                let proj = Path::new(req_str(p, "project")?);
                let list = p
                    .get("list")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                Ok(kb_brain::save_groups(
                    proj,
                    opt_str(p, "id"),
                    opt_str(p, "selected"),
                    &list,
                ))
            }
            "knowledge.brain.set_group" => {
                let proj = Path::new(req_str(p, "project")?);
                let input = p.get("input").cloned().unwrap_or_else(|| json!({}));
                Ok(kb_brain::set_group(
                    proj,
                    opt_str(p, "id"),
                    opt_str(p, "selected"),
                    &input,
                ))
            }
            "knowledge.brain.remove_group" => {
                let proj = Path::new(req_str(p, "project")?);
                let input = p.get("input").cloned().unwrap_or_else(|| json!({}));
                Ok(kb_brain::remove_group(
                    proj,
                    opt_str(p, "id"),
                    opt_str(p, "selected"),
                    &input,
                ))
            }
            "knowledge.brain.ensure_kind_groups" => {
                let proj = Path::new(req_str(p, "project")?);
                Ok(kb_brain::ensure_kind_groups(
                    proj,
                    opt_str(p, "id"),
                    opt_str(p, "selected"),
                ))
            }
            "knowledge.brain.tag_of" => {
                Ok(json!(kb_brain::tag_of(opt_str(p, "raw").unwrap_or(""))))
            }
            "knowledge.brain.file_name_of" => Ok(json!(kb_brain::file_name_of(
                opt_str(p, "title").unwrap_or("")
            ))),
            "knowledge.brain.split_text" => {
                let (head, body, has) = kb_brain::split_text(opt_str(p, "text").unwrap_or(""));
                Ok(json!({ "head": head, "body": body, "has": has }))
            }
            "knowledge.brain.seed_notes" => {
                let root = Path::new(req_str(p, "root")?);
                let today = opt_str(p, "today").unwrap_or("");
                Ok(Value::Array(kb_brain::seed_notes_for_workspace(root, today)))
            }
            "knowledge.brain.tool_call" => {
                let project = Path::new(req_str(p, "project")?);
                let selected = opt_str(p, "selected");
                let name = req_str(p, "name")?;
                let args = p.get("args").unwrap_or(&Value::Null);
                let by = opt_str(p, "by").unwrap_or("agent");
                Ok(kb_brain::tool_call(project, selected, name, args, by))
            }
            "knowledge.library.query" => {
                let b_skills = Path::new(req_str(p, "builtinSkillsDir")?);
                let b_presets = Path::new(req_str(p, "builtinPresetsDir")?);
                let e_skills = opt_str(p, "extSkillsDir").map(Path::new);
                let e_presets = opt_str(p, "extPresetsDir").map(Path::new);
                let extra_skills: Vec<SkillDoc> = p
                    .get("extraSkills")
                    .cloned()
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default();
                let extra_presets: Vec<PresetDoc> = p
                    .get("extraPresets")
                    .cloned()
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default();
                let skills = kb_library::load_skills_with_extras(b_skills, e_skills, &extra_skills);
                let op_name = req_str(p, "op")?;
                let ids = opt_str_vec(p, "ids");
                let brain = p.get("brain").and_then(Value::as_bool).unwrap_or(false);
                let query = opt_str(p, "query").unwrap_or("");
                match op_name {
                    "known" => Ok(json!(kb_library::known_ids(&skills, &ids))),
                    "unknown" => Ok(json!(kb_library::unknown_ids(&skills, &ids))),
                    "skillText" => Ok(json!(kb_library::skill_text(&skills, &ids))),
                    "presetList" => {
                        let presets = kb_library::load_presets(b_presets, e_presets, &skills, &extra_presets);
                        Ok(json!(kb_library::preset_list_text(&presets)))
                    }
                    "skillList" => {
                        let has_ids = p.get("ids").is_some_and(Value::is_array);
                        let lines: Vec<String> = skills
                            .iter()
                            .filter(|k| {
                                if has_ids {
                                    ids.iter().any(|x| x == &k.id)
                                } else {
                                    !k.brain || brain
                                }
                            })
                            .map(|k| {
                                let mark = if let Some(ref plug) = k.plugin {
                                    format!(" [plugin: {plug}]")
                                } else if k.source == "extension" {
                                    " [extension]".to_string()
                                } else {
                                    String::new()
                                };
                                let label = if k.use_for.is_empty() { &k.title } else { &k.use_for };
                                format!("- {}{mark}: {label}", k.id)
                            })
                            .collect();
                        Ok(json!(lines.join("\n")))
                    }
                    "compactSkillList" => Ok(json!(kb_library::compact_skill_list_text(&skills, query, brain))),
                    _ => bail!("Unknown knowledge.library.query op: {op_name}"),
                }
            }
            "knowledge.library.parse_frontmatter" => {
                let text = req_str(p, "text")?;
                let res = parse_frontmatter(text)
                    .map(|(meta, body)| json!({ "meta": meta, "body": body }));
                Ok(json!(res))
            }
            "knowledge.library.load_all" => {
                let b_skills = Path::new(req_str(p, "builtinSkillsDir")?);
                let b_presets = Path::new(req_str(p, "builtinPresetsDir")?);
                let e_skills = opt_str(p, "extSkillsDir").map(Path::new);
                let e_presets = opt_str(p, "extPresetsDir").map(Path::new);
                let extra_skills: Vec<SkillDoc> = p
                    .get("extraSkills")
                    .cloned()
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default();
                let extra_presets: Vec<PresetDoc> = p
                    .get("extraPresets")
                    .cloned()
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default();
                let skills = kb_library::load_skills_with_extras(b_skills, e_skills, &extra_skills);
                let presets =
                    kb_library::load_presets(b_presets, e_presets, &skills, &extra_presets);
                Ok(json!({ "skills": skills, "presets": presets }))
            }
            "knowledge.library.save_skill" => {
                let b_skills = Path::new(req_str(p, "builtinSkillsDir")?);
                let e_skills = Path::new(req_str(p, "extSkillsDir")?);
                let extra_skills: Vec<SkillDoc> = p
                    .get("extraSkills")
                    .cloned()
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default();
                let spec = p.get("spec").cloned().unwrap_or_else(|| json!({}));
                let replace = p.get("replace").and_then(Value::as_bool).unwrap_or(false);
                Ok(kb_library::save_skill(
                    b_skills,
                    e_skills,
                    &extra_skills,
                    &spec,
                    replace,
                ))
            }
            "knowledge.library.save_preset" => {
                let presets_dir = Path::new(req_str(p, "presetsDir")?);
                let spec: PresetDoc =
                    serde_json::from_value(p.get("spec").cloned().unwrap_or_else(|| json!({})))?;
                match kb_library::save_preset(presets_dir, &spec) {
                    Ok(file) => Ok(
                        json!({ "ok": true, "id": spec.id, "file": file.to_string_lossy().into_owned(), "preset": spec }),
                    ),
                    Err(e) => Ok(json!({ "error": e })),
                }
            }
            "knowledge.library.delete_preset" => {
                let b_presets = Path::new(req_str(p, "builtinPresetsDir")?);
                let e_presets = Path::new(req_str(p, "extPresetsDir")?);
                let b_skills = Path::new(req_str(p, "builtinSkillsDir")?);
                let e_skills = opt_str(p, "extSkillsDir").map(Path::new);
                let id = req_str(p, "id")?;
                match kb_library::delete_preset(b_presets, e_presets, b_skills, e_skills, id) {
                    Ok(reverted) => Ok(json!({ "ok": true, "id": id, "reverted": reverted })),
                    Err(e) => Ok(json!({ "error": e })),
                }
            }
            "knowledge.library.search_skills" => {
                let builtin = Path::new(req_str(p, "builtinDir")?);
                let ext = opt_str(p, "extensionDir").map(Path::new);
                let query = opt_str(p, "query").unwrap_or("");
                let brain = p.get("brain").and_then(Value::as_bool).unwrap_or(false);
                let limit = opt_usize(p, "limit").unwrap_or(20);
                let docs = load_skills(builtin, ext);
                let hits = search_skills(&docs, query, brain, limit);
                Ok(serde_json::to_value(hits)?)
            }
            "knowledge.library.smart_search" => {
                let builtin = Path::new(req_str(p, "builtinDir")?);
                let ext = opt_str(p, "extensionDir").map(Path::new);
                let extra_skills: Vec<SkillDoc> = p
                    .get("extraSkills")
                    .cloned()
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default();
                let query = opt_str(p, "query").unwrap_or("");
                let tags = opt_str_vec(p, "tags");
                let brain = p.get("brain").and_then(Value::as_bool).unwrap_or(false);
                let limit = opt_usize(p, "limit").unwrap_or(8);
                let docs = kb_library::load_skills_with_extras(builtin, ext, &extra_skills);
                let res = kb_library::smart_search_skills(&docs, query, &tags, brain, limit);
                Ok(serde_json::to_value(res)?)
            }
            "knowledge.library.skill_tree" => {
                let builtin = Path::new(req_str(p, "builtinSkillsDir")?);
                let ext = opt_str(p, "extSkillsDir").filter(|s| !s.is_empty()).map(Path::new);
                let extra_skills: Vec<SkillDoc> = p
                    .get("extraSkills")
                    .cloned()
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default();
                Ok(kb_library::skill_tree(builtin, ext, &extra_skills))
            }
            "knowledge.library.read_skill_file" => {
                let builtin = Path::new(req_str(p, "builtinSkillsDir")?);
                let ext = opt_str(p, "extSkillsDir").filter(|s| !s.is_empty()).map(Path::new);
                let id = req_str(p, "id")?;
                let rel = opt_str(p, "path").unwrap_or("SKILL.md");
                Ok(kb_library::read_skill_file(builtin, ext, id, rel))
            }
            "knowledge.library.write_skill_file" => {
                let builtin = Path::new(req_str(p, "builtinSkillsDir")?);
                let ext = Path::new(req_str(p, "extSkillsDir")?);
                let id = req_str(p, "id")?;
                let rel = opt_str(p, "path").unwrap_or("SKILL.md");
                let content = req_str(p, "content")?;
                Ok(kb_library::write_skill_file(builtin, ext, id, rel, content))
            }
            "knowledge.library.patch_skill_file" => {
                let builtin = Path::new(req_str(p, "builtinSkillsDir")?);
                let ext = Path::new(req_str(p, "extSkillsDir")?);
                let id = req_str(p, "id")?;
                let rel = opt_str(p, "path").unwrap_or("SKILL.md");
                let old_str = req_str(p, "oldStr")?;
                let new_str = req_str(p, "newStr")?;
                let replace_all = p.get("replaceAll").and_then(Value::as_bool).unwrap_or(false);
                Ok(kb_library::patch_skill_file(builtin, ext, id, rel, old_str, new_str, replace_all))
            }
            "knowledge.library.rename_skill_entry" => {
                let ext = Path::new(req_str(p, "extSkillsDir")?);
                let old_id = req_str(p, "oldId")?;
                let new_id = opt_str(p, "newId");
                let old_path = opt_str(p, "oldPath");
                let new_path = opt_str(p, "newPath");
                Ok(kb_library::rename_skill_entry(ext, old_id, new_id, old_path, new_path))
            }
            "knowledge.library.delete_skill_entry" => {
                let builtin = Path::new(req_str(p, "builtinSkillsDir")?);
                let ext = Path::new(req_str(p, "extSkillsDir")?);
                let id = req_str(p, "id")?;
                let rel = opt_str(p, "path");
                Ok(kb_library::delete_skill_entry(builtin, ext, id, rel))
            }
            "knowledge.library.validate_skill" => {
                let builtin = Path::new(req_str(p, "builtinSkillsDir")?);
                let ext = opt_str(p, "extSkillsDir").filter(|s| !s.is_empty()).map(Path::new);
                let id = req_str(p, "id")?;
                Ok(kb_library::validate_skill(builtin, ext, id))
            }
            "knowledge.library.load_studio_skills" => {
                let studio = opt_str(p, "studioDir").filter(|s| !s.is_empty()).map(Path::new);
                let fallbacks = opt_str_vec(p, "fallbackIds");
                let builtin = Path::new(req_str(p, "builtinSkillsDir")?);
                let ext = opt_str(p, "extSkillsDir").filter(|s| !s.is_empty()).map(Path::new);
                let extra = p.get("extraSkills").and_then(Value::as_array).cloned().unwrap_or_default();
                Ok(serde_json::to_value(kb_library::load_studio_skills(
                    studio, &fallbacks, builtin, ext, &extra,
                ))?)
            }
            "knowledge.library.search_studio_skills" => {
                let skills = p.get("skills").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
                let query = opt_str(p, "query").unwrap_or("");
                let limit = opt_usize(p, "limit").unwrap_or(10);
                Ok(Value::Array(kb_library::search_studio_skills(skills, query, limit)))
            }
            "knowledge.governance.extract_rules" => {
                let id = req_str(p, "id")?;
                let title = opt_str(p, "title").unwrap_or("");
                let body = opt_str(p, "body").unwrap_or("");
                let rules = opt_str_vec(p, "rules");
                Ok(serde_json::to_value(
                    zenith_knowledge::governance::extract_skill_rules(id, title, body, &rules),
                )?)
            }
            "knowledge.governance.verify_active_skills" => {
                let active: Vec<zenith_knowledge::governance::ActiveSkillRecord> = p
                    .get("activeSkills")
                    .cloned()
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default();
                let final_text = opt_str(p, "finalText").unwrap_or("");
                let tools_used = opt_str_vec(p, "toolsUsed");
                let mutated = p.get("mutatedFiles").and_then(Value::as_bool).unwrap_or(false);
                Ok(serde_json::to_value(
                    zenith_knowledge::governance::verify_active_skills(
                        &active,
                        final_text,
                        &tools_used,
                        mutated,
                    ),
                )?)
            }
            "knowledge.governance.scan_observations" => {
                let obs_dir = Path::new(req_str(p, "obsDir")?);
                Ok(zenith_knowledge::governance::scan_observations(obs_dir))
            }
            "knowledge.governance.detect_and_log_signals" => {
                let obs_dir = Path::new(req_str(p, "obsDir")?);
                let user_text = opt_str(p, "userText").unwrap_or("");
                let active_skills = opt_str_vec(p, "activeSkills");
                let missed_queries = opt_str_vec(p, "missedQueries");
                let violations: Vec<zenith_knowledge::governance::SkillViolation> = p
                    .get("violations")
                    .cloned()
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default();
                Ok(zenith_knowledge::governance::detect_and_log_signals(
                    obs_dir,
                    user_text,
                    &active_skills,
                    &missed_queries,
                    &violations,
                ))
            }
            "knowledge.governance.propose_update" => {
                let builtin = Path::new(req_str(p, "builtinSkillsDir")?);
                let ext = opt_str(p, "extSkillsDir").filter(|s| !s.is_empty()).map(Path::new);
                let obs_dir = Path::new(req_str(p, "obsDir")?);
                let obs_id = req_str(p, "obsId")?;
                Ok(zenith_knowledge::governance::propose_skill_update(
                    builtin, ext, obs_dir, obs_id,
                ))
            }
            "knowledge.governance.approve_proposal" => {
                let builtin = Path::new(req_str(p, "builtinSkillsDir")?);
                let ext = Path::new(req_str(p, "extSkillsDir")?);
                let obs_dir = Path::new(req_str(p, "obsDir")?);
                let obs_id = req_str(p, "obsId")?;
                Ok(zenith_knowledge::governance::approve_skill_proposal(
                    builtin, ext, obs_dir, obs_id,
                ))
            }
            "knowledge.governance.dismiss_proposal" => {
                let obs_dir = Path::new(req_str(p, "obsDir")?);
                let obs_id = req_str(p, "obsId")?;
                let reason = opt_str(p, "reason");
                Ok(zenith_knowledge::governance::dismiss_skill_proposal(
                    obs_dir, obs_id, reason,
                ))
            }
            "knowledge.tasks.parse_item" => {
                let line = opt_str(p, "line").unwrap_or("");
                let no =
                    isize::try_from(p.get("no").and_then(Value::as_i64).unwrap_or(0)).unwrap_or(0);
                Ok(serde_json::to_value(brain_tasks::parse_item(line, no))?)
            }
            "knowledge.tasks.parse_doc" => {
                let body = opt_str(p, "body").unwrap_or("");
                Ok(serde_json::to_value(brain_tasks::parse_doc(body))?)
            }
            "knowledge.tasks.serialize_doc" => {
                let doc: ParsedTaskDoc = serde_json::from_value(
                    p.get("doc")
                        .cloned()
                        .unwrap_or_else(|| json!({"lines":[],"items":[]})),
                )?;
                let log = opt_str(p, "log");
                let clock = opt_str(p, "clock").unwrap_or("00:00");
                Ok(json!(brain_tasks::serialize_doc(&doc, log, clock)))
            }
            "knowledge.tasks.count_of" => {
                let items: Vec<brain_tasks::BrainTaskItem> =
                    serde_json::from_value(p.get("items").cloned().unwrap_or_else(|| json!([])))?;
                Ok(serde_json::to_value(brain_tasks::count_of(&items))?)
            }
            "knowledge.tasks.progress" => {
                let items: Vec<brain_tasks::BrainTaskItem> =
                    serde_json::from_value(p.get("items").cloned().unwrap_or_else(|| json!([])))?;
                Ok(json!(brain_tasks::progress(&items)))
            }
            "knowledge.tasks.run" => dispatch_knowledge_tasks(p),
            _ if op.starts_with("knowledge.talk.") => dispatch_knowledge_talk(op, p),
            _ => bail!("Unknown knowledge RPC operation: {op}"),
        }
    }

    #[allow(clippy::too_many_lines)]
    async fn dispatch_tools(&self, op: &str, p: &Value) -> Result<Value> {
        match op {
            "tools.web.validate_public_url" => {
                let raw = req_str(p, "url")?;
                match validate_public_url(raw) {
                    Ok(cleaned) => Ok(json!({ "ok": true, "url": cleaned })),
                    Err(e) => Ok(json!({ "ok": false, "error": e })),
                }
            }
            "tools.web.html_to_text" => {
                let html = opt_str(p, "html").unwrap_or("");
                let (title, text) = html_to_text(html);
                Ok(json!({ "title": title, "text": text }))
            }
            "tools.fs.forget" => {
                let agent_id = opt_str(p, "agentId").unwrap_or("main");
                let mut guard = self
                    .fs_tools
                    .lock()
                    .map_err(|_| anyhow::anyhow!("FsToolEngine lock poisoned"))?;
                guard.forget(agent_id);
                Ok(json!(true))
            }
            "tools.fs.locate" => {
                let root = opt_str(p, "root").map(PathBuf::from);
                let extra = opt_str_vec(p, "extraReadRoots")
                    .into_iter()
                    .map(PathBuf::from)
                    .collect::<Vec<_>>();
                let home = opt_str(p, "homeDir").map(PathBuf::from);
                let allow_extra = p
                    .get("allowExtra")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let raw_path = opt_str(p, "path").unwrap_or(".");
                let guard = self
                    .fs_tools
                    .lock()
                    .map_err(|_| anyhow::anyhow!("FsToolEngine lock poisoned"))?;
                let loc = guard
                    .locate(
                        root.as_deref(),
                        &extra,
                        home.as_deref(),
                        raw_path,
                        allow_extra,
                    )
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                Ok(serde_json::to_value(loc)?)
            }
            "tools.fs.read" => {
                let agent_id = opt_str(p, "agentId").unwrap_or("main");
                let root = opt_str(p, "root").map(PathBuf::from);
                let extra = opt_str_vec(p, "extraReadRoots")
                    .into_iter()
                    .map(PathBuf::from)
                    .collect::<Vec<_>>();
                let home = opt_str(p, "homeDir").map(PathBuf::from);
                let allow_extra = p
                    .get("allowExtra")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let allow_outside = p
                    .get("allowOutside")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let raw_path = req_str(p, "path")?;
                let offset = opt_usize(p, "offset");
                let limit = opt_usize(p, "limit");
                let mut guard = self
                    .fs_tools
                    .lock()
                    .map_err(|_| anyhow::anyhow!("FsToolEngine lock poisoned"))?;
                let loc = guard
                    .locate(
                        root.as_deref(),
                        &extra,
                        home.as_deref(),
                        raw_path,
                        allow_extra,
                    )
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                if loc.outside && !allow_outside {
                    bail!("Path is outside the workspace: {raw_path}");
                }
                let out = guard
                    .read(agent_id, root.as_deref(), &loc.abs, &loc.rel, offset, limit)
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                Ok(json!({ "rel": loc.rel, "outside": loc.outside, "output": out }))
            }
            "tools.fs.write" => {
                let agent_id = opt_str(p, "agentId").unwrap_or("main");
                let root = opt_str(p, "root").map(PathBuf::from);
                let home = opt_str(p, "homeDir").map(PathBuf::from);
                let allow_outside = p
                    .get("allowOutside")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let raw_path = req_str(p, "path")?;
                let content = req_str(p, "content")?;
                let append = p.get("append").and_then(Value::as_bool).unwrap_or(false);
                let mut guard = self
                    .fs_tools
                    .lock()
                    .map_err(|_| anyhow::anyhow!("FsToolEngine lock poisoned"))?;
                let loc = guard
                    .locate(root.as_deref(), &[], home.as_deref(), raw_path, false)
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                if loc.outside && !allow_outside {
                    bail!("Path is outside the workspace: {raw_path}");
                }
                let out = guard
                    .write(
                        agent_id,
                        root.as_deref(),
                        &loc.abs,
                        &loc.rel,
                        content,
                        append,
                    )
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                Ok(json!({ "rel": loc.rel, "output": out }))
            }
            "tools.fs.edit" => {
                let agent_id = opt_str(p, "agentId").unwrap_or("main");
                let root = opt_str(p, "root").map(PathBuf::from);
                let home = opt_str(p, "homeDir").map(PathBuf::from);
                let allow_outside = p
                    .get("allowOutside")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let raw_path = req_str(p, "path")?;
                let old_s = req_str(p, "oldString")?;
                let new_s = req_str(p, "newString")?;
                let replace_all = p
                    .get("replaceAll")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let mut guard = self
                    .fs_tools
                    .lock()
                    .map_err(|_| anyhow::anyhow!("FsToolEngine lock poisoned"))?;
                let loc = guard
                    .locate(root.as_deref(), &[], home.as_deref(), raw_path, false)
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                if loc.outside && !allow_outside {
                    bail!("Path is outside the workspace: {raw_path}");
                }
                let out = guard
                    .edit(
                        agent_id,
                        root.as_deref(),
                        &loc.abs,
                        &loc.rel,
                        old_s,
                        new_s,
                        replace_all,
                    )
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                Ok(json!({ "rel": loc.rel, "output": out }))
            }
            "tools.fs.apply_patch" => {
                let agent_id = opt_str(p, "agentId").unwrap_or("main");
                let root = opt_str(p, "root").map(PathBuf::from);
                let home = opt_str(p, "homeDir").map(PathBuf::from);
                let allow_outside = p
                    .get("allowOutside")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let patch_text = req_str(p, "patch")?;
                let mut guard = self
                    .fs_tools
                    .lock()
                    .map_err(|_| anyhow::anyhow!("FsToolEngine lock poisoned"))?;
                let out = guard
                    .apply_patch_with_options(
                        agent_id,
                        root.as_deref(),
                        home.as_deref(),
                        patch_text,
                        allow_outside,
                    )
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                Ok(json!({ "output": out }))
            }
            "tools.fs.list_dir" => {
                let root = opt_str(p, "root").map(PathBuf::from);
                let extra = opt_str_vec(p, "extraReadRoots")
                    .into_iter()
                    .map(PathBuf::from)
                    .collect::<Vec<_>>();
                let home = opt_str(p, "homeDir").map(PathBuf::from);
                let raw_path = opt_str(p, "path").unwrap_or(".");
                let depth = opt_usize(p, "depth").unwrap_or(2).clamp(1, 5);
                let allow_extra = p
                    .get("allowExtra")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let allow_outside = p
                    .get("allowOutside")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let guard = self
                    .fs_tools
                    .lock()
                    .map_err(|_| anyhow::anyhow!("FsToolEngine lock poisoned"))?;
                let loc = guard
                    .locate(
                        root.as_deref(),
                        &extra,
                        home.as_deref(),
                        raw_path,
                        allow_extra,
                    )
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                if loc.outside && !allow_outside {
                    bail!("Path is outside the workspace: {raw_path}");
                }
                let out = guard
                    .list_dir(&loc.abs, &loc.rel, depth)
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                Ok(json!({ "rel": loc.rel, "output": out }))
            }
            "tools.fs.glob_files" => {
                let root = opt_str(p, "root").map(PathBuf::from);
                let home = opt_str(p, "homeDir").map(PathBuf::from);
                let extra = opt_str_vec(p, "extraReadRoots")
                    .into_iter()
                    .map(PathBuf::from)
                    .collect::<Vec<_>>();
                let allow_extra = p
                    .get("allowExtra")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let allow_outside = p
                    .get("allowOutside")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let raw_path = opt_str(p, "path").unwrap_or(".");
                let pattern = req_str(p, "pattern")?;
                let guard = self
                    .fs_tools
                    .lock()
                    .map_err(|_| anyhow::anyhow!("FsToolEngine lock poisoned"))?;
                let loc = guard
                    .locate(
                        root.as_deref(),
                        &extra,
                        home.as_deref(),
                        raw_path,
                        allow_extra,
                    )
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                if loc.outside && !allow_outside {
                    bail!("Path is outside the workspace: {raw_path}");
                }
                let base = root.as_deref().unwrap_or(&loc.abs);
                let out = guard
                    .glob_files(base, &loc.abs, pattern)
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                Ok(json!({ "output": out }))
            }
            "tools.fs.grep" => {
                let root = opt_str(p, "root").map(PathBuf::from);
                let home = opt_str(p, "homeDir").map(PathBuf::from);
                let extra = opt_str_vec(p, "extraReadRoots")
                    .into_iter()
                    .map(PathBuf::from)
                    .collect::<Vec<_>>();
                let allow_extra = p
                    .get("allowExtra")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let allow_outside = p
                    .get("allowOutside")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let raw_path = opt_str(p, "path").unwrap_or(".");
                let pattern = req_str(p, "pattern")?;
                let include = opt_str(p, "include");
                let ignore_case = p
                    .get("ignoreCase")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let context = opt_usize(p, "context").unwrap_or(0);
                let files_only = p.get("filesOnly").and_then(Value::as_bool).unwrap_or(false);
                let guard = self
                    .fs_tools
                    .lock()
                    .map_err(|_| anyhow::anyhow!("FsToolEngine lock poisoned"))?;
                let loc = guard
                    .locate(
                        root.as_deref(),
                        &extra,
                        home.as_deref(),
                        raw_path,
                        allow_extra,
                    )
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                if loc.outside && !allow_outside {
                    bail!("Path is outside the workspace: {raw_path}");
                }
                let base = root.as_deref().unwrap_or(&loc.abs);
                let out = guard
                    .grep(
                        base,
                        &loc.abs,
                        pattern,
                        include,
                        ignore_case,
                        context,
                        files_only,
                    )
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                Ok(json!({ "output": out }))
            }
            "tools.shell.classify" => {
                let command = opt_str(p, "command").unwrap_or("");
                let (risk, reason) = zenith_tools::shell_tools::classify_command_risk(command);
                Ok(json!({ "risk": risk, "reason": reason }))
            }
            "tools.shell.run" => {
                let agent_id = opt_str(p, "agentId").unwrap_or("main");
                let command = req_str(p, "command")?;
                let cwd = Path::new(req_str(p, "cwd")?);
                let timeout_ms = p.get("timeoutMs").and_then(Value::as_u64).unwrap_or(30_000);
                let background = p
                    .get("background")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let spill_dir = opt_str(p, "spillDir").map(Path::new);
                let out = self
                    .shell
                    .run_shell_with_spill(agent_id, command, cwd, timeout_ms, background, spill_dir)
                    .await
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                Ok(json!({ "output": out }))
            }
            "tools.shell.job_output" => {
                let agent_id = opt_str(p, "agentId").unwrap_or("main");
                let id = req_str(p, "id")?;
                let wait_ms = p.get("waitMs").and_then(Value::as_u64).unwrap_or(0);
                let out = self
                    .shell
                    .job_output(agent_id, id, wait_ms)
                    .await
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                Ok(json!({ "output": out }))
            }
            "tools.shell.job_input" => {
                let agent_id = opt_str(p, "agentId").unwrap_or("main");
                let id = req_str(p, "id")?;
                let chars = opt_str(p, "chars").unwrap_or("");
                let wait_ms = p.get("waitMs").and_then(Value::as_u64).unwrap_or(1000);
                let out = self
                    .shell
                    .job_input(agent_id, id, chars, wait_ms)
                    .await
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                Ok(json!({ "output": out }))
            }
            "tools.shell.job_kill" => {
                let agent_id = opt_str(p, "agentId").unwrap_or("main");
                let id = req_str(p, "id")?;
                let out = self
                    .shell
                    .job_kill(agent_id, id)
                    .await
                    .map_err(|e| anyhow::anyhow!("{e}"))?;
                Ok(json!({ "output": out }))
            }
            "tools.shell.jobs" => Ok(serde_json::to_value(self.shell.jobs_snapshot().await)?),
            "tools.shell.kill_agent" => {
                let agent_id = req_str(p, "agentId")?;
                Ok(json!(self.shell.kill_agent(agent_id).await))
            }
            "tools.shell.kill_all" => Ok(json!(self.shell.kill_all().await)),
            "tools.mcp.check_endpoint" => {
                let url = opt_str(p, "url").unwrap_or("");
                tools_mcp::check_endpoint(url)
                    .map(|u| json!(u))
                    .map_err(|e| anyhow::anyhow!("{e}"))
            }
            "tools.mcp.check_headers" => {
                let input = p.get("headers").unwrap_or(&Value::Null);
                tools_mcp::check_headers(input)
                    .map(|m| json!(m))
                    .map_err(|e| anyhow::anyhow!("{e}"))
            }
            "tools.mcp.slug_of" => {
                let id = opt_str(p, "id").unwrap_or("");
                Ok(json!(tools_mcp::slug_of(id)))
            }
            "tools.mcp.flatten" => {
                let result = p.get("result").cloned().unwrap_or(Value::Null);
                Ok(tools_mcp::flatten_result(result))
            }
            "tools.mcp.search_tools" => {
                let tools: Vec<tools_mcp::McpToolMeta> =
                    serde_json::from_value(p.get("tools").cloned().unwrap_or_else(|| json!([])))?;
                let query = opt_str(p, "query").unwrap_or("");
                let limit = opt_usize(p, "limit").unwrap_or(30);
                Ok(json!(tools_mcp::search_tools(&tools, query, limit)))
            }
            "tools.mcp.build_defs" => {
                let servers: Vec<tools_mcp::McpServerDefInfo> =
                    serde_json::from_value(p.get("servers").cloned().unwrap_or_else(|| json!([])))?;
                let plan = p.get("plan").and_then(Value::as_bool).unwrap_or(false);
                Ok(Value::Array(tools_mcp::build_mcp_defs(&servers, plan)))
            }
            "tools.mcp.format_instructions" => {
                let entries: Vec<tools_mcp::McpInstructionEntry> =
                    serde_json::from_value(p.get("entries").cloned().unwrap_or_else(|| json!([])))?;
                Ok(json!(tools_mcp::format_instructions(&entries)))
            }
            "tools.mcp.resolve_win_cmd" => {
                let found = req_str(p, "found")?;
                let args = opt_str_vec(p, "args");
                tools_mcp::resolve_win_cmd_quote(found, &args)
                    .map(|q| json!(q))
                    .map_err(|e| anyhow::anyhow!("{e}"))
            }
            "tools.mcp.format_resource_parts" => {
                let uri = opt_str(p, "uri").unwrap_or("");
                let contents = p
                    .get("contents")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                tools_mcp::format_resource_parts(uri, &contents)
                    .map(|s| json!(s))
                    .map_err(|e| anyhow::anyhow!("{e}"))
            }
            "tools.mcp.format_resources_list" => {
                let list = p
                    .get("list")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let templates = p
                    .get("templates")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let query = opt_str(p, "query").unwrap_or("");
                Ok(json!(tools_mcp::format_resources_list(
                    &list, &templates, query
                )))
            }
            "tools.defs.get" => {
                let group = req_str(p, "group")?;
                tools_defs::defs_for(group)
                    .ok_or_else(|| anyhow::anyhow!("Unknown tool schema group: {group}"))
            }
            "tools.web.parse_duck" => {
                let html = opt_str(p, "html").unwrap_or("");
                Ok(Value::Array(parse_duck(html)))
            }
            "tools.web.parse_bing" => {
                let html = opt_str(p, "html").unwrap_or("");
                Ok(Value::Array(parse_bing(html)))
            }
            "tools.web.parse_wikimedia" => {
                let raw = opt_str(p, "raw").unwrap_or("");
                let limit = opt_usize(p, "limit").unwrap_or(6);
                Ok(Value::Array(parse_wikimedia(raw, limit)))
            }
            "tools.web.rewrite_github_blob" => {
                let url = opt_str(p, "url").unwrap_or("");
                Ok(rewrite_github_blob(url).map_or(Value::Null, Value::String))
            }
            "tools.web.compact_github_json" => {
                let url = opt_str(p, "url").unwrap_or("");
                let raw = opt_str(p, "raw").unwrap_or("");
                Ok(compact_github_json(url, raw).map_or(Value::Null, Value::String))
            }
            "tools.web.format_search" => Ok(zenith_tools::web_tools::format_search_results(
                opt_str(p, "query").unwrap_or(""),
                p.get("hits").and_then(Value::as_array).map_or(&[][..], Vec::as_slice),
                opt_usize(p, "limit").unwrap_or(8),
            )),
            "tools.web.format_image" => Ok(zenith_tools::web_tools::format_image_results(
                opt_str(p, "query").unwrap_or(""),
                p.get("items").and_then(Value::as_array).map_or(&[][..], Vec::as_slice),
            )),
            "tools.web.format_fetch_page" => Ok(zenith_tools::web_tools::format_fetch_page(
                opt_str(p, "reqUrl").unwrap_or(""),
                opt_str(p, "finalUrl").unwrap_or(""),
                opt_str(p, "contentType").unwrap_or(""),
                opt_str(p, "raw").unwrap_or(""),
                opt_usize(p, "maxChars").unwrap_or(12_000),
                opt_usize(p, "offset").unwrap_or(0),
            )),
            "tools.view.facts_script" => Ok(json!(tools_view_audit::FACTS_SCRIPT)),
            "tools.view.prep_audit" => Ok(tools_view_audit::prep_audit(p)),
            "tools.view.picture_stats" => {
                let bitmap_b64 = req_str(p, "bitmapBase64")?;
                let w = opt_usize(p, "w").unwrap_or(0);
                let h = opt_usize(p, "h").unwrap_or(0);
                let rect = p.get("rect").and_then(|r| {
                    Some((
                        r.get("x").and_then(Value::as_f64)?,
                        r.get("y").and_then(Value::as_f64)?,
                        r.get("w").and_then(Value::as_f64)?,
                        r.get("h").and_then(Value::as_f64)?,
                    ))
                });
                Ok(tools_view_audit::picture_stats(bitmap_b64, w, h, rect))
            }
            "tools.view.format_audit_report" => {
                let shown = opt_str(p, "shown").unwrap_or("");
                let views = p
                    .get("views")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let width = p.get("width").and_then(Value::as_u64).unwrap_or(1440);
                let height = p.get("height").and_then(Value::as_u64).unwrap_or(900);
                let fits_window = p.get("fitsWindow").and_then(Value::as_bool).unwrap_or(true);
                Ok(json!(tools_view_audit::format_audit_report(
                    shown,
                    &views,
                    width,
                    height,
                    fits_window
                )))
            }
            "tools.view.parse_cdp_event" => Ok(tools_view_audit::parse_cdp_event(
                opt_str(p, "method").unwrap_or(""),
                p.get("params").unwrap_or(&Value::Null),
            )
            .unwrap_or(Value::Null)),
            "tools.view.eval_wrap_forms" => Ok(json!(tools_view_audit::eval_wrap_forms(
                opt_str(p, "code").unwrap_or(""),
            ))),
            "tools.view.finish_page_report" => Ok(json!(tools_view_audit::finish_page_report(
                p.get("out").unwrap_or(&Value::Null),
                &opt_str_vec(p, "errors"),
                &opt_str_vec(p, "warnings"),
                &opt_str_vec(p, "logs"),
                p.get("loaded").and_then(Value::as_bool).unwrap_or(false),
            ))),
            "tools.view.clamp_viewport" => Ok(tools_view_audit::clamp_viewport(p)),
            "tools.view.resolve_inline" => Ok(tools_view_audit::resolve_inline_check(
                opt_str(p, "root").unwrap_or(""),
                usize::try_from(p.get("htmlLen").and_then(Value::as_u64).unwrap_or(0)).unwrap_or(0),
                opt_str(p, "base").unwrap_or(""),
                p.get("pid").and_then(Value::as_u64).unwrap_or(0),
                p.get("seq").and_then(Value::as_u64).unwrap_or(0),
            )),
            "tools.view.resolve_target" => Ok(tools_view_audit::resolve_target_check(
                opt_str(p, "root").unwrap_or(""),
                opt_str(p, "raw").unwrap_or(""),
            )),
            "tools.view.format_console" => Ok(tools_view_audit::format_console_event(
                p.get("level").unwrap_or(&Value::Null),
                opt_str(p, "message").unwrap_or(""),
                opt_str(p, "sourceId").unwrap_or(""),
                p.get("line").and_then(Value::as_u64).unwrap_or(0),
            )),
            "tools.browser.scripts" => Ok(json!({
                "findByIdx": tools_browser::FIND_BY_IDX_HELPER,
                "snapshot": tools_browser::SNAPSHOT_SCRIPT,
            })),
            "tools.browser.is_local_target" => Ok(json!(tools_browser::is_local_target(
                opt_str(p, "url").unwrap_or("")
            ))),
            "tools.browser.format_snapshot" => {
                let snap = p.get("snap").cloned().unwrap_or(Value::Null);
                Ok(tools_browser::format_snapshot(&snap))
            }
            "tools.browser.quick_elements_lines" => {
                let elements = p
                    .get("elements")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                Ok(json!(tools_browser::quick_elements_lines(&elements)))
            }
            "tools.browser.clean_title" => {
                let raw_title = opt_str(p, "rawTitle").unwrap_or("");
                let display_url = opt_str(p, "displayUrl").unwrap_or("");
                let is_newtab = p.get("isNewtab").and_then(Value::as_bool).unwrap_or(false);
                Ok(json!(tools_browser::clean_title(
                    raw_title,
                    display_url,
                    is_newtab
                )))
            }
            "tools.browser.classify_input" => {
                let raw_url = opt_str(p, "url").unwrap_or("");
                let raw_path = opt_str(p, "path").unwrap_or("");
                Ok(tools_browser::classify_input(raw_url, raw_path))
            }
            "tools.browser.parse_key_combo" => {
                let raw = opt_str(p, "key").unwrap_or("");
                let extra = opt_str_vec(p, "modifiers");
                Ok(tools_browser::parse_key_combo(raw, &extra))
            }
            "tools.browser.wait_for_script" => Ok(json!(tools_browser::wait_for_script(
                opt_str(p, "needle").unwrap_or("")
            ))),
            "tools.browser.locate_scroll_script" => Ok(json!(tools_browser::locate_scroll_script(
                p.get("index").and_then(Value::as_i64),
                opt_str(p, "selector"),
            ))),
            "tools.browser.clear_input_script" => Ok(json!(tools_browser::clear_input_script(
                p.get("index").and_then(Value::as_i64),
                opt_str(p, "selector"),
                p.get("clear").and_then(Value::as_bool).unwrap_or(true),
            ))),
            "tools.browser.scroll_script" => Ok(json!(tools_browser::scroll_script(
                p.get("index").and_then(Value::as_i64),
                opt_str(p, "direction").unwrap_or("down"),
                p.get("amount").and_then(Value::as_i64).unwrap_or(520),
            ))),
            "tools.browser.select_option_script" => Ok(json!(tools_browser::select_option_script(
                p.get("index").and_then(Value::as_i64),
                opt_str(p, "selector"),
                opt_str(p, "value"),
                opt_str(p, "label"),
            ))),
            "tools.browser.eval_wrap_script" => Ok(json!(tools_browser::eval_wrap_script(
                opt_str(p, "expression").unwrap_or("")
            ))),
            "tools.browser.theme_script" => Ok(json!(tools_browser::theme_script(
                opt_str(p, "theme").unwrap_or("dark")
            ))),
            "tools.browser.clamp_bounds" => Ok(tools_browser::clamp_bounds(p)),
            "tools.browser.state" => Ok(tools_browser::browser_state(p)),
            "tools.browser.snapshot_payload" => Ok(tools_browser::snapshot_payload(
                p,
                opt_usize(p, "offset").unwrap_or(0),
                opt_usize(p, "maxChars").unwrap_or(6000),
            )),
            "tools.browser.slice_snapshot_text" => Ok(tools_browser::slice_snapshot_text(
                opt_str(p, "text").unwrap_or(""),
                opt_usize(p, "offset").unwrap_or(0),
                opt_usize(p, "maxChars").unwrap_or(6000),
            )),
            _ if op.starts_with("tools.browser.session.") => {
                let sid = p.get("sid").and_then(Value::as_u64).unwrap_or(0);
                let mut map = self
                    .browser_sessions
                    .lock()
                    .map_err(|_| anyhow::anyhow!("browser_sessions lock poisoned"))?;
                if op == "tools.browser.session.drop" {
                    map.remove(&sid);
                    return Ok(json!({ "ok": true }));
                }
                let sess = map.entry(sid).or_default();
                sess.dispatch(op, p).map_err(anyhow::Error::msg)
            }
            "tools.mcp.build_http_headers" => Ok(tools_mcp::build_http_headers(
                p.get("base").unwrap_or(&Value::Null),
                opt_str(p, "protocolVersion").unwrap_or(""),
                opt_str(p, "sessionId").unwrap_or(""),
                opt_str(p, "token"),
            )),
            "tools.mcp.parse_http_status_err" => Ok(json!(tools_mcp::parse_http_status_err(
                u16::try_from(p.get("status").and_then(Value::as_u64).unwrap_or(0)).unwrap_or(0),
                opt_str(p, "text").unwrap_or(""),
            ))),
            "tools.mcp.extract_jsonrpc_reply" => Ok(tools_mcp::extract_jsonrpc_reply(
                p.get("parsed").unwrap_or(&Value::Null),
                p.get("id").unwrap_or(&Value::Null),
                opt_str(p, "method").unwrap_or(""),
            )),
            "tools.mcp.normalize_page" => tools_mcp::normalize_page(
                req_str(p, "method")?,
                &p["page"],
            ).context("Unknown MCP list method"),
            "tools.mcp.check_stream_endpoint" => Ok(tools_mcp::check_stream_endpoint(
                opt_str(p, "data").unwrap_or(""),
                opt_str(p, "baseUrl").unwrap_or(""),
            )),
            "tools.mcp.resolve_command" => tools_mcp::resolve_command(
                opt_str(p, "command").unwrap_or(""),
                &opt_str_vec(p, "args"),
                opt_str(p, "pathEnv").unwrap_or(""),
                opt_str(p, "pathextEnv").unwrap_or(""),
                p.get("isWindows").and_then(Value::as_bool).unwrap_or(false),
                opt_str(p, "comspec").unwrap_or(""),
            )
            .map_err(|e| anyhow::anyhow!("{e}")),
            "tools.mcp.resolve_runner" => {
                tools_mcp::resolve_mcp_runner(p).map_err(|e| anyhow::anyhow!("{e}"))
            }
            "tools.mcp.normalize_tools" => {
                let batch = p.get("batch").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
                Ok(Value::Array(tools_mcp::normalize_tools(batch)))
            }
            "tools.mcp.normalize_resources" => {
                let batch = p.get("batch").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
                Ok(Value::Array(tools_mcp::normalize_resources(batch)))
            }
            "tools.mcp.normalize_templates" => {
                let batch = p.get("batch").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
                Ok(Value::Array(tools_mcp::normalize_templates(batch)))
            }
            "tools.mcp.normalize_resource_contents" => {
                let batch = p.get("contents").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
                Ok(Value::Array(tools_mcp::normalize_resource_contents(
                    batch,
                    opt_str(p, "uri").unwrap_or(""),
                )))
            }
            "tools.mcp.parse_sse_lines" => {
                let buf = opt_str(p, "buf").unwrap_or("");
                let name = opt_str(p, "name").unwrap_or("message");
                let data = opt_str_vec(p, "data");
                Ok(tools_mcp::parse_sse_lines(buf, name, &data))
            }
            "tools.mcp.normalize_init" => Ok(tools_mcp::normalize_init_result(
                p.get("res").unwrap_or(&Value::Null),
                opt_str(p, "protocolVersion").unwrap_or("2025-06-18"),
            )),
            "tools.mcp.classify_jsonrpc" => Ok(tools_mcp::classify_jsonrpc_message(
                p.get("msg").unwrap_or(&Value::Null),
            )),
            _ if op.starts_with("tools.oauth.") || op.starts_with("tools.portions.") => {
                dispatch_tools_oauth_and_portions(op, p)
            }
            _ => bail!("Unknown tools RPC operation: {op}"),
        }
    }
}

#[allow(clippy::too_many_lines)]
fn dispatch_core(op: &str, p: &Value) -> Result<Value> {
    match op {
        "core.one_line" => {
            let text = opt_str(p, "text").unwrap_or("");
            let max_chars = opt_usize(p, "maxChars");
            Ok(json!(one_line(text, max_chars)))
        }
        "core.clip" => {
            let text = opt_str(p, "text").unwrap_or("");
            let max_chars = opt_usize(p, "maxChars").unwrap_or(160);
            Ok(json!(clip(text, max_chars)))
        }
        "core.squash" => {
            let text = opt_str(p, "text").unwrap_or("");
            let max_chars = opt_usize(p, "maxChars").unwrap_or(80);
            Ok(json!(squash(text, max_chars)))
        }
        "core.slug" => Ok(json!(slug(opt_str(p, "text").unwrap_or("")))),
        "core.name_of" => Ok(json!(name_of(opt_str(p, "rel").unwrap_or("")))),
        "core.shown_version" => Ok(json!(shown_version(opt_str(p, "version").unwrap_or("")))),
        "core.decode_text" => {
            let bytes = if let Some(b64) = opt_str(p, "bytesBase64") {
                decode_base64(b64)?
            } else if let Some(arr) = p.get("bytes").and_then(Value::as_array) {
                arr.iter()
                    .filter_map(Value::as_u64)
                    .filter_map(|v| u8::try_from(v).ok())
                    .collect()
            } else {
                Vec::new()
            };
            Ok(json!(decode_text(&bytes)))
        }
        "core.safe_head" => {
            let text = opt_str(p, "text").unwrap_or("");
            let max_bytes = opt_usize(p, "maxBytes").unwrap_or(1500);
            Ok(json!(safe_head(text, max_bytes)))
        }
        "core.safe_tail" => {
            let text = opt_str(p, "text").unwrap_or("");
            let max_bytes = opt_usize(p, "maxBytes").unwrap_or(1500);
            Ok(json!(safe_tail(text, max_bytes)))
        }
        "core.write_atomic" => {
            let target = Path::new(req_str(p, "path")?);
            let bytes = if let Some(b64) = opt_str(p, "dataBase64") {
                decode_base64(b64)?
            } else {
                req_str(p, "text")?.as_bytes().to_vec()
            };
            write_atomic(target, &bytes).map_err(|e| anyhow::anyhow!("{e}"))?;
            Ok(json!(true))
        }
        "core.write_json" => {
            let target = Path::new(req_str(p, "path")?);
            let value = p.get("value").cloned().unwrap_or(Value::Null);
            let pretty = p.get("pretty").and_then(Value::as_bool).unwrap_or(false);
            write_json(target, &value, pretty).map_err(|e| anyhow::anyhow!("{e}"))?;
            Ok(json!(true))
        }
        "core.vision.mime_for_name" => Ok(json!(core_vision::mime_for_name(
            opt_str(p, "name").unwrap_or("")
        ))),
        "core.vision.sniff" => {
            let bytes = if let Some(b64) = opt_str(p, "bytesBase64") {
                decode_base64(b64)?
            } else {
                Vec::new()
            };
            Ok(json!(core_vision::sniff_bytes(&bytes)))
        }
        "core.vision.plain" => {
            let c = p.get("content").cloned().unwrap_or(Value::Null);
            Ok(json!(core_vision::plain_content(&c)))
        }
        "core.vision.compose" => {
            let text = opt_str(p, "text").unwrap_or("");
            let images = p
                .get("images")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            Ok(Value::Array(core_vision::compose_parts(text, &images)))
        }
        "core.vision.size_of" => {
            let c = p.get("content").cloned().unwrap_or(Value::Null);
            Ok(json!(core_vision::content_size(&c)))
        }
        "core.vision.without_images" => {
            let c = p.get("content").cloned().unwrap_or(Value::Null);
            let why = opt_str(p, "why").unwrap_or("");
            Ok(core_vision::strip_images(&c, why))
        }
        "core.vision.guess" => Ok(json!(core_vision::guess_vision(
            opt_str(p, "id").unwrap_or("")
        ))),
        "core.vision.can_see" => {
            let model = p.get("model").filter(|v| !v.is_null());
            let learned = p.get("learned").and_then(Value::as_bool);
            let declared = p.get("declared").and_then(Value::as_bool);
            Ok(json!(core_vision::can_see(model, learned, declared)))
        }
        "core.vision.refused" => Ok(json!(core_vision::is_refusal(
            opt_str(p, "text").unwrap_or("")
        ))),
        "core.vision.check_picture_png" => Ok(core_vision::check_picture_png(
            opt_str(p, "digits").unwrap_or("1234"),
        )),
        "core.vision.plan_describers" => {
            let models = p
                .get("models")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let limited = opt_str_vec(p, "limited");
            let learned: BTreeMap<String, bool> = p
                .get("learned")
                .cloned()
                .map(serde_json::from_value)
                .transpose()?
                .unwrap_or_default();
            let declared: BTreeMap<String, bool> = p
                .get("declared")
                .cloned()
                .map(serde_json::from_value)
                .transpose()?
                .unwrap_or_default();
            Ok(core_vision::plan_describers(
                &models, &limited, &learned, &declared,
            ))
        }
        "core.vision.canvas_decode_script" => Ok(json!(core_vision::canvas_decode_script(
            opt_str(p, "dataUrl").unwrap_or(""),
            p.get("isSvg").and_then(Value::as_bool).unwrap_or(false),
            u32::try_from(p.get("maxSide").and_then(Value::as_u64).unwrap_or(1568)).unwrap_or(1568),
            u32::try_from(p.get("maxDataChars").and_then(Value::as_u64).unwrap_or(5_000_000)).unwrap_or(5_000_000),
        ))),
        "core.vision.prompt_constants" => Ok(core_vision::vision_prompt_constants()),
        "core.vision.parse_url" => Ok(core_vision::parse_data_url(
            opt_str(p, "url").unwrap_or(""),
        )),
        "core.vision.described" => Ok(json!(core_vision::described_text(
            opt_str(p, "names").unwrap_or(""),
            opt_str(p, "body").unwrap_or(""),
        ))),
        "core.vision.undescribed" => Ok(json!(core_vision::undescribed_text(
            opt_str(p, "names").unwrap_or(""),
            opt_str(p, "why").unwrap_or(""),
        ))),
        "core.vision.picture_key" => Ok(json!(core_vision::picture_key(
            opt_str(p, "data").unwrap_or(""),
            opt_str(p, "q").unwrap_or(""),
        ))),
        "core.vision.format_results" => {
            let got = p.get("got").and_then(Value::as_array).cloned().unwrap_or_default();
            Ok(core_vision::format_describe_results(&got).map_or(Value::Null, Value::String))
        }
        "core.vision.find_nearest" => Ok(core_vision::find_nearest_image(
            opt_str(p, "abs").unwrap_or(""),
        )),
        "core.providers.catalog" => Ok(Value::Array(core_providers::catalog())),
        "core.providers.takes_pictures" => {
            let model = p.get("model").cloned().unwrap_or(Value::Null);
            Ok(core_providers::takes_pictures(&model).map_or(Value::Null, Value::Bool))
        }
        "core.providers.models_request" => {
            let id = opt_str(p, "id").unwrap_or("");
            let key = opt_str(p, "key").unwrap_or("");
            Ok(core_providers::models_request(id, key).unwrap_or(Value::Null))
        }
        "core.providers.parse_models_response" => {
            let body = p.get("body").cloned().unwrap_or(Value::Null);
            Ok(Value::Array(core_providers::parse_models_response(&body)))
        }
        "core.providers.target_meta" => {
            let id = opt_str(p, "id").unwrap_or("");
            let kind = opt_str(p, "kind").unwrap_or("");
            Ok(core_providers::target_meta(id, kind).unwrap_or(Value::Null))
        }
        "core.updater.parse_version" => {
            let v = opt_str(p, "version").unwrap_or("");
            Ok(core_updater::parse_version(v).map_or(Value::Null, |pv| pv.to_value()))
        }
        "core.updater.compare_versions" => {
            let a = opt_str(p, "a").unwrap_or("");
            let b = opt_str(p, "b").unwrap_or("");
            Ok(json!(core_updater::compare_versions(a, b)))
        }
        "core.updater.pick_asset" => {
            let assets = p
                .get("assets")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            Ok(core_updater::pick_asset(&assets).unwrap_or(Value::Null))
        }
        "core.updater.pick_release" => {
            let list = p
                .get("releases")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            Ok(core_updater::pick_release(&list).unwrap_or(Value::Null))
        }
        "core.updater.clean_dir" => Ok(json!(core_updater::clean_update_dir(Path::new(
            opt_str(p, "dir").unwrap_or(""),
        )))),
        "core.updater.verify_installer" => {
            core_updater::verify_installer(
                Path::new(opt_str(p, "part").unwrap_or("")),
                Path::new(opt_str(p, "dest").unwrap_or("")),
                p.get("expectedSize").and_then(Value::as_u64).unwrap_or(0),
                opt_str(p, "expectedSha256").unwrap_or(""),
                opt_str(p, "actualSha256").unwrap_or(""),
            )
            .map_err(|e| anyhow::anyhow!("{e}"))?;
            Ok(json!({ "ok": true }))
        }
        "core.meta.mime" => Ok(json!(core_meta::mime_for_ext(opt_str(p, "ext").unwrap_or("")))),
        "core.meta.extensions_readme" => Ok(json!(core_meta::EXTENSIONS_README)),
        "core.meta.allowed_path" => {
            let raw = opt_str(p, "path").unwrap_or("");
            let ws = opt_str(p, "workspace").filter(|s| !s.is_empty()).map(Path::new);
            let home = Path::new(req_str(p, "home")?);
            Ok(json!(core_meta::allowed_path(raw, ws, home).map(|pb| pb.to_string_lossy().into_owned())))
        }
        "core.meta.safe_studio_path" => {
            let root = Path::new(opt_str(p, "root").unwrap_or(""));
            if opt_str(p, "root").unwrap_or("").is_empty() {
                return Ok(Value::Null);
            }
            Ok(core_meta::safe_studio_path(root, opt_str(p, "path").unwrap_or("")).unwrap_or(Value::Null))
        }
        "core.meta.note_bounds" => Ok(core_meta::note_bounds(
            p.get("geo").unwrap_or(&Value::Null),
            opt_usize(p, "count").unwrap_or(0),
            p.get("area"),
        )),
        "core.meta.check_update_url" => Ok(core_meta::check_update_url(
            opt_str(p, "url").unwrap_or(""),
            p.get("allowHttp").and_then(Value::as_bool).unwrap_or(false),
        )),
        "core.meta.format_updater_http_err" => Ok(json!(core_meta::format_updater_http_err(
            opt_str(p, "kind").unwrap_or("releases"),
            u16::try_from(p.get("status").and_then(Value::as_u64).unwrap_or(0)).unwrap_or(0),
        ))),
        "core.meta.updater_confirm_spec" => Ok(core_meta::updater_confirm_spec(
            opt_str(p, "current").unwrap_or(""),
            opt_str(p, "version").unwrap_or(""),
            p.get("size").and_then(Value::as_u64).unwrap_or(0),
            opt_str(p, "notes").unwrap_or(""),
        )),
        "core.meta.parse_zenith_url" => {
            let url = opt_str(p, "url").unwrap_or("");
            let ws = opt_str(p, "workspace").filter(|s| !s.is_empty()).map(Path::new);
            let home = Path::new(req_str(p, "home")?);
            Ok(core_meta::parse_zenith_url(url, ws, home))
        }
        "core.meta.read_markdown" => Ok(core_meta::read_markdown_file(Path::new(
            opt_str(p, "abs").unwrap_or(""),
        ))),
        "core.meta.md_window_bounds" => Ok(core_meta::md_window_bounds(
            p.get("area").unwrap_or(&Value::Null),
            opt_usize(p, "count").unwrap_or(0),
        )),
        "core.meta.settings_window_bounds" => Ok(core_meta::settings_window_bounds(
            p.get("parent"),
            p.get("width").and_then(Value::as_i64).unwrap_or(692),
            p.get("height").and_then(Value::as_i64).unwrap_or(600),
        )),
        "core.meta.sanitize_save_filename" => Ok(json!(core_meta::sanitize_save_filename(
            opt_str(p, "name").unwrap_or(""),
        ))),
        "core.meta.classify_open_target" => Ok(json!(core_meta::classify_open_target(
            opt_str(p, "path").unwrap_or(""),
        ))),
        "core.meta.project_plugin_state" => Ok(core_meta::project_plugin_state(
            p.get("records")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice),
            p.get("uiErrors").unwrap_or(&Value::Null),
        )),
        "core.meta.studio_file_op" => Ok(core_meta::studio_file_op(
            opt_str(p, "op").unwrap_or(""),
            Path::new(opt_str(p, "root").unwrap_or("")),
            opt_str(p, "rel").unwrap_or(""),
            p.get("content").and_then(Value::as_str),
        )),
        "core.meta.tray_automation_label" => Ok(json!(core_meta::tray_automation_label(
            usize::try_from(p.get("count").and_then(Value::as_u64).unwrap_or(0)).unwrap_or(0),
        ))),
        "core.meta.automation_notification" => Ok(core_meta::automation_notification(
            opt_str(p, "name").unwrap_or(""),
            p.get("ok").and_then(Value::as_bool).unwrap_or(false),
            opt_str(p, "summary").unwrap_or(""),
        )),
        "core.attachments.dir" => Ok(json!(
            core_attachments::attach_dir(
                opt_str(p, "root").filter(|s| !s.is_empty()).map(Path::new),
                Path::new(req_str(p, "userData")?),
            )
            .to_string_lossy()
            .into_owned()
        )),
        "core.attachments.add" => Ok(core_attachments::add_attachment(
            opt_str(p, "root").filter(|s| !s.is_empty()).map(Path::new),
            Path::new(req_str(p, "userData")?),
            opt_str(p, "name").unwrap_or(""),
            opt_str(p, "dataBase64").unwrap_or(""),
            opt_str(p, "stamp").unwrap_or(""),
        )),
        "core.attachments.resolve" => Ok(Value::Array(core_attachments::resolve_attachments(
            opt_str(p, "root").filter(|s| !s.is_empty()).map(Path::new),
            Path::new(req_str(p, "userData")?),
            p.get("list")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice),
        ))),
        "core.attachments.note" => Ok(json!(core_attachments::format_note(
            p.get("files")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice),
        ))),
        "core.attachments.inline_text" => Ok(json!(core_attachments::inline_text(
            p.get("files")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice),
            opt_usize(p, "maxPerFile"),
            opt_usize(p, "maxTotal"),
        ))),
        _ => bail!("Unknown core RPC operation: {op}"),
    }
}

#[allow(clippy::too_many_lines)]
fn dispatch_vcs(op: &str, p: &Value) -> Result<Value> {
    match op {
        "vcs.changes.lines_of" => Ok(serde_json::to_value(lines_of(
            opt_str(p, "text").unwrap_or(""),
        ))?),
        "vcs.changes.diff_ops" => {
            let a = opt_str_vec(p, "a");
            let b = opt_str_vec(p, "b");
            Ok(serde_json::to_value(diff_ops(&a, &b))?)
        }
        "vcs.changes.count_ops" => {
            let ops: Vec<DiffOp> =
                serde_json::from_value(p.get("ops").cloned().unwrap_or_else(|| json!([])))?;
            Ok(serde_json::to_value(count_ops(&ops))?)
        }
        "vcs.changes.unified" => {
            let ops: Vec<DiffOp> =
                serde_json::from_value(p.get("ops").cloned().unwrap_or_else(|| json!([])))?;
            let context = opt_usize(p, "context").unwrap_or(3);
            let max_lines = opt_usize(p, "maxLines").unwrap_or(160);
            Ok(json!(unified_diff(&ops, context, max_lines)))
        }
        "vcs.workspace_map" => {
            let root = Path::new(req_str(p, "root")?);
            Ok(json!(workspace_map(root)))
        }
        "vcs.project_brief" => {
            let root = Path::new(req_str(p, "root")?);
            Ok(json!(project_brief(root)))
        }
        "vcs.agents_md.note_of" => {
            let dir = Path::new(req_str(p, "dir")?);
            let res = note_of(dir).map(|(name, text)| json!({ "name": name, "text": text }));
            Ok(json!(res))
        }
        "vcs.agents_md.project_notes" => {
            let global_dir = Path::new(req_str(p, "globalDir")?);
            let root = opt_str(p, "root").map(Path::new);
            Ok(json!(project_notes(global_dir, root)))
        }
        "vcs.agents_md.folders_below" => {
            let root = Path::new(req_str(p, "root")?);
            let file = Path::new(req_str(p, "file")?);
            let dirs: Vec<String> = folders_below(root, file)
                .into_iter()
                .map(|d| d.to_string_lossy().into_owned())
                .collect();
            Ok(serde_json::to_value(dirs)?)
        }
        "vcs.agents_md.nested_notes" => {
            let root = Path::new(req_str(p, "root")?);
            let file = Path::new(req_str(p, "file")?);
            let mut seen: BTreeSet<String> = opt_str_vec(p, "seen").into_iter().collect();
            let text = nested_notes(root, file, &mut seen);
            Ok(json!({ "text": text, "seen": seen }))
        }
        "vcs.git.status" => {
            let root = opt_str(p, "root").map(Path::new);
            Ok(serde_json::to_value(status(root))?)
        }
        "vcs.git.init" => {
            let root = opt_str(p, "root").map(Path::new);
            let st = init(root).map_err(|e| anyhow::anyhow!("{e}"))?;
            Ok(serde_json::to_value(st)?)
        }
        "vcs.git.diff" => {
            let root = opt_str(p, "root").map(Path::new);
            let file = opt_str(p, "file").unwrap_or("");
            let out = diff(root, file).map_err(|e| anyhow::anyhow!("{e}"))?;
            Ok(json!({ "diff": out }))
        }
        "vcs.git.commit" => {
            let root = opt_str(p, "root").map(Path::new);
            let message = req_str(p, "message")?;
            let staged_only = p
                .get("stagedOnly")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            commit(root, message, staged_only).map_err(|e| anyhow::anyhow!("{e}"))
        }
        "vcs.git.suggest_message" => {
            let files: Vec<GitFileEntry> =
                serde_json::from_value(p.get("files").cloned().unwrap_or_else(|| json!([])))?;
            Ok(json!(suggest_message(&files)))
        }
        _ => bail!("Unknown vcs RPC operation: {op}"),
    }
}

#[allow(clippy::too_many_lines)]
fn dispatch_studios(op: &str, p: &Value) -> Result<Value> {
    match op {
        "studios.list" => Ok(serde_json::to_value(registry::list())?),
        "studios.get" => Ok(serde_json::to_value(registry::get(
            opt_str(p, "id").unwrap_or("base"),
        ))?),
        "studios.validate.design_md" => {
            let src = opt_str(p, "source").unwrap_or("");
            Ok(serde_json::to_value(validate_design_md(src))?)
        }
        "studios.validate.html" => {
            let html = opt_str(p, "html").unwrap_or("");
            let kind = opt_str(p, "requestedKind").unwrap_or("");
            Ok(serde_json::to_value(validate_html_artifact(html, kind))?)
        }
        "studios.brand.hex_to_rgb" => {
            let rgb = hex_to_rgb(req_str(p, "hex")?);
            Ok(json!({ "r": rgb.r, "g": rgb.g, "b": rgb.b }))
        }
        "studios.brand.rgb_to_hex" => {
            let rgb = Rgb {
                r: u8::try_from(p.get("r").and_then(Value::as_u64).unwrap_or(0).min(255))?,
                g: u8::try_from(p.get("g").and_then(Value::as_u64).unwrap_or(0).min(255))?,
                b: u8::try_from(p.get("b").and_then(Value::as_u64).unwrap_or(0).min(255))?,
            };
            Ok(json!(rgb_to_hex(rgb)))
        }
        "studios.brand.rgb_to_hsl" => {
            let rgb = Rgb {
                r: u8::try_from(p.get("r").and_then(Value::as_u64).unwrap_or(0).min(255))?,
                g: u8::try_from(p.get("g").and_then(Value::as_u64).unwrap_or(0).min(255))?,
                b: u8::try_from(p.get("b").and_then(Value::as_u64).unwrap_or(0).min(255))?,
            };
            let hsl = rgb_to_hsl(rgb);
            Ok(json!({ "h": hsl.h, "s": hsl.s, "l": hsl.l }))
        }
        "studios.brand.hsl_to_rgb" => {
            let hsl = Hsl {
                h: p.get("h").and_then(Value::as_f64).unwrap_or(0.0),
                s: p.get("s").and_then(Value::as_f64).unwrap_or(0.0),
                l: p.get("l").and_then(Value::as_f64).unwrap_or(0.0),
            };
            let rgb = hsl_to_rgb(hsl);
            Ok(json!({ "r": rgb.r, "g": rgb.g, "b": rgb.b }))
        }
        "studios.brand.luminance" => Ok(json!(luminance(req_str(p, "hex")?))),
        "studios.brand.contrast_ratio" => {
            Ok(json!(contrast_ratio(req_str(p, "a")?, req_str(p, "b")?)))
        }
        "studios.brand.generate_ladder" => Ok(serde_json::to_value(generate_ladder(req_str(
            p, "baseHex",
        )?))?),
        "studios.brand.scrape" => {
            let src = opt_str(p, "src").unwrap_or("");
            let base_url = opt_str(p, "baseUrl").unwrap_or("");
            Ok(serde_json::to_value(scrape_css_and_html(src, base_url))?)
        }
        "studios.brand.build_seed" => {
            let colors = opt_str_vec(p, "colors");
            let fonts = opt_str_vec(p, "fonts");
            let seed = build_seed(
                opt_str(p, "name").unwrap_or(""),
                opt_str(p, "tagline").unwrap_or(""),
                opt_str(p, "url").unwrap_or(""),
                &colors,
                &fonts,
                opt_str(p, "accent"),
                opt_str(p, "background"),
                opt_str(p, "foreground"),
                opt_str(p, "scheme"),
                p.get("radius")
                    .and_then(Value::as_u64)
                    .and_then(|v| u32::try_from(v).ok()),
                p.get("spaceUnit")
                    .and_then(Value::as_u64)
                    .and_then(|v| u32::try_from(v).ok()),
            );
            Ok(serde_json::to_value(seed)?)
        }
        "studios.brand.build_variables_css" => {
            let seed = serde_json::from_value(p.get("seed").cloned().unwrap_or_else(|| json!({})))?;
            Ok(json!(build_variables_css(&seed)))
        }
        "studios.brand.build_design_md" => {
            let seed = serde_json::from_value(p.get("seed").cloned().unwrap_or_else(|| json!({})))?;
            let css = opt_str(p, "cssText").unwrap_or("");
            Ok(json!(build_design_md(&seed, css)))
        }
        "studios.brand.build_kit_html" => {
            let seed = serde_json::from_value(p.get("seed").cloned().unwrap_or_else(|| json!({})))?;
            let css = opt_str(p, "cssText").unwrap_or("");
            Ok(json!(build_kit_html(&seed, css)))
        }
        "studios.brand.build_tokens_json" => {
            let seed = serde_json::from_value(p.get("seed").cloned().unwrap_or_else(|| json!({})))?;
            Ok(json!(build_tokens_json(&seed)))
        }
        "studios.brand.generate_system" => {
            let opts = p.get("opts").unwrap_or(&Value::Null);
            let fetched = opt_str(p, "fetchedHtml").unwrap_or("");
            let root = opt_str(p, "root").filter(|s| !s.is_empty()).map(Path::new);
            Ok(zenith_studios::brand_engine::generate_brand_system(opts, fetched, root))
        }
        "studios.bridge.inject" => {
            let html = opt_str(p, "html").unwrap_or("");
            Ok(json!(inject_preview_bridge(html)))
        }
        "studios.prompt.build" => {
            let input: DesignPromptInput = serde_json::from_value(p.clone())?;
            Ok(json!(build_design_prompt(&input)))
        }
        "studios.prompt.content" => {
            let model = opt_str(p, "model").unwrap_or("");
            let plan = p.get("plan").and_then(Value::as_bool).unwrap_or(false);
            let goal = p.get("goal").and_then(Value::as_bool).unwrap_or(false);
            Ok(json!(zenith_studios::prompt::build_content_prompt(model, plan, goal)))
        }
        "studios.prompt.automation" => {
            let model = opt_str(p, "model").unwrap_or("");
            let plan = p.get("plan").and_then(Value::as_bool).unwrap_or(false);
            let goal = p.get("goal").and_then(Value::as_bool).unwrap_or(false);
            Ok(json!(zenith_studios::prompt::build_automation_prompt(model, plan, goal)))
        }
        "studios.scaffolds.read_tokens" => {
            let root = opt_str(p, "root").map(Path::new);
            Ok(serde_json::to_value(read_active_tokens(root))?)
        }
        "studios.scaffolds.build" => {
            let tpl = req_str(p, "template")?;
            let root = opt_str(p, "root").map(Path::new);
            let opts: ScaffoldOptions =
                serde_json::from_value(p.get("opts").cloned().unwrap_or_else(|| json!({})))?;
            let html = match tpl {
                "slides" => build_slides_scaffold(&opts, root),
                "animation" => build_animation_scaffold(&opts, root),
                "website" => build_website_scaffold(&opts, root),
                "document" => build_document_scaffold(&opts),
                _ => bail!("Unknown scaffold template: {tpl}"),
            };
            Ok(json!(html))
        }
        "studios.preview.scan" => {
            let root = opt_str(p, "root").map(Path::new);
            Ok(serde_json::to_value(scan_workspace_previews(root))?)
        }
        "studios.preview.inspect" => {
            let html = opt_str(p, "html").unwrap_or("");
            Ok(serde_json::to_value(inspect_html_file(html))?)
        }
        "studios.preview.tweak" => {
            let html = req_str(p, "html")?;
            let patch = p.get("tweaks").cloned().unwrap_or_else(|| json!({}));
            let (updated, tweaks) =
                patch_html_tweaks(html, &patch).map_err(|e| anyhow::anyhow!("{e}"))?;
            Ok(json!({ "html": updated, "tweaks": tweaks }))
        }
        "studios.docs.parse" => {
            let md = opt_str(p, "md").unwrap_or("");
            Ok(serde_json::to_value(design_docs::parse(md))?)
        }
        "studios.docs.outline" => {
            let body = opt_str(p, "body").unwrap_or("");
            Ok(serde_json::to_value(design_docs::outline(body))?)
        }
        "studios.docs.section" => {
            let body = opt_str(p, "body").unwrap_or("");
            let name = opt_str(p, "name").unwrap_or("");
            Ok(serde_json::to_value(design_docs::section(body, name))?)
        }
        "studios.docs.tokens_css" => {
            let front = p.get("front").cloned().unwrap_or_else(|| json!({}));
            let max = opt_usize(p, "max").unwrap_or(60);
            let type_max = opt_usize(p, "typeMax").unwrap_or(99);
            Ok(json!(design_docs::tokens_css(&front, max, type_max)))
        }
        "studios.docs.rules" => {
            let body = opt_str(p, "body").unwrap_or("");
            Ok(serde_json::to_value(design_docs::rules(body))?)
        }
        "studios.docs.brief" => {
            let desc = opt_str(p, "entryDescription").unwrap_or("");
            let md = opt_str(p, "md").unwrap_or("");
            let limit = opt_usize(p, "limit").unwrap_or(3800);
            Ok(json!(design_docs::brief(desc, md, limit)))
        }
        "studios.components.token_files" => {
            let root = Path::new(req_str(p, "root")?);
            let files: Vec<String> = find_workspace_token_files(root)
                .into_iter()
                .map(|f| f.to_string_lossy().into_owned())
                .collect();
            Ok(serde_json::to_value(files)?)
        }
        "studios.components.tokens_css" => {
            let root = opt_str(p, "root").map(Path::new);
            Ok(json!(read_workspace_tokens_css(root)))
        }
        "studios.components.inject_tokens" => {
            let html = opt_str(p, "html").unwrap_or("");
            let root = opt_str(p, "root").map(Path::new);
            Ok(json!(inject_workspace_tokens(html, root)))
        }
        "studios.components.save" => {
            let lib_dir = Path::new(req_str(p, "libDir")?);
            let root = opt_str(p, "workspaceRoot").map(Path::new);
            let comp: DesignComponent =
                serde_json::from_value(p.get("input").cloned().unwrap_or_else(|| json!({})))?;
            let saved = save_component(lib_dir, comp, root).map_err(|e| anyhow::anyhow!("{e}"))?;
            Ok(serde_json::to_value(saved)?)
        }
        "studios.components.list" => {
            let lib_dir = Path::new(req_str(p, "libDir")?);
            let root = opt_str(p, "workspaceRoot").map(Path::new);
            Ok(serde_json::to_value(list_components(lib_dir, root))?)
        }
        "studios.components.list_full" => {
            let lib_dir = Path::new(req_str(p, "libDir")?);
            let root = opt_str(p, "workspaceRoot").map(Path::new);
            Ok(studio_components::list_components_full(lib_dir, root))
        }
        "studios.components.get_full" => {
            let lib_dir = Path::new(req_str(p, "libDir")?);
            let key = opt_str(p, "idOrName").unwrap_or("");
            let root = opt_str(p, "workspaceRoot").map(Path::new);
            Ok(studio_components::get_component_full(lib_dir, key, root))
        }
        "studios.components.use_full" => {
            let lib_dir = Path::new(req_str(p, "libDir")?);
            let key = opt_str(p, "idOrName").unwrap_or("");
            let root = opt_str(p, "workspaceRoot").map(Path::new);
            let target_rel = opt_str(p, "targetRel");
            Ok(studio_components::use_component_full(
                lib_dir, key, root, target_rel,
            ))
        }
        "studios.components.remove_full" => {
            let lib_dir = Path::new(req_str(p, "libDir")?);
            let key = opt_str(p, "idOrName").unwrap_or("");
            let root = opt_str(p, "workspaceRoot").map(Path::new);
            Ok(studio_components::remove_component_full(lib_dir, key, root))
        }
        "studios.components.preview_html" => {
            let comp: DesignComponent =
                serde_json::from_value(p.get("comp").cloned().unwrap_or_else(|| json!({})))?;
            let root = opt_str(p, "workspaceRoot").map(Path::new);
            Ok(json!(wrap_component_preview(&comp, root)))
        }
        "studios.designs.strip_frontmatter" => {
            Ok(json!(strip_frontmatter(opt_str(p, "md").unwrap_or(""))))
        }
        "studios.designs.list_all" => {
            let builtin = Path::new(req_str(p, "builtinDir")?);
            let custom = Path::new(req_str(p, "customDir")?);
            let thumbs = Path::new(req_str(p, "thumbsDir")?);
            Ok(studio_designs::list_designs(builtin, custom, thumbs))
        }
        "studios.designs.find" => {
            let builtin = Path::new(req_str(p, "builtinDir")?);
            let custom = Path::new(req_str(p, "customDir")?);
            let thumbs = Path::new(req_str(p, "thumbsDir")?);
            let name = opt_str(p, "name").unwrap_or("");
            Ok(studio_designs::find_design(builtin, custom, thumbs, name))
        }
        "studios.designs.get" => {
            let builtin = Path::new(req_str(p, "builtinDir")?);
            let custom = Path::new(req_str(p, "customDir")?);
            let thumbs = Path::new(req_str(p, "thumbsDir")?);
            let name = opt_str(p, "name").unwrap_or("");
            let section = opt_str(p, "section");
            Ok(studio_designs::get_design(
                builtin, custom, thumbs, name, section,
            ))
        }
        "studios.designs.use_design" => {
            let builtin = Path::new(req_str(p, "builtinDir")?);
            let custom = Path::new(req_str(p, "customDir")?);
            let thumbs = Path::new(req_str(p, "thumbsDir")?);
            let name = opt_str(p, "name").unwrap_or("");
            let root = opt_str(p, "workspaceRoot").map(Path::new);
            Ok(studio_designs::use_design(
                builtin, custom, thumbs, name, root,
            ))
        }
        "studios.designs.bundle_path_of" => {
            let custom = Path::new(req_str(p, "customDir")?);
            let id = opt_str(p, "id").unwrap_or("");
            Ok(json!(studio_designs::bundle_path_of(custom, id)))
        }
        "studios.designs.snapshot_bundle" => {
            let custom = Path::new(req_str(p, "customDir")?);
            let id = req_str(p, "id")?;
            let ws = Path::new(req_str(p, "workspaceRoot")?);
            let prefer = opt_str(p, "preferSub");
            Ok(json!(studio_designs::snapshot_design_bundle(
                custom, id, ws, prefer
            )))
        }
        "studios.designs.sync_inspect" => {
            let custom = Path::new(req_str(p, "customDir")?);
            let ws = Path::new(req_str(p, "workspaceRoot")?);
            Ok(studio_designs::sync_inspect(custom, ws))
        }
        "studios.designs.commit_saved" => {
            let custom = Path::new(req_str(p, "customDir")?);
            let id = req_str(p, "id")?;
            let rec = p.get("rec").cloned().unwrap_or_else(|| json!({}));
            let png = decode_base64(req_str(p, "pngBase64")?)?;
            let sub = opt_str(p, "designSubDir");
            Ok(studio_designs::commit_saved_design(
                custom, id, &rec, &png, sub,
            ))
        }
        "studios.designs.save_bundle" => {
            let bundle_dir = Path::new(req_str(p, "bundleDir")?);
            let ws_root = Path::new(req_str(p, "workspaceRoot")?);
            let rel = req_str(p, "designDirRel")?;
            let files =
                save_bundle(bundle_dir, ws_root, rel).map_err(|e| anyhow::anyhow!("{e}"))?;
            Ok(serde_json::to_value(files)?)
        }
        "studios.designs.update_meta" => {
            let designs_dir = Path::new(req_str(p, "designsDir")?);
            let id = req_str(p, "id")?;
            let patch = p
                .get("patch")
                .ok_or_else(|| anyhow::anyhow!("Missing patch"))?;
            let updated =
                update_meta(designs_dir, id, patch).map_err(|e| anyhow::anyhow!("{e}"))?;
            Ok(serde_json::to_value(updated)?)
        }
        "studios.designs.remove" => {
            let designs_dir = Path::new(req_str(p, "designsDir")?);
            let id = req_str(p, "id")?;
            Ok(json!(remove_design(designs_dir, id)))
        }
        "studios.designs.scan_dirs" => {
            let root = Path::new(req_str(p, "workspaceRoot")?);
            Ok(Value::Array(studio_designs::scan_project_design_dirs(root)))
        }
        "studios.designs.pick_open_path" => {
            let root = Path::new(req_str(p, "workspaceRoot")?);
            let prefer = opt_str(p, "preferDir").unwrap_or("");
            Ok(json!(studio_designs::pick_open_path(root, prefer)))
        }
        "studios.designs.resolve_workspace" => {
            let rec = p.get("rec").unwrap_or(&Value::Null);
            let projs = p.get("projects").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
            Ok(studio_designs::resolve_design_workspace(rec, projs))
        }
        "studios.designs.systems_list" => {
            let custom = p.get("custom").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
            let projs = p.get("projects").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
            let custom_dir = Path::new(req_str(p, "customDir")?);
            let active = opt_str(p, "activeRoot").unwrap_or("");
            Ok(studio_designs::build_systems_list(custom, projs, custom_dir, active))
        }
        "studios.designs.wrap_html" => Ok(json!(studio_designs::wrap_html(
            opt_str(p, "html").unwrap_or("")
        ))),
        "studios.designs.prepare_save" => Ok(studio_designs::prepare_save(
            Path::new(req_str(p, "builtinDir")?),
            Path::new(req_str(p, "customDir")?),
            Path::new(req_str(p, "thumbsDir")?),
            p.get("raw").unwrap_or(&Value::Null),
            opt_str(p, "randHex").unwrap_or("000000"),
            p.get("nowMs").and_then(Value::as_u64).unwrap_or(0),
        )),
        "studios.designs.prepare_update" => Ok(studio_designs::prepare_update(
            p.get("raw").unwrap_or(&Value::Null),
            p.get("nowMs").and_then(Value::as_u64).unwrap_or(0),
        )),
        "studios.tools.call" => {
            let name = req_str(p, "name")?;
            let args = p.get("args").unwrap_or(&Value::Null);
            let root = opt_str(p, "root").filter(|s| !s.is_empty()).map(Path::new);
            let lib_dir = Path::new(req_str(p, "libDir")?);
            Ok(zenith_studios::preview::call_design_tool(name, args, root, lib_dir))
        }
        "studios.designs.plan_open_system" => {
            let custom = p.get("custom").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
            let projs = p.get("projects").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
            let custom_dir = Path::new(req_str(p, "customDir")?);
            let req = p.get("req").unwrap_or(&Value::Null);
            Ok(studio_designs::plan_open_system(custom, projs, custom_dir, req))
        }
        "studios.remotion.status" => {
            let root = opt_str(p, "root").filter(|s| !s.is_empty()).map(Path::new);
            let project_dir = opt_str(p, "projectDir").filter(|s| !s.is_empty());
            Ok(serde_json::to_value(
                zenith_studios::remotion::inspect_remotion_project(root, project_dir),
            )?)
        }
        "studios.remotion.init" => {
            let root = Path::new(req_str(p, "root")?);
            let opts: zenith_studios::remotion::RemotionInitOptions =
                serde_json::from_value(p.get("args").cloned().unwrap_or_else(|| json!({})))
                    .unwrap_or_default();
            match zenith_studios::remotion::scaffold_remotion_project(root, &opts) {
                Ok(rep) => Ok(serde_json::to_value(rep)?),
                Err(e) => Ok(json!({ "ok": false, "error": e })),
            }
        }
        "studios.remotion.validate" => {
            let root = Path::new(req_str(p, "root")?);
            let project_dir = opt_str(p, "projectDir").filter(|s| !s.is_empty());
            Ok(serde_json::to_value(
                zenith_studios::remotion::audit_remotion_project(root, project_dir),
            )?)
        }
        "studios.remotion.plan_cli" => {
            let action = req_str(p, "action")?;
            let root = Path::new(req_str(p, "root")?);
            let args = p.get("args").unwrap_or(&Value::Null);
            match zenith_studios::remotion::plan_remotion_cli(action, root, args) {
                Ok(plan) => Ok(json!({ "ok": true, "plan": plan })),
                Err(e) => Ok(json!({ "ok": false, "error": e })),
            }
        }
        "studios.skillcreator.scaffold" => {
            let id = opt_str(p, "id").unwrap_or("");
            let title = opt_str(p, "title").unwrap_or("");
            let domain = opt_str(p, "domain").unwrap_or("");
            Ok(zenith_studios::skillcreator::scaffold_draft(id, title, domain))
        }
        "studios.skillcreator.prompt" => {
            Ok(json!(zenith_studios::skillcreator::system_prompt()))
        }
        "studios.skillcreator.tool_defs" => {
            Ok(zenith_studios::skillcreator::tool_defs())
        }
        "studios.skillcreator.filter_tree" => Ok(zenith_studios::skillcreator::filter_tree(
            p.get("tree").unwrap_or(&Value::Null),
            opt_str(p, "source").unwrap_or(""),
            opt_str(p, "query").unwrap_or(""),
        )),
        "studios.codesign.prompt" => Ok(json!(studio_codesign::system_prompt(
            p.get("plan").and_then(Value::as_bool).unwrap_or(false),
            p.get("report").and_then(Value::as_bool).unwrap_or(false),
            opt_str(p, "format").unwrap_or("auto"),
            opt_str(p, "modelName").unwrap_or(""),
            p.get("designMd").and_then(Value::as_str),
        ))),
        "studios.codesign.resource_manifest" => Ok(json!(studio_codesign::resource_manifest(
            Path::new(req_str(p, "templatesDir")?),
        ))),
        "studios.codesign.tool_defs" => Ok(studio_codesign::tool_defs()),
        "studios.codesign.describe" => Ok(serde_json::to_value(studio_codesign::describe(
            req_str(p, "name")?,
            p.get("args").unwrap_or(&Value::Null),
        ))?),
        "studios.codesign.is_looking" => Ok(json!(studio_codesign::is_looking(
            req_str(p, "name")?,
            p.get("args").unwrap_or(&Value::Null),
        ))),
        "studios.codesign.editmode_parse" => {
            let val = studio_codesign_em::parse_editmode_block(opt_str(p, "source").unwrap_or(""))
                .map_err(|e| anyhow::anyhow!("{e}"))?;
            Ok(val.unwrap_or(Value::Null))
        }
        "studios.codesign.editmode_replace" => Ok(json!(studio_codesign_em::replace_editmode_block(
            opt_str(p, "source").unwrap_or(""),
            p.get("tokens").unwrap_or(&Value::Null),
        ))),
        "studios.codesign.editmode_normalize" => Ok(
            studio_codesign_em::normalize_legacy_editmode_block(
                opt_str(p, "source").unwrap_or(""),
            )
            .map_or(Value::Null, Value::String),
        ),
        "studios.codesign.editmode_tweak_schema" => {
            let val = studio_codesign_em::parse_tweak_schema(opt_str(p, "source").unwrap_or(""))
                .map_err(|e| anyhow::anyhow!("{e}"))?;
            Ok(val.unwrap_or(Value::Null))
        }
        "studios.codesign.editmode_replace_schema" => {
            Ok(json!(studio_codesign_em::replace_tweak_schema(
                opt_str(p, "source").unwrap_or(""),
                p.get("schema").unwrap_or(&Value::Null),
            )))
        }
        "studios.codesign.editmode_inspect" => Ok(studio_codesign_em::inspect_tweak_source(
            opt_str(p, "source").unwrap_or(""),
        )),
        "studios.codesign.editmode_apply_file" => {
            Ok(studio_codesign_em::apply_tweak_patch_to_file(
                Path::new(req_str(p, "absPath")?),
                p.get("patch").unwrap_or(&Value::Null),
            ))
        }
        "studios.codesign.design_md_parse" => {
            studio_codesign_dm::parse_design_md(opt_str(p, "raw").unwrap_or(""))
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "studios.codesign.design_md_validate" => Ok(Value::Array(
            studio_codesign_dm::validate_design_md(opt_str(p, "raw").unwrap_or("")),
        )),
        "studios.codesign.design_md_serialize" => Ok(json!(studio_codesign_dm::serialize_design_md(
            p.get("frontmatter").unwrap_or(&Value::Null),
            p.get("sections").unwrap_or(&Value::Null),
        ))),
        "studios.codesign.design_md_format_prompt" => {
            Ok(json!(studio_codesign_dm::format_design_md_for_prompt(
                opt_str(p, "raw").unwrap_or(""),
            )))
        }
        "studios.codesign.design_md_summary" => Ok(
            studio_codesign_dm::extract_summary_from_design_md(opt_str(p, "raw").unwrap_or("")),
        ),
        "studios.codesign.design_md_css_vars" => Ok(
            studio_codesign_dm::extract_from_css_vars(opt_str(p, "css").unwrap_or("")),
        ),
        "studios.codesign.safe_inside" => Ok(studio_codesign_ws::safe_inside(
            opt_str(p, "root").unwrap_or(""),
            opt_str(p, "relPath").unwrap_or(""),
        )
        .map_or(Value::Null, |(abs, rel)| {
            json!({ "abs": abs, "rel": rel })
        })),
        "studios.codesign.inspect_workspace" => Ok(studio_codesign_ws::inspect_workspace(
            opt_str(p, "root").unwrap_or(""),
        )),
        "studios.codesign.summarize_workspace" => {
            Ok(json!(studio_codesign_ws::summarize_workspace_inspection(
                p.get("info").unwrap_or(&Value::Null),
            )))
        }
        "studios.codesign.load_scaffolds" => {
            let m = studio_codesign_ws::load_scaffold_manifest(Path::new(req_str(
                p,
                "templatesDir",
            )?))
            .map_err(|e| anyhow::anyhow!("{e}"))?;
            Ok(Value::Object(m))
        }
        "studios.codesign.run_scaffold" => Ok(studio_codesign_ws::run_scaffold(
            opt_str(p, "kind").unwrap_or(""),
            opt_str(p, "destPath").unwrap_or(""),
            opt_str(p, "root").unwrap_or(""),
            Path::new(req_str(p, "templatesDir")?),
        )),
        "studios.codesign.list_brand_refs" => Ok(Value::Array(
            studio_codesign_ws::list_brand_refs(Path::new(req_str(p, "templatesDir")?)),
        )),
        "studios.codesign.read_brand_ref" => Ok(studio_codesign_ws::read_brand_ref(
            opt_str(p, "slug").unwrap_or(""),
            Path::new(req_str(p, "templatesDir")?),
        )
        .unwrap_or(Value::Null)),
        "studios.codesign.apply_brand_ref" => {
            Ok(studio_codesign_ws::apply_brand_ref_to_workspace(
                opt_str(p, "slug").unwrap_or(""),
                opt_str(p, "root").unwrap_or(""),
                Path::new(req_str(p, "templatesDir")?),
            ))
        }
        "studios.codesign.list_method_skills" => Ok(Value::Array(
            studio_codesign_ws::list_method_skills(Path::new(req_str(p, "templatesDir")?)),
        )),
        "studios.codesign.list_patterns" => Ok(Value::Array(
            studio_codesign_ws::list_patterns(Path::new(req_str(p, "templatesDir")?)),
        )),
        "studios.codesign.list_frames" => Ok(Value::Array(
            studio_codesign_ws::list_frames(Path::new(req_str(p, "templatesDir")?)),
        )),
        "studios.codesign.list_resources" => Ok(studio_codesign_ws::list_resources(Path::new(
            req_str(p, "templatesDir")?,
        ))),
        "studios.codesign.load_skill" => Ok(studio_codesign_ws::load_skill_by_name(
            opt_str(p, "name").unwrap_or(""),
            Path::new(req_str(p, "templatesDir")?),
        )),
        "studios.codesign.lint_artifact" => Ok(studio_codesign_ws::lint_artifact(
            opt_str(p, "source").unwrap_or(""),
            p.get("designMd").and_then(Value::as_str),
        )),
        "studios.codesign.decompose_ui_kit" => Ok(studio_codesign_ws::decompose_to_ui_kit(
            p.get("args").unwrap_or(&Value::Null),
            opt_str(p, "root").unwrap_or(""),
            opt_str(p, "generatedAt").unwrap_or(""),
        )),
        _ => bail!("Unknown studios RPC operation: {op}"),
    }
}

fn swarm_paths(p: &Value) -> Result<swarm_managers::ManagerPaths<'_>> {
    Ok(swarm_managers::ManagerPaths {
        ext_dir: Path::new(req_str(p, "extDir")?),
        builtin_presets: Path::new(req_str(p, "builtinPresetsDir")?),
        builtin_skills: Path::new(req_str(p, "builtinSkillsDir")?),
    })
}

fn extra_skills_presets(p: &Value) -> (Vec<SkillDoc>, Vec<PresetDoc>) {
    let skills: Vec<SkillDoc> = p
        .get("extraSkills")
        .cloned()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();
    let presets: Vec<PresetDoc> = p
        .get("extraPresets")
        .cloned()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();
    (skills, presets)
}

#[allow(clippy::too_many_lines)]
fn dispatch_swarm_stateless(op: &str, p: &Value) -> Result<Value> {
    match op {
        "swarm.managers.list_state" => {
            let paths = swarm_paths(p)?;
            let (es, ep) = extra_skills_presets(p);
            Ok(swarm_managers::list_state(&paths, &es, &ep))
        }
        "swarm.managers.get_graph" => {
            let paths = swarm_paths(p)?;
            let (es, ep) = extra_skills_presets(p);
            let id = opt_str(p, "id").unwrap_or("");
            Ok(swarm_managers::get_graph(&paths, id, &es, &ep).unwrap_or(Value::Null))
        }
        "swarm.managers.save_graph" => {
            let paths = swarm_paths(p)?;
            let (es, ep) = extra_skills_presets(p);
            let id = opt_str(p, "id").unwrap_or("");
            let graph = p.get("graph").cloned().unwrap_or_else(|| json!({}));
            Ok(swarm_managers::save_graph(&paths, id, &graph, &es, &ep))
        }
        "swarm.managers.create" => {
            let paths = swarm_paths(p)?;
            let (es, ep) = extra_skills_presets(p);
            let input = p.get("input").cloned().unwrap_or_else(|| json!({}));
            Ok(swarm_managers::create_manager(&paths, &input, &es, &ep))
        }
        "swarm.managers.delete" => {
            let paths = swarm_paths(p)?;
            let (es, ep) = extra_skills_presets(p);
            let id = opt_str(p, "id").unwrap_or("");
            Ok(swarm_managers::delete_manager(&paths, id, &es, &ep))
        }
        "swarm.managers.section" => {
            let paths = swarm_paths(p)?;
            let (es, ep) = extra_skills_presets(p);
            let req = p.get("req").cloned().unwrap_or_else(|| json!({}));
            Ok(swarm_managers::manage_section(&paths, &req, &es, &ep))
        }
        "swarm.managers.node" => {
            let paths = swarm_paths(p)?;
            let (es, ep) = extra_skills_presets(p);
            let req = p.get("req").cloned().unwrap_or_else(|| json!({}));
            Ok(swarm_managers::mutate_node(&paths, &req, &es, &ep))
        }
        "swarm.managers.inspect_path" => Ok(swarm_managers::inspect_path(
            opt_str(p, "path").unwrap_or(""),
        )),
        "swarm.managers.create_file" => {
            let paths = swarm_paths(p)?;
            let opts = p.get("opts").cloned().unwrap_or_else(|| json!({}));
            Ok(swarm_managers::create_file(&paths, &opts))
        }
        "swarm.managers.skill_doc_list" => {
            let paths = swarm_paths(p)?;
            let (es, ep) = extra_skills_presets(p);
            let mid = opt_str(p, "managerId").unwrap_or("");
            Ok(swarm_managers::skill_doc_list(&paths, mid, &es, &ep))
        }
        "swarm.managers.skill_doc_read" => {
            let paths = swarm_paths(p)?;
            let (es, ep) = extra_skills_presets(p);
            let mid = opt_str(p, "managerId").unwrap_or("");
            let dp = opt_str(p, "docPath").unwrap_or("");
            Ok(swarm_managers::skill_doc_read(&paths, mid, dp, &es, &ep))
        }
        "swarm.managers.skill_doc_write" => {
            let paths = swarm_paths(p)?;
            let (es, ep) = extra_skills_presets(p);
            let mid = opt_str(p, "managerId").unwrap_or("");
            let doc = p.get("doc").cloned().unwrap_or_else(|| json!({}));
            Ok(swarm_managers::skill_doc_write(&paths, mid, &doc, &es, &ep))
        }
        "swarm.managers.skill_doc_create" => {
            let paths = swarm_paths(p)?;
            let (es, ep) = extra_skills_presets(p);
            let mid = opt_str(p, "managerId").unwrap_or("");
            let opts = p.get("opts").cloned().unwrap_or_else(|| json!({}));
            Ok(swarm_managers::skill_doc_create(
                &paths, mid, &opts, &es, &ep,
            ))
        }
        "swarm.managers.skill_doc_remove" => {
            let paths = swarm_paths(p)?;
            let (es, ep) = extra_skills_presets(p);
            let mid = opt_str(p, "managerId").unwrap_or("");
            let dp = opt_str(p, "docPath").unwrap_or("");
            Ok(swarm_managers::skill_doc_remove(&paths, mid, dp, &es, &ep))
        }
        "swarm.managers.tool_call" => {
            let paths = swarm_paths(p)?;
            let (es, ep) = extra_skills_presets(p);
            let name = req_str(p, "name")?;
            let args = p.get("args").cloned().unwrap_or_else(|| json!({}));
            let active = opt_str(p, "activeManagerId");
            Ok(swarm_managers::manager_tool_call(
                &paths, name, &args, &es, &ep, active,
            ))
        }
        "swarm.team_save.save" => {
            let dir = Path::new(req_str(p, "dir")?);
            let session = opt_str(p, "session").unwrap_or("");
            let text = opt_str(p, "text").unwrap_or("");
            let agents = p.get("agents").cloned().unwrap_or_else(|| json!([]));
            let team = p.get("team").cloned().unwrap_or(Value::Null);
            Ok(json!(swarm_team_save::save(
                dir, session, text, &agents, &team
            )))
        }
        "swarm.team_save.take" => {
            let dir = Path::new(req_str(p, "dir")?);
            let session = opt_str(p, "session").unwrap_or("");
            Ok(swarm_team_save::take(dir, session))
        }
        "swarm.wires.anthropic_turns" => {
            let msgs = req_array(p, "messages")?;
            Ok(Value::Array(swarm_wires::anthropic_turns(&msgs)))
        }
        "swarm.wires.gemini_contents" => {
            let msgs = req_array(p, "messages")?;
            Ok(Value::Array(swarm_wires::gemini_contents(&msgs)))
        }
        "swarm.wires.build" => {
            let wire_id = req_str(p, "wireId")?;
            Ok(swarm_wires::build_request(wire_id, p))
        }
        "swarm.wires.remap" => {
            let wire_id = req_str(p, "wireId")?;
            let body = p.get("body").cloned().unwrap_or_else(|| json!({}));
            let msgs = req_array(p, "messages")?;
            let system = opt_str(p, "system").unwrap_or("");
            Ok(swarm_wires::remap_body(wire_id, &body, &msgs, system))
        }
        "swarm.wires.openai_usage" => {
            let u = p.get("usage").cloned().unwrap_or_else(|| json!({}));
            Ok(swarm_wires::openai_usage(&u))
        }
        "swarm.wires.sse_step" => {
            let wire_id = opt_str(p, "wireId").unwrap_or("openai");
            let ev = p.get("ev").unwrap_or(&Value::Null);
            Ok(swarm_wires::sse_step(wire_id, ev))
        }
        "swarm.decision.clean_prefs" => {
            let raw = p.get("raw").cloned().unwrap_or(Value::Null);
            Ok(swarm_decision::clean_prefs(&raw))
        }
        "swarm.decision.questions_of" => {
            let list = p.get("list").cloned().unwrap_or(Value::Null);
            Ok(swarm_decision::questions_of(&list).unwrap_or(Value::Null))
        }
        _ => bail!("Unknown swarm RPC operation: {op}"),
    }
}

impl BackendState {
    fn dispatch_swarm(&self, op: &str, p: &Value) -> Result<Value> {
        if op.starts_with("swarm.wires.stream.") {
            return self.dispatch_wire_stream(op, p);
        }
        if op.starts_with("swarm.orch.") {
            let mut guard = self
                .swarm_orch
                .lock()
                .map_err(|_| anyhow::anyhow!("Swarm orchestrator lock poisoned"))?;
            return guard
                .dispatch_rpc(op, p)
                .map_err(|e| anyhow::anyhow!("{e}"));
        }
        dispatch_swarm_stateless(op, p)
    }

    fn dispatch_wire_stream(&self, op: &str, p: &Value) -> Result<Value> {
        let id = p["id"].as_u64().context("Missing provider stream ID")?;
        let mut streams = self.wire_streams.lock()
            .map_err(|_| anyhow::anyhow!("Provider stream lock poisoned"))?;
        match op {
            "swarm.wires.stream.start" => {
                if streams.len() >= 256 || streams.contains_key(&id) {
                    bail!("Too many active provider streams or duplicate stream ID");
                }
                let wire = req_str(p, "wireId")?.to_owned();
                streams.insert(id, swarm_wires::WireStream::new(wire));
                Ok(Value::Null)
            }
            "swarm.wires.stream.push" => {
                let stream = streams.get_mut(&id).context("Provider stream is closed")?;
                Ok(serde_json::to_value(stream.push_chunk(req_str(p, "chunk")?))?)
            }
            "swarm.wires.stream.finish" => Ok(streams.remove(&id)
                .context("Provider stream is closed")?.into_response()),
            "swarm.wires.stream.close" => {
                streams.remove(&id);
                Ok(Value::Null)
            }
            _ => bail!("Unknown provider stream operation: {op}"),
        }
    }
}

fn dispatch_harness_prompts(op: &str, p: &Value) -> Result<Value> {
    match op {
        "harness.prompts.bundle" => Ok(serde_json::to_value(harness_prompts::bundle())?),
        "harness.prompts.standing" => Ok(json!(harness_prompts::standing(
            opt_str(p, "text").unwrap_or("")
        ))),
        "harness.prompts.standing_changed" => Ok(json!(harness_prompts::standing_changed(
            opt_str(p, "text").unwrap_or("")
        ))),
        "harness.prompts.resumed" => Ok(json!(harness_prompts::resumed(
            opt_str(p, "reason").unwrap_or(""),
            p.get("remembered")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            p.get("solo").and_then(Value::as_bool).unwrap_or(false),
        ))),
        "harness.prompts.team_back" => Ok(json!(harness_prompts::team_back(
            opt_str(p, "text").unwrap_or("")
        ))),
        "harness.prompts.team_lost" => Ok(json!(harness_prompts::team_lost(
            opt_str(p, "text").unwrap_or("")
        ))),
        "harness.prompts.goal_round" => Ok(json!(harness_prompts::goal_round(
            opt_str(p, "objective").unwrap_or(""),
            u32::try_from(p.get("round").and_then(Value::as_u64).unwrap_or(1)).unwrap_or(1),
            u32::try_from(p.get("max").and_then(Value::as_u64).unwrap_or(1)).unwrap_or(1),
        ))),
        "harness.prompts.talk_words" => Ok(json!(harness_prompts::talk_words(
            opt_str(p, "text").unwrap_or("")
        ))),
        "harness.prompts.brain_todo" => Ok(json!(harness_prompts::brain_todo(
            opt_str(p, "text").unwrap_or("")
        ))),
        "harness.prompts.hook_stop" => Ok(json!(harness_prompts::hook_stop(
            opt_str(p, "reason").unwrap_or("")
        ))),
        "harness.prompts.brain_text" => Ok(json!(harness_prompts::brain_prompt_text(
            p.get("hasRoot").and_then(Value::as_bool).unwrap_or(false),
            p.get("plan").and_then(Value::as_bool).unwrap_or(false),
            p.get("solo").and_then(Value::as_bool).unwrap_or(false),
            opt_str(p, "role").unwrap_or(""),
            opt_str(p, "digest").unwrap_or(""),
            opt_str(p, "todo").unwrap_or(""),
            opt_str(p, "skills").unwrap_or(""),
        ))),
        "harness.prompts.brain_open" => Ok(json!(harness_prompts::brain_open_prompt(
            p.get("left")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice),
        ))),
        "harness.prompts.talk_open" => Ok(json!(harness_prompts::talk_open_prompt(
            p.get("list")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice),
        ))),
        "harness.prompts.todo_open" => Ok(json!(harness_prompts::todo_open_prompt(
            p.get("left")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice),
        ))),
        _ => bail!("Unknown harness prompt RPC operation: {op}"),
    }
}

#[allow(clippy::too_many_lines)]
fn dispatch_harness(op: &str, p: &Value) -> Result<Value> {
    if op.starts_with("harness.prompts.") {
        return dispatch_harness_prompts(op, p);
    }
    match op {
        "harness.defs.declared_for_role" => {
            let input: DeclaredRoleInput = serde_json::from_value(p.clone())?;
            Ok(serde_json::to_value(declared_for_role(&input))?)
        }
        "harness.defs.shared_core" => Ok(shared_core_defs()),
        "harness.defs.design_studio" => Ok(Value::Array(design_studio_defs())),
        "harness.describe" => {
            let studio = opt_str(p, "studio").unwrap_or("base");
            let name = req_str(p, "name")?;
            let args = p.get("args").cloned().unwrap_or_else(|| json!({}));
            Ok(serde_json::to_value(describe_tool(studio, name, &args))?)
        }
        "harness.is_looking" | "harness.parallel" => {
            let studio = opt_str(p, "studio").unwrap_or("base");
            let name = req_str(p, "name")?;
            let args = p.get("args").cloned().unwrap_or_else(|| json!({}));
            Ok(json!(is_looking_tool(studio, name, &args)))
        }
        "harness.environment" => {
            let platform = opt_str(p, "platform").unwrap_or_else(|| {
                if p.get("isWindows").and_then(Value::as_bool).unwrap_or(false) {
                    "win32"
                } else {
                    "linux"
                }
            });
            let root = if p.get("hasRoot").and_then(Value::as_bool) == Some(false) {
                None
            } else {
                opt_str(p, "root")
            };
            let scratch = p.get("scratch").and_then(Value::as_bool).unwrap_or(false);
            Ok(json!(harness_runtime::environment_text_with_scratch(
                platform,
                opt_str(p, "release").unwrap_or(""),
                opt_str(p, "date").unwrap_or(""),
                root,
                opt_str(p, "seePrompt").unwrap_or(""),
                scratch,
            )))
        }
        "harness.fit" => {
            let text = opt_str(p, "text").unwrap_or("");
            let spill = req_str(p, "spillFile")?;
            Ok(json!(harness_runtime::fit_result(text, Path::new(spill))))
        }
        "harness.normalize_todos" => {
            let args = p.get("args").unwrap_or(&Value::Null);
            Ok(harness_runtime::normalize_todos(args))
        }
        "harness.prepare_present" => {
            let root = opt_str(p, "root");
            let args = p.get("args").unwrap_or(&Value::Null);
            Ok(harness_runtime::prepare_present(root, args))
        }
        "harness.parse_ask_user" => {
            let args = p.get("args").unwrap_or(&Value::Null);
            Ok(harness_runtime::parse_ask_user(args))
        }
        "harness.eval_goal_update" => Ok(harness_runtime::eval_goal_update(
            opt_str(p, "agent").unwrap_or(""),
            p.get("args").unwrap_or(&Value::Null),
        )),
        "harness.skill_tool_defs" => Ok(json!({
            "defs": zenith_tools::tool_defs::defs_for("skill_all"),
            "readDefs": zenith_tools::tool_defs::defs_for("skill_read"),
        })),
        "harness.format_skill_save" => Ok(harness_runtime::format_skill_save(
            p.get("result").unwrap_or(&Value::Null),
        )),
        "harness.format_design_reply" => Ok(harness_runtime::format_design_tool_reply(
            opt_str(p, "kind").unwrap_or(""),
            p.get("data").unwrap_or(&Value::Null),
        )),
        "harness.smart_call_defs" => tools_defs::defs_for("smart_call")
            .ok_or_else(|| anyhow::anyhow!("smart_call tool defs missing")),
        "harness.jev.inventory" => Ok(serde_json::to_value(harness_jev::build_inventory(p))?),
        "harness.jev.format_listing" => {
            let inv: harness_jev::CapabilityInventory = p
                .get("inventory")
                .cloned()
                .and_then(|v| serde_json::from_value(v).ok())
                .unwrap_or_else(|| harness_jev::build_inventory(p));
            let include = opt_str_vec(p, "include");
            let active = opt_str_vec(p, "activeTools");
            Ok(harness_jev::format_listing(&inv, &include, &active))
        }
        "harness.jev.build_request" => Ok(harness_jev::build_jev_request(p)),
        "harness.jev.decode_route" => Ok(serde_json::to_value(harness_jev::decode_jev_route(p))?),
        "harness.jev.route_offline" => Ok(serde_json::to_value(harness_jev::route_offline(p))?),
        "harness.jev.resolve_unlocks" => {
            let studio = opt_str(p, "studio").unwrap_or("base");
            let role = opt_str(p, "role").unwrap_or("main");
            let requested = opt_str_vec(p, "requested");
            Ok(harness_jev::resolve_unlocks(studio, role, &requested))
        }
        "harness.jev.parse_smart_call" => Ok(harness_jev::parse_smart_call(p)),
        "harness.jev.format_smart_call_result" => Ok(harness_jev::format_smart_call_result(p)),
        "harness.jev.format_route_note" => Ok(json!(harness_jev::format_route_note(p))),
        "harness.policy.unlock_from" => {
            let studio = opt_str(p, "studio").unwrap_or("base");
            let name = opt_str(p, "name").unwrap_or("");
            let args = p.get("args").unwrap_or(&Value::Null);
            let result = p.get("result").unwrap_or(&Value::Null);
            Ok(json!(harness_policy::unlock_from(studio, name, args, result)))
        }
        "harness.policy.studio_tool_policy" => Ok(harness_policy::studio_tool_policy(p)),
        "harness.policy.can_auto_unlock" => Ok(harness_policy::can_auto_unlock(p)),
        "harness.handoff.save" => {
            let dir = opt_str(p, "dir").unwrap_or("");
            let root = opt_str(p, "root").unwrap_or("");
            if dir.is_empty() {
                return Ok(json!({ "ok": false, "error": "Missing handoff dir." }));
            }
            Ok(zenith_harness::handoff::save_handoff(
                std::path::Path::new(dir),
                root,
                p,
            ))
        }
        "harness.handoff.load" => {
            let dir = opt_str(p, "dir").unwrap_or("");
            let root = opt_str(p, "root").unwrap_or("");
            if dir.is_empty() || root.is_empty() {
                return Ok(Value::Null);
            }
            let max_age = p
                .get("maxAgeSecs")
                .and_then(Value::as_u64)
                .unwrap_or(zenith_harness::handoff::DEFAULT_MAX_AGE_SECS);
            let loaded = zenith_harness::handoff::load_handoff(
                std::path::Path::new(dir),
                root,
                max_age,
            );
            Ok(loaded
                .and_then(|h| serde_json::to_value(h).ok())
                .unwrap_or(Value::Null))
        }
        "harness.handoff.format_note" => {
            let Some(raw) = p.get("handoff").filter(|v| v.is_object()) else {
                return Ok(json!(""));
            };
            let Ok(h) = serde_json::from_value::<zenith_harness::handoff::SessionHandoff>(raw.clone()) else {
                return Ok(json!(""));
            };
            Ok(json!(zenith_harness::handoff::format_handoff_note(&h)))
        }
        _ => bail!("Unknown harness RPC operation: {op}"),
    }
}

async fn dispatch_plugin_acquisition(op: &str, params: Value) -> Result<Value> {
    use zenith_plugins::store::acquisition::{Checkout, DependencyInstall};

    if op == "plugins.acquire.dependencies" {
        let request: DependencyInstall = serde_json::from_value(params)?;
        request.install().await.map_err(anyhow::Error::msg)?;
        return Ok(Value::Null);
    }
    let patterns = opt_str_vec(&params, "patterns");
    let checkout: Checkout = serde_json::from_value(params)?;
    match op {
        "plugins.acquire.resolve_ref" => checkout.resolve_ref().await.map_err(anyhow::Error::msg),
        "plugins.acquire.clone" => Ok(json!(checkout.clone_repository().await.map_err(anyhow::Error::msg)?)),
        "plugins.acquire.checkout" => {
            checkout.checkout(&patterns).await.map_err(anyhow::Error::msg)?;
            Ok(Value::Null)
        }
        "plugins.acquire.finish" => {
            tokio::task::spawn_blocking(move || checkout.finish()).await?.map_err(anyhow::Error::msg)?;
            Ok(Value::Null)
        }
        _ => bail!("Unknown plugin acquisition operation: {op}"),
    }
}

#[allow(clippy::too_many_lines)]
fn dispatch_plugins(op: &str, p: &Value) -> Result<Value> {
    match op {
        "plugins.store.parse_repository" => {
            let raw = opt_str(p, "input").unwrap_or("");
            plugin_store::parse_repository(raw)
                .map(|parsed| serde_json::to_value(parsed).unwrap_or(Value::Null))
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.store.id_for" => {
            let owner = req_str(p, "owner")?;
            let repo = req_str(p, "repo")?;
            let part = opt_str(p, "part");
            Ok(json!(plugin_store::id_for(owner, repo, part)))
        }
        "plugins.store.prefixed_id" => {
            let name = opt_str(p, "name").unwrap_or("");
            let fallback = opt_str(p, "fallback").unwrap_or("mcp");
            let max_base = opt_usize(p, "maxBase").unwrap_or(40);
            let seed = opt_str(p, "seed").unwrap_or("");
            Ok(json!(plugin_store::prefixed_id(
                name, fallback, max_base, seed
            )))
        }
        "plugins.store.safe_relative" => Ok(json!(plugin_store::safe_relative(
            opt_str(p, "path").unwrap_or("")
        ))),
        "plugins.store.inspect_tree" => {
            let root = Path::new(req_str(p, "root")?);
            let allow_modules = p
                .get("allowModules")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            plugin_store::inspect_tree(root, allow_modules)
                .map(|stats| serde_json::to_value(stats).unwrap_or(Value::Null))
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.claude.read_plugin" => {
            let root = Path::new(req_str(p, "root")?);
            let extra = p.get("extra").filter(|v| !v.is_null());
            plugin_claude::read_plugin(root, extra)
                .map(|res| serde_json::to_value(res).unwrap_or(Value::Null))
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.claude.read_marketplace" => {
            let root = Path::new(req_str(p, "root")?);
            plugin_claude::read_marketplace(root)
                .map(|res| serde_json::to_value(res).unwrap_or(Value::Null))
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.claude.looks_like_plugin" => {
            let root = Path::new(req_str(p, "root")?);
            Ok(json!(plugin_claude::looks_like_plugin(root)))
        }
        "plugins.claude.expand_vars" => {
            let text = opt_str(p, "text").unwrap_or("");
            let vars: BTreeMap<String, String> = p
                .get("vars")
                .cloned()
                .map(serde_json::from_value)
                .transpose()?
                .unwrap_or_default();
            let env: BTreeMap<String, String> = p
                .get("env")
                .cloned()
                .map(serde_json::from_value)
                .transpose()?
                .unwrap_or_default();
            Ok(json!(plugin_claude::expand_vars(text, &vars, &env)))
        }
        "plugins.claude.launch" => {
            let server: plugin_claude::ClaudeMcpServer =
                serde_json::from_value(p.get("server").cloned().unwrap_or_else(|| json!({})))?;
            let root = opt_str(p, "root").unwrap_or("");
            let env: BTreeMap<String, String> = p
                .get("env")
                .cloned()
                .map(serde_json::from_value)
                .transpose()?
                .unwrap_or_default();
            Ok(serde_json::to_value(plugin_claude::launch(
                &server, root, &env,
            ))?)
        }
        "plugins.hooks.identity" => {
            let name = req_str(p, "name")?;
            let args = p.get("args").cloned().unwrap_or_else(|| json!({}));
            let root = opt_str(p, "root").map(Path::new);
            Ok(serde_json::to_value(plugin_hooks::identity(
                name, &args, root,
            ))?)
        }
        "plugins.hooks.matches" => {
            let matcher = opt_str(p, "matcher").unwrap_or("");
            let tool = opt_str(p, "tool").unwrap_or("");
            Ok(json!(plugin_hooks::matches_tool(matcher, tool)))
        }
        "plugins.hooks.verdict_of" => {
            let text = opt_str(p, "text").unwrap_or("");
            Ok(serde_json::to_value(plugin_hooks::verdict_of(text))?)
        }
        "plugins.hooks.judge" => {
            let code = p
                .get("code")
                .and_then(Value::as_i64)
                .and_then(|n| i32::try_from(n).ok());
            let stdout = opt_str(p, "stdout").unwrap_or("");
            let stderr = opt_str(p, "stderr").unwrap_or("");
            let event = opt_str(p, "event").unwrap_or("");
            Ok(serde_json::to_value(plugin_hooks::judge(
                code, stdout, stderr, event,
            ))?)
        }
        "plugins.hooks.reverse" => {
            let name = req_str(p, "name")?;
            let args = p.get("args").cloned().unwrap_or_else(|| json!({}));
            let input = p.get("input").cloned().unwrap_or_else(|| json!({}));
            let root = opt_str(p, "root").map(Path::new);
            Ok(plugin_hooks::reverse_input(name, &args, &input, root))
        }
        "plugins.hooks.transcript_jsonl" => {
            let list = p
                .get("list")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let timestamp = opt_str(p, "timestamp").unwrap_or("");
            Ok(json!(plugin_hooks::transcript_jsonl(&list, timestamp)))
        }
        "plugins.hooks.tool_response" => {
            let result = p.get("result").unwrap_or(&Value::Null);
            Ok(plugin_hooks::tool_response_value(result))
        }
        "plugins.hooks.is_mcp_call" => Ok(json!(plugin_hooks::is_mcp_call(
            opt_str(p, "name").unwrap_or("")
        ))),
        "plugins.hooks.clamp_mcp_output" => {
            let output = p.get("output").unwrap_or(&Value::Null);
            Ok(plugin_hooks::clamp_mcp_output(output))
        }
        "plugins.hooks.build_eval_prompt" => Ok(json!(plugin_hooks::build_eval_prompt(
            opt_str(p, "prompt").unwrap_or(""),
            p.get("payload").unwrap_or(&Value::Null),
        ))),
        "plugins.hooks.build_log" => Ok(plugin_hooks::build_hook_log(p)),
        "plugins.store.parse_mcp_registry" => {
            let doc = p.get("doc").unwrap_or(&Value::Null);
            Ok(
                plugin_inspect::parse_mcp_registry(doc).map_or(Value::Null, |m| {
                    serde_json::to_value(m).unwrap_or(Value::Null)
                }),
            )
        }
        "plugins.store.inspect_package" => {
            let root = Path::new(req_str(p, "root")?);
            let extra = p.get("extra").filter(|v| !v.is_null());
            plugin_inspect::inspect_package(root, extra).map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.store.sparse_literal" => {
            let rel = opt_str(p, "rel").unwrap_or("");
            let dir = p.get("dir").and_then(Value::as_bool).unwrap_or(false);
            Ok(json!(plugin_inspect::sparse_literal(rel, dir)))
        }
        "plugins.store.package_patterns" => {
            let pkg = p.get("pkg").unwrap_or(&Value::Null);
            Ok(
                plugin_inspect::package_patterns(pkg).map_or(Value::Null, |v| {
                    serde_json::to_value(v).unwrap_or(Value::Null)
                }),
            )
        }
        "plugins.store.prune_to" => {
            let dir = Path::new(req_str(p, "dir")?);
            let patterns = opt_str_vec(p, "patterns");
            plugin_inspect::prune_to(dir, &patterns)
                .map(|()| json!(true))
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.store.sanitize_record" => {
            let raw = p.get("raw").unwrap_or(&Value::Null);
            let root = Path::new(req_str(p, "root")?);
            Ok(plugin_inspect::sanitize_record(raw, root).unwrap_or(Value::Null))
        }
        "plugins.store.read_registry" => zenith_plugins::store::read_registry(
            Path::new(req_str(p, "root")?),
            p["nowMs"].as_u64().unwrap_or_default(),
        ).map_err(|error| anyhow::anyhow!("{error}")),
        "plugins.store.project_catalog" => {
            let records = req_array(p, "records")?;
            Ok(Value::Array(plugin_inspect::project_catalog(&records)))
        }
        "plugins.store.validate_local_server" => {
            let input = p.get("input").unwrap_or(&Value::Null);
            plugin_inspect::validate_local_server(input).map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.store.read_plugin_file" => {
            let root = Path::new(req_str(p, "root")?);
            let id = req_str(p, "id")?;
            let name = opt_str(p, "name").unwrap_or("");
            let caps = opt_str_vec(p, "capabilities");
            let rel = req_str(p, "rel")?;
            plugin_inspect::read_plugin_file(root, id, name, &caps, rel)
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.store.write_plugin_file" => {
            let root = Path::new(req_str(p, "root")?);
            let id = req_str(p, "id")?;
            let name = opt_str(p, "name").unwrap_or("");
            let caps = opt_str_vec(p, "capabilities");
            let rel = req_str(p, "rel")?;
            let content = opt_str(p, "content").unwrap_or("");
            plugin_inspect::write_plugin_file(root, id, name, &caps, rel, content)
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.store.validate_npm_mcp" => {
            let input = p.get("input").unwrap_or(&Value::Null);
            plugin_inspect::validate_npm_mcp(input).map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.runtime.parse_frontmatter" => {
            let text = opt_str(p, "text").unwrap_or("");
            Ok(serde_json::to_value(plugin_runtime::parse_frontmatter(
                text,
            ))?)
        }
        "plugins.runtime.scan_markdown_tree" => {
            let root = Path::new(req_str(p, "root")?);
            let rels = opt_str_vec(p, "rels");
            plugin_runtime::scan_markdown_tree(root, &rels)
                .map_err(|e| anyhow::anyhow!("{e}"))
                .and_then(|v| Ok(serde_json::to_value(v)?))
        }
        "plugins.runtime.required_inject" => {
            let inject = p.get("inject").unwrap_or(&Value::Null);
            let ok: BTreeSet<String> = opt_str_vec(p, "ok").into_iter().collect();
            plugin_runtime::required_inject(inject, &ok)
                .map(|v| json!(v))
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.runtime.to_json_schema" => {
            let params = p.get("parameters").unwrap_or(&Value::Null);
            plugin_runtime::to_json_schema(params).map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.runtime.tool_name" => {
            let plugin_id = req_str(p, "pluginId")?;
            let tool = req_str(p, "tool")?;
            let active: BTreeMap<String, String> = p
                .get("active")
                .cloned()
                .map(serde_json::from_value)
                .transpose()?
                .unwrap_or_default();
            plugin_runtime::tool_name(plugin_id, tool, &active)
                .map(|s| json!(s))
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.runtime.read_assets" => {
            let root = Path::new(req_str(p, "root")?);
            let rels = opt_str_vec(p, "rels");
            let kind = req_str(p, "kind")?;
            plugin_runtime::read_plugin_assets(root, &rels, kind)
                .map(|v| json!(v))
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.runtime.normalize_skill" => {
            let plugin_id = req_str(p, "pluginId")?;
            let raw = p.get("raw").unwrap_or(&Value::Null);
            let fallback_id = opt_str(p, "fallbackId").unwrap_or("");
            let existing: BTreeSet<String> = opt_str_vec(p, "existingIds").into_iter().collect();
            plugin_runtime::normalize_skill(plugin_id, raw, fallback_id, &existing)
                .map(|o| o.unwrap_or(Value::Null))
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.runtime.normalize_preset" => {
            let plugin_id = req_str(p, "pluginId")?;
            let raw = p.get("raw").unwrap_or(&Value::Null);
            let fallback_id = opt_str(p, "fallbackId").unwrap_or("");
            let own: BTreeSet<String> = opt_str_vec(p, "ownSkills").into_iter().collect();
            let builtins: BTreeSet<String> = opt_str_vec(p, "builtinSkills").into_iter().collect();
            let existing: BTreeSet<String> = opt_str_vec(p, "existingIds").into_iter().collect();
            plugin_runtime::normalize_preset(plugin_id, raw, fallback_id, &own, &builtins, &existing)
                .map(|o| o.unwrap_or(Value::Null))
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.runtime.link_presets" => {
            let plugin_id = req_str(p, "pluginId")?;
            let presets = p
                .get("presets")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let known: BTreeSet<String> = opt_str_vec(p, "knownPresets").into_iter().collect();
            Ok(Value::Array(plugin_runtime::link_presets(
                plugin_id, &presets, &known,
            )))
        }
        "plugins.runtime.extract_patch_rows" => {
            let doc = p.get("doc").unwrap_or(&Value::Null);
            let label = req_str(p, "label")?;
            let ok: BTreeSet<String> = opt_str_vec(p, "ok").into_iter().collect();
            plugin_runtime::extract_patch_rows(doc, label, &ok)
                .map(Value::Array)
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.runtime.adapt_claude" => {
            let plugin_id = req_str(p, "pluginId")?;
            let found = p.get("found").unwrap_or(&Value::Null);
            let builtins: BTreeSet<String> = opt_str_vec(p, "builtinSkills").into_iter().collect();
            plugin_runtime::adapt_claude_plugin(plugin_id, found, &builtins)
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.runtime.instructions" => {
            let entries = p
                .get("entries")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            Ok(json!(plugin_runtime::build_instructions(&entries)))
        }
        "plugins.runtime.contributions" => {
            let entries = p
                .get("entries")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let builtins: BTreeSet<String> = opt_str_vec(p, "builtinSkills").into_iter().collect();
            Ok(plugin_runtime::filter_contributions(&entries, &builtins))
        }
        "plugins.store.sparse_manifest_lines" => Ok(json!(plugin_store::sparse_manifest_lines(
            opt_str(p, "sub").unwrap_or("")
        ))),
        "plugins.store.build_install_payload" => Ok(plugin_store::build_install_payload(p)),
        "plugins.store.build_install_mcp_payload" => Ok(plugin_store::build_install_mcp_payload(p)),
        "plugins.store.plan_marketplace_pick" => Ok(plugin_store::plan_marketplace_pick(p)),
        "plugins.store.plan_sparse_fetch" => Ok(plugin_store::plan_sparse_fetch(p)),
        "plugins.store.is_safe_plugin_id" => Ok(json!(plugin_store::is_safe_plugin_id(opt_str(p, "id").unwrap_or("")))),
        "plugins.store.is_valid_npm_name" => Ok(json!(plugin_store::is_valid_npm_name(opt_str(p, "name").unwrap_or("")))),
        "plugins.store.build_mcp_record" => Ok(plugin_store::build_mcp_record(p)),
        "plugins.store.remove_tree" => {
            plugin_store::remove_tree(Path::new(req_str(p, "target")?))
                .map(|()| json!(true))
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.store.verify_dir" => plugin_store::verify_plugin_dir(
            Path::new(req_str(p, "dir")?),
            p.get("extra").filter(|v| !v.is_null()),
        )
        .map_err(|e| anyhow::anyhow!("{e}")),
        "plugins.runtime.safe_path" => {
            plugin_runtime::safe_path_str(Path::new(req_str(p, "root")?), opt_str(p, "rel").unwrap_or(""))
                .map(|s| json!(s))
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.runtime.builtin_ids" => {
            let dir = Path::new(req_str(p, "dir")?);
            let with_fm = p
                .get("withFrontmatter")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let extra = opt_str_vec(p, "extra");
            Ok(json!(plugin_runtime::scan_builtin_ids(dir, with_fm, &extra)))
        }
        "plugins.runtime.validate_record_header" => {
            let active: BTreeSet<String> = opt_str_vec(p, "activeIds").into_iter().collect();
            plugin_runtime::validate_record_header(
                p.get("record").unwrap_or(&Value::Null),
                &active,
            )
            .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.runtime.dsh_compat_specs" => Ok(plugin_runtime::dsh_compat_specs()),
        "plugins.runtime.check_native_manifest" => {
            let ok: BTreeSet<String> = opt_str_vec(p, "okServices").into_iter().collect();
            plugin_runtime::check_native_manifest(
                p.get("pkg").filter(|v| !v.is_null()),
                req_str(p, "entryId")?,
                &ok,
            )
            .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.runtime.native_assets" => zenith_plugins::native_assets::load(
            Path::new(req_str(p, "root")?),
            req_str(p, "entryId")?,
            p,
        ).map_err(|error| anyhow::anyhow!("{error}")),
        "plugins.runtime.module_type" => Ok(json!(plugin_runtime::module_type_for(Path::new(
            req_str(p, "abs")?
        )))),
        "plugins.runtime.format_ajv_errors" => Ok(json!(plugin_runtime::format_ajv_errors(
            opt_str(p, "toolName").unwrap_or(""),
            p.get("errors").and_then(Value::as_array).map_or(&[][..], Vec::as_slice),
        ))),
        "plugins.runtime.check_inject" => {
            let ok: BTreeSet<String> = opt_str_vec(p, "ok").into_iter().collect();
            plugin_runtime::check_inject_services(
                opt_str(p, "label").unwrap_or(""),
                p.get("inject").unwrap_or(&Value::Null),
                &ok,
            )
            .map(|()| json!(true))
            .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.runtime.read_package_json" => {
            plugin_runtime::read_package_json(Path::new(req_str(p, "dir")?))
                .map(|opt| opt.unwrap_or(Value::Null))
                .map_err(|e| anyhow::anyhow!("{e}"))
        }
        "plugins.approval.describe" => Ok(zenith_plugins::approval::describe(
            p.get("info").unwrap_or(&Value::Null),
        )),
        _ if op.starts_with("plugins.llm.") => dispatch_plugins_llm(op, p),
        _ => bail!("Unknown plugins RPC operation: {op}"),
    }
}

fn dispatch_knowledge_talk(op: &str, p: &Value) -> Result<Value> {
    match op {
        "knowledge.talk.topic_key" => Ok(json!(kb_talk::topic_key(opt_str(p, "topic").unwrap_or("")))),
        "knowledge.talk.clean_text" => Ok(json!(kb_talk::clean_text(opt_str(p, "text").unwrap_or("")))),
        "knowledge.talk.parse_thread" => {
            Ok(serde_json::to_value(kb_talk::parse_thread(opt_str(p, "body").unwrap_or("")))?)
        }
        "knowledge.talk.entry_line" => {
            let entry: kb_talk::TalkEntry = serde_json::from_value(p.get("entry").cloned().unwrap_or_else(|| json!({})))?;
            Ok(json!(kb_talk::entry_line(&entry)))
        }
        "knowledge.talk.status_of" => {
            let entries: Vec<kb_talk::TalkEntry> = serde_json::from_value(p.get("entries").cloned().unwrap_or_else(|| json!([])))?;
            Ok(json!(kb_talk::status_of(&entries)))
        }
        "knowledge.talk.text_of" => {
            let doc: kb_talk::ParsedThread = serde_json::from_value(p.get("doc").cloned().unwrap_or_else(|| json!({})))?;
            Ok(json!(kb_talk::text_of(&doc)))
        }
        "knowledge.talk.summary_of" => {
            let doc: kb_talk::ParsedThread = serde_json::from_value(p.get("doc").cloned().unwrap_or_else(|| json!({})))?;
            Ok(json!(kb_talk::summary_of(&doc)))
        }
        "knowledge.talk.people_line" => Ok(json!(kb_talk::people_line(
            opt_str(p, "people").unwrap_or(""),
            opt_str(p, "id").unwrap_or(""),
            opt_str(p, "name").unwrap_or(""),
        ))),
        "knowledge.talk.thread_text" => {
            let doc: kb_talk::ParsedThread = serde_json::from_value(p.get("doc").cloned().unwrap_or_else(|| json!({})))?;
            Ok(json!(kb_talk::thread_text(opt_str(p, "path").unwrap_or(""), &doc)))
        }
        "knowledge.talk.describe_thread" => {
            let doc: kb_talk::ParsedThread = serde_json::from_value(p.get("doc").cloned().unwrap_or_else(|| json!({})))?;
            Ok(kb_talk::describe_thread(opt_str(p, "path").unwrap_or(""), &doc))
        }
        "knowledge.talk.overview" => {
            let list = p.get("list").and_then(Value::as_array).cloned().unwrap_or_default();
            Ok(json!(kb_talk::overview(&list)))
        }
        "knowledge.talk.open_block" => {
            let list = p.get("list").and_then(Value::as_array).cloned().unwrap_or_default();
            let asks = p.get("asks").and_then(Value::as_array).cloned().unwrap_or_default();
            let agent = opt_str(p, "agent").unwrap_or("");
            let limit = opt_usize(p, "limit").unwrap_or(6);
            let header = p.get("header").and_then(Value::as_bool).unwrap_or(true);
            Ok(json!(kb_talk::open_block(&list, &asks, agent, limit, header)))
        }
        "knowledge.talk.user_entries" => Ok(serde_json::to_value(kb_talk::user_entries(
            opt_str(p, "before").unwrap_or(""),
            opt_str(p, "body").unwrap_or(""),
        ))?),
        "knowledge.talk.render_plan" => Ok(json!(kb_talk::render_plan_note(
            p.get("o").unwrap_or(&Value::Null),
            &opt_str_vec(p, "changes"),
        ))),
        "knowledge.talk.parse_plan" => Ok(kb_talk::parse_plan_note(
            opt_str(p, "body").unwrap_or(""),
        )),
        _ => bail!("Unknown knowledge.talk RPC operation: {op}"),
    }
}

fn dispatch_tools_oauth_and_portions(op: &str, p: &Value) -> Result<Value> {
    match op {
        "tools.oauth.parse_challenge" => Ok(serde_json::to_value(tools_oauth::parse_challenge(
            opt_str(p, "header").unwrap_or(""),
        ))?),
        "tools.oauth.canonical" => Ok(json!(tools_oauth::canonical_resource(
            opt_str(p, "url").unwrap_or(""),
        ))),
        "tools.oauth.check_endpoint" => match tools_oauth::check_endpoint(opt_str(p, "url").unwrap_or("")) {
            Ok(u) => Ok(json!({ "ok": true, "url": u })),
            Err(e) => Ok(json!({ "ok": false, "error": e })),
        },
        "tools.oauth.discovery_urls" => {
            let kind = opt_str(p, "kind").unwrap_or("prm");
            let origin = opt_str(p, "origin").unwrap_or("");
            let path = opt_str(p, "pathname").unwrap_or("");
            let urls = if kind == "auth" {
                tools_oauth::auth_server_urls(origin, path)
            } else {
                tools_oauth::prm_urls(origin, path, opt_str(p, "resourceMetadata"))
            };
            Ok(json!(urls))
        }
        "tools.oauth.record_of" => {
            let payload = p.get("payload").unwrap_or(&Value::Null);
            let prev = p.get("prev").filter(|v| !v.is_null());
            let extra = p.get("extra").unwrap_or(&Value::Null);
            let now_ms = p.get("nowMs").and_then(Value::as_i64).unwrap_or(0);
            Ok(tools_oauth::record_of(payload, prev, extra, now_ms))
        }
        "tools.oauth.validate_discovery_meta" => {
            tools_oauth::validate_discovery_meta(p).map_err(|e| anyhow::anyhow!("{e}"))
        }
        "tools.oauth.callback_html" => Ok(json!(tools_oauth::callback_html(
            opt_str(p, "text").unwrap_or(""),
        ))),
        "tools.oauth.format_error" => Ok(json!(tools_oauth::format_oauth_error(
            opt_str(p, "kind").unwrap_or("token"),
            u16::try_from(p.get("status").and_then(Value::as_u64).unwrap_or(0)).unwrap_or(0),
            p.get("body").unwrap_or(&Value::Null),
        ))),
        "tools.portions.expand" => {
            let root = req_str(p, "root")?;
            let patterns = opt_str_vec(p, "patterns");
            Ok(tools_portions::expand(root, &patterns))
        }
        "tools.portions.output_for" => Ok(json!(tools_portions::output_for(
            opt_str(p, "item").unwrap_or(""),
            opt_str(p, "template").unwrap_or(""),
        ))),
        "tools.portions.check_template" => Ok(tools_portions::check_template(
            opt_str(p, "template").unwrap_or(""),
        )),
        "tools.portions.status" => {
            let root = req_str(p, "root")?;
            let items = opt_str_vec(p, "items");
            let tpl = opt_str(p, "template").unwrap_or("");
            Ok(tools_portions::status(root, &items, tpl))
        }
        "tools.portions.split" => {
            let list = p.get("list").and_then(Value::as_array).cloned().unwrap_or_default();
            let per = opt_usize(p, "per").unwrap_or(tools_portions::DEFAULT_PER);
            Ok(json!(tools_portions::split(&list, per)))
        }
        "tools.portions.clamp_per" => Ok(json!(tools_portions::clamp_per(
            p.get("v").and_then(Value::as_f64),
        ))),
        "tools.portions.brief" => Ok(json!(tools_portions::brief(
            opt_str(p, "task").unwrap_or(""),
            &opt_str_vec(p, "items"),
            opt_usize(p, "n").unwrap_or(1),
            opt_usize(p, "of").unwrap_or(1),
            opt_str(p, "output").unwrap_or(""),
            opt_str(p, "goal").unwrap_or(""),
        ))),
        _ => bail!("Unknown tools RPC operation: {op}"),
    }
}

fn dispatch_plugins_llm(op: &str, p: &Value) -> Result<Value> {
    match op {
        "plugins.llm.to_request" => {
            let sys = opt_str(p, "system").unwrap_or("");
            let msgs = p.get("messages").and_then(Value::as_array).cloned().unwrap_or_default();
            let route = opt_str(p, "route").unwrap_or("");
            let model = opt_str(p, "model").unwrap_or("");
            Ok(Value::Array(plugin_llm::to_request(sys, &msgs, route, model)))
        }
        "plugins.llm.pick_effort" => {
            let want = opt_str(p, "want").unwrap_or("");
            let reasoning = p.get("reasoning").filter(|v| !v.is_null());
            Ok(json!(plugin_llm::pick_effort(want, reasoning)))
        }
        "plugins.llm.classify_failure" => Ok(plugin_llm::classify_failure(
            p.get("failure").unwrap_or(&Value::Null),
        )),
        "plugins.llm.filter_models" => {
            let models = p.get("models").and_then(Value::as_array).cloned().unwrap_or_default();
            Ok(Value::Array(plugin_llm::filter_models(&models)))
        }
        "plugins.llm.reduce_chunks" => {
            let chunks = p.get("chunks").and_then(Value::as_array).cloned().unwrap_or_default();
            Ok(plugin_llm::reduce_chunks(&chunks))
        }
        _ => bail!("Unknown plugins.llm RPC operation: {op}"),
    }
}

fn parse_group(raw: Option<&str>) -> ProviderGroup {
    if raw.is_some_and(|s| s.eq_ignore_ascii_case("subs")) {
        ProviderGroup::Subs
    } else {
        ProviderGroup::Api
    }
}

fn req_str<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v.get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| anyhow::anyhow!("Missing string parameter '{key}'"))
}

fn opt_str<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Value::as_str)
}

fn opt_usize(v: &Value, key: &str) -> Option<usize> {
    v.get(key)
        .and_then(Value::as_u64)
        .and_then(|n| usize::try_from(n).ok())
}

fn opt_str_vec(v: &Value, key: &str) -> Vec<String> {
    v.get(key)
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

fn req_array(v: &Value, key: &str) -> Result<Vec<Value>> {
    v.get(key)
        .and_then(Value::as_array)
        .cloned()
        .ok_or_else(|| anyhow::anyhow!("Missing array parameter '{key}'"))
}

fn decode_base64(input: &str) -> Result<Vec<u8>> {
    fn val(b: u8) -> Option<u8> {
        match b {
            b'A'..=b'Z' => Some(b - b'A'),
            b'a'..=b'z' => Some(b - b'a' + 26),
            b'0'..=b'9' => Some(b - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let clean: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if clean.len() % 4 != 0 {
        bail!("Invalid base64 length");
    }
    let mut out = Vec::with_capacity((clean.len() / 4) * 3);
    for chunk in clean.chunks_exact(4) {
        let a = val(chunk[0]).ok_or_else(|| anyhow::anyhow!("Invalid base64 byte"))?;
        let b = val(chunk[1]).ok_or_else(|| anyhow::anyhow!("Invalid base64 byte"))?;
        out.push((a << 2) | (b >> 4));
        if chunk[2] != b'=' {
            let c = val(chunk[2]).ok_or_else(|| anyhow::anyhow!("Invalid base64 byte"))?;
            out.push((b << 4) | (c >> 2));
            if chunk[3] != b'=' {
                let d = val(chunk[3]).ok_or_else(|| anyhow::anyhow!("Invalid base64 byte"))?;
                out.push((c << 6) | d);
            }
        }
    }
    Ok(out)
}

#[allow(clippy::too_many_lines)]
fn dispatch_knowledge_tasks(p: &Value) -> Result<Value> {
    let cmd = req_str(p, "cmd")?;
    let project_str = opt_str(p, "projectRoot").unwrap_or("");
    let project = Path::new(project_str);
    let selected = opt_str(p, "selected");
    let mut st: TasksState =
        serde_json::from_value(p.get("state").cloned().unwrap_or_else(|| json!({})))
            .unwrap_or_default();
    let clock_str = opt_str(p, "clock").unwrap_or("00:00");
    let resolve_map: BTreeMap<String, String> =
        serde_json::from_value(p.get("resolveMap").cloned().unwrap_or_else(|| json!({})))
            .unwrap_or_default();
    let alive_map: BTreeMap<String, bool> =
        serde_json::from_value(p.get("aliveMap").cloned().unwrap_or_else(|| json!({})))
            .unwrap_or_default();

    let (result, events) = match cmd {
        "startJob" => {
            let opts = p.get("opts").cloned().unwrap_or_else(|| json!({}));
            brain_tasks::start_job(project, selected, &mut st, &opts, clock_str)
        }
        "forWorker" => {
            let mgr = opt_str(p, "manager").unwrap_or("");
            let w = p.get("worker").cloned().unwrap_or_else(|| json!({}));
            brain_tasks::for_worker(project, &mut st, mgr, &w, clock_str)
        }
        "begin" => {
            let agent = opt_str(p, "agent").unwrap_or("");
            let evs = brain_tasks::begin(project, &st, agent, clock_str);
            (Value::Null, evs)
        }
        "finish" => {
            let agent = opt_str(p, "agent").unwrap_or("");
            let status = opt_str(p, "status").unwrap_or("");
            let report = opt_str(p, "report").unwrap_or("");
            let (n, evs) = brain_tasks::finish(project, &st, agent, status, report, clock_str);
            (json!(n), evs)
        }
        "resumed" => {
            let agent = opt_str(p, "agent").unwrap_or("");
            let (n, evs) = brain_tasks::resumed(project, &st, agent, clock_str);
            (json!(n), evs)
        }
        "openFor" => {
            let agent = opt_str(p, "agent").unwrap_or("");
            let v = brain_tasks::open_for(project, &st, agent, &alive_map);
            (v, Vec::new())
        }
        "freeFor" => {
            let agent = opt_str(p, "agent").unwrap_or("");
            (
                Value::Array(brain_tasks::free_for(project, &st, agent)),
                Vec::new(),
            )
        }
        "todosOf" => {
            let agent = opt_str(p, "agent").unwrap_or("");
            (
                Value::Array(brain_tasks::todos_of(project, &st, agent)),
                Vec::new(),
            )
        }
        "read" => {
            let agent = opt_str(p, "agent").unwrap_or("main");
            let args = p.get("args").cloned().unwrap_or_else(|| json!({}));
            (
                brain_tasks::read_tasks(project, selected, &st, agent, &args),
                Vec::new(),
            )
        }
        "digest" => {
            let solo = p.get("solo").and_then(Value::as_bool).unwrap_or(false);
            (
                json!(brain_tasks::digest(project, selected, &st, solo)),
                Vec::new(),
            )
        }
        "brief" => {
            let agent = opt_str(p, "agent").unwrap_or("");
            (json!(brain_tasks::brief(project, &st, agent)), Vec::new())
        }
        "plan" => {
            let agent = opt_str(p, "agent").unwrap_or("main");
            let args = p.get("args").cloned().unwrap_or_else(|| json!({}));
            brain_tasks::plan_tasks(
                project,
                selected,
                &mut st,
                agent,
                &args,
                &resolve_map,
                clock_str,
            )
        }
        "act" => {
            let agent = opt_str(p, "agent").unwrap_or("main");
            let args = p.get("args").cloned().unwrap_or_else(|| json!({}));
            brain_tasks::act_tasks(
                project,
                selected,
                &st,
                agent,
                &args,
                &alive_map,
                &resolve_map,
                clock_str,
            )
        }
        "find" => {
            let rref = opt_str(p, "ref").unwrap_or("");
            let br = opt_str(p, "brainOverride");
            (
                serde_json::to_value(brain_tasks::find_task(project, selected, &st, rref, br))?,
                Vec::new(),
            )
        }
        "uniqueName" => {
            let b = opt_str(p, "brainOverride").unwrap_or("");
            let wanted = opt_str(p, "wanted").unwrap_or("");
            let mut taken: BTreeSet<String> =
                if let Some(arr) = p.get("taken").and_then(Value::as_array) {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(str::to_string))
                        .collect()
                } else {
                    let listed = kb_brain::list_notes(project, Some(b), None, "", true);
                    listed["notes"]
                        .as_array()
                        .map(|a| {
                            a.iter()
                                .filter_map(|n| {
                                    n["name"].as_str().map(str::to_ascii_lowercase).or_else(|| {
                                        n["path"].as_str().map(|p| name_of(p).to_ascii_lowercase())
                                    })
                                })
                                .collect()
                        })
                        .unwrap_or_default()
                };
            (
                json!(brain_tasks::unique_name(project, b, wanted, &mut taken)),
                Vec::new(),
            )
        }
        "brainName" => {
            let names = kb_brain::brain_names(project);
            let out = if names.is_empty() {
                String::new()
            } else if !st.brain.is_empty() && names.iter().any(|n| n == &st.brain) {
                st.brain.clone()
            } else {
                kb_brain::resolve_name(project, None, selected).unwrap_or_default()
            };
            (json!(out), Vec::new())
        }
        "ready" => {
            let items: Vec<brain_tasks::BrainTaskItem> =
                serde_json::from_value(p.get("items").cloned().unwrap_or_else(|| json!([])))?;
            (
                serde_json::to_value(brain_tasks::ready_items(&items))?,
                Vec::new(),
            )
        }
        _ => bail!("Unknown knowledge.tasks command: {cmd}"),
    };
    Ok(json!({
        "state": st,
        "result": result,
        "events": events,
    }))
}
