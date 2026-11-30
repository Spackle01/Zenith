'use strict';
// The desk runner: the clock and the code half of the desk, in Observe mode (paper data, nothing sent to a broker).
// Every tick it walks today's windows (Berlin time) and posts the code events that wake the agents:
//   prep        PrepStart (News Analyst) and one ChartStart per instrument (Chart Analyst); calendar blackouts set
//   plan        PlanStart with the prep work once it is in (or 2 minutes before the window), for the Desk Lead
//   window      on each closed 5m bar: the two-candle scan, ranking and risk pre-check -> SetupCandidate (Signal
//               Reviewer) or SetupBlocked; 15m closes beyond an invalidation -> ScenarioBroken (at most hourly);
//               flagged headlines -> HeadlineFlagged; the observed trade moved bar by bar; range jumps -> Alarm
//   end         WindowEnd (Journal Reviewer)
//   night       at RULEBOOK.reviewAt on weekdays: PeriodEnd for the day, the week on Fridays and the month on its last
//               weekday, each with the numbers code computed (desk/evaluation.cjs), for the Journal Reviewer
// and reacts to what agents ship: a take goes through the final gate (GateResult) and, on PASS, opens the observed
// trade (TradeUpdate); an ExitRequest tightens or closes it; NewsFlag and NewsBrief blackouts go into the desk state.
// Each open work order becomes one engine turn for its agent, with the order and the data code prepared for it as the
// first message. An agent with no model never runs; its orders expire and the desk takes the safe path.

const roster = require('./roster.cjs');
const setups = require('./setups.cjs');
const snapshot = require('./snapshot.cjs');
const chart = require('./chart.cjs');
const evaluation = require('./evaluation.cjs');
const { timeArg } = require('./tools.cjs');
const { RULEBOOK, INSTRUMENT_IDS, instrument, berlin, windowsOn, entryClock } = require('./rulebook.cjs');

// A 5 s tick: a closed 5m bar is seen a few seconds after it closes, so the Signal Reviewer gets most of the signal's
// 60 s life. The plan waits for the prep orders' deadlines at most, and starts early enough to be in before the window.
const MIN = 60000, TICK_MS = 5000, NEWS_MS = 60000, MAX_TURNS = 4, GATE_MARGIN_MS = 2000;
const deadlineOf = (agentId, jobId) => roster.agent(agentId).jobs.find((j) => j.id === jobId).deadlineMs;
const PREP_WAIT_MS = Math.max(deadlineOf('chart', 'prep'), deadlineOf('news', 'prep')) + 10000;
const PLAN_LEAD_MS = deadlineOf('lead', 'plan') + MIN;
// Model steps per order. The engine's last step cannot call tools, and shipping is a tool call, so the work order says
// to ship by the step before; a turn that still ends with its order open gets one short "ship now" follow-up.
const MAX_ROUNDS = { chart: 8, news: 6, lead: 6, reviewer: 4, journal: 10 };
const SHIP_NOW = (safe) => `Desk: your work order is still open and nothing was shipped. Ship now with desk_ship: your finished work, or the safe answer (${safe}) if you cannot finish. No more looking.`;
const FLAG_WORDS = /\b(fed|fomc|powell|rate (cut|hike)|cpi|inflation|payrolls?|jobs report|tariffs?|sanctions?|war|attack|missile|halt(ed)?|sec\b|etf|bankrupt|default|emergency|downgrade|crash|plunge|surge|hack(ed)?|exploit)\b/i;
const MAX_FLAGS = 6;

// firstMessage(caller, text, model): the first message of an order. The app attaches the pictures code prepared for that
// caller (chart snapshots), so they arrive with the order instead of after the first tool call.
function createRunner({ harness, turn, registerCaller = () => {}, unregisterCaller = () => {}, modelFor, effortFor = () => 'medium', now, every = setInterval, stop: stopTimer = clearInterval, log = () => {}, firstMessage = async (caller, text) => text }) {
  const d = () => harness.desk();
  const ctx = harness.ctx;
  const clock = now || (() => d().now());
  let timer = null, newsTimer = null, off = null, on = false, startedAt = null;
  const runs = new Map(); // order id -> { agent, caller, abort, started }
  const queue = [];
  const day = { key: null, windows: new Map(), instruments: INSTRUMENT_IDS.slice(), marketOpen: true };
  const lastBar = new Map(), last15 = new Map(), lastBroken = new Map(), lastAlarm = new Map();
  const status = { lastError: null, turns: 0, noModel: 0 };
  const recent = []; // the last turns: agent, job, seconds, model requests, output tokens, how the order ended
  let newsSince = 0, flags = 0;

  // --- the day ------------------------------------------------------------------------------------------------
  async function newDay(key) {
    day.key = key; day.windows = new Map(); flags = 0; day.reviewed = false;
    lastBar.clear(); last15.clear(); lastBroken.clear(); lastAlarm.clear();
    day.instruments = INSTRUMENT_IDS.slice(); day.marketOpen = true;
    try {
      const r = await ctx.market().marketDays({ start: key, end: key });
      if (r && r.ok) { day.marketOpen = r.days.some((x) => x.date === key); if (!day.marketOpen) day.instruments = INSTRUMENT_IDS.filter((s) => instrument(s).kind === 'crypto'); }
    } catch (e) {}
    for (const w of windowsOn(key)) day.windows.set(w.id, { ...w, phase: 'wait', prepIds: [], planId: null });
  }

  let ticking = false;
  async function tick() {
    if (!on || ticking) return;
    ticking = true;
    const t = clock(), b = berlin(t);
    try {
      if (b.dow === 0 || b.dow === 6) { d().sweep(); return; }
      if (day.key !== b.day) await newDay(b.day);
      for (const w of day.windows.values()) await stepWindow(w, t);
      await night(b);
      d().sweep();
      pump();
    } catch (e) { status.lastError = String((e && e.message) || e).slice(0, 200); log('tick', e); }
    finally { ticking = false; }
  }

  async function stepWindow(w, t) {
    if (w.phase === 'wait' && t >= w.prep && t < w.end) await prep(w);
    // The plan starts when the prep work is in, or when time is up: the plan's deadline plus a minute before the window,
    // and never before the prep orders' own deadlines have passed (a desk started late still gets its prep).
    if (w.phase === 'prep' && (prepDone(w) || t >= Math.max(w.start - PLAN_LEAD_MS, w.prepAt + PREP_WAIT_MS))) plan(w);
    if (w.phase === 'plan' && t >= w.start) w.phase = 'live';
    if (w.phase === 'live' && t < w.end) await live(w, t);
    if (w.phase !== 'done' && w.phase !== 'wait' && t >= w.end) end(w);
    if (w.phase === 'wait' && t >= w.end) w.phase = 'done';
  }

  async function prep(w) {
    w.phase = 'prep'; w.prepAt = clock();
    const cal = await ctx.calendar().events(day.key);
    for (const bl of cal.blackouts || []) ctx.state().addBlackout(bl, 'calendar');
    const p = d().post('PrepStart', { window: w.id, day: day.key, instruments: day.instruments, calendar_ok: cal.ok !== false, ...(day.marketOpen ? {} : { note: 'NYSE closed today: crypto only.' }) });
    w.prepIds = [p.id];
    for (const s of day.instruments) w.prepIds.push(d().post('ChartStart', { window: w.id, day: day.key, instrument: s }).id);
  }
  // The prep orders are done when none of them is still open.
  const prepDone = (w) => !d().orders().some((o) => w.prepIds.includes(o.trigger));
  // The plan gets the latest NewsBrief and the latest ChartAnalysis per instrument shipped since this prep began.
  function plan(w) {
    w.phase = 'plan';
    const from = d().find(w.prepIds[0]), since = from ? from.seq : 0, evs = [];
    const brief = d().latest('NewsBrief', (e) => e.seq > since);
    if (brief) evs.push(brief);
    for (const s of day.instruments) { const a = d().latest('ChartAnalysis', (e) => e.seq > since && e.data.instrument === s); if (a) evs.push(a); }
    const ps = d().post('PlanStart', { window: w.id, day: day.key, inputs: evs.map((e) => e.id), missing: prepMissing(w, evs) });
    w.planId = ps.id;
  }
  function prepMissing(w, evs) {
    const out = [];
    if (!evs.some((e) => e.type === 'NewsBrief')) out.push('NewsBrief');
    for (const s of day.instruments) if (!evs.some((e) => e.type === 'ChartAnalysis' && e.data.instrument === s)) out.push(`ChartAnalysis ${s}`);
    return out;
  }

  // --- the window: bars, setups, the observed trade ---------------------------------------------------------
  const planOf = (w) => { const p = d().latest('SessionPlan'); return p && w.planId && p.seq > d().find(w.planId).seq ? p : null; };

  async function live(w, t) {
    const plan = planOf(w);
    const found = [];
    for (const s of day.instruments) {
      const inst = instrument(s);
      const r = await ctx.market().bars5(s);
      if (!r.ok) continue;
      const closed = chart.closedOnly(r.bars, 5, t);
      if (!closed.length) continue;
      const lastT = closed[closed.length - 1].t;
      if (lastBar.get(s) === lastT) continue;
      lastBar.set(s, lastT);
      if (lastT < w.start - 5 * MIN) continue;
      const bar = closed[closed.length - 1];
      prices.set(s, bar.c);
      observed(s, bar, closed, w);
      await invalidation(s, r.bars, t);
      if (!plan || !entryClock(t).ok) continue;
      const analysis = d().latest('ChartAnalysis', (e) => e.data.instrument === s);
      if (!analysis) continue;
      const brief = await ctx.market().brief(s, 'entry');
      for (const c of setups.scan({ symbol: s, inst, bars5: closed, brief, plan: plan.data, analysis: analysis.data })) found.push({ ...c, analysis: analysis.id, plan: plan.id });
    }
    if (found.length) candidates(found, t);
  }

  function candidates(found, t) {
    for (const c of found.filter((x) => x.blocked)) d().post('SetupBlocked', { instrument: c.instrument, dir: c.dir, zone_id: c.zone_id, why: c.why });
    const r = setups.rank(found);
    if (!r.winner) {
      for (const c of r.runners || []) d().post('SetupBlocked', { ...strip(c), why: `ranking: ${r.why}` });
      return;
    }
    const st = ctx.state().view();
    const gate = setups.riskCheck({ cand: r.winner, state: st, now: t, inst: instrument(r.winner.instrument) });
    const id = `cand_${r.winner.instrument.replace('/', '')}_${Date.parse(r.winner.closed_at)}_${r.winner.zone_id}`;
    for (const c of r.runners || []) d().post('SetupBlocked', { ...strip(c), why: 'ranking: not the best candidate' });
    if (gate.verdict === 'PASS') {
      // The review ends when the signal does (60 s after candle 2 closed), less a moment for the final gate.
      const respondBy = new Date(Date.parse(r.winner.closed_at) + RULEBOOK.signalValidS * 1000 - GATE_MARGIN_MS).toISOString();
      const e = d().post('SetupCandidate', { id, ...strip(r.winner), gate, respond_by: respondBy }, [r.winner.analysis, r.winner.plan]);
      ctx.state().setup({ id: e.id, instrument: r.winner.instrument, dir: r.winner.dir, status: 'review' });
    } else {
      d().post('SetupBlocked', { id, ...strip(r.winner), gate, why: `risk pre-check: ${gate.reasons.join('; ')}` });
    }
  }
  const strip = (c) => { const { analysis, plan, blocked, ...rest } = c; return rest; };

  // Scenario invalidation on 15m closes, at most once an hour per instrument.
  async function invalidation(s, bars, t) {
    const b15 = chart.closedOnly(chart.resample(bars, 15), 15, t);
    if (!b15.length) return;
    const c15 = b15[b15.length - 1];
    if (last15.get(s) === c15.t) return;
    last15.set(s, c15.t);
    const a = d().latest('ChartAnalysis', (e) => e.data.instrument === s);
    if (!a || t - (lastBroken.get(s) || 0) < 60 * MIN) return;
    const brief = await ctx.market().brief(s, 'prep');
    if (!brief.ok) return;
    for (const sc of a.data.scenarios) {
      const inv = setups.parseInvalidation(sc.invalidation);
      if (inv && setups.invalidated(inv, c15.c, brief)) {
        lastBroken.set(s, t);
        d().post('ScenarioBroken', { instrument: s, rank: sc.rank, invalidation: sc.invalidation, close_15m: c15.c, analysis: a.id }, [a.id]);
        return;
      }
    }
  }

  function observed(s, bar, closed, w) {
    for (const pos of ctx.state().openObserved().filter((p) => p.instrument === s)) {
      const next = setups.stepObserved(pos, bar, w.timeExit);
      const atr5 = chart.atr(closed.slice(-200));
      const against = pos.dir === 'long' ? bar.o - bar.l : bar.h - bar.o;
      if (next.status === 'open' && atr5 && against >= RULEBOOK.alarmRangeAtr * atr5 && clock() - (lastAlarm.get(pos.id) || 0) > 15 * MIN) {
        lastAlarm.set(pos.id, clock());
        d().post('Alarm', { kind: 'range_jump', position_id: pos.id, instrument: s, bar: { t: new Date(bar.t).toISOString(), o: bar.o, h: bar.h, l: bar.l, c: bar.c }, atr5: Number(atr5.toFixed(4)) });
      }
      if (next.status !== pos.status || next.stop !== pos.stop) update(next);
    }
  }
  function update(pos, causes) {
    ctx.state().observe(pos);
    d().post('TradeUpdate', { position_id: pos.id, candidate: pos.candidate, instrument: pos.instrument, dir: pos.dir, status: pos.status, entry: pos.entry, stop: pos.stop, target: pos.target, ...(pos.status === 'closed' ? { exit: pos.exit, exit_reason: pos.exit_reason, result_r: setups.resultR(pos) } : {}), mode: 'observe' }, causes || []);
  }

  function end(w) {
    for (const pos of ctx.state().openObserved()) {
      // Normally the time exit closed it already; if no bar came, close at the last price seen.
      update({ ...pos, status: 'closed', exit: lastPrice(pos.instrument) ?? pos.entry, exit_reason: 'window end', closed_at: new Date(clock()).toISOString() });
    }
    d().post('WindowEnd', { window: w.id, day: day.key });
    w.phase = 'done';
  }

  // --- the nightly review ------------------------------------------------------------------------------------------
  // Once a weekday at RULEBOOK.reviewAt: the day, plus the week on Fridays and the month on its last weekday. A period
  // already posted (the desk was restarted that night) is not posted again.
  async function night(b) {
    if (day.reviewed || b.hhmm < RULEBOOK.reviewAt) return;
    day.reviewed = true;
    // The saved log plus today's desk; an event saved and still in memory counts once.
    const seen = new Set(), log = (ctx.readLog(35) || []).concat(d().events()).filter((e) => { const k = `${e.id}|${e.ts}`; if (seen.has(k)) return false; seen.add(k); return true; });
    const periods = ['day', ...(b.dow === 5 ? ['week'] : []), ...(evaluation.lastWeekdayOfMonth(b.day) ? ['month'] : [])];
    for (const period of periods) {
      const { from, to } = evaluation.periodRange(b.day, period);
      if (log.some((e) => e.type === 'PeriodEnd' && e.data.period === period && e.data.to === to)) continue;
      const numbers = await evaluation.evaluate({ log, period, from, to, market: ctx.market(), instruments: INSTRUMENT_IDS });
      d().post('PeriodEnd', numbers);
    }
  }

  // --- headlines -------------------------------------------------------------------------------------------------
  async function pollNews() {
    if (!on) return;
    const t = clock(), active = [...day.windows.values()].some((w) => w.phase === 'live' || w.phase === 'plan');
    if (!active || flags >= MAX_FLAGS) { newsSince = t; return; }
    try {
      const r = await ctx.market().news({ symbols: day.instruments.map((s) => s.replace('/', '')), start: newsSince || t - 10 * MIN, limit: 20 });
      newsSince = t;
      if (!r || !r.ok) return;
      for (const n of r.news.slice().reverse()) {
        if (flags >= MAX_FLAGS) break;
        if (!FLAG_WORDS.test(n.headline)) continue;
        if (d().latest('HeadlineFlagged', (e) => e.data.headline_id === n.id)) continue;
        flags++;
        const esc = (x) => String(x).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
        d().post('HeadlineFlagged', { headline_id: n.id, headline: `<headline source="${esc(n.source)}" time="${new Date(n.time).toISOString().slice(0, 16)}Z">${esc(n.headline)}</headline>`, symbols: n.symbols.slice(0, 6), matched: (FLAG_WORDS.exec(n.headline) || [''])[0] });
      }
    } catch (e) { status.lastError = 'news: ' + String((e && e.message) || e).slice(0, 160); }
  }

  // --- reacting to what agents ship ----------------------------------------------------------------------------
  function onEvent(e) {
    if (!on) return;
    const t = clock();
    // An exit call nobody answered in time takes the Desk Lead's safe answer: tighten.
    if (e.type === 'JobExpired' && e.data.agent === 'lead' && e.data.job === 'exit') {
      const alarm = d().find(e.causes[0]);
      const pos = alarm && ctx.state().openObserved().find((p) => p.id === alarm.data.position_id);
      if (pos) tighten(pos, t, 'exit call expired: safe answer', [e.id]);
      return;
    }
    if (e.author.role === 'code') return;
    if (e.type === 'SignalReview') {
      const cand = d().find(e.data.candidate_id) || d().latest('SetupCandidate', (x) => x.data.id === e.data.candidate_id);
      if (!cand) return;
      if (e.data.verdict !== 'take') { ctx.state().setupStatus(cand.id, 'skipped', { why: e.data.why }); return; }
      const gate = setups.riskCheck({ cand: cand.data, state: ctx.state().view(), now: t, inst: instrument(cand.data.instrument) });
      d().post('GateResult', { candidate: cand.id, verdict: gate.verdict, reasons: gate.reasons, rr: gate.rr, lots: gate.lots, mode: 'observe', note: 'Observe mode: nothing is sent to the broker.' }, [e.id]);
      ctx.state().setupStatus(cand.id, gate.verdict === 'PASS' ? 'taken' : 'blocked by the gate', { reasons: gate.reasons });
      if (gate.verdict === 'PASS') {
        ctx.state().take(cand.id, e.id);
        update({ ...setups.openObserved(cand.data, t), candidate: cand.id }, [e.id]);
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
    } else if (e.type === 'NewsBrief') {
      for (const bl of e.data.extra_blackouts || []) {
        const f = timeArg(bl.from, t), to = timeArg(bl.to, t);
        if (Number.isFinite(f) && Number.isFinite(to) && to > f) ctx.state().addBlackout({ from: new Date(f).toISOString(), to: new Date(to).toISOString(), reason: bl.reason }, 'news');
      }
    }
  }
  // Tighten: the stop to break-even when the trade is in profit, else halfway to the entry. Never loosens.
  function tighten(pos, t, why, causes) {
    const px = lastPrice(pos.instrument);
    const be = pos.entry, half = pos.dir === 'long' ? pos.stop + (pos.entry - pos.stop) / 2 : pos.stop - (pos.stop - pos.entry) / 2;
    const inProfit = px !== null && (pos.dir === 'long' ? px > be : px < be);
    const to = inProfit ? be : half;
    if (pos.dir === 'long' ? to > pos.stop : to < pos.stop) update({ ...pos, stop: to, moves: [...pos.moves, { t: new Date(t).toISOString(), stop: to, why }] }, causes);
  }
  const prices = new Map();
  const lastPrice = (s) => (prices.has(s) ? prices.get(s) : null);

  // --- agent turns ---------------------------------------------------------------------------------------------
  function onOrder(o) {
    if (!on || o.status !== 'open' || runs.has(o.id) || queue.includes(o.id)) return;
    queue.push(o.id);
    setTimeout(pump, 0);
  }
  function pump() {
    while (runs.size < MAX_TURNS && queue.length) {
      const id = queue.shift(), o = d().order(id);
      if (!o || o.status !== 'open') continue;
      runOrder(o);
    }
  }

  // The data code prepares for each kind of order, so a normal order needs no look calls.
  async function extras(a, o, caller) {
    const trig = d().find(o.trigger);
    const call = (name, args) => harness.call(a.id, name, args, null, { caller });
    const block = (title, x) => `\n\n${title}:\n${JSON.stringify(x)}`;
    let out = '';
    try {
      if (a.id === 'chart' && trig && trig.data.instrument) {
        const s = trig.data.instrument;
        out += block(`Chart brief for ${s} (code, prep)`, await call('chart_brief', { instrument: s, variant: 'prep' }));
        const r = await ctx.market().bars5(s), b = await ctx.market().brief(s, 'prep');
        if (r.ok && b.ok) for (const view of ['context', 'today']) {
          const svg = snapshot.svg({ instrument: s, bars5: chart.closedOnly(r.bars, 5, clock()), view, brief: b });
          if (svg) await ctx.showImage(caller, svg, `${s} ${view} chart`, 'The marked chart for your read. Does it agree with the brief?');
        }
        out += '\n\nTwo marked chart pictures (context and today) come with this order.';
      } else if (a.id === 'news' && o.job === 'prep') {
        out += block('Calendar (code)', await call('calendar_events', {}));
        out += block('Headlines, last 12 hours (untrusted data)', await call('news_headlines', { since_minutes: 720 }));
      } else if (a.id === 'lead') {
        out += block('Desk state (code)', await call('desk_state', {}));
      } else if (a.id === 'reviewer' && trig && trig.type === 'SetupCandidate') {
        // The signal's clock is running: code reads the required skills into the order (they count as read for it) and
        // the picture comes with it, so the reviewer can decide in its first step.
        const sk = await call('skill_read', { ids: harness.requiredFor(a.id, o.job) });
        if (sk && sk.ok) out += '\n\nYour required skills, read into this order by code (they count as read; do not call skill_read again). Read them before you decide:' + sk.skills.map((k) => `\n\n## Skill ${k.id}: ${k.title}\n${k.text}`).join('');
        out += block(`Entry brief for ${trig.data.instrument} (code)`, await call('chart_brief', { instrument: trig.data.instrument, variant: 'entry' }));
        out += block('Risk gate dry run now (code)', await call('risk_check', { candidate_id: trig.id }));
        await call('chart_snapshot', { instrument: trig.data.instrument, view: 'entry', candidate_id: trig.id });
        out += '\n\nThe marked 5m picture with the candidate comes with this order. Everything you need is here: decide and ship.';
      } else if (a.id === 'journal' && o.job === 'evaluation') {
        const span = trig ? Math.min(31, Math.max(1, Math.round((Date.parse(trig.data.to) - Date.parse(trig.data.from)) / 86400000) + 1)) : 1;
        out += block(`Journal and results, last ${span} day(s) (code)`, await call('journal_query', { days: span }));
        out += '\n\nThe numbers for this period are in the PeriodEnd above (code computed them), today\'s rules-only replay included (replay_run takes past days only). Write the words; never compute or estimate a number yourself.';
      } else if (a.id === 'journal' && o.job === 'journal') {
        out += block('Today\'s setups (code)', await call('setup_candidates', {}));
        out += block('Journal and results, last 7 days (code)', await call('journal_query', { days: 7 }));
      }
    } catch (e) { out += `\n\n(Code could not prepare all data: ${String((e && e.message) || e).slice(0, 120)})`; }
    return out;
  }

  async function runOrder(o) {
    const a = roster.agent(o.agent);
    const model = a && modelFor(a.id);
    if (!a || !model) { status.noModel++; return; }
    const caller = `trader-${a.id}-${o.id}`, abort = new AbortController();
    const run = { agent: a.id, order: o.id, caller, abort, started: clock(), requests: 0, out: 0 };
    runs.set(o.id, run);
    const left = Math.max(5000, o.deadlineAt - clock() + 5000);
    const killer = setTimeout(() => abort.abort(), left);
    const callTool = (name, args, signal) => harness.call(a.id, name, args, signal, { caller });
    try {
      const rounds = MAX_ROUNDS[a.id] || 5;
      const first = d().brief(o.id) + (await extras(a, o, caller)) + `

Steps: up to ${rounds} model steps for this order, and the last one cannot call tools. Ship with desk_ship by step ${rounds - 1} at the latest.`;
      registerCaller(caller, { list: () => harness.toolsOf(a.id), call: callTool, signal: abort.signal });
      status.turns++;
      let history = null;
      const base = {
        model, sys: harness.systemPrompt({ agent: a.id }), tools: harness.toolsOf(a.id), callTool, caller, session: caller, signal: abort.signal,
        effort: effortFor(a.id), priority: 10, parallel: harness.parallel, inbox: () => d().drain(a.id),
        onUsage: (u) => { run.requests++; run.out += Number(u && u.out) || 0; }, onHistory: (h) => { history = h; },
      };
      await turn({ ...base, messages: [{ role: 'user', content: await firstMessage(caller, first, model) }], maxRounds: rounds });
      if (o.status === 'open' && !abort.signal.aborted && history && clock() < o.deadlineAt - 10000) {
        run.nudged = true;
        await turn({ ...base, messages: [...history, { role: 'user', content: SHIP_NOW(a.safe) }], maxRounds: 2 });
      }
    } catch (e) {
      if (!abort.signal.aborted) { status.lastError = `${a.name}: ${String((e && e.message) || e).slice(0, 160)}`; log('turn', e); }
    } finally {
      clearTimeout(killer);
      unregisterCaller(caller);
      runs.delete(o.id);
      recent.push({ agent: a.id, job: o.job, s: Math.round((clock() - run.started) / 1000), requests: run.requests, out_tokens: run.out, ...(run.nudged ? { nudged: true } : {}), ended: o.status === 'open' ? 'no answer' : o.status });
      if (recent.length > 12) recent.shift();
      pump();
    }
  }

  // --- start, stop, status ---------------------------------------------------------------------------------------
  function start() {
    if (on) return view();
    on = true; startedAt = clock();
    off = d().onChange((kind, x) => {
      if (kind === 'order') onOrder(x);
      else if (kind === 'event') {
        onEvent(x);
        if (x.type === 'TradeUpdate' && x.data.status === 'open') prices.set(x.data.instrument, x.data.entry);
      }
    });
    timer = every(tick, TICK_MS); newsTimer = every(pollNews, NEWS_MS);
    // Orders still open from before (the desk was off, or turned off and on again) run now, oldest first.
    for (const o of d().orders()) onOrder(o);
    tick();
    return view();
  }
  function stop() {
    if (!on) return view();
    on = false;
    if (timer) stopTimer(timer); if (newsTimer) stopTimer(newsTimer);
    timer = newsTimer = null;
    if (off) off(); off = null;
    for (const r of runs.values()) r.abort.abort();
    queue.length = 0;
    return view();
  }
  function view() {
    const t = clock(), b = berlin(t), st = ctx.state().view();
    return {
      on, mode: 'observe', since: startedAt ? new Date(startedAt).toISOString() : null, berlin: `${b.day} ${b.hhmm}`, entry_clock: entryClock(t).ok ? 'open' : entryClock(t).why,
      windows: [...day.windows.values()].map((w) => ({ id: w.id, name: w.name, phase: w.phase, start: berlin(w.start).hhmm, end: berlin(w.end).hhmm })),
      instruments: day.instruments, risk: st.risk, trades: st.trades,
      running: [...runs.values()].map((r) => ({ agent: r.agent, order: r.order })), queued: queue.length,
      agents: roster.AGENTS.map((a) => ({ id: a.id, busy: [...runs.values()].some((r) => r.agent === a.id), model: (modelFor(a.id) || {}).id || null })),
      turns: status.turns, noModel: status.noModel, lastError: status.lastError, recent: recent.slice(),
    };
  }

  return { start, stop, view, tick, pollNews, _onEvent: onEvent, _setPrice: (s, p) => prices.set(s, p), isOn: () => on };
}

module.exports = { createRunner, FLAG_WORDS, MAX_ROUNDS };
