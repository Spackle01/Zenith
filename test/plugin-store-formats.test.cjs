'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// This file twice ended in a full run without a result of its own ("test failed" at the first git test, nothing else, never reproduced in some 200 runs). When a runner
// loses a file like that, how the process ended is the only clue: these two only watch (they change nothing about how it ends) and say it on standard error.
process.on('exit', (code) => { if (code) console.error('[plugin-store-formats] the process is ending with exit code ' + code); });
process.on('uncaughtExceptionMonitor', (e, origin) => console.error('[plugin-store-formats] ' + origin + ': ' + (e && e.stack || e)));
// The third way a file can be lost without a word: the event loop empties while a test still waits for something that will never come (a child process that
// went away without a callback). The last line of the file's own `after` hook says the tests were all done; if the loop empties before that, this says so.
let finished = false;
process.on('beforeExit', () => { if (!finished) console.error('[plugin-store-formats] the event loop is empty but the tests are not finished: a test is waiting for something that will not happen'); });
process.on('SIGTERM', () => { console.error('[plugin-store-formats] SIGTERM received'); process.exit(143); });

// Tests for what the plugin store accepts besides its own format: Claude Code plugins, Agent Skills, marketplaces,
// links to a folder of a repository, and repositories that are far larger than the plugin inside them.
// Fixtures are folders in temporary directories handed to the store as a downloader. Two tests run the real git
// (a local repository stands in for GitHub) to cover the partial, sparse checkout; they skip without git.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const { createPluginStore } = require('../app/plugin-store.cjs');

const roots = [];
const tempDir = (label) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-formats-' + label + '-')); roots.push(d); return d; };
test.after(() => { finished = true; for (const d of roots) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { /* best effort */ } } });
const put = (dir, files) => {
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body, null, 2));
  }
  return dir;
};
const copy = (src, dest) => {
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const from = path.join(src, name), to = path.join(dest, name);
    if (fs.lstatSync(from).isDirectory()) copy(from, to); else fs.copyFileSync(from, to);
  }
};
const downloader = (fixtures) => async (repo, dest) => {
  const src = fixtures[repo.owner + '/' + repo.repo];
  if (!src) throw new Error('no fixture for ' + repo.owner + '/' + repo.repo);
  copy(src, dest);
};
function make(root, extra) {
  const events = { approved: null, activated: [], deactivated: [] };
  const store = createPluginStore({
    root,
    approve: async (info) => { events.approved = info; return true; },
    activate: async (record) => { events.activated.push(record); return extra && extra.activateResult ? extra.activateResult(record) : undefined; },
    deactivate: async (id) => { events.deactivated.push(id); },
    ...(extra && extra.download ? { download: extra.download } : {}),
    ...(extra && extra.resolveTree ? { resolveTree: extra.resolveTree } : {}),
    ...(extra && extra.cloneUrl ? { cloneUrl: extra.cloneUrl } : {}),
  });
  return { store, events };
}
const MONO = 'https://github.com/acme/mono';

test('a Claude Code plugin installs without a package.json and says what it will start', async () => {
  const fx = put(tempDir('fx'), {
    '.claude-plugin/plugin.json': { name: 'review-kit', displayName: 'Review Kit', version: '2.0.1', description: 'Reviews.' },
    'skills/lint/SKILL.md': '---\nname: lint\ndescription: Lint.\n---\nBody',
    'commands/go.md': 'Go.',
    '.mcp.json': { mcpServers: { od: { command: 'od', args: ['mcp', '--daemon-url', 'http://127.0.0.1:7456'] } } },
    'hooks/hooks.json': { hooks: { PreToolUse: [{ hooks: [] }] } },
  });
  const { store, events } = make(tempDir('root'), { download: downloader({ 'acme/mono': fx }) });
  await store.init();
  const res = await store.install(MONO);
  assert.equal(res.ok, true, res.error);
  assert.equal(res.record.kind, 'claude');
  assert.equal(res.record.name, 'Review Kit');
  assert.equal(res.record.version, '2.0.1');
  assert.deepEqual(res.record.capabilities, ['skills', 'mcp-servers']);
  assert.equal(events.approved.runsCode, true);
  assert.deepEqual(events.approved.servers, [{ name: 'od', command: 'od mcp --daemon-url http://127.0.0.1:7456' }]);
  assert.deepEqual(events.approved.counts, { skills: 1, commands: 1, agents: 0, mcp: 1 });
  assert.ok(events.approved.notes.some((n) => /hooks/.test(n)), 'what Zenith cannot do is shown at approval');
  assert.deepEqual(res.record.notes, events.approved.notes);
  assert.equal(events.activated[0].kind, 'claude');
});

test('a plugin of skills only is described as running no code', async () => {
  const fx = put(tempDir('fx'), { 'SKILL.md': '---\nname: slides\ndescription: Makes slides.\n---\nMake slides.' });
  const { store, events } = make(tempDir('root'), { download: downloader({ 'acme/mono': fx }) });
  await store.init();
  const res = await store.install(MONO);
  assert.equal(res.ok, true, res.error);
  assert.equal(res.record.kind, 'skill');
  assert.equal(events.approved.runsCode, false);
  assert.deepEqual(events.approved.servers, []);
});

test('a repository with nothing Zenith can use says which formats it reads', async () => {
  const fx = put(tempDir('fx'), { 'package.json': { name: 'plain', version: '1.0.0' }, 'README.md': 'hi' });
  const { store } = make(tempDir('root'), { download: downloader({ 'acme/mono': fx }) });
  await store.init();
  const res = await store.install(MONO);
  assert.equal(res.ok, false);
  assert.match(res.error, /Not a Zenith plugin/);
  assert.match(res.error, /Claude Code plugin or skill layout/);
  const hooksOnly = put(tempDir('fx2'), { 'hooks/hooks.json': { hooks: { Stop: [{ hooks: [] }] } }, '.claude-plugin/plugin.json': { name: 'h' } });
  const again = await make(tempDir('root2'), { download: downloader({ 'acme/mono': hooksOnly }) }).store.install(MONO);
  assert.equal(again.ok, false);
  assert.match(again.error, /Nothing in this plugin can run in Zenith/);
});

test('a marketplace with several plugins asks which one, then installs only that folder', async () => {
  const fx = put(tempDir('fx'), {
    '.claude-plugin/marketplace.json': { name: 'acme', plugins: [
      { name: 'alpha', source: './plugins/alpha', description: 'First' },
      { name: 'beta', source: './plugins/beta', description: 'Second' },
      { name: 'far', source: { source: 'npm', package: 'x' } },
    ] },
    'plugins/alpha/skills/a/SKILL.md': '---\nname: a\ndescription: A.\n---\nalpha',
    'plugins/beta/skills/b/SKILL.md': '---\nname: b\ndescription: B.\n---\nbeta',
    'plugins/beta/commands/x.md': 'x',
    'big/ignored.bin': 'x'.repeat(2000),
  });
  const root = tempDir('root');
  const { store, events } = make(root, { download: downloader({ 'acme/mono': fx }) });
  await store.init();
  const first = await store.install(MONO);
  assert.equal(first.ok, false);
  assert.match(first.error, /plugin marketplace \(acme\) with 3 plugins/);
  assert.deepEqual(first.choose.map((p) => [p.name, p.ok]), [['alpha', true], ['beta', true], ['far', false]]);
  assert.match(first.choose[2].why, /npm/);
  assert.equal(store.list().length, 0);
  assert.equal(events.approved, null, 'nothing is approved before a choice');
  assert.ok(fs.readdirSync(root).every((n) => !n.startsWith('.staging-')));

  const res = await store.install(MONO, { plugin: 'beta' });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.record.source.plugin, 'beta');
  assert.equal(res.record.source.folder, 'plugins/beta');
  assert.deepEqual(fs.readdirSync(res.record.directory).sort(), ['commands', 'skills']);   // only beta, no marketplace file, no siblings
  assert.notEqual(res.record.id, store.list()[0].id + 'x');
  assert.deepEqual(res.record.capabilities, ['skills']);

  // the other plugin of the same repository installs next to it
  const other = await store.install(MONO, { plugin: 'alpha' });
  assert.equal(other.ok, true, other.error);
  assert.notEqual(other.record.id, res.record.id);
  assert.equal(store.list().length, 2);
  // the same plugin twice is refused
  const dup = await store.install(MONO, { plugin: 'beta' });
  assert.equal(dup.ok, false);
  assert.match(dup.error, /already installed/);
  const bad = await store.install(MONO, { plugin: 'missing' });
  assert.match(bad.error, /no plugin named "missing"/);
  const unsupported = await store.install(MONO, { plugin: 'far' });
  assert.match(unsupported.error, /cannot be installed/);
});

test('a marketplace with one plugin installs it at once, and entries without a plugin.json keep working after a restart', async () => {
  const fx = put(tempDir('fx'), {
    '.claude-plugin/marketplace.json': { name: 'solo', plugins: [{ name: 'only', source: './only', description: 'From the catalogue', commands: './cmds' }] },
    'only/cmds/hello.md': 'Say hello.',
  });
  const root = tempDir('root');
  const { store } = make(root, { download: downloader({ 'acme/mono': fx }) });
  await store.init();
  const res = await store.install(MONO);
  assert.equal(res.ok, true, res.error);
  assert.equal(res.record.name, 'only');
  assert.equal(res.record.description, 'From the catalogue');
  assert.equal(res.record.extra.commands, './cmds');
  // After a restart the folder is inspected again; the entry's fields come from the registry.
  const again = make(root, {});
  await again.store.init();
  const listed = again.store.list()[0];
  assert.equal(listed.status, 'enabled', listed.error);
  assert.deepEqual(listed.capabilities, ['skills']);
  assert.equal(again.events.activated.length, 1);
});

test('a link to a folder of the repository installs that folder', async () => {
  const fx = put(tempDir('fx'), {
    'packages/hallmark/SKILL.md': '---\nname: hallmark\ndescription: Marks.\n---\nBody',
    'packages/hallmark/open-design.json': '{}',
    'packages/other/SKILL.md': '---\nname: other\n---\nBody',
  });
  const { store } = make(tempDir('root'), {
    download: downloader({ 'acme/mono': fx }),
    resolveTree: async (repo) => ({ ref: 'main', subdir: repo.ref.split('/').slice(1).join('/') }),
  });
  await store.init();
  const res = await store.install(MONO + '/tree/main/packages/hallmark');
  assert.equal(res.ok, true, res.error);
  assert.equal(res.record.kind, 'skill');
  assert.equal(res.record.source.folder, 'packages/hallmark');
  assert.deepEqual(fs.readdirSync(res.record.directory).sort(), ['SKILL.md', 'open-design.json']);
  const missing = await store.install(MONO + '/tree/main/packages/nope');
  assert.equal(missing.ok, false);
  assert.match(missing.error, /does not exist/);
  const escape = await make(tempDir('r3'), { download: downloader({ 'acme/mono': fx }), resolveTree: async () => ({ ref: 'main', subdir: 'a/../../x' }) }).store.install(MONO + '/tree/main/x');
  assert.match(escape.error, /safe path/);
});

test('only the files a package lists are kept, so a large repository installs lean', async () => {
  const fx = put(tempDir('fx'), {
    'package.json': { name: 'lean', version: '1.0.0', main: 'index.js', files: ['index.js', 'lib'], dsh: { bundle: { patch: './patch.yml' } } },
    'index.js': 'module.exports = () => {};', 'lib/a.js': '1', 'patch.yml': '- insert:\n    - id: x\n      name: lean\n', 'README.md': 'r', 'LICENSE': 'MIT',
    'docs/huge.md': 'x'.repeat(5000), 'vendor/blob.bin': 'x'.repeat(5000), 'test/t.js': '1',
  });
  const { store } = make(tempDir('root'), { download: downloader({ 'acme/mono': fx }) });
  await store.init();
  const res = await store.install(MONO);
  assert.equal(res.ok, true, res.error);
  assert.deepEqual(fs.readdirSync(res.record.directory).sort(), ['LICENSE', 'README.md', 'index.js', 'lib', 'package.json', 'patch.yml']);
  assert.equal(res.record.kind, 'dsh');
});

test('a plugin whose MCP server did not start stays installed and shows why', async () => {
  const fx = put(tempDir('fx'), { '.claude-plugin/plugin.json': { name: 'half' }, 'skills/s/SKILL.md': '---\nname: s\n---\nBody', '.mcp.json': { mcpServers: { x: { command: 'nope' } } } });
  const { store } = make(tempDir('root'), {
    download: downloader({ 'acme/mono': fx }),
    activateResult: () => ({ warning: 'The MCP server "x" did not start: not found' }),
  });
  await store.init();
  const res = await store.install(MONO);
  assert.equal(res.ok, true, res.error);
  assert.equal(res.record.status, 'enabled');
  assert.match(res.record.error, /did not start: not found/);
  assert.match(store.list()[0].error, /did not start/);
  // A clean start clears it again.
  const off = await store.toggle(res.record.id, false);
  assert.equal(off.ok, true);
  const on = await store.toggle(res.record.id, true);
  assert.equal(on.ok, true);
  assert.match(on.record.error, /did not start/, 'the same warning comes back while the cause is still there');
});

/* ---------- the real git: a partial, sparse checkout ---------- */
let gitOk = true;
try { execFileSync('git', ['--version'], { stdio: 'ignore' }); } catch (e) { gitOk = false; }

// A repository on disk, served to the store as if it were on GitHub. A filter-capable remote is what GitHub is.
// The repositories of these tests are made with git that knows nothing of the machine it runs on: no system or global configuration (signing, hooks, a file-system monitor,
// credential helpers, maintenance that starts in the background after a commit and holds the folder), and no prompt. What a developer's own settings did to the first git test
// could differ from run to run, which is the one cause of a lost file that nothing else ruled out.
let emptyGitConfig = null;
function gitRepo(files, branch) {
  const dir = put(tempDir('git'), files);
  if (!emptyGitConfig) { emptyGitConfig = path.join(tempDir('gitcfg'), 'config'); fs.writeFileSync(emptyGitConfig, ''); }
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: emptyGitConfig, GIT_TERMINAL_PROMPT: '0' };
  const quiet = ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'commit.gpgsign=false', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=' + path.join(dir, '.no-hooks')];
  const git = (...args) => execFileSync('git', [...quiet, ...args], { cwd: dir, env, stdio: 'pipe' });
  git('init', '-q', '-b', branch || 'main');
  git('config', 'uploadpack.allowFilter', 'true');
  git('config', 'uploadpack.allowAnySHA1InWant', 'true');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  return { dir, git, url: pathToFileURL(dir).href };
}

test('git: a marketplace plugin is fetched alone, without the rest of the repository', { skip: !gitOk }, async () => {
  const repo = gitRepo({
    '.claude-plugin/marketplace.json': { name: 'm', plugins: [{ name: 'p1', source: './plugins/p1' }, { name: 'p2', source: './plugins/p2' }] },
    'plugins/p1/.claude-plugin/plugin.json': { name: 'p1', version: '1.0.0' },
    'plugins/p1/skills/s/SKILL.md': '---\nname: s\ndescription: S.\n---\nBody',
    'plugins/p2/skills/t/SKILL.md': '---\nname: t\n---\nOther',
    'apps/daemon/huge.js': 'x'.repeat(100000),
    'package.json': { name: 'monorepo', version: '9.9.9', private: true },
  });
  const { store } = make(tempDir('root'), { cloneUrl: () => repo.url });
  await store.init();
  const choose = await store.install(MONO);
  assert.equal(choose.ok, false);
  assert.equal(choose.choose.length, 2);
  const res = await store.install(MONO, { plugin: 'p1' });
  assert.equal(res.ok, true, res.error);
  assert.match(res.record.commit, /^[0-9a-f]{40}$/);
  assert.deepEqual(fs.readdirSync(res.record.directory).sort(), ['.claude-plugin', 'skills']);
  assert.equal(fs.existsSync(path.join(res.record.directory, '.git')), false);
});

test('git: a folder link whose branch name contains a slash, and a package narrowed to its files', { skip: !gitOk }, async () => {
  const repo = gitRepo({
    'tools/kit/package.json': { name: 'kit', version: '1.0.0', main: 'index.js', files: ['index.js'], zenith: { main: 'index.js' } },
    'tools/kit/index.js': 'module.exports = () => {};',
    'tools/kit/test/slow.test.js': 'x'.repeat(5000),
    'tools/kit/docs/guide.md': 'x'.repeat(5000),
    'other/file.txt': 'x',
  }, 'feature/x');
  const { store } = make(tempDir('root'), { cloneUrl: () => repo.url });
  await store.init();
  const res = await store.install(MONO + '/tree/feature/x/tools/kit');
  assert.equal(res.ok, true, res.error);
  assert.equal(res.record.source.folder, 'tools/kit');
  assert.deepEqual(fs.readdirSync(res.record.directory).sort(), ['index.js', 'package.json']);
});

test('git: a marketplace plugin that lists its skills (a repository of skills) fetches only those folders', { skip: !gitOk }, async () => {
  const repo = gitRepo({
    '.claude-plugin/marketplace.json': { name: 'skills-repo', plugins: [
      { name: 'pair', source: './', strict: false, skills: ['./skills/a', './skills/c'] },
      { name: 'one', source: './', strict: false, skills: ['./skills/b'] },
    ] },
    'skills/a/SKILL.md': '---\nname: a\ndescription: A.\n---\nA',
    'skills/a/references/long.md': 'x'.repeat(3000),
    'skills/b/SKILL.md': '---\nname: b\ndescription: B.\n---\nB',
    'skills/c/SKILL.md': '---\nname: c\ndescription: C.\n---\nC',
    'skills/d/SKILL.md': '---\nname: d\ndescription: D.\n---\nD',
    'docs/big.md': 'x'.repeat(50000),
  });
  const root = tempDir('root');
  const { store } = make(root, { cloneUrl: () => repo.url });
  await store.init();
  const res = await store.install(MONO, { plugin: 'pair' });
  assert.equal(res.ok, true, res.error);
  assert.deepEqual(fs.readdirSync(res.record.directory).sort(), ['.claude-plugin', 'skills']);
  assert.deepEqual(fs.readdirSync(path.join(res.record.directory, 'skills')).sort(), ['a', 'c']);
  assert.deepEqual(res.record.capabilities, ['skills']);
  // after a restart the same two skills are read again, not the whole folder
  const again = make(root, {});
  await again.store.init();
  assert.equal(again.store.list()[0].status, 'enabled');
  assert.deepEqual(again.events.activated.map((r) => r.id), [res.record.id]);
});

test('a repository that is a Zenith plugin and also has a marketplace file installs as the plugin', async () => {
  const fx = put(tempDir('fx'), {
    'package.json': { name: 'both', version: '1.0.0', main: 'index.js', zenith: { main: 'index.js' } },
    'index.js': 'module.exports = () => {};',
    '.claude-plugin/marketplace.json': { name: 'm', plugins: [{ name: 'a', source: './a' }, { name: 'b', source: './b' }] },
  });
  const { store } = make(tempDir('root'), { download: downloader({ 'acme/mono': fx }) });
  await store.init();
  const res = await store.install(MONO);
  assert.equal(res.ok, true, res.error);
  assert.equal(res.record.kind, 'zenith');
  assert.equal(res.record.name, 'both');
});
