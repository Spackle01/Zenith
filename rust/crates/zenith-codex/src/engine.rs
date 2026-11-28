//! Turn execution primitives, retry/effort classification, CLI argument synthesis, and NDJSON
//! parsers for Codex CLI, Claude Code CLI, and Antigravity (`agy`) CLI.

use regex::Regex;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::LazyLock;

mod cli_output;
pub use cli_output::{CliOutput, CliOutputConfig, filter_agy_text};

const CUT_OFF_TOOL_CALL: &str = "Your output was cut off at the provider's length limit before this call was complete, so it was not carried out. Send it again in smaller pieces: for a long file, write the first ~200 lines with write, then add the rest with write and append: true (or scaffold first with design_brand_extract / design_scaffold and refine with edit).";

/// Build the assistant transcript entry and parse arguments before invoking any host tools.
pub fn prepare_tool_round(response: &Value, round: u64) -> Value {
    let hit_length = response["finish"].as_str() == Some("length");
    let invalid = if hit_length {
        CUT_OFF_TOOL_CALL
    } else {
        "The arguments were not valid JSON; nothing was done. Send the call again in smaller pieces (for large files, use write + append: true or targeted edit calls)."
    };
    let mut calls = Vec::new();
    let mut inputs = Vec::new();
    for (index, call) in response["calls"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
    {
        let supplied_id = call["id"].as_str().filter(|s| !s.is_empty());
        let id = supplied_id.map_or_else(|| format!("call_{round}_{index}"), String::from);
        let raw_opt = call["args"].as_str().map(str::trim).filter(|s| !s.is_empty());
        let parsed = if hit_length && raw_opt.is_none() {
            None
        } else {
            let raw = raw_opt.unwrap_or("{}");
            serde_json::from_str::<Value>(raw)
                .ok()
                .filter(|v| v.is_object() || v.is_array())
        };
        let args_str = if parsed.is_some() {
            raw_opt.unwrap_or("{}")
        } else {
            "{}"
        };
        calls.push(json!({
            "id": id,
            "type": "function",
            "function": { "name": call["name"], "arguments": args_str },
        }));
        inputs.push(parsed);
    }
    let content = response["text"].as_str().filter(|s| !s.is_empty());
    let mut assistant = json!({ "role": "assistant", "content": content, "tool_calls": calls });
    if let Some(reasoning) = response["reasoning"].as_str().filter(|s| !s.is_empty()) {
        assistant["reasoning_content"] = json!(reasoning);
    }
    json!({ "assistant": assistant, "inputs": inputs, "invalid": { "error": invalid } })
}

// Large JSON Schema compaction adapted from `openai/codex`
// (`codex-rs/tools/src/json_schema/compaction.rs`, Apache-2.0).
const DEFAULT_COMPACT_TOOL_SCHEMA_BYTES: usize = 2_500;
const MAX_COMPACT_TOOL_SCHEMA_DEPTH: usize = 3;
const DEFINITION_TABLE_KEYS: &[&str] = &["$defs", "definitions"];
const COMPOSITION_KEYS: &[&str] = &["anyOf", "oneOf", "allOf"];

fn for_each_schema_child_mut(
    map: &mut serde_json::Map<String, Value>,
    include_defs: bool,
    f: &mut impl FnMut(&mut Value),
) {
    if let Some(props) = map.get_mut("properties").and_then(Value::as_object_mut) {
        for v in props.values_mut() {
            f(v);
        }
    }
    for key in ["items", "additionalProperties", "not", "if", "then", "else"] {
        if let Some(v) = map.get_mut(key) {
            f(v);
        }
    }
    for key in ["anyOf", "oneOf", "allOf", "prefixItems"] {
        if let Some(arr) = map.get_mut(key).and_then(Value::as_array_mut) {
            for v in arr {
                f(v);
            }
        }
    }
    if include_defs {
        for key in DEFINITION_TABLE_KEYS {
            if let Some(defs) = map.get_mut(*key).and_then(Value::as_object_mut) {
                for v in defs.values_mut() {
                    f(v);
                }
            }
        }
    }
}

fn strip_schema_descriptions(value: &mut Value) {
    match value {
        Value::Array(items) => items.iter_mut().for_each(strip_schema_descriptions),
        Value::Object(map) => {
            map.remove("description");
            for_each_schema_child_mut(map, true, &mut strip_schema_descriptions);
        }
        _ => {}
    }
}

fn rewrite_local_refs(value: &mut Value) {
    match value {
        Value::Array(items) => items.iter_mut().for_each(rewrite_local_refs),
        Value::Object(map) => {
            if map.get("$ref").and_then(Value::as_str).is_some_and(|r| {
                r.starts_with("#/$defs/") || r.starts_with("#/definitions/")
            }) {
                *value = json!({});
                return;
            }
            for_each_schema_child_mut(map, false, &mut rewrite_local_refs);
        }
        _ => {}
    }
}

fn drop_schema_definitions(value: &mut Value) {
    rewrite_local_refs(value);
    if let Value::Object(map) = value {
        for key in DEFINITION_TABLE_KEYS {
            map.remove(*key);
        }
    }
}

fn collapse_deep_schema_objects(value: &mut Value, depth: usize) {
    match value {
        Value::Array(items) => items
            .iter_mut()
            .for_each(|v| collapse_deep_schema_objects(v, depth)),
        Value::Object(map) => {
            let complex = map.contains_key("properties")
                || map.contains_key("additionalProperties")
                || map.contains_key("$ref")
                || map.contains_key("items")
                || COMPOSITION_KEYS.iter().any(|k| map.contains_key(*k));
            if depth >= MAX_COMPACT_TOOL_SCHEMA_DEPTH && complex {
                *value = json!({});
                return;
            }
            for_each_schema_child_mut(map, false, &mut |v| {
                collapse_deep_schema_objects(v, depth + 1);
            });
        }
        _ => {}
    }
}

fn collapse_deep_from_root(value: &mut Value) {
    collapse_deep_schema_objects(value, 0);
}

fn prune_schema_compositions(value: &mut Value) {
    match value {
        Value::Array(items) => items.iter_mut().for_each(prune_schema_compositions),
        Value::Object(map) => {
            if COMPOSITION_KEYS.iter().any(|k| map.contains_key(*k)) {
                *value = json!({});
                return;
            }
            for_each_schema_child_mut(map, false, &mut prune_schema_compositions);
        }
        _ => {}
    }
}

/// Shrink unusually large tool parameter schemas (e.g. verbose MCP tools) in up to 4
/// increasingly lossy passes while preserving the top-level argument surface.
#[must_use]
pub fn compact_tool_schema(mut value: Value, max_bytes: usize) -> Value {
    let passes: &[fn(&mut Value)] = &[
        strip_schema_descriptions,
        drop_schema_definitions,
        collapse_deep_from_root,
        prune_schema_compositions,
    ];
    for pass in passes {
        if serde_json::to_string(&value).map_or(0, |s| s.len()) <= max_bytes {
            return value;
        }
        pass(&mut value);
    }
    value
}

/// Compute a safe `max_tokens` output limit fitted to remaining context window room
/// (rewritten in Rust from `OpenCode` `packages/core/src/session/model-request.ts`, MIT).
#[must_use]
pub fn output_token_limit(
    context_window: usize,
    max_output: usize,
    measured_input: usize,
    estimated_input: usize,
) -> usize {
    const OUTPUT_FALLBACK: usize = 32_000;
    const OUTPUT_MAX: usize = 256_000;
    const OUTPUT_MIN: usize = 1_024;

    let requested = if max_output > 0 {
        max_output
    } else {
        OUTPUT_FALLBACK
    }
    .min(OUTPUT_MAX);
    if context_window == 0 {
        return requested;
    }
    let usable = (context_window * 99) / 100;
    let est_padded = (estimated_input * 115).div_ceil(100);
    let room = usable.saturating_sub(measured_input.saturating_add(est_padded));
    requested.min(room.max(OUTPUT_MIN))
}

/// Wrap tool specifications in the function envelope used by model providers.
pub fn function_schemas(definitions: &[Value]) -> Option<Vec<Value>> {
    (!definitions.is_empty()).then(|| {
        definitions
            .iter()
            .map(|def| {
                let mut fields = serde_json::Map::with_capacity(3);
                if let Some(v) = def.get("name") {
                    fields.insert("name".to_owned(), v.clone());
                }
                if let Some(v) = def.get("description") {
                    fields.insert("description".to_owned(), v.clone());
                }
                if let Some(v) = def.get("parameters") {
                    fields.insert(
                        "parameters".to_owned(),
                        compact_tool_schema(v.clone(), DEFAULT_COMPACT_TOOL_SCHEMA_BYTES),
                    );
                }
                json!({ "type": "function", "function": fields })
            })
            .collect()
    })
}

const LEVELS: &[&str] = &["low", "medium", "high", "xhigh", "max"];
const TOOL_TIMEOUT_S: u64 = 1900;
const AGY_SERVER: &str = "zenith";
const AGY_AGENT: &str = "zenith";

const CODEX_OFF: &[&str] = &[
    "plugins",
    "apps",
    "multi_agent",
    "image_generation",
    "shell_tool",
    "unified_exec",
    "view_image",
    "goals",
    "hooks",
    "skill_search",
    "tool_suggest",
    "browser_use",
    "computer_use",
    "sleep_tool",
    "in_app_browser",
    "workspace_dependencies",
    "skill_mcp_dependency_install",
];

const CODEX_AGENTS_OFF: &[&str] = &[
    "features.multi_agent_v2.disable_native_tools=true",
    "features.multi_agent_v2.usage_hint_enabled=false",
    "features.multi_agent_v2.multi_agent_mode_hint_text=''",
];

static RETRYABLE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)overload|rate.?limit|too many requests|temporar|try again|busy|capacity|timed? ?out|unavailable")
        .expect("retryable regex")
});
static CONTEXT_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)context|maximum.{0,20}(length|tokens)|too (long|large|many tokens)|token limit|reduce the length")
        .expect("context regex")
});
static IMAGE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)image|vision|multimodal|modalit|picture|unknown variant|deserialize|expected .?text|content.{0,12}(type|part)|input_image|unsupported")
        .expect("image regex")
});
static CONFIG_REFUSED_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)invalid type: map|expected a boolean|unknown field[^\n]*multi_agent_v2|multi_agent_v2[^\n]*(unknown|invalid)")
        .expect("config refused regex")
});
static AGY_TAB_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(\S+)\t+(.+)$").expect("agy tab regex"));
static AGY_SPC_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^([a-z0-9][\w.-]*)\s{2,}(.+)$").expect("agy space regex"));
static AGY_SLUG_OK_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^[a-z0-9][\w.-]*$").expect("agy slug regex"));
static AGY_LEVEL_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(.+)-(low|medium|high|xhigh|max)$").expect("agy level re"));
static AGY_LABEL_LEVEL_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\s*\((?:low|medium|high|xhigh|max)\)\s*$").expect("agy label re")
});

fn one_line(s: &str, max: usize) -> String {
    let cleaned = s.split_whitespace().collect::<Vec<_>>().join(" ");
    cleaned.chars().take(max).collect()
}

/// Compute retry wait schedule matching `app/engine.cjs` `setRetry`.
#[allow(
    clippy::cast_precision_loss,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss
)]
pub fn retry_schedule(count: i64, wait_mode: &str) -> Vec<u64> {
    let base: f64 = match wait_mode {
        "short" => 800.0,
        "normal" => 1500.0,
        "long" => 5000.0,
        _ => return Vec::new(),
    };
    let n = usize::try_from(count.clamp(0, 10)).unwrap_or(0);
    (0..n)
        .map(|i| {
            let raw = (base * 2.5_f64.powi(i32::try_from(i).unwrap_or(0))).round();
            (raw as u64).min(60_000)
        })
        .collect()
}

/// Normalize effort string and build API fallback ladder.
pub fn effort_ladder(raw: Option<&str>) -> Vec<Option<String>> {
    let Some(e) = raw.filter(|s| LEVELS.contains(s)) else {
        return vec![None];
    };
    if e == "max" || e == "xhigh" {
        vec![Some(e.to_string()), Some("high".to_string()), None]
    } else {
        vec![Some(e.to_string()), None]
    }
}

/// Classify a non-2xx HTTP failure from a model API provider.
pub fn classify_http_error(status: u16, failure: &str, has_images: bool) -> Value {
    let transient = matches!(status, 408 | 409 | 425 | 429 | 500 | 502 | 503 | 504 | 529);
    let limited = matches!(status, 429 | 503 | 529);
    let low = failure.to_ascii_lowercase();
    let vision_refusal =
        matches!(status, 400 | 415 | 422) && has_images && IMAGE_RE.is_match(failure);
    let stream_opt_refusal = matches!(status, 400 | 422)
        && (low.contains("stream_options") || low.contains("include_usage"));
    let effort_refusal = matches!(status, 400 | 422);
    let context_limit = matches!(status, 400 | 413) && CONTEXT_RE.is_match(failure);
    json!({
        "transient": transient,
        "limited": limited,
        "visionRefusal": vision_refusal,
        "streamOptionsRefusal": stream_opt_refusal,
        "effortRefusal": effort_refusal,
        "contextLimit": context_limit,
    })
}

/// Classify a transport/stream exception message for retryability.
pub fn is_retryable_message(msg: &str) -> bool {
    RETRYABLE_RE.is_match(msg)
}

/// Build `codex` feature flags list matching `app/engine.cjs` `codexFeatureArgs`.
pub fn codex_feature_args(agent_keys: bool) -> Vec<String> {
    let mut args = Vec::new();
    for c in [
        "include_environment_context",
        "include_permissions_instructions",
        "include_apps_instructions",
        "include_collaboration_mode_instructions",
    ] {
        args.push("-c".to_string());
        args.push(format!("{c}=false"));
    }
    args.extend([
        "-c".to_string(),
        "project_doc_max_bytes=0".to_string(),
        "-c".to_string(),
        "web_search=disabled".to_string(),
    ]);
    for f in CODEX_OFF {
        args.push("-c".to_string());
        args.push(format!("features.{f}=false"));
    }
    if agent_keys {
        for c in CODEX_AGENTS_OFF {
            args.push("-c".to_string());
            args.push((*c).to_string());
        }
    }
    args
}

/// Check whether `codex` stderr rejected `multi_agent_v2` config map options.
pub fn codex_config_refused(text: &str) -> bool {
    CONFIG_REFUSED_RE.is_match(text)
}

/// Single-quoted TOML string for Codex CLI `-c` flags (`None` if input contains single quote).
pub fn toml_str(s: &str) -> Option<String> {
    if s.contains('\'') {
        None
    } else {
        Some(format!("'{}'", s.replace('\\', "/")))
    }
}

fn build_codex_sys(
    base_sys: &str,
    tool_names: &[&str],
    agent_keys: bool,
    can_delegate: bool,
) -> String {
    if tool_names.is_empty() {
        return base_sys.to_string();
    }
    let mapped: Vec<String> = tool_names
        .iter()
        .map(|n| format!("mcp__zenith__{n}"))
        .collect();
    let extra = if !agent_keys && can_delegate {
        " The instruction about explicitly requesting Codex subagents does not apply to Zenith's team tools."
    } else {
        ""
    };
    format!(
        "{base_sys}\n\nYour tools are on the MCP server \"zenith\": {}. Find them with tool search. Use only these tools; never use built-in agent tools.{extra}",
        mapped.join(", ")
    )
}

fn append_codex_mcp_args(args: &mut Vec<String>, p: &Value) {
    let (Some(node), Some(script), Some(run)) = (
        p.get("bridgeNode")
            .and_then(Value::as_str)
            .and_then(toml_str),
        p.get("bridgeScript")
            .and_then(Value::as_str)
            .and_then(toml_str),
        p.get("bridgeRun")
            .and_then(Value::as_str)
            .and_then(toml_str),
    ) else {
        return;
    };
    args.extend([
        "-c".to_string(),
        format!("mcp_servers.zenith.command={node}"),
        "-c".to_string(),
        format!("mcp_servers.zenith.args=[{script},{run}]"),
        "-c".to_string(),
        "mcp_servers.zenith.env={ELECTRON_RUN_AS_NODE='1'}".to_string(),
        "-c".to_string(),
        format!("mcp_servers.zenith.tool_timeout_sec={TOOL_TIMEOUT_S}"),
        "-c".to_string(),
        "mcp_servers.zenith.startup_timeout_sec=30".to_string(),
        "-c".to_string(),
        "mcp_servers.zenith.default_tools_approval_mode='approve'".to_string(),
    ]);
}

/// Build the full `codex exec` argument array + effective system prompt.
pub fn build_codex_spec(p: &Value) -> Value {
    let model_id = p.get("modelId").and_then(Value::as_str).unwrap_or("");
    let resume = p
        .get("resume")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty());
    let base_sys = p.get("sys").and_then(Value::as_str).unwrap_or("");
    let tool_names: Vec<&str> = p
        .get("toolNames")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let with_tools = !tool_names.is_empty();
    let agent_keys = p.get("agentKeys").and_then(Value::as_bool).unwrap_or(true);
    let can_delegate = p
        .get("canDelegate")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let effort = p
        .get("effort")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty());
    let sys_file = p.get("sysFile").and_then(Value::as_str).unwrap_or("");

    let mut args = if resume.is_some() {
        vec![
            "exec",
            "resume",
            "--json",
            "--skip-git-repo-check",
            "-m",
            model_id,
            "-c",
            "sandbox_mode='read-only'",
        ]
    } else {
        vec![
            "exec",
            "--json",
            "--skip-git-repo-check",
            "--sandbox",
            "read-only",
            "-m",
            model_id,
        ]
    }
    .into_iter()
    .map(String::from)
    .collect::<Vec<_>>();

    let sys = build_codex_sys(base_sys, &tool_names, agent_keys, can_delegate);

    let sys_toml = if sys_file.is_empty() {
        None
    } else {
        toml_str(sys_file)
    };
    let used_sys_file = sys_toml.is_some();
    if let Some(sp) = sys_toml {
        args.push("-c".to_string());
        args.push(format!("model_instructions_file={sp}"));
    }

    args.extend(codex_feature_args(agent_keys));
    if let Some(eff) = effort {
        args.push("-c".to_string());
        args.push(format!("model_reasoning_effort='{eff}'"));
    }

    if with_tools {
        append_codex_mcp_args(&mut args, p);
    }

    if let Some(imgs) = p.get("images").and_then(Value::as_array) {
        for img in imgs {
            if let Some(ip) = img.as_str().filter(|s| !s.is_empty()) {
                args.push("-i".to_string());
                args.push(ip.to_string());
            }
        }
    }
    if let Some(res) = resume {
        args.push(res.to_string());
    }
    args.push("-".to_string());

    json!({
        "args": args,
        "sys": sys,
        "usedSysFile": used_sys_file,
    })
}

/// Parse one stdout JSON line from `codex exec --json`.
pub fn parse_codex_line(line: &str) -> Value {
    let Ok(j) = serde_json::from_str::<Value>(line) else {
        return Value::Null;
    };
    let typ = j.get("type").and_then(Value::as_str).unwrap_or("");
    match typ {
        "thread.started" => {
            if let Some(tid) = j.get("thread_id").and_then(Value::as_str) {
                return json!({ "kind": "thread", "threadId": tid });
            }
            json!({ "kind": "noop" })
        }
        "item.completed" => {
            if let Some(item) = j.get("item")
                && item.get("type").and_then(Value::as_str) == Some("agent_message")
                && let Some(t) = item.get("text").and_then(Value::as_str)
                && !t.is_empty()
            {
                return json!({ "kind": "text", "text": t });
            }
            json!({ "kind": "noop" })
        }
        "item.started" => {
            if let Some(item) = j.get("item")
                && item.get("type").and_then(Value::as_str) == Some("reasoning")
            {
                return json!({ "kind": "think" });
            }
            json!({ "kind": "noop" })
        }
        "turn.failed" => {
            let msg = j
                .get("error")
                .and_then(|e| e.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("Codex failed.");
            json!({ "kind": "failed", "error": one_line(msg, 240) })
        }
        "error" => {
            if let Some(msg) = j.get("message").and_then(Value::as_str) {
                return json!({ "kind": "error", "error": one_line(msg, 240) });
            }
            json!({ "kind": "noop" })
        }
        "turn.completed" => {
            json!({ "kind": "completed", "usage": j.get("usage").cloned().unwrap_or(json!({})) })
        }
        _ => json!({ "kind": "noop" }),
    }
}

/// Parse one stdout JSON line from `claude -p --output-format stream-json`.
pub fn parse_claude_line(line: &str) -> Value {
    let Ok(j) = serde_json::from_str::<Value>(line) else {
        return Value::Null;
    };
    let typ = j.get("type").and_then(Value::as_str).unwrap_or("");
    if typ == "stream_event"
        && let Some(ev) = j.get("event")
    {
        let ev_t = ev.get("type").and_then(Value::as_str).unwrap_or("");
        if ev_t == "message_start" {
            return json!({ "kind": "message_start" });
        }
        if ev_t == "content_block_delta"
            && let Some(delta) = ev.get("delta")
        {
            let dt = delta.get("type").and_then(Value::as_str).unwrap_or("");
            if dt == "text_delta"
                && let Some(text) = delta.get("text").and_then(Value::as_str)
                && !text.is_empty()
            {
                return json!({ "kind": "text", "text": text });
            }
            if dt == "thinking_delta" {
                return json!({ "kind": "think" });
            }
        }
    } else if typ == "result" {
        let is_error = j.get("is_error").and_then(Value::as_bool) == Some(true);
        let result_str = j.get("result").and_then(Value::as_str).unwrap_or("");
        let err_str = j.get("error").and_then(Value::as_str).unwrap_or("");
        return json!({
            "kind": "result",
            "isError": is_error,
            "error": if is_error {
                one_line(if result_str.is_empty() { if err_str.is_empty() { "Claude Code returned an error." } else { err_str } } else { result_str }, 240)
            } else { String::new() },
            "result": result_str,
            "usage": j.get("usage").cloned().unwrap_or(json!({})),
        });
    }
    json!({ "kind": "noop" })
}

/* ---------- Antigravity CLI (`agy`) ---------- */

type ModelGroup = (Vec<(String, String)>, HashMap<String, String>);

/// Parse `agy models` stdout into grouped `{ id, name, efforts, slugs }` records.
pub fn agy_parse_models(text: &str) -> Vec<Value> {
    let mut rows = Vec::new();
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        let caps = AGY_TAB_RE
            .captures(line)
            .or_else(|| AGY_SPC_RE.captures(line));
        let Some(c) = caps else { continue };
        let slug = c.get(1).map_or("", |m| m.as_str());
        let label = c.get(2).map_or("", |m| m.as_str()).trim();
        if !AGY_SLUG_OK_RE.is_match(slug) {
            continue;
        }
        rows.push((slug.to_string(), label.to_string()));
    }

    let mut order: Vec<String> = Vec::new();
    let mut groups: HashMap<String, ModelGroup> = HashMap::new();
    for (slug, label) in rows {
        let (base, lvl) = if let Some(c) = AGY_LEVEL_RE.captures(&slug) {
            (
                c.get(1).map_or("", |m| m.as_str()).to_string(),
                Some(c.get(2).map_or("", |m| m.as_str()).to_string()),
            )
        } else {
            (slug.clone(), None)
        };
        if !groups.contains_key(&base) {
            order.push(base.clone());
        }
        let entry = groups
            .entry(base)
            .or_insert_with(|| (Vec::new(), HashMap::new()));
        entry.0.push((slug.clone(), label));
        if let Some(l) = lvl {
            entry.1.insert(l, slug);
        }
    }

    let mut out = Vec::new();
    for base in order {
        let (g_rows, levels_map) = groups.remove(&base).expect("present");
        let levels: Vec<&str> = LEVELS
            .iter()
            .copied()
            .filter(|l| levels_map.contains_key(*l))
            .collect();
        if levels.len() >= 2 {
            let clean_label = AGY_LABEL_LEVEL_RE
                .replace(&g_rows[0].1, "")
                .trim()
                .to_string();
            let name = if clean_label.is_empty() {
                base.clone()
            } else {
                clean_label
            };
            out.push(json!({
                "id": base,
                "name": name,
                "efforts": levels,
                "slugs": levels_map,
            }));
        } else {
            out.push(json!({
                "id": g_rows[0].0,
                "name": g_rows[0].1,
                "efforts": Value::Null,
                "slugs": {},
            }));
        }
    }
    out
}

/// Resolve the effective `agy` model slug for `(models, id, effort)`.
pub fn agy_slug_for(models: &[Value], id: &str, effort: Option<&str>) -> String {
    let Some(m) = models
        .iter()
        .find(|x| x.get("id").and_then(Value::as_str) == Some(id))
    else {
        return if AGY_LEVEL_RE.is_match(id) {
            id.to_string()
        } else {
            format!("{id}-medium")
        };
    };
    if !m.get("efforts").is_some_and(Value::is_array) {
        return id.to_string();
    }
    let slugs = m.get("slugs").and_then(Value::as_object);
    let mut picked: Option<&str> = None;
    if let Some(want) = effort.filter(|w| LEVELS.contains(w))
        && let Some(pos) = LEVELS.iter().position(|&l| l == want)
    {
        for i in (0..=pos).rev() {
            if let Some(s) = slugs.and_then(|o| o.get(LEVELS[i])).and_then(Value::as_str) {
                picked = Some(s);
                break;
            }
        }
    }
    if picked.is_none() {
        for pref in ["medium", "high", "low"] {
            if let Some(s) = slugs.and_then(|o| o.get(pref)).and_then(Value::as_str) {
                picked = Some(s);
                break;
            }
        }
    }
    if let Some(s) = picked {
        return s.to_string();
    }
    let first_eff = m
        .get("efforts")
        .and_then(Value::as_array)
        .and_then(|a| a.first())
        .and_then(Value::as_str)
        .unwrap_or("medium");
    slugs
        .and_then(|o| o.get(first_eff))
        .and_then(Value::as_str)
        .unwrap_or(id)
        .to_string()
}

/// Custom `.agents/agents/zenith.md` file body.
pub fn agy_agent_file(system: &str) -> String {
    format!(
        "---\nname: {AGY_AGENT}\ndescription: The Zenith agent\ntools: []\nmainAgent: true\nsubagent: false\n---\n# System Prompt\n{system}\n"
    )
}

/// `.agents/mcp_config.json` document with eager MCP tool declarations.
pub fn agy_mcp_config(o: &Value) -> Value {
    let mut tools = serde_json::Map::new();
    if let Some(arr) = o.get("tools").and_then(Value::as_array) {
        for n in arr {
            if let Some(s) = n.as_str() {
                tools.insert(s.to_string(), json!({ "eager": true }));
            }
        }
    }
    let timeout = o
        .get("timeoutSeconds")
        .and_then(Value::as_u64)
        .unwrap_or(1900);
    json!({
        "mcpServers": {
            AGY_SERVER: {
                "command": o.get("command").cloned().unwrap_or(Value::Null),
                "args": o.get("args").cloned().unwrap_or(json!([])),
                "env": { "ELECTRON_RUN_AS_NODE": "1" },
                "timeoutSeconds": timeout,
                "tools": Value::Object(tools),
            }
        }
    })
}

/// Session-only allow settings for Zenith MCP tools under `agy`.
pub fn agy_settings() -> Value {
    json!({ "permissions": { "allow": [format!("mcp({AGY_SERVER}/*)")] } })
}

/// Parse one stdout JSON line from `agy --output-format stream-json`.
pub fn agy_parse_line(line: &str) -> Value {
    let Ok(j) = serde_json::from_str::<Value>(line) else {
        return Value::Null;
    };
    let Some(obj) = j.as_object() else {
        return Value::Null;
    };
    let ev = obj.get("event").and_then(Value::as_str).unwrap_or("");
    if ev == "init" {
        let conv = obj
            .get("conversation_id")
            .and_then(Value::as_str)
            .unwrap_or("");
        return json!({ "type": "init", "conversation": conv });
    }
    if ev == "result"
        && let Some(r) = obj.get("result")
    {
        return json!({
            "type": "result",
            "status": r.get("status").and_then(Value::as_str).unwrap_or(""),
            "response": r.get("response").and_then(Value::as_str).unwrap_or(""),
            "error": r.get("error").and_then(Value::as_str).unwrap_or(""),
            "conversation": r.get("conversation_id").and_then(Value::as_str).unwrap_or(""),
            "usage": if r.get("usage").is_some_and(Value::is_object) { r.get("usage").cloned().unwrap() } else { Value::Null },
        });
    }
    if ev == "step_update"
        && let Some(s) = obj.get("step_update")
    {
        let st = s.get("step_type").and_then(Value::as_str).unwrap_or("");
        if st == "agent_response" {
            let text = s.get("text_delta").and_then(Value::as_str).unwrap_or("");
            let done = s.get("state").and_then(Value::as_str) == Some("DONE");
            return json!({
                "type": "text",
                "step": s.get("step_index").cloned().unwrap_or(Value::Null),
                "text": text,
                "done": done,
            });
        }
        if st == "tool" {
            let name = s
                .get("tool_name")
                .and_then(Value::as_str)
                .or_else(|| {
                    s.get("tool_info")
                        .and_then(|ti| ti.get("name"))
                        .and_then(Value::as_str)
                })
                .unwrap_or("");
            return json!({
                "type": "tool",
                "name": name,
                "state": s.get("state").cloned().unwrap_or(Value::Null),
            });
        }
    }
    Value::Null
}

const SWEEP_PREFIXES: &[&str] = &["bridge-", "mcp-", "instructions-", "agy-", "vision-"];

/// Remove stale scratch files/dirs older than `max_age_secs` from `dir`.
#[must_use]
pub fn sweep_stale(dir: &std::path::Path, max_age_secs: u64) -> usize {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    let max_age = std::time::Duration::from_secs(max_age_secs);
    let mut removed = 0;
    for entry in entries.flatten() {
        let name = entry.file_name();
        let s = name.to_string_lossy();
        if !SWEEP_PREFIXES.iter().any(|p| s.starts_with(p)) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let Ok(modified) = meta.modified() else {
            continue;
        };
        let Ok(age) = modified.elapsed() else {
            continue;
        };
        if age > max_age {
            let p = entry.path();
            let res = if p.is_dir() {
                std::fs::remove_dir_all(&p)
            } else {
                std::fs::remove_file(&p)
            };
            if res.is_ok() {
                removed += 1;
            }
        }
    }
    removed
}

/// Quote Windows `.cmd`/`.bat` CLI invocation identical to `engine.cjs` `spawnCli`.
#[must_use]
pub fn quote_win_cmd(bin: &str, args: &[String]) -> String {
    let quote_arg = |a: &str| {
        if a.is_empty() {
            "\"\"".to_string()
        } else if a
            .chars()
            .any(|c| c.is_whitespace() || matches!(c, '"' | '&' | '|' | '<' | '>' | '^'))
        {
            format!("\"{}\"", a.replace('"', "\"\""))
        } else {
            a.to_string()
        }
    };
    let mut parts = Vec::with_capacity(args.len() + 1);
    parts.push(format!("\"{bin}\""));
    for a in args {
        parts.push(quote_arg(a));
    }
    format!("\"{}\"", parts.join(" "))
}

/// Build CLI args (and optional MCP config JSON) for `runClaude` in `app/engine.cjs`.
#[must_use]
pub fn build_claude_spec(p: &Value) -> Value {
    let model_id = p.get("modelId").and_then(Value::as_str).unwrap_or("");
    let resume = p.get("resume").and_then(Value::as_str).unwrap_or("");
    let sid = p.get("sid").and_then(Value::as_str).unwrap_or("");
    let effort = p.get("effort").and_then(Value::as_str).unwrap_or("");
    let sys = p.get("sys").and_then(Value::as_str).unwrap_or("");
    let cfg_path = p.get("cfgPath").and_then(Value::as_str).unwrap_or("");
    let via_cmd = p.get("viaCmd").and_then(Value::as_bool).unwrap_or(false);
    let mut args = vec![
        "-p".to_string(),
        "--model".to_string(),
        model_id.to_string(),
        "--output-format".to_string(),
        "stream-json".to_string(),
        "--include-partial-messages".to_string(),
        "--verbose".to_string(),
        "--tools".to_string(),
        String::new(),
        "--strict-mcp-config".to_string(),
        "--setting-sources".to_string(),
        String::new(),
        "--disable-slash-commands".to_string(),
        if resume.is_empty() {
            "--session-id"
        } else {
            "--resume"
        }
        .to_string(),
        if resume.is_empty() { sid } else { resume }.to_string(),
    ];
    if !effort.is_empty() {
        args.push("--effort".to_string());
        args.push(effort.to_string());
    }
    let tool_names: Vec<&str> = p
        .get("toolNames")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let mcp_json = if !tool_names.is_empty()
        && let (Some(node), Some(script), Some(run)) = (
            p.get("bridgeNode").and_then(Value::as_str),
            p.get("bridgeScript").and_then(Value::as_str),
            p.get("bridgeRun").and_then(Value::as_str),
        ) {
        let allowed: Vec<String> = tool_names
            .iter()
            .map(|n| format!("mcp__zenith__{n}"))
            .collect();
        args.push("--mcp-config".to_string());
        args.push(cfg_path.to_string());
        args.push("--allowedTools".to_string());
        args.push(allowed.join(","));
        Value::String(
            json!({
                "mcpServers": {
                    "zenith": {
                        "type": "stdio",
                        "command": node,
                        "args": [script, run],
                        "env": { "ELECTRON_RUN_AS_NODE": "1" },
                    }
                }
            })
            .to_string(),
        )
    } else {
        Value::Null
    };
    let prepend_sys = via_cmd && resume.is_empty();
    if !via_cmd {
        args.push("--system-prompt".to_string());
        args.push(sys.to_string());
    }
    json!({
        "args": args,
        "mcpJson": mcp_json,
        "prependSys": prepend_sys,
    })
}

/// Build CLI args, agent file markdown, optional MCP config JSON, and stdin line for `runAgy`.
#[must_use]
pub fn build_agy_spec(p: &Value) -> Value {
    let slug = p.get("slug").and_then(Value::as_str).unwrap_or("");
    let resume = p.get("resume").and_then(Value::as_str).unwrap_or("");
    let sys_raw = p.get("sys").and_then(Value::as_str).unwrap_or("");
    let can_delegate = p.get("canDelegate").and_then(Value::as_bool).unwrap_or(false);
    let with_tools = p.get("withTools").and_then(Value::as_bool).unwrap_or(false);
    let timeout_seconds = p.get("timeoutSeconds").and_then(Value::as_u64).unwrap_or(1900);
    let input = p.get("input").and_then(Value::as_str).unwrap_or("");

    let sys = if with_tools {
        let mut s = format!(
            "{sys_raw}\n\nUse only the tools listed by Zenith's MCP server. Use Zenith's file, shell and browser tools when listed."
        );
        if can_delegate {
            s.push_str(" Use Zenith's tools to delegate.");
        }
        s
    } else {
        sys_raw.to_string()
    };

    let agent_md = agy_agent_file(&sys);
    let mcp_json = if with_tools
        && let (Some(node), Some(script), Some(run)) = (
            p.get("bridgeNode").and_then(Value::as_str),
            p.get("bridgeScript").and_then(Value::as_str),
            p.get("bridgeRun").and_then(Value::as_str),
        ) {
        let tools = p.get("toolNames").cloned().unwrap_or_else(|| json!([]));
        Value::String(
            agy_mcp_config(&json!({
                "command": node,
                "args": [script, run],
                "tools": tools,
                "timeoutSeconds": timeout_seconds,
            }))
            .to_string(),
        )
    } else {
        Value::Null
    };

    let mut args = vec![
        "--input-format".to_string(),
        "stream-json".to_string(),
        "--output-format".to_string(),
        "stream-json".to_string(),
        "--model".to_string(),
        slug.to_string(),
        "--agent".to_string(),
        AGY_AGENT.to_string(),
        "--disable-slash-commands".to_string(),
        "--settings".to_string(),
        agy_settings().to_string(),
    ];
    if !resume.is_empty() {
        args.push("--conversation".to_string());
        args.push(resume.to_string());
    }
    let stdin_line = format!(
        "{}\n",
        json!({ "event": "user", "message": { "content": input } })
    );
    json!({
        "agentFileName": format!("{AGY_AGENT}.md"),
        "agentMd": agent_md,
        "mcpJson": mcp_json,
        "args": args,
        "stdinLine": stdin_line,
        "sysLen": sys_raw.len(),
    })
}

/// Estimate input/output tokens from character counts and tool call payloads.
#[must_use]
pub fn estimate_usage(p: &Value) -> Value {
    let chars = p
        .get("chars")
        .and_then(Value::as_u64)
        .unwrap_or_else(|| {
            let msgs = p
                .get("messages")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice);
            crate::history::history_size_chars(msgs) as u64
        });
    let text_len = p
        .get("text")
        .and_then(Value::as_str)
        .map_or(0, str::len);
    let calls_len: usize = p
        .get("calls")
        .and_then(Value::as_array)
        .map_or(0, |arr| {
            arr.iter()
                .map(|c| {
                    c.get("args").and_then(Value::as_str).map_or(0, str::len)
                        + c.get("name").and_then(Value::as_str).map_or(0, str::len)
                })
                .sum()
        });
    let est = |n: u64| n.div_ceil(4);
    json!({
        "in": est(chars),
        "out": est((text_len + calls_len) as u64),
    })
}

/// Normalize effort, append plugin instructions, and update CLI resume input on plugin revision change.
#[must_use]
pub fn prepare_turn_cli(p: &Value) -> Value {
    let effort_raw = p.get("effort").and_then(Value::as_str).unwrap_or("");
    let effort = match effort_raw {
        "low" | "medium" | "high" | "xhigh" | "max" => Value::String(effort_raw.to_string()),
        _ => Value::Null,
    };
    let mut sys = p.get("sys").and_then(Value::as_str).unwrap_or("").to_string();
    let instructions = p.get("instructions").and_then(Value::as_str).unwrap_or("");
    if !instructions.is_empty() {
        sys.push_str("\n\n");
        sys.push_str(instructions);
    }
    let mut resume_input = p
        .get("resumeInput")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let rev = p.get("pluginRev").and_then(Value::as_i64).unwrap_or(0);
    let cli_rev = p.get("cliPluginRev").and_then(Value::as_i64);
    let has_cli = p.get("hasCli").and_then(Value::as_bool).unwrap_or(false);
    if has_cli && cli_rev != Some(rev) && (rev > 0 || cli_rev.is_some()) {
        resume_input.push_str("\n\nInstalled plugins changed. Use the current Zenith tool list.\n");
        resume_input.push_str(if instructions.is_empty() {
            "No plugin instructions are active."
        } else {
            instructions
        });
    }
    json!({
        "effort": effort,
        "sys": sys,
        "resumeInput": resume_input,
    })
}

/// Format MCP bridge `/call` response payload with optional vision descriptions or images.
#[must_use]
pub fn format_bridge_call(p: &Value) -> Value {
    let result = p.get("result").cloned().unwrap_or(Value::Null);
    if let Some(words) = p.get("words").and_then(Value::as_str) {
        let wrapped = match result {
            Value::String(s) => Value::String(format!("{s}\n\n{words}")),
            Value::Object(mut map) => {
                map.insert("pictures".to_string(), Value::String(words.to_string()));
                Value::Object(map)
            }
            _ => json!({ "pictures": words }),
        };
        return json!({ "result": wrapped, "images": [] });
    }
    let images: Vec<Value> = p
        .get("shown")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .map(|i| {
            json!({
                "name": i.get("name").cloned().unwrap_or(Value::Null),
                "mediaType": i.get("mediaType").cloned().unwrap_or(Value::Null),
                "data": i.get("data").cloned().unwrap_or(Value::Null),
            })
        })
        .collect();
    json!({ "result": result, "images": images })
}

/// Format vision descriptions returned by `vision.describeEach` for `lookedAt`.
#[must_use]
pub fn format_looked_at(p: &Value) -> String {
    let names = p.get("names").and_then(Value::as_str).unwrap_or("");
    let got = p
        .get("got")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let any_text = got
        .iter()
        .any(|g| g.get("text").and_then(Value::as_str).is_some_and(|s| !s.is_empty()));
    if !any_text {
        let why = got
            .first()
            .and_then(|g| g.get("why"))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or("no connected model can see pictures");
        return format!(
            "Zenith could not look at {names} ({why}). Do not guess what it shows and do not try other ways of reading it (OCR, scripts, pixel counting): tell the user that this picture could not be looked at, and why."
        );
    }
    let body = if got.len() == 1 {
        got[0].get("text").and_then(Value::as_str).unwrap_or("").to_string()
    } else {
        got.iter()
            .map(|g| {
                let name = g.get("name").and_then(Value::as_str).unwrap_or("");
                if let Some(t) = g.get("text").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                    format!("[{name}] {t}")
                } else {
                    let why = g.get("why").and_then(Value::as_str).unwrap_or("failed");
                    format!("[{name}] NOT DESCRIBED: {why}. Do not guess what it shows.")
                }
            })
            .collect::<Vec<_>>()
            .join("\n\n")
    };
    format!("Zenith looked at {names} for you. This is what it shows:\n{body}\nAnswer from it as what the picture shows.")
}
