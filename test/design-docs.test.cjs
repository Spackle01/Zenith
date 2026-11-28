'use strict';

// design-docs.cjs reads a DESIGN.md: front matter tokens, sections, do's and don'ts, and the brief a prompt carries.
// The second half checks every document the app ships with it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const D = require('../app/design-docs.cjs');

const SAMPLE = [
  '---',
  'version: 1',
  'name: Sample',
  'description: A sample system.',
  'colors:',
  '  ink: "#111111"',
  '  paper: "#fafafa"',
  '  accent: "{colors.ink}"',
  'typography:',
  '  body:',
  '    fontFamily: "\'Inter\', sans-serif"',
  '    fontSize: 16px',
  '    fontWeight: 400',
  '    lineHeight: 1.5',
  'rounded:',
  '  md: 8px',
  'spacing:',
  '  unit: 4px',
  'shadows:',
  '  card: 0 1px 2px {colors.ink}',
  '---',
  '# Sample',
  '',
  '## Overview',
  '',
  'A **calm** system with `one` accent.',
  '',
  '## Components',
  '',
  '### Button',
  '',
  '```css',
  '# not a heading',
  '.btn { color: red; }',
  '```',
  '',
  '## Do\'s and Don\'ts',
  '',
  '### Do',
  '',
  '- Use `{colors.ink}` for text.',
  '- Do keep it flat.',
  '',
  '### Don\'t',
  '',
  '- Do not round corners.',
  '- Don\'t add a second accent.',
  '- Never blur.',
  '- Gradients are out.',
  '',
].join('\n');

test('parse splits the front matter from the body and survives a missing or broken one', () => {
  const p = D.parse(SAMPLE);
  assert.equal(p.front.name, 'Sample');
  assert.equal(p.front.colors.ink, '#111111');
  assert.match(p.body, /^# Sample/);
  assert.deepEqual(D.parse('# Just a body').front, {});
  assert.equal(D.parse('# Just a body').body, '# Just a body');
  assert.deepEqual(D.parse('---\n: : bad: [\n---\nbody').front, {});
  assert.deepEqual(D.parse(null), { front: {}, body: '' });
  assert.equal(D.parse('\uFEFF---\nname: x\n---\nbody').front.name, 'x');
});

test('outline lists headings and ignores the ones inside code fences', () => {
  const heads = D.outline(D.parse(SAMPLE).body);
  assert.deepEqual(heads.map((h) => h.title), ['Sample', 'Overview', 'Components', 'Button', "Do's and Don'ts", 'Do', "Don't"]);
  assert.ok(!heads.some((h) => /not a heading/.test(h.title)));
});

test('section returns one section with what is inside it, by whole or partial title', () => {
  const body = D.parse(SAMPLE).body;
  const comp = D.section(body, 'components');
  assert.match(comp, /### Button/);
  assert.match(comp, /\.btn \{ color: red; \}/);
  assert.ok(!/Do's and Don'ts/.test(comp));
  assert.match(D.section(body, 'overv'), /calm/);
  assert.equal(D.section(body, 'nothing'), null);
  assert.equal(D.section(body, ''), null);
});

test('tokensCss makes custom properties and resolves {group.name} references', () => {
  const css = D.tokensCss(D.parse(SAMPLE).front);
  assert.match(css, /^:root \{/);
  assert.match(css, /--color-ink: #111111;/);
  assert.match(css, /--color-accent: var\(--color-ink\);/);
  assert.match(css, /--radius-md: 8px;/);
  assert.match(css, /--space-unit: 4px;/);
  assert.match(css, /--shadow-card: 0 1px 2px var\(--color-ink\);/);
  assert.match(css, /\/\* type body: 'Inter', sans-serif 16px 400 \/1\.5 \*\//);
  assert.equal(D.tokensCss({}), ':root {\n\n}');
  assert.ok(D.tokensCss(D.parse(SAMPLE).front, { max: 2 }).split('\n').length <= 4);
});

test('rules separates do from don\'t however the line starts', () => {
  const r = D.rules(D.parse(SAMPLE).body);
  assert.deepEqual(r.dos, ['Use var(--color-ink) for text.', 'keep it flat.']);
  assert.deepEqual(r.donts, ['round corners.', 'add a second accent.', 'blur.', 'Gradients are out.']);
  assert.deepEqual(D.rules('# nothing here'), { dos: [], donts: [] });
});

test('brief carries tokens, the idea and the rules within its limit', () => {
  const b = D.brief({}, SAMPLE);
  assert.match(b, /^Tokens \(/);
  assert.match(b, /--color-paper: #fafafa;/);
  assert.match(b, /The idea: A calm system with one accent\./);
  assert.match(b, /Do:\n- Use var\(--color-ink\) for text\./);
  assert.match(b, /Don't:\n- round corners\./);
  const short = D.brief({}, SAMPLE, 300);
  assert.ok(short.length <= 300);
  assert.match(short, /^Tokens/);
  assert.ok(D.brief({}, '# nothing').length > 0);
});

/* ---------- what ships ---------- */

const APP = path.join(__dirname, '..', 'app');
const lib = JSON.parse(fs.readFileSync(path.join(APP, 'designs', 'library.json'), 'utf8'));
const SYSTEMS = ['arwes', 'neobrutalism', 'swiss-grid', 'liquid-glass', '98css', 'nes-css', 'tuicss', 'wired-elements', 'ascii-ui', 'clay', 'frontend-slides', 'system-css', 'braun-te', 'eink-paper', 'editorial-serif', 'bauhaus', 'oled-workstation', 'void-minimal', 'modern-nordic', 'kinetic-type', 'cyber-phosphor', 'terracotta-warm', 'dose'];

test('the library holds the twenty-three design systems and the slide templates, and nothing of the old catalog', () => {
  assert.equal(lib.version, 2);
  assert.deepEqual(lib.systems.map((d) => d.id), SYSTEMS);
  assert.ok(lib.templates.length >= 30);
  assert.ok(!fs.existsSync(path.join(APP, 'designs', 'skills.json')));
  const ids = new Set();
  for (const d of [...lib.systems, ...lib.templates]) {
    assert.ok(!ids.has(d.id), 'duplicate id ' + d.id);
    ids.add(d.id);
  }
});

test('every shipped design has a document that parses, tokens, rules, a brief that fits and a picture', () => {
  for (const d of [...lib.systems, ...lib.templates]) {
    assert.match(d.doc, /^(systems|templates)\/[a-z0-9-]+\/design\.md$/, d.id);
    const md = fs.readFileSync(path.join(APP, 'designs', d.doc), 'utf8');
    const p = D.parse(md);
    assert.ok(p.front.name, d.id + ' has a name in its front matter');
    assert.ok(Object.keys(p.front.colors || {}).length >= 3, d.id + ' has colours');
    assert.match(D.tokensCss(p.front), /--color-/, d.id);
    const r = D.rules(p.body);
    assert.ok(r.dos.length >= 3 && r.donts.length >= 3, d.id + ' has do and don\'t');
    assert.ok(D.section(p.body, 'overview'), d.id + ' has an overview');
    assert.ok(d.brief.length > 300 && d.brief.length <= 3800, d.id + ' brief ' + d.brief.length);
    assert.equal(d.brief, D.brief(d, md), d.id + ' brief is the one the document makes');
    assert.ok(fs.existsSync(path.join(APP, 'renderer', d.image)), d.id + ' picture');
    assert.ok(d.source && d.license && d.credit, d.id + ' credits its source');
  }
});

test('every shipped design has a small cover for the pane rows (144 px, a few KB)', () => {
  const dir = path.join(APP, 'renderer', 'designs', 'thumbs');
  for (const d of [...lib.systems, ...lib.templates]) {
    const file = path.join(dir, d.id + '.jpg');
    assert.ok(fs.existsSync(file), d.id + ' thumb');
    const buf = fs.readFileSync(file);
    assert.equal(buf[0], 0xff, d.id + ' is a jpeg');
    assert.equal(buf[1], 0xd8, d.id + ' is a jpeg');
    assert.ok(buf.length < 12000, d.id + ' thumb is small (' + buf.length + ')');
    assert.ok(buf.length < fs.statSync(path.join(APP, 'renderer', d.image)).size, d.id + ' thumb is smaller than the cover');
    // the width sits in the first SOF segment
    let i = 2, w = 0;
    while (i < buf.length) { if (buf[i] !== 0xff) { i++; continue; } const m = buf[i + 1]; if (m >= 0xc0 && m <= 0xc3) { w = buf.readUInt16BE(i + 7); break; } i += 2 + buf.readUInt16BE(i + 2); }
    assert.equal(w, 144, d.id + ' thumb width');
  }
});

test('every design system carries component CSS and markup an agent can use, and every template its html', () => {
  for (const d of lib.systems) {
    const body = D.parse(fs.readFileSync(path.join(APP, 'designs', d.doc), 'utf8')).body;
    const comp = D.section(body, 'components');
    assert.ok(comp && /```css/.test(comp), d.id + ' has component css');
    if (d.id !== 'frontend-slides') assert.ok(/```html/.test(comp) && /class="btn btn-primary"/.test(comp), d.id + ' has markup');
  }
  for (const d of lib.templates) {
    assert.ok(d.files.includes('template.html') && d.files.includes('design.md'), d.id);
    assert.ok(fs.statSync(path.join(APP, 'designs', 'templates', d.id, 'template.html')).size > 2000, d.id);
  }
});

test('the real values are in the documents: Swiss vermilion, NeoBrutalist lime, 98.css teal, TuiCss cobalt, Arwes cyan', () => {
  const read = (id) => fs.readFileSync(path.join(APP, 'designs', 'systems', id, 'design.md'), 'utf8');
  assert.match(read('swiss-grid'), /#e63922/i);
  assert.match(read('neobrutalism'), /#b8ff57/i);
  assert.match(read('98css'), /#008080/i);
  assert.match(read('tuicss'), /#0000a8/i);
  assert.match(read('arwes'), /hsl\(180/);
  assert.match(read('ascii-ui'), /#c91468/i);
  assert.match(read('frontend-slides'), /1920/);
  assert.match(read('system-css'), /#000000/);
  assert.match(read('braun-te'), /#ff4d00/i);
  assert.match(read('eink-paper'), /#f2efe4/i);
  assert.match(read('editorial-serif'), /#8b261d/i);
  assert.match(read('bauhaus'), /#1d4ed8/i);
  assert.match(read('oled-workstation'), /#4c8bf5/i);
  assert.match(read('void-minimal'), /#000000/);
  assert.match(read('modern-nordic'), /#3f6212/i);
  assert.match(read('kinetic-type'), /#3b28ff/i);
  assert.match(read('cyber-phosphor'), /#ffb000/i);
  assert.match(read('terracotta-warm'), /#c2410c/i);
});
