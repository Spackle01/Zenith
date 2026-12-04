'use strict';
// The desk rulebook: the numbers code enforces, with the strategy section they come from.
// Values marked "provisional" are open questions in Trading/agents (Q1: instruments and ticks on Alpaca).
// Times are Europe/Berlin (strategy §6). No I/O, no clock; the only state is a session the user started for today.

const RULEBOOK = {
  version: 'derneff-v1-alpaca',
  // §6: windows. Only the New York window is on; Europe and evening are provisional and off.
  windows: {
    newyork: { name: 'New York', prep: '15:00', start: '15:30', end: '17:30', on: true },
    europe: { name: 'Europe', prep: '08:00', start: '08:30', end: '11:30', on: false },
    evening: { name: 'Evening', prep: '18:30', start: '19:00', end: '22:00', on: false },
  },
  noNewTrades: { from: '23:00', to: '05:00' }, // Tagebuch §18
  timeExitMin: 20, // §10: close about 20 minutes before the window ends
  reviewAt: '22:30', // §12: the nightly review (and the weekly one on Fridays, the monthly one on the month's last weekday)
  // Instruments on Alpaca (Q1). tickEq = the futures tick the lot table was written for, in this product's price
  // (MES 0.25 index pt ≈ 0.025 SPY; MGC $0.10/oz ≈ 0.01 GLD; MBT $5 = 5 BTC/USD). perLot = units per lot for paper
  // orders, so one lot carries the futures contract's dollars per tick (MES $1.25 = 50 SPY × $0.025; MGC $1 = 100 GLD ×
  // $0.01; MBT $0.50 = 0.1 BTC × $5). Provisional until Q1 is answered.
  instruments: {
    // Real US Markets — Liquid Stocks & ETFs (active during NYSE hours 15:30–22:00 Berlin / 09:30–16:00 NY)
    NVDA: { symbol: 'NVDA', name: 'NVIDIA (NVDA)', kind: 'stock', tick: 0.01, tickEq: 0.02, round: 5, stockHours: true, perLot: 80 },
    AMD: { symbol: 'AMD', name: 'AMD (AMD)', kind: 'stock', tick: 0.01, tickEq: 0.02, round: 5, stockHours: true, perLot: 60 },
    TSLA: { symbol: 'TSLA', name: 'Tesla (TSLA)', kind: 'stock', tick: 0.01, tickEq: 0.05, round: 5, stockHours: true, perLot: 30 },
    AAPL: { symbol: 'AAPL', name: 'Apple (AAPL)', kind: 'stock', tick: 0.01, tickEq: 0.02, round: 5, stockHours: true, perLot: 50 },
    MSFT: { symbol: 'MSFT', name: 'Microsoft (MSFT)', kind: 'stock', tick: 0.01, tickEq: 0.02, round: 5, stockHours: true, perLot: 25 },
    META: { symbol: 'META', name: 'Meta (META)', kind: 'stock', tick: 0.01, tickEq: 0.05, round: 5, stockHours: true, perLot: 15 },
    AMZN: { symbol: 'AMZN', name: 'Amazon (AMZN)', kind: 'stock', tick: 0.01, tickEq: 0.02, round: 5, stockHours: true, perLot: 45 },
    GOOGL: { symbol: 'GOOGL', name: 'Alphabet (GOOGL)', kind: 'stock', tick: 0.01, tickEq: 0.02, round: 5, stockHours: true, perLot: 50 },
    PLTR: { symbol: 'PLTR', name: 'Palantir (PLTR)', kind: 'stock', tick: 0.01, tickEq: 0.02, round: 5, stockHours: true, perLot: 100 },
    SPY: { symbol: 'SPY', name: 'S&P 500 (SPY)', kind: 'stock', tick: 0.01, tickEq: 0.025, round: 5, stockHours: true, perLot: 50 },
    QQQ: { symbol: 'QQQ', name: 'Nasdaq 100 (QQQ)', kind: 'stock', tick: 0.01, tickEq: 0.025, round: 5, stockHours: true, perLot: 40 },
    GLD: { symbol: 'GLD', name: 'Gold (GLD)', kind: 'stock', tick: 0.01, tickEq: 0.01, round: 5, stockHours: true, perLot: 100 },
    // Legacy crypto metadata kept ONLY for reading historical closed trades (disabled from live trading!)
    'BTC/USD': { symbol: 'BTC/USD', name: 'Bitcoin (BTC/USD)', kind: 'crypto', tick: 0.01, tickEq: 5, round: 1000, stockHours: false, perLot: 0.05 },
    'ETH/USD': { symbol: 'ETH/USD', name: 'Ethereum (ETH/USD)', kind: 'crypto', tick: 0.01, tickEq: 0.5, round: 100, stockHours: false, perLot: 1.5 },
    'SOL/USD': { symbol: 'SOL/USD', name: 'Solana (SOL/USD)', kind: 'crypto', tick: 0.01, tickEq: 0.05, round: 10, stockHours: false, perLot: 35 },
    'AVAX/USD': { symbol: 'AVAX/USD', name: 'Avalanche (AVAX/USD)', kind: 'crypto', tick: 0.001, tickEq: 0.01, round: 1, stockHours: false, perLot: 350 },
    'LINK/USD': { symbol: 'LINK/USD', name: 'Chainlink (LINK/USD)', kind: 'crypto', tick: 0.001, tickEq: 0.01, round: 1, stockHours: false, perLot: 250 },
    'DOGE/USD': { symbol: 'DOGE/USD', name: 'Dogecoin (DOGE/USD)', kind: 'crypto', tick: 0.0001, tickEq: 0.0002, round: 0.01, stockHours: false, perLot: 35000 },
    'XRP/USD': { symbol: 'XRP/USD', name: 'XRP (XRP/USD)', kind: 'crypto', tick: 0.0001, tickEq: 0.002, round: 0.1, stockHours: false, perLot: 2500 },
    'LTC/USD': { symbol: 'LTC/USD', name: 'Litecoin (LTC/USD)', kind: 'crypto', tick: 0.01, tickEq: 0.05, round: 5, stockHours: false, perLot: 55 },
    'UNI/USD': { symbol: 'UNI/USD', name: 'Uniswap (UNI/USD)', kind: 'crypto', tick: 0.001, tickEq: 0.01, round: 1, stockHours: false, perLot: 450 },
    'AAVE/USD': { symbol: 'AAVE/USD', name: 'Aave (AAVE/USD)', kind: 'crypto', tick: 0.01, tickEq: 0.1, round: 10, stockHours: false, perLot: 25 },
  },
  // §8: lots by tick range (futures ticks). Confirmed table; per-share size per lot is open (Q1).
  lots: [{ under: 125, lots: 4 }, { under: 165, lots: 2 }, { upTo: 215, lots: 1 }],
  // Plan 03 §7: what "kräftig" (strong) means for candle 2.
  strong: { beyondZonePct: 0.25, bodyPct: 0.6, rangeAtr: 1.0, closeOuterPct: 0.25 },
  minRR: 1.0,
  signalValidS: 60, // a signal expires 60 s after candle 2 closed
  stopBufferTicks: 0, // §9: an extra buffer is defined separately; none by default
  sidewaysBars: 6, // Tagebuch §12
  minFvgAtr: 0.15, // §7: "very small" FVGs below this fraction of ATR don't count
  alarmRangeAtr: 3, // §11: a 5m bar this many ATRs wide is an unusual range jump
  lookbackDays: 120, // §3
  // Plan 03 §7: blackout windows by tier, minutes before and after.
  blackouts: { 1: { before: 30, after: 30 }, 2: { before: 10, after: 10 }, pressAfter: 60 },
};

// Lots for a tick range, or 0 = no trade (over 215 ticks).
function lotsFor(rangeTicks) {
  for (const row of RULEBOOK.lots) {
    if (row.under !== undefined && rangeTicks < row.under) return row.lots;
    if (row.upTo !== undefined && rangeTicks <= row.upTo) return row.lots;
  }
  return 0;
}

const instrument = (id) => RULEBOOK.instruments[String(id || '').toUpperCase()] || null;
const INSTRUMENT_IDS = Object.keys(RULEBOOK.instruments);
const STOCK_IDS = INSTRUMENT_IDS.filter((id) => RULEBOOK.instruments[id].kind === 'stock');

// --- Berlin time -----------------------------------------------------------------------------------------
const FMT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short', hourCycle: 'h23' });
function berlin(ms) {
  const p = {};
  for (const x of FMT.formatToParts(new Date(ms))) p[x.type] = x.value;
  const day = `${p.year}-${p.month}-${p.day}`;
  return { day, hhmm: `${p.hour}:${p.minute}`, minutes: Number(p.hour) * 60 + Number(p.minute), dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
// UTC ms of a Berlin wall time on a Berlin day ("2026-12-01", "15:30").
function atBerlin(day, hhmm) {
  const [y, m, d] = day.split('-').map(Number), [hh, mm] = hhmm.split(':').map(Number);
  let guess = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 3; i++) {
    const b = berlin(guess);
    const shown = Date.UTC(...b.day.split('-').map((x, k) => (k === 1 ? Number(x) - 1 : Number(x))), Math.floor(b.minutes / 60), b.minutes % 60);
    const want = Date.UTC(y, m - 1, d, hh, mm);
    if (shown === want) break;
    guess += want - shown;
  }
  return guess;
}
const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const weekday = (ms) => { const d = berlin(ms).dow; return d >= 1 && d <= 5; };

// The windows of one Berlin day as UTC ms: { id, name, prep, start, end, timeExit }, plus a session the user started
// for today ("Session now"): its own times and instruments, every other rule the same (night lock, weekdays, gate).
// A test session (the user's test switch) has nightLock: false: inside its window the night lock does not apply; every
// other rule does.
let session = null;
function setSession(s) { session = s ? { ...s, instruments: (s.instruments || []).slice() } : null; return session; }
function windowsOn(day) {
  const out = Object.entries(RULEBOOK.windows).filter(([, w]) => w.on).map(([id, w]) => {
    const end = atBerlin(day, w.end);
    return { id, name: w.name, prep: atBerlin(day, w.prep), start: atBerlin(day, w.start), end, timeExit: end - RULEBOOK.timeExitMin * 60000 };
  });
  if (session && session.day === day) out.push({ id: session.id, name: session.name, prep: session.prep, start: session.start, end: session.end, timeExit: session.end - RULEBOOK.timeExitMin * 60000, instruments: session.instruments.slice(), session: true, ...(session.nightLock === false ? { nightLock: false } : {}) });
  return out;
}
// UTC ms of a New York wall time on a day ("2026-11-30", "16:00"): the NYSE close.
const NY = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function atNewYork(day, hhmm) {
  const [y, m, d] = day.split('-').map(Number), [hh, mm] = hhmm.split(':').map(Number);
  const want = Date.UTC(y, m - 1, d, hh, mm);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const p = {};
    for (const x of NY.formatToParts(new Date(guess))) p[x.type] = x.value;
    const shown = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
    if (shown === want) break;
    guess += want - shown;
  }
  return guess;
}
// Is a new entry allowed at this moment by the clock alone (window, weekday, night lock)?
function entryClock(ms) {
  const b = berlin(ms);
  if (!weekday(ms)) return { ok: false, why: 'weekend' };
  const n = RULEBOOK.noNewTrades;
  const w = windowsOn(b.day).find((x) => ms >= x.start && ms < x.timeExit);
  const locked = b.minutes >= toMin(n.from) || b.minutes < toMin(n.to);
  if (locked && !(w && w.nightLock === false)) return { ok: false, why: 'night lock 23:00–05:00' };
  if (!w) return { ok: false, why: 'outside the trading windows' };
  return locked ? { ok: true, window: w, test: 'night lock off (test switch)' } : { ok: true, window: w };
}

module.exports = { RULEBOOK, lotsFor, instrument, INSTRUMENT_IDS, STOCK_IDS, berlin, atBerlin, atNewYork, windowsOn, setSession, entryClock, weekday };
