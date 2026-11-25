'use strict';

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const rust = require('../rust-bridge.cjs');
const { createFsTools } = require('../harness/fs-tools.cjs');
const { createShellTools } = require('../harness/shell-tools.cjs');
const { createViewTools } = require('../harness/view-tools.cjs');
const { createImageTools } = require('../harness/image-tools.cjs');
const { createWebTools } = require('../harness/web-tools.cjs');

let _coreCache = null;
const core = () => (_coreCache ||= rust.callSync('harness.defs.shared_core', {}));
const plugins = require('../plugins.cjs');

const S = {
  str: (description, extra) => ({ type: 'string', description, ...extra }),
  bool: (description, extra) => ({ type: 'boolean', description, ...extra }),
  num: (description, extra) => ({ type: 'number', description, ...extra }),
  arr: (items, description) => ({ type: 'array', items, description }),
  obj: (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false }),
};

const spillDir = () => { const d = path.join(app.getPath('userData'), 'spill'); fs.mkdirSync(d, { recursive: true }); return d; };
const attachmentsDir = () => path.join(app.getPath('userData'), 'attachments');
const rel = (p) => String(p || '').split(/[\r\n"<>]/)[0].replace(/\\/g, '/').replace(/^\.\//, '') || '.';
const cut = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

function loadStudioSkillDir(dir, fallbackIds) {
  let extSkillsDir = '';
  try { extSkillsDir = path.join(app.getPath('userData'), 'extensions', 'skills'); } catch (e) {}
  const list = rust.callSync('knowledge.library.load_studio_skills', {
    ...(dir ? { studioDir: String(dir) } : {}), fallbackIds: Array.isArray(fallbackIds) ? fallbackIds : [],
    builtinSkillsDir: rust.asarUnpacked(path.join(__dirname, '..', 'harness', 'skills')), ...(extSkillsDir ? { extSkillsDir } : {}),
    extraSkills: plugins.contributions().skills || [],
  });
  return new Map((list || []).map((k) => [k.id, k]));
}

function createStudioSkillProvider(getDir, fallbackIds) {
  const getMap = () => loadStudioSkillDir(typeof getDir === 'function' ? getDir() : getDir, fallbackIds);
  return {
    skills: () => [...getMap().values()],
    skill: (id) => getMap().get(String(id || '').trim().toLowerCase()) || null,
    skillLine: (k) => '- ' + k.id + ': ' + (k.use || k.title),
    skillList: (ids) => { const m = getMap(); return (ids ? ids.map((id) => m.get(id)).filter(Boolean) : [...m.values()]).map((k) => '- ' + k.id + ': ' + (k.use || k.title)).join('\n'); },
    searchSkills(query, opts) {
      const terms = String(query || '').toLowerCase().replace(/[^a-z0-9\s-]+/g, ' ').trim().split(/\s+/).filter((t) => t.length >= 2);
      const all = [...getMap().values()], limit = (opts && opts.limit) || 10;
      if (!terms.length) return all.slice(0, limit);
      return all.map((k) => {
        const hay = (k.id + ' ' + k.title + ' ' + k.use + ' ' + k.body.slice(0, 500)).toLowerCase();
        let score = 0;
        for (const t of terms) score += k.id.includes(t) ? 4 : (k.title + ' ' + k.use).toLowerCase().includes(t) ? 2 : hay.includes(t) ? 1 : 0;
        return score > 0 ? { k, score } : null;
      }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, limit).map((x) => x.k);
    },
  };
}

module.exports = {
  S, TODO: core().todo, GOAL: core().goal, GOAL_SET: core().goal_set, PRESENT: core().present, ASK_USER: core().ask_user,
  READ_ONLY: new Set(['read', 'list', 'glob', 'grep']), spillDir, attachmentsDir, rel, cut, createStudioSkillProvider,
  agentsMd: require('../agents-md.cjs'), changes: require('../changes.cjs'), createFsTools, createShellTools, createViewTools,
  createImageTools, createWebTools, browserTools: require('../harness/browser-tools.cjs'), declaredTools: require('../harness/tools.cjs'),
  decisionTools: require('../harness/decision-tools.cjs'), brain: require('../brain.cjs'), brainTools: require('../harness/brain-tools.cjs'),
  brainPrompt: require('../harness/brain-prompt.cjs'), brainTasks: require('../brain-tasks.cjs'), plugins,
  pluginTools: require('../harness/plugin-tools.cjs'), designTools: require('../harness/design-tools.cjs'),
  skillTools: require('../harness/skill-tools.cjs'), managerTools: require('../harness/manager-tools.cjs'),
  library: require('../harness/library.cjs'), prompts: require('../harness/prompts.cjs'), userInstructions: require('../instructions.cjs'),
};
