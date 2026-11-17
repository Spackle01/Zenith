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
    description: 'List installed plugins and MCP servers with their ids, versions and capabilities. Use before touching one, and to resolve a /plugin command.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'plugin_read',
    description: 'Read a file inside an installed plugin. "path" is relative to the plugin folder (for example package.json or skills/foo.md). Read before editing.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['id', 'path'],
      properties: { id: str('Plugin id from plugin_list.'), path: str('Path inside the plugin folder, e.g. package.json.') },
    },
  },
  {
    name: 'plugin_write',
    description: 'Write a file inside an installed plugin: change its code or tools, or add a skill as a Markdown file (for example skills/house-style.md). The plugin manifest (package.json) must keep declaring where its skills/tools live. Call plugin_reload afterwards.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['id', 'path', 'content'],
      properties: {
        id: str('Plugin id from plugin_list.'),
        path: str('Path inside the plugin folder.'),
        content: str('The whole new file content.'),
      },
    },
  },
  {
    name: 'plugin_reload',
    description: 'Re-validate and restart an edited plugin so its new skills, tools or code take effect. Use after plugin_write.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['id'],
      properties: { id: str('Plugin id from plugin_list.') },
    },
  },
  {
    name: 'connect_mcp',
    description: 'Connect an MCP server that the user explicitly asked for. Read the provider\'s MCP documentation first. Pass its GitHub repository URL (the repo must contain server.json) or the npm package and its arguments from the docs (for example package "rea-agents", args ["mcp"]). The user approves the connection in a dialog.',
    parameters: {
      type: 'object', additionalProperties: false,
      properties: {
        url: str('GitHub repository URL, e.g. https://github.com/owner/repo. A plugin marketplace link installs one of its plugins: pass "plugin" too.'),
        plugin: str('Only for a plugin marketplace: the name of the plugin to install from it.'),
        package: str('npm package name of the MCP server.'),
        version: str('Optional exact version.'),
        args: { type: 'array', items: { type: 'string' }, description: 'Arguments the docs give, e.g. ["mcp"].' },
        title: str('Optional display name.'),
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
    if (a.package) {
      const r = await host.connectPackage({ package: a.package, version: a.version, args: a.args, title: a.title });
      if (r && r.ok) return 'Connected "' + r.record.name + '". Its tools are available as mcp_<id> and mcp_<id>_tools in your tool list now; use the _tools one to see what it offers.';
      return { error: (r && r.error) || 'Could not connect that MCP server.' };
    }
    return { error: 'Pass the MCP server GitHub URL as "url", or its npm package as "package" (with "args" from the docs).' };
  }
  return null;
}

module.exports = { defs, call, setHost };
