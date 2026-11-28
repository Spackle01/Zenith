'use strict';
const path = require('node:path'), rust = require('./rust-bridge.cjs'), linesOf = (text) => rust.callSync('vcs.changes.lines_of', { text: String(text || '') });
const diffOps = (a, b) =>
  (rust.callSync('vcs.changes.diff_ops', { a: Array.isArray(a) ? a : [], b: Array.isArray(b) ? b : [] }) || [])
    .map((o) => [o.kind, o.line]);
const countOps = (ops) =>
  rust.callSync('vcs.changes.count_ops', { ops: (Array.isArray(ops) ? ops : []).map(([kind, line]) => ({ kind, line })), });
function unified(ops, context = 2, maxLines = 160) {
  return rust.callSync('vcs.changes.unified', {
    ops: (Array.isArray(ops) ? ops : []).map(([kind, line]) => ({ kind, line })),
    context,
    maxLines,
  });
}
async function textBefore(abs) {
  const before = await rust.call('vcs.changes.track.read', { path: path.resolve(abs) });
  return before.kind === 'missing' ? null : before.text;
}
let nextTracker = 0;
class Tracker {
  constructor(root) {
    this.id = ++nextTracker; rust.callSync('vcs.changes.track.open', { id: this.id, root: root ? path.resolve(root) : '' });
    this.snap = root ? this.call('baseline').catch(() => null) : Promise.resolve(null);
  }
  call(op, params) { return rust.call('vcs.changes.track.' + op, { id: this.id, ...params }); }
  record(abs, text) {
    const before = text === null ? { kind: 'missing' }
      : typeof text === 'string' ? { kind: 'text', text: text.toWellFormed() } : { kind: 'opaque' };
    rust.callSync('vcs.changes.track.record', { id: this.id, path: path.resolve(abs), before });
  }
  async beforeWrite(abs) { await this.snap; return this.call('record', { path: path.resolve(abs) }); }
  finish() { return (this.result ||= this.snap.then(() => this.call('finish'))); }
  drop() { if (!this.result) this.call('drop').catch(() => {}); }
}
let active = null;
const begin = (root) => (active = new Tracker(root));
const end = (t) => { if (active === t) active = null; t.drop(); };
const record = (abs, text) => { if (active) active.record(abs, text); };
const recording = () => active !== null;
const beforeWrite = async (abs) => { if (active) await active.beforeWrite(abs); };
module.exports = { begin, end, record, recording, beforeWrite, textBefore, Tracker, diffOps, countOps, unified, linesOf };
