'use strict';

// The library: manager presets and skills loaded and persisted via Rust (`zenith-knowledge::library`).

const path = require('node:path');
const plugins = require('../plugins.cjs');
const rust = require('../rust-bridge.cjs');

const BUILT_IN = { presets: rust.asarUnpacked(path.join(__dirname, 'presets')), skills: rust.asarUnpacked(path.join(__dirname, 'skills')) };
const LEVELS = ['low', 'medium', 'high'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const PHASES = ['concept', 'research', 'design', 'build', 'compose', 'review'];
const TTL = 3000;

function extensionDir(kind) {
  try { return path.join(require('electron').app.getPath('userData'), 'extensions', kind); } catch (e) { return null; }
}

let cache = null, cacheAt = 0, pluginRevision = -1, rev = 0;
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
  const skills = new Map((res.skills || []).map((k) => [k.id, k]));
  const presets = new Map((res.presets || []).map((p) => [p.id, p]));
  cache = { skills, presets };
  cacheAt = Date.now();
  pluginRevision = revision;
  return cache;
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
  if (res && res.ok) { cache = null; rev++; }
  return res;
}

function savePreset(spec, opts = {}) {
  const dir = opts.dir || extensionDir('presets');
  if (!dir) return { error: 'The presets folder is not available.' };
  const res = rust.callSync('knowledge.library.save_preset', { presetsDir: dir, spec: spec || {} });
  if (res && res.ok) { cache = null; rev++; }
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
  if (res && res.ok) { cache = null; rev++; }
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

const queryLib = (op, extra = {}) => {
  const contrib = plugins.contributions();
  return rust.callSync('knowledge.library.query', {
    builtinSkillsDir: BUILT_IN.skills, builtinPresetsDir: BUILT_IN.presets,
    ...(extensionDir('skills') ? { extSkillsDir: extensionDir('skills') } : {}),
    ...(extensionDir('presets') ? { extPresetsDir: extensionDir('presets') } : {}),
    extraSkills: contrib.skills || [], extraPresets: contrib.presets || [], op, ...extra,
  });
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
  reload() { cache = null; rev++; },
  revision() { return rev + plugins.revision(); },
  extensionDir, searchSkills, skillLine: (k) => '- ' + k.id + mark(k) + ': ' + (k.use || k.title),
  saveSkill, savePreset, deletePreset, LEVELS, EFFORTS, PHASES,
};
