'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// Tests of the plugin runtime against fixture folders on disk: no network, no remote code.
// Run with: node --test test/plugin-runtime.test.cjs

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createPluginRuntime, VERSION } = require('../app/plugin-runtime.cjs');
const { ensureHostModules } = require('../app/plugin-dsh.cjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-plugin-runtime-'));
let seq = 0;
const dir = (files) => {
  const root = path.join(tmp, 'p' + (++seq));
  for (const [rel, body] of Object.entries(files || {})) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, typeof body === 'string' ? body : JSON.stringify(body, null, 2));
  }
  fs.mkdirSync(root, { recursive: true });
  return root;
};
const pkg = (zenith, rest) => ({ name: 'fixture', version: '1.2.3', ...(rest || {}), zenith });

function runtime(extra) {
  return createPluginRuntime({ getRoot: () => path.join(tmp, 'ws'), dataRoot: path.join(tmp, 'data'), ...(extra || {}) });
}

const TOOL = `module.exports = (ctx, config) => {
  ctx.tools.register({
    name: 'greet', description: 'Say hello',
    parameters: { who: { type: 'string', required: true }, loud: { type: 'boolean' } },
    execute: (args, exec) => 'Hello ' + args.who + (args.loud ? '!' : '') + ' #' + ctx.id + ' @' + Boolean(exec.workspace) + ' cfg=' + config.color,
  });
};`;

test('a native plugin registers tools, calls them, and validates arguments', async () => {
  const root = dir({ 'package.json': pkg({ main: 'index.cjs', config: { color: 'teal' } }), 'index.cjs': TOOL });
  const rt = runtime();
  const id = await rt.activate({ id: 'acme/hello', directory: root });
  assert.equal(id, 'acme/hello');

  const defs = rt.defs();
  assert.equal(defs.length, 1);
  assert.equal(defs[0].name, 'plugin_acme_hello_greet');
  assert.ok(defs[0].name.length <= 64);
  assert.equal(defs[0].parameters.required[0], 'who');
  assert.ok(!('execute' in defs[0]), 'defs must not expose execute');

  assert.equal(await rt.call('main', defs[0].name, { who: 'Zen', loud: true }), 'Hello Zen! #acme/hello @true cfg=teal');
  const bad = await rt.call('main', defs[0].name, {});
  assert.match(bad.error, /required property 'who'/);
  const unknown = await rt.call('main', 'plugin_nope_missing', {});
  assert.match(unknown.error, /not active/);

  await rt.deactivate('acme/hello');
  assert.equal(rt.defs().length, 0);
  assert.equal(await rt.call('main', defs[0].name, { who: 'Zen' }).then((r) => r.error ? 'gone' : 'live'), 'gone');
});

test('tool names are capped at 64 chars and stay unique for long plugin ids', async () => {
  const long = 'owner-organization-with-a-very-long-repository-name-that-keeps-going-and-going/plugin-extra-suffix';
  const root = dir({
    'package.json': pkg({ main: 'index.cjs' }),
    'index.cjs': `module.exports = (ctx) => {
      ctx.tools.register({ name: 'alpha', description: 'a', parameters: {}, execute: () => 'a' });
      ctx.tools.register({ name: 'beta_' + 'x'.repeat(70), description: 'b', parameters: {}, execute: () => 'b' });
    };`,
  });
  const rt = runtime();
  await rt.activate({ id: long, directory: root });
  const names = rt.defs().map((d) => d.name);
  assert.equal(names.length, 2);
  assert.equal(new Set(names).size, 2);
  for (const n of names) assert.ok(n.length <= 64, n);
  assert.ok(names.every((n) => n.startsWith('plugin_')));
  assert.equal(await rt.call('main', names[0], {}), 'a');
  assert.equal(await rt.call('main', names[1], {}), 'b');
  await rt.deactivate(long);
});

test('native tools cannot take a built-in name and plan shows read-only tools only', async () => {
  const root = dir({
    'package.json': pkg({ main: 'index.cjs' }),
    'index.cjs': `module.exports = (ctx) => {
      ctx.tools.register({ name: 'peek', description: 'read', parameters: {}, readOnly: true, execute: () => 'ok' });
      ctx.tools.register({ name: 'poke', description: 'write', parameters: {}, execute: () => 'ok' });
    };`,
  });
  const rt = runtime();
  await rt.activate({ id: 'plan-test', directory: root });
  const plan = rt.defs({ plan: true });
  assert.deepEqual(plan.map((d) => d.name), ['plugin_plan_test_peek']);
  assert.equal(plan[0].readOnly, true);
  assert.equal(rt.defs().length, 2);
  await rt.deactivate('plan-test');
});

test('file skills (folders, SKILL.md) and presets are parsed into inline contributions', async () => {
  const root = dir({
    'package.json': pkg({ skills: ['skills', 'notes.md'], presets: 'presets', instructions: 'guide.md' }),
    'notes.md': '---\nid: House Rules\ntitle: House rules\nuse: how we work here\n---\nAlways be exact.',
    'skills/one.md': '---\nid: first\ntitle: First\ndescription: first skill\n---\nFirst body.',
    'skills/deep/two/SKILL.md': '---\nname: second\n---\nSecond body.',
    'presets/planner.md': '---\nid: Planner\ntitle: Planner\nuse: plans things\nphase: design\nminutes: 7\nskills: first, color, nope\nafter: builder\n---\nPlanner body.',
    'presets/builder.md': '---\nid: builder\ntitle: Builder\nuse: builds things\n---\nBuilder body.',
    'guide.md': 'Plugin guidance.',
  });
  const rt = runtime();
  await rt.activate({ id: 'acme/toolkit', directory: root });

  const { skills, presets } = rt.contributions();
  assert.deepEqual(skills.map((s) => s.id).sort(), ['acme-toolkit-first', 'acme-toolkit-house-rules', 'acme-toolkit-second']);
  assert.ok(skills.every((s) => s.source === 'extension' && s.plugin === 'acme/toolkit' && s.body));
  assert.ok(skills.every((s) => !s.file === false || typeof s.file === 'string'), 'file skills carry their relative path');
  assert.ok(!skills.some((s) => path.isAbsolute(s.file || '')), 'no absolute path entries');

  const planner = presets.find((p) => p.id === 'acme-toolkit-planner');
  assert.equal(planner.source, 'extension');
  assert.equal(planner.plugin, 'acme/toolkit');
  assert.equal(planner.phase, 'design');
  assert.equal(planner.minutes, 7);
  assert.deepEqual(planner.skills, ['acme-toolkit-first', 'color']);
  assert.deepEqual(planner.workerSkills, ['acme-toolkit-first', 'color']);
  assert.deepEqual(planner.after, ['acme-toolkit-builder']);
  assert.equal(planner.delegate, true);
  assert.equal(planner.level, 'medium');
  assert.equal(planner.effort, 'medium');

  const text = rt.instructions();
  assert.match(text, /Plugin: acme\/toolkit/);
  assert.match(text, /Plugin guidance\./);
  assert.match(text, /acme-toolkit-first — first skill/);
  assert.match(text, /First body\./);

  await rt.deactivate('acme/toolkit');
  assert.deepEqual(rt.contributions(), { skills: [], presets: [] });
  assert.equal(rt.instructions(), '');
});

test('disabling removes every registration, including tools registered by a late timer', async () => {
  const root = dir({
    'package.json': pkg({ main: 'index.cjs' }),
    'index.cjs': `module.exports = (ctx) => {
      ctx.tools.register({ name: 'one', description: 'one', parameters: {}, execute: () => 1 });
      ctx.instructions.add('Some rules.');
      ctx.ui.addStyle('.one { color: red }');
      ctx.ui.mount('(api) => () => {}');
      setTimeout(() => {
        try { ctx.tools.register({ name: 'late', description: 'late', parameters: {}, execute: () => 2 }); } catch (e) { ctx.lastError = e.message; }
      }, 5);
      ctx.onDispose(() => { ctx.disposed = true; });
      globalThis.__pluginMarker = ctx;
    };`,
  });
  const rt = runtime();
  const before = rt.revision();
  await rt.activate({ id: 'timer', directory: root });
  assert.ok(rt.revision() > before);
  assert.equal(rt.defs().length, 1);
  await rt.deactivate('timer');
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(rt.defs().length, 0);
  assert.equal(rt.instructions(), '');
  assert.deepEqual(rt.ui(), []);
  assert.equal(globalThis.__pluginMarker.disposed, true);
  assert.match(globalThis.__pluginMarker.lastError, /no longer active/);

  // Re-enabling starts clean: the stale tool name was released, so a fresh activation works.
  await rt.activate({ id: 'timer', directory: root });
  assert.equal(rt.defs().length, 1);
  await rt.dispose();
  assert.equal(rt.defs().length, 0);
});

test('a failure part way through activation leaves nothing behind', async () => {
  const root = dir({
    'package.json': pkg({ main: 'index.cjs', skills: 'skills' }),
    'skills/s.md': '---\nid: kept\ntitle: Kept\n---\nBody.',
    'index.cjs': `module.exports = (ctx) => {
      ctx.tools.register({ name: 'partial', description: 'x', parameters: {}, execute: () => 1 });
      ctx.instructions.add('partial text');
      throw new Error('boom');
    };`,
  });
  const rt = runtime();
  await assert.rejects(rt.activate({ id: 'fails', directory: root }), /boom/);
  assert.equal(rt.isActive('fails'), false);
  assert.deepEqual(rt.defs(), []);
  assert.equal(rt.instructions(), '');
  assert.deepEqual(rt.contributions(), { skills: [], presets: [] });
  assert.deepEqual(rt.ui(), []);
  // The tool name is free again, so a plugin with the same tool can still load.
  const ok = dir({ 'package.json': pkg({ main: 'index.cjs' }), 'index.cjs': TOOL.replace('greet', 'partial') });
  await rt.activate({ id: 'fails', directory: ok });
  assert.equal(rt.defs().length, 1);
  await rt.dispose();
});

test('manifest instructions and skills are capped and clearly sourced', async () => {
  const root = dir({
    'package.json': pkg({ skills: ['skills'], instructions: ['a.md', 'b.txt'] }),
    'a.md': 'A'.repeat(20000),
    'b.txt': 'B'.repeat(20000),
    'skills/s.md': '---\nid: s\ntitle: S\n---\n' + 'C'.repeat(20000),
  });
  const rt = runtime();
  await rt.activate({ id: 'caps', directory: root });
  const text = rt.instructions();
  assert.ok(text.length <= 16000, String(text.length));
  assert.ok(text.includes('## Plugin: caps'));
  assert.ok(text.includes('acme' ) === false);
  assert.ok(!text.includes('C'.repeat(2501)), 'skill body is capped');
  await rt.deactivate('caps');
});

test('unsupported DeepSeek Harness services throw an actionable error', async () => {
  const cases = [
    { dsh: { inject: { required: ['tools', 'llm'] } } },
    { dsh: { inject: ['tools', 'database'] } },
    { dsh: { inject: { database: true } } },
  ];
  for (const [i, extra] of cases.entries()) {
    const root = dir({ 'package.json': { name: 'x', version: '1.0.0', ...extra } });
    const rt = runtime();
    await assert.rejects(rt.activate({ id: 'svc' + i, directory: root }), (e) => {
      assert.match(e.message, /requires DeepSeek Harness service ".+", not supported by Zenith/);
      return true;
    });
  }
  // The same failure from a loaded module, not just the manifest.
  const root = dir({
    'package.json': pkg({ main: 'index.cjs' }),
    'index.cjs': 'module.exports = { inject: { required: ["models"] }, apply() {} };',
  });
  await assert.rejects(runtime().activate({ id: 'module-inject', directory: root }), /not supported by Zenith/);
});

test('UI contributions carry stylesheet text and a script, and are never executed here', async () => {
  const root = dir({
    'package.json': pkg({ main: 'index.cjs', styles: 'style.css', renderer: 'ui.js' }),
    'style.css': '.banner { color: teal; }',
    'ui.js': '(api) => { api.root.textContent = "hi"; return () => {}; }',
    'index.cjs': 'module.exports = (ctx) => { ctx.ui.addStyle(".extra{display:none}"); };',
  });
  const rt = runtime();
  await rt.activate({ id: 'look', directory: root });
  const ui = rt.ui();
  assert.equal(ui.length, 1);
  assert.equal(ui[0].id, 'look');
  assert.deepEqual(ui[0].styles, ['.banner { color: teal; }', '.extra{display:none}']);
  assert.match(ui[0].script, /^\(api\) =>/);
  assert.equal(globalThis.__zenithUiRan, undefined);
  // Streams, not paths: nothing points at a file on disk.
  assert.ok(ui[0].styles.every((s) => typeof s === 'string' && !s.includes(root)));
  await rt.deactivate('look');
  assert.deepEqual(rt.ui(), []);
});

test('CommonJS hot reload: an edited require chain is read again after re-enable', async () => {
  const root = dir({
    'package.json': pkg({ main: 'index.cjs' }),
    'index.cjs': "const dep = require('./dep.cjs'); module.exports = (ctx) => ctx.tools.register({ name: 'v', description: 'v', parameters: {}, execute: () => dep.version });",
    'dep.cjs': "module.exports = { version: 'one' };",
  });
  const rt = runtime();
  await rt.activate({ id: 'cjs', directory: root });
  const name = rt.defs()[0].name;
  assert.equal(await rt.call('main', name, {}), 'one');
  await rt.deactivate('cjs');

  fs.writeFileSync(path.join(root, 'dep.cjs'), "module.exports = { version: 'two' };");
  await rt.activate({ id: 'cjs', directory: root });
  assert.equal(await rt.call('main', name, {}), 'two');
  await rt.deactivate('cjs');
});

test('ESM hot reload: entry and its relative imports load fresh after re-enable', async () => {
  const root = dir({
    'package.json': { name: 'esmplugin', version: '1.0.0', type: 'module', main: 'index.js', zenith: {} },
    'index.js': "import { version } from './dep.js'; export default (ctx) => ctx.tools.register({ name: 'v', description: 'v', parameters: {}, execute: () => version });",
    'dep.js': "export const version = 'one';",
  });
  const rt = runtime();
  await rt.activate({ id: 'esm', directory: root });
  const name = rt.defs()[0].name;
  assert.equal(await rt.call('main', name, {}), 'one');
  await rt.deactivate('esm');

  fs.writeFileSync(path.join(root, 'dep.js'), "export const version = 'two';");
  await rt.activate({ id: 'esm', directory: root });
  assert.equal(await rt.call('main', name, {}), 'two');
  await rt.dispose();
});

test('a DeepSeek Harness bundle patch file is parsed with YAML and only insert rows apply', async () => {
  const root = dir({
    'package.json': {
      name: 'dsh-fixture', version: '2.0.0', main: 'main.cjs',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    },
    'cordis.patch.yml': [
      'insert:',
      '  - id: alpha',
      "    name: '" + 'dsh-fixture' + "'",
      '    config:',
      '      label: first',
      '  - id: beta',
      "    name: '" + 'dsh-fixture' + "'",
      '    config:',
      '      label: second',
    ].join('\n'),
    'main.cjs': "module.exports = (ctx, config) => ctx.tools.register({ name: 'row', description: 'row', parameters: {}, execute: () => 'row:' + config.label });",
  });
  const rt = runtime();
  await rt.activate({ id: 'dsh-fixture', directory: root });
  const names = rt.defs().map((d) => d.name);
  assert.deepEqual(names, ['plugin_dsh_fixture_row'], 'two rows register the same tool name, so the second must not collide');
  await rt.deactivate('dsh-fixture');
});

test('a DSH patch with unsupported operations is refused, not skipped', async () => {
  for (const patch of ['update:\n  - id: x\n', 'insert:\n  - id: a\n    inject:\n      required: [tools]\nreplace:\n  - id: y\n']) {
    const root = dir({ 'package.json': { name: 'p', version: '1.0.0', dsh: { bundle: { patch } } } });
    await assert.rejects(runtime().activate({ id: 'bad-patch' + seq, directory: root }), /patch operation|not supported/);
  }
  const svc = dir({ 'package.json': { name: 'p', version: '1.0.0', dsh: { bundle: { patch: 'insert:\n  - id: a\n    services: [llm]\n' } } } });
  await assert.rejects(runtime().activate({ id: 'svc-patch', directory: svc }), /DeepSeek Harness service/);
});

test('dsh.client is rejected unless a Zenith renderer is supplied', async () => {
  const client = dir({ 'package.json': { name: 'p', version: '1.0.0', dsh: { client: { entry: 'ui.jsx' } } } });
  await assert.rejects(runtime().activate({ id: 'client', directory: client }), /React\/Vue|renderer/);

  const ok = dir({ 'package.json': { name: 'p', version: '1.0.0', dsh: { client: { entry: 'ui.jsx' } }, zenith: { renderer: '(api) => () => {}' } } });
  const rt = runtime();
  await rt.activate({ id: 'client-ok', directory: ok });
  assert.equal(rt.ui()[0].script, '(api) => () => {}');
  await rt.dispose();
});

test('declared Zenith engines are checked with semver; a dsh engine range is refused', async () => {
  const ok = dir({ 'package.json': { name: 'p', version: '1.0.0', engines: { zenith: '^' + VERSION } } });
  const rt = runtime();
  await rt.activate({ id: 'engines', directory: ok });
  await rt.dispose();

  const old = dir({ 'package.json': { name: 'p', version: '1.0.0', engines: { zenith: '>=9.0.0' } } });
  await assert.rejects(runtime().activate({ id: 'engines-old', directory: old }), /requires Zenith >=9\.0\.0/);

  const dshEngine = dir({ 'package.json': { name: 'p', version: '1.0.0', dsh: { engines: { dsh: '^3.0.0' } } } });
  await assert.rejects(runtime().activate({ id: 'engines-dsh', directory: dshEngine }), /DeepSeek Harness engine/);
});

test('plugin paths are confined to the plugin folder and links are rejected', async () => {
  const outside = path.join(tmp, 'outside.md');
  fs.writeFileSync(outside, 'secret');
  const root = dir({ 'package.json': pkg({ skills: '../outside.md' }) });
  await assert.rejects(runtime().activate({ id: 'escape', directory: root }), /leaves the plugin folder/);

  const root2 = dir({ 'package.json': pkg({ skills: 'skills' }) });
  fs.mkdirSync(path.join(root2, 'skills'));
  try {
    fs.symlinkSync(outside, path.join(root2, 'skills', 'link.md'), 'file');
  } catch (e) {
    return;   // symlinks need extra rights on Windows
  }
  await assert.rejects(runtime().activate({ id: 'link', directory: root2 }), /symbolic link/);
});

test('a plugin with no main still contributes skills, instructions and styles', async () => {
  const root = dir({
    'package.json': pkg({ skills: 'skills', instructions: 'readme.md', styles: 'a.css' }),
    'skills/one.md': '---\nid: one\ntitle: One\n---\nOne body.',
    'readme.md': 'No code here.',
    'a.css': 'body { --x: 1 }',
  });
  const rt = runtime();
  await rt.activate({ id: 'files-only', directory: root });
  assert.deepEqual(rt.defs(), []);
  assert.equal(rt.contributions().skills.length, 1);
  assert.match(rt.instructions(), /No code here\./);
  assert.equal(rt.ui()[0].styles[0], 'body { --x: 1 }');
  await rt.dispose();
});

test('ctx.plugin applies a child apply function in the same context, and a child record is disposed with its parent', async () => {
  const child = dir({ 'package.json': pkg({ main: 'index.cjs' }), 'index.cjs': "module.exports = (ctx) => ctx.tools.register({ name: 'child', description: 'c', parameters: {}, execute: () => 'child' });" });
  const root = dir({
    'package.json': pkg({ main: 'index.cjs' }),
    'index.cjs': `module.exports = async (ctx) => {
      ctx.tools.register({ name: 'parent', description: 'p', parameters: {}, execute: () => 'parent' });
      await ctx.plugin((inner, config) => { inner.tools.register({ name: 'inline', description: 'i', parameters: {}, execute: () => 'inline:' + config.n }); }, { n: 7 });
      await ctx.plugin(${JSON.stringify({ id: 'child-of-parent', directory: child })});
    };`,
  });
  const rt = runtime();
  await rt.activate({ id: 'parent', directory: root });
  const names = rt.defs().map((d) => d.name).sort();
  assert.deepEqual(names, ['plugin_child_of_parent_child', 'plugin_parent_inline', 'plugin_parent_parent'].sort());
  assert.equal(await rt.call('main', 'plugin_parent_inline', {}), 'inline:7');
  await rt.dispose();
  assert.equal(rt.defs().length, 0);
  assert.equal(rt.isActive('child-of-parent'), false);
});

test('dsh.tools without an entry point is refused, not silently ignored', async () => {
  const root = dir({ 'package.json': { name: 'tools-only', version: '1.0.0', dsh: { tools: { echo: {} } } } });
  await assert.rejects(runtime().activate({ id: 'tools-only', directory: root }), /dsh\.tools/);
});

test('a bundle whose rows are all disabled still contributes its files', async () => {
  const root = dir({
    'package.json': { name: 'quiet', version: '1.0.0', dsh: { skills: 'skills', bundle: { patch: 'insert:\n  - id: a\n    name: quiet\n    disabled: true\n' } } },
    'skills/s.md': '---\nid: quiet-one\ntitle: Quiet\n---\nQuiet body.',
  });
  const rt = runtime();
  await rt.activate({ id: 'quiet', directory: root });
  assert.deepEqual(rt.defs(), []);
  assert.deepEqual(rt.contributions().skills.map((s) => s.id), ['quiet-quiet-one']);
  await rt.dispose();
});

test('ctx.callTool reaches the host tool caller', async () => {
  const root = dir({
    'package.json': pkg({ main: 'index.cjs' }),
    'index.cjs': `module.exports = (ctx) => ctx.tools.register({ name: 'bridge', description: 'b', parameters: {}, execute: () => ctx.callTool('agent-1', 'shell', { command: 'echo hi' }) });`,
  });
  const seen = [];
  const rt = runtime({ callTool: async (agent, name, args) => { seen.push([agent, name, args]); return { ok: true }; } });
  await rt.activate({ id: 'bridge', directory: root });
  assert.deepEqual(await rt.call('agent-1', rt.defs()[0].name, {}), { ok: true });
  assert.deepEqual(seen, [['agent-1', 'shell', { command: 'echo hi' }]]);
  await rt.dispose();
});

test('event emission reaches the runtime emit sink and stays local', async () => {
  const events = [];
  const root = dir({
    'package.json': pkg({ main: 'index.cjs' }),
    'index.cjs': `module.exports = (ctx) => {
      ctx.on('ping', (n) => ctx.emit('pong', n + 1));
      ctx.tools.register({ name: 'fire', description: 'f', parameters: {}, execute: () => { ctx.emit('ping', 1); return 'fired'; } });
    };`,
  });
  const rt = runtime({ emit: (event, ...args) => events.push([event, ...args]) });
  await rt.activate({ id: 'events', directory: root });
  assert.equal(await rt.call('main', rt.defs()[0].name, {}), 'fired');
  assert.equal(events[0][0], 'plugin:changed');
  assert.deepEqual(events.slice(1).map((e) => e[0]).sort(), ['ping', 'pong']);
  assert.deepEqual(events.find((e) => e[0] === 'pong'), ['pong', 2]);

  await rt.deactivate('events');
  const last = events[events.length - 1];
  assert.deepEqual(last.slice(0, 2), ['plugin:changed', { id: 'events', name: 'fixture', version: '1.2.3', enabled: false }]);
  assert.deepEqual(rt.list(), [], 'the live list is empty, not a stale snapshot');
});

test('a dsh bundle plugin gets schemastery, dsh-tools and the agents service', async () => {
  const pluginsRoot = path.join(tmp, 'dsh-root');
  const dir = path.join(pluginsRoot, 'dsh-linalg-like');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-linalg-like', version: '1.0.0', type: 'module', main: 'index.js',
    dsh: { bundle: { patch: 'cordis.patch.yml' } },
  }, null, 2));
  fs.writeFileSync(path.join(dir, 'cordis.patch.yml'), '- insert:\n    - id: linalg\n      name: dsh-linalg-like\n');
  fs.writeFileSync(path.join(dir, 'index.js'), `
import z from '@deepseek-ai/schemastery';
import { defineTool } from '@deepseek-ai/dsh-tools';
export const name = 'dsh-linalg-like';
export const inject = ['agents', 'tools'];
export const Config = z.object({ factor: z.number().step(1).min(1).max(10).default(2) });
export function apply(ctx, config) {
  const factor = config.factor ?? 2;
  for (const agent of ctx.agents.list()) {
    ctx.effect(() => agent.ctx.tools.register(defineTool({
      name: 'double', description: 'Double a number',
      parameters: { value: { type: 'number', required: true } },
      async execute(args) { ctx.logger('test').info('called'); return { valid: true, value: args.value * factor }; },
    })));
  }
}
`);
  ensureHostModules(pluginsRoot);
  ensureHostModules(pluginsRoot);   // idempotent
  const rt = createPluginRuntime({ getRoot: () => tmp, dataRoot: path.join(tmp, 'data') });
  await rt.activate({ id: 'dsh-linalg-like', directory: dir });
  const defs = rt.defs();
  assert.equal(defs.length, 1, JSON.stringify(defs));
  assert.equal(defs[0].name, 'plugin_dsh_linalg_like_double');
  assert.deepEqual(defs[0].parameters.required, ['value']);
  assert.deepEqual(await rt.call('main', defs[0].name, { value: 4 }), { valid: true, value: 8 });
  await rt.deactivate('dsh-linalg-like');
  assert.equal(rt.defs().length, 0);
});

test('an MCP server is started, its tools listed and called through the meta tools', async () => {
  const { createMcpManager } = require('../app/mcp.cjs');
  const root = dir({
    'fake-mcp.cjs': `'use strict';
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
rl.on('line', (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1.0.0' }, instructions: 'FAKE MCP INSTRUCTIONS' } });
  else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'echo', description: 'Echo text back', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] } });
  else if (m.method === 'tools/call') send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'echo:' + String((m.params.arguments || {}).text || '') }] } });
  else if (m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no ' + m.method } });
});
`,
  });
  const mgr = createMcpManager();
  await mgr.activate({ id: 'fake', name: 'Fake server', mcp: { command: process.execPath, args: [path.join(root, 'fake-mcp.cjs')] } });
  assert.deepEqual(mgr.defs().map((d) => d.name), ['mcp_fake', 'mcp_fake_tools']);
  assert.deepEqual(mgr.defs({ plan: true }), []);
  assert.match(mgr.instructions(), /FAKE MCP INSTRUCTIONS/);
  assert.match(await mgr.call('mcp_fake_tools', { query: 'echo' }), /- echo — Echo text back/);
  assert.equal(await mgr.call('mcp_fake', { tool: 'echo', arguments: { text: 'hi' } }), 'echo:hi');
  assert.match((await mgr.call('mcp_fake', { tool: 'nope' })).error, /no tool named/);
  assert.equal(await mgr.call('other_tool', {}), undefined);
  await mgr.deactivate('fake');
  assert.deepEqual(mgr.defs(), []);
  await mgr.dispose();
});
