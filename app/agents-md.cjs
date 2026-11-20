'use strict';

// Notes that people keep for agents in Markdown files, read in three places (the idea is DeepSeek Harness's AGENTS.md hierarchy):
//   global   ~/.agents/AGENTS.md (or ZENITH_AGENTS_HOME): what the user wants from every agent in every project
//   project  ZENITH.md or AGENTS.md in the workspace folder: part of every agent's instructions
//   nested   the same files in a folder below the workspace: an agent is given them the first time it reads or changes a file in
//            that folder, with the result of that tool call, and not again
// Each place has a budget of its own, so a long project file cannot push the global one out of the prompt.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const NAMES = ['ZENITH.md', 'AGENTS.md'];          // the first one that has text is the folder's note
const GLOBAL_CHARS = 6000, PROJECT_CHARS = 12000, NESTED_CHARS = 4000, NESTED_PER_CALL = 3;
const SKIP = new Set(['.git', 'node_modules', '.hg', '.svn', '__pycache__']);

const globalDir = () => process.env.ZENITH_AGENTS_HOME || path.join(os.homedir(), '.agents');

// The note of one folder: { name, text } or null. A file that cannot be read, or has no text, is no note.
function noteOf(dir) {
  for (const name of NAMES) {
    let text;
    try { text = fs.readFileSync(path.join(dir, name), 'utf8').replace(/^﻿/, '').trim(); } catch (e) { continue; }
    if (text) return { name, text };
  }
  return null;
}

const cut = (text, max) => (text.length > max ? text.slice(0, max) + '\n[… cut at ' + max + ' characters]' : text);

// The global note, for the instructions of every agent.
function globalNotes() {
  const note = noteOf(globalDir());
  return note ? 'Global notes (' + note.name + ' of the user, for every project):\n' + cut(note.text, GLOBAL_CHARS) : '';
}

// The notes of the workspace folder itself, and the global ones before them.
function projectNotes(root) {
  const parts = [globalNotes()];
  const note = root ? noteOf(root) : null;
  if (note) parts.push('Project notes (' + note.name + ' in the workspace):\n' + cut(note.text, PROJECT_CHARS));
  return parts.filter(Boolean).join('\n\n');
}

// The folders from just below the root down to the one that holds `file`, outermost first. Nothing for a file outside the root,
// in the root itself, or inside a folder that is not worth reading notes of (node_modules, .git).
function foldersBelow(root, file) {
  const rel = path.relative(path.resolve(root), path.dirname(path.resolve(file)));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return [];
  const parts = rel.split(path.sep);
  if (parts.some((p) => SKIP.has(p))) return [];
  return parts.map((_, i) => path.join(path.resolve(root), ...parts.slice(0, i + 1)));
}

// What an agent is told when it first touches a folder that has a note: text to add to the result of its tool call, '' when there
// is nothing new. `seen` is the agent's own Set of folders it has been given (see forget in the file tools).
function nestedNotes(root, file, seen) {
  if (!root || !file) return '';
  const out = [];
  for (const dir of foldersBelow(root, file)) {
    const key = dir.toLowerCase();
    if (seen.has(key)) continue;
    const note = noteOf(dir);
    if (!note) continue;
    seen.add(key);
    out.push('Notes for ' + path.relative(path.resolve(root), dir).split(path.sep).join('/') + '/ (' + note.name + '):\n' + cut(note.text, NESTED_CHARS));
    if (out.length >= NESTED_PER_CALL) break;
  }
  return out.length ? '\n\n[' + out.join('\n\n') + ']' : '';
}

module.exports = { NAMES, noteOf, projectNotes, nestedNotes, foldersBelow, PROJECT_CHARS, NESTED_CHARS };
