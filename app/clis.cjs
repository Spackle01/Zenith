'use strict';

// Subscription connections: locally installed coding CLIs (Claude Code, Codex, Antigravity).
// "Connect" finds the binary and reads its version; "Update" runs the CLI's own
// `update` command. Nothing here runs a model yet.

const { app } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const WIN = process.platform === 'win32';
const home = os.homedir();
const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');

const CLIS = {
  'claude-code': {
    bin: 'claude',
    known: () => WIN
      ? [path.join(home, '.local', 'bin', 'claude.exe'), path.join(appData, 'npm', 'claude.cmd'), path.join(localAppData, 'Programs', 'claude', 'claude.exe')]
      : [path.join(home, '.local', 'bin', 'claude'), path.join(home, '.claude', 'local', 'claude'), '/usr/local/bin/claude', '/opt/homebrew/bin/claude'],
  },
  codex: {
    bin: 'codex',
    known: () => WIN
      ? [path.join(appData, 'npm', 'codex.cmd'), path.join(home, '.local', 'bin', 'codex.exe'), path.join(localAppData, 'Programs', 'codex', 'codex.exe')]
      : [path.join(home, '.local', 'bin', 'codex'), '/usr/local/bin/codex', '/opt/homebrew/bin/codex'],
  },
  // Antigravity CLI (Google). Its installer puts agy.exe in %LOCALAPPDATA%\agy\bin and ~/.local/bin/agy elsewhere.
  agy: {
    bin: 'agy',
    known: () => WIN
      ? [path.join(localAppData, 'agy', 'bin', 'agy.exe'), path.join(home, '.local', 'bin', 'agy.exe')]
      : [path.join(home, '.local', 'bin', 'agy'), '/usr/local/bin/agy', '/opt/homebrew/bin/agy'],
  },
};
const agy = require('./agy.cjs');

const file = () => path.join(app.getPath('userData'), 'clis.json');
let storeCache = null; // { file, mtimeMs, data }
function load() {
  const f = file();
  let mtimeMs = -1;
  try { mtimeMs = fs.statSync(f).mtimeMs; } catch (e) {}
  if (storeCache && storeCache.file === f && storeCache.mtimeMs === mtimeMs) return storeCache.data;
  let data = {};
  if (mtimeMs >= 0) {
    try {
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (d && typeof d === 'object') data = d;
    } catch (e) {}
  }
  storeCache = { file: f, mtimeMs, data };
  return data;
}
function save(data) {
  const f = file();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + '.tmp', JSON.stringify(data, null, 2));
  fs.renameSync(f + '.tmp', f);
  let mtimeMs = -1;
  try { mtimeMs = fs.statSync(f).mtimeMs; } catch (e) {}
  storeCache = { file: f, mtimeMs, data };
}

const FILE_TTL = 10000;
const fileCache = new Map(); // path -> { at, ok }
function isFile(p) {
  if (!p) return false;
  const now = Date.now();
  const hit = fileCache.get(p);
  if (hit && now - hit.at < FILE_TTL) return hit.ok;
  let ok = false;
  try { ok = fs.statSync(p).isFile(); } catch (e) {}
  fileCache.set(p, { at: now, ok });
  if (fileCache.size > 64) fileCache.delete(fileCache.keys().next().value);
  return ok;
}
const inTemp = (p) => path.resolve(p).toLowerCase().startsWith(path.resolve(os.tmpdir()).toLowerCase());

const MAX_RUN_OUT = 2 * 1024 * 1024;
function killProc(child) {
  if (!child || child.exitCode !== null) return;
  if (WIN) { try { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch (e) {} }
  else { try { child.kill(); } catch (e) {} }
}

// Run a CLI without a shell window; .cmd shims need cmd.exe on Windows.
function run(bin, args, timeoutMs) {
  return new Promise((resolve) => {
    let cmd = bin, argv = args, opts = { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
    if (WIN && /\.(cmd|bat)$/i.test(bin)) {
      cmd = process.env.ComSpec || 'cmd.exe';
      argv = ['/d', '/s', '/c', '"' + ['"' + bin + '"', ...args].join(' ') + '"'];
      opts.windowsVerbatimArguments = true;
    }
    let out = '', done = false;
    let child;
    try { child = spawn(cmd, argv, opts); } catch (e) { resolve({ code: -1, out: '' }); return; }
    const finish = (code) => { if (done) return; done = true; clearTimeout(timer); resolve({ code, out }); };
    const timer = setTimeout(() => { killProc(child); finish(-1); }, timeoutMs);
    if (timer.unref) timer.unref();
    const append = (d) => {
      if (out.length >= MAX_RUN_OUT) return;
      out += d;
      if (out.length > MAX_RUN_OUT) out = out.slice(0, MAX_RUN_OUT);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.on('error', () => finish(-1));
    child.on('close', (code) => finish(code));
  });
}

async function onPath(bin) {
  const r = await run(WIN ? 'where.exe' : 'which', WIN ? [bin] : ['-a', bin], 10000);
  if (r.code !== 0) return [];
  return r.out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    .filter((p) => !WIN || /\.(exe|cmd)$/i.test(p));
}

const parseVersion = (s) => { const m = /(\d+\.\d+\.\d+[\w.+-]*)/.exec(s || ''); return m ? m[1] : null; };

async function versionOf(bin) {
  const r = await run(bin, ['--version'], 20000);
  return r.code === 0 ? parseVersion(r.out) : null;
}

async function find(id) {
  const def = CLIS[id];
  const seen = new Set();
  const candidates = [...def.known(), ...(await onPath(def.bin))]
    .filter((p) => { const k = p.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .filter((p) => isFile(p) && !inTemp(p));
  for (const p of candidates) {
    const version = await versionOf(p);
    if (version) return { path: p, version };
  }
  return null;
}

// Is the CLI signed in to its subscription? Only the yes/no is read, nothing else is kept.
async function loggedIn(id, bin) {
  if (id === 'claude-code') {
    const r = await run(bin, ['auth', 'status', '--json'], 20000);
    try { return JSON.parse(r.out.slice(r.out.indexOf('{'))).loggedIn === true; } catch (e) { return false; }
  }
  if (id === 'codex') {
    const r = await run(bin, ['login', 'status'], 20000);
    return r.code === 0 && /logged in/i.test(r.out) && !/not logged in/i.test(r.out);
  }
  if (id === 'agy') {
    // agy has no status command; `agy models` asks the account for its models, so a list means signed in.
    const r = await run(bin, ['models'], 45000);
    const list = r.code === 0 ? agy.parseModels(r.out) : [];
    if (list.length) agyModels = list;
    return list.length > 0;
  }
  return false;
}

// The parsed `agy models` of the last successful call (the slug of a model and effort comes from it).
let agyModels = null;

const MODELS_TTL = 60000;
const modelsCache = new Map();   // id -> { path, at, list }
const modelsPending = new Map(); // id -> Promise

// Last verification per CLI (false = missing, broken or signed out). Unknown until checked.
const live = {};

function list() {
  const data = load();
  return Object.keys(CLIS).map((id) => {
    const e = data[id];
    const connected = !!(e && e.path && isFile(e.path)) && live[id] !== false;
    return { id, connected, version: connected ? e.version || null : null };
  });
}

async function verifyAll() {
  fileCache.clear();
  modelsCache.clear();
  const data = { ...load() };
  let changed = false;
  await Promise.all(Object.keys(CLIS).map(async (id) => {
    const e = data[id];
    if (!e || !e.path) { delete live[id]; return; }
    const v = isFile(e.path) ? await versionOf(e.path) : null;
    if (v && v !== e.version) { data[id] = { ...e, version: v }; changed = true; }
    live[id] = !!v && (await loggedIn(id, e.path));
  }));
  if (changed) save(data);
}

const CLAUDE_MODELS = [
  { id: 'fable', name: 'Fable' },
  { id: 'opus', name: 'Opus' },
  { id: 'sonnet', name: 'Sonnet' },
  { id: 'haiku', name: 'Haiku' },
];

async function models(id) {
  const e = load()[id];
  if (!e || !e.path || live[id] === false || !isFile(e.path)) return null;
  // Claude Code has no catalog command; its aliases always resolve to the latest models.
  if (id === 'claude-code') return CLAUDE_MODELS;
  const hit = modelsCache.get(id);
  if (hit && hit.path === e.path && Date.now() - hit.at < MODELS_TTL) return hit.list;
  if (modelsPending.has(id)) return modelsPending.get(id);
  const p = (async () => {
    if (id === 'codex') {
      const r = await run(e.path, ['debug', 'models'], 30000);
      try {
        const j = JSON.parse(r.out.slice(r.out.indexOf('{')));
        const list = (j.models || [])
          .filter((m) => m && m.slug && m.visibility === 'list')
          .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99))
          .map((m) => ({ id: m.slug, name: m.display_name || m.slug, description: typeof m.description === 'string' ? m.description : '', efforts: Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels.map((l) => l && l.effort).filter((x) => typeof x === 'string') : null }));
        if (list.length) modelsCache.set(id, { path: e.path, at: Date.now(), list });
        return list;
      } catch (err) { return []; }
    }
    if (id === 'agy') {
      const r = await run(e.path, ['models'], 45000);
      const fresh = r.code === 0 ? agy.parseModels(r.out) : [];
      if (fresh.length) agyModels = fresh;
      const list = (fresh.length ? fresh : agyModels || []).map((m) => ({ id: m.id, name: m.name, description: '', efforts: m.efforts }));
      if (fresh.length) modelsCache.set(id, { path: e.path, at: Date.now(), list });
      return list;
    }
    return null;
  })().finally(() => {
    if (modelsPending.get(id) === p) modelsPending.delete(id);
  });
  modelsPending.set(id, p);
  return p;
}

// The slug agy is started with for a model id (as listed) and an effort; waits for the model list when none is known yet.
async function agySlug(id, effort) {
  if (!agyModels) await models('agy');
  return agy.slugFor(agyModels, id, effort);
}

async function connect(id) {
  if (!CLIS[id]) return { ok: false, error: 'unknown' };
  const found = await find(id);
  if (!found) return { ok: false, error: 'missing' };
  if (!(await loggedIn(id, found.path))) return { ok: false, error: 'login' };
  live[id] = true;
  fileCache.delete(found.path);
  modelsCache.delete(id);
  const data = { ...load() };
  data[id] = { path: found.path, version: found.version, connectedAt: new Date().toISOString() };
  save(data);
  return { ok: true, version: found.version };
}

const updating = new Set();
async function update(id) {
  if (!CLIS[id]) return { ok: false, error: 'unknown' };
  const data = { ...load() };
  const e = data[id];
  if (!e || !isFile(e.path)) return { ok: false, error: 'missing' };
  if (updating.has(id)) return { ok: false, error: 'busy' };
  updating.add(id);
  try {
    const r = await run(e.path, ['update'], 10 * 60 * 1000);
    fileCache.delete(e.path);
    modelsCache.delete(id);
    // Some installers move the binary; look it up again after updating.
    const v = await versionOf(e.path);
    const found = v ? { path: e.path, version: v } : await find(id);
    if (found) { data[id] = { ...e, path: found.path, version: found.version, updatedAt: new Date().toISOString() }; save(data); }
    if (r.code !== 0) return { ok: false, error: 'update', version: found ? found.version : e.version };
    return { ok: true, version: found ? found.version : e.version, changed: !!found && found.version !== e.version };
  } finally {
    updating.delete(id);
  }
}

// Stored binary of a connected CLI (for the chat), or null.
function pathOf(id) {
  const e = load()[id];
  return e && e.path && isFile(e.path) && live[id] !== false ? e.path : null;
}

module.exports = { list, connect, update, verifyAll, models, pathOf, agySlug };
