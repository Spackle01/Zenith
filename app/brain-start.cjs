'use strict';

// "Always build a brain": with Brain mode on, the project has a brain before the first agent starts, so no
// model has to remember to make one. A new brain comes with
//   - Home.md, the map,
//   - coloured groups for the kinds of notes it will hold (Tasks yellow, Project blue, Decisions green, …),
//     so the graph reads by colour from the first note on,
//   - a seed read from the workspace itself: the layout, the stack and commands, the README's opening. Only
//     what the files say, never a guess; agents correct and extend it as they learn.
// The task lists (Tasks/) join it when a job starts (brain-tasks.cjs).

const fs = require('node:fs');
const path = require('node:path');
const brain = require('./brain.cjs');

const SKIP = new Set(['node_modules', 'brains', 'dist', 'build', 'out', 'coverage', 'target', 'venv', '__pycache__']);
const MANIFESTS = ['package.json', 'requirements.txt', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'composer.json', 'Gemfile', 'CMakeLists.txt', 'Makefile', 'Dockerfile'];
const DOCS = ['README.md', 'README.txt', 'README', 'AGENTS.md', 'ZENITH.md', 'CLAUDE.md'];

const one = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return n && s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
const today = () => new Date().toISOString().slice(0, 10);

function readText(file, max) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > 2 * 1024 * 1024) return '';
    return fs.readFileSync(file, 'utf8').slice(0, max);
  } catch (e) { return ''; }
}

function topLevel(root) {
  let list;
  try { list = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { return []; }
  return list.filter((e) => !e.name.startsWith('.') && !SKIP.has(e.name.toLowerCase()))
    .sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

function layoutNote(entries) {
  const lines = entries.slice(0, 40).map((e) => '- `' + e.name + (e.isDirectory() ? '/' : '') + '`');
  if (entries.length > 40) lines.push('- … and ' + (entries.length - 40) + ' more');
  return {
    path: 'Project/Layout.md', summary: 'What sits at the top of the project folder.',
    body: ['What is at the top level of the project folder (read from the files on ' + today() + '; agents add what each part is for as they learn it).', '', ...lines, '', '- part of [[Home]]', '- see [[Stack and commands]]'].join('\n'),
  };
}

function stackNote(root, entries) {
  const names = new Set(entries.map((e) => e.name));
  const found = MANIFESTS.filter((m) => names.has(m));
  const extra = entries.filter((e) => !e.isDirectory() && /\.(sln|csproj)$/i.test(e.name)).map((e) => e.name);
  const lines = [];
  let pkg = null;
  if (names.has('package.json')) { try { pkg = JSON.parse(readText(path.join(root, 'package.json'), 200000)); } catch (e) { pkg = null; } }
  if (pkg && typeof pkg === 'object') {
    lines.push('- package: `' + one(pkg.name || '', 60) + '`' + (pkg.version ? ' ' + one(pkg.version, 20) : '') + (pkg.description ? ' — ' + one(pkg.description, 140) : ''));
    if (pkg.main) lines.push('- entry: `' + one(pkg.main, 80) + '`');
    const scripts = pkg.scripts && typeof pkg.scripts === 'object' ? Object.entries(pkg.scripts).slice(0, 14) : [];
    if (scripts.length) lines.push('- scripts:', ...scripts.map(([k, v]) => '  - `npm run ' + one(k, 30) + '` — `' + one(v, 90) + '`'));
    const deps = Object.keys(pkg.dependencies || {}).slice(0, 24), dev = Object.keys(pkg.devDependencies || {}).slice(0, 16);
    if (deps.length) lines.push('- dependencies: ' + deps.map((d) => '`' + d + '`').join(', '));
    if (dev.length) lines.push('- dev dependencies: ' + dev.map((d) => '`' + d + '`').join(', '));
  }
  const others = [...found.filter((m) => m !== 'package.json'), ...extra];
  if (others.length) lines.push('- also present: ' + others.map((m) => '`' + m + '`').join(', '));
  if (!lines.length) return null;
  return {
    path: 'Project/Stack and commands.md', summary: 'Manifests, scripts and dependencies as the project files state them.',
    body: ['Read from the project\'s own manifests on ' + today() + '. Commands that were actually run and worked belong in How-to notes.', '', ...lines, '', '- part of [[Home]]', '- see [[Layout]]'].join('\n'),
  };
}

function overviewNote(root, entries) {
  const names = new Set(entries.map((e) => e.name));
  const doc = DOCS.find((d) => names.has(d));
  if (!doc) return null;
  const raw = readText(path.join(root, doc), 6000);
  const text = raw.replace(/\r/g, '').split('\n')
    .filter((l) => !/^\s*(!\[|\[!\[|<img|<p\b|<\/p>|<div|<\/div>|<br|<a\b|<\/a>|<h\d|<\/h\d)/i.test(l))
    .join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) return null;
  const excerpt = text.split('\n').slice(0, 28).join('\n').slice(0, 1800).replace(/^#{1,6}\s+/gm, '');
  return {
    path: 'Project/Overview.md', summary: one(excerpt.split('\n').find((l) => l.trim() && !/^[-*>|`]/.test(l.trim())) || 'What the project is.', 140),
    body: ['> [!info] Seeded from ' + doc + ' on ' + today() + '. Agents correct it when they learn better.', '', excerpt, '', '- part of [[Home]]', '- see [[Layout]], [[Stack and commands]]'].join('\n'),
  };
}

// The brain of the open project: made when there is none, coloured, seeded once.
function ensure() {
  const root = brain.root();
  if (!root) return { ok: false, error: 'No project is open.' };
  let name = brain.resolveName('');
  let created = false;
  if (!name) {
    const made = brain.createBrain(brain.brainName(path.basename(root)) || 'Main', {
      purpose: 'What the agents of ' + (path.basename(root) || 'this project') + ' know and are doing: decisions, how-tos, gotchas and the task lists (Tasks/) the team works from.',
    });
    if (!made.ok) return { ok: false, error: made.error };
    name = made.id;
    created = true;
  }
  brain.ensureKindGroups(name);
  const seeded = [];
  const rootDir = path.join(brain.brainsRoot(), name);
  const marker = path.join(rootDir, '.zenith', 'seeded.json');
  if (!fs.existsSync(marker) && brain.list(name).count <= 1) {
    const entries = topLevel(root);
    const notes = [entries.length ? layoutNote(entries) : null, stackNote(root, entries), overviewNote(root, entries)].filter(Boolean);
    // An empty workspace has nothing to read: no seed, the first job's notes come from the agents.
    if (notes.length && (notes.length > 1 || entries.length > 1)) {
      for (const n of notes) {
        const r = brain.write({ brain: name, path: n.path, body: n.body, summary: n.summary, autoLink: true, bookkeeping: true });
        if (r.ok) seeded.push(n.path);
      }
      try { fs.mkdirSync(path.dirname(marker), { recursive: true }); fs.writeFileSync(marker, JSON.stringify({ at: new Date().toISOString(), notes: seeded }) + '\n'); } catch (e) { /* the seed is simply tried again next time */ }
    }
  }
  return { ok: true, brain: name, created, seeded };
}

module.exports = { ensure };
