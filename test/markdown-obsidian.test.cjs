'use strict';
// The renderer's Obsidian reading view (opt-in): callouts, highlights, tags, comments, block ids,
// aliased wiki links and embeds. Without the flag the chat renderer must stay exactly as it was.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'renderer', 'md.js'), 'utf8');
  const ctx = {
    window: {},
    document: { addEventListener() {}, createElement: () => ({ style: {}, setAttribute() {}, append() {}, appendChild() {}, replaceChildren() {}, classList: { add() {} } }) },
    navigator: {},
    setTimeout,
  };
  ctx.window.zenith = undefined;
  vm.createContext(ctx);
  // the page loads dom.js (the shared helpers, the file address among them) before md.js
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app', 'renderer', 'dom.js'), 'utf8'), ctx);
  vm.runInContext(src, ctx);
  ctx.window.ZMD.setWorkspace('C:\\ws');
  return ctx.window.ZMD;
}

const md = load();
const note = (s) => md.render(s, { wiki: true, obsidian: true });

test('a callout has a kind, a title, an icon and a body', () => {
  const html = note('> [!warning] Port is busy\n> Vite moves to 5174.\n> Update [[Stack]].');
  assert.match(html, /<div class="md-callout" data-callout="warning">/);
  assert.match(html, /<span class="md-callout-name">Port is busy<\/span>/);
  assert.match(html, /<svg/);
  assert.match(html, /<div class="md-callout-body">[\s\S]*Vite moves to 5174\./);
  assert.match(html, /class="md-wikilink" data-note="Stack"/);
});

test('callout names fall back to the type, aliases share a kind, unknown types are notes', () => {
  assert.match(note('> [!tip]\n> Short.'), /data-callout="tip"[\s\S]*<span class="md-callout-name">Tip<\/span>/);
  assert.match(note('> [!caution] x\n> y'), /data-callout="warning"/);
  assert.match(note('> [!faq] x\n> y'), /data-callout="question"/);
  assert.match(note('> [!whatever] x\n> y'), /data-callout="note"/);
});

test('a callout can fold, closed with a minus and open with a plus', () => {
  assert.match(note('> [!info]- Hidden\n> text'), /data-fold="closed"[\s\S]*aria-expanded="false"/);
  assert.match(note('> [!info]+ Shown\n> text'), /data-fold="open"[\s\S]*aria-expanded="true"/);
  assert.doesNotMatch(note('> [!info] Plain\n> text'), /data-fold/);
});

test('a plain quote stays a quote', () => {
  const html = note('> just a quote\n> on two lines');
  assert.match(html, /<blockquote class="md-q">/);
  assert.doesNotMatch(html, /md-callout/);
});

test('highlights, tags and comments', () => {
  assert.match(note('A ==marked== word.'), /<mark class="md-mark">marked<\/mark>/);
  assert.match(note('See #area/auth and #todo.'), /<span class="md-tag">#area\/auth<\/span>/);
  assert.match(note('Issue #123 is not a tag.'), /Issue #123 is/);
  assert.doesNotMatch(note('Issue #123 is not a tag.'), /md-tag/);
  assert.doesNotMatch(note('Visible %%hidden%% text.'), /hidden/);
  assert.doesNotMatch(note('Before\n\n%%\nwhole\nblock\n%%\n\nAfter'), /whole|block/);
  assert.match(note('Before\n\n%%\nwhole\nblock\n%%\n\nAfter'), /After/);
});

test('a tag or highlight inside code is left alone', () => {
  const html = note('Run `#todo ==x==` now.');
  assert.match(html, /<code class="md-ic">#todo ==x==<\/code>/);
  assert.doesNotMatch(html, /md-tag|md-mark/);
});

test('block ids are dropped from the text', () => {
  assert.doesNotMatch(note('A paragraph that can be linked to. ^my-block-id'), /my-block-id/);
});

test('wiki links keep the note as the target and show the alias, the heading or the name', () => {
  assert.match(note('[[Refresh tokens|the tokens]]'), /data-note="Refresh tokens">the tokens</);
  assert.match(note('[[Auth#Sessions]]'), /data-note="Auth">Auth &gt; Sessions</);
  assert.match(note('[[Auth^abc123]]'), /data-note="Auth">Auth</);
  assert.match(note('![[Diagram]]'), /class="md-wikilink md-embed" data-note="Diagram"/);
});

test('without the flag the renderer is unchanged', () => {
  const plain = md.render('> [!warning] x\n> y\n\n==m== #tag %%c%%', { wiki: true });
  assert.doesNotMatch(plain, /md-callout|md-mark|md-tag/);
  assert.match(plain, /<blockquote class="md-q">/);
});

// ZMD.split: the blocks render() draws, as ranges of the text, for the live editor
// (the renderer runs in its own context, so what comes back is copied into this one before it is compared)
const plain = (v) => JSON.parse(JSON.stringify(v));
const blocksOf = (s) => plain(md.split(s, { obsidian: true }).map((b) => b.type + ':' + s.slice(b.from, b.to).replace(/\n/g, '|')));

test('split tiles the text: every line is in one block, a blank line is its own block', () => {
  const s = '# Title\n\nFirst line\nsecond line\n\n- a\n- b\n\n> [!tip] Hi\n> body\n\n---\n\n| a | b |\n| -- | -- |\n| 1 | 2 |\n\n```js\nconst x = 1;\n```\n\nend';
  assert.deepStrictEqual(blocksOf(s), [
    'heading:# Title', 'blank:', 'para:First line|second line', 'blank:', 'list:- a|- b', 'blank:',
    'callout:> [!tip] Hi|> body', 'blank:', 'hr:---', 'blank:', 'table:| a | b ||| -- | -- ||| 1 | 2 |', 'blank:',
    'fence:```js|const x = 1;|```', 'blank:', 'para:end',
  ]);
  // the blocks and the newlines between them are the whole text
  const parts = md.split(s, { obsidian: true });
  let rebuilt = '';
  parts.forEach((b, i) => { rebuilt += (i ? '\n' : '') + s.slice(b.from, b.to); });
  assert.strictEqual(rebuilt, s);
});

test('split: an empty text is one blank block, a heading has its level, an open fence runs to the end', () => {
  assert.deepStrictEqual(plain(md.split('', { obsidian: true })), [{ type: 'blank', from: 0, to: 0 }]);
  assert.strictEqual(md.split('### Deep', { obsidian: true })[0].level, 3);
  assert.deepStrictEqual(blocksOf('a\n\n```\nopen\n\nstill code'), ['para:a', 'blank:', 'fence:```|open||still code']);
});

test('split: a list holds its nested and loose items, comments are their own block', () => {
  assert.deepStrictEqual(blocksOf('- a\n  - b\n\n- c\n\ntext'), ['list:- a|  - b||- c', 'blank:', 'para:text']);
  assert.deepStrictEqual(blocksOf('%% hidden\nmore %%\nvisible'), ['comment:%% hidden|more %%', 'para:visible']);
  assert.deepStrictEqual(blocksOf('> quote\n> more'), ['quote:> quote|> more']);
});

test('split and render agree: a block rendered alone is what it is in the whole text', () => {
  const s = '# T\n\npara **bold**\n\n- [ ] one\n- [x] two\n\n> [!note] N\n> body';
  const whole = note(s).replace(/^<div class="md">|<\/div>$/g, '');
  const parts = md.split(s, { obsidian: true }).filter((b) => b.type !== 'blank').map((b) => note(s.slice(b.from, b.to)).replace(/^<div class="md">|<\/div>$/g, ''));
  assert.strictEqual(parts.join(''), whole);
});
