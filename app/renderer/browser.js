(() => {
  'use strict';
  const shell = window.zenith, W = () => window.ZWASM, appEl = document.querySelector('.app'), navBtn = document.getElementById('btnBrowser'), pane = document.getElementById('browserPane');
  const tabsEl = document.getElementById('bwTabs'), addBtn = document.getElementById('bwAdd'), backBtn = document.getElementById('bwBack');
  const fwdBtn = document.getElementById('bwFwd'), reloadBtn = document.getElementById('bwReload'), form = document.getElementById('bwForm');
  const urlInput = document.getElementById('bwUrl'), aiBadge = document.getElementById('bwAi'), closeBtn = document.getElementById('bwClose');
  const barEl = pane ? pane.querySelector('.bw-bar') : null, viewSlot = document.getElementById('browserView');
  if (!appEl || !navBtn || !pane || !viewSlot) return;
  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches, tabEls = new Map();
  let curState = { open: false, activeId: '', aiActive: false, tabs: [] };
  let editingUrl = false, revealTimer = 0, revealDone = true, resizeRaf = 0, lastActiveScrollId = '';
  let lastBounds = { x: 0, y: 0, width: 0, height: 0 };
  function pushBounds() {
    if (!shell || !shell.browser) return;
    const next = W().call('ui.panel.browser_bounds', { open: curState.open, revealDone, last: lastBounds, rect: curState.open && revealDone ? viewSlot.getBoundingClientRect() : null, });
    if (next) { lastBounds = next; shell.browser.setBounds(next); }
  }
  const scheduleResizeBounds = () => { if (curState.open && revealDone && !resizeRaf) resizeRaf = requestAnimationFrame(() => { resizeRaf = 0; pushBounds(); }); };
  function syncTabFade() {
    if (!tabsEl) return;
    const maxScroll = tabsEl.scrollWidth - tabsEl.clientWidth, sl = maxScroll > 2 && tabsEl.scrollLeft > 2, sr = maxScroll > 2 && tabsEl.scrollLeft < maxScroll - 2;
    if (tabsEl.hasAttribute('data-sl') !== sl) tabsEl.toggleAttribute('data-sl', sl); if (tabsEl.hasAttribute('data-sr') !== sr) tabsEl.toggleAttribute('data-sr', sr);
  }
  function scrollTabIntoView(tab) {
    if (!tabsEl || !tab) return;
    const l = tab.offsetLeft, r = l + tab.offsetWidth, vl = tabsEl.scrollLeft, vr = vl + tabsEl.clientWidth, target = l < vl ? Math.max(0, l - 6) : r > vr ? r - tabsEl.clientWidth + 6 : vl;
    if (target !== vl) tabsEl.scrollTo({ left: target, behavior: reduceMotion ? 'auto' : 'smooth' });
  }
  function selectTabOptimistic(id) {
    if (!curState.open) return; for (const [tid, el] of tabEls) el.setAttribute('aria-selected', String(tid === id));
    const t = (curState.tabs || []).find((x) => x.id === id);
    if (t) { if (barEl) barEl.toggleAttribute('data-loading', Boolean(t.loading)); backBtn.disabled = !t.canGoBack; fwdBtn.disabled = !t.canGoForward; if (!editingUrl) urlInput.value = t.url || ''; }
    lastActiveScrollId = id; scrollTabIntoView(tabEls.get(id));
  }
  function createTabEl(id) {
    const tab = document.createElement('div');
    tab.className = 'bw-tab'; tab.role = 'tab'; tab.tabIndex = 0; tab.dataset.tabId = id; tab.setAttribute('data-enter', ''); tab.innerHTML = W().call('ui.panel.browser_tab_html', {});
    const close = tab.querySelector('.bw-tab-x');
    close.addEventListener('pointerdown', (e) => e.stopPropagation()); close.addEventListener('mousedown', (e) => e.stopPropagation());
    close.addEventListener('click', (e) => { e.stopPropagation(); shell?.browser?.closeTab(id).catch(() => {}); });
    const go = () => { selectTabOptimistic(id); shell?.browser?.switchTab(id).catch(() => {}); };
    tab.addEventListener('pointerdown', (e) => { if (e.button === 1) e.preventDefault(); else if (e.button === 0 && !e.target.closest('.bw-tab-x')) go(); });
    tab.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === tab) { e.preventDefault(); go(); } });
    tab.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); shell?.browser?.closeTab(id).catch(() => {}); } });
    tab.addEventListener('animationend', (e) => { if (e.target === tab && e.animationName === 'bw-tab-in') tab.removeAttribute('data-enter'); }); return tab;
  }
  function renderTabs(plan) {
    const list = plan.tabs, want = new Set(list.map((t) => t.id));
    for (const [id, el] of [...tabEls.entries()]) if (!want.has(id)) {
      tabEls.delete(id); if (!list.length || reduceMotion) el.remove();
      else { el.setAttribute('data-closing', ''); el.inert = true; setTimeout(() => { el.remove(); syncTabFade(); }, 130); }
    }
    let anchor = null;
    for (const t of list) {
      let tab = tabEls.get(t.id);
      if (!tab) { tab = createTabEl(t.id); tabEls.set(t.id, tab); }
      const after = anchor ? anchor.nextElementSibling : tabsEl.firstElementChild;
      if (tab !== after) tabsEl.insertBefore(tab, after || null); anchor = tab; if (tab.getAttribute('aria-selected') !== String(t.active)) tab.setAttribute('aria-selected', String(t.active));
      if (t.loading !== tab.hasAttribute('data-loading')) tab.toggleAttribute('data-loading', t.loading); if (tab.title !== t.hint) tab.title = t.hint;
      const titleEl = tab.querySelector('.bw-tab-title');
      if (titleEl && titleEl.textContent !== t.title) titleEl.textContent = t.title;
    }
    if (!list.length) { lastActiveScrollId = ''; tabsEl.querySelectorAll('.bw-tab').forEach((el) => el.remove()); }
    else if (plan.activeId && plan.activeId !== lastActiveScrollId) { lastActiveScrollId = plan.activeId; scrollTabIntoView(tabEls.get(plan.activeId)); }
    requestAnimationFrame(syncTabFade);
  }
  const cancelReveal = () => { clearTimeout(revealTimer); revealTimer = 0; };
  function applyState(next) {
    const wasOpen = curState.open, plan = W().call('ui.panel.browser_state_plan', { state: next }), open = plan.open;
    curState = next && typeof next === 'object' ? next : { open: false, activeId: '', aiActive: false, tabs: [] }; if (open && window.ZMANAGERS) window.ZMANAGERS.show(false);
    appEl.toggleAttribute('data-browser', open); navBtn.setAttribute('aria-pressed', String(open)); pane.setAttribute('aria-hidden', String(!open)); pane.inert = !open;
    if (aiBadge) aiBadge.hidden = plan.aiHidden; renderTabs(plan);
    if (barEl) barEl.toggleAttribute('data-loading', plan.barLoading); backBtn.disabled = plan.backDisabled; fwdBtn.disabled = plan.fwdDisabled; if (!editingUrl) urlInput.value = plan.urlVal;
    if (open && !wasOpen) {
      cancelReveal(); revealDone = reduceMotion;
      const finish = () => { if (curState.open && !revealDone) { cancelReveal(); revealDone = true; pushBounds(); if (!plan.urlVal) urlInput.focus({ preventScroll: true }); } };
      if (reduceMotion) { pushBounds(); if (!plan.urlVal) urlInput.focus({ preventScroll: true }); }
      else {
        const onEnd = (e) => { if (e.target === pane && (e.propertyName === 'opacity' || e.propertyName === 'transform')) { pane.removeEventListener('transitionend', onEnd); finish(); } };
        pane.addEventListener('transitionend', onEnd); revealTimer = setTimeout(() => { pane.removeEventListener('transitionend', onEnd); finish(); }, 220);
      }
    } else if (open) pushBounds();
    else if (wasOpen) { cancelReveal(); revealDone = true; pushBounds(); document.dispatchEvent(new CustomEvent('zenith-wake')); }
  }
  if (tabsEl) {
    tabsEl.addEventListener('scroll', syncTabFade, { passive: true });
    tabsEl.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && tabsEl.scrollWidth > tabsEl.clientWidth) { e.preventDefault(); tabsEl.scrollLeft += e.deltaY; } }, { passive: false });
  }
  const newTab = () => shell?.browser?.open({ newTab: true }).then(() => { urlInput.value = ''; urlInput.focus(); }).catch(() => {});
  navBtn.addEventListener('click', () => { if (!navBtn.disabled) shell?.browser?.toggle().catch(() => {}); }); addBtn.addEventListener('click', newTab);
  document.addEventListener('zenith-studio-change', (e) => { if (e?.detail?.capabilities?.browser === false && curState.open) shell?.browser?.closeAll().catch(() => {}); });
  backBtn.addEventListener('click', () => shell?.browser?.back().catch(() => {})); fwdBtn.addEventListener('click', () => shell?.browser?.forward().catch(() => {}));
  reloadBtn.addEventListener('click', () => shell?.browser?.reload().catch(() => {})); closeBtn.addEventListener('click', () => shell?.browser?.closeAll().catch(() => {}));
  urlInput.addEventListener('focus', () => { editingUrl = true; urlInput.select(); });
  urlInput.addEventListener('blur', () => { editingUrl = false; const a = (curState.tabs || []).find((t) => t.id === curState.activeId); if (a) urlInput.value = a.url || ''; });
  urlInput.addEventListener('keydown', (e) => { if (e.key === 'Escape') { editingUrl = false; const a = (curState.tabs || []).find((t) => t.id === curState.activeId); urlInput.value = a ? (a.url || '') : ''; urlInput.blur(); } });
  form.addEventListener('submit', (e) => { e.preventDefault(); const val = urlInput.value.trim(); if (val && shell?.browser) { editingUrl = false; urlInput.blur(); shell.browser.open({ url: val }).catch(() => {}); } });
  document.addEventListener('keydown', (e) => {
    if (!curState.open) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if ((mod && k === 'l') || (e.altKey && k === 'd')) { e.preventDefault(); urlInput.focus(); urlInput.select(); }
    else if (mod && k === 't' && !e.shiftKey) { e.preventDefault(); newTab(); }
    else if (mod && k === 'w' && curState.activeId) { e.preventDefault(); shell?.browser?.closeTab(curState.activeId).catch(() => {}); }
  }); if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { scheduleResizeBounds(); syncTabFade(); }).observe(viewSlot); window.addEventListener('resize', scheduleResizeBounds);
  if (shell && shell.browser) { shell.browser.state().then(applyState).catch(() => {}); shell.browser.onChange(applyState); }
})();
