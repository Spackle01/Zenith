'use strict';

// page_check: open a page of the workspace the way the user will, in a real (hidden) browser window, and
// report what happens. One call answers "does it start?" (load and console errors, uncaught exceptions,
// was anything drawn) and "is it where it should be?" (a JavaScript expression evaluated in the page
// returns positions, sizes, counts). It replaces the test pages and screenshot scripts agents otherwise
// write for themselves. A small page can also be handed over as text (html) to try one part on its own;
// nothing of it stays in the workspace.
// The page runs sandboxed: no preload, no Node, its own in-memory session, no permissions, no pop-ups.

const { BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const vision = require('../vision.cjs');

const WAIT_DEFAULT = 1500, WAIT_MAX = 15000;
const LOAD_TIMEOUT = 20000, EVAL_TIMEOUT = 10000;
const MAX_VALUE = 20000, MAX_MSG = 400, MAX_HTML = 200000;
const MAX_OPEN = 3;

const defs = [{
  name: 'page_check',
  description:
    'Open a web page in a real browser window (hidden) exactly as the user will, let it run, and get the facts: load errors, console errors and warnings, uncaught exceptions, whether anything was drawn, ' +
    'and the value of a JavaScript expression evaluated in the page. Use it to check that a page, game or 3D scene really starts, and to measure where things are (positions, sizes, counts) instead of assuming. ' +
    'Give path for a page that exists, or html to try a few lines on their own (for example one module of yours with a stub around it) without writing a test file.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'The HTML file, relative to the workspace (a "?query" may follow), or an http://localhost URL of a server you started.' },
      html: { type: 'string', description: 'Instead of path: the HTML of a small page to open. It is treated as lying in the workspace root (or in base), so relative script and file links work, and it is removed again afterwards.' },
      base: { type: 'string', description: 'With html: the folder, relative to the workspace, the page is treated as lying in. Default: the workspace root.' },
      expression: { type: 'string', description: 'JavaScript evaluated in the page after the wait; its JSON value comes back. An expression, or statements that end with return. Example: "({ parts: scene.children.map(o => [o.name, o.position.toArray()]) })".' },
      wait_ms: { type: 'integer', description: 'How long the page runs before it is read. Default 1500, max 15000.', minimum: 0, maximum: WAIT_MAX },
      width: { type: 'integer', description: 'Viewport width, default 1280.', minimum: 200, maximum: 2560 },
      height: { type: 'integer', description: 'Viewport height, default 800.', minimum: 200, maximum: 1600 },
      screenshot: { type: 'boolean', description: 'Also take a picture of the page: it is saved as a PNG (its path is returned) and shown to you right after this call, or described to you if your model cannot see pictures. Use it to look at how the page really looks.' },
    },
    required: [],
    additionalProperties: false,
  },
}, {
  name: 'page_audit',
  description:
    'Measure every view of a page in one call and get the list of visual defects: text outside the window or cut off, overlapping texts, low contrast, very small text, pictures that fail to load or are stretched, sideways scrolling, empty views, and console errors. ' +
    'For a slide deck give slides: 10 and all ten slides (#1 … #10) are opened and measured side by side. Use it once to check a result, and once more after fixes, instead of many single page_check calls.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'The HTML file, relative to the workspace, or an http://localhost URL.' },
      slides: { type: 'integer', description: 'For a deck whose slides are addressed as #1, #2, …: how many slides to measure.', minimum: 1, maximum: 40 },
      views: { type: 'array', items: { type: 'string' }, description: 'Instead of slides: what to add to the path for each view, e.g. ["#home", "#about", "?screen=settings"].' },
      fits_window: { type: 'boolean', description: 'Whether each view must fit the window without scrolling (slides, games, apps). Default true; give false for a page that scrolls.' },
      width: { type: 'integer', description: 'Window width, default 1440.', minimum: 200, maximum: 2560 },
      height: { type: 'integer', description: 'Window height, default 810.', minimum: 200, maximum: 1600 },
      wait_ms: { type: 'integer', description: 'How long each view runs before it is measured (let entrance animations finish). Default 1500.', minimum: 0, maximum: 8000 },
    },
    required: ['path'],
    additionalProperties: false,
  },
}];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt; };
const cut = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; };
const within = (root, abs) => {
  const fold = process.platform === 'win32';
  const r = fold ? path.resolve(root).toLowerCase() : path.resolve(root);
  const a = fold ? path.resolve(abs).toLowerCase() : path.resolve(abs);
  return a === r || a.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
};
const timeout = (p, ms, what) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(what + ' took longer than ' + Math.round(ms / 1000) + ' s.')), ms);
  p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

// How much is in a region of the captured picture: the number of distinct colours (coarse) and the share
// of the most common one. One flat colour means nothing was drawn there.
function pictureStats(bitmap, w, h, rect) {
  const x0 = Math.max(0, Math.floor(rect ? rect.x : 0)), y0 = Math.max(0, Math.floor(rect ? rect.y : 0));
  const x1 = Math.min(w, Math.ceil(rect ? rect.x + rect.w : w)), y1 = Math.min(h, Math.ceil(rect ? rect.y + rect.h : h));
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 40000)));
  const seen = new Map();
  let n = 0;
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const i = (y * w + x) * 4;
      const key = ((bitmap[i] >> 4) << 8) | ((bitmap[i + 1] >> 4) << 4) | (bitmap[i + 2] >> 4);
      seen.set(key, (seen.get(key) || 0) + 1);
      n++;
    }
  }
  let top = 0;
  for (const c of seen.values()) if (c > top) top = c;
  return { colors: seen.size, flat: n ? Math.round((top / n) * 100) / 100 : 1 };
}

const FACTS = '(() => { const r = (e) => { const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };' +
  ' return { title: document.title, text: (document.body ? document.body.innerText || "" : "").trim().length, elements: document.querySelectorAll("*").length,' +
  ' modules: location.protocol === "file:" && document.querySelectorAll("script[type=module]").length > 0,' +
  ' canvases: [...document.querySelectorAll("canvas")].slice(0, 6).map((c) => ({ ...r(c), pixels: c.width + "x" + c.height })) }; })()';

function createViewTools(options) {
  const o = options || {};
  const getRoot = typeof o.getRoot === 'function' ? o.getRoot : () => null;
  const spillDir = typeof o.spillDir === 'function' ? o.spillDir : () => require('node:os').tmpdir();
  let open = 0, seq = 0;
  const queue = [];
  const acquire = () => new Promise((resolve) => { if (open < MAX_OPEN) { open++; resolve(); } else queue.push(resolve); });
  const release = () => { const next = queue.shift(); if (next) next(); else open--; };

  let ses = null;
  function checkSession() {
    if (ses) return ses;
    ses = session.fromPartition('zenith-page-check');          // in memory, apart from the app's own session
    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    ses.setPermissionCheckHandler(() => false);
    return ses;
  }

  // A page given as text is written next to the files it links to, opened, and removed again.
  function inline(html, base) {
    const root = getRoot();
    if (!root) return { error: 'No workspace folder is open.' };
    const dir = path.resolve(root, typeof base === 'string' && base.trim() ? base.trim() : '.');
    if (!within(root, dir)) return { error: 'base is outside the workspace.' };
    let st = null; try { st = fs.statSync(dir); } catch (e) {}
    if (!st || !st.isDirectory()) return { error: 'No such folder: ' + base };
    if (html.length > MAX_HTML) return { error: 'html is too long (over ' + MAX_HTML + ' characters); write the page to a file and give its path.' };
    const file = path.join(dir, '.zenith-check-' + process.pid + '-' + (++seq) + '.html');
    try { fs.writeFileSync(file, html, 'utf8'); } catch (e) { return { error: 'The page could not be prepared: ' + e.message }; }
    return { url: pathToFileURL(file).href, shown: '(html)', cleanup: () => { try { fs.unlinkSync(file); } catch (e) {} } };
  }

  function target(raw) {
    const s = String(raw || '').trim();
    if (!s) return { error: 'Give path (a page that exists) or html (a page as text).' };
    if (/^https?:\/\//i.test(s)) {
      let u; try { u = new URL(s); } catch (e) { return { error: 'Not a valid URL.' }; }
      if (!/^(localhost|127\.0\.0\.1|\[::1\])$/i.test(u.hostname)) return { error: 'Only pages of the workspace and http://localhost can be checked.' };
      return { url: u.href, shown: u.href };
    }
    const root = getRoot();
    if (!root) return { error: 'No workspace folder is open.' };
    const m = /^([^?#]*)([?#].*)?$/.exec(s);
    const abs = path.resolve(root, m[1]);
    if (!within(root, abs)) return { error: 'The page is outside the workspace.' };
    let st = null; try { st = fs.statSync(abs); } catch (e) {}
    if (!st || !st.isFile()) return { error: 'No such file: ' + m[1] };
    return { url: pathToFileURL(abs).href + (m[2] || ''), shown: path.relative(root, abs).split(path.sep).join('/') + (m[2] || '') };
  }

  async function pageCheck(a, signal, agent) {
    const t = typeof a.html === 'string' && a.html.trim() ? inline(a.html, a.base) : target(a.path);
    if (t.error) return t;
    const width = clamp(a.width, 200, 2560, 1280), height = clamp(a.height, 200, 1600, 800);
    const wait = clamp(a.wait_ms, 0, WAIT_MAX, WAIT_DEFAULT);
    await acquire();
    let win = null;
    const errors = [], warnings = [], logs = [];
    const add = (list, text, max) => { if (list.length < max) list.push(cut(text, MAX_MSG)); else if (list.length === max) list.push('… more not shown'); };
    const onAbort = () => { try { if (win && !win.isDestroyed()) win.destroy(); } catch (e) {} };
    try {
      if (signal && signal.aborted) return { error: 'Stopped.' };
      win = new BrowserWindow({
        show: false, width, height, useContentSize: true, frame: false, skipTaskbar: true, focusable: false,
        webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false, session: checkSession() },
      });
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      const wc = win.webContents;
      wc.setAudioMuted(true);
      wc.setFrameRate(30);
      wc.setWindowOpenHandler(() => ({ action: 'deny' }));
      // Everything the browser's own console would show comes through the DevTools protocol: console calls,
      // uncaught exceptions with their place, and the browser's own entries (a script file that is missing,
      // a module import blocked on file://, a refused request). The plain console event is the fallback.
      const file = (u) => (u ? String(u).split(/[\\/]/).pop().split('?')[0] : '');
      const at = (u, line) => (file(u) ? ' (' + file(u) + (line ? ':' + line : '') + ')' : '');
      const note = (level, text) => {
        if (!text || /Electron Security Warning/.test(text)) return;
        const list = level === 'error' ? errors : level === 'warning' ? warnings : logs;
        if (list.includes(cut(text, MAX_MSG))) return;
        add(list, text, level === 'error' ? 20 : level === 'warning' ? 8 : 12);
      };
      let cdp = false;
      try {
        await timeout(wc.loadURL('about:blank'), 5000, 'Opening the window');   // the protocol needs a live page to attach to
        wc.debugger.attach('1.3');
        wc.debugger.on('message', (_e, method, p) => {
          if (method === 'Runtime.consoleAPICalled') {
            const text = (p.args || []).map((x) => (x.value !== undefined ? (typeof x.value === 'string' ? x.value : JSON.stringify(x.value)) : x.description || x.type)).join(' ');
            const top = p.stackTrace && p.stackTrace.callFrames && p.stackTrace.callFrames[0];
            note(p.type === 'error' || p.type === 'assert' ? 'error' : p.type === 'warning' ? 'warning' : 'log', text + (top ? at(top.url, top.lineNumber + 1) : ''));
          } else if (method === 'Runtime.exceptionThrown') {
            const d = p.exceptionDetails || {};
            const what = (d.exception && d.exception.description ? String(d.exception.description).split('\n')[0] : '') || d.text || 'Uncaught exception';
            note('error', (/^Uncaught/.test(what) ? what : 'Uncaught ' + what) + at(d.url, d.lineNumber + 1));
          } else if (method === 'Log.entryAdded') {
            const en = p.entry || {};
            note(en.level === 'error' ? 'error' : en.level === 'warning' ? 'warning' : 'log', String(en.text || '') + (en.url && !String(en.text || '').includes(file(en.url)) ? at(en.url, en.lineNumber) : ''));
          }
        });
        await timeout(Promise.all([wc.debugger.sendCommand('Runtime.enable'), wc.debugger.sendCommand('Log.enable')]), 5000, 'Attaching');
        cdp = true;
      } catch (e) {
        cdp = false;
        try { wc.debugger.detach(); } catch (e2) {}
      }
      if (!cdp) {
        wc.on('console-message', (ev) => {
          if (!ev || typeof ev.message !== 'string') return;
          const lv = typeof ev.level === 'string' ? ev.level : ['debug', 'info', 'warning', 'error'][ev.level] || 'info';
          note(lv === 'error' ? 'error' : lv === 'warning' ? 'warning' : 'log', ev.message + at(ev.sourceId, ev.lineNumber));
        });
      }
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
        let facts = null;
        try { facts = await timeout(wc.executeJavaScript(FACTS, true), EVAL_TIMEOUT, 'Reading the page'); } catch (e) {}
        if (facts) { out.title = cut(facts.title, 120); out.text_chars = facts.text; out.elements = facts.elements; }
        // This window is more lenient than the user's browser: opened from disk there, module scripts are blocked.
        if (facts && facts.modules) add(warnings, 'This page loads ES modules (script type="module"). Opened from disk (file://) in a normal browser they are blocked, so it will not start for the user: use classic scripts, or serve the folder over http and check that URL.', 8);
        if (typeof a.expression === 'string' && a.expression.trim()) {
          const code = a.expression.trim();
          // The page's code is passed in as an argument, so it sees the page's globals and none of the names used here.
          const wrap = (body) => '(async (f) => { try { const v = await f(); let s; try { s = JSON.stringify(v === undefined ? null : v); } catch (e) { s = JSON.stringify(String(v)); } return { ok: true, v: s }; }' +
            ' catch (e) { return { ok: false, e: String((e && e.stack) || e) }; } })(async () => { ' + body + ' })';
          // An expression, or statements with a return. The wrong form is a syntax error, which the page's
          // console would report as its own; those entries are taken back out.
          const forms = /\breturn\b/.test(code) ? [code, 'return (' + code + '\n);'] : ['return (' + code + '\n);', code];
          const mark = errors.length;
          let r = null;
          for (const body of forms) {
            try { r = await timeout(wc.executeJavaScript(wrap(body), true), EVAL_TIMEOUT, 'The expression'); break; }
            catch (e) { r = { ok: false, e: String((e && e.message) || e) }; errors.length = mark; }
          }
          if (r && r.ok) { try { out.value = JSON.parse(cut(r.v, MAX_VALUE)); } catch (e) { out.value = cut(r.v, MAX_VALUE); } }
          else out.expression_error = cut(r ? r.e : 'no result', 1500);
        }
        try {
          const img = await timeout(wc.capturePage(), EVAL_TIMEOUT, 'Capturing the page');
          const size = img.getSize();
          if (size.width > 1 && size.height > 1) {
            const bmp = img.toBitmap();
            const k = size.width / width;
            const whole = pictureStats(bmp, size.width, size.height, null);
            if (whole) out.picture = { ...whole, blank: whole.colors <= 1 };
            if (facts && facts.canvases.length) {
              out.canvases = facts.canvases.map((c) => {
                const s = pictureStats(bmp, size.width, size.height, { x: c.x * k, y: c.y * k, w: c.w * k, h: c.h * k });
                return { at: [c.x, c.y], size: [c.w, c.h], pixels: c.pixels, drawn: s ? s.colors > 1 : false, colors: s ? s.colors : 0 };
              });
            }
            if (a.screenshot === true) {
              const file = path.join(spillDir(), 'page-' + Date.now() + '-' + (++seq) + '.png');
              try { fs.writeFileSync(file, img.toPNG()); out.screenshot = file; } catch (e) {}
              // The agent that asked gets to see it (or a description of it).
              if (agent) {
                try {
                  const p = await vision.prepare(img.toPNG());
                  if (p.ok) { vision.push(agent, { name: 'screenshot of ' + t.shown, mediaType: p.mediaType, data: p.data, width: p.width, height: p.height, question: 'How does this page look? Name anything cut off, overlapping, unreadable, misaligned or empty.' }); out.screenshot_shown = true; }
                } catch (e) { /* the numbers above are still true */ }
              }
            }
          }
        } catch (e) {}
      }
      out.errors = errors;
      if (warnings.length) out.warnings = warnings;
      if (logs.length) out.console = logs;
      out.verdict = !loaded ? 'did not load' : errors.length ? 'loaded with ' + errors.length + ' error(s)' : out.picture && out.picture.blank ? 'loaded, but the page is blank' : 'loaded without errors';
      return JSON.stringify(out);
    } catch (e) {
      return { error: 'The page could not be checked: ' + ((e && e.message) || e) };
    } finally {
      if (signal) signal.removeEventListener('abort', onAbort);
      try { if (win && !win.isDestroyed()) win.destroy(); } catch (e) {}
      if (t.cleanup) t.cleanup();
      release();
    }
  }

  // page_audit: every view of a result measured in one call. Each view is opened like page_check opens a
  // page (three at a time), the audit script runs in it, and the findings come back as one short list.
  let auditSrc = null;
  async function pageAudit(a, signal) {
    if (typeof a.path !== 'string' || !a.path.trim()) return { error: 'path is required.' };
    const base = a.path.trim().split('#')[0];
    let views = Array.isArray(a.views) ? a.views.map((v) => String(v == null ? '' : v).trim()).slice(0, 40) : [];
    const n = clamp(a.slides, 1, 40, 0);
    if (!views.length && n) views = Array.from({ length: n }, (_, i) => '#' + (i + 1));
    if (!views.length) views = [''];
    const probe = target(base);
    if (probe.error) return probe;
    if (auditSrc === null) auditSrc = fs.readFileSync(path.join(__dirname, 'view-audit.js'), 'utf8');
    const width = clamp(a.width, 200, 2560, 1440), height = clamp(a.height, 200, 1600, 810);
    const expression = auditSrc.split('__FITS__').join(a.fits_window === false ? 'false' : 'true');
    const wait_ms = clamp(a.wait_ms, 0, 8000, 1500);
    const results = await Promise.all(views.map(async (v) => {
      const raw = await pageCheck({ path: base + v, expression, wait_ms, width, height }, signal);
      let j = null; try { j = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) {}
      return { view: v || '(page)', j: j || { error: 'no result' } };
    }));
    if (signal && signal.aborted) return { error: 'Stopped.' };
    const lines = [];
    let bad = 0, errors = 0, words = 0;
    const seen = new Map();          // the same finding on many views is said once
    for (const r of results) {
      const j = r.j, issues = [];
      if (j.error) issues.push(j.error);
      else {
        if (!j.loaded) issues.push('did not load');
        for (const e of j.errors || []) { errors++; issues.push('console error: ' + e); }
        if (j.expression_error) issues.push('could not be measured: ' + cut(j.expression_error, 160));
        const val = j.value && typeof j.value === 'object' ? j.value : null;
        if (val) { words += val.words || 0; for (const i of val.issues || []) issues.push(i); if (val.more) issues.push('… and ' + val.more + ' more'); }
        for (const c of j.canvases || []) if (!c.drawn) issues.push('a canvas (' + c.pixels + ') has nothing drawn on it');
        if (j.picture && j.picture.blank) issues.push('the view is one flat colour: nothing is shown');
      }
      const fresh = issues.filter((i) => { const k = seen.get(i); seen.set(i, (k || 0) + 1); return !k; });
      const val = j.value && typeof j.value === 'object' ? j.value : null;
      if (issues.length) bad++;
      lines.push(r.view + '  ' + (issues.length ? issues.length + ' finding' + (issues.length > 1 ? 's' : '') : 'clean') + (val ? '  (' + val.words + ' words, ' + val.media + ' picture' + (val.media === 1 ? '' : 's') + ')' : '') +
        (fresh.length ? '\n' + fresh.map((i) => '    - ' + cut(i, 260)).join('\n') : issues.length ? '\n    - the same as on an earlier view' : ''));
    }
    return 'Audit of ' + probe.shown + ': ' + views.length + ' view' + (views.length > 1 ? 's' : '') + ' at ' + width + '×' + height + (a.fits_window === false ? '' : ', each expected to fit the window') + '.\n' +
      lines.join('\n') + '\n' +
      (bad ? bad + ' of ' + views.length + ' views have findings' : 'No findings on any view') + '; ' + errors + ' console error' + (errors === 1 ? '' : 's') + '; ' + words + ' words in all.' +
      '\nMeasured: text outside the window or cut off, overlapping texts, contrast, very small text, pictures that fail or are stretched, sideways scrolling, empty views, console errors. Not measured: whether it looks good, and whether the content is right.';
  }

  async function call(agent, name, args, signal) {
    const a = args && typeof args === 'object' ? args : {};
    if (name === 'page_check') return pageCheck(a, signal, agent);
    if (name === 'page_audit') return pageAudit(a, signal);
    return { error: 'Unknown tool: ' + name };
  }

  return { defs, call };
}

module.exports = { createViewTools };
