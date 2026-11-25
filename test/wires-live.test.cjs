'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends
// The whole engine through the Anthropic and Gemini wires: a local server speaks each
// protocol, the agent asks for a tool, the tool runs, and the second round answers.
// This is what proves a Claude or Gemini key can actually drive Zenith end to end.

const { app } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-wires-'));
app.setPath('userData', path.join(tmp, 'userData'));
app.setPath('sessionData', path.join(tmp, 'session'));

let passed = 0, failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed++; console.log('  ok    ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? '\n        ' + detail : '')); }
};

const sseFrame = (obj, event) => (event ? 'event: ' + event + '\n' : '') + 'data: ' + JSON.stringify(obj) + '\n\n';

function serve(handler) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      let parsed = null;
      try { parsed = JSON.parse(body || '{}'); } catch (e) {}
      seen.push({ url: req.url, headers: req.headers, body: parsed });
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      handler(seen.length, res, seen[seen.length - 1]);
    });
  });
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => resolve({ srv, seen, base: 'http://127.0.0.1:' + srv.address().port }));
  });
}

app.whenReady().then(async () => {
  const engine = require('../app/engine.cjs');
  const providers = require('../app/providers.cjs');
  const TOOLS = [{
    name: 'read',
    description: 'Read a file',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'A path' } }, required: ['path'], additionalProperties: false },
  }];

  /* ---------- Anthropic ---------- */
  console.log('\nA. an Anthropic round trip with a tool call');
  const anth = await serve((n, res) => {
    if (n === 1) {
      res.write(sseFrame({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'tu_1', name: 'read' } }, 'content_block_start'));
      res.write(sseFrame({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"path":"a.txt"}' } }, 'content_block_delta'));
      res.write(sseFrame({ type: 'message_delta', delta: { stop_reason: 'tool_use' } }, 'message_delta'));
      res.write(sseFrame({ type: 'message_stop' }, 'message_stop'));
    } else {
      res.write(sseFrame({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, 'content_block_start'));
      res.write(sseFrame({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'a.txt says ' } }, 'content_block_delta'));
      res.write(sseFrame({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hello.' } }, 'content_block_delta'));
      res.write(sseFrame({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }, 'message_delta'));
      res.write(sseFrame({ type: 'message_stop' }, 'message_stop'));
    }
    res.end();
  });
  providers.chatTarget = () => ({ api: 'anthropic', base: anth.base, url: anth.base + '/v1/messages', key: 'test-key' });
  const anthCalls = [], anthSaid = [];
  const anthOut = await engine.turn({
    model: { group: 'api', provider: 'anthropic', id: 'claude-test', name: 'Claude' },
    sys: 'You are Zen.',
    messages: [{ role: 'user', content: 'what is in a.txt?' }],
    tools: TOOLS, effort: 'high',
    callTool: async (name, args) => { anthCalls.push([name, args]); return 'hello'; },
    onText: (t) => anthSaid.push(t), onThink: () => {},
    signal: new AbortController().signal,
  });
  const a1 = anth.seen[0] || {}, a2 = anth.seen[1] || {};
  check('the request goes to /v1/messages with the Anthropic headers and a stream body',
    Boolean(anth.seen[0]) && a1.url === '/v1/messages' && a1.headers['x-api-key'] === 'test-key' &&
    a1.headers['anthropic-version'] === '2023-06-01' && a1.body.stream === true && Array.isArray(a1.body.system) && a1.body.system[0].text === 'You are Zen.' && a1.body.system[0].cache_control && a1.body.system[0].cache_control.type === 'ephemeral',
    JSON.stringify({ url: a1.url, headers: a1.headers, body: a1.body && Object.keys(a1.body) }));
  check('the tools travel as input_schema', a1.body && a1.body.tools && a1.body.tools[0].name === 'read' &&
    a1.body.tools[0].input_schema.type === 'object', JSON.stringify(a1.body && a1.body.tools));
  check('the tool call is executed and the answer comes back',
    anthCalls.length === 1 && anthCalls[0][0] === 'read' && anthCalls[0][1].path === 'a.txt' &&
    /a\.txt says hello\./.test(anthOut) && anthSaid.join('') === 'a.txt says hello.',
    JSON.stringify({ calls: anthCalls, out: anthOut, said: anthSaid.join('') }));
  const second = a2.body && a2.body.messages || [];
  const lastTurn = second[second.length - 1] || {};
  const toolBlock = (lastTurn.content || []).find((b) => b.type === 'tool_result');
  check('the second round carries the assistant tool_use and its result',
    second.some((m) => m.role === 'assistant' && (m.content || []).some((b) => b.type === 'tool_use' && b.id === 'tu_1')) &&
    Boolean(toolBlock) && toolBlock.tool_use_id === 'tu_1' && toolBlock.content === 'hello',
    JSON.stringify(second).slice(0, 600));

  /* ---------- Gemini ---------- */
  console.log('\nB. a Gemini round trip with a tool call');
  const gem = await serve((n, res) => {
    if (n === 1) {
      res.write(sseFrame({ candidates: [{ content: { parts: [{ functionCall: { name: 'read', args: { path: 'a.txt' } } }] }, finishReason: 'STOP' }] }));
    } else {
      res.write(sseFrame({ candidates: [{ content: { parts: [{ text: 'a.txt says hello.' }] }, finishReason: 'STOP' }] }));
    }
    res.end();
  });
  providers.chatTarget = () => ({ api: 'google', base: gem.base, url: gem.base, key: 'gem-key' });
  const gemCalls = [], gemSaid = [];
  const gemOut = await engine.turn({
    model: { group: 'api', provider: 'google', id: 'gemini-2.5-pro', name: 'Gemini' },
    sys: 'You are Zen.',
    messages: [{ role: 'user', content: 'what is in a.txt?' }],
    tools: TOOLS,
    callTool: async (name, args) => { gemCalls.push([name, args]); return 'hello'; },
    onText: (t) => gemSaid.push(t), onThink: () => {},
    signal: new AbortController().signal,
  });
  const g1 = gem.seen[0] || {}, g2 = gem.seen[1] || {};
  check('the request goes to the streaming model endpoint with the Gemini key',
    Boolean(gem.seen[0]) && g1.url === '/models/gemini-2.5-pro:streamGenerateContent?alt=sse' &&
    g1.headers['x-goog-api-key'] === 'gem-key' &&
    g1.body.systemInstruction.parts[0].text === 'You are Zen.' &&
    g1.body.contents[0].role === 'user',
    JSON.stringify({ url: g1.url, headers: g1.headers, body: g1.body && Object.keys(g1.body) }));
  check('the tool schema is a Gemini declaration without additionalProperties',
    g1.body.tools && g1.body.tools[0].functionDeclarations[0].name === 'read' &&
    g1.body.tools[0].functionDeclarations[0].parameters.additionalProperties === undefined,
    JSON.stringify(g1.body.tools));
  check('the tool call is executed and the answer comes back',
    gemCalls.length === 1 && gemCalls[0][1].path === 'a.txt' && /a\.txt says hello\./.test(gemOut) &&
    gemSaid.join('') === 'a.txt says hello.',
    JSON.stringify({ calls: gemCalls, out: gemOut }));
  const gemTurns = g2.body && g2.body.contents || [];
  const responsePart = gemTurns.slice().reverse().map((m) => (m.parts || []).find((p) => p.functionResponse)).find(Boolean);
  check('the second round carries the model call and the function response by name',
    gemTurns.some((m) => m.role === 'model' && (m.parts || []).some((p) => p.functionCall && p.functionCall.name === 'read')) &&
    Boolean(responsePart) && responsePart.functionResponse.name === 'read' && responsePart.functionResponse.response.content === 'hello',
    JSON.stringify(gemTurns).slice(0, 600));

  /* ---------- OpenAI is unchanged ---------- */
  console.log('\nC. the OpenAI wire still works through the same engine');
  const oai = await serve((n, res) => {
    if (n === 1) {
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'read', arguments: '{"path":"a.txt"}' } }] }, finish_reason: 'tool_calls' }] }) + '\n\n');
    } else {
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'a.txt says hello.' } }] }) + '\n\n');
      res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\n');
    }
    res.write('data: [DONE]\n\n');
    res.end();
  });
  providers.chatTarget = () => ({ api: 'openai', base: oai.base, url: oai.base + '/chat/completions', key: 'oai-key' });
  const oaiCalls = [];
  const oaiOut = await engine.turn({
    model: { group: 'api', provider: 'openai', id: 'gpt-test', name: 'GPT' },
    sys: 'You are Zen.', messages: [{ role: 'user', content: 'what is in a.txt?' }],
    tools: TOOLS,
    callTool: async (name, args) => { oaiCalls.push([name, args]); return 'hello'; },
    onText: () => {}, onThink: () => {}, signal: new AbortController().signal,
  });
  check('the OpenAI body carries messages and tools the way it always did',
    oai.seen[0].url === '/chat/completions' && oai.seen[0].headers.authorization === 'Bearer oai-key' &&
    oai.seen[0].body.messages[0].role === 'system' && Array.isArray(oai.seen[0].body.tools) &&
    oaiCalls.length === 1 && /hello\./.test(oaiOut),
    JSON.stringify({ url: oai.seen[0].url, out: oaiOut, calls: oaiCalls }));

  for (const s of [anth.srv, gem.srv, oai.srv]) s.close();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  require('./tmpclean.cjs').cleanNow();           // the temp folders of this run (Electron's app.exit skips the exit event)
  app.exit(failed ? 1 : 0);
}).catch((e) => { console.error(e); app.exit(2); });
