'use strict';

// Every model Zenith can use right now (connected API providers + logged-in CLIs), the user's subagent
// preferences (Settings > Subagent use), and the "team roster" agents pick subagent models from.
//
// Preferences, userData/subagents.json:  { tiers: { low: [key], medium: [key], high: [key] }, off: [key], notes }
//   key = "provider/modelId". Every model is on by default; a model in `off` is used nowhere (not even
//   in the chat's model picker). Models placed in the tiers are the only subagent models; while no
//   model is placed, Zenith sorts all models into levels itself.

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const providers = require('./providers.cjs');
const clis = require('./clis.cjs');
const plugins = require('./plugins.cjs');

const NAMES = { deepseek: 'DeepSeek', 'opencode-go': 'OpenCode Go', 'claude-code': 'Claude Code', codex: 'Codex', agy: 'Antigravity' };
const LEVELS = ['low', 'medium', 'high'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

async function catalogOf(states, getModels) {
  // A decision model (Jev) has no chat endpoint: its ids are not models to talk to.
  const out = await Promise.all(states.filter((s) => s.connected && s.kind !== 'decision').map(async (s) => {
    const models = await getModels(s.id);
    return models ? { id: s.id, name: s.name || NAMES[s.id] || s.id, models } : null;
  }));
  return out.filter(Boolean);
}

let lastPluginRev = plugins.revision();
let cache = null, cacheOf = null;        // roster, and the raw catalog it was built from
let modelsCache = null, modelsCacheOf = null;
const TTL = 5 * 60 * 1000;
const EFFORT_TTL = 5 * 60 * 1000;
const effortsCache = new Map();          // "provider/id" -> { at, efforts }
let rawCache = null, rawAt = 0, rawPending = null, rawPendingGen = -1, gen = 0;
let getPending = null, getPendingGen = -1;

function syncPluginRev() {
  const rev = plugins.revision();
  if (rev === lastPluginRev) return;
  lastPluginRev = rev;
  cache = null; cacheOf = null; modelsCache = null; modelsCacheOf = null;
  rawCache = null; rawAt = 0; effortsCache.clear(); gen++;
}

async function fetchRaw() {
  syncPluginRev();
  if (getPending && getPendingGen === gen) return getPending;
  const g = gen;
  const p = (async () => {
    const [api, subs, plugged] = await Promise.all([
      catalogOf(providers.list(), (id) => providers.models(id)),
      catalogOf(clis.list(), (id) => clis.models(id)),
      plugins.llm.catalog().catch(() => []),      // model providers that plugins register (DeepSeek Harness adapters)
    ]);
    for (const pl of plugged) api.push({ id: pl.id, name: pl.name, plugin: pl.pluginName, models: pl.models });
    return { api, subs };
  })().finally(() => {
    if (getPending === p) getPending = null;
  });
  getPending = p;
  getPendingGen = g;
  return p;
}

// { api: [{id, name, models:[{id, name, description?, efforts?}]}], subs: [...] }; enabledOnly drops switched-off models.
// A provider that a plugin brings (a "plugin" field) is opt-in: its models are in the chat's model picker, and in
// the subagent pool once the user places them in Settings > Subagent use. They are never picked on Zenith's own
// initiative (the automatic pool, the model that describes pictures): where a plugin sends the text goes by the
// plugin's rules, so using it is the user's own choice each time.
async function get(opts) {
  const { api, subs } = await fetchRaw();
  if (!(opts && opts.enabledOnly)) return { api, subs };
  const off = new Set(prefs().off);
  const keep = (list) => list.map((p) => ({ ...p, models: p.models.filter((m) => !off.has(p.id + '/' + m.id)) })).filter((p) => p.models.length);
  return { api: keep(api), subs: keep(subs) };
}

/* ---------- preferences ---------- */
const prefsFile = () => path.join(app.getPath('userData'), 'subagents.json');
const KEY_RE = /^[\w.-]{1,40}\/[\w.:\-/]{1,120}$/;
function clean(p) {
  const out = { tiers: { low: [], medium: [], high: [] }, off: [], notes: p && typeof p.notes === 'string' ? p.notes.slice(0, 4000) : '' };
  const seen = new Set();
  for (const lv of LEVELS) {
    for (const k of (p && p.tiers && Array.isArray(p.tiers[lv]) ? p.tiers[lv] : [])) {
      if (typeof k === 'string' && KEY_RE.test(k) && !seen.has(k)) { seen.add(k); out.tiers[lv].push(k); }
    }
  }
  out.off = [...new Set((p && Array.isArray(p.off) ? p.off : []).filter((k) => typeof k === 'string' && KEY_RE.test(k)))].slice(0, 500);
  return out;
}
let prefsCache = null, prefsPath = '';
function prefs() {
  const f = prefsFile();
  if (prefsCache && prefsPath === f) return prefsCache;
  if (prefsPath && prefsPath !== f) {
    cache = null; cacheOf = null; modelsCache = null; modelsCacheOf = null;
    rawCache = null; rawAt = 0; effortsCache.clear(); gen++;
  }
  prefsPath = f;
  try { prefsCache = clean(JSON.parse(fs.readFileSync(f, 'utf8'))); } catch (e) { prefsCache = clean(null); }
  return prefsCache;
}
function setPrefs(p) {
  const c = clean(p);
  const f = prefsFile();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(c, null, 2));
  fs.renameSync(tmp, f);
  prefsPath = f;
  prefsCache = c;
  cache = null; cacheOf = null; modelsCache = null; modelsCacheOf = null;          // levels changed; the model lists themselves did not
  return c;
}

/* ---------- roster ---------- */
const CLAUDE = {
  fable: ['high', 'Claude\'s most capable model: the hardest reasoning, architecture, tricky debugging, final review'],
  opus: ['high', 'top-tier Claude: deep reasoning, complex code, architecture and review'],
  sonnet: ['medium', 'balanced Claude: strong everyday coding and writing at good speed'],
  haiku: ['low', 'fast Claude: simple, well-specified jobs'],
};

// Antigravity's models by what Google says each is for (antigravity.google/docs/models): the Gemini 4 planners (Carbon, Argon)
// reason deepest, Hydrogen is the fast executor, the Orchestrator pairs a planner with Hydrogen, Flash is the light one.
const AGY = [
  [/orchestrator/, ['high', 'planner and executor in one agent: a Gemini 4 planner plans, reviews and repairs the plan, fast Gemini 4 Hydrogen carries it out; a strong default for multi-file work']],
  [/gemini-4-(carbon|argon)/, ['high', 'Gemini 4 planner-class model: deepest reasoning, architecture, tricky debugging, review']],
  [/gemini-4-hydrogen/, ['low', 'fast Gemini 4 executor: everyday coding, scaffolding, tests and bulk work']],
  [/flash/, ['low', 'fast Gemini: simple, well-specified jobs']],
  [/claude-opus/, ['high', 'Claude Opus through Antigravity: deep reasoning, complex code, review']],
  [/claude-sonnet/, ['medium', 'Claude Sonnet through Antigravity: balanced everyday coding and writing']],
  [/gpt-oss/, ['medium', 'open-weights GPT model: general coding and writing']],
];

// Zenith's own guess at a model's level and strengths (used for the notes, and for the levels while none are set).
function profile(provider, m) {
  if (provider === 'claude-code' && CLAUDE[m.id]) return CLAUDE[m.id];
  if (provider === 'agy') { const hit = AGY.find(([re]) => re.test(String(m.id).toLowerCase())); if (hit) return hit[1]; }
  const d = String(m.description || '');
  const id = m.id.toLowerCase();
  if (/older|previous|legacy|deprecated/i.test(d)) return ['medium', d.replace(/\.$/, ''), true];
  if (/frontier|most demanding|most capable/i.test(d)) return ['high', d.replace(/\.$/, '')];
  if (/fast|affordable|easier|efficient/i.test(d)) return ['low', d.replace(/\.$/, '')];
  if (d) return ['medium', d.replace(/\.$/, '')];
  if (/flash|mini|lite|fast|nano|small|haiku|luna|air/.test(id)) return ['low', 'fast: simple, well-specified jobs and bulk work'];
  if (/pro|max|ultra|opus|large|reason|think|r\d/.test(id)) return ['high', 'strong reasoning: hard logic, architecture, review'];
  return ['medium', 'general model for normal coding and writing'];
}

// Model lists come from the network and from `codex debug models`, so they are cached. A stale list is
// still served at once while a fresh one loads in the background; only the very first load is waited for.
function refresh() {
  syncPluginRev();
  if (rawPending && rawPendingGen === gen) return rawPending;
  const g = gen;
  const p = fetchRaw().catch(() => ({ api: [], subs: [] })).then((c) => {
    if (g === gen) { rawCache = c; rawAt = Date.now(); }
    if (rawPending === p) rawPending = null;
    return rawCache || c;
  });
  rawPending = p;
  rawPendingGen = g;
  return p;
}
async function raw() {
  syncPluginRev();
  if (!rawCache) return refresh();
  if (Date.now() - rawAt >= TTL) refresh();
  return rawCache;
}

/* ---------- usage limits ---------- */
// A provider whose model answered "limit reached" is left out of subagent picks until the limit resets.
const LIMIT_RE = /hit your .{0,30}limit|usage limit|quota|resource.?exhausted|(?:weekly|five.?hour|5.?hour) limit|insufficient (?:balance|credit|funds)/i;   // lasts until it resets
const BUSY_RE = /rate.?limit|too many requests|\(429\)/i;                                              // short-lived
const limited = new Map();               // provider -> until (ms)
function isLimited(provider) {
  const t = limited.get(provider);
  if (!t) return false;
  if (Date.now() < t) return true;
  limited.delete(provider);
  return false;
}
// Called with a failure message; returns true when it was a usage limit (and remembers it).
function noteFailure(provider, message) {
  const m = String(message || '');
  const hard = LIMIT_RE.test(m);
  if (!provider || !(hard || BUSY_RE.test(m))) return false;
  let until = Date.now() + (hard ? 20 : 3) * 60 * 1000;
  const r = /resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(m);
  if (r) {
    let h = Number(r[1]) % 12 + (r[3] && r[3].toLowerCase() === 'pm' ? 12 : 0);
    if (!r[3]) h = Number(r[1]);
    const d = new Date(); d.setHours(h, Number(r[2] || 0), 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    until = Math.min(d.getTime(), Date.now() + 6 * 3600 * 1000);
  }
  limited.set(provider, until);
  return true;
}
const limitedList = () => [...limited.keys()].filter(isLimited);
// Effort levels a model supports (null = the standard five).
async function effortsOf(provider, id) {
  syncPluginRev();
  const k = provider + '/' + id;
  const hit = effortsCache.get(k);
  if (hit && Date.now() - hit.at < EFFORT_TTL) return hit.efforts;
  const c = await raw();
  let efforts = null;
  for (const list of [c.api, c.subs]) {
    const p = (list || []).find((x) => x.id === provider);
    if (!p) continue;
    const m = (p.models || []).find((x) => x.id === id);
    efforts = m && Array.isArray(m.efforts) && m.efforts.length ? m.efforts : null;
    break;
  }
  effortsCache.set(k, { at: Date.now(), efforts });
  if (effortsCache.size > 200) effortsCache.delete(effortsCache.keys().next().value);
  return efforts;
}
const AUTO_PER_PROVIDER = 10;

// [{ key, group, provider, providerName, id, name, level, note, billing, efforts }]
async function roster() {
  const c = await raw();
  if (cache && cacheOf === c) return cache.filter((m) => !isLimited(m.provider));
  const pf = prefs();
  const off = new Set(pf.off);
  const placed = new Map();
  for (const lv of LEVELS) for (const k of pf.tiers[lv]) placed.set(k, lv);
  const manual = placed.size > 0;
  const out = [];
  for (const [group, list] of [['subs', c.subs], ['api', c.api]]) {
    for (const p of list || []) {
      if (p.plugin && !manual) continue;
      let n = 0;
      for (const m of p.models || []) {
        const key = p.id + '/' + m.id;
        if (off.has(key)) continue;
        const prof = profile(p.id, m);
        let level;
        if (manual) { level = placed.get(key); if (!level) continue; }
        else { if (prof[2] || n >= AUTO_PER_PROVIDER) continue; level = prof[0]; n++; }
        out.push({
          key, group, provider: p.id, providerName: p.name, id: m.id, name: m.name || m.id, level, note: prof[1],
          billing: group === 'subs' ? 'subscription' : 'API, paid per token',
          efforts: Array.isArray(m.efforts) && m.efforts.length ? m.efforts : null,
        });
      }
    }
  }
  // keep the user's order inside each level
  if (manual) out.sort((a, b) => pf.tiers[a.level].indexOf(a.key) - pf.tiers[b.level].indexOf(b.key));
  cache = out; cacheOf = c;
  return out.filter((m) => !isLimited(m.provider));
}
// Every model that is switched on, as one flat list, whatever the subagent tiers say: [{ key, group, provider, providerName, id, name, level }].
// For jobs that need a particular ability (a model that can see pictures), not a team's choice of model.
async function models() {
  const c = await raw();
  if (modelsCache && modelsCacheOf === c) return modelsCache.slice();
  const off = new Set(prefs().off);
  const out = [];
  for (const [group, list] of [['api', c.api], ['subs', c.subs]]) {
    for (const p of list || []) {
      if (p.plugin) continue;
      for (const m of p.models || []) {
        const key = p.id + '/' + m.id;
        if (off.has(key)) continue;
        out.push({ key, group, provider: p.id, providerName: p.name, id: m.id, name: m.name || m.id, level: profile(p.id, m)[0] });
      }
    }
  }
  modelsCache = out; modelsCacheOf = c;
  return out.slice();
}
// Connections changed: the next roster waits for a fresh list (loading starts right away).
function invalidate() {
  cache = null; cacheOf = null; modelsCache = null; modelsCacheOf = null;
  rawCache = null; rawAt = 0; effortsCache.clear();
  gen++;
  lastPluginRev = plugins.revision();
  refresh();
}

const same = (a, b) => a && b && a.provider === b.provider && a.id === b.id;

// Find a roster entry by "provider/id", bare id or display name.
function find(list, ref) {
  const r = String(ref || '').trim().toLowerCase();
  if (!r) return null;
  return list.find((m) => m.key.toLowerCase() === r) || list.find((m) => m.id.toLowerCase() === r) ||
    list.find((m) => m.name.toLowerCase() === r) || list.find((m) => (m.providerName + ' ' + m.name).toLowerCase() === r) || null;
}

// Pick a model for a level, spreading work across providers and models.
// load(m) -> { provider: running agents on m's provider, model: running on m, total: ever started on m in this chat }
function pick(list, level, load) {
  const order = [level, ...(level === 'low' ? ['medium', 'high'] : level === 'medium' ? ['high', 'low'] : ['medium', 'low'])];
  for (const lv of order) {
    const c = list.filter((m) => m.level === lv);
    if (!c.length) continue;
    let best = null, bestScore = Infinity;
    c.forEach((m, i) => {
      const l = load(m);
      const score = l.model * 4 + l.provider * 2 + l.total + i * 0.01;
      if (score < bestScore) { best = m; bestScore = score; }
    });
    return best;
  }
  return null;
}

// Clamp an effort to what a model supports (Codex lists its levels; others take the standard five).
function effortFor(m, want) {
  const e = EFFORTS.includes(want) ? want : 'high';
  const ok = m && Array.isArray(m.efforts) ? m.efforts : null;
  if (!ok || ok.includes(e)) return e;
  for (let i = EFFORTS.indexOf(e); i >= 0; i--) if (ok.includes(EFFORTS[i])) return EFFORTS[i];
  return ok[0] || e;
}

// A subagent runs one step above the effort that was asked for (a preset's, or what the lead or a manager named): thinking that is
// held back costs more in a bad result than the extra time costs. The lift stops at `high`; an effort named above that is kept
// as named, and effortFor() still clamps it to what the model offers.
const LIFT_UP_TO = 'high';
function lift(want) {
  const i = EFFORTS.indexOf(want);
  if (i < 0) return LIFT_UP_TO;
  return i < EFFORTS.indexOf(LIFT_UP_TO) ? EFFORTS[i + 1] : want;
}

// The same for the model: a subagent gets a model of the level above the one asked for (low becomes medium, medium becomes high;
// high stays). What each level holds is the user's choice in Settings > Subagent use. Usage and price are never a reason to
// hold back: they are the user's concern. A model named by key is used as named.
function liftLevel(want) {
  const i = LEVELS.indexOf(want);
  return i < 0 ? 'high' : LEVELS[Math.min(i + 1, LEVELS.length - 1)];
}

const LEVEL_NAME = { high: 'High intelligence', medium: 'Medium intelligence', low: 'Low intelligence' };
// The model list shown to an agent that can delegate. load(m) as in pick().
function rosterText(list, self, load) {
  if (!list.length) return '';
  const blocks = [];
  for (const lv of ['high', 'medium', 'low']) {
    const c = list.filter((m) => m.level === lv);
    if (!c.length) continue;
    blocks.push(LEVEL_NAME[lv] + ' (level "' + lv + '"):\n' + c.map((m) => {
      const l = load ? load(m) : null;
      return '- ' + m.key + ' (' + m.providerName + ' ' + m.name + '): ' + m.note +
        (same(m, self) ? ' [your own model]' : '') + (l && l.model ? ' [' + l.model + ' running]' : '');
    }).join('\n'));
  }
  const notes = prefs().notes.trim();
  const out = limitedList().map((p) => NAMES[p] || p);
  if (out.length) blocks.push('At their usage limit right now, so not available: ' + out.join(', ') + '.');
  return 'Subagent models by intelligence level (models in one level still differ in strength and skills; choose between them, and take the stronger one when in doubt):\n' + blocks.join('\n') +
    (notes ? '\n\nThe user\'s instructions for using these models (they take priority):\n' + notes : '');
}

module.exports = { get, roster, models, invalidate, revision: () => gen, noteFailure, isLimited, find, pick, effortFor, lift, liftLevel, effortsOf, rosterText, prefs, setPrefs, NAMES, LEVELS, EFFORTS };
