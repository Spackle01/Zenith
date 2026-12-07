//! `TypeSafe` Jev pre-routing, live capability inventory, `smart_call`, and offline fallback.
//!
//! Pure Rust implementation backing `harness.jev.*` RPCs for the three active studios:
//! `base`, `design`, and `skillcreator`.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;

const MAX_JEV_QUESTIONS: usize = 32;
const MAX_STATE_CHARS: usize = 10_000;
const MAX_INLINE_SKILL_CHARS: usize = 2_400;
const MAX_TOTAL_ROUTE_CHARS: usize = 6_400;

/// Active studios managed by the Jev-integrated lean harness.
#[must_use]
pub fn is_active_studio(studio: &str) -> bool {
    matches!(studio, "base" | "design" | "skillcreator")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolGroupEntry {
    pub id: String,
    pub question_name: String,
    pub description: String,
    pub tools: Vec<String>,
    pub always_on: bool,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillEntry {
    pub id: String,
    pub title: String,
    #[serde(rename = "use")]
    pub use_desc: String,
    pub category: String,
    pub tags: Vec<String>,
    pub triggers: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PresetEntry {
    pub id: String,
    pub title: String,
    #[serde(rename = "use")]
    pub use_desc: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceEntry {
    pub id: String,
    pub kind: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityInventory {
    pub enabled: bool,
    pub studio: String,
    pub role: String,
    pub core_tools: Vec<String>,
    pub tool_groups: Vec<ToolGroupEntry>,
    pub skills: Vec<SkillEntry>,
    pub presets: Vec<PresetEntry>,
    pub resources: Vec<ResourceEntry>,
    pub folders: Vec<String>,
    pub harness_modes: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectedSkill {
    pub id: String,
    pub title: String,
    #[serde(rename = "use")]
    pub use_desc: String,
    pub score: f64,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RoutePlan {
    pub enabled: bool,
    pub source: String,
    pub studio: String,
    pub role: String,
    pub latency_ms: u64,
    pub unlocked_groups: Vec<String>,
    pub unlocked_tools: Vec<String>,
    pub selected_skills: Vec<SelectedSkill>,
    pub suggested_skills: Vec<SelectedSkill>,
    pub selected_presets: Vec<String>,
    pub selected_resources: Vec<String>,
    pub execution_tier: Option<String>,
    pub workflow_kind: Option<String>,
    pub target_folder: Option<String>,
}

fn s_field(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(Value::as_str)
        .map_or("", str::trim)
        .to_string()
}

fn str_vec(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
                .collect()
        })
        .unwrap_or_default()
}

fn clip(s: &str, max: usize) -> String {
    let trimmed = s.trim();
    if trimmed.chars().count() <= max {
        trimmed.to_string()
    } else {
        let head: String = trimmed.chars().take(max.saturating_sub(1)).collect();
        format!("{head}…")
    }
}

fn tg(
    id: &str,
    qname: &str,
    desc: &str,
    tools: &[&str],
    always_on: bool,
    active_set: &BTreeSet<String>,
) -> ToolGroupEntry {
    let tool_vec: Vec<String> = tools.iter().map(|s| (*s).to_string()).collect();
    let active = always_on || tool_vec.iter().any(|t| active_set.contains(t));
    ToolGroupEntry {
        id: id.to_string(),
        question_name: qname.to_string(),
        description: desc.to_string(),
        tools: tool_vec,
        always_on,
        active,
    }
}

fn base_core_tools(role: &str, plan: bool, brain: bool, solo: bool) -> Vec<String> {
    let mut tools = vec![
        "read",
        "list",
        "glob",
        "grep",
        "view_image",
        "get_skill",
        "smart_call",
    ];
    if !plan {
        tools.extend(["write", "edit", "apply_patch", "shell", "job_output", "job_input", "job_kill", "web_search", "web_fetch", "image_search", "browser_open", "present"]);
        if role == "main" {
            tools.extend(["goal_set", "ask_user", "request_workspace"]);
            if !solo {
                tools.extend(["team_start", "subagent_spawn", "subagent_fork", "subagent_wait", "subagent_message", "subagent_status", "subagent_result", "subagent_stop", "blueprint_write", "board_post", "board_read"]);
            }
        } else {
            tools.extend(["team_wait", "board_post", "board_read", "team_message"]);
        }
    }
    if brain {
        tools.extend(["brain_search", "brain_read", "brain_list", "brain_tasks"]);
        if !plan {
            tools.extend(["brain_write", "brain_task_plan", "brain_task", "brain_talk", "brain_talks"]);
        }
    } else {
        tools.push("todo_write");
    }
    tools.into_iter().map(String::from).collect()
}

fn design_core_tools(plan: bool) -> Vec<String> {
    if plan {
        vec![
            "read", "list", "glob", "grep", "view_image", "inspect_workspace", "skill", "tweaks", "smart_call", "todo_write", "ask_user",
        ]
    } else {
        vec![
            "read", "write", "edit", "apply_patch", "list", "glob", "grep", "view_image", "inspect_workspace", "skill", "preview", "done", "smart_call", "todo_write", "goal_set", "present", "ask_user",
        ]
    }
    .into_iter()
    .map(String::from)
    .collect()
}

fn skillcreator_core_tools(plan: bool) -> Vec<String> {
    if plan {
        vec![
            "get_skill", "skill_tree", "skill_read_file", "skill_validate", "smart_call", "todo_write",
        ]
    } else {
        vec![
            "get_skill", "skill_save", "skill_tree", "skill_read_file", "skill_validate", "skill_write_file", "skill_patch_file", "smart_call", "todo_write", "goal_set", "present", "ask_user",
        ]
    }
    .into_iter()
    .map(String::from)
    .collect()
}

#[allow(clippy::too_many_lines)]
fn studio_tool_groups(
    studio: &str,
    role: &str,
    plan: bool,
    solo: bool,
    has_decision: bool,
    active_set: &BTreeSet<String>,
) -> Vec<ToolGroupEntry> {
    match studio {
        "base" => {
            let mut groups = Vec::new();
            if plan {
                groups.push(tg(
                    "design",
                    "need_design",
                    "Read Zenith design systems and templates during planning.",
                    &["design_list", "design_get"],
                    false,
                    active_set,
                ));
                if role == "main" {
                    groups.push(tg(
                        "managers",
                        "need_managers",
                        "Read existing Manager configurations during planning.",
                        &["manager_list", "manager_get"],
                        false,
                        active_set,
                    ));
                }
            } else {
                groups.push(tg(
                    "web",
                    "need_web_check",
                    "Inspect or audit rendered web pages, HTML/CSS UI, slides, charts, or apps.",
                    &["page_check", "page_audit"],
                    false,
                    active_set,
                ));
                groups.push(tg(
                    "browser",
                    "need_browser",
                    "Drive a live browser (navigate URLs, click, fill forms, scrape, inspect localhost).",
                    &[
                        "browser_open", "browser_snapshot", "browser_click", "browser_type",
                        "browser_key", "browser_scroll", "browser_select", "browser_eval",
                        "browser_screenshot", "browser_tabs", "browser_close",
                    ],
                    false,
                    active_set,
                ));
                groups.push(tg(
                    "design",
                    "need_design",
                    "Read, apply, or save Zenith design systems, slide templates, and style guides.",
                    &["design_list", "design_get", "design_use", "design_save"],
                    false,
                    active_set,
                ));
                groups.push(tg(
                    "skills",
                    "need_skill_save",
                    "Create or update reusable agent skills in the Zenith skill library.",
                    &["skill_save"],
                    false,
                    active_set,
                ));
                if role == "main" {
                    groups.push(tg(
                        "plugins",
                        "need_plugins",
                        "List, edit, reload plugins or connect local/remote MCP servers.",
                        &["plugin_list", "plugin_read", "plugin_write", "plugin_reload", "connect_mcp"],
                        false,
                        active_set,
                    ));
                    groups.push(tg(
                        "managers",
                        "need_managers",
                        "Inspect, create, edit, or wire Manager Studio presets and node graphs.",
                        &[
                            "manager_list", "manager_get", "manager_save", "manager_node",
                            "manager_section", "manager_delete", "manager_open",
                        ],
                        false,
                        active_set,
                    ));
                    if !solo {
                        groups.push(tg(
                            "portions",
                            "need_portions",
                            "Batch-process N existing items uniformly in parallel (caption, tag, classify, translate).",
                            &["team_portions"],
                            false,
                            active_set,
                        ));
                    }
                }
                if has_decision {
                    groups.push(tg(
                        "decision",
                        "need_decision_ask",
                        "Invoke TypeSafe Jev for repeated/batched bounded classification or gating.",
                        &["decision_ask"],
                        false,
                        active_set,
                    ));
                }
            }
            groups
        }
        "design" => {
            if plan {
                vec![tg(
                    "design_lib",
                    "need_design_lib",
                    "Inspect saved Zenith design systems and slide templates.",
                    &["design_list", "design_get"],
                    false,
                    active_set,
                )]
            } else {
                vec![
                    tg(
                        "shell",
                        "need_shell",
                        "Run shell commands, package installs, or build/test scripts.",
                        &["shell", "job_output", "job_input", "job_kill"],
                        false,
                        active_set,
                    ),
                    tg(
                        "web",
                        "need_web",
                        "Search the web, fetch remote brand pages/docs, or find reference images.",
                        &["web_search", "web_fetch", "image_search"],
                        false,
                        active_set,
                    ),
                    tg(
                        "design_lib",
                        "need_design_lib",
                        "List, apply, or save shared Zenith custom design systems.",
                        &["design_list", "design_get", "design_use", "design_save"],
                        false,
                        active_set,
                    ),
                    tg(
                        "scaffold",
                        "need_scaffold",
                        "Copy an Open CoDesign starter scaffold (frame, shell, deck, report, DESIGN.md).",
                        &["scaffold"],
                        false,
                        active_set,
                    ),
                    tg(
                        "tweaks",
                        "need_tweaks",
                        "Inspect /*EDITMODE*/ and /*TWEAK-SCHEMA*/ declarations in workspace files.",
                        &["tweaks"],
                        false,
                        active_set,
                    ),
                    tg(
                        "ui_kit",
                        "need_ui_kit",
                        "Decompose an artifact into a componentized ui_kits/<slug>/ bundle.",
                        &["decompose_to_ui_kit"],
                        false,
                        active_set,
                    ),
                    tg(
                        "export",
                        "need_export",
                        "Export a design artifact to standalone HTML, PDF, PNG, ZIP, or Markdown.",
                        &["export_artifact"],
                        false,
                        active_set,
                    ),
                ]
            }
        }
        "skillcreator" => {
            let mut groups = vec![tg(
                "research",
                "need_research",
                "Search the web, fetch official docs, or search GitHub repositories for authoritative sources.",
                &["web_search", "web_fetch", "github_search"],
                false,
                active_set,
            )];
            if !plan {
                groups.push(tg(
                    "github_import",
                    "need_github_import",
                    "Import and normalize an existing SKILL.md directly from a GitHub URL.",
                    &["skill_import_github"],
                    false,
                    active_set,
                ));
                groups.push(tg(
                    "manage",
                    "need_manage",
                    "Rename or delete custom skill folders or companion files.",
                    &["skill_rename", "skill_delete"],
                    false,
                    active_set,
                ));
            }
            groups
        }
        _ => Vec::new(),
    }
}

/// Build a studio-scoped live capability inventory over skills, tools, presets, and resources.
#[must_use]
#[allow(clippy::too_many_lines)]
pub fn build_inventory(params: &Value) -> CapabilityInventory {
    let studio = s_field(params, "studio").to_ascii_lowercase();
    let studio = if studio.is_empty() {
        "base".to_string()
    } else {
        studio
    };
    if !is_active_studio(&studio) {
        return CapabilityInventory {
            enabled: false,
            studio,
            ..CapabilityInventory::default()
        };
    }
    let role = {
        let r = s_field(params, "role").to_ascii_lowercase();
        if r.is_empty() { "main".to_string() } else { r }
    };
    let solo = params.get("solo").and_then(Value::as_bool).unwrap_or(false);
    let plan = params.get("plan").and_then(Value::as_bool).unwrap_or(false);
    let brain = params.get("brain").and_then(Value::as_bool).unwrap_or(false);
    let has_decision = params
        .get("hasDecision")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let format = s_field(params, "format");
    let has_design_md = params
        .get("hasDesignMd")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let already_loaded: BTreeSet<String> = str_vec(params.get("alreadyLoaded"))
        .into_iter()
        .map(|s| s.to_ascii_lowercase())
        .collect();
    let active_set: BTreeSet<String> = str_vec(params.get("activeTools")).into_iter().collect();

    let core_tools = match studio.as_str() {
        "base" => base_core_tools(&role, plan, brain, solo),
        "design" => design_core_tools(plan),
        "skillcreator" => skillcreator_core_tools(plan),
        _ => Vec::new(),
    };
    let tool_groups = studio_tool_groups(&studio, &role, plan, solo, has_decision, &active_set);

    let skills: Vec<SkillEntry> = params
        .get("skills")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|s| {
                    let id = s_field(s, "id");
                    if id.is_empty() || already_loaded.contains(&id.to_ascii_lowercase()) {
                        return None;
                    }
                    let title = {
                        let t = s_field(s, "title");
                        if t.is_empty() { id.clone() } else { t }
                    };
                    let use_desc = {
                        let u = s_field(s, "use");
                        let d = if u.is_empty() { s_field(s, "description") } else { u };
                        clip(&d, 160)
                    };
                    Some(SkillEntry {
                        id,
                        title: clip(&title, 60),
                        use_desc,
                        category: s_field(s, "category"),
                        tags: str_vec(s.get("tags")),
                        triggers: str_vec(s.get("triggers")),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let presets: Vec<PresetEntry> = if studio == "base" {
        params
            .get("presets")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|p| {
                        let id = s_field(p, "id");
                        if id.is_empty() {
                            return None;
                        }
                        let title = {
                            let t = s_field(p, "title");
                            if t.is_empty() { id.clone() } else { t }
                        };
                        let use_desc = clip(&s_field(p, "use"), 140);
                        Some(PresetEntry {
                            id,
                            title: clip(&title, 50),
                            use_desc,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default()
    } else {
        Vec::new()
    };

    let resources: Vec<ResourceEntry> = params
        .get("resources")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|r| {
                    if let Some(s) = r.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                        return Some(ResourceEntry {
                            id: s.to_string(),
                            kind: "resource".to_string(),
                            label: s.to_string(),
                        });
                    }
                    let id = s_field(r, "id");
                    if id.is_empty() {
                        return None;
                    }
                    let kind = {
                        let k = s_field(r, "kind");
                        if k.is_empty() { "resource".to_string() } else { k }
                    };
                    let label = {
                        let l = s_field(r, "label");
                        if l.is_empty() { id.clone() } else { clip(&l, 120) }
                    };
                    Some(ResourceEntry { id, kind, label })
                })
                .collect()
        })
        .unwrap_or_default();

    let folders = str_vec(params.get("folders"));

    let harness_modes = match studio.as_str() {
        "base" => json!({
            "role": role,
            "solo": solo,
            "plan": plan,
            "brain": brain,
            "executionTiers": ["direct_reply", "focused_solo", "batch_portions", "parallel_team"],
        }),
        "design" => json!({
            "plan": plan,
            "format": format,
            "hasDesignMd": has_design_md,
        }),
        "skillcreator" => json!({
            "plan": plan,
            "workflows": ["create_new", "upgrade_existing", "import_github", "audit_validate", "organize_rename", "question"],
            "folders": folders,
        }),
        _ => Value::Null,
    };

    CapabilityInventory {
        enabled: true,
        studio,
        role,
        core_tools,
        tool_groups,
        skills,
        presets,
        resources,
        folders,
        harness_modes,
    }
}

/// Format a filtered, concise capability listing for `smart_call { action: "list" }`.
#[must_use]
pub fn format_listing(
    inv: &CapabilityInventory,
    include: &[String],
    active_tools: &[String],
) -> Value {
    if !inv.enabled {
        return json!({ "enabled": false, "studio": inv.studio });
    }
    let wants = |k: &str| include.is_empty() || include.iter().any(|x| x.eq_ignore_ascii_case(k));
    let active_set: BTreeSet<&str> = active_tools.iter().map(String::as_str).collect();
    let mut out = Map::new();
    out.insert("studio".into(), json!(inv.studio));
    out.insert("role".into(), json!(inv.role));
    if wants("tools") {
        let groups: Vec<Value> = inv
            .tool_groups
            .iter()
            .map(|g| {
                let is_active = g.always_on
                    || g.active
                    || g.tools.iter().any(|t| active_set.contains(t.as_str()));
                json!({
                    "group": g.id,
                    "active": is_active,
                    "description": g.description,
                    "tools": g.tools,
                })
            })
            .collect();
        out.insert("coreTools".into(), json!(inv.core_tools));
        out.insert("toolGroups".into(), Value::Array(groups));
    }
    if wants("skills") {
        let list: Vec<Value> = inv
            .skills
            .iter()
            .map(|s| {
                json!({
                    "id": s.id,
                    "title": s.title,
                    "use": s.use_desc,
                    "category": s.category,
                })
            })
            .collect();
        out.insert("skills".into(), Value::Array(list));
    }
    if wants("presets") && !inv.presets.is_empty() {
        let list: Vec<Value> = inv
            .presets
            .iter()
            .map(|p| json!({ "id": p.id, "title": p.title, "use": p.use_desc }))
            .collect();
        out.insert("presets".into(), Value::Array(list));
    }
    if wants("resources") && !inv.resources.is_empty() {
        out.insert("resources".into(), json!(inv.resources));
    }
    if wants("harness") {
        out.insert("harness".into(), inv.harness_modes.clone());
    }
    Value::Object(out)
}

fn is_short_tech_token(tok: &str) -> bool {
    matches!(
        tok,
        "ui" | "ux" | "3d" | "ai" | "js" | "ts" | "db" | "ci" | "cd" | "go" | "io"
    )
}

fn is_stopword(tok: &str) -> bool {
    matches!(
        tok,
        "the"
            | "and"
            | "for"
            | "with"
            | "from"
            | "this"
            | "that"
            | "into"
            | "onto"
            | "just"
            | "keep"
            | "going"
            | "continue"
            | "proceed"
            | "please"
            | "thanks"
            | "okay"
            | "yes"
            | "not"
            | "are"
            | "was"
            | "were"
            | "have"
            | "has"
            | "had"
            | "can"
            | "will"
            | "would"
            | "should"
            | "could"
            | "about"
            | "then"
            | "also"
            | "more"
            | "very"
            | "some"
            | "any"
            | "all"
            | "out"
            | "now"
    )
}

fn tokenize(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut push_tok = |tok: String| {
        if !tok.is_empty()
            && !is_stopword(&tok)
            && (tok.len() >= 3 || is_short_tech_token(&tok))
        {
            out.push(tok);
        }
    };
    for ch in text.chars() {
        if ch.is_ascii_alphanumeric() {
            cur.push(ch.to_ascii_lowercase());
        } else if !cur.is_empty() {
            push_tok(std::mem::take(&mut cur));
        }
    }
    if !cur.is_empty() {
        push_tok(cur);
    }
    out
}

fn score_skill_lexical(tokens: &[String], req_lower: &str, s: &SkillEntry) -> f64 {
    let id_low = s.id.to_ascii_lowercase();
    if id_low.len() >= 3 && contains_word(req_lower, &id_low) {
        return 10.0;
    }
    let hay = format!(
        "{} {} {} {} {}",
        id_low,
        s.title.to_ascii_lowercase(),
        s.use_desc.to_ascii_lowercase(),
        s.tags.join(" ").to_ascii_lowercase(),
        s.triggers.join(" ").to_ascii_lowercase(),
    );
    let mut hits = 0.0_f64;
    for tok in tokens {
        if contains_word(&id_low, tok) {
            hits += 2.2;
        } else if contains_word(&hay, tok) {
            hits += 1.0;
        }
    }
    hits
}

fn pick_candidates(inv: &CapabilityInventory, request: &str, supplied: &[Value], max: usize) -> Vec<SkillEntry> {
    let mut out = Vec::new();
    let mut seen = BTreeSet::new();
    for item in supplied {
        let id = s_field(item, "id");
        if id.is_empty() || !seen.insert(id.to_ascii_lowercase()) {
            continue;
        }
        if let Some(found) = inv.skills.iter().find(|s| s.id.eq_ignore_ascii_case(&id)) {
            out.push(found.clone());
        }
        if out.len() >= max {
            return out;
        }
    }
    let req_lower = request.to_ascii_lowercase();
    let tokens = tokenize(request);
    let mut ranked: Vec<(f64, &SkillEntry)> = inv
        .skills
        .iter()
        .filter(|s| !seen.contains(&s.id.to_ascii_lowercase()))
        .map(|s| (score_skill_lexical(&tokens, &req_lower, s), s))
        .filter(|(sc, _)| *sc > 0.0)
        .collect();
    ranked.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.id.cmp(&b.1.id)));
    for (_, s) in ranked {
        out.push(s.clone());
        if out.len() >= max {
            break;
        }
    }
    out
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JevStatePayload<'a> {
    studio: &'a str,
    role: &'a str,
    request: &'a str,
    workspace: &'a str,
    harness: &'a Value,
    available_tool_groups: &'a [String],
    available_presets: &'a [String],
    available_resources: &'a [String],
    available_skills: &'a [String],
}

fn fit_prefix_len(total: usize, fits: impl Fn(usize) -> bool) -> usize {
    if fits(total) {
        return total;
    }
    let mut lo = 0usize;
    let mut hi = total;
    while lo < hi {
        let mid = lo + (hi - lo).div_ceil(2);
        if fits(mid) {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    lo
}

fn serialize_jev_state(payload: &JevStatePayload<'_>) -> String {
    let render = |req: &str, pr: &[String], res: &[String], sk: &[String]| {
        serde_json::to_string(&JevStatePayload {
            studio: payload.studio,
            role: payload.role,
            request: req,
            workspace: payload.workspace,
            harness: payload.harness,
            available_tool_groups: payload.available_tool_groups,
            available_presets: pr,
            available_resources: res,
            available_skills: sk,
        })
        .unwrap_or_default()
    };

    let full = render(
        payload.request,
        payload.available_presets,
        payload.available_resources,
        payload.available_skills,
    );
    if full.chars().count() <= MAX_STATE_CHARS {
        return full;
    }

    let skill_cap = fit_prefix_len(payload.available_skills.len(), |n| {
        render(
            payload.request,
            payload.available_presets,
            payload.available_resources,
            &payload.available_skills[..n],
        )
        .chars()
        .count()
            <= MAX_STATE_CHARS
    });
    let with_skills = render(
        payload.request,
        payload.available_presets,
        payload.available_resources,
        &payload.available_skills[..skill_cap],
    );
    if with_skills.chars().count() <= MAX_STATE_CHARS {
        return with_skills;
    }

    let res_cap = fit_prefix_len(payload.available_resources.len(), |n| {
        render(
            payload.request,
            payload.available_presets,
            &payload.available_resources[..n],
            &[],
        )
        .chars()
        .count()
            <= MAX_STATE_CHARS
    });
    let with_res = render(
        payload.request,
        payload.available_presets,
        &payload.available_resources[..res_cap],
        &[],
    );
    if with_res.chars().count() <= MAX_STATE_CHARS {
        return with_res;
    }

    let preset_cap = fit_prefix_len(payload.available_presets.len(), |n| {
        render(payload.request, &payload.available_presets[..n], &[], &[])
            .chars()
            .count()
            <= MAX_STATE_CHARS
    });
    let with_presets = render(payload.request, &payload.available_presets[..preset_cap], &[], &[]);
    if with_presets.chars().count() <= MAX_STATE_CHARS {
        return with_presets;
    }

    let shorter_req = clip(payload.request, 800);
    render(&shorter_req, &payload.available_presets[..preset_cap], &[], &[])
}

/// Build the `TypeSafe` Jev `/v1/systemone` request (`state`, `questions`, `candidateMap`).
#[must_use]
#[allow(clippy::too_many_lines)]
pub fn build_jev_request(params: &Value) -> Value {
    let inv: CapabilityInventory = serde_json::from_value(
        params.get("inventory").cloned().unwrap_or_else(|| json!({})),
    )
    .unwrap_or_else(|_| build_inventory(params));

    if !inv.enabled {
        return json!({ "enabled": false });
    }
    let request = clip(&s_field(params, "request"), 2400);
    let workspace_hint = clip(&s_field(params, "workspaceHint"), 300);
    let scope_hints = params.get("scopeHints").cloned().unwrap_or_else(|| json!({}));
    let supplied_cands = params
        .get("candidateSkills")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let candidates = pick_candidates(&inv, &request, supplied_cands, 8);

    // Compact inventory state with candidates first so budget trimming never drops relevant skills or request.
    let mut seen_skill_ids = BTreeSet::new();
    let mut skill_lines: Vec<String> = Vec::with_capacity(120);
    for s in candidates.iter().chain(inv.skills.iter()) {
        if skill_lines.len() >= 120 {
            break;
        }
        if seen_skill_ids.insert(s.id.to_ascii_lowercase()) {
            skill_lines.push(format!("{}: {}", s.id, clip(&s.use_desc, 70)));
        }
    }
    let group_lines: Vec<String> = inv
        .tool_groups
        .iter()
        .map(|g| format!("{} ({}): {}", g.id, g.tools.join(", "), clip(&g.description, 90)))
        .collect();
    let preset_lines: Vec<String> = inv
        .presets
        .iter()
        .map(|p| format!("{}: {}", p.id, clip(&p.use_desc, 80)))
        .collect();
    let resource_lines: Vec<String> = inv
        .resources
        .iter()
        .take(70)
        .map(|r| format!("{}: {}", r.id, clip(&r.label, 60)))
        .collect();

    let state_str = serialize_jev_state(&JevStatePayload {
        studio: &inv.studio,
        role: &inv.role,
        request: &request,
        workspace: &workspace_hint,
        harness: &inv.harness_modes,
        available_tool_groups: &group_lines,
        available_presets: &preset_lines,
        available_resources: &resource_lines,
        available_skills: &skill_lines,
    });

    let mut questions: Vec<Value> = Vec::new();

    // 1. Gated tool groups (noul questions)
    for g in &inv.tool_groups {
        if questions.len() >= MAX_JEV_QUESTIONS {
            break;
        }
        questions.push(json!({
            "name": g.question_name,
            "type": "noul",
            "instructions": format!("Does the user request require the '{}' tool group ({})?", g.id, clip(&g.description, 140)),
        }));
    }

    // 2. Studio-specific harness decisions (keeping room for primary_skill + candidates)
    let reserve_for_skills = 1 + candidates.len().min(8);
    let room_for_harness = MAX_JEV_QUESTIONS.saturating_sub(questions.len() + reserve_for_skills);
    let solo = inv
        .harness_modes
        .get("solo")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let plan = inv
        .harness_modes
        .get("plan")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    if inv.studio == "base" && inv.role == "main" && !solo && !plan && room_for_harness >= 1 {
        questions.push(json!({
            "name": "execution_tier",
            "type": "choice",
            "instructions": "Which execution tier best matches this request?",
            "options": ["direct_reply", "focused_solo", "batch_portions", "parallel_team"],
            "descriptions": {
                "direct_reply": "Answerable directly in reply without editing files or spawning agents.",
                "focused_solo": "Small targeted change, fix, or single-area command finishable alone.",
                "batch_portions": "Uniform repeated work across N existing items (caption, tag, translate, extract).",
                "parallel_team": "Multi-part build or deep investigation benefiting from parallel managers/workers."
            }
        }));
        if questions.len() + reserve_for_skills < MAX_JEV_QUESTIONS && !inv.presets.is_empty() {
            let mut opts: Vec<String> = inv.presets.iter().take(60).map(|p| p.id.clone()).collect();
            if !opts.iter().any(|o| o == "none") {
                opts.push("none".to_string());
            }
            if opts.len() >= 2 {
                questions.push(json!({
                    "name": "primary_preset",
                    "type": "choice",
                    "instructions": "Which manager preset from availablePresets is most relevant, or none?",
                    "options": opts,
                }));
            }
        }
    } else if inv.studio == "design" {
        let mut add_res_choice = |qname: &str, kind: &str, instr: &str| {
            if questions.len() + reserve_for_skills >= MAX_JEV_QUESTIONS {
                return;
            }
            let mut opts: Vec<String> = inv
                .resources
                .iter()
                .filter(|r| r.kind == kind)
                .take(80)
                .map(|r| r.id.clone())
                .collect();
            if opts.is_empty() {
                return;
            }
            if !opts.iter().any(|o| o == "none") {
                opts.push("none".to_string());
            }
            if opts.len() >= 2 {
                questions.push(json!({
                    "name": qname,
                    "type": "choice",
                    "instructions": instr,
                    "options": opts,
                }));
            }
        };
        add_res_choice(
            "brand_ref",
            "brand",
            "Which brand DESIGN.md reference matches the request best, or none?",
        );
        add_res_choice(
            "scaffold_kind",
            "scaffold",
            "Which starter scaffold matches the requested deliverable best, or none?",
        );
        add_res_choice(
            "pattern_ref",
            "pattern",
            "Which JSX pattern snippet matches the requested layout/component, or none?",
        );
    } else if inv.studio == "skillcreator" && room_for_harness >= 1 {
        questions.push(json!({
            "name": "workflow_kind",
            "type": "choice",
            "instructions": "Which Skillcreator workflow best fits this request?",
            "options": [
                "create_new",
                "upgrade_existing",
                "import_github",
                "audit_validate",
                "organize_rename",
                "question"
            ],
        }));
        if questions.len() + reserve_for_skills < MAX_JEV_QUESTIONS && !inv.folders.is_empty() {
            let mut opts: Vec<String> = inv.folders.iter().take(60).cloned().collect();
            if !opts.iter().any(|o| o == "new_domain") {
                opts.push("new_domain".to_string());
            }
            if opts.len() >= 2 {
                questions.push(json!({
                    "name": "target_folder",
                    "type": "choice",
                    "instructions": "Which existing skill folder best fits the topic, or new_domain?",
                    "options": opts,
                }));
            }
        }
    }

    // 3. Primary skill Choice over all listed skills (candidate IDs prioritized first up to 250)
    if questions.len() < MAX_JEV_QUESTIONS && !inv.skills.is_empty() {
        let mut opts: Vec<String> = Vec::new();
        let mut seen = BTreeSet::new();
        for c in &candidates {
            if seen.insert(c.id.clone()) {
                opts.push(c.id.clone());
            }
        }
        for s in &inv.skills {
            if opts.len() >= 250 {
                break;
            }
            if seen.insert(s.id.clone()) {
                opts.push(s.id.clone());
            }
        }
        if !seen.contains("none") {
            opts.push("none".to_string());
        }
        if opts.len() >= 2 {
            questions.push(json!({
                "name": "primary_skill",
                "type": "choice",
                "instructions": "Which listed skill from availableSkills best helps with the request, or none?",
                "options": opts,
            }));
        }
    }

    // 4. Individual noul questions for top candidates so multi-skill tasks load multiple skills cleanly
    let mut cand_map: Vec<Value> = Vec::new();
    for (idx, c) in candidates.iter().enumerate() {
        if questions.len() >= MAX_JEV_QUESTIONS {
            break;
        }
        let qname = format!("cand_skill_{idx}");
        questions.push(json!({
            "name": qname,
            "type": "noul",
            "instructions": format!("Should skill '{}' ({}) be loaded for this request?", c.id, clip(&c.use_desc, 120)),
        }));
        cand_map.push(json!({
            "question": qname,
            "id": c.id,
            "title": c.title,
            "use": c.use_desc,
        }));
    }

    let _ = scope_hints;
    json!({
        "enabled": true,
        "state": state_str,
        "questions": questions,
        "candidateMap": cand_map,
    })
}

fn scope_unlocked_groups(studio: &str, scope_hints: &Value) -> BTreeSet<String> {
    let mut set = BTreeSet::new();
    let flag = |k: &str| scope_hints.get(k).and_then(Value::as_bool) == Some(true);
    match studio {
        "base" => {
            for k in ["web", "browser", "design", "skills", "plugins", "managers", "portions", "decision"] {
                if flag(k) {
                    set.insert(k.to_string());
                }
            }
        }
        "design" => {
            for k in ["shell", "web", "design_lib", "scaffold", "tweaks", "ui_kit", "export"] {
                if flag(k) {
                    set.insert(k.to_string());
                }
            }
            if flag("design") {
                set.insert("design_lib".to_string());
            }
            if flag("fonts") || flag("video") {
                set.insert("scaffold".to_string());
            }
        }
        "skillcreator" => {
            for k in ["research", "github_import", "manage"] {
                if flag(k) {
                    set.insert(k.to_string());
                }
            }
        }
        _ => {}
    }
    set
}

fn noul_prob(ans: Option<&Value>) -> Option<f64> {
    ans?.get("noul").and_then(Value::as_f64)
}

fn choice_val(ans: Option<&Value>) -> Option<(String, f64)> {
    let obj = ans?;
    let ch = obj.get("choice").and_then(Value::as_str)?.trim().to_string();
    let p = obj
        .get("probabilities")
        .and_then(|m| m.get(&ch))
        .and_then(Value::as_f64)
        .unwrap_or(1.0);
    Some((ch, p))
}

fn tools_for_groups(inv: &CapabilityInventory, unlocked_groups: &BTreeSet<String>) -> Vec<String> {
    let mut tools = BTreeSet::new();
    for g in &inv.tool_groups {
        if g.always_on || unlocked_groups.contains(&g.id) {
            for t in &g.tools {
                tools.insert(t.clone());
            }
        }
    }
    tools.into_iter().collect()
}

/// Decode `TypeSafe` Jev `/v1/systemone` answers into a canonical `RoutePlan`.
#[must_use]
#[allow(clippy::too_many_lines)]
pub fn decode_jev_route(params: &Value) -> RoutePlan {
    let inv: CapabilityInventory = serde_json::from_value(
        params.get("inventory").cloned().unwrap_or_else(|| json!({})),
    )
    .unwrap_or_else(|_| build_inventory(params));
    if !inv.enabled {
        return RoutePlan::default();
    }
    let answers = params
        .get("answers")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let scope_hints = params.get("scopeHints").cloned().unwrap_or_else(|| json!({}));
    let latency_ms = params.get("latencyMs").and_then(Value::as_u64).unwrap_or(0);
    let cand_map = params
        .get("candidateMap")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);

    let mut unlocked_groups = scope_unlocked_groups(&inv.studio, &scope_hints);
    for g in &inv.tool_groups {
        if let Some(p) = noul_prob(answers.get(&g.question_name))
            && p >= 0.60
        {
            unlocked_groups.insert(g.id.clone());
        }
    }

    let mut selected_map: BTreeMap<String, SelectedSkill> = BTreeMap::new();
    let mut suggested_map: BTreeMap<String, SelectedSkill> = BTreeMap::new();

    for c in cand_map {
        let qname = s_field(c, "question");
        let id = s_field(c, "id");
        if qname.is_empty() || id.is_empty() {
            continue;
        }
        if let Some(p) = noul_prob(answers.get(&qname)) {
            let entry = SelectedSkill {
                id: id.clone(),
                title: s_field(c, "title"),
                use_desc: s_field(c, "use"),
                score: p,
                source: "jev-cand".to_string(),
            };
            if p >= 0.65 {
                selected_map.insert(id, entry);
            } else if p >= 0.35 {
                suggested_map.insert(id, entry);
            }
        }
    }

    if let Some(prim) = answers.get("primary_skill") {
        if let Some((ch, p)) = choice_val(Some(prim))
            && ch != "none"
            && let Some(sk) = inv.skills.iter().find(|s| s.id == ch)
        {
            let entry = SelectedSkill {
                id: sk.id.clone(),
                title: sk.title.clone(),
                use_desc: sk.use_desc.clone(),
                score: p,
                source: "jev-primary".to_string(),
            };
            if p >= 0.45 {
                selected_map.entry(sk.id.clone()).or_insert(entry);
            } else if p >= 0.15 && !selected_map.contains_key(&sk.id) {
                suggested_map.entry(sk.id.clone()).or_insert(entry);
            }
        }
        if let Some(probs) = prim.get("probabilities").and_then(Value::as_object) {
            let mut pairs: Vec<(&String, f64)> = probs
                .iter()
                .filter(|(k, _)| *k != "none")
                .map(|(k, v)| (k, v.as_f64().unwrap_or(0.0)))
                .collect();
            pairs.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(b.0)));
            for (k, p) in pairs {
                if let Some(sk) = inv.skills.iter().find(|s| s.id == *k) {
                    let entry = SelectedSkill {
                        id: sk.id.clone(),
                        title: sk.title.clone(),
                        use_desc: sk.use_desc.clone(),
                        score: p,
                        source: "jev-prob".to_string(),
                    };
                    if p >= 0.25 && selected_map.len() < 3 && !selected_map.contains_key(k) {
                        suggested_map.remove(k);
                        selected_map.insert(k.clone(), entry);
                    } else if p >= 0.15
                        && !selected_map.contains_key(k)
                        && suggested_map.len() < 4
                    {
                        suggested_map.entry(k.clone()).or_insert(entry);
                    }
                }
            }
        }
    }

    let mut selected_skills: Vec<SelectedSkill> = selected_map.into_values().collect();
    selected_skills.sort_by(|a, b| b.score.total_cmp(&a.score).then_with(|| a.id.cmp(&b.id)));
    selected_skills.truncate(3);

    let mut suggested_skills: Vec<SelectedSkill> = suggested_map
        .into_values()
        .filter(|s| !selected_skills.iter().any(|sel| sel.id == s.id))
        .collect();
    suggested_skills.sort_by(|a, b| b.score.total_cmp(&a.score).then_with(|| a.id.cmp(&b.id)));
    suggested_skills.truncate(4);

    let execution_tier = choice_val(answers.get("execution_tier")).map(|(c, _)| c);
    let workflow_kind = choice_val(answers.get("workflow_kind")).map(|(c, _)| c);
    let target_folder = choice_val(answers.get("target_folder"))
        .and_then(|(c, p)| (c != "new_domain" && p >= 0.35).then_some(c));

    let mut selected_presets = Vec::new();
    if let Some((ch, p)) = choice_val(answers.get("primary_preset"))
        && ch != "none"
        && p >= 0.40
    {
        selected_presets.push(ch);
    }

    let mut selected_resources = Vec::new();
    for key in ["brand_ref", "scaffold_kind", "pattern_ref"] {
        if let Some((ch, p)) = choice_val(answers.get(key))
            && ch != "none"
            && p >= 0.40
            && !selected_resources.contains(&ch)
        {
            selected_resources.push(ch);
        }
    }

    let unlocked_tools = tools_for_groups(&inv, &unlocked_groups);
    RoutePlan {
        enabled: true,
        source: "jev".to_string(),
        studio: inv.studio,
        role: inv.role,
        latency_ms,
        unlocked_groups: unlocked_groups.into_iter().collect(),
        unlocked_tools,
        selected_skills,
        suggested_skills,
        selected_presets,
        selected_resources,
        execution_tier,
        workflow_kind,
        target_folder,
    }
}

/// Deterministic offline route fallback when `TypeSafe` Jev is disconnected, disabled, or times out.
#[must_use]
#[allow(clippy::too_many_lines)]
pub fn route_offline(params: &Value) -> RoutePlan {
    let inv: CapabilityInventory = serde_json::from_value(
        params.get("inventory").cloned().unwrap_or_else(|| json!({})),
    )
    .unwrap_or_else(|_| build_inventory(params));
    if !inv.enabled {
        return RoutePlan::default();
    }
    let request = s_field(params, "request");
    let req_lower = request.to_ascii_lowercase();
    let tokens = tokenize(&request);
    let scope_hints = params.get("scopeHints").cloned().unwrap_or_else(|| json!({}));
    let supplied_cands = params
        .get("candidateSkills")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);

    let mut unlocked_groups = scope_unlocked_groups(&inv.studio, &scope_hints);

    // Lexical fallback triggers for tool groups across the 3 studios
    for g in &inv.tool_groups {
        let matched = match (inv.studio.as_str(), g.id.as_str()) {
            ("base", "web") => contains_any(&req_lower, &["html", "css", "web", "page", "ui", "landing", "dashboard", "component", "layout", "contrast", "audit", "dom", "frontend", "react", "svg", "slide", "chart"]),
            ("base", "browser") => contains_any(&req_lower, &["browser", "http://", "https://", "localhost", "navigate", "click", "scrape", "screenshot", "login", "form", "dom"]),
            ("base", "design") => contains_any(&req_lower, &["design system", "design.md", "brand", "palette", "slide deck", "typography"]),
            ("base", "skills") => contains_any(&req_lower, &["save skill", "skill_save", "create skill", "make a skill", "skill.md"]),
            ("base", "plugins") => contains_any(&req_lower, &["plugin", "mcp", "/plugin"]),
            ("base", "managers") => contains_any(&req_lower, &["manager", "preset", "team roster"]),
            ("base", "portions") => contains_any(&req_lower, &["each file", "every file", "batch", "bulk", "dataset", "portion", "caption all", "tag all"]),
            ("design", "export") => contains_any(&req_lower, &["export", "pdf", "png", "zip", "download"]),
            ("design", "scaffold") => contains_any(&req_lower, &["scaffold", "starter", "frame", "iphone", "macos", "android", "slide-16-9"]),
            ("design", "tweaks") => contains_any(&req_lower, &["tweak", "editmode", "slider", "controls"]),
            ("design", "ui_kit") => contains_any(&req_lower, &["ui kit", "ui_kit", "decompose", "component library"]),
            ("design", "shell") => contains_any(&req_lower, &["shell", "npm", "command", "build", "run ", "test", "install"]),
            ("design", "web") => contains_any(&req_lower, &["http://", "https://", "search", "scrape", "fetch", "inspire", "reference image"]),
            ("skillcreator", "research") => contains_any(&req_lower, &["create", "build", "make", "new skill", "upgrade", "improve", "research", "github", "docs"]),
            ("skillcreator", "github_import") => contains_any(&req_lower, &["github.com/", "import", "raw.githubusercontent"]),
            ("skillcreator", "manage") => contains_any(&req_lower, &["rename", "delete", "remove", "move "]),
            _ => false,
        };
        if matched {
            unlocked_groups.insert(g.id.clone());
        }
    }

    // Score skills from supplied smart-search hits + lexical matching
    let mut scored: Vec<(f64, &SkillEntry)> = Vec::new();
    let mut seen_ids = BTreeSet::new();
    for item in supplied_cands {
        let id = s_field(item, "id");
        if id.is_empty() || !seen_ids.insert(id.to_ascii_lowercase()) {
            continue;
        }
        if let Some(sk) = inv.skills.iter().find(|s| s.id.eq_ignore_ascii_case(&id)) {
            let sup_score = item.get("score").and_then(Value::as_f64).unwrap_or(0.0);
            let exact = item.get("exact").and_then(Value::as_bool) == Some(true);
            let norm = if exact {
                0.95
            } else if sup_score > 0.0 {
                (sup_score / 25.0).clamp(0.45, 0.92)
            } else {
                0.70
            };
            scored.push((norm, sk));
        }
    }
    for s in &inv.skills {
        if !seen_ids.contains(&s.id.to_ascii_lowercase()) {
            let lex = score_skill_lexical(&tokens, &req_lower, s);
            if lex >= 2.0 {
                scored.push(((lex / 8.0).clamp(0.40, 0.90), s));
            }
        }
    }
    scored.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.id.cmp(&b.1.id)));

    let mut selected_skills = Vec::new();
    let mut suggested_skills = Vec::new();
    for (sc, sk) in scored {
        let item = SelectedSkill {
            id: sk.id.clone(),
            title: sk.title.clone(),
            use_desc: sk.use_desc.clone(),
            score: sc,
            source: "offline".to_string(),
        };
        if sc >= 0.60 && selected_skills.len() < 3 {
            selected_skills.push(item);
        } else if suggested_skills.len() < 4 {
            suggested_skills.push(item);
        }
    }

    let mut selected_resources = Vec::new();
    for r in &inv.resources {
        let short = r.id.split(':').next_back().unwrap_or(&r.id).to_ascii_lowercase();
        if (req_lower.contains(&r.id.to_ascii_lowercase())
            || (short.len() >= 4 && contains_word(&req_lower, &short)))
            && !selected_resources.contains(&r.id)
        {
            selected_resources.push(r.id.clone());
            if selected_resources.len() >= 3 {
                break;
            }
        }
    }

    let mut selected_presets = Vec::new();
    if inv.studio == "base" {
        for p in &inv.presets {
            if contains_word(&req_lower, &p.id.to_ascii_lowercase()) {
                selected_presets.push(p.id.clone());
                if selected_presets.len() >= 2 {
                    break;
                }
            }
        }
    }

    let workflow_kind = if inv.studio == "skillcreator" {
        Some(
            if contains_any(&req_lower, &["github.com/", "import"]) {
                "import_github"
            } else if contains_any(&req_lower, &["validate", "audit", "score", "check"]) {
                "audit_validate"
            } else if contains_any(&req_lower, &["rename", "delete"]) {
                "organize_rename"
            } else if contains_any(&req_lower, &["upgrade", "improve", "update", "expand"]) {
                "upgrade_existing"
            } else if contains_any(&req_lower, &["create", "make", "new", "build", "write"]) {
                "create_new"
            } else {
                "question"
            }
            .to_string(),
        )
    } else {
        None
    };

    let execution_tier = if inv.studio == "base"
        && inv.role == "main"
        && !inv.harness_modes.get("solo").and_then(Value::as_bool).unwrap_or(false)
        && !inv.harness_modes.get("plan").and_then(Value::as_bool).unwrap_or(false)
    {
        if unlocked_groups.contains("portions") {
            Some("batch_portions".to_string())
        } else {
            None
        }
    } else {
        None
    };

    let unlocked_tools = tools_for_groups(&inv, &unlocked_groups);
    RoutePlan {
        enabled: true,
        source: "offline".to_string(),
        studio: inv.studio,
        role: inv.role,
        latency_ms: 0,
        unlocked_groups: unlocked_groups.into_iter().collect(),
        unlocked_tools,
        selected_skills,
        suggested_skills,
        selected_presets,
        selected_resources,
        execution_tier,
        workflow_kind,
        target_folder: None,
    }
}

fn contains_any(hay: &str, needles: &[&str]) -> bool {
    needles.iter().any(|n| hay.contains(n))
}

fn contains_word(hay: &str, word: &str) -> bool {
    if word.is_empty() {
        return false;
    }
    let Some(idx) = hay.find(word) else {
        return false;
    };
    let before_ok = idx == 0
        || !hay[..idx]
            .chars()
            .next_back()
            .is_some_and(char::is_alphanumeric);
    let end = idx + word.len();
    let after_ok = end >= hay.len()
        || !hay[end..]
            .chars()
            .next()
            .is_some_and(char::is_alphanumeric);
    before_ok && after_ok
}

/// Resolve requested tool names or group IDs into canonical unlocked groups + tool names.
#[must_use]
pub fn resolve_unlocks(studio: &str, role: &str, requested: &[String]) -> Value {
    let inv = build_inventory(&json!({ "studio": studio, "role": role, "hasDecision": true }));
    let mut groups = BTreeSet::new();
    let mut tools = BTreeSet::new();
    let mut unknown = Vec::new();
    for raw in requested {
        let req = raw.trim();
        if req.is_empty() {
            continue;
        }
        let low = req.to_ascii_lowercase();
        let mut matched = false;
        for g in &inv.tool_groups {
            if g.id.eq_ignore_ascii_case(&low) {
                groups.insert(g.id.clone());
                for t in &g.tools {
                    tools.insert(t.clone());
                }
                matched = true;
            } else if g.tools.iter().any(|t| t.eq_ignore_ascii_case(&low)) {
                groups.insert(g.id.clone());
                tools.insert(low.clone());
                if low == "page_check" || low == "page_audit" {
                    tools.insert("page_check".to_string());
                    tools.insert("page_audit".to_string());
                }
                if low.starts_with("browser_") {
                    for bt in &g.tools {
                        tools.insert(bt.clone());
                    }
                }
                matched = true;
            }
        }
        if !matched && !inv.core_tools.iter().any(|t| t.eq_ignore_ascii_case(&low)) {
            unknown.push(req.to_string());
        }
    }
    json!({
        "unlockedGroups": groups.into_iter().collect::<Vec<_>>(),
        "unlockedTools": tools.into_iter().collect::<Vec<_>>(),
        "unknown": unknown,
    })
}

/// Format a compact `[Zenith Jev Route]` context block injected into the turn user message or subagent brief.
#[must_use]
pub fn format_route_note(params: &Value) -> String {
    let plan: RoutePlan = serde_json::from_value(
        params.get("plan").cloned().unwrap_or_else(|| json!({})),
    )
    .unwrap_or_default();
    if !plan.enabled {
        return String::new();
    }
    let loaded = params
        .get("loadedSkills")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let has_payload = !plan.unlocked_groups.is_empty()
        || !plan.selected_presets.is_empty()
        || !plan.selected_resources.is_empty()
        || !loaded.is_empty()
        || !plan.suggested_skills.is_empty()
        || plan.execution_tier.is_some()
        || plan.workflow_kind.is_some()
        || plan.target_folder.is_some();
    if plan.source == "offline" && !has_payload {
        return String::new();
    }

    let mut lines: Vec<String> = Vec::new();
    let mut meta = vec![format!("source={}", plan.source), format!("studio={}", plan.studio)];
    if plan.latency_ms > 0 {
        meta.push(format!("{}ms", plan.latency_ms));
    }
    if let Some(ref tier) = plan.execution_tier {
        meta.push(format!("tier={tier}"));
    }
    if let Some(ref wf) = plan.workflow_kind {
        meta.push(format!("workflow={wf}"));
    }
    if let Some(ref folder) = plan.target_folder {
        meta.push(format!("folder={folder}"));
    }
    lines.push(format!("[Zenith Jev Route · {}]", meta.join(" · ")));

    if !plan.unlocked_groups.is_empty() {
        lines.push(format!(
            "Unlocked tool groups: {} ({})",
            plan.unlocked_groups.join(", "),
            plan.unlocked_tools.join(", ")
        ));
    }
    if !plan.selected_presets.is_empty() {
        lines.push(format!("Recommended presets: {}", plan.selected_presets.join(", ")));
    }
    if !plan.selected_resources.is_empty() {
        lines.push(format!("Matched resources: {}", plan.selected_resources.join(", ")));
    }

    let mut budget = MAX_TOTAL_ROUTE_CHARS;
    if !loaded.is_empty() {
        lines.push("Pre-loaded skills (already active — do not re-fetch with get_skill/skill):".to_string());
        for sk in loaded.iter().take(3) {
            let id = s_field(sk, "id");
            let title = s_field(sk, "title");
            let body = sk.get("body").and_then(Value::as_str).unwrap_or("").trim();
            if id.is_empty() || body.is_empty() || budget < 200 {
                continue;
            }
            let take_cap = MAX_INLINE_SKILL_CHARS.min(budget);
            let clipped = clip(body, take_cap);
            budget = budget.saturating_sub(clipped.chars().count());
            let mut block = String::new();
            let _ = writeln!(block, "### Skill: {title} ({id})\n{clipped}");
            lines.push(block.trim_end().to_string());
        }
    }

    if !plan.suggested_skills.is_empty() {
        let sugs: Vec<String> = plan
            .suggested_skills
            .iter()
            .map(|s| format!("{} ({})", s.id, clip(&s.use_desc, 70)))
            .collect();
        lines.push(format!("Other relevant skills: {}", sugs.join("; ")));
    }

    let fallback_tool = if plan.studio == "design" { "skill" } else { "get_skill" };
    lines.push(format!(
        "Need more skills, tools, or studio resources? Call smart_call {{ intent }} (or {fallback_tool} directly)."
    ));

    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn active_studios_exclude_trader_content_automation() {
        assert!(is_active_studio("base"));
        assert!(is_active_studio("design"));
        assert!(is_active_studio("skillcreator"));
        assert!(!is_active_studio("trader"));
        assert!(!is_active_studio("content"));
        assert!(!is_active_studio("automation"));
    }

    #[test]
    fn jev_request_respects_32_question_cap_and_valid_names() {
        let skills: Vec<Value> = (0..30)
            .map(|i| json!({ "id": format!("skill-{i}"), "title": format!("Skill {i}"), "use": "Use when testing." }))
            .collect();
        let inv = build_inventory(&json!({
            "studio": "base",
            "role": "main",
            "hasDecision": true,
            "skills": skills,
            "presets": [{ "id": "backend", "title": "Backend", "use": "Backend work." }],
        }));
        let req = build_jev_request(&json!({
            "inventory": inv,
            "request": "Build an API endpoint and check the landing page",
        }));
        let qs = req["questions"].as_array().expect("questions array");
        assert!(!qs.is_empty() && qs.len() <= 32);
        assert!(req["state"].as_str().unwrap_or("").contains("availableSkills"));
    }

    #[test]
    fn decode_and_offline_preserve_contract_and_fallback() {
        let inv = build_inventory(&json!({
            "studio": "design",
            "role": "main",
            "skills": [{ "id": "pitch-deck", "title": "Pitch Deck", "use": "Use when building slides." }],
            "resources": [{ "id": "brand:linear", "kind": "brand", "label": "Linear" }],
        }));
        let decoded = decode_jev_route(&json!({
            "inventory": inv,
            "candidateMap": [{ "question": "cand_skill_0", "id": "pitch-deck", "title": "Pitch Deck", "use": "Use when building slides." }],
            "answers": {
                "need_export": { "type": "noul", "noul": 0.91 },
                "cand_skill_0": { "type": "noul", "noul": 0.88 },
                "brand_ref": { "type": "choice", "choice": "brand:linear", "probabilities": { "brand:linear": 0.82 } }
            },
            "latencyMs": 145
        }));
        assert_eq!(decoded.source, "jev");
        assert!(decoded.unlocked_groups.contains(&"export".to_string()));
        assert!(decoded.unlocked_tools.contains(&"export_artifact".to_string()));
        assert_eq!(decoded.selected_skills[0].id, "pitch-deck");
        assert_eq!(decoded.selected_resources, vec!["brand:linear"]);

        let offline = route_offline(&json!({
            "inventory": inv,
            "request": "Export my Linear pitch deck as PDF",
        }));
        assert_eq!(offline.source, "offline");
        assert!(offline.unlocked_groups.contains(&"export".to_string()));
    }

    #[test]
    fn jev_state_stays_valid_json_and_preserves_request_with_large_catalog() {
        let long_desc = "Use this verbose skill description when testing budget fitting across a huge catalog of skills.";
        let skills: Vec<Value> = (0..150)
            .map(|i| json!({ "id": format!("verbose-skill-{i:03}"), "title": format!("Verbose Skill {i}"), "use": long_desc }))
            .collect();
        let presets: Vec<Value> = (0..20)
            .map(|i| json!({ "id": format!("preset-{i:02}"), "title": format!("Preset {i}"), "use": "General purpose preset." }))
            .collect();
        let inv = build_inventory(&json!({
            "studio": "base",
            "role": "manager",
            "hasDecision": true,
            "skills": skills,
            "presets": presets,
        }));
        let request_text = "Review helper utilities in plain text";
        let req = build_jev_request(&json!({
            "inventory": inv,
            "request": request_text,
        }));
        let state = req["state"].as_str().expect("state string");
        assert!(state.chars().count() <= MAX_STATE_CHARS);
        let parsed: Value = serde_json::from_str(state).expect("state must stay valid JSON");
        assert_eq!(parsed["request"].as_str(), Some(request_text));
        assert!(
            parsed["availableToolGroups"]
                .as_array()
                .is_some_and(|a| !a.is_empty())
        );
        assert!(
            parsed["availableSkills"]
                .as_array()
                .is_some_and(|a| !a.is_empty())
        );
    }

    #[test]
    fn format_route_note_skips_empty_offline_and_renders_routed() {
        let inv = build_inventory(&json!({
            "studio": "base",
            "role": "main",
            "hasDecision": false,
            "skills": [],
            "presets": [],
        }));
        let plain_off = route_offline(&json!({
            "inventory": inv,
            "request": "keep going",
        }));
        let empty_note = format_route_note(&json!({ "plan": plain_off, "loadedSkills": [] }));
        assert_eq!(empty_note, "");

        let jev_empty = RoutePlan {
            enabled: true,
            source: "jev".to_string(),
            studio: "base".to_string(),
            ..RoutePlan::default()
        };
        let jev_note = format_route_note(&json!({ "plan": jev_empty, "loadedSkills": [] }));
        assert!(jev_note.contains("[Zenith Jev Route"));
    }

    #[test]
    fn offline_routing_skips_stopwords_and_substrings_while_matching_real_domains() {
        let inv = build_inventory(&json!({
            "studio": "base",
            "role": "main",
            "hasDecision": false,
            "skills": [
                { "id": "brain-keep", "title": "Keep the brain useful", "use": "When to read and write the brain" },
                { "id": "docs-and-tooling", "title": "Docs and tooling", "use": "Repo docs and tooling hygiene" },
                { "id": "safe-refactoring", "title": "Safe refactoring", "use": "Refactor legacy modules safely" },
                { "id": "skill-creator", "title": "Skill Creator", "use": "Create or edit agent skills" },
            ],
            "presets": [],
        }));
        for q in ["keep going", "switch to Agent"] {
            let plan = route_offline(&json!({ "inventory": inv, "request": q }));
            assert!(plan.selected_skills.is_empty(), "unexpected selected for {q}");
            assert!(plan.suggested_skills.is_empty(), "unexpected suggested for {q}");
            assert_eq!(format_route_note(&json!({ "plan": plan, "loadedSkills": [] })), "");
        }
        let domain_plan = route_offline(&json!({
            "inventory": inv,
            "request": "Perform safe refactoring on legacy tooling",
        }));
        assert!(
            domain_plan
                .selected_skills
                .iter()
                .chain(domain_plan.suggested_skills.iter())
                .any(|s| s.id == "safe-refactoring"),
            "expected safe-refactoring match"
        );
    }
}
