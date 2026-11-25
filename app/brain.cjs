'use strict';

const fs = require('node:fs');
const path = require('node:path');
const rust = require('./rust-bridge.cjs');

const FOLDER = 'Brains', COLORS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'], MAX_CHARS = 6000, MAX_LINES = 140;
let rootOf = () => null, selectedOf = () => '', notify = () => {}, trash = async (abs) => { fs.rmSync(abs, { recursive: true, force: true }); }, writes = 0;
const writeListeners = new Set();
const wrote = (ev) => { for (const fn of writeListeners) { try { fn(ev); } catch (e) {} } };
const projArg = (p) => p || rootOf() || '';
const selArg = () => String(selectedOf() || '');

function recordWrite(ev) {
  if (!ev) return;
  if (!ev.bookkeeping) writes++;
  notify({ op: ev.op || 'update', brain: ev.brain, path: ev.path, title: ev.title || ev.path });
  wrote({ op: ev.op || 'update', brain: ev.brain, path: ev.path, by: typeof ev.by === 'string' ? ev.by : '', body: ev.body || '' });
}

const opWithRoot = (op, buildParams, onOk, fb) => {
  const p = rootOf();
  if (!p) return fb || { ok: false, error: 'That brain does not exist.' };
  const r = rust.callSync(op, buildParams(p));
  if (r && r.ok && onOk) onOk(r);
  return r;
};

module.exports = {
  FOLDER, COLORS, MAX_CHARS, MAX_LINES, recordWrite, writeCount: () => writes,
  onWrite(fn) { writeListeners.add(fn); return () => writeListeners.delete(fn); },
  configure(o) { if (o && typeof o.root === 'function') rootOf = o.root; if (o && typeof o.selected === 'function') selectedOf = o.selected; if (o && typeof o.onChange === 'function') notify = o.onChange; if (o && typeof o.trash === 'function') trash = o.trash; },
  root: () => rootOf(), _selected: () => selArg(),
  _taskWrote(rref) { if (rref) { notify({ op: 'write', brain: rref.brain, path: rref.path }); wrote({ brain: rref.brain, path: rref.path, bookkeeping: true }); } },
  inProject(project, fn) { const before = rootOf; rootOf = () => project; try { return fn(); } finally { rootOf = before; } },
  brainName: (v) => rust.callSync('knowledge.brain.validate_name', { raw: String(v == null ? '' : v) }),
  tagOf: (v) => rust.callSync('knowledge.brain.tag_of', { raw: String(v == null ? '' : v) }),
  fileNameOf: (t) => rust.callSync('knowledge.brain.file_name_of', { title: String(t == null ? '' : t) }),
  splitText: (t) => rust.callSync('knowledge.brain.split_text', { text: String(t == null ? '' : t) }),
  groupName: (g) => { const m = /^path:"?(.*?)\/?"?$/i.exec((g && g.query) || ''); return m ? m[1] : ((g && g.query) || ''); },
  isPlanNote: (rel) => /^plan\//i.test(String(rel)),
  isTalkNote: (rel) => /^talk\//i.test(String(rel)),
  brainsRoot: (project) => { const p = projArg(project); return p ? path.join(p, FOLDER) : null; },
  brainNames: (project) => { const p = projArg(project); return p ? rust.callSync('knowledge.brain.names', { project: p }) : []; },
  brains: (project) => { const p = projArg(project); return p ? rust.callSync('knowledge.brain.brains', { project: p }) : []; },
  resolveName: (id, project) => { const p = projArg(project); return p ? rust.callSync('knowledge.brain.resolve_name', { project: p, ...(id ? { id } : {}), selected: selArg() }) : null; },
  freshName: (base, project) => { const p = projArg(project); return p ? rust.callSync('knowledge.brain.fresh_name', { project: p, base: String(base || 'Untitled brain') }) : 'Untitled brain'; },
  createBrain(name, opts) {
    const project = projArg(opts && opts.project);
    if (!project) return { ok: false, error: 'No project is open.' };
    const r = rust.callSync('knowledge.brain.create_brain', { project, name: String(name || ''), purpose: String((opts && opts.purpose) || '') });
    if (r.ok) notify({ op: 'brain', path: r.id });
    return r;
  },
  renameBrain(id, name, project) {
    const p = projArg(project); if (!p) return { ok: false, error: 'That brain does not exist.' };
    const r = rust.callSync('knowledge.brain.rename_brain', { project: p, ...(id ? { id } : {}), name: String(name || ''), selected: selArg() });
    if (r.ok) notify({ op: 'brain', path: r.id });
    return r;
  },
  async removeBrain(id, project) {
    const p = projArg(project), name = p ? rust.callSync('knowledge.brain.resolve_name', { project: p, ...(id ? { id } : {}), selected: selArg() }) : null;
    if (!p || !name) return { ok: false, error: 'That brain does not exist.' };
    try { await trash(path.join(p, FOLDER, name)); } catch (e) { return { ok: false, error: 'The brain could not be removed.' }; }
    notify({ op: 'brain', path: name }); return { ok: true, id: name };
  },
  moveBrain(id, fromProject, toProject) {
    if (!toProject || path.resolve(fromProject).toLowerCase() === path.resolve(toProject).toLowerCase()) return { ok: false, error: 'Pick another project.' };
    const r = rust.callSync('knowledge.brain.move_brain', { fromProject, toProject, ...(id ? { id } : {}) });
    if (r.ok) notify({ op: 'brain', path: r.id });
    return r;
  },
  list: (id, opts) => opWithRoot('knowledge.brain.list', (p) => ({ project: p, ...(id ? { id } : {}), selected: selArg(), folder: (opts && opts.folder) || '', namesOnly: Boolean(opts && opts.namesOnly) }), null, { root: null, brain: '', exists: false, notes: [], folders: [], tags: [], truncated: false, count: 0 }),
  read: (id, notePath) => opWithRoot('knowledge.brain.read', (p) => ({ project: p, ...(id ? { id } : {}), selected: selArg(), path: String(notePath || '') })),
  write(input) {
    const i = input || {};
    return opWithRoot('knowledge.brain.write', (p) => ({ project: p, selected: selArg(), input: i }), (r) => recordWrite({ op: r.created ? 'create' : 'update', brain: r.brain, path: r.path, title: r.title || r.path, by: i.by, body: r.body || '', bookkeeping: i.bookkeeping }), { ok: false, error: 'This project has no brain yet. Make one first.' });
  },
  create: (input) => opWithRoot('knowledge.brain.create', (p) => ({ project: p, selected: selArg(), input: input || {} }), (r) => { writes++; notify({ op: 'create', brain: r.brain, path: r.path, title: r.title || r.path }); wrote({ op: 'create', brain: r.brain, path: r.path, by: '', body: r.body || '' }); }),
  remove: (id, notePath) => opWithRoot('knowledge.brain.remove', (p) => ({ project: p, ...(id ? { id } : {}), selected: selArg(), path: String(notePath || '') }), (r) => notify({ op: 'remove', brain: r.brain, path: r.path })),
  mkdir: (id, folder) => opWithRoot('knowledge.brain.mkdir', (p) => ({ project: p, ...(id ? { id } : {}), selected: selArg(), folder: String(folder || '') }), (r) => notify({ op: 'folder', brain: r.brain, path: r.path })),
  search: (query, limit, id) => (rootOf() ? rust.callSync('knowledge.brain.search', { project: rootOf(), query: String(query || ''), limit: Number(limit) || 8, ...(id ? { id } : {}) }) : []),
  digest: () => (rootOf() ? rust.callSync('knowledge.brain.digest', { project: rootOf(), selected: selArg() }) : ''),
  graph: (id) => (rootOf() ? rust.callSync('knowledge.brain.graph', { project: rootOf(), ...(id ? { id } : {}), selected: selArg() }) : { brain: '', nodes: [], edges: [], folders: [] }),
  deadLinks: (id, relPath) => (rootOf() ? rust.callSync('knowledge.brain.dead_links', { project: rootOf(), ...(id ? { id } : {}), selected: selArg(), path: String(relPath || '') }) : []),
  groups: (id) => opWithRoot('knowledge.brain.groups', (p) => ({ project: p, ...(id ? { id } : {}), selected: selArg() }), null, { ok: false, error: 'That brain does not exist.', groups: [] }),
  saveGroups: (id, listInput) => opWithRoot('knowledge.brain.save_groups', (p) => ({ project: p, ...(id ? { id } : {}), selected: selArg(), list: Array.isArray(listInput) ? listInput : [] }), (r) => notify({ op: 'groups', brain: r.brain })),
  setGroup: (id, input) => opWithRoot('knowledge.brain.set_group', (p) => ({ project: p, ...(id ? { id } : {}), selected: selArg(), input: input || {} }), (r) => notify({ op: 'groups', brain: r.brain })),
  removeGroup: (id, input) => opWithRoot('knowledge.brain.remove_group', (p) => ({ project: p, ...(id ? { id } : {}), selected: selArg(), input: input || {} }), (r) => notify({ op: 'groups', brain: r.brain })),
  ensureKindGroups: (id) => opWithRoot('knowledge.brain.ensure_kind_groups', (p) => ({ project: p, ...(id ? { id } : {}), selected: selArg() }), (r) => { if (r.changed) notify({ op: 'groups', brain: r.brain }); }, { ok: false, error: 'That brain does not exist.', groups: [] }),
};
