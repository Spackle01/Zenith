'use strict';

// Chat with the main agent: one request = one job, streamed back to the window that asked
// (chat:event delta | think | step | todo | present | goal | done | error).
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
const decision = require('./decision.cjs');
const library = require('./harness/library.cjs');
const plugins = require('./plugins.cjs');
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
const AUTO_CONTINUE = 12;  // times one turn resumes after waiting for subagents it left running (or for their messages)
const GOAL_ROUNDS = 40, GOAL_MAX = 200;
const TEAM_WAIT_MS = 1800 * 1000;
const BRAIN_CHECKPOINT_WORK = 4;   // tool calls in a turn before "wrote nothing to the brain" is worth a reminder



function systemPrompt(opts, team) {
  // The user's standing instructions come first: they are read before anything else.
  const parts = [P.standing(userInstructions.get())].filter(Boolean);
  const mine = opts.brain && !opts.plan ? P.brainTodo : (s) => s;
  if (!opts.plan) parts.push(opts.solo ? mine(P.SOLO.replace(/\{\{model\}\}/g, opts.soloModel || 'the selected')) : [P.TEAM, libraryText(opts.brain), team].filter(Boolean).join('\n\n'));
  parts.push(P.BASE, mine(P.WORK));
  if (opts.brain) parts.push(harness.brainPrompt({ full: Boolean(opts.solo), role: 'main', solo: opts.solo && !opts.plan }));
  if (!opts.plan && decision.available()) parts.push(P.DECISION);
  if (!opts.plan) parts.push(P.PLUGINS);
  if (opts.plan) parts.push(P.PLAN);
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
let rootOf = () => null;
let mainJob = null;                 // the job whose main agent is running (todo / goal events go there)

/* ---------- approvals (Ask access) ---------- */
let approvalTarget = null;          // webContents of the latest chat window
const approvals = new Map();        // key -> resolve
let aSeq = 0;
harness.setApprover((info) => new Promise((resolve) => {
  if (approvalTarget && approvalTarget.isDestroyed()) approvalTarget = null;   // the window that asked is gone
  const wc = approvalTarget;
  if (!wc || wc.isDestroyed()) return resolve(false);
  const key = 'a' + (++aSeq);
  approvals.set(key, resolve);
  const who = info.agent === 'main' ? '' : (swarm.list().find((a) => a.id === info.agent) || {}).name || info.agent;
  wc.send('chat:approval', { key, agent: info.agent, name: who, command: String(info.command || '').slice(0, 4000), description: String(info.description || '').slice(0, 200) });
}));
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
  if (ev.type === 'todo' && ev.agent === 'main') job.emit('todo', null, { todos: ev.todos });
  else if (ev.type === 'present' && Array.isArray(ev.files) && ev.files.length) job.emit('present', null, { files: ev.files });
  else if (ev.type === 'goal') job.goalState = { status: ev.status, summary: ev.summary };
}
harness.setSink(onHarnessEvent);

function send(contents, req) {
  const id = req && typeof req.id === 'string' && /^[\w-]{1,64}$/.test(req.id) && !jobs.has(req.id) ? req.id : 'c' + (++seq) + '-' + Date.now().toString(36);
  let finished = false;
  const job = {
    abort: new AbortController(), cancelled: false, goalState: null,
    notes: new Map(),      // note id -> whether the lead has been given it (notes the user wrote while it worked, see note())
    emit: (type, text, extra) => { if (!finished && !contents.isDestroyed()) contents.send('chat:event', { id, type, text, ...(extra || {}) }); },
  };
  const close = (type, msg) => {
    if (finished) return;
    // Notes the lead never got (the turn ended or was stopped first) are taken back out of its mail; the window knows which they are
    // (the ones it was never told were read) and decides what to do with them.
    if ([...job.notes.values()].some((read) => !read)) swarm.dropNotes();
    job.emit(type, msg);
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
    harness.setRoot(rootOf());
    // Brain mode travels with the message: it decides the tools and instructions of this turn. A turn that
    // works (not one that only plans) always has a brain to work in: Zenith makes, colours and seeds it itself.
    const planning = req.mode === 'plan' && !(req.goal && typeof req.goal.objective === 'string' && req.goal.objective.trim());
    if (req.brain === true && !planning) {
      try {
        const ready = brainStart.ensure();
        if (ready.ok) { brainTasks.setBrain(ready.brain); if (ready.created) job.emit('step', 'Made the brain ' + ready.brain + (ready.seeded.length ? ' · ' + ready.seeded.length + ' notes from the project' : '')); }
      } catch (e) { /* the agents can still make a brain themselves */ }
    }
    harness.setBrain(req.brain === true);
    if (req.access === 'ask' || req.access === 'turbo') setAccess(req.access);
    const goal = req.goal && typeof req.goal.objective === 'string' && req.goal.objective.trim()
      ? { objective: req.goal.objective.trim().slice(0, 4000), max: Math.min(GOAL_MAX, Math.max(1, Number(req.goal.max) || GOAL_ROUNDS)) }
      : null;
    const solo = req.work === 'agent';
    const wantsDecision = decision.available();
    const opts = { plan: req.mode === 'plan' && !goal, goal: Boolean(goal), solo, soloModel: model.name || model.id, decision: wantsDecision, grant: wantsDecision && !solo, brain: req.brain === true };
    const session = typeof req.session === 'string' && /^[\w-]{1,64}$/.test(req.session) ? req.session : id;
    // The team roster and the preset library are only needed when a team may be started.
    const team = opts.plan || solo ? '' : catalog.rosterText(await catalog.roster(), model, swarm.loadOf);
    const effort = await effortsFor(model, EFFORT_OF[req.effort] || 'high');
    if (job.cancelled) return job.end();
    const sys = systemPrompt(opts, team);
    const defs = harness.defsFor('main', opts);
    mainJob = job;
    const latest = messages[messages.length - 1].content;
    const files = attachments.resolve(rootOf(), messages[messages.length - 1].attachments);
    const attached = attachments.note(files);          // what came with the message, named for every agent that reads the request
    swarm.begin(model, (text) => job.emit('step', text), opts, job.abort.signal, goal ? goal.objective : latest + attached);

    // What is new for the main agent in this turn; everything before it comes from its memory when it has one.
    const { mem, continued } = recall(session, model, messages);
    let input = latest + attached;
    // A turn that broke off leaves the lead without its own account of it (an API model's history of the turn is dropped, a CLI's
    // session may be gone): it is told that, and what the team did meanwhile, so "continue" never starts from nothing.
    const remembered = Boolean(mem.history) || Boolean(mem.cli && mem.cli.ref && mem.cli.model === model.id);
    const interrupted = continued ? mem.broken : '';
    const gap = continued && (Boolean(interrupted) || !remembered);
    mem.broken = '';
    const state = (!continued || gap) && !solo ? swarm.stateNote() : '';
    if (state) input += '\n\n' + state;
    if (gap) {
      const meanwhile = solo ? '' : swarm.reportsMessage(swarm.childrenOf('main'));
      input += '\n\n' + P.resumed(interrupted, remembered) + (meanwhile ? '\n\n' + meanwhile : '');
    }
    if (goal) {
      input += '\n\n' + P.goalRound(goal.objective, 1, goal.max);
      job.emit('goal', null, { state: 'active', round: 1, max: goal.max });
    }
    const root = rootOf();
    const userContent = await messageWithPictures(job, model, files, input, latest);
    if (job.cancelled) return job.end();
    let msgs = [...(continued && mem.history ? mem.history : messages.slice(0, -1).map((m) => asModelMessage(m, root))), { role: 'user', content: userContent }];
    let resumeInput = continued ? input : '';
    mem.last = hash(latest);
    let out = '';
    try {
      for (let round = 1; ; round++) {
        let roundText = '';
        for (let k = 0; ; k++) {
          let fresh = true, hist = null;
          const text = await engine.turn({
            model, effort, sys, messages: msgs, caller: 'main', session, signal: job.abort.signal, tools: defs, priority: 1000,
            cli: mem.cli, resumeInput, keepOnError: true,
            onText: (t) => { if (fresh && out) job.emit('delta', '\n\n'); fresh = false; job.emit('delta', t); },
            onThink: () => job.emit('think'),
            onRetry: (n) => job.emit('step', 'Retrying (' + n + ')'),
            onUsage: (u) => swarm.noteUsage('main', u),
            callTool: (name, args, signal) => swarm.call('main', name, args, signal),
            inbox: () => swarm.takeInbox(),
            onHistory: (h) => { hist = h; },
          });
          if (text) { out += (out ? '\n\n' : '') + text; roundText += (roundText ? '\n\n' : '') + text; }
          msgs = hist || [...msgs, { role: 'assistant', content: text || '(waiting for subagents)' }];
          remember(mem, hist);
          // One agent works alone: its engine turn already ran the whole tool loop. A note the user wrote at the end of it is still
          // to be answered, so the turn goes on once with it.
          if (solo && !swarm.hasNote()) break;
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
      // Brain mode: a turn that did real work and wrote nothing down gets one more step to keep what it learned.
      if (opts.brain && !opts.plan && !job.cancelled) {
        const stats = harness.brainStats();
        const nudges = [];
        if (stats.work >= BRAIN_CHECKPOINT_WORK && stats.wrote === 0) nudges.push(P.BRAIN_CHECKPOINT);
        // The job's list in the brain must not end the turn with open items nobody is working on.
        const left = swarm.runningChildren('main').length ? [] : brainTasks.openFor('main');
        if (left.length) nudges.push(P.brainOpen(left));
        // Questions the team put to the lead in a thread are answered there, not left for good.
        const asked = swarm.runningChildren('main').length ? [] : swarm.leadQuestions();
        if (asked.length) nudges.push(P.talkOpen(asked));
        if (nudges.length) {
          job.emit('step', nudges.length > 1 || left.length ? 'Closing the task list' : asked.length && !stats.work ? 'Answering the team' : 'Writing to the brain');
          const nudge = nudges.join('\n\n');
          let hist = null;
          await engine.turn({
            model, effort, sys, messages: [...msgs, { role: 'user', content: nudge }], caller: 'main', session, signal: job.abort.signal, tools: defs, priority: 1000,
            cli: mem.cli, resumeInput: nudge, keepOnError: true,
            onText: () => {},
            onThink: () => job.emit('think'),
            onRetry: (n) => job.emit('step', 'Retrying (' + n + ')'),
            onUsage: (u) => swarm.noteUsage('main', u),
            callTool: (name, args, signal) => swarm.call('main', name, args, signal),
            inbox: () => swarm.takeInbox(),
            onHistory: (h) => { hist = h; },
          });
          if (hist) remember(mem, hist);
        }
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
    job.end();
  })().catch((e) => { catalog.noteFailure(model && model.provider, e && e.message); job.fail((e && e.message) || 'Something went wrong.'); }));
  return id;
}

// Summarise a conversation so it can continue with a much smaller context (/compact).
async function compact(req) {
  const model = cleanModel(req && req.model);
  const messages = cleanMessages(req && req.messages);
  if (!model || !messages.length) return { error: 'Nothing to compact.' };
  const ctrl = new AbortController();
  try {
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
  const ok = swarm.noteFromUser(typeof text === 'string' ? text : '', () => { job.notes.set(nid, true); job.emit('note', null, { note: nid, read: true }); });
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

function cancelAll() { for (const id of [...jobs.keys()]) cancel(id); swarm.stopAll(); denyAll(); harness.killJobs(); }

module.exports = { send, note, cancel, cancelAll, compact, approve, setAccess, onHarnessEvent, configure(o) { if (o && typeof o.root === 'function') { rootOf = o.root; brain.configure({ root: o.root }); } } };
