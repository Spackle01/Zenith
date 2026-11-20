'use strict';

// Tools for the main agent to work on the plugin system itself: list/read/edit an installed
// plugin's files, reload it, or connect an MCP server the user asked for. The host is main.cjs,
// which owns the plugin store; nothing here touches the disk directly.

let host = null;
function setHost(next) { host = next || null; }

const str = (description) => ({ type: 'string', description });
const defs = [
  {
    name: 'plugin_list',
    description: 'List installed plugins and MCP servers (ids, versions, capabilities); check before editing or /plugin.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'plugin_read',
    description: 'Read a file inside an installed plugin before editing.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['id', 'path'],
      properties: { id: str('Plugin id.'), path: str('Plugin-relative path, e.g. package.json.') },
    },
  },
  {
    name: 'plugin_write',
    description: 'Write a file in an installed plugin (manifest must still declare skills/tools). Call plugin_reload afterwards.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['id', 'path', 'content'],
      properties: {
        id: str('Plugin id.'),
        path: str('Plugin-relative path.'),
        content: str('Full new file content.'),
      },
    },
  },
  {
    name: 'plugin_reload',
    description: 'Reload an edited plugin to apply changes after plugin_write.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['id'],
      properties: { id: str('Plugin id.') },
    },
  },
  {
    name: 'connect_mcp',
    description: 'Connect an MCP server the user asked for, after reading its docs: GitHub url (repo with server.json), npm package + args, a program on this computer (command and args, with env and cwd), or a hosted server (endpoint + sign-in headers). Read its README first (outside the workspace is fine), install dependencies via shell. The user approves it.',
    parameters: {
      type: 'object', additionalProperties: false,
      properties: {
        url: str('GitHub repo URL (with plugin for a marketplace).'),
        plugin: str('Marketplace plugin name.'),
        package: str('npm package name.'),
        version: str('Exact version, optional.'),
        command: str('Program on this computer: PATH name or full path.'),
        args: { type: 'array', items: { type: 'string' }, description: 'Arguments from the docs.' },
        env: { type: 'object', additionalProperties: { type: 'string' }, description: 'Environment variables the docs or user name.' },
        cwd: str('Working folder, full path.'),
        endpoint: str('Hosted server: its https address (http only for this computer).'),
        headers: { type: 'object', additionalProperties: { type: 'string' }, description: 'With endpoint: sign-in headers, e.g. {"Authorization":"Bearer <token>"}.' },
        title: str('Display name.'),
      },
    },
  },
];

async function call(name, args) {
  if (!host) return { error: 'Plugins are not ready yet.' };
  const a = args && typeof args === 'object' ? args : {};
  if (name === 'plugin_list') return JSON.stringify(host.list(), null, 2);
  if (name === 'plugin_read') {
    const r = host.read(a.id, a.path);
    return r && r.ok ? r.content : { error: (r && r.error) || 'Could not read that file.' };
  }
  if (name === 'plugin_write') {
    const r = host.write(a.id, a.path, a.content);
    return r && r.ok ? 'Wrote ' + r.path + ' (' + r.bytes + ' bytes). Call plugin_reload to apply it.' : { error: (r && r.error) || 'Could not write that file.' };
  }
  if (name === 'plugin_reload') {
    const r = await host.reload(a.id);
    return r && r.ok ? 'Plugin "' + a.id + '" reloaded.' : { error: (r && r.error) || 'Could not reload the plugin.' };
  }
  if (name === 'connect_mcp') {
    if (a.url) {
      const r = await host.connectUrl(String(a.url), typeof a.plugin === 'string' ? a.plugin : '');
      if (r && r.ok) return 'Connected "' + r.record.name + '". Its tools are available as mcp_<id> and mcp_<id>_tools in your tool list now; use the _tools one to see what it offers.';
      // A marketplace holds several plugins: tell the lead which, so it can ask the user and call again.
      if (r && Array.isArray(r.choose) && r.choose.length) {
        const names = r.choose.filter((p) => p.ok).map((p) => p.name + (p.description ? ' (' + String(p.description).slice(0, 80) + ')' : '')).join('; ');
        return { error: r.error + ' Installable: ' + names + '. Ask the user which one, then call connect_mcp again with the same url and "plugin" set to its name.' };
      }
      return { error: (r && r.error) || 'Could not connect that MCP server.' };
    }
    if (a.endpoint || a.command || a.package) {
      const r = await host.connectPackage(a.endpoint
        ? { endpoint: a.endpoint, headers: a.headers, title: a.title }
        : a.command
          ? { command: a.command, args: a.args, env: a.env, cwd: a.cwd, title: a.title }
          : { package: a.package, version: a.version, args: a.args, title: a.title });
      if (r && r.ok) return 'Connected "' + r.record.name + '". Its tools are available as mcp_<id> and mcp_<id>_tools in your tool list now; use the _tools one to see what it offers.';
      return { error: (r && r.error) || 'Could not connect that MCP server.' };
    }
    return { error: 'Pass the MCP server GitHub URL as "url", its npm package as "package" (with "args" from the docs), the program of a server on this computer as "command" (with "args"), or the https address of a hosted server as "endpoint" (with "headers" for its sign-in).' };
  }
  return null;
}

module.exports = { defs, call, setHost };
