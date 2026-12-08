'use strict';
// The Trader Desk Runner: fast, goal-driven multi-agent trading engine with real-time telemetry.
// Run modes:
//   stopped     desk is off; no agents run
//   start       runs one focused cycle immediately (scan -> news + chart -> trade plan -> signal review -> execute & manage)
//   automatic   continuously runs cycles toward the user's USD profit Goal until Goal is reached or user stops
// Mutual lock: cannot switch directly between 'start' and 'automatic' without stopping first.

const roster = require('./roster.cjs');
const setups = require('./setups.cjs');
const chart = require('./chart.cjs');
const evaluation = require('./evaluation.cjs');
const { renderArtifactMd } = require('./handoffs.cjs');
const { timeArg } = require('./tools.cjs');
const { RULEBOOK, INSTRUMENT_IDS, STOCK_IDS, instrument, berlin, atNewYork, windowsOn, setSession } = require('./rulebook.cjs');
const { presetOf } = require('./jev.cjs');
const risk = require('./risk.cjs');
const paper = require('./paper.cjs');

const MIN = 60000;
const TICK_MS = 5000;
const NEWS_MS = 60000;
const MAX_TURNS = 5;
const PREP_WAIT_MS = 95000;
const MAX_ROUNDS = { chart: 4, lead: 4, journal: 4 };
const SHIP_NOW = (safe) => `Desk: your work order is still open. Call desk_ship RIGHT NOW with your finished work (or the safe fallback: ${safe}). Do not call any other tools.`;
const FLAG_WORDS = /\b(fed|fomc|powell|rate (cut|hike)|cpi|inflation|payrolls?|jobs report|tariffs?|sanctions?|war|attack|missile|halt(ed)?|sec\b|etf|bankrupt|default|emergency|downgrade|crash|plunge|surge|hack(ed)?|exploit)\b/i;
const MAX_FLAGS = 6;

function createRunner({
  harness,
  turn,
  registerCaller = () => {},
  unregisterCaller = () => {},
  modelFor,
  effortFor = () => 'medium',
  now,
  every = setInterval,
  stop: stopTimer = clearInterval,
  log = () => {},
  firstMessage = async (caller, text) => text,
  onProgress = () => {},
  deskId = 'desk1',
  dataDir = 'trader-desk',
  peerOpenSymbols = () => [],
}) {
  const d = () => harness.desk();
  const ctx = harness.ctx;
  const clock = now || (() => d().now());
  const callerPrefix = deskId === 'desk1' ? 'trader' : `trader-${deskId}`;
  const getPeerSymbols = () => {
    try {
      const list = typeof peerOpenSymbols === 'function' ? peerOpenSymbols() : [];
      return Array.isArray(list) ? list.filter(Boolean).map((s) => String(s).toUpperCase()) : [];
    } catch (e) {
      return [];
    }
  };
  let brokerPosCache = { at: 0, syms: [] };
  async function getBrokerBusySymbols(force = false) {
    if (mode !== 'paper') return [];
    const tNow = clock();
    if (!force && tNow - brokerPosCache.at < 5000) return brokerPosCache.syms;
    try {
      const r = ctx.market && ctx.market().positions ? await ctx.market().positions() : null;
      if (r && r.ok && Array.isArray(r.positions)) {
        const syms = r.positions
          .filter((p) => p && Math.abs(Number(p.qty) || 0) > 0 && p.symbol)
          .map((p) => String(p.symbol).trim().toUpperCase());
        brokerPosCache = { at: tNow, syms };
        return syms;
      }
    } catch (e) {}
    return brokerPosCache.syms;
  }

  let timer = null;
  let jevTimer = null;
  let newsTimer = null;
  let off = null;
  let on = false;
  let runMode = 'stopped'; // 'stopped' | 'start' | 'automatic'
  let startedAt = null;
  let mode = 'observe'; // 'observe' | 'paper'
  let cycleSeq = 0;
  let activeCycle = null; // { id, phase: 'prep'|'plan'|'review'|'steering'|'live'|'done', startedAt, completedAt, instruments, prepIds, planId, reviewId, tradeOpened }
  let activePlaybook = null; // { updatedAt, notes, instruments, steering: [{ instrument, posture, dir, support, avoid_above, stop_atr_mult, target_rr, note }] }
  let lastScan = null;
  let lastTriage = null;
  let newsSince = 0;
  let flags = 0;

  // Context compaction & anti-WAIT-stall rotation state
  const COMPACT_EVERY_TRADES = 5;
  const COMPACT_BUS_EVENTS = 90;
  const COMPACT_BUS_ORDERS = 60;
  const COMPACT_PROMPT_CHARS = 22000;
  const COMPACT_EVERY_CYCLES = 8;
  const STALL_COOLDOWN_MS = 4 * MIN;

  let contextEpoch = 1;
  let tradesSinceCompact = 0;
  let cyclesSinceCompact = 0;
  let compactions = 0;
  let lastCompactedAt = 0;
  let lastCompactReason = '';
  let lastPromptChars = 0;
  let sessionMemory = '';
  let consecutiveWaits = 0;
  let flatSince = 0;
  let lastWaitLogAt = 0;
  let lastWaitSig = '';
  let lastCbLogAt = 0;
  const stalledSymbols = new Map(); // symbol -> expiresAtMs
  const blockCounts = new Map();    // symbol -> consecutive Golden-Rule blocks

  const runs = new Map(); // order id -> run info
  const queue = [];
  const day = { key: null, windows: new Map(), instruments: STOCK_IDS.slice(), marketOpen: false };
  const lastBar = new Map();
  const last15 = new Map();
  const lastBroken = new Map();
  const lastAlarm = new Map();
  const prices = new Map();
  const peaks = new Map(); // position id -> best price seen (MFE)
  const chains = new Map();

  const status = { lastError: null, turns: 0, noModel: 0 };
  const recent = [];
  const activityLog = [];
  const errors = [];
  const agentTelemetry = new Map(
    roster.AGENTS.map((a) => [a.id, { state: 'idle', activity: 'Idle', lastTool: null, startedAt: null, lastDurationS: null, lastTokens: 0, error: null }])
  );

  const activityFile = (() => {
    try {
      const { app } = require('electron');
      if (app && typeof app.getPath === 'function') {
        const path = require('node:path');
        return path.join(app.getPath('userData'), dataDir, 'activity.jsonl');
      }
    } catch (e) {}
    return null;
  })();

  const journalFile = (() => {
    try {
      const { app } = require('electron');
      if (app && typeof app.getPath === 'function') {
        const path = require('node:path');
        return path.join(app.getPath('userData'), dataDir, 'journal.jsonl');
      }
    } catch (e) {}
    return null;
  })();

  function appendJournal(rec) {
    if (!journalFile || !rec) return;
    try {
      const fs = require('node:fs');
      const path = require('node:path');
      fs.mkdirSync(path.dirname(journalFile), { recursive: true });
      fs.appendFile(journalFile, JSON.stringify(rec) + '\n', () => {});
    } catch (e) {}
  }

  function pushLog(level, agentId, text) {
    const a = agentId ? roster.agent(agentId) : null;
    const entry = {
      ts: new Date(clock()).toISOString(),
      level,
      agent: agentId || 'desk',
      agentName: a ? a.name : 'Desk',
      text: String(text || '').slice(0, 260),
    };
    activityLog.unshift(entry);
    if (activityLog.length > 50) activityLog.length = 50;
    if (activityFile) {
      try { require('node:fs').appendFile(activityFile, JSON.stringify(entry) + '\n', () => {}); } catch (e) {}
    }
    if (level === 'error') {
      status.lastError = entry.text;
      errors.unshift({ ts: entry.ts, agent: entry.agent, agentName: entry.agentName, text: entry.text });
      if (errors.length > 20) errors.length = 20;
    }
    try { onProgress(); } catch (e) {}
  }

  function setAgentTel(agentId, patch) {
    const cur = agentTelemetry.get(agentId);
    if (!cur) return;
    Object.assign(cur, patch);
    try { onProgress(); } catch (e) {}
  }

  const lastPrice = (s) => (prices.has(s) ? prices.get(s) : null);
  function clearErrors() {
    errors.length = 0;
    status.lastError = null;
    for (const a of roster.AGENTS) {
      const tel = agentTelemetry.get(a.id);
      if (tel && tel.error) { tel.error = null; if (tel.state === 'error') tel.state = 'idle'; }
    }
    try { onProgress(); } catch (e) {}
  }

  function activeStalledSymbols(nowMs = clock()) {
    const out = [];
    for (const [sym, exp] of stalledSymbols.entries()) {
      if (exp <= nowMs) stalledSymbols.delete(sym);
      else out.push(sym);
    }
    return out;
  }

  function markStalled(syms, ms = STALL_COOLDOWN_MS) {
    const nowMs = clock();
    const poolSize = Math.max(4, (day.instruments || []).length);
    for (const s of syms || []) {
      if (s) stalledSymbols.set(String(s).toUpperCase(), nowMs + ms);
    }
    // Never stall so many symbols that fewer than 4 remain available — recycle oldest stalled entries first!
    if (stalledSymbols.size > Math.max(2, poolSize - 4)) {
      const sorted = [...stalledSymbols.entries()].sort((a, b) => a[1] - b[1]);
      const drop = Math.max(1, Math.ceil(sorted.length / 2));
      for (let i = 0; i < drop; i++) stalledSymbols.delete(sorted[i][0]);
    }
  }

  function buildSessionMemory() {
    try {
      const st = ctx.state().view();
      const closed = (st.observed || []).filter((p) => p && p.status === 'closed');
      const recentClosed = closed.slice(-10);
      let wins = 0, losses = 0;
      const bySym = new Map();
      for (const p of recentClosed) {
        const pnl = Number.isFinite(Number(p.actualClosePnl)) ? Number(p.actualClosePnl) : (Number(p.estimatedClosePnl) || 0);
        if (pnl > 0.05) wins++;
        else if (pnl < -0.05) losses++;
        bySym.set(p.instrument, Number(((bySym.get(p.instrument) || 0) + pnl).toFixed(2)));
      }
      const symSummary = [...bySym.entries()].map(([k, v]) => `${k}:${v >= 0 ? '+' : ''}$${v}`).slice(-5).join(', ');
      const rem = Math.max(0, Number(((Number(st.goal) || 250) - (Number(st.sessionPnl) || 0)).toFixed(2)));
      const lastReasons = recentClosed.slice(-3).map((p) => `${p.instrument}(${p.exit_reason || 'closed'})`).join('; ');
      return `Epoch #${contextEpoch} digest: ${st.trades || 0} trades (${wins}W/${losses}L recent), Session P&L $${Number(st.sessionPnl || 0).toFixed(2)} ($${rem} left to Goal).${symSummary ? ` By asset: ${symSummary}.` : ''}${lastReasons ? ` Recent exits: ${lastReasons}.` : ''}`.slice(0, 420);
    } catch (e) {
      return '';
    }
  }

  function compactContext(reason = 'scheduled') {
    const nowMs = clock();
    contextEpoch += 1;
    compactions += 1;
    lastCompactedAt = nowMs;
    lastCompactReason = String(reason || 'scheduled');
    tradesSinceCompact = 0;
    cyclesSinceCompact = 0;
    sessionMemory = buildSessionMemory();

    const busRes = d().compact ? d().compact({ keepRecent: 24 }) : { beforeEvents: 0, afterEvents: 0, beforeOrders: 0, afterOrders: 0 };
    const stRes = ctx.state().compact ? ctx.state().compact({ nowMs }) : null;
    if (ctx.market && ctx.market().clearTransientCaches) {
      try { ctx.market().clearTransientCaches(); } catch (e) {}
    }
    if (ctx.jev && ctx.jev().resetStats) {
      try { ctx.jev().resetStats(); } catch (e) {}
    }

    // Prune per-position caches for closed positions
    const openIds = new Set(ctx.state().openObserved().map((p) => p.id));
    for (const k of peaks.keys()) if (!openIds.has(k)) peaks.delete(k);
    for (const k of lastAlarm.keys()) if (!openIds.has(k)) lastAlarm.delete(k);
    activeStalledSymbols(nowMs);
    lastPromptChars = 0;

    const blDiff = stRes ? `, blackouts ${stRes.before.blackouts}→${stRes.after.blackouts}` : '';
    pushLog('handoff', null, `Context compacted & refreshed (epoch #${contextEpoch} · ${lastCompactReason}): bus ${busRes.beforeEvents}→${busRes.afterEvents} events, orders ${busRes.beforeOrders}→${busRes.afterOrders}${blDiff}.`);
    return { epoch: contextEpoch, reason: lastCompactReason, bus: busRes, state: stRes };
  }

  function maybeCompact(triggerReason) {
    const evCount = d().events().length;
    const ordCount = d().orderCount ? d().orderCount() : 0;
    const jevChars = (ctx.jev && ctx.jev().stats) ? ctx.jev().stats().lastStateChars : 0;
    if (tradesSinceCompact >= COMPACT_EVERY_TRADES) return compactContext(`after-${tradesSinceCompact}-trades`);
    if (evCount >= COMPACT_BUS_EVENTS) return compactContext(`bus-size-${evCount}`);
    if (ordCount >= COMPACT_BUS_ORDERS) return compactContext(`orders-size-${ordCount}`);
    if (lastPromptChars >= COMPACT_PROMPT_CHARS) return compactContext(`prompt-size-${lastPromptChars}`);
    if (jevChars >= 7500) return compactContext(`jev-context-${jevChars}`);
    if (cyclesSinceCompact >= COMPACT_EVERY_CYCLES) return compactContext(`after-${cyclesSinceCompact}-cycles`);
    if (triggerReason === 'wait-stall' && (evCount >= 40 || cyclesSinceCompact >= 3)) return compactContext('wait-stall-refresh');
    return null;
  }

  // --- active instruments right now (REAL US STOCK & ETF MARKETS ONLY — no crypto) ---
  async function resolveActiveInstruments(t) {
    const b = berlin(t);
    const stocks = STOCK_IDS.slice();
    let nyseOpen = false;
    if (b.dow >= 1 && b.dow <= 5) {
      try {
        const md = await ctx.market().marketDays({ start: b.day, end: b.day });
        const today = md && md.ok ? md.days.find((x) => x.date === b.day) : null;
        if (today) {
          const open = atNewYork(b.day, today.open);
          const close = atNewYork(b.day, today.close);
          if (t >= open && t < close - 15 * MIN) {
            nyseOpen = true;
          }
        }
      } catch (e) {}
    }
    return { instruments: stocks, nyseOpen };
  }

  // Entries stop 15 min before the close. The pulse checks the clock itself (cached for a minute) instead of trusting
  // the flag the last cycle set, which stayed 'open' past the cutoff until a new cycle ran.
  let openCheck = { at: 0, open: false };
  async function marketOpenNow(ms) {
    if (ms - openCheck.at < 60000 && ms >= openCheck.at) return openCheck.open;
    const r = await resolveActiveInstruments(ms);
    openCheck = { at: ms, open: r.nyseOpen };
    day.marketOpen = r.nyseOpen;
    return r.nyseOpen;
  }

  // --- the day ---
  async function newDay(key) {
    day.key = key;
    day.windows = new Map();
    flags = 0;
    day.reviewed = false;
    lastBar.clear();
    last15.clear();
    lastBroken.clear();
    lastAlarm.clear();
    const res = await resolveActiveInstruments(clock());
    day.marketOpen = res.nyseOpen;
    day.instruments = res.instruments;
    for (const w of windowsOn(key)) day.windows.set(w.id, { ...w, phase: 'wait', prepIds: [], planId: null });
  }

  // --- Goal & Max-Loss Guard (checked every tick & before every cycle) ---
  function computeUnrealizedPnl() {
    let total = 0;
    for (const pos of ctx.state().openObserved()) {
      if (pos.mode === 'paper' && pos.broker && !pos.broker.skipped && !pos.broker.filled_qty) continue;
      const px = lastPrice(pos.instrument);
      if (!Number.isFinite(px)) continue;
      const inst = instrument(pos.instrument);
      const units = (pos.broker && pos.broker.filled_qty) || ((pos.lots || 1) * (inst ? inst.perLot : 1));
      const diff = pos.dir === 'long' ? (px - pos.entry) : (pos.entry - px);
      if (Number.isFinite(diff * units)) total += diff * units;
    }
    return Math.round(total * 100) / 100;
  }

  function recordSessionPnl(event, symbol) {
    try {
      const st = ctx.state().view();
      const realized = Number(st.sessionPnl) || 0;
      const unrealized = computeUnrealizedPnl();
      const pnl = Math.round((realized + unrealized) * 100) / 100;
      if (ctx.state().recordPnl) {
        ctx.state().recordPnl({ t: clock(), pnl, realized, unrealized, event, symbol });
      }
    } catch (e) {}
  }

  function checkLimits() {
    if (!on) return false;
    const st = ctx.state().view();
    const goal = Number(st.goal) || 250;
    const maxLoss = Number(st.maxLoss) || 150;
    const effective = Math.round(((Number(st.sessionPnl) || 0) + computeUnrealizedPnl()) * 100) / 100;
    if (goal > 0 && effective >= goal) {
      pushLog('trade', null, `Goal reached (+$${effective.toFixed(2)} / +$${goal.toFixed(2)})! Closing open trades and stopping.`);
      stop();
      return true;
    }
    if (maxLoss > 0 && effective <= -maxLoss) {
      pushLog('error', null, `Max loss limit hit ($${effective.toFixed(2)} / -$${maxLoss.toFixed(2)}). Closing open trades and stopping.`);
      stop();
      return true;
    }
    return false;
  }

  // --- Goal-driven Cycle Pipeline (fast, immediate, loops until Goal or Max Loss) ---
  // The tick, a stall rotation in the JEV pulse and start() can all ask for a cycle; only one may build at a time,
  // or two PrepStarts go out and every agent runs twice.
  let cyclePromise = null;
  function startCycle() {
    if (!on) return Promise.resolve();
    if (cyclePromise) return cyclePromise;
    cyclePromise = buildCycle().finally(() => { cyclePromise = null; });
    return cyclePromise;
  }
  async function buildCycle() {
    if (!on) return;
    if (checkLimits()) return;
    const st = ctx.state().view();
    if (st.risk === 'HALTED') {
      pushLog('error', null, `Desk is HALTED (${st.riskWhy || 'risk limit'}). Stopping.`);
      stop();
      return;
    }
    const openPos = ctx.state().openObserved();
    if (openPos.length > 0) {
      pushLog('info', null, `Managing open position: ${openPos[0].instrument} ${openPos[0].dir.toUpperCase()} @ ${openPos[0].entry}`);
      return;
    }

    const t = clock();
    if (ctx.state().clearExpiredCooldown) ctx.state().clearExpiredCooldown(t);
    cyclesSinceCompact += 1;
    maybeCompact('cycle-start');

    const b = berlin(t);
    if (day.key !== b.day) await newDay(b.day);
    const { instruments, nyseOpen } = await resolveActiveInstruments(t);
    if (!on) return;
    day.marketOpen = nyseOpen;
    day.instruments = instruments;

    if (!nyseOpen) {
      setAgentTel('jev', { state: 'idle', activity: 'US market closed (opens 15:30 CET)' });
      if (t - lastCbLogAt >= 60_000) {
        lastCbLogAt = t;
        pushLog('info', 'jev', `Real US markets closed right now (NYSE regular hours 15:30–22:00 CET) — waiting for open (${instruments.slice(0, 6).join(', ')}...)`);
      }
      return;
    }

    cycleSeq++;
    const cid = `cycle_${cycleSeq}_${b.hhmm.replace(':', '')}`;
    activeCycle = {
      id: cid,
      phase: 'prep',
      startedAt: t,
      completedAt: null,
      instruments: instruments.slice(),
      prepIds: [],
      planId: null,
      reviewId: null,
      tradeOpened: false,
    };
    const cyc = activeCycle;
    // stop() (or a newer cycle) may land during any await below: then this cycle is dropped, never half-posted.
    const gone = () => !on || activeCycle !== cyc;

    const stalledList = activeStalledSymbols(t);
    pushLog('info', null, `Cycle #${cycleSeq} started (${runMode.toUpperCase()} · ep#${contextEpoch}) · Scanning ${instruments.length} assets${stalledList.length ? ` (rotating past: ${stalledList.join(', ')})` : ''}`);

    // Stage 1: Parallel Market Scan + Calendar + Headlines (~0.5s); the broker's open positions (for the triage)
    // load beside them
    const brokerBusyP = getBrokerBusySymbols(true);
    const [scanRes, calRes, newsRes] = await Promise.all([
      harness.call('chart', 'market_scan', { instruments }, null, { caller: 'desk-scan' }).catch((e) => ({ ok: false, error: e.message })),
      ctx.calendar().events(b.day).catch(() => ({ ok: false, events: [], blackouts: [] })),
      ctx.market().news({ symbols: instruments.map((s) => s.replace('/', '')), start: t - 360 * MIN, limit: 15 }).catch(() => ({ ok: false, news: [] })),
    ]);

    if (gone()) return;
    if (scanRes && scanRes.ok) {
      lastScan = scanRes;
      for (const row of scanRes.instruments || []) {
        if (row.ok && Number.isFinite(row.price)) prices.set(row.symbol, row.price);
      }
    } else {
      pushLog('error', null, `Market scan failed: ${String((scanRes && scanRes.error) || 'unknown').slice(0, 140)}`);
    }

    const calOk = calRes && calRes.ok !== false;
    for (const bl of (calRes && calRes.blackouts) || []) ctx.state().addBlackout(bl, 'calendar');

    // Stage 1b: JEV System-1 Triage (~0.3s) — picks top 4 tradeable assets, rotating past stalled, peer-held & live Alpaca-held symbols!
    const peerSyms = getPeerSymbols();
    const brokerBusy = await brokerBusyP;
    if (gone()) return;
    const busySyms = [...new Set([...peerSyms, ...brokerBusy])];
    const excludeSyms = [...new Set([...stalledList, ...busySyms])];
    const validSyms = (lastScan && Array.isArray(lastScan.instruments)
      ? lastScan.instruments.filter((x) => x.ok).map((x) => x.symbol)
      : instruments).filter((s) => !busySyms.includes(String(s).toUpperCase()));
    let chartSyms = validSyms.filter((s) => !excludeSyms.includes(s)).slice(0, 4);
    if (!chartSyms.length) chartSyms = validSyms.slice(0, 4);
    lastTriage = null;

    if (ctx.jev && ctx.jev().isReady() && lastScan && lastScan.ok) {
      setAgentTel('jev', { state: 'working', activity: 'Triaging news & assets...', startedAt: clock(), error: null });
      pushLog('info', 'jev', `Triaging ${validSyms.length} assets + headlines${brokerBusy.length ? ` (excluding open Alpaca: ${brokerBusy.join(', ')})` : ''}`);
      const tr = await ctx.jev().triage({
        scan: lastScan,
        calendar: calRes,
        headlines: { headlines: (newsRes && newsRes.news ? newsRes.news : []).map((n) => n.headline) },
        goal: st.goal,
        maxLoss: st.maxLoss,
        sessionPnl: st.sessionPnl,
        stalledSymbols: excludeSyms,
        aggression: st.aggression || 'medium',
      });
      if (gone()) return;
      if (tr && tr.ok) {
        lastTriage = tr;
        chartSyms = tr.selectedInstruments.filter((s) => !busySyms.includes(String(s).toUpperCase())).slice(0, 4);
        if (!chartSyms.length) chartSyms = validSyms.slice(0, 4);
        const durS = Number((tr.ms / 1000).toFixed(1));
        setAgentTel('jev', { state: 'done', activity: `Picked ${chartSyms.join(', ')} · ${tr.newsRisk} risk (${durS}s)`, lastDurationS: durS, error: null });
        pushLog('handoff', 'jev', `Triage (${durS}s · ${tr.stateChars || 0}c): ${chartSyms.join(', ')} · regime=${tr.marketRegime} · news=${tr.newsRisk}`);
        try {
          ctx.handoffs().write({ filename: '01-jev-triage.md', title: `JEV Triage · ${chartSyms.join(', ')}`, agent: 'jev', agentName: 'JEV Decision Engine', to: 'Chart Analyst', kind: 'JevTriage', content: tr.md });
        } catch (e) {}
        if (tr.needBlackout) {
          ctx.state().addBlackout({ from: new Date(t).toISOString(), to: new Date(t + 15 * MIN).toISOString(), reason: `JEV Triage blackout (${Math.round(tr.blackoutProb * 100)}%)` }, 'jev');
        }
      } else {
        const msg = (tr && tr.error) || 'JEV triage failed';
        setAgentTel('jev', { state: 'error', activity: `Triage error: ${msg}`, error: msg });
        pushLog('error', 'jev', `Triage failed: ${msg} (falling back to top 4 assets)`);
      }
    }

    if (!chartSyms.length) chartSyms = instruments.slice(0, 3);
    activeCycle.instruments = chartSyms;
    activeCycle.barSlot5m = Math.floor(t / (5 * MIN));

    const note = `Active US stock session (${runMode}): Real US stocks & ETFs only (${chartSyms.join(', ')}). Goal: +$${st.goal}, Max Loss: -$${st.maxLoss}.`;

    const p = d().post('PrepStart', { window: cid, day: b.day, instruments: chartSyms, calendar_ok: calOk, note });
    activeCycle.prepIds.push(p.id);
    for (const s of chartSyms) {
      const c = d().post('ChartStart', { window: cid, day: b.day, instrument: s });
      activeCycle.prepIds.push(c.id);
    }
    // Ship JEV NewsBrief AFTER PrepStart + ChartStart so PlanStart always includes it (never missing:["NewsBrief"])!
    if (lastTriage) {
      d().ship('jev', 'NewsBrief', { events: [], extra_blackouts: [], risk_level: lastTriage.newsRisk }, []);
    }
    pump();
  }

  function prepDone(c) {
    return c && c.prepIds && c.prepIds.length > 0 && !d().orders().some((o) => c.prepIds.includes(o.trigger));
  }

  function triggerPlan(c) {
    if (!c || c.phase !== 'prep') return;
    c.phase = 'plan';
    const from = d().find(c.prepIds[0]);
    const since = from ? from.seq : 0;
    const evs = [];
    const brief = d().latest('NewsBrief', (e) => e.seq > since);
    if (brief) evs.push(brief);
    for (const s of c.instruments) {
      const a = d().latest('ChartAnalysis', (e) => e.seq > since && e.data.instrument === s);
      if (a) evs.push(a);
    }
    const missing = [];
    if (!brief) missing.push('NewsBrief');
    for (const s of c.instruments) if (!evs.some((e) => e.type === 'ChartAnalysis' && e.data.instrument === s)) missing.push(`ChartAnalysis ${s}`);
    pushLog('info', null, `Prep complete (${evs.length} handoffs ready). Waking Desk Lead to build Trade Plan.`);
    const st = ctx.state().view();
    const ps = d().post('PlanStart', {
      window: c.id,
      day: day.key,
      inputs: evs.map((e) => e.id),
      missing,
      note: `Run mode: ${runMode}. Profit Goal: +$${st.goal} (Session P&L: $${Number(st.sessionPnl || 0).toFixed(2)}). Pick the single strongest reasoned trade_proposal if a valid R:R >= 1.1 setup exists.`,
    });
    c.planId = ps.id;
    pump();
  }

  // --- Adaptive Live JEV Loop (interval controlled by user setting jevLoopSec: 1-60s) ---
  let pulsing = false;
  async function jevPulse() {
    if (!on || pulsing || !ctx.jev || !ctx.jev().isReady()) return;
    pulsing = true;
    try {
      const stNow = ctx.state().view();
      if (stNow.paused) {
        setAgentTel('jev', { state: 'idle', activity: 'Paused' });
        return;
      }
      const pace = risk.paceOf(stNow.aggression || 'medium');
      const loopSec = Math.max(1, Math.min(60, Number(stNow.jevLoopSec) || 10));
      const openPos = ctx.state().openObserved();
      if (openPos.length > 0) {
        const pos = openPos[0];
        if (pos.mode === 'paper' && pos.broker && !pos.broker.skipped && !pos.broker.filled_qty) {
          setAgentTel('jev', { state: 'working', activity: `Waiting for LIMIT BUY fill on ${pos.instrument} @ ${pos.entry}...` });
          return;
        }
        const cacheMs = Math.max(1000, Math.min(4000, loopSec * 800));
        const r1 = ctx.market().bars1 ? await ctx.market().bars1(pos.instrument, 45, cacheMs) : { ok: false };
        if (!r1.ok || !r1.bars.length) return;
        const latest = r1.bars[r1.bars.length - 1];
        const livePx = latest.c;
        prices.set(pos.instrument, livePx);

        // Track MFE peak price & peak profit
        const prevPeak = peaks.get(pos.id) ?? pos.entry;
        const peak = pos.dir === 'long' ? Math.max(prevPeak, livePx, latest.h) : Math.min(prevPeak, livePx, latest.l);
        peaks.set(pos.id, peak);

        // Rule 3 & Rule 5: Hard stop-loss check ALWAYS runs first (never bypassed by minHoldMs!)
        const hitStop = pos.dir === 'long' ? livePx <= pos.stop : livePx >= pos.stop;
        if (hitStop) {
          pushLog('trade', 'jev', `HARD STOP HIT on ${pos.instrument} @ ${livePx} (stop ${pos.stop}) — cutting loss fast (Rule 3/5)`);
          update({ ...pos, status: 'closed', exit: livePx, exit_reason: 'Hard Stop-Loss (Rule 3/5)', closed_at: new Date(clock()).toISOString() });
          return;
        }

        const inst = instrument(pos.instrument);
        const rawUnits = (pos.broker && pos.broker.remaining != null && pos.broker.filled_qty)
          ? pos.broker.remaining
          : (Number.isFinite(Number(pos.remainingQty)) ? Number(pos.remainingQty) : (Number(pos.qty) || ((pos.lots || 1) * (inst ? inst.perLot : 1))));
        const units = Math.max(0, rawUnits);
        const riskPerUnit = Math.max(Math.abs(pos.entry - (pos.initialStop || pos.stop0 || pos.stop)), 1e-6);
        const diff = pos.dir === 'long' ? (livePx - pos.entry) : (pos.entry - livePx);
        const peakDiff = pos.dir === 'long' ? Math.max(0, peak - pos.entry) : Math.max(0, pos.entry - peak);
        const unrealizedPnl = Math.round(diff * units * 100) / 100;
        const peakPnl = Math.round(peakDiff * units * 100) / 100;
        const unrealizedR = Number((diff / riskPerUnit).toFixed(2));
        const peakR = Number((peakDiff / riskPerUnit).toFixed(2));
        const goalRemaining = Math.max(0, Math.round(((Number(stNow.goal) || 250) - ((Number(stNow.sessionPnl) || 0) + unrealizedPnl)) * 100) / 100);

        if (checkLimits()) return;
        recordSessionPnl();

        // Rule 3 & Rule 5: Deterministic monotonic trailing stop (let winners run, protect gains, never widen stop)
        const trail = risk.computeTrailingStop({ position: pos, livePrice: livePx, peakPrice: peak });
        if (trail && trail.stop != null) {
          const checkStop = risk.validateStopUpdate({ position: pos, newStop: trail.stop });
          if (checkStop.ok) {
            pushLog('handoff', 'jev', `Trailing stop tightened on ${pos.instrument}: ${pos.stop} -> ${checkStop.stop} (${trail.reason})`);
            update({ ...pos, stop: checkStop.stop }, []);
          }
        }

        const openedMs = Date.parse(pos.opened_at || 0) || clock();
        const heldMs = Math.max(0, clock() - openedMs);
        const pastMinHold = heldMs >= pace.minHoldMs;

        // Patience guard: let trades breathe past minHoldMs (hard stop above already protects downside!)
        if (!pastMinHold) {
          const pnlStr = `${unrealizedPnl >= 0 ? '+' : ''}$${unrealizedPnl.toFixed(2)} (${unrealizedR >= 0 ? '+' : ''}${unrealizedR}R)`;
          const waitSec = Math.ceil((pace.minHoldMs - heldMs) / 1000);
          const msg = `${loopSec}s ${pos.instrument} [${pace.id.toUpperCase()}]: HOLDING (${pnlStr} · letting trade breathe ${waitSec}s)`;
          setAgentTel('jev', { state: 'done', activity: msg });
          pushLog('info', 'jev', msg);
          return;
        }

        const r5 = await ctx.market().bars5(pos.instrument).catch(() => ({ ok: false }));
        const analytics = (r5.ok && ctx.market().chartAnalytics) ? ctx.market().chartAnalytics(r1.bars, r5.bars, livePx, inst ? inst.tick : 0.01) : null;
        const steerItem = activePlaybook && Array.isArray(activePlaybook.steering)
          ? activePlaybook.steering.find((s) => s.instrument === pos.instrument)
          : null;
        const graphVision = (r5.ok && ctx.market().graphVision)
          ? ctx.market().graphVision(r1.bars, r5.bars, livePx, { tick: inst ? inst.tick : 0.01, steering: steerItem, position: pos })
          : null;

        const manageFn = ctx.jev().managePosition || ctx.jev().streamManage;
        const res = await manageFn({
          position: pos,
          bars1m: r1.bars,
          livePrice: livePx,
          peakPrice: peak,
          peakPnl,
          unrealizedPnl,
          unrealizedR,
          goalRemaining,
          analytics,
          graphVision,
        });
        if (!res || !res.ok || !on) return;

        const pnlStr = `${unrealizedPnl >= 0 ? '+' : ''}$${unrealizedPnl.toFixed(2)} (${unrealizedR >= 0 ? '+' : ''}${unrealizedR}R, peak +${peakR}R)`;
        const label = `${loopSec}s ${pos.instrument} [${pace.id.toUpperCase()} · up ${Math.round((res.upProb ?? 0.5) * 100)}% · lock ${Math.round((res.lock || 0) * 100)}%]: ${res.action.toUpperCase()} · ${pnlStr} (${res.ms}ms)`;
        setAgentTel('jev', { state: 'done', activity: label, lastDurationS: Number((res.ms / 1000).toFixed(2)) });

        // Rule 3: Let winners run while pushing in our favor; lock profit the moment a real gain stalls or rolls back from peak!
        const isShort = pos.dir === 'short';
        const hitTarget = isShort ? livePx <= pos.target : livePx >= pos.target;
        const minTpR = pace.minTakeProfitR || 0.30;
        const minTpUsd = pace.minTakeProfitUsd || 20;
        const hasRealProfit = unrealizedPnl >= minTpUsd || unrealizedR >= minTpR;
        const pb = res.pullbackFromPeakPct || 0;
        const againstProb = isShort ? (res.upProb || 0) : (res.downProb || 0);
        const isActiveTrendPush = pb <= 5 && res.lastCandle && (
          isShort
            ? (res.lastCandle.dir === 'red' && (res.lastCandle.body_pct || 0) >= 35)
            : (res.lastCandle.dir === 'green' && (res.lastCandle.upper_wick_pct || 0) < 30)
        );
        const atFavorableExtreme = isShort ? ((res.rangePosPct || 50) <= 25) : ((res.rangePosPct || 50) >= 75);
        const stalledOrRolling = (
          (!isActiveTrendPush && res.action === 'take_profit' && ((res.lock || 0) >= 0.58 || againstProb >= 0.55))
          || (res.lock || 0) >= 0.72
          || (againstProb >= 0.58 && pb >= 15)
          || (!isActiveTrendPush && againstProb >= 0.64 && atFavorableExtreme)
        );
        // Deterministic peak-rollover profit lock: never let a solid green peak evaporate back to $0!
        const reversalBar = res.lastCandle && (isShort ? res.lastCandle.dir === 'green' : res.lastCandle.dir === 'red');
        const rolloverLock = (peakPnl >= minTpUsd * 1.35 || peakR >= minTpR * 1.25)
          && unrealizedPnl >= Math.max(8, minTpUsd * 0.55)
          && pb >= 30
          && (reversalBar || againstProb >= 0.52);
        const jevPeakSell = hitTarget || (hasRealProfit && stalledOrRolling) || rolloverLock;

        // Sell-Low / Cover-High Guard (Rule 3 & 5): NEVER panic-exit at the worst 20% extreme of the 45m graph while safely inside OUR_STOP!
        const atWrongExtreme = (res.rangePosPct != null) && (isShort ? res.rangePosPct >= 80 : res.rangePosPct <= 20);
        const jevCutLoss = !atWrongExtreme && unrealizedR <= -0.65 && (res.action === 'cut_loss' && ((res.rev || 0) >= 0.78 || againstProb >= 0.82));

        if (jevPeakSell) {
          const whyTag = hitTarget
            ? 'Target Reached (Rule 3/5)'
            : (rolloverLock && !stalledOrRolling
              ? `Rollover Profit-Lock (pb ${pb}% from +$${peakPnl.toFixed(2)})`
              : `JEV Peak Lock (${unrealizedR}R, lock ${Math.round((res.lock || 0) * 100)}%, opp ${Math.round(againstProb * 100)}%)`);
          pushLog('trade', 'jev', `TAKE PROFIT ${pos.instrument} @ ${livePx} · ${pnlStr} · ${whyTag} (${res.ms}ms)`);
          update({ ...pos, status: 'closed', exit: livePx, exit_reason: whyTag, closed_at: new Date(clock()).toISOString() });
        } else if (jevCutLoss) {
          pushLog('trade', 'jev', `CUT LOSS ${pos.instrument} @ ${livePx} · ${pnlStr} (rev ${Math.round((res.rev || 0) * 100)}%, ${res.ms}ms)`);
          update({ ...pos, status: 'closed', exit: livePx, exit_reason: `JEV Cut Loss (${Math.round((res.rev || 0) * 100)}%)`, closed_at: new Date(clock()).toISOString() });
        } else {
          pushLog('info', 'jev', label);
        }
      } else if (activePlaybook && (runMode === 'start' || runMode === 'automatic')) {
        const nowMs = clock();
        if (!(await marketOpenNow(nowMs))) {
          setAgentTel('jev', { state: 'idle', activity: 'US market closed (opens 15:30 CET)' });
          return;
        }
        if (ctx.state().clearExpiredCooldown) ctx.state().clearExpiredCooldown(nowMs);
        const stFresh = ctx.state().view();

        // Rule 6 & Rule 10: Deterministic circuit breakers BEFORE calling JEV
        const cb = risk.checkCircuitBreakers({ state: stFresh, now: nowMs, aggression: pace.id });
        if (!cb.ok) {
          setAgentTel('jev', { state: 'done', activity: cb.reasons[0] });
          if (nowMs - lastCbLogAt >= 25_000) {
            lastCbLogAt = nowMs;
            pushLog('info', 'jev', `Paused by risk guard: ${cb.reasons[0]}`);
          }
          return;
        }

        let steered = (activePlaybook.steering || []).filter((s) => s.posture !== 'avoid');
        // Never trap JEV watching 0 or 1 dead symbol! Always maintain 3-4 live tradeable candidates by padding from lastScan (excluding stalled ones).
        if (steered.length < 3) {
          const have = new Set(steered.map((s) => s.instrument));
          const stalledNow = new Set(activeStalledSymbols(nowMs));
          const fallbackPool = [
            ...(activePlaybook.steering || []).map((s) => s.instrument),
            ...(activePlaybook.instruments || []),
          ].filter((s) => s && !have.has(s) && !stalledNow.has(String(s).toUpperCase()));

          // Also pull highest-scoring moving assets from lastScan so JEV rotates into real trends (long or stock short)
          if (lastScan && Array.isArray(lastScan.instruments)) {
            const scanRanked = lastScan.instruments
              .filter((r) => r && r.ok && !have.has(r.symbol) && !stalledNow.has(String(r.symbol).toUpperCase()))
              .map((r) => {
                const an = r.analytics || {};
                const atrPct = Number(an.atr_pct || 0);
                const floor = r.kind === 'stock' ? 0.0007 : 0.0014;
                let sc = atrPct >= floor ? 2 : -4;
                if (an.trend === 'up') sc += 3.5;
                else if (an.trend === 'range') sc += 1.2;
                else sc -= 2;
                sc += Math.min(2, atrPct * 250);
                return { sym: r.symbol, dir: 'long', sc };
              })
              .sort((a, b) => b.sc - a.sc);
            for (const x of scanRanked) {
              if (!fallbackPool.includes(x.sym)) fallbackPool.push(x.sym);
            }
          }
          for (const sym of fallbackPool) {
            if (steered.length >= 4) break;
            if (have.has(sym)) continue;
            have.add(sym);
            steered.push({ instrument: sym, posture: 'watch', dir: 'long', stop_atr_mult: 1.2, target_rr: 1.6, note: 'Live opportunity scan (Rule 7)' });
          }
        }
        steered = steered.slice(0, 4);
        if (!steered.length || !ctx.market().bars1) return;

        const cacheMs = Math.max(1000, Math.min(8000, loopSec * 800));
        const instruments1m = (await Promise.all(steered.map(async (stItem) => {
          const [r1, r5] = await Promise.all([
            ctx.market().bars1(stItem.instrument, 45, cacheMs),
            ctx.market().bars5(stItem.instrument).catch(() => ({ ok: false })),
          ]);
          if (!r1.ok || !r1.bars.length) return null;
          const livePrice = r1.bars[r1.bars.length - 1].c;
          prices.set(stItem.instrument, livePrice);
          const instObj = instrument(stItem.instrument);
          const normal = (r5.ok && ctx.market().normalBaseline) ? ctx.market().normalBaseline(r5.bars, livePrice, instObj ? instObj.tick : 0.01) : null;
          const analytics = (r5.ok && ctx.market().chartAnalytics) ? ctx.market().chartAnalytics(r1.bars, r5.bars, livePrice, instObj ? instObj.tick : 0.01) : null;
          const graphVision = (r5.ok && ctx.market().graphVision) ? ctx.market().graphVision(r1.bars, r5.bars, livePrice, { tick: instObj ? instObj.tick : 0.01, steering: stItem }) : null;
          const scanRow = lastScan && Array.isArray(lastScan.instruments)
            ? lastScan.instruments.find((x) => x.symbol === stItem.instrument)
            : null;
          const atr15 = (analytics && analytics.atr_15m > 0)
            ? analytics.atr_15m
            : ((scanRow && Number.isFinite(scanRow.atr_15m) && scanRow.atr_15m > 0) ? scanRow.atr_15m : Number((livePrice * 0.004).toFixed(4)));
          return {
            symbol: stItem.instrument,
            canShort: Boolean(instObj && instObj.kind === 'stock'),
            livePrice,
            atr15,
            normal,
            analytics,
            graphVision,
            bars1m: r1.bars,
            steering: stItem,
          };
        }))).filter(Boolean);
        const peerNow = new Set([...getPeerSymbols(), ...(await getBrokerBusySymbols())]);
        const eligible1m = instruments1m.filter((x) => {
          const io = instrument(x.symbol);
          return io && io.kind === 'stock' && !peerNow.has(String(x.symbol || '').toUpperCase());
        });
        if (!eligible1m.length) return;

        const entryFn = ctx.jev().decideEntry || ctx.jev().executeEntry;
        const ex = await entryFn({
          playbook: activePlaybook,
          instruments1m: eligible1m,
          goal: stFresh.goal,
          maxLoss: stFresh.maxLoss,
          sessionPnl: stFresh.sessionPnl,
          aggression: pace.id,
        });
        if (!ex || !ex.ok || !on) return;

        const stallLoops = pace.stallWaitLoops || 12;
        const stallMs = (pace.stallWaitSec || 90) * 1000;

        if (ex.shouldBuy && ex.symbol) {
          const picked = instruments1m.find((x) => x.symbol === ex.symbol);
          const inst = instrument(ex.symbol);
          if (!picked || !inst) return;
          const dec = Math.max(2, Math.ceil(-Math.log10(inst.tick)));
          const fix = (v) => Number(v.toFixed(dec));
          const stopMult = Math.max(1.0, (picked.steering && picked.steering.stop_atr_mult) || 1.2);
          const targetRr = Math.max(pace.minRR, (picked.steering && picked.steering.target_rr) || 1.65);
          const dir = 'long';
          const entry = fix(picked.livePrice);
          const minStopPct = inst.kind === 'stock' ? 0.0018 : 0.0028;
          const defaultStopDist = Math.max(picked.atr15 * stopMult, entry * minStopPct);
          // Respect Desk Lead's support (for long) if within a logical 0.6x..1.8x stop band
          const leadSup = picked.steering && Number(picked.steering.support) > 0 ? Number(picked.steering.support) : null;
          const supDist = (dir === 'long' && leadSup && leadSup < entry) ? (entry - leadSup) : null;
          const stopDist = (supDist && supDist >= defaultStopDist * 0.6 && supDist <= defaultStopDist * 1.8) ? supDist : defaultStopDist;
          const stop = fix(dir === 'long' ? entry - stopDist : entry + stopDist);
          const defaultTarget = dir === 'long' ? entry + stopDist * targetRr : entry - stopDist * targetRr;
          const leadSell = picked.steering && Number(picked.steering.sell_zone) > 0 ? Number(picked.steering.sell_zone) : null;
          const target = fix((dir === 'long' && leadSell && leadSell >= entry + stopDist * pace.minRR) ? leadSell : defaultTarget);
          const rationale = `JEV ${dir.toUpperCase()} ${Math.round(ex.conviction * 100)}% (${ex.scored && ex.scored[0] ? ex.scored[0].sigTag : 'graph ok'})${picked.steering && picked.steering.note ? ` · ${picked.steering.note}` : ''}`;

          // Fetch REAL live account equity & cash buying power from trading-accounts.account() for Rule 1 & Rule 2 sizing
          let equity = 100000, buyingPower = 100000;
          try {
            const accts = ctx.accounts && ctx.accounts();
            const snap = accts && accts.account ? await accts.account(ctx.account || 'alpaca-paper') : null;
            if (snap && snap.ok && snap.account) {
              equity = Number(snap.account.equity) || equity;
              buyingPower = Number(snap.account.cash || snap.account.buyingPower || snap.account.equity) || equity;
            }
          } catch (e) {}

          // MASTER DETERMINISTIC 10 GOLDEN RULES GATE (cannot be bypassed!)
          const gate = risk.validateEntry({
            candidate: { symbol: inst.symbol, dir, entry, stop, target, rationale },
            state: ctx.state().view(),
            equity,
            buyingPower,
            openPositions: ctx.state().openObserved(),
            analytics: picked.analytics,
            bars1m: picked.bars1m,
            inst,
            now: clock(),
            aggression: pace.id,
            convictionMult: ex.sizeMultiplier || 1.0,
          });

          if (gate.ok) {
            consecutiveWaits = 0;
            flatSince = 0;
            blockCounts.clear();
            const label = `${loopSec}s Exec [${pace.id.toUpperCase()}]: ${ex.summary} (${ex.ms}ms)`;
            setAgentTel('jev', { state: 'done', activity: label, lastDurationS: Number((ex.ms / 1000).toFixed(2)) });
            const candData = {
              id: `jev_${inst.symbol.replace('/', '')}_${clock()}`,
              instrument: inst.symbol,
              dir,
              entry,
              stop,
              initialStop: stop,
              target,
              rr: gate.rr,
              qty: gate.sizing.qty,
              plannedRiskUsd: gate.sizing.riskUsd,
              range_ticks: Math.round(stopDist / inst.tickEq),
              reason: rationale,
              confidence: ex.conviction,
              closed_at: new Date(clock()).toISOString(),
              in_plan: true,
              direct: true,
            };
            const sc = d().post('SetupCandidate', { ...candData, gate }, []);
            ctx.state().take(sc.id, sc.id);
            if (ctx.state().recordTradeOpen) ctx.state().recordTradeOpen(clock());
            pushLog('trade', 'jev', `GOLDEN-RULE ${dir === 'short' ? 'SHORT' : 'BUY'} ${inst.symbol} @ ${entry} | Qty ${gate.sizing.qty} | Risk $${gate.sizing.riskUsd} (${(gate.sizing.riskPct * 100).toFixed(2)}%) | Stop ${stop} | Target ${target} (R:R ${gate.rr})`);
            if (activeCycle) {
              activeCycle.phase = 'live';
              activeCycle.tradeOpened = true;
            }
            update({ ...setups.openObserved(candData, clock()), initialStop: stop, qty: gate.sizing.qty, remainingQty: gate.sizing.qty, plannedRiskUsd: gate.sizing.riskUsd, candidate: sc.id, lots: 1, conviction: ex.conviction, mode, reason: rationale }, [sc.id]);
          } else {
            const cnt = (blockCounts.get(inst.symbol) || 0) + 1;
            blockCounts.set(inst.symbol, cnt);
            pushLog('info', 'jev', `Blocked ${inst.symbol} by Golden Rules (${cnt}/3): ${gate.reasons.join(' | ')}`);
            if (cnt >= 3) {
              markStalled([inst.symbol]);
              blockCounts.delete(inst.symbol);
              consecutiveWaits = 0;
              flatSince = nowMs;
              pushLog('info', 'jev', `${inst.symbol} blocked 3x — rotating watchlist to fresh tradeable symbols.`);
              const busyFresh = activeCycle && (activeCycle.phase === 'prep' || activeCycle.phase === 'plan') && (nowMs - activeCycle.startedAt < 35_000);
              if (!busyFresh) startCycle().catch(() => {});
            }
          }
        } else {
          // Do NOT count waits or trigger stall-rotation while Chart/Lead are already building a fresh cycle!
          const cycleBuilding = Boolean(activeCycle && (activeCycle.phase === 'prep' || activeCycle.phase === 'plan'));
          if (!cycleBuilding) {
            consecutiveWaits += 1;
            if (!flatSince) flatSince = nowMs;
          }
          const label = `${loopSec}s Exec [${pace.id.toUpperCase()} · ${consecutiveWaits}/${stallLoops}]: ${ex.summary} (${ex.ms}ms)`;
          setAgentTel('jev', { state: 'done', activity: label, lastDurationS: Number((ex.ms / 1000).toFixed(2)) });

          // Log cleanly without flooding identical WAIT spam every 5s
          const sig = (ex.scored || []).map((s) => `${s.symbol}:${Math.round(s.upProb * 10)}`).join('|');
          if (sig !== lastWaitSig || (nowMs - lastWaitLogAt) >= 20_000 || consecutiveWaits === 1) {
            lastWaitSig = sig;
            lastWaitLogAt = nowMs;
            pushLog('info', 'jev', label);
          }

          // Anti-WAIT-Spam Stall Rotation: only fire after the current playbook has genuinely waited without entry!
          if (!cycleBuilding && (consecutiveWaits >= stallLoops || (flatSince > 0 && (nowMs - flatSince) >= stallMs))) {
            const watched = instruments1m.map((x) => x.symbol);
            markStalled(watched);
            consecutiveWaits = 0;
            flatSince = nowMs;
            lastWaitSig = '';
            pushLog('handoff', 'jev', `Stall rotation (${watched.join(', ')} waited ${stallLoops} loops with no entry) → rotating to fresh opportunities & refreshing context.`);
            maybeCompact('wait-stall');
            startCycle().catch(() => {});
          }
        }
      }
    } catch (e) {
      pushLog('error', 'jev', `JEV loop error: ${String((e && e.message) || e).slice(0, 140)}`);
    } finally {
      pulsing = false;
    }
  }

  // --- Tick loop ---
  let ticking = false;
  async function tick() {
    if (!on || ticking) return;
    ticking = true;
    const t = clock();
    const b = berlin(t);
    try {
      if (day.key !== b.day) await newDay(b.day);

      // Step active cycle & self-heal any stalled phase so the loop runs continuously without stopping
      const openPosNow = ctx.state().openObserved();
      if (activeCycle) {
        if (activeCycle.phase === 'prep' && (prepDone(activeCycle) || t >= activeCycle.startedAt + PREP_WAIT_MS)) {
          triggerPlan(activeCycle);
        }
        if (activeCycle.phase === 'plan' && activeCycle.planId) {
          const planOrder = d().orders('lead').find((o) => o.trigger === activeCycle.planId);
          if (!planOrder && !activeCycle.reviewId) {
            const p = d().latest('SessionPlan', (e) => e.causes.includes(activeCycle.planId));
            if (!p || !p.data.trade_proposal) {
              activeCycle.phase = activePlaybook ? 'steering' : 'done';
              activeCycle.completedAt = t;
              if (p) pushLog('info', null, `Cycle #${cycleSeq} finished steering: ${String(p.data.notes || 'watching').slice(0, 120)}`);
              else pushLog('info', null, `Cycle #${cycleSeq} plan ended without shipping — retrying next loop.`);
            }
          }
        }
        if (activeCycle.phase === 'live' && !openPosNow.length) {
          activeCycle.phase = 'done';
          activeCycle.completedAt = t;
        }
        if (activeCycle.phase === 'review' && !openPosNow.length && t >= activeCycle.startedAt + 120000) {
          activeCycle.phase = activePlaybook ? 'steering' : 'done';
          activeCycle.completedAt = t;
        }
        if ((activeCycle.phase === 'done' || activeCycle.phase === 'steering') && (runMode === 'start' || runMode === 'automatic')) {
          if (!openPosNow.length) {
            const doneAge = activeCycle.completedAt ? (t - activeCycle.completedAt) : Infinity;
            const playbookAge = activePlaybook ? (t - activePlaybook.updatedAt) : Infinity;
            const needFresh = !activePlaybook
              ? doneAge >= 12000
              : activeCycle.phase === 'done'
                ? doneAge >= 15000
                : playbookAge >= 3.5 * MIN;
            if (needFresh) {
              await startCycle();
            }
          }
        }
      } else if (runMode === 'start' || runMode === 'automatic') {
        await startCycle();
      }

      // Monitor any open positions on live 5m bars
      await monitorOpenPositions(t);
      await paperSync();
      recordSessionPnl();
      if (checkLimits()) return;
      if (!activeCycle || activeCycle.phase === 'done') await night(b);
      d().sweep();
      pump();
    } catch (e) {
      pushLog('error', null, `Tick error: ${String((e && e.message) || e).slice(0, 180)}`);
      log('tick', e);
    } finally {
      ticking = false;
    }
  }

  async function monitorOpenPositions(t) {
    const openPos = ctx.state().openObserved();
    if (!openPos.length) return;
    const syms = [...new Set(openPos.map((p) => p.instrument))];
    for (const s of syms) {
      const r = await ctx.market().bars5(s);
      if (!r.ok || !r.bars.length) continue;
      const closed = chart.closedOnly(r.bars, 5, t);
      const latestBar = r.bars[r.bars.length - 1];
      if (latestBar) prices.set(s, latestBar.c);
      if (!closed.length) continue;
      const lastT = closed[closed.length - 1].t;
      if (lastBar.get(s) === lastT) continue;
      lastBar.set(s, lastT);
      const bar = closed[closed.length - 1];
      for (const pos of openPos.filter((p) => p.instrument === s)) {
        const next = setups.stepObserved(pos, bar, null);
        const atr5 = chart.atr(closed.slice(-200));
        const against = pos.dir === 'long' ? bar.o - bar.l : bar.h - bar.o;
        if (next.status === 'open' && atr5 && against >= RULEBOOK.alarmRangeAtr * atr5 && clock() - (lastAlarm.get(pos.id) || 0) > 15 * MIN) {
          lastAlarm.set(pos.id, clock());
          const alarmEv = d().post('Alarm', { kind: 'range_jump', position_id: pos.id, instrument: s, bar: { t: new Date(bar.t).toISOString(), o: bar.o, h: bar.h, l: bar.l, c: bar.c }, atr5: Number(atr5.toFixed(4)) });
          // Real-time JEV Exit Guard (~1.5s)
          if (ctx.jev && ctx.jev().isReady()) {
            setAgentTel('jev', { state: 'working', activity: `Exit guard on ${s}...` });
            ctx.jev().exitGuard({ position: pos, bar, livePrice: lastPrice(s) }).then((eg) => {
              if (!eg || !eg.ok || !on) return;
              const durS = Number((eg.ms / 1000).toFixed(1));
              setAgentTel('jev', { state: 'done', activity: `Exit guard: ${eg.action} (${Math.round(eg.reversalRisk * 100)}% risk, ${durS}s)`, lastDurationS: durS });
              pushLog('handoff', 'jev', `Exit guard (${s}, ${durS}s): ${eg.action.toUpperCase()} (${Math.round(eg.reversalRisk * 100)}% reversal risk)`);
              const livePos = ctx.state().openObserved().find((p) => p.id === pos.id);
              if (!livePos) return;
              if (eg.action === 'close') {
                const px = lastPrice(livePos.instrument) ?? livePos.stop;
                update({ ...livePos, status: 'closed', exit: px, exit_reason: `JEV Exit Guard (${Math.round(eg.reversalRisk * 100)}% risk)`, closed_at: new Date(clock()).toISOString() }, [alarmEv.id]);
              } else if (eg.action === 'tighten') {
                tighten(livePos, clock(), `JEV Exit Guard (${Math.round(eg.reversalRisk * 100)}% risk)`, [alarmEv.id]);
              }
            }).catch(() => {});
          }
        }
        if (next.status !== pos.status || next.stop !== pos.stop) update(next);
      }
    }
  }

  const storedTrade = (id) => (ctx.state().observedById ? ctx.state().observedById(id) : (ctx.state().view().observed.find((p) => p.id === id) || null));

  function update(pos, causes) {
    const prev = storedTrade(pos.id);
    // A closed trade is final. Callers build `pos` from a copy taken before an await (the JEV pulse, the exit guard,
    // paper sync), so a second close or a late stop move would overwrite the first close and its broker record.
    if (prev && prev.status === 'closed') return;
    if (prev) {
      // The stored broker record is the only truth about Alpaca: saveBroker() writes it, update() never does.
      if (prev.broker) pos = { ...pos, broker: prev.broker };
      for (const k of ['fillSynced', 'filled_at', 'exitFillSynced', 'actualClosePnl', 'estimatedClosePnl', 'closedUnits']) {
        if (prev[k] !== undefined && pos[k] === undefined) pos = { ...pos, [k]: prev[k] };
      }
      // The entry fill moved entry/stop/target after this copy was taken: keep the synced levels.
      if (prev.fillSynced && !pos.fillSynced) {
        pos = { ...pos, entry: prev.entry, target: prev.target, stop0: prev.stop0, filled_at: prev.filled_at, fillSynced: true, stop: prev.stop };
      }
      // Stops only ever tighten (Rule 3): a stale copy must not move a tightened stop back.
      if (pos.status === 'open' && Number.isFinite(Number(prev.stop)) && Number.isFinite(Number(pos.stop))) {
        const looser = pos.dir === 'short' ? pos.stop > prev.stop : pos.stop < prev.stop;
        if (looser) pos = { ...pos, stop: prev.stop };
        // Nothing left to change: no TradeUpdate, no broker call.
        if (prev.status === 'open' && pos.stop === prev.stop && pos.target === prev.target) return;
      }
    }
    ctx.state().observe(pos);
    const resR = pos.status === 'closed' ? setups.resultR(pos) : null;
    if (pos.status === 'closed' && (!prev || prev.status === 'open')) {
      const inst = instrument(pos.instrument);
      const brokerSkipped = pos.mode === 'paper' && pos.broker && pos.broker.skipped === true;
      const brokerUnfilled = pos.mode === 'paper' && pos.broker && (brokerSkipped || !(Number(pos.broker.filled_qty) > 0));
      const brokerExited = (!brokerUnfilled && pos.mode === 'paper' && pos.broker) ? paper.actualExitOf(pos.broker) : null;
      const units = brokerUnfilled ? 0 : (
        brokerExited ? brokerExited.qty : (
          (pos.broker && Number(pos.broker.remaining) > 0)
            ? Number(pos.broker.remaining)
            : (pos.broker && Number(pos.broker.filled_qty) > 0)
              ? Number(pos.broker.filled_qty)
              : (Number.isFinite(Number(pos.remainingQty)) ? Number(pos.remainingQty) : ((pos.lots || 1) * (inst ? inst.perLot : 1)))
        )
      );
      const entryPx = (pos.mode === 'paper' && pos.broker && Number(pos.broker.fill) > 0) ? Number(pos.broker.fill) : pos.entry;
      const exitPx = brokerExited ? brokerExited.price : pos.exit;
      const dollarPnl = units > 0 ? Math.round(((pos.dir === 'long' ? (exitPx - entryPx) : (entryPx - exitPx)) * units) * 100) / 100 : 0;
      pos = {
        ...pos,
        exit: exitPx,
        estimatedClosePnl: dollarPnl,
        closedUnits: units,
        ...(brokerUnfilled ? { actualClosePnl: 0, exitFillSynced: true } : {}),
        ...(brokerExited ? { actualClosePnl: dollarPnl, exitFillSynced: brokerExited.terminal === true } : {}),
      };
      ctx.state().observe(pos);
      if (ctx.state().reconcileSessionPnl) ctx.state().reconcileSessionPnl();
      else if (Number.isFinite(dollarPnl) && dollarPnl !== 0) ctx.state().addSessionPnl(dollarPnl);
      const pace = risk.paceOf(ctx.state().view().aggression || 'medium');
      if (ctx.state().recordTradeOutcome && !brokerUnfilled) {
        ctx.state().recordTradeOutcome(dollarPnl, { postCloseCooldownMs: pace.postCloseCooldownMs, consecutiveLossPauseMs: pace.consecutiveLossPauseMs });
      }
      if (!brokerUnfilled) {
        appendJournal(risk.formatJournalRecord({ position: pos, exitPrice: pos.exit, exitReason: pos.exit_reason, now: clock() }));
        tradesSinceCompact += 1;
        consecutiveWaits = 0;
        flatSince = clock();
        if (tradesSinceCompact >= COMPACT_EVERY_TRADES) {
          compactContext(`after-${tradesSinceCompact}-trades`);
        }
      }
      recordSessionPnl('sell', pos.instrument);
      pushLog('trade', null, `Closed ${pos.instrument} ${pos.dir.toUpperCase()} @ ${pos.exit} (${pos.exit_reason || 'closed'}, ${resR != null ? resR + 'R' : ''})`);
      if (activeCycle && activeCycle.phase === 'live') {
        activeCycle.phase = 'done';
        activeCycle.completedAt = clock();
        d().post('WindowEnd', { window: activeCycle.id, day: day.key });
      }
    } else if (!prev && pos.status === 'open') {
      recordSessionPnl('buy', pos.instrument);
      pushLog('trade', null, `Opened ${pos.instrument} ${pos.dir.toUpperCase()} @ ${pos.entry} | Stop ${pos.stop} | Target ${pos.target}`);
    }
    const payload = {
      position_id: pos.id,
      candidate: pos.candidate,
      instrument: pos.instrument,
      dir: pos.dir,
      status: pos.status,
      entry: pos.entry,
      stop: pos.stop,
      target: pos.target,
      ...(pos.reason ? { reason: pos.reason } : {}),
      ...(pos.status === 'closed' ? { exit: pos.exit, exit_reason: pos.exit_reason, result_r: resR } : {}),
      mode: pos.mode || mode,
    };
    d().post('TradeUpdate', payload, causes || []);
    try {
      const md = renderArtifactMd('TradeUpdate', 'Execution Engine', payload);
      ctx.handoffs().write({ filename: md.filename, title: md.title, agent: 'desk', agentName: 'Execution Engine', to: md.to, kind: 'TradeUpdate', content: md.content });
    } catch (e) {}
    mirror(prev, pos);
  }

  // --- Paper mode broker mirroring ---
  function mirror(prev, pos) {
    if (pos.mode !== 'paper' || !ctx.broker) return null;
    const go = async () => {
      const stored = storedTrade(pos.id) || pos;
      const b = ctx.broker();
      let rec = stored.broker || null;
      if (!rec && !prev && pos.status === 'open') rec = await b.open(pos, { lots: pos.lots || 1, qty: pos.qty || undefined, useRiskSizing: !(pos.qty > 0) && Boolean(pos.direct), aggression: ctx.state().view().aggression || 'medium', convictionMult: pos.conviction || 1.0 });
      else if (rec && !rec.skipped && pos.status === 'open' && prev && pos.stop !== prev.stop) rec = await b.moveStop(rec, pos.stop);
      else if (rec && !rec.skipped && pos.status === 'closed' && (!prev || prev.status === 'open')) rec = await b.flatten(rec, { fast: Boolean(pos._fastClose) });
      else return;
      saveBroker(pos.id, rec);
    };
    const p = (chains.get(pos.id) || Promise.resolve()).then(go).catch((e) => {
      pushLog('error', null, `Alpaca paper error: ${String((e && e.message) || e).slice(0, 160)}`);
      log('paper', e);
    });
    chains.set(pos.id, p);
    return p;
  }

  function saveBroker(id, rec) {
    const cur = storedTrade(id);
    if (!cur) return;
    const before = cur.broker ? paper.summary(cur.broker) : null;
    const nowSum = paper.summary(rec);
    let updated = { ...cur, broker: rec };
    // Sync entry/stop/target to the actual Alpaca fill price with FULL precision (never truncate 0.0590439 -> 0.059!).
    if (rec && Number.isFinite(rec.fill) && rec.fill > 0 && cur.status === 'open' && !cur.fillSynced) {
      const delta = rec.fill - cur.entry;
      const dec = rec.fill < 1 ? 6 : rec.fill < 100 ? 4 : 2;
      const fix = (v) => Number(Number(v).toFixed(dec));
      updated = {
        ...updated,
        entry: fix(rec.fill),
        filled_at: rec.filled_at || new Date(clock()).toISOString(),
        stop: fix(cur.stop + delta),
        stop0: fix((cur.stop0 || cur.stop) + delta),
        // 1R for the trailing stop is entry - initialStop: shift it with the fill too, or R is off by the slippage.
        ...(Number.isFinite(Number(cur.initialStop)) ? { initialStop: fix(Number(cur.initialStop) + delta) } : {}),
        target: fix(cur.target + delta),
        fillSynced: true,
      };
      prices.set(cur.instrument, rec.fill);
      // The bracket's legs still sit at the planned levels: queue a move after the broker work now running for this trade.
      const b = ctx.broker && ctx.broker();
      if (cur.mode === 'paper' && rec.kind === 'bracket' && Math.abs(delta) >= 0.005 && b && typeof b.moveLegs === 'function') {
        const job = (chains.get(id) || Promise.resolve()).then(async () => {
          const fresh = storedTrade(id);
          if (!fresh || fresh.status !== 'open' || !fresh.broker || fresh.broker.skipped) return;
          saveBroker(id, await b.moveLegs(fresh.broker, { stop: fresh.stop, target: fresh.target }));
        }).catch((e) => pushLog('error', null, `Alpaca paper error: ${String((e && e.message) || e).slice(0, 160)}`));
        chains.set(id, job);
      }
    }
    // Reconcile closed trade P&L with the REAL Alpaca exit fill (market exit OR bracket stop/target leg OR partials).
    // Only marks exitFillSynced = true once the broker exit is terminal & flat so partial fills keep reconciling!
    const exited = rec && !rec.skipped ? paper.actualExitOf(rec) : null;
    if (exited && exited.qty > 0 && exited.price > 0 && updated.status === 'closed') {
      const entryPx = (Number.isFinite(rec.fill) && rec.fill > 0) ? rec.fill : updated.entry;
      const actualPnl = Math.round(((updated.dir === 'long' ? (exited.price - entryPx) : (entryPx - exited.price)) * exited.qty) * 100) / 100;
      const changedExit = updated.actualClosePnl !== actualPnl || updated.exit !== exited.price || updated.closedUnits !== exited.qty || updated.exitFillSynced !== (exited.terminal === true);
      if (changedExit) {
        updated = {
          ...updated,
          exit: exited.price,
          closedUnits: exited.qty,
          actualClosePnl: actualPnl,
          exitFillSynced: exited.terminal === true,
        };
        ctx.state().observe(updated);
        if (ctx.state().reconcileSessionPnl) ctx.state().reconcileSessionPnl();
        recordSessionPnl('sell', cur.instrument);
      }
    }
    ctx.state().observe(updated);
    if (before !== nowSum) {
      d().post('BrokerUpdate', {
        position_id: id,
        instrument: cur.instrument,
        dir: cur.dir,
        summary: nowSum.slice(0, 400),
        skipped: !!rec.skipped,
        qty: rec.qty || 0,
        entry_fill: rec.fill ?? null,
        remaining: rec.remaining ?? null,
        flat: !!rec.flat,
        mode: 'paper',
        account: 'Alpaca paper (no real money)',
      });
      if (rec.skipped) {
        pushLog('error', null, `Broker skipped ${cur.instrument}: ${rec.why || nowSum}`);
        // Never leave a phantom open trade when Alpaca rejected/skipped the order in paper mode — release the desk & rotate past the conflicting symbol!
        if (updated.mode === 'paper' && updated.status === 'open') {
          const nowIso = new Date(clock()).toISOString();
          updated = { ...updated, status: 'closed', exit: updated.entry, closedUnits: 0, actualClosePnl: 0, estimatedClosePnl: 0, exit_reason: `broker skipped (${rec.why || 'refused'})`.slice(0, 120), closed_at: nowIso, exitFillSynced: true };
          ctx.state().observe(updated);
          if (ctx.state().reconcileSessionPnl) ctx.state().reconcileSessionPnl();
          if (ctx.state().uncountTrade) ctx.state().uncountTrade();
          markStalled([cur.instrument], rec.conflict ? 15 * MIN : 5 * MIN);
          brokerPosCache.at = 0; // force fresh Alpaca position check on next loop
          if (activeCycle && activeCycle.phase === 'live') {
            activeCycle.phase = activePlaybook ? 'steering' : 'done';
            activeCycle.completedAt = clock();
          }
        }
      } else if (rec.sync_error) {
        if (!/rate limit/i.test(String(rec.sync_error))) pushLog('error', null, `Broker sync ${cur.instrument}: ${rec.sync_error}`);
      } else if (!(cur.broker && cur.broker.sync_error && nowSum === before.replace(/; [^;]*rate limit[^;]*/i, ''))) {
        pushLog('trade', null, `Alpaca paper: ${nowSum}`);
      }
    }
  }

  let syncing = false;
  async function paperSync() {
    if (syncing || !ctx.broker) return;
    syncing = true;
    try {
      const nowMs = clock();
      for (const pos of ctx.state().view().observed) {
        const rec = pos.broker;
        if (!rec || rec.skipped) continue;
        // NEVER re-sync old settled closed positions (prevents Alpaca HTTP 429 rate-limit floods & command-bar spam!).
        // Keep syncing open positions, OR closed positions still waiting on a non-terminal / partially_filled exit (< 10 min old).
        if (pos.status === 'closed') {
          const closedMs = pos.closed_at ? Date.parse(pos.closed_at) : 0;
          const exitedNow = paper.actualExitOf(rec);
          const settled = Boolean(pos.exitFillSynced && rec.flat && (!exitedNow || exitedNow.terminal));
          const noWorkingExit = !rec.exit && !paper.working(rec);
          if (settled || rec.exit_error || (noWorkingExit && rec.flat) || (closedMs > 0 && nowMs - closedMs > 600_000)) {
            continue;
          }
        }
        // Sync inside the trade's broker chain, from the record as stored when its turn comes: a flatten or a stop
        // move that finished meanwhile must not be overwritten by a sync of the older record.
        const job = (chains.get(pos.id) || Promise.resolve()).then(async () => {
          const fresh = storedTrade(pos.id);
          const r = fresh && fresh.broker;
          if (!r || r.skipped) return null;
          const n = await ctx.broker().sync(r);
          saveBroker(pos.id, n);
          return n;
        });
        chains.set(pos.id, job.catch(() => {}));
        const next = await job;
        if (!next) continue;
        const nowPos = storedTrade(pos.id);
        // If a crypto LIMIT buy hasn't filled within 60s, cancel it cleanly ($0 loss) and refund trade count!
        if (nowPos && nowPos.status === 'open' && next && next.kind === 'simple' && !next.filled_qty && !['filled', 'canceled', 'expired', 'rejected'].includes(next.status)) {
          const ageMs = clock() - Date.parse(nowPos.opened_at || 0);
          if (Number.isFinite(ageMs) && ageMs >= 60000) {
            pushLog('info', 'jev', `Limit buy on ${nowPos.instrument} @ ${nowPos.entry} did not fill in 60s — cancelling cleanly ($0 loss).`);
            if (ctx.state().uncountTrade) ctx.state().uncountTrade();
            update({ ...nowPos, status: 'closed', exit: nowPos.entry, exit_reason: 'limit buy unfilled (60s)', closed_at: new Date(clock()).toISOString() });
            continue;
          }
        }
        const out = paper.brokerExit(next);
        if (out && nowPos && nowPos.status === 'open') {
          update({ ...nowPos, status: 'closed', exit: out.price, exit_reason: out.reason, closed_at: new Date(clock()).toISOString() });
        }
      }
    } catch (e) {
      pushLog('error', null, `Paper sync error: ${String((e && e.message) || e).slice(0, 160)}`);
    } finally {
      syncing = false;
    }
  }

  async function night(b) {
    if (day.reviewed || b.hhmm < RULEBOOK.reviewAt) return;
    day.reviewed = true;
    try {
      const seen = new Set();
      const lg = (ctx.readLog(35) || []).concat(d().events()).filter((e) => {
        const k = `${e.id}|${e.ts}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      const periods = ['day', ...(b.dow === 5 ? ['week'] : []), ...(evaluation.lastWeekdayOfMonth(b.day) ? ['month'] : [])];
      for (const period of periods) {
        const { from, to } = evaluation.periodRange(b.day, period);
        if (lg.some((e) => e.type === 'PeriodEnd' && e.data.period === period && e.data.to === to)) continue;
        const numbers = await evaluation.evaluate({ log: lg, period, from, to, market: ctx.market(), instruments: INSTRUMENT_IDS });
        d().post('PeriodEnd', numbers);
      }
    } catch (e) {}
  }

  async function pollNews() {
    if (!on) return;
    const t = clock();
    if (flags >= MAX_FLAGS) { newsSince = t; return; }
    try {
      const r = await ctx.market().news({ symbols: day.instruments.map((s) => s.replace('/', '')), start: newsSince || t - 10 * MIN, limit: 15 });
      newsSince = t;
      if (!r || !r.ok) return;
      for (const n of r.news.slice().reverse()) {
        if (flags >= MAX_FLAGS) break;
        if (!FLAG_WORDS.test(n.headline)) continue;
        if (d().latest('HeadlineFlagged', (e) => e.data.headline_id === n.id)) continue;
        flags++;
        const esc = (x) => String(x).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
        const hlEv = d().post('HeadlineFlagged', { headline_id: n.id, headline: `<headline source="${esc(n.source)}" time="${new Date(n.time).toISOString().slice(0, 16)}Z">${esc(n.headline)}</headline>`, symbols: n.symbols.slice(0, 6), matched: (FLAG_WORDS.exec(n.headline) || [''])[0] });
        if (ctx.jev && ctx.jev().isReady()) {
          const touched = (p) => !n.symbols.length || n.symbols.includes(String(p.instrument).replace('/', ''));
          const exposed = ctx.state().openObserved().filter(touched).map((p) => ({ instrument: p.instrument, dir: p.dir, entry: p.entry, stop: p.stop, target: p.target }));
          ctx.jev().headlineGuard({ headline: n.headline, openPosition: exposed.length ? exposed : null }).then((hg) => {
            if (!hg || !hg.ok || !on) return;
            // The guard answers ignore / blackout / close_now. close_now = blackout + alarm + tighten every exposed trade.
            if (hg.action === 'blackout' || hg.action === 'close_now') {
              ctx.state().addBlackout({ from: new Date(clock()).toISOString(), to: new Date(clock() + 15 * MIN).toISOString(), reason: `JEV Headline blackout: ${n.headline.slice(0, 90)}` }, 'jev');
              pushLog('handoff', 'jev', `Headline blackout (${hg.ms}ms): ${n.headline.slice(0, 100)}`);
            }
            if (hg.action === 'close_now') {
              ctx.state().alarm({ kind: 'news', reason: `JEV Headline alarm: ${n.headline.slice(0, 100)}`, event: hlEv.id });
              for (const p of ctx.state().openObserved().filter(touched)) tighten(p, clock(), `JEV headline shock: ${n.headline.slice(0, 60)}`, [hlEv.id]);
              pushLog('handoff', 'jev', `Headline shock (${hg.ms}ms): ${n.headline.slice(0, 100)}`);
            }
          }).catch(() => {});
        }
      }
    } catch (e) {
      pushLog('error', 'news', `News poll failed: ${String((e && e.message) || e).slice(0, 140)}`);
    }
  }

  // --- Reacting to shipped artifacts ---
  function onEvent(e) {
    if (!on) return;
    const t = clock();
    if (e.type === 'JobExpired') {
      pushLog('error', e.data.agent, `${e.data.job} timed out (expired)`);
      setAgentTel(e.data.agent, { state: 'error', activity: `Timed out on ${e.data.job}`, error: `Job ${e.data.job} expired` });
      return;
    }
    if (e.author.role === 'code') return;

    if (e.type === 'NewsBrief' || e.type === 'ChartAnalysis') {
      pushLog('handoff', e.author.role, `Shipped ${e.type}${e.data.instrument ? ` (${e.data.instrument})` : ''}`);
      // A brief's extra blackouts (this used to sit in a later `else if (NewsBrief)` this branch made unreachable).
      if (e.type === 'NewsBrief') {
        for (const bl of e.data.extra_blackouts || []) {
          const f = timeArg(bl.from, t), to = timeArg(bl.to, t);
          if (Number.isFinite(f) && Number.isFinite(to) && to > f) ctx.state().addBlackout({ from: new Date(f).toISOString(), to: new Date(to).toISOString(), reason: bl.reason }, 'news');
        }
      }
      if (activeCycle && activeCycle.phase === 'prep' && prepDone(activeCycle)) {
        setTimeout(() => triggerPlan(activeCycle), 50);
      }
    }

    if (e.type === 'SessionPlan') {
      // Build or update the live Steering Playbook for JEV's 10s ~200ms execution loop!
      const rawSteering = Array.isArray(e.data.steering) && e.data.steering.length
        ? e.data.steering
        : (e.data.instruments || day.instruments.slice(0, 2)).map((sym) => ({
            instrument: sym,
            posture: 'active',
            dir: 'long',
            stop_atr_mult: 1.15,
            target_rr: 1.7,
            note: String(e.data.notes || '').slice(0, 160),
          }));
      activePlaybook = {
        updatedAt: t,
        notes: String(e.data.notes || ''),
        instruments: (e.data.instruments || []).slice(),
        steering: rawSteering,
      };
      // Fresh Steering Playbook arrived: reset stall counters so JEV gives the new watchset a full window!
      consecutiveWaits = 0;
      flatSince = t;
      lastWaitSig = '';
      const activeNames = rawSteering.filter((s) => s.posture !== 'avoid').map((s) => `${s.instrument}(${s.posture})`).join(', ');
      pushLog('handoff', 'lead', `Steering Playbook live → JEV watching: ${activeNames || 'none'}`);

      const tp = e.data.trade_proposal;
      if (tp && activeCycle && activeCycle.phase === 'plan') {
        const inst = instrument(tp.instrument);
        if (!inst) {
          pushLog('error', 'lead', `Trade proposal has unknown instrument "${tp.instrument}"`);
          activeCycle.phase = 'steering';
          activeCycle.completedAt = t;
          return;
        }
        const livePx = lastPrice(inst.symbol) || tp.entry;
        const risk = Math.abs(livePx - tp.stop);
        const reward = Math.abs(tp.target - livePx);
        const rr = risk > 0 ? Number((reward / risk).toFixed(2)) : 0;
        const candData = {
          id: `cand_${inst.symbol.replace('/', '')}_${t}`,
          instrument: inst.symbol,
          dir: tp.dir,
          entry: livePx,
          stop: tp.stop,
          target: tp.target,
          rr,
          range_ticks: Math.round(risk / inst.tickEq),
          reason: tp.reason,
          confidence: tp.confidence ?? 0.7,
          closed_at: new Date(t).toISOString(),
          in_plan: true,
          direct: true,
        };
        const gate = setups.riskCheck({ cand: candData, state: ctx.state().view(), now: t, inst, direct: true });
        if (gate.verdict === 'PASS') {
          activeCycle.phase = 'review';
          const respondBy = new Date(t + 55000).toISOString();
          const sc = d().post('SetupCandidate', { ...candData, gate, respond_by: respondBy }, [e.id]);
          activeCycle.reviewId = sc.id;
          ctx.state().setup({ id: sc.id, instrument: inst.symbol, dir: tp.dir, status: 'review' });
          pushLog('info', null, `Trade proposal passed risk pre-check (R:R ${rr}). Running JEV Signal Gate.`);
          runJevSignalGate(sc, e, inst, gate);
        } else {
          d().post('SetupBlocked', { ...candData, gate, why: `risk pre-check: ${gate.reasons.join('; ')}` }, [e.id]);
          activeCycle.phase = 'steering';
          activeCycle.completedAt = t;
          setTimeout(jevPulse, 50);
        }
      } else if (activeCycle && (activeCycle.phase === 'plan' || activeCycle.phase === 'prep')) {
        activeCycle.phase = 'steering';
        activeCycle.completedAt = t;
        // Immediately fire JEV's ~200ms live 1m execution check under the fresh Steering Playbook!
        setTimeout(jevPulse, 50);
      }
    } else if (e.type === 'SignalReview') {
      const cand = d().find(e.data.candidate_id) || d().latest('SetupCandidate', (x) => x.data.id === e.data.candidate_id);
      if (!cand) return;
      pushLog('handoff', 'reviewer', `Signal Review: ${String(e.data.verdict).toUpperCase()} — ${String(e.data.why || '').slice(0, 120)}`);
      if (e.data.verdict !== 'take') {
        ctx.state().setupStatus(cand.id, 'skipped', { why: e.data.why });
        if (activeCycle && activeCycle.phase === 'review') {
          activeCycle.phase = 'done';
          activeCycle.completedAt = t;
        }
        return;
      }
      const gate = setups.riskCheck({ cand: cand.data, state: ctx.state().view(), now: t, inst: instrument(cand.data.instrument), direct: !!cand.data.direct });
      d().post('GateResult', {
        candidate: cand.id,
        verdict: gate.verdict,
        reasons: gate.reasons,
        rr: gate.rr,
        lots: gate.lots,
        mode,
        note: mode === 'paper' ? 'Paper mode: executing on Alpaca paper account.' : 'Observe mode: simulated trade.',
      }, [e.id]);
      ctx.state().setupStatus(cand.id, gate.verdict === 'PASS' ? 'taken' : 'blocked by gate', { reasons: gate.reasons });
      if (gate.verdict === 'PASS') {
        ctx.state().take(cand.id, e.id);
        const pos = {
          ...setups.openObserved(cand.data, t),
          candidate: cand.id,
          lots: gate.lots || 1,
          mode,
          reason: cand.data.reason || e.data.why || '',
        };
        if (activeCycle) {
          activeCycle.phase = 'live';
          activeCycle.tradeOpened = true;
        }
        update(pos, [e.id]);
      } else {
        pushLog('error', 'reviewer', `Final gate blocked take: ${gate.reasons.join('; ')}`);
        if (activeCycle) {
          activeCycle.phase = 'done';
          activeCycle.completedAt = t;
        }
      }
    } else if (e.type === 'ExitRequest') {
      const pos = ctx.state().openObserved().find((p) => p.id === e.data.position_id);
      if (!pos || e.data.action === 'hold') return;
      if (e.data.action === 'close') {
        const px = lastPrice(pos.instrument) ?? pos.stop;
        update({ ...pos, status: 'closed', exit: px, exit_reason: 'Desk Lead close', closed_at: new Date(t).toISOString() }, [e.id]);
      } else tighten(pos, t, 'Desk Lead tighten', [e.id]);
    } else if (e.type === 'NewsFlag') {
      if (e.data.action === 'blackout') ctx.state().addBlackout({ from: new Date(t).toISOString(), to: new Date(t + 15 * MIN).toISOString(), reason: `News Analyst: ${e.data.reason}`.slice(0, 160) }, 'news');
      if (e.data.action === 'alarm') {
        ctx.state().alarm({ kind: 'news', reason: e.data.reason.slice(0, 160), event: e.id });
        for (const pos of ctx.state().openObserved()) d().post('Alarm', { kind: 'news', position_id: pos.id, instrument: pos.instrument, reason: e.data.reason.slice(0, 200) }, [e.id]);
      }
    }
  }

  // --- Stage 4: JEV Calibrated Signal Gate & Conviction Sizer (~1.5s) ---
  async function runJevSignalGate(sc, planEv, inst, preGate) {
    const st = ctx.state().view();
    const scanRow = lastScan && Array.isArray(lastScan.instruments)
      ? lastScan.instruments.find((x) => x.symbol === inst.symbol)
      : null;
    const chartEv = d().latest('ChartAnalysis', (x) => x.data && x.data.instrument === inst.symbol);
    const newsRisk = (lastTriage && lastTriage.newsRisk) || 'low';

    let verdict = 'take';
    let conviction = 0.7;
    let sizeMultiplier = 1.0;
    let why = 'Passed deterministic risk gate (JEV not connected).';

    if (ctx.jev && ctx.jev().isReady()) {
      setAgentTel('jev', { state: 'working', activity: `Scoring ${inst.symbol} ${sc.data.dir.toUpperCase()}...`, startedAt: clock(), error: null });
      const g = await ctx.jev().gate({
        proposal: sc.data,
        scanRow,
        chartAnalysis: chartEv ? chartEv.data : null,
        newsRisk,
        goal: st.goal,
        maxLoss: st.maxLoss,
        sessionPnl: st.sessionPnl,
        rr: sc.data.rr,
      });
      if (g && g.ok) {
        verdict = g.verdict;
        conviction = g.conviction;
        sizeMultiplier = g.sizeMultiplier;
        why = g.summary;
        const durS = Number((g.ms / 1000).toFixed(1));
        setAgentTel('jev', { state: 'done', activity: `${g.summary} (${durS}s)`, lastDurationS: durS, error: null });
        pushLog('handoff', 'jev', `Signal Gate (${durS}s): ${g.summary}`);
        try {
          ctx.handoffs().write({ filename: '04-jev-gate.md', title: `JEV Gate · ${verdict.toUpperCase()} (${Math.round(conviction * 100)}%)`, agent: 'jev', agentName: 'JEV Decision Engine', to: 'Execution Engine', kind: 'JevGate', content: g.md });
        } catch (e) {}
      } else {
        const msg = (g && g.error) || 'JEV gate failed';
        setAgentTel('jev', { state: 'error', activity: `Gate error: ${msg}`, error: msg });
        pushLog('error', 'jev', `Signal Gate failed: ${msg} — skipping safely.`);
        verdict = 'skip';
        why = `JEV gate error: ${msg}`;
      }
    }

    if (!on) return;
    if (verdict !== 'take') {
      ctx.state().setupStatus(sc.id, 'skipped', { why });
      if (activeCycle && activeCycle.phase === 'review') {
        activeCycle.phase = activePlaybook ? 'steering' : 'done';
        activeCycle.completedAt = clock();
        // Do NOT immediately bypass a Signal Gate skip by firing jevPulse 50ms later; wait for the normal 10s pulse.
      }
      return;
    }

    const finalGate = setups.riskCheck({ cand: sc.data, state: ctx.state().view(), now: clock(), inst, direct: true });
    const scaledLots = Math.max(1, Math.min(4, Math.round((finalGate.lots || preGate.lots || 1) * sizeMultiplier)));
    d().post('GateResult', {
      candidate: sc.id,
      verdict: finalGate.verdict,
      reasons: finalGate.reasons,
      rr: finalGate.rr,
      lots: scaledLots,
      conviction,
      size_multiplier: sizeMultiplier,
      mode,
      note: mode === 'paper' ? `Paper mode: executing (${sizeMultiplier}x JEV conviction size) on Alpaca paper.` : 'Observe mode: simulated trade.',
    }, [sc.id]);
    ctx.state().setupStatus(sc.id, finalGate.verdict === 'PASS' ? 'taken' : 'blocked by gate', { reasons: finalGate.reasons, conviction });
    if (finalGate.verdict === 'PASS') {
      ctx.state().take(sc.id, sc.id);
      const pos = {
        ...setups.openObserved(sc.data, clock()),
        candidate: sc.id,
        lots: scaledLots,
        conviction,
        mode,
        reason: `${sc.data.reason || ''} [JEV ${Math.round(conviction * 100)}%, ${sizeMultiplier}x]`.trim(),
      };
      if (activeCycle) {
        activeCycle.phase = 'live';
        activeCycle.tradeOpened = true;
      }
      update(pos, [sc.id]);
    } else {
      pushLog('error', 'jev', `Final gate blocked take: ${finalGate.reasons.join('; ')}`);
      if (activeCycle) {
        activeCycle.phase = 'done';
        activeCycle.completedAt = clock();
      }
    }
  }

  function tighten(pos, t, why, causes) {
    const px = lastPrice(pos.instrument);
    const be = pos.entry;
    const half = pos.dir === 'long' ? pos.stop + (pos.entry - pos.stop) / 2 : pos.stop - (pos.stop - pos.entry) / 2;
    const inProfit = px !== null && (pos.dir === 'long' ? px > be : px < be);
    const to = inProfit ? be : half;
    if (pos.dir === 'long' ? to > pos.stop : to < pos.stop) {
      update({ ...pos, stop: to, moves: [...pos.moves, { t: new Date(t).toISOString(), stop: to, why }] }, causes);
    }
  }

  // --- Agent turn orchestration ---
  function onOrder(o) {
    if (!on || o.status !== 'open' || runs.has(o.id) || queue.includes(o.id)) return;
    queue.push(o.id);
    setTimeout(pump, 0);
  }
  function pump() {
    while (runs.size < MAX_TURNS && queue.length) {
      const id = queue.shift();
      const o = d().order(id);
      if (!o || o.status !== 'open') continue;
      runOrder(o);
    }
  }

  async function extras(a, o, caller) {
    const trig = d().find(o.trigger);
    const call = (name, args) => harness.call(a.id, name, args, null, { caller });
    const block = (title, x) => `\n\n${title}:\n${JSON.stringify(x)}`;
    const st = ctx.state().view();
    let out = `\n\nGoal Context (Epoch #${contextEpoch}): Profit Goal = +$${st.goal} | Max Loss = -$${st.maxLoss} | Session P&L = $${Number(st.sessionPnl || 0).toFixed(2)} | Mode = ${st.mode} | Open Positions = ${ctx.state().openObserved().length}`;
    if (sessionMemory) {
      out += `\nSession Memory: ${sessionMemory}`;
    }
    if (lastTriage) {
      out += `\nJEV Triage: news_risk=${lastTriage.newsRisk}, regime=${lastTriage.marketRegime}, tradeable=${Math.round(lastTriage.tradeableProb * 100)}%, selected=[${lastTriage.selectedInstruments.join(', ')}]`;
    }
    try {
      if (a.id === 'chart' && trig && trig.data.instrument) {
        const s = trig.data.instrument;
        // the bars for the graph vision load while the brief is made, not after it
        const wantsVision = Boolean(ctx.market && ctx.market().graphVision && ctx.market().bars1 && ctx.market().bars5);
        const barsP = wantsVision ? Promise.all([ctx.market().bars1(s, 60, 8000).catch(() => ({ ok: false })), ctx.market().bars5(s).catch(() => ({ ok: false }))]) : null;
        const brief = await call('chart_brief', { instrument: s, variant: 'prep' });
        // Keep brief compact for fast inference
        if (brief && brief.ok) {
          const compact = {
            instrument: brief.instrument,
            price: brief.price,
            atr: brief.atr,
            structure: brief.structure,
            sideways_15m: brief.sideways_15m,
            zones: (brief.zones || []).slice(0, 6),
            fvgs: (brief.fvgs || []).slice(0, 3),
            levels: (brief.levels || []).slice(0, 5),
          };
          out += block(`Chart brief for ${s}`, compact);
        } else {
          out += block(`Chart brief error for ${s}`, brief);
        }
        if (lastScan && lastScan.ok) {
          const row = (lastScan.instruments || []).find((x) => x.symbol === s);
          if (row) {
            const leanRow = {
              symbol: row.symbol, kind: row.kind, can_short: row.can_short, price: row.price,
              chg_1h_pct: row.change_1h_pct, chg_4h_pct: row.change_4h_pct, rsi_15m: row.rsi_15m,
              atr_15m: row.atr_15m, atr_pct: row.analytics ? row.analytics.atr_pct : null,
              trend: row.analytics ? row.analytics.trend : null, signal: row.analytics ? row.analytics.signal : null,
              averages: row.analytics ? row.analytics.averages : null,
              ranges: row.analytics ? row.analytics.ranges : null,
            };
            out += block(`Live market analytics for ${s}`, leanRow);
          }
        }
        // Give Chart Analyst Whole-Graph Vision (24h/4h/45m sparklines + placement ladder) so it sees the entire graph!
        if (barsP) {
          const [r1, r5] = await barsP;
          if (r1.ok && r5.ok && r1.bars.length && r5.bars.length) {
            const instObj = instrument(s);
            const gv = ctx.market().graphVision(r1.bars, r5.bars, r1.bars[r1.bars.length - 1].c, { tick: instObj ? instObj.tick : 0.01 });
            if (gv) out += block(`Whole-Graph Vision for ${s} (24h/4h/45m curves + buy placement ladder)`, gv);
          }
        }
      } else if (a.id === 'lead') {
        out += block('Desk State', await call('desk_state', {}));
        // Compact 1-line-per-symbol market scan (~2KB instead of 32KB raw dump!) so Desk Lead stays razor-sharp & fast
        if (lastScan && lastScan.ok) {
          const compactScan = (lastScan.instruments || []).filter((r) => r && r.ok).map((r) => ({
            symbol: r.symbol,
            kind: r.kind,
            can_short: r.can_short,
            price: r.price,
            chg_1h: r.change_1h_pct,
            chg_4h: r.change_4h_pct,
            trend: r.analytics ? r.analytics.trend : 'range',
            t1h: r.trend_1h,
            atr_pct: r.analytics && r.analytics.atr_pct != null ? Number((r.analytics.atr_pct * 100).toFixed(2)) : null,
            rsi15: r.rsi_15m,
            p30m: r.analytics && r.analytics.ranges ? r.analytics.ranges.pos_30m_pct : null,
            p4h: r.analytics && r.analytics.ranges ? r.analytics.ranges.pos_4h_pct : null,
          }));
          out += block('Compact Market Scan (all active instruments)', compactScan);
        }
        // Give Desk Lead Whole-Graph Vision for every triaged coin so it designs exact buy_zone_lo/buy_zone_hi/avoid_above/sell_zone corridors!
        if (ctx.market && ctx.market().graphVision && ctx.market().bars1 && ctx.market().bars5 && lastTriage && Array.isArray(lastTriage.selectedInstruments)) {
          const visions = {};
          await Promise.all(lastTriage.selectedInstruments.slice(0, 4).map(async (sym) => {
            const [r1, r5] = await Promise.all([ctx.market().bars1(sym, 60, 8000).catch(() => ({ ok: false })), ctx.market().bars5(sym).catch(() => ({ ok: false }))]);
            if (r1.ok && r5.ok && r1.bars.length && r5.bars.length) {
              const instObj = instrument(sym);
              const gv = ctx.market().graphVision(r1.bars, r5.bars, r1.bars[r1.bars.length - 1].c, { tick: instObj ? instObj.tick : 0.01 });
              if (gv) visions[sym] = gv;
            }
          }));
          if (Object.keys(visions).length) out += block('Whole-Graph Vision across candidate assets (use to set buy_zone_lo, buy_zone_hi, avoid_above, support, sell_zone for LONG entries)', visions);
        }
      } else if (a.id === 'journal' && o.job === 'evaluation') {
        const span = trig ? Math.min(31, Math.max(1, Math.round((Date.parse(trig.data.to) - Date.parse(trig.data.from)) / 86400000) + 1)) : 1;
        out += block(`Journal (${span}d)`, await call('journal_query', { days: span }));
      } else if (a.id === 'journal' && o.job === 'journal') {
        const [setupsNow, account] = await Promise.all([call('setup_candidates', {}), call('account_status', {})]);
        out += block('Today\'s Setups', setupsNow) + block('Account Status', account);
      }
    } catch (e) {
      out += `\n\n(Data prep warning: ${String((e && e.message) || e).slice(0, 120)})`;
    }
    return out;
  }

  async function runOrder(o) {
    const a = roster.agent(o.agent);
    const model = a && modelFor(a.id);
    if (!a || !model) {
      status.noModel++;
      pushLog('error', o.agent, `No model configured for ${a ? a.name : o.agent}`);
      return;
    }
    const caller = `${callerPrefix}-${a.id}-${o.id}`;
    const abort = new AbortController();
    const run = { agent: a.id, order: o.id, caller, abort, started: clock(), requests: 0, out: 0 };
    runs.set(o.id, run);
    const left = Math.max(15000, o.deadlineAt - clock() + 5000);
    const killer = setTimeout(() => abort.abort(), left);

    setAgentTel(a.id, { state: 'working', activity: `Starting ${o.name}...`, startedAt: run.started, error: null });
    pushLog('info', a.id, `Started ${o.name}`);

    const callTool = async (name, args, signal) => {
      const desc = harness.describe(name, args) || name;
      setAgentTel(a.id, { state: 'working', activity: desc, lastTool: name });
      pushLog('tool', a.id, desc);
      const res = await harness.call(a.id, name, args, signal, { caller });
      if (res && res.ok && name === 'desk_ship' && o.status === 'done') {
        // Order is already shipped and closed — abort immediately so the model never wastes a 2nd round or double-ships!
        run.shippedEarly = true;
        setTimeout(() => { try { abort.abort(); } catch (e) {} }, 0);
      }
      if (res && (res.ok === false || res.error)) {
        const msg = res.problems ? `${res.error}: ${res.problems.join('; ')}` : (res.error || 'tool failed');
        // Schema validation retries on desk_ship are logged as info (not permanent red errors) unless the order actually fails to ship.
        const lvl = (name === 'desk_ship' && Array.isArray(res.problems)) ? 'info' : 'error';
        pushLog(lvl, a.id, `${name}: ${String(msg).slice(0, 160)}`);
      }
      return res;
    };

    try {
      const rounds = MAX_ROUNDS[a.id] || 4;
      let first = d().brief(o.id) + (await extras(a, o, caller)) + `\n\nBe fast and focused: you have up to ${rounds} steps. Ship with desk_ship on step 1 if you have everything you need.`;
      lastPromptChars = first.length;
      if (first.length > 26000) {
        // cut at a block boundary, never inside a JSON block the agent would then misread
        const cut = first.lastIndexOf('\n\n', 25500);
        first = first.slice(0, cut > 8000 ? cut : 25500) + '\n\n[Some data was left out to keep the order short. Decide from what is here and call desk_ship now.]';
      }
      registerCaller(caller, { list: () => harness.toolsOf(a.id), call: callTool, signal: abort.signal });
      status.turns++;
      let history = null;
      const base = {
        model,
        sys: harness.systemPrompt({ agent: a.id }),
        tools: harness.toolsOf(a.id),
        callTool,
        caller,
        session: `${caller}-ep${contextEpoch}`,
        signal: abort.signal,
        effort: effortFor(a.id),
        priority: 10,
        parallel: harness.parallel,
        inbox: () => d().drain(a.id),
        onUsage: (u) => { run.requests++; run.out += Number(u && u.out) || 0; },
        onHistory: (h) => { history = h; },
      };
      setAgentTel(a.id, { state: 'working', activity: `Thinking (${o.name})...` });
      await turn({ ...base, messages: [{ role: 'user', content: await firstMessage(caller, first, model) }], maxRounds: rounds });
      if (o.status === 'open' && !abort.signal.aborted && history && clock() < o.deadlineAt - 8000) {
        run.nudged = true;
        setAgentTel(a.id, { state: 'working', activity: 'Finalizing handoff...' });
        await turn({ ...base, messages: [...history, { role: 'user', content: SHIP_NOW(a.safe) }], maxRounds: 2 });
      }
      const dur = Math.max(1, Math.round((clock() - run.started) / 1000));
      if (o.status === 'done') {
        setAgentTel(a.id, { state: 'done', activity: `Completed ${o.name} (${dur}s)`, lastDurationS: dur, lastTokens: run.out, error: null });
      } else {
        setAgentTel(a.id, { state: 'error', activity: `Did not ship ${o.name} (${dur}s)`, lastDurationS: dur, error: `Order ${o.id} ended without shipping` });
        pushLog('error', a.id, `Did not ship ${o.name} within ${dur}s`);
      }
    } catch (e) {
      if (run.shippedEarly && o.status === 'done') {
        const dur = Math.max(1, Math.round((clock() - run.started) / 1000));
        setAgentTel(a.id, { state: 'done', activity: `Completed ${o.name} (${dur}s)`, lastDurationS: dur, lastTokens: run.out, error: null });
      } else if (!abort.signal.aborted) {
        const msg = String((e && e.message) || e).slice(0, 160);
        setAgentTel(a.id, { state: 'error', activity: `Error: ${msg}`, error: msg });
        pushLog('error', a.id, `${a.name} failed: ${msg}`);
        log('turn', e);
      } else {
        setAgentTel(a.id, { state: 'idle', activity: 'Stopped' });
      }
    } finally {
      clearTimeout(killer);
      unregisterCaller(caller);
      runs.delete(o.id);
      recent.push({ agent: a.id, job: o.job, s: Math.round((clock() - run.started) / 1000), requests: run.requests, out_tokens: run.out, ...(run.nudged ? { nudged: true } : {}), ended: o.status === 'open' ? 'no answer' : o.status });
      if (recent.length > 15) recent.shift();
      pump();
    }
  }

  // --- Controls: Start, Automatic, Stop, Goal ---
  function setMode(m) {
    mode = m === 'paper' ? 'paper' : 'observe';
    ctx.state().setMode(mode);
    return mode;
  }

  function setGoal(amount) {
    const r = ctx.state().setGoal(amount);
    if (r.ok) pushLog('info', null, `Profit goal set to $${r.goal.toFixed(2)}`);
    return r;
  }

  function setMaxLoss(amount) {
    const r = ctx.state().setMaxLoss(amount);
    if (r.ok) pushLog('info', null, `Max loss limit set to -$${r.maxLoss.toFixed(2)}`);
    return r;
  }

  function rescheduleJevTimer() {
    if (!on) return;
    if (jevTimer) stopTimer(jevTimer);
    const sec = Math.max(1, Math.min(60, Number(ctx.state().view().jevLoopSec) || 10));
    jevTimer = every(jevPulse, sec * 1000);
  }

  function setJevLoopSec(sec) {
    const r = ctx.state().setJevLoopSec(sec);
    if (r.ok) {
      rescheduleJevTimer();
      pushLog('info', null, `JEV loop interval set to ${r.jevLoopSec}s`);
    }
    return r;
  }

  function setAggression(level) {
    const r = ctx.state().setAggression(level);
    if (r.ok) pushLog('info', null, `Trade mode set to ${presetOf(r.aggression).label}`);
    return r;
  }

  async function start(opts) {
    const o = opts || {};
    const wantMode = o.runMode === 'automatic' ? 'automatic' : 'start';
    if (on && runMode !== wantMode) {
      return { ok: false, error: `Desk is currently running in ${runMode} mode. Stop it first before switching to ${wantMode}.`, status: view() };
    }
    if (o.mode) setMode(o.mode);
    if (o.goal !== undefined && o.goal !== null) {
      const gr = setGoal(o.goal);
      if (!gr.ok) return { ok: false, error: gr.error, status: view() };
    }
    if (o.maxLoss !== undefined && o.maxLoss !== null) {
      const mlr = setMaxLoss(o.maxLoss);
      if (!mlr.ok) return { ok: false, error: mlr.error, status: view() };
    }
    if (!on) {
      // Fresh session: reset session P&L to $0, clear stale blackouts/caches, and start on a crisp context epoch.
      // A resume after a studio hot reload continues the session it interrupted (P&L, trade count, cooldowns).
      if (!o.resume && ctx.state().resetSession) ctx.state().resetSession();
      if (ctx.state().compact) ctx.state().compact({ nowMs: clock() });
      consecutiveWaits = 0;
      flatSince = clock();
      stalledSymbols.clear();
      blockCounts.clear();
      tradesSinceCompact = 0;
      cyclesSinceCompact = 0;
      sessionMemory = '';
      lastWaitSig = '';
      lastWaitLogAt = 0;
      on = true;
      runMode = wantMode;
      startedAt = clock();
      errors.length = 0;
      status.lastError = null;
      for (const a of roster.AGENTS) {
        setAgentTel(a.id, { state: 'idle', activity: 'Ready', error: null });
      }
      off = d().onChange((kind, x) => {
        if (kind === 'order') onOrder(x);
        else if (kind === 'event') {
          onEvent(x);
          if (x.type === 'TradeUpdate' && x.data.status === 'open') prices.set(x.data.instrument, x.data.entry);
        }
      });
      // Orders opened while the desk was off (a WindowEnd or PeriodEnd posted before Start) only ever reached onOrder
      // through onChange, which was not listening yet: queue them now or they sit until they expire.
      for (const o of d().orders()) onOrder(o);
      timer = every(tick, TICK_MS);
      rescheduleJevTimer();
      newsTimer = every(pollNews, NEWS_MS);
      try { onProgress(); } catch (e) {}
    }
    // Kick off a fresh cycle asynchronously right away so the Start button switches to Running immediately!
    startCycle().catch((e) => pushLog('error', null, `Start cycle error: ${String((e && e.message) || e).slice(0, 160)}`));
    return { ok: true, runMode, status: view() };
  }

  // keepPositions: a studio hot reload stops the loops only; the reloaded desk picks the open trades up again.
  function stop({ keepPositions = false } = {}) {
    if (!on) return view();
    pushLog('info', null, `Stopping desk (${runMode})...`);
    // Every open trade closes (Goal, Max Loss and the Stop button all say so). An Observe trade is closed in the record
    // only; mirror() sends orders for paper trades alone.
    for (const pos of keepPositions ? [] : ctx.state().openObserved()) {
      update({ ...pos, status: 'closed', exit: lastPrice(pos.instrument) ?? pos.entry, exit_reason: 'desk stopped', closed_at: new Date(clock()).toISOString() });
    }
    recordSessionPnl('stop');
    on = false;
    runMode = 'stopped';
    activeCycle = null;
    activePlaybook = null;
    if (timer) stopTimer(timer);
    if (jevTimer) stopTimer(jevTimer);
    if (newsTimer) stopTimer(newsTimer);
    timer = null;
    jevTimer = null;
    newsTimer = null;
    if (off) off();
    off = null;
    for (const r of runs.values()) r.abort.abort();
    runs.clear();
    queue.length = 0;
    for (const a of roster.AGENTS) {
      setAgentTel(a.id, { state: 'idle', activity: 'Stopped', error: null });
    }
    return view();
  }

  // Backward-compatible shims
  async function sessionNow() {
    await startCycle();
    return { ok: true, session: activeCycle ? { id: activeCycle.id, name: 'Active cycle' } : null };
  }
  function endSession() {
    setSession(null);
    return { ok: true, ended: false };
  }

  function view() {
    const t = clock();
    const b = berlin(t);
    const st = ctx.state().view();
    const unrealizedPnl = computeUnrealizedPnl();
    const sessionPnl = Number(st.sessionPnl) || 0;
    const recentTrades = (st.observed || []).slice(-40).map((p) => {
      const inst = instrument(p.instrument);
      const isPaper = (p.mode || 'observe') === 'paper';
      const rec = p.broker || null;
      const skipped = Boolean(isPaper && rec && (rec.skipped || (p.status === 'closed' && !(Number(rec.filled_qty) > 0))));
      const exited = (!skipped && isPaper && rec) ? paper.actualExitOf(rec) : null;
      const units = skipped
        ? 0
        : isPaper && rec
          ? (Number(rec.filled_qty) || 0)
          : (Number(p.qty) || ((p.lots || 1) * (inst ? inst.perLot : 1)));
      const curPx = p.status === 'open'
        ? (lastPrice(p.instrument) ?? p.entry)
        : (exited ? exited.price : (p.exit ?? p.entry));
      const brokerPnl = (p.status === 'closed' && isPaper && rec) ? paper.actualPnlOf(p) : null;
      const pnl = skipped
        ? 0
        : (brokerPnl !== null)
          ? brokerPnl
          : (p.status === 'closed' && Number.isFinite(Number(p.actualClosePnl)))
            ? Math.round(Number(p.actualClosePnl) * 100) / 100
            : units > 0
              ? Math.round(((p.dir === 'long' ? (curPx - p.entry) : (p.entry - curPx)) * units) * 100) / 100
              : 0;
      return {
        id: p.id,
        instrument: p.instrument,
        dir: p.dir,
        status: p.status,
        mode: p.mode || 'observe',
        skipped,
        entryOrderId: rec && !rec.skipped ? (rec.order_id || null) : null,
        exitOrderId: exited ? (exited.orderId || null) : null,
        entry: p.entry,
        stop: p.stop,
        target: p.target,
        exit: p.status === 'closed' ? curPx : (p.exit ?? null),
        opened_at: p.opened_at || null,
        filled_at: p.filled_at || null,
        closed_at: p.closed_at || null,
        exit_reason: p.exit_reason || '',
        reason: p.reason || '',
        lots: p.lots || 1,
        units,
        buysCount: p.buysCount || 1,
        sellsCount: p.sellsCount || 0,
        fills: Array.isArray(p.fills) ? p.fills : [],
        livePrice: curPx,
        peakPrice: peaks.get(p.id) ?? null,
        pnl,
      };
    });
    const steeredFirst = activePlaybook && Array.isArray(activePlaybook.steering)
      ? (activePlaybook.steering.find((s) => s.posture !== 'avoid') || activePlaybook.steering[0])
      : null;
    const watchedInstrument = (steeredFirst && steeredFirst.instrument)
      || (activeCycle && Array.isArray(activeCycle.instruments) && activeCycle.instruments[0])
      || (day.instruments && day.instruments[0])
      || (deskId === 'desk2' ? 'AMD' : 'NVDA');
    return {
      on,
      runMode,
      mode,
      goal: Number(st.goal) || 250,
      maxLoss: Number(st.maxLoss) || 150,
      jevLoopSec: Number(st.jevLoopSec) || 10,
      aggression: st.aggression || 'medium',
      sessionPnl,
      unrealizedPnl,
      effectivePnl: Math.round((sessionPnl + unrealizedPnl) * 100) / 100,
      sessionStartedAt: st.sessionStartedAt || startedAt || null,
      pnlSeries: Array.isArray(st.pnlSeries) ? st.pnlSeries : [],
      livePrices: Object.fromEntries(prices),
      watchedInstrument,
      recentTrades,
      agentModels: st.agentModels || {},
      since: startedAt ? new Date(startedAt).toISOString() : null,
      berlin: `${b.day} ${b.hhmm}`,
      cycle: activeCycle ? { id: activeCycle.id, seq: cycleSeq, phase: activeCycle.phase, instruments: activeCycle.instruments, tradeOpened: activeCycle.tradeOpened } : null,
      positions: st.observed
        .filter((p) => p.status === 'open' || (p.broker && !p.broker.skipped && !p.broker.flat))
        .map((p) => ({
          id: p.id,
          instrument: p.instrument,
          dir: p.dir,
          status: p.status,
          mode: p.mode || 'observe',
          entry: p.entry,
          stop: p.stop,
          target: p.target,
          opened_at: p.opened_at || null,
          reason: p.reason || '',
          broker: p.broker ? paper.summary(p.broker) : null,
        })),
      instruments: day.instruments,
      risk: st.risk,
      trades: st.trades,
      running: [...runs.values()].map((r) => ({ agent: r.agent, order: r.order })),
      queued: queue.length,
      agents: roster.AGENTS.map((a) => {
        const tel = agentTelemetry.get(a.id) || {};
        const busy = [...runs.values()].some((r) => r.agent === a.id);
        const m = modelFor(a.id);
        return {
          id: a.id,
          name: a.name,
          busy,
          state: busy ? 'working' : (tel.state || 'idle'),
          activity: tel.activity || 'Idle',
          lastTool: tel.lastTool || null,
          lastDurationS: tel.lastDurationS ?? null,
          lastTokens: tel.lastTokens || 0,
          error: tel.error || null,
          model: m ? m.id : null,
          modelName: m ? (m.name || m.id) : null,
          provider: m ? m.provider : null,
        };
      }),
      activityLog: activityLog.slice(0, 30),
      errors: errors.slice(0, 12),
      handoffs: ctx.handoffs ? ctx.handoffs().list(40) : [],
      context: {
        epoch: contextEpoch,
        tradesSinceCompact,
        compactEveryTrades: COMPACT_EVERY_TRADES,
        compactions,
        lastCompactedAt,
        lastCompactReason,
        busEvents: d().events().length,
        busOrders: d().orderCount ? d().orderCount() : 0,
        lastPromptChars,
        lastJevChars: (ctx.jev && ctx.jev().stats) ? ctx.jev().stats().lastStateChars : 0,
        consecutiveWaits,
        stalledSymbols: activeStalledSymbols(t),
      },
      turns: status.turns,
      noModel: status.noModel,
      lastError: status.lastError,
      recent: recent.slice(),
    };
  }

  function pause() {
    if (ctx.state().setPaused) ctx.state().setPaused(true);
    pushLog('info', null, 'Desk paused (existing positions keep stop-loss protection; no new entries).');
    try { onProgress(); } catch (e) {}
    return { ok: true, paused: true, status: view() };
  }

  function resume() {
    if (ctx.state().setPaused) ctx.state().setPaused(false);
    pushLog('info', null, 'Desk resumed.');
    try { onProgress(); } catch (e) {}
    return { ok: true, paused: false, status: view() };
  }

  async function sellNow(symbolOrId) {
    const open = ctx.state().openObserved();
    const want = String(symbolOrId || '').trim().toUpperCase();
    const targets = want
      ? open.filter((p) => String(p.id).toUpperCase() === want || String(p.instrument || '').toUpperCase() === want)
      : open;
    if (!targets.length) return { ok: false, closed: 0, error: 'No open desk position to sell.' };
    const closedIds = [];
    for (const pos of targets) {
      // Zero pre-sell market-data HTTP delay: use instant in-memory price and fire market close IMMEDIATELY!
      const livePx = lastPrice(pos.instrument) ?? pos.entry;
      pushLog('trade', null, `MANUAL SELL ${pos.instrument} @ ${livePx} (user override)`);
      update({ ...pos, status: 'closed', exit: livePx, exit_reason: 'Manual User Sell', closed_at: new Date(clock()).toISOString(), _fastClose: true });
      closedIds.push(pos.id);
    }
    // Wait for fast Alpaca flatten() in parallel across closed positions so UI gets real fill price ASAP!
    await Promise.all(closedIds.map((id) => (chains.get(id) || Promise.resolve()).catch(() => {})));
    try { onProgress(); } catch (e) {}
    return { ok: true, closed: closedIds.length, ids: closedIds, status: view() };
  }

  return {
    start,
    stop,
    pause,
    resume,
    sellNow,
    view,
    tick,
    pollNews,
    sessionNow,
    endSession,
    setMode,
    setGoal,
    setMaxLoss,
    setJevLoopSec,
    setAggression,
    clearErrors,
    compactContext,
    _onEvent: onEvent,
    _update: update,
    _setPrice: (s, p) => prices.set(s, p),
    _paperSync: paperSync,
    _chains: chains,
    isOn: () => on,
  };
}

module.exports = { createRunner, FLAG_WORDS, MAX_ROUNDS };
