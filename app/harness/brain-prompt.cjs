'use strict';
const brain = require('../brain.cjs'), tasks = require('../brain-tasks.cjs'), library = require('./library.cjs'), rust = require('../rust-bridge.cjs');
const SKILLS = ['brain-start', 'brain-notes', 'brain-links', 'brain-keep'];
function text(opts) {
  const o = opts || {}, hasRoot = Boolean(brain.root());
  return rust.callSync('harness.prompts.brain_text', {
    hasRoot,
    plan: Boolean(o.plan),
    solo: Boolean(o.solo),
    role: String(o.role || ''),
    digest: hasRoot ? (brain.digest() || '') : '',
    todo: hasRoot ? (tasks.digest({ solo: o.solo }) || '') : '',
    skills: hasRoot && !o.plan && o.full ? (library.skillText(SKILLS) || '') : '',
  });
}
module.exports = { text };
