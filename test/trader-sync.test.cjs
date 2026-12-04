'use strict';
// Trader desk: state and broker sync between the runner, the paper account and the UI (bugs found 2026-12-02).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const paper = require('../app/studios/trader/desk/paper.cjs');
const { createMarket } = require('../app/studios/trader/desk/market.cjs');
const { createCalendar } = require('../app/studios/trader/desk/calendar.cjs');
const { createState } = require('../app/studios/trader/desk/state.cjs');
const { createRunner } = require('../app/studios/trader/desk/runner.cjs');
const harness = require('../app/studios/trader/harness.cjs');
const meta = require('../app/studios/trader/meta-agent.cjs');

// Wed 2026-11-25 15:00Z = 16:00 Berlin = 10:00 New York (market open). Sat 2026-11-28: market closed.
const OPEN_T = Date.parse('2026-11-25T15:00:00Z');
const CLOSED_T = Date.parse('2026-11-28T15:00:00Z');
const noWait = () => Promise.resolve();
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 2)); };

// A small Alpaca paper API: market orders fill at once at `price`; bracket legs stay working.
function fakeAlpaca({ price = 600 } = {}) {
  let n = 0;
  const orders = new Map(), calls = [];
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const out = (o) => ({ ...o, legs: o.legs ? o.legs.map((x) => ({ ...orders.get(x) })) : null });
  async function api({ method, path: p, body }) {
    calls.push({ method, path: p, body });
    if (method === 'GET' && p === '/v2/account') return { ok: true, body: { equity: '100000', buying_power: '200000', non_marginable_buying_power: '100000' } };
    if (method === 'POST' && p === '/v2/orders') {
      const o = { id: id(), client_order_id: body.client_order_id, symbol: body.symbol, side: body.side, type: body.type, qty: body.qty, status: 'filled', filled_qty: body.qty, filled_avg_price: String(price) };
      if (body.order_class === 'bracket') {
        const opp = body.side === 'buy' ? 'sell' : 'buy';
        const tp = { id: id(), symbol: body.symbol, side: opp, type: 'limit', qty: body.qty, limit_price: String(body.take_profit.limit_price), status: 'new', filled_qty: '0', filled_avg_price: null };
        const sl = { id: id(), symbol: body.symbol, side: opp, type: 'stop', qty: body.qty, stop_price: String(body.stop_loss.stop_price), status: 'new', filled_qty: '0', filled_avg_price: null };
        orders.set(tp.id, tp); orders.set(sl.id, sl);
        o.legs = [tp.id, sl.id];
      }
      orders.set(o.id, o);
      return { ok: true, body: out(o) };
    }
    const m = /^\/v2\/orders\/([0-9a-f-]{36})/.exec(p || ''), o = m && orders.get(m[1]);
    if (!o) return { ok: false, status: 404, error: 'order not found' };
    if (method === 'GET') return { ok: true, body: out(o) };
    if (method === 'PATCH') { if (body.stop_price != null) o.stop_price = String(body.stop_price); if (body.limit_price != null) o.limit_price = String(body.limit_price); return { ok: true, body: out(o) }; }
    if (method === 'DELETE') { if (!['filled', 'canceled'].includes(o.status)) o.status = 'canceled'; return { ok: true, status: 204, body: null }; }
    return { ok: false, status: 405, error: 'not allowed' };
  }
  return { api, calls, posts: () => calls.filter((c) => c.method === 'POST').map((c) => c.body) };
}

function desk(t0, { alpaca = fakeAlpaca(), bars } = {}) {
  let t = t0;
  harness._resetDesk({ now: () => t });
  const source = {
    bars: bars || (async () => ({ ok: false, error: 'no data' })), news: async () => ({ ok: true, news: [] }),
    positions: async () => ({ ok: true, positions: [] }), openOrders: async () => ({ ok: true, orders: [] }),
    marketDays: async ({ start }) => ({ ok: true, days: [{ date: start, open: '09:30', close: '16:00' }] }),
  };
  const parts = {
    market: createMarket({ source, now: () => t }),
    calendar: createCalendar({ now: () => t, fetchJson: async () => ({ data: [] }) }),
    state: createState({ now: () => t }),
    showImage: async () => ({ ok: true }), notify: () => {}, readLog: () => [],
    broker: paper.createPaper({ api: alpaca.api, wait: noWait }),
  };
  harness._setContext(parts);
  const runner = createRunner({ harness, turn: async () => {}, modelFor: () => ({ group: 'api', provider: 'fake', id: 'fake' }), every: () => null, stop: () => {} });
  return { runner, parts, alpaca, at: (ms) => { t = ms; } };
}
const openPos = (x) => ({ id: 'obs_SPY_1', candidate: 'cand_1', instrument: 'SPY', dir: 'long', entry: 600, stop: 598, initialStop: 598, stop0: 598, target: 604, qty: 10, lots: 1, status: 'open', moves: [], opened_at: new Date(OPEN_T).toISOString(), mode: 'observe', ...x });

test('state: a new Berlin day resets the counters but keeps the trades still open', () => {
  let t = Date.parse('2026-11-25T21:00:00Z');
  const st = createState({ now: () => t });
  st.observe(openPos());
  st.observe(openPos({ id: 'obs_SPY_0', status: 'closed', exit: 601, closed_at: new Date(t).toISOString() }));
  st.take('c1', 'r1');
  t = Date.parse('2026-11-26T00:30:00Z'); // 01:30 Berlin, the next day
  const v = st.view();
  assert.equal(v.day, '2026-11-26');
  assert.equal(v.trades, 0);
  assert.deepEqual(v.observed.map((p) => p.id), ['obs_SPY_1'], 'the open trade carried over, the closed one did not');
  assert.equal(st.openObserved().length, 1);
  const one = st.observedById('obs_SPY_1');
  one.stop = 1;
  assert.equal(st.observedById('obs_SPY_1').stop, 598, 'observedById hands out a copy');
});

test('update: a stale copy can neither close a trade twice nor loosen a stop', () => {
  const { runner, parts } = desk(OPEN_T);
  runner._update(openPos());
  const stale = parts.state.observedById('obs_SPY_1');
  runner._update({ ...stale, stop: 599 }, []);
  assert.equal(parts.state.observedById('obs_SPY_1').stop, 599);
  const before = harness.desk().events().length;
  runner._update({ ...stale }, []); // an older copy with stop 598
  assert.equal(parts.state.observedById('obs_SPY_1').stop, 599, 'the tightened stop stays');
  assert.equal(harness.desk().events().length, before, 'nothing changed, so no TradeUpdate');
  runner._update({ ...stale, status: 'closed', exit: 603, exit_reason: 'first close', closed_at: new Date(OPEN_T).toISOString() });
  runner._update({ ...stale, status: 'closed', exit: 597, exit_reason: 'late second close', closed_at: new Date(OPEN_T).toISOString() });
  const p = parts.state.observedById('obs_SPY_1');
  assert.deepEqual([p.status, p.exit_reason, p.exit], ['closed', 'first close', 603]);
  assert.equal(harness.desk().events().filter((e) => e.type === 'TradeUpdate' && e.data.status === 'closed').length, 1);
});

test('paper sync runs after a queued flatten and keeps its exit order (it used to sync the older record over it)', async () => {
  const { runner, parts, alpaca } = desk(OPEN_T);
  runner.setMode('paper');
  runner._update(openPos({ mode: 'paper' }));
  await settle();
  const opened = parts.state.observedById('obs_SPY_1');
  assert.ok(opened.broker && opened.broker.order_id, 'the bracket went in');
  runner._update({ ...opened, status: 'closed', exit: 600, exit_reason: 'test close', closed_at: new Date(OPEN_T).toISOString() });
  await runner._paperSync(); // starts while the flatten is queued
  await settle();
  const p = parts.state.observedById('obs_SPY_1');
  assert.ok(p.broker.exit && p.broker.exit.id, 'the closing order is still on the record');
  assert.equal(p.broker.flat, true);
  assert.equal(alpaca.posts().filter((b) => b.side === 'sell').length, 1, 'sold once');
});

test('a cycle asked for twice at once is built once; a stop during the build leaves no cycle behind', async () => {
  const a = desk(OPEN_T);
  await Promise.all([a.runner.start({ mode: 'observe', runMode: 'start' }), a.runner.sessionNow(), a.runner.sessionNow()]);
  await settle();
  assert.equal(harness.desk().events().filter((e) => e.type === 'PrepStart').length, 1);
  a.runner.stop();

  const b = desk(OPEN_T);
  const started = b.runner.start({ mode: 'observe', runMode: 'start' });
  b.runner.stop();
  await started;
  await settle();
  assert.equal(harness.desk().events().filter((e) => e.type === 'PrepStart').length, 0);
  assert.equal(b.runner.view().cycle, null);
  assert.ok(!b.runner.view().errors.some((e) => /Cannot (set|read) properties/.test(e.text)), 'no crash after stop');
});

test('stop closes every open trade; a hot-reload stop keeps them for the reloaded desk', async () => {
  const a = desk(CLOSED_T);
  await a.runner.start({ mode: 'observe', runMode: 'start' });
  a.runner._update(openPos());
  a.runner.stop({ keepPositions: true });
  assert.equal(a.parts.state.observedById('obs_SPY_1').status, 'open');
  await a.runner.start({ mode: 'observe', runMode: 'start', resume: true });
  a.runner.stop();
  const p = a.parts.state.observedById('obs_SPY_1');
  assert.deepEqual([p.status, p.exit_reason], ['closed', 'desk stopped'], 'an Observe trade closes on Stop too');
});

test('market: concurrent 1m bar requests share one Alpaca call; a failed refresh falls back to bars under a minute old', async () => {
  let t = OPEN_T, calls = 0, fail = false;
  const bar = { t: OPEN_T - 60000, o: 600, h: 601, l: 599, c: 600.5, v: 100 };
  const source = { bars: async () => { calls++; await new Promise((r) => setTimeout(r, 5)); return fail ? { ok: false, error: 'rate-limit' } : { ok: true, bars: [bar] }; } };
  const m = createMarket({ source, now: () => t });
  const [r1, r2, r3] = await Promise.all([m.bars1('SPY', 45, 8000), m.bars1('SPY', 45, 8000), m.bars1('SPY', 45, 8000)]);
  assert.equal(calls, 1);
  assert.ok(r1.ok && r2.ok && r3.ok);
  fail = true; t += 20000;
  const stale = await m.bars1('SPY', 45, 8000);
  assert.deepEqual([stale.ok, stale.stale, stale.bars.length], [true, true, 1]);
  t += 90000;
  assert.equal((await m.bars1('SPY', 45, 8000)).ok, false, 'older than a minute: no fallback');
});

test('harness: every agent with skills can open them; the prompt counts the agents on the roster', () => {
  for (const a of harness.roster.AGENTS) {
    assert.ok(harness.toolsOf(a.id).some((x) => x.name === 'skill_read'), `${a.id} has skill_read`);
    assert.match(harness.promptFor(a.id), new RegExp(`The desk \\(${harness.roster.AGENTS.length} agents`));
  }
});

test('meta-agent: edits stay inside the Trader Studio and must match exactly once', async () => {
  const s = meta.createToolSession();
  const outside = await s.call('edit_file', { path: 'main.cjs', target: 'x', replacement: 'y' });
  assert.equal(outside.ok, false);
  assert.match(outside.error, /Only Trader Studio files/);
  assert.equal((await s.call('write_file', { path: 'preload.cjs', content: '' })).ok, false);
  const rel = 'studios/trader/skills/zz-sync-test.md';
  const abs = path.join(meta.APP_DIR, rel);
  try {
    assert.equal((await s.call('write_file', { path: rel, content: 'a\nb\na\n' })).ok, true);
    const twice = await s.call('edit_file', { path: rel, target: 'a', replacement: 'c' });
    assert.deepEqual([twice.ok, /occurs 2 times/.test(twice.error)], [false, true]);
    assert.equal((await s.call('edit_file', { path: rel, target: 'b', replacement: '$&$&' })).ok, true);
    assert.equal(fs.readFileSync(abs, 'utf8'), 'a\n$&$&\na\n', 'the replacement is literal text');
  } finally {
    s.rollbackAll();
  }
  assert.equal(fs.existsSync(abs), false, 'rollback removed the new file');
});

test('JEV exitGuard maps managePosition to close / tighten / hold, and gate returns summary + md', async () => {
  const { createJev } = require('../app/studios/trader/desk/jev.cjs');
  let answers = null;
  const jev = createJev({ ask: async () => ({ ok: true, ms: 5, model: 'm', answers }), connected: () => true });
  const position = { instrument: 'AAPL', dir: 'long', entry: 100, stop: 99, target: 103 };
  const bar = { t: OPEN_T, o: 100, h: 100.2, l: 99.2, c: 99.4 };
  const run = async (action, rev) => {
    answers = { action: { choice: action }, reversal_imminent: { noul: rev } };
    return jev.exitGuard({ position, bar, livePrice: 99.4 });
  };
  const close = await run('cut_loss', 0.8);
  assert.equal(close.action, 'close');
  assert.equal(close.reversalRisk, 0.8);
  assert.equal(close.manageAction, 'cut_loss');
  assert.equal((await run('cut_loss', 0.4)).action, 'tighten');
  assert.equal((await run('trail_stop', 0.1)).action, 'tighten');
  assert.equal((await run('hold', 0.6)).action, 'tighten', 'high reversal risk tightens even on hold');
  assert.equal((await run('hold', 0.2)).action, 'hold');

  answers = { take_trade: { noul: 0.8 } };
  const g = await jev.gate({ proposal: { instrument: 'AAPL', dir: 'long', entry: 100, stop: 99, target: 103 }, rr: 3 });
  assert.equal(g.verdict, 'take');
  assert.equal(g.sizeMultiplier, 1.2);
  assert.match(g.summary, /^TAKE AAPL LONG · conviction 80% · size 1\.2x · R:R 3$/);
  assert.ok(g.md.startsWith('# JEV Gate · TAKE\n'));
  assert.ok(g.md.split('\n').length >= 7);
});

test('paper: an entry that fills away from the plan moves the bracket legs with the desk\'s shifted stop and target', async () => {
  const { runner, parts, alpaca } = desk(OPEN_T, { alpaca: fakeAlpaca({ price: 600.5 }) });
  runner.setMode('paper');
  runner._update(openPos({ mode: 'paper' }));
  await settle();
  const p = parts.state.observedById('obs_SPY_1');
  assert.deepEqual([p.entry, p.stop, p.target, p.fillSynced], [600.5, 598.5, 604.5, true]);
  const patches = alpaca.calls.filter((c) => c.method === 'PATCH').map((c) => c.body);
  assert.deepEqual(patches, [{ stop_price: 598.5 }, { limit_price: 604.5 }], 'both legs follow the fill');
  assert.equal(p.broker.stop_error, undefined);
  // A fill at the planned price sends nothing.
  const same = desk(OPEN_T, { alpaca: fakeAlpaca({ price: 600 }) });
  same.runner.setMode('paper');
  same.runner._update(openPos({ mode: 'paper' }));
  await settle();
  assert.equal(same.alpaca.calls.filter((c) => c.method === 'PATCH').length, 0);
});

test('paper: the fast close asks Alpaca for this trade\'s quantity only, never the whole account position', async () => {
  const a = fakeAlpaca();
  const b = paper.createPaper({ api: a.api, wait: noWait });
  const rec = await b.open(openPos({ mode: 'paper' }), { qty: 10 });
  await b.flatten(rec, { fast: true });
  const del = a.calls.filter((c) => c.method === 'DELETE' && c.path.startsWith('/v2/positions/')).map((c) => c.path);
  assert.deepEqual(del, ['/v2/positions/SPY?qty=10']);
  assert.ok(!a.calls.some((c) => /cancel_orders/.test(c.path)), 'never cancels the other desk\'s orders on the symbol');
  // The position close is refused while the legs hold the shares: the fallback cancels this trade's legs and sells 10.
  assert.deepEqual(a.posts().filter((x) => x.side === 'sell').map((x) => x.qty), ['10']);
});

test('a NewsBrief\'s extra blackouts reach the desk (that branch used to be unreachable)', async () => {
  const { runner, parts } = desk(CLOSED_T);
  runner.start({ mode: 'observe' });
  await settle();
  const r = harness.desk().ship('jev', 'NewsBrief', { events: [], extra_blackouts: [{ from: '17:00', to: '17:30', reason: 'Fed speaker' }], risk_level: 'medium' });
  assert.equal(r.ok, true, JSON.stringify(r));
  await settle();
  assert.ok(parts.state.view().blackouts.some((x) => x.reason === 'Fed speaker'), JSON.stringify(parts.state.view().blackouts));
  runner.stop();
});
