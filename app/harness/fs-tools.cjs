'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), patch = require('./patch.cjs');
const rust = require('../rust-bridge.cjs'), WIN = process.platform === 'win32', defs = rust.callSync('tools.defs.get', { group: 'fs' });
const norm = (p) => { const v = path.resolve(p); return WIN ? v.toLowerCase() : v; };
const toSlash = (p) => p.split(path.sep).join('/');
const isInside = (rootAbs, abs) => { const r = norm(rootAbs), a = norm(abs); return a === r || a.startsWith(r.endsWith(path.sep) ? r : r + path.sep); };
function createFsTools({ getRoot, extraReadRoots, approveOutside, beforeWrite } = {}) {
  const extraFn = typeof extraReadRoots === 'function' ? extraReadRoots : () => [];
  const readRoots = () => { try { return (extraFn() || []).filter(Boolean); } catch { return []; } };
  const aboutToWrite = async (abs) => { if (typeof beforeWrite === 'function') { try { await beforeWrite(abs); } catch {} } };
  const grants = { read: [], write: [] }, grantedFor = (list, abs) => list.some((g) => (g.tree ? isInside(g.abs, abs) : norm(g.abs) === norm(abs)));
  const baseParams = (agentId, allowExtra, allowOutside) => { const root = getRoot(); return { agentId, ...(root ? { root } : {}), extraReadRoots: readRoots(), homeDir: os.homedir(), allowExtra: Boolean(allowExtra), allowOutside: Boolean(allowOutside) }; };
  async function locateAndAuthorize(agentId, rawPath, allowExtra, verb, what) {
    const root = getRoot(), loc = await rust.call('tools.fs.locate', { ...baseParams(agentId, allowExtra, false), path: rawPath == null || rawPath === '' ? '.' : String(rawPath) });
    if (!loc.outside) return { ...loc, allowOutside: false };
    if (typeof approveOutside !== 'function') return { error: root ? 'Path is outside the workspace.' : 'No workspace folder is open. Ask the user to choose one with New Folder.' };
    if (grantedFor(grants.write, loc.abs) || (verb === 'read' && grantedFor(grants.read, loc.abs))) return { ...loc, allowOutside: true };
    let ok = false; try { ok = Boolean(await approveOutside(agentId, { command: what + ' ' + loc.abs, description: 'Outside the workspace' })); } catch {}
    if (!ok) return { error: 'The user did not allow access to ' + toSlash(loc.abs) + ', which is outside the workspace. Work in the workspace, or ask the user to allow it.' };
    const st = await fs.promises.stat(loc.abs).catch(() => null);
    grants[verb].push({ abs: loc.abs, tree: Boolean(st && st.isDirectory()) }); return { ...loc, allowOutside: true };
  }
  async function runOp(agentId, op, rawPath, allowExtra, verb, what, extra, trackWrite) {
    const loc = await locateAndAuthorize(agentId, rawPath, allowExtra, verb, what);
    if (loc.error) return { error: loc.error }; if (trackWrite) await aboutToWrite(loc.abs);
    const r = await rust.call(op, { ...baseParams(agentId, allowExtra, loc.allowOutside), path: rawPath, ...extra });
    if (trackWrite) { try { require('../workspace-map.cjs').forget(); } catch {} }
    return r.output;
  }
  async function call(agentId, name, args) {
    const a = args && typeof args === 'object' ? args : {};
    try {
      if (name === 'read') {
        if (typeof a.path !== 'string' || !a.path) return { error: 'path is required.' };
        const offset = a.offset != null ? Number(a.offset) : (a.start_line != null ? Number(a.start_line) : undefined);
        const limit = a.limit != null ? Number(a.limit) : (a.end_line != null && offset != null ? Math.max(1, Number(a.end_line) - offset + 1) : undefined);
        const extra = { ...(offset != null ? { offset } : {}), ...(limit != null ? { limit } : {}) };
        try { return await runOp(agentId, 'tools.fs.read', a.path, true, 'read', 'read', extra, false); }
        catch (err) { return a.path.startsWith('@') && /No such file/.test(err.message) ? await runOp(agentId, 'tools.fs.read', a.path.slice(1), true, 'read', 'read', extra, false) : { error: err.message }; }
      }
      if (name === 'write') {
        if (typeof a.path !== 'string' || !a.path.trim()) {
          return { error: 'write failed: path is required (arguments were empty or truncated by output length limit). For large files (>200 lines), scaffold first with design_brand_extract / design_scaffold or write in smaller chunks using write followed by write with append: true.' };
        }
        if (typeof a.content !== 'string') {
          return { error: 'write failed: content must be a string (arguments may have been truncated). Write large files in smaller chunks (~150-250 lines) using write with append: true.' };
        }
        return await runOp(agentId, 'tools.fs.write', a.path, false, 'write', 'write', { content: a.content, append: a.append === true }, true);
      }
      if (name === 'edit') {
        if (typeof a.path !== 'string' || !a.path) return { error: 'path is required.' }; if (typeof a.old_string !== 'string' || !a.old_string) return { error: 'old_string is required.' };
        if (typeof a.new_string !== 'string') return { error: 'new_string must be a string.' };
        return await runOp(agentId, 'tools.fs.edit', a.path, false, 'write', 'edit', { oldString: a.old_string, newString: a.new_string, replaceAll: a.replace_all === true }, true);
      }
      if (name === 'apply_patch') {
        if (typeof a.patch !== 'string' || !a.patch.trim()) {
          return { error: 'apply_patch failed: patch is required (arguments were empty or truncated by output length limit). Do NOT put an entire large file inside apply_patch; use write (in chunks with append: true) or targeted edit calls instead.' };
        }
        let allowOut = false;
        for (const t of patch.targets(a.patch)) { const loc = await locateAndAuthorize(agentId, t.path, false, 'write', 'patch'); if (loc.error) return { error: loc.error + ' Nothing was changed.' }; if (loc.allowOutside) allowOut = true; await aboutToWrite(loc.abs); }
        const r = await rust.call('tools.fs.apply_patch', { ...baseParams(agentId, false, allowOut), patch: a.patch });
        try { require('../workspace-map.cjs').forget(); } catch {} return r.output;
      }
      if (name === 'list') { const p = a.path == null ? '.' : a.path; return typeof p !== 'string' ? { error: 'path must be a string.' } : await runOp(agentId, 'tools.fs.list_dir', p, true, 'read', 'list', a.depth != null ? { depth: Number(a.depth) } : {}, false); }
      if (name === 'glob') return typeof a.pattern !== 'string' || !a.pattern ? { error: 'pattern is required.' } : await runOp(agentId, 'tools.fs.glob_files', a.path == null ? '.' : a.path, false, 'read', 'glob', { pattern: a.pattern }, false);
      if (name === 'grep') {
        const pattern = typeof a.pattern === 'string' && a.pattern ? a.pattern : typeof a.query === 'string' ? a.query : '';
        return !pattern ? { error: 'pattern is required.' } : await runOp(agentId, 'tools.fs.grep', a.path == null ? '.' : a.path, false, 'read', 'grep', { pattern, ...(typeof a.include === 'string' && a.include ? { include: a.include } : {}), ignoreCase: a.ignore_case === true, context: Number(a.context) || 0, filesOnly: a.files_only === true }, false);
      }
      return { error: 'Unknown tool: ' + name };
    } catch (e) { return { error: e && e.message ? e.message : String(e) }; }
  }
  return { defs, call, forget: (agentId) => rust.callSync('tools.fs.forget', { agentId }), forgetGrants: () => { grants.read = []; grants.write = []; } };
}
module.exports = { createFsTools };
