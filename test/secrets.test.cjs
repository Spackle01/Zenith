'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../app/renderer/secrets.js');

// made-up values with the shape of real ones
const OPENAI = 'sk-proj-AbCdEfGh1234567890IjKlMnOpQrStUv';
const ANTHROPIC = 'sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCd';
const GITHUB = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
const AWS = 'AKIAIOSFODNN7EXAMPLE';
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const secretsIn = (text) => S.find(text).map((h) => text.slice(h.start, h.end));

test('keys with a known shape are found, and say what they are', () => {
  for (const [kind, key] of [['API key', OPENAI], ['API key', ANTHROPIC], ['GitHub token', GITHUB], ['AWS key', AWS], ['JSON web token', JWT]]) {
    const hits = S.find('use this: ' + key + ' please');
    assert.equal(hits.length, 1, key);
    assert.equal(hits[0].kind, kind);
    assert.equal(('use this: ' + key + ' please').slice(hits[0].start, hits[0].end), key);
  }
  assert.deepEqual(secretsIn('x AIza' + 'SyA-1234567890abcdefghijklmnopqrstu y'), ['AIza' + 'SyA-1234567890abcdefghijklmnopqrstu']);
  assert.deepEqual(secretsIn('slack xoxb-123456789012-abcdefghijkl'), ['xoxb-123456789012-abcdefghijkl']);
  assert.deepEqual(secretsIn('stripe sk_live_' + '1234567890abcdefghij'), ['sk_live_1234567890abcdefghij']);
});

test('only the secret part of a bearer header, a connection string or an assignment is hidden', () => {
  assert.deepEqual(secretsIn('Authorization: Bearer abcdefghij1234567890ABCDEFG'), ['abcdefghij1234567890ABCDEFG']);
  assert.deepEqual(secretsIn('postgres://admin:hunter2pass@db.example.com:5432/app'), ['hunter2pass']);
  assert.deepEqual(secretsIn('OPENAI_API_KEY=abcd1234efgh5678'), ['abcd1234efgh5678']);
  assert.deepEqual(secretsIn('export DB_PASSWORD="correct-horse-battery"'), ['correct-horse-battery']);
  assert.deepEqual(secretsIn('{"client_secret": "zxcvbnm12345678", "id": "42"}'), ['zxcvbnm12345678']);
  assert.deepEqual(secretsIn("token: 'abcdefgh12345678'"), ['abcdefgh12345678']);
});

test('a private key block is one secret, over several lines', () => {
  const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\nabcdef\n-----END RSA PRIVATE KEY-----';
  const text = 'here:\n' + pem + '\nthanks';
  assert.deepEqual(secretsIn(text), [pem]);
  assert.equal(S.hide(pem), '••• private key •••');
  assert.equal(S.mask(text), 'here:\n••• private key •••\nthanks');
  // an unfinished block (cut off) is still hidden to the end
  assert.equal(secretsIn('-----BEGIN PRIVATE KEY-----\nabc').length, 1);
});

test('what only looks like a key is left alone', () => {
  for (const plain of [
    'The token budget is large and the password field is empty.',
    'sk-short', 'my-sk-key', 'ask-me-anything-about-it-because-it-is-long-enough',
    'commit 3f786850e387550fdab836ed7e6dc881de23001b fixed it',
    'id 550e8400-e29b-41d4-a716-446655440000',
    'token: 123', 'password=abc', 'secret', 'Bearer', 'Bearer short',
    'https://example.com/path?x=1', 'user@example.com', 'ssh://git@github.com/org/repo.git',
    'function getToken() { return 1 }', '', '   ',
  ]) assert.deepEqual(S.find(plain), [], plain);
});

test('overlaps are one hit: a bearer header that carries an sk- key', () => {
  const text = 'Authorization: Bearer ' + OPENAI;
  assert.deepEqual(secretsIn(text), [OPENAI]);
});

test('hide keeps the start and the last two characters of a long key, only dots for a short one', () => {
  assert.equal(S.hide(OPENAI), 'sk-p••••••Uv');
  assert.equal(S.hide('abcdefgh12'), '•'.repeat(10));
  assert.equal(S.hide('abcdefgh'), '•'.repeat(8));
});

test('mask replaces every secret and nothing else', () => {
  const text = 'a ' + GITHUB + ' b ' + AWS + ' c';
  const out = S.mask(text);
  assert.ok(out.startsWith('a ghp_•') && out.endsWith(' c') && out.includes(' b AKIA•'), out);
  assert.ok(!out.includes(GITHUB) && !out.includes(AWS));
  assert.equal(S.mask('nothing secret here'), 'nothing secret here');
  assert.equal(S.mask(null), '');
});

test('it is quick on a long text', () => {
  const big = ('plain words and numbers 12345 and more words\n').repeat(8000) + OPENAI;
  const t0 = Date.now();
  const hits = S.find(big);
  assert.ok(Date.now() - t0 < 1500, 'took ' + (Date.now() - t0) + ' ms');
  assert.equal(hits.length, 1);
});

test('a JSON log line stays valid JSON after masking', () => {
  const line = JSON.stringify({ t: 'x', type: 'turn.begin', request: 'use ' + OPENAI + ' and password=hunter2hunter2 now' });
  const out = S.mask(line);
  assert.ok(!out.includes(OPENAI) && !out.includes('hunter2hunter2'));
  assert.equal(JSON.parse(out).type, 'turn.begin');
});
