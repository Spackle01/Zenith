'use strict';

// Zenith's harness: the working environment every agent gets. Each group of tools is its own module with
// the same shape ({ defs, call }), so a new group plugs in here without touching the others.
//   files     read, write, edit, apply_patch, list, glob, grep   (fs-tools; the workspace, and any path the user asks for: Ask access asks first; read before overwrite/edit;
//                                                         apply_patch changes several files in one call, patch.cjs)
//   shell     shell, job_output, job_kill                (shell-tools; PowerShell/bash, in the workspace or another folder; long runs become jobs)
//   view      page_check, page_audit                     (view-tools; opens a page like the user will and reports what happens;
//                                                         the audit measures every view for visual defects in one call)
//   image     view_image                                 (image-tools; a picture file comes into the conversation: seen, or described for a model that cannot see)
//   web       web_search, web_fetch, image_search        (web-tools; the public web: search, read, free pictures, downloads)
//   plan      todo_write                                 (visible checklist for multi-step work; while Brain mode is on the brain's task lists replace it)
//   goal      goal_update                                (only while a /goal runs)
//   brain     brain_search, brain_read, brain_list, brain_write, brain_new, brain_group, brain_tasks, brain_task_plan, brain_task
//             (only while Brain mode is on; the reading tools also in plan mode; brain_task* is the team's todo list, brain-tasks.cjs)
//   team      team_start, subagent_*, blueprint_write, board_*, team_message   (tools.cjs declares them, swarm.cjs runs them;
//             with Brain mode on, brain_talk and brain_talks replace board_* and team_message: the team talks in the brain)
// Manager presets and skills are not tools but files: library.cjs reads them from presets/ and skills/.
// Access "ask" asks the user before every shell command; "turbo" runs without asking.
// Ideas adapted from DeepSeek Harness and dsh-superagent (both MIT).

const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const agentsMd = require('../agents-md.cjs');
const changes = require('../changes.cjs');
const { createFsTools } = require('./fs-tools.cjs');
const { createShellTools } = require('./shell-tools.cjs');
const { createViewTools } = require('./view-tools.cjs');
const { createImageTools } = require('./image-tools.cjs');
const { createWebTools } = require('./web-tools.cjs');
const declared = require('./tools.cjs');
const decisionTools = require('./decision-tools.cjs');
const brain = require('../brain.cjs');
const brainTools = require('./brain-tools.cjs');
const brainPrompt = require('./brain-prompt.cjs');
const brainTasks = require('../brain-tasks.cjs');
const plugins = require('../plugins.cjs');
const pluginTools = require('./plugin-tools.cjs');
const designTools = require('./design-tools.cjs');
const skillTools = require('./skill-tools.cjs');
const vision = require('../vision.cjs');

const state = { root: null, access: 'turbo', approver: null, sink: () => {}, brain: false, work: 0, brainBase: 0 };
const todos = new Map();   // agent -> [{content, status}]

const spillDir = () => {
  const d = path.join(app.getPath('userData'), 'spill');
  fs.mkdirSync(d, { recursive: true });
  return d;
};

// Ask access asks the user before a shell command, a web request and a path outside the workspace; Turbo lets them through.
const askUser = async (agent, info) => {
  if (state.access === 'turbo') return true;
  if (!state.approver) return false;
  try { return Boolean(await state.approver({ agent, ...info })); } catch (e) { return false; }
};
const files = createFsTools({ getRoot: () => state.root, extraReadRoots: () => [spillDir()], approveOutside: askUser, beforeWrite: changes.beforeWrite });
const shell = createShellTools({ getRoot: () => state.root, spillDir, approve: askUser });

const view = createViewTools({ getRoot: () => state.root, spillDir });
// view_image reads the workspace, the folder of the user's attachments and what Zenith writes for itself (page screenshots, pictures for a describer).
const images = createImageTools({
  getRoot: () => state.root,
  extraRoots: () => [spillDir(), path.join(app.getPath('userData'), 'chat'), path.join(app.getPath('userData'), 'attachments')],
  approveOutside: askUser,
});
// In Ask access a request to the web waits for the user's Allow, like a shell command.
const web = createWebTools({ getRoot: () => state.root, approve: askUser });

const S = {
  str: (description, extra) => ({ type: 'string', description, ...extra }),
  obj: (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false }),
};

const TODO = {
  name: 'todo_write',
  description: 'Plan multi-step work as a checklist the user can see, and keep it current: add one item per concrete step before starting, mark items in_progress while working on them and completed as soon as they are done. Skip it for single-step work.',
  parameters: S.obj({
    todos: {
      type: 'array', description: 'The complete list; replaces the previous one.',
      items: S.obj({ content: S.str('The step, as a short imperative line.'), status: S.str('pending | in_progress | completed', { enum: ['pending', 'in_progress', 'completed'] }) }, ['content', 'status']),
    },
  }, ['todos']),
};

const GOAL = {
  name: 'goal_update',
  description: 'Report on the current goal. Use "complete" only after checking that the whole objective is achieved; use "blocked" only when you cannot continue without the user.',
  parameters: S.obj({
    status: S.str('complete or blocked.', { enum: ['complete', 'blocked'] }),
    summary: S.str('What was achieved, or exactly what is blocking.'),
  }, ['status', 'summary']),
};

// Handing files over: the cards appear in the chat and open with one click.
const PRESENT = {
  name: 'present',
  description: 'Give finished files to the user: each one appears in the chat as a card that opens with one click. Call it once the files are final, with the one or two that matter most (a deck, a document, a page, a picture, a model). A single file needs no call: link it in the answer as [name](path).',
  parameters: S.obj({
    files: {
      type: 'array', description: 'The files to hand over: one or two, at most four.',
      items: S.obj({
        path: S.str('A finished file, relative to the workspace.'),
        description: S.str('One line for the user: what it is.'),
      }, ['path']),
    },
  }, ['files']),
};

const READ_ONLY = new Set(['read', 'list', 'glob', 'grep']);

// Tool definitions for a role. opts: { plan: true } = read-only exploration, { goal: true } adds goal_update,
// { delegate: true } lets a manager start workers, { architect: true } lets it publish the structure,
// { solo: true } = one agent doing the whole job: no team, subagent or board tools at all.
function defsFor(role, opts = {}) {
  if (role !== 'main' && role !== 'manager' && role !== 'worker') return [];
  let list = files.defs.slice();
  if (opts.plan) {
    let planList = list.filter((d) => READ_ONLY.has(d.name));
    if (state.brain) planList = planList.concat(brainTools.defsFor(false));
    return planList.concat(images.defs, designTools.lookDefs, skillTools.readDefs, plugins.defs({ plan: true }), TODO);
  }
  // In Brain mode the todo list is the brain's (brain_task), for every role: one list the whole team shares.
  list = list.concat(shell.defs, view.defs, images.defs, web.defs, plugins.defs(), state.brain ? [] : [TODO]);
  if (state.brain) list = list.concat(brainTools.defsFor(true));
  if (opts.decision) list = list.concat(decisionTools.defs);
  if (opts.grant && !opts.solo) list = list.concat(decisionTools.grant);
  list = list.concat(PRESENT);
  if (role === 'main') list = list.concat(pluginTools.defs);
  // Everyone who builds can read a design and copy it into the workspace; only a manager (or the lead) makes a new
  // one for the user (/design-creator): a worker builds, it does not invent styles.
  list = list.concat(designTools.readDefs);
  if (role === 'main' || role === 'manager') list = list.concat(designTools.defs.filter((d) => d.name === 'design_save'));
  // Skills: every agent, the workers and the one-agent mode included, can read the skills and make one (/skill-creator).
  list = list.concat(skillTools.defs);
  // With Brain mode on and a project open the team talks in the brain (brain_talk), not through the board and messages.
  if (!opts.solo) list = list.concat(declared.forRole(role, { ...opts, brainTalk: state.brain && Boolean(brain.root()) }));
  if (role === 'main' && opts.goal) list.push(GOAL);
  return list;
}

const rel = (p) => String(p || '').split(/[\r\n"<>]/)[0].replace(/\\/g, '/').replace(/^\.\//, '') || '.';
const cut = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

// One short line for the user (main agent's steps, subagent activity).
function describe(name, args) {
  const a = args || {};
  switch (name) {
    case 'read': return 'Read ' + rel(a.path);
    case 'write': return 'Wrote ' + rel(a.path);
    case 'edit': return 'Edited ' + rel(a.path);
    case 'apply_patch': { const n = (String(a.patch || '').match(/^\*\*\* (?:Add|Update|Delete) File: /gm) || []).length; return 'Patched ' + (n === 1 ? '1 file' : (n || 'some') + ' files'); }
    case 'list': return 'Listed ' + rel(a.path || '.');
    case 'glob': return 'Searched files ' + cut(a.pattern, 40);
    case 'grep': return 'Searched for ' + cut(a.pattern, 40);
    case 'shell': return cut(a.description || a.command, 70);
    case 'job_output': return 'Checked job ' + cut(a.id, 12);
    case 'job_kill': return 'Stopped job ' + cut(a.id, 12);
    case 'page_check': return a.html && !a.path ? 'Tried a page' : 'Checked ' + rel(String(a.path || '').split(/[?#]/)[0]);
    case 'page_audit': return 'Audited ' + rel(String(a.path || '').split(/[?#]/)[0]);
    case 'view_image': return 'Looked at ' + (Array.isArray(a.paths) && a.paths.length > 1 ? a.paths.length + ' pictures' : rel(Array.isArray(a.paths) && a.paths.length ? a.paths[0] : a.path));
    case 'web_search': return 'Searched the web for ' + cut(a.query, 50);
    case 'image_search': return 'Looked for pictures of ' + cut(a.query, 50);
    case 'web_fetch': return a.save_as ? 'Saved ' + rel(a.save_as) : 'Read ' + cut(String(a.url || '').replace(/^https?:[/][/](www[.])?/, ''), 60);
    case 'news_post': return 'News · ' + cut(a.title || a.key, 50);
    case 'decision_ask': return 'Decided ' + (Array.isArray(a.questions) ? a.questions.length : 1) + ' question' + (Array.isArray(a.questions) && a.questions.length === 1 ? '' : 's');
    case 'design_get': return 'Read the design ' + cut(a.name, 40) + (a.section ? ' › ' + cut(a.section, 24) : '');
    case 'design_use': return 'Copied the design ' + cut(a.name, 40) + ' into the workspace';
    case 'skill_get': return a.id ? 'Read the skill ' + cut(a.id, 40) : 'Listed the skills';
    case 'skill_save': return 'Saved the skill ' + cut(a.id, 40);
    case 'brain_search': return 'Searched the brain for ' + cut(a.query, 45);
    case 'brain_read': return 'Read ' + (a.brain ? cut(a.brain, 24) + ' › ' : 'brain › ') + rel(a.path);
    case 'brain_write': return 'Wrote ' + (a.brain ? cut(a.brain, 24) + ' › ' : 'brain › ') + rel(a.path);
    case 'brain_new': return 'Made the brain ' + cut(a.name, 40);
    case 'brain_group': return (a.remove === true ? 'Took off the group ' : 'Coloured ') + cut(a.folder, 30) + (a.remove === true ? '' : ' ' + cut(a.color, 12));
    case 'brain_list': return 'Browsed the brain';
    case 'brain_tasks': return 'Read the task list' + (a.file ? ' ' + cut(a.file, 30) : '');
    case 'brain_task_plan': return 'Made the task list ' + cut(a.name, 40);
    case 'brain_task': {
      const ids = (Array.isArray(a.ids) ? a.ids : String(a.ids || '').split(/[,\s]+/)).map((x) => String(x).trim()).filter(Boolean).slice(0, 4).join(', ');
      const n = Array.isArray(a.items) ? a.items.length : a.text ? 1 : 0;
      switch (a.action) {
        case 'claim': return 'Took ' + (ids || 'a task');
        case 'done': return 'Ticked ' + (ids || 'a task');
        case 'block': return 'Blocked ' + (ids || 'a task');
        case 'add': return 'Added ' + (n || 'a') + ' task' + (n === 1 || !n ? '' : 's');
        case 'assign': return 'Gave ' + (ids || 'tasks') + ' to ' + cut(a.owner, 20);
        case 'reopen': return 'Reopened ' + (ids || 'a task');
        case 'drop': return 'Dropped ' + (ids || 'a task');
        default: return 'Worked the task list';
      }
    }
    case 'todo_write': return null;
    case 'present': return 'Handed over ' + (Array.isArray(a.files) ? a.files.length : 1) + (Array.isArray(a.files) && a.files.length === 1 ? ' file' : ' files');
    case 'goal_update': return a.status === 'complete' ? 'Goal complete' : 'Goal blocked';
    default: return null;
  }
}

const MAX_RESULT = 40000, KEEP_HEAD = 30000, KEEP_TAIL = 6000;
function fit(result) {
  if (typeof result !== 'string' || result.length <= MAX_RESULT) return result;
  const file = path.join(spillDir(), 'tool-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7) + '.txt');
  // The beginning and the end stay: the end of a command's output is where its verdict is.
  const head = result.slice(0, KEEP_HEAD), tail = result.slice(-KEEP_TAIL);
  let note = '\n\n[... middle cut: ' + (result.length - KEEP_HEAD - KEEP_TAIL) + ' of ' + result.length + ' characters; the full result is in ' + file + ' (use read with offset)]\n\n';
  try { fs.writeFileSync(file, result); } catch (e) { note = '\n\n[... middle cut ...]\n\n'; }
  return head + note + tail;
}

// Run one non-subagent tool for an agent. Always resolves (errors come back as { error }).
async function call(agent, name, args, signal) {
  try {
    if (name !== 'todo_write' && !brainTools.NAMES.has(name)) state.work++;
    if (brainTools.NAMES.has(name)) {
      if (!state.brain) return { error: 'Brain mode is off, so the brain is not available. Answer from what you can see.' };
      return fit(await brainTools.call(agent, name, args || {}));
    }
    if (files.defs.some((d) => d.name === name)) return fit(await files.call(agent, name, args || {}));
    if (shell.defs.some((d) => d.name === name)) return fit(await shell.call(agent, name, args || {}, signal));
    if (view.defs.some((d) => d.name === name)) return fit(await view.call(agent, name, args || {}, signal));
    if (images.defs.some((d) => d.name === name)) return fit(await images.call(agent, name, args || {}));
    if (web.defs.some((d) => d.name === name)) return fit(await web.call(agent, name, args || {}, signal));
    if (decisionTools.enabled() && decisionTools.defs.some((d) => d.name === name)) return fit(await decisionTools.call(name, args || {}));
    if (pluginTools.defs.some((d) => d.name === name)) {
      if (agent !== 'main') return { error: 'Only the lead can work on plugins.' };
      return fit(await pluginTools.call(name, args || {}));
    }
    if (skillTools.NAMES.has(name)) {
      // A skill changes how every later agent works: in Ask access the user allows it first, like a shell command.
      if (name === 'skill_save' && state.access !== 'turbo') {
        const id = String((args && args.id) || '').slice(0, 40);
        const approved = state.approver && await state.approver({ agent, command: 'skill_save ' + id, description: 'Save a skill that every agent can use.' });
        if (!approved) return { error: 'Saving the skill was not allowed.' };
      }
      return fit(await skillTools.call(name, args || {}, { brain: state.brain }));
    }
    if (designTools.defs.some((d) => d.name === name)) {
      // Which roles get which come from defsFor: a worker is never offered design_save.
      return fit(await designTools.call(name, args || {}, { root: state.root }));
    }
    if (plugins.defs().some((d) => d.name === name)) {
      if (state.access !== 'turbo') {
        const approved = state.approver && await state.approver({ agent, command: name, description: 'Run an installed plugin tool.' });
        if (!approved) return { error: 'Plugin tool not allowed.' };
      }
      return fit(await plugins.call(agent, name, args || {}, signal));
    }
    if (name === 'todo_write') {
      const list = (Array.isArray(args && args.todos) ? args.todos : [])
        .filter((t) => t && typeof t.content === 'string' && t.content.trim())
        .slice(0, 50)
        .map((t) => ({ content: t.content.trim().slice(0, 200), status: ['pending', 'in_progress', 'completed'].includes(t.status) ? t.status : 'pending' }));
      todos.set(agent, list);
      state.sink({ type: 'todo', agent, todos: list });
      const done = list.filter((t) => t.status === 'completed').length;
      return 'Todo list saved (' + done + '/' + list.length + ' done).';
    }
    if (name === 'goal_update') {
      if (agent !== 'main') return { error: 'Only the main agent reports on the goal.' };
      const status = args && args.status === 'blocked' ? 'blocked' : 'complete';
      state.sink({ type: 'goal', status, summary: cut(args && args.summary, 600) });
      return 'Goal marked ' + status + '.';
    }
    if (name === 'present') {
      const asked = (Array.isArray(args && args.files) ? args.files : []).slice(0, 6);
      if (!asked.length) return { error: 'present needs at least one file. Write the file first, then hand it over.' };
      const root = state.root;
      if (!root) return { error: 'No workspace folder is open, so there is nothing to hand over.' };
      const shown = [], missing = [];
      for (const item of asked) {
        const p = String((item && item.path) || '').trim();
        if (!p) continue;
        const abs = path.resolve(root, p);
        const inside = abs.toLowerCase().startsWith(path.resolve(root).toLowerCase());
        let info = null;
        try { if (inside) info = fs.statSync(abs); } catch (e) {}
        if (!info || !info.isFile()) { missing.push(p); continue; }
        shown.push({
          path: abs,
          name: path.basename(abs),
          size: info.size,
          description: cut(item && item.description, 160),
        });
      }
      if (shown.length) state.sink({ type: 'present', agent, files: shown });
      return (shown.length ? 'The user can open: ' + shown.map((f) => f.name).join(', ') + '.' : 'Nothing was shown.')
        + (missing.length ? ' Not handed over because they are not files in the workspace: ' + missing.join(', ') + '.' : '');
    }
    return { error: 'Unknown tool: ' + name };
  } catch (e) {
    return { error: (e && e.message) || 'The tool failed.' };
  }
}

// What every agent is told about its environment.
function environment() {
  const lines = [];
  const date = new Date().toISOString().slice(0, 10);
  const shellName = process.platform === 'win32' ? 'PowerShell' : 'bash';
  const osName = process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux';
  lines.push('Environment: ' + osName + ' (' + os.release() + '), shell ' + shellName + ', date ' + date + '.');
  lines.push(state.root
    ? 'Workspace: ' + state.root + ' — every file tool and shell command works inside it; use relative paths.'
    : 'No workspace folder is open, so file and shell tools cannot run; if the task needs files, ask the user to choose one with New Folder.');
  return lines.join('\n');
}

// The notes the user keeps for agents (AGENTS.md or ZENITH.md): global, then the workspace's, read fresh for each turn. The ones in
// folders below the workspace come with the first file an agent touches there (fs-tools.cjs, agents-md.cjs).
const projectNotes = () => agentsMd.projectNotes(state.root);

module.exports = {
  defsFor, call, describe, environment, projectNotes,
  // The user's yes to a path outside the workspace lasts for the turn (chat.cjs sets the root at the start of each): the next turn asks again.
  setRoot(p) { state.root = p || null; files.forgetGrants(); images.forgetGrants(); },
  root: () => state.root,
  // Brain mode: read/write tools for every role while on. Counting starts with each turn, so the
  // chat can tell a turn that worked but wrote nothing down.
  setBrain(on) {
    state.brain = on === true;
    state.work = 0;
    state.brainBase = brain.writeCount();
  },
  brainStats: () => ({ work: state.work, wrote: brain.writeCount() - state.brainBase }),
  brainOn: () => state.brain,
  talkOn: () => state.brain && Boolean(brain.root()),      // the team talks in the brain (brain_talk) instead of through the board and messages
  brainPrompt: (opts) => (state.brain ? brainPrompt.text(opts) : ''),
  brainTasks,
  // Changing the access forgets what the user let through before: a yes given in Turbo is not a yes in Ask.
  setAccess(a) { state.access = a === 'ask' ? 'ask' : 'turbo'; files.forgetGrants(); images.forgetGrants(); },
  setApprover(fn) { state.approver = fn; },
  setSink(fn) { state.sink = typeof fn === 'function' ? fn : () => {}; },
  setPluginHost(h) { pluginTools.setHost(h); },
  setDesignHost(h) { designTools.setHost(h); },
  forget(agent) { files.forget(agent); todos.delete(agent); vision.forget(agent); },
  // An agent's checklist: in Brain mode what its task list in the brain says, else its todo_write list.
  todosOf: (agent) => {
    if (state.brain) { const t = brainTasks.todosOf(agent); if (t.length) return t; }
    return todos.get(agent) || [];
  },
  // The lead's checklist in the chat follows the job's list in the brain.
  pushTodos() { if (state.brain) state.sink({ type: 'todo', agent: 'main', todos: brainTasks.todosOf('main') }); },
  killJobs() { shell.killAll(); },
  jobs: () => shell.jobs(),
};
