'use strict';
// Profit and loss from broker account figures. Pure, so it runs (and is tested) without Electron.
//   today = equity now - equity at the last close (Alpaca's last_equity)
//   total = equity now - equity the account started with (portfolio history base_value)
// Either is null when its inputs are missing, so the UI can fall back instead of showing a wrong number.

const toNum = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const cents = (n) => Math.round(n * 100) / 100;

function pnlFrom(account, startEquity) {
  const equity = toNum(account && account.equity);
  const last = toNum(account && account.lastEquity);
  const start = toNum(startEquity);
  return {
    today: equity !== null && last !== null && last > 0 ? cents(equity - last) : null,
    total: equity !== null && start !== null && start > 0 ? cents(equity - start) : null,
  };
}

// The starting equity from a portfolio history response: base_value, else the first positive equity point.
function startFromHistory(body) {
  if (!body || typeof body !== 'object') return null;
  const base = toNum(body.base_value);
  if (base !== null && base > 0) return base;
  const first = Array.isArray(body.equity) ? body.equity.map(toNum).find((n) => n !== null && n > 0) : undefined;
  return first === undefined ? null : first;
}

// Trade history rows from broker fills (Alpaca account activities of type FILL), newest first.
// 1) Aggregates split partial fills belonging to the same order_id into ONE clean row (VWAP price, summed qty).
// 2) Normalizes crypto symbols (e.g. DOGEUSD -> DOGE/USD) so buy/sell legs always match the same cost-basis book.
// 3) Handles Alpaca's 0.25% crypto taker-fee dust: if a sell closes >= 98.5% of the open book qty, resets the
//    book cleanly to 0 so leftover fee dust never corrupts future trades' average cost.
function normSym(s) {
  const raw = String(s || '').trim().toUpperCase();
  if (!raw || raw.includes('/')) return raw;
  if (raw.length > 4 && raw.endsWith('USD') && !/^(SPY|QQQ|GLD|NVDA|AAPL|TSLA|MSFT|AMD)$/.test(raw)) {
    return `${raw.slice(0, -3)}/USD`;
  }
  return raw;
}

function tradesFromFills(fills, limit = 100) {
  const rawRows = (Array.isArray(fills) ? fills : [])
    .map((f) => ({
      id: String(f && (f.id || f.order_id) || ''),
      orderId: String(f && (f.order_id || f.id) || ''),
      time: Date.parse(f && f.transaction_time) || 0,
      symbol: normSym(f && f.symbol),
      side: /sell/i.test(String(f && f.side)) ? 'sell' : 'buy',
      qty: toNum(f && f.qty),
      price: toNum(f && f.price),
    }))
    .filter((r) => r.id && r.symbol && r.qty !== null && r.qty > 0 && r.price !== null);

  // Aggregate split fills of the same order_id into one clean order execution
  const byOrder = new Map();
  for (const r of rawRows) {
    const k = `${r.orderId}|${r.symbol}|${r.side}`;
    const prev = byOrder.get(k);
    if (!prev) {
      byOrder.set(k, { id: r.orderId || r.id, time: r.time, symbol: r.symbol, side: r.side, qty: r.qty, notional: r.qty * r.price });
    } else {
      prev.qty += r.qty;
      prev.notional += r.qty * r.price;
      if (r.time > prev.time) prev.time = r.time;
    }
  }

  const rows = [...byOrder.values()]
    .map((o) => ({
      id: o.id,
      time: o.time,
      symbol: o.symbol,
      side: o.side,
      qty: Number(o.qty.toFixed(6)),
      price: o.qty > 0 ? o.notional / o.qty : 0,
      pnl: null,
    }))
    .sort((a, b) => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const book = new Map(); // symbol -> { pos, avg }
  for (const r of rows) {
    const b = book.get(r.symbol) || { pos: 0, avg: 0 };
    const q = r.side === 'buy' ? r.qty : -r.qty;
    if (b.pos === 0 || Math.sign(b.pos) === Math.sign(q)) {
      const size = Math.abs(b.pos) + r.qty;
      b.avg = (Math.abs(b.pos) * b.avg + r.qty * r.price) / size;
      b.pos += q;
      r.pnl = null;
    } else {
      const closed = Math.min(r.qty, Math.abs(b.pos));
      r.pnl = cents((b.pos > 0 ? r.price - b.avg : b.avg - r.price) * closed);
      const before = b.pos;
      const closedRatio = Math.abs(before) > 0 ? closed / Math.abs(before) : 1;
      b.pos += q;
      // Clear Alpaca 0.25% crypto taker-fee dust (e.g. 99.75% closed -> treat as flat so avg cost resets cleanly)
      if (Math.abs(b.pos) < 1e-8 || (closedRatio >= 0.985 && Math.sign(b.pos) === Math.sign(before))) {
        b.pos = 0;
        b.avg = 0;
      } else if (Math.sign(b.pos) !== Math.sign(before)) {
        b.avg = r.price;
      }
    }
    book.set(r.symbol, b);
  }
  return rows.reverse().slice(0, limit);
}

function summarizeTrades(trades) {
  let gain = 0, loss = 0, wins = 0, losses = 0;
  for (const t of Array.isArray(trades) ? trades : []) {
    const p = toNum(t && t.pnl);
    if (p === null) continue;
    if (p > 0) { gain += p; wins++; }
    else if (p < 0) { loss += p; losses++; }
  }
  return {
    gain: cents(gain),
    loss: cents(loss),
    net: cents(gain + loss),
    wins,
    losses,
  };
}

module.exports = { pnlFrom, startFromHistory, tradesFromFills, summarizeTrades };
