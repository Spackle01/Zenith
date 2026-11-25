'use strict';

const crypto = require('node:crypto');
const http = require('node:http');
const { checkEndpoint } = require('./mcp-client.cjs');
const { writeJson } = require('./fsutil.cjs');
const rust = require('./rust-bridge.cjs');

const SIGN_IN_MS = 180000, SKEW_MS = 60000;
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pkce = () => { const verifier = b64url(crypto.randomBytes(32)); return { verifier, challenge: b64url(crypto.createHash('sha256').update(verifier).digest()) }; };
const parseChallenge = (header) => rust.callSync('tools.oauth.parse_challenge', { header: String(header || '') });
const canonical = (url) => rust.callSync('tools.oauth.canonical', { url: new URL(url).toString() });
const recordOf = (payload, prev, extra) => rust.callSync('tools.oauth.record_of', { payload, prev: prev || null, extra: extra || {}, nowMs: Date.now() });

async function getJson(fetchFn, url, signal) {
  const r = await fetchFn(checkEndpoint(url), { headers: { Accept: 'application/json' }, signal });
  if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
  const j = await r.json();
  if (!j || typeof j !== 'object') throw new Error('not a JSON object');
  return j;
}

async function discover(resourceUrl, challenge, fetchFn, signal) {
  const res = new URL(resourceUrl);
  const tryFetch = async (urls) => {
    for (const u of urls) { try { return await getJson(fetchFn, u, signal); } catch (e) { if (/https|http on this computer|valid URL/i.test(e.message)) throw e; } }
    return null;
  };
  const prm = await tryFetch(rust.callSync('tools.oauth.discovery_urls', { kind: 'prm', origin: res.origin, pathname: res.pathname, resourceMetadata: challenge && challenge.resource_metadata }));
  const iss = new URL(checkEndpoint(prm && Array.isArray(prm.authorization_servers) && typeof prm.authorization_servers[0] === 'string' ? prm.authorization_servers[0] : res.origin));
  const meta = (await tryFetch(rust.callSync('tools.oauth.discovery_urls', { kind: 'auth', origin: iss.origin, pathname: iss.pathname })))
    || { authorization_endpoint: iss.origin + '/authorize', token_endpoint: iss.origin + '/token', registration_endpoint: iss.origin + '/register' };
  for (const k of ['authorization_endpoint', 'token_endpoint']) {
    if (typeof meta[k] !== 'string') throw new Error('The sign-in server does not name its ' + k.replace('_', ' ') + '.');
    checkEndpoint(meta[k]);
  }
  if (meta.registration_endpoint) checkEndpoint(meta.registration_endpoint);
  if (Array.isArray(meta.code_challenge_methods_supported) && !meta.code_challenge_methods_supported.includes('S256')) throw new Error('The sign-in server does not support PKCE (S256), which is required.');
  return { meta, resource: canonical(resourceUrl), scope: challenge && challenge.scope ? challenge.scope : (prm && Array.isArray(prm.scopes_supported) ? prm.scopes_supported.join(' ') : '') };
}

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

function listenForCode() {
  return new Promise((resolve, reject) => {
    let want = null, settle = null, timer = null;
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      const page = (code, text) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end('<!doctype html><meta charset="utf-8"><title>Zenith</title><body style="font:16px system-ui;display:grid;place-items:center;height:90vh;color:#222"><p>' + text + '</p>'); };
      if (req.method !== 'GET' || u.pathname !== '/callback' || !want) return page(404, 'Nothing here.');
      if (u.searchParams.get('state') !== want) return page(400, 'This is not the answer to a sign-in that Zenith started.');
      const error = u.searchParams.get('error'), code = u.searchParams.get('code');
      if (error) { page(200, 'The sign-in was not completed. You can close this tab.'); return settle(null, new Error('The sign-in was refused: ' + (u.searchParams.get('error_description') || error))); }
      if (!code) return page(400, 'No code came back.');
      page(200, 'Signed in. You can close this tab and go back to Zenith.'); settle(code);
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => resolve({
      redirectUri: 'http://127.0.0.1:' + srv.address().port + '/callback',
      wait: (state, ms) => { want = state; return new Promise((ok, no) => { timer = setTimeout(() => no(new Error('The sign-in was not finished in time.')), ms); settle = (code, err) => { clearTimeout(timer); err ? no(err) : ok(code); }; }); },
      close: () => { clearTimeout(timer); if (settle) settle(null, new Error('The sign-in was cancelled.')); try { srv.closeAllConnections(); } catch (e) {} srv.close(); },
    }));
  });
}

async function tokenRequest(endpoint, params, client, fetchFn, signal) {
  const body = new URLSearchParams({ ...params, client_id: client.id, ...(client.secret ? { client_secret: client.secret } : {}) });
  const r = await fetchFn(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: body.toString(), signal });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || typeof j.access_token !== 'string') throw new Error('The sign-in server did not give a token' + (j && (j.error_description || j.error) ? ': ' + (j.error_description || j.error) : ' (HTTP ' + r.status + ')') + '.');
  return j;
}

async function signInFlow({ url, challenge, fetch: fetchFn, openBrowser, timeoutMs = SIGN_IN_MS, signal }) {
  const { meta, resource, scope } = await discover(url, challenge, fetchFn, signal), loop = await listenForCode();
  try {
    const client = await register(meta, loop.redirectUri, fetchFn, signal), { verifier, challenge: codeChallenge } = pkce(), state = b64url(crypto.randomBytes(16));
    const auth = new URL(meta.authorization_endpoint);
    for (const [k, v] of Object.entries({ response_type: 'code', client_id: client.id, redirect_uri: loop.redirectUri, code_challenge: codeChallenge, code_challenge_method: 'S256', state, resource })) auth.searchParams.set(k, v);
    if (scope) auth.searchParams.set('scope', scope);
    const waiting = loop.wait(state, timeoutMs); waiting.catch(() => {});
    await openBrowser(auth.toString());
    const j = await tokenRequest(meta.token_endpoint, { grant_type: 'authorization_code', code: await waiting, redirect_uri: loop.redirectUri, code_verifier: verifier, resource }, client, fetchFn, signal);
    return recordOf(j, null, { clientId: client.id, clientSecret: client.secret, tokenEndpoint: meta.token_endpoint, resource });
  } finally { loop.close(); }
}

const refreshTokens = async (rec, fetchFn, signal) => recordOf(await tokenRequest(rec.tokenEndpoint, { grant_type: 'refresh_token', refresh_token: rec.refresh, resource: rec.resource }, { id: rec.clientId, secret: rec.clientSecret }, fetchFn, signal), rec, {});

function createTokenStore({ file, encrypt, decrypt } = {}) {
  const live = new Map(); let disk = null;
  const read = () => { if (disk) return disk; disk = {}; try { const j = JSON.parse(require('node:fs').readFileSync(file, 'utf8')); if (j && typeof j === 'object') disk = j; } catch (e) {} return disk; };
  return {
    get: (k) => { if (live.has(k)) return live.get(k); if (!file || !decrypt || !read()[k]) return null; try { const r = JSON.parse(decrypt(Buffer.from(read()[k], 'base64'))); live.set(k, r); return r; } catch (e) { return null; } },
    set: (k, r) => { live.set(k, r); if (file && encrypt) try { read()[k] = encrypt(JSON.stringify(r)).toString('base64'); writeJson(file, disk); } catch (e) {} },
    delete: (k) => { live.delete(k); if (file) try { if (read()[k]) { delete disk[k]; writeJson(file, disk); } } catch (e) {} },
  };
}

function createOAuth({ key, url, store, fetch: fetchFn, openBrowser, interactive, timeoutMs }) {
  let flight = null;
  const fresh = (rec) => !rec.expiresAt || rec.expiresAt - SKEW_MS > Date.now();
  const renew = async (rec) => { const next = await refreshTokens(rec, fetchFn); store.set(key, next); return next; };
  return {
    token: async () => { const rec = store.get(key); if (!rec) return null; if (fresh(rec)) return rec.access; if (!rec.refresh) return null; try { return (await renew(rec)).access; } catch (e) { return null; } },
    signIn: (header) => (flight ||= (async () => {
      try {
        const rec = store.get(key);
        if (rec && rec.refresh) { try { return (await renew(rec)).access; } catch (e) {} }
        if (!interactive) throw new Error('This server needs you to sign in again. Switch it off and on again in Plugins, and sign in when the browser opens.');
        const next = await signInFlow({ url, challenge: parseChallenge(header), fetch: fetchFn, openBrowser, timeoutMs });
        store.set(key, next); return next.access;
      } finally { flight = null; }
    })()),
  };
}

let config = null;
module.exports = {
  configure: (c) => { config = c && c.store && typeof c.openBrowser === 'function' ? { fetch: globalThis.fetch, ...c } : null; },
  forServer: (key, url, { interactive = false } = {}) => (config ? createOAuth({ key, url, interactive, store: config.store, fetch: config.fetch, openBrowser: config.openBrowser, timeoutMs: config.timeoutMs }) : null),
  forget: (key) => { if (config) config.store.delete(key); },
  createOAuth, createTokenStore, parseChallenge, discover, pkce, canonical,
};
