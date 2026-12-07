'use strict';
const path = require('node:path'), plugins = require('../plugins.cjs');
const rust = require('../rust-bridge.cjs'), BUILT_IN = { presets: rust.asarUnpacked(path.join(__dirname, 'presets')), skills: rust.asarUnpacked(path.join(__dirname, 'skills')) };
const LEVELS = ['low', 'medium', 'high'], EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'], PHASES = ['concept', 'research', 'design', 'build', 'compose', 'review'], TTL = 3000;
function extensionDir(kind) {
  if (kind === 'skills' && process.env.ZENITH_EXT_SKILLS_DIR) return process.env.ZENITH_EXT_SKILLS_DIR;
  try { return path.join(require('electron').app.getPath('userData'), 'extensions', kind); } catch (e) { return null; }
}
let cache = null, cacheAt = 0, pluginRevision = -1, rev = 0;
const queryCache = new Map(), QUERY_TTL = 30000;
const changeListeners = new Set();
function onChange(fn) {
  if (typeof fn !== 'function') return () => {};
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}
function emitChange(ev) {
  const payload = { at: Date.now(), ...(ev || {}) };
  for (const fn of changeListeners) { try { fn(payload); } catch (_e) {} }
}
function clearCaches() { cache = null; queryCache.clear(); }
function load() {
  const revision = plugins.revision();
  if (cache && pluginRevision === revision && Date.now() - cacheAt < TTL) return cache;
  const contrib = plugins.contributions();
  const res = rust.callSync('knowledge.library.load_all', {
    builtinSkillsDir: BUILT_IN.skills,
    builtinPresetsDir: BUILT_IN.presets,
    ...(extensionDir('skills') ? { extSkillsDir: extensionDir('skills') } : {}),
    ...(extensionDir('presets') ? { extPresetsDir: extensionDir('presets') } : {}),
    extraSkills: contrib.skills || [],
    extraPresets: contrib.presets || [],
  });
  const skills = new Map((res.skills || []).map((k) => [k.id, k])), presets = new Map((res.presets || []).map((p) => [p.id, p]));
  cache = { skills, presets }; cacheAt = Date.now(); pluginRevision = revision; return cache;
}
const mark = (x) => (x.plugin ? ' [plugin: ' + x.plugin + ']' : x.source === 'extension' ? ' [extension]' : '');
function saveSkill(a, replace) {
  const dir = extensionDir('skills');
  if (!dir) return { error: 'The skills folder is not available.' };
  const contrib = plugins.contributions();
  const res = rust.callSync('knowledge.library.save_skill', {
    builtinSkillsDir: BUILT_IN.skills,
    extSkillsDir: dir,
    extraSkills: contrib.skills || [],
    spec: a || {},
    replace: Boolean(replace),
  });
  if (res && res.ok) {
    clearCaches(); rev++;
    emitChange({ action: 'save', id: res.id, path: 'SKILL.md' });
  }
  return res;
}
function skillTree() {
  const contrib = plugins.contributions();
  return rust.callSync('knowledge.library.skill_tree', {
    builtinSkillsDir: BUILT_IN.skills,
    ...(extensionDir('skills') ? { extSkillsDir: extensionDir('skills') } : {}),
    extraSkills: contrib.skills || [],
  });
}
function readSkillFile(id, relPath) {
  return rust.callSync('knowledge.library.read_skill_file', {
    builtinSkillsDir: BUILT_IN.skills,
    ...(extensionDir('skills') ? { extSkillsDir: extensionDir('skills') } : {}),
    id: String(id || ''),
    path: String(relPath || 'SKILL.md'),
  });
}
function writeSkillFile(id, relPath, content, opts = {}) {
  const dir = extensionDir('skills');
  if (!dir) return { error: 'The skills folder is not available.' };
  const res = rust.callSync('knowledge.library.write_skill_file', {
    builtinSkillsDir: BUILT_IN.skills,
    extSkillsDir: dir,
    id: String(id || ''),
    path: String(relPath || 'SKILL.md'),
    content: String(content == null ? '' : content),
  });
  if (res && res.ok) {
    clearCaches(); rev++;
    if (!opts.silent) emitChange({ action: opts.action || 'write', id: res.id, path: res.path, source: opts.source || 'agent' });
  }
  return res;
}
function patchSkillFile(id, relPath, oldStr, newStr, replaceAll, opts = {}) {
  const dir = extensionDir('skills');
  if (!dir) return { error: 'The skills folder is not available.' };
  const res = rust.callSync('knowledge.library.patch_skill_file', {
    builtinSkillsDir: BUILT_IN.skills,
    extSkillsDir: dir,
    id: String(id || ''),
    path: String(relPath || 'SKILL.md'),
    oldStr: String(oldStr == null ? '' : oldStr),
    newStr: String(newStr == null ? '' : newStr),
    replaceAll: Boolean(replaceAll),
  });
  if (res && res.ok) {
    clearCaches(); rev++;
    if (!opts.silent) emitChange({ action: 'patch', id: res.id, path: res.path, source: opts.source || 'agent' });
  }
  return res;
}
function renameSkillEntry(req = {}, opts = {}) {
  const dir = extensionDir('skills');
  if (!dir) return { error: 'The skills folder is not available.' };
  const res = rust.callSync('knowledge.library.rename_skill_entry', {
    extSkillsDir: dir,
    oldId: String(req.oldId || req.old_id || ''),
    ...(req.newId || req.new_id ? { newId: String(req.newId || req.new_id) } : {}),
    ...(req.oldPath || req.old_path ? { oldPath: String(req.oldPath || req.old_path) } : {}),
    ...(req.newPath || req.new_path ? { newPath: String(req.newPath || req.new_path) } : {}),
  });
  if (res && res.ok) {
    clearCaches(); rev++;
    if (!opts.silent) emitChange({ action: 'rename', id: res.newId || res.id, oldId: res.oldId, path: res.newPath || 'SKILL.md', source: opts.source || 'agent' });
  }
  return res;
}
function deleteSkillEntry(id, relPath, opts = {}) {
  const dir = extensionDir('skills');
  if (!dir) return { error: 'The skills folder is not available.' };
  const res = rust.callSync('knowledge.library.delete_skill_entry', {
    builtinSkillsDir: BUILT_IN.skills,
    extSkillsDir: dir,
    id: String(id || ''),
    ...(relPath ? { path: String(relPath) } : {}),
  });
  if (res && res.ok) {
    clearCaches(); rev++;
    if (!opts.silent) emitChange({ action: 'delete', id: res.id, path: relPath || '', reverted: Boolean(res.reverted), source: opts.source || 'agent' });
  }
  return res;
}
function validateSkill(id) {
  return rust.callSync('knowledge.library.validate_skill', {
    builtinSkillsDir: BUILT_IN.skills,
    ...(extensionDir('skills') ? { extSkillsDir: extensionDir('skills') } : {}),
    id: String(id || ''),
  });
}
function savePreset(spec, opts = {}) {
  const dir = opts.dir || extensionDir('presets');
  if (!dir) return { error: 'The presets folder is not available.' };
  const res = rust.callSync('knowledge.library.save_preset', { presetsDir: dir, spec: spec || {} });
  if (res && res.ok) { clearCaches(); rev++; }
  return res;
}
function deletePreset(id, opts = {}) {
  const dir = opts.dir || extensionDir('presets');
  if (!dir) return { error: 'The presets folder is not available.' };
  const res = rust.callSync('knowledge.library.delete_preset', {
    builtinPresetsDir: BUILT_IN.presets,
    extPresetsDir: dir,
    builtinSkillsDir: BUILT_IN.skills,
    ...(extensionDir('skills') ? { extSkillsDir: extensionDir('skills') } : {}),
    id: String(id || ''),
  });
  if (res && res.ok) { clearCaches(); rev++; }
  return res;
}
function searchSkills(query, opts = {}) {
  return rust.callSync('knowledge.library.search_skills', {
    builtinDir: BUILT_IN.skills,
    ...(extensionDir('skills') ? { extensionDir: extensionDir('skills') } : {}),
    query: String(query || ''),
    brain: Boolean(opts && opts.brain),
    limit: Math.max(1, Math.min(20, Number(opts && opts.limit) || 8)),
  });
}
function smartSearchSkills(query, opts = {}) {
  const contrib = plugins.contributions();
  return rust.callSync('knowledge.library.smart_search', {
    builtinDir: BUILT_IN.skills,
    ...(extensionDir('skills') ? { extensionDir: extensionDir('skills') } : {}),
    extraSkills: contrib.skills || [],
    query: String(query || ''),
    tags: Array.isArray(opts && opts.tags) ? opts.tags.map((t) => String(t || '')) : [],
    brain: Boolean(opts && opts.brain),
    limit: Math.max(1, Math.min(20, Number(opts && opts.limit) || 6)),
    slim: Boolean(opts && opts.slim),
  });
}
const queryLib = (op, extra = {}) => {
  const pRev = plugins.revision(), now = Date.now();
  const key = rev + ':' + pRev + ':' + op + ':' + JSON.stringify(extra);
  const hit = queryCache.get(key);
  if (hit && now - hit.at < QUERY_TTL) return hit.val;
  const contrib = plugins.contributions();
  const val = rust.callSync('knowledge.library.query', {
    builtinSkillsDir: BUILT_IN.skills, builtinPresetsDir: BUILT_IN.presets,
    ...(extensionDir('skills') ? { extSkillsDir: extensionDir('skills') } : {}),
    ...(extensionDir('presets') ? { extPresetsDir: extensionDir('presets') } : {}),
    extraSkills: contrib.skills || [], extraPresets: contrib.presets || [], op, ...extra,
  });
  if (queryCache.size > 64) queryCache.clear();
  queryCache.set(key, { at: now, val });
  return val;
};
function observationsDir() {
  if (process.env.ZENITH_OBS_DIR) return process.env.ZENITH_OBS_DIR;
  try { return path.join(require('electron').app.getPath('userData'), 'skill-observations'); } catch { return null; }
}
const governance = {
  extractRules: (k) => rust.callSync('knowledge.governance.extract_rules', { id: k.id, title: k.title || '', body: k.body || '', rules: Array.isArray(k.rules) ? k.rules : [] }),
  verifyActive: (activeSkills, finalText, toolsUsed, mutatedFiles) => rust.callSync('knowledge.governance.verify_active_skills', { activeSkills, finalText: String(finalText || ''), toolsUsed: toolsUsed || [], mutatedFiles: Boolean(mutatedFiles) }),
  scanObservations: () => { const obsDir = observationsDir(); return obsDir ? rust.callSync('knowledge.governance.scan_observations', { obsDir }) : { ok: true, open: 0, proposed: 0, total: 0, items: [] }; },
  detectAndLog: (payload) => { const obsDir = observationsDir(); return obsDir ? rust.callSync('knowledge.governance.detect_and_log_signals', { obsDir, ...(payload || {}) }) : { ok: true, logged: [] }; },
  proposeUpdate: (obsId) => { const obsDir = observationsDir(); return obsDir ? rust.callSync('knowledge.governance.propose_update', { builtinSkillsDir: BUILT_IN.skills, ...(extensionDir('skills') ? { extSkillsDir: extensionDir('skills') } : {}), obsDir, obsId: String(obsId || '') }) : { ok: false, error: 'Observation folder unavailable.' }; },
  approveProposal: (obsId) => { const obsDir = observationsDir(), ext = extensionDir('skills'); if (!obsDir || !ext) return { ok: false, error: 'Skills folder unavailable.' }; const res = rust.callSync('knowledge.governance.approve_proposal', { builtinSkillsDir: BUILT_IN.skills, extSkillsDir: ext, obsDir, obsId: String(obsId || '') }); if (res && res.ok) { clearCaches(); rev++; emitChange({ action: 'proposal_approved', id: res.skill, path: 'SKILL.md' }); } return res; },
  dismissProposal: (obsId, reason) => { const obsDir = observationsDir(); return obsDir ? rust.callSync('knowledge.governance.dismiss_proposal', { obsDir, obsId: String(obsId || ''), ...(reason ? { reason: String(reason) } : {}) }) : { ok: false, error: 'Observation folder unavailable.' }; },
};
module.exports = {
  preset: (id) => load().presets.get(String(id || '').trim().toLowerCase()) || null,
  skill: (id) => load().skills.get(String(id || '').trim().toLowerCase()) || null,
  presets: () => [...load().presets.values()],
  skills: () => [...load().skills.values()],
  known: (ids) => queryLib('known', { ids: Array.isArray(ids) ? ids.map((x) => String(x || '')) : [] }),
  unknown: (ids) => queryLib('unknown', { ids: Array.isArray(ids) ? ids.map((x) => String(x || '')) : [] }),
  skillText: (ids) => queryLib('skillText', { ids: Array.isArray(ids) ? ids.map((x) => String(x || '')) : [] }),
  presetList: () => queryLib('presetList'),
  skillList: (ids, opts) => queryLib('skillList', { ...(Array.isArray(ids) ? { ids: ids.map(String) } : {}), brain: Boolean(opts && opts.brain) }),
  compactSkillList: (query, opts) => queryLib('compactSkillList', { query: String(query || ''), brain: Boolean(opts && opts.brain) }),
  reload() { clearCaches(); rev++; },
  revision() { return rev + plugins.revision(); },
  onChange, emitChange,
  extensionDir, searchSkills, smartSearchSkills,
  skillTree, readSkillFile, writeSkillFile, patchSkillFile, renameSkillEntry, deleteSkillEntry, validateSkill,
  governance,
  skillLine: (k) => '- ' + k.id + mark(k) + ': ' + (k.use || k.title),
  saveSkill, savePreset, deletePreset, LEVELS, EFFORTS, PHASES,
};
