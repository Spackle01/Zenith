'use strict';
// Portions: which files are the items of a job, which already have their output, how the rest is cut, what a worker is told.
// (The workers themselves, and the lead's tool, are in test/harness.test.cjs section A8.)

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const portions = require('../app/portions.cjs');

const tree = (files) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-portions-'));
  for (const f of files) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), 'x'); }
  return root;
};

test('items: globs, folders and files are expanded, sorted by number, and what is not work is left out', async () => {
  const root = tree(['a/x 1.png', 'a/x 2.png', 'a/x 10.png', 'b/y.png', 'b/y.txt', 'b/.hidden.png', 'node_modules/z.png', '.zenith/q.png', 'c/readme.md', 'b/Thumbs.db']);
  try {
    const all = await portions.expand(root, ['**/*.png']);
    assert.deepEqual(all.items, ['a/x 1.png', 'a/x 2.png', 'a/x 10.png', 'b/y.png'], 'numbers in names sort as numbers; hidden files, node_modules and .zenith are skipped');
    const mixed = await portions.expand(root, ['a', 'b/y.png', 'c', 'nope/*.png', '*.{md,txt}']);
    assert.deepEqual(mixed.items, ['a/x 1.png', 'a/x 2.png', 'a/x 10.png', 'b/y.png', 'c/readme.md'], 'a folder is every file inside, a file is itself');
    assert.deepEqual(mixed.missing, ['nope/*.png', '*.{md,txt}'], 'a pattern that matches nothing is named');
    const braces = await portions.expand(root, ['b/y.{png,txt}']);
    assert.deepEqual(braces.items, ['b/y.png', 'b/y.txt']);
    const again = await portions.expand(root, ['a/*.png', 'a/x 1.png']);
    assert.equal(again.items.length, 3, 'the same file named twice is one item');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('items: nothing outside the workspace is taken', async () => {
  const root = tree(['a/x.png']);
  try {
    const r = await portions.expand(root, ['../elsewhere/*.png', path.join(os.tmpdir(), 'x.png'), 'a/x.png']);
    assert.deepEqual(r.items, ['a/x.png']);
    assert.equal(r.outside.length, 2);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('output: the file a finished item gets, and which items already have it', () => {
  assert.equal(portions.outputFor('a/b/pic 1.png', '{dir}/{stem}.txt'), 'a/b/pic 1.txt');
  assert.equal(portions.outputFor('top.png', '{dir}/{stem}.txt'), 'top.txt', 'no folder, no leading slash');
  assert.equal(portions.outputFor('a/b.png', 'out/{path}.json'), 'out/a/b.png.json');
  assert.equal(portions.outputFor('a/b.tar.gz', '{name}.md'), 'b.tar.gz.md');
  assert.equal(portions.outputFor('a/b.png', '{ext}/{stem}'), 'png/b');
  assert.equal(portions.checkTemplate('').ok, true, 'no output is allowed: the reports are all there is');
  assert.equal(portions.checkTemplate('result.txt').ok, false, 'one file for every item is refused');
  assert.equal(portions.checkTemplate('../{stem}.txt').ok, false);
  assert.equal(portions.checkTemplate('/tmp/{stem}.txt').ok, false);
  const root = tree(['p/a.png', 'p/a.txt', 'p/b.png', 'p/c.png', 'p/c.txt']);
  try {
    fs.writeFileSync(path.join(root, 'p/c.txt'), '');          // an empty output is not an output
    const st = portions.status(root, ['p/a.png', 'p/b.png', 'p/c.png'], '{dir}/{stem}.txt');
    assert.deepEqual(st.done, ['p/a.png']);
    assert.deepEqual(st.todo, ['p/b.png', 'p/c.png']);
    assert.deepEqual(portions.status(root, ['p/a.png'], '').todo, ['p/a.png'], 'without an output nothing can be checked: everything is to do');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('portions are even and at most per items; per is kept in range', () => {
  assert.deepEqual(portions.split([...Array(45).keys()], 20).map((x) => x.length), [15, 15, 15]);
  assert.deepEqual(portions.split([...Array(41).keys()], 20).map((x) => x.length), [14, 14, 13]);
  assert.deepEqual(portions.split([1, 2, 3], 20).map((x) => x.length), [3]);
  assert.deepEqual(portions.split([], 20), []);
  assert.deepEqual(portions.split([1, 2, 3, 4], 1).map((x) => x.length), [1, 1, 1, 1]);
  const flat = portions.split([...Array(100).keys()], 7).flat();
  assert.deepEqual(flat, [...Array(100).keys()], 'every item once, in order');
  assert.equal(portions.clampPer(undefined), portions.DEFAULT_PER);
  assert.equal(portions.clampPer(500), portions.MAX_PER);
  assert.equal(portions.clampPer(0), portions.DEFAULT_PER);
  assert.equal(portions.clampPer(3), 3);
});

test('a worker is told its items in order, how to work (itself, one at a time, no tools of its own), and how to report', () => {
  const text = portions.brief({ task: 'Look at the picture, write the caption.', items: ['a/1.png', 'a/2.png'], n: 2, of: 5, output: '{dir}/{stem}.txt', goal: 'Every picture has a caption.' });
  assert.match(text, /^# Your portion: 2 of 5 \(2 items\)/);
  assert.match(text, /The job: Every picture has a caption\./);
  assert.match(text, /What to do with each item:\nLook at the picture, write the caption\./);
  assert.match(text, /write its output \(\{dir\}\/\{stem\}\.txt\)/);
  assert.match(text, /do not write scripts, measure, count or build a tool, list or system/);
  assert.match(text, /never write an output you did not earn/);
  assert.match(text, /"done X of 2"[^]*"SKIPPED <item> - <reason>"/);
  assert.match(text, /Your items:\n- a\/1\.png\n- a\/2\.png$/);
});
