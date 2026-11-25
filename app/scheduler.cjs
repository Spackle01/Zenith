'use strict';

const rust = require('./rust-bridge.cjs');
const DEFAULTS = { global: 16, api: 6, subs: 2 }, PROBE_MAX = { api: 8, subs: 4 };
const LIMIT_RE = /rate.?limit|too many requests|\(429\)|429|overload|capacity|usage limit|quota/i;
let instSeq = 0;

function createScheduler(opts = {}) {
  const schedulerId = `sched-${++instSeq}`, base = { ...DEFAULTS, ...(opts.caps || {}) }, probe = { ...PROBE_MAX, ...(opts.probe || {}) };
  const clock = typeof opts.now === 'function' ? opts.now : Date.now, log = typeof opts.log === 'function' ? opts.log : null, waiters = new Map();
  rust.callSync('codex.scheduler.init', {
    schedulerId, globalCap: Number(base.global) || DEFAULTS.global, apiCap: Number(base.api) || DEFAULTS.api,
    subsCap: Number(base.subs) || DEFAULTS.subs, probeApi: Number(probe.api) || PROBE_MAX.api, probeSubs: Number(probe.subs) || PROBE_MAX.subs,
  });

  function makeRelease(provider, waited) {
    let done = false;
    const release = () => { if (!done) { done = true; const res = rust.callSync('codex.scheduler.release', { schedulerId, provider, nowMs: clock() }); grantList(res && res.granted); } };
    release.waited = waited;
    return release;
  }

  function grantList(granted) {
    if (!Array.isArray(granted)) return;
    for (const [id, waited] of granted) { const w = waiters.get(id); if (w) { waiters.delete(id); w.resolve(makeRelease(w.provider, waited)); } }
  }

  function acquire(provider, group, priority, signal) {
    provider = String(provider || 'unknown');
    if (signal && signal.aborted) return Promise.reject(Object.assign(new Error('Stopped.'), { aborted: true }));
    return new Promise((resolve, reject) => {
      const res = rust.callSync('codex.scheduler.enqueue', { schedulerId, provider, group: group === 'subs' ? 'subs' : 'api', priority: Number(priority) || 0, nowMs: clock() });
      const ticketId = res.ticketId, immediate = (res.granted || []).find(([id]) => id === ticketId);
      if (immediate) return resolve(makeRelease(provider, immediate[1]));
      const stop = () => { waiters.delete(ticketId); rust.callSync('codex.scheduler.cancel', { schedulerId, ticketId }); reject(Object.assign(new Error('Stopped.'), { aborted: true })); };
      if (signal) signal.addEventListener('abort', stop, { once: true });
      waiters.set(ticketId, { provider, resolve: (rel) => { if (signal) signal.removeEventListener('abort', stop); resolve(rel); }, reject });
      grantList(res.granted);
    });
  }

  function stats() {
    const s = rust.callSync('codex.scheduler.stats', { schedulerId });
    return { active: s.active, queued: s.queued, peak: s.peak, waited: { requests: s.requests, ms: s.waited_ms, max: s.max_wait_ms, slow: s.slow_waits }, providers: s.providers || [] };
  }

  function note(provider, result) {
    provider = String(provider || 'unknown');
    const prevCap = (stats().providers.find((p) => p.provider === provider) || {}).cap ?? (Number(base[result && result.group === 'subs' ? 'subs' : 'api']) || DEFAULTS.api);
    const res = rust.callSync('codex.scheduler.note', {
      schedulerId, provider, ...(result && result.group ? { group: result.group === 'subs' ? 'subs' : 'api' } : {}),
      limited: Boolean(result && (result.limited || (result.status && LIMIT_RE.test(String(result.status))))), ok: Boolean(result && result.ok),
      sentAtMs: Number(result && result.at) || 0, nowMs: clock(),
    });
    if (res && res.event && log) log(res.event, { provider, ...(res.event === 'limit' ? { from: prevCap } : {}), to: res.cap, queued: res.queued });
    grantList(res.granted);
    return res.cap;
  }

  function reset() { rust.callSync('codex.scheduler.reset', { schedulerId }); for (const [, w] of waiters) w.reject(Object.assign(new Error('Stopped.'), { aborted: true })); waiters.clear(); }
  return { acquire, note, stats, reset, caps: () => ({ ...base }) };
}

module.exports = { createScheduler, DEFAULTS, PROBE_MAX };
