'use strict';

// Design library & custom design archive backed by Rust (`zenith-studios::designs`)
// with Electron offscreen BrowserWindow snapshot capture for new custom samples.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
const rust = require('./rust-bridge.cjs');

const BUILT_IN = rust.asarUnpacked(path.join(__dirname, 'designs'));
const THUMBS = rust.asarUnpacked(path.join(__dirname, 'renderer', 'designs', 'thumbs'));
const PREVIEW_W = 1200, PREVIEW_H = 630;
const customDir = () => path.join(app.getPath('userData'), 'designs');
const listeners = new Set();
const changed = () => { for (const fn of listeners) { try { fn(); } catch (e) {} } };

const dirsArg = () => ({ builtinDir: BUILT_IN, customDir: customDir(), thumbsDir: THUMBS });
const list = () => rust.callSync('studios.designs.list_all', dirsArg());
const find = (name) => rust.callSync('studios.designs.find', { ...dirsArg(), name: String(name || '') });
const get = (name, section) => rust.callSync('studios.designs.get', { ...dirsArg(), name: String(name || ''), ...(section != null ? { section: String(section) } : {}) });
const use = (name, root) => rust.callSync('studios.designs.use_design', { ...dirsArg(), name: String(name || ''), ...(root ? { workspaceRoot: String(root) } : {}) });
const bundlePathOf = (id) => rust.callSync('studios.designs.bundle_path_of', { customDir: customDir(), id: String(id || '') });
const saveBundle = (id, workspaceRoot, preferSub) => rust.callSync('studios.designs.snapshot_bundle', { customDir: customDir(), id: String(id || ''), workspaceRoot: String(workspaceRoot || ''), ...(preferSub ? { preferSub } : {}) });
const ensureBundle = (id, workspaceRoot) => Boolean(bundlePathOf(id)) || saveBundle(id, workspaceRoot);

function shot(html) {
  return new Promise((resolve) => {
    const dir = customDir();
    const tmp = path.join(dir, 'preview-' + process.pid + '-' + Date.now().toString(36) + '.html');
    let win = null;
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(tmp, rust.callSync('studios.designs.wrap_html', { html: String(html || '') }));
      win = new BrowserWindow({
        show: false, width: PREVIEW_W, height: PREVIEW_H, useContentSize: true, frame: false,
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, offscreen: false, backgroundThrottling: false },
      });
      win.webContents.setAudioMuted(true);
      const done = (png) => { try { win.destroy(); } catch (e) {} try { fs.unlinkSync(tmp); } catch (e) {} win = null; resolve(png || null); };
      win.webContents.once('did-fail-load', () => done(null));
      win.loadFile(tmp).then(async () => {
        await new Promise((r) => setTimeout(r, 450));
        try { const img = await win.webContents.capturePage({ x: 0, y: 0, width: PREVIEW_W, height: PREVIEW_H }); done(img.isEmpty() ? null : img.toPNG()); } catch (e) { done(null); }
      }).catch(() => done(null));
      setTimeout(() => { if (win) done(null); }, 15000);
    } catch (e) { if (win) { try { win.destroy(); } catch (e2) {} } try { fs.unlinkSync(tmp); } catch (e2) {} resolve(null); }
  });
}

async function save(input) {
  const prep = rust.callSync('studios.designs.prepare_save', {
    ...dirsArg(), raw: input && typeof input === 'object' ? input : {}, randHex: crypto.randomBytes(3).toString('hex'), nowMs: Date.now(),
  });
  if (!prep.ok) return prep;
  const png = await shot(prep.wrappedHtml);
  if (!png || png.length < 2000) return { ok: false, error: 'The sample page did not render, so there is no preview. Check the html (a complete page or a body fragment) and try again.' };
  const r = rust.callSync('studios.designs.commit_saved', {
    customDir: customDir(), id: prep.id, rec: prep.rec, pngBase64: png.toString('base64'),
    ...(input && input.designSubDir ? { designSubDir: input.designSubDir } : {}),
  });
  if (!r.ok) return r;
  changed();
  return { ok: true, design: r.design, replaced: Boolean(prep.replaced) };
}

function update(id, patch) {
  const key = String(id || '');
  const prep = rust.callSync('studios.designs.prepare_update', { raw: patch && typeof patch === 'object' ? patch : {}, nowMs: Date.now() });
  if (!prep.ok) return prep;
  try {
    const design = rust.callSync('studios.designs.update_meta', { designsDir: customDir(), id: key, patch: prep.patch });
    changed();
    const fresh = (list().custom || []).find((d) => d.id === key);
    return { ok: true, design: fresh || { ...design, group: 'custom' } };
  } catch (e) {
    return { ok: false, error: 'Custom design not found.' };
  }
}

function remove(id) {
  const ok = rust.callSync('studios.designs.remove', { designsDir: customDir(), id: String(id || '') });
  if (!ok) return { ok: false, error: 'Only designs made in the app can be removed.' };
  changed();
  return { ok: true };
}

async function syncFromWorkspace(workspaceRoot) {
  if (!workspaceRoot) return { ok: false, reason: 'no-workspace' };
  const step = rust.callSync('studios.designs.sync_inspect', { customDir: customDir(), workspaceRoot: String(workspaceRoot) });
  if (step.action === 'done') return step.result;
  if (step.action === 'save') return save(step.payload);
  return { ok: false, reason: step.reason || 'incomplete' };
}

module.exports = {
  customDir, list, get, use, find, save, update, remove, shot, saveBundle, ensureBundle, bundlePathOf, syncFromWorkspace,
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
