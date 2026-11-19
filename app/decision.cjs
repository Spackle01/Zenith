'use strict';

// A decision model (TypeSafe Jev): typed questions in, typed answers with probabilities out.
// It writes no text; it answers Choice, Score and Noul questions about one state in a single call,
// all in parallel, in roughly 0.1-0.5 s. Keys live in providers.cjs (OS keychain), never here.
//   POST https://api.typesafe.ai/v1/systemone   { model, state, questions }
//   -> { model, answers: { name: { type, choice|score|noul, probabilities, confidence } }, usage }
// Docs: https://docs.typesafe.ai/api/system-one

const { app, net } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const providers = require('./providers.cjs');

const BASE = 'https://api.typesafe.ai/v1';
const TYPES = new Set(['choice', 'score', 'noul']);
const MAX_Q = 32, MAX_STATE = 120000, MAX_TEXT = 4000;

const prefsFile = () => path.join(app.getPath('userData'), 'decision.json');
function clean(p) {
  return { enabled: Boolean(p && p.enabled), model: p && typeof p.model === 'string' && /^[\w.:-]{1,60}$/.test(p.model) ? p.model : 'jev-latest' };
}
let cache = null;
function prefs() {
  if (cache) return cache;
  try { cache = clean(JSON.parse(fs.readFileSync(prefsFile(), 'utf8'))); } catch (e) { cache = clean(null); }
  return cache;
}
function setPrefs(p) {
  const c = clean({ ...prefs(), ...(p || {}) });
  fs.mkdirSync(path.dirname(prefsFile()), { recursive: true });
  fs.writeFileSync(prefsFile() + '.tmp', JSON.stringify(c, null, 2));
  fs.renameSync(prefsFile() + '.tmp', prefsFile());
  cache = c;
  return c;
}

const target = () => providers.decisionTarget('typesafe');
// Agents may call decision_ask only when the user connected the provider and switched it on.
function available() { return prefs().enabled && providers.hasKey('typesafe'); }
function status() { return { ...prefs(), connected: providers.hasKey('typesafe') }; }

// { state, questions } -> { ok, answers, model, usage, ms } | { ok: false, error }
// The API's field names are fixed: a Choice and a Noul carry `criteria` (option descriptions, or what
// yes and no mean), a Score carries `criteria` as the ordered levels. Callers may pass plain `options`.
function descriptions(v) {
  const out = {};
  if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, d] of Object.entries(v)) {
    if (typeof d === 'string' && d.trim()) out[k] = d.trim().slice(0, 400);
  }
  return out;
}
function questionsOf(list) {
  if (!Array.isArray(list) || !list.length || list.length > MAX_Q) return null;
  const out = {};
  for (const q of list) {
    if (!q || typeof q !== 'object') return null;
    const name = String(q.name || '').trim();
    const type = String(q.type || '').toLowerCase();
    const instructions = String(q.instructions || '').trim();
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(name) || !TYPES.has(type) || !instructions) return null;
    const entry = { type, instructions: instructions.slice(0, MAX_TEXT) };
    if (type === 'choice') {
      const options = Array.isArray(q.options) ? [...new Set(q.options.map((o) => String(o || '').trim()).filter(Boolean))] : [];
      if (options.length < 2 || options.length > 255) return null;
      const desc = descriptions(q.descriptions);
      entry.criteria = Object.fromEntries(options.map((o) => [o.slice(0, 120), desc[o] || null]));
    } else if (type === 'score') {
      const levels = Array.isArray(q.levels) ? q.levels.map((l) => String(l || '').trim()).filter(Boolean) : [];
      if (levels.length < 2 || levels.length > 10) return null;
      entry.criteria = levels.map((l) => l.slice(0, 200));
    } else {
      const desc = descriptions(q.criteria);
      if (desc.true || desc.false) entry.criteria = { ...(desc.true ? { true: desc.true } : {}), ...(desc.false ? { false: desc.false } : {}) };
    }
    out[name] = entry;
  }
  return out;
}

async function ask(input) {
  const t = target();
  if (!t) return { ok: false, error: 'No decision model is connected.' };
  if (!input || typeof input !== 'object') return { ok: false, error: 'Nothing to decide.' };
  const state = typeof input.state === 'string' ? input.state : JSON.stringify(input.state || '');
  if (!state.trim()) return { ok: false, error: 'Nothing to decide.' };
  const questions = questionsOf(input.questions);
  if (!questions) return { ok: false, error: 'The questions are not valid.' };
  const model = input.model && /^[\w.:-]{1,60}$/.test(input.model) ? input.model : prefs().model;
  const started = Date.now();
  let res;
  try {
    res = await net.fetch(t.url || BASE + '/systemone', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + t.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, state: state.slice(0, MAX_STATE), questions }),
      signal: AbortSignal.timeout(25000),
    });
  } catch (e) {
    return { ok: false, error: 'The decision model did not answer.' };
  }
  if (res.status === 401 || res.status === 403) return { ok: false, error: 'The TypeSafe key was rejected.' };
  if (res.status === 429) return { ok: false, error: 'The decision model is rate limited.' };
  let body = null;
  try { body = await res.json(); } catch (e) {}
  if (!res.ok) return { ok: false, error: (body && body.error && body.error.message) || 'The decision model failed.' };
  if (!body || !body.answers || typeof body.answers !== 'object') return { ok: false, error: 'No answers came back.' };
  return { ok: true, answers: body.answers, model: body.model || model, usage: body.usage || null, ms: Date.now() - started };
}

// One cheap call the settings pane makes to prove the key works end to end.
function test() {
  return ask({
    state: 'I was charged twice for the same order and I want my money back.',
    questions: [{ name: 'is_refund', type: 'noul', instructions: 'Is the customer asking for a refund?' }],
  });
}

module.exports = { available, status, setPrefs, ask, test, prefs };
