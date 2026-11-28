//! Runtime skill governance: active-skill rule extraction, pre-completion
//! verification, `skill-judge` quality scoring, and the observation-to-proposal
//! self-improvement loop (adapted from `one-skill-to-rule-them-all` and
//! `softaworks/agent-toolkit`).

use crate::library::{self, parse_frontmatter, validate_skill, write_skill_file};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::{SystemTime, UNIX_EPOCH};

static PLACEHOLDER_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(\[(?:paste|insert|your|add|enter|replace)\b[^\]]{0,60}\]|\{[a-z_][a-z0-9_ -]{1,32}\}|<(?:your|paste|insert)[^>]{1,40}>)")
        .expect("placeholder re")
});

static CORRECTION_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:no,\s*(?:don't|do not|never|stop)|don't\s+(?:do|use|add|include|put|write)|do\s+not\s+(?:do|use|add|include)|instead\s+of|you\s+forgot|stop\s+(?:doing|using|adding)|always\s+(?:use|include|check|run)|never\s+(?:use|do|include|add)|next\s+time\b|remember\s+to\b|that's\s+wrong|wrong\s+(?:format|approach|way|tool))\b")
        .expect("correction re")
});

static GENERIC_FILLER_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:write clean code|follow best practices|handle errors properly|make sure it works|what is [a-z0-9 ]+\?|step 1:\s*open (?:the )?file)")
        .expect("filler re")
});

static EXPERT_SIGNAL_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:\b(?:NEVER|MUST|ALWAYS|AVOID|Do not use for)\b|```|\|[-\s:]+\||references/[A-Za-z0-9._/-]+|scripts/[A-Za-z0-9._/-]+)")
        .expect("expert signal re")
});

static RESOURCE_REF_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"`((?:references|scripts|assets)/[A-Za-z0-9._/-]+)`").expect("resource ref re")
});

/// Compact runtime record of a skill activated during an agent turn.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveSkillRecord {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub rules: Vec<String>,
    #[serde(default)]
    pub resources: Vec<String>,
    #[serde(default)]
    pub forbid_placeholders: bool,
    #[serde(default)]
    pub require_verification: bool,
}

/// A deterministic violation caught by the pre-completion skill check.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillViolation {
    pub skill_id: String,
    pub rule: String,
    pub evidence: String,
}

/// Result of the lightweight pre-completion check against active skills.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillAuditResult {
    pub passed: bool,
    pub checked_skills: Vec<String>,
    pub violations: Vec<SkillViolation>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nudge: Option<String>,
}

/// Multi-dimensional `skill-judge` quality score (120 points total).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillJudgeScore {
    pub knowledge_delta: i32,
    pub progressive_disclosure: i32,
    pub trigger_precision: i32,
    pub total: i32,
    pub max_total: i32,
    pub grade: String,
    pub notes: Vec<String>,
}

/// Extract imperative rules and enforcement flags from a loaded skill body.
pub fn extract_skill_rules(
    id: &str,
    title: &str,
    body: &str,
    frontmatter_rules: &[String],
) -> ActiveSkillRecord {
    let mut rules: Vec<String> = Vec::new();
    let mut seen: BTreeSet<String> = BTreeSet::new();

    let mut push_rule = |raw: &str| {
        let cleaned = raw.trim().trim_start_matches(['-', '*', ' ']).trim();
        let cleaned = cleaned
            .strip_prefix("[ ] ")
            .or_else(|| cleaned.strip_prefix("[x] "))
            .unwrap_or(cleaned)
            .trim();
        if cleaned.len() < 8 || rules.len() >= 6 {
            return;
        }
        let key = cleaned.to_ascii_lowercase();
        if seen.insert(key) {
            rules.push(cleaned.chars().take(180).collect());
        }
    };

    for r in frontmatter_rules {
        push_rule(r);
    }

    let mut in_rule_section = false;
    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("## ") || trimmed.starts_with("### ") {
            let low = trimmed.to_ascii_lowercase();
            in_rule_section = low.contains("rule")
                || low.contains("constraint")
                || low.contains("checklist")
                || low.contains("invariant")
                || low.contains("never")
                || low.contains("hard ");
            continue;
        }
        let is_bullet = trimmed.starts_with("- ")
            || trimmed.starts_with("* ")
            || trimmed
                .chars()
                .next()
                .is_some_and(|c| c.is_ascii_digit())
                && trimmed.contains(". ");
        if !is_bullet {
            continue;
        }
        if in_rule_section
            || trimmed.contains("NEVER")
            || trimmed.contains("MUST")
            || trimmed.contains("ALWAYS")
            || trimmed.starts_with("- [ ]")
        {
            push_rule(trimmed);
        }
    }

    let mut resources: Vec<String> = Vec::new();
    let mut seen_res = BTreeSet::new();
    for cap in RESOURCE_REF_RE.captures_iter(body) {
        if let Some(m) = cap.get(1) {
            let r = m.as_str().to_string();
            if seen_res.insert(r.clone()) {
                resources.push(r);
            }
        }
    }

    let combined_low = format!(
        "{}\n{}",
        body.to_ascii_lowercase(),
        frontmatter_rules.join("\n").to_ascii_lowercase()
    );
    let forbid_placeholders = combined_low.contains("no placeholders")
        || combined_low.contains("zero placeholders")
        || combined_low.contains("never emit template placeholders")
        || combined_low.contains("never emit placeholders")
        || combined_low.contains("never produce a prompt that contains")
        || combined_low.contains("forbid placeholders")
        || id == "prompt-optimizer";
    let require_verification = id == "verification-before-completion"
        || id == "test-and-verify"
        || combined_low.contains("verify before claiming")
        || combined_low.contains("run tests before finishing");

    ActiveSkillRecord {
        id: id.to_string(),
        title: if title.is_empty() {
            id.to_string()
        } else {
            title.to_string()
        },
        rules,
        resources,
        forbid_placeholders,
        require_verification,
    }
}

/// Lightweight deterministic pre-completion check against skills loaded in this turn.
pub fn verify_active_skills(
    active: &[ActiveSkillRecord],
    final_text: &str,
    tools_used: &[String],
    mutated_files: bool,
) -> SkillAuditResult {
    let checked_skills: Vec<String> = active.iter().map(|s| s.id.clone()).collect();
    if active.is_empty() {
        return SkillAuditResult {
            passed: true,
            checked_skills,
            violations: Vec::new(),
            nudge: None,
        };
    }

    let mut violations: Vec<SkillViolation> = Vec::new();

    for skill in active {
        if skill.forbid_placeholders
            && let Some(m) = PLACEHOLDER_RE.find(final_text)
        {
            violations.push(SkillViolation {
                skill_id: skill.id.clone(),
                rule: "No template placeholders allowed in the final output.".to_string(),
                evidence: format!("Found placeholder `{}` in response.", m.as_str()),
            });
        }

        if skill.require_verification && mutated_files {
            let ran_check = tools_used.iter().any(|t| {
                matches!(
                    t.as_str(),
                    "shell"
                        | "run_command"
                        | "page_check"
                        | "page_audit"
                        | "browser_snapshot"
                        | "view_image"
                        | "skill_validate"
                )
            });
            if !ran_check {
                violations.push(SkillViolation {
                    skill_id: skill.id.clone(),
                    rule: "Run a real verification check after mutating files before finishing."
                        .to_string(),
                    evidence: "Files were modified with no shell/test/audit check recorded."
                        .to_string(),
                });
            }
        }
    }

    let nudge = if violations.is_empty() {
        None
    } else {
        let mut lines = vec![
            "Active skill pre-completion check caught rule violation(s). Fix before finishing:"
                .to_string(),
        ];
        for v in &violations {
            lines.push(format!("- [{}] {} ({})", v.skill_id, v.rule, v.evidence));
        }
        Some(lines.join("\n"))
    };

    SkillAuditResult {
        passed: violations.is_empty(),
        checked_skills,
        violations,
        nudge,
    }
}

/// Evaluate a skill using the 120-point `skill-judge` rubric (Knowledge Delta,
/// Progressive Disclosure, Trigger Precision).
pub fn judge_skill_quality(
    use_for: &str,
    body: &str,
    tags_count: usize,
    triggers_count: usize,
    is_folder: bool,
    companion_files: usize,
) -> SkillJudgeScore {
    let mut notes: Vec<String> = Vec::new();
    let lines = body.lines().count();

    // D1: Knowledge Delta (0-40)
    let mut kd: i32 = 24;
    let filler_hits = i32::try_from(GENERIC_FILLER_RE.find_iter(body).count()).unwrap_or(i32::MAX);
    let expert_hits = i32::try_from(EXPERT_SIGNAL_RE.find_iter(body).count()).unwrap_or(i32::MAX);
    kd += (expert_hits * 2).min(16);
    kd -= (filler_hits * 6).min(18);
    if lines < 8 {
        kd -= 8;
        notes.push("Very short body: ensure concrete expert trade-offs or decision rules are included.".to_string());
    }
    if filler_hits > 0 {
        notes.push("Detected generic filler phrases; replace with expert-only invariants or decision trees.".to_string());
    }
    let knowledge_delta = kd.clamp(0, 40);

    // D2: Progressive Disclosure (0-40)
    let mut pd: i32 = 40;
    if lines > 220 && companion_files <= 1 {
        pd -= 16;
        notes.push(format!(
            "Body is {lines} lines without `references/`; split deep docs into `references/*.md`."
        ));
    } else if lines > 160 && companion_files <= 1 {
        pd -= 8;
        notes.push(format!(
            "Body is {lines} lines; target <=150 lines in `SKILL.md` with on-demand `references/`."
        ));
    }
    if is_folder && companion_files > 1 && !RESOURCE_REF_RE.is_match(body) {
        pd -= 8;
        notes.push("Folder has companion files not linked from `SKILL.md`.".to_string());
    }
    let progressive_disclosure = pd.clamp(0, 40);

    // D3: Trigger Precision (0-40)
    let mut tp: i32 = 20;
    let low_use = use_for.to_ascii_lowercase();
    if low_use.contains("use when") {
        tp += 8;
    }
    if tags_count >= 3 {
        tp += 4;
    }
    if triggers_count >= 3 {
        tp += 4;
    }
    if low_use.contains("do not use")
        || low_use.contains("not for")
        || body.to_ascii_lowercase().contains("when not to use")
        || body.to_ascii_lowercase().contains("what to avoid")
    {
        tp += 4;
    }
    if use_for.chars().count() > 260 {
        tp -= 6;
        notes.push("Description is long; keep Tier-1 index metadata concise.".to_string());
    }
    let trigger_precision = tp.clamp(0, 40);

    let total = knowledge_delta + progressive_disclosure + trigger_precision;
    let grade = match total {
        105..=120 => "S",
        90..=104 => "A",
        75..=89 => "B",
        60..=74 => "C",
        _ => "D",
    }
    .to_string();

    SkillJudgeScore {
        knowledge_delta,
        progressive_disclosure,
        trigger_precision,
        total,
        max_total: 120,
        grade,
        notes,
    }
}

fn obs_log_dir(obs_root: &Path) -> PathBuf {
    obs_root.join("observation-log")
}

fn obs_archive_dir(obs_root: &Path) -> PathBuf {
    obs_log_dir(obs_root).join("archive")
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

fn slugify(s: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in s.chars() {
        let c = ch.to_ascii_lowercase();
        if c.is_ascii_alphanumeric() {
            out.push(c);
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
        if out.len() >= 36 {
            break;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "note".to_string()
    } else {
        trimmed
    }
}

fn next_obs_id(obs_root: &Path) -> u32 {
    let mut max_id = 0u32;
    for dir in [obs_log_dir(obs_root), obs_archive_dir(obs_root)] {
        if let Ok(rd) = fs::read_dir(&dir) {
            for e in rd.flatten() {
                if let Some(name) = e.file_name().to_str()
                    && let Some((prefix, _)) = name.split_once('-')
                    && let Ok(n) = prefix.parse::<u32>()
                {
                    max_id = max_id.max(n);
                }
            }
        }
    }
    max_id + 1
}

/// Session-start frontmatter-only scan of open/proposed skill observations.
pub fn scan_observations(obs_root: &Path) -> Value {
    let log_dir = obs_log_dir(obs_root);
    let mut items: Vec<Value> = Vec::new();
    if let Ok(rd) = fs::read_dir(&log_dir) {
        let mut paths: Vec<PathBuf> = rd
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_file() && p.extension().is_some_and(|e| e == "md"))
            .collect();
        paths.sort();
        for p in paths {
            let Ok(raw) = fs::read_to_string(&p) else {
                continue;
            };
            let Some((head, _body)) = parse_frontmatter(&raw) else {
                continue;
            };
            let id = head
                .get("id")
                .cloned()
                .unwrap_or_else(|| p.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_string());
            let status = head
                .get("status")
                .cloned()
                .unwrap_or_else(|| "open".to_string());
            let kind = head
                .get("kind")
                .cloned()
                .unwrap_or_else(|| "correction".to_string());
            let skill = head.get("skill").cloned().unwrap_or_default();
            let title = head.get("title").cloned().unwrap_or_default();
            let created_at = head.get("created_at").cloned().unwrap_or_default();
            let file_name = p.file_name().and_then(|s| s.to_str()).unwrap_or("").to_string();
            items.push(json!({
                "id": id,
                "file": file_name,
                "status": status,
                "kind": kind,
                "skill": skill,
                "title": title,
                "createdAt": created_at,
            }));
        }
    }
    let open = items
        .iter()
        .filter(|x| x.get("status").and_then(Value::as_str) == Some("open"))
        .count();
    let proposed = items
        .iter()
        .filter(|x| x.get("status").and_then(Value::as_str) == Some("proposed"))
        .count();
    json!({
        "ok": true,
        "open": open,
        "proposed": proposed,
        "total": items.len(),
        "items": items,
    })
}

/// Write a single observation markdown file with YAML frontmatter (deduplicated).
pub fn log_observation(
    obs_root: &Path,
    kind: &str,
    skill: &str,
    title: &str,
    evidence: &str,
    suggested_rule: &str,
) -> Value {
    let log_dir = obs_log_dir(obs_root);
    if let Err(e) = fs::create_dir_all(&log_dir) {
        return json!({ "ok": false, "error": format!("Failed to create observation dir: {e}") });
    }
    let norm_title = title.trim().to_ascii_lowercase();
    let existing = scan_observations(obs_root);
    if let Some(arr) = existing.get("items").and_then(Value::as_array) {
        for item in arr {
            let same_skill = item.get("skill").and_then(Value::as_str).unwrap_or("") == skill;
            let same_kind = item.get("kind").and_then(Value::as_str).unwrap_or("") == kind;
            let same_title = item
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase()
                == norm_title;
            if same_skill && same_kind && same_title {
                return json!({
                    "ok": true,
                    "deduplicated": true,
                    "id": item.get("id").and_then(Value::as_str).unwrap_or(""),
                });
            }
        }
    }

    let n = next_obs_id(obs_root);
    let id = format!("{n:04}");
    let fname = format!("{id}-{}.md", slugify(title));
    let path = log_dir.join(&fname);
    let ts = now_unix();
    let clean_title = title.replace('\n', " ").trim().chars().take(120).collect::<String>();
    let clean_rule = suggested_rule.replace('\n', " ").trim().chars().take(240).collect::<String>();
    let content = format!(
        "---\nid: {id}\nstatus: open\nkind: {kind}\nskill: {skill}\ntitle: {clean_title}\ncreated_at: {ts}\n---\n\n## Evidence\n{evidence}\n\n## Suggested Rule\n- {clean_rule}\n"
    );
    match fs::write(&path, content) {
        Ok(()) => json!({
            "ok": true,
            "id": id,
            "file": fname,
            "status": "open",
            "kind": kind,
            "skill": skill,
            "title": clean_title,
        }),
        Err(e) => json!({ "ok": false, "error": format!("Failed to write observation: {e}") }),
    }
}

/// Detect user corrections, failed skill triggers, or rule violations from a turn
/// and record structured observations automatically.
pub fn detect_and_log_signals(
    obs_root: &Path,
    user_text: &str,
    active_skills: &[String],
    missed_queries: &[String],
    violations: &[SkillViolation],
) -> Value {
    let mut logged: Vec<Value> = Vec::new();

    for v in violations {
        let res = log_observation(
            obs_root,
            "rule_violation",
            &v.skill_id,
            &format!("Rule drift in {}", v.skill_id),
            &v.evidence,
            &v.rule,
        );
        if res.get("ok").and_then(Value::as_bool) == Some(true)
            && res.get("deduplicated").and_then(Value::as_bool) != Some(true)
        {
            logged.push(res);
        }
    }

    for q in missed_queries.iter().take(2) {
        let trimmed = q.trim();
        if trimmed.len() < 3 {
            continue;
        }
        let res = log_observation(
            obs_root,
            "failed_trigger",
            "",
            &format!("No skill matched query: {}", trimmed.chars().take(60).collect::<String>()),
            &format!("`get_skill {{ query: {trimmed:?} }}` returned 0 hits."),
            &format!("Consider adding trigger phrases or a modular skill covering `{trimmed}`."),
        );
        if res.get("ok").and_then(Value::as_bool) == Some(true)
            && res.get("deduplicated").and_then(Value::as_bool) != Some(true)
        {
            logged.push(res);
        }
    }

    if CORRECTION_RE.is_match(user_text) && !active_skills.is_empty() {
        let target = &active_skills[0];
        let snippet: String = user_text.trim().chars().take(220).collect();
        let res = log_observation(
            obs_root,
            "correction",
            target,
            &format!("User correction while using {target}"),
            &format!("User wrote: \"{snippet}\""),
            &format!("Incorporate user preference: {snippet}"),
        );
        if res.get("ok").and_then(Value::as_bool) == Some(true)
            && res.get("deduplicated").and_then(Value::as_bool) != Some(true)
        {
            logged.push(res);
        }
    }

    json!({
        "ok": true,
        "logged": logged,
    })
}

fn find_obs_file(obs_root: &Path, obs_id: &str) -> Option<PathBuf> {
    let id = obs_id.trim();
    if id.is_empty() {
        return None;
    }
    let log_dir = obs_log_dir(obs_root);
    let rd = fs::read_dir(&log_dir).ok()?;
    for e in rd.flatten() {
        let p = e.path();
        if !p.is_file() {
            continue;
        }
        if let Some(name) = p.file_name().and_then(|s| s.to_str())
            && (name.starts_with(&format!("{id}-")) || name == id || name == format!("{id}.md"))
        {
            return Some(p);
        }
    }
    None
}

fn extract_suggested_rule(body: &str) -> String {
    let mut in_section = false;
    for line in body.lines() {
        let t = line.trim();
        if t.eq_ignore_ascii_case("## Suggested Rule") {
            in_section = true;
            continue;
        }
        if in_section && t.starts_with("## ") {
            break;
        }
        if in_section && !t.is_empty() {
            return t.trim_start_matches(['-', '*', ' ']).trim().to_string();
        }
    }
    "Clarify edge-case rule from recorded observation.".to_string()
}

/// Generate a diffed skill-improvement proposal for an observation without mutating
/// the live skill file.
pub fn propose_skill_update(
    builtin_dir: &Path,
    ext_dir: Option<&Path>,
    obs_root: &Path,
    obs_id: &str,
) -> Value {
    let Some(obs_path) = find_obs_file(obs_root, obs_id) else {
        return json!({ "ok": false, "error": format!("Observation `{obs_id}` not found.") });
    };
    let Ok(raw) = fs::read_to_string(&obs_path) else {
        return json!({ "ok": false, "error": "Failed to read observation file." });
    };
    let Some((head, body)) = parse_frontmatter(&raw) else {
        return json!({ "ok": false, "error": "Malformed observation frontmatter." });
    };
    let skill_id = head.get("skill").cloned().unwrap_or_default();
    let title = head.get("title").cloned().unwrap_or_default();
    let suggested_rule = extract_suggested_rule(&body);

    let (target_skill, current_content, proposed_content, diff) = if skill_id.is_empty() {
        let new_id = slugify(&title);
        let next = format!(
            "---\nid: {new_id}\ntitle: {}\nuse: Use when {}\ntags:\n  - workflow\ntriggers:\n  - {}\n---\n\n# {}\n\n## Rules\n- {suggested_rule}\n",
            title.chars().take(55).collect::<String>(),
            title.to_ascii_lowercase().chars().take(160).collect::<String>(),
            title.to_ascii_lowercase().chars().take(60).collect::<String>(),
            title.chars().take(55).collect::<String>()
        );
        let diff = format!(
            "--- /dev/null\n+++ b/{new_id}/SKILL.md\n{}",
            next.lines()
                .map(|l| format!("+{l}"))
                .collect::<Vec<_>>()
                .join("\n")
        );
        (new_id, String::new(), next, diff)
    } else {
        let read_res = library::read_skill_file(builtin_dir, ext_dir, &skill_id, "SKILL.md");
        let cur = read_res
            .get("content")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        if cur.is_empty() {
            return json!({ "ok": false, "error": format!("Target skill `{skill_id}` not found.") });
        }
        let addition = format!("- **Learned constraint**: {suggested_rule}");
        let next = if cur.contains(&addition) {
            cur.clone()
        } else if cur.contains("## Learned Constraints") {
            format!("{}\n{}\n", cur.trim_end(), addition)
        } else {
            format!("{}\n\n## Learned Constraints\n{}\n", cur.trim_end(), addition)
        };
        let diff = format!(
            "--- a/{skill_id}/SKILL.md\n+++ b/{skill_id}/SKILL.md\n@@ -{},0 +{},2 @@\n+## Learned Constraints\n+{addition}\n",
            cur.lines().count(),
            cur.lines().count() + 1
        );
        (skill_id.clone(), cur, next, diff)
    };

    // Update observation status to `proposed` and embed the proposed content block
    let updated_obs = raw.replacen("status: open", "status: proposed", 1);
    let _ = fs::write(&obs_path, updated_obs);

    json!({
        "ok": true,
        "id": obs_id,
        "skill": target_skill,
        "title": title,
        "suggestedRule": suggested_rule,
        "diff": diff,
        "hasChanges": current_content != proposed_content,
        "proposedContent": proposed_content,
    })
}

/// Apply an approved skill-improvement proposal to the user's extension skill
/// directory and archive the observation.
pub fn approve_skill_proposal(
    builtin_dir: &Path,
    ext_dir: &Path,
    obs_root: &Path,
    obs_id: &str,
) -> Value {
    let prop = propose_skill_update(builtin_dir, Some(ext_dir), obs_root, obs_id);
    if prop.get("ok").and_then(Value::as_bool) != Some(true) {
        return prop;
    }
    let skill_id = prop.get("skill").and_then(Value::as_str).unwrap_or("");
    let content = prop
        .get("proposedContent")
        .and_then(Value::as_str)
        .unwrap_or("");
    let write_res = write_skill_file(builtin_dir, ext_dir, skill_id, "SKILL.md", content);
    if write_res.get("ok").and_then(Value::as_bool) != Some(true) {
        return write_res;
    }
    let validation = validate_skill(builtin_dir, Some(ext_dir), skill_id);
    if let Some(obs_path) = find_obs_file(obs_root, obs_id) {
        let arch_dir = obs_archive_dir(obs_root);
        let _ = fs::create_dir_all(&arch_dir);
        if let Ok(raw) = fs::read_to_string(&obs_path) {
            let archived = raw
                .replacen("status: proposed", "status: applied", 1)
                .replacen("status: open", "status: applied", 1);
            if let Some(fname) = obs_path.file_name() {
                let _ = fs::write(arch_dir.join(fname), archived);
                let _ = fs::remove_file(&obs_path);
            }
        }
    }
    json!({
        "ok": true,
        "id": obs_id,
        "skill": skill_id,
        "status": "applied",
        "validation": validation,
    })
}

/// Dismiss an observation/proposal and archive it without modifying any skill.
pub fn dismiss_skill_proposal(obs_root: &Path, obs_id: &str, reason: Option<&str>) -> Value {
    let Some(obs_path) = find_obs_file(obs_root, obs_id) else {
        return json!({ "ok": false, "error": format!("Observation `{obs_id}` not found.") });
    };
    let arch_dir = obs_archive_dir(obs_root);
    let _ = fs::create_dir_all(&arch_dir);
    let raw = fs::read_to_string(&obs_path).unwrap_or_default();
    let mut archived = raw
        .replacen("status: proposed", "status: dismissed", 1)
        .replacen("status: open", "status: dismissed", 1);
    if let Some(r) = reason.filter(|s| !s.trim().is_empty()) {
        let _ = write!(archived, "\n## Dismissed Reason\n{}\n", r.trim());
    }
    if let Some(fname) = obs_path.file_name() {
        let _ = fs::write(arch_dir.join(fname), archived);
        let _ = fs::remove_file(&obs_path);
    }
    json!({
        "ok": true,
        "id": obs_id,
        "status": "dismissed",
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_rules_and_catches_placeholder_violation() {
        let body = "# Prompt Optimizer\n\n## Hard Rules\n- NEVER emit placeholders like [paste X here].\n- Ship a finished prompt.\n";
        let rec = extract_skill_rules("prompt-optimizer", "Prompt Optimizer", body, &[]);
        assert!(rec.forbid_placeholders);
        assert_ne!(rec.rules.len(), 0);

        let bad = verify_active_skills(std::slice::from_ref(&rec), "Here is your prompt: [paste text here]", &[], false);
        assert!(!bad.passed);
        assert_eq!(bad.violations.len(), 1);
        assert!(bad.nudge.is_some());

        let good = verify_active_skills(&[rec], "Summarize the email below in 3 bullets.", &[], false);
        assert!(good.passed);
        assert!(good.violations.is_empty());
    }

    #[test]
    fn observation_log_propose_and_approve_roundtrip() {
        let tmp = std::env::temp_dir().join(format!("zenith-gov-test-{}", now_unix()));
        let builtin = tmp.join("builtin");
        let ext = tmp.join("ext");
        let obs = tmp.join("obs");
        fs::create_dir_all(&builtin).unwrap();
        fs::create_dir_all(&ext).unwrap();
        fs::write(
            builtin.join("demo-skill.md"),
            "---\nid: demo-skill\ntitle: Demo Skill\nuse: Use when testing demo workflows.\ntags:\n  - demo\n  - test\n  - workflow\ntriggers:\n  - demo test\n  - run demo\n  - test skill\n---\n\n# Demo Skill\n\n## Rules\n- ALWAYS keep output concise.\n",
        )
        .unwrap();

        let logged = detect_and_log_signals(
            &obs,
            "No, don't use bullet lists here, always use a table.",
            &["demo-skill".to_string()],
            &[],
            &[],
        );
        assert_eq!(logged["logged"].as_array().unwrap().len(), 1);

        let scanned = scan_observations(&obs);
        assert_eq!(scanned["open"].as_u64(), Some(1));
        let obs_id = scanned["items"][0]["id"].as_str().unwrap().to_string();

        let prop = propose_skill_update(&builtin, Some(&ext), &obs, &obs_id);
        assert_eq!(prop["ok"].as_bool(), Some(true));
        assert!(prop["diff"].as_str().unwrap().contains("+## Learned Constraints"));

        let approved = approve_skill_proposal(&builtin, &ext, &obs, &obs_id);
        assert_eq!(approved["ok"].as_bool(), Some(true));
        assert!(ext.join("demo-skill").join("SKILL.md").exists());

        let scanned_after = scan_observations(&obs);
        assert_eq!(scanned_after["total"].as_u64(), Some(0));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn judge_scores_expert_skill_higher_than_generic_filler() {
        let expert = judge_skill_quality(
            "Use when optimizing prompts for Claude 4.x or GPT-5. Do not use for simple copyedits.",
            "## Rules\n- NEVER emit placeholders.\n- MUST verify against `references/checklist.md`.\n| Task | Move |\n|---|---|\n| Eval | A/B |\n",
            4,
            4,
            true,
            3,
        );
        let filler = judge_skill_quality(
            "A skill",
            "What is coding? Step 1: open the file. Write clean code and follow best practices.",
            0,
            0,
            false,
            1,
        );
        assert!(expert.total > filler.total + 30);
    }
}
