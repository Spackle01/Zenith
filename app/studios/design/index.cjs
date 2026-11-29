'use strict';
const path = require('node:path'), shared = require('../shared.cjs'), prompt = require('./prompt.cjs'), studioTools = require('./tools.cjs');
const components = require('./components.cjs'), brandEngine = require('./brand-engine.cjs'), validate = require('./validate.cjs'), scaffolds = require('./scaffolds.cjs');
const SKILLS_DIR = require('../../rust-bridge.cjs').asarUnpacked(path.join(__dirname, 'skills'));
const IMPORTED_BASE_SKILLS = [
  'design-direction', 'typography', 'custom-font-foundry', 'color', 'layout-spacing', 'ui-craft', 'frontend-composition',
  'accessibility-design', 'motion', 'film-in-code', 'motion-sound-sync', 'remotion-engineering',
  'web-motion-engines', 'canvas-vector-gif', '3d-webgl-math-engines',
  'svg-and-charts', 'visual-qa', 'open-design-resources', 'slide-decks', 'technical-docs',
  'skill-creator', 'clean-code', 'debugging', 'test-and-verify', 'web-research',
];
const skillProvider = shared.createStudioSkillProvider(() => SKILLS_DIR, IMPORTED_BASE_SKILLS);
const compactSkillList = (query) => (query ? skillProvider.searchSkills(query, { limit: 12 }) : skillProvider.skills().slice(0, 14)).map(skillProvider.skillLine).join('\n');
function defsFor(role, opts = {}, baseCtx) {
  if (role !== 'main') return [];
  const { files, shell, view, images, web } = baseCtx;
  if (opts.plan) {
    return files.defs.filter((d) => shared.READ_ONLY.has(d.name)).concat(
      images.defs, shared.designTools.lookDefs, studioTools.defs.filter((d) => d.name === 'design_validate'),
      shared.skillTools.readDefs, shared.plugins.defs({ plan: true }), shared.TODO, !opts.report ? [shared.ASK_USER] : [],
    );
  }
  // the font foundry (1,095 tokens) and the Remotion workflow (767) come with font or video work, or once a
  // skill that uses them is read (custom-font-foundry, motion-pro, remotion-*)
  const own = studioTools.defs.filter((d) => (d.name !== 'design_font' || shared.offered(opts, baseCtx, d.name, opts.fonts))
    && (d.name !== 'design_remotion' || shared.offered(opts, baseCtx, d.name, opts.video || opts.format === 'animation')));
  return [
    ...files.defs, ...shell.defs, ...view.defs, ...images.defs, ...web.defs,
    ...shared.designTools.defs, ...own, ...shared.skillDefs(opts, baseCtx), ...shared.plugins.defs(),
    shared.TODO, shared.PRESENT, shared.GOAL_SET, shared.ASK_USER, ...(opts.goal ? [shared.GOAL] : []),
  ];
}
function describe(name, args, baseDescribe) {
  const own = studioTools.describe(name, args);
  if (own !== null) return own; return name === 'design_save' ? 'Saved custom design ' + shared.cut(args && args.name, 36) : baseDescribe(name, args);
}
async function call(agent, name, args, _signal, baseCtx) {
  if (studioTools.NAMES.has(name)) return baseCtx.fit(await studioTools.call(name, args || {}, { root: baseCtx.root() }));
  if (shared.skillTools.NAMES.has(name)) {
    if (name === 'skill_save' && baseCtx.access() !== 'turbo') {
      if (!(await baseCtx.approve({ agent, command: 'skill_save ' + String((args && args.id) || '').slice(0, 40), description: 'Save a reusable Design Studio skill.' }))) {
        return { error: 'Saving the skill was not allowed.' };
      }
    }
    return baseCtx.fit(await shared.skillTools.call(name, args || {}, {
      brain: false,
      provider: skillProvider,
      onSkillLoad: baseCtx.onSkillLoad,
      onSkillMiss: baseCtx.onSkillMiss,
    }));
  }
  if (shared.designTools.defs.some((d) => d.name === name)) return baseCtx.fit(await shared.designTools.call(name, args || {}, { root: baseCtx.root() })); return undefined;
}
module.exports = {
  id: 'design', name: 'Design Studio', placeholder: false,
  tagline: 'OpenDesign + Claude Design system architect, components & live preview board',
  capabilities: { subagents: false, brain: false, incognito: false, stageOrb: false, managers: false, browser: false, files: false, componentsBoard: true, previewBoard: true, design: true },
  skillsDir: SKILLS_DIR, skillProvider, components, brandEngine, validate, scaffolds, tools: studioTools, defsFor, describe,
  isLooking: (name, args) => studioTools.isLooking(name, args), call,
  systemPrompt: (opts, team, ctx) => prompt.systemPrompt(opts, team, { ...ctx, skillList: compactSkillList }),
};
