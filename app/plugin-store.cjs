'use strict';
const fs = require('node:fs'), path = require('node:path');
const { writeJson } = require('./fsutil.cjs');
const rust = require('./rust-bridge.cjs');
let _https = null;
const httpsMod = () => (_https ||= require('node:https')), getClaude = require('./textutil.cjs').lazy(() => require('./plugin-claude.cjs'));
const WARNING = 'This plugin runs trusted third-party code and has full local access: it can read and change your files and run commands as you. Only install plugins you trust.';
const caret = (c) => (typeof c === 'function' ? c : null);
const warnOf = (rec, res) => { if (res && typeof res === 'object' && typeof res.warning === 'string' && res.warning) rec.error = res.warning.slice(0, 2000); else if (rec.status === 'enabled') rec.error = null; };
const call = (fn, arg) => { try { if (fn) fn(arg); } catch (e) {} };
const progress = (fn, message) => { try { if (fn) fn({ message }); } catch (e) {} };
const clone = (o) => JSON.parse(JSON.stringify(o)), parseRepository = (input) => rust.callSync('plugins.store.parse_repository', { input: String(input || '') });
const idFor = (repo, part) => rust.callSync('plugins.store.id_for', { owner: repo.owner, repo: repo.repo, ...(part ? { part: String(part) } : {}) });
const safeRelative = (p) => rust.callSync('plugins.store.safe_relative', { path: String(p || '') });
const inspectTree = (root, allowModules) => rust.callSync('plugins.store.inspect_tree', { root, allowModules: Boolean(allowModules) });
const inspectPackage = (root, extra) => rust.callSync('plugins.store.inspect_package', { root, ...(extra !== undefined ? { extra } : {}) });
const removeTree = (target) => { rust.callSync('plugins.store.remove_tree', { target: String(target || '') }); };
const mcpFromRegistry = (doc) => rust.callSync('plugins.store.parse_mcp_registry', { doc: doc == null ? null : doc });
const pruneTo = (dir, patterns) => rust.callSync('plugins.store.prune_to', { dir, patterns }), nativeAcquire = (op, request) => rust.call('plugins.acquire.' + op, request);
async function gitCheckout(checkout) {
  const commit = await nativeAcquire('clone', checkout), wanted = new Set();
  return {
    commit,
    fetch(patterns) { for (const pattern of patterns) wanted.add(pattern); return nativeAcquire('checkout', { ...checkout, patterns: [...wanted] }); },
    finish: () => nativeAcquire('finish', checkout),
  };
}
function fetchJson(url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const req = httpsMod().get(url, { timeout: timeoutMs, headers: { 'User-Agent': 'Zenith', Accept: 'application/json' } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error('HTTP ' + res.statusCode)); return; }
      let size = 0, body = '';
      res.setEncoding('utf8'); res.on('data', (chunk) => { size += chunk.length; if (size > 256 * 1024) req.destroy(new Error('server.json is too large')); else body += chunk; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(new Error('server.json is not JSON')); } }); res.on('error', reject);
    }); req.on('timeout', () => req.destroy(new Error('timed out'))); req.on('error', reject);
  });
}
async function readMcp(repo, fetchMcp) {
  try {
    if (typeof fetchMcp === 'function') return mcpFromRegistry(await fetchMcp(repo));
    const ref = (repo.ref || 'HEAD').split('/').map((s) => encodeURIComponent(s)).join('/');
    return mcpFromRegistry(await fetchJson('https://raw.githubusercontent.com/' + repo.owner + '/' + repo.repo + '/' + ref + '/server.json'));
  } catch (e) { return null; }
}
function createPluginStore(opts) {
  const options = opts || {};
  if (typeof options.root !== 'string' || !options.root) throw new Error('createPluginStore needs a root directory.');
  const root = path.resolve(options.root), registryFile = path.join(root, 'registry.json'), approve = caret(options.approve), changed = caret(options.changed), report = caret(options.progress);
  const activate = caret(options.activate), deactivate = caret(options.deactivate), download = caret(options.download);
  let records = [], chain = Promise.resolve();
  const locked = (fn) => { const run = chain.then(fn, fn); chain = run.then(() => {}, () => {}); return run; };
  const targetOf = (id) => path.join(root, id), fail = (error, extra) => ({ ok: false, error, ...(extra || {}) });
  const save = () => writeJson(registryFile, { version: 1, plugins: records }), recordOf = (id) => records.find((r) => r.id === String(id || ''));
  function verify(rec) {
    const markError = (why) => { rec.status = 'error'; rec.error = why; return why; };
    if (rec.capabilities.includes('mcp')) {
      if (!rec.mcp) return markError('MCP server configuration is missing.');
      if (rec.mcp.url) {
        try { const m = require('./mcp-client.cjs'); m.checkEndpoint(rec.mcp.url); m.checkHeaders(rec.mcp.headers); return null; }
        catch (e) { return markError('MCP server configuration is invalid: ' + e.message); }
      }
      if (!rec.mcp.command && !(rec.mcp.package && rust.callSync('plugins.store.is_valid_npm_name', { name: String(rec.mcp.package) }))) return markError('MCP server configuration is invalid.');
      return null;
    }
    try {
      const info = rust.callSync('plugins.store.verify_dir', { dir: targetOf(rec.id), extra: rec.extra || null });
      rec.manifest = info.manifest; rec.capabilities = info.capabilities; rec.kind = info.kind; rec.notes = info.notes || [];
      if (typeof info.manifest.name === 'string') rec.name = info.manifest.displayName || info.manifest.name; if (typeof info.manifest.version === 'string') rec.version = info.manifest.version;
      if (typeof info.manifest.description === 'string') rec.description = info.manifest.description; return null;
    } catch (e) { return markError(e.message); }
  }
  async function init() {
    return locked(async () => {
      try {
        const loaded = rust.callSync('plugins.store.read_registry', { root, nowMs: Date.now() });
        records = loaded.records;
        let dirty = false;
        const todo = [];
        for (const rec of records) {
          if (verify(rec)) { dirty = true; continue; }
          if (rec.enabled && activate) todo.push(rec);
        }
        const start = async (rec) => {
          try {
            const before = rec.error;
            warnOf(rec, await activate(clone(rec)));
            if (rec.status !== 'enabled') { rec.status = 'enabled'; dirty = true; }
            if (rec.error !== before) dirty = true;
          } catch (e) { rec.status = 'error'; rec.error = 'Plugin did not start after restart: ' + (e && e.message ? e.message : String(e)); dirty = true; }
        };
        const isMcp = (rec) => rec.capabilities.includes('mcp');
        await Promise.all([
          (async () => { for (const rec of todo.filter((r) => !isMcp(r))) await start(rec); })(),
          ...todo.filter(isMcp).map(start),
        ]); if (dirty) save(); if (records.length || dirty) call(changed); return loaded.error ? fail(loaded.error) : { ok: true };
      } catch (e) { return fail('Plugin store could not start: ' + e.message); }
    });
  }
  async function askApproval(infoForUser, kind) {
    progress(report, 'Waiting for approval…');
    try { return (await approve(infoForUser)) === true ? null : (kind === 'mcp' ? 'Connection cancelled: the MCP server was not approved.' : 'Installation cancelled: the plugin was not approved.'); }
    catch (e) { return (kind === 'mcp' ? 'Connection cancelled' : 'Installation cancelled') + ': approval could not be obtained (' + e.message + ').'; }
  }
  async function installMcp(repo, id, mcp) {
    const { record, infoForUser } = rust.callSync('plugins.store.build_install_mcp_payload', { repo, id, mcp, warning: WARNING });
    const denied = await askApproval(infoForUser, 'mcp');
    if (denied) return fail(denied); records.push(record); save();
    if (activate) {
      progress(report, 'Starting MCP server…');
      try { await activate(clone(record)); } catch (e) {
        record.status = 'error'; record.error = 'MCP server installed but did not start: ' + (e && e.message ? e.message : String(e));
        save(); call(changed); return fail(record.error, { record: clone(record) });
      }
    }
    call(changed); return { ok: true, record: clone(record) };
  }
  async function acquire(repo, staging, want, depth, fixed) {
    const cloneUrl = typeof options.cloneUrl === 'function' ? options.cloneUrl(repo) : null, checkout = { staging, slot: depth, url: repo.url, ref: repo.ref, cloneUrl };
    const tree = fixed || (download ? (typeof options.resolveTree === 'function' ? await options.resolveTree(repo) : { ref: repo.ref, subdir: '' }) : await nativeAcquire('resolve_ref', checkout));
    if (tree.subdir && !safeRelative(tree.subdir)) throw new Error('The folder in the link is not a safe path inside the repository.');
    const at = { ...repo, ref: tree.ref || null, subdir: tree.subdir || '' }, co = path.join(staging, 'checkout' + depth);
    let commit = null, src;
    if (download) {
      fs.mkdirSync(co, { recursive: true }); await download(at, co);
      const marker = path.join(co, '.zenith-commit');
      try { commit = fs.readFileSync(marker, 'utf8').trim().slice(0, 64) || null; fs.rmSync(marker, { force: true }); } catch (e) { commit = null; }
      src = { fetch: async () => {}, finish: () => {} };
    } else { src = await gitCheckout({ ...checkout, ref: at.ref }); commit = src.commit; }
    const manifestLines = (sub) => rust.callSync('plugins.store.sparse_manifest_lines', { sub: sub || '' });
    let sub = at.subdir;
    await src.fetch(manifestLines(sub));
    const at0 = sub ? path.join(co, ...sub.split('/')) : co;
    if (!fs.existsSync(at0)) throw new Error('The folder "' + sub + '" does not exist in ' + repo.owner + '/' + repo.repo + '.');
    let identity = '', extra = null, listed = null, here = null;
    try { here = JSON.parse(fs.readFileSync(path.join(at0, 'package.json'), 'utf8')); } catch (e) {}
    const nativeHere = Boolean(here) && typeof here === 'object' && (here.zenith !== undefined || here.dsh !== undefined), market = nativeHere ? null : getClaude().readMarketplace(at0);
    if (market) {
      const plan = rust.callSync('plugins.store.plan_marketplace_pick', { market, wantPlugin: want.plugin, depth, sub });
      if (plan.action === 'choose') return { choose: plan.choose, marketplace: plan.marketplace }; if (plan.action === 'error') throw new Error(plan.error);
      identity = plan.identity; extra = plan.extra; listed = plan.listed || null;
      if (plan.action === 'github') {
        const inner = await acquire(parseRepository('https://github.com/' + plan.repo), staging, { plugin: '' }, depth + 1, { ref: plan.ref || null, subdir: plan.path || '' });
        if (inner.choose) throw new Error('"' + identity + '" points at another marketplace.'); return { ...inner, identity, extra: inner.extra || extra };
      }
      sub = plan.sub; await src.fetch(manifestLines(sub));
    }
    const base = sub ? path.join(co, ...sub.split('/')) : co;
    if (!fs.existsSync(base)) throw new Error('The plugin folder "' + sub + '" does not exist in the repository.');
    let pkg = null;
    try { pkg = JSON.parse(fs.readFileSync(path.join(base, 'package.json'), 'utf8')); } catch (e) {}
    const fetchPlan = rust.callSync('plugins.store.plan_sparse_fetch', { sub, pkg, listed });
    await src.fetch(fetchPlan.patterns); await src.finish();
    const dir = path.join(staging, 'plugin' + depth);
    fs.renameSync(base, dir); if (fetchPlan.narrow && download) pruneTo(dir, fetchPlan.narrow); return { dir, commit, repo: at, identity, extra, subdir: sub };
  }
  async function install(url, opts) {
    const want = { plugin: opts && typeof opts.plugin === 'string' ? opts.plugin.trim().slice(0, 80) : '' };
    return locked(async () => {
      let repo, id;
      try { repo = parseRepository(url); id = idFor(repo); } catch (e) { return fail(e.message); }
      if (!approve) return fail('Installation needs the user\'s explicit approval, but no approval handler is configured.');
      if (!want.plugin) {
        if (records.some((r) => r.id === id)) return fail('Plugin "' + id + '" is already installed. Remove it first to reinstall.');
        if (fs.existsSync(targetOf(id))) return fail('Plugin folder already exists: ' + id);
      }
      fs.mkdirSync(root, { recursive: true });
      if (!want.plugin && (typeof options.fetchMcp === 'function' || !download) && !(repo.ref && repo.ref.includes('/'))) {
        const mcp = await readMcp(repo, options.fetchMcp);
        if (mcp) return installMcp(repo, id, mcp);
      }
      const staging = fs.mkdtempSync(path.join(root, '.staging-'));
      try {
        progress(report, 'Downloading ' + repo.owner + '/' + repo.repo + '…');
        const got = await acquire(repo, staging, want, 0, null);
        if (got.choose) return fail('This is a plugin marketplace' + (got.marketplace ? ' (' + got.marketplace + ')' : '') + ' with ' + got.choose.length + ' plugins; choose one to install.', { choose: got.choose, marketplace: got.marketplace });
        id = idFor(repo, got.identity || got.subdir || ''); if (records.some((r) => r.id === id)) return fail('Plugin "' + id + '" is already installed. Remove it first to reinstall.');
        const target = targetOf(id);
        if (fs.existsSync(target)) return fail('Plugin folder already exists: ' + id);
        const dest = got.dir, commit = got.commit;
        progress(report, 'Checking plugin files…');
        let shippedModules = null;
        try { shippedModules = fs.lstatSync(path.join(dest, 'node_modules')); } catch (e) {}
        if (shippedModules) throw new Error('Repository ships a node_modules folder; plugins must declare dependencies in package.json instead of bundling them.');
        const info = inspectPackage(dest, got.extra), tree = inspectTree(dest), deps = Object.keys(info.dependencies);
        const { record, infoForUser } = rust.callSync('plugins.store.build_install_payload', {
          id, repo, commit, target, info, identity: got.identity || '', subdir: got.subdir || '', extra: got.extra || null, warning: WARNING,
        });
        const denied = await askApproval(infoForUser);
        if (denied) return fail(denied);
        if (deps.length) { progress(report, 'Installing runtime dependencies (scripts disabled)…'); await nativeAcquire('dependencies', { dependencies: info.dependencies, destination: dest, staging, executable: process.execPath, isElectron: Boolean(process.versions.electron) }); }
        if (fs.existsSync(target)) throw new Error('Plugin folder appeared during install: ' + id); progress(report, 'Installing plugin…'); fs.renameSync(dest, target); records.push(record); save();
        if (record.enabled && activate) {
          progress(report, 'Starting plugin…');
          try { warnOf(record, await activate(clone(record))); } catch (e) {
            record.status = 'error'; record.enabled = true; record.error = 'Plugin installed but did not start: ' + (e && e.message ? e.message : String(e));
            save(); call(changed); return fail(record.error, { record: clone(record) });
          }
          save();
        }
        call(changed); return { ok: true, record: clone(record), files: tree.files };
      } catch (e) { return fail(e && e.message ? e.message : String(e)); }
      finally { try { removeTree(staging); } catch (e) {} }
    });
  }
  async function remove(id) {
    return locked(async () => {
      const rec = records.find((r) => r.id === id);
      if (!rec) return fail('No such plugin: ' + String(id));
      if (rec.enabled && deactivate) {
        try { await deactivate(id); } catch (e) { if (rec.status !== 'error') return fail('Plugin could not be stopped, so it was not removed: ' + (e && e.message ? e.message : String(e))); }
      }
      const target = targetOf(rec.id);
      if (path.dirname(target) !== root || !rust.callSync('plugins.store.is_safe_plugin_id', { id: rec.id })) return fail('Refusing to remove an unsafe plugin directory.');
      if (!rec.capabilities.includes('mcp')) { try { removeTree(target); } catch (e) { return fail('Plugin folder could not be removed: ' + e.message); } }
      records = records.filter((r) => r.id !== rec.id); save(); progress(report, 'Removed ' + rec.name); call(changed); return { ok: true, id: rec.id };
    });
  }
  async function toggle(id, on) {
    return locked(async () => {
      const want = on === true, rec = records.find((r) => r.id === id);
      if (!rec) return fail('No such plugin: ' + String(id)); if (rec.enabled === want && rec.status !== 'error') return { ok: true, record: clone(rec) };
      if (!want) {
        if (rec.enabled && deactivate && rec.status !== 'error') {
          try { await deactivate(rec.id); } catch (e) { return fail('Plugin could not be stopped, so it stays enabled: ' + (e && e.message ? e.message : String(e))); }
        }
        rec.enabled = false; rec.status = 'disabled'; rec.error = null;
      } else {
        if (verify(rec)) { save(); call(changed); return fail(rec.error, { record: clone(rec) }); }
        rec.enabled = true; rec.status = 'enabled'; rec.error = null;
        if (activate) {
          try { warnOf(rec, await activate(clone(rec), { interactive: true })); } catch (e) {
            rec.status = 'error'; rec.error = 'Plugin did not start: ' + (e && e.message ? e.message : String(e)); save(); call(changed); return fail(rec.error, { record: clone(rec) });
          }
        }
      }
      save(); call(changed); return { ok: true, record: clone(rec) };
    });
  }
  const fileOp = (op, id, rel, content) => {
    const rec = recordOf(id);
    if (!rec) return fail('No plugin with id "' + String(id) + '". Use plugin_list.');
    try { return rust.callSync(op, { root, id: rec.id, name: rec.name, capabilities: rec.capabilities, rel: String(rel || ''), ...(content !== undefined ? { content: typeof content === 'string' ? content : String(content == null ? '' : content) } : {}) }); }
    catch (e) { return fail(e.message); }
  };
  async function reload(id) {
    return locked(async () => {
      const rec = recordOf(id);
      if (!rec) return fail('No plugin with id "' + String(id) + '". Use plugin_list.');
      if (rec.capabilities.includes('mcp')) return fail('"' + rec.name + '" is an MCP server; there are no files to reload. Reconnect it by toggling it off and on.');
      if (rec.enabled && deactivate) { try { await deactivate(rec.id); } catch (e) { return fail('The plugin could not be stopped before reloading: ' + (e && e.message ? e.message : String(e))); } }
      if (verify(rec)) { save(); call(changed); return fail(rec.error); }
      rec.status = rec.enabled ? 'enabled' : 'disabled'; rec.error = null;
      if (rec.enabled && activate) {
        try { warnOf(rec, await activate(clone(rec))); } catch (e) { rec.status = 'error'; rec.error = 'Plugin did not start after reload: ' + (e && e.message ? e.message : String(e)); }
      }
      save(); call(changed); return rec.status === 'error' ? fail(rec.error, { record: clone(rec) }) : { ok: true, record: clone(rec) };
    });
  }
  async function connectMcp(input) {
    return locked(async () => {
      const title = input && typeof input.title === 'string' ? input.title : '', description = input && typeof input.description === 'string' ? input.description : '';
      let payload;
      try {
        if (input && typeof input.endpoint === 'string' && input.endpoint.trim()) {
          const m = require('./mcp-client.cjs'), url = m.checkEndpoint(input.endpoint), headers = m.checkHeaders(input.headers);
          payload = rust.callSync('plugins.store.build_mcp_record', { kind: 'remote', title, description, url, host: new URL(url).host, headers, warning: WARNING });
        } else if (input && typeof input.command === 'string' && input.command.trim()) {
          const server = rust.callSync('plugins.store.validate_local_server', { input: input || {} });
          payload = rust.callSync('plugins.store.build_mcp_record', { kind: 'local', title, description, server, warning: WARNING });
        } else {
          const parsed = rust.callSync('plugins.store.validate_npm_mcp', { input: input || {} });
          payload = rust.callSync('plugins.store.build_mcp_record', { kind: 'npm', title, description, parsed, warning: WARNING });
        }
      } catch (e) { return fail(e.message); }
      const { record, infoForUser } = payload;
      if (records.some((r) => r.id === record.id)) return fail('MCP server "' + record.name + '" is already connected.');
      if (!approve) return fail('Connecting an MCP server needs the user\'s approval, but no approval handler is configured.');
      const denied = await askApproval(infoForUser, 'mcp');
      if (denied) return fail(denied); records.push(record); save();
      if (activate) {
        progress(report, 'Starting MCP server…');
        try { await activate(clone(record), { interactive: true }); } catch (e) {
          record.status = 'error'; record.error = 'MCP server connected but did not start: ' + (e && e.message ? e.message : String(e));
          save(); call(changed); return fail(record.error, { record: clone(record) });
        }
      }
      call(changed); return { ok: true, record: clone(record) };
    });
  }
  return {
    init, install, remove, toggle, connectMcp, reload,
    list: () => records.map(clone),
    enabled: () => records.filter((r) => r.enabled && r.status === 'enabled').map(clone),
    catalog: () => rust.callSync('plugins.store.project_catalog', { records }),
    readFile: (id, rel) => fileOp('plugins.store.read_plugin_file', id, rel),
    writeFile: (id, rel, content) => fileOp('plugins.store.write_plugin_file', id, rel, content),
  };
}
module.exports = { createPluginStore, parseRepository, removeTree };
