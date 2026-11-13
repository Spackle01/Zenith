'use strict';

let store = null, runtime = null, mcp = null, callbacks = {};

async function init(options = {}) {
  if (store) return;
  const { app } = require('electron');
  const path = require('node:path');
  callbacks = options;
  const pluginsRoot = path.join(app.getPath('userData'), 'plugins');
  // dsh plugins import a few packages the host is expected to provide; place them next to the plugins.
  require('./plugin-dsh.cjs').ensureHostModules(pluginsRoot);
  runtime = require('./plugin-runtime.cjs').createPluginRuntime({
    getRoot: () => callbacks.getRoot ? callbacks.getRoot() : null,
    dataRoot: path.join(app.getPath('userData'), 'plugin-data'),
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
    activate: (record) => (Array.isArray(record.capabilities) && record.capabilities.includes('mcp'))
      ? mcp.activate(record)
      : runtime.activate(record),
    deactivate: (id) => (mcp && mcp.has(id)) ? mcp.deactivate(id) : runtime.deactivate(id),
  });
  const result = await store.init();
  if (result && result.ok === false) throw new Error(result.error);
}

module.exports = {
  init,
  list: () => store ? store.list() : [],
  install: (url) => store ? store.install(url) : Promise.resolve({ ok: false, error: 'Plugins are still starting.' }),
  remove: (id) => store ? store.remove(id) : Promise.resolve({ ok: false, error: 'Plugins are still starting.' }),
  toggle: (id, enabled) => store ? store.toggle(id, enabled) : Promise.resolve({ ok: false, error: 'Plugins are still starting.' }),
  catalog: () => store ? store.catalog() : [],
  readFile: (id, rel) => store ? store.readFile(id, rel) : { ok: false, error: 'Plugins are still starting.' },
  writeFile: (id, rel, content) => store ? store.writeFile(id, rel, content) : { ok: false, error: 'Plugins are still starting.' },
  reload: (id) => store ? store.reload(id) : Promise.resolve({ ok: false, error: 'Plugins are still starting.' }),
  connectMcp: (input) => store ? store.connectMcp(input) : Promise.resolve({ ok: false, error: 'Plugins are still starting.' }),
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
  revision: () => (runtime ? runtime.revision() : 0) + (mcp ? mcp.revision() : 0),
  dispose: async () => {
    if (mcp) await mcp.dispose();
    if (runtime) await runtime.dispose();
  },
};
