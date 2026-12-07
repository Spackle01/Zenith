//! Structured JSON-RPC dispatcher (`swarm.orch.*`) over `SwarmEngine`.

use super::host;
use super::{
    AgentRecord, HostContext, MainOptions, ModelRef, SwarmEngine, clip_chars, label_of, now_ms,
};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::fmt::Write as _;
use zenith_harness::prompts::hook_stop;

/// Skills whose holder makes skills, and so is offered `skill_save`.
const SKILL_WRITING: &[&str] = &["skill-creator", "skill-scouting", "github-skill-extraction", "skill-evaluation", "team-coaching"];

fn opt_str<'a>(p: &'a Value, key: &str) -> &'a str {
    p.get(key).and_then(Value::as_str).unwrap_or("")
}

fn parse_ctx(p: &Value) -> HostContext {
    p.get("ctx")
        .cloned()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

fn str_slice_vec(p: &Value, key: &str) -> Vec<String> {
    p.get(key)
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(String::from)
                .collect()
        })
        .unwrap_or_default()
}

fn bool_arg(p: &Value, key: &str) -> bool {
    p.get(key).and_then(Value::as_bool).unwrap_or(false)
}

impl SwarmEngine {
    /// Handle any `swarm.orch.*` RPC call cleanly.
    #[allow(clippy::too_many_lines)]
    pub fn dispatch_rpc(&mut self, op: &str, p: &Value) -> Result<Value, String> {
        match op {
            "swarm.orch.reset" => {
                self.reset();
                Ok(json!({ "ok": true }))
            }
            "swarm.orch.begin" => {
                let model: Option<ModelRef> = p
                    .get("model")
                    .filter(|v| v.is_object())
                    .and_then(|v| serde_json::from_value(v.clone()).ok());
                let opts: MainOptions = p
                    .get("opts")
                    .cloned()
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default();
                let req = opt_str(p, "request");
                self.begin(model, &opts, req);
                Ok(json!({
                    "ok": true,
                    "model": self.main_model.as_ref().map_or_else(String::new, |m| format!("{}/{}", m.provider, m.id)),
                }))
            }
            "swarm.orch.end" => {
                self.end();
                let at_work = self
                    .ordered_agents()
                    .into_iter()
                    .filter(|a| Self::is_pending(a))
                    .count();
                Ok(json!({ "agents": self.agents.len(), "at_work": at_work }))
            }
            "swarm.orch.info" => {
                let caller = opt_str(p, "caller");
                let a = self.agents.get(caller);
                let role = self.role_of(caller).map(String::from);
                let is_pending = a.is_some_and(Self::is_pending);
                let is_working = a.is_some_and(Self::is_working);
                let model = if caller == "main" {
                    self.main_model.clone()
                } else {
                    a.and_then(|x| x.model.clone())
                };
                let dec_avail = p
                    .get("toolCache")
                    .and_then(|c| c.get("decisionAvailable"))
                    .and_then(Value::as_bool)
                    .unwrap_or(true);
                let tool_flags = if caller == "main" {
                    json!({
                        "delegate": self.main_opts.delegate,
                        "architect": self.main_opts.architect,
                        "early": false,
                        "coach": self.main_opts.coach,
                        "decision": self.main_opts.decision,
                        "plan": self.main_opts.plan,
                        "solo": self.main_opts.solo,
                        "goal": self.main_opts.goal,
                        "report": self.main_opts.report,
                        "portion": false,
                        "commands": false,
                        "skillWriter": false,
                        "jevUnlocked": self.lead.jev_unlocked,
                        "jevRouted": self.lead.jev_routed,
                    })
                } else if let Some(x) = a {
                    // skill_save goes to the agents that make skills: the coach, the scouts it starts, and anyone
                    // handed a skill-making skill (the lead gets it when the conversation is about skills).
                    let skill_writer = x.coach
                        || self.agents.get(&x.parent).is_some_and(|p| p.coach)
                        || x.skills.iter().any(|s| SKILL_WRITING.contains(&s.as_str()));
                    json!({
                        "delegate": x.delegate,
                        "architect": x.architect,
                        "early": x.early && !x.architect,
                        "coach": x.coach,
                        "decision": x.decision && dec_avail,
                        "plan": false,
                        "solo": false,
                        "goal": false,
                        "report": false,
                        "portion": x.portion,
                        "commands": x.commands,
                        "skillWriter": skill_writer,
                        "jevUnlocked": x.jev_unlocked,
                        "jevRouted": x.jev_routed,
                    })
                } else {
                    Value::Null
                };
                let mut info = json!({
                    "role": role,
                    "isPending": is_pending,
                    "isWorking": is_working,
                    "model": model,
                    "effort": a.map_or("", |x| x.effort.as_str()),
                    "name": a.map_or("", |x| x.name.as_str()),
                    "toolFlags": tool_flags,
                    "hookStops": a.map_or(0, |x| x.hook_stops),
                    "idleStops": a.map_or(0, |x| x.idle_stops),
                    "hasParent": a.is_some_and(|x| x.parent != "main"),
                    "parent": a.map_or("", |x| x.parent.as_str()),
                });
                if let (Some(cache), Some(role)) = (p.get("toolCache"), role.as_deref()) {
                    info["toolCache"] = host::tool_cache_key(cache, role, &tool_flags, caller);
                }
                Ok(info)
            }
            "swarm.orch.children_of" => {
                let caller = opt_str(p, "caller");
                let list: Vec<Value> = self
                    .children_of(caller)
                    .into_iter()
                    .map(|a| json!({ "id": a.id, "pending": Self::is_pending(a), "name": a.name }))
                    .collect();
                Ok(Value::Array(list))
            }
            "swarm.orch.pending_children" => {
                let caller = opt_str(p, "caller");
                let list: Vec<Value> = self
                    .pending_children(caller)
                    .into_iter()
                    .map(|a| json!({ "id": a.id, "name": a.name, "status": a.status }))
                    .collect();
                Ok(Value::Array(list))
            }
            "swarm.orch.release_ready" => Ok(json!(self.release_ready_ids())),
            "swarm.orch.wait_state" => {
                let target_ids = str_slice_vec(p, "targetIds");
                let who = opt_str(p, "who");
                let target_refs: Vec<&AgentRecord> = target_ids
                    .iter()
                    .filter_map(|id| self.agents.get(id))
                    .collect();
                let any_pending = target_refs.iter().any(|a| Self::is_pending(a));
                let all_ended = !any_pending;
                let any_ended =
                    target_refs.is_empty() || target_refs.iter().any(|a| !Self::is_pending(a));
                Ok(json!({
                    "allEnded": all_ended,
                    "anyEnded": any_ended,
                    "urgent": self.urgent_of(who),
                    "lastSettleAt": self.last_settle_at,
                    "nowMs": now_ms(),
                }))
            }
            "swarm.orch.mail" => {
                let who = opt_str(p, "who");
                let text = opt_str(p, "text");
                let fyi = bool_arg(p, "fyi");
                let all_modes = bool_arg(p, "allModes");
                let user = bool_arg(p, "user");
                let has_cb = bool_arg(p, "hasCb");
                let cid = if has_cb {
                    self.next_callback_id += 1;
                    Some(self.next_callback_id)
                } else {
                    None
                };
                self.push_mail(who, text, fyi, all_modes, user, cid);
                Ok(json!({ "ok": true, "callbackId": cid }))
            }
            "swarm.orch.take_inbox" => Ok(self.take_mail(opt_str(p, "who"))),
            "swarm.orch.clear_inbox" => {
                self.clear_inbox(opt_str(p, "id"));
                Ok(json!({ "ok": true }))
            }
            "swarm.orch.has_mail" => Ok(json!(self.urgent_of(opt_str(p, "who")))),
            "swarm.orch.has_note" => Ok(json!(self.has_note())),
            "swarm.orch.note_from_user" => {
                let text = opt_str(p, "text");
                let solo = p.get("solo").and_then(Value::as_bool);
                let has_cb = bool_arg(p, "hasCb");
                Ok(self.note_from_user(text, solo, has_cb))
            }
            "swarm.orch.note_to_agent" => {
                let text = opt_str(p, "text");
                let has_cb = bool_arg(p, "hasCb");
                Ok(self.note_to_agent(text, has_cb))
            }
            "swarm.orch.drop_notes" => Ok(json!(self.drop_notes())),
            "swarm.orch.standing_changed" => {
                self.standing_changed_broadcast(opt_str(p, "text"));
                Ok(json!({ "ok": true }))
            }
            "swarm.orch.set_activity" => {
                let id = opt_str(p, "id");
                let v = opt_str(p, "activity");
                let mut changed = false;
                if let Some(a) = self.agents.get_mut(id)
                    && a.activity != v
                {
                    a.activity = v.to_string();
                    changed = true;
                }
                Ok(json!({ "changed": changed }))
            }
            "swarm.orch.prompt_for" => {
                let ctx = parse_ctx(p);
                Ok(json!(self.prompt_for(opt_str(p, "id"), &ctx)))
            }
            "swarm.orch.brief_for" => {
                let ctx = parse_ctx(p);
                Ok(json!(self.brief_for(opt_str(p, "id"), &ctx)))
            }
            "swarm.orch.snapshot" => {
                let ctx = parse_ctx(p);
                Ok(self.snapshot(&ctx))
            }
            "swarm.orch.usage" => {
                let qw = p.get("queueWaited").unwrap_or(&Value::Null);
                Ok(self.usage_of(qw))
            }
            "swarm.orch.note_usage" => {
                let who = opt_str(p, "who");
                let u = p.get("usage").unwrap_or(&Value::Null);
                Ok(self.note_usage(who, u).unwrap_or(Value::Null))
            }
            "swarm.orch.export_agents" => Ok(self.export_agents_meta()),
            "swarm.orch.export_team" => Ok(self.export_team()),
            "swarm.orch.restore_agents" => {
                let list = p
                    .get("list")
                    .and_then(Value::as_array)
                    .map_or(&[][..], Vec::as_slice);
                let saved = p.get("saved").filter(|v| v.is_object());
                let msg_counts: HashMap<String, usize> = p
                    .get("msgCounts")
                    .cloned()
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default();
                Ok(json!(self.restore_agents(list, saved, &msg_counts)))
            }
            "swarm.orch.team_signature" => {
                let rjc = usize::try_from(
                    p.get("runningJobsCount")
                        .and_then(Value::as_u64)
                        .unwrap_or(0),
                )
                .unwrap_or(0);
                let msg_counts: HashMap<String, usize> = p
                    .get("msgCounts")
                    .cloned()
                    .and_then(|v| serde_json::from_value(v).ok())
                    .unwrap_or_default();
                Ok(json!(self.team_signature(rjc, &msg_counts)))
            }
            "swarm.orch.team_snapshot" => {
                let ctx = parse_ctx(p);
                Ok(json!(self.team_snapshot(&ctx)))
            }
            "swarm.orch.progress_note" => {
                let ctx = parse_ctx(p);
                Ok(json!(self.progress_note(&ctx)))
            }
            "swarm.orch.state_note" => Ok(json!(self.state_note(bool_arg(p, "talkOn")))),
            "swarm.orch.reports_message" => {
                let ids = str_slice_vec(p, "ids");
                Ok(json!(self.reports_message(&ids)))
            }
            "swarm.orch.open_items_note" => {
                let ctx = parse_ctx(p);
                Ok(json!(self.open_items_note(opt_str(p, "id"), &ctx)))
            }
            "swarm.orch.unanswered_note" => {
                let talk_on = bool_arg(p, "talkOn");
                let unanswered = p
                    .get("unanswered")
                    .and_then(Value::as_array)
                    .map_or(&[][..], Vec::as_slice);
                Ok(json!(self.unanswered_note(
                    opt_str(p, "id"),
                    talk_on,
                    unanswered
                )))
            }
            "swarm.orch.load_of" => {
                Ok(self.load_of_provider(opt_str(p, "provider"), opt_str(p, "id")))
            }
            _ => self.dispatch_rpc_exec(op, p),
        }
    }

    #[allow(clippy::too_many_lines)]
    fn dispatch_rpc_exec(&mut self, op: &str, p: &Value) -> Result<Value, String> {
        match op {
            "swarm.orch.start_prep" => {
                let ctx = parse_ctx(p);
                let id = opt_str(p, "id");
                let is_fork = bool_arg(p, "isFork");
                Ok(self.start_agent_prep(id, &ctx, is_fork))
            }
            "swarm.orch.mark_running" => {
                self.mark_running(opt_str(p, "id"));
                Ok(json!({ "ok": true }))
            }
            "swarm.orch.after_turn" => {
                let id = opt_str(p, "id");
                let text = opt_str(p, "text");
                let nudge_ms = p.get("publishNudgeMs").and_then(Value::as_u64).unwrap_or(0);
                let wait_max = p.get("waitMaxSecs").and_then(Value::as_u64).unwrap_or(1800);
                Ok(self.after_turn_eval(id, text, nudge_ms, wait_max))
            }
            "swarm.orch.failover_prep" => {
                let id = opt_str(p, "id");
                let msg = opt_str(p, "message");
                let roster = p
                    .get("roster")
                    .and_then(Value::as_array)
                    .map_or(&[][..], Vec::as_slice);
                let ctx = parse_ctx(p);
                Ok(self.failover_prep(id, msg, roster, &ctx))
            }
            "swarm.orch.finish" => {
                let id = opt_str(p, "id");
                let status = opt_str(p, "status");
                let err = p.get("error").and_then(Value::as_str);
                Ok(self.finish_agent(id, status, err))
            }
            "swarm.orch.stop_agent" => {
                let id = opt_str(p, "id");
                let why = opt_str(p, "reason");
                Ok(Value::Array(self.stop_agent(id, why)))
            }
            "swarm.orch.stop_all" => {
                let why = opt_str(p, "reason");
                let tops: Vec<String> = self
                    .children_of("main")
                    .into_iter()
                    .map(|a| a.id.clone())
                    .collect();
                let mut stopped = Vec::new();
                for id in tops {
                    stopped.extend(self.stop_agent(&id, why));
                }
                Ok(Value::Array(stopped))
            }
            "swarm.orch.resume_prep" => {
                let id = opt_str(p, "id");
                let had_msgs = bool_arg(p, "hadMessages");
                let ctx = parse_ctx(p);
                Ok(self.resume_prep(id, had_msgs, &ctx))
            }
            "swarm.orch.hook_stop_inc" => {
                let id = opt_str(p, "id");
                let kind = opt_str(p, "kind");
                let block = opt_str(p, "block");
                let first_time = self.agents.get(id).is_some_and(|a| {
                    if kind == "idle" {
                        a.idle_stops > 0
                    } else {
                        a.hook_stops > 0
                    }
                });
                let allowed = self.agents.get(id).is_some_and(|a| {
                    !self.urgent_of(id)
                        && if kind == "idle" {
                            a.idle_stops < 2
                        } else {
                            a.hook_stops < 2
                        }
                });
                if allowed {
                    if let Some(a) = self.agents.get_mut(id) {
                        if kind == "idle" {
                            a.idle_stops += 1;
                        } else {
                            a.hook_stops += 1;
                        }
                    }
                    self.push_mail(id, &hook_stop(block), false, false, false, None);
                }
                Ok(json!({ "allowed": allowed, "secondTry": first_time }))
            }
            "swarm.orch.announce_flush" => Ok(json!(self.announce_flush())),
            "swarm.orch.pre_call" => {
                let caller = opt_str(p, "caller");
                let name = opt_str(p, "name");
                let args = p.get("args").unwrap_or(&Value::Null);
                let ctx = parse_ctx(p);
                let gate = p
                    .get("gateEnabled")
                    .and_then(Value::as_bool)
                    .unwrap_or(true);
                let nudge = p.get("publishNudgeMs").and_then(Value::as_u64).unwrap_or(0);
                let has_roster = bool_arg(p, "hasRoster");
                Ok(self.pre_call_guard(caller, name, args, &ctx, gate, nudge, has_roster))
            }
            "swarm.orch.post_call" => {
                let caller = opt_str(p, "caller");
                let name = opt_str(p, "name");
                let args = p.get("args").unwrap_or(&Value::Null);
                let ok = bool_arg(p, "ok");
                let via_cli = bool_arg(p, "viaCli");
                let root = opt_str(p, "root");
                let extra = str_slice_vec(p, "extraNotes");
                Ok(self.post_call_guard(caller, name, args, ok, via_cli, root, extra))
            }
            "swarm.orch.steps_completed_by" => {
                let caller = opt_str(p, "caller");
                let name = opt_str(p, "name");
                let args = p.get("args").unwrap_or(&Value::Null);
                let prev = p
                    .get("prevTodos")
                    .and_then(Value::as_array)
                    .map_or(&[][..], Vec::as_slice);
                Ok(Value::Array(Self::steps_completed_by(
                    caller, name, args, prev,
                )))
            }
            _ => self.dispatch_rpc_tools(op, p),
        }
    }

    #[allow(clippy::too_many_lines)]
    fn dispatch_rpc_tools(&mut self, op: &str, p: &Value) -> Result<Value, String> {
        match op {
            "swarm.orch.tool_goal_set" => {
                let caller = opt_str(p, "caller");
                let args = p.get("args").unwrap_or(&Value::Null);
                Ok(self.goal_set(caller, args))
            }
            "swarm.orch.tool_blueprint_write" => {
                let caller = opt_str(p, "caller");
                let args = p.get("args").unwrap_or(&Value::Null);
                let ctx = parse_ctx(p);
                Ok(self.blueprint_write(caller, args, &ctx))
            }
            "swarm.orch.publish_structure" => {
                let root = opt_str(p, "root");
                let id = opt_str(p, "id");
                let text = opt_str(p, "text");
                let note = opt_str(p, "note");
                let shared = p.get("shared").filter(|v| v.is_array());
                let ctx = parse_ctx(p);
                Ok(self.publish_structure(root, id, text, shared, note, &ctx))
            }
            "swarm.orch.tool_board_post" => {
                let caller = opt_str(p, "caller");
                let args = p.get("args").unwrap_or(&Value::Null);
                Ok(self.post_fact(caller, args, None))
            }
            "swarm.orch.tool_board_read" => Ok(json!(
                self.board_read(bool_arg(p, "talkOn"), opt_str(p, "planNoteName"))
            )),
            "swarm.orch.tool_team_message" => {
                let caller = opt_str(p, "caller");
                let args = p.get("args").unwrap_or(&Value::Null);
                Ok(self.team_message(caller, args))
            }
            "swarm.orch.tool_team_wait_prep" => {
                let caller = opt_str(p, "caller");
                let args = p.get("args").unwrap_or(&Value::Null);
                let Some(a) = self.agents.get(caller).cloned() else {
                    return Ok(
                        json!({ "error": "The lead waits for its managers with subagent_wait." }),
                    );
                };
                let others: Vec<&AgentRecord> = self
                    .ordered_agents()
                    .into_iter()
                    .filter(|x| x.id != a.id)
                    .collect();
                let target_ref = args.get("for").and_then(Value::as_str).unwrap_or("");
                let Some(o) = Self::find_agent_id(&others, target_ref).cloned() else {
                    let list = if others.is_empty() {
                        "nobody else".to_string()
                    } else {
                        others
                            .iter()
                            .map(|x| format!("{} {}", x.id, label_of(&x.name)))
                            .collect::<Vec<_>>()
                            .join(", ")
                    };
                    return Ok(
                        json!({ "error": format!("No teammate \"{target_ref}\". On the team: {list}.") }),
                    );
                };
                if o.parent == a.id {
                    return Ok(
                        json!({ "error": format!("{} is your own worker: use subagent_wait.", o.id) }),
                    );
                }
                if o.waiting_for == a.id
                    || (Self::is_pending(&o)
                        && o.needs.contains(&a.id)
                        && !self.ready_for(&o, Some(&a)))
                {
                    let say = if bool_arg(p, "talkOn") {
                        "brain_talk"
                    } else {
                        "team_message"
                    };
                    return Ok(
                        json!({ "error": format!("{} {} is itself waiting for you. Finish what it needs first, or settle it with {say}.", o.id, label_of(&o.name)) }),
                    );
                }
                let secs = args
                    .get("timeout")
                    .and_then(Value::as_u64)
                    .unwrap_or(300)
                    .clamp(5, 900);
                Ok(json!({
                    "ok": true,
                    "targetId": o.id,
                    "targetName": o.name,
                    "pending": Self::is_pending(&o),
                    "prevActivity": a.activity,
                    "timeoutMs": secs * 1000,
                }))
            }
            "swarm.orch.tool_team_wait_result" => {
                let caller = opt_str(p, "caller");
                let tid = opt_str(p, "targetId");
                let Some(o) = self.agents.get(tid) else {
                    return Ok(json!({ "error": "Unknown teammate." }));
                };
                if Self::is_pending(o) {
                    let note = if self.urgent_of(caller) {
                        "A message for you came in; read it, then wait again if you still need to."
                    } else {
                        "Not finished yet. Go on with what you can, or wait again."
                    };
                    return Ok(
                        json!({ "id": o.id, "name": o.name, "status": o.status, "note": note }),
                    );
                }
                let mut out = serde_json::Map::new();
                out.insert("id".to_string(), json!(o.id));
                out.insert("name".to_string(), json!(o.name));
                out.insert("status".to_string(), json!(o.status));
                if !o.preset_title.is_empty() {
                    out.insert("preset".to_string(), json!(o.preset_title));
                }
                if o.status == "failed" {
                    out.insert("error".to_string(), json!(o.error));
                } else {
                    let rep = super::one_or_cut(&o.report, super::HANDOVER_MAX);
                    out.insert(
                        "report".to_string(),
                        json!(if rep.is_empty() { "(no report)" } else { &rep }),
                    );
                }
                if !o.files.is_empty() {
                    out.insert("files".to_string(), json!(o.files.join(", ")));
                }
                out.insert("checks".to_string(), json!(self.checks_of(&o.id)));
                Ok(Value::Object(out))
            }
            "swarm.orch.tool_team_wait_set" => {
                let id = opt_str(p, "id");
                let wf = opt_str(p, "waitingFor");
                let act = opt_str(p, "activity");
                if let Some(a) = self.agents.get_mut(id) {
                    a.waiting_for = wf.to_string();
                    if !act.is_empty() {
                        a.activity = act.to_string();
                    }
                }
                Ok(json!({ "ok": true }))
            }
            "swarm.orch.tool_team_skills" => Ok(json!(self.team_skills(opt_str(p, "caller")))),
            "swarm.orch.tool_skill_give" => {
                let ctx = parse_ctx(p);
                Ok(self.skill_give(
                    opt_str(p, "caller"),
                    p.get("args").unwrap_or(&Value::Null),
                    &ctx,
                ))
            }
            "swarm.orch.tool_decision_grant" => Ok(self.decision_grant(
                opt_str(p, "caller"),
                p.get("args").unwrap_or(&Value::Null),
                bool_arg(p, "decisionAvail"),
            )),
            "swarm.orch.team_start_prepare" => {
                let ctx = parse_ctx(p);
                let lim = str_slice_vec(p, "limitedProviders");
                Ok(self.team_start_prepare(
                    opt_str(p, "caller"),
                    p.get("args").unwrap_or(&Value::Null),
                    &ctx,
                    &lim,
                ))
            }
            "swarm.orch.plan_check_prompt" => Ok(self.plan_check_prompt(p)),
            "swarm.orch.plan_check_result" => Ok(self.plan_check_result(p)),
            "swarm.orch.plan_note" => Ok(self.plan_note(p)),
            "swarm.orch.task_mail" => Ok(self.task_mail(p)),
            "swarm.orch.fork_history" => Ok(host::fork_history(&p["history"])),
            "swarm.orch.team_start_commit" => {
                let ctx = parse_ctx(p);
                let lim = str_slice_vec(p, "limitedProviders");
                Ok(self.team_start_commit(p.get("args").unwrap_or(&Value::Null), &ctx, &lim))
            }
            "swarm.orch.spawn_prepare" => {
                let ctx = parse_ctx(p);
                let lim = str_slice_vec(p, "limitedProviders");
                Ok(self.spawn_prepare(
                    opt_str(p, "caller"),
                    p.get("args").unwrap_or(&Value::Null),
                    &ctx,
                    &lim,
                ))
            }
            "swarm.orch.spawn_commit" => {
                let ctx = parse_ctx(p);
                let lim = str_slice_vec(p, "limitedProviders");
                let has_fork = bool_arg(p, "hasFork");
                let fork_len =
                    usize::try_from(p.get("forkLen").and_then(Value::as_u64).unwrap_or(0))
                        .unwrap_or(0);
                Ok(self.spawn_commit(
                    opt_str(p, "caller"),
                    p.get("args").unwrap_or(&Value::Null),
                    &ctx,
                    &lim,
                    has_fork,
                    fork_len,
                ))
            }
            "swarm.orch.set_task_file" => {
                self.set_task_file(opt_str(p, "id"), opt_str(p, "file"));
                Ok(json!({ "ok": true }))
            }
            "swarm.orch.describe_after_release" => {
                let ids = str_slice_vec(p, "ids");
                let caller = opt_str(p, "caller");
                let is_team_start = bool_arg(p, "isTeamStart");
                let reproach = bool_arg(p, "reproach");
                let ctx = parse_ctx(p);
                let after =
                    self.describe_after_release(&ids, caller, is_team_start, reproach, &ctx);
                let start = &p["started"];
                if is_team_start {
                    Ok(host::team_start_reply(start, &after, opt_str(p, "job")))
                } else {
                    Ok(host::spawn_reply(start, &after, &p["listed"]))
                }
            }
            _ => self.dispatch_rpc_subagents_talk_portions(op, p),
        }
    }

    #[allow(clippy::too_many_lines)]
    fn dispatch_rpc_subagents_talk_portions(
        &mut self,
        op: &str,
        p: &Value,
    ) -> Result<Value, String> {
        match op {
            "swarm.orch.subagent_status" => {
                let caller = opt_str(p, "caller");
                let args = p.get("args").unwrap_or(&Value::Null);
                let ctx = parse_ctx(p);
                if let Some(ref_str) = args
                    .get("agent")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                {
                    return match self.resolve_agent(caller, ref_str) {
                        Ok(id) => Ok(self.brief_status(&id, false, &ctx)),
                        Err(e) => Ok(e),
                    };
                }
                let ids: Vec<String> = self
                    .ordered_agents()
                    .into_iter()
                    .filter(|a| self.is_descendant(a, caller))
                    .map(|a| a.id.clone())
                    .collect();
                let list: Vec<Value> = ids
                    .iter()
                    .map(|id| self.brief_status(id, false, &ctx))
                    .collect();
                Ok(json!({ "agents": list }))
            }
            "swarm.orch.subagent_result" => {
                let caller = opt_str(p, "caller");
                let target = p
                    .get("args")
                    .and_then(|a| a.get("agent"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let id = match self.resolve_agent(caller, target) {
                    Ok(id) => id,
                    Err(e) => return Ok(e),
                };
                let Some(snap) = self.agents.get(&id).cloned() else {
                    return Ok(json!({ "error": "Unknown subagent." }));
                };
                if Self::is_pending(&snap) {
                    return Ok(
                        json!({ "id": snap.id, "name": snap.name, "status": snap.status, "note": "Not finished yet; use subagent_wait." }),
                    );
                }
                if let Some(m) = self.agents.get_mut(&id) {
                    m.reported = true;
                }
                let mut o = serde_json::Map::new();
                o.insert("id".to_string(), json!(snap.id));
                o.insert("name".to_string(), json!(snap.name));
                o.insert("status".to_string(), json!(snap.status));
                if snap.status == "failed" {
                    o.insert("error".to_string(), json!(snap.error));
                }
                o.insert("report".to_string(), json!(clip_chars(&snap.report, 60000)));
                Ok(json!({
                    "result": Value::Object(o),
                    "step": format!("Read the report of {}", label_of(&snap.name)),
                }))
            }
            "swarm.orch.subagent_stop" => {
                let caller = opt_str(p, "caller");
                let args = p.get("args").unwrap_or(&Value::Null);
                let target = args.get("agent").and_then(Value::as_str).unwrap_or("");
                let id = match self.resolve_agent(caller, target) {
                    Ok(id) => id,
                    Err(e) => return Ok(e),
                };
                let Some(snap) = self.agents.get(&id).cloned() else {
                    return Ok(json!({ "error": "Unknown subagent." }));
                };
                if !Self::is_pending(&snap) {
                    return Ok(
                        json!({ "result": { "id": snap.id, "name": snap.name, "status": snap.status, "note": "It was not running." } }),
                    );
                }
                let reason = args
                    .get("reason")
                    .and_then(Value::as_str)
                    .map_or_else(String::new, |s| clip_chars(s, 200));
                let stopped = self.stop_agent(&id, &reason);
                if let Some(m) = self.agents.get_mut(&id) {
                    m.reported = true;
                }
                Ok(json!({
                    "result": { "id": snap.id, "name": snap.name, "status": "stopped" },
                    "step": format!("Stopped {}", label_of(&snap.name)),
                    "stopped": stopped,
                }))
            }
            "swarm.orch.subagent_message" => {
                let caller = opt_str(p, "caller");
                let args = p.get("args").unwrap_or(&Value::Null);
                let target = args.get("agent").and_then(Value::as_str).unwrap_or("");
                let id = match self.resolve_agent(caller, target) {
                    Ok(id) => id,
                    Err(e) => return Ok(e),
                };
                let text = args
                    .get("text")
                    .and_then(Value::as_str)
                    .map_or("", str::trim);
                if text.is_empty() {
                    return Ok(json!({ "error": "The message is empty." }));
                }
                let who_caller = self.who_is(caller);
                self.push_mail(
                    &id,
                    &format!("Message from {who_caller}:\n{text}"),
                    false,
                    false,
                    false,
                    None,
                );
                let a = self.agents.get(&id).cloned().expect("exists");
                let status = a.status.as_str();
                let pending = Self::is_pending(&a);
                let (ret_status, delivered) = if Self::is_working(&a) {
                    ("working", "it reads this at its next step")
                } else if status == "queued" {
                    ("queued", "it reads this when it starts")
                } else {
                    ("working", "it picked the work up again with your message")
                };
                Ok(json!({
                    "result": { "id": id, "name": a.name, "status": ret_status, "delivered": delivered },
                    "shouldResume": !pending,
                    "step": format!("Message to {}", label_of(&a.name)),
                    "log": { "from": caller, "to": id, "chars": text.len(), "resumed": !pending }
                }))
            }
            "swarm.orch.subagent_wait_prep" => {
                let caller = opt_str(p, "caller");
                let args = p.get("args").unwrap_or(&Value::Null);
                let mut ctx = parse_ctx(p);
                let list_ids = if let Some(arr) = args.get("agents").and_then(Value::as_array)
                    && !arr.is_empty()
                {
                    let mut out = Vec::new();
                    for r in arr {
                        let rs = r.as_str().unwrap_or("");
                        match self.resolve_agent(caller, rs) {
                            Ok(id) => out.push(id),
                            Err(e) => return Ok(e),
                        }
                    }
                    out
                } else {
                    self.children_of(caller)
                        .into_iter()
                        .map(|a| a.id.clone())
                        .collect()
                };
                let unread_count = list_ids
                    .iter()
                    .filter(|id| {
                        self.agents
                            .get(*id)
                            .is_some_and(|a| !Self::is_pending(a) && !a.reported)
                    })
                    .count();
                let open_ids: Vec<String> = list_ids
                    .iter()
                    .filter(|id| self.agents.get(*id).is_some_and(Self::is_pending))
                    .cloned()
                    .collect();
                let box_empty = if caller == "main" {
                    self.main_inbox.is_empty()
                } else {
                    self.agents.get(caller).is_none_or(|a| a.inbox.is_empty())
                };
                if open_ids.is_empty() && unread_count == 0 && box_empty {
                    let idle = self.idle_note(caller, &ctx);
                    let tail = if idle.is_empty() {
                        String::new()
                    } else {
                        format!(" {idle}")
                    };
                    return Ok(json!({
                        "immediate": {
                            "all_finished": true,
                            "finished": [],
                            "note": format!("Nobody is at work and there is no unread report.{tail}")
                        }
                    }));
                }
                if unread_count == 0 && !self.urgent_of(caller) {
                    let idle = self.idle_note(caller, &ctx);
                    if !idle.is_empty() {
                        let at_work: Vec<Value> = open_ids
                            .iter()
                            .map(|id| self.brief_status(id, false, &ctx))
                            .collect();
                        return Ok(json!({
                            "immediate": {
                                "finished": [],
                                "at_work": at_work,
                                "all_finished": false,
                                "note": format!("Not waiting yet. {idle} Then call subagent_wait.")
                            }
                        }));
                    }
                }
                let open_names: Vec<String> = open_ids
                    .iter()
                    .filter_map(|id| self.agents.get(id))
                    .map(|a| label_of(&a.name))
                    .collect();
                let secs = args
                    .get("timeout")
                    .and_then(Value::as_u64)
                    .unwrap_or(super::WAIT_DEFAULT)
                    .clamp(5, super::WAIT_MAX);
                let _ = &mut ctx;
                Ok(json!({
                    "wait": true,
                    "listIds": list_ids,
                    "openIds": open_ids,
                    "shouldAwait": unread_count == 0 && !self.urgent_of(caller),
                    "timeoutMs": secs * 1000,
                    "step": if open_names.is_empty() { Value::Null } else { json!(format!("Waiting for {}", open_names.join(", "))) }
                }))
            }
            "swarm.orch.subagent_wait_after" => {
                let caller = opt_str(p, "caller");
                let list_ids = str_slice_vec(p, "listIds");
                let mut ctx = parse_ctx(p);
                let done_ids: Vec<String> = list_ids
                    .iter()
                    .filter(|id| {
                        self.agents
                            .get(*id)
                            .is_some_and(|a| !Self::is_pending(a) && !a.reported)
                    })
                    .cloned()
                    .collect();
                let open_ids: Vec<String> = list_ids
                    .iter()
                    .filter(|id| self.agents.get(*id).is_some_and(Self::is_pending))
                    .cloned()
                    .collect();
                let finished: Vec<Value> = done_ids
                    .iter()
                    .map(|id| self.brief_status(id, true, &ctx))
                    .collect();
                let at_work: Vec<Value> = open_ids
                    .iter()
                    .map(|id| self.brief_status(id, false, &ctx))
                    .collect();
                let all_finished = open_ids.is_empty();
                let taken = self.take_mail(caller);
                let msgs = taken
                    .get("texts")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let callbacks = taken
                    .get("callbacks")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let mut out = serde_json::Map::new();
                out.insert("finished".to_string(), Value::Array(finished));
                out.insert("at_work".to_string(), Value::Array(at_work));
                out.insert("all_finished".to_string(), json!(all_finished));
                if !msgs.is_empty() {
                    out.insert("messages".to_string(), Value::Array(msgs.clone()));
                }
                if all_finished && !done_ids.is_empty() && caller == "main" {
                    let chk = self.job_check();
                    if !chk.is_empty() {
                        out.insert("goal_check".to_string(), json!(chk));
                    }
                }
                if !all_finished {
                    let prefix = if !done_ids.is_empty() {
                        "Look at what came in"
                    } else if !msgs.is_empty() {
                        "Deal with the messages"
                    } else {
                        "Nobody has finished yet"
                    };
                    let mut note = format!(
                        "{prefix}, then call subagent_wait again for the {} still to come.",
                        open_ids.len()
                    );
                    let idle = if done_ids.is_empty() {
                        String::new()
                    } else {
                        self.idle_note(caller, &ctx)
                    };
                    if !idle.is_empty() {
                        note.push(' ');
                        note.push_str(&idle);
                    } else if !done_ids.is_empty() && open_ids.len() <= 1 {
                        let _ = write!(
                            note,
                            " Only {} still at work: if a piece can start now without waiting for it, start it in this step.",
                            open_ids.len()
                        );
                    }
                    out.insert("note".to_string(), json!(note));
                }
                let _ = &mut ctx;
                Ok(json!({ "out": Value::Object(out), "callbacks": callbacks }))
            }
            "swarm.orch.talk_targets" => {
                Ok(self.talk_targets(opt_str(p, "caller"), p.get("raw").unwrap_or(&Value::Null)))
            }
            "swarm.orch.talk_reopen_check" => {
                let ids = str_slice_vec(p, "ids");
                Ok(self.brain_talk_reopen_check(opt_str(p, "caller"), &ids))
            }
            "swarm.orch.talk_commit" => {
                let caller = opt_str(p, "caller");
                let args = p.get("args").unwrap_or(&Value::Null);
                let ids = str_slice_vec(p, "ids");
                let all = bool_arg(p, "all");
                let back = str_slice_vec(p, "back");
                let gone = str_slice_vec(p, "gone");
                let posted = p.get("posted").unwrap_or(&Value::Null);
                Ok(self.brain_talk_commit(caller, args, &ids, all, &back, &gone, posted))
            }
            "swarm.orch.close_asks" => {
                let dropped = p
                    .get("dropped")
                    .and_then(Value::as_array)
                    .map_or(&[][..], Vec::as_slice);
                self.close_asks_mail(opt_str(p, "id"), opt_str(p, "why"), dropped);
                Ok(json!({ "ok": true }))
            }
            "swarm.orch.adopt_plan" => {
                Ok(self.adopt_plan_commit(opt_str(p, "plan"), opt_str(p, "structure")))
            }
            "swarm.orch.deliver_hand" => {
                let entries = p
                    .get("entries")
                    .and_then(Value::as_array)
                    .map_or(&[][..], Vec::as_slice);
                let tp = str_slice_vec(p, "threadPeople");
                Ok(self.deliver_hand_commit(opt_str(p, "name"), opt_str(p, "topic"), entries, &tp))
            }
            "swarm.orch.team_portions_init" => {
                let caller = opt_str(p, "caller");
                let args = p.get("args").unwrap_or(&Value::Null);
                let patterns = str_slice_vec(p, "patterns");
                let todo = str_slice_vec(p, "todoItems");
                let all = str_slice_vec(p, "allItems");
                let already_done =
                    usize::try_from(p.get("alreadyDone").and_then(Value::as_u64).unwrap_or(0))
                        .unwrap_or(0);
                let tpl_out = opt_str(p, "output");
                let trunc = bool_arg(p, "truncated");
                let miss = str_slice_vec(p, "missing");
                let ctx = parse_ctx(p);
                let lim = str_slice_vec(p, "limitedProviders");
                Ok(self.team_portions_init(
                    caller,
                    args,
                    &patterns,
                    &todo,
                    &all,
                    already_done,
                    tpl_out,
                    trunc,
                    &miss,
                    &ctx,
                    &lim,
                ))
            }
            "swarm.orch.portion_job_meta" => {
                let jid = opt_str(p, "jobId");
                if let Some(pj) = self.agents.get(jid).and_then(|j| j.portion_job.as_ref()) {
                    Ok(json!({ "ok": true, "all": pj.all, "output": pj.output }))
                } else {
                    Ok(json!({ "ok": false }))
                }
            }
            "swarm.orch.portion_step_next" => {
                let jid = opt_str(p, "jobId");
                let missing = p.get("missing").and_then(Value::as_array).map(|a| {
                    a.iter()
                        .filter_map(Value::as_str)
                        .map(String::from)
                        .collect()
                });
                let done_cnt = p
                    .get("doneCount")
                    .and_then(Value::as_u64)
                    .and_then(|x| usize::try_from(x).ok());
                Ok(self.portion_step_next(jid, missing, done_cnt))
            }
            "swarm.orch.portion_worker_commit" => {
                let jid = opt_str(p, "jobId");
                let n =
                    usize::try_from(p.get("n").and_then(Value::as_u64).unwrap_or(1)).unwrap_or(1);
                let items = str_slice_vec(p, "items");
                let brief = opt_str(p, "brief");
                let commands = bool_arg(p, "commands");
                let raw_model = p.get("rawModel").unwrap_or(&Value::Null);
                let ctx = parse_ctx(p);
                let lim = str_slice_vec(p, "limitedProviders");
                Ok(self
                    .portion_worker_commit(jid, n, &items, brief, commands, raw_model, &ctx, &lim))
            }
            "swarm.orch.portion_spawn_error" => {
                self.portion_record_spawn_error(
                    opt_str(p, "jobId"),
                    str_slice_vec(p, "items"),
                    opt_str(p, "error"),
                );
                Ok(json!({ "ok": true }))
            }
            "swarm.orch.simple_tool" => self.dispatch_simple_tool(p),
            "swarm.orch.looks_only" => {
                let name = opt_str(p, "name");
                let args = p.get("args").unwrap_or(&Value::Null);
                let harness_looking = bool_arg(p, "harnessLooking");
                Ok(json!(host::looks_only(name, args, harness_looking)))
            }
            "swarm.orch.classify_tool" => {
                let raw_name = opt_str(p, "name");
                let name = host::normalize_tool_name(raw_name);
                let caller = opt_str(p, "caller");
                Ok(json!({
                    "name": name,
                    "kind": host::tool_kind(name),
                    "isDescriber": host::is_describer(caller),
                    "role": self.role_of(caller),
                    "agentName": self.agents.get(caller).map_or("", |a| a.name.as_str()),
                }))
            }
            "swarm.orch.portions_validate" => {
                Ok(host::portions_validate(opt_str(p, "root"), p.get("args").unwrap_or(&Value::Null)))
            }
            "swarm.orch.portions_check_found" => {
                let patterns = str_slice_vec(p, "patterns");
                Ok(host::portions_check_found(p.get("found").unwrap_or(&Value::Null), &patterns))
            }
            "swarm.orch.talk_prepare" => {
                let caller = opt_str(p, "caller");
                let args = p.get("args").unwrap_or(&Value::Null);
                let talk_on = bool_arg(p, "talkOn");
                let existing = str_slice_vec(p, "existingPeople");
                Ok(self.talk_prepare(caller, args, talk_on, &existing))
            }
            "swarm.orch.brain_talks_format" => {
                let pn = opt_str(p, "planNoteName");
                let board = self.board_read(true, pn);
                let overview = opt_str(p, "overview");
                Ok(json!(host::format_brain_talks(&board, pn, overview)))
            }
            "swarm.orch.finish_call" => {
                let caller = opt_str(p, "caller");
                let name = opt_str(p, "name");
                let args = p.get("args").unwrap_or(&Value::Null);
                let result = p.get("result").cloned().unwrap_or(Value::Null);
                let ms = p.get("ms").and_then(Value::as_u64).unwrap_or(0);
                let via_cli = bool_arg(p, "viaCli");
                let root = opt_str(p, "root");
                let extra_notes = str_slice_vec(p, "extraNotes");
                let log_info = host::format_tool_log(caller, name, args, ms, &result);
                let ok = log_info["ok"].as_bool().unwrap_or(false);
                let post = self.post_call_guard(caller, name, args, ok, via_cli, root, extra_notes);
                let notes = post["notes"].as_array().cloned().unwrap_or_default();
                let wrapped = host::wrap_call_result(result, &notes);
                Ok(json!({
                    "log": log_info["log"],
                    "callbacks": post["callbacks"],
                    "result": wrapped,
                }))
            }
            "swarm.orch.format_hook_block" => {
                Ok(json!(host::format_hook_task_block(opt_str(p, "subject"), opt_str(p, "block"))))
            }
            "swarm.orch.is_blocked_report" => {
                Ok(json!(host::is_blocked_report(opt_str(p, "text"))))
            }
            "swarm.orch.wait_timeout_mail" => {
                let ids = str_slice_vec(p, "ids");
                let secs = p.get("waitMaxSecs").and_then(Value::as_u64).unwrap_or(1800);
                Ok(json!(host::wait_timeout_mail(&ids, secs)))
            }
            "swarm.orch.export_agents_full" => {
                let records = self.export_agents_meta().as_array().cloned().unwrap_or_default();
                let max_bytes = usize::try_from(
                    p.get("maxBytes").and_then(Value::as_u64).unwrap_or(250_000),
                )
                .unwrap_or(250_000);
                Ok(host::export_agents_with_history(
                    records,
                    p.get("messages").unwrap_or(&Value::Null),
                    p.get("cli").unwrap_or(&Value::Null),
                    max_bytes,
                ))
            }
            "swarm.orch.wait_eval" => {
                let target_ids = str_slice_vec(p, "targetIds");
                let who = opt_str(p, "who");
                let target_refs: Vec<&AgentRecord> = target_ids
                    .iter()
                    .filter_map(|id| self.agents.get(id))
                    .collect();
                let any_pending = target_refs.iter().any(|a| Self::is_pending(a));
                let all_ended = !any_pending;
                let any_ended =
                    target_refs.is_empty() || target_refs.iter().any(|a| !Self::is_pending(a));
                let urgent = self.urgent_of(who);
                let aborted = bool_arg(p, "aborted");
                let began_ms = p.get("beganMs").and_then(Value::as_u64).unwrap_or(0);
                let quiet_ms = p.get("quietMs").and_then(Value::as_u64).unwrap_or(0);
                Ok(host::eval_wait(&host::WaitEvalInput {
                    kind: opt_str(p, "kind"),
                    status: host::WaitStatus {
                        all_ended,
                        any_ended,
                        urgent,
                    },
                    aborted,
                    last_settle_at: self.last_settle_at,
                    now_ms: now_ms(),
                    began_ms,
                    quiet_ms,
                }))
            }
            "swarm.orch.set_agent_route" => {
                let id = opt_str(p, "id");
                let route_note = opt_str(p, "routeNote");
                let unlocked = str_slice_vec(p, "unlocked");
                let jev_routed = p.get("jevRouted").and_then(Value::as_bool);
                if id == "main" {
                    if let Some(jr) = jev_routed {
                        self.lead.jev_routed = jr;
                    }
                    for u in unlocked {
                        if !u.is_empty() {
                            self.lead.jev_unlocked.insert(u);
                        }
                    }
                    Ok(json!({ "ok": true }))
                } else if let Some(a) = self.agents.get_mut(id) {
                    if let Some(jr) = jev_routed {
                        a.jev_routed = jr;
                    }
                    if !route_note.is_empty() {
                        a.jev_route_note = route_note.to_string();
                    }
                    for u in unlocked {
                        if !u.is_empty() {
                            a.jev_unlocked.insert(u);
                        }
                    }
                    Ok(json!({ "ok": true }))
                } else {
                    Ok(json!({ "ok": false }))
                }
            }
            "swarm.orch.unlock_agent_tools" => {
                let raw_id = opt_str(p, "id");
                let id = if raw_id.is_empty() {
                    opt_str(p, "caller")
                } else {
                    raw_id
                };
                let mut items = str_slice_vec(p, "unlocked");
                items.extend(str_slice_vec(p, "tools"));
                items.extend(str_slice_vec(p, "groups"));
                if id == "main" {
                    let mut changed = false;
                    for item in items {
                        if !item.is_empty() && self.lead.jev_unlocked.insert(item) {
                            changed = true;
                        }
                    }
                    Ok(json!({
                        "changed": changed,
                        "unlocked": self.lead.jev_unlocked,
                    }))
                } else if let Some(a) = self.agents.get_mut(id) {
                    let mut changed = false;
                    for item in items {
                        if !item.is_empty() && a.jev_unlocked.insert(item) {
                            changed = true;
                        }
                    }
                    Ok(json!({
                        "changed": changed,
                        "unlocked": a.jev_unlocked,
                    }))
                } else {
                    Ok(json!({ "changed": false, "unlocked": [] }))
                }
            }
            _ => Err(format!("Unknown swarm.orch op: {op}")),
        }
    }

    fn dispatch_simple_tool(&mut self, p: &Value) -> Result<Value, String> {
        let name = opt_str(p, "name");
        let caller = opt_str(p, "caller");
        let args = p.get("args").unwrap_or(&Value::Null);
        let ctx = parse_ctx(p);
        let mut fx = SimpleToolFx::default();
        let result = match name {
            "subagent_status" | "subagent_result" | "subagent_stop" | "subagent_message" => {
                self.simple_subagent_tool(name, p, &mut fx)?
            }
            _ => self.simple_team_tool(name, caller, args, &ctx, p, &mut fx)?,
        };
        Ok(json!({
            "result": result,
            "steps": fx.steps,
            "logs": fx.logs,
            "resumeIds": fx.resume_ids,
            "stopped": fx.stopped,
            "planNote": fx.plan_note,
            "release": fx.release,
            "changed": fx.changed,
        }))
    }

    fn simple_subagent_tool(
        &mut self,
        name: &str,
        p: &Value,
        fx: &mut SimpleToolFx,
    ) -> Result<Value, String> {
        let op = match name {
            "subagent_status" => "swarm.orch.subagent_status",
            "subagent_result" => "swarm.orch.subagent_result",
            "subagent_stop" => "swarm.orch.subagent_stop",
            "subagent_message" => "swarm.orch.subagent_message",
            _ => return Err(format!("Unknown subagent tool: {name}")),
        };
        let r = self.dispatch_rpc_subagents_talk_portions(op, p)?;
        if name == "subagent_status" {
            return Ok(r);
        }
        if r.get("error").is_some() || r.get("result").is_none() {
            return Ok(r);
        }
        if let Some(s) = r["step"].as_str() {
            fx.steps.push(s.to_string());
        }
        if !r["log"].is_null() {
            fx.logs.push(json!(["message", r["log"]]));
        }
        if let Some(arr) = r["stopped"].as_array() {
            fx.stopped.clone_from(arr);
            fx.changed = true;
        }
        if r["shouldResume"].as_bool() == Some(true)
            && let Some(id) = r["result"]["id"].as_str()
        {
            fx.resume_ids.push(id.to_string());
        }
        Ok(r["result"].clone())
    }

    fn simple_team_tool(
        &mut self,
        name: &str,
        caller: &str,
        args: &Value,
        ctx: &HostContext,
        p: &Value,
        fx: &mut SimpleToolFx,
    ) -> Result<Value, String> {
        match name {
            "goal_set" => {
                let r = self.goal_set(caller, args);
                if r["ok"].as_bool() != Some(true) {
                    return Ok(r);
                }
                if let Some(s) = r["step"].as_str() {
                    fx.steps.push(s.to_string());
                }
                fx.logs
                    .push(json!(["goal.set", { "goal": r["goal"], "success": r["success"] }]));
                fx.changed = true;
                Ok(r["result"].clone())
            }
            "blueprint_write" => {
                let r = self.blueprint_write(caller, args, ctx);
                if r.get("error").is_some() {
                    return Ok(r);
                }
                if let Some(e) = r.get("effects") {
                    if let Some(s) = e["step"].as_str() {
                        fx.steps.push(s.to_string());
                    }
                    if !e["planNote"].is_null() {
                        fx.plan_note = Some(e["planNote"].clone());
                    }
                    if !e["log"].is_null() {
                        let k = if r["release"].as_bool() == Some(true) {
                            "structure"
                        } else {
                            "blueprint"
                        };
                        fx.logs.push(json!([k, e["log"]]));
                    }
                }
                fx.release = r["release"].as_bool() == Some(true);
                fx.changed = true;
                Ok(r["result"].clone())
            }
            "board_post" => {
                let r = self.post_fact(caller, args, None);
                if r.get("error").is_some() || r["duplicate"].as_bool() == Some(true) {
                    return Ok(r);
                }
                if let Some(e) = r.get("effects") {
                    if let Some(s) = e["step"].as_str() {
                        fx.steps.push(s.to_string());
                    }
                    if !e["log"].is_null() {
                        fx.logs.push(json!(["board", e["log"]]));
                    }
                }
                fx.changed = true;
                Ok(r["result"].clone())
            }
            "board_read" => Ok(json!(
                self.board_read(bool_arg(p, "talkOn"), opt_str(p, "planNoteName"))
            )),
            "team_message" => {
                let r = self.team_message(caller, args);
                if r.get("error").is_some() {
                    return Ok(r);
                }
                if let Some(arr) = r["steps"].as_array() {
                    fx.steps
                        .extend(arr.iter().filter_map(Value::as_str).map(String::from));
                }
                if !r["log"].is_null() {
                    fx.logs.push(json!(["message", r["log"]]));
                }
                if let Some(rid) = r["resumeId"].as_str().filter(|s| !s.is_empty()) {
                    fx.resume_ids.push(rid.to_string());
                }
                fx.changed = true;
                Ok(r["result"].clone())
            }
            "decision_grant" => Ok(self.decision_grant(caller, args, bool_arg(p, "decisionAvail"))),
            "team_skills" => Ok(json!(self.team_skills(caller))),
            "skill_give" => {
                let r = self.skill_give(caller, args, ctx);
                if r.get("error").is_some() {
                    return Ok(r);
                }
                if !r["log"].is_null() {
                    fx.logs.push(json!(["skill.give", r["log"]]));
                }
                fx.changed = true;
                Ok(r["result"].clone())
            }
            _ => Err(format!("Unknown simple tool: {name}")),
        }
    }
}

#[derive(Default)]
struct SimpleToolFx {
    steps: Vec<String>,
    logs: Vec<Value>,
    resume_ids: Vec<String>,
    stopped: Vec<Value>,
    plan_note: Option<Value>,
    release: bool,
    changed: bool,
}
