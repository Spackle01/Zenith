'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// updater.cjs: comparing versions, choosing a release, the check, and the install flow, against a local fake of
// GitHub's releases API. Nothing here reaches the network or starts an installer.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const U = require('../app/updater.cjs');

/* ---------- versions ---------- */

test('versions: tags and package versions read alike, and compare the way people expect', () => {
  assert.equal(U.parseVersion('v0.0.9a').text, '0.0.9-a');
  assert.equal(U.parseVersion('0.0.9-a').text, '0.0.9-a');
  assert.equal(U.parseVersion('1.2.3').text, '1.2.3');
  assert.equal(U.parseVersion('1.2.3+build5').text, '1.2.3');
  assert.equal(U.parseVersion('latest'), null);
  assert.equal(U.parseVersion('1.2'), null);
  assert.equal(U.parseVersion(null), null);
  const lt = [['0.0.9a', '0.0.10a'], ['0.0.9-a', '0.0.9-b'], ['0.0.9a', '0.0.9'], ['0.0.9-a', '0.0.9-a2'], ['0.0.9-a2', '0.0.9-a10'], ['0.0.9-b', '0.0.9-rc1'], ['0.9.9', '0.10.0'], ['0.9.9', '1.0.0'], ['1.0.0-rc1', '1.0.0']];
  for (const [a, b] of lt) {
    assert.equal(U.compareVersions(a, b), -1, a + ' < ' + b);
    assert.equal(U.compareVersions(b, a), 1, b + ' > ' + a);
  }
  assert.equal(U.compareVersions('v0.0.9a', '0.0.9-a'), 0);
  assert.equal(U.compareVersions('nonsense', '1.0.0'), 0);
});

/* ---------- choosing a release ---------- */

const asset = (name, extra) => ({ name, size: 10, browser_download_url: 'https://github.com/Spackle01/Zenith/releases/download/x/' + name, ...extra });
const release = (tag, extra) => ({ tag_name: tag, name: tag, body: 'notes for ' + tag, draft: false, prerelease: false, html_url: 'https://github.com/Spackle01/Zenith/releases/tag/' + tag, assets: [asset('Zenith-Setup-' + tag + '.exe')], ...extra });

test('pickRelease takes the newest release that has an installer, and ignores drafts and look-alikes', () => {
  const pick = U.pickRelease([
    release('v0.0.9a'),
    release('v0.0.11a', { draft: true }),
    release('v0.0.12a', { assets: [asset('notes.txt'), asset('Zenith.blockmap')] }),
    release('v0.0.10a', { assets: [asset('Zenith-portable-0.0.10a.exe'), asset('Zenith-Setup-0.0.10a.exe', { digest: 'sha256:' + 'ab'.repeat(32) })] }),
    release('nightly'),
    null,
  ]);
  assert.equal(pick.version, '0.0.10-a');
  assert.equal(pick.asset.name, 'Zenith-Setup-0.0.10a.exe');
  assert.equal(pick.asset.sha256, 'ab'.repeat(32));
  assert.equal(pick.page, 'https://github.com/Spackle01/Zenith/releases/tag/v0.0.10a');
  assert.equal(U.pickRelease([]), null);
  assert.equal(U.pickRelease('nope'), null);
  assert.equal(U.pickRelease([release('v1.0.0', { html_url: 'http://elsewhere.example/x' })]).page, '');
  assert.equal(U.pickAsset([asset('a.exe', { digest: 'md5:1234' })]).sha256, '');
});

/* ---------- a fake GitHub ---------- */

function bytesFor(n) { return Buffer.concat([Buffer.from('MZ'), crypto.randomBytes(n)]); }

async function fakeGithub() {
  const fx = { releases: [], hits: 0, lastHeaders: null, downloads: 0, files: new Map(), status: 200, slow: false };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/repos/Spackle01/Zenith/releases') {
      fx.hits++;
      fx.lastHeaders = req.headers;
      if (fx.status !== 200) { res.writeHead(fx.status); res.end('{}'); return; }
      const body = JSON.stringify(fx.releases);
      const tag = '"' + crypto.createHash('md5').update(body).digest('hex') + '"';
      if (req.headers['if-none-match'] === tag) { res.writeHead(304); res.end(); return; }
      res.writeHead(200, { 'content-type': 'application/json', etag: tag });
      res.end(body);
      return;
    }
    if (url.pathname.startsWith('/go/')) { res.writeHead(302, { location: '/dl/' + url.pathname.slice(4) }); res.end(); return; }
    if (url.pathname.startsWith('/dl/')) {
      fx.downloads++;
      const f = fx.files.get(decodeURIComponent(url.pathname.slice(4)));
      if (!f) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-length': f.length });
      const half = Math.floor(f.length / 2);
      res.write(f.subarray(0, half));
      setTimeout(() => res.end(f.subarray(half)), 15);
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  fx.base = 'http://127.0.0.1:' + server.address().port;
  fx.close = () => new Promise((r) => { server.closeAllConnections(); server.close(r); });
  // a release whose installer the server really has
  fx.publish = (tag, opts) => {
    const o = opts || {};
    const name = 'Zenith-Setup-' + tag.replace(/^v/, '') + '.exe';
    const data = o.data || bytesFor(4000);
    fx.files.set(name, data);
    const a = {
      name, size: o.size == null ? data.length : o.size, browser_download_url: fx.base + (o.redirect ? '/go/' : '/dl/') + name,
      digest: o.digest === undefined ? 'sha256:' + crypto.createHash('sha256').update(data).digest('hex') : o.digest,
    };
    fx.releases = [release(tag, { assets: [a], html_url: 'https://github.com/Spackle01/Zenith/releases/tag/' + tag })].concat(fx.releases);
    return { name, data };
  };
  return fx;
}

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-upd-test-'));
const make = (fx, extra) => {
  const events = [];
  const dir = scratch();
  const calls = { launch: [], quit: 0, open: [], confirm: [] };
  const u = U.createUpdater({
    version: '0.0.9-a', repo: 'Spackle01/Zenith', api: fx.base, allowHttp: true, dir, minGap: 0,
    packaged: true, platform: 'win32',
    onChange: (s) => events.push(s),
    confirm: async (info) => { calls.confirm.push(info); return true; },
    launch: async (file) => { calls.launch.push({ file, bytes: fs.readFileSync(file) }); },
    quit: () => { calls.quit++; },
    openExternal: async (url) => { calls.open.push(url); },
    ...extra,
  });
  return { u, events, calls, dir };
};

/* ---------- the check ---------- */

test('check: nothing newer leaves the button dark, a newer release lights it with what it needs', async () => {
  const fx = await fakeGithub();
  try {
    const { u, events } = make(fx);
    fx.releases = [release('v0.0.9a')];
    let s = await u.check(true);
    assert.equal(s.available, false);
    assert.equal(s.error, '');
    assert.equal(s.busy, false);
    assert.deepEqual(events.map((e) => e.phase), ['checking', '']);
    assert.match(fx.lastHeaders['user-agent'], /^Zenith-Updater\/0\.0\.9-a$/);
    assert.equal(fx.lastHeaders.accept, 'application/vnd.github+json');
    fx.publish('v0.0.10a');
    s = await u.check(true);
    assert.equal(s.available, true);
    assert.equal(s.latest, '0.0.10-a');
    assert.equal(s.tag, 'v0.0.10a');
    assert.equal(s.current, '0.0.9-a');
    assert.ok(s.size > 4000);
    assert.equal(s.installable, true);
  } finally { await fx.close(); }
});

test('check: a repeated check asks GitHub with the ETag, keeps what it knew, and a background check is not sent too often', async () => {
  const fx = await fakeGithub();
  try {
    fx.publish('v0.0.10a');
    const { u } = make(fx, { minGap: 60000 });
    await u.check(false);
    assert.equal(fx.hits, 1);
    await u.check(false);
    assert.equal(fx.hits, 1, 'inside the gap nothing is asked');
    const s = await u.check(true);
    assert.equal(fx.hits, 2);
    assert.ok(fx.lastHeaders['if-none-match'], 'the ETag is sent back');
    assert.equal(s.available, true, 'a 304 keeps the known release');
  } finally { await fx.close(); }
});

test('check: no releases yet, a rate limit and a broken answer are quiet: no light, an error to show on hover', async () => {
  const fx = await fakeGithub();
  try {
    const { u } = make(fx);
    fx.status = 404;
    let s = await u.check(true);
    assert.deepEqual([s.available, s.error], [false, '']);
    fx.status = 403;
    s = await u.check(true);
    assert.equal(s.available, false);
    assert.match(s.error, /limiting/);
    fx.status = 500;
    s = await u.check(true);
    assert.match(s.error, /500/);
    fx.status = 200; fx.releases = [];
    s = await u.check(true);
    assert.equal(s.error, '', 'the error clears with the next good answer');
  } finally { await fx.close(); }
});

test('check: it only talks to GitHub: an address elsewhere is refused before any request', async () => {
  const bad = U.createUpdater({ version: '0.0.9-a', api: 'https://evil.example', minGap: 0 });
  assert.match((await bad.check(true)).error, /may come from/);
  const plain = U.createUpdater({ version: '0.0.9-a', api: 'http://127.0.0.1:1', minGap: 0 });
  assert.match((await plain.check(true)).error, /may come from/, 'plain http is refused unless a test allows it');
});

test('start: the first check comes by itself, and stop ends it', async () => {
  const fx = await fakeGithub();
  try {
    fx.publish('v0.0.10a');
    const { u } = make(fx, { firstDelay: 20, every: 40, minGap: 0 });
    u.start();
    await new Promise((r) => setTimeout(r, 250));
    u.stop();
    await new Promise((r) => setTimeout(r, 80));   // a check already on its way when stop() came still reaches the server
    const hits = fx.hits;
    assert.ok(hits >= 2, 'checked again on its own (' + hits + ')');
    assert.equal(u.state().available, true);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(fx.hits, hits, 'nothing after stop');
  } finally { await fx.close(); }
});

/* ---------- the install ---------- */

test('install: a copy that is not installed only shows where the new version is', async () => {
  const fx = await fakeGithub();
  try {
    fx.publish('v0.0.10a');
    const { u, calls } = make(fx, { packaged: false });
    const r = await u.install();
    assert.deepEqual(r, { ok: true, opened: true });
    assert.deepEqual(calls.open, ['https://github.com/Spackle01/Zenith/releases/tag/v0.0.10a']);
    assert.equal(calls.launch.length, 0);
    assert.equal(fx.downloads, 0);
    assert.equal(u.state().busy, false);
  } finally { await fx.close(); }
});

test('install: asks first, and "later" downloads nothing', async () => {
  const fx = await fakeGithub();
  try {
    fx.publish('v0.0.10a');
    const { u, calls } = make(fx, { confirm: async (i) => { calls.confirm.push(i); return false; } });
    const r = await u.install();
    assert.equal(r.cancelled, true);
    assert.equal(fx.downloads, 0);
    assert.equal(calls.launch.length, 0);
    assert.equal(calls.quit, 0);
    assert.equal(u.state().busy, false);
    assert.equal(u.state().available, true, 'the light stays on');
    assert.equal(calls.confirm[0].version, '0.0.10-a');
    assert.equal(calls.confirm[0].current, '0.0.9-a');
  } finally { await fx.close(); }
});

test('install: downloads through a redirect with progress, verifies, starts the installer and quits', async () => {
  const fx = await fakeGithub();
  try {
    const pub = fx.publish('v0.0.10a', { redirect: true });
    const { u, events, calls } = make(fx);
    const r = await u.install();
    assert.deepEqual(r, { ok: true, installing: true });
    assert.equal(calls.launch.length, 1);
    assert.equal(path.basename(calls.launch[0].file), 'Zenith-Setup-0.0.10-a.exe');
    assert.ok(calls.launch[0].bytes.equals(pub.data), 'the installer is the file that was published');
    assert.equal(calls.quit, 1);
    const phases = events.map((e) => e.phase).filter((p, i, a) => p !== a[i - 1]);
    assert.deepEqual(phases, ['checking', '', 'confirming', 'downloading', 'installing']);
    assert.ok(events.some((e) => e.phase === 'downloading' && e.progress > 0 && e.progress < 1), 'progress is reported');
    assert.equal(u.state().busy, true, 'it stays busy while the app closes');
    assert.ok(!fs.readdirSync(path.dirname(calls.launch[0].file)).some((f) => f.endsWith('.part')));
  } finally { await fx.close(); }
});

test('install: a download that does not match is thrown away and never started', async () => {
  const cases = [
    ['a wrong checksum', { digest: 'sha256:' + '0'.repeat(64) }, /checksum/],
    ['a wrong size', { size: 12345 }, /incomplete/],
    ['something that is not a program', { data: Buffer.from('<html>not an installer</html>'.padEnd(200, ' ')), digest: null }, /not a Windows installer/],
  ];
  for (const [what, opts, error] of cases) {
    const fx = await fakeGithub();
    try {
      fx.publish('v0.0.10a', opts);
      const { u, calls, dir } = make(fx);
      const r = await u.install();
      assert.equal(r.ok, false, what);
      assert.match(r.error, error, what);
      assert.equal(calls.launch.length, 0, what);
      assert.equal(calls.quit, 0, what);
      assert.equal(u.state().busy, false, what);
      assert.match(u.state().error, error, what);
      assert.deepEqual(fs.readdirSync(dir).filter((f) => /Zenith-Setup/.test(f)), [], what + ': nothing left on disk');
    } finally { await fx.close(); }
  }
});

test('install: a download link that leaves GitHub is refused', async () => {
  const fx = await fakeGithub();
  try {
    fx.publish('v0.0.10a');
    fx.releases[0].assets[0].browser_download_url = 'http://203.0.113.9/Zenith-Setup-0.0.10a.exe';
    const { u, calls } = make(fx);
    const r = await u.install();
    assert.equal(r.ok, false);
    assert.match(r.error, /may come from/);
    assert.equal(calls.launch.length, 0);
  } finally { await fx.close(); }
});

test('install: with nothing newer there is nothing to install, and two installs do not run at once', async () => {
  const fx = await fakeGithub();
  try {
    fx.releases = [release('v0.0.9a')];
    const { u, calls } = make(fx);
    const none = await u.install();
    assert.equal(none.ok, false);
    assert.match(none.error, /up to date/);
    fx.publish('v0.0.10a');
    const [a, b] = await Promise.all([u.install(), u.install()]);
    assert.equal([a, b].filter((r) => r.ok).length, 1);
    assert.equal(calls.launch.length, 1);
    assert.equal(calls.quit, 1);
  } finally { await fx.close(); }
});
