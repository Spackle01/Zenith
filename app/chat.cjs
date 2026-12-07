'use strict';
const { app } = require('electron');
const crypto = require('node:crypto'), fs = require('node:fs'), path = require('node:path'), engine = require('./engine.cjs'), swarm = require('./swarm.cjs'), harness = require('./harness/index.cjs');
const brain = require('./brain.cjs'), brainStart = require('./brain-start.cjs'), brainTasks = require('./brain-tasks.cjs'), catalog = require('./catalog.cjs');
const changes = require('./changes.cjs'), decision = require('./decision.cjs'), plugins = require('./plugins.cjs'), hooks = require('./hooks.cjs');
const { oneLine } = require('./textutil.cjs');
const teamSave = require('./team-save.cjs'), P = require('./harness/prompts.cjs'), attachments = require('./attachments.cjs'), vision = require('./vision.cjs');
const workspaceMap = require('./workspace-map.cjs'), projects = require('./projects.cjs'), studios = require('./studios/registry.cjs'), rust = require('./rust-bridge.cjs'), library = require('./harness/library.cjs'), jevRouter = require('./harness/jev-router.cjs');
const STOP_HOOK_ROUNDS = 2, AUTO_CONTINUE = 12, TEAM_WAIT_MS = 1800 * 1000, EFFORTS_TTL_MS = 60000, MEMORY_SESSIONS = 12, HISTORY_MAX_CHARS = 400000;
const cleanMessages = (list) => rust.callSync('codex.chat.clean_messages', { messages: Array.isArray(list) ? list : [] });
const cleanModel = (m) => rust.callSync('codex.chat.clean_model', { model: m || null }), hash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex');
const forgetPictures = (list) => list.map((m) => (m && m.role === 'user' && vision.imageCount(m.content)
  ? { ...m, content: vision.withoutImages(m.content, '[the pictures were removed from the history; look at them again with view_image if you need them]') } : m));
function systemPrompt(opts, team, studioMod, hctx) {
  const s = studioMod && typeof studioMod.systemPrompt === 'function' ? studioMod : studios.get('base');
  const h = hctx || harness;
  return s.systemPrompt(opts, team, { root: () => (typeof h.root === 'function' ? h.root() : rootOf()), brainPrompt: (o) => h.brainPrompt(o), environment: () => h.environment(), projectNotes: () => h.projectNotes() });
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
function scratchDirFor(session) {
  const safe = String(session || 'default').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'default';
  const dir = path.join(app.getPath('userData'), 'chat-files', safe);
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  return dir;
}
const remember = (mem, history) => { mem.history = history && engine.sizeOf(history) > HISTORY_MAX_CHARS ? null : history; };
const rememberTeam = (session) => { const text = swarm.teamSnapshot(); if (text) teamSave.save(session, text, () => ({ agents: swarm.exportAgents(), team: swarm.exportTeam() }), swarm.teamSignature()); };
async function effortsFor(model, want) {
  const key = model.provider + '/' + model.id + '/' + plugins.revision() + '/' + (typeof catalog.revision === 'function' ? catalog.revision() : 0);
  let seen = effortsSeen.get(key);
  if (!seen || Date.now() - seen.at > EFFORTS_TTL_MS) {
    seen = { at: Date.now(), efforts: await catalog.effortsOf(model.provider, model.id) }; if (effortsSeen.size > 32) effortsSeen.clear(); effortsSeen.set(key, seen);
  }
  return catalog.effortFor({ efforts: seen.efforts }, want);
}
function recall(session, model, anchor) {
  const key = model.group + '/' + model.provider + '/' + model.id;
  let mem = memory.get(session);
  const continued = Boolean(mem && mem.key === key && anchor !== null && hash(anchor) === mem.last);
  if (!continued) { mem = { key, cli: {}, last: '', history: null, broken: '', jevUnlocked: new Set(), jevLoadedSkills: new Set(), jevLoadedResources: new Set() }; memory.delete(session); memory.set(session, mem); if (memory.size > MEMORY_SESSIONS) memory.delete(memory.keys().next().value); }
  return { mem, continued };
}
const askUser = (info, meta) => new Promise((resolve) => {
  const wc = (meta && meta.contents && !meta.contents.isDestroyed()) ? meta.contents : (approvalTarget && !approvalTarget.isDestroyed() ? approvalTarget : null);
  if (!wc) return resolve(false);
  const key = 'a' + (++aSeq);
  const jobId = (meta && meta.jobId) || (mainJob && mainJob.id) || '';
  const studio = (meta && meta.studio) || (mainJob && mainJob.studio) || 'base';
  approvals.set(key, { resolve, jobId, studio, wc });
  const who = info.agent === 'main' ? '' : (swarm.list().find((a) => a.id === info.agent) || {}).name || info.agent;
  const ap = rust.callSync('codex.chat.format_approval', { key, agent: info.agent, who, command: info.command || '', description: info.description || '' });
  wc.send('chat:approval', { ...(ap.payload || {}), studio, jobId }); hooks.notify(ap.notify, 'permission_prompt', { root: rootOf(), session: 'zenith-' + studio });
});
const runApprover = async (info, meta) => {
  if (hooks.has('PermissionRequest')) {
    const verdict = await hooks.permission(info, { root: rootOf(), session: 'zenith-' + (info.agent || 'main') }).catch(() => null);
    if (verdict && verdict.allow) return true; if (verdict && verdict.block) return false;
  }
  return askUser(info, meta);
};
harness.setApprover((info) => runApprover(info));
const approve = (key, ok) => { const entry = approvals.get(key); if (entry) { approvals.delete(key); entry.resolve(Boolean(ok)); } };
const clearApprovals = (allow, jobId) => {
  for (const [k, entry] of [...approvals]) {
    if (jobId && entry.jobId !== jobId) continue;
    approvals.delete(k); entry.resolve(allow);
    const target = entry.wc && !entry.wc.isDestroyed() ? entry.wc : approvalTarget;
    if (target && !target.isDestroyed()) target.send('chat:approval', { key: k, studio: entry.studio, jobId: entry.jobId, gone: true });
  }
};
const setAccess = (mode) => { harness.setAccess(mode); if (mode === 'turbo') clearApprovals(true); };
const denyAll = (jobId) => clearApprovals(false, jobId);
const askUserQuestion = (payload, signal, meta) => new Promise((resolve) => {
  const wc = (meta && meta.contents && !meta.contents.isDestroyed()) ? meta.contents : (questionTarget && !questionTarget.isDestroyed() ? questionTarget : null);
  if (!wc) return resolve({ skipped: true, reason: 'No interactive chat window is attached; proceed with reasonable defaults.' });
  const key = 'q' + (++qSeq);
  const jobId = (meta && meta.jobId) || (mainJob && mainJob.id) || '';
  const studio = (meta && meta.studio) || (mainJob && mainJob.studio) || 'base';
  let settled = false;
  const finish = (resp) => { if (settled) return; settled = true; pendingQuestions.delete(key); if (signal && onAbort) signal.removeEventListener('abort', onAbort); resolve(resp); };
  const onAbort = () => { if (wc && !wc.isDestroyed()) wc.send('chat:question', { key, studio, jobId, gone: true }); finish({ cancelled: true }); };
  if (signal) { if (signal.aborted) return finish({ cancelled: true }); signal.addEventListener('abort', onAbort, { once: true }); }
  pendingQuestions.set(key, { finish, jobId, studio, wc });
  wc.send('chat:question', { key, studio, jobId, kind: payload.kind || 'questions', title: payload.title || '', reason: payload.reason || '', suggestedName: payload.suggestedName || '', questions: payload.questions || [] });
}); harness.setQuestioner((payload, signal) => askUserQuestion(payload, signal));
const answer = (key, resp) => { const entry = pendingQuestions.get(key); if (entry) entry.finish(resp && typeof resp === 'object' ? resp : { skipped: true }); };
const cancelQuestions = (jobId) => {
  for (const [k, entry] of [...pendingQuestions]) {
    if (jobId && entry.jobId !== jobId) continue;
    const target = entry.wc && !entry.wc.isDestroyed() ? entry.wc : questionTarget;
    if (target && !target.isDestroyed()) target.send('chat:question', { key: k, studio: entry.studio, jobId: entry.jobId, gone: true });
    entry.finish({ cancelled: true });
  }
};
function routeHarnessEvent(job, ev) {
  if (!job || !ev) return;
  if (ev.type === 'todo' && ev.agent === 'main') { job.todos = ev.todos; job.emit('todo', null, { todos: ev.todos }); }
  else if (ev.type === 'present' && Array.isArray(ev.files) && ev.files.length) job.emit('present', null, { files: ev.files });
  else if (ev.type === 'goal') job.goalState = { status: ev.status, summary: ev.summary };
}
function onHarnessEvent(ev) { routeHarnessEvent(mainJob, ev); }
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
    id, abort: new AbortController(), cancelled: false, goalState: null, incognito, studio: studioMod.id, usesSwarm: false, hctx: null,
    solo: !studioCaps.subagents || incognito || (req && req.work === 'agent'), todos: [], notes: new Map(), inbox: [],
    emit: (type, text, extra) => { if (!finished && !contents.isDestroyed()) contents.send('chat:event', { id, studio: studioMod.id, type, text, ...(extra || {}) }); },
    takeInbox: () => {
      if (!job.inbox.length) return [];
      const items = job.inbox.splice(0, job.inbox.length);
      return items.map((it) => { try { if (it.read) it.read(); } catch {} return it.text; });
    },
  };
  const close = (type, msg) => {
    if (finished) return;
    if (job.usesSwarm && [...job.notes.values()].some((read) => !read)) swarm.dropNotes();
    job.emit(type, msg);
    if (job.changes) { changes.end(job.changes); job.changes = null; }
    clearInterval(job.saver);
    if (job.usesSwarm && job.session && !job.solo) rememberTeam(job.session);
    finished = true; jobs.delete(id);
    if (job.callerId) engine.unregisterCaller(job.callerId);
    if (job.hctx && typeof job.hctx.close === 'function') job.hctx.close();
    if (job.usesSwarm) { swarm.end(); if (mainJob === job) mainJob = null; }
    denyAll(id); cancelQuestions(id);
  }; job.end = () => close('done'); job.fail = (msg) => close('error', msg); jobs.set(id, job); approvalTarget = contents; questionTarget = req && req.automation ? null : contents;
  if (studioMod && studioMod.capabilities && studioMod.capabilities.chat === false) {
    job.fail('Chat is disabled in this studio.');
    return id;
  }
  if (studioMod && studioMod.backend && typeof studioMod.backend.send === 'function') {
    job.studioBackend = studioMod.backend;
    studioMod.backend.send(contents, req, job);
    return id;
  }
  const model = cleanModel(req && req.model), messages = cleanMessages(req && req.messages);
  setImmediate(() => (async () => {
    if (!model || !messages.length || messages[messages.length - 1].role !== 'user') return job.fail('Nothing to send.'); await plugins.ready(); if (job.cancelled) return job.end();
    const prep = rust.callSync('codex.chat.prep_send', { req: req || {}, studioId: studioMod.id, studioCaps, hasRoot: Boolean(rootOf()), hasDecision: decision.available(), reqId: id, modelName: model.name || model.id, messages });
    const goal = prep.goal || null, planning = Boolean(prep.planning), { solo, brainOn, opts, session, effortWant } = prep;
    const usesSwarm = studioMod.id === 'base' && !solo;
    job.plan = planning; job.usesSwarm = usesSwarm;
    if (usesSwarm && !planning && !req.automation && swarm.runningChildren('main').length) swarm.stopAll('Agent mode was selected');
    const latest = messages[messages.length - 1].content;
    let root = rootOf();
    if (studioMod.id === 'content' && req && req.projectId && studioMod.backend && typeof studioMod.backend.projectDir === 'function') {
      const contentDir = studioMod.backend.projectDir(req.projectId);
      if (contentDir) root = contentDir;
    }
    if (prep.projectHint && !root) {
      try { const ensured = projects.ensure(prep.projectHint); if (ensured && ensured.ok && ensured.project) { root = rootOf(); if (ensured.created) job.emit('step', 'Created folder ' + ensured.project.name); } } catch (e) {}
    }
    const workRoot = root || scratchDirFor(session);
    if (!planning && root) job.changes = changes.begin(root);
    if (brainOn && !planning) {
      try { const ready = brainStart.ensure(); if (ready.ok) { brainTasks.setBrain(ready.brain); if (ready.created) job.emit('step', 'Made the brain ' + ready.brain + (ready.seeded.length ? ' · ' + ready.seeded.length + ' notes from the project' : '')); } } catch (e) {}
    }
    const handoffDir = path.join(app.getPath('userData'), 'handoffs');
    const { mem, continued } = recall(session, model, prep.continuationAnchor);
    if (req.access === 'ask' || req.access === 'turbo') setAccess(req.access);
    if (req.retries !== undefined) engine.setRetry(req.retries, req.retryWait); job.session = session;
    const recordSkillLoaded = (k) => {
      if (k && k.id) mem.jevLoadedSkills.add(String(k.id));
    };
    const recordResourceLoaded = (rid) => {
      if (rid) mem.jevLoadedResources.add(String(rid));
    };
    const recordUnlocked = (list) => {
      if (!Array.isArray(list)) return;
      for (const ut of list) if (ut) mem.jevUnlocked.add(ut);
    };
    let hctx = null;
    if (usesSwarm) {
      harness.setStudio(studioMod.id);
      harness.setRoot(workRoot, { scratch: !root });
      harness.setBrain(brainOn);
      harness.setHandoffDir(handoffDir);
      harness.resetSkillTracking();
      if (continued && mem.jevUnlocked.size) {
        opts.jevUnlocked = [...mem.jevUnlocked];
        harness.unlock(opts.jevUnlocked);
      }
      job.saver = setInterval(() => rememberTeam(session), 5000); job.saver.unref();
    } else {
      const meta = { contents, jobId: id, studio: studioMod.id };
      hctx = harness.createSessionContext({
        studio: studioMod.id,
        root: workRoot,
        scratch: !root,
        brain: brainOn,
        handoffDir,
        sink: (ev) => routeHarnessEvent(job, ev),
        approver: (info) => runApprover(info, meta),
        questioner: req && req.automation ? null : (payload, signal) => askUserQuestion(payload, signal, meta),
        onSkillLoad: recordSkillLoaded,
        onResourceLoad: recordResourceLoaded,
        onUnlock: recordUnlocked,
      });
      if (continued && mem.jevUnlocked.size) {
        opts.jevUnlocked = [...mem.jevUnlocked];
        hctx.unlock(opts.jevUnlocked);
      }
      job.hctx = hctx;
    }
    const [rosterList, effort] = await Promise.all([opts.plan || !usesSwarm ? Promise.resolve(null) : catalog.roster(), effortsFor(model, effortWant)]);
    const team = rosterList ? catalog.rosterText(rosterList, model, null) : '';
    if (job.cancelled) return job.end();
    const files = attachments.resolve(root, messages[messages.length - 1].attachments), attachedText = attachments.inlineText(files);
    const withFiles = attachments.note(files) + (attachedText ? '\n\n' + attachedText : '');
    let priorHandoff = null;
    let handoffNote = '';
    if (!continued && !prep.incognito && root && !req.automation && jevRouter.ACTIVE_STUDIOS.has(studioMod.id)) {
      try {
        priorHandoff = rust.callSync('harness.handoff.load', { dir: handoffDir, root, maxAgeSecs: 604800 });
        if (priorHandoff) {
          handoffNote = rust.callSync('harness.handoff.format_note', { handoff: priorHandoff }) || '';
        }
      } catch { priorHandoff = null; handoffNote = ''; }
    }
    let routed = null;
    if (jevRouter.ACTIVE_STUDIOS.has(studioMod.id)) {
      try {
        routed = await jevRouter.routeTurn({
          studio: studioMod.id,
          role: 'main',
          request: latest + (withFiles ? '\n' + withFiles.slice(0, 600) : ''),
          root: workRoot,
          solo,
          plan: opts.plan,
          brain: brainOn,
          hasDecision: decision.available(),
          scopeHints: opts,
          priorHandoff,
          alreadyLoaded: [...mem.jevLoadedSkills, ...mem.jevLoadedResources],
          activeTools: [],
          onSkillLoad: (k) => {
            recordSkillLoaded(k);
            if (usesSwarm) harness.markSkillLoaded(k);
            else if (hctx && typeof hctx.markSkillLoaded === 'function') hctx.markSkillLoaded(k);
            if (studioMod.id === 'design' && k && k.id && studioMod.tools && typeof studioMod.tools.markLoaded === 'function') {
              studioMod.tools.markLoaded('main', k.id);
            }
          },
          onResourceLoad: (rid) => {
            recordResourceLoaded(rid);
            if (studioMod.id === 'design' && rid && studioMod.tools && typeof studioMod.tools.markLoaded === 'function') {
              studioMod.tools.markLoaded('main', rid);
            }
          },
        });
      } catch { routed = null; }
    }
    if (job.cancelled) return job.end();
    if (routed) {
      if (routed.source === 'jev') opts.jevRouted = true;
      if (Array.isArray(routed.unlockedTools) && routed.unlockedTools.length) {
        recordUnlocked(routed.unlockedTools);
        opts.jevUnlocked = [...mem.jevUnlocked];
        if (usesSwarm) harness.unlock(opts.jevUnlocked);
        else if (hctx && typeof hctx.unlock === 'function') hctx.unlock(opts.jevUnlocked);
      }
    }
    if (usesSwarm) {
      swarm.begin(model, (text) => job.emit('step', text), opts, job.abort.signal, goal ? goal.objective : latest + withFiles);
      if (routed && (routed.source === 'jev' || mem.jevUnlocked.size)) {
        swarm.setAgentRoute('main', '', [...mem.jevUnlocked], routed.source === 'jev');
      }
      mainJob = job;
    }
    const sys = systemPrompt(opts, team, studioMod, hctx);
    const defs = usesSwarm ? swarm.toolsOf('main') : hctx.defsFor('main', opts);
    const said = (ans) => [...messages.filter((m) => typeof m.content === 'string').map((m) => ({ role: m.role, text: m.content })), ...(ans ? [{ role: 'assistant', text: ans }] : [])];
    const hookEnv = { root: rootOf(), signal: job.abort.signal, session, transcript: said(), model, workRoot };
    const sumUp = async () => { job.emit('step', 'Summing up the earlier work'); if (hooks.has('PreCompact')) await hooks.compact('auto', hookEnv); };
    let hookContext = '';
    if (hooks.has('UserPromptSubmit')) {
      job.emit('step', 'Running plugin hooks');
      const gate = await hooks.prompt(messages[messages.length - 1].content, hookEnv);
      if (job.cancelled) return job.end(); if (gate.block) return job.fail('A plugin hook refused this message: ' + gate.block); hookContext = gate.context;
    }
    const remembered = Boolean(mem.history) || Boolean(mem.cli && mem.cli.ref && mem.cli.model === model.id);
    const interrupted = continued ? mem.broken : '', gap = continued && (Boolean(interrupted) || !remembered);
    mem.broken = '';
    const mode = JSON.stringify([studioMod.id, root, solo, opts.plan, opts.report, opts.brain, opts.goal, opts.decision]), modeChanged = continued && mode !== mem.mode;
    mem.mode = mode;
    const stateNote = (!continued || gap || modeChanged) && !solo && !opts.plan ? swarm.stateNote() : '';
    let teamRestoredNote = '';
    if ((!continued || gap || modeChanged) && !solo && !opts.plan && !stateNote) {
      const saved = teamSave.take(session);
      if (saved.text) teamRestoredNote = swarm.restoreAgents(saved.agents, saved.team) ? P.teamBack(saved.text) : P.teamLost(saved.text);
    }
    const sessionStartContext = (!continued || gap) && hooks.has('SessionStart') ? (await hooks.start(messages.length > 1 ? 'resume' : 'startup', hookEnv)).context : '';
    if (goal) job.emit('goal', null, { state: 'active', round: 1, max: goal.max });
    const { input } = rust.callSync('codex.chat.assemble_send_input', {
      latest, withFiles,
      projectBrief: !continued && root && !req.automation ? workspaceMap.projectBrief(root) : '',
      workspaceMap: !continued && root && !req.automation ? workspaceMap.map(root) : '',
      stateNote, teamRestoredNote, hookContext, sessionStartContext,
      resumedNote: gap ? P.resumed(interrupted, remembered, solo || opts.plan) : '',
      meanwhile: gap && !solo && !opts.plan ? swarm.reportsMessage(swarm.childrenOf('main')) : '',
      goalRoundNote: goal ? P.goalRound(goal.objective, 1, goal.max) : '',
    });
    const note = (routed && routed.routeNote) || (typeof studioMod.requestNote === 'function' ? studioMod.requestNote(opts) : '');
    const injectedNotes = [handoffNote, note].filter(Boolean).join('\n\n');
    const userContent = await messageWithPictures(job, model, files, injectedNotes ? input + '\n\n' + injectedNotes : input, latest);
    if (job.cancelled) return job.end();
    const attachedImages = model.group === 'subs' && model.provider === 'codex' ? files.filter((f) => f.image && /\.(png|jpe?g|webp)$/i.test(f.abs)).map((f) => f.abs) : null;
    const cliInput = typeof userContent === 'string' ? userContent : vision.plain(userContent);
    let msgs = [...(continued && mem.history ? mem.history : messages.slice(0, -1).map((m) => asModelMessage(m, root))), { role: 'user', content: userContent }];
    let resumeInput = rust.callSync('codex.chat.build_resume_input', { continued, modeChanged, hasCliRef: Boolean(mem.cli.ref), sys, cliInput });
    mem.last = hash(latest);
    let out = '';
    const callerId = usesSwarm ? 'main' : 'studio-' + studioMod.id + '-' + id;
    // A turn without the swarm gets what swarm.call gives every call: only the tools it was offered (plan mode
    // only reads), with transparent auto-unlock for legal gated tools and plugin hooks before, after and on failure.
    const callStudioTool = async (rawName, rawArgs, signal) => {
      const offered = new Set(hctx.defsFor('main', opts).map((d) => d.name));
      const name = rawName === 'skill_get' && offered.has('get_skill') ? 'get_skill' : rawName;
      if (!offered.has(name)) {
        const auto = rust.callSync('harness.policy.can_auto_unlock', {
          studio: studioMod.id,
          role: 'main',
          plan: Boolean(opts.plan),
          solo: Boolean(solo),
          hasDecision: decision.available(),
          name,
        });
        if (auto && auto.allowed && Array.isArray(auto.tools) && auto.tools.length) {
          hctx.unlock(auto.tools);
          recordUnlocked(auto.tools);
          opts.jevUnlocked = [...mem.jevUnlocked];
        } else {
          return {
            error: 'The tool ' + name + ' is not available here.' +
              (jevRouter.ACTIVE_STUDIOS.has(studioMod.id) ? ' Call smart_call({ need: "..." }) if you need another capability.' : ''),
          };
        }
      }
      let args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
      const hooked = hooks.any(), hCtx = { root: hctx.root() || '', signal, session: 'zenith-main', model, workRoot: hctx.root() || workRoot }, notes = [];
      if (hooked) {
        const before = await hooks.pre('main', name, args, hCtx);
        if (before.deny) return { error: 'A plugin hook stopped this call: ' + before.deny };
        if (before.context) notes.push('Note from a plugin hook: ' + before.context);
        if (before.args) args = before.args;
        if (hooks.has('TaskCompleted')) {
          for (const t of rust.callSync('swarm.orch.steps_completed_by', { caller: 'main', name, args, prevTodos: hctx.todosOf('main') })) {
            const v = await hooks.taskCompleted({ id: 'main', name: 'the agent' }, t, hCtx);
            if (v.block) return { error: rust.callSync('swarm.orch.format_hook_block', { subject: t.subject, block: v.block }) };
            if (v.context) notes.push('Note from a plugin hook: ' + v.context);
          }
        }
      }
      const desc = hctx.describe(name, args);
      if (desc) job.emit('step', desc);
      let result = await hctx.call('main', name, args, signal);
      // The tools run as 'main', the engine collects pictures for this turn's caller: hand them over, or a
      // view_image or page_check screenshot says "Shown" and the model never gets the picture.
      if (callerId !== 'main') for (const pic of vision.take('main')) vision.push(callerId, pic);
      if (hooked) {
        if (result && typeof result === 'object' && result.error) {
          const f = await hooks.failure('main', name, args, result.error, hCtx);
          if (f.context) notes.push('Note from a plugin hook: ' + f.context);
        } else {
          const a = await hooks.post('main', name, args, result, hCtx);
          if (a.output !== undefined) result = a.output;
          if (a.feedback) notes.push('A plugin hook has this to say about what you just did: ' + a.feedback);
          if (a.context) notes.push('Note from a plugin hook: ' + a.context);
        }
      }
      return harness.withNotes(result, notes);
    };
    if (!usesSwarm) {
      job.callerId = callerId;
      engine.registerCaller(callerId, {
        list: () => hctx.defsFor('main', opts),
        call: callStudioTool,
        signal: job.abort.signal,
      });
    }
    const turnConfig = {
      model, effort, sys, caller: callerId, session, signal: job.abort.signal, tools: defs, priority: 1000, cli: mem.cli,
      onThink: () => job.emit('think'), onRetry: (n) => job.emit('step', 'Retrying (' + n + ')'), onSumUp: sumUp,
      onUsage: (u) => swarm.noteUsage('main', u),
      callTool: usesSwarm
        ? (name, args, signal, ctx) => swarm.call('main', name, args, signal, ctx)
        : callStudioTool,
      parallel: usesSwarm ? swarm.parallel : hctx.parallel,
      inbox: () => (usesSwarm ? swarm.takeInbox() : job.takeInbox()),
    };
    const runTurn = async (params, show) => {
      let fresh = true, hist = null;
      const text = await engine.turn({
        ...turnConfig, ...params,
        onText: show ? (t) => { if (fresh && out) job.emit('delta', '\n\n'); fresh = false; job.emit('delta', t); } : () => {},
        onHistory: (h) => { hist = h; },
      }); return { text, hist };
    };
    try {
      for (let round = 1; ; round++) {
        for (let k = 0; ; k++) {
          const imgs = round === 1 && k === 0 && attachedImages && attachedImages.length ? attachedImages : null;
          const { text, hist } = await runTurn({
            messages: msgs, resumeInput, keepOnError: true, ...(imgs?.length ? { images: imgs } : {}),
          }, true); if (text) out += (out ? '\n\n' : '') + text; msgs = hist || [...msgs, { role: 'assistant', content: text || '(no answer yet)' }]; remember(mem, hist);
          if (!usesSwarm || solo || opts.plan) {
            const hasPendingNote = usesSwarm ? swarm.hasNote() : job.inbox.length > 0;
            if (job.cancelled || job.goalState || !hasPendingNote || k >= AUTO_CONTINUE) break;
            resumeInput = (usesSwarm ? swarm.takeInbox() : job.takeInbox()).join('\n\n'); msgs = [...msgs, { role: 'user', content: resumeInput }]; continue;
          }
          const pending = swarm.runningChildren('main');
          if (!(pending.length || swarm.hasMail()) || k >= AUTO_CONTINUE || job.goalState) break;
          if (pending.length && !swarm.hasMail()) { job.emit('step', 'Waiting for ' + pending.map((a) => '“' + a.name + '”').join(', ')); await swarm.waitForTeam(TEAM_WAIT_MS, job.abort.signal); }
          if (job.cancelled) break;
          const newsText = rust.callSync('codex.chat.assemble_team_news', { progressNote: swarm.progressNote(), reportsMessage: swarm.reportsMessage(swarm.childrenOf('main')), inbox: swarm.takeInbox(), still: swarm.runningChildren('main') });
          if (!newsText) break; resumeInput = newsText; msgs = [...msgs, { role: 'user', content: resumeInput }];
        }
        if (!goal || job.cancelled) break;
        if (job.goalState) { job.emit('goal', null, { state: job.goalState.status, summary: job.goalState.summary, round, max: goal.max }); break; }
        if (round >= goal.max) { job.emit('goal', null, { state: 'limit', round, max: goal.max }); break; }
        job.emit('goal', null, { state: 'active', round: round + 1, max: goal.max }); job.emit('step', 'Round ' + (round + 1) + ' of ' + goal.max);
        resumeInput = P.goalRound(goal.objective, round + 1, goal.max); msgs = [...msgs, { role: 'user', content: resumeInput }];
        if (!mem.history && msgs.length > 80) msgs = [msgs[0], ...msgs.slice(-60)];
      }
      const followUp = async (nudge, label, show) => {
        job.emit('step', label);
        const { text, hist } = await runTurn({
          messages: [...msgs, { role: 'user', content: nudge }], resumeInput: nudge, keepOnError: true,
        }, show);
        if (hist) { msgs = hist; remember(mem, hist); }
        if (show && text) out += (out ? '\n\n' : '') + text;
      };
      if (solo && !opts.plan && !opts.brain && !goal && !job.cancelled) {
        const left = job.todos.filter((t) => t.status !== 'completed');
        if (left.length) await followUp(P.todoOpen(left), 'Reviewing open checklist items', true);
      }
      let skillAudit = { passed: true, violations: [] };
      if (!opts.plan && !job.cancelled) {
        try {
          const st = (hctx || harness).skillTracking();
          if (st.active.length) {
            skillAudit = library.governance.verifyActive(st.active, out, st.tools, st.mutated);
            if (skillAudit && !skillAudit.passed && skillAudit.nudge) {
              await followUp(skillAudit.nudge, 'Checking active skill constraints', true);
            }
          }
          const sig = library.governance.detectAndLog({
            userText: latest,
            activeSkills: st.active.map((s) => s.id),
            missedQueries: st.misses,
            violations: (skillAudit && skillAudit.violations) || [],
          });
          const first = sig && Array.isArray(sig.logged) ? sig.logged.find((x) => x && x.id && x.skill) : null;
          if (first) {
            const prop = library.governance.proposeUpdate(first.id);
            if (prop && prop.ok && prop.hasChanges) job.emit('skill_proposal', null, prop);
          }
        } catch {}
      }
      if (opts.brain && !opts.plan && !job.cancelled) {
        const stats = (hctx || harness).brainStats(), busyLead = usesSwarm && !solo && swarm.runningChildren('main').length;
        const f = rust.callSync('codex.chat.follow_up_nudges', { work: stats.work, wrote: stats.wrote, openTasks: busyLead ? [] : brainTasks.openFor('main'), asked: busyLead || !usesSwarm ? [] : swarm.leadQuestions() });
        if (f && f.nudge) await followUp(f.nudge, f.label, false);
      }
      for (let again = 0; again < STOP_HOOK_ROUNDS && !job.cancelled && hooks.has('Stop'); again++) {
        job.emit('step', 'Running plugin hooks');
        const verdict = await hooks.stop(out, again > 0, { ...hookEnv, transcript: said(out) });
        if (job.cancelled || !verdict.block) break; await followUp(P.hookStop(verdict.block), 'A plugin hook wants more work', true);
      }
    } catch (e) {
      mem.history = null;
      const stopped = job.cancelled || (e && e.aborted);
      mem.broken = rust.callSync('codex.chat.format_broken_reason', { stopped, message: String((e && e.message) || '') }); if (stopped) return job.end();
      catalog.noteFailure(model.provider, e && e.message); return job.fail((e && e.message) || 'Something went wrong.');
    }
    if (job.cancelled) { mem.history = null; mem.broken = 'the user stopped it'; }
    else if (mem.history) remember(mem, forgetPictures(mem.history));
    if (!out && !job.cancelled) { mem.broken = 'no answer came back'; return job.fail('No answer came back.'); }
    let changedFiles = [];
    if (job.changes && !job.cancelled) {
      const r = await job.changes.finish().catch(() => null);
      if (r && r.files.length) {
        job.emit('changes', null, r);
        changedFiles = r.files.map((f) => (f && f.path) || f).filter(Boolean);
      }
    }
    if (usesSwarm) {
      try {
        const leadInf = rust.callSync('swarm.orch.info', { caller: 'main' });
        if (leadInf && leadInf.toolFlags && Array.isArray(leadInf.toolFlags.jevUnlocked)) {
          recordUnlocked(leadInf.toolFlags.jevUnlocked);
        }
      } catch {}
    }
    try {
      const stEnd = (hctx || harness).skillTracking();
      if (stEnd && Array.isArray(stEnd.active)) {
        for (const sk of stEnd.active) recordSkillLoaded(sk);
      }
    } catch {}
    if (!job.cancelled && !planning && !prep.incognito && root && !req.automation && out && jevRouter.ACTIVE_STUDIOS.has(studioMod.id)) {
      try {
        rust.callSync('harness.handoff.save', {
          dir: handoffDir,
          root,
          session,
          studio: studioMod.id,
          goal: goal ? goal.objective : latest,
          summary: out,
          changedFiles,
          openTodos: (job.todos || []).filter((t) => t.status !== 'completed').map((t) => t.content),
          activeSkills: [...mem.jevLoadedSkills],
          unlockedGroups: (routed && Array.isArray(routed.unlockedGroups) ? routed.unlockedGroups : []),
          unlockedTools: [...mem.jevUnlocked],
        });
      } catch {}
    }
    if (!job.cancelled && !planning && typeof onTurnComplete === 'function') await Promise.resolve(onTurnComplete({ studio: studioMod.id, root: rootOf() || root, latest })).catch(() => {}); job.end();
  })().catch((e) => { catalog.noteFailure(model && model.provider, e && e.message); job.fail((e && e.message) || 'Something went wrong.'); })); return id;
}
const sessionEnd = async (reason, ms) => { if (hooks.has('SessionEnd')) await hooks.end(reason, { root: rootOf(), session: 'zenith-main', signal: AbortSignal.timeout(Math.max(500, ms || 3000)) }).catch(() => {}); };
function runHeadless({ task }) {
  return new Promise((resolve) => {
    if (jobs.size || automationRun) return resolve({ ok: false, busy: true }); automationRun = task.name; rootPin = task.folder; automationStopped = false;
    const parts = []; let failed = '', settled = false, id = '', limit = null;
    const finish = () => {
      if (settled) return; settled = true; automationRun = ''; rootPin = null; clearTimeout(limit);
      if (automationStopped && !failed) failed = 'Zenith was closed before it finished.'; resolve(failed ? { ok: false, error: failed } : { ok: true, text: parts.join('') });
    };
    const sink = { isDestroyed: () => false, send: (_c, ev) => {
      if (!ev) return; if (ev.type === 'delta') parts.push(ev.text || '');
      else if (ev.type === 'error') { failed = String(ev.text || 'The run failed.'); finish(); }
      else if (ev.type === 'done') finish();
    } };
    id = send(sink, { model: task.model, effort: task.effort, messages: [{ role: 'user', content: task.prompt }], session: 'auto-' + task.id, access: 'turbo', work: 'agent', mode: task.changes ? 'work' : 'report', automation: true });
    limit = setTimeout(() => { failed = failed || 'It took longer than two hours and was stopped.'; cancel(id); finish(); }, 2 * 3600 * 1000); if (limit.unref) limit.unref();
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
  if (job.studioBackend && typeof job.studioBackend.note === 'function') return Boolean(job.studioBackend.note(id, text, noteId));
  const body = typeof text === 'string' ? text : '';
  let answeredQuestion = false;
  for (const [k, entry] of [...pendingQuestions]) {
    if (entry.jobId && entry.jobId !== id) continue;
    const target = entry.wc && !entry.wc.isDestroyed() ? entry.wc : questionTarget;
    if (target && !target.isDestroyed()) target.send('chat:question', { key: k, studio: entry.studio, jobId: entry.jobId, gone: true });
    entry.finish({ skipped: true, user_message: body, reason: 'The user replied directly in chat instead of using the card.' });
    answeredQuestion = true;
  }
  if (answeredQuestion) return true;
  const nid = typeof noteId === 'string' && /^[\w-]{1,64}$/.test(noteId) ? noteId : 'n' + (++seq);
  job.notes.set(nid, false);
  const read = () => { job.notes.set(nid, true); job.emit('note', null, { note: nid, read: true }); };
  if (!job.usesSwarm) {
    if (!body.trim()) { job.notes.delete(nid); return false; }
    // Same wording as the swarm's note (orchestrator runtime.rs), so the model knows it came in mid-turn.
    job.inbox.push({ text: 'Message from the user, written while you were working:\n' + body + '\n\nAct on it now: change what you are doing if it asks for that, and answer it in your next reply.', read });
    return true;
  }
  const independent = job.solo || job.plan, ok = (!independent && Boolean(swarm.noteToAgent(body, read))) || swarm.noteFromUser(body, read, independent);
  if (!ok) job.notes.delete(nid); return ok;
}
function cancel(id) {
  const job = jobs.get(id);
  if (!job) return; job.cancelled = true;
  if (job.studioBackend && typeof job.studioBackend.cancel === 'function') {
    try { job.studioBackend.cancel(id); } catch (e) {}
    job.end();
    return;
  }
  try { job.abort.abort(); } catch (e) {}
  if (job.usesSwarm) { swarm.stopAll(); harness.killJobs(); }
  else if (job.hctx && typeof job.hctx.killJobs === 'function') { try { job.hctx.killJobs(); } catch (e) {} }
  denyAll(id); cancelQuestions(id); job.end();
}
function cancelAll(options) {
  if (automationRun && options && options.keepAutomation) return; if (automationRun) automationStopped = true;
  for (const id of [...jobs.keys()]) cancel(id); swarm.stopAll(); denyAll(); cancelQuestions(); harness.killJobs();
}
module.exports = { send, note, cancel, cancelAll, compact, sessionEnd, approve, answer, setAccess, onHarnessEvent, configure(o) { if (o && typeof o.root === 'function') { rootBase = o.root; brain.configure({ root: o.root }); } if (o && typeof o.onTurnComplete === 'function') onTurnComplete = o.onTurnComplete; }, runHeadless };
