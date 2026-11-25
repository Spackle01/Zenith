'use strict';

// Swarm orchestration driver (thin async Node/Electron adapter over Rust `zenith-swarm`).

const engine = require('./engine.cjs');
const harness = require('./harness/index.cjs');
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
const workspaceMap = require('./workspace-map.cjs');
const portions = require('./portions.cjs');
const rust = require('./rust-bridge.cjs');
const { oneLine } = require('./textutil.cjs');

const WAIT_MAX = 1800, AGENT_HISTORY_MAX = 250000;
const SETTLE_MS = Number(process.env.ZENITH_SETTLE_MS) || 2500;
const PLAN_CHECK_MS = Number(process.env.ZENITH_PLAN_CHECK_MS) || 25000;
const HAND_MS = Number(process.env.ZENITH_HAND_MS) || 1500;
const imageTool = require('./harness/image-tools.cjs').def;
const isDescriber = (c) => /^vision:\d+$/.test(String(c));
const talkOn = () => harness.talkOn();
const label = (name) => '“' + name + '”';

const LOOKING = new Set([
  'read', 'list', 'glob', 'grep', 'web_search', 'image_search', 'brain_search',
  'brain_read', 'brain_list', 'brain_tasks', 'brain_talks', 'board_read',
  'skill_get', 'design_get', 'manager_list', 'manager_get', 'subagent_status',
]);
const looksOnly = (name, args) => LOOKING.has(name) || harness.isLooking(name, args) ||
  (name === 'web_fetch' && !(args && args.save_as)) || /^mcp_.+_(?:tools|resources)$/.test(name);
const SIMPLE_TOOLS = new Set([
  'goal_set', 'blueprint_write', 'board_post', 'board_read', 'team_message', 'decision_grant',
  'team_skills', 'skill_give', 'subagent_status', 'subagent_result', 'subagent_stop', 'subagent_message',
]);

const sched = createScheduler({ log: (type, data) => runlog.log('queue.' + type, data) });
engine.setScheduler(sched);

const agentMsgs = new Map(), agentCli = new Map(), agentModels = new Map(), agentAborts = new Map();
const waiters = new Set(), listeners = new Set(), mailCbs = new Map(), portionFeeds = new Map();
const handWork = new Map(), pendingHand = new Map(), planToldJs = new Set();
const toolsCache = new Map();
let mainModel = null, mainSink = null, mainOpts = {}, mainSignal = null, mainRequest = '';
let emitT = 0, announceT = 0, releasing = Promise.resolve(), planSeq = 0, toolsCacheRev = -1;

const orc = (op, params = {}) => rust.callSync('swarm.orch.' + op, params);
const infoOf = (caller) => orc('info', { caller });
const roleOf = (caller) => infoOf(caller).role || null;
const viaCli = (caller) => {
  const m = caller === 'main' ? mainModel : agentModels.get(caller) || infoOf(caller).model;
  return Boolean(m && m.group === 'subs');
};
const step = (caller, text) => { if (caller === 'main' && mainSink && text) mainSink(text); };

function runMailCbs(cbs) {
  for (const cid of Array.isArray(cbs) ? cbs : []) {
    const fn = mailCbs.get(cid);
    if (!fn) continue;
    mailCbs.delete(cid);
    try { fn(); } catch {}
  }
}

function ctxBase() {
  return {
    root: harness.root() || '', brainOn: Boolean(harness.brainOn()), talkOn: Boolean(talkOn()),
    decisionAvailable: Boolean(decision.available()),
    studio: typeof harness.studio === 'function' ? harness.studio() : 'base',
    planNoteName: talkOn() ? (plans.name() || '') : '', mainActive: Boolean(mainSink),
  };
}

function ctxTodosAndTasks(extra = {}) {
  const allSnap = orc('snapshot', { ctx: ctxBase() });
  const todos = {}, openTasks = {}, freeWork = {}, bOn = Boolean(harness.brainOn());
  for (const a of allSnap) {
    todos[a.id] = harness.todosOf(a.id);
    if (bOn) {
      try { openTasks[a.id] = tasks.openFor(a.id); } catch {}
      try { freeWork[a.id] = tasks.freeFor(a.id); } catch {}
    }
  }
  if (bOn) { try { freeWork.main = tasks.freeFor('main'); } catch {} }
  return { ...ctxBase(), todos, openTasks, freeWork, ...extra };
}

const snapshot = () => orc('snapshot', { ctx: ctxTodosAndTasks() });
const liveJob = () => orc('live_job', { ctx: ctxTodosAndTasks() });
const setActivity = (id, activity) => { if (orc('set_activity', { id, activity }).changed) changed(); };

function changed() {
  for (const w of [...waiters]) w();
  if (emitT) return;
  emitT = setTimeout(() => {
    emitT = 0;
    const s = snapshot();
    for (const fn of listeners) fn(s);
    news.setLive(liveJob());
    news.refresh(false);
  }, 50);
  if (emitT.unref) emitT.unref();
}

function take(who) {
  const res = orc('take_inbox', { who });
  runMailCbs(res.callbacks);
  return res.texts || [];
}

function mail(who, text, fyi = false, read = null, allModes = false) {
  const hasCb = typeof read === 'function';
  const r = orc('mail', { who, text: String(text), fyi: Boolean(fyi), allModes: Boolean(allModes), user: Boolean(hasCb), hasCb });
  if (hasCb && r && r.callbackId != null) mailCbs.set(r.callbackId, read);
  changed();
}

const EMPTY_TOOLS = { defs: [], names: new Set() };
function toolsEntry(caller) {
  const inf = infoOf(caller);
  if (!inf.role || !inf.toolFlags) return EMPTY_TOOLS;
  const rev = plugins.revision();
  if (rev !== toolsCacheRev) { toolsCache.clear(); toolsCacheRev = rev; }
  const f = inf.toolFlags;
  const grant = !f.solo && !f.plan && decision.available() && (caller === 'main' || (inf.role === 'manager' && f.delegate));
  const libRev = typeof library.revision === 'function' ? library.revision() : 0;
  const studio = typeof harness.studio === 'function' ? harness.studio() : 'base';
  const key = `${studio}|${inf.role}|${+f.delegate}|${+f.architect}|${+f.early}|${+f.coach}|${+f.decision}|${+grant}|${+f.plan}|${+f.report}|${+f.solo}|${+f.goal}|${+Boolean(harness.brainOn())}|${+Boolean(talkOn())}|${+f.portion}|${+f.commands}|${libRev}`;
  let hit = toolsCache.get(key);
  if (!hit) {
    const base = caller === 'main' ? mainOpts : { delegate: f.delegate, architect: f.architect, early: f.early, coach: f.coach, portion: f.portion, commands: f.commands };
    const defs = harness.defsFor(inf.role, { ...base, decision: f.decision, grant });
    hit = { defs, names: new Set(defs.map((d) => d.name)) };
    toolsCache.set(key, hit);
  }
  return hit;
}
const toolsOf = (caller) => toolsEntry(caller).defs;

const listName = (ref) => String((ref && ref.path) || '').replace(/^.*\//, '').replace(/\.md$/i, '');
tasks.setAgents({
  alive: (id) => (id === 'main' || id === 'user' ? true : infoOf(id).isPending),
  resolve: (ref) => { const r = orc('subagent_status', { caller: 'main', args: { agent: ref }, ctx: ctxBase() }); return r && !r.error && r.id ? r.id : ''; },
});
tasks.setHook((ev) => {
  if (ev.type === 'changed') { harness.pushTodos(); changed(); return; }
  if (!ev.to || ev.to === 'user' || ev.to === ev.by) return;
  const snap = orc('snapshot', { ctx: ctxBase() });
  const hit = snap.find((x) => x.id === ev.by);
  const whoBy = ev.by === 'main' ? 'the lead' : hit ? ev.by + ' ' + label(hit.name) : String(ev.by);
  if (ev.type === 'assigned') mail(ev.to, 'Note from Zenith: ' + whoBy + ' gave you ' + ev.id + ' in [[' + listName(ev.ref) + ']]: ' + oneLine(ev.text, 160) + '. brain_task claim it when you start it.', true);
  else if (ev.type === 'ready') mail(ev.to, 'Note from Zenith: ' + ev.id + ' in [[' + listName(ev.ref) + ']] can be taken now (' + ev.because.join(', ') + ' done): ' + oneLine(ev.text, 160), true);
});
userInstructions.onChange((text) => orc('standing_changed', { text }));

function planNote(by, change) {
  if (!talkOn()) return null;
  try {
    const t = orc('export_team');
    if (!t.version) return null;
    const snap = orc('snapshot', { ctx: ctxBase() });
    const hit = snap.find((x) => x.id === t.structureBy);
    const whoSb = !t.structureBy ? '' : t.structureBy === 'main' ? 'the lead' : hit ? t.structureBy + ' ' + label(hit.name) : t.structureBy;
    const ref = plans.save({
      request: mainRequest, goal: t.goal, success: t.success, version: t.version, plan: t.plan,
      structure: t.structure, structureBy: t.structure ? whoSb : '',
      shared: (t.shared || []).map((s) => ({ path: s.path, owner: s.owner === 'main' ? 'lead' : s.owner })), change, by,
    });
    if (ref) talk.setPlan(ref.name);
    return ref;
  } catch { return null; }
}

const later = (key, fn) => {
  clearTimeout(handWork.get(key));
  const t = setTimeout(() => { handWork.delete(key); try { fn(); } catch {} }, HAND_MS);
  if (t.unref) t.unref();
  handWork.set(key, t);
};
function adoptPlan() {
  if (!talkOn()) return;
  const r = plans.read();
  if (!r || !r.plan) return;
  const res = orc('adopt_plan', { plan: r.plan, structure: r.structure || '' });
  if (!res.changed) return;
  planNote('user', res.planChange); step('main', res.step);
  runlog.log('blueprint', { version: res.version, by: 'user', chars: res.planChars });
  changed();
}
function deliverHand(name) {
  const p = pendingHand.get(name);
  pendingHand.delete(name);
  if (!p || !talkOn()) return;
  const res = orc('deliver_hand', { name, topic: p.t.topic, entries: p.entries, threadPeople: talk.peopleOf(p.t.ref) });
  step('main', res.step); changed();
}
brain.onWrite((ev) => {
  if (ev.by !== '' || !talkOn()) return;
  if (brain.isPlanNote(ev.path) && plans.isPlan(ev.brain, ev.path)) return later('plan', adoptPlan);
  if (!brain.isTalkNote(ev.path)) return;
  const t = talk.isThread(ev.brain, ev.path), added = t ? talk.userEntries(t.ref, ev.body) : [];
  if (!added.length) return;
  const name = ev.path.replace(/^.*\//, '').replace(/\.md$/i, '');
  const had = pendingHand.get(name);
  pendingHand.set(name, { t, entries: [...(had ? had.entries : []), ...added] });
  later('thread:' + name, () => deliverHand(name));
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

function waitLoop(targetIds, ms, who, evalFn, signal, fallback = undefined) {
  return new Promise((done) => {
    const began = Date.now();
    let t = 0;
    const end = (v) => { waiters.delete(check); clearTimeout(t); if (signal) signal.removeEventListener('abort', aborted); done(v); };
    const aborted = () => end(fallback);
    const check = () => {
      const ws = orc('wait_state', { targetIds, who });
      const res = evalFn(ws, began);
      if (res !== undefined) end(res);
    };
    t = setTimeout(aborted, ms);
    waiters.add(check);
    if (signal) signal.addEventListener('abort', aborted, { once: true });
    check();
  });
}
const waitAny = (targetIds, ms, who, signal) => waitLoop(targetIds, ms, who, (ws) => ((ws.anyEnded || ws.urgent || (signal && signal.aborted)) ? null : undefined), signal, null);
const waitFor = (targetIds, ms, who, signal) => waitLoop(targetIds, ms, who, (ws) => (ws.allEnded ? true : ws.urgent ? 'message' : (signal && signal.aborted) ? false : undefined), signal, false);
const waitForSettled = (list, ms, quietMs, signal) => waitLoop(list.map((a) => a.id), ms, 'main', (ws, began) => {
  if (ws.allEnded) return true;
  if (ws.urgent) return 'message';
  if (signal && signal.aborted) return false;
  const q = Math.max(0, Number(quietMs) || 0);
  if (ws.lastSettleAt > began && ws.nowMs - ws.lastSettleAt >= q) return 'settled';
}, signal, false);

function announce() {
  if (announceT) return;
  announceT = setTimeout(() => { announceT = 0; if (orc('announce_flush') > 0) changed(); }, 300);
  if (announceT.unref) announceT.unref();
}

function cleanupAgentMaps(id, abort = false) {
  const ab = agentAborts.get(id);
  agentAborts.delete(id);
  if (abort && ab) { try { ab.abort(); } catch {} }
  agentMsgs.delete(id);
  harness.forget(id);
}

function finish(id, status, error) {
  const eff = orc('finish', { id, status, error });
  if (!eff) return;
  agentAborts.delete(id);
  if (eff.forget) { agentMsgs.delete(id); harness.forget(id); }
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
  const stopped = orc('stop_agent', { id, reason });
  for (const s of stopped) {
    cleanupAgentMaps(s.id, true);
    runlog.log('agent.stopped', { id: s.id, name: s.name, secs: s.secs, why: s.why || undefined });
    if (harness.brainOn()) { try { tasks.finish(s.id, 'stopped', s.why || 'stopped'); } catch {} }
    closeAsks(s.id, 'was stopped');
  }
  if (stopped.length) changed();
}

async function applyFx(fx) {
  for (const s of fx.steps || []) step('main', s);
  for (const [k, v] of fx.logs || []) runlog.log(k, v);
  for (const s of fx.stopped || []) {
    cleanupAgentMaps(s.id, true);
    runlog.log('agent.stopped', { id: s.id, name: s.name, secs: s.secs, why: s.why || undefined });
  }
  if (fx.planNote) planNote(fx.planNote.by, fx.planNote.change);
  for (const rid of fx.resumeIds || []) resume(rid);
  if (fx.changed) changed();
  if (fx.release) await release();
  return fx.result;
}

async function run(id) {
  orc('mark_running', { id });
  changed();
  for (;;) {
    const msgs = agentMsgs.get(id) || [];
    agentMsgs.set(id, msgs);
    const fresh = take(id);
    for (const c of fresh) msgs.push({ role: 'user', content: c });
    const ab = new AbortController();
    agentAborts.set(id, ab);
    let text, history = null;
    const inf = infoOf(id);
    const list = await catalog.roster();
    const sys = orc('prompt_for', { id, ctx: {
      ...ctxBase(), standing: userInstructions.get(), projectNotes: harness.projectNotes(), skills: library.skills(),
      compactSkills: inf.toolFlags && inf.toolFlags.delegate ? library.compactSkillList(mainRequest, { brain: harness.brainOn() }) : '',
      rosterText: inf.toolFlags && inf.toolFlags.delegate ? catalog.rosterText(list, inf.model, null) : '',
      environment: harness.environment(),
      brainPromptManager: harness.brainPrompt({ full: true, role: 'manager' }),
      brainPromptWorker: harness.brainPrompt({ full: false, role: 'worker' }),
    } });
    const cli = agentCli.get(id) || {};
    agentCli.set(id, cli);
    try {
      const snap = orc('snapshot', { ctx: ctxBase() }).find((x) => x.id === id) || {};
      if (!infoOf(id).isWorking) return;
      text = await engine.turn({
        model: inf.model, effort: inf.effort, sys, messages: msgs, caller: id, session: snap.id || id,
        cli, resumeInput: fresh.join('\n\n'), replay: true, priority: 0, tools: toolsOf(id), signal: ab.signal,
        onUsage: (u) => noteUsage(id, u), onText: () => setActivity(id, 'writing'), onThink: () => setActivity(id, 'thinking'),
        inbox: () => { const m = take(id); for (const c of m) msgs.push({ role: 'user', content: c }); return m; },
        callTool: (name, args, signal, ctx) => call(id, name, args, signal, ctx), parallel: looksOnly,
        onRetry: () => setActivity(id, 'retrying'), onSumUp: () => setActivity(id, 'summing up'), onHistory: (h) => { history = h; },
      });
    } catch (e) {
      if (!infoOf(id).isWorking) return;
      const message = (e && e.message) || 'Failed.';
      const limited = catalog.noteFailure((inf.model && inf.model.provider) || '', message);
      const fp = orc('failover_prep', { id, message, roster: await catalog.roster(), ctx: ctxBrief(id) });
      if (fp && fp.ok) {
        agentModels.set(id, fp.model); agentCli.set(id, {}); harness.forget(id);
        agentMsgs.set(id, [{ role: 'user', content: fp.prompt }]);
        runlog.log('agent.failover', fp.log); step('main', fp.step); changed();
        continue;
      }
      if (!infoOf(id).isWorking) return;
      return finish(id, 'failed', message + (limited ? ' This provider is at its usage limit: start the work again on a model of another provider.' : ''));
    }
    if (!infoOf(id).isWorking) return;
    if (history) agentMsgs.set(id, history); else msgs.push({ role: 'assistant', content: text || '(no report)' });
    const ev = orc('after_turn', { id, text: String(text || ''), publishNudgeMs: Number(process.env.ZENITH_PUBLISH_NUDGE_MS) || 0, waitMaxSecs: WAIT_MAX });
    if (typeof ev.autoPublish === 'string') { orc('publish_structure', { root: harness.root() || '', id, text: ev.autoPublish, note: '', ctx: ctxBase() }); release(); }
    if (Array.isArray(ev.waitingOnIds) && ev.waitingOnIds.length && !ev.hasUrgentInbox) {
      setActivity(id, 'waiting'); await waitFor(ev.waitingOnIds, WAIT_MAX * 1000, id);
      if (!infoOf(id).isWorking) return;
    }
    const reports = orc('reports_message', { ids: orc('children_of', { caller: id }).map((c) => c.id) });
    if (reports) mail(id, reports);
    const afterWait = orc('after_turn', { id, text: String(text || ''), waitMaxSecs: WAIT_MAX });
    if (Array.isArray(afterWait.waitingOnIds) && afterWait.waitingOnIds.length && !afterWait.hasUrgentInbox) {
      mail(id, 'Still running after ' + Math.round(WAIT_MAX / 60) + ' minutes: ' + afterWait.waitingOnIds.join(', ') + '. Check on them, steer them, or finish without them and say so in your report.');
    }
    const infNow = infoOf(id), curSnap = { id, name: infNow.name || inf.name, report: ev.report || '' };
    if (!orc('has_mail', { who: id }) && (infNow.hookStops || 0) < 2 && hooks.has('SubagentStop')) {
      const v = await hooks.subagentStop(curSnap, curSnap.report, (infNow.hookStops || 0) > 0, { root: harness.root(), signal: ab.signal, session: 'zenith-' + id });
      if (!infoOf(id).isWorking) return;
      if (v.block) orc('hook_stop_inc', { id, kind: 'stop', block: v.block });
    }
    if (!orc('has_mail', { who: id }) && (infNow.idleStops || 0) < 2 && hooks.has('TeammateIdle')) {
      const v = await hooks.teammateIdle(curSnap, { root: harness.root(), signal: ab.signal, session: 'zenith-' + id });
      if (!infoOf(id).isWorking) return;
      if (v.block) orc('hook_stop_inc', { id, kind: 'idle', block: v.block });
    }
    if (!orc('has_mail', { who: id })) {
      const openNote = orc('open_items_note', { id, ctx: ctxTodosAndTasks() });
      const unansNote = !openNote && talkOn() ? orc('unanswered_note', { id, talkOn: true, unanswered: talk.unanswered(id) }) : '';
      if (openNote || unansNote) mail(id, openNote || unansNote);
    }
    if (orc('has_mail', { who: id })) { setActivity(id, 'thinking'); continue; }
    orc('clear_inbox', { id });
    return finish(id, /^\s*BLOCKED:/i.test(String(text || '')) ? 'blocked' : 'done');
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
  if (prep.skip) return;
  if (prep.failNoModel) return finish(id, 'failed', 'No model is available.');
  if (harness.brainOn()) tasks.begin(id);
  agentModels.set(id, prep.model);
  const existingFork = agentMsgs.get(id);
  agentMsgs.set(id, existingFork && existingFork.length ? [...existingFork, { role: 'user', content: prep.messageContent }] : [{ role: 'user', content: prep.messageContent }]);
  step('main', prep.step); runlog.log('agent.start', prep.log);
  announce(); run(id);
}

function release() {
  releasing = releasing.then(async () => { for (const id of orc('release_ready')) await start(id).catch(() => {}); }).catch(() => {});
  return releasing;
}

function resume(id) {
  const hadMsgs = Boolean(agentMsgs.get(id) && agentMsgs.get(id).length);
  if (!hadMsgs) agentCli.set(id, {});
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
      const root = harness.root();
      const pst = meta.output && root ? portions.status(root, meta.all, meta.output) : null;
      const st = orc('portion_step_next', { jobId, missing: pst ? pst.todo : null, doneCount: pst ? pst.done.length : null });
      if (st.action === 'continue') continue;
      if (st.action === 'spawn') {
        try {
          const roster = await catalog.roster();
          const c = orc('portion_worker_commit', {
            jobId, n: st.n, items: st.items,
            brief: portions.brief({ task: st.task, items: st.items, n: st.n, of: st.portionsTotal, output: st.output, goal: st.goal }),
            commands: st.commands, rawModel: st.rawModel,
            ctx: { ...ctxBase(), presets: library.presets(), skills: library.skills(), roster },
            limitedProviders: roster.filter((r) => catalog.isLimited(r.provider)).map((r) => r.provider),
          });
          if (c.error) throw new Error(c.error);
          runlog.log('agent.create', c.log); await release();
        } catch (e) { orc('portion_spawn_error', { jobId, items: st.items, error: (e && e.message) || 'could not start' }); }
        continue;
      }
      if (st.action === 'next_round') { runlog.log('portions.round', { id: jobId, round: st.round, items: st.items, portions: st.portions }); continue; }
      if (st.action === 'finish') { runlog.log('portions.end', st.log); finish(jobId, 'done'); }
      break;
    }
    changed();
  }).catch(() => {});
  portionFeeds.set(jobId, next);
  return next;
}

async function ctxDraftData() {
  const roster = await catalog.roster();
  return { ctx: { ...ctxBase(), presets: library.presets(), skills: library.skills(), roster }, limitedProviders: [...new Set(roster.map((m) => m.provider).filter((p) => catalog.isLimited(p)))] };
}

async function planCheck(specs, goalText, planKey) {
  if (process.env.ZENITH_PLAN_CHECK === '0' || !mainRequest) return null;
  const managers = (specs || []).filter((s) => s && s.role === 'manager');
  if (!managers.length) return null;
  const key = planKey || managers.map((s) => s.name.toLowerCase()).sort().join('|');
  if (planToldJs.has(key)) return null;
  const began = Date.now(), ctrl = new AbortController(), stop = () => ctrl.abort();
  if (mainSignal) mainSignal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, PLAN_CHECK_MS);
  let extra = [];
  try {
    const list = await catalog.roster().catch(() => []);
    const rank = { low: 0, medium: 1, high: 2 };
    const cheap = (g) => list.filter((m) => m.group === g).sort((x, y) => (rank[x.level] ?? 1) - (rank[y.level] ?? 1))[0];
    const model = cheap('api') || cheap('subs') || mainModel;
    if (!model) return null;
    const ask = 'The user asked: ' + oneLine(mainRequest, 1500) + '\nThe goal: ' + (oneLine(goalText || orc('export_team').goal, 600) || '(none yet)') +
      '\nThe managers of the plan:\n' + managers.map((s) => '- ' + s.name + (s.preset ? ' [' + s.preset + ']' : '') + ': ' + oneLine(s.task, 320)).join('\n');
    const caller = 'plancheck:' + (++planSeq);
    const text = await engine.turn({ model, sys: P.PLAN_JUDGE, messages: [{ role: 'user', content: ask }], caller, session: caller, signal: ctrl.signal, tools: null, priority: 800, cli: {} });
    const json = /\{[\s\S]*\}/.exec(String(text || ''));
    const got = json ? JSON.parse(json[0]) : null;
    if (!got || !Array.isArray(got.extra)) return null;
    const names = new Set(managers.map((s) => s.name.toLowerCase()));
    extra = got.extra.filter((x) => x && typeof x.name === 'string' && names.has(x.name.toLowerCase().trim())).map((x) => ({ name: x.name.trim(), why: oneLine(x.why, 160) }));
  } catch { return null; }
  finally { clearTimeout(timer); if (mainSignal) mainSignal.removeEventListener('abort', stop); }
  runlog.log('plan.check', { managers: managers.map((s) => s.name), extra, ms: Date.now() - began });
  if (!extra.length) return null;
  planToldJs.add(key); orc('record_plan_told', { key });
  return { error: 'Not started: held against what the user asked (' + oneLine(mainRequest, 300) + '), ' + extra.map((x) => '“' + x.name + '”' + (x.why ? ' (' + x.why + ')' : '')).join(', ') + (extra.length > 1 ? ' make' : ' makes') + ' something they did not ask for. Start only what that needs. If a success_when check cannot be met without it, keep it and name that check in its task. Then send the same call again' + (specs.length > 1 ? ' (nothing was started)' : '') + '.' };
}

async function runSubagentSpawn(sub, caller, args, ctx) {
  let history = null;
  if (sub === 'fork') {
    const raw = ctx && typeof ctx.history === 'function' ? ctx.history() : [];
    history = Array.isArray(raw) ? raw.filter((m) => m && typeof m === 'object' && m.role !== 'system') : [];
    for (let i = history.length - 1; i >= 0; i--) {
      const m = history[i];
      if (m.role !== 'assistant' || !Array.isArray(m.tool_calls) || !m.tool_calls.length) continue;
      const ans = new Set(history.slice(i + 1).filter((x) => x.role === 'tool').map((x) => x.tool_call_id));
      if (!m.tool_calls.every((c) => ans.has(c.id))) history = history.slice(0, i);
      break;
    }
    if (!history.length) return { error: 'Nothing to hand on: this model keeps its conversation in its own program, or it has none yet. Start the agent with subagent_spawn and a full task instead.' };
  }
  const { ctx: dCtx, limitedProviders } = await ctxDraftData();
  const prep = orc('spawn_prepare', { caller, args, ctx: { ...dCtx, ...ctxTodosAndTasks() }, limitedProviders });
  if (prep.error) return { error: prep.error };
  if (prep.needPlanCheck) { const pc = await planCheck(prep.planCheckSpecs, null, prep.planKey); if (pc) return pc; }
  const res = orc('spawn_commit', { caller, args, ctx: { ...dCtx, ...ctxTodosAndTasks() }, limitedProviders, hasFork: Boolean(history), forkLen: history ? history.length : 0 });
  if (res.error) return { error: res.error };
  if (history) agentMsgs.set(res.id, JSON.parse(JSON.stringify(history)));
  runlog.log('agent.create', res.log);
  let listed = null;
  if (harness.brainOn()) {
    try {
      if (caller === 'main') listsFor([res.agentSpec]);
      else { listed = tasks.forWorker(caller, { id: res.agentSpec.id, name: res.agentSpec.name, task: res.agentSpec.task, needs: res.agentSpec.needs }); if (listed) orc('set_task_file', { id: res.id, file: listed.name }); }
    } catch { listed = null; }
  }
  await release();
  const after = orc('describe_after_release', { ids: [res.id], caller, isTeamStart: false, reproach: Boolean(res.reproach), ctx: ctxTodosAndTasks() });
  const desc = after && after.describe ? after.describe : res.describe;
  const out = listed ? { ...desc, task_list: '[[' + listed.name + ']] ' + listed.ids.join(', ') } : desc;
  out.running = after && after.running != null ? after.running : res.running;
  if (after && after.free) out.free = after.free; else if (after && after.note) out.note = after.note;
  if (res.ignoredBeside) out.note = (out.note ? out.note + ' ' : '') + res.ignoredBeside;
  return out;
}

async function runAsyncTool(caller, name, args, signal, ctx) {
  if (name === 'subagent_spawn' || name === 'subagent_fork') return runSubagentSpawn(name.slice(9), caller, args, ctx);
  if (name === 'subagent_wait') {
    const prep = orc('subagent_wait_prep', { caller, args, ctx: ctxTodosAndTasks() });
    if (prep.error || prep.immediate) return prep.immediate || prep;
    if (prep.step) step(caller, prep.step);
    if (caller !== 'main') setActivity(caller, 'waiting');
    if (prep.shouldAwait) await waitAny(prep.openIds, prep.timeoutMs, caller, signal);
    if (caller !== 'main' && infoOf(caller).isWorking) setActivity(caller, 'thinking');
    const after = orc('subagent_wait_after', { caller, listIds: prep.listIds, ctx: ctxTodosAndTasks() });
    runMailCbs(after.callbacks);
    return after.out;
  }
  if (name === 'team_wait') {
    const prep = orc('tool_team_wait_prep', { caller, args, talkOn: Boolean(talkOn()) });
    if (prep.error) return prep;
    if (prep.pending) {
      orc('tool_team_wait_set', { id: caller, waitingFor: prep.targetId, activity: 'Waiting for ' + label(prep.targetName) });
      await waitFor([prep.targetId], prep.timeoutMs, caller, signal);
      orc('tool_team_wait_set', { id: caller, waitingFor: '', activity: infoOf(caller).isWorking ? (prep.prevActivity || 'thinking') : '' });
    }
    return orc('tool_team_wait_result', { caller, targetId: prep.targetId });
  }
  if (name === 'team_start') {
    const { ctx: dCtx, limitedProviders } = await ctxDraftData();
    const prep = orc('team_start_prepare', { caller, args, ctx: dCtx, limitedProviders });
    if (prep.error) return prep;
    if (prep.needPlanCheck) { const pc = await planCheck(prep.planCheckSpecs, prep.goalText, prep.planKey); if (pc) return pc; }
    const res = orc('team_start_commit', { args, ctx: dCtx, limitedProviders });
    if (res.error) return res;
    runlog.log('goal.set', { ...res.goalLog, by: 'team_start' }); runlog.log('team.start', res.startLog); step('main', res.step);
    const job = listsFor(res.managerSpecs);
    planNote('lead', res.planChange);
    await release();
    const after = orc('describe_after_release', { ids: res.madeIds, caller: 'main', isTeamStart: true, reproach: false, ctx: ctxBase() });
    return {
      blueprint: res.blueprint,
      managers: after && Array.isArray(after.managers) ? after.managers : res.managers,
      ...(job ? { task_lists: 'Job list: [[' + job.master.name + ']]; each manager has its own list for workers (read with brain_tasks).' } : {}),
      note: (after && after.laneNote ? after.laneNote + ' ' : '') +
        'Team at work. Call subagent_wait for incoming reports/messages; queued agents start by themselves. The user follows the job in the news column: post its first block with news_post now (the plan as steps, say), before you wait.' +
        (res.ignoredBeside ? ' ' + res.ignoredBeside : '') +
        (res.goalFallback ? ' You gave no goal, so the user\'s request stands as the goal; set goal and success_when via blueprint_write.' : ''),
    };
  }
  if (name === 'team_portions') {
    const root = harness.root(), task = typeof args.task === 'string' ? args.task.trim() : '';
    const patterns = (Array.isArray(args.items) ? args.items : String(args.items || '').split('\n')).map((x) => String(x).trim()).filter(Boolean);
    if (!root) return { error: 'Not started: no workspace folder is open.' };
    if (!task) return { error: 'Not started: say what one worker does with each item (task).' };
    if (!patterns.length) return { error: 'Not started: name the items (items): files, folders or globs such as "dataset/**/*.png".' };
    const tpl = portions.checkTemplate(args.output);
    if (!tpl.ok) return { error: 'Not started: ' + tpl.error };
    const found = await portions.expand(root, patterns);
    if (found.outside.length) return { error: 'Not started: ' + found.outside.join(', ') + ' is outside the workspace; portions work on files of the workspace.' };
    if (!found.items.length) return { error: 'Not started: nothing matches ' + patterns.join(', ') + '. Look with list or glob and send the call again.' };
    const st = portions.status(root, found.items, tpl.template);
    const { ctx: dCtx, limitedProviders } = await ctxDraftData();
    const res = orc('team_portions_init', {
      caller, args, patterns, todoItems: st.todo, allItems: found.items, alreadyDone: st.done.length,
      output: tpl.template, truncated: Boolean(found.truncated), missing: found.missing || [], ctx: dCtx, limitedProviders,
    });
    if (!res.ok) return res;
    runlog.log('goal.set', res.goalLog); runlog.log('portions.start', res.startLog); step('main', res.step);
    portionFeed(res.jobId); changed();
    return res.result;
  }
  if (name === 'brain_talk') {
    if (!talkOn()) return { error: 'Brain mode is off here: use board_post and team_message.' };
    const tg = orc('talk_targets', { caller, raw: args.to }), inf = infoOf(caller), was = args.topic ? talk.find(String(args.topic).trim()) : null;
    if (tg.error) return tg;
    let ids = tg.ids;
    if (!ids.length && !tg.all && !(was && talk.peopleOf(was.ref).some((p) => p !== (caller === 'main' ? 'lead' : caller)))) ids = inf.hasParent && inf.parent ? [inf.parent] : [];
    const ro = orc('talk_reopen_check', { caller, ids });
    if (ro.error) return ro;
    const posted = talk.post({ from: caller, name: inf.name || '', who: caller === 'main' ? 'lead' : caller + ' ' + label(inf.name), topic: oneLine(args.topic, 60), text: String(args.text || '').trim(), to: [...ro.ids, ...ro.gone, ...(tg.all ? ['all'] : [])], decide: args.decide === true, key: args.key });
    if (!posted.ok) return { error: posted.error };
    for (const gid of ro.gone) talk.dropAsks(gid);
    const res = orc('talk_commit', { caller, args, ids: ro.ids, all: tg.all, back: ro.back, gone: ro.gone, posted });
    for (const s of res.steps || []) step('main', s);
    for (const bid of res.resumeIds || []) resume(bid);
    runlog.log('talk', res.log); changed();
    return res.result;
  }
  if (name === 'brain_talks') {
    if (!talkOn()) return { error: 'Brain mode is off here: use board_read.' };
    const topic = typeof args.topic === 'string' ? args.topic.trim() : '';
    if (topic) { const r = talk.read(topic); return r.error ? { error: r.error } : r.text; }
    const pn = plans.name() || '';
    return [orc('tool_board_read', { talkOn: true, planNoteName: pn }), pn ? '# The plan note\n[[' + pn + ']] holds the blueprint with the reason for every change.' : '', talk.overview() || '# Threads\n(no thread yet: start one with brain_talk)'].filter(Boolean).join('\n\n');
  }
  if (name === 'news_post') {
    const inf = infoOf(caller);
    if (caller !== 'main' && inf.role !== 'manager') return { error: 'Only the lead and the managers write news: report to your manager, who posts it.' };
    const r = news.post(caller, inf.name || 'Lead', args || {});
    if (r.error) return { error: r.error };
    runlog.log('news', { by: caller, key: r.key || r.removed, template: r.template, created: r.created, count: r.count, from: r.bound || undefined });
    if (r.removed) return 'Removed "' + r.removed + '". ' + r.count + ' of ' + news.MAX_ITEMS + ' blocks in the column.';
    return (r.created ? 'Posted' : 'Updated') + ' "' + r.key + '" (' + r.template + '). ' + r.count + ' of ' + r.cap + ' blocks in the column.' +
      (r.bound ? (r.waiting ? ' Connected to ' + String((args && args.from) || '').slice(0, 80) + ': it shows as soon as there is something to show.' : ' Live: it follows ' + String((args && args.from) || '').slice(0, 80) + ' by itself, do not repost it.') : '') +
      (r.dropped ? ' Your oldest block "' + r.dropped + '" was replaced to make room; update a block you have instead of starting a new one.' : '') +
      ' Yours: ' + r.mine.join(', ') + '.' + (r.crowded ? ' The column is nearly full: drop (drop: true) what is outdated or done with before you add more.' : '');
  }
  return null;
}

news.configure({
  alive: (by) => orc('news_alive', { by, mainActive: Boolean(mainSink) }),
  source: (kind, by) => orc('news_source', { kind, by, ctx: ctxTodosAndTasks() }),
});

const TEAM_OR_SUB = new Set(['subagent_spawn', 'subagent_fork', 'subagent_wait', 'team_wait', 'team_start', 'team_portions', 'brain_talk', 'brain_talks', 'news_post']);
const hookTools = () => harness.defsFor('main', { plan: true }).filter((d) => d.name !== 'todo_write' && d.name !== 'ask_user');

async function call(caller, name, args, signal, ctx) {
  if (isDescriber(caller)) return name === 'view_image' ? harness.call(caller, name, args, signal) : { error: 'The tool ' + name + ' is not available here.' };
  if (caller === 'hook') return hookTools().some((d) => d.name === name) ? harness.call(caller, name, args, signal || mainSignal) : { error: 'The tool ' + name + ' is not available here.' };
  const inf = infoOf(caller);
  if (!inf.role) return { error: 'Unknown agent.' };
  name = String(name || '').replace(/^mcp__zenith__/, '');
  args = args && typeof args === 'object' ? args : {};
  if (!toolsEntry(caller).names.has(name)) return { error: 'The tool ' + name + ' is not available here.' };
  if (!signal) signal = caller === 'main' ? mainSignal : agentAborts.get(caller)?.signal;
  const roster = caller === 'main' && name === 'write' ? await catalog.roster().catch(() => []) : [];
  const pre = orc('pre_call', { caller, name, args, ctx: ctxBase(), gateEnabled: process.env.ZENITH_GOAL_GATE !== '0', publishNudgeMs: Number(process.env.ZENITH_PUBLISH_NUDGE_MS) || 0, hasRoster: roster.length > 0 });
  if (pre.nudgeLog) runlog.log('publish.nudge', pre.nudgeLog);
  if (pre.deny) return { error: pre.deny };

  let result;
  const hookNotes = [], began = Date.now();
  if (SIMPLE_TOOLS.has(name)) {
    try {
      result = await applyFx(orc('simple_tool', {
        name, caller, args, ctx: { ...ctxBase(), ...ctxTodosAndTasks(), skills: library.skills() },
        decisionAvail: Boolean(decision.available()), talkOn: Boolean(talkOn()), planNoteName: plans.name() || '',
      }));
    } catch (e) { result = { error: (e && e.message) || 'The tool failed.' }; }
  } else if (TEAM_OR_SUB.has(name)) {
    try { result = await runAsyncTool(caller, name, args, signal, ctx || {}); } catch (e) { result = { error: (e && e.message) || 'The tool failed.' }; }
  } else {
    const hooked = hooks.any(), hCtx = { root: harness.root(), signal, session: 'zenith-' + caller };
    if (hooked) {
      const before = await hooks.pre(caller, name, args, hCtx);
      if (before.deny) return { error: 'A plugin hook stopped this call: ' + before.deny };
      if (before.context) hookNotes.push('Note from a plugin hook: ' + before.context);
      if (before.args) { args = before.args; const rePre = orc('pre_call', { caller, name, args, ctx: ctxBase(), gateEnabled: false, hasRoster: false }); if (rePre.deny) return { error: rePre.deny }; }
      if (hooks.has('TaskCompleted')) {
        const selfObj = caller === 'main' ? { id: 'main', name: mainOpts.solo ? 'the agent' : 'the lead' } : { id: caller, name: inf.name };
        for (const t of orc('steps_completed_by', { caller, name, args, prevTodos: harness.todosOf(caller) })) {
          const v = await hooks.taskCompleted(selfObj, t, hCtx);
          if (v.block) return { error: 'A plugin hook does not accept "' + t.subject + '" as completed yet: ' + v.block.replace(/[s.!?]+$/, '') + '. Do what it asks, then tick it off again.' };
          if (v.context) hookNotes.push('Note from a plugin hook: ' + v.context);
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
      if (a.output !== undefined) result = a.output;
      if (a.feedback) hookNotes.push('A plugin hook has this to say about what you just did: ' + a.feedback);
      if (a.context) hookNotes.push('Note from a plugin hook: ' + a.context);
    }
  }
  const ok = !(result && typeof result === 'object' && result.error);
  runlog.log('tool', { by: caller, name, ms: Date.now() - began, path: typeof args.path === 'string' ? args.path.split(/[\r\n]/)[0].replace(/\\/g, '/').slice(0, 200) : undefined, failed: ok ? undefined : oneLine(result.error, 160) });
  if (ok) {
    const sh = orc('shelve_info', { caller, name, args, result });
    if (sh) { try { const r = news.shelf(sh.by, sh.who, sh.entries); if (r) runlog.log('news', { by: caller, key: 'shelf', template: 'files', created: r.created, count: r.count, auto: name }); } catch {} }
  }
  const post = orc('post_call', { caller, name, args, ok, viaCli: viaCli(caller), root: harness.root() || '', extraNotes: hookNotes });
  runMailCbs(post.callbacks);
  if (!post.notes || !post.notes.length) return result;
  return typeof result === 'string' ? result + '\n\n[Read before you continue]\n' + post.notes.join('\n\n') : { ...(result && typeof result === 'object' ? result : { result }), read_before_you_continue: post.notes };
}

hooks.setAsk(async (text, { tools, signal }) => (mainModel ? engine.turn({
  model: mainModel, sys: tools ? P.HOOK_AGENT : P.HOOK_PROMPT, messages: [{ role: 'user', content: text }], caller: 'hook',
  session: 'hook-' + Date.now().toString(36), signal, tools: tools ? hookTools() : null, priority: 900,
  callTool: (toolName, toolArgs, sig) => (tools ? call('hook', toolName, toolArgs, sig) : { error: 'No tools are available for this hook.' }),
}) : ''));
engine.setTools((caller) => (roleOf(caller) ? toolsOf(caller) : caller === 'hook' ? hookTools() : isDescriber(caller) ? [imageTool] : []), call);

const noteUsage = (who, u) => { const r = orc('note_usage', { who, usage: u }); if (r && r.by) runlog.log('queue.wait', { by: r.by, ms: r.ms, queued: sched.stats().queued }); };
const exportAgents = () => orc('export_agents').map((rec) => {
  const msgs = agentMsgs.get(rec.id) || [];
  let size = 0; try { size = JSON.stringify(msgs).length; } catch { size = Infinity; }
  return { ...rec, cli: agentCli.get(rec.id) || {}, messages: size <= AGENT_HISTORY_MAX ? msgs : [msgs[0], { role: 'assistant', content: rec.report || '(no report)' }].filter(Boolean) };
});

function restoreAgents(list, saved) {
  const n = orc('restore_agents', { list: Array.isArray(list) ? list : [], saved: saved || null });
  if (n && Array.isArray(list)) {
    const ids = new Set(orc('snapshot', { ctx: ctxBase() }).map((s) => s.id));
    for (const r of list) {
      if (!r || !ids.has(r.id)) continue;
      agentMsgs.set(r.id, Array.isArray(r.messages) ? r.messages.filter((m) => m && typeof m === 'object' && typeof m.role === 'string') : []);
      agentCli.set(r.id, r.cli && typeof r.cli === 'object' ? r.cli : {});
      if (r.model) agentModels.set(r.id, r.model);
    }
    changed();
  }
  return n;
}

module.exports = {
  call, parallel: looksOnly, toolsOf, planCheck, exportAgents, restoreAgents, noteUsage,
  loadOf: (m) => orc('load_of', { provider: m.provider, id: m.id }),
  stateNote: () => orc('state_note', { talkOn: Boolean(talkOn()) }),
  teamSnapshot: () => orc('team_snapshot', { ctx: { ...ctxBase(), runningJobs: harness.jobs() } }),
  exportTeam: () => orc('export_team'),
  teamSignature: () => orc('team_signature', { runningJobsCount: harness.jobs().filter((j) => j.status === 'running').length, msgCounts: Object.fromEntries([...agentMsgs.entries()].map(([id, m]) => [id, m.length])) }),
  begin(model, sink, opts, signal, request) {
    mainModel = model; mainSink = sink || null; mainOpts = opts || {}; mainSignal = signal || null;
    mainRequest = typeof request === 'string' ? request.trim().slice(0, 8000) : '';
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
    if (hasCb && r && r.callbackId != null) mailCbs.set(r.callbackId, read);
    changed(); return Boolean(r && r.ok);
  },
  noteToAgent(text, read) {
    const hasCb = typeof read === 'function', r = orc('note_to_agent', { text, hasCb });
    if (!r || !r.id) return null;
    if (hasCb && r.callbackId != null) mailCbs.set(r.callbackId, read);
    runlog.log('message', r.log); step('main', r.step); changed();
    if (r.shouldResume) resume(r.id);
    return { id: r.id, name: r.name };
  },
  dropNotes: () => orc('drop_notes'), hasNote: () => orc('has_note'),
  progressNote: () => orc('progress_note', { ctx: { ...ctxBase(), openThreads: talkOn() ? talk.threads().filter((d) => d.status === 'open') : [] } }),
  usage: () => {
    const u = orc('usage', { queueWaited: sched.stats().waited });
    if (Array.isArray(u.steps)) u.steps = u.steps.map((s) => ({ who: s.who, in: s.in, out: s.out, cached: s.cached, ms: s.ms, wait: s.wait, exact: s.exact }));
    return u;
  },
  scheduler: sched.stats,
  stopAll: (reason = 'stopped by the user') => { for (const c of orc('children_of', { caller: 'main' })) stopAgent(c.id, reason); },
  reset() {
    module.exports.stopAll();
    for (const a of orc('snapshot', { ctx: ctxBase() })) harness.forget(a.id);
    harness.forget('main'); orc('reset');
    agentMsgs.clear(); agentCli.clear(); agentModels.clear(); agentAborts.clear(); mailCbs.clear(); planToldJs.clear();
    news.reset(); tasks.reset(); talk.reset(); plans.reset();
    for (const t of handWork.values()) clearTimeout(t);
    handWork.clear(); pendingHand.clear(); portionFeeds.clear();
    clearTimeout(emitT); emitT = 0; clearTimeout(announceT); announceT = 0;
    toolsCache.clear(); sched.reset(); changed();
  },
  list: snapshot,
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
