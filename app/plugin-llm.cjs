'use strict';

// The "llm" service of DeepSeek Harness, as far as plugins use it. A DeepSeek Harness model plugin does not
// ship a wire protocol: it registers an adapter for some provider routes, and the harness asks that adapter
// for its models and for a stream of chunks (text, reasoning, tool calls, usage, a finish). Zenith keeps the
// same contract, so such a plugin's models appear next to the built-in providers, and a turn on one of them
// runs through the plugin's code instead of an HTTP request of Zenith's own.
//
//   plugin side   ctx.llm.registerAdapter(routes, adapter) -> handle(), handle.replace(routes)
//                 ctx.llm.registerConfigurableProviders(list), ctx.llm.registerModelDiscovery(id, fn)
//   Zenith side   routes()  catalog()  stream(route, model, request, sink)
//
// Adapter methods used: listModels(route), resolveModel(route, model), prepareCall(route, model) -> { model,
// stream(options) }, or stream(options) directly. Chunks: text-delta, reasoning-delta, tool-call-delta,
// block-end (a complete tool call), usage, finish { reason: { kind, failure? } }.
// Zenith keeps its history in OpenAI's shape; toRequest() turns it into the message shape adapters read.

const crypto = require('node:crypto');

const ROUTE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const LIST_TIMEOUT_MS = 8000;
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// Failure codes of dsh adapters that are worth asking again (the same list the adapters publish as retryable).
const RETRYABLE = new Set(['EMPTY_RESPONSE', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'RATE_LIMIT']);

const uid = () => crypto.randomUUID();
const text = (t) => ({ type: 'text', text: String(t == null ? '' : t) });
const withTimeout = (promise, ms, what) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(what + ' took too long.')), ms);
  Promise.resolve(promise).then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

class PluginLlmError extends Error {
  constructor(message, failure) {
    super(message);
    const f = failure && typeof failure === 'object' ? failure : {};
    this.code = typeof f.code === 'string' ? f.code : '';
    this.status = Number.isFinite(f.status) ? f.status : 0;
    this.retryAfterMs = Number.isFinite(f.providerRetryAfterMs) ? f.providerRetryAfterMs : 0;
    this.retryable = RETRYABLE.has(this.code) || [408, 409, 425, 429, 500, 502, 503, 504, 529].includes(this.status);
  }
}

/* ---------- history: OpenAI shape -> what an adapter reads ---------- */
function contentBlocks(content) {
  if (typeof content === 'string') return content ? [text(content)] : [];
  if (!Array.isArray(content)) return [];
  const out = [];
  for (const part of content) {
    if (!part) continue;
    if (typeof part === 'string') out.push(text(part));
    else if (part.type === 'text' && typeof part.text === 'string') out.push(text(part.text));
    else if (part.type === 'image_url') out.push(text('[a picture was attached here; this model is given a description instead]'));
  }
  return out;
}

// system: the system prompt; messages: [{ role, content, tool_calls?, tool_call_id?, reasoning_content? }].
function toRequest(system, messages, route, model) {
  const out = [];
  if (system) out.push({ id: uid(), role: 'system', content: [text(system)], source: { kind: 'system-prompt' } });
  for (const m of messages || []) {
    if (!m) continue;
    if (m.role === 'system') out.push({ id: uid(), role: 'system', content: contentBlocks(m.content), source: { kind: 'system-prompt' } });
    else if (m.role === 'user') out.push({ id: uid(), role: 'user', content: contentBlocks(m.content), source: { kind: 'user' } });
    else if (m.role === 'assistant') {
      const blocks = [];
      if (typeof m.reasoning_content === 'string' && m.reasoning_content) blocks.push({ type: 'reasoning', text: m.reasoning_content });
      blocks.push(...contentBlocks(m.content));
      for (const c of Array.isArray(m.tool_calls) ? m.tool_calls : []) {
        const f = c && c.function ? c.function : {};
        blocks.push({ type: 'tool-call', id: String(c.id || uid()), name: String(f.name || ''), arguments: typeof f.arguments === 'string' ? f.arguments : JSON.stringify(f.arguments || {}) });
      }
      out.push({ id: uid(), role: 'assistant', content: blocks, source: { kind: 'model', provider: route, model } });
    } else if (m.role === 'tool') {
      out.push({ id: uid(), role: 'tool', toolCallId: String(m.tool_call_id || ''), content: [text(typeof m.content === 'string' ? m.content : JSON.stringify(m.content))], source: { kind: 'tool', callId: String(m.tool_call_id || '') } });
    }
  }
  return out;
}

// Zenith asks for low..max; an adapter lists its own efforts, least to most. Map by position, or leave the
// choice to the adapter's default when it lists none or none was asked for.
function pickEffort(want, reasoning) {
  const list = reasoning && Array.isArray(reasoning.efforts) ? reasoning.efforts.map((e) => (e && typeof e === 'object' ? e.id : e)).filter((x) => typeof x === 'string') : [];
  if (!list.length || !EFFORTS.includes(want)) return undefined;
  if (list.includes(want)) return want;
  const at = EFFORTS.indexOf(want) / (EFFORTS.length - 1);
  return list[Math.min(list.length - 1, Math.round(at * (list.length - 1)))];
}

/* ---------- the host ---------- */
function createLlmHost(opts = {}) {
  const reserved = typeof opts.reserved === 'function' ? opts.reserved : () => new Set();
  const onChange = typeof opts.changed === 'function' ? opts.changed : () => {};
  const regs = new Map();       // plugin id -> { id, name, api, routes: Set, handles: Set, providers, discovery }
  const owner = new Map();      // route -> { reg, adapter }
  let rev = 0;
  const bump = () => { rev++; try { onChange(); } catch (e) { /* observers never break a registration */ } };

  function forPlugin(id, name) {
    if (regs.has(id)) return regs.get(id).handle;
    const reg = { id, name: name || id, routes: new Set(), handles: new Set(), providers: [], discovery: new Map(), handle: null };
    const free = (route) => {
      if (!ROUTE_RE.test(route)) throw new Error('"' + route + '" is not a usable provider route name.');
      if (reserved().has(route)) throw new Error('The provider route "' + route + '" belongs to Zenith itself.');
      const held = owner.get(route);
      if (held && held.reg !== reg) throw new Error('The provider route "' + route + '" is already registered by another plugin.');
    };
    const api = {
      registerAdapter(routes, adapter) {
        const list = (Array.isArray(routes) ? routes : [routes]).map(String);
        if (!list.length) throw new Error('registerAdapter needs at least one provider route.');
        if (!adapter || typeof adapter.listModels !== 'function' || (typeof adapter.prepareCall !== 'function' && typeof adapter.stream !== 'function')) {
          throw new Error('The adapter must offer listModels() and prepareCall() or stream().');
        }
        for (const r of list) free(r);
        let mine = new Set(list);
        for (const r of mine) { owner.set(r, { reg, adapter }); reg.routes.add(r); }
        bump();
        const drop = () => {
          for (const r of mine) if (owner.get(r) && owner.get(r).adapter === adapter) { owner.delete(r); reg.routes.delete(r); }
          mine = new Set();
        };
        const handle = () => { drop(); reg.handles.delete(handle); bump(); };
        // The routes this adapter serves have changed (a model group appeared or emptied).
        handle.replace = (next) => {
          const want = new Set((Array.isArray(next) ? next : []).map(String));
          for (const r of want) free(r);
          for (const r of [...mine]) if (!want.has(r) && owner.get(r) && owner.get(r).adapter === adapter) { owner.delete(r); reg.routes.delete(r); mine.delete(r); }
          for (const r of want) { owner.set(r, { reg, adapter }); reg.routes.add(r); mine.add(r); }
          bump();
        };
        reg.handles.add(handle);
        return handle;
      },
      registerConfigurableProviders(list) { reg.providers = Array.isArray(list) ? list.slice(0, 20) : []; bump(); },
      registerModelDiscovery(key, fn) { if (typeof fn === 'function') reg.discovery.set(String(key), fn); },
    };
    reg.handle = {
      api,
      dispose() {
        for (const h of [...reg.handles]) h();
        regs.delete(id);
        bump();
      },
    };
    regs.set(id, reg);
    return reg.handle;
  }

  const adapterOf = (route) => { const o = owner.get(String(route)); return o ? o.adapter : null; };

  // Providers and their models, in the shape of the other providers in the model catalogue.
  async function catalog() {
    const out = [];
    for (const [route, o] of owner) {
      let models;
      try { models = await withTimeout(o.adapter.listModels(route), LIST_TIMEOUT_MS, 'Listing the models of "' + route + '"'); }
      catch (e) { continue; }
      const rows = (Array.isArray(models) ? models : []).filter((m) => m && typeof m.id === 'string' && m.id).slice(0, 400)
        .map((m) => ({ id: m.id, name: typeof m.name === 'string' && m.name ? m.name : m.id, ...(typeof m.description === 'string' && m.description ? { description: m.description.slice(0, 300) } : {}), vision: Array.isArray(m.inputModalities) && m.inputModalities.includes('image') }));
      if (!rows.length) continue;
      const info = typeof o.adapter.providerInfo === 'function' ? (() => { try { return o.adapter.providerInfo(route); } catch (e) { return null; } })() : null;
      out.push({ id: route, name: String((info && info.name) || route).slice(0, 80), plugin: o.reg.id, pluginName: o.reg.name, models: rows });
    }
    return out;
  }

  // One model call. sink: { onText(t), onThink() }; request: { system, messages, tools, effort, maxTokens, signal }.
  async function stream(route, model, request, sink) {
    const adapter = adapterOf(route);
    if (!adapter) throw new PluginLlmError('The plugin that provides "' + route + '" is not running.', { code: 'CONFIG_DISABLED' });
    const s = sink || {};
    const messages = toRequest(request.system, request.messages, route, model);
    let call;
    if (typeof adapter.prepareCall === 'function') call = await adapter.prepareCall(route, model);
    else call = { model: typeof adapter.resolveModel === 'function' ? await adapter.resolveModel(route, model) : null, stream: (o) => adapter.stream(o) };
    const effort = pickEffort(request.effort, call.model && call.model.reasoning);
    const options = {
      provider: route, model, messages,
      ...(effort ? { reasoningEffort: effort } : {}),
      ...(Array.isArray(request.tools) && request.tools.length ? { tools: request.tools.map((t) => ({ name: t.name, description: t.description || '', parameters: t.parameters || { type: 'object', properties: {} } })) } : {}),
      ...(request.maxTokens ? { maxTokens: request.maxTokens } : {}),
      ...(request.sessionId ? { sessionId: String(request.sessionId) } : {}),
      ...(request.signal ? { signal: request.signal } : {}),
    };
    const iterator = call.stream(options);
    let out = '', thought = '', usage = null, reason = null;
    const calls = new Map();       // block index -> { id, name, args }
    try {
      for await (const chunk of iterator) {
        if (!chunk || typeof chunk !== 'object') continue;
        if (chunk.type === 'text-delta' && chunk.text) { out += chunk.text; if (s.onText) s.onText(chunk.text); }
        else if (chunk.type === 'reasoning-delta' && chunk.text) { thought += chunk.text; if (s.onThink) s.onThink(); }
        else if (chunk.type === 'tool-call-delta') {
          const c = calls.get(chunk.index) || { id: '', name: '', args: '' };
          if (chunk.id && !c.id) c.id = String(chunk.id);
          if (chunk.name) c.name = String(chunk.name);
          c.args += String(chunk.argumentsDelta || '');
          calls.set(chunk.index, c);
        } else if (chunk.type === 'block-end' && chunk.block && chunk.block.type === 'tool-call') {
          calls.set(chunk.index, { id: String(chunk.block.id || ''), name: String(chunk.block.name || ''), args: typeof chunk.block.arguments === 'string' ? chunk.block.arguments : JSON.stringify(chunk.block.arguments || {}) });
        } else if (chunk.type === 'usage' && chunk.usage) usage = chunk.usage;
        else if (chunk.type === 'finish') { reason = chunk.reason || { kind: 'stop' }; break; }
      }
    } finally {
      try { if (iterator && typeof iterator.return === 'function') await iterator.return(); } catch (e) { /* already finished */ }
    }
    if (!reason) reason = { kind: 'stop' };
    if (reason.kind === 'aborted') { const e = new Error('Stopped.'); e.aborted = true; throw e; }
    if (reason.kind === 'error') {
      const f = reason.failure || {};
      throw new PluginLlmError(String(f.message || 'The provider failed.') + (f.status ? ' (' + f.status + ')' : ''), f);
    }
    const list = [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c).filter((c) => c.name);
    return {
      text: out, reasoning: thought, calls: list,
      finish: reason.kind === 'tool-calls' || list.length ? 'tool_calls' : reason.kind === 'max-tokens' ? 'length' : 'stop',
      usage: usage ? { in: (usage.inputTokens || 0) + (usage.cacheReadTokens || 0), out: usage.outputTokens || 0 } : null,
    };
  }

  return {
    forPlugin, catalog, stream,
    has: (route) => owner.has(String(route)),
    routes: () => [...owner.keys()],
    revision: () => rev,
    dispose: () => { for (const reg of [...regs.values()]) reg.handle.dispose(); },
  };
}

module.exports = { createLlmHost, toRequest, pickEffort, PluginLlmError, contentBlocks };
