'use strict';
// The rules engine for entries, all pure: the two-candle signal, stop and target, the risk gate, ranking,
// scenario invalidation, the observed (simulated) trade, and a rules-only replay of a past day.
// Numbers come from the rulebook (strategy §7–§10, plan 03 §13 defaults). Models judge; this code enforces.

const chart = require('./chart.cjs');
const { RULEBOOK, lotsFor, entryClock, windowsOn, berlin } = require('./rulebook.cjs');

const MIN = 60000;
const round = (x, tick) => Number((Math.round(x / tick) * tick).toFixed(Math.max(0, Math.ceil(-Math.log10(tick)))));

// "Kräftig": close beyond the zone edge by ≥ 25 % of the zone height, body ≥ 60 % of the range, range ≥ 1.0 × ATR(5m),
// close in the outer 25 % of the bar. All four must hold.
function strong(c2, zone, dir, atr5) {
  const S = RULEBOOK.strong, range = c2.h - c2.l, height = Math.max(zone.hi - zone.lo, 1e-9);
  const beyond = dir === 'long' ? c2.c - zone.hi : zone.lo - c2.c;
  const checks = {
    direction: dir === 'long' ? c2.c > c2.o : c2.c < c2.o,
    beyond_zone: beyond >= S.beyondZonePct * height,
    body: range > 0 && Math.abs(c2.c - c2.o) >= S.bodyPct * range,
    range: !!atr5 && range >= S.rangeAtr * atr5,
    close_outer: range > 0 && (dir === 'long' ? c2.h - c2.c : c2.c - c2.l) <= S.closeOuterPct * range,
  };
  return { ok: Object.values(checks).every(Boolean), checks };
}

const inside = (c, z) => c >= z.lo && c <= z.hi;

// Stop at the zone's far edge (plus the rulebook buffer). Target: the next kept zone's near edge in the trade
// direction; the middle of an open FVG instead only when that zone is farther than 2.5 × ATR(15m) and the FVG lies
// between (plan 03 §13). No zone and no FVG: no target, no trade.
function stopFor(dir, zone, inst) {
  const buf = RULEBOOK.stopBufferTicks * inst.tick;
  return round(dir === 'long' ? zone.lo - buf : zone.hi + buf, inst.tick);
}
function targetFor(dir, entry, zone, zones, fvgs, atr15, inst) {
  const ahead = zones.filter((z) => z.id !== zone.id && (dir === 'long' ? z.lo > entry : z.hi < entry))
    .sort((a, b) => (dir === 'long' ? a.lo - b.lo : b.hi - a.hi));
  const next = ahead[0] ? (dir === 'long' ? ahead[0].lo : ahead[0].hi) : null;
  const gaps = (fvgs || []).filter((g) => (dir === 'long' ? g.mid > entry : g.mid < entry) && (next === null || (dir === 'long' ? g.mid < next : g.mid > next)))
    .sort((a, b) => Math.abs(a.mid - entry) - Math.abs(b.mid - entry));
  if (next !== null && !(atr15 && Math.abs(next - entry) > 2.5 * atr15 && gaps.length)) return { price: round(next, inst.tick), from: ahead[0].id };
  if (gaps.length) return { price: round(gaps[0].mid, inst.tick), from: gaps[0].id };
  return null;
}

// The risk gate. A dry run for the reviewer and the scanner, and the final check on a take. Never sends anything.
function riskCheck({ cand, state, now, inst, direct = false }) {
  const reasons = [];
  const clock = entryClock(now);
  if (!direct && !clock.ok) reasons.push(`clock: ${clock.why}`);
  if (state.risk !== 'ACTIVE') reasons.push(`desk is ${state.risk}`);
  const bl = (state.blackouts || []).find((b) => Date.parse(b.from) <= now && now < Date.parse(b.to));
  if (bl) reasons.push(`blackout until ${bl.to.slice(11, 16)}Z (${bl.reason})`);
  const openCount = (state.observed || []).filter((p) => p.status === 'open').length;
  if (direct) {
    if (openCount >= 1) reasons.push('already holding an open position');
  } else if (state.trades >= 1) {
    reasons.push('one trade per day: today\'s trade is used');
  }
  if (inst && inst.kind === 'crypto' && cand.dir === 'short' && state.mode === 'paper') {
    reasons.push('Alpaca paper does not support shorting crypto');
  }
  const age = (now - Date.parse(cand.closed_at || new Date(now).toISOString())) / 1000;
  const maxAge = direct ? 180 : RULEBOOK.signalValidS;
  if (Number.isFinite(age) && age > maxAge) reasons.push(`signal expired (${Math.round(age)} s old, limit ${maxAge} s)`);
  const risk = Math.abs(cand.entry - cand.stop), reward = Math.abs(cand.target - cand.entry);
  const rr = risk > 0 ? reward / risk : 0;
  if (!(risk > 0)) reasons.push('invalid stop distance');
  if (cand.dir === 'long' && !(cand.stop < cand.entry && cand.target > cand.entry)) reasons.push('long requires stop < entry < target');
  if (cand.dir === 'short' && !(cand.stop > cand.entry && cand.target < cand.entry)) reasons.push('short requires target < entry < stop');
  if (!(rr >= RULEBOOK.minRR)) reasons.push(`R:R ${rr.toFixed(2)} below ${RULEBOOK.minRR}`);
  const ticks = inst && inst.tickEq ? Math.round(risk / inst.tickEq) : 50;
  let lots = lotsFor(ticks);
  if (!lots) {
    if (direct && risk > 0) lots = 1;
    else reasons.push(`range ${ticks} ticks is over the lot table (max 215)`);
  }
  let left = null;
  if (!direct && clock.ok) {
    left = Math.round((clock.window.timeExit - now) / MIN);
    if (left < 10) reasons.push(`only ${left} min to the time exit`);
    else if (cand.atr5 && reward > (left / 5) * cand.atr5) reasons.push('target not reachable before the time exit at the normal 5m pace');
  }
  if (cand.in_plan === false) reasons.push('not in the session plan');
  return { verdict: reasons.length ? 'BLOCK' : 'PASS', reasons, rr: Number(rr.toFixed(2)), range_ticks: ticks, lots, minutes_to_time_exit: left, mode: state.mode || 'observe' };
}

// Plan scenarios for one instrument, joined with the analysis: [{ rank, dir, zones: [zone…] }].
function planned(symbol, plan, analysis, brief) {
  if (!plan || !analysis) return [];
  const kept = new Map(analysis.zones.filter((z) => z.keep).map((z) => [z.id, z]));
  const watch = (plan.watch_zones || []).filter((w) => w.instrument === symbol && kept.has(w.id)).map((w) => w.id);
  const geo = new Map(brief.zones.map((z) => [z.id, z]));
  const out = [];
  for (const s of plan.scenarios.filter((x) => x.instrument === symbol)) {
    const sc = analysis.scenarios.find((x) => x.rank === s.rank);
    if (!sc || sc.kind === 'sideways') continue; // no entries in a sideways phase (Tagebuch §12)
    const ids = sc.trigger_zone ? (watch.includes(sc.trigger_zone) || !watch.length ? [sc.trigger_zone] : []) : watch;
    const zones = ids.filter((id) => kept.has(id) && geo.has(id)).map((id) => ({ ...geo.get(id), quality: kept.get(id).quality }));
    if (zones.length) out.push({ rank: sc.rank, prob: sc.prob, dir: sc.kind === 'up' ? 'long' : 'short', zones, invalidation: sc.invalidation });
  }
  return out;
}

// Candidates at the close of the last bar in `bars5` (closed bars only).
function scan({ symbol, inst, bars5, brief, plan, analysis }) {
  if (bars5.length < 20 || !brief || !brief.ok) return [];
  const c1 = bars5[bars5.length - 2], c2 = bars5[bars5.length - 1];
  const atr5 = chart.atr(bars5.slice(-200)), atr15 = brief.atr && brief.atr['15m'];
  const keptZones = brief.zones.filter((z) => analysis.zones.some((k) => k.id === z.id && k.keep));
  const out = [];
  for (const sc of planned(symbol, plan, analysis, brief)) {
    for (const zone of sc.zones) {
      if (!inside(c1.c, zone)) continue;
      const st = strong(c2, zone, sc.dir, atr5);
      if (!st.ok) continue;
      const entry = c2.c, stop = stopFor(sc.dir, zone, inst);
      const tgt = targetFor(sc.dir, entry, zone, keptZones, brief.fvgs, atr15, inst);
      if (!tgt) { out.push({ blocked: true, instrument: symbol, dir: sc.dir, zone_id: zone.id, why: 'no target: no kept zone or open FVG ahead' }); continue; }
      const risk = Math.abs(entry - stop), rr = risk > 0 ? Math.abs(tgt.price - entry) / risk : 0;
      const htf = brief.structure['1h'].trend === (sc.dir === 'long' ? 'up' : 'down') ? 1 : 0;
      out.push({
        instrument: symbol, dir: sc.dir, zone_id: zone.id, zone: { lo: zone.lo, hi: zone.hi }, scenario_rank: sc.rank,
        candle1: { t: new Date(c1.t).toISOString(), o: c1.o, h: c1.h, l: c1.l, c: c1.c },
        candle2: { t: new Date(c2.t).toISOString(), o: c2.o, h: c2.h, l: c2.l, c: c2.c },
        strong: st.checks, entry, stop, target: tgt.price, target_from: tgt.from,
        rr: Number(rr.toFixed(2)), range_ticks: Math.round(risk / inst.tickEq), atr5: atr5 ? Number(atr5.toFixed(4)) : null,
        htf_agrees: !!htf, score: Number(((zone.quality || 3) + rr + htf).toFixed(2)),
        closed_at: new Date(c2.t + 5 * MIN).toISOString(), in_plan: true,
      });
    }
  }
  return out;
}

// One clear winner, or none when the best two are within 10 % or point opposite ways (strategy §7).
function rank(cands) {
  const list = cands.filter((c) => !c.blocked).sort((a, b) => b.score - a.score);
  if (!list.length) return { winner: null, why: 'no candidate' };
  if (list.length > 1) {
    const [a, b] = list;
    if (a.dir !== b.dir) return { winner: null, why: 'the best two point opposite ways', runners: list };
    if (b.score >= a.score * 0.9) return { winner: null, why: 'the best two are within 10 %', runners: list };
  }
  return { winner: list[0], runners: list.slice(1) };
}

// "15m close below Z3", "close above 612.5": the parts code can check. Anything else stays with the analyst.
function parseInvalidation(text) {
  const m = /close\s+(below|above|under|over)\s+(?:the\s+)?(?:zone\s+)?(Z\d+|F\d+|R\d+|\d+(?:\.\d+)?)/i.exec(String(text || ''));
  if (!m) return null;
  return { side: /below|under/i.test(m[1]) ? 'below' : 'above', ref: m[2].toUpperCase().startsWith('Z') || /^[FR]\d+$/i.test(m[2]) ? m[2].toUpperCase() : Number(m[2]) };
}
function invalidated(inv, close15, brief) {
  if (!inv) return false;
  let level = typeof inv.ref === 'number' ? inv.ref : null;
  if (level === null) {
    const z = brief.zones.find((x) => x.id === inv.ref), f = brief.fvgs.find((x) => x.id === inv.ref), r = brief.levels.find((x) => x.id === inv.ref);
    if (z) level = inv.side === 'below' ? z.lo : z.hi;
    else if (f) level = inv.side === 'below' ? f.lo : f.hi;
    else if (r) level = r.p;
  }
  if (level === null) return false;
  return inv.side === 'below' ? close15 < level : close15 > level;
}

// An observed trade (Observe mode): code moves it bar by bar like the live trade manager would.
// 1/3 of the target distance: stop to break-even; 2/3: stop to +1/3; time exit; stop wins a bar that hits both.
function openObserved(cand, at) {
  return { id: `obs_${cand.instrument.replace('/', '')}_${Date.parse(cand.closed_at)}`, instrument: cand.instrument, dir: cand.dir, entry: cand.entry, stop: cand.stop, stop0: cand.stop, target: cand.target, opened_at: new Date(at).toISOString(), status: 'open', moves: [] };
}
function stepObserved(pos, bar, timeExit) {
  if (pos.status !== 'open') return pos;
  const p = { ...pos, moves: pos.moves.slice() }, long = p.dir === 'long', dist = Math.abs(p.target - p.entry);
  const hitStop = long ? bar.l <= p.stop : bar.h >= p.stop;
  const hitTarget = long ? bar.h >= p.target : bar.l <= p.target;
  if (hitStop) return { ...p, status: 'closed', exit: p.stop, exit_reason: p.stop === p.stop0 ? 'stop' : 'protected stop', closed_at: new Date(bar.t + 5 * MIN).toISOString() };
  if (hitTarget) return { ...p, status: 'closed', exit: p.target, exit_reason: 'target', closed_at: new Date(bar.t + 5 * MIN).toISOString() };
  const best = long ? bar.h - p.entry : p.entry - bar.l;
  const lock = (to, why) => { const better = long ? to > p.stop : to < p.stop; if (better) { p.stop = to; p.moves.push({ t: new Date(bar.t).toISOString(), stop: to, why }); } };
  if (best >= dist * 2 / 3) lock(long ? p.entry + dist / 3 : p.entry - dist / 3, '2/3 reached: stop to +1/3');
  else if (best >= dist / 3) lock(p.entry, '1/3 reached: stop to break-even');
  if (timeExit && bar.t + 5 * MIN >= timeExit) return { ...p, status: 'closed', exit: bar.c, exit_reason: 'time exit', closed_at: new Date(bar.t + 5 * MIN).toISOString() };
  return p;
}
const resultR = (pos) => (pos.status === 'closed' ? Number((((pos.dir === 'long' ? pos.exit - pos.entry : pos.entry - pos.exit)) / Math.abs(pos.entry - pos.stop0)).toFixed(2)) : null);

// Rules-only replay of one past Berlin day: zones from the days before it (code's hint ≥ 3 stands in for the
// analyst's keep), every two-candle signal in the windows with HTF agreement, the first gate PASS is the trade.
function replayDay({ symbol, inst, bars5, day }) {
  const wins = windowsOn(day);
  if (!wins.length) return { ok: false, error: 'no window that day' };
  const w = wins[0];
  const before = bars5.filter((b) => b.t + 5 * MIN <= w.start);
  const brief = chart.brief({ instrument: symbol, inst, bars5: before, now: w.start, variant: 'prep' });
  if (!brief.ok) return { ok: false, error: brief.error };
  const kept = brief.zones.filter((z) => z.hint >= 3);
  const day5 = bars5.filter((b) => b.t >= w.start && b.t + 5 * MIN <= w.end);
  const signals = [];
  let trade = null;
  const state = { risk: 'ACTIVE', trades: 0, blackouts: [] };
  for (let i = 1; i < day5.length; i++) {
    const c1 = day5[i - 1], c2 = day5[i];
    if (trade && trade.status === 'open') { trade = stepObserved(trade, c2, w.timeExit); continue; }
    const hist = bars5.filter((b) => b.t <= c2.t);
    const atr5 = chart.atr(hist.slice(-200));
    for (const zone of kept) {
      if (!inside(c1.c, zone)) continue;
      for (const dir of ['long', 'short']) {
        const st = strong(c2, zone, dir, atr5);
        if (!st.ok) continue;
        const entry = c2.c, stop = stopFor(dir, zone, inst), tgt = targetFor(dir, entry, zone, kept, brief.fvgs, brief.atr['15m'], inst);
        const cand = { instrument: symbol, dir, zone_id: zone.id, entry, stop, target: tgt ? tgt.price : entry, closed_at: new Date(c2.t + 5 * MIN).toISOString(), atr5, in_plan: true };
        const htf = brief.structure['1h'].trend === (dir === 'long' ? 'up' : 'down');
        const gate = tgt ? riskCheck({ cand, state, now: c2.t + 5 * MIN + 5000, inst }) : { verdict: 'BLOCK', reasons: ['no target'] };
        if (!htf) gate.reasons = [...(gate.reasons || []), '1h structure disagrees'];
        const pass = gate.verdict === 'PASS' && htf;
        signals.push({ t: new Date(c2.t).toISOString(), berlin: berlin(c2.t).hhmm, dir, zone_id: zone.id, entry, stop, target: cand.target, verdict: pass ? 'PASS' : 'BLOCK', reasons: gate.reasons });
        if (pass && !trade) { trade = openObserved(cand, c2.t + 5 * MIN); state.trades = 1; }
      }
    }
  }
  if (trade && trade.status === 'open' && day5.length) trade = { ...trade, status: 'closed', exit: day5[day5.length - 1].c, exit_reason: 'window end', closed_at: new Date(w.end).toISOString() };
  return {
    ok: true, instrument: symbol, day, window: w.name, zones_used: kept.map((z) => ({ id: z.id, lo: z.lo, hi: z.hi, hint: z.hint })),
    signals: signals.slice(0, 30), trade: trade ? { ...trade, result_r: resultR(trade) } : null,
    note: 'Rules only: code\'s zone hint stands in for the Chart Analyst, no plan, no reviewer, no news blackouts. Fees not included. One day is an anecdote, not evidence.',
  };
}

module.exports = { strong, stopFor, targetFor, riskCheck, planned, scan, rank, parseInvalidation, invalidated, openObserved, stepObserved, resultR, replayDay };
