'use strict';

// Hooks: commands that a Claude Code plugin (hooks/hooks.json) asks to run before and after an agent's tool call, when the user sends a message, when the
// lead has finished an answer and when a conversation starts. The contract is
// Claude Code's, so that the plugins written for it work:
//
//   - the command is started through the shell, in the workspace, with the event as JSON on its standard input:
//       { session_id, cwd, hook_event_name: "PreToolUse" | "PostToolUse", tool_name, tool_input, tool_response (after) }
//     tool_name and tool_input are Claude Code's (Write with file_path and content, Edit, Bash with command ...), not Zenith's own names;
//   - CLAUDE_PROJECT_DIR is the workspace and CLAUDE_PLUGIN_ROOT the folder of the plugin;
//   - before a tool: exit code 2 stops the call and its standard error is what the agent is told; JSON on standard output with
//     {"decision": "block", "reason": ...} or hookSpecificOutput.permissionDecision "deny" does the same; any other result lets it go on;
//   - after a tool: exit code 2 (or decision "block") hands the agent the reason as feedback about what it just did;
//     hookSpecificOutput.additionalContext is given to the agent in both cases;
//   - before a tool, hookSpecificOutput.updatedInput replaces fields of the call (the file, the command ...); what the new call may do is checked again;
//   - UserPromptSubmit: the message goes in as { prompt }; exit code 2 (or decision "block") refuses it, the reason is shown to the user; plain text on standard
//     output, or additionalContext, goes to the lead along with the message. SessionStart: { source: "startup" | "resume" }, its output is context for the lead.
//     Stop: when the lead has finished, { stop_hook_active, last_assistant_message }; exit code 2 (or decision "block") sends it back to work with the reason;
//     PostToolUse of an MCP server's tool: hookSpecificOutput.updatedMCPToolOutput replaces what the server returned; PermissionRequest: before the user is asked to allow a command,
//     hookSpecificOutput.decision { behavior: "allow" | "deny", message } answers for them (exit code 2 denies); SessionEnd: a conversation ends ({ reason }: "clear" for a new chat, "other" when Zenith quits);
//     PostToolUseFailure: a tool failed ({ error }); TeammateIdle: an agent of the team is about to stop (exit code 2 keeps it working); TaskCompleted: an agent ticks a step off
//     (todo_write completed, brain_task done): exit code 2 refuses it and the agent is told why. A hook of type "prompt" (a model answers { ok, reason } to the prompt, $ARGUMENTS is the
//     event) or "agent" (the same with the read-only tools) decides like a command that exits 2 when ok is false.
//     SubagentStop: the same for a manager or worker that has finished (agent_id, agent_name, agent_type); Notification: Zenith is asking the user something (a permission, a
//     decision), { message, notification_type }, for the plugin to tell them elsewhere, nothing is waited for; PreCompact: a conversation is about to be summed up, { trigger };
//   - a hook that fails in another way, or runs over its time (30 s unless the plugin says otherwise, at most 120), is ignored.
//
// Hooks only exist when a plugin that has some is active (the user approved the exact commands when it was installed): with none, a tool call
// costs one check. They run one after the other, in the order of the plugins and of the file.

const { spawn } = require('node:child_process');
const { killTree } = require('./proctree.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
let _claude = null;
const claude = () => (_claude ||= require('./plugin-claude.cjs'));      // read when a hook is first run, not when Zenith starts

const WIN = process.platform === 'win32';
const MAX_OUT = 64 * 1024;

let source = () => require('./plugins.cjs').hooks();      // [{ plugin, root, event, matcher, command, timeout }]
const setSource = (fn) => { source = typeof fn === 'function' ? fn : () => []; };
const hooksOf = (event) => { try { return source().filter((h) => h.event === event); } catch (e) { return []; } };
const any = () => { try { return source().length > 0; } catch (e) { return false; } };

/* ---------- what the hook is told: Claude Code's names ---------- */
const TOOL = { read: 'Read', write: 'Write', edit: 'Edit', apply_patch: 'Edit', shell: 'Bash', grep: 'Grep', glob: 'Glob', list: 'LS', web_fetch: 'WebFetch', web_search: 'WebSearch' };

function identity(name, args, root) {
  const a = args && typeof args === 'object' ? args : {};
  const abs = (p) => (typeof p === 'string' && p ? path.resolve(root || '.', p) : undefined);
  switch (name) {
    case 'write': return { tool: 'Write', input: { file_path: abs(a.path), content: a.content } };
    case 'edit': return { tool: 'Edit', input: { file_path: abs(a.path), old_string: a.old_string, new_string: a.new_string, replace_all: a.replace_all } };
    case 'apply_patch': {
      let first;
      try { const t = require('./harness/patch.cjs').targets(a.patch)[0]; first = t && abs(t.path); } catch (e) { /* no path to name */ }
      return { tool: 'Edit', input: { patch: a.patch, file_path: first } };
    }
    case 'read': return { tool: 'Read', input: { file_path: abs(a.path), offset: a.offset, limit: a.limit } };
    case 'shell': return { tool: 'Bash', input: { command: a.command, description: a.description, timeout: a.timeout_ms, run_in_background: a.background } };
    case 'grep': return { tool: 'Grep', input: { pattern: a.pattern, path: abs(a.path), glob: a.include } };
    case 'glob': return { tool: 'Glob', input: { pattern: a.pattern, path: abs(a.path) } };
    case 'list': return { tool: 'LS', input: { path: abs(a.path) } };
    default: {
      // an MCP server's tool: mcp__<server>__<tool>
      const m = /^mcp_(.+?)(?:_(tools|resources))?$/.exec(name);
      if (m) return { tool: 'mcp__' + m[1] + '__' + (m[2] || String(a.tool || '')), input: m[2] ? a : (a.arguments && typeof a.arguments === 'object' ? a.arguments : {}) };
      return { tool: TOOL[name] || name, input: a };
    }
  }
}

// A matcher is a regular expression for the whole tool name ("Write|Edit"); empty or "*" is every tool.
function matches(matcher, tool) {
  const m = String(matcher || '').trim();
  if (!m || m === '*') return true;
  try { return new RegExp('^(?:' + m + ')$').test(tool); } catch (e) { return m === tool; }
}

/* ---------- a hook that is a question for the model (type "prompt" or "agent") ---------- */
let ask = null;                                             // (prompt, { tools, signal, cwd }) -> the answer text; swarm.cjs sets it
const setAsk = (fn) => { ask = typeof fn === 'function' ? fn : null; };
// { ok: boolean | null, reason }: the first JSON object of the answer that has "ok" (the answer may talk around it); null when the model gave none.
function verdictOf(text) {
  const t = String(text || '');
  for (let i = t.indexOf('{'); i >= 0; i = t.indexOf('{', i + 1)) {
    for (let j = t.indexOf('}', i); j > i; j = t.indexOf('}', j + 1)) {
      try { const v = JSON.parse(t.slice(i, j + 1)); if (v && typeof v === 'object' && typeof v.ok === 'boolean') return { ok: v.ok, reason: String(v.reason || '').trim() }; } catch (e) { /* not the end of the object yet */ }
    }
  }
  const m = /"?ok"?\s*[:=]\s*(true|false)/i.exec(t);
  return m ? { ok: m[1].toLowerCase() === 'true', reason: '' } : { ok: null, reason: '' };
}
// Gives the same kind of result as a command: exit code 2 with the reason when the model says no, 0 otherwise (no opinion, no model, an answer that cannot be read: it goes on).
async function evaluate(h, payload, signal) {
  if (!ask) return { code: 0, stdout: '', stderr: '' };
  const event = JSON.stringify(payload);
  const text = h.prompt.includes('$ARGUMENTS') ? h.prompt.split('$ARGUMENTS').join(event) : h.prompt + '\n\n' + event;
  const limit = AbortSignal.timeout(Math.max(1, Number(h.timeout) || 30) * 1000);
  let answer;
  try { answer = await ask(text, { tools: h.kind === 'agent', signal: signal ? AbortSignal.any([signal, limit]) : limit, cwd: payload.cwd }); } catch (e) { return { code: null, stdout: '', stderr: '', error: (e && e.message) || 'the model did not answer', timedOut: limit.aborted }; }
  const v = verdictOf(answer);
  return v.ok === false ? { code: 2, stdout: '', stderr: v.reason || 'the model did not accept it' } : { code: 0, stdout: '', stderr: '' };
}

/* ---------- running one command ---------- */
function exec(h, payload, signal) {
  if (h.kind) return evaluate(h, payload, signal);
  return new Promise((resolve) => {
    const command = claude().expandVars(h.command, { CLAUDE_PLUGIN_ROOT: h.root }, process.env);
    const env = { ...process.env, CLAUDE_PROJECT_DIR: payload.cwd || '', CLAUDE_PLUGIN_ROOT: h.root || '' };
    const opts = { cwd: payload.cwd || undefined, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] };
    let child;
    try {
      child = WIN
        ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '"' + command + '"'], { ...opts, windowsVerbatimArguments: true })
        : spawn('/bin/sh', ['-c', command], opts);
    } catch (e) { return resolve({ code: null, stdout: '', stderr: '', error: (e && e.message) || 'could not start' }); }
    let out = '', err = '', timedOut = false, done = false;
    const kill = () => { killTree(child, { signal: 'SIGKILL' }); };
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve({ stdout: out, stderr: err, timedOut, ...r });
    };
    const onAbort = () => { kill(); finish({ code: null, aborted: true }); };
    const timer = setTimeout(() => { timedOut = true; kill(); }, Math.max(1, Number(h.timeout) || 30) * 1000);
    if (signal) { if (signal.aborted) return onAbort(); signal.addEventListener('abort', onAbort, { once: true }); }
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { if (out.length < MAX_OUT) out += d; });
    child.stderr.on('data', (d) => { if (err.length < MAX_OUT) err += d; });
    child.on('error', (e) => finish({ code: null, error: (e && e.message) || 'failed' }));
    child.on('close', (code) => finish({ code }));
    child.stdin.on('error', () => {});               // a hook that does not read its input is not an error
    child.stdin.end(JSON.stringify(payload));
  });
}

const parseJson = (text) => { const t = String(text || '').trim(); if (!t.startsWith('{')) return null; try { const v = JSON.parse(t); return v && typeof v === 'object' ? v : null; } catch (e) { return null; } };
const { squash: oneLine } = require('./textutil.cjs');
const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);

// On these events plain text on standard output (exit code 0) is context for the agent, as in Claude Code.
const TEXT_CONTEXT = new Set(['UserPromptSubmit', 'SessionStart']);
const MAX_CONTEXT = 8000;

// What a finished hook says: { block: reason | '', context: text | '', updated: the tool_input it wants instead | null }.
// On Stop a block means "go on working" and `continue: false` is not one: the agent is stopping anyway.
function judge(r, event) {
  const json = r.code === 0 ? parseJson(r.stdout) : null;
  const special = (json && json.hookSpecificOutput) || {};
  // `systemMessage` is a note for the user in Claude Code. Here nobody watches each call, so it goes to the agent: a rule that only warns
  // (hookify) says everything in it, and a refusal that names no reason is explained by it.
  const said = json && typeof json.systemMessage === 'string' ? json.systemMessage.trim() : '';
  let context = typeof special.additionalContext === 'string' ? special.additionalContext.trim() : '';
  if (!json && r.code === 0 && TEXT_CONTEXT.has(event)) context = String(r.stdout || '').trim();
  const joined = (...parts) => parts.filter(Boolean).join('\n').slice(0, MAX_CONTEXT);
  const updated = event === 'PreToolUse' && isPlain(special.updatedInput) ? special.updatedInput : null;
  if (r.code === 2) return { block: r.stderr.trim() || oneLine(r.stdout, 600) || 'a plugin hook refused it', context: joined(context) };
  if (event === 'PermissionRequest' && isPlain(special.decision)) {
    if (special.decision.behavior === 'allow') return { block: '', context: joined(context), allow: true };
    if (special.decision.behavior === 'deny') return { block: String(special.decision.message || said || 'a plugin hook refused it').trim(), context: joined(context) };
  }
  if (json && (json.decision === 'block' || special.permissionDecision === 'deny' || (json.continue === false && event !== 'Stop'))) {
    const reason = String(json.reason || special.permissionDecisionReason || json.stopReason || '').trim();
    const block = reason || said || 'a plugin hook refused it';
    return { block, context: joined(context, said === block ? '' : said) };       // what the reason already says is not told twice
  }
  const output = event === 'PostToolUse' && special.updatedMCPToolOutput !== undefined && special.updatedMCPToolOutput !== null ? special.updatedMCPToolOutput : undefined;
  return { block: '', context: joined(context, said), updated, output };
}

/* ---------- what a hook put in tool_input, put back into the arguments of Zenith's own tool ---------- */
// Only the fields the tool has are taken, and only of the right type; the rest of the call stays as it was. A path inside the workspace
// goes back as a relative one. Everything a changed call may do is checked again by the caller (who owns a file, what lies outside).
const FIELDS = {
  write: { file_path: ['path', 'string'], content: ['content', 'string'] },
  edit: { file_path: ['path', 'string'], old_string: ['old_string', 'string'], new_string: ['new_string', 'string'], replace_all: ['replace_all', 'boolean'] },
  apply_patch: { patch: ['patch', 'string'] },
  read: { file_path: ['path', 'string'], offset: ['offset', 'number'], limit: ['limit', 'number'] },
  shell: { command: ['command', 'string'], description: ['description', 'string'], timeout: ['timeout_ms', 'number'], run_in_background: ['background', 'boolean'] },
  grep: { pattern: ['pattern', 'string'], path: ['path', 'string'], glob: ['include', 'string'] },
  glob: { pattern: ['pattern', 'string'], path: ['path', 'string'] },
  list: { path: ['path', 'string'] },
};
function reverse(name, args, input, root) {
  const next = { ...args };
  const fields = Object.prototype.hasOwnProperty.call(FIELDS, name) ? FIELDS[name] : null;
  if (fields) {
    for (const [from, [to, type]] of Object.entries(fields)) {
      let v = input[from];
      if (typeof v !== type || (type === 'number' && !Number.isFinite(v))) continue;
      if (to === 'path' && root && path.isAbsolute(v)) { const rel = path.relative(root, v); if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) v = rel.split(path.sep).join('/'); }
      next[to] = v;
    }
  } else if (/^mcp_.+$/.test(name) && !/_(tools|resources)$/.test(name)) next.arguments = { ...input };
  return next;
}

function note(event, h, tool, ms, r, block) {
  try { require('./harness/runlog.cjs').log('hook', { event, plugin: h.plugin, tool, ms, code: r.code, timedOut: r.timedOut || undefined, blocked: block ? oneLine(block, 160) : undefined, error: r.error ? oneLine(r.error, 160) : undefined }); } catch (e) { /* the log is optional */ }
}

// The hooks of a tool event, one after the other; a hook that rewrites the input hands the next one the rewritten call.
async function run(event, base, ctx, extraPayload) {
  let args = base.args, changed = false;
  const out = { block: '', context: [], args: null, output: undefined };
  for (const h of hooksOf(event)) {
    const { tool, input } = identity(base.name, args, ctx.root);
    if (!matches(h.matcher, tool)) continue;
    const began = Date.now();
    const r = await exec(h, { session_id: ctx.session || 'zenith', cwd: ctx.root || '', hook_event_name: event, tool_name: tool, tool_input: input, agent: base.agent, ...(typeof extraPayload === 'function' ? extraPayload(out) : extraPayload) }, ctx.signal);
    const verdict = judge(r, event);
    note(event, h, tool, Date.now() - began, r, verdict.block);
    if (verdict.context) out.context.push(verdict.context);
    if (verdict.block) { out.block = verdict.block; changed = false; break; }      // a refused call has no new form
    if (verdict.updated) { args = reverse(base.name, args, verdict.updated, ctx.root); changed = true; }
    if (verdict.output !== undefined) out.output = verdict.output;
  }
  if (changed) out.args = args;
  return out;
}

// The conversation as Claude Code's hooks read it: a JSONL file, one line a message, that exists while the hooks of the event run (`transcript_path`).
// ctx.transcript is [{ role: 'user' | 'assistant', text }].
let transcripts = 0;
function writeTranscript(session, list) {
  try {
    const dir = path.join(os.tmpdir(), 'zenith-hook-transcripts');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, String(session || 'zenith').replace(/[^\w-]/g, '_').slice(0, 60) + '-' + process.pid + '-' + (++transcripts) + '.jsonl');
    const at = new Date().toISOString();
    const line = (m) => { const role = m.role === 'assistant' ? 'assistant' : 'user'; return JSON.stringify({ type: role, message: { role, content: [{ type: 'text', text: String(m.text || '').slice(0, 20000) }] }, timestamp: at }); };
    fs.writeFileSync(file, list.slice(-200).map(line).join('\n') + '\n');
    return file;
  } catch (e) { return ''; }
}

// The hooks of an event that is not about a tool (a message, the end of an answer, the start of a conversation). `selector` is what their
// matcher is tested against (SessionStart: how it began); null for the events that have no matcher.
async function fire(event, selector, payload, ctx) {
  const out = { block: '', context: [], allow: false };
  const todo = hooksOf(event).filter((h) => selector == null || matches(h.matcher, selector));
  const file = todo.length && Array.isArray(ctx.transcript) && ctx.transcript.length ? writeTranscript(ctx.session, ctx.transcript) : '';
  try {
    for (const h of todo) {
      const began = Date.now();
      const r = await exec(h, { session_id: ctx.session || 'zenith', transcript_path: file, cwd: ctx.root || '', hook_event_name: event, ...payload }, ctx.signal);
      const verdict = judge(r, event);
      note(event, h, selector || '', Date.now() - began, r, verdict.block);
      if (verdict.context) out.context.push(verdict.context);
      if (verdict.block) { out.block = verdict.block; break; }
      if (verdict.allow) { out.allow = true; break; }
    }
  } finally {
    if (file) try { fs.rmSync(file, { force: true }); } catch (e) { /* a temp file */ }
  }
  return out.allow ? { block: '', context: out.context.join('\n'), allow: true } : { block: out.block, context: out.context.join('\n') };
}

const has = (event) => hooksOf(event).length > 0;

// Before a tool call: { deny: reason } when a hook refused it, what the hooks want the agent to know, and { args } when one rewrote the call.
async function pre(agent, name, args, ctx = {}) {
  const r = await run('PreToolUse', { agent, name, args }, ctx, {});
  const out = { deny: r.block, context: r.context.join('\n') };
  if (r.args) out.args = r.args;
  return out;
}
// After a tool call that worked: { feedback } is a hook's reason for the agent to look at what it just did again.
// The result as the hook is told it. `tool_response`: { output, success } for text, the fields of the result otherwise.
const responseOf = (result) => (typeof result === 'string' ? { output: result.slice(0, 20000), success: true } : { ...(result && typeof result === 'object' ? result : {}), success: true });
// The call of a tool of an MCP server (not the listing of its tools or resources): the one whose output a hook may replace.
const isMcpCall = (name) => /^mcp_.+$/.test(name) && !/_(tools|resources)$/.test(name);
async function post(agent, name, args, result, ctx = {}) {
  // `output` is what a hook put in place of what the MCP server returned (hookSpecificOutput.updatedMCPToolOutput): text, or an object; the next hook is told the new one.
  const r = await run('PostToolUse', { agent, name, args }, ctx, (state) => ({ tool_response: responseOf(state.output !== undefined ? state.output : result) }));
  const out = { feedback: r.block, context: r.context.join('\n') };
  if (r.output !== undefined && isMcpCall(name)) out.output = typeof r.output === 'string' ? r.output.slice(0, 100000) : isPlain(r.output) ? r.output : JSON.stringify(r.output).slice(0, 100000);
  return out;
}
// After a tool that failed: { context } is what the hooks want the agent to know about it (a hint, a rule to follow); nothing is refused any more.
async function failure(agent, name, args, error, ctx = {}) {
  const r = await run('PostToolUseFailure', { agent, name, args }, ctx, { error: String(error || '').slice(0, 4000), is_interrupt: false });
  return { context: [r.block, ...r.context].filter(Boolean).join('\n') };
}
// An agent ticks a step off: { block } refuses it with a reason (the step stays open and the agent is told).
const taskCompleted = (agent, task, ctx = {}) => fire('TaskCompleted', null, { task_id: task.id, task_subject: task.subject, task_description: task.detail || '', teammate_name: agent.name, team_name: 'zenith' }, ctx);
// An agent of the team is about to stop: { block } keeps it working.
const teammateIdle = (agent, ctx = {}) => fire('TeammateIdle', null, { teammate_name: agent.name, team_name: 'zenith', agent_id: agent.id }, ctx);
// The user's message, before the lead sees it: { block } refuses it (the reason is for the user), { context } goes along with it.
// (user_prompt is the same text under the name some plugins read it by.)
const prompt = (text, ctx = {}) => fire('UserPromptSubmit', null, { prompt: String(text || ''), user_prompt: String(text || '') }, ctx);
// A conversation begins ('startup') or is taken up again ('resume'): { context } is for the lead.
const start = (source, ctx = {}) => fire('SessionStart', source, { source }, ctx);
// Zenith is about to ask the user to allow a command (Ask access, or a path outside the workspace): { allow: true } or { block: reason } answers for them, nothing at all asks them.
const permission = (info, ctx = {}) => fire('PermissionRequest', null, {
  tool_name: info.tool || 'Bash', tool_input: { command: String(info.command || '').slice(0, 4000), description: String(info.description || '').slice(0, 200) }, agent: info.agent,
}, ctx);
// A conversation ends ('clear': a new chat; 'other': Zenith closes). The hooks are waited for, up to the time ctx.signal gives them.
const end = (reason, ctx = {}) => fire('SessionEnd', reason, { reason }, ctx);
// A manager or worker has finished its report: { block } is a reason to send it back to work (twice at most, as for the lead).
const subagentStop = (agent, report, active, ctx = {}) => fire('SubagentStop', null, {
  stop_hook_active: Boolean(active), agent_id: agent.id, agent_name: agent.name, agent_type: agent.role || 'agent', last_assistant_message: String(report || '').slice(-20000),
}, ctx);
// Zenith asks the user something. The hooks are started and not waited for: they only tell the user elsewhere (a sound, a message on the phone). `type`: permission_prompt | elicitation_dialog.
function notify(message, type, ctx = {}) {
  if (!has('Notification')) return;
  fire('Notification', type || null, { title: 'Zenith', message: String(message || '').slice(0, 2000), notification_type: type || '' }, { ...ctx, signal: undefined }).catch(() => {});
}
// A conversation is about to be summed up ('manual': /compact, 'auto': it grew too long). Nothing is asked of the hooks; they may save the conversation first.
const compact = (trigger, ctx = {}) => fire('PreCompact', trigger, { trigger, custom_instructions: '' }, ctx);
// The lead has finished its answer: { block } is a reason to go on working. `active` says that a hook has already sent it back once.
const stop = (answer, active, ctx = {}) => fire('Stop', null, { stop_hook_active: Boolean(active), last_assistant_message: String(answer || '').slice(-20000) }, ctx);

module.exports = { any, has, pre, post, failure, taskCompleted, teammateIdle, prompt, start, stop, subagentStop, notify, compact, permission, end, setSource, setAsk, verdictOf, identity, reverse, matches, judge };
