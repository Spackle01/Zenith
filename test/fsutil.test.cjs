'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeAtomic, writeJson, jsonStore } = require('../app/fsutil.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-fsutil-'));
const names = () => fs.readdirSync(dir).sort();

test('writes a file, making its folder, and leaves no temp file behind', () => {
  const f = path.join(dir, 'a', 'b', 'note.md');
  writeAtomic(f, 'hello');
  assert.equal(fs.readFileSync(f, 'utf8'), 'hello');
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['note.md']);
});

test('replaces an existing file whole, text and Buffer', () => {
  const f = path.join(dir, 'x.txt');
  writeAtomic(f, 'one');
  writeAtomic(f, 'two, longer');
  assert.equal(fs.readFileSync(f, 'utf8'), 'two, longer');
  writeAtomic(f, Buffer.from([1, 2, 3]));
  assert.deepEqual([...fs.readFileSync(f)], [1, 2, 3]);
});

test('writeJson: indented by default, compact on request', () => {
  const f = path.join(dir, 'j.json');
  writeJson(f, { a: [1, 2] });
  assert.equal(fs.readFileSync(f, 'utf8'), '{\n  "a": [\n    1,\n    2\n  ]\n}');
  writeJson(f, { a: [1, 2] }, 0);
  assert.equal(fs.readFileSync(f, 'utf8'), '{"a":[1,2]}');
});

test('a failure leaves the old file whole and no temp file: the target is a folder', () => {
  const f = path.join(dir, 'taken');
  fs.mkdirSync(f);
  fs.writeFileSync(path.join(f, 'inside.txt'), 'keep');
  assert.throws(() => writeAtomic(f, 'new'));
  assert.equal(fs.readFileSync(path.join(f, 'inside.txt'), 'utf8'), 'keep');
  assert.ok(!names().some((n) => n.endsWith('.tmp')), names().join(','));
});

test('an unwritable temp file (the folder is a file) throws and leaves nothing', () => {
  const blocker = path.join(dir, 'blocker');
  fs.writeFileSync(blocker, 'a file where a folder should be');
  assert.throws(() => writeAtomic(path.join(blocker, 'x.txt'), 'data'));
  assert.equal(fs.readFileSync(blocker, 'utf8'), 'a file where a folder should be');
});

test('many writes in a row, to one file and to many, all land', () => {
  const f = path.join(dir, 'busy.txt');
  for (let i = 0; i < 200; i++) writeAtomic(f, 'v' + i);
  assert.equal(fs.readFileSync(f, 'utf8'), 'v199');
  for (let i = 0; i < 50; i++) writeAtomic(path.join(dir, 'many-' + i), String(i));
  assert.equal(names().filter((n) => n.startsWith('many-')).length, 50);
  assert.ok(!names().some((n) => n.endsWith('.tmp')));
});

test('jsonStore: read through a cache that knows when the file changed, and for another path', () => {
  const a = path.join(dir, 'store-a.json'), b = path.join(dir, 'store-b.json');
  let current = a, reloads = 0;
  const store = jsonStore(() => current, () => { reloads++; });
  assert.deepEqual(store.load(), {}, 'a missing file is empty');
  assert.equal(reloads, 1);
  store.save({ k: 1 });
  assert.deepEqual(store.load(), { k: 1 });
  assert.equal(reloads, 1, 'what was just saved is not read again');
  const first = store.load();
  assert.equal(store.load(), first, 'the same object comes back while the file is as it was');
  // an edit from outside is seen
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
  fs.writeFileSync(a, JSON.stringify({ k: 2 }));
  fs.utimesSync(a, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
  assert.deepEqual(store.load(), { k: 2 });
  assert.equal(reloads, 2);
  // another path is another file
  current = b;
  assert.deepEqual(store.load(), {});
  store.save({ other: true });
  current = a;
  assert.deepEqual(store.load(), { k: 2 });
  // damaged, or not an object
  fs.writeFileSync(a, '{ not json');
  fs.utimesSync(a, new Date(Date.now() + 9000), new Date(Date.now() + 9000));
  assert.deepEqual(store.load(), {});
  fs.writeFileSync(a, '[1,2]');
  fs.utimesSync(a, new Date(Date.now() + 12000), new Date(Date.now() + 12000));
  assert.deepEqual(store.load(), {}, 'a list is no store (the callers keep keys in it)');
});

test('cleanup', () => { fs.rmSync(dir, { recursive: true, force: true }); });
