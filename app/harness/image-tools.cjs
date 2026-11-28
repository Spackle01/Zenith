'use strict';
const os = require('node:os'), path = require('node:path'), rust = require('../rust-bridge.cjs'), vision = require('../vision.cjs');
const MAX_PICTURES = 6, def = rust.callSync('tools.defs.get', { group: 'image' })[0];
const within = (root, abs) => {
  const fold = process.platform === 'win32', r = fold ? path.resolve(root).toLowerCase() : path.resolve(root), a = fold ? path.resolve(abs).toLowerCase() : path.resolve(abs);
  return a === r || a.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
};
function createImageTools(options) {
  const o = options || {}, getRoot = typeof o.getRoot === 'function' ? o.getRoot : () => null, extra = typeof o.extraRoots === 'function' ? o.extraRoots : () => [];
  const granted = new Set(), forgetGrants = () => granted.clear(), nearest = (abs) => rust.callSync('core.vision.find_nearest', { abs });
  async function locate(agent, raw) {
    const s = String(raw || '').trim().replace(/^["']|["']$/g, '');
    if (!s) return { error: 'Give the path of a picture.' };
    const root = getRoot(), home = /^~(?:[\\/]|$)/.test(s) ? path.join(os.homedir(), s.slice(1)) : s, abs = path.isAbsolute(home) ? path.resolve(home) : root ? path.resolve(root, home) : null;
    if (!abs) return { error: 'No workspace folder is open, so a relative path cannot be found: give the full path of the picture.' };
    if (![root, ...extra()].filter(Boolean).some((r) => within(r, abs)) && !granted.has(abs.toLowerCase())) {
      if (typeof o.approveOutside !== 'function') return { error: s + ' is outside the workspace; only pictures in the workspace can be looked at.' };
      let ok = false; try { ok = Boolean(await o.approveOutside(agent, { command: 'view_image ' + abs, description: 'Outside the workspace' })); } catch {}
      if (!ok) return { error: 'The user did not allow looking at ' + s + ', which is outside the workspace.' }; granted.add(abs.toLowerCase());
    }
    return { abs, shown: root && within(root, abs) ? path.relative(root, abs).split(path.sep).join('/') : path.basename(abs) };
  }
  async function call(agent, name, args) {
    if (name !== 'view_image') return { error: 'Unknown tool: ' + name };
    const a = args && typeof args === 'object' ? args : {};
    const asked = (Array.isArray(a.paths) && a.paths.length ? a.paths : [a.path]).filter((p) => p != null && String(p).trim()).slice(0, MAX_PICTURES);
    if (!asked.length) return { error: 'Give path (one picture) or paths (several).' };
    const question = typeof a.question === 'string' ? a.question.trim().slice(0, 600) : '', done = [], failed = [];
    for (const p of asked) {
      let t = await locate(agent, p); if (t.error) { failed.push(t.error); continue; }
      let img = await vision.fromFile(t.abs), hint = '';
      if (img.error && /^No such file/.test(img.error)) {
        const near = nearest(t.abs);
        if (near && near.abs) {
          const fixed = await vision.fromFile(near.abs);
          if (!fixed.error) { img = fixed; const root = getRoot(); t = { abs: near.abs, shown: root && within(root, near.abs) ? path.relative(root, near.abs).split(path.sep).join('/') : path.basename(near.abs) }; }
        } else if (near && near.hint) hint = near.hint;
      }
      if (img.error) { failed.push(t.shown + ': ' + img.error + hint); continue; }
      vision.push(agent, { name: t.shown, mediaType: img.mediaType, data: img.data, width: img.width, height: img.height, question });
      done.push(t.shown + ' (' + img.width + '×' + img.height + (img.scaled ? ', scaled down from ' + img.scaled.width + '×' + img.scaled.height : '') + ', ' + Math.max(1, Math.round(img.bytes / 1024)) + ' KB)');
    }
    return done.length ? 'Shown: ' + done.join('; ') + '.' + (failed.length ? ' Not shown: ' + failed.join(' ') : '') : { error: failed.join(' ') };
  }
  return { defs: [def], call, forgetGrants };
}
module.exports = { createImageTools, def };
