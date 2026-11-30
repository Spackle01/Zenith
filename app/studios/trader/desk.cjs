'use strict';
// Trader desk: which agents are switched on and on which model, the replay that plays through the engine step by
// step, and the desk loop around it (roadmap phase 3, plan file 03 §4). The Trader panes (IPC `trader:desk`) and the
// admin agent's tools (harness.cjs) both act through this module, so what the screen shows and what the admin reports
// never disagree. Paper only. Nothing here prices an order: in a rules replay the engine holds each risk-gate PASS,
// the desk decides (plan check in code, the Signal Reviewer, the user in Propose mode), and the engine runs the gate
// once more and places the gate's own ticket. In demo mode the order is the scripted test order.
const fs = require('node:fs');
const path = require('node:path');
const rust = require('../../rust-bridge.cjs');
const agents = require('./agents.cjs');

// The six agents of plan file 03 §3, some with two jobs. The admin is the chat column's agent: always on, never
// trades. The five desk agents work in rules replays when switched on: prep (Chart and News Analyst, then the Desk
// Lead), the review of each gate PASS, and the journal at the window's end. The exit job and the live jobs come later.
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
// Who may send orders (plan file 04 §1): Auto-Paper sends a take by itself, Propose asks the user, Observe logs only.
const DESK_MODES = ['auto', 'propose', 'observe'];
const RUST_MODE = { auto: 'auto_paper', propose: 'propose', observe: 'observe' };
const APPROVAL_MS = 60_000;
// Seed 67 is a synthetic day on which the rules find a setup that passes the gate (most days' setups are skipped).
const DEFAULT_SEED = { rules: 67, demo: 42 };
const TICK_MS = 250;
const LOG_MAX = 300;

let agentsOn = null;
let models = null; // the user's model pick per desk agent: { lead: {group, provider, id, name} | null, ... }
let modelView = { options: [], roles: {} };
let deskAbort = new AbortController();
let approval = null; // { resolve, timer } while a proposal waits for the user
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
  deskMode: 'auto', desk: null,
};
const freshDesk = () => ({
  prep: 'off', // off | pending | running | done
  chart: null, news: null, plan: null, reviews: [], decisions: [], journal: null, journalFile: '',
  waiting: null, busy: '', thinking: {}, killed: false, killPending: false,
});
run.desk = freshDesk();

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
  models = {};
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(deskFile(), 'utf8')); } catch {}
  for (const a of AGENTS) {
    agentsOn[a.id] = Boolean(raw && raw.agents && raw.agents[a.id] === true);
    models[a.id] = agents.cleanRef(raw && raw.models && raw.models[a.id]);
  }
  if (raw && DESK_MODES.includes(raw.deskMode)) run.deskMode = raw.deskMode;
  return agentsOn;
}
function saveAgents() {
  const f = deskFile();
  if (!f) return;
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ agents: agentsOn, models, deskMode: run.deskMode }, null, 2));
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
  if (kind === 'awaiting_decision') return out(`Setup #${ev.candidate_id} waits for the desk`, { edge: 'risk>reviewer' });
  if (kind === 'decision') {
    const who = { reviewer: 'Signal Reviewer', user: 'you', rules: 'rules only', plan: 'session plan', deadline: 'deadline', kill: 'kill switch' }[ev.by] || ev.by;
    if (ev.take && ev.outcome === 'blocked') return out(`Desk took #${ev.candidate_id} (${who}), but the final gate check blocked it: ${(ev.reasons || []).map((r) => r.code).join(', ')}`, { node: 'risk', tone: 'bad' });
    if (ev.take) return out(`Desk takes #${ev.candidate_id} (${who}): the final gate check passed, bracket goes out`, { edge: 'reviewer>risk', tone: 'good' });
    return out(`Desk skips #${ev.candidate_id} (${who})${ev.note ? `: ${ev.note}` : ''}`, { node: ev.by === 'reviewer' ? 'reviewer' : 'risk' });
  }
  return null;
}
const RULE_KINDS = new Set(['setup', 'candidate', 'ranking', 'risk_verdict', 'signal_expired', 'awaiting_decision', 'decision']);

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
  const d = run.desk || {};
  return [
    { ...ADMIN, kind: 'agent', built: true, on: true, model: { name: 'the chat model', chosen: false } },
    ...AGENTS.map((a) => {
      const r = modelView.roles[a.id] || {};
      return {
        ...a, kind: 'agent', built: true, on: Boolean(on[a.id]), thinking: Boolean(d.thinking && d.thinking[a.id]),
        model: { name: r.primary ? r.primary.name : '', chosen: Boolean(r.chosen), ref: models[a.id] || null, backup: r.backup ? r.backup.name : '', defaultName: r.defaultModel ? r.defaultModel.name : '' },
      };
    }),
  ];
}
function coreList() {
  const live = run.status === 'running';
  return CORE.map((c) => ({ ...c, kind: 'core', running: live && c.built }));
}
function deskView() {
  const d = run.desk || freshDesk();
  const w = d.waiting;
  return {
    prep: d.prep, chart: d.chart, news: d.news, plan: d.plan, reviews: d.reviews, decisions: d.decisions, journal: d.journal, journalFile: d.journalFile,
    busy: d.busy, thinking: d.thinking, killed: d.killed,
    waiting: w ? { candidate: w.candidate, ticket: (w.verdict && w.verdict.ticket) || null, stage: w.stage, review: w.review || null, expiresAt: w.expiresAt || 0 } : null,
  };
}
function runView() {
  const { status, mode, deskMode, id, speed, date, seed, label, contract, root, name, exchange, tickSize, decimals, tickValueCents, clock, clockBerlin, firstTs, lastTs, summary, orders, tradingState, plan, error, fills, trades, open, features } = run;
  return { status, mode, deskMode, id, speed, date, seed, label, contract, root, name, exchange, tickSize, decimals, tickValueCents, clock, clockBerlin, firstTs, lastTs, summary, orders, tradingState, plan, error, fills, trades, open, features, desk: deskView() };
}
function snapshot() {
  return { agents: agentList(), core: coreList(), run: runView(), events: log.slice(-120), speeds: SPEEDS, deskModes: DESK_MODES, models: modelView.options };
}
const pushState = (extra) => emit({ type: 'state', state: snapshot(), ...(extra || {}) });
// The agents and the desk loop only: the panes update those without reloading the chart.
const pushDesk = () => emit({ type: 'desk', agents: agentList(), desk: deskView(), deskMode: run.deskMode, models: modelView.options });

// ---------- agents ----------
function setAgent(id, on) {
  const want = String(id || '').trim().toLowerCase();
  const all = loadAgents();
  if (want === ADMIN.id || want === ADMIN.name.toLowerCase()) return { ok: false, error: 'The admin is this chat and always on; only the five desk agents switch.' };
  const ids = want === 'all' ? AGENTS.map((a) => a.id) : AGENTS.filter((a) => a.id === want || a.name.toLowerCase() === want).map((a) => a.id);
  if (!ids.length) return { ok: false, error: `Unknown agent "${id}". Desk agents: ${AGENTS.map((a) => a.id).join(', ')}, or all.` };
  for (const a of ids) all[a] = Boolean(on);
  saveAgents();
  pushDesk();
  return { ok: true, agents: agentList().filter((a) => ids.includes(a.id)).map((a) => ({ id: a.id, name: a.name, on: a.on, model: a.model.name })), note: 'They work in rules replays: prep before the window, a review of each gate PASS, the journal at the end.' };
}

// ---------- models per agent ----------
// Recomputes which model each role runs on (the user's pick, else the role's default) and its backup.
async function refreshModels() {
  loadAgents();
  const list = await agents.options();
  const roles = {};
  for (const a of AGENTS) roles[a.id] = agents.resolveFrom(list, a.id, models[a.id]);
  modelView = { options: list, roles };
  return modelView;
}

async function setModel(id, ref) {
  const want = String(id || '').trim().toLowerCase();
  const a = AGENTS.find((x) => x.id === want || x.name.toLowerCase() === want);
  if (!a) return { ok: false, error: want === ADMIN.id ? 'The admin runs on the chat model; pick it in the chat column.' : `Unknown agent "${id}". Desk agents: ${AGENTS.map((x) => x.id).join(', ')}.` };
  loadAgents();
  let pick = null;
  if (ref && typeof ref === 'object') {
    const list = (await refreshModels()).options;
    pick = list.find((m) => agents.modelKey(m) === agents.modelKey(agents.cleanRef(ref))) || null;
    if (!pick) return { ok: false, error: 'That model is not connected. Connect it in Settings first.' };
  } else if (typeof ref === 'string' && ref.trim()) {
    const q = ref.trim().toLowerCase();
    const list = (await refreshModels()).options;
    pick = list.find((m) => m.id.toLowerCase() === q || m.name.toLowerCase() === q) || list.find((m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)) || null;
    if (!pick) return { ok: false, error: `No connected model matches "${ref}". Connected: ${list.map((m) => m.name).join(', ') || 'none'}.` };
  }
  models[a.id] = pick ? agents.cleanRef(pick) : null;
  saveAgents();
  await refreshModels();
  pushDesk();
  const r = modelView.roles[a.id] || {};
  return { ok: true, agent: a.id, model: r.primary ? r.primary.name : '', chosen: Boolean(pick), backup: r.backup ? r.backup.name : '' };
}

function setDeskMode(m) {
  const want = String(m || '').toLowerCase();
  if (!DESK_MODES.includes(want)) return { ok: false, error: `Desk mode must be one of ${DESK_MODES.join(', ')}.` };
  loadAgents();
  run.deskMode = want;
  saveAgents();
  pushDesk();
  return { ok: true, deskMode: want, note: run.id && run.status !== 'done' ? 'The running replay keeps its mode; the next one uses this.' : '' };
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

function abortDesk(answer = 'stopped') {
  try { deskAbort.abort(); } catch {}
  deskAbort = new AbortController();
  if (approval) approval.resolve(answer);
}

async function closeSession() {
  stopTimer();
  abortDesk();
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
  loadAgents();
  if (o.deskMode != null) {
    if (!DESK_MODES.includes(String(o.deskMode))) return { ok: false, error: `Desk mode must be one of ${DESK_MODES.join(', ')}.` };
    run.deskMode = String(o.deskMode);
    saveAgents();
  }
  await closeSession();
  log.length = 0;
  Object.assign(run, { status: 'idle', mode, date, seed, speed, error: '', summary: null, orders: [], plan: null, tradingState: '', clock: 0, clockBerlin: '', fills: [], trades: [], open: null, features: null, desk: freshDesk() });
  const on = loadAgents();
  if (mode === 'rules' && (on.chart || on.news || on.lead)) run.desk.prep = 'pending';
  refreshModels().then(() => pushDesk()).catch(() => {});
  try {
    const where = auditDir();
    const how = mode === 'rules' ? { strategy: 'rules', mode: RUST_MODE[run.deskMode], hold: run.deskMode !== 'observe' } : { demo: true };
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
  schedule(50);
  return { ok: true, run: brief() };
}

function schedule(ms) {
  stopTimer();
  timer = setTimeout(stepOnce, ms);
}

// The prep time (T-30 before the window opens) while prep is still due, else 0.
function prepDue() {
  const w = run.plan && run.plan.window;
  return run.mode === 'rules' && run.desk.prep === 'pending' && w && w.prep_ns ? Number(w.prep_ns) : 0;
}

let stepping = false;
async function stepOnce() {
  timer = null;
  if (stepping || run.status !== 'running' || !run.id || run.desk.busy) return;
  stepping = true;
  try {
    await stepBody();
  } finally {
    stepping = false;
  }
}

async function stepBody() {
  const id = run.id;
  try {
    const byMs = TICK_MS * run.speed;
    const prepAt = prepDue();
    const atPrep = Boolean(prepAt) && run.clock + byMs * 1e6 >= prepAt;
    const r = await rust.call('trader.replay.step', atPrep ? { id, until: Math.max(prepAt, run.clock) } : { id, byMs });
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
    if (atPrep && !done) await runPrep(id);
    if (run.id !== id) return;
    if (step.waiting) await onWaiting(id, step.waiting);
    if (run.id !== id) return;
    if (done) await runJournal(id);
  } catch (e) {
    if (run.id !== id) return;
    Object.assign(run, { status: 'error', error: String((e && e.message) || e) });
    run.desk.busy = '';
    pushState();
    return;
  }
  if (run.status === 'running' && run.id === id && !run.desk.busy) schedule(TICK_MS);
}

// ---------- the desk loop (plan file 03 §4) ----------
const agentName = (role) => (AGENTS.find((a) => a.id === role) || {}).name || role;
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

function deskEvent(text, extra) {
  const it = { ts: run.clock, kind: 'agent', text, ...extra };
  remember([it]);
  emit({ type: 'tick', clock: run.clock, clockBerlin: run.clockBerlin, bars: [], events: [it], summary: run.summary, orders: run.orders, tradingState: run.tradingState, status: run.status, trades: run.trades, open: run.open });
}

async function barsOf(id, tf) {
  try { return (await rust.call('trader.replay.bars', { id, tf })).bars || []; } catch { return []; }
}

// One agent call with the role's model and backup; the artifact keeps who answered, how fast and with what.
async function callRole(role, brief, edge) {
  const d = run.desk;
  if (!modelView.roles[role]) await refreshModels().catch(() => {});
  const m = modelView.roles[role] || {};
  d.thinking[role] = true;
  pushDesk();
  deskEvent(`${agentName(role)} is working (${m.primary ? m.primary.name : 'no model'})`, { node: role });
  const res = await agents.ask(role, brief, { models: m, signal: deskAbort.signal });
  d.thinking[role] = false;
  const art = { ...res, at: run.clock, atBerlin: run.clockBerlin, name: agentName(role) };
  if (res.ok) {
    if (res.backupUsed) deskEvent(`${agentName(role)}: first model failed (${(res.errors || []).join('; ')}), the backup answered`, { node: role });
    deskEvent(`${agentName(role)}: ${summaryOf(role, res.data)} (${res.model}${res.backupUsed ? ', backup' : ''}, ${secs(res.ms)})`, edge ? { edge, tone: 'good' } : { node: role, tone: 'good' });
  } else {
    deskEvent(`${agentName(role)} unavailable: ${(res.errors || []).join('; ')}`, { node: role, tone: 'bad' });
  }
  return art;
}

function summaryOf(role, x) {
  switch (role) {
    case 'chart': return `${x.scenarios.length} scenario${x.scenarios.length === 1 ? '' : 's'}, keeps ${x.zones.filter((z) => z.keep).length} of ${x.zones.length} zones rated${x.summary ? `. ${x.summary}` : ''}`;
    case 'news': return `news risk ${x.risk}${x.blackouts.length ? `, ${x.blackouts.length} extra blackout${x.blackouts.length === 1 ? '' : 's'}` : ''}${x.summary ? `. ${x.summary}` : ''}`;
    case 'lead': return `${x.trade ? 'trade today' : 'no trades today'}${x.allowed.length ? `, zones ${x.allowed.map((a) => `${a.zone} ${a.side}`).join(', ')}` : ''}${x.summary ? `. ${x.summary}` : ''}`;
    case 'reviewer': return `${x.decision} (confidence ${Math.round(x.confidence * 100)} %). ${x.reason}`;
    case 'journal': return x.summary || 'journal written';
    default: return 'done';
  }
}

// Prep, two steps: Chart and News Analyst in parallel, then the Desk Lead's session plan.
async function runPrep(id) {
  const d = run.desk;
  const on = loadAgents();
  d.prep = 'running';
  d.busy = 'prep';
  pushDesk();
  try {
    const [f, b15, b5] = await Promise.all([loadFeatures(id), barsOf(id, '15m'), barsOf(id, '5m')]);
    if (run.id !== id) return;
    if (f) run.features = f;
    const B = agents.briefs(run);
    const [chart, news] = await Promise.all([
      on.chart ? callRole('chart', B.chart(b15, b5), 'chart>lead') : Promise.resolve(null),
      on.news ? callRole('news', B.news(), 'news>lead') : Promise.resolve(null),
    ]);
    if (run.id !== id) return;
    d.chart = chart;
    d.news = news;
    if (on.lead) d.plan = await callRole('lead', B.lead(chart, news), 'lead>reviewer');
  } finally {
    if (run.id === id) {
      d.prep = 'done';
      d.busy = '';
      pushDesk();
    }
  }
}

// The plan check (code): a setup at a zone or side outside today's session plan is skipped.
function planCheck(c) {
  const plan = run.desk.plan;
  if (!plan || !plan.ok) return '';
  const x = plan.data;
  const side = c.side === 'buy' ? 'long' : 'short';
  if (!x.trade) return 'the session plan says no trades today';
  if (x.dropped_zones.includes(c.zone_id)) return `the plan dropped ${c.zone_id}`;
  if (x.allowed.length && !x.allowed.some((a) => a.zone === c.zone_id && (a.side === 'both' || a.side === side))) return `${c.zone_id} ${side} is not in the plan`;
  return '';
}

function waitApproval(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(() => finish('expired'), ms);
    const finish = (answer) => { clearTimeout(t); if (approval && approval.resolve === finish) approval = null; resolve(answer); };
    approval = { resolve: finish };
  });
}

// A risk-gate PASS held by the engine: plan check, Signal Reviewer, the user (Propose), then the engine's final check.
async function onWaiting(id, w) {
  const d = run.desk;
  const c = w.candidate || {};
  const on = loadAgents();
  d.busy = 'decision';
  d.waiting = { candidate: c, verdict: w.verdict, stage: 'plan' };
  pushDesk();
  let review = null;
  let reviewId = null;
  try {
    if (d.killed) return await settle(id, false, 'kill', 'kill switch');
    const why = planCheck(c);
    if (why) return await settle(id, false, 'plan', why);
    if (on.reviewer) {
      d.waiting.stage = 'review';
      pushDesk();
      const [f, b15, b5] = await Promise.all([loadFeatures(id), barsOf(id, '15m'), barsOf(id, '5m')]);
      if (run.id !== id) return;
      if (f) run.features = f;
      review = await callRole('reviewer', agents.briefs(run).reviewer(w, d, b15, b5), 'reviewer>risk');
      if (run.id !== id) return;
      review.setup = c.id;
      reviewId = `rev-${run.date}-s${run.seed}-c${c.id}`;
      review.id = reviewId;
      d.reviews.push(review);
      if (d.killed) return await settle(id, false, 'kill', 'kill switch', reviewId);
      if (!review.ok) return await settle(id, false, 'reviewer', `review unavailable (${(review.errors || []).join('; ')})`, reviewId);
      if (review.data.decision !== 'take') return await settle(id, false, 'reviewer', review.data.reason, reviewId);
    }
    if (run.deskMode === 'propose') {
      d.waiting.stage = 'approval';
      d.waiting.review = review && review.ok ? { decision: review.data.decision, confidence: review.data.confidence, reason: review.data.reason, bear_case: review.data.bear_case, model: review.model } : null;
      d.waiting.expiresAt = Date.now() + APPROVAL_MS;
      pushDesk();
      deskEvent(`Setup #${c.id} waits for your approval (60 s)`, { node: 'risk' });
      const answer = await waitApproval(APPROVAL_MS);
      if (run.id !== id || answer === 'stopped') return;
      if (answer === 'approve') return await settle(id, true, 'user', review && review.ok ? review.data.reason : 'approved', reviewId);
      const by = answer === 'killed' ? 'kill' : answer === 'expired' ? 'deadline' : 'user';
      return await settle(id, false, by, answer === 'expired' ? 'no answer within 60 s' : answer === 'killed' ? 'kill switch' : 'rejected', reviewId);
    }
    return await settle(id, true, review ? 'reviewer' : 'rules', review ? review.data.reason : 'rules only (the Signal Reviewer is off)', reviewId);
  } finally {
    if (run.id === id) {
      d.waiting = null;
      d.busy = '';
      if (d.killPending) await sendKill(id);
      pushDesk();
    }
  }
}

async function settle(id, take, by, note, reviewId) {
  const d = run.desk;
  const r = await rust.call('trader.replay.decide', { id, take, by, note: String(note || ''), ...(reviewId ? { reviewId } : {}) });
  const dec = r.decision || {};
  d.decisions.push({ setup: dec.candidate_id, take, by, note: dec.note || '', outcome: dec.outcome || '', reasons: (dec.reasons || []).map((x) => x.code) });
  const rev = d.reviews.find((x) => x.id && x.id === reviewId);
  if (rev) rev.outcome = dec.outcome || '';
  // the decision's own events (and the bracket) come with the next step
  return dec;
}

async function sendKill(id) {
  const d = run.desk;
  d.killPending = false;
  try {
    await rust.call('trader.replay.schedule', { id, action: { action: 'kill', at: 0 } });
    deskEvent('Kill switch: all orders cancelled, the position is flattened, no new entries', { node: 'oms', tone: 'bad' });
  } catch (e) {
    deskEvent(`Kill switch failed: ${(e && e.message) || e}`, { node: 'oms', tone: 'bad' });
  }
}

// The kill button: stops the desk's agents and the engine's trading for this replay.
async function kill() {
  if (!run.id || run.mode !== 'rules') return { ok: false, error: 'No rules replay is open.' };
  if (run.status === 'done') return { ok: false, error: 'The replay is over.' };
  const d = run.desk;
  if (d.killed) return { ok: true, already: true, run: brief() };
  d.killed = true;
  abortDesk('killed');
  if (d.busy === 'decision') d.killPending = true;
  else await sendKill(run.id);
  pushDesk();
  if (run.status === 'running' && !d.busy) schedule(20);
  return { ok: true, run: brief() };
}

function answer(what) {
  if (!approval) return { ok: false, error: 'Nothing waits for your approval.' };
  approval.resolve(what);
  return { ok: true };
}

// The window's end: the Journal Reviewer writes the entry; the whole desk record goes to a file.
async function runJournal(id) {
  const d = run.desk;
  const on = loadAgents();
  const any = on.chart || on.news || on.lead || on.reviewer || on.journal;
  if (run.mode !== 'rules' || !any) return;
  d.busy = 'journal';
  pushDesk();
  try {
    if (on.journal) {
      const setups = (setupsBrief() || {}).setups || [];
      d.journal = await callRole('journal', agents.briefs(run).journal(setups, d, run.summary, log.map((e) => e.text)), 'audit>journal');
    }
    if (run.id !== id) return;
    d.journalFile = saveJournal();
  } finally {
    if (run.id === id) {
      d.busy = '';
      pushDesk();
    }
  }
}

function saveJournal() {
  const base = userData();
  if (!base) return '';
  const d = run.desk;
  const dir = path.join(base, 'trader', 'journal');
  const f = path.join(dir, `${run.date}-seed${run.seed}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(f, JSON.stringify({
      kind: 'replay-journal', synthetic: true, promptVersion: agents.PROMPT_VERSION, date: run.date, seed: run.seed, contract: run.contract,
      deskMode: run.deskMode, rulebook: run.features && run.features.rulebook, summary: run.summary, trades: run.trades, setups: (setupsBrief() || {}).setups || [],
      chart: d.chart, news: d.news, plan: d.plan, reviews: d.reviews, decisions: d.decisions, journal: d.journal, killed: d.killed,
    }, null, 2));
    return f;
  } catch {
    return '';
  }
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
    if (!run.desk.busy) schedule(20);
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
    alarms: sm.alarms || [], ...(run.mode === 'rules' && run.features ? { rules: setupsBrief() } : {}),
    ...(run.mode === 'rules' ? { desk: deskBrief() } : {}), ...(run.error ? { error: run.error } : {}),
  };
}

// The desk agents' artifacts, short, for the admin (it explains them; it never judges them).
function deskBrief() {
  const d = run.desk;
  const art = (a) => (!a ? 'off' : a.ok ? { by: a.model, seconds: Number((a.ms / 1000).toFixed(1)), ...a.data } : { unavailable: a.errors });
  return {
    mode: run.deskMode, prep: d.prep, busy: d.busy || null, killed: d.killed,
    chartAnalysis: art(d.chart), newsBrief: art(d.news), sessionPlan: art(d.plan),
    reviews: d.reviews.map((r) => ({ setup: r.setup, ...(r.ok ? { decision: r.data.decision, confidence: r.data.confidence, reason: r.data.reason, bearCase: r.data.bear_case, by: r.model, seconds: Number((r.ms / 1000).toFixed(1)) } : { unavailable: r.errors }), outcome: r.outcome || '' })),
    decisions: d.decisions,
    waiting: d.waiting ? { setup: d.waiting.candidate && d.waiting.candidate.id, stage: d.waiting.stage } : null,
    journal: art(d.journal), journalFile: d.journalFile || null,
  };
}
function status() {
  return {
    env: 'paper', deskMode: run.deskMode,
    agents: agentList().map((a) => ({ id: a.id, name: a.name, on: a.on, jobs: a.jobs, model: a.model.name || 'no model connected', ...(a.fixed ? { always_on: true } : { modelChosen: a.model.chosen, backup: a.model.backup || null }) })),
    core: coreList().map((c) => ({ id: c.id, name: c.name, built: c.built, running: c.running })),
    replay: brief(),
    recent: log.slice(-8).map((e) => e.text),
  };
}

// IPC entry from the renderer.
async function handle(action, arg) {
  switch (String(action || '')) {
    case 'state': refreshModels().then(() => pushDesk()).catch(() => {}); return { ok: true, state: snapshot() };
    case 'agent': return setAgent(arg && arg.id, arg && arg.on);
    case 'model': return setModel(arg && arg.id, arg && arg.model);
    case 'models': await refreshModels().catch(() => {}); return { ok: true, models: modelView.options };
    case 'deskMode': return setDeskMode(arg);
    case 'approve': return answer('approve');
    case 'reject': return answer('reject');
    case 'kill': return kill();
    case 'start': return startReplay(arg);
    case 'pause': case 'resume': case 'stop': return control(action);
    case 'speed': return control('speed', arg);
    case 'bars': return bars(arg);
    default: return { ok: false, error: `Unknown desk action: ${action}` };
  }
}

module.exports = { AGENTS, CORE, SPEEDS, MODES, DESK_MODES, handle, snapshot, status, setAgent, setModel, setDeskMode, startReplay, control, kill, answer, bars, compact, refreshModels };
