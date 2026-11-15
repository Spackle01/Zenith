'use strict';

// Antigravity CLI (agy) without Electron or the program itself: reading `agy models`, choosing the slug, the agent
// file and MCP config written for a run, and reading the stream-json events. The sample is real `agy models` output.

const test = require('node:test');
const assert = require('node:assert/strict');
const agy = require('../app/agy.cjs');

const SAMPLE = [
  'Fetching available models...',
  'gemini-4-argon-medium\tGemini 4 Argon (Medium)',
  'gemini-4-argon-high\tGemini 4 Argon (High)',
  'gemini-4-argon-low\tGemini 4 Argon (Low)',
  'gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)',
  'gemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)',
  'gemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)',
  'gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)',
  'gemini-pro-orchestrator-g1-pro\tOrchestrator (Argon)',
  'claude-opus-5-5-low\tClaude Opus 5.5 (Low)',
  'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
  'gpt-oss-120b-medium\tGPT-OSS 120B (Medium)',
  '',
].join('\r\n');

test('agy models: levels of one model become one entry with its efforts', () => {
  const list = agy.parseModels(SAMPLE);
  assert.deepEqual(list.map((m) => m.id), ['gemini-4-argon', 'gemini-4-hydrogen', 'gemini-pro-orchestrator-g1-pro', 'claude-opus-5-5', 'gpt-oss-120b-medium']);
  const argon = list[0];
  assert.equal(argon.name, 'Gemini 4 Argon');
  assert.deepEqual(argon.efforts, ['low', 'medium', 'high']);
  assert.equal(argon.slugs.high, 'gemini-4-argon-high');
  assert.deepEqual(list[1].efforts, ['low', 'medium', 'high', 'xhigh']);
  // a model without a level, and one with a single level, are their own slug and offer no choice
  assert.equal(list[2].name, 'Orchestrator (Argon)');
  assert.equal(list[2].efforts, null);
  assert.equal(list[4].efforts, null);
  assert.equal(list[4].name, 'GPT-OSS 120B (Medium)');
});

test('agy models: noise and empty output give no models', () => {
  assert.deepEqual(agy.parseModels(''), []);
  assert.deepEqual(agy.parseModels('Fetching available models...\nauthentication required'), []);
  assert.deepEqual(agy.parseModels(null), []);
});

test('the slug follows the effort, steps down to what the model offers, and falls back to medium', () => {
  const list = agy.parseModels(SAMPLE);
  assert.equal(agy.slugFor(list, 'gemini-4-hydrogen', 'low'), 'gemini-4-hydrogen-low');
  assert.equal(agy.slugFor(list, 'gemini-4-hydrogen', 'xhigh'), 'gemini-4-hydrogen-xhigh');
  assert.equal(agy.slugFor(list, 'gemini-4-argon', 'max'), 'gemini-4-argon-high');       // max is not offered: the next lower one is
  assert.equal(agy.slugFor(list, 'gemini-4-argon', null), 'gemini-4-argon-medium');
  assert.equal(agy.slugFor(list, 'claude-opus-5-5', 'medium'), 'claude-opus-5-5-low');    // medium is missing: steps down
  assert.equal(agy.slugFor(list, 'gemini-pro-orchestrator-g1-pro', 'high'), 'gemini-pro-orchestrator-g1-pro');
  assert.equal(agy.slugFor(list, 'gpt-oss-120b-medium', 'low'), 'gpt-oss-120b-medium');
  // no list yet: a guess that still names a real slug for the usual shapes
  assert.equal(agy.slugFor(null, 'gemini-4-argon', 'high'), 'gemini-4-argon-medium');
  assert.equal(agy.slugFor(null, 'gpt-oss-120b-medium', 'high'), 'gpt-oss-120b-medium');
});

test('the agent file carries the system prompt and takes every tool of its own away', () => {
  const f = agy.agentFile('You are the lead.\nBe brief.');
  assert.match(f, /^---\nname: zenith\n/);
  assert.match(f, /\ntools: \[\]\n/);
  assert.match(f, /\nsubagent: false\n---\n# System Prompt\nYou are the lead\.\nBe brief\.\n$/);
});

test('the MCP config registers every Zenith tool eager, with a long call timeout', () => {
  const c = agy.mcpConfig({ command: 'C:/app/zenith.exe', args: ['bridge.cjs', 'run.json'], tools: ['read', 'brain_talk'], timeoutSeconds: 1900 });
  const s = c.mcpServers.zenith;
  assert.equal(s.command, 'C:/app/zenith.exe');
  assert.deepEqual(s.args, ['bridge.cjs', 'run.json']);
  assert.equal(s.env.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(s.timeoutSeconds, 1900);
  assert.deepEqual(s.tools, { read: { eager: true }, brain_talk: { eager: true } });
  assert.deepEqual(agy.settings(), { permissions: { allow: ['mcp(zenith/*)'] } });
});

test('stream-json lines: init, answer pieces, tool steps and the result', () => {
  assert.deepEqual(agy.parseLine('{"event":"init","conversation_id":"c1","init":{"cwd":"x"}}'), { type: 'init', conversation: 'c1' });
  assert.deepEqual(agy.parseLine('{"event":"step_update","step_update":{"step_index":3,"state":"ACTIVE","step_type":"agent_response","text_delta":"hi"}}'), { type: 'text', step: 3, text: 'hi', done: false });
  assert.deepEqual(agy.parseLine('{"event":"step_update","step_update":{"step_index":3,"state":"DONE","step_type":"agent_response","text_delta":"\\n"}}'), { type: 'text', step: 3, text: '\n', done: true });
  assert.deepEqual(agy.parseLine('{"event":"step_update","step_update":{"step_index":2,"state":"ACTIVE","step_type":"tool","tool_name":"mcp_zenith_read"}}'), { type: 'tool', name: 'mcp_zenith_read', state: 'ACTIVE' });
  assert.equal(agy.parseLine('{"event":"step_update","step_update":{"step_index":0,"state":"DONE","step_type":"user_input"}}'), null);
  const r = agy.parseLine('{"event":"result","result":{"conversation_id":"c1","status":"SUCCESS","response":"ok\\n","usage":{"input_tokens":5,"total_tokens":6}}}');
  assert.equal(r.type, 'result');
  assert.equal(r.status, 'SUCCESS');
  assert.equal(r.response, 'ok\n');
  assert.equal(r.usage.input_tokens, 5);
  const e = agy.parseLine('{"event":"result","result":{"status":"ERROR","error":"quota used up"}}');
  assert.equal(e.status, 'ERROR');
  assert.equal(e.error, 'quota used up');
  assert.equal(agy.parseLine('not json'), null);
  assert.equal(agy.parseLine('[1]'), null);
});

function run(events) {
  const got = [];
  const f = agy.textFilter((t, step) => got.push([step, t]));
  for (const e of events) f.push(e);
  f.end();
  return got;
}

test('the stray "[N] " marker is cut from the start of an answer, whatever way it arrives', () => {
  assert.deepEqual(run([{ step: 1, text: '[N] ', done: false }, { step: 1, text: 'Hello', done: false }, { step: 1, text: '\n', done: true }]).map((x) => x[1]).join(''), 'Hello\n');
  assert.deepEqual(run([{ step: 1, text: '[N] The secret', done: false }, { step: 1, text: ' word', done: true }]).map((x) => x[1]).join(''), 'The secret word');
  assert.deepEqual(run([{ step: 1, text: '[N', done: false }, { step: 1, text: '] ok', done: true }]).map((x) => x[1]).join(''), 'ok');
});

test('text that merely starts like the marker, or a very short answer, comes through whole', () => {
  assert.equal(run([{ step: 1, text: '[NOTE] keep', done: true }]).map((x) => x[1]).join(''), '[NOTE] keep');
  assert.equal(run([{ step: 1, text: 'ok', done: false }, { step: 1, text: '\n', done: true }]).map((x) => x[1]).join(''), 'ok\n');
  assert.equal(run([{ step: 1, text: '4', done: false }]).map((x) => x[1]).join(''), '4');   // the stream ended before DONE
});

test('pieces keep the step they belong to, so the runner can part separate answers', () => {
  const got = run([
    { step: 1, text: 'First part.', done: true },
    { step: 4, text: 'Second part.', done: true },
  ]);
  assert.deepEqual(got, [[1, 'First part.'], [4, 'Second part.']]);
  // the marker is only removed at the start of a step, not in the middle of the text
  assert.equal(run([{ step: 2, text: 'see [N] here', done: true }]).map((x) => x[1]).join(''), 'see [N] here');
});
