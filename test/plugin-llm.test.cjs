'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// Tests of the pieces that let other ecosystems' plugins in: Claude Code plugins in the runtime, and the
// DeepSeek Harness "llm" service that turns a plugin's model adapter into a provider (app/plugin-llm.cjs).
// Fixtures on disk, a fake adapter, no network.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createPluginRuntime } = require('../app/plugin-runtime.cjs');
const { createLlmHost, toRequest, pickEffort, PluginLlmError } = require('../app/plugin-llm.cjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-plugin-llm-'));
test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* best effort */ } });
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
const runtime = (extra) => createPluginRuntime({ getRoot: () => null, dataRoot: path.join(tmp, 'data'), ...(extra || {}) });

/* ---------- Claude Code plugins in the runtime ---------- */
test('a Claude Code plugin becomes skills, command skills and manager roles, and keeps its MCP servers ready', async () => {
  const root = dir({
    '.claude-plugin/plugin.json': { name: 'kit', version: '1.0.0', description: 'A kit.' },
    'skills/one/SKILL.md': '---\nname: one\ndescription: First skill.\n---\nONE BODY',
    'skills/two/SKILL.md': '---\nname: one\ndescription: Same name again.\n---\nTWO BODY',
    'commands/deploy.md': '---\ndescription: Deploy it\nargument-hint: "[env]"\n---\nDeploy to $ARGUMENTS.',
    'agents/critic.md': '---\nname: critic\ndescription: Finds problems.\nmodel: opus\n---\nYou are a critic.',
    'agents/scout.md': '---\nname: scout\ndescription: Looks around.\nmodel: haiku\n---\nYou scout.',
    '.mcp.json': { mcpServers: { s: { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/s.js'] } } },
    'hooks/hooks.json': { hooks: { Stop: [{ hooks: [] }] } },
  });
  const rt = runtime();
  await rt.activate({ id: 'kit', directory: root, kind: 'claude' });
  const { skills, presets } = rt.contributions();
  assert.deepEqual(skills.map((s) => s.id).sort(), ['kit-cmd-deploy', 'kit-one', 'kit-one-2']);
  const one = skills.find((s) => s.id === 'kit-one');
  assert.equal(one.use, 'First skill.');
  assert.match(one.body, /ONE BODY/);
  const cmd = skills.find((s) => s.id === 'kit-cmd-deploy');
  assert.match(cmd.use, /^Command \/deploy \[env\] — Deploy it/);
  assert.match(cmd.body, /\$ARGUMENTS stands for what the user wrote/);
  assert.deepEqual(presets.map((p) => [p.id, p.level, p.delegate]).sort(), [['kit-agent-critic', 'high', false], ['kit-agent-scout', 'low', false]]);
  // Claude skills are handed out by id through the library, not pasted into every prompt.
  assert.equal(rt.instructions(), '');
  const servers = rt.mcpServers('kit');
  assert.equal(servers.length, 1);
  assert.equal(servers[0].command, 'node');
  assert.equal(servers[0].args[0], fs.realpathSync(root) + '/s.js');
  assert.ok(rt.notes('kit').some((n) => /hooks/.test(n)));
  await rt.deactivate('kit');
  assert.deepEqual(rt.contributions().skills, []);
});

test('the tool hooks of a running Claude Code plugin are listed with its folder, and are gone with it', async () => {
  const root = dir({
    '.claude-plugin/plugin.json': { name: 'hooked' },
    'hooks/hooks.json': { hooks: { PreToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: 'node ${CLAUDE_PLUGIN_ROOT}/check.js', timeout: 5 }] }], ConfigChange: [{ hooks: [{ type: 'command', command: 'x' }] }] } },
  });
  const rt = runtime();
  assert.deepEqual(rt.hookList(), []);
  await rt.activate({ id: 'hooked', directory: root, kind: 'claude' });
  const list = rt.hookList();
  assert.equal(list.length, 1);
  assert.deepEqual(list[0], { plugin: 'hooked', root: fs.realpathSync(root), event: 'PreToolUse', matcher: 'Write', command: 'node ${CLAUDE_PLUGIN_ROOT}/check.js', timeout: 5 });
  assert.ok(rt.notes('hooked').some((n) => /hooks \(1 entry\)/.test(n)), 'the event it cannot run is still reported');
  await rt.deactivate('hooked');
  assert.deepEqual(rt.hookList(), []);
});

test('a plugin with a package.json but no zenith or dsh manifest is read as a Claude plugin when it has the layout', async () => {
  const root = dir({ 'package.json': { name: 'npm-and-claude', version: '3.0.0' }, 'skills/a/SKILL.md': '---\nname: a\ndescription: A.\n---\nA' });
  const rt = runtime();
  await rt.activate({ id: 'mixed', directory: root });
  assert.deepEqual(rt.contributions().skills.map((s) => s.id), ['mixed-a']);
});

/* ---------- the llm service ---------- */
function fakeAdapter(log) {
  return {
    providerInfo: (route) => ({ id: route, name: 'Echo Models' }),
    async listModels(route) { return [{ provider: route, id: 'echo-1', name: 'Echo One', description: 'text', inputModalities: ['text'] }, { provider: route, id: 'echo-eyes', name: 'Echo Eyes', inputModalities: ['text', 'image'] }]; },
    async prepareCall(route, model) {
      return {
        model: { provider: route, id: model, reasoning: { efforts: [{ id: 'off' }, { id: 'low' }, { id: 'high' }], defaultEffort: 'low' } },
        stream: (options) => {
          log.push(options);
          const last = options.messages[options.messages.length - 1];
          async function* run() {
            if (last.role === 'tool') {
              yield { type: 'text-delta', index: 0, text: 'got ' };
              yield { type: 'text-delta', index: 0, text: last.content[0].text };
              yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: 2 } };
              yield { type: 'finish', reason: { kind: 'stop' } };
              return;
            }
            yield { type: 'reasoning-delta', index: 0, text: 'thinking…' };
            yield { type: 'block-start', index: 1, blockType: 'tool-call' };
            yield { type: 'tool-call-delta', index: 1, id: 'call-1', name: 'ping', argumentsDelta: '{"q":' };
            yield { type: 'tool-call-delta', index: 1, id: 'call-1', argumentsDelta: '"x"}' };
            yield { type: 'finish', reason: { kind: 'tool-calls' } };
          }
          return run();
        },
      };
    },
  };
}
const PLUGIN = `module.exports.inject = ['llm'];
module.exports.apply = (ctx) => {
  const reg = ctx.llm.registerAdapter(['echo'], global.__adapter);
  ctx.llm.registerConfigurableProviders([{ provider: 'echo', displayName: 'Echo' }]);
  global.__registration = reg;
  ctx.get('webServer');
  ctx.inject(['webServer'], () => { global.__webServerSeen = true; });
  ctx.inject(['llm'], (scoped) => { global.__llmInject = Boolean(scoped.llm); });
};`;

test('a model plugin registers an adapter; its models, effort and tool calls run through Zenith', async () => {
  const log = [];
  global.__adapter = fakeAdapter(log);
  const host = createLlmHost({ reserved: () => new Set(['deepseek']) });
  const rt = runtime({ llm: host, dshHome: path.join(tmp, 'dsh-home') });
  const root = dir({ 'package.json': { name: 'echo-models', version: '1.0.0', dsh: { client: { platform: 'web' } }, main: 'index.cjs' }, 'index.cjs': PLUGIN });
  await rt.activate({ id: 'echo-models', directory: root, kind: 'dsh' });
  assert.equal(process.env.DSH_HOME, path.join(tmp, 'dsh-home'), 'a dsh plugin keeps its files in a folder of ours');
  assert.deepEqual(host.routes(), ['echo']);
  assert.equal(host.has('echo'), true);
  assert.equal(global.__llmInject, true, 'inject() runs at once for a service that exists');
  assert.equal(global.__webServerSeen, undefined, 'and never for one that does not');
  assert.ok(rt.notes('echo-models').some((n) => /webServer/.test(n)), 'the missing service is reported');
  assert.ok(rt.notes('echo-models').some((n) => /browser UI/.test(n)), 'so is the missing browser UI');

  const cat = await host.catalog();
  assert.equal(cat.length, 1);
  assert.equal(cat[0].id, 'echo');
  assert.equal(cat[0].name, 'Echo Models');
  assert.deepEqual(cat[0].models.map((m) => [m.id, m.vision]), [['echo-1', false], ['echo-eyes', true]]);

  // First turn: the model answers with a tool call that arrives in pieces.
  const seen = { text: '', think: 0 };
  const first = await host.stream('echo', 'echo-1', {
    system: 'SYS', messages: [{ role: 'user', content: 'hi' }], tools: [{ name: 'ping', description: 'Ping', parameters: { type: 'object', properties: { q: { type: 'string' } } } }],
    effort: 'max', maxTokens: 100, sessionId: 'sess-1',
  }, { onText: (t) => { seen.text += t; }, onThink: () => { seen.think++; } });
  assert.deepEqual(first.calls, [{ id: 'call-1', name: 'ping', args: '{"q":"x"}' }]);
  assert.equal(first.finish, 'tool_calls');
  assert.equal(first.reasoning, 'thinking…');
  assert.equal(seen.think, 1);
  const options = log[0];
  assert.equal(options.provider, 'echo');
  assert.equal(options.model, 'echo-1');
  assert.equal(options.reasoningEffort, 'high', 'Zenith "max" is the adapter\'s highest effort');
  assert.equal(options.sessionId, 'sess-1');
  assert.equal(options.maxTokens, 100);
  assert.deepEqual(options.tools, [{ name: 'ping', description: 'Ping', parameters: { type: 'object', properties: { q: { type: 'string' } } } }]);
  assert.deepEqual(options.messages.map((m) => m.role), ['system', 'user']);
  assert.equal(options.messages[0].content[0].text, 'SYS');

  // Second turn: the tool result goes back in the shape the adapter reads.
  const second = await host.stream('echo', 'echo-1', {
    system: 'SYS', effort: 'low',
    messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: null, reasoning_content: 'thinking…', tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'ping', arguments: '{"q":"x"}' } }] }, { role: 'tool', tool_call_id: 'call-1', content: 'PONG' }],
  }, { onText: (t) => { seen.text += t; } });
  assert.equal(second.text, 'got PONG');
  assert.equal(seen.text, 'got PONG');
  assert.deepEqual(second.usage, { in: 12, out: 4 }, 'cached input counts as input');
  assert.equal(second.finish, 'stop');
  const sent = log[1].messages;
  assert.deepEqual(sent.map((m) => m.role), ['system', 'user', 'assistant', 'tool']);
  assert.deepEqual(sent[2].content.map((b) => b.type), ['reasoning', 'tool-call']);
  assert.deepEqual({ ...sent[2].content[1] }, { type: 'tool-call', id: 'call-1', name: 'ping', arguments: '{"q":"x"}' });
  assert.equal(sent[3].toolCallId, 'call-1');
  assert.equal(sent[2].source.provider, 'echo');
  assert.equal(log[1].reasoningEffort, 'low');

  // Disabling the plugin takes its models away.
  await rt.deactivate('echo-models');
  assert.equal(host.has('echo'), false);
  assert.deepEqual(await host.catalog(), []);
  await assert.rejects(host.stream('echo', 'echo-1', { messages: [] }, {}), /not running/);
});

test('a plugin that needs the llm service is refused when the host has none', async () => {
  global.__adapter = fakeAdapter([]);
  const root = dir({ 'package.json': { name: 'echo-models', version: '1.0.0', main: 'index.cjs', dsh: {} }, 'index.cjs': PLUGIN });
  await assert.rejects(runtime().activate({ id: 'echo-no-llm', directory: root }), /requires DeepSeek Harness service "llm"/);
});

test('route names: Zenith\'s own and another plugin\'s are protected, bad names are refused', async () => {
  const host = createLlmHost({ reserved: () => new Set(['deepseek', 'claude-code']) });
  const a = host.forPlugin('a', 'A').api;
  const adapter = fakeAdapter([]);
  assert.throws(() => a.registerAdapter(['deepseek'], adapter), /belongs to Zenith/);
  assert.throws(() => a.registerAdapter(['has space'], adapter), /not a usable provider route/);
  assert.throws(() => a.registerAdapter(['ok'], { listModels() {} }), /listModels\(\) and prepareCall\(\)/);
  const reg = a.registerAdapter(['one', 'two'], adapter);
  const b = host.forPlugin('b', 'B').api;
  assert.throws(() => b.registerAdapter(['two'], adapter), /already registered by another plugin/);
  reg.replace(['one']);                       // a group went empty: its route is gone, the other stays
  assert.deepEqual(host.routes(), ['one']);
  reg();
  assert.deepEqual(host.routes(), []);
});

test('a failing adapter turns into an error the engine can retry or give up on', async () => {
  const host = createLlmHost({});
  const mk = (reason) => ({
    listModels: async () => [{ id: 'm', name: 'M' }],
    prepareCall: async () => ({ model: {}, stream: () => (async function* () { yield { type: 'finish', reason }; })() }),
  });
  host.forPlugin('p', 'P').api.registerAdapter(['r'], mk({ kind: 'error', failure: { message: 'gateway busy', code: 'SERVER', status: 503 } }));
  const busy = await host.stream('r', 'm', { messages: [{ role: 'user', content: 'x' }] }, {}).catch((e) => e);
  assert.ok(busy instanceof PluginLlmError);
  assert.equal(busy.retryable, true);
  assert.match(busy.message, /gateway busy \(503\)/);
  host.dispose();
  host.forPlugin('q', 'Q').api.registerAdapter(['r'], mk({ kind: 'error', failure: { message: 'key rejected', code: 'AUTH', status: 401 } }));
  const auth = await host.stream('r', 'm', { messages: [] }, {}).catch((e) => e);
  assert.equal(auth.retryable, false);
  host.dispose();
  host.forPlugin('s', 'S').api.registerAdapter(['r'], mk({ kind: 'aborted', failure: { message: 'stopped', code: 'ABORTED' } }));
  const stopped = await host.stream('r', 'm', { messages: [] }, {}).catch((e) => e);
  assert.equal(stopped.aborted, true);
});

test('history conversion: pictures become words, tool results keep their call id', () => {
  const messages = toRequest('S', [
    { role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] },
    { role: 'assistant', content: 'ok', tool_calls: [{ id: 'c9', type: 'function', function: { name: 'f', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c9', content: { done: true } },
  ], 'r', 'm');
  assert.deepEqual(messages.map((m) => m.role), ['system', 'user', 'assistant', 'tool']);
  assert.equal(messages[1].content.length, 2);
  assert.match(messages[1].content[1].text, /picture was attached/);
  assert.ok(!JSON.stringify(messages).includes('AAAA'), 'picture bytes are not forwarded');
  assert.equal(messages[3].content[0].text, '{"done":true}');
  assert.ok(messages.every((m) => typeof m.id === 'string' && m.id));
});

test('effort: Zenith\'s five levels map onto whatever an adapter offers, by position', () => {
  const r = (...ids) => ({ efforts: ids.map((id) => ({ id })) });
  assert.equal(pickEffort('high', r('low', 'high')), 'high');          // exact name wins
  assert.equal(pickEffort('max', r('low', 'high')), 'high');
  assert.equal(pickEffort('low', r('off', 'light', 'deep')), 'off');
  assert.equal(pickEffort('medium', r('off', 'light', 'deep')), 'light');
  assert.equal(pickEffort('xhigh', r('light', 'balanced', 'deep')), 'deep');
  assert.equal(pickEffort('max', undefined), undefined);                // nothing to choose from: the adapter's default
  assert.equal(pickEffort(undefined, r('a', 'b')), undefined);          // nothing asked for
});
