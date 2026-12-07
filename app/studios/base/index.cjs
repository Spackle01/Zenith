'use strict';
const shared = require('../shared.cjs'), P = shared.prompts, library = shared.library;
// Skills every list shows already; a request hint names the others.
const ALWAYS_LISTED = new Set(['test-and-verify', 'visual-qa', 'clean-code']);
const SKILL_NOTE = 'Skills: relevant skills are pre-routed per request; call smart_call { intent } or get_skill { query } for additional domains.';
const libraryText = () => {
  const presets = library.presetList();
  return (presets ? 'Available Managers (preset id — name: short selection instruction):\n' + presets + '\n\n' : '') + SKILL_NOTE;
};
// The system prompt depends only on the mode and the workspace, never on the latest message, so a
// provider's prompt cache keeps the whole conversation warm from one turn to the next. What fits the
// current request goes into that request instead (via Jev routeNote or requestNote fallback).
function systemPrompt(opts, team, ctx) {
  const parts = [P.standing(shared.userInstructions.get())].filter(Boolean);
  const dynamic = [];
  if (opts.plan) {
    parts.push(opts.report ? P.REPORT_RUN : P.PLAN, 'Read project instructions and relevant files first; call smart_call { intent } or get_skill { query } whenever a task matches a domain or workflow.');
  } else {
    if (opts.solo) {
      parts.push(P.SOLO.replace(/\{\{model\}\}/g, () => opts.soloModel || 'the selected'));
      dynamic.push(SKILL_NOTE);
    } else {
      // Without team_portions (see harness assembleDefs) its job kind is left out too.
      parts.push(opts.scoped && !opts.portions ? P.TEAM.split('\n').filter((l) => !/^- The same work on many existing items/.test(l)).join('\n') : P.TEAM);
      dynamic.push(libraryText());
      if (team) dynamic.push(team);
    }
    parts.push(opts.brain ? P.brainTodo(P.WORK) : P.WORK);
    if (P.SMART_CALL) parts.push(P.SMART_CALL);
    if (opts.plugins) parts.push(P.PLUGINS); if (opts.decision) parts.push(P.DECISION); if (opts.grant) parts.push(P.DECISION_GRANT);
  }
  parts.push(P.BASE);
  if (opts.brain && ctx && typeof ctx.brainPrompt === 'function') { parts.push(ctx.brainPrompt({ full: opts.solo && !opts.plan, role: 'main', solo: opts.solo, plan: opts.plan })); }
  if (opts.goal) parts.push(P.GOAL); if (ctx && typeof ctx.environment === 'function') parts.push(ctx.environment());
  const notes = ctx && typeof ctx.projectNotes === 'function' ? ctx.projectNotes() : '';
  if (notes) parts.push(notes);
  if (dynamic.length) parts.push(...dynamic);
  return parts.join('\n\n');
}
// Skills that match the latest request, sent with that request (not in the system prompt).
function requestNote(opts) {
  const query = String((opts && opts.skillQuery) || '').trim();
  if (!query) return '';
  let res;
  try { res = library.smartSearchSkills(query, { brain: Boolean(opts.brain && !opts.solo), limit: 6 }); } catch (e) { return ''; }
  const hits = ((res && res.hits) || []).map((h) => h.skill || h).filter((k) => k && k.id && !ALWAYS_LISTED.has(k.id)).slice(0, 5);
  if (!hits.length) return '';
  return '[Zenith: skills that match this request; load the ones you need with get_skill { id }]\n' + hits.map((k) => '- ' + k.id + ': ' + (k.use || k.title || '')).join('\n');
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
  requestNote,
};
