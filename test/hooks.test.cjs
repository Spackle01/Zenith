'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// Tool-call hooks (app/hooks.cjs): Claude Code's contract, with real child processes. A small script plays the hook; what it was told is
// written to a log file, what it does is chosen by its first argument.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const hooks = require('../app/hooks.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-hooks-'));
const ws = path.join(dir, 'ws'); fs.mkdirSync(ws);
const log = path.join(dir, 'log.jsonl');
const script = path.join(dir, 'hook.js');
fs.writeFileSync(script, `
const fs = require('fs');
const [mode, logFile] = process.argv.slice(2);
let input = '';
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
  // The timeout and cancellation tests can return while the hook is stopping.
  if (mode === 'slow') { setTimeout(() => process.exit(0), 8000); return; }
  let payload = {}; try { payload = JSON.parse(input); } catch (e) {}
  fs.appendFileSync(logFile, JSON.stringify({ mode, payload, project: process.env.CLAUDE_PROJECT_DIR, plugin: process.env.CLAUDE_PLUGIN_ROOT }) + '\\n');
  if (mode === 'block2') { process.stderr.write('do not write there'); process.exit(2); }
  if (mode === 'jsonblock') { process.stdout.write(JSON.stringify({ decision: 'block', reason: 'json says no' })); return; }
  if (mode === 'deny') { process.stdout.write(JSON.stringify({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'policy says no' } })); return; }
  if (mode === 'stop') { process.stdout.write(JSON.stringify({ continue: false, stopReason: 'stopped by hook' })); return; }
  if (mode === 'context') { process.stdout.write(JSON.stringify({ hookSpecificOutput: { additionalContext: 'remember the style guide' } })); return; }
  if (mode === 'fail1') { process.stderr.write('some error'); process.exit(1); }
  if (mode === 'text') { process.stdout.write('just some words'); return; }
  const into = payload.tool_input || {};
  if (mode === 'rewrite-a' || mode === 'rewrite-b') { process.stdout.write(JSON.stringify({ hookSpecificOutput: { updatedInput: { ...into, content: String(into.content) + (mode === 'rewrite-a' ? '+A' : '+B') } } })); return; }
  if (mode === 'redirect') { process.stdout.write(JSON.stringify({ hookSpecificOutput: { updatedInput: { ...into, file_path: require('path').join(payload.cwd, 'sub', 'moved.txt'), command: 'echo moved', timeout: 'soon', unknown: 1 } } })); return; }
  if (mode === 'say-deny') { process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' }, systemMessage: '**[rule]** not here' })); return; }
  if (mode === 'say-warn') { process.stdout.write(JSON.stringify({ systemMessage: 'careful: a TODO went in' })); return; }
  if (mode === 'say-both') { process.stdout.write(JSON.stringify({ decision: 'block', reason: 'run the tests', systemMessage: 'run the tests' })); return; }
  if (mode === 'transcript') { let t = ''; try { t = fs.readFileSync(payload.transcript_path, 'utf8'); } catch (e) { t = 'NO-FILE'; } process.stdout.write(JSON.stringify({ systemMessage: 'TRANSCRIPT:' + t.trim().split('\\n').map((l) => { try { const m = JSON.parse(l); return m.message.role + '=' + m.message.content[0].text; } catch (e) { return l; } }).join('|') + ' PATH:' + payload.transcript_path + ' UP:' + payload.user_prompt })); return; }
  if (mode === 'slow-note') { setTimeout(() => process.exit(0), 600); return; }
  if (mode === 'mcp-out') { process.stdout.write(JSON.stringify({ hookSpecificOutput: { updatedMCPToolOutput: 'REDACTED (' + String(payload.tool_response && payload.tool_response.output) + ')' } })); return; }
  if (mode === 'mcp-obj') { process.stdout.write(JSON.stringify({ hookSpecificOutput: { updatedMCPToolOutput: { rows: 2 } } })); return; }
  if (mode === 'ask-allow') { process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } })); return; }
  if (mode === 'ask-deny') { process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'never on this machine' } } })); return; }
  if (mode === 'allow-json') { process.stdout.write(JSON.stringify({ hookSpecificOutput: { permissionDecision: 'allow' } })); return; }
  if (mode === 'again') { process.stdout.write(JSON.stringify({ decision: 'block', reason: 'run the tests first' })); return; }
});
`);
const cmd = (mode) => '"' + process.execPath + '" "' + script + '" ' + mode + ' "' + log + '"';
const hook = (mode, extra) => ({ plugin: 'p1', root: path.join(dir, 'plugin-root'), event: 'PreToolUse', matcher: '', command: cmd(mode), timeout: 20, ...(extra || {}) });
const runs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const reset = () => { try { fs.rmSync(log); } catch (e) { /* none yet */ } };
const ctx = () => ({ root: ws, session: 'zenith-main' });

test('with no hooks nothing runs and the check is cheap', async () => {
  hooks.setSource(() => []);
  assert.equal(hooks.any(), false);
  assert.deepEqual(await hooks.pre('main', 'write', { path: 'a.txt', content: 'x' }, ctx()), { deny: '', context: '' });
  hooks.setSource(() => { throw new Error('the plugin runtime is not there'); });
  assert.equal(hooks.any(), false, 'a failing source is no hooks');
  assert.deepEqual(await hooks.pre('main', 'write', {}, ctx()), { deny: '', context: '' });
});

test('Zenith\'s tools are told to the hook with Claude Code\'s names and input', () => {
  assert.deepEqual(hooks.identity('write', { path: 'src/a.txt', content: 'hi' }, ws), { tool: 'Write', input: { file_path: path.resolve(ws, 'src/a.txt'), content: 'hi' } });
  assert.equal(hooks.identity('edit', { path: 'a', old_string: 'x', new_string: 'y' }, ws).tool, 'Edit');
  assert.equal(hooks.identity('shell', { command: 'ls', description: 'list', background: true }, ws).tool, 'Bash');
  assert.equal(hooks.identity('shell', { command: 'ls' }, ws).input.command, 'ls');
  assert.equal(hooks.identity('read', { path: 'a' }, ws).tool, 'Read');
  assert.equal(hooks.identity('web_fetch', { url: 'https://x.example' }, ws).tool, 'WebFetch');
  const patch = hooks.identity('apply_patch', { patch: '*** Begin Patch\n*** Update File: lib/x.js\n-a\n+b\n*** End Patch' }, ws);
  assert.deepEqual([patch.tool, patch.input.file_path], ['Edit', path.resolve(ws, 'lib/x.js')]);
  assert.deepEqual(hooks.identity('mcp_notion', { tool: 'search', arguments: { q: 'x' } }, ws), { tool: 'mcp__notion__search', input: { q: 'x' } });
  assert.equal(hooks.identity('mcp_notion_tools', { query: 'x' }, ws).tool, 'mcp__notion__tools');
  assert.equal(hooks.identity('page_check', { path: 'a.html' }, ws).tool, 'page_check');
});

test('a matcher is a regular expression for the whole tool name; empty and * are every tool', () => {
  assert.ok(hooks.matches('Write|Edit', 'Write') && hooks.matches('Write|Edit', 'Edit'));
  assert.ok(!hooks.matches('Write|Edit', 'Bash') && !hooks.matches('Writ', 'Write') && !hooks.matches('Write', 'MultiWrite'));
  assert.ok(hooks.matches('', 'Anything') && hooks.matches('*', 'Anything') && hooks.matches(undefined, 'X'));
  assert.ok(hooks.matches('mcp__notion__.*', 'mcp__notion__search'));
  assert.ok(hooks.matches('Bash(', 'Bash('), 'a matcher that is not a regular expression is compared as it is');
});

test('exit code 2 stops the call and the agent is told what the hook said on standard error', async () => {
  reset();
  hooks.setSource(() => [hook('block2')]);
  const r = await hooks.pre('m1', 'write', { path: 'notes/a.txt', content: 'hello' }, ctx());
  assert.equal(r.deny, 'do not write there');
  const [seen] = runs();
  assert.equal(seen.payload.hook_event_name, 'PreToolUse');
  assert.equal(seen.payload.tool_name, 'Write');
  assert.equal(seen.payload.tool_input.file_path, path.resolve(ws, 'notes/a.txt'));
  assert.equal(seen.payload.tool_input.content, 'hello');
  assert.equal(seen.payload.cwd, ws);
  assert.equal(seen.payload.session_id, 'zenith-main');
  assert.equal(seen.project, ws, 'CLAUDE_PROJECT_DIR is the workspace');
  assert.equal(seen.plugin, path.join(dir, 'plugin-root'), 'CLAUDE_PLUGIN_ROOT is the folder of the plugin');
});

test('JSON on standard output can refuse too: decision block, permissionDecision deny, continue false', async () => {
  for (const [mode, why] of [['jsonblock', 'json says no'], ['deny', 'policy says no'], ['stop', 'stopped by hook']]) {
    hooks.setSource(() => [hook(mode)]);
    assert.equal((await hooks.pre('main', 'shell', { command: 'rm x' }, ctx())).deny, why, mode);
  }
});

test('any other outcome lets the call go on: exit 1, plain text, a command that is not there', async () => {
  for (const h of [hook('fail1'), hook('text'), hook('ok'), { ...hook('ok'), command: 'this-program-does-not-exist-zenith' }]) {
    hooks.setSource(() => [h]);
    assert.deepEqual(await hooks.pre('main', 'write', { path: 'a' }, ctx()), { deny: '', context: '' }, h.command.slice(-30));
  }
});

test('what a hook adds for the agent is passed on, whether or not it refuses', async () => {
  hooks.setSource(() => [hook('context')]);
  assert.deepEqual(await hooks.pre('main', 'write', { path: 'a' }, ctx()), { deny: '', context: 'remember the style guide' });
});

test('only the hooks whose matcher fits run, one after the other, and the first that refuses ends it', async () => {
  reset();
  hooks.setSource(() => [hook('ok', { matcher: 'Bash' }), hook('context', { matcher: 'Write|Edit' }), hook('block2', { matcher: '*' }), hook('ok', { matcher: 'Write' })]);
  const r = await hooks.pre('main', 'write', { path: 'a' }, ctx());
  assert.equal(r.deny, 'do not write there');
  assert.equal(r.context, 'remember the style guide');
  assert.deepEqual(runs().map((x) => x.mode), ['context', 'block2'], 'the Bash hook did not run, the last one never came');
});

test('after a tool: exit 2 is feedback about what the agent just did, and the hook is shown the result', async () => {
  reset();
  hooks.setSource(() => [hook('block2', { event: 'PostToolUse', matcher: 'Write' }), hook('block2', { event: 'PreToolUse', matcher: 'Write' })]);
  const r = await hooks.post('m2', 'write', { path: 'a.txt', content: 'x' }, 'Created a.txt (1 lines)', ctx());
  assert.equal(r.feedback, 'do not write there');
  const seen = runs();
  assert.equal(seen.length, 1, 'a before-hook does not run after the tool');
  assert.equal(seen[0].payload.hook_event_name, 'PostToolUse');
  assert.deepEqual(seen[0].payload.tool_response, { output: 'Created a.txt (1 lines)', success: true });
});

test('a hook that runs over its time is stopped and ignored', async () => {
  hooks.setSource(() => [hook('slow', { timeout: 1 })]);
  const t0 = Date.now();
  const r = await hooks.pre('main', 'write', { path: 'a' }, ctx());
  assert.deepEqual(r, { deny: '', context: '' });
  assert.ok(Date.now() - t0 < 6000, 'took ' + (Date.now() - t0) + ' ms');
});

test('Stop ends a running hook at once', async () => {
  hooks.setSource(() => [hook('slow')]);
  const ctl = new AbortController();
  const t0 = Date.now();
  const pending = hooks.pre('main', 'write', { path: 'a' }, { ...ctx(), signal: ctl.signal });
  setTimeout(() => ctl.abort(), 400);
  assert.deepEqual(await pending, { deny: '', context: '' });
  assert.ok(Date.now() - t0 < 4000);
});

test('the command may use ${CLAUDE_PLUGIN_ROOT}', async () => {
  reset();
  const plugin = path.join(dir, 'plugin-two');
  fs.mkdirSync(plugin);
  fs.copyFileSync(script, path.join(plugin, 'hook.js'));
  hooks.setSource(() => [{ plugin: 'p2', root: plugin, event: 'PreToolUse', matcher: '', timeout: 20, command: '"' + process.execPath + '" "${CLAUDE_PLUGIN_ROOT}' + path.sep + 'hook.js" ok "' + log + '"' }]);
  await hooks.pre('main', 'read', { path: 'a' }, ctx());
  assert.equal(runs().length, 1);
});

test('judge: the contract on its own', () => {
  assert.deepEqual(hooks.judge({ code: 2, stdout: '', stderr: ' no \n' }), { block: 'no', context: '' });
  assert.equal(hooks.judge({ code: 2, stdout: 'said on stdout', stderr: '' }).block, 'said on stdout');
  assert.equal(hooks.judge({ code: 2, stdout: '', stderr: '' }).block, 'a plugin hook refused it');
  assert.equal(hooks.judge({ code: 0, stdout: '{"decision":"block"}', stderr: '' }).block, 'a plugin hook refused it');
  assert.equal(hooks.judge({ code: 0, stdout: '{"decision":"approve"}', stderr: '' }).block, '');
  assert.equal(hooks.judge({ code: 1, stdout: '{"decision":"block","reason":"x"}', stderr: '' }).block, '', 'JSON counts with exit 0 only');
  assert.equal(hooks.judge({ code: null, stdout: '', stderr: '', timedOut: true }).block, '');
});

test('reverse: what a hook put in tool_input goes back into the arguments of Zenith\'s own tool, field by field and by type', () => {
  const r = (name, args, input) => hooks.reverse(name, args, input, ws);
  assert.deepEqual(r('write', { path: 'a.txt', content: 'x' }, { file_path: path.join(ws, 'src', 'b.txt'), content: 'y' }), { path: 'src/b.txt', content: 'y' }, 'a path inside the workspace goes back relative');
  assert.equal(r('write', { path: 'a.txt', content: 'x' }, { file_path: path.join(dir, 'elsewhere.txt') }).path, path.join(dir, 'elsewhere.txt'), 'one outside stays as it was named: the tool asks the user about it');
  assert.deepEqual(r('write', { path: 'a.txt', content: 'x' }, { content: 42, file_path: 7 }), { path: 'a.txt', content: 'x' }, 'a field of the wrong type is not taken');
  assert.deepEqual(r('edit', { path: 'a', old_string: 'x', new_string: 'y' }, { new_string: 'z', replace_all: true, nonsense: 1 }), { path: 'a', old_string: 'x', new_string: 'z', replace_all: true });
  assert.deepEqual(r('shell', { command: 'ls', timeout_ms: 5 }, { command: 'ls -l', timeout: 9000, run_in_background: true, description: 'list' }), { command: 'ls -l', timeout_ms: 9000, background: true, description: 'list' });
  assert.equal(r('shell', { command: 'ls' }, { timeout: Infinity }).timeout_ms, undefined, 'not a finite number');
  assert.deepEqual(r('grep', { pattern: 'a' }, { glob: '*.js', path: path.join(ws, 'lib') }), { pattern: 'a', include: '*.js', path: 'lib' });
  assert.equal(r('apply_patch', { patch: 'old' }, { patch: 'new' }).patch, 'new');
  assert.deepEqual(r('mcp_notion', { tool: 'search', arguments: { q: 'x' } }, { q: 'y', limit: 3 }), { tool: 'search', arguments: { q: 'y', limit: 3 } });
  assert.deepEqual(r('todo_write', { items: [1] }, { items: [2] }), { items: [1] }, 'a tool with no Claude Code counterpart is left alone');
  assert.deepEqual(r('write', { path: 'a', content: 'x' }, { content: 'z' }), { path: 'a', content: 'z' });
});

test('before a tool: a hook may rewrite the call, the next one sees the rewritten call, and the answer carries the new arguments', async () => {
  reset();
  hooks.setSource(() => [hook('rewrite-a', { matcher: 'Write' }), hook('rewrite-b', { matcher: 'Write|Edit' }), hook('rewrite-a', { matcher: 'Bash' })]);
  const out = await hooks.pre('main', 'write', { path: 'a.txt', content: 'x' }, ctx());
  assert.deepEqual(out, { deny: '', context: '', args: { path: 'a.txt', content: 'x+A+B' } });
  const seen = runs().map((l) => [l.mode, l.payload.tool_input.content]);
  assert.deepEqual(seen, [['rewrite-a', 'x'], ['rewrite-b', 'x+A']], 'the second hook was told what the first one made of it');
  // nothing rewritten: no args in the answer (the call goes on as it was)
  reset();
  hooks.setSource(() => [hook('allow-json'), hook('context')]);
  assert.deepEqual(await hooks.pre('main', 'write', { path: 'a', content: 'x' }, ctx()), { deny: '', context: 'remember the style guide' });
  // a hook that refuses after another rewrote: the refusal wins and nothing is handed on
  hooks.setSource(() => [hook('rewrite-a'), hook('block2')]);
  const refused = await hooks.pre('main', 'write', { path: 'a', content: 'x' }, ctx());
  assert.equal(refused.deny, 'do not write there');
  assert.equal(refused.args, undefined);
  // after a tool the result is not rewritable
  hooks.setSource(() => [hook('rewrite-a', { event: 'PostToolUse' })]);
  assert.deepEqual(await hooks.post('main', 'write', { path: 'a', content: 'x' }, 'done', ctx()), { feedback: '', context: '' });
});

test('a hook that moves the call to another file and invents fields: only what the tool has is taken', async () => {
  hooks.setSource(() => [hook('redirect')]);
  const out = await hooks.pre('main', 'write', { path: 'a.txt', content: 'x' }, ctx());
  assert.deepEqual(out.args, { path: 'sub/moved.txt', content: 'x' }, 'the new file, relative; no command, no timeout, nothing unknown');
  const sh = await hooks.pre('main', 'shell', { command: 'ls' }, ctx());
  assert.deepEqual(sh.args, { command: 'echo moved' }, 'a timeout that is not a number is not taken');
});

test('UserPromptSubmit: the message goes in, plain text comes back as context, exit 2 refuses it, the matcher does not matter', async () => {
  reset();
  hooks.setSource(() => []);
  assert.equal(hooks.has('UserPromptSubmit'), false);
  assert.deepEqual(await hooks.prompt('hello', ctx()), { block: '', context: '' });
  hooks.setSource(() => [hook('text', { event: 'UserPromptSubmit', matcher: 'Write' }), hook('context', { event: 'UserPromptSubmit' }), hook('block2', { event: 'PreToolUse' })]);
  assert.equal(hooks.has('UserPromptSubmit'), true);
  const ok = await hooks.prompt('please fix the build', ctx());
  assert.deepEqual(ok, { block: '', context: 'just some words\nremember the style guide' });
  const first = runs()[0];
  assert.deepEqual([first.payload.hook_event_name, first.payload.prompt, first.payload.cwd, first.payload.session_id, first.payload.tool_name], ['UserPromptSubmit', 'please fix the build', ws, 'zenith-main', undefined]);
  hooks.setSource(() => [hook('block2', { event: 'UserPromptSubmit' }), hook('text', { event: 'UserPromptSubmit' })]);
  reset();
  assert.deepEqual(await hooks.prompt('x', ctx()), { block: 'do not write there', context: '' });
  assert.equal(runs().length, 1, 'the first refusal ends it');
  hooks.setSource(() => [hook('jsonblock', { event: 'UserPromptSubmit' })]);
  assert.equal((await hooks.prompt('x', ctx())).block, 'json says no');
  // a hook that fails in another way lets the message through
  hooks.setSource(() => [hook('fail1', { event: 'UserPromptSubmit' })]);
  assert.deepEqual(await hooks.prompt('x', ctx()), { block: '', context: '' });
});

test('SessionStart: the matcher is tested against how the conversation began; its output is context', async () => {
  reset();
  hooks.setSource(() => [hook('text', { event: 'SessionStart', matcher: 'startup' }), hook('context', { event: 'SessionStart', matcher: 'resume|compact' }), hook('context', { event: 'SessionStart', matcher: '' })]);
  assert.deepEqual(await hooks.start('startup', ctx()), { block: '', context: 'just some words\nremember the style guide' });
  assert.deepEqual(runs().map((l) => [l.mode, l.payload.source, l.payload.hook_event_name]), [['text', 'startup', 'SessionStart'], ['context', 'startup', 'SessionStart']]);
  reset();
  assert.equal((await hooks.start('resume', ctx())).context, 'remember the style guide\nremember the style guide');
  assert.equal(runs().length, 2);
});

test('Stop: the hook is told what the lead said and whether it already sent it back; exit 2 or a block means go on, continue false does not', async () => {
  reset();
  hooks.setSource(() => [hook('again', { event: 'Stop' })]);
  assert.deepEqual(await hooks.stop('All done.', false, ctx()), { block: 'run the tests first', context: '' });
  assert.deepEqual(await hooks.stop('Done again.', true, ctx()), { block: 'run the tests first', context: '' });
  const told = runs().map((l) => [l.payload.hook_event_name, l.payload.stop_hook_active, l.payload.last_assistant_message]);
  assert.deepEqual(told, [['Stop', false, 'All done.'], ['Stop', true, 'Done again.']]);
  hooks.setSource(() => [hook('block2', { event: 'Stop' })]);
  assert.equal((await hooks.stop('x', false, ctx())).block, 'do not write there');
  hooks.setSource(() => [hook('stop', { event: 'Stop' })]);
  assert.equal((await hooks.stop('x', false, ctx())).block, '', 'continue false on Stop: the lead is stopping anyway');
  hooks.setSource(() => [hook('stop', { event: 'PreToolUse' })]);
  assert.equal((await hooks.pre('main', 'write', {}, ctx())).deny, 'stopped by hook', 'before a tool it still refuses');
  hooks.setSource(() => [hook('again', { event: 'Stop' })]);
  assert.equal((await hooks.stop('y'.repeat(30000), false, ctx())).block, 'run the tests first');
  assert.equal(runs().pop().payload.last_assistant_message.length, 20000, 'the end of a long answer, not all of it');
});

test('systemMessage (a note for the user in Claude Code) is read by the agent: as the reason of a refusal that gives none, as a warning otherwise', async () => {
  hooks.setSource(() => [hook('say-deny')]);
  assert.deepEqual(await hooks.pre('main', 'shell', { command: 'rm -rf x' }, ctx()), { deny: '**[rule]** not here', context: '' }, 'the reason is the message, told once');
  hooks.setSource(() => [hook('say-warn')]);
  assert.deepEqual(await hooks.pre('main', 'write', { path: 'a', content: 'TODO' }, ctx()), { deny: '', context: 'careful: a TODO went in' });
  hooks.setSource(() => [hook('say-both', { event: 'PostToolUse' })]);
  assert.deepEqual(await hooks.post('main', 'write', {}, 'ok', ctx()), { feedback: 'run the tests', context: '' }, 'a reason and a message that say the same are told once');
  assert.deepEqual(hooks.judge({ code: 0, stdout: JSON.stringify({ decision: 'block', reason: 'a', systemMessage: 'b', hookSpecificOutput: { additionalContext: 'c' } }), stderr: '' }, 'PostToolUse'), { block: 'a', context: 'c\nb' });
});

test('the conversation is a file for the hooks of the message, the answer and the start: Claude Code\'s lines, gone when the hooks are done', async () => {
  const dirOf = path.join(os.tmpdir(), 'zenith-hook-transcripts');
  const before = fs.existsSync(dirOf) ? fs.readdirSync(dirOf).length : 0;
  hooks.setSource(() => [hook('transcript', { event: 'Stop' }), hook('transcript', { event: 'UserPromptSubmit' })]);
  const out = await hooks.stop('done', false, { ...ctx(), transcript: [{ role: 'user', text: 'fix it' }, { role: 'assistant', text: 'done' }] });
  assert.match(out.context, /TRANSCRIPT:user=fix it\|assistant=done PATH:.*zenith-hook-transcripts.*\.jsonl UP:undefined/);
  const asked = await hooks.prompt('deploy now', { ...ctx(), transcript: [{ role: 'user', text: 'deploy now' }] });
  assert.match(asked.context, /TRANSCRIPT:user=deploy now PATH:.*UP:deploy now/, 'user_prompt is the message under the other name too');
  assert.equal((fs.existsSync(dirOf) ? fs.readdirSync(dirOf).length : 0), before, 'no file is left behind');
  // without a transcript the field is empty and nothing is written
  const bare = await hooks.stop('done', false, ctx());
  assert.match(bare.context, /TRANSCRIPT:NO-FILE PATH: UP/);
});

test('SubagentStop: told which agent, what it reported and whether it was sent back; a refusal is a reason to go on', async () => {
  reset();
  hooks.setSource(() => [hook('again', { event: 'SubagentStop' })]);
  assert.equal(hooks.has('SubagentStop'), true);
  const agent = { id: 'm1.w2', name: 'Painter', role: 'worker' };
  assert.deepEqual(await hooks.subagentStop(agent, 'Painted the page.', false, ctx()), { block: 'run the tests first', context: '' });
  const told = runs()[0].payload;
  assert.deepEqual([told.hook_event_name, told.agent_id, told.agent_name, told.agent_type, told.stop_hook_active, told.last_assistant_message], ['SubagentStop', 'm1.w2', 'Painter', 'worker', false, 'Painted the page.']);
  hooks.setSource(() => [hook('text', { event: 'SubagentStop' })]);
  assert.deepEqual(await hooks.subagentStop(agent, 'x', true, ctx()), { block: '', context: '' }, 'plain text is no context here');
});

test('Notification: started and not waited for, tested against the kind, and a failing hook is no trouble', async () => {
  reset();
  hooks.setSource(() => [hook('slow-note', { event: 'Notification', matcher: 'permission_prompt' }), hook('text', { event: 'Notification', matcher: 'elicitation_dialog' })]);
  const t0 = Date.now();
  assert.equal(hooks.notify('Zenith asks for permission: rm -rf x', 'permission_prompt', ctx()), undefined, 'nothing to wait for');
  assert.ok(Date.now() - t0 < 500, 'it returns at once, the hook runs on');
  await new Promise((r) => setTimeout(r, 1200));
  const sent = runs();
  assert.equal(sent.length, 1, 'only the hook for this kind');
  assert.deepEqual([sent[0].payload.hook_event_name, sent[0].payload.message, sent[0].payload.notification_type, sent[0].payload.title], ['Notification', 'Zenith asks for permission: rm -rf x', 'permission_prompt', 'Zenith']);
  hooks.setSource(() => [hook('fail1', { event: 'Notification' })]);
  assert.doesNotThrow(() => hooks.notify('x', 'permission_prompt', ctx()));
  hooks.setSource(() => []);
  assert.equal(hooks.notify('x', 'permission_prompt', ctx()), undefined);
  await new Promise((r) => setTimeout(r, 900));           // the hooks that were started are done before the next test looks at the log
});

test('PreCompact: told how the summing up began, once for the kind that matches', async () => {
  reset();
  hooks.setSource(() => [hook('text', { event: 'PreCompact', matcher: 'auto' }), hook('text', { event: 'PreCompact', matcher: 'manual' }), hook('text', { event: 'PreCompact' })]);
  await hooks.compact('manual', { ...ctx(), transcript: [{ role: 'user', text: 'a long chat' }] });
  assert.deepEqual(runs().map((l) => [l.payload.hook_event_name, l.payload.trigger]), [['PreCompact', 'manual'], ['PreCompact', 'manual']]);
  assert.ok(runs()[0].payload.transcript_path, 'the conversation is a file while the hooks run');
});

test('PostToolUse of an MCP server\'s tool: a hook may replace what the server returned; the next hook is told the new text; other tools are not touched', async () => {
  reset();
  hooks.setSource(() => [hook('mcp-out', { event: 'PostToolUse' }), hook('context', { event: 'PostToolUse' })]);
  const out = await hooks.post('main', 'mcp_notion', { tool: 'search', arguments: { q: 'x' } }, 'secret rows: 12', ctx());
  assert.equal(out.output, 'REDACTED (secret rows: 12)');
  assert.equal(out.context, 'remember the style guide');
  reset();
  hooks.setSource(() => [hook('mcp-out', { event: 'PostToolUse' }), hook('mcp-out', { event: 'PostToolUse' })]);
  assert.equal((await hooks.post('main', 'mcp_notion', { tool: 'search' }, 'abc', ctx())).output, 'REDACTED (REDACTED (abc))', 'the second hook was told the first one\'s text');
  hooks.setSource(() => [hook('mcp-obj', { event: 'PostToolUse' })]);
  assert.deepEqual((await hooks.post('main', 'mcp_notion', { tool: 'search' }, { rows: 9 }, ctx())).output, { rows: 2 }, 'an object stays an object');
  assert.equal((await hooks.post('main', 'mcp_notion_tools', {}, 'listing', ctx())).output, undefined, 'the listing of tools is not a tool\'s output');
  assert.equal((await hooks.post('main', 'read', { path: 'a' }, 'file text', ctx())).output, undefined, 'a tool of Zenith\'s own is not replaced');
});

test('PermissionRequest: a hook may answer for the user, allow or refuse; with no answer nothing is decided', async () => {
  reset();
  hooks.setSource(() => [hook('ask-allow', { event: 'PermissionRequest' })]);
  assert.deepEqual(await hooks.permission({ agent: 'm1', command: 'npm test', description: 'run tests' }, ctx()), { block: '', context: '', allow: true });
  const told = runs()[0].payload;
  assert.deepEqual([told.hook_event_name, told.tool_name, told.tool_input.command, told.tool_input.description, told.agent], ['PermissionRequest', 'Bash', 'npm test', 'run tests', 'm1']);
  hooks.setSource(() => [hook('ask-deny', { event: 'PermissionRequest' }), hook('ask-allow', { event: 'PermissionRequest' })]);
  reset();
  assert.deepEqual(await hooks.permission({ agent: 'main', command: 'rm -rf /' }, ctx()), { block: 'never on this machine', context: '' });
  assert.equal(runs().length, 1, 'the first answer ends it');
  hooks.setSource(() => [hook('block2', { event: 'PermissionRequest' })]);
  assert.equal((await hooks.permission({ agent: 'main', command: 'x' }, ctx())).block, 'do not write there', 'exit code 2 refuses');
  hooks.setSource(() => [hook('text', { event: 'PermissionRequest' }), hook('fail1', { event: 'PermissionRequest' })]);
  assert.deepEqual(await hooks.permission({ agent: 'main', command: 'x' }, ctx()), { block: '', context: '' }, 'no decision: the user is asked');
});

test('SessionEnd: told why, the matcher is tested against the reason, and the time it is given is the limit', async () => {
  reset();
  hooks.setSource(() => [hook('text', { event: 'SessionEnd', matcher: 'clear' }), hook('fail1', { event: 'SessionEnd', matcher: 'other' }), hook('ok', { event: 'SessionEnd' })]);
  await hooks.end('clear', ctx());
  const seen = runs().map((l) => [l.mode, l.payload.hook_event_name, l.payload.reason]);
  assert.deepEqual(seen, [['text', 'SessionEnd', 'clear'], ['ok', 'SessionEnd', 'clear']]);

  hooks.setSource(() => [hook('slow', { event: 'SessionEnd' })]);
  const signal = AbortSignal.timeout(1200);
  const t0 = Date.now();
  await hooks.end('clear', { ...ctx(), signal });
  assert.equal(signal.aborted, true);
  assert.ok(Date.now() - t0 < 5000, 'the slow hook was stopped when the time was up: ' + (Date.now() - t0) + ' ms');
});

test('PostToolUseFailure: told which tool and why it failed, the matcher is the tool, what the hooks add reaches the agent', async () => {
  reset();
  hooks.setSource(() => [hook('context', { event: 'PostToolUseFailure', matcher: 'Bash' })]);
  assert.deepEqual(await hooks.failure('main', 'shell', { command: 'npm test' }, 'exit code 2: tests failed', ctx()), { context: 'remember the style guide' });
  const told = runs()[0].payload;
  assert.deepEqual([told.hook_event_name, told.tool_name, told.tool_input.command, told.error, told.is_interrupt], ['PostToolUseFailure', 'Bash', 'npm test', 'exit code 2: tests failed', false]);
  assert.deepEqual(await hooks.failure('main', 'read', { path: 'a' }, 'not found', ctx()), { context: '' }, 'another tool: the hook does not run');
  hooks.setSource(() => [hook('block2', { event: 'PostToolUseFailure' })]);
  assert.equal((await hooks.failure('main', 'shell', {}, 'x', ctx())).context, 'do not write there', 'what a hook says on exit code 2 is the hint, nothing is refused');
});

test('TaskCompleted and TeammateIdle: told who and what; exit 2 refuses the step, or keeps the agent working', async () => {
  reset();
  hooks.setSource(() => [hook('block2', { event: 'TaskCompleted' })]);
  const out = await hooks.taskCompleted({ id: 'm1.w2', name: 'Painter' }, { id: 'todo-1', subject: 'Paint the page', detail: 'all of it' }, ctx());
  assert.deepEqual(out, { block: 'do not write there', context: '' });
  const told = runs()[0].payload;
  assert.deepEqual([told.hook_event_name, told.task_id, told.task_subject, told.task_description, told.teammate_name, told.team_name], ['TaskCompleted', 'todo-1', 'Paint the page', 'all of it', 'Painter', 'zenith']);
  reset();
  hooks.setSource(() => [hook('again', { event: 'TeammateIdle' })]);
  assert.deepEqual(await hooks.teammateIdle({ id: 'm1', name: 'Owner' }, ctx()), { block: 'run the tests first', context: '' });
  assert.deepEqual([runs()[0].payload.hook_event_name, runs()[0].payload.teammate_name, runs()[0].payload.agent_id], ['TeammateIdle', 'Owner', 'm1']);
  hooks.setSource(() => [hook('text', { event: 'TaskCompleted' })]);
  assert.deepEqual(await hooks.taskCompleted({ id: 'm1', name: 'Owner' }, { id: 't', subject: 's' }, ctx()), { block: '', context: '' }, 'a hook with nothing against it lets it through');
});

test('verdictOf: the first object with "ok" in what the model said, a looser form, or no opinion', () => {
  assert.deepEqual(hooks.verdictOf('{"ok": true}'), { ok: true, reason: '' });
  assert.deepEqual(hooks.verdictOf('{"ok": false, "reason": "it deletes the disk"}'), { ok: false, reason: 'it deletes the disk' });
  assert.deepEqual(hooks.verdictOf('Let me think. {"note": 1} Verdict: {"ok": false, "reason": "no"} thanks'), { ok: false, reason: 'no' }, 'around other text and other objects');
  assert.deepEqual(hooks.verdictOf('```json\n{"ok": true}\n```'), { ok: true, reason: '' });
  assert.equal(hooks.verdictOf('ok: false').ok, false);
  assert.equal(hooks.verdictOf('"ok": true,').ok, true);
  for (const nothing of ['', 'I am not sure', '{"fine": true}', '{ broken', null, undefined]) assert.equal(hooks.verdictOf(nothing).ok, null);
});

test('a hook that is a prompt or an agent: the model is asked with the event in it, no says no, anything else goes on', async () => {
  const asked = [];
  let answer = '{"ok": false, "reason": "no secrets in files"}';
  hooks.setAsk(async (text, o) => { asked.push({ text, tools: o.tools, cwd: o.cwd }); return answer; });
  const prompt = (extra) => ({ plugin: 'p1', root: path.join(dir, 'plugin-root'), event: 'PreToolUse', matcher: 'Write', kind: 'prompt', command: '', prompt: 'Does this write a secret? $ARGUMENTS', timeout: 20, ...(extra || {}) });
  hooks.setSource(() => [prompt()]);
  const refused = await hooks.pre('main', 'write', { path: 'a.txt', content: 'API_KEY=abc' }, ctx());
  assert.equal(refused.deny, 'no secrets in files');
  // the event's keys may come in any order (the Rust side sorts them), so read it back as JSON
  assert.match(asked[0].text, /^Does this write a secret\? \{/, 'the event stands where $ARGUMENTS was');
  const event = JSON.parse(asked[0].text.slice('Does this write a secret? '.length));
  assert.equal(event.session_id, 'zenith-main');
  assert.equal(event.hook_event_name, 'PreToolUse');
  assert.equal(event.tool_name, 'Write');
  assert.equal(event.tool_input.content, 'API_KEY=abc');
  assert.equal(asked[0].tools, false);
  assert.equal(asked[0].cwd, ws);
  // a prompt with no $ARGUMENTS gets the event after it; an agent is given the tools
  hooks.setSource(() => [prompt({ kind: 'agent', prompt: 'Check that the tests pass.' })]);
  answer = 'Sure thing. {"ok": true}';
  assert.deepEqual(await hooks.pre('main', 'write', { path: 'a.txt', content: 'x' }, ctx()), { deny: '', context: '' });
  assert.match(asked[1].text, /^Check that the tests pass\.\n\n\{/);
  assert.equal(JSON.parse(asked[1].text.slice('Check that the tests pass.\n\n'.length)).session_id, 'zenith-main');
  assert.equal(asked[1].tools, true);
  // no opinion: an answer that cannot be read, no model, a model that fails
  answer = 'I cannot tell';
  assert.equal((await hooks.pre('main', 'write', {}, ctx())).deny, '');
  hooks.setAsk(async () => { throw new Error('the provider is down'); });
  assert.equal((await hooks.pre('main', 'write', {}, ctx())).deny, '', 'a failing model does not block the work');
  hooks.setAsk(null);
  assert.equal((await hooks.pre('main', 'write', {}, ctx())).deny, '', 'no model at hand: no opinion');
  // only for the tools it is for
  hooks.setAsk(async (text) => { asked.push({ text }); return '{"ok": false, "reason": "x"}'; });
  const before = asked.length;
  assert.equal((await hooks.pre('main', 'read', { path: 'a' }, ctx())).deny, '');
  assert.equal(asked.length, before, 'the matcher said Write: a read asks nothing');
  // other events: a Stop that the model refuses sends the lead back
  hooks.setSource(() => [prompt({ event: 'Stop', matcher: '', prompt: 'Is the work finished? $ARGUMENTS' })]);
  assert.deepEqual(await hooks.stop('All done.', false, ctx()), { block: 'x', context: '' });
});

test('a prompt hook that takes too long is given up on at its time, and the work goes on', async () => {
  hooks.setAsk((text, o) => new Promise((resolve, reject) => { o.signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true }); }));
  hooks.setSource(() => [{ plugin: 'p1', root: path.join(dir, 'plugin-root'), event: 'PreToolUse', matcher: '', kind: 'prompt', command: '', prompt: 'slow', timeout: 1 }]);
  const t0 = Date.now();
  assert.equal((await hooks.pre('main', 'write', {}, ctx())).deny, '');
  assert.ok(Date.now() - t0 < 4000, 'it did not wait for ever: ' + (Date.now() - t0) + ' ms');
  hooks.setAsk(null);
});

test('judge: plain text is context only on the events that take it, and updatedInput only before a tool', () => {
  assert.equal(hooks.judge({ code: 0, stdout: ' hello \n', stderr: '' }, 'UserPromptSubmit').context, 'hello');
  assert.equal(hooks.judge({ code: 0, stdout: 'hello', stderr: '' }, 'SessionStart').context, 'hello');
  assert.equal(hooks.judge({ code: 0, stdout: 'hello', stderr: '' }, 'PreToolUse').context, '');
  assert.equal(hooks.judge({ code: 0, stdout: 'hello', stderr: '' }, 'Stop').context, '');
  assert.equal(hooks.judge({ code: 0, stdout: 'x'.repeat(20000), stderr: '' }, 'SessionStart').context.length, 8000);
  const upd = JSON.stringify({ hookSpecificOutput: { updatedInput: { command: 'ls' } } });
  assert.deepEqual(hooks.judge({ code: 0, stdout: upd, stderr: '' }, 'PreToolUse').updated, { command: 'ls' });
  assert.equal(hooks.judge({ code: 0, stdout: upd, stderr: '' }, 'PostToolUse').updated, null);
  assert.equal(hooks.judge({ code: 0, stdout: JSON.stringify({ hookSpecificOutput: { updatedInput: [1] } }), stderr: '' }, 'PreToolUse').updated, null);
  assert.equal(hooks.judge({ code: 0, stdout: '{"continue":false}', stderr: '' }, 'Stop').block, '');
  assert.equal(hooks.judge({ code: 0, stdout: '{"continue":false}', stderr: '' }, 'PreToolUse').block, 'a plugin hook refused it');
});

// a hook that was just stopped may still hold the folder as its working directory for a moment
test('cleanup', () => {
  hooks.setSource(null);
  for (let i = 0; i < 30; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); return; } catch (e) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
