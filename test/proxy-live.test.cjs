'use strict';

// The proxy variables for real: Electron started with them sends its own requests through the proxy they name (app/proxy.cjs).
// The switches are checked as strings in proxy.test.cjs; this one proves that Chromium takes them and what it then does.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const electron = require('electron');           // under plain node this is the path of the Electron program

function run(mode) {
  const env = { ...process.env, PROXY_TEST_MODE: mode };
  delete env.ELECTRON_RUN_AS_NODE;               // even an empty value would start Electron as plain Node
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy']) delete env[k];   // only what the mode sets (the child applies it)
  const r = spawnSync(electron, [path.join(__dirname, 'proxy-live-child.cjs')], { env, encoding: 'utf8', timeout: 120000 });
  const line = String(r.stdout || '').split(/\r?\n/).find((l) => l.startsWith('RESULT '));
  assert.ok(line, 'no result from Electron (' + mode + '): ' + String(r.stderr || '').slice(0, 300));
  return JSON.parse(line.slice(7));
}

test('HTTPS_PROXY: an https request goes to the proxy as a CONNECT', () => {
  const r = run('https');
  assert.equal(r.seen.length, 1, JSON.stringify(r));
  assert.match(r.seen[0], /^CONNECT zenith-proxy-test\.invalid:443$/);
  assert.match(r.error, /TUNNEL_CONNECTION_FAILED/);        // the proxy answered 502
});

test('ALL_PROXY covers https too', () => {
  const r = run('all');
  assert.deepEqual(r.seen, ['CONNECT zenith-proxy-test.invalid:443'], JSON.stringify(r));
});

test('NO_PROXY keeps a host off the proxy', () => {
  const r = run('bypass');
  assert.deepEqual(r.seen, [], JSON.stringify(r));
  assert.match(r.error, /NAME_NOT_RESOLVED/);               // it went straight to the name lookup
});

test('HTTP_PROXY alone is not used for an https request, as in curl and git', () => {
  const r = run('httponly');
  assert.deepEqual(r.seen, [], JSON.stringify(r));
});

test('nothing set: nothing changes', () => {
  const r = run('none');
  assert.equal(r.applied, null);
  assert.deepEqual(r.seen, []);
  assert.match(r.error, /NAME_NOT_RESOLVED/);
});
