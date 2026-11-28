(() => {
  'use strict';
  const bridge = window.zenith && window.zenith.designs ? window.zenith.designs : null, W = () => window.ZWASM;
  const q = (id) => document.getElementById(id), btn = q('btnDesign'), body = document.querySelector('.files-body'), pane = q('designPane');
  const listEl = q('dsList'), emptyEl = q('dsEmpty'), createBtn = q('dsCreate'), peek = q('dsPeek');
  const peekImg = peek ? peek.querySelector('img') : null, peekMeta = peek ? peek.querySelector('.ds-peek-meta') : null;
  if (!btn || !body || !pane || !listEl) return;
  const OPEN_KEY = 'zenith-design-open', byId = new Map();
  let open = false, loaded = false, data = { systems: [], templates: [], custom: [] };
  let hovered = null, pointer = { x: 0, y: 0 }, peekRaf = 0, trackPeek = false;
  const readOpen = () => { try { return JSON.parse(localStorage.getItem(OPEN_KEY)) || {}; } catch (e) { return {}; } };
  const writeOpen = (v) => { try { localStorage.setItem(OPEN_KEY, JSON.stringify(v)); } catch (e) {} };
  const place = () => {
    if (peek) peek.style.transform = W().call('ui.panel.designs_peek_pos', { px: pointer.x, py: pointer.y, w: peek.offsetWidth, h: peek.offsetHeight, winW: window.innerWidth, winH: window.innerHeight, });
  };
  const onPeekMove = (e) => { pointer = { x: e.clientX, y: e.clientY }; if (!peekRaf) peekRaf = requestAnimationFrame(() => { peekRaf = 0; place(); }); };
  const track = (on) => { if (on === trackPeek) return; trackPeek = on; (on ? addEventListener : removeEventListener)('pointermove', onPeekMove, on ? { passive: true } : undefined); };
  function showPeek(d) {
    if (!peek || !peekImg || !(d && d.image)) return hidePeek(); if (peekImg.getAttribute('src') !== d.image) peekImg.setAttribute('src', d.image);
    if (peekMeta) peekMeta.innerHTML = W().call('ui.panel.ds_peek_meta', { colors: d.colors || [], fonts: d.fonts || [] }); peek.dataset.on = '1'; track(true); place();
  }
  function hidePeek() { if (peek) { delete peek.dataset.on; track(false); } }
  if (peekImg) peekImg.addEventListener('load', () => { if (peek && peek.dataset.on) place(); });
  function paint() {
    byId.clear(); for (const k of ['systems', 'templates', 'custom']) for (const d of (data[k] || [])) byId.set(d.id, d);
    listEl.innerHTML = W().call('ui.panel.designs_html', { data, open: readOpen() });
  }
  const choose = (d) => { document.dispatchEvent(new CustomEvent('zenith-draft', { detail: { text: '/design ' + d.name + ' ' } })); show(false); };
  async function removeCustom(d) {
    if (!bridge || !bridge.remove) return;
    try { const r = await bridge.remove(d.id); if (!r || r.ok !== false) { data.custom = data.custom.filter((x) => x.id !== d.id); paint(); } } catch (e) {}
  }
  listEl.addEventListener('click', (e) => {
    const head = e.target.closest('.ds-sec-head');
    if (head) {
      const wrap = head.closest('.ds-sec'), next = wrap.dataset.open !== 'true';
      wrap.dataset.open = String(next); head.setAttribute('aria-expanded', String(next));
      const s = readOpen(); s[wrap.dataset.sec] = next; writeOpen(s); return;
    }
    const rm = e.target.closest('.ds-x');
    if (rm) { e.stopPropagation(); e.preventDefault(); const d = byId.get(rm.closest('.ds-row')?.dataset.id); if (d) removeCustom(d); return; }
    const d = byId.get(e.target.closest('.ds-row')?.dataset.id); if (d) choose(d);
  });
  listEl.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('ds-x')) {
      e.preventDefault(); e.stopPropagation(); const d = byId.get(e.target.closest('.ds-row')?.dataset.id); if (d) removeCustom(d);
    }
  });
  listEl.addEventListener('pointerover', (e) => { const d = byId.get(e.target.closest('.ds-row')?.dataset.id); if (d && hovered !== d) { hovered = d; pointer = { x: e.clientX, y: e.clientY }; showPeek(d); } });
  listEl.addEventListener('pointermove', (e) => { const r = e.target.closest('.ds-row'); if (r && hovered && hovered.id === r.dataset.id) pointer = { x: e.clientX, y: e.clientY }; });
  listEl.addEventListener('pointerout', (e) => { const r = e.target.closest('.ds-row'); if (r && (!e.relatedTarget || !r.contains(e.relatedTarget)) && hovered && hovered.id === r.dataset.id) { hovered = null; hidePeek(); } });
  listEl.addEventListener('focusin', (e) => { const r = e.target.closest('.ds-row'), d = r && byId.get(r.dataset.id); if (d) { const rc = r.getBoundingClientRect(); hovered = d; pointer = { x: rc.right, y: rc.top + rc.height / 2 }; showPeek(d); } });
  listEl.addEventListener('focusout', (e) => { const r = e.target.closest('.ds-row'); if (r && hovered && hovered.id === r.dataset.id) { hovered = null; hidePeek(); } });
  const normalize = (v) => { const o = v && typeof v === 'object' ? v : {}, f = (x) => (Array.isArray(x) ? x.filter((d) => d && d.id && d.name) : []); return { systems: f(o.systems), templates: f(o.templates), custom: f(o.custom) }; };
  async function refresh() {
    if (!bridge) { emptyEl.textContent = 'Designs unavailable'; emptyEl.hidden = false; return; }
    try { data = normalize(await bridge.list()); loaded = true; emptyEl.hidden = true; paint(); }
    catch (e) { if (!loaded) { emptyEl.textContent = 'Could not load designs'; emptyEl.hidden = false; } }
  }
  function show(v) {
    if (v && btn.disabled) return;
    if (v === open) return;
    const hadFocus = document.activeElement && pane.contains(document.activeElement);
    open = v; btn.setAttribute('aria-pressed', String(v)); body.toggleAttribute('data-designs', v); pane.setAttribute('aria-hidden', String(!v)); pane.inert = !v;
    body.querySelector('.files-scroll').inert = v || body.hasAttribute('data-plugins') || body.hasAttribute('data-brain');
    if (v) { document.dispatchEvent(new CustomEvent('zenith-pane', { detail: 'design' })); refresh(); }
    else { hovered = null; hidePeek(); if (hadFocus) btn.focus(); }
  }
  btn.setAttribute('aria-pressed', 'false'); btn.addEventListener('click', () => show(!open));
  if (createBtn) createBtn.addEventListener('click', () => { document.dispatchEvent(new CustomEvent('zenith-draft', { detail: { text: '/design-creator ' } })); show(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open && !e.defaultPrevented && (document.activeElement === btn || pane.contains(document.activeElement))) { e.preventDefault(); show(false); } });
  document.addEventListener('zenith-pane', (e) => { if (e.detail !== 'design' && open) show(false); });
  document.addEventListener('zenith-studio-change', (e) => { if (e?.detail?.capabilities?.design === false && open) show(false); });
  try { if (bridge && bridge.onChange) bridge.onChange((v) => { data = normalize(v); loaded = true; paint(); }); } catch (e) {}
  refresh();
})();
