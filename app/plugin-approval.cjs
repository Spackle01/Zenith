'use strict';

// What the user is told before a plugin is installed or an MCP server is connected: where it comes from, what
// format it is, what it will add and start, what Zenith cannot do of it, and a warning that fits what it is.
// Pure text, so it is tested without a window; main.cjs shows it in a dialog.

const FORMAT = { zenith: 'Zenith plugin', dsh: 'DeepSeek Harness plugin', claude: 'Claude Code plugin', skill: 'Agent skill' };
const ADDS = { 'mcp-servers': 'MCP servers', provider: 'a model provider' };

function describe(info) {
  const i = info && typeof info === 'object' ? info : {};
  const facts = [];
  if (i.repository) facts.push(String(i.repository) + (i.source && i.source.folder ? ' · ' + i.source.folder : ''));
  if (i.version) facts.push('Version ' + i.version + (i.commit ? ' · ' + String(i.commit).slice(0, 7) : ''));
  const argText = i.mcp && i.mcp.args && i.mcp.args.length ? ' ' + i.mcp.args.join(' ') : '';
  if (i.mcp && i.mcp.command) {
    // A program on this computer: say exactly what runs, where, and which variables it is given (never their values).
    facts.push('MCP server: runs ' + i.mcp.command + argText);
    if (i.mcp.cwd) facts.push('In the folder: ' + i.mcp.cwd);
    const names = Object.keys(i.mcp.env || {});
    if (names.length) facts.push('Given the environment variables: ' + names.join(', '));
  } else if (i.mcp) facts.push('MCP server: runs npx -y ' + i.mcp.package + (i.mcp.version ? '@' + i.mcp.version : '') + argText);
  if (FORMAT[i.kind]) facts.push('Format: ' + FORMAT[i.kind]);
  const caps = Array.isArray(i.capabilities) ? i.capabilities.filter((c) => c !== 'mcp') : [];
  if (caps.length) facts.push('Adds: ' + caps.map((c) => ADDS[c] || c).join(', '));
  const n = i.counts || {};
  const parts = [n.skills && n.skills + ' skills', n.commands && n.commands + ' commands', n.agents && n.agents + ' agents'].filter(Boolean);
  if (parts.length) facts.push('Contains: ' + parts.join(', '));
  for (const server of (i.servers || []).slice(0, 6)) facts.push('Starts this program: ' + server.command);
  if (i.requiresDependencies) facts.push('Installs npm dependencies: ' + Object.keys(i.dependencies || {}).join(', '));
  const notes = (i.notes || []).slice(0, 6);
  for (const note of notes) facts.push('Not available in Zenith: ' + note);
  if ((i.notes || []).length > notes.length) facts.push('… and ' + ((i.notes || []).length - notes.length) + ' more things Zenith cannot do of it.');
  const warning = i.mcp
    ? 'This adds tools from an external MCP server: Zenith runs ' + (i.mcp.command ? 'this program' : 'it with Node/npx') + ' on this computer, with your access. Only connect servers you trust.'
    : i.runsCode === false
      ? 'This plugin adds instructions and roles for your agents and runs no code of its own. Agents follow what it says, so install it only from a source you trust.'
      : 'Plugins run code with access to your computer and may change Zenith’s appearance and agent behaviour. Install only from a source you trust. Dependency lifecycle scripts are not run.';
  const name = String(i.name || i.id || 'this plugin');
  return {
    title: i.mcp ? 'Connect MCP server?' : 'Install plugin?',
    message: (i.mcp ? 'Connect ' : 'Trust and install ') + name + '?',
    detail: facts.join('\n') + '\n\n' + warning,
    confirm: i.mcp ? 'Connect' : 'Trust & install',
  };
}

module.exports = { describe };
