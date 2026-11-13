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
