'use strict';

const { BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const vision = require('../vision.cjs');
const rust = require('../rust-bridge.cjs');
const { clip: cut } = require('../textutil.cjs');

const WAIT_DEFAULT = 1500, WAIT_MAX = 15000, LOAD_TIMEOUT = 30000, EVAL_TIMEOUT = 10000, MAX_VALUE = 20000, MAX_MSG = 400, MAX_HTML = 200000, MAX_OPEN = 3;
const defs = rust.callSync('tools.defs.get', { group: 'view' });
const FACTS = rust.callSync('tools.view.facts_script', {});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt; };
const within = (root, abs) => {
  const fold = process.platform === 'win32', r = fold ? path.resolve(root).toLowerCase() : path.resolve(root), a = fold ? path.resolve(abs).toLowerCase() : path.resolve(abs);
  return a === r || a.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
};
const timeout = (p, ms, what) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(what + ' took longer than ' + Math.round(ms / 1000) + ' s.')), ms);
  p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});
const pictureStats = (bitmap, w, h, rect) => rust.callSync('tools.view.picture_stats', {
  bitmapBase64: (Buffer.isBuffer(bitmap) ? bitmap : Buffer.from(bitmap)).toString('base64'), w, h, ...(rect ? { rect } : {}),
});

function createViewTools(options) {
  const o = options || {}, getRoot = typeof o.getRoot === 'function' ? o.getRoot : () => null;
  const spillDir = typeof o.spillDir === 'function' ? o.spillDir : () => require('node:os').tmpdir();
  let open = 0, seq = 0, ses = null, auditSrc = null;
  const queue = [];
  const acquire = () => new Promise((resolve) => { if (open < MAX_OPEN) { open++; resolve(); } else queue.push(resolve); });
  const release = () => { const next = queue.shift(); if (next) next(); else open--; };

  function checkSession() {
    if (!ses) { ses = session.fromPartition('zenith-page-check'); ses.setPermissionRequestHandler((_w, _p, cb) => cb(false)); ses.setPermissionCheckHandler(() => false); }
    return ses;
  }

  function inline(html, base) {
    const root = getRoot(); if (!root) return { error: 'No workspace folder is open.' };
    const dir = path.resolve(root, typeof base === 'string' && base.trim() ? base.trim() : '.');
    if (!within(root, dir)) return { error: 'base is outside the workspace.' };
    let st = null; try { st = fs.statSync(dir); } catch (e) {}
    if (!st || !st.isDirectory()) return { error: 'No such folder: ' + base };
    if (html.length > MAX_HTML) return { error: 'html is too long (over ' + MAX_HTML + ' characters); write the page to a file and give its path.' };
    const file = path.join(dir, '.zenith-check-' + process.pid + '-' + (++seq) + '.html');
    return { url: pathToFileURL(file).href, shown: '(html)', prepare: () => fs.writeFileSync(file, html, 'utf8'), cleanup: () => { try { fs.unlinkSync(file); } catch (e) {} } };
  }

  function target(raw) {
    const s = String(raw || '').trim();
    if (!s) return { error: 'Give path (a page that exists) or html (a page as text).' };
    if (/^https?:\/\//i.test(s)) {
      let u; try { u = new URL(s); } catch (e) { return { error: 'Not a valid URL.' }; }
      if (!/^(localhost|127\.0\.0\.1|\[::1\])$/i.test(u.hostname)) return { error: 'Only pages of the workspace and http://localhost can be checked.' };
      return { url: u.href, shown: u.href };
    }
    const root = getRoot(); if (!root) return { error: 'No workspace folder is open.' };
    const m = /^([^?#]*)([?#].*)?$/.exec(s), abs = path.resolve(root, m[1]);
    if (!within(root, abs)) return { error: 'The page is outside the workspace.' };
    let st = null; try { st = fs.statSync(abs); } catch (e) {}
    if (!st || !st.isFile()) return { error: 'No such file: ' + m[1] };
    return { url: pathToFileURL(abs).href + (m[2] || ''), shown: path.relative(root, abs).split(path.sep).join('/') + (m[2] || '') };
  }

  async function pageCheck(a, signal, agent) {
    const t = typeof a.html === 'string' && a.html.trim() ? inline(a.html, a.base) : target(a.path);
    if (t.error) return t;
    const width = clamp(a.width, 200, 2560, 1280), height = clamp(a.height, 200, 1600, 800), wait = clamp(a.wait_ms, 0, WAIT_MAX, WAIT_DEFAULT);
    await acquire();
    let win = null, wc = null, cdp = false, prepared = false;
    const errors = [], warnings = [], logs = [];
    const add = (list, txt, max) => { if (list.length < max) list.push(cut(txt, MAX_MSG)); else if (list.length === max) list.push('… more not shown'); };
    const onAbort = () => { try { if (win && !win.isDestroyed()) win.destroy(); } catch (e) {} };
    try {
      if (signal && signal.aborted) return { error: 'Stopped.' };
      if (t.prepare) { try { t.prepare(); prepared = true; } catch (e) { return { error: 'The page could not be prepared: ' + e.message }; } }
      win = new BrowserWindow({ show: false, width, height, useContentSize: true, frame: false, skipTaskbar: true, focusable: false, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false, session: checkSession() } });
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      wc = win.webContents; wc.setAudioMuted(true); wc.setFrameRate(30); wc.setWindowOpenHandler(() => ({ action: 'deny' }));
      const at = (u, line) => { const f = u ? String(u).split(/[\\/]/).pop().split('?')[0] : ''; return f ? ' (' + f + (line ? ':' + line : '') + ')' : ''; };
      const note = (level, text) => {
        if (!text || /Electron Security Warning/.test(text)) return;
        const list = level === 'error' ? errors : level === 'warning' ? warnings : logs;
        if (!list.includes(cut(text, MAX_MSG))) add(list, text, level === 'error' ? 20 : level === 'warning' ? 8 : 12);
      };
      try {
        wc.debugger.attach('1.3');
        wc.debugger.on('message', (_e, method, p) => { const ev = rust.callSync('tools.view.parse_cdp_event', { method, params: p || {} }); if (ev) note(ev.level, ev.text); });
        Promise.all([wc.debugger.sendCommand('Runtime.enable'), wc.debugger.sendCommand('Log.enable')]).catch(() => { cdp = false; try { if (!win.isDestroyed()) wc.debugger.detach(); } catch (e2) {} });
        cdp = true;
      } catch (e) { cdp = false; try { wc.debugger.detach(); } catch (e2) {} }
      wc.on('console-message', (ev) => {
        if (cdp || !ev || typeof ev.message !== 'string') return;
        const lv = typeof ev.level === 'string' ? ev.level : ['debug', 'info', 'warning', 'error'][ev.level] || 'info';
        note(lv === 'error' ? 'error' : lv === 'warning' ? 'warning' : 'log', ev.message + at(ev.sourceId, ev.lineNumber));
      });
      wc.on('did-fail-load', (_e, code, desc, url, isMain) => { if (code !== -3) add(errors, (isMain ? 'Page failed to load: ' : 'Frame failed to load: ') + desc + ' (' + url + ')', 20); });
      wc.on('render-process-gone', (_e, d) => add(errors, 'The page crashed (' + ((d && d.reason) || 'unknown') + ').', 20));
      wc.on('will-navigate', (e, url) => { if (!/^(file:|https?:\/\/(localhost|127\.0\.0\.1|\[::1\]))/i.test(url)) e.preventDefault(); });

      let loaded = true;
      try { await timeout(wc.loadURL(t.url), LOAD_TIMEOUT, 'Loading the page'); } catch (e) { loaded = false; add(errors, 'Could not load the page: ' + ((e && e.message) || e), 20); }
      if (signal && signal.aborted) return { error: 'Stopped.' };
      const out = { page: t.shown, loaded };
      if (loaded) {
        await sleep(wait);
        if (win.isDestroyed()) return { error: 'Stopped.' };
        let facts = null; try { facts = await timeout(wc.executeJavaScript(FACTS, true), EVAL_TIMEOUT, 'Reading the page'); } catch (e) {}
        if (facts) { out.title = cut(facts.title, 120); out.text_chars = facts.text; out.elements = facts.elements; }
        if (facts && facts.modules) add(warnings, 'This page loads ES modules (script type="module"). Opened from disk (file://) in a normal browser they are blocked, so it will not start for the user: use classic scripts, or serve the folder over http and check that URL.', 8);
        if (typeof a.expression === 'string' && a.expression.trim()) {
          const mark = errors.length; let r = null;
          for (const wrapped of rust.callSync('tools.view.eval_wrap_forms', { code: a.expression.trim() })) {
            try { r = await timeout(wc.executeJavaScript(wrapped, true), EVAL_TIMEOUT, 'The expression'); break; }
            catch (e) { r = { ok: false, e: String((e && e.message) || e) }; errors.length = mark; }
          }
          if (r && r.ok) { try { out.value = JSON.parse(cut(r.v, MAX_VALUE)); } catch (e) { out.value = cut(r.v, MAX_VALUE); } }
          else out.expression_error = cut(r ? r.e : 'no result', 1500);
        }
        try {
          const img = await timeout(wc.capturePage(), EVAL_TIMEOUT, 'Capturing the page'), size = img.getSize();
          if (size.width > 1 && size.height > 1) {
            const bmp = img.toBitmap(), k = size.width / width, whole = pictureStats(bmp, size.width, size.height, null);
            if (whole) out.picture = { ...whole, blank: whole.colors <= 1 };
            if (facts && facts.canvases.length) {
              out.canvases = facts.canvases.map((c) => { const s = pictureStats(bmp, size.width, size.height, { x: c.x * k, y: c.y * k, w: c.w * k, h: c.h * k }); return { at: [c.x, c.y], size: [c.w, c.h], pixels: c.pixels, drawn: s ? s.colors > 1 : false, colors: s ? s.colors : 0 }; });
            }
            if (a.screenshot === true) {
              const png = img.toPNG(), file = path.join(spillDir(), 'page-' + Date.now() + '-' + (++seq) + '.png');
              try { fs.writeFileSync(file, png); out.screenshot = file; } catch (e) {}
              if (agent) {
                try {
                  const p = await vision.prepare(png);
                  if (p.ok) { vision.push(agent, { name: 'screenshot of ' + t.shown, mediaType: p.mediaType, data: p.data, width: p.width, height: p.height, question: 'How does this page look? Name anything cut off, overlapping, unreadable, misaligned or empty.' }); out.screenshot_shown = true; }
                } catch (e) {}
              }
            }
          }
        } catch (e) {}
      }
      return rust.callSync('tools.view.finish_page_report', { out, errors, warnings, logs, loaded });
    } catch (e) { return { error: 'The page could not be checked: ' + ((e && e.message) || e) }; }
    finally {
      if (signal) signal.removeEventListener('abort', onAbort);
      try { if (cdp && win && !win.isDestroyed()) wc.debugger.detach(); } catch (e) {}
      try { if (win && !win.isDestroyed()) win.destroy(); } catch (e) {}
      if (prepared) t.cleanup();
      release();
    }
  }

  async function pageAudit(a, signal) {
    if (typeof a.path !== 'string' || !a.path.trim()) return { error: 'path is required.' };
    const base = a.path.trim().split('#')[0], probe = target(base);
    if (probe.error) return probe;
    let views = Array.isArray(a.views) ? a.views.map((v) => String(v == null ? '' : v).trim()).slice(0, 40) : [];
    const n = clamp(a.slides, 1, 40, 0);
    if (!views.length && n) views = Array.from({ length: n }, (_, i) => '#' + (i + 1));
    if (!views.length) views = [''];
    if (auditSrc === null) auditSrc = fs.readFileSync(path.join(__dirname, 'view-audit.js'), 'utf8');
    const width = clamp(a.width, 200, 2560, 1440), height = clamp(a.height, 200, 1600, 810);
    const expression = auditSrc.split('__FITS__').join(a.fits_window === false ? 'false' : 'true'), wait_ms = clamp(a.wait_ms, 0, 8000, 1500);
    const results = await Promise.all(views.map(async (v) => {
      const raw = await pageCheck({ path: base + v, expression, wait_ms, width, height }, signal);
      let j = null; try { j = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) {}
      return { view: v || '(page)', j: j || { error: 'no result' } };
    }));
    if (signal && signal.aborted) return { error: 'Stopped.' };
    return rust.callSync('tools.view.format_audit_report', { shown: probe.shown, views: results, width, height, fitsWindow: a.fits_window !== false });
  }

  return {
    defs,
    call: async (agent, name, args, signal) => {
      const a = args && typeof args === 'object' ? args : {};
      if (name === 'page_check') return pageCheck(a, signal, agent);
      if (name === 'page_audit') return pageAudit(a, signal);
      return { error: 'Unknown tool: ' + name };
    },
  };
}

module.exports = { createViewTools };
