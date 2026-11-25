'use strict';

const fs = require('node:fs');
const path = require('node:path');
const rust = require('./rust-bridge.cjs');
const { asList, slug } = require('./textutil.cjs');
const { makeLogger, agentService, makeServices } = require('./plugin-dsh.cjs');
const getClaude = require('./textutil.cjs').lazy(() => require('./plugin-claude.cjs'));
let _createRequire = null, _pathToFileURL = null, _ajv = null, _semver = null, _YAML = null;
const getCreateRequire = () => (_createRequire ||= require('node:module').createRequire);
const getPathToFileURL = () => (_pathToFileURL ||= require('node:url').pathToFileURL);
const getAjv = () => (_ajv ||= new (require('ajv'))({ allErrors: true, strict: false, allowUnionTypes: true }));
const getSemver = () => (_semver ||= require('semver'));
const getYaml = () => (_YAML ||= require('yaml'));

const VERSION = '0.0.2-a';
const MAX_INSTR = 12000;
const INJECT_OK = new Set(['tools', 'skills', 'instructions', 'ui', 'agents']);

const clip = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const norm = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
const inside = (root, p) => { const a = norm(root), b = norm(p); return b === a || b.startsWith(a + path.sep); };
const safePath = (root, rel) => rust.callSync('plugins.runtime.safe_path', { root, rel: typeof rel === 'string' ? rel : '' });
const toSchema = (parameters) => rust.callSync('plugins.runtime.to_json_schema', { parameters: parameters === undefined ? null : parameters });
const serviceError = (label, service) => new Error('Plugin "' + label + '" requires DeepSeek Harness service "' + service + '", not supported by Zenith.');
const requiredInject = (inject, ok = INJECT_OK) => rust.callSync('plugins.runtime.required_inject', { inject: inject == null ? null : inject, ok: [...ok] });
const patchRows = (doc, label, ok) => rust.callSync('plugins.runtime.extract_patch_rows', { doc: doc === undefined ? null : doc, label, ok: [...ok] });

function readJson(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { return null; }
  try { return JSON.parse(raw); } catch (e) { throw new Error('Plugin package.json is not valid JSON: ' + e.message); }
}

function packageAt(dir) {
  for (let i = 0, d = dir; i < 8; i++) {
    const p = readJson(path.join(d, 'package.json'));
    if (p) return p;
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return null;
}

const typeOf = (abs) => ((packageAt(path.dirname(abs)) || {}).type === 'module' || /\.(mjs|mts)$/i.test(abs) ? 'module' : 'commonjs');
const checkEngines = (pkg, label) => {
  const range = pkg && pkg.engines && pkg.engines.zenith;
  if (range && !getSemver().satisfies(VERSION, String(range), { includePrerelease: true, loose: true })) {
    throw new Error('Plugin "' + label + '" requires Zenith ' + String(range) + ', but this is Zenith ' + VERSION + '.');
  }
};
const checkInject = (label, inject, ok = INJECT_OK) => {
  for (const name of requiredInject(inject, ok)) if (!ok.has(name)) throw serviceError(label, name);
};

function patchDoc(root, value, label, ok) {
  if (typeof value !== 'string') return patchRows(value, label, ok);
  const candidate = path.resolve(root, value.trim());
  if (inside(root, candidate) && fs.existsSync(candidate)) {
    const abs = safePath(root, value.trim());
    if (!fs.lstatSync(abs).isFile()) throw new Error('Plugin "' + label + '" patch file must be a plain file.');
    let doc;
    try { doc = getYaml().parse(fs.readFileSync(abs, 'utf8')); } catch (e) { throw new Error('Plugin "' + label + '" patch file is not valid YAML: ' + e.message); }
    return patchRows(doc, label, ok);
  }
  let doc;
  try { doc = getYaml().parse(value); } catch (e) { throw new Error('Plugin "' + label + '" dsh.bundle.patch is neither a file in the plugin nor valid YAML: ' + e.message); }
  return patchRows(doc, label, ok);
}

const builtinSkills = () => (builtinSkills.cache ||= new Set(rust.callSync('plugins.runtime.builtin_ids', { dir: rust.asarUnpacked(path.join(__dirname, 'harness', 'skills')), withFrontmatter: true })));
const knownPresets = () => (knownPresets.cache ||= new Set(rust.callSync('plugins.runtime.builtin_ids', { dir: rust.asarUnpacked(path.join(__dirname, 'harness', 'presets')), withFrontmatter: false, extra: ['idea', 'research', 'design', 'writing', 'build3d', 'logic', 'backend', 'composition', 'kritik'] })));

let esmGen = 0, esmHooked = false;
function installEsmHook() {
  if (esmHooked) return;
  esmHooked = true;
  try {
    const { registerHooks } = require('node:module');
    if (typeof registerHooks === 'function') {
      registerHooks({
        resolve(specifier, context, nextResolve) {
          const parent = context && context.parentURL;
          const gen = parent && /^file:/.test(parent) && /^\.{1,2}\//.test(specifier) ? new URL(parent).searchParams.get('zenith') : null;
          if (!gen) return nextResolve(specifier, context);
          const target = new URL(specifier, parent);
          target.searchParams.set('zenith', gen);
          return nextResolve(target.href, context);
        },
      });
    }
  } catch (e) {}
}

async function loadModule(abs, type) {
  if (type !== 'module') { delete require.cache[abs]; return require(abs); }
  installEsmHook();
  const url = getPathToFileURL()(abs);
  url.searchParams.set('zenith', String(++esmGen));
  return import(url.href);
}

function applyFn(mod, label) {
  for (const h of [mod, mod && mod.default]) {
    if (typeof h === 'function') return h;
    if (h && typeof h.apply === 'function') return (ctx, config) => h.apply(ctx, config);
  }
  throw new Error('Plugin "' + label + '" does not export function(ctx, config) or an object with apply(ctx, config).');
}
const disposeFn = (mod) => {
  const holder = mod && typeof mod.dispose === 'function' ? mod : mod && mod.default;
  return holder && typeof holder.dispose === 'function' ? () => holder.dispose() : null;
};

function createPluginRuntime(opts = {}) {
  const getRoot = typeof opts.getRoot === 'function' ? opts.getRoot : () => null;
  const dataRoot = path.resolve(String(opts.dataRoot || path.join(__dirname, '..', 'plugin-data')));
  const hostCall = typeof opts.callTool === 'function' ? opts.callTool : null;
  const emit = typeof opts.emit === 'function' ? opts.emit : () => {};
  const llmHost = opts.llm && typeof opts.llm.forPlugin === 'function' ? opts.llm : null;
  const OK = llmHost ? new Set([...INJECT_OK, 'llm']) : INJECT_OK;
  if (opts.dshHome && typeof opts.dshHome === 'string') { try { fs.mkdirSync(opts.dshHome, { recursive: true }); process.env.DSH_HOME = opts.dshHome; } catch (e) {} }

  const active = new Map(), live = new Map();
  let rev = 0;
  const bump = () => { rev++; };
  const workspace = () => { try { return getRoot() || null; } catch (e) { return null; } };
  const ready = function* () { for (const e of active.values()) if (e.ready && !e.disposed) yield e; };
  const toolName = (id, tool) => rust.callSync('plugins.runtime.tool_name', { pluginId: String(id), tool: String(tool || ''), active: Object.fromEntries(live) });
  const summary = (e) => ({ id: e.id, name: e.name || e.id, version: e.version || '', enabled: e.ready && !e.disposed });

  async function activate(record) {
    const { id, directory } = rust.callSync('plugins.runtime.validate_record_header', { record: record || null, activeIds: [...active.keys()] });
    const entry = {
      id, directory, ready: false, disposed: false, disposers: [], tools: new Map(), instructions: [], skills: [], presets: [], styles: [], script: '',
      config: record.zenithConfig && typeof record.zenithConfig === 'object' ? record.zenithConfig : null, name: '', version: '', main: null, applyFn: null,
      extra: record.extra && typeof record.extra === 'object' ? record.extra : null, servers: [], hookList: [], notes: [], kind: typeof record.kind === 'string' ? record.kind : '',
    };
    active.set(id, entry);
    try { await loadNative(entry); } catch (e) { active.delete(id); await cleanup(entry); bump(); throw e; }
    entry.ready = true; bump(); emit('plugin:changed', summary(entry));
    return id;
  }

  async function cleanup(entry) {
    if (!entry || entry.disposed) return;
    entry.disposed = true; entry.ready = false;
    for (const fn of entry.disposers.splice(0).reverse()) { try { await fn(); } catch (e) {} }
    for (const [name, owner] of live) if (owner === entry.id) live.delete(name);
    entry.tools.clear();
    emit('plugin:changed', summary(entry));
  }

  async function deactivate(id) {
    const entry = active.get(id);
    if (!entry) return false;
    active.delete(id); await cleanup(entry); bump();
    return true;
  }
  async function dispose() { for (const id of [...active.keys()]) await deactivate(id); }

  const addSkill = (entry, raw, fallbackId) => {
    const skill = rust.callSync('plugins.runtime.normalize_skill', { pluginId: entry.id, raw: raw || {}, fallbackId: String(fallbackId || ''), existingIds: entry.skills.map((s) => s.id) });
    if (skill) entry.skills.push(skill);
    return skill;
  };
  const addSkillFiles = (entry, rels) => {
    for (const item of rust.callSync('plugins.runtime.scan_markdown_tree', { root: entry.directory, rels: asList(rels) })) {
      const skill = addSkill(entry, { ...item.head, body: item.body }, item.fallback);
      if (skill) skill.file = item.rel;
    }
  };
  const addPreset = (entry, raw, fallbackId) => {
    const preset = rust.callSync('plugins.runtime.normalize_preset', {
      pluginId: entry.id, raw: raw || {}, fallbackId: String(fallbackId || ''),
      ownSkills: entry.skills.map((s) => s.id), builtinSkills: [...builtinSkills()], existingIds: entry.presets.map((p) => p.id),
    });
    if (preset) entry.presets.push(preset);
  };
  const addPresetFiles = (entry, rels) => {
    for (const item of rust.callSync('plugins.runtime.scan_markdown_tree', { root: entry.directory, rels: asList(rels) })) addPreset(entry, { ...item.head, body: item.body }, item.fallback);
  };
  const linkPresetDeps = (entry) => {
    entry.presets = rust.callSync('plugins.runtime.link_presets', { pluginId: entry.id, presets: entry.presets, knownPresets: [...knownPresets()] });
  };
  const addAssets = (entry, field, rels, kind) => {
    const list = asList(rels);
    if (list.length) entry[field].push(...rust.callSync('plugins.runtime.read_assets', { root: entry.directory, rels: list, kind }));
  };

  function resolveMain(entry, pkg, zenith, row) {
    if (row && row.name && row.name !== (pkg && pkg.name)) {
      let found;
      try { found = getCreateRequire()(path.join(entry.directory, 'package.json')).resolve(row.name); }
      catch (e) { throw new Error('Plugin "' + entry.id + '" bundle row "' + row.name + '" cannot be resolved.'); }
      if (!inside(entry.directory, found) && !/[\\/]node_modules[\\/]/.test(found)) throw new Error('Plugin "' + entry.id + '" bundle row "' + row.name + '" resolves outside the plugin.');
      return found;
    }
    const main = typeof zenith.main === 'string' && zenith.main.trim() ? zenith.main : pkg && typeof pkg.main === 'string' ? pkg.main : '';
    return main ? safePath(entry.directory, main) : null;
  }

  function loadClaude(entry) {
    const found = getClaude().readPlugin(entry.directory, entry.extra);
    if (!found) return false;
    const adapted = rust.callSync('plugins.runtime.adapt_claude', { pluginId: entry.id, found, builtinSkills: [...builtinSkills()] });
    Object.assign(entry, { name: adapted.name, version: adapted.version, servers: adapted.servers, hookList: adapted.hookList });
    entry.skills.push(...adapted.skills); entry.presets.push(...adapted.presets); linkPresetDeps(entry); entry.notes.push(...adapted.notes);
    return true;
  }

  function makeContext(entry, config) {
    const dataDir = path.join(dataRoot, slug(entry.id) || 'plugin');
    if (!inside(dataRoot, dataDir)) throw new Error('Plugin "' + entry.id + '" has an unsafe id for its data folder.');
    fs.mkdirSync(dataDir, { recursive: true });
    const listeners = new Map();
    const guard = (what) => { if (entry.disposed) throw new Error('Plugin "' + entry.id + '" is no longer active; it cannot ' + what + '.'); };
    const subscribe = (add, remove) => {
      if (entry.disposed) return () => {};
      add(); bump();
      let off = false;
      return () => { if (off) return; off = true; remove(); if (!entry.disposed) bump(); };
    };
    const arrSub = (arr, item) => subscribe(() => arr.push(item), () => { const i = arr.indexOf(item); if (i >= 0) arr.splice(i, 1); });
    return {
      id: entry.id, root: entry.directory, workspace: workspace(), dataDir, config: config && typeof config === 'object' ? config : {},
      logger: makeLogger(entry.id), agents: agentService((def) => registerTool(entry, def)),
      tools: { register: (def) => { guard('register a tool'); return registerTool(entry, def); } },
      instructions: { add: (text) => { const s = clip(typeof text === 'string' ? text.trim() : '', MAX_INSTR); return s ? arrSub(entry.instructions, s) : () => {}; } },
      skills: { register: (skill) => { guard('register a skill'); const a = addSkill(entry, skill && typeof skill === 'object' ? skill : {}, 'skill'); return a ? subscribe(() => {}, () => { const i = entry.skills.indexOf(a); if (i >= 0) entry.skills.splice(i, 1); }) : () => {}; } },
      ui: {
        addStyle: (css) => (typeof css === 'string' && css.trim() ? arrSub(entry.styles, css) : () => {}),
        mount: (source) => { guard('mount UI'); entry.script = String(source == null ? '' : source).trim(); bump(); },
      },
      ...makeServices({
        id: entry.id, name: entry.name || entry.id, llm: llmHost ? llmHost.forPlugin(entry.id, entry.name || entry.id) : null,
        onDispose: (fn) => { if (!entry.disposed) entry.disposers.push(fn); },
        missing: (names) => { const note = 'Parts of it need ' + names.join(', ') + ', which Zenith does not provide; those parts stay off.'; if (!entry.notes.includes(note)) entry.notes.push(note); },
      }),
      onDispose: (fn) => { if (typeof fn === 'function' && !entry.disposed) entry.disposers.push(fn); },
      effect: (fn) => { if (typeof fn === 'function' && !entry.disposed) { const off = fn(); if (typeof off === 'function') entry.disposers.push(off); } },
      on: (event, fn) => {
        if (typeof event !== 'string' || typeof fn !== 'function' || entry.disposed) return () => {};
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(fn);
        return () => { const set = listeners.get(event); if (set) set.delete(fn); };
      },
      emit: (event, ...args) => { for (const fn of listeners.get(event) || []) { try { fn(...args); } catch (e) {} } try { emit(event, ...args); } catch (e) {} },
      plugin: async (child, childConfig) => {
        guard('start a child plugin');
        const cfg = childConfig && typeof childConfig === 'object' ? childConfig : {};
        if (typeof child === 'string') {
          const other = active.get(child);
          if (!other || !other.applyFn) throw new Error('Plugin "' + entry.id + '" asks for a plugin that is not active: ' + child);
          const off = await other.applyFn(makeContext(other, cfg), cfg);
          if (typeof off === 'function') entry.disposers.push(off);
          return () => {};
        }
        if (typeof child === 'function' || (child && typeof child.apply === 'function' && !child.directory)) {
          const fn = typeof child === 'function' ? child : (ctx, c) => child.apply(ctx, c);
          const off = await fn(makeContext(entry, cfg), cfg);
          if (typeof off === 'function') entry.disposers.push(off);
          if (child && typeof child.dispose === 'function') entry.disposers.push(() => child.dispose());
          return () => {};
        }
        if (!child || typeof child !== 'object') throw new Error('A child plugin must be a record, an apply function or an object with apply(ctx, config).');
        const id = await activate({ ...child, zenithConfig: cfg });
        entry.disposers.push(() => deactivate(id));
        return () => deactivate(id);
      },
      callTool: (agent, name, args, signal) => Promise.resolve(hostCall ? hostCall(agent, name, args, signal) : { error: 'No tool host is available to plugins.' }),
    };
  }

  function registerTool(entry, def) {
    if (entry.disposed) throw new Error('Plugin "' + entry.id + '" is no longer active; it cannot register a tool.');
    if (!def || typeof def !== 'object') throw new Error('A plugin tool definition must be an object.');
    if (typeof def.execute !== 'function') throw new Error('Plugin tool "' + String(def.name || '') + '" needs an execute function.');
    const name = toolName(entry.id, def.name), parameters = toSchema(def.parameters);
    let validate;
    try { validate = getAjv().compile(parameters); } catch (e) { throw new Error('Plugin tool "' + name + '" has an invalid parameter schema: ' + e.message); }
    const tool = { name, description: clip(String(def.description || ''), 2000), parameters, validate, execute: def.execute, readOnly: def.readOnly === true, output: def.output };
    entry.tools.set(name, tool); live.set(name, entry.id); bump();
    return () => {
      if (entry.tools.get(name) === tool) entry.tools.delete(name);
      if (live.get(name) === entry.id) live.delete(name);
      if (!entry.disposed) bump();
    };
  }

  async function runTool(entry, tool, agent, args, signal) {
    if (signal && signal.aborted) return { error: 'The call was stopped.' };
    if (!tool.validate) {
      try { tool.validate = getAjv().compile(tool.parameters); } catch (e) { return { error: 'Plugin tool "' + tool.name + '" has an invalid schema: ' + e.message }; }
    }
    if (!tool.validate(args)) return { error: 'Invalid arguments for ' + tool.name + ': ' + (tool.validate.errors || []).map((e) => (e.instancePath || '/') + ' ' + e.message).join('; ') };
    try { const r = await tool.execute(args, { agent, signal, workspace: workspace(), plugin: entry.id, config: (entry.config || {}) }); return r === undefined ? null : r; }
    catch (e) { return { error: (e && e.message) || 'The plugin tool failed.' }; }
  }

  async function applyNative(entry, mod, config) {
    checkInject(entry.id, (mod && mod.inject) || (mod && mod.default && mod.default.inject), OK);
    const effective = config && typeof config === 'object' ? config : {}, fn = applyFn(mod, entry.id);
    const off = await fn(makeContext(entry, effective), effective);
    if (typeof off === 'function') entry.disposers.push(off);
    const off2 = disposeFn(mod);
    if (off2) entry.disposers.push(off2);
    entry.applyFn = (ctx, cfg) => fn(ctx, cfg || {});
  }

  async function loadNative(entry) {
    const pkg = readJson(path.join(entry.directory, 'package.json'));
    checkEngines(pkg, entry.id);
    const man = rust.callSync('plugins.runtime.check_native_manifest', { pkg: pkg || null, entryId: entry.id, okServices: [...OK] });
    entry.name = man.name || ''; entry.version = man.version || '';
    if (man.tryClaude) { loadClaude(entry); return; }
    const d = (pkg && pkg.dsh) || {}, z = man.z || {};
    if (d.client && !z.renderer) {
      if (z.main || (pkg && pkg.main) || (d.bundle && d.bundle.patch !== undefined)) entry.notes.push('Its browser UI (settings page, dashboard) is not shown in Zenith.');
      else throw new Error('Plugin "' + entry.id + '" ships a React/Vue dsh.client UI, which Zenith does not render. Supply zenith.renderer (a function(api) UI script) or use a plugin without a client.');
    }
    if (man.unsupportedInject && man.unsupportedInject.length) throw serviceError(entry.id, man.unsupportedInject.join(', '));
    addSkillFiles(entry, z.skills); addPresetFiles(entry, z.presets); linkPresetDeps(entry);
    addAssets(entry, 'instructions', z.instructions, 'instructions');
    addAssets(entry, 'styles', z.styles, 'styles');
    if (z.renderer !== undefined) {
      if (typeof z.renderer !== 'string' || !z.renderer.trim()) throw new Error('Plugin "' + entry.id + '" has an empty renderer.');
      entry.script = rust.callSync('plugins.runtime.read_assets', { root: entry.directory, rels: [z.renderer], kind: 'renderer' })[0] || '';
    }
    const patch = d.bundle && d.bundle.patch !== undefined ? d.bundle.patch : d.patch;
    const rows = patch === undefined ? null : patchDoc(entry.directory, patch, entry.id, OK);
    const baseConfig = z.config && typeof z.config === 'object' ? z.config : {};
    const apply = async (config, row) => {
      const main = resolveMain(entry, pkg, z, row);
      if (!main) return;
      const type = typeOf(main);
      if (type !== 'module') for (const k of Object.keys(require.cache)) if (inside(entry.directory, k)) delete require.cache[k];
      await applyNative(entry, await loadModule(main, type), config);
      entry.main = main;
    };
    if (rows) {
      for (const r of rows) {
        if (r.disabled) continue;
        const unsupported = r.required.filter((x) => !OK.has(x));
        if (unsupported.length) throw serviceError(entry.id, unsupported.join(', '));
        await apply({ ...baseConfig, ...(entry.config || {}), ...r.config, ...(d.bundle ? { distribution: 'managed' } : {}) }, r);
      }
      return;
    }
    if (man.hasDshTools && !resolveMain(entry, pkg, z, null)) {
      throw new Error('Plugin "' + entry.id + '" declares tools through dsh.tools, a DeepSeek Harness format Zenith does not load. Ship a zenith.main (or a dsh bundle entry) that registers tools with ctx.tools.register.');
    }
    await apply({ ...baseConfig, ...(entry.config || {}) }, null);
  }

  return {
    activate, deactivate, dispose, revision: () => rev,
    defs: ({ plan = false } = {}) => [...ready()].flatMap((e) => [...e.tools.values()].filter((t) => !plan || t.readOnly).map((t) => ({ name: t.name, description: t.description, parameters: t.parameters, readOnly: t.readOnly }))),
    call: async (agent, name, args, signal) => {
      for (const e of ready()) { const t = e.tools.get(String(name || '')); if (t) return runTool(e, t, agent, args && typeof args === 'object' ? args : {}, signal); }
      return { error: 'This plugin tool is not active: ' + String(name || '') + '.' };
    },
    instructions: () => rust.callSync('plugins.runtime.instructions', { entries: [...ready()].map((e) => ({ id: e.id, tools: [...e.tools.keys()], instructions: e.instructions, skills: e.skills })) }),
    contributions: () => rust.callSync('plugins.runtime.contributions', { entries: [...ready()].map((e) => ({ skills: e.skills, presets: e.presets })), builtinSkills: [...builtinSkills()] }),
    ui: () => [...ready()].filter((e) => e.styles.length || e.script).map((e) => ({ id: e.id, styles: e.styles.slice(), script: e.script || '' })),
    mcpServers: (id) => { const e = active.get(String(id)); return e ? e.servers.map((sv) => ({ name: sv.name, ...getClaude().launch(sv, e.directory) })) : []; },
    hookList: () => [...active.values()].filter((e) => e.ready && !e.disposed && e.hookList.length).flatMap((e) => e.hookList.map((h) => ({ plugin: e.id, root: e.directory, ...h }))),
    notes: (id) => { const e = active.get(String(id)); return e ? e.notes.slice() : []; },
    isActive: (id) => { const e = active.get(String(id)); return Boolean(e && e.ready && !e.disposed); },
    list: () => [...active.values()].map(summary),
  };
}

module.exports = { createPluginRuntime, VERSION, toSchema };
