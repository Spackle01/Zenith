'use strict';

// MCP servers reached by URL (app/mcp-client.cjs HttpMcpClient): the current transport (POST, answered with JSON or an event stream),
// the older one (a stream that names the address to POST to), the fall back from one to the other, sessions, headers and the checks on
// the address. Real HTTP servers on localhost play the servers.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { HttpMcpClient, checkEndpoint, checkHeaders } = require('../app/mcp-client.cjs');

const TOOLS = [{ name: 'echo', description: 'Echo text back.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }, { name: 'fail', description: 'Always fails.' }];
const RESOURCES = [{ uri: 'file:///notes/a.md', name: 'a.md', description: 'Notes', mimeType: 'text/markdown' }];

// The server's answer to one JSON-RPC request (null for a notification).
function answer(m, state) {
  if (m.id === undefined) return null;
  const ok = (result) => ({ jsonrpc: '2.0', id: m.id, result });
  switch (m.method) {
    case 'initialize': return ok({ protocolVersion: '2025-06-18', capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'mock', version: '1' }, instructions: 'Use echo.' });
    case 'tools/list': return ok({ tools: TOOLS });
    case 'tools/call':
      if (m.params.name === 'fail') return { jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'the tool broke' } };
      if (m.params.name === 'slow') return null;                          // never answers
      return ok({ content: [{ type: 'text', text: 'echo: ' + ((m.params.arguments || {}).text || '') }] });
    case 'resources/list': return ok({ resources: RESOURCES });
    case 'resources/read': return ok({ contents: [{ uri: m.params.uri, mimeType: 'text/markdown', text: '# Notes\nbody of ' + m.params.uri }] });
    default: return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no such method ' + m.method } };
  }
}
const body = (req) => new Promise((resolve) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => resolve(b)); });
const listen = (srv) => new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + srv.address().port)));
const shut = (srv) => new Promise((resolve) => { srv.closeAllConnections(); srv.close(() => resolve()); });

// The current transport. mode "json": each POST answered with JSON; "sse": with an event stream that has a notification before the answer.
function streamable({ mode = 'json', session = true, need = '' } = {}) {
  const seen = { headers: [], deletes: 0, sessions: new Set(), initializes: 0 };
  let sid = 0;
  const srv = http.createServer(async (req, res) => {
    seen.headers.push(req.headers);
    if (need && req.headers.authorization !== need) { res.writeHead(401, { 'content-type': 'text/plain' }); return res.end('bad token'); }
    if (req.method === 'DELETE') { seen.deletes++; res.writeHead(200); return res.end(); }
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    const m = JSON.parse(await body(req));
    const headers = { 'content-type': mode === 'sse' ? 'text/event-stream' : 'application/json' };
    if (m.method === 'initialize') { seen.initializes++; if (session) { const id = 's' + (++sid); seen.sessions.add(id); headers['mcp-session-id'] = id; } }
    else if (session && !seen.sessions.has(req.headers['mcp-session-id'])) { res.writeHead(404); return res.end('unknown session'); }
    const a = answer(m);
    if (!a) { if (m.id === undefined) { res.writeHead(202); return res.end(); } return; }       // no answer at all: the client times out
    res.writeHead(200, headers);
    if (mode === 'sse') {
      res.write('event: message\ndata: ' + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 'working' } }) + '\n\n');
      res.write(': a comment\n');
      res.write('event: message\ndata: ' + JSON.stringify(a) + '\n\n');
      return res.end();
    }
    res.end(JSON.stringify(a));
  });
  return { srv, seen, expire: () => seen.sessions.clear() };
}

// The older transport: GET /sse opens the stream and names /messages; the answers come back on the stream.
function legacy({ endpointHost } = {}) {
  const streams = new Set();
  const srv = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/sse') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      streams.add(res);
      res.on('close', () => streams.delete(res));
      res.write('event: endpoint\ndata: ' + (endpointHost || '/messages?sessionId=1') + '\n\n');
      return;
    }
    if (req.method === 'POST' && req.url.startsWith('/messages')) {
      const m = JSON.parse(await body(req));
      res.writeHead(202); res.end('Accepted');
      const a = answer(m);
      if (a) for (const s of streams) s.write('event: message\ndata: ' + JSON.stringify(a) + '\n\n');
      return;
    }
    res.writeHead(405); res.end();       // POST to /sse: this server does not know the current transport
  });
  return { srv, streams };
}

test('the address: https, or http for this computer; no user name in it', () => {
  assert.equal(checkEndpoint('https://mcp.example.com/mcp'), 'https://mcp.example.com/mcp');
  assert.equal(checkEndpoint('http://localhost:3000/mcp'), 'http://localhost:3000/mcp');
  assert.equal(checkEndpoint('http://127.0.0.1:9/x#frag'), 'http://127.0.0.1:9/x');
  assert.equal(checkEndpoint('http://[::1]:9/x'), 'http://[::1]:9/x');
  assert.throws(() => checkEndpoint('http://mcp.example.com/mcp'), /https/);
  assert.throws(() => checkEndpoint('ftp://x.example.com'), /https/);
  assert.throws(() => checkEndpoint('https://user:pw@mcp.example.com/'), /user name or password/);
  assert.throws(() => checkEndpoint('not a url'), /not a valid URL/);
  assert.throws(() => checkEndpoint('https://x.example.com/' + 'a'.repeat(2100)), /too long/);
  assert.throws(() => checkEndpoint('http://127.0.0.1.evil.example/mcp'), /https/, 'a host that only starts like the loopback address');
});

test('headers: token names, one-line values, at most 20', () => {
  assert.deepEqual(checkHeaders({ Authorization: 'Bearer abc', 'X-Api-Key': 'k' }), { Authorization: 'Bearer abc', 'X-Api-Key': 'k' });
  assert.deepEqual(checkHeaders(undefined), {});
  assert.throws(() => checkHeaders({ 'Bad Name': 'x' }), /headers/);
  assert.throws(() => checkHeaders({ A: 'line\r\nInjected: yes' }), /headers/);
  assert.throws(() => checkHeaders({ A: 5 }), /headers/);
  assert.throws(() => checkHeaders(Object.fromEntries(Array.from({ length: 21 }, (_, i) => ['H' + i, 'v']))), /At most 20/);
});

test('a server that answers with JSON: handshake, tools, a call, a failing call, instructions', async () => {
  const s = streamable({ mode: 'json' });
  const base = await listen(s.srv);
  const c = new HttpMcpClient({ name: 'mock', url: base + '/mcp', headers: { Authorization: 'Bearer t' } });
  try {
    await c.start();
    assert.equal(c.serverInfo.name, 'mock');
    assert.equal(c.instructions, 'Use echo.');
    assert.deepEqual((await c.listTools()).map((t) => t.name), ['echo', 'fail']);
    const r = await c.callTool('echo', { text: 'hi' });
    assert.equal(r.content[0].text, 'echo: hi');
    await assert.rejects(c.callTool('fail', {}), /the tool broke/);
    await assert.rejects(c.request('nothing/here'), /no such method/);
    // every request carried the headers of the user, the protocol and the session
    const last = s.seen.headers[s.seen.headers.length - 1];
    assert.equal(last.authorization, 'Bearer t');
    assert.match(last.accept, /text\/event-stream/);
    assert.equal(last['mcp-protocol-version'], '2025-06-18');
    assert.ok(last['mcp-session-id']);
  } finally { c.close(); await shut(s.srv); }
});

test('a server that answers with an event stream: the answer is found among other events', async () => {
  const s = streamable({ mode: 'sse' });
  const base = await listen(s.srv);
  const c = new HttpMcpClient({ name: 'mock', url: base + '/mcp' });
  try {
    await c.start();
    assert.deepEqual((await c.listTools()).map((t) => t.name), ['echo', 'fail']);
    assert.equal((await c.callTool('echo', { text: 'streamed' })).content[0].text, 'echo: streamed');
  } finally { c.close(); await shut(s.srv); }
});

test('a server without sessions works too', async () => {
  const s = streamable({ session: false });
  const base = await listen(s.srv);
  const c = new HttpMcpClient({ name: 'mock', url: base + '/mcp' });
  try {
    await c.start();
    assert.equal((await c.listTools()).length, 2);
    assert.equal(s.seen.headers.some((h) => h['mcp-session-id']), false);
  } finally { c.close(); await shut(s.srv); }
});

test('a session that the server forgot is started again, once, and the request is repeated', async () => {
  const s = streamable({ mode: 'json' });
  const base = await listen(s.srv);
  const c = new HttpMcpClient({ name: 'mock', url: base + '/mcp' });
  try {
    await c.start();
    assert.equal(s.seen.initializes, 1);
    s.expire();                                         // the server restarts
    assert.equal((await c.callTool('echo', { text: 'again' })).content[0].text, 'echo: again');
    assert.equal(s.seen.initializes, 2);
  } finally { c.close(); await shut(s.srv); }
});

test('closing tells the server the session is over', async () => {
  const s = streamable({ mode: 'json' });
  const base = await listen(s.srv);
  const c = new HttpMcpClient({ name: 'mock', url: base + '/mcp' });
  await c.start();
  c.close();
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(s.seen.deletes, 1);
  await assert.rejects(c.request('tools/list'), /not running|closed/);
  await shut(s.srv);
});

test('the older transport: the stream names the address, answers come back on the stream', async () => {
  const s = legacy();
  const base = await listen(s.srv);
  const c = new HttpMcpClient({ name: 'old', url: base + '/sse' });
  try {
    await c.start();
    assert.equal(c.legacy, true);
    assert.equal(c.serverInfo.name, 'mock');
    assert.deepEqual((await c.listTools()).map((t) => t.name), ['echo', 'fail']);
    assert.equal((await c.callTool('echo', { text: 'old' })).content[0].text, 'echo: old');
    await assert.rejects(c.callTool('fail', {}), /the tool broke/);
    // two questions at once are told apart by their ids
    const [a, b] = await Promise.all([c.callTool('echo', { text: 'one' }), c.callTool('echo', { text: 'two' })]);
    assert.deepEqual([a.content[0].text, b.content[0].text], ['echo: one', 'echo: two']);
  } finally { c.close(); await shut(s.srv); }
});

test('the older transport: an address on another host is refused', async () => {
  const s = legacy({ endpointHost: 'http://169.254.169.254/latest' });
  const base = await listen(s.srv);
  const c = new HttpMcpClient({ name: 'old', url: base + '/sse' });
  try { await assert.rejects(c.start(), /another host/); } finally { c.close(); await shut(s.srv); }
});

test('a rejected sign-in is reported with what the server said', async () => {
  const s = streamable({ need: 'Bearer right' });
  const base = await listen(s.srv);
  const c = new HttpMcpClient({ name: 'locked', url: base + '/mcp', headers: { Authorization: 'Bearer wrong' } });
  try { await assert.rejects(c.start(), /locked.*HTTP 401: bad token/); } finally { c.close(); await shut(s.srv); }
  const s2 = streamable({ need: 'Bearer right' });
  const base2 = await listen(s2.srv);
  const ok = new HttpMcpClient({ name: 'locked', url: base2 + '/mcp', headers: { Authorization: 'Bearer right' } });
  try { await ok.start(); assert.equal((await ok.listTools()).length, 2); } finally { ok.close(); await shut(s2.srv); }
});

test('a server that does not answer is given up on', async () => {
  const s = streamable({ mode: 'json' });
  const base = await listen(s.srv);
  const c = new HttpMcpClient({ name: 'mock', url: base + '/mcp' });
  try {
    await c.start();
    const t0 = Date.now();
    await assert.rejects(c.request('tools/call', { name: 'slow', arguments: {} }, 1200), /timed out/);
    assert.ok(Date.now() - t0 < 4000);
  } finally { c.close(); await shut(s.srv); }
});

test('nothing is listening: the error names the server', async () => {
  const srv = http.createServer(); const base = await listen(srv); await shut(srv);
  const c = new HttpMcpClient({ name: 'gone', url: base + '/mcp' });
  await assert.rejects(c.start(2000), /gone.*could not be reached/);
});

test('resources: list, read, and the text of a binary one is not carried', async () => {
  const s = streamable({ mode: 'json' });
  const base = await listen(s.srv);
  const c = new HttpMcpClient({ name: 'mock', url: base + '/mcp' });
  try {
    await c.start();
    assert.ok(c.capabilities.resources);
    const list = await c.listResources();
    assert.deepEqual(list, [{ uri: 'file:///notes/a.md', name: 'a.md', description: 'Notes', mimeType: 'text/markdown' }]);
    const read = await c.readResource('file:///notes/a.md');
    assert.equal(read[0].text, '# Notes\nbody of file:///notes/a.md');
    c.request = async () => ({ contents: [{ uri: 'x://b', blob: 'AAAAAAAA' }] });
    assert.match((await c.readResource('x://b'))[0].text, /binary content, 6 bytes/);
  } finally { c.close(); await shut(s.srv); }
});

test('a client given a bad address or bad headers does not start at all', () => {
  assert.throws(() => new HttpMcpClient({ name: 'x', url: 'http://example.com/mcp' }), /https/);
  assert.throws(() => new HttpMcpClient({ name: 'x', url: 'https://example.com/mcp', headers: { 'a b': 'c' } }), /headers/);
});

test('the manager starts a remote server from a record, offers its tools and resources as meta tools, and stops it', async () => {
  const { createMcpManager } = require('../app/mcp.cjs');
  const s = streamable({ mode: 'json', need: 'Bearer x' });
  const base = await listen(s.srv);
  const m = createMcpManager({});
  try {
    await m.activate({ id: 'docs', name: 'Docs', mcp: { url: base + '/mcp', headers: { Authorization: 'Bearer x' } } });
    assert.deepEqual(m.defs().map((d) => d.name), ['mcp_docs', 'mcp_docs_tools', 'mcp_docs_resources']);
    assert.deepEqual(m.defs({ plan: true }), [], 'a plan stays read-only');
    assert.match(m.instructions(), /MCP server: Docs\nUse echo\./);
    assert.match(await m.call('mcp_docs_tools', { query: 'echo' }), /- echo — Echo text back\./);
    assert.equal(await m.call('mcp_docs', { tool: 'echo', arguments: { text: 'via manager' } }), 'echo: via manager');
    assert.deepEqual(await m.call('mcp_docs', { tool: 'fail', arguments: {} }), { error: 'the tool broke' });
    const listed = await m.call('mcp_docs_resources', {});
    assert.match(listed, /- file:\/\/\/notes\/a\.md · a\.md — Notes \[text\/markdown\]/);
    assert.match(await m.call('mcp_docs_resources', { query: 'nothing like this' }), /^No resource matches "nothing like this"\./);
    assert.match(await m.call('mcp_docs_resources', { uri: 'file:///notes/a.md' }), /^# Notes\nbody of file:\/\/\/notes\/a\.md$/);
    assert.equal(await m.deactivate('docs'), true);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(s.seen.deletes, 1);
  } finally { await m.dispose(); await shut(s.srv); }
});

test('a remote server that refuses the sign-in does not start, and says why', async () => {
  const { createMcpManager } = require('../app/mcp.cjs');
  const s = streamable({ need: 'Bearer right' });
  const base = await listen(s.srv);
  const m = createMcpManager({});
  try {
    await assert.rejects(m.activate({ id: 'locked', name: 'Locked', mcp: { url: base + '/mcp', headers: { Authorization: 'Bearer wrong' } } }), /Locked.*HTTP 401/);
    assert.equal(m.has('locked'), false);
    await assert.rejects(m.activate({ id: 'plain', name: 'Plain', mcp: { url: 'http://example.com/mcp' } }), /https/);
  } finally { await m.dispose(); await shut(s.srv); }
});
