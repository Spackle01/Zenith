'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// Sign-in for MCP servers on the network (app/mcp-oauth.cjs): the whole flow against a mock server that is both the MCP server and its
// authorization server, with a fake browser that follows the redirects. The mock checks what a real one checks: the PKCE verifier against the
// challenge that was sent, the registered redirect address, the resource, the state.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { HttpMcpClient } = require('../app/mcp-client.cjs');
const oauth = require('../app/mcp-oauth.cjs');

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const body = (req) => new Promise((resolve) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => resolve(b)); });
const listen = (srv) => new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + srv.address().port)));
const shut = (srv) => new Promise((resolve) => { srv.closeAllConnections(); srv.close(() => resolve()); });

// The server. opts: expiresIn (seconds), wellKnown (false: nothing is published), deny, resourceServers (what the protected-resource metadata names).
function mock(opts = {}) {
  const s = { tokens: new Map(), refresh: new Set(), codes: new Map(), clients: new Map(), registrations: 0, authorizes: [], grants: [], pkceOk: 0, pkceBad: 0, mcpCalls: 0, challenges: [], seq: 0, base: '' };
  const json = (res, code, obj, extra) => { res.writeHead(code, { 'content-type': 'application/json', ...(extra || {}) }); res.end(JSON.stringify(obj)); };
  const issue = (resource, withRefresh = true) => {
    const access = 'at-' + (++s.seq), refresh = 'rt-' + s.seq;
    s.tokens.set(access, { exp: Date.now() + (opts.expiresIn || 3600) * 1000, resource });
    if (withRefresh) s.refresh.add(refresh);
    return { access_token: access, token_type: 'Bearer', expires_in: opts.expiresIn || 3600, refresh_token: withRefresh ? refresh : undefined };
  };
  s.issue = issue;
  s.srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, s.base);
    const wk = opts.wellKnown !== false;
    if (u.pathname === '/mcp' && req.method === 'POST') {
      const auth = String(req.headers.authorization || '');
      const t = s.tokens.get(auth.replace(/^Bearer /, ''));
      if (!t || t.exp < Date.now()) {
        s.challenges.push(auth ? 'invalid' : 'none');
        return json(res, 401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer resource_metadata="' + s.base + '/.well-known/oauth-protected-resource", scope="read"' + (auth ? ', error="invalid_token"' : '') });
      }
      s.mcpCalls++;
      const m = JSON.parse(await body(req));
      if (m.id === undefined) { res.writeHead(202); return res.end(); }
      const ok = (result) => json(res, 200, { jsonrpc: '2.0', id: m.id, result });
      if (m.method === 'initialize') return ok({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'locked', version: '1' } });
      if (m.method === 'tools/list') return ok({ tools: [{ name: 'echo', description: 'Echo.' }] });
      return ok({ content: [{ type: 'text', text: 'echo' }] });
    }
    if (u.pathname.startsWith('/.well-known/') && !wk) { res.writeHead(404); return res.end(); }
    if (u.pathname === '/.well-known/oauth-protected-resource') return json(res, 200, { resource: s.base + '/mcp', authorization_servers: opts.resourceServers || [s.base], scopes_supported: ['read'] });
    if (u.pathname === '/.well-known/oauth-authorization-server') return json(res, 200, { issuer: s.base, authorization_endpoint: s.base + '/authorize', token_endpoint: s.base + '/token', registration_endpoint: s.base + '/register', code_challenge_methods_supported: ['S256'] });
    if (u.pathname === '/register' && req.method === 'POST') {
      const j = JSON.parse(await body(req));
      s.registrations++;
      const id = 'client-' + s.registrations;
      s.clients.set(id, j);
      return json(res, 201, { client_id: id, redirect_uris: j.redirect_uris });
    }
    if (u.pathname === '/authorize') {
      const q = u.searchParams;
      const client = s.clients.get(q.get('client_id'));
      s.authorizes.push(Object.fromEntries(q));
      if (!client || !client.redirect_uris.includes(q.get('redirect_uri')) || q.get('response_type') !== 'code' || q.get('code_challenge_method') !== 'S256') { res.writeHead(400); return res.end('bad request'); }
      const back = new URL(q.get('redirect_uri'));
      if (opts.deny) back.searchParams.set('error', 'access_denied'); else { const code = 'code-' + (++s.seq); s.codes.set(code, { challenge: q.get('code_challenge'), redirect: q.get('redirect_uri'), client: q.get('client_id'), resource: q.get('resource') }); back.searchParams.set('code', code); }
      back.searchParams.set('state', q.get('state'));
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }
    if (u.pathname === '/token' && req.method === 'POST') {
      const f = new URLSearchParams(await body(req));
      s.grants.push(f.get('grant_type'));
      if (f.get('grant_type') === 'authorization_code') {
        const c = s.codes.get(f.get('code'));
        if (!c || c.redirect !== f.get('redirect_uri') || c.client !== f.get('client_id')) return json(res, 400, { error: 'invalid_grant' });
        s.codes.delete(f.get('code'));
        if (b64url(crypto.createHash('sha256').update(String(f.get('code_verifier'))).digest()) !== c.challenge) { s.pkceBad++; return json(res, 400, { error: 'invalid_grant', error_description: 'PKCE verification failed' }); }
        s.pkceOk++;
        if (f.get('resource') !== c.resource) return json(res, 400, { error: 'invalid_target' });
        return json(res, 200, issue(c.resource));
      }
      if (f.get('grant_type') === 'refresh_token') {
        const rt = f.get('refresh_token');
        if (!s.refresh.has(rt)) return json(res, 400, { error: 'invalid_grant', error_description: 'refresh token revoked' });
        s.refresh.delete(rt);                                  // rotated: the old one is good once
        return json(res, 200, issue(f.get('resource')));
      }
      return json(res, 400, { error: 'unsupported_grant_type' });
    }
    res.writeHead(404); res.end();
  });
  return s;
}

// The user's browser: opens the address, follows the redirect to the loopback address of the app.
const browser = (calls, extra) => async (url) => {
  calls.push(url);
  if (extra) await extra(url);
  const r = await fetch(url, { redirect: 'manual' });
  const loc = r.headers.get('location');
  if (loc) await fetch(loc);
};
const memoryStore = () => { const m = new Map(); return { get: (k) => m.get(k) || null, set: (k, v) => { m.set(k, v); }, delete: (k) => { m.delete(k); }, m }; };
const setup = async (opts, o = {}) => {
  const s = mock(opts);
  s.base = await listen(s.srv);
  const store = o.store || memoryStore();
  const calls = [];
  const auth = oauth.createOAuth({ key: 'locked', url: s.base + '/mcp', store, fetch: globalThis.fetch, openBrowser: o.openBrowser || browser(calls), interactive: o.interactive !== false, timeoutMs: o.timeoutMs });
  const client = new HttpMcpClient({ name: 'locked', url: s.base + '/mcp', oauth: o.noOauth ? null : auth, headers: o.headers });
  return { s, store, calls, auth, client, done: async () => { client.close(); await shut(s.srv); } };
};

test('the challenge header is read', () => {
  assert.deepEqual(oauth.parseChallenge('Bearer resource_metadata="https://x.example/.well-known/oauth-protected-resource", scope="a b", error="invalid_token"'), { resource_metadata: 'https://x.example/.well-known/oauth-protected-resource', scope: 'a b', error: 'invalid_token' });
  assert.deepEqual(oauth.parseChallenge('Basic realm="x"'), {});
  assert.deepEqual(oauth.parseChallenge(null), {});
  assert.equal(oauth.canonical('https://x.example/mcp/#frag'), 'https://x.example/mcp');
  assert.equal(oauth.canonical('https://x.example/'), 'https://x.example');
});

test('PKCE: the challenge is the S256 of a long random verifier, different every time', () => {
  const a = oauth.pkce(), b = oauth.pkce();
  assert.equal(a.challenge, b64url(crypto.createHash('sha256').update(a.verifier).digest()));
  assert.ok(a.verifier.length >= 43 && /^[A-Za-z0-9_-]+$/.test(a.verifier));
  assert.notEqual(a.verifier, b.verifier);
});

test('the whole sign-in: discovery, registration, browser, code, tokens, and the server then answers', async () => {
  const t = await setup();
  try {
    await t.client.start();
    assert.equal(t.client.serverInfo.name, 'locked');
    assert.deepEqual((await t.client.listTools()).map((x) => x.name), ['echo']);
    assert.equal(t.calls.length, 1, 'the browser opened once');
    assert.equal(t.s.registrations, 1);
    const reg = t.s.clients.get('client-1');
    assert.equal(reg.token_endpoint_auth_method, 'none');
    assert.match(reg.redirect_uris[0], /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    const a = t.s.authorizes[0];
    assert.equal(a.response_type, 'code');
    assert.equal(a.code_challenge_method, 'S256');
    assert.equal(a.resource, t.s.base + '/mcp', 'the token is asked for this very server');
    assert.equal(a.scope, 'read');
    assert.ok(a.state && a.state.length >= 16);
    assert.equal(a.redirect_uri, reg.redirect_uris[0]);
    assert.equal(t.s.pkceOk, 1, 'the server checked the verifier against the challenge it was sent');
    assert.equal(t.s.pkceBad, 0);
    const rec = t.store.get('locked');
    assert.ok(rec.access && rec.refresh && rec.expiresAt > Date.now() && rec.clientId === 'client-1' && rec.tokenEndpoint === t.s.base + '/token');
    assert.equal(t.s.challenges[0], 'none', 'the first request had no token and was refused, which started the sign-in');
    assert.ok(t.s.mcpCalls >= 3);
  } finally { await t.done(); }
});

test('a later start uses what is stored: no browser, no new registration', async () => {
  const first = await setup();
  try {
    await first.client.start();
    const second = new HttpMcpClient({ name: 'locked', url: first.s.base + '/mcp', oauth: oauth.createOAuth({ key: 'locked', url: first.s.base + '/mcp', store: first.store, fetch: globalThis.fetch, openBrowser: async () => { throw new Error('the browser must not open'); }, interactive: false }) });
    await second.start();
    assert.equal((await second.listTools()).length, 1);
    assert.equal(first.s.registrations, 1);
    assert.equal(first.s.grants.length, 1);
    second.close();
  } finally { await first.done(); }
});

test('a token that has run out is renewed with the refresh token, which the server rotates; the browser stays closed', async () => {
  const t = await setup({ expiresIn: 1 });
  try {
    await t.client.start();
    const old = t.store.get('locked');
    await new Promise((r) => setTimeout(r, 1200));
    assert.equal((await t.client.listTools()).length, 1);
    const now = t.store.get('locked');
    assert.notEqual(now.access, old.access);
    assert.notEqual(now.refresh, old.refresh, 'the new refresh token replaced the old one');
    assert.ok(t.s.grants.includes('refresh_token'));
    assert.equal(t.calls.length, 1);
  } finally { await t.done(); }
});

test('a token the server revoked is answered with 401 and renewed once, and the request goes through', async () => {
  const t = await setup();
  try {
    await t.client.start();
    t.s.tokens.clear();                                      // revoked on the server
    assert.equal((await t.client.listTools()).length, 1);
    assert.deepEqual(t.s.grants, ['authorization_code', 'refresh_token']);
    assert.equal(t.calls.length, 1);
  } finally { await t.done(); }
});

test('when the refresh token is no good either: the browser opens again, or, if not allowed, the error says what to do', async () => {
  const t = await setup();
  try {
    await t.client.start();
    t.s.tokens.clear(); t.s.refresh.clear();
    assert.equal((await t.client.listTools()).length, 1, 'signed in again');
    assert.equal(t.calls.length, 2);
    assert.equal(t.s.registrations, 2);
  } finally { await t.done(); }
  const quiet = await setup({}, { interactive: false });
  try {
    await assert.rejects(quiet.client.start(), /needs you to sign in again.*Switch it off and on/);
    assert.equal(quiet.calls.length, 0, 'never opened the browser');
    assert.equal(quiet.s.registrations, 0);
  } finally { await quiet.done(); }
});

test('a refusal in the browser ends the sign-in with the reason', async () => {
  const t = await setup({ deny: true });
  try {
    await assert.rejects(t.client.start(), /sign-in was refused: access_denied/);
    assert.equal(t.store.get('locked'), null);
  } finally { await t.done(); }
});

test('an answer that carries another state is not the answer: the real one still counts', async () => {
  const calls = [];
  let forged = 0;
  const t = await setup({}, {
    openBrowser: browser(calls, async (url) => {
      const a = new URL(url);
      const cb = new URL(a.searchParams.get('redirect_uri'));
      cb.searchParams.set('code', 'stolen'); cb.searchParams.set('state', 'not-the-state');
      const r = await fetch(cb);
      forged = r.status;
      const plain = new URL(a.searchParams.get('redirect_uri'));
      assert.equal((await fetch(plain)).status, 400, 'a request with no state is refused too');
    }),
  });
  try {
    await t.client.start();
    assert.equal(forged, 400);
    assert.equal(t.s.pkceOk, 1);
  } finally { await t.done(); }
});

test('the browser is not waited for for ever, and one that cannot be opened ends it at once', async () => {
  const slow = await setup({}, { openBrowser: async () => {}, timeoutMs: 400 });
  try { await assert.rejects(slow.client.start(), /not finished in time/); } finally { await slow.done(); }
  const t0 = Date.now();
  const broken = await setup({}, { openBrowser: async () => { throw new Error('no browser here'); } });
  try { await assert.rejects(broken.client.start(), /no browser here/); assert.ok(Date.now() - t0 < 3000); } finally { await broken.done(); }
});

test('a server that publishes no metadata gets the default paths', async () => {
  const t = await setup({ wellKnown: false });
  try {
    await t.client.start();
    assert.equal((await t.client.listTools()).length, 1);
    assert.equal(t.s.registrations, 1);
  } finally { await t.done(); }
});

test('addresses the server names have to be https (or on this computer): nothing is registered, no browser opens', async () => {
  const t = await setup({ resourceServers: ['http://evil.example'] });
  try {
    await assert.rejects(t.client.start(), /https/);
    assert.equal(t.calls.length, 0);
    assert.equal(t.s.registrations, 0);
  } finally { await t.done(); }
});

test('a header the user gave is used as it is: no sign-in is tried', async () => {
  const t = await setup({}, { headers: { Authorization: 'Bearer from-the-user' } });
  try {
    await assert.rejects(t.client.start(), /HTTP 401/);
    assert.equal(t.calls.length, 0);
    assert.equal(t.s.registrations, 0);
  } finally { await t.done(); }
  const none = await setup({}, { noOauth: true });
  try { await assert.rejects(none.client.start(), /HTTP 401/); } finally { await none.done(); }
});

test('two requests that both need a sign-in share one (one browser)', async () => {
  const t = await setup();
  try {
    const [a, b] = await Promise.all([t.auth.signIn(null), t.auth.signIn(null)]);
    assert.equal(a, b);
    assert.equal(t.calls.length, 1);
    assert.equal(t.s.registrations, 1);
  } finally { await t.done(); }
});

test('the token store keeps what it is given encrypted on disk, finds it again, and forgets it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-oauth-'));
  const file = path.join(dir, 'mcp-auth.json');
  const encrypt = (text) => Buffer.from(text.split('').reverse().join(''));         // a stand-in for the key store
  const decrypt = (buf) => buf.toString().split('').reverse().join('');
  const a = oauth.createTokenStore({ file, encrypt, decrypt });
  a.set('one', { access: 'SECRET-ACCESS-TOKEN', refresh: 'SECRET-REFRESH' });
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(!raw.includes('SECRET-ACCESS-TOKEN') && !raw.includes('SECRET-REFRESH'), 'no token in the clear');
  const b = oauth.createTokenStore({ file, encrypt, decrypt });
  assert.equal(b.get('one').access, 'SECRET-ACCESS-TOKEN');
  b.delete('one');
  assert.equal(oauth.createTokenStore({ file, encrypt, decrypt }).get('one'), null);
  // without a key store nothing is written: it lasts as long as the program
  const c = oauth.createTokenStore({ file: path.join(dir, 'never.json') });
  c.set('k', { access: 'x' });
  assert.equal(c.get('k').access, 'x');
  assert.equal(fs.existsSync(path.join(dir, 'never.json')), false);
  // a file that is not ours (or a record that cannot be decrypted) is no token
  fs.writeFileSync(file, '{"bad":"AAAA"}');
  assert.equal(oauth.createTokenStore({ file, encrypt, decrypt }).get('bad'), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the app\'s configuration: none, no sign-in; configured, an object for each server', () => {
  oauth.configure(null);
  assert.equal(oauth.forServer('x', 'https://x.example/mcp'), null);
  oauth.configure({ store: memoryStore(), openBrowser: async () => {} });
  const o = oauth.forServer('x', 'https://x.example/mcp', { interactive: true });
  assert.equal(typeof o.token, 'function');
  assert.equal(typeof o.signIn, 'function');
  oauth.forget('x');
  oauth.configure(null);
});

test('the manager: a server that asks for a sign-in opens the browser when it is connected, and starts quietly with what is stored', async () => {
  const { createMcpManager } = require('../app/mcp.cjs');
  const s = mock();
  s.base = await listen(s.srv);
  const store = memoryStore();
  const calls = [];
  oauth.configure({ store, openBrowser: browser(calls) });
  const record = { id: 'notion-like', name: 'Locked', mcp: { url: s.base + '/mcp' } };
  const m = createMcpManager({});
  try {
    // at start-up (not interactive) with nothing stored: no browser, and the error says what to do
    await assert.rejects(m.activate(record), /needs you to sign in again/);
    assert.equal(calls.length, 0);
    // the user connects it: the browser opens, the server starts
    await m.activate(record, { interactive: true });
    assert.equal(calls.length, 1);
    assert.deepEqual(m.defs().map((d) => d.name), ['mcp_notion_like', 'mcp_notion_like_tools']);
    assert.match(await m.call('mcp_notion_like_tools', {}), /- echo/);
    // after a restart: quiet, from what is stored
    await m.deactivate('notion-like');
    await m.activate(record);
    assert.equal(calls.length, 1);
    // removing the server forgets the sign-in
    oauth.forget('notion-like');
    assert.equal(store.get('notion-like'), null);
  } finally { await m.dispose(); oauth.configure(null); await shut(s.srv); }
});
