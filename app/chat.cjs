'use strict';

// Chat with the main agent: one request = one job, streamed back to the window that asked
// (chat:event delta | think | step | todo | present | changes | goal | note | done | error).
// - Two ways of working, chosen with the AI work mode button next to New chat (req.work):
//   "subagents" (default): the main agent is the lead. For anything to be made it starts a team of managers
//     from presets with one call (swarm.cjs) and coordinates; small things it does itself through the harness.
//     If its turn ends while managers still work, it waits and continues with their reports.
//   "agent": one agent does the whole job itself, with the harness modelled on DeepSeek Harness: no team,
//     subagent or board tools, no lead instructions, no waiting for helpers.
// - Brain mode (req.brain) is a switch below those two, not a third way of working: while it is on, every
//   agent of the turn (lead, managers, workers) gets the project's Brain vault as a few reading/writing
//   tools plus the rules and skills that keep its notes short and findable.
// - It remembers its own work across the turns of a chat: an API model keeps its full history (tool calls
//   and results included), a CLI model resumes its session. Only when that is not possible does a turn
//   start from the plain conversation again.
// - mode "plan": read-only tools, the answer is a plan.  goal: rounds until goal_update says complete/blocked.
// - Shell commands in Ask access wait for the user's Allow/Deny (chat:approval → chat:approve).
// The goal-round wording is adapted from DeepSeek Harness (MIT).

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
const library = require('./harness/library.cjs');
const plugins = require('./plugins.cjs');
const hooks = require('./hooks.cjs');
const { oneLine } = require('./textutil.cjs');
const teamSave = require('./team-save.cjs');
const P = require('./harness/prompts.cjs');
const userInstructions = require('./instructions.cjs');
const attachments = require('./attachments.cjs');
const vision = require('./vision.cjs');

// The presets and skills the lead chooses from (read fresh, so the user's own files show up at once).
const libraryText = (brainOn) => {
  const presets = library.presetList(), skills = library.skillList(null, { brain: Boolean(brainOn) });
  return (presets ? 'Manager presets, to use where they fit (preset: the id before the dash):\n' + presets : '') +
    (skills ? '\n\nSkills. A preset brings its own. Give a manager others with skills when the job calls for them (for example web-games to the logic manager of a game), and give a manager of your own making the ones it should work by:\n' + skills : '');
};
// The prompt bar's effort picker.
const EFFORT_OF = { Low: 'low', Medium: 'medium', High: 'high', Extra: 'xhigh', Max: 'max', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' };
const STOP_HOOK_ROUNDS = 2;  // times a plugin hook on Stop may send the lead back to work after it has finished
const AUTO_CONTINUE = 12;  // times one turn resumes after waiting for subagents it left running (or for their messages)
const GOAL_ROUNDS = 40, GOAL_MAX = 200;
const TEAM_WAIT_MS = 1800 * 1000;
const BRAIN_CHECKPOINT_WORK = 4;   // tool calls in a turn before "wrote nothing to the brain" is worth a reminder



function systemPrompt(opts, team) {
  // The user's standing instructions come first: they are read before anything else.
  const parts = [P.standing(userInstructions.get())].filter(Boolean);
  if (opts.plan) {
    parts.push(opts.report ? P.REPORT_RUN : P.PLAN, 'Read project instructions and the relevant files before drawing conclusions. Use skill_get to discover and read relevant skills. Check important assumptions against what you can inspect.');
  } else {
    if (opts.solo) {
      parts.push(P.SOLO.replace(/\{\{model\}\}/g, () => opts.soloModel || 'the selected'));
      const skills = library.skillList(null, { brain: false });
      if (skills) parts.push('Skills available through skill_get (id: when to use it). Read the relevant ones rather than loading the whole library:\n' + skills);
    } else {
      parts.push(P.TEAM, libraryText(opts.brain));
      if (team) parts.push(team);
    }
    parts.push(opts.brain ? P.brainTodo(P.WORK) : P.WORK, P.PLUGINS);
    if (opts.decision) parts.push(P.DECISION);
    if (opts.grant) parts.push(P.DECISION_GRANT);
  }
  parts.push(P.BASE);
  if (opts.brain) parts.push(harness.brainPrompt({ full: opts.solo && !opts.plan, role: 'main', solo: opts.solo, plan: opts.plan }));
  if (opts.goal) parts.push(P.GOAL);
  parts.push(harness.environment());
  const notes = harness.projectNotes();
  if (notes) parts.push(notes);
  return parts.join('\n\n');
}

// { role, content } for the conversation, and for a user message the files it came with (checked later, against the project).
function cleanMessages(list) {
  return (Array.isArray(list) ? list : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-60)
    .map((m) => {
      const o = { role: m.role, content: m.content.slice(0, 40000) };
      if (m.role === 'user' && Array.isArray(m.attachments) && m.attachments.length) {
        o.attachments = m.attachments.slice(0, attachments.MAX_PER_MESSAGE).map((a) => ({ path: String((a && a.path) || '').slice(0, 600) })).filter((a) => a.path);
      }
      return o;
    });
}

// The conversation as models get it: no extra fields (providers refuse them), the files of earlier messages named in their text.
const asModelMessage = (m, root) => {
  const files = m.attachments ? attachments.resolve(root, m.attachments) : [];
  return { role: m.role, content: files.length ? m.content + attachments.note(files) : m.content };
};

// What the user's message becomes for the model: text, and the attached pictures as pictures when it can see them.
// A model that cannot gets a description written by one that can; a CLI looks with view_image (the text says so).
async function messageWithPictures(job, model, files, input, question) {
  const pics = files.filter((f) => f.image);
  if (!pics.length || model.group !== 'api') return input;
  const loaded = [];
  for (const f of pics) {
    const p = await vision.fromFile(f.abs);
    if (p.ok) loaded.push({ ...p, name: f.rel });
  }
  if (!loaded.length) return input + '\n\n[Zenith: the attached pictures could not be read.]';
  if (vision.canSee(model) !== 'no') return vision.compose(input, loaded);
  job.emit('step', 'Looking at ' + (loaded.length > 1 ? loaded.length + ' pictures' : 'the picture') + ' for ' + (model.name || model.id));
  const text = await vision.describe(loaded, question, { signal: job.abort.signal });
  return input + '\n\n' + (text
    ? '[Zenith: you cannot see pictures, so a vision model described what was attached:\n' + text + ']'
    : '[Zenith: you cannot see pictures and no connected model can describe them (' + loaded.map((p) => p.name).join(', ') + ').]');
}
// A history to keep between turns carries no pictures: their names stay, view_image shows them again.
const forgetPictures = (list) => list.map((m) => (m && m.role === 'user' && vision.imageCount(m.content)
  ? { ...m, content: vision.withoutImages(m.content, '[the pictures were removed from the history; look at them again with view_image if you need them]') } : m));

function cleanModel(m) {
  if (!m || typeof m.id !== 'string') return null;
  return { group: m.group, provider: m.provider, id: m.id, name: typeof m.name === 'string' ? m.name.slice(0, 80) : m.id };
}

// The effort levels of a model change only when the providers or the plugins change, and asking for them
// is a lookup on every message otherwise. A short life keeps a disconnect from being missed.
const EFFORTS_TTL_MS = 60000;
const effortsSeen = new Map();     // provider/id/plugin revision -> { at, efforts }
async function effortsFor(model, want) {
  const catRev = typeof catalog.revision === 'function' ? catalog.revision() : 0;
  const key = model.provider + '/' + model.id + '/' + plugins.revision() + '/' + catRev;
  let seen = effortsSeen.get(key);
  if (!seen || Date.now() - seen.at > EFFORTS_TTL_MS) {
    seen = { at: Date.now(), efforts: await catalog.effortsOf(model.provider, model.id) };
    if (effortsSeen.size > 32) effortsSeen.clear();      // a model list only ever changes, never grows without end
    effortsSeen.set(key, seen);
  }
  return catalog.effortFor({ efforts: seen.efforts }, want);
}

/* ---------- what the main agent remembers of a chat ---------- */
// Per chat session: the CLI session handle and, for API models, the full history of the last turn; `broken` says why the last turn
// broke off (an error, the user's Stop), so that the next one is told.
// A turn continues from it when the conversation the window sends is the one this memory belongs to:
// same model, and the exchange before the new message is the one that was answered last.
const memory = new Map();           // session -> { key, cli, last, history, broken }
const MEMORY_SESSIONS = 12;         // chats whose full history is kept in memory at once
const HISTORY_MAX_CHARS = 400000;   // a history bigger than this is not kept: the next turn starts from the conversation
const hash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex');
// The engine compacts a history above CONTEXT_CHARS; past this size it is not worth keeping between turns.
const remember = (mem, history) => { mem.history = history && engine.sizeOf(history) > HISTORY_MAX_CHARS ? null : history; };
function recall(session, model, messages) {
  const key = model.group + '/' + model.provider + '/' + model.id;
  const prior = messages.slice(0, -1);
  let prevUser = null;
  for (let i = prior.length - 1; i >= 0 && !prevUser; i--) if (prior[i].role === 'user') prevUser = prior[i];
  let mem = memory.get(session);
  const continued = Boolean(mem && mem.key === key && prior.length && prior[prior.length - 1].role === 'assistant' && prevUser && hash(prevUser.content) === mem.last);
  if (!continued) {
    mem = { key, cli: {}, last: '', history: null, broken: '' };
    memory.delete(session);
    memory.set(session, mem);
    if (memory.size > MEMORY_SESSIONS) memory.delete(memory.keys().next().value);
  }
  return { mem, continued };
}

const jobs = new Map();
let seq = 0;
let rootBase = () => null;
let rootPin = null;                  // the folder of the automation that is running: it works there, whatever project the window has open
const rootOf = () => rootPin || rootBase();
let mainJob = null;                 // the job whose main agent is running (todo / goal events go there)

/* ---------- approvals (Ask access) ---------- */
let approvalTarget = null;          // webContents of the latest chat window
const approvals = new Map();        // key -> resolve
let aSeq = 0;
// The window asks the user to allow a command and waits for the answer.
const askUser = (info) => new Promise((resolve) => {
  if (approvalTarget && approvalTarget.isDestroyed()) approvalTarget = null;   // the window that asked is gone
  const wc = approvalTarget;
  if (!wc || wc.isDestroyed()) return resolve(false);
  const key = 'a' + (++aSeq);
  approvals.set(key, resolve);
  const who = info.agent === 'main' ? '' : (swarm.list().find((a) => a.id === info.agent) || {}).name || info.agent;
  wc.send('chat:approval', { key, agent: info.agent, name: who, command: String(info.command || '').slice(0, 4000), description: String(info.description || '').slice(0, 200) });
  hooks.notify('Zenith asks for permission' + (who ? ' for ' + who : '') + ': ' + oneLine(info.command || info.description, 300), 'permission_prompt', { root: rootOf(), session: 'zenith-main' });
});
// Before the user is asked, the PermissionRequest hooks of plugins may answer for them (allow, or refuse); with none that does, the window asks.
harness.setApprover(async (info) => {
  if (hooks.has('PermissionRequest')) {
    const verdict = await hooks.permission(info, { root: rootOf(), session: 'zenith-' + (info.agent || 'main') }).catch(() => null);
    if (verdict && verdict.allow) return true;
    if (verdict && verdict.block) return false;
  }
  return askUser(info);
});
function approve(key, ok) {
  const r = approvals.get(key);
  if (!r) return;
  approvals.delete(key);
  r(Boolean(ok));
}
// Access mode, live: switching to Turbo also lets every command that is waiting for an answer run.
function setAccess(mode) {
  harness.setAccess(mode);
  if (mode !== 'turbo') return;
  for (const [key, r] of approvals) {
    approvals.delete(key);
    r(true);
    if (approvalTarget && !approvalTarget.isDestroyed()) approvalTarget.send('chat:approval', { key, gone: true });
  }
}
function denyAll() {
  for (const [key, r] of approvals) { approvals.delete(key); r(false); if (approvalTarget && !approvalTarget.isDestroyed()) approvalTarget.send('chat:approval', { key, gone: true }); }
}

function onHarnessEvent(ev) {
  const job = mainJob;
  if (!job) return;
  if (ev.type === 'todo' && ev.agent === 'main') {
    job.todos = ev.todos;
    job.emit('todo', null, { todos: ev.todos });
  }
  else if (ev.type === 'present' && Array.isArray(ev.files) && ev.files.length) job.emit('present', null, { files: ev.files });
  else if (ev.type === 'goal') job.goalState = { status: ev.status, summary: ev.summary };
}
harness.setSink(onHarnessEvent);

// The team of this conversation, written down for a restart (team-save.cjs); nothing is written, and nothing removed, when there is no team.
function rememberTeam(session) { const text = swarm.teamSnapshot(); if (text) teamSave.save(session, text, () => ({ agents: swarm.exportAgents(), team: swarm.exportTeam() }), swarm.teamSignature()); }

function send(contents, req) {
  const id = req && typeof req.id === 'string' && /^[\w-]{1,64}$/.test(req.id) && !jobs.has(req.id) ? req.id : 'c' + (++seq) + '-' + Date.now().toString(36);
  let finished = false;
  if (automationRun && !(req && req.automation)) {
    try { contents.send('chat:event', { id, type: 'error', text: 'The automation “' + automationRun + '” is running. Try again when it has finished.' }); } catch (e) { /* the window is gone */ }
    return id;
  }
  const job = {
    abort: new AbortController(), cancelled: false, goalState: null,
    solo: req && req.work === 'agent', todos: [],
    notes: new Map(),      // note id -> whether the lead has been given it (notes the user wrote while it worked, see note())
    emit: (type, text, extra) => { if (!finished && !contents.isDestroyed()) contents.send('chat:event', { id, type, text, ...(extra || {}) }); },
  };
  const close = (type, msg) => {
    if (finished) return;
    // Notes the lead never got (the turn ended or was stopped first) are taken back out of its mail; the window knows which they are
    // (the ones it was never told were read) and decides what to do with them.
    if ([...job.notes.values()].some((read) => !read)) swarm.dropNotes();
    job.emit(type, msg);
    if (job.changes) { changes.end(job.changes); job.changes = null; }
    clearInterval(job.saver);
    if (job.session && !job.solo) rememberTeam(job.session);
    finished = true; jobs.delete(id); swarm.end();
    if (mainJob === job) mainJob = null;
    // No turn is left to answer a command that waits for Allow: its prompt goes away with the window's turn.
    if (!jobs.size) denyAll();
  };
  job.end = () => close('done');
  job.fail = (msg) => close('error', msg);
  jobs.set(id, job);
  approvalTarget = contents;

  const model = cleanModel(req && req.model);
  const messages = cleanMessages(req && req.messages);
  // Anything that throws before the turn's own try block (the roster, the prompt, a tool list) ends the job with an
  // error instead of leaving the chat on "thinking" for ever.
  setImmediate(() => (async () => {
    if (!model || !messages.length || messages[messages.length - 1].role !== 'user') return job.fail('Nothing to send.');
    await plugins.ready();        // the plugins' tools and instructions are part of the turn; they start while the window opens
    if (job.cancelled) return job.end();
    const goal = req.goal && typeof req.goal.objective === 'string' && req.goal.objective.trim()
      ? { objective: req.goal.objective.trim().slice(0, 4000), max: Math.min(GOAL_MAX, Math.max(1, Number(req.goal.max) || GOAL_ROUNDS)) }
      : null;
    // Brain mode travels with the message: it decides the tools and instructions of this turn. A turn that
    // works (not one that only plans) always has a brain to work in: Zenith makes, colours and seeds it itself.
    const planning = (req.mode === 'plan' || req.mode === 'report') && !goal;
    job.plan = planning;
    const solo = job.solo;
    if (solo && !planning && !req.automation && swarm.runningChildren('main').length) swarm.stopAll('Agent mode was selected');
    const root = rootOf();
    harness.setRoot(root);
    // What the turn changes in the workspace is listed under its answer (changes.cjs); a plan only reads.
    if (!planning && root) job.changes = changes.begin(root);
    if (req.brain === true && !planning) {
      try {
        const ready = brainStart.ensure();
        if (ready.ok) { brainTasks.setBrain(ready.brain); if (ready.created) job.emit('step', 'Made the brain ' + ready.brain + (ready.seeded.length ? ' · ' + ready.seeded.length + ' notes from the project' : '')); }
      } catch (e) { /* the agents can still make a brain themselves */ }
    }
    harness.setBrain(req.brain === true);
    if (req.access === 'ask' || req.access === 'turbo') setAccess(req.access);
    if (req.retries !== undefined) engine.setRetry(req.retries, req.retryWait);        // Settings > General: how often a provider error is tried again
    const wantsDecision = decision.available();
    const opts = { plan: planning, report: req.mode === 'report', goal: Boolean(goal), solo, soloModel: model.name || model.id, decision: wantsDecision && !planning, grant: wantsDecision && !solo && !planning, brain: req.brain === true };
    const session = typeof req.session === 'string' && /^[\w-]{1,64}$/.test(req.session) ? req.session : id;
    job.session = session;
    if (!solo) { job.saver = setInterval(() => rememberTeam(session), 5000); job.saver.unref(); }
    // The team roster and the preset library are only needed when a team may be started.
    const team = opts.plan || solo ? '' : catalog.rosterText(await catalog.roster(), model, swarm.loadOf);
    const effort = await effortsFor(model, EFFORT_OF[req.effort] || 'high');
    if (job.cancelled) return job.end();
    const latest = messages[messages.length - 1].content;
    const files = attachments.resolve(root, messages[messages.length - 1].attachments);
    const attached = attachments.note(files);
    // Prompt hooks use the model and scoped tools of this turn, including on the first message.
    swarm.begin(model, (text) => job.emit('step', text), opts, job.abort.signal, goal ? goal.objective : latest + attached);
    mainJob = job;
    const sys = systemPrompt(opts, team);
    const defs = swarm.toolsOf('main');
    // Plugin hooks on the message (UserPromptSubmit): one may refuse it, or add to what the lead is told with it.
    // (the conversation as a file for the hooks that read it: what was said before, and for Stop the answer of this turn as well)
    const said = (answer) => [...messages.filter((m) => typeof m.content === 'string').map((m) => ({ role: m.role, text: m.content })), ...(answer ? [{ role: 'assistant', text: answer }] : [])];
    const hookEnv = { root: rootOf(), signal: job.abort.signal, session, transcript: said() };
    // The lead's history is about to be summed up: the PreCompact hooks run first (they may save the conversation), then the summary is written.
    const sumUp = async () => { job.emit('step', 'Summing up the earlier work'); if (hooks.has('PreCompact')) await hooks.compact('auto', hookEnv); };
    let hookContext = '';
    if (hooks.has('UserPromptSubmit')) {
      job.emit('step', 'Running plugin hooks');
      const gate = await hooks.prompt(messages[messages.length - 1].content, hookEnv);
      if (job.cancelled) return job.end();
      if (gate.block) return job.fail('A plugin hook refused this message: ' + gate.block);
      hookContext = gate.context;
    }

    // What is new for the main agent in this turn; everything before it comes from its memory when it has one.
    const { mem, continued } = recall(session, model, messages);
    let input = latest + attached;
    // A turn that broke off leaves the lead without its own account of it (an API model's history of the turn is dropped, a CLI's
    // session may be gone): it is told that, and what the team did meanwhile, so "continue" never starts from nothing.
    const remembered = Boolean(mem.history) || Boolean(mem.cli && mem.cli.ref && mem.cli.model === model.id);
    const interrupted = continued ? mem.broken : '';
    const gap = continued && (Boolean(interrupted) || !remembered);
    mem.broken = '';
    const mode = JSON.stringify([root, solo, opts.plan, opts.report, opts.brain, opts.goal, opts.decision]);
    const modeChanged = continued && mode !== mem.mode;
    mem.mode = mode;
    const state = (!continued || gap || modeChanged) && !solo && !opts.plan ? swarm.stateNote() : '';
    if (state) input += '\n\n' + state;
    // A conversation whose program was closed since its team worked: the lead hears how the team stood (once).
    if ((!continued || gap || modeChanged) && !solo && !opts.plan && !state) {
      const saved = teamSave.take(session);
      if (saved.text) input += '\n\n' + (swarm.restoreAgents(saved.agents, saved.team) ? P.teamBack(saved.text) : P.teamLost(saved.text));
    }
    if (hookContext) input += '\n\nFrom a plugin hook, with the message:\n' + hookContext;
    if ((!continued || gap) && hooks.has('SessionStart')) {
      const began = await hooks.start(messages.length > 1 ? 'resume' : 'startup', hookEnv);
      if (began.context) input += '\n\nFrom a plugin hook, at the start of the conversation:\n' + began.context;
    }
    if (gap) {
      const meanwhile = solo || opts.plan ? '' : swarm.reportsMessage(swarm.childrenOf('main'));
      input += '\n\n' + P.resumed(interrupted, remembered, solo || opts.plan) + (meanwhile ? '\n\n' + meanwhile : '');
    }
    if (goal) {
      input += '\n\n' + P.goalRound(goal.objective, 1, goal.max);
      job.emit('goal', null, { state: 'active', round: 1, max: goal.max });
    }
    const userContent = await messageWithPictures(job, model, files, input, latest);
    if (job.cancelled) return job.end();
    let msgs = [...(continued && mem.history ? mem.history : messages.slice(0, -1).map((m) => asModelMessage(m, root))), { role: 'user', content: userContent }];
    // Windows CLI shims and some resumed clients keep the initial prompt. Send the current instructions once when their mode changes.
    let resumeInput = !continued ? '' : modeChanged && mem.cli.ref
      ? 'Zenith changed the work configuration. These instructions apply from this turn onward:\n\n' + sys + '\n\nLatest user message:\n' + input
      : input;
    mem.last = hash(latest);
    let out = '';
    try {
      for (let round = 1; ; round++) {
        for (let k = 0; ; k++) {
          let fresh = true, hist = null;
          const text = await engine.turn({
            model, effort, sys, messages: msgs, caller: 'main', session, signal: job.abort.signal, tools: defs, priority: 1000,
            cli: mem.cli, resumeInput, keepOnError: true,
            onText: (t) => { if (fresh && out) job.emit('delta', '\n\n'); fresh = false; job.emit('delta', t); },
            onThink: () => job.emit('think'),
            onRetry: (n) => job.emit('step', 'Retrying (' + n + ')'), onSumUp: sumUp,
            onUsage: (u) => swarm.noteUsage('main', u),
            callTool: (name, args, signal, ctx) => swarm.call('main', name, args, signal, ctx), parallel: swarm.parallel,
            inbox: () => swarm.takeInbox(),
            onHistory: (h) => { hist = h; },
          });
          if (text) out += (out ? '\n\n' : '') + text;
          msgs = hist || [...msgs, { role: 'assistant', content: text || '(no answer yet)' }];
          remember(mem, hist);
          // One agent works alone: its engine turn already ran the whole tool loop. A note the user wrote at the end of it is still
          // to be answered, so the turn goes on once with it.
          if (solo || opts.plan) {
            if (job.cancelled || job.goalState || !swarm.hasNote() || k >= AUTO_CONTINUE) break;
            resumeInput = swarm.takeInbox().join('\n\n');
            msgs = [...msgs, { role: 'user', content: resumeInput }];
            continue;
          }
          // Subagents still running: wait for them (or for a message from one) and continue with what came in.
          const pending = swarm.runningChildren('main');
          if (!(pending.length || swarm.hasMail()) || k >= AUTO_CONTINUE || job.goalState) break;
          if (pending.length && !swarm.hasMail()) {
            job.emit('step', 'Waiting for ' + pending.map((a) => '“' + a.name + '”').join(', '));
            await swarm.waitForTeam(TEAM_WAIT_MS, job.abort.signal);
          }
          if (job.cancelled) break;
          const news = [swarm.progressNote(), swarm.reportsMessage(swarm.childrenOf('main')), ...swarm.takeInbox()].filter(Boolean);
          const still = swarm.runningChildren('main');
          if (still.length) news.push('Still working: ' + still.map((a) => a.id + ' “' + a.name + '”').join(', ') + '.');
          if (!news.length) break;
          resumeInput = news.join('\n\n');
          msgs = [...msgs, { role: 'user', content: resumeInput }];
        }
        if (!goal || job.cancelled) break;
        if (job.goalState) { job.emit('goal', null, { state: job.goalState.status, summary: job.goalState.summary, round, max: goal.max }); break; }
        if (round >= goal.max) { job.emit('goal', null, { state: 'limit', round, max: goal.max }); break; }
        job.emit('goal', null, { state: 'active', round: round + 1, max: goal.max });
        job.emit('step', 'Round ' + (round + 1) + ' of ' + goal.max);
        resumeInput = P.goalRound(goal.objective, round + 1, goal.max);
        msgs = [...msgs, { role: 'user', content: resumeInput }];
        // A plain conversation is cut to its recent part; a history with tool calls is compacted by the engine instead.
        if (!mem.history && msgs.length > 80) msgs = [msgs[0], ...msgs.slice(-60)];
      }
      // One more engine turn after the lead has finished: a nudge it answers (Brain mode keeps what was learned, a plugin hook is not satisfied).
      // `show`: what it says is part of the answer; otherwise the step is for the lead alone.
      const followUp = async (nudge, label, show) => {
        job.emit('step', label);
        let hist = null, fresh = true;
        const text = await engine.turn({
          model, effort, sys, messages: [...msgs, { role: 'user', content: nudge }], caller: 'main', session, signal: job.abort.signal, tools: defs, priority: 1000,
          cli: mem.cli, resumeInput: nudge, keepOnError: true,
          onText: show ? (t) => { if (fresh && out) job.emit('delta', '\n\n'); fresh = false; job.emit('delta', t); } : () => {},
          onThink: () => job.emit('think'),
          onRetry: (n) => job.emit('step', 'Retrying (' + n + ')'), onSumUp: sumUp,
          onUsage: (u) => swarm.noteUsage('main', u),
          callTool: (name, args, signal, ctx) => swarm.call('main', name, args, signal, ctx), parallel: swarm.parallel,
          inbox: () => swarm.takeInbox(),
          onHistory: (h) => { hist = h; },
        });
        if (hist) { msgs = hist; remember(mem, hist); }
        if (show && text) out += (out ? '\n\n' : '') + text;
      };
      if (solo && !opts.plan && !opts.brain && !goal && !job.cancelled) {
        const left = job.todos.filter((t) => t.status !== 'completed');
        if (left.length) await followUp(P.todoOpen(left), 'Reviewing open checklist items', true);
      }
      // Brain mode: a turn that did real work and wrote nothing down gets one more step to keep what it learned.
      if (opts.brain && !opts.plan && !job.cancelled) {
        const stats = harness.brainStats();
        const nudges = [];
        if (stats.work >= BRAIN_CHECKPOINT_WORK && stats.wrote === 0) nudges.push(P.BRAIN_CHECKPOINT);
        // The job's list in the brain must not end the turn with open items nobody is working on.
        const left = !solo && swarm.runningChildren('main').length ? [] : brainTasks.openFor('main');
        if (left.length) nudges.push(P.brainOpen(left));
        // Questions the team put to the lead in a thread are answered there, not left for good.
        const asked = solo || swarm.runningChildren('main').length ? [] : swarm.leadQuestions();
        if (asked.length) nudges.push(P.talkOpen(asked));
        if (nudges.length) {
          await followUp(nudges.join('\n\n'), nudges.length > 1 || left.length ? 'Closing the task list' : asked.length && !stats.work ? 'Answering the team' : 'Writing to the brain', false);
        }
      }
      // Plugin hooks on Stop: one that is not satisfied sends the lead back to work, a few times at most.
      for (let again = 0; again < STOP_HOOK_ROUNDS && !job.cancelled && hooks.has('Stop'); again++) {
        job.emit('step', 'Running plugin hooks');
        const verdict = await hooks.stop(out, again > 0, { ...hookEnv, transcript: said(out) });
        if (job.cancelled || !verdict.block) break;
        await followUp(P.hookStop(verdict.block), 'A plugin hook wants more work', true);
      }
    } catch (e) {
      mem.history = null;             // an unfinished turn is not in it: the next one starts from the conversation
      const stopped = job.cancelled || (e && e.aborted);
      mem.broken = stopped ? 'the user stopped it' : String((e && e.message) || 'an error').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (stopped) return job.end();
      catalog.noteFailure(model.provider, e && e.message);
      return job.fail((e && e.message) || 'Something went wrong.');
    }
    if (job.cancelled) { mem.history = null; mem.broken = 'the user stopped it'; }
    else if (mem.history) remember(mem, forgetPictures(mem.history));
    if (!out && !job.cancelled) { mem.broken = 'no answer came back'; return job.fail('No answer came back.'); }
    if (job.changes && !job.cancelled) {
      const r = await job.changes.finish().catch(() => null);
      if (r && r.files.length) job.emit('changes', null, r);
    }
    job.end();
  })().catch((e) => { catalog.noteFailure(model && model.provider, e && e.message); job.fail((e && e.message) || 'Something went wrong.'); }));
  return id;
}

// Summarise a conversation so it can continue with a much smaller context (/compact).
// A conversation ends (a new chat, or Zenith closing): the SessionEnd hooks run, for at most `ms`.
async function sessionEnd(reason, ms) {
  if (!hooks.has('SessionEnd')) return;
  await hooks.end(reason, { root: rootOf(), session: 'zenith-main', signal: AbortSignal.timeout(Math.max(500, ms || 3000)) }).catch(() => {});
}

// An automation (automations.cjs): the chat pipeline with no window, in the task's folder, read-only unless the task may change things. Resolves { ok, text },
// { ok: false, error } or { ok: false, busy: true } when a chat is going (the run is tried again later). It is stopped after two hours.
let automationRun = '', automationStopped = false;
function runHeadless({ task }) {
  return new Promise((resolve) => {
    if (jobs.size || automationRun) return resolve({ ok: false, busy: true });
    automationRun = task.name; rootPin = task.folder; automationStopped = false;
    const parts = [];
    let failed = '', settled = false, id = '', limit = null;
    const finish = () => {
      if (settled) return;
      settled = true; automationRun = ''; rootPin = null; clearTimeout(limit);
      if (automationStopped && !failed) failed = 'Zenith was closed before it finished.';
      resolve(failed ? { ok: false, error: failed } : { ok: true, text: parts.join('') });
    };
    const sink = { isDestroyed: () => false, send: (_channel, ev) => {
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
  const model = cleanModel(req && req.model);
  const messages = cleanMessages(req && req.messages);
  if (!model || !messages.length) return { error: 'Nothing to compact.' };
  const ctrl = new AbortController();
  try {
    if (hooks.has('PreCompact')) await hooks.compact('manual', { root: rootOf(), session: 'compact', transcript: messages.filter((m) => typeof m.content === 'string').map((m) => ({ role: m.role, text: m.content })) });
    const text = await engine.turn({ model, sys: P.COMPACT, messages: [...messages, { role: 'user', content: 'Write the checkpoint now.' }], caller: 'compact', session: 'compact-' + Date.now().toString(36), signal: ctrl.signal, tools: null });
    return text && text.trim() ? { summary: text.trim() } : { error: 'No summary came back.' };
  } catch (e) {
    return { error: (e && e.message) || 'Compacting failed.' };
  }
}

// A message the user writes while the turn works, without stopping it: the lead reads it at its next step (swarm.noteFromUser says how
// each kind of model gets it). false when there is no turn to give it to (it ended just now): the window then sends it as a message.
function note(id, text, noteId) {
  const job = jobs.get(id);
  if (!job || job.cancelled) return false;
  const nid = typeof noteId === 'string' && /^[\w-]{1,64}$/.test(noteId) ? noteId : 'n' + (++seq);
  job.notes.set(nid, false);
  const body = typeof text === 'string' ? text : '';
  const read = () => { job.notes.set(nid, true); job.emit('note', null, { note: nid, read: true }); };
  // "@Look make it teal" is for that agent of the team; anything else (or a name that is not on the team) is for the lead.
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
  swarm.stopAll();
  denyAll();
  harness.killJobs();
  job.end();
}

// keepAutomation: the window was closed but the program stays for its automations, so a run that is going goes on.
function cancelAll(options) {
  if (automationRun && options && options.keepAutomation) return;
  if (automationRun) automationStopped = true;
  for (const id of [...jobs.keys()]) cancel(id);
  swarm.stopAll(); denyAll(); harness.killJobs();
}

module.exports = { send, note, cancel, cancelAll, compact, sessionEnd, approve, setAccess, onHarnessEvent, configure(o) { if (o && typeof o.root === 'function') { rootBase = o.root; brain.configure({ root: o.root }); } }, runHeadless };
