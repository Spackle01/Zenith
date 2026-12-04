'use strict';
// Market data for the desk: 5m history per instrument (the rulebook's lookback), kept fresh with small top-ups,
// plus the desk's market memory: one id registry per instrument and Berlin day, so Z3 at prep is Z3 at entry.
// `source` is the read-only Alpaca API bound to the paper account (trading-accounts.cjs); tests pass a fake one.

const chart = require('./chart.cjs');
const { RULEBOOK, instrument, berlin } = require('./rulebook.cjs');

const DAY = 86400000, FRESH_MS = 55000, FIVE = 300000, SETTLE_MS = 3000, LATE_MS = 30000;
// The cache holds until the next 5m close: history fetched before a bar closed (plus a few seconds for the feed to
// settle) may hold that bar half-built, so it is fetched again. If the just-closed bar is still missing, it is asked for
// again on each call for half a minute (thin feeds can be late or skip a bar).

function createMarket({ source, now = Date.now }) {
  const hist = new Map(); // symbol -> { bars, at, loading }
  const memory = new Map(); // `${symbol}|${day}` -> ids registry

  function fresh(h) {
    const t = now(), close = Math.floor(t / FIVE) * FIVE, lastT = h.bars.length ? h.bars[h.bars.length - 1].t : 0;
    if (t - h.at >= FRESH_MS || h.at < close + SETTLE_MS) return false;
    return !(lastT < close - FIVE && t - close < LATE_MS);
  }

  async function bars5(symbol) {
    const inst = instrument(symbol);
    if (!inst) return { ok: false, error: `unknown instrument ${symbol}` };
    let h = hist.get(inst.symbol);
    if (h && h.loading) return h.loading;
    if (h && fresh(h)) return { ok: true, bars: h.bars };
    const run = (async () => {
      const t = now();
      const lookback = Math.min(RULEBOOK.lookbackDays, 14);
      const start = h && h.bars.length ? h.bars[h.bars.length - 1].t : t - lookback * DAY;
      const r = await source.bars({ symbol: inst.symbol, timeframe: '5Min', start, end: t, pages: h ? 1 : 2 });
      if (!r || !r.ok) return { ok: false, error: (r && r.error) || 'no data' };
      const old = h ? h.bars.filter((b) => b.t < start) : [];
      const merged = old.concat(r.bars);
      const cut = t - (lookback + 2) * DAY;
      const out = merged.filter((b) => b.t >= cut);
      hist.set(inst.symbol, { bars: out, at: t });
      return { ok: true, bars: out };
    })();
    hist.set(inst.symbol, { ...(h || { bars: [], at: 0 }), loading: run });
    try { return await run; } finally { const x = hist.get(inst.symbol); if (x && x.loading === run) { delete x.loading; if (!x.at) hist.delete(inst.symbol); } }
  }

  function idsFor(symbol) {
    const key = `${symbol}|${berlin(now()).day}`;
    if (!memory.has(key)) {
      for (const k of memory.keys()) if (k.startsWith(symbol + '|')) memory.delete(k);
      memory.set(key, chart.seqIds());
    }
    return memory.get(key);
  }

  async function brief(symbol, variant = 'prep') {
    const inst = instrument(symbol);
    if (!inst) return { ok: false, error: `unknown instrument ${symbol}` };
    const r = await bars5(inst.symbol);
    if (!r.ok) return r;
    return chart.brief({ instrument: inst.symbol, inst, bars5: r.bars, now: now(), variant, ids: idsFor(inst.symbol) });
  }

  function sanitizeBars(raw) {
    if (!Array.isArray(raw) || !raw.length) return [];
    const byT = new Map();
    for (const b of raw) {
      if (!b) continue;
      const t = Number(b.t), o = Number(b.o), h = Number(b.h), l = Number(b.l), c = Number(b.c), v = Number(b.v) || 0;
      if (!Number.isFinite(t) || !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) continue;
      if (o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
      byT.set(t, { t, o, h: Math.max(h, o, c), l: Math.min(l, o, c), c, v: Math.max(0, v) });
    }
    return [...byT.values()].sort((a, b) => a.t - b.t);
  }

  const hist1 = new Map(); // key -> { bars, at }
  const loading1 = new Map(); // key -> in-flight fetch
  const STALE1_MS = 60000;
  async function bars1(symbol, mins = 45, cacheMs = 8000) {
    const inst = instrument(symbol);
    if (!inst) return { ok: false, error: `unknown instrument ${symbol}` };
    const wantMins = Math.max(30, Math.min(10080, Number(mins) || 45));
    const key = `${inst.symbol}|${wantMins}`;
    const t = now();
    const h = hist1.get(key);
    if (h && t - h.at < cacheMs && h.bars.length) return { ok: true, bars: h.bars };
    // Both desks' JEV loops, the scan, the agents' tools and the chart poll ask for the same bars within the same
    // second: one request to Alpaca, shared, instead of one each (which ran into Alpaca's rate limit).
    if (loading1.has(key)) return loading1.get(key);
    const run = (async () => {
      const pages = wantMins > 1440 ? 4 : wantMins > 360 ? 3 : wantMins > 120 ? 2 : 1;
      const r = await source.bars({ symbol: inst.symbol, timeframe: '1Min', start: t - wantMins * 60000, end: t, pages });
      if (!r || !r.ok) {
        // A rate limit or a network blip: bars from the last minute beat no bars (the open trade keeps its management).
        const last = hist1.get(key);
        if (last && last.bars.length && now() - last.at < STALE1_MS) return { ok: true, bars: last.bars, stale: true };
        return { ok: false, error: (r && r.error) || 'no 1m data' };
      }
      const clean = sanitizeBars(r.bars);
      hist1.set(key, { bars: clean, at: t });
      return { ok: true, bars: clean };
    })();
    loading1.set(key, run);
    try { return await run; } finally { if (loading1.get(key) === run) loading1.delete(key); }
  }

  // Sub-minute & live-synced OHLCV candles (5s & 15s + live forming bar for 1m/5m):
  // Incremental historical tick backfill (30s TTL) + ultra-fast live quote/trade tick (~120ms),
  // anchored on 1m bars and chained seamlessly so candles stay aligned, connected, and actively moving.
  const histSec = new Map();    // `${symbol}|${sec}|${mins}` -> { bars, at }
  const histTickAt = new Map(); // symbol -> { at, lastT }
  const liveTicks = new Map();  // symbol -> [{ t, p, s }]
  const liveTickCache = new Map(); // symbol -> { tick, at }

  function isMarketOpen(symbolOrInst, ms = now()) {
    const inst = typeof symbolOrInst === 'string' ? instrument(symbolOrInst) : symbolOrInst;
    if (!inst) return false;
    if (inst.kind === 'crypto') return true;
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(new Date(ms));
      const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
      if (map.weekday === 'Sat' || map.weekday === 'Sun') return false;
      const mins = (Number(map.hour) % 24) * 60 + Number(map.minute);
      return mins >= 9 * 60 + 30 && mins < 16 * 60;
    } catch (e) {
      return false;
    }
  }

  function alpacaFetchCtx() {
    try {
      const trading = require('../../../trading-accounts.cjs');
      const conn = trading && typeof trading.connection === 'function' ? trading.connection('alpaca-paper') : null;
      if (!conn || !conn.data || !conn.headers) return null;
      let fetchFn = typeof fetch === 'function' ? fetch : null;
      try {
        const { net } = require('electron');
        if (net && typeof net.fetch === 'function') fetchFn = net.fetch.bind(net);
      } catch (e) {}
      return fetchFn ? { conn, fetchFn } : null;
    } catch (e) {
      return null;
    }
  }

  async function fetchLiveTick(inst) {
    const t = now();
    const cached = liveTickCache.get(inst.symbol);
    if (cached && t - cached.at < 600) return cached.tick;
    const ctx = alpacaFetchCtx();
    if (!ctx) return null;
    const { conn, fetchFn } = ctx;
    const isCrypto = inst.kind === 'crypto';
    const url = isCrypto
      ? `${conn.data}/v1beta3/crypto/us/latest/quotes?symbols=${encodeURIComponent(inst.symbol)}`
      : `${conn.data}/v2/stocks/trades/latest?symbols=${encodeURIComponent(inst.symbol)}&feed=iex`;
    try {
      const res = await fetchFn(url, { headers: conn.headers, signal: AbortSignal.timeout(3500) });
      if (!res || !res.ok) return null;
      const data = await res.json();
      let tick = null;
      if (isCrypto) {
        const lq = data && data.quotes && data.quotes[inst.symbol];
        if (lq) {
          const bp = Number(lq.bp), ap = Number(lq.ap);
          const mid = (bp > 0 && ap > 0) ? (bp + ap) / 2 : (bp || ap);
          const rawTs = Date.parse(lq.t);
          // Clamp slight clock skew so live crypto quotes always advance the current forming candle smoothly
          const ts = Number.isFinite(rawTs) ? Math.min(t, rawTs) : t;
          if (Number.isFinite(mid) && mid > 0) tick = { t, quoteT: ts, p: mid, s: 0 };
        }
      } else {
        const lt = data && data.trades && data.trades[inst.symbol];
        if (lt) {
          const px = Number(lt.p);
          const rawTs = Date.parse(lt.t);
          const open = isMarketOpen(inst, t);
          const ts = open ? t : (Number.isFinite(rawTs) ? Math.min(t, rawTs) : t);
          if (Number.isFinite(px) && px > 0) tick = { t: ts, quoteT: Number.isFinite(rawTs) ? rawTs : ts, p: px, s: Number(lt.s) || 0 };
        }
      }
      if (tick) liveTickCache.set(inst.symbol, { tick, at: t });
      return tick;
    } catch (e) {
      return null;
    }
  }

  async function liveTick(symbol) {
    const inst = instrument(symbol);
    if (!inst) return null;
    return fetchLiveTick(inst);
  }

  async function fetchHistoricalTicks(inst, startMs, endMs) {
    const t = now();
    const meta = histTickAt.get(inst.symbol);
    // Backfill historical trades at most once every 30s (or incrementally after initial load)
    if (meta && t - meta.at < 30000) return [];
    const ctx = alpacaFetchCtx();
    if (!ctx) return [];
    const { conn, fetchFn } = ctx;
    const isCrypto = inst.kind === 'crypto';
    const effStart = (meta && meta.lastT && meta.lastT > startMs) ? (meta.lastT - 5000) : startMs;
    const q = new URLSearchParams({
      symbols: inst.symbol,
      start: new Date(effStart).toISOString(),
      end: new Date(endMs).toISOString(),
      limit: meta ? '1000' : '3000',
      sort: 'desc',
    });
    if (!isCrypto) q.set('feed', 'iex');
    const url = `${conn.data}${isCrypto ? '/v1beta3/crypto/us/trades' : '/v2/stocks/trades'}?${q}`;
    try {
      const res = await fetchFn(url, { headers: conn.headers, signal: AbortSignal.timeout(6000) });
      if (!res || !res.ok) return [];
      const data = await res.json();
      const rawTrades = (data && data.trades && data.trades[inst.symbol]) || [];
      const ticks = [];
      let maxT = meta ? meta.lastT : 0;
      for (const tr of rawTrades) {
        const ts = Date.parse(tr.t);
        const px = Number(tr.p);
        const sz = Number(tr.s) || 0;
        if (Number.isFinite(ts) && Number.isFinite(px) && px > 0) {
          ticks.push({ t: Math.min(t, ts), p: px, s: sz });
          if (ts > maxT) maxT = ts;
        }
      }
      histTickAt.set(inst.symbol, { at: t, lastT: Math.min(t, maxT || t) });
      return ticks;
    } catch (e) {
      return [];
    }
  }

  function chainCandles(sorted, stepMs, maxFillSlots = 24) {
    const out = [];
    for (const cur of sorted) {
      if (out.length) {
        const prev = out[out.length - 1];
        const gapSlots = Math.round((cur.t - prev.t) / stepMs);
        if (gapSlots > 1 && gapSlots <= maxFillSlots) {
          for (let g = 1; g < gapSlots; g++) {
            out.push({ t: prev.t + g * stepMs, o: prev.c, h: prev.c, l: prev.c, c: prev.c, v: 0 });
          }
        }
        const anchor = out[out.length - 1];
        if (cur.t - anchor.t <= stepMs * 2) {
          const o = anchor.c;
          out.push({
            t: cur.t,
            o,
            h: Math.max(cur.h, o, cur.c),
            l: Math.min(cur.l, o, cur.c),
            c: cur.c,
            v: cur.v,
          });
          continue;
        }
      }
      out.push({ t: cur.t, o: cur.o, h: cur.h, l: cur.l, c: cur.c, v: cur.v });
    }
    return out;
  }

  function syncLiveBar(bars, tfMs, tick, marketOpen) {
    if (!Array.isArray(bars) || !bars.length || !tick || !Number.isFinite(tick.p)) return bars || [];
    if (!marketOpen) return bars;
    const out = bars.slice();
    const slotT = Math.floor(tick.t / tfMs) * tfMs;
    const last = out[out.length - 1];
    if (slotT === last.t) {
      out[out.length - 1] = {
        ...last,
        h: Math.max(last.h, tick.p),
        l: Math.min(last.l, tick.p),
        c: tick.p,
      };
    } else if (slotT > last.t) {
      const gap = Math.round((slotT - last.t) / tfMs);
      if (gap > 1 && gap <= 6) {
        for (let g = 1; g < gap; g++) {
          out.push({ t: last.t + g * tfMs, o: last.c, h: last.c, l: last.c, c: last.c, v: 0 });
        }
      }
      const prev = out[out.length - 1];
      out.push({
        t: slotT,
        o: prev.c,
        h: Math.max(prev.c, tick.p),
        l: Math.min(prev.c, tick.p),
        c: tick.p,
        v: tick.s || 0,
      });
    }
    return out;
  }

  async function barsSec(symbol, sec = 5, mins = 45, cacheMs = 900) {
    const inst = instrument(symbol);
    if (!inst) return { ok: false, error: `unknown instrument ${symbol}` };
    const stepSec = sec === 15 ? 15 : 5;
    const stepMs = stepSec * 1000;
    const wantMins = Math.max(15, Math.min(180, Number(mins) || (stepSec === 5 ? 45 : 120)));
    const key = `${inst.symbol}|${stepSec}|${wantMins}`;
    const t = now();
    const cached = histSec.get(key);
    if (cached && t - cached.at < cacheMs && cached.bars.length) {
      return { ok: true, bars: cached.bars, livePrice: cached.livePrice, marketOpen: cached.marketOpen };
    }

    const open = isMarketOpen(inst, t);
    const tickStartMs = t - wantMins * 60000;
    const [r1Init, histTicks, latestTick] = await Promise.all([
      bars1(inst.symbol, Math.max(wantMins, 60), 15000).catch(() => ({ ok: false, bars: [] })),
      fetchHistoricalTicks(inst, tickStartMs, t),
      fetchLiveTick(inst),
    ]);

    // If an equity is viewed after market close / pre-market / weekend, widen 1m lookback up to 5 days so 5s/15s still shows the full recent session
    let raw1m = (r1Init && r1Init.ok && Array.isArray(r1Init.bars)) ? r1Init.bars : [];
    if (inst.kind !== 'crypto' && raw1m.length < 40) {
      const r1Wide = await bars1(inst.symbol, 7200, 30000).catch(() => null);
      if (r1Wide && r1Wide.ok && Array.isArray(r1Wide.bars) && r1Wide.bars.length > raw1m.length) {
        raw1m = r1Wide.bars;
      }
    }

    // Merge historical + fresh live tick into rolling in-memory buffer for this symbol
    const prevBuf = liveTicks.get(inst.symbol) || [];
    const incoming = latestTick ? [...histTicks, latestTick] : histTicks;
    const seen = new Set();
    const mergedTicks = [];
    for (const tk of [...prevBuf, ...incoming]) {
      if (!tk || !Number.isFinite(tk.t) || !Number.isFinite(tk.p) || tk.p <= 0) continue;
      if (tk.t < tickStartMs - 60000) continue;
      const k = `${tk.t}|${tk.p}`;
      if (seen.has(k)) continue;
      seen.add(k);
      mergedTicks.push(tk);
    }
    mergedTicks.sort((a, b) => a.t - b.t);
    liveTicks.set(inst.symbol, mergedTicks.slice(-3000));

    // Anchor window: live markets advance continuously to current clock slot; closed markets show the last full session bars without letting sparse overnight gaps blank out the chart
    const liveSlotNow = Math.floor(t / stepMs) * stepMs;
    const b1 = open
      ? raw1m.filter((b) => b.t >= (liveSlotNow - wantMins * 60000) - 60000 && b.t <= liveSlotNow + 60000)
      : raw1m.slice(-wantMins);
    const anchorEndMs = open
      ? liveSlotNow
      : (b1.length ? b1[b1.length - 1].t + 60000 - stepMs : liveSlotNow);
    const startMs = open
      ? (anchorEndMs - wantMins * 60000)
      : (b1.length ? b1[0].t : anchorEndMs - wantMins * 60000);

    // 1) Seed continuous baseline from 1m bars subdivided across stepSec slots
    const buckets = new Map(); // slotT -> { t, o, h, l, c, v, real }
    const subsPerMin = Math.max(1, Math.round(60 / stepSec));
    for (const b of b1) {
      const bull = b.c >= b.o;
      const w1 = bull ? b.l : b.h;
      const w2 = bull ? b.h : b.l;
      for (let j = 0; j < subsPerMin; j++) {
        const slotT = Math.floor((b.t + j * stepMs) / stepMs) * stepMs;
        if (slotT < startMs || slotT > anchorEndMs) continue;
        const f0 = j / subsPerMin;
        const f1 = (j + 1) / subsPerMin;
        const pt = (f) => {
          if (f <= 0.25) return b.o + (w1 - b.o) * (f / 0.25);
          if (f <= 0.75) return w1 + (w2 - w1) * ((f - 0.25) / 0.5);
          return w2 + (b.c - w2) * ((f - 0.75) / 0.25);
        };
        const o = pt(f0), c = pt(f1);
        const hi = Math.max(o, c, (f0 <= 0.75 && f1 >= 0.75) ? w2 : -Infinity, (f0 <= 0.25 && f1 >= 0.25) ? w1 : -Infinity);
        const lo = Math.min(o, c, (f0 <= 0.25 && f1 >= 0.25) ? w1 : Infinity, (f0 <= 0.75 && f1 >= 0.75) ? w2 : Infinity);
        buckets.set(slotT, { t: slotT, o, h: hi, l: lo, c, v: (b.v || 0) / subsPerMin, real: false });
      }
    }

    // 2) Overlay real tick-level trade & live quote prints directly into exact 5s/15s buckets
    for (const tk of mergedTicks) {
      const slotT = Math.floor(tk.t / stepMs) * stepMs;
      if (slotT < startMs || slotT > anchorEndMs) continue;
      const cur = buckets.get(slotT);
      if (!cur || !cur.real) {
        buckets.set(slotT, { t: slotT, o: tk.p, h: tk.p, l: tk.p, c: tk.p, v: tk.s || 0, real: true });
      } else {
        if (tk.p > cur.h) cur.h = tk.p;
        if (tk.p < cur.l) cur.l = tk.p;
        cur.c = tk.p;
        cur.v += tk.s || 0;
      }
    }

    // 3) Guarantee live forming candle exists at the active clock slot when market is open
    if (open && latestTick && Number.isFinite(latestTick.p)) {
      const cur = buckets.get(liveSlotNow);
      if (!cur || !cur.real) {
        buckets.set(liveSlotNow, { t: liveSlotNow, o: latestTick.p, h: latestTick.p, l: latestTick.p, c: latestTick.p, v: latestTick.s || 0, real: true });
      } else {
        if (latestTick.p > cur.h) cur.h = latestTick.p;
        if (latestTick.p < cur.l) cur.l = latestTick.p;
        cur.c = latestTick.p;
      }
    }

    const sorted = [...buckets.values()].sort((a, b) => a.t - b.t);
    const out = chainCandles(sorted, stepMs, 36).slice(-540);
    if (!out.length) return { ok: false, error: `no ${stepSec}s data` };
    const livePrice = (open && latestTick && Number.isFinite(latestTick.p)) ? latestTick.p : out[out.length - 1].c;
    histSec.set(key, { bars: out, livePrice, marketOpen: open, at: t });
    return { ok: true, bars: out, livePrice, marketOpen: open };
  }

  // Rich chart analytics: moving averages, VWAP, 30m/1h/4h/24h lows & highs, dip/rally spikes, and upside room.
  function chartAnalytics(bars1m, bars5m, livePrice, tick = 0.01) {
    const b1 = Array.isArray(bars1m) ? bars1m : [];
    const b5 = Array.isArray(bars5m) ? bars5m : [];
    const px = Number.isFinite(livePrice) ? livePrice : (b1.length ? b1[b1.length - 1].c : (b5.length ? b5[b5.length - 1].c : null));
    if (!Number.isFinite(px)) return null;
    const dec = Math.max(2, Math.ceil(-Math.log10(tick || 0.01)));
    const fix = (v) => Number(Number(v).toFixed(dec));
    const pctDiff = (a, b) => (b > 0 ? Number((((a - b) / b) * 100).toFixed(2)) : 0);
    const sma = (arr, n) => {
      const s = arr.slice(-n);
      return s.length ? s.reduce((acc, x) => acc + x.c, 0) / s.length : px;
    };
    const ema = (arr, n) => {
      const s = arr.slice(-Math.max(n * 2, n));
      if (!s.length) return px;
      const k = 2 / (n + 1);
      let e = s[0].c;
      for (let i = 1; i < s.length; i++) e = s[i].c * k + e * (1 - k);
      return e;
    };
    const vwap = (arr) => {
      let pv = 0, vv = 0;
      for (const b of arr) {
        const tp = (b.h + b.l + b.c) / 3;
        const v = Math.max(Number(b.v) || 0, 1e-6);
        pv += tp * v;
        vv += v;
      }
      return vv > 0 ? pv / vv : px;
    };
    const winStats = (arr) => {
      if (!arr.length) return { low: fix(px), high: fix(px), pos: 50, mean: fix(px) };
      const lo = Math.min(...arr.map((b) => b.l));
      const hi = Math.max(...arr.map((b) => b.h));
      const mean = arr.reduce((s, b) => s + b.c, 0) / arr.length;
      const span = Math.max(hi - lo, 1e-9);
      const pos = Math.max(0, Math.min(100, Math.round(((px - lo) / span) * 100)));
      return { low: fix(lo), high: fix(hi), pos, mean: fix(mean) };
    };

    const w30m = winStats(b1.length >= 10 ? b1.slice(-30) : b5.slice(-6));
    const w1h = winStats(b1.length >= 25 ? b1.slice(-60) : b5.slice(-12));
    const w4h = winStats(b5.slice(-48));
    const w24h = winStats(b5.slice(-288));

    const sma20_1m = fix(sma(b1.length ? b1 : b5, 20));
    const ema20_5m = fix(ema(b5.length ? b5 : b1, 20));
    const ema20_5m_prev = fix(ema((b5.length > 6 ? b5.slice(0, -3) : b5), 20));
    const ema20_slope_pct = pctDiff(ema20_5m, ema20_5m_prev);
    const sma50_5m = fix(sma(b5.length ? b5 : b1, 50));
    const vwap4h = fix(vwap(b5.slice(-48)));
    const atr15 = chart.atr(chart.resample(b5, 15), 14) || chart.atr(b5, 14) || 0;
    const atr_pct = px > 0 ? Number((atr15 / px).toFixed(5)) : 0;

    // Rule 7 deterministic trend classification (clean, minimal: EMA20 vs SMA50 + VWAP + slope)
    let trend = 'range';
    if (px >= ema20_5m * 0.999 && (ema20_5m >= sma50_5m * 0.999 || ema20_slope_pct > 0.02)) {
      trend = 'up';
    } else if (px <= ema20_5m * 1.001 && ema20_slope_pct < -0.02 && px < vwap4h) {
      trend = 'down';
    }

    const vs_avg_1m_pct = pctDiff(px, sma20_1m);
    const vs_avg_4h_pct = pctDiff(px, w4h.mean);
    const vs_avg_24h_pct = pctDiff(px, w24h.mean);
    const vs_vwap_4h_pct = pctDiff(px, vwap4h);

    const dip_spike_1h_pct = pctDiff(px, w1h.high); // negative when dipped from 1h high
    const dip_spike_4h_pct = pctDiff(px, w4h.high); // negative when dipped from 4h high
    const rebound_from_1h_low_pct = pctDiff(px, w1h.low);
    const refHigh = Math.max(w1h.high, w4h.high);
    const refAvg = Math.max(w4h.mean, w24h.mean);
    const upside_to_avg_pct = Math.max(0, pctDiff(refAvg, px));
    const upside_to_high_pct = Math.max(0, pctDiff(refHigh, px));

    const last3 = b1.slice(-4);
    const last_3m_change_pct = last3.length >= 2 ? pctDiff(last3[last3.length - 1].c, last3[0].c) : 0;

    let signal = 'FAIR_MID';
    if ((w4h.pos <= 32 || w24h.pos <= 35 || vs_avg_4h_pct <= -0.45) && w24h.pos <= 58) {
      signal = 'STRONG_LOW';
    } else if ((w4h.pos <= 48 || w24h.pos <= 46 || w1h.pos <= 38 || vs_avg_4h_pct <= -0.15) && w24h.pos <= 62) {
      signal = 'GOOD_DIP';
    } else if (w4h.pos >= 78 || w24h.pos >= 75 || vs_avg_4h_pct >= 0.8) {
      signal = 'SPIKE_HIGH';
    }

    return {
      signal,
      trend,
      atr_15m: fix(atr15),
      atr_pct,
      live_price: fix(px),
      averages: {
        sma_20_1m: sma20_1m,
        ema_20_5m: ema20_5m,
        ema20_slope_pct,
        sma_50_5m: sma50_5m,
        mean_4h: w4h.mean,
        mean_24h: w24h.mean,
        vwap_4h: vwap4h,
        vs_avg_1m_pct,
        vs_avg_4h_pct,
        vs_avg_24h_pct,
        vs_vwap_4h_pct,
      },
      ranges: {
        low_30m: w30m.low, high_30m: w30m.high, pos_30m_pct: w30m.pos,
        low_1h: w1h.low, high_1h: w1h.high, pos_1h_pct: w1h.pos,
        low_4h: w4h.low, high_4h: w4h.high, pos_4h_pct: w4h.pos,
        low_24h: w24h.low, high_24h: w24h.high, pos_24h_pct: w24h.pos,
      },
      spikes: {
        dip_spike_1h_pct,
        dip_spike_4h_pct,
        rebound_from_1h_low_pct,
        last_3m_change_pct,
        upside_to_avg_pct,
        upside_to_high_pct,
      },
    };
  }

  // Multi-horizon "normal price" baseline from 5m history + live price:
  // tells JEV & agents mathematically whether live price is DISCOUNT_LOW, FAIR_MID, or PREMIUM_HIGH vs normal!
  function normalBaseline(bars5, livePrice, tick = 0.01) {
    const list = Array.isArray(bars5) ? bars5 : [];
    if (list.length < 24 || !Number.isFinite(livePrice)) return null;
    const dec = Math.max(2, Math.ceil(-Math.log10(tick || 0.01)));
    const fix = (v) => Number(Number(v).toFixed(dec));
    const sliceStats = (arr) => {
      if (!arr.length) return null;
      const lo = Math.min(...arr.map((b) => b.l));
      const hi = Math.max(...arr.map((b) => b.h));
      const mean = arr.reduce((s, b) => s + b.c, 0) / arr.length;
      const variance = arr.reduce((s, b) => s + (b.c - mean) ** 2, 0) / arr.length;
      const std = Math.sqrt(variance);
      const span = Math.max(hi - lo, 1e-9);
      const pct = Math.max(0, Math.min(100, Math.round(((livePrice - lo) / span) * 100)));
      const vsPct = Number((((livePrice - mean) / mean) * 100).toFixed(2));
      const z = std > 1e-9 ? Number(((livePrice - mean) / std).toFixed(2)) : 0;
      return { lo: fix(lo), hi: fix(hi), mean: fix(mean), std: fix(std), pct, vsPct, z };
    };

    const s4h = sliceStats(list.slice(-48));   // 48 x 5m = 4 hours
    const s24h = sliceStats(list.slice(-288)); // 288 x 5m = 24 hours
    const s7d = sliceStats(list.slice(-2016)); // 2016 x 5m = 7 days

    // Previous finished day's Volume Profile (VAL / POC / VAH)
    let val_prev = null, poc_prev = null, vah_prev = null;
    try {
      const prevDay = list.slice(-576, -288);
      if (prevDay.length >= 24) {
        const range = Math.max(...prevDay.map((b) => b.h)) - Math.min(...prevDay.map((b) => b.l));
        const step = Math.max(tick || 0.01, chart.niceStep(range / 60));
        const pr = chart.profile(prevDay, step);
        if (pr && Number.isFinite(pr.poc)) {
          val_prev = fix(pr.val);
          poc_prev = fix(pr.poc);
          vah_prev = fix(pr.vah);
        }
      }
    } catch (e) {}

    // Deterministic valuation classification vs normal
    let valuation = 'FAIR_MID';
    const belowVal = val_prev != null && livePrice <= val_prev && (!s24h || s24h.pct <= 55);
    const aboveVah = vah_prev != null && livePrice >= vah_prev && (!s24h || s24h.pct >= 45);
    if ((s24h && (s24h.pct <= 35 || s24h.z <= -0.75)) || (s4h && s4h.pct <= 28 && (!s24h || s24h.pct <= 55)) || belowVal) {
      valuation = 'DISCOUNT_LOW';
    } else if ((s24h && (s24h.pct >= 70 || s24h.z >= 0.80)) || (s4h && s4h.pct >= 78 && s24h && s24h.pct >= 55) || aboveVah) {
      valuation = 'PREMIUM_HIGH';
    }

    return {
      valuation,
      pct_4h: s4h ? s4h.pct : 50,
      low_4h: s4h ? s4h.lo : null,
      high_4h: s4h ? s4h.hi : null,
      vs_normal_4h_pct: s4h ? s4h.vsPct : 0,
      pct_24h: s24h ? s24h.pct : 50,
      mean_24h: s24h ? s24h.mean : null,
      low_24h: s24h ? s24h.lo : null,
      high_24h: s24h ? s24h.hi : null,
      zscore_24h: s24h ? s24h.z : 0,
      vs_normal_24h_pct: s24h ? s24h.vsPct : 0,
      pct_7d: s7d ? s7d.pct : 50,
      val_prev,
      poc_prev,
      vah_prev,
    };
  }

  // Whole-Graph Vision: compact multi-scale visual curves (24h/4h/45m sparklines) + macro structure +
  // explicit Buy/Sell Placement Ladder so BOTH guiding agents (Chart/Lead) and JEV literally SEE the whole graph
  // and exactly where a buy or sell would land before acting!
  function graphVision(bars1m, bars5m, livePrice, { tick = 0.01, steering = null, position = null } = {}) {
    const b1 = Array.isArray(bars1m) ? bars1m : [];
    const b5 = Array.isArray(bars5m) ? bars5m : [];
    const px = Number.isFinite(livePrice) ? livePrice : (b1.length ? b1[b1.length - 1].c : (b5.length ? b5[b5.length - 1].c : null));
    if (!Number.isFinite(px)) return null;

    const dec = Math.max(2, Math.ceil(-Math.log10(tick || 0.01)) + (px < 1 ? 1 : 0));
    const fix = (v) => Number(Number(v).toFixed(dec));
    const pctVs = (lvl) => {
      if (!Number.isFinite(lvl) || px <= 0) return '0.0%';
      const p = ((lvl - px) / px) * 100;
      return `${p >= 0 ? '+' : ''}${p.toFixed(2)}%`;
    };

    const BLOCKS = '▁▂▃▄▅▆▇█';
    const spark = (arr, buckets = 18) => {
      if (!arr.length) return { curve: '', low: fix(px), high: fix(px), posPct: 50 };
      const lo = Math.min(...arr.map((b) => b.l));
      const hi = Math.max(...arr.map((b) => b.h));
      const span = Math.max(hi - lo, 1e-9);
      const step = Math.max(1, Math.floor(arr.length / buckets));
      const chars = [];
      for (let i = 0; i < arr.length; i += step) {
        const chunk = arr.slice(i, i + step);
        const c = chunk[chunk.length - 1].c;
        const idx = Math.max(0, Math.min(7, Math.round(((c - lo) / span) * 7)));
        chars.push(BLOCKS[idx]);
      }
      const posPct = Math.max(0, Math.min(100, Math.round(((px - lo) / span) * 100)));
      const nowIdx = Math.max(0, Math.min(7, Math.round(((px - lo) / span) * 7)));
      return {
        curve: chars.slice(-buckets).join('') + `[NOW:${BLOCKS[nowIdx]}@${posPct}%]`,
        low: fix(lo),
        high: fix(hi),
        posPct,
      };
    };

    const g45m = spark(b1.length >= 12 ? b1.slice(-45) : b5.slice(-9), 16);
    const g1h = spark(b1.length >= 25 ? b1.slice(-60) : b5.slice(-12), 16);
    const g4h = spark(b5.slice(-48), 20);
    const g24h = spark(b5.slice(-288), 20);

    // Macro swing shape over the 4h graph (compare 1st half vs 2nd half highs/lows)
    const slice4h = b5.slice(-48);
    let shape = 'RANGE_BOUND';
    if (slice4h.length >= 12) {
      const mid = Math.floor(slice4h.length / 2);
      const h1 = slice4h.slice(0, mid), h2 = slice4h.slice(mid);
      const lo1 = Math.min(...h1.map((b) => b.l)), hi1 = Math.max(...h1.map((b) => b.h));
      const lo2 = Math.min(...h2.map((b) => b.l)), hi2 = Math.max(...h2.map((b) => b.h));
      if (hi2 > hi1 * 1.001 && lo2 > lo1 * 1.001) shape = 'UPTREND_HH_HL';
      else if (hi2 < hi1 * 0.999 && lo2 < lo1 * 0.999) shape = 'DOWNTREND_LH_LL';
      else if (lo2 >= lo1 * 0.999 && g45m.posPct <= 45) shape = 'HIGHER_LOW_BASE';
      else if (hi2 <= hi1 * 1.001 && g45m.posPct >= 75) shape = 'RESISTANCE_CEILING';
    }

    // Distance to overhead resistance vs immediate pullback/Lead support -> true reward/risk asymmetry right where cursor sits
    const leadSell = (steering && Number(steering.sell_zone) > px) ? Number(steering.sell_zone) : 0;
    const resLevel = Math.max(g1h.high, g4h.high, leadSell);
    const leadSup = (steering && Number(steering.support) > 0 && Number(steering.support) < px) ? Number(steering.support) : null;
    const supLevel = leadSup != null ? Math.max(leadSup, g45m.low) : g45m.low;
    const upsideTo1hHighPct = Number(Math.max(0, ((g1h.high - px) / Math.max(px, 1e-9)) * 100).toFixed(2));
    const upsideTo4hHighPct = Number(Math.max(0, ((g4h.high - px) / Math.max(px, 1e-9)) * 100).toFixed(2));
    const downsideTo1hLowPct = Number(Math.max(0, ((px - supLevel) / Math.max(px, 1e-9)) * 100).toFixed(2));
    const roomUp = Math.max(0, resLevel - px);
    const roomDown = Math.max(px - supLevel, px * 0.0005);
    const asymmetryRatio = Number((roomUp / roomDown).toFixed(2));

    // Build explicit vertical price ladder showing EXACTLY where BUY or SELL lands on the whole graph!
    const rows = [
      { price: g24h.high, tag: `24h_HIGH ${g24h.high} (${pctVs(g24h.high)})` },
      { price: g4h.high, tag: `4h_HIGH ${g4h.high} (${pctVs(g4h.high)}) [RESISTANCE]` },
      { price: g1h.high, tag: `1h_HIGH ${g1h.high} (${pctVs(g1h.high)}) [LOCAL_TOP]` },
      { price: g1h.low, tag: `1h_LOW ${g1h.low} (${pctVs(g1h.low)}) [LOCAL_FLOOR]` },
      { price: g4h.low, tag: `4h_LOW ${g4h.low} (${pctVs(g4h.low)})` },
    ];
    if (steering) {
      if (Number(steering.sell_zone) > 0) rows.push({ price: Number(steering.sell_zone), tag: `LEAD_SELL_ZONE ${steering.sell_zone} (${pctVs(steering.sell_zone)})` });
      if (Number(steering.avoid_above) > 0) rows.push({ price: Number(steering.avoid_above), tag: `LEAD_AVOID_ABOVE ${steering.avoid_above} (${pctVs(steering.avoid_above)}) [NO_BUY_CEILING]` });
      if (Number(steering.buy_zone_hi) > 0) rows.push({ price: Number(steering.buy_zone_hi), tag: `LEAD_BUY_ZONE_TOP ${steering.buy_zone_hi} (${pctVs(steering.buy_zone_hi)})` });
      if (Number(steering.buy_zone_lo) > 0) rows.push({ price: Number(steering.buy_zone_lo), tag: `LEAD_BUY_ZONE_BOT ${steering.buy_zone_lo} (${pctVs(steering.buy_zone_lo)})` });
      if (Number(steering.support) > 0) rows.push({ price: Number(steering.support), tag: `LEAD_SUPPORT ${steering.support} (${pctVs(steering.support)})` });
    }
    if (position) {
      if (Number(position.target) > 0) rows.push({ price: Number(position.target), tag: `TARGET ${position.target} (${pctVs(position.target)})` });
      if (Number(position.entry) > 0) rows.push({ price: Number(position.entry), tag: `OUR_ENTRY ${position.entry} (${pctVs(position.entry)})` });
      if (Number(position.stop) > 0) rows.push({ price: Number(position.stop), tag: `OUR_STOP ${position.stop} (${pctVs(position.stop)})` });
      rows.push({ price: px, tag: `>>> SELL HERE NOW: ${fix(px)} <<< (45m:${g45m.posPct}% | 4h:${g4h.posPct}% | 24h:${g24h.posPct}%)` });
    } else {
      rows.push({ price: px, tag: `>>> BUY HERE NOW: ${fix(px)} <<< (45m:${g45m.posPct}% | 4h:${g4h.posPct}% | 24h:${g24h.posPct}% | room_up/down:${asymmetryRatio}x)` });
    }
    rows.sort((a, b) => b.price - a.price);

    // Visual zone verdict for fast comprehension
    let zonePlacement = 'MID_RANGE';
    if (g45m.posPct >= 58 || g1h.posPct >= 62) zonePlacement = 'TOO_HIGH_AVOID_BUY';
    else if (g45m.posPct <= 35 && g4h.posPct <= 55) zonePlacement = 'DEEP_DIP_VALUE_ZONE';
    else if (g45m.posPct <= 48 && asymmetryRatio >= 1.25) zonePlacement = 'LOWER_PULLBACK_ENTRY';

    // Whole-picture spike/cycle & bottom-turnaround pattern analysis (so JEV & agents see repeating spikes, dips & bounce floors!)
    const swingSrc = b5.slice(-48); // last 4 hours in 5m bars
    const swings = [];
    for (let i = 2; i < swingSrc.length - 2; i++) {
      const cur = swingSrc[i];
      const isHigh = cur.h >= swingSrc[i - 1].h && cur.h >= swingSrc[i - 2].h && cur.h >= swingSrc[i + 1].h && cur.h >= swingSrc[i + 2].h;
      const isLow = cur.l <= swingSrc[i - 1].l && cur.l <= swingSrc[i - 2].l && cur.l <= swingSrc[i + 1].l && cur.l <= swingSrc[i + 2].l;
      if (isHigh) {
        const lastSw = swings[swings.length - 1];
        if (lastSw && lastSw.type === 'H') { if (cur.h > lastSw.price) { lastSw.price = cur.h; lastSw.t = cur.t; } }
        else swings.push({ type: 'H', price: cur.h, t: cur.t });
      } else if (isLow) {
        const lastSw = swings[swings.length - 1];
        if (lastSw && lastSw.type === 'L') { if (cur.l < lastSw.price) { lastSw.price = cur.l; lastSw.t = cur.t; } }
        else swings.push({ type: 'L', price: cur.l, t: cur.t });
      }
    }
    const recentSw = swings.slice(-6);
    const recentSwingsStr = recentSw.map((s, idx) => {
      const prev = idx > 0 ? recentSw[idx - 1] : null;
      const dPct = prev && prev.price > 0 ? `(${(((s.price - prev.price) / prev.price) * 100) >= 0 ? '+' : ''}${(((s.price - prev.price) / prev.price) * 100).toFixed(2)}%)` : '';
      return `${s.type}${fix(s.price)}${dPct}`;
    }).join('->');

    const bounces = [];
    for (let i = 1; i < swings.length; i++) {
      if (swings[i - 1].type === 'L' && swings[i].type === 'H' && swings[i - 1].price > 0) {
        bounces.push(((swings[i].price - swings[i - 1].price) / swings[i - 1].price) * 100);
      }
    }
    const avgBouncePct = bounces.length ? Number((bounces.reduce((a, b) => a + b, 0) / bounces.length).toFixed(2)) : 0;

    // Locate most recent local spike high in 1m (60m) or 5m (4h)
    const spikeSrc = b1.length >= 15 ? b1.slice(-60) : swingSrc;
    let spikeHi = px, spikeT = spikeSrc.length ? spikeSrc[spikeSrc.length - 1].t : Date.now();
    for (const b of spikeSrc) {
      if (b.h > spikeHi) { spikeHi = b.h; spikeT = b.t; }
    }
    const lastBarT = spikeSrc.length ? spikeSrc[spikeSrc.length - 1].t : Date.now();
    const minsSinceSpike = Math.max(0, Math.round((lastBarT - spikeT) / 60000));
    const dropFromSpikePct = spikeHi > 0 ? Number((((px - spikeHi) / spikeHi) * 100).toFixed(2)) : 0;

    // Count how many 5m bars tested & held the current floor zone (within +/- 0.35%)
    const floorBand = px * 0.0035;
    let supportTouches = 0;
    let prevTouched = false;
    for (const b of swingSrc) {
      const touches = b.l <= px + floorBand && b.l >= px - floorBand * 1.5 && b.c >= b.l;
      if (touches && !prevTouched) supportTouches++;
      prevTouched = touches;
    }

    // Live 1m bottom turnaround / exhaustion cues right before a bounce up
    const bottomSignals = [];
    const tail1m = b1.slice(-6);
    const bLast = tail1m.length ? tail1m[tail1m.length - 1] : null;
    const bPrev = tail1m.length >= 2 ? tail1m[tail1m.length - 2] : null;
    if (bLast) {
      const rng = Math.max(bLast.h - bLast.l, 1e-9);
      const lowerWick = Math.min(bLast.o, bLast.c) - bLast.l;
      if (lowerWick / rng >= 0.36 && g45m.posPct <= 48) bottomSignals.push('lower_wick_rejection');
      if (bLast.c > bLast.o && bPrev && bPrev.c <= bPrev.o && g45m.posPct <= 50) bottomSignals.push('green_turnaround_bar');
    }
    if (tail1m.length >= 5) {
      const earlierLo = Math.min(...tail1m.slice(0, -2).map((b) => b.l));
      const recentLo = Math.min(...tail1m.slice(-2).map((b) => b.l));
      if (recentLo >= earlierLo * 0.9995 && px >= recentLo && g45m.posPct <= 48) bottomSignals.push('higher_low_forming');
      const redCount = tail1m.slice(0, -1).filter((b) => b.c < b.o).length;
      if (redCount >= 3 && bLast && bLast.c >= bLast.o * 0.9996 && g45m.posPct <= 48) bottomSignals.push('selloff_exhausted');
    }
    if (supportTouches >= 2 && g45m.posPct <= 42) bottomSignals.push('proven_support_floor');

    const recent3mPct = tail1m.length >= 4 && tail1m[tail1m.length - 4].c > 0
      ? ((px - tail1m[tail1m.length - 4].c) / tail1m[tail1m.length - 4].c) * 100
      : 0;
    let cyclePhase = 'MID_RANGE_DRIFT';
    if (g45m.posPct >= 58 || g1h.posPct >= 62) {
      cyclePhase = 'EXTENDED_HIGH';
    } else if (recent3mPct <= -0.35 && bottomSignals.length === 0 && (!bLast || bLast.c < bLast.o)) {
      cyclePhase = 'FREEFALL_DROP';
    } else if (g45m.posPct <= 38 && bottomSignals.length >= 1) {
      cyclePhase = 'DEEP_DIP_TURNING_UP';
    } else if (g45m.posPct <= 44 && supportTouches >= 2) {
      cyclePhase = 'SUPPORT_RETEST_BASE';
    } else if (g45m.posPct <= 48) {
      cyclePhase = 'PULLBACK_VALUE';
    }

    return {
      shape,
      zone_placement: zonePlacement,
      asymmetry_ratio: asymmetryRatio,
      upside_to_1h_high_pct: upsideTo1hHighPct,
      upside_to_4h_high_pct: upsideTo4hHighPct,
      downside_to_1h_low_pct: downsideTo1hLowPct,
      pos_45m_pct: g45m.posPct,
      pos_1h_pct: g1h.posPct,
      pos_4h_pct: g4h.posPct,
      pos_24h_pct: g24h.posPct,
      pattern: {
        cycle_phase: cyclePhase,
        last_spike_high: fix(spikeHi),
        mins_since_spike: minsSinceSpike,
        drop_from_spike_pct: dropFromSpikePct,
        avg_bounce_pct: avgBouncePct,
        support_touches: supportTouches,
        bottom_signals: bottomSignals,
        recent_swings: recentSwingsStr || null,
      },
      graph_24h: g24h.curve,
      graph_4h: g4h.curve,
      graph_45m: g45m.curve,
      placement_ladder: rows.map((r) => r.tag).join('\n'),
    };
  }

  function clearTransientCaches() {
    const cleared1m = hist1.size + histSec.size;
    hist1.clear();
    histSec.clear();
    histTickAt.clear();
    liveTickCache.clear();
    const today = berlin(now()).day;
    let clearedMem = 0;
    for (const k of memory.keys()) {
      if (!k.endsWith('|' + today)) { memory.delete(k); clearedMem++; }
    }
    return { cleared1m, clearedMem };
  }

  return {
    bars5, bars1, barsSec, liveTick, syncLiveBar, isMarketOpen, brief, normalBaseline, chartAnalytics, graphVision, clearTransientCaches,
    news: (q) => source.news(q),
    positions: () => source.positions(),
    openOrders: () => source.openOrders(),
    marketDays: (q) => source.marketDays(q),
    _seed: (symbol, list) => hist.set(symbol, { bars: list, at: now() }),
  };
}

module.exports = { createMarket };
