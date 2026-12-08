//! Role-filtered OpenAI/Zenith function tool schemas matching
//! `app/harness/tools.cjs`, `app/studios/shared.cjs`, and `app/studios/design/tools.cjs`.

use serde::Deserialize;
use serde_json::{Map, Value, json};

fn s_str(desc: &str) -> Value {
    json!({ "type": "string", "description": desc })
}

/// A description that only lists the enum says nothing the enum does not: drop it, keeping a "For init:" lead-in.
fn enum_desc(desc: &str, vals: &[&str]) -> String {
    let listed = vals.join(" | ");
    if desc == listed {
        return String::new();
    }
    match desc.split_once(": ") {
        Some((head, tail)) if tail == listed => format!("{head}."),
        _ => desc.to_string(),
    }
}

fn s_str_enum(desc: &str, vals: &[&str]) -> Value {
    let d = enum_desc(desc, vals);
    if d.is_empty() {
        json!({ "type": "string", "enum": vals })
    } else {
        json!({ "type": "string", "description": d, "enum": vals })
    }
}

fn s_str_enum_vec(desc: &str, vals: &[String]) -> Value {
    json!({ "type": "string", "description": desc, "enum": vals })
}

fn s_int(desc: &str, min: Option<i64>, max: Option<i64>) -> Value {
    let mut m = Map::new();
    m.insert("type".into(), json!("integer"));
    m.insert("description".into(), json!(desc));
    if let Some(v) = min {
        m.insert("minimum".into(), json!(v));
    }
    if let Some(v) = max {
        m.insert("maximum".into(), json!(v));
    }
    Value::Object(m)
}

fn s_bool(desc: &str) -> Value {
    json!({ "type": "boolean", "description": desc })
}

#[allow(clippy::needless_pass_by_value)]
fn s_arr(items: Value, desc: &str) -> Value {
    json!({ "type": "array", "items": items, "description": desc })
}

fn s_obj(props: Vec<(&str, Value)>, required: &[&str]) -> Value {
    let mut pm = Map::new();
    for (k, v) in props {
        pm.insert(k.to_string(), v);
    }
    json!({
        "type": "object",
        "properties": pm,
        "required": required,
        "additionalProperties": false,
    })
}

#[allow(clippy::needless_pass_by_value)]
fn def(name: &str, description: &str, parameters: Value) -> Value {
    let mut d = json!({
        "name": name,
        "description": description,
        "parameters": parameters,
    });
    lean(&mut d);
    d
}

/// Drop what a model never needs to read and every request pays for: the description of a
/// primitive array item (the array's own description says it) and empty descriptions.
fn lean(v: &mut Value) {
    match v {
        Value::Object(m) => {
            if m.get("description").and_then(Value::as_str) == Some("") {
                m.remove("description");
            }
            if m.get("type").and_then(Value::as_str) == Some("array")
                && let Some(Value::Object(items)) = m.get_mut("items")
                && matches!(
                    items.get("type").and_then(Value::as_str),
                    Some("string" | "integer" | "number" | "boolean")
                )
            {
                items.remove("description");
            }
            for x in m.values_mut() {
                lean(x);
            }
        }
        Value::Array(a) => a.iter_mut().for_each(lean),
        _ => {}
    }
}

pub fn shared_core_defs() -> Value {
    json!({
        "todo": def(
            "todo_write",
            "Visible multi-step checklist (replaces previous list); keep statuses current, skip for 1-step tasks.",
            s_obj(vec![(
                "todos",
                s_arr(
                    s_obj(vec![
                        ("content", s_str("Short imperative step.")),
                        ("status", s_str_enum("pending | in_progress | completed", &["pending", "in_progress", "completed"])),
                    ], &["content", "status"]),
                    "Complete list.",
                ),
            )], &["todos"]),
        ),
        "goal": def(
            "goal_update",
            "Report /goal status: \"complete\" after verifying, or \"blocked\" only if user input is needed.",
            s_obj(vec![
                ("status", s_str_enum("complete | blocked", &["complete", "blocked"])),
                ("summary", s_str("Result or exact blocker.")),
            ], &["status", "summary"]),
        ),
        "goal_set": def(
            "goal_set",
            "Set goal + 1-4 checks before your first edit/command/agent (not needed for chat-only replies, team_start, or team_portions).",
            s_obj(vec![
                ("goal", s_str("1-2 sentence end-state from user words.")),
                ("success_when", s_arr(s_str("Verifiable check."), "1-4 checks.")),
            ], &["goal"]),
        ),
        "present": def(
            "present",
            "Show clickable deliverable cards in chat for 1-4 final files (for 1 file, [name](path) in text works too).",
            s_obj(vec![(
                "files",
                s_arr(
                    s_obj(vec![
                        ("path", s_str("Workspace-relative path.")),
                        ("description", s_str("One-line description.")),
                    ], &["path"]),
                    "1-4 finished workspace files.",
                ),
            )], &["files"]),
        ),
        "ask_user": def(
            "ask_user",
            "Ask the user 1-4 short questions with clickable options in chat instead of guessing or listing choices in text. Pauses until answered.",
            s_obj(vec![
                ("title", s_str("Optional short heading.")),
                (
                    "questions",
                    s_arr(
                        s_obj(vec![
                            ("id", s_str("Short key, e.g. \"format\".")),
                            ("question", s_str("")),
                            (
                                "options",
                                s_arr(
                                    s_obj(vec![
                                        ("label", s_str("1-5 word choice.")),
                                        ("description", s_str("Optional brief hint.")),
                                    ], &["label"]),
                                    "2-6 short clickable options.",
                                ),
                            ),
                            ("multi", s_bool("Allow several (default false).")),
                            ("allow_custom", s_bool("Allow custom text (default true).")),
                        ], &["question", "options"]),
                        "",
                    ),
                ),
            ], &["questions"]),
        ),
        "request_workspace": def(
            "request_workspace",
            "Ask the user in chat to create or choose a project folder, when none is open and the task needs a real project (a multi-file app, an existing codebase). Pauses until they pick or cancel.",
            s_obj(vec![
                ("reason", s_str("One line: why a project folder is needed.")),
                ("suggested_name", s_str("Name to suggest for a new folder.")),
            ], &[]),
        ),
    })
}

/// Parameters passed from JS `tools.cjs` / `harness/index.cjs` to construct team/role schemas.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_excessive_bools)]
pub struct DeclaredRoleInput {
    pub role: String,
    #[serde(default)]
    pub delegate: bool,
    #[serde(default)]
    pub architect: bool,
    #[serde(default)]
    pub early: bool,
    #[serde(default)]
    pub coach: bool,
    #[serde(default)]
    pub brain_talk: bool,
    #[serde(default)]
    pub preset_ids: Vec<String>,
}

const KEY_HINT: &str =
    "single key this fixes (e.g. \"slide.width\"). Later post with same key replaces it.";

fn manager_props(required: &[&str], brief: bool, preset_ids: &[String]) -> Value {
    let as_desc = |d: &'static str| -> &'static str { if brief { "As in team_start." } else { d } };
    let preset_schema = if preset_ids.is_empty() {
        s_str(as_desc(
            "Preset id (brings role, method and skills); omit for a custom manager.",
        ))
    } else {
        s_str_enum_vec(
            as_desc(
                "Preset id (brings role, method and skills); omit for a custom manager.",
            ),
            preset_ids,
        )
    };
    let level_desc = as_desc("Omit; Zenith picks one step above the preset.");
    let effort_desc = as_desc("Omit; xhigh/max only for very hard work.");
    s_obj(
        vec![
            ("preset", preset_schema),
            (
                "role",
                s_str(as_desc(
                    "Without preset: 2-3 word role, e.g. \"Sound Manager\".",
                )),
            ),
            (
                "name",
                s_str(as_desc("2-4 word work area, e.g. \"Deck design\".")),
            ),
            (
                "task",
                s_str(as_desc(
                    "2-5 sentences: goal first, exclusions and output format; custom managers also need method and done_when.",
                )),
            ),
            (
                "done_when",
                s_arr(
                    s_str("Verifiable check."),
                    as_desc("1-4 concrete checks (run, open or read)."),
                ),
            ),
            (
                "files",
                s_arr(
                    s_str("Workspace-relative path or folder."),
                    as_desc("Paths only this manager writes."),
                ),
            ),
            (
                "needs",
                s_arr(
                    s_str("Manager name in this call or existing id."),
                    as_desc("Managers that must finish first; omit if ready now."),
                ),
            ),
            (
                "skills",
                s_arr(
                    s_str("Skill id."),
                    as_desc("Extra skills on top of preset, or full set if custom."),
                ),
            ),
            ("level", s_str_enum(level_desc, &["low", "medium", "high"])),
            ("model", s_str(as_desc("Omit to auto-pick, e.g. \"claude-code/sonnet\"."))),
            (
                "effort",
                s_str_enum(effort_desc, &["low", "medium", "high", "xhigh", "max"]),
            ),
        ],
        required,
    )
}

#[allow(clippy::too_many_lines)]
fn subagent_defs(role: &str, preset_ids: &[String]) -> Vec<Value> {
    let lead = role == "main";
    let kid = if lead { "manager" } else { "worker" };
    let kid_cap = if lead { "Manager" } else { "Worker" };
    let sample = if lead { "m1" } else { "m1.w1" };
    let agent = s_str(&format!(
        "{kid_cap} id (e.g. \"{sample}\") or name."
    ));
    let worker_schema = s_obj(
        vec![
            (
                "name",
                s_str("2-4 word piece name, e.g. \"Slides 1 to 3\"."),
            ),
            (
                "task",
                s_str(
                    "Exact deliverables, files to read first, names and numbers; reference blueprint/board instead of repeating.",
                ),
            ),
            (
                "done_when",
                s_arr(
                    s_str("Verifiable check."),
                    "1-4 concrete checks (run, open or read).",
                ),
            ),
            (
                "files",
                s_arr(
                    s_str("Workspace-relative path or folder."),
                    "Paths only this worker writes.",
                ),
            ),
            (
                "skills",
                s_arr(s_str("Skill id."), "Skill ids; omit for your standard set."),
            ),
            (
                "needs",
                s_arr(
                    s_str("Team id or name."),
                    "Agents whose results this worker needs first; omit if ready now.",
                ),
            ),
            (
                "level",
                s_str_enum("Omit; high only for the hardest piece.", &["low", "medium", "high"]),
            ),
            ("model", s_str("Omit to auto-pick, e.g. \"claude-code/sonnet\".")),
            (
                "effort",
                s_str_enum(
                    "Omit; xhigh/max only for very hard work.",
                    &["low", "medium", "high", "xhigh", "max"],
                ),
            ),
            (
                "decision",
                s_bool("Grant decision_ask (default true; false for pure build or write work)."),
            ),
        ],
        &["name", "task", "done_when"],
    );
    vec![
        def(
            "subagent_spawn",
            if lead {
                "Start another manager lane after kick-off (use when <2 lanes are active, starting independent cleanup/test/research/review lanes). Receives goal, plan, team, board. Runs in background; call all independent spawns in one step, never spawn-wait-spawn."
            } else {
                "Start a worker for an independent piece (runs in background). Call it once per piece, all in the same step, before waiting; use needs for dependencies. Worker does not see your chat; it gets task, checks, files, skills, blueprint, team, board and user request."
            },
            if lead {
                manager_props(&["name", "task"], true, preset_ids)
            } else {
                worker_schema
            },
        ),
        def(
            "subagent_fork",
            &format!(
                "Start a {kid} that begins from your own conversation so far (it already knows everything said and done), then does the task. For a piece that depends on that context; any other: spawn."
            ),
            s_obj(
                vec![
                    ("name", s_str("Short name.")),
                    ("task", s_str("What it does, on top of what it knows.")),
                    ("done_when", s_arr(s_str("Check."), "1-4 checks.")),
                    ("files", s_arr(s_str("Path."), "Paths it owns.")),
                ],
                &["name", "task", "done_when"],
            ),
        ),
        def(
            "subagent_message",
            &format!(
                "Steer a {kid} (correction, info, answer). Running reads at next step; finished resumes."
            ),
            s_obj(
                vec![
                    ("agent", agent.clone()),
                    ("text", s_str("Specific message with file/symbol names.")),
                ],
                &["agent", "text"],
            ),
        ),
        def(
            "subagent_status",
            &format!("{kid_cap} state, step and runtime; all without agent."),
            s_obj(vec![("agent", agent.clone())], &[]),
        ),
        def(
            "subagent_wait",
            &format!(
                "Wait for {kid}s; returns whenever a report or message arrives. Handle it, then wait again. Spawn all ready work first."
            ),
            s_obj(
                vec![
                    (
                        "agents",
                        s_arr(agent.clone(), "Subset to wait for; default all."),
                    ),
                    (
                        "timeout",
                        s_int("Seconds, default 600.", Some(5), Some(1800)),
                    ),
                ],
                &[],
            ),
        ),
        def(
            "subagent_result",
            &format!("Re-read a {kid}'s full report."),
            s_obj(vec![("agent", agent.clone())], &["agent"]),
        ),
        def(
            "subagent_stop",
            &format!(
                "Stop an unneeded or stuck {kid}{}.",
                if lead { " and its workers" } else { "" }
            ),
            s_obj(
                vec![("agent", agent), ("reason", s_str("Short reason."))],
                &["agent"],
            ),
        ),
    ]
}

/// Build team/board/subagent/blueprint tool schemas for `(role, opts)` cleanly.
#[allow(clippy::too_many_lines)]
pub fn declared_for_role(input: &DeclaredRoleInput) -> Vec<Value> {
    let role = input.role.as_str();
    if !matches!(role, "main" | "manager" | "worker") {
        return Vec::new();
    }
    let board: Vec<Value> = if input.brain_talk {
        vec![
            def(
                "brain_talk",
                "Write to a team brain thread (Talk/<topic>.md). Same topic continues the thread. `to` notifies named recipients (\"lead\", id, name, \"all\"); omit to notify thread participants (or starter on a new thread). `decide: true` broadcasts a binding fact others build on; pass `key` to replace a single revisable value. Flag broken plans in topic \"Plan\" to \"lead\". Not for progress.",
                s_obj(
                    vec![
                        (
                            "topic",
                            s_str("2-5 word subject, e.g. \"Plan\". Same topic = same thread."),
                        ),
                        (
                            "text",
                            s_str(
                                "Message with file/symbol names and numbers; decisions include reason.",
                            ),
                        ),
                        (
                            "to",
                            s_str("Recipients: \"lead\", id/name, comma list, or \"all\"."),
                        ),
                        ("decide", s_bool("true if decided and others build on it.")),
                        (
                            "key",
                            s_str(&format!(
                                "With decide: {}",
                                KEY_HINT.replace("post", "decision")
                            )),
                        ),
                        (
                            "evidence",
                            s_arr(
                                s_str("Path, URL or command proving it."),
                                "With decide: proof.",
                            ),
                        ),
                    ],
                    &["topic", "text"],
                ),
            ),
            def(
                "brain_talks",
                "Read team brain talks. Omit topic for plan link, roster, decisions and threads (open first); pass topic for full thread. Check before asking.",
                s_obj(
                    vec![(
                        "topic",
                        s_str("Thread topic or [[name]]; omit for overview."),
                    )],
                    &[],
                ),
            ),
        ]
    } else {
        vec![
            def(
                "board_post",
                "Broadcast a fact others build on (position, size, name, signature, data shape, finished file, plan deviation). Delivered at next step. Give a key for a single revisable value; not for progress updates.",
                s_obj(
                    vec![
                        ("text", s_str("Self-contained fact (names, numbers, file).")),
                        ("key", s_str(&format!("Optional: {KEY_HINT}"))),
                        ("topic", s_str("Optional 1-2 word topic.")),
                        (
                            "supersedes",
                            s_int("Optional earlier post number to replace.", Some(1), None),
                        ),
                        (
                            "evidence",
                            s_arr(s_str("Path, URL or command output proving it."), "Paths, URLs or command output that prove it."),
                        ),
                    ],
                    &["text"],
                ),
            ),
            def(
                "board_read",
                "Read current blueprint, team roster and all board posts.",
                s_obj(vec![], &[]),
            ),
        ]
    };

    let shared_arr = s_arr(
        s_str("Workspace-relative path."),
        "Paths you own holding shared values; others read them and are notified on change.",
    );
    let note = s_str("One-line change note on update.");

    if role == "main" {
        let mut out = vec![
            def(
                "team_start",
                "Start the team in one first-step call (plan + managers) for real multi-file builds; an answer that fits in your reply needs no team. Runs unblocked managers immediately and triggers dependent ones via needs.",
                s_obj(
                    vec![
                        (
                            "goal",
                            s_str(
                                "1-2 sentence end state, as the user would judge it.",
                            ),
                        ),
                        (
                            "success_when",
                            s_arr(
                                s_str("Job check."),
                                "2-5 concrete checks held against the reports at the end.",
                            ),
                        ),
                        (
                            "plan",
                            s_str(
                                "<=10 lines: deliverables, output form (web: index.html from disk), folder owners, order.",
                            ),
                        ),
                        (
                            "managers",
                            s_arr(
                                manager_props(&["name", "task"], false, &input.preset_ids),
                                "Lanes (3-6 incl. tidy/research/kritik), using presets where suitable.",
                            ),
                        ),
                    ],
                    &["goal", "plan", "managers"],
                ),
            ),
            def(
                "team_portions",
                "Batch same work across many existing items (tag, caption, translate, check N files); Zenith shards items across workers and checks outputs. No managers/plan; wait once with subagent_wait. Do not list files first or use for building.",
                s_obj(
                    vec![
                        (
                            "goal",
                            s_str(
                                "1-2 sentence end state, as the user would judge it.",
                            ),
                        ),
                        (
                            "success_when",
                            s_arr(
                                s_str("Job check."),
                                "2-5 concrete checks held against the reports at the end.",
                            ),
                        ),
                        (
                            "task",
                            s_str(
                                "Standalone per-item worker instructions (3-8 sentences: files to read, work, output form).",
                            ),
                        ),
                        (
                            "items",
                            s_arr(
                                s_str("Path, folder, or glob e.g. \"dataset/**/*.png\"."),
                                "Paths, folders or globs, e.g. \"dataset/**/*.png\" (Zenith expands them).",
                            ),
                        ),
                        (
                            "output",
                            s_str(
                                "Per-item output template e.g. \"{dir}/{stem}.txt\" ({dir},{stem},{name},{ext},{path}).",
                            ),
                        ),
                        (
                            "per",
                            s_int(
                                "Items/worker (default 20, max 40; >=5 when >=10 items).",
                                Some(1),
                                Some(40),
                            ),
                        ),
                        (
                            "parallel",
                            s_int("Concurrent workers (default 6).", Some(1), Some(10)),
                        ),
                        (
                            "commands",
                            s_bool("true only if shell/web needed; default files + view_image."),
                        ),
                        ("skills", s_arr(s_str("Skill id."), "Worker skills.")),
                        ("name", s_str("2-4 words.")),
                        (
                            "level",
                            s_str_enum("Omit; Zenith picks one step above the preset.", &["low", "medium", "high"]),
                        ),
                        ("model", s_str("Omit to auto-pick, e.g. \"claude-code/sonnet\".")),
                        (
                            "effort",
                            s_str_enum(
                                "Omit; xhigh/max only for very hard work.",
                                &["low", "medium", "high", "xhigh", "max"],
                            ),
                        ),
                    ],
                    &["goal", "task", "items"],
                ),
            ),
        ];
        out.extend(subagent_defs("main", &input.preset_ids));
        out.push(def(
            "blueprint_write",
            "Write or replace the job plan (deliverables, form, folder owners, order). Delivered to every agent; updates notify everyone working. Keep short; managers handle structure details.",
            s_obj(
                vec![
                    ("text", s_str("Full plan (replaces previous); ~10 lines.")),
                    ("goal", s_str("Only if the goal changed: new 1-2 sentence goal (replaces old goal and checks).")),
                    ("success_when", s_arr(s_str("One job check."), "With new goal: 2-5 checks.")),
                    ("shared", shared_arr),
                    ("note", note),
                ],
                &["text"],
            ),
        ));
        out.extend(board);
        return out;
    }

    let mut out = Vec::new();
    if role == "manager" && input.delegate {
        out.extend(subagent_defs("manager", &input.preset_ids));
    }
    if role == "manager" && (input.architect || input.early) {
        let desc = if input.architect {
            "Publish build structure and contract: files and owners, exact exported/used names and signatures, shared values, and visual/spatial coordinates, sizes and meeting points. Waiting managers start once published; update if contract changes."
        } else {
            "Publish your result as the contract the waiting managers build on (names, values, files: what they apply without asking you). They start the moment you do, and every agent gets it with its brief. Publish as soon as it is firm, then finish what is left; call again only if it changes."
        };
        let text_desc = if input.architect {
            "Full structure/contract (replaces previous); exact names and numbers, no prose."
        } else {
            "The contract (replaces your last one): exact names, values and files, no prose."
        };
        out.push(def(
            "blueprint_write",
            desc,
            s_obj(
                vec![
                    ("text", s_str(text_desc)),
                    ("shared", shared_arr),
                    ("note", note),
                ],
                &["text"],
            ),
        ));
    }
    if role == "manager" && input.coach {
        out.push(def(
            "team_skills",
            "List team agents with id, name, preset, state, current action, skills and task. Check for missing skills, and again after wait.",
            s_obj(vec![], &[]),
        ));
        out.push(def(
            "skill_give",
            "Give a skill (from get_skill) to a running or queued agent; applied at its next step without blocking. Give only when it changes its next action.",
            s_obj(
                vec![
                    ("agent", s_str("Agent id (e.g. \"m2\", \"m2.w1\") or exact name.")),
                    ("skill", s_str("Skill id.")),
                    ("why", s_str("One line: how to apply this skill first.")),
                    ("pass_on", s_bool("Manager only: add to standard skills passed to new workers.")),
                ],
                &["agent", "skill"],
            ),
        ));
    }
    if !input.brain_talk {
        out.push(def(
            "team_message",
            "Message a teammate or lead without stopping: unanswered brief questions, edits in another's file, shared problems. Keep working; reply arrives as a message.",
            s_obj(
                vec![
                    ("to", s_str("\"lead\", teammate id/name, or \"all\". Default: starter.")),
                    ("text", s_str("Specific message with file and symbol names.")),
                ],
                &["text"],
            ),
        ));
    }
    out.push(def(
        "team_wait",
        "Wait until a needed teammate finishes (immediate if already done), returning their report and files. Do independent work first; never poll with shell or read.",
        s_obj(
            vec![
                ("for", s_str("Teammate id (e.g. \"m2\") or exact name.")),
                ("timeout", s_int("Seconds, default 300.", Some(5), Some(900))),
            ],
            &["for"],
        ),
    ));
    out.extend(board);
    out
}
