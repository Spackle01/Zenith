'use strict';
// Paper mode: the desk's trade, sent as real orders to the Alpaca paper account (no real money).
// The desk's own position stays its record, and its management is unchanged (stop moves at 1/3 and 2/3, the time exit,
// the Desk Lead's tighten and close). This module turns each change into orders:
//   open   SPY, GLD: one bracket order (market entry, take-profit limit at the target, stop at the stop), good till
//          cancelled so the stop keeps working even if Zenith is closed. BTC/USD long: a market buy; Alpaca has no
//          brackets for crypto, so the desk's own exit (stop, target, time exit on closed 5m bars) sells it. Alpaca
//          cannot sell crypto short: a BTC short stays observed only.
//   stop   SPY, GLD: the bracket's stop leg is replaced (PATCH). BTC: the desk's own stop moves; nothing to send.
//   close  working orders are cancelled, then whatever the desk still holds is closed at market. Only the desk's own
//          quantity is closed, never the rest of the account.
// Size: the gate's lots times the instrument's units per lot (rulebook perLot, provisional Q1), cut to fit 90% of the
// paper buying power. `api({ method, path, body })` is trading-accounts.trade bound to the paper account; it refuses
// any other host or call.

const { instrument } = require('./rulebook.cjs');
const risk = require('./risk.cjs');

const TERMINAL = new Set(['filled', 'canceled', 'expired', 'replaced', 'rejected']);
const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
const r2 = (x) => Number(Number(x).toFixed(2));
const errText = (r) => String((r && ((r.body && (r.body.message || r.body.error)) || r.error)) || `HTTP ${r && r.status}`).slice(0, 160);

const leg = (o) => ({
  id: String(o.id), role: o.group_role || (o.type === 'limit' ? 'take_profit' : /stop/.test(String(o.type)) ? 'stop_loss' : 'exit'),
  status: String(o.status), filled_qty: num(o.filled_qty), fill: o.filled_avg_price == null ? null : num(o.filled_avg_price),
  ...(o.stop_price != null ? { stop: num(o.stop_price) } : {}), ...(o.limit_price != null ? { limit: num(o.limit_price) } : {}),
});
const entryOf = (o) => ({ order_id: String(o.id), client_order_id: String(o.client_order_id || ''), status: String(o.status), filled_qty: num(o.filled_qty), fill: o.filled_avg_price == null ? null : num(o.filled_avg_price), legs: (o.legs || []).map(leg) });

// What the desk still holds: filled at entry + filled scale-in adds minus filled by legs, partial exits, and final exit.
function withRemaining(rec) {
  const added = (rec.adds || []).reduce((s, a) => s + num(a.filled_qty), 0);
  const partialOut = (rec.partials || []).reduce((s, p) => s + num(p.filled_qty), 0);
  const out = (rec.legs || []).reduce((s, l) => s + num(l.filled_qty), 0) + partialOut + num(rec.exit && rec.exit.filled_qty);
  const totalIn = num(rec.filled_qty) + added;
  let remaining = Math.max(0, Number((totalIn - out).toFixed(9)));
  // Clear Alpaca crypto taker-fee dust (~0.12%-0.25% deducted from bought qty) once exit/legs filled >= 98.5%
  const exitFilled = Boolean(rec.exit && rec.exit.status === 'filled');
  if (totalIn > 0 && (exitFilled || (out > 0 && remaining <= totalIn * 0.015))) {
    remaining = 0;
  }
  const allAddsDone = (rec.adds || []).every((a) => TERMINAL.has(a.status));
  return { ...rec, total_filled_qty: totalIn, remaining, flat: TERMINAL.has(rec.status) && allAddsDone && remaining === 0 };
}
const working = (rec) => !TERMINAL.has(rec.status)
  || (rec.adds || []).some((a) => !TERMINAL.has(a.status))
  || (rec.partials || []).some((p) => !TERMINAL.has(p.status))
  || (rec.legs || []).some((l) => !TERMINAL.has(l.status))
  || (rec.exit && !TERMINAL.has(rec.exit.status));

// A broker exit the desk did not send: a bracket leg filled and nothing is left.
function brokerExit(rec) {
  if (!rec || !rec.flat || !num(rec.filled_qty)) return null;
  const l = (rec.legs || []).find((x) => x.status === 'filled' && x.fill != null);
  return l ? { price: l.fill, reason: l.role === 'take_profit' ? 'target (paper fill)' : 'stop (paper fill)' } : null;
}

// Aggregate ALL real broker exit fills on a position record: bracket legs (stop_loss/take_profit),
// partial exits, and final market exit. Returns { qty, price, terminal, orderId, source } or null.
function actualExitOf(rec) {
  if (!rec || rec.skipped) return null;
  const norm = withRemaining(rec);
  const parts = [];
  for (const p of norm.partials || []) {
    if (p && num(p.filled_qty) > 0 && p.fill != null && num(p.fill) > 0) {
      parts.push({ qty: num(p.filled_qty), price: num(p.fill), id: p.id || null, status: p.status, source: 'partial' });
    }
  }
  for (const l of norm.legs || []) {
    if (l && num(l.filled_qty) > 0 && l.fill != null && num(l.fill) > 0) {
      parts.push({ qty: num(l.filled_qty), price: num(l.fill), id: l.id || null, status: l.status, source: l.role || 'leg' });
    }
  }
  if (norm.exit && num(norm.exit.filled_qty) > 0 && norm.exit.fill != null && num(norm.exit.fill) > 0) {
    parts.push({ qty: num(norm.exit.filled_qty), price: num(norm.exit.fill), id: norm.exit.id || null, status: norm.exit.status, source: 'exit' });
  }
  if (!parts.length) return null;
  const totalQty = parts.reduce((s, p) => s + p.qty, 0);
  if (!(totalQty > 0)) return null;
  const notional = parts.reduce((s, p) => s + p.qty * p.price, 0);
  const vwap = notional / totalQty;
  const allPartsTerminal = parts.every((p) => TERMINAL.has(p.status));
  const terminal = Boolean(norm.flat && allPartsTerminal && !working(norm));
  const last = parts[parts.length - 1];
  return {
    qty: Number(totalQty.toFixed(9)),
    price: Number(vwap.toFixed(6)),
    terminal,
    orderId: last.id || null,
    source: last.source,
  };
}

// Exact broker-reconciled realized P&L for a closed position record.
// Returns 0 for skipped or unfilled paper trades, exact dollar P&L when entry & exit filled, or null if not yet filled.
function actualPnlOf(pos) {
  if (!pos || pos.mode !== 'paper' || !pos.broker) return null;
  const rec = pos.broker;
  if (rec.skipped || !(num(rec.filled_qty) > 0)) return 0;
  const exited = actualExitOf(rec);
  if (!exited || !(exited.qty > 0) || !(exited.price > 0)) return null;
  const entryPx = (rec.fill != null && num(rec.fill) > 0) ? num(rec.fill) : num(pos.entry);
  if (!(entryPx > 0)) return null;
  const diff = pos.dir === 'long' ? (exited.price - entryPx) : (entryPx - exited.price);
  return Math.round(diff * exited.qty * 100) / 100;
}

function createPaper({ api, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const call = (method, path, body) => api({ method, path, body });

  function sizeFor(inst, lots, price, buyingPower) {
    let qty = lots * inst.perLot, note = null;
    const cap = buyingPower * 0.9;
    if (price > 0 && qty * price > cap) { qty = cap / price; note = 'size cut to fit the paper buying power'; }
    qty = inst.kind === 'crypto' ? Math.floor(qty * 1e4) / 1e4 : Math.floor(qty);
    return { qty: qty >= (inst.kind === 'crypto' ? 0.0001 : 1) ? qty : 0, note };
  }

  // Place the entry. Returns the broker record, or { skipped, why } when the trade stays observed only.
  // Supports deterministic risk-based sizing ({ qty } or { useRiskSizing: true, aggression, convictionMult }) per Golden Rule 2,
  // as well as legacy { lots } for backwards compatibility.
  async function open(pos, { lots, qty: explicitQty, useRiskSizing = false, aggression = 'medium', convictionMult = 1.0 } = {}) {
    const inst = instrument(pos.instrument);
    if (!inst || !inst.perLot) return { skipped: true, why: 'no paper size for this instrument' };
    if (!(explicitQty > 0) && !useRiskSizing && !(lots > 0)) return { skipped: true, why: 'the gate gave no size' };
    const crypto = inst.kind === 'crypto';
    if (crypto && pos.dir === 'short') return { skipped: true, why: 'Alpaca cannot sell crypto short: this trade stays observed only' };
    if (!crypto && pos.dir === 'short') {
      const a = await call('GET', `/v2/assets/${encodeURIComponent(inst.symbol)}`);
      if (!a.ok) return { skipped: true, why: `asset check failed: ${errText(a)}` };
      const borrow = a.body.borrow_status || (a.body.easy_to_borrow === false ? 'hard_to_borrow' : 'easy_to_borrow');
      if (a.body.shortable !== true || borrow !== 'easy_to_borrow') return { skipped: true, why: `${inst.symbol} cannot be sold short on this account now` };
    }
    const acct = await call('GET', '/v2/account');
    if (!acct.ok) return { skipped: true, why: `account check failed: ${errText(acct)}` };
    if (acct.body.trading_blocked || acct.body.account_blocked) return { skipped: true, why: 'the paper account is blocked for trading' };

    // Rule 1: use non-marginable / cash buying power (never borrow to trade)
    const cashBp = num(crypto ? acct.body.non_marginable_buying_power : (acct.body.non_marginable_buying_power || acct.body.buying_power));
    const equity = num(acct.body.equity) || cashBp; // num() takes no fallback: a missing equity was 0 and sized nothing
    let qty = 0, note = null;
    if (explicitQty > 0) {
      const maxCashQty = pos.entry > 0 ? (cashBp * 0.92) / pos.entry : explicitQty;
      qty = Math.min(explicitQty, maxCashQty);
      qty = crypto ? Math.floor(qty * 1e4) / 1e4 : Math.floor(qty);
    } else if (useRiskSizing && pos.stop > 0) {
      const sz = risk.sizePosition({ equity, buyingPower: cashBp, entry: pos.entry, stop: pos.stop, inst, aggression, convictionMult });
      if (!sz.ok) return { skipped: true, why: sz.reason };
      qty = sz.qty;
      note = `risk-sized ${sz.riskUsd}$ (${(sz.riskPct * 100).toFixed(2)}% eq)`;
    } else {
      const sz = sizeFor(inst, lots, pos.entry, cashBp);
      qty = sz.qty;
      note = sz.note;
    }
    if (!(qty >= (crypto ? 0.0001 : 1))) return { skipped: true, why: 'not enough paper buying power for the smallest size' };
    const side = pos.dir === 'long' ? 'buy' : 'sell', coid = `zenith-${pos.id}`.slice(0, 128);
    // For crypto: use a LIMIT order at pos.entry (jev-trader maker discipline!) so Alpaca never gouges us +0.27% above the candles on the ask!
    const dec = Math.max(2, Math.ceil(-Math.log10(inst.tick || 0.01)) + (pos.entry < 1 ? 1 : 0));
    const limPx = Number(Number(pos.entry).toFixed(dec));
    const body = crypto
      ? { symbol: inst.symbol, qty: String(qty), side, type: 'limit', limit_price: String(limPx), time_in_force: 'gtc', client_order_id: coid }
      : { symbol: inst.symbol, qty: String(qty), side, type: 'market', time_in_force: 'gtc', order_class: 'bracket', take_profit: { limit_price: r2(pos.target) }, stop_loss: { stop_price: r2(pos.stop) }, client_order_id: coid };
    const r = await call('POST', '/v2/orders', body);
    if (!r.ok) {
      const msg = errText(r);
      if (/bracket orders must be entry orders/i.test(msg)) {
        return { skipped: true, conflict: true, why: `Alpaca already has an open position on ${inst.symbol} (skipping bracket entry)` };
      }
      return { skipped: true, why: `order refused: ${msg}` };
    }
    return withRemaining({ ...entryOf(r.body), symbol: inst.symbol, side, qty, lots, kind: crypto ? 'simple' : 'bracket', exits: crypto ? 'desk' : 'broker', ...(note ? { note } : {}) });
  }

  async function sync(rec) {
    if (!rec || rec.skipped || !rec.order_id) return rec;
    const r = await call('GET', `/v2/orders/${rec.order_id}?nested=true`);
    if (!r.ok) return { ...rec, sync_error: errText(r) };
    const next = { ...rec, ...entryOf(r.body), adds: [...(rec.adds || [])], partials: [...(rec.partials || [])] };
    delete next.sync_error;
    for (let i = 0; i < next.adds.length; i++) {
      if (next.adds[i] && next.adds[i].id && !TERMINAL.has(next.adds[i].status)) {
        const a = await call('GET', `/v2/orders/${next.adds[i].id}`);
        if (a.ok) next.adds[i] = leg(a.body);
      }
    }
    for (let i = 0; i < next.partials.length; i++) {
      if (next.partials[i] && next.partials[i].id && !TERMINAL.has(next.partials[i].status)) {
        const p = await call('GET', `/v2/orders/${next.partials[i].id}`);
        if (p.ok) next.partials[i] = leg(p.body);
      }
    }
    if (rec.exit && rec.exit.id) { const x = await call('GET', `/v2/orders/${rec.exit.id}`); if (x.ok) next.exit = leg(x.body); }
    return withRemaining(next);
  }

  // Rule 4 hard guardrail: NEVER add to a losing position.
  async function addMore(rec, { price } = {}) {
    const check = risk.canAddPosition({ position: { dir: rec && rec.side === 'sell' ? 'short' : 'long', entry: num(rec && rec.fill) }, livePrice: price });
    return { ...rec, add_error: check.reason || 'Rule 4: Adding to a losing position is forbidden.' };
  }

  // Scale-out: sell a fraction (e.g. 0.45) of the currently remaining position to lock partial profit!
  async function sellPartial(rec, { fraction = 0.45 } = {}) {
    if (!rec || rec.skipped || !rec.order_id) return rec;
    let cur = await sync(rec);
    if (cur.remaining <= 0) return cur;
    const inst = instrument(cur.symbol);
    const crypto = inst && inst.kind === 'crypto';
    const frac = Math.max(0.2, Math.min(0.75, Number(fraction) || 0.45));
    let sellQty = crypto ? Math.floor(cur.remaining * frac * 1e4) / 1e4 : Math.floor(cur.remaining * frac);
    if (sellQty <= 0) return cur;
    const n = (cur.partials ? cur.partials.length : 0) + 1;
    const coid = `${cur.client_order_id}-p${n}`.slice(0, 128);
    const side = cur.side === 'buy' ? 'sell' : 'buy';
    const tif = crypto ? 'gtc' : 'day';
    let r = await call('POST', '/v2/orders', { symbol: cur.symbol, qty: String(sellQty), side, type: 'market', time_in_force: tif, client_order_id: coid });
    if (!r.ok && crypto) {
      const m = /available:\s*([0-9]+(?:\.[0-9]+)?)/i.exec(errText(r));
      if (m && num(m[1]) > 0) {
        const adj = Math.floor(num(m[1]) * frac * 1e4) / 1e4;
        if (adj > 0) r = await call('POST', '/v2/orders', { symbol: cur.symbol, qty: String(adj), side, type: 'market', time_in_force: tif, client_order_id: `${coid}2`.slice(0, 128) });
      }
    }
    if (!r.ok) return { ...cur, partial_error: `partial sell refused: ${errText(r)}` };
    const partials = [...(cur.partials || []), { ...leg(r.body), role: 'partial_exit', qty: sellQty }];
    return withRemaining({ ...cur, partials, partial_error: undefined });
  }

  async function moveStop(rec, stop) {
    if (!rec || rec.skipped || rec.kind !== 'bracket') return rec;
    const cur = await sync(rec);
    const l = (cur.legs || []).find((x) => x.role === 'stop_loss' && !TERMINAL.has(x.status));
    if (!l) return { ...cur, stop_error: 'no working stop order to move' };
    const r = await call('PATCH', `/v2/orders/${l.id}`, { stop_price: r2(stop) });
    if (!r.ok) return { ...cur, stop_error: `stop not moved: ${errText(r)}` };
    const next = { ...cur, legs: cur.legs.map((x) => (x.id === l.id ? leg(r.body) : x)) };
    delete next.stop_error;
    return next;
  }

  // After the entry fills away from the planned price the desk shifts its stop and target by the slippage; move the
  // bracket's legs to match. A leg already at the price is left alone.
  async function moveLegs(rec, { stop, target } = {}) {
    if (!rec || rec.skipped || rec.kind !== 'bracket') return rec;
    let cur = await sync(rec);
    const errs = [];
    const want = [['stop_loss', 'stop', 'stop_price', stop], ['take_profit', 'limit', 'limit_price', target]];
    for (const [role, field, param, px] of want) {
      if (!Number.isFinite(Number(px))) continue;
      const l = (cur.legs || []).find((x) => x.role === role && !TERMINAL.has(x.status));
      if (!l || r2(l[field]) === r2(px)) continue;
      const r = await call('PATCH', `/v2/orders/${l.id}`, { [param]: r2(px) });
      if (!r.ok) { errs.push(`${role} not moved: ${errText(r)}`); continue; }
      cur = { ...cur, legs: cur.legs.map((x) => (x.id === l.id ? leg(r.body) : x)) };
    }
    const next = { ...cur };
    if (errs.length) next.stop_error = errs.join('; ').slice(0, 200); else delete next.stop_error;
    return next;
  }

  // Cancel what is working, then close what the desk still holds at market.
  // With { fast: true } (Manual User Sell): first tries one Alpaca DELETE /v2/positions/{sym}?qty=<what this trade holds>,
  // falling back to parallel leg cancellation + fast 100-120ms polling so user overrides execute with minimal latency.
  // Only this trade's quantity: both desks trade one paper account, so the account position (and its orders) can hold
  // the other desk's shares. While bracket legs still hold the shares Alpaca refuses the call and the fallback runs.
  async function flatten(rec, { fast = false } = {}) {
    if (!rec || rec.skipped || !rec.order_id) return rec;
    if (rec.exit && rec.exit.id) return rec; // already closing

    const held = withRemaining(rec).remaining;
    if (fast && rec.symbol && num(rec.filled_qty) > 0 && held > 0) {
      const symPath = String(rec.symbol).replace('/', '');
      const atomic = await call('DELETE', `/v2/positions/${encodeURIComponent(symPath)}?qty=${held}`);
      if (atomic && atomic.ok && atomic.body && atomic.body.id) {
        let cur = withRemaining({ ...rec, exit: leg(atomic.body) });
        for (let i = 0; i < 8 && cur.exit && !TERMINAL.has(cur.exit.status); i++) {
          await wait(120);
          const x = await call('GET', `/v2/orders/${cur.exit.id}`);
          if (x && x.ok && x.body) cur = withRemaining({ ...cur, exit: leg(x.body) });
        }
        return cur;
      }
    }

    // Standard / fallback path: skip redundant pre-sync on fast mode if we already know the filled qty & legs
    let cur = (fast && num(rec.filled_qty) > 0 && Array.isArray(rec.legs)) ? rec : await sync(rec);
    if (cur.exit && cur.exit.id) return cur;

    // Cancel entry, adds, and bracket legs in PARALLEL (not sequentially!)
    const cancels = [];
    if (!TERMINAL.has(cur.status)) cancels.push(call('DELETE', `/v2/orders/${cur.order_id}`));
    for (const a of cur.adds || []) if (a && a.id && !TERMINAL.has(a.status)) cancels.push(call('DELETE', `/v2/orders/${a.id}`));
    for (const l of cur.legs || []) if (!TERMINAL.has(l.status)) cancels.push(call('DELETE', `/v2/orders/${l.id}`));
    if (cancels.length) {
      await Promise.all(cancels);
      const settleWait = fast ? 100 : 150;
      for (let i = 0; i < 20 && working(cur); i++) {
        await wait(settleWait);
        cur = await sync(cur);
      }
    }
    if (working(cur)) return { ...cur, exit_error: 'orders still working after the cancel; close it in Alpaca' };
    if (cur.remaining > 0) {
      const crypto = instrument(cur.symbol).kind === 'crypto';
      const coid = `${cur.client_order_id}-x`.slice(0, 128);
      const side = cur.side === 'buy' ? 'sell' : 'buy';
      const tif = crypto ? 'gtc' : 'day';
      let r = await call('POST', '/v2/orders', { symbol: cur.symbol, qty: String(cur.remaining), side, type: 'market', time_in_force: tif, client_order_id: coid });
      // Alpaca deducts crypto taker fees from the acquired qty (e.g. buy 80 SOL -> available: 79.8).
      if (!r.ok && crypto) {
        const m = /available:\s*([0-9]+(?:\.[0-9]+)?)/i.exec(errText(r));
        if (m && num(m[1]) > 0) {
          r = await call('POST', '/v2/orders', { symbol: cur.symbol, qty: m[1], side, type: 'market', time_in_force: tif, client_order_id: `${coid}2`.slice(0, 128) });
        }
      }
      if (!r.ok) return { ...cur, exit_error: `close refused: ${errText(r)}` };
      cur = withRemaining({ ...cur, exit: leg(r.body) });
      // Fast fill polling (120ms steps) so real Alpaca fill reconciles in ~200-400ms instead of blocking for 5s!
      const fillPollMs = fast ? 120 : 180;
      for (let i = 0; i < 10 && cur.exit && !TERMINAL.has(cur.exit.status); i++) {
        await wait(fillPollMs);
        const x = await call('GET', `/v2/orders/${cur.exit.id}`);
        if (x && x.ok && x.body) cur = withRemaining({ ...cur, exit: leg(x.body) });
        else cur = await sync(cur);
      }
    }
    return cur;
  }

  return { open, sync, moveStop, moveLegs, addMore, sellPartial, flatten };
}

// One line for the record: what the broker did with the desk's trade.
function summary(rec) {
  if (!rec) return 'no order';
  if (rec.skipped) return `observed only: ${rec.why}`;
  const parts = [`${rec.side} ${rec.qty} ${rec.symbol}`, `entry ${rec.status}${rec.fill != null ? ` at ${rec.fill}` : ''}`];
  for (const l of rec.legs || []) parts.push(`${l.role} ${l.status}${l.fill != null ? ` at ${l.fill}` : l.stop != null ? ` (${l.stop})` : l.limit != null ? ` (${l.limit})` : ''}`);
  if (rec.exit) parts.push(`close ${rec.exit.status}${rec.exit.fill != null ? ` at ${rec.exit.fill}` : ''}`);
  for (const k of ['note', 'stop_error', 'exit_error', 'sync_error']) if (rec[k]) parts.push(rec[k]);
  return parts.join('; ');
}

module.exports = { createPaper, brokerExit, actualExitOf, actualPnlOf, summary, withRemaining, working, TERMINAL };
