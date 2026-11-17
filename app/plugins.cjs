'use strict';

let store = null, runtime = null, mcp = null, llm = null, callbacks = {};
// Claude Code plugins start MCP servers of their own: plugin id -> the ids they run under in the MCP manager.
const started = new Map();

const isMcpRecord = (record) => Array.isArray(record.capabilities) && record.capabilities.includes('mcp');

// A plugin's own parts first, then the MCP servers it declares. A server that does not start is reported with
// the plugin: when it was all the plugin had, the plugin fails; otherwise the rest keeps working and says so.
async function activateRecord(record) {
  if (isMcpRecord(record)) return mcp.activate(record);
  await runtime.activate(record);
  const servers = runtime.mcpServers(record.id);
  const ids = [], failures = [];
  for (const server of servers) {
    const id = record.id + '--' + server.name;
    try {
      await mcp.activate({ id, name: (record.name || record.id) + ' · ' + server.name, mcp: { command: server.command, args: server.args, env: server.env } });
      ids.push(id);
    } catch (e) {
      const why = (e && e.message) || String(e);
      failures.push(/^MCP server "/.test(why) ? why : 'The MCP server "' + server.name + '" did not start: ' + why);
    }
  }
  if (ids.length) started.set(record.id, ids);
  if (!failures.length) return { warning: '' };
  const other = (record.capabilities || []).some((c) => c === 'skills' || c === 'presets' || c === 'tools' || c === 'provider' || c === 'code');
  if (!ids.length && !other) { await runtime.deactivate(record.id); throw new Error(failures.join(' ')); }
  return { warning: failures.join(' ') };
}

async function deactivateRecord(id) {
  for (const sub of started.get(id) || []) { try { await mcp.deactivate(sub); } catch (e) { /* stopping is best effort */ } }
  started.delete(id);
  if (mcp && mcp.has(id)) return mcp.deactivate(id);
  return runtime.deactivate(id);
}

async function init(options = {}) {
  if (store) return;
  const { app } = require('electron');
  const path = require('node:path');
  callbacks = options;
  const pluginsRoot = path.join(app.getPath('userData'), 'plugins');
  // dsh plugins import a few packages the host is expected to provide; place them next to the plugins.
  require('./plugin-dsh.cjs').ensureHostModules(pluginsRoot);
  llm = require('./plugin-llm.cjs').createLlmHost({
    reserved: () => new Set(callbacks.reservedRoutes ? callbacks.reservedRoutes() : []),
    changed: () => { if (callbacks.modelsChanged) callbacks.modelsChanged(); },
  });
  runtime = require('./plugin-runtime.cjs').createPluginRuntime({
    getRoot: () => callbacks.getRoot ? callbacks.getRoot() : null,
    dataRoot: path.join(app.getPath('userData'), 'plugin-data'),
    dshHome: path.join(app.getPath('userData'), 'plugin-data', '_dsh-home'),
    llm,
    callTool: (...args) => callbacks.callTool ? callbacks.callTool(...args) : Promise.resolve({ error: 'The tool host is not ready.' }),
  });
  mcp = require('./mcp.cjs').createMcpManager({ dataRoot: path.join(app.getPath('userData'), 'mcp-data') });
  store = require('./plugin-store.cjs').createPluginStore({
    root: pluginsRoot,
    approve: (info) => callbacks.approve ? callbacks.approve(info) : Promise.resolve(false),
    changed: () => {
      require('./harness/library.cjs').reload();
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

module.exports = {
  init,
  list: () => store ? store.list() : [],
  install: (url, options) => store ? store.install(url, options) : Promise.resolve(starting),
  remove: (id) => store ? store.remove(id) : Promise.resolve(starting),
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
