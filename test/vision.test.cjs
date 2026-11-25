'use strict';
// Pictures: what is a picture, which models can see, how a message with pictures is built and shaped for each
// provider, and how the MCP bridge hands a picture to a CLI. (Preparing real image files needs Electron: harness.test.cjs.)

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const vision = require('../app/vision.cjs');
const wires = require('../app/wires.cjs');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PIC = { name: 'logo.png', mediaType: 'image/png', data: PNG.toString('base64'), width: 1, height: 1 };

test('a picture is known by its first bytes, not by its name', () => {
  assert.equal(vision.sniff(PNG), 'image/png');
  assert.equal(vision.sniff(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)])), 'image/jpeg');
  assert.equal(vision.sniff(Buffer.from('GIF89a' + '\0'.repeat(20), 'latin1')), 'image/gif');
  assert.equal(vision.sniff(Buffer.from('RIFF\0\0\0\0WEBPVP8 ' + '\0'.repeat(10), 'latin1')), 'image/webp');
  assert.equal(vision.sniff(Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="10"></svg>')), 'image/svg+xml');
  assert.equal(vision.sniff(Buffer.from('just some text, not a picture at all')), '');
  assert.equal(vision.isImageName('Logo.PNG'), true);
  assert.equal(vision.isImageName('notes.txt'), false);
});

test('which models can see: named vision models and the big families yes, surely text-only ones no, the rest maybe', () => {
  const sees = (provider, id, group) => vision.canSee({ group: group || 'api', provider, id });
  assert.equal(sees('anthropic', 'claude-sonnet-5-5'), 'yes');
  assert.equal(sees('openai', 'gpt-5.1'), 'yes');
  assert.equal(sees('google', 'gemini-3-pro'), 'yes');
  assert.equal(sees('x', 'qwen3-vl-235b'), 'yes');
  assert.equal(sees('deepseek', 'deepseek-v4.1-flash'), 'no');
  assert.equal(sees('opencode-go', 'minimax-m2'), 'no');
  assert.equal(sees('x', 'qwen3-coder'), 'no');
  assert.equal(sees('opencode-go', 'beam-free'), 'maybe');
  assert.equal(sees('claude-code', 'haiku', 'subs'), 'yes');
  assert.equal(sees('codex', 'anything', 'subs'), 'yes');
  // what a provider answered beats the guess
  vision.learn({ provider: 'opencode-go', id: 'beam-free' }, false);
  assert.equal(sees('opencode-go', 'beam-free'), 'no');
  vision.learn({ provider: 'opencode-go', id: 'beam-free' }, true);
  assert.equal(sees('opencode-go', 'beam-free'), 'yes');
});

test('what a vision model says when it will not look is a refusal, not a description (and a real description is not mistaken for one)', () => {
  for (const no of ['', '   ', "I'm sorry, but I can't help with describing that image.", 'Sorry, I cannot assist with this request.', "I can't describe this picture.",
    'I am unable to view the image you attached.', "I'm not able to see any picture here.", 'Unfortunately I cannot provide a description of this content.',
    "This image violates my guidelines, so I won't describe it.", 'No image was attached to your message.', "I don't have the ability to view images.",
    'I cannot assist with that request.', 'I apologize, but I am unable to comply.']) assert.equal(vision.refused(no), true, JSON.stringify(no));
  for (const yes of ['A red circle on a white background, centred, about a third of the frame.', 'I can see a red circle on a white background.',
    "The picture shows a sign that says \"Sorry, we're closed\" above a door.", "I don't see any text in the picture; it is a flat grey square.",
    'Cannot-miss red banner across the top, logo at left, 3 buttons below.', 'A screenshot of an error dialog: "I\'m sorry, the file can\'t be opened" with an OK button at the bottom right.'.repeat(1)]) {
    assert.equal(vision.refused(yes), false, yes);
  }
  assert.equal(vision.refused('x'.repeat(2000) + " I'm sorry"), false, 'a long text that happens to apologise is a description');
});

test('a message with pictures: parts in order, every picture named by the text before it, counted by a fixed amount', () => {
  const content = vision.compose('What is this?', [PIC, { ...PIC, name: 'b.png' }]);
  assert.deepEqual(content.map((p) => p.type), ['text', 'text', 'image_url', 'text', 'image_url']);
  assert.match(content[1].text, /\[image: logo\.png, 1×1\]/);
  assert.match(content[2].image_url.url, /^data:image\/png;base64,/);
  assert.equal(vision.imageCount(content), 2);
  assert.equal(vision.hasImages([{ role: 'user', content }]), true);
  assert.equal(vision.hasImages([{ role: 'user', content: 'text' }]), false);
  assert.equal(vision.plain(content), 'What is this?\n[image: logo.png, 1×1]\n[image: b.png, 1×1]');
  const big = vision.compose('x', [{ ...PIC, data: 'A'.repeat(500000) }]);
  assert.ok(vision.sizeOf(big) < 10000, 'a picture counts by a fixed amount, not by its bytes: ' + vision.sizeOf(big));
  const bare = vision.withoutImages(content, '[removed]');
  assert.equal(typeof bare, 'string');
  assert.match(bare, /\[image: logo\.png/);
  assert.match(bare, /\[removed\]$/);
  assert.ok(!bare.includes('base64'));
  assert.deepEqual(vision.parseUrl(content[2].image_url.url), { mediaType: 'image/png', data: PIC.data });
});

test('a picture queued by a tool is handed over once, to the agent that asked', () => {
  vision.push('m1.w2', { name: 'a.png' });
  vision.push('m1.w2', { name: 'b.png' });
  assert.deepEqual(vision.take('m1.w3'), []);
  assert.deepEqual(vision.take('m1.w2').map((p) => p.name), ['a.png', 'b.png']);
  assert.deepEqual(vision.take('m1.w2'), []);
});

test('Anthropic and Gemini get the picture as their own block, in the same turn as the tool result before it', () => {
  const content = vision.compose('Look.', [PIC]);
  const history = [
    { role: 'user', content: 'check the page' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'view_image', arguments: '{"path":"logo.png"}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'Shown: logo.png' },
    { role: 'user', content },
  ];
  const a = wires.anthropicTurns(history);
  assert.equal(a.length, 3);                                   // user, assistant, user (tool result and picture together)
  assert.deepEqual(a[2].content.map((b) => b.type), ['tool_result', 'text', 'text', 'image']);
  assert.deepEqual(a[2].content[3], { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PIC.data } });
  const g = wires.geminiContents(history);
  assert.equal(g.length, 3);
  assert.deepEqual(g[2].parts[g[2].parts.length - 1], { inlineData: { mimeType: 'image/png', data: PIC.data } });
  assert.ok(g[2].parts[0].functionResponse);
  assert.equal(g[2].content, undefined, 'Gemini turns carry "parts", not "content"');
  // an empty text part is left out (Anthropic refuses it)
  const empty = wires.anthropicTurns([{ role: 'user', content: [{ type: 'text', text: '' }, ...vision.compose('', [PIC]).slice(1)] }]);
  assert.ok(empty[0].content.every((b) => b.type !== 'text' || b.text));
  // OpenAI-style providers take the content list as it is
  const body = wires.of('openai').build({ target: { url: 'u', key: 'k' }, model: 'm', system: 's', messages: [{ role: 'user', content }], tools: null }).body;
  assert.equal(body.messages[1].content[2].type, 'image_url');
});

test('the MCP bridge hands a picture to the CLI as an image block next to the text', async () => {
  const srv = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ result: 'Shown: logo.png', images: [{ name: 'logo.png', mediaType: 'image/png', data: PIC.data }] })); });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const run = path.join(os.tmpdir(), 'zenith-bridge-test-' + process.pid + '.json');
  fs.writeFileSync(run, JSON.stringify({ url: 'http://127.0.0.1:' + srv.address().port, token: 't', agent: 'm1' }));
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'app', 'harness', 'mcp-bridge.cjs'), run], { stdio: ['pipe', 'pipe', 'inherit'] });
  try {
    const line = await new Promise((ok, no) => {
      let buf = '';
      child.stdout.on('data', (d) => { buf += d; const i = buf.indexOf('\n'); if (i >= 0) ok(buf.slice(0, i)); });
      child.on('error', no);
      setTimeout(() => no(new Error('the bridge did not answer')), 8000);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'view_image', arguments: { path: 'logo.png' } } }) + '\n');
    });
    const r = JSON.parse(line).result;
    assert.deepEqual(r.content.map((c) => c.type), ['text', 'image']);
    assert.deepEqual(r.content[1], { type: 'image', data: PIC.data, mimeType: 'image/png' });
    assert.equal(r.isError, false);
  } finally {
    child.kill();
    srv.close();
    try { fs.unlinkSync(run); } catch (e) { /* gone */ }
  }
});

test('what the provider lists about a model beats the name, and a text-only model behind a CLI is not taken for one that sees', () => {
  const sees = (provider, id, group) => vision.canSee({ group: group || 'api', provider, id });
  assert.equal(sees('oc-list', 'deepseek-v4.1-flash'), 'no', 'by its name alone: text only');
  vision.declare([{ id: 'oc-list', models: [{ id: 'deepseek-v4.1-flash', vision: true }, { id: 'plain-text', vision: false }, { id: 'unsaid' }] }]);
  assert.equal(sees('oc-list', 'deepseek-v4.1-flash'), 'yes', 'the provider lists it with image input');
  assert.equal(sees('oc-list', 'plain-text'), 'no');
  assert.equal(sees('oc-list', 'unsaid'), 'maybe');
  // what a real request showed beats what a list says
  vision.learn({ provider: 'oc-list', id: 'deepseek-v4.1-flash' }, false);
  assert.equal(sees('oc-list', 'deepseek-v4.1-flash'), 'no');
  // Antigravity carries open models that read text only
  assert.equal(sees('agy', 'gpt-oss-120b-medium', 'subs'), 'no');
  assert.equal(sees('agy', 'gemini-4-neon', 'subs'), 'yes');
  assert.equal(sees('claude-code', 'sonnet', 'subs'), 'yes');
});

test('a picture given in words never tells the model that it cannot see', () => {
  const said = vision.described('sign.png', 'a blue sign with the text ZENITH 42');
  assert.match(said, /ZENITH 42/);
  assert.doesNotMatch(said, /cannot see|can't see|no vision|text only/i);
  const lost = vision.undescribed('sign.png', 'no connected model could look at it');
  assert.match(lost, /Do not guess/);
  assert.doesNotMatch(lost, /you cannot see|you can't see/i);
});
