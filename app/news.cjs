'use strict';

const rust = require('./rust-bridge.cjs');
const TEMPLATES = ['progress', 'picture', 'gallery', 'stat', 'bars', 'milestone', 'finding', 'steps', 'files', 'alert', 'line', 'spark', 'columns', 'donut', 'gauge', 'dots', 'rings', 'compare', 'ranking'];
const TONES = ['plain', 'good', 'warn'], BUILTIN = new Set(['workers', 'files']), IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;
const MAX_ITEMS = 10, SAME_MAX = 2, CROWDED = 8, POLL_MS = 2500, SWEEP_EVERY = 4;
const CUT = { key: 40, title: 64, text: 100, detail: 600, tag: 16, label: 36, note: 24, number: 12, delta: 8, unit: 6, src: 400, who: 40 };
const listeners = new Set(), knownAuthors = new Set(['main']);
let emitT = 0, timer = null, ticks = 0, lastFiles = 0;
let host = { image: (src) => String(src || ''), file: (p) => (p ? { path: String(p), name: String(p).split(/[\\/]/).pop() } : null), alive: () => true, source: () => null, stat: () => null, read: () => null };

const newsOp = (cmd, extra) => rust.callSync('knowledge.news.op', { cmd, nowMs: Date.now(), ...(extra || {}) });
const NEEDS = newsOp('needs');
const clean = (v) => String(v || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CUT.src);
const aliveMap = () => Object.fromEntries([...knownAuthors].map((a) => [a, Boolean(host.alive(a))]));
const list = () => newsOp('list');
const count = () => newsOp('count');

function resolveHints(fields, entries) {
  const images = {}, files = {};
  const arr = Array.isArray(fields && (fields.items || fields.bars || fields.steps || fields.files || fields.images || fields.points || fields.values))
    ? (fields.items || fields.bars || fields.steps || fields.files || fields.images || fields.points || fields.values)
    : Array.isArray(entries) ? entries : [];
  const addHint = (v) => {
    const s = clean(v);
    if (!s) return;
    if (!(s in files)) { const rf = host.file(s); if (rf) files[s] = rf; }
    if (!(s in images)) { const ri = host.image(s); if (ri) images[s] = ri; }
  };
  if (fields && fields.image !== undefined) { const s = clean(fields.image); if (s) images[s] = host.image(s) || ''; }
  for (const it of arr) {
    if (it && typeof it === 'object') { for (const k of ['path', 'file', 'src', 'image', 'name', 'url', 'label']) if (it[k] != null) addHint(it[k]); }
    else if (typeof it === 'string') addHint(it);
  }
  return { images, files };
}

function readSourcePayload(from, by) {
  if (!from) return {};
  if (BUILTIN.has(from)) { const l = host.source(from, by); return Array.isArray(l) && l.length ? { builtinItems: l } : {}; }
  const sig = host.stat(from);
  if (sig == null) return {};
  if (IMAGE_EXT.test(from)) return { sig: String(sig), _img: from };
  const text = host.read(from);
  return text == null ? {} : { sig: String(sig), text };
}

function emit() {
  if (emitT) return;
  emitT = setTimeout(() => { emitT = 0; const l = list(); for (const fn of listeners) { try { fn(l); } catch (e) {} } }, 60);
  if (emitT.unref) emitT.unref();
}
function ensureTimer() {
  if (timer || !count()) return;
  timer = setInterval(() => {
    if (!count() && !newsOp('list').length) { clearInterval(timer); timer = null; return; }
    refresh(false); if (++ticks % SWEEP_EVERY === 0) sweep();
  }, POLL_MS);
  if (timer.unref) timer.unref();
}

function post(by, who, f) {
  const fields = f && typeof f === 'object' ? f : {};
  if (by) knownAuthors.add(by);
  const srcPayload = fields.from ? readSourcePayload(String(fields.from).trim(), by) : {}, resolved = resolveHints(fields);
  if (srcPayload._img && !resolved.images[srcPayload._img]) resolved.images[srcPayload._img] = host.image(srcPayload._img) || '';
  if (Array.isArray(srcPayload.builtinItems)) { const e = resolveHints({ items: srcPayload.builtinItems }); Object.assign(resolved.files, e.files); Object.assign(resolved.images, e.images); }
  const res = newsOp('post', { by: String(by || 'main'), who: String(who || ''), fields, alive: aliveMap(), resolved, srcPayload });
  if (res && res._emit) { delete res._emit; ensureTimer(); emit(); }
  return res;
}

function shelf(by, who, entries) {
  if (by) knownAuthors.add(by);
  const listIn = Array.isArray(entries) ? entries : [];
  const res = newsOp('shelf', { by: String(by || 'main'), who: String(who || ''), entries: listIn, alive: aliveMap(), resolved: resolveHints(null, listIn) });
  if (res) { ensureTimer(); emit(); }
  return res;
}

function refresh(force) {
  const now = Date.now(), files = force !== false || now - lastFiles >= 1000;
  if (files) lastFiles = now;
  const updates = [];
  for (const s of newsOp('sources') || []) {
    const builtin = BUILTIN.has(s.from);
    if (!builtin && (!files || host.stat(s.from) == null || String(host.stat(s.from)) === s.fromSig)) continue;
    const srcPayload = readSourcePayload(s.from, s.by);
    const resolved = srcPayload._img ? { images: { [srcPayload._img]: host.image(srcPayload._img) || '' }, files: {} }
      : Array.isArray(srcPayload.builtinItems) ? resolveHints({ items: srcPayload.builtinItems }) : { images: {}, files: {} };
    updates.push({ id: s.id, srcPayload, resolved });
  }
  if (updates.length) { const res = newsOp('applyRefresh', { updates, nowMs: now }); if (res && res.changed) emit(); }
}

function sweep(now) { const res = newsOp('sweep', { nowMs: now || Date.now(), alive: aliveMap() }), n = (res && res.removed) || 0; if (n) emit(); return n; }

module.exports = {
  TEMPLATES, TONES, MAX_ITEMS, SAME_MAX, CROWDED, CUT, NEEDS, post, shelf, list, count, sweep,
  configure: (h) => { host = { ...host, ...(h || {}) }; },
  setLive: (l) => { const r = newsOp('setLive', { live: l || null }); if (r && r.changed) emit(); },
  reset: () => { newsOp('reset'); clearInterval(timer); timer = null; emit(); },
  refresh: (force) => refresh(force !== false),
  onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
};
