'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const patch = require('./patch.cjs');
const rust = require('../rust-bridge.cjs');

const WIN = process.platform === 'win32', defs = rust.callSync('tools.defs.get', { group: 'fs' });
const norm = (p) => { const v = path.resolve(p); return WIN ? v.toLowerCase() : v; };
const toSlash = (p) => p.split(path.sep).join('/');
const isInside = (rootAbs, abs) => { const r = norm(rootAbs), a = norm(abs); return a === r || a.startsWith(r.endsWith(path.sep) ? r : r + path.sep); };

function createFsTools({ getRoot, extraReadRoots, approveOutside, beforeWrite } = {}) {
  const extraFn = typeof extraReadRoots === 'function' ? extraReadRoots : () => [];
  const readRoots = () => { try { return (extraFn() || []).filter(Boolean); } catch { return []; } };
  const aboutToWrite = async (abs) => { if (typeof beforeWrite === 'function') { try { await beforeWrite(abs); } catch {} } };
  const grants = { read: [], write: [] };
  const grantedFor = (list, abs) => list.some((g) => (g.tree ? isInside(g.abs, abs) : norm(g.abs) === norm(abs)));
  const baseParams = (agentId, allowExtra, allowOutside) => { const root = getRoot(); return { agentId, ...(root ? { root } : {}), extraReadRoots: readRoots(), homeDir: os.homedir(), allowExtra: Boolean(allowExtra), allowOutside: Boolean(allowOutside) }; };

  async function locateAndAuthorize(agentId, rawPath, allowExtra, verb, what) {
    const root = getRoot();
    const loc = await rust.call('tools.fs.locate', { ...baseParams(agentId, allowExtra, false), path: rawPath == null || rawPath === '' ? '.' : String(rawPath) });
    if (!loc.outside) return { ...loc, allowOutside: false };
    if (typeof approveOutside !== 'function') return { error: root ? 'Path is outside the workspace.' : 'No workspace folder is open. Ask the user to choose one with New Folder.' };
    if (grantedFor(grants.write, loc.abs) || (verb === 'read' && grantedFor(grants.read, loc.abs))) return { ...loc, allowOutside: true };
    let ok = false; try { ok = Boolean(await approveOutside(agentId, { command: what + ' ' + loc.abs, description: 'Outside the workspace' })); } catch {}
    if (!ok) return { error: 'The user did not allow access to ' + toSlash(loc.abs) + ', which is outside the workspace. Work in the workspace, or ask the user to allow it.' };
    const st = await fs.promises.stat(loc.abs).catch(() => null);
    grants[verb].push({ abs: loc.abs, tree: Boolean(st && st.isDirectory()) });
    return { ...loc, allowOutside: true };
  }

  async function runOp(agentId, op, rawPath, allowExtra, verb, what, extra, trackWrite) {
    const loc = await locateAndAuthorize(agentId, rawPath, allowExtra, verb, what);
    if (loc.error) return { error: loc.error };
    if (trackWrite) await aboutToWrite(loc.abs);
    const r = await rust.call(op, { ...baseParams(agentId, allowExtra, loc.allowOutside), path: rawPath, ...extra });
    if (trackWrite) { try { require('../workspace-map.cjs').forget(); } catch {} }
    return { output: r.output };
  }

  async function call(agentId, name, args) {
    const a = args && typeof args === 'object' ? args : {};
    try {
      if (name === 'read') {
        if (typeof a.path !== 'string' || !a.path) return { error: 'path is required.' };
        const offset = a.offset != null ? Number(a.offset) : (a.start_line != null ? Number(a.start_line) : undefined);
        const limit = a.limit != null ? Number(a.limit) : (a.end_line != null && offset != null ? Math.max(1, Number(a.end_line) - offset + 1) : undefined);
        const extra = { ...(offset != null ? { offset } : {}), ...(limit != null ? { limit } : {}) };
        try {
          const r = await runOp(agentId, 'tools.fs.read', a.path, true, 'read', 'read', extra, false);
          return r.error ? r : r.output;
        } catch (err) {
          if (a.path.startsWith('@') && /No such file/.test(err.message)) {
            const r2 = await runOp(agentId, 'tools.fs.read', a.path.slice(1), true, 'read', 'read', extra, false);
            return r2.error ? r2 : r2.output;
          }
          return { error: err.message };
        }
      }
      if (name === 'write') {
        if (typeof a.path !== 'string' || !a.path) return { error: 'path is required.' };
        if (typeof a.content !== 'string') return { error: 'content must be a string.' };
        const r = await runOp(agentId, 'tools.fs.write', a.path, false, 'write', 'write', { content: a.content, append: a.append === true }, true);
        return r.error ? r : r.output;
      }
      if (name === 'edit') {
        if (typeof a.path !== 'string' || !a.path) return { error: 'path is required.' };
        if (typeof a.old_string !== 'string' || !a.old_string) return { error: 'old_string is required.' };
        if (typeof a.new_string !== 'string') return { error: 'new_string must be a string.' };
        const r = await runOp(agentId, 'tools.fs.edit', a.path, false, 'write', 'edit', { oldString: a.old_string, newString: a.new_string, replaceAll: a.replace_all === true }, true);
        return r.error ? r : r.output;
      }
      if (name === 'apply_patch') {
        if (typeof a.patch !== 'string' || !a.patch.trim()) return { error: 'patch is required.' };
        let allowOut = false;
        for (const t of patch.targets(a.patch)) {
          const loc = await locateAndAuthorize(agentId, t.path, false, 'write', 'patch');
          if (loc.error) return { error: loc.error + ' Nothing was changed.' };
          if (loc.allowOutside) allowOut = true;
          await aboutToWrite(loc.abs);
        }
        const r = await rust.call('tools.fs.apply_patch', { ...baseParams(agentId, false, allowOut), patch: a.patch });
        try { require('../workspace-map.cjs').forget(); } catch {}
        return r.output;
      }
      if (name === 'list') {
        const p = a.path == null ? '.' : a.path;
        if (typeof p !== 'string') return { error: 'path must be a string.' };
        const r = await runOp(agentId, 'tools.fs.list_dir', p, true, 'read', 'list', a.depth != null ? { depth: Number(a.depth) } : {}, false);
        return r.error ? r : r.output;
      }
      if (name === 'glob') {
        if (typeof a.pattern !== 'string' || !a.pattern) return { error: 'pattern is required.' };
        const r = await runOp(agentId, 'tools.fs.glob_files', a.path == null ? '.' : a.path, false, 'read', 'glob', { pattern: a.pattern }, false);
        return r.error ? r : r.output;
      }
      if (name === 'grep') {
        const pattern = typeof a.pattern === 'string' && a.pattern ? a.pattern : typeof a.query === 'string' ? a.query : '';
        if (!pattern) return { error: 'pattern is required.' };
        const r = await runOp(agentId, 'tools.fs.grep', a.path == null ? '.' : a.path, false, 'read', 'grep', {
          pattern, ...(typeof a.include === 'string' && a.include ? { include: a.include } : {}),
          ignoreCase: a.ignore_case === true, context: Number(a.context) || 0, filesOnly: a.files_only === true,
        }, false);
        return r.error ? r : r.output;
      }
      return { error: 'Unknown tool: ' + name };
    } catch (e) { return { error: e && e.message ? e.message : String(e) }; }
  }

  return { defs, call, forget: (agentId) => rust.callSync('tools.fs.forget', { agentId }), forgetGrants: () => { grants.read = []; grants.write = []; } };
}

module.exports = { createFsTools };
