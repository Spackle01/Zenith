'use strict';
const { app, net } = require('electron');
const fs = require('node:fs'), path = require('node:path'), providers = require('./providers.cjs'), rust = require('./rust-bridge.cjs');
const BASE = 'https://api.typesafe.ai/v1';
const MAX_STATE = 120000, prefsFile = () => path.join(app.getPath('userData'), 'decision.json'), clean = (p) => rust.callSync('swarm.decision.clean_prefs', { raw: p || null });
let cache = null, customTransport = null;
function setTransport(fn) { customTransport = typeof fn === 'function' ? fn : null; }
function prefs() {
  if (cache) return cache;
  try { cache = clean(JSON.parse(fs.readFileSync(prefsFile(), 'utf8'))); } catch (e) { cache = clean(null); }
  return cache;
}
function setPrefs(p) {
  const c = clean({ ...prefs(), ...(p || {}) });
  fs.mkdirSync(path.dirname(prefsFile()), { recursive: true }); fs.writeFileSync(prefsFile() + '.tmp', JSON.stringify(c, null, 2)); fs.renameSync(prefsFile() + '.tmp', prefsFile()); cache = c;
  return c;
}
const target = () => providers.decisionTarget('typesafe');
const available = () => prefs().enabled && (Boolean(customTransport) || Boolean(process.env.ZENITH_JEV_URL) || providers.hasKey('typesafe'));
const status = () => ({ ...prefs(), connected: providers.hasKey('typesafe') });
async function ask(input, opts = {}) {
  if (!prefs().enabled && !opts.force) return { ok: false, error: 'Decision model is disabled.' };
  const t = target();
  const overrideUrl = process.env.ZENITH_JEV_URL || '';
  if (!customTransport && !t && !overrideUrl) return { ok: false, error: 'No decision model is connected.' };
  if (!input || typeof input !== 'object') return { ok: false, error: 'Nothing to decide.' };
  const state = typeof input.state === 'string' ? input.state : JSON.stringify(input.state || '');
  if (!state.trim()) return { ok: false, error: 'Nothing to decide.' };
  const questions = rust.callSync('swarm.decision.questions_of', { list: input.questions || null });
  if (!questions) return { ok: false, error: 'The questions are not valid.' };
  const model = clean({ model: input.model }).model !== 'jev-latest' || input.model === 'jev-latest' ? String(input.model || prefs().model) : prefs().model, started = Date.now();
  const timeoutMs = Math.max(1000, Number(opts && opts.timeoutMs) || 25000);
  if (customTransport) {
    try {
      const body = await customTransport({ model, state: state.slice(0, MAX_STATE), questions }, opts);
      if (!body || !body.answers || typeof body.answers !== 'object') return { ok: false, error: 'No answers came back.' };
      return { ok: true, answers: body.answers, model: body.model || model, usage: body.usage || null, ms: Date.now() - started };
    } catch (e) { return { ok: false, error: (e && e.message) || 'The decision model did not answer.' }; }
  }
  const endpoint = overrideUrl || (t && t.url) || BASE + '/systemone';
  const apiKey = (t && t.key) || process.env.ZENITH_JEV_KEY || 'test-key';
  let res;
  try {
    res = await net.fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, state: state.slice(0, MAX_STATE), questions }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) { return { ok: false, error: 'The decision model did not answer.' }; }
  if (res.status === 401 || res.status === 403) return { ok: false, error: 'The TypeSafe key was rejected.' };
  if (res.status === 429) return { ok: false, error: 'The decision model is rate limited.' };
  let body = null;
  try { body = await res.json(); } catch (e) {}
  if (!res.ok) return { ok: false, error: (body && body.error && body.error.message) || 'The decision model failed.' };
  if (!body || !body.answers || typeof body.answers !== 'object') return { ok: false, error: 'No answers came back.' };
  return { ok: true, answers: body.answers, model: body.model || model, usage: body.usage || null, ms: Date.now() - started };
}
function test() {
  return ask({
    state: 'I was charged twice for the same order and I want my money back.',
    questions: [{ name: 'is_refund', type: 'noul', instructions: 'Is the customer asking for a refund?' }],
  });
}
module.exports = { available, status, setPrefs, ask, test, prefs, setTransport };
