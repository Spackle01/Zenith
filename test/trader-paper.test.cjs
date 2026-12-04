'use strict';
// Paper mode (orders on the Alpaca paper account) and "Session now", against a fake Alpaca paper API.
const test = require('node:test');
const assert = require('node:assert/strict');
const rb = require('../app/studios/trader/desk/rulebook.cjs');
const paper = require('../app/studios/trader/desk/paper.cjs');
const { createMarket } = require('../app/studios/trader/desk/market.cjs');
const { createCalendar } = require('../app/studios/trader/desk/calendar.cjs');
const { createState } = require('../app/studios/trader/desk/state.cjs');
const { createRunner } = require('../app/studios/trader/desk/runner.cjs');
const harness = require('../app/studios/trader/harness.cjs');

const MIN = 60000;

// A small Alpaca paper API: orders fill at once at `price`, bracket legs wait until fill() is called.
function fakeAlpaca({ buyingPower = 200000, cash = 100000, shortable = true, price = 600 } = {}) {
  let n = 0;
  const orders = new Map(), calls = [];
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const out = (o) => ({ ...o, legs: o.legs ? o.legs.map((x) => ({ ...orders.get(x) })) : null });
  async function api({ method, path, body }) {
    calls.push({ method, path, body });
    if (method === 'GET' && path === '/v2/account') return { ok: true, body: { buying_power: String(buyingPower), non_marginable_buying_power: String(cash) } };
    if (method === 'GET' && path.startsWith('/v2/assets/')) return { ok: true, body: { shortable, borrow_status: 'easy_to_borrow' } };
    if (method === 'POST' && path === '/v2/orders') {
      const o = { id: id(), client_order_id: body.client_order_id, symbol: body.symbol, side: body.side, type: body.type, qty: body.qty, time_in_force: body.time_in_force, status: 'filled', filled_qty: body.qty, filled_avg_price: String(price) };
      if (body.order_class === 'bracket') {
        const opp = body.side === 'buy' ? 'sell' : 'buy';
        const tp = { id: id(), symbol: body.symbol, side: opp, type: 'limit', qty: body.qty, limit_price: String(body.take_profit.limit_price), status: 'held', filled_qty: '0', filled_avg_price: null };
        const sl = { id: id(), symbol: body.symbol, side: opp, type: 'stop', qty: body.qty, stop_price: String(body.stop_loss.stop_price), status: 'held', filled_qty: '0', filled_avg_price: null };
        orders.set(tp.id, tp); orders.set(sl.id, sl);
        o.legs = [tp.id, sl.id];
        tp.status = sl.status = 'new'; // the entry filled, so the legs work
      }
      orders.set(o.id, o);
      return { ok: true, body: out(o) };
    }
    const m = /^\/v2\/orders\/([0-9a-f-]{36})/.exec(path || ''), o = m && orders.get(m[1]);
    if (!o) return { ok: false, status: 404, error: 'order not found' };
    if (method === 'GET') return { ok: true, body: out(o) };
    if (method === 'PATCH') {
      o.status = 'replaced';
      const nw = { ...o, id: id(), stop_price: String(body.stop_price), status: 'new' };
      orders.set(nw.id, nw);
      for (const p of orders.values()) if (p.legs) p.legs = p.legs.map((x) => (x === o.id ? nw.id : x));
      return { ok: true, body: out(nw) };
    }
    if (method === 'DELETE') { if (!['filled', 'canceled', 'replaced'].includes(o.status)) o.status = 'canceled'; return { ok: true, status: 204, body: null }; }
    return { ok: false, status: 405, error: 'not allowed' };
  }
  // The broker fills a working leg ('stop' or 'limit').
  function fill(type, at) {
    for (const o of orders.values()) if (o.type === type && o.status === 'new' && !o.legs) { o.status = 'filled'; o.filled_qty = o.qty; o.filled_avg_price = String(at); return o; }
    return null;
  }
  return { api, calls, orders, fill, posts: () => calls.filter((c) => c.method === 'POST').map((c) => c.body) };
}
const noWait = () => Promise.resolve();
const pos = (x) => ({ id: 'obs_SPY_1', candidate: 'cand_1', instrument: 'SPY', dir: 'long', entry: 600, stop: 598, stop0: 598, target: 604, status: 'open', moves: [], ...x });

test('paper: SPY goes in as one bracket (stop and target at the broker), sized by lots and units per lot', async () => {
  const a = fakeAlpaca(), b = paper.createPaper({ api: a.api, wait: noWait });
  const rec = await b.open(pos(), { lots: 4 });
  const body = a.posts()[0];
  // Rule 1: sized on cash (non-marginable) buying power, never margin: 4 lots (200) cut to 90% of 100k cash at 600.
  assert.deepEqual([body.symbol, body.side, body.qty, body.type, body.order_class, body.time_in_force], ['SPY', 'buy', '150', 'market', 'bracket', 'gtc']);
  assert.deepEqual([body.take_profit.limit_price, body.stop_loss.stop_price], [604, 598]);
  assert.equal(body.client_order_id, 'zenith-obs_SPY_1');
  assert.deepEqual([rec.qty, rec.status, rec.fill, rec.remaining, rec.exits, rec.note], [150, 'filled', 600, 150, 'broker', 'size cut to fit the paper buying power']);
  assert.deepEqual(rec.legs.map((l) => l.role).sort(), ['stop_loss', 'take_profit']);
  // Not enough buying power: the size is cut, and said so.
  const small = paper.createPaper({ api: fakeAlpaca({ cash: 50000 }).api, wait: noWait });
  const cut = await small.open(pos(), { lots: 4 });
  assert.deepEqual([cut.qty, cut.note], [75, 'size cut to fit the paper buying power']);
  const roomy = paper.createPaper({ api: fakeAlpaca({ cash: 500000 }).api, wait: noWait });
  assert.deepEqual([(await roomy.open(pos(), { lots: 4 })).qty], [200], 'lots times units per lot when the cash allows');
});

test('paper: a stop move replaces the stop order; a close cancels the legs and sells only the desk\'s quantity', async () => {
  const a = fakeAlpaca(), b = paper.createPaper({ api: a.api, wait: noWait });
  let rec = await b.open(pos(), { lots: 2 });
  rec = await b.moveStop(rec, 600);
  const patch = a.calls.find((c) => c.method === 'PATCH');
  assert.deepEqual(patch.body, { stop_price: 600 });
  assert.equal(rec.legs.find((l) => l.role === 'stop_loss' && l.status === 'new').stop, 600);
  rec = await b.flatten(rec);
  assert.ok(a.calls.filter((c) => c.method === 'DELETE').length >= 2, 'both legs cancelled');
  const close = a.posts()[1];
  assert.deepEqual([close.symbol, close.side, close.qty, close.type, close.time_in_force], ['SPY', 'sell', '100', 'market', 'day']);
  assert.deepEqual([rec.remaining, rec.flat], [0, true]);
  assert.match(paper.summary(rec), /^buy 100 SPY; entry filled at 600; .*close filled at 600/);
});

test('paper: a leg the broker filled is the exit; nothing more is sold', async () => {
  const a = fakeAlpaca(), b = paper.createPaper({ api: a.api, wait: noWait });
  let rec = await b.open(pos(), { lots: 1 });
  a.fill('stop', 597.9);
  rec = await b.sync(rec);
  assert.deepEqual(paper.brokerExit(rec), { price: 597.9, reason: 'stop (paper fill)' });
  rec = await b.flatten(rec);
  assert.equal(a.posts().length, 1, 'no closing order: the stop already closed it');
});

test('paper: BTC long is a market buy the desk exits itself; a BTC short and a short nobody can borrow stay observed only', async () => {
  const a = fakeAlpaca({ price: 90000 }), b = paper.createPaper({ api: a.api, wait: noWait });
  const long = await b.open(pos({ id: 'obs_BTC_1', instrument: 'BTC/USD', entry: 90000, stop: 89800, target: 90400 }), { lots: 2 });
  const body = a.posts()[0];
  // A limit at the planned entry (no taker premium), sized to the cash: 0.9 x 100k / 90k = 1, then floored to lots.
  assert.deepEqual([body.symbol, body.side, body.type, body.limit_price, body.time_in_force, body.order_class], ['BTC/USD', 'buy', 'limit', '90000', 'gtc', undefined]);
  assert.ok(Number(body.qty) > 0 && Number(body.qty) * 90000 <= 100000 * 0.9);
  assert.deepEqual([long.kind, long.exits], ['simple', 'desk']);
  const short = await b.open(pos({ id: 'obs_BTC_2', instrument: 'BTC/USD', dir: 'short', entry: 90000, stop: 90200, target: 89600 }), { lots: 2 });
  assert.deepEqual([short.skipped, /cannot sell crypto short/.test(short.why)], [true, true]);
  const noBorrow = paper.createPaper({ api: fakeAlpaca({ shortable: false }).api, wait: noWait });
  const s = await noBorrow.open(pos({ dir: 'short', stop: 602, target: 596 }), { lots: 1 });
  assert.match(s.why, /cannot be sold short/);
  assert.equal(a.posts().length, 1, 'only the long was sent');
});

// --- the runner in Paper mode ---------------------------------------------------------------------------------
function paperDesk(t0, alpaca) {
  let t = t0;
  const d = harness._resetDesk({ now: () => t });
  const source = {
    bars: async () => ({ ok: false, error: 'no data' }), news: async () => ({ ok: true, news: [] }),
    positions: async () => ({ ok: true, positions: [] }), openOrders: async () => ({ ok: true, orders: [] }),
    marketDays: async ({ start }) => ({ ok: true, days: [{ date: start, open: '09:30', close: '16:00' }] }),
  };
  const parts = {
    market: createMarket({ source, now: () => t }),
    calendar: createCalendar({ now: () => t, fetchJson: async () => ({ data: [] }) }),
    state: createState({ now: () => t }),
    showImage: async () => ({ ok: true }), notify: () => {}, readLog: () => d.events(),
    broker: paper.createPaper({ api: alpaca.api, wait: noWait }),
  };
  harness._setContext(parts);
  return { d, parts, at: (ms) => { t = ms; }, now: () => t };
}
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 2)); };
const TAKE = { verdict: 'take', confidence: 0.7, checklist: { zone_clean: true, candle2_strong: true, htf_agrees: true, no_conflict: true, news_clear: true, not_sideways: true, rr_ok: true, in_plan: true }, bear_case: 'Could stall below the next zone.', cross_check: 'agree', cited_ids: ['Z1'], why: 'Clean zone, strong exit.' };

// No LLM agent does anything; JEV's take is shipped by the test as the SignalReview the runner acts on.
function takingRunner() {
  return createRunner({ harness, turn: async () => {}, modelFor: () => ({ group: 'api', provider: 'fake', id: 'fake' }), every: () => null, stop: () => {} });
}
const take = (d, cand) => d.ship('jev', 'SignalReview', { candidate_id: cand.id, ...TAKE }, [cand.id]);
const candidate = (t) => ({ id: `cand_SPY_${t}_Z1`, instrument: 'SPY', dir: 'long', zone_id: 'Z1', zone: { lo: 597.5, hi: 599 }, scenario_rank: 1, entry: 600, stop: 598, target: 603, rr: 1.5, closed_at: new Date(t - 5000).toISOString(), atr5: 0.5, htf_agrees: true, in_plan: true });

test('Paper mode: a take that passes the gate becomes a bracket on the paper account; the broker\'s stop fill closes the desk\'s trade', async () => {
  const a = fakeAlpaca();
  const t = Date.parse('2026-12-01T15:00:00Z'); // 16:00 Berlin, inside the New York window
  const f = paperDesk(t, a);
  const runner = takingRunner();
  runner.start({ mode: 'paper' });
  await settle();
  assert.equal(f.parts.state.view().mode, 'paper');
  const cand = f.d.post('SetupCandidate', candidate(t));
  assert.equal(take(f.d, cand).ok, true);
  await settle();
  const gate = f.d.latest('GateResult');
  assert.deepEqual([gate.data.verdict, gate.data.mode], ['PASS', 'paper'], JSON.stringify(gate.data.reasons));
  assert.match(gate.data.note, /Alpaca paper account/);
  const open = f.d.latest('TradeUpdate');
  assert.deepEqual([open.data.status, open.data.mode], ['open', 'paper']);
  const sent = a.posts()[0];
  assert.deepEqual([sent.order_class, sent.side, sent.qty, sent.take_profit.limit_price, sent.stop_loss.stop_price], ['bracket', 'buy', '150', 603, 598]);
  const bu = f.d.latest('BrokerUpdate');
  assert.match(bu.data.summary, /^buy 150 SPY; entry filled at 600/);
  assert.equal(bu.data.account, 'Alpaca paper (no real money)');
  // The broker's stop fills: the next sync closes the desk's trade at the fill, and nothing more is sold.
  a.fill('stop', 597.95);
  await runner._paperSync(); await settle();
  const closed = f.d.latest('TradeUpdate');
  assert.deepEqual([closed.data.status, closed.data.exit, closed.data.exit_reason], ['closed', 597.95, 'stop (paper fill)']);
  assert.equal(a.posts().length, 1);
  assert.equal(runner.view().mode, 'paper');
  runner.stop();
  harness._setContext({});
});

test('Paper mode: turning the desk off closes the open paper trade at the broker; an Observe trade never gets orders', async () => {
  const a = fakeAlpaca();
  const t = Date.parse('2026-12-01T15:00:00Z');
  const f = paperDesk(t, a);
  const runner = takingRunner();
  runner.start({ mode: 'observe' });
  await settle();
  take(f.d, f.d.post('SetupCandidate', candidate(t)));
  await settle();
  assert.equal(f.d.latest('TradeUpdate').data.mode, 'observe');
  assert.equal(a.calls.length, 0, 'Observe mode sends nothing');
  runner.stop();

  const a2 = fakeAlpaca();
  const f2 = paperDesk(t, a2);
  const r2 = takingRunner();
  r2.start({ mode: 'paper' });
  await settle();
  take(f2.d, f2.d.post('SetupCandidate', candidate(t)));
  await settle();
  assert.equal(a2.posts().length, 1);
  r2.stop(); await settle();
  const last = f2.d.latest('TradeUpdate');
  assert.deepEqual([last.data.status, last.data.exit_reason], ['closed', 'desk stopped']);
  const close = a2.posts()[1];
  assert.deepEqual([close.side, close.qty, close.type], ['sell', '150', 'market']);
  assert.ok(a2.calls.some((c) => c.method === 'DELETE'), 'the bracket legs were cancelled first');
  harness._setContext({});
});
