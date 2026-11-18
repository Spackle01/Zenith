'use strict';

// view_image: look at a picture. It is the one way an agent sees a file: a picture the user attached, a page
// screenshot, an image it downloaded or made. The picture is prepared (vision.cjs: a size providers take) and
// queued for the agent that asked; the engine puts it into the conversation after the tool round, as a picture
// for a model that can see and as a description (written by one that can) for a model that cannot.
// It reads files only: the workspace, the folder of the user's attachments, the places Zenith itself writes to and, when the user
// asks for a picture elsewhere, that file (approveOutside: Zenith asks first in Ask access, lets it through in Turbo).

const os = require('node:os');
const path = require('node:path');
const vision = require('../vision.cjs');

const MAX_PICTURES = 6;

const def = {
  name: 'view_image',
  description:
    'Look at a picture: a png, jpg, webp, gif, bmp, svg or avif file in the workspace (a picture the user attached, a screenshot, something you downloaded or made). ' +
    'It comes into your context right after this call, so you can see it; give several paths to see several at once. If your model cannot see pictures, a vision model describes it for you instead: say in question what you need to know. ' +
    'Use it to check how a page, slide or design looks, to read a screenshot or mockup, and to compare a result with a reference. Not for text files: use read.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'The picture, relative to the workspace (or the full path of an attached file, or of a picture elsewhere that the user asked you to look at).' },
      paths: { type: 'array', items: { type: 'string' }, description: 'Several pictures instead of path (at most ' + MAX_PICTURES + ').' },
      question: { type: 'string', description: 'What to look for or find out. Optional; it steers the description when you cannot see pictures yourself.' },
    },
    required: [],
    additionalProperties: false,
  },
};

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

  async function call(agent, name, args) {
    if (name !== 'view_image') return { error: 'Unknown tool: ' + name };
    const a = args && typeof args === 'object' ? args : {};
    const asked = (Array.isArray(a.paths) && a.paths.length ? a.paths : [a.path]).filter((p) => p !== undefined && p !== null && String(p).trim()).slice(0, MAX_PICTURES);
    if (!asked.length) return { error: 'Give path (one picture) or paths (several).' };
    const question = typeof a.question === 'string' ? a.question.trim().slice(0, 600) : '';
    const done = [], failed = [];
    for (const p of asked) {
      const t = await locate(agent, p);
      if (t.error) { failed.push(t.error); continue; }
      const img = await vision.fromFile(t.abs);
      if (img.error) { failed.push(t.shown + ': ' + img.error); continue; }
      vision.push(agent, { name: t.shown, mediaType: img.mediaType, data: img.data, width: img.width, height: img.height, question });
      done.push(t.shown + ' (' + img.width + '×' + img.height + (img.scaled ? ', scaled down from ' + img.scaled.width + '×' + img.scaled.height : '') + ', ' + Math.max(1, Math.round(img.bytes / 1024)) + ' KB)');
    }
    if (!done.length) return { error: failed.join(' ') };
    return 'Shown: ' + done.join('; ') + '.' + (failed.length ? ' Not shown: ' + failed.join(' ') : '');
  }

  return { defs: [def], call, forgetGrants };
}

module.exports = { createImageTools, def };
