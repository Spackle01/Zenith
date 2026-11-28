'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const patch = require('../app/harness/patch.cjs');
const { createFsTools } = require('../app/harness/fs-tools.cjs');

const P = (...lines) => ['*** Begin Patch', ...lines, '*** End Patch'].join('\n');

test('parse: add, update with a move, delete, in one patch', () => {
  const r = patch.parse(P('*** Add File: docs/new.md', '+# New', '+', '+text', '*** Update File: src/a.js', '*** Move to: src/b.js', '@@ function f()', ' keep', '-old', '+new', '*** Delete File: gone.txt'));
  assert.equal(r.error, undefined);
  assert.deepEqual(r.ops[0], { type: 'add', path: 'docs/new.md', lines: ['# New', '', 'text'] });
  assert.equal(r.ops[1].moveTo, 'src/b.js');
  assert.deepEqual(r.ops[1].hunks, [{ header: 'function f()', eof: false, lines: [{ t: ' ', s: 'keep' }, { t: '-', s: 'old' }, { t: '+', s: 'new' }] }]);
  assert.deepEqual(r.ops[2], { type: 'delete', path: 'gone.txt' });
});

test('parse: a heredoc wrapper, CRLF, blank lines around, an empty line as blank context', () => {
  const wrapped = "apply_patch <<'EOF'\r\n\r\n*** Begin Patch\r\n*** Update File: a.txt\r\n one\r\n\r\n-two\r\n+TWO\r\n*** End Patch\r\nEOF\r\n";
  const r = patch.parse(wrapped);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.ops[0].hunks[0].lines, [{ t: ' ', s: 'one' }, { t: ' ', s: '' }, { t: '-', s: 'two' }, { t: '+', s: 'TWO' }]);
});

test('parse: what is wrong with a patch is said', () => {
  assert.match(patch.parse('*** Update File: a\n').error, /must start with/);
  assert.match(patch.parse('*** Begin Patch\n*** Update File: a\n').error, /must end with/);
  assert.match(patch.parse(P()).error, /changes nothing/);
  assert.match(patch.parse(P('hello')).error, /not a file header/);
  assert.match(patch.parse(P('*** Add File: a', 'no plus')).error, /every line starts with "\+"/);
  assert.match(patch.parse(P('*** Update File: a', '?weird')).error, /starts with something other/);
  assert.match(patch.parse(P('*** Update File: a')).error, /changes nothing/);
});

test('applyHunks: replaces, adds and removes by context', () => {
  const text = 'a\nb\nc\nd\ne\n';
  assert.equal(patch.applyHunks(text, [{ header: '', eof: false, lines: [{ t: ' ', s: 'b' }, { t: '-', s: 'c' }, { t: '+', s: 'C' }, { t: '+', s: 'C2' }, { t: ' ', s: 'd' }] }], 'x').text, 'a\nb\nC\nC2\nd\ne\n');
  assert.equal(patch.applyHunks(text, [{ header: '', eof: false, lines: [{ t: '-', s: 'a' }] }], 'x').text, 'b\nc\nd\ne\n');
});

test('applyHunks: several parts apply in order, later parts after earlier ones', () => {
  const text = 'x\nrepeat\ny\nrepeat\nz\n';
  const r = patch.applyHunks(text, [
    { header: '', eof: false, lines: [{ t: '-', s: 'repeat' }, { t: '+', s: 'FIRST' }] },
    { header: '', eof: false, lines: [{ t: '-', s: 'repeat' }, { t: '+', s: 'SECOND' }] },
  ], 'x');
  assert.equal(r.text, 'x\nFIRST\ny\nSECOND\nz\n');
});

test('applyHunks: "@@ line" says where to look, and lines to add alone go after it or at the end', () => {
  const text = 'function one() {\n  return 1\n}\nfunction two() {\n  return 1\n}\n';
  const r = patch.applyHunks(text, [{ header: 'function two() {', eof: false, lines: [{ t: '-', s: '  return 1' }, { t: '+', s: '  return 2' }] }], 'x');
  assert.equal(r.text, 'function one() {\n  return 1\n}\nfunction two() {\n  return 2\n}\n');
  assert.equal(patch.applyHunks('a\nb\n', [{ header: 'a', eof: false, lines: [{ t: '+', s: 'after a' }] }], 'x').text, 'a\nafter a\nb\n');
  assert.equal(patch.applyHunks('a\nb\n', [{ header: '', eof: false, lines: [{ t: '+', s: 'last' }] }], 'x').text, 'a\nb\nlast\n');
  assert.match(patch.applyHunks('a\n', [{ header: 'no such line', eof: false, lines: [{ t: '+', s: 'x' }] }], 'File').error, /File: the line "no such line"/);
});

test('applyHunks: spaces at the end of a line and indentation do not stop a match; the new lines are as written', () => {
  assert.equal(patch.applyHunks('one  \ntwo\n', [{ header: '', eof: false, lines: [{ t: '-', s: 'one' }, { t: '+', s: 'ONE' }] }], 'x').text, 'ONE\ntwo\n');
  assert.equal(patch.applyHunks('\t\tdeep()\nnext\n', [{ header: '', eof: false, lines: [{ t: '-', s: 'deep()' }, { t: '+', s: '  shallow()' }] }], 'x').text, '  shallow()\nnext\n');
});

test('applyHunks: a file with CRLF stays CRLF, a file without a final newline stays without', () => {
  assert.equal(patch.applyHunks('a\r\nb\r\nc\r\n', [{ header: '', eof: false, lines: [{ t: '-', s: 'b' }, { t: '+', s: 'B' }] }], 'x').text, 'a\r\nB\r\nc\r\n');
  assert.equal(patch.applyHunks('a\nb', [{ header: '', eof: false, lines: [{ t: '-', s: 'b' }, { t: '+', s: 'B' }] }], 'x').text, 'a\nB');
});

test('applyHunks: a part that is not in the file is an error that names the lines it looked for', () => {
  const r = patch.applyHunks('a\nb\n', [{ header: '', eof: false, lines: [{ t: '-', s: 'not there' }, { t: '+', s: 'x' }] }], 'Update File: f.txt');
  assert.match(r.error, /Update File: f\.txt: part 1 of 1 does not match the file/);
  assert.match(r.error, /"not there"/);
});

test('applyHunks: end of file anchors the match at the end', () => {
  const text = 'end\nmiddle\nend\n';
  assert.equal(patch.applyHunks(text, [{ header: '', eof: true, lines: [{ t: '-', s: 'end' }, { t: '+', s: 'THE END' }] }], 'x').text, 'end\nmiddle\nTHE END\n');
});

test('targets: every path, the new files with their text, a move with both', () => {
  assert.deepEqual(patch.targets(P('*** Add File: n.txt', '+a', '+b', '*** Update File: u.txt', '*** Move to: v.txt', ' x', '*** Delete File: d.txt')), [
    { path: 'n.txt', content: 'a\nb' }, { path: 'u.txt' }, { path: 'v.txt' }, { path: 'd.txt' },
  ]);
  assert.deepEqual(patch.targets('garbage'), []);
});

/* ---------- the tool ---------- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-patch-'));
const ws = path.join(tmp, 'ws');
fs.mkdirSync(ws, { recursive: true });
const wrote = [];
const tools = createFsTools({ getRoot: () => ws, beforeWrite: async (abs) => { wrote.push(path.relative(ws, abs).split(path.sep).join('/')); } });
const run = (text) => tools.call('a1', 'apply_patch', { patch: text });
const put = (rel, text) => { const f = path.join(ws, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const get = (rel) => { try { return fs.readFileSync(path.join(ws, rel), 'utf8'); } catch (e) { return null; } };

test('the tool is in the file tools\' list', () => {
  const d = tools.defs.find((x) => x.name === 'apply_patch');
  assert.ok(d && d.parameters.required.includes('patch'));
});

test('one patch adds, updates, moves and deletes, and says what it did', async () => {
  put('src/app.js', 'const a = 1\nconst b = 2\nconst c = 3\n');
  put('old/name.txt', 'move me\n');
  put('trash.txt', 'one\ntwo\n');
  wrote.length = 0;
  const out = await run(P(
    '*** Add File: docs/new.md', '+# New', '+text',
    '*** Update File: src/app.js', '@@', ' const a = 1', '-const b = 2', '+const b = 22', '+const b2 = 23',
    '*** Update File: old/name.txt', '*** Move to: moved/name.txt',
    '*** Delete File: trash.txt',
  ));
  assert.equal(typeof out, 'string', JSON.stringify(out));
  assert.match(out, /^Applied the patch to 4 files:/);
  assert.match(out, /Added docs\/new\.md \(2 lines\)/);
  assert.match(out, /Updated src\/app\.js \(\+2 −1\)/);
  assert.match(out, /Moved old\/name\.txt to moved\/name\.txt \(\+0 −0\)/);
  assert.match(out, /Deleted trash\.txt \(2 lines\)/);
  assert.equal(get('docs/new.md'), '# New\ntext\n');
  assert.equal(get('src/app.js'), 'const a = 1\nconst b = 22\nconst b2 = 23\nconst c = 3\n');
  assert.equal(get('old/name.txt'), null);
  assert.equal(get('moved/name.txt'), 'move me\n');
  assert.equal(get('trash.txt'), null);
  assert.deepEqual(wrote.slice().sort(), ['docs/new.md', 'moved/name.txt', 'old/name.txt', 'src/app.js', 'trash.txt'], 'the changes card was told before each file was written');
});

test('nothing changes when one part does not fit', async () => {
  put('keep/a.txt', 'alpha\nbeta\n');
  const out = await run(P('*** Add File: keep/new.txt', '+x', '*** Update File: keep/a.txt', '-no such line', '+z'));
  assert.match(out.error, /Update File: keep\/a\.txt: part 1 of 1 does not match the file.*Nothing was changed\./);
  assert.equal(get('keep/a.txt'), 'alpha\nbeta\n');
  assert.equal(get('keep/new.txt'), null, 'the new file was not made either');
});

test('refusals: an existing file added, a missing file updated, the same file twice, a move onto a file, a folder, an outside path', async () => {
  put('r/exists.txt', 'x\n'); put('r/other.txt', 'y\n');
  assert.match((await run(P('*** Add File: r/exists.txt', '+z'))).error, /already exists; use Update File/);
  assert.match((await run(P('*** Update File: r/missing.txt', '-a', '+b'))).error, /No such file: r\/missing\.txt/);
  assert.match((await run(P('*** Update File: r/exists.txt', '-x', '+1', '*** Delete File: r/exists.txt'))).error, /changes r\/exists\.txt twice/);
  assert.match((await run(P('*** Update File: r/exists.txt', '*** Move to: r/other.txt'))).error, /Move to: r\/other\.txt already exists/);
  assert.match((await run(P('*** Delete File: r'))).error, /Not a file: r/);
  assert.match((await run(P('*** Add File: ../outside.txt', '+x'))).error, /outside the workspace/);
  assert.equal(get('r/exists.txt'), 'x\n');
  assert.match((await run('')).error, /^apply_patch failed: patch is required .*use write .* or targeted edit calls instead\.$/);
  assert.match((await run('not a patch')).error, /must start with.*Nothing was changed/);
});

test('a binary file and a CRLF file', async () => {
  fs.mkdirSync(path.join(ws, 'b'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'b', 'pic.bin'), Buffer.from([1, 2, 0, 3]));
  assert.match((await run(P('*** Update File: b/pic.bin', '-a', '+b'))).error, /binary file/);
  put('b/win.txt', 'one\r\ntwo\r\n');
  await run(P('*** Update File: b/win.txt', '-two', '+TWO'));
  assert.equal(get('b/win.txt'), 'one\r\nTWO\r\n');
});

test('the agent may edit a file right after patching it, without reading it again', async () => {
  put('chain/a.txt', 'x\n');
  await run(P('*** Update File: chain/a.txt', '-x', '+y'));
  const r = await tools.call('a1', 'edit', { path: 'chain/a.txt', old_string: 'y', new_string: 'z' });
  assert.match(String(r), /^Edited chain\/a\.txt/, JSON.stringify(r));
  assert.equal(get('chain/a.txt'), 'z\n');
});

test('cleanup', () => { fs.rmSync(tmp, { recursive: true, force: true }); });
