'use strict';
const { spawn } = require('node:child_process');
const { killTree } = require('./proctree.cjs');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), rust = require('./rust-bridge.cjs');
const { squash: oneLine } = require('./textutil.cjs');
const WIN = process.platform === 'win32', MAX_OUT = 64 * 1024;
let _claude = null, ask = null, transcripts = 0;
const claude = () => (_claude ||= require('./plugin-claude.cjs'));
let source = () => require('./plugins.cjs').hooks();
const setSource = (fn) => { source = typeof fn === 'function' ? fn : () => []; };
const setAsk = (fn) => { ask = typeof fn === 'function' ? fn : null; };
const hooksOf = (event) => { try { return source().filter((h) => h.event === event); } catch (e) { return []; } };
const any = () => { try { return source().length > 0; } catch (e) { return false; } };
const has = (event) => hooksOf(event).length > 0, identity = (name, args, root) => rust.callSync('plugins.hooks.identity', { name: String(name || ''), args: args || {}, ...(root ? { root } : {}) });
const matches = (matcher, tool) => rust.callSync('plugins.hooks.matches', { matcher: String(matcher || ''), tool: String(tool || '') });
const verdictOf = (text) => rust.callSync('plugins.hooks.verdict_of', { text: String(text || '') });
const judge = (r, event) => rust.callSync('plugins.hooks.judge', { code: r && typeof r.code === 'number' ? r.code : null, stdout: String((r && r.stdout) || ''), stderr: String((r && r.stderr) || ''), event: String(event || '') });
const reverse = (name, args, input, root) => rust.callSync('plugins.hooks.reverse', { name: String(name || ''), args: args || {}, input: input || {}, ...(root ? { root } : {}) });
const responseOf = (result) => rust.callSync('plugins.hooks.tool_response', { result: result === undefined ? null : result });
const isMcpCall = (name) => rust.callSync('plugins.hooks.is_mcp_call', { name: String(name || '') });
async function evaluate(h, payload, signal, turn = {}) {
  if (!ask) return { code: 0, stdout: '', stderr: '' };
  const text = rust.callSync('plugins.hooks.build_eval_prompt', { prompt: h.prompt, payload }), limit = AbortSignal.timeout(Math.max(1, Number(h.timeout) || 30) * 1000);
  let answer;
  try { answer = await ask(text, { tools: h.kind === 'agent', signal: signal ? AbortSignal.any([signal, limit]) : limit, cwd: payload.cwd, model: turn.model, workRoot: turn.workRoot }); }
  catch (e) { return { code: null, stdout: '', stderr: '', error: (e && e.message) || 'the model did not answer', timedOut: limit.aborted }; }
  const v = verdictOf(answer);
  return v.ok === false ? { code: 2, stdout: '', stderr: v.reason || 'the model did not accept it' } : { code: 0, stdout: '', stderr: '' };
}
// turn: the model and working folder of the turn, for a prompt or agent hook (a one-agent turn never starts the swarm, so the swarm has neither)
function exec(h, payload, signal, turn) {
  if (h.kind) return evaluate(h, payload, signal, turn);
  return new Promise((resolve) => {
    const command = claude().expandVars(h.command, { CLAUDE_PLUGIN_ROOT: h.root }, process.env);
    const opts = { cwd: payload.cwd || undefined, env: { ...process.env, CLAUDE_PROJECT_DIR: payload.cwd || '', CLAUDE_PLUGIN_ROOT: h.root || '' }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] };
    let child;
    try { child = WIN ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '"' + command + '"'], { ...opts, windowsVerbatimArguments: true }) : spawn('/bin/sh', ['-c', command], opts); }
    catch (e) { return resolve({ code: null, stdout: '', stderr: '', error: (e && e.message) || 'could not start' }); }
    let out = '', err = '', timedOut = false, done = false;
    const kill = () => killTree(child, { signal: 'SIGKILL' });
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); resolve({ stdout: out, stderr: err, timedOut, ...r }); } };
    const onAbort = () => { kill(); finish({ code: null, aborted: true }); };
    // Over its time: killed and given up on at once, as on Stop (a grandchild holding the pipes must not keep the agent waiting).
    const timer = setTimeout(() => { timedOut = true; kill(); finish({ code: null }); }, Math.max(1, Number(h.timeout) || 30) * 1000);
    if (signal) { if (signal.aborted) return onAbort(); signal.addEventListener('abort', onAbort, { once: true }); }
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8'); child.stdout.on('data', (d) => { if (out.length < MAX_OUT) out += d; });
    child.stderr.on('data', (d) => { if (err.length < MAX_OUT) err += d; }); child.on('error', (e) => finish({ code: null, error: (e && e.message) || 'failed' }));
    child.on('close', (code) => finish({ code })); child.stdin.on('error', () => {}); child.stdin.end(JSON.stringify(payload));
  });
}
function note(event, h, tool, ms, r, block) {
  try { require('./harness/runlog.cjs').log('hook', rust.callSync('plugins.hooks.build_log', { event, plugin: h.plugin, tool, ms, code: r.code, timedOut: Boolean(r.timedOut), block: block || '', error: r.error || '' })); } catch (e) {}
}
async function run(event, base, ctx, extraPayload) {
  let args = base.args, changed = false;
  const out = { block: '', context: [], args: null, output: undefined };
  for (const h of hooksOf(event)) {
    const { tool, input } = identity(base.name, args, ctx.root);
    if (!matches(h.matcher, tool)) continue;
    const began = Date.now(), r = await exec(h, { session_id: ctx.session || 'zenith', cwd: ctx.root || '', hook_event_name: event, tool_name: tool, tool_input: input, agent: base.agent, ...(typeof extraPayload === 'function' ? extraPayload(out) : extraPayload) }, ctx.signal, ctx);
    const v = judge(r, event);
    note(event, h, tool, Date.now() - began, r, v.block); if (v.context) out.context.push(v.context);
    if (v.block) { out.block = v.block; changed = false; break; }
    if (v.updated) { args = reverse(base.name, args, v.updated, ctx.root); changed = true; }
    if (v.output !== undefined) out.output = v.output;
  }
  if (changed) out.args = args; return out;
}
function writeTranscript(session, list) {
  try {
    const dir = path.join(os.tmpdir(), 'zenith-hook-transcripts');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, String(session || 'zenith').replace(/[^\w-]/g, '_').slice(0, 60) + '-' + process.pid + '-' + (++transcripts) + '.jsonl');
    fs.writeFileSync(file, rust.callSync('plugins.hooks.transcript_jsonl', { list, timestamp: new Date().toISOString() })); return file;
  } catch (e) { return ''; }
}
async function fire(event, selector, payload, ctx) {
  const out = { block: '', context: [], allow: false }, todo = hooksOf(event).filter((h) => selector == null || matches(h.matcher, selector));
  const file = todo.length && Array.isArray(ctx.transcript) && ctx.transcript.length ? writeTranscript(ctx.session, ctx.transcript) : '';
  try {
    for (const h of todo) {
      const began = Date.now(), r = await exec(h, { session_id: ctx.session || 'zenith', transcript_path: file, cwd: ctx.root || '', hook_event_name: event, ...payload }, ctx.signal, ctx);
      const v = judge(r, event);
      note(event, h, selector || '', Date.now() - began, r, v.block); if (v.context) out.context.push(v.context);
      if (v.block) { out.block = v.block; break; }
      if (v.allow) { out.allow = true; break; }
    }
  } finally { if (file) try { fs.rmSync(file, { force: true }); } catch (e) {} }
  return out.allow ? { block: '', context: out.context.join('\n'), allow: true } : { block: out.block, context: out.context.join('\n') };
}
async function pre(agent, name, args, ctx = {}) {
  const r = await run('PreToolUse', { agent, name, args }, ctx, {});
  return { deny: r.block, context: r.context.join('\n'), ...(r.args ? { args: r.args } : {}) };
}
async function post(agent, name, args, result, ctx = {}) {
  const r = await run('PostToolUse', { agent, name, args }, ctx, (s) => ({ tool_response: responseOf(s.output !== undefined ? s.output : result) }));
  return { feedback: r.block, context: r.context.join('\n'), ...(r.output !== undefined && isMcpCall(name) ? { output: rust.callSync('plugins.hooks.clamp_mcp_output', { output: r.output }) } : {}) };
}
async function failure(agent, name, args, error, ctx = {}) {
  const r = await run('PostToolUseFailure', { agent, name, args }, ctx, { error: String(error || '').slice(0, 4000), is_interrupt: false });
  return { context: [r.block, ...r.context].filter(Boolean).join('\n') };
}
module.exports = {
  any, has, pre, post, failure, setSource, setAsk, verdictOf, identity, reverse, matches, judge,
  taskCompleted: (agent, task, ctx = {}) => fire('TaskCompleted', null, { task_id: task.id, task_subject: task.subject, task_description: task.detail || '', teammate_name: agent.name, team_name: 'zenith' }, ctx),
  teammateIdle: (agent, ctx = {}) => fire('TeammateIdle', null, { teammate_name: agent.name, team_name: 'zenith', agent_id: agent.id }, ctx),
  prompt: (text, ctx = {}) => fire('UserPromptSubmit', null, { prompt: String(text || ''), user_prompt: String(text || '') }, ctx),
  start: (sourceName, ctx = {}) => fire('SessionStart', sourceName, { source: sourceName }, ctx),
  permission: (info, ctx = {}) => fire('PermissionRequest', null, { tool_name: info.tool || 'Bash', tool_input: { command: String(info.command || '').slice(0, 4000), description: String(info.description || '').slice(0, 200) }, agent: info.agent }, ctx),
  end: (reason, ctx = {}) => fire('SessionEnd', reason, { reason }, ctx),
  subagentStop: (agent, report, active, ctx = {}) => fire('SubagentStop', null, { stop_hook_active: Boolean(active), agent_id: agent.id, agent_name: agent.name, agent_type: agent.role || 'agent', last_assistant_message: String(report || '').slice(-20000) }, ctx),
  notify: (message, type, ctx = {}) => { if (has('Notification')) fire('Notification', type || null, { title: 'Zenith', message: String(message || '').slice(0, 2000), notification_type: type || '' }, { ...ctx, signal: undefined }).catch(() => {}); },
  compact: (trigger, ctx = {}) => fire('PreCompact', trigger, { trigger, custom_instructions: '' }, ctx),
  stop: (answer, active, ctx = {}) => fire('Stop', null, { stop_hook_active: Boolean(active), last_assistant_message: String(answer || '').slice(-20000) }, ctx),
};
