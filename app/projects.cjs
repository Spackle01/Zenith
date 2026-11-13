'use strict';

// Projects: the folders Zenith works in, each with the name the user gave it.
//
// A project is a folder on disk plus a name. One project is active at a time; its folder is the
// workspace the agents work in and where its brains live (<folder>/Brains/<brain>/). The list is
// kept in projects.json in the app's data folder; a workspace.json from an older version is
// adopted as the first project the first time the list is read.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let cfg = { file: () => null, legacy: () => null, base: () => path.join(os.homedir(), 'Documents', 'Zenith Projects'), notify: () => {} };
let cache = null;

const MAX_NAME = 60;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function configure(o) {
  if (o && typeof o.file === 'function') cfg.file = o.file;
  if (o && typeof o.legacy === 'function') cfg.legacy = o.legacy;
  if (o && typeof o.base === 'function') cfg.base = o.base;
  if (o && typeof o.notify === 'function') cfg.notify = o.notify;
  cache = null;
}

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } };
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const uid = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// A name the user typed, as a single clean line; null when nothing usable is left.
function cleanName(value) {
  const s = String(value == null ? '' : value).replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, MAX_NAME).trim() : null;
}

// The same name as a folder name on disk.
function folderName(name) {
  const s = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').replace(/[. ]+$/, '');
  if (!s || RESERVED.test(s.split('.')[0])) return null;
  return s.slice(0, MAX_NAME);
}

function load() {
  if (cache) return cache;
  let state = null;
  const file = cfg.file();
  try { if (file) state = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { state = null; }
  if (!state || !Array.isArray(state.projects)) {
    state = { projects: [], active: '', brain: '', last: {} };
    const legacy = cfg.legacy();
    if (legacy && isDir(legacy)) {
      const id = uid();
      state.projects.push({ id, name: cleanName(path.basename(legacy)) || 'Project', path: legacy });
      state.active = id;
    }
  }
  state.projects = state.projects.filter((p) => p && typeof p.id === 'string' && typeof p.path === 'string' && typeof p.name === 'string');
  if (!state.last || typeof state.last !== 'object') state.last = {};
  if (typeof state.brain !== 'string') state.brain = '';
  if (!state.projects.some((p) => p.id === state.active)) state.active = state.projects.length ? state.projects[0].id : '';
  cache = state;
  return state;
}

function save() {
  const file = cfg.file();
  if (!file || !cache) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ projects: cache.projects, active: cache.active, brain: cache.brain, last: cache.last }, null, 2));
  } catch (e) { /* the list is kept in memory for this run */ }
}

const changed = () => { try { cfg.notify(); } catch (e) {} };
const find = (id) => load().projects.find((p) => p.id === id) || null;

function active() {
  const s = load();
  const p = s.projects.find((x) => x.id === s.active);
  return p && isDir(p.path) ? p : null;
}

const activePath = () => { const p = active(); return p ? p.path : null; };
const selectedBrain = () => load().brain || '';

function list() {
  const s = load();
  return {
    active: s.active,
    brain: s.brain,
    base: cfg.base(),
    projects: s.projects.map((p) => ({ id: p.id, name: p.name, path: p.path, exists: isDir(p.path), last: s.last[p.id] || '' })),
  };
}

function activate(project, notifyNow = true) {
  const s = load();
  if (s.active !== project.id) {
    s.last[s.active] = s.brain;
    s.active = project.id;
    s.brain = s.last[project.id] || '';
  }
  save();
  if (notifyNow) changed();
  return project;
}

// A new folder for a new project, named by the user, under the projects folder.
function create(name) {
  const clean = cleanName(name);
  const dirName = clean && folderName(clean);
  if (!clean || !dirName) return { ok: false, error: 'Give the project a name.' };
  const s = load();
  if (s.projects.some((p) => p.name.toLowerCase() === clean.toLowerCase())) return { ok: false, error: 'There is a project with that name already.' };
  const target = path.join(cfg.base(), dirName);
  if (s.projects.some((p) => same(p.path, target))) return { ok: false, error: 'There is a project in that folder already.' };
  try { fs.mkdirSync(target, { recursive: true }); } catch (e) { return { ok: false, error: 'The folder could not be made.' }; }
  const project = { id: uid(), name: clean, path: target };
  s.projects.push(project);
  activate(project, false);
  changed();
  return { ok: true, project: { ...project } };
}

// An existing folder the user picked, with the name they gave it (the folder's own name otherwise).
function add(dir, name) {
  if (typeof dir !== 'string' || !isDir(dir)) return { ok: false, error: 'That folder does not exist.' };
  const s = load();
  const known = s.projects.find((p) => same(p.path, dir));
  if (known) {
    const clean = cleanName(name);
    if (clean) known.name = clean;
    activate(known, false);
    changed();
    return { ok: true, project: { ...known } };
  }
  let clean = cleanName(name) || cleanName(path.basename(dir)) || 'Project';
  if (s.projects.some((p) => p.name.toLowerCase() === clean.toLowerCase())) clean = clean.slice(0, MAX_NAME - 3) + ' 2';
  const project = { id: uid(), name: clean, path: dir };
  s.projects.push(project);
  activate(project, false);
  changed();
  return { ok: true, project: { ...project } };
}

function rename(id, name) {
  const project = find(id);
  const clean = cleanName(name);
  if (!project) return { ok: false, error: 'That project does not exist.' };
  if (!clean) return { ok: false, error: 'Give the project a name.' };
  if (load().projects.some((p) => p.id !== id && p.name.toLowerCase() === clean.toLowerCase())) return { ok: false, error: 'There is a project with that name already.' };
  project.name = clean;
  save();
  changed();
  return { ok: true };
}

// Takes a project off the list. Its folder and everything in it stay where they are.
function remove(id) {
  const s = load();
  const at = s.projects.findIndex((p) => p.id === id);
  if (at < 0) return { ok: false, error: 'That project does not exist.' };
  s.projects.splice(at, 1);
  delete s.last[id];
  if (s.active === id) {
    s.active = s.projects.length ? s.projects[0].id : '';
    s.brain = s.active ? s.last[s.active] || '' : '';
  }
  save();
  changed();
  return { ok: true };
}

function select(id) {
  const project = find(id);
  if (!project) return { ok: false, error: 'That project does not exist.' };
  if (!isDir(project.path)) return { ok: false, error: 'That project\'s folder is gone.' };
  activate(project);
  return { ok: true };
}

// The brain the user is looking at in the active project ('' for none).
function pickBrain(name) {
  const s = load();
  s.brain = typeof name === 'string' ? name : '';
  if (s.active) s.last[s.active] = s.brain;
  save();
  changed();
  return { ok: true };
}

module.exports = { configure, list, active, activePath, selectedBrain, create, add, rename, remove, select, pickBrain, find, cleanName, folderName };
