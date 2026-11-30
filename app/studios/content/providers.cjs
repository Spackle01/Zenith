'use strict';

// Content Studio providers (Settings -> Model Providers -> Content providers).
// API keys are verified against the provider's API and stored encrypted with Electron safeStorage.
// Keys never leave the main process: `list()` only returns `{ id, name, tag, connected }`.

const { app, net, safeStorage } = require('electron');
const path = require('node:path');
const { jsonStore } = require('../../fsutil.cjs');

const PROVIDERS = {
  fal: {
    id: 'fal',
    name: 'fal.ai',
    tag: 'Image & Video',
    verifyUrl: 'https://api.fal.ai/v1/models?limit=1',
  },
};

let cache = new Map();
const { load, save } = jsonStore(
  () => path.join(app.getPath('userData'), 'content-providers.json'),
  () => { cache = new Map(); },
);
const live = {};

const enc = (s) => safeStorage.encryptString(s).toString('base64');
const dec = (b64) => safeStorage.decryptString(Buffer.from(b64, 'base64'));

function getKey(id) {
  const pid = String(id || '').trim().toLowerCase();
  if (cache.has(pid)) return cache.get(pid);
  const entry = load()[pid];
  if (!entry || !entry.key || !safeStorage.isEncryptionAvailable()) return null;
  try {
    const k = dec(entry.key);
    cache.set(pid, k);
    return k;
  } catch {
    return null;
  }
}

async function verifyFalKey(apiKey) {
  let res;
  try {
    res = await net.fetch(PROVIDERS.fal.verifyUrl, {
      method: 'GET',
      headers: {
        Authorization: `Key ${apiKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return { error: 'network' };
  }
  if (res.status === 401 || res.status === 403) return { error: 'invalid' };
  if (!res.ok) return { error: 'network' };
  return { ok: true };
}

function list() {
  const data = load();
  return Object.values(PROVIDERS).map((p) => ({
    id: p.id,
    name: p.name,
    tag: p.tag,
    connected: Boolean(data[p.id] && data[p.id].key) && live[p.id] !== false,
  }));
}

async function connect(id, rawKey) {
  const pid = String(id || '').trim().toLowerCase();
  const meta = PROVIDERS[pid];
  if (!meta) return { ok: false, error: 'unknown' };
  const key = typeof rawKey === 'string' ? rawKey.trim() : '';
  if (!key || key.length > 512 || /\s/.test(key)) return { ok: false, error: 'invalid' };
  if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: 'storage' };

  if (pid === 'fal') {
    const check = await verifyFalKey(key);
    if (check.error) return { ok: false, error: check.error };
  }

  save({
    ...load(),
    [pid]: {
      key: enc(key),
      connectedAt: new Date().toISOString(),
    },
  });
  cache.set(pid, key);
  live[pid] = true;
  return { ok: true, id: pid };
}

function disconnect(id) {
  const pid = String(id || '').trim().toLowerCase();
  if (!PROVIDERS[pid]) return { ok: false, error: 'unknown' };
  const data = { ...load() };
  delete data[pid];
  save(data);
  cache.delete(pid);
  delete live[pid];
  return { ok: true, id: pid };
}

async function verify(id) {
  const pid = String(id || '').trim().toLowerCase();
  const key = getKey(pid);
  if (!key) {
    delete live[pid];
    return list();
  }
  if (pid === 'fal') {
    const check = await verifyFalKey(key);
    if (check.error === 'invalid') live[pid] = false;
    else if (check.ok) live[pid] = true;
  }
  return list();
}

module.exports = {
  PROVIDERS,
  list,
  connect,
  disconnect,
  getKey,
  verify,
};
