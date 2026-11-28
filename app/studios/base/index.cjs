'use strict';
const shared = require('../shared.cjs'), P = shared.prompts, library = shared.library;
const libraryText = (brainOn, query) => {
  const presets = library.presetList(), skills = library.compactSkillList(query, { brain: Boolean(brainOn) });
  return (presets ? 'Available Managers (preset id — name: short selection instruction):\n' + presets : '') +
    (skills ? '\n\nRelevant skills (proactively call get_skill {query|id} before matching tasks / pass via skills):\n' + skills : '');
};
function systemPrompt(opts, team, ctx) {
  // Static prefix first for prompt-cache stability (inspired by OpenCode system.txt, MIT).
  const parts = [P.standing(shared.userInstructions.get())].filter(Boolean);
  const dynamic = [];
  if (opts.plan) {
    parts.push(opts.report ? P.REPORT_RUN : P.PLAN, 'Read project instructions and relevant files first; proactively call get_skill {query} whenever a task matches a domain or workflow.');
  } else {
    if (opts.solo) {
      parts.push(P.SOLO.replace(/\{\{model\}\}/g, () => opts.soloModel || 'the selected'));
      const skills = library.compactSkillList(opts.skillQuery, { brain: false });
      if (skills) dynamic.push('Skills (proactively call get_skill {query|id} before starting matching tasks):\n' + skills);
    } else {
      parts.push(P.TEAM);
      const lib = libraryText(opts.brain, opts.skillQuery);
      if (lib) dynamic.push(lib);
      if (team) dynamic.push(team);
    }
    parts.push(opts.brain ? P.brainTodo(P.WORK) : P.WORK); if (opts.plugins) parts.push(P.PLUGINS); if (opts.decision) parts.push(P.DECISION); if (opts.grant) parts.push(P.DECISION_GRANT);
  }
  parts.push(P.BASE);
  if (opts.brain && ctx && typeof ctx.brainPrompt === 'function') { parts.push(ctx.brainPrompt({ full: opts.solo && !opts.plan, role: 'main', solo: opts.solo, plan: opts.plan })); }
  if (opts.goal) parts.push(P.GOAL); if (ctx && typeof ctx.environment === 'function') parts.push(ctx.environment());
  const notes = ctx && typeof ctx.projectNotes === 'function' ? ctx.projectNotes() : '';
  if (notes) parts.push(notes);
  if (dynamic.length) parts.push(...dynamic);
  return parts.join('\n\n');
}
module.exports = {
  id: 'base',
  name: 'Base Studio',
  placeholder: false,
  tagline: 'Full multi-agent coding, research & orchestration workspace',
  capabilities: {
    subagents: true,
    brain: true,
    incognito: true,
    stageOrb: true,
    managers: true,
    browser: true,
    files: true,
    componentsBoard: false,
    previewBoard: false,
    design: true,
  },
  systemPrompt,
};
