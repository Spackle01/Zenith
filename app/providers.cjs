'use strict';

const { app, net, safeStorage } = require('electron');
const path = require('node:path');
const { jsonStore } = require('./fsutil.cjs');
const rust = require('./rust-bridge.cjs');

let keyCache = new Map();
const { load, save } = jsonStore(() => path.join(app.getPath('userData'), 'providers.json'), () => { keyCache = new Map(); });
const live = {};

const catalog = () => rust.callSync('core.providers.catalog', {}).map(({ base: _b, decisionUrl: _d, ...rest }) => rest);
const findMeta = (id) => catalog().find((p) => p.id === id) || null;
const takesPictures = (m) => { const r = rust.callSync('core.providers.takes_pictures', { model: m }); return typeof r === 'boolean' ? r : undefined; };
const list = () => { const data = load(); return catalog().map((p) => ({ ...p, connected: !!(data[p.id] && data[p.id].key) && live[p.id] !== false })); };
const hasKey = (id) => Boolean(findMeta(id) && live[id] !== false && load()[id] && load()[id].key);

function storedKey(id) {
  const e = load()[id];
  if (!e || !e.key) return null;
  if (keyCache.has(id)) return keyCache.get(id);
  if (!safeStorage.isEncryptionAvailable()) return null;
  try { const dec = safeStorage.decryptString(Buffer.from(e.key, 'base64')); keyCache.set(id, dec); return dec; } catch (err) { return null; }
}

async function fetchModels(id, key) {
  const spec = rust.callSync('core.providers.models_request', { id, key });
  if (!spec) return { error: 'network' };
  let res; try { res = await net.fetch(spec.url, { headers: spec.headers, signal: AbortSignal.timeout(15000) }); } catch (e) { return { error: 'network' }; }
  if (res.status === 401 || res.status === 403) return { error: 'invalid' };
  if (!res.ok) return { error: 'network' };
  let body = null; try { body = await res.json(); } catch (e) {}
  return { models: rust.callSync('core.providers.parse_models_response', { body }) };
}
const verify = async (id, key) => (await fetchModels(id, key)).error || null;

async function verifyAll() {
  const data = load();
  await Promise.all(catalog().map(async ({ id }) => {
    const key = data[id] && data[id].key ? storedKey(id) : null;
    if (!key) return delete live[id];
    const error = await verify(id, key);
    if (error === 'invalid') live[id] = false; else if (!error) live[id] = true;
  }));
}

async function models(id) {
  const key = storedKey(id);
  if (!key || live[id] === false) return null;
  const r = await fetchModels(id, key);
  if (r.error === 'invalid') { live[id] = false; return null; }
  if (r.error) return null;
  live[id] = true; return r.models;
}

async function connect(id, key) {
  if (!findMeta(id)) return { ok: false, error: 'unknown' };
  key = typeof key === 'string' ? key.trim() : '';
  if (!key || key.length > 512 || /\s/.test(key)) return { ok: false, error: 'invalid' };
  if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: 'storage' };
  const error = await verify(id, key);
  if (error) return { ok: false, error };
  save({ ...load(), [id]: { key: safeStorage.encryptString(key).toString('base64'), connectedAt: new Date().toISOString() } });
  keyCache.set(id, key); live[id] = true;
  return { ok: true };
}

function disconnect(id) {
  if (!findMeta(id)) return { ok: false, error: 'unknown' };
  const data = { ...load() }; delete data[id]; save(data); keyCache.delete(id); delete live[id];
  return { ok: true };
}

const targetFor = (id, kind) => {
  if (live[id] === false) return null;
  const meta = rust.callSync('core.providers.target_meta', { id, kind }), key = meta ? storedKey(id) : null;
  return meta && key ? { ...meta, key } : null;
};

module.exports = { catalog, list, hasKey, connect, disconnect, verifyAll, models, chatTarget: (id) => targetFor(id, 'chat'), decisionTarget: (id) => targetFor(id, 'decision'), takesPictures };
