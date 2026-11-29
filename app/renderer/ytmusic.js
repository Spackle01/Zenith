(() => {
  'use strict';
  // YouTube Music: while its top-bar button is on, the panel takes the chat column. The page is a native view the main process lays
  // over #ytmView, so this file keeps that rectangle current and shows the state (playing, ads blocked) in the frame around it.
  const shell = window.zenith, appEl = document.querySelector('.app'), navBtn = document.getElementById('btnYtMusic'), pane = document.getElementById('ytmPane');
  const slot = document.getElementById('ytmView'), backBtn = document.getElementById('ytmBack'), homeBtn = document.getElementById('ytmHome');
  const reloadBtn = document.getElementById('ytmReload'), shield = document.getElementById('ytmShield'), blockedEl = document.getElementById('ytmBlocked');
  if (!appEl || !navBtn || !pane || !slot || !shell || !shell.ytmusic) return;
  const api = shell.ytmusic, reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let st = { open: false, ready: false, playing: false, loading: false, canGoBack: false, title: '', blocked: 0 };
  let revealDone = true, revealTimer = 0, raf = 0, lastSig = '';
  function pushBounds() {
    const r = st.open && revealDone ? slot.getBoundingClientRect() : null;
    const b = r ? { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) } : { x: 0, y: 0, width: 0, height: 0 };
    const sig = b.x + ',' + b.y + ',' + b.width + ',' + b.height; if (sig === lastSig) return; lastSig = sig; api.setBounds(b);
  }
  // The colour behind the view (the phone screen in light themes, else the stage, which darkens with the agent orb). The page paints
  // itself in it, so it looks bare while its frosted bars still have something solid to blur.
  const stage = document.querySelector('.stage'), screenEl = slot.parentElement;
  let lastBg = '', bgTimer = 0;
  const solid = (el) => { const c = el ? getComputedStyle(el).backgroundColor : ''; return c && c !== 'transparent' && !/(?:,|\/)\s*0(?:\.0*)?\)$/.test(c) ? c : ''; };
  function pushBackdrop() {
    bgTimer = 0; if (typeof api.setBackdrop !== 'function') return;
    const c = [screenEl, pane, stage, document.body].map(solid).find(Boolean) || '';
    if (c && c !== lastBg) { lastBg = c; api.setBackdrop(c); }
  }
  const backdropSoon = () => { if (st.open && !bgTimer) bgTimer = setTimeout(pushBackdrop, 60); };
  const schedule = () => { if (st.open && revealDone && !raf) raf = requestAnimationFrame(() => { raf = 0; pushBounds(); }); };
  function apply(next) {
    if (!next || typeof next !== 'object') return;
    const wasOpen = st.open; st = { ...st, ...next };
    appEl.toggleAttribute('data-ytm', st.open); navBtn.setAttribute('aria-pressed', String(st.open)); pane.setAttribute('aria-hidden', String(!st.open)); pane.inert = !st.open;
    navBtn.toggleAttribute('data-playing', st.playing); navBtn.title = st.playing && st.title ? 'YouTube Music: ' + st.title : 'YouTube Music';
    pane.toggleAttribute('data-ready', st.ready); if (backBtn) backBtn.disabled = !st.canGoBack;
    if (blockedEl) blockedEl.textContent = String(st.blocked || 0);
    if (shield) { shield.toggleAttribute('data-hit', st.blocked > 0); shield.title = st.blocked ? 'Ad blocker on: ' + st.blocked + ' ads and trackers blocked' : 'Ad blocker on'; }
    if (st.open && !wasOpen) {
      pushBackdrop();
      // the native view cannot fade with the frame, so it comes in once the frame has settled
      clearTimeout(revealTimer); revealDone = reduceMotion;
      if (reduceMotion) pushBounds();
      else {
        const finish = () => { pane.removeEventListener('transitionend', onEnd); clearTimeout(revealTimer); if (st.open && !revealDone) { revealDone = true; pushBounds(); } };
        const onEnd = (e) => { if (e.target === pane && (e.propertyName === 'opacity' || e.propertyName === 'transform')) finish(); };
        pane.addEventListener('transitionend', onEnd); revealTimer = setTimeout(finish, 240);
      }
    } else if (!st.open && wasOpen) { clearTimeout(revealTimer); revealDone = true; pushBounds(); document.dispatchEvent(new CustomEvent('zenith-wake')); }
    else pushBounds();
  }
  navBtn.addEventListener('click', () => { api.toggle().then(apply).catch(() => {}); });
  if (backBtn) backBtn.addEventListener('click', () => api.back().catch(() => {}));
  if (homeBtn) homeBtn.addEventListener('click', () => api.home().catch(() => {}));
  if (reloadBtn) reloadBtn.addEventListener('click', () => api.reload().catch(() => {}));
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(schedule).observe(slot);
  window.addEventListener('resize', schedule);
  // the column moves when the file panel folds; follow it while the grid animates
  document.addEventListener('transitionend', (e) => { if (st.open && e.target && e.target.classList && e.target.classList.contains('main')) schedule(); });
  // theme switches and the orb darkening the stage change the colour behind the panel; a theme may ease in, so look again after it
  if (typeof MutationObserver !== 'undefined') {
    const mo = new MutationObserver(() => { backdropSoon(); setTimeout(backdropSoon, 420); });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
    mo.observe(appEl, { attributes: true });
    if (stage) mo.observe(stage, { attributes: true, attributeFilter: ['style'] });
  }
  if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { backdropSoon(); setTimeout(backdropSoon, 420); });
  // What the music sounds like right now, for the agent orb (app.js): [loudness, bass, mids, highs, beat], each 0..1, or null once
  // nothing has come for a moment (paused, stopped, the panel gone).
  let levels = null, levelsAt = 0;
  window.ZenithMusic = { levels: (now) => (levels && (now || performance.now()) - levelsAt < 400 ? levels : null) };
  if (typeof api.onLevel === 'function') {
    api.onLevel((v) => {
      if (!Array.isArray(v)) return; levels = v.some((x) => x > 0) ? v : null; levelsAt = performance.now();
      if (levels) document.dispatchEvent(new Event('zenith-music'));
    });
  }
  api.state().then(apply).catch(() => {}); api.onChange(apply);
})();
