'use strict';

// Design tools for the lead agent: what designs exist, and making a new one that appears in the
// Design pane. The pane is only as good as these two calls: design_save renders the sample page the
// model writes into the preview the user sees, so the model has to deliver a page, not a description.

const S = {
  str: (description, extra) => ({ type: 'string', description, ...extra }),
  arr: (items, description) => ({ type: 'array', items, description }),
  obj: (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false }),
};

let host = {
  list: () => ({ builtin: [], skills: [], custom: [] }),
  save: async () => ({ ok: false, error: 'Designs are not available.' }),
};
function setHost(h) { if (h && typeof h === 'object') host = { ...host, ...h }; }

const DESIGN_LIST = {
  name: 'design_list',
  description: 'List the design styles and design skills Zenith has, built-in and made here (name, group, one-line description). Use it before you pick a style or when the user asks what designs there are.',
  parameters: S.obj({}),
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

const DEFS = [DESIGN_LIST, DESIGN_SAVE];

async function call(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  if (name === 'design_list') {
    const { builtin, skills, custom } = host.list();
    return JSON.stringify({
      designs: builtin.map((d) => ({ name: d.name, style: d.style, description: d.description })),
      skills: skills.map((s) => ({ name: s.name, kind: s.kind, description: s.description })),
      custom: custom.map((d) => ({ name: d.name, style: d.style, description: d.description })),
    });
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

module.exports = { defs: DEFS, call, setHost };
