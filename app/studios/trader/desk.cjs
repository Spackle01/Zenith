'use strict';
// Trader desk: which agents are switched on, and the replay that plays through the engine step by step.
// The Trader panes (IPC `trader:desk`) and the admin agent's tools (harness.cjs) both act through this module,
// so what the screen shows and what the admin reports never disagree. Paper only, and nothing here places orders:
// inside the Rust engine they come from the rules engine after the risk gate (rules mode, the default) or from the
// scripted test order (demo mode).
const fs = require('node:fs');
const path = require('node:path');
const rust = require('../../rust-bridge.cjs');

// The six agents of plan file 03 §3, some with two jobs. The admin is the chat column's agent: always on, never
// trades. The five desk agents are roadmap phase 3: switching one on arms it, it does no work yet.
const job = (a) => ({ ...a, does: a.jobs.join(' · ') });
const ADMIN = job({ id: 'admin', name: 'Admin', fixed: true, jobs: ['Runs the desk for you: agents, replays, status', 'Explains trades, skips, the plan and the journal'] });
const AGENTS = [
  { id: 'lead', name: 'Desk Lead', jobs: ['Session plan from the chart and news reads', 'In a trade: hold, tighten or close on an alarm'] },
  { id: 'chart', name: 'Chart Analyst', jobs: ['Zones and ranked scenarios before each window', 'Re-reads when a scenario breaks'] },
  { id: 'news', name: 'News Analyst', jobs: ['Calendar and headlines before the window', 'Judges flagged headlines live; can only add blackouts'] },
  { id: 'reviewer', name: 'Signal Reviewer', jobs: ['Reviews the best setup of a bar with a bear case', 'Makes the call: its take is the proposal'] },
  { id: 'journal', name: 'Journal Reviewer', jobs: ['Journal and compliance after each window', 'Overnight: replays of skipped setups, digests, scores'] },
].map(job);
// The deterministic core (plan file 03 §2). `built: false` parts are later phases.
const CORE = [
  { id: 'data', name: 'Market data', built: true, does: 'Trades in time order (replay files now, live feed later).' },
  { id: 'bars', name: 'Bars & profile', built: true, does: '1m / 5m / 15m / 1h bars, footprint, daily volume profile.' },
  { id: 'rules', name: 'Rules engine', built: true, does: 'Zones, FVGs and levels; on each 5-minute close: candle 1 in a zone, a strong candle 2, stop, target, R:R.' },
  { id: 'risk', name: 'Risk gate', built: true, does: 'Rebuilds and sizes the ticket in code, checks every limit, PASS or BLOCK with the reasons.' },
  { id: 'oms', name: 'Order manager', built: true, does: 'Brackets, 2 s protection check, order state machine.' },
  { id: 'paper', name: 'Zenith Paper', built: true, does: 'Simulated broker: latency, queue, slippage, fees.' },
  { id: 'manager', name: 'Trade manager', built: true, does: 'Break-even, lock and time exit.' },
  { id: 'audit', name: 'Audit log', built: true, does: 'Hash-chained record of every step.' },
];
const SPEEDS = [1, 10, 60, 300, 1200];
const MODES = ['rules', 'demo'];
// Seed 67 is a synthetic day on which the rules find a setup that passes the gate (most days' setups are skipped).
const DEFAULT_SEED = { rules: 67, demo: 42 };
const TICK_MS = 250;
const LOG_MAX = 300;

let agentsOn = null;
let timer = null;
let instruments = null;
const log = [];
const run = {
  status: 'idle', // idle | running | paused | done | error
  mode: 'rules', // rules = rules engine + risk gate; demo = the phase 1 scripted test order
  id: 0, speed: 60, date: '', seed: 0, label: '', contract: '', root: '', name: '', exchange: '',
  tickSize: 0.25, decimals: 2, tickValueCents: 125,
  clock: 0, clockBerlin: '', firstTs: 0, lastTs: 0,
  summary: null, orders: [], tradingState: '', plan: null, error: '',
  fills: [], trades: [], open: null,
  features: null, // rules mode: zones, levels, FVGs, setups and gate verdicts (trader.replay.features)
};

// ---------- persistence (only the on/off switches) ----------
function userData() {
  try { return require('electron').app.getPath('userData'); } catch { return ''; }
}
function deskFile() {
  const base = userData();
  return base ? path.join(base, 'trader', 'desk.json') : '';
}
function loadAgents() {
  if (agentsOn) return agentsOn;
  agentsOn = {};
  try {
    const raw = JSON.parse(fs.readFileSync(deskFile(), 'utf8'));
    for (const a of AGENTS) agentsOn[a.id] = raw && raw.agents && raw.agents[a.id] === true;
  } catch {
    for (const a of AGENTS) agentsOn[a.id] = false;
  }
  return agentsOn;
}
function saveAgents() {
  const f = deskFile();
  if (!f) return;
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ agents: agentsOn }, null, 2));
  } catch {}
}

// ---------- updates to the window ----------
function emit(payload) {
  let wins = [];
  try { wins = require('electron').BrowserWindow.getAllWindows(); } catch { return; }
  for (const w of wins) {
    try { if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('trader:desk', payload); } catch {}
  }
}

// ---------- event texts ----------
const px = (ticks) => (ticks == null ? '' : (Number(ticks) * run.tickSize).toFixed(run.decimals));
// bracket legs end in -E / -S / -T; the trade manager's flatten orders look like MESZ6-X1-paper
const shortId = (id) => { const s = String(id || ''); return /-X\d+(-|$)/.test(s) ? 'X' : s.replace(/^.*-c\d+-a\d+-/, ''); };
const legName = { E: 'entry', S: 'stop', T: 'target', X: 'exit' };
const orderName = (id) => legName[shortId(id)] || shortId(id) || 'order';
const dollars = (cents) => `$${(Math.abs(Number(cents) || 0) / 100).toFixed(2)}`;
const dir = (side) => (side === 'buy' ? 'long' : 'short');
function zoneText(id) {
  const z = ((run.features && run.features.zones) || []).find((x) => x.id === id);
  return z ? `${id} (${px(z.low)}–${px(z.high)})` : String(id || '');
}

// The rules engine and the risk gate (rules mode).
function compactRules(ev, out) {
  const kind = ev._kind;
  if (kind === 'setup') {
    switch (ev.state) {
      case 'touch': return out(`Price touched zone ${zoneText(ev.zone)}`, { edge: 'bars>rules' });
      case 'candle1': return out(`Candle 1 closed inside ${zoneText(ev.zone)}: watching for a ${dir(ev.side)}`, { edge: 'bars>rules' });
      case 'reset': return out(`${ev.zone}: setup reset, ${ev.why}`, { node: 'rules' });
      case 'fvg': {
        const bits = [];
        if ((ev.created || []).length) bits.push(`${ev.created.join(', ')} opened`);
        if ((ev.filled || []).length) bits.push(`${ev.filled.join(', ')} filled`);
        return out(`FVG ${bits.join(', ')}`, { node: 'rules' });
      }
      default: return out(`Setup: ${ev.state}`, { node: 'rules' });
    }
  }
  if (kind === 'candidate') {
    if (ev.skip) return out(`Setup #${ev.id} ${dir(ev.side)} at ${ev.zone_id} skipped: ${ev.skip}`, { node: 'rules' });
    return out(`Setup #${ev.id}: ${dir(ev.side)} at ${ev.zone_id}, entry ${px(ev.entry_ref)}, stop ${px(ev.stop)}, target ${px(ev.target)}, R:R ${Number(ev.rr).toFixed(2)}`, { edge: 'rules>risk' });
  }
  if (kind === 'ranking') return out(`Ranking: ${ev.reason}`, { node: 'rules' });
  if (kind === 'risk_verdict') {
    const t = ev.ticket || {};
    if (ev.verdict === 'PASS') {
      return out(`Risk gate PASS #${ev.candidate_id}: ${t.side} ${t.qty} @ ${px(t.entry)}, stop ${px(t.stop)} (${t.stop_ticks} ticks), target ${px(t.target)}, ${dollars(t.money_at_risk_cents)} at risk`, { edge: 'risk>oms', tone: 'good' });
    }
    return out(`Risk gate BLOCK #${ev.candidate_id}: ${(ev.reasons || []).map((r) => r.code).join(', ')}`, { node: 'risk', tone: 'bad' });
  }
  if (kind === 'signal_expired') return out('Signal expired: the entry did not fill within a minute and is cancelled (no chasing)', { edge: 'oms>paper' });
  return null;
}
const RULE_KINDS = new Set(['setup', 'candidate', 'ranking', 'risk_verdict', 'signal_expired']);

function compact(ev) {
  const kind = ev && ev._kind;
  const ts = Number(ev && ev._ts) || run.clock;
  const out = (text, extra) => ({ ts, kind, text, ...extra });
  if (kind === 'oms') {
    switch (ev.kind) {
      case 'order_submitted': {
        const o = ev.order || {};
        const price = o.limit != null ? ` @ ${px(o.limit)}` : o.trigger != null ? ` stop ${px(o.trigger)}` : '';
        return out(`Order sent: ${o.leg} ${o.side} ${o.qty}${price}`, { edge: 'oms>paper' });
      }
      case 'order_status':
        return out(`${orderName(ev.id)}: ${ev.from} → ${ev.to}${ev.reason ? ` (${ev.reason})` : ''}`, { edge: 'paper>oms', tone: ev.to === 'rejected' ? 'bad' : '' });
      case 'order_activated': return out(`${orderName(ev.id)} is live`, { edge: 'paper>oms' });
      case 'order_modified': {
        const c = ev.change || {};
        const what = c.trigger != null ? `moved to ${px(c.trigger)}` : c.limit != null ? `limit moved to ${px(c.limit)}` : c.qty != null ? `qty now ${c.qty}` : 'changed';
        return out(`${orderName(ev.id)} ${what}`, { edge: 'paper>oms' });
      }
      case 'fill': {
        const f = ev.fill || {};
        return out(`Fill: ${orderName(f.order_id)} ${f.side} ${f.qty} @ ${px(f.price)} · position ${ev.position_after}`, { edge: 'paper>oms', tone: 'fill', fill: { ts: f.ts, side: f.side, qty: Number(f.qty) || 0, price: f.price, leg: orderName(f.order_id) } });
      }
      case 'protection_confirmed': return out(`Stop and target confirmed after ${ev.after_ms} ms`, { node: 'oms', tone: 'good' });
      case 'protection_failed': return out(`Protection failed: ${ev.reason}`, { node: 'oms', tone: 'bad' });
      case 'flatten': return out(`Flatten: ${ev.reason}`, { edge: 'oms>paper', tone: 'bad' });
      case 'state_changed': return out(`Trading state ${ev.from} → ${ev.to}: ${ev.reason}`, { node: 'oms', tone: ev.to === 'ACTIVE' ? 'good' : 'bad' });
      case 'denied': return out(`Denied ${ev.code}: ${ev.detail}`, { node: 'oms', tone: 'bad' });
      case 'alarm': return out(`Alarm ${ev.code}: ${ev.detail}`, { node: 'oms', tone: 'bad' });
      case 'disconnected': return out('Broker disconnected', { node: 'paper', tone: 'bad' });
      case 'reconciled': return out(`Reconciled with the broker${(ev.fixes || []).length ? `: ${ev.fixes.join('; ')}` : ''}`, { edge: 'paper>oms' });
      case 'duplicate_execution': return out(`Duplicate fill ignored (${ev.exec_id})`, { node: 'oms', tone: 'bad' });
      default: return out(String(ev.kind || 'order event'), { node: 'oms' });
    }
  }
  if (RULE_KINDS.has(kind)) return compactRules(ev, out);
  if (kind === 'manager') {
    const what = ev.new_stop != null ? `, stop to ${px(ev.new_stop)}` : '';
    return out(`Trade manager: ${String(ev.action || '').replace(/_/g, ' ')}${what}${ev.denied ? ` (denied: ${ev.denied})` : ''}`, { edge: 'manager>oms', tone: ev.denied ? 'bad' : '' });
  }
  if (kind === 'action') {
    if (ev.action === 'bracket') return out(`Test order: ${ev.side} ${ev.qty}, stop ${ev.stop_ticks} / target ${ev.target_ticks} ticks`, { edge: 'test>oms' });
    return out(`Scheduled: ${String(ev.action || '').replace(/_/g, ' ')}`, { node: 'oms' });
  }
  if (kind === 'action_skipped') return out(`Skipped: ${ev.reason || ''}`, { node: 'oms' });
  if (kind === 'data_health') return out(`Market data: ${String(ev.status || '').replace(/_/g, ' ')}`, { node: 'data', tone: 'bad' });
  if (kind === 'reconcile') return out('Reconciling with the broker', { edge: 'oms>paper' });
  return out(String(kind || 'event'), {});
}

// Round trips from the fills, for the per-trade plus/minus list. The engine's summary stays the source for totals.
function applyFills(items) {
  for (const it of items) {
    const f = it.fill;
    if (!f || !f.qty) continue;
    run.fills.push(f);
    if (f.leg === 'entry') {
      if (run.open && run.open.side === f.side) {
        const qty = run.open.qty + f.qty;
        run.open = { side: f.side, qty, price: (run.open.price * run.open.qty + f.price * f.qty) / qty, ts: run.open.ts };
      } else {
        run.open = { side: f.side, qty: f.qty, price: f.price, ts: f.ts };
      }
      continue;
    }
    if (!run.open) continue;
    const qty = Math.min(f.qty, run.open.qty);
    const ticks = (f.price - run.open.price) * (run.open.side === 'buy' ? 1 : -1) * qty;
    run.trades.push({ ts: f.ts, opened: run.open.ts, side: run.open.side, qty, entry: run.open.price, exit: f.price, by: f.leg, ticks, cents: Math.round(ticks * run.tickValueCents) });
    run.open.qty -= qty;
    if (run.open.qty <= 0) run.open = null;
  }
}

function remember(items) {
  for (const it of items) log.push(it);
  if (log.length > LOG_MAX) log.splice(0, log.length - LOG_MAX);
}

// ---------- state ----------
function agentList() {
  const on = loadAgents();
  return [{ ...ADMIN, kind: 'agent', built: true, on: true }, ...AGENTS.map((a) => ({ ...a, kind: 'agent', built: false, on: Boolean(on[a.id]) }))];
}
function coreList() {
  const live = run.status === 'running';
  return CORE.map((c) => ({ ...c, kind: 'core', running: live && c.built }));
}
function runView() {
  const { status, mode, id, speed, date, seed, label, contract, root, name, exchange, tickSize, decimals, tickValueCents, clock, clockBerlin, firstTs, lastTs, summary, orders, tradingState, plan, error, fills, trades, open, features } = run;
  return { status, mode, id, speed, date, seed, label, contract, root, name, exchange, tickSize, decimals, tickValueCents, clock, clockBerlin, firstTs, lastTs, summary, orders, tradingState, plan, error, fills, trades, open, features };
}
function snapshot() {
  return { agents: agentList(), core: coreList(), run: runView(), events: log.slice(-120), speeds: SPEEDS };
}
const pushState = (extra) => emit({ type: 'state', state: snapshot(), ...(extra || {}) });

// ---------- agents ----------
function setAgent(id, on) {
  const want = String(id || '').trim().toLowerCase();
  const all = loadAgents();
  if (want === ADMIN.id || want === ADMIN.name.toLowerCase()) return { ok: false, error: 'The admin is this chat and always on; only the five desk agents switch.' };
  const ids = want === 'all' ? AGENTS.map((a) => a.id) : AGENTS.filter((a) => a.id === want || a.name.toLowerCase() === want).map((a) => a.id);
  if (!ids.length) return { ok: false, error: `Unknown agent "${id}". Desk agents: ${AGENTS.map((a) => a.id).join(', ')}, or all.` };
  for (const a of ids) all[a] = Boolean(on);
  saveAgents();
  pushState();
  return { ok: true, agents: agentList().filter((a) => ids.includes(a.id)).map((a) => ({ id: a.id, name: a.name, on: a.on })), note: 'The desk agents are roadmap phase 3; switched on, they are armed but do no work yet.' };
}

// ---------- replay ----------
async function instrumentFor(contract) {
  if (!instruments) {
    try { instruments = (await rust.call('trader.instruments', {})).instruments || []; } catch { instruments = []; }
  }
  return instruments.find((i) => String(contract || '').startsWith(i.root)) || null;
}

function stopTimer() {
  if (timer) clearTimeout(timer);
  timer = null;
}

async function closeSession() {
  stopTimer();
  if (run.id) {
    try { await rust.call('trader.replay.close', { id: run.id }); } catch {}
  }
  run.id = 0;
}

function auditDir() {
  const base = userData();
  return base ? path.join(base, 'trader', 'replays') : '';
}

async function loadFeatures(id) {
  if (run.mode !== 'rules' || !id) return null;
  try { return await rust.call('trader.replay.features', { id }); } catch { return null; }
}

async function startReplay(opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(o.date || '')) ? String(o.date) : '2026-12-01';
  const mode = MODES.includes(String(o.mode)) ? String(o.mode) : 'rules';
  const seed = Math.max(1, Math.floor(Number(o.seed) || DEFAULT_SEED[mode]));
  const speed = SPEEDS.includes(Number(o.speed)) ? Number(o.speed) : run.speed || 60;
  await closeSession();
  log.length = 0;
  Object.assign(run, { status: 'idle', mode, date, seed, speed, error: '', summary: null, orders: [], plan: null, tradingState: '', clock: 0, clockBerlin: '', fills: [], trades: [], open: null, features: null });
  try {
    const where = auditDir();
    const how = mode === 'rules' ? { strategy: 'rules' } : { demo: true };
    const opened = await rust.call('trader.replay.open', { source: { kind: 'synthetic', date, seed }, ...how, ...(where ? { auditDir: where } : {}) });
    const sm = opened.summary || {};
    const inst = await instrumentFor(sm.contract);
    Object.assign(run, {
      id: opened.id, label: sm.label || '', contract: sm.contract || '', root: inst ? inst.root : '',
      name: inst ? inst.name || '' : '', exchange: inst ? inst.exchange || '' : '',
      tickSize: inst ? Number(inst.tick_size) || 0.25 : 0.25, decimals: inst ? Number(inst.price_decimals) || 2 : 2,
      tickValueCents: inst ? Number(inst.tick_value_cents) || 125 : 125,
      firstTs: opened.firstTs || 0, lastTs: opened.lastTs || 0, clock: sm.clock || 0, clockBerlin: sm.clock_berlin || '',
      summary: sm, plan: opened.plan || null, status: 'running',
    });
    run.features = await loadFeatures(opened.id);
  } catch (e) {
    Object.assign(run, { status: 'error', error: String((e && e.message) || e) });
    pushState({ reset: true });
    return { ok: false, error: run.error };
  }
  pushState({ reset: true });
  timer = setTimeout(stepOnce, 50);
  return { ok: true, run: brief() };
}

async function stepOnce() {
  timer = null;
  if (run.status !== 'running' || !run.id) return;
  const id = run.id;
  try {
    const r = await rust.call('trader.replay.step', { id, byMs: TICK_MS * run.speed });
    const st = await rust.call('trader.replay.state', { id });
    if (run.id !== id) return; // a new replay started meanwhile
    const step = r.step || {};
    const events = (step.events || []).map(compact);
    remember(events);
    applyFills(events);
    const fresh = run.mode === 'rules' && (step.done || events.some((e) => RULE_KINDS.has(e.kind))) ? await loadFeatures(id) : null;
    if (run.id !== id) return;
    if (fresh) run.features = fresh;
    Object.assign(run, {
      clock: step.clock || run.clock, summary: st.summary || r.summary || run.summary,
      clockBerlin: (st.summary || r.summary || {}).clock_berlin || run.clockBerlin,
      orders: st.orders || [], tradingState: st.state || '',
    });
    const done = Boolean(step.done);
    if (done) run.status = 'done';
    emit({ type: 'tick', clock: run.clock, clockBerlin: run.clockBerlin, bars: step.bars || [], events, summary: run.summary, orders: run.orders, tradingState: run.tradingState, status: run.status, trades: run.trades, open: run.open, ...(fresh ? { features: fresh } : {}) });
    if (done) pushState();
  } catch (e) {
    Object.assign(run, { status: 'error', error: String((e && e.message) || e) });
    pushState();
    return;
  }
  if (run.status === 'running') timer = setTimeout(stepOnce, TICK_MS);
}

function control(action, arg) {
  const a = String(action || '');
  if (a === 'speed') {
    const s = Number(arg);
    if (!SPEEDS.includes(s)) return { ok: false, error: `Speed must be one of ${SPEEDS.join(', ')}.` };
    run.speed = s;
    pushState();
    return { ok: true, speed: s };
  }
  if (!run.id) return { ok: false, error: 'No replay is open. Start one first.' };
  if (a === 'pause') {
    if (run.status !== 'running') return { ok: false, error: `The replay is ${run.status}, not running.` };
    run.status = 'paused';
    stopTimer();
  } else if (a === 'resume') {
    if (run.status !== 'paused') return { ok: false, error: `The replay is ${run.status}, not paused.` };
    run.status = 'running';
    timer = setTimeout(stepOnce, 20);
  } else if (a === 'stop') {
    stopTimer();
    run.status = 'idle';
    closeSession().then(() => pushState());
    return { ok: true, run: brief() };
  } else {
    return { ok: false, error: `Unknown action "${a}" (pause, resume, stop or speed).` };
  }
  pushState();
  return { ok: true, run: brief() };
}

async function bars(tf) {
  if (!run.id) return { ok: true, bars: [], profile: null };
  try {
    const r = await rust.call('trader.replay.bars', { id: run.id, tf: String(tf || '5m') });
    return { ok: true, bars: r.bars || [], profile: r.profile || null };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

// The rules engine's setups and the gate's verdicts, short, for the admin agent.
function setupsBrief() {
  const f = run.features;
  if (!f) return null;
  const verdicts = new Map((f.verdicts || []).map((v) => [v.candidate_id, v]));
  return {
    rulebook: f.rulebook, proposedValues: (f.proposed || []).length, zones: (f.zones || []).length,
    openFvgs: (f.fvgs || []).filter((g) => g.status === 'open').length,
    setups: (f.candidates || []).map((c) => {
      const v = verdicts.get(c.id);
      return {
        id: c.id, at: c.ts_berlin, side: c.side, zone: c.zone_id, entry: px(c.entry_ref), stop: px(c.stop), target: px(c.target), rr: Number(Number(c.rr).toFixed(2)),
        ...(c.skip ? { skipped: c.skip } : {}), ...(v ? { gate: v.verdict, reasons: (v.reasons || []).map((r) => r.code), ...(v.ticket && v.verdict === 'PASS' ? { qty: v.ticket.qty, atRisk: dollars(v.ticket.money_at_risk_cents) } : {}) } : {}),
      };
    }),
  };
}

// A short view for the admin agent.
function brief() {
  const sm = run.summary || {};
  return {
    status: run.status, mode: run.mode, day: run.label, speed: `${run.speed}×`, clock: run.clockBerlin,
    tradingState: run.tradingState || sm.state || '', position: sm.position ?? 0,
    netCents: sm.net_cents ?? 0, realizedTicks: sm.realized_ticks ?? 0, feesCents: sm.fees_cents ?? 0,
    trades: run.trades.map((t) => ({ side: t.side, qty: t.qty, closedBy: t.by, ticks: t.ticks, cents: t.cents })),
    alarms: sm.alarms || [], ...(run.mode === 'rules' && run.features ? { rules: setupsBrief() } : {}), ...(run.error ? { error: run.error } : {}),
  };
}
function status() {
  return {
    env: 'paper',
    agents: agentList().map((a) => ({ id: a.id, name: a.name, on: a.on, jobs: a.jobs, ...(a.fixed ? { always_on: true } : { armed_only: true }) })),
    core: coreList().map((c) => ({ id: c.id, name: c.name, built: c.built, running: c.running })),
    replay: brief(),
    recent: log.slice(-8).map((e) => e.text),
  };
}

// IPC entry from the renderer.
async function handle(action, arg) {
  switch (String(action || '')) {
    case 'state': return { ok: true, state: snapshot() };
    case 'agent': return setAgent(arg && arg.id, arg && arg.on);
    case 'start': return startReplay(arg);
    case 'pause': case 'resume': case 'stop': return control(action);
    case 'speed': return control('speed', arg);
    case 'bars': return bars(arg);
    default: return { ok: false, error: `Unknown desk action: ${action}` };
  }
}

module.exports = { AGENTS, CORE, SPEEDS, MODES, handle, snapshot, status, setAgent, startReplay, control, bars, compact };
