//! Stateful multi-agent swarm orchestrator (`app/swarm.cjs` core in pure safe Rust).
//!
//! Manages the agent tree (`main` lead, managers `m1..`, workers `m1.w1..`), dependency DAG,
//! blueprint/structure/shared-file versioning, deduplicated fact board, urgent vs FYI mail
//! inboxes, file ownership & stale-read notices, drift/goal gates, portions job queueing,
//! repeat-call & error-streak detection, token usage & step logs, and brief/prompt synthesis.

pub mod brief;
mod host;
pub mod rpc;
pub mod runtime;
pub mod tools;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

pub const MAX_AGENTS: usize = 60;
pub const MAX_PORTION_WORKERS: usize = 600;
pub const PORTION_ROUNDS: u32 = 3;
pub const PORTION_PARALLEL: usize = 6;
pub const PORTION_KEEP: usize = 8;
pub const PORTION_FLOOR: usize = 5;
pub const MAX_PENDING: usize = 10;
pub const WAIT_DEFAULT: u64 = 600;
pub const WAIT_MAX: u64 = 1800;
pub const SOFT_CALLS: u32 = 120;
pub const HARD_CALLS: u32 = 160;
pub const WORKER_MINUTES: u32 = 5;
pub const MAX_FAILOVERS: u32 = 2;
pub const MAX_REOPENS: u32 = 3;
pub const PLAN_MAX: usize = 6000;
pub const STRUCTURE_MAX: usize = 16000;
pub const POST_MAX: usize = 2000;
pub const BOARD_MAX: usize = 150;
pub const MAIL_MAX: usize = 20000;
pub const HANDOVER_MAX: usize = 6000;
pub const BOARD_CHARS: usize = 5000;
pub const LEAD_LINES: usize = 60;
pub const LEAD_CHARS: usize = 4000;
pub const BARREN_LIMIT: u32 = 2;
pub const IDLE_TOLD: u32 = 4;
pub const STEP_LOG_MAX: usize = 400;
pub const MAX_PORTION_PER: usize = 40;

pub const SIDE_LANES: &str = "cleanup of code nobody is building, tests and docs written against the plan and its contract (the Cleanup Manager, preset tidy), tooling and scaffolding, research for the next stage, a review of the parts that are already finished, assets and data the builders will use";

/// Timestamp helper in epoch milliseconds.
pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

pub fn clip_chars(s: &str, max_chars: usize) -> String {
    if max_chars == 0 {
        return String::new();
    }
    let count = s.chars().count();
    if count <= max_chars {
        return s.to_string();
    }
    s.chars().take(max_chars).collect()
}

pub fn one_line(s: &str, n: usize) -> String {
    let squashed: String = s.split_whitespace().collect::<Vec<_>>().join(" ");
    let count = squashed.chars().count();
    if count <= n {
        squashed
    } else if n <= 1 {
        "\u{2026}".to_string()
    } else {
        let mut out: String = squashed.chars().take(n - 1).collect();
        out.push('\u{2026}');
        out
    }
}

pub fn one_or_cut(s: &str, n: usize) -> String {
    let t = s.trim();
    if t.chars().count() > n {
        let mut out: String = t.chars().take(n).collect();
        out.push_str("\n[\u{2026}cut]");
        out
    } else {
        t.to_string()
    }
}

pub fn shown_path(p: &str) -> String {
    p.split(['\r', '\n'])
        .next()
        .unwrap_or("")
        .replace('\\', "/")
}

pub fn norm_path(root: &str, p: &str) -> Option<String> {
    if root.is_empty() {
        return None;
    }
    let first = p.split(['\r', '\n']).next().unwrap_or("").trim();
    if first.is_empty() {
        return None;
    }
    let joined = PathBuf::from(root).join(first);
    let mut stack: Vec<std::ffi::OsString> = Vec::new();
    let mut prefix_root = String::new();
    let raw = joined.to_string_lossy();
    let sep_norm = raw.replace('\\', "/");
    // Lexical normalization matching Node path.resolve(root, first)
    let is_abs_win = sep_norm.len() >= 2 && sep_norm.as_bytes()[1] == b':';
    if is_abs_win {
        prefix_root = sep_norm[..2].to_string();
    } else if sep_norm.starts_with("//") {
        prefix_root = "//".to_string();
    } else if sep_norm.starts_with('/') {
        prefix_root = "/".to_string();
    }
    let tail = &sep_norm[prefix_root.len()..];
    for seg in tail.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            if !stack.is_empty() {
                stack.pop();
            }
        } else {
            stack.push(std::ffi::OsString::from(seg));
        }
    }
    let sep = if cfg!(windows) || root.contains('\\') || is_abs_win {
        "\\"
    } else {
        "/"
    };
    let mut res = if prefix_root.is_empty() {
        stack
            .iter()
            .map(|s| s.to_string_lossy())
            .collect::<Vec<_>>()
            .join(sep)
    } else if is_abs_win {
        format!(
            "{prefix_root}{sep}{}",
            stack
                .iter()
                .map(|s| s.to_string_lossy())
                .collect::<Vec<_>>()
                .join(sep)
        )
    } else {
        format!(
            "{prefix_root}{}",
            stack
                .iter()
                .map(|s| s.to_string_lossy())
                .collect::<Vec<_>>()
                .join(sep)
        )
    };
    if cfg!(windows) || root.contains('\\') || is_abs_win {
        res = res.to_lowercase();
    }
    Some(res)
}

pub fn within_path(x: &str, dir: &str) -> bool {
    if x == dir {
        return true;
    }
    let sep = if dir.contains('\\') { '\\' } else { '/' };
    if dir.ends_with(sep) {
        x.starts_with(dir)
    } else {
        x.starts_with(&format!("{dir}{sep}"))
    }
}

pub fn label_of(name: &str) -> String {
    format!("\u{201C}{name}\u{201D}")
}

pub fn unquote_ref(r: &str) -> String {
    r.trim()
        .trim_start_matches(['\u{201C}', '"', '\''])
        .trim_end_matches(['\u{201D}', '"', '\''])
        .to_lowercase()
}

pub fn split_clean_lines(v: &Value) -> Vec<String> {
    let raw_items: Vec<String> = match v {
        Value::Array(arr) => arr
            .iter()
            .filter_map(|x| x.as_str().map(String::from).or_else(|| Some(x.to_string())))
            .collect(),
        Value::String(s) => s.split('\n').map(String::from).collect(),
        _ => Vec::new(),
    };
    raw_items
        .into_iter()
        .map(|s| strip_list_prefix(&s).trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn strip_list_prefix(s: &str) -> &str {
    let t = s.trim_start();
    if let Some(rest) = t
        .strip_prefix("- ")
        .or_else(|| t.strip_prefix("* "))
        .or_else(|| t.strip_prefix("\u{2022} "))
    {
        return rest;
    }
    let bytes = t.as_bytes();
    let mut i = 0;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    if i > 0 && i < bytes.len() && (bytes[i] == b'.' || bytes[i] == b')') {
        return t[i + 1..].trim_start();
    }
    t
}

pub fn clean_role(raw: &str) -> String {
    let stripped: String = raw
        .chars()
        .map(|c| {
            if matches!(
                c,
                '\r' | '\n'
                    | '\t'
                    | '"'
                    | '\u{201C}'
                    | '\u{201D}'
                    | '\u{201E}'
                    | '`'
                    | '*'
                    | '_'
                    | '#'
            ) {
                ' '
            } else {
                c
            }
        })
        .collect();
    let collapsed: String = stripped.split_whitespace().collect::<Vec<_>>().join(" ");
    let clipped = clip_chars(&collapsed, 40);
    let mut chars = clipped.chars();
    match chars.next() {
        None => String::new(),
        Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
    }
}

#[allow(clippy::implicit_hasher)]
pub fn clean_name(
    raw: &str,
    task: &str,
    used_names: &HashSet<String>,
    extra_taken: &HashSet<String>,
) -> String {
    let stripped: String = raw
        .chars()
        .map(|c| {
            if matches!(
                c,
                '\r' | '\n'
                    | '\t'
                    | '"'
                    | '\u{201C}'
                    | '\u{201D}'
                    | '\u{201E}'
                    | '\''
                    | '`'
                    | '*'
                    | '_'
                    | '#'
            ) {
                ' '
            } else {
                c
            }
        })
        .collect();
    let mut n: String = stripped.split_whitespace().collect::<Vec<_>>().join(" ");
    if n.chars().count() < 2 {
        n = task
            .split_whitespace()
            .take(3)
            .collect::<Vec<_>>()
            .join(" ");
    }
    if n.chars().count() > 32 {
        let cut: String = n.chars().take(32).collect();
        if let Some((head, _)) = cut.rsplit_once(char::is_whitespace) {
            let trimmed = head.trim_end();
            n = if trimmed.is_empty() {
                cut
            } else {
                trimmed.to_string()
            };
        } else {
            n = cut;
        }
    }
    let mut chars = n.chars();
    let base = match chars.next() {
        None => "Subagent".to_string(),
        Some(c) => format!("{}{}", c.to_uppercase(), chars.as_str()),
    };
    let is_used = |cand: &str| {
        let low = cand.to_lowercase();
        used_names.contains(&low) || extra_taken.contains(&low)
    };
    if !is_used(&base) {
        return base;
    }
    let mut k = 2usize;
    loop {
        let cand = format!("{base} {k}");
        if !is_used(&cand) {
            return cand;
        }
        k += 1;
    }
}

pub fn args_sig(v: &Value, budget: usize) -> String {
    fn ser(v: &Value, rem: usize) -> String {
        if v.is_null() || !v.is_object() && !v.is_array() {
            if let Some(s) = v.as_str() {
                let len = s.chars().count();
                if len > 1000 {
                    let head: String = s.chars().take(200).collect();
                    let short_val = Value::String(format!("{head}\u{2026}#{len}"));
                    return clip_chars(&short_val.to_string(), rem);
                }
            }
            return clip_chars(&v.to_string(), rem);
        }
        if let Some(arr) = v.as_array() {
            let mut out = String::from("[");
            for (i, item) in arr.iter().enumerate() {
                if out.len() >= rem {
                    break;
                }
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&ser(item, rem.saturating_sub(out.len())));
            }
            out.push(']');
            return clip_chars(&out, rem);
        }
        if let Some(obj) = v.as_object() {
            let mut out = String::from("{");
            let mut first = true;
            for (k, val) in obj {
                if out.len() >= rem {
                    break;
                }
                if !first {
                    out.push(',');
                }
                first = false;
                let key_json = Value::String(k.clone()).to_string();
                out.push_str(&key_json);
                out.push(':');
                out.push_str(&ser(val, rem.saturating_sub(out.len())));
            }
            out.push('}');
            return clip_chars(&out, rem);
        }
        String::new()
    }
    ser(v, budget)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ModelRef {
    pub group: String,
    pub provider: String,
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct WantSpec {
    #[serde(rename = "ref")]
    pub model_ref: String,
    pub level: String,
    pub effort: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct MailEntry {
    pub text: String,
    pub fyi: bool,
    pub all_modes: bool,
    pub user: bool,
    pub callback_id: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BoardPost {
    pub n: u32,
    pub from: String,
    pub who: String,
    pub topic: String,
    pub key: String,
    pub evidence: Vec<String>,
    pub text: String,
    pub at: u64,
    #[serde(rename = "supersededBy")]
    pub superseded_by: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SharedFile {
    pub path: String,
    pub abs: String,
    pub owner: String,
}

#[derive(Debug, Clone, Default)]
pub struct TeamState {
    pub plan: String,
    pub goal: String,
    pub success: Vec<String>,
    pub structure: String,
    pub structure_by: String,
    pub version: u32,
    pub shared: Vec<SharedFile>,
    pub board: Vec<BoardPost>,
    pub posts: u32,
    pub barren: u32,
    pub turn_goal: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct UsageStats {
    #[serde(rename = "in")]
    pub input: u64,
    pub out: u64,
    pub requests: u64,
    pub exact: u64,
    pub cached: u64,
    #[serde(rename = "exactIn")]
    pub exact_in: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StepLogEntry {
    pub who: String,
    #[serde(rename = "in")]
    pub input: u64,
    pub out: u64,
    pub cached: Option<u64>,
    pub ms: Option<u64>,
    pub wait: u64,
    pub exact: bool,
}

#[derive(Debug, Clone, Default)]
pub struct PaceEntry {
    pub singles: u32,
    pub key: String,
    pub told: u32,
    pub lane_key: String,
    pub lanes: u32,
}

#[derive(Debug, Clone, Default)]
pub struct LeadFlags {
    pub held: bool,
    pub sigs: Vec<(String, u32)>,
    pub err_streak: u32,
    pub last_err_tool: String,
    pub goal_asks: u32,
    pub drift: HashSet<String>,
    pub goals_told: HashSet<String>,
    pub kinds_told: HashSet<String>,
    pub plan_told: HashSet<String>,
}

#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct MainOptions {
    #[serde(default)]
    pub delegate: bool,
    #[serde(default)]
    pub architect: bool,
    #[serde(default)]
    pub coach: bool,
    #[serde(default)]
    pub decision: bool,
    #[serde(default)]
    pub plan: bool,
    #[serde(default)]
    pub solo: bool,
    #[serde(default)]
    pub goal: bool,
    #[serde(default)]
    pub report: bool,
}

#[derive(Debug, Clone, Default)]
pub struct PortionJobState {
    pub task: String,
    pub output: String,
    pub per: usize,
    pub parallel: usize,
    pub raw_model: Value,
    pub commands: bool,
    pub all: Vec<String>,
    pub total: usize,
    pub done_items: usize,
    pub queue: VecDeque<Vec<String>>,
    pub portions_total: usize,
    pub round: u32,
    pub spawned: usize,
    pub n: usize,
    pub finished: usize,
    pub bad: usize,
    pub lost: Vec<String>,
    pub skipped: BTreeMap<String, String>,
    pub halt: bool,
    pub start_fails: u32,
    pub start_error: String,
    pub capped: bool,
}

#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Clone)]
pub struct AgentRecord {
    pub id: String,
    pub uid: String,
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
    pub contract: String,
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
    pub needs: Vec<String>,
    pub model: Option<ModelRef>,
    pub effort: String,
    pub level: String,
    pub status: String,
    pub activity: String,
    pub report: String,
    pub error: String,
    pub created_at: u64,
    pub run_at: u64,
    pub ended_at: u64,
    pub w_seq: u32,
    pub nags: u32,
    pub talk_nags: u32,
    pub hook_stops: u32,
    pub idle_stops: u32,
    pub nudges: u32,
    pub nudged_at: u64,
    pub reported: bool,
    pub blocked: bool,
    pub published: bool,
    pub calls: u32,
    pub looks: u32,
    pub time_noted: bool,
    pub failovers: u32,
    pub reopens: u32,
    pub waiting_for: String,
    pub inbox: Vec<MailEntry>,
    pub seen: Vec<String>,
    pub stale: HashSet<String>,
    pub known: HashSet<String>,
    pub awaiting: HashSet<String>,
    pub reopened_by: String,
    pub bp_seen: u32,
    pub board_seen: u32,
    pub wrote: Vec<(String, u64)>,
    pub usage: UsageStats,
    pub decisions: u64,
    pub checks: u64,
    pub sigs: Vec<(String, u32)>,
    pub loops: u32,
    pub err_streak: u32,
    pub last_err_tool: String,
    pub priority: usize,
    pub task_file: String,
    pub has_fork: bool,
    pub portion: bool,
    pub commands: bool,
    pub portion_n: usize,
    pub items: Vec<String>,
    pub portion_job: Option<PortionJobState>,
}

impl Default for AgentRecord {
    fn default() -> Self {
        Self {
            id: String::new(),
            uid: String::new(),
            role: String::new(),
            parent: "main".to_string(),
            name: String::new(),
            task: String::new(),
            preset: String::new(),
            preset_title: String::new(),
            preset_body: String::new(),
            delegate: false,
            architect: false,
            early: false,
            contract: String::new(),
            reopen: false,
            tests: false,
            coach: false,
            alone: false,
            beside: false,
            skills: Vec::new(),
            pass_skills: Vec::new(),
            after: Vec::new(),
            minutes: WORKER_MINUTES,
            want: WantSpec::default(),
            files: Vec::new(),
            owns: Vec::new(),
            done: Vec::new(),
            decision: true,
            needs: Vec::new(),
            model: None,
            effort: "medium".to_string(),
            level: "medium".to_string(),
            status: "queued".to_string(),
            activity: String::new(),
            report: String::new(),
            error: String::new(),
            created_at: now_ms(),
            run_at: 0,
            ended_at: 0,
            w_seq: 0,
            nags: 0,
            talk_nags: 0,
            hook_stops: 0,
            idle_stops: 0,
            nudges: 0,
            nudged_at: 0,
            reported: false,
            blocked: false,
            published: false,
            calls: 0,
            looks: 0,
            time_noted: false,
            failovers: 0,
            reopens: 0,
            waiting_for: String::new(),
            inbox: Vec::new(),
            seen: Vec::new(),
            stale: HashSet::new(),
            known: HashSet::new(),
            awaiting: HashSet::new(),
            reopened_by: String::new(),
            bp_seen: 0,
            board_seen: 0,
            wrote: Vec::new(),
            usage: UsageStats::default(),
            decisions: 0,
            checks: 0,
            sigs: Vec::new(),
            loops: 0,
            err_streak: 0,
            last_err_tool: String::new(),
            priority: 0,
            task_file: String::new(),
            has_fork: false,
            portion: false,
            commands: false,
            portion_n: 0,
            items: Vec::new(),
            portion_job: None,
        }
    }
}

/// Runtime context supplied by Node host on calls so pure orchestration avoids callbacks.
#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HostContext {
    #[serde(default)]
    pub root: String,
    #[serde(default)]
    pub brain_on: bool,
    #[serde(default)]
    pub talk_on: bool,
    #[serde(default)]
    pub decision_available: bool,
    #[serde(default)]
    pub studio: String,
    #[serde(default)]
    pub standing: String,
    #[serde(default)]
    pub project_notes: String,
    #[serde(default)]
    pub environment: String,
    #[serde(default)]
    pub plan_note_name: String,
    #[serde(default)]
    pub project_brief: String,
    #[serde(default)]
    pub workspace_map: String,
    #[serde(default)]
    pub roster_text: String,
    #[serde(default)]
    pub compact_skills: String,
    #[serde(default)]
    pub open_talk_block: String,
    #[serde(default)]
    pub talk_overview: String,
    #[serde(default)]
    pub brain_prompt_manager: String,
    #[serde(default)]
    pub brain_prompt_worker: String,
    #[serde(default)]
    pub free_work: HashMap<String, Vec<Value>>,
    #[serde(default)]
    pub todos: HashMap<String, Vec<Value>>,
    #[serde(default)]
    pub open_tasks: HashMap<String, Vec<Value>>,
    #[serde(default)]
    pub task_briefs: HashMap<String, String>,
    #[serde(default)]
    pub open_threads: Vec<Value>,
    #[serde(default)]
    pub presets: Vec<Value>,
    #[serde(default)]
    pub skills: Vec<Value>,
    #[serde(default)]
    pub roster: Vec<Value>,
    #[serde(default)]
    pub running_jobs: Vec<Value>,
    #[serde(default)]
    pub main_active: bool,
}

#[derive(Debug, Default)]
pub struct SwarmEngine {
    pub agents: BTreeMap<String, AgentRecord>,
    pub agent_order: Vec<String>,
    pub team: TeamState,
    pub m_seq: u32,
    pub main_model: Option<ModelRef>,
    pub main_opts: MainOptions,
    pub main_request: String,
    pub main_inbox: Vec<MailEntry>,
    pub lead: LeadFlags,
    pub pace: HashMap<String, PaceEntry>,
    pub step_log: Vec<StepLogEntry>,
    pub main_usage: UsageStats,
    pub main_decisions: u64,
    pub lead_wrote: Vec<(String, u64)>,
    pub todo_rev: u64,
    pub last_settle_at: u64,
    pub next_callback_id: u64,
    pub main_running: bool,
}

impl SwarmEngine {
    pub fn ordered_agents(&self) -> Vec<&AgentRecord> {
        self.agent_order
            .iter()
            .filter_map(|id| self.agents.get(id))
            .collect()
    }

    pub fn is_working(a: &AgentRecord) -> bool {
        a.status == "working"
    }

    pub fn is_pending(a: &AgentRecord) -> bool {
        a.status == "working" || a.status == "queued"
    }

    /// The request priority of an agent's turns (higher is served first when a provider's slots are full):
    /// the critical path first. An agent that queued agents wait for (they name it, or its manager, in their
    /// needs) goes ahead by ten per waiting agent; a side lane (Efficiency, Cleanup, the skill coach) that nobody
    /// waits for goes behind the builders. Everyone else stays at 0, so a team without contention is unchanged.
    pub fn request_priority(&self, a: &AgentRecord) -> i64 {
        let mut waiting = 0i64;
        let mut cur = Some(a);
        let mut hops = 0;
        while let Some(x) = cur {
            let n = self
                .agents
                .values()
                .filter(|o| Self::is_pending(o) && o.needs.iter().any(|n| n == &x.id))
                .count();
            waiting = waiting.max(i64::try_from(n).unwrap_or(0));
            hops += 1;
            if hops > 6 || x.parent.is_empty() || x.parent == "main" {
                break;
            }
            cur = self.agents.get(&x.parent);
        }
        if waiting > 0 {
            return 10 * waiting.min(20);
        }
        let side = |x: &AgentRecord| x.coach || matches!(x.preset.as_str(), "efficiency" | "tidy");
        if side(a) || self.agents.get(&a.parent).is_some_and(side) {
            return -10;
        }
        0
    }

    pub fn is_descendant(&self, a: &AgentRecord, caller: &str) -> bool {
        if caller == "main" {
            return true;
        }
        let mut cur = a.parent.as_str();
        while !cur.is_empty() && cur != "main" {
            if cur == caller {
                return true;
            }
            cur = self.agents.get(cur).map_or("", |p| p.parent.as_str());
        }
        false
    }

    pub fn children_of(&self, caller: &str) -> Vec<&AgentRecord> {
        self.ordered_agents()
            .into_iter()
            .filter(|a| a.parent == caller)
            .collect()
    }

    pub fn pending_children(&self, caller: &str) -> Vec<&AgentRecord> {
        self.children_of(caller)
            .into_iter()
            .filter(|a| Self::is_pending(a))
            .collect()
    }

    pub fn who_is(&self, caller: &str) -> String {
        if caller == "main" {
            return "the lead".to_string();
        }
        self.agents.get(caller).map_or_else(
            || caller.to_string(),
            |a| format!("{} {}", a.id, label_of(&a.name)),
        )
    }

    pub fn role_of(&self, caller: &str) -> Option<&str> {
        if caller == "main" {
            Some("main")
        } else {
            self.agents.get(caller).map(|a| a.role.as_str())
        }
    }

    pub fn seconds_of(a: &AgentRecord) -> u64 {
        if a.run_at == 0 {
            return 0;
        }
        let end = if a.ended_at > 0 { a.ended_at } else { now_ms() };
        (end.saturating_sub(a.run_at) + 500) / 1000
    }

    pub fn checks_of(&self, id: &str) -> u64 {
        let Some(a) = self.agents.get(id) else {
            return 0;
        };
        let mut total = a.checks;
        for c in self.ordered_agents() {
            if c.parent == id {
                total += self.checks_of(&c.id);
            }
        }
        total
    }

    pub fn dependents_of(&self, id: &str) -> usize {
        let mut seen = HashSet::new();
        seen.insert(id.to_string());
        let mut stack = vec![id.to_string()];
        let mut n = 0usize;
        while let Some(cur) = stack.pop() {
            for o in self.agents.values() {
                if seen.contains(&o.id) || !o.needs.iter().any(|x| x == &cur) {
                    continue;
                }
                seen.insert(o.id.clone());
                n += 1;
                stack.push(o.id.clone());
            }
        }
        n
    }

    pub fn ready_for(&self, consumer: &AgentRecord, need: Option<&AgentRecord>) -> bool {
        let Some(n) = need else {
            return true;
        };
        if !Self::is_pending(n) {
            return true;
        }
        (n.architect || n.early) && n.published && !consumer.tests
    }

    pub fn find_agent_id<'a>(list: &[&'a AgentRecord], r: &str) -> Option<&'a AgentRecord> {
        let low = unquote_ref(r);
        list.iter()
            .copied()
            .find(|x| x.id.to_lowercase() == low)
            .or_else(|| list.iter().copied().find(|x| x.name.to_lowercase() == low))
    }

    pub fn reset(&mut self) {
        self.agents.clear();
        self.agent_order.clear();
        self.team = TeamState::default();
        self.m_seq = 0;
        self.main_inbox.clear();
        self.lead = LeadFlags::default();
        self.pace.clear();
        self.step_log.clear();
        self.main_usage = UsageStats::default();
        self.main_decisions = 0;
        self.lead_wrote.clear();
        self.todo_rev += 1;
        self.last_settle_at = 0;
    }

    pub fn begin(&mut self, model: Option<ModelRef>, opts: &MainOptions, request: &str) {
        self.main_model = model;
        self.main_opts = opts.clone();
        self.main_request = clip_chars(request.trim(), 8000);
        self.team.turn_goal = opts.goal;
        self.lead.goal_asks = 0;
        self.lead.held = false;
        self.lead.sigs.clear();
        self.lead.err_streak = 0;
        self.lead.last_err_tool.clear();
        self.main_running = true;
    }

    pub fn end(&mut self) {
        self.main_running = false;
    }
}
