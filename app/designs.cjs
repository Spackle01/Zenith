'use strict';

// Designs: the look a result is built in.
//
// The library is a read-only catalog shipped with the app (designs/library.json) of two kinds of entry:
//   systems    real open-source design systems (Carbon, Primer, Mantine, shadcn/ui, daisyUI, ...), each a DESIGN.md
//              (designs/systems/<id>/design.md): tokens in the front matter, then the idea, colours, type, layout,
//              depth, motion, component CSS and markup, do's and don'ts
//   templates  complete slide decks (designs/templates/<slug>/): a DESIGN.md plus the template.html to clone
// plus the designs made in the app itself, one JSON and one PNG each under userData/designs. Zenith only ever
// writes to that last folder (and to a workspace, when an agent asks for a design to be copied in).
//
// A picked design reaches the model two ways: its `brief` (tokens, the idea, do and don't; short, in the prompt) and
// the whole document on demand (design_get reads it, design_use copies it into the workspace). design-docs.cjs
// is what reads a DESIGN.md. A custom design is made the way it always was: the model writes the sample page, this
// module renders it offscreen at 1200×630, and that picture becomes the preview in the Design pane.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
let _docs = null;
const docs = () => (_docs ||= require('./design-docs.cjs'));

const BUILT_IN = path.join(__dirname, 'designs');
const MAX_HTML = 200000, MAX_GUIDE = 6000;
const PREVIEW_W = 1200, PREVIEW_H = 630;

const listeners = new Set();

const LIB_FILE = path.join(BUILT_IN, 'library.json');
const catalogCache = new Map();   // file -> { mtime, value }: the catalog is read again when it changes

function readLibrary(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');   // a BOM written by another editor is not an error
    const j = JSON.parse(raw);
    return { systems: Array.isArray(j.systems) ? j.systems : [], templates: Array.isArray(j.templates) ? j.templates : [] };
  } catch (e) {
    return null;
  }
}
// A catalog added to the app while it runs shows up at once: the file's mtime is the cache key.
function library() {
  try {
    const mtime = fs.statSync(LIB_FILE).mtimeMs;
    const hit = catalogCache.get(LIB_FILE);
    if (hit && hit.mtime === mtime) return hit.value;
    const value = readLibrary(LIB_FILE) || { systems: [], templates: [] };
    catalogCache.set(LIB_FILE, { mtime, value });
    return value;
  } catch (e) {
    return { systems: [], templates: [] };
  }
}

// The rows of the Design pane show a cover at 54x34: a 144 px copy of it (renderer/designs/thumbs/<id>.jpg) is decoded and
// uploaded instead of the 640 px original, which only the large preview needs. A design without one shows its cover.
const THUMBS = path.join(__dirname, 'renderer', 'designs', 'thumbs');
let thumbNames = null;
function thumbOf(id) {
  if (!thumbNames) { try { thumbNames = new Set(fs.readdirSync(THUMBS)); } catch (e) { thumbNames = new Set(); } }
  return thumbNames.has(id + '.jpg') ? 'designs/thumbs/' + id + '.jpg' : '';
}

const customDir = () => path.join(app.getPath('userData'), 'designs');
const text = (v, n) => String(v == null ? '' : v).replace(/[\r\n]+/g, ' ').trim().slice(0, n);
const ID_RE = /^[a-z0-9][a-z0-9-]{2,60}$/;

const imageCache = new Map(); // file -> { mtime, url }
function dataUrl(file) {
  try {
    const st = fs.statSync(file);
    if (!st.size || st.size > 900000) return '';
    const hit = imageCache.get(file);
    if (hit && hit.mtime === st.mtimeMs) return hit.url;
    const buf = fs.readFileSync(file);
    if (!buf.length || buf.length > 900000) return '';
    const url = 'data:image/png;base64,' + buf.toString('base64');
    imageCache.set(file, { mtime: st.mtimeMs, url });
    return url;
  } catch (e) {
    imageCache.delete(file);
    return '';
  }
}

function cleanRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '');
  if (!ID_RE.test(id)) return null;
  const name = text(raw.name, 60);
  if (!name) return null;
  return {
    id, group: 'custom', name,
    style: text(raw.style, 40),
    description: text(raw.description, 300),
    guide: typeof raw.guide === 'string' ? raw.guide.slice(0, MAX_GUIDE) : '',
    colors: Array.isArray(raw.colors) ? raw.colors.filter((c) => /^#[0-9a-f]{3,8}$/i.test(String(c))).slice(0, 8) : [],
    fonts: Array.isArray(raw.fonts) ? raw.fonts.map((f) => text(f, 40)).filter(Boolean).slice(0, 4) : [],
    source: typeof raw.source === 'string' ? raw.source.slice(0, 300) : '',
    createdAt: Number(raw.createdAt) || 0,
  };
}

function readCustom(withImages = true) {
  const dir = customDir();
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.json')); } catch (e) { return []; }
  const out = [];
  for (const n of names) {
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8').replace(/^\uFEFF/, '')); } catch (e) { continue; }
    const rec = cleanRecord(raw);
    if (!rec) continue;
    rec.image = withImages ? dataUrl(path.join(dir, rec.id + '.png')) : '';
    out.push(rec);
  }
  out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || a.name.localeCompare(b.name));
  return out;
}

const strs = (v, n, len) => (Array.isArray(v) ? v.map((x) => text(x, len)).filter(Boolean).slice(0, n) : []);
const SAFE_DOC = /^(systems|templates)\/[a-z0-9-]+\/design\.md$/;   // the library is read from its own folder and nowhere else

function shipped(e, group) {
  if (!e || typeof e !== 'object' || !ID_RE.test(String(e.id || '')) || !text(e.name, 60)) return null;
  return {
    id: String(e.id), group, name: text(e.name, 60), family: text(e.family, 30), kind: text(e.kind, 50), scheme: text(e.scheme, 30),
    description: text(e.description, 300), use: text(e.use, 240), avoid: text(e.avoid, 240),
    tags: strs(e.tags, 6, 24), colors: strs(e.colors, 6, 40), fonts: strs(e.fonts, 4, 40),
    mood: strs(e.mood, 6, 24), density: text(e.density, 20), slides: Number(e.slides) || 0,
    image: String(e.image || ''), thumb: thumbOf(String(e.id)), source: String(e.source || '').slice(0, 300), license: text(e.license, 80), credit: text(e.credit, 80),
    brief: String(e.brief || '').slice(0, 4000),
    doc: SAFE_DOC.test(String(e.doc || '')) ? String(e.doc) : '',
  };
}

function everything(withImages = true) {
  const lib = library();
  return {
    systems: lib.systems.map((e) => shipped(e, 'system')).filter(Boolean),
    templates: lib.templates.map((e) => shipped(e, 'template')).filter(Boolean),
    custom: readCustom(withImages),
  };
}

// What the pane and the model see: the design systems, the slide templates, and the designs made here.
function list() {
  const { systems, templates, custom } = everything(true);
  const open = ({ doc, ...rest }) => rest;
  return { systems: systems.map(open), templates: templates.map(open), custom };
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

// A design by its name or id: the whole name first, then a part of it when that leaves only one.
function find(name) {
  const key = norm(name);
  if (!key) return { error: 'Say which design: a name from design_list.' };
  const { systems, templates, custom } = everything(false);
  const pool = [...systems, ...templates, ...custom];
  const exact = pool.filter((e) => norm(e.id) === key || norm(e.name) === key);
  if (exact.length) return { entry: exact[0] };
  const part = pool.filter((e) => norm(e.name).includes(key) || norm(e.id).includes(key));
  if (part.length === 1) return { entry: part[0] };
  if (part.length > 1) return { error: 'More than one design matches "' + text(name, 60) + '": ' + part.slice(0, 6).map((e) => e.name).join(', ') + '. Use the full name.' };
  return { error: 'No design called "' + text(name, 60) + '". design_list has the names.' };
}

function readDoc(e) {
  try { return fs.readFileSync(path.join(BUILT_IN, e.doc), 'utf8'); } catch (err) { return ''; }
}

const MAX_DOC = 24000, MAX_SECTION = 40000;

// The document of a design for an agent: all of it when it is short (a design system is), else the brief and the list
// of sections to ask for. With a section name: that section only.
function get(name, section) {
  const f = find(name);
  if (!f.entry) return { ok: false, error: f.error };
  const e = f.entry;
  const base = { ok: true, name: e.name, group: e.group, source: e.source, license: e.license };
  if (e.group === 'custom') return { ...base, description: e.description, colors: e.colors, fonts: e.fonts, guide: e.guide };
  const md = e.doc ? readDoc(e) : '';
  if (!md) return { ok: false, error: 'The document of ' + e.name + ' is missing from this install.' };
  const d = docs();
  const { front, body } = d.parse(md);
  const sections = d.outline(body).filter((h) => h.level === 2).map((h) => h.title);
  const want = String(section == null ? '' : section).trim();
  if (want) {
    const t = d.section(body, want);
    if (!t) return { ok: false, error: 'No section "' + text(want, 40) + '" in ' + e.name + '. Sections: ' + sections.join(', ') + '.' };
    return { ...base, section: want, text: t.length > MAX_SECTION ? t.slice(0, MAX_SECTION) + '\n[cut]' : t };
  }
  const tokens = d.tokensCss(front);
  if (md.length <= MAX_DOC) return { ...base, tokens, sections, text: body.trim() };
  return {
    ...base, tokens, sections, text: e.brief || d.brief(e, md),
    note: 'This document is long (' + md.length + ' characters), so this is the short version. Read one section by name (design_get with section), or design_use to copy all of it into the workspace.',
  };
}

// Copies a design into the workspace, design/<id>/, so every agent can read it with the file tools: DESIGN.md, and
// for a slide template the template.html (and whatever it needs) to build the deck from.
function use(name, root) {
  const f = find(name);
  if (!f.entry) return { ok: false, error: f.error };
  const e = f.entry;
  const base = String(root || '');
  let ok = false;
  try { ok = Boolean(base) && fs.statSync(base).isDirectory(); } catch (err) { ok = false; }
  if (!ok) return { ok: false, error: 'There is no workspace folder to copy into. Read the design with design_get instead.' };
  const rel = 'design/' + e.id;
  const dest = path.join(base, 'design', e.id);
  const files = [];
  try {
    fs.mkdirSync(dest, { recursive: true });
    if (e.group === 'custom') {
      const md = '# ' + e.name + '\n\n' + (e.description ? e.description + '\n\n' : '') + (e.colors.length ? 'Colors: ' + e.colors.join(', ') + '\n' : '') + (e.fonts.length ? 'Fonts: ' + e.fonts.join(', ') + '\n' : '') + '\n' + e.guide + '\n';
      fs.writeFileSync(path.join(dest, 'DESIGN.md'), md);
      files.push(rel + '/DESIGN.md');
    } else {
      if (!e.doc) return { ok: false, error: 'The files of ' + e.name + ' are missing from this install.' };
      const from = path.join(BUILT_IN, path.dirname(e.doc));
      for (const n of fs.readdirSync(from).sort()) {
        if (!fs.statSync(path.join(from, n)).isFile()) continue;
        const to = n === 'design.md' ? 'DESIGN.md' : n;
        fs.copyFileSync(path.join(from, n), path.join(dest, to));
        files.push(rel + '/' + to);
      }
    }
  } catch (err) {
    return { ok: false, error: 'The design could not be copied: ' + ((err && err.message) || 'unknown error') };
  }
  files.sort((x, y) => (x.endsWith('/DESIGN.md') ? -1 : y.endsWith('/DESIGN.md') ? 1 : 0));
  return { ok: true, name: e.name, group: e.group, dir: rel, files };
}

const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'design';

function wrapHtml(html) {
  const s = String(html || '').trim();
  if (/<html[\s>]/i.test(s)) return s;
  return '<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#0b0b0c;color:#f4f4f4;font:16px/1.4 system-ui,sans-serif}*{box-sizing:border-box}</style></head><body>' + s + '</body></html>';
}

// One 1200×630 picture of a sample page. The window is offscreen and short-lived; nothing else runs.
function shot(html) {
  return new Promise((resolve) => {
    const dir = customDir();
    const tmp = path.join(dir, 'preview-' + process.pid + '-' + Date.now().toString(36) + '.html');
    let win = null;
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(tmp, wrapHtml(html));
      win = new BrowserWindow({
        show: false, width: PREVIEW_W, height: PREVIEW_H, useContentSize: true, frame: false,
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, offscreen: false, backgroundThrottling: false },
      });
      win.webContents.setAudioMuted(true);
      const done = (png) => {
        try { win.destroy(); } catch (e) {}
        try { fs.unlinkSync(tmp); } catch (e) {}
        win = null;
        resolve(png || null);
      };
      win.webContents.once('did-fail-load', () => done(null));
      win.loadFile(tmp).then(async () => {
        await new Promise((r) => setTimeout(r, 450));
        try {
          const img = await win.webContents.capturePage({ x: 0, y: 0, width: PREVIEW_W, height: PREVIEW_H });
          done(img.isEmpty() ? null : img.toPNG());
        } catch (e) { done(null); }
      }).catch(() => done(null));
      setTimeout(() => { if (win) done(null); }, 15000);
    } catch (e) {
      if (win) { try { win.destroy(); } catch (e2) {} }
      try { fs.unlinkSync(tmp); } catch (e2) {}
      resolve(null);
    }
  });
}

function changed() { for (const fn of listeners) { try { fn(); } catch (e) {} } }

// A design made in the app: the sample page is rendered, and both the picture and the guide are kept.
async function save(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const name = text(raw.name, 60);
  if (!name) return { ok: false, error: 'Give the design a name.' };
  const guide = String(raw.guide || '').trim();
  if (guide.length < 20) return { ok: false, error: 'Write the style guide first: palette, type, radii, spacing and the signature effect.' };
  if (guide.length > MAX_GUIDE) return { ok: false, error: 'The style guide is too long (at most ' + MAX_GUIDE + ' characters).' };
  const html = typeof raw.html === 'string' ? raw.html : '';
  if (html.length < 40) return { ok: false, error: 'Give the sample page (html): it is rendered into the design\'s preview.' };
  if (html.length > MAX_HTML) return { ok: false, error: 'The sample page is too large (at most ' + MAX_HTML + ' characters).' };
  const dir = customDir();
  const existing = readCustom().find((d) => d.name.toLowerCase() === name.toLowerCase());
  const id = existing ? existing.id : slug(name) + '-' + crypto.randomBytes(3).toString('hex');
  const png = await shot(html);
  if (!png || png.length < 2000) return { ok: false, error: 'The sample page did not render, so there is no preview. Check the html (a complete page or a body fragment) and try again.' };
  const rec = {
    id, name,
    style: text(raw.style, 40),
    description: text(raw.description, 300),
    guide,
    colors: Array.isArray(raw.colors) ? raw.colors.filter((c) => /^#[0-9a-f]{3,8}$/i.test(String(c))).slice(0, 8) : [],
    fonts: Array.isArray(raw.fonts) ? raw.fonts.map((f) => text(f, 40)).filter(Boolean).slice(0, 4) : [],
    source: typeof raw.source === 'string' ? raw.source.slice(0, 300) : '',
    createdAt: Date.now(),
  };
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, id + '.png'), png);
    const tmp = path.join(dir, id + '.json.tmp');
    fs.writeFileSync(tmp, JSON.stringify(rec, null, 2));
    fs.renameSync(tmp, path.join(dir, id + '.json'));
  } catch (e) {
    return { ok: false, error: 'The design could not be written: ' + ((e && e.message) || 'unknown error') };
  }
  changed();
  return { ok: true, design: { ...rec, group: 'custom', image: dataUrl(path.join(dir, id + '.png')) }, replaced: Boolean(existing) };
}

function remove(id) {
  const key = String(id || '');
  if (!ID_RE.test(key)) return { ok: false, error: 'Unknown design.' };
  const rec = readCustom().find((d) => d.id === key);
  if (!rec) return { ok: false, error: 'Only designs made in the app can be removed.' };
  const dir = customDir();
  for (const f of [key + '.json', key + '.png']) { try { fs.unlinkSync(path.join(dir, f)); } catch (e) {} }
  imageCache.delete(path.join(dir, key + '.png'));   // a removed design must not keep its base64 in memory
  changed();
  return { ok: true };
}

module.exports = { list, get, use, find, save, remove, shot, onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }, customDir };
