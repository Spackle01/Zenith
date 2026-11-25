'use strict';

let store = null, runtime = null, mcp = null, llm = null, callbacks = {};
let pluginsRoot = '', dataRoot = '', mcpDataRoot = '', hostModulesReady = false, lastRuntimeRev = 0, booted = Promise.resolve();
const started = new Map();
const starting = { ok: false, error: 'Plugins are still starting.' };
const isMcpRecord = (record) => Array.isArray(record.capabilities) && record.capabilities.includes('mcp');
const ensureMcp = () => (mcp ||= require('./mcp.cjs').createMcpManager({ dataRoot: mcpDataRoot || undefined }));

function ensureRuntime() {
  if (!hostModulesReady && pluginsRoot) { hostModulesReady = true; require('./plugin-dsh.cjs').ensureHostModules(pluginsRoot); }
  if (!llm) llm = require('./plugin-llm.cjs').createLlmHost({ reserved: () => new Set(callbacks.reservedRoutes ? callbacks.reservedRoutes() : []), changed: () => { if (callbacks.modelsChanged) callbacks.modelsChanged(); } });
  if (!runtime) {
    runtime = require('./plugin-runtime.cjs').createPluginRuntime({
      getRoot: () => (callbacks.getRoot ? callbacks.getRoot() : null), dataRoot, dshHome: require('node:path').join(dataRoot, '_dsh-home'),
      llm, callTool: (...args) => (callbacks.callTool ? callbacks.callTool(...args) : Promise.resolve({ error: 'The tool host is not ready.' })),
    });
  }
  return runtime;
}

async function activateRecord(record, opts) {
  if (isMcpRecord(record)) return ensureMcp().activate(record, opts);
  const rt = ensureRuntime();
  await rt.activate(record);
  const servers = rt.mcpServers(record.id), ids = [], failures = [];
  if (servers.length) {
    const m = ensureMcp();
    for (const s of servers) {
      const id = record.id + '--' + s.name;
      try {
        await m.activate({ id, name: (record.name || record.id) + ' · ' + s.name, mcp: { command: s.command, args: s.args, env: s.env, url: s.url, headers: s.headers } });
        ids.push(id);
      } catch (e) { const why = (e && e.message) || String(e); failures.push(/^MCP server "/.test(why) ? why : 'The MCP server "' + s.name + '" did not start: ' + why); }
    }
  }
  if (ids.length) started.set(record.id, ids);
  if (!failures.length) return { warning: '' };
  const other = (record.capabilities || []).some((c) => ['skills', 'presets', 'tools', 'provider', 'code'].includes(c));
  if (!ids.length && !other) { await rt.deactivate(record.id); throw new Error(failures.join(' ')); }
  return { warning: failures.join(' ') };
}

async function deactivateRecord(id) {
  for (const sub of started.get(id) || []) { try { if (mcp) await mcp.deactivate(sub); } catch (e) {} }
  started.delete(id);
  if (mcp && mcp.has(id)) return mcp.deactivate(id);
  return runtime ? runtime.deactivate(id) : false;
}

function configureSignIn(app) {
  const { safeStorage, net } = require('electron'), oauth = require('./mcp-oauth.cjs');
  let ok = false; try { ok = safeStorage.isEncryptionAvailable(); } catch (e) {}
  oauth.configure({
    store: oauth.createTokenStore({ file: require('node:path').join(app.getPath('userData'), 'mcp-auth.json'), encrypt: ok ? (t) => safeStorage.encryptString(t) : undefined, decrypt: ok ? (b) => safeStorage.decryptString(b) : undefined }),
    fetch: (...args) => net.fetch(...args),
    openBrowser: async (url) => { if (callbacks.openExternal) await callbacks.openExternal(url); else throw new Error('The browser could not be opened.'); },
  });
}

async function init(options = {}) {
  if (store) return;
  await Promise.resolve();
  const { app } = require('electron'), path = require('node:path');
  callbacks = options; pluginsRoot = path.join(app.getPath('userData'), 'plugins');
  dataRoot = path.join(app.getPath('userData'), 'plugin-data'); mcpDataRoot = path.join(app.getPath('userData'), 'mcp-data');
  configureSignIn(app);
  store = require('./plugin-store.cjs').createPluginStore({
    root: pluginsRoot,
    approve: (info) => (callbacks.approve ? callbacks.approve(info) : Promise.resolve(false)),
    changed: () => {
      const rev = runtime ? runtime.revision() : 0;
      if (rev !== lastRuntimeRev) { lastRuntimeRev = rev; require('./harness/library.cjs').reload(); }
      if (callbacks.changed) callbacks.changed(store.list());
    },
    progress: (info) => { if (callbacks.progress) callbacks.progress(info); },
    activate: activateRecord, deactivate: deactivateRecord,
  });
  const result = await store.init();
  if (result && result.ok === false) throw new Error(result.error);
}

module.exports = {
  init(options) { const first = !store, run = init(options); if (first) booted = run.then(() => {}, () => {}); return run; },
  ready: () => booted, list: () => (store ? store.list() : []), catalog: () => (store ? store.catalog() : []),
  install: (url, options) => (store ? store.install(url, options) : Promise.resolve(starting)),
  remove: async (id) => { const r = store ? await store.remove(id) : starting; if (r && r.ok) require('./mcp-oauth.cjs').forget(String(id)); return r; },
  toggle: (id, enabled) => (store ? store.toggle(id, enabled) : Promise.resolve(starting)),
  readFile: (id, rel) => (store ? store.readFile(id, rel) : starting),
  writeFile: (id, rel, content) => (store ? store.writeFile(id, rel, content) : starting),
  reload: (id) => (store ? store.reload(id) : Promise.resolve(starting)),
  connectMcp: (input) => (store ? store.connectMcp(input) : Promise.resolve(starting)),
  defs: (opts) => [...(runtime ? runtime.defs(opts) : []), ...(mcp ? mcp.defs(opts) : [])],
  call: async (...args) => { if (mcp) { const r = await mcp.call(args[1], args[2], args[3]); if (r !== undefined) return r; } return runtime ? runtime.call(...args) : { error: 'This plugin is not active.' }; },
  instructions: () => [runtime ? runtime.instructions() : '', mcp ? mcp.instructions() : ''].filter(Boolean).join('\n\n'),
  contributions: () => (runtime ? runtime.contributions() : { skills: [], presets: [] }),
  ui: () => (runtime ? runtime.ui() : []), hooks: () => (runtime ? runtime.hookList() : []),
  revision: () => (runtime ? runtime.revision() : 0) + (mcp ? mcp.revision() : 0) + (llm ? llm.revision() : 0),
  llm: { has: (r) => Boolean(llm && llm.has(r)), routes: () => (llm ? llm.routes() : []), catalog: () => (llm ? llm.catalog() : Promise.resolve([])), stream: (...a) => (llm ? llm.stream(...a) : Promise.reject(new Error('Plugins are still starting.'))), revision: () => (llm ? llm.revision() : 0) },
  dispose: async () => { if (mcp) await mcp.dispose(); if (runtime) await runtime.dispose(); if (llm) llm.dispose(); },
};
