'use strict';
const { app } = require('electron');
const path = require('node:path'), shared = require('../studios/shared.cjs');
const { createFsTools } = require('./fs-tools.cjs');
const { createShellTools } = require('./shell-tools.cjs');
const { createViewTools } = require('./view-tools.cjs');
const { createImageTools } = require('./image-tools.cjs');
const { createWebTools } = require('./web-tools.cjs');
const vision = require('../vision.cjs'), rust = require('../rust-bridge.cjs'), library = require('./library.cjs'), jevRouter = require('./jev-router.cjs');
const SMART_CALL_DEFS = rust.callSync('harness.smart_call_defs', {});
const {
  agentsMd, changes, browserTools, declaredTools: declared, decisionTools,
  brain, brainTools, brainPrompt, brainTasks, plugins, pluginTools, designTools, skillTools, managerTools,
  S, TODO, GOAL_SET, GOAL, PRESENT, ASK_USER, REQUEST_WORKSPACE, READ_ONLY, spillDir, attachmentsDir, rel, cut,
} = shared;
const state = { root: null, scratch: false, access: 'turbo', approver: null, questioner: null, sink: () => {}, brain: false, studio: 'base', work: 0, brainBase: 0, toolsRev: 0, unlocked: new Set(), onAgentUnlock: null, getAgentTools: null, handoffDir: null }, todos = new Map();
const skillTurn = { active: new Map(), misses: new Set(), tools: new Set(), mutated: false };
const MUTATING_FS = new Set(['write', 'edit', 'apply_patch', 'delete', 'move']);
let sessionGuardSeq = 0;

function unlockFrom(studio, unlocked, name, args, result) {
  const added = rust.callSync('harness.policy.unlock_from', {
    studio: String(studio || 'base'),
    name: String(name || ''),
    args: args || {},
    result: result === undefined ? null : result,
  });
  if (!Array.isArray(added) || !added.length) return false;
  const before = unlocked.size;
  for (const t of added) if (t) unlocked.add(t);
  return unlocked.size !== before;
}
const has = (env, name) => Boolean(env.unlocked && env.unlocked.has(name));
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
  const combinedUnlocked = new Set(env.unlocked || []);
  if (Array.isArray(opts.jevUnlocked)) {
    for (const u of opts.jevUnlocked) if (u) combinedUnlocked.add(u);
  }
  const jevUnlocked = [...combinedUnlocked];
  const smartCallDefs = jevRouter.ACTIVE_STUDIOS.has(env.studio) && !opts.portion ? SMART_CALL_DEFS : [];
  const studioMod = studios().get(env.studio);
  if (studioMod && typeof studioMod.defsFor === 'function') {
    const custom = studioMod.defsFor(role, opts, {
      files: t.files, shell: t.shell, view: t.view, images: t.images, web: t.web, S,
      unlocked: (n) => combinedUnlocked.has(n),
      jevUnlocked,
      smartCallDefs,
    });
    if (Array.isArray(custom)) return custom;
  }
  if (role !== 'main' && !(env.team && (role === 'manager' || role === 'worker'))) return [];
  let list = t.files.defs.slice();
  if (opts.portion && role === 'worker') return list.concat(t.images.defs, skillTools.readDefs, opts.commands ? t.shell.defs.concat(t.web.defs) : []);
  const hasJobs = Boolean(t.shell && typeof t.shell.jobs === 'function' && t.shell.jobs().length > 0);
  const policy = rust.callSync('harness.policy.studio_tool_policy', {
    studio: env.studio,
    role,
    opts,
    browserOpen: browserTools.isOpen(),
    hasJobs,
    unlockedTools: jevUnlocked,
  });
  const noFolder = env.scratch || !env.root;
  if (opts.plan) {
    let planList = (policy.smartCall ? SMART_CALL_DEFS : []).concat(list.filter((d) => READ_ONLY.has(d.name)));
    if (env.brain) planList = planList.concat(brainTools.defsFor(false));
    return planList.concat(
      t.images.defs,
      policy.design ? designTools.lookDefs : [],
      skillTools.readDefs,
      role === 'main' && policy.managers ? managerTools.readDefs : [],
      plugins.defs({ plan: true }),
      TODO,
      role === 'main' && !opts.report ? (noFolder ? [ASK_USER, REQUEST_WORKSPACE] : [ASK_USER]) : [],
    );
  }
  const shellDefs = policy.jobs ? t.shell.defs : t.shell.defs.filter((d) => d.name === 'shell');
  const bDefs = policy.browser ? browserTools.defs : (policy.browserOpenTool ? browserTools.openDef : []);
  const pages = policy.web ? t.view.defs : [];
  const webResearchDefs = policy.webResearch ? t.web.defs : [];
  list = (policy.smartCall ? SMART_CALL_DEFS : []).concat(list, shellDefs, pages, t.images.defs, webResearchDefs, bDefs, plugins.defs(), env.brain ? [] : [TODO]);
  if (env.brain) list = list.concat(brainTools.defsFor(true));
  if (policy.decision || (decisionTools.enabled() && combinedUnlocked.has('decision_ask'))) list = list.concat(decisionTools.defs);
  if (env.team && opts.grant && !opts.solo) list = list.concat(decisionTools.grant);
  list = list.concat(PRESENT);
  if (role === 'main') {
    if (policy.plugins) list = list.concat(pluginTools.defs);
    if (policy.managers) list = list.concat(managerTools.defs);
    list = list.concat(GOAL_SET, ASK_USER, ...(noFolder ? [REQUEST_WORKSPACE] : []));
  }
  if (policy.design) {
    list = list.concat(designTools.readDefs);
    if (role === 'main' || role === 'manager') list = list.concat(designTools.defs.filter((d) => d.name === 'design_save'));
  }
  list = list.concat(!policy.skillSave ? skillTools.readDefs : skillTools.defs);
  if (env.team && !opts.solo) {
    const team = declared.forRole(role, { ...opts, brainTalk: env.brain && Boolean(brain.root()) });
    list = list.concat(role === 'main' && !policy.portions ? team.filter((d) => d.name !== 'team_portions') : team);
  }
  if (role === 'main' && opts.goal) list.push(GOAL); return list;
}
const globalTools = { files, shell, view, images, web };
const defsFor = (role, opts = {}) => assembleDefs({ studio: state.studio, brain: state.brain, scratch: state.scratch, root: state.root, tools: globalTools, team: true, unlocked: state.unlocked }, role, opts);
const describe = (name, args) => rust.callSync('harness.describe', { studio: state.studio, name: String(name || ''), args: args || {} });
const isLooking = (name, args) => rust.callSync('harness.is_looking', { studio: state.studio, name: String(name || ''), args: args || {} });
const fit = (result) => (typeof result !== 'string' || result.length <= 40000 ? result : rust.callSync('harness.fit', { text: result, spillFile: path.join(spillDir(), 'tool-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7) + '.txt') }));
async function call(agent, name, args, signal) {
  const result = await callInner(agent, name, args, signal);
  if (unlockFrom(state.studio, state.unlocked, name, args, result)) state.toolsRev++; // the swarm's tool lists are cached by this
  return result;
}
async function callInner(agent, name, args, signal) {
  try {
    const a = args || {}, studioMod = studios().get(state.studio);
    if (name === 'smart_call') {
      skillTurn.tools.add(name);
      const role = agent === 'main' ? 'main' : 'subagent';
      const activeNames = typeof state.getAgentTools === 'function'
        ? state.getAgentTools(agent)
        : defsFor('main', { brain: state.brain }).map((d) => d.name);
      return fit(await jevRouter.smartCall(a, {
        studio: state.studio,
        role,
        root: state.root,
        brain: state.brain,
        handoffDir: state.handoffDir,
        alreadyLoaded: [...skillTurn.active.keys()],
        activeTools: activeNames,
        onSkillLoad: (k) => {
          if (agent === 'main' && k && k.id && !skillTurn.active.has(k.id)) {
            try { skillTurn.active.set(k.id, library.governance.extractRules(k)); } catch {}
          }
          if (state.studio === 'design' && k && k.id) {
            try { const ds = studios().get('design'); if (ds && ds.tools && typeof ds.tools.markLoaded === 'function') ds.tools.markLoaded(agent, k.id); } catch {}
          }
        },
        onResourceLoad: (rid) => {
          if (state.studio === 'design' && rid) {
            try { const ds = studios().get('design'); if (ds && ds.tools && typeof ds.tools.markLoaded === 'function') ds.tools.markLoaded(agent, rid); } catch {}
          }
        },
        onUnlock: (unlockedTools, unlockedGroups) => {
          if (!Array.isArray(unlockedTools) || !unlockedTools.length) return;
          if (agent !== 'main' && typeof state.onAgentUnlock === 'function') {
            state.onAgentUnlock(agent, unlockedTools, unlockedGroups);
            return;
          }
          let changed = false;
          for (const ut of unlockedTools) {
            if (ut && !state.unlocked.has(ut)) { state.unlocked.add(ut); changed = true; }
          }
          if (agent === 'main' && typeof state.onAgentUnlock === 'function') {
            state.onAgentUnlock('main', unlockedTools, unlockedGroups);
          }
          if (changed) state.toolsRev++;
        },
      }));
    }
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
      const wasOpen = browserTools.isOpen();
      const out = fit(await browserTools.call(agent, name, a, { approve: askUser }));
      if (browserTools.isOpen() !== wasOpen) state.toolsRev++;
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
    handoffDir: opts.handoffDir || null,
    work: 0,
    unlocked: new Set(),
    loadedResources: new Set(),
    brainBase: brain.writeCount(),
    sink: typeof opts.sink === 'function' ? opts.sink : () => {},
    approver: typeof opts.approver === 'function' ? opts.approver : null,
    questioner: typeof opts.questioner === 'function' ? opts.questioner : null,
    onUnlock: typeof opts.onUnlock === 'function' ? opts.onUnlock : null,
    onSkillLoad: typeof opts.onSkillLoad === 'function' ? opts.onSkillLoad : null,
    onResourceLoad: typeof opts.onResourceLoad === 'function' ? opts.onResourceLoad : null,
  };
  const sTodos = new Map();
  const sSkillTurn = { active: new Map(), misses: new Set(), tools: new Set(), mutated: false };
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
    if (s.studio === 'design' && k && k.id) {
      try { const ds = studios().get('design'); if (ds && ds.tools && typeof ds.tools.markLoaded === 'function') ds.tools.markLoaded('main', k.id); } catch {}
    }
    if (s.onSkillLoad && k) { try { s.onSkillLoad(k); } catch {} }
  };
  const onResourceLoad = (rid) => {
    if (rid) s.loadedResources.add(String(rid));
    if (s.studio === 'design' && rid) {
      try { const ds = studios().get('design'); if (ds && ds.tools && typeof ds.tools.markLoaded === 'function') ds.tools.markLoaded('main', rid); } catch {}
    }
    if (s.onResourceLoad && rid) { try { s.onResourceLoad(rid); } catch {} }
  };
  const onSkillMiss = (q) => { if (q) sSkillTurn.misses.add(String(q).slice(0, 120)); };

  const guardSession = 'hctx-' + (++sessionGuardSeq);
  const sTools = { files: sFiles, shell: sShell, view: sView, images: sImages, web: sWeb };
  const sDefsFor = (role, dOpts = {}) => assembleDefs({ studio: s.studio, brain: s.brain, scratch: s.scratch, root: s.root, tools: sTools, team: false, unlocked: s.unlocked }, role, dOpts);

  async function sCall(agent, name, args, signal) {
    const pre = rust.callSync('harness.policy.guard_pre', {
      session: guardSession,
      agent: String(agent || 'main'),
      name: String(name || ''),
      args: args || {},
    });
    if (pre && pre.blocked) {
      return { error: pre.error || 'Blocked repeated identical tool call.' };
    }
    const result = await sCallInner(agent, name, args, signal);
    const prevUnlocked = s.unlocked.size;
    unlockFrom(s.studio, s.unlocked, name, args, result);
    if (s.unlocked.size !== prevUnlocked && s.onUnlock) {
      try { s.onUnlock([...s.unlocked], []); } catch {}
    }
    const errMsg = result && typeof result === 'object' && typeof result.error === 'string' ? result.error : null;
    const post = rust.callSync('harness.policy.guard_post', {
      session: guardSession,
      agent: String(agent || 'main'),
      name: String(name || ''),
      args: args || {},
      error: errMsg,
    });
    let out = result;
    if (errMsg && post && post.errorSuffix) {
      out = { ...result, error: result.error + post.errorSuffix };
    }
    return withNotes(out, post && Array.isArray(post.notes) ? post.notes : []);
  }

  async function sCallInner(agent, name, args, signal) {
    try {
      const a = args || {}, studioMod = studios().get(s.studio);
      if (agent === 'main') {
        sSkillTurn.tools.add(name);
        if (MUTATING_FS.has(name)) sSkillTurn.mutated = true;
      }
      if (name === 'smart_call') {
        s.work++;
        const activeNames = sDefsFor('main', { brain: s.brain }).map((d) => d.name);
        return fit(await jevRouter.smartCall(a, {
          studio: s.studio,
          role: 'main',
          root: s.root,
          brain: s.brain,
          handoffDir: s.handoffDir,
          alreadyLoaded: [...sSkillTurn.active.keys(), ...s.loadedResources],
          activeTools: activeNames,
          onSkillLoad,
          onResourceLoad,
          onUnlock: (unlockedTools, unlockedGroups) => {
            if (Array.isArray(unlockedTools)) {
              for (const ut of unlockedTools) if (ut) s.unlocked.add(ut);
              if (s.onUnlock) { try { s.onUnlock(unlockedTools, unlockedGroups); } catch {} }
            }
          },
        }));
      }
      if (studioMod && typeof studioMod.call === 'function') {
        const handled = await studioMod.call(agent, name, a, signal, {
          root: () => s.root, access: () => state.access, approve: sAskUser, fit, web: sWeb,
          onSkillLoad, onSkillMiss,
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
      if (name === 'goal_set') {
        const goalText = cut(a.goal, 260);
        if (!goalText) return { error: 'goal is required.' };
        s.sink({ type: 'goal_set', goal: goalText, checks: Array.isArray(a.checks) ? a.checks : [] });
        return 'Goal set: ' + goalText;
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
      const custom = studioMod.parallel(name, args);
      if (typeof custom === 'boolean') return custom;
    }
    return rust.callSync('harness.parallel', { studio: s.studio, name: String(name || ''), args: args || {} });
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
    brainStats: () => ({ work: s.work, wrote: brain.writeCount() - s.brainBase }),
    skillTracking: () => ({ active: [...sSkillTurn.active.values()], misses: [...sSkillTurn.misses], tools: [...sSkillTurn.tools], mutated: sSkillTurn.mutated }),
    loadedSkills: () => [...sSkillTurn.active.keys()],
    markSkillLoaded: onSkillLoad,
    unlock: (list) => { if (Array.isArray(list)) for (const t of list) if (t) s.unlocked.add(t); },
    close: () => { try { rust.callSync('harness.policy.guard_drop', { session: guardSession }); } catch {} },
    todosOf: (agent) => sTodos.get(agent) || [],
    killJobs: () => sShell.killAll(),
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
  toolsRevision: () => state.toolsRev,
  unlock: (list) => { let changed = false; if (Array.isArray(list)) for (const t of list) if (t && !state.unlocked.has(t)) { state.unlocked.add(t); changed = true; } if (changed) state.toolsRev++; return changed; },
  markSkillLoaded: (k) => { if (k && k.id && !skillTurn.active.has(k.id)) { try { skillTurn.active.set(k.id, library.governance.extractRules(k)); } catch {} } },
  setHandoffDir: (d) => { state.handoffDir = d || null; },
  setAgentUnlock: (fn) => { state.onAgentUnlock = typeof fn === 'function' ? fn : null; },
  setAgentTools: (fn) => { state.getAgentTools = typeof fn === 'function' ? fn : null; },
  setBrain: (on) => { state.brain = on === true; state.work = 0; state.brainBase = brain.writeCount(); },
  // once per team turn (chat.cjs): also forget the tools the last turn turned on
  resetSkillTracking: () => { skillTurn.active.clear(); skillTurn.misses.clear(); skillTurn.tools.clear(); skillTurn.mutated = false; if (state.unlocked.size) { state.unlocked.clear(); state.toolsRev++; } },
  skillTracking: () => ({ active: [...skillTurn.active.values()], misses: [...skillTurn.misses], tools: [...skillTurn.tools], mutated: skillTurn.mutated }),
  brainStats: () => ({ work: state.work, wrote: brain.writeCount() - state.brainBase }),
  brainOn: () => state.brain,
  talkOn: () => state.brain && Boolean(brain.root()),
  brainPrompt: (opts) => (state.brain ? brainPrompt.text(opts) : ''),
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
  pushTodos: () => { if (state.brain) state.sink({ type: 'todo', agent: 'main', todos: brainTasks.todosOf('main') }); },
  killJobs: () => shell.killAll(),
  jobs: () => shell.jobs(),
};
