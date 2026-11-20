'use strict';

let store = null, runtime = null, mcp = null, llm = null, callbacks = {};
let pluginsRoot = '', dataRoot = '', mcpDataRoot = '', hostModulesReady = false, lastRuntimeRev = 0;
// Claude Code plugins start MCP servers of their own: plugin id -> the ids they run under in the MCP manager.
const started = new Map();

const isMcpRecord = (record) => Array.isArray(record.capabilities) && record.capabilities.includes('mcp');

function ensureMcp() {
  if (!mcp) mcp = require('./mcp.cjs').createMcpManager({ dataRoot: mcpDataRoot || undefined });
  return mcp;
}

function ensureRuntime() {
  if (!hostModulesReady && pluginsRoot) {
    hostModulesReady = true;
    // dsh plugins import a few packages the host is expected to provide; place them next to the plugins.
    require('./plugin-dsh.cjs').ensureHostModules(pluginsRoot);
  }
  if (!llm) {
    llm = require('./plugin-llm.cjs').createLlmHost({
      reserved: () => new Set(callbacks.reservedRoutes ? callbacks.reservedRoutes() : []),
      changed: () => { if (callbacks.modelsChanged) callbacks.modelsChanged(); },
    });
  }
  if (!runtime) {
    const path = require('node:path');
    runtime = require('./plugin-runtime.cjs').createPluginRuntime({
      getRoot: () => callbacks.getRoot ? callbacks.getRoot() : null,
      dataRoot,
      dshHome: path.join(dataRoot, '_dsh-home'),
      llm,
      callTool: (...args) => callbacks.callTool ? callbacks.callTool(...args) : Promise.resolve({ error: 'The tool host is not ready.' }),
    });
  }
  return runtime;
}

// A plugin's own parts first, then the MCP servers it declares. A server that does not start is reported with
// the plugin: when it was all the plugin had, the plugin fails; otherwise the rest keeps working and says so.
// opts.interactive: the user just connected this server or switched it on, so a sign-in it asks for may open their browser (mcp-oauth.cjs).
async function activateRecord(record, opts) {
  if (isMcpRecord(record)) return ensureMcp().activate(record, opts);
  const rt = ensureRuntime();
  await rt.activate(record);
  const servers = rt.mcpServers(record.id);
  const ids = [], failures = [];
  if (servers.length) {
    const m = ensureMcp();
    for (const server of servers) {
      const id = record.id + '--' + server.name;
      try {
        await m.activate({ id, name: (record.name || record.id) + ' · ' + server.name, mcp: { command: server.command, args: server.args, env: server.env, url: server.url, headers: server.headers } });
        ids.push(id);
      } catch (e) {
        const why = (e && e.message) || String(e);
        failures.push(/^MCP server "/.test(why) ? why : 'The MCP server "' + server.name + '" did not start: ' + why);
      }
    }
  }
  if (ids.length) started.set(record.id, ids);
  if (!failures.length) return { warning: '' };
  const other = (record.capabilities || []).some((c) => c === 'skills' || c === 'presets' || c === 'tools' || c === 'provider' || c === 'code');
  if (!ids.length && !other) { await rt.deactivate(record.id); throw new Error(failures.join(' ')); }
  return { warning: failures.join(' ') };
}

async function deactivateRecord(id) {
  for (const sub of started.get(id) || []) { try { if (mcp) await mcp.deactivate(sub); } catch (e) { /* stopping is best effort */ } }
  started.delete(id);
  if (mcp && mcp.has(id)) return mcp.deactivate(id);
  return runtime ? runtime.deactivate(id) : false;
}

// The sign-ins of MCP servers on the network are kept encrypted in userData/mcp-auth.json, like the model keys; the browser is the user's own (mcp-oauth.cjs).
function configureSignIn(app) {
  const { safeStorage, net } = require('electron');
  const ok = () => { try { return safeStorage.isEncryptionAvailable(); } catch (e) { return false; } };
  const oauth = require('./mcp-oauth.cjs');
  oauth.configure({
    store: oauth.createTokenStore({ file: require('node:path').join(app.getPath('userData'), 'mcp-auth.json'), encrypt: ok() ? (t) => safeStorage.encryptString(t) : undefined, decrypt: ok() ? (b) => safeStorage.decryptString(b) : undefined }),
    fetch: (...args) => net.fetch(...args),
    openBrowser: async (url) => { if (callbacks.openExternal) await callbacks.openExternal(url); else throw new Error('The browser could not be opened.'); },
  });
}

async function init(options = {}) {
  if (store) return;
  await Promise.resolve();
  const { app } = require('electron');
  const path = require('node:path');
  callbacks = options;
  pluginsRoot = path.join(app.getPath('userData'), 'plugins');
  dataRoot = path.join(app.getPath('userData'), 'plugin-data');
  mcpDataRoot = path.join(app.getPath('userData'), 'mcp-data');
  configureSignIn(app);
  store = require('./plugin-store.cjs').createPluginStore({
    root: pluginsRoot,
    approve: (info) => callbacks.approve ? callbacks.approve(info) : Promise.resolve(false),
    changed: () => {
      const rev = runtime ? runtime.revision() : 0;
      if (rev !== lastRuntimeRev) {
        lastRuntimeRev = rev;
        require('./harness/library.cjs').reload();
      }
      if (callbacks.changed) callbacks.changed(store.list());
    },
    progress: (info) => { if (callbacks.progress) callbacks.progress(info); },
    // MCP servers are records too; they start through the MCP manager instead of the plugin runtime.
    activate: activateRecord,
    deactivate: deactivateRecord,
  });
  const result = await store.init();
  if (result && result.ok === false) throw new Error(result.error);
}

const starting = { ok: false, error: 'Plugins are still starting.' };
// Resolves when the installed plugins have started (or failed to); at once when init was never called. A turn waits for it.
let booted = Promise.resolve();

module.exports = {
  init(options) { const first = !store, run = init(options); if (first) booted = run.then(() => {}, () => {}); return run; },
  ready: () => booted,
  list: () => store ? store.list() : [],
  install: (url, options) => store ? store.install(url, options) : Promise.resolve(starting),
  remove: async (id) => { const r = store ? await store.remove(id) : starting; if (r && r.ok) require('./mcp-oauth.cjs').forget(String(id)); return r; },
  toggle: (id, enabled) => store ? store.toggle(id, enabled) : Promise.resolve(starting),
  catalog: () => store ? store.catalog() : [],
  readFile: (id, rel) => store ? store.readFile(id, rel) : starting,
  writeFile: (id, rel, content) => store ? store.writeFile(id, rel, content) : starting,
  reload: (id) => store ? store.reload(id) : Promise.resolve(starting),
  connectMcp: (input) => store ? store.connectMcp(input) : Promise.resolve(starting),
  defs: (opts) => [
    ...(runtime ? runtime.defs(opts) : []),
    ...(mcp ? mcp.defs(opts) : []),
  ],
  call: async (...args) => {
    if (mcp) {
      const result = await mcp.call(args[1], args[2], args[3]);
      if (result !== undefined) return result;
    }
    return runtime ? runtime.call(...args) : { error: 'This plugin is not active.' };
  },
  instructions: () => [runtime ? runtime.instructions() : '', mcp ? mcp.instructions() : ''].filter(Boolean).join('\n\n'),
  contributions: () => runtime ? runtime.contributions() : { skills: [], presets: [] },
  ui: () => runtime ? runtime.ui() : [],
  // The commands of running plugins that go off before and after a tool call (app/hooks.cjs).
  hooks: () => runtime ? runtime.hookList() : [],
  revision: () => (runtime ? runtime.revision() : 0) + (mcp ? mcp.revision() : 0) + (llm ? llm.revision() : 0),
  // Model providers that plugins register (DeepSeek Harness adapters): used by the model catalogue and the engine.
  llm: {
    has: (route) => Boolean(llm && llm.has(route)),
    routes: () => llm ? llm.routes() : [],
    catalog: () => llm ? llm.catalog() : Promise.resolve([]),
    stream: (...args) => llm ? llm.stream(...args) : Promise.reject(new Error('Plugins are still starting.')),
    revision: () => llm ? llm.revision() : 0,
  },
  dispose: async () => {
    if (mcp) await mcp.dispose();
    if (runtime) await runtime.dispose();
    if (llm) llm.dispose();
  },
};
