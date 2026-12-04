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
const JOURNAL = { window: 'newyork', taken: [], skipped: [], compliance: 'unclear', notes: 'late' };
const checklist = { zone_clean: true, candle2_strong: true, htf_agrees: true, no_conflict: true, news_clear: true, not_sideways: true, rr_ok: true, in_plan: true };

function clock() { let t = Date.parse('2026-12-01T14:00:00Z'); return { now: () => t, tick: (ms) => { t += ms; } }; }

test('the roster has four agents (JEV System-1 plus three LLM agents) with distinct ids and names, each able to ship', () => {
  assert.equal(roster.AGENTS.length, 4);
  assert.deepEqual(roster.AGENTS.map((a) => a.name), ['JEV Decision Engine', 'Chart Analyst', 'Desk Lead', 'Journal Reviewer']);
  assert.equal(new Set(roster.AGENTS.map((a) => a.id)).size, 4);
  for (const a of roster.AGENTS) {
    assert.ok(a.ships.length && a.jobs.length && a.safe && a.duty, a.id);
    for (const j of a.jobs) for (const t of j.ships) assert.ok(a.ships.includes(t), `${a.id}.${j.id} ships ${t}`);
    for (const b of a.asks) assert.ok(roster.agent(b), `${a.id} asks ${b}`);
  }
});

test('the LLM agents run on the desk model at its effort, JEV on System-1; the card says which', () => {
  for (const a of roster.AGENTS.filter((x) => !x.system1)) {
    assert.equal(roster.modelOf(a), roster.DESK_MODEL.id, a.id);
    assert.equal(roster.effortOf(a), a.effort || roster.DESK_MODEL.effort, a.id);
    assert.equal(harness.agentCard(a.id).modelLabel, `${roster.DESK_MODEL.name} · ${roster.effortOf(a)}`);
  }
  assert.equal(roster.modelOf(roster.agent('jev')), 'jev-latest');
  assert.equal(harness.agentCard('jev').modelLabel, 'TypeSafe System-1 · jev-latest');
});

test('chart start wakes the Chart Analyst; plan start hands the prep work to the Desk Lead', () => {
  const d = createDesk();
  const prep = d.post('PrepStart', { window: 'newyork', instruments: ['MES'] });
  assert.deepEqual(d.orders().map((o) => o.agent), [], 'news triage is JEV System-1 now: prep opens no LLM order');
  const cs = d.post('ChartStart', { window: 'newyork', instrument: 'MES' });
  assert.deepEqual(d.orders('chart').map((o) => o.trigger), [cs.id]);

  const c = d.ship('chart', 'ChartAnalysis', analysis()); // the cause is filled in from the one open order
  assert.equal(c.ok, true); assert.equal(c.version, 1); assert.equal(c.closed.length, 1);
  const n = d.ship('jev', 'NewsBrief', brief, [prep.id]);
  assert.equal(n.ok, true);
  assert.equal(d.orders('lead').length, 0, 'the lead waits for code to start the plan');

  const ps = d.post('PlanStart', { window: 'newyork', inputs: [c.id, n.id, 'evt_missing'] });
  const lead = d.orders('lead');
  assert.equal(lead.length, 1);
  assert.equal(lead[0].name, 'Steering playbook');
  assert.deepEqual(lead[0].inputs, [ps.id, c.id, n.id], 'the named inputs, unknown ids left out');
  const text = d.brief(lead[0].id);
  assert.match(text, /ChartAnalysis evt_.* v1 from Chart Analyst/);
  assert.match(text, /NewsBrief evt_.* from JEV Decision Engine/);
  assert.match(text, /Finish by shipping SessionPlan/);

  const p = d.ship('lead', 'SessionPlan', { instruments: ['MES'], scenarios: [{ instrument: 'MES', rank: 1 }], watch_zones: [{ instrument: 'MES', id: 'Z3' }], notes: 'Long from Z3 only.' }, [ps.id]);
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.equal(d.orders().length, 0);
});

test('a second ChartAnalysis gets the next version and the lead is not woken twice by half a pair', () => {
  const d = createDesk();
  d.post('PrepStart', {});
  d.ship('chart', 'ChartAnalysis', analysis()); d.ship('jev', 'NewsBrief', brief);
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
  assert.match(d.ship('chart', 'SessionPlan', {}).error, /Chart Analyst cannot ship SessionPlan/);
  assert.match(d.ship('news', 'SessionPlan', {}).error, /unknown agent news/);
  assert.match(d.ship('chart', 'ChartAnalysis', analysis(), ['evt_nope']).error, /unknown cause/);
});

test('JEV can take only with a clean checklist, an agreeing cross-check and cited ids', () => {
  const d = createDesk();
  const cand = d.post('SetupCandidate', { id: 'cand_1', instrument: 'MES', zone: 'Z3', dir: 'long' });
  assert.equal(d.orders().length, 0, 'a candidate is reviewed by JEV in code, not by an LLM order');
  const review = (over) => ({ candidate_id: cand.id, verdict: 'take', confidence: 0.7, checklist, bear_case: 'Could fail at R1.', cross_check: 'agree', cited_ids: ['Z3'], why: 'Clean zone, strong exit.', ...over });
  // A take needs rr_ok, news_clear and in_plan, at least 5 of the 8 checklist items, and a cross-check note.
  const bad = d.ship('jev', 'SignalReview', review({ checklist: { ...checklist, news_clear: false, zone_clean: false, candle2_strong: false, htf_agrees: false }, cross_check: ' ' }));
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.problems, ['a take requires news_clear to be true', 'a take needs at least 5 of 8 checklist items true (got 4)', 'a take needs a cross_check note']);
  assert.equal(d.ship('jev', 'SignalReview', review({ candidate_id: 'cand_x' })).ok, false);
  assert.equal(d.ship('jev', 'SignalReview', review({ verdict: 'skip', checklist: { ...checklist, rr_ok: false }, cross_check: 'differ' })).ok, true, 'a skip needs no clean checklist');
  assert.equal(d.ship('jev', 'SignalReview', review()).ok, true);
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
  assert.match(d.ask('jev', 'lead', 'hi').error, /works alone/);
  assert.match(d.ask('journal', 'chart', 'hi').error, /may ask only Desk Lead/);
  assert.equal(d.ask('chart', 'lead', 'Should Z9 be in play?').ok, true);
  assert.match(d.ask('lead', 'chart', 'Which zone?').error, /waiting on your answer/);
  assert.equal(d.waitReply('evt_none', 0) instanceof Promise, true);
});

test('each agent reads only its own types; the Chart Analyst cannot see the news', () => {
  const d = createDesk();
  d.post('PrepStart', {});
  const nb = d.ship('jev', 'NewsBrief', brief);
  d.ship('chart', 'ChartAnalysis', analysis());
  assert.match(d.read('chart', { type: 'NewsBrief' }).error, /does not read NewsBrief/);
  assert.match(d.read('chart', { id: nb.id }).error, /outside what Chart Analyst reads/);
  assert.equal(d.read('journal', { type: 'ChartAnalysis' }).events[0].version, 1);
  assert.equal(d.read('lead', { limit: 50 }).events.length, 3);
});

test('an order past its deadline expires and is logged; late shipping closes nothing', () => {
  const c = clock();
  const d = createDesk({ now: c.now });
  const end = d.post('WindowEnd', { window: 'newyork' });
  assert.equal(d.orders('journal')[0].name, 'Cycle journal');
  c.tick(89000); assert.equal(d.sweep().length, 0);
  c.tick(2000); assert.equal(d.sweep().length, 1);
  assert.equal(d.latest('JobExpired').data.agent, 'journal');
  assert.equal(d.latest('JobExpired').data.job, 'journal');
  assert.equal(d.orders('journal').length, 0);
  const late = d.ship('journal', 'JournalEntry', JOURNAL, [end.id]);
  assert.equal(late.ok, true, JSON.stringify(late));
  assert.deepEqual(late.closed, []);
});

test('free text over its limit is cut, not refused; fixed choices stay strict', () => {
  const d = createDesk();
  const cand = d.post('SetupCandidate', { id: 'cand_1', instrument: 'MES', zone: 'Z3', dir: 'long' });
  const skip = { candidate_id: cand.id, verdict: 'skip', confidence: 0.6, checklist: { ...checklist, rr_ok: false }, bear_case: 'x'.repeat(2000), cross_check: 'differ', cited_ids: ['Z3'], why: 'y'.repeat(400) };
  const r = d.ship('jev', 'SignalReview', skip);
  assert.equal(r.ok, true);
  assert.match(r.note, /data.why/);
  const shipped = d.find(r.id).data;
  assert.equal(shipped.why.length, 300);
  assert.ok(shipped.why.endsWith('…'));
  d.post('SetupCandidate', { id: 'cand_2', instrument: 'MES', zone: 'Z3', dir: 'long' });
  assert.equal(d.ship('jev', 'SignalReview', { ...skip, candidate_id: 'cand_2', verdict: 'maybe' }).ok, false, 'an enum is never cut or guessed');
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
  assert.deepEqual(names('jev'), ['desk_read', 'desk_ship', 'skill_read', 'market_scan', 'chart_analytics', 'md_write', 'md_read']);
  assert.deepEqual(names('chart'), ['desk_read', 'desk_ship', 'skill_read', 'desk_ask', 'desk_reply', 'market_scan', 'chart_analytics', 'chart_brief', 'market_bars', 'zones_list', 'md_write', 'md_read']);
  assert.deepEqual(names('lead'), ['desk_read', 'desk_ship', 'skill_read', 'desk_ask', 'desk_reply', 'market_scan', 'chart_analytics', 'desk_state', 'positions_list', 'alert_user', 'md_write', 'md_read']);
  assert.deepEqual(names('journal'), ['desk_read', 'desk_ship', 'skill_read', 'desk_ask', 'account_status', 'trade_history', 'journal_query', 'setup_candidates', 'md_write', 'md_read']);
  assert.deepEqual(harness.defsFor('main', {}), []);
  for (const a of roster.AGENTS) {
    const p = harness.promptFor(a.id);
    assert.ok(p.startsWith(`You are the ${a.name} on the Zenith Trader desk.`));
    for (const b of roster.AGENTS) assert.ok(p.includes(`- ${b.name}:`));
    for (const r of a.rules) assert.ok(p.includes(`- ${r}`), `${a.id} rule in prompt`);
    assert.match(p, new RegExp(`The desk \\(${roster.AGENTS.length} agents`));
  }

  const d = harness._resetDesk();
  d.post('ChartStart', { instrument: 'MES' });
  const shipped = await harness.call('chart', 'desk_ship', { type: 'ChartAnalysis', data: analysis() });
  assert.equal(shipped.ok, true);
  assert.match((await harness.call('jev', 'desk_ask', { to: 'lead', question: 'x' })).error, /no tool "desk_ask"/);
  assert.match((await harness.call('main', 'desk_read', {})).error, /only the desk agents/);
  const pending = await harness.call('chart', 'desk_ask', { to: 'lead', question: 'Any instrument to drop?', wait: false });
  assert.equal(pending.ok, true);
  assert.equal((await harness.call('lead', 'desk_reply', { request_id: pending.id, answer: 'No.' })).ok, true);

  harness._setAccounts(() => ({ account: async () => ({ ok: true, account: { equity: '100250.5', cash: '50000', currency: 'USD' }, pnl: { today: 12.5, total: 250.5 } }), fills: async () => ({ ok: false, error: 'not-connected' }) }));
  assert.deepEqual(await harness.call('journal', 'account_status', {}), { ok: true, equity: 100250.5, cash: 50000, currency: 'USD', pnl: { today: 12.5, total: 250.5 } });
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

test('every skill an agent lists exists, parses and names its sources and license', () => {
  for (const a of roster.AGENTS) {
    const lib = LIBRARY[a.id];
    assert.ok(lib && lib.skills.length >= 4, a.id);
    for (const s of lib.skills) {
      const k = skills.skill(s.id);
      assert.ok(k, `${a.id}: skill file ${s.id}.md`);
      assert.ok(k.title && k.use && k.sources && k.license, `${s.id} front matter`);
      assert.ok(k.text.length > 600, `${s.id} has a real body`);
      assert.ok(s.need === null || s.need === 'all' || (Array.isArray(s.need) && s.need.every((j) => a.jobs.some((x) => x.id === j))), `${s.id} need`);
    }
    for (const j of a.jobs) assert.ok(requiredFor(a.id, j.id).length >= 2, `${a.id}.${j.id} requires skills`);
  }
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
    } else assert.match(k.license, /^(Own|internal)/, id);
  }
  assert.ok(repos.size >= 4);
  for (const r of repos) assert.ok(notices.includes(`https://github.com/${r}`), `notices list ${r}`);
  assert.match(notices, /Permission is hereby granted, free of charge/);
});

test('skill_read returns the agent\'s own skills and says which required ones are still unread', async () => {
  const c = clock();
  const d = harness._resetDesk({ now: c.now });
  d.post('ChartStart', { instrument: 'SPY' });
  const first = await harness.call('chart', 'skill_read', { ids: ['golden-rules', 'chart-reading'] });
  assert.equal(first.ok, true);
  assert.deepEqual(first.skills.map((s) => s.id), ['golden-rules', 'chart-reading']);
  assert.ok(first.skills[0].text.length > 600);
  assert.deepEqual(first.still_required, ['derneff-volume-zones']);
  const mixed = await harness.call('chart', 'skill_read', { ids: ['derneff-volume-zones', 'postmortem'] });
  assert.deepEqual(mixed.unknown, ['postmortem'], 'another agent\'s skill is not readable');
  assert.deepEqual(mixed.still_required, []);
  assert.match((await harness.call('journal', 'skill_read', { ids: ['chart-reading'] })).error, /No such skill/);
  assert.equal(harness.isLooking('skill_read'), true);
  assert.equal(harness.parallel('skill_read'), true);
  assert.equal(harness.describe('skill_read', {}), 'Reading skills');
  for (const a of roster.AGENTS) {
    const def = harness.toolsOf(a.id).find((t) => t.name === 'skill_read');
    assert.deepEqual(def.parameters.properties.ids.items.enum, LIBRARY[a.id].skills.map((s) => s.id), a.id);
  }
});

test('desk_ship does not wait on skill reads (skills are packed into the order); safe answers per type', async () => {
  const c = clock();
  const d = harness._resetDesk({ now: c.now });
  d.post('ChartStart', { instrument: 'SPY' });
  const shipped = await harness.call('chart', 'desk_ship', { type: 'ChartAnalysis', data: analysis('SPY') });
  assert.equal(shipped.ok, true, JSON.stringify(shipped));
  assert.equal(d.orders('chart').length, 0);

  assert.equal(harness.isSafe('SignalReview', { verdict: 'skip' }), true);
  assert.equal(harness.isSafe('SignalReview', { verdict: 'take' }), false);
  assert.equal(harness.isSafe('ExitRequest', { action: 'hold' }), false);
  assert.equal(harness.isSafe('ExitRequest', { action: 'tighten' }), true);
  assert.equal(harness.isSafe('NewsBrief', { risk_level: 'high' }), true);
  assert.equal(harness.isSafe('NewsFlag', { action: 'none' }), false);
  assert.equal(harness.isSafe('JournalEntry', { compliance: 'ok' }), false);
  assert.equal(harness.isSafe('SessionPlan', { scenarios: [] }), true);
});

test('every prompt carries the agent\'s own rules, the desk, the safe answer, and tells it to ship in one step', () => {
  for (const a of roster.AGENTS) {
    const p = harness.promptFor(a.id);
    assert.ok(a.rules && a.rules.length >= 2, a.id);
    for (const r of a.rules) assert.ok(p.includes(`- ${r}`), `${a.id} rule in prompt`);
    assert.ok(p.indexOf('Your rules:') < p.indexOf('The desk ('), `${a.id}: rules come before the desk`);
    assert.ok(p.includes(a.safe), `${a.id} names its safe answer`);
    assert.match(p, /desk_ship/);
  }
});

test('the agent card carries each skill\'s title, text, origin and which jobs require it', () => {
  const c = harness.agentCard('lead');
  const plan = c.skills.find((s) => s.id === 'steering-playbook');
  assert.equal(plan.required, true);
  assert.deepEqual(plan.requiredFor, ['Steering playbook']);
  assert.equal(plan.status, 'built');
  assert.ok(plan.title && plan.text.length > 600 && plan.sources);
  const micro = c.skills.find((s) => s.id === 'market-microstructure');
  assert.equal(micro.required, false);
  assert.deepEqual(micro.requiredFor, []);
  const j = harness.agentCard('journal').skills.find((s) => s.id === 'postmortem');
  assert.deepEqual(j.requiredFor, ['Period review']);
  assert.match(j.license, /^MIT/);
  assert.equal(harness.agentCard('journal').skills.find((s) => s.id === 'golden-rules').requiredFor.length, 2);
});

