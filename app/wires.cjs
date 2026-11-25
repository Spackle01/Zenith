'use strict';

const rust = require('./rust-bridge.cjs');

const anthropicTurns = (messages) => rust.callSync('swarm.wires.anthropic_turns', { messages: messages || [] });
const geminiContents = (messages) => rust.callSync('swarm.wires.gemini_contents', { messages: messages || [] });
const usageOff = new Set();
const promptCacheOn = () => process.env.ZENITH_PROMPT_CACHE !== '0';

async function sse(res, alive, onData) {
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    alive();
    buf += dec.decode(value, { stream: true });
    let pos = 0, i;
    while ((i = buf.indexOf('\n', pos)) >= 0) {
      const line = buf.slice(pos, i).trim();
      pos = i + 1;
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data) continue;
      if (data === '[DONE]') return 'done';
      let parsed; try { parsed = JSON.parse(data); } catch (e) { continue; }
      const stop = onData(parsed);
      if (stop) return stop;
    }
    if (pos) buf = buf.slice(pos);
  }
  return 'eof';
}

const buildFromRust = (wireId, { target, model, system, messages, tools, maxTokens }) =>
  rust.callSync('swarm.wires.build', {
    wireId, target, model, system: system || '', messages: messages || [], tools: tools || [],
    ...(maxTokens ? { maxTokens } : {}), includeUsage: !usageOff.has(target && target.url), promptCache: promptCacheOn(),
  });

const remapInRust = (wireId, body, msgs, system) => {
  const next = rust.callSync('swarm.wires.remap', { wireId, body, messages: msgs, system: system || '' });
  for (const k of Object.keys(next)) body[k] = next[k];
};

async function readWire(wireId, res, o, alive, hadText) {
  let text = '', reasoning = '', finish = '', usage = null;
  const calls = [], blocks = new Map();
  await sse(res, alive, (ev) => {
    const s = rust.callSync('swarm.wires.sse_step', { wireId, ev });
    if (s.error) throw new Error(String(s.error));
    if (s.usageInit) usage = s.usageInit;
    else if (s.usage) usage = s.usage;
    if (s.outTok !== undefined && s.outTok !== null) { if (!usage) usage = { in: 0, out: 0, cached: 0 }; usage.out = s.outTok; }
    if (s.finish) finish = s.finish;
    if (s.blockTool) { const call = { id: s.blockTool.id, name: s.blockTool.name, args: '' }; calls.push(call); blocks.set(s.blockTool.index, call); }
    if (s.toolDelta) { const c = blocks.get(s.toolDelta.index); if (c) c.args += s.toolDelta.args; }
    if (s.text) { if (!text && hadText) o.onText('\n\n'); text += s.text; o.onText(s.text); }
    if (s.think) { reasoning += ' '; o.onThink(); }
    for (const tc of s.toolCalls || []) {
      const k = typeof tc.index === 'number' ? tc.index : calls.length;
      const c = calls[k] || (calls[k] = { id: '', name: '', args: '' });
      if (tc.id) c.id = tc.id;
      if (tc.function && tc.function.name) c.name += tc.function.name;
      if (tc.function && typeof tc.function.arguments === 'string') c.args += tc.function.arguments;
    }
    for (const gc of s.googleCalls || []) calls.push({ id: 'call_' + calls.length, name: gc.name, args: gc.args });
    return s.stop || false;
  });
  return { text, reasoning, calls: calls.filter((c) => c && c.name), finish, ...(usage && (usage.in || usage.out) ? { usage } : {}) };
}

const mkWire = (id, extra = {}) => ({
  id,
  build: (p) => buildFromRust(id, p),
  setEffort: extra.setEffort || (() => {}),
  effortOn: extra.effortOn || (() => false),
  remap: (body, msgs, system) => remapInRust(id, body, msgs, system),
  ...(extra.dropUsage ? { dropUsage: extra.dropUsage } : {}),
  read: (res, o, alive, hadText) => readWire(id, res, o, alive, hadText),
});

const WIRES = {
  openai: mkWire('openai', {
    setEffort(body, level) { if (level) body.reasoning_effort = level; else delete body.reasoning_effort; },
    effortOn: (body) => Boolean(body.reasoning_effort),
    dropUsage(body, url) { if (!body.stream_options) return false; delete body.stream_options; usageOff.add(url); return true; },
  }),
  anthropic: mkWire('anthropic'),
  google: mkWire('google'),
};

module.exports = { of: (id) => WIRES[id] || WIRES.openai, sse, anthropicTurns, geminiContents };
