'use strict';
const engine = require('./engine.cjs'), harness = require('./harness/index.cjs'), hooks = require('./hooks.cjs'), catalog = require('./catalog.cjs');
const decision = require('./decision.cjs'), library = require('./harness/library.cjs'), runlog = require('./harness/runlog.cjs'), tasks = require('./brain-tasks.cjs');
const talk = require('./brain-talk.cjs'), plans = require('./brain-plan.cjs'), brain = require('./brain.cjs');
const P = require('./harness/prompts.cjs'), userInstructions = require('./instructions.cjs'), plugins = require('./plugins.cjs');
const { createScheduler } = require('./scheduler.cjs');
const workspaceMap = require('./workspace-map.cjs'), portions = require('./portions.cjs'), rust = require('./rust-bridge.cjs');
const { oneLine } = require('./textutil.cjs');
const WAIT_MAX = 1800, AGENT_HISTORY_MAX = 250000, SETTLE_MS = Number(process.env.ZENITH_SETTLE_MS) || 2500;
// subagent_wait: how long a finish that has just happened waits for the next one (see eval_wait "any")
const WAIT_QUIET_MS = process.env.ZENITH_WAIT_QUIET_MS !== undefined ? Math.max(0, Number(process.env.ZENITH_WAIT_QUIET_MS) || 0) : 1200;
const PLAN_CHECK_MS = Number(process.env.ZENITH_PLAN_CHECK_MS) || 12000, HAND_MS = Number(process.env.ZENITH_HAND_MS) || 1500;
const imageTool = require('./harness/image-tools.cjs').def, talkOn = () => harness.talkOn();
const label = (name) => '“' + name + '”', looksOnly = (name, args) => orc('looks_only', { name: String(name || ''), args: args || null, harnessLooking: Boolean(harness.isLooking(name, args)) });
const sched = createScheduler({ log: (type, data) => runlog.log('queue.' + type, data) });
engine.setScheduler(sched);
const agentMsgs = new Map(), agentCli = new Map(), agentModels = new Map(), agentAborts = new Map(), waiters = new Set(), listeners = new Set(), mailCbs = new Map(), portionFeeds = new Map();
const handWork = new Map(), pendingHand = new Map(), toolsCache = new Map(), lastActivity = new Map();
// The Brain mode text of each agent's system prompt, made at its first turn. What the brain holds changes with every
// note and tick; rebuilt for each turn, it changed the prompt before the agent's whole history and so made the
// provider read that history again uncached. The agent's own list comes with its brief and with brain_tasks.
const agentBrainText = new Map();
let mainModel = null, mainSink = null, mainOpts = {}, mainSignal = null, mainRequest = '';
let emitT = 0, announceT = 0, releasing = Promise.resolve(), planSeq = 0, toolsCacheRev = -1;
const orc = (op, params = {}) => rust.callSync('swarm.orch.' + op, params), infoOf = (caller) => orc('info', { caller }), roleOf = (caller) => infoOf(caller).role || null;
const viaCli = (caller) => {
  const m = caller === 'main' ? mainModel : agentModels.get(caller) || infoOf(caller).model;
  return Boolean(m && m.group === 'subs');
};
const step = (caller, text) => { if (caller === 'main' && mainSink && text) mainSink(text); };
function runMailCbs(cbs) {
  for (const cid of Array.isArray(cbs) ? cbs : []) {
    const fn = mailCbs.get(cid);
    if (!fn) continue; mailCbs.delete(cid);
    try { fn(); } catch {}
  }
}
function ctxBase() {
  return {
    root: harness.root() || '', brainOn: Boolean(harness.brainOn()), talkOn: Boolean(talkOn()),
    decisionAvailable: Boolean(decision.available()),
    studio: harness.studio(),
    planNoteName: talkOn() ? (plans.name() || '') : '', mainActive: Boolean(mainSink),
  };
}
function ctxTodosAndTasks(extra = {}) {
  // One call for the ids and, with a brain, one for every agent's open items, free work and to-dos
  // (this runs on every UI refresh and most team tools; it was 2 snapshots and 3 calls per agent).
  const ids = orc('ids'), todos = {}, openTasks = {}, freeWork = {};
  let v = null;
  if (harness.brainOn()) { try { v = tasks.views(ids); } catch {} }
  for (const id of ids) {
    const bt = v && v.todos && v.todos[id];
    todos[id] = bt && bt.length ? bt : harness.ownTodosOf(id);
    if (v) { openTasks[id] = (v.open && v.open[id]) || []; freeWork[id] = (v.free && v.free[id]) || []; }
  }
  if (v) freeWork.main = (v.free && v.free.main) || [];
  return { ...ctxBase(), todos, openTasks, freeWork, ...extra };
}
const snapshot = () => {
  if (!agentModels.size && !harness.brainOn()) return orc('snapshot', { ctx: ctxBase() });
  return orc('snapshot', { ctx: ctxTodosAndTasks() });
};
const setActivity = (id, activity) => {
  if (lastActivity.get(id) === activity) return;
  lastActivity.set(id, activity);
  if (orc('set_activity', { id, activity }).changed) changed();
};
function changed() {
  for (const w of [...waiters]) w(); if (emitT || !listeners.size) return;
  emitT = setTimeout(() => {
    emitT = 0;
    const s = snapshot();
    for (const fn of listeners) fn(s);
  }, 50); if (emitT.unref) emitT.unref();
}
function take(who) {
  const res = orc('take_inbox', { who });
  runMailCbs(res.callbacks); return res.texts || [];
}
function mail(who, text, fyi = false, read = null, allModes = false) {
  const hasCb = typeof read === 'function', r = orc('mail', { who, text: String(text), fyi: Boolean(fyi), allModes: Boolean(allModes), user: Boolean(hasCb), hasCb });
  if (hasCb && r && r.callbackId != null) mailCbs.set(r.callbackId, read); changed();
}
// Only skill_give reads a skill's body; every other simple tool needs the ids at most. The full list is ~160 KB
// of JSON, sent synchronously to the backend on every board_post, todo_write, subagent_status, ...
const slimCache = new WeakMap();
const slimSkills = () => { const all = library.skills(); let slim = slimCache.get(all); if (!slim) { slim = all.map((k) => ({ id: k.id, title: k.title })); slimCache.set(all, slim); } return slim; };
const EMPTY_TOOLS = { defs: [], names: new Set() };
// The lead's tools for a team that exists: until one agent does, they have nothing to act on (~2.5 KB a turn).
const TEAM_LATER = new Set(['subagent_message', 'subagent_status', 'subagent_wait', 'subagent_result', 'subagent_stop', 'blueprint_write']);
// the same for a manager and its workers (~1.8 KB a round): offered from the round after it starts one
const WORKERS_LATER = new Set(['subagent_message', 'subagent_status', 'subagent_wait', 'subagent_result', 'subagent_stop']);
const laterFor = (caller) => (caller === 'main' ? TEAM_LATER : WORKERS_LATER);
const SCOPE_KEYS = ['scoped', 'plugins', 'managers', 'design', 'browser', 'skills', 'portions', 'web', 'fonts', 'video', 'saveDesign'];
function toolsEntry(caller) {
  const inf = orc('info', { caller, toolCache: {
    studio: harness.studio(), decisionAvailable: Boolean(decision.available()),
    brainOn: Boolean(harness.brainOn()), talkOn: Boolean(talkOn()), libraryRev: library.revision(),
  } }); if (!inf.toolCache) return EMPTY_TOOLS;
  const rev = plugins.revision() + ':' + (typeof harness.toolsRevision === 'function' ? harness.toolsRevision() : 0);
  if (rev !== toolsCacheRev) { toolsCache.clear(); toolsCacheRev = rev; }
  const f = inf.toolFlags;
  const { grant } = inf.toolCache;
  // every agent's tools also depend on what the conversation asked for (chat.rs Scope), which the orchestrator's key leaves out
  const noTeam = caller === 'main' ? !inf.hasTeam : inf.role === 'manager' && !inf.hasChildren;
  const key = inf.toolCache.key + '|' + SCOPE_KEYS.map((k) => (mainOpts[k] ? 1 : 0)).join('') + (noTeam ? '|noteam' : '');
  let hit = toolsCache.get(key);
  if (!hit) {
    // Managers and workers get browser_open until a tab is open (then all browser tools, as for the lead);
    // design tools stay for lanes that make pages, since presets build them without the user naming a design
    // system (the orchestrator's pages flag: not research, writing, backend, tidy or efficiency). The page checks
    // and skill_save follow the conversation, as for the lead, or the agent's own work (harness unlockFrom).
    const base = caller === 'main' ? mainOpts : { delegate: f.delegate, architect: f.architect, early: f.early, coach: f.coach, portion: f.portion, commands: f.commands, scoped: true, design: f.pages !== false || Boolean(mainOpts.design), web: mainOpts.web, skills: mainOpts.skills, saveDesign: mainOpts.saveDesign, skillWriter: f.skillWriter };
    const all = harness.defsFor(inf.role, { ...base, decision: f.decision, grant }), later = laterFor(caller), defs = noTeam ? all.filter((d) => !later.has(d.name)) : all;
    hit = { defs, names: new Set(defs.map((d) => d.name)) }; toolsCache.set(key, hit);
  }
  return hit;
}
const toolsOf = (caller) => toolsEntry(caller).defs;
tasks.setAgents({
  // the backend applies the same rule itself (aliveFromSwarm); this one answers what it leaves open
  alive: (id) => (id === 'main' || id === 'user' ? true : infoOf(id).isPending), aliveFromSwarm: true,
  resolve: (ref) => { const r = orc('subagent_status', { caller: 'main', args: { agent: ref }, ctx: ctxBase() }); return r && !r.error && r.id ? r.id : ''; },
});
tasks.setHook((ev) => {
  if (ev.type === 'changed') { harness.pushTodos(); changed(); return; }
  const text = orc('task_mail', ev);
  if (text) mail(ev.to, text, true);
}); userInstructions.onChange((text) => orc('standing_changed', { text }));
function planNote(by, change) {
  if (!talkOn()) return null;
  try {
    const payload = orc('plan_note', { by, change });
    if (!payload) return null;
    const ref = plans.save(payload);
    if (ref) talk.setPlan(ref.name); return ref;
  } catch { return null; }
}
const later = (key, fn) => {
  clearTimeout(handWork.get(key));
  const t = setTimeout(() => { handWork.delete(key); try { fn(); } catch {} }, HAND_MS);
  if (t.unref) t.unref(); handWork.set(key, t);
};
function adoptPlan() {
  if (!talkOn()) return;
  const r = plans.read();
  if (!r || !r.plan) return;
  const res = orc('adopt_plan', { plan: r.plan, structure: r.structure || '' });
  if (!res.changed) return; planNote('user', res.planChange); step('main', res.step); runlog.log('blueprint', { version: res.version, by: 'user', chars: res.planChars }); changed();
}
function deliverHand(name) {
  const p = pendingHand.get(name);
  pendingHand.delete(name); if (!p || !talkOn()) return;
  const res = orc('deliver_hand', { name, topic: p.t.topic, entries: p.entries, threadPeople: talk.peopleOf(p.t.ref) });
  step('main', res.step); changed();
}
brain.onWrite((ev) => {
  if (ev.by !== '' || !talkOn()) return; if (brain.isPlanNote(ev.path) && plans.isPlan(ev.brain, ev.path)) return later('plan', adoptPlan); if (!brain.isTalkNote(ev.path)) return;
  const t = talk.isThread(ev.brain, ev.path), added = t ? talk.userEntries(t.ref, ev.body) : [];
  if (!added.length) return;
  const name = ev.path.replace(/^.*\//, '').replace(/\.md$/i, '');
  const had = pendingHand.get(name);
  pendingHand.set(name, { t, entries: [...(had ? had.entries : []), ...added] }); later('thread:' + name, () => deliverHand(name));
});
function listsFor(managerSpecs) {
  if (!harness.brainOn() || !managerSpecs.length) return null;
  let job = null;
  try { job = tasks.startJob({ request: mainRequest, plan: orc('export_team').plan, managers: managerSpecs }); } catch { job = null; }
  if (job) for (const s of managerSpecs) { const f = job.files[s.id]; if (f) orc('set_task_file', { id: s.id, file: f.name }); }
  return job;
}
function closeAsks(id, why) {
  if (!talkOn()) return;
  const dropped = talk.dropAsks(id);
  if (dropped.length) orc('close_asks', { id, why, dropped });
}
function waitLoop(kind, targetIds, ms, who, signal, quietMs = 0, fallback = undefined) {
  return new Promise((done) => {
    const beganMs = Date.now();
    let t = 0, again = 0;
    const end = (v) => { waiters.delete(check); clearTimeout(t); clearTimeout(again); if (signal) signal.removeEventListener('abort', aborted); done(v); };
    const aborted = () => end(fallback);
    const check = () => {
      const r = orc('wait_eval', { kind, targetIds, who, beganMs, quietMs: Math.max(0, Number(quietMs) || 0), aborted: Boolean(signal && signal.aborted) });
      if (r && r.done) end(r.value);
      else if (r && r.recheckMs > 0) { clearTimeout(again); again = setTimeout(check, r.recheckMs + 5); }
    }; t = setTimeout(aborted, ms); waiters.add(check); if (signal) signal.addEventListener('abort', aborted, { once: true }); check();
  });
}
const waitAny = (targetIds, ms, who, signal) => waitLoop('any', targetIds, ms, who, signal, WAIT_QUIET_MS, null), waitFor = (targetIds, ms, who, signal) => waitLoop('for', targetIds, ms, who, signal, 0, false);
const waitForSettled = (list, ms, quietMs, signal) => waitLoop('settled', list.map((a) => a.id), ms, 'main', signal, quietMs, false);
function announce() { if (announceT) return; announceT = setTimeout(() => { announceT = 0; if (orc('announce_flush') > 0) changed(); }, 300); if (announceT.unref) announceT.unref(); }
function cleanupAgentMaps(id, abort = false) {
  const ab = agentAborts.get(id);
  agentAborts.delete(id);
  if (abort && ab) { try { ab.abort(); } catch {} }
  agentMsgs.delete(id); agentBrainText.delete(id); harness.forget(id);
}
function finish(id, status, error) {
  lastActivity.delete(id);
  const eff = orc('finish', { id, status, error });
  if (!eff) return; agentAborts.delete(id);
  if (eff.forget) { agentMsgs.delete(id); agentBrainText.delete(id); harness.forget(id); }
  runlog.log('agent.' + status, eff.log);
  if (harness.brainOn()) { try { tasks.finish(id, status, status === 'failed' ? (error || '') : (eff.report || '')); } catch {} }
  closeAsks(id, eff.closeAskWhy);
  if (eff.portion) {
    if (eff.portion.slowerParallel) runlog.log('portions.slower', { id: eff.portion.jobId, parallel: eff.portion.slowerParallel });
    for (const cid of eff.portion.prunedWorkers || []) { agentCli.delete(cid); agentModels.delete(cid); cleanupAgentMaps(cid); }
    if (eff.portion.shouldFeed) portionFeed(eff.portion.jobId);
  }
  changed(); release();
}
function stopAgent(id, reason = '') {
  lastActivity.delete(id);
  const stopped = orc('stop_agent', { id, reason });
  for (const s of stopped) {
    cleanupAgentMaps(s.id, true); runlog.log('agent.stopped', { id: s.id, name: s.name, secs: s.secs, why: s.why || undefined });
    if (harness.brainOn()) { try { tasks.finish(s.id, 'stopped', s.why || 'stopped'); } catch {} }
    closeAsks(s.id, 'was stopped');
  }
  if (stopped.length) changed();
}
async function applyFx(fx) {
  for (const s of fx.steps || []) step('main', s); for (const [k, v] of fx.logs || []) runlog.log(k, v);
  for (const s of fx.stopped || []) { cleanupAgentMaps(s.id, true); runlog.log('agent.stopped', { id: s.id, name: s.name, secs: s.secs, why: s.why || undefined }); }
  if (fx.planNote) planNote(fx.planNote.by, fx.planNote.change); for (const rid of fx.resumeIds || []) resume(rid); if (fx.changed) changed(); if (fx.release) await release(); return fx.result;
}
function brainTextOf(id) {
  const on = harness.brainOn(), had = agentBrainText.get(id);
  if (had && had.on === on) return had.text;
  const text = {
    brainPromptManager: harness.brainPrompt({ full: true, role: 'manager', todo: false }),
    brainPromptWorker: harness.brainPrompt({ full: false, role: 'worker', todo: false }),
  };
  agentBrainText.set(id, { on, text });
  return text;
}
async function run(id) {
  lastActivity.set(id, 'thinking');
  orc('mark_running', { id }); changed();
  for (;;) {
    const msgs = agentMsgs.get(id) || [];
    agentMsgs.set(id, msgs);
    const fresh = take(id);
    for (const c of fresh) msgs.push({ role: 'user', content: c });
    const ab = new AbortController();
    agentAborts.set(id, ab);
    // stopped, or no longer working: the abort is checked first, since after a reset the id can name an agent
    // of the next team, which is working
    const gone = () => ab.signal.aborted || !infoOf(id).isWorking;
    let text, history = null;
    const list = await catalog.roster();
    if (ab.signal.aborted) return;
    const inf = infoOf(id);
    const sys = orc('prompt_for', { id, ctx: {
      // the brief carries the bodies of this agent's own skills only (the library is ~160 KB, every turn)
      ...ctxBase(), standing: userInstructions.get(), projectNotes: harness.projectNotes(), skills: (inf.skills || []).map((k) => library.skill(k)).filter(Boolean),
      compactSkills: inf.toolFlags && inf.toolFlags.delegate ? library.compactSkillList(mainRequest, { brain: harness.brainOn() }) : '',
      rosterText: inf.toolFlags && inf.toolFlags.delegate ? catalog.rosterText(list, inf.model, null) : '',
      environment: harness.environment(),
      ...brainTextOf(id),
    } });
    const cli = agentCli.get(id) || {};
    agentCli.set(id, cli);
    try {
      const snap = orc('snapshot', { ctx: ctxBase() }).find((x) => x.id === id) || {};
      if (gone()) return;
      text = await engine.turn({
        model: inf.model, effort: inf.effort, sys, messages: msgs, caller: id, session: snap.id || id,
        cli, resumeInput: fresh.join('\n\n'), replay: true, priority: Number(inf.priority) || 0, tools: toolsOf(id), signal: ab.signal,
        onUsage: (u) => noteUsage(id, u), onText: () => setActivity(id, 'writing'), onThink: () => setActivity(id, 'thinking'),
        inbox: () => { const m = take(id); for (const c of m) msgs.push({ role: 'user', content: c }); return m; },
        callTool: (name, args, signal, ctx) => call(id, name, args, signal, ctx), parallel: looksOnly, todos: () => harness.todosOf(id),
        onRetry: () => setActivity(id, 'retrying'), onSumUp: () => setActivity(id, 'summing up'), onHistory: (h) => { history = h; },
      });
    } catch (e) {
      if (gone()) return;
      const message = (e && e.message) || 'Failed.', limited = catalog.noteFailure((inf.model && inf.model.provider) || '', message);
      const fp = orc('failover_prep', { id, message, roster: await catalog.roster(), ctx: ctxBrief(id) });
      if (fp && fp.ok) {
        agentModels.set(id, fp.model); agentCli.set(id, {}); harness.forget(id); agentMsgs.set(id, [{ role: 'user', content: fp.prompt }]);
        runlog.log('agent.failover', fp.log); step('main', fp.step); changed(); continue;
      }
      if (gone()) return; return finish(id, 'failed', message + (limited ? ' This provider is at its usage limit: start the work again on a model of another provider.' : ''));
    }
    if (gone()) return; if (history) agentMsgs.set(id, history); else msgs.push({ role: 'assistant', content: text || '(no report)' });
    const ev = orc('after_turn', { id, text: String(text || ''), publishNudgeMs: Number(process.env.ZENITH_PUBLISH_NUDGE_MS) || 0, waitMaxSecs: WAIT_MAX });
    if (typeof ev.autoPublish === 'string') { orc('publish_structure', { root: harness.root() || '', id, text: ev.autoPublish, note: '', ctx: ctxBase() }); release(); }
    if (Array.isArray(ev.waitingOnIds) && ev.waitingOnIds.length && !ev.hasUrgentInbox) { setActivity(id, 'waiting'); await waitFor(ev.waitingOnIds, WAIT_MAX * 1000, id); if (gone()) return; }
    const reports = orc('reports_message', { ids: orc('children_of', { caller: id }).map((c) => c.id) });
    if (reports) mail(id, reports);
    const afterWait = orc('after_turn', { id, text: String(text || ''), waitMaxSecs: WAIT_MAX });
    if (Array.isArray(afterWait.waitingOnIds) && afterWait.waitingOnIds.length && !afterWait.hasUrgentInbox) { mail(id, orc('wait_timeout_mail', { ids: afterWait.waitingOnIds, waitMaxSecs: WAIT_MAX })); }
    const infNow = infoOf(id), curSnap = { id, name: infNow.name || inf.name, report: ev.report || '' };
    if (!orc('has_mail', { who: id }) && (infNow.hookStops || 0) < 2 && hooks.has('SubagentStop')) {
      const v = await hooks.subagentStop(curSnap, curSnap.report, (infNow.hookStops || 0) > 0, { root: harness.root(), signal: ab.signal, session: 'zenith-' + id });
      if (gone()) return; if (v.block) orc('hook_stop_inc', { id, kind: 'stop', block: v.block });
    }
    if (!orc('has_mail', { who: id }) && (infNow.idleStops || 0) < 2 && hooks.has('TeammateIdle')) {
      const v = await hooks.teammateIdle(curSnap, { root: harness.root(), signal: ab.signal, session: 'zenith-' + id });
      if (gone()) return; if (v.block) orc('hook_stop_inc', { id, kind: 'idle', block: v.block });
    }
    if (!orc('has_mail', { who: id })) {
      const openNote = orc('open_items_note', { id, ctx: ctxTodosAndTasks() }), unansNote = !openNote && talkOn() ? orc('unanswered_note', { id, talkOn: true, unanswered: talk.unanswered(id) }) : '';
      if (openNote || unansNote) mail(id, openNote || unansNote);
    }
    if (orc('has_mail', { who: id })) { setActivity(id, 'thinking'); continue; }
    orc('clear_inbox', { id }); return finish(id, orc('is_blocked_report', { text: String(text || '') }) ? 'blocked' : 'done');
  }
}
function ctxBrief(id) {
  const root = harness.root() || '';
  return {
    ...ctxBase(),
    projectBrief: workspaceMap.projectBrief(root) || '',
    workspaceMap: workspaceMap.map(root) || '',
    openTalkBlock: talkOn() ? (talk.openBlock(id, 6, false) || '') : '',
    taskBriefs: harness.brainOn() ? { [id]: tasks.brief(id) || '' } : {},
  };
}
async function start(id) {
  const prep = orc('start_prep', { id, ctx: { ...ctxBrief(id), roster: await catalog.roster() } });
  if (prep.skip) return; if (prep.failNoModel) return finish(id, 'failed', 'No model is available.'); if (harness.brainOn()) tasks.begin(id); agentModels.set(id, prep.model);
  const existingFork = agentMsgs.get(id);
  agentMsgs.set(id, existingFork && existingFork.length ? [...existingFork, { role: 'user', content: prep.messageContent }] : [{ role: 'user', content: prep.messageContent }]);
  step('main', prep.step); runlog.log('agent.start', prep.log); announce(); run(id);
}
function release() { releasing = releasing.then(async () => { for (const id of orc('release_ready')) await start(id).catch(() => {}); }).catch(() => {}); return releasing; }
function resume(id) {
  const hadMsgs = Boolean(agentMsgs.get(id) && agentMsgs.get(id).length);
  if (!hadMsgs) { agentCli.set(id, {}); agentBrainText.delete(id); }
  const res = orc('resume_prep', { id, hadMessages: hadMsgs, ctx: ctxBrief(id) });
  if (res.initialBrief) agentMsgs.set(id, [{ role: 'user', content: res.initialBrief }]);
  if (harness.brainOn()) { try { tasks.resumed(id); } catch {} }
  run(id);
}
function portionFeed(jobId) {
  const prev = portionFeeds.get(jobId) || Promise.resolve();
  const next = prev.then(async () => {
    for (;;) {
      const meta = orc('portion_job_meta', { jobId });
      if (!meta || !meta.ok) break;
      const root = harness.root(), pst = meta.output && root ? portions.status(root, meta.all, meta.output) : null;
      const st = orc('portion_step_next', { jobId, missing: pst ? pst.todo : null, doneCount: pst ? pst.done.length : null });
      if (st.action === 'continue') continue;
      if (st.action === 'spawn') {
        try {
          const roster = await catalog.roster();
          const c = orc('portion_worker_commit', {
            jobId, n: st.n, items: st.items,
            brief: portions.brief({ task: st.task, items: st.items, n: st.n, of: st.portionsTotal, output: st.output, goal: st.goal }),
            commands: st.commands, rawModel: st.rawModel,
            ctx: { ...ctxBase(), presets: library.presets(), skills: slimSkills(), roster },
            limitedProviders: roster.filter((r) => catalog.isLimited(r.provider)).map((r) => r.provider),
          }); if (c.error) throw new Error(c.error); runlog.log('agent.create', c.log); await release();
        } catch (e) { orc('portion_spawn_error', { jobId, items: st.items, error: (e && e.message) || 'could not start' }); }
        continue;
      }
      if (st.action === 'next_round') { runlog.log('portions.round', { id: jobId, round: st.round, items: st.items, portions: st.portions }); continue; }
      if (st.action === 'finish') { runlog.log('portions.end', st.log); finish(jobId, 'done'); }
      break;
    }
    changed();
  }).catch(() => {}); portionFeeds.set(jobId, next); return next;
}
async function ctxDraftData() {
  const roster = await catalog.roster();
  return { ctx: { ...ctxBase(), presets: library.presets(), skills: slimSkills(), roster }, limitedProviders: [...new Set(roster.map((m) => m.provider).filter((p) => catalog.isLimited(p)))] };
}
// The plan check holds the plan against the request with a cheap model. It never stands in front of the
// work: the team starts at once and the check runs beside it; a manager it finds extra (made something the
// user did not ask for) is stopped a few seconds in and the lead is told why. Before, every team_start
// waited up to 12 s for the judge, and a plan it held back was written again in full by the lead.
async function planCheck(specs, goalText, planKey, draftRoster) {
  if (process.env.ZENITH_PLAN_CHECK === '0' || !mainRequest) return null;
  const began = Date.now(), ctrl = new AbortController(), stop = () => ctrl.abort(), signal = mainSignal;
  if (signal?.aborted) return null; signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, PLAN_CHECK_MS);
  try {
    const roster = draftRoster || await catalog.roster().catch(() => []), prep = orc('plan_check_prompt', { specs, goal: goalText, key: planKey, roster, model: mainModel });
    if (!prep || ctrl.signal.aborted) return null;
    const caller = 'plancheck:' + (++planSeq);
    const text = await engine.turn({ model: prep.model, sys: P.PLAN_JUDGE, messages: [{ role: 'user', content: prep.prompt }], caller, session: caller, signal: ctrl.signal, tools: null, priority: 800, cli: {} });
    const result = orc('plan_check_result', { key: prep.key, managers: prep.managers, specCount: specs.length, text });
    if (!result) return null; runlog.log('plan.check', { managers: prep.managers, extra: result.extra, ms: Date.now() - began }); return result.error ? result : null;
  } catch { return null; }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
}
const pendingChecks = new Set();
let resets = 0;
function planCheckBeside(specs, goalText, planKey, roster, startedIds) {
  const era = resets;
  const run = planCheck(specs, goalText, planKey, roster).then((res) => {
    // after a reset the ids belong to another team
    if (era !== resets || !res || !Array.isArray(res.extra) || !res.extra.length) return;
    const ids = new Set(startedIds), held = [], agents = orc('snapshot', { ctx: ctxBase() });
    for (const x of res.extra) {
      const a = agents.find((s) => ids.has(s.id) && String(s.name || '').toLowerCase() === String(x.name || '').toLowerCase());
      if (!a || (a.status !== 'working' && a.status !== 'queued')) continue;
      stopAgent(a.id, 'not asked for' + (x.why ? ': ' + x.why : '')); held.push(label(a.name) + (x.why ? ' (' + x.why + ')' : ''));
    }
    if (held.length) mail('main', 'Note from Zenith: the plan check held the plan against what the user asked (' + oneLine(mainRequest, 300) + ') and stopped ' + held.join(', ') + ': ' + (held.length > 1 ? 'they make' : 'it makes') + ' something the user did not ask for. If a success_when check cannot be met without it, start it again with that check named in its task; otherwise go on without it.');
  }).catch(() => {}).finally(() => pendingChecks.delete(run));
  pendingChecks.add(run); return run;
}
async function runSubagentSpawn(sub, caller, args, ctx) {
  let history = null;
  if (sub === 'fork') {
    const raw = ctx && typeof ctx.history === 'function' ? ctx.history() : [];
    history = orc('fork_history', { history: raw });
    if (!history.length) return { error: 'Nothing to hand on: this model keeps its conversation in its own program, or it has none yet. Start the agent with subagent_spawn and a full task instead.' };
  }
  const { ctx: dCtx, limitedProviders } = await ctxDraftData();
  const prep = orc('spawn_prepare', { caller, args, ctx: { ...dCtx, ...ctxTodosAndTasks() }, limitedProviders });
  if (prep.error) return { error: prep.error };
  const res = orc('spawn_commit', { caller, args, ctx: { ...dCtx, ...ctxTodosAndTasks() }, limitedProviders, hasFork: Boolean(history), forkLen: history ? history.length : 0 });
  if (res.error) return { error: res.error }; if (history) agentMsgs.set(res.id, history); runlog.log('agent.create', res.log);
  if (prep.needPlanCheck) planCheckBeside(prep.planCheckSpecs, null, prep.planKey, dCtx.roster, [res.id]);
  let listed = null;
  if (harness.brainOn()) {
    try {
      if (caller === 'main') listsFor([res.agentSpec]);
      else { listed = tasks.forWorker(caller, { id: res.agentSpec.id, name: res.agentSpec.name, task: res.agentSpec.task, needs: res.agentSpec.needs, done: res.agentSpec.done }); if (listed) orc('set_task_file', { id: res.id, file: listed.name }); }
    } catch { listed = null; }
  }
  await release(); return orc('describe_after_release', { ids: [res.id], caller, reproach: Boolean(res.reproach), ctx: ctxTodosAndTasks(), started: res, listed });
}
async function runAsyncTool(caller, name, args, signal, ctx) {
  if (name === 'subagent_spawn' || name === 'subagent_fork') return runSubagentSpawn(name.slice(9), caller, args, ctx);
  if (name === 'subagent_wait') {
    const prep = orc('subagent_wait_prep', { caller, args, ctx: ctxTodosAndTasks() });
    if (prep.error || prep.immediate) return prep.immediate || prep; if (prep.step) step(caller, prep.step);
    if (caller !== 'main') setActivity(caller, 'waiting'); if (prep.shouldAwait) await waitAny(prep.openIds, prep.timeoutMs, caller, signal);
    if (caller !== 'main' && infoOf(caller).isWorking) setActivity(caller, 'thinking');
    const after = orc('subagent_wait_after', { caller, listIds: prep.listIds, ctx: ctxTodosAndTasks() });
    runMailCbs(after.callbacks); return after.out;
  }
  if (name === 'team_wait') {
    const prep = orc('tool_team_wait_prep', { caller, args, talkOn: Boolean(talkOn()) });
    if (prep.error) return prep;
    if (prep.pending) {
      orc('tool_team_wait_set', { id: caller, waitingFor: prep.targetId, activity: 'Waiting for ' + label(prep.targetName) }); await waitFor([prep.targetId], prep.timeoutMs, caller, signal);
      orc('tool_team_wait_set', { id: caller, waitingFor: '', activity: infoOf(caller).isWorking ? (prep.prevActivity || 'thinking') : '' });
    }
    return orc('tool_team_wait_result', { caller, targetId: prep.targetId });
  }
  if (name === 'team_start') {
    const { ctx: dCtx, limitedProviders } = await ctxDraftData();
    const prep = orc('team_start_prepare', { caller, args, ctx: dCtx, limitedProviders });
    if (prep.error) return prep;
    const res = orc('team_start_commit', { args, ctx: dCtx, limitedProviders });
    if (res.error) return res;
    if (prep.needPlanCheck) planCheckBeside(prep.planCheckSpecs, prep.goalText, prep.planKey, dCtx.roster, res.madeIds || []); runlog.log('goal.set', { ...res.goalLog, by: 'team_start' }); runlog.log('team.start', res.startLog); step('main', res.step);
    const job = listsFor(res.managerSpecs);
    planNote('lead', res.planChange); await release();
    return orc('describe_after_release', { ids: res.madeIds, caller: 'main', isTeamStart: true, ctx: ctxBase(), started: res, job: job?.master.name });
  }
  if (name === 'team_portions') {
    const root = harness.root() || '', v = orc('portions_validate', { root, args });
    if (v.error) return v;
    const tpl = portions.checkTemplate(args.output);
    if (!tpl.ok) return { error: 'Not started: ' + tpl.error };
    const found = await portions.expand(root, v.patterns), chk = orc('portions_check_found', { found, patterns: v.patterns });
    if (chk.error) return chk;
    const st = portions.status(root, found.items, tpl.template);
    const { ctx: dCtx, limitedProviders } = await ctxDraftData();
    const res = orc('team_portions_init', {
      caller, args, patterns: v.patterns, todoItems: st.todo, allItems: found.items, alreadyDone: st.done.length,
      output: tpl.template, truncated: Boolean(found.truncated), missing: found.missing || [], ctx: dCtx, limitedProviders,
    }); if (!res.ok) return res; runlog.log('goal.set', res.goalLog); runlog.log('portions.start', res.startLog); step('main', res.step); portionFeed(res.jobId); changed(); return res.result;
  }
  if (name === 'brain_talk') {
    const was = talkOn() && args.topic ? talk.find(String(args.topic).trim()) : null;
    const prep = orc('talk_prepare', { caller, args, talkOn: Boolean(talkOn()), existingPeople: was ? talk.peopleOf(was.ref) : [] });
    if (prep.error) return prep;
    const posted = talk.post(prep.postArgs);
    if (!posted.ok) return { error: posted.error }; for (const gid of prep.gone) talk.dropAsks(gid);
    const res = orc('talk_commit', { caller, args, ids: prep.ids, all: prep.all, back: prep.back, gone: prep.gone, posted });
    for (const s of res.steps || []) step('main', s); for (const bid of res.resumeIds || []) resume(bid); runlog.log('talk', res.log); changed(); return res.result;
  }
  if (name === 'brain_talks') {
    if (!talkOn()) return { error: 'Brain mode is off here: use board_read.' };
    const topic = typeof args.topic === 'string' ? args.topic.trim() : '';
    if (topic) { const r = talk.read(topic); return r.error ? { error: r.error } : r.text; }
    return orc('brain_talks_format', { planNoteName: plans.name() || '', overview: talk.overview() || '' });
  }
  return null;
}
const hookTools = () => harness.defsFor('main', { plan: true }).filter((d) => d.name !== 'todo_write' && d.name !== 'ask_user');
async function call(caller, rawName, args, signal, ctx) {
  const cls = orc('classify_tool', { caller: String(caller || ''), name: String(rawName || '') });
  if (cls.isDescriber) return rawName === 'view_image' ? harness.call(caller, rawName, args, signal) : { error: 'The tool ' + rawName + ' is not available here.' };
  if (caller === 'hook') return hookTools().some((d) => d.name === rawName) ? harness.call(caller, rawName, args, signal || mainSignal) : { error: 'The tool ' + rawName + ' is not available here.' };
  if (!cls.role) return { error: 'Unknown agent.' };
  // skill_get is get_skill's old name: old chats and user skills still call it, so it is the same tool here too
  const offered = toolsEntry(caller).names, name = cls.name === 'skill_get' && offered.has('get_skill') ? 'get_skill' : cls.name;
  args = args && typeof args === 'object' ? args : {}; if (!offered.has(name)) return { error: laterFor(caller).has(name) && (caller === 'main' ? !infoOf('main').hasTeam : !infoOf(caller).hasChildren) ? (caller === 'main' ? 'No agent has been started yet: ' + name + ' comes with the team (team_start or subagent_spawn).' : 'You have not started a worker yet: ' + name + ' comes with your first one (subagent_spawn or subagent_fork).') : 'The tool ' + name + ' is not available here.' };
  if (!signal) signal = caller === 'main' ? mainSignal : agentAborts.get(caller)?.signal;
  const roster = caller === 'main' && name === 'write' ? await catalog.roster().catch(() => []) : [];
  const pre = orc('pre_call', { caller, name, args, ctx: ctxBase(), gateEnabled: process.env.ZENITH_GOAL_GATE === '1' || (process.env.ZENITH_GOAL_GATE !== '0' && !harness.isScratch()), publishNudgeMs: Number(process.env.ZENITH_PUBLISH_NUDGE_MS) || 0, hasRoster: roster.length > 0 });
  if (pre.nudgeLog) runlog.log('publish.nudge', pre.nudgeLog); if (pre.deny) return { error: pre.deny };
  let result;
  const hookNotes = pre.note ? [pre.note] : [], began = Date.now();
  if (cls.kind === 'simple') {
    try {
      result = await applyFx(orc('simple_tool', {
        name, caller, args, ctx: { ...ctxBase(), ...ctxTodosAndTasks(), skills: name === 'skill_give' ? library.skills() : slimSkills() },
        decisionAvail: Boolean(decision.available()), talkOn: Boolean(talkOn()), planNoteName: plans.name() || '',
      }));
    } catch (e) { result = { error: (e && e.message) || 'The tool failed.' }; }
  } else if (cls.kind === 'async') {
    try { result = await runAsyncTool(caller, name, args, signal, ctx || {}); } catch (e) { result = { error: (e && e.message) || 'The tool failed.' }; }
  } else {
    const hooked = hooks.any(), hCtx = { root: harness.root(), signal, session: 'zenith-' + caller };
    if (hooked) {
      const before = await hooks.pre(caller, name, args, hCtx);
      if (before.deny) return { error: 'A plugin hook stopped this call: ' + before.deny }; if (before.context) hookNotes.push('Note from a plugin hook: ' + before.context);
      if (before.args) { args = before.args; const rePre = orc('pre_call', { caller, name, args, ctx: ctxBase(), gateEnabled: false, hasRoster: false }); if (rePre.deny) return { error: rePre.deny }; }
      if (hooks.has('TaskCompleted')) {
        const selfObj = caller === 'main' ? { id: 'main', name: mainOpts.solo ? 'the agent' : 'the lead' } : { id: caller, name: cls.agentName };
        for (const t of orc('steps_completed_by', { caller, name, args, prevTodos: harness.todosOf(caller) })) {
          const v = await hooks.taskCompleted(selfObj, t, hCtx);
          if (v.block) return { error: orc('format_hook_block', { subject: t.subject, block: v.block }) }; if (v.context) hookNotes.push('Note from a plugin hook: ' + v.context);
        }
      }
    }
    const what = harness.describe(name, args);
    if (what) { if (caller === 'main') step('main', what); else setActivity(caller, what); }
    result = await harness.call(caller, name, args, signal);
    const okCall = !(result && typeof result === 'object' && result.error);
    if (!okCall && hooked) { const f = await hooks.failure(caller, name, args, result.error, hCtx); if (f.context) hookNotes.push('Note from a plugin hook: ' + f.context); }
    if (okCall && hooked) {
      const a = await hooks.post(caller, name, args, result, hCtx);
      if (a.output !== undefined) result = a.output; if (a.feedback) hookNotes.push('A plugin hook has this to say about what you just did: ' + a.feedback);
      if (a.context) hookNotes.push('Note from a plugin hook: ' + a.context);
    }
  }
  const fin = orc('finish_call', { caller, name, args, result, ms: Date.now() - began, viaCli: viaCli(caller), root: harness.root() || '', extraNotes: hookNotes });
  runlog.log('tool', fin.log);
  runMailCbs(fin.callbacks); return fin.result;
}
hooks.setAsk(async (text, { tools, signal, model, workRoot }) => {
  const m = model || mainModel;
  if (!m) return '';
  // A one-agent turn works in its own folder and never sets the swarm's: the hook's reads run there too.
  const local = tools && workRoot && workRoot !== harness.root() ? harness.createSessionContext({ root: workRoot }) : null;
  const run = (toolName, toolArgs, sig) => {
    if (!tools) return { error: 'No tools are available for this hook.' };
    if (!local) return call('hook', toolName, toolArgs, sig);
    return hookTools().some((d) => d.name === toolName) ? local.call('hook', toolName, toolArgs, sig || signal) : { error: 'The tool ' + toolName + ' is not available here.' };
  };
  return engine.turn({
    model: m, sys: tools ? P.HOOK_AGENT : P.HOOK_PROMPT, messages: [{ role: 'user', content: text }], caller: 'hook',
    session: 'hook-' + Date.now().toString(36), signal, tools: tools ? hookTools() : null, priority: 900, callTool: run,
  });
});
// one info call per listing: toolsEntry answers EMPTY_TOOLS for a caller with no role (the engine lists every round)
engine.setTools((caller) => { const e = toolsEntry(caller); return e !== EMPTY_TOOLS ? e.defs : caller === 'hook' ? hookTools() : orc('classify_tool', { caller: String(caller || ''), name: '' }).isDescriber ? [imageTool] : []; }, call);
const noteUsage = (who, u) => { const r = orc('note_usage', { who, usage: u }); if (r && r.by) runlog.log('queue.wait', { by: r.by, ms: r.ms, queued: sched.stats().queued }); };
const exportAgents = () => orc('export_agents_full', { messages: Object.fromEntries(agentMsgs), cli: Object.fromEntries(agentCli), maxBytes: AGENT_HISTORY_MAX });
// the same, answered off the main thread; the histories are encoded at the call, so it saves the team as it is now
const exportAgentsAsync = () => rust.call('swarm.orch.export_agents_full', { messages: Object.fromEntries(agentMsgs), cli: Object.fromEntries(agentCli), maxBytes: AGENT_HISTORY_MAX });
function restoreAgents(list, saved) {
  const n = orc('restore_agents', { list: Array.isArray(list) ? list : [], saved: saved || null });
  if (n && Array.isArray(list)) {
    const ids = new Set(orc('snapshot', { ctx: ctxBase() }).map((s) => s.id));
    for (const r of list) {
      if (!r || !ids.has(r.id)) continue; agentMsgs.set(r.id, Array.isArray(r.messages) ? r.messages.filter((m) => m && typeof m === 'object' && typeof m.role === 'string') : []);
      agentCli.set(r.id, r.cli && typeof r.cli === 'object' ? r.cli : {}); if (r.model) agentModels.set(r.id, r.model);
    }
    changed();
  }
  return n;
}
module.exports = {
  call, parallel: looksOnly, toolsOf, planChecksSettled: () => Promise.all([...pendingChecks]), exportAgents, exportAgentsAsync, restoreAgents, noteUsage,
  stateNote: () => orc('state_note', { talkOn: Boolean(talkOn()) }),
  teamSnapshot: () => orc('team_snapshot', { ctx: { ...ctxBase(), runningJobs: harness.jobs() } }),
  exportTeam: () => orc('export_team'),
  teamSignature: () => orc('team_signature', { runningJobsCount: harness.jobs().filter((j) => j.status === 'running').length, msgCounts: Object.fromEntries([...agentMsgs.entries()].map(([id, m]) => [id, m.length])) }),
  begin(model, sink, opts, signal, request) {
    mainModel = model; mainSink = sink || null; mainOpts = opts || {}; mainSignal = signal || null; mainRequest = typeof request === 'string' ? request.trim().slice(0, 8000).toWellFormed() : '';
    const r = orc('begin', { model, opts: mainOpts, request: mainRequest });
    runlog.log('turn.begin', { model: r.model, request: oneLine(mainRequest, 300) });
  },
  end() { mainSink = null; mainSignal = null; runlog.log('turn.end', orc('end')); },
  runningChildren: (caller) => orc('pending_children', { caller }),
  childrenOf: (caller) => orc('children_of', { caller }),
  waitForTeam: (ms, signal, quiet) => waitForSettled(orc('pending_children', { caller: 'main' }), ms, quiet === undefined ? SETTLE_MS : quiet, signal),
  reportsMessage: (list) => orc('reports_message', { ids: (list || []).map((a) => a.id) }),
  leadQuestions: () => (talkOn() ? talk.unanswered('main') : []),
  hasMail: () => orc('has_mail', { who: 'main' }),
  takeInbox: () => take('main'),
  noteFromUser(text, read, solo) {
    const hasCb = typeof read === 'function', r = orc('note_from_user', { text, solo, hasCb });
    if (hasCb && r && r.callbackId != null) mailCbs.set(r.callbackId, read); changed(); return Boolean(r && r.ok);
  },
  noteToAgent(text, read) {
    const hasCb = typeof read === 'function', r = orc('note_to_agent', { text, hasCb });
    if (!r || !r.id) return null; if (hasCb && r.callbackId != null) mailCbs.set(r.callbackId, read); runlog.log('message', r.log); step('main', r.step); changed(); if (r.shouldResume) resume(r.id);
    return { id: r.id, name: r.name };
  },
  dropNotes: () => orc('drop_notes'), hasNote: () => orc('has_note'),
  progressNote: () => orc('progress_note', { ctx: { ...ctxBase(), openThreads: talkOn() ? talk.threads().filter((d) => d.status === 'open') : [] } }),
  usage: () => {
    const u = orc('usage', { queueWaited: sched.stats().waited });
    if (Array.isArray(u.steps)) u.steps = u.steps.map((s) => ({ who: s.who, in: s.in, out: s.out, cached: s.cached, ms: s.ms, wait: s.wait, exact: s.exact })); return u;
  },
  scheduler: sched.stats,
  stopAll: (reason = 'stopped by the user') => { for (const c of orc('children_of', { caller: 'main' })) stopAgent(c.id, reason); },
  reset() {
    resets++;
    module.exports.stopAll();
    // a turn of an agent that is no longer pending (a resumed one, one between steps) is stopped too, not left
    // to send its next request into the next team under a reused id
    for (const ab of agentAborts.values()) { try { ab.abort(); } catch {} }
    for (const a of orc('snapshot', { ctx: ctxBase() })) harness.forget(a.id); harness.forget('main'); orc('reset');
    agentMsgs.clear(); agentBrainText.clear(); agentCli.clear(); agentModels.clear(); agentAborts.clear(); mailCbs.clear(); lastActivity.clear(); tasks.reset(); talk.reset(); plans.reset();
    for (const t of handWork.values()) clearTimeout(t); handWork.clear(); pendingHand.clear(); portionFeeds.clear();
    clearTimeout(emitT); emitT = 0; clearTimeout(announceT); announceT = 0; toolsCache.clear(); sched.reset(); changed();
  },
  list: snapshot,
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
