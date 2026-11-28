//! Model catalog preferences, provider profiles, tier routing, failure limit windows,
//! and subagent roster synthesis matching `app/catalog.cjs`.

use chrono::{Duration, Local, NaiveTime, TimeZone};
use regex::Regex;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::LazyLock;

pub const NAMES: &[(&str, &str)] = &[
    ("deepseek", "DeepSeek"),
    ("opencode-go", "OpenCode Go"),
    ("claude-code", "Claude Code"),
    ("codex", "Codex"),
    ("agy", "Antigravity"),
];
pub const LEVELS: &[&str] = &["low", "medium", "high"];
pub const EFFORTS: &[&str] = &["low", "medium", "high", "xhigh", "max"];
const AUTO_PER_PROVIDER: usize = 10;
const LIFT_UP_TO: &str = "high";

static KEY_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[\w.-]{1,40}/[\w.:/-]{1,120}$").expect("key re"));
static OLDER_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)older|previous|legacy|deprecated").expect("older re"));
static FRONTIER_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)frontier|most demanding|most capable").expect("frontier re"));
static FAST_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)fast|affordable|easier|efficient").expect("fast re"));
static LOW_ID_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"flash|mini|lite|fast|nano|small|haiku|luna|air").expect("low id")
});
static HIGH_ID_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"pro|max|ultra|opus|large|reason|think|r\d").expect("high id"));
static LIMIT_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)hit your .{0,30}limit|usage limit|quota|resource.?exhausted|(?:weekly|five.?hour|5.?hour) limit|insufficient (?:balance|credit|funds)",
    )
    .expect("limit re")
});
static BUSY_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)rate.?limit|too many requests|\(429\)").expect("busy re"));
static RESET_TIME_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?").expect("reset re")
});

fn provider_display_name<'a>(id: &'a str, fallback: &'a str) -> &'a str {
    if !fallback.is_empty() {
        return fallback;
    }
    NAMES.iter().find(|(k, _)| *k == id).map_or(id, |(_, v)| *v)
}

/// Sanitize persisted `subagents.json` preferences cleanly.
pub fn clean_prefs(raw: &Value) -> Value {
    let notes: String = raw
        .get("notes")
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .take(4000)
        .collect();
    let mut seen = BTreeSet::new();
    let mut tiers_obj = serde_json::Map::new();
    for &lv in LEVELS {
        let mut arr = Vec::new();
        if let Some(list) = raw
            .get("tiers")
            .and_then(|t| t.get(lv))
            .and_then(Value::as_array)
        {
            for v in list {
                if let Some(k) = v.as_str()
                    && KEY_RE.is_match(k)
                    && seen.insert(k.to_string())
                {
                    arr.push(json!(k));
                }
            }
        }
        tiers_obj.insert(lv.to_string(), Value::Array(arr));
    }
    let mut off_seen = BTreeSet::new();
    let mut off_arr = Vec::new();
    if let Some(list) = raw.get("off").and_then(Value::as_array) {
        for v in list {
            if let Some(k) = v.as_str()
                && KEY_RE.is_match(k)
                && off_seen.insert(k.to_string())
            {
                off_arr.push(json!(k));
                if off_arr.len() >= 500 {
                    break;
                }
            }
        }
    }
    json!({
        "tiers": Value::Object(tiers_obj),
        "off": off_arr,
        "notes": notes,
    })
}

/// Infer `(level, note, skip_auto)` profile for a `(provider, model)` entry.
#[allow(clippy::too_many_lines)]
pub fn profile(provider: &str, m: &Value) -> (String, String, bool) {
    let id_raw = m["id"].as_str().unwrap_or("");
    let id_low = id_raw.to_ascii_lowercase();
    if provider == "claude-code" {
        match id_raw {
            "fable" => {
                return (
                    "high".into(),
                    "Claude's most capable model: the hardest reasoning, architecture, tricky debugging, final review".into(),
                    false,
                );
            }
            "opus" => {
                return (
                    "high".into(),
                    "top-tier Claude: deep reasoning, complex code, architecture and review".into(),
                    false,
                );
            }
            "sonnet" => {
                return (
                    "medium".into(),
                    "balanced Claude: strong everyday coding and writing at good speed".into(),
                    false,
                );
            }
            "haiku" => {
                return (
                    "low".into(),
                    "fast Claude: simple, well-specified jobs".into(),
                    false,
                );
            }
            _ => {}
        }
    }
    if provider == "agy" {
        if id_low.contains("orchestrator") {
            return (
                "high".into(),
                "planner and executor in one agent: a Gemini 4 planner plans, reviews and repairs the plan, fast Gemini 4 Hydrogen carries it out; a strong default for multi-file work".into(),
                false,
            );
        }
        if id_low.contains("gemini-4-carbon") || id_low.contains("gemini-4-argon") {
            return (
                "high".into(),
                "Gemini 4 planner-class model: deepest reasoning, architecture, tricky debugging, review".into(),
                false,
            );
        }
        if id_low.contains("gemini-4-hydrogen") {
            return (
                "low".into(),
                "fast Gemini 4 executor: everyday coding, scaffolding, tests and bulk work".into(),
                false,
            );
        }
        if id_low.contains("flash") {
            return (
                "low".into(),
                "fast Gemini: simple, well-specified jobs".into(),
                false,
            );
        }
        if id_low.contains("claude-opus") {
            return (
                "high".into(),
                "Claude Opus through Antigravity: deep reasoning, complex code, review".into(),
                false,
            );
        }
        if id_low.contains("claude-sonnet") {
            return (
                "medium".into(),
                "Claude Sonnet through Antigravity: balanced everyday coding and writing".into(),
                false,
            );
        }
        if id_low.contains("gpt-oss") {
            return (
                "medium".into(),
                "open-weights GPT model: general coding and writing".into(),
                false,
            );
        }
    }
    let desc = m["description"].as_str().unwrap_or("");
    let cleaned = desc.strip_suffix('.').unwrap_or(desc).to_string();
    if OLDER_RE.is_match(desc) {
        return ("medium".into(), cleaned, true);
    }
    if FRONTIER_RE.is_match(desc) {
        return ("high".into(), cleaned, false);
    }
    if FAST_RE.is_match(desc) {
        return ("low".into(), cleaned, false);
    }
    if !desc.is_empty() {
        return ("medium".into(), cleaned, false);
    }
    if LOW_ID_RE.is_match(&id_low) {
        return (
            "low".into(),
            "fast: simple, well-specified jobs and bulk work".into(),
            false,
        );
    }
    if HIGH_ID_RE.is_match(&id_low) {
        return (
            "high".into(),
            "strong reasoning: hard logic, architecture, review".into(),
            false,
        );
    }
    (
        "medium".into(),
        "general model for normal coding and writing".into(),
        false,
    )
}

/// Parse provider failure text for usage-limit / 429 cooldown expiry epoch ms.
pub fn note_failure(provider: &str, message: &str, now_ms: i64) -> Option<i64> {
    if provider.is_empty() {
        return None;
    }
    let hard = LIMIT_RE.is_match(message);
    if !hard && !BUSY_RE.is_match(message) {
        return None;
    }
    let mut until = now_ms + (if hard { 20 } else { 3 }) * 60 * 1000;
    if let Some(caps) = RESET_TIME_RE.captures(message) {
        let mut h: u32 = caps
            .get(1)
            .and_then(|m| m.as_str().parse().ok())
            .unwrap_or(0);
        let min: u32 = caps
            .get(2)
            .and_then(|m| m.as_str().parse().ok())
            .unwrap_or(0);
        if let Some(ampm) = caps.get(3) {
            h %= 12;
            if ampm.as_str().eq_ignore_ascii_case("pm") {
                h += 12;
            }
        }
        if h < 24 && min < 60 {
            let now_dt = Local
                .timestamp_millis_opt(now_ms)
                .single()
                .unwrap_or_else(Local::now);
            let today = now_dt.date_naive();
            if let Some(nt) = NaiveTime::from_hms_opt(h, min, 0)
                && let Some(mut candidate) = today.and_time(nt).and_local_timezone(Local).single()
            {
                if candidate.timestamp_millis() <= now_ms {
                    let tomorrow = today + Duration::days(1);
                    if let Some(next_day) = tomorrow.and_time(nt).and_local_timezone(Local).single()
                    {
                        candidate = next_day;
                    }
                }
                until = candidate.timestamp_millis().min(now_ms + 6 * 3600 * 1000);
            }
        }
    }
    Some(until)
}

/// Build the structured subagent roster array from raw `{ api, subs }` and `prefs`.
pub fn build_roster(raw: &Value, prefs: &Value) -> Vec<Value> {
    let off: BTreeSet<String> = prefs["off"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    let mut placed: BTreeMap<String, String> = BTreeMap::new();
    let mut order_index: BTreeMap<String, usize> = BTreeMap::new();
    for &lv in LEVELS {
        if let Some(arr) = prefs["tiers"][lv].as_array() {
            for (idx, v) in arr.iter().enumerate() {
                if let Some(k) = v.as_str() {
                    placed.insert(k.to_string(), lv.to_string());
                    order_index.insert(k.to_string(), idx);
                }
            }
        }
    }
    let manual = !placed.is_empty();
    let mut out = Vec::new();
    for (group, field) in [("subs", "subs"), ("api", "api")] {
        let Some(list) = raw.get(field).and_then(Value::as_array) else {
            continue;
        };
        for p in list {
            let is_plugin = p.get("plugin").is_some_and(|v| {
                !v.is_null() && v != &Value::Bool(false) && v.as_str() != Some("")
            });
            if is_plugin && !manual {
                continue;
            }
            let pid = p["id"].as_str().unwrap_or("");
            let pname = provider_display_name(pid, p["name"].as_str().unwrap_or(""));
            let mut n = 0usize;
            if let Some(models) = p["models"].as_array() {
                for m in models {
                    let mid = m["id"].as_str().unwrap_or("");
                    let key = format!("{pid}/{mid}");
                    if off.contains(&key) {
                        continue;
                    }
                    let (prof_lv, prof_note, skip_auto) = profile(pid, m);
                    let level = if manual {
                        let Some(lv) = placed.get(&key) else {
                            continue;
                        };
                        lv.clone()
                    } else {
                        if skip_auto || n >= AUTO_PER_PROVIDER {
                            continue;
                        }
                        n += 1;
                        prof_lv
                    };
                    let efforts = m
                        .get("efforts")
                        .and_then(Value::as_array)
                        .filter(|a| !a.is_empty())
                        .cloned()
                        .map_or(Value::Null, Value::Array);
                    out.push(json!({
                        "key": key,
                        "group": group,
                        "provider": pid,
                        "providerName": pname,
                        "id": mid,
                        "name": m["name"].as_str().filter(|s| !s.is_empty()).unwrap_or(mid),
                        "level": level,
                        "note": prof_note,
                        "billing": if group == "subs" { "subscription" } else { "API, paid per token" },
                        "efforts": efforts,
                    }));
                }
            }
        }
    }
    if manual {
        out.sort_by_key(|a| {
            let k = a["key"].as_str().unwrap_or("");
            order_index.get(k).copied().unwrap_or(usize::MAX)
        });
    }
    out
}

/// Build flat enabled model list from raw `{ api, subs }` and `prefs`.
pub fn build_models(raw: &Value, prefs: &Value) -> Vec<Value> {
    let off: BTreeSet<String> = prefs["off"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    let mut out = Vec::new();
    for (group, field) in [("api", "api"), ("subs", "subs")] {
        let Some(list) = raw.get(field).and_then(Value::as_array) else {
            continue;
        };
        for p in list {
            let is_plugin = p.get("plugin").is_some_and(|v| {
                !v.is_null() && v != &Value::Bool(false) && v.as_str() != Some("")
            });
            if is_plugin {
                continue;
            }
            let pid = p["id"].as_str().unwrap_or("");
            let pname = provider_display_name(pid, p["name"].as_str().unwrap_or(""));
            if let Some(models) = p["models"].as_array() {
                for m in models {
                    let mid = m["id"].as_str().unwrap_or("");
                    let key = format!("{pid}/{mid}");
                    if off.contains(&key) {
                        continue;
                    }
                    let (prof_lv, _, _) = profile(pid, m);
                    out.push(json!({
                        "key": key,
                        "group": group,
                        "provider": pid,
                        "providerName": pname,
                        "id": mid,
                        "name": m["name"].as_str().filter(|s| !s.is_empty()).unwrap_or(mid),
                        "level": prof_lv,
                    }));
                }
            }
        }
    }
    out
}

/// Find a roster entry matching `"provider/id"`, bare `id`, display `name`, or `"providerName name"`.
pub fn find_model(list: &[Value], ref_str: &str) -> Value {
    let r = ref_str.trim().to_ascii_lowercase();
    if r.is_empty() {
        return Value::Null;
    }
    list.iter()
        .find(|m| m["key"].as_str().unwrap_or("").eq_ignore_ascii_case(&r))
        .or_else(|| {
            list.iter()
                .find(|m| m["id"].as_str().unwrap_or("").eq_ignore_ascii_case(&r))
        })
        .or_else(|| {
            list.iter()
                .find(|m| m["name"].as_str().unwrap_or("").eq_ignore_ascii_case(&r))
        })
        .or_else(|| {
            list.iter().find(|m| {
                let full = format!(
                    "{} {}",
                    m["providerName"].as_str().unwrap_or(""),
                    m["name"].as_str().unwrap_or("")
                );
                full.to_ascii_lowercase() == r
            })
        })
        .cloned()
        .unwrap_or(Value::Null)
}

/// Pick the least-loaded roster model at `level` (or nearest fallback level).
#[allow(clippy::cast_precision_loss)]
pub fn pick_model(list: &[Value], level: &str, loads: &Value) -> Value {
    let order: [&str; 3] = match level {
        "low" => ["low", "medium", "high"],
        "medium" => ["medium", "high", "low"],
        _ => ["high", "medium", "low"],
    };
    let by_provider = loads.get("provider");
    let by_model = loads.get("model");
    let by_total = loads.get("total");
    for lv in order {
        let mut best: Option<&Value> = None;
        let mut best_score = f64::INFINITY;
        for (idx, m) in list
            .iter()
            .filter(|x| x["level"].as_str() == Some(lv))
            .enumerate()
        {
            let pid = m["provider"].as_str().unwrap_or("");
            let key = m["key"].as_str().unwrap_or("");
            let l_prov = by_provider
                .and_then(|o| o.get(pid))
                .and_then(Value::as_f64)
                .unwrap_or(0.0);
            let l_mod = by_model
                .and_then(|o| o.get(key))
                .and_then(Value::as_f64)
                .unwrap_or(0.0);
            let l_tot = by_total
                .and_then(|o| o.get(key))
                .and_then(Value::as_f64)
                .unwrap_or(0.0);
            let score = l_mod * 4.0 + l_prov * 2.0 + l_tot + (idx as f64) * 0.01;
            if score < best_score {
                best_score = score;
                best = Some(m);
            }
        }
        if let Some(m) = best {
            return m.clone();
        }
    }
    Value::Null
}

/// Clamp `want` effort to what model `m` supports.
pub fn effort_for(m: &Value, want: &str) -> String {
    let e = if EFFORTS.contains(&want) {
        want
    } else {
        "high"
    };
    let Some(ok) = m.get("efforts").and_then(Value::as_array) else {
        return e.to_string();
    };
    if ok.iter().any(|v| v.as_str() == Some(e)) {
        return e.to_string();
    }
    let idx = EFFORTS
        .iter()
        .position(|x| *x == e)
        .unwrap_or(EFFORTS.len() - 1);
    for i in (0..=idx).rev() {
        if ok.iter().any(|v| v.as_str() == Some(EFFORTS[i])) {
            return EFFORTS[i].to_string();
        }
    }
    ok.first().and_then(Value::as_str).unwrap_or(e).to_string()
}

/// Step effort up by one notch up to `high`.
pub fn lift(want: &str) -> &'static str {
    let Some(i) = EFFORTS.iter().position(|x| *x == want) else {
        return LIFT_UP_TO;
    };
    let cap = EFFORTS.iter().position(|x| *x == LIFT_UP_TO).unwrap_or(2);
    if i < cap { EFFORTS[i + 1] } else { EFFORTS[i] }
}

/// Lift model tier by one notch (`low` -> `medium`, `medium` -> `high`).
pub fn lift_level(want: &str) -> &'static str {
    let Some(i) = LEVELS.iter().position(|x| *x == want) else {
        return "high";
    };
    LEVELS[(i + 1).min(LEVELS.len() - 1)]
}

/// Format subagent roster markdown prompt block cleanly.
pub fn roster_text(
    list: &[Value],
    self_model: Option<&Value>,
    loads: &Value,
    notes: &str,
    limited_providers: &[String],
) -> String {
    if list.is_empty() {
        return String::new();
    }
    let self_p = self_model.and_then(|s| s["provider"].as_str());
    let self_id = self_model.and_then(|s| s["id"].as_str());
    let mut blocks = Vec::new();
    for (lv, label) in [
        ("high", "High intelligence"),
        ("medium", "Medium intelligence"),
        ("low", "Low intelligence"),
    ] {
        let items: Vec<&Value> = list
            .iter()
            .filter(|m| m["level"].as_str() == Some(lv))
            .collect();
        if items.is_empty() {
            continue;
        }
        let rows: Vec<String> = items
            .into_iter()
            .map(|m| {
                let key = m["key"].as_str().unwrap_or("");
                let pname = m["providerName"].as_str().unwrap_or("");
                let name = m["name"].as_str().unwrap_or("");
                let note = m["note"].as_str().unwrap_or("");
                let is_self = self_p.is_some()
                    && m["provider"].as_str() == self_p
                    && m["id"].as_str() == self_id;
                let running = loads
                    .get("model")
                    .and_then(|o| o.get(key))
                    .and_then(Value::as_u64)
                    .unwrap_or(0);
                format!(
                    "- {key} ({pname} {name}): {note}{}{}",
                    if is_self { " [your own model]" } else { "" },
                    if running > 0 {
                        format!(" [{running} running]")
                    } else {
                        String::new()
                    }
                )
            })
            .collect();
        blocks.push(format!("{label} (level \"{lv}\"):\n{}", rows.join("\n")));
    }
    if !limited_providers.is_empty() {
        let out_names: Vec<&str> = limited_providers
            .iter()
            .map(|p| {
                NAMES
                    .iter()
                    .find(|(k, _)| *k == p.as_str())
                    .map_or(p.as_str(), |(_, v)| *v)
            })
            .collect();
        blocks.push(format!(
            "At their usage limit right now, so not available: {}.",
            out_names.join(", ")
        ));
    }
    let clean_notes = notes.trim();
    let suffix = if clean_notes.is_empty() {
        String::new()
    } else {
        format!(
            "\n\nThe user's instructions for using these models (they take priority):\n{clean_notes}"
        )
    };
    format!(
        "Subagent models by intelligence level (models in one level still differ in strength and skills; choose between them, and take the stronger one when in doubt):\n{}{}",
        blocks.join("\n"),
        suffix
    )
}

/// Filter `api` and `subs` provider lists to only models not in `off`.
#[must_use]
pub fn filter_enabled(api: &[Value], subs: &[Value], off: &[String]) -> Value {
    let off_set: BTreeSet<&str> = off.iter().map(String::as_str).collect();
    let keep = |list: &[Value]| -> Vec<Value> {
        list.iter()
            .filter_map(|p| {
                let pid = p.get("id").and_then(Value::as_str).unwrap_or("");
                let models: Vec<Value> = p
                    .get("models")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter(|m| {
                                let mid = m.get("id").and_then(Value::as_str).unwrap_or("");
                                !off_set.contains(format!("{pid}/{mid}").as_str())
                            })
                            .cloned()
                            .collect()
                    })
                    .unwrap_or_default();
                if models.is_empty() {
                    return None;
                }
                let mut obj = p.as_object()?.clone();
                obj.insert("models".to_string(), Value::Array(models));
                Some(Value::Object(obj))
            })
            .collect()
    };
    json!({ "api": keep(api), "subs": keep(subs) })
}

/// Look up declared effort levels for `(provider, model_id)` across `api` and `subs`.
#[must_use]
pub fn find_efforts(api: &[Value], subs: &[Value], provider: &str, model_id: &str) -> Value {
    for list in [api, subs] {
        if let Some(p) = list
            .iter()
            .find(|x| x.get("id").and_then(Value::as_str) == Some(provider))
        {
            if let Some(m) = p
                .get("models")
                .and_then(Value::as_array)
                .and_then(|arr| {
                    arr.iter()
                        .find(|m| m.get("id").and_then(Value::as_str) == Some(model_id))
                })
                && let Some(eff) = m.get("efforts").and_then(Value::as_array)
                && !eff.is_empty()
            {
                return Value::Array(eff.clone());
            }
            return Value::Null;
        }
    }
    Value::Null
}

#[cfg(test)]
mod catalog_extra_tests {
    use super::*;

    #[test]
    fn filter_enabled_and_find_efforts() {
        let api = vec![json!({
            "id": "openai",
            "models": [
                { "id": "gpt-5", "efforts": ["low", "high"] },
                { "id": "gpt-4o-mini" }
            ]
        })];
        let filtered = filter_enabled(&api, &[], &["openai/gpt-4o-mini".to_string()]);
        assert_eq!(filtered["api"][0]["models"].as_array().map(Vec::len), Some(1));
        assert_eq!(
            find_efforts(&api, &[], "openai", "gpt-5"),
            json!(["low", "high"])
        );
        assert!(find_efforts(&api, &[], "openai", "gpt-4o-mini").is_null());
    }
}
