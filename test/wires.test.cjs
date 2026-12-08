'use strict';
// The wire protocols: one history shape in, three provider formats out, and every
// streamed answer parsed back into { text, reasoning, calls, finish }.

const { test } = require('node:test');
const assert = require('node:assert');

const wires = require('../app/wires.cjs');

const HISTORY = [
  { role: 'system', content: 'You are Zen.' },
  { role: 'user', content: 'read a.txt' },
  {
    role: 'assistant', content: 'Looking.',
    tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read', arguments: '{"path":"a.txt"}' } }],
  },
  { role: 'tool', tool_call_id: 'call_1', content: 'hello' },
  { role: 'user', content: 'and now?' },
];
const TOOLS = [{
  type: 'function',
  function: {
    name: 'read',
    description: 'Read a file',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'A path' } }, required: ['path'], additionalProperties: false },
  },
}];
const ctx = (extra) => Object.assign({ target: { base: 'https://x', url: 'https://x/chat', key: 'k' }, model: 'm', system: 'You are Zen.', messages: HISTORY.slice(1), tools: TOOLS }, extra || {});

/* ---------- openai ---------- */
test('openai keeps the plain shape', () => {
  const r = wires.of('openai').build(ctx());
  assert.equal(r.url, 'https://x/chat');
  assert.equal(r.headers.Authorization, 'Bearer k');
  assert.deepEqual(r.body.messages[0], { role: 'system', content: 'You are Zen.' });
  assert.equal(r.body.messages.length, 5);
  assert.deepEqual(r.body.tools, TOOLS);
});

test('Claude on OpenRouter is told where the repeating part ends; an address that refuses the marks gets none again', () => {
  const or = { base: 'https://openrouter.ai/api/v1', url: 'https://openrouter.ai/api/v1/chat/completions', key: 'k' };
  const r = wires.of('openai').build(ctx({ target: or, model: 'anthropic/claude-sonnet-4.5' }));
  const marked = r.body.messages.map((m, i) => (Array.isArray(m.content) && m.content.some((p) => p.cache_control) ? i : -1)).filter((i) => i >= 0);
  // the system text, where the request before the newest answer ended (the first user message) and the last message
  assert.deepEqual(marked, [0, 1, 4]);
  assert.equal(r.body.messages[4].content[0].text, 'and now?');
  assert.ok(!JSON.stringify(wires.of('openai').build(ctx({ target: or, model: 'openai/gpt-5' })).body).includes('cache_control'));
  assert.ok(!JSON.stringify(wires.of('openai').build(ctx({ model: 'anthropic/claude-sonnet-4.5' })).body).includes('cache_control'));
  assert.equal(wires.of('openai').dropCacheMarks(r.body, or.url), true);
  const again = wires.of('openai').build(ctx({ target: or, model: 'anthropic/claude-sonnet-4.5' }));
  assert.ok(!JSON.stringify(again.body).includes('cache_control'));
  assert.equal(again.body.messages[0].content, 'You are Zen.');
  assert.equal(wires.of('openai').dropCacheMarks(again.body, or.url), false);
});

/* ---------- anthropic ---------- */
test('anthropic takes the system out and turns tool calls into blocks', () => {
  const r = wires.of('anthropic').build(ctx());
  assert.equal(r.url, 'https://x/chat');
  assert.equal(r.headers['x-api-key'], 'k');
  assert.equal(r.headers['anthropic-version'], '2023-06-01');
  assert.deepEqual(r.body.system, [{ type: 'text', text: 'You are Zen.', cache_control: { type: 'ephemeral' } }]);
  assert.ok(r.body.stream);
  assert.equal(r.body.max_tokens > 0, true);
  const [user, assistant, toolThenUser] = r.body.messages;
  // the user turn before the last one ends where the previous round's request was cached
  assert.deepEqual(user, { role: 'user', content: [{ type: 'text', text: 'read a.txt', cache_control: { type: 'ephemeral' } }] });
  assert.equal(assistant.role, 'assistant');
  assert.deepEqual(assistant.content[0], { type: 'text', text: 'Looking.' });
  assert.deepEqual(assistant.content[1], { type: 'tool_use', id: 'call_1', name: 'read', input: { path: 'a.txt' } });
  // Anthropic alternates turns, so the tool result and the next question share one user turn.
  assert.equal(r.body.messages.length, 3);
  assert.deepEqual(toolThenUser, { role: 'user', content: [
    { type: 'tool_result', tool_use_id: 'call_1', content: 'hello' },
    { type: 'text', text: 'and now?', cache_control: { type: 'ephemeral' } },
  ] });
  assert.deepEqual(r.body.tools[0], { name: 'read', description: 'Read a file', input_schema: TOOLS[0].function.parameters });
});

test('anthropic is told where the repeating part ends: after the system text, on the last block and on the user turn before it, nowhere else', () => {
  const r = wires.of('anthropic').build(ctx());
  const marked = [];
  const walk = (o, path) => {
    if (Array.isArray(o)) o.forEach((x, i) => walk(x, path + '[' + i + ']'));
    else if (o && typeof o === 'object') { if (o.cache_control) marked.push(path); for (const k of Object.keys(o)) walk(o[k], path + '.' + k); }
  };
  walk(r.body, 'body');
  // The earlier user turn is where the previous round's request put its mark: this round reads that prefix from
  // the cache however many blocks the round added (the API looks back about 20 blocks on its own).
  assert.deepEqual(marked.sort(), ['body.messages[0].content[0]', 'body.messages[2].content[1]', 'body.system[0]'], 'three marks, the API takes four');
  // A first request that ends on a tool result marks that block.
  const t = wires.of('anthropic').build(ctx({ messages: HISTORY.slice(1, 4) }));
  const last = t.body.messages[t.body.messages.length - 1];
  assert.deepEqual(last.content[last.content.length - 1].cache_control, { type: 'ephemeral' });
  // The history the caller holds is not changed by it.
  assert.equal(HISTORY[4].content, 'and now?');
  assert.ok(!JSON.stringify(HISTORY).includes('cache_control'));
});

test('ZENITH_PROMPT_CACHE=0 leaves the marks out', () => {
  process.env.ZENITH_PROMPT_CACHE = '0';
  try {
    const r = wires.of('anthropic').build(ctx());
    assert.equal(r.body.system, 'You are Zen.');
    assert.ok(!JSON.stringify(r.body).includes('cache_control'));
  } finally { delete process.env.ZENITH_PROMPT_CACHE; }
});

test('anthropic merges turns that would repeat a role', () => {
  const turns = wires.anthropicTurns([
    { role: 'user', content: 'one' },
    { role: 'tool', tool_call_id: 'a', content: 'r1' },
    { role: 'tool', tool_call_id: 'b', content: 'r2' },
  ]);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].content.length, 3);
});

test('an anthropic stream becomes text, a tool call and a finish', async () => {
  const sse = [
    ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Hel' } }],
    ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'lo' } }],
    ['content_block_start', { index: 1, content_block: { type: 'tool_use', id: 'tu_1', name: 'read' } }],
    ['content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '{"path":' } }],
    ['content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '"a.txt"}' } }],
    ['message_delta', { delta: { stop_reason: 'tool_use' } }],
    ['message_stop', {}],
  ].map(([type, body]) => 'event: ' + type + '\ndata: ' + JSON.stringify(Object.assign({ type }, body)) + '\n\n').join('');
  const out = [];
  const r = await wires.of('anthropic').read(new Response(sse), { onText: (t) => out.push(t), onThink: () => {} }, () => {}, false);
  assert.equal(r.text, 'Hello');
  assert.equal(r.finish, 'tool_calls');
  assert.deepEqual(r.calls, [{ id: 'tu_1', name: 'read', args: '{"path":"a.txt"}' }]);
  assert.deepEqual(out, ['Hel', 'lo']);
});

test('an anthropic error event fails the call', async () => {
  const sse = 'data: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n';
  await assert.rejects(
    () => wires.of('anthropic').read(new Response(sse), { onText() {}, onThink() {} }, () => {}, false),
    /Overloaded/,
  );
});

/* ---------- google ---------- */
test('gemini gets contents, a system instruction and clean tool schemas', () => {
  const r = wires.of('google').build(ctx({ model: 'gemini-2.5-pro' }));
  assert.equal(r.url, 'https://x/models/gemini-2.5-pro:streamGenerateContent?alt=sse');
  assert.equal(r.headers['x-goog-api-key'], 'k');
  assert.deepEqual(r.body.systemInstruction, { parts: [{ text: 'You are Zen.' }] });
  const [user, model, toolThenUser] = r.body.contents;
  assert.deepEqual(user, { role: 'user', parts: [{ text: 'read a.txt' }] });
  assert.equal(model.role, 'model');
  assert.deepEqual(model.parts[1], { functionCall: { name: 'read', args: { path: 'a.txt' } } });
  // Gemini alternates turns, so the tool result and the next question share one user turn.
  assert.equal(r.body.contents.length, 3);
  assert.deepEqual(toolThenUser.parts, [
    { functionResponse: { name: 'read', response: { content: 'hello' } } },
    { text: 'and now?' },
  ]);
  const schema = r.body.tools[0].functionDeclarations[0].parameters;
  assert.equal(schema.additionalProperties, undefined, 'additionalProperties is not part of the Gemini schema');
  assert.deepEqual(schema.required, ['path']);
  assert.equal(schema.properties.path.type, 'string');
});

test('a gemini stream becomes text, a tool call and a finish', async () => {
  const chunks = [
    { candidates: [{ content: { parts: [{ text: 'Hi ' }] } }] },
    { candidates: [{ content: { parts: [{ text: 'there' }] } }] },
    { candidates: [{ content: { parts: [{ functionCall: { name: 'read', args: { path: 'a.txt' } } }] }, finishReason: 'STOP' }] },
  ];
  const sse = chunks.map((c) => 'data: ' + JSON.stringify(c) + '\n\n').join('');
  const out = [];
  const r = await wires.of('google').read(new Response(sse), { onText: (t) => out.push(t), onThink: () => {} }, () => {}, false);
  assert.equal(r.text, 'Hi there');
  assert.equal(r.finish, 'stop');
  assert.deepEqual(r.calls, [{ id: 'call_0', name: 'read', args: '{"path":"a.txt"}' }]);
  assert.deepEqual(out, ['Hi ', 'there']);
});

test('a blocked gemini prompt fails with its reason', async () => {
  const sse = 'data: {"promptFeedback":{"blockReason":"SAFETY"}}\n\n';
  await assert.rejects(
    () => wires.of('google').read(new Response(sse), { onText() {}, onThink() {} }, () => {}, false),
    /blocked \(SAFETY\)/,
  );
});

/* ---------- openai stream ---------- */
test('an openai stream still parses the way it always did', async () => {
  const chunks = [
    { choices: [{ delta: { content: 'one ' } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'read', arguments: '{"path":' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"a.txt"}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ];
  const sse = chunks.map((c) => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n';
  const r = await wires.of('openai').read(new Response(sse), { onText() {}, onThink() {} }, () => {}, false);
  assert.equal(r.text, 'one ');
  assert.equal(r.finish, 'tool_calls');
  assert.deepEqual(r.calls, [{ id: 'c1', name: 'read', args: '{"path":"a.txt"}' }]);
});

test('an unknown wire name falls back to openai', () => {
  assert.equal(wires.of('nope').id, 'openai');
  assert.equal(wires.of('anthropic').id, 'anthropic');
  assert.equal(wires.of('google').id, 'google');
});

/* ---------- usage: what the provider says a request cost ---------- */
const sseOf = (chunks) => chunks.map((c) => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n';
const quiet = { onText() {}, onThink() {} };

test('openai asks for usage and reads it from the last chunk: tokens read and written, and the cache share (OpenAI and DeepSeek names)', async () => {
  const req = wires.of('openai').build(ctx());
  assert.deepEqual(req.body.stream_options, { include_usage: true });
  const open = await wires.of('openai').read(new Response(sseOf([
    { choices: [{ delta: { content: 'hi' } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
    { choices: [], usage: { prompt_tokens: 1200, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 900 } } },
  ])), quiet, () => {}, false);
  assert.deepEqual(open.usage, { in: 1200, out: 40, cached: 900 });
  assert.equal(open.text, 'hi');
  const deep = await wires.of('openai').read(new Response(sseOf([
    { choices: [{ delta: { content: 'x' } }], usage: { prompt_tokens: 500, completion_tokens: 5, prompt_cache_hit_tokens: 320, prompt_cache_miss_tokens: 180 } },
  ])), quiet, () => {}, false);
  assert.deepEqual(deep.usage, { in: 500, out: 5, cached: 320 });
});

test('a stream with no usage has none (the engine then estimates), and odd values are made safe', async () => {
  const none = await wires.of('openai').read(new Response(sseOf([{ choices: [{ delta: { content: 'x' } }] }])), quiet, () => {}, false);
  assert.equal(none.usage, undefined);
  const odd = await wires.of('openai').read(new Response(sseOf([{ choices: [{ delta: { content: 'x' } }], usage: { prompt_tokens: '12', completion_tokens: -3, prompt_tokens_details: { cached_tokens: null } } }])), quiet, () => {}, false);
  assert.deepEqual(odd.usage, { in: 12, out: 0, cached: 0 });
});

test('a provider that refuses the option is not asked with it again, but only that address', () => {
  const w = wires.of('openai');
  const body = w.build(ctx({ target: { url: 'https://picky.example/v1/chat', key: 'k' } })).body;
  assert.ok(body.stream_options);
  assert.equal(w.dropUsage(body, 'https://picky.example/v1/chat'), true);
  assert.equal(body.stream_options, undefined);
  assert.equal(w.dropUsage(body, 'https://picky.example/v1/chat'), false, 'nothing left to drop');
  assert.equal(w.build(ctx({ target: { url: 'https://picky.example/v1/chat', key: 'k' } })).body.stream_options, undefined);
  assert.ok(w.build(ctx({ target: { url: 'https://other.example/v1/chat', key: 'k' } })).body.stream_options, 'another provider is still asked');
});

test('anthropic: the prompt is what was read from the cache, what was written to it and the rest; the output comes in message_delta', async () => {
  const sse = [
    ['message_start', { message: { usage: { input_tokens: 30, cache_read_input_tokens: 700, cache_creation_input_tokens: 70, output_tokens: 1 } } }],
    ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'ok' } }],
    ['message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 25 } }],
    ['message_stop', {}],
  ].map(([type, body]) => 'event: ' + type + '\ndata: ' + JSON.stringify(Object.assign({ type }, body)) + '\n\n').join('');
  const r = await wires.of('anthropic').read(new Response(sse), quiet, () => {}, false);
  assert.deepEqual(r.usage, { in: 800, out: 25, cached: 700 });
  assert.equal(r.text, 'ok');
});

test('gemini: prompt, candidates plus thoughts, and the cached content', async () => {
  const sse = 'data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: 'hello' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 20, thoughtsTokenCount: 30, cachedContentTokenCount: 256 } }) + '\n\n';
  const r = await wires.of('google').read(new Response(sse), quiet, () => {}, false);
  assert.deepEqual(r.usage, { in: 400, out: 50, cached: 256 });
});
