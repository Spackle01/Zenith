'use strict';
const rust = require('./rust-bridge.cjs'), anthropicTurns = (messages) => rust.callSync('swarm.wires.anthropic_turns', { messages: messages || [] });
const geminiContents = (messages) => rust.callSync('swarm.wires.gemini_contents', { messages: messages || [] }), usageOff = new Set(), promptCacheOn = () => process.env.ZENITH_PROMPT_CACHE !== '0';
let streamSeq = 0;
const buildParams = (wireId, { target, model, system, messages, tools, maxTokens }) => ({
  wireId, target, model, system: system || '', messages: messages || [], tools: tools || [],
  ...(maxTokens ? { maxTokens } : {}), includeUsage: !usageOff.has(target && target.url), promptCache: promptCacheOn(),
});
const buildFromRust = (wireId, p) => rust.callSync('swarm.wires.build', buildParams(wireId, p));
// The engine's path: the whole history goes to the backend and back for every request (7-9 ms for 300K chars);
// waiting for it blocks the main thread, which serves every other agent's stream, only while it is copied.
const buildFromRustAsync = (wireId, p) => rust.call('swarm.wires.build', buildParams(wireId, p));
const remapInRust = (wireId, body, msgs, system) => {
  const next = rust.callSync('swarm.wires.remap', { wireId, body, messages: msgs, system: system || '' });
  for (const k of Object.keys(next)) body[k] = next[k];
};
async function readWire(wireId, res, o, alive, hadText) {
  const id = ++streamSeq, decoder = new TextDecoder(), call = (op, params) => rust.call('swarm.wires.stream.' + op, { id, ...params });
  await call('start', { wireId });
  let reader, finished = false, separate = hadText;
  try {
    reader = res.body.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break; alive();
      const chunk = await call('push', { chunk: decoder.decode(value, { stream: true }) });
      for (const event of chunk.events) {
        if (event.type === 'think') { o.onThink(); continue; }
        if (separate) { o.onText('\n\n'); separate = false; }
        o.onText(event.text);
      }
      if (chunk.error) throw new Error(chunk.error); if (chunk.stop) break;
    }
    const response = await call('finish');
    finished = true; return response;
  } finally {
    reader?.cancel().catch(() => {});
    if (!finished) { call('close').catch(() => {}); }
  }
}
const mkWire = (id, extra = {}) => ({
  id,
  build: (p) => buildFromRust(id, p),
  buildAsync: (p) => buildFromRustAsync(id, p),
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
module.exports = { of: (id) => WIRES[id] || WIRES.openai, anthropicTurns, geminiContents };
