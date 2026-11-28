'use strict';
const { BrowserWindow, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const easeOutQuint = (t) => 1 - Math.pow(1 - t, 5);
const MIN_SCALE = 0.28;
const MAX_SCALE = 1.28;

// Fixed generous transparent window size so resizing the orb NEVER reallocates
// the OS window / DWM swapchain (eliminates scroll-resize & glide stutter).
const FIXED_ORB_CENTER_X = 330;
const FIXED_ORB_CENTER_Y = 330;
const FIXED_WIN_W = 660;
const FIXED_WIN_H = 840;

function createMaskotController(opts) {
  const {
    userDataDir,
    preloadPath,
    iconPath,
    rendererHtmlPath,
    harden,
    getMainWin,
    getTheme,
    onStateChange,
    onEnterBackground,
    onLeaveBackground,
  } = opts;

  const stateFile = path.join(userDataDir, 'maskot.json');
  let state = {
    enabled: false,
    hasCustomPos: false,
    centerX: null,
    centerY: null,
    scale: null,
  };

  try {
    const raw = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (raw && typeof raw === 'object') {
      state.enabled = raw.enabled === true;
      state.hasCustomPos = raw.hasCustomPos === true;
      if (Number.isFinite(raw.centerX)) state.centerX = raw.centerX;
      if (Number.isFinite(raw.centerY)) state.centerY = raw.centerY;
      if (Number.isFinite(raw.scale)) state.scale = clamp(raw.scale, MIN_SCALE, MAX_SCALE);
    }
  } catch (e) {}

  let maskotWin = null;
  let loaded = false;
  let loadWaiters = [];
  let visible = false;
  let docking = false;
  let launching = false;
  let animTimer = null;
  let dragStart = null;
  let cur = { centerX: 640, centerY: 420, scale: 0.85 };
  let lastAnchor = null;

  function saveState() {
    try {
      fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
    } catch (e) {}
  }

  function publicState() {
    return {
      enabled: state.enabled,
      visible,
      hasCustomPos: state.hasCustomPos,
      scale: state.scale,
    };
  }

  function emitState() {
    try { onStateChange && onStateChange(publicState()); } catch (e) {}
  }

  function winOriginFor(centerX, centerY) {
    return {
      x: Math.round(centerX - FIXED_ORB_CENTER_X),
      y: Math.round(centerY - FIXED_ORB_CENTER_Y),
    };
  }

  function workAreaFor(cx, cy) {
    try {
      const disp = screen.getDisplayNearestPoint({ x: Math.round(cx), y: Math.round(cy) });
      if (disp && disp.workArea) return disp.workArea;
    } catch (e) {}
    try {
      return screen.getPrimaryDisplay().workArea;
    } catch (e) {}
    return { x: 0, y: 0, width: 1920, height: 1080 };
  }

  function clampCenterToDisplays(cx, cy) {
    const wa = workAreaFor(cx, cy);
    const orbR = Math.max(44, Math.round(128 * cur.scale));
    const marginX = Math.max(orbR + 8, 156);
    const marginY = orbR + 10;
    return {
      centerX: clamp(cx, wa.x + marginX, wa.x + wa.width - marginX),
      centerY: clamp(cy, wa.y + marginY, wa.y + wa.height - marginY),
    };
  }

  function stopAnim() {
    if (animTimer) {
      clearInterval(animTimer);
      animTimer = null;
    }
  }

  function actualWinPos() {
    if (maskotWin && !maskotWin.isDestroyed()) {
      try {
        const [wx, wy] = maskotWin.getPosition();
        return { winX: wx, winY: wy };
      } catch (e) {}
    }
    const { x, y } = winOriginFor(cur.centerX, cur.centerY);
    return { winX: x, winY: y };
  }

  function pushLayout(scale, instant, extra) {
    if (!maskotWin || maskotWin.isDestroyed() || maskotWin.webContents.isDestroyed()) return;
    const { winX, winY } = actualWinPos();
    const wa = workAreaFor(cur.centerX, cur.centerY);
    try {
      maskotWin.webContents.send('maskot:layout', {
        scale: clamp(Number(scale) || cur.scale, MIN_SCALE, MAX_SCALE),
        instant: Boolean(instant),
        orbCx: FIXED_ORB_CENTER_X,
        orbCy: FIXED_ORB_CENTER_Y,
        winX,
        winY,
        winW: FIXED_WIN_W,
        winH: FIXED_WIN_H,
        wa,
        docking: Boolean(docking),
        ...(extra || {}),
      });
    } catch (e) {}
  }

  function pushPosition() {
    if (!maskotWin || maskotWin.isDestroyed() || maskotWin.webContents.isDestroyed()) return;
    const { winX, winY } = actualWinPos();
    const wa = workAreaFor(cur.centerX, cur.centerY);
    try {
      maskotWin.webContents.send('maskot:layout', {
        winX,
        winY,
        winW: FIXED_WIN_W,
        winH: FIXED_WIN_H,
        wa,
      });
    } catch (e) {}
  }

  function moveWinTo(centerX, centerY, notifyPos) {
    cur.centerX = centerX;
    cur.centerY = centerY;
    if (maskotWin && !maskotWin.isDestroyed()) {
      const { x, y } = winOriginFor(centerX, centerY);
      try {
        maskotWin.setBounds({ x, y, width: FIXED_WIN_W, height: FIXED_WIN_H }, false);
      } catch (e) {}
    }
    if (notifyPos) pushPosition();
  }

  function animateTo(targetX, targetY, targetScale, durationMs, onDone) {
    stopAnim();
    const fromX = cur.centerX, fromY = cur.centerY;
    const dx = targetX - fromX, dy = targetY - fromY;
    const sc = clamp(Number(targetScale) || cur.scale, MIN_SCALE, MAX_SCALE);
    cur.scale = sc;
    // Send scale target ONCE so the renderer smoothly springs/interpolates it at 60-120fps
    pushLayout(sc, false, { glideMs: durationMs });

    if (durationMs <= 0 || (Math.abs(dx) < 1.5 && Math.abs(dy) < 1.5)) {
      moveWinTo(targetX, targetY);
      if (onDone) onDone();
      return;
    }

    const startNs = process.hrtime.bigint();
    const durNs = BigInt(Math.round(durationMs * 1e6));
    let lastX = Math.round(fromX), lastY = Math.round(fromY);

    animTimer = setInterval(() => {
      if (!maskotWin || maskotWin.isDestroyed()) {
        stopAnim();
        if (onDone) onDone();
        return;
      }
      const elapsedNs = process.hrtime.bigint() - startNs;
      const t = clamp(Number(elapsedNs) / Number(durNs), 0, 1);
      const k = easeOutQuint(t);
      const nx = fromX + dx * k;
      const ny = fromY + dy * k;
      const rx = Math.round(nx), ry = Math.round(ny);
      if (rx !== lastX || ry !== lastY || t >= 1) {
        lastX = rx;
        lastY = ry;
        moveWinTo(nx, ny);
      }
      if (t >= 1) {
        stopAnim();
        pushPosition();
        if (onDone) onDone();
      }
    }, 8);
  }

  function ensureWindow() {
    if (maskotWin && !maskotWin.isDestroyed()) return maskotWin;
    loaded = false;
    const { x, y } = winOriginFor(cur.centerX, cur.centerY);
    maskotWin = new BrowserWindow({
      x,
      y,
      width: FIXED_WIN_W,
      height: FIXED_WIN_H,
      minWidth: FIXED_WIN_W,
      maxWidth: FIXED_WIN_W,
      minHeight: FIXED_WIN_H,
      maxHeight: FIXED_WIN_H,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      show: false,
      title: 'Zenith Maskot',
      icon: iconPath,
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
      },
    });
    try { maskotWin.setAlwaysOnTop(true, 'floating'); } catch (e) {}
    try { maskotWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) {}
    if (harden) harden(maskotWin.webContents);
    maskotWin.webContents.once('did-finish-load', () => {
      loaded = true;
      const t = getTheme && getTheme();
      if (t && maskotWin && !maskotWin.isDestroyed()) {
        try { maskotWin.webContents.send('maskot:theme', t); } catch (e) {}
      }
      pushLayout(cur.scale, true);
      const ws = loadWaiters.splice(0);
      for (const fn of ws) fn();
    });
    maskotWin.on('closed', () => {
      stopAnim();
      maskotWin = null;
      loaded = false;
      visible = false;
      docking = false;
      launching = false;
    });
    maskotWin.loadFile(rendererHtmlPath);
    return maskotWin;
  }

  function whenReady() {
    ensureWindow();
    if (loaded) return Promise.resolve();
    return new Promise((resolve) => {
      const t = setTimeout(resolve, 1200);
      loadWaiters.push(() => { clearTimeout(t); resolve(); });
    });
  }

  function fallbackAnchor(mainWin) {
    if (mainWin && !mainWin.isDestroyed()) {
      const b = mainWin.getContentBounds();
      return {
        centerX: b.x + b.width * 0.44,
        centerY: b.y + b.height * 0.5,
        scale: clamp(Math.min((b.width * 0.48) / 440, (b.height - 44) / 510), 0.42, 1.18),
      };
    }
    const wa = screen.getPrimaryDisplay().workArea;
    return { centerX: wa.x + wa.width / 2, centerY: wa.y + wa.height / 2, scale: 0.85 };
  }

  let pendingAnchorResolve = null;

  function queryMainAnchor(mainWin) {
    return new Promise((resolve) => {
      if (!mainWin || mainWin.isDestroyed() || mainWin.webContents.isDestroyed()) {
        return resolve(fallbackAnchor(mainWin));
      }
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (val && Number.isFinite(val.centerX) && Number.isFinite(val.centerY)) {
          lastAnchor = {
            centerX: val.centerX,
            centerY: val.centerY,
            scale: clamp(Number(val.scale) || 0.85, MIN_SCALE, MAX_SCALE),
            orbVisible: Boolean(val.orbVisible),
            studio: typeof val.studio === 'string' ? val.studio : 'base',
          };
          return resolve(lastAnchor);
        }
        resolve(lastAnchor || fallbackAnchor(mainWin));
      };
      const timer = setTimeout(() => done(null), 160);
      pendingAnchorResolve = done;
      try {
        mainWin.webContents.send('maskot:queryAnchor');
      } catch (e) {
        done(null);
      }
    });
  }

  function receiveAnchor(data) {
    const mainWin = getMainWin && getMainWin();
    if (data && Number.isFinite(data.relX) && Number.isFinite(data.relY) && mainWin && !mainWin.isDestroyed()) {
      const b = mainWin.getContentBounds();
      const resolved = {
        centerX: b.x + data.relX,
        centerY: b.y + data.relY,
        scale: clamp(Number(data.scale) || 0.85, MIN_SCALE, MAX_SCALE),
        orbVisible: Boolean(data.orbVisible),
        studio: typeof data.studio === 'string' ? data.studio : 'base',
      };
      lastAnchor = resolved;
      if (pendingAnchorResolve) {
        const fn = pendingAnchorResolve;
        pendingAnchorResolve = null;
        fn(resolved);
      }
      return;
    }
    if (pendingAnchorResolve) {
      const fn = pendingAnchorResolve;
      pendingAnchorResolve = null;
      fn(null);
    }
  }

  function suppressMainOrb(flag) {
    const mainWin = getMainWin && getMainWin();
    if (mainWin && !mainWin.isDestroyed() && !mainWin.webContents.isDestroyed()) {
      try { mainWin.webContents.send('maskot:suppressOrb', Boolean(flag)); } catch (e) {}
    }
  }

  async function detachFromMain(mainWin, mode) {
    if (!state.enabled || launching || visible) return false;
    launching = true;
    stopAnim();
    docking = false;
    const anchor = (mainWin && !mainWin.isDestroyed() && !mainWin.isMinimized() && mainWin.isVisible())
      ? await queryMainAnchor(mainWin)
      : (lastAnchor || fallbackAnchor(mainWin));
    await whenReady();
    launching = false;
    if (!maskotWin || maskotWin.isDestroyed()) return false;

    const inBase = !anchor.studio || anchor.studio === 'base';
    const startScale = clamp(anchor.scale || 0.85, MIN_SCALE, MAX_SCALE);
    if (!inBase && state.hasCustomPos && Number.isFinite(state.centerX) && Number.isFinite(state.centerY)) {
      const clamped = clampCenterToDisplays(state.centerX, state.centerY);
      const savedScale = clamp(Number.isFinite(state.scale) ? state.scale : startScale, MIN_SCALE, MAX_SCALE);
      cur.scale = savedScale;
      moveWinTo(clamped.centerX, clamped.centerY);
      pushLayout(savedScale, true, { docking: false, fadeOut: false });
    } else {
      cur.scale = startScale;
      moveWinTo(anchor.centerX, anchor.centerY);
      pushLayout(startScale, true, { docking: false, fadeOut: false });
    }
    try { maskotWin.setIgnoreMouseEvents(false); } catch (e) {}
    maskotWin.showInactive();
    try { maskotWin.setAlwaysOnTop(true, 'floating'); } catch (e) {}
    visible = true;
    emitState();

    // Hide or minimize main window on next paint frame so the orb stays seamlessly in place
    setTimeout(() => {
      if (mainWin && !mainWin.isDestroyed()) {
        try {
          if (mode === 'minimize') {
            if (!mainWin.isMinimized()) mainWin.minimize();
          } else {
            mainWin.hide();
          }
        } catch (e) {}
      }
      if (mode !== 'minimize' && onEnterBackground) onEnterBackground();

      if (inBase && state.hasCustomPos && Number.isFinite(state.centerX) && Number.isFinite(state.centerY)) {
        const clamped = clampCenterToDisplays(state.centerX, state.centerY);
        const targetScale = Number.isFinite(state.scale) ? state.scale : startScale;
        animateTo(clamped.centerX, clamped.centerY, targetScale, 520);
      }
    }, 20);
    return true;
  }

  async function onMainClose(mainWin) {
    return detachFromMain(mainWin, 'close');
  }

  async function onMainMinimize(mainWin) {
    return detachFromMain(mainWin, 'minimize');
  }

  async function onMainOpen(mainWin) {
    if (!visible || docking || !maskotWin || maskotWin.isDestroyed()) {
      suppressMainOrb(false);
      return;
    }
    stopAnim();
    docking = true;
    suppressMainOrb(true);

    const wasMin = Boolean(mainWin && !mainWin.isDestroyed() && mainWin.isMinimized());
    if (mainWin && !mainWin.isDestroyed()) {
      if (wasMin) mainWin.restore();
      mainWin.show();
      mainWin.focus();
    }
    if (onLeaveBackground) onLeaveBackground();

    try { maskotWin.setAlwaysOnTop(true, 'floating'); } catch (e) {}
    try { maskotWin.setIgnoreMouseEvents(true, { forward: true }); } catch (e) {}
    pushLayout(cur.scale, false, { docking: true, fadeOut: false });

    // Wait for Windows restore/layout to settle before reading final anchor coordinates
    await new Promise((r) => setTimeout(r, wasMin ? 140 : 40));
    const anchor = await queryMainAnchor(mainWin);

    // If the user is not in Base Studio, don't glide — just open the window and vanish the orb
    if (anchor.studio && anchor.studio !== 'base') {
      suppressMainOrb(false);
      pushLayout(cur.scale, true, { docking: true, fadeOut: true });
      setTimeout(() => {
        if (maskotWin && !maskotWin.isDestroyed()) {
          try { maskotWin.hide(); } catch (e) {}
        }
        visible = false;
        docking = false;
        pushLayout(cur.scale, true, { docking: false, fadeOut: false });
        emitState();
      }, 150);
      return;
    }

    const targetScale = clamp(anchor.scale || 0.85, MIN_SCALE, MAX_SCALE);

    animateTo(anchor.centerX, anchor.centerY, targetScale, 480, () => {
      // Smooth 150ms crossfade: fade in-app orb in while fading floating orb out at the exact same spot
      suppressMainOrb(false);
      pushLayout(targetScale, true, { docking: true, fadeOut: true });
      setTimeout(() => {
        if (maskotWin && !maskotWin.isDestroyed() && docking) {
          try { maskotWin.hide(); } catch (e) {}
        }
        visible = false;
        docking = false;
        pushLayout(targetScale, true, { docking: false, fadeOut: false });
        emitState();
      }, 160);
    });
  }

  function setEnabled(on) {
    const next = Boolean(on);
    if (state.enabled === next) return publicState();
    state.enabled = next;
    saveState();
    if (next) {
      ensureWindow();
    } else if (visible && maskotWin && !maskotWin.isDestroyed()) {
      stopAnim();
      try { maskotWin.hide(); } catch (e) {}
      visible = false;
      docking = false;
    }
    emitState();
    return publicState();
  }

  function resetPosition() {
    state.hasCustomPos = false;
    state.centerX = null;
    state.centerY = null;
    state.scale = null;
    saveState();
    if (visible && lastAnchor) {
      animateTo(lastAnchor.centerX, lastAnchor.centerY, lastAnchor.scale || 0.85, 420);
    }
    emitState();
    return publicState();
  }

  function dragBegin() {
    if (!visible || docking) return;
    stopAnim();
    const pt = screen.getCursorScreenPoint();
    dragStart = { ptX: pt.x, ptY: pt.y, cx: cur.centerX, cy: cur.centerY };
  }

  function dragMove() {
    if (!dragStart || !visible || docking) return;
    const pt = screen.getCursorScreenPoint();
    const nx = dragStart.cx + (pt.x - dragStart.ptX);
    const ny = dragStart.cy + (pt.y - dragStart.ptY);
    const clamped = clampCenterToDisplays(nx, ny);
    moveWinTo(clamped.centerX, clamped.centerY, true);
    state.hasCustomPos = true;
    state.centerX = clamped.centerX;
    state.centerY = clamped.centerY;
    state.scale = cur.scale;
  }

  function dragEnd() {
    if (!dragStart) return;
    dragStart = null;
    if (state.hasCustomPos) saveState();
  }

  function resizeScale(nextScale) {
    if (!visible || docking) return cur.scale;
    const sc = clamp(Number(nextScale) || cur.scale, MIN_SCALE, MAX_SCALE);
    cur.scale = sc;
    state.hasCustomPos = true;
    state.centerX = cur.centerX;
    state.centerY = cur.centerY;
    state.scale = sc;
    saveState();
    return sc;
  }

  function setIgnoreMouse(ignore) {
    if (!maskotWin || maskotWin.isDestroyed() || docking) return;
    try {
      maskotWin.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
    } catch (e) {}
  }

  function setTheme(theme) {
    if (maskotWin && !maskotWin.isDestroyed() && !maskotWin.webContents.isDestroyed()) {
      try { maskotWin.webContents.send('maskot:theme', theme); } catch (e) {}
    }
  }

  function isMaskotSender(contents) {
    return Boolean(maskotWin && !maskotWin.isDestroyed() && maskotWin.webContents === contents);
  }

  function destroy() {
    stopAnim();
    if (maskotWin && !maskotWin.isDestroyed()) {
      try { maskotWin.destroy(); } catch (e) {}
    }
    maskotWin = null;
    visible = false;
    docking = false;
    launching = false;
  }

  function prewarm() {
    if (state.enabled) ensureWindow();
  }

  return {
    state: publicState,
    isEnabled: () => state.enabled,
    isVisible: () => visible,
    isDocking: () => docking,
    isMaskotSender,
    prewarm,
    setEnabled,
    resetPosition,
    receiveAnchor,
    onMainClose,
    onMainMinimize,
    onMainOpen,
    dragBegin,
    dragMove,
    dragEnd,
    resizeScale,
    setIgnoreMouse,
    setTheme,
    destroy,
  };
}

module.exports = { createMaskotController };
