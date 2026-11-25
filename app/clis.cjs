'use strict';

const { app } = require('electron');
const { spawn } = require('node:child_process');
const { killTree } = require('./proctree.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { jsonStore } = require('./fsutil.cjs');
const agy = require('./agy.cjs');
const rust = require('./rust-bridge.cjs');

const WIN = process.platform === 'win32', home = os.homedir(), CLIS = { 'claude-code': { bin: 'claude' }, codex: { bin: 'codex' }, agy: { bin: 'agy' } };
const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
const { load, save } = jsonStore(() => path.join(app.getPath('userData'), 'clis.json'));
const fileCache = new Map(), modelsCache = new Map(), modelsPending = new Map(), live = {}, updating = new Set();
let agyModels = null;

function isFile(p) {
  if (!p) return false;
  const now = Date.now(), hit = fileCache.get(p);
  if (hit && now - hit.at < 10000) return hit.ok;
  let ok = false; try { ok = fs.statSync(p).isFile(); } catch (e) {}
  fileCache.set(p, { at: now, ok });
  if (fileCache.size > 64) fileCache.delete(fileCache.keys().next().value);
  return ok;
}

function run(bin, args, timeoutMs) {
  return new Promise((resolve) => {
    const spec = rust.callSync('codex.clis.build_spawn_cmd', { bin: String(bin || ''), args: (args || []).map(String), isWindows: WIN, comspec: process.env.ComSpec || 'cmd.exe' });
    let child; try { child = spawn(spec.cmd, spec.argv, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...(spec.verbatim ? { windowsVerbatimArguments: true } : {}) }); } catch (e) { return resolve({ code: -1, out: '' }); }
    let out = '', done = false;
    const finish = (code) => { if (!done) { done = true; clearTimeout(timer); resolve({ code, out }); } };
    const timer = setTimeout(() => { killTree(child); finish(-1); }, timeoutMs);
    if (timer.unref) timer.unref();
    const append = (d) => { if (out.length < 2 * 1024 * 1024) out = (out + d).slice(0, 2 * 1024 * 1024); };
    child.stdout.on('data', append); child.stderr.on('data', append);
    child.on('error', () => finish(-1)); child.on('close', finish);
  });
}

async function onPath(bin) { const r = await run(WIN ? 'where.exe' : 'which', WIN ? [bin] : ['-a', bin], 10000); return r.code === 0 ? rust.callSync('codex.clis.parse_which', { stdout: r.out, isWindows: WIN }) : []; }
const versionOf = async (bin) => { const r = await run(bin, ['--version'], 20000); return r.code === 0 ? rust.callSync('codex.clis.parse_version', { text: String(r.out || '') }) : null; };

async function find(id) {
  const known = rust.callSync('codex.clis.known_paths', { id, isWindows: WIN, home, appData, localAppData });
  const candidates = rust.callSync('codex.clis.filter_candidates', { known, onPath: await onPath(CLIS[id].bin), tmpDir: os.tmpdir() });
  for (const p of candidates) { const version = await versionOf(p); if (version) return { path: p, version }; }
  return null;
}

async function loggedIn(id, bin) {
  if (id === 'claude-code' || id === 'codex') {
    const r = await run(bin, id === 'claude-code' ? ['auth', 'status', '--json'] : ['login', 'status'], 20000);
    return rust.callSync('codex.clis.parse_logged_in', { id, code: r.code, stdout: r.out });
  }
  if (id === 'agy') {
    const r = await run(bin, ['models'], 45000), list = r.code === 0 ? agy.parseModels(r.out) : [];
    if (list.length) agyModels = list;
    return list.length > 0;
  }
  return false;
}

function list() {
  const data = load(), fileOk = Object.fromEntries(Object.keys(CLIS).map((id) => { const p = data[id] && data[id].path; return p ? [p, isFile(p)] : null; }).filter(Boolean));
  return rust.callSync('codex.clis.list', { stored: data, fileOk, live });
}

async function verifyAll() {
  fileCache.clear(); modelsCache.clear();
  const data = { ...load() }; let changed = false;
  await Promise.all(Object.keys(CLIS).map(async (id) => {
    const e = data[id];
    if (!e || !e.path) { delete live[id]; return; }
    const v = isFile(e.path) ? await versionOf(e.path) : null;
    if (v && v !== e.version) { data[id] = { ...e, version: v }; changed = true; }
    live[id] = !!v && (await loggedIn(id, e.path));
  }));
  if (changed) save(data);
}

async function models(id) {
  const e = load()[id];
  if (!e || !e.path || live[id] === false || !isFile(e.path)) return null;
  if (id === 'claude-code') return rust.callSync('codex.clis.claude_models', {});
  const hit = modelsCache.get(id);
  if (hit && hit.path === e.path && Date.now() - hit.at < 60000) return hit.list;
  if (modelsPending.has(id)) return modelsPending.get(id);
  const p = (async () => {
    if (id === 'codex') {
      const list = rust.callSync('codex.clis.parse_codex_models', { stdout: (await run(e.path, ['debug', 'models'], 30000)).out });
      if (list.length) modelsCache.set(id, { path: e.path, at: Date.now(), list });
      return list;
    }
    if (id === 'agy') {
      const r = await run(e.path, ['models'], 45000), fresh = r.code === 0 ? agy.parseModels(r.out) : [];
      if (fresh.length) agyModels = fresh;
      const list = (fresh.length ? fresh : agyModels || []).map((m) => ({ id: m.id, name: m.name, description: '', efforts: m.efforts }));
      if (fresh.length) modelsCache.set(id, { path: e.path, at: Date.now(), list });
      return list;
    }
    return null;
  })().finally(() => { if (modelsPending.get(id) === p) modelsPending.delete(id); });
  modelsPending.set(id, p);
  return p;
}

const agySlug = async (id, effort) => { if (!agyModels) await models('agy'); return agy.slugFor(agyModels, id, effort); };

async function connect(id) {
  if (!CLIS[id]) return { ok: false, error: 'unknown' };
  const found = await find(id);
  if (!found) return { ok: false, error: 'missing' };
  if (!(await loggedIn(id, found.path))) return { ok: false, error: 'login' };
  live[id] = true; fileCache.delete(found.path); modelsCache.delete(id);
  const data = { ...load(), [id]: { path: found.path, version: found.version, connectedAt: new Date().toISOString() } };
  save(data);
  return { ok: true, version: found.version };
}

async function update(id) {
  if (!CLIS[id]) return { ok: false, error: 'unknown' };
  const data = { ...load() }, e = data[id];
  if (!e || !isFile(e.path)) return { ok: false, error: 'missing' };
  if (updating.has(id)) return { ok: false, error: 'busy' };
  updating.add(id);
  try {
    const r = await run(e.path, ['update'], 10 * 60 * 1000);
    fileCache.delete(e.path); modelsCache.delete(id);
    const v = await versionOf(e.path), found = v ? { path: e.path, version: v } : await find(id);
    if (found) { data[id] = { ...e, path: found.path, version: found.version, updatedAt: new Date().toISOString() }; save(data); }
    return r.code !== 0 ? { ok: false, error: 'update', version: found ? found.version : e.version } : { ok: true, version: found ? found.version : e.version, changed: !!found && found.version !== e.version };
  } finally { updating.delete(id); }
}

const pathOf = (id) => { const e = load()[id]; return e && e.path && isFile(e.path) && live[id] !== false ? e.path : null; };
module.exports = { list, connect, update, verifyAll, models, pathOf, agySlug };
