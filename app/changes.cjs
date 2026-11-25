'use strict';

// Turn change tracking & Myers O(ND) diffing backed by Rust `zenith-vcs::changes`.

const fs = require('node:fs');
const path = require('node:path');
const rust = require('./rust-bridge.cjs');
const { decodeText } = require('./textutil.cjs');

const TEXT_MAX = 512 * 1024;
const key = (p) => path.resolve(p).toLowerCase();

const linesOf = (text) => rust.callSync('vcs.changes.lines_of', { text: String(text || '') });

const diffOps = (a, b) =>
  (rust.callSync('vcs.changes.diff_ops', { a: Array.isArray(a) ? a : [], b: Array.isArray(b) ? b : [] }) || [])
    .map((o) => [o.kind, o.line]);

const countOps = (ops) =>
  rust.callSync('vcs.changes.count_ops', {
    ops: (Array.isArray(ops) ? ops : []).map(([kind, line]) => ({ kind, line })),
  });

function unified(ops, context = 2, maxLines = 160) {
  return rust.callSync('vcs.changes.unified', {
    ops: (Array.isArray(ops) ? ops : []).map(([kind, line]) => ({ kind, line })),
    context,
    maxLines,
  });
}

async function scan(root, { ms = 10000 } = {}) {
  const raw = await rust.call('vcs.changes.scan_dir', { root, timeoutMs: ms });
  if (!raw || typeof raw !== 'object') return null;
  const out = new Map();
  for (const [k, v] of Object.entries(raw)) {
    const secs = v.mtime && typeof v.mtime.secs_since_epoch === 'number' ? v.mtime.secs_since_epoch : 0;
    const nanos = v.mtime && typeof v.mtime.nanos_since_epoch === 'number' ? v.mtime.nanos_since_epoch : 0;
    out.set(k, { abs: v.abs, size: v.size, mtimeMs: secs * 1000 + nanos / 1e6, _raw: v });
  }
  return out;
}

async function readText(abs) {
  try {
    const st = await fs.promises.stat(abs);
    if (!st.isFile() || st.size > TEXT_MAX) return { exists: st.isFile(), text: null };
    const buf = await fs.promises.readFile(abs);
    return { exists: true, text: decodeText(buf) };
  } catch {
    return { exists: false, text: null };
  }
}

async function textBefore(abs) {
  const r = await readText(abs);
  return r.exists ? (r.text === null ? undefined : r.text) : null;
}

class Tracker {
  constructor(root) {
    this.root = root ? path.resolve(root) : '';
    this.written = new Map();
    this.snap = this.root
      ? rust.call('vcs.changes.scan_dir', { root: this.root, timeoutMs: 10000 }).catch(() => null)
      : Promise.resolve(null);
  }

  record(abs, text) {
    const k = key(abs);
    if (!this.written.has(k)) this.written.set(k, { abs: path.resolve(abs), text });
  }

  async finish() {
    const beforeScan = await this.snap;
    const written = {};
    for (const [k, v] of this.written) {
      written[k] = {
        abs: v.abs,
        ...(v.text === undefined ? {} : { was: v.text }),
      };
    }
    return rust.call('vcs.changes.compute_turn', {
      ...(this.root ? { root: this.root } : {}),
      beforeScan,
      written,
    });
  }
}

let active = null;
const begin = (root) => (active = new Tracker(root));
const end = (t) => { if (active === t) active = null; };
const record = (abs, text) => { if (active) active.record(abs, text); };
const recording = () => active !== null;

async function beforeWrite(abs) {
  if (active && !active.written.has(key(abs))) active.record(abs, await textBefore(abs));
}

module.exports = { begin, end, record, recording, beforeWrite, textBefore, Tracker, diffOps, countOps, unified, linesOf, scan };
