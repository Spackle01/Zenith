'use strict';

const fs = require('node:fs');
const path = require('node:path');
const rust = require('./rust-bridge.cjs');
const { McpClient, HttpMcpClient } = require('./mcp-client.cjs');

const slugOf = (id) => rust.callSync('tools.mcp.slug_of', { id: String(id) });
const flatten = (result) => rust.callSync('tools.mcp.flatten', { result: result === undefined ? null : result });
const firstFile = (cands) => cands.find((c) => { try { return fs.statSync(c).isFile(); } catch (e) { return false; } }) || null;

function npxCli() {
  const cands = [], ep = process.env.npm_execpath;
  if (ep && /(?:npx|c?npm)-cli\.js$/i.test(ep)) cands.push(path.resolve(ep, '..', 'npx-cli.js'));
  if (ep && /\.(?:c?js|mjs)$/i.test(ep)) cands.push(path.join(path.dirname(ep), 'npx-cli.js'));
  for (const d of [path.dirname(process.execPath), ...String(process.env.PATH || '').split(path.delimiter).filter((x) => x && path.isAbsolute(x))]) {
    cands.push(path.join(d, 'node_modules', 'npm', 'bin', 'npx-cli.js'), path.join(d, '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'));
  }
  return firstFile(cands);
}

function runnerFor(config) {
  if (config.command) {
    if (typeof config.command !== 'string' || !config.command.trim()) throw new Error('The MCP server command is empty.');
    return { command: config.command, args: Array.isArray(config.args) ? config.args.map(String) : [], env: config.env || {} };
  }
  const npx = npxCli();
  if (!npx) throw new Error('npm/npx was not found, so this MCP server cannot be started. Install Node.js and try again.');
  if (!/^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(String(config.package || ''))) throw new Error('The MCP server package name is invalid.');
  const args = [npx, '-y', String(config.package || '') + (config.version ? '@' + String(config.version) : ''), ...(Array.isArray(config.args) ? config.args.map(String) : [])];
  const dirs = [path.resolve(npx, '..', '..', '..', '..'), path.dirname(process.execPath), ...String(process.env.PATH || '').split(path.delimiter).filter((x) => x && path.isAbsolute(x))];
  const node = firstFile(dirs.flatMap((d) => ['node.exe', 'node'].map((n) => path.join(d, n))));
  return node ? { command: node, args, env: {} } : { command: process.execPath, args, env: { ELECTRON_RUN_AS_NODE: '1' } };
}

function createMcpManager(options = {}) {
  const servers = new Map(), starting = new Set();
  const dataRoot = options.dataRoot ? path.resolve(String(options.dataRoot)) : null;
  let rev = 0;

  async function activate(record, opts = {}) {
    if (!record || typeof record !== 'object' || !record.id) throw new Error('An MCP record needs an id.');
    if (servers.has(record.id)) throw new Error('MCP server "' + record.id + '" is already running.');
    const config = record.mcp && typeof record.mcp === 'object' ? record.mcp : null;
    if (!config) throw new Error('MCP server "' + record.id + '" has no configuration.');
    const name = record.name || record.id;
    let client;
    if (typeof config.url === 'string' && config.url) {
      client = new HttpMcpClient({ name, url: config.url, headers: config.headers, oauth: require('./mcp-oauth.cjs').forServer(record.id, config.url, { interactive: opts.interactive === true }) });
    } else {
      const runner = runnerFor(config);
      let cwd;
      if (typeof config.cwd === 'string' && config.cwd) {
        let st = null; try { st = fs.statSync(config.cwd); } catch (e) {}
        if (!st || !st.isDirectory()) throw new Error('The folder of MCP server "' + name + '" does not exist: ' + config.cwd);
        cwd = config.cwd;
      } else if (dataRoot) { cwd = path.join(dataRoot, slugOf(record.id)); fs.mkdirSync(cwd, { recursive: true }); }
      client = new McpClient({ name, ...runner, cwd });
    }
    starting.add(client);
    try {
      await client.start();
      const tools = (await client.listTools()).map((t) => ({ name: t.name, description: t.description || '' }));
      const s = slugOf(record.id), prefix = 'mcp_' + s.slice(0, 40);
      const entry = {
        id: record.id, title: record.name || (client.serverInfo && client.serverInfo.name) || record.id,
        config, client, tools, toolNames: new Set(tools.map((t) => t.name)), instructions: client.instructions || '',
        callName: prefix, listName: prefix + '_tools', resName: client.capabilities && client.capabilities.resources ? prefix + '_resources' : '',
      };
      for (const o of servers.values()) if (o.callName === entry.callName || o.listName === entry.listName) throw new Error('Two MCP servers map to the same tool name: ' + entry.callName);
      servers.set(record.id, entry); rev++;
      return entry.id;
    } catch (e) { client.close(); throw e; }
    finally { starting.delete(client); }
  }

  async function deactivate(id) {
    const entry = servers.get(id);
    if (!entry) return false;
    servers.delete(id); entry.client.close(); rev++;
    return true;
  }

  async function dispose() {
    for (const id of [...servers.keys()]) await deactivate(id);
    for (const c of [...starting]) { try { c.close(); } catch (e) {} }
    starting.clear();
  }

  async function resources(entry, args) {
    const uri = String((args && args.uri) || '').trim();
    try {
      if (uri) return rust.callSync('tools.mcp.format_resource_parts', { uri, contents: await entry.client.readResource(uri) });
      const list = await entry.client.listResources();
      let templates = []; try { templates = await entry.client.listResourceTemplates(); } catch (e) {}
      return rust.callSync('tools.mcp.format_resources_list', { list, templates, query: String((args && args.query) || '') });
    } catch (e) { return { error: (e && e.message) || 'The MCP resource could not be read.' }; }
  }

  async function call(name, args, signal) {
    const tool = String(name || '');
    for (const entry of servers.values()) {
      if (tool !== entry.callName && tool !== entry.listName && !(entry.resName && tool === entry.resName)) continue;
      if (signal && signal.aborted) return { error: 'The call was stopped.' };
      if (entry.resName && tool === entry.resName) return resources(entry, args);
      if (tool === entry.listName) return rust.callSync('tools.mcp.search_tools', { tools: entry.tools, query: String((args && args.query) || ''), limit: Number(args && args.limit) || 30 });
      const target = String((args && args.tool) || '').trim();
      if (!target) return { error: 'Pass the exact MCP tool name as "tool"; use ' + entry.listName + ' to find it.' };
      if (!entry.toolNames.has(target)) return { error: 'The MCP server has no tool named "' + target + '". Use ' + entry.listName + '.' };
      try { return flatten(await entry.client.callTool(target, args && typeof args.arguments === 'object' ? args.arguments : {})); }
      catch (e) { return { error: (e && e.message) || 'The MCP tool failed.' }; }
    }
    return undefined;
  }

  return {
    activate, deactivate, dispose, call, has: (id) => servers.has(String(id)), revision: () => rev,
    defs: ({ plan = false } = {}) => rust.callSync('tools.mcp.build_defs', { plan: Boolean(plan), servers: [...servers.values()].map((e) => ({ title: e.title, callName: e.callName, listName: e.listName, resName: e.resName || '', toolCount: e.tools.length })) }),
    instructions: () => rust.callSync('tools.mcp.format_instructions', { entries: [...servers.values()].map((e) => ({ title: e.title, instructions: e.instructions || '' })) }),
    list: () => [...servers.values()].map((e) => ({ id: e.id, title: e.title, tools: e.tools.length })),
  };
}

module.exports = { createMcpManager };
