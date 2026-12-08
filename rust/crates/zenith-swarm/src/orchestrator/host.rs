use super::{SwarmEngine, clip_chars, label_of};
use serde_json::{Value, json};
use std::fmt::Write as _;
use zenith_core::textutil::{name_of, one_line};

fn text<'a>(value: &'a Value, field: &str) -> &'a str {
    value[field].as_str().unwrap_or_default()
}

fn array(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

fn line(value: &Value, limit: usize) -> String {
    match value {
        Value::String(s) => one_line(s, Some(limit)),
        Value::Null => String::new(),
        other => one_line(&other.to_string(), Some(limit)),
    }
}

fn join_strings(values: &Value) -> String {
    array(values)
        .iter()
        .filter_map(Value::as_str)
        .collect::<Vec<_>>()
        .join(", ")
}

impl SwarmEngine {
    pub(super) fn plan_check_prompt(&self, p: &Value) -> Value {
        if self.main_request.is_empty() {
            return Value::Null;
        }
        let managers: Vec<_> = array(&p["specs"])
            .iter()
            .filter(|spec| text(spec, "role") == "manager")
            .collect();
        if managers.is_empty() {
            return Value::Null;
        }
        let mut names: Vec<_> = managers
            .iter()
            .map(|s| text(s, "name").to_lowercase())
            .collect();
        names.sort();
        let key = p["key"]
            .as_str()
            .filter(|key| !key.is_empty())
            .map_or_else(|| names.join("|"), String::from);
        if self.lead.plan_told.contains(&key) {
            return Value::Null;
        }
        let roster = array(&p["roster"]);
        let cheapest = |group| {
            roster
                .iter()
                .filter(|model| text(model, "group") == group)
                .min_by_key(|model| match text(model, "level") {
                    "low" => 0,
                    "high" => 2,
                    _ => 1,
                })
        };
        let model = cheapest("api")
            .or_else(|| cheapest("subs"))
            .unwrap_or(&p["model"]);
        if model.is_null() {
            return Value::Null;
        }
        let goal = p["goal"]
            .as_str()
            .filter(|goal| !goal.is_empty())
            .unwrap_or(&self.team.goal);
        let goal = one_line(goal, Some(600));
        let goal = if goal.is_empty() { "(none yet)" } else { &goal };
        let mut prompt = format!(
            "The user asked: {}\nThe goal: {goal}\nThe managers of the plan:",
            one_line(&self.main_request, Some(1500))
        );
        for spec in &managers {
            let _ = write!(prompt, "\n- {}", text(spec, "name"));
            let preset = text(spec, "preset");
            if !preset.is_empty() {
                let _ = write!(prompt, " [{preset}]");
            }
            let _ = write!(prompt, ": {}", line(&spec["task"], 320));
        }
        let managers: Vec<_> = managers.iter().map(|spec| text(spec, "name")).collect();
        json!({ "key": key, "model": model, "prompt": prompt, "managers": managers })
    }

    pub(super) fn plan_check_result(&mut self, p: &Value) -> Value {
        let answer = text(p, "text");
        let Some(document) = answer
            .find('{')
            .zip(answer.rfind('}'))
            .and_then(|(start, end)| answer.get(start..=end))
            .and_then(|body| serde_json::from_str::<Value>(body).ok())
        else {
            return Value::Null;
        };
        let Some(rows) = document["extra"].as_array() else {
            return Value::Null;
        };
        let managers = array(&p["managers"]);
        let mut extra = Vec::new();
        let mut held = Vec::new();
        for row in rows {
            let Some(name) = row["name"].as_str().map(str::trim) else {
                continue;
            };
            if !managers.iter().any(|manager| {
                manager
                    .as_str()
                    .is_some_and(|s| s.to_lowercase() == name.to_lowercase())
            }) {
                continue;
            }
            let why = line(&row["why"], 160);
            let label = label_of(name);
            held.push(if why.is_empty() {
                label
            } else {
                format!("{label} ({why})")
            });
            extra.push(json!({ "name": name, "why": why }));
        }
        let error = if held.is_empty() {
            None
        } else {
            let key = text(p, "key");
            if !key.is_empty() {
                self.lead.plan_told.insert(key.to_owned());
            }
            let request = one_line(&self.main_request, Some(300));
            let subject = held.join(", ");
            let verb = if held.len() > 1 { "make" } else { "makes" };
            let suffix = if p["specCount"].as_u64().unwrap_or_default() > 1 {
                " (nothing was started)"
            } else {
                ""
            };
            Some(format!(
                "Not started: held against what the user asked ({request}), {subject} {verb} something they did not ask for. Start only what that needs. If a success_when check cannot be met without it, keep it and name that check in its task. Then send the same call again{suffix}."
            ))
        };
        json!({ "extra": extra, "error": error })
    }

    pub(super) fn plan_note(&self, p: &Value) -> Value {
        let team = &self.team;
        if team.version == 0 {
            return Value::Null;
        }
        let structure_by = if team.structure.is_empty() {
            String::new()
        } else {
            self.who_is(&team.structure_by)
        };
        let shared: Vec<_> = team
            .shared
            .iter()
            .map(|entry| {
                let owner = if entry.owner == "main" {
                    "lead"
                } else {
                    &entry.owner
                };
                json!({ "path": entry.path, "owner": owner })
            })
            .collect();
        json!({
            "request": self.main_request,
            "goal": team.goal,
            "success": team.success,
            "version": team.version,
            "plan": team.plan,
            "structure": team.structure,
            "structureBy": structure_by,
            "shared": shared,
            "change": p["change"],
            "by": p["by"],
        })
    }

    pub(super) fn task_mail(&self, ev: &Value) -> Value {
        let to = text(ev, "to");
        let by = text(ev, "by");
        if to.is_empty() || to == "user" || to == by {
            return Value::Null;
        }
        let id = text(ev, "id");
        let name = name_of(text(&ev["ref"], "path"));
        let body = line(&ev["text"], 160);
        match text(ev, "type") {
            "assigned" => {
                let from = self.who_is(by);
                json!(format!(
                    "Note from Zenith: {from} gave you {id} in [[{name}]]: {body}. brain_task claim it when you start it."
                ))
            }
            "ready" => {
                let because = join_strings(&ev["because"]);
                json!(format!(
                    "Note from Zenith: {id} in [[{name}]] can be taken now ({because} done): {body}"
                ))
            }
            _ => Value::Null,
        }
    }
}

pub(super) fn tool_cache_key(p: &Value, role: &str, flags: &Value, caller: &str) -> Value {
    let on = |key| flags[key].as_bool() == Some(true);
    let grant = !(on("solo") || on("plan"))
        && p["decisionAvailable"].as_bool() == Some(true)
        && (caller == "main" || (role == "manager" && on("delegate")));
    let key = json!([
        p["studio"],
        role,
        flags,
        grant,
        p["brainOn"],
        p["talkOn"],
        p["libraryRev"]
    ])
    .to_string();
    json!({ "key": key, "grant": grant })
}

pub(super) fn fork_history(raw: &Value) -> Value {
    let mut history: Vec<_> = array(raw)
        .iter()
        .filter(|m| (m.is_object() || m.is_array()) && text(m, "role") != "system")
        .collect();
    if let Some(index) = history
        .iter()
        .rposition(|m| text(m, "role") == "assistant" && !array(&m["tool_calls"]).is_empty())
    {
        let replies = &history[index + 1..];
        if !array(&history[index]["tool_calls"]).iter().all(|c| {
            replies
                .iter()
                .any(|r| text(r, "role") == "tool" && r.get("tool_call_id") == c.get("id"))
        }) {
            history.truncate(index);
        }
    }
    json!(history)
}

pub(super) fn team_start_reply(start: &Value, after: &Value, job: &str) -> Value {
    let mut note = String::new();
    let lane = text(after, "laneNote");
    if !lane.is_empty() {
        let _ = write!(note, "{lane} ");
    }
    note.push_str("Team at work. Call subagent_wait for incoming reports/messages; queued agents start by themselves. The user follows the job in the news column: post its first block with news_post now (the plan as steps, say), before you wait.");
    let ignored = text(start, "ignoredBeside");
    if !ignored.is_empty() {
        let _ = write!(note, " {ignored}");
    }
    if start["goalFallback"].as_bool() == Some(true) {
        note.push_str(" You gave no goal, so the user's request stands as the goal; set goal and success_when via blueprint_write.");
    }
    let managers = after
        .get("managers")
        .filter(|m| m.is_array())
        .unwrap_or(&start["managers"]);
    let mut reply = json!({ "blueprint": start["blueprint"], "managers": managers, "note": note });
    if !job.is_empty() {
        reply["task_lists"] = json!(format!(
            "Job list: [[{job}]]; each manager has its own list for workers (read with brain_tasks)."
        ));
    }
    reply
}

pub(super) fn spawn_reply(start: &Value, after: &Value, listed: &Value) -> Value {
    let mut reply = after
        .get("describe")
        .filter(|v| v.is_object())
        .unwrap_or(&start["describe"])
        .clone();
    if listed.is_object() {
        reply["task_list"] = json!(format!(
            "[[{}]] {}",
            text(listed, "name"),
            join_strings(&listed["ids"])
        ));
    }
    reply["running"] = after
        .get("running")
        .filter(|v| !v.is_null())
        .unwrap_or(&start["running"])
        .clone();
    if let Some(free) = after["free"].as_str().filter(|s| !s.is_empty()) {
        reply["free"] = json!(free);
    } else if let Some(note) = after["note"].as_str().filter(|s| !s.is_empty()) {
        reply["note"] = json!(note);
    }
    let ignored = text(start, "ignoredBeside");
    if !ignored.is_empty() {
        let note = text(&reply, "note");
        reply["note"] = if note.is_empty() {
            json!(ignored)
        } else {
            json!(format!("{note} {ignored}"))
        };
    }
    reply
}

const LOOKING_TOOLS: &[&str] = &[
    "read",
    "list",
    "glob",
    "grep",
    "view_image",
    "web_search",
    "image_search",
    "brain_search",
    "brain_read",
    "brain_list",
    "brain_tasks",
    "brain_talks",
    "board_read",
    "get_skill",
    "skill_get",
    "design_get",
    "manager_list",
    "manager_get",
    "subagent_status",
];

const SIMPLE_TOOLS: &[&str] = &[
    "goal_set",
    "blueprint_write",
    "board_post",
    "board_read",
    "team_message",
    "decision_grant",
    "team_skills",
    "skill_give",
    "subagent_status",
    "subagent_result",
    "subagent_stop",
    "subagent_message",
];

const ASYNC_TOOLS: &[&str] = &[
    "subagent_spawn",
    "subagent_fork",
    "subagent_wait",
    "team_wait",
    "team_start",
    "team_portions",
    "brain_talk",
    "brain_talks",
    "news_post",
];

pub(super) fn looks_only(name: &str, args: &Value, harness_looking: bool) -> bool {
    if LOOKING_TOOLS.contains(&name) || harness_looking {
        return true;
    }
    if name == "web_fetch" {
        return args
            .get("save_as")
            .is_none_or(|v| v.is_null() || v.as_str().is_some_and(str::is_empty) || v == false);
    }
    name.starts_with("mcp_")
        && (name.ends_with("_tools") || name.ends_with("_resources"))
        && name.len() > 10
}

pub(super) fn tool_kind(name: &str) -> &'static str {
    if SIMPLE_TOOLS.contains(&name) {
        "simple"
    } else if ASYNC_TOOLS.contains(&name) {
        "async"
    } else {
        "harness"
    }
}

pub(super) fn is_describer(caller: &str) -> bool {
    caller
        .strip_prefix("vision:")
        .is_some_and(|rest| !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()))
}

pub(super) fn normalize_tool_name(raw: &str) -> &str {
    raw.strip_prefix("mcp__zenith__").unwrap_or(raw)
}

pub(super) fn portions_validate(root: &str, args: &Value) -> Value {
    let task = args.get("task").and_then(Value::as_str).map_or("", str::trim);
    let patterns: Vec<String> = if let Some(arr) = args.get("items").and_then(Value::as_array) {
        arr.iter()
            .filter_map(|v| match v {
                Value::String(s) => Some(s.trim().to_string()),
                Value::Null => None,
                other => Some(other.to_string().trim().to_string()),
            })
            .filter(|s| !s.is_empty())
            .collect()
    } else {
        args.get("items")
            .and_then(Value::as_str)
            .unwrap_or("")
            .split('\n')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
            .collect()
    };
    if root.is_empty() {
        return json!({ "error": "Not started: no workspace folder is open." });
    }
    if task.is_empty() {
        return json!({ "error": "Not started: say what one worker does with each item (task)." });
    }
    if patterns.is_empty() {
        return json!({ "error": "Not started: name the items (items): files, folders or globs such as \"dataset/**/*.png\"." });
    }
    json!({ "ok": true, "task": task, "patterns": patterns })
}

pub(super) fn portions_check_found(found: &Value, patterns: &[String]) -> Value {
    let outside = array(&found["outside"]);
    if !outside.is_empty() {
        let joined = join_strings(&found["outside"]);
        return json!({ "error": format!("Not started: {joined} is outside the workspace; portions work on files of the workspace.") });
    }
    if array(&found["items"]).is_empty() {
        return json!({ "error": format!("Not started: nothing matches {}. Look with list or glob and send the call again.", patterns.join(", ")) });
    }
    json!({ "ok": true })
}

pub(super) fn format_tool_log(caller: &str, name: &str, args: &Value, ms: u64, result: &Value) -> Value {
    let err = result.as_object().and_then(|o| o.get("error"));
    let ok = err.is_none_or(|v| v.is_null() || v == false || v.as_str().is_some_and(str::is_empty));
    let mut entry = json!({ "by": caller, "name": name, "ms": ms });
    if let Some(p) = args.get("path").and_then(Value::as_str) {
        let first = p.split(['\r', '\n']).next().unwrap_or("").replace('\\', "/");
        entry["path"] = json!(clip_chars(&first, 200));
    }
    if !ok && let Some(e) = err {
        entry["failed"] = json!(line(e, 160));
    }
    json!({ "ok": ok, "log": entry })
}

pub(super) fn wrap_call_result(result: Value, notes: &[Value]) -> Value {
    if notes.is_empty() {
        return result;
    }
    if let Value::String(s) = result {
        let joined = notes
            .iter()
            .filter_map(Value::as_str)
            .collect::<Vec<_>>()
            .join("\n\n");
        return json!(format!("{s}\n\n[Read before you continue]\n{joined}"));
    }
    let mut obj = match result {
        Value::Object(map) => map,
        other => {
            let mut m = serde_json::Map::new();
            m.insert("result".to_string(), other);
            m
        }
    };
    obj.insert("read_before_you_continue".to_string(), Value::Array(notes.to_vec()));
    Value::Object(obj)
}

pub(super) fn format_hook_task_block(subject: &str, block: &str) -> String {
    let trimmed = block.trim_end_matches(['s', '.', '!', '?']);
    format!("A plugin hook does not accept \"{subject}\" as completed yet: {trimmed}. Do what it asks, then tick it off again.")
}

pub(super) fn is_blocked_report(text_val: &str) -> bool {
    let trimmed = text_val.trim_start();
    trimmed.len() >= 8 && trimmed[..8].eq_ignore_ascii_case("BLOCKED:")
}

pub(super) fn wait_timeout_mail(waiting_ids: &[String], wait_max_secs: u64) -> String {
    let mins = (wait_max_secs + 30) / 60;
    format!(
        "Still running after {mins} minutes: {}. Check on them, steer them, or finish without them and say so in your report.",
        waiting_ids.join(", ")
    )
}

pub(super) fn export_agents_with_history(
    records: Vec<Value>,
    msgs_map: &Value,
    cli_map: &Value,
    max_bytes: usize,
) -> Value {
    let out: Vec<Value> = records
        .into_iter()
        .map(|mut rec| {
            let id = rec["id"].as_str().unwrap_or("").to_string();
            let msgs = msgs_map
                .get(&id)
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let cli = cli_map
                .get(&id)
                .filter(|v| v.is_object())
                .cloned()
                .unwrap_or_else(|| json!({}));
            let serialized_len = serde_json::to_string(&msgs).map_or(usize::MAX, |s| s.len());
            let final_msgs = if serialized_len <= max_bytes {
                msgs
            } else {
                let mut trimmed = Vec::new();
                if let Some(first) = msgs.into_iter().next() {
                    trimmed.push(first);
                }
                let report = rec["report"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or("(no report)");
                trimmed.push(json!({ "role": "assistant", "content": report }));
                trimmed
            };
            if let Some(obj) = rec.as_object_mut() {
                obj.insert("cli".to_string(), cli);
                obj.insert("messages".to_string(), Value::Array(final_msgs));
            }
            rec
        })
        .collect();
    Value::Array(out)
}

pub(super) struct WaitStatus {
    pub all_ended: bool,
    pub any_ended: bool,
    pub urgent: bool,
}

pub(super) struct WaitEvalInput<'a> {
    pub kind: &'a str,
    pub status: WaitStatus,
    pub aborted: bool,
    pub last_settle_at: u64,
    pub now_ms: u64,
    pub began_ms: u64,
    pub quiet_ms: u64,
}

pub(super) fn eval_wait(input: &WaitEvalInput<'_>) -> Value {
    let WaitStatus {
        all_ended,
        any_ended,
        urgent,
    } = input.status;
    let aborted = input.aborted;
    match input.kind {
        // A finish wakes the waiter, but one that has just happened gets a short window for the next: agents
        // that end together are read in one round of the lead (or manager), not one round each. Everything
        // ended, a message, a stop, or a finish from before the wait began answers at once.
        "any" => {
            if all_ended || urgent || aborted {
                json!({ "done": true, "value": Value::Null })
            } else if any_ended {
                let since = input.now_ms.saturating_sub(input.last_settle_at);
                if input.quiet_ms == 0 || input.last_settle_at <= input.began_ms || since >= input.quiet_ms {
                    json!({ "done": true, "value": Value::Null })
                } else {
                    json!({ "done": false, "recheckMs": input.quiet_ms - since })
                }
            } else {
                json!({ "done": false })
            }
        }
        "for" => {
            if all_ended {
                json!({ "done": true, "value": true })
            } else if urgent {
                json!({ "done": true, "value": "message" })
            } else if aborted {
                json!({ "done": true, "value": false })
            } else {
                json!({ "done": false })
            }
        }
        "settled" => {
            if all_ended {
                json!({ "done": true, "value": true })
            } else if urgent {
                json!({ "done": true, "value": "message" })
            } else if aborted {
                json!({ "done": true, "value": false })
            } else if input.last_settle_at > input.began_ms {
                // a finish since the wait began: answer once it has been quiet that long, and look again
                // then on its own (no other agent may change anything meanwhile)
                let since = input.now_ms.saturating_sub(input.last_settle_at);
                if since >= input.quiet_ms {
                    json!({ "done": true, "value": "settled" })
                } else {
                    json!({ "done": false, "recheckMs": input.quiet_ms - since })
                }
            } else {
                json!({ "done": false })
            }
        }
        _ => json!({ "done": false }),
    }
}

pub(super) fn format_brain_talks(board_text: &str, plan_note_name: &str, overview: &str) -> String {
    let mut parts = Vec::new();
    if !board_text.is_empty() {
        parts.push(board_text.to_string());
    }
    if !plan_note_name.is_empty() {
        parts.push(format!(
            "# The plan note\n[[{plan_note_name}]] holds the blueprint with the reason for every change."
        ));
    }
    parts.push(if overview.is_empty() {
        "# Threads\n(no thread yet: start one with brain_talk)".to_string()
    } else {
        overview.to_string()
    });
    parts.join("\n\n")
}

impl SwarmEngine {
    pub(super) fn talk_prepare(
        &mut self,
        caller: &str,
        args: &Value,
        talk_on: bool,
        existing_people: &[String],
    ) -> Value {
        if !talk_on {
            return json!({ "error": "Brain mode is off here: use board_post and team_message." });
        }
        let tg = self.talk_targets(caller, args.get("to").unwrap_or(&Value::Null));
        if tg.get("error").is_some() {
            return tg;
        }
        let all = tg["all"].as_bool().unwrap_or(false);
        let mut ids: Vec<String> = array(&tg["ids"])
            .iter()
            .filter_map(Value::as_str)
            .map(String::from)
            .collect();
        let self_tag = if caller == "main" { "lead" } else { caller };
        let has_other_people = existing_people.iter().any(|p| p != self_tag);
        if ids.is_empty()
            && !all
            && !has_other_people
            && let Some(a) = self.agents.get(caller)
            && a.parent != "main"
            && !a.parent.is_empty()
        {
            ids.push(a.parent.clone());
        }
        let ro = self.brain_talk_reopen_check(caller, &ids);
        if ro.get("error").is_some() {
            return ro;
        }
        let name = self
            .agents
            .get(caller)
            .map_or("", |a| a.name.as_str())
            .to_string();
        let who = if caller == "main" {
            "lead".to_string()
        } else {
            format!("{caller} {}", label_of(&name))
        };
        let mut to: Vec<String> = array(&ro["ids"])
            .iter()
            .chain(array(&ro["gone"]).iter())
            .filter_map(Value::as_str)
            .map(String::from)
            .collect();
        if all {
            to.push("all".to_string());
        }
        json!({
            "ok": true,
            "ids": ro["ids"],
            "all": all,
            "back": ro["back"],
            "gone": ro["gone"],
            "postArgs": {
                "from": caller,
                "name": name,
                "who": who,
                "topic": line(&args["topic"], 60),
                "text": text(args, "text").trim(),
                "to": to,
                "decide": args.get("decide").and_then(Value::as_bool) == Some(true),
                "key": args.get("key").cloned().unwrap_or(Value::Null),
            }
        })
    }
}

#[cfg(test)]
mod wait_tests {
    use super::{WaitEvalInput, WaitStatus, eval_wait};

    fn settled(last_settle_at: u64, now_ms: u64) -> serde_json::Value {
        eval_wait(&WaitEvalInput {
            kind: "settled",
            status: WaitStatus {
                all_ended: false,
                any_ended: true,
                urgent: false,
            },
            aborted: false,
            last_settle_at,
            now_ms,
            began_ms: 1000,
            quiet_ms: 2500,
        })
    }

    #[test]
    fn a_settled_wait_looks_again_when_the_quiet_is_over() {
        // a finish since the wait began, 1 s ago: not yet, and a second look in 1.5 s
        let v = settled(5000, 6000);
        assert_eq!(v["done"], false);
        assert_eq!(v["recheckMs"], 1500);
        assert_eq!(settled(5000, 7500)["value"], "settled");
        // no finish since the wait began: nothing to look again for
        let idle = settled(900, 6000);
        assert_eq!(idle["done"], false);
        assert!(idle.get("recheckMs").is_none());
    }
}
