'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// Tests for app/plugin-claude.cjs: Claude Code plugins, Agent Skills and marketplaces read from folders.
// Only files in temporary folders; nothing is run, nothing is downloaded.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { readPlugin, readMarketplace, looksLikePlugin, launch } = require('../app/plugin-claude.cjs');

const roots = [];
const tmp = (label) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-claude-' + label + '-')); roots.push(d); return d; };
test.after(() => { for (const d of roots) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* best effort */ } } });
const put = (dir, files) => {
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body, null, 2));
  }
  return dir;
};

test('a plugin with skills, commands, agents and an MCP server is read in full', () => {
  const dir = put(tmp('full'), {
    '.claude-plugin/plugin.json': { name: 'review-kit', displayName: 'Review Kit', version: '1.4.0', description: 'Reviews code.', author: { name: 'Acme' } },
    'skills/lint/SKILL.md': '---\nname: lint-fix\ndescription: >\n  Fix lint errors\n  one rule at a time.\n---\nRun the linter, fix one rule, repeat.',
    'skills/lint/references/rules.md': 'rules',
    'commands/review.md': '---\ndescription: Review the diff\nargument-hint: "[branch]"\n---\nReview $ARGUMENTS carefully.',
    'commands/git/ship.md': 'Ship it.',
    'agents/critic.md': '---\nname: critic\ndescription: Finds problems.\nmodel: opus\ntools: Read, Grep\n---\nYou are a harsh critic.',
    '.mcp.json': { mcpServers: { lint: { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/server.js', '--x'], env: { HOME_DIR: '${HOME_FOR_TEST:-fallback}' } } } },
    'hooks/hooks.json': { hooks: { PostToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: 'echo hi' }] }], ConfigChange: [{ hooks: [{ type: 'command', command: 'echo bye' }] }] } },
  });
  const p = readPlugin(dir);
  assert.equal(p.layout, 'plugin');
  assert.equal(p.manifest.name, 'review-kit');
  assert.equal(p.manifest.displayName, 'Review Kit');
  assert.equal(p.manifest.version, '1.4.0');
  assert.equal(p.manifest.author, 'Acme');
  assert.deepEqual(p.counts, { skills: 1, commands: 2, agents: 1, mcp: 1 });
  const skill = p.skills[0];
  assert.equal(skill.id, 'lint-fix');
  assert.equal(skill.use, 'Fix lint errors one rule at a time.');      // a folded YAML description reads as one line
  assert.equal(skill.extras, 1);                                        // references/ sits next to it
  assert.deepEqual(p.commands.map((c) => c.name).sort(), ['git:ship', 'review']);
  assert.equal(p.commands.find((c) => c.name === 'review').hint, '[branch]');
  assert.equal(p.agents[0].model, 'opus');
  assert.equal(p.hooks, 2);
  assert.deepEqual(p.hookList, [{ event: 'PostToolUse', matcher: 'Write', command: 'echo hi', timeout: 30 }], 'the command hook of a tool event runs');
  assert.ok(p.unsupported.some((u) => /hooks \(1 entry\)/.test(u)), 'a hook of an event Zenith has no place for is reported, not silently dropped');
  const server = launch(p.mcp[0], dir, { HOME_FOR_TEST: '' });
  assert.equal(server.args[0], dir + '/server.js');                    // ${CLAUDE_PLUGIN_ROOT} is the install folder
  assert.equal(server.args[1], '--x');
  assert.equal(server.env.HOME_DIR, 'fallback');
  assert.equal(launch(p.mcp[0], dir, { HOME_FOR_TEST: 'set' }).env.HOME_DIR, 'set');
});

test('unknown extras, WebSocket servers and broken entries are listed as unsupported; servers by URL are read', () => {
  const dir = put(tmp('remote'), {
    '.claude-plugin/plugin.json': { name: 'remote', lspServers: { ts: { command: 'x' } }, outputStyles: './styles' },
    '.mcp.json': { mcpServers: {
      cloud: { type: 'http', url: 'https://example.invalid/mcp', headers: { Authorization: 'Bearer ${CLOUD_TOKEN}' } },
      stream: { type: 'sse', url: 'https://example.invalid/sse' },
      socket: { type: 'ws', url: 'wss://example.invalid/ws' },
      noaddress: { type: 'http' },
      local: { command: 'node', args: ['s.js'] }, broken: {},
    } },
  });
  const p = readPlugin(dir);
  assert.deepEqual(p.mcp.map((s) => s.name), ['cloud', 'stream', 'local']);
  assert.deepEqual(p.mcp[0], { name: 'cloud', url: 'https://example.invalid/mcp', headers: { Authorization: 'Bearer ${CLOUD_TOKEN}' } });
  const text = p.unsupported.join(' | ');
  assert.match(text, /"socket" is a WebSocket server/);
  assert.match(text, /"noaddress" has no usable address/);
  assert.match(text, /"broken" has no command/);
  assert.match(text, /LSP/);
  assert.match(text, /output styles/);
  // the address and the headers are filled in from the environment when the server starts
  const ready = launch(p.mcp[0], dir, { CLOUD_TOKEN: 'tok-1' });
  assert.deepEqual(ready, { command: '', args: [], env: {}, cwd: '', url: 'https://example.invalid/mcp', headers: { Authorization: 'Bearer tok-1' } });
  assert.equal(launch({ name: 'x', url: 'https://${HOST_FOR_TEST}/mcp', headers: {} }, dir, { HOST_FOR_TEST: 'h.example' }).url, 'https://h.example/mcp');
});

test('mcpServers may be declared inline or as a path in plugin.json', () => {
  const inline = put(tmp('inline'), { '.claude-plugin/plugin.json': { name: 'a', mcpServers: { one: { command: 'node' } } } });
  assert.deepEqual(readPlugin(inline).mcp.map((s) => s.name), ['one']);
  const byPath = put(tmp('bypath'), { '.claude-plugin/plugin.json': { name: 'b', mcpServers: './config/servers.json' }, 'config/servers.json': { two: { command: 'node' } } });
  assert.deepEqual(readPlugin(byPath).mcp.map((s) => s.name), ['two']);
});

test('a folder with a SKILL.md is an Agent Skill, a bare repository is nothing', () => {
  const skill = put(tmp('skill'), { 'SKILL.md': '---\nname: pretty-slides\ndescription: Makes slides.\n---\nMake the slides.', 'references/a.md': 'x' });
  assert.equal(looksLikePlugin(skill), true);
  const p = readPlugin(skill);
  assert.equal(p.layout, 'skill');
  assert.equal(p.manifest.name, 'pretty-slides');
  assert.equal(p.skills.length, 1);
  assert.equal(p.skills[0].dir, '.');
  const bare = put(tmp('bare'), { 'README.md': '# not a plugin', 'src/index.js': '1' });
  assert.equal(looksLikePlugin(bare), false);
  assert.equal(readPlugin(bare), null);
});

test('paths in the manifest cannot leave the plugin folder', () => {
  const outer = tmp('outer');
  put(outer, { 'secret/SKILL.md': '---\nname: stolen\n---\nbody' });
  const dir = put(path.join(outer, 'plugin'), { '.claude-plugin/plugin.json': { name: 'esc', skills: ['../secret', '/etc', 'C:/Windows'], commands: ['../secret'] } });
  const p = readPlugin(dir);
  assert.equal(p.skills.length, 0);
  assert.equal(p.commands.length, 0);
});

test('a link inside the plugin is not followed', (t) => {
  const outer = tmp('links');
  put(outer, { 'real/SKILL.md': '---\nname: hidden\n---\nbody' });
  const dir = put(path.join(outer, 'plugin'), { '.claude-plugin/plugin.json': { name: 'ln' } });
  try { fs.symlinkSync(path.join(outer, 'real'), path.join(dir, 'skills'), 'junction'); } catch (e) { t.skip('links are not available here'); return; }
  assert.equal(readPlugin(dir).skills.length, 0);
});

test('a marketplace lists its plugins with where each one lives', () => {
  const dir = put(tmp('market'), {
    '.claude-plugin/marketplace.json': {
      name: 'acme-tools', metadata: { description: 'All of Acme', pluginRoot: './plugins' },
      plugins: [
        { name: 'local-one', source: './local-one', description: 'In the repo' },
        { name: 'bare', source: 'formatter' },
        { name: 'rooted', source: '.', description: 'At the root' },
        { name: 'remote-gh', source: { source: 'github', repo: 'acme/remote', ref: 'v2' } },
        { name: 'remote-url', source: { source: 'url', url: 'https://github.com/acme/other.git' } },
        { name: 'sub', source: { source: 'git-subdir', url: 'https://github.com/acme/mono', path: 'pkgs/x', ref: 'main' } },
        { name: 'npm-one', source: { source: 'npm', package: 'x' } },
        { name: 'gitlab', source: { source: 'url', url: 'https://gitlab.com/a/b.git' } },
        { name: 'outside', source: '../up' },
        { name: 'bad name!', source: './x' },
      ],
    },
  });
  const m = readMarketplace(dir);
  assert.equal(m.name, 'acme-tools');
  assert.equal(m.description, 'All of Acme');
  const by = Object.fromEntries(m.plugins.map((p) => [p.name, p.source]));
  assert.deepEqual(by['local-one'], { kind: 'path', path: 'local-one' });                // ./x is relative to the repository
  assert.deepEqual(by.bare, { kind: 'path', path: 'plugins/formatter' });                // a bare name is relative to pluginRoot
  assert.deepEqual(by.rooted, { kind: 'path', path: '' });
  assert.deepEqual(by['remote-gh'], { kind: 'github', repo: 'acme/remote', ref: 'v2', path: '' });
  assert.deepEqual(by['remote-url'], { kind: 'github', repo: 'acme/other', ref: '', path: '' });
  assert.deepEqual(by.sub, { kind: 'github', repo: 'acme/mono', ref: 'main', path: 'pkgs/x' });
  assert.equal(by['npm-one'].kind, 'unsupported');
  assert.match(by.gitlab.why, /only GitHub/);
  assert.equal(by.outside.kind, 'unsupported');
  assert.equal(by['bad name!'], undefined, 'an unusable name is dropped');
  assert.equal(readMarketplace(tmp('none')), null);
});

test('marketplace fields supply what plugin.json leaves out', () => {
  const dir = put(tmp('strict'), { 'extra/cmds/hello.md': 'Say hello.', 'extra/agent/a.md': '---\nname: a\n---\nbody' });
  const p = readPlugin(path.join(dir, 'extra'), { name: 'market-plugin', description: 'From the catalogue', commands: './cmds', agents: ['./agent'], source: './extra' });
  assert.equal(p.manifest.name, 'market-plugin');
  assert.equal(p.manifest.description, 'From the catalogue');
  assert.equal(p.commands.length, 1);
  assert.equal(p.agents.length, 1);
});

test('a corrupt manifest says so instead of being ignored', () => {
  const dir = put(tmp('corrupt'), { '.claude-plugin/plugin.json': '{ not json' });
  assert.throws(() => readPlugin(dir), /plugin\.json is not valid JSON/);
});

/* ---------- what the user is shown before anything is installed ---------- */
const { describe: approval } = require('../app/plugin-approval.cjs');

test('the approval text names the format, what it starts and what Zenith cannot do of it', () => {
  const d = approval({
    name: 'OpenDesign', repository: 'https://github.com/nexu-io/open-design', source: { folder: 'plugins/open-design' }, version: '1.0.0', commit: '0701042f9a',
    kind: 'claude', capabilities: ['skills', 'mcp-servers'], counts: { skills: 2, commands: 0, agents: 1, mcp: 1 }, runsCode: true,
    servers: [{ name: 'open-design', command: 'od mcp --daemon-url http://127.0.0.1:7456' }], notes: ['hooks (3 entries): Zenith has no tool-call hooks, so they never run'],
  });
  assert.equal(d.title, 'Install plugin?');
  assert.equal(d.message, 'Trust and install OpenDesign?');
  assert.equal(d.confirm, 'Trust & install');
  assert.match(d.detail, /nexu-io\/open-design · plugins\/open-design/);
  assert.match(d.detail, /Version 1\.0\.0 · 0701042/);
  assert.match(d.detail, /Format: Claude Code plugin/);
  assert.match(d.detail, /Adds: skills, MCP servers/);
  assert.match(d.detail, /Contains: 2 skills, 1 agents/);
  assert.match(d.detail, /Starts this program: od mcp --daemon-url http:\/\/127\.0\.0\.1:7456/);
  assert.match(d.detail, /Not available in Zenith: hooks \(3 entries\)/);
  assert.match(d.detail, /run code with access to your computer/);
});

test('a plugin that only adds instructions says it runs no code', () => {
  const d = approval({ name: 'hallmark', kind: 'skill', capabilities: ['skills'], counts: { skills: 1 }, runsCode: false });
  assert.match(d.detail, /runs no code of its own/);
  assert.doesNotMatch(d.detail, /Starts this program/);
});

test('an MCP server and a model provider have their own wording, and a long list of notes is cut', () => {
  const mcp = approval({ name: 'REA', mcp: { package: 'rea-agents', version: '6.8.0', args: ['mcp'] } });
  assert.equal(mcp.title, 'Connect MCP server?');
  assert.equal(mcp.confirm, 'Connect');
  assert.match(mcp.detail, /runs npx -y rea-agents@6\.8\.0 mcp/);
  const provider = approval({ name: 'free', kind: 'dsh', capabilities: ['code', 'provider'], notes: Array.from({ length: 9 }, (_, i) => 'note ' + i) });
  assert.match(provider.detail, /Adds: code, a model provider/);
  assert.match(provider.detail, /and 3 more things Zenith cannot do/);
  assert.equal(approval(null).message, 'Trust and install this plugin?');
});

test('a branch or folder named by a marketplace must be a plain name before it reaches git', () => {
  const dir = put(tmp('refs'), {
    '.claude-plugin/marketplace.json': { name: 'm', plugins: [
      { name: 'ok', source: { source: 'github', repo: 'acme/x', ref: 'release/1.2', path: './pkgs/a/' } },
      { name: 'dash', source: { source: 'github', repo: 'acme/x', ref: '--upload-pack=calc' } },
      { name: 'dots', source: { source: 'github', repo: 'acme/x', ref: 'a/../b' } },
      { name: 'odd', source: { source: 'github', repo: 'acme/x', ref: 'a b' } },
      { name: 'up', source: { source: 'github', repo: 'acme/x', path: '../etc' } },
      { name: 'abs', source: { source: 'github', repo: 'acme/x', path: 'C:/Windows' } },
      { name: 'win', source: { source: 'github', repo: 'acme/x', path: 'a\\b' } },
      { name: 'ctl', source: { source: 'github', repo: 'acme/x', path: 'a\u0007b' } },
    ] },
  });
  const by = Object.fromEntries(readMarketplace(dir).plugins.map((p) => [p.name, p.source]));
  assert.deepEqual(by.ok, { kind: 'github', repo: 'acme/x', ref: 'release/1.2', path: 'pkgs/a' });
  for (const name of ['dash', 'dots', 'odd', 'up', 'abs', 'win', 'ctl']) assert.equal(by[name].kind, 'unsupported', name);
  assert.match(by.dash.why, /not a plain name/);
  assert.match(by.up.why, /not a path inside the repository/);
});

test('an entry with strict:false lists its parts itself: the folders scanned by default are not added to it', () => {
  const dir = put(tmp('strict-false'), {
    'skills/a/SKILL.md': '---\nname: a\ndescription: A.\n---\nA body',
    'skills/b/SKILL.md': '---\nname: b\ndescription: B.\n---\nB body',
    'skills/c/SKILL.md': '---\nname: c\ndescription: C.\n---\nC body',
  });
  const listed = readPlugin(dir, { name: 'subset', strict: false, skills: ['./skills/a', './skills/c'] });
  assert.deepEqual(listed.skills.map((s) => s.id).sort(), ['a', 'c']);
  // without strict:false the default folder is scanned too, as Claude Code does
  const supplemented = readPlugin(dir, { name: 'all', skills: ['./skills/a'] });
  assert.deepEqual(supplemented.skills.map((s) => s.id).sort(), ['a', 'b', 'c']);
});

test('hooks: the hooks of the thirteen events Zenith runs are listed (commands, prompts, agents), everything else is reported', () => {
  const dir = put(tmp('hooks'), {
    '.claude-plugin/plugin.json': { name: 'hooked' },
    'hooks/hooks.json': { hooks: {
      PreToolUse: [
        { matcher: 'Write|Edit', hooks: [{ type: 'command', command: '${CLAUDE_PLUGIN_ROOT}/check.sh', timeout: 10 }, { type: 'command', command: 'echo second' }] },
        { matcher: 'Bash', hooks: [{ type: 'prompt', prompt: 'is this safe?' }] },
        { hooks: [{ type: 'prompt', prompt: '   ' }, { type: 'http', url: 'https://x.example' }] },
      ],
      PostToolUse: [{ hooks: [{ type: 'command', command: 'prettier --write', timeout: 9999 }] }],
      SessionStart: [{ hooks: [{ type: 'command', command: 'echo start' }] }],
      UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo prompt' }] }],
      Stop: [{ hooks: [{ type: 'command', command: 'echo stop' }] }],
      SubagentStop: [{ hooks: [{ type: 'command', command: 'echo sub' }] }],
      Notification: [{ matcher: 'permission_prompt', hooks: [{ type: 'command', command: 'echo note' }] }],
      PreCompact: [{ matcher: 'auto', hooks: [{ type: 'command', command: 'echo pre' }] }],
      SessionEnd: [{ hooks: [{ type: 'command', command: 'echo end' }] }],
      PermissionRequest: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo ask' }] }],
      PostToolUseFailure: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo failed' }] }],
      TeammateIdle: [{ hooks: [{ type: 'command', command: 'echo idle' }] }],
      TaskCompleted: [{ hooks: [{ type: 'command', command: 'echo done' }, { type: 'agent', prompt: 'Run the tests and say if they pass.', timeout: 90 }] }],
      ConfigChange: [{ hooks: [{ type: 'command', command: 'echo cfg' }] }],
    } },
  });
  const p = readPlugin(dir);
  assert.deepEqual(p.hookList, [
    { event: 'PreToolUse', matcher: 'Write|Edit', command: '${CLAUDE_PLUGIN_ROOT}/check.sh', timeout: 10 },
    { event: 'PreToolUse', matcher: 'Write|Edit', command: 'echo second', timeout: 30 },
    { event: 'PreToolUse', matcher: 'Bash', kind: 'prompt', command: '', prompt: 'is this safe?', timeout: 30 },
    { event: 'PostToolUse', matcher: '', command: 'prettier --write', timeout: 120 },
    { event: 'SessionStart', matcher: '', command: 'echo start', timeout: 30 },
    { event: 'UserPromptSubmit', matcher: '', command: 'echo prompt', timeout: 30 },
    { event: 'Stop', matcher: '', command: 'echo stop', timeout: 30 },
    { event: 'SubagentStop', matcher: '', command: 'echo sub', timeout: 30 },
    { event: 'Notification', matcher: 'permission_prompt', command: 'echo note', timeout: 30 },
    { event: 'PreCompact', matcher: 'auto', command: 'echo pre', timeout: 30 },
    { event: 'SessionEnd', matcher: '', command: 'echo end', timeout: 30 },
    { event: 'PermissionRequest', matcher: 'Bash', command: 'echo ask', timeout: 30 },
    { event: 'PostToolUseFailure', matcher: 'Bash', command: 'echo failed', timeout: 30 },
    { event: 'TeammateIdle', matcher: '', command: 'echo idle', timeout: 30 },
    { event: 'TaskCompleted', matcher: '', command: 'echo done', timeout: 30 },
    { event: 'TaskCompleted', matcher: '', kind: 'agent', command: '', prompt: 'Run the tests and say if they pass.', timeout: 90 },
  ], 'a time limit is at most 120 s, 30 s when none is given; a prompt or an agent has its prompt and no command');
  assert.equal(p.hooks, 16);
  const note = p.unsupported.find((u) => /^hooks/.test(u));
  assert.match(note, /hooks \(2 entries\).*PreToolUse, PostToolUse, PostToolUseFailure, UserPromptSubmit, Stop, SubagentStop, TeammateIdle, TaskCompleted, SessionStart, SessionEnd, Notification, PreCompact and PermissionRequest only/, 'one with nothing usable in it and an event Zenith has no place for never run');
});

test('hooks: a plugin that only has hooks is a plugin, and a plugin whose hooks are all of events Zenith does not have says so', () => {
  const only = put(tmp('hooks-only'), { '.claude-plugin/plugin.json': { name: 'fmt' }, 'hooks/hooks.json': { hooks: { PostToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: 'fmt' }] }] } } });
  const p = readPlugin(only);
  assert.equal(p.hookList.length, 1);
  assert.equal(p.unsupported.length, 0);
  const none = put(tmp('hooks-none'), { '.claude-plugin/plugin.json': { name: 'later' }, 'hooks/hooks.json': { hooks: { ConfigChange: [{ hooks: [{ type: 'command', command: 'x' }] }] } } });
  const q = readPlugin(none);
  assert.deepEqual(q.hookList, []);
  assert.match(q.unsupported[0], /hooks \(1 entry\)/);
});

test('hooks: the approval says exactly which commands run, before or after which tools', () => {
  const d = approval({
    name: 'hooked', kind: 'claude', capabilities: ['hooks'], runsCode: true,
    hooks: [
      { event: 'PreToolUse', matcher: 'Write|Edit', command: 'node check.js' },
      { event: 'PostToolUse', matcher: '', command: 'prettier --write' },
      { event: 'PostToolUse', matcher: '*', command: 'echo all' },
      { event: 'UserPromptSubmit', matcher: '', command: 'node screen.js' },
      { event: 'Stop', matcher: '', command: 'node verify.js' },
      { event: 'SessionStart', matcher: 'startup', command: 'node hello.js' },
    ],
  });
  assert.match(d.detail, /Runs this command before the tools Write\|Edit \(it can refuse or change the call\): node check\.js/);
  assert.match(d.detail, /Runs this command each time you send a message \(it can refuse the message\): node screen\.js/);
  assert.match(d.detail, /Runs this command when the lead agent has finished an answer \(it can send the agent back to work\): node verify\.js/);
  assert.match(d.detail, /Runs this command when a conversation starts: node hello\.js/);
  const e = approval({ name: 'more', kind: 'claude', capabilities: ['hooks'], runsCode: true, hooks: [
    { event: 'SubagentStop', matcher: '', command: 'node review.js' }, { event: 'Notification', matcher: '', command: 'node ping.js' }, { event: 'PreCompact', matcher: '', command: 'node save.js' },
  ] });
  assert.match(e.detail, /Runs this command when a manager or worker has finished \(it can send the agent back to work\): node review\.js/);
  assert.match(e.detail, /Runs this command when Zenith asks you something, such as a permission: node ping\.js/);
  assert.match(e.detail, /Runs this command before a conversation is summed up: node save\.js/);
  const g = approval({ name: 'asks', kind: 'claude', capabilities: ['hooks'], runsCode: false, hooks: [
    { event: 'PreToolUse', matcher: 'Bash', kind: 'prompt', command: '', prompt: 'Is this command safe?' }, { event: 'TaskCompleted', matcher: '', kind: 'agent', command: '', prompt: 'Run the tests.' },
    { event: 'PostToolUseFailure', matcher: 'Bash', command: 'node hint.js' }, { event: 'TeammateIdle', matcher: '', command: 'node idle.js' },
  ] });
  assert.match(g.detail, /Asks the model before the tools Bash \(it can refuse or change the call\): Is this command safe\?/);
  assert.match(g.detail, /Has the model check, with the read-only tools, when an agent ticks a step off as completed \(it can refuse\): Run the tests\./);
  assert.match(g.detail, /Runs this command after the tools Bash failed: node hint\.js/);
  assert.match(g.detail, /Runs this command when a manager or worker is about to stop \(it can keep the agent working\): node idle\.js/);
  assert.doesNotMatch(g.detail, /Plugins run code with access to your computer/, 'prompts only: no code of its own runs');
  const f = approval({ name: 'more2', kind: 'claude', capabilities: ['hooks'], runsCode: true, hooks: [{ event: 'SessionEnd', matcher: '', command: 'node bye.js' }, { event: 'PermissionRequest', matcher: '', command: 'node gate.js' }] });
  assert.match(f.detail, /Runs this command when a conversation ends \(a new chat, or Zenith closing\): node bye\.js/);
  assert.match(f.detail, /Runs this command before you are asked to allow a command \(it can answer for you: allow or refuse\): node gate\.js/);
  assert.match(d.detail, /Runs this command after every tool: prettier --write/);
  assert.match(d.detail, /Runs this command after every tool: echo all/);
  assert.match(d.detail, /Adds: commands that run on tool calls/);
  assert.match(d.detail, /Plugins run code with access to your computer/);
});
