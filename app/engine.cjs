'use strict';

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
const { shownVersion } = require('./textutil.cjs');
const rust = require('./rust-bridge.cjs');

const WIN = process.platform === 'win32';
const MAX_ROUNDS = 160, TOOL_TIMEOUT_S = 1900, PARALLEL_CALLS = 8, EXIT_GRACE = 15000, MAX_OUT = 8192;
const envList = (v) => String(v || '').split(',').map(Number).filter((n) => n > 0);
const RETRIES = envList(process.env.ZENITH_RETRIES).length ? envList(process.env.ZENITH_RETRIES) : [1500, 4000, 10000];
let retries = RETRIES;
function setRetry(count, wait) {
  const n = Number(count);
  if (!Number.isInteger(n) || n < 0 || n > 10 || !['short', 'normal', 'long'].includes(wait)) return retries;
  if (n === 3 && wait === 'normal') return (retries = RETRIES);
  return (retries = rust.callSync('codex.engine.retry_schedule', { count: n, waitMode: wait }));
}

const isRetryable = (msg) => rust.callSync('codex.engine.is_retryable_message', { message: String(msg || '') });
const IDLE_MS = Number(process.env.ZENITH_IDLE_MS) || 300000;
const CONTEXT_CHARS = Number(process.env.ZENITH_CONTEXT_CHARS) || 320000;
const CLI_IDLE_MS = Number(process.env.ZENITH_CLI_IDLE_MS) || 600000;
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

const normalizeHistory = (msgs) => (!Array.isArray(msgs) || msgs.length <= 1 ? msgs : rust.callSync('codex.history.normalize', { messages: msgs }));
const parseRetryAfterMs = (headers) => { const raw = headers && typeof headers.get === 'function' ? headers.get('retry-after') : null; return raw ? rust.callSync('codex.retry.parse_after_ms', { header: String(raw), nowMs: Date.now() }) : 0; };
const retryWaitMs = (attempt, retryAfterMs) => rust.callSync('codex.retry.wait_ms', { baseMs: retries[attempt] || 1500, retryAfterMs: retryAfterMs || 0, jitterUnit: Math.random() });
const safeTruncateHead = (s, n) => rust.callSync('core.safe_head', { text: String(s == null ? '' : s), maxBytes: Math.max(0, Number(n) || 0) });
const safeTruncateTail = (s, n) => rust.callSync('core.safe_tail', { text: String(s == null ? '' : s), maxBytes: Math.max(0, Number(n) || 0) });
const sizeOf = (msgs) => (Array.isArray(msgs) && msgs.length ? rust.callSync('codex.history.size_chars', { messages: msgs }) : 0);

function compact(msgs, force, chars) {
  if (!Array.isArray(msgs) || msgs.length <= 1) return false;
  if (!force && chars !== undefined && chars < CONTEXT_CHARS) return false;
  const res = rust.callSync('codex.history.compact', { messages: msgs, force: Boolean(force), contextChars: chars === undefined ? CONTEXT_CHARS : 0 });
  if (!res || !res.changed) return false;
  msgs.splice(0, msgs.length, ...res.messages);
  return true;
}

const checkpointChars = () => Number(process.env.ZENITH_CHECKPOINT_CHARS) || Math.round(CONTEXT_CHARS * 1.3);
const checkpointTail = (hard) => (Number(process.env.ZENITH_CHECKPOINT_TAIL) || Math.round(CONTEXT_CHARS * 0.4)) / (hard ? 3 : 1);
async function checkpoint(o, msgs, hard) {
  const cut = rust.callSync('codex.history.checkpoint_cut', { messages: msgs, tail: checkpointTail(hard) });
  const from = sizeOf([msgs[1]]) <= 20000 ? 2 : 1;
  if (cut >= msgs.length || cut <= from) return false;
  const head = msgs.slice(from, cut);
  if (sizeOf(head) < 8000) return false;
  if (o.onSumUp) await o.onSumUp();
  const P = require('./harness/prompts.cjs');
  let summary = '';
  try {
    summary = String(await turn({
      model: o.model, sys: P.COMPACT, messages: [{ role: 'user', content: rust.callSync('codex.history.history_text', { messages: head }) + '\n\nWrite the checkpoint now.' }],
      caller: (o.caller || 'agent') + '-checkpoint', session: (o.session || 'x') + '-checkpoint', signal: o.signal, tools: null,
      priority: o.priority, onUsage: o.onUsage, replay: true,
    }) || '').trim();
  } catch (e) { if (o.signal.aborted || (e && e.aborted)) throw new Aborted(); return false; }
  if (summary.length < 80) return false;
  msgs.splice(from, cut - from, { role: 'user', content: P.CHECKPOINT_PREFIX + '\n\n<checkpoint>\n' + summary + '\n</checkpoint>' });
  return true;
}

let work = null, fileSeq = 0, sched = null, bridge = null, toolList = () => [], toolCall = async () => ({ error: 'No tools.' });
const setScheduler = (s) => { sched = s; };
const setTools = (list, call) => { toolList = list; toolCall = call; };
const workDir = () => {
  const d = path.join(app.getPath('userData'), 'chat');
  if (work !== d) { work = d; fs.mkdirSync(work, { recursive: true }); try { rust.callSync('codex.engine.sweep_stale', { dir: work, maxAgeSecs: 86400 }); } catch (e) {} }
  return work;
};
const tmpFile = (prefix, ext) => { const dir = workDir(); if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); return path.join(dir, prefix + '-' + process.pid + '-' + (++fileSeq) + ext); };
const short = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 240);
const transcript = (messages) => rust.callSync('codex.history.transcript', { messages });
const asarUnpacked = (p) => String(p).replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');

function spawnCli(bin, args, env, cwd) {
  let cmd = bin, argv = args;
  const opts = { cwd: cwd || workDir(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...(env || {}) } };
  if (WIN && /\.(cmd|bat)$/i.test(bin)) {
    cmd = process.env.ComSpec || 'cmd.exe';
    argv = ['/d', '/s', '/c', rust.callSync('codex.engine.quote_win_cmd', { bin, args })];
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
    if (pos) buf = buf.slice(pos);
  });
  stream.on('end', () => { const l = buf.trim(); if (l) onLine(l); });
}

const providerOf = (o) => (o && o.model && o.model.provider) || 'unknown';
const estimate = (chars) => Math.ceil(Math.max(0, chars) / 4);
const estUsage = (chars, msgs, r) => ({ in: estimate(chars === undefined ? sizeOf(msgs) : chars), out: estimate(r.text.length + r.calls.reduce((n, c) => n + c.args.length + c.name.length, 0)) });
function cliUsage(read, cached, written, startedAt) {
  const n = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);
  const inTok = n(read), outTok = n(written);
  return inTok || outTok ? { in: inTok, out: outTok, cached: Math.min(n(cached), inTok), exact: true, ms: Date.now() - startedAt } : null;
}

const busy = new Map(), lastCall = new Map(), cliModels = new Map(), apiEffort = new Map();
function ensureBridge() {
  if (bridge) return bridge;
  const token = crypto.randomBytes(24).toString('hex'), tokenBuf = Buffer.from(token);
  bridge = new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const reply = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(obj ? JSON.stringify(obj) : ''); };
      if (req.method !== 'POST') return reply(404);
      let body = ''; req.setEncoding('utf8');
      req.on('data', (d) => { body += d; if (body.length > 2e6) req.destroy(); });
      req.on('end', async () => {
        let j; try { j = JSON.parse(body); } catch (e) { return reply(400); }
        const t = Buffer.from(String((j && j.token) || ''));
        if (t.length !== tokenBuf.length || !crypto.timingSafeEqual(t, tokenBuf)) return reply(403);
        try {
          if (req.url === '/tools') return reply(200, { tools: toolList(String(j.agent || '')) });
          if (req.url !== '/call') return reply(404);
          const who = String(j.agent || '');
          busy.set(who, (busy.get(who) || 0) + 1); lastCall.set(who, Date.now());
          try {
            const result = await toolCall(who, String(j.name || ''), j.args && typeof j.args === 'object' ? j.args : {});
            const shown = vision.take(who);
            if (shown.length && cliModels.has(who) && !(await vision.sees(cliModels.get(who)))) {
              const words = await lookedAt(shown);
              return reply(200, { result: typeof result === 'string' ? result + '\n\n' + words : { ...(result && typeof result === 'object' ? result : {}), pictures: words }, images: [] });
            }
            return reply(200, { result, images: shown.map((i) => ({ name: i.name, mediaType: i.mediaType, data: i.data })) });
          } finally { busy.set(who, Math.max(0, (busy.get(who) || 1) - 1)); lastCall.set(who, Date.now()); }
        } catch (e) { return reply(200, { result: { error: short(e && e.message) || 'Tool failed.' } }); }
      });
    });
    srv.requestTimeout = 0; srv.headersTimeout = 60000; srv.timeout = 0;
    srv.on('error', (e) => { bridge = null; reject(e); });
    srv.listen(0, '127.0.0.1', () => resolve({ url: 'http://127.0.0.1:' + srv.address().port, token }));
  });
  return bridge;
}

async function bridgeRun(caller, model) {
  if (model) { cliModels.delete(caller); cliModels.set(caller, model); if (cliModels.size > 200) cliModels.delete(cliModels.keys().next().value); }
  const b = await ensureBridge(), run = tmpFile('bridge', '.json');
  fs.writeFileSync(run, JSON.stringify({ url: b.url, token: b.token, agent: caller }));
  return { run, script: asarUnpacked(path.join(__dirname, 'harness', 'mcp-bridge.cjs')), node: process.execPath, cleanup: () => { try { fs.unlinkSync(run); } catch (e) {} } };
}

const cleanEffort = (e) => (['low', 'medium', 'high', 'xhigh', 'max'].includes(e) ? e : null);
const effortLadder = (e) => rust.callSync('codex.engine.effort_ladder', { effort: e || null });
const USER_AGENT = () => 'zenith/' + shownVersion(app.getVersion());

async function request(o, make, wire, msgs, hadText, chars) {
  const effKey = o.model.provider + '/' + o.model.id + '/' + (o.effort || '');
  const effTries = o.effort ? (apiEffort.has(effKey) ? [apiEffort.get(effKey)] : effortLadder(o.effort)) : [null];
  let effIdx = 0, squeezed = false, summed = false, empty = 0, blinded = false;
  for (let attempt = 0; ; attempt++) {
    if (o.signal.aborted) throw new Aborted();
    const req = make();
    if (effTries[0]) wire.setEffort(req.body, effTries[0]);
    const release = sched ? await sched.acquire(providerOf(o), o.model && o.model.group, o.priority || 0, o.signal) : () => {};
    const slotAt = Date.now(), rc = new AbortController(), onAbort = () => rc.abort();
    o.signal.addEventListener('abort', onAbort, { once: true });
    let idle = 0, silent = false, shown = false, failure = '', retryAfterMs = 0;
    const alive = () => { clearTimeout(idle); idle = setTimeout(() => { silent = true; rc.abort(); }, IDLE_MS); };
    const watched = { ...o, onText: (t) => { shown = true; o.onText(t); } };
    try {
      alive();
      const sentAt = Date.now();
      const res = await net.fetch(req.url, { method: 'POST', headers: { ...req.headers, 'User-Agent': USER_AGENT() }, body: JSON.stringify(req.body), signal: rc.signal });
      if (res.ok) {
        if (o.effort && wire.effortOn(req.body)) apiEffort.set(effKey, effTries[effIdx]);
        if (sched) sched.note(providerOf(o), { ok: true });
        const r = await wire.read(res, watched, alive, hadText);
        if (o.onUsage && (r.text || r.calls.length)) {
          const ms = Date.now() - sentAt, wait = release.waited || 0;
          o.onUsage(r.usage ? { ...r.usage, exact: true, ms, wait } : { ...estUsage(chars, msgs, r), ms, wait });
        }
        if (r.text || r.calls.length || empty >= 2) return r;
        empty++; failure = 'The provider returned an empty answer.';
      } else {
        retryAfterMs = parseRetryAfterMs(res.headers);
        failure = 'Request failed (' + res.status + ').';
        try { const j = await res.json(); if (j && j.error) failure = short(j.error.message || j.error) || failure; } catch (e) {}
        const cls = rust.callSync('codex.engine.classify_http_error', { status: res.status, failure, hasImages: vision.hasImages(msgs) });
        if (cls.limited && sched) sched.note(providerOf(o), { limited: true, at: slotAt });
        if (!blinded && cls.visionRefusal) { blinded = true; vision.learn(o.model, false); await vision.blind(msgs, { signal: o.signal }); attempt--; continue; }
        if (cls.streamOptionsRefusal && wire.dropUsage && wire.dropUsage(req.body, req.url)) { attempt--; continue; }
        if (cls.effortRefusal && wire.effortOn(req.body) && effIdx < effTries.length - 1) { effIdx++; attempt--; continue; }
        if (cls.contextLimit) {
          if (!squeezed && compact(msgs, true)) { squeezed = true; attempt--; continue; }
          if (!summed && await checkpoint(o, msgs, true)) { summed = true; attempt--; continue; }
        }
        if (!cls.transient) throw fatal(failure);
      }
    } catch (e) {
      if (o.signal.aborted) throw new Aborted();
      if (e && e.fatal) throw e;
      if (shown && !o.replay) throw new Error('The stream was interrupted.');
      failure = silent ? 'The provider stopped answering.' : e && e.message && isRetryable(e.message) ? e.message : 'Could not reach the provider.';
    } finally { clearTimeout(idle); o.signal.removeEventListener('abort', onAbort); release(); }
    if (attempt >= retries.length) throw new Error(failure);
    if (o.onRetry) o.onRetry(attempt + 1);
    await sleep(retryWaitMs(attempt, retryAfterMs), o.signal);
  }
}

async function pluginExchange(o, step) {
  let empty = 0, failure = '';
  for (let attempt = 0; ; attempt++) {
    if (o.signal.aborted) throw new Aborted();
    if (vision.hasImages(step.msgs)) await vision.blind(step.msgs, { signal: o.signal });
    const release = sched ? await sched.acquire(providerOf(o), o.model && o.model.group, o.priority || 0, o.signal) : () => {};
    const slotAt = Date.now();
    let shown = false;
    try {
      const r = await plugins.llm.stream(o.model.provider, o.model.id, { system: step.system, messages: step.msgs.slice(1), tools: step.tools, effort: o.effort, maxTokens: MAX_OUT, signal: o.signal, sessionId: o.session }, { onText: (t) => { shown = true; o.onText(t); }, onThink: () => o.onThink() });
      if (sched) sched.note(providerOf(o), { ok: true });
      if (o.onUsage && (r.text || r.calls.length)) o.onUsage(r.usage || estUsage(step.chars, step.msgs, r));
      if (r.text || r.calls.length || empty >= 2) return r;
      empty++; failure = 'The provider returned an empty answer.';
    } catch (e) {
      if (o.signal.aborted || (e && e.aborted)) throw new Aborted();
      if (shown && !o.replay) throw new Error('The stream was interrupted.');
      failure = short(e && e.message) || 'The model plugin failed.';
      if (e && (e.status === 429 || e.code === 'RATE_LIMIT') && sched) sched.note(providerOf(o), { limited: true, at: slotAt });
      if (!(e && e.retryable)) throw fatal(failure);
    } finally { release(); }
    if (attempt >= retries.length) throw new Error(failure);
    await sleep(retries[attempt], o.signal);
  }
}

async function runApi(o, exchange) {
  const target = exchange ? null : providers.chatTarget(o.model.provider);
  if (!exchange && !target) throw new Error('This provider is not connected.');
  const wire = exchange ? null : wires.of(target.api);
  let definitions = o.tools, pluginRevision = plugins.revision();
  const toSchema = (t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } });
  const withInstructions = (sys) => { const inst = plugins.instructions(); return sys + (inst ? '\n\n' + inst : ''); };
  let tools = definitions && definitions.length ? definitions.map(toSchema) : null, system = withInstructions(o.sys);
  const drop = (m) => { if (m.trimmed === undefined && m.reasoning_content === undefined) return m; const { trimmed, reasoning_content, ...rest } = m; return rest; };
  const msgs = normalizeHistory([{ role: 'system', content: system }, ...o.messages.map(drop)]);
  const rounds = Math.max(2, Number(o.maxRounds) || MAX_ROUNDS);
  let out = '', summaryFailed = false;
  for (let round = 0; round < rounds; round++) {
    const rev = plugins.revision();
    if (rev !== pluginRevision) {
      pluginRevision = rev;
      if (definitions) definitions = toolList(o.caller);
      tools = definitions && definitions.length ? definitions.map(toSchema) : null;
      system = withInstructions(o.sys);
    }
    if (msgs[0].content !== system) msgs[0].content = system;
    if (round > 0 && o.inbox) for (const m of o.inbox()) msgs.push({ role: 'user', content: m });
    const last = round === rounds - 1;
    if (last) msgs.push({ role: 'user', content: LAST_ROUND });
    let chars = sizeOf(msgs);
    if (compact(msgs, false, chars)) chars = sizeOf(msgs);
    if (chars >= checkpointChars() && !summaryFailed) { if (await checkpoint(o, msgs, false)) chars = sizeOf(msgs); else summaryFailed = true; }
    const make = exchange ? null : () => {
      const req = wire.build({ target, model: o.model.id, system: msgs[0].content, messages: msgs.slice(1), tools: last ? null : tools, maxTokens: MAX_OUT });
      if (o.model.provider === 'opencode-go') req.headers['x-opencode-session'] = o.session;
      return req;
    };
    const r = exchange ? await exchange(o, { msgs, system: msgs[0].content, tools: last ? null : definitions, chars }) : await request(o, make, wire, msgs, Boolean(out), chars);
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
    const shown = vision.take(o.caller);
    if (shown.length) msgs.push(await seeing(o, shown));
  }
  return out;
}

async function runCalls(o, calls, finish, history) {
  const results = new Array(calls.length);
  const parsed = calls.map((c) => {
    let args = null; try { args = JSON.parse(c.function.arguments || '{}'); } catch (e) {}
    if (!args || typeof args !== 'object') { c.function.arguments = '{}'; return null; }
    return args;
  });
  const one = (n) => (!parsed[n] ? { error: finish === 'length' ? CUT_OFF : 'The arguments were not valid JSON; nothing was done. Send the call again.' } : o.callTool(calls[n].function.name, parsed[n], o.signal, { history }));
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

async function seeing(o, shown) {
  const names = shown.map((s) => s.name).join(', ');
  if (await vision.sees(o.model, o.signal)) return { role: 'user', content: vision.compose('Zenith: ' + (shown.length > 1 ? 'the pictures' : 'the picture') + ' you asked to see (' + names + ').', shown) };
  return { role: 'user', content: 'Zenith: ' + await lookedAt(shown, o.signal) };
}

async function lookedAt(shown, signal) {
  const names = shown.map((s) => s.name).join(', ');
  const got = await vision.describeEach(shown, shown.map((s) => s.question).filter(Boolean).join(' '), { signal });
  if (!got.some((g) => g.text)) return vision.undescribed(names, got[0] && got[0].why ? got[0].why : 'no connected model can see pictures');
  const body = got.length === 1 ? got[0].text : got.map((g) => '[' + g.name + '] ' + (g.text || 'NOT DESCRIBED: ' + g.why + '. Do not guess what it shows.')).join('\n\n');
  return vision.described(names, body);
}

const resumeOf = (o) => (o.cli && o.cli.ref && o.cli.model === o.model.id && typeof o.resumeInput === 'string' && o.resumeInput.trim() ? o.cli.ref : null);
const keepSession = (o, ref) => { if (o.cli && ref) { o.cli.ref = ref; o.cli.model = o.model.id; } };
const canDelegate = (o) => Array.isArray(o && o.tools) && o.tools.some((tool) => tool.name === 'subagent_spawn');
const keepBroken = (o, ref) => { if (o.keepOnError) keepSession(o, ref); };
async function withSession(run, o) {
  if (!resumeOf(o)) return run(o);
  let acted = false;
  try { return await run({ ...o, onText: (t) => { acted = true; o.onText(t); }, onThink: () => { acted = true; o.onThink(); } }); }
  catch (e) { if ((e && e.aborted) || o.signal.aborted || acted) throw e; o.cli.ref = null; return run(o); }
}

function watchCli(o, child, onDead) {
  let first = true, last = Date.now(); const started = last;
  const t = setInterval(() => {
    if (first && Date.now() - started < cliStartMs()) return;
    if ((busy.get(o.caller) || 0) > 0 || Date.now() - Math.max(last, lastCall.get(o.caller) || 0) < CLI_IDLE_MS) return;
    clearInterval(t); onDead(); killTree(child);
  }, Math.min(15000, Math.max(1000, CLI_IDLE_MS / 4)));
  t.unref();
  return { alive: () => { first = false; last = Date.now(); }, stop: () => { clearInterval(t); if ((busy.get(o.caller) || 0) === 0) { busy.delete(o.caller); lastCall.delete(o.caller); } } };
}

function runCliProcess(cfg) {
  const { o, bin, args, env, cwd, cleanup, inputText, endInput, sysLen, endCode, errLabel, onLine, resolveState } = cfg;
  return new Promise((resolve, reject) => {
    const child = spawnCli(bin, args, env, cwd), onAbort = () => killTree(child);
    o.signal.addEventListener('abort', onAbort, { once: true });
    const st = { out: '', got: false, sep: false, lastStep: null, began: false, failed: null, err: '', dead: false, usage: null, sessionId: cfg.sessionId || '', extra: {} };
    const startedAt = Date.now(), watch = watchCli(o, child, () => { st.dead = true; }), text = cfg.onTextFilter ? cfg.onTextFilter(st) : null;
    let settled = false;
    function settle(code) {
      if (settled) return;
      settled = true; o.signal.removeEventListener('abort', onAbort); watch.stop(); if (text) text.end();
      cleanup.forEach((f) => f()); keepBroken(o, st.sessionId);
      if (code === endCode) { if (!endInput) try { child.stdin.end(); } catch (e) {} setTimeout(() => killTree(child), EXIT_GRACE).unref(); }
      if (o.signal.aborted) return reject(new Aborted());
      if (st.dead) return reject(new Error(`${errLabel} stopped responding.`));
      const check = resolveState(st, code, startedAt);
      if (check.error) return reject(check.error);
      if (o.onUsage) o.onUsage(st.usage || { in: estimate(inputText.length + sysLen), out: estimate(st.out.length) });
      keepSession(o, st.sessionId); resolve(st.out);
    }
    lines(child.stdout, (l) => { watch.alive(); onLine(l, st, text, settle); });
    child.stderr.setEncoding('utf8'); child.stderr.on('data', (d) => { st.err = (st.err + d).slice(-2000); });
    child.on('error', () => { st.failed = `${errLabel} could not be started.`; });
    child.on('close', (code) => { cleanup.forEach((f) => f()); settle(code); });
    child.stdin.on('error', () => {});
    if (endInput) child.stdin.end(inputText); else child.stdin.write(cfg.stdinLine);
  });
}

async function runClaude(o) {
  const bin = clis.pathOf('claude-code'); if (!bin) throw new Error('Claude Code is not connected.');
  const resume = resumeOf(o), sid = resume || crypto.randomUUID(), cleanup = [], cfg = tmpFile('mcp', '.json');
  const b = o.tools && o.tools.length ? await bridgeRun(o.caller, o.model) : null;
  if (b) cleanup.push(b.cleanup);
  const spec = rust.callSync('codex.engine.build_claude_spec', {
    modelId: o.model.id, resume, sid, effort: o.effort || '', sys: o.sys || '', cfgPath: cfg, viaCmd: WIN && /\.(cmd|bat)$/i.test(bin),
    toolNames: (o.tools || []).map((t) => t.name), ...(b ? { bridgeNode: b.node, bridgeScript: b.script, bridgeRun: b.run } : {}),
  });
  if (spec.mcpJson) { fs.writeFileSync(cfg, spec.mcpJson); cleanup.push(() => { try { fs.unlinkSync(cfg); } catch (e) {} }); }
  const input = (spec.prependSys ? o.sys + '\n\n' : '') + (resume ? o.resumeInput : transcript(o.messages));
  return runCliProcess({
    o, bin, args: spec.args, env: { MCP_TOOL_TIMEOUT: String(TOOL_TIMEOUT_S * 1000), MCP_TIMEOUT: '30000' }, cleanup,
    inputText: input, endInput: true, sysLen: o.sys.length, endCode: 'result', errLabel: 'Claude Code', sessionId: sid,
    onLine: (l, st, _t, settle) => {
      const ev = rust.callSync('codex.engine.parse_claude_line', { line: l });
      if (!ev || ev.kind === 'noop') return;
      if (ev.kind === 'message_start') st.sep = st.got;
      else if (ev.kind === 'text') { if (st.sep) { st.out += '\n\n'; o.onText('\n\n'); st.sep = false; } st.got = true; st.out += ev.text; o.onText(ev.text); }
      else if (ev.kind === 'think') o.onThink();
      else if (ev.kind === 'result') {
        st.extra.u = ev.usage || {};
        if (ev.isError) st.failed = ev.error;
        else if (!st.got && typeof ev.result === 'string' && ev.result) { st.got = true; st.out = ev.result; o.onText(ev.result); }
        settle('result');
      }
    },
    resolveState: (st, code, startedAt) => {
      if (st.extra.u) { const u = st.extra.u; st.usage = cliUsage((u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), u.cache_read_input_tokens, u.output_tokens, startedAt); }
      return st.failed ? { error: new Error(st.failed) } : !st.got ? { error: new Error(short(st.err) || 'Claude Code exited (' + code + ').') } : {};
    },
  });
}

const CODEX_AGENTS_OFF = ['features.multi_agent_v2.disable_native_tools=true', 'features.multi_agent_v2.usage_hint_enabled=false', "features.multi_agent_v2.multi_agent_mode_hint_text=''"];
let codexAgentKeys = true;
const configRefused = (text) => rust.callSync('codex.engine.codex_config_refused', { text: String(text || '') });
const codexFeatureArgs = (agentKeys) => rust.callSync('codex.engine.codex_feature_args', { agentKeys: Boolean(agentKeys) });

async function runCodex(o) {
  try { return await runCodexOnce(o, codexAgentKeys); }
  catch (e) { if (codexAgentKeys && e && e.configRefused) { const text = await runCodexOnce(o, false); codexAgentKeys = false; return text; } throw e; }
}

async function runCodexOnce(o, agentKeys) {
  const bin = clis.pathOf('codex'); if (!bin) throw new Error('Codex is not connected.');
  const resume = resumeOf(o), cleanup = [], sysFile = tmpFile('instructions', '.md');
  const b = o.tools && o.tools.length ? await bridgeRun(o.caller, o.model) : null;
  if (b) cleanup.push(b.cleanup);
  const spec = rust.callSync('codex.engine.build_codex_spec', {
    modelId: o.model.id, resume, sys: o.sys, toolNames: (o.tools || []).map((t) => t.name), agentKeys: Boolean(agentKeys),
    canDelegate: canDelegate(o), effort: o.effort || null, sysFile, ...(b ? { bridgeNode: b.node, bridgeScript: b.script, bridgeRun: b.run } : {}),
    images: Array.isArray(o.images) ? o.images : [],
  });
  let input = resume ? o.resumeInput : transcript(o.messages);
  if (spec.usedSysFile) { fs.writeFileSync(sysFile, spec.sys); cleanup.push(() => { try { fs.unlinkSync(sysFile); } catch (e) {} }); }
  else if (!resume) input = spec.sys + '\n\n' + input;
  return runCliProcess({
    o, bin, args: spec.args, cleanup, inputText: input, endInput: true, sysLen: spec.sys.length, endCode: 'turn', errLabel: 'Codex', sessionId: resume || '',
    onLine: (l, st, _t, settle) => {
      const ev = rust.callSync('codex.engine.parse_codex_line', { line: l });
      if (!ev) return;
      st.began = true;
      if (ev.kind === 'thread') st.sessionId = ev.threadId;
      else if (ev.kind === 'text') { const t = (st.out ? '\n\n' : '') + ev.text; st.out += t; o.onText(t); }
      else if (ev.kind === 'think') o.onThink();
      else if (ev.kind === 'failed') { st.failed = ev.error; settle('turn'); }
      else if (ev.kind === 'error') st.failed = ev.error;
      else if (ev.kind === 'completed') { st.extra.u = ev.usage || {}; settle('turn'); }
    },
    resolveState: (st, code, startedAt) => {
      if (st.extra.u) st.usage = cliUsage(st.extra.u.input_tokens, st.extra.u.cached_input_tokens, st.extra.u.output_tokens, startedAt);
      if (!st.out) {
        const e = new Error(st.failed || short(st.err) || 'Codex exited (' + code + ').');
        if (agentKeys && !st.began && configRefused(st.err)) e.configRefused = true;
        return { error: e };
      }
      return {};
    },
  });
}

async function runAgy(o) {
  const bin = clis.pathOf('agy'); if (!bin) throw new Error('Antigravity is not connected.');
  const slug = await clis.agySlug(o.model.id, o.effort), resume = resumeOf(o);
  const workDirRun = path.join(workDir(), 'agy-' + process.pid + '-' + (++fileSeq));
  const cleanup = [() => { try { fs.rmSync(workDirRun, { recursive: true, force: true }); } catch (e) {} }];
  const withTools = Boolean(o.tools && o.tools.length);
  let input;
  try {
    fs.mkdirSync(path.join(workDirRun, '.agents', 'agents'), { recursive: true });
    const sys = withTools ? o.sys + '\n\nUse only the tools listed by Zenith\'s MCP server. Use Zenith\'s file, shell and browser tools when listed.' + (canDelegate(o) ? ' Use Zenith\'s tools to delegate.' : '') : o.sys;
    fs.writeFileSync(path.join(workDirRun, '.agents', 'agents', agy.AGENT + '.md'), agy.agentFile(sys));
    if (withTools) {
      const b = await bridgeRun(o.caller, o.model); cleanup.push(b.cleanup);
      fs.writeFileSync(path.join(workDirRun, '.agents', 'mcp_config.json'), JSON.stringify(agy.mcpConfig({ command: b.node, args: [b.script, b.run], tools: o.tools.map((t) => t.name), timeoutSeconds: TOOL_TIMEOUT_S })));
    }
    input = resume ? o.resumeInput : transcript(o.messages);
  } catch (e) { cleanup.forEach((f) => f()); throw e; }
  const args = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--model', slug, '--agent', agy.AGENT, '--disable-slash-commands', '--settings', JSON.stringify(agy.settings())];
  if (resume) args.push('--conversation', resume);
  return runCliProcess({
    o, bin, args, cwd: workDirRun, cleanup, inputText: input, endInput: false,
    stdinLine: JSON.stringify({ event: 'user', message: { content: input } }) + '\n', sysLen: o.sys.length, endCode: 'result', errLabel: 'Antigravity', sessionId: resume || '',
    onTextFilter: (st) => agy.textFilter((t, step) => { if (step !== st.lastStep) { if (st.got) { st.out += '\n\n'; o.onText('\n\n'); } st.lastStep = step; } st.got = true; st.out += t; o.onText(t); }),
    onLine: (l, st, text, settle) => {
      const ev = agy.parseLine(l); if (!ev) return;
      if (ev.type === 'init') { if (ev.conversation) st.sessionId = ev.conversation; o.onThink(); }
      else if (ev.type === 'text') text.push(ev);
      else if (ev.type === 'tool') { if (ev.state === 'ACTIVE') o.onThink(); }
      else if (ev.type === 'result') {
        text.end(); if (ev.conversation) st.sessionId = ev.conversation; st.extra.u = ev.usage;
        if (!st.got && ev.response && ev.status === 'SUCCESS') { st.got = true; st.out = ev.response.replace(/^\[N\]\s*/, '').trim(); o.onText(st.out); }
        if (ev.status !== 'SUCCESS' && !(st.got && ev.status === 'WAITING')) st.failed = short(ev.error || 'Antigravity ended with status ' + (ev.status || 'unknown').toLowerCase() + '.');
        settle('result');
      }
    },
    resolveState: (st, code, startedAt) => {
      const u = st.extra.u || {};
      if (u.total_tokens) st.usage = cliUsage((u.input_tokens || 0) + (u.cache_read_tokens || 0), u.cache_read_tokens, u.output_tokens, startedAt);
      return st.failed ? { error: new Error(st.failed) } : !st.got ? { error: new Error(short(st.err) || 'Antigravity exited (' + code + ').') } : {};
    },
  });
}

function turn(o) {
  const m = o.model || {}, full = { onText: () => {}, onThink: () => {}, callTool: async () => ({ error: 'No tools.' }), inbox: null, ...o, effort: cleanEffort(o.effort) };
  if (o.signal && o.signal.aborted) return Promise.reject(new Aborted());
  if (m.group === 'api') return plugins.llm.has(m.provider) ? runApi(full, pluginExchange) : runApi(full);
  const instructions = plugins.instructions();
  if (instructions) full.sys += '\n\n' + instructions;
  if (full.cli) {
    const rev = plugins.revision();
    if (full.cli.pluginRevision !== rev && (rev > 0 || full.cli.pluginRevision !== undefined)) {
      full.resumeInput = (full.resumeInput || '') + '\n\nInstalled plugins changed. Use the current Zenith tool list.\n' + (instructions || 'No plugin instructions are active.');
    }
    full.cli.pluginRevision = rev;
  }
  if (m.group === 'subs' && m.provider === 'claude-code') return withSession(runClaude, full);
  if (m.group === 'subs' && m.provider === 'codex') return withSession(runCodex, full);
  if (m.group === 'subs' && m.provider === 'agy') return withSession(runAgy, full);
  return Promise.reject(new Error('Unknown model.'));
}

module.exports = { turn, setRetry, setTools, setScheduler, compact, sizeOf, normalizeHistory, parseRetryAfterMs, safeTruncateHead, safeTruncateTail, asarUnpacked, codexFeatureArgs, configRefused, CODEX_AGENTS_OFF };
