'use strict';

// MCP servers as plugin-store records: one process per server, tools exposed through two meta tools
// per server instead of dumping hundreds of schemas into every model request:
//   mcp_<id>        call any tool on that server (tool + arguments)
//   mcp_<id>_tools  search the server's tool list
// The server process is started on enable and stopped on disable/remove/quit.

const fs = require('node:fs');
const path = require('node:path');
const cryptoMod = require('./textutil.cjs').lazy(() => require('node:crypto'));
const { McpClient, HttpMcpClient } = require('./mcp-client.cjs');

const MAX_INSTRUCTIONS = 8000;

function slugOf(id) {
  let s = String(id).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'server';
  if (s.length > 40) s = s.slice(0, 34) + '_' + cryptoMod().createHash('sha1').update(String(id)).digest('hex').slice(0, 5);
  return s;
}

function npxCli() {
  const cands = [];
  const execPath = process.env.npm_execpath;
  if (execPath && /(?:npx|c?npm)-cli\.js$/i.test(execPath)) cands.push(path.resolve(execPath, '..', 'npx-cli.js'));
  if (execPath && /\.(?:c?js|mjs)$/i.test(execPath)) cands.push(path.join(path.dirname(execPath), 'npx-cli.js'));
  const dirs = [path.dirname(process.execPath)];
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) if (dir && path.isAbsolute(dir)) dirs.push(dir);
  for (const dir of dirs) {
    cands.push(path.join(dir, 'node_modules', 'npm', 'bin', 'npx-cli.js'));
    cands.push(path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'));
  }
  for (const c of cands) { try { if (fs.statSync(c).isFile()) return c; } catch (e) { /* next */ } }
  return null;
}

function nodeBinary(npxPath) {
  const dirs = [];
  if (npxPath) dirs.push(path.resolve(npxPath, '..', '..', '..', '..'));
  dirs.push(path.dirname(process.execPath));
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) if (dir && path.isAbsolute(dir)) dirs.push(dir);
  for (const dir of dirs) {
    for (const name of ['node.exe', 'node']) {
      const c = path.join(dir, name);
      try { if (fs.statSync(c).isFile()) return c; } catch (e) { /* next */ }
    }
  }
  return null;
}

// A record either names an npm package (installed on demand with npx) or an explicit command.
function runnerFor(config) {
  if (config.command) {
    if (typeof config.command !== 'string' || !config.command.trim()) throw new Error('The MCP server command is empty.');
    return { command: config.command, args: Array.isArray(config.args) ? config.args.map(String) : [], env: config.env || {} };
  }
  const npx = npxCli();
  if (!npx) throw new Error('npm/npx was not found, so this MCP server cannot be started. Install Node.js and try again.');
  const spec = String(config.package || '') + (config.version ? '@' + String(config.version) : '');
  if (!/^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(String(config.package || ''))) throw new Error('The MCP server package name is invalid.');
  const args = [npx, '-y', spec, ...(Array.isArray(config.args) ? config.args.map(String) : [])];
  const node = nodeBinary(npx);
  if (node) return { command: node, args, env: {} };
  // No system Node: npm can run under Electron's embedded Node.
  return { command: process.execPath, args, env: { ELECTRON_RUN_AS_NODE: '1' } };
}

function flatten(result) {
  if (!result || typeof result !== 'object') return result;
  const content = Array.isArray(result.content) ? result.content : null;
  if (!content) return result;
  const text = content.filter((c) => c && c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n\n');
  if (text) return result.isError ? { error: text } : text;
  return result;
}

function createMcpManager(options = {}) {
  const servers = new Map();     // record.id -> { id, title, config, client, tools, instructions, callName, listName }
  // Clients whose start()/listTools() is still running: quitting during startup must not orphan them.
  const starting = new Set();
  const dataRoot = options.dataRoot ? path.resolve(String(options.dataRoot)) : null;
  let rev = 0;

  // opts.interactive: a sign-in the server asks for may open the user's browser (the user connected it or switched it on just now).
  async function activate(record, opts = {}) {
    if (!record || typeof record !== 'object' || !record.id) throw new Error('An MCP record needs an id.');
    if (servers.has(record.id)) throw new Error('MCP server "' + record.id + '" is already running.');
    const config = record.mcp && typeof record.mcp === 'object' ? record.mcp : null;
    if (!config) throw new Error('MCP server "' + record.id + '" has no configuration.');
    // Errors name the server the way the user knows it, not by its internal id.
    const name = record.name || record.id;
    let client;
    if (typeof config.url === 'string' && config.url) {
      // A server on the network: reached by URL, signed in with the headers the user gave when they approved it. Headers hold
      // ${VAR} for a value Zenith reads from its environment when it connects (a plugin's .mcp.json), never a secret in a file.
      client = new HttpMcpClient({ name, url: config.url, headers: config.headers, oauth: require('./mcp-oauth.cjs').forServer(record.id, config.url, { interactive: opts.interactive === true }) });
    } else {
      const runner = runnerFor(config);
      // A server gets its own working folder, never the project the user has open; one that lives on this computer can name the
      // folder it needs to run in (its own project), which the user saw when they approved it.
      let cwd;
      if (typeof config.cwd === 'string' && config.cwd) {
        let st = null;
        try { st = fs.statSync(config.cwd); } catch (e) { st = null; }
        if (!st || !st.isDirectory()) throw new Error('The folder of MCP server "' + name + '" does not exist: ' + config.cwd);
        cwd = config.cwd;
      } else if (dataRoot) { cwd = path.join(dataRoot, slugOf(record.id)); fs.mkdirSync(cwd, { recursive: true }); }
      client = new McpClient({ name, ...runner, cwd });
    }
    starting.add(client);
    try {
      await client.start();
      const rawTools = await client.listTools();
      // Drop inputSchema from stored metadata: mcp.cjs only searches/exposes name and description.
      const tools = rawTools.map((t) => ({ name: t.name, description: t.description || '' }));
      const toolNames = new Set(tools.map((t) => t.name));
      const s = slugOf(record.id);
      const entry = {
        id: record.id,
        title: record.name || (client.serverInfo && client.serverInfo.name) || record.id,
        config, client, tools, toolNames,
        instructions: client.instructions || '',
        callName: 'mcp_' + s.slice(0, 40),
        listName: 'mcp_' + s.slice(0, 40) + '_tools',
        // A server that offers resources (documents, records, pages to read) gets a third, read-only tool.
        resName: client.capabilities && client.capabilities.resources ? 'mcp_' + s.slice(0, 40) + '_resources' : '',
      };
      // Two servers may never answer to the same tool name.
      for (const other of servers.values()) {
        if (other.callName === entry.callName || other.listName === entry.listName) throw new Error('Two MCP servers map to the same tool name: ' + entry.callName);
      }
      servers.set(record.id, entry);
      rev++;
      return entry.id;
    } catch (e) {
      client.close();
      throw e;
    } finally {
      starting.delete(client);
    }
  }

  async function deactivate(id) {
    const entry = servers.get(id);
    if (!entry) return false;
    servers.delete(id);
    entry.client.close();
    rev++;
    return true;
  }

  async function dispose() {
    for (const id of [...servers.keys()]) await deactivate(id);
    // A quit while servers are still starting: close those too, or their processes outlive the app.
    for (const client of [...starting]) {
      try { client.close(); } catch (e) { /* best effort */ }
    }
    starting.clear();
  }

  function defs({ plan = false } = {}) {
    if (plan) return [];   // an MCP call can change things; plan mode stays read-only
    const out = [];
    for (const entry of servers.values()) {
      out.push({
        name: entry.callName,
        description: 'Call a tool on the MCP server "' + entry.title + '". It offers ' + entry.tools.length + ' tools: use ' + entry.listName + ' to find the exact name, then pass it as "tool" with its arguments.',
        parameters: {
          type: 'object', additionalProperties: false,
          properties: {
            tool: { type: 'string', description: 'Exact MCP tool name, as listed by ' + entry.listName + '.' },
            arguments: { type: 'object', description: 'Arguments for that tool.', additionalProperties: true },
          },
          required: ['tool'],
        },
        readOnly: false,
      });
      out.push({
        name: entry.listName,
        description: 'Search the ' + entry.tools.length + ' tools of the MCP server "' + entry.title + '" by name or description.',
        parameters: {
          type: 'object', additionalProperties: false,
          properties: {
            query: { type: 'string', description: 'Words to look for; empty lists the first tools.' },
            limit: { type: 'number', description: 'How many to return (default 30, max 100).' },
          },
        },
        readOnly: true,
      });
      if (entry.resName) {
        out.push({
          name: entry.resName,
          description: 'Read what the MCP server "' + entry.title + '" offers as resources (documents, records, pages). Without uri it lists them; with uri it returns that resource.',
          parameters: {
            type: 'object', additionalProperties: false,
            properties: {
              uri: { type: 'string', description: 'Resource URI from the list (or filled from a template the list shows); omit to list.' },
              query: { type: 'string', description: 'Without uri: words to look for in names and descriptions.' },
            },
          },
          readOnly: true,
        });
      }
    }
    return out;
  }

  // The resources of one server: a list (filtered by words) with the URI templates it knows, or the text of one resource.
  async function resources(entry, args) {
    const uri = String((args && args.uri) || '').trim();
    try {
      if (uri) {
        const parts = await entry.client.readResource(uri);
        if (!parts.length) return { error: 'The server returned nothing for ' + uri + '.' };
        return parts.map((p) => (parts.length > 1 ? '## ' + p.uri + '\n' : '') + p.text).join('\n\n');
      }
      const words = String((args && args.query) || '').toLowerCase().split(/\s+/).filter(Boolean);
      const hay = (r) => (r.uri + ' ' + r.name + ' ' + r.description).toLowerCase();
      const list = (await entry.client.listResources()).filter((r) => words.every((w) => hay(r).includes(w)));
      const lines = list.slice(0, 100).map((r) => '- ' + r.uri + (r.name && r.name !== r.uri ? ' · ' + r.name : '') + (r.description ? ' — ' + r.description.replace(/\s+/g, ' ').slice(0, 160) : '') + (r.mimeType ? ' [' + r.mimeType + ']' : ''));
      let templates = [];
      try { templates = await entry.client.listResourceTemplates(); } catch (e) { /* a server need not have them */ }
      const t = templates.slice(0, 20).map((x) => '- ' + x.uriTemplate + (x.name ? ' · ' + x.name : '') + (x.description ? ' — ' + x.description.replace(/\s+/g, ' ').slice(0, 160) : ''));
      return (lines.length ? lines.join('\n') + (list.length > 100 ? '\n… ' + (list.length - 100) + ' more; narrow the query.' : '') : 'No resource matches' + (words.length ? ' "' + words.join(' ') + '"' : '') + '.')
        + (t.length ? '\n\nURI templates (fill in the parts in braces, then pass the result as uri):\n' + t.join('\n') : '');
    } catch (e) {
      return { error: (e && e.message) || 'The MCP resource could not be read.' };
    }
  }

  async function call(name, args, signal) {
    const tool = String(name || '');
    for (const entry of servers.values()) {
      if (tool !== entry.callName && tool !== entry.listName && !(entry.resName && tool === entry.resName)) continue;
      if (signal && signal.aborted) return { error: 'The call was stopped.' };
      if (entry.resName && tool === entry.resName) return resources(entry, args);
      if (tool === entry.listName) {
        const query = String((args && args.query) || '').toLowerCase().trim();
        const limit = Math.min(100, Math.max(1, Number(args && args.limit) || 30));
        const normalize = (s) => String(s || '').toLowerCase().replace(/[_-]+/g, ' ');
        const words = query.split(/\s+/).filter(Boolean);
        const match = words.length
          ? entry.tools.filter((t) => { const hay = normalize(t.name) + ' ' + normalize(t.description); return words.every((w) => hay.includes(w)); })
          : entry.tools;
        const lines = match.slice(0, limit).map((t) => '- ' + t.name + ' — ' + String(t.description || '').replace(/\s+/g, ' ').slice(0, 200));
        const more = match.length > lines.length ? '\n… ' + (match.length - lines.length) + ' more; narrow the query.' : '';
        return (lines.length ? lines.join('\n') : 'No tool matches "' + query + '".') + more;
      }
      const target = String((args && args.tool) || '').trim();
      if (!target) return { error: 'Pass the exact MCP tool name as "tool"; use ' + entry.listName + ' to find it.' };
      if (!entry.toolNames.has(target)) return { error: 'The MCP server has no tool named "' + target + '". Use ' + entry.listName + '.' };
      try {
        return flatten(await entry.client.callTool(target, args && typeof args.arguments === 'object' ? args.arguments : {}));
      } catch (e) {
        return { error: (e && e.message) || 'The MCP tool failed.' };
      }
    }
    return undefined;
  }

  function instructions() {
    const blocks = [];
    for (const entry of servers.values()) {
      if (!entry.instructions) continue;
      blocks.push('## MCP server: ' + entry.title + '\n' + entry.instructions);
    }
    const text = blocks.join('\n\n');
    return text.length > MAX_INSTRUCTIONS ? text.slice(0, MAX_INSTRUCTIONS - 1) + '…' : text;
  }

  return {
    activate, deactivate, dispose, defs, call, instructions,
    has: (id) => servers.has(String(id)),
    revision: () => rev,
    list: () => [...servers.values()].map((e) => ({ id: e.id, title: e.title, tools: e.tools.length })),
  };
}

module.exports = { createMcpManager };
