'use strict';

// Brain tools backed by Rust (`zenith-knowledge::brain::tool_call` + `brain-tasks.cjs`).

const brain = require('../brain.cjs');
const tasks = require('../brain-tasks.cjs');
const rust = require('../rust-bridge.cjs');

const defsFor = (write) => rust.callSync('tools.defs.get', { group: write ? 'brain_rw' : 'brain_ro' });
const NAMES = new Set(['brain_search', 'brain_read', 'brain_list', 'brain_write', 'brain_new', 'brain_group', 'brain_tasks', 'brain_task_plan', 'brain_task']);
const NO_PROJECT = 'No project is open, so there are no brains. Ask the user to create a project with New Folder.';

async function call(agent, name, args) {
  const a = args || {};
  if (!NAMES.has(name)) return { error: 'Unknown brain tool.' };
  const root = brain.root();
  if (!root) return { error: NO_PROJECT };
  try {
    if (name === 'brain_tasks') return tasks.read(agent, a);
    if (name === 'brain_task_plan') return tasks.plan(agent, a);
    if (name === 'brain_task') return tasks.act(agent, a);
    const res = rust.callSync('knowledge.brain.tool_call', {
      project: root,
      selected: brain.resolveName('') || '',
      name,
      args: a,
      by: String(agent || 'agent'),
    });
    if (res && typeof res === 'object' && res._write) {
      brain.recordWrite(res._write);
      return res.text;
    }
    return res;
  } catch (e) {
    return { error: (e && e.message) || 'The brain tool failed.' };
  }
}

module.exports = { defsFor, call, NAMES };
