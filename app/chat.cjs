'use strict';

const crypto = require('node:crypto');
const engine = require('./engine.cjs');
const swarm = require('./swarm.cjs');
const harness = require('./harness/index.cjs');
const brain = require('./brain.cjs');
const brainStart = require('./brain-start.cjs');
const brainTasks = require('./brain-tasks.cjs');
const catalog = require('./catalog.cjs');
const changes = require('./changes.cjs');
const decision = require('./decision.cjs');
const plugins = require('./plugins.cjs');
const hooks = require('./hooks.cjs');
const { oneLine } = require('./textutil.cjs');
const teamSave = require('./team-save.cjs');
const P = require('./harness/prompts.cjs');
const attachments = require('./attachments.cjs');
const vision = require('./vision.cjs');
const workspaceMap = require('./workspace-map.cjs');
const projects = require('./projects.cjs');
const studios = require('./studios/registry.cjs');
const rust = require('./rust-bridge.cjs');

const STOP_HOOK_ROUNDS = 2, AUTO_CONTINUE = 12, TEAM_WAIT_MS = 1800 * 1000, EFFORTS_TTL_MS = 60000, MEMORY_SESSIONS = 12, HISTORY_MAX_CHARS = 400000;
const cleanMessages = (list) => rust.callSync('codex.chat.clean_messages', { messages: Array.isArray(list) ? list : [] });
const cleanModel = (m) => rust.callSync('codex.chat.clean_model', { model: m || null });
const hash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex');
const forgetPictures = (list) => list.map((m) => (m && m.role === 'user' && vision.imageCount(m.content)
  ? { ...m, content: vision.withoutImages(m.content, '[the pictures were removed from the history; look at them again with view_image if you need them]') } : m));

function systemPrompt(opts, team, studioMod) {
  const s = studioMod && typeof studioMod.systemPrompt === 'function' ? studioMod : studios.get('base');
  return s.systemPrompt(opts, team, { brainPrompt: (o) => harness.brainPrompt(o), environment: () => harness.environment(), projectNotes: () => harness.projectNotes() });
}

function asModelMessage(m, root) {
  const files = m.attachments ? attachments.resolve(root, m.attachments) : [];
  if (!files.length) return { role: m.role, content: m.content };
  const text = attachments.inlineText(files, { maxPerFile: 16 * 1024, maxTotal: 40 * 1024 });
  return { role: m.role, content: m.content + attachments.note(files) + (text ? '\n\n' + text : '') };
}

async function messageWithPictures(job, model, files, input, question) {
  const pics = files.filter((f) => f.image);
  if (!pics.length) return input;
  const loaded = [];
  for (const f of pics) { const p = await vision.fromFile(f.abs); if (p.ok) loaded.push({ ...p, name: f.rel }); }
  if (!loaded.length) return input + '\n\n[Zenith: the attached pictures could not be read.]';
  if (await vision.sees(model, job.abort.signal)) {
    return model.group === 'api' ? vision.compose(input, loaded) : input + '\n\n[Zenith: inspect the attached picture(s) above directly using view_image before answering or delegating.]';
  }
  job.emit('step', 'Looking at ' + (loaded.length > 1 ? loaded.length + ' pictures' : 'the picture') + ' for ' + (model.name || model.id));
  const text = await vision.describe(loaded, question, { signal: job.abort.signal }), names = loaded.map((p) => p.name).join(', ');
  return input + '\n\n[' + (text ? vision.described(names, text) : vision.undescribed(names, 'no connected model could look at it')) + ']';
}

const effortsSeen = new Map(), memory = new Map(), jobs = new Map(), approvals = new Map(), pendingQuestions = new Map();
let onTurnComplete = null, seq = 0, aSeq = 0, qSeq = 0, rootBase = () => null, rootPin = null, mainJob = null, approvalTarget = null, questionTarget = null, automationRun = '', automationStopped = false;
const rootOf = () => rootPin || rootBase();
const remember = (mem, history) => { mem.history = history && engine.sizeOf(history) > HISTORY_MAX_CHARS ? null : history; };
const rememberTeam = (session) => { const text = swarm.teamSnapshot(); if (text) teamSave.save(session, text, () => ({ agents: swarm.exportAgents(), team: swarm.exportTeam() }), swarm.teamSignature()); };

async function effortsFor(model, want) {
  const key = model.provider + '/' + model.id + '/' + plugins.revision() + '/' + (typeof catalog.revision === 'function' ? catalog.revision() : 0);
  let seen = effortsSeen.get(key);
  if (!seen || Date.now() - seen.at > EFFORTS_TTL_MS) {
    seen = { at: Date.now(), efforts: await catalog.effortsOf(model.provider, model.id) };
    if (effortsSeen.size > 32) effortsSeen.clear();
    effortsSeen.set(key, seen);
  }
  return catalog.effortFor({ efforts: seen.efforts }, want);
}

function recall(session, model, messages) {
  const key = model.group + '/' + model.provider + '/' + model.id, prior = messages.slice(0, -1);
  let prevUser = null;
  for (let i = prior.length - 1; i >= 0 && !prevUser; i--) if (prior[i].role === 'user') prevUser = prior[i];
  let mem = memory.get(session);
  const continued = Boolean(mem && mem.key === key && prior.length && prior[prior.length - 1].role === 'assistant' && prevUser && hash(prevUser.content) === mem.last);
  if (!continued) {
    mem = { key, cli: {}, last: '', history: null, broken: '' };
    memory.delete(session); memory.set(session, mem);
    if (memory.size > MEMORY_SESSIONS) memory.delete(memory.keys().next().value);
  }
  return { mem, continued };
}

const askUser = (info) => new Promise((resolve) => {
  if (approvalTarget && approvalTarget.isDestroyed()) approvalTarget = null;
  const wc = approvalTarget;
  if (!wc || wc.isDestroyed()) return resolve(false);
  const key = 'a' + (++aSeq); approvals.set(key, resolve);
  const who = info.agent === 'main' ? '' : (swarm.list().find((a) => a.id === info.agent) || {}).name || info.agent;
  wc.send('chat:approval', { key, agent: info.agent, name: who, command: String(info.command || '').slice(0, 4000), description: String(info.description || '').slice(0, 200) });
  hooks.notify('Zenith asks for permission' + (who ? ' for ' + who : '') + ': ' + oneLine(info.command || info.description, 300), 'permission_prompt', { root: rootOf(), session: 'zenith-main' });
});
harness.setApprover(async (info) => {
  if (hooks.has('PermissionRequest')) {
    const verdict = await hooks.permission(info, { root: rootOf(), session: 'zenith-' + (info.agent || 'main') }).catch(() => null);
    if (verdict && verdict.allow) return true;
    if (verdict && verdict.block) return false;
  }
  return askUser(info);
});
const approve = (key, ok) => { const r = approvals.get(key); if (r) { approvals.delete(key); r(Boolean(ok)); } };
const clearApprovals = (allow) => {
  for (const [k, r] of approvals) { approvals.delete(k); r(allow); if (approvalTarget && !approvalTarget.isDestroyed()) approvalTarget.send('chat:approval', { key: k, gone: true }); }
};
const setAccess = (mode) => { harness.setAccess(mode); if (mode === 'turbo') clearApprovals(true); };
const denyAll = () => clearApprovals(false);

const askUserQuestion = (payload, signal) => new Promise((resolve) => {
  if (questionTarget && questionTarget.isDestroyed()) questionTarget = null;
  const wc = questionTarget;
  if (!wc || wc.isDestroyed()) return resolve({ skipped: true, reason: 'No interactive chat window is attached; proceed with reasonable defaults.' });
  const key = 'q' + (++qSeq);
  let settled = false;
  const finish = (resp) => { if (settled) return; settled = true; pendingQuestions.delete(key); if (signal && onAbort) signal.removeEventListener('abort', onAbort); resolve(resp); };
  const onAbort = () => { if (wc && !wc.isDestroyed()) wc.send('chat:question', { key, gone: true }); finish({ cancelled: true }); };
  if (signal) { if (signal.aborted) return finish({ cancelled: true }); signal.addEventListener('abort', onAbort, { once: true }); }
  pendingQuestions.set(key, finish);
  wc.send('chat:question', { key, title: payload.title || '', questions: payload.questions || [] });
});
harness.setQuestioner(askUserQuestion);
const answer = (key, resp) => { const fn = pendingQuestions.get(key); if (fn) fn(resp && typeof resp === 'object' ? resp : { skipped: true }); };
const cancelQuestions = () => { for (const [k, fn] of [...pendingQuestions]) { if (questionTarget && !questionTarget.isDestroyed()) questionTarget.send('chat:question', { key: k, gone: true }); fn({ cancelled: true }); } };

function onHarnessEvent(ev) {
  const job = mainJob;
  if (!job) return;
  if (ev.type === 'todo' && ev.agent === 'main') { job.todos = ev.todos; job.emit('todo', null, { todos: ev.todos }); }
  else if (ev.type === 'present' && Array.isArray(ev.files) && ev.files.length) job.emit('present', null, { files: ev.files });
  else if (ev.type === 'goal') job.goalState = { status: ev.status, summary: ev.summary };
}
harness.setSink(onHarnessEvent);

function send(contents, req) {
  const id = req && typeof req.id === 'string' && /^[\w-]{1,64}$/.test(req.id) && !jobs.has(req.id) ? req.id : 'c' + (++seq) + '-' + Date.now().toString(36);
  let finished = false;
  if (automationRun && !(req && req.automation)) {
    try { contents.send('chat:event', { id, type: 'error', text: 'The automation “' + automationRun + '” is running. Try again when it has finished.' }); } catch (e) {}
    return id;
  }
  const studioMod = studios.get(req && req.studio), studioCaps = studioMod.capabilities || {}, incognito = Boolean(studioCaps.incognito && req && req.incognito);
  const job = {
    abort: new AbortController(), cancelled: false, goalState: null, incognito, studio: studioMod.id,
    solo: !studioCaps.subagents || incognito || (req && req.work === 'agent'), todos: [], notes: new Map(),
    emit: (type, text, extra) => { if (!finished && !contents.isDestroyed()) contents.send('chat:event', { id, type, text, ...(extra || {}) }); },
  };
  const close = (type, msg) => {
    if (finished) return;
    if ([...job.notes.values()].some((read) => !read)) swarm.dropNotes();
    job.emit(type, msg);
    if (job.changes) { changes.end(job.changes); job.changes = null; }
    clearInterval(job.saver);
    if (job.session && !job.solo) rememberTeam(job.session);
    finished = true; jobs.delete(id); swarm.end();
    if (mainJob === job) mainJob = null;
    if (!jobs.size) { denyAll(); cancelQuestions(); }
  };
  job.end = () => close('done'); job.fail = (msg) => close('error', msg);
  jobs.set(id, job); approvalTarget = contents; questionTarget = req && req.automation ? null : contents;
  const model = cleanModel(req && req.model), messages = cleanMessages(req && req.messages);
  setImmediate(() => (async () => {
    if (!model || !messages.length || messages[messages.length - 1].role !== 'user') return job.fail('Nothing to send.');
    await plugins.ready();
    if (job.cancelled) return job.end();
    const prep = rust.callSync('codex.chat.prep_send', { req: req || {}, studioId: studioMod.id, studioCaps, hasRoot: Boolean(rootOf()), hasDecision: decision.available(), reqId: id, modelName: model.name || model.id, messages });
    const goal = prep.goal || null, planning = Boolean(prep.planning), { solo, brainOn, opts, session, effortWant } = prep;
    job.plan = planning; harness.setStudio(studioMod.id);
    if (solo && !planning && !req.automation && swarm.runningChildren('main').length) swarm.stopAll('Agent mode was selected');
    const latest = messages[messages.length - 1].content;
    let root = rootOf();
    if (prep.projectHint && !root) {
      try { const ensured = projects.ensure(prep.projectHint); if (ensured && ensured.ok && ensured.project) { root = rootOf(); if (ensured.created) job.emit('step', 'Created folder ' + ensured.project.name); } } catch (e) {}
    }
    harness.setRoot(root);
    if (!planning && root) job.changes = changes.begin(root);
    if (brainOn && !planning) {
      try { const ready = brainStart.ensure(); if (ready.ok) { brainTasks.setBrain(ready.brain); if (ready.created) job.emit('step', 'Made the brain ' + ready.brain + (ready.seeded.length ? ' · ' + ready.seeded.length + ' notes from the project' : '')); } } catch (e) {}
    }
    harness.setBrain(brainOn);
    if (req.access === 'ask' || req.access === 'turbo') setAccess(req.access);
    if (req.retries !== undefined) engine.setRetry(req.retries, req.retryWait);
    job.session = session;
    if (!solo) { job.saver = setInterval(() => rememberTeam(session), 5000); job.saver.unref(); }
    const team = opts.plan || solo ? '' : catalog.rosterText(await catalog.roster(), model, null);
    const effort = await effortsFor(model, effortWant);
    if (job.cancelled) return job.end();
    const files = attachments.resolve(root, messages[messages.length - 1].attachments);
    const attachedText = attachments.inlineText(files);
    const withFiles = attachments.note(files) + (attachedText ? '\n\n' + attachedText : '');
    swarm.begin(model, (text) => job.emit('step', text), opts, job.abort.signal, goal ? goal.objective : latest + withFiles);
    mainJob = job;
    const sys = systemPrompt(opts, team, studioMod), defs = swarm.toolsOf('main');
    const said = (ans) => [...messages.filter((m) => typeof m.content === 'string').map((m) => ({ role: m.role, text: m.content })), ...(ans ? [{ role: 'assistant', text: ans }] : [])];
    const hookEnv = { root: rootOf(), signal: job.abort.signal, session, transcript: said() };
    const sumUp = async () => { job.emit('step', 'Summing up the earlier work'); if (hooks.has('PreCompact')) await hooks.compact('auto', hookEnv); };
    let hookContext = '';
    if (hooks.has('UserPromptSubmit')) {
      job.emit('step', 'Running plugin hooks');
      const gate = await hooks.prompt(messages[messages.length - 1].content, hookEnv);
      if (job.cancelled) return job.end();
      if (gate.block) return job.fail('A plugin hook refused this message: ' + gate.block);
      hookContext = gate.context;
    }

    const { mem, continued } = recall(session, model, messages);
    let input = latest + withFiles;
    if (!continued && root && !req.automation) {
      const pb = workspaceMap.projectBrief(root), wm = workspaceMap.map(root);
      if (pb || wm) input += '\n\n[Workspace overview]\n' + [pb, wm].filter(Boolean).join('\n');
    }
    const remembered = Boolean(mem.history) || Boolean(mem.cli && mem.cli.ref && mem.cli.model === model.id);
    const interrupted = continued ? mem.broken : '', gap = continued && (Boolean(interrupted) || !remembered);
    mem.broken = '';
    const mode = JSON.stringify([studioMod.id, root, solo, opts.plan, opts.report, opts.brain, opts.goal, opts.decision]);
    const modeChanged = continued && mode !== mem.mode;
    mem.mode = mode;
    const state = (!continued || gap || modeChanged) && !solo && !opts.plan ? swarm.stateNote() : '';
    if (state) input += '\n\n' + state;
    if ((!continued || gap || modeChanged) && !solo && !opts.plan && !state) {
      const saved = teamSave.take(session);
      if (saved.text) input += '\n\n' + (swarm.restoreAgents(saved.agents, saved.team) ? P.teamBack(saved.text) : P.teamLost(saved.text));
    }
    if (hookContext) input += '\n\nFrom a plugin hook, with the message:\n' + hookContext;
    if ((!continued || gap) && hooks.has('SessionStart')) { const began = await hooks.start(messages.length > 1 ? 'resume' : 'startup', hookEnv); if (began.context) input += '\n\nFrom a plugin hook, at the start of the conversation:\n' + began.context; }
    if (gap) { const meanwhile = solo || opts.plan ? '' : swarm.reportsMessage(swarm.childrenOf('main')); input += '\n\n' + P.resumed(interrupted, remembered, solo || opts.plan) + (meanwhile ? '\n\n' + meanwhile : ''); }
    if (goal) { input += '\n\n' + P.goalRound(goal.objective, 1, goal.max); job.emit('goal', null, { state: 'active', round: 1, max: goal.max }); }
    const userContent = await messageWithPictures(job, model, files, input, latest);
    if (job.cancelled) return job.end();
    const attachedImages = model.group === 'subs' && model.provider === 'codex' ? files.filter((f) => f.image && /\.(png|jpe?g|webp)$/i.test(f.abs)).map((f) => f.abs) : null;
    const cliInput = typeof userContent === 'string' ? userContent : vision.plain(userContent);
    let msgs = [...(continued && mem.history ? mem.history : messages.slice(0, -1).map((m) => asModelMessage(m, root))), { role: 'user', content: userContent }];
    let resumeInput = !continued ? '' : modeChanged && mem.cli.ref ? 'Zenith changed the work configuration. These instructions apply from this turn onward:\n\n' + sys + '\n\nLatest user message:\n' + cliInput : cliInput;
    mem.last = hash(latest);
    let out = '';
    const runTurn = async (turnMsgs, resume, imgs, show) => {
      let fresh = true, hist = null;
      const text = await engine.turn({
        model, effort, sys, messages: turnMsgs, caller: 'main', session, signal: job.abort.signal, tools: defs, priority: 1000,
        cli: mem.cli, resumeInput: resume, keepOnError: true, ...(imgs && imgs.length ? { images: imgs } : {}),
        onText: show ? (t) => { if (fresh && out) job.emit('delta', '\n\n'); fresh = false; job.emit('delta', t); } : () => {},
        onThink: () => job.emit('think'), onRetry: (n) => job.emit('step', 'Retrying (' + n + ')'), onSumUp: sumUp,
        onUsage: (u) => swarm.noteUsage('main', u), callTool: (name, args, signal, ctx) => swarm.call('main', name, args, signal, ctx),
        parallel: swarm.parallel, inbox: () => swarm.takeInbox(), onHistory: (h) => { hist = h; },
      });
      return { text, hist };
    };
    try {
      for (let round = 1; ; round++) {
        for (let k = 0; ; k++) {
          const imgs = round === 1 && k === 0 && attachedImages && attachedImages.length ? attachedImages : null;
          const { text, hist } = await runTurn(msgs, resumeInput, imgs, true);
          if (text) out += (out ? '\n\n' : '') + text;
          msgs = hist || [...msgs, { role: 'assistant', content: text || '(no answer yet)' }];
          remember(mem, hist);
          if (solo || opts.plan) {
            if (job.cancelled || job.goalState || !swarm.hasNote() || k >= AUTO_CONTINUE) break;
            resumeInput = swarm.takeInbox().join('\n\n'); msgs = [...msgs, { role: 'user', content: resumeInput }]; continue;
          }
          const pending = swarm.runningChildren('main');
          if (!(pending.length || swarm.hasMail()) || k >= AUTO_CONTINUE || job.goalState) break;
          if (pending.length && !swarm.hasMail()) { job.emit('step', 'Waiting for ' + pending.map((a) => '“' + a.name + '”').join(', ')); await swarm.waitForTeam(TEAM_WAIT_MS, job.abort.signal); }
          if (job.cancelled) break;
          const news = [swarm.progressNote(), swarm.reportsMessage(swarm.childrenOf('main')), ...swarm.takeInbox()].filter(Boolean);
          const still = swarm.runningChildren('main');
          if (still.length) news.push('Still working: ' + still.map((a) => a.id + ' “' + a.name + '”').join(', ') + '.');
          if (!news.length) break;
          resumeInput = news.join('\n\n'); msgs = [...msgs, { role: 'user', content: resumeInput }];
        }
        if (!goal || job.cancelled) break;
        if (job.goalState) { job.emit('goal', null, { state: job.goalState.status, summary: job.goalState.summary, round, max: goal.max }); break; }
        if (round >= goal.max) { job.emit('goal', null, { state: 'limit', round, max: goal.max }); break; }
        job.emit('goal', null, { state: 'active', round: round + 1, max: goal.max });
        job.emit('step', 'Round ' + (round + 1) + ' of ' + goal.max);
        resumeInput = P.goalRound(goal.objective, round + 1, goal.max);
        msgs = [...msgs, { role: 'user', content: resumeInput }];
        if (!mem.history && msgs.length > 80) msgs = [msgs[0], ...msgs.slice(-60)];
      }
      const followUp = async (nudge, label, show) => {
        job.emit('step', label);
        let hist = null;
        const text = await engine.turn({
          model, effort, sys, messages: [...msgs, { role: 'user', content: nudge }], caller: 'main', session, signal: job.abort.signal, tools: defs, priority: 1000,
          cli: mem.cli, resumeInput: nudge, keepOnError: true, onText: show ? (t) => { if (out) job.emit('delta', '\n\n'); job.emit('delta', t); } : () => {},
          onThink: () => job.emit('think'), onRetry: (n) => job.emit('step', 'Retrying (' + n + ')'), onSumUp: sumUp,
          onUsage: (u) => swarm.noteUsage('main', u), callTool: (name, args, signal, ctx) => swarm.call('main', name, args, signal, ctx),
          parallel: swarm.parallel, inbox: () => swarm.takeInbox(), onHistory: (h) => { hist = h; },
        });
        if (hist) { msgs = hist; remember(mem, hist); }
        if (show && text) out += (out ? '\n\n' : '') + text;
      };
      if (solo && !opts.plan && !opts.brain && !goal && !job.cancelled) {
        const left = job.todos.filter((t) => t.status !== 'completed');
        if (left.length) await followUp(P.todoOpen(left), 'Reviewing open checklist items', true);
      }
      if (opts.brain && !opts.plan && !job.cancelled) {
        const stats = harness.brainStats(), busyLead = !solo && swarm.runningChildren('main').length;
        const f = rust.callSync('codex.chat.follow_up_nudges', { work: stats.work, wrote: stats.wrote, openTasks: busyLead ? [] : brainTasks.openFor('main'), asked: busyLead ? [] : swarm.leadQuestions() });
        if (f && f.nudge) await followUp(f.nudge, f.label, false);
      }
      for (let again = 0; again < STOP_HOOK_ROUNDS && !job.cancelled && hooks.has('Stop'); again++) {
        job.emit('step', 'Running plugin hooks');
        const verdict = await hooks.stop(out, again > 0, { ...hookEnv, transcript: said(out) });
        if (job.cancelled || !verdict.block) break;
        await followUp(P.hookStop(verdict.block), 'A plugin hook wants more work', true);
      }
    } catch (e) {
      mem.history = null;
      const stopped = job.cancelled || (e && e.aborted);
      mem.broken = stopped ? 'the user stopped it' : String((e && e.message) || 'an error').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (stopped) return job.end();
      catalog.noteFailure(model.provider, e && e.message);
      return job.fail((e && e.message) || 'Something went wrong.');
    }
    if (job.cancelled) { mem.history = null; mem.broken = 'the user stopped it'; }
    else if (mem.history) remember(mem, forgetPictures(mem.history));
    if (!out && !job.cancelled) { mem.broken = 'no answer came back'; return job.fail('No answer came back.'); }
    if (job.changes && !job.cancelled) { const r = await job.changes.finish().catch(() => null); if (r && r.files.length) job.emit('changes', null, r); }
    if (!job.cancelled && !planning && typeof onTurnComplete === 'function') await Promise.resolve(onTurnComplete({ studio: studioMod.id, root: rootOf() || root, latest })).catch(() => {});
    job.end();
  })().catch((e) => { catalog.noteFailure(model && model.provider, e && e.message); job.fail((e && e.message) || 'Something went wrong.'); }));
  return id;
}

const sessionEnd = async (reason, ms) => { if (hooks.has('SessionEnd')) await hooks.end(reason, { root: rootOf(), session: 'zenith-main', signal: AbortSignal.timeout(Math.max(500, ms || 3000)) }).catch(() => {}); };

function runHeadless({ task }) {
  return new Promise((resolve) => {
    if (jobs.size || automationRun) return resolve({ ok: false, busy: true });
    automationRun = task.name; rootPin = task.folder; automationStopped = false;
    const parts = []; let failed = '', settled = false, id = '', limit = null;
    const finish = () => {
      if (settled) return;
      settled = true; automationRun = ''; rootPin = null; clearTimeout(limit);
      if (automationStopped && !failed) failed = 'Zenith was closed before it finished.';
      resolve(failed ? { ok: false, error: failed } : { ok: true, text: parts.join('') });
    };
    const sink = { isDestroyed: () => false, send: (_c, ev) => {
      if (!ev) return;
      if (ev.type === 'delta') parts.push(ev.text || '');
      else if (ev.type === 'error') { failed = String(ev.text || 'The run failed.'); finish(); }
      else if (ev.type === 'done') finish();
    } };
    id = send(sink, { model: task.model, effort: task.effort, messages: [{ role: 'user', content: task.prompt }], session: 'auto-' + task.id, access: 'turbo', work: 'agent', mode: task.changes ? 'work' : 'report', automation: true });
    limit = setTimeout(() => { failed = failed || 'It took longer than two hours and was stopped.'; cancel(id); finish(); }, 2 * 3600 * 1000);
    if (limit.unref) limit.unref();
  });
}

async function compact(req) {
  const model = cleanModel(req && req.model), messages = cleanMessages(req && req.messages);
  if (!model || !messages.length) return { error: 'Nothing to compact.' };
  const ctrl = new AbortController();
  try {
    if (hooks.has('PreCompact')) await hooks.compact('manual', { root: rootOf(), session: 'compact', transcript: messages.filter((m) => typeof m.content === 'string').map((m) => ({ role: m.role, text: m.content })) });
    const text = await engine.turn({ model, sys: P.COMPACT, messages: [...messages, { role: 'user', content: 'Write the checkpoint now.' }], caller: 'compact', session: 'compact-' + Date.now().toString(36), signal: ctrl.signal, tools: null });
    return text && text.trim() ? { summary: text.trim() } : { error: 'No summary came back.' };
  } catch (e) { return { error: (e && e.message) || 'Compacting failed.' }; }
}

function note(id, text, noteId) {
  const job = jobs.get(id);
  if (!job || job.cancelled) return false;
  const nid = typeof noteId === 'string' && /^[\w-]{1,64}$/.test(noteId) ? noteId : 'n' + (++seq);
  job.notes.set(nid, false);
  const body = typeof text === 'string' ? text : '';
  const read = () => { job.notes.set(nid, true); job.emit('note', null, { note: nid, read: true }); };
  const independent = job.solo || job.plan;
  const ok = (!independent && Boolean(swarm.noteToAgent(body, read))) || swarm.noteFromUser(body, read, independent);
  if (!ok) job.notes.delete(nid);
  return ok;
}

function cancel(id) {
  const job = jobs.get(id);
  if (!job) return;
  job.cancelled = true;
  try { job.abort.abort(); } catch (e) {}
  swarm.stopAll(); denyAll(); cancelQuestions(); harness.killJobs(); job.end();
}

function cancelAll(options) {
  if (automationRun && options && options.keepAutomation) return;
  if (automationRun) automationStopped = true;
  for (const id of [...jobs.keys()]) cancel(id);
  swarm.stopAll(); denyAll(); cancelQuestions(); harness.killJobs();
}

module.exports = { send, note, cancel, cancelAll, compact, sessionEnd, approve, answer, setAccess, onHarnessEvent, configure(o) { if (o && typeof o.root === 'function') { rootBase = o.root; brain.configure({ root: o.root }); } if (o && typeof o.onTurnComplete === 'function') onTurnComplete = o.onTurnComplete; }, runHeadless };
