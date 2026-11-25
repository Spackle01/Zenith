'use strict';

// Design tools: what designs exist, reading one in full, copying one into the workspace for the builders, and
// making a new one that appears in the Design pane.
//
// A design is a design system (a DESIGN.md with real tokens and component CSS), a slide template (a DESIGN.md plus
// the template.html to build the deck from) or one made here. design_get and design_use are what make a picked design
// exact: the prompt only carries its short brief, these two put the whole document in front of the agent that
// builds. design_save renders the sample page the model writes into the preview the user sees, so the model has to
// deliver a page, not a description.

const rust = require('../rust-bridge.cjs');

let host = {
  list: () => ({ systems: [], templates: [], custom: [] }),
  get: () => ({ ok: false, error: 'Designs are not available.' }),
  use: () => ({ ok: false, error: 'Designs are not available.' }),
  save: async () => ({ ok: false, error: 'Designs are not available.' }),
};
function setHost(h) { if (h && typeof h === 'object') host = { ...host, ...h }; }

const READ_DEFS = rust.callSync('tools.defs.get', { group: 'design_read' });
const LOOK_DEFS = rust.callSync('tools.defs.get', { group: 'design_look' });
const DEFS = rust.callSync('tools.defs.get', { group: 'design_all' });

const TEMPLATE_NOTE = 'Build the deck from template.html: keep its fonts, :root colours, grid, slide classes, decorations and navigation script; ' +
  'replace every headline, paragraph, number, name, date and image placeholder with the real content; duplicate a slide to add one, drop slides from the end, update the page numbers. ' +
  'A layout it lacks is designed with the same fonts, colours, decoration and spacing, never taken from another template.';
const SYSTEM_NOTE = 'Put the tokens in :root and take every colour, size, radius and shadow from them. Start from the Component CSS and markup, and follow the do and don\'t.';

// ctx: { root } is the workspace folder, for design_use.
async function call(name, args, ctx) {
  const a = args && typeof args === 'object' ? args : {};
  if (name === 'design_list') {
    const { systems, templates, custom } = host.list();
    return JSON.stringify({
      systems: systems.map((d) => ({ name: d.name, family: d.family, description: d.description, use: d.use })),
      templates: templates.map((d) => ({ name: d.name, description: d.description, scheme: d.scheme, density: d.density, slides: d.slides })),
      custom: custom.map((d) => ({ name: d.name, style: d.style, description: d.description })),
    });
  }
  if (name === 'design_get') {
    const r = await host.get(a.name, a.section);
    if (!r || !r.ok) return { error: (r && r.error) || 'That design could not be read.' };
    const { ok: _ok, ...rest } = r;
    return rest;
  }
  if (name === 'design_use') {
    const r = await host.use(a.name, ctx && ctx.root);
    if (!r || !r.ok) return { error: (r && r.error) || 'That design could not be copied.' };
    return {
      copied: true, name: r.name, group: r.group, dir: r.dir, files: r.files, read: r.dir + '/DESIGN.md',
      note: (r.group === 'template' ? TEMPLATE_NOTE : r.group === 'system' ? SYSTEM_NOTE : 'Follow the style guide in it.') + ' Tell the builders to read ' + r.dir + '/DESIGN.md first.',
    };
  }
  if (name === 'design_save') {
    const ws = ctx && ctx.root ? path.resolve(ctx.root) : (typeof a.workspacePath === 'string' ? a.workspacePath : '');
    const r = await host.save({ ...a, ...(ws ? { workspacePath: ws } : {}) });
    if (!r || !r.ok) return { error: (r && r.error) || 'The design could not be saved.' };
    return {
      saved: true, name: r.design.name, replaced: Boolean(r.replaced),
      note: 'It is under Custom designs now; the user picks it with /design ' + r.design.name + '. The preview is the sample page you wrote.',
    };
  }
  return { error: 'Unknown design tool.' };
}

module.exports = { defs: DEFS, readDefs: READ_DEFS, lookDefs: LOOK_DEFS, call, setHost };
