'use strict';

// Admission control for model requests.
//
// A team of agents does not make the provider faster: every agent that is "at work" is a stream open
// against the same key, and past a handful the provider starts answering 429 or cutting off. A swarm
// that ignores that does not run in parallel, it runs in a traffic jam: agents fail over to other
// models, retries multiply, and the lead waits minutes for work that never started.
//
// So requests are let through one by one, under three limits:
//   - per provider: how many streams at once a provider takes before it complains (api 4, CLI 2);
//   - overall: how many streams the app holds at once (10);
//   - priority: when more work is waiting than fits, the agent others are waiting on goes first.
//
// A provider that answers "limit" or 429 has its cap halved for half a minute, then grows back one
// slot every few seconds while requests succeed. That is AIMD, the same shape TCP uses, and it costs
// nothing: it only touches how many requests go out at once, never what an agent does.
//
// The slot is per *request*, not per agent. An agent that is waiting for a worker, or thinking
// between two steps, holds nothing, so waiting can never block the thing it waits for.

const DEFAULTS = { global: 10, api: 4, subs: 2 };
const COOLDOWN_MS = Number(process.env.ZENITH_COOLDOWN_MS) || 30000;   // a limited provider stays low this long
const GROW_MS = Number(process.env.ZENITH_GROW_MS) || 8000;            // then one slot back per interval
const LIMIT_RE = /rate.?limit|too many requests|\(429\)|429|overload|capacity|usage limit|quota/i;

function createScheduler(opts = {}) {
  const base = { ...DEFAULTS, ...(opts.caps || {}) };
  const caps = new Map();        // provider -> cap right now
  const baseOf = new Map();      // provider -> cap it may grow back to
  const active = new Map();      // provider -> requests in flight
  const lowUntil = new Map();    // provider -> no growth before this
  const grownAt = new Map();     // provider -> last growth
  let queue = [];
  let total = 0;
  let seq = 0;
  let peak = 0;

  const capFor = (provider, group) => {
    if (!baseOf.has(provider)) {
      const n = Number(base[group === 'subs' ? 'subs' : 'api']) || DEFAULTS.api;
      baseOf.set(provider, n);
      if (!caps.has(provider)) caps.set(provider, n);
      else if (caps.get(provider) > n) caps.set(provider, n);
    }
    return caps.get(provider);
  };
  const makeRelease = (provider) => {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      active.set(provider, Math.max(0, (active.get(provider) || 1) - 1));
      total = Math.max(0, total - 1);
      pump();
    };
  };

  function pump() {
    while (queue.length && total < base.global) {
      let best = -1;
      for (let i = 0; i < queue.length; i++) {
        const w = queue[i];
        if ((active.get(w.provider) || 0) >= capFor(w.provider, w.group)) continue;
        if (best < 0 || w.priority > queue[best].priority || (w.priority === queue[best].priority && w.seq < queue[best].seq)) best = i;
      }
      if (best < 0) return;
      const w = queue.splice(best, 1)[0];
      active.set(w.provider, (active.get(w.provider) || 0) + 1);
      total++;
      if (total > peak) peak = total;
      w.resolve(makeRelease(w.provider));
    }
  }

  // Wait for a slot. Resolves to a function that gives the slot back; rejects if the caller is aborted
  // while waiting (which also takes it out of the queue, so it is never granted afterwards).
  function acquire(provider, group, priority, signal) {
    provider = String(provider || 'unknown');
    if (signal && signal.aborted) return Promise.reject(Object.assign(new Error('Stopped.'), { aborted: true }));
    return new Promise((resolve, reject) => {
      const w = { provider, group, priority: Number(priority) || 0, seq: ++seq, resolve, reject, granted: false };
      const stop = () => {
        const i = queue.indexOf(w);
        if (i >= 0) queue.splice(i, 1);
        reject(Object.assign(new Error('Stopped.'), { aborted: true }));
      };
      if (signal) signal.addEventListener('abort', stop, { once: true });
      const grant = w.resolve;
      w.resolve = (release) => {
        if (signal) signal.removeEventListener('abort', stop);
        grant(release);
      };
      queue.push(w);
      pump();
    });
  }

  // What a request came back with. A limit halves the provider's cap; a success grows it back, slowly,
  // once the cooldown is over.
  function note(provider, result) {
    provider = String(provider || 'unknown');
    const isLimited = Boolean(result && (result.limited || (result.status && LIMIT_RE.test(String(result.status)))));
    if (result && result.group) capFor(provider, result.group);
    if (isLimited) {
      const cap = caps.has(provider) ? caps.get(provider) : (Number(base.api) || DEFAULTS.api);
      const next = Math.max(1, Math.floor(cap / 2));
      caps.set(provider, next);
      lowUntil.set(provider, Date.now() + COOLDOWN_MS);
      grownAt.set(provider, Date.now());
      return next;
    }
    if (!caps.has(provider)) return Number(base.api) || DEFAULTS.api;
    const cap = caps.get(provider);
    const top = baseOf.get(provider) || cap;
    if (!result || !result.ok) return cap;
    const now = Date.now();
    if (cap >= top || now < (lowUntil.get(provider) || 0)) return cap;
    const last = grownAt.get(provider) || 0;
    if (now - last < GROW_MS) return cap;
    caps.set(provider, cap + 1);
    grownAt.set(provider, now);
    pump();
    return cap + 1;
  }

  const stats = () => ({
    active: total, queued: queue.length, peak,
    providers: [...new Set([...caps.keys(), ...active.keys()])].map((p) => ({ provider: p, cap: caps.get(p) || 0, at: active.get(p) || 0 })),
  });

  // Test and turn hooks: forget every slot and waiter (a stopped turn does not leak permits).
  function reset() {
    for (const w of queue.splice(0)) w.reject(Object.assign(new Error('Stopped.'), { aborted: true }));
    active.clear(); caps.clear(); baseOf.clear(); lowUntil.clear(); grownAt.clear(); total = 0; peak = 0;
  }

  return { acquire, note, stats, reset, caps: () => ({ ...base }) };
}

module.exports = { createScheduler, DEFAULTS };
