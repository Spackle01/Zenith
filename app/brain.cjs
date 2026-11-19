'use strict';

// Brains: Markdown vaults, several per project, at <project>/Brains/<brain>/.
//
// A brain is an Obsidian vault in the plain sense: a folder of .md files, YAML frontmatter at the
// top, [[wiki links]] between notes, and nothing else. There is no database: the list, the links
// and the graph are read from the files every time, with a small cache for the files that have
// not changed. Open any brain folder as a vault in Obsidian and it works.
//
// Names. A note's file name is its title ("Refresh tokens rotate on use.md") and a link is
// [[Refresh tokens rotate on use]], exactly as in Obsidian. Folders group notes by kind.
//
// Frontmatter this module understands (other keys are kept as they are):
//   title: one line (defaults to the first # heading, then the file name)
//   summary: one line, for retrieval and for the index
//   color: red | orange | yellow | green | cyan | blue | purple | pink  (the note's dot in the graph)
//   tags: [a, b]   (optional; read and kept, never required)
//   updated: YYYY-MM-DD (written on every save)
//
// Notes are deliberately capped (MAX_CHARS / MAX_LINES): the next agent has to grasp one in
// seconds. A note that grows past the cap is split, not accepted. Index notes (Home, Index) are
// maps and may be longer.

const fs = require('node:fs');
const path = require('node:path');

const FOLDER = 'Brains';
const LEGACY = 'Brain';
const HOME = 'Home.md';
const DEFAULT_NAME = 'Main';
const COLORS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'];
const MAX_CHARS = 6000;
const MAX_LINES = 140;
const MAX_INDEX_CHARS = 24000;
const MAX_INDEX_LINES = 400;
const MAX_NOTES = 800;
const MAX_DEPTH = 8;
const MAX_TITLE = 90;
const MAX_BRAIN_NAME = 48;
const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

let rootOf = () => null;          // the active project's folder
let selectedOf = () => '';        // the brain the user has selected in the active project
let notify = () => {};
let trash = async (abs) => { fs.rmSync(abs, { recursive: true, force: true }); };
const cache = new Map();
let writes = 0;
// Who hears about every note written, and by whom: Zenith's own writes carry `by`; a write without it is the user's
// (the note window), which is how the swarm learns that the plan or a thread was changed by hand.
const writeListeners = new Set();
function wrote(ev) { for (const fn of writeListeners) { try { fn(ev); } catch (e) { /* a listener never breaks a save */ } } }

const norm = (p) => String(p || '').replace(/\\/g, '/');
const cut = (s, n) => { s = oneLine(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
function oneLine(s) {
  return String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}
const stripMd = (s) => oneLine(String(s || '')
  .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (m, a, b) => b || a)
  .replace(/[*_~`>#]/g, '')
  .replace(/\s+/g, ' '));
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } };
const lower = (s) => String(s || '').trim().toLowerCase();
const reEsc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* ---------- names and paths ---------- */

function brainName(value) {
  const s = String(value == null ? '' : value).replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_BRAIN_NAME).trim();
  if (!s || s.startsWith('.') || /[\\/:*?"<>|]/.test(s) || /[. ]$/.test(s) || WIN_RESERVED.test(s.split('.')[0])) return null;
  return s;
}

function badPart(part) {
  return !part || part === '.' || part === '..' || part.startsWith('.') || /[\u0000-\u001f<>:"|?*]/.test(part) || /[. ]$/.test(part) || WIN_RESERVED.test(part.split('.')[0]);
}

function safeFolder(value) {
  const raw = norm(value).trim().replace(/^\/+|\/+$/g, '');
  if (!raw || raw === '.') return '';
  const parts = raw.split('/');
  if (parts.length > MAX_DEPTH) return null;
  for (const part of parts) if (badPart(part)) return null;
  return parts.join('/');
}

// A note path inside a brain, always ending in .md; null when it may not be written.
function safeNote(value) {
  let raw = norm(value).trim().replace(/^\/+/, '');
  if (!raw || /^[A-Za-z]:/.test(raw)) return null;
  if (!/\.md$/i.test(raw)) raw += '.md';
  const parts = raw.split('/');
  if (parts.length > MAX_DEPTH + 1) return null;
  for (const part of parts) if (badPart(part)) return null;
  if (raw.length > 180) return null;
  return parts.join('/');
}

const brainsRoot = (project) => { const p = project || rootOf(); return p ? path.join(p, FOLDER) : null; };

// The legacy single vault (<project>/Brain) becomes the brain "Main" the first time it is seen.
function migrate(project) {
  const p = project || rootOf();
  if (!p) return;
  const old = path.join(p, LEGACY), dir = path.join(p, FOLDER);
  try {
    if (!isDir(old) || fs.existsSync(dir)) return;
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, DEFAULT_NAME);
    fs.renameSync(old, target);
    const oldHome = path.join(target, 'Brain.md');
    if (fs.existsSync(oldHome) && !fs.existsSync(path.join(target, HOME))) {
      fs.renameSync(oldHome, path.join(target, HOME));
      const home = path.join(target, HOME);
      fs.writeFileSync(home, fs.readFileSync(home, 'utf8').replace(/^title:[ \t]*Brain[ \t]*$/m, 'title: Home'));
    }
  } catch (e) { /* the old folder stays where it is and is simply not listed */ }
}

function brainNames(project) {
  const p = project || rootOf();
  if (!p) return [];
  migrate(p);
  const dir = brainsRoot(p);
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return []; }
  return entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

// The brain a call means: the one named, else the selected one, else the only (or "Main") one.
function resolveName(id, project) {
  const names = brainNames(project);
  if (!names.length) return null;
  const want = lower(id);
  if (want) return names.find((n) => lower(n) === want) || null;
  const sel = selectedOf();
  if (sel) { const hit = names.find((n) => lower(n) === lower(sel)); if (hit) return hit; }
  return names.length === 1 ? names[0] : (names.find((n) => n === DEFAULT_NAME) || names[0]);
}

function ctxOf(id, project) {
  const name = resolveName(id, project);
  if (!name) return null;
  const dir = path.join(brainsRoot(project), name);
  return isDir(dir) ? { name, dir } : null;
}

const absOf = (ctx, rel) => path.join(ctx.dir, ...rel.split('/'));
const relOf = (ctx, abs) => norm(path.relative(ctx.dir, abs));

/* ---------- frontmatter ---------- */

function splitText(text) {
  const source = String(text == null ? '' : text).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const m = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(source);
  if (!m) return { head: [], body: source, has: false };
  return { head: m[1].split('\n'), body: source.slice(m[0].length).replace(/^\n/, ''), has: true };
}

function unquote(v) {
  const s = String(v == null ? '' : v).trim();
  if (/^".*"$/.test(s) || /^'.*'$/.test(s)) return s.slice(1, -1).replace(/\\"/g, '"');
  return s;
}

function headGet(head, key) {
  const want = key.toLowerCase();
  for (let i = head.length - 1; i >= 0; i--) {
    const m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(head[i]);
    if (m && m[1].toLowerCase() === want) return unquote(m[2]);
  }
  return undefined;
}

function headSet(head, key, value) {
  const want = key.toLowerCase();
  let at = -1;
  for (let i = 0; i < head.length; i++) {
    const m = /^([A-Za-z_][\w-]*)\s*:/.exec(head[i]);
    if (m && m[1].toLowerCase() === want) { at = i; break; }
  }
  const text = value == null || value === '' ? '' : String(value).replace(/\s+/g, ' ').trim();
  if (!text) {
    if (at >= 0) head.splice(at, 1);
    return head;
  }
  const listValue = key.toLowerCase() === 'tags' && /^\[.*\]$/.test(text);
  const safe = !listValue && (/^[\s#\-:[\]{}&*!|>'"%@`]/.test(text) || /: | #/.test(text) || /^(true|false|null|~|\d+(\.\d+)?)$/i.test(text))
    ? '"' + text.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'
    : text;
  const line = key + ': ' + safe;
  if (at >= 0) head[at] = line; else head.push(line);
  return head;
}

function compose(head, body) {
  const clean = String(body == null ? '' : body).replace(/\r\n?/g, '\n').replace(/^\n+/, '').replace(/\s+$/, '');
  if (!head.length) return clean ? clean + '\n' : '';
  return '---\n' + head.join('\n') + '\n---\n\n' + (clean ? clean + '\n' : '');
}

/* ---------- tags, titles, summaries, links ---------- */

function tagOf(value) {
  let s = String(value == null ? '' : value).trim().replace(/^#+/, '').toLowerCase();
  s = s.replace(/\s+/g, '-').replace(/[^\p{L}\p{N}/_-]+/gu, '').replace(/^-+|-+$/g, '').replace(/\/{2,}/g, '/');
  if (!s || s.length > 48 || !/^[\p{L}\p{N}]/u.test(s)) return '';
  return s;
}

function normalizeTags(values) {
  const out = [], seen = new Set();
  for (const raw of Array.isArray(values) ? values : String(values || '').split(',')) {
    const tag = tagOf(raw);
    if (tag && !seen.has(tag)) { seen.add(tag); out.push(tag); }
    if (out.length >= 12) break;
  }
  return out;
}

function tagsOf(value) {
  if (Array.isArray(value)) return normalizeTags(value);
  const s = String(value == null ? '' : value).trim();
  if (!s) return [];
  const inner = /^\[(.*)\]$/.exec(s);
  return normalizeTags((inner ? inner[1] : s).split(','));
}

function bodyInlineTags(body) {
  const text = String(body || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/\]\([^)]*\)/g, ']');
  const out = [];
  const re = /(^|[\s([{>])#([\p{L}\p{N}][\p{L}\p{N}/_-]*)/gu;
  let m;
  while ((m = re.exec(text))) {
    const tag = tagOf(m[2]);
    if (tag && !/^\d+$/.test(tag)) out.push(tag);
    if (out.length >= 30) break;
  }
  return out;
}

function titleOf(head, body, file) {
  const explicit = headGet(head, 'title');
  if (explicit) return cut(stripMd(explicit), MAX_TITLE);
  const h1 = /^\s*#\s+(.+?)\s*#*\s*$/m.exec(body);
  if (h1) return cut(stripMd(h1[1]), MAX_TITLE);
  return cut(file.replace(/\.md$/i, '').replace(/[-_]+/g, ' '), MAX_TITLE);
}

function summaryOf(head, body) {
  const explicit = headGet(head, 'summary');
  if (explicit) return cut(stripMd(explicit), 180);
  const blocks = String(body || '').split(/\n\s*\n/);
  for (const block of blocks) {
    const first = block.trim();
    if (!first || /^(---|#|\||```|>|[-*+]\s|\d+[.)]\s)/.test(first)) continue;
    const text = stripMd(first);
    if (text.length >= 12) return cut(text, 160);
  }
  const firstLine = String(body || '').split('\n').find((l) => l.trim() && !/^\s*#/.test(l));
  return firstLine ? cut(stripMd(firstLine), 160) : '';
}

function linksOf(body) {
  const out = new Set();
  const text = String(body || '').replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ');
  const re = /!?\[\[([^\]\n]{1,160})\]\]/g;
  let m;
  while ((m = re.exec(text))) {
    const target = m[1].split('|')[0].split('#')[0].split('^')[0].trim();
    if (target && !/^https?:/i.test(target)) out.add(target.slice(0, 120));
    if (out.size >= 60) break;
  }
  return [...out];
}

/* ---------- reading a vault ---------- */

function walk(ctx, dir, depth, files, folders, folderFilter) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (folderFilter && lower(entry.name) !== folderFilter) continue;
      folders.push(relOf(ctx, abs));
      if (depth < MAX_DEPTH) walk(ctx, abs, depth + 1, files, folders, '');
    } else if (!folderFilter && entry.isFile() && /\.md$/i.test(entry.name)) {
      files.push(abs);
    }
  }
}

function readCached(ctx, abs, preStat) {
  let st = preStat || null;
  if (!st) {
    try { st = fs.statSync(abs); } catch (e) { return null; }
  }
  if (!st.isFile() || st.size > 400 * 1024) return null;
  const hit = cache.get(abs);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.ctimeMs === st.ctimeMs && hit.size === st.size) return hit;
  let text;
  try { text = fs.readFileSync(abs, 'utf8'); } catch (e) { return null; }
  const parsed = splitText(text);
  const relPath = relOf(ctx, abs);
  const file = path.basename(abs);
  const colorWord = lower(headGet(parsed.head, 'color'));
  const meta = {
    brain: ctx.name,
    path: relPath,
    name: file.replace(/\.md$/i, ''),
    title: titleOf(parsed.head, parsed.body, file),
    tags: normalizeTags([...tagsOf(headGet(parsed.head, 'tags')), ...bodyInlineTags(parsed.body)]),
    color: COLORS.includes(colorWord) ? colorWord : '',
    summary: summaryOf(parsed.head, parsed.body),
    links: linksOf(parsed.body),
    updated: headGet(parsed.head, 'updated') || new Date(st.mtimeMs).toISOString().slice(0, 10),
    mtimeMs: st.mtimeMs,
    ctimeMs: st.birthtimeMs || st.ctimeMs || st.mtimeMs,
    size: st.size,
    lines: parsed.body ? parsed.body.split('\n').length : 0,
    chars: parsed.body.length,
  };
  const entry = { mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, size: st.size, text, head: parsed.head, body: parsed.body, hasHead: parsed.has, meta };
  cache.set(abs, entry);
  return entry;
}

function purge(prefix) {
  const p = path.resolve(prefix);
  for (const key of [...cache.keys()]) if (key === p || key.startsWith(p + path.sep)) cache.delete(key);
}

function scanNotes(ctx, opts) {
  const files = [], folders = [];
  const folderFilter = opts && opts.folder ? lower(opts.folder) : '';
  const namesOnly = Boolean(opts && opts.namesOnly);
  walk(ctx, ctx.dir, 0, files, folders, folderFilter);
  const notes = [];
  for (const abs of files.slice(0, MAX_NOTES)) {
    if (namesOnly) {
      let st;
      try { st = fs.statSync(abs); } catch (e) { continue; }
      if (!st.isFile() || st.size > 400 * 1024) continue;
      notes.push({ brain: ctx.name, path: relOf(ctx, abs), name: path.basename(abs).replace(/\.md$/i, ''), tags: [] });
    } else {
      const entry = readCached(ctx, abs);
      if (entry) notes.push(entry.meta);
    }
  }
  return { notes, folders: [...new Set(folders)].sort(), truncated: files.length > MAX_NOTES };
}

function all(ctx, opts) {
  const data = scanNotes(ctx, opts);
  if (opts && opts.namesOnly) return { notes: data.notes, folders: data.folders, tags: [], truncated: data.truncated };
  const tagCount = new Map();
  for (const note of data.notes) for (const tag of note.tags) tagCount.set(tag, (tagCount.get(tag) || 0) + 1);
  const tags = [...tagCount.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || (a.tag < b.tag ? -1 : 1));
  return { notes: data.notes, folders: data.folders, tags, truncated: data.truncated };
}

// How links find their notes: by title, file name or path (without .md), case-blind.
function linkIndex(notes) {
  const index = new Map();
  for (const note of notes) {
    for (const key of [note.name, note.path.replace(/\.md$/i, ''), note.title]) {
      const k = lower(key);
      if (k && !index.has(k)) index.set(k, note.path);
    }
  }
  return index;
}

const resolveLink = (index, link) => {
  const k = lower(link);
  return index.get(k) || index.get(k.replace(/\.md$/i, '')) || index.get(k.split('/').pop()) || null;
};

const isIndexNote = (rel) => /^(home|index)\.md$/i.test(String(rel).split('/').pop());

/* ---------- managing brains ---------- */

function scaffoldHome(name, purpose) {
  const line = cut(stripMd(purpose || ''), 160) || 'Start here. Every note in this brain is listed below or linked from a note that is.';
  return [
    '---',
    'title: Home',
    'summary: ' + (cut(stripMd(purpose || ''), 120) || name + ': what this brain holds and where to find it.'),
    '---',
    '# ' + name,
    line,
    '',
  ].join('\n');
}

function createBrain(name, opts) {
  const project = (opts && opts.project) || rootOf();
  if (!project) return { ok: false, error: 'No project is open.' };
  const clean = brainName(name);
  if (!clean) return { ok: false, error: 'Give the brain a name without slashes or colons.' };
  const taken = brainNames(project);
  if (taken.some((n) => lower(n) === lower(clean))) return { ok: false, error: 'There is a brain with that name already.', id: taken.find((n) => lower(n) === lower(clean)) };
  const dir = path.join(brainsRoot(project), clean);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, HOME), scaffoldHome(clean, opts && opts.purpose));
  } catch (e) { return { ok: false, error: 'The brain could not be made.' }; }
  notify({ op: 'brain', path: clean });
  return { ok: true, id: clean, name: clean, home: HOME };
}

// "Untitled brain", "Untitled brain 2", … for a brain made with one click.
function freshName(base, project) {
  const taken = new Set(brainNames(project).map(lower));
  const root = brainName(base) || 'Untitled brain';
  if (!taken.has(lower(root))) return root;
  for (let n = 2; n < 200; n++) {
    const next = (root + ' ' + n).slice(0, MAX_BRAIN_NAME);
    if (!taken.has(lower(next))) return next;
  }
  return root + ' ' + Date.now().toString(36);
}

function renameBrain(id, name, project) {
  const p = project || rootOf();
  const from = resolveName(id, p);
  const clean = brainName(name);
  if (!from) return { ok: false, error: 'That brain does not exist.' };
  if (!clean) return { ok: false, error: 'Give the brain a name without slashes or colons.' };
  if (clean === from) return { ok: true, id: from };
  const taken = brainNames(p);
  if (taken.some((n) => lower(n) === lower(clean) && lower(n) !== lower(from))) return { ok: false, error: 'There is a brain with that name already.' };
  const a = path.join(brainsRoot(p), from), b = path.join(brainsRoot(p), clean);
  try {
    if (lower(from) === lower(clean)) { const tmp = b + '.rename-' + Date.now(); fs.renameSync(a, tmp); fs.renameSync(tmp, b); }
    else fs.renameSync(a, b);
  } catch (e) { return { ok: false, error: 'The brain could not be renamed.' }; }
  purge(a);
  notify({ op: 'brain', path: clean });
  return { ok: true, id: clean };
}

// Removing a brain sends its folder to the recycle bin; nothing is deleted for good.
async function removeBrain(id, project) {
  const p = project || rootOf();
  const name = resolveName(id, p);
  if (!name) return { ok: false, error: 'That brain does not exist.' };
  const dir = path.join(brainsRoot(p), name);
  try { await trash(dir); } catch (e) { return { ok: false, error: 'The brain could not be removed.' }; }
  purge(dir);
  notify({ op: 'brain', path: name });
  return { ok: true, id: name };
}

// A brain moves to another project: its whole folder, notes and links untouched.
function moveBrain(id, fromProject, toProject) {
  const from = resolveName(id, fromProject);
  if (!from) return { ok: false, error: 'That brain does not exist.' };
  if (!toProject || path.resolve(fromProject).toLowerCase() === path.resolve(toProject).toLowerCase()) return { ok: false, error: 'Pick another project.' };
  migrate(toProject);
  const taken = new Set(brainNames(toProject).map(lower));
  let name = from;
  for (let n = 2; taken.has(lower(name)) && n < 200; n++) name = (from + ' ' + n).slice(0, MAX_BRAIN_NAME);
  const src = path.join(brainsRoot(fromProject), from), dst = path.join(brainsRoot(toProject), name);
  try {
    fs.mkdirSync(brainsRoot(toProject), { recursive: true });
    try { fs.renameSync(src, dst); }
    catch (e) { fs.cpSync(src, dst, { recursive: true, errorOnExist: true }); fs.rmSync(src, { recursive: true, force: true }); }
  } catch (e) { return { ok: false, error: 'The brain could not be moved.' }; }
  purge(src);
  notify({ op: 'brain', path: name });
  return { ok: true, id: name, from };
}

function countNotes(dir) {
  let n = 0;
  const stack = [[dir, 0]];
  while (stack.length) {
    const [d, depth] = stack.pop();
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { continue; }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      if (e.isDirectory()) { if (depth < MAX_DEPTH) stack.push([path.join(d, e.name), depth + 1]); }
      else if (e.isFile() && /\.md$/i.test(e.name)) n++;
    }
  }
  return n;
}

// The brains of one project, for the tree: a name and a number of notes each.
function brains(project) {
  const p = project || rootOf();
  if (!p) return [];
  return brainNames(p).map((name) => ({ id: name, name, notes: countNotes(path.join(brainsRoot(p), name)) }));
}

/* ---------- the public shape of one brain ---------- */

function list(id, opts) {
  const ctx = ctxOf(id);
  if (!ctx) return { root: rootOf() ? brainsRoot() : null, brain: '', exists: false, notes: [], folders: [], tags: [], truncated: false, count: 0 };
  const data = all(ctx, opts);
  return { root: ctx.dir, brain: ctx.name, exists: true, notes: data.notes.sort((a, b) => (a.path < b.path ? -1 : 1)), folders: data.folders, tags: data.tags, truncated: data.truncated, count: data.notes.length };
}

function read(id, notePath) {
  const ctx = ctxOf(id);
  if (!ctx) return { ok: false, error: 'That brain does not exist.' };
  const relPath = safeNote(notePath);
  if (!relPath) return { ok: false, error: 'That is not a note path in the brain.' };
  const abs = absOf(ctx, relPath);
  let st;
  try { st = fs.statSync(abs); } catch (e) { return { ok: false, error: 'That note does not exist.' }; }
  const entry = readCached(ctx, abs, st);
  if (!entry) return { ok: false, error: 'That note could not be read.' };
  return {
    ok: true, brain: ctx.name, path: relPath, body: entry.body, title: entry.meta.title, tags: entry.meta.tags,
    color: entry.meta.color, summary: entry.meta.summary, updated: entry.meta.updated,
    links: entry.meta.links, lines: entry.meta.lines, chars: entry.meta.chars,
  };
}

// The team's working notes are not knowledge notes: a task file (Tasks/…) is a working list, the plan (Plan/…) is
// the blueprint of a job and a thread (Talk/…) is a conversation between agents. Each may be as long as an index,
// Zenith keeps their format (agents use brain_task, blueprint_write and brain_talk, never brain_write) and writing
// them is not "writing down what was learned".
const isTaskNote = (rel) => /^tasks\//i.test(String(rel));
const isPlanNote = (rel) => /^plan\//i.test(String(rel));
const isTalkNote = (rel) => /^talk\//i.test(String(rel));
const isWorkNote = (rel) => isTaskNote(rel) || isPlanNote(rel) || isTalkNote(rel);

function checkLength(relPath, body) {
  const text = String(body || '');
  const lines = text ? text.split('\n').length : 0;
  const index = isIndexNote(relPath) || isWorkNote(relPath);
  const maxChars = index ? MAX_INDEX_CHARS : MAX_CHARS, maxLines = index ? MAX_INDEX_LINES : MAX_LINES;
  const advice = isTaskNote(relPath) ? 'Split the list: make a second task file for another area and link it from this one.'
    : isTalkNote(relPath) ? 'Settle the thread and go on in a new one for what is left.'
    : isPlanNote(relPath) ? 'Shorten the plan: the details of structure and interfaces belong to the managers.'
    : index ? 'Move a section into a folder index (Folder/Index.md) and link it from here.' : 'Split it into notes that each answer one thing.';
  if (text.length > maxChars) return 'Too long: ' + text.length + ' characters (the cap is ' + maxChars + '). ' + advice;
  if (lines > maxLines) return 'Too long: ' + lines + ' lines (the cap is ' + maxLines + '). ' + advice;
  return '';
}

// Puts "- [[Title]] — summary" under a "## Section" heading, making the heading when it is missing.
function addToSection(body, section, line) {
  const lines = String(body || '').replace(/\s+$/, '').split('\n');
  const heading = new RegExp('^##\\s+' + reEsc(section) + '\\s*$', 'i');
  const at = lines.findIndex((l) => heading.test(l));
  if (at < 0) return (lines.join('\n').trim() ? lines.join('\n') + '\n\n' : '') + '## ' + section + '\n' + line;
  let end = lines.length;
  for (let i = at + 1; i < lines.length; i++) if (/^#{1,2}\s/.test(lines[i])) { end = i; break; }
  let last = at;
  for (let i = at + 1; i < end; i++) if (lines[i].trim()) last = i;
  lines.splice(last + 1, 0, line);
  return lines.join('\n');
}

// Which index note should list this note: the nearest Index.md above it, else Home.md.
function indexFor(ctx, relPath) {
  const parts = relPath.split('/').slice(0, -1);
  while (parts.length) {
    for (const name of ['Index.md', 'index.md']) {
      const candidate = parts.join('/') + '/' + name;
      if (fs.existsSync(absOf(ctx, candidate))) return candidate;
    }
    parts.pop();
  }
  return HOME;
}

// Keeps the graph connected: a note nothing links to is listed in its index note.
function linkIntoIndex(ctx, me, notes, index) {
  const relPath = me.path;
  if (isIndexNote(relPath)) return null;
  for (const n of notes) {
    if (n.path === relPath) continue;
    if ((n.links || []).some((l) => resolveLink(index, l) === relPath)) return null;
  }
  const target = indexFor(ctx, relPath);
  const abs = absOf(ctx, target);
  let head = [], body = '';
  let st = null;
  try { st = fs.statSync(abs); } catch (e) { st = null; }
  if (st) {
    const old = readCached(ctx, abs, st);
    if (!old) return null;
    head = old.head.slice();
    body = old.body;
  } else {
    head = ['title: Home'];
    body = '# ' + ctx.name;
  }
  const section = relPath.includes('/') ? relPath.split('/')[0] : 'Notes';
  const entry = '- [[' + me.name + ']]' + (me.summary ? ' — ' + cut(me.summary, 90) : '');
  const next = addToSection(body, section, entry);
  const text = compose(headSet(head, 'updated', new Date().toISOString().slice(0, 10)), next);
  try { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text); } catch (e) { return null; }
  cache.delete(abs);
  return target;
}

// Links in a note that point at nothing: the next agent should create the note or fix the name.
function deadLinks(ctx, relPath) {
  const notes = scanNotes(ctx).notes;
  const me = notes.find((n) => n.path === relPath);
  if (!me) return [];
  return unresolvedLinks(me, linkIndex(notes));
}

const unresolvedLinks = (note, index) => (note.links || []).filter((l) => !resolveLink(index, l));

// Reuse the post-write scan. Only the index can change before dead links are checked.
function checkLinks(ctx, relPath, notes, truncated) {
  const note = notes.find((n) => n.path === relPath);
  if (!note) return { indexed: null, dead: [] };
  let index = linkIndex(notes);
  const indexed = linkIntoIndex(ctx, note, notes, index);
  if (indexed) {
    const at = notes.findIndex((n) => n.path === indexed);
    // A new or case-aliased index may change which notes the walk sees at the cap.
    if (at < 0 && truncated) return { indexed, dead: deadLinks(ctx, relPath) };
    const entry = readCached(ctx, absOf(ctx, indexed));
    if (at >= 0) {
      if (entry) notes[at] = entry.meta;
      else notes.splice(at, 1);
    } else if (entry) {
      notes.push(entry.meta);
    }
    index = linkIndex(notes);
  }
  return { indexed, dead: unresolvedLinks(note, index) };
}

/* ---------- groups: the colours of the graph, kept in the vault ---------- */

// A group colours every note a search matches (`path:Decisions/`, `tag:#x`, plain words). The list lives
// in <brain>/.zenith/graph.json, so the agents that build the vault and the user who reads its graph
// share one set of colours. Every top-level folder is a group from its first note on.

const SETTINGS_DIR = '.zenith';
const GROUP_FILE = 'graph.json';
const GROUP_COLORS = ['blue', 'green', 'orange', 'purple', 'red', 'cyan', 'yellow', 'pink'];
const MAX_GROUPS = 16;

const settingsPath = (ctx) => path.join(ctx.dir, SETTINGS_DIR, GROUP_FILE);

function cleanGroups(list) {
  const out = [], seen = new Set();
  for (const g of Array.isArray(list) ? list : []) {
    const query = oneLine(g && g.query).slice(0, 80);
    const color = lower(g && g.color);
    if (!query || !COLORS.includes(color) || seen.has(lower(query))) continue;
    seen.add(lower(query));
    out.push({ query, color });
    if (out.length >= MAX_GROUPS) break;
  }
  return out;
}

function readSettings(ctx) {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(settingsPath(ctx), 'utf8')); } catch (e) { raw = null; }
  if (!raw || typeof raw !== 'object') return { exists: false, groups: [], ignored: [] };
  return {
    exists: true,
    groups: cleanGroups(raw.groups),
    ignored: (Array.isArray(raw.ignored) ? raw.ignored : []).map(lower).filter(Boolean).slice(0, 64),
  };
}

function saveSettings(ctx, s) {
  try {
    fs.mkdirSync(path.dirname(settingsPath(ctx)), { recursive: true });
    fs.writeFileSync(settingsPath(ctx), JSON.stringify({ groups: s.groups, ignored: s.ignored }, null, 2) + '\n');
    return true;
  } catch (e) { return false; }
}

const folderQuery = (folder) => 'path:' + (/\s/.test(folder) ? '"' + folder + '/"' : folder + '/');

function nextColor(groups) {
  const used = new Set(groups.map((g) => g.color));
  return GROUP_COLORS.find((c) => !used.has(c)) || GROUP_COLORS[groups.length % GROUP_COLORS.length];
}

// A folder becomes a group with the next free colour, unless the user took that group off the list.
function addFolderGroup(s, folder) {
  const query = folderQuery(folder);
  if (s.ignored.includes(lower(query)) || s.groups.some((g) => lower(g.query) === lower(query)) || s.groups.length >= MAX_GROUPS) return false;
  s.groups.push({ query, color: nextColor(s.groups) });
  return true;
}

// The groups of a brain. A vault seen for the first time gets one per top-level folder that holds notes.
function groupsOf(ctx, notes, preSettings) {
  const s = preSettings || readSettings(ctx);
  if (s.exists) return s;
  const tops = [...new Set((notes || scanNotes(ctx).notes).filter((n) => n.path.includes('/')).map((n) => n.path.split('/')[0]))].sort();
  let changed = false;
  for (const folder of tops) if (addFolderGroup(s, folder)) changed = true;
  if (changed && saveSettings(ctx, s)) s.exists = true;
  return s;
}

// A note in a new top-level folder opens that folder's group; returns it when it is new.
function ensureFolderGroup(ctx, relPath, notes) {
  if (!relPath.includes('/')) return null;
  const folder = relPath.split('/')[0];
  const query = lower(folderQuery(folder));
  const raw = readSettings(ctx);
  const had = raw.groups.some((g) => lower(g.query) === query);
  const s = raw.exists ? raw : groupsOf(ctx, notes, raw);
  if (!s.groups.some((g) => lower(g.query) === query) && addFolderGroup(s, folder)) saveSettings(ctx, s);
  const g = s.groups.find((x) => lower(x.query) === query);
  return !had && g ? { folder, color: g.color } : null;
}

function groupName(g) {
  const m = /^path:"?(.*?)\/?"?$/i.exec(g.query);
  return m ? m[1] : g.query;
}

// The user's panel replaces the whole list; a folder group taken off stays off.
function saveGroups(id, list) {
  const ctx = ctxOf(id);
  if (!ctx) return { ok: false, error: 'That brain does not exist.' };
  const prev = groupsOf(ctx);
  const groups = cleanGroups(list);
  const now = new Set(groups.map((g) => lower(g.query)));
  const ignored = new Set(prev.ignored);
  for (const g of prev.groups) if (!now.has(lower(g.query)) && /^path:/i.test(g.query)) ignored.add(lower(g.query));
  for (const q of now) ignored.delete(q);
  if (!saveSettings(ctx, { groups, ignored: [...ignored].slice(0, 64) })) return { ok: false, error: 'The groups could not be saved.' };
  notify({ op: 'groups', brain: ctx.name });
  return { ok: true, brain: ctx.name, groups };
}

// An agent colours a folder (or any search) on purpose.
function setGroup(id, input) {
  const ctx = ctxOf(id);
  if (!ctx) return { ok: false, error: 'That brain does not exist.' };
  const i = input || {};
  let query = oneLine(i.query);
  if (!query) {
    const folder = safeFolder(i.folder);
    if (!folder) return { ok: false, error: 'Name a folder of the brain, like Decisions.' };
    query = folderQuery(folder);
  }
  const color = lower(i.color);
  if (!COLORS.includes(color)) return { ok: false, error: 'Colour is one of: ' + COLORS.join(', ') + '.' };
  const s = groupsOf(ctx);
  const at = s.groups.findIndex((g) => lower(g.query) === lower(query));
  if (at >= 0) s.groups[at].color = color;
  else if (s.groups.length >= MAX_GROUPS) return { ok: false, error: 'A brain has up to ' + MAX_GROUPS + ' groups. Remove one first.' };
  else if (/^path:"?[^"]*\/[^"]+\/"?$/i.test(query)) s.groups.unshift({ query, color });   // a nested folder goes before its parent: the first match wins
  else s.groups.push({ query, color });
  s.ignored = s.ignored.filter((q) => q !== lower(query));
  if (!saveSettings(ctx, s)) return { ok: false, error: 'The group could not be saved.' };
  notify({ op: 'groups', brain: ctx.name });
  return { ok: true, brain: ctx.name, groups: s.groups, label: groupName({ query }) };
}

function removeGroup(id, input) {
  const ctx = ctxOf(id);
  if (!ctx) return { ok: false, error: 'That brain does not exist.' };
  const i = input || {};
  let query = oneLine(i.query);
  if (!query) {
    const folder = safeFolder(i.folder);
    if (!folder) return { ok: false, error: 'Name a folder of the brain, like Decisions.' };
    query = folderQuery(folder);
  }
  const prev = groupsOf(ctx);
  if (!prev.groups.some((g) => lower(g.query) === lower(query))) return { ok: false, error: 'That folder has no group.' };
  return saveGroups(ctx.name, prev.groups.filter((g) => lower(g.query) !== lower(query)));
}

function groups(id) {
  const ctx = ctxOf(id);
  if (!ctx) return { ok: false, error: 'That brain does not exist.', groups: [] };
  return { ok: true, brain: ctx.name, groups: groupsOf(ctx).groups };
}

// The folders every brain grows into, each with a colour that means something, so the graph can be read
// by colour from the first note: a new brain gets all of them, an older one only the Tasks group (the
// colours the user or an agent already chose are left alone, and a group the user took off stays off).
const KIND_GROUPS = [['Tasks', 'yellow'], ['Plan', 'yellow'], ['Talk', 'pink'], ['Project', 'blue'], ['Decisions', 'green'], ['Gotchas', 'red'], ['How-to', 'orange'], ['Concepts', 'purple'], ['Sources', 'cyan']];
const TEAM_GROUPS = 3;      // the first three are the team's working folders: every brain gets them, the rest only a new brain
function ensureKindGroups(id) {
  const ctx = ctxOf(id);
  if (!ctx) return { ok: false, error: 'That brain does not exist.', groups: [] };
  const first = !readSettings(ctx).exists;
  const s = groupsOf(ctx);
  let changed = false;
  for (const [folder, color] of first ? KIND_GROUPS : KIND_GROUPS.slice(0, TEAM_GROUPS)) {
    const query = folderQuery(folder);
    if (s.ignored.includes(lower(query)) || s.groups.some((g) => lower(g.query) === lower(query)) || s.groups.length >= MAX_GROUPS) continue;
    s.groups.push({ query, color: s.groups.some((g) => g.color === color) && !first ? nextColor(s.groups) : color });
    changed = true;
  }
  if (changed && saveSettings(ctx, s)) notify({ op: 'groups', brain: ctx.name });
  return { ok: true, brain: ctx.name, groups: s.groups, changed };
}

function write(input) {
  const i = input || {};
  let ctx = ctxOf(i.brain);
  if (!ctx && !lower(i.brain) && i.createBrain && rootOf() && !brainNames().length) {
    const made = createBrain(brainName(path.basename(rootOf())) || DEFAULT_NAME);
    if (made.ok) ctx = ctxOf(made.id);
  }
  if (!ctx) return { ok: false, error: lower(i.brain) ? 'That brain does not exist. Brains in this project: ' + (brainNames().join(', ') || 'none') + '.' : 'This project has no brain yet. Make one first.' };
  const relPath = safeNote(i.path);
  if (!relPath) return { ok: false, error: 'Give the note a path in the brain, like Decisions/Refresh tokens rotate on use.md.' };
  const abs = absOf(ctx, relPath);
  let head = [], oldBody = '', existed = false;
  let st = null;
  try { st = fs.statSync(abs); } catch (e) { st = null; }
  if (st) {
    const old = readCached(ctx, abs, st);
    if (!old) return { ok: false, error: 'That note could not be read.' };
    head = old.head.slice();
    oldBody = old.body;
    existed = true;
  }
  const incoming = typeof i.body === 'string' ? i.body : '';
  if (!incoming && !oldBody && !i.allowEmpty) return { ok: false, error: 'A note needs a body.' };
  let body;
  if (i.append) body = [oldBody.replace(/\s+$/, ''), incoming.replace(/^\n+|\s+$/g, '')].filter(Boolean).join('\n\n');
  else body = incoming;
  body = String(body || '').replace(/\r\n?/g, '\n').replace(/^\n+/, '').replace(/\s+$/, '');
  const bad = checkLength(relPath, body);
  if (bad) return { ok: false, error: bad };

  const title = i.title !== undefined ? cut(stripMd(oneLine(i.title)), MAX_TITLE) : headGet(head, 'title');
  if (title !== undefined) headSet(head, 'title', title);
  if (i.tags !== undefined) {
    const tags = normalizeTags(i.tags);
    if (tags.length) headSet(head, 'tags', '[' + tags.join(', ') + ']'); else headSet(head, 'tags', '');
  }
  if (i.color !== undefined) {
    const color = lower(i.color);
    headSet(head, 'color', COLORS.includes(color) ? color : '');
  }
  if (i.summary !== undefined) headSet(head, 'summary', cut(stripMd(oneLine(i.summary)), 180));
  else if (i.autoSummary) headSet(head, 'summary', summaryOf(head, body));
  else if (!headGet(head, 'summary')) headSet(head, 'summary', summaryOf(head, body));
  headSet(head, 'updated', new Date().toISOString().slice(0, 10));

  try {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, compose(head, body));
  } catch (e) {
    return { ok: false, error: 'The note could not be written: ' + ((e && e.message) || 'unknown error') };
  }
  cache.delete(abs);
  if (!i.bookkeeping) writes++;      // keeping a task list is not writing down what was learned
  const scan = i.autoLink ? scanNotes(ctx) : null;
  const notes = scan ? scan.notes : null;
  const newGroup = existed ? null : ensureFolderGroup(ctx, relPath, notes);
  const { indexed, dead } = notes ? checkLinks(ctx, relPath, notes, scan.truncated) : { indexed: null, dead: [] };
  const meta = (notes && notes.find((n) => n.path === relPath)) || (readCached(ctx, abs) || {}).meta || null;
  notify({ op: existed ? 'update' : 'create', brain: ctx.name, path: relPath, title: meta ? meta.title : relPath });
  wrote({ op: existed ? 'update' : 'create', brain: ctx.name, path: relPath, by: typeof i.by === 'string' ? i.by : '', body });
  return {
    ok: true, brain: ctx.name, path: relPath, created: !existed, indexed, dead, newGroup,
    ...(meta ? { title: meta.title, tags: meta.tags, color: meta.color, summary: meta.summary, updated: meta.updated, lines: meta.lines, chars: meta.chars, links: meta.links } : {}),
  };
}

function fileNameOf(title) {
  const s = oneLine(title).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').replace(/^[.\s-]+|[.\s]+$/g, '').slice(0, MAX_TITLE).trim();
  return s || 'Untitled';
}

// A new empty note named after its title, in a folder when asked.
function create(input) {
  const i = input || {};
  const ctx = ctxOf(i.brain);
  if (!ctx) return { ok: false, error: 'That brain does not exist.' };
  const folder = safeFolder(i.folder);
  if (folder === null) return { ok: false, error: 'That folder name is not allowed.' };
  const title = cut(stripMd(oneLine(i.title || 'Untitled')), MAX_TITLE) || 'Untitled';
  const base = fileNameOf(title);
  let relPath = '';
  for (let n = 1; n < 200; n++) {
    const name = (n === 1 ? base : base + ' ' + n) + '.md';
    const candidate = folder ? folder + '/' + name : name;
    if (!safeNote(candidate)) break;
    if (!fs.existsSync(absOf(ctx, candidate))) { relPath = candidate; break; }
  }
  if (!relPath) return { ok: false, error: 'That name is not allowed or taken too often.' };
  return write({ brain: ctx.name, path: relPath, title, body: '', allowEmpty: true, summary: '', autoLink: i.autoLink === true });
}

function remove(id, notePath) {
  const ctx = ctxOf(id);
  if (!ctx) return { ok: false, error: 'That brain does not exist.' };
  const relPath = safeNote(notePath);
  if (!relPath) return { ok: false, error: 'That is not a note path in the brain.' };
  const abs = absOf(ctx, relPath);
  try { fs.unlinkSync(abs); } catch (e) {
    return { ok: false, error: e && (e.code === 'ENOENT' || e.code === 'ENOTDIR') ? 'That note does not exist.' : 'The note could not be removed.' };
  }
  cache.delete(abs);
  notify({ op: 'remove', brain: ctx.name, path: relPath });
  return { ok: true, brain: ctx.name, path: relPath };
}

function mkdir(id, folder) {
  const ctx = ctxOf(id);
  if (!ctx) return { ok: false, error: 'That brain does not exist.' };
  const clean = safeFolder(folder);
  if (clean === null) return { ok: false, error: 'That folder name is not allowed.' };
  if (!clean) return { ok: false, error: 'Give the folder a name.' };
  try { fs.mkdirSync(absOf(ctx, clean), { recursive: true }); } catch (e) { return { ok: false, error: 'The folder could not be made.' }; }
  notify({ op: 'folder', brain: ctx.name, path: clean });
  return { ok: true, brain: ctx.name, path: clean };
}

function snippet(body, terms) {
  const text = String(body || '').replace(/\s+/g, ' ').trim();
  let at = -1;
  for (const term of terms) {
    const i = text.toLowerCase().indexOf(term.toLowerCase());
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) return cut(text, 170);
  const from = Math.max(0, at - 60), to = Math.min(text.length, at + 150);
  return (from ? '…' : '') + text.slice(from, to).trim() + (to < text.length ? '…' : '');
}

// Words and #tags over one brain, or over every brain of the project when none is named.
function search(query, limit, id) {
  const q = oneLine(query);
  const max = Math.max(1, Math.min(20, Number(limit) || 8));
  const p = rootOf();
  if (!p) return [];
  const allNames = brainNames(p);
  const want = lower(id);
  const names = want ? [allNames.find((n) => lower(n) === want)].filter(Boolean) : allNames;
  const root = brainsRoot(p);
  const pool = [];
  for (const name of names) {
    const dir = path.join(root, name);
    if (isDir(dir)) {
      const ctx = { name, dir };
      for (const note of scanNotes(ctx).notes) pool.push({ ctx, note });
    }
  }
  if (!q) return pool.sort((a, b) => b.note.mtimeMs - a.note.mtimeMs).slice(0, max).map(({ note }) => ({ ...note, score: 0, snippet: note.summary }));
  const tokens = q.split(/\s+/).filter(Boolean);
  const tags = tokens.filter((t) => t.startsWith('#')).map((t) => tagOf(t)).filter(Boolean);
  const words = tokens.filter((t) => !t.startsWith('#')).map((t) => t.replace(/[^\p{L}\p{N}/_-]+/gu, '')).filter((t) => t.length > 1);
  const out = [];
  for (const { ctx, note } of pool) {
    const entry = cache.get(absOf(ctx, note.path));
    const body = entry ? entry.body : '';
    const title = note.title.toLowerCase(), summary = note.summary.toLowerCase(), hay = body.toLowerCase();
    let score = 0, tagHits = 0;
    for (const tag of tags) {
      if (note.tags.includes(tag)) { score += 12; tagHits++; }
      else if (note.tags.some((t) => t.startsWith(tag + '/'))) { score += 7; tagHits++; }
      else if (note.tags.some((t) => t.includes(tag))) { score += 2; }
    }
    if (tags.length && !tagHits) continue;
    for (const word of words) {
      const w = word.toLowerCase();
      if (title.includes(w)) score += 8;
      if (summary.includes(w)) score += 4;
      if (note.path.toLowerCase().includes(w)) score += 3;
      let hits = 0, at = 0;
      while (hits < 3 && (at = hay.indexOf(w, at)) >= 0) { hits++; at += w.length; }
      score += hits;
    }
    if (!score && (tags.length || words.length)) continue;
    out.push({ ...note, score, snippet: snippet(body, [...tags, ...words]) });
  }
  return out.sort((a, b) => b.score - a.score || (a.updated < b.updated ? 1 : -1)).slice(0, max);
}

function digestBrain(ctx) {
  const files = [], folders = [];
  walk(ctx, ctx.dir, 0, files, folders, '');
  const top = [...new Set(folders.filter((f) => !f.includes('/')))].sort().slice(0, 8);
  const s = readSettings(ctx);
  const needTops = !s.exists;
  const noteTops = needTops ? new Set() : null;
  let count = 0, updated = 0;
  const candidates = [];
  for (const abs of files.slice(0, MAX_NOTES)) {
    let st;
    try { st = fs.statSync(abs); } catch (e) { continue; }
    if (!st.isFile() || st.size > 400 * 1024) continue;
    count++;
    if (st.mtimeMs > updated) updated = st.mtimeMs;
    const rel = relOf(ctx, abs);
    if (needTops && rel.includes('/')) noteTops.add(rel.split('/')[0]);
    if (!isWorkNote(rel)) candidates.push({ abs, mtimeMs: st.mtimeMs, st });
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const recent = [];
  for (const c of candidates) {
    const entry = readCached(ctx, c.abs, c.st);
    if (entry) recent.push(entry.meta);
    if (recent.length >= 4) break;
  }
  let groups = s.groups;
  if (needTops) {
    let changed = false;
    for (const folder of [...noteTops].sort()) if (addFolderGroup(s, folder)) changed = true;
    if (changed && saveSettings(ctx, s)) s.exists = true;
    groups = s.groups;
  }
  return { name: ctx.name, count, top, recent, groups, updated };
}

// A few lines for the agents' prompt: which brains the project has, and where to look first.
function digest() {
  const p = rootOf();
  if (!p) return '';
  const names = brainNames(p);
  if (!names.length) return 'This project has no brain yet. Make one with brain_new (name it after the project or its subject) before you write notes.';
  const root = brainsRoot(p);
  const selName = selectedOf();
  const sel = (selName && names.find((n) => lower(n) === lower(selName))) || (names.length === 1 ? names[0] : (names.find((n) => n === DEFAULT_NAME) || names[0]));
  const infos = names.map((name) => {
    const dir = path.join(root, name);
    return isDir(dir) ? digestBrain({ name, dir }) : { name, count: 0, top: [], recent: [], groups: [], updated: 0 };
  });
  const lines = ['Brains in this project (' + infos.length + '): ' + infos.map((b) => b.name + ' (' + b.count + (b.count === 1 ? ' note' : ' notes') + ')').join(', ') + '. Selected: ' + sel + '.'];
  const shown = infos.slice().sort((a, b) => (b.name === sel) - (a.name === sel) || b.updated - a.updated).slice(0, 4);
  for (const b of shown) {
    lines.push(b.name + ' — start at Home.md' + (b.groups.length ? ' · groups: ' + b.groups.map((g) => groupName(g) + ' (' + g.color + ')').join(', ') : b.top.length ? ' · folders: ' + b.top.map((f) => f + '/').join(' ') : '') +
      (b.recent.length ? ' · latest: ' + b.recent.map((n) => n.path + ' (' + cut(n.title, 40) + ')').join('; ') : ''));
  }
  return lines.join('\n');
}

// The brain as a graph: one node per note, one edge per [[link]] that resolves, and a faint
// node for every link that points at nothing yet. This is what the graph view draws.
function graph(id) {
  const ctx = ctxOf(id);
  if (!ctx) return { brain: '', nodes: [], edges: [], folders: [] };
  const data = scanNotes(ctx);
  const notes = data.notes;
  const index = linkIndex(notes);
  const edges = new Map();
  const dangling = new Map();
  for (const note of notes) {
    for (const link of note.links || []) {
      const target = resolveLink(index, link);
      if (target) {
        if (target === note.path) continue;
        // One line per pair of notes, however many ways they link; `both` marks a link in each direction.
        const key = note.path < target ? note.path + '\u0000' + target : target + '\u0000' + note.path;
        const seen = edges.get(key);
        if (!seen) edges.set(key, { source: note.path, target, both: false });
        else if (seen.source !== note.path) seen.both = true;
      } else {
        const k = lower(link).replace(/\.md$/i, '');
        if (!k) continue;
        const entry = dangling.get(k) || { path: 'unresolved:' + link.replace(/\.md$/i, ''), title: link.replace(/\.md$/i, ''), from: [] };
        entry.from.push(note.path);
        dangling.set(k, entry);
      }
    }
  }
  const nodes = notes.map((n) => ({
    path: n.path, title: n.title, name: n.name, color: n.color, tags: n.tags, summary: n.summary,
    folder: n.path.includes('/') ? n.path.split('/')[0] : '', type: 'note', ctime: n.ctimeMs, mtime: n.mtimeMs,
  }));
  const edgeList = [...edges.values()];
  for (const d of dangling.values()) {
    nodes.push({ path: d.path, title: d.title, name: d.title, color: '', tags: [], summary: '', folder: '', type: 'unresolved', ctime: 0, mtime: 0 });
    for (const from of d.from) edgeList.push({ source: from, target: d.path });
  }
  return { brain: ctx.name, nodes, edges: edgeList, folders: data.folders.filter((f) => !f.includes('/')), groups: groupsOf(ctx, notes).groups };
}

module.exports = {
  FOLDER, HOME, COLORS, MAX_CHARS, MAX_LINES,
  configure(o) {
    if (o && typeof o.root === 'function') rootOf = o.root;
    if (o && typeof o.selected === 'function') selectedOf = o.selected;
    if (o && typeof o.onChange === 'function') notify = o.onChange;
    if (o && typeof o.trash === 'function') trash = o.trash;
  },
  root: () => rootOf(),
  // Runs a (synchronous) operation against a given project instead of the active one: a note window keeps
  // its own project, whatever the main window shows.
  inProject(project, fn) {
    const before = rootOf;
    rootOf = () => project;
    try { return fn(); } finally { rootOf = before; }
  },
  brainsRoot, brainNames, brains, resolveName, freshName,
  createBrain, renameBrain, removeBrain, moveBrain,
  list, read, write, create, remove, mkdir, search, digest, graph, deadLinks,
  groups, saveGroups, setGroup, removeGroup, groupName, ensureKindGroups, KIND_GROUPS, isTaskNote, isPlanNote, isTalkNote, isWorkNote,
  writeCount: () => writes,
  onWrite(fn) { writeListeners.add(fn); return () => writeListeners.delete(fn); },
  // For tests and the UI: the exact normalisations in use.
  tagOf, tagsOf, safeNote, safeFolder, brainName, splitText, fileNameOf,
};
