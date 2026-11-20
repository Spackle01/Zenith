'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// Tests for app/plugin-store.cjs. No network, no git remote and no real npm installs: install tests
// use the injected downloader and hand-written fixture repositories in temporary folders.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createPluginStore, parseRepository, removeTree } = require('../app/plugin-store.cjs');

const tmpRoots = [];
const tempDir = (label) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-plugins-' + (label || 'test') + '-'));
  tmpRoots.push(d);
  return d;
};
test.after(() => { for (const d of tmpRoots) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* best effort */ } } });

const write = (dir, rel, text) => {
  const p = path.join(dir, ...rel.split('/'));
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};
const pkg = (extra) => JSON.stringify({
  name: 'seahorse-helper', version: '1.2.3', description: 'Helps with seahorses.', main: 'index.js',
  zenith: { main: 'index.js', skills: 'skills/seahorses.md' }, ...(extra || {}),
}, null, 2);

// A downloader that copies a local fixture directory into the destination, like a git checkout would.
// It preserves junctions so the escaping-link check is exercised instead of being flattened by cpSync.
function downloaderFor(fixtures, calls) {
  return async (repo, dest) => {
    if (calls) calls.push(repo);
    const src = fixtures[repo.owner + '/' + repo.repo];
    if (!src) throw new Error('fixture not found for ' + repo.owner + '/' + repo.repo);
    copyPreservingLinks(src, dest);
  };
}
function copyPreservingLinks(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const from = path.join(src, name), to = path.join(dest, name);
    const st = fs.lstatSync(from);
    if (st.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(from), to, 'junction');
    else if (st.isDirectory()) copyPreservingLinks(from, to);
    else fs.copyFileSync(from, to);
  }
}
function fixture(label, manifest) {
  const dir = tempDir(label);
  write(dir, 'package.json', manifest);
  write(dir, 'index.js', 'module.exports = () => {};\n');
  write(dir, 'skills/seahorses.md', '# Seahorses\n');
  return dir;
}
function makeStore(root, extra) {
  const events = { progress: [], changed: 0, activated: [], deactivated: [] };
  const store = createPluginStore({
    root,
    approve: async (info) => { events.approved = info; return true; },
    changed: () => { events.changed++; },
    progress: (p) => { events.progress.push(p.message); },
    activate: async (record) => { events.activated.push(record); },
    deactivate: async (id) => { events.deactivated.push(id); },
    ...(extra && extra.download ? { download: extra.download } : {}),
    ...(extra && extra.fetchMcp ? { fetchMcp: extra.fetchMcp } : {}),
  });
  return { store, events };
}

const URL = 'https://github.com/alice/seahorse-helper';

/* ---------- URL parsing ---------- */
test('parseRepository accepts plain and .git GitHub HTTPS URLs', () => {
  assert.deepEqual(parseRepository('https://github.com/alice/seahorse-helper').url, 'https://github.com/alice/seahorse-helper');
  const p = parseRepository('https://github.com/alice/seahorse-helper.git');
  assert.equal(p.owner, 'alice');
  assert.equal(p.repo, 'seahorse-helper');
  assert.equal(p.ref, null);
});
test('parseRepository keeps a safe branch or tag reference', () => {
  assert.equal(parseRepository('https://github.com/alice/seahorse-helper/tree/v1.2.3').ref, 'v1.2.3');
  assert.equal(parseRepository('https://github.com/alice/seahorse-helper/tree/feature/nested').ref, 'feature/nested');
  assert.equal(parseRepository('https://github.com/alice/seahorse-helper/tree/main/').ref, 'main');
});
test('parseRepository rejects unsafe or non-GitHub inputs', () => {
  const bad = [
    '', 'not a url', 'ftp://github.com/a/b', 'http://github.com/a/b', 'https://user:pass@github.com/a/b',
    'https://token@github.com/a/b', 'https://github.com/a/b?ref=main', 'https://github.com/a/b#readme',
    'https://github.com/a/b/tree/-x', 'https://github.com/a/b/tree/..%2Fx', 'https://gitlab.com/a/b',
    'https://github.com.evil.test/a/b', 'https://github.com/a', 'https://github.com/a/b/c',
    'file:///C:/repo', 'C:\\repo', '../../etc', '--upload-pack=calc', 'https://github.com/-a/b',
    'https://github.com/a/-b', 'https://github.com/a/b/extra', 'https://github.com/a/b\\c', 'https://github.com:443/a/b',
  ];
  for (const u of bad) assert.throws(() => parseRepository(u), /Invalid repository URL/, JSON.stringify(u));
});

/* ---------- install ---------- */
test('install stages, validates, approves before activation and records metadata', async () => {
  const root = tempDir('root');
  const fixtureDir = fixture('good', pkg());
  const { store, events } = makeStore(root, { download: downloaderFor({ 'alice/seahorse-helper': fixtureDir }) });
  assert.deepEqual(await store.init(), { ok: true });
  const res = await store.install(URL);
  assert.equal(res.ok, true, res.error);
  assert.equal(res.record.id, 'alice-seahorse-helper-' + require('node:crypto').createHash('sha256').update('alice/seahorse-helper').digest('hex').slice(0, 8));
  assert.equal(res.record.version, '1.2.3');
  assert.deepEqual(res.record.capabilities, ['code', 'skills']);
  assert.equal(res.record.enabled, true);
  assert.equal(res.record.status, 'enabled');
  assert.equal(res.record.directory, path.join(root, res.record.id));
  assert.ok(fs.existsSync(path.join(res.record.directory, 'package.json')));
  assert.ok(fs.readdirSync(root).every((n) => !n.startsWith('.staging-')), 'staging directory is cleaned up');
  assert.equal(events.activated.length, 1);
  assert.equal(events.activated[0].id, res.record.id);
  assert.equal(events.approved.capabilities.join(','), 'code,skills');
  assert.match(events.approved.warning, /full local access|local access/);
  assert.equal(events.changed, 1);
  assert.equal(store.list().length, 1);
  assert.equal(store.enabled().length, 1);
});
test('install reports duplicate plugins without touching the first copy', async () => {
  const root = tempDir('root');
  const { store } = makeStore(root, { download: downloaderFor({ 'alice/seahorse-helper': fixture('good', pkg()) }) });
  await store.init();
  const first = await store.install(URL);
  assert.equal(first.ok, true);
  const again = await store.install(URL + '.git');
  assert.equal(again.ok, false);
  assert.match(again.error, /already installed/);
  assert.equal(store.list().length, 1);
});
test('install cancellation leaves nothing on disk', async () => {
  const root = tempDir('root');
  let changedCalls = 0;
  const store = createPluginStore({
    root, download: downloaderFor({ 'alice/seahorse-helper': fixture('good', pkg()) }),
    approve: async () => false,
    changed: () => { changedCalls++; },
  });
  await store.init();
  const cancelled = await store.install(URL);
  assert.equal(cancelled.ok, false);
  assert.match(cancelled.error, /cancelled/i);
  assert.deepEqual(fs.readdirSync(root).filter((n) => !n.startsWith('.staging-')), []);
  assert.equal(changedCalls, 0);
});
test('install rejects unrelated repositories and corrupt manifests', async () => {
  const root = tempDir('root');
  const cases = {
    'u/plain': JSON.stringify({ name: 'plain', version: '1.0.0' }),
    'u/badjson': '{ name: ',
    'u/noname': JSON.stringify({ version: '1.0.0', zenith: { main: 'index.js' } }),
    'u/badver': JSON.stringify({ name: 'x', version: 'latest', zenith: { main: 'index.js' } }),
    'u/escape': JSON.stringify({ name: 'x', version: '1.0.0', zenith: { main: '../outside.js' } }),
    'u/missing': JSON.stringify({ name: 'x', version: '1.0.0', zenith: { main: 'nope.js' } }),
    'u/gitdep': JSON.stringify({ name: 'x', version: '1.0.0', zenith: { main: 'index.js' }, dependencies: { evil: 'git+https://evil.test/x.git' } }),
    'u/empty': JSON.stringify({ name: 'x', version: '1.0.0', zenith: {} }),
  };
  const fixtures = {};
  for (const [name, text] of Object.entries(cases)) {
    const dir = tempDir(name.replace('/', '-'));
    fs.writeFileSync(path.join(dir, 'package.json'), text);
    fs.writeFileSync(path.join(dir, 'index.js'), 'module.exports = () => {};\n');
    fixtures[name] = dir;
  }
  const npmrc = tempDir('npmrc');
  fs.writeFileSync(path.join(npmrc, 'package.json'), pkg());
  fs.writeFileSync(path.join(npmrc, 'index.js'), 'module.exports = () => {};\n');
  fs.mkdirSync(path.join(npmrc, 'skills'), { recursive: true });
  fs.writeFileSync(path.join(npmrc, 'skills', 'seahorses.md'), '# S\n');
  fs.writeFileSync(path.join(npmrc, '.npmrc'), 'registry=https://evil.test/');
  fixtures['u/npmrc'] = npmrc;
  const { store } = makeStore(root, { download: downloaderFor(fixtures) });
  await store.init();
  for (const name of Object.keys(cases)) {
    const res = await store.install('https://github.com/' + name);
    assert.equal(res.ok, false, name + ' should be rejected');
    assert.match(res.error, /not a Zenith plugin|JSON|name|version|missing|outside|safe relative|dependency|npmrc|declares/i, name + ': ' + res.error);
  }
  const npmrcRes = await store.install('https://github.com/u/npmrc');
  assert.equal(npmrcRes.ok, false);
  assert.match(npmrcRes.error, /npmrc/);
  assert.equal(store.list().length, 0);
  assert.deepEqual(fs.readdirSync(root).filter((n) => n.startsWith('u-')), []);
});
test('install refuses symlinks and junctions that escape the plugin folder', async (t) => {
  const root = tempDir('root');
  const outside = tempDir('outside');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret');
  const dir = fixture('symlink', pkg());
  try {
    fs.symlinkSync(outside, path.join(dir, 'linked'), 'junction');
  } catch (e) {
    t.skip('symlinks are not available on this machine: ' + e.message);
    return;
  }
  const { store } = makeStore(root, { download: downloaderFor({ 'alice/seahorse-helper': dir }) });
  await store.init();
  const res = await store.install(URL);
  assert.equal(res.ok, false);
  assert.match(res.error, /symlink|junction/i);
  assert.deepEqual(fs.readdirSync(root).filter((n) => !n.startsWith('.staging-')), []);
});
test('semantic versions with prerelease and build metadata are accepted', async () => {
  const root = tempDir('root');
  const { store } = makeStore(root, { download: downloaderFor({ 'alice/seahorse-helper': fixture('semver', pkg({ version: '1.2.3-beta.1+build.42' })) }) });
  await store.init();
  const res = await store.install(URL);
  assert.equal(res.ok, true, res.error);
  assert.equal(res.record.version, '1.2.3-beta.1+build.42');
});
test('an inline renderer script is accepted like the runtime accepts it', async () => {
  const root = tempDir('root');
  const inline = { renderer: '(api) => { api.root.textContent = "hi"; return () => {}; }' };
  const { store } = makeStore(root, { download: downloaderFor({ 'alice/seahorse-helper': fixture('inline-ui', pkg({ zenith: inline })) }) });
  await store.init();
  const res = await store.install(URL);
  assert.equal(res.ok, true, res.error);
  assert.ok(res.record.capabilities.includes('renderer'), res.record.capabilities.join(','));
});
test('a renderer that looks like a file path must still exist', async () => {
  const root = tempDir('root');
  const dir = fixture('missing-ui', pkg({ zenith: { renderer: 'ui.js' } }));
  const { store } = makeStore(root, { download: downloaderFor({ 'alice/seahorse-helper': dir }) });
  await store.init();
  const res = await store.install(URL);
  assert.equal(res.ok, false);
  assert.match(res.error, /missing file/);
});
test('a repository shipping node_modules is rejected rather than half-validated', async () => {
  const root = tempDir('root');
  const dir = fixture('prebundled', pkg());
  fs.mkdirSync(path.join(dir, 'node_modules', 'dep'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', 'dep', 'index.js'), 'module.exports = 1;\n');
  const { store } = makeStore(root, { download: downloaderFor({ 'alice/seahorse-helper': dir }) });
  await store.init();
  const res = await store.install(URL);
  assert.equal(res.ok, false);
  assert.match(res.error, /node_modules/);
  assert.equal(store.list().length, 0);
});
test('install reports a visible error when activation throws, and toggle can recover', async () => {
  const root = tempDir('root');
  let failNext = true;
  const store = createPluginStore({
    root, download: downloaderFor({ 'alice/seahorse-helper': fixture('good', pkg()) }),
    approve: async () => true,
    activate: async () => { if (failNext) { failNext = false; throw new Error('compiled entry not found'); } },
    deactivate: async () => {},
  });
  await store.init();
  const res = await store.install(URL);
  assert.equal(res.ok, false);
  assert.match(res.error, /compiled entry not found/);
  assert.equal(store.list()[0].status, 'error');
  assert.equal(store.list()[0].enabled, true);
  assert.match(store.list()[0].error, /compiled entry not found/);
  const on = await store.toggle(store.list()[0].id, true);
  assert.equal(on.ok, true, on.error);
  assert.equal(store.list()[0].status, 'enabled');
  // A failed activation is still removable, even if the runtime never registered the plugin.
  const id = store.list()[0].id;
  const removed = await store.remove(id);
  assert.equal(removed.ok, true, removed.error);
  assert.deepEqual(store.list(), []);
});
test('a restart reactivates enabled plugins and reports a start failure in the list', async () => {
  const root = tempDir('root');
  const download = downloaderFor({ 'alice/seahorse-helper': fixture('good', pkg()) });
  const first = makeStore(root, { download });
  await first.store.init();
  const { record } = await first.store.install(URL);
  const failing = createPluginStore({ root, activate: async () => { throw new Error('compiled entry missing'); } });
  await failing.init();
  assert.equal(failing.list()[0].status, 'error');
  assert.match(failing.list()[0].error, /compiled entry missing/);
  assert.equal(failing.list()[0].id, record.id);
});

/* ---------- enable, disable, remove, restart ---------- */
test('toggle disables after deactivation and enables again', async () => {
  const root = tempDir('root');
  const { store, events } = makeStore(root, { download: downloaderFor({ 'alice/seahorse-helper': fixture('good', pkg()) }) });
  await store.init();
  const { record } = await store.install(URL);
  const off = await store.toggle(record.id, false);
  assert.equal(off.ok, true);
  assert.deepEqual(events.deactivated, [record.id]);
  assert.equal(store.list()[0].status, 'disabled');
  assert.equal(store.enabled().length, 0);
  const on = await store.toggle(record.id, true);
  assert.equal(on.ok, true);
  assert.equal(store.list()[0].status, 'enabled');
  assert.equal(store.enabled().length, 1);
  assert.equal((await store.toggle('missing', true)).ok, false);
});
test('a plugin whose directory vanished shows an error and cannot be enabled', async () => {
  const root = tempDir('root');
  const { store } = makeStore(root, { download: downloaderFor({ 'alice/seahorse-helper': fixture('good', pkg()) }) });
  await store.init();
  const { record } = await store.install(URL);
  await store.toggle(record.id, false);
  fs.rmSync(record.directory, { recursive: true, force: true });
  const on = await store.toggle(record.id, true);
  assert.equal(on.ok, false);
  assert.equal(store.list()[0].status, 'error');
});
test('remove deactivates first, deletes only its own folder and keeps the registry valid', async () => {
  const root = tempDir('root');
  const sourceRepo = fixture('source', pkg());
  const { store, events } = makeStore(root, { download: downloaderFor({ 'alice/seahorse-helper': sourceRepo }) });
  await store.init();
  const { record } = await store.install(URL);
  const res = await store.remove(record.id);
  assert.equal(res.ok, true, res.error);
  assert.deepEqual(events.deactivated, [record.id]);
  assert.equal(fs.existsSync(record.directory), false);
  assert.ok(fs.existsSync(path.join(sourceRepo, 'package.json')), 'the source repository is untouched');
  assert.equal(store.list().length, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'registry.json'), 'utf8')).plugins, []);
  assert.equal((await store.remove(record.id)).ok, false);
});
test('install, disable and removal survive a restart; enabled plugins are listed again', async () => {
  const root = tempDir('root');
  const download = downloaderFor({ 'alice/seahorse-helper': fixture('good', pkg()) });
  const first = makeStore(root, { download });
  await first.store.init();
  const { record } = await first.store.install(URL);
  await first.store.toggle(record.id, false);

  const second = makeStore(root, { download });
  assert.deepEqual(await second.store.init(), { ok: true });
  assert.equal(second.store.list().length, 1);
  assert.equal(second.store.list()[0].id, record.id);
  assert.equal(second.store.list()[0].status, 'disabled');
  assert.equal(second.store.enabled().length, 0);

  // A missing folder at startup is visible as an error, not silently dropped or enabled.
  fs.rmSync(record.directory, { recursive: true, force: true });
  const third = makeStore(root, { download });
  await third.store.init();
  assert.equal(third.store.list()[0].status, 'error');
  assert.match(third.store.list()[0].error, /missing/);
  assert.equal(third.store.enabled().length, 0);
});
test('a corrupt registry is reported and parked, not crashing startup', async () => {
  const root = tempDir('root');
  fs.writeFileSync(path.join(root, 'registry.json'), '{ not json');
  const { store } = makeStore(root);
  const res = await store.init();
  assert.equal(res.ok, false);
  assert.match(res.error, /registry/);
  assert.deepEqual(store.list(), []);
});
test('registry paths are not trusted for removal', async () => {
  const root = tempDir('root');
  const outside = tempDir('outside');
  fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep');
  fs.mkdirSync(path.join(root, 'alice-seahorse-helper-00000000'), { recursive: true });
  write(path.join(root, 'alice-seahorse-helper-00000000'), 'package.json', pkg());
  write(path.join(root, 'alice-seahorse-helper-00000000'), 'index.js', '');
  write(path.join(root, 'alice-seahorse-helper-00000000'), 'skills/seahorses.md', '');
  fs.writeFileSync(path.join(root, 'registry.json'), JSON.stringify({ version: 1, plugins: [{
    id: 'alice-seahorse-helper-00000000', name: 'x', version: '1.0.0', repository: URL, directory: outside, enabled: false, status: 'disabled', capabilities: [], manifest: {},
  }] }));
  const { store } = makeStore(root);
  await store.init();
  const res = await store.remove('alice-seahorse-helper-00000000');
  assert.equal(res.ok, true, res.error);
  assert.equal(fs.existsSync(path.join(outside, 'keep.txt')), true, 'outside directory untouched');
  assert.equal(fs.existsSync(path.join(root, 'alice-seahorse-helper-00000000')), false);
});
test('dsh manifests may declare only a bundle patch, and registry manifests are refreshed from disk', async () => {
  const root = tempDir('root');
  const dir = tempDir('dsh');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'dsh-thing', version: '1.0.0', dsh: { bundle: { patch: 'cordis.yml' } } }));
  fs.writeFileSync(path.join(dir, 'cordis.yml'), 'insert:\n  - id: thing\n');
  const { store } = makeStore(root, { download: downloaderFor({ 'alice/seahorse-helper': dir }) });
  await store.init();
  const res = await store.install(URL);
  assert.equal(res.ok, true, res.error);
  assert.deepEqual(res.record.capabilities, ['code']);
  // Change the version on disk; a restart must report the disk manifest, not the stale registry copy.
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'dsh-thing', version: '2.0.0', dsh: { bundle: { patch: 'cordis.yml' } } }));
  fs.copyFileSync(path.join(dir, 'package.json'), path.join(res.record.directory, 'package.json'));
  const again = makeStore(root);
  await again.store.init();
  assert.equal(again.store.list()[0].version, '2.0.0');
  assert.equal(again.store.list()[0].manifest.version, '2.0.0');
});
test('startup preserves pre-existing staging folders', async () => {
  const root = tempDir('root');
  const pending = path.join(root, '.staging-preexisting');
  fs.mkdirSync(pending);
  fs.writeFileSync(path.join(pending, 'keep.txt'), 'unfinished installation');
  const old = new Date(Date.now() - 86400000);
  fs.utimesSync(pending, old, old);
  const { store } = makeStore(root);
  assert.deepEqual(await store.init(), { ok: true });
  assert.equal(fs.readFileSync(path.join(pending, 'keep.txt'), 'utf8'), 'unfinished installation');
});
test('serial lock: concurrent installs do not both claim the same plugin', async () => {
  const root = tempDir('root');
  const { store } = makeStore(root, { download: downloaderFor({ 'alice/seahorse-helper': fixture('good', pkg()) }) });
  await store.init();
  const results = await Promise.all([store.install(URL), store.install(URL)]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal(store.list().length, 1);
});

/* ---------- deletion (Windows .git / read-only files) ---------- */
test('removeTree finishes the job when the recursive remove is denied', () => {
  // Electron on Windows can return EPERM for a freshly cloned .git directory. The fallback must
  // delete the tree bottom-up instead of leaving the install half-broken.
  const dir = tempDir('denied');
  write(dir, '.git/objects/pack/thing.pack', 'pack');
  write(dir, '.git/HEAD', 'ref: refs/heads/main');
  write(dir, 'package.json', '{}');
  const real = fs.rmSync;
  fs.rmSync = () => { const e = new Error('EPERM: operation not permitted'); e.code = 'EPERM'; throw e; };
  try { removeTree(dir); } finally { fs.rmSync = real; }
  assert.equal(fs.existsSync(dir), false);
});
test('removeTree also deletes read-only files', () => {
  const dir = tempDir('readonly');
  write(dir, 'pack/file.pack', 'x');
  const file = path.join(dir, 'pack', 'file.pack');
  fs.chmodSync(file, 0o444);
  fs.chmodSync(path.join(dir, 'pack'), 0o555);
  removeTree(dir);
  assert.equal(fs.existsSync(dir), false);
});
test('removeTree never follows a link out of the tree', (t) => {
  const dir = tempDir('links');
  const outside = tempDir('outside-link');
  fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep');
  write(dir, 'inner/file.txt', 'x');
  try { fs.symlinkSync(outside, path.join(dir, 'escape'), process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (e) { t.skip('links are not available on this machine: ' + e.message); return; }
  removeTree(dir);
  assert.equal(fs.existsSync(dir), false);
  assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'keep');
});

test('manifest paths with a leading ./ are accepted', async () => {
  const root = tempDir('root');
  const dir = fixture('dot-paths', pkg({ zenith: { main: './index.js', skills: './skills', renderer: './ui.js' } }));
  write(dir, 'ui.js', '(api) => {}');
  const { store } = makeStore(root, { download: downloaderFor({ 'alice/seahorse-helper': dir }) });
  await store.init();
  const res = await store.install(URL);
  assert.equal(res.ok, true, res.error);
  assert.equal(fs.existsSync(path.join(res.record.directory, 'index.js')), true);
});

test('a repository with an MCP registry manifest installs as an MCP server', async () => {
  const root = tempDir('root');
  const fetchMcp = async () => ({
    title: 'REA', version: '6.8.0', description: 'Reverse engineer anything.',
    packages: [{ registryType: 'npm', identifier: 'rea-agents', version: '6.8.0', transport: { type: 'stdio' }, packageArguments: [{ type: 'positional', value: 'mcp' }] }],
  });
  const { store, events } = makeStore(root, { fetchMcp });
  await store.init();
  const res = await store.install('https://github.com/morluto/rea');
  assert.equal(res.ok, true, res.error);
  assert.deepEqual(res.record.capabilities, ['mcp']);
  assert.equal(res.record.mcp.package, 'rea-agents');
  assert.equal(res.record.mcp.version, '6.8.0');
  assert.deepEqual(res.record.mcp.args, ['mcp']);
  assert.equal(res.record.directory, null);
  assert.equal(events.activated.length, 1);
  assert.equal(events.approved.mcp.package, 'rea-agents');
  assert.equal(store.list()[0].status, 'enabled');
  // A restart verifies the MCP record without any files on disk.
  const second = makeStore(root, { fetchMcp });
  assert.deepEqual(await second.store.init(), { ok: true });
  assert.equal(second.store.list()[0].status, 'enabled');
  assert.equal(second.events.activated.length, 1);
  const rm = await second.store.remove(res.record.id);
  assert.equal(rm.ok, true, rm.error);
  assert.deepEqual(second.store.list(), []);
  assert.deepEqual(fs.readdirSync(root).filter((n) => !n.startsWith('.staging-')), ['registry.json']);
});

test('the agent can read, write and reload an installed plugin', async () => {
  const root = tempDir('root');
  const dir = fixture('editable', pkg());
  write(dir, 'skills/extra.md', '---\nid: extra\ntitle: Extra\nuse: old\n---\nOLD');
  const { store, events } = makeStore(root, { download: downloaderFor({ 'alice/seahorse-helper': dir }) });
  await store.init();
  const { record } = await store.install(URL);
  const read = store.readFile(record.id, 'package.json');
  assert.equal(read.ok, true, read.error);
  assert.match(read.content, /seahorse-helper/);
  assert.equal(store.readFile(record.id, '../outside.txt').ok, false);
  const written = store.writeFile(record.id, 'skills/extra.md', '---\nid: extra\ntitle: Extra\nuse: new\n---\nNEW');
  assert.equal(written.ok, true, written.error);
  assert.match(store.readFile(record.id, 'skills/extra.md').content, /NEW/);
  const before = events.activated.length;
  const reloaded = await store.reload(record.id);
  assert.equal(reloaded.ok, true, reloaded.error);
  assert.equal(events.activated.length, before + 1);
  assert.equal(events.deactivated.length >= 1, true);
  assert.deepEqual(store.catalog().map((p) => p.id), [record.id]);
});
test('an npm MCP server connects without a repository and survives a restart', async () => {
  const root = tempDir('root');
  const seen = [];
  const { store, events } = makeStore(root, {
    fetchMcp: async () => { throw new Error('not used'); },
    activate: async (record) => { seen.push(record); },
  });
  // makeStore owns activate; connectMcp records go through the same event list.
  await store.init();
  const res = await store.connectMcp({ package: 'rea-agents', version: '6.8.0', args: ['mcp'], title: 'REA' });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.record.capabilities.includes('mcp'), true);
  assert.equal(res.record.mcp.package, 'rea-agents');
  assert.deepEqual(res.record.mcp.args, ['mcp']);
  assert.equal(res.record.repository, '');
  const second = makeStore(root, {});
  await second.store.init();
  const listed = second.store.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].mcp.package, 'rea-agents');
  assert.equal(listed[0].status, 'enabled');
  const rm = await second.store.remove(listed[0].id);
  assert.equal(rm.ok, true, rm.error);
});
test('an MCP server that is already on this computer connects by its command, in its own folder, with its keys', async () => {
  const root = tempDir('root');
  const server = tempDir('my-mcp');                       // a folder anywhere on the disk, outside the store
  const { store, events } = makeStore(root, {});
  await store.init();
  const res = await store.connectMcp({ command: 'node', args: [path.join(server, 'index.js'), '--stdio'], env: { API_KEY: 'secret-1' }, cwd: server, title: 'My MCP' });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.record.name, 'My MCP');
  assert.equal(res.record.mcp.command, 'node');
  assert.deepEqual(res.record.mcp.args, [path.join(server, 'index.js'), '--stdio']);
  assert.equal(res.record.mcp.cwd, server);
  assert.deepEqual(res.record.mcp.env, { API_KEY: 'secret-1' });
  assert.equal(events.activated.length, 1);
  // The user is told exactly what runs, where, and which variables it gets, never their values.
  const text = require('../app/plugin-approval.cjs').describe(events.approved);
  assert.match(text.detail, /MCP server: runs node .*index\.js --stdio/);
  assert.match(text.detail, /In the folder: /);
  assert.match(text.detail, /Given the environment variables: API_KEY/);
  assert.doesNotMatch(text.detail, /secret-1/);
  assert.match(text.detail, /runs this program on this computer/);
  // It survives a restart, and the same server is not connected twice.
  const again = await store.connectMcp({ command: 'node', args: [path.join(server, 'index.js'), '--stdio'], cwd: server, title: 'My MCP' });
  assert.equal(again.ok, false);
  assert.match(again.error, /already connected/);
  const second = makeStore(root, {});
  await second.store.init();
  assert.equal(second.store.list()[0].mcp.command, 'node');
});
test('the folder of a local MCP server is still its folder after a restart', async () => {
  const root = tempDir('root');
  const server = tempDir('cwd-mcp');
  const first = makeStore(root, {});
  await first.store.init();
  assert.equal((await first.store.connectMcp({ command: 'node', args: ['x.js'], cwd: server, title: 'In a folder' })).ok, true);
  const second = makeStore(root, {});
  await second.store.init();
  assert.equal(second.store.list()[0].mcp.cwd, server);
});
test('a remote MCP server connects by its address and headers: the user sees the address and the header names, never the values', async () => {
  const root = tempDir('root');
  const { store, events } = makeStore(root, {});
  await store.init();
  const res = await store.connectMcp({ endpoint: 'https://mcp.example.com/v1/mcp#frag', headers: { Authorization: 'Bearer secret-token' }, title: 'Example Docs' });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.record.name, 'Example Docs');
  assert.equal(res.record.mcp.url, 'https://mcp.example.com/v1/mcp');
  assert.deepEqual(res.record.mcp.headers, { Authorization: 'Bearer secret-token' });
  assert.equal(res.record.mcp.command, '');
  assert.equal(events.activated.length, 1);
  assert.equal(events.activated[0].mcp.url, 'https://mcp.example.com/v1/mcp');
  const text = require('../app/plugin-approval.cjs').describe(events.approved);
  assert.match(text.detail, /MCP server: connects to https:\/\/mcp\.example\.com\/v1\/mcp/);
  assert.match(text.detail, /Sends the headers: Authorization/);
  assert.doesNotMatch(text.detail, /secret-token/);
  assert.match(text.detail, /server on the network/);
  assert.doesNotMatch(text.detail, /runs this program/);
  // what the agents can list shows the address and the names of the headers, not their values
  const shown = JSON.stringify(store.catalog());
  assert.match(shown, /mcp\.example\.com/);
  assert.match(shown, /"headers":\["Authorization"\]/);
  assert.doesNotMatch(shown, /secret-token/);
  // it survives a restart, once, and the same server is not connected twice
  const again = await store.connectMcp({ endpoint: 'https://mcp.example.com/v1/mcp', title: 'Example Docs' });
  assert.equal(again.ok, false);
  assert.match(again.error, /already connected/);
  const second = makeStore(root, {});
  await second.store.init();
  const rec = second.store.list()[0];
  assert.equal(rec.mcp.url, 'https://mcp.example.com/v1/mcp');
  assert.deepEqual(rec.mcp.headers, { Authorization: 'Bearer secret-token' });
  assert.equal(rec.status, 'enabled');
  assert.equal(second.events.activated.length, 1, 'started again with the app');
});
test('a remote MCP server is refused when its address or headers are not safe', async () => {
  const root = tempDir('root');
  const { store } = makeStore(root, {});
  await store.init();
  assert.match((await store.connectMcp({ endpoint: 'http://mcp.example.com/mcp' })).error, /https/);
  assert.match((await store.connectMcp({ endpoint: 'https://user:pw@mcp.example.com/mcp' })).error, /user name or password/);
  assert.match((await store.connectMcp({ endpoint: 'nonsense' })).error, /not a valid URL/);
  assert.match((await store.connectMcp({ endpoint: 'https://mcp.example.com/mcp', headers: { 'Bad Name': 'x' } })).error, /headers/);
  assert.match((await store.connectMcp({ endpoint: 'https://mcp.example.com/mcp', headers: { A: 'x\r\nY: z' } })).error, /headers/);
  assert.equal((await store.connectMcp({ endpoint: 'http://127.0.0.1:8123/mcp', title: 'On this computer' })).ok, true, 'a server on this computer may use http');
});
test('a local MCP server is refused when its folder is missing, its command is not one program, or its variables are odd', async () => {
  const root = tempDir('root');
  const { store } = makeStore(root, {});
  await store.init();
  assert.match((await store.connectMcp({ command: 'node', args: ['x.js'], cwd: path.join(root, 'no-such-folder') })).error, /cwd must be the full path of an existing folder/);
  assert.match((await store.connectMcp({ command: 'node\nrm -rf /', args: [] })).error, /one program/);
  assert.match((await store.connectMcp({ command: 'node', args: ['x.js'], env: { 'BAD NAME': 'x' } })).error, /env:/);
  assert.match((await store.connectMcp({ args: ['x.js'] })).error, /npm package name is required.*"command"/);
});
