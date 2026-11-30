'use strict';
// The desk rulebook: the numbers code enforces, with the strategy section they come from.
// Values marked "provisional" are open questions in Trading/agents (Q1: instruments and ticks on Alpaca).
// Times are Europe/Berlin (strategy §6). Everything here is pure: no I/O, no clock.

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
  // (MES 0.25 index pt ≈ 0.025 SPY; MGC $0.10/oz ≈ 0.01 GLD; MBT $5 = 5 BTC/USD). Provisional until Q1 is answered.
  instruments: {
    SPY: { symbol: 'SPY', name: 'S&P 500 (SPY)', kind: 'stock', tick: 0.01, tickEq: 0.025, round: 5, stockHours: true },
    GLD: { symbol: 'GLD', name: 'Gold (GLD)', kind: 'stock', tick: 0.01, tickEq: 0.01, round: 5, stockHours: true },
    'BTC/USD': { symbol: 'BTC/USD', name: 'Bitcoin (BTC/USD)', kind: 'crypto', tick: 0.01, tickEq: 5, round: 1000, stockHours: false },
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

// The windows of one Berlin day as UTC ms: { id, name, prep, start, end, timeExit }.
function windowsOn(day) {
  return Object.entries(RULEBOOK.windows).filter(([, w]) => w.on).map(([id, w]) => {
    const end = atBerlin(day, w.end);
    return { id, name: w.name, prep: atBerlin(day, w.prep), start: atBerlin(day, w.start), end, timeExit: end - RULEBOOK.timeExitMin * 60000 };
  });
}
// Is a new entry allowed at this moment by the clock alone (window, weekday, night lock)?
function entryClock(ms) {
  const b = berlin(ms);
  if (!weekday(ms)) return { ok: false, why: 'weekend' };
  const n = RULEBOOK.noNewTrades;
  if (b.minutes >= toMin(n.from) || b.minutes < toMin(n.to)) return { ok: false, why: 'night lock 23:00–05:00' };
  const w = windowsOn(b.day).find((x) => ms >= x.start && ms < x.timeExit);
  return w ? { ok: true, window: w } : { ok: false, why: 'outside the trading windows' };
}

module.exports = { RULEBOOK, lotsFor, instrument, INSTRUMENT_IDS, berlin, atBerlin, windowsOn, entryClock, weekday };
