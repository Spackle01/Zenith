'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-agents-md-'));
const home = path.join(tmp, 'home');
process.env.ZENITH_AGENTS_HOME = home;
const md = require('../app/agents-md.cjs');

const put = (rel, text) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const root = path.join(tmp, 'ws');

test('no files, no notes', () => {
  fs.mkdirSync(root, { recursive: true });
  assert.equal(md.projectNotes(root), '');
  assert.equal(md.nestedNotes(root, path.join(root, 'a', 'x.js'), new Set()), '');
  assert.equal(md.projectNotes(null), '');
});

test('the project note: ZENITH.md before AGENTS.md, an empty file is no note', () => {
  put('ws/AGENTS.md', 'Use tabs.');
  assert.match(md.projectNotes(root), /^Project notes \(AGENTS\.md in the workspace\):\nUse tabs\.$/);
  put('ws/ZENITH.md', 'Zenith rules.');
  assert.match(md.projectNotes(root), /ZENITH\.md in the workspace\):\nZenith rules\./);
  put('ws/ZENITH.md', '  \n ');
  assert.match(md.projectNotes(root), /AGENTS\.md in the workspace/);
  fs.rmSync(path.join(root, 'ZENITH.md'));
});

test('the global note comes first and has a budget of its own', () => {
  put('home/AGENTS.md', 'Answer in German.');
  const both = md.projectNotes(root);
  assert.ok(both.indexOf('Global notes') === 0 && both.indexOf('Project notes') > both.indexOf('Answer in German.'), both);
  put('ws/AGENTS.md', 'x'.repeat(md.PROJECT_CHARS + 500));
  const long = md.projectNotes(root);
  assert.ok(long.includes('Answer in German.'), 'a long project note does not push the global one out');
  assert.match(long, /\[… cut at 12000 characters\]/);
  put('ws/AGENTS.md', 'Use tabs.');
  fs.rmSync(path.join(home, 'AGENTS.md'));
  assert.ok(!md.projectNotes(root).includes('Global'));
});

test('a folder below the workspace gives its note to the first file touched in it, once per agent', () => {
  put('ws/src/AGENTS.md', 'src: no default exports.');
  put('ws/src/ui/ZENITH.md', 'ui: components are functions.');
  const seen = new Set();
  const first = md.nestedNotes(root, path.join(root, 'src', 'ui', 'Button.js'), seen);
  assert.match(first, /Notes for src\/ \(AGENTS\.md\):\nsrc: no default exports\./);
  assert.match(first, /Notes for src\/ui\/ \(ZENITH\.md\):\nui: components are functions\./);
  assert.ok(first.indexOf('Notes for src/') < first.indexOf('Notes for src/ui/'), 'outer folder first');
  assert.equal(md.nestedNotes(root, path.join(root, 'src', 'ui', 'Card.js'), seen), '', 'not again');
  assert.equal(md.nestedNotes(root, path.join(root, 'src', 'util.js'), seen), '', 'src was already given');
  // another agent has its own record
  assert.match(md.nestedNotes(root, path.join(root, 'src', 'util.js'), new Set()), /Notes for src\//);
});

test('the workspace folder itself has no nested note (it is in the instructions), nor has a file outside it', () => {
  assert.equal(md.nestedNotes(root, path.join(root, 'index.html'), new Set()), '');
  assert.equal(md.nestedNotes(root, path.join(tmp, 'elsewhere', 'a.txt'), new Set()), '');
  assert.deepEqual(md.foldersBelow(root, path.join(root, 'index.html')), []);
  assert.deepEqual(md.foldersBelow(root, path.join(tmp, 'elsewhere', 'a.txt')), []);
});

test('node_modules and .git are never read for notes', () => {
  put('ws/node_modules/pkg/AGENTS.md', 'ignore me');
  put('ws/.git/AGENTS.md', 'ignore me');
  assert.equal(md.nestedNotes(root, path.join(root, 'node_modules', 'pkg', 'index.js'), new Set()), '');
  assert.equal(md.nestedNotes(root, path.join(root, '.git', 'x'), new Set()), '');
});

test('a nested note is cut at its budget, and one call carries at most three', () => {
  put('ws/big/AGENTS.md', 'y'.repeat(md.NESTED_CHARS + 100));
  const text = md.nestedNotes(root, path.join(root, 'big', 'a.txt'), new Set());
  assert.match(text, /\[… cut at 4000 characters\]/);
  for (const d of ['d1', 'd1/d2', 'd1/d2/d3', 'd1/d2/d3/d4']) put('ws/' + d + '/AGENTS.md', 'note ' + d);
  const deep = md.nestedNotes(root, path.join(root, 'd1', 'd2', 'd3', 'd4', 'f.txt'), new Set());
  assert.equal((deep.match(/Notes for /g) || []).length, 3);
  assert.ok(!deep.includes('note d1/d2/d3/d4'));
});

test('a Byte Order Mark in front of the text is dropped', () => {
  put('ws/bom/AGENTS.md', '﻿hello');
  assert.match(md.nestedNotes(root, path.join(root, 'bom', 'a.txt'), new Set()), /\(AGENTS\.md\):\nhello/);
});

test('cleanup', () => { fs.rmSync(tmp, { recursive: true, force: true }); });
