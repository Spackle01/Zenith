'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pnlFrom, startFromHistory } = require('../app/trading-pnl.cjs');

test('today is equity minus last close, total is equity minus the start', () => {
  assert.deepEqual(pnlFrom({ equity: '101250.55', lastEquity: '100900.10' }, 100000), { today: 350.45, total: 1250.55 });
});

test('losses come out negative and are rounded to cents', () => {
  assert.deepEqual(pnlFrom({ equity: '98765.4321', lastEquity: '99000' }, '100000'), { today: -234.57, total: -1234.57 });
});

test('missing or zero inputs give null instead of a wrong number', () => {
  assert.deepEqual(pnlFrom({ equity: '100000', lastEquity: '' }, null), { today: null, total: null });
  assert.deepEqual(pnlFrom({ equity: '100000', lastEquity: '0' }, 0), { today: null, total: null });
  assert.deepEqual(pnlFrom(null, 100000), { today: null, total: null });
  assert.deepEqual(pnlFrom({ equity: 'abc', lastEquity: '100000' }, 100000), { today: null, total: null });
});

test('start equity comes from base_value, else the first positive equity point', () => {
  assert.equal(startFromHistory({ base_value: 100000, equity: [100000, 100500] }), 100000);
  assert.equal(startFromHistory({ base_value: 0, equity: [null, 0, 99500, 100100] }), 99500);
  assert.equal(startFromHistory({ base_value: null, equity: [] }), null);
  assert.equal(startFromHistory(null), null);
});

const { tradesFromFills } = require('../app/trading-pnl.cjs');
const fill = (id, t, symbol, side, qty, price) => ({ id, transaction_time: `2026-11-30T15:${String(t).padStart(2, '0')}:00Z`, symbol, side, qty: String(qty), price: String(price) });

test('opening fills have no P&L; closing a long earns exit minus average entry', () => {
  const rows = tradesFromFills([
    fill('a', 1, 'AAPL', 'buy', 2, 100),
    fill('b', 2, 'AAPL', 'buy', 2, 110),
    fill('c', 3, 'AAPL', 'sell', 3, 120),
  ]);
  assert.deepEqual(rows.map((r) => [r.id, r.side, r.pnl]), [['c', 'sell', 45], ['b', 'buy', null], ['a', 'buy', null]]);
});

test('covering a short earns entry minus exit; a flip through zero reopens at the fill price', () => {
  const rows = tradesFromFills([
    fill('a', 1, 'TSLA', 'sell_short', 1, 300),
    fill('b', 2, 'TSLA', 'buy', 3, 290),
    fill('c', 3, 'TSLA', 'sell', 2, 295),
  ]);
  assert.deepEqual(rows.map((r) => [r.id, r.pnl]), [['c', 10], ['b', 10], ['a', null]]);
});

test('newest first, capped, and junk rows dropped', () => {
  const many = Array.from({ length: 60 }, (_, i) => fill(`f${String(i).padStart(2, '0')}`, i % 60, 'SPY', 'buy', 1, 500 + i));
  const rows = tradesFromFills([...many, { id: 'x', symbol: '', qty: '1', price: '1' }, null], 50);
  assert.equal(rows.length, 50);
  assert.equal(rows[0].id, 'f59');
  assert.ok(rows.every((r) => r.symbol === 'SPY'));
  assert.deepEqual(tradesFromFills(null), []);
});
