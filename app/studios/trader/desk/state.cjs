'use strict';
// The desk's own state, owned by code: mode, risk state, today's counters, blackouts, alarms and setups.
// Agents can only make it more careful: blackouts are added or extended (never shortened or removed), and the
// risk state only moves down (ACTIVE -> REDUCING -> HALTED). A new Berlin day resets the counters and the risk
// state (strategy §4: daily counters reset at 00:00 Europe/Berlin). Saved as one JSON file after each change.

const { berlin } = require('./rulebook.cjs');

const RISK = ['ACTIVE', 'REDUCING', 'HALTED'];

function fresh(day) {
  return { day, mode: 'observe', risk: 'ACTIVE', riskWhy: '', trades: 0, takes: [], blackouts: [], alarms: [], halts: [], setups: [], observed: [] };
}

function createState({ now = Date.now, load = () => null, save = () => {} } = {}) {
  let s = null;
  function cur() {
    const day = berlin(now()).day;
    if (!s) { const x = load(); s = x && x.day === day ? { ...fresh(day), ...x } : fresh(day); }
    if (s.day !== day) { s = fresh(day); persist(); }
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

  // Observed (simulated) trades in Observe mode, opened on a take that passed the gate.
  function observe(pos) { const st = cur(); const i = st.observed.findIndex((p) => p.id === pos.id); if (i >= 0) st.observed[i] = pos; else st.observed.push(pos); persist(); }
  const openObserved = () => cur().observed.filter((p) => p.status === 'open');

  const view = () => { const st = cur(); return JSON.parse(JSON.stringify(st)); };

  return { view, addBlackout, inBlackout, halt, alarm, take, setup, setupStatus, observe, openObserved, RISK };
}

module.exports = { createState, RISK };
