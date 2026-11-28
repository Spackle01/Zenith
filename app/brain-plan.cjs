'use strict';
const brain = require('./brain.cjs'), tasks = require('./brain-tasks.cjs'), rust = require('./rust-bridge.cjs'), FOLDER = 'Plan';
const KEEP_CHANGES = 40, state = { ref: null, changes: [], version: 0, last: '' };
const { oneLine, clock, nameOf } = require('./textutil.cjs');
const render = (o) => rust.callSync('knowledge.talk.render_plan', { o, changes: state.changes });
function save(o) {
  const b = tasks.brainName();
  if (!b) return null;
  if (o.change) { state.changes.push('v' + o.version + ' ' + clock() + ' ' + oneLine(o.by || 'lead', 24) + ': ' + oneLine(o.change, 220)); }
  const master = tasks.fileOf('main'), masterName = master ? nameOf(master.path) : '';
  if (!state.ref) {
    const base = tasks.uniqueName(b, (masterName || oneLine(o.request || o.plan, 40) || 'Job') + ' plan');
    state.ref = { brain: b, path: FOLDER + '/' + base + '.md' };
  }
  let r = null, body = '';
  for (const keep of [KEEP_CHANGES, 12, 3]) {
    body = render({ ...o, master: masterName, keep }); r = brain.write({ ...state.ref, body, summary: 'v' + o.version + ' · ' + oneLine(o.plan, 130), bookkeeping: true, by: 'zenith' });
    if (r.ok) break;
  }
  if (!r || !r.ok) return null; state.version = o.version; state.last = body; return { ...state.ref, name: nameOf(state.ref.path) };
}
const name = () => (state.ref ? nameOf(state.ref.path) : ''), isPlan = (b, p) => Boolean(state.ref && state.ref.brain === b && state.ref.path === p);
const parse = (body) => rust.callSync('knowledge.talk.parse_plan', { body: String(body || '') });
function read() {
  if (!state.ref) return null;
  const r = brain.read(state.ref.brain, state.ref.path);
  return r.ok ? { ...parse(r.body), body: r.body } : null;
}
function reset() { state.ref = null; state.changes = []; state.version = 0; state.last = ''; }
module.exports = { FOLDER, save, name, isPlan, parse, read, reset };
