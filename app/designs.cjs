'use strict';

// Designs: the look a result is built in.
//
// The library is two read-only catalogs shipped with the app — the design styles in
// designs/library.json (each with a preview taken from its source) and the craft skills in
// designs/skills.json — plus the designs made in the app itself, one JSON and one PNG per design
// under userData/designs. Zenith only ever writes to that last folder.
//
// A design is more than a picture: it carries the `guide` an agent reads when the user picks it
// (palette, type, radii, spacing, the signature effect) and the sample page its preview was made
// from. A custom design is made the same way: the model writes the sample page, this module renders
// it offscreen at 1200×630, and that picture becomes the preview in the Design pane.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const BUILT_IN = path.join(__dirname, 'designs');
const MAX_HTML = 200000, MAX_GUIDE = 6000;
const PREVIEW_W = 1200, PREVIEW_H = 630;

const listeners = new Set();

const LIB_FILE = path.join(BUILT_IN, 'library.json');
const SKILL_FILE = path.join(BUILT_IN, 'skills.json');
const catalogCache = new Map();   // file -> { mtime, value }: the catalogs are read again when they change

function readJson(file, key) {
  try {
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');   // a BOM written by another editor is not an error
    const j = JSON.parse(raw);
    return Array.isArray(j[key]) ? j : null;
  } catch (e) {
    return null;
  }
}
// A catalog added to the app while it runs shows up at once: the file's mtime is the cache key.
function catalog(file, key) {
  try {
    const mtime = fs.statSync(file).mtimeMs;
    const hit = catalogCache.get(file);
    if (hit && hit.mtime === mtime) return hit.value;
    const value = readJson(file, key) || { [key]: [] };
    catalogCache.set(file, { mtime, value });
    return value;
  } catch (e) {
    return { [key]: [] };
  }
}

const customDir = () => path.join(app.getPath('userData'), 'designs');
const text = (v, n) => String(v == null ? '' : v).replace(/[\r\n]+/g, ' ').trim().slice(0, n);
const ID_RE = /^[a-z0-9][a-z0-9-]{2,60}$/;

function dataUrl(file) {
  try {
    const buf = fs.readFileSync(file);
    if (!buf.length || buf.length > 900000) return '';
    return 'data:image/png;base64,' + buf.toString('base64');
  } catch (e) {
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

function readCustom() {
  const dir = customDir();
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.json')); } catch (e) { return []; }
  const out = [];
  for (const n of names) {
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8').replace(/^\uFEFF/, '')); } catch (e) { continue; }
    const rec = cleanRecord(raw);
    if (!rec) continue;
    rec.image = dataUrl(path.join(dir, rec.id + '.png'));
    out.push(rec);
  }
  out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || a.name.localeCompare(b.name));
  return out;
}

// What the pane and the model see: the shipped designs and skills, and the ones made here.
function list() {
  const LIB = catalog(LIB_FILE, 'designs');
  const SKILLS = catalog(SKILL_FILE, 'skills');
  const builtin = (LIB.designs || []).filter((d) => d && d.id && d.name).map((d) => ({
    id: String(d.id), group: 'builtin', name: text(d.name, 60), style: text(d.style, 40), era: text(d.era, 30),
    description: text(d.description, 300), use: text(d.use, 200),
    colors: Array.isArray(d.colors) ? d.colors.slice(0, 8) : [], fonts: Array.isArray(d.fonts) ? d.fonts.slice(0, 4) : [],
    tags: Array.isArray(d.tags) ? d.tags.slice(0, 5) : [], guide: String(d.guide || '').slice(0, MAX_GUIDE),
    image: String(d.image || ''), source: String(d.source || ''), credit: text(d.credit, 80),
  }));
  const skills = (SKILLS.skills || []).filter((s) => s && s.id && s.name).map((s) => ({
    id: String(s.id), group: 'skill', name: text(s.name, 60), kind: text(s.kind, 30),
    description: text(s.description, 300), body: String(s.body || '').slice(0, MAX_GUIDE),
    image: String(s.image || ''), source: String(s.source || ''), credit: text(s.credit, 80),
  }));
  return { builtin, skills, custom: readCustom() };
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
  changed();
  return { ok: true };
}

module.exports = { list, save, remove, shot, onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }, customDir };
