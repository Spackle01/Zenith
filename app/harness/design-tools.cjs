'use strict';
const path = require('node:path'), rust = require('../rust-bridge.cjs');
let host = {
  list: () => ({ systems: [], templates: [], custom: [] }),
  get: () => ({ ok: false, error: 'Designs are not available.' }),
  use: () => ({ ok: false, error: 'Designs are not available.' }),
  save: async () => ({ ok: false, error: 'Designs are not available.' }),
};
const setHost = (h) => { if (h && typeof h === 'object') host = { ...host, ...h }; };
const READ_DEFS = rust.callSync('tools.defs.get', { group: 'design_read' }), LOOK_DEFS = rust.callSync('tools.defs.get', { group: 'design_look' });
const DEFS = rust.callSync('tools.defs.get', { group: 'design_all' });
async function call(name, args, ctx) {
  const a = args && typeof args === 'object' ? args : {};
  if (name === 'design_list') return JSON.stringify(rust.callSync('harness.format_design_reply', { kind: 'list', data: host.list() }));
  if (name === 'design_get') {
    const r = await host.get(a.name, a.section);
    if (!r || !r.ok) return { error: (r && r.error) || 'That design could not be read.' };
    const { ok: _ok, ...rest } = r;
    return rest;
  }
  if (name === 'design_use') {
    const r = await host.use(a.name, ctx && ctx.root);
    return !r || !r.ok ? { error: (r && r.error) || 'That design could not be copied.' } : rust.callSync('harness.format_design_reply', { kind: 'use', data: r });
  }
  if (name === 'design_save') {
    const ws = ctx && ctx.root ? path.resolve(ctx.root) : (typeof a.workspacePath === 'string' ? a.workspacePath : ''), r = await host.save({ ...a, ...(ws ? { workspacePath: ws } : {}) });
    return !r || !r.ok ? { error: (r && r.error) || 'The design could not be saved.' } : rust.callSync('harness.format_design_reply', { kind: 'save', data: r });
  }
  return { error: 'Unknown design tool.' };
}
module.exports = { defs: DEFS, readDefs: READ_DEFS, lookDefs: LOOK_DEFS, call, setHost };
