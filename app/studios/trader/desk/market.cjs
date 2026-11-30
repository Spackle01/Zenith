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
      const start = h && h.bars.length ? h.bars[h.bars.length - 1].t : t - RULEBOOK.lookbackDays * DAY;
      const r = await source.bars({ symbol: inst.symbol, timeframe: '5Min', start, end: t, pages: h ? 2 : 8 });
      if (!r || !r.ok) return { ok: false, error: (r && r.error) || 'no data' };
      const old = h ? h.bars.filter((b) => b.t < start) : [];
      const merged = old.concat(r.bars);
      const cut = t - (RULEBOOK.lookbackDays + 2) * DAY;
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

  return {
    bars5, brief,
    news: (q) => source.news(q),
    positions: () => source.positions(),
    openOrders: () => source.openOrders(),
    marketDays: (q) => source.marketDays(q),
    _seed: (symbol, list) => hist.set(symbol, { bars: list, at: now() }),
  };
}

module.exports = { createMarket };
