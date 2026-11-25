'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const rust = require('./rust-bridge.cjs');
let _http = null, _https = null;
const httpMod = () => (_http ||= require('node:http'));
const httpsMod = () => (_https ||= require('node:https'));

const DEFAULT_REPO = 'Spackle01/Zenith', API = 'https://api.github.com', MAX_JSON = 6 * 1024 * 1024, MAX_INSTALLER = 600 * 1024 * 1024;
const parseVersion = (input) => rust.callSync('core.updater.parse_version', { version: input == null ? '' : String(input) });
const compareVersions = (a, b) => rust.callSync('core.updater.compare_versions', { a: a == null ? '' : String(a), b: b == null ? '' : String(b) });
const pickAsset = (assets) => rust.callSync('core.updater.pick_asset', { assets: Array.isArray(assets) ? assets : [] });
const pickRelease = (list) => rust.callSync('core.updater.pick_release', { releases: Array.isArray(list) ? list : [] });

function get(url, headers, opts, hops = 0) {
  return new Promise((resolve, reject) => {
    const chk = rust.callSync('core.meta.check_update_url', { url: String(url || ''), allowHttp: opts.allowHttp === true });
    if (!chk.ok) return reject(new Error(chk.error));
    const u = new URL(url);
    const req = (u.protocol === 'https:' ? httpsMod() : httpMod()).get(u, { headers, timeout: 20000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (hops >= 5) return reject(new Error('Too many redirects.'));
        return get(new URL(res.headers.location, u).toString(), { 'user-agent': headers['user-agent'] }, opts, hops + 1).then(resolve, reject);
      }
      resolve({ status: res.statusCode, headers: res.headers, res });
    });
    req.on('timeout', () => req.destroy(new Error('The connection timed out.')));
    req.on('error', reject);
  });
}

const readBody = (res, limit) => new Promise((resolve, reject) => {
  const chunks = []; let n = 0;
  res.on('data', (c) => { n += c.length; if (n > limit) res.destroy(new Error('The answer is too large.')); else chunks.push(c); });
  res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  res.on('error', reject); res.on('aborted', () => reject(new Error('The connection was cut.')));
});

const saveBody = (res, file, limit, onProgress) => new Promise((resolve, reject) => {
  const total = Number(res.headers['content-length']) || 0, out = fs.createWriteStream(file);
  let n = 0;
  const fail = (e) => { try { out.destroy(); } catch (x) {} reject(e); };
  res.on('data', (c) => { n += c.length; if (n > limit) return res.destroy(new Error('The download is too large.')); if (total && onProgress) onProgress(Math.min(1, n / total)); });
  res.on('error', fail); res.on('aborted', () => fail(new Error('The connection was cut.'))); out.on('error', fail);
  out.on('finish', () => resolve(n)); res.pipe(out);
});

const sha256File = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256');
  fs.createReadStream(file).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
});

function createUpdater(options) {
  const o = options || {};
  const current = (parseVersion(o.version) || { text: '0.0.0' }).text;
  const repo = /^[\w.-]+\/[\w.-]+$/.test(String(o.repo || '')) ? String(o.repo) : DEFAULT_REPO;
  const api = String(o.api || API).replace(/\/+$/, '');
  const dir = o.dir || path.join(require('node:os').tmpdir(), 'zenith-update');
  const netOpts = { allowHttp: o.allowHttp === true }, agent = 'Zenith-Updater/' + current, now = o.now || Date.now;
  const minGap = o.minGap == null ? 60 * 1000 : o.minGap, canInstall = o.packaged === true && (o.platform || process.platform) === 'win32';
  let best = null, etag = '', cached = null, lastCheck = 0, inflight = null, installing = false, timer = null, stopped = false, generation = 0;
  const st = { available: false, busy: false, phase: '', progress: null, current, latest: '', tag: '', notes: '', size: 0, installable: canInstall, error: '', checkedAt: 0 };
  const snapshot = () => ({ ...st });
  const set = (patch) => { Object.assign(st, patch); if (typeof o.onChange === 'function') { try { o.onChange(snapshot()); } catch (e) {} } };

  async function fetchReleases() {
    const headers = { accept: 'application/vnd.github+json', 'user-agent': agent, 'x-github-api-version': '2022-11-28', ...(etag && cached ? { 'if-none-match': etag } : {}) };
    const r = await get(api + '/repos/' + repo + '/releases?per_page=20', headers, netOpts);
    if (r.status === 304 && cached) { r.res.resume(); return cached; }
    if (r.status === 404) { r.res.resume(); etag = ''; return (cached = []); }
    if (r.status !== 200) { r.res.resume(); throw new Error(rust.callSync('core.meta.format_updater_http_err', { kind: 'releases', status: r.status })); }
    let list; try { list = JSON.parse(await readBody(r.res, MAX_JSON)); } catch (e) { throw new Error('GitHub sent something unreadable.'); }
    if (!Array.isArray(list)) throw new Error('GitHub sent something unexpected.');
    etag = String(r.headers.etag || ''); return (cached = list);
  }

  function runCheck(manual) {
    if (inflight) return inflight;
    if (manual !== true && lastCheck && now() - lastCheck < minGap) return Promise.resolve(snapshot());
    return (inflight = (async () => {
      if (manual === true) set({ busy: true, phase: 'checking', progress: null });
      try {
        best = pickRelease(await fetchReleases());
        const newer = best && compareVersions(best.version, current) > 0;
        lastCheck = now();
        set({ busy: false, phase: '', progress: null, error: '', checkedAt: lastCheck, available: Boolean(newer), latest: newer ? best.version : '', tag: newer ? best.tag : '', notes: newer ? best.notes : '', size: newer ? best.asset.size : 0 });
      } catch (e) {
        lastCheck = now();
        set({ busy: false, phase: '', progress: null, error: String((e && e.message) || 'The update check failed.'), checkedAt: lastCheck });
      } finally { inflight = null; }
      return snapshot();
    })());
  }

  async function download(asset) {
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) if (/^Zenith-Setup-.*\.(exe|part)$/i.test(f)) { try { fs.unlinkSync(path.join(dir, f)); } catch (e) {} }
    const file = path.join(dir, 'Zenith-Setup-' + st.latest + '.exe'), part = file + '.part';
    try {
      const r = await get(asset.url, { 'user-agent': agent, accept: 'application/octet-stream' }, netOpts);
      if (r.status !== 200) { r.res.resume(); throw new Error(rust.callSync('core.meta.format_updater_http_err', { kind: 'download', status: r.status })); }
      let last = -1;
      const bytes = await saveBody(r.res, part, MAX_INSTALLER, (p) => { const step = Math.floor(p * 100); if (step !== last) { last = step; set({ progress: p }); } });
      if (asset.size && bytes !== asset.size) throw new Error('The download is incomplete.');
      if (asset.sha256 && (await sha256File(part)) !== asset.sha256) throw new Error('The download does not match its checksum.');
      const head = Buffer.alloc(2), fd = fs.openSync(part, 'r');
      try { fs.readSync(fd, head, 0, 2, 0); } finally { fs.closeSync(fd); }
      if (head.toString('latin1') !== 'MZ') throw new Error('The download is not a Windows installer.');
      fs.renameSync(part, file);
      return file;
    } catch (e) { try { fs.unlinkSync(part); } catch (x) {} throw e; }
  }

  async function install() {
    if (installing) return { ok: false, error: 'An update is already being installed.' };
    installing = true; let launched = false;
    try {
      if (!st.available) await runCheck(true);
      if (!st.available || !best) return { ok: false, error: st.error || 'Zenith is up to date.' };
      const rel = best;
      if (!canInstall) { if (rel.page && typeof o.openExternal === 'function') await o.openExternal(rel.page); return { ok: true, opened: true }; }
      set({ busy: true, phase: 'confirming', progress: null, error: '' });
      if (typeof o.confirm === 'function' && !(await o.confirm({ current, version: rel.version, notes: rel.notes, size: rel.asset.size }))) return { ok: false, cancelled: true };
      set({ phase: 'downloading', progress: 0 });
      const file = await download(rel.asset);
      set({ phase: 'installing', progress: 1 });
      await o.launch(file); launched = true;
      if (typeof o.quit === 'function') o.quit();
      return { ok: true, installing: true };
    } catch (e) { const error = String((e && e.message) || 'The update could not be installed.'); set({ error }); return { ok: false, error }; }
    finally { installing = false; if (!launched) set({ busy: false, phase: '', progress: null }); }
  }

  const check = (manual) => (installing ? Promise.resolve(snapshot()) : runCheck(manual));
  function start() {
    stopped = false; const gen = ++generation;
    if (timer) { clearTimeout(timer); timer = null; }
    const first = o.firstDelay == null ? 15 * 1000 : o.firstDelay, every = o.every == null ? 4 * 60 * 60 * 1000 : o.every;
    const tick = () => {
      if (stopped || gen !== generation) return;
      check(false).finally(() => { if (!stopped && gen === generation) { timer = setTimeout(tick, every); if (timer.unref) timer.unref(); } });
    };
    timer = setTimeout(tick, first); if (timer.unref) timer.unref();
  }
  const stop = () => { stopped = true; generation++; if (timer) clearTimeout(timer); timer = null; };
  return { state: snapshot, check, install, start, stop };
}

module.exports = { createUpdater, parseVersion, compareVersions, pickRelease, pickAsset };
