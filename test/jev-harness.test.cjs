'use strict';
require('./tmpclean.cjs');

// End-to-end verification of Zenith's lean Rust-first Jev harness (Axioms 1–6)
// across the 3 active studios (base, design, skillcreator).

const { app } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-jev-test-'));
app.setPath('userData', path.join(tmp, 'userData'));
app.setPath('sessionData', path.join(tmp, 'session'));

process.env.ZENITH_IDLE_MS = '3000';
process.env.ZENITH_RETRIES = '100,200';
process.env.ZENITH_PLAN_CHECK = '0';
process.env.ZENITH_GOAL_GATE = '0';
app.on('window-all-closed', () => {});

let passed = 0, failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed++; console.log('  ok    ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? '\n        ' + String(detail).replace(/\s+/g, ' ').slice(0, 800) : '')); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };

function startMockJev() {
  const requests = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      let j = {};
      try { j = JSON.parse(body || '{}'); } catch {}
      requests.push(j);
      const answers = {};
      const st = String(j.state || '');
      const stObj = json(st);
      const reqText = stObj && typeof stObj.request === 'string'
        ? stObj.request
        : ((st.match(/"request"\s*:\s*"((?:\\.|[^"])*)"/) || [])[1] || st);
      const qList = Array.isArray(j.questions)
        ? j.questions
        : (j.questions && typeof j.questions === 'object'
            ? Object.entries(j.questions).map(([name, cfg]) => ({ name, ...(cfg || {}) }))
            : []);
      for (const q of qList) {
        if (!q || !q.name) continue;
        if (q.type === 'noul') {
          if (q.name === 'need_web_check' || q.name === 'need_tweaks' || q.name === 'need_design_lib') {
            answers[q.name] = { noul: 0.91 };
          } else if (q.name === 'need_research' && /research|github|search|skill/i.test(reqText)) {
            answers[q.name] = { noul: 0.89 };
          } else if (q.name === 'cand_skill_0' || q.name === 'cand_skill_1') {
            answers[q.name] = { noul: 0.88 };
          } else if (q.name === 'need_export' || q.name === 'need_browser') {
            answers[q.name] = { noul: /export|pdf|browser/i.test(reqText) ? 0.9 : 0.1 };
          } else {
            answers[q.name] = { noul: 0.2 };
          }
        } else if (q.type === 'choice' && Array.isArray(q.options) && q.options.length) {
          const ch = q.options.includes('parallel_team') ? 'parallel_team'
            : q.options.includes('create_new') ? 'create_new'
              : q.options.find((o) => o !== 'none') || q.options[0];
          answers[q.name] = { choice: ch, probabilities: { [ch]: 0.9 } };
        } else if (q.type === 'score') {
          answers[q.name] = { score: 0.8 };
        }
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ model: j.model || 'jev-latest', answers, usage: { input_tokens: 40, output_tokens: 8 } }));
    });
  });
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      resolve({
        url: 'http://127.0.0.1:' + srv.address().port + '/v1/systemone',
        requests,
        close: () => new Promise((ok) => srv.close(() => ok())),
      });
    });
  });
}

function serveRawWire(handler) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      let parsed = null;
      try { parsed = JSON.parse(body || '{}'); } catch {}
      seen.push({ url: req.url, headers: req.headers, body: parsed });
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      handler(seen.length, res);
    });
  });
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => resolve({ srv, seen, base: 'http://127.0.0.1:' + srv.address().port }));
  });
}

app.whenReady().then(async () => {
  const { start } = require('./mock-provider.cjs');
  const mock = await start();
  const jev = await startMockJev();
  process.env.ZENITH_JEV_URL = jev.url;

  const providers = require('../app/providers.cjs');
  const catalog = require('../app/catalog.cjs');
  const decision = require('../app/decision.cjs');
  decision.setPrefs({ enabled: true, model: 'jev-latest' });

  providers.chatTarget = () => ({ url: mock.url, key: 'test' });
  const LEAD = { group: 'api', provider: 'mockA', id: 'lead-1', name: 'Lead' };
  const model = (provider, id, level) => ({ key: provider + '/' + id, group: 'api', provider, providerName: provider, id, name: id, level, note: 'mock', billing: 'test', efforts: null });
  const roster = [
    model('mockA', 'good-h', 'high'),
    model('mockB', 'good-h2', 'high'),
    model('mockA', 'good-1', 'medium'),
    model('mockB', 'good-2', 'medium'),
  ];
  catalog.roster = async () => roster;
  catalog.effortsOf = async () => null;

  const chat = require('../app/chat.cjs');
  const swarm = require('../app/swarm.cjs');
  const engine = require('../app/engine.cjs');
  const harness = require('../app/harness/index.cjs');
  const jevRouter = require('../app/harness/jev-router.cjs');
  const studios = require('../app/studios/registry.cjs');
  const designEditmode = require('../app/studios/design/editmode.cjs');
  const designMd = require('../app/studios/design/design-md.cjs');
  const designWorkspace = require('../app/studios/design/workspace.cjs');
  const rust = require('../app/rust-bridge.cjs');

  const ws = path.join(tmp, 'ws');
  fs.mkdirSync(ws, { recursive: true });
  chat.configure({ root: () => ws });

  const sendTurn = (messages, extra = {}) => new Promise((resolve) => {
    const events = [];
    const contents = { isDestroyed: () => false, send: (_ch, ev) => { events.push(ev); if (ev.type === 'done' || ev.type === 'error') resolve(events); } };
    chat.send(contents, { model: LEAD, messages, session: extra.session || ('s-' + Math.random().toString(36).slice(2, 8)), access: 'turbo', effort: 'medium', ...extra });
  });

  /* ---------- A. Pre-routing + KV Cache Invariance across all 3 active studios ---------- */
  console.log('\nA. Jev pre-routing, live inventory visibility & KV cache invariance');
  mock.brain = () => ({ text: 'Done.' });

  await sendTurn([{ role: 'user', content: 'Build a responsive interactive dashboard HTML page' }], { studio: 'base', work: 'team', session: 'kv-base-1' });
  const sysBase1 = mock.log[0] && mock.log[0].sys;
  const msgBase1 = mock.log[0] && mock.log[0].messages[0] && mock.log[0].messages[0].content;
  const toolsBase1 = (mock.log[0] && mock.log[0].tools) || [];
  const jevReqBase = jev.requests[0] || {};
  swarm.reset(); mock.reset();

  await sendTurn([{ role: 'user', content: 'Write a quick Python CLI CSV parser' }], { studio: 'base', work: 'team', session: 'kv-base-2' });
  const sysBase2 = mock.log[0] && mock.log[0].sys;
  swarm.reset(); mock.reset();

  const qKeysBase = jevReqBase.questions && typeof jevReqBase.questions === 'object'
    ? (Array.isArray(jevReqBase.questions) ? jevReqBase.questions : Object.keys(jevReqBase.questions))
    : [];
  check('base: Jev receives live inventory (skills, tool groups, presets) and <= 32 questions',
    jev.requests.length >= 2 &&
    typeof jevReqBase.state === 'string' &&
    jevReqBase.state.includes('availableSkills') &&
    jevReqBase.state.includes('availableToolGroups') &&
    jevReqBase.state.includes('availablePresets') &&
    qKeysBase.length > 0 && qKeysBase.length <= 32,
    JSON.stringify({ reqs: jev.requests.length, qCount: qKeysBase.length, keys: Object.keys(jevReqBase) }));
  check('base: user message receives live [Zenith Jev Route] & pre-routed web tools without mutating systemPrompt',
    typeof msgBase1 === 'string' && msgBase1.includes('[Zenith Jev Route') && msgBase1.includes('source=jev') &&
    toolsBase1.includes('smart_call') && toolsBase1.includes('page_check') &&
    sysBase1 === sysBase2 && sysBase1.length > 100,
    JSON.stringify({ sameSys: sysBase1 === sysBase2, msgHead: String(msgBase1).slice(0, 140) }));

  const jevCountBeforeDesign = jev.requests.length;
  await sendTurn([{ role: 'user', content: 'Design an interactive pricing card component in App.jsx' }], { studio: 'design', session: 'kv-design-1' });
  const sysDesign1 = mock.log[0] && mock.log[0].sys;
  const msgDesign1 = mock.log[0] && mock.log[0].messages[0] && mock.log[0].messages[0].content;
  const toolsDesign1 = (mock.log[0] && mock.log[0].tools) || [];
  const jevReqDesign = jev.requests[jevCountBeforeDesign] || {};
  mock.reset();

  await sendTurn([{ role: 'user', content: 'Create a dark editorial bento dashboard page in App.jsx' }], { studio: 'design', session: 'kv-design-2' });
  const sysDesign2 = mock.log[0] && mock.log[0].sys;
  mock.reset();

  check('design: Jev receives CoDesign resources & method skills, injects route note & keeps static prompt prefix',
    jevReqDesign.state && jevReqDesign.state.includes('availableResources') &&
    typeof msgDesign1 === 'string' && msgDesign1.includes('[Zenith Jev Route') && msgDesign1.includes('source=jev') &&
    toolsDesign1.includes('smart_call') && toolsDesign1.includes('tweaks') &&
    sysDesign1 === sysDesign2,
    JSON.stringify({ sameSys: sysDesign1 === sysDesign2, hasRes: String(jevReqDesign.state || '').includes('availableResources') }));

  const jevCountBeforeSkill = jev.requests.length;
  await sendTurn([{ role: 'user', content: 'Research GitHub skills and create a new testing workflow skill' }], { studio: 'skillcreator', session: 'kv-skill-1' });
  const sysSkill1 = mock.log[0] && mock.log[0].sys;
  const msgSkill1 = mock.log[0] && mock.log[0].messages[0] && mock.log[0].messages[0].content;
  const toolsSkill1 = (mock.log[0] && mock.log[0].tools) || [];
  const jevReqSkill = jev.requests[jevCountBeforeSkill] || {};
  mock.reset();

  await sendTurn([{ role: 'user', content: 'Validate an existing SKILL.md draft' }], { studio: 'skillcreator', session: 'kv-skill-2' });
  const sysSkill2 = mock.log[0] && mock.log[0].sys;
  mock.reset();

  check('skillcreator: Jev routes workflow/skills & keeps systemPrompt byte-for-byte invariant across turns',
    jevReqSkill.state && jevReqSkill.state.includes('availableSkills') &&
    typeof msgSkill1 === 'string' && msgSkill1.includes('[Zenith Jev Route') && msgSkill1.includes('source=jev') &&
    toolsSkill1.includes('smart_call') && toolsSkill1.includes('web_search') && toolsSkill1.includes('github_search') &&
    sysSkill1 === sysSkill2,
    JSON.stringify({ sameSys: sysSkill1 === sysSkill2, tools: toolsSkill1 }));

  /* ---------- B. smart_call (list, route, unlock) + immediate next-round schema refresh ---------- */
  console.log('\nB. smart_call capability listing, unlocking & mid-turn API schema refresh');
  const directList = await jevRouter.smartCall({ action: 'list' }, {
    studio: 'design',
    role: 'main',
    root: ws,
    activeTools: ['inspect_workspace', 'skill', 'preview', 'done', 'smart_call'],
  });
  check('smart_call { action: "list" } exposes live active vs unlockable tools, skills, and resources',
    directList && directList.studio === 'design' &&
    Array.isArray(directList.coreTools) && directList.coreTools.includes('preview') &&
    Array.isArray(directList.toolGroups) && directList.toolGroups.some((g) => g.group === 'export' && g.active === false) &&
    Array.isArray(directList.skills) && directList.skills.length > 0 &&
    Array.isArray(directList.resources) && directList.resources.length > 0,
    JSON.stringify(directList).slice(0, 500));

  let designStep = 0;
  mock.brain = (req) => {
    designStep++;
    if (designStep === 1) {
      return { calls: [{ name: 'smart_call', args: { action: 'unlock', unlock_tools: ['export_artifact', 'decompose_to_ui_kit'] } }] };
    }
    return { text: 'Export unlocked on round 2.' };
  };
  await sendTurn([{ role: 'user', content: 'Build a minimal card showcase in App.jsx' }], { studio: 'design', session: 'unlock-refresh-1' });
  const r1Tools = (mock.log[0] && mock.log[0].tools) || [];
  const r2Tools = (mock.log[1] && mock.log[1].tools) || [];
  check('mid-turn smart_call unlock refreshes API tools schema on the very next round (toolsSig fix)',
    mock.log.length === 2 &&
    !r1Tools.includes('export_artifact') && !r1Tools.includes('decompose_to_ui_kit') &&
    r2Tools.includes('export_artifact') && r2Tools.includes('decompose_to_ui_kit'),
    JSON.stringify({ r1Len: r1Tools.length, r2Len: r2Tools.length, hasExportR2: r2Tools.includes('export_artifact') }));
  mock.reset();

  /* ---------- C. Fallback (get_skill + unlock_from) & Offline Jev Resilience ---------- */
  console.log('\nC. On-demand fallback (unlock_from) & offline fallback when Jev unavailable');
  const unlockedByWrite = rust.callSync('harness.policy.unlock_from', {
    studio: 'base',
    name: 'write',
    args: { path: 'src/App.html', content: '<html></html>' },
    result: 'ok',
  });
  check('fallback: unlock_from unlocks page_check & page_audit on web file write',
    Array.isArray(unlockedByWrite) && unlockedByWrite.includes('page_check') && unlockedByWrite.includes('page_audit'));

  const savedJevUrl = process.env.ZENITH_JEV_URL;
  delete process.env.ZENITH_JEV_URL;
  decision.setPrefs({ enabled: false });
  const offBase = await jevRouter.routeTurn({ studio: 'base', role: 'main', request: 'Inspect web page UI Contrast and browser DOM', root: ws });
  const offDesign = await jevRouter.routeTurn({ studio: 'design', role: 'main', request: 'Export the deck as PDF after tweaks', root: ws });
  const offSkill = await jevRouter.routeTurn({ studio: 'skillcreator', role: 'main', request: 'Import a skill from github repository', root: ws });
  check('offline fallback works deterministically across base, design, and skillcreator when Jev disabled',
    offBase.source === 'offline' && offBase.unlockedTools.includes('page_check') &&
    offDesign.source === 'offline' && offDesign.unlockedTools.includes('export_artifact') &&
    offSkill.source === 'offline' && offSkill.unlockedTools.includes('skill_import_github'),
    JSON.stringify({ offBase: offBase.source, offDesign: offDesign.unlockedTools, offSkill: offSkill.unlockedTools }));

  /* ---------- D. Subagent Jev Inheritance & Per-Agent Tool Isolation ---------- */
  console.log('\nD. Subagent Jev pre-routing inheritance, decision gate & per-agent unlock isolation');
  process.env.ZENITH_JEV_URL = jev.url;
  decision.setPrefs({ enabled: true });

  swarm.reset(); mock.reset();
  let leadDoneSent = false;
  mock.brain = (req) => {
    if (req.who === 'lead') {
      if (req.step === 0) {
        return {
          calls: [{
            name: 'team_start',
            args: {
              goal: 'Build and verify widget module',
              success_when: ['Widget written'],
              plan: 'One worker builds and one worker checks.',
              managers: [
                { name: 'Builder', task: 'Build an HTML dashboard page widget cleanly', preset: 'design' },
                { name: 'Reviewer', task: 'Review helper utilities in plain text', preset: 'efficiency' },
              ],
            },
          }],
        };
      }
      const w = json(req.last);
      if (w && w.all_finished && !leadDoneSent) {
        leadDoneSent = true;
        return { text: 'Team complete.' };
      }
      return { calls: [{ name: 'subagent_wait', args: { timeout: 15 } }] };
    }
    // m1 unlocks browser mid-turn via smart_call; m2 finishes immediately
    if (req.who === 'm1' && req.step === 0) {
      return { calls: [{ name: 'smart_call', args: { action: 'unlock', unlock_tools: ['browser'] } }] };
    }
    return { text: 'Subagent finished.' };
  };

  await sendTurn([{ role: 'user', content: 'Coordinate a small team to build a widget page and review utilities' }], { studio: 'base', work: 'team', session: 'swarm-jev-1' });
  const m1Log0 = mock.log.find((e) => e.who === 'm1' && e.step === 0);
  const m1Log1 = mock.log.find((e) => e.who === 'm1' && e.step === 1);
  const m2Log0 = mock.log.find((e) => e.who === 'm2' && e.step === 0);
  const m1UserMsg = m1Log0 && m1Log0.messages[0] && m1Log0.messages[0].content || '';
  check('subagents inherit Jev route note in brief & smart_call guidance in system prompt',
    Boolean(m1Log0) && m1UserMsg.includes('[Zenith Jev Route') &&
    m1Log0.sys.includes('On-demand capabilities') && m1Log0.tools.includes('smart_call'),
    JSON.stringify({ hasBriefRoute: m1UserMsg.includes('[Zenith Jev Route'), hasSysNote: Boolean(m1Log0 && m1Log0.sys.includes('smart_call')) }));
  check('subagent mid-turn smart_call unlock updates m1 schemas without leaking into m2',
    Boolean(m1Log1) && !m1Log0.tools.includes('browser_snapshot') && m1Log1.tools.includes('browser_snapshot') &&
    Boolean(m2Log0) && !m2Log0.tools.includes('browser_snapshot'),
    JSON.stringify({ m1R1Browser: m1Log1 && m1Log1.tools.includes('browser_snapshot'), m2Browser: m2Log0 && m2Log0.tools.includes('browser_snapshot') }));

  // Verify subagent decision gate when Jev is disabled
  decision.setPrefs({ enabled: false });
  delete process.env.ZENITH_JEV_URL;
  const infNoDec = rust.callSync('swarm.orch.info', { caller: 'm1', toolCache: { studio: 'base', decisionAvailable: false, brainOn: false, talkOn: false, libraryRev: '0' } });
  check('swarm.orch.info gates subagent decision flag when decisionAvailable is false',
    infNoDec && infNoDec.toolFlags && infNoDec.toolFlags.decision === false,
    JSON.stringify(infNoDec && infNoDec.toolFlags));
  swarm.reset(); mock.reset();

  /* ---------- E. Lean Harness, Repeat-6 Circuit Breaker & OpenCode/Codex ---------- */
  console.log('\nE. Lean prompts/schemas, repeat-6 circuit breaker & OpenCode/Codex primitives');
  const baseStudio = studios.get('base');
  const baseSoloPrompt = baseStudio.systemPrompt({ solo: true, soloModel: 'GPT' }, '', { environment: () => 'Env', projectNotes: () => '' });
  const baseTeamPrompt = baseStudio.systemPrompt({ solo: false }, '', { environment: () => 'Env', projectNotes: () => '' });
  const designPrompt = studios.get('design').systemPrompt({ soloModel: 'GPT' }, '', { root: () => ws, environment: () => 'Env', projectNotes: () => '' });
  check('lean system prompts remove static skill/resource dumps while keeping Available Managers in team mode',
    !baseSoloPrompt.includes('get_skill { id } reads one') &&
    !baseTeamPrompt.includes('get_skill { id } reads one') &&
    baseTeamPrompt.includes('Available Managers (preset id') &&
    !designPrompt.includes('Available Open CoDesign Resources') &&
    baseTeamPrompt.includes('smart_call'),
    JSON.stringify({ soloLen: baseSoloPrompt.length, teamLen: baseTeamPrompt.length, designLen: designPrompt.length }));

  const baseScopedDefs = harness.defsFor('main', { scoped: true });
  const baseUnscopedDefs = harness.defsFor('main', {});
  harness.setStudio('design');
  const designScopedDefs = harness.defsFor('main', { scoped: true });
  const designUnscopedDefs = harness.defsFor('main', {});
  harness.setStudio('skillcreator');
  const skillScopedDefs = harness.defsFor('main', { scoped: true });
  const skillUnscopedDefs = harness.defsFor('main', {});
  harness.setStudio('base');
  check('scoped tool definitions strictly reduce schema count across base, design & skillcreator',
    baseScopedDefs.length < baseUnscopedDefs.length &&
    designScopedDefs.length < designUnscopedDefs.length &&
    skillScopedDefs.length < skillUnscopedDefs.length,
    JSON.stringify({
      base: [baseScopedDefs.length, baseUnscopedDefs.length],
      design: [designScopedDefs.length, designUnscopedDefs.length],
      skill: [skillScopedDefs.length, skillUnscopedDefs.length],
    }));

  // Repeat-6 circuit breaker in solo SessionGuard (hctx)
  const hctxGuard = harness.createSessionContext({ studio: 'base', root: ws, scratch: false, brain: false });
  const sampleFile = path.join(ws, 'repeat-check.txt');
  fs.writeFileSync(sampleFile, 'hello', 'utf8');
  for (let i = 1; i <= 5; i++) {
    await hctxGuard.call('main', 'read', { path: 'repeat-check.txt' });
  }
  const blocked6 = await hctxGuard.call('main', 'read', { path: 'repeat-check.txt' });
  hctxGuard.close();
  check('SessionGuard hard-blocks repeat #6 of identical tool call',
    blocked6 && typeof blocked6.error === 'string' && /repeat #6|Circuit breaker/i.test(blocked6.error),
    JSON.stringify(blocked6));

  // Repeat-6 circuit breaker in SwarmEngine
  swarm.begin(LEAD, null, {}, null, 'test breaker');
  for (let i = 1; i <= 5; i++) {
    await swarm.call('main', 'read', { path: 'repeat-check.txt' });
  }
  const swarmBlocked6 = await swarm.call('main', 'read', { path: 'repeat-check.txt' });
  swarm.reset();
  check('SwarmEngine pre_call_guard hard-blocks repeat #6 of identical tool call',
    swarmBlocked6 && typeof swarmBlocked6.error === 'string' && /repeat #6|Circuit breaker/i.test(swarmBlocked6.error),
    JSON.stringify(swarmBlocked6));

  // OpenCode session headers for both opencode and opencode-go + Codex primitives
  const ocWire = await serveRawWire((_n, res) => {
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'ok' } }] }) + '\n\n');
    res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\n');
    res.write('data: [DONE]\n\n');
    res.end();
  });
  providers.chatTarget = () => ({ api: 'openai', base: ocWire.base, url: ocWire.base + '/chat/completions', key: 'oc-key' });
  await engine.turn({ model: { group: 'api', provider: 'opencode', id: 'oc-1', name: 'OC' }, sys: 'Hi', messages: [{ role: 'user', content: 'hi' }], tools: null, caller: 'c-oc', session: 'sess-oc-1', onText: () => {}, onThink: () => {}, signal: new AbortController().signal });
  await engine.turn({ model: { group: 'api', provider: 'opencode-go', id: 'ocg-1', name: 'OCG' }, sys: 'Hi', messages: [{ role: 'user', content: 'hi' }], tools: null, caller: 'c-ocg', session: 'sess-ocg-2', onText: () => {}, onThink: () => {}, signal: new AbortController().signal });
  ocWire.srv.close();
  providers.chatTarget = () => ({ url: mock.url, key: 'test' });
  const dynLimLow = rust.callSync('codex.engine.output_limit', { contextChars: 320000, usedChars: 310000, maxOutput: 32768, minOutput: 4096 });
  const longMsgs = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'u1' },
    { role: 'assistant', content: 'a'.repeat(1000), tool_calls: [{ id: '1', type: 'function', function: { name: 'read', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: '1', content: 't'.repeat(5000) },
    { role: 'user', content: 'u2' },
    { role: 'assistant', content: 'ok2' },
    { role: 'user', content: 'u3' },
    { role: 'assistant', content: 'ok3' },
  ];
  const shrunkMsgs = rust.callSync('codex.history.shrink_overflow', { messages: longMsgs, level: 2 });
  check('OpenCode x-opencode-session header sent for both opencode & opencode-go, plus output_limit & shrink_overflow work',
    ocWire.seen[0] && ocWire.seen[0].headers['x-opencode-session'] === 'sess-oc-1' &&
    ocWire.seen[1] && ocWire.seen[1].headers['x-opencode-session'] === 'sess-ocg-2' &&
    dynLimLow < 32768 && dynLimLow >= 4096 &&
    Array.isArray(shrunkMsgs) && JSON.stringify(shrunkMsgs).length < JSON.stringify(longMsgs).length,
    JSON.stringify({ h0: ocWire.seen[0] && ocWire.seen[0].headers['x-opencode-session'], h1: ocWire.seen[1] && ocWire.seen[1].headers['x-opencode-session'], dynLimLow }));

  /* ---------- F. Rust studios.codesign.* Parity & Excluded Studios Gate ---------- */
  console.log('\nF. Rust studios.codesign.* parity & strict exclusion of trader/content/automation');
  const emSrc = 'const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{"accent":"#123456","gap":12}/*EDITMODE-END*/;';
  const emInsp = designEditmode.inspectTweakSource(emSrc);
  const dmSample = '---\nversion: alpha\nname: Parity\ncolors:\n  accent: "#2563eb"\n---\n\n## Overview\nOk.\n';
  const dmSum = designMd.extractSummaryFromDesignMd(dmSample);
  const scRes = designWorkspace.runScaffold('landing-hero', 'landing-parity.jsx', ws);
  const kitOut = await studios.get('design').tools.call('main', 'decompose_to_ui_kit', {
    slug: 'parity-kit',
    indexHtml: '<!doctype html><html><body><div>Hi</div></body></html>',
    components: [{ name: 'Card', filename: 'Card.tsx', source: 'export const Card = () => null;' }],
    tokens: [{ name: 'accent', value: '#2563eb', category: 'color' }],
  }, null, { root: ws });
  const blockedTrader = await jevRouter.routeTurn({ studio: 'trader', request: 'trade' });
  const blockedContent = await jevRouter.routeTurn({ studio: 'content', request: 'video' });
  const blockedAuto = await jevRouter.routeTurn({ studio: 'automation', request: 'cron' });
  check('Design & Skillcreator Rust modules work end-to-end and excluded studios stay gated off',
    emInsp.status === 'ready' && dmSum.name === 'Parity' &&
    scRes.ok === true && fs.existsSync(path.join(ws, 'landing-parity.jsx')) &&
    kitOut && kitOut.ok === true && fs.existsSync(path.join(ws, 'ui_kits/parity-kit/manifest.json')) &&
    jevRouter.ACTIVE_STUDIOS.size === 3 &&
    blockedTrader.enabled === false && blockedContent.enabled === false && blockedAuto.enabled === false,
    JSON.stringify({ em: emInsp.status, dm: dmSum.name, sc: scRes, kit: kitOut && kitOut.ok }));

  /* ---------- G. smart_call #1, Jev authority, auto-unlock, MCP list_changed, handoff & pickup docs ---------- */
  console.log('\nG. smart_call #1 contract, Jev authority, auto-unlock, live MCP list_changed, handoff & pickup docs');
  process.env.ZENITH_JEV_URL = jev.url;
  decision.setPrefs({ enabled: true, model: 'jev-latest' });

  // 1. smart_call at index 0 with { need } single-parameter schema across all 3 active studios
  const bctx0 = harness.createSessionContext({ studio: 'base', root: ws });
  const dctx0 = harness.createSessionContext({ studio: 'design', root: ws });
  const sctx0 = harness.createSessionContext({ studio: 'skillcreator', root: ws });
  const toolLists0 = [
    bctx0.defsFor('main', { scoped: true }),
    bctx0.defsFor('main', { scoped: true, solo: true }),
    bctx0.defsFor('main', { plan: true }),
    harness.defsFor('manager', { scoped: true }),
    harness.defsFor('worker', { scoped: true }),
    dctx0.defsFor('main', { scoped: true }),
    dctx0.defsFor('main', { plan: true }),
    sctx0.defsFor('main', { scoped: true }),
    sctx0.defsFor('main', { plan: true }),
  ];
  const allSmartFirst = toolLists0.every((list) => {
    const first = list[0];
    const props = first && first.parameters && first.parameters.properties ? Object.keys(first.parameters.properties) : [];
    return first && first.name === 'smart_call' && props.length === 1 && props[0] === 'need';
  });
  check('smart_call is index 0 with single { need } property across base, design, and skillcreator (normal/plan/subagent)',
    allSmartFirst,
    JSON.stringify(toolLists0.map((l) => ({ first: l[0] && l[0].name, props: Object.keys((l[0] && l[0].parameters && l[0].parameters.properties) || {}) }))));

  // 2. Live Jev authority (jevRouted: true) suppresses loose regex overrides & gates web_research/jobs/browser
  const bctxGated = harness.createSessionContext({ studio: 'base', root: ws });
  const jevLockedNames = bctxGated.defsFor('main', { scoped: true, jevRouted: true, web: true, webResearch: true, browser: true, design: true }).map((d) => d.name);
  bctxGated.unlock(['web_search', 'web_fetch', 'image_search']);
  const jevUnlockedNames = bctxGated.defsFor('main', { scoped: true, jevRouted: true, web: true, design: true }).map((d) => d.name);
  const offlineFallbackNames = harness.createSessionContext({ studio: 'base', root: ws })
    .defsFor('main', { scoped: true, jevRouted: false, webResearch: true }).map((d) => d.name);
  check('jevRouted: true suppresses loose regex unlocks while explicit unlocks & offline fallback work cleanly',
    !jevLockedNames.includes('page_check') && !jevLockedNames.includes('web_search') &&
    !jevLockedNames.includes('browser_open') && !jevLockedNames.includes('design_list') && !jevLockedNames.includes('job_output') &&
    jevUnlockedNames.includes('web_search') && !jevUnlockedNames.includes('page_check') && !jevUnlockedNames.includes('design_list') &&
    offlineFallbackNames.includes('web_search'),
    JSON.stringify({ jevLockedNames: jevLockedNames.filter((n) => /page_|web_|browser_|design_|job_/.test(n)), hasWebAfterUnlock: jevUnlockedNames.includes('web_search') }));

  // 3. smart_call({ need }) plain-English, mixed exact tokens, list/list skills, legacy compat & zero duplication
  const scPlain = await jevRouter.smartCall({ need: 'export my design artifact to html' }, { studio: 'design', root: ws });
  const scMixed = await jevRouter.smartCall({ need: 'export_artifact and brand:linear' }, { studio: 'design', root: ws });
  const scList = await jevRouter.smartCall({ need: 'list' }, { studio: 'base', root: ws });
  const scListSkills = await jevRouter.smartCall({ need: 'list skills' }, { studio: 'base', root: ws });
  const scLegacy = await jevRouter.smartCall({ action: 'unlock', unlock_tools: ['browser_open'] }, { studio: 'base', root: ws });
  check('smart_call handles plain English, exact tool+resource tokens, list/list skills, legacy params, and zero routeNote duplication',
    scPlain && scPlain.ok === true && Array.isArray(scPlain.injectedTools) && scPlain.injectedTools.includes('export_artifact') && scPlain.routeNote === undefined &&
    scMixed && scMixed.ok === true && Array.isArray(scMixed.injectedTools) && scMixed.injectedTools.includes('export_artifact') &&
    Array.isArray(scMixed.resources) && scMixed.resources.some((r) => r && r.id === 'brand:linear' && typeof r.body === 'string' && r.body.length > 50) &&
    scList && Array.isArray(scList.toolGroups) && scList.toolGroups.length > 0 &&
    scListSkills && Array.isArray(scListSkills.skills) && scListSkills.skills.length > 0 &&
    scLegacy && scLegacy.ok === true && Array.isArray(scLegacy.injectedTools) && scLegacy.injectedTools.includes('browser_open'),
    JSON.stringify({ scPlainTools: scPlain && scPlain.injectedTools, scMixedRes: scMixed && scMixed.resources && scMixed.resources.map((r) => r.id), scLegacyTools: scLegacy && scLegacy.injectedTools }));

  // 4. CoDesign resource auto-injection & markLoaded dedup on subsequent skill({ name })
  const prevJevRouteEnv = process.env.ZENITH_JEV_ROUTE;
  process.env.ZENITH_JEV_ROUTE = '0';
  let coRoute, dedupSkillOut;
  try {
    coRoute = await jevRouter.routeTurn({
      studio: 'design',
      request: 'Use brand:linear tokens for this app',
      root: ws,
      onResourceLoad: (rid) => studios.get('design').tools.markLoaded('main', rid),
    });
    dedupSkillOut = await studios.get('design').tools.call('main', 'skill', { name: 'brand:linear' }, null, { root: () => ws });
  } finally {
    if (prevJevRouteEnv === undefined) delete process.env.ZENITH_JEV_ROUTE;
    else process.env.ZENITH_JEV_ROUTE = prevJevRouteEnv;
  }
  check('CoDesign auto-injects brand:linear into [Zenith Jev Route] and marks it loaded to prevent duplicate reads',
    coRoute && Array.isArray(coRoute.loadedResources) && coRoute.loadedResources.some((r) => r && r.id === 'brand:linear') &&
    typeof coRoute.routeNote === 'string' && coRoute.routeNote.includes('brand:linear') &&
    typeof dedupSkillOut === 'string' && /already loaded/i.test(dedupSkillOut),
    JSON.stringify({ loadedRes: coRoute && coRoute.loadedResources && coRoute.loadedResources.map((r) => r.id), dedupSkillOut }));

  // 5. Multi-turn continuity (unlocks + alreadyLoaded dedup)
  mock.reset();
  mock.brain = (r) => {
    if (r.step === 0) {
      return { calls: [{ name: 'smart_call', args: { need: 'web_research' } }, { name: 'get_skill', args: { id: 'api-design' } }] };
    }
    return { text: 'Loaded capability and guideline.' };
  };
  const jevCountBeforeMt1 = jev.requests.length;
  await sendTurn([{ role: 'user', content: 'Follow api-design skill' }], { studio: 'base', work: 'agent', session: 'mt-cont-1' });
  const jevStateMt1 = String((jev.requests[jevCountBeforeMt1] && jev.requests[jevCountBeforeMt1].state) || '');
  mock.reset();
  mock.brain = () => ({ text: 'Turn 2 finished.' });
  const jevCountBeforeMt2 = jev.requests.length;
  await sendTurn([
    { role: 'user', content: 'Follow api-design skill' },
    { role: 'assistant', content: 'Loaded capability and guideline.' },
    { role: 'user', content: 'Continue with api-design' },
  ], { studio: 'base', work: 'agent', session: 'mt-cont-1' });
  const toolsMt2 = (mock.log[0] && mock.log[0].tools) || [];
  const jevStateMt2 = String((jev.requests[jevCountBeforeMt2] && jev.requests[jevCountBeforeMt2].state) || '');
  const skillsMt1 = (json(jevStateMt1) && json(jevStateMt1).availableSkills) || [];
  const skillsMt2 = (json(jevStateMt2) && json(jevStateMt2).availableSkills) || [];
  const hasApiMt1 = skillsMt1.some((s) => String(s).startsWith('api-design:'));
  const hasApiMt2 = skillsMt2.some((s) => String(s).startsWith('api-design:'));
  check('Multi-turn session keeps smart_call unlocks and excludes alreadyLoaded skills from Jev on turn 2',
    toolsMt2.includes('web_search') && hasApiMt1 && !hasApiMt2,
    JSON.stringify({ hasWebSearch: toolsMt2.includes('web_search'), hasApiMt1, hasApiMt2 }));
  mock.reset();

  // 6. Transparent auto-unlock (can_auto_unlock) & strict plan/worker blocking
  const autoLegal = rust.callSync('harness.policy.can_auto_unlock', { studio: 'base', role: 'main', plan: false, solo: true, hasDecision: true, name: 'design_list' });
  const autoPlanDenied = rust.callSync('harness.policy.can_auto_unlock', { studio: 'base', role: 'main', plan: true, solo: true, hasDecision: true, name: 'write' });
  const autoWorkerDenied = rust.callSync('harness.policy.can_auto_unlock', { studio: 'base', role: 'worker', plan: false, solo: false, hasDecision: true, name: 'plugin_list' });
  let soloAutoSaw = '', teamAutoSaw = '', planDeniedSaw = '';
  mock.brain = (r) => {
    if (r.step === 0) return { calls: [{ name: 'design_list', args: {} }] };
    soloAutoSaw = r.last;
    return { text: 'Solo auto-unlock ok.' };
  };
  await sendTurn([{ role: 'user', content: 'Simple helper request' }], { studio: 'base', work: 'agent', session: 'auto-solo-1' });
  mock.reset();
  mock.brain = (r) => {
    if (r.step === 0) return { calls: [{ name: 'design_list', args: {} }] };
    teamAutoSaw = r.last;
    return { text: 'Team auto-unlock ok.' };
  };
  await sendTurn([{ role: 'user', content: 'Simple team helper request' }], { studio: 'base', work: 'team', session: 'auto-team-1' });
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.step === 0) return { calls: [{ name: 'write', args: { path: 'blocked.txt', content: 'no' } }] };
    planDeniedSaw = r.last;
    return { text: 'Plan blocked write.' };
  };
  await sendTurn([{ role: 'user', content: 'Plan only check' }], { studio: 'base', mode: 'plan', work: 'agent', session: 'auto-plan-1' });
  mock.reset();
  check('Transparent can_auto_unlock succeeds in solo callStudioTool and swarm.call while plan/worker remain blocked',
    autoLegal && autoLegal.allowed === true &&
    autoPlanDenied && autoPlanDenied.allowed === false &&
    autoWorkerDenied && autoWorkerDenied.allowed === false &&
    soloAutoSaw && !soloAutoSaw.includes('not available here') &&
    teamAutoSaw && !teamAutoSaw.includes('not available here') &&
    planDeniedSaw && planDeniedSaw.includes('smart_call'),
    JSON.stringify({ autoLegal, autoPlanDenied, autoWorkerDenied, soloErr: /not available/.test(soloAutoSaw), teamErr: /not available/.test(teamAutoSaw), planDeniedSaw: planDeniedSaw.slice(0, 140) }));

  // 7. Background shell job auto-unlock (unlock_from)
  const bgUnlocked = rust.callSync('harness.policy.unlock_from', {
    studio: 'base',
    name: 'shell',
    args: { command: 'sleep 1', background: true },
    result: 'Started background job j1. Use job_output to inspect.',
  });
  const bctxJobs = harness.createSessionContext({ studio: 'base', root: ws });
  const beforeJobs = bctxJobs.defsFor('main', { scoped: true, jevRouted: true }).map((d) => d.name);
  bctxJobs.unlock(bgUnlocked);
  const afterJobs = bctxJobs.defsFor('main', { scoped: true, jevRouted: true }).map((d) => d.name);
  check('Background shell output triggers unlock_from for job_output, job_input, and job_kill',
    Array.isArray(bgUnlocked) && bgUnlocked.includes('job_output') && bgUnlocked.includes('job_input') && bgUnlocked.includes('job_kill') &&
    !beforeJobs.includes('job_output') && afterJobs.includes('job_output') && afterJobs.includes('job_input') && afterJobs.includes('job_kill'),
    JSON.stringify({ bgUnlocked, hasBefore: beforeJobs.includes('job_output'), hasAfter: afterJobs.includes('job_output') }));

  // 8. Live MCP stdio bridge (capabilities.tools.listChanged + notifications/tools/list_changed) & Claude CLI --allowedTools
  const { spawn } = require('node:child_process');
  let mcpUnlocked = false;
  const smartDef = bctx0.defsFor('main', { scoped: true })[0];
  const webDef = { name: 'web_search', description: 'Search the web', parameters: { type: 'object', properties: { query: { type: 'string' } } } };
  engine.registerCaller('mcp-live-test', {
    list: () => (mcpUnlocked ? [smartDef, webDef] : [smartDef]),
    call: async (name) => {
      if (name === 'smart_call') mcpUnlocked = true;
      return { ok: true, injectedTools: ['web_search'] };
    },
  });
  let br = null, mcpMsgs = [];
  try {
    br = await engine.bridgeRun('mcp-live-test');
    mcpMsgs = await new Promise((resolve, reject) => {
      const child = spawn(br.node, [br.script, br.run], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      });
      const msgs = [];
      let buf = '';
      const timer = setTimeout(() => { try { child.kill(); } catch {} reject(new Error('MCP bridge timeout: ' + JSON.stringify(msgs))); }, 6000);
      const sendReq = (obj) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\n');
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          let m; try { m = JSON.parse(line); } catch { continue; }
          msgs.push(m);
          if (m.id === 1) sendReq({ id: 2, method: 'tools/list', params: {} });
          else if (m.id === 2) sendReq({ id: 3, method: 'tools/call', params: { name: 'smart_call', arguments: { need: 'web_search' } } });
          else if (m.method === 'notifications/tools/list_changed') sendReq({ id: 4, method: 'tools/list', params: {} });
          else if (m.id === 4) { clearTimeout(timer); child.stdin.end(); resolve(msgs); }
        }
      });
      child.on('error', (err) => { clearTimeout(timer); reject(err); });
      sendReq({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {} } });
    });
  } finally {
    engine.unregisterCaller('mcp-live-test');
    if (br && typeof br.cleanup === 'function') br.cleanup();
  }
  const initMsg = mcpMsgs.find((m) => m.id === 1);
  const listBefore = mcpMsgs.find((m) => m.id === 2);
  const changedNote = mcpMsgs.find((m) => m.method === 'notifications/tools/list_changed');
  const listAfter = mcpMsgs.find((m) => m.id === 4);
  const claudeSpec = rust.callSync('codex.engine.build_claude_spec', {
    modelId: 'claude-sonnet-4-5',
    sys: 'test',
    cfgPath: '/tmp/mcp.json',
    toolNames: ['smart_call'],
    bridgeNode: 'node',
    bridgeScript: 'app/harness/mcp-bridge.cjs',
    bridgeRun: '/tmp/bridge.json',
  });
  const claudeArgs = (claudeSpec && claudeSpec.args) || [];
  const allowedIdx = claudeArgs.indexOf('--allowedTools');
  check('MCP bridge advertises listChanged, emits notifications/tools/list_changed after smart_call, and Claude CLI uses mcp__zenith__*',
    initMsg && initMsg.result && initMsg.result.capabilities && initMsg.result.capabilities.tools && initMsg.result.capabilities.tools.listChanged === true &&
    listBefore && listBefore.result && Array.isArray(listBefore.result.tools) && listBefore.result.tools.some((t) => t.name === 'smart_call') && !listBefore.result.tools.some((t) => t.name === 'web_search') &&
    Boolean(changedNote) &&
    listAfter && listAfter.result && Array.isArray(listAfter.result.tools) && listAfter.result.tools.some((t) => t.name === 'web_search') &&
    allowedIdx >= 0 && claudeArgs[allowedIdx + 1] === 'mcp__zenith__*',
    JSON.stringify({ initCaps: initMsg && initMsg.result && initMsg.result.capabilities, hasChangedNote: Boolean(changedNote), allowedArg: allowedIdx >= 0 ? claudeArgs[allowedIdx + 1] : null }));

  // 9. Workspace session handoff persistence, injection, KV-cache invariance & incognito bypass
  const handoffWs = path.join(tmp, 'ws-handoff');
  fs.mkdirSync(handoffWs, { recursive: true });
  const handoffDir = path.join(app.getPath('userData'), 'handoffs');
  let sysHo1 = '', sysHo2 = '', msgHo2 = '', msgHo3 = '', loadedHo = null, scHo = null;
  try {
    chat.configure({ root: () => handoffWs });
    mock.brain = () => ({ text: 'Implemented feature X in src/app.js; next run tests.' });
    await sendTurn([{ role: 'user', content: 'Implement feature X' }], { studio: 'base', work: 'agent', session: 'ho-1' });
    sysHo1 = (mock.log[0] && mock.log[0].sys) || '';
    loadedHo = rust.callSync('harness.handoff.load', { dir: handoffDir, root: handoffWs, maxAgeSecs: 604800 });
    mock.reset();

    await sendTurn([{ role: 'user', content: 'Continue work on feature X' }], { studio: 'base', work: 'agent', session: 'ho-2' });
    sysHo2 = (mock.log[0] && mock.log[0].sys) || '';
    msgHo2 = String((mock.log[0] && mock.log[0].messages[0] && mock.log[0].messages[0].content) || '');
    mock.reset();

    await sendTurn([{ role: 'user', content: 'Private scratch question' }], { studio: 'base', work: 'agent', incognito: true, session: 'ho-3' });
    msgHo3 = String((mock.log[0] && mock.log[0].messages[0] && mock.log[0].messages[0].content) || '');
    mock.reset();

    scHo = await jevRouter.smartCall({ need: 'previous session handoff' }, { studio: 'base', root: handoffWs, handoffDir });
  } finally {
    chat.configure({ root: () => ws });
  }
  check('Workspace session handoff saves across sessions, injects into user prompt (KV-invariant), skips incognito, and answers smart_call',
    loadedHo && typeof loadedHo.summary === 'string' && loadedHo.summary.includes('feature X') &&
    msgHo2.includes('[Zenith Previous Session Handoff') && msgHo2.includes('feature X') &&
    sysHo1.length > 100 && sysHo1 === sysHo2 &&
    !msgHo3.includes('[Zenith Previous Session Handoff') &&
    scHo && scHo.handoff && typeof scHo.handoff.summary === 'string' && scHo.handoff.summary.includes('feature X'),
    JSON.stringify({ hasLoaded: Boolean(loadedHo), hasBanner: msgHo2.includes('[Zenith Previous Session Handoff'), sameSys: sysHo1 === sysHo2, incognitoClean: !msgHo3.includes('[Zenith Previous Session Handoff'), scHasHandoff: Boolean(scHo && scHo.handoff) }));

  // 10. Pickup documentation exists & AGENTS.md stays concise (<= 200 lines)
  const repoRoot = path.join(__dirname, '..');
  const agentsPath = path.join(repoRoot, 'AGENTS.md');
  const claudePath = path.join(repoRoot, 'CLAUDE.md');
  const docPath = path.join(repoRoot, 'docs', 'jev-harness.md');
  const agentsMd = fs.existsSync(agentsPath) ? fs.readFileSync(agentsPath, 'utf8') : '';
  const claudeMd = fs.existsSync(claudePath) ? fs.readFileSync(claudePath, 'utf8') : '';
  const jevDoc = fs.existsSync(docPath) ? fs.readFileSync(docPath, 'utf8') : '';
  check('Pickup docs (AGENTS.md <= 200 lines, CLAUDE.md, docs/jev-harness.md) exist and document smart_call & zenith-backend',
    agentsMd.includes('smart_call') && agentsMd.includes('zenith-backend') && agentsMd.split('\n').length <= 200 &&
    claudeMd.includes('AGENTS.md') && claudeMd.includes('jev-harness.md') &&
    jevDoc.includes('smart_call') && jevDoc.includes('harness.handoff.save'),
    JSON.stringify({ agentsLines: agentsMd.split('\n').length, hasClaude: claudeMd.length > 0, hasDoc: jevDoc.length > 0 }));

  if (savedJevUrl) process.env.ZENITH_JEV_URL = savedJevUrl; else delete process.env.ZENITH_JEV_URL;
  await Promise.all([mock.close(), jev.close()]);
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  require('./tmpclean.cjs').cleanNow();
  app.exit(failed ? 1 : 0);
}).catch((e) => { console.error(e); app.exit(2); });
