(() => {
  'use strict';

  // The Design pane: the library as a tree — the design systems, the slide templates and the designs made
  // here — each row with its own picture, so a style is recognised before its name is read. Hovering a row
  // floats a large preview next to the pointer, with its palette and fonts under it; picking one puts
  // "/design <name> " into the chat.

  const bridge = window.zenith && window.zenith.designs ? window.zenith.designs : null;
  const btn = document.getElementById('btnDesign');
  const body = document.querySelector('.files-body');
  const pane = document.getElementById('designPane');
  const listEl = document.getElementById('dsList');
  const emptyEl = document.getElementById('dsEmpty');
  const createBtn = document.getElementById('dsCreate');
  const peek = document.getElementById('dsPeek');
  const peekImg = peek ? peek.querySelector('img') : null;
  const peekMeta = peek ? peek.querySelector('.ds-peek-meta') : null;
  if (!btn || !body || !pane || !listEl) return;

  const CHEV = '<svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4l2.5 2.5L7.5 4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const X = '<svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';
  const OPEN_KEY = 'zenith-design-open';

  let open = false;
  let loaded = false;
  let data = { systems: [], templates: [], custom: [] };
  let hovered = null;
  let pointer = { x: 0, y: 0 };
  let peekRaf = 0;
  let trackPeek = false;

  const readOpen = () => { try { return JSON.parse(localStorage.getItem(OPEN_KEY)) || {}; } catch (e) { return {}; } };
  const writeOpen = (v) => { try { localStorage.setItem(OPEN_KEY, JSON.stringify(v)); } catch (e) {} };

  /* ---------- preview next to the pointer ---------- */
  function place() {
    if (!peek) return;
    const pad = 20;
    const w = peek.offsetWidth || 380, h = peek.offsetHeight || 200;
    let left = pointer.x + pad;
    let top = pointer.y - h / 2;
    if (left + w > window.innerWidth - 10) left = pointer.x - w - pad;
    if (left < 10) left = 10;
    top = Math.max(10, Math.min(window.innerHeight - h - 10, top));
    peek.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  }
  const COLOR_OK = /^[#a-z0-9(),.% -]{3,40}$/i;
  function paintMeta(d) {
    if (!peekMeta) return;
    peekMeta.textContent = '';
    for (const c of (d.colors || []).slice(0, 6)) {
      if (!COLOR_OK.test(String(c))) continue;
      const dot = document.createElement('span');
      dot.className = 'sw';
      dot.style.background = c;
      peekMeta.append(dot);
    }
    const fonts = (d.fonts || []).slice(0, 2).join(' · ');
    if (fonts) {
      const f = document.createElement('span');
      f.className = 'fn';
      f.textContent = fonts;
      peekMeta.append(f);
    }
  }
  function onPeekMove(e) {
    pointer = { x: e.clientX, y: e.clientY };
    if (peekRaf) return;
    peekRaf = requestAnimationFrame(() => { peekRaf = 0; place(); });
  }
  function track(on) {
    if (on === trackPeek) return;
    trackPeek = on;
    if (on) addEventListener('pointermove', onPeekMove, { passive: true });
    else removeEventListener('pointermove', onPeekMove);
  }
  function showPeek(d) {
    if (!peek || !peekImg) return;
    const src = d && d.image;
    if (!src) { hidePeek(); return; }
    if (peekImg.getAttribute('src') !== src) peekImg.setAttribute('src', src);
    paintMeta(d);
    peek.dataset.on = '1';
    track(true);
    place();
  }
  if (peekImg) peekImg.addEventListener('load', () => { if (peek && peek.dataset.on) place(); });
  function hidePeek() {
    if (!peek) return;
    delete peek.dataset.on;
    track(false);
  }

  /* ---------- rows ---------- */
  function thumb(d) {
    const img = document.createElement('img');
    img.className = 'ds-thumb';
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    const src = d.thumb || d.image;
    if (src) img.src = src;
    else img.dataset.none = '1';
    return img;
  }

  // the small line under a name: a system's family, a template's scheme and density, a custom design's style
  function subline(d) {
    if (d.group === 'system') return [d.family, d.scheme].filter(Boolean).join(' · ');
    if (d.group === 'template') return [d.scheme, d.density ? d.density + ' density' : ''].filter(Boolean).join(' · ');
    return [d.style || '', 'made here'].filter(Boolean).join(' · ');
  }

  function makeRow(d) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'ds-row';
    row.dataset.id = d.id;
    row.dataset.group = d.group || '';
    row.title = d.description || d.name;

    const text = document.createElement('span');
    text.className = 'ds-row-text';
    const name = document.createElement('span');
    name.className = 'ds-name';
    name.textContent = d.name;
    const sub = document.createElement('span');
    sub.className = 'ds-sub';
    sub.textContent = subline(d);
    text.append(name, sub);
    row.append(thumb(d), text);

    if (d.group === 'custom') {
      const x = document.createElement('span');
      x.className = 'ds-x';
      x.setAttribute('role', 'button');
      x.tabIndex = 0;
      x.title = 'Remove ' + d.name;
      x.setAttribute('aria-label', 'Remove ' + d.name);
      x.innerHTML = X;
      const kill = (e) => { e.stopPropagation(); e.preventDefault(); removeCustom(d); };
      x.addEventListener('click', kill);
      x.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') kill(e); });
      row.append(x);
    }

    row.addEventListener('click', () => choose(d));
    row.addEventListener('pointerenter', (e) => { hovered = d; pointer = { x: e.clientX, y: e.clientY }; showPeek(d); });
    row.addEventListener('pointermove', (e) => { if (hovered === d) pointer = { x: e.clientX, y: e.clientY }; });
    row.addEventListener('pointerleave', () => { if (hovered === d) { hovered = null; hidePeek(); } });
    row.addEventListener('focus', () => {
      const r = row.getBoundingClientRect();
      hovered = d; pointer = { x: r.right, y: r.top + r.height / 2 }; showPeek(d);
    });
    row.addEventListener('blur', () => { if (hovered === d) { hovered = null; hidePeek(); } });
    return row;
  }

  const SECTIONS = [
    { key: 'systems', title: 'Design systems', items: () => data.systems },
    { key: 'templates', title: 'Slide templates', items: () => data.templates, closed: true },
    { key: 'custom', title: 'Custom designs', items: () => data.custom, hint: 'Nothing made here yet — press Create your own.' },
  ];

  function paint() {
    listEl.textContent = '';
    const state = readOpen();
    for (const sec of SECTIONS) {
      const items = sec.items() || [];
      if (!items.length && sec.key !== 'custom') continue;
      const wrap = document.createElement('div');
      wrap.className = 'ds-sec';
      const isOpen = state[sec.key] === undefined ? !sec.closed : state[sec.key] !== false;
      wrap.dataset.open = String(isOpen);
      const head = document.createElement('button');
      head.type = 'button';
      head.className = 'ds-sec-head';
      head.setAttribute('aria-expanded', String(isOpen));
      head.innerHTML = '<span class="ds-chev">' + CHEV + '</span><span class="ds-sec-name"></span><span class="ds-count">' + items.length + '</span>';
      head.querySelector('.ds-sec-name').textContent = sec.title;
      head.addEventListener('click', () => {
        const next = wrap.dataset.open !== 'true';
        wrap.dataset.open = String(next);
        head.setAttribute('aria-expanded', String(next));
        const s = readOpen(); s[sec.key] = next; writeOpen(s);
      });
      wrap.append(head);
      const rows = document.createElement('div');
      rows.className = 'ds-rows';
      for (const d of items) rows.append(makeRow(d));
      if (!items.length && sec.hint) {
        const hint = document.createElement('div');
        hint.className = 'ds-hint';
        hint.textContent = sec.hint;
        rows.append(hint);
      }
      wrap.append(rows);
      listEl.append(wrap);
    }
  }

  /* ---------- actions ---------- */
  function choose(d) {
    document.dispatchEvent(new CustomEvent('zenith-draft', { detail: { text: '/design ' + d.name + ' ' } }));
    show(false);
  }

  async function removeCustom(d) {
    if (!bridge || !bridge.remove) return;
    try {
      const r = await bridge.remove(d.id);
      if (r && r.ok === false) return;
      data.custom = data.custom.filter((x) => x.id !== d.id);
      paint();
    } catch (e) { /* the next list will tell */ }
  }

  function normalize(v) {
    const o = v && typeof v === 'object' ? v : {};
    const list = (x) => (Array.isArray(x) ? x.filter((d) => d && d.id && d.name) : []);
    return { systems: list(o.systems), templates: list(o.templates), custom: list(o.custom) };
  }

  async function refresh() {
    if (!bridge) {
      emptyEl.textContent = 'Designs unavailable';
      emptyEl.hidden = false;
      return;
    }
    try {
      data = normalize(await bridge.list());
      loaded = true;
      emptyEl.hidden = true;
      paint();
    } catch (e) {
      if (!loaded) { emptyEl.textContent = 'Could not load designs'; emptyEl.hidden = false; }
    }
  }

  /* ---------- panel ---------- */
  function show(v) {
    if (v === open) return;
    const hadFocus = document.activeElement && pane.contains(document.activeElement);
    open = v;
    btn.setAttribute('aria-pressed', String(v));
    body.toggleAttribute('data-designs', v);
    pane.setAttribute('aria-hidden', String(!v));
    pane.inert = !v;
    body.querySelector('.files-scroll').inert = v || body.hasAttribute('data-plugins') || body.hasAttribute('data-brain');
    if (v) {
      document.dispatchEvent(new CustomEvent('zenith-pane', { detail: 'design' }));
      refresh();
    } else {
      hovered = null;
      hidePeek();
      if (hadFocus) btn.focus();
    }
  }

  btn.setAttribute('aria-pressed', 'false');
  btn.addEventListener('click', () => show(!open));
  if (createBtn) createBtn.addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('zenith-draft', { detail: { text: '/design-creator ' } }));
    show(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !open || e.defaultPrevented) return;
    const a = document.activeElement;
    if (a !== btn && !pane.contains(a)) return;
    e.preventDefault();
    show(false);
  });
  // The Plugins pane and this one share the same left column.
  document.addEventListener('zenith-pane', (e) => { if (e.detail !== 'design' && open) show(false); });

  try { if (bridge && bridge.onChange) bridge.onChange((v) => { data = normalize(v); loaded = true; paint(); }); } catch (e) {}
  refresh();
})();
