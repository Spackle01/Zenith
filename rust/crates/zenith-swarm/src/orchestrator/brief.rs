//! Blueprint, board, handover, brief, progress, and prompt formatting for `SwarmEngine`.

use super::{
    AgentRecord, BARREN_LIMIT, BOARD_CHARS, BoardPost, HANDOVER_MAX, HostContext, IDLE_TOLD,
    SIDE_LANES, SwarmEngine, clip_chars, label_of, now_ms, one_line, one_or_cut,
};
use serde_json::Value;
use std::collections::HashSet;
use std::fmt::Write as _;
use zenith_harness::prompts::{PARALLEL, REPORT, portion_prompt, rules_for, standing, talk_words};

fn tw(talk_on: bool, s: &str) -> String {
    if talk_on {
        talk_words(s)
    } else {
        s.to_string()
    }
}

fn say_cmd(talk_on: bool) -> &'static str {
    if talk_on {
        "brain_talk"
    } else {
        "team_message"
    }
}

fn mins_since(ms_start: u64, now: u64) -> u64 {
    (now.saturating_sub(ms_start) + 30_000) / 60_000
}

impl SwarmEngine {
    pub fn post_line(p: &BoardPost) -> String {
        let mut s = format!("#{} {}", p.n, p.who);
        if !p.topic.is_empty() {
            let _ = write!(s, " [{}]", p.topic);
        }
        if !p.key.is_empty() {
            let _ = write!(s, " {{{}}}", p.key);
        }
        let _ = write!(s, ": {}", p.text);
        if !p.evidence.is_empty() {
            let _ = write!(s, " \u{2014} evidence: {}", p.evidence.join(", "));
        }
        s
    }

    pub fn board_current(&self) -> Vec<&BoardPost> {
        self.team
            .board
            .iter()
            .filter(|p| p.superseded_by == 0)
            .collect()
    }

    pub fn structure_block(&self) -> String {
        let mut parts = Vec::new();
        if !self.team.structure.is_empty() {
            parts.push(format!(
                "## Structure and contract (by {})\n{}",
                self.who_is(&self.team.structure_by),
                self.team.structure
            ));
        }
        for o in self.ordered_agents() {
            if o.early && !o.contract.is_empty() {
                let title = if o.preset_title.is_empty() {
                    "Contract"
                } else {
                    o.preset_title.as_str()
                };
                parts.push(format!(
                    "## {title} contract (by {})\n{}",
                    self.who_is(&o.id),
                    o.contract
                ));
            }
        }
        parts.join("\n\n")
    }

    pub fn success_lines(&self) -> Vec<String> {
        self.team
            .success
            .iter()
            .enumerate()
            .map(|(i, s)| format!("{}. {s}", i + 1))
            .collect()
    }

    pub fn goal_block(&self, talk_on: bool) -> String {
        if self.team.goal.is_empty() {
            return String::new();
        }
        let mut s = format!("## The goal of the whole job\n{}", self.team.goal);
        if !self.team.success.is_empty() {
            let _ = write!(
                s,
                "\nThe job is done when:\n{}",
                self.success_lines().join("\n")
            );
        }
        if !self.main_request.is_empty() {
            let _ = write!(
                s,
                "\nWhat the user asked: {}\nThe job is that and nothing else: no extra deliverable, tool or rulebook.",
                one_line(&self.main_request, 400)
            );
        }
        let _ = write!(
            s,
            "\nYour part is one share of it (measured by Done-when). If unreachable or wrong, say so at once ({}, to the lead).",
            say_cmd(talk_on)
        );
        s
    }

    pub fn job_check(&self) -> String {
        if self.team.goal.is_empty() && self.team.success.is_empty() {
            return String::new();
        }
        let mine = self.children_of("main");
        if !mine.is_empty() && mine.iter().all(|a| a.portion_job.is_some()) {
            let mut s = String::new();
            if !self.team.goal.is_empty() {
                let _ = writeln!(s, "The goal was: {}", self.team.goal);
            }
            if !self.main_request.is_empty() {
                let _ = writeln!(s, "The user asked: {}", one_line(&self.main_request, 400));
            }
            s.push_str("Zenith looked for every output itself: the report above is the check. Answer the user now, in a few sentences: how many items are done, what was skipped and why, where the outputs are. Do not open, measure, run scripts on or redo the items.");
            return s;
        }
        let unchecked: Vec<&AgentRecord> = mine
            .into_iter()
            .filter(|m| {
                m.status == "done" && !m.files.is_empty() && self.checks_of(&m.id) == 0 && !m.tests
            })
            .collect();
        let mut s = String::new();
        if !self.team.goal.is_empty() {
            let _ = writeln!(s, "The goal was: {}", self.team.goal);
        }
        if !self.team.success.is_empty() {
            let _ = writeln!(
                s,
                "The job is done when:\n{}",
                self.success_lines().join("\n")
            );
        }
        if !self.main_request.is_empty() {
            let _ = writeln!(s, "The user asked: {}", one_line(&self.main_request, 400));
        }
        if !unchecked.is_empty() {
            let list: Vec<String> = unchecked
                .iter()
                .map(|m| format!("{} {}", m.id, label_of(&m.name)))
                .collect();
            let _ = writeln!(
                s,
                "Unchecked managers (0 checks run): {} \u{2014} bounce unproven checks or verify before concluding.",
                list.join(", ")
            );
        }
        s.push_str("Verify each against the reports first, and the result against what the user asked, not only against these checks. A check that no report proves goes back to its owner (subagent_message) or Kritik; tell the user what passes and what remains open.");
        s
    }

    pub fn blueprint_block(&self, talk_on: bool, plan_note_name: &str) -> String {
        if self.team.version == 0 {
            return String::new();
        }
        let note = if talk_on && !plan_note_name.is_empty() {
            format!(" Also at [[{plan_note_name}]] with change reasons.")
        } else {
            String::new()
        };
        let mut parts = vec![format!(
            "# Blueprint v{} (the team's plan; binding for everyone){note}",
            self.team.version
        )];
        let g = self.goal_block(talk_on);
        if !g.is_empty() {
            parts.push(g);
        }
        if !self.team.plan.is_empty() {
            parts.push(self.team.plan.clone());
        }
        let st = self.structure_block();
        if !st.is_empty() {
            parts.push(st);
        }
        if !self.team.shared.is_empty() {
            let list: Vec<String> = self
                .team
                .shared
                .iter()
                .map(|s| {
                    let owner = if s.owner == "main" { "lead" } else { &s.owner };
                    format!("{} ({owner})", s.path)
                })
                .collect();
            parts.push(format!(
                "Shared files (read for shared names/values; only owner edits): {}",
                list.join(", ")
            ));
        }
        parts.join("\n\n")
    }

    pub fn team_line(o: &AgentRecord) -> String {
        let state = if o.status == "queued" {
            let verb = if o.needs.len() > 1 { "are" } else { "is" };
            format!(" (starts when {} {verb} ready)", o.needs.join(", "))
        } else if Self::is_working(o) {
            String::new()
        } else {
            " (finished)".to_string()
        };
        let preset_part = if o.preset_title.is_empty() {
            String::new()
        } else {
            format!(", {}", o.preset_title)
        };
        let owns_part = if o.files.is_empty() {
            String::new()
        } else {
            format!(" \u{00B7} owns {}", o.files.join(", "))
        };
        format!(
            "- {} {}{preset_part}{state}{owns_part} \u{00B7} {}",
            o.id,
            label_of(&o.name),
            one_line(&o.task, 160)
        )
    }

    pub fn team_lines(&self, me: Option<&AgentRecord>) -> Vec<String> {
        self.ordered_agents()
            .into_iter()
            .filter(|o| {
                if let Some(m) = me
                    && o.id == m.id
                {
                    return false;
                }
                if !(Self::is_pending(o) || o.status == "done") {
                    return false;
                }
                o.role == "manager" || me.is_some_and(|m| o.parent == m.parent || o.parent == m.id)
            })
            .map(Self::team_line)
            .collect()
    }

    pub fn board_block(&self) -> String {
        let cur = self.board_current();
        if cur.is_empty() {
            return String::new();
        }
        let mut keep = Vec::new();
        let mut chars = 0usize;
        let mut dropped = 0usize;
        for (i, p) in cur.iter().enumerate().rev() {
            let l = Self::post_line(p);
            if !keep.is_empty() && chars + l.len() > BOARD_CHARS {
                dropped = i + 1;
                break;
            }
            chars += l.len() + 1;
            keep.push(l);
        }
        keep.reverse();
        let drop_note = if dropped > 0 {
            format!("; {dropped} older post(s) left out")
        } else {
            String::new()
        };
        format!(
            "# Board (facts the team has fixed so far{drop_note})\n{}",
            keep.join("\n")
        )
    }

    pub fn handover(&self, a: &AgentRecord, talk_on: bool) -> String {
        let mut out = Vec::new();
        for id in &a.needs {
            let Some(n) = self.agents.get(id) else {
                continue;
            };
            let pt = if n.preset_title.is_empty() {
                String::new()
            } else {
                format!(" ({})", n.preset_title)
            };
            let head = format!("## {} {}{pt}", n.id, label_of(&n.name));
            if Self::is_pending(n) {
                out.push(format!(
                    "{head}\nHas published the structure you build into; it is in the blueprint above. It is still working and will fit your part in when you are done, so keep to its contract exactly and tell it ({}) the moment something in it does not work.",
                    say_cmd(talk_on)
                ));
            } else if n.status == "done" || n.status == "blocked" {
                let rep = one_or_cut(&n.report, HANDOVER_MAX);
                let body = if rep.is_empty() {
                    "(no report)".to_string()
                } else {
                    rep
                };
                let files = if n.files.is_empty() {
                    String::new()
                } else {
                    format!("\nIts files: {}", n.files.join(", "))
                };
                out.push(format!("{head}, {}\n{body}{files}", n.status));
            } else {
                let err = if n.error.is_empty() {
                    String::new()
                } else {
                    format!(": {}", one_line(&n.error, 200))
                };
                out.push(format!(
                    "{head} did not finish ({}{err}). Work with what is in the workspace and say in your report what was missing.",
                    n.status
                ));
            }
        }
        if out.is_empty() {
            String::new()
        } else {
            format!(
                "# Hand-over from those you waited for\n{}",
                out.join("\n\n")
            )
        }
    }

    pub fn talk_brief(ctx: &HostContext) -> String {
        let mut lines = vec!["# The team talks in the brain".to_string()];
        if !ctx.plan_note_name.is_empty() {
            lines.push(format!(
                "Blueprint note: [[{}]]. Flag plan issues in thread \"Plan\" (brain_talk, to: \"lead\").",
                ctx.plan_note_name
            ));
        }
        lines.push(
            "Use brain_talk (decide: true for shared facts) and brain_talks for team threads."
                .to_string(),
        );
        if ctx.open_talk_block.is_empty() {
            lines.push("No thread is open yet.".to_string());
        } else {
            lines.push(ctx.open_talk_block.clone());
        }
        lines.join("\n")
    }

    #[allow(clippy::too_many_lines)]
    pub fn brief_for(&mut self, id: &str, ctx: &HostContext) -> String {
        let Some(a) = self.agents.get(id).cloned() else {
            return String::new();
        };
        let parent = if a.parent == "main" {
            None
        } else {
            self.agents.get(&a.parent)
        };
        let from_lbl = parent.map_or_else(
            || "the lead".to_string(),
            |p| format!("{} {}", p.id, label_of(&p.name)),
        );
        // What every agent spawned with this one reads too comes first (the user's words, the work this piece
        // belongs to, the blueprint, the board, the workspace), what is this agent's own last, its task at the
        // very end: siblings' first requests share all of the first part in a provider's prompt cache, and a
        // model follows the task best where it reads it last.
        let mut out: Vec<String> = Vec::new();
        let section = |out: &mut Vec<String>, text: String| {
            if !out.is_empty() {
                out.push(String::new());
            }
            out.push(text);
        };
        if !self.main_request.is_empty() {
            section(
                &mut out,
                format!(
                    "# What the user asked, in their words (the job is this; your task below is your share)\n{}",
                    self.main_request
                ),
            );
        }
        if !a.portion
            && let Some(p) = parent
        {
            section(
                &mut out,
                format!(
                    "# The work your piece belongs to (context)\n{}: {}",
                    label_of(&p.name),
                    clip_chars(&p.task, 6000)
                ),
            );
        }
        let bp = self.blueprint_block(ctx.talk_on, &ctx.plan_note_name);
        if !bp.is_empty() {
            section(&mut out, bp);
        }
        if !a.portion {
            let bb = self.board_block();
            if !bb.is_empty() {
                section(&mut out, bb);
            }
            if ctx.talk_on {
                section(&mut out, Self::talk_brief(ctx));
            }
        }
        if !a.portion && (!ctx.project_brief.is_empty() || !ctx.workspace_map.is_empty()) {
            let ws_parts: Vec<&str> = [ctx.project_brief.as_str(), ctx.workspace_map.as_str()]
                .into_iter()
                .filter(|s| !s.is_empty())
                .collect();
            section(
                &mut out,
                format!(
                    "# The workspace right now (read what you need; no need to list it first)\n{}",
                    ws_parts.join("\n")
                ),
            );
        }
        let who = if a.role == "manager" {
            if a.preset_title.is_empty() {
                "a manager".to_string()
            } else {
                format!("the {}", a.preset_title)
            }
        } else {
            format!("a worker of {from_lbl}")
        };
        section(
            &mut out,
            format!("# Who you are\nYou are {} ({id}), {who}.", label_of(&a.name)),
        );
        if !a.portion {
            let mates = self.team_lines(Some(&a));
            if !mates.is_empty() {
                section(
                    &mut out,
                    format!("# The team right now (you are {id})\n{}", mates.join("\n")),
                );
            }
        }
        let ho = self.handover(&a, ctx.talk_on);
        if !ho.is_empty() {
            section(&mut out, ho);
        }
        if ctx.brain_on
            && let Some(tb) = ctx.task_briefs.get(id)
            && !tb.is_empty()
        {
            section(&mut out, tb.clone());
        }
        let waiting: Vec<&AgentRecord> = self
            .ordered_agents()
            .into_iter()
            .filter(|o| o.status == "queued" && o.needs.iter().any(|x| x == id))
            .collect();
        if !waiting.is_empty() {
            let names: Vec<String> = waiting
                .iter()
                .map(|o| {
                    let pt = if o.preset_title.is_empty() {
                        String::new()
                    } else {
                        format!(" ({})", o.preset_title)
                    };
                    format!("{} {}{pt}", o.id, label_of(&o.name))
                })
                .collect();
            let suffix = if a.architect {
                " start once you publish structure via blueprint_write \u{2014} do that first."
            } else if a.early {
                " start once you publish your contract via blueprint_write (as soon as it is firm) or when you finish."
            } else {
                " start when you finish and receive your report as hand-over."
            };
            section(
                &mut out,
                format!("# Waiting for you\n{}{suffix}", names.join(", ")),
            );
        }
        section(
            &mut out,
            format!("# Your task\nFrom {from_lbl}:\n\n{}", a.task),
        );
        if !a.done.is_empty() {
            let list: Vec<String> = a
                .done
                .iter()
                .enumerate()
                .map(|(i, d)| format!("{}. {d}", i + 1))
                .collect();
            section(&mut out, format!("# Done when\n{}", list.join("\n")));
        }
        if !a.files.is_empty() {
            let workers_note = if a.role == "manager" {
                "(and your workers) "
            } else {
                ""
            };
            section(
                &mut out,
                format!(
                    "# Files you own\nOnly you {workers_note}change these while you work: {}",
                    a.files.join(", ")
                ),
            );
        }
        section(
            &mut out,
            format!(
                "# Time\nTarget: about {} minute{}; others are waiting.",
                a.minutes,
                if a.minutes == 1 { "" } else { "s" }
            ),
        );
        let ver = self.team.version;
        let posts = self.team.posts;
        let all_ids: HashSet<String> = self.agents.keys().cloned().collect();
        if let Some(mut_a) = self.agents.get_mut(id) {
            mut_a.bp_seen = ver;
            mut_a.board_seen = posts;
            mut_a.known = all_ids;
        }
        out.join("\n")
    }

    pub fn catch_up(&mut self, id: &str, ctx: &HostContext) -> String {
        let Some((bp_seen, board_seen)) = self.agents.get(id).map(|a| (a.bp_seen, a.board_seen))
        else {
            return String::new();
        };
        let mut parts = Vec::new();
        if self.team.version > bp_seen {
            parts.push(format!(
                "The blueprint changed since you finished. It replaces the one in your brief:\n\n{}",
                self.blueprint_block(ctx.talk_on, &ctx.plan_note_name)
            ));
        }
        let posts: Vec<String> = self
            .team
            .board
            .iter()
            .filter(|p| p.n > board_seen && p.from != id)
            .map(Self::post_line)
            .collect();
        if !posts.is_empty() {
            parts.push(format!(
                "New on the board since you finished:\n{}",
                posts.join("\n")
            ));
        }
        let ver = self.team.version;
        let total_posts = self.team.posts;
        if let Some(a) = self.agents.get_mut(id) {
            a.bp_seen = ver;
            a.board_seen = total_posts;
        }
        parts.join("\n\n")
    }

    pub fn skill_text_from_ctx(ids: &[String], skills: &[Value]) -> String {
        let mut out = Vec::new();
        for sid in ids {
            let low = sid.to_lowercase();
            if let Some(s) = skills.iter().find(|k| {
                k.get("id")
                    .and_then(Value::as_str)
                    .is_some_and(|x| x.to_lowercase() == low)
            }) {
                let title = s.get("title").and_then(Value::as_str).unwrap_or(sid);
                let body = s.get("body").and_then(Value::as_str).unwrap_or("");
                out.push(format!("## Skill: {title} ({sid})\n{body}"));
            }
        }
        out.join("\n\n")
    }

    #[allow(clippy::too_many_lines)]
    pub fn prompt_for(&self, id: &str, ctx: &HostContext) -> String {
        let Some(a) = self.agents.get(id) else {
            return String::new();
        };
        let st = standing(&ctx.standing);
        let mut head = Vec::new();
        if !st.is_empty() {
            head.push(st);
        }
        if a.role == "manager" {
            let role_desc = if a.preset_title.is_empty() {
                "a manager".to_string()
            } else {
                format!("the {}", a.preset_title)
            };
            head.push(format!(
                "You are {role_desc} on a team in Zenith sharing one workspace. The first message is your brief: who you are, your task and its context."
            ));
            let body = if a.preset_body.is_empty() {
                "Own your part end-to-end: plan, do small work yourself, delegate sizeable pieces, verify reports, and report back.".to_string()
            } else {
                tw(ctx.talk_on, &a.preset_body)
            };
            head.push(body);
            let share_via = if ctx.talk_on {
                "via brain_talk (decide: true)"
            } else {
                "on the board"
            };
            head.push(format!(
                "Act first: start with a tool call immediately (split, shared values, or first file), not silent planning. Share dependencies {share_via} first."
            ));
        } else {
            head.push("You are a worker on a team in Zenith sharing one workspace. The first message is your brief: who you are, your task and its context. Build your piece completely in your own files until every Done-when check passes.".to_string());
        }
        let sk_text = Self::skill_text_from_ctx(&a.skills, &ctx.skills);
        if !sk_text.is_empty() {
            head.push(format!("# Your skills\n{}", tw(ctx.talk_on, &sk_text)));
        }
        head.push("# Working in the team".to_string());
        head.push(if a.portion {
            portion_prompt()
        } else {
            rules_for(ctx.talk_on)
        });
        if a.delegate {
            let pass_txt = if a.pass_skills.is_empty() {
                "omitted = none".to_string()
            } else {
                format!("omitted = your standard set: {}", a.pass_skills.join(", "))
            };
            head.push("# Your workers".to_string());
            head.push(format!(
                "Do small tasks yourself; delegate sizeable pieces via subagent_spawn. {PARALLEL} Workers see only their brief and blueprint, so pass objective, boundary, files, output form, 2-4 checks and skills ({pass_txt}). Normally 2-6 workers, not one per file."
            ));
            head.push("Then subagent_wait, verify reports against checks, and steer via subagent_message (what failed and what good looks like). After 2 failures, change approach (split, context, model); never resend the same brief. You own their output.".to_string());
            head.push(format!("Skills you can pass:\n{}", ctx.compact_skills));
            if ctx.decision_available {
                head.push("You have decision_ask (noul/choice/score, no generation) for bounded judgements. Workers start with it; pass decision: false for pure building/writing/exploring, or toggle via decision_grant.".to_string());
            }
        } else if a.decision && ctx.decision_available {
            head.push("# Decision model".to_string());
            head.push("You have decision_ask (noul/choice/score, no text generation) for bounded judgements in your piece (sorting, gates, yes/no). One judgement per question, batch in one call, keep rules in code; noul >0.7 yes, <0.3 no, handle the middle band explicitly.".to_string());
        }
        let mut out = vec![head.join("\n")];
        if a.delegate && !ctx.roster_text.is_empty() {
            out.push(ctx.roster_text.clone());
        }
        if a.reopen {
            out.push(format!(
                "You can reopen finished work via {} naming the fix; Zenith notifies you when done so you can recheck.",
                say_cmd(ctx.talk_on)
            ));
        }
        let bt = if a.role == "manager" {
            &ctx.brain_prompt_manager
        } else {
            &ctx.brain_prompt_worker
        };
        if !bt.is_empty() {
            out.push(bt.clone());
        }
        if !a.portion {
            out.push(REPORT.to_string());
        }
        if !ctx.environment.is_empty() {
            out.push(ctx.environment.clone());
        }
        if !ctx.project_notes.is_empty() {
            out.push(ctx.project_notes.clone());
        }
        // Who this agent is stays out of it (the brief says it): the system text is then the same for agents of
        // one kind (the workers of one manager, two managers of one preset), and a provider's prompt cache serves
        // the tools, the system text and the shared start of the brief of each sibling's first request from the
        // first one's.
        out.into_iter()
            .filter(|x| !x.is_empty())
            .collect::<Vec<_>>()
            .join("\n")
    }

    pub fn lane_text(working: &[&AgentRecord], waiting: &[&AgentRecord]) -> String {
        let only = working[0];
        let wait_part = if waiting.is_empty() {
            " and nothing else runs".to_string()
        } else {
            let names: Vec<String> = waiting
                .iter()
                .map(|a| format!("{} {}", a.id, label_of(&a.name)))
                .collect();
            let verb = if waiting.len() == 1 { "waits" } else { "wait" };
            format!(", and {} {verb} for it", names.join(", "))
        };
        format!(
            "Only {} {} is at work{wait_part}: a team that waits for one agent is a queue. Start now, in this step, the lanes that need nothing from it (subagent_spawn, one per lane, each with files of its own or read-only, and done_when checks): {SIDE_LANES}. ",
            only.id,
            label_of(&only.name)
        )
    }

    pub fn beside_text(names: &[String]) -> String {
        format!(
            "The needs given to {} were ignored: a side lane starts at once and waits for nobody. To tidy what a manager has finished, start another one when that manager is done.",
            names.join(", ")
        )
    }

    pub fn start_hint(caller: &str, free: &[Value]) -> String {
        let file = free
            .first()
            .and_then(|v| v.get("file"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let shown_items: Vec<String> = free
            .iter()
            .take(6)
            .map(|i| {
                let id = i.get("id").and_then(Value::as_str).unwrap_or("");
                let tx = i.get("text").and_then(Value::as_str).unwrap_or("");
                format!("{id} {}", one_line(tx, 80))
            })
            .collect();
        let more = if free.len() > 6 {
            format!("; \u{2026} {} more", free.len() - 6)
        } else {
            String::new()
        };
        let child = if caller == "main" {
            "manager"
        } else {
            "worker"
        };
        format!(
            "Free to start now in [[{file}]], nobody has them: {}{more}. What can run beside the others, start now: one {child} per piece, all in the same step, each told its items by number. What you do yourself, claim with brain_task.",
            shown_items.join("; ")
        )
    }

    pub fn lonely_main(&self) -> Option<(Vec<&AgentRecord>, Vec<&AgentRecord>)> {
        let mine = self.pending_children("main");
        let working: Vec<&AgentRecord> = mine
            .iter()
            .copied()
            .filter(|a| Self::is_working(a) && !a.coach)
            .collect();
        let waiting: Vec<&AgentRecord> = mine
            .iter()
            .copied()
            .filter(|a| a.status == "queued")
            .collect();
        if working.len() != 1 || (working[0].alone && waiting.is_empty()) {
            None
        } else {
            Some((working, waiting))
        }
    }

    pub fn lane_note(&mut self, caller: &str) -> String {
        if caller != "main" {
            return String::new();
        }
        let Some((working, waiting)) = self.lonely_main() else {
            return String::new();
        };
        let text = Self::lane_text(&working, &waiting);
        let wait_ids: Vec<&str> = waiting.iter().map(|a| a.id.as_str()).collect();
        let key = format!("{}|{}", working[0].id, wait_ids.join(","));
        let p = self.pace.entry(caller.to_string()).or_default();
        if p.lane_key == key || p.lanes >= IDLE_TOLD {
            return String::new();
        }
        p.lane_key = key;
        p.lanes += 1;
        format!(
            "{text}Say in a line which lanes you started, or that none fits (the job really is this one piece)."
        )
    }

    pub fn idle_note(&mut self, caller: &str, ctx: &HostContext) -> String {
        let free = if ctx.brain_on {
            ctx.free_work.get(caller).map_or(&[][..], Vec::as_slice)
        } else {
            &[]
        };
        if !free.is_empty() {
            let ids: Vec<&str> = free
                .iter()
                .filter_map(|i| i.get("id").and_then(Value::as_str))
                .collect();
            let key = ids.join(",");
            let pending_cnt = self.pending_children(caller).len();
            let p = self.pace.entry(caller.to_string()).or_default();
            if p.key != key && p.told < IDLE_TOLD {
                p.key = key;
                p.told += 1;
                return format!(
                    "{} {pending_cnt} at work now.",
                    Self::start_hint(caller, free)
                );
            }
        }
        self.lane_note(caller)
    }

    pub fn state_note(&self, talk_on: bool) -> String {
        let list = self.children_of("main");
        if list.is_empty() && self.team.version == 0 {
            return String::new();
        }
        let mut parts = Vec::new();
        if self.team.version > 0 {
            parts.push(format!("blueprint v{}", self.team.version));
        }
        if !list.is_empty() {
            let mgrs: Vec<String> = list
                .iter()
                .map(|a| {
                    let pt = if a.preset_title.is_empty() {
                        String::new()
                    } else {
                        format!(", {}", a.preset_title)
                    };
                    let fs = if a.files.is_empty() {
                        String::new()
                    } else {
                        format!("; {}", a.files.join(", "))
                    };
                    format!("{} {}{pt} ({}{fs})", a.id, label_of(&a.name), a.status)
                })
                .collect();
            parts.push(format!("managers {}", mgrs.join("; ")));
        }
        if !self.team.board.is_empty() {
            parts.push(format!("{} board post(s)", self.team.board.len()));
        }
        let read_hint = if talk_on {
            "brain_talks shows the blueprint, what is decided and the threads."
        } else {
            "board_read shows the blueprint and the board."
        };
        format!(
            "Team state from earlier in this chat: {}. {read_hint} A change to something a manager built goes to that manager with subagent_message: it picks its part up again and still knows what it did.",
            parts.join("; ")
        )
    }

    pub fn team_snapshot(&self, ctx: &HostContext) -> String {
        let list = self.children_of("main");
        if list.is_empty() {
            return String::new();
        }
        let head = if self.main_request.is_empty() {
            String::new()
        } else {
            format!("The job was: {}\n", one_line(&self.main_request, 300))
        };
        let running: Vec<String> = ctx
            .running_jobs
            .iter()
            .filter(|j| j.get("status").and_then(Value::as_str) == Some("running"))
            .take(8)
            .map(|j| {
                let id = j.get("id").and_then(Value::as_str).unwrap_or("");
                let cmd = j.get("command").and_then(Value::as_str).unwrap_or("");
                let aid = j.get("agentId").and_then(Value::as_str).unwrap_or("main");
                let by = if aid == "main" {
                    String::new()
                } else {
                    format!(" (by {aid})")
                };
                format!("{id} `{}`{by}", one_line(cmd, 100))
            })
            .collect();
        let tail = if running.is_empty() {
            String::new()
        } else {
            format!(
                "\nCommands that were running when the program closed (none is running now; start one again only if the work needs it): {}",
                running.join("; ")
            )
        };
        let rows: Vec<String> = list
            .into_iter()
            .map(|a| {
                let pending = Self::is_pending(a);
                let state = if pending {
                    "was working"
                } else {
                    a.status.as_str()
                };
                let said = if pending {
                    &a.task
                } else if a.status == "failed" {
                    &a.error
                } else {
                    &a.report
                };
                let pt = if a.preset_title.is_empty() {
                    String::new()
                } else {
                    format!(", {}", a.preset_title)
                };
                let fs = if a.files.is_empty() {
                    String::new()
                } else {
                    format!(
                        "; {}",
                        a.files
                            .iter()
                            .take(8)
                            .cloned()
                            .collect::<Vec<_>>()
                            .join(", ")
                    )
                };
                let shown_said = if said.is_empty() {
                    "(nothing yet)"
                } else {
                    said.as_str()
                };
                format!(
                    "- {} {}{pt} ({state}{fs}): {}",
                    a.id,
                    label_of(&a.name),
                    one_line(shown_said, 280)
                )
            })
            .collect();
        format!("{head}{}{tail}", rows.join("\n"))
    }

    pub fn progress_note(&self, ctx: &HostContext) -> String {
        let all = self.ordered_agents();
        if all.is_empty() {
            return String::new();
        }
        let now = now_ms();
        let began = all.iter().map(|a| a.created_at).min().unwrap_or(now);
        let at: Vec<String> = all
            .iter()
            .filter(|a| Self::is_pending(a))
            .map(|a| {
                let act = if a.activity.is_empty() {
                    a.status.as_str()
                } else {
                    a.activity.as_str()
                };
                let time_part = if a.run_at > 0 {
                    format!(", {}m", mins_since(a.run_at, now))
                } else {
                    String::new()
                };
                format!("{} {} ({act}{time_part})", a.id, label_of(&a.name))
            })
            .collect();
        let done_count = all.iter().filter(|a| !Self::is_pending(a)).count();
        let at_part = if at.is_empty() {
            String::new()
        } else {
            format!("; at work: {}", at.join(", "))
        };
        let mut lines = vec![
            "# Progress".to_string(),
            format!("{done_count} of {} agents finished{at_part}.", all.len()),
            format!("Elapsed {} min.", mins_since(began, now)),
        ];
        if !self.team.goal.is_empty() {
            let ask = if self.main_request.is_empty() {
                String::new()
            } else {
                format!(
                    "\nThe user asked: {} Anything that does not serve that is not yours to start.",
                    one_line(&self.main_request, 300)
                )
            };
            lines.push(format!("Goal: {}{ask}", self.team.goal));
        }
        if let Some((working, waiting)) = self.lonely_main()
            && self.pace.get("main").is_none_or(|p| {
                let wait_ids: Vec<&str> = waiting.iter().map(|a| a.id.as_str()).collect();
                let key = format!("{}|{}", working[0].id, wait_ids.join(","));
                p.lane_key != key && p.lanes < IDLE_TOLD
            })
        {
            let txt = Self::lane_text(&working, &waiting);
            lines.push(format!("{txt}Say in a line which lanes you started, or that none fits (the job really is this one piece)."));
        }
        if at.is_empty() {
            let chk = self.job_check();
            if !chk.is_empty() {
                lines.push(chk);
            }
        }
        let failed: Vec<String> = all
            .iter()
            .filter(|a| a.status == "failed")
            .map(|a| format!("{} {}", a.id, label_of(&a.name)))
            .collect();
        if !failed.is_empty() {
            lines.push(format!("Failed: {}.", failed.join(", ")));
        }
        let open: Vec<String> = all
            .iter()
            .filter(|a| !Self::is_pending(a) && a.status != "done" && a.status != "failed")
            .map(|a| format!("{} {}", a.id, a.status))
            .collect();
        if !open.is_empty() {
            lines.push(format!("Ended without a result: {}.", open.join(", ")));
        }
        if ctx.talk_on && !ctx.open_threads.is_empty() {
            let shown: Vec<String> = ctx
                .open_threads
                .iter()
                .take(5)
                .map(|d| {
                    let nm = d.get("name").and_then(Value::as_str).unwrap_or("");
                    let cnt = d.get("count").and_then(Value::as_u64).unwrap_or(0);
                    format!("[[{nm}]] ({cnt})")
                })
                .collect();
            let more = if ctx.open_threads.len() > 5 {
                ", \u{2026}"
            } else {
                ""
            };
            lines.push(format!(
                "Open threads in the brain: {}{more}. brain_talks shows them; settle what is stuck with brain_talk (decide: true).",
                shown.join(", ")
            ));
        }
        lines.join("\n")
    }

    pub fn reports_message(&mut self, ids: &[String]) -> String {
        let mut fresh_ids = Vec::new();
        for id in ids {
            if let Some(a) = self.agents.get(id)
                && !Self::is_pending(a)
                && !a.reported
            {
                fresh_ids.push(id.clone());
            }
        }
        if fresh_ids.is_empty() {
            return String::new();
        }
        let mut blocks = Vec::new();
        for id in &fresh_ids {
            let checks = self.checks_of(id);
            if let Some(a) = self.agents.get_mut(id) {
                a.reported = true;
            }
            if let Some(a) = self.agents.get(id) {
                let pt = if a.preset_title.is_empty() {
                    String::new()
                } else {
                    format!(", {}", a.preset_title)
                };
                let chk = if checks > 0 {
                    format!("{checks} check{} run", if checks == 1 { "" } else { "s" })
                } else {
                    "no check run".to_string()
                };
                let body = if a.status == "failed" {
                    format!("Failed: {}", a.error)
                } else if a.report.is_empty() {
                    "(no report)".to_string()
                } else {
                    a.report.clone()
                };
                blocks.push(format!(
                    "### {} {}{pt} ({}, {} s, {chk})\n{body}",
                    a.id,
                    label_of(&a.name),
                    a.status,
                    Self::seconds_of(a)
                ));
            }
        }
        let text = format!(
            "Reports from your subagents (finished; idle unless messaged):\n\n{}",
            blocks.join("\n\n")
        );
        if self.team.barren >= BARREN_LIMIT {
            format!(
                "{text}\n\nNothing ran: last {} agents failed before step 1. Stop spawning and tell the user the provider/key/CLI error above to fix.",
                self.team.barren
            )
        } else {
            text
        }
    }

    pub fn open_items_note(&mut self, id: &str, ctx: &HostContext) -> String {
        let Some(a) = self.agents.get(id) else {
            return String::new();
        };
        if a.blocked || a.nags >= 1 {
            return String::new();
        }
        if ctx.brain_on {
            let left = ctx.open_tasks.get(id).map_or(&[][..], Vec::as_slice);
            if left.is_empty() {
                return String::new();
            }
            if let Some(m) = self.agents.get_mut(id) {
                m.nags += 1;
            }
            let items: Vec<String> = left
                .iter()
                .take(12)
                .map(|i| {
                    let iid = i.get("id").and_then(Value::as_str).unwrap_or("");
                    let tx = i.get("text").and_then(Value::as_str).unwrap_or("");
                    let f = i.get("file").and_then(Value::as_str).unwrap_or("");
                    format!("- {iid} {} ({f})", one_line(tx, 120))
                })
                .collect();
            return format!(
                "Your brain task list still has open items:\n{}\nUse brain_task: done (with result), block (with reason), or drop; or report starting with \"BLOCKED:\".",
                items.join("\n")
            );
        }
        let open: Vec<&Value> = ctx
            .todos
            .get(id)
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .filter(|t| t.get("status").and_then(Value::as_str) != Some("completed"))
            .collect();
        if open.is_empty() {
            return String::new();
        }
        if let Some(m) = self.agents.get_mut(id) {
            m.nags += 1;
        }
        let items: Vec<String> = open
            .into_iter()
            .map(|t| {
                let c = t.get("content").and_then(Value::as_str).unwrap_or("");
                format!("- {c}")
            })
            .collect();
        format!(
            "Your list still has open items:\n{}\nFinish and mark completed, or report starting with \"BLOCKED:\".",
            items.join("\n")
        )
    }

    pub fn unanswered_note(&mut self, id: &str, talk_on: bool, unanswered: &[Value]) -> String {
        let Some(a) = self.agents.get(id) else {
            return String::new();
        };
        if !talk_on || a.blocked || a.talk_nags >= 1 || unanswered.is_empty() {
            return String::new();
        }
        if let Some(m) = self.agents.get_mut(id) {
            m.talk_nags += 1;
        }
        let rows: Vec<String> = unanswered
            .iter()
            .take(6)
            .map(|x| {
                let nm = x.get("name").and_then(Value::as_str).unwrap_or("");
                let from_raw = x.get("from").and_then(Value::as_str).unwrap_or("");
                let from = if from_raw == "lead" {
                    "the lead"
                } else {
                    from_raw
                };
                let tx = x.get("text").and_then(Value::as_str).unwrap_or("");
                format!("- [[{nm}]] {from}: {tx}")
            })
            .collect();
        format!(
            "You were asked in the brain and have not answered:\n{}\nAnswer each in its thread (brain_talk, same topic), or say there why you cannot, then finish.",
            rows.join("\n")
        )
    }
}
