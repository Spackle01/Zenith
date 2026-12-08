'use strict';
// Chart analysis for the desk, all pure functions over bars { t (ms, bar start), o, h, l, c, v }, oldest first.
// Code counts and measures; the agents judge. Zones here are *candidates*: the Chart Analyst rates and keeps them.
//   profile      volume per price for one day (each bar's volume spread evenly over its range)
//   zones        short, thick volume nodes from daily profiles, merged across days (strategy §5)
//   fvgs         open three-candle gaps above a minimum size (§5, Tagebuch §15)
//   structure    swing highs and lows, trend, last break of structure or change of character (smart-money-concepts)
//   brief        all of it for one instrument as compact JSON, with ids Z*, F*, R* the agents cite

const { RULEBOOK } = require('./rulebook.cjs');

const MIN = 60000, DAY = 86400000;

function resample(bars, minutes) {
  const span = minutes * MIN, out = [];
  let cur = null;
  for (const b of bars) {
    const k = Math.floor(b.t / span) * span;
    if (!cur || cur.t !== k) { cur = { t: k, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v || 0 }; out.push(cur); }
    else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v || 0; }
  }
  return out;
}

// Wilder's ATR over the last bars; null with too few bars.
function atr(bars, n = 14) {
  if (bars.length < 2) return null;
  let a = null;
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i], p = bars[i - 1].c;
    const tr = Math.max(b.h - b.l, Math.abs(b.h - p), Math.abs(b.l - p));
    a = a === null ? tr : i <= n ? (a * (i - 1) + tr) / i : (a * (n - 1) + tr) / n;
  }
  return a;
}

// A "nice" price step: 1, 2, 2.5 or 5 times a power of ten.
function niceStep(x) {
  if (!(x > 0)) return 0.01;
  const p = Math.pow(10, Math.floor(Math.log10(x))), m = x / p;
  return (m < 1.5 ? 1 : m < 2.25 ? 2 : m < 3.5 ? 2.5 : m < 7.5 ? 5 : 10) * p;
}
// Ids the agents cite (Z1, F2, R3). Sequential per call by default; desk/market.cjs passes a registry that keeps an
// id for the same zone, gap or level all day, so a ChartAnalysis written at prep still matches the entry brief.
function seqIds() {
  const seen = new Map(), n = {};
  return (prefix, key) => { const k = prefix + '|' + key; if (!seen.has(k)) { n[prefix] = (n[prefix] || 0) + 1; seen.set(k, `${prefix}${n[prefix]}`); } return seen.get(k); };
}
const median = (xs) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r = (x, step) => Math.round(x / step) * step;
const fix = (x, tick) => Number(r(x, tick).toFixed(Math.max(0, Math.ceil(-Math.log10(tick)))));

// Volume per price bin for a set of bars (one day).
function profile(bars, step) {
  const vol = new Map();
  let total = 0;
  for (const b of bars) {
    const v = b.v || 0;
    if (!(v > 0)) continue;
    const lo = Math.floor(b.l / step), hi = Math.floor(b.h / step), n = hi - lo + 1;
    for (let k = lo; k <= hi; k++) vol.set(k, (vol.get(k) || 0) + v / n);
    total += v;
  }
  const keys = [...vol.keys()].sort((a, b) => a - b);
  if (!keys.length) return { step, bins: [], total: 0, poc: null, vah: null, val: null };
  const bins = [];
  for (let k = keys[0]; k <= keys[keys.length - 1]; k++) bins.push({ k, v: vol.get(k) || 0 });
  let pi = 0;
  bins.forEach((x, i) => { if (x.v > bins[pi].v) pi = i; });
  // Value area: grow from the POC towards the larger neighbour until 70 % of the volume is inside.
  let lo = pi, hi = pi, inside = bins[pi].v;
  while (inside < total * 0.7 && (lo > 0 || hi < bins.length - 1)) {
    const up = hi < bins.length - 1 ? bins[hi + 1].v : -1, dn = lo > 0 ? bins[lo - 1].v : -1;
    if (up >= dn) { hi++; inside += up; } else { lo--; inside += dn; }
  }
  return { step, bins, total, poc: (bins[pi].k + 0.5) * step, vah: (bins[hi].k + 1) * step, val: bins[lo].k * step };
}

// Short, thick volume nodes in one profile: a local peak and the bins around it with at least half its volume.
function nodes(prof) {
  const b = prof.bins, out = [];
  if (b.length < 5) return out;
  const med = median(b.map((x) => x.v).filter((v) => v > 0)) || 1;
  for (let i = 1; i < b.length - 1; i++) {
    if (!(b[i].v >= b[i - 1].v && b[i].v > b[i + 1].v)) continue;
    let lo = i, hi = i;
    while (lo > 0 && b[lo - 1].v >= b[i].v * 0.5) lo--;
    while (hi < b.length - 1 && b[hi + 1].v >= b[i].v * 0.5) hi++;
    const width = hi - lo + 1;
    let sum = 0; for (let k = lo; k <= hi; k++) sum += b[k].v;
    const density = sum / width / med;
    // "Short" relative to the day's range and "thick" against the day's typical bin (strategy §5).
    if (width <= Math.max(3, Math.round(b.length * 0.22)) && density >= 1.5) {
      out.push({ lo: b[lo].k * prof.step, hi: (b[hi].k + 1) * prof.step, width, density, peak: b[i].v });
    }
    i = hi;
  }
  return out;
}

// Candidate zones from daily profiles over the lookback, merged across days, with touches and turns since.
// Only finished days form zones (before `formBefore`), so a zone keeps its shape and id through the session.
function zones(bars5, { step, atr15, price, maxEach = 6, now = Infinity, formBefore = Infinity, ids = seqIds() } = {}) {
  const byDay = new Map();
  for (const b of bars5) { const d = Math.floor(b.t / DAY); if (d * DAY >= formBefore) continue; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(b); }
  const days = [...byDay.keys()].sort((a, b) => a - b);
  let cand = [];
  for (const d of days) for (const n of nodes(profile(byDay.get(d), step))) cand.push({ ...n, day: d, seen: 1 });
  // Merge nodes that overlap by half of the smaller one; keep the narrower, denser shape, count the days seen.
  cand.sort((a, b) => a.lo - b.lo);
  const merged = [];
  for (const z of cand) {
    const m = merged.find((x) => Math.min(x.hi, z.hi) - Math.max(x.lo, z.lo) >= 0.5 * Math.min(x.hi - x.lo, z.hi - z.lo));
    if (!m) { merged.push({ ...z }); continue; }
    m.seen += 1;
    if (z.density / z.width > m.density / m.width) { m.lo = z.lo; m.hi = z.hi; m.width = z.width; m.density = z.density; }
    m.day = Math.max(m.day, z.day);
  }
  // Touches since the zone formed, and turns: a touch followed by a move of at least one ATR(15m) away within an hour.
  const away = atr15 || 0;
  for (const z of merged) {
    let touches = 0, turns = 0, inTouch = false;
    for (let i = 0; i < bars5.length; i++) {
      const b = bars5[i];
      if (b.t < (z.day + 1) * DAY || b.t > now) continue;
      const hit = b.l <= z.hi && b.h >= z.lo;
      if (hit && !inTouch) {
        touches++;
        const ahead = bars5.slice(i + 1, i + 13);
        if (away > 0 && ahead.some((x) => x.h >= z.hi + away || x.l <= z.lo - away)) turns++;
      }
      inTouch = hit;
    }
    z.touches = touches; z.turns = turns;
  }
  const above = merged.filter((z) => z.lo > price).sort((a, b) => a.lo - b.lo).slice(0, maxEach);
  const below = merged.filter((z) => z.hi < price).sort((a, b) => b.hi - a.hi).slice(0, maxEach);
  const at = merged.filter((z) => z.lo <= price && z.hi >= price);
  const list = [...above, ...at, ...below].sort((a, b) => b.hi - a.hi);
  const medW = median(list.map((z) => z.width)) || 1;
  return list.map((z) => {
    // Code's first guess at quality, for the Chart Analyst to confirm or overrule.
    let hint = 3;
    if (z.width <= medW && z.density >= 2.5) hint++;
    if (z.turns >= 2) hint++;
    if (z.width > medW * 1.6 || z.density < 1.8) hint--;
    if (z.touches >= 6) hint--;
    return { id: ids('Z', `${z.lo.toFixed(6)}:${z.hi.toFixed(6)}`), lo: z.lo, hi: z.hi, side: z.lo > price ? 'above' : z.hi < price ? 'below' : 'at', width_bins: z.width, density: Number(z.density.toFixed(2)), days_seen: z.seen, formed: new Date(z.day * DAY).toISOString().slice(0, 10), touches: z.touches, turns: z.turns, hint: Math.max(1, Math.min(5, hint)) };
  });
}

// Open fair value gaps on one timeframe, at least `minSize` tall.
function fvgs(bars, minSize, tf) {
  const out = [];
  for (let i = 2; i < bars.length; i++) {
    const a = bars[i - 2], c = bars[i];
    let g = null;
    if (a.h < c.l && c.l - a.h >= minSize) g = { kind: 'bull', lo: a.h, hi: c.l };
    else if (a.l > c.h && a.l - c.h >= minSize) g = { kind: 'bear', lo: c.h, hi: a.l };
    if (!g) continue;
    let filled = false;
    for (let k = i + 1; k < bars.length; k++) { if ((g.kind === 'bull' && bars[k].l <= g.lo) || (g.kind === 'bear' && bars[k].h >= g.hi)) { filled = true; break; } }
    if (!filled) out.push({ ...g, tf, t: bars[i - 1].t });
  }
  return out;
}

// Swing highs and lows (n bars each side), trend from the last two of each, and the last BOS or CHoCH on a close.
function structure(bars, n = 3) {
  const sw = [];
  for (let i = n; i < bars.length - n; i++) {
    const win = bars.slice(i - n, i + n + 1);
    if (bars[i].h === Math.max(...win.map((b) => b.h))) sw.push({ kind: 'high', p: bars[i].h, t: bars[i].t, i });
    if (bars[i].l === Math.min(...win.map((b) => b.l))) sw.push({ kind: 'low', p: bars[i].l, t: bars[i].t, i });
  }
  const highs = sw.filter((s) => s.kind === 'high'), lows = sw.filter((s) => s.kind === 'low');
  let trend = 'range';
  if (highs.length >= 2 && lows.length >= 2) {
    const [h1, h2] = highs.slice(-2), [l1, l2] = lows.slice(-2);
    if (h2.p > h1.p && l2.p > l1.p) trend = 'up';
    else if (h2.p < h1.p && l2.p < l1.p) trend = 'down';
  }
  // Walk forward: a close beyond the last swing is BOS with the trend, CHoCH against it.
  let last = null, dir = 'range', lastHigh = null, lastLow = null, si = 0;
  const swByI = [...sw].sort((a, b) => a.i - b.i);
  for (let i = 0; i < bars.length; i++) {
    while (si < swByI.length && swByI[si].i + n <= i) { const s = swByI[si++]; if (s.kind === 'high') lastHigh = s; else lastLow = s; }
    const c = bars[i].c;
    if (lastHigh && c > lastHigh.p) { last = { kind: dir === 'down' ? 'CHoCH' : 'BOS', dir: 'up', level: lastHigh.p, t: bars[i].t }; dir = 'up'; lastHigh = null; }
    else if (lastLow && c < lastLow.p) { last = { kind: dir === 'up' ? 'CHoCH' : 'BOS', dir: 'down', level: lastLow.p, t: bars[i].t }; dir = 'down'; lastLow = null; }
  }
  return { trend, last, swing_high: highs.length ? highs[highs.length - 1].p : null, swing_low: lows.length ? lows[lows.length - 1].p : null };
}

// How many of the latest bars sit in a tight range (≤ 1.5 × ATR from top to bottom).
function sidewaysRun(bars, a) {
  if (!a || bars.length < 2) return 0;
  let hi = -Infinity, lo = Infinity, n = 0;
  for (let i = bars.length - 1; i >= 0; i--) {
    hi = Math.max(hi, bars[i].h); lo = Math.min(lo, bars[i].l);
    if (hi - lo > 1.5 * a) break;
    n++;
  }
  return n;
}

function roundLevels(price, step, each = 2) {
  const base = Math.floor(price / step) * step, out = [];
  for (let k = -each + 1; k <= each; k++) out.push(base + k * step);
  return out.sort((a, b) => b - a);
}

const closedOnly = (bars, minutes, now) => bars.filter((b) => b.t + minutes * MIN <= now);
const iso = (t) => new Date(t).toISOString().slice(0, 16) + 'Z';

// The chart brief for one instrument. variant 'prep' (15m context) or 'entry' (adds the last 5m bars).
function brief({ instrument, inst, bars5, now, variant = 'prep', ids = seqIds() }) {
  const b5 = closedOnly(bars5, 5, now);
  if (b5.length < 200) return { ok: false, error: 'Not enough bars for a brief.' };
  const tick = inst.tick, P = (x) => (x === null || x === undefined ? null : fix(x, tick));
  const b15 = resample(b5, 15), b60 = resample(b5, 60), b240 = resample(b5, 240);
  const last = b5[b5.length - 1], price = last.c;
  const atr5 = atr(b5.slice(-200)), atr15 = atr(b15.slice(-200));
  const dayRanges = [];
  const byDay = new Map(); for (const b of b5) { const d = Math.floor(b.t / DAY); const x = byDay.get(d) || { h: -Infinity, l: Infinity }; x.h = Math.max(x.h, b.h); x.l = Math.min(x.l, b.l); byDay.set(d, x); }
  for (const x of byDay.values()) dayRanges.push(x.h - x.l);
  const step = Math.max(tick, niceStep(median(dayRanges) / 60));
  const today = Math.floor(last.t / DAY);
  const zs = zones(b5, { step, atr15, price, now, formBefore: today * DAY, ids }).map((z) => ({ ...z, lo: P(z.lo), hi: P(z.hi) }));
  const minF = (RULEBOOK.minFvgAtr || 0.15);
  const gaps = [...fvgs(b15.slice(-400), minF * (atr15 || 0), '15m'), ...fvgs(b60.slice(-300), minF * (atr(b60.slice(-200)) || 0), '1h')]
    .sort((a, b) => Math.abs((a.lo + a.hi) / 2 - price) - Math.abs((b.lo + b.hi) / 2 - price)).slice(0, 8)
    .sort((a, b) => b.hi - a.hi)
    .map((g) => ({ id: ids('F', `${g.tf}:${g.t}:${g.kind}`), kind: g.kind, tf: g.tf, lo: P(g.lo), hi: P(g.hi), mid: P((g.lo + g.hi) / 2), formed: iso(g.t) }));
  // Levels: round numbers, the previous day's high and low and its profile.
  const days = [...byDay.keys()].sort((a, b) => a - b);
  const prevDay = days.filter((d) => d < today).pop();
  const prevBars = prevDay === undefined ? [] : b5.filter((b) => Math.floor(b.t / DAY) === prevDay);
  const prevProf = prevBars.length ? profile(prevBars, step) : null;
  const lv = [];
  for (const p of roundLevels(price, inst.round)) lv.push({ kind: 'round', p: P(p) });
  if (prevBars.length) {
    lv.push({ kind: 'prev_high', p: P(Math.max(...prevBars.map((b) => b.h))) }, { kind: 'prev_low', p: P(Math.min(...prevBars.map((b) => b.l))) });
    if (prevProf.poc !== null) lv.push({ kind: 'prev_poc', p: P(prevProf.poc) }, { kind: 'prev_vah', p: P(prevProf.vah) }, { kind: 'prev_val', p: P(prevProf.val) });
  }
  const levels = lv.sort((a, b) => b.p - a.p).map((x) => ({ id: ids('R', `${x.kind}:${x.p}`), ...x }));
  const bar = (b) => [iso(b.t), P(b.o), P(b.h), P(b.l), P(b.c), Math.round(b.v || 0)]; // as bar_columns names them
  const out = {
    ok: true, instrument, variant, as_of: iso(last.t + 5 * MIN), price: P(price), tick,
    atr: { '5m': P(atr5), '15m': P(atr15) }, profile_step: step,
    zones: zs, fvgs: gaps, levels,
    structure: { '15m': structure(b15.slice(-160)), '1h': structure(b60.slice(-160)), '4h': structure(b240.slice(-120)) },
    sideways_15m: sidewaysRun(b15, atr15),
    bar_columns: ['t', 'o', 'h', 'l', 'c', 'v'],
    bars_15m: b15.slice(-12).map(bar),
    data_note: inst.kind === 'stock' ? 'IEX volume: a slice of the market; judge zone shape, not size. No footprint.' : 'Crypto volume from Alpaca only. No footprint.',
  };
  for (const tf of ['15m', '1h', '4h']) { const s = out.structure[tf]; s.swing_high = P(s.swing_high); s.swing_low = P(s.swing_low); if (s.last) s.last = { ...s.last, level: P(s.last.level), t: iso(s.last.t) }; }
  if (variant === 'entry') out.bars_5m = b5.slice(-12).map(bar);
  return out;
}

module.exports = { resample, atr, niceStep, profile, nodes, zones, fvgs, structure, sidewaysRun, roundLevels, brief, closedOnly, seqIds, median, MIN, DAY };
