'use strict';
const shared = require('../shared.cjs');
const rust = require('../../rust-bridge.cjs');
const backend = require('./backend.cjs');
const skillTools = shared.skillTools;
const P = shared.prompts;

let _cachedDefs = null;
function nativeDefs() {
  if (!_cachedDefs) _cachedDefs = rust.callSync('studios.skillcreator.tool_defs', {});
  return _cachedDefs;
}

let _fallbackWeb = null;
function webToolsFor(ctx) {
  if (ctx && ctx.web) return ctx.web;
  if (!_fallbackWeb) _fallbackWeb = shared.createWebTools({});
  return _fallbackWeb;
}

const NATIVE_NAMES = new Set([
  'skill_tree',
  'skill_read_file',
  'skill_write_file',
  'skill_patch_file',
  'skill_rename',
  'skill_delete',
  'skill_validate',
  'skill_import_github',
  'github_search',
]);

const RESEARCH_WEB_NAMES = new Set(['web_search', 'web_fetch']);

function systemPrompt(opts, _team, ctx) {
  const parts = [
    P.standing(shared.userInstructions.get()),
    rust.callSync('studios.skillcreator.prompt', {}),
    P.BASE,
  ].filter(Boolean);
  if (ctx && typeof ctx.environment === 'function') parts.push(ctx.environment());
  return parts.join('\n\n');
}

function defsFor(role, opts = {}, baseCtx) {
  if (role !== 'main') return [];
  const nd = nativeDefs();
  const webDefs = (webToolsFor(baseCtx).defs || []).filter((d) => RESEARCH_WEB_NAMES.has(d.name));
  const smartCallDefs = Array.isArray(baseCtx && baseCtx.smartCallDefs) ? baseCtx.smartCallDefs : [];
  const policy = rust.callSync('harness.policy.studio_tool_policy', {
    studio: 'skillcreator',
    role,
    opts,
    unlockedTools: (baseCtx && baseCtx.jevUnlocked) || [],
  });
  const readNative = (nd.readDefs || []).filter((d) => d.name !== 'github_search' || policy.research);
  if (opts.plan) {
    return [
      ...skillTools.readDefs,
      ...readNative,
      ...(policy.research ? webDefs : []),
      ...smartCallDefs,
      shared.TODO,
    ];
  }
  const coreNative = Array.isArray(nd.coreDefs) && nd.coreDefs.length
    ? nd.coreDefs
    : (nd.defs || []).filter((d) => ['skill_tree', 'skill_read_file', 'skill_write_file', 'skill_patch_file', 'skill_validate'].includes(d.name));
  const groups = nd.groups || {};
  const nativeList = opts.scoped === true
    ? [
        ...coreNative,
        ...(policy.research && Array.isArray(groups.github_search) ? groups.github_search : []),
        ...(policy.githubImport && Array.isArray(groups.github_import) ? groups.github_import : []),
        ...(policy.manage && Array.isArray(groups.manage) ? groups.manage : []),
      ]
    : (nd.defs || []);
  return [
    ...skillTools.defs,
    ...nativeList,
    ...(policy.research ? webDefs : []),
    ...smartCallDefs,
    shared.TODO,
    shared.GOAL_SET,
    shared.PRESENT,
    shared.ASK_USER,
    ...(opts.goal ? [shared.GOAL] : []),
  ];
}

async function call(agent, name, args, signal, ctx) {
  const a = args && typeof args === 'object' ? args : {};
  if (RESEARCH_WEB_NAMES.has(name)) {
    const web = webToolsFor(ctx);
    const out = await web.call(agent, name, a, signal);
    return ctx && typeof ctx.fit === 'function' ? ctx.fit(out) : out;
  }
  if (skillTools.NAMES.has(name)) {
    if (name === 'skill_save' && ctx && ctx.access && ctx.access() !== 'turbo' && ctx.approve) {
      const ok = await ctx.approve(agent, {
        command: 'skill_save ' + String(a.id || '').slice(0, 40),
        description: 'Save a skill to Zenith\'s skill library.',
      });
      if (!ok) return { error: 'Saving the skill was not allowed.' };
    }
    return skillTools.call(name, a, {
      brain: false,
      onSkillLoad: ctx && ctx.onSkillLoad,
      onSkillMiss: ctx && ctx.onSkillMiss,
    });
  }
  if (!NATIVE_NAMES.has(name)) return undefined;

  if (name === 'github_search') {
    return backend.githubSearch(a.query, {
      skillsOnly: Boolean(a.skills_only),
      limit: a.limit,
    });
  }
  if (name === 'skill_tree') {
    return rust.callSync('studios.skillcreator.filter_tree', {
      tree: backend.tree(),
      source: String(a.source || ''),
      query: String(a.query || ''),
    });
  }
  if (name === 'skill_read_file') {
    return backend.readFile(a.id, a.path || 'SKILL.md');
  }
  if (name === 'skill_validate') {
    return backend.validate(a.id);
  }
  if (name === 'skill_write_file') {
    return backend.writeFile(a.id, a.path || 'SKILL.md', a.content, { source: 'agent' });
  }
  if (name === 'skill_patch_file') {
    return backend.patchFile(a.id, a.path || 'SKILL.md', a.old_str, a.new_str, Boolean(a.replace_all), { source: 'agent' });
  }
  if (name === 'skill_rename') {
    return backend.renameEntry({
      oldId: a.old_id,
      newId: a.new_id,
      oldPath: a.old_path,
      newPath: a.new_path,
    }, { source: 'agent' });
  }
  if (name === 'skill_delete') {
    if (ctx && ctx.access && ctx.access() !== 'turbo' && ctx.approve) {
      const ok = await ctx.approve(agent, {
        command: 'skill_delete ' + String(a.id || '') + (a.path ? '/' + a.path : ''),
        description: 'Delete a custom skill or companion file from Zenith.',
      });
      if (!ok) return { error: 'Deleting the skill entry was not allowed.' };
    }
    return backend.deleteEntry(a.id, a.path || '', { source: 'agent' });
  }
  if (name === 'skill_import_github') {
    return backend.importGithub(a.url, { id: a.id, replace: a.replace !== false, source: 'agent' });
  }
  return undefined;
}

const describe = (name, args, baseDescribe) => {
  const own = rust.callSync('harness.describe', { studio: 'skillcreator', name: String(name || ''), args: args || {} });
  if (own) return own;
  return typeof baseDescribe === 'function' ? baseDescribe(name, args) : null;
};
const isLooking = (name, args) => rust.callSync('harness.is_looking', { studio: 'skillcreator', name: String(name || ''), args: args || {} });
const parallel = (name, args) => isLooking(name, args);

module.exports = { systemPrompt, defsFor, call, describe, isLooking, parallel };
