'use strict';
const shared = require('../shared.cjs'), P = shared.prompts, library = shared.library;
// Skills every list shows already; a request hint names the others.
const ALWAYS_LISTED = new Set(['test-and-verify', 'visual-qa', 'clean-code']);
const libraryText = (brainOn) => {
  const presets = library.presetList(), skills = library.compactSkillList('', { brain: Boolean(brainOn) });
  return (presets ? 'Available Managers (preset id — name: short selection instruction):\n' + presets : '') +
    (skills ? '\n\nSkills (get_skill { id } reads one, get_skill { query } searches; pass them to managers via skills):\n' + skills : '');
};
// The system prompt depends only on the mode and the workspace, never on the latest message, so a
// provider's prompt cache keeps the whole conversation warm from one turn to the next. What fits the
// current request goes into that request instead (see requestNote).
function systemPrompt(opts, team, ctx) {
  const parts = [P.standing(shared.userInstructions.get())].filter(Boolean);
  const dynamic = [];
  if (opts.plan) {
    parts.push(opts.report ? P.REPORT_RUN : P.PLAN, 'Read project instructions and relevant files first; call get_skill { query } whenever a task matches a domain or workflow.');
  } else {
    if (opts.solo) {
      parts.push(P.SOLO.replace(/\{\{model\}\}/g, () => opts.soloModel || 'the selected'));
      const skills = library.compactSkillList('', { brain: false });
      if (skills) dynamic.push('Skills (get_skill { id } reads one, get_skill { query } searches):\n' + skills);
    } else {
      // Without team_portions (see harness assembleDefs) its job kind is left out too.
      parts.push(opts.scoped && !opts.portions ? P.TEAM.split('\n').filter((l) => !/^- The same work on many existing items/.test(l)).join('\n') : P.TEAM);
      const lib = libraryText(opts.brain);
      if (lib) dynamic.push(lib);
      if (team) dynamic.push(team);
    }
    parts.push(opts.brain ? P.brainTodo(P.WORK) : P.WORK); if (opts.plugins) parts.push(P.PLUGINS); if (opts.decision) parts.push(P.DECISION); if (opts.grant) parts.push(P.DECISION_GRANT);
  }
  parts.push(P.BASE);
  if (opts.brain && ctx && typeof ctx.brainPrompt === 'function') { parts.push(ctx.brainPrompt({ full: opts.solo && !opts.plan, role: 'main', solo: opts.solo, plan: opts.plan, live: false })); }
  if (opts.goal) parts.push(P.GOAL); if (ctx && typeof ctx.environment === 'function') parts.push(ctx.environment());
  const notes = ctx && typeof ctx.projectNotes === 'function' ? ctx.projectNotes() : '';
  if (notes) parts.push(notes);
  if (dynamic.length) parts.push(...dynamic);
  return parts.join('\n\n');
}
// What the brain holds as the request is sent (brain-prompt live), unless the history already carries exactly this.
function brainNote(opts, ctx) {
  if (!opts || !opts.brain || !ctx || typeof ctx.brainLive !== 'function') return '';
  const now = ctx.brainLive({ solo: opts.solo, plan: opts.plan });
  if (!now) return '';
  const note = '[Zenith: the brain as this message is sent]\n' + now;
  return typeof ctx.seen === 'function' && ctx.seen(note) ? '' : note;
}
// The brain's state and the skills that match the latest request, sent with that request (not in the system prompt).
function requestNote(opts, ctx) {
  return [brainNote(opts, ctx), skillNote(opts)].filter(Boolean).join('\n\n');
}
function skillNote(opts) {
  const query = String((opts && opts.skillQuery) || '').trim();
  if (!query) return '';
  let res;
  try { res = library.smartSearchSkills(query, { brain: Boolean(opts.brain && !opts.solo), limit: 6, slim: true }); } catch (e) { return ''; }
  // Unasked, so only confident matches: an exact id, or at least two words of the request in the skill's title,
  // tags, use or trigger phrases (one shared word of a long request, like "tokens" or "python", misleads more than
  // it helps), and close to the best of them.
  const need = Math.min(2, Number(res && res.queryTerms) || 2);
  const sure = ((res && res.hits) || []).filter((h) => h && h.skill && h.skill.id && !ALWAYS_LISTED.has(h.skill.id) && (h.exact || (Number(h.terms) || 0) >= need));
  const top = sure.length ? sure[0].score : 0;
  const hits = sure.filter((h) => h.exact || h.score >= top / 2).slice(0, 3).map((h) => h.skill);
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
