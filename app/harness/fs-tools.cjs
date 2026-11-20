'use strict';

// File tools for an agent working in a user-chosen workspace folder.
// getRoot() is read on every call, so opening or closing a folder takes effect immediately.
// Paths under extraReadRoots() are readable but never writable (spill files live outside the workspace).
// A path outside the workspace is for what the user asks for (a folder they name, a config file elsewhere, a program to connect):
// with approveOutside given, Zenith asks first (Ask access) or lets it through (Turbo), the same as for a shell command. One approval
// covers the file, or the whole folder for list, glob and grep, until the turn ends (forgetGrants); a write also covers reading.
// Without approveOutside a path outside the workspace is refused.

const fs = require('fs');
const os = require('os');
const path = require('path');
const agentsMd = require('../agents-md.cjs');
const changes = require('../changes.cjs');
const patch = require('./patch.cjs');

const SKIP = new Set(['.git', 'node_modules', '.hg', '.svn', '__pycache__', '.DS_Store']);
const WIN = process.platform === 'win32';
const MAX_READ = 10 * 1024 * 1024;
const MAX_GREP_FILE = 2 * 1024 * 1024;
const MAX_LINE = 2000;
const MAX_LIST = 500;
const MAX_GLOB = 100;
const MAX_GREP = 250;
const MAX_LIMIT = 10000;

const S = {
  str: (description, extra) => ({ type: 'string', description, ...extra }),
  int: (description, extra) => ({ type: 'integer', description, ...extra }),
  bool: (description) => ({ type: 'boolean', description }),
  obj: (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false }),
};
const def = (name, description, properties, required = []) => ({ name, description, parameters: S.obj(properties, required) });
const FP = S.str('File path, workspace-relative or absolute (~ for home). Outside workspace only when user asked.');
const P = S.str('Path, workspace-relative or absolute (~ for home); defaults to workspace root. Outside only when user asked.');

const defs = [
  def('read', 'Read a text file from the workspace (numbered lines; use offset/limit for long files).', {
    path: FP, offset: S.int('1-based start line.', { minimum: 1 }),
    limit: S.int('Max lines to return.', { minimum: 1, maximum: MAX_LIMIT }),
  }, ['path']),
  def('write', 'Create or overwrite a file (read existing first; prefer edit for small changes). Write large files in chunks with append.', {
    path: FP, content: S.str('New content (or next chunk with append).'),
    append: S.bool('Append instead of replacing.'),
  }, ['path', 'content']),
  def('edit', 'Replace exact text in a previously read file. old_string must match once unless replace_all is true.', {
    path: FP,
    old_string: S.str('Exact text to replace.'),
    new_string: S.str('Replacement text.'),
    replace_all: S.bool('Replace all matches.'),
  }, ['path', 'old_string', 'new_string']),
  def('apply_patch', 'Change several files at once. "*** Begin Patch", then "*** Add File: p" (lines start with +), "*** Update File: p" (optional "*** Move to: p"; hunks after "@@" or "@@ line to find": " " context, "-" removed, "+" added) or "*** Delete File: p", then "*** End Patch". Context must match; if any part fails nothing changes.', {
    patch: S.str('The whole patch.'),
  }, ['patch']),
  def('list', 'List folder tree (folders first; default depth 2).', {
    path: P, depth: S.int('Depth (1-4).', { minimum: 1, maximum: 4 }),
  }),
  def('glob', 'Find files by glob (**, *, ?, [abc], {a,b}), newest first, max 100. Skips .git, node_modules, dist unless path enters one.', {
    pattern: S.str('Glob pattern, e.g. "src/**/*.js" (no "/" matches any depth).'),
    path: P,
  }, ['pattern']),
  def('grep', 'Search file contents by regex, grouped by file. Skips .git, node_modules, dist unless path enters one.', {
    pattern: S.str('JS regex.'),
    path: P,
    include: S.str('Filename glob, e.g. "*.js".'),
    ignore_case: S.bool('Case-insensitive.'),
  }, ['pattern']),
];

function toSlash(p) {
  return p.split(path.sep).join('/');
}
function norm(p) {
  const v = path.resolve(p);
  return WIN ? v.toLowerCase() : v;
}
function isInside(rootAbs, abs) {
  const r = norm(rootAbs);
  const a = norm(abs);
  return a === r || a.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}
function byName(x, y) {
  const a = x.name.toLowerCase(), b = y.name.toLowerCase();
  return a < b ? -1 : a > b ? 1 : 0;
}
function lineCount(s) {
  if (s === '') return 0;
  const n = s.split(/\r?\n/).length;
  return s.endsWith('\n') ? n - 1 : n;
}
function countOf(hay, needle) {
  let n = 0;
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + needle.length)) n++;
  return n;
}
function isBinary(buf) {
  return buf.subarray(0, 8000).includes(0);
}
function expandBraces(glob) {
  const m = glob.match(/\{([^{}]*)\}/);
  if (!m) return [glob];
  const head = glob.slice(0, m.index);
  const tail = glob.slice(m.index + m[0].length);
  return m[1].split(',').flatMap((part) => expandBraces(head + part + tail));
}

function globToRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      const dbl = glob[i + 1] === '*';
      if (dbl) while (glob[i + 1] === '*') i++;
      if (dbl && glob[i + 1] === '/') {
        re += '(?:[^/]+/)*';
        i++;
      } else {
        re += dbl ? '.*' : '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else if (c === '[') {
      let j = i + 1;
      if (glob[j] === '!' || glob[j] === '^') j++;
      if (glob[j] === ']') j++;
      while (j < glob.length && glob[j] !== ']') j++;
      if (j >= glob.length) {
        re += '\\[';
      } else {
        let cls = glob.slice(i + 1, j);
        if (cls[0] === '!') cls = '^' + cls.slice(1);
        re += '[' + cls.replace(/\\/g, '\\\\') + ']';
        i = j;
      }
    } else {
      re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp('^' + re + '$');
}

// Lines around the first replacement, in the same numbered format as read.
function snippet(text, idx, newText) {
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  const lineNo = text.slice(0, idx).split(/\r?\n/).length;
  const last = Math.min(lines.length, lineNo + newText.split(/\r?\n/).length + 2);
  const out = [];
  for (let i = Math.max(1, lineNo - 3); i <= last; i++) out.push(String(i).padStart(6) + '\t' + lines[i - 1]);
  return out.join('\n');
}

const SEARCH_SKIP_DIRS = new Set(['.git', 'node_modules', 'dist']);
const GLOB_STAT_BATCH = 16;
const newestFirst = (x, y) => (y.mtimeMs - x.mtimeMs) || (x.rel < y.rel ? -1 : x.rel > y.rel ? 1 : 0);

function skippedSearchDirs(skipped) {
  const names = [...skipped].sort().map((name) => name + '/');
  return `[skipped ${names.join(', ')} (pass path to search them)]`;
}

// The starting path is explicit, even if its name would be skipped during descent.
// Symlinked folders are not followed. A visit may return a promise resolving to false to stop.
async function walkFiles(dir, matches, visit, skipped) {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  entries.sort(byName);
  for (const e of entries) {
    if (e.isDirectory() && SEARCH_SKIP_DIRS.has(e.name)) {
      skipped.add(e.name);
      continue;
    }
    if (SKIP.has(e.name)) continue;
    if (e.isDirectory()) {
      if (!(await walkFiles(path.join(dir, e.name), matches, visit, skipped))) return false;
    } else if (e.isFile() && matches(e.name, dir)) {
      const pending = visit(path.join(dir, e.name));
      if (pending && (await pending) === false) return false;
    }
  }
  return true;
}

// beforeWrite(abs), when given, is awaited just before a tool writes a file: it is how the turn's changes card knows what the file held.
function createFsTools({ getRoot, extraReadRoots, approveOutside, beforeWrite } = {}) {
  const extraFn = typeof extraReadRoots === 'function' ? extraReadRoots : () => [];
  const aboutToWrite = async (abs) => { if (typeof beforeWrite === 'function') { try { await beforeWrite(abs); } catch (e) { /* a note about a change never stops the change */ } } };
  const states = new Map();
  const reCache = new Map();
  const grants = { read: [], write: [] };           // what the user let through outside the workspace: { abs, tree }
  const forgetGrants = () => { grants.read = []; grants.write = []; };
  // The notes of a folder (AGENTS.md, ZENITH.md) come with the first file an agent reads or changes in it, once (agents-md.cjs).
  const notesSeen = new Map();                       // agent -> folders whose notes it has been given
  let notesRoot = '';
  function folderNotes(agentId, abs) {
    const root = getRoot();
    if (!root) return '';
    if (notesRoot !== root) { notesSeen.clear(); notesRoot = root; }
    let seen = notesSeen.get(agentId);
    if (!seen) notesSeen.set(agentId, seen = new Set());
    return agentsMd.nestedNotes(root, abs, seen);
  }

  function stateFor(agentId) {
    if (!states.has(agentId)) states.set(agentId, new Map());
    return states.get(agentId);
  }
  const readRoots = () => { try { return extraFn() || []; } catch { return []; } };

  function compile(pattern) {
    if (!reCache.has(pattern)) reCache.set(pattern, expandBraces(pattern).map(globToRegex));
    return reCache.get(pattern);
  }

  function resolvePath(p, allowExtra) {
    const root = getRoot();
    if (!root) return { error: 'No workspace folder is open. Ask the user to choose one with New Folder.' };
    if (p != null && typeof p !== 'string') return { error: 'path must be a string.' };
    const rootAbs = path.resolve(String(root));
    const raw = p == null || p === '' ? '.' : /^~(?:[\\/]|$)/.test(p) ? path.join(os.homedir(), p.slice(1)) : p;
    const abs = path.resolve(rootAbs, raw);
    if (isInside(rootAbs, abs)) return { abs, rootAbs };
    if (allowExtra) for (const r of readRoots()) if (isInside(path.resolve(String(r)), abs)) return { abs, rootAbs };
    if (typeof approveOutside === 'function') return { abs, rootAbs, outside: true };
    return { error: 'Path is outside the workspace.' };
  }

  const grantedFor = (list, abs) => list.some((g) => (g.tree ? isInside(g.abs, abs) : norm(g.abs) === norm(abs)));
  // resolvePath, and for a path outside the workspace the user's say: verb is read (read, list, glob, grep) or write (write, edit).
  async function locate(agentId, p, allowExtra, verb, what) {
    const r = resolvePath(p, allowExtra);
    if (r.error || !r.outside) return r;
    if (grantedFor(grants.write, r.abs) || (verb === 'read' && grantedFor(grants.read, r.abs))) return r;
    let ok = false;
    try { ok = Boolean(await approveOutside(agentId, { command: what + ' ' + r.abs, description: 'Outside the workspace' })); } catch (e) { ok = false; }
    if (!ok) return { error: 'The user did not allow access to ' + toSlash(r.abs) + ', which is outside the workspace. Work in the workspace, or ask the user to allow it.' };
    const st = await fs.promises.stat(r.abs).catch(() => null);
    grants[verb].push({ abs: r.abs, tree: Boolean(st && st.isDirectory()) });
    return r;
  }

  // Relative to the workspace root with forward slashes; absolute for files in extra read roots.
  function short(abs, rootAbs) {
    if (!isInside(rootAbs, abs)) return toSlash(path.resolve(abs));
    const r = path.relative(rootAbs, abs);
    return r ? toSlash(r) : '.';
  }

  function readStateError(agentId, abs, st) {
    const prev = stateFor(agentId).get(norm(abs));
    if (!prev) return { error: 'Read the file before overwriting it.' };
    return prev.mtimeMs === st.mtimeMs && prev.size === st.size ? null : { error: 'The file changed since you read it; read it again.' };
  }

  async function remember(agentId, abs) {
    const st = await fs.promises.stat(abs).catch(() => null);
    if (st) stateFor(agentId).set(norm(abs), { mtimeMs: st.mtimeMs, size: st.size });
  }

  const statPath = (abs, rel, what) => fs.promises.stat(abs).catch((e) => ({
    error: e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 'No such ' + what + ': ' + rel : e.message,
  }));

  async function readTool(agentId, a) {
    if (typeof a.path !== 'string' || a.path === '') return { error: 'path is required.' };
    const r = await locate(agentId, a.path, true, 'read', 'read');
    if (r.error) return r;
    const rel = short(r.abs, r.rootAbs);
    const st = await statPath(r.abs, rel, 'file');
    if (st.error) return st;
    if (st.isDirectory()) return { error: 'This is a folder; use list.' };
    if (!st.isFile()) return { error: 'Not a file: ' + rel };
    if (st.size > MAX_READ) return { error: 'File is too large (over 10 MB).' };
    const buf = await fs.promises.readFile(r.abs);
    if (isBinary(buf)) return { error: /\.(png|jpe?g|webp|gif|bmp|avif|ico)$/i.test(rel) ? 'This is a picture, not text: look at it with view_image.' : 'This looks like a binary file, not text.' };
    const raw = buf.toString('utf8').split(/\r?\n/);
    if (raw[raw.length - 1] === '') raw.pop();
    stateFor(agentId).set(norm(r.abs), { mtimeMs: st.mtimeMs, size: st.size });
    const total = raw.length;
    if (!total) return '(empty file)';
    const offset = Math.max(1, Math.floor(Number(a.offset) || 1));
    const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(a.limit) || 2000)));
    if (offset > total) return `[offset ${offset} is past the end; the file has ${total} lines]`;
    const end = Math.min(total, offset + limit - 1);
    const out = [];
    for (let i = offset; i <= end; i++) {
      const line = raw[i - 1];
      out.push(String(i).padStart(6) + '\t' + (line.length > MAX_LINE ? line.slice(0, MAX_LINE) + '…' : line));
    }
    if (end < total) out.push(`[lines ${offset}-${end} of ${total}; read more with offset]`);
    return out.join('\n') + folderNotes(agentId, r.abs);
  }

  async function writeTool(agentId, a) {
    if (typeof a.path !== 'string' || a.path === '') return { error: 'path is required.' };
    if (typeof a.content !== 'string') return { error: 'content is required.' };
    const r = await locate(agentId, a.path, false, 'write', 'write');
    if (r.error) return r;
    const rel = short(r.abs, r.rootAbs);
    const st = await fs.promises.stat(r.abs).catch(() => null);
    if (st) {
      if (st.isDirectory()) return { error: 'This is a folder; use list.' };
      const stale = readStateError(agentId, r.abs, st);
      if (stale) return stale;
    }
    await aboutToWrite(r.abs);
    await fs.promises.mkdir(path.dirname(r.abs), { recursive: true });
    if (a.append === true && st) {
      await fs.promises.appendFile(r.abs, a.content, 'utf8');
      await remember(agentId, r.abs);
      const total = lineCount(await fs.promises.readFile(r.abs, 'utf8'));
      return `Appended ${lineCount(a.content)} lines to ${rel} (now ${total} lines)` + folderNotes(agentId, r.abs);
    }
    await fs.promises.writeFile(r.abs, a.content, 'utf8');
    await remember(agentId, r.abs);
    return `${st ? 'Overwrote' : 'Created'} ${rel} (${lineCount(a.content)} lines)` + folderNotes(agentId, r.abs);
  }

  async function editTool(agentId, a) {
    if (typeof a.path !== 'string' || a.path === '') return { error: 'path is required.' };
    if (typeof a.old_string !== 'string' || a.old_string === '') return { error: 'old_string must not be empty.' };
    if (typeof a.new_string !== 'string') return { error: 'new_string is required.' };
    if (a.old_string === a.new_string) return { error: 'old_string and new_string are the same.' };
    const r = await locate(agentId, a.path, false, 'write', 'edit');
    if (r.error) return r;
    const rel = short(r.abs, r.rootAbs);
    const st = await statPath(r.abs, rel, 'file');
    if (st.error) return st;
    if (st.isDirectory()) return { error: 'This is a folder; use list.' };
    const stale = readStateError(agentId, r.abs, st);
    if (stale) return stale;
    const text = await fs.promises.readFile(r.abs, 'utf8');
    let oldS = a.old_string;
    let newS = a.new_string;
    if (text.includes('\r\n')) {
      oldS = oldS.replace(/\r?\n/g, '\r\n');
      newS = newS.replace(/\r?\n/g, '\r\n');
    }
    const count = countOf(text, oldS);
    if (count === 0) return { error: `old_string was not found in ${rel}.` };
    if (count > 1 && !a.replace_all) {
      return { error: `old_string appears ${count} times in ${rel}; add surrounding context to make it unique, or set replace_all.` };
    }
    const idx = text.indexOf(oldS);
    const out = a.replace_all ? text.split(oldS).join(newS) : text.slice(0, idx) + newS + text.slice(idx + oldS.length);
    await aboutToWrite(r.abs);
    await fs.promises.writeFile(r.abs, out, 'utf8');
    await remember(agentId, r.abs);
    return `Edited ${rel} (${a.replace_all ? count : 1} replacement(s))\n` + snippet(out, idx, newS) + folderNotes(agentId, r.abs);
  }

  // apply_patch (patch.cjs): every file's new text is worked out first, nothing is written unless all of it fits.
  async function patchTool(agentId, a) {
    if (typeof a.patch !== 'string' || !a.patch.trim()) return { error: 'patch is required.' };
    const parsed = patch.parse(a.patch);
    if (parsed.error) return { error: parsed.error + ' Nothing was changed.' };
    const none = (why) => ({ error: why + ' Nothing was changed.' });
    const plan = [];
    const touched = new Set();
    const claim = (abs, rel) => {
      if (touched.has(norm(abs))) return none('The patch changes ' + rel + ' twice; put all of it under one header.');
      touched.add(norm(abs));
      return null;
    };
    for (const op of parsed.ops) {
      const r = await locate(agentId, op.path, false, 'write', op.type === 'delete' ? 'delete' : 'patch');
      if (r.error) return none(r.error);
      const rel = short(r.abs, r.rootAbs);
      const twice = claim(r.abs, rel);
      if (twice) return twice;
      const st = await fs.promises.stat(r.abs).catch(() => null);
      if (op.type === 'add') {
        if (st) return none('Add File: ' + rel + ' already exists; use Update File.');
        plan.push({ kind: 'add', abs: r.abs, rel, before: null, after: op.lines.length ? op.lines.join('\n') + '\n' : '' });
        continue;
      }
      if (!st) return none('No such file: ' + rel + '.');
      if (!st.isFile()) return none('Not a file: ' + rel + '.');
      if (st.size > MAX_READ) return none(rel + ' is too large (over 10 MB).');
      const buf = await fs.promises.readFile(r.abs);
      if (isBinary(buf)) return none(rel + ' looks like a binary file, not text.');
      const before = buf.toString('utf8');
      if (op.type === 'delete') { plan.push({ kind: 'delete', abs: r.abs, rel, before }); continue; }
      let after = before;
      if (op.hunks.length) {
        const res = patch.applyHunks(before, op.hunks, 'Update File: ' + rel);
        if (res.error) return none(res.error);
        after = res.text;
      }
      let to = null;
      if (op.moveTo) {
        const t = await locate(agentId, op.moveTo, false, 'write', 'patch');
        if (t.error) return none(t.error);
        const trel = short(t.abs, t.rootAbs);
        const dup = claim(t.abs, trel);
        if (dup) return dup;
        if (await fs.promises.stat(t.abs).catch(() => null)) return none('Move to: ' + trel + ' already exists.');
        to = { abs: t.abs, rel: trel };
      }
      plan.push({ kind: 'update', abs: r.abs, rel, to, before, after });
    }
    const lines = [];
    let notes = '';
    const done = [];
    try {
      for (const p of plan) {
        const target = p.to ? p.to.abs : p.abs;
        await aboutToWrite(p.abs);
        if (p.to) await aboutToWrite(p.to.abs);
        if (p.kind === 'delete') {
          await fs.promises.rm(p.abs);
          stateFor(agentId).delete(norm(p.abs));
        } else {
          await fs.promises.mkdir(path.dirname(target), { recursive: true });
          await fs.promises.writeFile(target, p.after, 'utf8');
          if (p.to) { await fs.promises.rm(p.abs); stateFor(agentId).delete(norm(p.abs)); }
          await remember(agentId, target);
          notes += folderNotes(agentId, target);
        }
        done.push(p.rel);
        const { add, del } = p.kind === 'update' ? changes.countOps(changes.diffOps(changes.linesOf(p.before), changes.linesOf(p.after))) : { add: 0, del: 0 };
        lines.push(p.kind === 'add' ? 'Added ' + p.rel + ' (' + lineCount(p.after) + ' lines)'
          : p.kind === 'delete' ? 'Deleted ' + p.rel + ' (' + lineCount(p.before) + ' lines)'
          : (p.to ? 'Moved ' + p.rel + ' to ' + p.to.rel : 'Updated ' + p.rel) + ' (+' + add + ' −' + del + ')');
      }
    } catch (e) {
      return { error: 'The patch was applied only in part (' + done.length + ' of ' + plan.length + ' files: ' + (done.join(', ') || 'none') + '): ' + e.message };
    }
    return 'Applied the patch to ' + plan.length + (plan.length === 1 ? ' file' : ' files') + ':\n' + lines.join('\n') + notes;
  }

  async function listTool(agentId, a) {
    const r = await locate(agentId, a.path, false, 'read', 'list');
    if (r.error) return r;
    const rel = short(r.abs, r.rootAbs);
    const st = await statPath(r.abs, rel, 'folder');
    if (st.error) return st;
    if (!st.isDirectory()) return { error: 'Not a folder: ' + rel };
    const depth = Math.min(4, Math.max(1, Math.floor(Number(a.depth) || 2)));
    const out = [];
    let truncated = false;
    async function walk(dir, level) {
      if (truncated || level > depth) return;
      let entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
      entries = entries.filter((e) => !SKIP.has(e.name));
      entries.sort((x, y) => (y.isDirectory() - x.isDirectory()) || byName(x, y));
      for (const e of entries) {
        if (out.length >= MAX_LIST) { truncated = true; return; }
        out.push('  '.repeat(level - 1) + e.name + (e.isDirectory() ? '/' : ''));
        if (e.isDirectory()) await walk(path.join(dir, e.name), level + 1);
      }
    }
    await walk(r.abs, 1);
    if (out.length === 0) return '(empty folder)';
    if (truncated) out.push('[… more entries not shown]');
    return out.join('\n');
  }

  async function globTool(agentId, a) {
    if (typeof a.pattern !== 'string' || a.pattern === '') return { error: 'pattern is required.' };
    const r = await locate(agentId, a.path, false, 'read', 'glob');
    if (r.error) return r;
    const rel = short(r.abs, r.rootAbs);
    const st = await statPath(r.abs, rel, 'folder');
    if (st.error) return st;
    if (!st.isDirectory()) return { error: 'Not a folder: ' + rel };
    const matchers = compile(a.pattern);
    const byPath = a.pattern.includes('/');
    const found = [], batch = [], skipped = new Set();
    let total = 0;
    async function collectBatch() {
      const stats = await Promise.all(batch.map((full) => fs.promises.stat(full).catch(() => null)));
      for (let i = 0; i < batch.length; i++) {
        found.push({ rel: short(batch[i], r.rootAbs), mtimeMs: stats[i]?.mtimeMs ?? 0 });
      }
      total += batch.length;
      batch.length = 0;
      // Older entries cannot re-enter the top results; keep counting every match.
      if (found.length >= 2 * MAX_GLOB) {
        found.sort(newestFirst);
        found.length = MAX_GLOB;
      }
    }
    const matches = (name, dir) => {
      const target = byPath ? toSlash(path.relative(r.abs, path.join(dir, name))) : name;
      return matchers.some((re) => re.test(target));
    };
    await walkFiles(r.abs, matches, (full) => {
      batch.push(full);
      if (batch.length === GLOB_STAT_BATCH) return collectBatch();
    }, skipped);
    if (batch.length) await collectBatch();

    found.sort(newestFirst);
    const out = found.length ? found.slice(0, MAX_GLOB).map((f) => f.rel) : ['No files match.'];
    if (total > MAX_GLOB) out.push(`[showing ${MAX_GLOB} of ${total} matches]`);
    if (skipped.size) out.push(skippedSearchDirs(skipped));
    return out.join('\n');
  }

  async function grepTool(agentId, a) {
    if (typeof a.pattern !== 'string' || a.pattern === '') return { error: 'pattern is required.' };
    let re;
    try {
      re = new RegExp(a.pattern, a.ignore_case ? 'i' : '');
    } catch (e) {
      return { error: 'Invalid regular expression: ' + e.message };
    }
    const r = await locate(agentId, a.path, false, 'read', 'grep');
    if (r.error) return r;
    const rel = short(r.abs, r.rootAbs);
    const st = await statPath(r.abs, rel, 'file or folder');
    if (st.error) return st;
    const include = typeof a.include === 'string' && a.include ? compile(a.include) : null;
    const out = [];
    let count = 0;
    let stopped = false;

    async function scan(full) {
      const stat = await fs.promises.stat(full).catch(() => null);
      if (!stat || stat.size > MAX_GREP_FILE) return true;
      const buf = await fs.promises.readFile(full).catch(() => null);
      if (!buf || isBinary(buf)) return true;
      const lines = buf.toString('utf8').split(/\r?\n/);
      const hits = [];
      for (let i = 0; i < lines.length; i++) {
        if (!re.test(lines[i])) continue;
        hits.push(`  ${i + 1}: ${lines[i].trim().slice(0, 300)}`);
        if (++count >= MAX_GREP) { stopped = true; break; }
      }
      if (hits.length) out.push(short(full, r.rootAbs), ...hits);
      return !stopped;
    }

    const matches = (name) => !include || include.some((g) => g.test(name));
    const skipped = new Set();
    if (st.isFile()) {
      if (matches(path.basename(r.abs))) await scan(r.abs);
    } else if (st.isDirectory()) {
      await walkFiles(r.abs, matches, scan, skipped);
    } else {
      return { error: 'Not a file or folder: ' + rel };
    }
    if (out.length === 0) out.push('No matches.');
    if (stopped) out.push(`[stopped at ${MAX_GREP} matches]`);
    if (skipped.size) out.push(skippedSearchDirs(skipped));
    return out.join('\n');
  }

  const impl = { read: readTool, write: writeTool, edit: editTool, apply_patch: patchTool, list: listTool, glob: globTool, grep: grepTool };

  async function call(agentId, name, args) {
    const fn = impl[name];
    if (!fn) return { error: 'Unknown tool: ' + name };
    try {
      return await fn(agentId, args && typeof args === 'object' ? args : {});
    } catch (e) {
      return { error: e && e.message ? e.message : String(e) };
    }
  }

  return { defs, call, forget: (agentId) => { states.delete(agentId); notesSeen.delete(agentId); }, forgetGrants };
}

module.exports = { createFsTools };
