'use strict';

// The small text helpers that many modules share (app/textutil.cjs).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const t = require('../app/textutil.cjs');

test('oneLine: white space collapsed, trimmed, cut with an ellipsis when n is given', () => {
  assert.equal(t.oneLine('  a \n\t b   c '), 'a b c');
  assert.equal(t.oneLine(null), '');
  assert.equal(t.oneLine(undefined, 5), '');
  assert.equal(t.oneLine('abcdef', 4), 'abc…');
  assert.equal(t.oneLine('abcd', 4), 'abcd', 'exactly n is not cut');
  assert.equal(t.oneLine('ab cdef', 4), 'ab…', 'no space left dangling before the ellipsis');
  assert.equal(t.oneLine(42), '42');
});

test('clip: cut with an ellipsis, white space kept', () => {
  assert.equal(t.clip('abcdef', 3), 'abc…');
  assert.equal(t.clip('abc', 3), 'abc');
  assert.equal(t.clip('a\n\nb', 10), 'a\n\nb');
  assert.equal(t.clip(null, 3), '');
  assert.equal(t.clip(12345, 2), '12…');
});

test('squash: one line, cut hard (no ellipsis)', () => {
  assert.equal(t.squash('  a   b  c ', 3), 'a b');
  assert.equal(t.squash('abcdef', 4), 'abcd');
  assert.equal(t.squash(null, 4), '');
  assert.equal(t.squash('a\nb', 100), 'a b');
});

test('lazy: loaded once, when first used, and what it returned stays', () => {
  let loads = 0;
  const get = t.lazy(() => { loads++; return { n: loads }; });
  assert.equal(loads, 0, 'nothing is loaded by making it');
  const first = get();
  assert.equal(get(), first);
  assert.equal(loads, 1);
  const none = t.lazy(() => undefined);
  assert.equal(none(), undefined);
  let again = 0;
  const falsy = t.lazy(() => { again++; return 0; });
  falsy(); falsy();
  assert.equal(again, 1, 'a value that is falsy is still loaded only once');
});

test('shownVersion: the dash before a letter goes, nothing else changes', () => {
  assert.equal(t.shownVersion('0.0.24-a'), '0.0.24a');
  assert.equal(t.shownVersion('1.2.3'), '1.2.3');
  assert.equal(t.shownVersion('1.2.3-beta.1'), '1.2.3beta.1');
  assert.equal(t.shownVersion('1.2.3-1'), '1.2.3-1', 'a dash before a digit stays');
  assert.equal(t.shownVersion(''), '');
  assert.equal(t.shownVersion(null), '');
});

test('asList, slug, lower, nameOf, isDir', () => {
  assert.deepEqual(t.asList(' a '), ['a']);
  assert.deepEqual(t.asList(['a', ' ', 5, 'b ']), ['a', 'b']);
  assert.deepEqual(t.asList(null), []);
  assert.equal(t.slug('Hello, World! 2'), 'hello-world-2');
  assert.equal(t.slug('--x--'), 'x');
  assert.equal(t.lower('  MiXed '), 'mixed');
  assert.equal(t.nameOf('Notes/Deep/Idea.md'), 'Idea');
  assert.equal(t.nameOf('Idea.MD'), 'Idea');
  assert.equal(t.isDir(os.tmpdir()), true);
  assert.equal(t.isDir(path.join(os.tmpdir(), 'zenith-no-such-folder-' + Date.now())), false);
  assert.equal(t.isDir(__filename), false);
  assert.match(t.clock(), /^\d\d:\d\d$/);
});
