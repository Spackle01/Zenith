'use strict';
// Dual-desk service: runs up to TWO completely independent 4-AI trading systems (8 AIs total).
//   - desk1 ('trader-desk')   : Primary 4-AI system (JEV, Chart Analyst, Desk Lead, Journal Reviewer)
//   - desk2 ('trader-desk-2') : Second  4-AI system (its own isolated harness, bus, state, handoffs, runner, and 4 AIs)
// Both desks share live market quotes/bars to avoid duplicate API polling and cross-exclude each other's
// open symbols so they never collide on the same ticker in Alpaca Paper.
//
// Backwards-compatible & hot-reload-safe routing:
//   - start({ deskId, runMode, mode, goal, maxLoss })
//   - stop(deskId | 'all')
//   - restart({ deskId, action: 'start' | 'stop' | 'pause' | 'resume' | 'clearErrors', ... })
//   - sellNow('desk2:SYM' | 'SYM', deskId)
//   - handoff('desk2::ID' | 'ID', deskId)
//   - setAgentModel('desk2:lead' | 'lead', model, deskId)
//   - status() returns Desk 1 fields at top level + `second: statusOf('desk2')`
// Status pushes go to the renderer as 'trader:desk:changed'.

const harness = require('./harness.cjs');
const { createRunner } = require('./desk/runner.cjs');

const M = harness.roster.DESK_MODEL;
let send = () => {}, timer = null;

function normDeskId(id) {
  const s = String(id || '').trim().toLowerCase();
  return (s === 'desk2' || s === '2' || s === 'second') ? 'desk2' : 'desk1';
}

function normSym(s) {
  const raw = String(s || '').trim().toUpperCase();
  if (!raw) return '';
  if (!raw.includes('/') && raw.length > 3 && raw.endsWith('USD')) return `${raw.slice(0, -3)}/USD`;
  return raw;
}

function isProviderConnected(group, providerId) {
  try {
    if (group === 'subs') {
      return require('../../clis.cjs').list().some((c) => c.id === providerId && c.connected);
    }
    return require('../../providers.cjs').hasKey(providerId);
  } catch (e) {
    return false;
  }
}

const defaultConnected = () => isProviderConnected(M.group, M.provider);
// Agent models are set once for both desks and live in Desk 1's state.
const sharedAgentModels = () => { const s = harness.ctx.state(); return (s.agentModels ? s.agentModels() : s.view().agentModels) || {}; };

async function firstMessage(caller, text, model) {
  const vision = require('../../vision.cjs');
  const shown = vision.take(caller);
  if (!shown.length) return text;
  try { if (await vision.sees(model)) return vision.compose(text, shown); } catch (e) {}
  let desc = '';
  try { desc = await vision.describe(shown, '', {}); } catch (e) {}
  return text + (desc ? '\n\n[Zenith: ' + desc + ']' : '\n\n[Zenith: the chart pictures could not be shown.]');
}

function changed() {
  if (timer) return;
  timer = setTimeout(() => { timer = null; try { send(status()); } catch (e) {} }, 120);
}

const paperReady = () => {
  try {
    return require('../../trading-accounts.cjs').list().some((a) => a.id === 'alpaca-paper' && a.mode === 'paper' && a.connected);
  } catch (e) {
    return false;
  }
};

async function livePositions() {
  try {
    const trading = require('../../trading-accounts.cjs');
    const r = await trading.positions('alpaca-paper');
    if (!r || !r.ok) return { ok: false, positions: [], error: (r && r.error) || 'unavailable' };
    const list = (Array.isArray(r.positions) ? r.positions : []).map((p) => {
      const qtyRaw = Number(p.qty) || 0;
      const qty = Math.abs(qtyRaw);
      const avgEntry = Number(p.entry ?? p.avg_entry_price) || 0;
      const currentPrice = Number(p.price ?? p.current_price) || 0;
      const marketValue = Number(p.marketValue ?? p.market_value) || (qty * currentPrice * (qtyRaw < 0 ? -1 : 1));
      const unrealizedPnl = Number(p.pnl ?? p.unrealized_pl) || 0;
      const plpcRaw = Number(p.unrealizedPct ?? p.unrealized_plpc);
      const unrealizedPct = Number.isFinite(plpcRaw) && plpcRaw !== 0
        ? Number((plpcRaw * 100).toFixed(2))
        : (avgEntry > 0 && qty > 0 ? Number(((unrealizedPnl / (avgEntry * qty)) * 100).toFixed(2)) : 0);
      return {
        symbol: normSym(p.symbol),
        rawSymbol: String(p.symbol || ''),
        side: qtyRaw < 0 || String(p.side || '').toLowerCase() === 'short' ? 'short' : 'long',
        qty,
        avgEntry,
        currentPrice,
        marketValue: Math.round(marketValue * 100) / 100,
        unrealizedPnl: Math.round(unrealizedPnl * 100) / 100,
        unrealizedPct,
      };
    }).filter((p) => p.qty > 0);
    return { ok: true, positions: list };
  } catch (e) {
    return { ok: false, positions: [], error: String((e && e.message) || e) };
  }
}

// --- Per-desk isolated controller slot (each slot owns its own 4 AIs, harness, bus, state, handoffs, runner) ---
function createDeskSlot({ deskId, dataDir, harnessFactory, getPeer }) {
  let _h = null;
  let runner = null;
  let unsub = null;

  const h = () => (_h ||= harnessFactory());

  // Single-source-of-truth config: always read agent models & effort from primary config (harness) so
  // editing/configuring the 4 AIs once automatically applies to both System 1 and its System 2 duplicate.
  function modelFor(agentId) {
    const a = harness.roster.agent(agentId);
    if (!a) return null;
    if (a.system1) {
      const ready = h().ctx.jev().isReady();
      return ready ? { group: 'decision', provider: 'typesafe', id: 'jev-latest', name: 'JEV System-1' } : null;
    }
    try {
      const custom = sharedAgentModels()[agentId];
      if (custom && custom.id && custom.provider) {
        if (isProviderConnected(custom.group || 'api', custom.provider)) {
          return { group: custom.group || 'api', provider: custom.provider, id: custom.id, name: custom.name || custom.id };
        }
      }
    } catch (e) {}
    return defaultConnected() ? { group: M.group, provider: M.provider, id: M.id, name: M.name } : null;
  }

  function effortFor(agentId) {
    try {
      const custom = sharedAgentModels()[agentId];
      if (custom && custom.effort) return custom.effort;
    } catch (e) {}
    return harness.roster.effortOf(harness.roster.agent(agentId));
  }

  function peerOpenSymbols() {
    const peer = typeof getPeer === 'function' ? getPeer() : null;
    if (!peer) return [];
    const syms = new Set();
    try {
      for (const p of peer.h().ctx.state().openObserved()) {
        if (p && p.instrument) syms.add(normSym(p.instrument));
      }
    } catch (e) {}
    return [...syms];
  }

  function getRunner() {
    if (runner) return runner;
    const engine = require('../../engine.cjs');
    runner = createRunner({
      harness: h(),
      deskId,
      dataDir,
      peerOpenSymbols,
      turn: engine.turn,
      registerCaller: engine.registerCaller,
      unregisterCaller: engine.unregisterCaller,
      modelFor,
      effortFor,
      firstMessage,
      onProgress: () => changed(),
      log: () => {},
    });
    return runner;
  }

  async function startSlot(opts) {
    const o = opts || {};
    const mode = o.mode === 'paper' ? 'paper' : 'observe';
    const runMode = o.runMode === 'automatic' ? 'automatic' : 'start';
    const missingAgents = harness.roster.AGENTS.filter((a) => !a.system1 && !modelFor(a.id)).map((a) => a.name);
    if (missingAgents.length) {
      return { ok: false, deskId, error: `No connected model for: ${missingAgents.join(', ')}. Connect a provider in Settings or pick a connected model per agent.`, status: status() };
    }
    if (mode === 'paper' && !paperReady()) {
      return { ok: false, deskId, error: 'Connect the Alpaca paper account in Settings (Trading accounts) to trade on paper.', status: status() };
    }
    // Clone current System 1 runtime settings (goal, maxLoss, jevLoopSec, aggression) into System 2 before starting
    if (deskId === 'desk2') {
      try {
        const s1 = harness.ctx.state().view();
        const st2 = h().ctx.state();
        if (Number.isFinite(Number(s1.goal)) && Number(s1.goal) > 0) st2.setGoal(Number(s1.goal));
        if (Number.isFinite(Number(s1.maxLoss)) && Number(s1.maxLoss) > 0) st2.setMaxLoss(Number(s1.maxLoss));
        if (Number.isFinite(Number(s1.jevLoopSec)) && Number(s1.jevLoopSec) >= 1) st2.setJevLoopSec(Number(s1.jevLoopSec));
        if (s1.aggression) st2.setAggression(s1.aggression);
      } catch (e) {}
    }
    const r = getRunner();
    if (!unsub) unsub = h().desk().onChange(() => changed());
    const res = await r.start({ mode, runMode, goal: o.goal, maxLoss: o.maxLoss, resume: o.resume === true });
    changed();
    if (res && res.ok === false) return { ok: false, deskId, error: res.error, status: status() };
    return { ok: true, deskId, runMode, status: status() };
  }

  function stopSlot(opts) {
    if (runner) runner.stop(opts);
    if (unsub) { unsub(); unsub = null; }
    changed();
    return { ok: true, deskId, status: status() };
  }

  function pauseSlot() {
    const r = getRunner();
    const res = r.pause();
    changed();
    return { ...res, deskId, status: status() };
  }

  function resumeSlot() {
    const r = getRunner();
    const res = r.resume();
    changed();
    return { ...res, deskId, status: status() };
  }

  async function sellNowSlot(symbolOrId) {
    const want = normSym(symbolOrId);
    const rawWant = String(symbolOrId || '').trim().toUpperCase();
    let closedDesk = 0;
    let closedBroker = 0;
    const symbols = [];
    const errors = [];

    // 1) Close open position(s) owned by THIS desk via its runner
    const openDesk = h().ctx.state().openObserved();
    if (openDesk.length) {
      const r = getRunner();
      const res = await r.sellNow(rawWant || '');
      if (res && res.ok) {
        closedDesk = res.closed || 0;
        for (const p of openDesk) {
          if (!want || normSym(p.instrument) === want || String(p.id).toUpperCase() === rawWant) {
            symbols.push(normSym(p.instrument));
          }
        }
      }
    }

    // 2) Direct Alpaca fallback ONLY when needed — never touch symbols owned by the peer desk!
    const peerSyms = new Set(peerOpenSymbols());
    const closedRecs = h().ctx.state().view().observed.filter((p) => symbols.includes(normSym(p.instrument))).slice(-symbols.length || -1);
    const deskConfirmedFlat = closedDesk > 0 && closedRecs.every((p) => p.broker && (p.broker.flat || p.broker.skipped || (p.broker.exit && p.broker.exit.id && !p.broker.exit_error)));
    // For desk2, only hit direct Alpaca fallback if desk2 actually had an open trade that failed to flatten OR user targeted a specific non-peer symbol
    const allowBrokerFallback = !deskConfirmedFlat && (deskId === 'desk1' || openDesk.length > 0 || Boolean(want));
    if (allowBrokerFallback) {
      try {
        const trading = require('../../trading-accounts.cjs');
        const lp = await livePositions();
        if (lp.ok && lp.positions.length) {
          const toClose = lp.positions.filter((p) => {
            if (peerSyms.has(p.symbol)) return false;
            if (!want) return deskId === 'desk1' || symbols.includes(p.symbol);
            return p.symbol === want || p.rawSymbol.toUpperCase() === rawWant;
          });
          await Promise.all(toClose.map(async (p) => {
            try {
              const symEnc = encodeURIComponent(p.rawSymbol || p.symbol.replace('/', ''));
              let del = await trading.trade('alpaca-paper', { method: 'DELETE', path: `/v2/positions/${symEnc}?cancel_orders=true` });
              if (!del || !del.ok) {
                const oo = await trading.openOrders('alpaca-paper');
                if (oo && oo.ok && Array.isArray(oo.orders)) {
                  await Promise.all(oo.orders.filter((o) => normSym(o.symbol) === p.symbol && o.id).map((o) =>
                    trading.trade('alpaca-paper', { method: 'DELETE', path: `/v2/orders/${encodeURIComponent(o.id)}` }).catch(() => {})
                  ));
                }
                del = await trading.trade('alpaca-paper', { method: 'DELETE', path: `/v2/positions/${symEnc}` });
              }
              if (del && del.ok) {
                closedBroker += 1;
                if (!symbols.includes(p.symbol)) symbols.push(p.symbol);
              } else {
                errors.push(`${p.symbol}: ${(del && ((del.body && del.body.message) || del.error)) || 'close failed'}`);
              }
            } catch (e) {
              errors.push(`${p.symbol}: ${String((e && e.message) || e)}`);
            }
          }));
        }
      } catch (e) {
        errors.push(String((e && e.message) || e));
      }
    }

    changed();
    if (!closedDesk && !closedBroker && !errors.length) {
      return { ok: false, deskId, closedDesk: 0, closedBroker: 0, error: 'No open position to sell right now.', status: status() };
    }
    return {
      ok: errors.length === 0 || closedDesk > 0 || closedBroker > 0,
      deskId,
      closedDesk,
      closedBroker,
      symbols,
      ...(errors.length ? { error: errors.join(' | ') } : {}),
      status: status(),
    };
  }

  function clearErrorsSlot() {
    if (runner) runner.clearErrors();
    changed();
    return { ok: true, deskId, status: status() };
  }

  function setGoalSlot(amount) {
    if (runner) return runner.setGoal(amount);
    return h().ctx.state().setGoal(amount);
  }

  function setMaxLossSlot(amount) {
    if (runner) return runner.setMaxLoss(amount);
    return h().ctx.state().setMaxLoss(amount);
  }

  function setJevLoopSecSlot(sec) {
    if (runner) return runner.setJevLoopSec(sec);
    return h().ctx.state().setJevLoopSec(sec);
  }

  function setAggressionSlot(level) {
    if (runner) return runner.setAggression(level);
    return h().ctx.state().setAggression(level);
  }

  function setAgentModelSlot(agentId, model) {
    if (!harness.roster.agent(agentId)) return { ok: false, deskId, error: `Unknown agent "${agentId}".`, status: status() };
    const res = h().ctx.state().setAgentModel(agentId, model || null);
    changed();
    return { ...res, deskId, status: status() };
  }

  function handoffsSlot() {
    try { return { ok: true, deskId, files: h().ctx.handoffs().list(60) }; }
    catch (e) { return { ok: false, deskId, files: [], error: String((e && e.message) || e) }; }
  }

  function handoffSlot(id) {
    try {
      const doc = h().ctx.handoffs().read(id);
      return doc ? { ok: true, deskId, file: doc } : { ok: false, deskId, error: 'Handoff file not found.' };
    } catch (e) {
      return { ok: false, deskId, error: String((e && e.message) || e) };
    }
  }

  // Paper exits that were still filling when the desk stopped (or before a restart of the app). The running desk syncs
  // its own in paperSync(); a stopped desk is synced from here, at most every 15 s and one pass at a time.
  let reconcileBusy = false, reconcileAt = 0;
  async function reconcilePendingExits() {
    if (reconcileBusy || (runner && runner.isOn()) || Date.now() - reconcileAt < 15000) return;
    reconcileBusy = true;
    reconcileAt = Date.now();
    try {
      const ctx = h().ctx;
      if (!ctx || !ctx.broker) return;
      const st = ctx.state().view();
      const pending = (st.observed || []).filter((p) =>
        p && p.status === 'closed' && p.mode === 'paper' && p.broker && !p.broker.skipped && p.broker.order_id
        && (!p.broker.flat || !p.exitFillSynced)
        && Date.now() - (Date.parse(p.closed_at || 0) || 0) < 86400000
      );
      if (!pending.length) return;
      let updatedAny = false;
      for (const p of pending) {
        try {
          const next = await ctx.broker().sync(p.broker);
          if (next && !next.sync_error) {
            ctx.state().observe({ ...p, broker: next });
            updatedAny = true;
          }
        } catch (e) {}
      }
      if (updatedAny) {
        if (ctx.state().reconcileSessionPnl) ctx.state().reconcileSessionPnl();
        changed();
      }
    } catch (e) {} finally { reconcileBusy = false; }
  }

  function statusOf() {
    const st = h().ctx.state().view();
    if ((st.observed || []).some((p) => p && p.status === 'closed' && p.mode === 'paper' && p.broker && !p.broker.skipped && (!p.broker.flat || !p.exitFillSynced))) {
      reconcilePendingExits().catch(() => {});
    }
    const { instrument } = require('./desk/rulebook.cjs');
    const paper = require('./desk/paper.cjs');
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
      const curPx = exited ? exited.price : (p.exit ?? p.entry);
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
        livePrice: curPx,
        pnl,
      };
    });
    const sharedModels = (() => {
      try { return sharedAgentModels(); } catch (e) { return st.agentModels || {}; }
    })();
    const v = runner
      ? runner.view()
      : {
          on: false,
          runMode: 'stopped',
          mode: st.mode || 'paper',
          goal: Number(st.goal) || 250,
          maxLoss: Number(st.maxLoss) || 150,
          jevLoopSec: Number(st.jevLoopSec) || 10,
          aggression: st.aggression || 'medium',
          sessionPnl: Number(st.sessionPnl) || 0,
          unrealizedPnl: 0,
          effectivePnl: Number(st.sessionPnl) || 0,
          sessionStartedAt: st.sessionStartedAt || null,
          pnlSeries: Array.isArray(st.pnlSeries) ? st.pnlSeries : [],
          livePrices: {},
          watchedInstrument: deskId === 'desk2' ? 'AMD' : 'NVDA',
          recentTrades,
          agentModels: sharedModels,
          cycle: null,
          positions: recentTrades.filter((p) => p.status === 'open'),
          activityLog: [],
          errors: [],
          handoffs: h().ctx.handoffs().list(40),
          agents: harness.roster.AGENTS.map((a) => {
            const m = modelFor(a.id);
            return { id: a.id, name: a.name, busy: false, state: 'idle', activity: 'Idle', lastTool: null, lastDurationS: null, lastTokens: 0, error: null, model: m ? m.id : null, modelName: m ? (m.name || m.id) : null, provider: m ? m.provider : null };
          }),
        };
    return {
      ...v,
      agentModels: sharedModels,
      deskId,
      dataDir,
      connected: harness.roster.AGENTS.filter((a) => !a.system1).every((a) => !!modelFor(a.id)),
      jevConnected: h().ctx.jev().isReady(),
    };
  }

  return {
    deskId,
    dataDir,
    h,
    getRunner,
    start: startSlot,
    stop: stopSlot,
    pause: pauseSlot,
    resume: resumeSlot,
    sellNow: sellNowSlot,
    clearErrors: clearErrorsSlot,
    setGoal: setGoalSlot,
    setMaxLoss: setMaxLossSlot,
    setJevLoopSec: setJevLoopSecSlot,
    setAggression: setAggressionSlot,
    setAgentModel: setAgentModelSlot,
    handoffs: handoffsSlot,
    handoff: handoffSlot,
    statusOf,
    peerOpenSymbols,
  };
}

let slot1 = null;
let slot2 = null;

slot1 = createDeskSlot({
  deskId: 'desk1',
  dataDir: 'trader-desk',
  harnessFactory: () => harness,
  getPeer: () => slot2,
});

slot2 = createDeskSlot({
  deskId: 'desk2',
  dataDir: 'trader-desk-2',
  harnessFactory: () => harness.createHarness({
    deskId: 'desk2',
    dataDir: 'trader-desk-2',
    sharedMarket: harness.ctx.market(),
  }),
  getPeer: () => slot1,
});

const getSlot = (deskId) => (normDeskId(deskId) === 'desk2' ? slot2 : slot1);

// --- Top-level exported API (Desk 1 default + Desk 2 via deskId or prefix) ---

async function start(opts) {
  const o = opts || {};
  return getSlot(o.deskId).start(o);
}

function stop(deskId, opts) {
  if (String(deskId || '').toLowerCase() === 'all') {
    slot1.stop(opts);
    slot2.stop(opts);
    return { ok: true, deskId: 'all', status: status() };
  }
  return getSlot(deskId).stop(opts);
}

function pause(deskId) {
  return getSlot(deskId).pause();
}

function resume(deskId) {
  return getSlot(deskId).resume();
}

// Also acts as hot-reload-safe action router for Desk 2 when main.cjs hasn't restarted yet:
// restart({ deskId: 'desk2', action: 'start' | 'stop' | 'pause' | 'resume' | 'clearErrors', ... })
async function restart(opts) {
  const o = opts || {};
  const deskId = normDeskId(o.deskId);
  const slot = getSlot(deskId);
  if (o.action === 'start') return slot.start(o);
  if (o.action === 'stop') return slot.stop();
  if (o.action === 'pause') return slot.pause();
  if (o.action === 'resume') return slot.resume();
  if (o.action === 'clearErrors') return slot.clearErrors();

  const cur = slot.statusOf();
  const wasOn = Boolean(cur.on);
  const prevRunMode = cur.runMode === 'automatic' ? 'automatic' : 'start';
  const prevMode = cur.mode === 'paper' ? 'paper' : 'observe';
  slot.stop();
  if (wasOn || o.forceStart) {
    return slot.start({
      deskId,
      runMode: o.runMode || prevRunMode,
      mode: o.mode || prevMode,
      goal: o.goal != null ? o.goal : cur.goal,
      maxLoss: o.maxLoss != null ? o.maxLoss : cur.maxLoss,
    });
  }
  return { ok: true, deskId, restarted: false, status: status() };
}

async function sellNow(symbolOrId, deskId) {
  let targetDesk = deskId ? normDeskId(deskId) : 'desk1';
  let sym = String(symbolOrId || '').trim();
  if (/^desk2:/i.test(sym)) { targetDesk = 'desk2'; sym = sym.slice(6).trim(); }
  else if (/^desk1:/i.test(sym)) { targetDesk = 'desk1'; sym = sym.slice(6).trim(); }
  return getSlot(targetDesk).sellNow(sym);
}

function clearErrors(deskId) {
  if (String(deskId || '').toLowerCase() === 'all') {
    slot1.clearErrors();
    slot2.clearErrors();
    return { ok: true, deskId: 'all', status: status() };
  }
  return getSlot(deskId).clearErrors();
}

function setGoal(amount) {
  const res = slot1.setGoal(amount);
  try { slot2.setGoal(amount); } catch (e) {}
  changed();
  return { ...res, status: status() };
}

function setMaxLoss(amount) {
  const res = slot1.setMaxLoss(amount);
  try { slot2.setMaxLoss(amount); } catch (e) {}
  changed();
  return { ...res, status: status() };
}

function setJevLoopSec(sec) {
  const res = slot1.setJevLoopSec(sec);
  try { slot2.setJevLoopSec(sec); } catch (e) {}
  changed();
  return { ...res, status: status() };
}

function setAggression(level) {
  const res = slot1.setAggression(level);
  try { slot2.setAggression(level); } catch (e) {}
  changed();
  return { ...res, status: status() };
}

// Always applies to BOTH System 1 and its System 2 duplicate so you only configure 1 AI system
function setAgentModel(agentId, model) {
  let aid = String(agentId || '').trim();
  if (/^desk[12]:/i.test(aid)) aid = aid.slice(6).trim();
  const res = slot1.setAgentModel(aid, model);
  try { slot2.setAgentModel(aid, model); } catch (e) {}
  return { ...res, status: status() };
}

async function availableModels() {
  try {
    const cat = await require('../../catalog.cjs').get();
    const out = [];
    for (const group of ['api', 'subs']) {
      for (const prov of (cat && cat[group]) || []) {
        for (const m of prov.models || []) {
          out.push({
            group,
            provider: prov.id,
            providerName: prov.name || prov.id,
            id: m.id,
            name: m.name || m.id,
            efforts: Array.isArray(m.efforts) && m.efforts.length ? m.efforts : ['low', 'medium', 'high', 'xhigh', 'max'],
          });
        }
      }
    }
    return { ok: true, models: out };
  } catch (e) {
    return { ok: false, models: [], error: String((e && e.message) || e) };
  }
}

function handoffs(deskId) {
  return getSlot(deskId).handoffs();
}

function handoff(id, deskId) {
  let targetDesk = deskId ? normDeskId(deskId) : 'desk1';
  let hid = String(id || '').trim();
  if (/^desk2::/i.test(hid)) { targetDesk = 'desk2'; hid = hid.slice(7).trim(); }
  else if (/^desk1::/i.test(hid)) { targetDesk = 'desk1'; hid = hid.slice(7).trim(); }
  return getSlot(targetDesk).handoff(hid);
}

function cleanChartBars(raw, maxLen) {
  if (!Array.isArray(raw) || !raw.length) return [];
  const byT = new Map();
  for (const b of raw) {
    if (!b) continue;
    const t = Number(b.t), o = Number(b.o), h = Number(b.h), l = Number(b.l), c = Number(b.c), v = Number(b.v) || 0;
    if (!Number.isFinite(t) || !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) continue;
    if (o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
    byT.set(t, { t, o, h: Math.max(h, o, c), l: Math.min(l, o, c), c, v: Math.max(0, v) });
  }
  const sorted = [...byT.values()].sort((a, b) => a.t - b.t);
  return maxLen > 0 ? sorted.slice(-maxLen) : sorted;
}

async function chart(symbol, tf) {
  const sym = String(symbol || '').trim() || 'NVDA';
  const wantTf = ['5s', '15s', '1m', '5m'].includes(tf) ? tf : '1m';
  try {
    const mkt = harness.ctx.market();
    const marketOpen = typeof mkt.isMarketOpen === 'function' ? mkt.isMarketOpen(sym) : true;
    const subSec = wantTf === '5s' ? 5 : wantTf === '15s' ? 15 : 0;

    if (subSec && typeof mkt.barsSec === 'function') {
      const rSub = await mkt.barsSec(sym, subSec, subSec === 5 ? 45 : 120, subSec === 5 ? 900 : 1800).catch(() => null);
      if (rSub && rSub.ok && Array.isArray(rSub.bars) && rSub.bars.length) {
        const bars = cleanChartBars(rSub.bars, 540);
        if (bars.length) {
          const livePrice = Number.isFinite(Number(rSub.livePrice)) ? Number(rSub.livePrice) : bars[bars.length - 1].c;
          return { ok: true, symbol: sym, timeframe: wantTf, bars, livePrice, marketOpen: rSub.marketOpen !== false && marketOpen };
        }
      }
    }

    let bars = [];
    let timeframe = wantTf === '5m' ? '5m' : '1m';
    const [rPrimary, tick] = await Promise.all([
      timeframe === '5m'
        ? (mkt.bars5 ? mkt.bars5(sym).catch(() => null) : Promise.resolve(null))
        : (mkt.bars1 ? mkt.bars1(sym, marketOpen ? 600 : 7200, marketOpen ? 8000 : 20000).catch(() => null) : Promise.resolve(null)),
      typeof mkt.liveTick === 'function' ? mkt.liveTick(sym).catch(() => null) : Promise.resolve(null),
    ]);

    if (rPrimary && rPrimary.ok && Array.isArray(rPrimary.bars)) {
      bars = cleanChartBars(rPrimary.bars, timeframe === '5m' ? 720 : 600);
    }

    // Pre-market / just-after-open / weekend safety: if 1m returned too few bars (< 45), widen to 5-day 1m history
    if (timeframe === '1m' && bars.length < 45 && mkt.bars1) {
      const rWide = await mkt.bars1(sym, 7200, 20000).catch(() => null);
      if (rWide && rWide.ok && Array.isArray(rWide.bars)) {
        const wideBars = cleanChartBars(rWide.bars, 600);
        if (wideBars.length > bars.length) bars = wideBars;
      }
    }

    // Final fallback to 5m history ONLY if 1m truly returned almost nothing
    if (timeframe === '1m' && bars.length < 8 && mkt.bars5) {
      const r5 = await mkt.bars5(sym).catch(() => null);
      if (r5 && r5.ok && Array.isArray(r5.bars) && r5.bars.length) {
        bars = cleanChartBars(r5.bars, 720);
        timeframe = '5m';
      }
    }

    if (bars.length && tick && marketOpen && typeof mkt.syncLiveBar === 'function') {
      const tfMs = timeframe === '5m' ? 300000 : 60000;
      bars = cleanChartBars(mkt.syncLiveBar(bars, tfMs, tick, marketOpen), timeframe === '5m' ? 720 : 600);
    }

    const livePrice = (tick && Number.isFinite(tick.p) && tick.p > 0)
      ? tick.p
      : (bars.length ? bars[bars.length - 1].c : null);

    return { ok: true, symbol: sym, timeframe, bars, livePrice, marketOpen };
  } catch (e) {
    return { ok: false, symbol: sym, bars: [], error: String((e && e.message) || e) };
  }
}

function status() {
  const d1 = slot1.statusOf();
  const d2 = slot2.statusOf();
  return { ...d1, second: d2 };
}

module.exports = {
  start,
  stop,
  pause,
  resume,
  restart,
  sellNow,
  livePositions,
  setGoal,
  setMaxLoss,
  setJevLoopSec,
  setAggression,
  setAgentModel,
  clearErrors,
  availableModels,
  status,
  handoffs,
  handoff,
  chart,
  _slots: () => ({ desk1: slot1, desk2: slot2 }),
  setSender: (fn) => { send = typeof fn === 'function' ? fn : () => {}; },
};
