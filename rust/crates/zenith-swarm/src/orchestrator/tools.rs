//! Tool implementations (`subagent_*`, `team_*`, `blueprint_write`, `board_*`,
//! `brain_talk*`, `goal_set`, `decision_grant`, `skill_give`, `portions`) for `SwarmEngine`.

use super::{
    AgentRecord, BOARD_MAX, BoardPost, HostContext, MAX_AGENTS, MAX_PENDING, MAX_PORTION_PER,
    MAX_PORTION_WORKERS, MAX_REOPENS, PLAN_MAX, PORTION_FLOOR, PORTION_KEEP, PORTION_PARALLEL,
    PORTION_ROUNDS, POST_MAX, PortionJobState, STRUCTURE_MAX, SharedFile, SwarmEngine,
    WORKER_MINUTES, WantSpec, clean_name, clean_role, clip_chars, label_of, norm_path, now_ms,
    one_line, shown_path, split_clean_lines, unquote_ref, within_path,
};
use regex::Regex;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashSet, VecDeque};
use std::path::Path;
use std::sync::LazyLock;
use uuid::Uuid;
use zenith_codex::catalog::{EFFORTS, LEVELS, find_model, lift, lift_level};

// Method skills of a preset that serve one subject: inlined when the brief or the user's request names it,
// otherwise left to get_skill (the preset's text and the skill list still name them). A Logic Manager on a
// form, or a Composition Manager on a report, no longer carries a game loop or a slide stage every round.
static TOPIC_SKILLS: LazyLock<Vec<(&'static str, Regex)>> = LazyLock::new(|| {
    [
        ("web-games", r"(?i)\b(games?|gaming|arcade|platformer|shooter|spiel\w*)\b"),
        ("slide-decks", r"(?i)\b(decks?|slides?|slideshow|presentations?|keynote|pr\x{e4}sentation\w*|folien?|vortrag)\b"),
        ("svg-and-charts", r"(?i)\b(charts?|graphs?|diagrams?|svg|plots?|data ?vi[sz]\w*|visuali[sz]\w*|infographics?|dashboards?|diagramm\w*|grafik\w*)\b"),
    ]
    .into_iter()
    .map(|(id, re)| (id, Regex::new(re).expect("valid TOPIC_SKILLS")))
    .collect()
});

// A brief that asks for finding out as the job itself: a preset's deep_skills (long method skills) come with it.
static DEPTH_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(investigat\w*|find(?:ing)? out|figure out|compar\w*|versus|vs\.?|benchmark\w*|deriv\w*|verif\w*|audit\w*|evaluat\w*|assess\w*|trade-?offs?|how best|best (?:way|approach|option|method|choice)|which (?:one|is|of)|why|prove|proof|falsif\w*|experiment\w*|original|invent\w*|novel|feasib\w*|root cause|deep\w*|hard|rigorous\w*|untersuch\w*|vergleich\w*|herausfind\w*|finde heraus|pr\x{fc}f\w*|bewert\w*|warum|beweis\w*|tief\w*)\b").expect("valid DEPTH_RE")
});
static INVENTED_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(contracts?|ledgers?|rulebooks?|style ?guides?|vocabular(?:y|ies)|taxonom(?:y|ies)|glossar(?:y|ies)|schemas?|frameworks?|toolkits?|tooling|harness|scaffold(?:ing)?|pipelines?|dashboards?|measurements?|validators?|linters?|registry|manifest|reconcil\w*|aggregat\w*|consolidat\w*)\b").expect("valid INVENTED_RE")
});

static SKIPPED_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?im)^\W*SKIPPED\s+(.+?)\s+[-\u{2013}\u{2014}:]+\s+(.+)$")
        .expect("valid SKIPPED_RE")
});

#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Clone)]
pub struct DraftSpec {
    pub role: String,
    pub parent: String,
    pub name: String,
    pub task: String,
    pub preset: String,
    pub preset_title: String,
    pub preset_body: String,
    pub delegate: bool,
    pub architect: bool,
    pub early: bool,
    pub reopen: bool,
    pub tests: bool,
    pub coach: bool,
    pub alone: bool,
    pub beside: bool,
    pub skills: Vec<String>,
    pub pass_skills: Vec<String>,
    pub after: Vec<String>,
    pub minutes: u32,
    pub want: WantSpec,
    pub files: Vec<String>,
    pub owns: Vec<String>,
    pub done: Vec<String>,
    pub decision: bool,
}

#[derive(Debug, Clone)]
pub struct DraftResult {
    pub spec: DraftSpec,
    pub raw_needs: Vec<String>,
    pub raw_name: String,
}

fn find_preset<'a>(presets: &'a [Value], id: &str) -> Option<&'a Value> {
    let low = id.trim().to_lowercase();
    presets.iter().find(|p| {
        p.get("id")
            .and_then(Value::as_str)
            .is_some_and(|x| x.to_lowercase() == low)
    })
}

fn known_skill_ids(skills_catalog: &[Value], asked: &[String]) -> (Vec<String>, Vec<String>) {
    let mut known_map: BTreeMap<String, String> = BTreeMap::new();
    let mut all_ids = Vec::new();
    for s in skills_catalog {
        if let Some(id) = s.get("id").and_then(Value::as_str) {
            known_map.insert(id.to_lowercase(), id.to_string());
            all_ids.push(id.to_string());
        }
    }
    let mut valid = Vec::new();
    let mut unknown = Vec::new();
    let mut seen = HashSet::new();
    for raw in asked {
        let low = raw.trim().to_lowercase();
        if low.is_empty() {
            continue;
        }
        if let Some(canon) = known_map.get(&low) {
            if seen.insert(canon.clone()) {
                valid.push(canon.clone());
            }
        } else {
            unknown.push(raw.clone());
        }
    }
    let _ = all_ids;
    (valid, unknown)
}

fn str_vec(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(String::from)
                .collect()
        })
        .unwrap_or_default()
}

fn bool_field(v: &Value, key: &str, dflt: bool) -> bool {
    v.get(key).and_then(Value::as_bool).unwrap_or(dflt)
}

fn first_sentence(s: &str) -> &str {
    for (idx, ch) in s.char_indices() {
        if matches!(ch, '.' | '!' | '?') {
            let next = &s[idx + ch.len_utf8()..];
            if next.starts_with(char::is_whitespace) || next.is_empty() {
                return &s[..idx + ch.len_utf8()];
            }
        }
    }
    s
}

fn slashed(p: &str) -> String {
    p.replace('\\', "/")
        .trim()
        .trim_matches(|c| matches!(c, '"' | '\'' | '`'))
        .trim_start_matches("./")
        .trim()
        .to_string()
}

fn dag_reaches(from: usize, to: usize, links: &[Vec<usize>], seen: &mut HashSet<usize>) -> bool {
    if from == to {
        return true;
    }
    if !seen.insert(from) {
        return false;
    }
    links[from].iter().any(|&k| dag_reaches(k, to, links, seen))
}

fn dag_has_cycle(i: usize, links: &[Vec<usize>], color: &mut [u8]) -> bool {
    if color[i] == 1 {
        return true;
    }
    if color[i] == 2 {
        return false;
    }
    color[i] = 1;
    let hit = links[i].iter().any(|&k| dag_has_cycle(k, links, color));
    color[i] = 2;
    hit
}

impl SwarmEngine {
    pub fn shared_entry(&self, abs: &str) -> Option<&SharedFile> {
        self.team.shared.iter().find(|s| within_path(abs, &s.abs))
    }

    pub fn owner_of(&self, abs: &str) -> Option<&AgentRecord> {
        let mut best: Option<&AgentRecord> = None;
        let mut best_len: usize = 0;
        let mut best_depth: usize = 0;
        for a in self.ordered_agents() {
            if !Self::is_working(a) {
                continue;
            }
            let d = a.id.split('.').count();
            for o in &a.owns {
                if !within_path(abs, o) {
                    continue;
                }
                if best.is_none() || o.len() > best_len || (o.len() == best_len && d > best_depth) {
                    best = Some(a);
                    best_len = o.len();
                    best_depth = d;
                }
            }
        }
        best
    }

    pub fn resolve_agent(&self, caller: &str, r: &str) -> Result<String, Value> {
        let mine: Vec<&AgentRecord> = self
            .ordered_agents()
            .into_iter()
            .filter(|a| self.is_descendant(a, caller))
            .collect();
        if let Some(a) = Self::find_agent_id(&mine, r) {
            return Ok(a.id.clone());
        }
        let list: Vec<String> = mine
            .iter()
            .map(|x| format!("{} {}", x.id, label_of(&x.name)))
            .collect();
        let tail = if list.is_empty() {
            " You have none.".to_string()
        } else {
            format!(" Yours: {}.", list.join(", "))
        };
        Err(json!({ "error": format!("No subagent \"{r}\".{tail}") }))
    }

    #[allow(clippy::too_many_lines)]
    pub fn draft(
        &self,
        caller: &str,
        args: &Value,
        taken: &mut HashSet<String>,
        ctx: &HostContext,
        limited_providers: &[String],
    ) -> Result<DraftResult, String> {
        let parent = if caller == "main" {
            None
        } else {
            self.agents.get(caller)
        };
        let task = args
            .get("task")
            .and_then(Value::as_str)
            .map_or("", str::trim)
            .to_string();
        if task.is_empty() {
            return Err(format!(
                "Give {} a task.",
                if parent.is_some() {
                    "the worker"
                } else {
                    "the manager"
                }
            ));
        }
        let mut preset: Option<&Value> = None;
        if parent.is_none()
            && let Some(pr) = args.get("preset").and_then(Value::as_str)
            && !pr.trim().is_empty()
        {
            let hit = find_preset(&ctx.presets, pr);
            if hit.is_none() {
                let ids: Vec<&str> = ctx
                    .presets
                    .iter()
                    .filter_map(|p| p.get("id").and_then(Value::as_str))
                    .collect();
                return Err(format!(
                    "Unknown preset \"{pr}\". The presets: {}.",
                    ids.join(", ")
                ));
            }
            preset = hit;
        }
        let asked: Vec<String> = split_clean_lines(args.get("skills").unwrap_or(&Value::Null))
            .into_iter()
            .map(|x| x.to_lowercase())
            .collect();
        let (asked_valid, bad) = known_skill_ids(&ctx.skills, &asked);
        if !bad.is_empty() {
            let all_ids: Vec<&str> = ctx
                .skills
                .iter()
                .filter_map(|s| s.get("id").and_then(Value::as_str))
                .collect();
            return Err(format!(
                "Unknown skill{} {}. The skills: {}.",
                if bad.len() > 1 { "s" } else { "" },
                bad.join(", "),
                all_ids.join(", ")
            ));
        }
        let skills = if let Some(p) = parent {
            if asked_valid.is_empty() {
                let (ps, _) = known_skill_ids(&ctx.skills, &p.pass_skills);
                ps
            } else {
                asked_valid
            }
        } else {
            let mut combined = preset.map(|p| str_vec(p.get("skills"))).unwrap_or_default();
            if let Some(p) = preset {
                let probe = format!(
                    "{} {task} {}",
                    args.get("name").and_then(Value::as_str).unwrap_or(""),
                    split_clean_lines(args.get("done_when").unwrap_or(&Value::Null)).join(" ")
                );
                if DEPTH_RE.is_match(&probe) {
                    combined.extend(str_vec(p.get("deepSkills")));
                }
                let subject = format!("{probe} {}", self.main_request);
                combined.retain(|id| {
                    TOPIC_SKILLS
                        .iter()
                        .find(|(t, _)| *t == id.as_str())
                        .is_none_or(|(_, re)| re.is_match(&subject))
                });
            }
            combined.extend(asked_valid);
            known_skill_ids(&ctx.skills, &combined).0
        };

        let model_ref = args
            .get("model")
            .and_then(Value::as_str)
            .map_or("", str::trim)
            .to_string();
        if !model_ref.is_empty() {
            let prov = model_ref.split('/').next().unwrap_or("");
            let is_lim = limited_providers.iter().any(|x| x == prov);
            if find_model(&ctx.roster, &model_ref).is_null() && !is_lim {
                let keys: Vec<&str> = ctx
                    .roster
                    .iter()
                    .filter_map(|x| x.get("key").and_then(Value::as_str))
                    .collect();
                return Err(format!(
                    "Unknown model \"{model_ref}\". Leave model out, or take a key from this list: {}.",
                    keys.join(", ")
                ));
            }
        }

        let files: Vec<String> = split_clean_lines(args.get("files").unwrap_or(&Value::Null))
            .into_iter()
            .take(60)
            .map(|x| clip_chars(&shown_path(&x), 300))
            .collect();
        let owns: Vec<String> = files
            .iter()
            .filter_map(|f| norm_path(&ctx.root, f))
            .collect();
        let kept: Vec<String> = files
            .iter()
            .filter(|f| {
                norm_path(&ctx.root, f)
                    .and_then(|abs| self.shared_entry(&abs))
                    .is_some_and(|s| s.owner != caller)
            })
            .cloned()
            .collect();
        if !kept.is_empty() {
            return Err(format!(
                "{} is a shared file of the blueprint and stays with whoever keeps it. Give {} files of its own.",
                kept.join(", "),
                if parent.is_some() {
                    "the worker"
                } else {
                    "the manager"
                }
            ));
        }

        for o in self.ordered_agents() {
            if !Self::is_pending(o) || o.id == caller {
                continue;
            }
            if o.owns.iter().any(|x| owns.contains(x)) {
                return Err(format!(
                    "{} {} ({}) already has {}. Send {} what should change with a message instead of starting a second agent on the same files.",
                    o.id,
                    label_of(&o.name),
                    o.files.join(", "),
                    if Self::is_working(o) {
                        "these files and is working on them"
                    } else {
                        "these files"
                    },
                    o.id
                ));
            }
        }

        let raw_name = args
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let used_names: HashSet<String> = self
            .agents
            .values()
            .map(|a| a.name.to_lowercase())
            .collect();
        let name = clean_name(&raw_name, &task, &used_names, taken);
        taken.insert(name.to_lowercase());

        let done: Vec<String> = split_clean_lines(args.get("done_when").unwrap_or(&Value::Null))
            .into_iter()
            .take(40)
            .map(|x| clip_chars(&x, 600))
            .collect();
        if done.is_empty() && (parent.is_some() || preset.is_none()) {
            return Err(format!(
                "Give {} 1 to 4 done_when checks: something that can be run or looked at, not a wish (e.g. \"src/app.js loads without console errors\").",
                if parent.is_some() {
                    "the worker"
                } else {
                    "the manager"
                }
            ));
        }

        let preset_level = preset
            .and_then(|p| p.get("level"))
            .and_then(Value::as_str)
            .unwrap_or("medium");
        let want_level_arg = args.get("level").and_then(Value::as_str).unwrap_or("");
        let base_level = if LEVELS.contains(&want_level_arg) {
            want_level_arg
        } else {
            preset_level
        };

        let preset_effort = preset
            .and_then(|p| p.get("effort"))
            .and_then(Value::as_str)
            .unwrap_or("medium");
        let want_effort_arg = args.get("effort").and_then(Value::as_str).unwrap_or("");
        let base_effort = if EFFORTS.contains(&want_effort_arg) {
            want_effort_arg
        } else {
            preset_effort
        };

        let preset_id = preset
            .and_then(|p| p.get("id"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let preset_title = if let Some(p) = preset {
            p.get("title")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string()
        } else if parent.is_some() {
            String::new()
        } else {
            clean_role(args.get("role").and_then(Value::as_str).unwrap_or(""))
        };
        let preset_body = preset
            .and_then(|p| p.get("body"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let mins = preset
            .and_then(|p| p.get("minutes"))
            .and_then(Value::as_u64)
            .and_then(|n| u32::try_from(n).ok())
            .unwrap_or(if parent.is_some() { WORKER_MINUTES } else { 6 });

        Ok(DraftResult {
            spec: DraftSpec {
                role: if parent.is_some() {
                    "worker"
                } else {
                    "manager"
                }
                .to_string(),
                parent: caller.to_string(),
                name,
                task: clip_chars(&task, 20000),
                preset: preset_id,
                preset_title,
                preset_body,
                delegate: parent.is_none()
                    && preset.is_none_or(|p| bool_field(p, "delegate", true)),
                architect: preset.is_some_and(|p| bool_field(p, "architect", false)),
                early: preset.is_some_and(|p| bool_field(p, "early", false)),
                reopen: preset.is_some_and(|p| bool_field(p, "reopen", false)),
                tests: preset.is_some_and(|p| bool_field(p, "tests", false)),
                coach: preset.is_some_and(|p| bool_field(p, "coach", false)),
                alone: preset.is_some_and(|p| bool_field(p, "alone", false)),
                beside: preset.is_some_and(|p| bool_field(p, "beside", false)),
                skills,
                pass_skills: preset
                    .map(|p| str_vec(p.get("workerSkills")))
                    .unwrap_or_default(),
                after: preset.map(|p| str_vec(p.get("after"))).unwrap_or_default(),
                minutes: mins,
                want: WantSpec {
                    model_ref,
                    level: lift_level(base_level).to_string(),
                    effort: lift(base_effort).to_string(),
                },
                files,
                owns,
                done,
                decision: parent.is_none()
                    || args.get("decision").and_then(Value::as_bool) != Some(false),
            },
            raw_needs: split_clean_lines(args.get("needs").unwrap_or(&Value::Null)),
            raw_name: raw_name.trim().to_lowercase(),
        })
    }

    pub fn create_agent(&mut self, spec: DraftSpec, needs: Vec<String>) -> String {
        let id = if spec.parent == "main" {
            self.m_seq += 1;
            format!("m{}", self.m_seq)
        } else {
            let p_mut = self.agents.get_mut(&spec.parent).expect("valid parent");
            p_mut.w_seq += 1;
            format!("{}.w{}", spec.parent, p_mut.w_seq)
        };
        let a = AgentRecord {
            id: id.clone(),
            uid: Uuid::new_v4().to_string(),
            role: spec.role,
            parent: spec.parent,
            name: spec.name,
            task: spec.task,
            preset: spec.preset,
            preset_title: spec.preset_title,
            preset_body: spec.preset_body,
            delegate: spec.delegate,
            architect: spec.architect,
            early: spec.early,
            reopen: spec.reopen,
            tests: spec.tests,
            coach: spec.coach,
            alone: spec.alone,
            beside: spec.beside,
            skills: spec.skills,
            pass_skills: spec.pass_skills,
            after: spec.after,
            minutes: spec.minutes,
            effort: spec.want.effort.clone(),
            level: spec.want.level.clone(),
            want: spec.want,
            files: spec.files,
            owns: spec.owns,
            done: spec.done,
            decision: spec.decision,
            needs,
            created_at: now_ms(),
            ..AgentRecord::default()
        };
        self.agents.insert(id.clone(), a);
        self.agent_order.push(id.clone());
        id
    }

    pub fn describe_agent(&self, a: &AgentRecord) -> Value {
        let mut obj = serde_json::Map::new();
        obj.insert("id".to_string(), json!(a.id));
        obj.insert("name".to_string(), json!(a.name));
        if !a.preset_title.is_empty() {
            obj.insert("preset".to_string(), json!(a.preset_title));
        }
        if a.status == "queued" {
            let needs_who: Vec<String> = a.needs.iter().map(|id| self.who_is(id)).collect();
            let verb = if a.needs.len() > 1 { "are" } else { "is" };
            obj.insert(
                "status".to_string(),
                json!(format!(
                    "starts when {} {verb} ready",
                    needs_who.join(" and ")
                )),
            );
        } else {
            obj.insert("status".to_string(), json!(a.status));
            if let Some(m) = &a.model {
                obj.insert(
                    "model".to_string(),
                    json!(format!("{}/{} \u{00B7} {}", m.provider, m.id, a.effort)),
                );
            }
        }
        if a.role == "worker" && !a.skills.is_empty() {
            obj.insert("skills".to_string(), json!(a.skills.join(", ")));
        }
        Value::Object(obj)
    }

    #[allow(clippy::too_many_lines)]
    pub fn brief_status(&mut self, id: &str, with_report: bool, ctx: &HostContext) -> Value {
        let Some(a) = self.agents.get(id).cloned() else {
            return Value::Null;
        };
        let mut obj = serde_json::Map::new();
        obj.insert("id".to_string(), json!(a.id));
        obj.insert("name".to_string(), json!(a.name));
        if !a.preset_title.is_empty() {
            obj.insert("preset".to_string(), json!(a.preset_title));
        }
        if let Some(m) = &a.model {
            let disp = if m.name.is_empty() { &m.id } else { &m.name };
            obj.insert(
                "model".to_string(),
                json!(format!("{disp} \u{00B7} {}", a.effort)),
            );
        }
        obj.insert("status".to_string(), json!(a.status));
        if a.status == "queued" {
            let waiting_for: Vec<&str> = a
                .needs
                .iter()
                .filter(|nid| !self.ready_for(&a, self.agents.get(nid.as_str())))
                .map(String::as_str)
                .collect();
            obj.insert("waiting_for".to_string(), json!(waiting_for.join(", ")));
        } else if Self::is_working(&a) {
            obj.insert(
                "step".to_string(),
                json!(if a.activity.is_empty() {
                    "working"
                } else {
                    &a.activity
                }),
            );
            obj.insert("seconds".to_string(), json!(Self::seconds_of(&a)));
        } else {
            obj.insert("took_seconds".to_string(), json!(Self::seconds_of(&a)));
        }
        let ws = self.children_of(&a.id);
        if a.portion_job.is_some() {
            obj.insert(
                "portions".to_string(),
                json!(if a.activity.is_empty() {
                    "starting"
                } else {
                    &a.activity
                }),
            );
        } else if !ws.is_empty() {
            let pend = ws.iter().filter(|c| Self::is_pending(c)).count();
            obj.insert(
                "workers".to_string(),
                json!(format!("{pend} at work / {}", ws.len())),
            );
        }
        if let Some(list) = ctx.todos.get(&a.id)
            && !list.is_empty()
        {
            let done = list
                .iter()
                .filter(|t| t.get("status").and_then(Value::as_str) == Some("completed"))
                .count();
            obj.insert(
                "list".to_string(),
                json!(format!("{done}/{} done", list.len())),
            );
        }
        if !a.files.is_empty() {
            obj.insert("files".to_string(), json!(a.files.join(", ")));
        }
        if a.decisions > 0 {
            obj.insert("decisions".to_string(), json!(a.decisions));
        }
        if !Self::is_pending(&a) {
            let c = self.checks_of(&a.id);
            obj.insert("checks".to_string(), json!(c));
            if c == 0 && !a.files.is_empty() {
                obj.insert("unchecked".to_string(), json!(true));
            }
        }
        if with_report && !Self::is_pending(&a) {
            if let Some(m) = self.agents.get_mut(&a.id) {
                m.reported = true;
            }
            if a.status == "failed" {
                obj.insert("error".to_string(), json!(a.error));
            } else if !a.report.is_empty() {
                let rep = if a.report.chars().count() > 12000 {
                    format!(
                        "{}\n[\u{2026}cut; subagent_result has the full report]",
                        clip_chars(&a.report, 12000)
                    )
                } else {
                    a.report.clone()
                };
                obj.insert("report".to_string(), json!(rep));
            } else if !a.error.is_empty() {
                obj.insert("note".to_string(), json!(a.error));
            }
        }
        Value::Object(obj)
    }

    pub fn drift_check(&mut self, specs: &[DraftSpec]) -> Option<Value> {
        let asked = format!("{} {}", self.main_request, self.team.goal).to_lowercase();
        let mut odd: Vec<(String, String)> = Vec::new();
        for s in specs {
            if s.role != "manager" || !s.preset.is_empty() {
                continue;
            }
            let first = first_sentence(&s.task);
            let probe = format!("{} {first}", s.name);
            if let Some(m) = INVENTED_RE.captures(&probe).and_then(|c| c.get(1)) {
                let word = m.as_str().to_lowercase();
                if !asked.contains(&word) {
                    odd.push((s.name.clone(), word));
                }
            }
        }
        if odd.is_empty() {
            return None;
        }
        let mut key_parts: Vec<String> = odd.iter().map(|(n, _)| n.to_lowercase()).collect();
        key_parts.sort();
        let key = key_parts.join("|");
        if self.lead.drift.contains(&key) {
            return None;
        }
        self.lead.drift.insert(key);
        let names: Vec<String> = odd
            .iter()
            .map(|(n, w)| format!("{} ({w})", label_of(n)))
            .collect();
        let verb = if odd.len() > 1 { "look" } else { "looks" };
        let retry_tail = if specs.len() > 1 {
            " (nothing was started)"
        } else {
            ""
        };
        Some(json!({
            "error": format!(
                "Not started: {} {verb} like work the user did not ask for. The job is: {} Start only what that needs. If a success_when check cannot be met without it, keep it and name that check in its task. Then send the same call again{retry_tail}.",
                names.join(", "),
                one_line(&self.main_request, 300)
            ),
            "driftLog": odd.iter().map(|(n, w)| json!({ "name": n, "word": w })).collect::<Vec<_>>()
        }))
    }

    pub fn goal_change(&mut self, args: &Value) -> Option<Value> {
        let g = one_line(args.get("goal").and_then(Value::as_str).unwrap_or(""), 600);
        if g.is_empty() || !self.team.turn_goal || self.team.goal.is_empty() || g == self.team.goal
        {
            return None;
        }
        let kids = self.children_of("main");
        if kids.is_empty() || kids.iter().any(|k| Self::is_pending(k)) {
            return None;
        }
        if self.lead.goals_told.contains(&g) {
            return None;
        }
        self.lead.goals_told.insert(g.clone());
        Some(json!({
            "error": format!(
                "Not started: the job of this turn is over, and this call gives it a new goal. The user asked: {} That has been done and its report is in. A review, a second pass or an improvement they did not ask for is not yours to start: tell the user the result now. If they asked for more, send the call again.",
                one_line(&self.main_request, 300)
            ),
            "driftReplaced": { "replaced": self.team.goal, "by": g }
        }))
    }

    /// The lead's first change (write, command, agent) of a turn without a goal. It is never sent back:
    /// a refused write makes the model write the whole file again, a round and all its output lost. The
    /// request becomes the goal for now, the call goes through, and its result carries a note to set a
    /// sharper goal with `goal_set` in the next step.
    pub fn goal_gate(&mut self, caller: &str, name: &str, gate_enabled: bool) -> Option<String> {
        const GATED: &[&str] = &[
            "write",
            "edit",
            "apply_patch",
            "shell",
            "subagent_spawn",
            "subagent_fork",
        ];
        if caller != "main"
            || self.main_opts.plan
            || self.team.turn_goal
            || !gate_enabled
            || !GATED.contains(&name)
        {
            return None;
        }
        let request = one_line(&self.main_request, 600);
        if request.is_empty() {
            return None;
        }
        self.team.goal = request;
        self.team.turn_goal = true;
        Some("Note from Zenith: no goal was set, so the request is the goal for now. Next step, call goal_set with the goal (what exists and works when the job is done, from the user's own words and nothing more) and 1-4 checks, together with your next call.".to_string())
    }

    pub fn set_goal_internal(&mut self, args: &Value) -> bool {
        let goal = one_line(args.get("goal").and_then(Value::as_str).unwrap_or(""), 600);
        let success: Vec<String> =
            split_clean_lines(args.get("success_when").unwrap_or(&Value::Null))
                .into_iter()
                .take(8)
                .map(|x| clip_chars(&x, 300))
                .collect();
        if !goal.is_empty() {
            self.team.goal = goal;
            self.team.success = success;
            self.team.turn_goal = true;
            return true;
        }
        if !success.is_empty() {
            self.team.success = success;
        }
        false
    }

    pub fn goal_set(&mut self, caller: &str, args: &Value) -> Value {
        if caller != "main" {
            return json!({ "error": "Only the lead sets the goal." });
        }
        if let Some(ch) = self.goal_change(args) {
            return ch;
        }
        if !self.set_goal_internal(args) {
            return json!({ "error": "Give the goal: what exists and works when the job is done, in one or two sentences." });
        }
        let done_part = if self.team.success.is_empty() {
            String::new()
        } else {
            format!("\nIt is done when:\n{}", self.success_lines().join("\n"))
        };
        json!({
            "ok": true,
            "result": format!(
                "Goal set: {}{done_part}\nDo exactly this and nothing else: no deliverable the user did not ask for. If the user changes the ask, call goal_set again.",
                self.team.goal
            ),
            "goal": self.team.goal,
            "success": self.team.success,
            "step": format!("Goal \u{00B7} {}", one_line(&self.team.goal, 110)),
        })
    }

    pub fn set_shared(&mut self, root: &str, owner: &str, list: &Value) {
        self.team.shared.retain(|s| s.owner != owner);
        for p in split_clean_lines(list).into_iter().take(40) {
            if let Some(abs) = norm_path(root, &p)
                && !self.team.shared.iter().any(|s| s.abs == abs)
            {
                self.team.shared.push(SharedFile {
                    path: clip_chars(&shown_path(&p), 300),
                    abs,
                    owner: owner.to_string(),
                });
            }
        }
    }

    pub fn publish_structure(
        &mut self,
        root: &str,
        id: &str,
        text: &str,
        shared: Option<&Value>,
        note: &str,
        ctx: &HostContext,
    ) -> Value {
        let Some((early, architect, first)) = self
            .agents
            .get(id)
            .map(|a| (a.early, a.architect, !a.published))
        else {
            return Value::Null;
        };
        let is_contract = early && !architect;
        let what = if is_contract {
            "its contract"
        } else {
            "the structure"
        };
        if !text.is_empty() {
            if is_contract {
                if let Some(a) = self.agents.get_mut(id) {
                    a.contract = clip_chars(text, STRUCTURE_MAX);
                }
            } else {
                self.team.structure = clip_chars(text, STRUCTURE_MAX);
                self.team.structure_by = id.to_string();
            }
            self.team.version += 1;
        }
        if let Some(sh) = shared {
            self.set_shared(root, id, sh);
        }
        if let Some(a) = self.agents.get_mut(id) {
            a.published = true;
        }
        let mut effects = json!({});
        if !text.is_empty() {
            let sblock = self.structure_block();
            let who = self.who_is(id);
            let agent_name = self
                .agents
                .get(id)
                .map_or("", |a| a.name.as_str())
                .to_string();
            let verb = if first { "published" } else { "updated" };
            let note_suffix = if note.is_empty() {
                String::new()
            } else {
                format!("; {note}")
            };
            let ver = self.team.version;
            let working_others: Vec<String> = self
                .ordered_agents()
                .into_iter()
                .filter(|o| Self::is_working(o) && o.id != id)
                .map(|o| o.id.clone())
                .collect();
            for oid in working_others {
                self.push_mail(
                    &oid,
                    &format!("Note from Zenith: {who} {verb} {what} (blueprint v{ver}{note_suffix}). It is binding from now on.\n\n{sblock}"),
                    true,
                    false,
                    false,
                    None,
                );
                if let Some(om) = self.agents.get_mut(&oid) {
                    om.bp_seen = ver;
                }
            }
            self.push_mail(
                "main",
                &format!("Note from Zenith: {who} {verb} {what} (blueprint v{ver})."),
                true,
                false,
                false,
                None,
            );
            effects["step"] = json!(format!(
                "{} \u{00B7} {} \u{00B7} blueprint v{ver}",
                if is_contract { "Contract" } else { "Structure" },
                label_of(&agent_name)
            ));
            effects["planNote"] = json!({
                "by": id,
                "change": if note.is_empty() { format!("{verb} {what}") } else { note.to_string() },
            });
        }
        let shared_paths: Vec<String> = self
            .team
            .shared
            .iter()
            .filter(|s| s.owner == id)
            .map(|s| s.path.clone())
            .collect();
        effects["log"] = json!({
            "by": id,
            "version": self.team.version,
            "chars": text.len(),
            "shared": shared_paths,
        });
        let _ = ctx;
        effects
    }

    #[allow(clippy::too_many_lines)]
    pub fn blueprint_write(&mut self, caller: &str, args: &Value, ctx: &HostContext) -> Value {
        let text = args
            .get("text")
            .and_then(Value::as_str)
            .map_or("", str::trim);
        if text.is_empty() {
            return json!({ "error": "The text is empty." });
        }
        let note = one_line(args.get("note").and_then(Value::as_str).unwrap_or(""), 300);
        let agent_info = self
            .agents
            .get(caller)
            .map(|a| (a.architect, a.early, a.published));
        if ctx.talk_on
            && self.team.version > 0
            && note.is_empty()
            && agent_info.is_none_or(|(_, _, pubd)| pubd)
        {
            return json!({ "error": "Say what changed and why in note (one line): it goes into the plan's change log in the brain, where the team follows the rethinking." });
        }
        let missing_of = |team_shared: &[SharedFile], owner: &str, root: &str| -> Vec<String> {
            if root.is_empty() {
                return Vec::new();
            }
            team_shared
                .iter()
                .filter(|s| s.owner == owner && !Path::new(root).join(&s.path).exists())
                .map(|s| s.path.clone())
                .collect()
        };

        if let Some((arch, early, _)) = agent_info {
            if !arch && !early {
                let tail = if ctx.talk_on {
                    "To change the plan, say what should change in the thread \"Plan\" (brain_talk, to: \"lead\")."
                } else {
                    "Post what you fixed with board_post."
                };
                return json!({ "error": format!("Only the lead and a manager that sets the structure write the blueprint. {tail}") });
            }
            let queued: Vec<String> = self
                .ordered_agents()
                .into_iter()
                .filter(|o| o.status == "queued" && !o.tests && o.needs.iter().any(|x| x == caller))
                .map(|o| format!("{} {}", o.id, label_of(&o.name)))
                .collect();
            let shared_arg = args.get("shared").filter(|v| v.is_array());
            let eff = self.publish_structure(&ctx.root, caller, text, shared_arg, &note, ctx);
            let missing = missing_of(&self.team.shared, caller, &ctx.root);
            let started_note = if queued.is_empty() {
                "Everyone working was sent it.".to_string()
            } else {
                format!(
                    "Started: {}. Zenith brings you each one's report when it has finished.",
                    queued.join(", ")
                )
            };
            let miss_note = if missing.is_empty() {
                String::new()
            } else {
                format!(
                    " These shared files do not exist yet: {}. Write them now; the builders read them.",
                    missing.join(", ")
                )
            };
            return json!({
                "ok": true,
                "release": true,
                "result": format!("Published as part of blueprint v{}. {started_note}{miss_note}", self.team.version),
                "effects": eff,
            });
        }

        self.team.plan = clip_chars(text, PLAN_MAX);
        let goal_given = self.set_goal_internal(args);
        self.team.version += 1;
        if let Some(sh) = args.get("shared").filter(|v| v.is_array()) {
            self.set_shared(&ctx.root, "main", sh);
        }
        let mut told = 0usize;
        let ver = self.team.version;
        let note_part = if note.is_empty() {
            String::new()
        } else {
            format!("; {note}")
        };
        let g_part = if goal_given {
            format!("\n\n{}", self.goal_block(ctx.talk_on))
        } else {
            String::new()
        };
        let mail_text = format!(
            "Note from Zenith: the lead updated the plan (blueprint v{ver}{note_part}). It replaces the earlier one.\n\n{}{g_part}",
            self.team.plan
        );
        let working_ids: Vec<String> = self
            .ordered_agents()
            .into_iter()
            .filter(|o| Self::is_working(o))
            .map(|o| o.id.clone())
            .collect();
        for oid in working_ids {
            self.push_mail(&oid, &mail_text, true, false, false, None);
            if let Some(om) = self.agents.get_mut(&oid) {
                om.bp_seen = ver;
            }
            told += 1;
        }
        let missing = missing_of(&self.team.shared, "main", &ctx.root);
        let miss_note = if missing.is_empty() {
            String::new()
        } else {
            format!(
                " These shared files do not exist yet: {}.",
                missing.join(", ")
            )
        };
        let told_note = if told > 0 {
            format!("{told} working agent(s) were sent the update.")
        } else {
            "Every agent you start gets it word for word.".to_string()
        };
        json!({
            "ok": true,
            "result": format!("Blueprint v{ver} saved. {told_note}{miss_note}"),
            "effects": {
                "step": format!("Blueprint v{ver}"),
                "planNote": { "by": "lead", "change": if note.is_empty() { "the plan was written" } else { &note } },
                "log": { "version": ver, "chars": self.team.plan.len(), "told": told }
            }
        })
    }

    #[allow(clippy::too_many_lines)]
    pub fn post_fact(
        &mut self,
        caller: &str,
        args: &Value,
        skip: Option<&HashSet<String>>,
    ) -> Value {
        let text = args
            .get("text")
            .and_then(Value::as_str)
            .map_or("", str::trim);
        if text.is_empty() {
            return json!({ "error": "The post is empty." });
        }
        let norm_txt: String = text
            .to_lowercase()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        if let Some(same) = self.board_current().into_iter().find(|p| {
            let pt: String = p
                .text
                .to_lowercase()
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ");
            pt == norm_txt
        }) {
            return json!({
                "n": same.n,
                "duplicate": true,
                "note": format!("Already on the board as #{}; everyone working has it. Nothing new was posted.", same.n)
            });
        }
        let key =
            one_line(args.get("key").and_then(Value::as_str).unwrap_or(""), 60).to_lowercase();
        let evidence: Vec<String> = split_clean_lines(args.get("evidence").unwrap_or(&Value::Null))
            .into_iter()
            .take(6)
            .map(|x| clip_chars(&shown_path(&x), 200))
            .collect();
        self.team.posts += 1;
        let n = self.team.posts;
        let mut replace_nums: Vec<(u32, String)> = Vec::new();
        if !key.is_empty() {
            for p in &self.team.board {
                if p.superseded_by == 0 && p.key == key {
                    replace_nums.push((p.n, p.from.clone()));
                }
            }
        }
        if let Some(exp) = args.get("supersedes").and_then(Value::as_u64)
            && exp > 0
            && let Ok(exp32) = u32::try_from(exp)
            && let Some(p) = self
                .team
                .board
                .iter()
                .find(|x| x.n == exp32 && x.superseded_by == 0)
            && !replace_nums.iter().any(|(rn, _)| *rn == exp32)
        {
            replace_nums.push((p.n, p.from.clone()));
        }
        let p = BoardPost {
            n,
            from: caller.to_string(),
            who: self.who_is(caller),
            topic: one_line(args.get("topic").and_then(Value::as_str).unwrap_or(""), 40),
            key: key.clone(),
            evidence,
            text: clip_chars(text, POST_MAX),
            at: now_ms(),
            superseded_by: 0,
        };
        let p_line = Self::post_line(&p);
        for (rn, _) in &replace_nums {
            if let Some(old) = self.team.board.iter_mut().find(|x| x.n == *rn) {
                old.superseded_by = n;
            }
        }
        self.team.board.push(p.clone());
        if self.team.board.len() > BOARD_MAX {
            self.team.board.remove(0);
        }
        let rep_joined: Vec<String> = replace_nums.iter().map(|(rn, _)| rn.to_string()).collect();
        let tail = if replace_nums.is_empty() {
            String::new()
        } else {
            format!(
                "\nThis replaces #{}: build on this value from now on.",
                rep_joined.join(", #")
            )
        };
        let line = format!("Board {p_line}{tail}");
        let working_others: Vec<String> = self
            .ordered_agents()
            .into_iter()
            .filter(|o| Self::is_working(o) && o.id != caller)
            .map(|o| o.id.clone())
            .collect();
        for oid in working_others {
            if skip.is_none_or(|s| !s.contains(&oid)) {
                self.push_mail(&oid, &line, true, false, false, None);
            }
            if let Some(om) = self.agents.get_mut(&oid) {
                om.board_seen = n;
            }
        }
        let who_caller = self.who_is(caller);
        for (rn, old_from) in &replace_nums {
            if old_from == caller || old_from == "main" {
                continue;
            }
            if self.agents.get(old_from).is_some_and(Self::is_working) {
                self.push_mail(
                    old_from,
                    &format!("Note from Zenith: {who_caller} replaced the fact you posted as #{rn} with #{n}. Do not build on the old value any more; read the new one.\n{p_line}"),
                    false,
                    false,
                    false,
                    None,
                );
            }
        }
        if let Some(a) = self.agents.get_mut(caller) {
            a.board_seen = n;
            a.activity = "Posted to the board".to_string();
        }
        if self.agents.contains_key(caller) && skip.is_none_or(|s| !s.contains("main")) {
            self.push_mail("main", &line, true, false, false, None);
        }
        let rep_desc = if replace_nums.is_empty() {
            " Everyone working sees it at their next step; those who start later find it in their brief.".to_string()
        } else {
            format!(
                " It replaces #{}; everyone working was told.",
                rep_joined.join(", #")
            )
        };
        let caller_lbl = self
            .agents
            .get(caller)
            .map(|a| format!("{}: ", label_of(&a.name)))
            .unwrap_or_default();
        json!({
            "ok": true,
            "n": n,
            "result": format!("Posted as #{n}.{rep_desc}"),
            "effects": {
                "step": if skip.is_none() { Value::String(format!("Board \u{00B7} {caller_lbl}{}", one_line(&p.text, 90))) } else { Value::Null },
                "log": { "n": n, "from": caller, "key": if key.is_empty() { Value::Null } else { json!(key) }, "topic": if p.topic.is_empty() { Value::Null } else { json!(p.topic) }, "text": one_line(&p.text, 400) }
            }
        })
    }

    pub fn board_read(&self, talk_on: bool, plan_note_name: &str) -> String {
        let mates: Vec<String> = self
            .ordered_agents()
            .into_iter()
            .filter(|o| Self::is_pending(o) || o.status == "done")
            .map(Self::team_line)
            .collect();
        let history = if self.team.board.is_empty() {
            "# Board\n(nothing posted yet)".to_string()
        } else {
            let lines: Vec<String> = self
                .team
                .board
                .iter()
                .map(|p| {
                    let sup = if p.superseded_by > 0 {
                        format!(" (replaced by #{})", p.superseded_by)
                    } else {
                        String::new()
                    };
                    format!("{}{sup}", Self::post_line(p))
                })
                .collect();
            format!("# Board\n{}", lines.join("\n"))
        };
        let bp = self.blueprint_block(talk_on, plan_note_name);
        [
            if bp.is_empty() {
                "There is no blueprint yet.".to_string()
            } else {
                bp
            },
            if mates.is_empty() {
                String::new()
            } else {
                format!("# The team\n{}", mates.join("\n"))
            },
            history,
        ]
        .into_iter()
        .filter(|x| !x.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
    }

    #[allow(clippy::too_many_lines)]
    pub fn team_start_prepare(
        &mut self,
        caller: &str,
        args: &Value,
        ctx: &HostContext,
        limited_providers: &[String],
    ) -> Value {
        if caller != "main" {
            return json!({ "error": "Only the lead kicks off the team." });
        }
        let plan = args
            .get("plan")
            .and_then(Value::as_str)
            .map_or("", str::trim);
        if plan.is_empty() {
            return json!({ "error": "Not started: give the plan (ten lines at most)." });
        }
        let specs: Vec<&Value> = args
            .get("managers")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter(|m| m.is_object()).collect())
            .unwrap_or_default();
        if specs.is_empty() {
            return json!({ "error": "Not started: name the managers this job needs." });
        }
        if specs.len() > MAX_PENDING || self.agents.len() + specs.len() > MAX_AGENTS {
            return json!({ "error": format!("Not started: at most {MAX_PENDING} managers at once. Start the ones that have real work.") });
        }
        let mut taken = HashSet::new();
        let mut drafts = Vec::with_capacity(specs.len());
        for m in &specs {
            match self.draft("main", m, &mut taken, ctx, limited_providers) {
                Ok(d) => drafts.push(d),
                Err(e) => {
                    let lbl = one_line(
                        m.get("name")
                            .or_else(|| m.get("preset"))
                            .and_then(Value::as_str)
                            .unwrap_or(""),
                        40,
                    );
                    return json!({ "error": format!("Not started (manager \"{lbl}\"): {e} Nothing was started; send the whole call again.") });
                }
            }
        }
        let existing: Vec<&AgentRecord> = self.ordered_agents();
        let mut mine_links: Vec<Vec<usize>> = vec![Vec::new(); drafts.len()];
        let mut old_links: Vec<Vec<String>> = vec![Vec::new(); drafts.len()];
        for (i, d) in drafts.iter().enumerate() {
            if d.spec.beside {
                continue;
            }
            for r in &d.raw_needs {
                let key = unquote_ref(r);
                let hit_idx = drafts.iter().enumerate().find_map(|(k, x)| {
                    if k == i {
                        return None;
                    }
                    let same_preset = x.spec.preset == key
                        && drafts.iter().filter(|y| y.spec.preset == key).count() == 1;
                    if x.raw_name == key || x.spec.name.to_lowercase() == key || same_preset {
                        Some(k)
                    } else {
                        None
                    }
                });
                if let Some(j) = hit_idx {
                    if !mine_links[i].contains(&j) {
                        mine_links[i].push(j);
                    }
                    continue;
                }
                if let Some(n) = Self::find_agent_id(&existing, r) {
                    if !old_links[i].contains(&n.id) {
                        old_links[i].push(n.id.clone());
                    }
                    continue;
                }
                return json!({
                    "error": format!(
                        "Not started: manager \"{}\" needs \"{r}\", but no manager in this call or on the team has that name. Nothing was started; send the whole call again.",
                        d.spec.name
                    )
                });
            }
        }
        let raw_specs: Vec<DraftSpec> = drafts.iter().map(|d| d.spec.clone()).collect();
        if let Some(d_err) = self.drift_check(&raw_specs) {
            return d_err;
        }
        if let Some(gc_err) = self.goal_change(args) {
            return gc_err;
        }

        // Prepare plan-check summary for Node's async planCheck
        let mgr_key_parts: Vec<String> = {
            let mut ks: Vec<String> = raw_specs.iter().map(|s| s.name.to_lowercase()).collect();
            ks.sort();
            ks
        };
        let plan_key = mgr_key_parts.join("|");
        let need_plan_check =
            !self.main_request.is_empty() && !self.lead.plan_told.contains(&plan_key);
        let check_specs: Vec<Value> = raw_specs
            .iter()
            .map(|s| json!({ "name": s.name, "preset": s.preset, "task": s.task, "role": s.role }))
            .collect();
        json!({
            "ok": true,
            "needPlanCheck": need_plan_check,
            "planKey": plan_key,
            "planCheckSpecs": check_specs,
            "goalText": args.get("goal").and_then(Value::as_str).unwrap_or("")
        })
    }

    #[allow(clippy::too_many_lines)]
    pub fn team_start_commit(
        &mut self,
        args: &Value,
        ctx: &HostContext,
        limited_providers: &[String],
    ) -> Value {
        let plan = args
            .get("plan")
            .and_then(Value::as_str)
            .map_or("", str::trim);
        let specs: Vec<&Value> = args
            .get("managers")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter(|m| m.is_object()).collect())
            .unwrap_or_default();
        let mut taken = HashSet::new();
        let mut drafts = Vec::with_capacity(specs.len());
        for m in &specs {
            match self.draft("main", m, &mut taken, ctx, limited_providers) {
                Ok(d) => drafts.push(d),
                Err(e) => return json!({ "error": format!("Not started: {e}") }),
            }
        }
        let existing: Vec<&AgentRecord> = self.ordered_agents();
        let mut mine_links: Vec<Vec<usize>> = vec![Vec::new(); drafts.len()];
        let mut old_links: Vec<Vec<String>> = vec![Vec::new(); drafts.len()];
        for (i, d) in drafts.iter().enumerate() {
            if d.spec.beside {
                continue;
            }
            for r in &d.raw_needs {
                let key = unquote_ref(r);
                let hit_idx = drafts.iter().enumerate().find_map(|(k, x)| {
                    if k == i {
                        return None;
                    }
                    let same_preset = x.spec.preset == key
                        && drafts.iter().filter(|y| y.spec.preset == key).count() == 1;
                    if x.raw_name == key || x.spec.name.to_lowercase() == key || same_preset {
                        Some(k)
                    } else {
                        None
                    }
                });
                if let Some(j) = hit_idx {
                    if !mine_links[i].contains(&j) {
                        mine_links[i].push(j);
                    }
                } else if let Some(n) = Self::find_agent_id(&existing, r) {
                    if !old_links[i].contains(&n.id) {
                        old_links[i].push(n.id.clone());
                    }
                }
            }
        }

        // Tests-last auto-wiring
        let n = drafts.len();
        for i in 0..n {
            if drafts[i].spec.tests && mine_links[i].is_empty() && old_links[i].is_empty() {
                for (k, cand) in drafts.iter().enumerate() {
                    if k != i && !cand.spec.tests {
                        mine_links[i].push(k);
                    }
                }
            }
        }
        for i in 0..n {
            if !mine_links[i].is_empty()
                || !old_links[i].is_empty()
                || drafts[i].spec.tests
                || drafts[i].spec.after.is_empty()
            {
                continue;
            }
            for k in 0..n {
                if k != i
                    && drafts[i].spec.after.contains(&drafts[k].spec.preset)
                    && !dag_reaches(k, i, &mine_links, &mut HashSet::new())
                {
                    mine_links[i].push(k);
                }
            }
        }
        let mut color = vec![0u8; n];
        if (0..n).any(|i| dag_has_cycle(i, &mine_links, &mut color)) {
            return json!({ "error": "Not started: the needs form a circle (two managers each wait for the other). Decide who goes first; nothing was started." });
        }

        self.team.plan = clip_chars(plan, PLAN_MAX);
        let goal_given = self.set_goal_internal(args);
        let goal_fallback = !goal_given && self.team.goal.is_empty();
        if goal_fallback {
            self.team.goal = one_line(&self.main_request, 600);
            self.team.turn_goal = true;
        }
        self.team.version += 1;
        let ver = self.team.version;

        let mut made_ids = Vec::with_capacity(n);
        let mut ignored = Vec::new();
        for d in &drafts {
            if d.spec.beside && !d.raw_needs.is_empty() {
                ignored.push(d.spec.name.clone());
            }
            made_ids.push(self.create_agent(d.spec.clone(), Vec::new()));
        }
        for i in 0..n {
            let mut needs: Vec<String> =
                mine_links[i].iter().map(|&k| made_ids[k].clone()).collect();
            needs.extend(old_links[i].clone());
            if let Some(a) = self.agents.get_mut(&made_ids[i]) {
                a.needs = needs;
            }
        }

        let working_others: Vec<String> = self
            .ordered_agents()
            .into_iter()
            .filter(|o| Self::is_working(o) && !made_ids.contains(&o.id))
            .map(|o| o.id.clone())
            .collect();
        let g_part = if goal_given {
            format!("\n\n{}", self.goal_block(ctx.talk_on))
        } else {
            String::new()
        };
        let update_msg = format!(
            "Note from Zenith: the lead wrote a new plan (blueprint v{ver}).\n\n{}{g_part}",
            self.team.plan
        );
        for oid in working_others {
            self.push_mail(&oid, &update_msg, true, false, false, None);
            if let Some(om) = self.agents.get_mut(&oid) {
                om.bp_seen = ver;
            }
        }

        let mgr_labels: Vec<String> = made_ids
            .iter()
            .filter_map(|id| self.agents.get(id))
            .map(|a| {
                let s = if a.preset_title.is_empty() {
                    a.name.as_str()
                } else {
                    a.preset_title.as_str()
                };
                s.strip_suffix(" Manager").unwrap_or(s).to_string()
            })
            .collect();
        let mgr_bullet: Vec<String> = made_ids
            .iter()
            .filter_map(|id| self.agents.get(id))
            .map(|a| format!("{} {}", a.id, label_of(&a.name)))
            .collect();
        let manager_specs: Vec<Value> = made_ids
            .iter()
            .filter_map(|id| self.agents.get(id))
            .map(|a| {
                json!({
                    "id": a.id,
                    "name": a.name,
                    "title": a.preset_title,
                    "task": a.task,
                    "done": a.done,
                    "needs": a.needs,
                })
            })
            .collect();
        let managers_desc: Vec<Value> = made_ids
            .iter()
            .filter_map(|id| self.agents.get(id))
            .map(|a| self.describe_agent(a))
            .collect();
        let start_log_mgrs: Vec<Value> = made_ids
            .iter()
            .filter_map(|id| self.agents.get(id))
            .map(|a| json!({ "id": a.id, "name": a.name, "preset": a.preset, "needs": a.needs }))
            .collect();

        json!({
            "ok": true,
            "blueprint": format!("v{ver}"),
            "madeIds": made_ids,
            "managers": managers_desc,
            "managerSpecs": manager_specs,
            "ignoredBeside": if ignored.is_empty() { Value::Null } else { json!(Self::beside_text(&ignored)) },
            "goalFallback": goal_fallback,
            "goalLog": { "goal": self.team.goal, "success": self.team.success, "fallback": goal_fallback },
            "startLog": { "blueprint": ver, "plan_chars": self.team.plan.len(), "managers": start_log_mgrs },
            "step": format!("Team of {} \u{00B7} {}", made_ids.len(), mgr_labels.join(", ")),
            "planChange": if ctx.plan_note_name.is_empty() {
                format!("the first plan; started {}", mgr_bullet.join(", "))
            } else {
                format!("a new plan: started {}", mgr_bullet.join(", "))
            },
        })
    }

    pub fn spawn_prepare(
        &mut self,
        caller: &str,
        args: &Value,
        ctx: &HostContext,
        limited_providers: &[String],
    ) -> Value {
        if self.agents.len() >= MAX_AGENTS {
            return json!({ "error": format!("The team is full ({MAX_AGENTS} agents in this chat). Reuse a finished one with subagent_message.") });
        }
        if self.pending_children(caller).len() >= MAX_PENDING {
            return json!({ "error": format!("You already have {MAX_PENDING} at work or queued. Wait for some to finish first.") });
        }
        let mut taken = HashSet::new();
        let d = match self.draft(caller, args, &mut taken, ctx, limited_providers) {
            Ok(d) => d,
            Err(e) => return json!({ "error": format!("Not started: {e}") }),
        };
        if caller == "main"
            && let Some(drift) = self.drift_check(std::slice::from_ref(&d.spec))
        {
            return drift;
        }
        if !d.spec.beside {
            let existing = self.ordered_agents();
            for r in &d.raw_needs {
                if Self::find_agent_id(&existing, r).is_none() {
                    let team_list = if existing.is_empty() {
                        "nobody yet".to_string()
                    } else {
                        existing
                            .iter()
                            .map(|x| format!("{} {}", x.id, label_of(&x.name)))
                            .collect::<Vec<_>>()
                            .join(", ")
                    };
                    return json!({ "error": format!("Not started: nobody on the team is called \"{r}\" (needs). On the team: {team_list}.") });
                }
            }
        }
        let plan_key = d.spec.name.to_lowercase();
        let need_plan_check = caller == "main"
            && !self.main_request.is_empty()
            && !self.lead.plan_told.contains(&plan_key);
        json!({
            "ok": true,
            "needPlanCheck": need_plan_check,
            "planKey": plan_key,
            "planCheckSpecs": [{ "name": d.spec.name, "preset": d.spec.preset, "task": d.spec.task, "role": d.spec.role }],
        })
    }

    pub fn spawn_commit(
        &mut self,
        caller: &str,
        args: &Value,
        ctx: &HostContext,
        limited_providers: &[String],
        has_fork: bool,
        fork_len: usize,
    ) -> Value {
        if self.agents.len() >= MAX_AGENTS {
            return json!({ "error": format!("The team is full ({MAX_AGENTS} agents in this chat). Reuse a finished one with subagent_message.") });
        }
        if self.pending_children(caller).len() >= MAX_PENDING {
            return json!({ "error": format!("You already have {MAX_PENDING} at work or queued. Wait for some to finish first.") });
        }
        let mut taken = HashSet::new();
        let d = match self.draft(caller, args, &mut taken, ctx, limited_providers) {
            Ok(d) => d,
            Err(e) => return json!({ "error": format!("Not started: {e}") }),
        };
        let mut needs = Vec::new();
        if !d.spec.beside {
            let existing = self.ordered_agents();
            for r in &d.raw_needs {
                if let Some(n) = Self::find_agent_id(&existing, r)
                    && n.id != caller
                    && !needs.contains(&n.id)
                {
                    needs.push(n.id.clone());
                }
            }
        }
        let alone = self.pending_children(caller).is_empty();
        let singles = {
            let p = self.pace.entry(caller.to_string()).or_default();
            p.singles = if alone { p.singles + 1 } else { 0 };
            p.singles
        };
        let ignored_note = if d.spec.beside && !d.raw_needs.is_empty() {
            Some(Self::beside_text(std::slice::from_ref(&d.spec.name)))
        } else {
            None
        };
        let id = self.create_agent(d.spec, needs.clone());
        if has_fork && let Some(a) = self.agents.get_mut(&id) {
            a.has_fork = true;
        }
        let a_snap = self.agents.get(&id).cloned().expect("created");
        let desc = self.describe_agent(&a_snap);
        let running = self.pending_children(caller).len();
        let free = ctx.free_work.get(caller).map_or(&[][..], Vec::as_slice);
        let free_hint = if free.is_empty() {
            None
        } else {
            Some(Self::start_hint(caller, free))
        };
        let note = if free_hint.is_none() && alone && singles >= 2 {
            Some("Nothing else of yours was running when this one started, so it runs beside nothing. If other pieces can start without its result, start them now in this step (one spawn per piece; needs: [...] for one that has to wait for another).".to_string())
        } else {
            None
        };
        json!({
            "ok": true,
            "id": id,
            "describe": desc,
            "running": running,
            "free": free_hint,
            "note": note,
            "reproach": alone && singles >= 2,
            "ignoredBeside": ignored_note,
            "agentSpec": {
                "id": a_snap.id,
                "name": a_snap.name,
                "title": a_snap.preset_title,
                "task": a_snap.task,
                "done": a_snap.done,
                "needs": a_snap.needs,
                "preset": a_snap.preset,
            },
            "log": {
                "id": a_snap.id,
                "name": a_snap.name,
                "by": caller,
                "preset": if a_snap.preset.is_empty() { Value::Null } else { json!(a_snap.preset) },
                "needs": if needs.is_empty() { Value::Null } else { json!(needs) },
                "fork": if fork_len > 0 { json!(fork_len) } else { Value::Null },
            }
        })
    }

    pub fn describe_after_release(
        &mut self,
        ids: &[String],
        caller: &str,
        is_team_start: bool,
        reproach: bool,
        ctx: &HostContext,
    ) -> Value {
        if is_team_start {
            let managers_desc: Vec<Value> = ids
                .iter()
                .filter_map(|id| self.agents.get(id))
                .map(|a| self.describe_agent(a))
                .collect();
            let lane_note = self
                .lonely_main()
                .map_or_else(String::new, |(working, waiting)| {
                    Self::lane_text(&working, &waiting)
                });
            return json!({
                "managers": managers_desc,
                "laneNote": lane_note,
            });
        }
        let id = ids.first().map_or("", String::as_str);
        let desc = self
            .agents
            .get(id)
            .map_or(Value::Null, |a| self.describe_agent(a));
        let running = self.pending_children(caller).len();
        let free = ctx.free_work.get(caller).map_or(&[][..], Vec::as_slice);
        let free_hint = if free.is_empty() {
            None
        } else {
            Some(Self::start_hint(caller, free))
        };
        let note = if free_hint.is_none() && reproach {
            Some("Nothing else of yours was running when this one started, so it runs beside nothing. If other pieces can start without its result, start them now in this step (one spawn per piece; needs: [...] for one that has to wait for another).".to_string())
        } else {
            None
        };
        json!({
            "describe": desc,
            "running": running,
            "free": free_hint,
            "note": note,
        })
    }

    pub fn set_task_file(&mut self, id: &str, file: &str) {
        if let Some(a) = self.agents.get_mut(id) {
            a.task_file = file.to_string();
        }
    }

    #[allow(clippy::too_many_lines)]
    pub fn team_message(&mut self, caller: &str, args: &Value) -> Value {
        let Some(a) = self.agents.get(caller).cloned() else {
            return json!({ "error": "The lead writes to its managers with subagent_message." });
        };
        let text = args
            .get("text")
            .and_then(Value::as_str)
            .map_or("", str::trim);
        if text.is_empty() {
            return json!({ "error": "The message is empty." });
        }
        let to = unquote_ref(args.get("to").and_then(Value::as_str).unwrap_or(""));
        let pt = if a.preset_title.is_empty() {
            String::new()
        } else {
            format!(" ({})", a.preset_title)
        };
        let head = format!("Message from {} {}{pt}", a.id, label_of(&a.name));
        let others: Vec<&AgentRecord> = self
            .ordered_agents()
            .into_iter()
            .filter(|x| x.id != a.id)
            .collect();
        let mut targets: Vec<String> = Vec::new();
        let mut to_all = false;
        let mut back_id: Option<String> = None;

        if to.is_empty() || to == "boss" || to == "parent" || to == "manager" {
            targets.push(a.parent.clone());
        } else if matches!(to.as_str(), "lead" | "main" | "the lead" | "the main") {
            targets.push("main".to_string());
        } else if matches!(to.as_str(), "all" | "team" | "everyone") {
            to_all = true;
            targets.push("main".to_string());
            for o in others {
                if Self::is_working(o) {
                    targets.push(o.id.clone());
                }
            }
        } else {
            let Some(o) = Self::find_agent_id(&others, &to).cloned() else {
                let list = if others.is_empty() {
                    "nobody else".to_string()
                } else {
                    others
                        .iter()
                        .map(|x| format!("{} {}", x.id, label_of(&x.name)))
                        .collect::<Vec<_>>()
                        .join(", ")
                };
                let raw_to = args.get("to").and_then(Value::as_str).unwrap_or("");
                return json!({ "error": format!("No teammate \"{raw_to}\". On the team: {list}; or \"lead\".") });
            };
            if !Self::is_pending(&o) {
                if !a.reopen {
                    return json!({ "error": format!("{} {} has finished and no longer reads messages. Its files are final; if something in them has to change, tell the lead (to: \"lead\").", o.id, label_of(&o.name)) });
                }
                if o.reopens >= MAX_REOPENS {
                    return json!({ "error": format!("{} {} has been sent back {MAX_REOPENS} times already. Do not send it back again: fix what is small yourself and report what is still open.", o.id, label_of(&o.name)) });
                }
                if let Some(om) = self.agents.get_mut(&o.id) {
                    om.reopens += 1;
                }
                back_id = Some(o.id.clone());
            }
            targets.push(o.id);
        }

        let suffix = if to_all { " to everyone" } else { "" };
        for t in &targets {
            self.push_mail(
                t,
                &format!("{head}{suffix}:\n{text}"),
                false,
                false,
                false,
                None,
            );
        }
        let mut steps = Vec::new();
        if let Some(ref bid) = back_id {
            if let Some(me) = self.agents.get_mut(&a.id) {
                me.awaiting.insert(bid.clone());
            }
            if let Some(bm) = self.agents.get_mut(bid) {
                bm.reopened_by.clone_from(&a.id);
                steps.push(format!(
                    "{} sent work back to {}",
                    label_of(&a.name),
                    label_of(&bm.name)
                ));
            }
        } else if a.reopen
            && targets.len() == 1
            && targets[0] != "main"
            && let Some(trec) = self.agents.get(&targets[0]).cloned()
            && Self::is_working(&trec)
            && trec.parent != a.id
            && a.tests
        {
            if let Some(me) = self.agents.get_mut(&a.id) {
                me.awaiting.insert(trec.id.clone());
            }
            if let Some(tm) = self.agents.get_mut(&trec.id) {
                tm.reopened_by.clone_from(&a.id);
            }
        }
        if targets.iter().any(|t| t == "main") {
            steps.push(format!("Message from {}", label_of(&a.name)));
        }
        let act_to = if to_all {
            "the team".to_string()
        } else if targets[0] == "main" {
            "the lead".to_string()
        } else {
            self.agents
                .get(&targets[0])
                .map(|x| label_of(&x.name))
                .unwrap_or_default()
        };
        if let Some(me) = self.agents.get_mut(&a.id) {
            me.activity = format!("Message to {act_to}");
        }
        let to_who = if to_all {
            "everyone working, and the lead".to_string()
        } else {
            self.who_is(&targets[0])
        };
        let note = if back_id.is_some() {
            "It had finished and is back at work on this. Zenith tells you when it is done; check its fix then."
        } else {
            "Keep working on what you can; an answer arrives as a message."
        };
        json!({
            "result": { "delivered": true, "to": to_who, "note": note },
            "resumeId": back_id,
            "steps": steps,
            "log": { "from": a.id, "to": if to_all { "all" } else { &targets[0] }, "chars": text.len(), "reopened": back_id.is_some() }
        })
    }

    pub fn team_skills(&self, caller: &str) -> String {
        let rank = |o: &AgentRecord| -> u8 {
            if o.status == "queued" {
                0
            } else if Self::is_working(o) {
                1
            } else {
                2
            }
        };
        let state_word = |o: &AgentRecord| -> String {
            if o.status == "queued" {
                "queued".to_string()
            } else if Self::is_working(o) {
                if o.activity.is_empty() {
                    "working".to_string()
                } else {
                    format!("working: {}", one_line(&o.activity, 70))
                }
            } else {
                o.status.clone()
            }
        };
        let mut rows: Vec<&AgentRecord> = self
            .ordered_agents()
            .into_iter()
            .filter(|o| o.id != caller && o.status != "failed" && o.status != "stopped")
            .collect();
        rows.sort_by_key(|a| rank(a));
        if rows.is_empty() {
            return "Nobody else is on the team yet. Look again after a short wait.".to_string();
        }
        let formatted: Vec<String> = rows
            .into_iter()
            .map(|o| {
                let role_lbl = if !o.preset_title.is_empty() {
                    o.preset_title.clone()
                } else if o.role == "worker" {
                    format!("worker of {}", o.parent)
                } else {
                    "manager".to_string()
                };
                let sk = if o.skills.is_empty() {
                    "none".to_string()
                } else {
                    o.skills.join(", ")
                };
                let passes = if o.role == "manager" && o.delegate && !o.pass_skills.is_empty() {
                    format!(" \u{00B7} passes: {}", o.pass_skills.join(", "))
                } else {
                    String::new()
                };
                let mod_part = if let Some(m) = &o.model {
                    let disp = if m.name.is_empty() { &m.id } else { &m.name };
                    let eff = if o.effort.is_empty() {
                        String::new()
                    } else {
                        format!(" {}", o.effort)
                    };
                    format!(" \u{00B7} {disp}{eff}")
                } else {
                    String::new()
                };
                format!(
                    "- {} {}, {role_lbl} \u{00B7} {} \u{00B7} skills: {sk}{passes}{mod_part} \u{00B7} {}",
                    o.id,
                    label_of(&o.name),
                    state_word(o),
                    one_line(&o.task, 220)
                )
            })
            .collect();
        format!(
            "The team (id, name, role, state \u{00B7} skills \u{00B7} model \u{00B7} task). get_skill lists the skills you can give.\n{}",
            formatted.join("\n")
        )
    }

    #[allow(clippy::too_many_lines)]
    pub fn skill_give(&mut self, caller: &str, args: &Value, ctx: &HostContext) -> Value {
        if !self.agents.get(caller).is_some_and(|a| a.coach) {
            return json!({ "error": "Only the Efficiency and Quality Manager hands skills to other agents." });
        }
        let others: Vec<&AgentRecord> = self
            .ordered_agents()
            .into_iter()
            .filter(|x| x.id != caller)
            .collect();
        let raw_agent = args.get("agent").and_then(Value::as_str).unwrap_or("");
        let Some(o_id) = Self::find_agent_id(&others, raw_agent).map(|x| x.id.clone()) else {
            return json!({ "error": format!("No agent \"{raw_agent}\". team_skills lists them with their ids.") });
        };
        let raw_skill = args.get("skill").and_then(Value::as_str).unwrap_or("");
        let (known, _) = known_skill_ids(&ctx.skills, &[raw_skill.to_string()]);
        let Some(id) = known.first().cloned() else {
            return json!({ "error": format!("Unknown skill \"{raw_skill}\". get_skill lists them; a skill you found is saved with skill_save first.") });
        };
        let o = self.agents.get(&o_id).cloned().expect("exists");
        if !Self::is_pending(&o) {
            return json!({ "error": format!("{} {} has finished ({}): a skill changes nothing now.", o.id, label_of(&o.name), o.status) });
        }
        let k_obj = ctx
            .skills
            .iter()
            .find(|s| s.get("id").and_then(Value::as_str) == Some(id.as_str()));
        let k_title = k_obj
            .and_then(|s| s.get("title"))
            .and_then(Value::as_str)
            .unwrap_or(&id);
        let k_body = k_obj
            .and_then(|s| s.get("body"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let pass = args.get("pass_on").and_then(Value::as_bool) == Some(true)
            && o.role == "manager"
            && o.delegate;
        let had = o.skills.contains(&id);
        if had && (!pass || o.pass_skills.contains(&id)) {
            return json!({ "result": format!("{} {} already works by {id}.", o.id, label_of(&o.name)) });
        }
        if let Some(om) = self.agents.get_mut(&o_id) {
            if !had {
                om.skills.push(id.clone());
            }
            if pass && !om.pass_skills.contains(&id) {
                om.pass_skills.push(id.clone());
            }
        }
        let why = one_line(args.get("why").and_then(Value::as_str).unwrap_or(""), 300);
        if !had && Self::is_working(&o) {
            let who_caller = self.who_is(caller);
            let why_part = if why.is_empty() {
                String::new()
            } else {
                format!(": {why}")
            };
            let pass_note = if pass {
                " It is also in the set you pass to the workers you start from now on."
            } else {
                ""
            };
            let body_txt = if ctx.talk_on {
                zenith_harness::prompts::talk_words(k_body)
            } else {
                k_body.to_string()
            };
            self.push_mail(
                &o_id,
                &format!("Note from Zenith: {who_caller} gives you a skill for your task: \u{201C}{k_title}\u{201D} ({id}){why_part}.\nWork by it from now on; it adds to your skills and replaces none.{pass_note}\n\n{body_txt}"),
                true,
                false,
                false,
                None,
            );
        }
        if let Some(me) = self.agents.get_mut(caller) {
            me.activity = format!("Gave {id} to {o_id}");
        }
        let active_kids: Vec<String> = if pass {
            self.children_of(&o_id)
                .into_iter()
                .filter(|c| Self::is_working(c) && !c.skills.contains(&id))
                .map(|c| c.id.clone())
                .collect()
        } else {
            Vec::new()
        };
        let kids_note = if active_kids.is_empty() {
            String::new()
        } else {
            format!(
                " Active worker(s) already running do not inherit retroactively ({}): give to them directly too if relevant.",
                active_kids.join(", ")
            )
        };
        let when_read = if Self::is_working(&o) {
            ": it reads it at its next step."
        } else {
            ": it has it from its first step."
        };
        let workers_note = if pass {
            " Its workers get it too from now on."
        } else {
            ""
        };
        json!({
            "result": format!("Gave {id} to {o_id} {}{when_read}{workers_note}{kids_note}", label_of(&o.name)),
            "log": { "by": caller, "to": o_id, "skill": id, "why": if why.is_empty() { Value::Null } else { json!(why) }, "state": o.status }
        })
    }

    pub fn decision_grant(&mut self, caller: &str, args: &Value, decision_avail: bool) -> Value {
        if !decision_avail {
            return json!({ "error": "No decision model is connected (Settings > Model Providers)." });
        }
        if self.role_of(caller) == Some("worker") {
            return json!({ "error": "Only the lead and managers hand out the decision model." });
        }
        let Some(use_val) = args.get("use").and_then(Value::as_bool) else {
            return json!({ "error": "Say use: true or false." });
        };
        let target = args.get("agent").and_then(Value::as_str).unwrap_or("");
        let id = match self.resolve_agent(caller, target) {
            Ok(id) => id,
            Err(e) => return e,
        };
        if let Some(a) = self.agents.get_mut(&id) {
            a.decision = use_val;
            let name = a.name.clone();
            return json!({
                "result": if use_val {
                    format!("decision_ask is on for {id} {} from its next step.", label_of(&name))
                } else {
                    format!("decision_ask is off for {id} {}.", label_of(&name))
                }
            });
        }
        json!({ "error": "Unknown agent." })
    }

    #[allow(clippy::too_many_lines, clippy::too_many_arguments)]
    pub fn team_portions_init(
        &mut self,
        caller: &str,
        args: &Value,
        patterns: &[String],
        todo_items: &[String],
        all_items: &[String],
        already_done: usize,
        tpl_out: &str,
        truncated: bool,
        missing: &[String],
        ctx: &HostContext,
        limited_providers: &[String],
    ) -> Value {
        if caller != "main" {
            return json!({ "error": "Only the lead hands out portions." });
        }
        if !patterns.is_empty()
            && !patterns
                .iter()
                .any(|p| p.contains('*') || p.contains('?') || p.contains('[') || p.contains('{'))
        {
            let mut counts: BTreeMap<String, usize> = BTreeMap::new();
            for item in all_items {
                let ext = std::path::Path::new(item)
                    .extension()
                    .and_then(|e| e.to_str())
                    .map_or_else(
                        || "(no extension)".to_string(),
                        |e| format!(".{}", e.to_ascii_lowercase()),
                    );
                *counts.entry(ext).or_insert(0) += 1;
            }
            if counts.len() > 1 {
                let mut kind_list: Vec<(String, usize)> = counts.into_iter().collect();
                kind_list.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
                let key = patterns.join("|").to_lowercase();
                if !self.lead.kinds_told.contains(&key) {
                    self.lead.kinds_told.insert(key);
                    let pat0 = patterns[0].trim_end_matches(&['/', '\\'][..]);
                    let summary: Vec<String> = kind_list
                        .iter()
                        .map(|(ext, cnt)| format!("{cnt} {ext}"))
                        .collect();
                    return json!({
                        "error": format!(
                            "Not started: {} holds {} files, and every one would be an item. Name what the job works on with a glob (for example \"{pat0}/**/*{}\"). If all of them are meant, send the call again.",
                            patterns.join(", "),
                            summary.join(", "),
                            kind_list[0].0
                        )
                    });
                }
            }
        }
        if todo_items.is_empty() {
            return json!({
                "all_done": true,
                "items": all_items.len(),
                "note": format!("Every one of the {} items already has its output ({tpl_out}). Nothing to start: tell the user so.", all_items.len())
            });
        }
        if let Some(again) = self.goal_change(args) {
            return again;
        }
        let task = args
            .get("task")
            .and_then(Value::as_str)
            .map_or("", str::trim)
            .to_string();
        let asked_n = args
            .get("per")
            .and_then(Value::as_u64)
            .and_then(|n| usize::try_from(n).ok())
            .map_or(10, |n| n.clamp(1, MAX_PORTION_PER));
        let floor = if todo_items.len() >= 10 {
            PORTION_FLOOR
        } else {
            1
        };
        let ceil_cap = todo_items.len().div_ceil(MAX_PORTION_WORKERS / 2);
        let per = MAX_PORTION_PER.min(asked_n.max(floor).max(ceil_cap));
        let parallel = args
            .get("parallel")
            .and_then(Value::as_u64)
            .and_then(|n| usize::try_from(n).ok())
            .filter(|&n| n >= 1)
            .unwrap_or(PORTION_PARALLEL)
            .clamp(1, MAX_PENDING);

        let raw_model = json!({
            "skills": args.get("skills").cloned().unwrap_or(Value::Null),
            "model": args.get("model").cloned().unwrap_or(Value::Null),
            "level": args.get("level").cloned().unwrap_or(Value::Null),
            "effort": args.get("effort").cloned().unwrap_or(Value::Null),
        });
        let draft_args = json!({
            "name": args.get("name").and_then(Value::as_str).unwrap_or("Portions"),
            "task": format!("Portions: {}", one_line(&task, 400)),
            "done_when": ["every item has its output"],
            "skills": raw_model["skills"],
            "model": raw_model["model"],
            "level": raw_model["level"],
            "effort": raw_model["effort"],
        });
        let mut taken = HashSet::new();
        let mut d = match self.draft("main", &draft_args, &mut taken, ctx, limited_providers) {
            Ok(d) => d,
            Err(e) => return json!({ "error": format!("Not started: {e}") }),
        };
        d.spec.delegate = false;
        d.spec.alone = true;
        d.spec.preset_title = "Portions".to_string();
        d.spec.minutes = 0;

        let goal_given = self.set_goal_internal(args);
        if !goal_given && self.team.goal.is_empty() {
            self.team.goal = one_line(&self.main_request, 600);
        }
        self.team.turn_goal = true;
        self.team.plan = format!(
            "A job of {} items done in portions: each worker does the same work on its own portion, and Zenith checks the outputs.",
            all_items.len()
        );
        self.team.version += 1;

        let mut queue: VecDeque<Vec<String>> = VecDeque::new();
        for chunk in todo_items.chunks(per) {
            queue.push_back(chunk.to_vec());
        }
        let portions_total = queue.len();
        let job_id = self.create_agent(d.spec, Vec::new());
        let pjob = PortionJobState {
            task,
            output: tpl_out.to_string(),
            per,
            parallel,
            raw_model,
            commands: args.get("commands").and_then(Value::as_bool) == Some(true),
            all: all_items.to_vec(),
            total: all_items.len(),
            done_items: already_done,
            queue,
            portions_total,
            round: 1,
            spawned: 0,
            n: 0,
            finished: 0,
            bad: 0,
            lost: Vec::new(),
            skipped: BTreeMap::new(),
            halt: false,
            start_fails: 0,
            start_error: String::new(),
            capped: false,
        };
        if let Some(j) = self.agents.get_mut(&job_id) {
            j.status = "working".to_string();
            j.run_at = now_ms();
            j.activity = format!(
                "0 of {portions_total} portions \u{00B7} {already_done} of {} items",
                all_items.len()
            );
            j.portion_job = Some(pjob);
        }

        let mut out = serde_json::Map::new();
        out.insert("job".to_string(), json!(job_id));
        out.insert("items".to_string(), json!(all_items.len()));
        out.insert("already_done".to_string(), json!(already_done));
        out.insert("to_do".to_string(), json!(todo_items.len()));
        out.insert("portions".to_string(), json!(portions_total));
        out.insert("items_per_worker".to_string(), json!(per));
        out.insert("workers_at_once".to_string(), json!(parallel));
        if per != asked_n {
            let reason = if per == floor {
                format!(
                    ": a worker is a whole session, so it gets at least {PORTION_FLOOR} items when there are ten or more (it still does them one after the other)."
                )
            } else {
                format!(" so that the job fits in {MAX_PORTION_WORKERS} workers.")
            };
            out.insert(
                "raised".to_string(),
                json!(format!(
                    "Items per worker was raised from {asked_n} to {per}{reason}"
                )),
            );
        }
        if truncated {
            out.insert(
                "cut".to_string(),
                json!("Only the first 20000 items are taken."),
            );
        }
        if !missing.is_empty() {
            out.insert("matched_nothing".to_string(), json!(missing));
        }
        let check_target = if tpl_out.is_empty() {
            "their reports".to_string()
        } else {
            format!("that every item has {tpl_out}")
        };
        out.insert(
            "note".to_string(),
            json!(format!("Zenith starts the workers and checks {check_target} itself. Call subagent_wait: it returns when the whole job is over (or when it needs you). Do not look at the items, start managers or build anything meanwhile.")),
        );
        json!({
            "ok": true,
            "jobId": job_id,
            "result": Value::Object(out),
            "step": format!("Portions \u{00B7} {} items in {portions_total} portions", todo_items.len()),
            "goalLog": { "goal": self.team.goal, "success": self.team.success, "by": "team_portions" },
            "startLog": { "id": job_id, "items": all_items.len(), "todo": todo_items.len(), "portions": portions_total, "per": per, "parallel": parallel },
        })
    }

    pub fn portion_done(&mut self, worker_id: &str) -> Value {
        let Some((parent_id, status, error, report, items)) = self.agents.get(worker_id).map(|a| {
            (
                a.parent.clone(),
                a.status.clone(),
                a.error.clone(),
                a.report.clone(),
                a.items.clone(),
            )
        }) else {
            return Value::Null;
        };
        if let Some(wm) = self.agents.get_mut(worker_id) {
            wm.reported = true;
        }
        if self
            .agents
            .get(&parent_id)
            .is_none_or(|j| j.portion_job.is_none())
        {
            return Value::Null;
        }

        let mut slower_parallel = None;
        let mut skipped_pairs = Vec::new();
        for cap in SKIPPED_RE.captures_iter(&report) {
            if let (Some(p), Some(reason)) = (cap.get(1), cap.get(2)) {
                skipped_pairs.push((slashed(p.as_str()), one_line(reason.as_str(), 140)));
            }
        }
        if let Some(job) = self.agents.get_mut(&parent_id)
            && let Some(pj) = &mut job.portion_job
        {
            pj.finished += 1;
            if status != "done" {
                pj.bad += 1;
                pj.lost.extend(items);
                let low = error.to_lowercase();
                if status == "failed"
                    && pj.parallel > 2
                    && (low.contains("rate limit")
                        || low.contains("rate_limit")
                        || low.contains("too many requests")
                        || low.contains("429")
                        || low.contains("overloaded")
                        || low.contains("usage limit"))
                {
                    pj.parallel = pj.parallel.div_ceil(2).max(2);
                    slower_parallel = Some(pj.parallel);
                }
            }
            for (k, v) in skipped_pairs {
                pj.skipped.insert(k, v);
            }
        }
        let mut done_workers: Vec<(String, u64)> = self
            .ordered_agents()
            .into_iter()
            .filter(|c| c.parent == parent_id && c.portion && c.status == "done")
            .map(|c| (c.id.clone(), c.ended_at))
            .collect();
        done_workers.sort_by_key(|x| std::cmp::Reverse(x.1));
        let mut pruned = Vec::new();
        for (cid, _) in done_workers.into_iter().skip(PORTION_KEEP) {
            self.agents.remove(&cid);
            self.agent_order.retain(|x| x != &cid);
            pruned.push(cid);
        }
        if !pruned.is_empty() {
            self.todo_rev += 1;
        }
        let halt = self
            .agents
            .get(&parent_id)
            .and_then(|j| j.portion_job.as_ref())
            .is_none_or(|p| p.halt);
        json!({
            "jobId": parent_id,
            "slowerParallel": slower_parallel,
            "prunedWorkers": pruned,
            "shouldFeed": !halt,
        })
    }

    pub fn portion_step_next(
        &mut self,
        job_id: &str,
        missing_from_output: Option<Vec<String>>,
        done_count_from_output: Option<usize>,
    ) -> Value {
        let Some(job) = self.agents.get(job_id) else {
            return json!({ "action": "noop" });
        };
        if !Self::is_working(job) || job.portion_job.as_ref().is_none_or(|p| p.halt) {
            return json!({ "action": "noop" });
        }
        if let Some(d) = done_count_from_output
            && let Some(jm) = self.agents.get_mut(job_id)
            && let Some(pj) = &mut jm.portion_job
        {
            pj.done_items = d;
            let rnd = if pj.round > 1 {
                format!(" \u{00B7} round {}", pj.round)
            } else {
                String::new()
            };
            jm.activity = format!(
                "{} of {} portions \u{00B7} {d} of {} items{rnd}",
                pj.finished, pj.portions_total, pj.total
            );
        }
        let pending_kids = self.pending_children(job_id).len();
        let can_spawn = {
            let pj = self
                .agents
                .get(job_id)
                .unwrap()
                .portion_job
                .as_ref()
                .unwrap();
            !pj.queue.is_empty() && pending_kids < pj.parallel
        };
        if can_spawn {
            let Some(job_m) = self.agents.get_mut(job_id) else {
                return json!({ "action": "noop" });
            };
            let pj = job_m.portion_job.as_mut().unwrap();
            if pj.spawned >= MAX_PORTION_WORKERS {
                let mut rest: Vec<String> = pj.queue.drain(..).flatten().collect();
                pj.lost.append(&mut rest);
                pj.capped = true;
                return json!({ "action": "continue" });
            }
            let items = pj.queue.pop_front().unwrap();
            pj.spawned += 1;
            pj.n += 1;
            let n = pj.n;
            let total_p = pj.portions_total;
            let tpl = pj.output.clone();
            let goal = self.team.goal.clone();
            let task = pj.task.clone();
            let raw_model = pj.raw_model.clone();
            let commands = pj.commands;
            return json!({
                "action": "spawn",
                "n": n,
                "portionsTotal": total_p,
                "items": items,
                "task": task,
                "output": tpl,
                "goal": goal,
                "rawModel": raw_model,
                "commands": commands,
            });
        }
        let queue_empty = self
            .agents
            .get(job_id)
            .and_then(|j| j.portion_job.as_ref())
            .is_some_and(|p| p.queue.is_empty());
        if queue_empty && pending_kids == 0 {
            return self.portions_over(job_id, missing_from_output, done_count_from_output);
        }
        if let Some(d) = done_count_from_output {
            if let Some(jm) = self.agents.get_mut(job_id) {
                let pj = jm.portion_job.as_mut().unwrap();
                pj.done_items = d;
                let rnd = if pj.round > 1 {
                    format!(" \u{00B7} round {}", pj.round)
                } else {
                    String::new()
                };
                jm.activity = format!(
                    "{} of {} portions \u{00B7} {d} of {} items{rnd}",
                    pj.finished, pj.portions_total, pj.total
                );
            }
        }
        json!({ "action": "idle" })
    }

    #[allow(clippy::too_many_lines)]
    pub fn portions_over(
        &mut self,
        job_id: &str,
        missing_from_output: Option<Vec<String>>,
        done_count_from_output: Option<usize>,
    ) -> Value {
        let Some(job_m) = self.agents.get_mut(job_id) else {
            return json!({ "action": "noop" });
        };
        let Some(pj) = &mut job_m.portion_job else {
            return json!({ "action": "noop" });
        };
        let mut missing: Vec<String> = std::mem::take(&mut pj.lost);
        if let Some(out_missing) = missing_from_output {
            missing = out_missing;
        }
        let retry: Vec<String> = missing
            .iter()
            .filter(|x| pj.round == 1 || !pj.skipped.contains_key(&slashed(x)))
            .cloned()
            .collect();
        if pj.round == 1 {
            for x in &retry {
                pj.skipped.remove(&slashed(x));
            }
        }
        if !retry.is_empty()
            && pj.round < PORTION_ROUNDS
            && pj.spawned < MAX_PORTION_WORKERS
            && pj.start_fails < 3
        {
            pj.round += 1;
            let per = pj.per.div_ceil(2).max(5);
            pj.queue.clear();
            for c in retry.chunks(per) {
                pj.queue.push_back(c.to_vec());
            }
            pj.portions_total += pj.queue.len();
            let qlen = pj.queue.len();
            let rnd = pj.round;
            return json!({
                "action": "next_round",
                "round": rnd,
                "items": retry.len(),
                "portions": qlen,
            });
        }
        let done = done_count_from_output.unwrap_or_else(|| pj.total.saturating_sub(missing.len()));
        let skipped: Vec<String> = missing
            .iter()
            .filter(|x| pj.skipped.contains_key(&slashed(x)))
            .cloned()
            .collect();
        let lost = retry;
        let fmt_list = |xs: &[String], map: &BTreeMap<String, String>| -> String {
            let mut rows: Vec<String> = xs
                .iter()
                .take(15)
                .map(|x| {
                    let tail = map
                        .get(&slashed(x))
                        .map_or(String::new(), |r| format!(" ({r})"));
                    format!("- {x}{tail}")
                })
                .collect();
            if xs.len() > 15 {
                rows.push(format!("- \u{2026} {} more", xs.len() - 15));
            }
            rows.join("\n")
        };
        let mut parts = Vec::new();
        let head_prefix = if lost.is_empty() { "" } else { "INCOMPLETE: " };
        let out_desc = if pj.output.is_empty() {
            "been done".to_string()
        } else {
            format!("their output ({})", pj.output)
        };
        let rnd_s = if pj.round > 1 { "s" } else { "" };
        let bad_part = if pj.bad > 0 {
            format!(", {} of them failed or stopped", pj.bad)
        } else {
            String::new()
        };
        parts.push(format!(
            "{head_prefix}{done} of {} items have {out_desc}. {} workers in {} round{rnd_s}{bad_part}.",
            pj.total, pj.finished, pj.round
        ));
        if !skipped.is_empty() {
            parts.push(format!(
                "Skipped by the workers, with their reasons ({}):\n{}\nDo not do these yourself: tell the user which ones were skipped and why. Calling team_portions again with the same items does only what is still missing.",
                skipped.len(),
                fmt_list(&skipped, &pj.skipped)
            ));
        }
        if !lost.is_empty() {
            let cap_note = if pj.capped {
                format!("\nThe limit of {MAX_PORTION_WORKERS} workers for one job was reached.")
            } else {
                String::new()
            };
            let err_note = if pj.start_error.is_empty() {
                String::new()
            } else {
                format!("\nA worker could not start: {}", pj.start_error)
            };
            parts.push(format!(
                "No output and no reason ({}):\n{}{cap_note}{err_note}",
                lost.len(),
                fmt_list(&lost, &pj.skipped)
            ));
        }
        let report = parts.join("\n\n");
        job_m.report.clone_from(&report);
        job_m.activity.clear();
        json!({
            "action": "finish",
            "log": { "id": job_id, "done": done, "total": pj.total, "skipped": skipped.len(), "lost": lost.len(), "workers": pj.finished, "rounds": pj.round, "report": one_line(&report, 1500) }
        })
    }

    pub fn portion_record_spawn_error(&mut self, job_id: &str, items: Vec<String>, err: &str) {
        if let Some(jm) = self.agents.get_mut(job_id)
            && let Some(pj) = &mut jm.portion_job
        {
            pj.lost.extend(items);
            pj.start_error = if err.is_empty() {
                "could not start".to_string()
            } else {
                err.to_string()
            };
            pj.start_fails += 1;
            if pj.start_fails >= 3 {
                let mut rest: Vec<String> = pj.queue.drain(..).flatten().collect();
                pj.lost.append(&mut rest);
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn portion_worker_commit(
        &mut self,
        job_id: &str,
        n: usize,
        items: &[String],
        brief_text: &str,
        commands: bool,
        raw_model: &Value,
        ctx: &HostContext,
        limited_providers: &[String],
    ) -> Value {
        let valid = self.agents.get(job_id).is_some_and(|j| {
            Self::is_working(j) && j.portion_job.as_ref().is_some_and(|p| !p.halt)
        });
        if !valid {
            return json!({ "error": "job halted" });
        }
        let output = self
            .agents
            .get(job_id)
            .and_then(|j| j.portion_job.as_ref())
            .map_or("", |p| p.output.as_str());
        let check = if output.is_empty() {
            "its output".to_string()
        } else {
            format!("its output file ({output})")
        };
        let draft_args = json!({
            "name": format!("Portion {n}"),
            "task": brief_text,
            "done_when": [format!("each of your {} items has {check}, or is named in your report as skipped, with the reason", items.len())],
            "decision": false,
            "skills": raw_model["skills"],
            "model": raw_model["model"],
            "level": raw_model["level"],
            "effort": raw_model["effort"],
        });
        let mut taken = HashSet::new();
        let mut d = match self.draft(job_id, &draft_args, &mut taken, ctx, limited_providers) {
            Ok(d) => d,
            Err(e) => return json!({ "error": e }),
        };
        let mins = u32::try_from(items.len().div_ceil(2)).unwrap_or(3).max(3);
        d.spec.minutes = mins;
        let id = self.create_agent(d.spec, Vec::new());
        if let Some(a) = self.agents.get_mut(&id) {
            a.portion = true;
            a.commands = commands;
            a.portion_n = n;
            a.items = items.to_vec();
        }
        json!({
            "ok": true,
            "id": id,
            "log": { "id": id, "name": format!("Portion {n}"), "by": job_id, "portion": n, "items": items.len() }
        })
    }
}
