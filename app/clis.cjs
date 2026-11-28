'use strict';
const { app } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { jsonStore } = require('./fsutil.cjs');
const agy = require('./agy.cjs'), rust = require('./rust-bridge.cjs'), home = os.homedir(), CLIS = ['claude-code', 'codex', 'agy'];
const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
const { load, save } = jsonStore(() => path.join(app.getPath('userData'), 'clis.json'));
const fileCache = new Map(), modelsCache = new Map(), modelsPending = new Map(), live = {}, updating = new Set();
let agyModels = null;
function isFile(p) {
  if (!p) return false;
  const now = Date.now(), hit = fileCache.get(p);
  if (hit && now - hit.at < 10000) return hit.ok;
  let ok = false; try { ok = fs.statSync(p).isFile(); } catch (e) {}
  fileCache.set(p, { at: now, ok }); if (fileCache.size > 64) fileCache.delete(fileCache.keys().next().value); return ok;
}
const probe = (action, params) => rust.call('codex.clis.probe', { action, ...params }), versionOf = (bin) => probe('version', { bin });
const find = (id) => probe('find', { id, home, appData, localAppData, tmpDir: os.tmpdir(), pathEnv: process.env.PATH || '', pathExt: process.env.PATHEXT || '' });
async function loggedIn(id, bin) {
  const status = await probe('login', { id, bin });
  if (status?.models?.length) agyModels = status.models; return Boolean(status?.signedIn);
}
function list() {
  const data = load(), fileOk = Object.fromEntries(CLIS.map((id) => { const p = data[id] && data[id].path; return p ? [p, isFile(p)] : null; }).filter(Boolean));
  return rust.callSync('codex.clis.list', { stored: data, fileOk, live });
}
async function verifyAll() {
  fileCache.clear(); modelsCache.clear();
  const data = { ...load() }; let changed = false;
  await Promise.all(CLIS.map(async (id) => {
    const e = data[id];
    if (!e || !e.path) { delete live[id]; return; }
    const v = isFile(e.path) ? await versionOf(e.path) : null;
    if (v && v !== e.version) { data[id] = { ...e, version: v }; changed = true; }
    live[id] = !!v && (await loggedIn(id, e.path));
  })); if (changed) save(data);
}
async function models(id) {
  const e = load()[id];
  if (!e || !e.path || live[id] === false || !isFile(e.path)) return null; if (id === 'claude-code') return rust.callSync('codex.clis.claude_models', {});
  const hit = modelsCache.get(id);
  if (hit && hit.path === e.path && Date.now() - hit.at < 60000) return hit.list; if (modelsPending.has(id)) return modelsPending.get(id);
  const p = (async () => {
    if (id !== 'codex' && id !== 'agy') return null;
    const fresh = await probe('models', { id, bin: e.path }) || [];
    if (id === 'agy' && fresh.length) agyModels = fresh;
    const list = id === 'agy' ? (agyModels || []).map(({ id, name, efforts }) => ({ id, name, description: '', efforts })) : fresh;
    if (fresh.length) modelsCache.set(id, { path: e.path, at: Date.now(), list }); return list;
  })().finally(() => { if (modelsPending.get(id) === p) modelsPending.delete(id); }); modelsPending.set(id, p); return p;
}
const agySlug = async (id, effort) => { if (!agyModels) await models('agy'); return agy.slugFor(agyModels, id, effort); };
async function connect(id) {
  if (!CLIS.includes(id)) return { ok: false, error: 'unknown' };
  const found = await find(id);
  if (!found) return { ok: false, error: 'missing' }; if (!(await loggedIn(id, found.path))) return { ok: false, error: 'login' };
  live[id] = true; fileCache.delete(found.path); modelsCache.delete(id);
  const data = { ...load(), [id]: { path: found.path, version: found.version, connectedAt: new Date().toISOString() } };
  save(data); return { ok: true, version: found.version };
}
async function update(id) {
  if (!CLIS.includes(id)) return { ok: false, error: 'unknown' };
  const data = { ...load() }, e = data[id];
  if (!e || !isFile(e.path)) return { ok: false, error: 'missing' }; if (updating.has(id)) return { ok: false, error: 'busy' }; updating.add(id);
  try {
    const ok = await probe('update', { bin: e.path });
    fileCache.delete(e.path); modelsCache.delete(id);
    const v = await versionOf(e.path), found = v ? { path: e.path, version: v } : await find(id);
    if (found) { data[id] = { ...e, path: found.path, version: found.version, updatedAt: new Date().toISOString() }; save(data); }
    return !ok ? { ok: false, error: 'update', version: found ? found.version : e.version } : { ok: true, version: found ? found.version : e.version, changed: !!found && found.version !== e.version };
  } finally { updating.delete(id); }
}
const pathOf = (id) => { const e = load()[id]; return e && e.path && isFile(e.path) && live[id] !== false ? e.path : null; };
module.exports = { list, connect, update, verifyAll, models, pathOf, agySlug };
