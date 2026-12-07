'use strict';
const library = require('./library.cjs'), rust = require('../rust-bridge.cjs');
const { defs: DEFS, readDefs: READ_DEFS } = rust.callSync('harness.skill_tool_defs', {});
const NAMES = new Set([...DEFS.map((d) => d.name), 'skill_get']);
const where = (k) => (k.plugin ? 'plugin ' + k.plugin : k.source === 'extension' ? 'yours' : 'built in');

function formatSkillDoc(k) {
  const resources = Array.isArray(k.files) ? k.files.filter((f) => !/^skill\.md$/i.test(f)) : [];
  return {
    id: k.id,
    title: k.title,
    ...(k.category ? { category: k.category } : {}),
    use: k.use,
    where: where(k),
    ...(k.isFolder ? { isFolder: true } : {}),
    ...(Array.isArray(k.files) && k.files.length > 1 ? { files: k.files } : {}),
    ...(resources.length ? { resourceHint: 'Load companion files on demand with get_skill { id: "' + k.id + '", file: "<path>" }.' } : {}),
    ...(Array.isArray(k.tags) && k.tags.length ? { tags: k.tags } : {}),
    ...(Array.isArray(k.triggers) && k.triggers.length ? { triggers: k.triggers } : {}),
    ...(Array.isArray(k.rules) && k.rules.length ? { rules: k.rules } : {}),
    ...(k.sources ? { sources: k.sources } : {}),
    body: k.body,
  };
}

async function call(name, args, ctx) {
  const a = args && typeof args === 'object' ? args : {}, lib = (ctx && ctx.provider) || library;
  const noteLoad = (k) => { if (k && ctx && typeof ctx.onSkillLoad === 'function') { try { ctx.onSkillLoad(k); } catch {} } };
  const noteMiss = (q) => { if (q && ctx && typeof ctx.onSkillMiss === 'function') { try { ctx.onSkillMiss(q); } catch {} } };
  if (name === 'get_skill' || name === 'skill_get') {
    const id = String(a.id || '').trim().toLowerCase();
    const file = String(a.file || '').trim();
    const query = String(a.query || '').trim();
    const tags = Array.isArray(a.tags) ? a.tags.map((t) => String(t || '').trim()).filter(Boolean) : [];
    const limit = Math.max(1, Math.min(15, Number(a.limit) || 6));
    const brain = Boolean(ctx && ctx.brain);

    if (id && file) {
      if (typeof lib.readSkillFile === 'function') {
        const res = lib.readSkillFile(id, file);
        if (res && !res.error) return { id, file: res.path || file, content: res.content || '' };
        return { error: (res && res.error) || 'Could not read "' + file + '" in skill "' + id + '".' };
      }
      return { error: 'Skill companion file reading is not available.' };
    }

    if (id) {
      const k = lib.skill(id);
      if (k) { noteLoad(k); return formatSkillDoc(k); }
      const smart = typeof lib.smartSearchSkills === 'function'
        ? lib.smartSearchSkills(id.replace(/[-_]+/g, ' '), { brain, limit: 4, slim: true })
        : null;
      const near = smart
        ? (smart.hits.length ? smart.hits.map((h) => h.skill) : smart.suggestions || []).slice(0, 4)
        : lib.searchSkills(id.replace(/[-_]+/g, ' '), { brain, limit: 4 });
      noteMiss(id);
      return {
        error: 'No skill "' + id + '".',
        suggestions: near.map((x) => ({ id: x.id, title: x.title, use: x.use })),
        hint: near.length
          ? 'Call get_skill with one of the suggested ids, or call get_skill with a natural-language query.'
          : 'Call get_skill with no arguments to list all available skills.',
      };
    }

    if (query || tags.length) {
      if (typeof lib.smartSearchSkills === 'function') {
        const res = lib.smartSearchSkills(query, { brain, tags, limit, slim: true });
        const hits = Array.isArray(res && res.hits) ? res.hits : [];
        if (!hits.length) {
          noteMiss(query);
          const suggestions = (res && res.suggestions || []).slice(0, 5).map((x) => ({ id: x.id, title: x.title, use: x.use }));
          return {
            query,
            matches: [],
            suggestions,
            totalSkills: res ? res.total : lib.skills().length,
            hint: 'No direct skill match. Try broader domain keywords, check suggestions above, or call get_skill {} to list all skills.',
          };
        }
        const top = hits[0], topFull = () => lib.skill(top.skill.id) || top.skill;
        const autoFull = a.full === true || (a.full !== false && (top.exact || hits.length === 1 || (hits.length > 1 && top.score >= hits[1].score * 1.45)));
        if (autoFull) noteLoad(topFull());
        return {
          query,
          ...(tags.length ? { tags } : {}),
          matches: hits.map((h) => ({
            id: h.skill.id,
            title: h.skill.title,
            use: h.skill.use,
            where: where(h.skill),
            score: h.score,
            matchedOn: h.matchedOn,
            ...(Array.isArray(h.skill.tags) && h.skill.tags.length ? { tags: h.skill.tags } : {}),
          })),
          ...(autoFull ? { topSkill: formatSkillDoc(topFull()) } : {}),
          hint: autoFull
            ? 'Top match loaded in topSkill. Call get_skill { id } for any other match, or get_skill { id, file } for bundled references.'
            : 'Call get_skill { id } to read any matching skill in full.',
        };
      }
      const hits = lib.searchSkills(query, { brain, limit });
      if (!hits.length) { noteMiss(query); return 'No skill matches "' + query.slice(0, 80) + '". Try other words, or get_skill with no arguments lists them all (' + lib.skills().length + ').'; }
      return 'Skills that match "' + query.slice(0, 80) + '" (best first). Read one in full with get_skill {id}.\n' + hits.map(lib.skillLine).join('\n');
    }

    return 'Skills (id [where]: use). Search smartly with get_skill {query}, read one in full with get_skill {id}, or save one with skill_save.\n' + lib.skillList(null, { brain });
  }
  if (name === 'skill_save') {
    const r = library.saveSkill(a, a.replace === true);
    return r.error ? { error: r.error } : rust.callSync('harness.format_skill_save', { result: r });
  }
  return { error: 'Unknown skill tool.' };
}
module.exports = { defs: DEFS, readDefs: READ_DEFS, NAMES, call };
