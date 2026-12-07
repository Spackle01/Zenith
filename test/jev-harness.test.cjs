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

  if (savedJevUrl) process.env.ZENITH_JEV_URL = savedJevUrl; else delete process.env.ZENITH_JEV_URL;
  await Promise.all([mock.close(), jev.close()]);
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  require('./tmpclean.cjs').cleanNow();
  app.exit(failed ? 1 : 0);
}).catch((e) => { console.error(e); app.exit(2); });
