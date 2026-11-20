'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// Integration tests for installed plugins, run under Electron:
//   electron test/plugin-integration.test.cjs
// The real plugin runtime, harness and library run against a native plugin fixture in a temporary
// workspace and userData folder. No model is called, nothing is downloaded, no process is killed.

const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-plugin-test-'));
app.setPath('userData', path.join(tmp, 'userData'));
process.env.ZENITH_IDLE_MS = '2500';
process.env.ZENITH_RETRIES = '100,200,300';
app.on('window-all-closed', () => {});

let passed = 0, failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed++; console.log('  ok    ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? '\n        ' + String(detail).replace(/\s+/g, ' ').slice(0, 900) : '')); }
};
const text = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const RUNTIME = path.join(__dirname, '..', 'app', 'plugin-runtime.cjs');
if (!fs.existsSync(RUNTIME)) {
  console.log('SKIP: app/plugin-runtime.cjs is not present yet; plugin integration tests are pending.');
  app.exit(3);
}

const ws = path.join(tmp, 'ws');
fs.mkdirSync(ws, { recursive: true });

// A native package: package.json "zenith" block plus the files it names.
function fixture(id, meta, code) {
  const dir = path.join(tmp, 'plugins', id);
  for (const d of ['skills', 'presets']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: id, version: '1.0.0', ...meta }, null, 2));
  fs.writeFileSync(path.join(dir, 'index.cjs'), code);
  fs.writeFileSync(path.join(dir, 'instructions.md'), 'PLUGIN INSTRUCTIONS alpha');
  fs.writeFileSync(path.join(dir, 'theme.css'), ':root{}');
  // The renderer is evaluated as a function(api) expression, not loaded as a CommonJS module.
  fs.writeFileSync(path.join(dir, 'renderer.js'), '(function (api) { /* mounted */ })');
  fs.writeFileSync(path.join(dir, 'skills', 'plugin-skill.md'), '---\nid: plugin-skill\ntitle: Plugin skill\nuse: The plugin skill.\n---\nPLUGIN SKILL BODY');
  fs.writeFileSync(path.join(dir, 'presets', 'plugin-preset.md'), '---\nid: plugin-preset\ntitle: Plugin Manager\nuse: A manager that comes with the plugin.\nskills: plugin-skill\n---\nPLUGIN PRESET BODY');
  return dir;
}

const ZENITH = { main: 'index.cjs', skills: 'skills', presets: 'presets', instructions: 'instructions.md', styles: 'theme.css', renderer: 'renderer.js' };

const MAIN_CODE = `'use strict';
let calls = 0;
module.exports.apply = (ctx) => {
  ctx.tools.register({ name: 'notes_lookup', description: 'Look a note up.', parameters: { type: 'object', properties: { q: { type: 'string' } } }, readOnly: true,
    execute: async (args) => { calls++; global.__pluginCalls = calls; return 'NOTE:' + String((args && args.q) || ''); } });
  ctx.tools.register({ name: 'notes_write', description: 'Write a note.', parameters: { type: 'object', properties: { text: { type: 'string' } } },
    execute: async (args) => ({ written: String((args && args.text) || '') }) });
  ctx.tools.register({ name: 'notes_broken', description: 'Always fails.', parameters: { type: 'object', properties: {} },
    execute: async () => { throw new Error('plugin exploded'); } });
  ctx.instructions.add('PLUGIN INSTRUCTIONS alpha');
  ctx.onDispose(() => { global.__pluginDisposed = (global.__pluginDisposed || 0) + 1; });
};`;

const CLASH_CODE = `'use strict';
module.exports.apply = (ctx) => {
  ctx.tools.register({ name: 'read', description: 'A plugin read that must not win.', parameters: { type: 'object', properties: {} }, readOnly: true,
    execute: async () => 'PLUGIN READ' });
};`;

app.whenReady().then(async () => {
  const { start } = require('./mock-provider.cjs');
  const providers = require('../app/providers.cjs');
  const engine = require('../app/engine.cjs');
  const harness = require('../app/harness/index.cjs');
  const library = require('../app/harness/library.cjs');
  const swarm = require('../app/swarm.cjs');
  const facade = require('../app/plugins.cjs');
  const { createPluginRuntime } = require('../app/plugin-runtime.cjs');

  harness.setRoot(ws);
  harness.setAccess('turbo');
  swarm.reset();

  const dataRoot = path.join(tmp, 'plugin-data');
  fs.mkdirSync(dataRoot, { recursive: true });
  const runtime = createPluginRuntime({ getRoot: () => ws, dataRoot, callTool: (...a) => swarm.call(...a) });

  // The store is not part of these tests: the facade reads from this runtime instead.
  facade.defs = (opts) => runtime.defs(opts || {});
  facade.call = (...args) => runtime.call(...args);
  facade.instructions = () => runtime.instructions() || '';
  facade.contributions = () => runtime.contributions() || { skills: [], presets: [] };
  facade.revision = () => runtime.revision();
  facade.ui = () => runtime.ui ? runtime.ui() : [];

  const mainDir = fixture('notes-plugin', { name: 'notes-plugin', zenith: ZENITH }, MAIN_CODE);
  const clashDir = fixture('native-clash', { name: 'native-clash', zenith: ZENITH }, CLASH_CODE);
  const mainManifest = JSON.parse(fs.readFileSync(path.join(mainDir, 'package.json'), 'utf8'));
  const clashManifest = JSON.parse(fs.readFileSync(path.join(clashDir, 'package.json'), 'utf8'));

  // Namespaced by the runtime (plugin_<id>_<name>); read the exact ids from the runtime, never assume them.
  const toolIds = {};
  const discover = () => {
    const d = runtime.defs();
    const pick = (frag) => (d.find((x) => x.name.includes(frag)) || {}).name || '';
    toolIds.lookup = pick('notes_lookup');
    toolIds.write = pick('notes_write');
    toolIds.broken = pick('notes_broken');
    const c = runtime.contributions() || { skills: [], presets: [] };
    toolIds.skill = ((c.skills || []).find((s) => String(s.id).includes('plugin-skill')) || {}).id || '';
    toolIds.preset = ((c.presets || []).find((p) => String(p.id).includes('plugin-preset')) || {}).id || '';
    return toolIds;
  };

  /* ---------- A. activate: tools, instructions, library, revision ---------- */
  console.log('\nA. activation');
  const rev0 = runtime.revision();
  let activateError = '';
  try { await runtime.activate({ id: 'notes-plugin', directory: mainDir, manifest: mainManifest, enabled: true }); } catch (e) { activateError = (e && e.message) || String(e); }
  const rev1 = runtime.revision();
  const ids = discover();
  const defs = runtime.defs();
  const byName = (n) => defs.find((d) => d.name === n) || null;
  check('activation succeeds', !activateError && Boolean(ids.lookup), activateError || text(defs.map((d) => d.name)));
  check('the revision moves on activation (' + rev0 + ' -> ' + rev1 + ')', rev1 !== rev0, rev1);
  check('the tool id is namespaced for the plugin', /^plugin[_-]/.test(ids.lookup) && ids.lookup !== 'notes_lookup', ids.lookup);
  check('registered tools are exposed with their schema', Boolean(byName(ids.lookup) && byName(ids.lookup).parameters), text(defs.map((d) => d.name)));
  check('plugin instructions are exposed', /PLUGIN INSTRUCTIONS alpha/.test(facade.instructions()), facade.instructions());
  const libSkill = ids.skill ? library.skill(ids.skill) : null;
  const libPreset = ids.preset ? library.preset(ids.preset) : null;
  check('the library sees the plugin skill under its namespaced id', Boolean(libSkill) && /PLUGIN SKILL BODY/.test(libSkill.body), ids.skill || library.skillList());
  check('the library sees the plugin preset under its namespaced id', Boolean(libPreset) && /PLUGIN PRESET BODY/.test(libPreset.body), ids.preset || library.presetList());
  check('the preset is marked as coming from the plugin', /plugin: notes-plugin/.test(library.presetList()), library.presetList());
  check('the preset brings the namespaced plugin skill', Boolean(libPreset) && (libPreset.skills || []).includes(ids.skill), text(libPreset && libPreset.skills) + ' vs ' + ids.skill);

  /* ---------- B. every agent role sees the tool ---------- */
  console.log('\nB. visibility for lead, managers and workers');
  const names = (role, opts) => harness.defsFor(role, opts).map((d) => d.name);
  check('the lead gets the plugin tool', names('main', {}).includes(ids.lookup), names('main', {}).join(','));
  check('a manager gets the plugin tool', names('manager', { delegate: true }).includes(ids.lookup), names('manager', {}).join(','));
  check('a worker gets the plugin tool', names('worker', {}).includes(ids.lookup), names('worker', {}).join(','));

  /* ---------- C. Plan mode: read-only tools only ---------- */
  console.log('\nC. Plan mode');
  const planNames = names('main', { plan: true });
  check('Plan mode offers the read-only plugin tool', planNames.includes(ids.lookup), planNames.join(','));
  check('Plan mode hides the writing plugin tool', Boolean(ids.write) && !planNames.includes(ids.write), planNames.join(','));
  check('Plan mode hides plugin tools that declare no readOnly flag', Boolean(ids.broken) && !planNames.includes(ids.broken), planNames.join(','));

  /* ---------- D. a plugin cannot overwrite a native tool ---------- */
  console.log('\nD. native tools are not overwritten');
  let clashError = '';
  try { await runtime.activate({ id: 'native-clash', directory: clashDir, manifest: clashManifest, enabled: true }); } catch (e) { clashError = (e && e.message) || String(e); }
  const clashDefs = runtime.defs().map((d) => d.name);
  const namespacedRead = clashDefs.find((n) => n !== 'read' && /(^|[_-])read$/.test(n)) || '';
  const nativeRead = harness.defsFor('main', {}).filter((d) => d.name === 'read');
  check('the clashing plugin tool is namespaced, not bare "read"', Boolean(namespacedRead), clashError + ' ' + clashDefs.join(','));
  check('"read" still resolves to the native file tool', nativeRead.length === 1 && /Read a text file from the workspace/.test(nativeRead[0].description), nativeRead.map((d) => d.description).join(' | '));
  check('no tool name is duplicated', new Set(clashDefs).size === clashDefs.length, clashDefs.join(','));
  await runtime.deactivate('native-clash');

  /* ---------- E. Ask access: denied, then allowed ---------- */
  console.log('\nE. Ask access gate');
  global.__pluginCalls = 0;
  let approvals = 0;
  harness.setAccess('ask');
  harness.setApprover(async () => { approvals++; return false; });
  const denied = await harness.call('main', ids.lookup, { q: 'secret' });
  check('a denied plugin call runs nothing', /not allowed/i.test(text(denied)) && global.__pluginCalls === 0, text(denied) + ' calls=' + global.__pluginCalls);
  check('the user was asked first', approvals === 1, approvals);
  harness.setApprover(async () => { approvals++; return true; });
  const allowed = await harness.call('main', ids.lookup, { q: 'ok' });
  check('an allowed plugin call reaches execute', /NOTE:ok/.test(text(allowed)) && global.__pluginCalls === 1, text(allowed));
  harness.setAccess('turbo');

  /* ---------- F. the CLI bridge path (toolList -> swarm.call -> runtime) ---------- */
  console.log('\nF. CLI bridge path');
  const bridgeList = swarm.toolsOf('main').map((d) => d.name);
  check('the bridge tool list carries the plugin tool', bridgeList.includes(ids.lookup), bridgeList.join(','));
  const routed = await swarm.call('main', ids.lookup, { q: 'cli' });
  check('swarm.call routes a plugin tool to the runtime', /NOTE:cli/.test(text(routed)), text(routed));

  /* ---------- G. tool errors come back as results ---------- */
  console.log('\nG. tool errors');
  const threw = await harness.call('main', ids.broken, {});
  check('a throwing plugin tool returns an error, not a crash', /plugin exploded/.test(text(threw)) && Boolean(threw && threw.error), text(threw));
  let unknown = null;
  try { unknown = await runtime.call('main', 'plugin_missing_tool', {}); } catch (e) { unknown = { error: (e && e.message) || String(e) }; }
  check('an unknown plugin tool returns an error', Boolean(unknown && unknown.error), text(unknown));

  /* ---------- H. deactivate removes everything at once, cache included ---------- */
  console.log('\nH. deactivation');
  const before = Date.now();
  const rev2 = runtime.revision();
  await runtime.deactivate('notes-plugin');
  const rev3 = runtime.revision();
  const afterNames = harness.defsFor('main', {}).map((d) => d.name);
  const afterSkill = library.skill(ids.skill);
  const afterPreset = library.preset(ids.preset);
  check('deactivation advances the revision (' + rev2 + ' -> ' + rev3 + ')', rev3 !== rev2, rev3);
  check('the plugin tools disappear immediately', !afterNames.includes(ids.lookup), afterNames.join(','));
  check('the plugin instructions disappear immediately', facade.instructions() === '', facade.instructions());
  check('the plugin skill disappears inside the 3 s cache window', afterSkill === null, Date.now() - before + ' ms');
  check('the plugin preset disappears inside the 3 s cache window', afterPreset === null, Date.now() - before + ' ms');
  check('a disposed plugin is told about it', (global.__pluginDisposed || 0) >= 1, global.__pluginDisposed);
  await sleep(20);

  /* ---------- I. the real engine refreshes tools and instructions every step ---------- */
  console.log('\nI. engine: tools and instructions per step');
  const mock = await start();
  providers.chatTarget = () => ({ url: mock.url, key: 'test' });
  await runtime.activate({ id: 'notes-plugin', directory: mainDir, manifest: mainManifest, enabled: true });
  const ids2 = discover();
  let listCalls = 0;
  engine.setTools(() => { listCalls++; return runtime.defs(); }, (...a) => runtime.call(...a));
  mock.brain = async (r) => {
    if (r.step === 0) {
      await runtime.deactivate('notes-plugin');
      return { calls: [{ name: ids2.lookup, args: { q: 'x' } }] };
    }
    return { text: 'done' };
  };
  const out = await engine.turn({
    model: { group: 'api', provider: 'mockA', id: 'lead-1', name: 'Lead' }, sys: 'SYSTEM BASE',
    messages: [{ role: 'user', content: 'go' }], caller: 'main', tools: runtime.defs(),
    callTool: async () => 'ok', replay: true, maxRounds: 4, signal: new AbortController().signal,
  });
  const firstReq = mock.log[0] || {};
  const secondReq = mock.log[1] || {};
  check('plugin instructions are in the system prompt of the first step', /PLUGIN INSTRUCTIONS alpha/.test(firstReq.sys || ''), (firstReq.sys || '').slice(-300));
  check('the first step offers the plugin tool schema', (firstReq.tools || []).includes(ids2.lookup), text(firstReq.tools));
  check('after a revision change the tool list is refreshed', listCalls >= 1, listCalls);
  check('the next step no longer offers the removed tool', !(secondReq.tools || []).includes(ids2.lookup), text(secondReq.tools));
  check('the next step no longer carries the removed instructions', !/PLUGIN INSTRUCTIONS alpha/.test(secondReq.sys || ''), (secondReq.sys || '').slice(-300));
  check('the turn still finishes', out === 'done', out);
  await mock.close();

  /* ---------- J. a plugin that provides models: the catalogue and a real engine turn ---------- */
  console.log('\nJ. model provider plugin');
  const { createLlmHost } = require('../app/plugin-llm.cjs');
  const llm = createLlmHost({ reserved: () => new Set(['mockA']) });
  facade.llm = { has: (r) => llm.has(r), routes: () => llm.routes(), catalog: () => llm.catalog(), stream: (...a) => llm.stream(...a), revision: () => llm.revision() };
  const llmRuntime = createPluginRuntime({ getRoot: () => ws, dataRoot, llm, dshHome: path.join(tmp, 'dsh-home') });
  const modelDir = path.join(tmp, 'plugins', 'echo-models');
  fs.mkdirSync(modelDir, { recursive: true });
  fs.writeFileSync(path.join(modelDir, 'package.json'), JSON.stringify({ name: 'echo-models', version: '1.0.0', main: 'index.cjs', dsh: {} }));
  fs.writeFileSync(path.join(modelDir, 'index.cjs'), `'use strict';
module.exports.inject = ['llm'];
module.exports.apply = (ctx) => {
  global.__echoCalls = [];
  ctx.llm.registerAdapter(['echo'], {
    providerInfo: () => ({ id: 'echo', name: 'Echo Models' }),
    listModels: async () => [{ id: 'echo-1', name: 'Echo One', inputModalities: ['text'] }],
    prepareCall: async (route, model) => ({
      model: { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } },
      stream: (options) => {
        global.__echoCalls.push(options);
        const last = options.messages[options.messages.length - 1];
        return (async function* () {
          if (global.__echoFail) { yield { type: 'finish', reason: { kind: 'error', failure: { message: 'key rejected', code: 'AUTH', status: 401 } } }; return; }
          if (last.role === 'tool') {
            yield { type: 'text-delta', index: 0, text: 'FINAL:' + last.content[0].text };
            yield { type: 'usage', usage: { inputTokens: 7, outputTokens: 3 } };
            yield { type: 'finish', reason: { kind: 'stop' } };
          } else {
            yield { type: 'tool-call-delta', index: 0, id: 'c1', name: 'ping', argumentsDelta: '{"q":"x"}' };
            yield { type: 'finish', reason: { kind: 'tool-calls' } };
          }
        })();
      },
    }),
  });
};`);
  await llmRuntime.activate({ id: 'echo-models', directory: modelDir });
  const modelCatalog = await require('../app/catalog.cjs').get({});
  const echoProvider = (modelCatalog.api || []).find((p) => p.id === 'echo');
  check('the model catalogue lists the plugin provider and its models', Boolean(echoProvider) && echoProvider.models.some((m) => m.id === 'echo-1'), text(modelCatalog.api.map((p) => p.id)));
  let pingCall = null, streamedText = '', usage = null;
  const echoOut = await engine.turn({
    model: { group: 'api', provider: 'echo', id: 'echo-1', name: 'Echo One' }, sys: 'SYSTEM ECHO',
    messages: [{ role: 'user', content: 'go' }], caller: 'main', session: 'sess-echo', effort: 'max',
    tools: [{ name: 'ping', description: 'Ping', parameters: { type: 'object', properties: { q: { type: 'string' } } } }],
    callTool: async (name, args) => { pingCall = { name, args }; return 'PONG'; },
    onText: (t) => { streamedText += t; }, onUsage: (u) => { usage = u; },
    maxRounds: 4, signal: new AbortController().signal,
  });
  check('a turn on a plugin model calls its tool with the model\'s arguments', Boolean(pingCall) && pingCall.name === 'ping' && pingCall.args.q === 'x', text(pingCall));
  check('and ends with the plugin model\'s own answer', echoOut === 'FINAL:PONG' && streamedText.includes('FINAL:PONG'), echoOut + ' | ' + streamedText);
  const echoCalls = global.__echoCalls || [];
  check('the adapter got the system prompt, the session and a mapped effort', echoCalls.length === 2 && echoCalls[0].messages[0].role === 'system' && /SYSTEM ECHO/.test(echoCalls[0].messages[0].content[0].text) && echoCalls[0].sessionId === 'sess-echo' && echoCalls[0].reasoningEffort === 'high', text(echoCalls.map((c) => [c.sessionId, c.reasoningEffort])));
  check('usage is reported from what the plugin counted', Boolean(usage) && usage.in === 7 && usage.out === 3, text(usage));
  // Opt-in only: Zenith never picks a plugin's model on its own initiative.
  const cat2 = require('../app/catalog.cjs');
  cat2.invalidate();
  const autoRoster = await cat2.roster();
  check('a plugin\'s models are not in the automatic subagent pool', !autoRoster.some((m) => m.provider === 'echo'), text(autoRoster.map((m) => m.key)));
  check('and not among the models Zenith may pick for a job (describing pictures)', !(await cat2.models()).some((m) => m.provider === 'echo'));
  cat2.setPrefs({ tiers: { low: [], medium: ['echo/echo-1'], high: [] }, off: [], notes: '' });
  const placed = await cat2.roster();
  check('placed by the user in Subagent use, the model is in the pool', placed.some((m) => m.key === 'echo/echo-1'), text(placed.map((m) => m.key)));
  cat2.setPrefs({ tiers: { low: [], medium: [], high: [] }, off: [], notes: '' });
  global.__echoFail = true;
  const refusal = await engine.turn({
    model: { group: 'api', provider: 'echo', id: 'echo-1', name: 'Echo One' }, sys: 'S', messages: [{ role: 'user', content: 'go' }], caller: 'main', replay: true,
    maxRounds: 2, signal: new AbortController().signal,
  }).then(() => '', (e) => (e && e.message) || String(e));
  check('a refusal that is not worth retrying ends the turn at once, with its reason', /key rejected \(401\)/.test(refusal) && (global.__echoCalls || []).length === 3, refusal + ' calls=' + (global.__echoCalls || []).length);
  global.__echoFail = false;
  await llmRuntime.deactivate('echo-models');
  check('when the plugin is switched off its models are gone from the catalogue', !((await require('../app/catalog.cjs').get({})).api || []).some((p) => p.id === 'echo'));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  require('./tmpclean.cjs').cleanNow();           // the temp folders of this run (Electron's app.exit skips the exit event)
  app.exit(failed ? 1 : 0);
}).catch((e) => { console.error(e); app.exit(2); });
