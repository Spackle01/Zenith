'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends
// The provider catalogue, loaded with a stubbed Electron so the list itself can be
// checked: a provider that is offered must have a real https endpoint and a key name.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-providers-'));
const load = Module._load;
Module._load = function (request) {
  if (request === 'electron') {
    return {
      app: { getPath: () => tmp },
      net: { fetch: async () => ({ status: 401, ok: false }) },
      safeStorage: { isEncryptionAvailable: () => false },
    };
  }
  return load.apply(this, arguments);
};
const providers = require('../app/providers.cjs');
Module._load = load;

const cat = providers.catalog();
const APIS = new Set(['openai', 'anthropic', 'google', 'decision']);

test('every provider has an id, a name, a key hint and an https listing', () => {
  assert.ok(cat.length >= 25, 'only ' + cat.length + ' providers');
  const ids = new Set();
  for (const p of cat) {
    assert.match(p.id, /^[a-z0-9-]+$/, 'id ' + p.id);
    assert.ok(!ids.has(p.id), 'duplicate id ' + p.id);
    ids.add(p.id);
    assert.ok(p.name && p.name.trim().length > 1, p.id + ' has no name');
    assert.match(p.key, /^[A-Z0-9_]+$/, p.id + ' has no environment-style key hint');
    assert.ok(APIS.has(p.api), p.id + ' has an unknown wire: ' + p.api);
    assert.ok(p.modelsUrl.startsWith('https://'), p.id + ' listing: ' + p.modelsUrl);
    assert.equal(new URL(p.modelsUrl).protocol, 'https:', p.id);
  }
});

test('each wire lists and chats where that provider expects it', () => {
  const chat = cat.filter((p) => p.kind === 'chat');
  assert.ok(chat.length >= 20, 'only ' + chat.length + ' chat providers');
  for (const p of chat) {
    if (p.api === 'openai') {
      const base = p.modelsUrl.slice(0, -'/models'.length);
      assert.equal(p.chatUrl, base + '/chat/completions', p.id);
    } else if (p.api === 'anthropic') {
      assert.match(p.modelsUrl, /\/v1\/models\?limit=\d+$/, p.id + ': ' + p.modelsUrl);
      assert.equal(p.chatUrl, p.modelsUrl.replace(/\/v1\/models\?limit=\d+$/, '/v1/messages'), p.id);
    } else if (p.api === 'google') {
      assert.match(p.modelsUrl, /\/models\?pageSize=\d+$/, p.id + ': ' + p.modelsUrl);
      assert.ok(p.chatUrl.startsWith('https://'), p.id);
    }
  }
  assert.ok(chat.some((p) => p.api === 'anthropic'), 'Claude is offered');
  assert.ok(chat.some((p) => p.api === 'google'), 'Gemini is offered');
});

test('no two providers share an endpoint', () => {
  const seen = new Map();
  for (const p of cat) {
    const key = p.modelsUrl.toLowerCase();
    assert.ok(!seen.has(key), p.id + ' and ' + seen.get(key) + ' share ' + key);
    seen.set(key, p.id);
  }
});

test('the decision model stays its own kind', () => {
  const decisions = cat.filter((p) => p.kind === 'decision');
  assert.deepEqual(decisions.map((p) => p.id), ['typesafe']);
  const jev = decisions[0];
  assert.ok(jev.chatUrl.endsWith('/systemone'), jev.chatUrl);
});

test('the providers Zenith shipped with are still there', () => {
  const ids = cat.map((p) => p.id);
  for (const id of ['deepseek', 'opencode-go', 'openai', 'openrouter', 'groq', 'mistral', 'xai', 'typesafe']) {
    assert.ok(ids.includes(id), 'missing ' + id);
  }
});

test('an empty store reports nothing connected', () => {
  const list = providers.list();
  assert.equal(list.length, cat.length);
  assert.ok(list.every((p) => p.connected === false), JSON.stringify(list.filter((p) => p.connected)));
});

test('with no stored key there is nothing to talk to', async () => {
  assert.equal(await providers.models('openai'), null);
  assert.equal(providers.chatTarget('openai'), null);
  assert.equal(providers.decisionTarget('typesafe'), null);
});

test('what a provider lists about a model tells whether it takes pictures (the name is only a guess)', () => {
  const sees = providers.takesPictures;
  // OpenCode / models.dev: the input modalities
  assert.equal(sees({ id: 'deepseek-v4.1-flash', modalities: { input: ['text', 'image/png', 'image/jpeg'], output: ['text'] } }), true);
  assert.equal(sees({ id: 'beam-free', modalities: { input: ['text'], output: ['text'] } }), false);
  assert.equal(sees({ id: 'longcat', modalities: { input: ['text', 'image'] } }), true);
  // OpenRouter: architecture
  assert.equal(sees({ id: 'a', architecture: { input_modalities: ['text', 'image'] } }), true);
  assert.equal(sees({ id: 'b', architecture: { modality: 'text->text' } }), false);
  assert.equal(sees({ id: 'c', architecture: { modality: 'text+image->text' } }), true);
  // a flag
  assert.equal(sees({ id: 'd', capabilities: { image_input: { supported: true } } }), true);
  assert.equal(sees({ id: 'e', supports_vision: false }), false);
  // nothing said: unknown, so the name decides later
  assert.equal(sees({ id: 'gpt-x' }), undefined);
  assert.equal(sees('gpt-x'), undefined);
  assert.equal(sees({ id: 'f', capabilities: { tools: { supported: true } } }), undefined);
});
