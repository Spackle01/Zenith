'use strict';

// Hierarchical ZENITH.md / AGENTS.md loader backed by Rust `zenith-vcs::agents_md`.

const os = require('node:os');
const path = require('node:path');
const rust = require('./rust-bridge.cjs');

const NAMES = ['ZENITH.md', 'AGENTS.md'];
const PROJECT_CHARS = 12000;
const NESTED_CHARS = 4000;

const globalDir = () => process.env.ZENITH_AGENTS_HOME || path.join(os.homedir(), '.agents');

function noteOf(dir) {
  return rust.callSync('vcs.agents_md.note_of', { dir });
}

function projectNotes(root) {
  return rust.callSync('vcs.agents_md.project_notes', {
    globalDir: globalDir(),
    ...(root ? { root } : {}),
  });
}

function foldersBelow(root, file) {
  return rust.callSync('vcs.agents_md.folders_below', { root, file });
}

function nestedNotes(root, file, seen) {
  if (!root || !file) return '';
  const res = rust.callSync('vcs.agents_md.nested_notes', {
    root,
    file,
    seen: seen ? Array.from(seen) : [],
  });
  if (seen && Array.isArray(res.seen)) {
    for (const k of res.seen) seen.add(k);
  }
  return res.text || '';
}

module.exports = { NAMES, noteOf, projectNotes, nestedNotes, foldersBelow, PROJECT_CHARS, NESTED_CHARS };
