'use strict';

// Design Studio Components Store backed by Rust (`zenith-studios::components`).

const path = require('node:path');
const { app } = require('electron');
const rust = require('../../rust-bridge.cjs');

const CATEGORIES = ['buttons', 'cards', 'inputs', 'navigation', 'data', 'overlays', 'sections', 'other'];
const listeners = new Set();
const notify = () => { for (const fn of listeners) { try { fn(); } catch (e) {} } };
const storeDir = () => {
  try { return path.join(app.getPath('userData'), 'design-components'); } catch (e) { return path.join(process.cwd(), '.design-components'); }
};

const list = (root) => rust.callSync('studios.components.list_full', { libDir: storeDir(), ...(root ? { workspaceRoot: root } : {}) });
const get = (idOrName, root) => rust.callSync('studios.components.get_full', { libDir: storeDir(), idOrName: String(idOrName || ''), ...(root ? { workspaceRoot: root } : {}) });
const readWorkspaceTokensCss = (root) => (root ? rust.callSync('studios.components.tokens_css', { root }) : '');
const injectWorkspaceTokens = (html, root) => (typeof root === 'string' && root ? rust.callSync('studios.components.inject_tokens', { html: String(html || ''), root }) : String(html || ''));
const wrapComponentPreview = (comp, root) => rust.callSync('studios.components.preview_html', { comp: comp || {}, ...(root ? { workspaceRoot: root } : {}) });

function save(input, root) {
  const raw = input && typeof input === 'object' ? input : {};
  const name = String(raw.name || '').trim();
  const html = typeof raw.html === 'string' ? raw.html.trim() : '';
  if (!name) return { ok: false, error: 'Give the component a name.' };
  if (html.length < 8) return { ok: false, error: 'Provide component HTML markup (at least 8 characters).' };
  try {
    const [comp, relPath] = rust.callSync('studios.components.save', {
      libDir: storeDir(), ...(root ? { workspaceRoot: root } : {}), input: raw,
    });
    notify();
    return { ok: true, component: { ...comp, scope: relPath ? 'workspace' : 'library', relPath }, relPath };
  } catch (e) {
    return { ok: false, error: (e && e.message) || 'Could not save component.' };
  }
}

function use(idOrName, root, targetRel) {
  const r = rust.callSync('studios.components.use_full', {
    libDir: storeDir(), idOrName: String(idOrName || ''), ...(root ? { workspaceRoot: root } : {}), ...(targetRel ? { targetRel } : {}),
  });
  if (r.ok) notify();
  return r;
}

function remove(idOrName, root) {
  const r = rust.callSync('studios.components.remove_full', {
    libDir: storeDir(), idOrName: String(idOrName || ''), ...(root ? { workspaceRoot: root } : {}),
  });
  if (r.ok) notify();
  return r;
}

module.exports = {
  CATEGORIES, list, get, save, use, remove, readWorkspaceTokensCss, injectWorkspaceTokens, wrapComponentPreview, notify,
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
