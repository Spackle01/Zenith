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

const FOLDER = 'Plan';
const KEEP_CHANGES = 40;

const state = { ref: null, changes: [], version: 0, last: '' };

const oneLine = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return n && s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
const clock = () => { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const nameOf = (rel) => String(rel).replace(/^.*\//, '').replace(/\.md$/i, '');
const SECTIONS = ['Plan', 'Structure', 'Shared files', 'Changes'];

function render(o) {
  const out = ['Goal: ' + oneLine(o.goal || o.request || o.plan, 600)];
  if (o.success && o.success.length) out.push('Done when: ' + o.success.map((s) => oneLine(s, 200)).join(' · '));
  out.push('Version: ' + o.version);
  if (o.master) out.push('- tasks [[' + o.master + ']]');
  out.push('', '## Plan', String(o.plan || '(not written yet)').trim());
  if (o.structure) out.push('', '## Structure', '> By ' + (o.structureBy || 'a manager'), '', String(o.structure).trim());
  if (o.shared && o.shared.length) out.push('', '## Shared files', ...o.shared.map((s) => '- `' + s.path + '` (' + s.owner + ')'));
  out.push('', '## Changes', ...state.changes.slice(-(o.keep || KEEP_CHANGES)).map((c) => '- ' + c));
  return out.join('\n');
}

// o: { request, goal, success: [string], version, plan, structure, structureBy, shared: [{path, owner}], change, by }. Makes the note on the first
// call, rewrites it after that. The change line is the reason the plan is what it is now.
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
  // A plan with a long structure may leave no room for the whole log: the oldest changes go first.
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

// What a hand-made change to the note says: the plan and the structure as the note has them now.
function parse(body) {
  const lines = String(body || '').replace(/\r\n?/g, '\n').split('\n');
  const at = {};
  let from = 0;
  for (const s of SECTIONS) {
    const re = new RegExp('^##\\s+' + s.replace(' ', '\\s+') + '\\s*$', 'i');
    const i = lines.findIndex((l, k) => k >= from && re.test(l));
    if (i >= 0) { at[s] = i; from = i + 1; }
  }
  const text = (s) => {
    if (at[s] === undefined) return '';
    const next = SECTIONS.map((n) => at[n]).filter((i) => i !== undefined && i > at[s]).sort((x, y) => x - y)[0];
    return lines.slice(at[s] + 1, next === undefined ? lines.length : next).join('\n').trim();
  };
  const structure = text('Structure').replace(/^>\s*By [^\n]*\n?/, '').trim();
  let plan = text('Plan');
  if (plan === '(not written yet)') plan = '';
  return { plan, structure };
}

function read() {
  if (!state.ref) return null;
  const r = brain.read(state.ref.brain, state.ref.path);
  return r.ok ? { ...parse(r.body), body: r.body } : null;
}

function reset() { state.ref = null; state.changes = []; state.version = 0; state.last = ''; }

module.exports = { FOLDER, save, name, isPlan, parse, read, reset };
