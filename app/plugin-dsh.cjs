'use strict';
const fs = require('node:fs'), path = require('node:path'), rust = require('./rust-bridge.cjs');
let _compat = null;
const compat = () => (_compat ||= rust.callSync('plugins.runtime.dsh_compat_specs', {})), COMPAT_VERSION = '1';
function ensureHostModules(pluginsRoot) {
  const { version, packages } = compat(), modules = path.join(pluginsRoot, 'node_modules');
  for (const pkg of packages || []) {
    const dir = path.join(modules, ...pkg.parts), marker = path.join(dir, '.zenith-compat');
    try { if (fs.readFileSync(marker, 'utf8').trim() === version) continue; } catch {}
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), pkg.pkgJson);
    fs.writeFileSync(path.join(dir, 'index.cjs'), pkg.indexCjs);
    fs.writeFileSync(marker, version + '\n');
  }
}
function makeLogger(id, name) {
  const prefix = '[plugin ' + id + (name ? '/' + name : '') + ']';
  const at = (level) => (...args) => { try { console[level](prefix, ...args); } catch {} };
  return Object.assign((child) => makeLogger(id, child == null ? '' : String(child)), { info: at('info'), warn: at('warn'), error: at('error'), debug: at('debug') });
}
function agentService(register) {
  const agent = Object.freeze({ id: 'main', name: 'Zen', role: 'main', ctx: Object.freeze({ tools: Object.freeze({ register: (definition) => register(definition) }) }) });
  return { list: () => [agent], get: (id) => (id == null || String(id) === 'main' ? agent : undefined) };
}
function makeServices({ id, name, llm, onDispose, missing }) {
  const have = { llm: llm ? llm.api : undefined };
  if (llm && typeof onDispose === 'function') onDispose(() => llm.dispose());
  const asNames = (deps) => (Array.isArray(deps) ? deps.map(String) : deps && typeof deps === 'object' ? [...(Array.isArray(deps.required) ? deps.required : []), ...Object.keys(deps).filter((k) => k !== 'required' && k !== 'optional' && deps[k])].map(String) : deps == null ? [] : [String(deps)]);
  return {
    llm: llm ? llm.api : undefined,
    fiber: Object.freeze({ entry: Object.freeze({ options: Object.freeze({ id: name || id }) }) }),
    get(service) { return have[String(service)]; },
    inject(deps, callback) {
      const absent = asNames(deps).filter((n) => have[n] === undefined);
      if (typeof callback !== 'function') return;
      if (absent.length) { try { if (typeof missing === 'function') missing(absent); } catch {} return; }
      callback(this);
    },
  };
}
module.exports = { ensureHostModules, makeLogger, agentService, makeServices, COMPAT_VERSION };
