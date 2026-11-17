'use strict';

// DeepSeek Harness (dsh) plugin compatibility, the small part that matters for tools:
// - a host-provided @deepseek-ai/schemastery and @deepseek-ai/dsh-tools next to the plugin folders,
//   so a dsh plugin's `import z from ...` and `import { defineTool } from ...` resolve at runtime;
// - the `agents` service a dsh plugin expects to register its tools on (Zenith's tools are global,
//   so every agent handle points at the same plugin registration);
// - a logger with the `ctx.logger('name')` shape.
// This is not a dsh runtime: services beyond agents/tools are still refused by the runtime.

const fs = require('node:fs');
const path = require('node:path');

const COMPAT_VERSION = '1';

// Schemastery is only used to declare a Config schema; plugins resolve their own defaults, so the
// shim has to chain without throwing, keep a usable default and stay inspectable.
const SCHEMASTERY = `'use strict';
const DEFAULT = Symbol('zenith.default');
function make(kind, meta) {
  const schema = {
    kind, meta,
    default(value) { return make(kind, { ...meta, [DEFAULT]: value }); },
    min() { return schema; }, max() { return schema; }, step() { return schema; },
    description() { return schema; }, role() { return schema; }, pattern() { return schema; },
    required() { return schema; }, optional() { return schema; }, hidden() { return schema; },
    defaultOf() { return meta[DEFAULT]; },
    toString() { return '[schemastery ' + kind + ']'; },
  };
  return schema;
}
const z = {
  object(shape) { return make('object', { shape: shape || {} }); },
  number() { return make('number', {}); },
  string() { return make('string', {}); },
  boolean() { return make('boolean', {}); },
  array(inner) { return make('array', { inner }); },
  dict(inner) { return make('dict', { inner }); },
  tuple(...items) { return make('tuple', { items }); },
  union(...items) { return make('union', { items }); },
  intersect(...items) { return make('intersect', { items }); },
  any() { return make('any', {}); },
  never() { return make('never', {}); },
  const(value) { return make('const', { value }); },
  literal(value) { return make('literal', { value }); },
  lazy(fn) { return make('lazy', { fn }); },
};
module.exports = z;
module.exports.default = z;
module.exports.object = z.object;
module.exports.number = z.number;
module.exports.string = z.string;
module.exports.boolean = z.boolean;
module.exports.array = z.array;
module.exports.dict = z.dict;
module.exports.tuple = z.tuple;
module.exports.union = z.union;
module.exports.intersect = z.intersect;
module.exports.any = z.any;
module.exports.never = z.never;
module.exports.const = z.const;
module.exports.literal = z.literal;
module.exports.lazy = z.lazy;
`;

// dsh's defineTool builds a tool definition; Zenith registers the same shape, so keep it as it is.
const DSH_TOOLS = `'use strict';
function defineTool(definition) {
  if (!definition || typeof definition !== 'object' || Array.isArray(definition)) throw new TypeError('defineTool expects a tool definition object.');
  return { ...definition };
}
module.exports = { defineTool };
module.exports.default = { defineTool };
module.exports.defineTool = defineTool;
`;

const PACKAGES = {
  '@deepseek-ai/schemastery': SCHEMASTERY,
  '@deepseek-ai/dsh-tools': DSH_TOOLS,
};

// Written once per plugins folder. A plugin's own node_modules still wins, because Node looks there
// first; this only fills the gap for plugins that leave host packages out of their dependencies.
function ensureHostModules(pluginsRoot) {
  const modules = path.join(pluginsRoot, 'node_modules');
  for (const [name, body] of Object.entries(PACKAGES)) {
    const dir = path.join(modules, ...name.split('/'));
    const marker = path.join(dir, '.zenith-compat');
    try { if (fs.readFileSync(marker, 'utf8').trim() === COMPAT_VERSION) continue; } catch (e) { /* write it */ }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name, version: '0.0.0-zenith', private: true, main: 'index.cjs', exports: { '.': './index.cjs' },
    }, null, 2));
    fs.writeFileSync(path.join(dir, 'index.cjs'), body);
    fs.writeFileSync(marker, COMPAT_VERSION + '\n');
  }
}

function makeLogger(id, name) {
  const prefix = '[plugin ' + id + (name ? '/' + name : '') + ']';
  const at = (level) => (...args) => { try { console[level](prefix, ...args); } catch (e) { /* logging never breaks a plugin */ } };
  const logger = { info: at('info'), warn: at('warn'), error: at('error'), debug: at('debug') };
  const callable = (child) => makeLogger(id, child == null ? '' : String(child));
  return Object.assign(callable, logger);
}

// Zenith tools are global, so a dsh plugin that decorates each agent still ends up with one
// registration; the handle it gets back behaves like the agent context it expects.
function agentService(register) {
  const agent = Object.freeze({
    id: 'main',
    name: 'Zen',
    role: 'main',
    ctx: Object.freeze({ tools: Object.freeze({ register: (definition) => register(definition) }) }),
  });
  return {
    list: () => [agent],
    get: (id) => (id == null || String(id) === 'main' ? agent : undefined),
  };
}

// The Cordis context pieces a dsh plugin reaches for besides agents and tools: the llm service (when the host
// provides one), get() for an optional service, inject() that runs its callback once the services exist, and
// the fiber it runs in. A service Zenith does not have is absent, never faked: get() answers undefined and an
// inject() callback never runs, which is how a dsh plugin is written to degrade (its account channels, its web
// dashboard). `missing` reports the names so the plugin's entry can say so.
function makeServices({ id, name, llm, onDispose, missing }) {
  const have = { llm: llm ? llm.api : undefined };
  if (llm && typeof onDispose === 'function') onDispose(() => llm.dispose());
  const asNames = (deps) => {
    if (Array.isArray(deps)) return deps.map(String);
    if (deps && typeof deps === 'object') return [...(Array.isArray(deps.required) ? deps.required : []), ...Object.keys(deps).filter((k) => k !== 'required' && k !== 'optional' && deps[k])].map(String);
    return deps == null ? [] : [String(deps)];
  };
  return {
    llm: llm ? llm.api : undefined,
    fiber: Object.freeze({ entry: Object.freeze({ options: Object.freeze({ id: name || id }) }) }),
    get(service) { return have[String(service)]; },
    inject(deps, callback) {
      const names = asNames(deps);
      const absent = names.filter((n) => have[n] === undefined);
      if (typeof callback !== 'function') return;
      if (absent.length) { try { if (typeof missing === 'function') missing(absent); } catch (e) { /* a note, never a failure */ } return; }
      callback(this);
    },
  };
}

module.exports = { ensureHostModules, makeLogger, agentService, makeServices, COMPAT_VERSION };
