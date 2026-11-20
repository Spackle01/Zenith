'use strict';

// What the user is told before a plugin is installed or an MCP server is connected: where it comes from, what
// format it is, what it will add and start, what Zenith cannot do of it, and a warning that fits what it is.
// Pure text, so it is tested without a window; main.cjs shows it in a dialog.

const FORMAT = { zenith: 'Zenith plugin', dsh: 'DeepSeek Harness plugin', claude: 'Claude Code plugin', skill: 'Agent skill' };
const ADDS = { 'mcp-servers': 'MCP servers', hooks: 'commands that run on tool calls and messages', provider: 'a model provider' };

// When a hook command runs, in words.
function hookWhen(h) {
  if (h.event === 'UserPromptSubmit') return 'each time you send a message (it can refuse the message)';
  if (h.event === 'Stop') return 'when the lead agent has finished an answer (it can send the agent back to work)';
  if (h.event === 'SessionStart') return 'when a conversation starts';
  if (h.event === 'SubagentStop') return 'when a manager or worker has finished (it can send the agent back to work)';
  if (h.event === 'Notification') return 'when Zenith asks you something, such as a permission';
  if (h.event === 'PreCompact') return 'before a conversation is summed up';
  if (h.event === 'PostToolUseFailure') return 'after ' + (h.matcher && h.matcher !== '*' ? 'the tools ' + h.matcher : 'any tool') + ' failed';
  if (h.event === 'TeammateIdle') return 'when a manager or worker is about to stop (it can keep the agent working)';
  if (h.event === 'TaskCompleted') return 'when an agent ticks a step off as completed (it can refuse)';
  if (h.event === 'SessionEnd') return 'when a conversation ends (a new chat, or Zenith closing)';
  if (h.event === 'PermissionRequest') return 'before you are asked to allow a command (it can answer for you: allow or refuse)';
  const tools = h.matcher && h.matcher !== '*' ? 'the tools ' + h.matcher : 'every tool';
  return (h.event === 'PreToolUse' ? 'before ' + tools + ' (it can refuse or change the call)' : 'after ' + tools);
}

function describe(info) {
  const i = info && typeof info === 'object' ? info : {};
  const facts = [];
  if (i.repository) facts.push(String(i.repository) + (i.source && i.source.folder ? ' · ' + i.source.folder : ''));
  if (i.version) facts.push('Version ' + i.version + (i.commit ? ' · ' + String(i.commit).slice(0, 7) : ''));
  const argText = i.mcp && i.mcp.args && i.mcp.args.length ? ' ' + i.mcp.args.join(' ') : '';
  const remote = Boolean(i.mcp && i.mcp.url);
  if (remote) {
    // A server on the network: the address, and the names (never the values) of the headers it is signed in with.
    facts.push('MCP server: connects to ' + i.mcp.url);
    const names = Object.keys(i.mcp.headers || {});
    if (names.length) facts.push('Sends the headers: ' + names.join(', '));
    // A server that wants a sign-in sends the user to its own page in their browser; what comes back is kept encrypted on this computer.
    if (!names.some((n) => n.toLowerCase() === 'authorization')) facts.push('If the server asks for a sign-in, it opens in your browser; the sign-in is kept encrypted on this computer');
  } else if (i.mcp && i.mcp.command) {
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
  // A command that runs when an agent uses a tool: when, for which tools, and exactly what.
  for (const h of (i.hooks || []).slice(0, 6)) facts.push(h.kind ? (h.kind === 'agent' ? 'Has the model check, with the read-only tools, ' : 'Asks the model ') + hookWhen(h) + ': ' + h.prompt : 'Runs this command ' + hookWhen(h) + ': ' + h.command);
  if ((i.hooks || []).length > 6) facts.push('… and ' + (i.hooks.length - 6) + ' more commands that run on tool calls and messages.');
  for (const server of (i.servers || []).slice(0, 6)) {
    if (server.url) facts.push('Connects to ' + server.url + (server.headers && server.headers.length ? ' (sends the headers: ' + server.headers.join(', ') + ')' : ''));
    else facts.push('Starts this program: ' + server.command);
  }
  if (i.requiresDependencies) facts.push('Installs npm dependencies: ' + Object.keys(i.dependencies || {}).join(', '));
  const notes = (i.notes || []).slice(0, 6);
  for (const note of notes) facts.push('Not available in Zenith: ' + note);
  if ((i.notes || []).length > notes.length) facts.push('… and ' + ((i.notes || []).length - notes.length) + ' more things Zenith cannot do of it.');
  const warning = remote
    ? 'This adds tools from a server on the network: whatever your agents pass to its tools is sent to it, and what it returns is read by your agents as if it were true. Only connect servers you trust.'
    : i.mcp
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
