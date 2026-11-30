'use strict';
// The Journal Reviewer's evaluation numbers (plan 03 §8, strategy §12): code computes them, the agent writes the words.
// For a day, a week (Monday to Friday) or a month, on the same days:
//   desk        what the desk did: its observed trades, in R
//   rules_only  the rules alone: per day the first gate PASS of the rules-only replay (code's zone hint stands in for
//               the Chart Analyst; no plan, no reviewer, no news blackouts), one trade a day across instruments
//   never_trade zero
// plus every setup the desk did not take, replayed to stop, target or time exit ("what if it had been taken").
// Fees are not included; fewer than 20 sessions is not evidence.

const setups = require('./setups.cjs');
const { stats } = require('./tools.cjs');
const { instrument, berlin, windowsOn } = require('./rulebook.cjs');

const DAY = 86400000, MIN = 60000;
const sum = (rs) => Number(rs.reduce((s, r) => s + r, 0).toFixed(2));
function maxDrawdown(rs) {
  let cum = 0, peak = 0, dd = 0;
  for (const r of rs) { cum += r; peak = Math.max(peak, cum); dd = Math.max(dd, peak - cum); }
  return Number(dd.toFixed(2));
}
const block = (rs) => ({ ...stats(rs), total_r: sum(rs), max_drawdown_r: maxDrawdown(rs) });

// Calendar helpers on Berlin days ('YYYY-MM-DD').
const dayMs = (d) => Date.parse(d + 'T12:00:00Z');
const shift = (d, n) => new Date(dayMs(d) + n * DAY).toISOString().slice(0, 10);
const weekday = (d) => new Date(dayMs(d)).getUTCDay();
function periodRange(day, period) {
  if (period === 'week') return { from: shift(day, -((weekday(day) + 6) % 7)), to: day };
  if (period === 'month') return { from: day.slice(0, 8) + '01', to: day };
  return { from: day, to: day };
}
// The last weekday of its month: the next weekday falls in another month.
function lastWeekdayOfMonth(day) {
  let n = shift(day, 1);
  while ([0, 6].includes(weekday(n))) n = shift(n, 1);
  return n.slice(0, 7) !== day.slice(0, 7);
}
function weekdaysIn(from, to) {
  const out = [];
  for (let d = from; d <= to; d = shift(d, 1)) if (![0, 6].includes(weekday(d))) out.push(d);
  return out;
}

// What a candidate the desk did not take would have done: from candle 2's close to stop, target or the time exit.
function whatIf(cand, bars5) {
  const at = Date.parse(cand.closed_at);
  const w = windowsOn(berlin(at).day).find((x) => at >= x.start && at <= x.end);
  let pos = setups.openObserved(cand, at);
  for (const b of bars5) {
    if (b.t < at) continue;
    if (w && b.t >= w.end) break;
    pos = setups.stepObserved(pos, b, w ? w.timeExit : null);
    if (pos.status !== 'open') break;
  }
  return pos.status === 'closed' ? { result_r: setups.resultR(pos), exit_reason: pos.exit_reason } : { result_r: null, exit_reason: 'not finished in the data' };
}

async function evaluate({ log, period, from, to, market, instruments }) {
  const inRange = (e) => { const d = berlin(Date.parse(e.ts)).day; return d >= from && d <= to; };
  const evs = (log || []).filter(inRange);
  const sessions = new Set(evs.filter((e) => e.type === 'WindowEnd').map((e) => berlin(Date.parse(e.ts)).day)).size;
  const closed = evs.filter((e) => e.type === 'TradeUpdate' && e.data.status === 'closed' && Number.isFinite(e.data.result_r));
  const desk = closed.map((e) => e.data.result_r);
  const taken = new Set(closed.map((e) => e.data.candidate).filter(Boolean));

  const bars = new Map(), missing = new Set();
  for (const s of instruments) {
    try { const r = await market.bars5(s); if (r && r.ok) bars.set(s, r.bars); else missing.add(s); } catch (e) { missing.add(s); }
  }

  // Rules only: per weekday, the earliest PASS across instruments (one trade a day).
  const rules = [], noData = [];
  for (const day of weekdaysIn(from, to)) {
    let first = null;
    for (const [s, b] of bars) {
      const inst = instrument(s);
      if (!b.some((x) => berlin(x.t).day === day)) continue;
      const r = setups.replayDay({ symbol: inst.symbol, inst, bars5: b, day });
      if (r.ok && r.trade && Number.isFinite(r.trade.result_r) && (!first || r.trade.opened_at < first.opened_at)) first = { ...r.trade, instrument: s };
    }
    if (![...bars.values()].some((b) => b.some((x) => berlin(x.t).day === day))) noData.push(day);
    if (first) rules.push({ day, instrument: first.instrument, dir: first.dir, result_r: first.result_r, exit_reason: first.exit_reason });
  }

  // Every setup the desk did not take, with what the review said and what would have happened.
  const reviewOf = (c) => {
    const rev = evs.find((e) => e.type === 'SignalReview' && (e.data.candidate_id === c.id || e.data.candidate_id === c.data.id));
    if (rev) return rev.data.verdict;
    if (evs.some((e) => e.type === 'JobExpired' && e.causes.includes(c.id))) return 'expired (skip)';
    return 'none';
  };
  const skipped = [];
  for (const c of evs.filter((e) => e.type === 'SetupCandidate' && !taken.has(e.id)).slice(0, 30)) {
    const b = bars.get(c.data.instrument);
    const w = b ? whatIf(c.data, b) : { result_r: null, exit_reason: 'no bars' };
    skipped.push({ ref: c.id, instrument: c.data.instrument, dir: c.data.dir, review: reviewOf(c), ...w });
  }
  const blocked = evs.filter((e) => e.type === 'SetupBlocked').length;

  const deskB = block(desk), rulesB = block(rules.map((r) => r.result_r));
  return {
    period, from, to, sessions,
    desk: deskB,
    rules_only: { ...rulesB, days: rules },
    never_trade: { trades: 0, total_r: 0 },
    review_edge_r: Number((deskB.total_r - rulesB.total_r).toFixed(2)),
    skipped_setups: skipped,
    blocked_by_code: blocked,
    ...(missing.size ? { no_bars_for: [...missing] } : {}),
    ...(noData.length ? { days_without_bars: noData } : {}),
    note: 'R multiples without fees. Rules only uses code\'s zone hint instead of the Chart Analyst and ignores the plan and news blackouts.',
    caution: sessions < 20 ? `Only ${sessions} session(s): not enough to judge the strategy (20 at least).` : undefined,
  };
}

module.exports = { evaluate, periodRange, lastWeekdayOfMonth, weekdaysIn, whatIf, maxDrawdown };
