'use strict';
const fs = require('node:fs'), path = require('node:path'), library = require('./harness/library.cjs'), plugins = require('./plugins.cjs'), rust = require('./rust-bridge.cjs');
const { writeAtomic } = require('./fsutil.cjs');
let customDir = null;
const listeners = new Set();
function configure(opts) { customDir = opts && opts.dir ? path.resolve(opts.dir) : null; }
function baseDir() {
  if (customDir) return customDir;
  try { return path.join(require('electron').app.getPath('userData'), 'extensions'); } catch (e) { return null; }
}
function notify() { for (const fn of [...listeners]) { try { fn(); } catch (e) {} } }
function baseArgs() {
  const extDir = baseDir() || '', contrib = plugins.contributions();
  return {
    extDir,
    builtinPresetsDir: rust.asarUnpacked(path.join(__dirname, 'harness', 'presets')),
    builtinSkillsDir: rust.asarUnpacked(path.join(__dirname, 'harness', 'skills')),
    extraSkills: contrib.skills || [],
    extraPresets: contrib.presets || [],
  };
}
function callAndSync(op, extra, didMutate = true) {
  const res = rust.callSync(op, { ...baseArgs(), ...(extra || {}) });
  if (didMutate && res && res.ok) { library.reload(); notify(); }
  return res;
}
const listState = () => rust.callSync('swarm.managers.list_state', baseArgs()), getGraph = (id) => rust.callSync('swarm.managers.get_graph', { ...baseArgs(), id: String(id || '') });
const saveGraph = (id, graph) => callAndSync('swarm.managers.save_graph', { id: String(id || ''), graph }), createManager = (input) => callAndSync('swarm.managers.create', { input: input || {} });
const deleteManager = (id) => callAndSync('swarm.managers.delete', { id: String(id || '') }), manageSection = (req) => callAndSync('swarm.managers.section', { req: req || {} });
const mutateNode = (req) => callAndSync('swarm.managers.node', { req: req || {} }), inspectPath = (rawPath) => rust.callSync('swarm.managers.inspect_path', { path: String(rawPath || '') });
const createFile = (opts) => rust.callSync('swarm.managers.create_file', { ...baseArgs(), opts: opts || {} });
function saveLayout(layout) {
  const d = baseDir();
  if (!d) return { sections: [] };
  const file = path.join(d, 'managers', 'layout.json');
  fs.mkdirSync(path.dirname(file), { recursive: true }); writeAtomic(file, JSON.stringify(layout || { sections: [] }, null, 2)); notify(); return { sections: listState().sections };
}
const skillDocList = (managerId) => rust.callSync('swarm.managers.skill_doc_list', { ...baseArgs(), managerId: String(managerId || '') });
const skillDocRead = (managerId, docPath) => rust.callSync('swarm.managers.skill_doc_read', { ...baseArgs(), managerId: String(managerId || ''), docPath: String(docPath || '') });
const skillDocWrite = (managerId, doc) => callAndSync('swarm.managers.skill_doc_write', { managerId: String(managerId || ''), doc: doc || {} });
const skillDocCreate = (managerId, opts) => callAndSync('swarm.managers.skill_doc_create', { managerId: String(managerId || ''), opts: opts || {} });
const skillDocRemove = (managerId, docPath) => callAndSync('swarm.managers.skill_doc_remove', { managerId: String(managerId || ''), docPath: String(docPath || '') });
module.exports = {
  configure, listState, getGraph, saveGraph, createManager, deleteManager, manageSection,
  mutateNode, saveLayout, inspectPath, createFile, skillDocList, skillDocRead, skillDocWrite,
  skillDocCreate, skillDocRemove,
  _baseDir: baseDir, _notify: notify,
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
