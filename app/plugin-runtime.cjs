'use strict';

// Plugin runtime: activates installed plugins into one live registry and answers what they add —
// tools, instructions, skills, presets and UI. Nothing survives a disable or a failed activation.
// Plugin code is trusted code, not sandboxed.
//
// Native manifest (package.json): zenith { main, skills, presets, instructions, styles, renderer, config }.
// DeepSeek Harness bundles are adapted: only dsh.bundle.patch inserts apply; services and renderer
// clients Zenith cannot honour are refused explicitly, never silently.

const fs = require('node:fs');
const path = require('node:path');
const cryptoMod = require('./textutil.cjs').lazy(() => require('node:crypto'));
let _createRequire = null;
const getCreateRequire = () => (_createRequire ||= require('node:module').createRequire);
let _pathToFileURL = null;
const getPathToFileURL = () => (_pathToFileURL ||= require('node:url').pathToFileURL);
let _ajv = null;
const getAjv = () => {
  if (!_ajv) {
    const Ajv = require('ajv');
    _ajv = new Ajv({ allErrors: true, strict: false, allowUnionTypes: true });
  }
  return _ajv;
};
let _semver = null;
const getSemver = () => (_semver ||= require('semver'));
let _YAML = null;
const getYaml = () => (_YAML ||= require('yaml'));
const { makeLogger, agentService, makeServices } = require('./plugin-dsh.cjs');
const getClaude = require('./textutil.cjs').lazy(() => require('./plugin-claude.cjs'));

const VERSION = '0.0.2-a';
const MAX_INSTRUCTIONS = 16000, MAX_INSTR = 12000, MAX_BODY = 12000, MAX_SKILL_TEXT = 2500, MAX_CLAUDE_BODY = 40000;
const LEVELS = ['low', 'medium', 'high'], EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const PHASES = ['concept', 'research', 'design', 'build', 'compose', 'review'];
const NATIVE_TOOLS = new Set(['read', 'write', 'edit', 'list', 'glob', 'grep', 'shell', 'job_output', 'job_kill',
  'page_check', 'page_audit', 'web_search', 'web_fetch', 'image_search', 'todo_write', 'goal_update']);
const INJECT_OK = new Set(['tools', 'skills', 'instructions', 'ui', 'agents']);   // plus 'llm' when the host has the llm service
const PATCH_WRAPPERS = new Set(['patch', 'patches', 'bundle', 'bundles', 'plugins', 'bundlePatch', 'entries', 'version', 'name', 'description']);
const PATCH_OPS = new Set(['replace', 'remove', 'update', 'delete', 'move', 'copy', 'register', 'unregister', 'enable', 'disable', 'hooks']);

const clip = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const norm = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
const inside = (root, p) => { const a = norm(root), b = norm(p); return b === a || b.startsWith(a + path.sep); };
const { asList, slug } = require('./textutil.cjs');
const flag = (v, dflt) => (v === undefined ? dflt : v === true || /^(true|yes|1)$/i.test(String(v).trim()));
const lowerList = (v) => asList(v).flatMap((x) => x.split(',')).map((x) => slug(x)).filter(Boolean);
const flat = (v) => (Array.isArray(v) ? v : []).map((x) => String(x).toLowerCase());

// A plugin's own files only: relative, inside its folder, no links.
function safePath(root, rel) {
  if (typeof rel !== 'string' || !rel.trim()) throw new Error('A plugin file path must be a non-empty string.');
  if (path.isAbsolute(rel)) throw new Error('Plugin path "' + rel + '" must be relative to the plugin folder.');
  const abs = path.resolve(root, rel);
  if (!inside(root, abs)) throw new Error('Plugin path "' + rel + '" leaves the plugin folder.');
  let st;
  try { st = fs.lstatSync(abs); } catch (e) { throw new Error('Plugin path "' + rel + '" does not exist.'); }
  if (st.isSymbolicLink()) throw new Error('Plugin path "' + rel + '" is a symbolic link, which is not allowed.');
  if (!inside(root, fs.realpathSync(abs))) throw new Error('Plugin path "' + rel + '" leaves the plugin folder.');
  return fs.realpathSync(abs);
}

function walk(dir, out) {
  let names;
  try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  names.sort((a, b) => a.name.localeCompare(b.name));
  for (const d of names) {
    if (out.length >= 300) return out;
    if (d.isSymbolicLink() || d.name === 'node_modules' || d.name === '.git') continue;
    const p = path.join(dir, d.name);
    if (d.isDirectory()) walk(p, out);
    else if (d.isFile() && /\.md$/i.test(d.name)) out.push(p);
  }
  return out;
}

function markdownFiles(root, entries) {
  const out = [];
  for (const rel of asList(entries)) {
    const abs = safePath(root, rel);
    if (fs.lstatSync(abs).isDirectory()) walk(abs, out);
    else if (/\.md$/i.test(abs)) out.push(abs);
    else throw new Error('Plugin path "' + rel + '" must be a Markdown file or a folder.');
  }
  return [...new Set(out)];
}

function frontmatter(text) {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(String(text));
  if (!m) return { head: {}, body: String(text).trim() };
  const head = {};
  for (const line of m[1].split(/\r?\n/)) {
    const k = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (k) head[k[1].toLowerCase()] = k[2].trim().replace(/^["']|["']$/g, '');
  }
  return { head, body: m[2].trim() };
}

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
const serviceError = (label, service) => new Error('Plugin "' + label + '" requires DeepSeek Harness service "' + service + '", not supported by Zenith.');

function checkEngines(pkg, label) {
  const range = pkg && pkg.engines && pkg.engines.zenith;
  if (!range) return;
  if (!getSemver().satisfies(VERSION, String(range), { includePrerelease: true, loose: true })) {
    throw new Error('Plugin "' + label + '" requires Zenith ' + String(range) + ', but this is Zenith ' + VERSION + '.');
  }
}

// Cordis inject: an array, a map, or { required, optional }. Only tools, skills, instructions and ui exist here.
function requiredInject(inject, ok = INJECT_OK) {
  if (inject && typeof inject === 'object' && !Array.isArray(inject) && (inject.required || inject.optional)) {
    return (Array.isArray(inject.required) ? inject.required : []).map((raw) => {
      const name = typeof raw === 'string' ? raw : raw && (raw.name || raw.service || raw.id);
      if (name == null) throw new Error('An injected service has no name.');
      return String(name).toLowerCase();
    });
  }
  const pairs = Array.isArray(inject) ? inject.map((k) => [k, true]) : Object.entries(inject || {});
  return pairs.filter(([name, value]) => {
    if (ok.has(String(name).toLowerCase()) || value === false) return false;
    return value === true || typeof value === 'string' || (value && typeof value === 'object' && value.required !== false);
  }).map(([name]) => String(name).toLowerCase());
}

function checkInject(label, inject, ok = INJECT_OK) {
  for (const name of requiredInject(inject, ok)) if (!ok.has(name)) throw serviceError(label, name);
}

// A plugin whose only part is a React/Vue client has nothing Zenith can run. One that also has a host entry
// (code, or a bundle that mounts it) works without its browser UI; the entry records that it is missing.
function checkClient(dsh, zenith, label, hasHost, entry) {
  if (dsh && dsh.client && !(zenith && zenith.renderer)) {
    if (hasHost) { if (entry) entry.notes.push('Its browser UI (settings page, dashboard) is not shown in Zenith.'); return; }
    throw new Error('Plugin "' + label + '" ships a React/Vue dsh.client UI, which Zenith does not render. Supply zenith.renderer (a function(api) UI script) or use a plugin without a client.');
  }
}

function patchOp(key, label) {
  if (/service/i.test(key)) throw serviceError(label, key);
  throw new Error('Plugin "' + label + '" uses the DeepSeek Harness patch operation "' + key + '", which Zenith does not support. Only insert is applied.');
}

// dsh.bundle.patch: a YAML string, a path to a YAML file, or a parsed document. Only "insert" is honoured.
function patchRows(doc, label, ok) {
  const rows = [];
  const visit = (node, depth) => {
    if (depth > 8) throw new Error('Plugin "' + label + '" has a dsh.bundle.patch nested too deeply.');
    if (node == null) return;
    if (Array.isArray(node)) return node.forEach((n) => visit(n, depth + 1));
    if (typeof node !== 'object') throw new Error('Plugin "' + label + '" has an invalid dsh.bundle.patch: expected mappings.');
    if ('insert' in node) {
      const list = Array.isArray(node.insert) ? node.insert : [node.insert];
      if (!list.length || list.some((r) => !r || typeof r !== 'object' || Array.isArray(r))) throw new Error('Plugin "' + label + '" has an empty dsh.bundle.patch insert.');
      for (const r of list) rows.push(patchRow(r, label, ok));
      for (const key of Object.keys(node)) if (key !== 'insert') patchOp(key, label);
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (PATCH_WRAPPERS.has(key)) visit(value, depth + 1);
      else patchOp(key, label);
    }
  };
  visit(doc, 0);
  if (!rows.length) throw new Error('Plugin "' + label + '" has a dsh.bundle.patch with no insert rows.');
  return rows;
}

function patchRow(r, label, ok) {
  checkInject(label, r.inject || r.services || r.service, ok);
  if (r.services || r.service) throw serviceError(label, String(r.services || r.service));
  for (const key of Object.keys(r)) {
    if (!['id', 'name', 'config', 'disabled', 'inject', 'services', 'service', 'description'].includes(key) && PATCH_OPS.has(key)) patchOp(key, label);
  }
  return {
    id: r.id == null ? '' : String(r.id),
    name: typeof r.name === 'string' ? r.name.trim() : '',
    config: r.config && typeof r.config === 'object' ? r.config : {},
    disabled: r.disabled === true,
    required: r.inject && typeof r.inject === 'object' && !Array.isArray(r.inject) ? flat(r.inject.required) : [],
  };
}

function patchDoc(root, value, label, ok) {
  if (typeof value === 'string') {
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
  return patchRows(value, label, ok);
}

// A JSON schema is copied; a DSH property map is converted (required: true per property becomes a required list).
function toSchema(parameters) {
  if (parameters == null) return { type: 'object', properties: {}, additionalProperties: false };
  if (typeof parameters !== 'object' || Array.isArray(parameters)) throw new Error('Tool parameters must be a JSON schema or a property map.');
  if (parameters.type || parameters.properties || parameters.anyOf || parameters.oneOf || parameters.allOf || parameters.$ref) {
    return JSON.parse(JSON.stringify(parameters));
  }
  const properties = {}, required = [];
  for (const [key, value] of Object.entries(parameters)) {
    if (!/^[A-Za-z_$][\w$.-]*$/.test(key)) throw new Error('Invalid tool parameter name "' + key + '".');
    if (value === true) { properties[key] = {}; required.push(key); continue; }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Tool parameter "' + key + '" must be a schema object.');
    const { required: req, ...schema } = value;
    properties[key] = schema;
    if (req === true) required.push(key);
  }
  const out = { type: 'object', properties };
  if (required.length) out.required = required;
  out.additionalProperties = false;
  return out;
}

function builtinSkills() {
  if (!builtinSkills.cache) {
    const ids = new Set();
    let names = [];
    try { names = fs.readdirSync(path.join(__dirname, 'harness', 'skills')); } catch (e) {}
    for (const n of names) {
      if (!/\.md$/i.test(n)) continue;
      const { head } = frontmatter(fs.readFileSync(path.join(__dirname, 'harness', 'skills', n), 'utf8'));
      const id = slug(head.id || head.name || n.slice(0, -3));
      if (id) ids.add(id);
    }
    builtinSkills.cache = ids;
  }
  return builtinSkills.cache;
}

function knownPresets() {
  if (!knownPresets.cache) {
    const ids = new Set(['idea', 'research', 'design', 'writing', 'build3d', 'logic', 'backend', 'composition', 'kritik']);
    let names = [];
    try { names = fs.readdirSync(path.join(__dirname, 'harness', 'presets')); } catch (e) {}
    for (const n of names) if (/\.md$/i.test(n)) ids.add(slug(n.slice(0, -3)));
    knownPresets.cache = ids;
  }
  return knownPresets.cache;
}

function clearRequireCache(root) {
  for (const key of Object.keys(require.cache)) if (inside(root, key)) delete require.cache[key];
}

let esmGen = 0, esmHooked = false;
// ESM offers no cache clear: entry URLs carry a generation tag and relative imports inherit it, so a
// re-enabled plugin loads its own graph fresh.
function installEsmHook() {
  if (esmHooked) return;
  esmHooked = true;
  try {
    const { registerHooks } = require('node:module');
    if (typeof registerHooks !== 'function') return;
    registerHooks({
      resolve(specifier, context, nextResolve) {
        const parent = context && context.parentURL;
        if (!parent || !/^file:/.test(parent) || !/^\.{1,2}\//.test(specifier)) return nextResolve(specifier, context);
        const gen = new URL(parent).searchParams.get('zenith');
        if (!gen) return nextResolve(specifier, context);
        const target = new URL(specifier, parent);
        target.searchParams.set('zenith', gen);
        return nextResolve(target.href, context);
      },
    });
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
  if (typeof mod === 'function') return mod;
  if (mod && typeof mod.apply === 'function') return (ctx, config) => mod.apply(ctx, config);
  const dflt = mod && mod.default;
  if (typeof dflt === 'function') return dflt;
  if (dflt && typeof dflt.apply === 'function') return (ctx, config) => dflt.apply(ctx, config);
  throw new Error('Plugin "' + label + '" does not export function(ctx, config) or an object with apply(ctx, config).');
}

function disposeFn(mod) {
  const holder = mod && typeof mod.dispose === 'function' ? mod : mod && mod.default;
  return holder && typeof holder.dispose === 'function' ? () => holder.dispose() : null;
}

/* ---------- the runtime ---------- */

function createPluginRuntime(opts = {}) {
  const getRoot = typeof opts.getRoot === 'function' ? opts.getRoot : () => null;
  const dataRoot = path.resolve(String(opts.dataRoot || path.join(__dirname, '..', 'plugin-data')));
  const hostCall = typeof opts.callTool === 'function' ? opts.callTool : null;
  const emit = typeof opts.emit === 'function' ? opts.emit : () => {};
  const llmHost = opts.llm && typeof opts.llm.forPlugin === 'function' ? opts.llm : null;
  const OK = llmHost ? new Set([...INJECT_OK, 'llm']) : INJECT_OK;
  // dsh plugins keep their files under DSH_HOME (default ~/.dsh, where DeepSeek Harness lives): give them a folder of ours.
  if (opts.dshHome && typeof opts.dshHome === 'string') { try { fs.mkdirSync(opts.dshHome, { recursive: true }); process.env.DSH_HOME = opts.dshHome; } catch (e) { /* the plugin falls back to its default */ } }

  const active = new Map();      // record.id -> entry; entry.ready marks a finished activation
  const live = new Map();        // tool name -> plugin id
  let rev = 0;

  const bump = () => { rev++; };
  const workspace = () => { try { return getRoot() || null; } catch (e) { return null; } };
  const ready = function* () { for (const e of active.values()) if (e.ready && !e.disposed) yield e; };

  function recordOf(record) {
    if (!record || typeof record !== 'object') throw new Error('A plugin record is required.');
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    if (!id || id.length > 120 || !/^[A-Za-z0-9][\w./-]*$/.test(id) || id.split('/').some((x) => x === '.' || x === '..')) throw new Error('A plugin record needs a plain, unique id.');
    if (active.has(id)) throw new Error('Plugin "' + id + '" is already active.');
    const directory = typeof record.directory === 'string' ? record.directory.trim() : '';
    if (!directory) throw new Error('Plugin "' + id + '" has no directory.');
    let root;
    try { root = fs.realpathSync(path.resolve(directory)); } catch (e) { throw new Error('Plugin "' + id + '" has no readable directory.'); }
    if (!fs.statSync(root).isDirectory()) throw new Error('Plugin "' + id + '" directory is not a folder.');
    return { id, directory: root };
  }

  // plugin_<plugin>_<tool>, at most 64 chars. A long plugin id is shortened and hashed, so the tool's
  // own suffix stays and two tools of one plugin never collide.
  function toolName(id, tool) {
    const hash = (s) => cryptoMod().createHash('sha1').update(String(s)).digest('hex').slice(0, 5);
    let name = String(tool || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
    if (!name) throw new Error('A plugin tool needs a name.');
    if (name.length > 48) name = name.slice(0, 42) + '_' + hash(name);
    let repo = slug(id).replace(/-/g, '_') || 'plugin';
    if (('plugin_' + repo + '_' + name).length > 64) repo = repo.slice(0, Math.max(1, 46 - name.length)) + '_' + hash(id);
    const full = ('plugin_' + repo + '_' + name).slice(0, 64);
    if (NATIVE_TOOLS.has(full) || (live.has(full) && live.get(full) !== id)) throw new Error('Plugin tool "' + full + '" would override an existing tool.');
    return full;
  }

  const summary = (e) => ({ id: e.id, name: e.name || e.id, version: e.version || '', enabled: e.ready && !e.disposed });

  async function activate(record) {
    const { id, directory } = recordOf(record);
    const entry = {
      id, directory, ready: false, disposed: false, disposers: [],
      tools: new Map(), instructions: [], skills: [], presets: [], styles: [], script: '',
      config: record.zenithConfig && typeof record.zenithConfig === 'object' ? record.zenithConfig : null,
      name: '', version: '', main: null, applyFn: null,
      extra: record.extra && typeof record.extra === 'object' ? record.extra : null,
      servers: [], hookList: [], notes: [], kind: typeof record.kind === 'string' ? record.kind : '',
    };
    active.set(id, entry);
    try {
      await loadNative(entry);
    } catch (e) {
      active.delete(id);
      await cleanup(entry);
      bump();
      throw e;
    }
    entry.ready = true;
    bump();
    emit('plugin:changed', summary(entry));
    return id;
  }

  async function cleanup(entry) {
    if (!entry || entry.disposed) return;
    entry.disposed = true;
    entry.ready = false;
    for (const fn of entry.disposers.splice(0).reverse()) { try { await fn(); } catch (e) {} }
    for (const [name, owner] of live) if (owner === entry.id) live.delete(name);
    entry.tools.clear();
    emit('plugin:changed', summary(entry));       // a disabled plugin: callers must drop their snapshot
  }

  async function deactivate(id) {
    const entry = active.get(id);
    if (!entry) return false;
    active.delete(id);
    await cleanup(entry);
    bump();
    return true;
  }

  async function dispose() {
    for (const id of [...active.keys()]) await deactivate(id);
  }

  /* ---------- contributed skills and presets ---------- */

  function addSkill(entry, raw, fallbackId) {
    const local = slug(raw.id || raw.name || fallbackId) || 'skill';
    const id = (slug(entry.id) + '-' + local).slice(0, 80).replace(/-+$/, '');
    const body = clip(String(raw.body || '').trim(), raw.limit || MAX_BODY);
    if (!body) return null;
    if (entry.skills.some((s) => s.id === id)) throw new Error('Plugin "' + entry.id + '" has two skills with the id "' + id + '".');
    const skill = {
      id, source: 'extension', plugin: entry.id, inline: raw.inline !== false,
      title: clip(String(raw.title || raw.name || local), 200),
      use: clip(String(raw.use || raw.description || ''), 1000),
      body,
      sources: clip(String(raw.sources || ''), 500),
    };
    entry.skills.push(skill);
    return skill;
  }

  function addSkillFiles(entry, rels) {
    for (const abs of markdownFiles(entry.directory, rels)) {
      const { head, body } = frontmatter(fs.readFileSync(abs, 'utf8'));
      const dirName = path.basename(path.dirname(abs));
      const fallback = path.basename(abs).toLowerCase() === 'skill.md' ? dirName : path.basename(abs, '.md');
      const skill = addSkill(entry, { ...head, body }, fallback);
      if (skill) skill.file = path.relative(entry.directory, abs).replace(/\\/g, '/');
    }
  }

  function addPreset(entry, raw, fallbackId) {
    const local = slug(raw.id || fallbackId);
    if (!local) return;
    const id = (slug(entry.id) + '-' + local).slice(0, 80).replace(/-+$/, '');
    const body = clip(String(raw.body || '').trim(), MAX_BODY);
    if (!body) return;
    if (entry.presets.some((p) => p.id === id)) throw new Error('Plugin "' + entry.id + '" has two presets with the id "' + id + '".');
    const own = new Set(entry.skills.map((s) => s.id));
    // A skill ref is the plugin's own skill (namespaced) or a built-in one; never another plugin's.
    const skills = (v, dflt) => {
      const out = [];
      for (const ref of lowerList(v === undefined ? dflt : v)) {
        const namespaced = (slug(entry.id) + '-' + ref).slice(0, 80).replace(/-+$/, '');
        const pick = own.has(namespaced) ? namespaced : builtinSkills().has(ref) ? ref : null;
        if (pick && !out.includes(pick)) out.push(pick);
      }
      return out;
    };
    const minutes = Number(raw.minutes);
    entry.presets.push({
      id, source: 'extension', plugin: entry.id,
      title: clip(String(raw.title || local), 200),
      use: clip(String(raw.use || ''), 1000),
      body,
      skills: skills(raw.skills),
      workerSkills: skills(raw.worker_skills, raw.skills),
      level: LEVELS.includes(String(raw.level || '')) ? raw.level : 'medium',
      effort: EFFORTS.includes(String(raw.effort || '')) ? raw.effort : 'medium',
      phase: PHASES.includes(String(raw.phase || '')) ? String(raw.phase) : 'build',
      minutes: minutes > 0 && minutes <= 120 ? minutes : 6,
      delegate: flag(raw.delegate, true),
      architect: flag(raw.architect, false),
      reopen: flag(raw.reopen, false),
      tests: flag(raw.tests, false),
      after: [],                                   // preset dependencies, linked once all presets are known
      afterRaw: lowerList(raw.after),
    });
  }

  function addPresetFiles(entry, rels) {
    for (const abs of markdownFiles(entry.directory, rels)) {
      const { head, body } = frontmatter(fs.readFileSync(abs, 'utf8'));
      addPreset(entry, { ...head, body }, path.basename(abs, '.md'));
    }
  }

  // Preset dependency names another preset of this plugin, or a built-in preset. Skills stay out of it.
  function linkPresetDeps(entry) {
    const ids = new Set(entry.presets.map((p) => p.id));
    for (const p of entry.presets) {
      p.after = p.afterRaw.map((ref) => {
        const namespaced = (slug(entry.id) + '-' + ref).slice(0, 80).replace(/-+$/, '');
        return ids.has(namespaced) ? namespaced : knownPresets().has(ref) ? ref : null;
      }).filter(Boolean);
      delete p.afterRaw;
    }
  }

  function addInstructions(entry, rels) {
    for (const rel of asList(rels)) {
      const abs = safePath(entry.directory, rel);
      if (!fs.lstatSync(abs).isFile() || !/\.(md|txt)$/i.test(abs)) throw new Error('Plugin instructions "' + rel + '" must be a Markdown or text file.');
      const text = fs.readFileSync(abs, 'utf8').trim();
      if (text) entry.instructions.push(clip(text, MAX_INSTR));
    }
  }

  function addStyles(entry, rels) {
    for (const rel of asList(rels)) {
      const abs = safePath(entry.directory, rel);
      if (!fs.lstatSync(abs).isFile() || !/\.css$/i.test(abs)) throw new Error('Plugin styles "' + rel + '" must be a CSS file.');
      entry.styles.push(fs.readFileSync(abs, 'utf8'));
    }
  }

  function addRenderer(entry, value) {
    if (typeof value !== 'string' || !value.trim()) throw new Error('Plugin "' + entry.id + '" has an empty renderer.');
    const candidate = path.resolve(entry.directory, value.trim());
    if (!inside(entry.directory, candidate) || !fs.existsSync(candidate)) { entry.script = value.trim(); return; }
    const abs = safePath(entry.directory, value.trim());
    if (!fs.lstatSync(abs).isFile()) throw new Error('Plugin renderer must be a plain file.');
    entry.script = fs.readFileSync(abs, 'utf8').trim();
  }

  function resolveMain(entry, pkg, zenith, row) {
    if (row && row.name && row.name !== (pkg && pkg.name)) {
      const req = getCreateRequire()(path.join(entry.directory, 'package.json'));
      let found;
      try { found = req.resolve(row.name); } catch (e) { throw new Error('Plugin "' + entry.id + '" bundle row "' + row.name + '" cannot be resolved.'); }
      if (!inside(entry.directory, found) && !/[\\/]node_modules[\\/]/.test(found)) throw new Error('Plugin "' + entry.id + '" bundle row "' + row.name + '" resolves outside the plugin.');
      return found;
    }
    const main = typeof zenith.main === 'string' && zenith.main.trim() ? zenith.main : pkg && typeof pkg.main === 'string' ? pkg.main : '';
    return main ? safePath(entry.directory, main) : null;
  }

  /* ---------- Claude Code plugins and skills ---------- */
  const LEVEL_OF = (model) => (/opus|fable/.test(model) ? 'high' : /haiku/.test(model) ? 'low' : 'medium');
  // Commands, skills and agents of a Claude Code plugin become what Zenith has for each: skills (the lead and
  // managers hand them out by id), and manager presets. Its MCP servers start with the plugin.
  function loadClaude(entry) {
    const found = getClaude().readPlugin(entry.directory, entry.extra);
    if (!found) return false;
    entry.name = found.manifest.displayName || found.manifest.name;
    entry.version = found.manifest.version;
    const used = new Set();
    const unique = (base) => { let id = base || 'item', n = 2; while (used.has(id)) id = (base || 'item') + '-' + n++; used.add(id); return id; };
    for (const sk of found.skills) {
      const note = sk.extras ? '\n\n(This skill has more files next to it: ' + sk.dir + '/ in the plugin folder.)' : '';
      addSkill(entry, { id: unique(sk.id), title: sk.title, use: sk.use, body: sk.body + note, limit: MAX_CLAUDE_BODY, inline: false }, sk.id);
    }
    for (const c of found.commands) {
      const body = 'This is the command /' + c.name + (c.hint ? ' ' + c.hint : '') + ' of a plugin. Do what it says when the user runs it or asks for this; $ARGUMENTS stands for what the user wrote after the command.\n\n' + c.body;
      addSkill(entry, { id: unique('cmd-' + c.id), title: '/' + c.name, use: 'Command /' + c.name + (c.hint ? ' ' + c.hint : '') + (c.use ? ' — ' + c.use : ''), body, limit: MAX_CLAUDE_BODY, inline: false }, c.id);
    }
    for (const a of found.agents) {
      addPreset(entry, { id: unique('agent-' + a.id), title: a.name, use: a.use || a.name, body: a.body, level: LEVEL_OF(a.model), effort: 'medium', phase: 'build', delegate: false }, a.id);
    }
    entry.servers = found.mcp;
    entry.hookList = found.hookList || [];
    entry.notes.push(...found.unsupported);
    return true;
  }

  /* ---------- the context a plugin's code gets ---------- */

  // What a DeepSeek Harness plugin reaches for on its context: the llm service (model adapters), get() and
  // inject() for services that may or may not exist, and the fiber it runs in. Others are simply absent.
  function services(entry) {
    return makeServices({
      id: entry.id, name: entry.name || entry.id,
      llm: llmHost ? llmHost.forPlugin(entry.id, entry.name || entry.id) : null,
      onDispose: (fn) => { if (!entry.disposed) entry.disposers.push(fn); },
      missing: (names) => {
        const note = 'Parts of it need ' + names.join(', ') + ', which Zenith does not provide; those parts stay off.';
        if (!entry.notes.includes(note)) entry.notes.push(note);
      },
    });
  }

  function makeContext(entry, config) {
    const dataDir = path.join(dataRoot, slug(entry.id) || 'plugin');
    if (!inside(dataRoot, dataDir)) throw new Error('Plugin "' + entry.id + '" has an unsafe id for its data folder.');
    fs.mkdirSync(dataDir, { recursive: true });
    const listeners = new Map();
    const guard = (what) => { if (entry.disposed) throw new Error('Plugin "' + entry.id + '" is no longer active; it cannot ' + what + '.'); };
    // Every registration is a subscription: removable once, and inert after the plugin is gone.
    const subscribe = (add, remove) => {
      if (entry.disposed) return () => {};
      add();
      bump();
      let off = false;
      return () => { if (off) return; off = true; remove(); if (!entry.disposed) bump(); };
    };
    return {
      id: entry.id,
      root: entry.directory,
      workspace: workspace(),
      dataDir,
      config: config && typeof config === 'object' ? config : {},
      logger: makeLogger(entry.id),
      // dsh plugins decorate each agent; Zenith tools are global, so one shared handle is enough.
      agents: agentService((definition) => registerTool(entry, definition)),
      tools: { register: (def) => { guard('register a tool'); return registerTool(entry, def); } },
      instructions: {
        add: (text) => {
          const stored = clip(typeof text === 'string' ? text.trim() : '', MAX_INSTR);
          if (!stored) return () => {};
          return subscribe(() => entry.instructions.push(stored), () => {
            const i = entry.instructions.indexOf(stored);
            if (i >= 0) entry.instructions.splice(i, 1);
          });
        },
      },
      skills: {
        register: (skill) => {
          guard('register a skill');
          let added = null;
          return subscribe(() => { added = addSkill(entry, skill && typeof skill === 'object' ? skill : {}, 'skill'); }, () => {
            const i = added ? entry.skills.indexOf(added) : -1;
            if (i >= 0) entry.skills.splice(i, 1);
          });
        },
      },
      ui: {
        addStyle: (css) => {
          if (typeof css !== 'string' || !css.trim()) return () => {};
          return subscribe(() => entry.styles.push(css), () => {
            const i = entry.styles.indexOf(css);
            if (i >= 0) entry.styles.splice(i, 1);
          });
        },
        // JS source only: the renderer evaluates it to function(api) and runs it there, never here.
        mount: (source) => { guard('mount UI'); entry.script = String(source == null ? '' : source).trim(); bump(); },
      },
      ...services(entry),
      onDispose: (fn) => { if (typeof fn === 'function' && !entry.disposed) entry.disposers.push(fn); },
      effect: (fn) => {
        if (typeof fn !== 'function' || entry.disposed) return;
        const off = fn();
        if (typeof off === 'function') entry.disposers.push(off);
      },
      on: (event, fn) => {
        if (typeof event !== 'string' || typeof fn !== 'function' || entry.disposed) return () => {};
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(fn);
        return () => { const set = listeners.get(event); if (set) set.delete(fn); };
      },
      emit: (event, ...args) => {
        for (const fn of listeners.get(event) || []) { try { fn(...args); } catch (e) {} }
        try { emit(event, ...args); } catch (e) {}
      },
      // A child: a record {id, directory}, an apply function, or an object with apply(ctx, config).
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
      callTool: (agent, name, args, signal) => {
        if (!hostCall) return Promise.resolve({ error: 'No tool host is available to plugins.' });
        return Promise.resolve(hostCall(agent, name, args, signal));
      },
    };
  }

  function registerTool(entry, def) {
    if (entry.disposed) throw new Error('Plugin "' + entry.id + '" is no longer active; it cannot register a tool.');
    if (!def || typeof def !== 'object') throw new Error('A plugin tool definition must be an object.');
    if (typeof def.execute !== 'function') throw new Error('Plugin tool "' + String(def.name || '') + '" needs an execute function.');
    const name = toolName(entry.id, def.name);
    const parameters = toSchema(def.parameters);
    let validate;
    try { validate = getAjv().compile(parameters); } catch (e) { throw new Error('Plugin tool "' + name + '" has an invalid parameter schema: ' + e.message); }
    const tool = {
      name,
      description: clip(String(def.description || ''), 2000),
      parameters,
      validate,
      execute: def.execute,
      readOnly: def.readOnly === true,
      output: def.output,
    };
    entry.tools.set(name, tool);
    live.set(name, entry.id);
    bump();
    return () => {
      if (entry.tools.get(name) === tool) entry.tools.delete(name);
      if (live.get(name) === entry.id) live.delete(name);
      if (!entry.disposed) bump();
    };
  }

  async function runTool(entry, tool, agent, args, signal) {
    if (signal && signal.aborted) return { error: 'The call was stopped.' };
    let validate = tool.validate;
    if (!validate) {
      try { validate = tool.validate = getAjv().compile(tool.parameters); } catch (e) { return { error: 'Plugin tool "' + tool.name + '" has an invalid schema: ' + e.message }; }
    }
    if (!validate(args)) {
      const why = (validate.errors || []).map((e) => (e.instancePath || '/') + ' ' + e.message).join('; ');
      return { error: 'Invalid arguments for ' + tool.name + ': ' + why };
    }
    try {
      const result = await tool.execute(args, { agent, signal, workspace: workspace(), plugin: entry.id, config: (entry.config || {}) });
      return result === undefined ? null : result;
    } catch (e) {
      return { error: (e && e.message) || 'The plugin tool failed.' };
    }
  }

  async function applyNative(entry, mod, config) {
    checkInject(entry.id, (mod && mod.inject) || (mod && mod.default && mod.default.inject), OK);
    const effective = config && typeof config === 'object' ? config : {};
    const fn = applyFn(mod, entry.id);
    const off = await fn(makeContext(entry, effective), effective);
    if (typeof off === 'function') entry.disposers.push(off);
    const off2 = disposeFn(mod);
    if (off2) entry.disposers.push(off2);
    entry.applyFn = (ctx, cfg) => fn(ctx, cfg || {});
  }

  async function loadNative(entry) {
    const pkg = readJson(path.join(entry.directory, 'package.json'));
    if (pkg) { entry.name = typeof pkg.name === 'string' ? pkg.name : ''; entry.version = typeof pkg.version === 'string' ? pkg.version : ''; }
    checkEngines(pkg, entry.id);
    const zenith = pkg && pkg.zenith;
    if (zenith !== undefined && (typeof zenith !== 'object' || Array.isArray(zenith))) throw new Error('Plugin "' + entry.id + '" has an invalid zenith field.');
    if (!(pkg && (pkg.zenith !== undefined || pkg.dsh !== undefined)) && loadClaude(entry)) return;
    const dsh = pkg && pkg.dsh;
    if (dsh !== undefined && (typeof dsh !== 'object' || Array.isArray(dsh))) throw new Error('Plugin "' + entry.id + '" has an invalid dsh field.');
    const d = dsh || {};
    if (d.engines && d.engines.dsh) {
      throw new Error('Plugin "' + entry.id + '" declares DeepSeek Harness engine ' + String(d.engines.dsh) + '; Zenith is not a DeepSeek Harness runtime and its dsh support is partial.');
    }
    // dsh mirrors the same bundle fields; a documented Zenith key always wins.
    const z = { ...d, ...(zenith || {}) };
    checkClient(d, z, entry.id, Boolean(z.main || (pkg && pkg.main) || (d.bundle && d.bundle.patch !== undefined)), entry);
    checkInject(entry.id, d.inject || d.services || d.service, OK);

    addSkillFiles(entry, z.skills);
    addPresetFiles(entry, z.presets);
    linkPresetDeps(entry);
    addInstructions(entry, z.instructions);
    addStyles(entry, z.styles);
    if (z.renderer !== undefined) addRenderer(entry, z.renderer);

    const patch = d.bundle && d.bundle.patch !== undefined ? d.bundle.patch : d.patch;
    const rows = patch === undefined ? null : patchDoc(entry.directory, patch, entry.id, OK);
    const baseConfig = z.config && typeof z.config === 'object' ? z.config : {};
    const apply = async (config, row) => {
      const main = resolveMain(entry, pkg, z, row);
      if (!main) return;
      const type = typeOf(main);
      if (type !== 'module') clearRequireCache(entry.directory);
      const mod = await loadModule(main, type);
      await applyNative(entry, mod, config);
      entry.main = main;
    };

    if (rows) {
      for (const r of rows) {
        if (r.disabled) continue;
        const unsupported = r.required.filter((x) => !OK.has(x));
        if (unsupported.length) throw serviceError(entry.id, unsupported.join(', '));
        await apply({ ...baseConfig, ...(entry.config || {}), ...r.config, ...(d.bundle ? { distribution: 'managed' } : {}) }, r);
      }
      return;                              // a bundle whose rows are all disabled still contributes its files
    }
    // dsh.tools is a DeepSeek Harness tool-declaration format Zenith does not load. A bundle entry is
    // the supported way to add tools, so a manifest that relies on dsh.tools alone is refused.
    if (d.tools !== undefined && !resolveMain(entry, pkg, z, null)) {
      throw new Error('Plugin "' + entry.id + '" declares tools through dsh.tools, a DeepSeek Harness format Zenith does not load. Ship a zenith.main (or a dsh bundle entry) that registers tools with ctx.tools.register.');
    }
    await apply({ ...baseConfig, ...(entry.config || {}) }, null);
  }

  /* ---------- what active plugins add ---------- */

  function defs({ plan = false } = {}) {
    const out = [];
    for (const entry of ready()) {
      for (const tool of entry.tools.values()) {
        if (plan && !tool.readOnly) continue;
        out.push({ name: tool.name, description: tool.description, parameters: tool.parameters, readOnly: tool.readOnly });
      }
    }
    return out;
  }

  async function call(agent, name, args, signal) {
    for (const entry of ready()) {
      const tool = entry.tools.get(String(name || ''));
      if (tool) return runTool(entry, tool, agent, args && typeof args === 'object' ? args : {}, signal);
    }
    return { error: 'This plugin tool is not active: ' + String(name || '') + '.' };
  }

  function instructions() {
    const blocks = [], inventory = [];
    for (const entry of ready()) {
      if (entry.tools.size) inventory.push('- ' + entry.id + ': ' + [...entry.tools.keys()].join(', '));
      const text = entry.instructions.join('\n\n').trim();
      const inline = entry.skills.filter((s) => s.inline !== false);
      if (!text && !inline.length) continue;
      const lines = ['## Plugin: ' + entry.id];
      if (text) lines.push(text);
      if (inline.length) {
        lines.push('Skills this plugin brings (their ids are already namespaced):');
        for (const s of inline) lines.push('- ' + s.id + ' — ' + (s.use || s.title) + '\n' + clip(s.body, MAX_SKILL_TEXT));
      }
      blocks.push(lines.join('\n\n'));
    }
    const head = inventory.length ? 'Plugin tools you can call right now (exact names):\n' + inventory.join('\n') : '';
    return clip([head, blocks.join('\n\n')].filter(Boolean).join('\n\n'), MAX_INSTRUCTIONS);
  }

  function contributions() {
    const skills = [], presets = [], known = builtinSkills();
    for (const entry of ready()) {
      const own = new Set(entry.skills.map((s) => s.id));
      for (const s of entry.skills) skills.push({ ...s });
      for (const p of entry.presets) {
        presets.push({
          ...p,
          skills: p.skills.filter((x) => own.has(x) || known.has(x)),
          workerSkills: p.workerSkills.filter((x) => own.has(x) || known.has(x)),
        });
      }
    }
    return { skills, presets };
  }

  function ui() {
    return [...ready()]
      .filter((e) => e.styles.length || e.script)
      .map((e) => ({ id: e.id, styles: e.styles.slice(), script: e.script || '' }));
  }

  return {
    activate, deactivate, dispose,
    defs, call, instructions, contributions, ui,
    revision: () => rev,
    // The stdio MCP servers a Claude Code plugin declares, ready to start (variables expanded).
    mcpServers: (id) => { const e = active.get(String(id)); return e ? e.servers.map((sv) => ({ name: sv.name, ...getClaude().launch(sv, e.directory) })) : []; },
    // The commands that run before and after a tool call (app/hooks.cjs), of every plugin that is running: { plugin, root, event, matcher, command, timeout }.
    hookList: () => [...active.values()].filter((e) => e.ready && !e.disposed && e.hookList.length).flatMap((e) => e.hookList.map((h) => ({ plugin: e.id, root: e.directory, ...h }))),
    notes: (id) => { const e = active.get(String(id)); return e ? e.notes.slice() : []; },
    isActive: (id) => { const e = active.get(String(id)); return Boolean(e && e.ready && !e.disposed); },
    list: () => [...active.values()].map(summary),
  };
}

module.exports = { createPluginRuntime, VERSION, toSchema };
