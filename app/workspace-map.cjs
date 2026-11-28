'use strict';
const rust = require('./rust-bridge.cjs'), MAX_CHARS = 2200, MAX_LINES = 28, KEEP_MS = 8000;
let cached = null;
let briefCached = null;
function map(root, now = Date.now()) {
  if (!root) return ''; if (cached && cached.root === root && now - cached.at < KEEP_MS) return cached.text;
  let text = '';
  try { text = rust.callSync('vcs.workspace_map', { root }); } catch { text = ''; }
  cached = { root, at: now, text }; return text;
}
function projectBrief(root, now = Date.now()) {
  if (!root) return ''; if (briefCached && briefCached.root === root && now - briefCached.at < KEEP_MS) return briefCached.text;
  let text = '';
  try { text = rust.callSync('vcs.project_brief', { root }); } catch { text = ''; }
  briefCached = { root, at: now, text }; return text;
}
const forget = () => { cached = null; briefCached = null; };
module.exports = { map, projectBrief, forget, MAX_CHARS, MAX_LINES };
