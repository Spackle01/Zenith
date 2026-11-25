'use strict';

// Skill tools, for every agent: skill_get lists the skills (reusable know-how an agent works by) or reads one in full, and
// skill_save writes one of the user's own (/skill-creator). The format, the limits and the file are the library's
// (library.cjs saveSkill); the method is the built-in skill-creator skill, which is kept short on purpose.

const library = require('./library.cjs');

const S = {
  str: (description, extra) => ({ type: 'string', description, ...extra }),
  bool: (description) => ({ type: 'boolean', description }),
  obj: (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false }),
};

const SKILL_GET = {
  name: 'skill_get',
  description: 'Find a skill by words (query), list all (no arguments) or read one by id. Search before you start something that has a method; check before creating to avoid duplicates; read skill-creator first.',
  parameters: S.obj({ id: S.str('Skill id to read in full.'), query: S.str('Words for what you need, e.g. "slide layout contrast"; returns the best matches.') }),
};

const SKILL_SAVE = {
  name: 'skill_save',
  description: 'Save a custom skill for all agents (only when user asks; see skill-creator). Keep body short since every using agent loads it. Needs replace: true to overwrite.',
  parameters: S.obj({
    id: S.str('Lowercase kebab-case (<=40 chars), e.g. "release-notes".'),
    title: S.str('Short title (<=60 chars).'),
    use: S.str('One sentence (<=220 chars): trigger and scope (used to select skills).'),
    body: S.str('Short imperative rules, numbers, checks, traps (15-40 lines, <4000 chars; max 8000).'),
    sources: S.str('Optional origin/licence.'),
    replace: S.bool('true to overwrite existing id (read first).'),
  }, ['id', 'title', 'use', 'body']),
};

const DEFS = [SKILL_GET, SKILL_SAVE];
const READ_DEFS = [SKILL_GET];
const NAMES = new Set(DEFS.map((d) => d.name));

const where = (k) => (k.plugin ? 'plugin ' + k.plugin : k.source === 'extension' ? 'yours' : 'built in');

// ctx: { brain, provider? } whether the brain skills are listed too, or a studio-scoped skill provider.
async function call(name, args, ctx) {
  const a = args && typeof args === 'object' ? args : {};
  const lib = (ctx && ctx.provider) || library;
  if (name === 'skill_get') {
    const id = String(a.id || '').trim().toLowerCase();
    const query = String(a.query || '').trim();
    if (!id && query) {
      const hits = lib.searchSkills(query, { brain: Boolean(ctx && ctx.brain) });
      if (!hits.length) return 'No skill matches "' + query.slice(0, 80) + '". Try other words, or skill_get with no arguments lists them all (' + lib.skills().length + ').';
      return 'Skills that match "' + query.slice(0, 80) + '" (best first). Read one in full with skill_get {id}.\n' + hits.map(lib.skillLine).join('\n');
    }
    if (!id) return 'Skills (id [where]: use). Read one in full with skill_get {id}; make or change one with skill_save.\n' + lib.skillList(null, { brain: Boolean(ctx && ctx.brain) });
    const k = lib.skill(id);
    if (!k) {
      const brainOn = Boolean(ctx && ctx.brain);
      const idHits = lib.skills().filter((x) => (!x.brain || brainOn) && (x.id.startsWith(id) || x.id.includes(id)));
      const searchHits = lib.searchSkills(id.replace(/[-_]+/g, ' '), { brain: brainOn, limit: 3 });
      const seen = new Set();
      const near = [...idHits, ...searchHits].filter((x) => !seen.has(x.id) && seen.add(x.id)).slice(0, 3);
      return { error: 'No skill "' + id + '".' + (near.length ? ' Close: ' + near.map((x) => x.id).join(', ') + '.' : ' The skills: ' + lib.skills().map((x) => x.id).join(', ') + '.') };
    }
    return { id: k.id, title: k.title, use: k.use, where: where(k), ...(k.sources ? { sources: k.sources } : {}), body: k.body };
  }
  if (name === 'skill_save') {
    const r = library.saveSkill(a, a.replace === true);
    if (r.error) return { error: r.error };
    return {
      saved: true, id: r.id, replaced: r.replaced, chars: r.chars, file: r.file,
      note: (r.shadows ? 'It takes the place of the built-in skill of that id for every agent; deleting the file brings the built-in one back. ' : '') +
        'It is in the library now: the lead sees it in its skill list, a manager gets it with skills: ["' + r.id + '"], any agent reads it with skill_get.' +
        (r.chars > 4000 ? ' It is long: every agent that uses it pays for every line, so cut what would be done anyway.' : ''),
    };
  }
  return { error: 'Unknown skill tool.' };
}

module.exports = { defs: DEFS, readDefs: READ_DEFS, NAMES, call };
