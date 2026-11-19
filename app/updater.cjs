'use strict';

// Updates: finds out whether a newer Zenith has been released, and installs it.
//
// Releases live on the project's GitHub page (the public releases API, no account or token). A release counts as an
// update when its version is higher than this one and it carries a Windows installer (.exe). The check runs shortly
// after the app starts and then every few hours; the button in the corner lights up by itself when it finds one.
//
// Installing: the installer is downloaded to a temporary folder over https from GitHub only, checked (size, SHA-256
// when GitHub gives one, and that it is a Windows program), and run silently; Zenith closes and the installer opens
// the new version. A copy that is not installed (started with `electron .`) cannot replace itself, so there the button
// opens the release page.
//
// This file does not touch Electron: the window, the confirmation, starting the installer and quitting are handed in,
// so the whole flow runs under plain node in the tests against a local fake server.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
let _http = null, _https = null;
const httpMod = () => (_http ||= require('node:http'));
const httpsMod = () => (_https ||= require('node:https'));

const DEFAULT_REPO = 'Spackle01/Zenith';
const API = 'https://api.github.com';
const HOSTS = /^(?:github\.com|api\.github\.com|(?:[a-z0-9-]+\.)*githubusercontent\.com)$/i;
const MAX_NOTES = 4000;
const MAX_JSON = 6 * 1024 * 1024;
const MAX_INSTALLER = 600 * 1024 * 1024;

/* ---------- versions ---------- */

// "v0.0.9a", "0.0.9-a" and "1.2.3" are all versions; the letters after the numbers are the pre-release part.
function parseVersion(input) {
  const text = String(input == null ? '' : input).trim().replace(/^v/i, '').replace(/\+.*$/, '');
  const m = /^(\d+)\.(\d+)\.(\d+)(?:[-._]?([0-9A-Za-z][0-9A-Za-z.-]*))?$/.exec(text);
  if (!m) return null;
  const pre = m[4] || '';
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre, text: m[1] + '.' + m[2] + '.' + m[3] + (pre ? '-' + pre : '') };
}

// Pre-release parts compare piece by piece: numbers as numbers, letters as letters, numbers before letters, so
// a < a2 < a10 < b < rc1, and no pre-release at all (the finished version) is higher than any of them.
function comparePre(a, b) {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  const ta = a.match(/\d+|[A-Za-z]+/g) || [], tb = b.match(/\d+|[A-Za-z]+/g) || [];
  for (let i = 0; i < Math.max(ta.length, tb.length); i++) {
    const x = ta[i], y = tb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d/.test(x), ny = /^\d/.test(y);
    if (nx && ny) { const d = Number(x) - Number(y); if (d) return d < 0 ? -1 : 1; }
    else if (nx !== ny) return nx ? -1 : 1;
    else { const l = x.toLowerCase(), r = y.toLowerCase(); if (l !== r) return l < r ? -1 : 1; }
  }
  return 0;
}

// -1, 0 or 1; 0 for a version that is not one.
function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return 0;
  for (const k of ['major', 'minor', 'patch']) if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1;
  return comparePre(x.pre, y.pre);
}

/* ---------- releases ---------- */

function pickAsset(assets) {
  const exes = (Array.isArray(assets) ? assets : []).filter((a) => a && typeof a.name === 'string' && /\.exe$/i.test(a.name) && typeof a.browser_download_url === 'string' && !/portable|uninstall/i.test(a.name));
  const a = exes.find((x) => /setup|install/i.test(x.name)) || exes[0];
  if (!a) return null;
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(String(a.digest || ''));
  return { name: a.name, size: Number(a.size) > 0 ? Number(a.size) : 0, url: a.browser_download_url, sha256: digest ? digest[1].toLowerCase() : '' };
}

// The newest release that has an installer; drafts and releases with no installer attached do not count.
function pickRelease(list) {
  let best = null;
  for (const r of Array.isArray(list) ? list : []) {
    if (!r || typeof r !== 'object' || r.draft) continue;
    const v = parseVersion(r.tag_name || r.name);
    const asset = pickAsset(r.assets);
    if (!v || !asset) continue;
    if (best && compareVersions(v.text, best.version) <= 0) continue;
    best = {
      tag: String(r.tag_name || ''), version: v.text, notes: String(r.body || '').slice(0, MAX_NOTES),
      page: /^https:\/\/github\.com\//i.test(String(r.html_url || '')) ? String(r.html_url) : '', prerelease: Boolean(r.prerelease), asset,
    };
  }
  return best;
}

/* ---------- network ---------- */

const loopback = (h) => h === '127.0.0.1' || h === 'localhost' || h === '[::1]';

// One GET, following redirects; resolves with { status, headers, res } (the body is still to be read).
function get(url, headers, opts, hops = 0) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { reject(new Error('Not an address.')); return; }
    const okHttps = u.protocol === 'https:' && HOSTS.test(u.hostname);
    const okLocal = opts.allowHttp === true && u.protocol === 'http:' && loopback(u.hostname);
    if (!okHttps && !okLocal) { reject(new Error('Not an address updates may come from.')); return; }
    const req = (u.protocol === 'https:' ? httpsMod() : httpMod()).get(u, { headers, timeout: 20000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (hops >= 5) { reject(new Error('Too many redirects.')); return; }
        get(new URL(res.headers.location, u).toString(), { 'user-agent': headers['user-agent'] }, opts, hops + 1).then(resolve, reject);
        return;
      }
      resolve({ status: res.statusCode, headers: res.headers, res });
    });
    req.on('timeout', () => req.destroy(new Error('The connection timed out.')));
    req.on('error', reject);
  });
}

function readBody(res, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    res.on('data', (c) => {
      n += c.length;
      if (n > limit) { res.destroy(new Error('The answer is too large.')); return; }
      chunks.push(c);
    });
    res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    res.on('error', reject);
    res.on('aborted', () => reject(new Error('The connection was cut.')));
  });
}

function saveBody(res, file, limit, onProgress) {
  return new Promise((resolve, reject) => {
    const total = Number(res.headers['content-length']) || 0;
    const out = fs.createWriteStream(file);
    let n = 0;
    const fail = (e) => { try { out.destroy(); } catch (x) {} reject(e); };
    res.on('data', (c) => {
      n += c.length;
      if (n > limit) { res.destroy(new Error('The download is too large.')); return; }
      if (total && onProgress) onProgress(Math.min(1, n / total));
    });
    res.on('error', fail);
    res.on('aborted', () => fail(new Error('The connection was cut.')));
    out.on('error', fail);
    out.on('finish', () => resolve(n));
    res.pipe(out);
  });
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

/* ---------- the updater ---------- */

function createUpdater(options) {
  const o = options || {};
  const current = (parseVersion(o.version) || { text: '0.0.0' }).text;
  const repo = /^[\w.-]+\/[\w.-]+$/.test(String(o.repo || '')) ? String(o.repo) : DEFAULT_REPO;
  const api = String(o.api || API).replace(/\/+$/, '');
  const dir = o.dir || path.join(require('node:os').tmpdir(), 'zenith-update');
  const netOpts = { allowHttp: o.allowHttp === true };
  const agent = 'Zenith-Updater/' + current;
  const now = o.now || Date.now;
  const minGap = o.minGap == null ? 60 * 1000 : o.minGap;
  const canInstall = o.packaged === true && (o.platform || process.platform) === 'win32';

  let best = null, etag = '', cached = null, lastCheck = 0, inflight = null, installing = false, timer = null, stopped = false;
  const st = { available: false, busy: false, phase: '', progress: null, current, latest: '', tag: '', notes: '', size: 0, installable: canInstall, error: '', checkedAt: 0 };

  const snapshot = () => ({ ...st });
  function set(patch) {
    Object.assign(st, patch);
    if (typeof o.onChange === 'function') { try { o.onChange(snapshot()); } catch (e) {} }
  }

  async function fetchReleases() {
    const headers = { accept: 'application/vnd.github+json', 'user-agent': agent, 'x-github-api-version': '2022-11-28' };
    if (etag && cached) headers['if-none-match'] = etag;
    const r = await get(api + '/repos/' + repo + '/releases?per_page=20', headers, netOpts);
    if (r.status === 304 && cached) { r.res.resume(); return cached; }
    if (r.status === 404) { r.res.resume(); etag = ''; cached = []; return cached; }
    if (r.status === 403 || r.status === 429) { r.res.resume(); throw new Error('GitHub is limiting requests right now.'); }
    if (r.status !== 200) { r.res.resume(); throw new Error('GitHub answered ' + r.status + '.'); }
    const body = await readBody(r.res, MAX_JSON);
    let list;
    try { list = JSON.parse(body); } catch (e) { throw new Error('GitHub sent something unreadable.'); }
    if (!Array.isArray(list)) throw new Error('GitHub sent something unexpected.');
    etag = String(r.headers.etag || '');
    cached = list;
    return list;
  }

  // Looks for a newer release. A check in the background changes nothing the user sees except the light; a check the
  // user asked for shows as busy while it runs.
  function runCheck(manual) {
    if (inflight) return inflight;
    if (manual !== true && lastCheck && now() - lastCheck < minGap) return Promise.resolve(snapshot());
    inflight = (async () => {
      if (manual === true) set({ busy: true, phase: 'checking', progress: null });
      try {
        best = pickRelease(await fetchReleases());
        const newer = best && compareVersions(best.version, current) > 0;
        lastCheck = now();
        set({
          busy: false, phase: '', progress: null, error: '', checkedAt: lastCheck,
          available: Boolean(newer), latest: newer ? best.version : '', tag: newer ? best.tag : '', notes: newer ? best.notes : '', size: newer ? best.asset.size : 0,
        });
      } catch (e) {
        lastCheck = now();
        set({ busy: false, phase: '', progress: null, error: String((e && e.message) || 'The update check failed.'), checkedAt: lastCheck });
      } finally { inflight = null; }
      return snapshot();
    })();
    return inflight;
  }

  function check(manual) { return installing ? Promise.resolve(snapshot()) : runCheck(manual); }

  async function download(asset) {
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) if (/^Zenith-Setup-.*\.(exe|part)$/i.test(f)) { try { fs.unlinkSync(path.join(dir, f)); } catch (e) {} }
    const name = 'Zenith-Setup-' + st.latest + '.exe';
    const file = path.join(dir, name), part = file + '.part';
    try {
      const r = await get(asset.url, { 'user-agent': agent, accept: 'application/octet-stream' }, netOpts);
      if (r.status !== 200) { r.res.resume(); throw new Error('The download was refused (' + r.status + ').'); }
      let last = -1;
      const bytes = await saveBody(r.res, part, MAX_INSTALLER, (p) => {
        const step = Math.floor(p * 100);
        if (step !== last) { last = step; set({ progress: p }); }
      });
      if (asset.size && bytes !== asset.size) throw new Error('The download is incomplete.');
      if (asset.sha256 && (await sha256File(part)) !== asset.sha256) throw new Error('The download does not match its checksum.');
      const head = Buffer.alloc(2);
      const fd = fs.openSync(part, 'r');
      try { fs.readSync(fd, head, 0, 2, 0); } finally { fs.closeSync(fd); }
      if (head.toString('latin1') !== 'MZ') throw new Error('The download is not a Windows installer.');
      fs.renameSync(part, file);
      return file;
    } catch (e) {
      try { fs.unlinkSync(part); } catch (x) {}
      throw e;
    }
  }

  // The button: install the newer version. Resolves with { ok, ... } and never rejects.
  async function install() {
    if (installing) return { ok: false, error: 'An update is already being installed.' };
    installing = true;
    let launched = false;
    try {
      if (!st.available) await runCheck(true);
      if (!st.available || !best) return { ok: false, error: st.error || 'Zenith is up to date.' };
      const rel = best;
      if (!canInstall) {
        // not an installed copy: there is nothing to replace, so show where the new version is
        if (rel.page && typeof o.openExternal === 'function') await o.openExternal(rel.page);
        return { ok: true, opened: true };
      }
      set({ busy: true, phase: 'confirming', progress: null, error: '' });
      const yes = typeof o.confirm === 'function' ? await o.confirm({ current, version: rel.version, notes: rel.notes, size: rel.asset.size }) : true;
      if (!yes) return { ok: false, cancelled: true };
      set({ phase: 'downloading', progress: 0 });
      const file = await download(rel.asset);
      set({ phase: 'installing', progress: 1 });
      await o.launch(file);
      launched = true;
      if (typeof o.quit === 'function') o.quit();
      return { ok: true, installing: true };
    } catch (e) {
      const error = String((e && e.message) || 'The update could not be installed.');
      set({ error });
      return { ok: false, error };
    } finally {
      installing = false;
      if (!launched) set({ busy: false, phase: '', progress: null });
    }
  }

  let generation = 0;
  function start() {
    stopped = false;
    generation++;
    const gen = generation;
    // createWindow() can run again (second-instance), so a second start() replaces the timer chain instead of adding one.
    if (timer) { clearTimeout(timer); timer = null; }
    const first = o.firstDelay == null ? 15 * 1000 : o.firstDelay;
    const every = o.every == null ? 4 * 60 * 60 * 1000 : o.every;
    const tick = () => {
      if (stopped || gen !== generation) return;
      check(false).finally(() => {
        if (stopped || gen !== generation) return;
        timer = setTimeout(tick, every);
        if (timer.unref) timer.unref();
      });
    };
    timer = setTimeout(tick, first);
    if (timer.unref) timer.unref();
  }
  function stop() { stopped = true; generation++; if (timer) clearTimeout(timer); timer = null; }

  return { state: snapshot, check, install, start, stop };
}

module.exports = { createUpdater, parseVersion, compareVersions, pickRelease, pickAsset, DEFAULT_REPO };
