'use strict';

// What a turn changed in the project: the card under the answer (the idea is DeepSeek Harness's end-of-turn file change card).
// Two things feed it:
//   - the file tools say what a file held before they write it (record), so a changed file has exact line counts and a diff
//   - a listing of the workspace folder (names, sizes, times) taken when the turn starts and again when it ends, which finds what
//     a shell command, a download or a copied design made; those files are listed without counts, as far as nothing says what
//     they held before
// A file that ends the turn with the same text it started with is no change.

const fs = require('node:fs');
const path = require('node:path');

// Folders a listing does not go into: dependencies, version control, caches, build output and the brain vault. A file an agent
// writes there with a file tool is still recorded.
const IGNORE = new Set(['.git', 'node_modules', '.hg', '.svn', '__pycache__', '.venv', 'venv', '.cache', '.next', '.nuxt', '.turbo', '.parcel-cache',
  'coverage', 'dist', 'build', 'out', 'target', 'Brains']);
const MAX_FILES = 30000, SCAN_MS = 10000;     // a folder bigger than this is not listed; only what the file tools wrote is shown
const END_SCAN_MS = 3000;                     // the listing that ends a turn
const TEXT_MAX = 512 * 1024;                  // a file bigger than this has no line counts or diff
const MAX_ROWS = 200, DIFF_FILES = 24, DIFF_LINES = 160, DIFF_CHARS = 160000;
const MYERS_MAX = 1200;                       // edits (added plus removed lines) beyond which the middle of a file is taken as replaced whole

const key = (p) => path.resolve(p).toLowerCase();
const slash = (p) => p.split(path.sep).join('/');

/* ---------- line diff ---------- */
const linesOf = (text) => {
  if (!text) return [];
  const l = text.split(/\r?\n/);
  if (l[l.length - 1] === '') l.pop();
  return l;
};

// Myers' O(ND) difference of two arrays of lines: [[' ' | '+' | '-', line], ...] or null when they differ by more than MYERS_MAX.
function myers(a, b) {
  const n = a.length, m = b.length, off = MYERS_MAX + 1;
  const v = new Int32Array(2 * MYERS_MAX + 3);
  const trace = [];
  for (let d = 0; d <= MYERS_MAX; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      v[off + k] = x;
      if (x >= n && y >= m) return backtrack(trace, a, b, off, d);
    }
  }
  return null;
}
function backtrack(trace, a, b, off, last) {
  const ops = [];
  let x = a.length, y = b.length;
  for (let d = last; d >= 0; d--) {
    const v = trace[d], k = x - y;
    const prevK = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? k + 1 : k - 1;
    const prevX = v[off + prevK], prevY = prevX - prevK;
    while (x > prevX && y > prevY) { ops.push([' ', a[x - 1]]); x--; y--; }
    if (d > 0) { if (x === prevX) ops.push(['+', b[y - 1]]); else ops.push(['-', a[x - 1]]); }
    x = prevX; y = prevY;
  }
  return ops.reverse();
}

// The edit script from the lines of one text to another. The unchanged start and end are cut away first (an edit in the middle of a
// big file is then a small problem); the part in between is solved exactly, or taken as replaced whole when it is too different.
function diffOps(a, b) {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const ma = a.slice(s, ea), mb = b.slice(s, eb);
  const mid = !ma.length && !mb.length ? [] : myers(ma, mb) || [...ma.map((l) => ['-', l]), ...mb.map((l) => ['+', l])];
  return [...a.slice(0, s).map((l) => [' ', l]), ...mid, ...a.slice(ea).map((l) => [' ', l])];
}
const countOps = (ops) => { let add = 0, del = 0; for (const o of ops) { if (o[0] === '+') add++; else if (o[0] === '-') del++; } return { add, del }; };

// A unified diff of an edit script: changed lines with `context` lines around them, a header for each stretch.
function unified(ops, context = 2, maxLines = DIFF_LINES) {
  const keep = new Uint8Array(ops.length);
  for (let i = 0; i < ops.length; i++) {
    if (ops[i][0] === ' ') continue;
    for (let j = Math.max(0, i - context), e = Math.min(ops.length - 1, i + context); j <= e; j++) keep[j] = 1;
  }
  const out = [];
  let oldNo = 1, newNo = 1;
  for (let i = 0; i < ops.length;) {
    if (!keep[i]) { if (ops[i][0] !== '+') oldNo++; if (ops[i][0] !== '-') newNo++; i++; continue; }
    const body = [], oldStart = oldNo, newStart = newNo;
    let oldCount = 0, newCount = 0;
    for (; i < ops.length && keep[i]; i++) {
      const [t, l] = ops[i];
      body.push(t + l);
      if (t !== '+') { oldCount++; oldNo++; }
      if (t !== '-') { newCount++; newNo++; }
    }
    out.push('@@ -' + oldStart + ',' + oldCount + ' +' + newStart + ',' + newCount + ' @@', ...body);
  }
  if (out.length <= maxLines) return out.join('\n');
  return out.slice(0, maxLines).join('\n') + '\n@@ … ' + (out.length - maxLines) + ' more lines @@';
}

/* ---------- the folder ---------- */
// Every file below the root with its size and time: Map(key -> { abs, size, mtimeMs }), or null for a folder too big to list.
// Links are not followed.
async function scan(root, { maxFiles = MAX_FILES, ms = SCAN_MS } = {}) {
  const t0 = Date.now();
  const files = new Map();
  const queue = [root];
  while (queue.length) {
    if (Date.now() - t0 > ms) return null;
    await Promise.all(queue.splice(0, 16).map(async (dir) => {
      let entries;
      try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
      const names = [];
      for (const e of entries) {
        if (e.isDirectory()) { if (!IGNORE.has(e.name)) queue.push(path.join(dir, e.name)); }
        else if (e.isFile()) names.push(path.join(dir, e.name));
      }
      await Promise.all(names.map(async (f) => {
        try { const st = await fs.promises.stat(f); files.set(key(f), { abs: f, size: st.size, mtimeMs: st.mtimeMs }); } catch (e) { /* gone meanwhile */ }
      }));
    }));
    if (files.size > maxFiles) return null;
  }
  return files;
}

// The text of a file as it is now: { exists, text } with text null for a file too big or not text.
async function readText(abs) {
  let st;
  try { st = await fs.promises.stat(abs); } catch (e) { return { exists: false, text: null }; }
  if (!st.isFile()) return { exists: false, text: null };
  if (st.size > TEXT_MAX) return { exists: true, text: null };
  try {
    const buf = await fs.promises.readFile(abs);
    return { exists: true, text: buf.subarray(0, 8000).includes(0) ? null : buf.toString('utf8') };
  } catch (e) { return { exists: false, text: null }; }
}
// What a file holds before a tool writes it, for record(): the text, null for a file that is not there, undefined when it is there but
// is too big or not text.
async function textBefore(abs) {
  const r = await readText(abs);
  return r.exists ? (r.text === null ? undefined : r.text) : null;
}

/* ---------- one turn ---------- */
class Tracker {
  constructor(root) {
    this.root = root ? path.resolve(root) : '';
    this.written = new Map();       // key -> { abs, text }: text is what the file held before the first write of the turn
    this.snap = this.root ? scan(this.root).catch(() => null) : Promise.resolve(null);
  }

  // A file tool is about to write `abs`; `text` is what it holds now (see textBefore). Only the first write of a file counts.
  record(abs, text) {
    const k = key(abs);
    if (!this.written.has(k)) this.written.set(k, { abs: path.resolve(abs), text });
  }

  // The files this turn changed: [{ path, abs, status: added | modified | deleted, add, del, diff }] (add and del are null when unknown).
  async finish() {
    const before = await this.snap;
    // The second listing is what ends the turn, so it is given little time; past it only what the file tools wrote is shown.
    const after = before && this.root ? await scan(this.root, { ms: END_SCAN_MS }).catch(() => null) : null;
    const found = new Map();        // key -> { abs, text } as in `written`; text undefined = it was there, what it held is not known
    for (const [k, w] of this.written) found.set(k, w);
    if (before && after) {
      for (const [k, f] of after) {
        const o = before.get(k);
        if (!found.has(k) && (!o || o.size !== f.size || o.mtimeMs !== f.mtimeMs)) found.set(k, { abs: f.abs, text: o ? undefined : null });
      }
      for (const [k, o] of before) if (!after.has(k) && !found.has(k)) found.set(k, { abs: o.abs, text: undefined });
    }
    const rows = [];
    for (const { abs, text: was } of found.values()) {
      const now = await readText(abs);
      if (was === null && !now.exists) continue;                       // made and removed again
      const status = was === null ? 'added' : now.exists ? 'modified' : 'deleted';
      let add = null, del = null, ops = null;
      if (typeof was === 'string' && now.exists && now.text !== null) {
        if (was === now.text) continue;                                // written back as it was
        ops = diffOps(linesOf(was), linesOf(now.text));
        ({ add, del } = countOps(ops));
        if (!add && !del) { add = 0; del = 0; }                        // only line endings or the last newline changed
      } else if (status === 'added' && now.text !== null) { add = linesOf(now.text).length; del = 0; }
      else if (status === 'deleted' && typeof was === 'string') { add = 0; del = linesOf(was).length; }
      const inside = this.root && key(abs).startsWith(key(this.root) + path.sep);
      rows.push({ path: slash(inside ? path.relative(this.root, abs) : abs), abs, status, add, del, ops });
    }
    rows.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
    let diffChars = 0, diffFiles = 0;
    const files = rows.slice(0, MAX_ROWS).map((r) => {
      let diff = '';
      if (r.ops && (r.add || r.del) && diffFiles < DIFF_FILES && diffChars < DIFF_CHARS) {
        diff = unified(r.ops);
        diffChars += diff.length; diffFiles++;
      }
      return { path: r.path, abs: r.abs, status: r.status, add: r.add, del: r.del, ...(diff ? { diff } : {}) };
    });
    return { files, more: Math.max(0, rows.length - MAX_ROWS) };
  }
}

// One turn at a time has a tracker (the main chat's); the file tools report to it.
let active = null;
const begin = (root) => (active = new Tracker(root));
const end = (t) => { if (active === t) active = null; };
const record = (abs, text) => { if (active) active.record(abs, text); };
const recording = () => active !== null;
// A file tool calls this before it writes `abs`: the file's text is read and kept only the first time in a turn.
async function beforeWrite(abs) {
  if (active && !active.written.has(key(abs))) active.record(abs, await textBefore(abs));
}

module.exports = { begin, end, record, recording, beforeWrite, textBefore, Tracker, diffOps, countOps, unified, linesOf, scan };
