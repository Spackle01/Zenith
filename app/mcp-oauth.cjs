'use strict';

// Sign-in for MCP servers on the network that ask for it (the authorization part of the MCP specification, 2025-06-18: OAuth 2.1 with PKCE).
// A server that wants a sign-in answers a request with HTTP 401 and a WWW-Authenticate header. Then, once:
//
//   1. discovery   the server's protected-resource metadata (RFC 9728, named in the header, else at its well-known address) names the authorization
//                  server, whose metadata (RFC 8414, or OpenID's) names the endpoints; a server with neither gets /authorize, /token and /register;
//   2. registration the client registers itself (RFC 7591) with a loopback redirect address, as a public client (no secret);
//   3. sign-in     the browser opens at the authorization endpoint (authorization code with PKCE S256 and the `resource` parameter, RFC 8707), the user
//                  agrees there, and the browser comes back to http://127.0.0.1:<port>/callback with a code and the state that was sent;
//   4. tokens      the code is exchanged for an access token and a refresh token, kept encrypted (the operating system's key store, like the model keys).
//
// Later requests carry the token; one that has run out is renewed with the refresh token, without the browser. Only when that fails is the user asked
// again, and only when they connected the server or switched it on, never silently while Zenith starts (interactive: false then says so instead).
// Every address a server names (metadata, endpoints) has to be https, or http on this computer.

const crypto = require('node:crypto');
const http = require('node:http');
const { checkEndpoint } = require('./mcp-client.cjs');
const { writeJson } = require('./fsutil.cjs');

const SIGN_IN_MS = 180000;           // how long the user has to finish in the browser
const SKEW_MS = 60000;               // a token that runs out within this is renewed first

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pkce = () => {
  const verifier = b64url(crypto.randomBytes(32));
  return { verifier, challenge: b64url(crypto.createHash('sha256').update(verifier).digest()) };
};

// `Bearer resource_metadata="https://…", scope="a b", error="invalid_token"` -> { resource_metadata, scope, error }
function parseChallenge(header) {
  const out = {};
  const m = /^\s*Bearer\b\s*(.*)$/i.exec(String(header || ''));
  if (!m) return out;
  for (const p of m[1].matchAll(/([A-Za-z_]+)="([^"]*)"/g)) out[p[1].toLowerCase()] = p[2];
  return out;
}

// The address of the server as the `resource` of a token: no fragment, no trailing slash (RFC 8707).
const canonical = (url) => { const u = new URL(url); u.hash = ''; return u.toString().replace(/\/$/, ''); };

async function getJson(fetchFn, url, signal) {
  const r = await fetchFn(checkEndpoint(url), { headers: { Accept: 'application/json' }, signal });
  if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
  const j = await r.json();
  if (!j || typeof j !== 'object') throw new Error('not a JSON object');
  return j;
}

/* ---------- 1. discovery ---------- */
async function discover(resourceUrl, challenge, fetchFn, signal) {
  const res = new URL(resourceUrl);
  const path = res.pathname === '/' ? '' : res.pathname.replace(/\/$/, '');
  const where = challenge && challenge.resource_metadata ? [challenge.resource_metadata] : [res.origin + '/.well-known/oauth-protected-resource' + path, res.origin + '/.well-known/oauth-protected-resource'];
  let prm = null;
  for (const u of where) { try { prm = await getJson(fetchFn, u, signal); break; } catch (e) { if (/https|http on this computer|valid URL/i.test(e.message)) throw e; } }
  const issuer = prm && Array.isArray(prm.authorization_servers) && typeof prm.authorization_servers[0] === 'string' ? prm.authorization_servers[0] : res.origin;
  const iss = new URL(checkEndpoint(issuer));
  const ipath = iss.pathname === '/' ? '' : iss.pathname.replace(/\/$/, '');
  let meta = null;
  for (const u of [iss.origin + '/.well-known/oauth-authorization-server' + ipath, iss.origin + '/.well-known/openid-configuration' + ipath, iss.origin + ipath + '/.well-known/openid-configuration']) {
    try { meta = await getJson(fetchFn, u, signal); break; } catch (e) { if (/https|http on this computer|valid URL/i.test(e.message)) throw e; }
  }
  // A server that publishes nothing is taken to have the default paths (the 2025-03-26 version of the specification).
  if (!meta) meta = { authorization_endpoint: iss.origin + '/authorize', token_endpoint: iss.origin + '/token', registration_endpoint: iss.origin + '/register' };
  for (const k of ['authorization_endpoint', 'token_endpoint']) {
    if (typeof meta[k] !== 'string') throw new Error('The sign-in server does not name its ' + k.replace('_', ' ') + '.');
    checkEndpoint(meta[k]);
  }
  if (meta.registration_endpoint) checkEndpoint(meta.registration_endpoint);
  if (Array.isArray(meta.code_challenge_methods_supported) && !meta.code_challenge_methods_supported.includes('S256')) throw new Error('The sign-in server does not support PKCE (S256), which is required.');
  return { meta, resource: canonical(resourceUrl), scope: challenge && challenge.scope ? challenge.scope : (prm && Array.isArray(prm.scopes_supported) ? prm.scopes_supported.join(' ') : '') };
}

/* ---------- 2. registration ---------- */
async function register(meta, redirectUri, fetchFn, signal) {
  if (!meta.registration_endpoint) throw new Error('The sign-in server does not let apps register themselves, and Zenith has no client id for it.');
  const r = await fetchFn(meta.registration_endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, signal,
    body: JSON.stringify({ client_name: 'Zenith', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || typeof j.client_id !== 'string') throw new Error('The sign-in server refused the registration' + (j && (j.error_description || j.error) ? ': ' + (j.error_description || j.error) : ' (HTTP ' + r.status + ')') + '.');
  return { id: j.client_id, secret: typeof j.client_secret === 'string' ? j.client_secret : '' };
}

/* ---------- 3. the browser comes back here ---------- */
// A small server on this computer for the one redirect. { redirectUri, wait(state, ms) -> the code, close() }
function listenForCode() {
  return new Promise((resolve, reject) => {
    let want = null, settle = null, timer = null;
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      const page = (code, text) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end('<!doctype html><meta charset="utf-8"><title>Zenith</title><body style="font:16px system-ui;display:grid;place-items:center;height:90vh;color:#222"><p>' + text + '</p>'); };
      if (req.method !== 'GET' || u.pathname !== '/callback' || !want) return page(404, 'Nothing here.');
      // Only the answer to this very sign-in counts: the state that was sent has to come back.
      if (u.searchParams.get('state') !== want) return page(400, 'This is not the answer to a sign-in that Zenith started.');
      const error = u.searchParams.get('error');
      if (error) { page(200, 'The sign-in was not completed. You can close this tab.'); return settle(null, new Error('The sign-in was refused: ' + (u.searchParams.get('error_description') || error))); }
      const code = u.searchParams.get('code');
      if (!code) return page(400, 'No code came back.');
      page(200, 'Signed in. You can close this tab and go back to Zenith.');
      settle(code);
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      resolve({
        redirectUri: 'http://127.0.0.1:' + srv.address().port + '/callback',
        wait(state, ms) {
          want = state;
          return new Promise((ok, no) => {
            timer = setTimeout(() => no(new Error('The sign-in was not finished in time.')), ms);
            settle = (code, err) => { clearTimeout(timer); err ? no(err) : ok(code); };
          });
        },
        // closing ends a wait that is still going (the browser could not be opened): no timer is left behind
        close() { clearTimeout(timer); if (settle) settle(null, new Error('The sign-in was cancelled.')); try { srv.closeAllConnections(); } catch (e) { /* older Node */ } srv.close(); },
      });
    });
  });
}

/* ---------- 4. tokens ---------- */
async function tokenRequest(endpoint, params, client, fetchFn, signal) {
  const body = new URLSearchParams({ ...params, client_id: client.id });
  if (client.secret) body.set('client_secret', client.secret);
  const r = await fetchFn(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: body.toString(), signal });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || typeof j.access_token !== 'string') throw new Error('The sign-in server did not give a token' + (j && (j.error_description || j.error) ? ': ' + (j.error_description || j.error) : ' (HTTP ' + r.status + ')') + '.');
  return j;
}
const recordOf = (j, prev, extra) => ({
  access: j.access_token, refresh: typeof j.refresh_token === 'string' ? j.refresh_token : (prev && prev.refresh) || '',
  expiresAt: Number(j.expires_in) > 0 ? Date.now() + Number(j.expires_in) * 1000 : 0,
  clientId: (prev && prev.clientId) || extra.clientId, clientSecret: (prev && prev.clientSecret) || extra.clientSecret || '',
  tokenEndpoint: (prev && prev.tokenEndpoint) || extra.tokenEndpoint, resource: (prev && prev.resource) || extra.resource,
});

async function signInFlow({ url, challenge, fetch: fetchFn, openBrowser, timeoutMs = SIGN_IN_MS, signal }) {
  const { meta, resource, scope } = await discover(url, challenge, fetchFn, signal);
  const loop = await listenForCode();
  try {
    const client = await register(meta, loop.redirectUri, fetchFn, signal);
    const { verifier, challenge: codeChallenge } = pkce();
    const state = b64url(crypto.randomBytes(16));
    const auth = new URL(meta.authorization_endpoint);
    for (const [k, v] of Object.entries({ response_type: 'code', client_id: client.id, redirect_uri: loop.redirectUri, code_challenge: codeChallenge, code_challenge_method: 'S256', state, resource })) auth.searchParams.set(k, v);
    if (scope) auth.searchParams.set('scope', scope);
    const waiting = loop.wait(state, timeoutMs);
    waiting.catch(() => {});                         // a refusal that comes while the browser is still opening is read below
    await openBrowser(auth.toString());
    const code = await waiting;
    const j = await tokenRequest(meta.token_endpoint, { grant_type: 'authorization_code', code, redirect_uri: loop.redirectUri, code_verifier: verifier, resource }, client, fetchFn, signal);
    return recordOf(j, null, { clientId: client.id, clientSecret: client.secret, tokenEndpoint: meta.token_endpoint, resource });
  } finally { loop.close(); }
}

async function refreshTokens(rec, fetchFn, signal) {
  const j = await tokenRequest(rec.tokenEndpoint, { grant_type: 'refresh_token', refresh_token: rec.refresh, resource: rec.resource }, { id: rec.clientId, secret: rec.clientSecret }, fetchFn, signal);
  return recordOf(j, rec, {});
}

/* ---------- where the tokens are kept ---------- */
// file: { key: base64(encrypt(JSON of the record)) }. encrypt and decrypt are the key store's (Electron's safeStorage); without them nothing is kept on disk,
// and a sign-in lasts as long as the program runs.
function createTokenStore({ file, encrypt, decrypt } = {}) {
  const live = new Map();
  let disk = null;
  const read = () => {
    if (disk) return disk;
    disk = {};
    try { const j = JSON.parse(require('node:fs').readFileSync(file, 'utf8')); if (j && typeof j === 'object') disk = j; } catch (e) { /* none yet */ }
    return disk;
  };
  return {
    get(key) {
      if (live.has(key)) return live.get(key);
      if (!file || !decrypt || !read()[key]) return null;
      try { const rec = JSON.parse(decrypt(Buffer.from(read()[key], 'base64'))); live.set(key, rec); return rec; } catch (e) { return null; }
    },
    set(key, rec) {
      live.set(key, rec);
      if (!file || !encrypt) return;
      try { read()[key] = encrypt(JSON.stringify(rec)).toString('base64'); writeJson(file, disk); } catch (e) { /* kept for this run */ }
    },
    delete(key) {
      live.delete(key);
      if (!file) return;
      try { if (read()[key]) { delete disk[key]; writeJson(file, disk); } } catch (e) { /* nothing more to forget */ }
    },
  };
}

/* ---------- one server ---------- */
// The object an HttpMcpClient is given: token() is the access token to send (renewed when it has run out; null when there is none), signIn(header) is
// asked for a token after a 401. interactive false: the browser is never opened, the error says what to do.
function createOAuth({ key, url, store, fetch: fetchFn, openBrowser, interactive, timeoutMs }) {
  let flight = null;
  const fresh = (rec) => !rec.expiresAt || rec.expiresAt - SKEW_MS > Date.now();
  async function renew(rec) { const next = await refreshTokens(rec, fetchFn); store.set(key, next); return next; }
  return {
    async token() {
      const rec = store.get(key);
      if (!rec) return null;
      if (fresh(rec)) return rec.access;
      if (!rec.refresh) return null;
      try { return (await renew(rec)).access; } catch (e) { return null; }
    },
    async signIn(header) {
      if (flight) return flight;
      flight = (async () => {
        try {
          const rec = store.get(key);
          if (rec && rec.refresh) { try { return (await renew(rec)).access; } catch (e) { /* the refresh token is no good any more: sign in again */ } }
          if (!interactive) throw new Error('This server needs you to sign in again. Switch it off and on again in Plugins, and sign in when the browser opens.');
          const next = await signInFlow({ url, challenge: parseChallenge(header), fetch: fetchFn, openBrowser, timeoutMs });
          store.set(key, next);
          return next.access;
        } finally { flight = null; }
      })();
      return flight;
    },
  };
}

/* ---------- what the app configures once ---------- */
let config = null;
// { store, fetch, openBrowser }: called once at start-up by the plugin host.
function configure(c) { config = c && c.store && typeof c.openBrowser === 'function' ? { fetch: globalThis.fetch, ...c } : null; }
const forServer = (key, url, { interactive = false } = {}) => (config ? createOAuth({ key, url, interactive, store: config.store, fetch: config.fetch, openBrowser: config.openBrowser, timeoutMs: config.timeoutMs }) : null);
const forget = (key) => { if (config) config.store.delete(key); };

module.exports = { configure, forServer, forget, createOAuth, createTokenStore, parseChallenge, discover, pkce, canonical };
