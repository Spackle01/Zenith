'use strict';

// Generates differential corpus (>= 220 cases) from Zenith's reference Node modules
// into ./corpus/parity.jsonl for `cargo test --test corpus_parity`.

const fs = require('fs');
const path = require('path');

const appDir = path.resolve(__dirname, '../../../../app');
const outDir = path.join(__dirname, 'corpus');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'parity.jsonl');

const textutil = require(path.join(appDir, 'textutil.cjs'));
const changes = require(path.join(appDir, 'changes.cjs'));
const patch = require(path.join(appDir, 'harness/patch.cjs'));
const automations = require(path.join(appDir, 'automations.cjs'));
const validate = require(path.join(appDir, 'studios/design/validate.cjs'));
const brand = require(path.join(appDir, 'studios/design/brand-engine.cjs'));
const engine = require(path.join(appDir, 'engine.cjs'));
const projects = require(path.join(appDir, 'projects.cjs'));
const brain = require(path.join(appDir, 'brain.cjs'));

const cases = [];
function add(op, params, expected, mode = 'exact') {
  cases.push({ id: cases.length + 1, op, params, expected, mode });
}

// 1. textutil cases (empty, emojis, surrogate boundary, BOM, UTF-16 LE/BE, NUL bytes)
const textInputs = [
  ['', null],
  ['   hello   world\t\n  ', null],
  ['hello    world from zenith rust', 12],
  ['singleword', 5],
  ['αβγδεζηθικλμ', 6],
  ['line1\nline2\t  line3', 100],
  ['   only spaces   ', 1],
  ['alpha beta gamma delta epsilon', 18],
  ['über café naïve résumé', 14],
  ['CJK 中文测试 日本語 한국어', 8],
];
for (const [text, maxChars] of textInputs) {
  add('core.one_line', maxChars == null ? { text } : { text, maxChars }, textutil.oneLine(text, maxChars || undefined));
}
for (const [text, maxChars] of [['', 10], ['abc', 3], ['abcdef', 3], ['日本語テスト', 3], ['\n  keep\nlines ', 6], ['exact5', 5], ['1234567890', 0]]) {
  add('core.clip', { text, maxChars }, textutil.clip(text, maxChars));
}
for (const [text, maxChars] of [['  a   b   c  ', 3], ['', 5], ['日本語   漢字', 5], ['foo\r\nbar\nbaz', 7], ['trimmed', 20]]) {
  add('core.squash', { text, maxChars }, textutil.squash(text, maxChars));
}
for (const raw of ['', '   ', 'Hello World!', 'Design-System_v2.0', '---weird---name---', 'C++ & Rust / 2026!', '___UPPER___CASE___', 'αβγ ascii']) {
  add('core.slug', { text: raw }, textutil.slug(raw));
}
for (const rel of ['note.md', 'folder/Sub/My Note.md', 'FOLDER/TEST.MD', 'plain-name', 'a/b/c.txt', '']) {
  add('core.name_of', { rel }, textutil.nameOf(rel));
}
for (const ver of ['0.0.33-a', '1.2.0', '2.4.5-b', '1.0.0-alpha']) {
  add('core.shown_version', { version: ver }, textutil.shownVersion(ver));
}
const byteCases = [
  Buffer.from([]),
  Buffer.from('hello utf8 😀\nline2', 'utf8'),
  Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from('bom-utf8', 'utf8')]),
  Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from('utf16-le\r\nok', 'utf16le')]),
  Buffer.from([0xFE, 0xFF, 0x00, 0x48, 0x00, 0x69]),
  Buffer.from([0x61, 0x00, 0x62, 0x63]), // binary with NUL byte
  Buffer.from([0xC3, 0x28]), // invalid utf8 sequence
];
for (const buf of byteCases) {
  add('core.decode_text', { bytesBase64: buf.toString('base64') }, textutil.decodeText(buf));
}

// 2. diff / lines_of / countOps / unified cases (>= 35 cases)
const diffPairs = [
  ['', ''],
  ['', 'a\nb\n'],
  ['a\nb\n', ''],
  ['same\nline\n', 'same\nline\n'],
  ['a\nb\nc\n', 'a\nx\nc\n'],
  ['1\n2\n3\n4\n5', '1\n2b\n3\n5\n6'],
  ['line1\r\nline2\r\n', 'line1\r\nline2-edit\r\nline3\r\n'],
  ['repeat\nrepeat\nrepeat\n', 'repeat\nchanged\nrepeat\n'],
  ['emoji 😀\nnext', 'emoji 🚀\nnext\nadded'],
  ['\n\n\n', '\nx\n\n'],
];
for (let i = 0; i < 4; i++) {
  const blockA = Array.from({ length: 15 + i * 5 }, (_, k) => `row-${k}-${i}`).join('\n');
  const blockB = Array.from({ length: 15 + i * 5 }, (_, k) => (k % 4 === 1 ? `mod-${k}` : `row-${k}-${i}`)).join('\n');
  diffPairs.push([blockA, blockB]);
}
for (const [textA, textB] of diffPairs) {
  const la = changes.linesOf(textA);
  const lb = changes.linesOf(textB);
  add('vcs.changes.lines_of', { text: textA }, la);
  add('vcs.changes.lines_of', { text: textB }, lb);
  const ops = changes.diffOps(la, lb);
  const rustOps = ops.map(([kind, line]) => ({ kind, line }));
  add('vcs.changes.count_ops', { ops: rustOps }, changes.countOps(ops));
  add('vcs.changes.unified', { ops: rustOps, context: 2, maxLines: 120 }, changes.unified(ops, 2, 120));
}

// 3. patch parse + applyHunks + targets (including Unicode punctuation pass!)
const patchSamples = [
  {
    patch: "*** Begin Patch\n*** Add File: a.txt\n+one\n+two\n*** End Patch",
    src: null,
  },
  {
    patch: "apply_patch <<'EOF'\n*** Begin Patch\n*** Add File: nested/file.js\n+export const x = 1;\n*** Delete File: old.js\n*** End Patch\nEOF",
    src: null,
  },
  {
    patch: "*** Begin Patch\n*** Update File: demo.ts\n@@ function greet() {\n-  return \"hello\";\n+  return \"hi\";\n*** End Patch",
    src: "function greet() {\n  return \"hello\";\n}\n",
  },
  {
    patch: "*** Begin Patch\n*** Update File: crlf.ts\n@@\n-const msg = \u201CZenith \u2014 Rust\u201D;\n+const msg = \"Zenith - Rust\";\n*** End Patch",
    src: "const a = 1;\r\nconst msg = \"Zenith - Rust\";\r\n",
  },
  {
    patch: "*** Begin Patch\n*** Update File: eof.txt\n@@\n-last\n+final\n*** End of File\n*** End Patch",
    src: "first\nmiddle\nlast",
  },
  {
    patch: "*** Begin Patch\n*** Update File: multi.py\n@@\n-a = 1\n+a = 2\n@@\n-b = 1\n+b = 3\n*** End Patch",
    src: "a = 1\nx = 0\ny = 0\nb = 1\n",
  },
  {
    patch: "*** Begin Patch\n*** Update File: rename.txt\n*** Move to: moved.txt\n@@\n old\n+new line\n*** End Patch",
    src: "old\n",
  },
  {
    patch: "*** Begin Patch\n*** Update File: blankctx.txt\n@@\n top\n \n-old\n+new\n*** End Patch",
    src: "top\n\nold\n",
  },
];
for (const sample of patchSamples) {
  const parsed = patch.parse(sample.patch);
  const ops = parsed.ops || parsed;
  add('codex.patch.targets', { text: sample.patch }, patch.targets(sample.patch));
  add('codex.patch.parse_summary', { text: sample.patch }, ops.map((o) => o.type));
  if (sample.src !== null) {
    const upd = ops.find((o) => o.type === 'update');
    const applied = patch.applyHunks(sample.src, upd.hunks, 'Update File');
    add('codex.patch.apply_from_raw', { text: sample.src, patch: sample.patch }, applied);
  }
}
for (const badPatch of ['', 'no markers here', '*** Begin Patch\n*** Update File: x\n*** Bad Line\n*** End Patch']) {
  let threw = false;
  try {
    const r = patch.parse(badPatch);
    if (r && r.error) threw = true;
  } catch { threw = true; }
  add('codex.patch.parse_error', { text: badPatch }, threw);
}

// 4. codex.history normalize + size_chars + compact + retry
const histSamples = [
  [{ role: 'system', content: 'sys' }],
  [{ role: 'system', content: 's' }, { role: 'user', content: 'hi' }, { role: 'tool', tool_call_id: 'orphan_1', content: 'drop me' }],
  [
    { role: 'system', content: 's' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read', arguments: '{}' } }] },
    { role: 'user', content: 'interrupt' },
  ],
  [
    { role: 'system', content: 's' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'ok' },
    { role: 'tool', tool_call_id: 'dangling', content: 'stale' },
  ],
];
for (const msgs of histSamples) {
  const cloned = JSON.parse(JSON.stringify(msgs));
  const normalized = engine.normalizeHistory(cloned);
  add('codex.history.normalize', { messages: msgs }, normalized);
  add('codex.history.size_chars', { messages: msgs }, engine.sizeOf(msgs));
}
const nowMs = Date.now();
const futureDate = new Date(nowMs + 42_000).toUTCString();
for (const hdr of [null, '', '0', '5', '1.25', '120', 'not-a-number', futureDate]) {
  const ms = engine.parseRetryAfterMs({ get: (k) => (k.toLowerCase() === 'retry-after' ? hdr : null) });
  add('codex.retry.parse_after_ms', { header: hdr, nowMs }, ms, 'ms_near');
}

// 5. automations.parseSchedule (valid + invalid cadences)
const schedCases = [
  'every 5m check tests',
  'every 2h run audit',
  'every 1d daily summary',
  '--changes every 30m update changelog',
  '--write hourly check lint',
  'daily 09:00 send report',
  'daily at 23:45 backup',
  'every 1m too fast',
  'every 40d too slow',
  'daily 25:00 bad hour',
  'missing prompt',
  'every 15m',
  'bogus syntax',
];
for (const text of schedCases) {
  const res = automations.parseSchedule(text);
  add('knowledge.automations.parse_schedule', { text }, res && res.error ? res : { ok: true, ...res });
}

// 6. brain & projects helpers
for (const rawName of ['', '   ', '.', '..', 'CON', 'My  Brain!!', 'work/notes', 'a'.repeat(80), 'Research.']) {
  add('knowledge.projects.clean_name', { raw: rawName }, projects.cleanName(rawName));
  add('knowledge.brain.validate_name', { raw: rawName }, brain.brainName(rawName));
}
for (const fn of [
  ['note.md', 'note.md'],
  ['notes', 'notes.md'],
  ['folder/sub/note', 'folder/sub/note.md'],
  ['../escape', null],
  ['/leading/slash', 'leading/slash.md'],
  ['a\\b\\c.md', 'a/b/c.md'],
  ['CON/note.md', null],
  ['nul', null],
]) {
  add('knowledge.brain.safe_note_rel', { raw: fn[0] }, fn[1]);
}

// 7. validate.cjs (validateDesignMd & validateHtmlArtifact)
const designMdSamples = [
  '',
  '# Too short\n## Color\n#112233',
  `## Context\nPrecision UI for telemetry operators.\n## Color\n#0a0b0d #e11d48 --bg: #0a0b0d;\n## Typography\nSpace Grotesk\n## Spacing\n8px grid\n## Components\nButtons Cards\n## Motion\n200ms cubic-bezier\n## Voice\nTerse direct copy\n## Anti-Patterns\nAvoid gradients.\n${'extra tokens --t1: 1; '.repeat(45)}`,
  `## Overview\nApp\n## Palette\n#6366f1 #ffffff\n${'filler text '.repeat(90)}`,
];
for (const source of designMdSamples) {
  add('studios.validate.design_md', { source }, validate.validateDesignMd(source));
}
const htmlSamples = [
  ['<div><h1>Ok</h1></div>', 'html'],
  ['<style>:root { --bg: #111; } .btn { color: red; </style><main><h1>Real Product</h1><button>Open</button></main>', 'html'],
  ['<script>const x = 1;</script><section><h2>Header</h2><button>Go</button></section>', 'html'],
  ['<script>unclosed', 'html'],
  ['<section><div class="slide"><h2>Slide 1</h2></div></section>', 'slides'],
  ['<div><h1>Lorem ipsum dolor ✨</h1></div>', 'html'],
];
for (const [html, requestedKind] of htmlSamples) {
  add('studios.validate.html', { html, requestedKind }, validate.validateHtmlArtifact(html, { kind: requestedKind }));
}

// 8. brand_engine.cjs
for (const hex of ['#000000', '#ffffff', '#e11d48', '#2563eb', '#16a34a', '#f59e0b', '#abc']) {
  add('studios.brand.generate_ladder', { baseHex: hex }, brand.generateLadder(hex));
  add('studios.brand.contrast_ratio', { a: hex, b: '#ffffff' }, brand.contrastRatio(hex, '#ffffff'), 'float_near');
  add('studios.brand.contrast_ratio', { a: hex, b: '#000000' }, brand.contrastRatio(hex, '#000000'), 'float_near');
}
for (const seedArgs of [
  { name: 'Zenith', tagline: 'Fast', url: 'https://zenith.dev', colors: ['#e11d48', '#111827'], fonts: ['Inter', 'JetBrains Mono'] },
  { name: '', tagline: '', url: '', colors: ['#00ff88'], fonts: [], scheme: 'dark', radius: 12, spaceUnit: 8 },
  { name: 'TECTONIC', colors: ['#ff3b1d', '#f5f2eb'], fonts: ['Anton', 'Space Mono'], scheme: 'light' },
]) {
  const seed = brand.buildSeed(seedArgs);
  add('studios.brand.build_seed', seedArgs, seed);
  add('studios.brand.build_variables_css', { seed }, brand.buildVariablesCss(seed));
}
const scrapeSample = `<html><head><title>Brand Studio</title></head><style>body{font-family:"Space Grotesk",sans-serif;color:#111111;background:#f4f4f0;border-radius:12px;}.cta{background:#e11d48;color:#ffffff;border-radius:8px;}</style></html>`;
add('studios.brand.scrape', { src: scrapeSample, baseUrl: 'https://example.com' }, brand.scrapeCssAndHtml(scrapeSample, 'https://example.com'));

// Write corpus file
fs.writeFileSync(outFile, cases.map((c) => JSON.stringify(c)).join('\n') + '\n', 'utf8');
console.log(`Wrote ${cases.length} differential corpus cases to ${outFile}`);
