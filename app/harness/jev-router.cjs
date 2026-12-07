'use strict';
const fs = require('node:fs');
const path = require('node:path');
const decision = require('../decision.cjs');
const library = require('./library.cjs');
const rust = require('../rust-bridge.cjs');

const ACTIVE_STUDIOS = new Set(['base', 'design', 'skillcreator']);
const DESIGN_TEMPLATES_DIR = path.join(__dirname, '..', 'studios', 'design', 'templates');

function studioSkillCreatorBackend() {
  return require('../studios/skillcreator/backend.cjs');
}

function designSummaryState(root) {
  let hasDesignMd = false;
  if (root && typeof root === 'string') {
    try { hasDesignMd = fs.existsSync(path.join(root, 'DESIGN.md')); } catch {}
  }
  return { hasDesignMd };
}

function gatherStudioCatalog(studio, request, brainOn = false) {
  if (studio === 'design') {
    const res = rust.callSync('studios.codesign.list_resources', { templatesDir: DESIGN_TEMPLATES_DIR });
    const skills = (Array.isArray(res && res.skills) ? res.skills : []).map((s) => ({
      id: s.id,
      title: s.title || s.id,
      use: s.use || s.description || s.id,
      category: 'design',
      tags: [],
      triggers: [],
    }));
    const resources = Array.isArray(res && res.inventoryResources) ? res.inventoryResources : [];
    return { skills, presets: [], resources, folders: [], candidateSkills: [] };
  }
  if (studio === 'skillcreator') {
    let t = { skills: [], folders: [] };
    try { t = studioSkillCreatorBackend().tree() || t; } catch {}
    const skills = (Array.isArray(t.skills) ? t.skills : []).map((s) => ({
      id: s.id,
      title: s.title || s.id,
      use: s.description || s.use || s.title || s.id,
      category: s.category || 'General',
      tags: Array.isArray(s.tags) ? s.tags : [],
      triggers: Array.isArray(s.triggers) ? s.triggers : [],
    }));
    let cand = [];
    if (request) {
      try {
        const smart = library.smartSearchSkills(request, { brain: false, limit: 8 });
        cand = ((smart && smart.hits) || [])
          .filter((h) => h && h.skill && h.skill.id)
          .map((h) => ({ id: h.skill.id, score: Number(h.score) || 0, exact: Boolean(h.exact) }));
      } catch {}
    }
    return {
      skills,
      presets: [],
      resources: [],
      folders: Array.isArray(t.folders) ? t.folders : [],
      candidateSkills: cand,
    };
  }
  const allSkills = (library.skills() || [])
    .filter((k) => Boolean(brainOn) || !k.brain)
    .map((k) => ({
      id: k.id,
      title: k.title || k.id,
      use: k.use || k.title || k.id,
      category: k.category || '',
      tags: Array.isArray(k.tags) ? k.tags : [],
      triggers: Array.isArray(k.triggers) ? k.triggers : [],
    }));
  const presets = (library.presets() || []).map((p) => ({
    id: p.id,
    title: p.title || p.id,
    use: p.use || p.title || p.id,
  }));
  let cand = [];
  if (request) {
    try {
      const smart = library.smartSearchSkills(request, { brain: Boolean(brainOn), limit: 8 });
      cand = ((smart && smart.hits) || [])
        .filter((h) => h && h.skill && h.skill.id)
        .map((h) => ({ id: h.skill.id, score: Number(h.score) || 0, exact: Boolean(h.exact) }));
    } catch {}
  }
  return { skills: allSkills, presets, resources: [], folders: [], candidateSkills: cand };
}

function buildInventory(ctx = {}) {
  const studio = String(ctx.studio || 'base').toLowerCase();
  if (!ACTIVE_STUDIOS.has(studio)) return rust.callSync('harness.jev.inventory', { studio });
  const brainOn = Boolean(ctx.brain);
  const cat = gatherStudioCatalog(studio, String(ctx.request || ctx.intent || ''), brainOn);
  const dm = designSummaryState(ctx.root);
  const inv = rust.callSync('harness.jev.inventory', {
    studio,
    role: String(ctx.role || 'main'),
    solo: Boolean(ctx.solo),
    plan: Boolean(ctx.plan),
    brain: Boolean(ctx.brain),
    hasDecision: ctx.hasDecision !== undefined ? Boolean(ctx.hasDecision) : Boolean(decision.available()),
    format: String(ctx.format || (ctx.scopeHints && ctx.scopeHints.format) || ''),
    hasDesignMd: Boolean(dm.hasDesignMd),
    alreadyLoaded: Array.isArray(ctx.alreadyLoaded) ? ctx.alreadyLoaded : [],
    activeTools: Array.isArray(ctx.activeTools) ? ctx.activeTools : [],
    skills: cat.skills,
    presets: cat.presets,
    resources: cat.resources,
    folders: cat.folders,
  });
  return { inventory: inv, candidateSkills: cat.candidateSkills };
}

function loadSkillBodies(studio, selectedSkills, maxSkills, onSkillLoad) {
  const out = [];
  const list = Array.isArray(selectedSkills) ? selectedSkills.slice(0, maxSkills) : [];
  for (const sk of list) {
    const id = String((sk && sk.id) || '').trim();
    if (!id) continue;
    if (studio === 'design') {
      const loaded = rust.callSync('studios.codesign.load_skill', { name: id, templatesDir: DESIGN_TEMPLATES_DIR });
      if (loaded && loaded.status === 'loaded' && loaded.body) {
        if (typeof onSkillLoad === 'function') {
          try { onSkillLoad({ id: loaded.name || id, title: sk.title || id, body: loaded.body }); } catch {}
        }
        out.push({ id: loaded.name || id, title: sk.title || id, body: loaded.body });
        continue;
      }
    }
    const k = library.skill(id);
    if (k && k.body) {
      if (typeof onSkillLoad === 'function') {
        try { onSkillLoad(k); } catch {}
      }
      out.push({ id: k.id, title: k.title || k.id, body: k.body });
    }
  }
  return out;
}

function loadResourceBodies(studio, selectedResources, alreadyLoaded, maxResources, onResourceLoad) {
  if (studio !== 'design') return [];
  const skip = new Set((Array.isArray(alreadyLoaded) ? alreadyLoaded : []).map((x) => String(x || '').trim().toLowerCase()));
  const out = [];
  const list = Array.isArray(selectedResources) ? selectedResources : [];
  for (const rawId of list) {
    if (out.length >= maxResources) break;
    const id = String(rawId || '').trim();
    if (!id || skip.has(id.toLowerCase())) continue;
    const loaded = rust.callSync('studios.codesign.load_skill', { name: id, templatesDir: DESIGN_TEMPLATES_DIR });
    if (loaded && loaded.status === 'loaded' && loaded.body) {
      const name = loaded.name || id;
      skip.add(name.toLowerCase());
      if (typeof onResourceLoad === 'function') {
        try { onResourceLoad(name); } catch {}
      }
      out.push({ id: name, body: loaded.body });
    }
  }
  return out;
}

async function computeRoutePlan(ctx = {}) {
  const studio = String(ctx.studio || 'base').toLowerCase();
  if (!ACTIVE_STUDIOS.has(studio)) {
    return { enabled: false, unlockedGroups: [], unlockedTools: [], selectedSkills: [], loadedSkills: [], loadedResources: [], routeNote: '' };
  }
  const built = buildInventory(ctx);
  const inventory = built.inventory;
  const candidateSkills = built.candidateSkills || [];
  const request = String(ctx.request || ctx.intent || '').trim();
  const scopeHints = ctx.scopeHints && typeof ctx.scopeHints === 'object' ? ctx.scopeHints : {};
  const workspaceHint = String(ctx.workspaceHint || (ctx.root ? path.basename(String(ctx.root)) : ''));
  const priorHandoffText = typeof ctx.priorHandoff === 'string'
    ? ctx.priorHandoff
    : (ctx.priorHandoff ? [ctx.priorHandoff.goal, ctx.priorHandoff.summary].filter(Boolean).join(' — ') : '');
  const priorHandoffGroups = Array.isArray(ctx.priorHandoffGroups)
    ? ctx.priorHandoffGroups
    : (ctx.priorHandoff && Array.isArray(ctx.priorHandoff.unlockedGroups) ? ctx.priorHandoff.unlockedGroups : []);

  let plan = null;
  const useJev = process.env.ZENITH_JEV_ROUTE !== '0' && decision.available() && request.length > 0;
  if (useJev) {
    const t0 = Date.now();
    try {
      const reqPayload = rust.callSync('harness.jev.build_request', {
        inventory,
        request,
        workspaceHint,
        priorHandoff: priorHandoffText,
        scopeHints,
        candidateSkills,
      });
      if (reqPayload && reqPayload.enabled && Array.isArray(reqPayload.questions) && reqPayload.questions.length) {
        const res = await decision.ask(
          { state: reqPayload.state, questions: reqPayload.questions },
          { timeoutMs: Number(ctx.timeoutMs) || 2500 },
        );
        if (res && res.ok && res.answers) {
          plan = rust.callSync('harness.jev.decode_route', {
            inventory,
            request,
            scopeHints,
            answers: res.answers,
            candidateMap: reqPayload.candidateMap || [],
            latencyMs: Date.now() - t0,
          });
        }
      }
    } catch {}
  }
  if (!plan || !plan.enabled) {
    plan = rust.callSync('harness.jev.route_offline', {
      inventory,
      request,
      scopeHints,
      candidateSkills,
      priorHandoffGroups,
    });
  }
  const maxSkills = Math.max(0, Math.min(3, ctx.maxSkills !== undefined ? Number(ctx.maxSkills) : 3));
  const includeBodies = ctx.includeBodies !== false;
  const alreadySet = new Set((Array.isArray(ctx.alreadyLoaded) ? ctx.alreadyLoaded : []).map((x) => String(x || '').trim().toLowerCase()));
  const filteredSkills = (plan.selectedSkills || []).filter((s) => s && s.id && !alreadySet.has(String(s.id).trim().toLowerCase()));
  const loadedSkills = includeBodies
    ? loadSkillBodies(studio, filteredSkills, maxSkills, ctx.onSkillLoad)
    : [];
  const loadedResources = includeBodies
    ? loadResourceBodies(studio, plan.selectedResources, ctx.alreadyLoaded, 2, ctx.onResourceLoad)
    : [];
  const routeNote = rust.callSync('harness.jev.format_route_note', { plan, loadedSkills, loadedResources });
  return {
    ...plan,
    loadedSkills,
    loadedResources,
    routeNote: typeof routeNote === 'string' ? routeNote : '',
  };
}

async function routeTurn(ctx = {}) {
  return computeRoutePlan(ctx);
}

async function routeSubagent(ctx = {}) {
  const taskText = [ctx.task, ctx.mainRequest ? 'Context: ' + String(ctx.mainRequest).slice(0, 500) : '']
    .filter(Boolean)
    .join('\n');
  return computeRoutePlan({
    ...ctx,
    request: taskText,
    solo: false,
    plan: false,
    maxSkills: ctx.maxSkills !== undefined ? ctx.maxSkills : 2,
  });
}

async function smartCall(args = {}, ctx = {}) {
  const studio = String(ctx.studio || 'base').toLowerCase();
  if (!ACTIVE_STUDIOS.has(studio)) {
    return { error: `smart_call is only active in base, design, and skillcreator studios (got "${studio}").` };
  }
  const role = String(ctx.role || 'main').toLowerCase();
  const activeTools = Array.isArray(ctx.activeTools) ? ctx.activeTools : [];
  const { inventory } = buildInventory(ctx);
  const parsed = rust.callSync('harness.jev.parse_smart_call', { args, inventory });

  if (parsed.mode === 'list') {
    return rust.callSync('harness.jev.format_listing', {
      inventory,
      include: Array.isArray(parsed.include) ? parsed.include : [],
      activeTools,
    });
  }

  const explicitReq = Array.isArray(parsed.explicitUnlock) ? parsed.explicitUnlock : [];
  let explicitTools = [];
  let explicitGroups = [];
  if (explicitReq.length) {
    const resolved = rust.callSync('harness.jev.resolve_unlocks', {
      studio,
      role,
      requested: explicitReq.map(String),
    });
    explicitTools = Array.isArray(resolved && resolved.unlockedTools) ? resolved.unlockedTools : [];
    explicitGroups = Array.isArray(resolved && resolved.unlockedGroups) ? resolved.unlockedGroups : [];
  }

  if (parsed.mode === 'unlock') {
    if (explicitTools.length && typeof ctx.onUnlock === 'function') {
      try { ctx.onUnlock(explicitTools, explicitGroups); } catch {}
    }
    return rust.callSync('harness.jev.format_smart_call_result', {
      source: 'direct',
      unlockedGroups: explicitGroups,
      unlockedTools: explicitTools,
      loadedSkills: [],
      loadedResources: [],
    });
  }

  const includeBodies = parsed.loadSkills !== false;
  const maxSkills = Math.max(0, Math.min(3, Number(parsed.maxSkills) || 2));
  const needText = String(parsed.need || '').trim();
  const routed = await computeRoutePlan({
    ...ctx,
    request: needText || 'general capability assistance',
    includeBodies,
    maxSkills,
    timeoutMs: Number(ctx.timeoutMs) || 4000,
  });

  const seenSkillIds = new Set((routed.loadedSkills || []).map((s) => String(s.id || '').toLowerCase()));
  const extraSkillSpecs = (Array.isArray(parsed.directSkillIds) ? parsed.directSkillIds : [])
    .filter((id) => id && !seenSkillIds.has(String(id).toLowerCase()))
    .map((id) => ({ id, title: id }));
  const directSkills = includeBodies && extraSkillSpecs.length
    ? loadSkillBodies(studio, extraSkillSpecs, 3, ctx.onSkillLoad)
    : [];
  const loadedSkills = [...(routed.loadedSkills || []), ...directSkills];

  const seenResIds = new Set((routed.loadedResources || []).map((r) => String(r.id || '').toLowerCase()));
  const extraResIds = (Array.isArray(parsed.directResourceIds) ? parsed.directResourceIds : [])
    .filter((id) => id && !seenResIds.has(String(id).toLowerCase()));
  const directResources = includeBodies && extraResIds.length
    ? loadResourceBodies(studio, extraResIds, ctx.alreadyLoaded, 2, ctx.onResourceLoad)
    : [];
  const loadedResources = [...(routed.loadedResources || []), ...directResources];

  const skillToolsUnlocked = [];
  if (directSkills.length) {
    const extraToolNames = rust.callSync('harness.policy.unlock_from', {
      studio,
      name: studio === 'design' ? 'skill' : 'get_skill',
      args: {},
      result: directSkills.map((s) => s.body || '').join('\n'),
    });
    if (Array.isArray(extraToolNames)) {
      for (const ut of extraToolNames) if (ut) skillToolsUnlocked.push(ut);
    }
  }

  const unlockedTools = [...new Set([...(routed.unlockedTools || []), ...explicitTools, ...skillToolsUnlocked])];
  const unlockedGroups = [...new Set([...(routed.unlockedGroups || []), ...explicitGroups])];
  if (unlockedTools.length && typeof ctx.onUnlock === 'function') {
    try { ctx.onUnlock(unlockedTools, unlockedGroups); } catch {}
  }

  let handoff = null;
  if (parsed.wantsHandoff && ctx.handoffDir && ctx.root) {
    try {
      handoff = rust.callSync('harness.handoff.load', { dir: ctx.handoffDir, root: ctx.root, maxAgeSecs: 604800 });
    } catch { handoff = null; }
  }

  return rust.callSync('harness.jev.format_smart_call_result', {
    source: (explicitTools.length || directSkills.length || directResources.length) && routed.source === 'offline'
      ? 'direct'
      : (routed.source || 'jev'),
    unlockedGroups,
    unlockedTools,
    loadedSkills: includeBodies ? loadedSkills : (routed.selectedSkills || []),
    loadedResources,
    selectedResources: routed.selectedResources || [],
    presets: routed.selectedPresets || [],
    suggestedSkills: routed.suggestedSkills || [],
    handoff,
  });
}

module.exports = {
  ACTIVE_STUDIOS,
  buildInventory,
  routeTurn,
  routeSubagent,
  smartCall,
};
