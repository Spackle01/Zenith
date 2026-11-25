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
const rust = require('./rust-bridge.cjs');

let _compat = null;
const compat = () => (_compat ||= rust.callSync('plugins.runtime.dsh_compat_specs', {}));
const COMPAT_VERSION = '1';

function ensureHostModules(pluginsRoot) {
  const { version, packages } = compat();
  const modules = path.join(pluginsRoot, 'node_modules');
  for (const pkg of packages || []) {
    const dir = path.join(modules, ...pkg.parts);
    const marker = path.join(dir, '.zenith-compat');
    try { if (fs.readFileSync(marker, 'utf8').trim() === version) continue; } catch (e) { /* write it */ }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), pkg.pkgJson);
    fs.writeFileSync(path.join(dir, 'index.cjs'), pkg.indexCjs);
    fs.writeFileSync(marker, version + '\n');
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
