'use strict';
const path = require('node:path'), fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const rust = require('./rust-bridge.cjs'), PARTITION = 'persist:zenith-browser', NEWTAB_FLAG = '__zenith_newtab__', BG = { dark: '#101010', light: '#f4f4f4' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { snapshot: SNAPSHOT_SCRIPT } = rust.callSync('tools.browser.scripts', {});
let sessionSeq = 0;
function createBrowserController(options) {
  const o = options || {}, sid = ++sessionSeq, getRoot = typeof o.getRoot === 'function' ? o.getRoot : () => null;
  const allowedPath = typeof o.allowedPath === 'function' ? o.allowedPath : () => null, spillDir = typeof o.spillDir === 'function' ? o.spillDir : () => require('node:os').tmpdir();
  const broadcast = typeof o.broadcast === 'function' ? o.broadcast : () => {}, getTheme = typeof o.getTheme === 'function' ? o.getTheme : () => 'dark';
  const newtabFile = o.newtabFile || path.join(__dirname, 'renderer', 'browser-newtab.html'), sess = (op, p = {}) => rust.callSync('tools.browser.session.' + op, { sid, ...p });
  let win = null, electronMod = null, sesReady = false, attachedView = null, attachedBounds = null, lastEmitSig = '';
  const views = new Map(), getElectron = () => (electronMod ||= require('electron'));
  const themeNow = () => {
    const t = getTheme();
    if (t === 'dark' || t === 'light') return t;
    try { return getElectron().nativeTheme.shouldUseDarkColors ? 'dark' : 'light'; } catch { return 'dark'; }
  };
  const newtabUrl = () => pathToFileURL(newtabFile).href + '?theme=' + themeNow();
  const isNewtabUrl = (u) => {
    if (!u) return false;
    try {
      const p = new URL(u);
      return p.protocol === 'file:' && path.resolve(decodeURIComponent(p.pathname.replace(/^\/([a-zA-Z]:)/, '$1'))).toLowerCase() === path.resolve(newtabFile).toLowerCase();
    } catch { return false; }
  };
  function ensureSession() {
    if (sesReady) return; sesReady = true;
    try {
      const s = getElectron().session.fromPartition(PARTITION), ua = String(s.getUserAgent() || '').replace(/\s*(?:Electron|zenith)\/\S+/gi, '').replace(/\s{2,}/g, ' ').trim();
      if (ua) s.setUserAgent(ua); s.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'clipboard-sanitized-write' || perm === 'fullscreen'));
    } catch {}
  }
  const statePayload = () => sess('state');
  const emit = (force) => { const p = statePayload(), sig = JSON.stringify(p); if (!force && sig === lastEmitSig) return; lastEmitSig = sig; broadcast('browser:changed', p); };
  function syncAttachment() {
    if (!win || win.isDestroyed() || !win.contentView) return;
    const info = sess('tab_info'), b = info && info.bounds ? info.bounds : { x: 0, y: 0, width: 0, height: 0 };
    const view = info && info.open ? views.get(info.id) : null, nextView = view && !view.webContents.isDestroyed() && b.width > 8 && b.height > 8 ? view : null;
    if (attachedView && attachedView !== nextView) {
      try { win.contentView.removeChildView(attachedView); } catch {}
      attachedView = null; attachedBounds = null;
    }
    if (nextView) {
      if (attachedView !== nextView) { try { win.contentView.addChildView(nextView); attachedView = nextView; attachedBounds = null; } catch {} }
      const rect = { x: Math.round(b.x), y: Math.round(b.y), width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)) };
      if (!attachedBounds || attachedBounds.x !== rect.x || attachedBounds.y !== rect.y || attachedBounds.width !== rect.width || attachedBounds.height !== rect.height) {
        attachedBounds = rect;
        try { nextView.setBounds(rect); } catch {}
      }
    }
  }
  function resolveInput(rawUrl, rawPath) {
    const res = rust.callSync('tools.browser.classify_input', { url: typeof rawUrl === 'string' ? rawUrl : '', path: typeof rawPath === 'string' ? rawPath : '' });
    if (res.kind === 'newtab') return { url: newtabUrl(), newtab: true }; if (res.kind === 'direct') return { url: res.url, newtab: false };
    if (res.kind === 'url') {
      if (res.isFile) {
        try {
          const fsPath = decodeURIComponent(new URL(res.url).pathname.replace(/^\/([a-zA-Z]:)/, '$1'));
          if (!allowedPath(fsPath) && path.resolve(fsPath).toLowerCase() !== path.resolve(newtabFile).toLowerCase()) return { error: 'Local file outside workspace or home folder is not allowed.' };
        } catch { return { error: 'Invalid file URL.' }; }
      }
      return { url: res.url, newtab: false };
    }
    if (res.kind === 'file_candidate') {
      const root = getRoot(), abs = path.isAbsolute(res.base) ? path.resolve(res.base) : root ? path.resolve(root, res.base) : null;
      if (abs && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        if (!allowedPath(abs)) return { error: 'That file path is outside the workspace.' }; return { url: pathToFileURL(abs).href + res.suffix, newtab: false };
      }
      if (res.explicitPath) return { error: 'File not found: ' + String(rawPath || '').trim() };
    }
    return { url: 'https://www.google.com/search?q=' + encodeURIComponent(res.query || ''), newtab: false };
  }
  function updateNavFlags(tabId) {
    const view = views.get(tabId);
    if (!view || !view.webContents || view.webContents.isDestroyed()) return;
    const wc = view.webContents;
    try {
      const u = wc.getURL(), nh = wc.navigationHistory;
      sess('update_tab', {
        tabId, ...(u ? { url: u, newtab: isNewtabUrl(u) } : {}),
        canGoBack: nh ? nh.canGoBack() : wc.canGoBack(),
        canGoForward: nh ? nh.canGoForward() : wc.canGoForward(),
      });
    } catch {}
  }
  // A page's console lines reach the tab's record in one go every 100 ms, at most the 30 it keeps: a site that warns
  // in a loop would otherwise make one synchronous backend call per line on the main thread.
  const pendingErrors = new Map();
  function queueError(tabId, text) {
    let q = pendingErrors.get(tabId);
    if (!q) { q = []; pendingErrors.set(tabId, q); setTimeout(() => flushErrors(tabId), 100); }
    q.push(text); if (q.length > 30) q.shift();
  }
  function flushErrors(tabId) {
    const q = pendingErrors.get(tabId); pendingErrors.delete(tabId);
    if (!q || !views.has(tabId)) return;
    for (const text of q) sess('update_tab', { tabId, pushError: text });
  }
  function closeView(tabId) {
    const view = views.get(tabId);
    views.delete(tabId); if (!view) return;
    if (attachedView === view) { try { if (win && !win.isDestroyed() && win.contentView) win.contentView.removeChildView(view); } catch {} attachedView = null; }
    try { if (!view.webContents.isDestroyed()) view.webContents.close({ waitForBeforeUnload: false }); } catch {}
  }
  function createTabRecord(initial, activate) {
    ensureSession();
    const { WebContentsView } = getElectron();
    const view = new WebContentsView({ webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false } });
    try { view.setBackgroundColor(BG[themeNow()]); } catch {}
    const created = sess('create_tab', { url: initial.url, newtab: Boolean(initial.newtab), activate: Boolean(activate) }), id = created.id;
    views.set(id, view); if (created.evicted) closeView(created.evicted);
    const wc = view.webContents;
    wc.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) open({ url, newTab: true, focus: true }).catch(() => {}); return { action: 'deny' }; });
    wc.on('did-start-loading', () => { sess('update_tab', { tabId: id, loading: true }); updateNavFlags(id); emit(); });
    wc.on('did-stop-loading', () => { sess('update_tab', { tabId: id, loading: false }); updateNavFlags(id); emit(); });
    for (const ev of ['did-navigate', 'did-navigate-in-page']) wc.on(ev, (_e, url) => { sess('update_tab', { tabId: id, url, newtab: isNewtabUrl(url) }); updateNavFlags(id); emit(); });
    wc.on('page-title-updated', (_e, title) => { sess('update_tab', { tabId: id, title: String(title || '') }); emit(); });
    wc.on('page-favicon-updated', (_e, favicons) => { sess('update_tab', { tabId: id, favicon: Array.isArray(favicons) && favicons[0] ? String(favicons[0]) : '' }); emit(); });
    wc.on('did-fail-load', (_e, code, desc, url, main) => { if (code !== -3 && main) { sess('update_tab', { tabId: id, loading: false, pushError: 'Load failed (' + code + '): ' + desc + (url ? ' at ' + url : '') }); emit(); } });
    wc.on('console-message', (ev) => {
      // Electron gives the level as a word ("warning", "error"); older versions gave 2 and 3.
      const l = ev && typeof ev === 'object' ? ev.level : null, msg = ev && typeof ev === 'object' ? ev.message : '';
      const lvl = l === 'error' || l === 3 ? 3 : l === 'warning' || l === 2 ? 2 : 0;
      if (lvl >= 2 && msg) queueError(id, (lvl >= 3 ? 'console.error: ' : 'console.warn: ') + msg);
    });
    wc.on('render-process-gone', (_e, d) => { sess('update_tab', { tabId: id, loading: false, pushError: 'Renderer stopped (' + ((d && d.reason) || 'unknown') + ')' }); emit(); }); return id;
  }
  function destroyTab(tabId) {
    const res = sess('destroy_tab', { tabId });
    if (!res.ok) return res; closeView(tabId); if (!res.remaining) attachedBounds = null; syncAttachment(); emit(); return { ok: true, open: res.open, remaining: res.remaining };
  }
  function waitLoad(wc, ms = 12000) {
    return new Promise((resolve) => {
      if (!wc || wc.isDestroyed() || !wc.isLoadingMainFrame()) return setTimeout(resolve, 40);
      let done = false;
      const finish = () => { if (done) return; done = true; clearTimeout(timer); wc.removeListener('did-stop-loading', finish); wc.removeListener('did-fail-load', finish); setTimeout(resolve, 50); };
      const timer = setTimeout(finish, ms);
      wc.on('did-stop-loading', finish); wc.on('did-fail-load', finish);
    });
  }
  async function settleAfterAction(wc, urlBefore) { await sleep(45); if (wc.isDestroyed()) return; if (wc.isLoadingMainFrame() || wc.getURL() !== urlBefore) await waitLoad(wc, 6000); else await sleep(30); }
  async function loadInto(tabId, resolved) {
    const view = views.get(tabId);
    if (!view) return; sess('update_tab', { tabId, clearErrors: true, newtab: Boolean(resolved.newtab), url: resolved.url, loading: true }); emit();
    try { await view.webContents.loadURL(resolved.url); }
    catch (e) { if (!e || e.code !== 'ERR_ABORTED') sess('update_tab', { tabId, pushError: e && e.message ? e.message : 'Failed to load URL.' }); }
    await waitLoad(view.webContents, 8000); updateNavFlags(tabId); sess('update_tab', { tabId, loading: false }); emit();
  }
  async function open(opts = {}) {
    if (!win || win.isDestroyed()) return { error: 'Main window is not available.' };
    const resolved = resolveInput(opts.url, opts.path);
    if (resolved.error) return { error: resolved.error };
    const wantNew = opts.newTab === true || !views.size;
    let info = wantNew ? null : sess('tab_info', { tabId: opts.tab || null });
    let tabId = info ? info.id : null;
    if (!tabId) tabId = createTabRecord(resolved, true); else if (opts.tab) sess('set_active', { tabId });
    sess('set_open', { open: true }); syncAttachment(); if (wantNew || opts.url != null || opts.path != null) await loadInto(tabId, resolved); info = sess('tab_info', { tabId });
    return { ok: true, open: info.open, tabId, url: info.url || 'zenith://newtab', title: info.cleanTitle, errors: info.recentErrors };
  }
  const show = () => {
    if (!win || win.isDestroyed()) return { ok: false }; if (!views.size) return open({ url: NEWTAB_FLAG, newTab: true });
    sess('set_open', { open: true }); syncAttachment(); emit(); return { ok: true, state: statePayload() };
  };
  const hide = () => { sess('set_open', { open: false }); attachedBounds = null; syncAttachment(); emit(); return { ok: true, state: statePayload() }; };
  const closeAll = () => {
    const r = sess('close_all');
    for (const id of r.removedIds || []) closeView(id); attachedBounds = null; syncAttachment(); emit(); return { ok: true, open: false, remaining: 0 };
  };
  const navDir = (tabId, dir) => {
    const info = sess('tab_info', { tabId: tabId || null }), view = info && views.get(info.id);
    if (!view || view.webContents.isDestroyed()) return { error: 'No active tab.' };
    const wc = view.webContents, nh = wc.navigationHistory;
    const summary = () => { const cur = sess('tab_info', { tabId: info.id }); return { ok: true, url: cur.url, title: cur.title }; };
    if (dir === 'reload') { wc.reload(); return waitLoad(wc, 8000).then(() => { updateNavFlags(info.id); emit(); return summary(); }); }
    const back = dir === 'back';
    if (nh ? (back ? nh.canGoBack() : nh.canGoForward()) : (back ? wc.canGoBack() : wc.canGoForward())) {
      if (nh) { if (back) nh.goBack(); else nh.goForward(); } else { if (back) wc.goBack(); else wc.goForward(); }
      return waitLoad(wc, 6000).then(() => { updateNavFlags(info.id); emit(); return summary(); });
    }
    return { ok: false, message: back ? 'Already at earliest page.' : 'Already at latest page.' };
  };
  async function withAiTab(tabId, fn, emptyErr = 'No browser tab is open.') {
    if (sess('ai_delta', { delta: 1 }).aiDepth === 1) emit();
    try {
      const info = sess('tab_info', { tabId: tabId || null }), view = info && views.get(info.id);
      if (!info || !view || view.webContents.isDestroyed()) return { error: emptyErr };
      if (tabId && info.activeId !== info.id) { sess('set_active', { tabId: info.id }); syncAttachment(); emit(); }
      return await fn(info.id, view.webContents);
    } finally { if (sess('ai_delta', { delta: -1 }).aiDepth === 0) emit(); }
  }
  async function quickElements(wc) {
    try {
      const data = await wc.executeJavaScript(SNAPSHOT_SCRIPT, true);
      return { scroll: data.scroll, interactiveCount: data.elements.length, elements: rust.callSync('tools.browser.quick_elements_lines', { elements: data.elements }) };
    } catch { return null; }
  }
  const locateAndScroll = (wc, opts) => wc.executeJavaScript(rust.callSync('tools.browser.locate_scroll_script', { index: opts.index != null ? Number(opts.index) : null, selector: opts.selector ? String(opts.selector) : null }), true);
  const sendClick = (wc, x, y, button = 'left', clickCount = 1) => {
    wc.focus(); wc.sendInputEvent({ type: 'mouseMove', x, y }); wc.sendInputEvent({ type: 'mouseDown', x, y, button, clickCount }); wc.sendInputEvent({ type: 'mouseUp', x, y, button, clickCount });
  };
  const snapshot = (opts = {}) => withAiTab(opts.tab, async (tabId, wc) => {
    if (opts.wait_for) {
      const deadline = Date.now() + Math.min(10000, Math.max(200, Number(opts.timeout_ms) || 5000));
      const waitScript = rust.callSync('tools.browser.wait_for_script', { needle: String(opts.wait_for).trim() });
      while (Date.now() < deadline && !wc.isDestroyed() && !(await wc.executeJavaScript(waitScript, true).catch(() => false))) await sleep(80);
    }
    const data = await wc.executeJavaScript(SNAPSHOT_SCRIPT, true);
    return sess('snapshot_payload', { tabId, data, offset: Math.max(0, Number(opts.offset) || 0), maxChars: Number(opts.max_chars) || 6000 });
  }, 'No browser tab is open. Call browser_open first.');
  const click = (opts = {}) => withAiTab(opts.tab, async (tabId, wc) => {
    let cx, cy, targetDesc = '';
    if (opts.index != null || opts.selector) {
      const loc = await locateAndScroll(wc, opts);
      if (loc.error) return { error: loc.error }; cx = loc.x; cy = loc.y; targetDesc = (opts.index != null ? '[' + opts.index + '] ' : '') + (loc.label || loc.tag);
    } else if (Number.isFinite(Number(opts.x)) && Number.isFinite(Number(opts.y))) {
      cx = Math.max(1, Math.round(Number(opts.x))); cy = Math.max(1, Math.round(Number(opts.y))); targetDesc = '(' + cx + ', ' + cy + ')';
    } else return { error: 'Provide index, selector, or (x, y) coordinates.' };
    const button = opts.button === 'right' ? 'right' : opts.button === 'middle' ? 'middle' : 'left', urlBefore = wc.getURL();
    sendClick(wc, cx, cy, button, 1);
    if (opts.double) { await sleep(30); sendClick(wc, cx, cy, button, 2); }
    await settleAfterAction(wc, urlBefore); updateNavFlags(tabId); emit();
    const post = opts.snapshot !== false ? await quickElements(wc) : null, info = sess('tab_info', { tabId });
    return { ok: true, clicked: targetDesc, url: info.url || info.rawUrl, title: info.title, ...(post ? { elements: post.elements, scroll: post.scroll } : {}), errors: info.recentErrors };
  });
  const typeText = (opts = {}) => withAiTab(opts.tab, async (tabId, wc) => {
    if (opts.index != null || opts.selector) { const loc = await locateAndScroll(wc, opts); if (loc.error) return { error: loc.error }; sendClick(wc, loc.x, loc.y); await sleep(35); }
    const text = String(opts.text == null ? '' : opts.text);
    const focused = await wc.executeJavaScript(rust.callSync('tools.browser.clear_input_script', { index: opts.index != null ? Number(opts.index) : null, selector: opts.selector ? String(opts.selector) : null, clear: opts.clear !== false }), true);
    if (focused && focused.error) return { error: focused.error };
    if (text) { await wc.insertText(text); await sleep(25); }
    let post = null;
    if (opts.submit) {
      const urlBefore = wc.getURL();
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' }); wc.sendInputEvent({ type: 'char', keyCode: '\r' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
      await settleAfterAction(wc, urlBefore); updateNavFlags(tabId); emit(); post = await quickElements(wc);
    }
    const info = sess('tab_info', { tabId });
    return { ok: true, typed: text.length, submitted: Boolean(opts.submit), url: info.url || info.rawUrl, title: info.title, ...(post ? { elements: post.elements, scroll: post.scroll } : {}) };
  });
  const pressKey = (opts = {}) => withAiTab(opts.tab, async (tabId, wc) => {
    const raw = String(opts.key || '').trim();
    if (!raw) return { error: 'Key name is required.' };
    const { keyCode, modifiers: mods } = rust.callSync('tools.browser.parse_key_combo', { key: raw, modifiers: Array.isArray(opts.modifiers) ? opts.modifiers : [] });
    wc.focus(); const urlBefore = wc.getURL(); wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers: mods });
    if (keyCode === 'Return') wc.sendInputEvent({ type: 'char', keyCode: '\r', modifiers: mods }); else if (keyCode.length === 1 && !mods.length) wc.sendInputEvent({ type: 'char', keyCode });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers: mods }); await settleAfterAction(wc, urlBefore); updateNavFlags(tabId); emit();
    const info = sess('tab_info', { tabId });
    return { ok: true, key: raw, url: info.url || info.rawUrl, title: info.title };
  });
  const scrollPage = (opts = {}) => withAiTab(opts.tab, async (_t, wc) => {
    const res = await wc.executeJavaScript(rust.callSync('tools.browser.scroll_script', { index: opts.index != null ? Number(opts.index) : null, direction: String(opts.direction || 'down'), amount: Number(opts.amount) || 520 }), true);
    if (res && res.ok && opts.snapshot !== false) { const post = await quickElements(wc); if (post) res.elements = post.elements; }
    return res;
  });
  const selectOption = (opts = {}) => withAiTab(opts.tab, (_t, wc) => wc.executeJavaScript(rust.callSync('tools.browser.select_option_script', {
    index: opts.index != null ? Number(opts.index) : null, selector: opts.selector ? String(opts.selector) : null,
    value: opts.value != null ? String(opts.value) : null, label: opts.label != null ? String(opts.label) : null,
  }), true));
  const evaluate = (opts = {}) => withAiTab(opts.tab, async (tabId, wc) => {
    const expr = String(opts.expression || '').trim();
    if (!expr) return { error: 'expression is required.' };
    try {
      const value = await Promise.race([wc.executeJavaScript(rust.callSync('tools.browser.eval_wrap_script', { expression: expr }), true), sleep(10000).then(() => { throw new Error('Script evaluation timed out after 10 s.'); })]);
      return { ok: true, result: value, errors: sess('tab_info', { tabId }).recentErrors };
    } catch (e) { return { error: (e && e.message) || 'Evaluation failed.', errors: sess('tab_info', { tabId }).recentErrors }; }
  });
  const screenshot = (opts = {}) => withAiTab(opts.tab, async (tabId, wc) => {
    const { nativeImage } = getElectron();
    let pngBuf = null, width = 0, height = 0;
    if (!opts.full_page) { try { const img = await wc.capturePage(), sz = img.getSize(); if (sz.width > 0 && sz.height > 0) { pngBuf = img.toPNG(); width = sz.width; height = sz.height; } } catch {} }
    if (!pngBuf) {
      const wasAttached = wc.debugger.isAttached();
      try {
        if (!wasAttached) wc.debugger.attach('1.3');
        const r = await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png', ...(opts.full_page ? { captureBeyondViewport: true } : {}) });
        pngBuf = Buffer.from(r.data, 'base64'); ({ width, height } = nativeImage.createFromBuffer(pngBuf).getSize());
      } finally { if (!wasAttached) { try { wc.debugger.detach(); } catch {} } }
    }
    const dir = spillDir(); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'browser-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6) + '.png');
    fs.writeFileSync(file, pngBuf);
    const info = sess('tab_info', { tabId });
    return { ok: true, path: file, width, height, url: info.url || info.rawUrl, title: info.title };
  });
  return {
    attachWindow: (w) => { win = w; if (w && !w.isDestroyed()) w.once('closed', () => { if (win === w) { closeAll(); win = null; } }); },
    setBounds: (next) => { if (next && typeof next === 'object') { sess('set_bounds', next); syncAttachment(); } },
    setTheme: (theme) => {
      const t = theme === 'light' ? 'light' : 'dark', script = rust.callSync('tools.browser.theme_script', { theme: t });
      for (const [id, view] of views) {
        try { if (!view.webContents.isDestroyed()) view.setBackgroundColor(BG[t]); } catch {}
        const info = sess('tab_info', { tabId: id });
        if (info && info.newtab && !view.webContents.isDestroyed()) view.webContents.executeJavaScript(script).catch(() => {});
      }
    },
    resolveInput, state: statePayload, open, show, hide, toggle: () => (statePayload().open ? hide() : show()),
    closeTab: (tabId) => (!tabId ? closeAll() : destroyTab(String(tabId))),
    closeAll, dispose: () => { const r = closeAll(); try { sess('drop'); } catch {} return r; },
    switchTab: (tabId) => { const r = sess('switch_tab', { tabId: String(tabId || '') }); if (r.error) return r; syncAttachment(); emit(); return r; },
    back: (id) => navDir(id, 'back'), forward: (id) => navDir(id, 'forward'), reload: (id) => navDir(id, 'reload'),
    snapshot, click, type: typeText, key: pressKey, scroll: scrollPage, select: selectOption, eval: evaluate, screenshot,
  };
}
module.exports = { createBrowserController, SNAPSHOT_SCRIPT };
