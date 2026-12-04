'use strict';
// The desk's own state, owned by code: mode, risk state, today's counters, blackouts, alarms and setups.
// Agents can only make it more careful: blackouts are added or extended (never shortened or removed), and the
// risk state only moves down (ACTIVE -> REDUCING -> HALTED). A new Berlin day resets the counters and the risk
// state (strategy §4: daily counters reset at 00:00 Europe/Berlin). Saved as one JSON file after each change.

const { berlin } = require('./rulebook.cjs');
const paper = require('./paper.cjs');

const RISK = ['ACTIVE', 'REDUCING', 'HALTED'];
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function tradeRealizedPnl(p) {
  if (!p || p.status !== 'closed') return 0;
  if (p.mode === 'paper' && p.broker) {
    if (p.broker.skipped || !(Number(p.broker.filled_qty) > 0)) return 0;
    const brokerPnl = paper.actualPnlOf(p);
    if (brokerPnl !== null) return brokerPnl;
  }
  if (Number.isFinite(Number(p.actualClosePnl))) return r2(p.actualClosePnl);
  if (Number.isFinite(Number(p.estimatedClosePnl))) return r2(p.estimatedClosePnl);
  return 0;
}

function inCurrentSession(p, startedAt) {
  if (!p || p.status !== 'closed') return false;
  if (!Number.isFinite(Number(startedAt)) || Number(startedAt) <= 0) return true;
  const closedMs = Date.parse(p.closed_at || 0);
  return Number.isFinite(closedMs) && closedMs >= Number(startedAt);
}

function fresh(day, prev) {
  const g = prev && Number.isFinite(Number(prev.goal)) && Number(prev.goal) > 0 ? Number(prev.goal) : 250;
  const ml = prev && Number.isFinite(Number(prev.maxLoss)) && Number(prev.maxLoss) > 0 ? Number(prev.maxLoss) : 150;
  const jls = prev && Number.isFinite(Number(prev.jevLoopSec)) ? Math.max(1, Math.min(60, Math.round(Number(prev.jevLoopSec)))) : 10;
  const agg = prev && ['low', 'medium', 'high'].includes(prev.aggression) ? prev.aggression : 'medium';
  const am = prev && prev.agentModels && typeof prev.agentModels === 'object' ? { ...prev.agentModels } : {};
  // A new day resets the counters, not the book: a trade still open carries over, or the desk would forget a position
  // Alpaca still holds and never manage or close it. (Closed trades stay behind so yesterday's P&L never counts today.)
  const carried = prev && Array.isArray(prev.observed) ? prev.observed.filter((p) => p && p.status === 'open') : [];
  const mode = prev && prev.mode === 'paper' ? 'paper' : 'observe';
  return { day, mode, paused: false, risk: 'ACTIVE', riskWhy: '', goal: g, maxLoss: ml, jevLoopSec: jls, aggression: agg, agentModels: am, sessionPnl: 0, archivedSessionPnl: 0, sessionStartedAt: null, pnlSeries: [], trades: 0, tradeTimestamps: [], consecutiveLosses: 0, cooldownUntil: 0, takes: [], blackouts: [], alarms: [], halts: [], setups: [], observed: carried };
}

function reconcileState(st, { rebuildSeriesOnLargeDrift = false } = {}) {
  if (!st || typeof st !== 'object') return false;
  let dirty = false;
  const obs = Array.isArray(st.observed) ? st.observed : [];
  for (let i = 0; i < obs.length; i++) {
    const p = obs[i];
    if (!p || p.status !== 'closed' || p.mode !== 'paper' || !p.broker) continue;
    const rec = p.broker;
    if (rec.skipped || !(Number(rec.filled_qty) > 0)) {
      if (p.actualClosePnl !== 0 || p.estimatedClosePnl !== 0 || p.closedUnits !== 0 || !p.exitFillSynced) {
        obs[i] = { ...p, actualClosePnl: 0, estimatedClosePnl: 0, closedUnits: 0, exitFillSynced: true };
        dirty = true;
      }
      continue;
    }
    const exited = paper.actualExitOf(rec);
    const exactPnl = paper.actualPnlOf(p);
    if (exited && exactPnl !== null) {
      const wantSync = exited.terminal === true;
      if (p.actualClosePnl !== exactPnl || p.exit !== exited.price || p.closedUnits !== exited.qty || p.exitFillSynced !== wantSync) {
        obs[i] = {
          ...p,
          exit: exited.price,
          closedUnits: exited.qty,
          actualClosePnl: exactPnl,
          exitFillSynced: wantSync,
        };
        dirty = true;
      }
    }
  }
  const archived = Number.isFinite(Number(st.archivedSessionPnl)) ? Number(st.archivedSessionPnl) : 0;
  const sessionTrades = obs.filter((p) => inCurrentSession(p, st.sessionStartedAt));
  let sum = archived;
  for (const p of sessionTrades) sum += tradeRealizedPnl(p);
  const exactSessionPnl = r2(sum);
  const drift = Math.abs((Number(st.sessionPnl) || 0) - exactSessionPnl);
  if (st.sessionPnl !== exactSessionPnl) {
    st.sessionPnl = exactSessionPnl;
    const hasOpen = obs.some((p) => p && p.status === 'open');
    if (rebuildSeriesOnLargeDrift && !hasOpen && archived === 0 && drift > 0.5 && sessionTrades.length) {
      const sorted = sessionTrades
        .filter((p) => !(p.mode === 'paper' && p.broker && (p.broker.skipped || !(Number(p.broker.filled_qty) > 0))))
        .sort((a, b) => (Date.parse(a.closed_at || 0) || 0) - (Date.parse(b.closed_at || 0) || 0));
      const t0 = Number(st.sessionStartedAt) || (sorted[0] ? Date.parse(sorted[0].opened_at || sorted[0].closed_at) : Date.now());
      const series = [{ t: t0, pnl: 0, realized: 0, unrealized: 0, event: 'start' }];
      let cum = 0;
      for (const p of sorted) {
        const dp = tradeRealizedPnl(p);
        cum = r2(cum + dp);
        const tc = Date.parse(p.closed_at || 0) || t0;
        series.push({ t: tc, pnl: cum, realized: cum, unrealized: 0, event: 'sell', symbol: p.instrument });
      }
      st.pnlSeries = series;
    } else if (Array.isArray(st.pnlSeries) && st.pnlSeries.length) {
      const last = st.pnlSeries[st.pnlSeries.length - 1];
      const unr = Number(last.unrealized) || 0;
      st.pnlSeries[st.pnlSeries.length - 1] = {
        ...last,
        realized: exactSessionPnl,
        pnl: r2(exactSessionPnl + unr),
      };
    }
    dirty = true;
  }
  return dirty;
}

function createState({ now = Date.now, load = () => null, save = () => {} } = {}) {
  let s = null;
  function cur() {
    const day = berlin(now()).day;
    if (!s) {
      const x = load();
      s = x && x.day === day ? { ...fresh(day, x), ...x } : fresh(day, x);
      if (reconcileState(s, { rebuildSeriesOnLargeDrift: true })) persist();
    }
    if (s.day !== day) { s = fresh(day, s); persist(); }
    return s;
  }
  const persist = () => { try { save(s); } catch (e) {} };

  // Add a blackout or extend one it overlaps. Returns the blackout as it now stands.
  function addBlackout({ from, to, reason }, source) {
    const st = cur();
    const f = Date.parse(from), t = Date.parse(to);
    if (!Number.isFinite(f) || !Number.isFinite(t) || t <= f) return { ok: false, error: 'from and to must be times, from before to' };
    if (t - f > 12 * 3600000) return { ok: false, error: 'a blackout is at most 12 hours' };
    const hit = st.blackouts.find((b) => Date.parse(b.from) <= t && Date.parse(b.to) >= f);
    if (hit) {
      const nf = Math.min(f, Date.parse(hit.from)), nt = Math.max(t, Date.parse(hit.to));
      const grew = nf < Date.parse(hit.from) || nt > Date.parse(hit.to);
      hit.from = new Date(nf).toISOString(); hit.to = new Date(nt).toISOString();
      if (grew && reason && !hit.reason.includes(reason)) hit.reason = `${hit.reason}; ${String(reason).slice(0, 80)}`.slice(0, 200);
      persist();
      return { ok: true, blackout: { ...hit }, extended: grew };
    }
    const b = { from: new Date(f).toISOString(), to: new Date(t).toISOString(), reason: String(reason || '').slice(0, 160), source: String(source || 'desk') };
    st.blackouts.push(b);
    st.blackouts.sort((a, c) => a.from.localeCompare(c.from));
    persist();
    return { ok: true, blackout: { ...b }, added: true };
  }
  const inBlackout = (ms) => cur().blackouts.find((b) => Date.parse(b.from) <= ms && ms < Date.parse(b.to)) || null;

  // The risk state only moves down.
  function halt(to, reason, by) {
    const st = cur(), want = RISK.indexOf(String(to || ''));
    if (want < 1) return { ok: false, error: 'to must be REDUCING or HALTED' };
    if (want <= RISK.indexOf(st.risk)) return { ok: true, risk: st.risk, unchanged: true, note: `The desk is already ${st.risk}; it never moves back up by request.` };
    st.risk = RISK[want]; st.riskWhy = String(reason || '').slice(0, 200);
    st.halts.push({ at: new Date(now()).toISOString(), to: st.risk, reason: st.riskWhy, by: String(by || 'desk') });
    persist();
    return { ok: true, risk: st.risk };
  }

  function alarm(a) { const st = cur(); st.alarms.push({ at: new Date(now()).toISOString(), ...a }); st.alarms = st.alarms.slice(-30); persist(); }
  // Observe mode: a "take" is logged as the day's trade, so the one-trade rule holds as it would live.
  function take(candidateId, review) { const st = cur(); st.trades += 1; st.takes.push({ at: new Date(now()).toISOString(), candidate: candidateId, review }); persist(); }
  function setup(x) { const st = cur(); st.setups.push({ at: new Date(now()).toISOString(), ...x }); st.setups = st.setups.slice(-100); persist(); }
  function setupStatus(id, status, more) { const st = cur(); const x = st.setups.find((s) => s.id === id); if (x) { x.status = status; Object.assign(x, more || {}); persist(); } }

  // The desk's trades, opened on a take that passed the gate (in Paper mode each carries its broker record).
  function observe(pos) { const st = cur(); const i = st.observed.findIndex((p) => p.id === pos.id); if (i >= 0) st.observed[i] = pos; else st.observed.push(pos); persist(); }
  const openObserved = () => cur().observed.filter((p) => p.status === 'open');
  // One trade by id, as a copy (no clone of the whole state, which carries up to 2400 P&L points).
  const observedById = (id) => { const p = cur().observed.find((x) => x.id === id); return p ? JSON.parse(JSON.stringify(p)) : null; };
  const agentModels = () => JSON.parse(JSON.stringify(cur().agentModels || {}));

  // observe: simulated trades only; paper: each trade is also sent to the Alpaca paper account (desk/paper.cjs).
  function setMode(m) { const st = cur(); st.mode = m === 'paper' ? 'paper' : 'observe'; persist(); return st.mode; }
  function setGoal(amount) {
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) return { ok: false, error: 'Goal must be a positive number' };
    const st = cur();
    st.goal = Math.round(n * 100) / 100;
    persist();
    return { ok: true, goal: st.goal };
  }
  function setMaxLoss(amount) {
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) return { ok: false, error: 'Max loss must be a positive number' };
    const st = cur();
    st.maxLoss = Math.round(n * 100) / 100;
    persist();
    return { ok: true, maxLoss: st.maxLoss };
  }
  function setJevLoopSec(sec) {
    const n = Math.round(Number(sec));
    if (!Number.isFinite(n) || n < 1 || n > 60) return { ok: false, error: 'JEV loop must be between 1 and 60 seconds' };
    const st = cur();
    st.jevLoopSec = n;
    persist();
    return { ok: true, jevLoopSec: st.jevLoopSec };
  }
  function setAggression(level) {
    const v = String(level || '').toLowerCase();
    if (!['low', 'medium', 'high'].includes(v)) return { ok: false, error: 'Aggression must be low, medium, or high' };
    const st = cur();
    st.aggression = v;
    persist();
    return { ok: true, aggression: st.aggression };
  }
  function setAgentModel(agentId, model) {
    const id = String(agentId || '').trim();
    if (!id) return { ok: false, error: 'Missing agent id' };
    const st = cur();
    if (!st.agentModels || typeof st.agentModels !== 'object') st.agentModels = {};
    if (!model || (!model.id && !model.effort)) {
      delete st.agentModels[id];
    } else {
      st.agentModels[id] = {
        ...(model.id ? {
          group: String(model.group || 'api'),
          provider: String(model.provider || ''),
          id: String(model.id || ''),
          name: String(model.name || model.id || ''),
        } : {}),
        ...(model.effort ? { effort: String(model.effort) } : {}),
      };
    }
    persist();
    return { ok: true, agentModels: { ...st.agentModels } };
  }
  function addSessionPnl(delta) {
    const n = Number(delta);
    if (!Number.isFinite(n)) return;
    const st = cur();
    st.sessionPnl = Math.round(((Number(st.sessionPnl) || 0) + n) * 100) / 100;
    persist();
  }

  function reconcileSessionPnl() {
    const st = cur();
    const changed = reconcileState(st);
    if (changed) persist();
    return st.sessionPnl;
  }

  function recordPnl({ t, pnl, realized, unrealized, event, symbol } = {}) {
    const st = cur();
    if (!Array.isArray(st.pnlSeries)) st.pnlSeries = [];
    const ts = Number.isFinite(Number(t)) ? Number(t) : now();
    const val = Number.isFinite(Number(pnl)) ? Math.round(Number(pnl) * 100) / 100 : 0;
    const rel = Number.isFinite(Number(realized)) ? Math.round(Number(realized) * 100) / 100 : val;
    const unr = Number.isFinite(Number(unrealized)) ? Math.round(Number(unrealized) * 100) / 100 : 0;
    const last = st.pnlSeries[st.pnlSeries.length - 1];
    if (!event && last && Math.abs(ts - last.t) < 4000 && last.pnl === val) return;
    const pt = { t: ts, pnl: val, realized: rel, unrealized: unr };
    if (event) pt.event = String(event);
    if (symbol) pt.symbol = String(symbol);
    st.pnlSeries.push(pt);
    if (st.pnlSeries.length > 2400) {
      const first = st.pnlSeries[0];
      st.pnlSeries = [first, ...st.pnlSeries.slice(-2399)];
    }
    persist();
  }

  function setPaused(p) { const st = cur(); st.paused = Boolean(p); persist(); return st.paused; }
  function recordTradeOpen(ts) {
    const st = cur();
    if (!Array.isArray(st.tradeTimestamps)) st.tradeTimestamps = [];
    st.tradeTimestamps.push(Number.isFinite(Number(ts)) ? Number(ts) : now());
    st.tradeTimestamps = st.tradeTimestamps.slice(-50);
    persist();
  }
  function uncountTrade() {
    const st = cur();
    st.trades = Math.max(0, (Number(st.trades) || 0) - 1);
    if (Array.isArray(st.tradeTimestamps) && st.tradeTimestamps.length) st.tradeTimestamps.pop();
    persist();
  }
  function recordTradeOutcome(pnlUsd, { postCloseCooldownMs = 45000, consecutiveLossPauseMs = 4 * 60000 } = {}) {
    const st = cur();
    const t = now();
    const p = Number(pnlUsd) || 0;
    if (p < -0.05) {
      st.consecutiveLosses = (Number(st.consecutiveLosses) || 0) + 1;
      if (st.consecutiveLosses >= 3) {
        st.cooldownUntil = Math.max(Number(st.cooldownUntil) || 0, t + consecutiveLossPauseMs);
      } else {
        st.cooldownUntil = Math.max(Number(st.cooldownUntil) || 0, t + postCloseCooldownMs);
      }
    } else if (p > 0.05) {
      st.consecutiveLosses = 0;
      st.cooldownUntil = Math.max(Number(st.cooldownUntil) || 0, t + Math.round(postCloseCooldownMs * 0.5));
    } else {
      st.cooldownUntil = Math.max(Number(st.cooldownUntil) || 0, t + postCloseCooldownMs);
    }
    persist();
    return { consecutiveLosses: st.consecutiveLosses, cooldownUntil: st.cooldownUntil };
  }

  // Auto-reset consecutiveLosses once a mental-capital cooldown has finished so the desk resumes cleanly toward Goal.
  function clearExpiredCooldown(ts) {
    const st = cur();
    const t = Number.isFinite(Number(ts)) ? Number(ts) : now();
    if (st.cooldownUntil > 0 && t >= st.cooldownUntil) {
      let changed = false;
      if (st.consecutiveLosses >= 3) { st.consecutiveLosses = 0; changed = true; }
      st.cooldownUntil = 0;
      changed = true;
      if (changed) persist();
      return true;
    }
    return false;
  }

  // Compact state arrays (expired blackouts, old closed trades, old setups/alarms) so Desk Lead & state.json stay fast & lean.
  function compact({ nowMs } = {}) {
    const st = cur();
    const t = Number.isFinite(Number(nowMs)) ? Number(nowMs) : now();
    const before = {
      blackouts: (st.blackouts || []).length,
      observed: (st.observed || []).length,
      setups: (st.setups || []).length,
      takes: (st.takes || []).length,
      alarms: (st.alarms || []).length,
    };
    st.blackouts = (st.blackouts || []).filter((b) => {
      const end = Date.parse(b && b.to);
      return Number.isFinite(end) && end > t;
    });
    const openObs = (st.observed || []).filter((p) => p && (p.status === 'open' || (p.broker && !p.broker.skipped && !p.broker.flat)));
    const allClosedObs = (st.observed || []).filter((p) => p && !openObs.includes(p));
    const keepClosed = 40;
    if (allClosedObs.length > keepClosed) {
      const dropped = allClosedObs.slice(0, allClosedObs.length - keepClosed);
      for (const p of dropped) {
        if (inCurrentSession(p, st.sessionStartedAt)) {
          st.archivedSessionPnl = r2((Number(st.archivedSessionPnl) || 0) + tradeRealizedPnl(p));
        }
      }
    }
    const closedObs = allClosedObs.slice(-keepClosed);
    st.observed = [...closedObs, ...openObs];
    st.setups = (st.setups || []).slice(-25);
    st.takes = (st.takes || []).slice(-30);
    st.alarms = (st.alarms || []).slice(-10);
    if (st.cooldownUntil > 0 && t >= st.cooldownUntil) {
      if (st.consecutiveLosses >= 3) st.consecutiveLosses = 0;
      st.cooldownUntil = 0;
    }
    reconcileState(st);
    persist();
    return {
      before,
      after: {
        blackouts: st.blackouts.length,
        observed: st.observed.length,
        setups: st.setups.length,
        takes: st.takes.length,
        alarms: st.alarms.length,
      },
    };
  }

  function resetSession() {
    const st = cur();
    const ts = now();
    st.paused = false;
    st.risk = 'ACTIVE';
    st.riskWhy = '';
    st.sessionPnl = 0;
    st.archivedSessionPnl = 0;
    st.trades = 0;
    st.tradeTimestamps = [];
    st.consecutiveLosses = 0;
    st.cooldownUntil = 0;
    st.sessionStartedAt = ts;
    st.pnlSeries = [{ t: ts, pnl: 0, realized: 0, unrealized: 0, event: 'start' }];
    persist();
    return { ok: true };
  }

  const view = () => { const st = cur(); return JSON.parse(JSON.stringify(st)); };

  return { view, addBlackout, inBlackout, halt, alarm, take, setup, setupStatus, observe, openObserved, observedById, agentModels, setMode, setPaused, recordTradeOpen, uncountTrade, recordTradeOutcome, clearExpiredCooldown, compact, setGoal, setMaxLoss, setJevLoopSec, setAggression, setAgentModel, addSessionPnl, reconcileSessionPnl, recordPnl, resetSession, RISK };
}

module.exports = { createState, RISK, tradeRealizedPnl, reconcileState };
