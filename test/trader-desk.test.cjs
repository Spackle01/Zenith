'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDesk } = require('../app/studios/trader/desk/bus.cjs');
const roster = require('../app/studios/trader/desk/roster.cjs');
const harness = require('../app/studios/trader/harness.cjs');

const zones = [{ id: 'Z3', quality: 4, keep: true }, { id: 'Z5', quality: 2, keep: false }];
const scenarios = [{ rank: 1, kind: 'up', prob: 0.5, trigger_zone: 'Z3', invalidation: '15m close below Z3' }, { rank: 2, kind: 'sideways', prob: 0.3, invalidation: 'range break' }];
const analysis = (instrument = 'MES') => ({ instrument, zones, scenarios });
const brief = { events: [{ time: '14:30', tier: '1', note: 'CPI' }], extra_blackouts: [], risk_level: 'medium' };
const checklist = { zone_clean: true, candle2_strong: true, htf_agrees: true, no_conflict: true, news_clear: true, not_sideways: true, rr_ok: true, in_plan: true };

function clock() { let t = Date.parse('2026-12-01T14:00:00Z'); return { now: () => t, tick: (ms) => { t += ms; } }; }

test('the roster has five agents with distinct ids and names, each able to ship', () => {
  assert.equal(roster.AGENTS.length, 5);
  assert.deepEqual(roster.AGENTS.map((a) => a.name), ['Chart Analyst', 'News Analyst', 'Desk Lead', 'Signal Reviewer', 'Journal Reviewer']);
  for (const a of roster.AGENTS) {
    assert.ok(a.ships.length && a.jobs.length && a.safe && a.duty, a.id);
    for (const j of a.jobs) for (const t of j.ships) assert.ok(a.ships.includes(t), `${a.id}.${j.id} ships ${t}`);
    for (const b of a.asks) assert.ok(roster.agent(b), `${a.id} asks ${b}`);
  }
});

test('every agent runs on the desk model at max effort, the Signal Reviewer at high; the card says which', () => {
  assert.equal(roster.DESK_MODEL.effort, 'max');
  const efforts = Object.fromEntries(roster.AGENTS.map((a) => [a.id, roster.effortOf(a)]));
  assert.deepEqual(efforts, { chart: 'max', news: 'max', lead: 'max', reviewer: 'high', journal: 'max' });
  for (const a of roster.AGENTS) assert.equal(roster.modelOf(a), roster.DESK_MODEL.id);
  assert.equal(harness.agentCard('reviewer').modelLabel, 'DeepSeek V4.1 Flash · high');
  assert.equal(harness.agentCard('lead').modelLabel, 'DeepSeek V4.1 Flash · max');
});

test('prep start wakes the News Analyst, chart start the Chart Analyst; plan start hands the prep work to the Desk Lead', () => {
  const d = createDesk();
  const prep = d.post('PrepStart', { window: 'newyork', instruments: ['MES'] });
  assert.deepEqual(d.orders().map((o) => o.agent), ['news']);
  const cs = d.post('ChartStart', { window: 'newyork', instrument: 'MES' });
  assert.deepEqual(d.orders('chart').map((o) => o.trigger), [cs.id]);

  const c = d.ship('chart', 'ChartAnalysis', analysis()); // the cause is filled in from the one open order
  assert.equal(c.ok, true); assert.equal(c.version, 1); assert.equal(c.closed.length, 1);
  const n = d.ship('news', 'NewsBrief', brief, [prep.id]);
  assert.equal(n.ok, true);
  assert.equal(d.orders('lead').length, 0, 'the lead waits for code to start the plan');

  const ps = d.post('PlanStart', { window: 'newyork', inputs: [c.id, n.id, 'evt_missing'] });
  const lead = d.orders('lead');
  assert.equal(lead.length, 1);
  assert.equal(lead[0].name, 'Session plan');
  assert.deepEqual(lead[0].inputs, [ps.id, c.id, n.id], 'the named inputs, unknown ids left out');
  const text = d.brief(lead[0].id);
  assert.match(text, /ChartAnalysis evt_.* v1 from Chart Analyst/);
  assert.match(text, /NewsBrief evt_.* from News Analyst/);
  assert.match(text, /Finish by shipping SessionPlan/);

  const p = d.ship('lead', 'SessionPlan', { instruments: ['MES'], scenarios: [{ instrument: 'MES', rank: 1 }], watch_zones: [{ instrument: 'MES', id: 'Z3' }], notes: 'Long from Z3 only.' }, [ps.id]);
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.equal(d.orders().length, 0);
});

test('a second ChartAnalysis gets the next version and the lead is not woken twice by half a pair', () => {
  const d = createDesk();
  d.post('PrepStart', {});
  d.ship('chart', 'ChartAnalysis', analysis()); d.ship('news', 'NewsBrief', brief);
  d.ship('lead', 'SessionPlan', { instruments: ['MES'], scenarios: [], notes: 'none' });
  const broken = d.post('ScenarioBroken', { instrument: 'MES', rank: 1 });
  const re = d.orders('chart');
  assert.equal(re.length, 1);
  assert.ok(re[0].inputs.length === 2, 'the re-read gets the trigger and the current analysis');
  const r = d.ship('chart', 'ChartAnalysis', analysis(), [broken.id]);
  assert.equal(r.version, 2);
  assert.equal(d.orders('lead').length, 0);
});

test('the plan may only use scenarios and kept zones from the chart analysis', () => {
  const d = createDesk();
  d.post('PrepStart', {});
  d.ship('chart', 'ChartAnalysis', analysis());
  const bad = d.ship('lead', 'SessionPlan', { instruments: ['MES'], scenarios: [{ instrument: 'MES', rank: 3 }], watch_zones: [{ instrument: 'MES', id: 'Z5' }], notes: '' });
  assert.equal(bad.ok, false);
  assert.ok(bad.problems.some((p) => /no scenario ranked 3/.test(p)));
  assert.ok(bad.problems.some((p) => /Z5 was dropped/.test(p)));
});

test('schemas reject wrong shapes with precise problems; agents may ship only their own types', () => {
  const d = createDesk();
  const r = d.ship('chart', 'ChartAnalysis', { instrument: 'MES', zones: [{ id: 'Z1', quality: 9, keep: 'yes' }], scenarios: [], extra: 1 });
  assert.equal(r.ok, false);
  assert.deepEqual(r.problems, ['data.zones[0].quality must be at most 5', 'data.zones[0].keep must be true or false', 'data.extra is not a known field']);
  assert.match(d.ship('news', 'SessionPlan', {}).error, /News Analyst cannot ship SessionPlan/);
  assert.match(d.ship('chart', 'ChartAnalysis', analysis(), ['evt_nope']).error, /unknown cause/);
});

test('the Signal Reviewer can take only with a clean checklist, an agreeing cross-check and cited ids', () => {
  const d = createDesk();
  const cand = d.post('SetupCandidate', { id: 'cand_1', instrument: 'MES', zone: 'Z3', dir: 'long' });
  assert.equal(d.orders('reviewer').length, 1);
  const review = (over) => ({ candidate_id: cand.id, verdict: 'take', confidence: 0.7, checklist, bear_case: 'Could fail at R1.', cross_check: 'agree', cited_ids: ['Z3'], why: 'Clean zone, strong exit.', ...over });
  const bad = d.ship('reviewer', 'SignalReview', review({ checklist: { ...checklist, news_clear: false }, cross_check: 'differ: volume' }));
  assert.equal(bad.ok, false);
  assert.equal(bad.problems.length, 2);
  assert.equal(d.ship('reviewer', 'SignalReview', review({ candidate_id: 'cand_x' })).ok, false);
  assert.equal(d.ship('reviewer', 'SignalReview', review({ verdict: 'skip', checklist: { ...checklist, rr_ok: false }, cross_check: 'differ' })).ok, true, 'a skip needs no clean checklist');
  assert.equal(d.orders('reviewer').length, 0);
});

test('agents ask and answer each other; the asker gets the reply directly or in its inbox', async () => {
  const d = createDesk();
  const q = d.ask('lead', 'chart', 'Is Z3 still clean after the 14:15 wick?');
  assert.equal(q.ok, true);
  const o = d.orders('chart');
  assert.equal(o.length, 1); assert.equal(o[0].job, 'answer');
  assert.match(d.brief(o[0].id), /Answer request evt_.* with desk_reply/);
  assert.deepEqual(d.drain('chart'), [`Desk: Desk Lead asks (${q.id}): Is Z3 still clean after the 14:15 wick?`]);

  const waiting = d.waitReply(q.id, 1000);
  assert.equal(d.reply('chart', q.id, 'Yes, the wick closed back inside.').ok, true);
  assert.equal((await waiting).data.answer, 'Yes, the wick closed back inside.');
  assert.deepEqual(d.drain('lead'), [`Desk: Chart Analyst answered ${q.id}: Yes, the wick closed back inside.`]);
  assert.deepEqual(d.drain('lead'), [], 'drain hands each message over once');
  assert.equal(d.orders('chart').length, 0);
  assert.match(d.reply('chart', q.id, 'again').error, /already answered/);
});

test('asking is limited to the agent\'s contacts, and two agents cannot wait on each other', () => {
  const d = createDesk();
  assert.match(d.ask('reviewer', 'lead', 'hi').error, /works alone/);
  assert.match(d.ask('news', 'chart', 'hi').error, /may ask only Desk Lead/);
  assert.equal(d.ask('chart', 'lead', 'Should Z9 be in play?').ok, true);
  assert.match(d.ask('lead', 'chart', 'Which zone?').error, /waiting on your answer/);
  assert.equal(d.waitReply('evt_none', 0) instanceof Promise, true);
});

test('each agent reads only its own types; the News Analyst cannot see the chart or the plan', () => {
  const d = createDesk();
  d.post('PrepStart', {});
  const a = d.ship('chart', 'ChartAnalysis', analysis());
  assert.match(d.read('news', { type: 'ChartAnalysis' }).error, /does not read ChartAnalysis/);
  assert.match(d.read('news', { id: a.id }).error, /outside what News Analyst reads/);
  assert.equal(d.read('journal', { type: 'ChartAnalysis' }).events[0].version, 1);
  assert.equal(d.read('lead', { limit: 50 }).events.length, 2);
});

test('an order past its deadline expires and is logged; late shipping closes nothing', () => {
  const c = clock();
  const d = createDesk({ now: c.now });
  const alarm = d.post('Alarm', { kind: 'range_jump', position_id: 'pos_1' });
  assert.equal(d.orders('lead')[0].name, 'Exit call');
  c.tick(44000); assert.equal(d.sweep().length, 0);
  c.tick(2000); assert.equal(d.sweep().length, 1);
  assert.equal(d.latest('JobExpired').data.agent, 'lead');
  const late = d.ship('lead', 'ExitRequest', { position_id: 'pos_1', action: 'close', reason: 'late' }, [alarm.id]);
  assert.equal(late.ok, true); assert.deepEqual(late.closed, []);
});

test('a review order ends when its signal does, never later than the job deadline', () => {
  const c = clock();
  const d = createDesk({ now: c.now });
  d.post('SetupCandidate', { id: 'cand_a', instrument: 'SPY', respond_by: new Date(c.now() + 30000).toISOString() });
  d.post('SetupCandidate', { id: 'cand_b', instrument: 'SPY', respond_by: new Date(c.now() + 600000).toISOString() });
  d.post('SetupCandidate', { id: 'cand_c', instrument: 'SPY' });
  const left = d.orders('reviewer').map((o) => o.deadlineAt - c.now());
  assert.deepEqual(left, [30000, 55000, 55000]);
});

test('free text over its limit is cut, not refused; fixed choices stay strict', () => {
  const d = createDesk();
  const cand = d.post('SetupCandidate', { id: 'cand_1', instrument: 'MES', zone: 'Z3', dir: 'long' });
  const skip = { candidate_id: cand.id, verdict: 'skip', confidence: 0.6, checklist: { ...checklist, rr_ok: false }, bear_case: 'x'.repeat(2000), cross_check: 'differ', cited_ids: ['Z3'], why: 'y'.repeat(400) };
  const r = d.ship('reviewer', 'SignalReview', skip);
  assert.equal(r.ok, true);
  assert.match(r.note, /data.why/);
  const shipped = d.find(r.id).data;
  assert.equal(shipped.why.length, 300);
  assert.ok(shipped.why.endsWith('…'));
  d.post('SetupCandidate', { id: 'cand_2', instrument: 'MES', zone: 'Z3', dir: 'long' });
  assert.equal(d.ship('reviewer', 'SignalReview', { ...skip, candidate_id: 'cand_2', verdict: 'maybe' }).ok, false, 'an enum is never cut or guessed');
});

test('code types can only be posted by code; events persist through the hook', () => {
  const saved = [];
  const d = createDesk({ persist: (e) => saved.push(e.type) });
  assert.throws(() => d.post('SessionPlan', {}), /not a code event/);
  d.post('WindowEnd', { window: 'newyork' });
  assert.deepEqual(saved, ['WindowEnd']);
  assert.equal(d.orders('journal').length, 1);
});

test('the harness gives every agent the same core tools plus its own, and one shared prompt template', async () => {
  const names = (id) => harness.toolsOf(id).map((t) => t.name);
  const core = ['skill_read', 'desk_read', 'desk_ship', 'desk_ask', 'desk_reply'];
  assert.deepEqual(names('chart'), [...core, 'chart_brief', 'market_bars', 'market_profile', 'zones_list', 'chart_snapshot']);
  assert.deepEqual(names('news'), [...core, 'calendar_events', 'news_headlines', 'blackout_add']);
  assert.deepEqual(names('lead'), [...core, 'account_status', 'desk_state', 'positions_list', 'calendar_events', 'halt_request', 'alert_user']);
  assert.deepEqual(names('reviewer'), ['skill_read', 'desk_read', 'desk_ship', 'chart_brief', 'chart_snapshot', 'risk_check']);
  assert.deepEqual(names('journal'), ['skill_read', 'desk_read', 'desk_ship', 'desk_ask', 'account_status', 'trade_history', 'journal_query', 'setup_candidates', 'replay_run']);
  assert.deepEqual(harness.defsFor('main', {}), []);
  for (const a of roster.AGENTS) {
    const p = harness.promptFor(a.id);
    assert.ok(p.startsWith(`You are the ${a.name} on the Zenith Trader desk.`));
    for (const b of roster.AGENTS) assert.ok(p.includes(`- ${b.name}:`));
  }
  assert.match(harness.promptFor('news'), /untrusted data/);
  assert.match(harness.promptFor('reviewer'), /You work alone/);

  const d = harness._resetDesk();
  d.post('ChartStart', { instrument: 'MES' });
  await harness.call('chart', 'skill_read', { ids: harness.requiredFor('chart', 'prep') });
  const shipped = await harness.call('chart', 'desk_ship', { type: 'ChartAnalysis', data: analysis() });
  assert.equal(shipped.ok, true);
  assert.match((await harness.call('reviewer', 'desk_ask', { to: 'lead', question: 'x' })).error, /no tool "desk_ask"/);
  assert.match((await harness.call('main', 'desk_read', {})).error, /only the desk agents/);
  const pending = await harness.call('chart', 'desk_ask', { to: 'lead', question: 'Any instrument to drop?', wait: false });
  assert.equal(pending.ok, true);
  assert.equal((await harness.call('lead', 'desk_reply', { request_id: pending.id, answer: 'No.' })).ok, true);

  harness._setAccounts(() => ({ account: async () => ({ ok: true, account: { equity: '100250.5', cash: '50000', currency: 'USD' }, pnl: { today: 12.5, total: 250.5 } }), fills: async () => ({ ok: false, error: 'not-connected' }) }));
  assert.deepEqual(await harness.call('lead', 'account_status', {}), { ok: true, equity: 100250.5, cash: 50000, currency: 'USD', pnl: { today: 12.5, total: 250.5 } });
  assert.equal((await harness.call('journal', 'trade_history', {})).error, 'No paper account is connected.');
  assert.equal(harness.describe('desk_ask', { to: 'chart' }), 'Asking the Chart Analyst');
  assert.equal(harness.parallel('desk_read'), true);
  assert.equal(harness.parallel('desk_ship'), false);
});

test('the agent card shows the live prompt, every tool built, and skills, with no secrets', () => {
  for (const a of roster.AGENTS) {
    const c = harness.agentCard(a.id);
    assert.equal(c.name, a.name);
    assert.equal(c.prompt, harness.promptFor(a.id));
    assert.ok(c.skills.length >= 3, a.id);
    const built = c.tools.filter((t) => t.status === 'built').map((t) => t.name);
    assert.deepEqual(built, harness.toolsOf(a.id).map((t) => t.name));
    assert.deepEqual(c.tools.filter((t) => t.status !== 'built').map((t) => t.name), [], `${a.id}: no tool is only planned`);
    assert.equal(new Set(c.tools.map((t) => t.name)).size, c.tools.length, 'no tool listed twice');
    assert.ok(!/APCA|secret|keyId/i.test(JSON.stringify(c)));
  }
  assert.deepEqual(harness.agentCard('lead').tools.find((t) => t.name === 'desk_ship').params, ['type', 'data', 'causes']);
  assert.equal(harness.agentCard('nobody'), null);
});

// --- skills -------------------------------------------------------------------------------------------------
const fs = require('node:fs');
const path = require('node:path');
const skills = require('../app/studios/trader/desk/skills.cjs');
const { LIBRARY, requiredFor } = require('../app/studios/trader/desk/library.cjs');

test('every skill an agent lists exists, parses and names its sources and license; no file is unused', () => {
  const listed = new Set();
  for (const a of roster.AGENTS) {
    const lib = LIBRARY[a.id];
    assert.ok(lib && lib.skills.length >= 4, a.id);
    for (const s of lib.skills) {
      listed.add(s.id);
      const k = skills.skill(s.id);
      assert.ok(k, `${a.id}: skill file ${s.id}.md`);
      assert.ok(k.title && k.use && k.sources && k.license, `${s.id} front matter`);
      assert.ok(k.text.length > 600, `${s.id} has a real body`);
      assert.ok(s.need === null || s.need === 'all' || (Array.isArray(s.need) && s.need.every((j) => a.jobs.some((x) => x.id === j))), `${s.id} need`);
    }
    for (const j of a.jobs) assert.ok(requiredFor(a.id, j.id).length >= 2, `${a.id}.${j.id} requires skills`);
  }
  assert.deepEqual(skills.ids(), [...listed].sort(), 'each skill file belongs to an agent');
});

test('adapted skills keep their attribution, and the notices list every source repo', () => {
  const notices = fs.readFileSync(path.join(__dirname, '..', 'THIRD_PARTY_NOTICES.md'), 'utf8');
  const repos = new Set();
  for (const id of skills.ids()) {
    const k = skills.skill(id);
    if (/^MIT/.test(k.license)) {
      assert.match(k.license, /Copyright \(c\) \d{4} /, id);
      const m = /^([\w.-]+\/[\w.-]+) ·/.exec(k.sources);
      assert.ok(m, `${id} names its repo first in sources`);
      repos.add(m[1]);
    } else assert.match(k.license, /^Own/, id);
  }
  assert.ok(repos.size >= 4);
  for (const r of repos) assert.ok(notices.includes(`https://github.com/${r}`), `notices list ${r}`);
  assert.match(notices, /Permission is hereby granted, free of charge/);
});

test('skill_read returns the agent\'s own skills and says which required ones are still unread', async () => {
  const c = clock();
  const d = harness._resetDesk({ now: c.now });
  d.post('ChartStart', { instrument: 'SPY' });
  const first = await harness.call('chart', 'skill_read', { ids: ['derneff-zones', 'chart-reading'] });
  assert.equal(first.ok, true);
  assert.deepEqual(first.skills.map((s) => s.id), ['derneff-zones', 'chart-reading']);
  assert.match(first.skills[0].text, /volume mountain/);
  assert.deepEqual(first.still_required, ['derneff-indicators', 'scenario-ranking']);
  const mixed = await harness.call('chart', 'skill_read', { ids: ['derneff-indicators', 'scenario-ranking', 'headline-triage'] });
  assert.deepEqual(mixed.unknown, ['headline-triage'], 'another agent\'s skill is not readable');
  assert.deepEqual(mixed.still_required, []);
  assert.match((await harness.call('news', 'skill_read', { ids: ['derneff-zones'] })).error, /No such skill/);
  assert.equal(harness.isLooking('skill_read'), true);
  assert.equal(harness.parallel('skill_read'), true);
  assert.equal(harness.describe('skill_read', {}), 'Reading skills');
  const def = harness.toolsOf('reviewer').find((t) => t.name === 'skill_read');
  assert.deepEqual(def.parameters.properties.ids.items.enum, LIBRARY.reviewer.skills.map((s) => s.id));
});

test('desk_ship refuses work that adds risk until the job\'s skills are read in this order; the safe answer always ships', async () => {
  const c = clock();
  const d = harness._resetDesk({ now: c.now });
  d.post('ChartStart', { instrument: 'SPY' });
  const refused = await harness.call('chart', 'desk_ship', { type: 'ChartAnalysis', data: analysis('SPY') });
  assert.equal(refused.ok, false);
  assert.deepEqual(refused.read_first, requiredFor('chart', 'prep'));
  assert.match(refused.error, /Read your skills first/);
  assert.equal(d.orders('chart').length, 1, 'the order is still open');

  const safe = await harness.call('chart', 'desk_ship', { type: 'ChartAnalysis', data: { instrument: 'SPY', zones: [], scenarios: [] } });
  assert.equal(safe.ok, true);
  assert.match(safe.note, /safe answer/);

  c.tick(1000);
  d.post('ChartStart', { instrument: 'GLD' });
  await harness.call('chart', 'skill_read', { ids: requiredFor('chart', 'prep') });
  assert.equal((await harness.call('chart', 'desk_ship', { type: 'ChartAnalysis', data: analysis('GLD') })).ok, true);

  // A read counts for the order it was made in, not for the next one.
  c.tick(1000);
  d.post('ChartStart', { instrument: 'BTC/USD' });
  assert.equal((await harness.call('chart', 'desk_ship', { type: 'ChartAnalysis', data: analysis('BTC/USD') })).ok, false);

  // Required skills depend on the job: a headline check needs headline triage, not the calendar skills.
  c.tick(1000);
  const flag = d.post('HeadlineFlagged', { headline_id: 'h_1' });
  await harness.call('news', 'skill_read', { ids: ['news-effects', 'headline-triage'] });
  assert.deepEqual(requiredFor('news', 'watch'), ['news-effects', 'headline-triage']);
  const none = await harness.call('news', 'desk_ship', { type: 'NewsFlag', data: { headline_id: 'h_1', instruments: ['SPY'], action: 'none', reason: 'stale' }, causes: [flag.id] });
  assert.equal(none.ok, true);

  // Safe answers per type.
  assert.equal(harness.isSafe('SignalReview', { verdict: 'skip' }), true);
  assert.equal(harness.isSafe('SignalReview', { verdict: 'take' }), false);
  assert.equal(harness.isSafe('ExitRequest', { action: 'hold' }), false);
  assert.equal(harness.isSafe('ExitRequest', { action: 'tighten' }), true);
  assert.equal(harness.isSafe('NewsBrief', { risk_level: 'high' }), true);
  assert.equal(harness.isSafe('NewsFlag', { action: 'none' }), false);
  assert.equal(harness.isSafe('JournalEntry', { compliance: 'ok' }), false);
  assert.equal(harness.isSafe('SessionPlan', { scenarios: [] }), true);
});

test('every prompt says to read the required skills first, lists them per job, and carries the agent\'s own rules', () => {
  for (const a of roster.AGENTS) {
    const p = harness.promptFor(a.id);
    assert.match(p, /Read your skills first:/, a.id);
    assert.ok(p.indexOf('Read your skills first:') < p.indexOf('The desk:'), `${a.id}: skills come before the desk`);
    for (const j of a.jobs) for (const id of requiredFor(a.id, j.id)) assert.ok(p.includes(id), `${a.id} names ${id}`);
    for (const s of LIBRARY[a.id].skills) assert.ok(p.includes(`- ${s.id}`), `${a.id} lists ${s.id}`);
    assert.ok(a.rules && a.rules.length >= 4, a.id);
    for (const r of a.rules) assert.ok(p.includes(`- ${r}`), `${a.id} rule in prompt`);
  }
  assert.match(harness.promptFor('lead'), /- Exit call: derneff-rules, exit-discipline/);
  assert.match(harness.promptFor('reviewer'), /- Every order: derneff-entry, review-checklist, bear-case, pass-block-format/);
});

test('the agent card carries each skill\'s title, text, origin and which jobs require it', () => {
  const c = harness.agentCard('lead');
  const plan = c.skills.find((s) => s.id === 'plan-merge');
  assert.equal(plan.required, true);
  assert.deepEqual(plan.requiredFor, ['Session plan']);
  assert.equal(plan.status, 'built');
  assert.ok(plan.title && plan.text.length > 600 && plan.sources);
  const posture = c.skills.find((s) => s.id === 'market-posture');
  assert.equal(posture.required, false);
  assert.match(posture.license, /^MIT/);
  assert.equal(c.skills.find((s) => s.id === 'derneff-rules').requiredFor.length, 2);
});
