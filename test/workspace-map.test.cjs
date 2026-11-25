'use strict';
require('./tmpclean.cjs');

// The map of the workspace that a starting agent is given (app/workspace-map.cjs).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const wm = require('../app/workspace-map.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-wmap-'));
const put = (root, rel, text = 'x') => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };

test('an empty folder is said to be empty', () => {
  wm.forget();
  assert.strictEqual(wm.map(tmp()), 'The workspace has no files yet.');
});

test('no folder, no map', () => {
  wm.forget();
  assert.strictEqual(wm.map(null), '');
  assert.strictEqual(wm.map(path.join(os.tmpdir(), 'zenith-wmap-does-not-exist-' + Date.now())), '');
});

test('the way in comes first, folders show their files, dependencies and the vault are left out', () => {
  wm.forget();
  const root = tmp();
  for (const f of ['zeta.txt', 'notes.md', 'README.md', 'package.json', 'src/app.js', 'src/util.js', 'src/ui/panel.js', 'test/a.test.js', 'node_modules/x/index.js', '.git/HEAD', 'Brains/b/n.md', 'dist/out.js']) put(root, f);
  const m = wm.map(root);
  const top = m.split('\n')[0];
  assert.match(top, /^package\.json, README\.md, notes\.md, zeta\.txt, /, 'package.json and README lead');
  assert.match(m, /^src\/ — app\.js, util\.js, ui\//m);
  assert.match(m, /^src\/ui\/ — panel\.js$/m, 'two levels deep');
  assert.match(m, /^test\/ — a\.test\.js$/m);
  for (const left of ['node_modules', '.git', 'Brains', 'dist']) assert.ok(!m.includes(left), left + ' is not listed');
});

test('a folder with many files shows the first few and counts the rest', () => {
  wm.forget();
  const root = tmp();
  for (let i = 0; i < 40; i++) put(root, 'assets/img' + String(i).padStart(2, '0') + '.png');
  const m = wm.map(root);
  assert.match(m, /^assets\/ — img00\.png, .*, … \(\+31\)$/m);
});

test('it stays short however big the folder is', () => {
  wm.forget();
  const root = tmp();
  for (let d = 0; d < 60; d++) for (let f = 0; f < 5; f++) put(root, 'pkg' + String(d).padStart(2, '0') + '/long-file-name-number-' + f + '.js');
  const m = wm.map(root);
  assert.ok(m.length <= wm.MAX_CHARS + 80, 'length ' + m.length);
  assert.ok(m.split('\n').length <= wm.MAX_LINES + 2);
  assert.match(m, /more not shown/);
});

test('agents that start together share one map; a later start sees the new files', () => {
  wm.forget();
  const root = tmp();
  put(root, 'a.txt');
  const t0 = 1000000;
  const first = wm.map(root, t0);
  put(root, 'b.txt');
  assert.strictEqual(wm.map(root, t0 + 1000), first, 'a second later: the same map');
  const later = wm.map(root, t0 + 60000);
  assert.match(later, /a\.txt, b\.txt/);
});

test('projectBrief summarises stack, scripts and git branch concisely', () => {
  wm.forget();
  const root = tmp();
  put(root, 'package.json', JSON.stringify({
    name: 'demo-app',
    version: '1.2.3',
    main: 'src/index.js',
    scripts: { dev: 'vite', test: 'node --test' },
    dependencies: { react: '^19.0.0', three: '^0.170.0' },
  }));
  put(root, '.git/HEAD', 'ref: refs/heads/feat/v2\n');
  const b = wm.projectBrief(root);
  assert.match(b, /demo-app@1\.2\.3/);
  assert.match(b, /branch feat\/v2/);
  assert.match(b, /main: src\/index\.js/);
  assert.match(b, /react, three/);
  assert.match(b, /scripts: dev, test/);
  wm.forget();
  put(root, 'package.json', JSON.stringify({ name: 'renamed-app' }));
  assert.match(wm.projectBrief(root), /renamed-app/);
});
