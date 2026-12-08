'use strict';
const { app, net } = require('electron');
const { spawn } = require('node:child_process');
const { killTree } = require('./proctree.cjs');
const crypto = require('node:crypto'), fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const providers = require('./providers.cjs'), wires = require('./wires.cjs'), clis = require('./clis.cjs'), agy = require('./agy.cjs');
const plugins = require('./plugins.cjs'), vision = require('./vision.cjs');
const { shownVersion } = require('./textutil.cjs');
const rust = require('./rust-bridge.cjs'), WIN = process.platform === 'win32';
const MAX_ROUNDS = 160, TOOL_TIMEOUT_S = 1900, PARALLEL_CALLS = 8, EXIT_GRACE = 15000, MAX_OUT = Math.max(4096, Number(process.env.ZENITH_MAX_OUT) || 32768), MAX_OUT_LADDER = [...new Set([MAX_OUT, 16384, 8192, 4096].filter((n) => n <= MAX_OUT))], retryOverride = (process.env.ZENITH_RETRIES || '').split(',').map(Number).filter((n) => n > 0);
const RETRIES = retryOverride.length ? retryOverride : [1500, 4000, 10000];
let retries = RETRIES;
function setRetry(count, wait) {
  const n = Number(count);
  if (!Number.isInteger(n) || n < 0 || n > 10 || !['short', 'normal', 'long'].includes(wait)) return retries; if (n === 3 && wait === 'normal') return (retries = RETRIES);
  return (retries = rust.callSync('codex.engine.retry_schedule', { count: n, waitMode: wait }));
}
const isRetryable = (msg) => rust.callSync('codex.engine.is_retryable_message', { message: String(msg || '') }), IDLE_MS = Number(process.env.ZENITH_IDLE_MS) || 300000;
const CONTEXT_CHARS = Number(process.env.ZENITH_CONTEXT_CHARS) || 320000, CLI_IDLE_MS = Number(process.env.ZENITH_CLI_IDLE_MS) || 600000;
const cliStartMs = () => Number(process.env.ZENITH_CLI_START_MS) || 20000;
const LAST_ROUND = 'You have reached the step limit of this turn. Do not call any more tools: answer now with what is done, what is left, and the files you changed.';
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
// Same count as the backend's history_size_chars (code points; a picture counts 6000), done here so a
// round does not copy the whole history, pictures included, across to the backend only to measure it.
const IMAGE_CHARS = 6000;
const PAIRS = /[\ud800-\udbff][\udc00-\udfff]/g;
const charLen = (s) => { const pairs = s.match(PAIRS); return pairs ? s.length - pairs.length : s.length; };
function sizeOf(msgs) {
  if (!Array.isArray(msgs) || !msgs.length) return 0;
  let total = 0;
  for (const m of msgs) {
    if (!m || typeof m !== 'object') continue;
    const c = m.content;
    if (typeof c === 'string') total += charLen(c);
    else if (Array.isArray(c)) for (const part of c) { if (part && part.type === 'image_url') total += IMAGE_CHARS; else if (part && typeof part.text === 'string') total += charLen(part.text); }
    if (typeof m.reasoning_content === 'string') total += charLen(m.reasoning_content);
    if (Array.isArray(m.tool_calls)) for (const tc of m.tool_calls) { const a = tc && tc.function && tc.function.arguments; if (typeof a === 'string') total += charLen(a); }
  }
  return total;
}
const compactNeeded = (msgs, force, chars, at = CONTEXT_CHARS) => Array.isArray(msgs) && msgs.length > 1 && (force || chars === undefined || chars >= at);
const compactParams = (msgs, force, chars) => ({ messages: msgs, force: Boolean(force), contextChars: chars === undefined ? CONTEXT_CHARS : 0 });
const compactApply = (msgs, res) => { if (!res || !res.changed) return false; msgs.splice(0, msgs.length, ...res.messages); return true; };
function compact(msgs, force, chars) {
  return compactNeeded(msgs, force, chars) && compactApply(msgs, rust.callSync('codex.history.compact', compactParams(msgs, force, chars)));
}
// the turn's own: a history at the limit is ~320K characters, every round while it stays there; nothing else
// touches msgs while the turn waits for it
async function compactAsync(msgs, force, chars, at) {
  return compactNeeded(msgs, force, chars, at) && compactApply(msgs, await rust.call('codex.history.compact', compactParams(msgs, force, chars)));
}
const checkpointChars = () => Number(process.env.ZENITH_CHECKPOINT_CHARS) || Math.round(CONTEXT_CHARS * 1.3);
const checkpointTail = (hard) => (Number(process.env.ZENITH_CHECKPOINT_TAIL) || Math.round(CONTEXT_CHARS * 0.4)) / (hard ? 3 : 1);
// A model's context, learned from its refusals: a history of n characters refused for its length caps that model
// at 85% of n. Later rounds (and later turns) compact below three quarters of the cap and sum up at the cap,
// so a small-context model is not refused, and resent, each time its history grows back.
const contextCap = new Map(), CAP_FLOOR = 16000;
const capKey = (o) => (o && o.model ? o.model.provider + '/' + o.model.id : '');
const capOf = (o) => contextCap.get(capKey(o)) || 0;
function learnCap(o, chars) {
  const k = capKey(o), cap = Math.max(CAP_FLOOR, Math.round(chars * 0.85));
  if (k && chars > 0 && (!contextCap.has(k) || cap < contextCap.get(k))) contextCap.set(k, cap);
}
const compactAt = (o) => { const c = capOf(o); return c ? Math.min(CONTEXT_CHARS, Math.round(c * 0.75)) : CONTEXT_CHARS; };
const checkpointAt = (o) => { const c = capOf(o); return c ? Math.min(checkpointChars(), c) : checkpointChars(); };
// A model whose answers report prompt-cache reads keeps the conversation cached between requests.
const cachingModels = new Set();
// Where the provider caches, the checkpoint is asked for at the end of the conversation as it stands: the whole
// history is read from the cache (a tenth of the price, and quick), whole rather than as a transcript with every tool
// result cut to 700 characters, and in the agent's own words. Elsewhere, or when that answer is not a checkpoint, a
// transcript of the part to replace goes to a fresh request, as before.
const SUM_UP_HERE = (P) => P.COMPACT.replace('Condense the conversation in the message below', 'Stop working for this one answer: condense this whole conversation') + '\n\nWrite the checkpoint now, as text, without calling a tool.';
async function checkpoint(o, msgs, hard, here) {
  const c = capOf(o), tail = c ? Math.min(checkpointTail(hard), c * 0.3) : checkpointTail(hard);
  const prep = await rust.call('codex.history.prepare_checkpoint', { messages: msgs, tail: Math.trunc(tail) });
  if (!prep) return false; if (o.onSumUp) await o.onSumUp();
  const P = require('./harness/prompts.cjs');
  let summary = '';
  if (here && !hard && !c && cachingModels.has(capKey(o))) {
    try { summary = String(await here(SUM_UP_HERE(P)) || '').trim(); } catch (e) { if (o.signal.aborted || (e && e.aborted)) throw new Aborted(); }
    if (summary.length < 80) summary = '';
  }
  if (!summary) try {
    summary = String(await turn({
      model: o.model, sys: P.COMPACT, messages: [{ role: 'user', content: prep.prompt }],
      caller: (o.caller || 'agent') + '-checkpoint', session: (o.session || 'x') + '-checkpoint', signal: o.signal, tools: null,
      priority: o.priority, onUsage: o.onUsage, replay: true,
    }) || '').trim();
  } catch (e) { if (o.signal.aborted || (e && e.aborted)) throw new Aborted(); return false; }
  if (summary.length < 80) return false; msgs.splice(prep.from, prep.cut - prep.from, { role: 'user', content: P.CHECKPOINT_PREFIX + '\n\n<checkpoint>\n' + summary + '\n</checkpoint>' + todoNote(o) }); return true;
}
// The agent's todo list as the harness holds it: the summary may blur or drop an item, this cannot.
function todoNote(o) {
  let list = [];
  try { list = typeof o.todos === 'function' ? o.todos() : []; } catch (e) { list = []; }
  if (!Array.isArray(list) || !list.length) return '';
  const mark = { completed: 'x', in_progress: '~' };
  return '\n\nYour todo list as it stands now ([x] done, [~] in progress):\n' + list.map((t) => '- [' + (mark[t && t.status] || ' ') + '] ' + String((t && t.content) || '')).join('\n');
}
let work = null, fileSeq = 0, sched = null, bridge = null, toolList = () => [], toolCall = async () => ({ error: 'No tools.' });
const sessionCallers = new Map();
const setScheduler = (s) => { sched = s; };
const setTools = (list, call) => { toolList = list; toolCall = call; };
const registerCaller = (caller, entry) => { if (caller && entry) sessionCallers.set(String(caller), entry); };
const unregisterCaller = (caller) => { if (caller) sessionCallers.delete(String(caller)); };
const listToolsFor = (caller) => {
  const sc = sessionCallers.get(String(caller || ''));
  return sc && typeof sc.list === 'function' ? sc.list() : toolList(caller);
};
const callToolFor = (who, name, args) => {
  const sc = sessionCallers.get(String(who || ''));
  return sc && typeof sc.call === 'function' ? sc.call(name, args, sc.signal) : toolCall(who, name, args);
};
const workDir = () => {
  const d = path.join(app.getPath('userData'), 'chat');
  if (work !== d) { work = d; fs.mkdirSync(work, { recursive: true }); try { rust.callSync('codex.engine.sweep_stale', { dir: work, maxAgeSecs: 86400 }); } catch (e) {} }
  return work;
};
const tmpFile = (prefix, ext) => { const dir = workDir(); if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); return path.join(dir, prefix + '-' + process.pid + '-' + (++fileSeq) + ext); };
const short = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 240), transcript = (messages) => rust.callSync('codex.history.transcript', { messages });
function spawnCli(bin, args, env, cwd) {
  let cmd = bin, argv = args;
  const opts = { cwd: cwd || workDir(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...(env || {}) } };
  if (WIN && /\.(cmd|bat)$/i.test(bin)) {
    cmd = process.env.ComSpec || 'cmd.exe'; opts.env.ZENITH_CLI_SHIM = bin;
    argv = ['/d', '/s', '/v:off', '/c', rust.callSync('codex.engine.quote_win_cmd', { bin: '%ZENITH_CLI_SHIM%', args })]; opts.windowsVerbatimArguments = true;
  }
  return spawn(cmd, argv, opts);
}
const providerOf = (o) => (o && o.model && o.model.provider) || 'unknown';
const estUsage = (chars, msgs, r) => rust.callSync('codex.engine.estimate_usage', { ...(chars === undefined ? { messages: msgs } : { chars }), text: r.text || '', calls: r.calls || [] });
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
          if (req.url === '/tools') return reply(200, { tools: listToolsFor(String(j.agent || '')) }); if (req.url !== '/call') return reply(404);
          const who = String(j.agent || '');
          busy.set(who, (busy.get(who) || 0) + 1); lastCall.set(who, Date.now());
          try {
            const result = await callToolFor(who, String(j.name || ''), j.args && typeof j.args === 'object' ? j.args : {}), shown = vision.take(who);
            const words = shown.length && cliModels.has(who) && !(await vision.sees(cliModels.get(who))) ? await lookedAt(shown) : null;
            return reply(200, rust.callSync('codex.engine.format_bridge_call', { result, shown, words }));
          } finally { busy.set(who, Math.max(0, (busy.get(who) || 1) - 1)); lastCall.set(who, Date.now()); }
        } catch (e) { return reply(200, { result: { error: short(e && e.message) || 'Tool failed.' } }); }
      });
    }); srv.requestTimeout = 0; srv.headersTimeout = 60000; srv.timeout = 0; srv.on('error', (e) => { bridge = null; reject(e); });
    srv.listen(0, '127.0.0.1', () => resolve({ url: 'http://127.0.0.1:' + srv.address().port, token }));
  }); return bridge;
}
async function bridgeRun(caller, model) {
  if (model) { cliModels.delete(caller); cliModels.set(caller, model); if (cliModels.size > 200) cliModels.delete(cliModels.keys().next().value); }
  const b = await ensureBridge(), run = tmpFile('bridge', '.json');
  fs.writeFileSync(run, JSON.stringify({ url: b.url, token: b.token, agent: caller }));
  return { run, script: rust.asarUnpacked(path.join(__dirname, 'harness', 'mcp-bridge.cjs')), node: process.execPath, cleanup: () => { try { fs.unlinkSync(run); } catch (e) {} } };
}
const cleanEffort = (e) => (['low', 'medium', 'high', 'xhigh', 'max'].includes(e) ? e : null), effortLadder = (e) => rust.callSync('codex.engine.effort_ladder', { effort: e || null });
let userAgent = '';
const USER_AGENT = () => (userAgent ||= 'zenith/' + shownVersion(app.getVersion()));
const apiMaxOut = new Map();
// The provider schemas of a tool list: the same list comes back every turn and every agent of a kind shares it,
// so they are kept by content (a few KB of JSON) rather than rebuilt by the backend each time.
const schemaCache = new Map();
function schemasOf(definitions) {
  const key = JSON.stringify(definitions), hit = schemaCache.get(key);
  if (hit) return hit;
  const out = rust.callSync('codex.engine.function_schemas', { definitions });
  if (schemaCache.size >= 48) schemaCache.delete(schemaCache.keys().next().value);
  schemaCache.set(key, out); return out;
}
// OpenAI routes a request to a cache machine by the start of its prompt, which every agent of a kind shares (tools,
// then the system prompt), and sends the overflow past ~15 requests a minute elsewhere; a key per conversation keeps
// each one's history where its cache is. Only for OpenAI's own API: other providers on this wire may refuse the
// field, and a refusal turns it off for that address.
const cacheKeyOff = new Set();
const cacheKeyFor = (url, o) => (/^https:\/\/api\.openai\.com\//i.test(String(url || '')) && !cacheKeyOff.has(url)
  ? 'zenith-' + require('node:crypto').createHash('sha256').update(String(o.session || o.caller || 'main')).digest('hex').slice(0, 24) : '');
async function request(o, make, wire, msgs, hadText, chars) {
  const effKey = o.model.provider + '/' + o.model.id + '/' + (o.effort || ''), effTries = o.effort ? (apiEffort.has(effKey) ? [apiEffort.get(effKey)] : effortLadder(o.effort)) : [null];
  const outKey = o.model.provider + '/' + o.model.id;
  const outTries = apiMaxOut.has(outKey) ? [apiMaxOut.get(outKey)] : MAX_OUT_LADDER;
  let effIdx = 0, outIdx = 0, squeezed = false, summed = false, empty = 0, blinded = false;
  for (let attempt = 0; ; attempt++) {
    if (o.signal.aborted) throw new Aborted();
    const req = await make(outTries[outIdx]);
    if (o.signal.aborted) throw new Aborted(); // stopped while the request was being built
    wire.setEffort(req.body, effTries[effIdx]);
    const release = sched ? await sched.acquire(providerOf(o), o.model && o.model.group, o.priority || 0, o.signal) : () => {};
    const slotAt = Date.now(), rc = new AbortController(), onAbort = () => rc.abort();
    o.signal.addEventListener('abort', onAbort, { once: true }); if (o.signal.aborted) rc.abort();
    let idle = 0, silent = false, shown = false, failure = '', retryAfterMs = 0;
    const alive = () => { clearTimeout(idle); idle = setTimeout(() => { silent = true; rc.abort(); }, IDLE_MS); };
    const watched = { ...o, onText: (t) => { shown = true; o.onText(t); } };
    try {
      alive();
      const sentAt = Date.now(), res = await net.fetch(req.url, { method: 'POST', headers: { ...req.headers, 'User-Agent': USER_AGENT() }, body: JSON.stringify(req.body), signal: rc.signal });
      if (res.ok) {
        if (o.effort && wire.effortOn(req.body)) apiEffort.set(effKey, effTries[effIdx]);
        if (outIdx > 0) apiMaxOut.set(outKey, outTries[outIdx]);
        if (sched) sched.note(providerOf(o), { ok: true });
        const r = await wire.read(res, watched, alive, hadText);
        if (o.onUsage && (r.text || r.calls.length)) {
          const ms = Date.now() - sentAt, wait = release.waited || 0;
          o.onUsage(r.usage ? { ...r.usage, exact: true, ms, wait } : { ...estUsage(chars, msgs, r), ms, wait });
        }
        if (r.text || r.calls.length || empty >= 2) return r; empty++; failure = 'The provider returned an empty answer.';
      } else {
        retryAfterMs = parseRetryAfterMs(res.headers); failure = 'Request failed (' + res.status + ').';
        try { const j = await res.json(); if (j && j.error) failure = short(j.error.message || j.error) || failure; } catch (e) {}
        const cls = rust.callSync('codex.engine.classify_http_error', { status: res.status, failure, hasImages: vision.hasImages(msgs) });
        if (cls.limited && sched) sched.note(providerOf(o), { limited: true, at: slotAt });
        if (!blinded && cls.visionRefusal) { blinded = true; vision.learn(o.model, false); await vision.blind(msgs, { signal: o.signal }); attempt--; continue; }
        if (cls.streamOptionsRefusal && wire.dropUsage && wire.dropUsage(req.body, req.url)) { attempt--; continue; }
        if (res.status === 400 && req.body.prompt_cache_key && /prompt_cache_key/i.test(failure)) { cacheKeyOff.add(req.url); attempt--; continue; }
        if (res.status === 400 && /cache_control/i.test(failure) && wire.dropCacheMarks && wire.dropCacheMarks(req.body, req.url)) { attempt--; continue; }
        if (cls.effortRefusal && wire.effortOn(req.body) && effIdx < effTries.length - 1) { effIdx++; attempt--; continue; }
        if (res.status === 400 && outIdx < outTries.length - 1 && /max[_ ]?(?:output[_ ]?|completion[_ ]?)?tokens|output.*limit|exceeds.*maximum/i.test(failure)) { outIdx++; attempt--; continue; }
        if (cls.contextLimit) {
          learnCap(o, sizeOf(msgs)); if (o.summingUp) throw fatal(failure);
          if (!squeezed && await compactAsync(msgs, true)) { squeezed = true; attempt--; continue; }
          if (!summed && await checkpoint(o, msgs, true)) { summed = true; attempt--; continue; }
        }
        if (!cls.transient) throw fatal(failure);
      }
    } catch (e) {
      if (o.signal.aborted) throw new Aborted(); if (e && e.fatal) throw e; if (shown && !o.replay) throw new Error('The stream was interrupted.');
      failure = silent ? 'The provider stopped answering.' : e && e.message && isRetryable(e.message) ? e.message : 'Could not reach the provider.';
    } finally { clearTimeout(idle); o.signal.removeEventListener('abort', onAbort); release(); }
    if (attempt >= retries.length) throw new Error(failure); if (o.onRetry) o.onRetry(attempt + 1); await sleep(retryWaitMs(attempt, retryAfterMs), o.signal);
  }
}
async function pluginExchange(o, step) {
  let empty = 0, failure = '';
  for (let attempt = 0; ; attempt++) {
    if (o.signal.aborted) throw new Aborted(); if (vision.hasImages(step.msgs)) await vision.blind(step.msgs, { signal: o.signal });
    const release = sched ? await sched.acquire(providerOf(o), o.model && o.model.group, o.priority || 0, o.signal) : () => {}, slotAt = Date.now();
    let shown = false;
    try {
      const r = await plugins.llm.stream(o.model.provider, o.model.id, { system: step.system, messages: step.msgs.slice(1), tools: step.tools, effort: o.effort, maxTokens: MAX_OUT, signal: o.signal, sessionId: o.session }, { onText: (t) => { shown = true; o.onText(t); }, onThink: () => o.onThink() });
      if (sched) sched.note(providerOf(o), { ok: true }); if (o.onUsage && (r.text || r.calls.length)) o.onUsage(r.usage || estUsage(step.chars, step.msgs, r));
      if (r.text || r.calls.length || empty >= 2) return r; empty++; failure = 'The provider returned an empty answer.';
    } catch (e) {
      if (o.signal.aborted || (e && e.aborted)) throw new Aborted(); if (shown && !o.replay) throw new Error('The stream was interrupted.');
      failure = short(e && e.message) || 'The model plugin failed.'; if (e && (e.status === 429 || e.code === 'RATE_LIMIT') && sched) sched.note(providerOf(o), { limited: true, at: slotAt });
      if (!(e && e.retryable)) throw fatal(failure);
    } finally { release(); }
    if (attempt >= retries.length) throw new Error(failure); await sleep(retries[attempt], o.signal);
  }
}
async function runApi(o, exchange) {
  const target = exchange ? null : providers.chatTarget(o.model.provider);
  if (!exchange && !target) throw new Error('This provider is not connected.');
  const wire = exchange ? null : wires.of(target.api);
  // The list is read again every round (a tool can be turned on mid-turn); its names, not its length, say
  // whether it changed, so the schemas are rebuilt only then.
  const sigOf = (defs) => plugins.revision() + ':' + (defs ? defs.map((d) => d && d.name).join(',') : '');
  let definitions = o.tools, toolsSig = sigOf(definitions);
  const schemas = () => (!exchange && definitions?.length ? schemasOf(definitions) : null);
  const withInstructions = (sys) => { const inst = plugins.instructions(); return sys + (inst ? '\n\n' + inst : ''); };
  let tools = schemas(), system = withInstructions(o.sys);
  const msgs = await rust.call('codex.history.prepare', { system, messages: o.messages }), rounds = Math.max(2, Number(o.maxRounds) || MAX_ROUNDS);
  let out = '', summaryFailed = false;
  // The last round keeps the tools: they come first in what the provider caches, and Anthropic refuses a history
  // with tool calls in it when no tools are defined. The message above asks for the answer; calls are not run.
  const makeOf = (list) => async (maxOut = MAX_OUT) => {
    const req = await wire.buildAsync({ target, model: o.model.id, system: list[0].content, messages: list.slice(1), tools, maxTokens: maxOut });
    if (o.model.provider === 'opencode-go') req.headers['x-opencode-session'] = String(o.session || ('zenith-' + (o.caller || 'main')));
    const cacheKey = cacheKeyFor(req.url, o); if (cacheKey) req.body.prompt_cache_key = cacheKey; return req;
  };
  // The checkpoint asked for on the conversation as the provider has it cached: same tools, system and history, one
  // message more. Nothing of it is shown, and a call in the answer is not run.
  const sumUpHere = exchange ? null : async (ask) => {
    const here = [...msgs, { role: 'user', content: ask }];
    const r = await request({ ...o, onText: () => {}, onThink: () => {}, onCall: null, onRetry: null, replay: true, summingUp: true }, makeOf(here), wire, here, false);
    return r.text;
  };
  for (let round = 0; round < rounds; round++) {
    const nextDefs = round > 0 && definitions ? listToolsFor(o.caller) : definitions;
    const sig = sigOf(nextDefs);
    if (sig !== toolsSig) { toolsSig = sig; definitions = nextDefs; tools = schemas(); system = withInstructions(o.sys); }
    if (msgs[0].content !== system) msgs[0].content = system; if (round > 0 && o.inbox) for (const m of o.inbox()) msgs.push({ role: 'user', content: m });
    const last = round === rounds - 1;
    if (last) msgs.push({ role: 'user', content: LAST_ROUND });
    let chars = sizeOf(msgs);
    if (await compactAsync(msgs, false, chars, compactAt(o))) chars = sizeOf(msgs);
    if (chars >= checkpointAt(o) && !summaryFailed) { if (await checkpoint(o, msgs, false, sumUpHere)) chars = sizeOf(msgs); else summaryFailed = true; }
    const make = exchange ? null : makeOf(msgs), early = new Map();
    const r = exchange ? await exchange(o, { msgs, system: msgs[0].content, tools: last ? null : definitions, chars })
      : await request(last ? o : { ...o, onCall: (c) => startEarly(o, c, early, () => msgs) }, make, wire, msgs, Boolean(out), chars);
    if (r.usage && Number(r.usage.cached) > 0) cachingModels.add(capKey(o));
    if (r.text) out += (out ? '\n\n' : '') + r.text;
    if (!r.calls.length || last) { if (o.onHistory) o.onHistory([...msgs.slice(1), { role: 'assistant', content: r.text || out || '(no report)' }]); return out; }
    const prepared = rust.callSync('codex.engine.prepare_tool_round', { response: r, round });
    const { assistant } = prepared;
    msgs.push(assistant);
    const results = await runCalls(o, prepared, () => msgs, early);
    const texts = results.map((x) => (typeof x === 'string' ? x : JSON.stringify(x)));
    sameAsBefore(msgs, assistant.tool_calls, texts);
    assistant.tool_calls.forEach((c, n) => msgs.push({ role: 'tool', tool_call_id: c.id, content: texts[n] }));
    const shown = vision.take(o.caller);
    if (shown.length) msgs.push(await seeing(o, shown));
  }
  return out;
}
// A long tool result that is the same, character for character, as one still in the history (a file read again that
// has not changed, the same search) is not sent a second time: the model has it above, and every copy would be read
// again with each later request. A result that compaction shortened is no longer the same and comes in full.
const SAME_MIN = 1500;
function sameAsBefore(msgs, calls, texts) {
  if (!texts.some((t) => t && t.length >= SAME_MIN)) return;
  const names = new Map(), seen = new Map();
  for (const m of msgs) {
    if (m.role === 'assistant' && Array.isArray(m.tool_calls)) for (const c of m.tool_calls) names.set(c.id, c.function && c.function.name);
    else if (m.role === 'tool' && typeof m.content === 'string' && m.content.length >= SAME_MIN) seen.set(m.content, names.get(m.tool_call_id) || 'tool');
  }
  texts.forEach((t, n) => {
    if (!t || t.length < SAME_MIN || !seen.has(t)) return;
    const name = calls[n] && calls[n].function ? calls[n].function.name : 'tool';
    texts[n] = '[Zenith: the same result, character for character, as an earlier ' + seen.get(t) + ' result that is still above in this conversation (nothing changed since): read it there. ' + t.length + ' characters, not repeated.]';
    if (name === 'read' || seen.get(t) === 'read') texts[n] = texts[n].replace('nothing changed since', 'the file has not changed since');
  });
}
// A web call the model finished writing while the rest of its answer still streams starts at once (the stream says a
// call is complete when the next one begins): fetching three pages overlaps with writing the calls that follow, instead
// of waiting for the end of the answer. Only side-effect-free calls the agent runs in parallel anyway; the result is
// used when the answer's call has the same name and the same arguments, character for character, and dropped if not.
const EARLY = new Set(['web_search', 'web_fetch']);
function startEarly(o, c, early, history) {
  if (!c || !EARLY.has(c.name) || typeof o.parallel !== 'function' || typeof o.callTool !== 'function') return;
  const raw = String(c.args || '').trim(); let input = null;
  try { input = JSON.parse(raw); } catch { return; }
  if (!input || typeof input !== 'object' || Array.isArray(input) || o.parallel(c.name, input) !== true) return;
  const p = Promise.resolve().then(() => o.callTool(c.name, input, o.signal, { history })); p.catch(() => {});
  const key = c.name + '\0' + raw; if (!early.has(key)) early.set(key, []); early.get(key).push(p);
}
async function runCalls(o, { assistant, inputs, invalid }, history, early) {
  const calls = assistant.tool_calls, results = new Array(calls.length);
  const one = (n) => {
    if (!inputs[n]) return invalid;
    const f = calls[n].function, started = early && early.get(f.name + '\0' + String(f.arguments || '').trim());
    return started && started.length ? started.shift() : o.callTool(f.name, inputs[n], o.signal, { history });
  };
  const together = (n) => typeof o.parallel === 'function' && inputs[n] && o.parallel(calls[n].function.name, inputs[n]) === true;
  const writePathOf = (n) => {
    const nm = calls[n].function.name, inp = inputs[n];
    if ((nm !== 'write' && nm !== 'edit') || !inp || typeof inp.path !== 'string' || !inp.path.trim()) return null;
    return inp.path.trim().replace(/\\/g, '/').toLowerCase();
  };
  for (let n = 0; n < calls.length;) {
    if (together(n)) {
      const run = [];
      for (; n < calls.length && run.length < PARALLEL_CALLS && together(n); n++) run.push(n);
      const got = await Promise.all(run.map(one));
      run.forEach((at, k) => { results[at] = got[k]; });
    } else if (writePathOf(n)) {
      const run = [], seenPaths = new Set();
      for (; n < calls.length && run.length < PARALLEL_CALLS; n++) {
        const wp = writePathOf(n);
        if (!wp || seenPaths.has(wp)) break;
        seenPaths.add(wp); run.push(n);
      }
      const got = run.length > 1 ? await Promise.all(run.map(one)) : [await one(run[0])];
      run.forEach((at, k) => { results[at] = got[k]; });
    } else {
      results[n] = await one(n); n++;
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
  const names = shown.map((s) => s.name).join(', '), got = await vision.describeEach(shown, shown.map((s) => s.question).filter(Boolean).join(' '), { signal });
  return rust.callSync('codex.engine.format_looked_at', { names, got });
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
    if (first && Date.now() - started < cliStartMs()) return; if ((busy.get(o.caller) || 0) > 0 || Date.now() - Math.max(last, lastCall.get(o.caller) || 0) < CLI_IDLE_MS) return;
    clearInterval(t); onDead(); killTree(child);
  }, Math.min(15000, Math.max(1000, CLI_IDLE_MS / 4))); t.unref();
  return { alive: () => { first = false; last = Date.now(); }, stop: () => { clearInterval(t); if ((busy.get(o.caller) || 0) === 0) { busy.delete(o.caller); lastCall.delete(o.caller); } } };
}
let cliOutputSeq = 0;
function runCliProcess(cfg) {
  const { o, bin, args, env, cwd, cleanup, inputText, endInput, sysLen, endCode, errLabel, provider, sessionId, agentKeys } = cfg;
  return new Promise((resolve, reject) => {
    const child = spawnCli(bin, args, env, cwd), onAbort = () => killTree(child), id = ++cliOutputSeq, call = (op, params) => rust.callSync('codex.engine.cli_output.' + op, { id, ...params });
    try { call('start', { config: { provider, sessionId, agentKeys, inputChars: inputText.length + sysLen } }); }
    catch (e) { child.on('error', () => {}); killTree(child); cleanup.forEach((fn) => fn()); reject(e); return; }
    o.signal.addEventListener('abort', onAbort, { once: true });
    let stderr = '', launchError = '', dead = false, settled = false;
    const startedAt = Date.now(), watch = watchCli(o, child, () => { dead = true; });
    const emit = ({ events }) => { for (const event of events) if (event.type === 'text') o.onText(event.text); else o.onThink(); };
    function settle(code, error) {
      if (settled) return; settled = true; o.signal.removeEventListener('abort', onAbort); watch.stop(); cleanup.forEach((f) => f());
      if (code === endCode) { if (!endInput) try { child.stdin.end(); } catch (e) {} setTimeout(() => killTree(child), EXIT_GRACE).unref(); }
      try {
        const result = call('finish', { code, stderr: stderr.toWellFormed(), launchError, ms: Date.now() - startedAt });
        emit(result); keepBroken(o, result.sessionId); if (o.signal.aborted) return reject(new Aborted());
        if (dead) return reject(new Error(`${errLabel} stopped responding.`));
        if (error) return reject(error); if (result.error) return reject(Object.assign(new Error(result.error), { configRefused: result.configRefused }));
        o.onUsage?.(result.usage); keepSession(o, result.sessionId); resolve(result.text);
      } catch (e) { reject(e); }
    }
    const onOutput = (chunk, eof = false) => {
      if (settled) return;
      try {
        const update = call('push', { chunk, eof });
        if (update.active) watch.alive(); emit(update); if (update.error) throw new Error(update.error); if (update.done) settle(endCode);
      }
      catch (e) { killTree(child); settle(null, e); }
    }; child.stdout.setEncoding('utf8').on('data', onOutput).once('end', () => onOutput('', true)); child.stderr.setEncoding('utf8').on('data', (d) => { stderr = (stderr + d).slice(-2000); });
    child.on('error', () => { launchError = `${errLabel} could not be started.`; });
    child.on('close', (code) => settle(code)); child.stdin.on('error', () => {}); if (o.signal.aborted) onAbort(); else if (endInput) child.stdin.end(inputText); else child.stdin.write(cfg.stdinLine);
  });
}
async function runClaude(o) {
  const bin = clis.pathOf('claude-code'); if (!bin) throw new Error('Claude Code is not connected.');
  const resume = resumeOf(o), sid = resume || crypto.randomUUID(), cleanup = [], cfg = tmpFile('mcp', '.json'), b = o.tools && o.tools.length ? await bridgeRun(o.caller, o.model) : null;
  if (b) cleanup.push(b.cleanup);
  const spec = rust.callSync('codex.engine.build_claude_spec', {
    modelId: o.model.id, resume, sid, effort: o.effort || '', sys: o.sys || '', cfgPath: cfg, viaCmd: WIN && /\.(cmd|bat)$/i.test(bin),
    toolNames: (o.tools || []).map((t) => t.name), ...(b ? { bridgeNode: b.node, bridgeScript: b.script, bridgeRun: b.run } : {}),
  });
  if (spec.mcpJson) { fs.writeFileSync(cfg, spec.mcpJson); cleanup.push(() => { try { fs.unlinkSync(cfg); } catch (e) {} }); }
  const input = (spec.prependSys ? o.sys + '\n\n' : '') + (resume ? o.resumeInput : transcript(o.messages));
  return runCliProcess({
    provider: 'claude', o, bin, args: spec.args, env: { MCP_TOOL_TIMEOUT: String(TOOL_TIMEOUT_S * 1000), MCP_TIMEOUT: '30000' }, cleanup,
    inputText: input, endInput: true, sysLen: o.sys.length, endCode: 'result', errLabel: 'Claude Code', sessionId: sid,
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
  const resume = resumeOf(o), cleanup = [], sysFile = tmpFile('instructions', '.md'), b = o.tools && o.tools.length ? await bridgeRun(o.caller, o.model) : null;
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
    provider: 'codex', agentKeys, o, bin, args: spec.args, cleanup, inputText: input, endInput: true,
    sysLen: spec.sys.length, endCode: 'turn', errLabel: 'Codex', sessionId: resume || '',
  });
}
async function runAgy(o) {
  const bin = clis.pathOf('agy'); if (!bin) throw new Error('Antigravity is not connected.');
  const slug = await clis.agySlug(o.model.id, o.effort), resume = resumeOf(o), workDirRun = path.join(workDir(), 'agy-' + process.pid + '-' + (++fileSeq));
  const cleanup = [() => { try { fs.rmSync(workDirRun, { recursive: true, force: true }); } catch (e) {} }];
  const withTools = Boolean(o.tools && o.tools.length), input = resume ? o.resumeInput : transcript(o.messages);
  let spec;
  try {
    fs.mkdirSync(path.join(workDirRun, '.agents', 'agents'), { recursive: true });
    const b = withTools ? await bridgeRun(o.caller, o.model) : null;
    if (b) cleanup.push(b.cleanup);
    spec = rust.callSync('codex.engine.build_agy_spec', {
      slug, resume, sys: o.sys, canDelegate: canDelegate(o), withTools, timeoutSeconds: TOOL_TIMEOUT_S, input,
      toolNames: (o.tools || []).map((t) => t.name), ...(b ? { bridgeNode: b.node, bridgeScript: b.script, bridgeRun: b.run } : {}),
    }); fs.writeFileSync(path.join(workDirRun, '.agents', 'agents', spec.agentFileName), spec.agentMd);
    if (spec.mcpJson) fs.writeFileSync(path.join(workDirRun, '.agents', 'mcp_config.json'), spec.mcpJson);
  } catch (e) { cleanup.forEach((f) => f()); throw e; }
  return runCliProcess({
    provider: 'agy', o, bin, args: spec.args, cwd: workDirRun, cleanup, inputText: input, endInput: false,
    stdinLine: spec.stdinLine, sysLen: spec.sysLen, endCode: 'result', errLabel: 'Antigravity', sessionId: resume || '',
  });
}
function turn(o) {
  const m = o.model || {}, full = { onText: () => {}, onThink: () => {}, callTool: async () => ({ error: 'No tools.' }), inbox: null, ...o, effort: cleanEffort(o.effort) };
  if (o.signal && o.signal.aborted) return Promise.reject(new Aborted()); if (m.group === 'api') return plugins.llm.has(m.provider) ? runApi(full, pluginExchange) : runApi(full);
  const rev = plugins.revision();
  const prep = rust.callSync('codex.engine.prepare_turn_cli', {
    effort: full.effort, sys: full.sys, instructions: plugins.instructions() || '', resumeInput: full.resumeInput || '',
    hasCli: Boolean(full.cli), pluginRev: rev, cliPluginRev: full.cli ? full.cli.pluginRevision : null,
  }); full.effort = prep.effort; full.sys = prep.sys; full.resumeInput = prep.resumeInput;
  if (full.cli) full.cli.pluginRevision = rev; if (m.group === 'subs' && m.provider === 'claude-code') return withSession(runClaude, full);
  if (m.group === 'subs' && m.provider === 'codex') return withSession(runCodex, full); if (m.group === 'subs' && m.provider === 'agy') return withSession(runAgy, full);
  return Promise.reject(new Error('Unknown model.'));
}
// How large a history the chat keeps for the next turn: above the checkpoint size, since the engine sums a
// history up before it sends it; a kept history over it costs one summary next turn, a dropped one all tool work.
const keepChars = () => Math.round(checkpointChars() * 1.5);
module.exports = { turn, keepChars, setRetry, setTools, registerCaller, unregisterCaller, setScheduler, compact, sizeOf, normalizeHistory, parseRetryAfterMs, asarUnpacked: rust.asarUnpacked, codexFeatureArgs, configRefused, CODEX_AGENTS_OFF };
