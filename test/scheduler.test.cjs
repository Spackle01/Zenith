'use strict';

// Unit tests for the request scheduler: npm test runs this file first, with plain Node.

const test = require('node:test');
const assert = require('node:assert');
const { createScheduler, DEFAULTS } = require('../app/scheduler.cjs');

const tick = () => new Promise((r) => setTimeout(r, 0));

test('a provider never has more requests in flight than its cap', async () => {
  const s = createScheduler({ caps: { api: 2, subs: 1, global: 10 } });
  const s1 = createScheduler({ caps: { api: 2, global: 10 } });
  const a = await s1.acquire('p1', 'api', 0);
  const b = await s1.acquire('p1', 'api', 0);
  let third = false;
  const c = s1.acquire('p1', 'api', 0).then((r) => { third = true; return r; });
  await tick();
  assert.strictEqual(third, false, 'the third request waits');
  assert.strictEqual(s1.stats().queued, 1);
  a();
  await tick();
  assert.strictEqual(third, true, 'it starts as soon as a slot frees');
  b(); (await c)();
  assert.strictEqual(s1.stats().active, 0);
  s.reset();
});

test('providers are limited one by one, the global cap over all of them', async () => {
  const s = createScheduler({ caps: { api: 2, global: 3 } });
  const held = [];
  for (let i = 0; i < 2; i++) held.push(await s.acquire('p1', 'api', 0));
  held.push(await s.acquire('p2', 'api', 0));
  let next = false;
  const p = s.acquire('p2', 'api', 0).then((r) => { next = true; return r; });
  await tick();
  assert.strictEqual(next, false, 'the global cap is reached even though p2 has room');
  held[0]();
  await tick();
  assert.strictEqual(next, true);
  held.forEach((r) => r());
  (await p)();
  assert.strictEqual(s.stats().active, 0);
});

test('when more work is waiting than fits, the agent others depend on goes first', async () => {
  const s = createScheduler({ caps: { api: 1, global: 1 } });
  const first = await s.acquire('p1', 'api', 0);
  const order = [];
  const low = s.acquire('p1', 'api', 1).then((r) => { order.push('low'); return r; });
  const high = s.acquire('p1', 'api', 9).then((r) => { order.push('high'); return r; });
  const mid = s.acquire('p1', 'api', 5).then((r) => { order.push('mid'); return r; });
  await tick();
  assert.deepStrictEqual(order, []);
  first();
  await tick();
  assert.deepStrictEqual(order, ['high']);
  (await high)();
  await tick();
  assert.deepStrictEqual(order, ['high', 'mid']);
  (await mid)();
  (await low)();
  assert.deepStrictEqual(order, ['high', 'mid', 'low']);
});

test('a request aborted while it waits never starts', async () => {
  const s = createScheduler({ caps: { api: 1, global: 1 } });
  const held = await s.acquire('p1', 'api', 0);
  const ctl = new AbortController();
  const waiting = s.acquire('p1', 'api', 0, ctl.signal);
  ctl.abort();
  await assert.rejects(waiting, (e) => e.aborted === true);
  assert.strictEqual(s.stats().queued, 0, 'nothing is left in the queue');
  held();
  assert.strictEqual(s.stats().active, 0);
});

test('a limit halves the cap; successes grow it back after the cooldown', async () => {
  const s = createScheduler({ caps: { api: 4, global: 10 } });
  const held = [await s.acquire('p1', 'api', 0), await s.acquire('p1', 'api', 0), await s.acquire('p1', 'api', 0)];
  assert.strictEqual(s.stats().providers.find((p) => p.provider === 'p1').cap, 4);
  s.note('p1', { limited: true });
  assert.strictEqual(s.stats().providers.find((p) => p.provider === 'p1').cap, 2, 'halved');
  // Three are still in flight: the fourth waits until they are back under the new cap.
  let fourth = false;
  const p = s.acquire('p1', 'api', 0).then((r) => { fourth = true; return r; });
  await tick();
  assert.strictEqual(fourth, false);
  held[0]();
  await tick();
  assert.strictEqual(fourth, false, 'still three in flight against a cap of two');
  held[1]();
  await tick();
  assert.strictEqual(fourth, true, 'it starts as soon as the provider is back under its new cap');
  (await p)();
  held[2]();
  assert.strictEqual(s.stats().active, 0);
});

test('the defaults keep a whole team under a provider that does not like many streams', () => {
  assert.ok(DEFAULTS.api >= 2 && DEFAULTS.api <= 6);
  assert.ok(DEFAULTS.subs <= DEFAULTS.api, 'CLI agents are heavier');
  assert.ok(DEFAULTS.global > DEFAULTS.api);
});

test('reset drops waiting work instead of leaking slots', async () => {
  const s = createScheduler({ caps: { api: 1, global: 1 } });
  await s.acquire('p1', 'api', 0);
  const waiting = s.acquire('p1', 'api', 0);
  s.reset();
  await assert.rejects(waiting, (e) => e.aborted === true);
  assert.strictEqual(s.stats().active, 0);
  assert.strictEqual(s.stats().queued, 0);
});

// ---- adaptive caps (the clock is the test's own, so seconds cost nothing) ----
const clockAt = (start = 1000000) => { let t = start; const f = () => t; f.add = (ms) => { t += ms; }; return f; };
const capOf = (s, p) => s.stats().providers.find((x) => x.provider === p).cap;

test('a provider that keeps up while work waits behind its cap is probed upward, one slot at a time, up to the probe limit', async () => {
  const c = clockAt();
  const s = createScheduler({ caps: { api: 2, global: 40 }, probe: { api: 4 }, now: c });
  const held = [await s.acquire('p1', 'api', 0), await s.acquire('p1', 'api', 0)];
  const queued = [s.acquire('p1', 'api', 0), s.acquire('p1', 'api', 0), s.acquire('p1', 'api', 0)];
  await tick();
  assert.strictEqual(s.stats().queued, 3, 'three wait behind the cap of two');
  // The first answer that comes while work waits behind a full cap opens one more slot ...
  s.note('p1', { ok: true });
  assert.strictEqual(capOf(s, 'p1'), 3, 'one more slot');
  // ... and the next one waits for its interval.
  s.note('p1', { ok: true });
  assert.strictEqual(capOf(s, 'p1'), 3, 'not again at once');
  await tick();
  assert.strictEqual(s.stats().queued, 2, 'the waiting request took it at once');
  c.add(9000); s.note('p1', { ok: true });
  assert.strictEqual(capOf(s, 'p1'), 4);
  c.add(9000); s.note('p1', { ok: true });
  assert.strictEqual(capOf(s, 'p1'), 4, 'the probe limit is the top');
  held.forEach((r) => r());
  for (const p of queued) (await p)();
  assert.strictEqual(s.stats().active, 0);
});

test('without work waiting there is nothing to probe: the cap stays where it began', async () => {
  const c = clockAt();
  const s = createScheduler({ caps: { api: 2, global: 40 }, probe: { api: 6 }, now: c });
  const a = await s.acquire('p1', 'api', 0), b = await s.acquire('p1', 'api', 0);
  for (let i = 0; i < 5; i++) { c.add(20000); s.note('p1', { ok: true }); }
  assert.strictEqual(capOf(s, 'p1'), 2, 'both slots busy but nobody waits');
  a(); b();
});

test('a limit is remembered: the probing stops one under the cap it happened at, and the cap grows back to that', async () => {
  const c = clockAt();
  const s = createScheduler({ caps: { api: 4, global: 40 }, probe: { api: 8 }, now: c });
  const held = [];
  for (let i = 0; i < 4; i++) held.push(await s.acquire('p1', 'api', 0));
  s.note('p1', { limited: true });
  assert.strictEqual(capOf(s, 'p1'), 2, 'halved');
  held.forEach((r) => r());
  // After the cooldown the cap grows back, one slot per interval, to one under where the limit was (3), and no further.
  for (let i = 0; i < 4; i++) { c.add(20000); s.note('p1', { ok: true }); }
  assert.strictEqual(capOf(s, 'p1'), 3, 'one under the cap that was too much');
  // Even with work waiting: the limit is still remembered.
  const hold2 = [await s.acquire('p1', 'api', 0), await s.acquire('p1', 'api', 0), await s.acquire('p1', 'api', 0)];
  const more = s.acquire('p1', 'api', 0);
  await tick();
  c.add(20000); s.note('p1', { ok: true });
  assert.strictEqual(capOf(s, 'p1'), 3, 'no probing while the limit is remembered');
  // Later it is forgotten, and probing starts again.
  c.add(10 * 60000); s.note('p1', { ok: true });
  assert.strictEqual(capOf(s, 'p1'), 4, 'probing again after the limit was forgotten');
  await tick();
  hold2.forEach((r) => r());
  (await more)();
});

test('refusals that arrive together are one limit: the cap is halved once, not once for each', async () => {
  const c = clockAt();
  const s = createScheduler({ caps: { api: 8, global: 40 }, now: c });
  const held = [];
  for (let i = 0; i < 8; i++) held.push(await s.acquire('p1', 'api', 0));
  for (let i = 0; i < 8; i++) s.note('p1', { limited: true });
  assert.strictEqual(capOf(s, 'p1'), 4, 'eight refusals in one burst: 8 -> 4');
  c.add(3000);
  s.note('p1', { limited: true });
  assert.strictEqual(capOf(s, 'p1'), 2, 'a later refusal is a new event');
  held.forEach((r) => r());
});

test('how long a request waited for its slot is handed back and counted', async () => {
  const c = clockAt();
  const s = createScheduler({ caps: { api: 1, global: 40 }, now: c });
  const first = await s.acquire('p1', 'api', 0);
  assert.strictEqual(first.waited, 0);
  const second = s.acquire('p1', 'api', 0);
  c.add(2500);
  first();
  const got = await second;
  assert.strictEqual(got.waited, 2500);
  const w = s.stats().waited;
  assert.strictEqual(w.requests, 2);
  assert.strictEqual(w.slow, 1, 'one of the two waited over a second');
  assert.strictEqual(w.max, 2500);
  got();
});

test('the starting numbers: six streams to a provider, sixteen overall, and room to probe past them', () => {
  assert.strictEqual(DEFAULTS.api, 6);
  assert.strictEqual(DEFAULTS.global, 16);
  const { PROBE_MAX } = require('../app/scheduler.cjs');
  assert.ok(PROBE_MAX.api > DEFAULTS.api && PROBE_MAX.subs > DEFAULTS.subs);
});

test('a request sent before the cap was halved says nothing about the new cap; one sent after it is a new event', async () => {
  const c = clockAt();
  const logged = [];
  const s = createScheduler({ caps: { api: 8, global: 40 }, now: c, log: (type, data) => logged.push([type, data]) });
  const held = [];
  for (let i = 0; i < 8; i++) held.push(await s.acquire('p1', 'api', 0));
  const sentEarly = c();
  c.add(10000);
  s.note('p1', { limited: true, at: sentEarly });
  assert.strictEqual(capOf(s, 'p1'), 4, 'halved');
  c.add(10000);
  s.note('p1', { limited: true, at: sentEarly });
  s.note('p1', { limited: true, at: sentEarly + 5000 });
  assert.strictEqual(capOf(s, 'p1'), 4, 'refused later, but asked before the halving: the same event, however late the answer comes');
  const sentLater = c();
  c.add(2000);
  s.note('p1', { limited: true, at: sentLater });
  assert.strictEqual(capOf(s, 'p1'), 2, 'asked under the new cap and refused: a new event');
  assert.deepStrictEqual(logged.map((l) => l[0]), ['limit', 'limit']);
  assert.strictEqual(logged[0][1].from, 8);
  assert.strictEqual(logged[0][1].to, 4);
  held.forEach((r) => r());
});

test('what is remembered as too much never goes below half of where the provider started', async () => {
  const c = clockAt();
  const s = createScheduler({ caps: { api: 8, global: 40 }, now: c });
  const held = [];
  for (let i = 0; i < 8; i++) held.push(await s.acquire('p1', 'api', 0));
  // Limit after limit under ever smaller caps: 8 -> 4 -> 2 -> 1.
  for (let i = 0; i < 3; i++) { c.add(3000); s.note('p1', { limited: true, at: c() - 1 }); }
  assert.strictEqual(capOf(s, 'p1'), 1);
  held.forEach((r) => r());
  // After the cooldown the provider grows back, to 4 and not only to 1.
  for (let i = 0; i < 12; i++) { c.add(40000); s.note('p1', { ok: true }); }
  assert.strictEqual(capOf(s, 'p1'), 4, 'half of the start');
});

test('probing logs each step it takes', async () => {
  const c = clockAt();
  const logged = [];
  const s = createScheduler({ caps: { api: 1, global: 40 }, probe: { api: 3 }, now: c, log: (type, data) => logged.push([type, data]) });
  const a = await s.acquire('p1', 'api', 0);
  const w = s.acquire('p1', 'api', 0);
  await tick();
  s.note('p1', { ok: true });
  assert.deepStrictEqual(logged.map((l) => [l[0], l[1].to]), [['probe', 2]]);
  a(); (await w)();
});
