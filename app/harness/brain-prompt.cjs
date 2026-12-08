'use strict';
const brain = require('../brain.cjs'), tasks = require('../brain-tasks.cjs'), library = require('./library.cjs'), rust = require('../rust-bridge.cjs');
const SKILLS = ['brain-start', 'brain-notes', 'brain-links', 'brain-keep'];
// live: false leaves out what the brain holds right now (see live), so the text stays the same while notes are written;
// todo: false leaves out only the open task lists.
function text(opts) {
  const o = opts || {}, hasRoot = Boolean(brain.root()), withLive = hasRoot && o.live !== false;
  return rust.callSync('harness.prompts.brain_text', {
    hasRoot,
    plan: Boolean(o.plan),
    solo: Boolean(o.solo),
    role: String(o.role || ''),
    digest: withLive ? (brain.digest() || '') : '',
    todo: withLive && o.todo !== false ? (tasks.digest({ solo: o.solo }) || '') : '',
    skills: hasRoot && !o.plan && o.full ? (library.skillText(SKILLS) || '') : '',
  });
}
// What the brain holds right now: its brains, their latest notes and the open task lists. It changes with every note
// written and every item ticked, so a conversation's lead gets it with each request (studios/base requestNote) and not
// in its system prompt, which comes before the whole history: a change there made every turn read that history again
// without the provider's prompt cache.
function live(opts) {
  if (!brain.root()) return '';
  const o = opts || {};
  return [brain.digest() || '', tasks.digest({ solo: o.solo }) || ''].filter(Boolean).join('\n\n');
}
module.exports = { text, live };
