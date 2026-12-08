'use strict';
const { app } = require('electron');
const path = require('node:path'), shared = require('../studios/shared.cjs');
const { createFsTools } = require('./fs-tools.cjs');
const { createShellTools } = require('./shell-tools.cjs');
const { createViewTools } = require('./view-tools.cjs');
const { createImageTools } = require('./image-tools.cjs');
const { createWebTools } = require('./web-tools.cjs');
const vision = require('../vision.cjs'), rust = require('../rust-bridge.cjs'), library = require('./library.cjs');
const {
  agentsMd, changes, browserTools, declaredTools: declared, decisionTools,
  brain, brainTools, brainPrompt, brainTasks, plugins, pluginTools, designTools, skillTools, managerTools,
  S, TODO, GOAL_SET, GOAL, PRESENT, ASK_USER, REQUEST_WORKSPACE, READ_ONLY, spillDir, attachmentsDir, rel, cut,
} = shared;
const state = { root: null, scratch: false, access: 'turbo', approver: null, questioner: null, sink: () => {}, brain: false, studio: 'base', work: 0, brainBase: 0, toolsRev: 0, unlocked: new Set(), started: new Map(), own: new Map(), browserUsers: new Set() }, todos = new Map();
const skillTurn = { active: new Map(), misses: new Set(), tools: new Set(), mutated: false };
const MUTATING_FS = new Set(['write', 'edit', 'apply_patch', 'delete', 'move']);
// Tools offered only once the work needs them (assembleDefs): the conversation turns them on up front (chat.rs
// Scope); a skill that names one, or a page or stylesheet an agent writes, turns it on for the rest of the
// conversation (chat.cjs hands the names to the next turn): a tool list that shrank again between turns would
// change the start of every request and cost the whole history its prompt cache.
const GATED = ['page_check', 'page_audit', 'skill_save', 'design_save'];
// job_output/job_input/job_kill only matter once a command became a background job: a shell result that names
// one turns them on, and so does a job still running from an earlier turn (jobsRunning).
const JOB_TOOLS = new Set(['job_output', 'job_input', 'job_kill']), JOB_NOTE = /\b[Jj]ob\s+\w+/;
const WEB_FILE = /\.(?:html?|css|jsx|tsx|vue|svelte|svg)\b/i;
const WRITES = new Set(['write', 'edit', 'apply_patch']), LOOKS = new Set(['read', 'list', 'glob', 'grep']);
function unlockFrom(unlocked, name, args, result) {
  const before = unlocked.size;
  if (name === 'shell') {
    let text = ''; try { text = typeof result === 'string' ? result : JSON.stringify(result || ''); } catch {}
    if (JOB_NOTE.test(text.slice(0, 600)) && !unlocked.has('job_output')) unlocked.add('job_output');
  } else if (WRITES.has(name) || LOOKS.has(name)) {
    // a page written, or pages seen in the project (a game in game.js still has its index.html)
    let text = ''; try { text = JSON.stringify(args || {}).slice(0, 4000) + (LOOKS.has(name) ? ' ' + (typeof result === 'string' ? result : JSON.stringify(result || '')).slice(0, 8000) : ''); } catch {}
    if (WEB_FILE.test(text)) { unlocked.add('page_check'); unlocked.add('page_audit'); }
  } else if ((name === 'get_skill' || name === 'skill_get') && result && !result.error) {
    let text = ''; try { text = typeof result === 'string' ? result : JSON.stringify(result); } catch {}
    for (const g of GATED) if (text.includes(g)) unlocked.add(g);
  }
  return unlocked.size !== before;
}
const has = (env, name) => Boolean(env.unlocked && env.unlocked.has(name));
const jobsRunning = (shellTools) => { try { const j = shellTools.jobs(); return Array.isArray(j) && j.some((x) => x && x.status === 'running'); } catch { return false; } };
// The shell group without the job tools until a job exists (see JOB_TOOLS).
const shellDefs = (env, shellTools) => (has(env, 'job_output') || jobsRunning(shellTools) ? shellTools.defs : shellTools.defs.filter((d) => !JOB_TOOLS.has(d.name)));
let _studios = null;
const studios = () => (_studios ||= require('../studios/registry.cjs'));
const askUser = async (agent, info) => (state.access === 'turbo' ? true : !state.approver ? false : Boolean(await state.approver({ agent, ...info }).catch(() => false)));
const files = createFsTools({ getRoot: () => state.root, extraReadRoots: () => [spillDir(), attachmentsDir()], approveOutside: askUser, beforeWrite: changes.beforeWrite });
const shell = createShellTools({ getRoot: () => state.root, spillDir, approve: askUser }), view = createViewTools({ getRoot: () => state.root, spillDir });
const images = createImageTools({ getRoot: () => state.root, extraRoots: () => [spillDir(), path.join(app.getPath('userData'), 'chat'), attachmentsDir()], approveOutside: askUser });
const web = createWebTools({ getRoot: () => state.root, approve: askUser });
// The tools an agent is offered. `env` is the global harness or one chat session: its studio, brain,
// workspace and tool instances; only the global harness (team: true) serves managers, workers and the team tools.
function assembleDefs(env, role, opts = {}) {
  const t = env.tools;
  const studioMod = studios().get(env.studio);
  if (studioMod && typeof studioMod.defsFor === 'function') {
    const custom = studioMod.defsFor(role, opts, { files: t.files, shell: { ...t.shell, defs: shellDefs(env, t.shell) }, view: t.view, images: t.images, web: t.web, S, unlocked: (n) => has(env, n) });
    if (Array.isArray(custom)) return custom;
  }
  if (role !== 'main' && !(env.team && (role === 'manager' || role === 'worker'))) return [];
  let list = t.files.defs.slice();
  if (opts.portion && role === 'worker') return list.concat(t.images.defs, skillTools.readDefs, opts.commands ? shellDefs(env, t.shell).concat(t.web.defs) : []);
  const scoped = opts.scoped === true, noFolder = env.scratch || !env.root;
  if (opts.plan) {
    let planList = list.filter((d) => READ_ONLY.has(d.name));
    if (env.brain) planList = planList.concat(brainTools.defsFor(false));
    return planList.concat(
      t.images.defs,
      !scoped || opts.design ? designTools.lookDefs : [],
      skillTools.readDefs,
      role === 'main' && (!scoped || opts.managers) ? managerTools.readDefs : [],
      plugins.defs({ plan: true }),
      TODO,
      role === 'main' && !opts.report ? (noFolder ? [ASK_USER, REQUEST_WORKSPACE] : [ASK_USER]) : [],
    );
  }
  const bDefs = !scoped || opts.browser || (env.browserOpen ? env.browserOpen() : browserTools.isOpen()) ? browserTools.defs : browserTools.openDef;
  // page_check/page_audit check pages: offered for web work, or once an agent writes a page (unlockFrom)
  const pages = !scoped || opts.web || has(env, 'page_check') ? t.view.defs : [];
  list = list.concat(shellDefs(env, t.shell), pages, t.images.defs, t.web.defs, bDefs, plugins.defs(), env.brain ? [] : [TODO]); if (env.brain) list = list.concat(brainTools.defsFor(true));
  if (opts.decision) list = list.concat(decisionTools.defs); if (env.team && opts.grant && !opts.solo) list = list.concat(decisionTools.grant);
  list = list.concat(PRESENT);
  if (role === 'main') {
    if (!scoped || opts.plugins) list = list.concat(pluginTools.defs);
    if (!scoped || opts.managers) list = list.concat(managerTools.defs);
    // goal_set drives the swarm's drift guard; a one-agent turn had it as a no-op (nothing reads its event)
    list = list.concat(env.team && !opts.solo ? [GOAL_SET] : [], ASK_USER, ...(noFolder ? [REQUEST_WORKSPACE] : []));
  }
  if (!scoped || opts.design || env.studio === 'design') {
    list = list.concat(designTools.readDefs);
    // design_save (a custom design for "Custom designs") when the conversation is about saving one (chat.rs
    // Scope saveDesign: /design-creator, "save this style") or a skill names it; managers carried it always
    if ((role === 'main' || role === 'manager') && (!scoped || opts.saveDesign || has(env, 'design_save'))) list = list.concat(designTools.defs.filter((d) => d.name === 'design_save'));
  }
  // skill_save only for agents that make skills: a conversation about skills, the coach and its scouts
  // (skillWriter, rpc.rs), or one that read a skill telling it to save
  list = list.concat(scoped && !opts.skills && !opts.skillWriter && !has(env, 'skill_save') ? skillTools.readDefs : skillTools.defs);
  if (env.team && !opts.solo) {
    const team = declared.forRole(role, { ...opts, brainTalk: env.brain && Boolean(brain.root()) });
    // team_portions only when the conversation sounds like the same work on many items (chat.rs Scope)
    list = list.concat(role === 'main' && scoped && !opts.portions ? team.filter((d) => d.name !== 'team_portions') : team);
  }
  if (role === 'main' && opts.goal) list.push(GOAL); return list;
}
const globalTools = { files, shell, view, images, web };
// A manager's or worker's gated tools (GATED, job tools, the browser beyond browser_open) are those turned on when it
// started, by anyone, and those it turned on itself since: one agent writing a page or opening a tab must not change
// every other agent's tool list mid-run, since tools come first in what a provider caches and each of them would
// send its whole conversation again uncached. An agent that starts later (Kritik after the builders) gets what the
// team turned on by then. The lead keeps the team's (its final page check), and the conversation the union.
const agentGates = (agent) => {
  if (!agent || agent === 'main') return {};
  let start = state.started.get(agent);
  if (!start) state.started.set(agent, start = { unlocked: new Set(state.unlocked), browser: browserTools.isOpen() });
  const own = state.own.get(agent), unlocked = own && own.size ? new Set([...start.unlocked, ...own]) : start.unlocked;
  return { unlocked, browserOpen: () => browserTools.isOpen() && (start.browser || state.browserUsers.has(agent)) };
};
const gatesKey = (agent) => { const g = agentGates(agent); return g.unlocked ? [...g.unlocked].sort().join(',') + '|' + (g.browserOpen() ? 1 : 0) : ''; };
const defsFor = (role, opts = {}) => assembleDefs({ studio: state.studio, brain: state.brain, scratch: state.scratch, root: state.root, tools: globalTools, team: true, unlocked: state.unlocked,
  ...(opts.gateAgent ? agentGates(opts.gateAgent) : {}) }, role, opts);
const describe = (name, args) => rust.callSync('harness.describe', { studio: state.studio, name: String(name || ''), args: args || {} });
const isLooking = (name, args) => rust.callSync('harness.is_looking', { studio: state.studio, name: String(name || ''), args: args || {} });
// a result over 40K characters is cut and the rest spilled to a file, off the main thread (shell output can be megabytes);
// every caller returns what fit gives from an async call, so a promise is as good as the text
const fit = (result) => (typeof result !== 'string' || result.length <= 40000 ? result : rust.call('harness.fit', { text: result, spillFile: path.join(spillDir(), 'tool-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7) + '.txt') }));
async function call(agent, name, args, signal) {
  const result = await callInner(agent, name, args, signal);
  let own = state.own.get(agent); if (!own) state.own.set(agent, own = new Set());
  // the swarm's tool lists are cached by toolsRev
  if (unlockFrom(state.unlocked, name, args, result) | unlockFrom(own, name, args, result)) state.toolsRev++;
  return result;
}
async function callInner(agent, name, args, signal) {
  try {
    const a = args || {}, studioMod = studios().get(state.studio);
    if (studioMod && typeof studioMod.call === 'function') {
      const handled = await studioMod.call(agent, name, a, signal, { root: () => state.root, access: () => state.access, approve: askUser, fit });
      if (handled !== undefined) { if (name !== 'todo_write' && !brainTools.NAMES.has(name)) state.work++; return handled; }
    }
    if (name !== 'todo_write' && !brainTools.NAMES.has(name)) state.work++;
    if (agent === 'main') {
      skillTurn.tools.add(name);
      if (MUTATING_FS.has(name)) skillTurn.mutated = true;
    }
    if (brainTools.NAMES.has(name)) return !state.brain ? { error: 'Brain mode is off, so the brain is not available. Answer from what you can see.' } : fit(await brainTools.call(agent, name, a));
    for (const [grp, extra] of [[files, false], [shell, true], [view, true], [images, false], [web, true]]) {
      if (grp.defs.some((d) => d.name === name)) return fit(await (extra ? grp.call(agent, name, a, signal) : grp.call(agent, name, a)));
    }
    if (browserTools.NAMES.has(name)) {
      const wasOpen = browserTools.isOpen(), wasUser = state.browserUsers.has(agent);
      const out = fit(await browserTools.call(agent, name, a, { approve: askUser }));
      state.browserUsers.add(agent);
      if (browserTools.isOpen() !== wasOpen || !wasUser) state.toolsRev++;
      return out;
    }
    if (decisionTools.enabled() && decisionTools.defs.some((d) => d.name === name)) return fit(await decisionTools.call(name, a));
    if (pluginTools.defs.some((d) => d.name === name)) return agent !== 'main' ? { error: 'Only the lead can work on plugins.' } : fit(await pluginTools.call(name, a));
    if (skillTools.NAMES.has(name)) {
      if (name === 'skill_save' && state.access !== 'turbo' && !(state.approver && await state.approver({ agent, command: 'skill_save ' + String(a.id || '').slice(0, 40), description: 'Save a skill that every agent can use.' }))) return { error: 'Saving the skill was not allowed.' };
      return fit(await skillTools.call(name, a, {
        brain: state.brain,
        onSkillLoad: (k) => {
          if (agent === 'main' && k && k.id && !skillTurn.active.has(k.id)) {
            try { skillTurn.active.set(k.id, library.governance.extractRules(k)); } catch {}
          }
        },
        onSkillMiss: (q) => { if (agent === 'main' && q) skillTurn.misses.add(String(q).slice(0, 120)); },
      }));
    }
    if (managerTools.NAMES.has(name)) {
      if (agent !== 'main') return { error: 'Only the main agent can inspect or configure managers.' };
      if (managerTools.MUTATING.has(name) && state.access !== 'turbo') {
        const target = String(a.title || a.id || a.manager_id || a.section_id || '').slice(0, 40);
        if (!(state.approver && await state.approver({ agent, command: name + (target ? ' ' + target : ''), description: 'Create, edit, or organize a Manager configuration.' }))) return { error: 'Updating the manager configuration was not allowed.' };
      }
      return fit(await managerTools.call(name, a));
    }
    if (designTools.defs.some((d) => d.name === name)) return fit(await designTools.call(name, a, { root: state.root }));
    if (plugins.defs().some((d) => d.name === name)) {
      if (state.access !== 'turbo' && !(state.approver && await state.approver({ agent, command: name, description: 'Run an installed plugin tool.' }))) return { error: 'Plugin tool not allowed.' };
      return fit(await plugins.call(agent, name, a, signal));
    }
    if (name === 'todo_write') {
      const { todos: list, reply } = rust.callSync('harness.normalize_todos', { args: a });
      todos.set(agent, list); state.sink({ type: 'todo', agent, todos: list }); return reply;
    }
    if (name === 'goal_update') {
      const g = rust.callSync('harness.eval_goal_update', { agent, args: a });
      if (g.error) return g; state.sink({ type: 'goal', status: g.status, summary: g.summary }); return g.reply;
    }
    if (name === 'present') {
      const p = rust.callSync('harness.prepare_present', { root: state.root || '', args: a });
      if (p.error) return { error: p.error }; if (Array.isArray(p.shown) && p.shown.length) state.sink({ type: 'present', files: p.shown }); return p.reply;
    }
    if (name === 'present_files') {
      if (agent !== 'main') return { error: 'Only the main agent can show files to the user.' };
      const list = Array.isArray(a.files) ? a.files.map((p) => rel(state.root, p)).filter(Boolean) : [];
      if (list.length) state.sink({ type: 'present', files: list }); return 'Shown to the user: ' + (list.join(', ') || 'none') + '.';
    }
    if (name === 'request_workspace') {
      if (agent !== 'main') return { error: 'Only the main agent can request a workspace folder.' };
      if (!state.scratch && state.root) return JSON.stringify({ ok: true, workspace: state.root, already_open: true });
      if (!state.questioner) return JSON.stringify({ skipped: true, reason: 'Interactive workspace picker is not attached in this mode.' });
      try {
        const res = await state.questioner({ kind: 'workspace', title: 'Workspace needed', reason: cut(a.reason, 220), suggestedName: cut(a.suggested_name, 80) }, signal);
        if (res && res.ok && res.project && typeof res.project.path === 'string' && res.project.path) {
          state.root = res.project.path; state.scratch = false; files.forgetGrants(); images.forgetGrants();
          return JSON.stringify({ ok: true, workspace: res.project.path, name: res.project.name || '', message: 'Workspace is now open at ' + res.project.path + '. All file and shell tools now run inside it with relative paths.' });
        }
        return typeof res === 'string' ? res : JSON.stringify(res || { cancelled: true });
      } catch (e) { return { error: (e && e.message) || 'Workspace request cancelled.' }; }
    }
    if (name === 'ask_user') {
      if (agent !== 'main') return { error: 'Only the main agent can ask interactive questions.' };
      const parsed = rust.callSync('harness.parse_ask_user', { args: a });
      if (parsed && parsed.error) return { error: parsed.error };
      const questions = parsed && Array.isArray(parsed.questions) ? parsed.questions : [];
      if (!questions.length) return { error: 'Provide at least one question.' };
      if (!state.questioner) return JSON.stringify({ skipped: true, reason: 'Interactive questions are not attached in this mode.' });
      try { const res = await state.questioner({ title: (parsed && parsed.title) || cut(a.title, 80), questions }, signal); return typeof res === 'string' ? res : JSON.stringify(res); }
      catch (e) { return { error: (e && e.message) || 'Question cancelled.' }; }
    }
    return { error: 'Unknown tool: ' + name };
  } catch (e) { return { error: (e && e.message) || 'Tool failed.' }; }
}
const parallel = (name, args) => {
  const studioMod = studios().get(state.studio);
  if (studioMod && typeof studioMod.parallel === 'function') {
    const custom = studioMod.parallel(name, args);
    if (typeof custom === 'boolean') return custom;
  }
  return rust.callSync('harness.parallel', { studio: state.studio, name: String(name || ''), args: args || {} });
};
// The date matters for anything recent (web research, versions, "latest"); it changes the prompt once a day at most.
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const envCache = new Map();
function environmentFor(root, scratch) {
  const key = (root || '') + '|' + Boolean(scratch) + '|' + today();
  let text = envCache.get(key);
  if (text === undefined) {
    text = rust.callSync('harness.environment', { root: root || '', platform: process.platform, isWindows: process.platform === 'win32', hasRoot: Boolean(root), scratch: Boolean(scratch), date: today(), seePrompt: shared.prompts.SEE || '' });
    if (envCache.size > 16) envCache.clear();
    envCache.set(key, text);
  }
  return text;
}
const environment = () => environmentFor(state.root, state.scratch);
const projectNotes = () => (state.scratch ? '' : agentsMd.projectNotes(state.root));

function createSessionContext(opts = {}) {
  const s = {
    studio: String(opts.studio || 'base'),
    root: opts.root || null,
    scratch: Boolean(opts.root && opts.scratch),
    brain: opts.brain === true,
    work: 0,
    unlocked: new Set(Array.isArray(opts.unlocked) ? opts.unlocked.filter((n) => typeof n === 'string') : []),
    brainBase: brain.writeCount(),
    sink: typeof opts.sink === 'function' ? opts.sink : () => {},
    approver: typeof opts.approver === 'function' ? opts.approver : null,
    questioner: typeof opts.questioner === 'function' ? opts.questioner : null,
  };
  const sTodos = new Map(), sLoaded = new Set(); // sLoaded: studio skills already in this turn's conversation
  const sSkillTurn = { active: new Map(), misses: new Set(), tools: new Set(), mutated: false };
  const sErrStreak = { tool: '', count: 0 };
  const trackSessionResult = (name, res) => {
    const isErr = Boolean(res && typeof res === 'object' && typeof res.error === 'string' && res.error);
    if (!isErr) { sErrStreak.tool = ''; sErrStreak.count = 0; return res; }
    sErrStreak.count = sErrStreak.tool === name ? sErrStreak.count + 1 : 1;
    sErrStreak.tool = name;
    if (sErrStreak.count >= 4) {
      return {
        ...res,
        error: res.error + `\n\n[Zenith]: \`${name}\` has failed ${sErrStreak.count} times in a row. Stop repeating it the same way: re-read the error, check the arguments against the tool's description, and take another route (a smaller write with append: true, a targeted edit, another tool).`,
      };
    }
    if (sErrStreak.count === 2) {
      return {
        ...res,
        error: res.error + `\n\n[Zenith]: \`${name}\` failed twice in a row. Check the required arguments, or split large content into smaller pieces, before you retry.`,
      };
    }
    return res;
  };
  const sAskUser = async (agent, info) => (state.access === 'turbo' ? true : !s.approver ? false : Boolean(await s.approver({ agent, ...info }).catch(() => false)));
  const sFiles = createFsTools({ getRoot: () => s.root, extraReadRoots: () => [spillDir(), attachmentsDir()], approveOutside: sAskUser, beforeWrite: changes.beforeWrite });
  const sShell = createShellTools({ getRoot: () => s.root, spillDir, approve: sAskUser });
  const sView = createViewTools({ getRoot: () => s.root, spillDir });
  const sImages = createImageTools({ getRoot: () => s.root, extraRoots: () => [spillDir(), path.join(app.getPath('userData'), 'chat'), attachmentsDir()], approveOutside: sAskUser });
  const sWeb = createWebTools({ getRoot: () => s.root, approve: sAskUser });
  const onSkillLoad = (k) => {
    if (k && k.id && !sSkillTurn.active.has(k.id)) {
      try { sSkillTurn.active.set(k.id, library.governance.extractRules(k)); } catch {}
    }
  };
  const onSkillMiss = (q) => { if (q) sSkillTurn.misses.add(String(q).slice(0, 120)); };

  const sTools = { files: sFiles, shell: sShell, view: sView, images: sImages, web: sWeb };
  const sDefsFor = (role, dOpts = {}) => assembleDefs({ studio: s.studio, brain: s.brain, scratch: s.scratch, root: s.root, tools: sTools, team: false, unlocked: s.unlocked }, role, dOpts);

  // The swarm's loop guard (orchestrator runtime.rs), for a turn that runs here instead: the third identical
  // call gets a note, the fifth and later a firmer one, in the same words and result shape.
  const sSigs = new Map();
  const repeatNote = (agent, name, args) => {
    if (agent !== 'main' || name === 'job_output') return '';
    let sig; try { sig = name + ' ' + JSON.stringify(args || {}).slice(0, 500); } catch { return ''; }
    const n = (sSigs.get(sig) || 0) + 1; sSigs.set(sig, n);
    if (sSigs.size > 40) sSigs.delete(sSigs.keys().next().value);
    if (n === 3) return 'Note from Zenith: third time you have made exactly this call (' + name + '). If the result is unchanged, try a different diagnostic or approach before repeating it.';
    if (n >= 5) return 'Note from Zenith (circuit breaker): ' + n + 'th identical call to `' + name + '` with the same arguments. Do NOT repeat this call again; change your approach, inspect the underlying state, or report the blocker.';
    return '';
  };
  async function sCall(agent, name, args, signal) {
    const note = repeatNote(agent, name, args), result = await sCallInner(agent, name, args, signal);
    unlockFrom(s.unlocked, name, args, result); // the session's list is read again every round
    return withNotes(trackSessionResult(name, result), note ? [note] : []);
  }

  async function sCallInner(agent, name, args, signal) {
    try {
      const a = args || {}, studioMod = studios().get(s.studio);
      if (agent === 'main') {
        sSkillTurn.tools.add(name);
        if (MUTATING_FS.has(name)) sSkillTurn.mutated = true;
      }
      if (studioMod && typeof studioMod.call === 'function') {
        const handled = await studioMod.call(agent, name, a, signal, {
          root: () => s.root, access: () => state.access, approve: sAskUser, fit, web: sWeb,
          onSkillLoad, onSkillMiss, loaded: sLoaded,
        });
        if (handled !== undefined) { if (name !== 'todo_write' && !brainTools.NAMES.has(name)) s.work++; return handled; }
      }
      if (name !== 'todo_write' && !brainTools.NAMES.has(name)) s.work++;
      if (brainTools.NAMES.has(name)) return !s.brain ? { error: 'Brain mode is off, so the brain is not available. Answer from what you can see.' } : fit(await brainTools.call(agent, name, a));
      for (const [grp, extra] of [[sFiles, false], [sShell, true], [sView, true], [sImages, false], [sWeb, true]]) {
        if (grp.defs.some((d) => d.name === name)) return fit(await (extra ? grp.call(agent, name, a, signal) : grp.call(agent, name, a)));
      }
      if (browserTools.NAMES.has(name)) {
        const wasOpen = browserTools.isOpen();
        const out = fit(await browserTools.call(agent, name, a, { approve: sAskUser }));
        if (browserTools.isOpen() !== wasOpen) state.toolsRev++;
        return out;
      }
      if (decisionTools.enabled() && decisionTools.defs.some((d) => d.name === name)) return fit(await decisionTools.call(name, a));
      if (pluginTools.defs.some((d) => d.name === name)) return agent !== 'main' ? { error: 'Only the lead can work on plugins.' } : fit(await pluginTools.call(name, a));
      if (skillTools.NAMES.has(name)) {
        if (name === 'skill_save' && state.access !== 'turbo' && !(s.approver && await s.approver({ agent, command: 'skill_save ' + String(a.id || '').slice(0, 40), description: 'Save a skill that every agent can use.' }))) return { error: 'Saving the skill was not allowed.' };
        return fit(await skillTools.call(name, a, { brain: s.brain, onSkillLoad, onSkillMiss }));
      }
      if (managerTools.NAMES.has(name)) {
        if (agent !== 'main') return { error: 'Only the main agent can inspect or configure managers.' };
        if (managerTools.MUTATING.has(name) && state.access !== 'turbo') {
          const target = String(a.title || a.id || a.manager_id || a.section_id || '').slice(0, 40);
          if (!(s.approver && await s.approver({ agent, command: name + (target ? ' ' + target : ''), description: 'Create, edit, or organize a Manager configuration.' }))) return { error: 'Updating the manager configuration was not allowed.' };
        }
        return fit(await managerTools.call(name, a));
      }
      if (designTools.defs.some((d) => d.name === name)) return fit(await designTools.call(name, a, { root: s.root }));
      if (plugins.defs().some((d) => d.name === name)) {
        if (state.access !== 'turbo' && !(s.approver && await s.approver({ agent, command: name, description: 'Run an installed plugin tool.' }))) return { error: 'Plugin tool not allowed.' };
        return fit(await plugins.call(agent, name, a, signal));
      }
      if (name === 'todo_write') {
        const { todos: list, reply } = rust.callSync('harness.normalize_todos', { args: a });
        sTodos.set(agent, list); s.sink({ type: 'todo', agent, todos: list }); return reply;
      }
      if (name === 'goal_update') {
        const g = rust.callSync('harness.eval_goal_update', { agent, args: a });
        if (g.error) return g; s.sink({ type: 'goal', status: g.status, summary: g.summary }); return g.reply;
      }
      if (name === 'present') {
        const p = rust.callSync('harness.prepare_present', { root: s.root || '', args: a });
        if (p.error) return { error: p.error }; if (Array.isArray(p.shown) && p.shown.length) s.sink({ type: 'present', files: p.shown }); return p.reply;
      }
      if (name === 'present_files') {
        if (agent !== 'main') return { error: 'Only the main agent can show files to the user.' };
        const list = Array.isArray(a.files) ? a.files.map((p) => rel(s.root, p)).filter(Boolean) : [];
        if (list.length) s.sink({ type: 'present', files: list }); return 'Shown to the user: ' + (list.join(', ') || 'none') + '.';
      }
      if (name === 'request_workspace') {
        if (agent !== 'main') return { error: 'Only the main agent can request a workspace folder.' };
        if (!s.scratch && s.root) return JSON.stringify({ ok: true, workspace: s.root, already_open: true });
        if (!s.questioner) return JSON.stringify({ skipped: true, reason: 'Interactive workspace picker is not attached in this mode.' });
        try {
          const res = await s.questioner({ kind: 'workspace', title: 'Workspace needed', reason: cut(a.reason, 220), suggestedName: cut(a.suggested_name, 80) }, signal);
          if (res && res.ok && res.project && typeof res.project.path === 'string' && res.project.path) {
            s.root = res.project.path; s.scratch = false; sFiles.forgetGrants(); sImages.forgetGrants();
            return JSON.stringify({ ok: true, workspace: res.project.path, name: res.project.name || '', message: 'Workspace is now open at ' + res.project.path + '. All file and shell tools now run inside it with relative paths.' });
          }
          return typeof res === 'string' ? res : JSON.stringify(res || { cancelled: true });
        } catch (e) { return { error: (e && e.message) || 'Workspace request cancelled.' }; }
      }
      if (name === 'ask_user') {
        if (agent !== 'main') return { error: 'Only the main agent can ask interactive questions.' };
        const parsed = rust.callSync('harness.parse_ask_user', { args: a });
        if (parsed && parsed.error) return { error: parsed.error };
        const questions = parsed && Array.isArray(parsed.questions) ? parsed.questions : [];
        if (!questions.length) return { error: 'Provide at least one question.' };
        if (!s.questioner) return JSON.stringify({ skipped: true, reason: 'Interactive questions are not attached in this mode.' });
        try { const res = await s.questioner({ title: (parsed && parsed.title) || cut(a.title, 80), questions }, signal); return typeof res === 'string' ? res : JSON.stringify(res); }
        catch (e) { return { error: (e && e.message) || 'Question cancelled.' }; }
      }
      return { error: 'Unknown tool: ' + name };
    } catch (e) { return { error: (e && e.message) || 'Tool failed.' }; }
  }

  const sDescribe = (name, args) => {
    if (name === 'write' && !(args && typeof args.path === 'string' && args.path.trim())) return null;
    if (name === 'apply_patch' && !(args && typeof args.patch === 'string' && args.patch.trim())) return null;
    const studioMod = studios().get(s.studio);
    if (studioMod && typeof studioMod.describe === 'function') {
      const own = studioMod.describe(name, args, (n, a) => rust.callSync('harness.describe', { studio: s.studio, name: String(n || ''), args: a || {} }));
      if (own) return own;
    }
    return rust.callSync('harness.describe', { studio: s.studio, name: String(name || ''), args: args || {} });
  };
  const sParallel = (name, args) => {
    const studioMod = studios().get(s.studio);
    if (studioMod && typeof studioMod.parallel === 'function') {
      if (studioMod.parallel(name, args) === true) return true;
    }
    // The studio's own looks, plus the read-only base tools (read, grep, glob, web_search, ...) by the rule
    // the swarm already runs them under: outside a team they ran one after another.
    const harnessLooking = rust.callSync('harness.parallel', { studio: s.studio, name: String(name || ''), args: args || {} }) === true;
    return harnessLooking || rust.callSync('swarm.orch.looks_only', { name: String(name || ''), args: args || null, harnessLooking }) === true;
  };

  return {
    studio: () => s.studio,
    root: () => s.root,
    defsFor: sDefsFor,
    call: sCall,
    describe: sDescribe,
    parallel: sParallel,
    environment: () => environmentFor(s.root, s.scratch),
    projectNotes: () => (s.scratch ? '' : agentsMd.projectNotes(s.root)),
    brainPrompt: (bOpts) => (s.brain ? brainPrompt.text(bOpts) : ''),
    brainLive: (bOpts) => (s.brain ? brainPrompt.live(bOpts) : ''),
    brainStats: () => ({ work: s.work, wrote: brain.writeCount() - s.brainBase }),
    skillTracking: () => ({ active: [...sSkillTurn.active.values()], misses: [...sSkillTurn.misses], tools: [...sSkillTurn.tools], mutated: sSkillTurn.mutated }),
    todosOf: (agent) => sTodos.get(agent) || [],
    killJobs: () => sShell.killAll(),
    unlockedNames: () => [...s.unlocked],
  };
}
// Notes that go with a tool result, in the swarm's shape (orchestrator host.rs wrap_call_result).
function withNotes(res, notes) {
  if (!notes || !notes.length) return res;
  if (typeof res === 'string') return res + '\n\n[Read before you continue]\n' + notes.join('\n\n');
  if (res && typeof res === 'object' && !Array.isArray(res)) return { ...res, read_before_you_continue: notes };
  return { result: res, read_before_you_continue: notes };
}

module.exports = {
  defsFor, call, describe, parallel, environment, isLooking, projectNotes, fit, spillDir, createSessionContext, withNotes,
  setRoot: (p, opts) => { state.root = p || null; state.scratch = Boolean(p && opts && opts.scratch); files.forgetGrants(); images.forgetGrants(); },
  root: () => state.root,
  isScratch: () => state.scratch,
  toolsRevision: () => state.toolsRev, gatesKey,
  setBrain: (on) => { state.brain = on === true; state.work = 0; state.brainBase = brain.writeCount(); },
  // once per team turn (chat.cjs): the tools turned on are the ones the conversation turned on so far (keep), none
  // for a new one
  resetSkillTracking: (keep) => {
    skillTurn.active.clear(); skillTurn.misses.clear(); skillTurn.tools.clear(); skillTurn.mutated = false;
    const next = Array.isArray(keep) ? keep.filter((n) => typeof n === 'string') : [];
    if (state.unlocked.size || next.length) { state.unlocked.clear(); next.forEach((n) => state.unlocked.add(n)); }
    state.started.clear(); state.own.clear(); state.browserUsers.clear(); state.toolsRev++;
  },
  skillTracking: () => ({ active: [...skillTurn.active.values()], misses: [...skillTurn.misses], tools: [...skillTurn.tools], mutated: skillTurn.mutated }),
  brainStats: () => ({ work: state.work, wrote: brain.writeCount() - state.brainBase }),
  brainOn: () => state.brain,
  unlockedNames: () => [...state.unlocked],
  talkOn: () => state.brain && Boolean(brain.root()),
  brainPrompt: (opts) => (state.brain ? brainPrompt.text(opts) : ''),
  brainLive: (opts) => (state.brain ? brainPrompt.live(opts) : ''),
  brainTasks,
  setAccess: (a) => { state.access = a === 'ask' ? 'ask' : 'turbo'; files.forgetGrants(); images.forgetGrants(); },
  setStudio: (id) => { state.studio = id || 'base'; },
  studio: () => state.studio,
  setApprover: (fn) => { state.approver = typeof fn === 'function' ? fn : null; },
  setQuestioner: (fn) => { state.questioner = typeof fn === 'function' ? fn : null; },
  setBrowserHost: (host) => browserTools.setHost(host),
  setDesignHost: (host) => designTools.setHost(host),
  setPluginHost: (host) => pluginTools.setHost(host),
  setManagerHost: (host) => managerTools.setHost(host),
  setSink: (fn) => { state.sink = typeof fn === 'function' ? fn : () => {}; },
  forget: (agent) => { files.forget(agent); todos.delete(agent); vision.forget(agent); },
  todosOf: (agent) => { if (state.brain) { const t = brainTasks.todosOf(agent); if (t.length) return t; } return todos.get(agent) || []; },
  ownTodosOf: (agent) => todos.get(agent) || [],
  pushTodos: () => { if (state.brain) state.sink({ type: 'todo', agent: 'main', todos: brainTasks.todosOf('main') }); },
  killJobs: () => shell.killAll(),
  jobs: () => shell.jobs(),
};
