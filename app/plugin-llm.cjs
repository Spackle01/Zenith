'use strict';

const rust = require('./rust-bridge.cjs');
const ROUTE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, LIST_TIMEOUT_MS = 8000;
const withTimeout = (promise, ms, what) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(what + ' took too long.')), ms);
  Promise.resolve(promise).then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

class PluginLlmError extends Error {
  constructor(message, failure) {
    super(message);
    Object.assign(this, rust.callSync('plugins.llm.classify_failure', { failure: failure && typeof failure === 'object' ? failure : {} }));
  }
}

const toRequest = (system, messages, route, model) => rust.callSync('plugins.llm.to_request', { system: system || '', messages: Array.isArray(messages) ? messages : [], route: String(route || ''), model: String(model || '') });
const pickEffort = (want, reasoning) => { const v = rust.callSync('plugins.llm.pick_effort', { want: String(want || ''), reasoning: reasoning || null }); return v === null ? undefined : v; };

function createLlmHost(opts = {}) {
  const reserved = typeof opts.reserved === 'function' ? opts.reserved : () => new Set();
  const onChange = typeof opts.changed === 'function' ? opts.changed : () => {};
  const regs = new Map(), owner = new Map();
  let rev = 0;
  const bump = () => { rev++; try { onChange(); } catch (e) {} };

  function forPlugin(id, name) {
    if (regs.has(id)) return regs.get(id).handle;
    const reg = { id, name: name || id, routes: new Set(), handles: new Set(), providers: [], discovery: new Map(), handle: null };
    const free = (route) => {
      if (!ROUTE_RE.test(route)) throw new Error('"' + route + '" is not a usable provider route name.');
      if (reserved().has(route)) throw new Error('The provider route "' + route + '" belongs to Zenith itself.');
      const held = owner.get(route); if (held && held.reg !== reg) throw new Error('The provider route "' + route + '" is already registered by another plugin.');
    };
    const api = {
      registerAdapter(routes, adapter) {
        const list = (Array.isArray(routes) ? routes : [routes]).map(String);
        if (!list.length) throw new Error('registerAdapter needs at least one provider route.');
        if (!adapter || typeof adapter.listModels !== 'function' || (typeof adapter.prepareCall !== 'function' && typeof adapter.stream !== 'function')) throw new Error('The adapter must offer listModels() and prepareCall() or stream().');
        let mine = new Set();
        const setRoutes = (next) => {
          for (const r of next) free(r);
          for (const r of [...mine]) if (!next.includes(r) && owner.get(r) && owner.get(r).adapter === adapter) { owner.delete(r); reg.routes.delete(r); mine.delete(r); }
          for (const r of next) { owner.set(r, { reg, adapter }); reg.routes.add(r); mine.add(r); }
          bump();
        };
        setRoutes(list);
        const handle = () => { setRoutes([]); reg.handles.delete(handle); };
        handle.replace = (next) => setRoutes((Array.isArray(next) ? next : []).map(String));
        reg.handles.add(handle);
        return handle;
      },
      registerConfigurableProviders(list) { reg.providers = Array.isArray(list) ? list.slice(0, 20) : []; bump(); },
      registerModelDiscovery(key, fn) { if (typeof fn === 'function') reg.discovery.set(String(key), fn); },
    };
    reg.handle = { api, dispose() { for (const h of [...reg.handles]) h(); regs.delete(id); bump(); } };
    regs.set(id, reg);
    return reg.handle;
  }

  async function catalog() {
    const out = [];
    for (const [route, o] of owner) {
      let models; try { models = await withTimeout(o.adapter.listModels(route), LIST_TIMEOUT_MS, 'Listing the models of "' + route + '"'); } catch (e) { continue; }
      const rows = rust.callSync('plugins.llm.filter_models', { models: Array.isArray(models) ? models : [] });
      if (!rows.length) continue;
      let info = null; if (typeof o.adapter.providerInfo === 'function') try { info = o.adapter.providerInfo(route); } catch (e) {}
      out.push({ id: route, name: String((info && info.name) || route).slice(0, 80), plugin: o.reg.id, pluginName: o.reg.name, models: rows });
    }
    return out;
  }

  async function stream(route, model, request, sink) {
    const rec = owner.get(String(route)), adapter = rec && rec.adapter;
    if (!adapter) throw new PluginLlmError('The plugin that provides "' + route + '" is not running.', { code: 'CONFIG_DISABLED' });
    const s = sink || {}, messages = toRequest(request.system, request.messages, route, model);
    const call = typeof adapter.prepareCall === 'function' ? await adapter.prepareCall(route, model)
      : { model: typeof adapter.resolveModel === 'function' ? await adapter.resolveModel(route, model) : null, stream: (o) => adapter.stream(o) };
    const effort = pickEffort(request.effort, call.model && call.model.reasoning);
    const iterator = call.stream({
      provider: route, model, messages, ...(effort ? { reasoningEffort: effort } : {}),
      ...(Array.isArray(request.tools) && request.tools.length ? { tools: request.tools.map((t) => ({ name: t.name, description: t.description || '', parameters: t.parameters || { type: 'object', properties: {} } })) } : {}),
      ...(request.maxTokens ? { maxTokens: request.maxTokens } : {}), ...(request.sessionId ? { sessionId: String(request.sessionId) } : {}), ...(request.signal ? { signal: request.signal } : {}),
    });
    const chunks = [];
    try {
      for await (const chunk of iterator) {
        if (!chunk || typeof chunk !== 'object') continue;
        if (chunk.type === 'text-delta' && chunk.text && s.onText) s.onText(chunk.text);
        else if (chunk.type === 'reasoning-delta' && chunk.text && s.onThink) s.onThink();
        chunks.push(chunk); if (chunk.type === 'finish') break;
      }
    } finally { try { if (iterator && typeof iterator.return === 'function') await iterator.return(); } catch (e) {} }
    const res = rust.callSync('plugins.llm.reduce_chunks', { chunks });
    if (res.aborted) { const e = new Error(res.error || 'Stopped.'); e.aborted = true; throw e; }
    if (res.error) throw new PluginLlmError(res.error, res.failure || {});
    return res;
  }

  return { forPlugin, catalog, stream, has: (r) => owner.has(String(r)), routes: () => [...owner.keys()], revision: () => rev, dispose: () => { for (const r of [...regs.values()]) r.handle.dispose(); } };
}

module.exports = { createLlmHost, toRequest, pickEffort, PluginLlmError };
