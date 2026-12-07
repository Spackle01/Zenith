//! Runtime lifecycle, mail inboxes, file ownership, call guards, usage stats,
//! snapshot/save/restore, news live sources, and brain-talk helpers for `SwarmEngine`.

use super::{
    AgentRecord, BoardPost, HARD_CALLS, HostContext, LEAD_CHARS, LEAD_LINES, MAIL_MAX,
    MAX_FAILOVERS, MAX_REOPENS, MailEntry, ModelRef, PLAN_MAX, SOFT_CALLS, STEP_LOG_MAX,
    STRUCTURE_MAX, SharedFile, StepLogEntry, SwarmEngine, args_sig, clip_chars, label_of,
    norm_path, now_ms, one_line, one_or_cut, shown_path, split_clean_lines, unquote_ref,
};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use zenith_codex::catalog::{effort_for, find_model, pick_model};
use zenith_codex::patch::patch_targets;
use zenith_harness::prompts::standing_changed;

const CHECK_TOOLS: &[&str] = &["shell", "page_check", "page_audit"];

fn push_bounded_sig(sigs: &mut Vec<(String, u32)>, sig: String) -> u32 {
    if let Some((_, cnt)) = sigs.iter_mut().find(|(k, _)| k == &sig) {
        *cnt += 1;
        return *cnt;
    }
    sigs.push((sig, 1));
    if sigs.len() > 40 {
        sigs.remove(0);
    }
    1
}

fn push_seen_bounded(seen: &mut Vec<String>, abs: String) {
    seen.retain(|x| x != &abs);
    seen.push(abs);
    if seen.len() > 500 {
        seen.remove(0);
    }
}

fn push_wrote_bounded(list: &mut Vec<(String, u64)>, shown: String, ts: u64) {
    list.retain(|(p, _)| p != &shown);
    list.push((shown, ts));
    if list.len() > 40 {
        list.remove(0);
    }
}

fn is_valid_restore_id(id: &str) -> bool {
    let mut parts = id.split(".w");
    let Some(first) = parts.next() else {
        return false;
    };
    let Some(m_digits) = first.strip_prefix('m') else {
        return false;
    };
    if m_digits.is_empty() || !m_digits.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    parts.all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
}

impl SwarmEngine {
    pub fn push_mail(
        &mut self,
        who: &str,
        text: &str,
        fyi: bool,
        all_modes: bool,
        user: bool,
        callback_id: Option<u64>,
    ) {
        let entry = MailEntry {
            text: clip_chars(text, MAIL_MAX),
            fyi,
            all_modes,
            user,
            callback_id,
        };
        let box_vec = if who == "main" {
            &mut self.main_inbox
        } else if let Some(a) = self.agents.get_mut(who) {
            &mut a.inbox
        } else {
            return;
        };
        box_vec.push(entry);
        if box_vec.len() > 80 {
            if let Some(i) = box_vec.iter().position(|m| m.fyi) {
                box_vec.remove(i);
            } else if let Some(i) = box_vec.iter().position(|m| !m.user) {
                box_vec.remove(i);
            } else {
                box_vec.remove(0);
            }
        }
    }

    pub fn urgent_of(&self, who: &str) -> bool {
        let box_vec = if who == "main" {
            &self.main_inbox
        } else if let Some(a) = self.agents.get(who) {
            &a.inbox
        } else {
            return false;
        };
        box_vec.iter().any(|m| !m.fyi)
    }

    pub fn has_note(&self) -> bool {
        self.main_inbox.iter().any(|m| m.user)
    }

    pub fn take_mail(&mut self, who: &str) -> Value {
        let solo_or_plan = self.main_opts.solo || self.main_opts.plan;
        let box_vec = if who == "main" {
            &mut self.main_inbox
        } else if let Some(a) = self.agents.get_mut(who) {
            &mut a.inbox
        } else {
            return json!({ "texts": [], "callbacks": [] });
        };
        let all = std::mem::take(box_vec);
        let mut texts = Vec::new();
        let mut callbacks = Vec::new();
        for m in all {
            if who == "main" && solo_or_plan && !m.user && !m.all_modes {
                box_vec.push(m);
            } else {
                if let Some(cid) = m.callback_id {
                    callbacks.push(cid);
                }
                texts.push(m.text);
            }
        }
        json!({ "texts": texts, "callbacks": callbacks })
    }

    pub fn clear_inbox(&mut self, id: &str) {
        if let Some(a) = self.agents.get_mut(id) {
            a.inbox.clear();
        }
    }

    pub fn note_from_user(
        &mut self,
        text: &str,
        solo_override: Option<bool>,
        has_cb: bool,
    ) -> Value {
        let solo = solo_override.unwrap_or(self.main_opts.solo || self.main_opts.plan);
        let body = clip_chars(text.trim(), MAIL_MAX.saturating_sub(700));
        if body.is_empty() {
            return json!({ "ok": false });
        }
        let pass = if solo {
            ""
        } else {
            " If it changes what the team builds, tell the managers with subagent_message."
        };
        let cid = if has_cb {
            self.next_callback_id += 1;
            Some(self.next_callback_id)
        } else {
            None
        };
        self.push_mail(
            "main",
            &format!("Message from the user, written while you were working:\n{body}\n\nAct on it now: change what you are doing if it asks for that, and answer it in your next reply.{pass}"),
            false,
            false,
            true,
            cid,
        );
        json!({ "ok": true, "callbackId": cid })
    }

    pub fn note_to_agent(&mut self, text: &str, has_cb: bool) -> Value {
        if self.main_opts.solo || self.main_opts.plan {
            return Value::Null;
        }
        let raw = text.trim();
        let Some(after_at) = raw.strip_prefix('@') else {
            return Value::Null;
        };
        let mine: Vec<&AgentRecord> = self
            .ordered_agents()
            .into_iter()
            .filter(|a| self.is_descendant(a, "main"))
            .collect();
        if mine.is_empty() {
            return Value::Null;
        }
        let after_trim = after_at.trim_start();
        let mut matched_id: Option<String> = None;
        let mut matched_name = String::new();
        let mut body = String::new();

        // Try 4 words down to 1 word matching agent id or name
        let mut word_spans: Vec<(usize, usize)> = Vec::new();
        let mut in_w = false;
        let mut w_start = 0usize;
        for (i, ch) in after_trim.char_indices() {
            if ch.is_whitespace() {
                if in_w {
                    word_spans.push((w_start, i));
                    in_w = false;
                }
            } else if !in_w {
                in_w = true;
                w_start = i;
            }
        }
        if in_w {
            word_spans.push((w_start, after_trim.len()));
        }
        for words in (1..=4usize).rev() {
            if word_spans.len() <= words {
                continue;
            }
            let cand_end = word_spans[words - 1].1;
            let cand = &after_trim[..cand_end];
            let rest = after_trim[cand_end..].trim();
            if rest.is_empty() {
                continue;
            }
            if let Some(a) = Self::find_agent_id(&mine, cand) {
                matched_id = Some(a.id.clone());
                matched_name.clone_from(&a.name);
                body = clip_chars(rest, MAIL_MAX.saturating_sub(700));
                break;
            }
        }
        let Some(id) = matched_id else {
            return Value::Null;
        };
        if body.is_empty() {
            return Value::Null;
        }
        let cid = if has_cb {
            self.next_callback_id += 1;
            Some(self.next_callback_id)
        } else {
            None
        };
        let pending = self.agents.get(&id).is_some_and(Self::is_pending);
        let who = self.who_is(&id);
        self.push_mail(
            &id,
            &format!("Message from the user, written while you were working:\n{body}\n\nIt is addressed to you. Act on it now, and say in your report what you did with it."),
            false,
            false,
            true,
            cid,
        );
        self.push_mail(
            "main",
            &format!(
                "The user sent a note to {who} (it is not for you): {}. Do not work against it.",
                one_line(&body, 400)
            ),
            true,
            false,
            false,
            None,
        );
        json!({
            "id": id,
            "name": matched_name,
            "callbackId": cid,
            "shouldResume": !pending,
            "step": format!("Note to {}", label_of(&matched_name)),
            "log": { "from": "user", "to": id, "chars": body.len(), "resumed": !pending }
        })
    }

    pub fn drop_notes(&mut self) -> usize {
        let mut n = 0usize;
        let prev = self.main_inbox.len();
        self.main_inbox.retain(|m| !m.user);
        n += prev - self.main_inbox.len();
        for a in self.agents.values_mut() {
            let aprev = a.inbox.len();
            a.inbox.retain(|m| !m.user);
            n += aprev - a.inbox.len();
        }
        n
    }

    pub fn ownership_check(
        &self,
        root: &str,
        caller: &str,
        p: &str,
        talk_on: bool,
    ) -> Option<Value> {
        let abs = norm_path(root, p)?;
        let owner = self.owner_of(&abs)?;
        if owner.id == caller {
            return None;
        }
        if let Some(me) = self.agents.get(caller)
            && self.is_descendant(me, &owner.id)
        {
            return None;
        }
        let mine = caller == "main" || self.is_descendant(owner, caller);
        let say = if talk_on {
            "brain_talk"
        } else {
            "team_message"
        };
        let tail = if mine {
            format!(
                "send the change to {} with subagent_message, or wait for its report.",
                owner.id
            )
        } else {
            format!(
                "tell {} what you need with {say}, and keep working on your own files.",
                owner.id
            )
        };
        Some(json!({
            "error": format!(
                "Not written: {} belongs to {} {}, which is still working on it. Do not change it yourself: {tail}",
                shown_path(p),
                owner.id,
                label_of(&owner.name)
            )
        }))
    }

    pub fn shared_check(&self, root: &str, caller: &str, p: &str, talk_on: bool) -> Option<Value> {
        if caller == "main" {
            return None;
        }
        let abs = norm_path(root, p)?;
        let s = self.shared_entry(&abs)?;
        if s.owner == caller {
            return None;
        }
        let say = if talk_on {
            "brain_talk"
        } else {
            "team_message"
        };
        let owner_lbl = if s.owner == "main" {
            "the lead".to_string()
        } else {
            s.owner.clone()
        };
        Some(json!({
            "error": format!(
                "Not written: {} is a shared file of the blueprint, kept by {} so that every part reads the same values. Tell {owner_lbl} what should change in it with {say} and keep building with the current values meanwhile.",
                shown_path(p),
                self.who_is(&s.owner)
            )
        }))
    }

    pub fn note_read(&mut self, root: &str, caller: &str, p: &str) {
        let Some(abs) = norm_path(root, p) else {
            return;
        };
        if let Some(a) = self.agents.get_mut(caller) {
            push_seen_bounded(&mut a.seen, abs.clone());
            a.stale.remove(&abs);
        }
    }

    pub fn note_write(&mut self, root: &str, caller: &str, p: &str) {
        let shown = shown_path(p);
        let ts = now_ms();
        if caller == "main" {
            push_wrote_bounded(&mut self.lead_wrote, shown.clone(), ts);
        } else if let Some(a) = self.agents.get_mut(caller) {
            push_wrote_bounded(&mut a.wrote, shown.clone(), ts);
        }
        let Some(abs) = norm_path(root, p) else {
            return;
        };
        let is_shared_owner = self.shared_entry(&abs).is_some_and(|s| s.owner == caller);
        let who_caller = self.who_is(caller);
        let targets: Vec<(String, bool)> = self
            .ordered_agents()
            .into_iter()
            .filter(|o| {
                Self::is_working(o)
                    && o.id != caller
                    && !o.stale.contains(&abs)
                    && (o.seen.iter().any(|x| x == &abs) || is_shared_owner)
            })
            .map(|o| (o.id.clone(), o.seen.iter().any(|x| x == &abs)))
            .collect();
        for (oid, had_seen) in targets {
            if let Some(om) = self.agents.get_mut(&oid) {
                om.stale.insert(abs.clone());
            }
            let desc = if had_seen {
                ", which you have read"
            } else {
                ", a shared file of the blueprint"
            };
            self.push_mail(
                &oid,
                &format!("Note from Zenith: {who_caller} changed {shown}{desc}. Read it again before you rely on it."),
                true,
                false,
                false,
                None,
            );
        }
    }

    pub fn writes_of(name: &str, args: &Value) -> Vec<(String, Option<String>)> {
        match name {
            "write" => args
                .get("path")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(|p| {
                    vec![(
                        p.to_string(),
                        args.get("content")
                            .and_then(Value::as_str)
                            .map(String::from),
                    )]
                })
                .unwrap_or_default(),
            "edit" => args
                .get("path")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(|p| vec![(p.to_string(), None)])
                .unwrap_or_default(),
            "web_fetch" => args
                .get("save_as")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(|p| vec![(p.to_string(), None)])
                .unwrap_or_default(),
            "apply_patch" => {
                let patch = args.get("patch").and_then(Value::as_str).unwrap_or("");
                patch_targets(patch)
                    .into_iter()
                    .map(|t| (t.path, t.content))
                    .collect()
            }
            _ => Vec::new(),
        }
    }

    pub fn check_writes(
        &mut self,
        root: &str,
        caller: &str,
        name: &str,
        args: &Value,
        talk_on: bool,
        has_roster: bool,
    ) -> Option<Value> {
        if self.main_opts.solo {
            return None;
        }
        let writes = Self::writes_of(name, args);
        for (wpath, wcontent) in writes {
            if let Some(sh) = self.shared_check(root, caller, &wpath, talk_on) {
                return Some(sh);
            }
            if let Some(ow) = self.ownership_check(root, caller, &wpath, talk_on) {
                return Some(ow);
            }
            if caller == "main"
                && (name == "write" || wcontent.is_some())
                && !self.lead.held
                && !self.main_opts.plan
                && self.children_of("main").is_empty()
                && !root.is_empty()
                && args.get("append").and_then(Value::as_bool) != Some(true)
            {
                let target = if name == "write" {
                    args.get("path").and_then(Value::as_str).unwrap_or(&wpath)
                } else {
                    wpath.as_str()
                };
                if !std::path::Path::new(root).join(target).exists() {
                    let txt = if name == "write" {
                        args.get("content").and_then(Value::as_str).unwrap_or("")
                    } else {
                        wcontent.as_deref().unwrap_or("")
                    };
                    let line_cnt = txt.split('\n').count();
                    if (line_cnt > LEAD_LINES || txt.len() > LEAD_CHARS) && has_roster {
                        self.lead.held = true;
                        return Some(json!({
                            "error": "Not written: this is building, and you are the lead. Start the team with team_start (plan + managers) instead. If this single file is the whole job, retry write to proceed."
                        }));
                    }
                }
            }
        }
        None
    }

    pub fn load_of_provider(&self, provider: &str, id: &str) -> Value {
        let mut p_cnt = 0u64;
        let mut m_cnt = 0u64;
        let mut t_cnt = 0u64;
        for a in self.agents.values() {
            let Some(m) = &a.model else {
                continue;
            };
            let same_m = m.provider == provider && m.id == id;
            if same_m {
                t_cnt += 1;
            }
            if !Self::is_working(a) {
                continue;
            }
            if m.provider == provider {
                p_cnt += 1;
            }
            if same_m {
                m_cnt += 1;
            }
        }
        json!({ "provider": p_cnt, "model": m_cnt, "total": t_cnt })
    }

    pub fn loads_map(&self, roster: &[Value]) -> Value {
        let mut map = serde_json::Map::new();
        for r in roster {
            let prov = r.get("provider").and_then(Value::as_str).unwrap_or("");
            let id = r.get("id").and_then(Value::as_str).unwrap_or("");
            let key = r
                .get("key")
                .and_then(Value::as_str)
                .map_or_else(|| format!("{prov}/{id}"), String::from);
            map.insert(key, self.load_of_provider(prov, id));
        }
        Value::Object(map)
    }

    #[allow(clippy::too_many_lines)]
    pub fn start_agent_prep(
        &mut self,
        id: &str,
        ctx: &HostContext,
        fork_prefix_only: bool,
    ) -> Value {
        let Some(a) = self.agents.get(id).cloned() else {
            return json!({ "skip": true });
        };
        if a.status != "queued" && !fork_prefix_only {
            return json!({ "skip": true });
        }
        if let Some(m) = self.agents.get_mut(id) {
            m.status = "working".to_string();
        }
        self.todo_rev += 1;

        let mut swapped = String::new();
        let entry = if a.want.model_ref.is_empty() {
            Value::Null
        } else {
            let e = find_model(&ctx.roster, &a.want.model_ref);
            if e.is_null() {
                swapped.clone_from(&a.want.model_ref);
            }
            e
        };
        let entry = if entry.is_null() && !ctx.roster.is_empty() {
            let loads = self.loads_map(&ctx.roster);
            pick_model(&ctx.roster, &a.want.level, &loads)
        } else {
            entry
        };

        let (chosen_model, chosen_level, effort_source) = if entry.is_null() {
            let pm = if a.parent == "main" {
                None
            } else {
                self.agents.get(&a.parent).and_then(|p| p.model.clone())
            };
            let m = pm.or_else(|| self.main_model.clone());
            (m, a.want.level.clone(), Value::Null)
        } else {
            let m = ModelRef {
                group: entry
                    .get("group")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                provider: entry
                    .get("provider")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                id: entry
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                name: entry
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
            };
            let lvl = entry
                .get("level")
                .and_then(Value::as_str)
                .unwrap_or(&a.want.level)
                .to_string();
            (Some(m), lvl, entry)
        };
        let Some(model) = chosen_model else {
            return json!({ "failNoModel": true });
        };
        let eff = effort_for(&effort_source, &a.want.effort);
        if let Some(m) = self.agents.get_mut(id) {
            m.model = Some(model.clone());
            m.level.clone_from(&chosen_level);
            m.effort.clone_from(&eff);
        }
        let brief_txt = self.brief_for(id, ctx);
        let msg_content = if a.has_fork {
            let p_lbl = if a.parent == "main" {
                "the lead".to_string()
            } else {
                self.agents
                    .get(&a.parent)
                    .map_or_else(|| label_of(&a.name), |p| label_of(&p.name))
            };
            format!(
                "You are a fork of {p_lbl}: everything above is its conversation and the work it did up to the moment it started you. It goes on with its own part meanwhile and receives your report. Do only what is asked here.\n\n{brief_txt}"
            )
        } else {
            brief_txt
        };
        let disp = if model.name.is_empty() {
            &model.id
        } else {
            &model.name
        };
        json!({
            "ok": true,
            "model": model,
            "effort": eff,
            "level": chosen_level,
            "messageContent": msg_content,
            "step": format!("Started {}{} \u{00B7} {disp} \u{00B7} {eff}", label_of(&a.name), if a.preset_title.is_empty() { String::new() } else { format!(" \u{00B7} {}", a.preset_title) }),
            "log": {
                "id": a.id,
                "name": a.name,
                "by": a.parent,
                "preset": if a.preset.is_empty() { Value::Null } else { json!(a.preset) },
                "model": format!("{}/{}", model.provider, model.id),
                "effort": eff,
                "level": chosen_level,
                "files": a.files,
                "skills": a.skills,
                "needs": if a.needs.is_empty() { Value::Null } else { json!(a.needs) },
                "blueprint": self.team.version,
                "swapped": if swapped.is_empty() { Value::Null } else { json!(swapped) },
            }
        })
    }

    pub fn release_ready_ids(&self) -> Vec<String> {
        let mut ready: Vec<&AgentRecord> = self
            .ordered_agents()
            .into_iter()
            .filter(|a| {
                a.status == "queued"
                    && a.needs
                        .iter()
                        .all(|nid| self.ready_for(a, self.agents.get(nid.as_str())))
            })
            .collect();
        let mut with_prio: Vec<(usize, u64, String)> = ready
            .drain(..)
            .map(|a| (self.dependents_of(&a.id), a.created_at, a.id.clone()))
            .collect();
        with_prio.sort_by(|x, y| y.0.cmp(&x.0).then_with(|| x.1.cmp(&y.1)));
        with_prio.into_iter().map(|x| x.2).collect()
    }

    pub fn mark_running(&mut self, id: &str) {
        let now = now_ms();
        if let Some(a) = self.agents.get_mut(id) {
            a.status = "working".to_string();
            a.ended_at = 0;
            a.activity = "thinking".to_string();
            a.reported = false;
            a.calls = 0;
            a.run_at = now;
            a.time_noted = false;
        }
        self.todo_rev += 1;
    }

    pub fn failover_prep(
        &mut self,
        id: &str,
        message: &str,
        roster: &[Value],
        ctx: &HostContext,
    ) -> Value {
        let Some(a) = self.agents.get(id).cloned() else {
            return json!({ "ok": false });
        };
        if a.failovers >= MAX_FAILOVERS {
            return json!({ "ok": false });
        }
        let cur_prov = a.model.as_ref().map_or("", |m| m.provider.as_str());
        let cur_id = a.model.as_ref().map_or("", |m| m.id.as_str());
        let others: Vec<Value> = roster
            .iter()
            .filter(|m| m.get("provider").and_then(Value::as_str) != Some(cur_prov))
            .cloned()
            .collect();
        let pool: Vec<Value> = if others.is_empty() {
            roster
                .iter()
                .filter(|m| m.get("id").and_then(Value::as_str) != Some(cur_id))
                .cloned()
                .collect()
        } else {
            others
        };
        let loads = self.loads_map(roster);
        let entry = pick_model(&pool, &a.level, &loads);
        if entry.is_null() || !Self::is_working(&a) {
            return json!({ "ok": false });
        }
        let next_m = ModelRef {
            group: entry
                .get("group")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            provider: entry
                .get("provider")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            id: entry
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            name: entry
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
        };
        let eff = effort_for(&entry, &a.effort);
        let from = format!("{cur_prov}/{cur_id}");
        if let Some(m) = self.agents.get_mut(id) {
            m.failovers += 1;
            m.model = Some(next_m.clone());
            m.effort.clone_from(&eff);
            m.calls = 0;
            m.run_at = now_ms();
            m.time_noted = false;
            m.seen.clear();
            m.stale.clear();
            m.sigs.clear();
            m.activity = "switching model".to_string();
        }
        let brief_txt = self.brief_for(id, ctx);
        let touched = if a.wrote.is_empty() {
            String::new()
        } else {
            let tail: Vec<&str> = a
                .wrote
                .iter()
                .rev()
                .take(12)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .map(|(p, _)| p.as_str())
                .collect();
            format!(
                "\nFiles already modified/written by the prior attempt: {}.",
                tail.join(", ")
            )
        };
        let prompt = format!(
            "{brief_txt}\n\n# Note from Zenith\nAn earlier attempt at this task on another model was cut off ({}). What it already wrote is in the workspace: look at your files first and go on from there instead of starting over.{touched}",
            one_line(message, 160)
        );
        json!({
            "ok": true,
            "model": next_m,
            "effort": eff,
            "prompt": prompt,
            "step": format!("{} moved to {}", label_of(&a.name), next_m.name),
            "log": {
                "id": id,
                "from": from,
                "to": entry.get("key").and_then(Value::as_str).unwrap_or(""),
                "why": one_line(message, 200),
            }
        })
    }

    #[allow(clippy::too_many_lines)]
    pub fn finish_agent(&mut self, id: &str, status: &str, error: Option<&str>) -> Value {
        let now = now_ms();
        let Some(snap) = self.agents.get(id).cloned() else {
            return Value::Null;
        };
        self.todo_rev += 1;
        self.last_settle_at = now;
        if status == "failed" && snap.calls == 0 {
            self.team.barren += 1;
        } else if snap.calls > 0 {
            self.team.barren = 0;
        }
        let err_str = error.map_or_else(|| snap.error.clone(), String::from);
        let secs = if snap.run_at > 0 {
            (now.saturating_sub(snap.run_at) + 500) / 1000
        } else {
            0
        };
        let result_txt = if status == "failed" {
            format!("It failed: {}", one_line(&err_str, 300))
        } else {
            let cut = one_or_cut(&snap.report, super::HANDOVER_MAX);
            if cut.is_empty() {
                "(no report)".to_string()
            } else {
                cut
            }
        };

        let others: Vec<AgentRecord> = if snap.portion {
            Vec::new()
        } else {
            self.ordered_agents().into_iter().cloned().collect()
        };
        for o in others {
            if !Self::is_working(&o) || o.id == snap.id || o.waiting_for == snap.id {
                continue;
            }
            if o.awaiting.contains(&snap.id) {
                if let Some(om) = self.agents.get_mut(&o.id) {
                    om.awaiting.remove(&snap.id);
                }
                self.push_mail(
                    &o.id,
                    &format!("Note from Zenith: {} {} has finished what you sent back ({status}). Check it again.\n\n{result_txt}", snap.id, label_of(&snap.name)),
                    false,
                    false,
                    false,
                    None,
                );
            } else if o.architect && snap.needs.contains(&o.id) && !snap.tests {
                let pt = if snap.preset_title.is_empty() {
                    String::new()
                } else {
                    format!(", {},", snap.preset_title)
                };
                self.push_mail(
                    &o.id,
                    &format!("Note from Zenith: {} {}{pt} has finished the part it built into your structure ({status}). Fit it in and check it against the contract.\n\n{result_txt}", snap.id, label_of(&snap.name)),
                    false,
                    false,
                    false,
                    None,
                );
            } else if status == "done"
                && o.id != snap.parent
                && (if snap.role == "manager" {
                    o.role == "manager"
                } else {
                    o.parent == snap.parent
                })
            {
                let fs = if snap.files.is_empty() {
                    String::new()
                } else {
                    format!("; its files are final: {}", snap.files.join(", "))
                };
                self.push_mail(
                    &o.id,
                    &format!(
                        "Note from Zenith: {} {} has finished{fs}.",
                        snap.id,
                        label_of(&snap.name)
                    ),
                    true,
                    false,
                    false,
                    None,
                );
            }
        }

        if let Some(m) = self.agents.get_mut(id) {
            m.status = status.to_string();
            m.activity.clear();
            m.ended_at = now;
            if let Some(e) = error {
                m.error = e.to_string();
            }
            m.reopened_by.clear();
            m.sigs.clear();
            m.stale.clear();
            m.known.clear();
            if status == "failed" {
                m.seen.clear();
                m.awaiting.clear();
            }
        }
        let portion_eff = if snap.portion {
            self.portion_done(id)
        } else {
            Value::Null
        };
        let model_lbl = snap
            .model
            .as_ref()
            .map_or_else(String::new, |m| format!("{}/{}", m.provider, m.id));
        json!({
            "portion": portion_eff,
            "forget": status == "failed",
            "report": snap.report,
            "closeAskWhy": if status == "done" || status == "blocked" { "has finished".to_string() } else { format!("has {status}") },
            "log": {
                "id": id,
                "name": snap.name,
                "model": model_lbl,
                "secs": secs,
                "calls": snap.calls,
                "error": if err_str.is_empty() { Value::Null } else { json!(err_str) },
                "said": if snap.portion && !snap.report.is_empty() { json!(one_line(&snap.report, 300)) } else { Value::Null },
            }
        })
    }

    pub fn stop_agent(&mut self, id: &str, why: &str) -> Vec<Value> {
        let mut stopped = Vec::new();
        let kids: Vec<String> = self
            .children_of(id)
            .into_iter()
            .filter(|c| Self::is_pending(c))
            .map(|c| c.id.clone())
            .collect();
        if let Some(a) = self.agents.get_mut(id)
            && let Some(pj) = &mut a.portion_job
        {
            pj.halt = true;
        }
        for cid in kids {
            stopped.extend(self.stop_agent(&cid, "parent stopped"));
        }
        let now = now_ms();
        if let Some(a) = self.agents.get_mut(id) {
            if !Self::is_pending(a) {
                return stopped;
            }
            let secs = if a.run_at > 0 {
                (now.saturating_sub(a.run_at) + 500) / 1000
            } else {
                0
            };
            a.status = "stopped".to_string();
            a.activity.clear();
            a.ended_at = now;
            a.error = why.to_string();
            a.sigs.clear();
            a.stale.clear();
            a.known.clear();
            a.seen.clear();
            a.awaiting.clear();
            self.todo_rev += 1;
            stopped.push(json!({
                "id": id,
                "name": a.name,
                "secs": secs,
                "why": why,
            }));
        }
        stopped
    }

    pub fn resume_prep(&mut self, id: &str, had_messages: bool, ctx: &HostContext) -> Value {
        let initial_brief = if had_messages {
            None
        } else {
            Some(self.brief_for(id, ctx))
        };
        let news = self.catch_up(id, ctx);
        if !news.is_empty()
            && let Some(a) = self.agents.get_mut(id)
        {
            a.inbox.insert(
                0,
                MailEntry {
                    text: clip_chars(&news, MAIL_MAX),
                    fyi: true,
                    all_modes: false,
                    user: false,
                    callback_id: None,
                },
            );
        }
        if let Some(a) = self.agents.get_mut(id) {
            a.error.clear();
            a.nags = 0;
            a.talk_nags = 0;
            a.hook_stops = 0;
            a.idle_stops = 0;
        }
        self.todo_rev += 1;
        json!({ "initialBrief": initial_brief })
    }

    pub fn after_turn_eval(
        &mut self,
        id: &str,
        text: &str,
        publish_nudge_ms: u64,
        wait_max_secs: u64,
    ) -> Value {
        let truncated_rep = clip_chars(text, 60000);
        let is_blocked = truncated_rep
            .trim_start()
            .to_ascii_lowercase()
            .starts_with("blocked:");
        let mut auto_publish = None;
        if let Some(a) = self.agents.get_mut(id) {
            a.report.clone_from(&truncated_rep);
            a.blocked = is_blocked;
            if a.architect && !a.published {
                auto_publish = Some(if self.team.structure_by == id {
                    String::new()
                } else {
                    truncated_rep
                });
            }
        }
        let open_ids = self.waiting_on_ids(id);
        let report = self
            .agents
            .get(id)
            .map_or("", |a| a.report.as_str())
            .to_string();
        let _ = (publish_nudge_ms, wait_max_secs);
        json!({
            "autoPublish": auto_publish,
            "waitingOnIds": open_ids,
            "hasUrgentInbox": self.urgent_of(id),
            "report": report,
        })
    }

    pub fn waiting_on_ids(&self, id: &str) -> Vec<String> {
        let mut out: Vec<String> = self
            .pending_children(id)
            .into_iter()
            .map(|c| c.id.clone())
            .collect();
        if let Some(a) = self.agents.get(id) {
            if a.architect {
                for o in self.ordered_agents() {
                    if Self::is_pending(o)
                        && !o.tests
                        && o.needs.contains(&a.id)
                        && !out.contains(&o.id)
                    {
                        out.push(o.id.clone());
                    }
                }
            }
            for aid in &a.awaiting {
                if self.agents.get(aid).is_some_and(Self::is_working) && !out.contains(aid) {
                    out.push(aid.clone());
                }
            }
        }
        out
    }

    pub fn announce_flush(&mut self) -> usize {
        let snapshot: Vec<AgentRecord> = self.ordered_agents().into_iter().cloned().collect();
        let all_ids: Vec<String> = snapshot.iter().map(|a| a.id.clone()).collect();
        let mut count = 0usize;
        for x in &snapshot {
            if !Self::is_working(x) || x.portion {
                continue;
            }
            let fresh: Vec<String> = snapshot
                .iter()
                .filter(|o| {
                    o.id != x.id
                        && !o.portion
                        && Self::is_pending(o)
                        && !x.known.contains(&o.id)
                        && (o.role == "manager" || o.parent == x.parent || o.parent == x.id)
                })
                .map(Self::team_line)
                .collect();
            if let Some(xm) = self.agents.get_mut(&x.id) {
                for id in &all_ids {
                    xm.known.insert(id.clone());
                }
            }
            if !fresh.is_empty() {
                self.push_mail(
                    &x.id,
                    &format!("Note from Zenith: new on the team:\n{}", fresh.join("\n")),
                    true,
                    false,
                    false,
                    None,
                );
                count += 1;
            }
        }
        count
    }

    #[allow(clippy::too_many_lines, clippy::too_many_arguments)]
    pub fn pre_call_guard(
        &mut self,
        caller: &str,
        name: &str,
        args: &Value,
        ctx: &HostContext,
        gate_enabled: bool,
        publish_nudge_ms: u64,
        has_roster: bool,
    ) -> Value {
        if let Some(g) = self.goal_gate(caller, name, gate_enabled) {
            return json!({ "deny": g["error"] });
        }
        if name == "decision_ask" {
            if let Some(a) = self.agents.get_mut(caller) {
                a.decisions += 1;
            } else {
                self.main_decisions += 1;
            }
        }
        let mut nudge_log = Value::Null;
        if let Some(a) = self.agents.get(caller).cloned()
            && a.role == "manager"
            && (a.early || a.architect)
            && !a.published
            && Self::is_working(&a)
            && a.nudges < 2
        {
            let mins_ms = u64::from(a.minutes) * 60_000;
            let after = if publish_nudge_ms > 0 {
                publish_nudge_ms
            } else {
                (mins_ms * 7 / 10).max(60_000)
            };
            let now = now_ms();
            if now.saturating_sub(if a.run_at > 0 { a.run_at } else { now }) >= after
                && now.saturating_sub(a.nudged_at) >= after
            {
                let waiting_ids: Vec<String> = self
                    .ordered_agents()
                    .into_iter()
                    .filter(|o| o.status == "queued" && o.needs.contains(&a.id) && !o.tests)
                    .map(|o| o.id.clone())
                    .collect();
                if !waiting_ids.is_empty() {
                    let names: Vec<String> = waiting_ids
                        .iter()
                        .take(3)
                        .filter_map(|wid| self.agents.get(wid))
                        .map(|o| format!("{} {}", o.id, label_of(&o.name)))
                        .collect();
                    let more = if waiting_ids.len() > 3 {
                        format!(" and {} more", waiting_ids.len() - 3)
                    } else {
                        String::new()
                    };
                    let verb = if waiting_ids.len() == 1 { "is" } else { "are" };
                    let kind = if a.architect { "structure" } else { "contract" };
                    if let Some(am) = self.agents.get_mut(caller) {
                        am.nudged_at = now;
                        am.nudges += 1;
                    }
                    let n_val = self.agents.get(caller).map_or(1, |x| x.nudges);
                    self.push_mail(
                        caller,
                        &format!("Note from Zenith: {}{more} {verb} waiting for your {kind}. What you have is enough to start on: publish it now with blueprint_write (exact names and values, a line on what is still open), and refine afterwards: publish again with a note, and everyone working gets the update.", names.join(", ")),
                        true,
                        false,
                        false,
                        None,
                    );
                    nudge_log = json!({
                        "id": a.id,
                        "waiting": waiting_ids,
                        "secs": Self::seconds_of(&a),
                        "n": n_val,
                    });
                }
            }
        }
        let track_sigs = (self.agents.contains_key(caller)
            || (caller == "main" && !self.main_opts.plan))
            && !matches!(name, "job_output" | "team_wait" | "subagent_wait");
        if track_sigs {
            let sig = format!("{name} {}", args_sig(args, 500));
            let prev = if let Some(a) = self.agents.get(caller) {
                a.sigs.iter().find(|(s, _)| s == &sig).map_or(0, |(_, c)| *c)
            } else {
                self.lead
                    .sigs
                    .iter()
                    .find(|(s, _)| s == &sig)
                    .map_or(0, |(_, c)| *c)
            };
            if prev >= 5 {
                return json!({
                    "deny": format!(
                        "Circuit breaker: blocked identical repeat #{} of `{name}` with the same arguments. Change your approach, inspect the underlying state, or call `smart_call` for another skill/tool.",
                        prev + 1
                    ),
                    "nudgeLog": nudge_log,
                });
            }
        }
        if let Some(a) = self.agents.get_mut(caller) {
            a.calls += 1;
            if a.calls > HARD_CALLS {
                return json!({ "deny": "Step budget exhausted. Stop calling tools and write your final report now (done, remaining, changed files)." });
            }
        }
        if let Some(held) =
            self.check_writes(&ctx.root, caller, name, args, ctx.talk_on, has_roster)
        {
            return json!({ "deny": held["error"], "nudgeLog": nudge_log });
        }
        json!({ "ok": true, "nudgeLog": nudge_log })
    }

    #[allow(clippy::too_many_lines, clippy::too_many_arguments)]
    pub fn post_call_guard(
        &mut self,
        caller: &str,
        name: &str,
        args: &Value,
        ok: bool,
        via_cli: bool,
        root: &str,
        extra_notes: Vec<String>,
    ) -> Value {
        if ok
            && name == "read"
            && let Some(p) = args.get("path").and_then(Value::as_str)
        {
            self.note_read(root, caller, p);
        }
        if ok {
            for (wp, _) in Self::writes_of(name, args) {
                self.note_write(root, caller, &wp);
            }
            if matches!(name, "todo_write" | "brain_task" | "brain_task_plan") {
                self.todo_rev += 1;
            }
            if CHECK_TOOLS.contains(&name) && self.agents.contains_key(caller) {
                if let Some(a) = self.agents.get_mut(caller) {
                    a.checks += 1;
                }
            }
        }
        let mut notes = extra_notes;
        let track_sigs = (self.agents.contains_key(caller)
            || (caller == "main" && !self.main_opts.plan))
            && !matches!(name, "job_output" | "team_wait" | "subagent_wait");
        if track_sigs {
            let sig = format!("{name} {}", args_sig(args, 500));
            let n = if let Some(a) = self.agents.get_mut(caller) {
                let c = push_bounded_sig(&mut a.sigs, sig);
                if c == 3 || c == 5 {
                    a.loops += 1;
                }
                c
            } else {
                push_bounded_sig(&mut self.lead.sigs, sig)
            };
            if n == 3 {
                notes.push(format!("Note from Zenith: third time you have made exactly this call ({name}). If the result is unchanged, try a different diagnostic or approach before repeating it."));
            } else if n >= 5 {
                notes.push(format!("Note from Zenith (circuit breaker): {n}th identical call to `{name}` with the same arguments. Do NOT repeat this call again; change your approach, inspect the underlying state, or report the blocker."));
            }
        }
        let streak = if let Some(a) = self.agents.get_mut(caller) {
            if ok {
                a.err_streak = 0;
                a.last_err_tool.clear();
                None
            } else {
                a.err_streak = if a.last_err_tool == name {
                    a.err_streak + 1
                } else {
                    1
                };
                a.last_err_tool = name.to_string();
                Some(a.err_streak)
            }
        } else if caller == "main" {
            if ok {
                self.lead.err_streak = 0;
                self.lead.last_err_tool.clear();
                None
            } else {
                self.lead.err_streak = if self.lead.last_err_tool == name {
                    self.lead.err_streak + 1
                } else {
                    1
                };
                self.lead.last_err_tool = name.to_string();
                Some(self.lead.err_streak)
            }
        } else {
            None
        };
        if streak == Some(2) {
            let hint = match name {
                "edit" => "Repeated edit failure: read the target lines first to confirm exact text and indentation before editing.".to_string(),
                "shell" => "Repeated command failure: inspect the exact error, missing dependency, or workdir rather than retrying similar variations.".to_string(),
                "page_check" | "page_audit" => "Repeated page check failure: verify file path/localhost URL and console errors before retrying.".to_string(),
                _ => format!("Repeated {name} failure: check arguments or inspect prerequisite state before calling it again."),
            };
            notes.push(format!("Note from Zenith: {hint}"));
        } else if let Some(s) = streak
            && s >= 4
        {
            notes.push(format!("Note from Zenith (circuit breaker): `{name}` has failed {s} times in a row. Stop retrying `{name}` with the same strategy; diagnose the root cause or switch approach."));
        }

        let mut callbacks: Vec<u64> = Vec::new();
        if let Some(a) = self.agents.get(caller).cloned() {
            if a.calls == SOFT_CALLS {
                notes.push(format!("Note from Zenith: {SOFT_CALLS} tool calls used. Finish essential Done-when items now, then report what is done and what remains."));
            }
            let has_open_wait =
                !self.waiting_on_ids(caller).is_empty() || !a.waiting_for.is_empty();
            let budget_ms = u64::from((a.minutes * 3 / 2).max(3)) * 60_000;
            let elapsed = now_ms().saturating_sub(a.run_at);
            if !a.time_noted
                && name != "subagent_wait"
                && name != "team_wait"
                && a.run_at > 0
                && elapsed > budget_ms
                && !has_open_wait
            {
                if let Some(am) = self.agents.get_mut(caller) {
                    am.time_noted = true;
                }
                notes.push(format!("Note from Zenith: {}m elapsed (budget ~{}m); others are waiting. Finish essentials and report what remains.", (elapsed + 30_000) / 60_000, a.minutes));
            }
            if name == "page_check" || name == "page_audit" {
                let looks = if let Some(am) = self.agents.get_mut(caller) {
                    am.looks += 1;
                    am.looks
                } else {
                    0
                };
                if looks > 0 && looks % 10 == 0 {
                    notes.push(format!("Note from Zenith: {looks} page opens; others are waiting. Fix what is certain, report open items, and finish (page_audit checks all views at once)."));
                }
            }
        }
        if via_cli && name != "subagent_wait" {
            let taken = self.take_mail(caller);
            if let Some(ts) = taken.get("texts").and_then(Value::as_array) {
                for t in ts {
                    if let Some(s) = t.as_str() {
                        notes.push(s.to_string());
                    }
                }
            }
            if let Some(cs) = taken.get("callbacks").and_then(Value::as_array) {
                for c in cs {
                    if let Some(cid) = c.as_u64() {
                        callbacks.push(cid);
                    }
                }
            }
        }
        json!({ "notes": notes, "callbacks": callbacks })
    }

    pub fn steps_completed_by(
        caller: &str,
        name: &str,
        args: &Value,
        prev_todos: &[Value],
    ) -> Vec<Value> {
        if name == "todo_write"
            && let Some(todos) = args.get("todos").and_then(Value::as_array)
        {
            let before: HashSet<String> = prev_todos
                .iter()
                .filter(|t| t.get("status").and_then(Value::as_str) == Some("completed"))
                .filter_map(|t| t.get("content").and_then(Value::as_str))
                .map(|s| s.trim().to_string())
                .collect();
            return todos
                .iter()
                .filter(|t| {
                    t.get("status").and_then(Value::as_str) == Some("completed")
                        && t.get("content")
                            .and_then(Value::as_str)
                            .is_some_and(|c| !c.trim().is_empty() && !before.contains(c.trim()))
                })
                .take(20)
                .enumerate()
                .map(|(i, t)| {
                    let c = t.get("content").and_then(Value::as_str).unwrap_or("").trim();
                    json!({ "id": format!("todo-{}", i + 1), "subject": clip_chars(c, 200), "detail": "" })
                })
                .collect();
        }
        if name == "brain_task" && args.get("action").and_then(Value::as_str) == Some("done") {
            let res = args.get("result").and_then(Value::as_str).unwrap_or("");
            return split_clean_lines(args.get("ids").unwrap_or(&Value::Null))
                .into_iter()
                .take(20)
                .map(|id| {
                    let subj = if res.is_empty() {
                        id.clone()
                    } else {
                        format!("{id}: {}", one_line(res, 120))
                    };
                    json!({ "id": id, "subject": subj, "detail": res })
                })
                .collect();
        }
        let _ = caller;
        Vec::new()
    }

    pub fn shelve_info(&self, caller: &str, name: &str, args: &Value, result: &Value) -> Value {
        if name != "skill_save" && name != "present" {
            return Value::Null;
        }
        let mut owner = if caller == "main" {
            None
        } else {
            self.agents.get(caller)
        };
        while let Some(o) = owner {
            if o.role == "manager" {
                break;
            }
            owner = if o.parent == "main" {
                None
            } else {
                self.agents.get(&o.parent)
            };
        }
        let by = owner.map_or("main", |o| o.id.as_str());
        let who = owner.map_or("Lead", |o| o.name.as_str());
        let entries: Vec<Value> = if name == "skill_save" {
            if let Some(f) = result.get("file").and_then(Value::as_str)
                && !f.is_empty()
            {
                let title = args.get("title").and_then(Value::as_str).unwrap_or("");
                vec![json!({ "path": f, "label": one_line(title, 36), "note": "skill" })]
            } else {
                Vec::new()
            }
        } else if let Some(files) = args.get("files").and_then(Value::as_array) {
            files
                .iter()
                .filter_map(|f| f.get("path").and_then(Value::as_str))
                .filter(|p| !p.trim().is_empty())
                .take(6)
                .map(|p| json!({ "path": p }))
                .collect()
        } else {
            Vec::new()
        };
        if entries.is_empty() {
            Value::Null
        } else {
            json!({ "by": by, "who": who, "entries": entries })
        }
    }

    pub fn standing_changed_broadcast(&mut self, text: &str) {
        let note = standing_changed(text);
        let working: Vec<String> = self
            .ordered_agents()
            .into_iter()
            .filter(|a| Self::is_working(a))
            .map(|a| a.id.clone())
            .collect();
        for id in working {
            self.push_mail(&id, &note, true, false, false, None);
        }
        if self.main_running {
            self.push_mail("main", &note, true, true, false, None);
        }
    }

    pub fn note_usage(&mut self, who: &str, u: &Value) -> Option<Value> {
        let in_tok = u.get("in").and_then(Value::as_u64).unwrap_or(0);
        let out_tok = u.get("out").and_then(Value::as_u64).unwrap_or(0);
        let exact = u.get("exact").and_then(Value::as_bool).unwrap_or(false);
        let cached_val = u.get("cached").and_then(Value::as_u64).unwrap_or(0);
        let wait_val = u.get("wait").and_then(Value::as_u64).unwrap_or(0);
        let ms_val = u.get("ms").and_then(Value::as_u64).filter(|&x| x > 0);
        let label_who = if who == "main" {
            "Lead".to_string()
        } else {
            let a = self.agents.get(who)?;
            if a.name.is_empty() {
                who.to_string()
            } else {
                a.name.clone()
            }
        };
        self.step_log.push(StepLogEntry {
            who: label_who,
            input: in_tok,
            out: out_tok,
            cached: exact.then_some(cached_val),
            ms: ms_val,
            wait: wait_val,
            exact,
        });
        if self.step_log.len() > STEP_LOG_MAX {
            let drop_n = self.step_log.len() - STEP_LOG_MAX;
            self.step_log.drain(0..drop_n);
        }
        let target = if who == "main" {
            &mut self.main_usage
        } else {
            &mut self.agents.get_mut(who)?.usage
        };
        target.input += in_tok;
        target.out += out_tok;
        target.requests += 1;
        if exact {
            target.exact += 1;
            target.cached += cached_val;
            target.exact_in += in_tok;
        }
        if wait_val >= 2000 {
            Some(json!({ "by": who, "ms": wait_val }))
        } else {
            None
        }
    }

    pub fn usage_of(&self, waited_stats: &Value) -> Value {
        let usage_line = |t: &super::UsageStats| {
            let pct = (t.exact_in > 0).then(|| (100 * t.cached + t.exact_in / 2) / t.exact_in);
            json!({
                "in": t.input,
                "out": t.out,
                "tokens": t.input + t.out,
                "requests": t.requests,
                "exact": t.exact,
                "cached": t.cached,
                "cachedPct": pct,
            })
        };
        let mut in_tok = self.main_usage.input;
        let mut out_tok = self.main_usage.out;
        let mut exact_in = self.main_usage.exact_in;
        let mut cached = self.main_usage.cached;
        let mut reqs = self.main_usage.requests;
        let mut exact_cnt = self.main_usage.exact;
        let mut ag_decs = 0u64;
        let mut ag_rows = Vec::new();
        for a in self.ordered_agents() {
            in_tok += a.usage.input;
            out_tok += a.usage.out;
            exact_in += a.usage.exact_in;
            cached += a.usage.cached;
            reqs += a.usage.requests;
            exact_cnt += a.usage.exact;
            ag_decs += a.decisions;
            let mut row = usage_line(&a.usage)
                .as_object()
                .cloned()
                .unwrap_or_default();
            row.insert("id".to_string(), json!(a.id));
            row.insert("name".to_string(), json!(a.name));
            row.insert("decisions".to_string(), json!(a.decisions));
            ag_rows.push(Value::Object(row));
        }
        let tail_steps: Vec<StepLogEntry> = self
            .step_log
            .iter()
            .rev()
            .take(40)
            .cloned()
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        let total_pct = (exact_in > 0).then(|| (100 * cached + exact_in / 2) / exact_in);
        json!({
            "in": in_tok,
            "out": out_tok,
            "tokens": in_tok + out_tok,
            "requests": reqs,
            "exact": exact_cnt,
            "cached": cached,
            "cachedPct": total_pct,
            "lead": usage_line(&self.main_usage),
            "agents": ag_rows,
            "steps": tail_steps,
            "queue": waited_stats,
            "decisions": {
                "main": self.main_decisions,
                "agents": ag_decs,
                "total": self.main_decisions + ag_decs,
            }
        })
    }

    pub fn snapshot(&self, ctx: &HostContext) -> Value {
        let mut out = Vec::new();
        for a in self.ordered_agents() {
            let pending = Self::is_pending(a);
            let todo = ctx.todos.get(&a.id).map_or_else(String::new, |list| {
                if list.is_empty() {
                    String::new()
                } else {
                    let done = list
                        .iter()
                        .filter(|t| t.get("status").and_then(Value::as_str) == Some("completed"))
                        .count();
                    format!("{done}/{}", list.len())
                }
            });
            let model_name = a
                .model
                .as_ref()
                .map_or("", |m| if m.name.is_empty() { &m.id } else { &m.name });
            let report = if pending {
                String::new()
            } else if a.status == "failed" {
                clip_chars(&a.error, 4000)
            } else if !a.report.is_empty() {
                clip_chars(&a.report, 4000)
            } else {
                clip_chars(&a.error, 4000)
            };
            out.push(json!({
                "id": a.id,
                "name": a.name,
                "role": a.role,
                "parent": a.parent,
                "status": a.status,
                "activity": a.activity,
                "preset": a.preset_title,
                "model": model_name,
                "effort": a.effort,
                "task": clip_chars(&a.task, 300),
                "startedAt": if a.run_at > 0 { a.run_at } else { a.created_at },
                "endedAt": a.ended_at,
                "decisions": a.decisions,
                "files": a.files.iter().take(40).cloned().collect::<Vec<_>>(),
                "todo": todo,
                "tokens": a.usage.input + a.usage.out,
                "checks": self.checks_of(&a.id),
                "report": report,
            }));
        }
        Value::Array(out)
    }

    pub fn export_agents_meta(&self) -> Value {
        let out: Vec<Value> = self
            .ordered_agents()
            .into_iter()
            .map(|a| {
                let pending = Self::is_pending(a);
                let status = if pending {
                    "stopped"
                } else {
                    a.status.as_str()
                };
                let error = if pending && a.error.is_empty() {
                    "The program was closed while it was working."
                } else {
                    a.error.as_str()
                };
                let mut m = serde_json::Map::new();
                m.insert("id".to_string(), json!(a.id));
                m.insert("uid".to_string(), json!(a.uid));
                m.insert("role".to_string(), json!(a.role));
                m.insert("parent".to_string(), json!(a.parent));
                m.insert("name".to_string(), json!(a.name));
                m.insert("task".to_string(), json!(a.task));
                m.insert("preset".to_string(), json!(a.preset));
                m.insert("presetTitle".to_string(), json!(a.preset_title));
                m.insert("presetBody".to_string(), json!(a.preset_body));
                m.insert("delegate".to_string(), json!(a.delegate));
                m.insert("architect".to_string(), json!(a.architect));
                m.insert("early".to_string(), json!(a.early));
                m.insert("contract".to_string(), json!(a.contract));
                m.insert("reopen".to_string(), json!(a.reopen));
                m.insert("tests".to_string(), json!(a.tests));
                m.insert("coach".to_string(), json!(a.coach));
                m.insert("skills".to_string(), json!(a.skills));
                m.insert("passSkills".to_string(), json!(a.pass_skills));
                m.insert("after".to_string(), json!(a.after));
                m.insert("minutes".to_string(), json!(a.minutes));
                m.insert("want".to_string(), json!(a.want));
                m.insert("files".to_string(), json!(a.files));
                m.insert("owns".to_string(), json!(a.owns));
                m.insert("done".to_string(), json!(a.done));
                m.insert("decision".to_string(), json!(a.decision));
                m.insert("needs".to_string(), json!(a.needs));
                m.insert("model".to_string(), json!(a.model));
                m.insert("effort".to_string(), json!(a.effort));
                m.insert("level".to_string(), json!(a.level));
                m.insert("status".to_string(), json!(status));
                m.insert("report".to_string(), json!(a.report));
                m.insert("error".to_string(), json!(error));
                m.insert("createdAt".to_string(), json!(a.created_at));
                m.insert("runAt".to_string(), json!(a.run_at));
                m.insert("endedAt".to_string(), json!(a.ended_at));
                m.insert("wSeq".to_string(), json!(a.w_seq));
                m.insert("blocked".to_string(), json!(a.blocked));
                m.insert("published".to_string(), json!(a.published));
                m.insert("in".to_string(), json!(a.usage.input));
                m.insert("out".to_string(), json!(a.usage.out));
                m.insert("requests".to_string(), json!(a.usage.requests));
                m.insert("checks".to_string(), json!(a.checks));
                m.insert("calls".to_string(), json!(a.calls));
                m.insert("jevUnlocked".to_string(), json!(a.jev_unlocked));
                m.insert("jevRouteNote".to_string(), json!(a.jev_route_note));
                m.insert("jevRouted".to_string(), json!(a.jev_routed));
                Value::Object(m)
            })
            .collect();
        Value::Array(out)
    }

    pub fn export_team(&self) -> Value {
        json!({
            "plan": self.team.plan,
            "goal": self.team.goal,
            "success": self.team.success,
            "structure": self.team.structure,
            "structureBy": self.team.structure_by,
            "version": self.team.version,
            "shared": self.team.shared,
            "board": self.team.board,
            "posts": self.team.posts,
        })
    }

    #[allow(clippy::too_many_lines)]
    pub fn restore_agents(
        &mut self,
        list: &[Value],
        saved: Option<&Value>,
        msg_counts: &HashMap<String, usize>,
    ) -> usize {
        if !self.agents.is_empty() {
            return 0;
        }
        let mut records: Vec<&Value> = list
            .iter()
            .filter(|r| {
                r.get("id")
                    .and_then(Value::as_str)
                    .is_some_and(is_valid_restore_id)
                    && r.get("name").and_then(Value::as_str).is_some()
                    && r.get("task").and_then(Value::as_str).is_some()
                    && r.get("role").and_then(Value::as_str).is_some()
            })
            .collect();
        records.sort_by(|x, y| {
            let xi = x.get("id").and_then(Value::as_str).unwrap_or("");
            let yi = y.get("id").and_then(Value::as_str).unwrap_or("");
            xi.len().cmp(&yi.len()).then_with(|| xi.cmp(yi))
        });
        let str_arr = |v: Option<&Value>| -> Vec<String> {
            v.and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(String::from)
                        .collect()
                })
                .unwrap_or_default()
        };
        let mut n = 0usize;
        for r in records {
            let parent = r.get("parent").and_then(Value::as_str).unwrap_or("main");
            if parent != "main" && !self.agents.contains_key(parent) {
                continue;
            }
            let id = r
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let raw_status = r.get("status").and_then(Value::as_str).unwrap_or("stopped");
            let status = if matches!(raw_status, "done" | "failed" | "blocked" | "stopped") {
                raw_status.to_string()
            } else {
                "stopped".to_string()
            };
            let a = AgentRecord {
                id: id.clone(),
                uid: r
                    .get("uid")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                role: r
                    .get("role")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                parent: parent.to_string(),
                name: r
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                task: r
                    .get("task")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                preset: r
                    .get("preset")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                preset_title: r
                    .get("presetTitle")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                preset_body: r
                    .get("presetBody")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                delegate: r.get("delegate").and_then(Value::as_bool).unwrap_or(false),
                architect: r.get("architect").and_then(Value::as_bool).unwrap_or(false),
                early: r.get("early").and_then(Value::as_bool).unwrap_or(false),
                contract: r
                    .get("contract")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                reopen: r.get("reopen").and_then(Value::as_bool).unwrap_or(false),
                tests: r.get("tests").and_then(Value::as_bool).unwrap_or(false),
                coach: r.get("coach").and_then(Value::as_bool).unwrap_or(false),
                skills: str_arr(r.get("skills")),
                pass_skills: str_arr(r.get("passSkills")),
                after: str_arr(r.get("after")),
                minutes: u32::try_from(r.get("minutes").and_then(Value::as_u64).unwrap_or(5))
                    .unwrap_or(5),
                want: r
                    .get("want")
                    .and_then(|v| serde_json::from_value(v.clone()).ok())
                    .unwrap_or_default(),
                files: str_arr(r.get("files")),
                owns: str_arr(r.get("owns")),
                done: str_arr(r.get("done")),
                decision: r.get("decision").and_then(Value::as_bool).unwrap_or(true),
                needs: str_arr(r.get("needs")),
                model: r
                    .get("model")
                    .and_then(|v| serde_json::from_value(v.clone()).ok()),
                effort: r
                    .get("effort")
                    .and_then(Value::as_str)
                    .unwrap_or("medium")
                    .to_string(),
                level: r
                    .get("level")
                    .and_then(Value::as_str)
                    .unwrap_or("medium")
                    .to_string(),
                status,
                report: r
                    .get("report")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                error: r
                    .get("error")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                created_at: r
                    .get("createdAt")
                    .and_then(Value::as_u64)
                    .unwrap_or_else(now_ms),
                run_at: r.get("runAt").and_then(Value::as_u64).unwrap_or(0),
                ended_at: r.get("endedAt").and_then(Value::as_u64).unwrap_or(0),
                w_seq: u32::try_from(r.get("wSeq").and_then(Value::as_u64).unwrap_or(0))
                    .unwrap_or(0),
                blocked: r.get("blocked").and_then(Value::as_bool).unwrap_or(false),
                published: r.get("published").and_then(Value::as_bool).unwrap_or(false),
                reported: true,
                usage: super::UsageStats {
                    input: r.get("in").and_then(Value::as_u64).unwrap_or(0),
                    out: r.get("out").and_then(Value::as_u64).unwrap_or(0),
                    requests: r.get("requests").and_then(Value::as_u64).unwrap_or(0),
                    exact: 0,
                    cached: 0,
                    exact_in: 0,
                },
                checks: r.get("checks").and_then(Value::as_u64).unwrap_or(0),
                calls: u32::try_from(r.get("calls").and_then(Value::as_u64).unwrap_or(0))
                    .unwrap_or(0),
                jev_unlocked: r
                    .get("jevUnlocked")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(Value::as_str)
                            .map(str::to_string)
                            .collect()
                    })
                    .unwrap_or_default(),
                jev_route_note: r
                    .get("jevRouteNote")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                jev_routed: r.get("jevRouted").and_then(Value::as_bool).unwrap_or(false),
                ..AgentRecord::default()
            };
            self.agents.insert(id.clone(), a);
            self.agent_order.push(id.clone());
            if let Some(m_head) = id.strip_prefix('m')
                && let Some(num_str) = m_head.split('.').next()
                && let Ok(num) = num_str.parse::<u32>()
            {
                self.m_seq = self.m_seq.max(num);
            }
            n += 1;
        }
        let _ = msg_counts;
        if n > 0
            && let Some(sv) = saved
            && sv.is_object()
            && self.team.version == 0
            && self.team.plan.is_empty()
        {
            if let Some(v) = sv.get("plan").and_then(Value::as_str) {
                self.team.plan = v.to_string();
            }
            if let Some(v) = sv.get("goal").and_then(Value::as_str) {
                self.team.goal = v.to_string();
            }
            if let Some(v) = sv.get("structure").and_then(Value::as_str) {
                self.team.structure = v.to_string();
            }
            if let Some(v) = sv.get("structureBy").and_then(Value::as_str) {
                self.team.structure_by = v.to_string();
            }
            if let Some(v) = sv.get("version").and_then(Value::as_u64)
                && let Ok(v32) = u32::try_from(v)
            {
                self.team.version = v32;
            }
            if let Some(v) = sv.get("posts").and_then(Value::as_u64)
                && let Ok(p32) = u32::try_from(v)
            {
                self.team.posts = p32;
            }
            self.team.success = str_arr(sv.get("success"));
            if let Some(sh) = sv.get("shared")
                && let Ok(parsed) = serde_json::from_value::<Vec<SharedFile>>(sh.clone())
            {
                self.team.shared = parsed;
            }
            if let Some(bd) = sv.get("board")
                && let Ok(parsed) = serde_json::from_value::<Vec<BoardPost>>(bd.clone())
            {
                self.team.board = parsed;
            }
        }
        if n > 0 {
            self.todo_rev += 1;
        }
        n
    }

    pub fn team_signature(
        &self,
        running_jobs_count: usize,
        msg_counts: &HashMap<String, usize>,
    ) -> String {
        let ag: Vec<String> = self
            .ordered_agents()
            .into_iter()
            .map(|a| {
                let mc = msg_counts.get(&a.id).copied().unwrap_or(0);
                format!(
                    "{}:{}:{mc}:{}:{}",
                    a.id,
                    a.status,
                    a.report.len(),
                    a.files.len()
                )
            })
            .collect();
        format!(
            "{}/{}/{}/{}/{running_jobs_count}#{}",
            self.team.version,
            self.team.board.len(),
            self.team.plan.len(),
            self.team.shared.len(),
            ag.join("|")
        )
    }

    pub fn news_source(&self, kind: &str, by: &str, ctx: &HostContext) -> Value {
        if kind == "workers" {
            let mut ws: Vec<&AgentRecord> = self
                .ordered_agents()
                .into_iter()
                .filter(|o| o.role == "worker" && (by == "main" || o.parent == by))
                .collect();
            ws.sort_by(|a, b| Self::is_pending(b).cmp(&Self::is_pending(a)));
            let items: Vec<Value> = ws
                .into_iter()
                .take(6)
                .map(|w| {
                    let state = if w.status == "done" {
                        "done"
                    } else if w.status == "failed" || w.status == "stopped" {
                        "failed"
                    } else if w.status == "queued" {
                        "queued"
                    } else {
                        "working"
                    };
                    let mut val = if state == "done" { 1.0 } else { 0.0 };
                    if state == "working"
                        && let Some(list) = ctx.todos.get(&w.id)
                        && !list.is_empty()
                    {
                        let completed = list
                            .iter()
                            .filter(|t| {
                                t.get("status").and_then(Value::as_str) == Some("completed")
                            })
                            .count();
                        #[allow(clippy::cast_precision_loss)]
                        let ratio = (completed as f64) / (list.len() as f64);
                        val = ratio.min(0.9);
                    }
                    json!({ "label": w.name, "value": val, "state": state, "note": "" })
                })
                .collect();
            return Value::Array(items);
        }
        if kind == "files" {
            let mut all: Vec<(String, u64)> = if by == "main" {
                self.lead_wrote.clone()
            } else {
                Vec::new()
            };
            for o in self.ordered_agents() {
                if by == "main" || o.id == by || self.is_descendant(o, by) {
                    all.extend(o.wrote.clone());
                }
            }
            all.sort_by_key(|x| x.1);
            let mut latest_pos: HashMap<String, usize> = HashMap::new();
            let mut dedup: Vec<String> = Vec::new();
            for (p, _) in all {
                if let Some(&idx) = latest_pos.get(&p) {
                    dedup[idx].clear();
                }
                latest_pos.insert(p.clone(), dedup.len());
                dedup.push(p);
            }
            let recent: Vec<String> = dedup
                .into_iter()
                .filter(|x| !x.is_empty())
                .rev()
                .take(5)
                .collect();
            return json!(recent);
        }
        Value::Null
    }

    pub fn live_job(&self, ctx: &HostContext) -> Value {
        let mgrs: Vec<&AgentRecord> = self
            .ordered_agents()
            .into_iter()
            .filter(|a| a.parent == "main" && a.role == "manager" && !a.coach)
            .collect();
        if mgrs.is_empty() {
            return Value::Null;
        }
        let mut sum = 0.0f64;
        let mut weight = 0.0f64;
        let mut finished = 0usize;
        let mut failed = 0usize;
        let mut bars = Vec::new();
        for m in &mgrs {
            let kids = self.children_of(&m.id);
            #[allow(clippy::cast_precision_loss)]
            let v = if m.status == "done" {
                1.0
            } else if let Some(pj) = &m.portion_job
                && Self::is_working(m)
            {
                ((pj.done_items as f64) / (pj.total.max(1) as f64)).min(0.95)
            } else if m.status == "failed" || m.status == "stopped" {
                let done = kids.iter().filter(|k| k.status == "done").count();
                if kids.is_empty() {
                    0.0
                } else {
                    (done as f64) / (kids.len() as f64)
                }
            } else if m.status == "queued" {
                0.0
            } else if !kids.is_empty() {
                let ended = kids.iter().filter(|k| !Self::is_pending(k)).count();
                ((ended as f64) / (kids.len() as f64)).min(0.95)
            } else if let Some(list) = ctx.todos.get(&m.id)
                && !list.is_empty()
            {
                let done = list
                    .iter()
                    .filter(|t| t.get("status").and_then(Value::as_str) == Some("completed"))
                    .count();
                ((done as f64) / (list.len() as f64)).min(0.9)
            } else {
                0.0
            };
            #[allow(clippy::cast_precision_loss)]
            let w = kids.len().max(1) as f64;
            sum += v * w;
            weight += w;
            let state = if m.status == "done" {
                "done"
            } else if m.status == "failed" || m.status == "stopped" {
                "failed"
            } else if m.status == "queued" {
                "queued"
            } else {
                "working"
            };
            if state == "done" {
                finished += 1;
            } else if state == "failed" {
                failed += 1;
            }
            if bars.len() < 6 {
                let note = if let Some(pj) = &m.portion_job {
                    format!("{}/{}", pj.finished, pj.portions_total)
                } else if !kids.is_empty() {
                    let ended = kids.iter().filter(|k| !Self::is_pending(k)).count();
                    format!("{ended}/{}", kids.len())
                } else {
                    String::new()
                };
                bars.push(json!({ "label": m.name, "value": v, "state": state, "note": note }));
            }
        }
        let text = if finished == mgrs.len() {
            "Everything is finished".to_string()
        } else {
            let fail_part = if failed > 0 {
                format!(", {failed} failed")
            } else {
                String::new()
            };
            format!("{finished} of {} parts finished{fail_part}", mgrs.len())
        };
        let title = one_line(&self.team.goal, 64);
        json!({
            "value": if weight > 0.0 { sum / weight } else { 0.0 },
            "title": if title.is_empty() { "The whole task".to_string() } else { title },
            "text": text,
            "bars": bars,
        })
    }

    pub fn talk_targets(&self, caller: &str, raw: &Value) -> Value {
        let a_parent = self.agents.get(caller).map(|a| a.parent.as_str());
        let others: Vec<&AgentRecord> = self
            .ordered_agents()
            .into_iter()
            .filter(|x| x.id != caller)
            .collect();
        let toks_raw: String = match raw {
            Value::Array(arr) => arr
                .iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(","),
            Value::String(s) => s.clone(),
            _ => String::new(),
        };
        let mut ids = Vec::new();
        let mut all = false;
        for tok in toks_raw.split([',', ';']) {
            let trimmed = tok.trim();
            if trimmed.is_empty() {
                continue;
            }
            let t = unquote_ref(trimmed).trim_start_matches('@').to_string();
            if matches!(t.as_str(), "lead" | "main" | "the lead" | "the main") {
                if caller != "main" && !ids.contains(&"main".to_string()) {
                    ids.push("main".to_string());
                }
            } else if matches!(t.as_str(), "all" | "team" | "everyone") {
                all = true;
            } else if matches!(t.as_str(), "boss" | "parent" | "manager") {
                if let Some(p) = a_parent
                    && !ids.iter().any(|x| x == p)
                {
                    ids.push(p.to_string());
                }
            } else if let Some(o) = Self::find_agent_id(&others, &t) {
                if !ids.contains(&o.id) {
                    ids.push(o.id.clone());
                }
            } else {
                let list = if others.is_empty() {
                    "nobody else".to_string()
                } else {
                    others
                        .iter()
                        .map(|x| format!("{} {}", x.id, label_of(&x.name)))
                        .collect::<Vec<_>>()
                        .join(", ")
                };
                return json!({ "error": format!("No teammate \"{trimmed}\". On the team: {list}; or \"lead\", or \"all\".") });
            }
        }
        json!({ "ids": ids, "all": all })
    }

    pub fn brain_talk_reopen_check(&self, caller: &str, ids: &[String]) -> Value {
        let a = self.agents.get(caller);
        let mut back = Vec::new();
        let mut gone = Vec::new();
        for id in ids {
            let Some(o) = self.agents.get(id) else {
                continue;
            };
            if Self::is_pending(o) {
                continue;
            }
            let may_reopen =
                a.is_some_and(|me| me.reopen) || caller == "main" || self.is_descendant(o, caller);
            if !may_reopen {
                gone.push(o.id.clone());
                continue;
            }
            if o.reopens >= MAX_REOPENS {
                return json!({ "error": format!("{} {} has been sent back {MAX_REOPENS} times already. Do not send it back again: fix what is small yourself and report what is still open.", o.id, label_of(&o.name)) });
            }
            back.push(o.id.clone());
        }
        let filtered_ids: Vec<String> = ids
            .iter()
            .filter(|id| !gone.contains(id))
            .cloned()
            .collect();
        json!({ "ok": true, "ids": filtered_ids, "back": back, "gone": gone })
    }

    #[allow(clippy::too_many_lines, clippy::too_many_arguments)]
    pub fn brain_talk_commit(
        &mut self,
        caller: &str,
        args: &Value,
        ids: &[String],
        all: bool,
        back: &[String],
        gone: &[String],
        posted: &Value,
    ) -> Value {
        let a_snap = self.agents.get(caller).cloned();
        let me = a_snap
            .as_ref()
            .map_or("main", |a| a.id.as_str())
            .to_string();
        let sender = self.who_is(caller);
        let e = posted.get("entry").unwrap_or(&Value::Null);
        let decided_flag = e.get("decided").and_then(Value::as_bool) == Some(true);
        let e_key = e.get("key").and_then(Value::as_str).unwrap_or("");
        let e_text = e.get("text").and_then(Value::as_str).unwrap_or("");
        let pname = posted.get("name").and_then(Value::as_str).unwrap_or("");
        let ptopic = posted.get("topic").and_then(Value::as_str).unwrap_or("");
        let pstatus = posted.get("status").and_then(Value::as_str).unwrap_or("");
        let pentries = posted.get("entries").and_then(Value::as_u64).unwrap_or(0);
        let pcont = posted.get("continued").and_then(Value::as_bool) == Some(true);
        let pescalate = posted.get("escalate").and_then(Value::as_bool) == Some(true);
        let people: Vec<&str> = posted
            .get("people")
            .and_then(Value::as_array)
            .map(|arr| arr.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();

        let format_talk_mail = |to_you: bool| -> String {
            let dec = if decided_flag {
                if e_key.is_empty() {
                    " \u{2714} decided".to_string()
                } else {
                    format!(" \u{2714} decided {{{e_key}}}")
                }
            } else {
                String::new()
            };
            let arrow = if to_you { " \u{2192} you" } else { "" };
            let reply = if to_you && !decided_flag {
                format!("\n(Answer in the thread: brain_talk, topic \"{ptopic}\".)")
            } else {
                String::new()
            };
            format!(
                "Talk \u{00B7} [[{pname}]] \u{00B7} {sender}{arrow}{dec}:\n{}{reply}",
                one_or_cut(e_text, 1500)
            )
        };

        let urgent_msg = format_talk_mail(true);
        for id in ids {
            self.push_mail(id, &urgent_msg, false, false, false, None);
        }
        let mut quiet_to: HashSet<String> = HashSet::new();
        if all {
            for o in self.ordered_agents() {
                if Self::is_working(o) {
                    quiet_to.insert(o.id.clone());
                }
            }
            quiet_to.insert("main".to_string());
        } else {
            for p in &people {
                let id = if *p == "lead" { "main" } else { *p };
                if id == "main" || self.agents.get(id).is_some_and(Self::is_working) {
                    quiet_to.insert(id.to_string());
                }
            }
        }
        quiet_to.retain(|id| {
            id != &me
                && !ids.contains(id)
                && (id == "main" || self.agents.get(id).is_some_and(Self::is_working))
        });
        if !decided_flag {
            let fyi_msg = format_talk_mail(false);
            for id in &quiet_to {
                self.push_mail(id, &fyi_msg, true, false, false, None);
            }
        }

        let text = args
            .get("text")
            .and_then(Value::as_str)
            .map_or("", str::trim);
        let mut decided_note = String::new();
        if decided_flag {
            let skip: HashSet<String> = ids.iter().cloned().collect();
            let pf = self.post_fact(
                caller,
                &json!({ "text": text, "key": args.get("key"), "topic": ptopic, "evidence": args.get("evidence") }),
                Some(&skip),
            );
            if pf.get("duplicate").and_then(Value::as_bool) == Some(true) {
                let pn = pf.get("n").and_then(Value::as_u64).unwrap_or(0);
                decided_note = format!(" It was decided already (#{pn}).");
            } else {
                let key_tail = if e_key.is_empty() {
                    String::new()
                } else {
                    format!("; a later decision under {{{e_key}}} replaces it")
                };
                decided_note = format!(" Decided: everyone working was told{key_tail}.");
            }
        }

        let mut steps = Vec::new();
        for bid in back {
            if let Some(bm) = self.agents.get_mut(bid) {
                bm.reopens += 1;
                bm.reopened_by = a_snap.as_ref().map_or(String::new(), |x| x.id.clone());
                let sender_lbl = a_snap
                    .as_ref()
                    .map_or_else(|| "The lead".to_string(), |x| label_of(&x.name));
                steps.push(format!(
                    "{sender_lbl} sent work back to {}",
                    label_of(&bm.name)
                ));
            }
            if let Some(me_a) = &a_snap
                && me_a.tests
                && let Some(mm) = self.agents.get_mut(&me_a.id)
            {
                mm.awaiting.insert(bid.clone());
            }
        }
        if pescalate && caller != "main" {
            let plist: Vec<&str> = people.iter().copied().filter(|p| *p != "zenith").collect();
            self.push_mail(
                "main",
                &format!("Note from Zenith: [[{pname}]] has {pentries} entries and nobody has settled it ({}). Read it with brain_talks, then decide it (brain_talk, decide: true) or tell them how to go on.", plist.join(", ")),
                true,
                false,
                false,
                None,
            );
        }
        if ids.iter().any(|x| x == "main") || decided_flag {
            let lbl_part = a_snap.as_ref().map_or(String::new(), |a| {
                format!("{} \u{00B7} ", label_of(&a.name))
            });
            steps.push(format!(
                "Talk \u{00B7} {lbl_part}{ptopic}: {}",
                one_line(text, 80)
            ));
        }
        if let Some(am) = self.agents.get_mut(caller) {
            am.activity = format!("Talk \u{00B7} {ptopic}");
        }
        let names: Vec<String> = ids.iter().map(|id| self.who_is(id)).collect();
        let entry_word = if pentries == 1 { "entry" } else { "entries" };
        let told_part = if !names.is_empty() {
            let verb = if names.len() > 1 { "were" } else { "was" };
            let ans_s = if names.len() > 1 { "" } else { "s" };
            format!(
                "{} {verb} told and answer{ans_s} in the thread; keep working on what you can.",
                names.join(", ")
            )
        } else if all {
            "Everyone working was told.".to_string()
        } else if !quiet_to.is_empty() {
            "The others in the thread were told.".to_string()
        } else {
            "Nobody else is in the thread yet.".to_string()
        };
        let back_part = if back.is_empty() {
            String::new()
        } else {
            format!(
                " {} had finished and is back at work on it; Zenith tells you when it is done.",
                back.join(", ")
            )
        };
        let gone_part = if gone.is_empty() {
            String::new()
        } else {
            let gl: Vec<String> = gone
                .iter()
                .filter_map(|id| self.agents.get(id))
                .map(|o| format!("{} {}", o.id, label_of(&o.name)))
                .collect();
            format!(
                " {} has finished and does not read the talk any more; it is in the thread for the lead and the others. If something in its files has to change, tell the lead (to: \"lead\").",
                gl.join(", ")
            )
        };
        let cont_part = if pcont {
            format!(" The thread was full: this goes on in a new one, [[{pname}]].")
        } else {
            String::new()
        };
        json!({
            "result": format!("In [[{pname}]] ({pstatus}, {pentries} {entry_word}). {told_part}{decided_note}{back_part}{gone_part}{cont_part}"),
            "steps": steps,
            "resumeIds": back,
            "log": {
                "from": me,
                "thread": pname,
                "to": if ids.is_empty() { Value::Null } else { json!(ids) },
                "all": all,
                "decided": decided_flag,
                "entries": pentries,
                "reopened": if back.is_empty() { Value::Null } else { json!(back) },
            }
        })
    }

    pub fn close_asks_mail(&mut self, id: &str, why: &str, dropped: &[Value]) {
        let Some(a_name) = self.agents.get(id).map(|a| a.name.clone()) else {
            return;
        };
        for q in dropped {
            let from = q.get("from").and_then(Value::as_str).unwrap_or("");
            let tid = if from == "lead" { "main" } else { from };
            if tid == "main" || self.agents.get(tid).is_some_and(Self::is_working) {
                let qname = q.get("name").and_then(Value::as_str).unwrap_or("");
                let qtext = q.get("text").and_then(Value::as_str).unwrap_or("");
                self.push_mail(
                    tid,
                    &format!("Note from Zenith: {id} {} {why} without answering you in [[{qname}]] (\u{201C}{}\u{201D}). Work with what you have, or put it to someone else.", label_of(&a_name), one_line(qtext, 100)),
                    false,
                    false,
                    false,
                    None,
                );
            }
        }
    }

    pub fn adopt_plan_commit(&mut self, plan: &str, structure: &str) -> Value {
        let clipped_plan = clip_chars(plan, PLAN_MAX);
        let clipped_struct = clip_chars(structure, STRUCTURE_MAX);
        let plan_changed = clipped_plan != self.team.plan.trim();
        let struct_changed = clipped_struct != self.team.structure.trim();
        if !plan_changed && !struct_changed {
            return json!({ "changed": false });
        }
        if plan_changed {
            self.team.plan = clipped_plan;
        }
        if struct_changed {
            self.team.structure = clipped_struct;
        }
        self.team.version += 1;
        let ver = self.team.version;
        let what = if plan_changed && struct_changed {
            "the plan and the structure"
        } else if plan_changed {
            "the plan"
        } else {
            "the structure"
        };
        let mut body_parts = Vec::new();
        if plan_changed {
            body_parts.push(self.team.plan.clone());
        }
        if struct_changed {
            body_parts.push(self.structure_block());
        }
        let msg = format!(
            "Note from the user, through Zenith: the user rewrote {what} by hand (blueprint v{ver}). It replaces the earlier one and is binding from now on; adapt your work and your lists to it.\n\n{}",
            body_parts.join("\n\n")
        );
        let working: Vec<String> = self
            .ordered_agents()
            .into_iter()
            .filter(|o| Self::is_working(o))
            .map(|o| o.id.clone())
            .collect();
        for oid in working {
            self.push_mail(&oid, &msg, false, false, false, None);
            if let Some(om) = self.agents.get_mut(&oid) {
                om.bp_seen = ver;
            }
        }
        self.push_mail("main", &msg, false, false, false, None);
        json!({
            "changed": true,
            "what": what,
            "version": ver,
            "planChars": self.team.plan.len(),
            "step": format!("The user rewrote {what} \u{00B7} blueprint v{ver}"),
            "planChange": format!("the user rewrote {what}"),
        })
    }

    pub fn deliver_hand_commit(
        &mut self,
        name: &str,
        topic: &str,
        entries: &[Value],
        thread_people: &[String],
    ) -> Value {
        let mut ids: HashSet<String> = HashSet::new();
        for e in entries {
            if let Some(tos) = e.get("to").and_then(Value::as_array) {
                for to_v in tos {
                    let to = to_v.as_str().unwrap_or("");
                    if to == "all" {
                        for o in self.ordered_agents() {
                            if Self::is_working(o) {
                                ids.insert(o.id.clone());
                            }
                        }
                    } else if to == "lead" {
                        ids.insert("main".to_string());
                    } else if self.agents.contains_key(to) {
                        ids.insert(to.to_string());
                    }
                }
            }
        }
        if ids.is_empty() {
            for who in thread_people {
                let id = if who == "lead" { "main" } else { who.as_str() };
                if self.agents.contains_key(id) {
                    ids.insert(id.to_string());
                }
            }
        }
        ids.insert("main".to_string());
        let body_lines: Vec<String> = entries
            .iter()
            .map(|e| one_or_cut(e.get("text").and_then(Value::as_str).unwrap_or(""), 800))
            .collect();
        let text = format!(
            "Note from the user, through Zenith: the user wrote in [[{name}]]:\n{}\nTake it into account now; answer in the thread (brain_talk, topic \"{topic}\") when it asks something.",
            body_lines.join("\n")
        );
        let targets: Vec<String> = ids.iter().cloned().collect();
        for id in &targets {
            if id == "main" || self.agents.get(id).is_some_and(Self::is_working) {
                self.push_mail(id, &text, false, false, false, None);
            }
        }
        for e in entries {
            if e.get("decided").and_then(Value::as_bool) == Some(true) {
                let _ = self.post_fact(
                    "user",
                    &json!({
                        "text": e.get("text"),
                        "key": e.get("key"),
                        "topic": topic,
                    }),
                    Some(&ids),
                );
            }
        }
        json!({ "step": format!("The user wrote in the thread \u{201C}{topic}\u{201D}") })
    }
}
