'use strict';

const { app } = require('electron');
const { writeJson } = require('./fsutil.cjs');
const fs = require('node:fs');
const path = require('node:path');
const providers = require('./providers.cjs');
const clis = require('./clis.cjs');
const plugins = require('./plugins.cjs');
const vision = require('./vision.cjs');
const rust = require('./rust-bridge.cjs');

const NAMES = { deepseek: 'DeepSeek', 'opencode-go': 'OpenCode Go', 'claude-code': 'Claude Code', codex: 'Codex', agy: 'Antigravity' };
const LEVELS = ['low', 'medium', 'high'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const TTL = 5 * 60 * 1000;

let lastPluginRev = plugins.revision(), cache = null, cacheOf = null, modelsCache = null, modelsCacheOf = null;
let rawCache = null, rawAt = 0, rawPending = null, rawPendingGen = -1, gen = 0, getPending = null, getPendingGen = -1, prefsCache = null, prefsPath = '';
const effortsCache = new Map(), limited = new Map();

async function catalogOf(states, getModels) {
  return (await Promise.all(states.filter((s) => s.connected && s.kind !== 'decision').map(async (s) => {
    const m = await getModels(s.id);
    return m ? { id: s.id, name: s.name || NAMES[s.id] || s.id, models: m } : null;
  }))).filter(Boolean);
}
function resetCaches(bumpGen = true) { cache = null; cacheOf = null; modelsCache = null; modelsCacheOf = null; rawCache = null; rawAt = 0; effortsCache.clear(); if (bumpGen) gen++; }
function syncPluginRev() { const rev = plugins.revision(); if (rev !== lastPluginRev) { lastPluginRev = rev; resetCaches(true); } }

async function fetchRaw() {
  syncPluginRev();
  if (getPending && getPendingGen === gen) return getPending;
  const g = gen;
  const p = (async () => {
    const [api, subs, plugged] = await Promise.all([catalogOf(providers.list(), providers.models), catalogOf(clis.list(), clis.models), plugins.llm.catalog().catch(() => [])]);
    for (const pl of plugged) api.push({ id: pl.id, name: pl.name, plugin: pl.pluginName, models: pl.models });
    vision.declare(api.filter((x) => !x.plugin));
    vision.declare(api.filter((x) => x.plugin).map((x) => ({ id: x.id, models: (x.models || []).map((m) => ({ id: m.id, vision: false })) })));
    return { api, subs };
  })().finally(() => { if (getPending === p) getPending = null; });
  getPending = p; getPendingGen = g;
  return p;
}
async function get(opts) {
  const { api, subs } = await fetchRaw();
  if (!(opts && opts.enabledOnly)) return { api, subs };
  const off = new Set(prefs().off), keep = (l) => l.map((p) => ({ ...p, models: p.models.filter((m) => !off.has(p.id + '/' + m.id)) })).filter((p) => p.models.length);
  return { api: keep(api), subs: keep(subs) };
}

const prefsFile = () => path.join(app.getPath('userData'), 'subagents.json');
const clean = (raw) => rust.callSync('codex.catalog.clean_prefs', { raw: raw || null });
function prefs() {
  const f = prefsFile();
  if (prefsCache && prefsPath === f) return prefsCache;
  if (prefsPath && prefsPath !== f) resetCaches(true);
  prefsPath = f;
  try { prefsCache = clean(JSON.parse(fs.readFileSync(f, 'utf8'))); } catch (e) { prefsCache = clean(null); }
  return prefsCache;
}
function setPrefs(p) {
  const c = clean(p), f = prefsFile();
  writeJson(f, c); prefsPath = f; prefsCache = c;
  cache = null; cacheOf = null; modelsCache = null; modelsCacheOf = null;
  return c;
}

function refresh() {
  syncPluginRev();
  if (rawPending && rawPendingGen === gen) return rawPending;
  const g = gen;
  const p = fetchRaw().catch(() => ({ api: [], subs: [] })).then((c) => {
    if (g === gen) { rawCache = c; rawAt = Date.now(); }
    if (rawPending === p) rawPending = null;
    return rawCache || c;
  });
  rawPending = p; rawPendingGen = g;
  return p;
}
async function raw() { syncPluginRev(); if (!rawCache) return refresh(); if (Date.now() - rawAt >= TTL) refresh(); return rawCache; }

function isLimited(provider) { const t = limited.get(provider); if (!t) return false; if (Date.now() < t) return true; limited.delete(provider); return false; }
function noteFailure(provider, message) {
  const until = rust.callSync('codex.catalog.note_failure', { provider: String(provider || ''), message: String(message || ''), nowMs: Date.now() });
  if (until == null) return false;
  limited.set(provider, until); return true;
}

async function effortsOf(provider, id) {
  syncPluginRev();
  const k = provider + '/' + id, hit = effortsCache.get(k);
  if (hit && Date.now() - hit.at < TTL) return hit.efforts;
  const c = await raw();
  let efforts = null;
  for (const list of [c.api, c.subs]) {
    const p = (list || []).find((x) => x.id === provider);
    if (p) { const m = (p.models || []).find((x) => x.id === id); efforts = m && Array.isArray(m.efforts) && m.efforts.length ? m.efforts : null; break; }
  }
  effortsCache.set(k, { at: Date.now(), efforts });
  if (effortsCache.size > 200) effortsCache.delete(effortsCache.keys().next().value);
  return efforts;
}

async function roster() {
  const c = await raw();
  if (cache && cacheOf !== c) { cache = rust.callSync('codex.catalog.build_roster', { raw: c, prefs: prefs() }); cacheOf = c; }
  else if (!cache) { cache = rust.callSync('codex.catalog.build_roster', { raw: c, prefs: prefs() }); cacheOf = c; }
  return cache.filter((m) => !isLimited(m.provider));
}
async function models() {
  const c = await raw();
  if (!modelsCache || modelsCacheOf !== c) { modelsCache = rust.callSync('codex.catalog.build_models', { raw: c, prefs: prefs() }); modelsCacheOf = c; }
  return modelsCache.slice();
}
function invalidate() { resetCaches(true); lastPluginRev = plugins.revision(); refresh(); }

function buildLoads(list, load) {
  const provider = {}, model = {}, total = {};
  if (typeof load === 'function') for (const m of list || []) { const l = load(m) || {}; provider[m.provider] = l.provider || 0; model[m.key] = l.model || 0; total[m.key] = l.total || 0; }
  return { provider, model, total };
}

module.exports = {
  get, roster, models, invalidate, revision: () => gen, noteFailure, isLimited, effortsOf, prefs, setPrefs, NAMES, LEVELS, EFFORTS,
  find: (list, ref) => rust.callSync('codex.catalog.find', { list: list || [], ref: String(ref || '') }),
  pick: (list, level, load) => rust.callSync('codex.catalog.pick', { list: list || [], level: String(level || 'high'), loads: buildLoads(list, load) }),
  effortFor: (m, want) => rust.callSync('codex.catalog.effort_for', { model: m || null, want: String(want || 'high') }),
  lift: (want) => rust.callSync('codex.catalog.lift', { want: String(want || '') }),
  liftLevel: (want) => rust.callSync('codex.catalog.lift_level', { want: String(want || '') }),
  rosterText: (list, self, load) => rust.callSync('codex.catalog.roster_text', { list: list || [], self: self || null, loads: buildLoads(list, load), notes: prefs().notes.trim(), limited: [...limited.keys()].filter(isLimited) }),
};
