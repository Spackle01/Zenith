'use strict';
const os = require('node:os'), path = require('node:path'), rust = require('./rust-bridge.cjs'), NAMES = ['ZENITH.md', 'AGENTS.md'];
const PROJECT_CHARS = 12000, NESTED_CHARS = 4000, globalDir = () => process.env.ZENITH_AGENTS_HOME || path.join(os.homedir(), '.agents');
function noteOf(dir) { return rust.callSync('vcs.agents_md.note_of', { dir }); }
function projectNotes(root) {
  return rust.callSync('vcs.agents_md.project_notes', {
    globalDir: globalDir(),
    ...(root ? { root } : {}),
  });
}
function foldersBelow(root, file) { return rust.callSync('vcs.agents_md.folders_below', { root, file }); }
function nestedNotes(root, file, seen) {
  if (!root || !file) return '';
  const res = rust.callSync('vcs.agents_md.nested_notes', {
    root,
    file,
    seen: seen ? Array.from(seen) : [],
  });
  if (seen && Array.isArray(res.seen)) { for (const k of res.seen) seen.add(k); }
  return res.text || '';
}
module.exports = { NAMES, noteOf, projectNotes, nestedNotes, foldersBelow, PROJECT_CHARS, NESTED_CHARS };
