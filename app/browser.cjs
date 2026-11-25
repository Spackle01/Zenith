'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const rust = require('./rust-bridge.cjs');

const PARTITION = 'persist:zenith-browser';
const NEWTAB_FLAG = '__zenith_newtab__';
const MAX_TABS = 16;
const MAX_ERRORS = 30;
const BG = { dark: '#101010', light: '#f4f4f4' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { findByIdx: _findByIdx, snapshot: SNAPSHOT_SCRIPT } = rust.callSync('tools.browser.scripts', {});

function createBrowserController(options) {
  const o = options || {};
  const getRoot = typeof o.getRoot === 'function' ? o.getRoot : () => null;
  const allowedPath = typeof o.allowedPath === 'function' ? o.allowedPath : () => null;
  const spillDir = typeof o.spillDir === 'function' ? o.spillDir : () => require('node:os').tmpdir();
  const broadcast = typeof o.broadcast === 'function' ? o.broadcast : () => {};
  const getTheme = typeof o.getTheme === 'function' ? o.getTheme : () => 'dark';
  const newtabFile = o.newtabFile || path.join(__dirname, 'renderer', 'browser-newtab.html');

  let win = null, electronMod = null, sesReady = false, activeId = '', isOpen = false, seq = 0, aiDepth = 0, attachedView = null, attachedBounds = null, lastEmitSig = '';
  let bounds = { x: 0, y: 0, width: 0, height: 0 };
  const tabs = [];
  const getElectron = () => (electronMod ||= require('electron'));

  const themeNow = () => {
    const t = getTheme();
    if (t === 'dark' || t === 'light') return t;
    try { return getElectron().nativeTheme.shouldUseDarkColors ? 'dark' : 'light'; } catch (e) { return 'dark'; }
  };
  const newtabUrl = () => pathToFileURL(newtabFile).href + '?theme=' + themeNow();
  const isNewtabUrl = (u) => {
    if (!u) return false;
    try {
      const p = new URL(u);
      return p.protocol === 'file:' && path.resolve(decodeURIComponent(p.pathname.replace(/^\/([a-zA-Z]:)/, '$1'))).toLowerCase() === path.resolve(newtabFile).toLowerCase();
    } catch (e) { return false; }
  };

  function ensureSession() {
    if (sesReady) return;
    sesReady = true;
    try {
      const s = getElectron().session.fromPartition(PARTITION);
      const ua = String(s.getUserAgent() || '').replace(/\s*(?:Electron|zenith)\/\S+/gi, '').replace(/\s{2,}/g, ' ').trim();
      if (ua) s.setUserAgent(ua);
      s.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'clipboard-sanitized-write' || perm === 'fullscreen'));
    } catch (e) {}
  }

  const findTab = (tabId) => (tabId ? tabs.find((t) => t.id === String(tabId)) || null : tabs.find((t) => t.id === activeId) || tabs[0] || null);
  const displayUrl = (raw) => (!raw || raw === NEWTAB_FLAG || isNewtabUrl(raw) ? '' : raw);
  const cleanTitle = (rawTitle, rawUrl, isNewtab) => rust.callSync('tools.browser.clean_title', { rawTitle: String(rawTitle || ''), displayUrl: displayUrl(rawUrl), isNewtab: Boolean(isNewtab) });
  const tabSummary = (t) => ({ ok: true, url: displayUrl(t.url), title: t.title });
  const pushTabError = (tab, msg) => { if (tab) { tab.errors.push(String(msg || '').slice(0, 300)); if (tab.errors.length > MAX_ERRORS) tab.errors.shift(); } };
  const statePayload = () => ({
    open: isOpen, activeId, aiActive: aiDepth > 0,
    tabs: tabs.map((t) => ({ id: t.id, title: cleanTitle(t.title, t.url, t.newtab), url: t.newtab ? '' : displayUrl(t.url), loading: Boolean(t.loading), canGoBack: Boolean(t.canGoBack), canGoForward: Boolean(t.canGoForward), favicon: t.favicon || '' })),
  });
  const emit = (force) => { const p = statePayload(), sig = JSON.stringify(p); if (!force && sig === lastEmitSig) return; lastEmitSig = sig; broadcast('browser:changed', p); };

  function syncAttachment() {
    if (!win || win.isDestroyed() || !win.contentView) return;
    const active = isOpen ? findTab(activeId) : null;
    const nextView = active && active.view && !active.view.webContents.isDestroyed() && bounds.width > 8 && bounds.height > 8 ? active.view : null;
    if (attachedView && attachedView !== nextView) {
      try { win.contentView.removeChildView(attachedView); } catch (e) {}
      attachedView = null; attachedBounds = null;
    }
    if (nextView) {
      if (attachedView !== nextView) { try { win.contentView.addChildView(nextView); attachedView = nextView; attachedBounds = null; } catch (e) {} }
      const rect = { x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.max(0, Math.round(bounds.width)), height: Math.max(0, Math.round(bounds.height)) };
      if (!attachedBounds || attachedBounds.x !== rect.x || attachedBounds.y !== rect.y || attachedBounds.width !== rect.width || attachedBounds.height !== rect.height) {
        attachedBounds = rect;
        try { nextView.setBounds(rect); } catch (e) {}
      }
    }
  }

  function resolveInput(rawUrl, rawPath) {
    const res = rust.callSync('tools.browser.classify_input', { url: typeof rawUrl === 'string' ? rawUrl : '', path: typeof rawPath === 'string' ? rawPath : '' });
    if (res.kind === 'newtab') return { url: newtabUrl(), newtab: true };
    if (res.kind === 'direct') return { url: res.url, newtab: false };
    if (res.kind === 'url') {
      if (res.isFile) {
        try {
          const fsPath = decodeURIComponent(new URL(res.url).pathname.replace(/^\/([a-zA-Z]:)/, '$1'));
          if (!allowedPath(fsPath) && path.resolve(fsPath).toLowerCase() !== path.resolve(newtabFile).toLowerCase()) return { error: 'Local file outside workspace or home folder is not allowed.' };
        } catch (e) { return { error: 'Invalid file URL.' }; }
      }
      return { url: res.url, newtab: false };
    }
    if (res.kind === 'file_candidate') {
      const root = getRoot(), abs = path.isAbsolute(res.base) ? path.resolve(res.base) : root ? path.resolve(root, res.base) : null;
      if (abs && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        if (!allowedPath(abs)) return { error: 'That file path is outside the workspace.' };
        return { url: pathToFileURL(abs).href + res.suffix, newtab: false };
      }
      if (res.explicitPath) return { error: 'File not found: ' + String(rawPath || '').trim() };
    }
    return { url: 'https://www.google.com/search?q=' + encodeURIComponent(res.query || ''), newtab: false };
  }

  function updateNavFlags(tab) {
    if (!tab || !tab.view || !tab.view.webContents || tab.view.webContents.isDestroyed()) return;
    const wc = tab.view.webContents;
    try {
      const u = wc.getURL();
      if (u) { tab.url = u; tab.newtab = isNewtabUrl(u); }
      const nh = wc.navigationHistory;
      tab.canGoBack = nh ? nh.canGoBack() : wc.canGoBack();
      tab.canGoForward = nh ? nh.canGoForward() : wc.canGoForward();
    } catch (e) {}
  }

  function createTabRecord(initial) {
    ensureSession();
    const { WebContentsView } = getElectron();
    const view = new WebContentsView({ webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false } });
    try { view.setBackgroundColor(BG[themeNow()]); } catch (e) {}
    const id = 'tab-' + (++seq);
    const tab = { id, view, url: initial.url, newtab: Boolean(initial.newtab), title: initial.newtab ? 'New Tab' : '', loading: true, canGoBack: false, canGoForward: false, favicon: '', errors: [] };
    const wc = view.webContents;
    wc.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) open({ url, newTab: true, focus: true }).catch(() => {}); return { action: 'deny' }; });
    wc.on('did-start-loading', () => { tab.loading = true; updateNavFlags(tab); emit(); });
    wc.on('did-stop-loading', () => { tab.loading = false; updateNavFlags(tab); emit(); });
    for (const ev of ['did-navigate', 'did-navigate-in-page']) wc.on(ev, (_e, url) => { tab.url = url; tab.newtab = isNewtabUrl(url); updateNavFlags(tab); emit(); });
    wc.on('page-title-updated', (_e, title) => { tab.title = String(title || '').slice(0, 120); emit(); });
    wc.on('page-favicon-updated', (_e, favicons) => { tab.favicon = Array.isArray(favicons) && favicons[0] ? String(favicons[0]) : ''; emit(); });
    wc.on('did-fail-load', (_e, code, desc, url, main) => { if (code !== -3 && main) { tab.loading = false; pushTabError(tab, 'Load failed (' + code + '): ' + desc + (url ? ' at ' + url : '')); emit(); } });
    wc.on('console-message', (ev) => { const lvl = ev && typeof ev === 'object' ? Number(ev.level) : 0, msg = ev && typeof ev === 'object' ? ev.message : ''; if (lvl >= 2 && msg) pushTabError(tab, (lvl >= 3 ? 'console.error: ' : 'console.warn: ') + msg); });
    wc.on('render-process-gone', (_e, d) => { tab.loading = false; pushTabError(tab, 'Renderer stopped (' + ((d && d.reason) || 'unknown') + ')'); emit(); });
    tabs.push(tab);
    if (tabs.length > MAX_TABS) { const drop = tabs.find((x) => x.id !== id && x.id !== activeId) || tabs[0]; if (drop) destroyTab(drop.id); }
    return tab;
  }

  function destroyTab(tabId) {
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx < 0) return false;
    const [tab] = tabs.splice(idx, 1);
    if (attachedView === tab.view) { try { if (win && !win.isDestroyed() && win.contentView) win.contentView.removeChildView(tab.view); } catch (e) {} attachedView = null; }
    try { if (tab.view && !tab.view.webContents.isDestroyed()) tab.view.webContents.close({ waitForBeforeUnload: false }); } catch (e) {}
    if (activeId === tab.id) { const fb = tabs[Math.min(idx, tabs.length - 1)] || null; activeId = fb ? fb.id : ''; }
    if (!tabs.length) { isOpen = false; bounds = { x: 0, y: 0, width: 0, height: 0 }; attachedBounds = null; }
    syncAttachment(); emit();
    return true;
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

  async function settleAfterAction(wc, urlBefore) {
    await sleep(45);
    if (wc.isDestroyed()) return;
    if (wc.isLoadingMainFrame() || wc.getURL() !== urlBefore) await waitLoad(wc, 6000);
    else await sleep(30);
  }

  async function loadInto(tab, resolved) {
    tab.errors.length = 0; tab.newtab = Boolean(resolved.newtab); tab.url = resolved.url; tab.loading = true; emit();
    try { await tab.view.webContents.loadURL(resolved.url); }
    catch (e) { if (!e || e.code !== 'ERR_ABORTED') pushTabError(tab, e && e.message ? e.message : 'Failed to load URL.'); }
    await waitLoad(tab.view.webContents, 8000);
    updateNavFlags(tab); tab.loading = false; emit();
  }

  async function open(opts = {}) {
    if (!win || win.isDestroyed()) return { error: 'Main window is not available.' };
    const resolved = resolveInput(opts.url, opts.path);
    if (resolved.error) return { error: resolved.error };
    const wantNew = opts.newTab === true || !tabs.length;
    let tab = wantNew ? null : findTab(opts.tab);
    if (!tab) { tab = createTabRecord(resolved); activeId = tab.id; } else if (opts.tab) activeId = tab.id;
    isOpen = true; syncAttachment();
    if (wantNew || opts.url != null || opts.path != null) await loadInto(tab, resolved);
    return { ok: true, open: isOpen, tabId: tab.id, url: displayUrl(tab.url) || 'zenith://newtab', title: cleanTitle(tab.title, tab.url, tab.newtab), errors: tab.errors.slice(-5) };
  }

  const show = () => {
    if (!win || win.isDestroyed()) return { ok: false };
    if (!tabs.length) return open({ url: NEWTAB_FLAG, newTab: true });
    isOpen = true; syncAttachment(); emit();
    return { ok: true, state: statePayload() };
  };
  const hide = () => { isOpen = false; bounds = { x: 0, y: 0, width: 0, height: 0 }; attachedBounds = null; syncAttachment(); emit(); return { ok: true, state: statePayload() }; };
  const closeAll = () => { for (const t of [...tabs]) destroyTab(t.id); isOpen = false; bounds = { x: 0, y: 0, width: 0, height: 0 }; attachedBounds = null; syncAttachment(); emit(); return { ok: true, open: false, remaining: 0 }; };

  const navDir = (tabId, dir) => {
    const t = findTab(tabId);
    if (!t || t.view.webContents.isDestroyed()) return { error: 'No active tab.' };
    const wc = t.view.webContents, nh = wc.navigationHistory;
    if (dir === 'reload') { wc.reload(); return waitLoad(wc, 8000).then(() => { updateNavFlags(t); emit(); return tabSummary(t); }); }
    const back = dir === 'back';
    if (nh ? (back ? nh.canGoBack() : nh.canGoForward()) : (back ? wc.canGoBack() : wc.canGoForward())) {
      if (nh) { if (back) nh.goBack(); else nh.goForward(); } else { if (back) wc.goBack(); else wc.goForward(); }
      return waitLoad(wc, 6000).then(() => { updateNavFlags(t); emit(); return tabSummary(t); });
    }
    return { ok: false, message: back ? 'Already at earliest page.' : 'Already at latest page.' };
  };

  async function withAiTab(tabId, fn, emptyErr = 'No browser tab is open.') {
    aiDepth++;
    if (aiDepth === 1) emit();
    try {
      const t = findTab(tabId);
      if (!t || !t.view || t.view.webContents.isDestroyed()) return { error: emptyErr };
      if (tabId && activeId !== t.id) { activeId = t.id; syncAttachment(); emit(); }
      return await fn(t, t.view.webContents);
    } finally {
      aiDepth = Math.max(0, aiDepth - 1);
      if (aiDepth === 0) emit();
    }
  }

  async function quickElements(wc) {
    try {
      const data = await wc.executeJavaScript(SNAPSHOT_SCRIPT, true);
      return { scroll: data.scroll, interactiveCount: data.elements.length, elements: rust.callSync('tools.browser.quick_elements_lines', { elements: data.elements }) };
    } catch (e) { return null; }
  }
  const locateAndScroll = (wc, opts) => wc.executeJavaScript(rust.callSync('tools.browser.locate_scroll_script', { index: opts.index != null ? Number(opts.index) : null, selector: opts.selector ? String(opts.selector) : null }), true);
  const sendClick = (wc, x, y, button = 'left', clickCount = 1) => {
    wc.focus();
    wc.sendInputEvent({ type: 'mouseMove', x, y });
    wc.sendInputEvent({ type: 'mouseDown', x, y, button, clickCount });
    wc.sendInputEvent({ type: 'mouseUp', x, y, button, clickCount });
  };

  const snapshot = (opts = {}) => withAiTab(opts.tab, async (t, wc) => {
    if (opts.wait_for) {
      const deadline = Date.now() + Math.min(10000, Math.max(200, Number(opts.timeout_ms) || 5000));
      const waitScript = rust.callSync('tools.browser.wait_for_script', { needle: String(opts.wait_for).trim() });
      while (Date.now() < deadline && !wc.isDestroyed() && !(await wc.executeJavaScript(waitScript, true).catch(() => false))) await sleep(80);
    }
    const data = await wc.executeJavaScript(SNAPSHOT_SCRIPT, true);
    const sliced = rust.callSync('tools.browser.slice_snapshot_text', { text: String(data.text || ''), offset: Math.max(0, Number(opts.offset) || 0), maxChars: Number(opts.max_chars) || 6000 });
    return {
      ok: true, tabId: t.id, url: displayUrl(data.url) || data.url, title: data.title, loading: t.loading, scroll: data.scroll, tabs: statePayload().tabs,
      interactiveCount: data.elements.length, interactive: data.elements, text: sliced.text,
      ...(sliced.moreTextAtOffset !== undefined ? { moreTextAtOffset: sliced.moreTextAtOffset, totalTextLength: sliced.totalTextLength } : {}),
      ...(t.errors.length ? { errors: t.errors.slice(-10) } : {}),
    };
  }, 'No browser tab is open. Call browser_open first.');

  const click = (opts = {}) => withAiTab(opts.tab, async (t, wc) => {
    let cx, cy, targetDesc = '';
    if (opts.index != null || opts.selector) {
      const loc = await locateAndScroll(wc, opts);
      if (loc.error) return { error: loc.error };
      cx = loc.x; cy = loc.y; targetDesc = (opts.index != null ? '[' + opts.index + '] ' : '') + (loc.label || loc.tag);
    } else if (Number.isFinite(Number(opts.x)) && Number.isFinite(Number(opts.y))) {
      cx = Math.max(1, Math.round(Number(opts.x))); cy = Math.max(1, Math.round(Number(opts.y))); targetDesc = '(' + cx + ', ' + cy + ')';
    } else return { error: 'Provide index, selector, or (x, y) coordinates.' };
    const button = opts.button === 'right' ? 'right' : opts.button === 'middle' ? 'middle' : 'left', urlBefore = wc.getURL();
    sendClick(wc, cx, cy, button, 1);
    if (opts.double) { await sleep(30); sendClick(wc, cx, cy, button, 2); }
    await settleAfterAction(wc, urlBefore); updateNavFlags(t); emit();
    const post = opts.snapshot !== false ? await quickElements(wc) : null;
    return { ok: true, clicked: targetDesc, url: displayUrl(t.url) || t.url, title: t.title, ...(post ? { elements: post.elements, scroll: post.scroll } : {}), errors: t.errors.slice(-5) };
  });

  const typeText = (opts = {}) => withAiTab(opts.tab, async (t, wc) => {
    if (opts.index != null || opts.selector) {
      const loc = await locateAndScroll(wc, opts);
      if (loc.error) return { error: loc.error };
      sendClick(wc, loc.x, loc.y); await sleep(35);
    }
    const text = String(opts.text == null ? '' : opts.text);
    const focused = await wc.executeJavaScript(rust.callSync('tools.browser.clear_input_script', { index: opts.index != null ? Number(opts.index) : null, selector: opts.selector ? String(opts.selector) : null, clear: opts.clear !== false }), true);
    if (focused && focused.error) return { error: focused.error };
    if (text) { await wc.insertText(text); await sleep(25); }
    let post = null;
    if (opts.submit) {
      const urlBefore = wc.getURL();
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' }); wc.sendInputEvent({ type: 'char', keyCode: '\r' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
      await settleAfterAction(wc, urlBefore); updateNavFlags(t); emit(); post = await quickElements(wc);
    }
    return { ok: true, typed: text.length, submitted: Boolean(opts.submit), url: displayUrl(t.url) || t.url, title: t.title, ...(post ? { elements: post.elements, scroll: post.scroll } : {}) };
  });

  const pressKey = (opts = {}) => withAiTab(opts.tab, async (t, wc) => {
    const raw = String(opts.key || '').trim();
    if (!raw) return { error: 'Key name is required.' };
    const { keyCode, modifiers: mods } = rust.callSync('tools.browser.parse_key_combo', { key: raw, modifiers: Array.isArray(opts.modifiers) ? opts.modifiers : [] });
    wc.focus();
    const urlBefore = wc.getURL();
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers: mods });
    if (keyCode === 'Return') wc.sendInputEvent({ type: 'char', keyCode: '\r', modifiers: mods });
    else if (keyCode.length === 1 && !mods.length) wc.sendInputEvent({ type: 'char', keyCode });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers: mods });
    await settleAfterAction(wc, urlBefore); updateNavFlags(t); emit();
    return { ok: true, key: raw, url: displayUrl(t.url) || t.url, title: t.title };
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

  const evaluate = (opts = {}) => withAiTab(opts.tab, async (t, wc) => {
    const expr = String(opts.expression || '').trim();
    if (!expr) return { error: 'expression is required.' };
    try {
      const value = await Promise.race([wc.executeJavaScript(rust.callSync('tools.browser.eval_wrap_script', { expression: expr }), true), sleep(10000).then(() => { throw new Error('Script evaluation timed out after 10 s.'); })]);
      return { ok: true, result: value, errors: t.errors.slice(-5) };
    } catch (e) { return { error: (e && e.message) || 'Evaluation failed.', errors: t.errors.slice(-5) }; }
  });

  const screenshot = (opts = {}) => withAiTab(opts.tab, async (t, wc) => {
    const { nativeImage } = getElectron();
    let pngBuf = null, width = 0, height = 0;
    if (!opts.full_page) {
      try { const img = await wc.capturePage(), sz = img.getSize(); if (sz.width > 0 && sz.height > 0) { pngBuf = img.toPNG(); width = sz.width; height = sz.height; } } catch (e) {}
    }
    if (!pngBuf) {
      const wasAttached = wc.debugger.isAttached();
      try {
        if (!wasAttached) wc.debugger.attach('1.3');
        const r = await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png', ...(opts.full_page ? { captureBeyondViewport: true } : {}) });
        pngBuf = Buffer.from(r.data, 'base64');
        ({ width, height } = nativeImage.createFromBuffer(pngBuf).getSize());
      } finally { if (!wasAttached) { try { wc.debugger.detach(); } catch (e) {} } }
    }
    const dir = spillDir(); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'browser-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6) + '.png');
    fs.writeFileSync(file, pngBuf);
    return { ok: true, path: file, width, height, url: displayUrl(t.url) || t.url, title: t.title };
  });

  return {
    attachWindow: (w) => { win = w; if (w && !w.isDestroyed()) w.once('closed', () => { if (win === w) { closeAll(); win = null; } }); },
    setBounds: (next) => { if (next && typeof next === 'object') { bounds = rust.callSync('tools.browser.clamp_bounds', next); syncAttachment(); } },
    setTheme: (theme) => {
      const t = theme === 'light' ? 'light' : 'dark', script = rust.callSync('tools.browser.theme_script', { theme: t });
      for (const tab of tabs) {
        try { if (tab.view && !tab.view.webContents.isDestroyed()) tab.view.setBackgroundColor(BG[t]); } catch (e) {}
        if (tab.newtab && tab.view && !tab.view.webContents.isDestroyed()) tab.view.webContents.executeJavaScript(script).catch(() => {});
      }
    },
    resolveInput, state: statePayload, open, show, hide, toggle: () => (isOpen ? hide() : show()),
    closeTab: (tabId) => (!tabId ? closeAll() : { ok: destroyTab(String(tabId)), open: isOpen, remaining: tabs.length }),
    closeAll, dispose: closeAll,
    switchTab: (tabId) => { const t = findTab(tabId); if (!t) return { error: 'Tab not found: ' + tabId }; activeId = t.id; isOpen = true; syncAttachment(); emit(); return { ok: true, tabId: t.id, ...tabSummary(t) }; },
    back: (id) => navDir(id, 'back'), forward: (id) => navDir(id, 'forward'), reload: (id) => navDir(id, 'reload'),
    snapshot, click, type: typeText, key: pressKey, scroll: scrollPage, select: selectOption, eval: evaluate, screenshot,
  };
}

module.exports = { createBrowserController, SNAPSHOT_SCRIPT };
