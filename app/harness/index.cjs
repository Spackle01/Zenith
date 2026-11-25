'use strict';

const { app } = require('electron');
const path = require('node:path');
const shared = require('../studios/shared.cjs');
const { createFsTools } = require('./fs-tools.cjs');
const { createShellTools } = require('./shell-tools.cjs');
const { createViewTools } = require('./view-tools.cjs');
const { createImageTools } = require('./image-tools.cjs');
const { createWebTools } = require('./web-tools.cjs');
const vision = require('../vision.cjs');
const rust = require('../rust-bridge.cjs');
const {
  agentsMd, changes, browserTools, declaredTools: declared, decisionTools,
  brain, brainTools, brainPrompt, brainTasks, plugins, pluginTools, designTools, skillTools, managerTools,
  S, TODO, GOAL_SET, GOAL, PRESENT, ASK_USER, READ_ONLY, spillDir, attachmentsDir, rel, cut,
} = shared;

const state = { root: null, access: 'turbo', approver: null, questioner: null, sink: () => {}, brain: false, studio: 'base', work: 0, brainBase: 0 };
const todos = new Map();
let _studios = null;
const studios = () => (_studios ||= require('../studios/registry.cjs'));
const askUser = async (agent, info) => (state.access === 'turbo' ? true : !state.approver ? false : Boolean(await state.approver({ agent, ...info }).catch(() => false)));

const files = createFsTools({ getRoot: () => state.root, extraReadRoots: () => [spillDir(), attachmentsDir()], approveOutside: askUser, beforeWrite: changes.beforeWrite });
const shell = createShellTools({ getRoot: () => state.root, spillDir, approve: askUser });
const view = createViewTools({ getRoot: () => state.root, spillDir });
const images = createImageTools({ getRoot: () => state.root, extraRoots: () => [spillDir(), path.join(app.getPath('userData'), 'chat'), attachmentsDir()], approveOutside: askUser });
const web = createWebTools({ getRoot: () => state.root, approve: askUser });

function defsFor(role, opts = {}) {
  const studioMod = studios().get(state.studio);
  if (studioMod && typeof studioMod.defsFor === 'function') {
    const custom = studioMod.defsFor(role, opts, { files, shell, view, images, web, S });
    if (Array.isArray(custom)) return custom;
  }
  if (role !== 'main' && role !== 'manager' && role !== 'worker') return [];
  let list = files.defs.slice();
  if (opts.portion && role === 'worker') return list.concat(images.defs, skillTools.readDefs, opts.commands ? shell.defs.concat(web.defs) : []);
  if (opts.plan) {
    let planList = list.filter((d) => READ_ONLY.has(d.name));
    if (state.brain) planList = planList.concat(brainTools.defsFor(false));
    return planList.concat(images.defs, designTools.lookDefs, skillTools.readDefs, role === 'main' ? managerTools.readDefs : [], plugins.defs({ plan: true }), TODO, role === 'main' && !opts.report ? [ASK_USER] : []);
  }
  list = list.concat(shell.defs, view.defs, images.defs, web.defs, browserTools.defs, plugins.defs(), state.brain ? [] : [TODO]);
  if (state.brain) list = list.concat(brainTools.defsFor(true));
  if (opts.decision) list = list.concat(decisionTools.defs);
  if (opts.grant && !opts.solo) list = list.concat(decisionTools.grant);
  list = list.concat(PRESENT);
  if (role === 'main') list = list.concat(pluginTools.defs, managerTools.defs, GOAL_SET, ASK_USER);
  list = list.concat(designTools.readDefs);
  if (role === 'main' || role === 'manager') list = list.concat(designTools.defs.filter((d) => d.name === 'design_save'));
  list = list.concat(skillTools.defs);
  if (!opts.solo) list = list.concat(declared.forRole(role, { ...opts, brainTalk: state.brain && Boolean(brain.root()) }));
  if (role === 'main' && opts.goal) list.push(GOAL);
  return list;
}

const describe = (name, args) => rust.callSync('harness.describe', { studio: state.studio, name: String(name || ''), args: args || {} });
const isLooking = (name, args) => rust.callSync('harness.is_looking', { studio: state.studio, name: String(name || ''), args: args || {} });
const fit = (result) => (typeof result !== 'string' || result.length <= 40000 ? result : rust.callSync('harness.fit', { text: result, spillFile: path.join(spillDir(), 'tool-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7) + '.txt') }));

async function call(agent, name, args, signal) {
  try {
    const a = args || {}, studioMod = studios().get(state.studio);
    if (studioMod && typeof studioMod.call === 'function') {
      const handled = await studioMod.call(agent, name, a, signal, { root: () => state.root, access: () => state.access, approve: askUser, fit });
      if (handled !== undefined) { if (name !== 'todo_write' && !brainTools.NAMES.has(name)) state.work++; return handled; }
    }
    if (name !== 'todo_write' && !brainTools.NAMES.has(name)) state.work++;
    if (brainTools.NAMES.has(name)) return !state.brain ? { error: 'Brain mode is off, so the brain is not available. Answer from what you can see.' } : fit(await brainTools.call(agent, name, a));
    for (const [grp, extra] of [[files, false], [shell, true], [view, true], [images, false], [web, true]]) {
      if (grp.defs.some((d) => d.name === name)) return fit(await (extra ? grp.call(agent, name, a, signal) : grp.call(agent, name, a)));
    }
    if (browserTools.NAMES.has(name)) return fit(await browserTools.call(agent, name, a, { approve: askUser }));
    if (decisionTools.enabled() && decisionTools.defs.some((d) => d.name === name)) return fit(await decisionTools.call(name, a));
    if (pluginTools.defs.some((d) => d.name === name)) return agent !== 'main' ? { error: 'Only the lead can work on plugins.' } : fit(await pluginTools.call(name, a));
    if (skillTools.NAMES.has(name)) {
      if (name === 'skill_save' && state.access !== 'turbo' && !(state.approver && await state.approver({ agent, command: 'skill_save ' + String(a.id || '').slice(0, 40), description: 'Save a skill that every agent can use.' }))) return { error: 'Saving the skill was not allowed.' };
      return fit(await skillTools.call(name, a, { brain: state.brain }));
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
      if (agent !== 'main') return { error: 'Only the main agent reports on the goal.' };
      const status = a.status === 'blocked' ? 'blocked' : 'complete';
      state.sink({ type: 'goal', status, summary: cut(a.summary, 600) });
      return status === 'blocked' ? 'Goal marked blocked.' : 'Goal marked complete.';
    }
    if (name === 'present') {
      const p = rust.callSync('harness.prepare_present', { root: state.root || '', args: a });
      if (p.error) return { error: p.error };
      if (Array.isArray(p.shown) && p.shown.length) state.sink({ type: 'present', files: p.shown });
      return p.reply;
    }
    if (name === 'present_files') {
      if (agent !== 'main') return { error: 'Only the main agent can show files to the user.' };
      const list = Array.isArray(a.files) ? a.files.map((p) => rel(state.root, p)).filter(Boolean) : [];
      if (list.length) state.sink({ type: 'present', files: list });
      return 'Shown to the user: ' + (list.join(', ') || 'none') + '.';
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

const environment = () => rust.callSync('harness.environment', { root: state.root || '', isWindows: process.platform === 'win32', hasRoot: Boolean(state.root) });
const projectNotes = () => agentsMd.projectNotes(state.root);

module.exports = {
  defsFor, call, describe, parallel, environment, isLooking, projectNotes, fit, spillDir,
  setRoot: (p) => { state.root = p || null; files.forgetGrants(); images.forgetGrants(); },
  root: () => state.root,
  setBrain: (on) => { state.brain = on === true; state.work = 0; state.brainBase = brain.writeCount(); },
  brainStats: () => ({ work: state.work, wrote: brain.writeCount() - state.brainBase }),
  brainOn: () => state.brain,
  talkOn: () => state.brain && Boolean(brain.root()),
  brainPrompt: (opts) => (state.brain ? brainPrompt.text(opts) : ''),
  brainTasks,
  setAccess: (a) => { state.access = a === 'ask' ? 'ask' : 'turbo'; files.forgetGrants(); images.forgetGrants(); },
  setStudio: (id) => { state.studio = id || 'base'; },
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
