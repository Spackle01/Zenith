'use strict';
const { app } = require('electron'), fs = require('node:fs'), path = require('node:path'), rust = require('../rust-bridge.cjs');
const { createFsTools } = require('../harness/fs-tools.cjs'), { createShellTools } = require('../harness/shell-tools.cjs'), { createViewTools } = require('../harness/view-tools.cjs');
const { createImageTools } = require('../harness/image-tools.cjs'), { createWebTools } = require('../harness/web-tools.cjs'), plugins = require('../plugins.cjs');
let _coreCache = null;
const core = () => (_coreCache ||= rust.callSync('harness.defs.shared_core', {}));
const S = { str: (description, extra) => ({ type: 'string', description, ...extra }), bool: (description, extra) => ({ type: 'boolean', description, ...extra }), num: (description, extra) => ({ type: 'number', description, ...extra }), arr: (items, description) => ({ type: 'array', items, description }), obj: (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false }) };
const spillDir = () => { const d = path.join(app.getPath('userData'), 'spill'); fs.mkdirSync(d, { recursive: true }); return d; };
const attachmentsDir = () => path.join(app.getPath('userData'), 'attachments');
const rel = (p) => String(p || '').split(/[\r\n"<>]/)[0].replace(/\\/g, '/').replace(/^\.\//, '') || '.';
const cut = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
// A studio tool that waits for the work to need it: offered unscoped, when the conversation asks (chat.rs Scope),
// or once the agent turned it on (a skill naming it, a page written: harness unlockFrom).
const offered = (opts, ctx, name, flag) => opts.scoped !== true || Boolean(flag) || Boolean(ctx && typeof ctx.unlocked === 'function' && ctx.unlocked(name));
const skillDefs = (opts, ctx) => (offered(opts, ctx, 'skill_save', opts.skills) ? require('../harness/skill-tools.cjs').defs : require('../harness/skill-tools.cjs').readDefs);
module.exports = {
  offered, skillDefs,
  S, TODO: core().todo, GOAL: core().goal, GOAL_SET: core().goal_set, PRESENT: core().present, ASK_USER: core().ask_user, REQUEST_WORKSPACE: core().request_workspace,
  READ_ONLY: new Set(['read', 'list', 'glob', 'grep']), spillDir, attachmentsDir, rel, cut,
  agentsMd: require('../agents-md.cjs'), changes: require('../changes.cjs'), createFsTools, createShellTools, createViewTools, createImageTools, createWebTools,
  browserTools: require('../harness/browser-tools.cjs'), declaredTools: require('../harness/tools.cjs'), decisionTools: require('../harness/decision-tools.cjs'),
  brain: require('../brain.cjs'), brainTools: require('../harness/brain-tools.cjs'), brainPrompt: require('../harness/brain-prompt.cjs'), brainTasks: require('../brain-tasks.cjs'),
  plugins, pluginTools: require('../harness/plugin-tools.cjs'), designTools: require('../harness/design-tools.cjs'), skillTools: require('../harness/skill-tools.cjs'),
  managerTools: require('../harness/manager-tools.cjs'), library: require('../harness/library.cjs'), prompts: require('../harness/prompts.cjs'), userInstructions: require('../instructions.cjs'),
};
