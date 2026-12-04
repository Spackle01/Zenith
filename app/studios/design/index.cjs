'use strict';
/**
 * Zenith Design Studio — Open CoDesign Engine Integration.
 * Isolated solo visual-craft studio powered by vendored React+Babel sandbox,
 * live source-backed EDITMODE tweaks, comment pinning, Google DESIGN.md systems,
 * headless Electron preview+layout verification, UI kit decomposition, and exporters.
 */
const shared = require('../shared.cjs');
const prompt = require('./prompt.cjs');
const tools = require('./tools.cjs');
const runtime = require('./runtime.cjs');
const editmode = require('./editmode.cjs');
const designMd = require('./design-md.cjs');
const workspace = require('./workspace.cjs');
const previewEngine = require('./preview-engine.cjs');
const exporters = require('./exporters.cjs');

function defsFor(role, opts = {}, baseCtx) {
  if (role !== 'main') return [];
  const { files, shell, images, web } = baseCtx;
  if (opts.plan) {
    return [
      ...files.defs.filter((d) => shared.READ_ONLY.has(d.name)),
      ...images.defs,
      ...tools.defs.filter((d) => d.name === 'inspect_workspace' || d.name === 'skill' || d.name === 'tweaks'),
      ...shared.designTools.lookDefs,
      shared.TODO,
      ...(!opts.report ? [shared.ASK_USER] : []),
    ];
  }
  return [
    ...files.defs,
    ...shell.defs,
    ...images.defs,
    ...web.defs,
    ...tools.defs,
    ...shared.designTools.defs,
    ...shared.plugins.defs(),
    shared.TODO,
    shared.PRESENT,
    shared.GOAL_SET,
    shared.ASK_USER,
    ...(opts.goal ? [shared.GOAL] : []),
  ];
}

function describe(name, args, baseDescribe) {
  const own = tools.describe(name, args);
  if (own !== null) return own;
  if (name === 'design_save') return 'Saved custom design ' + shared.cut(args && args.name, 36);
  return baseDescribe(name, args);
}

async function call(agent, name, args, signal, baseCtx) {
  if (tools.NAMES.has(name)) {
    const out = await tools.call(agent, name, args || {}, signal, { root: baseCtx.root });
    return baseCtx.fit(out);
  }
  if (shared.designTools.defs.some((d) => d.name === name)) {
    const root = typeof baseCtx.root === 'function' ? baseCtx.root() : baseCtx.root;
    return baseCtx.fit(await shared.designTools.call(name, args || {}, { root }));
  }
  return undefined;
}

module.exports = {
  id: 'design',
  name: 'Design Studio',
  placeholder: false,
  tagline: 'Open CoDesign engine — live JSX/HTML canvas, tweaks, comment pins, DESIGN.md & exports',
  capabilities: {
    subagents: false,
    brain: false,
    incognito: false,
    stageOrb: false,
    managers: false,
    browser: false,
    files: false,
    componentsBoard: true,
    previewBoard: true,
    design: true,
  },
  tools,
  runtime,
  editmode,
  designMd,
  workspace,
  previewEngine,
  exporters,
  defsFor,
  describe,
  isLooking: (name, args) => tools.isLooking(name, args),
  call,
  systemPrompt: (opts, team, ctx) => prompt.systemPrompt(opts, team, ctx),
};
