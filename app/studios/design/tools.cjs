'use strict';

// Design Studio OpenDesign Toolset backed by Rust `zenith-studios` & `zenith-harness`.
// Retains only Chromium `BrowserWindow.printToPDF`, brand extraction, and preview/component UI events.

const { BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const rust = require('../../rust-bridge.cjs');
const brandEngine = require('./brand-engine.cjs');
const components = require('./components.cjs');

const previewListeners = new Set();
const emitPreview = (ev) => { for (const fn of previewListeners) { try { fn(ev); } catch {} } };

const libDir = () => {
  try { return path.join(require('electron').app.getPath('userData'), 'design-components'); } catch { return path.join(process.cwd(), '.design-components'); }
};

const safeInside = (root, relPath) => {
  if (!root || typeof relPath !== 'string') return null;
  const clean = relPath.trim().replace(/^[\\/]+/, '');
  if (!clean) return null;
  const abs = path.resolve(root, clean);
  if (!abs.toLowerCase().startsWith(path.resolve(root).toLowerCase())) return null;
  return { abs, rel: clean.replace(/\\/g, '/') };
};

let _defs = null;
const DEFS = new Proxy([], {
  get(t, p) { const a = (_defs ||= rust.callSync('harness.defs.design_studio', {})); const v = Reflect.get(a, p); return typeof v === 'function' ? v.bind(a) : v; },
  has(t, p) { return p in (_defs ||= rust.callSync('harness.defs.design_studio', {})); },
  ownKeys() { return Reflect.ownKeys((_defs ||= rust.callSync('harness.defs.design_studio', {}))); },
  getOwnPropertyDescriptor(t, p) { return Object.getOwnPropertyDescriptor((_defs ||= rust.callSync('harness.defs.design_studio', {})), p); },
});
const NAMES = new Set(['design_brand_extract', 'design_validate', 'design_scaffold', 'design_export_pdf', 'design_component', 'design_preview']);

const scanWorkspacePreviews = (root) => rust.callSync('studios.preview.scan', root ? { root } : {});
const inspectHtmlFile = (html) => rust.callSync('studios.preview.inspect', { html: String(html || '') });
const isLooking = (name, args) => rust.callSync('harness.is_looking', { studio: 'design', name: String(name || ''), args: args || {} });
const describe = (name, args) => (NAMES.has(name) ? rust.callSync('harness.describe', { studio: 'design', name: String(name || ''), args: args || {} }) : null);

async function call(name, args, ctx) {
  const a = args && typeof args === 'object' ? args : {};
  const root = ctx && ctx.root ? ctx.root : null;

  if (name === 'design_brand_extract') {
    const res = await brandEngine.generateBrandSystem(a, root);
    if (res.files && res.files.length) {
      const kit = res.files.find((f) => f.endsWith('/kit.html')) || res.files[0];
      emitPreview({ type: 'open', path: kit, mode: 'preview', root });
    }
    return {
      ok: res.ok, name: res.seed.name, scheme: res.seed.scheme,
      colors: { bg: res.seed.colorBg, surface: res.seed.colorSurface, fg: res.seed.colorFg, accent: res.seed.colorPrimary, ladder: res.seed.ladder },
      fonts: { display: res.seed.fontDisplay, body: res.seed.fontBody, mono: res.seed.fontMono },
      writtenFiles: res.files,
      ...(res.files.length ? { note: 'Generated variables.css, tokens.json, DESIGN.md, and kit.html; opened kit.html on Preview Board.' } : { designMd: res.designMd.slice(0, 4000) }),
    };
  }
  if (name === 'design_export_pdf') {
    const rawOut = typeof a.path === 'string' && a.path.trim()
      ? (a.path.trim().toLowerCase().endsWith('.pdf') ? a.path.trim() : a.path.trim() + '.pdf')
      : (a.htmlPath ? a.htmlPath.replace(/\.html?$/i, '') + '.pdf' : 'document.pdf');
    const outLoc = safeInside(root, rawOut);
    if (!outLoc) return { error: 'Provide a valid workspace-relative PDF output path (and open a workspace folder first).' };
    let srcFile = null, tmpHtml = null;
    if (a.htmlPath) {
      const sLoc = safeInside(root, a.htmlPath);
      if (!sLoc || !fs.existsSync(sLoc.abs)) return { error: 'Source HTML file not found: ' + a.htmlPath };
      srcFile = sLoc.abs;
    } else if (typeof a.html === 'string' && a.html.trim()) {
      tmpHtml = path.join(os.tmpdir(), 'zenith-pdf-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6) + '.html');
      fs.writeFileSync(tmpHtml, a.html, 'utf8');
      srcFile = tmpHtml;
    } else return { error: 'Provide either `htmlPath` or `html` content to render into PDF.' };
    const pdfWin = new BrowserWindow({ show: false, width: 1440, height: 960, webPreferences: { sandbox: true, contextIsolation: true } });
    try {
      await pdfWin.loadFile(srcFile);
      await pdfWin.webContents.executeJavaScript('document.fonts ? document.fonts.ready.catch(() => {}) : null').catch(() => {});
      await new Promise((r) => setTimeout(r, 80));
      const pdfBuf = await pdfWin.webContents.printToPDF({
        printBackground: true, preferCSSPageSize: !a.pageSize,
        ...(a.pageSize ? { pageSize: a.pageSize } : {}), ...(a.landscape !== undefined ? { landscape: Boolean(a.landscape) } : {}),
      });
      fs.mkdirSync(path.dirname(outLoc.abs), { recursive: true });
      fs.writeFileSync(outLoc.abs, pdfBuf);
      emitPreview({ type: 'open', path: outLoc.rel, mode: 'preview', root });
      return { ok: true, path: outLoc.rel, bytes: pdfBuf.length, isPdf: pdfBuf.slice(0, 4).toString('latin1') === '%PDF' };
    } catch (e) {
      return { error: 'PDF export failed: ' + (e && e.message ? e.message : String(e)) };
    } finally {
      try { if (!pdfWin.isDestroyed()) pdfWin.destroy(); } catch {}
      if (tmpHtml) { try { fs.unlinkSync(tmpHtml); } catch {} }
    }
  }
  const out = rust.callSync('studios.tools.call', { name, args: a, libDir: libDir(), ...(root ? { root } : {}) });
  if (out.notifyComponents) components.notify();
  if (out.preview && typeof out.preview === 'object') emitPreview({ ...out.preview, root });
  return out.result;
}

module.exports = { defs: DEFS, NAMES, isLooking, describe, call, scanWorkspacePreviews, inspectHtmlFile, onPreview(fn) { previewListeners.add(fn); return () => previewListeners.delete(fn); } };
