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
  description: 'List the skills (reusable know-how an agent works by, one line each) or, with an id, read one in full. Read the skill-creator skill before you make one, and look at the list first so that you extend a skill instead of duplicating it.',
  parameters: S.obj({ id: S.str('A skill id from the list. Leave it out for the list.') }),
};

const SKILL_SAVE = {
  name: 'skill_save',
  description: 'Save a skill of your own so every agent can use it: the lead sees it in its list, a manager gets it with skills: ["<id>"], any agent reads it with skill_get. Only when the user asked for a skill to be made or changed; the skill-creator skill has the method. ' +
    'Keep it compact: the body is read before every job that uses it, so it holds only what changes an agent\'s decisions. An existing id is replaced only with replace: true.',
  parameters: S.obj({
    id: S.str('Lowercase kebab-case, at most 40 characters, e.g. "release-notes".'),
    title: S.str('A short name, at most 60 characters.'),
    use: S.str('One sentence, at most 220 characters: when to use it and for what. The lead and the managers choose skills by this line alone, so it names the trigger and what it covers, not the steps.'),
    body: S.str('The instructions as short imperative lines: the non-obvious, the order that matters, numbers, checks and traps. Usually 15 to 40 lines, under 4000 characters; 8000 is the limit.'),
    sources: S.str('Optional: where the know-how comes from, with the licence if it was taken from a project.'),
    replace: S.bool('true to replace a skill that already has this id (read it with skill_get first).'),
  }, ['id', 'title', 'use', 'body']),
};

const DEFS = [SKILL_GET, SKILL_SAVE];
const READ_DEFS = [SKILL_GET];
const NAMES = new Set(DEFS.map((d) => d.name));

const where = (k) => (k.plugin ? 'plugin ' + k.plugin : k.source === 'extension' ? 'yours' : 'built in');

// ctx: { brain } whether the brain skills are listed too.
async function call(name, args, ctx) {
  const a = args && typeof args === 'object' ? args : {};
  if (name === 'skill_get') {
    const id = String(a.id || '').trim().toLowerCase();
    if (!id) return 'Skills (id [where]: use). Read one in full with skill_get {id}; make or change one with skill_save.\n' + library.skillList(null, { brain: Boolean(ctx && ctx.brain) });
    const k = library.skill(id);
    if (!k) return { error: 'No skill "' + id + '". The skills: ' + library.skills().map((x) => x.id).join(', ') + '.' };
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
