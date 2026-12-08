'use strict';
require('./tmpclean.cjs');

// Tests for enhanced harness capabilities:
// - fs-tools: grep context & files_only, edit diagnostics (nearest line / multi-line), read aliases & sibling hints
// - shell-tools: ANSI/OSC escape & progress-bar cleanup
// - engine: compact() deduplicates superseded read results
// - swarm: mcp__zenith__ prefix normalization & consecutive error streak recovery hint

const { app } = require('electron');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-enh-'));
app.setPath('userData', path.join(tmp, 'userData'));

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { console.log('  ok   ', name); pass++; }
  else { console.error('  FAIL ', name, detail || ''); fail++; }
}

app.whenReady().then(async () => {
  const harness = require('../app/harness/index.cjs');
  const engine = require('../app/engine.cjs');
  const swarm = require('../app/swarm.cjs');
  const workspaceMap = require('../app/workspace-map.cjs');

  const ws = path.join(tmp, 'ws');
  fs.mkdirSync(path.join(ws, 'src'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'src', 'alpha.js'), [
    'const one = 1;',
    'const targetToken = true;',
    'const middle = 3;',
    'const spacer = 4;',
    'const repeated = "abc";',
    'const tail = 6;',
    'const repeatedAgain = "abc";',
    'function findMe() {',
    '  return "targetToken_end";',
    '}',
  ].join('\n') + '\n');
  fs.writeFileSync(path.join(ws, 'src', 'beta.js'), 'const targetToken = false;\n');

  harness.setRoot(ws);
  harness.setAccess('turbo');

  console.log('\n1. fs-tools diagnostics, grep context & files_only, read recovery');

  // grep with files_only
  const gFiles = await harness.call('main', 'grep', { pattern: 'targetToken', files_only: true });
  check('grep files_only returns matching file paths and counts',
    typeof gFiles === 'string' && /src\/alpha\.js \(2 matches\)/.test(gFiles) && /src\/beta\.js \(1 match\)/.test(gFiles), gFiles);

  // grep with context lines
  const gCtx = await harness.call('main', 'grep', { path: 'src/alpha.js', pattern: 'targetToken', context: 1 });
  check('grep context includes before/after lines with - marker and match with :',
    typeof gCtx === 'string' && /1- const one = 1;/.test(gCtx) && /2: const targetToken = true;/.test(gCtx) && /3- const middle = 3;/.test(gCtx) && /--/.test(gCtx) && /9:   return "targetToken_end";/.test(gCtx), gCtx);

  // edit not found -> nearest line hint
  await harness.call('main', 'read', { path: 'src/alpha.js' });
  const editMiss = await harness.call('main', 'edit', { path: 'src/alpha.js', old_string: 'function findMe() {\n  return WRONG;\n}', new_string: 'x' });
  check('edit miss includes nearest matching line preview',
    Boolean(editMiss && editMiss.error) && /The closest lines in the file:/.test(editMiss.error) && /\d+: function findMe/.test(editMiss.error), editMiss);

  // edit multiple matches -> lists line numbers
  const editMulti = await harness.call('main', 'edit', { path: 'src/alpha.js', old_string: '"abc"', new_string: '"xyz"' });
  check('edit multiple matches reports exact 1-based line numbers',
    Boolean(editMulti && editMulti.error) && /lines 5, 7/.test(editMulti.error), editMulti);

  // read miss -> suggests nearby files; @ prefix fallback + start_line/end_line
  const readMiss = await harness.call('main', 'read', { path: 'src/alp.js' });
  check('read ENOENT suggests nearby files in same directory',
    Boolean(readMiss && readMiss.error) && /In src\/:.*alpha\.js/.test(readMiss.error), readMiss);

  const readAlias = await harness.call('main', 'read', { path: '@src/alpha.js', start_line: 2, end_line: 3 });
  check('read strips accidental @ prefix and honors start_line/end_line aliases',
    typeof readAlias === 'string' && /2\tconst targetToken = true;/.test(readAlias) && /3\tconst middle = 3;/.test(readAlias) && !/4\t/.test(readAlias), readAlias);

  // write new file invalidates workspaceMap
  workspaceMap.forget();
  const mapBefore = workspaceMap.map(ws);
  await harness.call('main', 'write', { path: 'src/gamma.js', content: 'export const g = 1;\n' });
  const mapAfter = workspaceMap.map(ws);
  check('writing a new file invalidates cached workspaceMap',
    !/gamma\.js/.test(mapBefore) && /gamma\.js/.test(mapAfter), [mapBefore, mapAfter]);

  console.log('\n2. shell-tools ANSI & spinner cleanup');
  const shOut = await harness.call('main', 'shell', {
    description: 'Emit ANSI colors and carriage return spinner',
    command: 'node -e "process.stdout.write(\'\\x1b[31mERROR\\x1b[0m\\nloading 10%\\rloading 100%\\n\')"',
  });
  check('shell strips ANSI escapes and carriage-return progress overwrites',
    typeof shOut === 'string' && /ERROR/.test(shOut) && !/\x1b/.test(shOut) && !/loading 10%/.test(shOut) && /loading 100%/.test(shOut), shOut);

  console.log('\n3. engine compact() read deduplication');
  const msgs = [
    { role: 'system', content: 'sys' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read', arguments: '{"path":"src/alpha.js"}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'x'.repeat(500) },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c2', type: 'function', function: { name: 'read', arguments: '{"path":"src/alpha.js"}' } }] },
    { role: 'tool', tool_call_id: 'c2', content: 'fresh content' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c3', type: 'function', function: { name: 'read', arguments: '{"path":"src/beta.js"}' } }] },
    { role: 'tool', tool_call_id: 'c3', content: 'beta content' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c4', type: 'function', function: { name: 'read', arguments: '{"path":"src/gamma.js"}' } }] },
    { role: 'tool', tool_call_id: 'c4', content: 'gamma content' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c5', type: 'function', function: { name: 'read', arguments: '{"path":"src/other.js"}' } }] },
    { role: 'tool', tool_call_id: 'c5', content: 'other content' },
  ];
  const compacted = engine.compact(msgs, true);
  check('engine.compact collapses older superseded read of the same file cleanly',
    compacted && /earlier read of src\/alpha\.js superseded later/.test(msgs[2].content) && msgs[4].content === 'fresh content', msgs[2].content);

  console.log('\n4. swarm prefix normalization & consecutive error streak recovery');
  swarm.reset();
  swarm.begin({ group: 'api', provider: 'mock', id: 'm', name: 'Mock' }, () => {}, { solo: true }, new AbortController().signal, 'test');
  const prefRes = await swarm.call('main', 'mcp__zenith__read', { path: 'src/beta.js' });
  check('swarm.call accepts mcp__zenith__ prefixed tool name transparently',
    typeof prefRes === 'string' && /targetToken = false/.test(prefRes), prefRes);

  await swarm.call('main', 'read', { path: 'src/missing1.js' });
  const streak2 = await swarm.call('main', 'read', { path: 'src/missing2.js' });
  check('consecutive same-tool errors emit tactical recovery hint on streak 2',
    Boolean(streak2 && streak2.read_before_you_continue && streak2.read_before_you_continue.some((n) => /Repeated read failure/.test(n))), streak2);

  console.log('\n5. Codex harness integrations (Unicode apply_patch, normalizeHistory, job_input, validate)');
  fs.writeFileSync(path.join(ws, 'src', 'quotes.txt'), 'const title = "Zenith - Alpha";\n');
  const uniPatch = await harness.call('main', 'apply_patch', {
    patch: '*** Begin Patch\n*** Update File: src/quotes.txt\n@@\n-const title = \u201CZenith \u2014 Alpha\u201D;\n+const title = "Zenith - Beta";\n*** End Patch',
  });
  const quotesAfter = fs.readFileSync(path.join(ws, 'src', 'quotes.txt'), 'utf8');
  check('apply_patch 4th pass matches smart quotes and em-dash to ASCII cleanly',
    typeof uniPatch === 'string' && /Applied the patch/.test(uniPatch) && quotesAfter.includes('Zenith - Beta'), [uniPatch, quotesAfter]);

  const rawHist = [
    { role: 'system', content: 'sys' },
    { role: 'tool', tool_call_id: 'orphan-1', content: 'stray' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c_miss', type: 'function', function: { name: 'read', arguments: '{}' } }] },
    { role: 'user', content: 'continue' },
  ];
  const healed = engine.normalizeHistory(rawHist);
  check('engine.normalizeHistory drops orphan tool outputs and fills missing aborted tool responses',
    healed.length === 4 && healed[1].role === 'assistant' && healed[2].role === 'tool' && healed[2].tool_call_id === 'c_miss' && /aborted/.test(healed[2].content), healed);

  const bgJob = await harness.call('main', 'shell', {
    description: 'Interactive echo wait',
    command: 'node -e "process.stdin.setEncoding(\'utf8\'); process.stdin.once(\'data\', d => { console.log(\'GOT:\' + d.trim()); process.exit(0); });"',
    background: true,
  });
  const jobIdMatch = /job (j\d+)/i.exec(String(bgJob || ''));
  const jid = jobIdMatch ? jobIdMatch[1] : '';
  const inOut = jid ? await harness.call('main', 'job_input', { id: jid, chars: 'codex-ping\n', wait_ms: 2000 }) : { error: 'no job id' };
  // a node child can take longer than job_input's 2 s to start on a loaded machine: then its answer comes with the next read
  const later = jid && typeof inOut === 'string' && !/GOT:codex-ping/.test(inOut) ? await harness.call('main', 'job_output', { id: jid, wait_ms: 10000 }) : '';
  check('job_input writes stdin to running background job and collects stdout',
    typeof inOut === 'string' && /GOT:codex-ping/.test(inOut + String(later || '')), [bgJob, inOut, later]);

  // The validator moved to the backend (zenith-studios validate.rs); the old validate.cjs is gone.
  const badCss = require('../app/rust-bridge.cjs').callSync('studios.validate.html', { html: '<html><head><style>.a { color: red;</style></head><body><h1 data-od-id="h">Hi</h1></body></html>' });
  check('Design Studio validator catches unbalanced CSS braces inside <style>',
    !badCss.ok && badCss.errors.some((e) => /Unbalanced CSS braces/.test(e)), badCss);

  swarm.reset();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exitCode = fail ? 1 : 0;
  app.quit();
}).catch((e) => { console.log('  FAIL  the test itself threw: ' + ((e && e.stack) || e)); process.exitCode = 1; app.quit(); });
