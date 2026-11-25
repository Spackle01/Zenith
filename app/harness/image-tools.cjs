'use strict';

// view_image: look at a picture. It is the one way an agent sees a file: a picture the user attached, a page
// screenshot, an image it downloaded or made. The picture is prepared (vision.cjs: a size providers take) and
// queued for the agent that asked; the engine puts it into the conversation after the tool round, as a picture
// for a model that can see and as a description (written by one that can) for a model that cannot.
// It reads files only: the workspace, the folder of the user's attachments, the places Zenith itself writes to and, when the user
// asks for a picture elsewhere, that file (approveOutside: Zenith asks first in Ask access, lets it through in Turbo).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const rust = require('../rust-bridge.cjs');
const vision = require('../vision.cjs');

const MAX_PICTURES = 6;
const def = rust.callSync('tools.defs.get', { group: 'image' })[0];

const within = (root, abs) => {
  const fold = process.platform === 'win32';
  const r = fold ? path.resolve(root).toLowerCase() : path.resolve(root);
  const a = fold ? path.resolve(abs).toLowerCase() : path.resolve(abs);
  return a === r || a.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
};

function createImageTools(options) {
  const o = options || {};
  const getRoot = typeof o.getRoot === 'function' ? o.getRoot : () => null;
  const extra = typeof o.extraRoots === 'function' ? o.extraRoots : () => [];
  const granted = new Set();          // pictures outside the workspace the user let through, until the turn ends
  const forgetGrants = () => granted.clear();

  async function locate(agent, raw) {
    const s = String(raw || '').trim().replace(/^["']|["']$/g, '');
    if (!s) return { error: 'Give the path of a picture.' };
    const root = getRoot();
    const home = /^~(?:[\\/]|$)/.test(s) ? path.join(os.homedir(), s.slice(1)) : s;
    const abs = path.isAbsolute(home) ? path.resolve(home) : root ? path.resolve(root, home) : null;
    if (!abs) return { error: 'No workspace folder is open, so a relative path cannot be found: give the full path of the picture.' };
    const allowed = [root, ...extra()].filter(Boolean);
    if (!allowed.some((r) => within(r, abs)) && !granted.has(abs.toLowerCase())) {
      if (typeof o.approveOutside !== 'function') return { error: s + ' is outside the workspace; only pictures in the workspace can be looked at.' };
      let ok = false;
      try { ok = Boolean(await o.approveOutside(agent, { command: 'view_image ' + abs, description: 'Outside the workspace' })); } catch (e) { ok = false; }
      if (!ok) return { error: 'The user did not allow looking at ' + s + ', which is outside the workspace.' };
      granted.add(abs.toLowerCase());
    }
    const shown = root && within(root, abs) ? path.relative(root, abs).split(path.sep).join('/') : path.basename(abs);
    return { abs, shown };
  }

  // A name a model wrote slightly wrong: HTML entities in it ("&quot;" for a quote), or the ending left off or changed. The one file it can only
  // mean is used; otherwise the nearest names in the folder are offered. -> { abs } | { hint } | null
  const ENTITIES = { '&quot;': '"', '&amp;': '&', '&#39;': "'", '&apos;': "'", '&lt;': '<', '&gt;': '>' };
  async function nearest(abs) {
    const dir = path.dirname(abs), base = path.basename(abs);
    const decoded = base.replace(/&(?:quot|amp|apos|lt|gt|#39);/g, (m) => ENTITIES[m]);
    if (decoded !== base) { try { if ((await fs.promises.stat(path.join(dir, decoded))).isFile()) return { abs: path.join(dir, decoded) }; } catch (e) { /* not that either */ } }
    let names;
    try { names = await fs.promises.readdir(dir); } catch (e) { return null; }
    const stem = (n) => n.replace(/\.[^.]+$/, '').toLowerCase();
    const same = names.filter((n) => vision.isImageName(n) && stem(n) === stem(decoded));
    if (same.length === 1) return { abs: path.join(dir, same[0]) };
    const close = names.filter((n) => vision.isImageName(n) && n.slice(0, 6).toLowerCase() === decoded.slice(0, 6).toLowerCase()).slice(0, 3);
    return close.length ? { hint: ' Pictures there with a similar name: ' + close.join(', ') + '.' } : null;
  }

  async function call(agent, name, args) {
    if (name !== 'view_image') return { error: 'Unknown tool: ' + name };
    const a = args && typeof args === 'object' ? args : {};
    const asked = (Array.isArray(a.paths) && a.paths.length ? a.paths : [a.path]).filter((p) => p !== undefined && p !== null && String(p).trim()).slice(0, MAX_PICTURES);
    if (!asked.length) return { error: 'Give path (one picture) or paths (several).' };
    const question = typeof a.question === 'string' ? a.question.trim().slice(0, 600) : '';
    const done = [], failed = [];
    for (let p of asked) {
      let t = await locate(agent, p);
      if (t.error) { failed.push(t.error); continue; }
      let img = await vision.fromFile(t.abs);
      let hint = '';
      if (img.error && /^No such file/.test(img.error)) {
        const near = await nearest(t.abs);
        if (near && near.abs) {
          const fixed = await vision.fromFile(near.abs);
          if (!fixed.error) { img = fixed; const root = getRoot(); t = { abs: near.abs, shown: root && within(root, near.abs) ? path.relative(root, near.abs).split(path.sep).join('/') : path.basename(near.abs) }; }
        } else if (near && near.hint) hint = near.hint;
      }
      if (img.error) { failed.push(t.shown + ': ' + img.error + hint); continue; }
      vision.push(agent, { name: t.shown, mediaType: img.mediaType, data: img.data, width: img.width, height: img.height, question });
      done.push(t.shown + ' (' + img.width + '×' + img.height + (img.scaled ? ', scaled down from ' + img.scaled.width + '×' + img.scaled.height : '') + ', ' + Math.max(1, Math.round(img.bytes / 1024)) + ' KB)');
    }
    if (!done.length) return { error: failed.join(' ') };
    return 'Shown: ' + done.join('; ') + '.' + (failed.length ? ' Not shown: ' + failed.join(' ') : '');
  }

  return { defs: [def], call, forgetGrants };
}

module.exports = { createImageTools, def };
