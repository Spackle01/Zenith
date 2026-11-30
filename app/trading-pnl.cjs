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
// Realised profit or loss is worked out per symbol with average cost: a fill that opens or adds to a position
// has no P&L; a fill that reduces or closes one gets (exit - average entry) x qty, sign-flipped for shorts.
// Positions opened before the oldest fill fetched are unknown here, so their closes may be off; the window
// is the last couple of hundred fills, which covers a fresh paper account completely.
function tradesFromFills(fills, limit = 50) {
  const rows = (Array.isArray(fills) ? fills : [])
    .map((f) => ({
      id: String(f && (f.id || f.order_id) || ''),
      time: Date.parse(f && f.transaction_time) || 0,
      symbol: String((f && f.symbol) || ''),
      side: /sell/i.test(String(f && f.side)) ? 'sell' : 'buy',
      qty: toNum(f && f.qty),
      price: toNum(f && f.price),
    }))
    .filter((r) => r.id && r.symbol && r.qty !== null && r.qty > 0 && r.price !== null)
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
      b.pos += q;
      if (Math.abs(b.pos) < 1e-9) { b.pos = 0; b.avg = 0; } else if (Math.sign(b.pos) !== Math.sign(before)) b.avg = r.price;
    }
    book.set(r.symbol, b);
  }
  return rows.reverse().slice(0, limit);
}

module.exports = { pnlFrom, startFromHistory, tradesFromFills };
