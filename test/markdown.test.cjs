'use strict';
// The chat markdown renderer, loaded the way the window loads it (a plain script that
// stamps window.ZMD) and checked for the markup it must and must not produce.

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
const out = (s) => md.render(s);

test('paragraphs, emphasis and inline code', () => {
  assert.match(out('Hello **world** and *soft* and `x = 1`.'), /<b>world<\/b>/);
  assert.match(out('Hello **world** and *soft* and `x = 1`.'), /<i>soft<\/i>/);
  assert.match(out('`a < b`'), /<code class="md-ic">a &lt; b<\/code>/);
  assert.match(out('~~gone~~'), /<del>gone<\/del>/);
});

test('raw HTML never becomes markup', () => {
  const html = out('<img src=x onerror=alert(1)> and <script>bad()</script>');
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<script>'));
  assert.match(html, /&lt;script&gt;/);
});

test('links keep safe protocols and drop the rest', () => {
  const ok = out('[Anthropic](https://example.com/a?b=1&c=2)');
  assert.match(ok, /href="https:\/\/example\.com\/a\?b=1&amp;c=2"/);
  assert.match(ok, /rel="noreferrer noopener"/);
  const bad = out('[click](javascript:alert(1))');
  assert.ok(!bad.includes('href="javascript'), 'javascript: must not become a link');
  assert.match(bad, /click/);
});

test('a local path link becomes a file chip', () => {
  const html = out('See [report.md](out/report.md).');
  assert.match(html, /class="md-file"/);
  assert.match(html, /data-path="C:\\ws\\out\\report.md"/);
  assert.match(html, /report\.md/);
  assert.match(html, /MD/);
});

test('images resolve against the workspace', () => {
  assert.match(out('![shot](img/a.png)'), /src="zenith:\/\/local\/\?p=C%3A%5Cws%5Cimg%5Ca\.png"/);
  assert.match(out('![](https://x.dev/a.png)'), /src="https:\/\/x\.dev\/a\.png"/);
});

test('headings, rules, quotes', () => {
  assert.match(out('## Plan'), /<h2 class="md-h md-h2">Plan<\/h2>/);
  assert.match(out('---'), /<hr class="md-hr">/);
  assert.match(out('> note\n> more'), /<blockquote class="md-q"><p class="md-p">note<br>more<\/p><\/blockquote>/);
});

test('lists nest, count and tick', () => {
  const nested = out('- a\n  - b\n  - c\n- d');
  assert.match(nested, /<ul class="md-list"><li class="md-li">a<ul class="md-list">/);
  assert.equal((nested.match(/<li class="md-li">/g) || []).length, 4);
  const ordered = out('1. one\n2. two');
  assert.match(ordered, /<ol class="md-list">/);
  const tasks = out('- [x] done\n- [ ] open');
  assert.match(tasks, /<span class="md-task on"/);
  assert.match(tasks, /<span class="md-task"/);
  // the brain's todo lists use three more marks: being worked on, blocked, dropped
  const marks = out('- [/] doing @m1\n- [!] stuck → blocked: no network\n- [-] gone\n- [ ] open');
  assert.match(marks, /<span class="md-task doing"[^>]*><\/span>doing @m1/);
  assert.match(marks, /<span class="md-task blocked"[^>]*><\/span>stuck/);
  assert.match(marks, /<span class="md-task dropped"[^>]*><\/span>gone/);
  assert.equal((marks.match(/md-li-task/g) || []).length, 4);
});

test('tables with alignment and column names for the stacked view', () => {
  const html = out('| Name | Cost |\n| :--- | ---: |\n| Zen | 3 |');
  assert.match(html, /<table class="md-table">/);
  assert.match(html, /<th style="text-align:left">Name<\/th>/);
  assert.match(html, /<td data-label="Cost" style="text-align:right">3<\/td>/);
});

test('a numbered run and a checklist side by side stay separate lists', () => {
  const html = out('1. one\n2. two\n- [x] done\n- [ ] open');
  assert.match(html, /<ol class="md-list"><li class="md-li">one<\/li><li class="md-li">two<\/li><\/ol>/);
  assert.match(html, /<ul class="md-list"><li class="md-li md-li-task">/);
  assert.ok(!/3\. /.test(html), 'no third numbered item');
});

test('code fences copy, escape and highlight', () => {
  const html = out('```js\nconst a = "<b>";\n```');
  assert.match(html, /class="md-copy"/);
  assert.match(html, /&lt;b&gt;/);
  assert.ok(!html.includes('"<b>"'));
  assert.match(html, /tk-k/);
  const plain = out('```\nraw & text\n```');
  assert.match(plain, /raw &amp; text/);
});

test('an unclosed fence stays readable while streaming', () => {
  const html = out('```js\nconst a = 1');
  assert.ok(!html.includes('md-dg'));
  assert.match(html, /const a = 1/);
});

test('diagram fences keep their source for the painter', () => {
  const html = out('```mindmap\nZen\n  Team\n    Build\n```');
  assert.match(html, /data-dg="mindmap"/);
  assert.match(html, /<pre class="md-dg-src" hidden>Zen\n  Team\n    Build<\/pre>/);
  const flow = out('```flow\na[start] --> b[end]\n```');
  assert.match(flow, /data-dg="flow"/);
  const bars = out('```bars\nFast: 12\nSlow: 3\n```');
  assert.match(bars, /data-dg="bars"/);
});

test('diff fences mark added and removed lines', () => {
  const html = out('```diff\n-a\n+b\n```');
  assert.match(html, /class="dl del"/);
  assert.match(html, /class="dl add"/);
});

test('a bare URL is linked once, punctuation outside', () => {
  const html = out('See https://example.com/x.');
  assert.equal((html.match(/<a class="md-a"/g) || []).length, 1);
  assert.match(html, /\.<\/p>/);
});

test('empty and plain text stay harmless', () => {
  assert.equal(out(''), '<div class="md"></div>');
  assert.match(out('just words'), /just words/);
});

// What a model does to its own reply must still read as Markdown (a reply drawn as raw `##` and `**` is the failure).
test('a reply that is wholly one markdown fence is shown as the document, not as its source', () => {
  const html = out('```markdown\n# Mindmap\n## Branch\n- **leaf** one\n```');
  assert.match(html, /<h1 class="md-h md-h1">Mindmap<\/h1>/);
  assert.match(html, /<h2 class="md-h md-h2">Branch<\/h2>/);
  assert.match(html, /<b>leaf<\/b> one/);
  assert.ok(!html.includes('md-code'));
  // while it streams the fence is not closed yet, and the same holds
  assert.match(out('```md\n# Mindmap\n## Branch\n- **leaf**'), /<h2 class="md-h md-h2">Branch<\/h2>/);
  assert.equal(out('```markdown'), '<div class="md"></div>');
  // a longer outer fence keeps a code block inside it a code block
  assert.match(out('````markdown\n## Inside\n```js\nlet x = 1;\n```\n````'), /<h2 class="md-h md-h2">Inside<\/h2>[\s\S]*md-code/);
});

test('a markdown fence inside a longer reply stays a code box, and a note keeps its own fences', () => {
  const longer = out('Here is the file:\n\n```markdown\n# T\n**b**\n```\n\nDone.');
  assert.match(longer, /data-lang="markdown"/);
  assert.ok(!longer.includes('<h1'));
  assert.match(out('```markdown\n# T\n```\n\nDone.'), /data-lang="markdown"/);
  const note = md.render('```markdown\n# T\n```', { obsidian: true, wiki: true });
  assert.match(note, /data-lang="markdown"/);
  assert.ok(!note.includes('<h1'));
});

test('a reply written with a literal backslash-n becomes lines; one in a sentence stays', () => {
  const html = out('Line one\\n\\n## Title\\n\\n**bold** text\\n- a\\n- b');
  assert.match(html, /<h2 class="md-h md-h2">Title<\/h2>/);
  assert.match(html, /<li class="md-li">b<\/li>/);
  assert.ok(!html.includes('\\n'));
  assert.match(out('Type \\n for a new line.'), /Type \\n for a new line\./);
  // a text that has real lines is never rewritten
  assert.match(out('Type \\n and \\n again\nsecond line'), /\\n and \\n again/);
});

test('a heading indented up to three spaces is a heading; a reply indented as one block is dedented', () => {
  assert.match(out('   ## Title\n\ntext'), /<h2 class="md-h md-h2">Title<\/h2>/);
  const block = out('  ## Title\n  **bold** and more\n\n  - one\n  - two');
  assert.match(block, /<h2 class="md-h md-h2">Title<\/h2>/);
  assert.match(block, /<b>bold<\/b> and more/);
  assert.match(block, /<li class="md-li">two<\/li>/);
  // a mark that is not a heading stays text
  assert.ok(!out('    ## code-ish\n\ntext').includes('<h2'));
});

test('bold may hold a star or italic and may wrap onto the next line', () => {
  assert.match(out('Price: **5 * 3 = 15** done'), /<b>5 \* 3 = 15<\/b>/);
  assert.match(out('This is **very *important* indeed** really.'), /<b>very <i>important<\/i> indeed<\/b>/);
  assert.match(out('This is **very\nimportant** really.'), /<b>very<br>important<\/b>/);
  assert.equal((out('**a** and **b**').match(/<b>/g) || []).length, 2);
  // two paragraphs never share one bold
  assert.ok(!/<b>[^<]*<\/p>/.test(out('**open\n\nclose**')));
});

test('a <br> in a table cell is a line break; other tags stay text', () => {
  const html = out('| a | b |\n|---|---|\n| x<br>y | z<br/>w |\n');
  assert.match(html, /<td data-label="a">x<br>y<\/td>/);
  assert.match(html, /<td data-label="b">z<br>w<\/td>/);
  const other = out('<details><summary>More</summary></details>');
  assert.ok(!other.includes('<details'));
  assert.match(other, /&lt;details&gt;/);
});
