'use strict';

// Design tools: what designs exist, reading one in full, copying one into the workspace for the builders, and
// making a new one that appears in the Design pane.
//
// A design is a design system (a DESIGN.md with real tokens and component CSS), a slide template (a DESIGN.md plus
// the template.html to build the deck from) or one made here. design_get and design_use are what make a picked design
// exact: the prompt only carries its short brief, these two put the whole document in front of the agent that
// builds. design_save renders the sample page the model writes into the preview the user sees, so the model has to
// deliver a page, not a description.

const S = {
  str: (description, extra) => ({ type: 'string', description, ...extra }),
  arr: (items, description) => ({ type: 'array', items, description }),
  obj: (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false }),
};

let host = {
  list: () => ({ systems: [], templates: [], custom: [] }),
  get: () => ({ ok: false, error: 'Designs are not available.' }),
  use: () => ({ ok: false, error: 'Designs are not available.' }),
  save: async () => ({ ok: false, error: 'Designs are not available.' }),
};
function setHost(h) { if (h && typeof h === 'object') host = { ...host, ...h }; }

const DESIGN_LIST = {
  name: 'design_list',
  description: 'List the designs Zenith has: design systems (Carbon, Primer, Mantine, shadcn/ui, daisyUI, Zag, Arwes, Wired Elements, ascii/ui, clay, Frontend Slides), slide templates, and designs made here (name and one line each). ' +
    'Use it before you pick a style or when the user asks what designs there are.',
  parameters: S.obj({}),
};

const DESIGN_GET = {
  name: 'design_get',
  description: 'Read a design in full. A design system comes back whole: its tokens as :root variables, the idea, colours, typography, layout, depth and shape, motion, the component CSS and markup, and the do and don\'t. ' +
    'A slide template is long, so you get its short version and the list of sections; pass `section` (e.g. "Components", "Typography") to read one. A design made here comes back as its style guide. ' +
    'Read the design before you style anything in it, and take every colour, size and radius from it instead of guessing.',
  parameters: S.obj({
    name: S.str('The design\'s name or id from design_list, e.g. "Carbon" or "shadcn/ui".'),
    section: S.str('Optional: the heading of one section to read, e.g. "Components".'),
  }, ['name']),
};

const DESIGN_USE = {
  name: 'design_use',
  description: 'Copy a design into the workspace as design/<id>/: DESIGN.md, and for a slide template its template.html (and the scripts it needs). ' +
    'Do it once when a design is picked, then tell every builder in its task to follow design/<id>/DESIGN.md; the builders read it with the file tools, so they work from the real design and not from your summary.',
  parameters: S.obj({
    name: S.str('The design\'s name or id from design_list.'),
  }, ['name']),
};

const DESIGN_SAVE = {
  name: 'design_save',
  description: 'Save a design made here, so it appears under "Custom designs" in the Design pane and can be picked with /design <name>. ' +
    'The sample page you pass is rendered offscreen at 1200×630 and becomes the design\'s preview picture: write a real page in the style (a hero, a card or a screen), not a list of colors. ' +
    'Saving again under the same name replaces that design.',
  parameters: S.obj({
    name: S.str('The name the user will pick, 2 to 40 characters, e.g. "Copper Editorial".'),
    description: S.str('One sentence, at most 160 characters: what it looks like and where it fits.'),
    style: S.str('The style family in a word or two, e.g. "Editorial", "Neubrutalism", "Glass".'),
    colors: S.arr(S.str('A hex colour.'), 'The palette, 3 to 6 colours, most important first.'),
    fonts: S.arr(S.str('A font family.'), 'The typefaces it uses, 1 to 3.'),
    guide: S.str('The style guide an agent works by when this design is picked: background and text colours with hex, accent, type scale, radii, spacing, the signature effect, and one do and one avoid. Plain instructions, at most 4000 characters.'),
    html: S.str('A complete, self-contained sample page (HTML with its own CSS) that shows the look. It is rendered at 1200×630, so make one strong screen. No external scripts; inline SVG icons only.'),
  }, ['name', 'description', 'guide', 'html']),
};

// Reading and copying are for every agent that builds; making a design is for the lead and its managers.
const READ_DEFS = [DESIGN_LIST, DESIGN_GET, DESIGN_USE];
const LOOK_DEFS = [DESIGN_LIST, DESIGN_GET];
const DEFS = [DESIGN_LIST, DESIGN_GET, DESIGN_USE, DESIGN_SAVE];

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
    const r = await host.save(a);
    if (!r || !r.ok) return { error: (r && r.error) || 'The design could not be saved.' };
    return {
      saved: true, name: r.design.name, replaced: Boolean(r.replaced),
      note: 'It is under Custom designs now; the user picks it with /design ' + r.design.name + '. The preview is the sample page you wrote.',
    };
  }
  return { error: 'Unknown design tool.' };
}

module.exports = { defs: DEFS, readDefs: READ_DEFS, lookDefs: LOOK_DEFS, call, setHost };
