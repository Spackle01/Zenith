'use strict';
const { BrowserWindow, session } = require('electron');
const fs = require('node:fs'), path = require('node:path');
const { pathToFileURL } = require('node:url');
const vision = require('../vision.cjs'), rust = require('../rust-bridge.cjs');
const { clip: cut } = require('../textutil.cjs');
const LOAD_TIMEOUT = 30000, EVAL_TIMEOUT = 10000, MAX_VALUE = 20000, MAX_MSG = 400, MAX_OPEN = 3, defs = rust.callSync('tools.defs.get', { group: 'view' });
const FACTS = rust.callSync('tools.view.facts_script', {}), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Without a wait_ms from the model a page is read once it has settled instead of after a fixed 1.5 s: loaded, no
// request in flight (CDP Network), no short timer pending (a page that starts with setTimeout(init, 800)), no finite
// CSS animation or transition running (a fade-in would be captured half done), fonts and images loaded, and the DOM
// unchanged over two looks 100 ms apart; at least 300 ms after load, at most the default 1.5 s. An endless
// setTimeout loop or animation keeps it busy, so such a page waits the full default as before.
const SETTLE_MIN = 300, SETTLE_STEP = 100, TIMERS = path.join(__dirname, 'page-check-preload.cjs');
const PROBE = `(() => { const d = document, b = d.body;
  const anims = d.getAnimations ? d.getAnimations().filter((a) => a.playState === 'running' && Number.isFinite(a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming().endTime : Infinity)).length : 0;
  const busy = d.readyState !== 'complete' || anims > 0 || (d.fonts && d.fonts.status === 'loading') || [...d.images].some((i) => !i.complete) || (window.__zenithTimers || 0) > 0;
  return (busy ? 'busy:' : '') + (window.__zenithTimers === undefined ? 'blind:' : '') + d.getElementsByTagName('*').length + ':' + (b ? b.innerHTML.length : 0); })()`;
async function settle(win, wc, max, inflight, signal) {
  const began = Date.now(); let last = '', same = 0;
  while (Date.now() - began < max) {
    await sleep(SETTLE_STEP);
    if (win.isDestroyed() || (signal && signal.aborted)) return;
    let now = 'busy'; try { now = await timeout(wc.executeJavaScript(PROBE, true), 1000, 'Probing the page'); } catch (e) {}
    if (/^blind:/.test(now)) return sleep(Math.max(0, max - (Date.now() - began))); // no timer count: the full wait
    same = now === last && !/^busy/.test(now) && inflight() === 0 ? same + 1 : 0; last = now;
    if (same >= 2 && Date.now() - began >= SETTLE_MIN) return;
  }
}
const timeout = (p, ms, what) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(what + ' took longer than ' + Math.round(ms / 1000) + ' s.')), ms);
  p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});
// The whole page and every canvas in one async call: the bitmap (~5 MB as base64) crosses to the backend once,
// off the main thread, instead of once per canvas while the UI waits.
const pictureStats = (bitmap, w, h, rects) => rust.call('tools.view.picture_stats', {
  bitmapBase64: (Buffer.isBuffer(bitmap) ? bitmap : Buffer.from(bitmap)).toString('base64'), w, h, rects,
});
function createViewTools(options) {
  const o = options || {}, getRoot = typeof o.getRoot === 'function' ? o.getRoot : () => null, spillDir = typeof o.spillDir === 'function' ? o.spillDir : () => require('node:os').tmpdir();
  let open = 0, seq = 0, ses = null;
  const queue = [];
  const acquire = () => new Promise((resolve) => { if (open < MAX_OPEN) { open++; resolve(); } else queue.push(resolve); });
  const release = () => { const next = queue.shift(); if (next) next(); else open--; };
  function checkSession() {
    if (!ses) { ses = session.fromPartition('zenith-page-check'); ses.setPermissionRequestHandler((_w, _p, cb) => cb(false)); ses.setPermissionCheckHandler(() => false); }
    return ses;
  }
  function inline(html, base) {
    const r = rust.callSync('tools.view.resolve_inline', { root: getRoot() || '', htmlLen: html.length, base: typeof base === 'string' ? base : '', pid: process.pid, seq: ++seq });
    if (r.error) return r;
    return { url: pathToFileURL(r.file).href, shown: r.shown, prepare: () => fs.writeFileSync(r.file, html, 'utf8'), cleanup: () => { try { fs.unlinkSync(r.file); } catch (e) {} } };
  }
  function target(raw) {
    const r = rust.callSync('tools.view.resolve_target', { root: getRoot() || '', raw: String(raw || '') });
    if (r.error) return r; return r.kind === 'url' ? { url: r.url, shown: r.shown } : { url: pathToFileURL(r.abs).href + r.suffix, shown: r.shown };
  }
  async function pageCheck(a, signal, agent) {
    const t = typeof a.html === 'string' && a.html.trim() ? inline(a.html, a.base) : target(a.path);
    if (t.error) return t;
    const { width, height, wait } = rust.callSync('tools.view.clamp_viewport', a), fixedWait = a.wait_ms !== undefined && a.wait_ms !== null;
    await acquire();
    let win = null, wc = null, cdp = false, prepared = false;
    const errors = [], warnings = [], logs = [];
    const add = (list, txt, max) => { if (list.length < max) list.push(cut(txt, MAX_MSG)); else if (list.length === max) list.push('… more not shown'); };
    const onAbort = () => { try { if (win && !win.isDestroyed()) win.destroy(); } catch (e) {} };
    try {
      if (signal && signal.aborted) return { error: 'Stopped.' };
      if (t.prepare) { try { t.prepare(); prepared = true; } catch (e) { return { error: 'The page could not be prepared: ' + e.message }; } }
      win = new BrowserWindow({ show: false, width, height, useContentSize: true, frame: false, skipTaskbar: true, focusable: false, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false, session: checkSession(), ...(fixedWait ? {} : { preload: TIMERS }) } });
      if (signal) signal.addEventListener('abort', onAbort, { once: true }); wc = win.webContents; wc.setAudioMuted(true); wc.setFrameRate(30); wc.setWindowOpenHandler(() => ({ action: 'deny' }));
      const listOf = (level) => (level === 'error' ? errors : level === 'warning' ? warnings : logs), roomOf = (level) => (level === 'error' ? 20 : level === 'warning' ? 8 : 12);
      const note = (level, text) => {
        if (!text || /Electron Security Warning/.test(text)) return;
        const list = listOf(level);
        if (!list.includes(cut(text, MAX_MSG))) add(list, text, roomOf(level));
      };
      // Only these events are reported, and only while their list has room: a page that logs in a loop sent every
      // line to the backend synchronously, and 20,000 lines held the app's main thread for seconds.
      const full = (level) => listOf(level).length > roomOf(level);
      const cdpLevel = (method, p) => {
        if (method === 'Runtime.exceptionThrown') return 'error';
        const t = method === 'Runtime.consoleAPICalled' ? p.type : method === 'Log.entryAdded' ? p.entry && p.entry.level : null;
        if (t === undefined || t === null) return '';
        return t === 'error' || t === 'assert' ? 'error' : t === 'warning' ? 'warning' : 'log';
      };
      const requests = new Set();
      try {
        wc.debugger.attach('1.3');
        wc.debugger.on('message', (_e, method, p) => {
          if (method === 'Network.requestWillBeSent') { if (p && p.requestId) requests.add(p.requestId); return; }
          if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') { if (p) requests.delete(p.requestId); return; }
          const level = cdpLevel(method, p || {});
          if (!level || full(level)) return;
          const ev = rust.callSync('tools.view.parse_cdp_event', { method, params: p || {} }); if (ev) note(ev.level, ev.text);
        });
        Promise.all([wc.debugger.sendCommand('Runtime.enable'), wc.debugger.sendCommand('Log.enable')]).catch(() => { cdp = false; try { if (!win.isDestroyed()) wc.debugger.detach(); } catch (e2) {} });
        cdp = true;
        // requests in flight, for settling; sent without waiting like the two above (CDP answers once the page's renderer
        // exists), and without them the full default wait
        if (!fixedWait) wc.debugger.sendCommand('Network.enable').catch(() => { requests.add('unknown'); });
      } catch (e) { cdp = false; try { wc.debugger.detach(); } catch (e2) {} }
      wc.on('console-message', (ev) => {
        if (cdp || !ev || typeof ev.message !== 'string') return;
        if (full(ev.level === 'error' || ev.level === 3 ? 'error' : ev.level === 'warning' || ev.level === 2 ? 'warning' : 'log')) return;
        const c = rust.callSync('tools.view.format_console', { level: ev.level, message: ev.message, sourceId: String(ev.sourceId || ''), line: Number(ev.lineNumber) || 0 });
        note(c.level, c.text);
      }); wc.on('did-fail-load', (_e, code, desc, url, isMain) => { if (code !== -3) add(errors, (isMain ? 'Page failed to load: ' : 'Frame failed to load: ') + desc + ' (' + url + ')', 20); });
      wc.on('render-process-gone', (_e, d) => add(errors, 'The page crashed (' + ((d && d.reason) || 'unknown') + ').', 20));
      wc.on('will-navigate', (e, url) => { if (!/^(file:|https?:\/\/(localhost|127\.0\.0\.1|\[::1\]))/i.test(url)) e.preventDefault(); });
      let loaded = true;
      try { await timeout(wc.loadURL(t.url), LOAD_TIMEOUT, 'Loading the page'); } catch (e) { loaded = false; add(errors, 'Could not load the page: ' + ((e && e.message) || e), 20); }
      if (signal && signal.aborted) return { error: 'Stopped.' };
      const out = { page: t.shown, loaded };
      if (loaded) {
        if (fixedWait || !cdp || requests.has('unknown')) await sleep(wait); else await settle(win, wc, wait, () => requests.size, signal);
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
            const k = size.width / width, cv = facts && facts.canvases.length ? facts.canvases : [];
            const st = await pictureStats(img.toBitmap(), size.width, size.height, cv.map((c) => ({ x: c.x * k, y: c.y * k, w: c.w * k, h: c.h * k }))), whole = st && st.whole;
            if (whole) out.picture = { ...whole, blank: whole.colors <= 1 };
            if (cv.length) out.canvases = cv.map((c, n) => { const s = st && st.rects && st.rects[n]; return { at: [c.x, c.y], size: [c.w, c.h], pixels: c.pixels, drawn: s ? s.colors > 1 : false, colors: s ? s.colors : 0 }; });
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
      if (prepared) t.cleanup(); release();
    }
  }
  async function pageAudit(a, signal) {
    const prep = rust.callSync('tools.view.prep_audit', a || {});
    if (prep.error) return prep;
    const probe = target(prep.base);
    if (probe.error) return probe;
    const results = await Promise.all(prep.views.map(async (v) => {
      const raw = await pageCheck({ path: prep.base + v, expression: prep.expression, wait_ms: a && a.wait_ms !== undefined ? prep.waitMs : undefined, width: prep.width, height: prep.height }, signal);
      let j = null; try { j = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) {}
      return { view: v || '(page)', j: j || { error: 'no result' } };
    })); if (signal && signal.aborted) return { error: 'Stopped.' };
    return rust.callSync('tools.view.format_audit_report', { shown: probe.shown, views: results, width: prep.width, height: prep.height, fitsWindow: prep.fitsWindow });
  }
  return {
    defs,
    call: async (agent, name, args, signal) => {
      const a = args && typeof args === 'object' ? args : {};
      if (name === 'page_check') return pageCheck(a, signal, agent); if (name === 'page_audit') return pageAudit(a, signal); return { error: 'Unknown tool: ' + name };
    },
  };
}
module.exports = { createViewTools };
