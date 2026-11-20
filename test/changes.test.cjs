'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ch = require('../app/changes.cjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-changes-'));
const put = (rel, text) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const rm = (rel) => fs.rmSync(path.join(tmp, rel), { force: true });
// a time that cannot be the one of the first write, whatever the clock resolution of the disk
const touch = (abs, secondsAhead = 5) => { const t = new Date(Date.now() + secondsAhead * 1000); fs.utimesSync(abs, t, t); };

// the length of the longest common subsequence, the slow textbook way
function lcs(a, b) {
  const t = Array.from({ length: a.length + 1 }, () => new Int32Array(b.length + 1));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) t[i][j] = a[i - 1] === b[j - 1] ? t[i - 1][j - 1] + 1 : Math.max(t[i - 1][j], t[i][j - 1]);
  return t[a.length][b.length];
}
const rebuild = (ops, keep) => ops.filter((o) => o[0] === ' ' || o[0] === keep).map((o) => o[1]);

test('the diff of two line lists is minimal and rebuilds both sides (random inputs)', () => {
  let seed = 12345;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let round = 0; round < 400; round++) {
    const a = Array.from({ length: rnd(14) }, () => 'l' + rnd(5));
    const b = Array.from({ length: rnd(14) }, () => 'l' + rnd(5));
    const ops = ch.diffOps(a, b);
    assert.deepEqual(rebuild(ops, '-'), a, 'old side ' + JSON.stringify([a, b]));
    assert.deepEqual(rebuild(ops, '+'), b, 'new side ' + JSON.stringify([a, b]));
    const { add, del } = ch.countOps(ops);
    const common = lcs(a, b);
    assert.equal(add, b.length - common, 'added ' + JSON.stringify([a, b]));
    assert.equal(del, a.length - common, 'removed ' + JSON.stringify([a, b]));
  }
});

test('a small edit in a big file costs a small diff', () => {
  const a = Array.from({ length: 20000 }, (_, i) => 'line ' + i);
  const b = a.slice(); b[10000] = 'changed'; b.splice(15000, 0, 'inserted');
  const t0 = Date.now();
  const { add, del } = ch.countOps(ch.diffOps(a, b));
  assert.deepEqual({ add, del }, { add: 2, del: 1 });
  assert.ok(Date.now() - t0 < 1500, 'took ' + (Date.now() - t0) + ' ms');
});

test('two files with nothing in common are taken as replaced whole', () => {
  const a = Array.from({ length: 3000 }, (_, i) => 'a' + i), b = Array.from({ length: 3000 }, (_, i) => 'b' + i);
  const { add, del } = ch.countOps(ch.diffOps(a, b));
  assert.deepEqual({ add, del }, { add: 3000, del: 3000 });
});

test('the unified diff has hunk headers, context and a cap', () => {
  const a = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  const b = a.slice(); b[1] = 'TWO'; b[8] = 'NINE';
  const text = ch.unified(ch.diffOps(a, b), 1);
  assert.equal(text, ['@@ -1,3 +1,3 @@', ' one', '-two', '+TWO', ' three', '@@ -8,3 +8,3 @@', ' eight', '-nine', '+NINE', ' ten'].join('\n'));
  const wide = ch.unified(ch.diffOps([], Array.from({ length: 500 }, (_, i) => 'n' + i)), 2, 50);
  assert.equal(wide.split('\n').length, 51);
  assert.match(wide, /@@ … \d+ more lines @@$/);
  assert.equal(ch.unified([]), '');
});

test('line endings: CRLF files count lines like LF files', () => {
  assert.deepEqual(ch.linesOf('a\r\nb\r\n'), ['a', 'b']);
  assert.deepEqual(ch.linesOf('a\nb'), ['a', 'b']);
  assert.deepEqual(ch.linesOf(''), []);
});

test('a tracker reports what the file tools wrote, with counts and a diff', async () => {
  const keep = put('p1/a.txt', 'one\ntwo\nthree\n');
  const root = path.join(tmp, 'p1');
  const t = new ch.Tracker(root);
  await t.snap;
  t.record(keep, 'one\ntwo\nthree\n');
  fs.writeFileSync(keep, 'one\nTWO\nthree\nfour\n');
  const fresh = path.join(root, 'sub', 'new.js');
  t.record(fresh, null);
  fs.mkdirSync(path.dirname(fresh), { recursive: true });
  fs.writeFileSync(fresh, 'a\nb\n');
  const r = await t.finish();
  assert.equal(r.files.length, 2);
  const a = r.files.find((f) => f.path === 'a.txt'), n = r.files.find((f) => f.path === 'sub/new.js');
  assert.deepEqual([a.status, a.add, a.del], ['modified', 2, 1]);
  assert.match(a.diff, /-two\n\+TWO/);
  assert.deepEqual([n.status, n.add, n.del], ['added', 2, 0]);
  assert.equal(r.more, 0);
});

test('only the first write of a file counts as its "before"', async () => {
  const f = put('p2/a.txt', 'v1\n');
  const t = new ch.Tracker(path.join(tmp, 'p2'));
  await t.snap;
  t.record(f, 'v1\n'); fs.writeFileSync(f, 'v2\n');
  t.record(f, 'v2\n'); fs.writeFileSync(f, 'v3\n');
  const r = await t.finish();
  assert.equal(r.files.length, 1);
  assert.match(r.files[0].diff, /-v1\n\+v3/);
});

test('a file written back as it was, and one made and removed again, are no change', async () => {
  const f = put('p3/a.txt', 'same\n');
  const t = new ch.Tracker(path.join(tmp, 'p3'));
  await t.snap;
  t.record(f, 'same\n'); fs.writeFileSync(f, 'other\n'); fs.writeFileSync(f, 'same\n'); touch(f);
  const tmpf = path.join(tmp, 'p3', 'scratch.txt');
  t.record(tmpf, null); fs.writeFileSync(tmpf, 'x'); fs.rmSync(tmpf);
  const r = await t.finish();
  assert.deepEqual(r.files, []);
});

test('a file that is deleted is listed with the lines it had', async () => {
  const f = put('p4/gone.txt', 'a\nb\nc\n');
  const t = new ch.Tracker(path.join(tmp, 'p4'));
  await t.snap;
  t.record(f, 'a\nb\nc\n'); fs.rmSync(f);
  const r = await t.finish();
  assert.deepEqual(r.files.map((x) => [x.path, x.status, x.add, x.del]), [['gone.txt', 'deleted', 0, 3]]);
});

test('what a shell command did is found by comparing the folder: added, changed and deleted, without counts when unknown', async () => {
  put('p5/keep.txt', 'k'); const edited = put('p5/edit.txt', 'old'); put('p5/del.txt', 'bye');
  const t = new ch.Tracker(path.join(tmp, 'p5'));
  await t.snap;
  fs.writeFileSync(edited, 'new, longer'); touch(edited);
  rm('p5/del.txt');
  put('p5/made.txt', 'x\ny\nz\n');
  const r = await t.finish();
  const row = (p) => r.files.find((f) => f.path === p);
  assert.deepEqual(r.files.map((f) => f.path), ['del.txt', 'edit.txt', 'made.txt']);
  assert.deepEqual([row('edit.txt').status, row('edit.txt').add, row('edit.txt').del], ['modified', null, null]);
  assert.deepEqual([row('made.txt').status, row('made.txt').add, row('made.txt').del], ['added', 3, 0]);
  assert.equal(row('del.txt').status, 'deleted');
});

test('dependencies, version control and the brain vault are not listed, a file tool\'s write there is', async () => {
  const t = new ch.Tracker(path.join(tmp, 'p6'));
  fs.mkdirSync(path.join(tmp, 'p6'), { recursive: true });
  await t.snap;
  put('p6/node_modules/x/index.js', 'x'); put('p6/.git/HEAD', 'x'); put('p6/Brains/b/n.md', 'x'); put('p6/dist/out.js', 'x');
  const viaTool = path.join(tmp, 'p6', 'dist', 'bundle.js');
  t.record(viaTool, null); fs.writeFileSync(viaTool, 'bundle\n');
  const r = await t.finish();
  assert.deepEqual(r.files.map((f) => f.path), ['dist/bundle.js']);
});

test('a path outside the folder is listed by its full path', async () => {
  const outside = put('elsewhere/note.txt', 'old\n');
  const t = new ch.Tracker(path.join(tmp, 'p7'));
  fs.mkdirSync(path.join(tmp, 'p7'), { recursive: true });
  await t.snap;
  t.record(outside, 'old\n'); fs.writeFileSync(outside, 'new\n');
  const r = await t.finish();
  assert.equal(r.files.length, 1);
  assert.ok(r.files[0].path.endsWith('elsewhere/note.txt') && path.isAbsolute(r.files[0].path.replace(/\//g, path.sep)));
});

test('a big or binary file is listed without counts', async () => {
  const bin = put('p8/pic.bin', Buffer.from([1, 2, 0, 3]).toString('latin1'));
  const t = new ch.Tracker(path.join(tmp, 'p8'));
  await t.snap;
  t.record(bin, undefined); fs.writeFileSync(bin, Buffer.from([9, 0, 9]));
  const r = await t.finish();
  assert.deepEqual([r.files[0].status, r.files[0].add, r.files[0].del], ['modified', null, null]);
});

test('textBefore: text, null for a missing file, undefined for a binary one', async () => {
  const f = put('p9/a.txt', 'hi'), b = path.join(tmp, 'p9', 'b.bin');
  fs.writeFileSync(b, Buffer.from([0, 1, 2]));
  assert.equal(await ch.textBefore(f), 'hi');
  assert.equal(await ch.textBefore(path.join(tmp, 'p9', 'none')), null);
  assert.equal(await ch.textBefore(b), undefined);
});

test('the module-level tracker: begin, record, end', async () => {
  assert.equal(ch.recording(), false);
  const f = put('p10/a.txt', 'x\n');
  const t = ch.begin(path.join(tmp, 'p10'));
  assert.equal(ch.recording(), true);
  ch.record(f, 'x\n'); fs.writeFileSync(f, 'y\n');
  const r = await t.finish();
  assert.equal(r.files.length, 1);
  ch.end(t);
  assert.equal(ch.recording(), false);
  ch.record(f, 'z'); // no tracker: nothing happens and nothing throws
});

test('a folder with no root lists nothing and does not throw', async () => {
  const t = new ch.Tracker(null);
  assert.deepEqual(await t.finish(), { files: [], more: 0 });
});

test('cleanup', () => { fs.rmSync(tmp, { recursive: true, force: true }); });
