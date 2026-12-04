'use strict';
// YouTube Music in the chat column. One native view with its own saved sign-in (persist:zenith-ytmusic) that keeps playing while
// the panel is closed, and a small ad blocker: the request filter here, the in-page part in ytmusic-preload.cjs.
const path = require('node:path');
// The view itself is transparent; on music.youtube.com the page paints the colour behind the panel (see setBackdrop).
const PARTITION = 'persist:zenith-ytmusic', HOME = 'https://music.youtube.com/', BG = '#00000000', RADIUS = 22;
// Ad and tracking requests. Chromium matches these patterns itself, so the filter costs the music nothing.
const BLOCKED = [
  '*://*.doubleclick.net/*', '*://*.googlesyndication.com/*', '*://*.googleadservices.com/*', '*://*.googletagservices.com/*',
  '*://*.google-analytics.com/*', '*://*.googletagmanager.com/*', '*://*.adservice.google.com/*', '*://www.google.com/pagead/*',
  '*://*.youtube.com/pagead/*', '*://*.youtube.com/api/stats/ads*', '*://*.youtube.com/ptracking*', '*://*.youtube.com/get_midroll_*',
  '*://*.youtube.com/pcs/activeview*', '*://*.youtube.com/youtubei/v1/player/ad_break*',
];
// Upsell banners and leftover ad boxes; the page scrolls without bars, like the phone app.
const PAGE_CSS = `
ytmusic-mealbar-promo-renderer, ytmusic-statement-banner-renderer, ytd-ad-slot-renderer, #player-ads,
.ytp-ad-module, .ytp-ad-overlay-container, .ytp-ad-image-overlay, .ytp-ad-text-overlay, .ytp-ad-player-overlay-layout { display: none !important; }
* { scrollbar-width: none !important; }
`;
// YouTube Music without its own background: page, hero image and player screen go clear; what sits over moving content
// (top bar once scrolled, side menu, mini player) turns to frosted glass, and the mini player floats as a rounded bar.
// Under the glass the page is painted in the app's own colour (setBackdrop): a blur over a see-through page leaves the
// sharp text showing through it.
const FLOAT_CSS = `
html, body, ytmusic-app, ytmusic-app-layout, ytmusic-browse-response, ytmusic-player-page, ytmusic-player-page #main-panel,
ytmusic-player-page #player-bar-background, ytmusic-player#player, ytmusic-player .html5-video-player, ytmusic-player .html5-video-container { background: transparent !important; }
ytmusic-browse-response .background-gradient { background: none !important; }
ytmusic-fullbleed-thumbnail-renderer { display: none !important; }
#nav-bar-background { border-bottom: 0 !important; background: rgba(16, 16, 16, 0.58) !important; -webkit-backdrop-filter: blur(22px) saturate(1.4); backdrop-filter: blur(22px) saturate(1.4); }
ytmusic-app-layout[player-ui-state="PLAYER_PAGE_OPEN"] #nav-bar-background { opacity: 0 !important; }
#nav-bar-divider { display: none !important; }
#mini-guide-background { background: none !important; border: 0 !important; }
#guide-wrapper { background: rgba(16, 16, 16, 0.84) !important; -webkit-backdrop-filter: blur(26px) saturate(1.4); backdrop-filter: blur(26px) saturate(1.4); }
ytmusic-player-page #side-panel, ytmusic-player-page #top-player-bar {
  background: rgba(18, 18, 18, 0.62) !important; -webkit-backdrop-filter: blur(28px) saturate(1.4); backdrop-filter: blur(28px) saturate(1.4);
}
ytmusic-player-page #side-panel { border-radius: 18px 18px 0 0; }
ytmusic-app-layout > ytmusic-player-bar {
  left: 8px !important; right: 8px !important; bottom: 8px !important; width: auto !important; overflow: hidden; border-radius: 16px;
  background: rgba(30, 30, 30, 0.72) !important; -webkit-backdrop-filter: blur(24px) saturate(1.5); backdrop-filter: blur(24px) saturate(1.5);
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.07);
}
`;
// A colour as getComputedStyle writes it (#hex, rgb(), rgba(), color(srgb …)); nothing else reaches the page's style sheet.
const cssColor = (c) => {
  const v = typeof c === 'string' ? c.trim() : '';
  return v.length <= 96 && /^(?:#[0-9a-f]{3,8}|rgba?\([\d.,\s%]+\)|color\(srgb(?:\s+[\d.eE+-]+%?){3}(?:\s*\/\s*[\d.eE+-]+%?)?\))$/i.test(v) ? v : '';
};
// Google's sign-in pages (accounts.google.*, accounts.youtube.com). Google turns away sign-in from browsers it takes for embedded
// ones, so these pages see the panel as Firefox (see ensureSession); YouTube Music itself sees Chrome.
const signInPage = (url) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /^accounts\.(?:google\.(?:com|[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})|youtube\.com)$/.test(u.hostname.toLowerCase());
  } catch { return false; }
};
// Sign-in and consent stay inside the panel; any other site opens in the system browser.
const inPanel = (url) => {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return h === 'youtube.com' || h.endsWith('.youtube.com') || /^(?:[a-z0-9-]+\.)*google\.(?:com|[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$/.test(h);
  } catch { return false; }
};

function createYtMusic(options) {
  const o = options || {}, broadcast = typeof o.broadcast === 'function' ? o.broadcast : () => {};
  const openExternal = typeof o.openExternal === 'function' ? o.openExternal : () => {};
  let win = null, view = null, open = false, ready = false, attached = false, bounds = null, sesReady = false, emitTimer = null, lastSig = '';
  let backdrop = '', bdKey = null, bdSeq = 0, uaChrome = '', uaFirefox = '';
  const st = { playing: false, loading: false, canGoBack: false, title: '', blocked: 0 };
  const electron = () => require('electron');
  const alive = () => Boolean(view && !view.webContents.isDestroyed());
  const state = () => ({ open, ready, ...st });
  const emitNow = () => { clearTimeout(emitTimer); emitTimer = null; const p = state(), sig = JSON.stringify(p); if (sig === lastSig) return; lastSig = sig; broadcast('ytmusic:changed', p); };
  const emit = () => { if (!emitTimer) emitTimer = setTimeout(emitNow, 120); };

  function ensureSession() {
    const s = electron().session.fromPartition(PARTITION);
    if (sesReady) return s; sesReady = true;
    // YouTube Music gets the user agent Chrome itself sends (not one that names Electron).
    const major = String(process.versions.chrome || '').split('.')[0] || '130';
    const os = process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : process.platform === 'linux' ? 'X11; Linux x86_64' : 'Windows NT 10.0; Win64; x64';
    uaChrome = `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
    // Google's sign-in pages get Firefox's (Firefox releases keep about level with Chrome's numbers) and none of the client-hint
    // headers Chromium adds, which Firefox never sends: that is what lets desktop YouTube Music apps sign in.
    const ffOs = process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10.15' : process.platform === 'linux' ? 'X11; Linux x86_64' : 'Windows NT 10.0; Win64; x64';
    uaFirefox = `Mozilla/5.0 (${ffOs}; rv:${major}.0) Gecko/20100101 Firefox/${major}.0`;
    s.setUserAgent(uaChrome);
    s.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'fullscreen' || perm === 'clipboard-sanitized-write'));
    s.webRequest.onBeforeRequest({ urls: BLOCKED }, (_d, cb) => { st.blocked++; emit(); cb({ cancel: true }); });
    s.webRequest.onBeforeSendHeaders({ urls: ['https://*/*'] }, (d, cb) => {
      if (!signInPage(d.url)) { cb({ requestHeaders: d.requestHeaders }); return; }
      const h = { ...d.requestHeaders };
      for (const k of Object.keys(h)) if (/^sec-ch-ua/i.test(k) || /^user-agent$/i.test(k)) delete h[k];
      h['User-Agent'] = uaFirefox; cb({ requestHeaders: h });
    });
    return s;
  }
  const uaFor = (url) => (signInPage(url) ? uaFirefox : uaChrome);
  // Load a URL with the right user agent in one step. Calling wc.setUserAgent() mid-navigation makes Chromium reload the
  // currently committed page and cancel the pending navigation (which bounced Sign-In right back to music.youtube.com).
  function loadWithUa(wc, url, ref) {
    const opts = { userAgent: uaFor(url) };
    if (ref && /^https:/i.test(ref)) opts.httpReferrer = ref;
    wc.loadURL(url, opts).catch(() => {});
  }
  // A redirect chain can finish on the other kind of page (e.g. sign-in returning to YouTube Music): once loaded, switch cleanly
  // via loadURL under the right agent, guarded against loops.
  let uaFixAt = 0, uaFixUrl = '';
  function settleUa() {
    if (!alive() || !uaChrome) return;
    const wc = view.webContents, url = wc.getURL(), want = uaFor(url);
    if (!/^https:/i.test(url) || wc.isLoading() || wc.getUserAgent() === want) return;
    if (url !== uaFixUrl || Date.now() - uaFixAt > 15000) {
      uaFixUrl = url; uaFixAt = Date.now();
      wc.loadURL(url, { userAgent: want }).catch(() => {});
    }
  }
  function sync() {
    if (!win || win.isDestroyed() || !win.contentView) return;
    const want = open && ready && alive() && bounds && bounds.width > 8 && bounds.height > 8;
    if (want && !attached) { try { win.contentView.addChildView(view); attached = true; } catch {} }
    if (!want && attached) { try { win.contentView.removeChildView(view); } catch {} attached = false; }
    if (want) { try { view.setBounds(bounds); } catch {} }
  }
  function navFlags() {
    if (!alive()) return; const wc = view.webContents, nh = wc.navigationHistory;
    try { st.canGoBack = nh ? nh.canGoBack() : wc.canGoBack(); } catch {}
  }
  async function readNowPlaying() {
    if (!alive()) return;
    try {
      const m = await view.webContents.executeJavaScript('(() => { const m = navigator.mediaSession && navigator.mediaSession.metadata; return m ? [m.title, m.artist].filter(Boolean).join(" – ") : ""; })()', true);
      st.title = String(m || '').slice(0, 160); emit();
    } catch {}
  }
  // The page's own background becomes the colour the renderer sees behind the panel, so it still reads as bare. Only the newest
  // sheet stays: an older one that lands late takes itself out.
  function paintBackdrop() {
    if (!alive() || !backdrop) return; const wc = view.webContents;
    let host = ''; try { host = new URL(wc.getURL()).hostname; } catch {}
    if (host !== 'music.youtube.com') return;
    const seq = ++bdSeq;
    wc.insertCSS(`html:root { background: ${backdrop} !important; }`).then((k) => {
      if (seq !== bdSeq || !alive() || view.webContents !== wc) { if (!wc.isDestroyed()) wc.removeInsertedCSS(k).catch(() => {}); return; }
      const old = bdKey; bdKey = k; if (old) wc.removeInsertedCSS(old).catch(() => {});
    }).catch(() => {});
  }
  function createView() {
    ensureSession();
    const { WebContentsView } = electron();
    view = new WebContentsView({ webPreferences: {
      partition: PARTITION, preload: path.join(__dirname, 'ytmusic-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true,
      spellcheck: false, backgroundThrottling: false,
    } });
    try { view.setBackgroundColor(BG); } catch {}
    try { view.setBorderRadius(RADIUS); } catch {}
    const wc = view.webContents; ready = false;
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) {
        if (inPanel(url) && (signInPage(url) || /consent\.|youtube\.com\/signin/i.test(url))) loadWithUa(wc, url, wc.getURL());
        else openExternal(url);
      }
      return { action: 'deny' };
    });
    wc.on('will-navigate', (e, url) => {
      if (!inPanel(url)) { e.preventDefault(); if (/^https?:\/\//i.test(url)) openExternal(url); return; }
      if (uaFirefox && signInPage(url) && wc.getUserAgent() !== uaFirefox) {
        e.preventDefault();
        loadWithUa(wc, url, wc.getURL());
      }
    });
    wc.on('will-redirect', (e, url, _isInPlace, isMainFrame) => {
      if (isMainFrame && inPanel(url) && uaFirefox && signInPage(url) && wc.getUserAgent() !== uaFirefox) {
        e.preventDefault();
        loadWithUa(wc, url);
      }
    });
    // while music plays the page asks "leave site?"; there is no dialog here, so Electron would silently cancel sign-in and reloads
    wc.on('will-prevent-unload', (e) => e.preventDefault());
    wc.on('dom-ready', () => {
      wc.insertCSS(PAGE_CSS).catch(() => {});
      // consent and sign-in pages leave their background to the browser (white); the view behind them is black
      let host = ''; try { host = new URL(wc.getURL()).hostname; } catch {}
      bdKey = null; // a new document starts without the earlier sheets
      if (host === 'music.youtube.com') { wc.insertCSS(FLOAT_CSS).catch(() => {}); paintBackdrop(); }
      else wc.insertCSS('html { background-color: Canvas; }', { cssOrigin: 'user' }).catch(() => {});
    });
    wc.on('did-start-loading', () => { st.loading = true; emit(); });
    wc.on('did-stop-loading', () => { st.loading = false; navFlags(); if (!ready) { ready = true; sync(); } emit(); settleUa(); });
    for (const ev of ['did-navigate', 'did-navigate-in-page']) wc.on(ev, () => { navFlags(); emit(); });
    wc.on('media-started-playing', () => { st.playing = true; emit(); readNowPlaying(); });
    wc.on('media-paused', () => { st.playing = false; emit(); });
    wc.on('page-title-updated', () => { if (st.playing) readNowPlaying(); });
    wc.on('render-process-gone', () => { drop(); emit(); });
    wc.loadURL(HOME).catch(() => {});
  }
  function drop() {
    const v = view; view = null; ready = false; st.playing = false; st.loading = false; st.canGoBack = false; st.title = '';
    if (!v) return;
    if (attached && win && !win.isDestroyed() && win.contentView) { try { win.contentView.removeChildView(v); } catch {} } attached = false;
    try { if (!v.webContents.isDestroyed()) v.webContents.close({ waitForBeforeUnload: false }); } catch {}
  }
  const show = () => { if (!alive()) createView(); open = true; sync(); emitNow(); return state(); };
  const hide = () => { open = false; sync(); emitNow(); return state(); };
  const nav = (fn) => { if (alive()) { try { fn(view.webContents); } catch {} } return state(); };
  return {
    attachWindow: (w) => {
      if (attached && win && win !== w) { try { if (!win.isDestroyed()) win.contentView.removeChildView(view); } catch {} attached = false; }
      win = w; if (w && !w.isDestroyed()) w.once('closed', () => { if (win === w) { attached = false; drop(); open = false; win = null; } }); sync();
    },
    state, show, hide, toggle: () => (open ? hide() : show()),
    setBounds: (r) => {
      if (!r || typeof r !== 'object') return; const n = (v) => Math.max(0, Math.round(Number(v) || 0));
      bounds = { x: n(r.x), y: n(r.y), width: n(r.width), height: n(r.height) }; sync();
    },
    setBackdrop: (c) => { const v = cssColor(c); if (!v || v === backdrop) return; backdrop = v; paintBackdrop(); },
    back: () => nav((wc) => { const nh = wc.navigationHistory; if (nh ? nh.canGoBack() : wc.canGoBack()) { if (nh) nh.goBack(); else wc.goBack(); } }),
    home: () => nav((wc) => wc.loadURL(HOME, { userAgent: uaChrome || undefined }).catch(() => {})),
    reload: () => nav((wc) => wc.reload()),
    // the in-page blocker reports what it removed (ad slots stripped from a player response, an ad skipped)
    countFrom: (sender) => { if (alive() && sender === view.webContents) { st.blocked++; emit(); } },
    // what the music sounds like (the page measures it, see ytmusic-preload.cjs), passed on for the agent orb
    levelFrom: (sender, v) => {
      if (!alive() || sender !== view.webContents || !Array.isArray(v) || v.length !== 5) return;
      broadcast('ytmusic:level', v.map((x) => { const n = Number(x); return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0; }));
    },
    dispose: () => { open = false; drop(); },
  };
}
module.exports = { createYtMusic, BLOCKED, inPanel, cssColor, signInPage };
