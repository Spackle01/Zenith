'use strict';

// One model turn, for the main chat and for subagents alike. API providers run their own tool loop
// here (OpenAI-style function calling); the subscription CLIs run theirs internally and reach
// Zenith's tools through a tiny MCP server (harness/mcp-bridge.cjs) that calls back over a local,
// token-protected HTTP endpoint.
//
// What keeps a turn fast and alive:
// - History stays whole (and the provider's prompt cache warm) until it is really large; then the old
//   tool traffic is compacted in one go instead of a little every round. If that is not enough, the old
//   part is written up by the model as a checkpoint (checkpoint()). See docs/engine.md.
// - The tool calls of a round that only look run together (runCalls); anything that changes something is a barrier.
// - A request that stops answering is cut off and retried; a stream that breaks is replayed.
// - A CLI agent keeps its session: a later turn resumes it with only the new message, so it still
//   knows every file it read and every step it took.

const { app, net } = require('electron');
const { spawn } = require('node:child_process');
const { killTree } = require('./proctree.cjs');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const providers = require('./providers.cjs');
const wires = require('./wires.cjs');
const clis = require('./clis.cjs');
const agy = require('./agy.cjs');
const plugins = require('./plugins.cjs');
const vision = require('./vision.cjs');

const WIN = process.platform === 'win32';
const MAX_ROUNDS = 160;         // tool rounds per API turn (long builds take many)
const TOOL_TIMEOUT_S = 1900;    // a wait may block up to 30 min
const envList = (v) => String(v || '').split(',').map(Number).filter((n) => n > 0);
const RETRIES = envList(process.env.ZENITH_RETRIES).length ? envList(process.env.ZENITH_RETRIES) : [1500, 4000, 10000];   // backoff for transient provider errors
// The user's choice in Settings (how often, and how long the first wait is) replaces the default list for the requests that follow. Each wait is 2.5 times the one before.
const WAITS = { short: 800, normal: 1500, long: 5000 };
let retries = RETRIES;
function setRetry(count, wait) {
  const n = Number(count);
  if (!Number.isInteger(n) || n < 0 || n > 10 || !Object.prototype.hasOwnProperty.call(WAITS, wait)) return retries;
  if (n === 3 && wait === 'normal') return (retries = RETRIES);
  retries = Array.from({ length: n }, (_, i) => Math.min(60000, Math.round(WAITS[wait] * 2.5 ** i)));
  return retries;
}
const TRANSIENT = new Set([408, 409, 425, 429, 500, 502, 503, 504, 529]);
const RETRYABLE_RE = /overload|rate.?limit|too many requests|temporar|try again|busy|capacity|timed? ?out|unavailable/i;
const CONTEXT_RE = /context|maximum.{0,20}(length|tokens)|too (long|large|many tokens)|token limit|reduce the length/i;
// What a provider says when a model cannot take pictures (DeepSeek: "unknown variant `image_url`, expected `text`").
const IMAGE_RE = /image|vision|multimodal|modalit|picture|unknown variant|deserialize|expected .?text|content.{0,12}(type|part)|input_image|unsupported/i;
const IDLE_MS = Number(process.env.ZENITH_IDLE_MS) || 300000;                // a request silent for this long is cut off and retried
const CONTEXT_CHARS = Number(process.env.ZENITH_CONTEXT_CHARS) || 320000;    // history size at which old tool traffic is compacted
const KEEP_TOOL_RESULTS = 8;    // newest tool results kept whole when compacting
const OLD_RESULT_CHARS = 1200, OLD_RESULT_TAIL = 300;
const OLD_ARG_CHARS = 600;
const CLI_IDLE_MS = Number(process.env.ZENITH_CLI_IDLE_MS) || 600000;        // a CLI with no output and no tool call running for this long is ended
// A CLI gets this long to print its first line: a cold shell start on Windows is slow. Read per turn, so
// a test can set it small for one case and leave the default everywhere else.
const cliStartMs = () => Number(process.env.ZENITH_CLI_START_MS) || 20000;
const LAST_ROUND = 'You have reached the step limit of this turn. Do not call any more tools: answer now with what is done, what is left, and the files you changed.';
const CUT_OFF = 'Your output was cut off at the provider\'s length limit before this call was complete, so it was not carried out. Send it again in smaller pieces: for a long file, write the first part, then add the rest with write and append: true.';

class Aborted extends Error { constructor() { super('Stopped.'); this.aborted = true; } }
const fatal = (message) => Object.assign(new Error(message), { fatal: true });

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal && signal.aborted) return reject(new Aborted());
  const t = setTimeout(() => { if (signal) signal.removeEventListener('abort', stop); resolve(); }, ms);
  const stop = () => { clearTimeout(t); reject(new Aborted()); };
  if (signal) signal.addEventListener('abort', stop, { once: true });
});

/* ---------- history ---------- */
// Keep a long tool loop inside the context window. The history is left alone while it fits: an agent
// keeps every file it read, and the unchanged prefix stays in the provider's prompt cache (changing an
// old message every round, as trimming a little at a time does, throws that cache away each time).
// Once the history is large, everything before the newest tool results is compacted in one go: long
// tool outputs shrink to their head, and the file contents inside old write/edit calls to a stub.
function sizeOf(msgs) {
  let n = 0;
  for (const m of msgs) {
    if (typeof m.content === 'string') n += m.content.length;
    else if (Array.isArray(m.content)) n += vision.sizeOf(m.content);       // pictures count by a fixed amount, not by their bytes
    if (typeof m.reasoning_content === 'string') n += m.reasoning_content.length;
    if (Array.isArray(m.tool_calls)) for (const c of m.tool_calls) n += ((c.function && c.function.arguments) || '').length;
  }
  return n;
}
const TRIM_NOTE = '\n… [middle of an older tool output cut to save context; run the tool again if you need it] …\n';
function shrinkArgs(c) {
  const f = c.function || {};
  if (typeof f.arguments !== 'string' || f.arguments.length <= OLD_ARG_CHARS * 2) return c;
  let a; try { a = JSON.parse(f.arguments); } catch (e) { return c; }
  if (!a || typeof a !== 'object') return c;
  let changed = false;
  for (const k of Object.keys(a)) {
    if (typeof a[k] === 'string' && a[k].length > OLD_ARG_CHARS) { a[k] = a[k].slice(0, 200) + '… [' + a[k].length + ' characters; shortened to save context]'; changed = true; }
  }
  return changed ? { ...c, function: { ...f, arguments: JSON.stringify(a) } } : c;
}
function compact(msgs, force, chars) {
  if (!force && (chars === undefined ? sizeOf(msgs) : chars) < CONTEXT_CHARS) return false;
  const idx = [];
  for (let i = 0; i < msgs.length; i++) if (msgs[i].role === 'tool') idx.push(i);
  const keep = force ? Math.min(3, KEEP_TOOL_RESULTS) : KEEP_TOOL_RESULTS;
  const until = idx.length > keep ? idx[idx.length - keep] : 0;      // everything before this index is old
  let changed = false;
  for (let i = 1; i < until; i++) {
    const m = msgs[i];
    if (m.role === 'tool' && typeof m.content === 'string' && m.content.length > OLD_RESULT_CHARS + OLD_RESULT_TAIL + TRIM_NOTE.length) {
      msgs[i] = { ...m, content: m.content.slice(0, OLD_RESULT_CHARS) + TRIM_NOTE + m.content.slice(-OLD_RESULT_TAIL) }; changed = true;
    } else if (m.role === 'user' && vision.imageCount(m.content)) {
      // An old picture goes first: it is the heaviest thing in the history. Its name stays in the text before it.
      msgs[i] = { ...m, content: vision.withoutImages(m.content, '[the pictures above were removed from the history to save context; look at them again with view_image if you need them]') }; changed = true;
    } else if (m.role === 'assistant' && (Array.isArray(m.tool_calls) || typeof m.reasoning_content === 'string')) {
      const calls = Array.isArray(m.tool_calls) ? m.tool_calls.map(shrinkArgs) : null;
      const reasoning = typeof m.reasoning_content === 'string' && m.reasoning_content.length > 400 ? m.reasoning_content.slice(0, 300) + '…' : m.reasoning_content;
      if (reasoning !== m.reasoning_content || (calls && calls.some((c, k) => c !== m.tool_calls[k]))) {
        const next = { ...m };
        if (calls) next.tool_calls = calls;
        if (reasoning !== undefined) next.reasoning_content = reasoning;
        msgs[i] = next; changed = true;
      }
    }
  }
  return changed;
}

/* ---------- a summary when trimming is not enough ---------- */
// compact() shortens old tool traffic, but what is left of a very long job (the agent's own words, the user's messages, the newest
// results) can still outgrow a model's window. Then the old part of the history is written up by the model itself as a checkpoint
// (the same structure as /compact: request, files, open work, errors, current work, next step) and replaces it, while the task at the
// start and the newest messages stay word for word. A request that the provider refuses for its size is answered the same way.
// Read each time, so that a test can set them for one case.
const checkpointChars = () => Number(process.env.ZENITH_CHECKPOINT_CHARS) || Math.round(CONTEXT_CHARS * 1.3);   // size at which the history is summed up
const checkpointTail = (hard) => (Number(process.env.ZENITH_CHECKPOINT_TAIL) || Math.round(CONTEXT_CHARS * 0.4)) / (hard ? 3 : 1);   // what stays word for word
const CHECKPOINT_MIN_HEAD = 8000;        // less than this is not worth a model call
const CHECKPOINT_INPUT = 260000;         // most of the old history shown to the one that writes the checkpoint
const FIRST_KEPT = 20000;                // the first message (the task) stays whole when it is at most this long
const { clip, shownVersion } = require('./textutil.cjs');

// Where the part that stays begins: the newest messages that make up `tail` characters, moved forward off a tool result (a result must
// stay with the assistant message that asked for it). Messages 0 (system) and 1 (the task) are never part of what is summed up.
function checkpointCut(msgs, tail) {
  let size = 0, cut = msgs.length;
  for (let i = msgs.length - 1; i >= 2; i--) {
    size += sizeOf([msgs[i]]);
    cut = i;
    if (size >= tail) break;
  }
  while (cut < msgs.length && msgs[cut].role === 'tool') cut++;
  return cut;
}

// The old messages as text for the one who writes the checkpoint: no tool-call structure to get wrong, results short.
function historyText(list) {
  const out = [];
  for (const m of list) {
    const text = vision.plain(m.content);
    if (m.role === 'user') out.push('User: ' + text);
    else if (m.role === 'assistant') {
      if (text) out.push('Assistant: ' + text);
      for (const c of m.tool_calls || []) out.push('Assistant called ' + ((c.function && c.function.name) || '?') + '(' + clip(c.function && c.function.arguments, 300) + ')');
    } else if (m.role === 'tool') out.push('Result: ' + clip(text, 700));
  }
  const all = out.join('\n\n');
  return all.length <= CHECKPOINT_INPUT ? all : all.slice(0, 30000) + '\n\n[… the middle of the earlier conversation is left out …]\n\n' + all.slice(-(CHECKPOINT_INPUT - 30000));
}

// Sum up the old part of msgs in place. true when the history got shorter. `hard`: the provider refused the size, so keep less.
async function checkpoint(o, msgs, hard) {
  const cut = checkpointCut(msgs, checkpointTail(hard));
  const keepFirst = sizeOf([msgs[1]]) <= FIRST_KEPT;       // the task stays as it was written (and the provider's cache of everything before it)
  const from = keepFirst ? 2 : 1;
  if (cut >= msgs.length || cut <= from) return false;
  const head = msgs.slice(from, cut);
  if (sizeOf(head) < CHECKPOINT_MIN_HEAD) return false;
  if (o.onSumUp) await o.onSumUp();
  const P = require('./harness/prompts.cjs');
  let summary = '';
  try {
    summary = String(await turn({
      model: o.model, sys: P.COMPACT, messages: [{ role: 'user', content: historyText(head) + '\n\nWrite the checkpoint now.' }],
      caller: (o.caller || 'agent') + '-checkpoint', session: (o.session || 'x') + '-checkpoint', signal: o.signal, tools: null,
      priority: o.priority, onUsage: o.onUsage, replay: true,
    }) || '').trim();
  } catch (e) {
    if (o.signal.aborted || (e && e.aborted)) throw new Aborted();
    return false;                    // the history stays as it is; the turn goes on without a summary
  }
  if (summary.length < 80) return false;
  msgs.splice(from, cut - from, { role: 'user', content: P.CHECKPOINT_PREFIX + '\n\n<checkpoint>\n' + summary + '\n</checkpoint>' });
  return true;
}

// One temp folder for the files of a turn (bridge config, system prompt, an agy workspace). Its path is
// worked out once; a killed run leaves files behind, so it is swept once per process for what is old.
const SWEEP_AGE_MS = 24 * 60 * 60 * 1000;
const SWEEP_PREFIXES = ['bridge-', 'mcp-', 'instructions-', 'agy-', 'vision-'];
function sweepStale(dir) {
  let names; try { names = fs.readdirSync(dir); } catch (e) { return; }
  const old = Date.now() - SWEEP_AGE_MS;
  for (const name of names) {
    if (!SWEEP_PREFIXES.some((p) => name.startsWith(p))) continue;
    const full = path.join(dir, name);
    try { if (fs.statSync(full).mtimeMs < old) fs.rmSync(full, { recursive: true, force: true }); } catch (e) {}
  }
}
let work = null;
const workDir = () => {
  const d = path.join(app.getPath('userData'), 'chat');
  if (work !== d) {
    work = d;
    fs.mkdirSync(work, { recursive: true });
    sweepStale(work);
  }
  return work;
};
let fileSeq = 0;
const tmpFile = (prefix, ext) => {
  const dir = workDir();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });   // an outside cleanup may have removed it
  return path.join(dir, prefix + '-' + process.pid + '-' + (++fileSeq) + ext);
};
const short = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 240);

// CLIs take one prompt: fold the conversation into a short transcript.
function transcript(messages) {
  const flat = messages.map((m) => ({ role: m.role, content: vision.plain(m.content) })).filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content);
  const last = flat[flat.length - 1];
  if (!last) return '';
  if (flat.length === 1) return last.content;
  const prior = flat.slice(0, -1).map((m) => (m.role === 'user' ? 'User: ' : 'Assistant: ') + m.content).join('\n\n');
  return 'Conversation so far:\n\n' + prior + '\n\nLatest message:\n\n' + last.content;
}

function spawnCli(bin, args, env, cwd) {
  let cmd = bin, argv = args;
  const opts = { cwd: cwd || workDir(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...(env || {}) } };
  if (WIN && /\.(cmd|bat)$/i.test(bin)) {
    const q = (a) => (a === '' ? '""' : /[\s"&|<>^]/.test(a) ? '"' + a.replace(/"/g, '""') + '"' : a);
    cmd = process.env.ComSpec || 'cmd.exe';
    argv = ['/d', '/s', '/c', '"' + ['"' + bin + '"', ...args.map(q)].join(' ') + '"'];
    opts.windowsVerbatimArguments = true;
  }
  return spawn(cmd, argv, opts);
}

function lines(stream, onLine) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (d) => {
    buf += d;
    let pos = 0, i;
    while ((i = buf.indexOf('\n', pos)) >= 0) { const l = buf.slice(pos, i).trim(); pos = i + 1; if (l) onLine(l); }
    if (pos) buf = buf.slice(pos);          // one slice per chunk, not one per line
  });
  stream.on('end', () => { const l = buf.trim(); if (l) onLine(l); });
}

/* ---------- admission control ---------- */
// A swarm is not faster than the provider it runs on. Every request asks the scheduler for a slot first
// (app/scheduler.cjs), so that six agents do not turn into six streams against one key and a wall of
// 429s. The slot is held only while a request is in flight, never while an agent waits or thinks.
let sched = null;
function setScheduler(s) { sched = s; }
const providerOf = (o) => (o && o.model && o.model.provider) || 'unknown';
// Tokens are estimated from characters: providers send usage in different shapes (and the CLIs send none),
// and an estimate that is always there is worth more than an exact count that is sometimes missing.
const estimate = (chars) => Math.ceil(Math.max(0, chars) / 4);
// What a CLI reports of its own turn, as the figures of onUsage (exact: true), or null when it says nothing usable. `read` is every token of the prompt (the part its cache
// served included), `cached` the part of it that the cache served, `written` what the model produced.
function cliUsage(read, cached, written, startedAt) {
  const n = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);
  const inTok = n(read), outTok = n(written);
  if (!inTok && !outTok) return null;
  return { in: inTok, out: outTok, cached: Math.min(n(cached), inTok), exact: true, ms: Date.now() - startedAt };
}

/* ---------- tool bridge (for the CLIs) ---------- */
let toolList = () => [];
let toolCall = async () => ({ error: 'No tools.' });
function setTools(list, call) { toolList = list; toolCall = call; }
// Signs of life of a CLI agent besides its own output: the tool calls it makes through the bridge.
const busy = new Map();          // agent -> tool calls running right now
const lastCall = new Map();      // agent -> time of its latest tool call (start or end)

let bridge = null;
function ensureBridge() {
  if (bridge) return bridge;
  const token = crypto.randomBytes(24).toString('hex');
  const tokenBuf = Buffer.from(token);
  bridge = new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const reply = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(obj ? JSON.stringify(obj) : ''); };
      if (req.method !== 'POST') return reply(404);
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (d) => { body += d; if (body.length > 2e6) req.destroy(); });
      req.on('end', async () => {
        let j; try { j = JSON.parse(body); } catch (e) { return reply(400); }
        const t = Buffer.from(String((j && j.token) || ''));
        if (t.length !== tokenBuf.length || !crypto.timingSafeEqual(t, tokenBuf)) return reply(403);
        try {
          if (req.url === '/tools') return reply(200, { tools: toolList(String(j.agent || '')) });
          if (req.url === '/call') {
            const who = String(j.agent || '');
            busy.set(who, (busy.get(who) || 0) + 1); lastCall.set(who, Date.now());
            // A tool that showed a picture sends it along; the bridge hands it to the CLI as an image block.
            try { const result = await toolCall(who, String(j.name || ''), j.args && typeof j.args === 'object' ? j.args : {}); return reply(200, { result, images: vision.take(who).map((i) => ({ name: i.name, mediaType: i.mediaType, data: i.data })) }); }
            finally { busy.set(who, Math.max(0, (busy.get(who) || 1) - 1)); lastCall.set(who, Date.now()); }
          }
          return reply(404);
        } catch (e) { return reply(200, { result: { error: short(e && e.message) || 'Tool failed.' } }); }
      });
    });
    srv.requestTimeout = 0; srv.headersTimeout = 60000; srv.timeout = 0;
    srv.on('error', (e) => { bridge = null; reject(e); });
    srv.listen(0, '127.0.0.1', () => resolve({ url: 'http://127.0.0.1:' + srv.address().port, token }));
  });
  return bridge;
}

// A path that another program opens (a CLI, node) must point into app.asar.unpacked when the app runs
// from an asar: only the main process can read inside app.asar. Unchanged when there is no asar segment.
const asarUnpacked = (p) => String(p).replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');

// Per-run file the MCP bridge reads (keeps the token off command lines).
async function bridgeRun(caller) {
  const b = await ensureBridge();
  const run = tmpFile('bridge', '.json');
  fs.writeFileSync(run, JSON.stringify({ url: b.url, token: b.token, agent: caller }));
  const script = asarUnpacked(path.join(__dirname, 'harness', 'mcp-bridge.cjs'));
  return { run, script, node: process.execPath, cleanup: () => { try { fs.unlinkSync(run); } catch (e) {} } };
}

/* ---------- effort (how hard a model thinks): low | medium | high | xhigh | max ---------- */
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const cleanEffort = (e) => (EFFORTS.includes(e) ? e : null);
// API providers take OpenAI's reasoning_effort; some only know low/medium/high, some none of it.
const apiEffort = new Map();     // "provider/model/want" -> value that worked (null = leave it out)
const effortLadder = (e) => (e === 'max' || e === 'xhigh' ? [e, 'high', null] : [e, null]);

/* ---------- API providers ---------- */
const USER_AGENT = () => 'zenith/' + shownVersion(app.getVersion());
const MAX_OUT = 8192;

// One request with everything that can go wrong on the way handled: an effort the provider rejects is
// stepped down, a history that is too long is compacted, transient errors, silence and broken streams
// are retried with backoff. Text already shown to the user is never produced twice: a broken stream is
// replayed only when nothing was shown yet (or the caller is a subagent, whose text is not shown live).
// `make()` builds a fresh wire request each attempt, so a rethink never sends a half-mutated body.
async function request(o, make, wire, msgs, hadText, chars) {
  const effKey = o.model.provider + '/' + o.model.id + '/' + (o.effort || '');
  const effTries = o.effort ? (apiEffort.has(effKey) ? [apiEffort.get(effKey)] : effortLadder(o.effort)) : [null];
  let effIdx = 0, squeezed = false, summed = false, empty = 0, blinded = false;
  for (let attempt = 0; ; attempt++) {
    if (o.signal.aborted) throw new Aborted();
    const req = make();
    if (effTries[0]) wire.setEffort(req.body, effTries[0]);
    const release = sched ? await sched.acquire(providerOf(o), o.model && o.model.group, o.priority || 0, o.signal) : () => {};
    const rc = new AbortController();
    const onAbort = () => rc.abort();
    o.signal.addEventListener('abort', onAbort, { once: true });
    let idle = 0, silent = false, shown = false, failure = '';
    const alive = () => { clearTimeout(idle); idle = setTimeout(() => { silent = true; rc.abort(); }, IDLE_MS); };
    const watched = { ...o, onText: (t) => { shown = true; o.onText(t); } };
    try {
      alive();
      const sentAt = Date.now();                    // (the time a request waited for its turn at the provider is not part of it)
      const res = await net.fetch(req.url, {
        method: 'POST',
        headers: { ...req.headers, 'User-Agent': USER_AGENT() },
        body: JSON.stringify(req.body),
        signal: rc.signal,
      });
      if (res.ok) {
        if (o.effort && wire.effortOn(req.body)) apiEffort.set(effKey, effTries[effIdx]);
        if (sched) sched.note(providerOf(o), { ok: true });
        const r = await wire.read(res, watched, alive, hadText);
        // What the provider says the request cost (and how much of it its cache served) when it says; else an estimate from characters.
        if (o.onUsage && (r.text || r.calls.length)) {
          const ms = Date.now() - sentAt;
          o.onUsage(r.usage
            ? { ...r.usage, exact: true, ms }
            : { in: estimate(chars === undefined ? sizeOf(msgs) : chars), out: estimate(r.text.length + r.calls.reduce((n, c) => n + c.args.length + c.name.length, 0)), ms });
        }
        if (r.text || r.calls.length || empty >= 2) return r;
        empty++;                                   // an answer with nothing in it: ask again
        failure = 'The provider returned an empty answer.';
      } else {
        failure = 'Request failed (' + res.status + ').';
        try { const j = await res.json(); if (j && j.error) failure = short(j.error.message || j.error) || failure; } catch (e) {}
        // The provider is at its limit: fewer requests go out at once for a while.
        if (res.status === 429 || res.status === 503 || res.status === 529) sched && sched.note(providerOf(o), { limited: true });
        // The model cannot take pictures: they become descriptions (written by a model that can see), and the
        // model is remembered as one that cannot, so nothing is sent to it twice.
        if ((res.status === 400 || res.status === 415 || res.status === 422) && !blinded && vision.hasImages(msgs) && IMAGE_RE.test(failure)) {
          blinded = true;
          vision.learn(o.model, false);
          await vision.blind(msgs, { signal: o.signal });
          attempt--;
          continue;
        }
        // The provider does not know the option that asks for usage figures: asked again without it, and never with it again.
        if ((res.status === 400 || res.status === 422) && /stream_options|include_usage/i.test(failure) && wire.dropUsage && wire.dropUsage(req.body, req.url)) {
          attempt--;
          continue;
        }
        // The provider rejected the effort setting: step down (max -> high -> provider default) and try again.
        if ((res.status === 400 || res.status === 422) && wire.effortOn(req.body) && effIdx < effTries.length - 1) {
          effIdx++;
          attempt--;
          continue;
        }
        // The history no longer fits the model: compact it hard, once, and try again; if that changes nothing (or is not enough),
        // the old part is summed up, once.
        if ((res.status === 400 || res.status === 413) && CONTEXT_RE.test(failure)) {
          if (!squeezed && compact(msgs, true)) { squeezed = true; attempt--; continue; }
          if (!summed && await checkpoint(o, msgs, true)) { summed = true; attempt--; continue; }
        }
        if (!TRANSIENT.has(res.status)) throw fatal(failure);
      }
    } catch (e) {
      if (o.signal.aborted) throw new Aborted();
      if (e && e.fatal) throw e;
      if (shown && !o.replay) throw new Error('The stream was interrupted.');
      failure = silent ? 'The provider stopped answering.' : e && e.message && RETRYABLE_RE.test(e.message) ? e.message : 'Could not reach the provider.';
    } finally {
      clearTimeout(idle);
      o.signal.removeEventListener('abort', onAbort);
      release();
    }
    if (attempt >= retries.length) throw new Error(failure);
    if (o.onRetry) o.onRetry(attempt + 1);
    await sleep(retries[attempt], o.signal);
  }
}

// A model a plugin provides (a DeepSeek Harness adapter) is called through the plugin, not over HTTP by Zenith:
// the same retries, admission control and stop handling as a request, around the plugin's stream.
async function pluginExchange(o, step) {
  const route = o.model.provider;
  let empty = 0, failure = '';
  for (let attempt = 0; ; attempt++) {
    if (o.signal.aborted) throw new Aborted();
    // Pictures cannot go through an adapter: a model that sees describes them in words first.
    if (vision.hasImages(step.msgs)) await vision.blind(step.msgs, { signal: o.signal });
    const release = sched ? await sched.acquire(providerOf(o), o.model && o.model.group, o.priority || 0, o.signal) : () => {};
    let shown = false;
    try {
      const r = await plugins.llm.stream(route, o.model.id, {
        system: step.system, messages: step.msgs.slice(1), tools: step.tools, effort: o.effort, maxTokens: MAX_OUT, signal: o.signal, sessionId: o.session,
      }, { onText: (t) => { shown = true; o.onText(t); }, onThink: () => o.onThink() });
      if (sched) sched.note(providerOf(o), { ok: true });
      if (o.onUsage && (r.text || r.calls.length)) {
        o.onUsage(r.usage || { in: estimate(step.chars === undefined ? sizeOf(step.msgs) : step.chars), out: estimate(r.text.length + r.calls.reduce((n, c) => n + c.args.length + c.name.length, 0)) });
      }
      if (r.text || r.calls.length || empty >= 2) return r;
      empty++;                                   // an answer with nothing in it: ask again
      failure = 'The provider returned an empty answer.';
    } catch (e) {
      if (o.signal.aborted || (e && e.aborted)) throw new Aborted();
      if (shown && !o.replay) throw new Error('The stream was interrupted.');
      failure = short(e && e.message) || 'The model plugin failed.';
      if (e && (e.status === 429 || e.code === 'RATE_LIMIT') && sched) sched.note(providerOf(o), { limited: true });
      if (!(e && e.retryable)) throw fatal(failure);
    } finally {
      release();
    }
    if (attempt >= retries.length) throw new Error(failure);
    await sleep(retries[attempt], o.signal);
  }
}

async function runApi(o, exchange) {
  const target = exchange ? null : providers.chatTarget(o.model.provider);
  if (!exchange && !target) throw new Error('This provider is not connected.');
  const wire = exchange ? null : wires.of(target.api);
  let definitions = o.tools;
  let pluginRevision = plugins.revision();
  // The tool schemas (40 defs, ~28 KB of JSON) and the system text are the same every round of a turn:
  // they are built once and rebuilt only when the plugin revision or the tool list changes.
  const toSchema = (t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } });
  let tools = definitions && definitions.length ? definitions.map(toSchema) : null;
  const withInstructions = (sys) => {
    const instructions = plugins.instructions();
    return sys + (instructions ? '\n\n' + instructions : '');
  };
  let system = withInstructions(o.sys);
  const refresh = () => {
    const revision = plugins.revision();
    if (revision === pluginRevision) return;
    pluginRevision = revision;
    if (definitions) definitions = toolList(o.caller);
    tools = definitions && definitions.length ? definitions.map(toSchema) : null;
    system = withInstructions(o.sys);
  };
  // Messages may carry a full earlier history (tool calls and results) when the caller keeps it across turns.
  // The reasoning of finished turns is dropped: providers want it back only inside the turn it belongs to.
  const drop = (m) => {
    if (m.trimmed === undefined && m.reasoning_content === undefined) return m;
    const { trimmed, reasoning_content, ...rest } = m;
    return rest;
  };
  const msgs = [{ role: 'system', content: system }, ...o.messages.map(drop)];
  const rounds = Math.max(2, Number(o.maxRounds) || MAX_ROUNDS);
  let out = '', summaryFailed = false;
  for (let round = 0; round < rounds; round++) {
    refresh();
    if (msgs[0].content !== system) msgs[0].content = system;
    if (round > 0 && o.inbox) for (const m of o.inbox()) msgs.push({ role: 'user', content: m });
    const last = round === rounds - 1;
    if (last) msgs.push({ role: 'user', content: LAST_ROUND });
    // One size count per round: compact() is given it, and only a compaction makes it count again.
    let chars = sizeOf(msgs);
    if (compact(msgs, false, chars)) chars = sizeOf(msgs);
    // Still large after trimming: the old part is summed up (once it fails, not again in this turn).
    if (chars >= checkpointChars() && !summaryFailed) {
      if (await checkpoint(o, msgs, false)) chars = sizeOf(msgs); else summaryFailed = true;
    }
    const make = exchange ? null : () => {
      const req = wire.build({
        target, model: o.model.id, system: msgs[0].content, messages: msgs.slice(1),
        tools: last ? null : tools, maxTokens: MAX_OUT,
      });
      if (o.model.provider === 'opencode-go') req.headers['x-opencode-session'] = o.session;
      return req;
    };
    const r = exchange
      ? await exchange(o, { msgs, system: msgs[0].content, tools: last ? null : definitions, chars })
      : await request(o, make, wire, msgs, Boolean(out), chars);
    if (r.text) out += (out ? '\n\n' : '') + r.text;
    if (!r.calls.length || last) {
      if (o.onHistory) o.onHistory([...msgs.slice(1), { role: 'assistant', content: r.text || out || '(no report)' }]);
      return out;
    }
    const assistant = { role: 'assistant', content: r.text || null, tool_calls: r.calls.map((c, n) => ({ id: c.id || 'call_' + round + '_' + n, type: 'function', function: { name: c.name, arguments: c.args || '{}' } })) };
    if (r.reasoning) assistant.reasoning_content = r.reasoning;
    msgs.push(assistant);
    const results = await runCalls(o, assistant.tool_calls, r.finish, () => msgs);
    assistant.tool_calls.forEach((c, n) => msgs.push({ role: 'tool', tool_call_id: c.id, content: typeof results[n] === 'string' ? results[n] : JSON.stringify(results[n]) }));
    // Pictures a tool showed (view_image, a page screenshot) come after all the results of the round.
    const shown = vision.take(o.caller);
    if (shown.length) msgs.push(await seeing(o, shown));
  }
  return out;
}

// The tool calls of one round, as the model wrote them. Calls that only look (o.parallel(name, args): reading files, searching,
// fetching a page) run together, up to PARALLEL_CALLS at a time: five reads cost the time of the slowest, not of all five. Anything
// that changes something or waits is a barrier: the looking calls before it are done first, it runs alone, and the ones after it start
// when it has finished, so the order of effects is the order the model wrote. The results come back in that order too.
const PARALLEL_CALLS = 8;
// `history` gives a tool the conversation as it stands (subagent_fork starts an agent from it): the 4th argument of callTool.
async function runCalls(o, calls, finish, history) {
  const results = new Array(calls.length);
  const parsed = calls.map((c) => {
    let args = null;
    try { args = JSON.parse(c.function.arguments || '{}'); } catch (e) {}
    // Arguments that are not JSON would be sent back to the provider as they are and rejected there.
    if (!args || typeof args !== 'object') { c.function.arguments = '{}'; return null; }
    return args;
  });
  const one = async (n) => {
    if (!parsed[n]) return { error: finish === 'length' ? CUT_OFF : 'The arguments were not valid JSON; nothing was done. Send the call again.' };
    return o.callTool(calls[n].function.name, parsed[n], o.signal, { history });
  };
  const together = (n) => typeof o.parallel === 'function' && parsed[n] && o.parallel(calls[n].function.name, parsed[n]) === true;
  for (let n = 0; n < calls.length;) {
    if (!together(n)) { results[n] = await one(n); n++; }
    else {
      const run = [];
      for (; n < calls.length && run.length < PARALLEL_CALLS && together(n); n++) run.push(n);
      const got = await Promise.all(run.map(one));
      run.forEach((at, k) => { results[at] = got[k]; });
    }
    if (o.signal.aborted) throw new Aborted();
  }
  return results;
}

// Pictures a tool showed: put in front of a model that can see them, or written out for one that cannot.
async function seeing(o, shown) {
  const names = shown.map((s) => s.name).join(', ');
  if (vision.canSee(o.model) !== 'no') {
    return { role: 'user', content: vision.compose('Zenith: ' + (shown.length > 1 ? 'the pictures' : 'the picture') + ' you asked to see (' + names + ').', shown) };
  }
  const text = await vision.describe(shown, shown.map((s) => s.question).filter(Boolean).join(' '), { signal: o.signal });
  return { role: 'user', content: 'Zenith: you cannot see pictures, so ' + (text ? 'a vision model described ' + names + ' for you:\n' + text : names + ' could not be shown: no connected model can see pictures') + '.' };
}

/* ---------- CLI sessions ---------- */
// o.cli is a handle the caller keeps per agent ({ ref, model }); o.resumeInput is what is new since the
// last turn. With both, the turn resumes the CLI's own session, which still holds every tool call and
// result, instead of starting a new process from a text transcript that remembers none of it.
const resumeOf = (o) => (o.cli && o.cli.ref && o.cli.model === o.model.id && typeof o.resumeInput === 'string' && o.resumeInput.trim() ? o.cli.ref : null);
const keepSession = (o, ref) => { if (o.cli && ref) { o.cli.ref = ref; o.cli.model = o.model.id; } };
// A turn that broke off (an error, the user's Stop) leaves the CLI's own session behind, with every tool call and result of it.
// With o.keepOnError (the user's own conversation: chat.cjs) the handle keeps it, so that "continue" resumes that session and the agent
// still knows what it was doing, instead of starting a new process from a transcript of the messages only. If the session turns out to
// be gone, withSession starts over from the transcript.
const keepBroken = (o, ref) => { if (o.keepOnError) keepSession(o, ref); };
// A resumed session that is gone (cleaned up, another machine) fails before it does anything: start over from the transcript.
async function withSession(run, o) {
  if (!resumeOf(o)) return run(o);
  let acted = false;
  const seen = { ...o, onText: (t) => { acted = true; o.onText(t); }, onThink: () => { acted = true; o.onThink(); } };
  try { return await run(seen); }
  catch (e) {
    if ((e && e.aborted) || o.signal.aborted || acted) throw e;
    o.cli.ref = null;
    return run(o);
  }
}

const EXIT_GRACE = 15000;   // a CLI that has answered gets this long to exit on its own before it is ended

// A CLI process that hangs would hold its agent (and everyone waiting for it) forever. It counts as alive
// while it prints something or has a tool call running; silent beyond the limit, it is ended and the turn fails,
// which lets the swarm move the agent to another model.
function watchCli(o, child, onDead) {
  let first = true, last = Date.now();
  const started = last;
  const t = setInterval(() => {
    // A CLI that has not printed its first line yet gets the start-up grace: a cold cmd.exe start on
    // Windows is slow and says nothing while it happens.
    if (first && Date.now() - started < cliStartMs()) return;
    const seen = Math.max(last, lastCall.get(o.caller) || 0);
    if ((busy.get(o.caller) || 0) > 0 || Date.now() - seen < CLI_IDLE_MS) return;
    clearInterval(t);
    onDead();
    killTree(child);
  }, Math.min(15000, Math.max(1000, CLI_IDLE_MS / 4)));
  t.unref();
  return {
    alive: () => { first = false; last = Date.now(); },
    stop: () => {
      clearInterval(t);
      // The signs of life of this agent are only needed while its turn runs.
      if ((busy.get(o.caller) || 0) === 0) { busy.delete(o.caller); lastCall.delete(o.caller); }
    },
  };
}

/* ---------- Claude Code CLI ---------- */
async function runClaude(o) {
  const bin = clis.pathOf('claude-code');
  if (!bin) throw new Error('Claude Code is not connected.');
  const viaCmd = WIN && /\.(cmd|bat)$/i.test(bin);
  const resume = resumeOf(o);
  const sid = resume || crypto.randomUUID();
  // Lean run: no built-in tools, settings files (their hooks and plugins) or skills; only Zenith's MCP tools.
  // Claude Code still adds a small environment block of its own; only --bare removes it, and --bare skips the subscription login.
  const args = ['-p', '--model', o.model.id, '--output-format', 'stream-json', '--include-partial-messages', '--verbose',
    '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', resume ? '--resume' : '--session-id', sid];
  if (o.effort) args.push('--effort', o.effort);
  const cleanup = [];
  if (o.tools && o.tools.length) {
    const b = await bridgeRun(o.caller);
    const cfg = tmpFile('mcp', '.json');
    fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { zenith: { type: 'stdio', command: b.node, args: [b.script, b.run], env: { ELECTRON_RUN_AS_NODE: '1' } } } }));
    cleanup.push(b.cleanup, () => { try { fs.unlinkSync(cfg); } catch (e) {} });
    args.push('--mcp-config', cfg, '--allowedTools', o.tools.map((t) => 'mcp__zenith__' + t.name).join(','));
  }
  let input = resume ? o.resumeInput : transcript(o.messages);
  if (!viaCmd) args.push('--system-prompt', o.sys); else if (!resume) input = o.sys + '\n\n' + input;
  return new Promise((resolve, reject) => {
    const child = spawnCli(bin, args, { MCP_TOOL_TIMEOUT: String(TOOL_TIMEOUT_S * 1000), MCP_TIMEOUT: '30000' });
    const onAbort = () => killTree(child);
    o.signal.addEventListener('abort', onAbort, { once: true });
    let out = '', got = false, sep = false, failed = null, err = '', dead = false, usage = null;
    const startedAt = Date.now();
    const watch = watchCli(o, child, () => { dead = true; });
    lines(child.stdout, (l) => {
      watch.alive();
      let j; try { j = JSON.parse(l); } catch (e) { return; }
      if (j.type === 'stream_event' && j.event) {
        const ev = j.event;
        if (ev.type === 'message_start') sep = got;
        else if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta' && ev.delta.text) {
          if (sep) { out += '\n\n'; o.onText('\n\n'); sep = false; }
          got = true; out += ev.delta.text; o.onText(ev.delta.text);
        } else if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'thinking_delta') o.onThink();
      } else if (j.type === 'result') {
        const u = j.usage || {};
        usage = cliUsage((u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), u.cache_read_input_tokens, u.output_tokens, startedAt);
        if (j.is_error) failed = short(j.result || j.error || 'Claude Code returned an error.');
        else if (!got && typeof j.result === 'string' && j.result) { got = true; out = j.result; o.onText(j.result); }
        settle('result');
      }
    });
    // The answer is complete with the result event; the CLI then needs most of a second to shut down
    // (MCP bridge included), so the turn ends right away and the process exits on its own.
    let settled = false;
    function settle(code) {
      if (settled) return;
      settled = true;
      o.signal.removeEventListener('abort', onAbort);
      watch.stop();
      cleanup.forEach((f) => f());         // the CLI read these files at start-up; it needs none of them now
      keepBroken(o, sid);
      if (code === 'result') setTimeout(() => killTree(child), EXIT_GRACE).unref();
      if (o.signal.aborted) return reject(new Aborted());
      if (dead) return reject(new Error('Claude Code stopped responding.'));
      if (failed) return reject(new Error(failed));
      if (!got) return reject(new Error(short(err) || 'Claude Code exited (' + code + ').'));
      if (o.onUsage) o.onUsage(usage || { in: estimate(input.length + o.sys.length), out: estimate(out.length) });
      keepSession(o, sid);
      resolve(out);
    }
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.on('error', () => { failed = 'Claude Code could not be started.'; });
    child.on('close', (code) => {
      cleanup.forEach((f) => f());
      settle(code);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

/* ---------- Codex CLI ---------- */
const CODEX_OFF = ['plugins', 'apps', 'multi_agent', 'image_generation', 'shell_tool', 'unified_exec', 'view_image', 'goals', 'hooks',
  'skill_search', 'tool_suggest', 'browser_use', 'computer_use', 'sleep_tool', 'in_app_browser', 'workspace_dependencies', 'skill_mcp_dependency_install'];
const tomlStr = (s) => (s.includes("'") ? null : "'" + s.replace(/\\/g, '/') + "'");

// Codex 0.170 brings a multi-agent layer of its own (spawn_agent, wait_agent and more, plus a developer rule about when to use
// them) that the model catalog switches on whatever features.multi_agent says. It collides with Zenith's team tools: the model
// weighs two kinds of sub-agents and, told "only when the user explicitly asks", does the work alone instead of calling team_start
// (a lead on GPT-6.2 built a page by itself and, asked why, quoted that rule). These keys take the tools and both hints out of
// what the model sees (checked with `codex debug prompt-input`: no spawn_agent and no multi_agent text left). A Codex that does
// not know them refuses to start ("invalid type: map, expected a boolean"); runCodex then starts again without them, for good.
const CODEX_AGENTS_OFF = ['features.multi_agent_v2.disable_native_tools=true', 'features.multi_agent_v2.usage_hint_enabled=false', "features.multi_agent_v2.multi_agent_mode_hint_text=''"];
let codexAgentKeys = true;
const configRefused = (text) => /invalid type: map|expected a boolean|unknown field[^\n]*multi_agent_v2|multi_agent_v2[^\n]*(unknown|invalid)/i.test(String(text || ''));

// The "-c key=value" switches that turn off what a Zenith chat does not need; agentKeys: also take out Codex's own sub-agents.
function codexFeatureArgs(agentKeys) {
  const args = [];
  for (const c of ['include_environment_context', 'include_permissions_instructions', 'include_apps_instructions', 'include_collaboration_mode_instructions']) args.push('-c', c + '=false');
  args.push('-c', 'project_doc_max_bytes=0', '-c', 'web_search=disabled');
  for (const f of CODEX_OFF) args.push('-c', 'features.' + f + '=false');
  if (agentKeys) for (const c of CODEX_AGENTS_OFF) args.push('-c', c);
  return args;
}

async function runCodex(o) {
  try { return await runCodexOnce(o, codexAgentKeys); }
  catch (e) {
    if (codexAgentKeys && e && e.configRefused) { const text = await runCodexOnce(o, false); codexAgentKeys = false; return text; }
    throw e;
  }
}

async function runCodexOnce(o, agentKeys) {
  const bin = clis.pathOf('codex');
  if (!bin) throw new Error('Codex is not connected.');
  const resume = resumeOf(o);
  const args = resume
    ? ['exec', 'resume', '--json', '--skip-git-repo-check', '-m', o.model.id, '-c', "sandbox_mode='read-only'"]
    : ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'read-only', '-m', o.model.id];
  const cleanup = [];
  // Our prompt replaces Codex's built-in coding-agent prompt; context blocks and tools a chat doesn't need are off.
  // Codex always defers MCP tools behind its tool search, so it is told where ours are. Without the agent keys it also still has
  // its own spawn_agent and a rule that sub-agents need an explicit request: it is told that rule is not about Zenith's tools.
  const withTools = Boolean(o.tools && o.tools.length);
  const sys = withTools
    ? o.sys + '\n\nYour tools are on the MCP server "zenith": ' + o.tools.map((t) => 'mcp__zenith__' + t.name).join(', ') +
      (agentKeys
        ? '. Find them with tool search. They are the only agent tools you have: use them as your instructions say.'
        : '. Find them with tool search. Never use spawn_agent or other built-in agent tools. Zenith\'s tools above are the subagents here, and Codex\'s own rule that sub-agents need an explicit request does not apply to them: use them as your instructions say.')
    : o.sys;
  let input = resume ? o.resumeInput : transcript(o.messages);
  const sysFile = tmpFile('instructions', '.md');
  const sysPath = tomlStr(sysFile);
  if (sysPath) {
    fs.writeFileSync(sysFile, sys);
    cleanup.push(() => { try { fs.unlinkSync(sysFile); } catch (e) {} });
    args.push('-c', 'model_instructions_file=' + sysPath);
  } else if (!resume) input = sys + '\n\n' + input;
  args.push(...codexFeatureArgs(agentKeys));
  if (o.effort) args.push('-c', "model_reasoning_effort='" + o.effort + "'");
  if (withTools) {
    const b = await bridgeRun(o.caller);
    cleanup.push(b.cleanup);
    const [cmd, script, run] = [tomlStr(b.node), tomlStr(b.script), tomlStr(b.run)];
    if (cmd && script && run) {
      args.push('-c', 'mcp_servers.zenith.command=' + cmd, '-c', 'mcp_servers.zenith.args=[' + script + ',' + run + ']',
        '-c', "mcp_servers.zenith.env={ELECTRON_RUN_AS_NODE='1'}", '-c', 'mcp_servers.zenith.tool_timeout_sec=' + TOOL_TIMEOUT_S,
        '-c', 'mcp_servers.zenith.startup_timeout_sec=30', '-c', "mcp_servers.zenith.default_tools_approval_mode='approve'");
    }
  }
  if (resume) args.push(resume);
  args.push('-');
  return new Promise((resolve, reject) => {
    const child = spawnCli(bin, args);
    const onAbort = () => killTree(child);
    o.signal.addEventListener('abort', onAbort, { once: true });
    let out = '', failed = null, err = '', thread = resume || '', dead = false, began = false, usage = null;
    const startedAt = Date.now();
    const watch = watchCli(o, child, () => { dead = true; });
    lines(child.stdout, (l) => {
      watch.alive();
      let j; try { j = JSON.parse(l); } catch (e) { return; }
      began = true;
      if (j.type === 'thread.started' && typeof j.thread_id === 'string') thread = j.thread_id;
      else if (j.type === 'item.completed' && j.item && j.item.type === 'agent_message' && j.item.text) {
        const t = (out ? '\n\n' : '') + j.item.text;
        out += t; o.onText(t);
      } else if (j.type === 'item.started' && j.item && j.item.type === 'reasoning') o.onThink();
      else if (j.type === 'turn.failed') { failed = short((j.error && j.error.message) || 'Codex failed.'); settle('turn'); }
      else if (j.type === 'error' && j.message) failed = short(j.message);
      else if (j.type === 'turn.completed') { const u = j.usage || {}; usage = cliUsage(u.input_tokens, u.cached_input_tokens, u.output_tokens, startedAt); settle('turn'); }
    });
    // Same as Claude Code: the turn is over with turn.completed, not when the process has exited.
    let settled = false;
    function settle(code) {
      if (settled) return;
      settled = true;
      o.signal.removeEventListener('abort', onAbort);
      watch.stop();
      cleanup.forEach((f) => f());         // the CLI read these files at start-up; it needs none of them now
      keepBroken(o, thread);
      if (code === 'turn') setTimeout(() => killTree(child), EXIT_GRACE).unref();
      if (o.signal.aborted) return reject(new Aborted());
      if (dead) return reject(new Error('Codex stopped responding.'));
      if (!out) {
        const e = new Error(failed || short(err) || 'Codex exited (' + code + ').');
        // Codex refused its settings before it did anything: the agent keys are not known to this version
        if (agentKeys && !began && configRefused(err)) e.configRefused = true;
        return reject(e);
      }
      if (o.onUsage) o.onUsage(usage || { in: estimate(input.length + sys.length), out: estimate(out.length) });
      keepSession(o, thread);
      resolve(out);
    }
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.on('error', () => { failed = 'Codex could not be started.'; });
    child.on('close', (code) => {
      cleanup.forEach((f) => f());
      settle(code);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

/* ---------- Antigravity CLI (agy) ---------- */
// What is known about agy and why it is started this way is in app/agy.cjs. Each turn gets its own scratch workspace
// with the custom agent (the system prompt, no tools of its own) and the MCP config of Zenith's tool bridge; the
// prompt goes in over stdin and the answer comes back as stream-json. A later turn resumes the conversation by id.
async function runAgy(o) {
  const bin = clis.pathOf('agy');
  if (!bin) throw new Error('Antigravity is not connected.');
  const slug = await clis.agySlug(o.model.id, o.effort);
  const resume = resumeOf(o);
  const work = path.join(workDir(), 'agy-' + process.pid + '-' + (++fileSeq));
  const cleanup = [() => { try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) {} }];
  const withTools = Boolean(o.tools && o.tools.length);
  let input;
  try {
    fs.mkdirSync(path.join(work, '.agents', 'agents'), { recursive: true });
    const sys = withTools
      ? o.sys + '\n\nYour tools are the Zenith tools (the MCP server "zenith"). You have nothing else: no shell, no file or browser tools of your own, no built-in subagents; subagents only exist through Zenith\'s subagent tools.'
      : o.sys;
    fs.writeFileSync(path.join(work, '.agents', 'agents', agy.AGENT + '.md'), agy.agentFile(sys));
    if (withTools) {
      const b = await bridgeRun(o.caller);
      cleanup.push(b.cleanup);
      fs.writeFileSync(path.join(work, '.agents', 'mcp_config.json'), JSON.stringify(agy.mcpConfig({
        command: b.node, args: [b.script, b.run], tools: o.tools.map((t) => t.name), timeoutSeconds: TOOL_TIMEOUT_S,
      })));
    }
    input = resume ? o.resumeInput : transcript(o.messages);
  } catch (e) { cleanup.forEach((f) => f()); throw e; }
  const args = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--model', slug, '--agent', agy.AGENT,
    '--disable-slash-commands', '--settings', JSON.stringify(agy.settings())];
  if (resume) args.push('--conversation', resume);
  return new Promise((resolve, reject) => {
    const child = spawnCli(bin, args, null, work);
    const onAbort = () => killTree(child);
    o.signal.addEventListener('abort', onAbort, { once: true });
    let out = '', got = false, lastStep = null, failed = null, err = '', dead = false, conversation = resume || '', usage = null;
    const startedAt = Date.now();
    const watch = watchCli(o, child, () => { dead = true; });
    const text = agy.textFilter((t, step) => {
      if (step !== lastStep) { if (got) { out += '\n\n'; o.onText('\n\n'); } lastStep = step; }
      got = true; out += t; o.onText(t);
    });
    lines(child.stdout, (l) => {
      watch.alive();
      const ev = agy.parseLine(l);
      if (!ev) return;
      if (ev.type === 'init') { if (ev.conversation) conversation = ev.conversation; o.onThink(); }
      else if (ev.type === 'text') text.push(ev);
      else if (ev.type === 'tool') { if (ev.state === 'ACTIVE') o.onThink(); }
      else if (ev.type === 'result') {
        text.end();
        if (ev.conversation) conversation = ev.conversation;
        usage = ev.usage;
        if (!got && ev.response && ev.status === 'SUCCESS') { got = true; out = ev.response.replace(/^\[N\]\s*/, '').trim(); o.onText(out); }
        if (ev.status !== 'SUCCESS' && !(got && ev.status === 'WAITING')) failed = short(ev.error || 'Antigravity ended with status ' + (ev.status || 'unknown').toLowerCase() + '.');
        settle('result');
      }
    });
    // The turn is over with the result event: closing stdin lets agy shut down on its own.
    let settled = false;
    function settle(code) {
      if (settled) return;
      settled = true;
      o.signal.removeEventListener('abort', onAbort);
      watch.stop();
      keepBroken(o, conversation);
      if (code === 'result') { try { child.stdin.end(); } catch (e) {} setTimeout(() => killTree(child), EXIT_GRACE).unref(); }
      if (o.signal.aborted) return reject(new Aborted());
      if (dead) return reject(new Error('Antigravity stopped responding.'));
      if (failed) return reject(new Error(failed));
      if (!got) return reject(new Error(short(err) || 'Antigravity exited (' + code + ').'));
      if (o.onUsage) {
        const u = usage || {};
        o.onUsage((u.total_tokens && cliUsage((u.input_tokens || 0) + (u.cache_read_tokens || 0), u.cache_read_tokens, u.output_tokens, startedAt)) || { in: estimate(input.length + o.sys.length), out: estimate(out.length) });
      }
      keepSession(o, conversation);
      resolve(out);
    }
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.on('error', () => { failed = 'Antigravity could not be started.'; });
    child.on('close', (code) => {
      cleanup.forEach((f) => f());
      settle(code);
    });
    child.stdin.on('error', () => {});
    child.stdin.write(JSON.stringify({ event: 'user', message: { content: input } }) + '\n');
  });
}

/* o: { model:{group,provider,id}, sys, messages:[{role,content}], caller, tools:[{name,description,parameters}]|null,
        session, signal, onText(t), onThink(), callTool(name,args), inbox()->[string],
        parallel(name,args)->bool: true for a call that only looks, so that a round of them runs together (runCalls),
        onSumUp(): the old part of a very long history is about to be written up as a checkpoint (checkpoint()),
        replay: true when the text is not shown live (a broken stream may then be replayed),
        cli: {ref,model} session handle kept by the caller, resumeInput: what is new since the last turn,
        keepOnError: true keeps the CLI session when the turn breaks off, so the next turn resumes it,
        maxRounds }  ->  final text */
function turn(o) {
  const m = o.model || {};
  const full = { onText: () => {}, onThink: () => {}, callTool: async () => ({ error: 'No tools.' }), inbox: null, ...o, effort: cleanEffort(o.effort) };
  if (o.signal && o.signal.aborted) return Promise.reject(new Aborted());
  if (m.group === 'api') return plugins.llm.has(m.provider) ? runApi(full, pluginExchange) : runApi(full);
  const instructions = plugins.instructions();
  if (instructions) full.sys += '\n\n' + instructions;
  if (full.cli) {
    const revision = plugins.revision();
    if (full.cli.pluginRevision !== revision && (revision > 0 || full.cli.pluginRevision !== undefined)) {
      full.resumeInput = (full.resumeInput || '') + '\n\nInstalled plugins changed. Use the current Zenith tool list.\n' + (instructions || 'No plugin instructions are active.');
    }
    full.cli.pluginRevision = revision;
  }
  if (m.group === 'subs' && m.provider === 'claude-code') return withSession(runClaude, full);
  if (m.group === 'subs' && m.provider === 'codex') return withSession(runCodex, full);
  if (m.group === 'subs' && m.provider === 'agy') return withSession(runAgy, full);
  return Promise.reject(new Error('Unknown model.'));
}

module.exports = { turn, setRetry, setTools, setScheduler, compact, sizeOf, asarUnpacked, codexFeatureArgs, configRefused, CODEX_AGENTS_OFF };
