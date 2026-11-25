'use strict';

// AI tools for inspecting, creating, and engineering Managers and their node environments,
// backed by Rust (`zenith-swarm::managers::manager_tool_call`).

const managers = require('../managers.cjs');
const library = require('./library.cjs');
const plugins = require('../plugins.cjs');
const rust = require('../rust-bridge.cjs');
const path = require('node:path');

const DEFS = rust.callSync('tools.defs.get', { group: 'manager_all' });
const READ_DEFS = rust.callSync('tools.defs.get', { group: 'manager_read' });
const NAMES = new Set(DEFS.map((d) => d.name));
const MUTATING = new Set(['manager_save', 'manager_node', 'manager_section', 'manager_delete']);

let host = null;
function setHost(h) { host = h || null; }

async function call(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  if (name === 'manager_open' && (!host || !host.open)) {
    return { opened: false, note: 'Managers UI host is not attached in headless mode.' };
  }
  const st0 = managers.listState();
  const contrib = plugins.contributions();
  let extDir = '';
  try { extDir = path.join(require('electron').app.getPath('userData'), 'extensions'); } catch (e) {}
  // Reuse managers.cjs' configured extDir via save/get calls cleanly when configured in tests:
  if (host && typeof host.extDir === 'function') extDir = host.extDir() || extDir;
  // Pass via existing managers module helper or direct tool_call using configured dirs:
  const activeManagerId = host && typeof host.active === 'function' ? (host.active() || null) : null;
  const out = rust.callSync('swarm.managers.tool_call', {
    extDir: managers._baseDir ? (managers._baseDir() || '') : extDir,
    builtinPresetsDir: rust.asarUnpacked(path.join(__dirname, 'presets')),
    builtinSkillsDir: rust.asarUnpacked(path.join(__dirname, 'skills')),
    extraSkills: contrib.skills || [],
    extraPresets: contrib.presets || [],
    name,
    args: a,
    ...(activeManagerId ? { activeManagerId } : {}),
  });
  if (out.open) {
    host.open(out.id || '', out.nodeId ? { nodeId: String(out.nodeId) } : undefined);
    return { opened: true, id: out.id || null, nodeId: out.nodeId || null };
  }
  if (out.mutated) {
    library.reload();
    if (host && host.changed) host.changed();
    if (managers._notify) managers._notify();
  }
  void st0;
  return out.result;
}

module.exports = { defs: DEFS, readDefs: READ_DEFS, NAMES, MUTATING, setHost, call };
