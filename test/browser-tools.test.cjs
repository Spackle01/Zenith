'use strict';
require('./tmpclean.cjs');

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const browserTools = require('../app/harness/browser-tools.cjs');
const harness = require('../app/harness/index.cjs');

test('harness exposes browser_* subtools and friendly descriptions', () => {
  const names = harness.defsFor('main').map((d) => d.name);
  const expected = [
    'browser_open', 'browser_snapshot', 'browser_click', 'browser_type',
    'browser_key', 'browser_scroll', 'browser_select', 'browser_eval',
    'browser_screenshot', 'browser_tabs', 'browser_close',
  ];
  for (const n of expected) assert.ok(names.includes(n), 'missing tool ' + n);

  assert.equal(harness.describe('browser_open', { path: 'app/index.html' }), 'Opened browser · app/index.html');
  assert.equal(harness.describe('browser_click', { index: 4 }), 'Clicked [4]');
  assert.equal(harness.describe('browser_type', { index: 2, text: 'hi' }), 'Typed in browser [2]');
  assert.equal(harness.describe('browser_scroll', { direction: 'down' }), 'Scrolled browser down');
  assert.equal(harness.describe('browser_close', {}), 'Closed browser');
});

test('browser_tools gates public URLs in Ask mode, allows workspace HTML, and formats snapshots cleanly', async () => {
  const calls = [];
  const mockHost = {
    async open(opts) { calls.push(['open', opts]); return { ok: true, tabId: 'tab-1', url: opts.url || ('file:///' + opts.path), title: 'Mock Page' }; },
    async snapshot(opts) {
      calls.push(['snapshot', opts]);
      return {
        ok: true,
        tabId: 'tab-1',
        url: 'https://example.com',
        title: 'Example',
        scroll: { x: 0, y: 120, w: 1200, h: 2400, vw: 1200, vh: 800 },
        tabs: [{ id: 'tab-1', title: 'Example' }, { id: 'tab-2', title: 'Local HTML' }],
        interactive: [
          { index: 1, tag: 'input', type: 'search', placeholder: 'Search', inView: true },
          { index: 2, tag: 'button', label: 'Go', inView: true },
        ],
        text: 'Hello Zenith browser',
        errors: ['console.warn: sample notice'],
      };
    },
    async click(opts) { calls.push(['click', opts]); return { ok: true, clicked: '[2] Go' }; },
    async type(opts) { calls.push(['type', opts]); return { ok: true, typed: opts.text.length }; },
    async key(opts) { calls.push(['key', opts]); return { ok: true, key: opts.key }; },
    async scroll(opts) { calls.push(['scroll', opts]); return { ok: true, scrollY: 400 }; },
    async select(opts) { calls.push(['select', opts]); return { ok: true, value: 'v2' }; },
    async eval(opts) { calls.push(['eval', opts]); return { ok: true, result: 42 }; },
    async screenshot(opts) { calls.push(['screenshot', opts]); return { ok: true, path: '/tmp/shot.png' }; },
    state() { return { open: true, tabs: [] }; },
    switchTab(id) { return { ok: true, tabId: id }; },
    closeTab(id) { return { ok: true, remaining: 1 }; },
    closeAll() { return { ok: true, open: false, remaining: 0 }; },
    async back() { return { ok: true }; },
    async forward() { return { ok: true }; },
    async reload() { return { ok: true }; },
  };

  browserTools.setHost(mockHost);
  try {
    // Public URL denied when approve returns false
    const denied = await browserTools.call('main', 'browser_open', { url: 'https://example.com' }, { approve: async () => false });
    assert.match(denied.error, /not allowed/i);

    // Workspace HTML allowed even when approve denies public URLs
    const localRes = await browserTools.call('main', 'browser_open', { path: 'dist/demo.html' }, { approve: async () => false });
    assert.equal(typeof localRes, 'string');
    assert.match(localRes, /Interactive elements \(2\):/);
    assert.match(localRes, /\[1\] <input type=search placeholder="Search">/);
    assert.match(localRes, /\[2\] <button> "Go"/);
    assert.match(localRes, /Page text:\nHello Zenith browser/);
    assert.match(localRes, /console\.warn: sample notice/);

    // Subtools route properly
    assert.match(await browserTools.call('main', 'browser_click', { index: 2 }), /"ok":true/);
    assert.match(await browserTools.call('main', 'browser_type', { index: 1, text: 'zenith', submit: true }), /"typed":6/);
    assert.match(await browserTools.call('main', 'browser_key', { key: 'Escape' }), /"key":"Escape"/);
    assert.match(await browserTools.call('main', 'browser_scroll', { direction: 'down', amount: 300 }), /"scrollY":400/);
    assert.match(await browserTools.call('main', 'browser_select', { selector: 'select', label: 'Two' }), /"value":"v2"/);
    assert.match(await browserTools.call('main', 'browser_eval', { expression: '21*2' }), /"result":42/);
    assert.match(await browserTools.call('main', 'browser_screenshot', {}), /shot\.png/);
    assert.match(await browserTools.call('main', 'browser_close', {}), /"open":false/);

    assert.equal(calls.find((c) => c[0] === 'type')[1].submit, true);
  } finally {
    browserTools.setHost(null);
  }
});
