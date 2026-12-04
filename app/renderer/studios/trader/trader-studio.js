(() => {
  'use strict';
  if (typeof window.ZTRADER_CLEANUP === 'function') {
    try { window.ZTRADER_CLEANUP(); } catch (e) {}
  }
  const cleanups = [];
  // Set by ZTRADER_CLEANUP: a fetch of this (replaced) copy that lands later must not start a new timer.
  let disposed = false;
  const q = (id) => document.getElementById(id);
  const appEl = document.querySelector('.app');
  const leftPane = q('traderLeftPane');
  const midPane = q('traderMidPane');
  if (!leftPane || !midPane) return;

  let activeStudio = appEl?.dataset.studio || 'base';

  function sync(id) {
    activeStudio = id || 'base';
    const on = activeStudio === 'trader';
    leftPane.setAttribute('aria-hidden', String(!on));
    leftPane.inert = !on;
    midPane.setAttribute('aria-hidden', String(!on));
    midPane.inert = !on;
    if (on) {
      appEl?.removeAttribute('data-managers');
      appEl?.removeAttribute('data-managers-studio');
      appEl?.removeAttribute('data-browser');
      document.dispatchEvent(new CustomEvent('zenith-pane', { detail: 'trader' }));
    }
  }

  // ---------- Helpers & State ----------
  const HISTORY_CAP = 100;
  const LIVE_ACCOUNT = 'alpaca-paper';
  const LIVE_EVERY_MS = 15000;
  const live = { on: false, timer: null, checked: false, gen: 0 };

  const view = { agent: null, agentDesk: 'desk1', tab: 'instructions', seq: 0, skill: null, back: null, mdId: null, mdDoc: null, mdSeq: 0, mdId2: null, mdDoc2: null, mdSeq2: 0 };
  const makeAgentList = () => [
    ['jev', 'JEV Decision Engine'],
    ['chart', 'Chart Analyst'],
    ['lead', 'Desk Lead'],
    ['journal', 'Journal Reviewer'],
  ].map(([id, name]) => ({ id, name, active: false, state: 'idle', activity: 'Idle', error: null, lastDurationS: null }));
  const state = {
    currency: 'USD',
    balance: 0,
    pnl: { today: 0, total: 0 },
    tradeSummary: { gain: 0, loss: 0, net: 0, wins: 0, losses: 0 },
    todaySummary: null,
    allSummary: null,
    agents: makeAgentList(),
    agents2: makeAgentList(),
    trades: [],
  };

  const makeDeskState = (defaultSym) => ({
    on: false,
    runMode: 'stopped', // 'stopped' | 'start' | 'automatic'
    mode: 'paper',
    goal: 250,
    maxLoss: 150,
    jevLoopSec: 10,
    aggression: 'medium',
    sessionPnl: 0,
    unrealizedPnl: 0,
    effectivePnl: 0,
    sessionStartedAt: null,
    pnlSeries: [],
    livePrices: {},
    watchedInstrument: defaultSym,
    recentTrades: [],
    agentModels: {},
    availableModels: [],
    busy: false,
    error: '',
    lastError: null,
    cycle: null,
    positions: [],
    brokerPositions: [],
    selling: false,
    activityLog: [],
    errors: [],
    handoffs: [],
    models: '',
    connected: false,
    stopArmed: false,
    stopTimer: null,
  });

  const desk = makeDeskState('NVDA');
  const desk2 = makeDeskState('AMD');

  const SEC_SYMBOLS = [
    'NVDA', 'AMD', 'TSLA', 'AAPL', 'MSFT', 'META', 'AMZN', 'GOOGL', 'PLTR', 'SPY', 'QQQ', 'GLD',
  ];
  const savedSecSym = (() => {
    try { const v = localStorage.getItem('ztrader.secSym'); return SEC_SYMBOLS.includes(v) ? v : 'AMD'; } catch (e) { return 'AMD'; }
  })();
  const makeChartState = (symbol) => ({
    symbol,
    timeframe: '1m', // what the bars on screen are
    chosenTf: '1m', // what the user picked; a server fallback never overwrites it
    bars: [],
    livePrice: null,
    marketOpen: true,
    viewCount: 90, // visible candles (zoomable 20..480)
    offset: 0,     // 0 = live edge; > 0 = scrolled left by N candles
    loading: false,
    lastFetch: 0,
    timer: null,
    seq: 0,
    inFlightKey: '',
    inFlightAt: 0,
  });
  const chartState = makeChartState('NVDA');
  const secChartState = makeChartState(savedSecSym);

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const normSymKey = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const moneyFmtCache = new Map();
  const money = (v, signed) => {
    const cur = state.currency || 'USD';
    let f = moneyFmtCache.get(cur);
    if (!f) {
      f = new Intl.NumberFormat('en-US', { style: 'currency', currency: cur, minimumFractionDigits: 2, maximumFractionDigits: 2 });
      moneyFmtCache.set(cur, f);
    }
    const n = num(v);
    return signed && n > 0 ? `+${f.format(n)}` : f.format(n);
  };
  const shortTime = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  };

  // ---------- Styles ----------
  const CSS = `
#traderLeftPane {
  --tr-bg: #040404;
  --tr-card: #0c0c0e;
  --tr-card-2: #151518;
  --tr-ink: #ffffff;
  --tr-ink-2: rgba(255, 255, 255, 0.80);
  --tr-ink-3: rgba(255, 255, 255, 0.56);
  --tr-hover: rgba(255, 255, 255, 0.08);
  --tr-up: #2ee58a;
  --tr-down: #ff554d;
  --tr-warn: #ff9500;
  background: var(--tr-bg);
  padding: 12px 10px; gap: 10px; font-family: var(--f-sans); color: var(--tr-ink);
}
@media (prefers-color-scheme: light) { :root:not([data-theme="dark"]) #traderLeftPane {
  --tr-bg: #ffffff; --tr-card: #f4f4f6; --tr-card-2: #e9e9ed;
  --tr-ink: #080808; --tr-ink-2: rgba(8, 8, 8, 0.78); --tr-ink-3: rgba(8, 8, 8, 0.56);
  --tr-hover: rgba(0, 0, 0, 0.06); --tr-up: #15803d; --tr-down: #dc2626; --tr-warn: #f97316;
} }
:root[data-theme="light"] #traderLeftPane {
  --tr-bg: #ffffff; --tr-card: #f4f4f6; --tr-card-2: #e9e9ed;
  --tr-ink: #080808; --tr-ink-2: rgba(8, 8, 8, 0.78); --tr-ink-3: rgba(8, 8, 8, 0.56);
  --tr-hover: rgba(0, 0, 0, 0.06); --tr-up: #15803d; --tr-down: #dc2626; --tr-warn: #f97316;
}
#traderLeftPane .tl-sec { display: flex; flex-direction: column; flex: none; border-radius: 22px; background: var(--tr-card); border: 0; padding: 14px 16px; }
#traderLeftPane .tl-balance { font-family: var(--f-mono); font-size: 26px; font-weight: 600; letter-spacing: -.025em; font-variant-numeric: tabular-nums; line-height: 1.15; color: var(--tr-ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#traderLeftPane .tl-pnl { padding: 0; background: transparent; border-radius: 0; }
#traderLeftPane .tl-pnl-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
#traderLeftPane .tl-cap-cell { display: flex; align-items: center; justify-content: center; padding: 10px 8px; border-radius: 18px; min-width: 0; background: transparent; }
#traderLeftPane .tl-cap-cell.down { background: radial-gradient(ellipse 75% 75% at 50% 50%, color-mix(in srgb, var(--tr-down) 14%, transparent) 0%, color-mix(in srgb, var(--tr-down) 4%, transparent) 52%, transparent 78%); }
#traderLeftPane .tl-cap-cell.up { background: radial-gradient(ellipse 75% 75% at 50% 50%, color-mix(in srgb, var(--tr-up) 14%, transparent) 0%, color-mix(in srgb, var(--tr-up) 4%, transparent) 52%, transparent 78%); }
#traderLeftPane .tl-cap-val { font-family: var(--f-mono); font-size: 14.5px; font-weight: 600; font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#traderLeftPane .tl-cap-cell.down .tl-cap-val { color: var(--tr-down); }
#traderLeftPane .tl-cap-cell.up .tl-cap-val { color: var(--tr-up); }
#traderLeftPane .tl-cap-cell.flat .tl-cap-val { color: var(--tr-ink-2); }
#traderLeftPane .tl-agents { padding: 6px; gap: 2px; max-height: 46%; overflow-y: auto; scrollbar-width: none; }
#traderLeftPane .tl-agents::-webkit-scrollbar { display: none; width: 0; height: 0; }
#traderLeftPane .tl-desk-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 3px 9px 1px; font-size: 9.5px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: var(--tr-ink-3); }
#traderLeftPane .tl-desk-head.sep { margin-top: 4px; }
#traderLeftPane .tl-desk-right { display: inline-flex; align-items: center; gap: 6px; }
#traderLeftPane .tl-desk-pnl { font-family: var(--f-mono); font-size: 9.5px; font-weight: 600; letter-spacing: 0; text-transform: none; font-variant-numeric: tabular-nums; color: var(--tr-ink-3); }
#traderLeftPane .tl-desk-pnl.up { color: var(--tr-up); }
#traderLeftPane .tl-desk-pnl.down { color: var(--tr-down); }
#traderLeftPane .tl-desk-tag { font-family: var(--f-mono); font-size: 9px; font-weight: 600; color: var(--tr-ink-3); }
#traderLeftPane .tl-desk-tag.on { color: var(--tr-up); }
#traderLeftPane .tl-agent { display: flex; align-items: center; gap: 8px; min-height: 26px; padding: 3px 9px; border-radius: 12px; font-size: 11.5px; color: var(--tr-ink); cursor: pointer; outline: none; transition: background 160ms var(--ease-out); }
#traderLeftPane .tl-agent:hover { background: var(--tr-hover); }
#traderLeftPane .tl-agent.sel { background: color-mix(in srgb, var(--tr-ink) 13%, transparent); }
#traderLeftPane .tl-dot { width: 6px; height: 6px; border-radius: 50%; background: color-mix(in srgb, var(--tr-ink) 32%, transparent); flex: none; transition: background 200ms var(--ease-out), box-shadow 200ms var(--ease-out); }
#traderLeftPane .tl-agent.on .tl-dot { background: var(--tr-up); box-shadow: 0 0 0 2.5px color-mix(in srgb, var(--tr-up) 24%, transparent); animation: tlPulse 1.5s infinite; }
#traderLeftPane .tl-agent.err .tl-dot { background: var(--tr-down); box-shadow: 0 0 0 2.5px color-mix(in srgb, var(--tr-down) 24%, transparent); }
@keyframes tlPulse { 0%, 100% { opacity: 1; } 50% { opacity: .45; } }
#traderLeftPane .tl-agent-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0; }
#traderLeftPane .tl-agent-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11.5px; font-weight: 500; line-height: 1.18; color: var(--tr-ink); }
#traderLeftPane .tl-agent-sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 9.5px; color: var(--tr-ink-3); line-height: 1.15; }
#traderLeftPane .tl-agent.on .tl-agent-sub { color: var(--tr-up); }
#traderLeftPane .tl-agent.err .tl-agent-sub { color: var(--tr-down); }
#traderLeftPane .tl-history { position: relative; flex: 1; min-height: 0; padding: 7px; overflow: hidden; }
#traderLeftPane .td-scroll-clip { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; border-radius: 16px; isolation: isolate; contain: paint; }
#traderLeftPane .tl-list { flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: none; display: flex; flex-direction: column; gap: 2px; contain: layout style; }
#traderLeftPane .tl-list::-webkit-scrollbar { display: none; width: 0; height: 0; }
#traderLeftPane .tl-trade { display: flex; align-items: center; gap: 8px; min-height: 30px; padding: 4px 10px; border-radius: 12px; border: 0; background: transparent; transition: background 130ms var(--ease-out); content-visibility: auto; contain-intrinsic-size: auto 30px; }
#traderLeftPane .tl-trade:hover { background: var(--tr-hover); }
#traderLeftPane .tl-trade.new { animation: tlIn 260ms var(--ease-out); }
@keyframes tlIn { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
#traderLeftPane .tl-tdot { width: 5px; height: 5px; border-radius: 50%; flex: none; opacity: .95; }
#traderLeftPane .tl-tdot.buy { background: var(--tr-up); }
#traderLeftPane .tl-tdot.sell { background: var(--tr-warn); }
#traderLeftPane .tl-trade-main { flex: 1; min-width: 0; display: flex; align-items: center; gap: 5px; overflow: hidden; }
#traderLeftPane .tl-tbadge { font-family: var(--f-mono); font-size: 8.5px; font-weight: 700; line-height: 1; padding: 2px 4px; border-radius: 999px; background: var(--tr-card-2); color: var(--tr-ink-2); flex: none; }
#traderLeftPane .tl-tbadge.d2 { background: color-mix(in srgb, var(--tr-ink) 14%, transparent); color: var(--tr-ink); }
#traderLeftPane .tl-sym { font-size: 12px; font-weight: 500; color: var(--tr-ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.2; }
#traderLeftPane .tl-tmeta { font-family: var(--f-mono); font-size: 10px; color: var(--tr-ink-3); white-space: nowrap; line-height: 1.2; }
#traderLeftPane .tl-tpnl { font-family: var(--f-mono); font-size: 11.5px; font-weight: 600; font-variant-numeric: tabular-nums; flex: none; text-align: right; }
#traderLeftPane .tl-tpnl.up { color: var(--tr-up); }
#traderLeftPane .tl-tpnl.down { color: var(--tr-down); }
#traderLeftPane .tl-tpnl.flat { color: var(--tr-ink-2); font-size: 10.5px; font-weight: 400; }
`;

  const MID_CSS = `
/* Hide right-hand AI chat panel in Trader Studio & expand Trader workspace to full width */
.app[data-studio="trader"] .chat { display: none !important; }
.app[data-studio="trader"] .main { grid-template-columns: var(--files-w) 1fr 0px !important; }
.app[data-studio="trader"][data-files-collapsed="1"] .main { grid-template-columns: 0px 1fr 0px !important; }
.app[data-studio="trader"] .bar-path { right: 0 !important; }
.app[data-studio="trader"] #traderMidPane { grid-column: 2 / -1 !important; border-top-right-radius: 0 !important; }

#traderMidPane {
  --tm-bg: #030303;
  --tm-surface: #0c0c0e;
  --tm-surface-2: #151518;
  --tm-well: #060608;
  --tm-ink: #ffffff;
  --tm-ink-2: rgba(255, 255, 255, 0.80);
  --tm-ink-3: rgba(255, 255, 255, 0.58);
  --tm-block: var(--tm-surface);
  --tm-block-2: var(--tm-surface-2);
  --tm-chip: rgba(255, 255, 255, 0.09);
  --tm-chip-hi: rgba(255, 255, 255, 0.16);
  --tm-up: #2ee58a;
  --tm-down: #ff554d;
  --tm-act: #ff9500;
  --tm-act-hi: #ffaa2b;
  --tm-warn: #ff9500;
  --tm-auto: #ffffff;
  background: var(--tm-bg) !important;
  font-family: var(--f-sans);
  color: var(--tm-ink);
}
@media (prefers-color-scheme: light) { :root:not([data-theme="dark"]) #traderMidPane {
  --tm-bg: #f2f2f4; --tm-surface: #ffffff; --tm-surface-2: #ededf0; --tm-well: #f7f7f9;
  --tm-ink: #070707; --tm-ink-2: rgba(7, 7, 7, 0.78); --tm-ink-3: rgba(7, 7, 7, 0.58);
  --tm-chip: rgba(0, 0, 0, 0.07); --tm-chip-hi: rgba(0, 0, 0, 0.13);
  --tm-up: #15803d; --tm-down: #dc2626; --tm-act: #ff7a00; --tm-act-hi: #ff9500; --tm-warn: #ff7a00; --tm-auto: #070707;
} }
:root[data-theme="light"] #traderMidPane {
  --tm-bg: #f2f2f4; --tm-surface: #ffffff; --tm-surface-2: #ededf0; --tm-well: #f7f7f9;
  --tm-ink: #070707; --tm-ink-2: rgba(7, 7, 7, 0.78); --tm-ink-3: rgba(7, 7, 7, 0.58);
  --tm-chip: rgba(0, 0, 0, 0.07); --tm-chip-hi: rgba(0, 0, 0, 0.13);
  --tm-up: #15803d; --tm-down: #dc2626; --tm-act: #ff7a00; --tm-act-hi: #ff9500; --tm-warn: #ff7a00; --tm-auto: #070707;
}

#traderMidPane [hidden] { display: none !important; }
#traderMidPane button:focus, #traderMidPane button:focus-visible, #traderMidPane input:focus, #traderMidPane select:focus { outline: none; }
#traderMidPane .td-shell { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 12px; padding: 14px 16px 16px; overflow: hidden; }

/* Unified Upper Info & Command Window (anchored 3-column grid, zero outlines) */
#traderMidPane .td-topbar {
  flex: none; display: flex; flex-direction: column; gap: 10px;
  padding: 13px 16px; border-radius: 26px;
  background: var(--tm-surface); border: 0;
  container-type: inline-size;
}
#traderMidPane .td-top-row,
#traderMidPane .td-bot-row {
  display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center; gap: 10px; min-height: 32px;
}
#traderMidPane .td-slot-left {
  display: flex; align-items: center; gap: 6px; justify-self: start;
  min-width: 0; max-width: 100%; overflow: hidden; flex-wrap: nowrap;
}
#traderMidPane .td-slot-center {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  justify-self: center; flex-wrap: nowrap;
}
#traderMidPane .td-slot-right {
  display: flex; align-items: center; justify-content: flex-end; gap: 6px;
  justify-self: end; min-width: 0; max-width: 100%; overflow: hidden; flex-wrap: nowrap;
}
#traderMidPane .td-settings-center { gap: 10px; }

#traderMidPane .td-goal-group { display: inline-flex; align-items: center; gap: 6px; flex: none; }
#traderMidPane .td-goal-label { font-size: 11px; font-weight: 500; color: var(--tm-ink-2); letter-spacing: .01em; white-space: nowrap; }
#traderMidPane .td-goal-wrap {
  display: inline-flex; align-items: center; gap: 3px; height: 30px; padding: 0 10px;
  border-radius: 999px; background: var(--tm-surface-2); border: 0;
  transition: background 140ms var(--ease-out);
}
#traderMidPane .td-goal-wrap:focus-within { background: var(--tm-chip-hi); }
#traderMidPane .td-goal-cur { font-family: var(--f-mono); font-size: 12px; color: var(--tm-ink-2); }
#traderMidPane .td-goal-input {
  width: 54px; border: 0; background: transparent; color: var(--tm-ink);
  font-family: var(--f-mono); font-size: 12.5px; font-weight: 600; font-variant-numeric: tabular-nums; outline: none;
}
#traderMidPane .td-goal-input.sm { width: 24px; text-align: center; }
#traderMidPane .td-goal-input::-webkit-outer-spin-button, #traderMidPane .td-goal-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }

#traderMidPane .td-seg {
  display: inline-flex; align-items: center; gap: 2px; height: 30px; padding: 3px;
  border-radius: 999px; background: var(--tm-surface-2); border: 0;
}
#traderMidPane .td-seg-btn {
  height: 24px; padding: 0 10px; border: 0; border-radius: 999px; background: transparent;
  color: var(--tm-ink-2); font: inherit; font-size: 11px; font-weight: 500; cursor: pointer;
  white-space: nowrap; transition: background 140ms var(--ease-out), color 140ms var(--ease-out);
}
#traderMidPane .td-seg-btn:hover { color: var(--tm-ink); }
#traderMidPane .td-seg-btn.on { background: var(--tm-ink); color: var(--tm-bg); font-weight: 600; }
#traderMidPane .td-seg-btn.on.low { background: var(--tm-ink); color: var(--tm-bg); }
#traderMidPane .td-seg-btn.on.medium { background: var(--tm-up); color: #04150c; }
#traderMidPane .td-seg-btn.on.high { background: var(--tm-act); color: #160a00; }

#traderMidPane .td-pill {
  display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 11px;
  border-radius: 999px; background: var(--tm-surface-2); border: 0;
  font-size: 11px; font-weight: 500; color: var(--tm-ink); white-space: nowrap;
  flex: none; max-width: 100%; overflow: hidden; text-overflow: ellipsis;
}
#traderMidPane .td-pill .td-sdot { width: 6px; height: 6px; border-radius: 50%; background: var(--tm-ink-3); flex: none; }
#traderMidPane .td-pill.up { background: color-mix(in srgb, var(--tm-up) 16%, var(--tm-surface)); color: var(--tm-up); }
#traderMidPane .td-pill.up .td-sdot { background: var(--tm-up); box-shadow: 0 0 8px var(--tm-up); }
#traderMidPane .td-pill.auto { background: var(--tm-ink); color: var(--tm-bg); font-weight: 600; }
#traderMidPane .td-pill.auto .td-sdot { background: var(--tm-up); }
#traderMidPane .td-pill.err { background: color-mix(in srgb, var(--tm-down) 16%, var(--tm-surface)); color: var(--tm-down); }
#traderMidPane .td-pill.mono { font-family: var(--f-mono); font-size: 10.5px; }
#traderMidPane .td-goal-prog {
  display: inline-flex; align-items: center; height: 28px; padding: 0 11px; border-radius: 999px;
  font-family: var(--f-mono); font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums;
  color: var(--tm-ink); background: var(--tm-surface-2); border: 0; white-space: nowrap; flex: none;
}
#traderMidPane .td-goal-prog.hit { background: color-mix(in srgb, var(--tm-up) 18%, var(--tm-surface)); color: var(--tm-up); }
#traderMidPane .td-goal-prog.neg { background: color-mix(in srgb, var(--tm-down) 16%, var(--tm-surface)); color: var(--tm-down); }
#traderMidPane .td-live-feed {
  min-width: 0; max-width: 100%; font-size: 11px; color: var(--tm-ink-2);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: right;
}

#traderMidPane .td-btn {
  height: 32px; padding: 0 14px; border: 0; border-radius: 999px;
  font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap; flex: none;
  background: var(--tm-surface-2); color: var(--tm-ink);
  transition: background 150ms var(--ease-out), color 150ms var(--ease-out), opacity 150ms var(--ease-out), transform 120ms var(--ease-out);
}
#traderMidPane .td-btn:hover:not(:disabled) { background: var(--tm-chip-hi); }
#traderMidPane .td-btn:active:not(:disabled) { transform: scale(.97); }
#traderMidPane .td-btn:disabled { opacity: .32; cursor: not-allowed; }
#traderMidPane .td-btn.active:disabled { opacity: 1; cursor: default; }
#traderMidPane .td-btn.start.active { background: var(--tm-up); color: #04150c; }
#traderMidPane .td-btn.start2 { background: var(--tm-surface-2); color: var(--tm-ink); }
#traderMidPane .td-btn.start2.active { background: var(--tm-up); color: #04150c; }
#traderMidPane .td-btn-gap { width: 6px; flex: none; }
#traderMidPane .td-btn.automatic.active { background: var(--tm-ink); color: var(--tm-bg); }
#traderMidPane .td-btn.stop { background: color-mix(in srgb, var(--tm-down) 16%, var(--tm-surface)); color: var(--tm-down); }
#traderMidPane .td-btn.stop:hover:not(:disabled) { background: color-mix(in srgb, var(--tm-down) 26%, var(--tm-surface)); }
#traderMidPane .td-btn.stop.armed { background: var(--tm-down); color: #fff; animation: tdArm 280ms var(--ease-out); }
#traderMidPane .td-btn.sell {
  background: var(--tm-act); color: #160a00; font-weight: 700;
  box-shadow: 0 0 16px color-mix(in srgb, var(--tm-act) 26%, transparent);
}
#traderMidPane .td-btn.sell:hover:not(:disabled) { background: var(--tm-act-hi); }
#traderMidPane .td-btn.sell:disabled { box-shadow: none; background: color-mix(in srgb, var(--tm-act) 20%, var(--tm-surface)); color: var(--tm-act); }
#traderMidPane .td-btn.sell.busy { opacity: .65; cursor: wait; }
#traderMidPane .td-btn.meta { font-weight: 500; color: var(--tm-ink-2); }
#traderMidPane .td-btn.meta.active { background: var(--tm-ink); color: var(--tm-bg); font-weight: 600; }
#traderMidPane .td-btn.reload { padding: 0 12px; font-size: 11.5px; font-weight: 500; color: var(--tm-ink-2); }
#traderMidPane .td-btn.reload.busy { opacity: .5; cursor: wait; }
@keyframes tdArm { 0% { transform: scale(.96); } 60% { transform: scale(1.03); } 100% { transform: none; } }

/* Keep anchored centered layout locked smoothly even on narrow windows */
@container (max-width: 880px) {
  #traderMidPane .td-topbar { padding: 11px 12px; gap: 8px; }
  #traderMidPane .td-btn { height: 30px; padding: 0 11px; font-size: 11.5px; }
  #traderMidPane .td-settings-center { gap: 7px; }
  #traderMidPane .td-goal-input { width: 46px; font-size: 12px; }
  #traderMidPane .td-goal-wrap { padding: 0 8px; height: 28px; }
  #traderMidPane .td-seg { height: 28px; }
  #traderMidPane .td-seg-btn { height: 22px; padding: 0 8px; font-size: 10.5px; }
  #traderMidPane .td-live-feed { display: none; }
}
@container (max-width: 680px) {
  #traderMidPane .td-top-row { grid-template-columns: auto 1fr; }
  #traderMidPane .td-top-row .td-slot-right { display: none; }
  #traderMidPane .td-top-row .td-slot-center { justify-self: end; }
  #traderMidPane .td-bot-row { grid-template-columns: 1fr; }
  #traderMidPane .td-bot-row .td-slot-left,
  #traderMidPane .td-bot-row .td-slot-right { display: none; }
}

/* Compact Error Banner (hidden unless error occurs) */
#traderMidPane .td-err-bar {
  flex: none; display: flex; flex-direction: column; gap: 6px; padding: 10px 15px; border-radius: 18px;
  background: color-mix(in srgb, var(--tm-down) 15%, var(--tm-surface));
  border: 0; color: #ff8078; font-size: 12px; line-height: 1.4; position: relative;
}
#traderMidPane .td-err-head { display: flex; align-items: center; gap: 8px; }
#traderMidPane .td-err-head b { font-weight: 600; color: var(--tm-down); flex: none; }
#traderMidPane .td-err-text { flex: 1; min-width: 0; word-break: break-word; color: var(--tm-ink); }
#traderMidPane .td-err-more, #traderMidPane .td-err-close { border: 0; background: color-mix(in srgb, var(--tm-down) 24%, transparent); color: var(--tm-ink); height: 22px; padding: 0 9px; border-radius: 999px; font: inherit; font-size: 11px; cursor: pointer; flex: none; }
#traderMidPane .td-err-more:hover, #traderMidPane .td-err-close:hover { background: color-mix(in srgb, var(--tm-down) 38%, transparent); }
#traderMidPane .td-err-list { display: flex; flex-direction: column; gap: 4px; max-height: 110px; overflow-y: auto; padding-top: 4px; font-size: 11.5px; }
#traderMidPane .td-err-item { display: flex; gap: 8px; }
#traderMidPane .td-err-ts { font-family: var(--f-mono); opacity: .75; flex: none; }

/* Dedicated isolated scroll clipping box so blur veils NEVER bleed outside their scroll area */
#traderMidPane .td-scroll-clip {
  position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column;
  overflow: hidden; isolation: isolate; contain: paint;
}

/* Dual-Desk 3-Column Workstation Grid: Left (4 Compact Handoff/Command Panels) | Middle (Desk 1 Charts) | Right (Desk 2 Charts) — Middle & Right are IDENTICAL width */
#traderMidPane .td-grid {
  flex: 1; min-height: 0; display: grid;
  grid-template-columns: minmax(205px, 250px) minmax(0, 1fr) minmax(0, 1fr);
  gap: 12px; align-items: stretch;
}
@media (max-width: 960px) {
  #traderMidPane .td-grid { grid-template-columns: minmax(175px, 200px) minmax(0, 1fr) minmax(0, 1fr); gap: 8px; }
}
@media (max-width: 760px) {
  #traderMidPane .td-grid { grid-template-columns: minmax(185px, 0.72fr) minmax(0, 1.4fr); }
  #traderMidPane .td-right-expanded { display: none; }
}
#traderMidPane .td-sym-select {
  height: 22px; padding: 0 8px; border: 0; border-radius: 999px;
  background: var(--tm-surface-2); color: var(--tm-ink);
  font-family: var(--f-mono); font-size: 12px; font-weight: 600; letter-spacing: -.01em;
  cursor: pointer; outline: none; transition: background 120ms var(--ease-out);
}
#traderMidPane .td-sym-select:hover { background: var(--tm-chip-hi); }
#traderMidPane .td-sym-select option { background: var(--tm-surface); color: var(--tm-ink); }
#traderMidPane .td-left-col { display: flex; flex-direction: column; gap: 8px; min-height: 0; }
#traderMidPane .td-panel {
  position: relative; display: flex; flex-direction: column; min-height: 0;
  border-radius: 24px; background: var(--tm-surface); border: 0; overflow: hidden;
}
#traderMidPane .td-left-col .td-panel { border-radius: 18px; }
#traderMidPane .td-md-panel { flex: 1.05; }
#traderMidPane .td-cmd-panel { flex: 1; }
#traderMidPane .td-panel-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 7px 12px 3px; }
#traderMidPane .td-panel-title { font-size: 11px; font-weight: 600; letter-spacing: -.01em; color: var(--tm-ink); display: inline-flex; align-items: center; gap: 5px; }
#traderMidPane .td-panel-tag { font-family: var(--f-mono); font-size: 9px; font-weight: 600; padding: 1px 5px; border-radius: 999px; background: var(--tm-surface-2); color: var(--tm-ink-2); }
#traderMidPane .td-panel-tag.on { background: color-mix(in srgb, var(--tm-up) 18%, var(--tm-surface)); color: var(--tm-up); }
#traderMidPane .td-panel-meta { font-family: var(--f-mono); font-size: 9.5px; color: var(--tm-ink-2); }
#traderMidPane .td-panel-body {
  flex: 1; min-height: 0; overflow-y: auto; padding: 2px 6px 6px 8px;
  display: flex; flex-direction: column; gap: 2px;
}
/* Sleek minimal floating scrollbar (no scrollbar-width so Chromium uses custom webkit styles) */
#traderMidPane .td-panel-body::-webkit-scrollbar,
#traderMidPane .td-err-list::-webkit-scrollbar { width: 4px; height: 4px; }
#traderMidPane .td-panel-body::-webkit-scrollbar-track,
#traderMidPane .td-err-list::-webkit-scrollbar-track { background: transparent; margin: 6px 0; }
#traderMidPane .td-panel-body::-webkit-scrollbar-thumb,
#traderMidPane .td-err-list::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.16); border-radius: 999px; transition: background 150ms ease; }
#traderMidPane .td-panel-body:hover::-webkit-scrollbar-thumb,
#traderMidPane .td-err-list:hover::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.36); }
#traderMidPane .td-panel-body::-webkit-scrollbar-button,
#traderMidPane .td-err-list::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
:root[data-theme="light"] #traderMidPane .td-panel-body::-webkit-scrollbar-thumb { background: rgba(0, 0, 0, 0.18); }
:root[data-theme="light"] #traderMidPane .td-panel-body:hover::-webkit-scrollbar-thumb { background: rgba(0, 0, 0, 0.36); }

/* Ultra-Compact MD Handoff List & Viewer (sized to fit both Desk 1 & Desk 2 cleanly) */
#traderMidPane .td-md-item {
  display: flex; flex-direction: column; gap: 0; padding: 3px 7px; border-radius: 8px;
  background: var(--tm-surface-2); border: 0; cursor: pointer;
  transition: background 130ms var(--ease-out);
  text-align: left; color: var(--tm-ink); font: inherit; width: 100%; flex: none; line-height: 1.12;
  content-visibility: auto; contain-intrinsic-size: auto 28px;
}
#traderMidPane .td-md-item:hover { background: var(--tm-chip-hi); }
#traderMidPane .td-md-top { display: flex; align-items: baseline; gap: 4px; }
#traderMidPane .td-md-file { font-family: var(--f-mono); font-size: 9.8px; font-weight: 500; color: var(--tm-ink); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#traderMidPane .td-md-time { font-family: var(--f-mono); font-size: 8.5px; color: var(--tm-ink-3); flex: none; font-variant-numeric: tabular-nums; }
#traderMidPane .td-md-route { font-size: 8.8px; color: var(--tm-ink-2); margin-top: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#traderMidPane .td-empty { margin: auto; text-align: center; font-size: 10px; color: var(--tm-ink-3); padding: 8px 8px; }

/* Ultra-Compact Live Agent Command Feed */
#traderMidPane .td-cmd-body { gap: 1px; padding: 1px 6px 6px 8px; }
#traderMidPane .td-cmd-line {
  display: flex; flex-direction: column; gap: 0; padding: 2.5px 6px; border-radius: 7px;
  background: transparent; transition: background 120ms var(--ease-out); flex: none;
  content-visibility: auto; contain-intrinsic-size: auto 34px;
}
#traderMidPane .td-cmd-line:hover { background: var(--tm-surface-2); }
#traderMidPane .td-cmd-meta { display: flex; align-items: baseline; gap: 4px; line-height: 1.1; }
#traderMidPane .td-cmd-ts { font-family: var(--f-mono); font-size: 8.5px; color: var(--tm-ink-3); flex: none; font-variant-numeric: tabular-nums; }
#traderMidPane .td-cmd-agent { font-size: 9px; font-weight: 600; color: var(--tm-ink); flex: none; }
#traderMidPane .td-cmd-msg {
  font-family: var(--f-mono); font-size: 9.2px; line-height: 1.24; color: var(--tm-ink-2);
  word-break: break-word; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
#traderMidPane .td-cmd-line.trade .td-cmd-msg { color: var(--tm-up); }
#traderMidPane .td-cmd-line.handoff .td-cmd-msg { color: var(--tm-ink); }
#traderMidPane .td-cmd-line.warn .td-cmd-msg { color: var(--tm-act); }
#traderMidPane .td-cmd-line.error .td-cmd-msg { color: var(--tm-down); }
#traderMidPane .td-md-viewer { display: flex; flex-direction: column; gap: 10px; padding: 2px 4px 10px; }
#traderMidPane .td-md-back {
  align-self: flex-start; border: 0; background: var(--tm-surface-2); color: var(--tm-ink);
  height: 28px; padding: 0 12px; border-radius: 999px; font: inherit; font-size: 11.5px; font-weight: 500; cursor: pointer;
}
#traderMidPane .td-md-back:hover { background: var(--tm-chip-hi); }
#traderMidPane .td-md-content { font-size: 12.5px; line-height: 1.6; color: var(--tm-ink); word-break: break-word; }
#traderMidPane .td-md-content pre { border-radius: 14px; overflow-x: auto; background: var(--tm-well); border: 0; }
#traderMidPane .td-md-raw { white-space: pre-wrap; font-family: var(--f-mono); font-size: 11.5px; margin: 0; color: var(--tm-ink-2); }

/* Right Charts Block (Active Trade Chart + Session P&L Curve) */
#traderMidPane .td-template { background: var(--tm-surface); padding: 12px; gap: 12px; }
#traderMidPane .td-chart-card {
  display: flex; flex-direction: column; min-height: 0; border-radius: 22px;
  background: var(--tm-well); border: 0; padding: 12px 14px 10px; gap: 8px; position: relative;
}
#traderMidPane .td-chart-card.trade { flex: 1.45; }
#traderMidPane .td-chart-card.pnl { flex: 1; }
#traderMidPane .td-chart-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
#traderMidPane .td-chart-left { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap; }
#traderMidPane .td-chart-right { display: flex; align-items: center; gap: 8px; flex: none; }
#traderMidPane .td-chart-sym { font-family: var(--f-mono); font-size: 13.5px; font-weight: 600; letter-spacing: -.01em; color: var(--tm-ink); }
#traderMidPane .td-chart-px { font-family: var(--f-mono); font-size: 13px; font-weight: 600; color: var(--tm-ink); font-variant-numeric: tabular-nums; }
#traderMidPane .td-chart-badge {
  display: inline-flex; align-items: center; height: 22px; padding: 0 9px; border-radius: 999px;
  font-family: var(--f-mono); font-size: 10px; font-weight: 600; letter-spacing: .03em;
  background: var(--tm-surface-2); border: 0; color: var(--tm-ink-2);
}
#traderMidPane .td-chart-badge.open { background: color-mix(in srgb, var(--tm-up) 18%, var(--tm-well)); color: var(--tm-up); }
#traderMidPane .td-chart-badge.open-short { background: color-mix(in srgb, var(--tm-act) 22%, var(--tm-well)); color: var(--tm-act); }
#traderMidPane .td-chart-badge.watch { background: var(--tm-surface-2); color: var(--tm-ink-2); }
#traderMidPane .td-chart-badge.closed { background: var(--tm-surface-2); color: var(--tm-ink-2); }
#traderMidPane .td-chart-pnl { font-family: var(--f-mono); font-size: 13.5px; font-weight: 700; font-variant-numeric: tabular-nums; }
#traderMidPane .td-chart-pnl.up { color: var(--tm-up); }
#traderMidPane .td-chart-pnl.down { color: var(--tm-down); }
#traderMidPane .td-chart-pnl.flat { color: var(--tm-ink-2); }
#traderMidPane .td-chart-stage { flex: 1; min-height: 96px; position: relative; overflow: hidden; border-radius: 14px; touch-action: none; cursor: crosshair; contain: layout style paint; }
#traderMidPane .td-chart-stage.panning { cursor: grabbing; }
#traderMidPane .td-chart-ctrls { display: inline-flex; align-items: center; gap: 3px; }
#traderMidPane .td-cbtn {
  height: 22px; min-width: 24px; padding: 0 8px; border: 0; border-radius: 999px;
  background: var(--tm-surface-2); color: var(--tm-ink-2); font-family: var(--f-mono); font-size: 10px; font-weight: 600;
  cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
  transition: background 120ms var(--ease-out), color 120ms var(--ease-out);
}
#traderMidPane .td-cbtn:hover { background: var(--tm-chip-hi); color: var(--tm-ink); }
#traderMidPane .td-cbtn.on { background: var(--tm-ink); color: var(--tm-bg); }
#traderMidPane .td-cbtn.live { background: var(--tm-up); color: #04150c; }
#traderMidPane .td-chart-svg { display: block; width: 100%; height: 100%; user-select: none; }
#traderMidPane .td-chart-empty { position: absolute; inset: 0; display: grid; place-items: center; font-size: 12px; color: var(--tm-ink-3); pointer-events: none; text-align: center; padding: 12px; }
#traderMidPane .td-chart-tip {
  position: absolute; top: 4px; left: 6px; pointer-events: none; padding: 4px 10px; border-radius: 999px;
  background: rgba(12, 12, 14, 0.90); border: 0;
  font-family: var(--f-mono); font-size: 10.5px; font-weight: 500; color: var(--tm-ink);
  backdrop-filter: blur(8px); white-space: nowrap; z-index: 2;
}
:root[data-theme="light"] #traderMidPane .td-chart-tip { background: rgba(255, 255, 255, 0.94); }

/* Edge blur veil strictly trapped inside .td-scroll-clip */
#traderLeftPane .td-scroll-clip > .edge-veil,
#traderMidPane .td-scroll-clip > .edge-veil { position: absolute; left: 0; pointer-events: none; overflow: hidden; z-index: 3; }

/* Agent Inspector View */
#traderMidPane .ta-view {
  flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: none; padding: 22px 26px 32px;
  font-family: var(--f-sans); color: var(--tm-ink);
  --ta-block: var(--tm-surface); --ta-chip: var(--tm-surface-2); --ta-up: var(--tm-up); --ta-act: var(--tm-act);
  animation: taIn 180ms var(--ease-out);
}
#traderMidPane .ta-view::-webkit-scrollbar { display: none; }
@keyframes taIn { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: none; } }
#traderMidPane .ta-inner { max-width: 880px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
#traderMidPane .ta-head { display: flex; align-items: center; gap: 12px; }
#traderMidPane .ta-name { font-size: 22px; font-weight: 600; letter-spacing: -.02em; margin: 0; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tm-ink); }
#traderMidPane .ta-close { flex: none; width: 34px; height: 34px; border: 0; border-radius: 50%; background: var(--ta-block); color: var(--tm-ink); display: grid; place-items: center; cursor: pointer; }
#traderMidPane .ta-close:hover { background: var(--tm-chip-hi); }
#traderMidPane .ta-chips { display: flex; flex-wrap: wrap; gap: 6px; }
#traderMidPane .ta-chip { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 12px; border-radius: 999px; background: var(--ta-chip); border: 0; font-size: 12px; color: var(--tm-ink); white-space: nowrap; }
#traderMidPane .ta-chip.mono { font-family: var(--f-mono); font-size: 11.5px; }
#traderMidPane .ta-chip.built { background: color-mix(in srgb, var(--ta-up) 16%, var(--tm-surface)); color: var(--ta-up); }
#traderMidPane .ta-chip.act { background: color-mix(in srgb, var(--ta-act) 18%, var(--tm-surface)); color: var(--ta-act); }
#traderMidPane .ta-chip.sm { height: 22px; padding: 0 9px; border-radius: 999px; font-size: 11px; }
#traderMidPane .ta-model-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; padding: 12px 16px; border-radius: 20px; background: var(--ta-block); border: 0; }
#traderMidPane .ta-model-label { font-size: 12px; font-weight: 500; color: var(--tm-ink-2); flex: none; }
#traderMidPane .ta-model-select { flex: 1; min-width: 180px; max-width: 340px; height: 32px; padding: 0 12px; border: 0; border-radius: 999px; background: var(--ta-chip); color: var(--tm-ink); font: inherit; font-size: 12.5px; outline: none; cursor: pointer; }
#traderMidPane .ta-effort-select { flex: none; min-width: 120px; height: 32px; padding: 0 12px; border: 0; border-radius: 999px; background: var(--ta-chip); color: var(--tm-ink); font: inherit; font-size: 12.5px; outline: none; cursor: pointer; }
#traderMidPane .ta-model-select option, #traderMidPane .ta-model-select optgroup, #traderMidPane .ta-effort-select option { background: var(--tm-surface); color: var(--tm-ink); }
#traderMidPane .ta-tabs { display: inline-flex; align-self: flex-start; gap: 3px; padding: 4px; border-radius: 999px; background: var(--ta-block); border: 0; }
#traderMidPane .ta-tab { border: 0; background: transparent; color: var(--tm-ink-2); height: 32px; padding: 0 16px; border-radius: 999px; font: inherit; font-size: 13px; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; }
#traderMidPane .ta-tab[aria-selected="true"] { background: var(--tm-ink); color: var(--tm-bg); font-weight: 600; }
#traderMidPane .ta-count { font-family: var(--f-mono); font-size: 11px; }
#traderMidPane .ta-block { border-radius: 24px; background: var(--ta-block); border: 0; padding: 20px 22px; }
#traderMidPane .ta-prompt { display: flex; flex-direction: column; gap: 12px; font-size: 13.5px; line-height: 1.65; color: var(--tm-ink); }
#traderMidPane .ta-prompt p { margin: 0; }
#traderMidPane .ta-prompt h3 { margin: 0; font-size: 13.5px; font-weight: 600; }
#traderMidPane .ta-prompt ul, #traderMidPane .ta-prompt ol { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 6px; }
#traderMidPane .ta-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 10px; }
#traderMidPane .ta-card { border-radius: 22px; background: var(--ta-block); border: 0; padding: 15px 17px; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
#traderMidPane .ta-card-top { display: flex; align-items: center; gap: 8px; }
#traderMidPane .ta-card-name { flex: 1; min-width: 0; font-family: var(--f-mono); font-size: 12.5px; font-weight: 600; color: var(--tm-ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#traderMidPane .ta-card-text { font-size: 12px; line-height: 1.5; color: var(--tm-ink-2); }
#traderMidPane .ta-card.open { cursor: pointer; transition: background 140ms var(--ease-out); }
#traderMidPane .ta-card.open:hover { background: var(--ta-chip); }
#traderMidPane .ta-card-foot { display: flex; flex-wrap: wrap; gap: 6px; margin-top: auto; }
#traderMidPane .ta-skillhead { display: flex; align-items: center; gap: 12px; }
#traderMidPane .ta-skilltitle { margin: 0; font-size: 16px; font-weight: 600; flex: 1; min-width: 0; color: var(--tm-ink); }
#traderMidPane .ta-skill { display: flex; flex-direction: column; gap: 12px; }
`;

  if (!q('traderLeftCss')) { const st = el('style'); st.id = 'traderLeftCss'; document.head.appendChild(st); }
  q('traderLeftCss').textContent = CSS;
  if (!q('traderMidCss')) { const st = el('style'); st.id = 'traderMidCss'; document.head.appendChild(st); }
  q('traderMidCss').textContent = MID_CSS;

  // ---------- Left Pane Skeleton (NO old Start/Plan/Off buttons!) ----------
  const block = (label, cls) => {
    const sec = el('section', `tl-sec ${cls}`);
    sec.setAttribute('aria-label', label);
    return sec;
  };
  const balanceSec = block('Account balance', 'tl-bal');
  const balanceVal = el('div', 'tl-balance');
  balanceSec.append(balanceVal);

  const pnlSec = block('Profit and loss', 'tl-pnl');
  const pnlGrid = el('div', 'tl-pnl-grid');
  const lossCell = el('div', 'tl-cap-cell down');
  const lossVal = el('div', 'tl-cap-val', '$0.00');
  lossCell.append(lossVal);
  const gainCell = el('div', 'tl-cap-cell up');
  const gainVal = el('div', 'tl-cap-val', '+$0.00');
  gainCell.append(gainVal);
  pnlGrid.append(lossCell, gainCell);
  pnlSec.append(pnlGrid);

  const agentsSec = block('Agents', 'tl-agents');

  const historySec = block('Trade history', 'tl-history');
  const historyClip = el('div', 'td-scroll-clip');
  const historyList = el('div', 'tl-list');
  historyList.setAttribute('role', 'list');
  historyClip.append(historyList);
  historySec.append(historyClip);

  leftPane.replaceChildren(balanceSec, pnlSec, agentsSec, historySec);

  function renderBalance() {
    balanceVal.textContent = live.checked ? money(state.balance) : '\u00a0';
  }

  function deskTradeLegs(dObj, deskNum) {
    const out = [];
    const list = Array.isArray(dObj?.recentTrades) ? dObj.recentTrades : [];
    for (const t of list) {
      if (!t || !t.instrument || t.skipped) continue;
      if (t.mode === 'paper' && !(Number(t.units) > 0)) continue;
      const sym = String(t.instrument);
      const entrySide = String(t.dir || 'long').toLowerCase() === 'short' ? 'sell' : 'buy';
      const exitSide = entrySide === 'buy' ? 'sell' : 'buy';
      const openMs = Date.parse(t.filled_at || t.opened_at);
      if (Number.isFinite(openMs)) {
        out.push({
          id: `d${deskNum}-open-${t.id}`,
          orderId: t.entryOrderId || null,
          mode: t.mode || 'observe',
          time: openMs,
          symbol: sym,
          side: entrySide,
          qty: Number(t.units) || null,
          price: Number(t.entry) || null,
          pnl: null,
          deskNum,
          fromDesk: true,
        });
      }
      if (t.status === 'closed' && t.closed_at) {
        const closeMs = Date.parse(t.closed_at);
        if (Number.isFinite(closeMs)) {
          out.push({
            id: `d${deskNum}-close-${t.id}`,
            orderId: t.exitOrderId || null,
            mode: t.mode || 'observe',
            time: closeMs,
            symbol: sym,
            side: exitSide,
            qty: Number(t.units) || null,
            price: Number(t.exit) || Number(t.entry) || null,
            pnl: Number.isFinite(Number(t.pnl)) ? Number(t.pnl) : null,
            deskNum,
            fromDesk: true,
          });
        }
      }
    }
    return out;
  }

  let _combinedCache = { sig: '', rows: [] };
  function buildCombinedTrades() {
    const brokerList = Array.isArray(state.trades) ? state.trades : [];
    const d1List = Array.isArray(desk.recentTrades) ? desk.recentTrades : [];
    const d2List = Array.isArray(desk2.recentTrades) ? desk2.recentTrades : [];
    const sig = `${brokerList.length}:${brokerList[0]?.id || ''}:${brokerList[0]?.time || ''}|${d1List.length}:${d1List[d1List.length - 1]?.id || ''}:${d1List[d1List.length - 1]?.status || ''}:${d1List[d1List.length - 1]?.pnl ?? ''}|${d2List.length}:${d2List[d2List.length - 1]?.id || ''}:${d2List[d2List.length - 1]?.status || ''}:${d2List[d2List.length - 1]?.pnl ?? ''}`;
    if (sig === _combinedCache.sig) return _combinedCache.rows;

    const deskLegs = [...deskTradeLegs(desk, 1), ...deskTradeLegs(desk2, 2)];
    const byOrderId = new Map();
    for (const leg of deskLegs) {
      if (leg.orderId) byOrderId.set(String(leg.orderId), leg.deskNum);
    }

    const brokerRows = brokerList.map((b) => {
      const bId = String(b.id || '');
      let bestDesk = (bId && byOrderId.has(bId)) ? byOrderId.get(bId) : null;
      if (bestDesk == null) {
        const bKey = normSymKey(b.symbol);
        const bSide = String(b.side || '').toLowerCase() === 'sell' ? 'sell' : 'buy';
        const bMs = typeof b.time === 'number' ? b.time : Date.parse(b.time);
        let bestDiff = 90000;
        for (const leg of deskLegs) {
          if (leg.orderId) continue; // exact-id legs only match their exact order
          if (normSymKey(leg.symbol) !== bKey || leg.side !== bSide) continue;
          const diff = Math.abs(leg.time - bMs);
          if (diff <= bestDiff) {
            bestDiff = diff;
            bestDesk = leg.deskNum;
          }
        }
      }
      return { ...b, deskNum: bestDesk, fromDesk: false };
    });

    // Append observe-mode legs OR genuinely fresh (< 90s) paper fills not yet returned by Alpaca activities/FILL.
    // Never leak older paper legs (or skipped trades) that have no matching broker fill!
    const nowMs = Date.now();
    const brokerIds = new Set(brokerRows.map((b) => String(b.id || '')).filter(Boolean));
    const merged = [...brokerRows];
    for (const leg of deskLegs) {
      if (leg.mode === 'paper' && (nowMs - leg.time) > 90000) continue;
      if (leg.orderId && brokerIds.has(String(leg.orderId))) continue;
      const lKey = normSymKey(leg.symbol);
      const alreadyInBroker = brokerRows.some((b) => {
        const bSide = String(b.side || '').toLowerCase() === 'sell' ? 'sell' : 'buy';
        const bMs = typeof b.time === 'number' ? b.time : Date.parse(b.time);
        return normSymKey(b.symbol) === lKey && bSide === leg.side && Math.abs(bMs - leg.time) <= 90000;
      });
      if (!alreadyInBroker) merged.push(leg);
    }

    const rows = merged.sort((a, b) => num(b.time) - num(a.time)).slice(0, HISTORY_CAP);
    _combinedCache = { sig, rows };
    return rows;
  }

  function renderPnl() {
    const base = state.tradeSummary || { gain: 0, loss: 0, net: 0, wins: 0, losses: 0 };
    let gain = num(base.gain);
    let loss = num(base.loss);
    let wins = num(base.wins);
    let losses = num(base.losses);

    // Include only freshly closed non-skipped trades not yet settled into Alpaca fills
    const combined = buildCombinedTrades();
    for (const t of combined) {
      if (!t.fromDesk || t.pnl == null || !Number.isFinite(Number(t.pnl))) continue;
      const p = Number(t.pnl);
      if (p > 0) { gain += p; wins += 1; }
      else if (p < 0) { loss += p; losses += 1; }
    }
    gain = Math.round(gain * 100) / 100;
    loss = Math.round(loss * 100) / 100;
    const net = Math.round((gain + loss) * 100) / 100;

    const showVal = live.checked || gain > 0 || loss < 0;
    lossVal.textContent = showVal ? (loss < 0 ? money(loss, false) : '$0.00') : '\u00a0';
    gainVal.textContent = showVal ? (gain > 0 ? `+${money(gain, false)}` : '$0.00') : '\u00a0';
    lossCell.className = `tl-cap-cell ${loss < 0 ? 'down' : 'flat'}`;
    gainCell.className = `tl-cap-cell ${gain > 0 ? 'up' : 'flat'}`;
    const s1 = num(desk.effectivePnl);
    const s2 = num(desk2.effectivePnl);
    const todayPart = state.todaySummary
      ? ` · Today Realized ${money(state.todaySummary.net, true)} (${state.todaySummary.wins}W/${state.todaySummary.losses}L)`
      : '';
    const acctTotal = state.pnl && state.pnl.total != null ? ` · Account ${money(state.pnl.total, true)}` : '';
    pnlSec.title = `History Realized ${money(net, true)} (${wins}W/${losses}L)${todayPart} · S1 ${money(s1, true)} · S2 ${money(s2, true)}${acctTotal}`;
  }
  let lastAgentsSig = '';
  function renderAgents() {
    const sig = [
      desk.on, num(desk.effectivePnl), desk2.on, num(desk2.effectivePnl), view.agent || '', view.agentDesk || '',
      ...state.agents.map((a) => `${a.active ? 1 : 0}:${a.state}:${a.activity}:${a.error || ''}`),
      ...state.agents2.map((a) => `${a.active ? 1 : 0}:${a.state}:${a.activity}:${a.error || ''}`),
    ].join('|');
    if (sig === lastAgentsSig && agentsSec.childElementCount > 0) return;
    lastAgentsSig = sig;
    const buildRows = (list, deskId) => list.map((a) => {
      const isSel = view.agent === a.id && view.agentDesk === deskId;
      const cls = `tl-agent${a.active ? ' on' : ''}${a.state === 'error' || a.error ? ' err' : ''}${isSel ? ' sel' : ''}`;
      const row = el('div', cls);
      row.dataset.agent = a.id;
      row.dataset.desk = deskId;
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      row.setAttribute('aria-pressed', String(isSel));
      const tag = deskId === 'desk2' ? 'Desk 2 · ' : 'Desk 1 · ';
      row.title = a.error ? `${tag}${a.name} error: ${a.error}` : `${tag}${a.name}: ${a.activity || 'Idle'}`;
      const info = el('div', 'tl-agent-info');
      info.append(el('span', 'tl-agent-name', a.name), el('span', 'tl-agent-sub', a.error ? `Error: ${a.error}` : (a.activity || 'Idle')));
      row.append(el('span', 'tl-dot'), info);
      return row;
    });
    const mkHead = (label, dObj, extraCls) => {
      const h = el('div', `tl-desk-head${extraCls ? ' ' + extraCls : ''}`);
      const right = el('span', 'tl-desk-right');
      const p = num(dObj.effectivePnl);
      const pCls = p > 0 ? 'up' : p < 0 ? 'down' : '';
      const pnlEl = el('span', `tl-desk-pnl${pCls ? ' ' + pCls : ''}`, money(p, true));
      pnlEl.title = `${label} Session P&L: ${money(p, true)} (Realized ${money(dObj.sessionPnl, true)}, Unrealized ${money(dObj.unrealizedPnl, true)})`;
      right.append(pnlEl, el('span', `tl-desk-tag${dObj.on ? ' on' : ''}`, dObj.on ? 'ON' : 'OFF'));
      h.append(el('span', '', label), right);
      return h;
    };
    agentsSec.replaceChildren(
      mkHead('System 1', desk, ''),
      ...buildRows(state.agents, 'desk1'),
      mkHead('System 2', desk2, 'sep'),
      ...buildRows(state.agents2, 'desk2')
    );
  }
  function tradeRow(t, fresh) {
    const side = String(t.side || '').toLowerCase() === 'sell' ? 'sell' : 'buy';
    const row = el('div', `tl-trade${fresh ? ' new' : ''}`);
    row.setAttribute('role', 'listitem');
    const when = new Date(t.time);
    const timeStr = Number.isNaN(when.getTime()) ? '' : when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const px = Number.isFinite(Number(t.price)) ? Number(t.price) : null;
    const qty = Number.isFinite(Number(t.qty)) ? Number(t.qty) : null;
    const sysTag = t.deskNum === 1 ? 'System 1' : t.deskNum === 2 ? 'System 2' : '';
    row.title = [sysTag, side.toUpperCase(), qty != null ? `${qty}` : '', t.symbol || '', px != null ? `@ ${fmtPx(px)}` : '', timeStr].filter(Boolean).join(' ');

    const dot = el('span', `tl-tdot ${side}`);
    const main = el('div', 'tl-trade-main');
    if (t.deskNum === 1 || t.deskNum === 2) {
      main.append(el('span', `tl-tbadge${t.deskNum === 2 ? ' d2' : ''}`, `S${t.deskNum}`));
    }
    main.append(el('span', 'tl-sym', t.symbol || '—'), el('span', 'tl-tmeta', timeStr || ''));

    let rightEl;
    if (t.pnl != null && Number.isFinite(Number(t.pnl))) {
      const p = Number(t.pnl);
      const cls = p > 0 ? 'up' : p < 0 ? 'down' : 'flat';
      const txt = p > 0 ? `+${money(p, false)}` : p < 0 ? money(p, false) : '$0.00';
      rightEl = el('span', `tl-tpnl ${cls}`, txt);
    } else {
      rightEl = el('span', 'tl-tpnl flat', px != null ? fmtPx(px) : '—');
    }
    row.append(dot, main, rightEl);
    return row;
  }
  let lastHistorySig = '';
  function renderHistory(fresh) {
    const rows = buildCombinedTrades();
    const hasFresh = fresh instanceof Set ? fresh.size > 0 : fresh != null;
    const sig = `${state.currency}|${rows.length}|${rows.map((t) => `${t.id}:${t.deskNum || ''}:${t.pnl ?? t.price ?? ''}`).join(',')}`;
    if (!hasFresh && sig === lastHistorySig && historyList.childElementCount === rows.length) return;
    lastHistorySig = sig;
    const isFresh = (id) => (fresh instanceof Set ? fresh.has(id) : fresh != null && id === fresh);
    const frag = document.createDocumentFragment();
    for (const t of rows) frag.appendChild(tradeRow(t, isFresh(t.id)));
    historyList.replaceChildren(frag);
  }
  const normTrade = (t, i) => ({
    id: t?.id ?? `t-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`,
    time: t?.time ?? Date.now(),
    symbol: String(t?.symbol ?? ''),
    side: t?.side,
    qty: t?.qty,
    price: t?.price,
    pnl: t?.pnl == null ? null : num(t.pnl),
  });

  const left = {
    HISTORY_CAP,
    setCurrency(code) { state.currency = String(code || 'USD').toUpperCase(); renderBalance(); renderPnl(); renderHistory(); },
    setBalance(v) { state.balance = num(v); renderBalance(); },
    setPnl(p) { state.pnl = { today: num(p?.today), total: num(p?.total) }; renderPnl(); },
    setAgents(list) {
      if (!Array.isArray(list)) return;
      state.agents = list.map((a, i) => ({ id: a?.id ?? `agent-${i + 1}`, name: String(a?.name || 'Agent'), active: a?.active === true, state: a?.state || 'idle', activity: a?.activity || 'Idle', error: a?.error || null }));
      renderAgents();
    },
    setAgentActive(id, on) {
      const a = state.agents.find((x) => x.id === id);
      if (a) { a.active = on === true; renderAgents(); }
    },
    addTrade(t) {
      const trade = normTrade(t, 0);
      state.trades.unshift(trade);
      state.trades.length = Math.min(state.trades.length, HISTORY_CAP);
      renderHistory(trade.id);
      return trade.id;
    },
    setTrades(list, opts) {
      const before = new Set(state.trades.map((t) => t.id));
      state.trades = (Array.isArray(list) ? list : []).map(normTrade).sort((a, b) => num(b.time) - num(a.time)).slice(0, HISTORY_CAP);
      renderHistory(opts?.animateNew && before.size ? new Set(state.trades.filter((t) => !before.has(t.id)).map((t) => t.id)) : null);
      if (typeof renderTradeChart === 'function') renderTradeChart();
      if (typeof renderSecTradeChart === 'function') renderSecTradeChart();
      if (typeof renderRealizedPnlChart === 'function') renderRealizedPnlChart();
    },
    clearTrades() { state.trades = []; renderHistory(); },
    state: () => JSON.parse(JSON.stringify(state)),
  };

  // ---------- Middle Pane: Desk Dashboard ----------
  const dashShell = el('div', 'td-shell');
  dashShell.id = 'traderDeskDash';

  // 1) Unified Upper Info & Command Window (anchored 3-column symmetric layout)
  const topbar = el('div', 'td-topbar');
  const topRow = el('div', 'td-top-row');
  const topLeft = el('div', 'td-slot-left');

  const modePill = el('span', 'td-pill');
  const modeDot = el('span', 'td-sdot');
  const modeLabel = el('span', '', 'Stopped');
  modePill.append(modeDot, modeLabel);
  const goalProg = el('span', 'td-goal-prog', '$0.00 / $250.00');
  const mode2Pill = el('span', 'td-pill mono');
  mode2Pill.hidden = true;
  topLeft.append(modePill, goalProg, mode2Pill);

  const controls = el('div', 'td-slot-center');
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Trading Desk Controls');
  const btnStart = el('button', 'td-btn start', 'Start');
  btnStart.type = 'button';
  btnStart.id = 'tdBtnStart';
  btnStart.title = 'Start System 1 (4 AIs) looping until Goal is met or Max Loss is hit';
  const btnAuto = el('button', 'td-btn automatic', 'Automatic');
  btnAuto.type = 'button';
  btnAuto.id = 'tdBtnAuto';
  btnAuto.title = 'Run System 1 continuous autonomous trading until Goal is met or Max Loss is hit';
  const btnSell = el('button', 'td-btn sell', 'Sell');
  btnSell.type = 'button';
  btnSell.id = 'tdBtnSell';
  btnSell.disabled = true;
  btnSell.title = 'Manually sell & close System 1 open position immediately';
  const btnStop = el('button', 'td-btn stop', 'Stop');
  btnStop.type = 'button';
  btnStop.id = 'tdBtnStop';
  btnStop.title = 'Click twice to safely stop System 1';

  const ctrlGap = el('span', 'td-btn-gap');
  const btnStart2 = el('button', 'td-btn start2', 'Start Second');
  btnStart2.type = 'button';
  btnStart2.id = 'tdBtnStart2';
  btnStart2.title = 'Start independent System 2 (4 separate AIs — 8 AIs total) trading alongside System 1';
  const btnSell2 = el('button', 'td-btn sell', 'Sell 2');
  btnSell2.type = 'button';
  btnSell2.id = 'tdBtnSell2';
  btnSell2.hidden = true;
  btnSell2.disabled = true;
  btnSell2.title = 'Manually sell & close System 2 open position immediately';
  const btnStop2 = el('button', 'td-btn stop', 'Stop 2');
  btnStop2.type = 'button';
  btnStop2.id = 'tdBtnStop2';
  btnStop2.hidden = true;
  btnStop2.title = 'Click twice to safely stop System 2';

  controls.append(btnStart, btnAuto, btnSell, btnStop, ctrlGap, btnStart2, btnSell2, btnStop2);

  const topRight = el('div', 'td-slot-right');
  const btnMetaAuto = el('button', 'td-btn meta', 'Auto-Improve');
  btnMetaAuto.type = 'button';
  btnMetaAuto.id = 'tdBtnMetaAuto';
  btnMetaAuto.title = 'Toggle periodic autonomous Meta-Agent self-improvement loop (inspects journal.jsonl, edits skills/params, validates & reloads)';
  const btnReload = el('button', 'td-btn reload', 'Reload');
  btnReload.type = 'button';
  btnReload.id = 'tdBtnReload';
  btnReload.title = 'Validate and cleanly reload Trader Studio (backend, agent harnesses, .md skills, and UI) without restarting Zenith';
  topRight.append(btnMetaAuto, btnReload);
  topRow.append(topLeft, controls, topRight);

  const botRow = el('div', 'td-bot-row');
  const botLeft = el('div', 'td-slot-left');
  const posPill = el('span', 'td-pill up mono');
  posPill.hidden = true;
  const pos2Pill = el('span', 'td-pill up mono');
  pos2Pill.hidden = true;
  const cyclePill = el('span', 'td-pill mono');
  cyclePill.hidden = true;
  botLeft.append(posPill, pos2Pill, cyclePill);

  const settingsCenter = el('div', 'td-slot-center td-settings-center');

  const goalGroup = el('div', 'td-goal-group');
  const goalLabel = el('label', 'td-goal-label', 'Goal');
  goalLabel.htmlFor = 'tdGoalInput';
  const goalWrap = el('div', 'td-goal-wrap');
  const goalCur = el('span', 'td-goal-cur', '$');
  const goalInput = document.createElement('input');
  goalInput.id = 'tdGoalInput';
  goalInput.className = 'td-goal-input';
  goalInput.type = 'number';
  goalInput.min = '1';
  goalInput.step = '10';
  goalInput.value = String(desk.goal);
  goalInput.title = 'Profit goal (USD) — agents loop until this profit is reached';
  goalWrap.append(goalCur, goalInput);
  goalGroup.append(goalLabel, goalWrap);

  const lossGroup = el('div', 'td-goal-group');
  const lossLabel = el('label', 'td-goal-label', 'Max Loss');
  lossLabel.htmlFor = 'tdMaxLossInput';
  const lossWrap = el('div', 'td-goal-wrap');
  const lossCur = el('span', 'td-goal-cur', '-$');
  const maxLossInput = document.createElement('input');
  maxLossInput.id = 'tdMaxLossInput';
  maxLossInput.className = 'td-goal-input';
  maxLossInput.type = 'number';
  maxLossInput.min = '1';
  maxLossInput.step = '10';
  maxLossInput.value = String(desk.maxLoss);
  maxLossInput.title = 'Max loss limit (USD) — agents stop and flatten if loss reaches this amount';
  lossWrap.append(lossCur, maxLossInput);
  lossGroup.append(lossLabel, lossWrap);

  const loopGroup = el('div', 'td-goal-group');
  const loopLabel = el('label', 'td-goal-label', 'Loop');
  loopLabel.htmlFor = 'tdJevLoopInput';
  const loopWrap = el('div', 'td-goal-wrap');
  const loopInput = document.createElement('input');
  loopInput.id = 'tdJevLoopInput';
  loopInput.className = 'td-goal-input sm';
  loopInput.type = 'number';
  loopInput.min = '1';
  loopInput.max = '60';
  loopInput.step = '1';
  loopInput.value = String(desk.jevLoopSec);
  loopInput.title = 'How often JEV evaluates the market (1–60 seconds)';
  const loopUnit = el('span', 'td-goal-cur', 's');
  loopWrap.append(loopInput, loopUnit);
  loopGroup.append(loopLabel, loopWrap);

  const aggGroup = el('div', 'td-goal-group');
  const aggLabel = el('span', 'td-goal-label', 'Pace');
  const aggSeg = el('div', 'td-seg');
  aggSeg.id = 'tdAggressionSeg';
  aggSeg.setAttribute('role', 'group');
  aggSeg.setAttribute('aria-label', 'Trade Aggression Mode');
  const aggBtns = {
    low: el('button', 'td-seg-btn low', 'Low'),
    medium: el('button', 'td-seg-btn medium', 'Med'),
    high: el('button', 'td-seg-btn high', 'High'),
  };
  aggBtns.low.type = 'button'; aggBtns.low.title = 'Low (Cautious): deepest lows only, 90s min hold, fewer trades';
  aggBtns.medium.type = 'button'; aggBtns.medium.title = 'Medium (Balanced): clean dips, 45s min hold, steady trades';
  aggBtns.high.type = 'button'; aggBtns.high.title = 'High (Aggressive): active dip-sniping, 25s min hold, frequent trades';
  aggSeg.append(aggBtns.low, aggBtns.medium, aggBtns.high);
  aggGroup.append(aggLabel, aggSeg);

  settingsCenter.append(goalGroup, lossGroup, loopGroup, aggGroup);

  const botRight = el('div', 'td-slot-right');
  const liveFeed = el('span', 'td-live-feed', 'Ready');
  botRight.append(liveFeed);

  botRow.append(botLeft, settingsCenter, botRight);
  topbar.append(topRow, botRow);

    btnSell.addEventListener('click', async () => {
    const api = window.zenith?.trader?.desk;
    if (!api?.sellNow || desk.selling) return;
    const openDesk = (desk.positions || []).find((p) => p.status === 'open');
    const desk2Syms = new Set((desk2.positions || []).filter((p) => p.status === 'open').map((p) => normSymKey(p.instrument)));
    const openBroker = (desk.brokerPositions || []).find((p) => !desk2Syms.has(normSymKey(p.symbol))) || null;
    const targetSym = (openDesk && openDesk.instrument) || (openBroker && openBroker.symbol) || '';
    desk.selling = true;
    desk.error = '';
    renderDashboard();
    try {
      const r = await api.sellNow(targetSym);
      if (r && r.status) applyDesk(r.status);
      if (r && !r.ok && r.error) desk.error = r.error;
      // Refresh balance, trade history, positions & chart in background so Sell UI unlocks immediately!
      Promise.all([pullBalance(), pullHistory(), pullBrokerPositions(), pullChart(true)]).catch(() => {});
    } catch (e) {
      desk.error = String((e && e.message) || e);
    } finally {
      desk.selling = false;
      renderDashboard();
    }
  });

  btnSell2.addEventListener('click', async () => {
    const api = window.zenith?.trader?.desk;
    if (!api?.sellNow || desk2.selling) return;
    const openDesk2 = (desk2.positions || []).find((p) => p.status === 'open');
    const targetSym = (openDesk2 && openDesk2.instrument) || '';
    desk2.selling = true;
    desk2.error = '';
    renderDashboard();
    try {
      const r = await api.sellNow(`desk2:${targetSym}`);
      if (r && r.status) applyDesk(r.status);
      if (r && !r.ok && r.error) desk2.error = r.error;
      Promise.all([pullBalance(), pullHistory(), pullBrokerPositions(), pullSecChart(true)]).catch(() => {});
    } catch (e) {
      desk2.error = String((e && e.message) || e);
    } finally {
      desk2.selling = false;
      renderDashboard();
    }
  });

  // Meta-Agent Auto-Improve toggle + Validated Full Studio Reload button
  const metaState = { enabled: false, running: false, cycles: 0, lastSummary: '' };
  function paintMetaBtn() {
    btnMetaAuto.classList.toggle('active', metaState.enabled);
    btnMetaAuto.textContent = metaState.running ? 'Auditing…' : (metaState.enabled ? 'Auto-Improve · On' : 'Auto-Improve');
    if (metaState.lastSummary) btnMetaAuto.title = `Meta-Agent (${metaState.cycles} cycles): ${metaState.lastSummary}`;
  }
  btnMetaAuto.addEventListener('click', async () => {
    const api = window.zenith?.trader?.meta;
    if (!api) return;
    btnMetaAuto.disabled = true;
    try {
      const r = metaState.enabled ? await api.autoStop() : await api.autoStart({ intervalMin: 15 });
      if (r) { Object.assign(metaState, r); paintMetaBtn(); }
    } finally {
      btnMetaAuto.disabled = false;
    }
  });
  btnReload.addEventListener('click', async () => {
    const api = window.zenith?.trader?.studio;
    if (!api?.reload) return;
    btnReload.disabled = true;
    btnReload.classList.add('busy');
    btnReload.textContent = 'Reloading…';
    try {
      const r = await api.reload({ resumeIfRunning: Boolean(desk.on || desk2.on) });
      if (r && r.ok === false) {
        desk.error = r.error || 'Reload validation failed.';
        renderDashboard();
      }
    } catch (e) {
      desk.error = String((e && e.message) || e);
      renderDashboard();
    } finally {
      btnReload.disabled = false;
      btnReload.classList.remove('busy');
      btnReload.textContent = 'Reload';
    }
  });
  if (window.zenith?.trader?.meta?.status) {
    window.zenith.trader.meta.status().then((r) => { if (r) { Object.assign(metaState, r); paintMetaBtn(); } }).catch(() => {});
  }
  if (window.zenith?.trader?.meta?.onChange) {
    const offMeta = window.zenith.trader.meta.onChange((r) => { if (r) { Object.assign(metaState, r); paintMetaBtn(); } });
    if (typeof offMeta === 'function') cleanups.push(offMeta);
  }

  // Compact Error Banner (hidden when no errors)
  const errBar = el('div', 'td-err-bar');
  errBar.id = 'tdErrBar';
  errBar.hidden = true;
  const errHead = el('div', 'td-err-head');
  const errText = el('span', 'td-err-text');
  let errExpanded = false;
  const errMore = el('button', 'td-err-more', '');
  errMore.type = 'button';
  errMore.hidden = true;
  errMore.addEventListener('click', () => { errExpanded = !errExpanded; renderDashboard(); });
  const errClose = el('button', 'td-err-close', '×');
  errClose.type = 'button';
  errClose.title = 'Dismiss errors';
  errClose.addEventListener('click', async () => {
    desk.error = '';
    desk.lastError = null;
    desk.errors = [];
    desk2.error = '';
    desk2.lastError = null;
    desk2.errors = [];
    errExpanded = false;
    renderDashboard();
    try { await window.zenith?.trader?.desk?.clearErrors?.('all'); } catch (e) {}
    try { await window.zenith?.trader?.desk?.restart?.({ deskId: 'desk2', action: 'clearErrors' }); } catch (e) {}
  });
  const errClip = el('div', 'td-scroll-clip');
  errClip.hidden = true;
  const errList = el('div', 'td-err-list');
  errList.hidden = true;
  errClip.append(errList);
  errHead.append(el('b', '', 'Error'), errText, errMore, errClose);
  errBar.append(errHead, errClip);

  // 2) 3-Column Dual-Desk Grid: Left = 4 Compact Panels (Handoffs 1, Commands 1, Handoffs 2, Commands 2) | Mid = Desk 1 Charts | Right = Desk 2 Charts
  const grid = el('div', 'td-grid');
  const leftCol = el('div', 'td-left-col');

  const mdPanel = el('section', 'td-panel td-md-panel');
  mdPanel.id = 'tdHandoffsPanel';
  mdPanel.setAttribute('aria-label', 'System 1 Agent Handoffs');
  const mdHead = el('div', 'td-panel-head');
  const mdTitle = el('span', 'td-panel-title', 'Handoffs');
  const mdTag1 = el('span', 'td-panel-tag', '1');
  mdTitle.append(mdTag1);
  const mdMeta = el('span', 'td-panel-meta', '0');
  mdHead.append(mdTitle, mdMeta);
  const mdClip = el('div', 'td-scroll-clip');
  const mdBody = el('div', 'td-panel-body');
  mdBody.id = 'tdHandoffsList';
  mdClip.append(mdBody);
  mdPanel.append(mdHead, mdClip);

  const cmdPanel = el('section', 'td-panel td-cmd-panel');
  cmdPanel.id = 'tdCmdPanel';
  cmdPanel.setAttribute('aria-label', 'System 1 Agent Commands');
  const cmdHead = el('div', 'td-panel-head');
  const cmdTitle = el('span', 'td-panel-title', 'Commands');
  const cmdTag1 = el('span', 'td-panel-tag', '1');
  cmdTitle.append(cmdTag1);
  const cmdMeta = el('span', 'td-panel-meta', '0');
  cmdHead.append(cmdTitle, cmdMeta);
  const cmdClip = el('div', 'td-scroll-clip');
  const cmdBody = el('div', 'td-panel-body td-cmd-body');
  cmdBody.id = 'tdCmdList';
  cmdClip.append(cmdBody);
  cmdPanel.append(cmdHead, cmdClip);

  const mdPanel2 = el('section', 'td-panel td-md-panel');
  mdPanel2.id = 'tdHandoffsPanel2';
  mdPanel2.setAttribute('aria-label', 'System 2 Agent Handoffs');
  const mdHead2 = el('div', 'td-panel-head');
  const mdTitle2 = el('span', 'td-panel-title', 'Handoffs');
  const mdTag2 = el('span', 'td-panel-tag', '2');
  mdTitle2.append(mdTag2);
  const mdMeta2 = el('span', 'td-panel-meta', '0');
  mdHead2.append(mdTitle2, mdMeta2);
  const mdClip2 = el('div', 'td-scroll-clip');
  const mdBody2 = el('div', 'td-panel-body');
  mdBody2.id = 'tdHandoffsList2';
  mdClip2.append(mdBody2);
  mdPanel2.append(mdHead2, mdClip2);

  const cmdPanel2 = el('section', 'td-panel td-cmd-panel');
  cmdPanel2.id = 'tdCmdPanel2';
  cmdPanel2.setAttribute('aria-label', 'System 2 Agent Commands');
  const cmdHead2 = el('div', 'td-panel-head');
  const cmdTitle2 = el('span', 'td-panel-title', 'Commands');
  const cmdTag2 = el('span', 'td-panel-tag', '2');
  cmdTitle2.append(cmdTag2);
  const cmdMeta2 = el('span', 'td-panel-meta', '0');
  cmdHead2.append(cmdTitle2, cmdMeta2);
  const cmdClip2 = el('div', 'td-scroll-clip');
  const cmdBody2 = el('div', 'td-panel-body td-cmd-body');
  cmdBody2.id = 'tdCmdList2';
  cmdClip2.append(cmdBody2);
  cmdPanel2.append(cmdHead2, cmdClip2);

  leftCol.append(mdPanel, cmdPanel, mdPanel2, cmdPanel2);

  const rightTemplate = el('section', 'td-panel td-template');
  rightTemplate.id = 'tdRightTemplate';
  rightTemplate.setAttribute('aria-label', 'Live Trade & Session P&L Charts');

  // Top Chart: Active Trade / Live Instrument Price Chart
  const tradeCard = el('div', 'td-chart-card trade');
  tradeCard.id = 'tdTradeChartBox';
  const tradeHead = el('div', 'td-chart-head');
  const tradeLeft = el('div', 'td-chart-left');
  const tradeSymEl = el('span', 'td-chart-sym', 'NVDA');
  const tradeBadgeEl = el('span', 'td-chart-badge watch', 'WATCHING');
  const tradePxEl = el('span', 'td-chart-px', '—');
  const tradeCtrls = el('div', 'td-chart-ctrls');
  const btnTf5s = el('button', 'td-cbtn', '5s'); btnTf5s.type = 'button'; btnTf5s.title = '5-second live candles (up to 45m)';
  const btnTf15s = el('button', 'td-cbtn', '15s'); btnTf15s.type = 'button'; btnTf15s.title = '15-second live candles (up to 2h)';
  const btnTf1 = el('button', 'td-cbtn on', '1m'); btnTf1.type = 'button'; btnTf1.title = '1-minute candles (up to 10h)';
  const btnTf5 = el('button', 'td-cbtn', '5m'); btnTf5.type = 'button'; btnTf5.title = '5-minute candles (up to 60h)';
  const btnZoomOut = el('button', 'td-cbtn', '−'); btnZoomOut.type = 'button'; btnZoomOut.title = 'Zoom out (show more candles)';
  const btnZoomIn = el('button', 'td-cbtn', '+'); btnZoomIn.type = 'button'; btnZoomIn.title = 'Zoom in (fewer candles)';
  const btnLiveSnap = el('button', 'td-cbtn live', 'Live'); btnLiveSnap.type = 'button'; btnLiveSnap.hidden = true; btnLiveSnap.title = 'Jump back to latest live candle';
  tradeCtrls.append(btnTf5s, btnTf15s, btnTf1, btnTf5, btnZoomOut, btnZoomIn, btnLiveSnap);
  tradeLeft.append(tradeSymEl, tradeBadgeEl, tradePxEl, tradeCtrls);
  const tradeRight = el('div', 'td-chart-right');
  const tradePnlEl = el('span', 'td-chart-pnl flat', '');
  tradePnlEl.hidden = true;
  tradeRight.append(tradePnlEl);
  tradeHead.append(tradeLeft, tradeRight);
  const tradeStage = el('div', 'td-chart-stage');
  tradeStage.id = 'tdTradeChartStage';
  tradeStage.title = 'Hover for crosshair · Drag or scroll to pan · Ctrl+Scroll or +/− to zoom';
  const tradeTip = el('div', 'td-chart-tip');
  tradeTip.hidden = true;
  const tradeEmpty = el('div', 'td-chart-empty', 'Loading live price chart...');
  tradeStage.append(tradeTip, tradeEmpty);
  tradeCard.append(tradeHead, tradeStage);

  // Bottom Chart: System 1 Session P&L Curve
  const pnlCard = el('div', 'td-chart-card pnl');
  pnlCard.id = 'tdPnlChartBox';
  const pnlHead = el('div', 'td-chart-head');
  const pnlLeft = el('div', 'td-chart-left');
  const pnlTitleEl = el('span', 'td-chart-sym', 'Session P&L · 1');
  pnlLeft.append(pnlTitleEl);
  const pnlRight = el('div', 'td-chart-right');
  const pnlValEl = el('span', 'td-chart-pnl flat', '$0.00');
  pnlRight.append(pnlValEl);
  pnlHead.append(pnlLeft, pnlRight);
  const pnlStage = el('div', 'td-chart-stage');
  pnlStage.id = 'tdPnlChartStage';
  const pnlTip = el('div', 'td-chart-tip');
  pnlTip.hidden = true;
  const pnlEmpty = el('div', 'td-chart-empty', 'Starts at $0.00 when running.');
  pnlStage.append(pnlTip, pnlEmpty);
  pnlCard.append(pnlHead, pnlStage);

  rightTemplate.append(tradeCard, pnlCard);

  // Column 3 (Repurposed Right-Hand Space): Secondary Selectable Chart + Realized P&L Curve
  const secPanel = el('section', 'td-panel td-template td-right-expanded');
  secPanel.id = 'tdRightExpandedPanel';
  secPanel.setAttribute('aria-label', 'Secondary Watch Chart & Realized P&L');

  const secTradeCard = el('div', 'td-chart-card trade');
  secTradeCard.id = 'tdSecChartBox';
  const secTradeHead = el('div', 'td-chart-head');
  const secTradeLeft = el('div', 'td-chart-left');
  const secSymSel = document.createElement('select');
  secSymSel.id = 'tdSecSymSelect';
  secSymSel.className = 'td-sym-select';
  secSymSel.title = 'Select market for secondary live chart';
  for (const s of SEC_SYMBOLS) {
    const opt = document.createElement('option');
    opt.value = s;
    opt.textContent = s;
    if (s === secChartState.symbol) opt.selected = true;
    secSymSel.append(opt);
  }
  const secBadgeEl = el('span', 'td-chart-badge watch', 'LIVE');
  const secPxEl = el('span', 'td-chart-px', '—');
  const secCtrls = el('div', 'td-chart-ctrls');
  const btnSec5s = el('button', 'td-cbtn', '5s'); btnSec5s.type = 'button'; btnSec5s.title = '5-second live candles (up to 45m)';
  const btnSec15s = el('button', 'td-cbtn', '15s'); btnSec15s.type = 'button'; btnSec15s.title = '15-second live candles (up to 2h)';
  const btnSec1m = el('button', 'td-cbtn on', '1m'); btnSec1m.type = 'button'; btnSec1m.title = '1-minute candles (up to 10h)';
  const btnSec5m = el('button', 'td-cbtn', '5m'); btnSec5m.type = 'button'; btnSec5m.title = '5-minute candles (up to 60h)';
  const btnSecZoomOut = el('button', 'td-cbtn', '−'); btnSecZoomOut.type = 'button'; btnSecZoomOut.title = 'Zoom out (show more candles)';
  const btnSecZoomIn = el('button', 'td-cbtn', '+'); btnSecZoomIn.type = 'button'; btnSecZoomIn.title = 'Zoom in (fewer candles)';
  const btnSecLiveSnap = el('button', 'td-cbtn live', 'Live'); btnSecLiveSnap.type = 'button'; btnSecLiveSnap.hidden = true; btnSecLiveSnap.title = 'Jump back to latest live candle';
  secCtrls.append(btnSec5s, btnSec15s, btnSec1m, btnSec5m, btnSecZoomOut, btnSecZoomIn, btnSecLiveSnap);
  secTradeLeft.append(secSymSel, secBadgeEl, secPxEl, secCtrls);
  const secTradeRight = el('div', 'td-chart-right');
  const secPnlEl = el('span', 'td-chart-pnl flat', '');
  secPnlEl.hidden = true;
  secTradeRight.append(secPnlEl);
  secTradeHead.append(secTradeLeft, secTradeRight);
  const secTradeStage = el('div', 'td-chart-stage');
  secTradeStage.id = 'tdSecChartStage';
  secTradeStage.title = 'Hover for crosshair · Drag or scroll to pan · Ctrl+Scroll or +/− to zoom';
  const secTradeTip = el('div', 'td-chart-tip');
  secTradeTip.hidden = true;
  const secTradeEmpty = el('div', 'td-chart-empty', 'Loading live price chart...');
  secTradeStage.append(secTradeTip, secTradeEmpty);
  secTradeCard.append(secTradeHead, secTradeStage);

  const realPnlCard = el('div', 'td-chart-card pnl');
  realPnlCard.id = 'tdRealizedPnlBox';
  const realPnlHead = el('div', 'td-chart-head');
  const realPnlLeft = el('div', 'td-chart-left');
  const realPnlTitleEl = el('span', 'td-chart-sym', 'Session P&L · 2');
  realPnlLeft.append(realPnlTitleEl);
  const realPnlRight = el('div', 'td-chart-right');
  const realPnlValEl = el('span', 'td-chart-pnl flat', '$0.00');
  realPnlRight.append(realPnlValEl);
  realPnlHead.append(realPnlLeft, realPnlRight);
  const realPnlStage = el('div', 'td-chart-stage');
  realPnlStage.id = 'tdRealizedPnlStage';
  const realPnlTip = el('div', 'td-chart-tip');
  realPnlTip.hidden = true;
  const realPnlEmpty = el('div', 'td-chart-empty', 'Starts at $0.00 when Second runs.');
  realPnlStage.append(realPnlTip, realPnlEmpty);
  realPnlCard.append(realPnlHead, realPnlStage);

  secPanel.append(secTradeCard, realPnlCard);

  grid.append(leftCol, rightTemplate, secPanel);
  dashShell.append(topbar, errBar, grid);

  // ---------- SVG Chart Helpers & Renderers ----------
  const SVG_NS = 'http://www.w3.org/2000/svg';
  let _themeColCache = { key: '', cols: null };
  function getChartColors() {
    const themeKey = `${document.documentElement.dataset.theme || ''}:${matchMedia('(prefers-color-scheme: light)').matches ? 'L' : 'D'}`;
    if (_themeColCache.key === themeKey && _themeColCache.cols) return _themeColCache.cols;
    const style = getComputedStyle(midPane);
    const cols = {
      colUp: style.getPropertyValue('--tm-up').trim() || '#2ee58a',
      colDown: style.getPropertyValue('--tm-down').trim() || '#ff554d',
      colAct: style.getPropertyValue('--tm-act').trim() || '#ff9500',
      colInk: style.getPropertyValue('--tm-ink').trim() || '#ffffff',
      colBg: style.getPropertyValue('--tm-well').trim() || '#060607',
    };
    _themeColCache = { key: themeKey, cols };
    return cols;
  }
  const svgEl = (tag, attrs) => {
    const n = document.createElementNS(SVG_NS, tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, String(v));
    return n;
  };
  const fmtPx = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return '—';
    const a = Math.abs(n);
    const dec = a >= 100 ? 2 : a >= 10 ? 2 : a >= 1 ? 3 : a >= 0.1 ? 4 : 5;
    return `$${n.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })}`;
  };
  const fmtShortClock = (ms, withSec = false) => {
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], withSec ? { hour: '2-digit', minute: '2-digit', second: '2-digit' } : { hour: '2-digit', minute: '2-digit' });
  };

  function resolveChartContextFor(d, fallbackSym) {
    const trades = Array.isArray(d.recentTrades) ? d.recentTrades : [];
    const openTrade = trades.find((t) => t.status === 'open')
      || (Array.isArray(d.positions) ? d.positions.find((p) => p.status === 'open') : null);
    if (openTrade) return { mode: 'open', symbol: openTrade.instrument, trade: openTrade };

    // Briefly show a just-closed trade (within 3 minutes), then return to live moving market
    const nowMs = Date.now();
    const freshClosed = trades
      .filter((t) => t.status === 'closed' && t.closed_at && (nowMs - Date.parse(t.closed_at)) < 180000)
      .slice(-1)[0] || null;
    if (freshClosed) return { mode: 'closed', symbol: freshClosed.instrument, trade: freshClosed };

    const watched = d.watchedInstrument || fallbackSym || 'NVDA';
    const sym = watched.includes('/') ? (fallbackSym || 'NVDA') : watched;
    return { mode: 'watch', symbol: sym, trade: null };
  }
  const resolveChartContext = () => resolveChartContextFor(desk, 'NVDA');
  const resolveSecChartContext = () => {
    const ctx2 = resolveChartContextFor(desk2, secChartState.symbol || 'AMD');
    return (ctx2.mode === 'open' || ctx2.mode === 'closed' || desk2.on)
      ? ctx2
      : { mode: 'watch', symbol: secChartState.symbol || 'AMD', trade: null };
  };

  function sanitizeClientBars(raw) {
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

  function collectSymbolMarkers(sym, targetDesk) {
    const dObj = targetDesk || desk;
    const key = normSymKey(sym);
    const markers = []; // { side: 'buy'|'sell', ms, price, source, label }
    const addMarker = (side, ms, price, source) => {
      if (!Number.isFinite(ms) || !Number.isFinite(price) || price <= 0) return;
      // Deduplicate markers of same side within 45s, or delayed broker fill legs from the same order within 3m at same price
      if (markers.some((m) => m.side === side && (
        Math.abs(m.ms - ms) < 45000 ||
        (source === 'fill' && m.source !== 'fill' && Math.abs(m.ms - ms) < 180000 && Math.abs(m.price - price) / price < 0.002)
      ))) return;
      markers.push({ side, ms, price, source });
    };
    for (const t of (Array.isArray(dObj.recentTrades) ? dObj.recentTrades : [])) {
      if (!t || t.skipped || (t.mode === 'paper' && !(Number(t.units) > 0))) continue;
      if (normSymKey(t.instrument) !== key) continue;
      if (Array.isArray(t.fills) && t.fills.length) {
        for (const fl of t.fills) {
          const ms = Date.parse(fl.at);
          if (Number.isFinite(ms) && Number.isFinite(Number(fl.price))) {
            addMarker(fl.side === 'sell' ? 'sell' : 'buy', ms, Number(fl.price), 'desk-tranche');
          }
        }
      } else {
        const openMs = Date.parse(t.filled_at || t.opened_at);
        if (Number.isFinite(openMs)) addMarker(t.dir === 'short' ? 'sell' : 'buy', openMs, Number(t.entry), 'desk');
      }
      if (t.status === 'closed' && t.closed_at && Number.isFinite(Number(t.exit))) {
        const closeMs = Date.parse(t.closed_at);
        if (Number.isFinite(closeMs)) addMarker(t.dir === 'short' ? 'buy' : 'sell', closeMs, Number(t.exit), 'desk');
      }
    }
    for (const f of (Array.isArray(state.trades) ? state.trades : [])) {
      if (normSymKey(f.symbol) !== key) continue;
      const ms = typeof f.time === 'number' ? f.time : Date.parse(f.time);
      const side = String(f.side || '').toLowerCase() === 'sell' ? 'sell' : 'buy';
      if (Number.isFinite(ms) && Number.isFinite(Number(f.price))) addMarker(side, ms, Number(f.price), 'fill');
    }
    markers.sort((a, b) => a.ms - b.ms);
    return markers;
  }

  function drawPriceCandlesSvg({ stage, tip, empty, st, sym, livePx, trade, mode, isPanning, targetDesk }) {
    const allBars = (st.symbol === sym && Array.isArray(st.bars)) ? st.bars : [];
    if (!allBars.length) {
      const oldSvg = stage.querySelector('svg');
      if (oldSvg) oldSvg.remove();
      stage._renderSig = '';
      empty.hidden = false;
      empty.textContent = st.loading ? `Loading ${sym} live candles...` : `Waiting for ${sym} market data...`;
      return;
    }
    empty.hidden = true;

    const total = allBars.length;
    const count = Math.min(total, st.viewCount);
    const endIdx = Math.max(count, total - st.offset);
    const startIdx = Math.max(0, endIdx - count);
    const rect = stage.getBoundingClientRect();
    const W = Math.max(260, Math.round(rect.width || 460));
    const H = Math.max(120, Math.round(rect.height || 200));
    const lastAll = allBars[endIdx - 1];
    const firstAll = allBars[startIdx];
    const { colUp, colDown, colAct, colInk, colBg } = getChartColors();
    const markers = collectSymbolMarkers(sym, targetDesk);
    const sig = `${sym}|${st.timeframe}|${W}x${H}|${total}|${startIdx}:${endIdx}|${firstAll?.t}|${lastAll?.t}:${lastAll?.o}:${lastAll?.h}:${lastAll?.l}:${lastAll?.c}|${livePx ?? ''}|${mode}|${trade?.id || ''}:${trade?.entry || ''}:${trade?.stop || ''}|${markers.length}:${markers[markers.length - 1]?.ms || ''}|${colInk}:${colBg}`;
    if (stage._renderSig === sig && stage.querySelector('svg')) return;
    stage._renderSig = sig;

    const oldSvg = stage.querySelector('svg');
    if (oldSvg) oldSvg.remove();

    const bars = allBars.slice(startIdx, endIdx);
    if (st.offset === 0 && livePx != null && bars.length) {
      const last = bars[bars.length - 1];
      bars[bars.length - 1] = {
        ...last,
        c: livePx,
        h: Math.max(last.h, livePx),
        l: Math.min(last.l, livePx),
      };
    }
    const tfMs = st.timeframe === '5s' ? 5000
      : st.timeframe === '15s' ? 15000
      : st.timeframe === '5m' ? 300000
      : 60000;
    const showSec = st.timeframe === '5s' || st.timeframe === '15s';

    const pad = { l: 10, r: 74, t: 14, b: 22 };
    const pw = W - pad.l - pad.r;
    const ph = H - pad.t - pad.b;

    const matchBarIdx = (ms) => {
      if (!bars.length || !Number.isFinite(ms)) return -1;
      const firstT = bars[0].t;
      const lastT = bars[bars.length - 1].t;
      if (ms < firstT || ms > lastT + tfMs * 1.25) return -1;
      for (let i = 0; i < bars.length; i++) {
        const nextT = (i + 1 < bars.length) ? bars[i + 1].t : (bars[i].t + tfMs);
        if (ms >= bars[i].t && ms < nextT) return i;
      }
      if (ms >= lastT && ms <= lastT + tfMs * 1.25) return bars.length - 1;
      return -1;
    };
    const visibleMarkers = markers.map((m) => ({ ...m, idx: matchBarIdx(m.ms) })).filter((m) => m.idx >= 0);

    const candlePrices = [];
    for (const b of bars) { candlePrices.push(b.h, b.l); }
    if (st.offset === 0 && livePx != null) candlePrices.push(livePx);
    let cMin = Math.min(...candlePrices);
    let cMax = Math.max(...candlePrices);
    if (!Number.isFinite(cMin) || !Number.isFinite(cMax)) return;
    const cSpan = Math.max(cMax - cMin, Math.max(cMin * 0.0006, 1e-6));

    const pricesAll = [cMin, cMax];
    const nearCandle = (v) => Number.isFinite(v) && v >= cMin - cSpan * 0.85 && v <= cMax + cSpan * 0.85;
    if (trade && mode === 'open') {
      if (nearCandle(Number(trade.entry))) pricesAll.push(Number(trade.entry));
      if (nearCandle(Number(trade.stop))) pricesAll.push(Number(trade.stop));
    }

    let pMin = Math.min(...pricesAll);
    let pMax = Math.max(...pricesAll);
    if (pMax - pMin < Math.max(pMin * 0.0006, 1e-6)) {
      const mid = (pMin + pMax) / 2;
      const span = Math.max(mid * 0.0008, 0.0001);
      pMin = mid - span;
      pMax = mid + span;
    } else {
      const margin = (pMax - pMin) * 0.12;
      pMin -= margin;
      pMax += margin;
    }

    const yOf = (p) => pad.t + ph - ((p - pMin) / (pMax - pMin)) * ph;
    const priceOfY = (y) => pMin + ((pad.t + ph - y) / Math.max(ph, 1)) * (pMax - pMin);
    const slotCount = Math.max(bars.length, 2);
    const slotOff = slotCount - bars.length;
    const stepX = pw / slotCount;
    const xOfIdx = (i) => Math.round(pad.l + (slotOff + i + 0.5) * stepX) + 0.5;

    const svg = svgEl('svg', { class: 'td-chart-svg', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' });

    // Clean right-side price numbers ONLY
    const gridN = 4;
    const axisX = W - pad.r + 8;
    for (let i = 0; i <= gridN; i++) {
      const val = pMin + ((pMax - pMin) * i) / gridN;
      const y = yOf(val);
      const lbl = svgEl('text', { x: axisX, y: y + 3.5, fill: colInk, 'fill-opacity': '0.68', 'font-size': '10', 'font-family': 'var(--f-mono)' });
      lbl.textContent = fmtPx(val);
      svg.append(lbl);
    }

    // Clean bottom time numbers ONLY (guaranteed non-overlapping pixel spacing)
    const minLabelGap = showSec ? 66 : 50;
    const maxLabels = Math.max(2, Math.min(5, Math.floor(pw / minLabelGap)));
    const rawTickIdxs = bars.length <= 1
      ? [0]
      : Array.from({ length: maxLabels }, (_, k) => Math.round((k * (bars.length - 1)) / (maxLabels - 1)));
    let lastLblX = -Infinity;
    for (const idx of [...new Set(rawTickIdxs)]) {
      if (idx < 0 || idx >= bars.length) continue;
      const x = Math.max(pad.l, Math.min(W - pad.r, xOfIdx(idx)));
      const isFirst = idx === 0;
      const isLast = idx === bars.length - 1;
      if (!isFirst && x - lastLblX < minLabelGap) {
        if (!isLast) continue;
        // Skip last label too if it would collide with previous label
        if (x - lastLblX < minLabelGap * 0.85) continue;
      }
      lastLblX = x;
      const anchor = isFirst ? 'start' : isLast ? 'end' : 'middle';
      const tl = svgEl('text', { x, y: H - 5, fill: colInk, 'fill-opacity': '0.62', 'font-size': '9.5', 'font-family': 'var(--f-mono)', 'text-anchor': anchor });
      tl.textContent = fmtShortClock(bars[idx].t, showSec);
      svg.append(tl);
    }

    // Candlesticks (odd integer width centered on half-pixel wick X)
    const candleW = stepX >= 4
      ? Math.max(3, Math.min(11, (Math.floor(stepX * 0.62) | 1)))
      : Math.max(1.5, Math.min(3, stepX * 0.65));
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const cx = xOfIdx(i);
      const up = b.c >= b.o;
      const c = up ? colUp : colDown;
      const yH = yOf(b.h), yL = yOf(b.l), yO = yOf(b.o), yC = yOf(b.c);
      const rawH = Math.abs(yC - yO);
      const bodyH = Math.max(1.5, rawH);
      const bodyY = rawH < 1.5 ? (yC - bodyH / 2) : Math.min(yO, yC);
      svg.append(svgEl('line', {
        x1: cx, y1: yH, x2: cx, y2: yL,
        stroke: c, 'stroke-width': '1', 'stroke-opacity': '0.92',
      }));
      svg.append(svgEl('rect', {
        x: cx - candleW / 2,
        y: bodyY,
        width: candleW,
        height: bodyH,
        rx: candleW >= 5 ? '1.2' : '0.6',
        fill: c,
        'fill-opacity': '0.94',
      }));
    }

    // Subtle entry & stop price reference lines for an active open trade (connects right-axis badges to exact fill price)
    if (trade && mode === 'open') {
      const isShort = String(trade.dir || 'long').toLowerCase() === 'short';
      const entryPx = Number(trade.entry);
      const stopPx = Number(trade.stop);
      if (Number.isFinite(entryPx) && entryPx >= pMin && entryPx <= pMax) {
        const ey = Math.round(yOf(entryPx)) + 0.5;
        svg.append(svgEl('line', {
          x1: pad.l, y1: ey, x2: W - pad.r, y2: ey,
          stroke: isShort ? colAct : colUp, 'stroke-width': '1', 'stroke-opacity': '0.38', 'stroke-dasharray': '4 4',
        }));
      }
      if (Number.isFinite(stopPx) && stopPx >= pMin && stopPx <= pMax) {
        const sy = Math.round(yOf(stopPx)) + 0.5;
        svg.append(svgEl('line', {
          x1: pad.l, y1: sy, x2: W - pad.r, y2: sy,
          stroke: colDown, 'stroke-width': '1', 'stroke-opacity': '0.28', 'stroke-dasharray': '3 4',
        }));
      }
    }

    // Candle-anchored BUY (▲ below candle low) and SELL (▼ above candle high) markers — never floating in empty air!
    const markersByIdx = new Map();
    for (const m of visibleMarkers) {
      if (!markersByIdx.has(m.idx)) markersByIdx.set(m.idx, []);
      markersByIdx.get(m.idx).push(m);
    }
    for (const [idx, list] of markersByIdx.entries()) {
      const b = bars[idx];
      if (!b) continue;
      const mx = xOfIdx(idx);
      let buyStack = 0;
      let sellStack = 0;
      for (const m of list) {
        if (m.side === 'buy') {
          const anchorY = yOf(b.l) + 7 + buyStack * 9;
          const my = Math.max(pad.t + 6, Math.min(H - pad.b - 5, anchorY));
          buyStack++;
          svg.append(svgEl('polygon', {
            points: `${mx},${my - 4} ${mx - 4.2},${my + 4} ${mx + 4.2},${my + 4}`,
            fill: colUp, stroke: colBg, 'stroke-width': '1',
          }));
        } else {
          const anchorY = yOf(b.h) - 7 - sellStack * 9;
          const my = Math.max(pad.t + 5, Math.min(H - pad.b - 6, anchorY));
          sellStack++;
          svg.append(svgEl('polygon', {
            points: `${mx},${my + 4} ${mx - 4.2},${my - 4} ${mx + 4.2},${my - 4}`,
            fill: colAct, stroke: colBg, 'stroke-width': '1',
          }));
        }
      }
    }

    // Right-axis side-only price badges (de-overlapped cleanly)
    const placedSideYs = [];
    const drawSidePill = (price, text, bgCol, fgCol) => {
      if (!Number.isFinite(price) || price < pMin || price > pMax) return;
      let py = Math.max(pad.t, Math.min(H - pad.b - 15, yOf(price) - 7.5));
      for (const used of placedSideYs) {
        if (Math.abs(py - used) < 16) py = py >= used ? Math.min(H - pad.b - 15, used + 16) : Math.max(pad.t, used - 16);
      }
      if (placedSideYs.some((used) => Math.abs(py - used) < 13)) return;
      placedSideYs.push(py);
      svg.append(svgEl('rect', { x: W - pad.r + 3, y: py, width: pad.r - 5, height: 15, rx: '7.5', fill: bgCol }));
      const txt = svgEl('text', { x: W - pad.r + 8, y: py + 10.5, fill: fgCol, 'font-size': '9.3', 'font-weight': '700', 'font-family': 'var(--f-mono)' });
      txt.textContent = text;
      svg.append(txt);
    };
    if (st.offset === 0 && livePx != null) {
      const lastX = xOfIdx(bars.length - 1);
      const yL = yOf(livePx);
      svg.append(svgEl('circle', { cx: lastX, cy: yL, r: '4.5', fill: colInk, 'fill-opacity': '0.2' }));
      svg.append(svgEl('circle', { cx: lastX, cy: yL, r: '2.3', fill: colInk }));
      drawSidePill(livePx, fmtPx(livePx), colInk, colBg);
    }
    if (trade && mode === 'open') {
      const isShort = String(trade.dir || 'long').toLowerCase() === 'short';
      drawSidePill(Number(trade.entry), fmtPx(trade.entry), isShort ? colAct : colUp, '#04150c');
      drawSidePill(Number(trade.stop), fmtPx(trade.stop), colDown, '#ffffff');
    }

    // Precision '+' Crosshair
    const crossG = svgEl('g', { visibility: 'hidden', 'pointer-events': 'none' });
    const crossV = svgEl('line', { x1: 0, y1: pad.t, x2: 0, y2: H - pad.b, stroke: colInk, 'stroke-opacity': '0.42', 'stroke-width': '1', 'stroke-dasharray': '3 3' });
    const crossH = svgEl('line', { x1: pad.l, y1: 0, x2: W - pad.r, y2: 0, stroke: colInk, 'stroke-opacity': '0.42', 'stroke-width': '1', 'stroke-dasharray': '3 3' });
    const crossDot = svgEl('circle', { cx: 0, cy: 0, r: '3', fill: colInk, stroke: colBg, 'stroke-width': '1.2' });
    const crossYBox = svgEl('rect', { x: W - pad.r + 2, y: 0, width: pad.r - 4, height: 16, rx: '8', fill: colInk });
    const crossYText = svgEl('text', { x: W - pad.r + 8, y: 0, fill: colBg, 'font-size': '9.5', 'font-weight': '700', 'font-family': 'var(--f-mono)' });
    const crossXBox = svgEl('rect', { x: 0, y: H - 17, width: 58, height: 15, rx: '7.5', fill: colInk });
    const crossXText = svgEl('text', { x: 0, y: H - 6.5, fill: colBg, 'font-size': '9', 'font-weight': '700', 'font-family': 'var(--f-mono)', 'text-anchor': 'middle' });
    crossG.append(crossV, crossH, crossDot, crossYBox, crossYText, crossXBox, crossXText);
    svg.append(crossG);

    const hit = svgEl('rect', { x: pad.l, y: pad.t, width: pw, height: ph, fill: 'transparent' });
    hit.addEventListener('mousemove', (ev) => {
      if (isPanning()) return;
      const r = svg.getBoundingClientRect();
      const mx = ((ev.clientX - r.left) / Math.max(r.width, 1)) * W;
      const myRaw = ((ev.clientY - r.top) / Math.max(r.height, 1)) * H;
      const cy = Math.max(pad.t, Math.min(H - pad.b, myRaw));
      const idx = Math.max(0, Math.min(bars.length - 1, Math.floor((mx - pad.l) / Math.max(stepX, 1)) - slotOff));
      const b = bars[idx];
      if (!b) return;
      const cx = xOfIdx(idx);
      const cursorPx = priceOfY(cy);

      crossV.setAttribute('x1', String(cx));
      crossV.setAttribute('x2', String(cx));
      crossH.setAttribute('y1', String(cy));
      crossH.setAttribute('y2', String(cy));
      crossDot.setAttribute('cx', String(cx));
      crossDot.setAttribute('cy', String(cy));

      const yPillTop = Math.max(pad.t, Math.min(H - pad.b - 16, cy - 8));
      crossYBox.setAttribute('y', String(yPillTop));
      crossYText.setAttribute('y', String(yPillTop + 11));
      crossYText.textContent = fmtPx(cursorPx);

      const timeTxt = fmtShortClock(b.t, showSec);
      const tw = Math.max(44, timeTxt.length * 6.4 + 12);
      const tx = Math.max(pad.l, Math.min(W - pad.r - tw, cx - tw / 2));
      crossXBox.setAttribute('x', String(tx));
      crossXBox.setAttribute('width', String(tw));
      crossXText.setAttribute('x', String(tx + tw / 2));
      crossXText.textContent = timeTxt;

      crossG.setAttribute('visibility', 'visible');
      tip.hidden = false;

      const mks = markersByIdx.get(idx);
      const mkTxt = mks && mks.length ? ` · ${mks.map((m) => `${m.side.toUpperCase()} ${fmtPx(m.price)}`).join(', ')}` : '';
      let cursorPnlTxt = '';
      if (trade && mode === 'open' && Number(trade.units) > 0 && Number.isFinite(Number(trade.entry))) {
        const diff = String(trade.dir || 'long').toLowerCase() === 'short' ? (Number(trade.entry) - cursorPx) : (cursorPx - Number(trade.entry));
        cursorPnlTxt = ` · ${money(diff * Number(trade.units), true)}`;
      }
      tip.textContent = `${fmtPx(cursorPx)}${cursorPnlTxt}  |  O ${fmtPx(b.o)}  H ${fmtPx(b.h)}  L ${fmtPx(b.l)}  C ${fmtPx(b.c)}${mkTxt}`;
    });
    hit.addEventListener('mouseleave', () => {
      crossG.setAttribute('visibility', 'hidden');
      tip.hidden = true;
    });
    svg.append(hit);

    stage.prepend(svg);
  }

  // Unified self-healing price chart controller (powers BOTH System 1 & System 2 charts with zero duplicated logic)
  function createPriceChart({
    st, defaultSym, resolveCtx, targetDesk,
    stage, tip, empty, symEl, symSel, badgeEl, pxEl, pnlEl,
    tfBtns, btnZoomInEl, btnZoomOutEl, btnLiveSnapEl,
  }) {
    let panDrag = null;
    const pollMsFor = (tf) => (tf === '5s' ? 1500 : tf === '15s' ? 2500 : tf === '1m' ? 3500 : 5000);

    function clampView() {
      const total = st.bars.length;
      st.viewCount = Math.max(20, Math.min(480, Math.round(st.viewCount || 90)));
      const maxOff = Math.max(0, total - Math.min(total, st.viewCount));
      st.offset = Math.max(0, Math.min(maxOff, Math.round(st.offset || 0)));
      btnLiveSnapEl.hidden = st.offset === 0;
      for (const [tf, btn] of Object.entries(tfBtns)) btn.classList.toggle('on', (st.chosenTf || st.timeframe) === tf);
    }

    function scheduleNext(ms) {
      clearTimeout(st.timer);
      st.timer = null;
      if (disposed || activeStudio !== 'trader') return;
      st.timer = setTimeout(() => pull(false), Math.max(800, ms));
    }

    function render() {
      try {
        const ctx = resolveCtx();
        const sym = ctx.symbol || st.symbol || defaultSym;
        const trade = ctx.trade;
        if (symSel) {
          if (sym && ![...symSel.options].some((o) => o.value === sym)) {
            const opt = document.createElement('option');
            opt.value = sym;
            opt.textContent = sym;
            symSel.append(opt);
          }
          if (symSel.value !== sym) symSel.value = sym;
          symSel.disabled = Boolean(targetDesk.on || (trade && ctx.mode === 'open'));
        } else if (symEl) {
          symEl.textContent = sym;
        }

        const livePx = (st.symbol === sym && Number.isFinite(Number(st.livePrice)))
          ? Number(st.livePrice)
          : (Number.isFinite(Number(targetDesk.livePrices?.[sym])) ? Number(targetDesk.livePrices[sym]) : (trade?.livePrice ?? trade?.entry ?? null));

        pxEl.textContent = livePx != null ? fmtPx(livePx) : '—';
        clampView();

        if (ctx.mode === 'open' && trade) {
          const isShort = String(trade.dir || 'long').toLowerCase() === 'short';
          const dir = isShort ? 'SHORT' : 'LONG';
          const bCnt = Number(trade.buysCount) || 1;
          const sCnt = Number(trade.sellsCount) || 0;
          const qtyStr = Number(trade.units) > 0 ? ` · ${trade.units}` : '';
          badgeEl.textContent = (bCnt > 1 || sCnt > 0) ? `OPEN ${dir}${qtyStr} · ${bCnt}B/${sCnt}S` : `OPEN ${dir}${qtyStr}`;
          badgeEl.className = `td-chart-badge ${isShort ? 'open-short' : 'open'}`;
          const units = Number(trade.units) || 0;
          const curPnl = (livePx != null && units > 0)
            ? Math.round(((isShort ? (trade.entry - livePx) : (livePx - trade.entry)) * units) * 100) / 100
            : (Number.isFinite(Number(trade.pnl)) ? Number(trade.pnl) : Number(targetDesk.unrealizedPnl) || 0);
          pnlEl.hidden = false;
          pnlEl.textContent = money(curPnl, true);
          pnlEl.className = `td-chart-pnl ${curPnl > 0 ? 'up' : curPnl < 0 ? 'down' : 'flat'}`;
        } else if (ctx.mode === 'closed' && trade) {
          badgeEl.textContent = 'LAST TRADE';
          badgeEl.className = 'td-chart-badge closed';
          const pnl = Number.isFinite(Number(trade.pnl)) ? Number(trade.pnl) : 0;
          pnlEl.hidden = false;
          pnlEl.textContent = money(pnl, true);
          pnlEl.className = `td-chart-pnl ${pnl > 0 ? 'up' : pnl < 0 ? 'down' : 'flat'}`;
        } else {
          badgeEl.textContent = st.marketOpen === false ? 'CLOSED' : (targetDesk.on ? 'WATCHING' : 'LIVE');
          badgeEl.className = `td-chart-badge ${st.marketOpen === false ? 'closed' : 'watch'}`;
          pnlEl.hidden = true;
        }

        drawPriceCandlesSvg({
          stage, tip, empty, st, sym, livePx, trade, mode: ctx.mode,
          isPanning: () => Boolean(panDrag),
          targetDesk,
        });
      } catch (e) {}
    }

    async function pull(force = false) {
      if (activeStudio !== 'trader') {
        clearTimeout(st.timer);
        st.timer = null;
        return;
      }
      const ctx = resolveCtx();
      const sym = ctx.symbol || st.symbol || defaultSym;
      const tf = st.chosenTf || st.timeframe || '1m';
      const pollMs = pollMsFor(tf);
      const api = window.zenith?.trader?.desk;
      if (!api?.chart) {
        scheduleNext(3000);
        return;
      }
      const nowMs = Date.now();
      const reqKey = `${sym}|${tf}`;
      // Never cancel/starve an identical in-flight fetch; wait for it to finish cleanly
      if (st.loading && st.inFlightKey === reqKey && (nowMs - st.inFlightAt) < 12000) return;
      const staleMs = Math.max(700, pollMs - 400);
      if (!force && st.symbol === sym && st.bars.length && (nowMs - st.lastFetch) < staleMs) {
        render();
        scheduleNext(st.marketOpen === false ? 10000 : pollMs);
        return;
      }

      clearTimeout(st.timer);
      st.timer = null;
      const seq = ++st.seq;
      st.loading = true;
      st.inFlightKey = reqKey;
      st.inFlightAt = nowMs;
      let timeoutId = null;
      try {
        const r = await Promise.race([
          api.chart(sym, tf),
          new Promise((_, rej) => { timeoutId = setTimeout(() => rej(new Error('chart-timeout')), 12000); }),
        ]);
        if (seq !== st.seq) return;
        if (r && r.ok && Array.isArray(r.bars)) {
          const clean = sanitizeClientBars(r.bars);
          const nextSym = r.symbol || sym;
          const symChanged = st.symbol !== nextSym;
          st.symbol = nextSym;
          if (clean.length || symChanged) st.bars = clean;
          if (r.timeframe && ['5s', '15s', '1m', '5m'].includes(r.timeframe)) st.timeframe = r.timeframe;
          const nextLive = Number(r.livePrice);
          st.livePrice = Number.isFinite(nextLive) && nextLive > 0
            ? nextLive
            : (st.bars.length ? st.bars[st.bars.length - 1].c : st.livePrice);
          st.marketOpen = r.marketOpen !== false;
          if (symChanged) st.offset = 0;
          st.lastFetch = Date.now();
        }
      } catch (e) {
        // Keep last good candles visible and self-heal on next loop tick
      } finally {
        clearTimeout(timeoutId);
        if (seq === st.seq) {
          st.loading = false;
          st.inFlightKey = '';
          render();
          scheduleNext(st.marketOpen === false ? 10000 : pollMs);
        }
      }
    }

    const setTimeframe = (tf) => {
      if (st.chosenTf === tf && st.timeframe === tf) return;
      st.chosenTf = tf;
      st.timeframe = tf;
      st.offset = 0;
      clampView();
      pull(true);
    };
    for (const [tf, btn] of Object.entries(tfBtns)) btn.addEventListener('click', () => setTimeframe(tf));
    btnZoomInEl.addEventListener('click', () => { st.viewCount = Math.max(20, Math.round(st.viewCount * 0.72)); clampView(); render(); });
    btnZoomOutEl.addEventListener('click', () => { st.viewCount = Math.min(480, Math.round(st.viewCount * 1.38)); clampView(); render(); });
    btnLiveSnapEl.addEventListener('click', () => { st.offset = 0; clampView(); render(); });

    if (symSel) {
      symSel.addEventListener('change', () => {
        st.symbol = symSel.value || defaultSym;
        st.bars = [];
        st.livePrice = null;
        st.offset = 0;
        try { localStorage.setItem('ztrader.secSym', st.symbol); } catch (e) {}
        pull(true);
      });
    }

    stage.addEventListener('wheel', (ev) => {
      if (!st.bars.length) return;
      ev.preventDefault();
      if (ev.ctrlKey || ev.metaKey) {
        const factor = ev.deltaY > 0 ? 1.18 : 0.85;
        st.viewCount = Math.max(20, Math.min(480, Math.round(st.viewCount * factor)));
      } else {
        const raw = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY;
        const step = Math.max(1, Math.round(st.viewCount * 0.08));
        st.offset += raw < 0 ? step : -step;
      }
      clampView();
      render();
    }, { passive: false });

    stage.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || !st.bars.length) return;
      panDrag = { x0: ev.clientX, off0: st.offset, w: Math.max(stage.getBoundingClientRect().width, 1) };
      stage.classList.add('panning');
      try { stage.setPointerCapture(ev.pointerId); } catch (e) {}
    });
    stage.addEventListener('pointermove', (ev) => {
      if (!panDrag) return;
      const dx = ev.clientX - panDrag.x0;
      const pxPerBar = Math.max(2, (panDrag.w - 76) / Math.max(st.viewCount, 1));
      st.offset = panDrag.off0 + Math.round(dx / pxPerBar);
      clampView();
      render();
    });
    const endPan = (ev) => {
      if (!panDrag) return;
      panDrag = null;
      stage.classList.remove('panning');
      try { stage.releasePointerCapture(ev.pointerId); } catch (e) {}
    };
    stage.addEventListener('pointerup', endPan);
    stage.addEventListener('pointercancel', endPan);

    return { pull, render };
  }

  const primaryChart = createPriceChart({
    st: chartState,
    defaultSym: 'NVDA',
    resolveCtx: resolveChartContext,
    targetDesk: desk,
    stage: tradeStage,
    tip: tradeTip,
    empty: tradeEmpty,
    symEl: tradeSymEl,
    badgeEl: tradeBadgeEl,
    pxEl: tradePxEl,
    pnlEl: tradePnlEl,
    tfBtns: { '5s': btnTf5s, '15s': btnTf15s, '1m': btnTf1, '5m': btnTf5 },
    btnZoomInEl: btnZoomIn,
    btnZoomOutEl: btnZoomOut,
    btnLiveSnapEl: btnLiveSnap,
  });
  const secondaryChart = createPriceChart({
    st: secChartState,
    defaultSym: 'AMD',
    resolveCtx: resolveSecChartContext,
    targetDesk: desk2,
    stage: secTradeStage,
    tip: secTradeTip,
    empty: secTradeEmpty,
    symSel: secSymSel,
    badgeEl: secBadgeEl,
    pxEl: secPxEl,
    pnlEl: secPnlEl,
    tfBtns: { '5s': btnSec5s, '15s': btnSec15s, '1m': btnSec1m, '5m': btnSec5m },
    btnZoomInEl: btnSecZoomIn,
    btnZoomOutEl: btnSecZoomOut,
    btnLiveSnapEl: btnSecLiveSnap,
  });
  const pullChart = (force) => primaryChart.pull(force);
  const renderTradeChart = () => primaryChart.render();
  const pullSecChart = (force) => secondaryChart.pull(force);
  const renderSecTradeChart = () => secondaryChart.render();

  function drawPnlCurveSvg({ stage, tip, empty, pts, idPrefix }) {
    if (!pts.length) {
      const oldSvg = stage.querySelector('svg');
      if (oldSvg) oldSvg.remove();
      stage._renderSig = '';
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    const plotPts = pts.length === 1 ? [pts[0], { ...pts[0], t: pts[0].t + 1000, event: null }] : pts;

    const rect = stage.getBoundingClientRect();
    const W = Math.max(260, Math.round(rect.width || 460));
    const H = Math.max(96, Math.round(rect.height || 140));
    const { colUp, colDown, colInk, colBg } = getChartColors();
    const lastP = plotPts[plotPts.length - 1];
    const sig = `${idPrefix}|${W}x${H}|${plotPts.length}|${plotPts[0].t}:${plotPts[0].pnl}|${lastP.t}:${lastP.pnl}|${colInk}:${colBg}`;
    if (stage._renderSig === sig && stage.querySelector('svg')) return;
    stage._renderSig = sig;

    const oldSvg = stage.querySelector('svg');
    if (oldSvg) oldSvg.remove();

    const pad = { l: 10, r: 66, t: 12, b: 20 };
    const pw = W - pad.l - pad.r;
    const ph = H - pad.t - pad.b;

    const vals = plotPts.map((p) => p.pnl);
    vals.push(0);
    let vMin = Math.min(...vals);
    let vMax = Math.max(...vals);
    const maxAbs = Math.max(Math.abs(vMin), Math.abs(vMax), 10);
    if (vMax - vMin < 4) {
      vMin = -maxAbs * 0.4;
      vMax = maxAbs * 0.4;
    } else {
      const padV = (vMax - vMin) * 0.16;
      vMin -= padV;
      vMax += padV;
    }

    const tMin = plotPts[0].t;
    const tMax = Math.max(plotPts[plotPts.length - 1].t, tMin + 1000);
    const xOf = (t) => pad.l + ((t - tMin) / (tMax - tMin)) * pw;
    const yOf = (v) => pad.t + ph - ((v - vMin) / (vMax - vMin)) * ph;
    const yZero = yOf(0);

    const svg = svgEl('svg', { class: 'td-chart-svg', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' });

    const gradUpId = `${idPrefix}GradUp`;
    const gradDownId = `${idPrefix}GradDown`;
    const clipUpId = `${idPrefix}ClipUp`;
    const clipDownId = `${idPrefix}ClipDown`;

    const defs = svgEl('defs');
    const mkGrad = (id, color, topOp, botOp) => {
      const g = svgEl('linearGradient', { id, x1: '0', y1: '0', x2: '0', y2: '1' });
      g.append(svgEl('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': String(topOp) }));
      g.append(svgEl('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': String(botOp) }));
      return g;
    };
    defs.append(mkGrad(gradUpId, colUp, 0.24, 0.0), mkGrad(gradDownId, colDown, 0.0, 0.24));

    const clipUp = svgEl('clipPath', { id: clipUpId });
    clipUp.append(svgEl('rect', { x: pad.l, y: pad.t, width: pw, height: Math.max(0, yZero - pad.t) }));
    const clipDown = svgEl('clipPath', { id: clipDownId });
    clipDown.append(svgEl('rect', { x: pad.l, y: yZero, width: pw, height: Math.max(0, H - pad.b - yZero) }));
    defs.append(clipUp, clipDown);
    svg.append(defs);

    const axisX = W - pad.r + 8;
    const yTicks = [0, vMax, vMin];
    const usedPnlYs = [];
    for (const v of yTicks) {
      const y = yOf(v);
      if (usedPnlYs.some((u) => Math.abs(u - y) < 12)) continue;
      usedPnlYs.push(y);
      const isZero = v === 0;
      const lbl = svgEl('text', { x: axisX, y: y + 3.5, fill: colInk, 'fill-opacity': isZero ? '0.86' : '0.65', 'font-size': '10', 'font-family': 'var(--f-mono)' });
      lbl.textContent = isZero ? '$0' : `${v > 0 ? '+' : '-'}$${Math.abs(v).toFixed(0)}`;
      svg.append(lbl);
    }

    const tMid = (tMin + tMax) / 2;
    const xTicks = [
      { t: tMin, x: pad.l, anchor: 'start', text: fmtShortClock(tMin) },
      { t: tMid, x: pad.l + pw / 2, anchor: 'middle', text: fmtShortClock(tMid) },
      { t: tMax, x: W - pad.r, anchor: 'end', text: fmtShortClock(tMax) },
    ];
    for (const tk of xTicks) {
      if (!tk.text) continue;
      const tl = svgEl('text', { x: tk.x, y: H - 5, fill: colInk, 'fill-opacity': '0.62', 'font-size': '9.5', 'font-family': 'var(--f-mono)', 'text-anchor': tk.anchor });
      tl.textContent = tk.text;
      svg.append(tl);
    }

    const lineD = plotPts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.t).toFixed(1)},${yOf(p.pnl).toFixed(1)}`).join(' ');
    const areaD = `${lineD} L${xOf(plotPts[plotPts.length - 1].t).toFixed(1)},${yZero.toFixed(1)} L${xOf(plotPts[0].t).toFixed(1)},${yZero.toFixed(1)} Z`;

    svg.append(svgEl('path', { d: areaD, fill: `url(#${gradUpId})`, 'clip-path': `url(#${clipUpId})` }));
    svg.append(svgEl('path', { d: areaD, fill: `url(#${gradDownId})`, 'clip-path': `url(#${clipDownId})` }));
    svg.append(svgEl('path', { d: lineD, fill: 'none', stroke: colUp, 'stroke-width': '2', 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'clip-path': `url(#${clipUpId})` }));
    svg.append(svgEl('path', { d: lineD, fill: 'none', stroke: colDown, 'stroke-width': '2', 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'clip-path': `url(#${clipDownId})` }));

    const lastPt = plotPts[plotPts.length - 1];
    const lx = xOf(lastPt.t), ly = yOf(lastPt.pnl);
    const endCol = lastPt.pnl < 0 ? colDown : colUp;
    svg.append(svgEl('circle', { cx: lx, cy: ly, r: '5', fill: endCol, 'fill-opacity': '0.24' }));
    svg.append(svgEl('circle', { cx: lx, cy: ly, r: '2.8', fill: endCol }));

    const crossG = svgEl('g', { visibility: 'hidden', 'pointer-events': 'none' });
    const crossV = svgEl('line', { x1: 0, y1: pad.t, x2: 0, y2: H - pad.b, stroke: colInk, 'stroke-opacity': '0.42', 'stroke-width': '1', 'stroke-dasharray': '3 3' });
    const crossH = svgEl('line', { x1: pad.l, y1: 0, x2: W - pad.r, y2: 0, stroke: colInk, 'stroke-opacity': '0.42', 'stroke-width': '1', 'stroke-dasharray': '3 3' });
    const crossDot = svgEl('circle', { cx: 0, cy: 0, r: '3.5', fill: colInk, stroke: colBg, 'stroke-width': '1.4' });
    const crossYBox = svgEl('rect', { x: W - pad.r + 2, y: 0, width: pad.r - 4, height: 16, rx: '8', fill: colInk });
    const crossYText = svgEl('text', { x: W - pad.r + 7, y: 0, fill: colBg, 'font-size': '9.5', 'font-weight': '700', 'font-family': 'var(--f-mono)' });
    const crossXBox = svgEl('rect', { x: 0, y: H - 17, width: 52, height: 15, rx: '7.5', fill: colInk });
    const crossXText = svgEl('text', { x: 0, y: H - 6.5, fill: colBg, 'font-size': '9', 'font-weight': '700', 'font-family': 'var(--f-mono)', 'text-anchor': 'middle' });
    crossG.append(crossV, crossH, crossDot, crossYBox, crossYText, crossXBox, crossXText);
    svg.append(crossG);

    const hit = svgEl('rect', { x: pad.l, y: pad.t, width: pw, height: ph, fill: 'transparent' });
    hit.addEventListener('mousemove', (ev) => {
      const r = svg.getBoundingClientRect();
      const mx = ((ev.clientX - r.left) / Math.max(r.width, 1)) * W;
      const targetT = tMin + ((mx - pad.l) / Math.max(pw, 1)) * (tMax - tMin);
      let best = plotPts[0], bestDiff = Infinity;
      for (const p of plotPts) {
        const d = Math.abs(p.t - targetT);
        if (d < bestDiff) { bestDiff = d; best = p; }
      }
      const cx = xOf(best.t);
      const cy = yOf(best.pnl);
      const dotCol = best.pnl < 0 ? colDown : colUp;

      crossV.setAttribute('x1', String(cx));
      crossV.setAttribute('x2', String(cx));
      crossH.setAttribute('y1', String(cy));
      crossH.setAttribute('y2', String(cy));
      crossDot.setAttribute('cx', String(cx));
      crossDot.setAttribute('cy', String(cy));
      crossDot.setAttribute('fill', dotCol);

      const yPillTop = Math.max(pad.t, Math.min(H - pad.b - 16, cy - 8));
      crossYBox.setAttribute('y', String(yPillTop));
      crossYText.setAttribute('y', String(yPillTop + 11));
      crossYText.textContent = money(best.pnl, true);

      const timeTxt = fmtShortClock(best.t, true);
      const tw = Math.max(48, timeTxt.length * 6.2 + 12);
      const tx = Math.max(pad.l, Math.min(W - pad.r - tw, cx - tw / 2));
      crossXBox.setAttribute('x', String(tx));
      crossXBox.setAttribute('width', String(tw));
      crossXText.setAttribute('x', String(tx + tw / 2));
      crossXText.textContent = timeTxt;

      crossG.setAttribute('visibility', 'visible');
      tip.hidden = false;
      const evTag = best.label ? ` · ${best.label}` : (best.event ? ` · ${best.event.toUpperCase()}${best.symbol ? ' ' + best.symbol : ''}` : '');
      tip.textContent = `${money(best.pnl, true)}${evTag}`;
    });
    hit.addEventListener('mouseleave', () => {
      crossG.setAttribute('visibility', 'hidden');
      tip.hidden = true;
    });
    svg.append(hit);

    stage.prepend(svg);
  }

  function renderDeskPnlChart(targetDesk, valEl, stage, tip, empty, idPrefix) {
    const raw = Array.isArray(targetDesk.pnlSeries) ? targetDesk.pnlSeries : [];
    const epnl = num(targetDesk.effectivePnl);
    valEl.textContent = money(epnl, true);
    valEl.className = `td-chart-pnl ${epnl > 0 ? 'up' : epnl < 0 ? 'down' : 'flat'}`;

    const pts = raw.map((p) => ({
      t: Number(p.t) || Date.now(),
      pnl: Number(p.pnl) || 0,
      realized: Number(p.realized) || 0,
      unrealized: Number(p.unrealized) || 0,
      event: p.event || null,
      symbol: p.symbol || null,
    }));
    if (targetDesk.on && pts.length) {
      const last = pts[pts.length - 1];
      if (Date.now() - last.t > 1500 || last.pnl !== epnl) {
        pts.push({ t: Date.now(), pnl: epnl, realized: num(targetDesk.sessionPnl), unrealized: num(targetDesk.unrealizedPnl), event: null });
      }
    }
    drawPnlCurveSvg({ stage, tip, empty, pts, idPrefix });
  }
  const renderPnlChart = () => renderDeskPnlChart(desk, pnlValEl, pnlStage, pnlTip, pnlEmpty, 'tdSessPnl');
  const renderRealizedPnlChart = () => renderDeskPnlChart(desk2, realPnlValEl, realPnlStage, realPnlTip, realPnlEmpty, 'tdSessPnl2');

  if (typeof ResizeObserver !== 'undefined') {
    let roRaf = 0;
    const ro = new ResizeObserver(() => {
      if (roRaf) return;
      roRaf = requestAnimationFrame(() => {
        roRaf = 0;
        if (activeStudio === 'trader' && !view.agent) {
          renderTradeChart();
          renderPnlChart();
          renderSecTradeChart();
          renderRealizedPnlChart();
        }
      });
    });
    ro.observe(rightTemplate);
    ro.observe(secPanel);
    cleanups.push(() => { if (roRaf) cancelAnimationFrame(roRaf); ro.disconnect(); });
  }

  // ---------- Progressive Scroll Blur-Out / Blur-In (Top & Bottom Edge Veils) ----------
  const edgeBlurState = new Map();
  const buildEdgeVeilHtml = (side) => {
    try {
      if (window.ZWASM?.call) {
        const html = window.ZWASM.call('ui.panel.edges_veils', { side });
        if (typeof html === 'string' && html) return html;
      }
    } catch (e) {}
    const dir = side === 'top' ? 'to top' : 'to bottom';
    const blurs = [0.9, 2.5, 4.2];
    const step = 20;
    return blurs.map((px, i) => {
      const a = i * step;
      const mask = i === 0
        ? `linear-gradient(${dir}, transparent ${a}%, #000 ${a + step}%, #000 ${a + 2 * step}%, transparent ${a + 3 * step}%)`
        : `linear-gradient(${dir}, transparent ${a}%, #000 ${a + step}%)`;
      return `<i style="-webkit-backdrop-filter:blur(calc(var(--k, 0) * ${px}px));backdrop-filter:blur(calc(var(--k, 0) * ${px}px));-webkit-mask-image:${mask};mask-image:${mask}"></i>`;
    }).join('');
  };
  const detachEdgeBlur = (sc) => {
    const st = edgeBlurState.get(sc);
    if (!st) return;
    if (st.raf) cancelAnimationFrame(st.raf);
    st.ro?.disconnect();
    st.mo?.disconnect();
    if (st.onScroll) sc.removeEventListener('scroll', st.onScroll, { passive: true });
    st.top.remove();
    st.bot.remove();
    sc.removeAttribute('data-edged');
    edgeBlurState.delete(sc);
  };
  const paintEdgeBlur = (sc, st) => {
    if (!sc.isConnected) return detachEdgeBlur(sc);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const visible = sc.offsetParent !== null && getComputedStyle(sc).visibility !== 'hidden';
    const clientH = sc.clientHeight;
    const scrollH = sc.scrollHeight;
    const scrollTop = sc.scrollTop;
    const h = Math.round(Math.min(44, clientH * 0.26));
    const maxS = scrollH - clientH;
    if (!visible || h < 12 || maxS <= 2) {
      st.top.hidden = true;
      st.bot.hidden = true;
      if (st.et !== '0px') { st.et = '0px'; sc.style.setProperty('--et', '0px'); }
      if (st.eb !== '0px') { st.eb = '0px'; sc.style.setProperty('--eb', '0px'); }
      return;
    }
    const kt = scrollTop <= 2 ? 0 : Math.max(0, Math.min(1, scrollTop / h));
    const kb = (maxS - scrollTop) <= 2 ? 0 : Math.max(0, Math.min(1, (maxS - scrollTop) / h));
    const et = `${(kt * h).toFixed(1)}px`;
    const eb = `${(kb * h).toFixed(1)}px`;
    if (st.et !== et) { st.et = et; sc.style.setProperty('--et', et); }
    if (st.eb !== eb) { st.eb = eb; sc.style.setProperty('--eb', eb); }
    st.top.hidden = reduce || kt < 0.01;
    st.bot.hidden = reduce || kb < 0.01;
    const offW = sc.clientWidth || sc.offsetWidth;
    const key = `${offW},${h}`;
    if (key !== st.key) {
      st.key = key;
      st.top.style.cssText = `left:0;top:0;width:${offW}px;height:${h}px;`;
      st.bot.style.cssText = `left:0;bottom:0;width:${offW}px;height:${h}px;`;
    }
    const ktStr = kt.toFixed(3);
    const kbStr = kb.toFixed(3);
    if (st.kt !== ktStr) { st.kt = ktStr; st.top.style.setProperty('--k', ktStr); }
    if (st.kb !== kbStr) { st.kb = kbStr; st.bot.style.setProperty('--k', kbStr); }
  };
  const attachEdgeBlur = (sc) => {
    if (!sc || !sc.parentElement || edgeBlurState.has(sc)) return;
    const mkVeil = (side) => {
      const v = el('div', 'edge-veil');
      v.dataset.side = side;
      v.hidden = true;
      v.setAttribute('aria-hidden', 'true');
      v.innerHTML = buildEdgeVeilHtml(side);
      return v;
    };
    const st = { top: mkVeil('top'), bot: mkVeil('bottom'), key: '', raf: 0, queue: null, ro: null, mo: null, onScroll: null, et: null, eb: null, kt: null, kb: null };
    st.queue = () => { if (!st.raf) st.raf = requestAnimationFrame(() => { st.raf = 0; paintEdgeBlur(sc, st); }); };
    edgeBlurState.set(sc, st);
    sc.setAttribute('data-edged', '');
    sc.after(st.top, st.bot);
    st.onScroll = st.queue;
    sc.addEventListener('scroll', st.onScroll, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      st.ro = new ResizeObserver(st.queue);
      st.ro.observe(sc);
      st.ro.observe(sc.parentElement);
    }
    st.mo = new MutationObserver(st.queue);
    st.mo.observe(sc, { childList: true });
    st.queue();
  };
  const onEdgeResize = () => { for (const st of edgeBlurState.values()) st.queue(); };
  window.addEventListener('resize', onEdgeResize);
  cleanups.push(() => {
    window.removeEventListener('resize', onEdgeResize);
    for (const sc of [...edgeBlurState.keys()]) detachEdgeBlur(sc);
  });
  attachEdgeBlur(historyList);
  attachEdgeBlur(mdBody);
  attachEdgeBlur(cmdBody);
  attachEdgeBlur(mdBody2);
  attachEdgeBlur(cmdBody2);
  attachEdgeBlur(errList);

  function renderDashboard() {
    // Goal, Max Loss, JEV Loop & Pace
    if (document.activeElement !== goalInput) goalInput.value = String(desk.goal);
    if (document.activeElement !== maxLossInput) maxLossInput.value = String(desk.maxLoss);
    if (document.activeElement !== loopInput) loopInput.value = String(desk.jevLoopSec);
    for (const [k, btn] of Object.entries(aggBtns)) {
      btn.classList.toggle('on', desk.aggression === k);
      btn.setAttribute('aria-pressed', String(desk.aggression === k));
    }
    const epnl = num(desk.effectivePnl);
    const goalAmt = Math.max(1, num(desk.goal));
    goalProg.textContent = `${money(epnl, true)} / ${money(goalAmt)}`;
    goalProg.className = `td-goal-prog${epnl >= goalAmt ? ' hit' : epnl < 0 ? ' neg' : ''}`;

    // Controls & mutual lock
    const isStart = desk.on && desk.runMode === 'start';
    const isAuto = desk.on && desk.runMode === 'automatic';
    btnStart.classList.toggle('active', isStart);
    btnAuto.classList.toggle('active', isAuto);
    btnStart.textContent = isStart ? 'Running' : 'Start';
    btnAuto.textContent = isAuto ? 'Automatic · On' : 'Automatic';
    btnStart.disabled = desk.busy || isAuto || isStart;
    btnAuto.disabled = desk.busy || isStart || isAuto;
    btnStart.title = isStart ? 'Desk is running continuously until Goal or Max Loss' : isAuto ? 'Stop Automatic mode before switching to Start' : 'Start continuous trading cycles until Goal or Max Loss';
    btnAuto.title = isAuto ? 'Automatic mode is running continuously' : isStart ? 'Stop Running mode before switching to Automatic' : 'Run continuous trading cycles automatically until Goal is reached';

    btnStop.disabled = desk.busy || !desk.on;
    btnStop.classList.toggle('armed', desk.stopArmed && desk.on);
    btnStop.textContent = desk.stopArmed && desk.on ? 'Confirm Stop' : 'Stop';

    const openDeskPos = (desk.positions || []).find((p) => p.status === 'open');
    const desk2Syms = new Set((desk2.positions || []).filter((p) => p.status === 'open').map((p) => normSymKey(p.instrument)));
    const openBrokerPos = (desk.brokerPositions || []).find((p) => !desk2Syms.has(normSymKey(p.symbol))) || null;
    const sellSym = (openDeskPos && openDeskPos.instrument) || (openBrokerPos && openBrokerPos.symbol) || '';
    const canSell = Boolean(openDeskPos || openBrokerPos);
    btnSell.disabled = desk.selling || !canSell;
    btnSell.classList.toggle('busy', desk.selling);
    btnSell.textContent = desk.selling ? 'Selling…' : (sellSym ? `Sell ${sellSym.replace('/USD', '')}` : 'Sell');
    btnSell.title = canSell
      ? `Manually sell & close System 1 ${sellSym} immediately on Alpaca Paper`
      : 'No open System 1 position to sell right now';

    // System 2 (Start Second / Sell 2 / Stop 2)
    const openDesk2Pos = (desk2.positions || []).find((p) => p.status === 'open');
    const sellSym2 = (openDesk2Pos && openDesk2Pos.instrument) || '';
    const canSell2 = Boolean(openDesk2Pos);
    btnStart2.classList.toggle('active', desk2.on);
    btnStart2.textContent = desk2.on ? 'Second · On' : 'Start Second';
    btnStart2.disabled = desk2.busy || desk2.on;
    btnStart2.title = desk2.on
      ? 'System 2 (4 separate AIs) is running alongside System 1'
      : 'Start independent System 2 (4 separate AIs — 8 AIs total)';

    btnSell2.hidden = !desk2.on && !canSell2;
    btnSell2.disabled = desk2.selling || !canSell2;
    btnSell2.classList.toggle('busy', desk2.selling);
    btnSell2.textContent = desk2.selling ? 'Selling…' : (sellSym2 ? `Sell 2 ${sellSym2.replace('/USD', '')}` : 'Sell 2');
    btnSell2.title = canSell2
      ? `Manually sell & close System 2 ${sellSym2} immediately on Alpaca Paper`
      : 'No open System 2 position to sell right now';

    btnStop2.hidden = !desk2.on;
    btnStop2.disabled = desk2.busy || !desk2.on;
    btnStop2.classList.toggle('armed', desk2.stopArmed && desk2.on);
    btnStop2.textContent = desk2.stopArmed && desk2.on ? 'Confirm Stop 2' : 'Stop 2';

    mdTag1.classList.toggle('on', desk.on);
    cmdTag1.classList.toggle('on', desk.on);
    mdTag2.classList.toggle('on', desk2.on);
    cmdTag2.classList.toggle('on', desk2.on);

    // Errors banner (combines System 1 + System 2 errors)
    const errItems = [];
    if (desk.error && String(desk.error).trim()) errItems.push({ ts: '', agentName: 'Desk 1', text: String(desk.error).trim() });
    for (const e of desk.errors || []) {
      if (e && String(e.text || '').trim()) errItems.push({ ...e, agentName: `D1 ${e.agentName || 'Desk'}` });
    }
    if (!errItems.length && desk.lastError && String(desk.lastError).trim()) errItems.push({ ts: '', agentName: 'Desk 1', text: String(desk.lastError).trim() });
    if (desk2.error && String(desk2.error).trim()) errItems.push({ ts: '', agentName: 'Desk 2', text: String(desk2.error).trim() });
    for (const e of desk2.errors || []) {
      if (e && String(e.text || '').trim()) errItems.push({ ...e, agentName: `D2 ${e.agentName || 'Desk'}` });
    }
    if (!desk2.errors?.length && desk2.lastError && String(desk2.lastError).trim()) errItems.push({ ts: '', agentName: 'Desk 2', text: String(desk2.lastError).trim() });
    errBar.hidden = errItems.length === 0;
    if (errItems.length) {
      const top = errItems[0];
      errText.textContent = top.agentName ? `${top.agentName}: ${top.text}` : top.text;
      errMore.hidden = errItems.length <= 1;
      errMore.textContent = errExpanded ? 'Hide' : `${errItems.length} errors`;
      errList.hidden = !errExpanded || errItems.length <= 1;
      errClip.hidden = errList.hidden;
      if (!errList.hidden) {
        errList.replaceChildren(...errItems.map((it) => {
          const row = el('div', 'td-err-item');
          if (it.ts) row.append(el('span', 'td-err-ts', shortTime(it.ts)));
          row.append(el('span', '', `${it.agentName ? it.agentName + ': ' : ''}${it.text}`));
          return row;
        }));
      }
    }

    // Unified upper status indicators
    if (isAuto) { modeLabel.textContent = 'Automatic'; modePill.className = 'td-pill auto'; }
    else if (isStart) { modeLabel.textContent = 'Running'; modePill.className = 'td-pill up'; }
    else { modeLabel.textContent = 'Stopped'; modePill.className = 'td-pill'; }

    const epnl2 = num(desk2.effectivePnl);
    if (desk2.on || epnl2 !== 0) {
      mode2Pill.hidden = false;
      mode2Pill.textContent = `S2 · ${money(epnl2, true)}`;
      mode2Pill.className = `td-pill mono${epnl2 < 0 ? ' err' : (desk2.on || epnl2 > 0) ? ' up' : ''}`;
      mode2Pill.title = `System 2: ${desk2.on ? 'Running' : 'Stopped'} · Session P&L ${money(epnl2, true)}`;
    } else {
      mode2Pill.hidden = true;
    }

    if (desk.cycle) {
      cyclePill.hidden = false;
      cyclePill.textContent = `#${desk.cycle.seq} · ${desk.cycle.phase}`;
    } else {
      cyclePill.hidden = true;
    }

    const openPos = openDeskPos;
    const brokerPos = openBrokerPos;
    if (openPos) {
      posPill.hidden = false;
      posPill.textContent = `1 · ${openPos.instrument} ${String(openPos.dir || '').toUpperCase()} @ ${fmtPx(openPos.entry)}`;
      posPill.title = openPos.broker || openPos.reason || '';
    } else if (brokerPos) {
      posPill.hidden = false;
      posPill.textContent = `${brokerPos.symbol} ${String(brokerPos.side || 'long').toUpperCase()} @ ${fmtPx(brokerPos.avgEntry)} (${money(brokerPos.unrealizedPnl, true)})`;
      posPill.title = `Live Alpaca paper position: ${brokerPos.qty} ${brokerPos.symbol}`;
    } else {
      posPill.hidden = true;
    }

    if (openDesk2Pos) {
      pos2Pill.hidden = false;
      pos2Pill.textContent = `2 · ${openDesk2Pos.instrument} ${String(openDesk2Pos.dir || '').toUpperCase()} @ ${fmtPx(openDesk2Pos.entry)}`;
      pos2Pill.title = openDesk2Pos.broker || openDesk2Pos.reason || '';
    } else {
      pos2Pill.hidden = true;
    }

    const logs = Array.isArray(desk.activityLog) ? desk.activityLog : [];
    const logs2 = Array.isArray(desk2.activityLog) ? desk2.activityLog : [];
    const latestLog = logs[0] || logs2[0];
    if (latestLog) {
      liveFeed.textContent = `${latestLog.agentName}: ${latestLog.text}`;
      liveFeed.title = `[${shortTime(latestLog.ts)}] ${latestLog.agentName}: ${latestLog.text}`;
    } else {
      liveFeed.textContent = (desk.on || desk2.on) ? 'Agents active…' : 'Ready';
      liveFeed.title = liveFeed.textContent;
    }

    // Live Agent Commands feed — System 1 & System 2 (dirty-checked so unchanged lists never rebuild DOM)
    const paintCmdList = (bodyEl, metaEl, list, isOn) => {
      metaEl.textContent = String(list.length);
      const sig = `${isOn ? 1 : 0}|${list.length}|${list[0]?.ts || ''}|${list[0]?.text || ''}`;
      if (bodyEl._cmdSig === sig && bodyEl.childElementCount > 0) return;
      bodyEl._cmdSig = sig;
      if (!list.length) {
        bodyEl.replaceChildren(el('div', 'td-empty', isOn ? 'Waiting for commands…' : 'No commands yet.'));
        return;
      }
      const frag = document.createDocumentFragment();
      for (const item of list.slice(0, 40)) {
        const lvl = item.level || 'info';
        const line = el('div', `td-cmd-line ${lvl}`);
        const meta = el('div', 'td-cmd-meta');
        meta.append(
          el('span', 'td-cmd-ts', shortTime(item.ts)),
          el('span', 'td-cmd-agent', item.agentName || 'Desk')
        );
        const msg = el('div', 'td-cmd-msg', item.text || '');
        line.title = `[${shortTime(item.ts)}] ${item.agentName || 'Desk'}: ${item.text || ''}`;
        line.append(meta, msg);
        frag.appendChild(line);
      }
      bodyEl.replaceChildren(frag);
    };
    paintCmdList(cmdBody, cmdMeta, logs, desk.on);
    paintCmdList(cmdBody2, cmdMeta2, logs2, desk2.on);

    // MD Handoffs panels — System 1 & System 2
    renderHandoffs();
    renderHandoffs2();

    // Live Trade & Session P&L Charts (Middle + Expanded Right Panel)
    renderTradeChart();
    renderPnlChart();
    renderSecTradeChart();
    renderRealizedPnlChart();

    // Ensure dashboard is mounted when no agent inspector is open
    if (!view.agent && midPane.firstChild !== dashShell) {
      midPane.replaceChildren(dashShell);
    }
  }

  const shortHM = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  function createHandoffPanel({ targetDesk, metaEl, bodyEl, idKey, docKey, seqKey, backLabel, apiPrefix }) {
    function render() {
      const files = Array.isArray(targetDesk.handoffs) ? targetDesk.handoffs : [];
      metaEl.textContent = `${files.length}`;
      const docId = view[idKey];
      const doc = view[docKey];
      const sig = docId && doc
        ? `doc:${docId}:${doc.updatedAt || ''}`
        : `list:${files.length}:${files[0]?.id || ''}:${files[0]?.updatedAt || ''}`;
      if (bodyEl._mdSig === sig && bodyEl.childElementCount > 0) return;
      bodyEl._mdSig = sig;

      if (docId && doc) {
        const box = el('div', 'td-md-viewer');
        const back = el('button', 'td-md-back', backLabel);
        back.type = 'button';
        back.addEventListener('click', () => { view[idKey] = null; view[docKey] = null; render(); });
        const content = el('div', 'td-md-content');
        let html = null;
        try { html = window.ZMD ? window.ZMD.render(doc.content || '') : null; } catch (e) { html = null; }
        if (typeof html === 'string' && html) {
          content.innerHTML = html;
          try { window.ZMD.paint && window.ZMD.paint(content); } catch (e) {}
        } else {
          content.append(el('pre', 'td-md-raw', doc.content || ''));
        }
        box.append(back, content);
        bodyEl.replaceChildren(box);
        return;
      }

      if (!files.length) {
        bodyEl.replaceChildren(el('div', 'td-empty', 'No handoffs yet.'));
        return;
      }

      bodyEl.replaceChildren(...files.map((f) => {
        const btn = el('button', 'td-md-item');
        btn.type = 'button';
        btn.dataset.mdId = f.id;
        const routeText = f.to ? `${f.agentName} → ${f.to}` : (f.agentName || '');
        btn.title = [f.filename, routeText, f.summary || ''].filter(Boolean).join('\n');
        const top = el('div', 'td-md-top');
        top.append(el('span', 'td-md-file', f.filename), el('span', 'td-md-time', shortHM(f.updatedAt)));
        btn.append(top);
        if (routeText) btn.append(el('div', 'td-md-route', routeText));
        btn.addEventListener('click', () => open(f.id));
        return btn;
      }));
    }

    async function open(id) {
      const api = window.zenith?.trader?.desk;
      if (!api?.handoff) return;
      view[idKey] = id;
      const seq = ++view[seqKey];
      const r = await api.handoff(apiPrefix ? `${apiPrefix}${id}` : id).catch(() => null);
      if (seq !== view[seqKey] || view[idKey] !== id) return;
      if (r && r.ok && r.file) {
        view[docKey] = r.file;
        render();
      } else {
        view[idKey] = null;
        view[docKey] = null;
      }
    }

    return { render };
  }

  const handoffs1 = createHandoffPanel({ targetDesk: desk, metaEl: mdMeta, bodyEl: mdBody, idKey: 'mdId', docKey: 'mdDoc', seqKey: 'mdSeq', backLabel: '← Handoffs', apiPrefix: '' });
  const handoffs2 = createHandoffPanel({ targetDesk: desk2, metaEl: mdMeta2, bodyEl: mdBody2, idKey: 'mdId2', docKey: 'mdDoc2', seqKey: 'mdSeq2', backLabel: '← Handoffs 2', apiPrefix: 'desk2::' });
  const renderHandoffs = () => handoffs1.render();
  const renderHandoffs2 = () => handoffs2.render();

  // ---------- Control Handlers ----------
  function disarmStop() {
    clearTimeout(desk.stopTimer);
    desk.stopTimer = null;
    if (desk.stopArmed) {
      desk.stopArmed = false;
      renderDashboard();
    }
  }

  async function commitGoal() {
    const val = Number(goalInput.value);
    if (!Number.isFinite(val) || val <= 0) {
      goalInput.value = String(desk.goal);
      return;
    }
    desk.goal = Math.round(val * 100) / 100;
    const api = window.zenith?.trader?.desk;
    if (api?.setGoal) {
      const r = await api.setGoal(desk.goal).catch(() => null);
      if (r && r.status) applyDesk(r.status);
    }
    renderDashboard();
  }

  async function commitMaxLoss() {
    const val = Number(maxLossInput.value);
    if (!Number.isFinite(val) || val <= 0) {
      maxLossInput.value = String(desk.maxLoss);
      return;
    }
    desk.maxLoss = Math.round(val * 100) / 100;
    const api = window.zenith?.trader?.desk;
    if (api?.setMaxLoss) {
      const r = await api.setMaxLoss(desk.maxLoss).catch(() => null);
      if (r && r.status) applyDesk(r.status);
    }
    renderDashboard();
  }

  goalInput.addEventListener('change', commitGoal);
  goalInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); goalInput.blur(); } });
  maxLossInput.addEventListener('change', commitMaxLoss);
  maxLossInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); maxLossInput.blur(); } });

  async function commitJevLoop() {
    const val = Math.max(1, Math.min(60, Math.round(Number(loopInput.value) || 10)));
    desk.jevLoopSec = val;
    loopInput.value = String(val);
    const api = window.zenith?.trader?.desk;
    if (api?.setJevLoopSec) {
      const r = await api.setJevLoopSec(val).catch(() => null);
      if (r && r.status) applyDesk(r.status);
    }
    renderDashboard();
  }
  loopInput.addEventListener('change', commitJevLoop);
  loopInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); loopInput.blur(); } });

  async function commitAggression(level) {
    if (!['low', 'medium', 'high'].includes(level)) return;
    desk.aggression = level;
    renderDashboard();
    const api = window.zenith?.trader?.desk;
    if (api?.setAggression) {
      const r = await api.setAggression(level).catch(() => null);
      if (r && r.status) applyDesk(r.status);
    }
  }
  for (const [k, btn] of Object.entries(aggBtns)) {
    btn.addEventListener('click', () => commitAggression(k));
  }

  async function startDesk(runMode) {
    const api = window.zenith?.trader?.desk;
    if (!api || desk.busy) return;
    if (desk.on && desk.runMode !== runMode) {
      desk.error = `Stop ${desk.runMode} mode before switching to ${runMode}.`;
      renderDashboard();
      return;
    }
    disarmStop();
    const goalVal = Number(goalInput.value);
    if (Number.isFinite(goalVal) && goalVal > 0) desk.goal = Math.round(goalVal * 100) / 100;
    const lossVal = Number(maxLossInput.value);
    if (Number.isFinite(lossVal) && lossVal > 0) desk.maxLoss = Math.round(lossVal * 100) / 100;
    desk.busy = true;
    desk.error = '';
    renderDashboard();
    let r = null;
    try {
      r = await api.start({ mode: 'paper', runMode, goal: desk.goal, maxLoss: desk.maxLoss });
    } catch (e) {
      r = { ok: false, error: 'The desk did not answer.' };
    }
    desk.busy = false;
    desk.error = r && r.ok === false ? String(r.error || 'Could not start desk.') : '';
    if (r && r.status) applyDesk(r.status);
    else renderDashboard();
  }

  async function handleStopClick() {
    if (!desk.on || desk.busy) return;
    // Security: require 2 clicks to stop!
    if (!desk.stopArmed) {
      desk.stopArmed = true;
      clearTimeout(desk.stopTimer);
      desk.stopTimer = setTimeout(disarmStop, 4000);
      renderDashboard();
      return;
    }
    disarmStop();
    const api = window.zenith?.trader?.desk;
    if (!api) return;
    desk.busy = true;
    desk.error = '';
    renderDashboard();
    let r = null;
    try { r = await api.stop(); } catch (e) { r = { ok: false, error: 'Failed to stop desk.' }; }
    desk.busy = false;
    desk.error = r && r.ok === false ? String(r.error || 'Could not stop desk.') : '';
    if (r && r.status) applyDesk(r.status);
    else renderDashboard();
  }

  function disarmStop2() {
    clearTimeout(desk2.stopTimer);
    desk2.stopTimer = null;
    if (desk2.stopArmed) {
      desk2.stopArmed = false;
      renderDashboard();
    }
  }

  async function startDesk2() {
    const api = window.zenith?.trader?.desk;
    if (!api || desk2.busy || desk2.on) return;
    disarmStop2();
    const goalVal = Number(goalInput.value);
    if (Number.isFinite(goalVal) && goalVal > 0) desk.goal = Math.round(goalVal * 100) / 100;
    const lossVal = Number(maxLossInput.value);
    if (Number.isFinite(lossVal) && lossVal > 0) desk.maxLoss = Math.round(lossVal * 100) / 100;
    desk2.busy = true;
    desk2.error = '';
    renderDashboard();
    let r = null;
    try {
      // Use hot-reload-safe restart({ deskId: 'desk2', action: 'start' }) so it works immediately even without app restart
      r = api.restart
        ? await api.restart({ deskId: 'desk2', action: 'start', mode: 'paper', runMode: 'start', goal: desk.goal, maxLoss: desk.maxLoss })
        : await api.start({ deskId: 'desk2', mode: 'paper', runMode: 'start', goal: desk.goal, maxLoss: desk.maxLoss });
    } catch (e) {
      r = { ok: false, error: 'System 2 did not answer.' };
    }
    desk2.busy = false;
    desk2.error = r && r.ok === false ? String(r.error || 'Could not start System 2.') : '';
    if (r && r.status) applyDesk(r.status);
    else renderDashboard();
  }

  async function handleStop2Click() {
    if (!desk2.on || desk2.busy) return;
    if (!desk2.stopArmed) {
      desk2.stopArmed = true;
      clearTimeout(desk2.stopTimer);
      desk2.stopTimer = setTimeout(disarmStop2, 4000);
      renderDashboard();
      return;
    }
    disarmStop2();
    const api = window.zenith?.trader?.desk;
    if (!api) return;
    desk2.busy = true;
    desk2.error = '';
    renderDashboard();
    let r = null;
    try {
      r = api.restart
        ? await api.restart({ deskId: 'desk2', action: 'stop' })
        : await api.stop('desk2');
    } catch (e) {
      r = { ok: false, error: 'Failed to stop System 2.' };
    }
    desk2.busy = false;
    desk2.error = r && r.ok === false ? String(r.error || 'Could not stop System 2.') : '';
    if (r && r.status) applyDesk(r.status);
    else renderDashboard();
  }

  btnStart.addEventListener('click', () => startDesk('start'));
  btnAuto.addEventListener('click', () => startDesk('automatic'));
  btnStop.addEventListener('click', handleStopClick);
  btnStart2.addEventListener('click', () => startDesk2());
  btnStop2.addEventListener('click', handleStop2Click);

  function syncDeskFields(target, agentList, s, disarmFn) {
    if (!s || typeof s !== 'object') return;
    target.on = s.on === true;
    target.runMode = target.on ? (s.runMode || 'start') : 'stopped';
    target.mode = s.mode || 'paper';
    if (Number.isFinite(Number(s.goal)) && Number(s.goal) > 0) target.goal = Number(s.goal);
    if (Number.isFinite(Number(s.maxLoss)) && Number(s.maxLoss) > 0) target.maxLoss = Number(s.maxLoss);
    if (Number.isFinite(Number(s.jevLoopSec)) && Number(s.jevLoopSec) >= 1) target.jevLoopSec = Math.max(1, Math.min(60, Math.round(Number(s.jevLoopSec))));
    if (['low', 'medium', 'high'].includes(s.aggression)) target.aggression = s.aggression;
    if (Number.isFinite(Number(s.sessionPnl))) target.sessionPnl = Number(s.sessionPnl);
    if (Number.isFinite(Number(s.unrealizedPnl))) target.unrealizedPnl = Number(s.unrealizedPnl);
    target.effectivePnl = Number.isFinite(Number(s.effectivePnl)) ? Number(s.effectivePnl) : (target.sessionPnl + target.unrealizedPnl);
    target.sessionStartedAt = s.sessionStartedAt ?? null;
    if (Array.isArray(s.pnlSeries)) target.pnlSeries = s.pnlSeries;
    if (s.livePrices && typeof s.livePrices === 'object') target.livePrices = s.livePrices;
    if (s.watchedInstrument) target.watchedInstrument = String(s.watchedInstrument);
    if (Array.isArray(s.recentTrades)) target.recentTrades = s.recentTrades;
    if (s.agentModels && typeof s.agentModels === 'object') target.agentModels = s.agentModels;
    target.cycle = s.cycle || null;
    target.positions = Array.isArray(s.positions) ? s.positions : [];
    target.activityLog = Array.isArray(s.activityLog) ? s.activityLog : [];
    target.errors = Array.isArray(s.errors) ? s.errors : [];
    target.handoffs = Array.isArray(s.handoffs) ? s.handoffs : [];
    target.lastError = s.lastError || null;
    target.models = s.models || '';
    target.connected = !!s.connected;
    if (!target.on) disarmFn();

    if (Array.isArray(s.agents)) {
      for (const a of agentList) {
        const x = s.agents.find((y) => y.id === a.id);
        if (x) {
          a.active = !!x.busy;
          a.state = x.state || (x.busy ? 'working' : 'idle');
          a.activity = x.activity || (x.busy ? 'Working...' : 'Idle');
          a.error = x.error || null;
          a.lastDurationS = x.lastDurationS ?? null;
        }
      }
    }
  }

  let lastTradeSig = '';
  let fastSyncTimer = null;
  function tradeSigOf() {
    const sig = (list) => (Array.isArray(list) ? list : []).map((t) => `${t.id}:${t.status}:${t.pnl ?? ''}`).join('|');
    return `${sig(desk.recentTrades)}##${sig(desk2.recentTrades)}`;
  }

  let applyRaf = 0;
  function flushDeskUi() {
    applyRaf = 0;
    renderPnl();
    renderAgents();
    renderHistory();
    renderDashboard();
  }

  function applyDesk(s) {
    if (!s || typeof s !== 'object') return;
    syncDeskFields(desk, state.agents, s, disarmStop);
    if (s.second && typeof s.second === 'object') {
      syncDeskFields(desk2, state.agents2, s.second, disarmStop2);
    }
    if (!applyRaf) applyRaf = requestAnimationFrame(flushDeskUi);

    // Immediately sync broker balance & fills when either System 1 or System 2 opens/closes a trade
    const curSig = tradeSigOf();
    if (curSig !== lastTradeSig) {
      const hadPrev = lastTradeSig !== '';
      lastTradeSig = curSig;
      if (hadPrev && activeStudio === 'trader' && live.on) {
        clearTimeout(fastSyncTimer);
        fastSyncTimer = setTimeout(() => {
          fastSyncTimer = null;
          Promise.all([pullBalance(), pullHistory(), pullBrokerPositions()]).catch(() => {});
        }, 1200);
      }
    }

    const wantSym = resolveChartContext().symbol;
    if (activeStudio === 'trader' && (chartState.symbol !== wantSym || (!chartState.bars.length && !chartState.loading))) {
      pullChart(chartState.symbol !== wantSym);
    }
    const wantSym2 = resolveSecChartContext().symbol;
    if (activeStudio === 'trader' && (secChartState.symbol !== wantSym2 || (!secChartState.bars.length && !secChartState.loading))) {
      pullSecChart(secChartState.symbol !== wantSym2);
    }
  }

  const offDesk = window.zenith?.trader?.desk?.onChange?.(applyDesk);
  if (typeof offDesk === 'function') cleanups.push(offDesk);
  window.zenith?.trader?.desk?.status?.().then(applyDesk).catch(() => {});

  // ---------- Agent Inspector (when clicking an agent on the left) ----------
  const TABS = [['instructions', 'Instructions'], ['skills', 'Skills'], ['tools', 'Tools']];
  const chip = (text, cls) => el('span', `ta-chip${cls ? ` ${cls}` : ''}`, text);
  const closeIcon = () => {
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
    svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('width', '14'); svg.setAttribute('height', '14'); svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', 'M4 4l8 8M12 4l-8 8'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '1.6'); path.setAttribute('stroke-linecap', 'round');
    svg.append(path);
    return svg;
  };
  function promptBlocks(text) {
    const out = [];
    let list = null;
    for (const raw of String(text || '').split('\n')) {
      const line = raw.trim();
      const bullet = /^-\s+(.*)$/.exec(line), numbered = /^\d+\.\s+(.*)$/.exec(line);
      if (bullet || numbered) {
        const tag = bullet ? 'ul' : 'ol';
        if (!list || list.tagName.toLowerCase() !== tag) { list = el(tag); out.push(list); }
        list.append(el('li', null, (bullet || numbered)[1]));
        continue;
      }
      list = null;
      if (!line) continue;
      out.push(/:$/.test(line) && line.length < 60 ? el('h3', null, line.slice(0, -1)) : el('p', null, line));
    }
    return out;
  }
  function toolCard(t) {
    const card = el('div', 'ta-card');
    const top = el('div', 'ta-card-top');
    top.append(el('span', 'ta-card-name', t.name), chip(t.kind, `sm${t.kind === 'act' ? ' act' : ''}`), chip(t.status, `sm${t.status === 'built' ? ' built' : ''}`));
    card.append(top);
    if (t.does) card.append(el('div', 'ta-card-text', t.does));
    if (t.params && t.params.length) { const ps = el('div', 'ta-chips'); t.params.forEach((p) => ps.append(chip(p, 'sm mono'))); card.append(ps); }
    return card;
  }
  const skillOrigin = (s) => { const repo = /^([\w.-]+\/[\w.-]+)\s·/.exec(s.sources || ''); return repo ? repo[1] : 'Strategy docs'; };
  function skillCard(s, onOpen) {
    const card = el('div', 'ta-card open');
    card.tabIndex = 0; card.setAttribute('role', 'button'); card.dataset.skill = s.id;
    const top = el('div', 'ta-card-top');
    top.append(el('span', 'ta-card-name', s.id));
    if (s.required) top.append(chip('required', 'sm req'));
    const foot = el('div', 'ta-card-foot'); foot.append(chip(skillOrigin(s), 'sm mono'));
    card.append(top, el('div', 'ta-card-text', s.title || s.id), foot);
    card.addEventListener('click', () => onOpen(s));
    return card;
  }
  function skillReader(s, onBack) {
    const box = el('div', 'ta-skill');
    const head = el('div', 'ta-skillhead');
    const back = el('button', 'ta-close'); back.type = 'button'; back.setAttribute('aria-label', 'Back to skills'); back.textContent = '←';
    back.addEventListener('click', onBack);
    head.append(back, el('h3', 'ta-skilltitle', s.title || s.id));
    const text = el('div', 'ta-block');
    let html = null;
    try { html = window.ZMD ? window.ZMD.render(s.text || '') : null; } catch (e) { html = null; }
    if (typeof html === 'string' && html) text.innerHTML = html;
    else { text.classList.add('ta-prompt'); text.append(...promptBlocks(s.text)); }
    box.append(head, text);
    return box;
  }
  function renderAgentView(card, deskId = 'desk1') {
    const dObj = deskId === 'desk2' ? desk2 : desk;
    const wrap = el('div', 'ta-view');
    const inner = el('div', 'ta-inner');
    const head = el('div', 'ta-head');
    const close = el('button', 'ta-close'); close.type = 'button'; close.setAttribute('aria-label', 'Back to Desk'); close.append(closeIcon());
    close.addEventListener('click', () => closeAgent());
    head.append(el('h2', 'ta-name', `${card.name} · ${deskId === 'desk2' ? 'System 2' : 'System 1'}`), close);

    const chips = el('div', 'ta-chips');
    const customModel = dObj.agentModels && dObj.agentModels[card.id];
    const chipLabel = (cfg) => {
      const mName = cfg && cfg.id ? `${cfg.name || cfg.id} (${cfg.provider})` : (card.modelLabel || card.model || 'Default');
      return cfg && cfg.effort ? `${mName} · ${cfg.effort}` : mName;
    };
    const activeModelChip = chip(chipLabel(customModel));
    chips.append(activeModelChip);
    (card.jobs || []).forEach((j) => chips.append(chip(`${j.name} · ${j.deadlineS} s`)));
    (card.ships || []).forEach((t) => chips.append(chip(t, 'mono')));

    // Per-agent model & effort selector
    const modelBar = el('div', 'ta-model-bar');
    const mLabel = el('label', 'ta-model-label', 'Model');
    mLabel.htmlFor = 'taModelSelect';
    const sel = document.createElement('select');
    sel.id = 'taModelSelect';
    sel.className = 'ta-model-select';
    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = `Default (${card.modelLabel || 'DeepSeek V4.1 Flash'})`;
    sel.append(defOpt);
    const byProv = new Map();
    for (const m of desk.availableModels || []) {
      const key = `${m.group}:${m.provider}`;
      if (!byProv.has(key)) byProv.set(key, { label: m.providerName || m.provider, list: [] });
      byProv.get(key).list.push(m);
    }
    const curKey = customModel && customModel.id ? `${customModel.group || 'api'}|${customModel.provider}|${customModel.id}` : '';
    for (const grp of byProv.values()) {
      const og = document.createElement('optgroup');
      og.label = grp.label;
      for (const m of grp.list) {
        const opt = document.createElement('option');
        opt.value = `${m.group}|${m.provider}|${m.id}`;
        opt.textContent = m.name || m.id;
        if (opt.value === curKey) opt.selected = true;
        og.append(opt);
      }
      sel.append(og);
    }

    const eLabel = el('label', 'ta-model-label', 'Effort');
    eLabel.htmlFor = 'taEffortSelect';
    const effSel = document.createElement('select');
    effSel.id = 'taEffortSelect';
    effSel.className = 'ta-effort-select';
    const EFFORT_LABELS = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' };
    const fillEfforts = (selectedModelKey, wantEffort) => {
      const found = selectedModelKey
        ? (desk.availableModels || []).find((m) => `${m.group}|${m.provider}|${m.id}` === selectedModelKey)
        : null;
      const levels = (found && Array.isArray(found.efforts) && found.efforts.length) ? found.efforts : ['low', 'medium', 'high', 'xhigh', 'max'];
      effSel.replaceChildren();
      const dOpt = document.createElement('option');
      dOpt.value = '';
      dOpt.textContent = 'Default';
      effSel.append(dOpt);
      for (const lv of levels) {
        const opt = document.createElement('option');
        opt.value = lv;
        opt.textContent = EFFORT_LABELS[lv] || lv;
        if (wantEffort === lv) opt.selected = true;
        effSel.append(opt);
      }
    };
    fillEfforts(curKey, customModel && customModel.effort ? customModel.effort : '');

    const saveModelConfig = async () => {
      const api = window.zenith?.trader?.desk;
      if (!api?.setAgentModel) return;
      const val = sel.value;
      const effort = effSel.value || '';
      let payload = null;
      if (val || effort) {
        if (val) {
          const [group, provider, ...rest] = val.split('|');
          const id = rest.join('|');
          const found = (desk.availableModels || []).find((m) => m.group === group && m.provider === provider && m.id === id);
          payload = found ? { group: found.group, provider: found.provider, id: found.id, name: found.name } : { group, provider, id, name: id };
        } else {
          payload = {};
        }
        if (effort) payload.effort = effort;
      }
      const r = await api.setAgentModel(card.id, payload).catch(() => null);
      if (r && r.status) applyDesk(r.status);
      activeModelChip.textContent = chipLabel(payload);
    };

    sel.addEventListener('change', () => { fillEfforts(sel.value, effSel.value); saveModelConfig(); });
    effSel.addEventListener('change', saveModelConfig);
    modelBar.append(mLabel, sel, eLabel, effSel);

    const counts = { instructions: null, skills: (card.skills || []).length, tools: (card.tools || []).length };
    const tabs = el('div', 'ta-tabs'); tabs.setAttribute('role', 'tablist');
    const body = el('div');
    const openSkill = (s) => { view.skill = s.id; body.replaceChildren(skillReader(s, () => show('skills'))); wrap.scrollTop = 0; };
    const show = (id) => {
      view.tab = id; view.skill = null;
      tabs.querySelectorAll('.ta-tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === id)));
      if (id === 'instructions') {
        const box = el('div', 'ta-block ta-prompt'); box.append(...promptBlocks(card.prompt)); body.replaceChildren(box);
      } else {
        const gridEl = el('div', 'ta-grid');
        gridEl.append(...(id === 'skills' ? (card.skills || []).map((s) => skillCard(s, openSkill)) : (card.tools || []).map(toolCard)));
        body.replaceChildren(gridEl);
      }
    };
    view.back = () => show('skills');
    TABS.forEach(([id, label]) => {
      const b = el('button', 'ta-tab'); b.type = 'button'; b.dataset.tab = id; b.setAttribute('role', 'tab');
      b.append(el('span', null, label));
      if (counts[id] != null) b.append(el('span', 'ta-count', String(counts[id])));
      b.addEventListener('click', () => show(id));
      tabs.append(b);
    });
    inner.append(head, chips, ...(card.system1 ? [] : [modelBar]), tabs, body);
    wrap.append(inner);
    const viewClip = el('div', 'td-scroll-clip');
    viewClip.append(wrap);
    midPane.replaceChildren(viewClip);
    attachEdgeBlur(wrap);
    show(view.tab);
  }

  async function openAgent(id, deskId = 'desk1') {
    const list = deskId === 'desk2' ? state.agents2 : state.agents;
    const a = list.find((x) => x.id === id);
    if (!a) return;
    view.agent = id;
    view.agentDesk = deskId === 'desk2' ? 'desk2' : 'desk1';
    renderAgents();
    const seq = ++view.seq;
    const api = window.zenith?.trader;
    const [card, mRes] = await Promise.all([
      api?.agent ? api.agent(id).catch(() => null) : null,
      api?.desk?.models ? api.desk.models().catch(() => null) : null,
    ]);
    if (mRes && mRes.ok && Array.isArray(mRes.models)) desk.availableModels = mRes.models;
    if (seq !== view.seq || view.agent !== id || view.agentDesk !== (deskId === 'desk2' ? 'desk2' : 'desk1')) return;
    renderAgentView(card || { id, name: a.name, prompt: '', skills: [], tools: [], jobs: [], ships: [] }, view.agentDesk);
  }
  function closeAgent() {
    if (!view.agent) return;
    const oldView = midPane.querySelector('.ta-view');
    if (oldView) detachEdgeBlur(oldView);
    view.agent = null; view.agentDesk = 'desk1'; view.skill = null; view.back = null; view.seq++;
    midPane.replaceChildren(dashShell);
    renderAgents();
    renderDashboard();
    const wantSym = resolveChartContext().symbol;
    if (activeStudio === 'trader' && (chartState.symbol !== wantSym || (!chartState.bars.length && !chartState.loading))) {
      pullChart(chartState.symbol !== wantSym);
    }
    const wantSym2 = resolveSecChartContext().symbol;
    if (activeStudio === 'trader' && (secChartState.symbol !== wantSym2 || (!secChartState.bars.length && !secChartState.loading))) {
      pullSecChart(secChartState.symbol !== wantSym2);
    }
  }

  agentsSec.addEventListener('click', (e) => {
    const row = e.target.closest?.('.tl-agent');
    if (!row) return;
    const dId = row.dataset.desk || 'desk1';
    if (view.agent === row.dataset.agent && view.agentDesk === dId) closeAgent();
    else openAgent(row.dataset.agent, dId);
  });
  agentsSec.addEventListener('keydown', (e) => {
    const row = e.target.closest?.('.tl-agent');
    if (!row || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    row.click();
  });
  const onKeyDown = (e) => {
    if (e.key !== 'Escape' || activeStudio !== 'trader' || e.defaultPrevented) return;
    if (view.agent) { if (view.skill && view.back) view.back(); else closeAgent(); }
    else if (view.mdId) { view.mdId = null; view.mdDoc = null; renderHandoffs(); }
    else if (view.mdId2) { view.mdId2 = null; view.mdDoc2 = null; renderHandoffs2(); }
  };
  document.addEventListener('keydown', onKeyDown);
  cleanups.push(() => document.removeEventListener('keydown', onKeyDown));

  // ---------- Live balance from connected paper account ----------
  async function pullBrokerPositions() {
    const api = window.zenith?.trader?.desk;
    if (!api?.positions) return;
    const r = await api.positions().catch(() => null);
    if (r?.ok && Array.isArray(r.positions)) {
      desk.brokerPositions = r.positions;
      renderDashboard();
    }
  }
  // One polling loop only: a refresh asked for while another is in flight (a trading change, a studio switch) used to
  // arm a second timer when both finished, and every such overlap added another loop for good.
  function liveRefresh() {
    clearTimeout(live.timer);
    live.timer = null;
    if (disposed || activeStudio !== 'trader') return;
    const gen = ++live.gen;
    pullBalance().then(() => (live.on ? Promise.all([pullHistory(), pullBrokerPositions()]) : null)).finally(() => {
      if (gen !== live.gen || disposed || activeStudio !== 'trader') return;
      clearTimeout(live.timer);
      live.timer = setTimeout(liveRefresh, LIVE_EVERY_MS);
    });
  }
  async function pullBalance() {
    const api = window.zenith?.trading;
    const r = api?.account ? await api.account(LIVE_ACCOUNT).catch(() => null) : null;
    const offline = !api?.account || (r && (r.error === 'not-connected' || r.error === 'invalid'));
    if (!live.checked && (r?.ok || offline)) {
      live.checked = true;
      renderBalance();
      renderPnl();
    }
    if (r?.ok && r.account) {
      live.on = true;
      if (r.account.currency && r.account.currency !== state.currency) left.setCurrency(r.account.currency);
      state.balance = num(r.account.equity || r.account.cash);
      balanceSec.title = 'Alpaca paper account';
      renderBalance();
      state.pnl = { today: r.pnl?.today ?? null, total: r.pnl?.total ?? null };
      renderPnl();
    } else if (offline) {
      live.on = false;
      renderBalance();
      renderPnl();
    }
  }
  async function pullHistory() {
    const api = window.zenith?.trading;
    if (!api?.fills) return;
    const r = await api.fills(LIVE_ACCOUNT).catch(() => null);
    if (r?.ok && Array.isArray(r.trades) && live.on) {
      if (r.summary && typeof r.summary === 'object') {
        state.tradeSummary = {
          gain: num(r.summary.gain),
          loss: num(r.summary.loss),
          net: num(r.summary.net),
          wins: num(r.summary.wins),
          losses: num(r.summary.losses),
        };
      }
      state.todaySummary = r.todaySummary && typeof r.todaySummary === 'object' ? r.todaySummary : null;
      state.allSummary = r.allSummary && typeof r.allSummary === 'object' ? r.allSummary : null;
      renderPnl();
      left.setTrades(r.trades, { animateNew: true });
    }
  }
  const offTrading = window.zenith?.trading?.onChange?.(() => { if (activeStudio === 'trader') liveRefresh(); else live.on && pullBalance(); });
  if (typeof offTrading === 'function') cleanups.push(offTrading);

  const onStudioChange = (e) => { sync(e?.detail?.id || 'base'); liveRefresh(); pullChart(true); pullSecChart(true); };
  document.addEventListener('zenith-studio-change', onStudioChange);
  cleanups.push(() => document.removeEventListener('zenith-studio-change', onStudioChange));

  const onVisibilityChange = () => {
    if (!document.hidden && activeStudio === 'trader') {
      pullChart(true);
      pullSecChart(true);
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
  cleanups.push(() => document.removeEventListener('visibilitychange', onVisibilityChange));

  // Full Studio Hot-Reload listener: cleanly tears down old timers/listeners/DOM and re-executes trader-studio.js
  if (window.zenith?.trader?.studio?.onReloaded) {
    const offReload = window.zenith.trader.studio.onReloaded((payload) => {
      if (typeof window.ZTRADER_CLEANUP === 'function') {
        try { window.ZTRADER_CLEANUP(); } catch (e) {}
      }
      const oldScript = document.querySelector('script[data-trader-studio-hot]');
      if (oldScript) oldScript.remove();
      const s = document.createElement('script');
      s.src = `studios/trader/trader-studio.js?v=${(payload && payload.ts) || Date.now()}`;
      s.setAttribute('data-trader-studio-hot', '1');
      document.body.appendChild(s);
    });
    if (typeof offReload === 'function') cleanups.push(offReload);
  }

  window.ZTRADER_CLEANUP = () => {
    disposed = true;
    clearTimeout(live.timer); live.timer = null;
    clearTimeout(chartState.timer); chartState.timer = null;
    clearTimeout(secChartState.timer); secChartState.timer = null;
    clearTimeout(desk.stopTimer); desk.stopTimer = null;
    clearTimeout(desk2.stopTimer); desk2.stopTimer = null;
    clearTimeout(fastSyncTimer); fastSyncTimer = null;
    if (applyRaf) { cancelAnimationFrame(applyRaf); applyRaf = 0; }
    for (const fn of cleanups.splice(0)) { try { fn(); } catch (e) {} }
    leftPane.replaceChildren();
    midPane.replaceChildren();
  };

  renderBalance();
  renderPnl();
  renderAgents();
  renderHistory();
  midPane.replaceChildren(dashShell);
  renderDashboard();

  sync(activeStudio);
  liveRefresh();
  pullChart(true);
  pullSecChart(true);

  window.ZTRADERSTUDIO = {
    active: () => activeStudio === 'trader',
    leftPane,
    midPane,
    left,
    openAgent,
    closeAgent,
    deskState: () => ({ ...desk }),
    desk2State: () => ({ ...desk2 }),
    chartState: () => ({ ...chartState, barsCount: chartState.bars.length }),
    secChartState: () => ({ ...secChartState, barsCount: secChartState.bars.length }),
    refreshCharts: () => { pullChart(true); pullSecChart(true); },
    reloadStudio: (opts) => window.zenith?.trader?.studio?.reload?.(opts || {}),
  };
})();
