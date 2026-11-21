'use strict';

// The swarm: the lead (the main agent), the managers it starts from presets, and their workers.
//
//   lead ── m1 “Seahorse facts”   Research Manager ── m1.w1, m1.w2          (a preset, or a manager the lead defines itself)
//        ├─ m2 “Deck look”        Design Manager
//        ├─ m3 “Build the deck”   Composition Manager ── m3.w1 … m3.w4     (starts when m1 and m2 are ready)
//        └─ m4 “Final check”      Kritik Manager                            (starts when m3 has finished)
//
// The lead does not build. It decides which managers a job needs and starts them all with one call
// (team_start); from then on the work runs without it:
//
// - A manager can come from a preset (harness/library.cjs): a role, a method and a set of skills. Where no preset
//   fits, the lead defines the manager itself and gives it skills from the library. A manager does
//   the small things itself and hands sizeable pieces to workers, passing on the skills each worker needs.
// - "needs" orders the work without anyone waiting on the lead: an agent whose needs are not ready is
//   queued, and Zenith starts it the moment they are, with their results as its hand-over.
//     · ready normally means finished;
//     · a manager that sets the structure (a Composition Manager) is ready for builders as soon as it has
//       published that structure; it then waits for them and assembles their parts;
//     · a manager that tests (the Kritik Manager) only ever starts on finished results.
// - Everyone builds from the same blueprint: the lead's short plan plus the structure and contract a
//   Composition Manager publishes. Zenith puts it word for word into every brief. Shared files named there
//   can only be changed by whoever named them.
// - Agents hear each other without anyone relaying:
//     board_post      a fact others build on                      -> everyone working sees it at once
//     team_message    a direct word to a teammate, the lead, all  -> a finished owner is brought back when
//                                                                    the sender may reopen work (Kritik)
//     blueprint_write an update                                   -> sent to everyone working
//     file notices    someone changed a file you have read        -> you are told to read it again
//   Notes reach an API agent between two steps and a CLI agent at the end of its next tool result.
//   With Brain mode on (and a project open) the team talks in the brain instead: brain_talk puts a question, an answer,
//   a proposal or a decision into a thread (Talk/), brain_talks reads them, the blueprint is also the note Plan/<job> plan
//   with a log of why it changed, and board_post, board_read and team_message are not offered (brain-talk.cjs, brain-plan.cjs).
// - Files have owners: while an agent works, only it (and its workers) edits its files.
// - Nobody waits blind: subagent_wait returns with every report as it comes in, a model that fails is
//   replaced by another one of its level, and an agent past its time is told to wrap up.
// - How far the job is stays visible: the lead is told the state of the team each time it is woken, and a report
//   that ran no check is marked so. Tokens are counted per agent for the user's own view (usageOf, snapshot) and
//   never shown to an agent: usage is the user's concern, so no agent has a reason to hold back for it.
// - Requests go through one door (scheduler.cjs): a provider only ever has as many streams open as it
//   takes, the rest queues, and when more is ready than fits the agent others wait on starts first.
// - A repeated identical tool call is pointed out at the third time; a keyed board fact replaces the old
//   value everywhere, so nobody builds on a number that has already changed.
// - Ids are stable (m1, m1.w2) and every agent has a short job name; either addresses it.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const engine = require('./engine.cjs');
const harness = require('./harness/index.cjs');
const { targets: patchFiles } = require('./harness/patch.cjs');
const hooks = require('./hooks.cjs');
const catalog = require('./catalog.cjs');
const decision = require('./decision.cjs');
const library = require('./harness/library.cjs');
const runlog = require('./harness/runlog.cjs');
const tasks = require('./brain-tasks.cjs');
const talk = require('./brain-talk.cjs');
const plans = require('./brain-plan.cjs');
const news = require('./news.cjs');
const brain = require('./brain.cjs');
const P = require('./harness/prompts.cjs');
const userInstructions = require('./instructions.cjs');
const plugins = require('./plugins.cjs');
const { createScheduler } = require('./scheduler.cjs');

const MAX_AGENTS = 60;          // per chat
const MAX_PENDING = 10;         // running or queued children per caller
const WAIT_DEFAULT = 600, WAIT_MAX = 1800;
const SOFT_CALLS = 120, HARD_CALLS = 160;   // tool calls of one run: told to wrap up / cut off
const WORKER_MINUTES = 5;       // what a worker's piece should take when nothing else is said
const MAX_FAILOVERS = 2;        // times Zenith moves an agent to another model after a failure
const MAX_REOPENS = 3;          // times finished work can be sent back to its owner
const PLAN_MAX = 6000, STRUCTURE_MAX = 16000, POST_MAX = 2000, BOARD_MAX = 150, MAIL_MAX = 20000, HANDOVER_MAX = 6000;
const BOARD_CHARS = 5000;       // the board in a brief is cut to this; the newest facts stay
const SETTLE_MS = Number(process.env.ZENITH_SETTLE_MS) || 2500;   // see waitForSettled
const LEAD_LINES = 60, LEAD_CHARS = 4000;   // a new file this large is building, and building is not the lead's job
// Tools whose result is evidence that something was tried: a shell command, a page opened or audited.
const CHECK_TOOLS = new Set(['shell', 'page_check', 'page_audit']);
// Tools that only look: nothing is written, started, waited for or marked, so a round made of them runs together (engine.cjs runCalls).
const LOOKING = new Set(['read', 'list', 'glob', 'grep', 'web_search', 'image_search', 'brain_search', 'brain_read', 'brain_list', 'brain_tasks', 'brain_talks',
  'board_read', 'skill_get', 'design_get', 'subagent_status']);
// A download into the workspace (web_fetch with save_as) writes; a MCP server's own tool list and its resources only read.
const looksOnly = (name, args) => LOOKING.has(name) || (name === 'web_fetch' && !(args && args.save_as)) || /^mcp_.+_(?:tools|resources)$/.test(name);

const agents = new Map();       // id -> agent
const team = { plan: '', goal: '', success: [], structure: '', structureBy: '', version: 0, shared: [], board: [], posts: 0, barren: 0 };
const BARREN_LIMIT = 2;         // agents in a row that fail before their first step
let mSeq = 0;
let mainModel = null;
let mainSink = null;            // (text) => void, steps for the main chat's thought line
let mainOpts = {};              // { plan, goal } for the main agent's tool set
let mainSignal = null;
let mainRequest = '';           // the user's message that started this turn, passed on word for word
const mainInbox = [];           // [{ text, fyi }] for the lead
const lead = { held: false, sigs: new Map() };
// Per caller (the lead is 'main'): how many spawns in a row began with nothing else running, the free items it was last told about,
// and the one-lane state it was last told about (see laneNote).
const pace = new Map();         // caller -> { singles, key, told, laneKey, lanes }
const IDLE_TOLD = 4;            // how often one caller is stopped before waiting because work it could hand out is unstarted (or only one lane is at work)
const waiters = new Set();
const listeners = new Set();
// Requests go through one door (app/scheduler.cjs), so that the swarm runs as fast as the providers
// allow and no faster: what is over the limit queues instead of failing over to another model.
const sched = createScheduler();
engine.setScheduler(sched);

/* ---------- state ---------- */
const isWorking = (a) => a.status === 'working';
const isPending = (a) => a.status === 'working' || a.status === 'queued';
const label = (a) => '“' + a.name + '”';
const roleOf = (caller) => (caller === 'main' ? 'main' : (agents.get(caller) || {}).role || null);
// Brain mode with a project open: the team talks in the brain (brain_talk, brain-talk.cjs) instead of through the board and
// messages, and the blueprint is also a note (brain-plan.cjs). say() is the word for "write to a teammate" in the mode that is on.
const talkOn = () => harness.talkOn();
const say = () => (talkOn() ? 'brain_talk' : 'team_message');
const tw = (s) => (talkOn() ? P.talkWords(s) : s);
const isDescriber = (caller) => /^vision:\d+$/.test(String(caller));          // a model describing a picture for one that cannot see
const imageTool = require('./harness/image-tools.cjs').def;
function childrenOf(caller) {
  const out = [];
  for (const a of agents.values()) if (a.parent === caller) out.push(a);
  return out;
}
function pendingChildren(caller) {
  const out = [];
  for (const a of agents.values()) if (a.parent === caller && isPending(a)) out.push(a);
  return out;
}
function isDescendant(a, caller) {
  if (caller === 'main') return true;
  for (let p = a.parent; p && p !== 'main'; p = (agents.get(p) || {}).parent) if (p === caller) return true;
  return false;
}
const seconds = (a) => (a.runAt ? Math.round(((a.endedAt || Date.now()) - a.runAt) / 1000) : 0);
const oneLine = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const whoIs = (caller) => { if (caller === 'main') return 'the lead'; const a = agents.get(caller); return a ? a.id + ' ' + label(a) : String(caller); };
const viaCli = (caller) => { const m = caller === 'main' ? mainModel : (agents.get(caller) || {}).model; return Boolean(m && m.group === 'subs'); };

const EMPTY_NAMES = new Set();
const EMPTY_TOOLS = { defs: [], names: EMPTY_NAMES };
const toolsCache = new Map();
let toolsCacheRev = -1;
function toolsEntry(caller) {
  const role = roleOf(caller);
  if (!role) return EMPTY_TOOLS;
  const rev = plugins.revision();
  if (rev !== toolsCacheRev) { toolsCache.clear(); toolsCacheRev = rev; }
  const isMain = caller === 'main';
  const a = isMain ? null : agents.get(caller);
  const delegate = Boolean(isMain ? mainOpts.delegate : a && a.delegate);
  const architect = Boolean(isMain ? mainOpts.architect : a && a.architect);
  const coach = Boolean(isMain ? mainOpts.coach : a && a.coach);
  const dec = Boolean(isMain ? mainOpts.decision : a && a.decision);
  // decision_ask is handed out, not global: the lead and managers decide who gets one (decision_grant).
  const plan = Boolean(isMain && mainOpts.plan);
  const solo = Boolean(isMain && mainOpts.solo);
  const grant = !solo && !plan && decision.available() && (isMain || (role === 'manager' && Boolean(a && a.delegate)));
  const goal = Boolean(isMain && mainOpts.goal);
  const brainOn = Boolean(harness.brainOn());
  const talk = Boolean(talkOn());
  const key = `${role}|${+delegate}|${+architect}|${+coach}|${+dec}|${+grant}|${+plan}|${+solo}|${+goal}|${+brainOn}|${+talk}`;
  let hit = toolsCache.get(key);
  if (!hit) {
    const base = isMain ? mainOpts : { delegate, architect, coach };
    const defs = harness.defsFor(role, { ...base, decision: dec, grant });
    hit = { defs, names: new Set(defs.map((d) => d.name)) };
    toolsCache.set(key, hit);
  }
  return hit;
}
const toolsOf = (caller) => toolsEntry(caller).defs;

let todoRev = 0;
let skillRev = 0;
function snapshot() {
  const byParent = new Map();
  for (const a of agents.values()) {
    let kids = byParent.get(a.parent);
    if (!kids) byParent.set(a.parent, kids = []);
    kids.push(a);
  }
  const brain = harness.brainOn();
  const out = [];
  for (const a of agents.values()) {
    let todo;
    if (!isPending(a) && a._todoCache && a._todoCache.rev === todoRev && a._todoCache.brain === brain) {
      todo = a._todoCache.str;
    } else {
      const list = harness.todosOf(a.id);
      todo = list.length ? list.filter((t) => t.status === 'completed').length + '/' + list.length : '';
      if (!isPending(a)) a._todoCache = { rev: todoRev, brain, str: todo };
    }
    out.push({
      id: a.id, name: a.name, role: a.role, parent: a.parent, status: a.status, activity: a.activity, preset: a.presetTitle || '',
      model: a.model ? a.model.name || a.model.id : '', effort: a.effort || '', task: a.task.slice(0, 300), startedAt: a.runAt || a.createdAt, endedAt: a.endedAt,
      decisions: a.decisions || 0,
      files: a.files.slice(0, 40), todo,
      tokens: (a.in || 0) + (a.out || 0), checks: checksOf(a, byParent),
      report: isPending(a) ? '' : (a.status === 'failed' ? a.error : a.report || a.error || '').slice(0, 4000),
    });
  }
  return out;
}

let emitT = 0;
let lastSettleAt = 0;            // when an agent last finished (waitForSettled lets a burst collect)
const stepLog = [];              // the requests of this chat, newest last (usage per request, see noteUsage)
const STEP_LOG = 400;
const usage = { main: { in: 0, out: 0, requests: 0, exact: 0, cached: 0, exactIn: 0 } };   // tokens: what the provider reports when it does, else estimated per request
const decisionCalls = { main: 0 };                        // decision_ask calls, by the lead and the helpers
function changed() {
  for (const w of [...waiters]) w();
  if (emitT) return;
  emitT = setTimeout(() => { emitT = 0; const s = snapshot(); for (const fn of listeners) fn(s); news.setLive(liveJob()); news.refresh(false); }, 50);
  if (emitT.unref) emitT.unref();
}
function setActivity(a, v) { if (a && a.activity !== v) { a.activity = v; changed(); } }
function step(caller, text) {
  if (caller === 'main') { if (mainSink) mainSink(text); }
}

/* ---------- how the work is going: tokens, priority, progress ---------- */
// Who is waiting on an agent, directly or through others: the number that decides which of two queued
// agents takes the next free model slot. The one three managers build on goes before a leaf.
function dependentsOf(id) {
  const seen = new Set([id]);
  const stack = [id];
  let n = 0;
  while (stack.length) {
    const cur = stack.pop();
    for (const o of agents.values()) {
      if (seen.has(o.id) || !o.needs.includes(cur)) continue;
      seen.add(o.id); n++; stack.push(o.id);
    }
  }
  return n;
}
// Tokens are counted per agent and for the lead, estimated by the engine (chars / 4), for the user's own view of
// what a job takes. Agents are not told: it must not make any of them hold back.
function noteUsage(who, u) {
  const t = who === 'main' ? usage.main : agents.get(who);
  if (!t || !u) return;
  // One line a request, for /stats steps: who asked, what it read, what its cache served, what it wrote, how long the provider took.
  stepLog.push({ who: who === 'main' ? 'Lead' : t.name || who, in: Number(u.in) || 0, out: Number(u.out) || 0, cached: u.exact ? Number(u.cached) || 0 : null, ms: Number(u.ms) > 0 ? Math.round(u.ms) : null, exact: Boolean(u.exact) });
  if (stepLog.length > STEP_LOG) stepLog.splice(0, stepLog.length - STEP_LOG);
  t.in = (t.in || 0) + (Number(u.in) || 0);
  t.out = (t.out || 0) + (Number(u.out) || 0);
  t.requests = (t.requests || 0) + 1;
  // What the provider itself reported (exact) and how much of the prompt its cache served; the rest of the figures are estimates.
  if (u.exact) { t.exact = (t.exact || 0) + 1; t.cached = (t.cached || 0) + (Number(u.cached) || 0); t.exactIn = (t.exactIn || 0) + (Number(u.in) || 0); }
}
const tokensOf = (a) => (a.in || 0) + (a.out || 0);
// What one agent (or the lead) has used: tokens, requests, how many requests the provider counted itself, and its cache's share of those.
const usageLine = (t) => ({ in: t.in || 0, out: t.out || 0, tokens: tokensOf(t), requests: t.requests || 0, exact: t.exact || 0, cached: t.cached || 0, cachedPct: t.exactIn ? Math.round(100 * (t.cached || 0) / t.exactIn) : null });
function usageOf() {
  const all = [...agents.values()];
  const inTok = usage.main.in + all.reduce((n, a) => n + (a.in || 0), 0);
  const outTok = usage.main.out + all.reduce((n, a) => n + (a.out || 0), 0);
  const exactIn = (usage.main.exactIn || 0) + all.reduce((n, a) => n + (a.exactIn || 0), 0);
  const cached = (usage.main.cached || 0) + all.reduce((n, a) => n + (a.cached || 0), 0);
  return {
    in: inTok, out: outTok, tokens: inTok + outTok, requests: usage.main.requests + all.reduce((n, a) => n + (a.requests || 0), 0),
    exact: (usage.main.exact || 0) + all.reduce((n, a) => n + (a.exact || 0), 0), cached, cachedPct: exactIn ? Math.round(100 * cached / exactIn) : null,
    lead: { in: usage.main.in, out: usage.main.out, tokens: usage.main.in + usage.main.out, ...usageLine(usage.main) },
    agents: all.map((a) => ({ id: a.id, name: a.name, ...usageLine(a), decisions: a.decisions || 0 })),
    steps: stepLog.slice(-40),
    decisions: { main: decisionCalls.main, agents: all.reduce((n, a) => n + (a.decisions || 0), 0), total: decisionCalls.main + all.reduce((n, a) => n + (a.decisions || 0), 0) },
  };
}
const mins = (ms) => Math.max(0, Math.round(ms / 60000));
// The agents themselves, as plain data with their histories, for team-save.cjs: what lets a restart bring them back. An agent that was at work is saved as stopped (it
// does not run on): it can be sent back with a message and takes up its part from its own history. A history over 250 KB is kept as its briefing and its last report.
const AGENT_KEYS = ['id', 'uid', 'role', 'parent', 'name', 'task', 'preset', 'presetTitle', 'presetBody', 'delegate', 'architect', 'reopen', 'tests', 'coach', 'skills', 'passSkills', 'after', 'minutes', 'want', 'files', 'owns', 'done', 'decision',
  'needs', 'model', 'effort', 'level', 'report', 'error', 'createdAt', 'runAt', 'endedAt', 'wSeq', 'blocked', 'published', 'cli', 'in', 'out', 'requests', 'checks', 'calls'];
const AGENT_HISTORY_MAX = 250000;
function exportAgents() {
  return [...agents.values()].map((a) => {
    const rec = {};
    for (const k of AGENT_KEYS) if (a[k] !== undefined) rec[k] = a[k];
    if (isPending(a)) { rec.status = 'stopped'; rec.error = a.error || 'The program was closed while it was working.'; } else rec.status = a.status;
    let size = 0;
    try { size = JSON.stringify(a.messages).length; } catch (e) { size = Infinity; }
    rec.messages = size <= AGENT_HISTORY_MAX ? a.messages : [a.messages[0], { role: 'assistant', content: a.report || '(no report)' }].filter(Boolean);
    return rec;
  });
}
// The blueprint, the structure, the shared files and the board of the team: plain data, saved with the agents.
const TEAM_KEYS = { plan: 'string', goal: 'string', success: 'array', structure: 'string', structureBy: 'string', version: 'number', shared: 'array', board: 'array', posts: 'number' };
const exportTeam = () => Object.fromEntries(Object.keys(TEAM_KEYS).map((k) => [k, team[k]]));
// Says when the agents or the team changed in a way worth writing down again (team-save.cjs does not serialise the histories for nothing).
const teamSignature = () => team.version + '/' + team.board.length + '/' + team.plan.length + '/' + team.shared.length + '/' + harness.jobs().filter((j) => j.status === 'running').length + '#' +
  [...agents.values()].map((a) => a.id + ':' + a.status + ':' + a.messages.length + ':' + (a.report || '').length + ':' + (a.files || []).length).join('|');
// Brings the agents back as stopped or finished, with their histories, when the swarm is empty, and the blueprint and board of the team with them. Returns how many agents.
function restoreAgents(list, saved) {
  if (agents.size || !Array.isArray(list)) return 0;
  const records = list.filter((r) => r && typeof r === 'object' && /^m\d+(\.w\d+)*$/.test(String(r.id)) && typeof r.name === 'string' && typeof r.task === 'string' && typeof r.role === 'string')
    .sort((x, y) => x.id.length - y.id.length || (x.id < y.id ? -1 : 1));       // a manager before its workers
  let n = 0;
  for (const r of records) {
    try {
      if (r.parent !== 'main' && !agents.has(r.parent)) continue;
      const a = { ...blankAgent(), ...r };
      a.status = ['done', 'failed', 'blocked', 'stopped'].includes(r.status) ? r.status : 'stopped';
      a.messages = Array.isArray(r.messages) ? r.messages.filter((m) => m && typeof m === 'object' && typeof m.role === 'string') : [];
      a.cli = r.cli && typeof r.cli === 'object' ? r.cli : {};
      for (const k of ['needs', 'files', 'owns', 'skills', 'passSkills', 'after']) a[k] = Array.isArray(r[k]) ? r[k] : [];
      a.inbox = []; a.abort = null; a.activity = ''; a.reported = true;          // the lead is told by the account of the team, not by their reports again
      agents.set(a.id, a);
      const m = /^m(\d+)/.exec(a.id);
      if (m) mSeq = Math.max(mSeq, Number(m[1]));
      n++;
    } catch (e) { /* a record that does not fit is left out */ }
  }
  if (n && saved && typeof saved === 'object' && !team.version && !team.plan) {
    for (const [k, type] of Object.entries(TEAM_KEYS)) {
      const v = saved[k];
      if (type === 'array' ? Array.isArray(v) : typeof v === type) team[k] = v;
    }
  }
  if (n) { todoRev++; changed(); }
  return n;
}

// The team as it stands, in words: what a restart would lose (team-save.cjs). '' when the lead has no team.
function teamSnapshot() {
  const list = childrenOf('main');
  if (!list.length) return '';
  const head = mainRequest ? 'The job was: ' + oneLine(mainRequest, 300) + '\n' : '';
  // Commands and servers that were running are not brought back (running a command again after a restart is not something the user asked for): the lead is told which, to decide.
  const running = harness.jobs().filter((j) => j.status === 'running').slice(0, 8);
  const tail = running.length ? '\nCommands that were running when the program closed (none is running now; start one again only if the work needs it): ' + running.map((j) => j.id + ' `' + oneLine(j.command, 100) + '`' + (j.agentId === 'main' ? '' : ' (by ' + j.agentId + ')')).join('; ') : '';
  return head + list.map((a) => {
    const state = isPending(a) ? 'was working' : a.status;
    const said = isPending(a) ? a.task : a.status === 'failed' ? a.error : a.report;
    return '- ' + a.id + ' ' + label(a) + (a.presetTitle ? ', ' + a.presetTitle : '') + ' (' + state + (a.files.length ? '; ' + a.files.slice(0, 8).join(', ') : '') + '): ' + oneLine(said || '(nothing yet)', 280);
  }).join('\n') + tail;
}
// What the lead is told when it is woken: not a transcript, the state of the job in five lines.
function progressNote() {
  const all = [...agents.values()];
  if (!all.length) return '';
  const began = Math.min(...all.map((a) => a.createdAt));
  const at = all.filter(isPending).map((a) => a.id + ' ' + label(a) + ' (' + (a.activity || a.status) + (a.runAt ? ', ' + mins(Date.now() - a.runAt) + 'm' : '') + ')');
  const done = all.filter((a) => !isPending(a));
  const lines = ['# Progress',
    done.length + ' of ' + all.length + ' agents finished' + (at.length ? '; at work: ' + at.join(', ') : '') + '.',
    'Elapsed ' + mins(Date.now() - began) + ' min.',
  ];
  if (team.goal) lines.push('Goal: ' + team.goal);
  // One lane at work while the rest waits: the moment to start the others. Everything finished: hold the job's checks against the reports.
  const lane = laneNote('main');
  if (lane) lines.push(lane);
  if (!at.length) { const check = jobCheck(); if (check) lines.push(check); }
  const failed = all.filter((a) => a.status === 'failed');
  if (failed.length) lines.push('Failed: ' + failed.map((a) => a.id + ' ' + label(a)).join(', ') + '.');
  const open = all.filter((a) => !isPending(a) && a.status !== 'done' && a.status !== 'failed');
  if (open.length) lines.push('Ended without a result: ' + open.map((a) => a.id + ' ' + a.status).join(', ') + '.');
  if (talkOn()) {
    let threads = [];
    try { threads = talk.threads().filter((d) => d.status === 'open'); } catch (e) { threads = []; }
    if (threads.length) lines.push('Open threads in the brain: ' + threads.slice(0, 5).map((d) => '[[' + d.name + ']] (' + d.count + ')').join(', ') + (threads.length > 5 ? ', …' : '') + '. brain_talks shows them; settle what is stuck with brain_talk (decide: true).');
  }
  return lines.join('\n');
}
// Wait until the work has settled: everyone in the list has ended, or a burst of finishes has gone quiet
// (SETTLE_MS) and nobody else is about to add to it. Without this, five managers finishing within a
// minute wake the lead five times, and every wake is a whole request over the same history.
function waitForSettled(list, ms, quietMs, inbox, signal) {
  return new Promise((done) => {
    const began = Date.now();
    let t = 0;
    const end = (why) => { waiters.delete(check); clearTimeout(t); if (signal) signal.removeEventListener('abort', aborted); done(why); };
    const aborted = () => end(false);
    const check = () => {
      if (!list.some(isPending)) return end(true);
      if (urgent(inbox)) return end('message');
      if (signal && signal.aborted) return end(false);
      const q = Math.max(0, Number(quietMs) || 0);
      // Only a finish after this wait began counts: reports from before it were already handed over.
      if (lastSettleAt > began && Date.now() - lastSettleAt >= q) return end('settled');
    };
    t = setTimeout(() => end(false), ms);
    waiters.add(check);
    if (signal) signal.addEventListener('abort', aborted, { once: true });
    check();
  });
}

/* ---------- the brain's task lists (brain-tasks.cjs): who is at work, and what to tell whom ---------- */
const listName = (ref) => String((ref && ref.path) || '').replace(/^.*\//, '').replace(/\.md$/i, '');
tasks.setAgents({
  alive: (id) => { if (id === 'main' || id === 'user') return true; const a = agents.get(id); return Boolean(a && isPending(a)); },
  resolve: (ref) => { const a = findIn([...agents.values()], ref); return a ? a.id : ''; },
});
tasks.setHook((ev) => {
  todoRev++;
  if (ev.type === 'changed') { harness.pushTodos(); changed(); return; }
  if (!ev.to || ev.to === 'user' || ev.to === ev.by) return;
  if (ev.type === 'assigned') mail(ev.to, 'Note from Zenith: ' + whoIs(ev.by) + ' gave you ' + ev.id + ' in [[' + listName(ev.ref) + ']]: ' + oneLine(ev.text, 160) + '. brain_task claim it when you start it.', true);
  else if (ev.type === 'ready') mail(ev.to, 'Note from Zenith: ' + ev.id + ' in [[' + listName(ev.ref) + ']] can be taken now (' + ev.because.join(', ') + ' done): ' + oneLine(ev.text, 160), true);
});
// A change of the standing instructions reaches every agent that is at work (the lead mid-turn too); the others read the new text when they start.
userInstructions.onChange((text) => {
  const note = P.standingChanged(text);
  for (const a of agents.values()) if (isWorking(a)) mail(a.id, note, true);
  if (mainSink) mail('main', note, true, null, true);
});
/* ---------- the team talks in the brain: the plan as a note, threads, what the user writes by hand ---------- */
// Brain mode: the blueprint is also a note (Plan/), and every question, answer, proposal, objection and decision between
// agents is an entry in a thread (Talk/, brain-talk.cjs) that the team and the user can read. board_post, board_read and
// team_message do not exist then; brain_talk and brain_talks do what they did, and keep the record.

// The blueprint, written into its note with the reason for the change.
function planNote(by, change) {
  if (!talkOn() || !team.version) return null;
  try {
    const ref = plans.save({
      request: mainRequest, goal: team.goal, success: team.success, version: team.version, plan: team.plan, structure: team.structure, structureBy: team.structure ? whoIs(team.structureBy) : '',
      shared: team.shared.map((s) => ({ path: s.path, owner: s.owner === 'main' ? 'lead' : s.owner })), change, by,
    });
    if (ref) talk.setPlan(ref.name);
    return ref;
  } catch (e) { return null; }       // the note is a record: it never stops the job
}

// What an agent is shown of the talk when it starts: where the plan is written, the threads that are open.
function talkBrief(a) {
  const lines = ['# The team talks in the brain'];
  const plan = plans.name();
  if (plan) lines.push('Blueprint note: [[' + plan + ']]. Flag plan issues in thread "Plan" (brain_talk, to: "lead").');
  lines.push('Use brain_talk (decide: true for shared facts) and brain_talks for team threads.');
  const open = talk.openBlock(a.id, 6, false);
  if (open) lines.push(open);
  return lines.join('\n');
}

const talkWho = (caller) => (caller === 'main' ? 'the lead' : whoIs(caller));
function talkMail(posted, e, from, toYou) {
  return 'Talk · [[' + posted.name + ']] · ' + from + (toYou ? ' → you' : '') + (e.decided ? ' ✔ decided' + (e.key ? ' {' + e.key + '}' : '') : '') + ':\n' + oneOrCut(e.text, 1500) +
    (toYou && !e.decided ? '\n(Answer in the thread: brain_talk, topic "' + posted.topic + '".)' : '');
}

// Who a brain_talk is for: "lead", an id or a name, several with commas, "all".
function talkTargets(caller, raw) {
  const a = agents.get(caller);
  const others = [...agents.values()].filter((x) => x.id !== caller);
  const toks = String(Array.isArray(raw) ? raw.join(',') : raw == null ? '' : raw).split(/[,;]/).map((t) => t.trim()).filter(Boolean);
  const ids = [];
  let all = false;
  for (const tok of toks) {
    const t = unquote(tok).replace(/^@/, '');
    if (/^(the )?(lead|main)$/.test(t)) { if (caller !== 'main') ids.push('main'); }
    else if (/^(all|team|everyone)$/.test(t)) all = true;
    else if (/^(boss|parent|manager)$/.test(t)) { if (a) ids.push(a.parent); }
    else {
      const o = findIn(others, t);
      if (!o) return { error: 'No teammate "' + tok + '". On the team: ' + (others.map((x) => x.id + ' ' + label(x)).join(', ') || 'nobody else') + '; or "lead", or "all".' };
      ids.push(o.id);
    }
  }
  return { ids: [...new Set(ids)], all };
}

// brain_talk: one entry in a thread, and everyone it concerns is told.
function brainTalk(caller, args) {
  if (!talkOn()) return { error: 'Brain mode is off here: use board_post and team_message.' };
  const a = agents.get(caller);
  const text = typeof args.text === 'string' ? args.text.trim() : '';
  if (!text) return { error: 'The text is empty.' };
  const topic = oneLine(args.topic, 60);
  if (!topic) return { error: 'Give the thread a topic: its subject in two to five words.' };
  const tg = talkTargets(caller, args.to);
  if (tg.error) return tg;
  let ids = tg.ids;
  const was = talk.find(topic);
  // A word to nobody in particular goes to those already in the thread; a new thread goes to whoever started the writer.
  if (!ids.length && !tg.all && !(was && talk.peopleOf(was.ref).some((p) => p !== (caller === 'main' ? 'lead' : caller)))) ids = a && a.parent ? [a.parent] : [];
  // A finished teammate is brought back by someone who may send work back: a tester, or whoever started it. For anyone else the
  // entry is still written (an answer is a record for the lead and the others), but the finished one does not read it.
  const back = [], gone = [];
  for (const id of ids) {
    const o = agents.get(id);
    if (!o || isPending(o)) continue;
    if (!((a && a.reopen) || caller === 'main' || isDescendant(o, caller))) { gone.push(o); continue; }
    if (o.reopens >= MAX_REOPENS) return { error: o.id + ' ' + label(o) + ' has been sent back ' + MAX_REOPENS + ' times already. Do not send it back again: fix what is small yourself and report what is still open.' };
    back.push(o);
  }
  ids = ids.filter((id) => !gone.some((o) => o.id === id));
  const me = a ? a.id : 'main';
  const posted = talk.post({ from: me, name: a ? a.name : '', who: a ? a.id + ' ' + label(a) : 'lead', topic, text, to: [...ids, ...gone.map((o) => o.id), ...(tg.all ? ['all'] : [])], decide: args.decide === true, key: args.key });
  if (!posted.ok) return { error: posted.error };
  for (const o of gone) talk.dropAsks(o.id);         // it will not answer: nobody should wait for it
  const e = posted.entry;
  const sender = talkWho(caller);
  // Those asked hear it at once (and wake); the others in the thread hear it at their next step.
  for (const id of ids) mail(id, talkMail(posted, e, sender, true));
  const quietTo = new Set();
  const alive = (id) => id === 'main' || isWorking(agents.get(id));
  if (tg.all) { for (const o of agents.values()) if (isWorking(o)) quietTo.add(o.id); quietTo.add('main'); }
  else for (const p of posted.people) { const id = p === 'lead' ? 'main' : p; if (agents.has(id) || id === 'main') quietTo.add(id); }
  for (const id of [...quietTo]) if (id === me || ids.includes(id) || !alive(id)) quietTo.delete(id);
  for (const id of quietTo) if (!e.decided) mail(id, talkMail(posted, e, sender, false), true);
  // A decision is the team's fact: it is also on the board, under its key, so a later value replaces it and every new agent starts from it.
  let decided = '';
  if (e.decided) {
    const r = postFact(caller, { text, key: args.key, topic, evidence: args.evidence }, new Set(ids));    // those asked have it from the talk mail already
    decided = r && r.duplicate ? ' It was decided already (#' + r.n + ').' : ' Decided: everyone working was told' + (e.key ? '; a later decision under {' + e.key + '} replaces it' : '') + '.';
  }
  for (const o of back) {
    o.reopens++;
    if (a && a.tests) a.awaiting.add(o.id);        // a tester waits for the fix of whoever it sent back
    o.reopenedBy = a ? a.id : '';
    step('main', (a ? label(a) : 'The lead') + ' sent work back to ' + label(o));
    resume(o);
  }
  if (posted.escalate && caller !== 'main') mail('main', 'Note from Zenith: [[' + posted.name + ']] has ' + posted.entries + ' entries and nobody has settled it (' + posted.people.filter((p) => p !== 'zenith').join(', ') + '). Read it with brain_talks, then decide it (brain_talk, decide: true) or tell them how to go on.', true);
  if (ids.includes('main') || e.decided) step('main', 'Talk · ' + (a ? label(a) + ' · ' : '') + posted.topic + ': ' + oneLine(text, 80));
  setActivity(a, 'Talk · ' + posted.topic);
  runlog.log('talk', { from: me, thread: posted.name, to: ids.length ? ids : undefined, all: tg.all || undefined, decided: e.decided || undefined, entries: posted.entries, reopened: back.length ? back.map((o) => o.id) : undefined });
  const names = ids.map((id) => (id === 'main' ? 'the lead' : whoIs(id)));
  return 'In [[' + posted.name + ']] (' + posted.status + ', ' + posted.entries + ' entr' + (posted.entries === 1 ? 'y' : 'ies') + '). ' +
    (names.length ? names.join(', ') + (names.length > 1 ? ' were' : ' was') + ' told and answer' + (names.length > 1 ? '' : 's') + ' in the thread; keep working on what you can.' : tg.all ? 'Everyone working was told.' : quietTo.size ? 'The others in the thread were told.' : 'Nobody else is in the thread yet.') +
    decided + (back.length ? ' ' + back.map((o) => o.id).join(', ') + ' had finished and is back at work on it; Zenith tells you when it is done.' : '') +
    (gone.length ? ' ' + gone.map((o) => o.id + ' ' + label(o)).join(', ') + ' has finished and does not read the talk any more; it is in the thread for the lead and the others. If something in its files has to change, tell the lead (to: "lead").' : '') +
    (posted.continued ? ' The thread was full: this goes on in a new one, [[' + posted.name + ']].' : '');
}

// brain_talks: the overview of the team's talk, or one thread.
function brainTalks(caller, args) {
  if (!talkOn()) return { error: 'Brain mode is off here: use board_read.' };
  const topic = typeof args.topic === 'string' ? args.topic.trim() : '';
  if (topic) { const r = talk.read(topic); return r.error ? { error: r.error } : r.text; }
  const threads = talk.overview();
  return [boardRead(), plans.name() ? '# The plan note\n[[' + plans.name() + ']] holds the blueprint with the reason for every change.' : '', threads || '# Threads\n(no thread yet: start one with brain_talk)'].filter(Boolean).join('\n\n');
}

// Questions put to an agent that it leaves unanswered are not left hanging: it is sent back once before it reports, and when
// it ends without answering, whoever asked is told.
function unansweredNote(a) {
  if (!talkOn() || a.blocked || a.talkNags >= 1) return '';
  const q = talk.unanswered(a.id);
  if (!q.length) return '';
  a.talkNags++;
  return 'You were asked in the brain and have not answered:\n' + q.slice(0, 6).map((x) => '- [[' + x.name + ']] ' + (x.from === 'lead' ? 'the lead' : x.from) + ': ' + x.text).join('\n') +
    '\nAnswer each in its thread (brain_talk, same topic), or say there why you cannot, then finish.';
}
function closeAsks(a, why) {
  if (!talkOn()) return;
  for (const q of talk.dropAsks(a.id)) {
    const id = q.from === 'lead' ? 'main' : q.from;
    const asker = agents.get(id);
    if (id === 'main' || (asker && isWorking(asker))) mail(id, 'Note from Zenith: ' + a.id + ' ' + label(a) + ' ' + why + ' without answering you in [[' + q.name + ']] (“' + oneLine(q.text, 100) + '”). Work with what you have, or put it to someone else.');
  }
}

// What the user writes by hand reaches the agents: a line added to a thread, a rewrite of the plan. Zenith's own writes carry
// `by` and are not heard here; saves of the note window do not. A burst of saves is one delivery.
const handWork = new Map();        // key -> timer
const HAND_MS = Number(process.env.ZENITH_HAND_MS) || 1500;
const later = (key, fn) => { clearTimeout(handWork.get(key)); const t = setTimeout(() => { handWork.delete(key); try { fn(); } catch (e) { /* a note never stops the job */ } }, HAND_MS); if (t.unref) t.unref(); handWork.set(key, t); };
const pendingHand = new Map();     // thread name -> { t, entries }
function adoptPlan() {
  if (!talkOn()) return;
  const r = plans.read();
  if (!r || !r.plan) return;
  const plan = r.plan.slice(0, PLAN_MAX), structure = r.structure.slice(0, STRUCTURE_MAX);
  const planChanged = plan !== String(team.plan).trim(), structChanged = structure !== String(team.structure).trim();
  if (!planChanged && !structChanged) return;
  if (planChanged) team.plan = plan;
  if (structChanged) team.structure = structure;
  team.version++;
  const what = planChanged && structChanged ? 'the plan and the structure' : planChanged ? 'the plan' : 'the structure';
  planNote('user', 'the user rewrote ' + what);
  const body = (planChanged ? team.plan : '') + (planChanged && structChanged ? '\n\n' : '') + (structChanged ? structureBlock() : '');
  const text = 'Note from the user, through Zenith: the user rewrote ' + what + ' by hand (blueprint v' + team.version + '). It replaces the earlier one and is binding from now on; adapt your work and your lists to it.\n\n' + body;
  for (const o of agents.values()) if (isWorking(o)) { mail(o.id, text); o.bpSeen = team.version; }
  mail('main', text);
  step('main', 'The user rewrote ' + what + ' · blueprint v' + team.version);
  runlog.log('blueprint', { version: team.version, by: 'user', chars: team.plan.length });
}
function deliverHand(name) {
  const p = pendingHand.get(name);
  pendingHand.delete(name);
  if (!p || !talkOn()) return;
  const ids = new Set();
  for (const e of p.entries) {
    for (const to of e.to) {
      if (to === 'all') { for (const o of agents.values()) if (isWorking(o)) ids.add(o.id); }
      else if (to === 'lead') ids.add('main');
      else if (agents.has(to)) ids.add(to);
    }
  }
  if (!ids.size) for (const who of talk.peopleOf(p.t.ref)) { const id = who === 'lead' ? 'main' : who; if (agents.has(id)) ids.add(id); }
  ids.add('main');
  const text = 'Note from the user, through Zenith: the user wrote in [[' + name + ']]:\n' + p.entries.map((e) => oneOrCut(e.text, 800)).join('\n') + '\nTake it into account now; answer in the thread (brain_talk, topic "' + p.t.topic + '") when it asks something.';
  for (const id of ids) { const o = agents.get(id); if (id === 'main' || (o && isWorking(o))) mail(id, text); }
  for (const e of p.entries) if (e.decided) postFact('user', { text: e.text, key: e.key, topic: p.t.topic }, new Set(ids));
  step('main', 'The user wrote in the thread “' + p.t.topic + '”');
}
brain.onWrite((ev) => {
  if (ev.by !== '' || !talkOn()) return;
  if (brain.isPlanNote(ev.path) && plans.isPlan(ev.brain, ev.path)) { later('plan', adoptPlan); return; }
  if (!brain.isTalkNote(ev.path)) return;
  const t = talk.isThread(ev.brain, ev.path);
  if (!t) return;
  const added = talk.userEntries(t.ref, ev.body);
  if (!added.length) return;
  const name = ev.path.replace(/^.*\//, '').replace(/\.md$/i, '');
  const had = pendingHand.get(name);
  pendingHand.set(name, { t, entries: [...(had ? had.entries : []), ...added] });
  later('thread:' + name, () => deliverHand(name));
});

const managerSpec = (a) => ({ id: a.id, name: a.name, title: a.presetTitle, task: a.task, done: a.done, needs: a.needs });
// The lists of a job: made when the team starts (the lead's, one per manager); a worker's line when it is spawned.
function listsFor(made) {
  if (!harness.brainOn() || !made.length) return null;
  let job = null;
  try { job = tasks.startJob({ request: mainRequest, plan: team.plan, managers: made.map(managerSpec) }); } catch (e) { job = null; }
  if (job) for (const a of made) { const f = job.files[a.id]; if (f) a.taskFile = f.name; }
  return job;
}

/* ---------- mail ---------- */
// Every agent has an inbox. A direct message is urgent: it wakes an agent that is waiting and resumes one
// whose turn just ended. A note for information (board post, blueprint update, file notice, "x finished")
// is read at the next step but never wakes or resumes anyone, so chatter costs no extra model turns.
const boxOf = (who) => (who === 'main' ? mainInbox : (agents.get(who) || {}).inbox || null);
const urgent = (box) => Boolean(box && box.some((m) => !m.fyi));
// read: a function that runs when the mail is handed over (the user's notes use it to show "read").
function mail(who, text, fyi, read, allModes) {
  const box = boxOf(who);
  if (!box) return;
  box.push({ text: String(text).slice(0, MAIL_MAX), fyi: Boolean(fyi), allModes, ...(read ? { read, user: true } : {}) });
  if (box.length > 80) { let i = box.findIndex((m) => m.fyi); if (i < 0) i = box.findIndex((m) => !m.user); box.splice(i >= 0 ? i : 0, 1); }
  changed();
}
const take = (who) => {
  const box = boxOf(who);
  if (!box) return [];
  const got = box.splice(0).filter((m) => {
    if (who !== 'main' || !(mainOpts.solo || mainOpts.plan) || m.user || m.allModes) return true;
    box.push(m);    // Keep team mail for the next team turn.
    return false;
  });
  for (const m of got) if (m.read) { try { m.read(); } catch (e) { /* a hook of the window must not lose the mail */ } }
  return got.map((m) => m.text);
};

// A message the user wrote while the lead works (chat.note). It is urgent mail like a manager's: a lead that waits for its team
// is woken by it, a lead on an API model reads it before its next round, a lead on a CLI reads it with its next tool result.
// read() runs when the lead is given it.
function noteFromUser(text, read, solo = mainOpts.solo || mainOpts.plan) {
  const body = String(text || '').trim().slice(0, MAIL_MAX - 700);
  if (!body) return false;
  const pass = solo ? '' : ' If it changes what the team builds, tell the managers with subagent_message.';
  mail('main', 'Message from the user, written while you were working:\n' + body + '\n\nAct on it now: change what you are doing if it asks for that, and answer it in your next reply.' + pass, false, read || (() => {}));
  return true;
}
// A note for one agent of the team instead of the lead: "@Look make it teal". The word after the @ is an id (m2, m2.w1) or a job name; a name of
// several words is written as it is ("@Slides A use the dark theme"). An agent at work reads it at its next step, one that has not started when
// it starts, one that is done picks its work up again with it (as with subagent_message). The lead is told it was sent, so that it does not
// work against it. Returns { id, name } or null when the text names no agent of the team (it is then a note for the lead).
function noteToAgent(text, read) {
  if (mainOpts.solo || mainOpts.plan) return null;
  const raw = String(text || '').trim();
  if (!raw.startsWith('@')) return null;
  const mine = [...agents.values()].filter((a) => isDescendant(a, 'main'));
  if (!mine.length) return null;
  let a = null, body = '';
  for (let words = 4; words >= 1 && !a; words--) {
    const m = new RegExp('^@\\s*((?:\\S+\\s+){' + (words - 1) + '}\\S+)\\s+([\\s\\S]+)$').exec(raw);
    if (!m) continue;
    a = findIn(mine, m[1]);
    if (a) body = m[2].trim().slice(0, MAIL_MAX - 700);
  }
  if (!a || !body) return null;
  runlog.log('message', { from: 'user', to: a.id, chars: body.length, resumed: !isPending(a) || undefined });
  mail(a.id, 'Message from the user, written while you were working:\n' + body + '\n\nIt is addressed to you. Act on it now, and say in your report what you did with it.', false, read || (() => {}));
  mail('main', 'The user sent a note to ' + whoIs(a.id) + ' (it is not for you): ' + oneLine(body, 400) + '. Do not work against it.', true);
  step('main', 'Note to ' + label(a));
  if (!isPending(a)) resume(a);
  return { id: a.id, name: a.name };
}
// The user's notes that were not read yet are taken back (the turn ended or was stopped), from the lead's mail and from every agent's; returns how many.
function dropNotes() {
  let n = 0;
  for (const box of [mainInbox, ...[...agents.values()].map((a) => a.inbox)]) {
    for (let i = box.length - 1; i >= 0; i--) if (box[i].user) { box.splice(i, 1); n++; }
  }
  return n;
}

/* ---------- files: owners, shared files, change notices ---------- */
// Paths are normalised so that comparisons are exact.
function norm(p) {
  const root = harness.root();
  if (!root || typeof p !== 'string') return null;
  const s = p.split(/[\r\n]/)[0].trim();
  if (!s) return null;
  const abs = path.resolve(root, s);
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}
const shown = (p) => String(p || '').split(/[\r\n]/)[0].replace(/\\/g, '/');
const within = (x, dir) => x === dir || x.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
const depth = (a) => a.id.split('.').length;
// The working agent that owns a path: the most specific claim wins (a file over the folder it is in, and
// between equal claims a worker over its manager).
function ownerOf(abs) {
  let best = null, bestLen = -1;
  for (const a of agents.values()) {
    if (!isWorking(a)) continue;
    for (const o of a.owns) {
      if (!within(abs, o)) continue;
      if (o.length > bestLen || (o.length === bestLen && depth(a) > depth(best))) { best = a; bestLen = o.length; }
    }
  }
  return best;
}
const ownedText = (a) => a.id + ' ' + label(a) + ' (' + a.files.join(', ') + ')';
const sharedEntry = (abs) => team.shared.find((s) => within(abs, s.abs)) || null;
// Writes and edits of files a running agent owns are refused unless the caller is that owner or works inside its part.
function ownershipCheck(caller, p) {
  const abs = norm(p);
  if (!abs) return null;
  const owner = ownerOf(abs);
  if (!owner || owner.id === caller) return null;
  const me = agents.get(caller);
  if (me && isDescendant(me, owner.id)) return null;
  const mine = caller === 'main' || isDescendant(owner, caller);
  return { error: 'Not written: ' + shown(p) + ' belongs to ' + owner.id + ' ' + label(owner) + ', which is still working on it. Do not change it yourself: ' +
    (mine ? 'send the change to ' + owner.id + ' with subagent_message, or wait for its report.' : 'tell ' + owner.id + ' what you need with ' + say() + ', and keep working on your own files.') };
}
// A shared file is the one source of the values all parts read: only whoever named it changes it.
function sharedCheck(caller, p) {
  if (caller === 'main') return null;
  const abs = norm(p);
  const s = abs && sharedEntry(abs);
  if (!s || s.owner === caller) return null;
  return { error: 'Not written: ' + shown(p) + ' is a shared file of the blueprint, kept by ' + whoIs(s.owner) + ' so that every part reads the same values. Tell ' + (s.owner === 'main' ? 'the lead' : s.owner) +
    ' what should change in it with ' + say() + ' and keep building with the current values meanwhile.' };
}
// Who has read what: an agent that relies on a file is told when someone else changes it.
function noteRead(caller, p) {
  const a = agents.get(caller), abs = norm(p);
  if (a && abs) {
    a.seen.delete(abs);
    a.seen.add(abs);
    if (a.seen.size > 500) a.seen.delete(a.seen.values().next().value);
    a.stale.delete(abs);
  }
}
// What each agent has written, newest last: the live news source "files" shows it.
const leadWrote = [];
function noteWritten(caller, p) {
  const a = caller === 'main' ? null : agents.get(caller);
  const list = caller === 'main' ? leadWrote : a && (a.wrote || (a.wrote = []));
  if (!list) return;
  const s = shown(p);
  const i = list.findIndex((e) => e[0] === s);
  if (i >= 0) list.splice(i, 1);
  list.push([s, Date.now()]);
  if (list.length > 40) list.shift();
}
function noteWrite(caller, p) {
  noteWritten(caller, p);
  const abs = norm(p);
  if (!abs) return;
  const s = sharedEntry(abs);
  const shared = Boolean(s && s.owner === caller);
  for (const o of agents.values()) {
    if (!isWorking(o) || o.id === caller || o.stale.has(abs) || !(o.seen.has(abs) || shared)) continue;
    o.stale.add(abs);
    mail(o.id, 'Note from Zenith: ' + whoIs(caller) + ' changed ' + shown(p) + (o.seen.has(abs) ? ', which you have read' : ', a shared file of the blueprint') + '. Read it again before you rely on it.', true);
  }
}

/* ---------- model load (for spreading work across models and providers) ---------- */
function loadOf(m) {
  let provider = 0, model = 0, total = 0;
  for (const a of agents.values()) {
    if (!a.model) continue;
    const sameModel = a.model.provider === m.provider && a.model.id === m.id;
    if (sameModel) total++;
    if (!isWorking(a)) continue;
    if (a.model.provider === m.provider) provider++;
    if (sameModel) model++;
  }
  return { provider, model, total };
}

/* ---------- naming ---------- */
function cleanName(raw, task, taken) {
  let n = String(raw || '').replace(/[\r\n\t"“”„'`*_#]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (n.length < 2) n = String(task || '').replace(/\s+/g, ' ').trim().split(' ').slice(0, 3).join(' ');
  if (n.length > 32) n = n.slice(0, 32).replace(/\s+\S*$/, '') || n.slice(0, 32);
  n = (n.charAt(0).toUpperCase() + n.slice(1)) || 'Subagent';
  const used = (x) => [...agents.values()].some((a) => a.name.toLowerCase() === x.toLowerCase()) || (taken && taken.has(x.toLowerCase()));
  let name = n, k = 2;
  while (used(name)) name = n + ' ' + k++;
  return name;
}

// The role a lead gives a manager of its own making, as it is shown: "Sound Manager".
const cleanRole = (raw) => { const r = String(raw || '').split(/[\r\n\t]/).join(' ').split(/["“”„`*_#]/).join(' ').split(' ').filter(Boolean).join(' ').slice(0, 40); return r ? r.charAt(0).toUpperCase() + r.slice(1) : ''; };

const unquote = (ref) => String(ref || '').trim().replace(/^[“"']|[”"']$/g, '').toLowerCase();
const findIn = (list, ref) => { const r = unquote(ref); return list.find((x) => x.id.toLowerCase() === r) || list.find((x) => x.name.toLowerCase() === r) || null; };
// One of the caller's own subagents (or their workers), by id or name.
function resolve(caller, ref) {
  const mine = [...agents.values()].filter((a) => isDescendant(a, caller));
  const a = findIn(mine, ref);
  if (a) return a;
  const list = mine.map((x) => x.id + ' ' + label(x)).join(', ');
  return { error: 'No subagent "' + ref + '".' + (list ? ' Yours: ' + list + '.' : ' You have none.') };
}

/* ---------- what every agent is given: blueprint, team, board ---------- */
function structureBlock() {
  if (!team.structure) return '';
  return '## Structure and contract (by ' + whoIs(team.structureBy) + ')\n' + team.structure;
}
// The goal of the whole job, as the lead set it: what exists and works at the end, and the checks of the whole. Every agent
// is given it with the blueprint, so each part is built towards the same finish line and measured against it.
const successLines = () => team.success.map((s, i) => (i + 1) + '. ' + s);
function goalBlock() {
  if (!team.goal) return '';
  return '## The goal of the whole job\n' + team.goal + (team.success.length ? '\nThe job is done when:\n' + successLines().join('\n') : '') +
    '\nYour part is one share of it (measured by Done-when). If unreachable or wrong, say so at once (' + say() + ', to the lead).';
}
// What the lead is handed when everything has finished: the job's checks, to hold against the reports one by one.
function jobCheck() {
  if (!team.goal && !team.success.length) return '';
  return (team.goal ? 'The goal was: ' + team.goal + '\n' : '') + (team.success.length ? 'The job is done when:\n' + successLines().join('\n') + '\n' : '') +
    'Verify each against the reports first. A check that no report proves goes back to its owner (subagent_message) or Kritik; tell the user what passes and what remains open.';
}
function blueprintBlock() {
  if (!team.version) return '';
  const note = talkOn() && plans.name() ? ' Also at [[' + plans.name() + ']] with change reasons.' : '';
  const parts = ['# Blueprint v' + team.version + ' (the team\'s plan; binding for everyone)' + note];
  const goal = goalBlock();
  if (goal) parts.push(goal);
  if (team.plan) parts.push(team.plan);
  const st = structureBlock();
  if (st) parts.push(st);
  if (team.shared.length) parts.push('Shared files (read for shared names/values; only owner edits): ' + team.shared.map((s) => s.path + ' (' + (s.owner === 'main' ? 'lead' : s.owner) + ')').join(', '));
  return parts.join('\n\n');
}
function teamLine(o) {
  const state = o.status === 'queued' ? ' (starts when ' + o.needs.map((id) => id).join(', ') + ' ' + (o.needs.length > 1 ? 'are' : 'is') + ' ready)' : isWorking(o) ? '' : ' (finished)';
  return '- ' + o.id + ' ' + label(o) + (o.presetTitle ? ', ' + o.presetTitle : '') + state + (o.files.length ? ' · owns ' + o.files.join(', ') : '') + ' · ' + oneLine(o.task, 160);
}
// The managers of the team; a worker also sees the other workers of its own manager.
const teamLines = (me) => [...agents.values()].filter((o) => o !== me && (isPending(o) || o.status === 'done') && (o.role === 'manager' || (me && o.parent === me.parent) || (me && o.parent === me.id))).map(teamLine);
const postLine = (p) => '#' + p.n + ' ' + p.who + (p.topic ? ' [' + p.topic + ']' : '') + (p.key ? ' {' + p.key + '}' : '') + ': ' + p.text +
  (p.evidence && p.evidence.length ? ' — evidence: ' + p.evidence.join(', ') : '');
// A post with a key is the current value of that slot: a later post under the same key replaces it, so
// the team never builds on two versions of the same number. Posts are kept for the record.
const boardCurrent = () => team.board.filter((p) => !p.supersededBy);
const boardNorm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
// The board as an agent gets it: newest facts kept whole, the oldest dropped once it is long.
function boardBlock() {
  const cur = boardCurrent();
  if (!cur.length) return '';
  const keep = [];
  let chars = 0, dropped = 0;
  for (let i = cur.length - 1; i >= 0; i--) {
    const l = postLine(cur[i]);
    if (keep.length && chars + l.length > BOARD_CHARS) { dropped = i + 1; break; }
    keep.unshift(l); chars += l.length + 1;
  }
  return '# Board (facts the team has fixed so far' + (dropped ? '; ' + dropped + ' older post(s) left out' : '') + ')\n' + keep.join('\n');
}

// What an agent that waited is given of those it waited for.
function handover(a) {
  const out = [];
  for (const id of a.needs) {
    const n = agents.get(id);
    if (!n) continue;
    const head = '## ' + n.id + ' ' + label(n) + (n.presetTitle ? ' (' + n.presetTitle + ')' : '');
    if (isPending(n)) out.push(head + '\nHas published the structure you build into; it is in the blueprint above. It is still working and will fit your part in when you are done, so keep to its contract exactly and tell it (' + say() + ') the moment something in it does not work.');
    else if (n.status === 'done' || n.status === 'blocked') out.push(head + ', ' + n.status + '\n' + (oneOrCut(n.report, HANDOVER_MAX) || '(no report)') + (n.files.length ? '\nIts files: ' + n.files.join(', ') : ''));
    else out.push(head + ' did not finish (' + n.status + (n.error ? ': ' + oneLine(n.error, 200) : '') + '). Work with what is in the workspace and say in your report what was missing.');
  }
  return out.length ? '# Hand-over from those you waited for\n' + out.join('\n\n') : '';
}
const oneOrCut = (s, n) => { s = String(s || '').trim(); return s.length > n ? s.slice(0, n) + '\n[…cut]' : s; };

// The first message an agent gets. Zenith writes the frame, so the hand-over is the same every time and
// nothing the team has agreed on depends on somebody remembering to pass it on.
function briefFor(a) {
  const parent = a.parent === 'main' ? null : agents.get(a.parent);
  const out = ['# Your task', 'From ' + (parent ? parent.id + ' ' + label(parent) : 'the lead') + ':', '', a.task];
  if (a.done.length) out.push('', '# Done when', ...a.done.map((d, i) => (i + 1) + '. ' + d));
  if (a.files.length) out.push('', '# Files you own', 'Only you ' + (a.role === 'manager' ? '(and your workers) ' : '') + 'change these while you work: ' + a.files.join(', '));
  out.push('', '# Time', 'Target: about ' + a.minutes + ' minute' + (a.minutes === 1 ? '' : 's') + '; others are waiting.');
  const bp = blueprintBlock();
  if (bp) out.push('', bp);
  const ho = handover(a);
  if (ho) out.push('', ho);
  const tb = harness.brainOn() ? tasks.brief(a.id) : '';
  if (tb) out.push('', tb);
  const waiting =[...agents.values()].filter((o) => o.status === 'queued' && o.needs.includes(a.id));
  if (waiting.length) out.push('', '# Waiting for you', waiting.map((o) => o.id + ' ' + label(o) + (o.presetTitle ? ' (' + o.presetTitle + ')' : '')).join(', ') +
    (a.architect ? ' start once you publish structure via blueprint_write — do that first.' : ' start when you finish and receive your report as hand-over.'));
  const mates = teamLines(a);
  if (mates.length) out.push('', '# The team right now (you are ' + a.id + ')', ...mates);
  const bb = boardBlock();
  if (bb) out.push('', bb);
  const tk = talkOn() ? talkBrief(a) : '';
  if (tk) out.push('', tk);
  if (parent) out.push('', '# The work your piece belongs to (context)', label(parent) + ': ' + parent.task.slice(0, 6000));
  if (mainRequest) out.push('', '# User request (context; your task above is your share)', mainRequest);
  a.bpSeen = team.version; a.boardSeen = team.posts;
  a.known = new Set(agents.keys());
  return out.join('\n');
}
// What changed for an agent that finished earlier and is picked up again.
function catchUp(a) {
  const parts = [];
  if (team.version > a.bpSeen) parts.push('The blueprint changed since you finished. It replaces the one in your brief:\n\n' + blueprintBlock());
  const posts = team.board.filter((p) => p.n > a.boardSeen && p.from !== a.id);
  if (posts.length) parts.push('New on the board since you finished:\n' + posts.map(postLine).join('\n'));
  a.bpSeen = team.version; a.boardSeen = team.posts;
  return parts.join('\n\n');
}
// Agents that started before a teammate learn about it shortly after (one note for all starts of a step).
let announceT = 0;
function announce() {
  if (announceT) return;
  announceT = setTimeout(() => {
    announceT = 0;
    for (const x of agents.values()) {
      if (!isWorking(x)) continue;
      const fresh = [...agents.values()].filter((o) => o !== x && isPending(o) && !x.known.has(o.id) && (o.role === 'manager' || o.parent === x.parent || o.parent === x.id));
      for (const id of agents.keys()) x.known.add(id);
      if (fresh.length) mail(x.id, 'Note from Zenith: new on the team:\n' + fresh.map(teamLine).join('\n'), true);
    }
  }, 300);
  if (announceT.unref) announceT.unref();
}

/* ---------- prompts ---------- */
function promptFor(a, roster) {
  const rev = plugins.revision(), brainOn = harness.brainOn(), talk = talkOn(), grant = decision.available();
  const standing = P.standing(userInstructions.get());
  const notes = harness.projectNotes();
  const key = [rev, +brainOn, +talk, +grant, skillRev, a.skills.join(','), a.passSkills.join(','), +a.decision, standing, notes].join('\0');
  let c = a._promptCache;
  if (!c || c.key !== key) {
    const boss = a.parent === 'main' ? 'the lead' : whoIs(a.parent);
    // The user's standing instructions come first, for every manager and worker as for the lead.
    const head = [];
    if (standing) head.push(standing);
    if (a.role === 'manager') {
      head.push('You are ' + label(a) + ' (' + a.id + '), ' + (a.presetTitle ? 'the ' + a.presetTitle : 'a manager') + ' on a team in Zenith sharing one workspace. The first message is your brief.');
      head.push(tw(a.presetBody) || 'Own your part end-to-end: plan, do small work yourself, delegate sizeable pieces, verify reports, and report back.');
      head.push('Act first: start with a tool call immediately (split, shared values, or first file), not silent planning. Share dependencies ' + (talk ? 'via brain_talk (decide: true)' : 'on the board') + ' first.');
    } else {
      head.push('You are ' + label(a) + ' (' + a.id + '), a worker of ' + boss + ' on a team in Zenith sharing one workspace. The first message is your brief. Build your piece completely in your own files until every Done-when check passes.');
    }
    const skills = library.skillText(a.skills);
    if (skills) head.push('# Your skills\n' + tw(skills));
    head.push('# Working in the team', P.rulesFor(talk));
    if (a.role === 'manager') head.push(P.NEWS_MANAGER);
    if (a.delegate) {
      head.push('# Your workers',
        'Do small tasks yourself; delegate sizeable pieces via subagent_spawn. ' + P.PARALLEL + ' Workers see only their brief and blueprint, so pass objective, boundary, files, output form, 2-4 checks and skills (' +
          (a.passSkills.length ? 'omitted = your standard set: ' + a.passSkills.join(', ') : 'omitted = none') + '). Normally 2-6 workers, not one per file.',
        'Then subagent_wait, verify reports against checks, and steer via subagent_message (what failed and what good looks like). After 2 failures, change approach (split, context, model); never resend the same brief. You own their output.',
        'Skills you can pass:\n' + library.skillList(null, { brain: brainOn }),
        ...(grant ? ['You have decision_ask (noul/choice/score, no generation) for bounded judgements. Workers start with it; pass decision: false for pure building/writing/exploring, or toggle via decision_grant.'] : []));
    } else if (a.decision && grant) {
      head.push('# Decision model', 'You have decision_ask (noul/choice/score, no text generation) for bounded judgements in your piece (sorting, gates, yes/no). One judgement per question, batch in one call, keep rules in code; noul >0.7 yes, <0.3 no, handle the middle band explicitly.');
    }
    const reopen = a.reopen ? 'You can reopen finished work via ' + say() + ' naming the fix; Zenith notifies you when done so you can recheck.' : '';
    c = { key, head: head.join('\n'), reopen, notes };
    a._promptCache = c;
  }
  const out = [c.head];
  if (a.delegate && roster) out.push(roster);
  if (c.reopen) out.push(c.reopen);
  const brainText = harness.brainPrompt({ full: a.role === 'manager', role: a.role });
  if (brainText) out.push(brainText);
  out.push(P.REPORT, harness.environment());
  if (c.notes) out.push(c.notes);
  return out.join('\n');
}
// Reports of the finished subagents in the list that the caller has not seen yet.
function reportsMessage(list) {
  const fresh = list.filter((a) => !isPending(a) && !a.reported);
  if (!fresh.length) return '';
  for (const a of fresh) a.reported = true;
  const text = 'Reports from your subagents (finished; idle unless messaged):\n\n' + fresh.map((a) => {
    const checks = checksOf(a);
    return '### ' + a.id + ' ' + label(a) + (a.presetTitle ? ', ' + a.presetTitle : '') + ' (' + a.status + ', ' + seconds(a) + ' s, ' +
      (checks ? checks + ' check' + (checks === 1 ? '' : 's') + ' run' : 'no check run') + ')\n' + (a.status === 'failed' ? 'Failed: ' + a.error : (a.report || '(no report)'));
  }).join('\n\n');
  // Agents that fail before their first step are not a briefing problem: another start fails the same way.
  return team.barren >= BARREN_LIMIT
    ? text + '\n\nNothing ran: last ' + team.barren + ' agents failed before step 1. Stop spawning and tell the user the provider/key/CLI error above to fix.'
    : text;
}
// A list that still has open items sends the agent back to them once, unless it reported BLOCKED.
function openItemsNote(a) {
  if (a.blocked || a.nags >= 1) return '';
  if (harness.brainOn()) {
    const left = tasks.openFor(a.id);
    if (!left.length) return '';
    a.nags++;
    return 'Your brain task list still has open items:\n' + left.slice(0, 12).map((i) => '- ' + i.id + ' ' + oneLine(i.text, 120) + ' (' + i.file + ')').join('\n') +
      '\nUse brain_task: done (with result), block (with reason), or drop; or report starting with "BLOCKED:".';
  }
  const open = harness.todosOf(a.id).filter((t) => t.status !== 'completed');
  if (!open.length) return '';
  a.nags++;
  return 'Your list still has open items:\n' + open.map((t) => '- ' + t.content).join('\n') +
    '\nFinish and mark completed, or report starting with "BLOCKED:".';
}

/* ---------- the queue: who starts when ---------- */
// Is `need` ready for `a`? Finished always counts. A manager that sets the structure is ready for builders
// once it has published; an agent that tests waits for the finished result.
function readyFor(a, need) {
  if (!need || !isPending(need)) return true;
  return Boolean(need.architect && need.published && !a.tests);
}
// The builders working into an architect's structure: it waits for them and fits their parts in.
const buildersOf = (a) => (a.architect ? [...agents.values()].filter((o) => isPending(o) && !o.tests && o.needs.includes(a.id)) : []);
// Everyone an agent should not finish before: its workers, the builders in its structure, and those it sent work back to.
const waitingOn = (a) => [...pendingChildren(a.id), ...buildersOf(a), ...[...a.awaiting].map((id) => agents.get(id)).filter((o) => o && isWorking(o))];

async function assignModel(a) {
  const list = await catalog.roster();
  let entry = a.want.ref ? catalog.find(list, a.want.ref) : null;
  let swapped = '';
  if (a.want.ref && !entry) swapped = a.want.ref;
  if (!entry && list.length) entry = catalog.pick(list, a.want.level, loadOf);
  if (entry) { a.model = { group: entry.group, provider: entry.provider, id: entry.id, name: entry.name }; a.level = entry.level; }
  else { const p = a.parent === 'main' ? null : agents.get(a.parent); a.model = (p && p.model) || mainModel; }
  a.effort = catalog.effortFor(entry || { efforts: a.model ? await catalog.effortsOf(a.model.provider, a.model.id) : null }, a.want.effort);
  return swapped;
}

async function start(a) {
  if (a.status !== 'queued') return;
  a.status = 'working';                      // taken; nothing else starts it a second time
  todoRev++; invalidateChecks(a);
  const swapped = await assignModel(a);
  if (a.status !== 'working') return;        // stopped meanwhile
  if (!a.model) { finish(a, 'failed', 'No model is available.'); return; }
  if (harness.brainOn()) tasks.begin(a.id);       // its lines in the lists turn to "being worked on" before the brief reads them
  a.messages = a.inherit && a.inherit.length
    ? [...a.inherit, { role: 'user', content: 'You are a fork of ' + (a.parent === 'main' ? 'the lead' : label(agents.get(a.parent) || a)) + ': everything above is its conversation and the work it did up to the moment it started you. It goes on with its own part meanwhile and receives your report. Do only what is asked here.\n\n' + briefFor(a) }]
    : [{ role: 'user', content: briefFor(a) }];
  a.inherit = null;                                    // the history is in messages now
  step('main', 'Started ' + label(a) + (a.presetTitle ? ' · ' + a.presetTitle : '') + ' · ' + (a.model.name || a.model.id) + ' · ' + a.effort);
  runlog.log('agent.start', { id: a.id, name: a.name, by: a.parent, preset: a.preset || undefined, model: a.model.provider + '/' + a.model.id, effort: a.effort, level: a.level, files: a.files, skills: a.skills, needs: a.needs.length ? a.needs : undefined, blueprint: team.version, swapped: swapped || undefined });
  announce();
  run(a);
}
// Start every queued agent whose needs are ready.
let releasing = Promise.resolve();
function release() {
  releasing = releasing.then(async () => {
    const ready = [...agents.values()].filter((a) => a.status === 'queued' && a.needs.every((id) => readyFor(a, agents.get(id))));
    // When more agents are ready than fit at once, the one others are waiting on starts first.
    for (const a of ready) a.priority = dependentsOf(a.id);
    ready.sort((x, y) => y.priority - x.priority || x.createdAt - y.createdAt);
    // One after the other, so that each pick of a model sees the ones just taken and the work spreads.
    for (const a of ready) await start(a).catch(() => {});
  }).catch(() => {});
  return releasing;
}

/* ---------- running ---------- */
function invalidateChecks(a) {
  for (let p = a; p; p = agents.get(p.parent)) p._checks = -1;
}

function finish(a, status, error) {
  a.status = status; a.activity = ''; a.endedAt = Date.now();
  todoRev++; invalidateChecks(a);
  lastSettleAt = Date.now();          // a burst of finishes that follow closely is handed over together
  if (status === 'failed' && !a.calls) team.barren++; else if (a.calls) team.barren = 0;
  if (error !== undefined) a.error = error;
  runlog.log('agent.' + status, { id: a.id, name: a.name, model: a.model ? a.model.provider + '/' + a.model.id : '', secs: seconds(a), calls: a.calls, error: a.error || undefined });
  const result = status === 'failed' ? 'It failed: ' + oneLine(a.error, 300) : oneOrCut(a.report, HANDOVER_MAX) || '(no report)';
  for (const o of agents.values()) {
    if (!isWorking(o) || o.id === a.id) continue;
    if (o.waitingFor === a.id) continue;            // it is in team_wait for this very agent and gets the report there
    if (o.awaiting.has(a.id)) {
      o.awaiting.delete(a.id);
      mail(o.id, 'Note from Zenith: ' + a.id + ' ' + label(a) + ' has finished what you sent back (' + status + '). Check it again.\n\n' + result);
    } else if (o.architect && a.needs.includes(o.id) && !a.tests) {
      mail(o.id, 'Note from Zenith: ' + a.id + ' ' + label(a) + (a.presetTitle ? ', ' + a.presetTitle + ',' : '') + ' has finished the part it built into your structure (' + status + '). Fit it in and check it against the contract.\n\n' + result);
    } else if (status === 'done' && o.id !== a.parent && (a.role === 'manager' ? o.role === 'manager' : o.parent === a.parent)) {
      mail(o.id, 'Note from Zenith: ' + a.id + ' ' + label(a) + ' has finished' + (a.files.length ? '; its files are final: ' + a.files.join(', ') : '') + '.', true);
    }
  }
  a.reopenedBy = '';
  // The lists in the brain stay true even when the agent forgot to tick: what it owned is closed with its report.
  if (harness.brainOn()) { try { tasks.finish(a.id, status, status === 'failed' ? a.error : a.report); } catch (e) { /* the list is a record, never a reason to fail */ } }
  closeAsks(a, status === 'done' || status === 'blocked' ? 'has finished' : 'has ' + status);     // nobody is left waiting for an answer that will not come
  a.abort = null; a.sigs.clear(); a.stale.clear(); a.known.clear();
  if (status === 'failed') { a.messages.length = 0; a.seen.clear(); a.awaiting.clear(); harness.forget(a.id); }
  changed();
  release();
}

// A model that fails (limit reached, unreachable, broken stream, a CLI that will not start) should not cost
// anyone a round trip: Zenith moves the agent to the least busy other model of its level, on another
// provider when there is one, and lets it go on from the files that are already there.
async function failover(a, message) {
  if (a.failovers >= MAX_FAILOVERS) return false;
  const list = await catalog.roster();
  const others = list.filter((m) => m.provider !== a.model.provider);
  const pool = others.length ? others : list.filter((m) => m.id !== a.model.id);
  const entry = catalog.pick(pool, a.level, loadOf);
  if (!entry || !isWorking(a)) return false;
  const from = a.model.provider + '/' + a.model.id;
  a.failovers++;
  a.model = { group: entry.group, provider: entry.provider, id: entry.id, name: entry.name };
  a.effort = catalog.effortFor(entry, a.effort);
  a.cli = {};
  a.calls = 0; a.runAt = Date.now(); a.timeNoted = false;
  harness.forget(a.id);                    // the new model has read nothing yet
  a.seen.clear(); a.stale.clear(); a.sigs.clear();
  a.messages = [{ role: 'user', content: briefFor(a) + '\n\n# Note from Zenith\nAn earlier attempt at this task on another model was cut off (' + oneLine(message, 160) + '). What it already wrote is in the workspace: look at your files first and go on from there instead of starting over.' }];
  runlog.log('agent.failover', { id: a.id, from, to: entry.key, why: oneLine(message, 200) });
  step('main', label(a) + ' moved to ' + entry.name);
  setActivity(a, 'switching model');
  return true;
}

async function run(a) {
  a.status = 'working'; a.endedAt = 0; a.activity = 'thinking'; a.reported = false;
  todoRev++; invalidateChecks(a);
  a.calls = 0; a.runAt = Date.now(); a.timeNoted = false;
  changed();
  for (;;) {
    const fresh = take(a.id);
    for (const c of fresh) a.messages.push({ role: 'user', content: c });
    a.abort = new AbortController();
    let text, history = null;
    try {
      const roster = a.delegate ? catalog.rosterText(await catalog.roster(), a.model, null) : '';
      if (a.status !== 'working') return;
      a.priority = dependentsOf(a.id);
      text = await engine.turn({
        model: a.model, effort: a.effort, sys: promptFor(a, roster), messages: a.messages, caller: a.id, session: a.uid,
        cli: a.cli, resumeInput: fresh.join('\n\n'), replay: true, priority: a.priority,
        tools: toolsOf(a.id), signal: a.abort.signal,
        onUsage: (u) => noteUsage(a.id, u),
        onText: () => setActivity(a, 'writing'),
        onThink: () => setActivity(a, 'thinking'),
        inbox: () => { const m = take(a.id); for (const c of m) a.messages.push({ role: 'user', content: c }); return m; },
        callTool: (name, args, signal, ctx) => call(a.id, name, args, signal, ctx), parallel: looksOnly,
        onRetry: () => setActivity(a, 'retrying'), onSumUp: () => setActivity(a, 'summing up'),
        onHistory: (h) => { history = h; },
      });
    } catch (e) {
      if (a.status !== 'working') return;           // stopped meanwhile
      const message = (e && e.message) || 'Failed.';
      const limited = catalog.noteFailure(a.model.provider, message);
      if (await failover(a, message)) continue;
      if (a.status !== 'working') return;
      finish(a, 'failed', message + (limited ? ' This provider is at its usage limit: start the work again on a model of another provider.' : ''));
      return;
    }
    if (a.status !== 'working') return;
    // API models hand back the whole turn (tool calls included), so a resumed agent remembers what it did.
    if (history) a.messages = history; else a.messages.push({ role: 'assistant', content: text || '(no report)' });
    a.report = text ? String(text).slice(0, 60000) : '';
    a.blocked = /^\s*BLOCKED:/i.test(a.report);
    // A manager that sets the structure and ends its turn without publishing would leave its builders queued for ever.
    if (a.architect && !a.published) publish(a, team.structureBy === a.id ? '' : a.report);
    // Nobody hands in a report while their workers, the builders in their structure, or the people they sent
    // work back to are still at it; a message wakes them early.
    let open = waitingOn(a);
    if (open.length && !urgent(a.inbox)) {
      setActivity(a, 'waiting');
      await waitFor(open, WAIT_MAX * 1000, a.inbox);
      if (a.status !== 'working') return;
    }
    const reports = reportsMessage(childrenOf(a.id));
    if (reports) mail(a.id, reports);
    open = waitingOn(a);
    if (open.length && !urgent(a.inbox)) {
      mail(a.id, 'Still running after ' + Math.round(WAIT_MAX / 60) + ' minutes: ' + open.map((x) => x.id + ' ' + label(x) + ' (' + (x.activity || x.status) + ')').join(', ') +
        '. Check on them, steer them, or finish without them and say so in your report.');
    }
    // Plugin hooks on SubagentStop: one that is not satisfied sends the agent back to work, twice at most (and is told on the second run that it already did).
    if (!urgent(a.inbox) && (a.hookStops || 0) < 2 && hooks.has('SubagentStop')) {
      const verdict = await hooks.subagentStop(a, a.report, (a.hookStops || 0) > 0, { root: harness.root(), signal: a.abort && a.abort.signal, session: 'zenith-' + a.id });
      if (a.status !== 'working') return;
      if (verdict.block) { a.hookStops = (a.hookStops || 0) + 1; mail(a.id, require('./harness/prompts.cjs').hookStop(verdict.block)); }
    }
    // ... and TeammateIdle: the same moment, for the plugins that think of the team as teammates (an agent that is about to go idle)
    if (!urgent(a.inbox) && (a.idleStops || 0) < 2 && hooks.has('TeammateIdle')) {
      const verdict = await hooks.teammateIdle(a, { root: harness.root(), signal: a.abort && a.abort.signal, session: 'zenith-' + a.id });
      if (a.status !== 'working') return;
      if (verdict.block) { a.idleStops = (a.idleStops || 0) + 1; mail(a.id, require('./harness/prompts.cjs').hookStop(verdict.block)); }
    }
    if (!urgent(a.inbox)) { const note = openItemsNote(a) || unansweredNote(a); if (note) mail(a.id, note); }
    if (urgent(a.inbox)) { setActivity(a, 'thinking'); continue; }
    a.inbox.length = 0;                             // notes that came after the last step; catchUp() covers them on a resume
    finish(a, a.blocked ? 'blocked' : 'done');
    return;
  }
}

// Bring a finished agent back with what is in its inbox.
function resume(a) {
  if (!a.messages.length) {
    a.cli = {};
    a.messages.push({ role: 'user', content: briefFor(a) });
  }
  const news = catchUp(a);
  if (news) a.inbox.unshift({ text: news, fyi: true });
  a.error = ''; a.nags = 0; a.talkNags = 0; a.hookStops = 0; a.idleStops = 0;
  todoRev++; invalidateChecks(a);
  if (harness.brainOn()) { try { tasks.resumed(a.id); } catch (e) { /* a record only */ } }
  run(a);
}

// Resolves true when every agent in the list has ended, 'message' when the inbox gets urgent mail, false on timeout.
function waitFor(list, ms, inbox, signal) {
  return new Promise((done) => {
    let t = 0;
    const check = () => { if (list.every((a) => !isPending(a))) end(true); else if (urgent(inbox)) end('message'); else if (signal && signal.aborted) end(false); };
    const end = (all) => { waiters.delete(check); clearTimeout(t); if (signal) signal.removeEventListener('abort', check); done(all); };
    t = setTimeout(() => end(false), ms);
    waiters.add(check);
    if (signal) signal.addEventListener('abort', check, { once: true });
    check();
  });
}
// Resolves as soon as one agent in the list has ended, urgent mail came in, or the time is up.
function waitAny(list, ms, inbox, signal) {
  return new Promise((done) => {
    let t = 0;
    const check = () => { if (!list.length || list.some((a) => !isPending(a)) || urgent(inbox) || (signal && signal.aborted)) end(); };
    const end = () => { waiters.delete(check); clearTimeout(t); if (signal) signal.removeEventListener('abort', check); done(); };
    t = setTimeout(end, ms);
    waiters.add(check);
    if (signal) signal.addEventListener('abort', check, { once: true });
    check();
  });
}

function stopAgent(a, why) {
  for (const c of childrenOf(a.id)) if (isPending(c)) stopAgent(c, 'parent stopped');
  if (!isPending(a)) return;
  a.status = 'stopped'; a.activity = ''; a.endedAt = Date.now(); a.error = why || '';
  todoRev++; invalidateChecks(a);
  try { a.abort && a.abort.abort(); } catch (e) {}
  a.abort = null; a.sigs.clear(); a.stale.clear(); a.known.clear();
  a.messages.length = 0; a.seen.clear(); a.awaiting.clear(); harness.forget(a.id);
  runlog.log('agent.stopped', { id: a.id, name: a.name, secs: seconds(a), why: a.error || undefined });
  if (harness.brainOn()) { try { tasks.finish(a.id, 'stopped', why || 'stopped'); } catch (e) { /* see finish */ } }
  closeAsks(a, 'was stopped');
  changed();
  release();
}

/* ---------- creating agents ---------- */
const lines = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split('\n') : []).map((x) => String(x).replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean);

// Check one description of an agent and turn it into the fields of one. Nothing is created yet.
async function draft(caller, args, taken) {
  const parent = caller === 'main' ? null : agents.get(caller);
  const task = typeof args.task === 'string' ? args.task.trim() : '';
  if (!task) return { error: 'Give ' + (parent ? 'the worker' : 'the manager') + ' a task.' };
  let preset = null;
  if (!parent && typeof args.preset === 'string' && args.preset.trim()) {
    preset = library.preset(args.preset);
    if (!preset) return { error: 'Unknown preset "' + args.preset + '". The presets: ' + library.presets().map((p) => p.id).join(', ') + '.' };
  }
  const asked = lines(args.skills).map((x) => x.toLowerCase());
  const bad = library.unknown(asked);
  if (bad.length) return { error: 'Unknown skill' + (bad.length > 1 ? 's' : '') + ' ' + bad.join(', ') + '. The skills: ' + library.skills().map((k) => k.id).join(', ') + '.' };
  // A manager works by its preset's skills plus what the lead adds; a worker by what its manager passes on.
  const skills = parent ? library.known(asked.length ? asked : parent.passSkills) : library.known([...(preset ? preset.skills : []), ...asked]);
  const list = await catalog.roster();
  const ref = typeof args.model === 'string' ? args.model.trim() : '';
  if (ref && !catalog.find(list, ref) && !catalog.isLimited(ref.split('/')[0])) return { error: 'Unknown model "' + ref + '". Leave model out, or take a key from this list: ' + list.map((x) => x.key).join(', ') + '.' };
  const files = lines(args.files).slice(0, 60).map((x) => shown(x).slice(0, 300));
  const owns = files.map(norm).filter(Boolean);
  const kept = files.filter((f) => { const abs = norm(f); const s = abs && sharedEntry(abs); return s && s.owner !== caller; });
  if (kept.length) return { error: kept.join(', ') + ' is a shared file of the blueprint and stays with whoever keeps it. Give ' + (parent ? 'the worker' : 'the manager') + ' files of its own.' };
  // One owner per path: the same file or folder cannot be given to two agents that are at work.
  for (const o of agents.values()) {
    if (!isPending(o) || o.id === caller || !o.owns.some((x) => owns.includes(x))) continue;
    return { error: ownedText(o) + ' already has ' + (isWorking(o) ? 'these files and is working on them' : 'these files') + '. Send ' + o.id + ' what should change with a message instead of starting a second agent on the same files.' };
  }
  const name = cleanName(args.name, task, taken);
  if (taken) taken.add(name.toLowerCase());
  const done = lines(args.done_when).slice(0, 40).map((x) => x.slice(0, 600));
  // A brief without a check is the commonest way a piece of work looks finished and is not: a manager
  // of one's own making (and every worker) has to say how the result will be judged.
  if (!done.length && (parent || !preset)) {
    return { error: 'Give ' + (parent ? 'the worker' : 'the manager') + ' 1 to 4 done_when checks: something that can be run or looked at, not a wish (e.g. "src/app.js loads without console errors").' };
  }
  return {
    spec: {
      role: parent ? 'worker' : 'manager', parent: caller, name, task: task.slice(0, 20000),
      preset: preset ? preset.id : '', presetTitle: preset ? preset.title : parent ? '' : cleanRole(args.role), presetBody: preset ? preset.body : '',
      delegate: !parent && (preset ? preset.delegate : true), architect: Boolean(preset && preset.architect), reopen: Boolean(preset && preset.reopen), tests: Boolean(preset && preset.tests), coach: Boolean(preset && preset.coach), alone: Boolean(preset && preset.alone), beside: Boolean(preset && preset.beside),
      skills, passSkills: preset ? preset.workerSkills : [], after: preset ? preset.after : [],
      minutes: preset ? preset.minutes : parent ? WORKER_MINUTES : 6,
      want: { ref, level: catalog.liftLevel(catalog.LEVELS.includes(args.level) ? args.level : preset ? preset.level : 'medium'), effort: catalog.lift(catalog.EFFORTS.includes(args.effort) ? args.effort : preset ? preset.effort : 'medium') },
      files, owns, done,
      // Managers come with the decision model; a worker starts with it too, unless its manager says otherwise.
      decision: parent ? args.decision !== false : true,
    },
    rawNeeds: lines(args.needs), rawName: String(args.name || '').trim().toLowerCase(),
  };
}

// What belongs to an agent's running rather than to its briefing: a new agent starts with these, and so does one that is brought back after a restart.
const blankAgent = () => ({
  status: 'queued', activity: '', messages: [], inbox: [], report: '', error: '',
  createdAt: Date.now(), runAt: 0, endedAt: 0, abort: null, wSeq: 0, nags: 0, talkNags: 0, reported: false, blocked: false, published: false,
  calls: 0, looks: 0, timeNoted: false, failovers: 0, reopens: 0, waitingFor: '', cli: {}, seen: new Set(), stale: new Set(), known: new Set(), awaiting: new Set(), reopenedBy: '', bpSeen: 0, boardSeen: 0,
  in: 0, out: 0, requests: 0, checks: 0, _checks: -1, _todoCache: null, _promptCache: null, sigs: new Map(), loops: 0, priority: 0,
  inherit: null,                                       // a fork: the conversation of its parent, which its own starts from
});

// The conversation of an agent as a fork gets it: without the system prompt (the fork has its own), without the round in which the fork was asked for (its calls have no results
// yet, and a call without a result is not a valid history), and as a copy, because the parent goes on writing to its own.
function inheritable(msgs) {
  let list = (Array.isArray(msgs) ? msgs : []).filter((m) => m && typeof m === 'object' && m.role !== 'system');
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if (m.role !== 'assistant' || !Array.isArray(m.tool_calls) || !m.tool_calls.length) continue;
    const answered = new Set(list.slice(i + 1).filter((x) => x.role === 'tool').map((x) => x.tool_call_id));
    if (!m.tool_calls.every((c) => answered.has(c.id))) list = list.slice(0, i);
    break;
  }
  try { return JSON.parse(JSON.stringify(list)); } catch (e) { return []; }
}

function create(spec, needs) {
  const parent = spec.parent === 'main' ? null : agents.get(spec.parent);
  const id = parent ? parent.id + '.w' + (parent.wSeq = (parent.wSeq || 0) + 1) : 'm' + (++mSeq);
  const a = { ...blankAgent(), id, uid: crypto.randomUUID(), ...spec, needs, model: null, effort: spec.want.effort, level: spec.want.level };
  agents.set(id, a);
  if (parent) invalidateChecks(parent);
  return a;
}
const describe = (a) => {
  const o = { id: a.id, name: a.name };
  if (a.presetTitle) o.preset = a.presetTitle;
  if (a.status === 'queued') o.status = 'starts when ' + a.needs.map((id) => whoIs(id)).join(' and ') + (a.needs.length > 1 ? ' are' : ' is') + ' ready';
  else { o.status = a.status; if (a.model) o.model = a.model.provider + '/' + a.model.id + ' · ' + a.effort; }
  if (a.role === 'worker' && a.skills.length) o.skills = a.skills.join(', ');
  return o;
};

/* ---------- tools: subagents ---------- */
// The checks a result rests on: the agent's own, plus those of its workers.
function checksOf(a, byParent) {
  if (!isPending(a) && a._checks >= 0) return a._checks;
  const kids = byParent ? (byParent.get(a.id) || []) : childrenOf(a.id);
  let total = a.checks || 0;
  for (const c of kids) total += checksOf(c, byParent);
  if (!isPending(a) && !kids.some(isPending)) a._checks = total;
  return total;
}
const brief = (a, withReport) => {
  const o = { id: a.id, name: a.name };
  if (a.presetTitle) o.preset = a.presetTitle;
  if (a.model) o.model = (a.model.name || a.model.id) + ' · ' + a.effort;
  o.status = a.status;
  if (a.status === 'queued') o.waiting_for = a.needs.filter((id) => !readyFor(a, agents.get(id))).join(', ');
  else if (isWorking(a)) { o.step = a.activity || 'working'; o.seconds = seconds(a); }
  else o.took_seconds = seconds(a);
  const ws = childrenOf(a.id);
  if (ws.length) o.workers = ws.filter(isPending).length + ' at work / ' + ws.length;
  const list = harness.todosOf(a.id);
  if (list.length) o.list = list.filter((t) => t.status === 'completed').length + '/' + list.length + ' done';
  if (a.files.length) o.files = a.files.join(', ');
  if (a.decisions) o.decisions = a.decisions;
  if (!isPending(a)) {
    const c = checksOf(a);
    o.checks = c;
    // A report that says "done" without a single check having run is worth knowing about before it is built on.
    if (!c && a.files.length) o.unchecked = true;
  }
  if (withReport && !isPending(a)) {
    a.reported = true;
    if (a.status === 'failed') o.error = a.error;
    else if (a.report) o.report = a.report.length > 12000 ? a.report.slice(0, 12000) + '\n[…cut; subagent_result has the full report]' : a.report;
    else if (a.error) o.note = a.error;
  }
  return o;
};

/* ---------- keeping hands busy ---------- */
// A lead or manager that starts one agent, waits for it and only then starts the next turns a team into a queue. Zenith
// cannot know what a job still holds, but the brain's list can: items in the caller's own list that nothing waits for
// and nobody has are work that could be running. The caller is told when it spawns and again before it waits.
const paceOf = (caller) => { let p = pace.get(caller); if (!p) pace.set(caller, p = { singles: 0, key: '', told: 0, laneKey: '', lanes: 0 }); return p; };
function freeWork(caller) {
  if (!harness.brainOn()) return [];
  try { return tasks.freeFor(caller); } catch (e) { return []; }
}
const startHint = (caller, free) => 'Free to start now in [[' + free[0].file + ']], nobody has them: ' +
  free.slice(0, 6).map((i) => i.id + ' ' + oneLine(i.text, 80)).join('; ') + (free.length > 6 ? '; … ' + (free.length - 6) + ' more' : '') +
  '. What can run beside the others, start now: one ' + (caller === 'main' ? 'manager' : 'worker') + ' per piece, all in the same step, each told its items by number. What you do yourself, claim with brain_task.';
// Said once per set of free items (and at most IDLE_TOLD times): before a wait that would leave them unstarted.
function idleNote(caller) {
  const free = freeWork(caller);
  if (free.length) {
    const p = paceOf(caller);
    const key = free.map((i) => i.id).join(',');
    if (p.key !== key && p.told < IDLE_TOLD) {
      p.key = key; p.told++;
      return startHint(caller, free) + ' ' + pendingChildren(caller).length + ' at work now.';
    }
  }
  return laneNote(caller);
}

/* ---------- lanes: who works beside whom ---------- */
// A lane is a manager of the lead that is at work and builds; the coach that runs beside the team does not count. One lane at
// work, with the rest waiting for it or nothing else running, is a queue: slower than one agent that does it all. Zenith cannot
// know what a job still holds, but it knows when this happens, so the lead is told (once per state) to start the lanes that
// need nothing from the one that everybody waits for. A specialist that carries a whole job alone (preset `alone`) is left in
// peace unless others wait for it.
const SIDE_LANES = 'cleanup of code nobody is building, tests and docs written against the plan and its contract (the Cleanup Manager, preset tidy), ' +
  'tooling and scaffolding, research for the next stage, a review of the parts that are already finished, assets and data the builders will use';
function lanesOf(caller) {
  const mine = pendingChildren(caller);
  return { working: mine.filter((a) => isWorking(a) && !a.coach), waiting: mine.filter((a) => a.status === 'queued') };
}
function laneText(working, waiting) {
  const only = working[0];
  return 'Only ' + only.id + ' ' + label(only) + ' is at work' +
    (waiting.length ? ', and ' + waiting.map((a) => a.id + ' ' + label(a)).join(', ') + (waiting.length === 1 ? ' waits' : ' wait') + ' for it' : ' and nothing else runs') + ': a team that waits for one agent is a queue. ' +
    'Start now, in this step, the lanes that need nothing from it (subagent_spawn, one per lane, each with files of its own or read-only, and done_when checks): ' + SIDE_LANES + '. ';
}
// Said when the lead gave a side lane something to wait for: it started at once all the same.
const besideText = (names) => 'The needs given to ' + names.join(', ') + ' were ignored: a side lane starts at once and waits for nobody. To tidy what a manager has finished, start another one when that manager is done.';
function lonely(caller) {
  if (caller !== 'main') return null;
  const { working, waiting } = lanesOf(caller);
  if (working.length !== 1 || (working[0].alone && !waiting.length)) return null;
  return { working, waiting };
}
function laneNote(caller) {
  const l = lonely(caller);
  if (!l) return '';
  const p = paceOf(caller);
  const key = l.working[0].id + '|' + l.waiting.map((a) => a.id).join(',');
  if (p.laneKey === key || p.lanes >= IDLE_TOLD) return '';
  p.laneKey = key; p.lanes++;
  return laneText(l.working, l.waiting) + 'Say in a line which lanes you started, or that none fits (the job really is this one piece).';
}

const TOOLS = {
  async spawn(caller, args, signal, ctx, inherit) {
    if (agents.size >= MAX_AGENTS) return { error: 'The team is full (' + MAX_AGENTS + ' agents in this chat). Reuse a finished one with subagent_message.' };
    if (pendingChildren(caller).length >= MAX_PENDING) return { error: 'You already have ' + MAX_PENDING + ' at work or queued. Wait for some to finish first.' };
    const d = await draft(caller, args, null);
    if (d.error) return { error: 'Not started: ' + d.error };
    const needs = [];
    for (const r of d.spec.beside ? [] : d.rawNeeds) {
      const n = findIn([...agents.values()], r);
      if (!n) return { error: 'Not started: nobody on the team is called "' + r + '" (needs). On the team: ' + ([...agents.values()].map((x) => x.id + ' ' + label(x)).join(', ') || 'nobody yet') + '.' };
      if (n.id !== caller && !needs.includes(n.id)) needs.push(n.id);
    }
    const p = paceOf(caller);
    const alone = !pendingChildren(caller).length;       // nothing of this caller's is running next to the new one
    p.singles = alone ? p.singles + 1 : 0;
    const a = create(d.spec, needs);
    if (inherit) a.inherit = inherit;
    runlog.log('agent.create', { id: a.id, name: a.name, by: caller, preset: a.preset || undefined, needs: needs.length ? needs : undefined, fork: inherit ? inherit.length : undefined });
    // Brain mode: the manager's list gets the worker's line (or hands it the items it named), so the list is true from the start.
    let listed = null;
    if (harness.brainOn()) {
      try {
        if (caller === 'main') listsFor([a]);
        else { listed = tasks.forWorker(caller, { id: a.id, name: a.name, task: a.task, needs }); if (listed) a.taskFile = listed.name; }
      } catch (e) { listed = null; }
    }
    await release();
    const out = listed ? { ...describe(a), task_list: '[[' + listed.name + ']] ' + listed.ids.join(', ') } : describe(a);
    out.running = pendingChildren(caller).length;        // of this caller's agents, at work or queued
    const free = freeWork(caller);
    if (free.length) out.free = startHint(caller, free);
    else if (alone && p.singles >= 2) out.note = 'Nothing else of yours was running when this one started, so it runs beside nothing. If other pieces can start without its result, start them now in this step (one spawn per piece; needs: [...] for one that has to wait for another).';
    if (d.spec.beside && d.rawNeeds.length) out.note = (out.note ? out.note + ' ' : '') + besideText([d.spec.name]);
    return out;
  },

  // A fork: an agent that starts from the conversation of the one that asks (everything said and done so far), then does the task it is given. It has its own role and tools like any
  // other, and a model that does not keep its conversation here (a CLI holds its own) cannot hand one on.
  async fork(caller, args, signal, ctx) {
    const history = inheritable(ctx && typeof ctx.history === 'function' ? ctx.history() : null);
    if (!history.length) return { error: 'Nothing to hand on: this model keeps its conversation in its own program, or it has none yet. Start the agent with subagent_spawn and a full task instead.' };
    return TOOLS.spawn(caller, args, signal, ctx, history);
  },

  message(caller, args) {
    const a = resolve(caller, args.agent);
    if (a.error && !a.id) return a;              // not on the team; a stopped or failed agent is still reachable
    const text = typeof args.text === 'string' ? args.text.trim() : '';
    if (!text) return { error: 'The message is empty.' };
    const from = 'Message from ' + whoIs(caller) + ':\n' + text;
    step(caller, 'Message to ' + label(a));
    runlog.log('message', { from: caller, to: a.id, chars: text.length, resumed: !isPending(a) || undefined });
    mail(a.id, from);
    if (isWorking(a)) return { id: a.id, name: a.name, status: 'working', delivered: 'it reads this at its next step' };
    if (a.status === 'queued') return { id: a.id, name: a.name, status: 'queued', delivered: 'it reads this when it starts' };
    resume(a);
    return { id: a.id, name: a.name, status: 'working', delivered: 'it picked the work up again with your message' };
  },

  status(caller, args) {
    if (args.agent) { const a = resolve(caller, args.agent); return a.error ? a : brief(a, false); }
    const mine = [...agents.values()].filter((a) => isDescendant(a, caller));
    return { agents: mine.map((a) => brief(a, false)) };
  },

  // Returns as soon as there is something to act on: a report, a message, or the timeout.
  async wait(caller, args, signal) {
    let list;
    if (Array.isArray(args.agents) && args.agents.length) {
      list = [];
      for (const r of args.agents) { const a = resolve(caller, r); if (a.error) return a; list.push(a); }
    } else list = childrenOf(caller);
    const box = boxOf(caller);
    const unread = () => list.filter((a) => !isPending(a) && !a.reported);
    const open = () => list.filter(isPending);
    if (!open().length && !unread().length && !(box && box.length)) {
      const idle = idleNote(caller);
      return { all_finished: true, finished: [], note: 'Nobody is at work and there is no unread report.' + (idle ? ' ' + idle : '') };
    }
    // About to wait while work that could run is not started: say so first, once, instead of blocking.
    if (!unread().length && !urgent(box)) {
      const idle = idleNote(caller);
      if (idle) return { finished: [], at_work: open().map((a) => brief(a, false)), all_finished: false, note: 'Not waiting yet. ' + idle + ' Then call subagent_wait.' };
    }
    const self = agents.get(caller);
    if (open().length) step(caller, 'Waiting for ' + open().map(label).join(', '));
    if (self) setActivity(self, 'waiting');
    const secs = Math.min(WAIT_MAX, Math.max(5, Number(args.timeout) || WAIT_DEFAULT));
    if (!unread().length && !urgent(box)) await waitAny(open(), secs * 1000, box, signal);
    if (self && isWorking(self)) setActivity(self, 'thinking');
    const done = unread();
    const out = { finished: done.map((a) => brief(a, true)), at_work: open().map((a) => brief(a, false)), all_finished: !open().length };
    const got = take(caller);
    if (got.length) out.messages = got;
    // The last report is in: the lead holds the job's own checks against the reports before it answers the user.
    if (out.all_finished && done.length && caller === 'main') { const check = jobCheck(); if (check) out.goal_check = check; }
    // Only the lead and the managers wait for reports (a worker does not), and only they write the news: a report is the moment to update it.
    if (done.length) out.news = 'News: if these reports change what the user should see, update your news block now (news_post).';
    if (!out.all_finished) {
      out.note = (done.length ? 'Look at what came in' : got.length ? 'Deal with the messages' : 'Nobody has finished yet') +
        ', then call subagent_wait again for the ' + out.at_work.length + ' still to come.';
      // A report came in and little is left running: this is the moment to start what the report unlocks.
      const idle = done.length ? idleNote(caller) : '';
      if (idle) out.note += ' ' + idle;
      else if (done.length && out.at_work.length <= 1) out.note += ' Only ' + out.at_work.length + ' still at work: if a piece can start now without waiting for it, start it in this step.';
    }
    return out;
  },

  result(caller, args) {
    const a = resolve(caller, args.agent);
    if (a.error) return a;
    if (isPending(a)) return { id: a.id, name: a.name, status: a.status, note: 'Not finished yet; use subagent_wait.' };
    step(caller, 'Read the report of ' + label(a));
    a.reported = true;
    const o = { id: a.id, name: a.name, status: a.status };
    if (a.status === 'failed') o.error = a.error;
    o.report = (a.report || '').slice(0, 60000);
    return o;
  },

  stop(caller, args) {
    const a = resolve(caller, args.agent);
    if (a.error) return a;
    if (!isPending(a)) return { id: a.id, name: a.name, status: a.status, note: 'It was not running.' };
    stopAgent(a, typeof args.reason === 'string' ? args.reason.slice(0, 200) : '');
    a.reported = true;
    step(caller, 'Stopped ' + label(a));
    return { id: a.id, name: a.name, status: 'stopped' };
  },
};

/* ---------- tools: the kick-off ---------- */
// The plan and all managers of a job in one call. Those without needs start now; the others when their needs are ready.
async function teamStart(caller, args) {
  if (caller !== 'main') return { error: 'Only the lead kicks off the team.' };
  const plan = typeof args.plan === 'string' ? args.plan.trim() : '';
  if (!plan) return { error: 'Not started: give the plan (ten lines at most).' };
  const specs = Array.isArray(args.managers) ? args.managers.filter((m) => m && typeof m === 'object') : [];
  if (!specs.length) return { error: 'Not started: name the managers this job needs.' };
  if (specs.length > MAX_PENDING || agents.size + specs.length > MAX_AGENTS) return { error: 'Not started: at most ' + MAX_PENDING + ' managers at once. Start the ones that have real work.' };
  const taken = new Set(), drafts = [];
  for (const m of specs) {
    const d = await draft('main', m, taken);
    if (d.error) return { error: 'Not started (manager "' + oneLine(m.name || m.preset, 40) + '"): ' + d.error + ' Nothing was started; send the whole call again.' };
    drafts.push(d);
  }
  // needs: by the name given in this call, or by id or name of someone already on the team.
  const existing = [...agents.values()];
  const links = drafts.map((d, i) => {
    const mine = [], old = [];
    if (d.spec.beside) return { mine, old };          // a side lane starts at once, whatever it was given to wait for
    for (const r of d.rawNeeds) {
      const key = unquote(r);
      const j = drafts.findIndex((x, k) => k !== i && (x.rawName === key || x.spec.name.toLowerCase() === key || (x.spec.preset === key && drafts.filter((y) => y.spec.preset === key).length === 1)));
      if (j >= 0) { if (!mine.includes(j)) mine.push(j); continue; }
      const n = findIn(existing, r);
      if (n) { if (!old.includes(n.id)) old.push(n.id); continue; }
      return { error: 'manager "' + d.spec.name + '" needs "' + r + '", but no manager in this call or on the team has that name.' };
    }
    return { mine, old };
  });
  const broken = links.find((l) => l.error);
  if (broken) return { error: 'Not started: ' + broken.error + ' Nothing was started; send the whole call again.' };
  // A manager that tests comes last: without needs of its own it waits for everyone else in the call.
  drafts.forEach((d, i) => { if (d.spec.tests && !links[i].mine.length && !links[i].old.length) links[i].mine = drafts.map((x, k) => k).filter((k) => k !== i && !drafts[k].spec.tests); });
  // A preset can say what it normally builds on (after: ...). Where the lead named no needs, those managers of
  // this call are waited for, unless one of them is itself waiting for this manager.
  const reaches = (from, to, seen = new Set()) => from === to || (!seen.has(from) && Boolean(seen.add(from)) && links[from].mine.some((k) => reaches(k, to, seen)));
  drafts.forEach((d, i) => {
    if (links[i].mine.length || links[i].old.length || d.spec.tests || !d.spec.after.length) return;
    for (let k = 0; k < drafts.length; k++) if (k !== i && d.spec.after.includes(drafts[k].spec.preset) && !reaches(k, i)) links[i].mine.push(k);
  });
  // No circles.
  const state = new Array(drafts.length).fill(0);
  const circle = (i) => { if (state[i] === 1) return true; if (state[i] === 2) return false; state[i] = 1; const hit = links[i].mine.some(circle); state[i] = 2; return hit; };
  if (drafts.some((_, i) => circle(i))) return { error: 'Not started: the needs form a circle (two managers each wait for the other). Decide who goes first; nothing was started.' };

  team.plan = plan.slice(0, PLAN_MAX);
  // The goal and the checks of the whole job. A lead that leaves the goal out gets the user's request as the goal, and is told.
  const goalGiven = setGoal(args);
  const goalFallback = !goalGiven && !team.goal;
  if (goalFallback) team.goal = oneLine(mainRequest, 600);
  team.version++;
  const made = drafts.map((d) => create(d.spec, []));
  made.forEach((a, i) => { a.needs = [...links[i].mine.map((k) => made[k].id), ...links[i].old]; });
  for (const o of agents.values()) {
    if (!isWorking(o) || made.includes(o)) continue;
    mail(o.id, 'Note from Zenith: the lead wrote a new plan (blueprint v' + team.version + ').\n\n' + team.plan + (goalGiven ? '\n\n' + goalBlock() : ''), true);
    o.bpSeen = team.version;
  }
  step('main', 'Team of ' + made.length + ' · ' + made.map((a) => (a.presetTitle || a.name).replace(/ Manager$/, '')).join(', '));
  runlog.log('team.start', { blueprint: team.version, plan_chars: team.plan.length, managers: made.map((a) => ({ id: a.id, name: a.name, preset: a.preset, needs: a.needs })) });
  // Brain mode: the job's list and one list per manager exist before anyone starts, so every brief names its own.
  const job = listsFor(made);
  planNote('lead', plans.name() ? 'a new plan: started ' + made.map((a) => a.id + ' ' + label(a)).join(', ') : 'the first plan; started ' + made.map((a) => a.id + ' ' + label(a)).join(', '));
  await release();
  // One lane at work (and the rest waiting for it, or nothing else): say so now, while the lead can still start the others in its next step.
  const l = lonely('main');
  const ignored = drafts.filter((d) => d.spec.beside && d.rawNeeds.length).map((d) => d.spec.name);
  return {
    blueprint: 'v' + team.version, managers: made.map((a) => (a.taskFile ? { ...describe(a), task_list: '[[' + a.taskFile + ']]' } : describe(a))),
    ...(job ? { task_lists: 'Job list: [[' + job.master.name + ']]; each manager has its own list for workers (read with brain_tasks).' } : {}),
    note: 'Team at work. ' + (l ? laneText(l.working, l.waiting) + 'Then ' : 'Call ') + 'subagent_wait for incoming reports/messages; queued agents start by themselves. The user follows the job in the news column: post its first block with news_post now (the plan as steps, say), before you wait.' +
      (ignored.length ? ' ' + besideText(ignored) : '') +
      (goalFallback ? ' You gave no goal, so the user\'s request stands as the goal; set goal and success_when via blueprint_write.' : ''),
  };
}
// The goal and success_when of a call (team_start, blueprint_write). A goal replaces the old one together with its checks;
// checks alone replace the old checks. Returns true when a goal was given.
function setGoal(args) {
  const goal = oneLine(args.goal, 600);
  const success = lines(args.success_when).slice(0, 8).map((x) => x.slice(0, 300));
  if (goal) { team.goal = goal; team.success = success; return true; }
  if (success.length) team.success = success;
  return false;
}

/* ---------- tools: blueprint, board, messages ---------- */
function setShared(owner, list) {
  team.shared = team.shared.filter((s) => s.owner !== owner);
  for (const p of lines(list).slice(0, 40)) {
    const abs = norm(p);
    if (abs && !team.shared.some((s) => s.abs === abs)) team.shared.push({ path: shown(p).slice(0, 300), abs, owner });
  }
}
function tell(text) {
  let told = 0;
  for (const o of agents.values()) {
    if (!isWorking(o)) continue;
    mail(o.id, text, true);
    o.bpSeen = team.version; told++;
  }
  return told;
}
// A manager that sets the structure makes it part of the blueprint; the builders waiting for it start.
function publish(a, text, shared, note) {
  if (text) { team.structure = text.slice(0, STRUCTURE_MAX); team.structureBy = a.id; team.version++; }
  if (shared !== undefined) setShared(a.id, shared);
  const first = !a.published;
  a.published = true;
  if (text) planNote(a.id, note || (first ? 'published the structure' : 'updated the structure'));
  if (text) {
    const told = [...agents.values()].filter((o) => isWorking(o) && o.id !== a.id);
    for (const o of told) { mail(o.id, 'Note from Zenith: ' + a.id + ' ' + label(a) + ' ' + (first ? 'published' : 'updated') + ' the structure (blueprint v' + team.version + (note ? '; ' + note : '') + '). It is binding from now on.\n\n' + structureBlock(), true); o.bpSeen = team.version; }
    mail('main', 'Note from Zenith: ' + a.id + ' ' + label(a) + ' ' + (first ? 'published' : 'updated') + ' the structure (blueprint v' + team.version + ').', true);
    step('main', 'Structure · ' + label(a) + ' · blueprint v' + team.version);
  }
  runlog.log('structure', { by: a.id, version: team.version, chars: text ? text.length : 0, shared: team.shared.filter((s) => s.owner === a.id).map((s) => s.path), auto: !text || undefined });
  return release();
}
async function blueprintWrite(caller, args) {
  const text = typeof args.text === 'string' ? args.text.trim() : '';
  if (!text) return { error: 'The text is empty.' };
  const a = agents.get(caller);
  const root = harness.root();
  const missingOf = (owner) => (root ? team.shared.filter((s) => s.owner === owner && !fs.existsSync(path.resolve(root, s.path))).map((s) => s.path) : []);
  // In the brain the plan is a living note: a rewrite says what changed and why, so the team can follow the rethinking.
  if (talkOn() && team.version > 0 && !oneLine(args.note, 300) && (!a || a.published)) return { error: 'Say what changed and why in note (one line): it goes into the plan\'s change log in the brain, where the team follows the rethinking.' };
  if (a) {
    if (!a.architect) return { error: 'Only the lead and a manager that sets the structure write the blueprint. ' + (talkOn() ? 'To change the plan, say what should change in the thread "Plan" (brain_talk, to the lead).' : 'Post what you fixed with board_post.') };
    const queued = [...agents.values()].filter((o) => o.status === 'queued' && o.needs.includes(a.id) && !o.tests);
    await publish(a, text, Array.isArray(args.shared) ? args.shared : undefined, oneLine(args.note, 300));
    const missing = missingOf(a.id);
    return 'Published as part of blueprint v' + team.version + '. ' + (queued.length ? 'Started: ' + queued.map((o) => o.id + ' ' + label(o)).join(', ') + '. Zenith brings you each one\'s report when it has finished.' : 'Everyone working was sent it.') +
      (missing.length ? ' These shared files do not exist yet: ' + missing.join(', ') + '. Write them now; the builders read them.' : '');
  }
  team.plan = text.slice(0, PLAN_MAX);
  const goalGiven = setGoal(args);
  team.version++;
  if (Array.isArray(args.shared)) setShared('main', args.shared);
  const note = oneLine(args.note, 300);
  planNote('lead', note || 'the plan was written');
  const told = tell('Note from Zenith: the lead updated the plan (blueprint v' + team.version + (note ? '; ' + note : '') + '). It replaces the earlier one.\n\n' + team.plan + (goalGiven ? '\n\n' + goalBlock() : ''));
  step('main', 'Blueprint v' + team.version);
  runlog.log('blueprint', { version: team.version, chars: team.plan.length, told });
  const missing = missingOf('main');
  return 'Blueprint v' + team.version + ' saved. ' + (told ? told + ' working agent(s) were sent the update.' : 'Every agent you start gets it word for word.') +
    (missing.length ? ' These shared files do not exist yet: ' + missing.join(', ') + '.' : '');
}

// The board_post tool: the tool dispatcher passes an abort signal as a third argument, so the tool takes two.
function boardPost(caller, args) { return postFact(caller, args, null); }
// skip: agents that were told by other means (a decision made in a thread reaches those it was addressed to in the talk mail).
function postFact(caller, args, skip) {
  const text = typeof args.text === 'string' ? args.text.trim() : '';
  if (!text) return { error: 'The post is empty.' };
  // The same fact posted twice (a retry, or two agents finding the same thing) is one post.
  const same = boardCurrent().find((p) => boardNorm(p.text) === boardNorm(text));
  if (same) return { n: same.n, duplicate: true, note: 'Already on the board as #' + same.n + '; everyone working has it. Nothing new was posted.' };
  const key = oneLine(args.key, 60).toLowerCase();
  const evidence = lines(args.evidence).slice(0, 6).map((x) => shown(x).slice(0, 200));
  const n = ++team.posts;
  const replaces = [];
  // A key names one slot (a position, a size, a signature, a data shape): a new value replaces the old.
  if (key) for (const p of boardCurrent()) if (p.key === key) replaces.push(p);
  const explicit = Number(args.supersedes);
  if (Number.isInteger(explicit) && explicit > 0) {
    const p = team.board.find((x) => x.n === explicit);
    if (p && !p.supersededBy && !replaces.includes(p)) replaces.push(p);
  }
  const p = { n, from: caller, who: whoIs(caller), topic: oneLine(args.topic, 40), key, evidence, text: text.slice(0, POST_MAX), at: Date.now(), supersededBy: 0 };
  for (const old of replaces) old.supersededBy = n;
  team.board.push(p);
  if (team.board.length > BOARD_MAX) team.board.shift();
  const tail = replaces.length ? '\nThis replaces #' + replaces.map((x) => x.n).join(', #') + ': build on this value from now on.' : '';
  const line = 'Board ' + postLine(p) + tail;
  for (const o of agents.values()) {
    if (!isWorking(o) || o.id === caller) continue;
    if (!(skip && skip.has(o.id))) mail(o.id, line, true);
    o.boardSeen = p.n;
  }
  // Whoever posted the value that was just replaced has to know it is no longer current.
  for (const old of replaces) {
    if (old.from === caller || old.from === 'main') continue;
    if (isWorking(agents.get(old.from))) mail(old.from, 'Note from Zenith: ' + whoIs(caller) + ' replaced the fact you posted as #' + old.n + ' with #' + p.n + '. Do not build on the old value any more; read the new one.\n' + postLine(p));
  }
  const a = agents.get(caller);
  if (a) { a.boardSeen = p.n; if (!(skip && skip.has('main'))) mail('main', line, true); setActivity(a, 'Posted to the board'); }
  if (!skip) step('main', 'Board · ' + (a ? label(a) + ': ' : '') + oneLine(p.text, 90));
  runlog.log('board', { n: p.n, from: caller, key: key || undefined, topic: p.topic || undefined, replaces: replaces.length ? replaces.map((x) => x.n) : undefined, text: oneLine(p.text, 400) });
  return 'Posted as #' + p.n + '.' + (replaces.length ? ' It replaces #' + replaces.map((x) => x.n).join(', #') + '; everyone working was told.' : ' Everyone working sees it at their next step; those who start later find it in their brief.');
}

function boardRead() {
  const mates = [...agents.values()].filter((o) => isPending(o) || o.status === 'done').map(teamLine);
  const history = team.board.length
    ? '# Board\n' + team.board.map((p) => postLine(p) + (p.supersededBy ? ' (replaced by #' + p.supersededBy + ')' : '')).join('\n')
    : '# Board\n(nothing posted yet)';
  return [
    blueprintBlock() || 'There is no blueprint yet.',
    mates.length ? '# The team\n' + mates.join('\n') : '',
    history,
  ].filter(Boolean).join('\n\n');
}

// An agent writes to its teammates or upward without stopping its work.
function teamMessage(caller, args) {
  const a = agents.get(caller);
  if (!a) return { error: 'The lead writes to its managers with subagent_message.' };
  const text = typeof args.text === 'string' ? args.text.trim() : '';
  if (!text) return { error: 'The message is empty.' };
  const to = unquote(args.to);
  const head = 'Message from ' + a.id + ' ' + label(a) + (a.presetTitle ? ' (' + a.presetTitle + ')' : '');
  const others = [...agents.values()].filter((x) => x.id !== a.id);
  let targets, toAll = false, back = null;
  if (!to || to === 'boss' || to === 'parent' || to === 'manager') targets = [a.parent];
  else if (/^(the )?(lead|main)$/.test(to)) targets = ['main'];
  else if (/^(all|team|everyone)$/.test(to)) { toAll = true; targets = ['main', ...others.filter(isWorking).map((o) => o.id)]; }
  else {
    const o = findIn(others, to);
    if (!o) return { error: 'No teammate "' + args.to + '". On the team: ' + (others.map((x) => x.id + ' ' + label(x)).join(', ') || 'nobody else') + '; or "lead".' };
    if (!isPending(o)) {
      if (!a.reopen) return { error: o.id + ' ' + label(o) + ' has finished and no longer reads messages. Its files are final; if something in them has to change, tell the lead (to: "lead").' };
      if (o.reopens >= MAX_REOPENS) return { error: o.id + ' ' + label(o) + ' has been sent back ' + MAX_REOPENS + ' times already. Do not send it back again: fix what is small yourself and report what is still open.' };
      o.reopens++;
      back = o;
    }
    targets = [o.id];
  }
  for (const t of targets) mail(t, head + (toAll ? ' to everyone' : '') + ':\n' + text);
  if (back) {
    a.awaiting.add(back.id);
    back.reopenedBy = a.id;
    step('main', label(a) + ' sent work back to ' + label(back));
    resume(back);
  } else if (a.reopen && targets.length === 1 && targets[0] !== 'main' && isWorking(agents.get(targets[0])) && agents.get(targets[0]).parent !== a.id && a.tests) {
    a.awaiting.add(targets[0]);              // a tester waits for the answer of whoever it wrote to
    agents.get(targets[0]).reopenedBy = a.id;
  }
  if (targets.includes('main')) step('main', 'Message from ' + label(a));
  setActivity(a, 'Message to ' + (toAll ? 'the team' : targets[0] === 'main' ? 'the lead' : label(agents.get(targets[0]))));
  runlog.log('message', { from: a.id, to: toAll ? 'all' : targets[0], chars: text.length, reopened: back ? true : undefined });
  return { delivered: true, to: toAll ? 'everyone working, and the lead' : whoIs(targets[0]),
    note: back ? 'It had finished and is back at work on this. Zenith tells you when it is done; check its fix then.' : 'Keep working on what you can; an answer arrives as a message.' };
}

// An agent waits for a teammate whose result it cannot go on without. Costs nothing while it waits, and is
// what agents otherwise imitate badly with sleep loops in the shell.
async function teamWait(caller, args, signal) {
  const a = agents.get(caller);
  if (!a) return { error: 'The lead waits for its managers with subagent_wait.' };
  const others = [...agents.values()].filter((x) => x.id !== a.id);
  const o = findIn(others, args.for);
  if (!o) return { error: 'No teammate "' + args.for + '". On the team: ' + (others.map((x) => x.id + ' ' + label(x)).join(', ') || 'nobody else') + '.' };
  if (o.parent === a.id) return { error: o.id + ' is your own worker: use subagent_wait.' };
  if (o.waitingFor === a.id || (isPending(o) && o.needs.includes(a.id) && !readyFor(o, a))) return { error: o.id + ' ' + label(o) + ' is itself waiting for you. Finish what it needs first, or settle it with ' + say() + '.' };
  if (isPending(o)) {
    const secs = Math.min(900, Math.max(5, Number(args.timeout) || 300));
    const was = a.activity;
    setActivity(a, 'Waiting for ' + label(o));
    a.waitingFor = o.id;
    await waitFor([o], secs * 1000, a.inbox, signal);
    a.waitingFor = '';
    if (isWorking(a)) setActivity(a, was || 'thinking');
  }
  if (isPending(o)) return { id: o.id, name: o.name, status: o.status, note: urgent(a.inbox) ? 'A message for you came in; read it, then wait again if you still need to.' : 'Not finished yet. Go on with what you can, or wait again.' };
  const out = { id: o.id, name: o.name, status: o.status };
  if (o.presetTitle) out.preset = o.presetTitle;
  if (o.status === 'failed') out.error = o.error;
  else out.report = oneOrCut(o.report, HANDOVER_MAX) || '(no report)';
  if (o.files.length) out.files = o.files.join(', ');
  out.checks = checksOf(o);
  return out;
}

/* ---------- the news column (news.cjs) ---------- */
// The lead and the managers write blocks (news_post); the window shows them where the agent tree used to be. Zenith itself keeps
// the block of the whole job: the donut is the weighted progress of the lead's managers, one bar per manager, and nobody can post
// those numbers. A manager with workers is as far as its workers are (never full until it has finished itself, it still
// assembles); one without is as far as its todo list says, and a bar with nothing to measure stays at nothing and moves.
function newsPost(caller, args) {
  const a = agents.get(caller);
  // the lead and every manager write the news; a worker reports to its manager, who turns the report into a block
  if (a && a.role !== 'manager') return { error: 'Only the lead and the managers write news: report to your manager, who posts it.' };
  const r = news.post(caller === 'main' ? 'main' : caller, a ? a.name : 'Lead', args || {});
  if (r.error) return { error: r.error };
  runlog.log('news', { by: caller, key: r.key || r.removed, template: r.template, created: r.created, count: r.count, from: r.bound || undefined });
  if (r.removed) return 'Removed "' + r.removed + '". ' + r.count + ' of ' + news.MAX_ITEMS + ' blocks in the column.';
  const src = String((args && args.from) || '').slice(0, 80);
  return (r.created ? 'Posted' : 'Updated') + ' "' + r.key + '" (' + r.template + '). ' + r.count + ' of ' + r.cap + ' blocks in the column.' +
    (r.bound ? (r.waiting ? ' Connected to ' + src + ': it shows as soon as there is something to show.' : ' Live: it follows ' + src + ' by itself, do not repost it.') : '') +
    (r.dropped ? ' Your oldest block "' + r.dropped + '" was replaced to make room; update a block you have instead of starting a new one.' : '') +
    ' Yours: ' + r.mine.join(', ') + '.' +
    (r.crowded ? ' The column is nearly full: drop (drop: true) what is outdated or done with before you add more.' : '');
}
// Who is still at work (the news of a finished agent is cleared after a while), and what the live sources "workers" and "files" hold.
const workerOf = (w) => {
  const state = w.status === 'done' ? 'done' : w.status === 'failed' || w.status === 'stopped' ? 'failed' : w.status === 'queued' ? 'queued' : 'working';
  let value = state === 'done' ? 1 : 0;
  if (state === 'working') { const list = harness.todosOf(w.id); if (list.length) value = Math.min(0.9, list.filter((t) => t.status === 'completed').length / list.length); }
  return { label: w.name, value, state, note: '' };
};
function newsSource(kind, by) {
  if (kind === 'workers') {
    const ws = [...agents.values()].filter((o) => o.role === 'worker' && (by === 'main' || o.parent === by));
    return ws.sort((a, b) => Number(isPending(b)) - Number(isPending(a))).slice(0, 6).map(workerOf);
  }
  if (kind === 'files') {
    const all = by === 'main' ? leadWrote.slice() : [];
    for (const o of agents.values()) if (by === 'main' || o.id === by || isDescendant(o, by)) all.push(...(o.wrote || []));
    const latest = new Map();
    for (const [p, t] of all.sort((x, y) => x[1] - y[1])) latest.set(p, t);
    return [...latest.keys()].slice(-5).reverse();
  }
  return null;
}
news.configure({
  alive: (by) => { if (by === 'main') return Boolean(mainSink) || pendingChildren('main').length > 0; const a = agents.get(by); return Boolean(a && isPending(a)); },
  source: newsSource,
});
function partValue(m, kids) {
  if (m.status === 'done') return 1;
  const done = kids.filter((k) => k.status === 'done').length;
  if (m.status === 'failed' || m.status === 'stopped') return kids.length ? done / kids.length : 0;
  if (m.status === 'queued') return 0;
  if (kids.length) return Math.min(0.95, kids.filter((k) => !isPending(k)).length / kids.length);
  const list = harness.todosOf(m.id);
  return list.length ? Math.min(0.9, list.filter((t) => t.status === 'completed').length / list.length) : 0;
}
function liveJob() {
  const mgrs = [...agents.values()].filter((a) => a.parent === 'main' && a.role === 'manager' && !a.coach);
  if (!mgrs.length) return null;
  let sum = 0, weight = 0, finished = 0, failed = 0;
  const bars = [];
  for (const m of mgrs) {
    const kids = childrenOf(m.id);
    const v = partValue(m, kids), w = Math.max(1, kids.length);
    sum += v * w; weight += w;
    const state = m.status === 'done' ? 'done' : m.status === 'failed' || m.status === 'stopped' ? 'failed' : m.status === 'queued' ? 'queued' : 'working';
    if (state === 'done') finished++; else if (state === 'failed') failed++;
    if (bars.length < 6) bars.push({ label: m.name, value: v, state, note: kids.length ? kids.filter((k) => !isPending(k)).length + '/' + kids.length : '' });
  }
  const text = finished === mgrs.length ? 'Everything is finished' : finished + ' of ' + mgrs.length + ' parts finished' + (failed ? ', ' + failed + ' failed' : '');
  return { value: weight ? sum / weight : 0, title: oneLine(team.goal, 64) || 'The whole task', text, bars };
}

const TEAM_TOOLS = { team_start: teamStart, blueprint_write: blueprintWrite, board_post: boardPost, board_read: boardRead, team_message: teamMessage, team_wait: teamWait, brain_talk: brainTalk, brain_talks: brainTalks, decision_grant: decisionGrant, team_skills: teamSkills, skill_give: skillGive, news_post: newsPost };

// The coach (a preset with coach: true) sees what every agent of the team works by, and hands skills to agents that are already at work.
const stateWord = (o) => (o.status === 'queued' ? 'queued' : isWorking(o) ? 'working' + (o.activity ? ': ' + oneLine(o.activity, 70) : '') : o.status);
function teamSkills(caller) {
  const rows = [...agents.values()].filter((o) => o.id !== caller && o.status !== 'failed' && o.status !== 'stopped');
  if (!rows.length) return 'Nobody else is on the team yet. Look again after a short wait.';
  return 'The team (id, name, role, state · skills · model · task). skill_get lists the skills you can give.\n' + rows.map((o) =>
    '- ' + o.id + ' ' + label(o) + ', ' + (o.presetTitle || (o.role === 'worker' ? 'worker of ' + o.parent : 'manager')) + ' · ' + stateWord(o) + ' · skills: ' + (o.skills.length ? o.skills.join(', ') : 'none') +
    (o.model ? ' · ' + (o.model.name || o.model.id) + (o.effort ? ' ' + o.effort : '') : '') + ' · ' + oneLine(o.task, 220)).join('\n');
}
function skillGive(caller, args) {
  const me = agents.get(caller);
  if (!me || !me.coach) return { error: 'Only the Efficiency and Quality Manager hands skills to other agents.' };
  const o = findIn([...agents.values()].filter((x) => x.id !== caller), args.agent);
  if (!o) return { error: 'No agent "' + String(args.agent || '') + '". team_skills lists them with their ids.' };
  const id = library.known([args.skill])[0];
  if (!id) return { error: 'Unknown skill "' + String(args.skill || '') + '". skill_get lists them; a skill you found is saved with skill_save first.' };
  if (!isPending(o)) return { error: o.id + ' ' + label(o) + ' has finished (' + o.status + '): a skill changes nothing now.' };
  const k = library.skill(id);
  const pass = args.pass_on === true && o.role === 'manager' && o.delegate;
  const had = o.skills.includes(id);
  if (had && !(pass && !o.passSkills.includes(id))) return o.id + ' ' + label(o) + ' already works by ' + id + '.';
  if (!had) o.skills = [...o.skills, id];
  if (pass && !o.passSkills.includes(id)) o.passSkills = [...o.passSkills, id];
  const why = oneLine(args.why, 300);
  // A running agent reads the skill at its next step (it never wakes one that is waiting); one that has not started has it from its first.
  if (!had && isWorking(o)) {
    mail(o.id, 'Note from Zenith: ' + whoIs(caller) + ' gives you a skill for your task: “' + k.title + '” (' + k.id + ')' + (why ? ': ' + why : '') +
      '.\nWork by it from now on; it adds to your skills and replaces none.' + (pass ? ' It is also in the set you pass to the workers you start from now on.' : '') + '\n\n' + tw(k.body), true);
  }
  setActivity(me, 'Gave ' + k.id + ' to ' + o.id);
  runlog.log('skill.give', { by: caller, to: o.id, skill: k.id, why: why || undefined, state: o.status });
  return 'Gave ' + k.id + ' to ' + o.id + ' ' + label(o) + (isWorking(o) ? ': it reads it at its next step.' : ': it has it from its first step.') + (pass ? ' Its workers get it too from now on.' : '');
}

// The lead and managers decide who gets the decision model: work that is many small bounded judgements
// wants one; building and writing do not. A grant changes the agent's tool list from its next step.
function decisionGrant(caller, args) {
  if (!decision.available()) return { error: 'No decision model is connected (Settings > Model Providers).' };
  if (roleOf(caller) === 'worker') return { error: 'Only the lead and managers hand out the decision model.' };
  if (typeof args.use !== 'boolean') return { error: 'Say use: true or false.' };
  const a = resolve(caller, args.agent);
  if (a && a.error) return a;
  a.decision = args.use;
  return args.use
    ? 'decision_ask is on for ' + a.id + ' ' + label(a) + ' from its next step.'
    : 'decision_ask is off for ' + a.id + ' ' + label(a) + '.';
}

// Building is not the lead's job: when it starts writing a sizeable new file before any manager exists, the
// write is held back once with a reminder. Sent again, it goes through (a job that small needs no team).
async function leadWriteCheck(args) {
  if (mainOpts.solo || lead.held || mainOpts.plan || childrenOf('main').length) return null;
  const root = harness.root();
  if (!root || typeof args.path !== 'string' || args.append === true) return null;
  let exists = false;
  try { await fs.promises.access(path.resolve(root, args.path)); exists = true; } catch (e) {}
  if (exists) return null;
  const text = typeof args.content === 'string' ? args.content : '';
  const n = text.split('\n').length;
  if (n <= LEAD_LINES && text.length <= LEAD_CHARS) return null;
  if (!(await catalog.roster()).length) return null;
  lead.held = true;
  return { error: 'Not written: this is building, and you are the lead. Start the team with team_start (plan + managers) instead. If this single file is the whole job, retry write to proceed.' };
}

// What Zenith adds to a tool result: the notes of a long run, and for a CLI agent (which cannot be given a
// message between two steps) the mail that came in meanwhile.
function withNotes(caller, a, name, result, extra) {
  const notes = Array.isArray(extra) ? extra.slice() : [];
  if (a) {
    if (a.calls === SOFT_CALLS) notes.push('Note from Zenith: ' + SOFT_CALLS + ' tool calls used. Finish essential Done-when items now, then report what is done and what remains.');
    if (!a.timeNoted && name !== 'subagent_wait' && name !== 'team_wait' && Date.now() - a.runAt > Math.max(3, a.minutes * 1.5) * 60000 && !waitingOn(a).length && !a.waitingFor) {
      a.timeNoted = true;
      notes.push('Note from Zenith: ' + Math.round((Date.now() - a.runAt) / 60000) + 'm elapsed (budget ~' + a.minutes + 'm); others are waiting. Finish essentials and report what remains.');
    }
  }
  // Opening the page again and again is the commonest way to lose minutes.
  if (a && (name === 'page_check' || name === 'page_audit') && ++a.looks % 10 === 0) {
    notes.push('Note from Zenith: ' + a.looks + ' page opens; others are waiting. Fix what is certain, report open items, and finish (page_audit checks all views at once).');
  }
  if (viaCli(caller) && name !== 'subagent_wait') notes.push(...take(caller));
  if (!notes.length) return result;
  if (typeof result === 'string') return result + '\n\n[Read before you continue]\n' + notes.join('\n\n');
  return { ...(result && typeof result === 'object' ? result : { result }), read_before_you_continue: notes };
}

function argsSig(v, budget = 500) {
  if (v == null || typeof v !== 'object') {
    const s = typeof v === 'string' && v.length > 1000 ? v.slice(0, 200) + '…#' + v.length : v;
    return String(JSON.stringify(s)).slice(0, budget);
  }
  if (Array.isArray(v)) {
    let out = '[';
    for (let i = 0; i < v.length && out.length < budget; i++) out += (i ? ',' : '') + argsSig(v[i], budget - out.length);
    return (out + ']').slice(0, budget);
  }
  const keys = Object.keys(v);
  let out = '{';
  for (let i = 0; i < keys.length && out.length < budget; i++) {
    const k = keys[i];
    if (v[k] === undefined) continue;
    out += (out.length > 1 ? ',' : '') + JSON.stringify(k) + ':' + argsSig(v[k], budget - out.length);
  }
  return (out + '}').slice(0, budget);
}

// The steps a call ticks off as completed that were not before: todo_write with items now "completed", brain_task "done" with the ids it names.
function stepsCompletedBy(caller, name, args) {
  if (name === 'todo_write' && Array.isArray(args.todos)) {
    const before = new Set(harness.todosOf(caller).filter((t) => t.status === 'completed').map((t) => String(t.content).trim()));
    return args.todos.filter((t) => t && t.status === 'completed' && typeof t.content === 'string' && t.content.trim() && !before.has(t.content.trim()))
      .slice(0, 20).map((t, i) => ({ id: 'todo-' + (i + 1), subject: t.content.trim().slice(0, 200), detail: '' }));
  }
  if (name === 'brain_task' && args.action === 'done') {
    const result = typeof args.result === 'string' ? args.result : '';
    return lines(args.ids).slice(0, 20).map((id) => ({ id, subject: id + (result ? ': ' + oneLine(result, 120) : ''), detail: result }));
  }
  return [];
}

// What a call writes, if anything: the file tools (a patch may touch several files), and a download into the workspace.
const writesOf = (name, args) => (name === 'write' || name === 'edit' ? [{ path: args.path }] : name === 'web_fetch' ? [{ path: args.save_as }] : name === 'apply_patch' ? patchFiles(args.patch) : [])
  .filter((w) => typeof w.path === 'string' && w.path);
// The first write of a call that something holds back (a file of a teammate, a shared file, a lead writing what a worker should): its answer, or null.
async function heldWrite(caller, name, args, writes) {
  for (const w of writes) {
    // One agent doing the whole job owns every file: no teammate holds it, and building is its job.
    const held = mainOpts.solo ? null : (sharedCheck(caller, w.path) || ownershipCheck(caller, w.path)
      || (caller === 'main' && (name === 'write' || w.content !== undefined) ? await leadWriteCheck(name === 'write' ? args : { path: w.path, content: w.content }) : null));
    if (held) return held;
  }
  return null;
}

// Plugin agent hooks get the same read-only tools through the API and the CLI bridge.
const hookTools = () => harness.defsFor('main', { plan: true }).filter((def) => def.name !== 'todo_write');
hooks.setAsk(async (text, { tools, signal }) => {
  if (!mainModel) return '';
  return engine.turn({
    model: mainModel, sys: tools ? P.HOOK_AGENT : P.HOOK_PROMPT, messages: [{ role: 'user', content: text }], caller: 'hook', session: 'hook-' + Date.now().toString(36), signal, tools: tools ? hookTools() : null, priority: 900,
    callTool: (toolName, toolArgs, sig) => (tools ? call('hook', toolName, toolArgs, sig) : { error: 'No tools are available for this hook.' }),
  });
});

// Every tool call of every agent lands here: the team tools run in the swarm, the rest in the harness.
async function call(caller, name, args, signal, ctx) {
  // A model that looks at a picture for another one (vision.cjs describe) may use view_image and nothing else.
  if (isDescriber(caller)) return name === 'view_image' ? harness.call(caller, name, args, signal) : { error: 'The tool ' + name + ' is not available here.' };
  if (caller === 'hook') return hookTools().some((def) => def.name === name)
    ? harness.call(caller, name, args, signal || mainSignal)
    : { error: 'The tool ' + name + ' is not available here.' };
  const role = roleOf(caller);
  if (!role) return { error: 'Unknown agent.' };
  name = String(name || '');
  args = args && typeof args === 'object' ? args : {};
  if (!toolsEntry(caller).names.has(name)) return { error: 'The tool ' + name + ' is not available here.' };
  const a = agents.get(caller);
  if (name === 'decision_ask') {
    if (a) a.decisions = (a.decisions || 0) + 1; else decisionCalls.main++;
  }
  if (a && ++a.calls > HARD_CALLS) return { error: 'Step budget exhausted. Stop calling tools and write your final report now (done, remaining, changed files).' };
  if (!signal) signal = caller === 'main' ? mainSignal : a && a.abort && a.abort.signal;
  let result;
  const hookNotes = [];                      // what plugin hooks told the agent about this call
  const began = Date.now();
  const m = /^subagent_(\w+)$/.exec(name);
  if (m) {
    const fn = Object.prototype.hasOwnProperty.call(TOOLS, m[1]) ? TOOLS[m[1]] : null;
    if (!fn) return { error: 'Unknown subagent tool.' };
    try { result = await fn(caller, args, signal, ctx || {}); } catch (e) { result = { error: (e && e.message) || 'The tool failed.' }; }
  } else if (Object.prototype.hasOwnProperty.call(TEAM_TOOLS, name)) {
    try { result = await TEAM_TOOLS[name](caller, args, signal); } catch (e) { result = { error: (e && e.message) || 'The tool failed.' }; }
  } else {
    let writes = writesOf(name, args);
    // Who holds what: a refused write is the answer to the call. (Again for a call that a hook rewrote.)
    let held = await heldWrite(caller, name, args, writes);
    if (held) return held;
    // Commands that plugins run before a tool (and after it, below): one may refuse the call, with a reason that the agent reads, or change it.
    const hooked = hooks.any();
    if (hooked) {
      const before = await hooks.pre(caller, name, args, { root: harness.root(), signal, session: 'zenith-' + caller });
      if (before.deny) return { error: 'A plugin hook stopped this call: ' + before.deny };
      if (before.context) hookNotes.push('Note from a plugin hook: ' + before.context);
      if (before.args) {
        args = before.args;
        writes = writesOf(name, args);
        held = await heldWrite(caller, name, args, writes);
        if (held) return held;
      }
      // A step that is ticked off as completed: the hooks may refuse it, and then the list stays as it was.
      if (hooks.has('TaskCompleted')) {
        for (const t of stepsCompletedBy(caller, name, args)) {
          const verdict = await hooks.taskCompleted(a || { id: 'main', name: mainOpts.solo ? 'the agent' : 'the lead' }, t, { root: harness.root(), signal, session: 'zenith-' + caller });
          if (verdict.block) return { error: 'A plugin hook does not accept "' + t.subject + '" as completed yet: ' + verdict.block.replace(/[s.!?]+$/, '') + '. Do what it asks, then tick it off again.' };
          if (verdict.context) hookNotes.push('Note from a plugin hook: ' + verdict.context);
        }
      }
    }
    const what = harness.describe(name, args);
    if (what) { if (caller === 'main') step('main', what); else setActivity(a, what); }
    result = await harness.call(caller, name, args, signal);
    const ok = !(result && typeof result === 'object' && result.error);
    if (!ok && hooked) {
      const failed = await hooks.failure(caller, name, args, result.error, { root: harness.root(), signal, session: 'zenith-' + caller });
      if (failed.context) hookNotes.push('Note from a plugin hook: ' + failed.context);
    }
    if (ok && hooked) {
      const after = await hooks.post(caller, name, args, result, { root: harness.root(), signal, session: 'zenith-' + caller });
      if (after.output !== undefined) result = after.output;         // a hook replaced what the MCP server returned
      if (after.feedback) hookNotes.push('A plugin hook has this to say about what you just did: ' + after.feedback);
      if (after.context) hookNotes.push('Note from a plugin hook: ' + after.context);
    }
    if (ok && name === 'read') noteRead(caller, args.path);
    if (ok) for (const w of writes) noteWrite(caller, w.path);
    if (ok && name === 'skill_save') skillRev++;
    if (ok && (name === 'todo_write' || name === 'brain_task' || name === 'brain_task_plan')) todoRev++;
  }
  // One line per tool call in the run log: who spent how long on what.
  runlog.log('tool', { by: caller, name, ms: Date.now() - began, path: typeof args.path === 'string' ? shown(args.path).slice(0, 200) : undefined, failed: result && typeof result === 'object' && result.error ? oneLine(result.error, 160) : undefined });
  const extra = [...hookNotes];
  const ok = !(result && typeof result === 'object' && result.error);
  if (ok && a && CHECK_TOOLS.has(name)) { a.checks++; invalidateChecks(a); }
  // Repeating the identical call is the commonest way an agent burns its minutes: the same file, the
  // same command, the same answer. Zenith says it plainly instead of watching it for ten more steps.
  const sigs = a ? a.sigs : caller === 'main' && mainOpts.solo && !mainOpts.plan && name !== 'job_output' ? lead.sigs : null;
  if (sigs) {
    const sig = name + ' ' + argsSig(args);
    const n = (sigs.get(sig) || 0) + 1;
    sigs.set(sig, n);
    if (sigs.size > 40) sigs.delete(sigs.keys().next().value);
    if (n === 3 || n === 5) {
      if (a) a.loops++;
      extra.push('Note from Zenith: ' + (n === 3 ? 'third' : 'fifth') + ' time you have made exactly this call (' + name + '). If the result is unchanged, try a different diagnostic or approach before repeating it.');
    }
  }
  return withNotes(caller, a, name, result, extra);
}

engine.setTools((caller) => (roleOf(caller) ? toolsOf(caller) : caller === 'hook' ? hookTools() : isDescriber(caller) ? [imageTool] : []), call);

// For the lead at the start of a turn that does not remember the earlier ones.
function stateNote() {
  const list = childrenOf('main');
  if (!list.length && !team.version) return '';
  const parts = [];
  if (team.version) parts.push('blueprint v' + team.version);
  if (list.length) parts.push('managers ' + list.map((a) => a.id + ' ' + label(a) + (a.presetTitle ? ', ' + a.presetTitle : '') + ' (' + a.status + (a.files.length ? '; ' + a.files.join(', ') : '') + ')').join('; '));
  if (team.board.length) parts.push(team.board.length + ' board post(s)');
  return 'Team state from earlier in this chat: ' + parts.join('; ') + '. ' + (talkOn() ? 'brain_talks shows the blueprint, what is decided and the threads.' : 'board_read shows the blueprint and the board.') +
    ' A change to something a manager built goes to that manager with subagent_message: it picks its part up again and still knows what it did.';
}

module.exports = {
  call,
  parallel: looksOnly,
  loadOf,
  toolsOf,
  stateNote,
  teamSnapshot,
  exportAgents,
  exportTeam,
  restoreAgents,
  teamSignature,
  begin(model, sink, opts, signal, request) {
    mainModel = model; mainSink = sink || null; mainOpts = opts || {}; mainSignal = signal || null;
    mainRequest = typeof request === 'string' ? request.trim().slice(0, 8000) : '';
    lead.held = false;
    lead.sigs.clear();
    runlog.log('turn.begin', { model: model ? model.provider + '/' + model.id : '', request: oneLine(mainRequest, 300) });
  },
  end() { mainSink = null; mainSignal = null; runlog.log('turn.end', { agents: agents.size, at_work: [...agents.values()].filter(isPending).length }); },
  // The lead's managers that are at work or still to start.
  runningChildren: pendingChildren,
  childrenOf,
  // Until every manager of the lead has ended, or a message for the lead came in, or a burst of finishes
  // has gone quiet (so five reports arriving together cost one wake-up instead of five).
  waitForTeam: (ms, signal, quiet) => waitForSettled(pendingChildren('main'), ms, quiet === undefined ? SETTLE_MS : quiet, mainInbox, signal),
  reportsMessage,
  leadQuestions: () => (talkOn() ? talk.unanswered('main') : []),       // questions put to the lead in a thread and not answered yet
  hasMail: () => urgent(mainInbox),
  takeInbox: () => take('main'),
  noteFromUser,
  noteToAgent,
  dropNotes,
  hasNote: () => mainInbox.some((m) => m.user),
  progressNote,
  usage: usageOf,
  noteUsage,
  scheduler: sched.stats,
  stopAll(reason = 'stopped by the user') { for (const a of agents.values()) if (a.parent === 'main') stopAgent(a, reason); },
  reset() {
    module.exports.stopAll();
    for (const id of agents.keys()) harness.forget(id);
    harness.forget('main');
    agents.clear(); mSeq = 0; mainInbox.length = 0; pace.clear();
    team.plan = ''; team.goal = ''; team.success = []; team.structure = ''; team.structureBy = ''; team.version = 0; team.shared = []; team.board = []; team.posts = 0; team.barren = 0;
    news.reset();                  // the news column belongs to the job that is over
    leadWrote.length = 0;
    tasks.reset();                 // the lists stay in the brain; a new chat starts a new job
    talk.reset(); plans.reset();   // so do the plan and the threads
    for (const t of handWork.values()) clearTimeout(t);
    handWork.clear(); pendingHand.clear();
    clearTimeout(emitT); emitT = 0;
    clearTimeout(announceT); announceT = 0;
    todoRev++; toolsCache.clear();
    lead.held = false;
    lead.sigs.clear();
    stepLog.length = 0;
    usage.main.in = 0; usage.main.out = 0; usage.main.requests = 0; usage.main.exact = 0; usage.main.cached = 0; usage.main.exactIn = 0;
    decisionCalls.main = 0;
    lastSettleAt = 0;
    sched.reset();
    changed();
  },
  list: snapshot,
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
