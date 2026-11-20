'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const proxy = require('../app/proxy.cjs');

test('no proxy variable, no switch', () => {
  assert.equal(proxy.fromEnv({}), null);
  assert.equal(proxy.fromEnv({ NO_PROXY: 'localhost' }), null);
  const calls = [];
  assert.equal(proxy.apply({ commandLine: { appendSwitch: (...a) => calls.push(a) } }, {}), null);
  assert.deepEqual(calls, []);
});

test('a variable is for its own scheme, ALL_PROXY for all', () => {
  assert.deepEqual(proxy.fromEnv({ HTTPS_PROXY: 'http://10.0.0.5:3128' }), { server: 'https=http://10.0.0.5:3128', bypass: '' });
  assert.deepEqual(proxy.fromEnv({ HTTP_PROXY: 'proxy.corp:8080' }), { server: 'http=proxy.corp:8080', bypass: '' });
  assert.equal(proxy.fromEnv({ ALL_PROXY: 'socks5://127.0.0.1:1080' }).server, 'socks5://127.0.0.1:1080');
  assert.equal(proxy.fromEnv({ https_proxy: 'http://a:1' }).server, 'https=http://a:1', 'lower case names work too');
  assert.equal(proxy.fromEnv({ ALL_PROXY: 'http://a:1', HTTPS_PROXY: 'http://b:2' }).server, 'http=http://a:1;https=http://b:2', 'ALL_PROXY fills the scheme that has none');
});

test('the same proxy for both schemes is one rule', () => {
  assert.equal(proxy.fromEnv({ HTTP_PROXY: 'http://a:1', HTTPS_PROXY: 'http://a:1' }).server, 'http://a:1');
});

test('two different proxies become scheme rules', () => {
  assert.equal(proxy.fromEnv({ HTTP_PROXY: 'http://a:1', HTTPS_PROXY: 'http://b:2' }).server, 'http=http://a:1;https=http://b:2');
});

test('credentials are never put on the command line', () => {
  assert.equal(proxy.fromEnv({ HTTPS_PROXY: 'http://user:secret@10.0.0.5:3128/path' }).server, 'https=http://10.0.0.5:3128');
  assert.equal(proxy.clean('not a proxy!'), '');
  assert.equal(proxy.fromEnv({ HTTPS_PROXY: '??' }), null);
});

test('NO_PROXY becomes Chromium\'s bypass list', () => {
  assert.deepEqual(proxy.bypass('localhost, 127.0.0.1,.corp.example ,10.0.0.0/8'), ['localhost', '127.0.0.1', '*.corp.example', '10.0.0.0/8']);
  assert.deepEqual(proxy.bypass('*'), ['*']);
  assert.equal(proxy.fromEnv({ HTTPS_PROXY: 'http://a:1', NO_PROXY: 'localhost,.corp.example' }).bypass, 'localhost;*.corp.example');
});

test('apply sets the two switches on the app', () => {
  const calls = [];
  const out = proxy.apply({ commandLine: { appendSwitch: (...a) => calls.push(a) } }, { ALL_PROXY: 'http://a:1', NO_PROXY: 'localhost' });
  assert.equal(out.server, 'http://a:1');
  assert.deepEqual(calls, [['proxy-server', 'http://a:1'], ['proxy-bypass-list', 'localhost']]);
});
