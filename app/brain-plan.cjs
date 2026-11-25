'use strict';

// The plan of a job, in the brain.
//
// The blueprint (the lead's plan, and the structure a Composition Manager publishes) is the one thing every agent
// builds from. In Brain mode it is also a note, Plan/<Job> plan.md, so the team can see it change and say why, and the
// user can read it, rewrite it in the note window and be followed:
//
//   Goal: make me a seahorse deck
//   Version: 3
//   - tasks [[Make me a seahorse deck]]
//
//   ## Plan
//   …the lead's plan…
//
//   ## Structure
//   > By m3 “Build the deck”
//   …the structure and contract…
//
//   ## Shared files
//   - src/constants.js (m3)
//
//   ## Changes
//   - v1 14:02 lead: the first plan
//   - v3 14:21 lead: moved the charts to m4, m2 found no data
//
// The swarm keeps the blueprint in memory (that is what goes into every brief); this module writes it into the note and
// reads a hand-made change back. A change always carries its reason: the note is where the team rethinks.

const brain = require('./brain.cjs');
const tasks = require('./brain-tasks.cjs');
const rust = require('./rust-bridge.cjs');

const FOLDER = 'Plan';
const KEEP_CHANGES = 40;
const state = { ref: null, changes: [], version: 0, last: '' };
const { oneLine, clock, nameOf } = require('./textutil.cjs');

const render = (o) => rust.callSync('knowledge.talk.render_plan', { o, changes: state.changes });

function save(o) {
  const b = tasks.brainName();
  if (!b) return null;
  if (o.change) {
    state.changes.push('v' + o.version + ' ' + clock() + ' ' + oneLine(o.by || 'lead', 24) + ': ' + oneLine(o.change, 220));
  }
  const master = tasks.fileOf('main');
  const masterName = master ? nameOf(master.path) : '';
  if (!state.ref) {
    const base = tasks.uniqueName(b, (masterName || oneLine(o.request || o.plan, 40) || 'Job') + ' plan');
    state.ref = { brain: b, path: FOLDER + '/' + base + '.md' };
  }
  let r = null, body = '';
  for (const keep of [KEEP_CHANGES, 12, 3]) {
    body = render({ ...o, master: masterName, keep });
    r = brain.write({ ...state.ref, body, summary: 'v' + o.version + ' · ' + oneLine(o.plan, 130), bookkeeping: true, by: 'zenith' });
    if (r.ok) break;
  }
  if (!r || !r.ok) return null;
  state.version = o.version;
  state.last = body;
  return { ...state.ref, name: nameOf(state.ref.path) };
}

const name = () => (state.ref ? nameOf(state.ref.path) : '');
const isPlan = (b, p) => Boolean(state.ref && state.ref.brain === b && state.ref.path === p);
const parse = (body) => rust.callSync('knowledge.talk.parse_plan', { body: String(body || '') });

function read() {
  if (!state.ref) return null;
  const r = brain.read(state.ref.brain, state.ref.path);
  return r.ok ? { ...parse(r.body), body: r.body } : null;
}

function reset() { state.ref = null; state.changes = []; state.version = 0; state.last = ''; }

module.exports = { FOLDER, save, name, isPlan, parse, read, reset };
