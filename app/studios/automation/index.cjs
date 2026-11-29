'use strict';
const shared = require('../shared.cjs'), rust = require('../../rust-bridge.cjs'), P = shared.prompts;
function systemPrompt(opts = {}, _team, ctx) {
  const parts = [
    P.standing(shared.userInstructions.get()),
    rust.callSync('studios.prompt.automation', { model: String(opts.soloModel || ''), plan: Boolean(opts.plan), goal: Boolean(opts.goal) }),
    P.BASE,
  ].filter(Boolean);
  if (ctx && typeof ctx.environment === 'function') parts.push(ctx.environment());
  const notes = ctx && typeof ctx.projectNotes === 'function' ? ctx.projectNotes() : '';
  if (notes) parts.push(notes);
  return parts.join('\n\n');
}
function defsFor(role, opts = {}, baseCtx) {
  if (role !== 'main') return [];
  const { files, shell, view, web } = baseCtx;
  if (opts.plan) {
    return files.defs.filter((d) => shared.READ_ONLY.has(d.name)).concat(
      web.defs, shared.skillTools.readDefs, shared.plugins.defs({ plan: true }), shared.TODO, !opts.report ? [shared.ASK_USER] : [],
    );
  }
  return [
    ...files.defs, ...shell.defs, ...(shared.offered(opts, baseCtx, 'page_check', opts.web) ? view.defs : []), ...web.defs,
    ...shared.skillDefs(opts, baseCtx), ...shared.plugins.defs(), ...shared.pluginTools.defs,
    shared.TODO, shared.PRESENT, shared.GOAL_SET, shared.ASK_USER, ...(opts.goal ? [shared.GOAL] : []),
  ];
}
module.exports = {
  id: 'automation',
  name: 'Automation',
  placeholder: true,
  tagline: 'Scheduled workflows, pipelines & integrations (coming soon)',
  capabilities: {
    subagents: false,
    brain: false,
    incognito: false,
    stageOrb: false,
    managers: false,
    browser: true,
    files: true,
    componentsBoard: false,
    previewBoard: false,
    design: false,
  },
  systemPrompt,
  defsFor,
};
