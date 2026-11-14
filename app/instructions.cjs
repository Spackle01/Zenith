'use strict';

// The user's standing instructions (Settings > General > Custom instructions): one text, kept here by the main
// process so that every agent reads it, the lead, every manager and every worker, as the first thing in its
// instructions, and so that a change reaches agents that are already at work (swarm.cjs mails it to them).

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const MAX_CHARS = 8000;
let text = null;
const listeners = new Set();

const file = () => path.join(app.getPath('userData'), 'instructions.md');
const clean = (value) => String(value == null ? '' : value).replace(/\r\n?/g, '\n').slice(0, MAX_CHARS);

function get() {
  if (text === null) {
    try { text = clean(fs.readFileSync(file(), 'utf8')); } catch (e) { text = ''; }
  }
  return text;
}

// Returns true when the text changed.
function set(value) {
  const next = clean(value);
  if (next === get()) return false;
  text = next;
  try {
    const tmp = file() + '.tmp';
    fs.writeFileSync(tmp, next);
    fs.renameSync(tmp, file());
  } catch (e) { /* kept in memory; written with the next change */ }
  for (const fn of [...listeners]) { try { fn(next); } catch (e) { /* a listener never blocks a save */ } }
  return true;
}

module.exports = { get, set, MAX_CHARS, onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
