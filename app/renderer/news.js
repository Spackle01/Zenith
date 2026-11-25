(() => {
  'use strict';

  const bridge = window.zenith && window.zenith.news ? window.zenith.news : null;
  const body = document.querySelector('.files-body'), pane = document.getElementById('newsPane');
  const grid = document.getElementById('newsGrid'), btn = document.getElementById('btnAgents');
  if (!body || !pane || !grid || !btn) return;

  const reduce = matchMedia('(prefers-reduced-motion: reduce)'), KEY = 'zenith.displayAgents';
  const PANES = ['data-agents', 'data-plugins', 'data-designs', 'data-brain'], W = () => window.ZWASM, { el } = window.ZDOM;
  const shown = () => !PANES.some((a) => body.hasAttribute(a)), cards = new Map();
  let agents = false, uid = 0, first = true, latest = null, dirty = false, timer = 0, lastRun = 0, mark = null, empty = null;
  try { agents = localStorage.getItem(KEY) === '1'; } catch (e) {}

  function liven() {
    if (!mark || !empty) return;
    if (!shown() || empty.classList.contains('off')) mark.stop();
    else if (reduce.matches) { mark.stop(); mark.frame(2.6); } else mark.play();
  }
  function sync() {
    body.toggleAttribute('data-agents', agents); btn.setAttribute('aria-pressed', String(agents));
    const on = shown(); pane.inert = !on; pane.setAttribute('aria-hidden', String(!on));
    liven(); if (on && dirty) schedule();
  }
  btn.addEventListener('click', () => { agents = !agents; try { localStorage.setItem(KEY, agents ? '1' : '0'); } catch (e) {} sync(); });
  new MutationObserver(sync).observe(body, { attributes: true, attributeFilter: PANES.filter((a) => a !== 'data-agents') });

  const setText = (node, v, flash) => {
    if (!node) return; v = v == null ? '' : String(v); if (node.textContent === v) return;
    node.textContent = v; if (flash && v) { node.classList.remove('chg'); void node.offsetWidth; node.classList.add('chg'); }
  };
  function countTo(node, to, f) {
    if (!node) return;
    const from = typeof node._n === 'number' ? node._n : 0; node._n = to; cancelAnimationFrame(node._raf);
    if (reduce.matches || from === to || !node.isConnected) { node.textContent = f(to); return; }
    const t0 = performance.now();
    const tick = (t) => { const k = Math.min(1, (t - t0) / 750); node.textContent = f(from + (to - from) * (1 - Math.pow(1 - k, 3))); if (k < 1) node._raf = requestAnimationFrame(tick); };
    node._raf = requestAnimationFrame(tick);
  }
  function setFigure(node, s, flash) {
    const m = /^(-?\d+(?:\.\d+)?)(.*)$/.exec(String(s || ''));
    if (!m || m[2].length > 5) { if (node) node._n = undefined; return setText(node, s, flash); }
    countTo(node, Number(m[1]), (v) => v.toFixed((m[1].split('.')[1] || '').length) + m[2]);
  }
  function setChip(chip, text, tone) {
    if (!chip) return; const t = String(text || '').trim(); chip.hidden = !t; if (!t) return;
    setText(chip, t.replace(/^[+\-−]\s*/, '')); chip.dataset.dir = /^\+/.test(t) ? 'up' : /^[-−]/.test(t) ? 'down' : ''; chip.dataset.tone = tone || '';
  }
  function setFrame(f, src) {
    if (!f || f._src === src) return; f._src = src; const img = f.querySelector('img');
    f.removeAttribute('data-broken'); f.setAttribute('data-load', '');
    img.onload = () => f.removeAttribute('data-load'); img.onerror = () => { f.removeAttribute('data-load'); f.setAttribute('data-broken', ''); }; img.src = src;
  }
  const draw = (p) => { if (p?.animate && !reduce.matches) p.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 900, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }); };

  function wireInteractions(c, tpl) {
    const m = c.main;
    if (tpl === 'files') m.querySelectorAll('.nfl-r').forEach((b) => b.addEventListener('click', (ev) => { ev.stopPropagation(); window.zenith?.fs?.open(b.dataset.path); }));
    else if (tpl === 'line') {
      const box = m.querySelector('.nl-chart'), s = m.querySelector('.nl-svg'), cur = m.querySelector('.nl-cur'), dot = m.querySelector('.nl-dot'), halo = m.querySelector('.nl-halo'), tip = m.querySelector('.nl-tip');
      c.lineAt = (i) => {
        const pts = c._pts || [], q = i == null ? pts[pts.length - 1] : pts[i];
        if (!q) { cur.style.opacity = tip.style.opacity = 0; return; }
        dot.setAttribute('cx', q[0]); dot.setAttribute('cy', q[1]); halo.setAttribute('cx', q[0]); halo.setAttribute('cy', q[1]);
        if (i == null) { cur.style.opacity = tip.style.opacity = 0; return; }
        cur.setAttribute('x1', q[0]); cur.setAttribute('x2', q[0]); cur.style.opacity = 1; tip.textContent = c._tips?.[i] || '';
        const wd = s.getBoundingClientRect().width; tip.style.left = Math.max(20, Math.min(wd - 20, (q[0] / 220) * wd)) + 'px'; tip.style.opacity = 1;
      };
      box.addEventListener('pointermove', (e) => { const r = s.getBoundingClientRect(), idx = W().call('ui.news.line_idx', { x: e.clientX - r.left, w: r.width, n: (c._pts || []).length }); if (idx != null) c.lineAt(idx); });
      box.addEventListener('pointerleave', () => c.lineAt(null));
    } else if (tpl === 'donut') {
      const total = m.querySelector('.ndn-total'), segs = [...m.querySelectorAll('.ndn-bar > i')], rows = [...m.querySelectorAll('.ndn-r')];
      c.donutHot = (i) => {
        segs.forEach((x, k) => x.classList.toggle('dim', i != null && k !== i)); rows.forEach((r, k) => r.classList.toggle('dim', i != null && k !== i));
        if (c._donut) total.textContent = i == null ? c._donut.total : c._donut.rows[i].pct + '  ' + c._donut.rows[i].label;
      };
      for (const list of [segs, rows]) list.forEach((x, i) => { x.addEventListener('pointerenter', () => c.donutHot(i)); x.addEventListener('pointerleave', () => c.donutHot(null)); });
    }
  }

  function applyOps(c, spec, isNew) {
    const m = c.main, qAll = (s) => m.querySelectorAll(s), q = (s) => m.querySelector(s);
    for (const o of (spec.ops || [])) {
      if (o.op === 'text') setText(q(o.sel), o.val, o.flash && !isNew);
      else if (o.op === 'countPct') countTo(q(o.sel), o.to, (x) => Math.round(x) + o.suf);
      else if (o.op === 'seg') { const s = q(o.sel); if (s) { s.style.flexGrow = String(o.cnt); s.hidden = !o.cnt; } }
      else if (o.op === 'doneLine') { const dl = q(o.sel); setText(dl, o.val); if (dl) dl.hidden = !o.val; }
      else if (o.op === 'row') { const r = qAll(o.sel)[o.idx]; if (r) { r.dataset.state = o.state; r.toggleAttribute('data-zero', o.zero); r.querySelector('.nb-track > i').style.setProperty('--v', String(o.v)); setText(r.querySelector('.nb-l'), o.label); setText(r.querySelector('.nb-n'), o.note); } }
      else if (o.op === 'frame') setFrame(q(o.sel), o.src);
      else if (o.op === 'gallery') { const g = qAll('.ng-i')[o.idx]; if (g) { setFrame(g.querySelector('.nm-frame'), o.src); setText(g.querySelector('.ng-c'), o.caption); } }
      else if (o.op === 'figure') setFigure(q(o.sel), o.val, true);
      else if (o.op === 'chip') setChip(q(o.sel), o.val, o.tone);
      else if (o.op === 'statBar') { const b = q(o.sel); if (b) { b.hidden = !o.has; b.firstElementChild.style.setProperty('--v', String(o.v)); } }
      else if (o.op === 'step') { const r = qAll('.ns-r')[o.idx]; if (r) { r.dataset.state = o.state; setText(r.querySelector('.ns-t'), o.label); } }
      else if (o.op === 'chartPath') { const ln = q(o.lineSel), ar = q(o.areaSel); if (c._lastPath !== o.linePath) { c._lastPath = o.linePath; ln.setAttribute('d', o.linePath || ''); ar.setAttribute('d', o.areaPath || ''); draw(ln); } }
      else if (o.op === 'lineMeta') { c._pts = o.pts; c._tips = o.tips; c.lineAt?.(null); const ax = qAll('.nl-axis > span'); setText(ax[0], o.a0); setText(ax[1], o.a1); setText(q('.nl-ymax'), o.ymax); setText(q('.nl-ymin'), o.ymin); }
      else if (o.op === 'toggleAttr') q(o.sel)?.toggleAttribute(o.attr, o.on);
      else if (o.op === 'col') { const ec = qAll('.nco-c')[o.idx]; if (ec) { ec.querySelector('.nco-b').style.setProperty('--v', String(o.ratio)); const ve = ec.querySelector('.nco-v'); ve.style.setProperty('--v', String(o.ratio)); setText(ve, o.val); setText(ec.querySelector('.nco-l'), o.label); ec.toggleAttribute('data-hi', o.hi); } }
      else if (o.op === 'donut') { c._donut = o.data; qAll('.ndn-bar > i').forEach((s, i) => { if (o.data.rows?.[i]) s.style.flexGrow = String(o.data.rows[i].grow); }); qAll('.ndn-r').forEach((r, i) => { const w = o.data.rows?.[i]; if (w) { setText(r.children[1], w.label); setText(r.children[2], w.val); setText(r.children[3], w.pct); } }); c.donutHot?.(null); }
      else if (o.op === 'gauge') { q('.ngg-val')?.style.setProperty('--v', String(o.v)); const nm = q('.ngg-n > span'); if (o.custom) { nm._n = undefined; setText(nm, o.num, true); } else countTo(nm, o.pct, (x) => Math.round(x) + '%'); }
      else if (o.op === 'dots') { qAll('.ndt-g > i').forEach((d, i) => { d.dataset.s = o.states[i] || 'todo'; }); setFigure(q('.nn-num'), o.num, true); }
      else if (o.op === 'ring') { const r = qAll('.nri-c')[o.idx]; if (r) { r.querySelector('.arc').style.setProperty('--v', String(o.v)); r.toggleAttribute('data-full', o.full); countTo(r.querySelector('.nri-n'), o.pct, (x) => String(Math.round(x))); setText(r.querySelector('.nri-l'), o.label); } }
      else if (o.op === 'cmpRow') { const r = qAll(o.sel)[o.idx]; if (r) { setText(r.querySelector('.nb-l'), o.label); setText(r.querySelector('.nb-n'), o.val); r.querySelector('.nb-track > i').style.setProperty('--v', String(o.ratio)); if (o.sel === '.nrk-r') r.toggleAttribute('data-top', o.top); } }
    }
  }

  empty = el('div', 'news-empty'); mark = window.ZMELT ? window.ZMELT.make() : null;
  if (mark) empty.append(mark.el); pane.append(empty); liven();
  const ago = (ms) => { const s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return s < 8 ? 'now' : s < 60 ? s + ' s ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago'; };

  function fill(c, d, isNew, grow) {
    const spec = W().call('ui.news.card_spec', { data: d, uid: c.uid, grow: Boolean(grow && !reduce.matches) });
    c.data = d; c.el.dataset.t = d.template; c.el.dataset.tone = d.tone; c.el.dataset.size = d.size;
    c.el.toggleAttribute('data-done', Boolean(spec.done)); c.el.toggleAttribute('data-live', Boolean(spec.live));
    setText(c.tag, spec.tag, !isNew); setText(c.count, spec.count);
    if (c.sig !== spec.sig) { c.sig = spec.sig; c._lastPath = ''; c.main.innerHTML = spec.mainHtml || ''; wireInteractions(c, spec.template); }
    applyOps(c, spec, isNew);
    setText(c.detail, spec.detail); setText(c.metaWho, spec.who); c.metaAgo.textContent = ago(c.changedAt);
  }

  function create(d) {
    const c = { id: d.id, uid: ++uid, el: el('article', 'nc'), sig: null, json: '', changedAt: Date.now(), open: false, flashT: 0 };
    c.el.tabIndex = 0; c.el.setAttribute('role', 'button'); c.el.setAttribute('aria-expanded', 'false');
    const top = el('div', 'nc-top'), more = el('div', 'nc-more'), inner = el('div', 'nc-more-in'), meta = el('div', 'nc-meta');
    c.tag = el('span', 'nc-tag'); c.count = el('span', 'nc-count'); c.live = el('i', 'nc-live'); c.dot = el('i', 'nc-dot');
    c.main = el('div', 'nc-main'); c.detail = el('p', 'nc-detail'); c.metaWho = el('span'); c.metaAgo = el('span');
    top.append(c.tag, c.count, c.live, c.dot); meta.append(c.metaWho, c.metaAgo); inner.append(c.detail, meta); more.append(inner); c.el.append(top, c.main, more);
    return c;
  }

  function render(list) {
    dirty = false; const seen = new Set();
    list.forEach((d, i) => {
      seen.add(d.id); let c = cards.get(d.id); const json = JSON.stringify(d);
      if (!c) {
        c = create(d); cards.set(d.id, c); fill(c, d, true, true);
        const born = c; requestAnimationFrame(() => requestAnimationFrame(() => { if (cards.get(born.id) === born && born.data) fill(born, born.data, true, false); }));
        if (!reduce.matches) {
          c.el.setAttribute('data-enter', ''); if (first) c.el.style.animationDelay = Math.min(i, 6) * 70 + 'ms';
          c.el.addEventListener('animationend', () => { c.el.removeAttribute('data-enter'); c.el.style.animationDelay = ''; }, { once: true });
        }
        if (!first) c.el.setAttribute('data-fresh', '');
      } else if (c.json !== json) {
        fill(c, d, false, false); c.changedAt = Date.now(); if (!c.open) c.el.setAttribute('data-fresh', '');
        if (!reduce.matches) { c.el.removeAttribute('data-flash'); void c.el.offsetWidth; c.el.setAttribute('data-flash', ''); clearTimeout(c.flashT); c.flashT = setTimeout(() => c.el.removeAttribute('data-flash'), 1500); }
      }
      c.json = json;
    });
    for (const [id, c] of cards) if (!seen.has(id)) { cards.delete(id); c.el.setAttribute('data-leave', ''); setTimeout(() => c.el.remove(), reduce.matches ? 0 : 340); }
    let anchor = null;
    for (const d of list) { const c = cards.get(d.id), next = anchor ? anchor.nextElementSibling : grid.firstElementChild; if (next !== c.el) grid.insertBefore(c.el, next); anchor = c.el; }
    empty.classList.toggle('off', list.length > 0); liven(); first = false;
  }

  function schedule() { if (!timer) timer = setTimeout(() => { timer = 0; lastRun = performance.now(); if (latest) render(latest); }, Math.max(0, 200 - (performance.now() - lastRun))); }
  function receive(list) { latest = Array.isArray(list) ? list : []; if (!shown()) { dirty = true; return; } schedule(); }
  function toggle(c) {
    c.open = !c.open; c.el.toggleAttribute('data-open', c.open); c.el.setAttribute('aria-expanded', String(c.open));
    c.el.removeAttribute('data-fresh'); c.metaAgo.textContent = ago(c.changedAt);
    if (c.open) setTimeout(() => { if (c.open && c.el.isConnected) c.el.scrollIntoView({ block: 'nearest', behavior: reduce.matches ? 'auto' : 'smooth' }); }, 220);
  }
  const cardOf = (n) => { const a = n.closest?.('.nc'); if (!a) return null; for (const c of cards.values()) if (c.el === a) return c; return null; };
  grid.addEventListener('click', (e) => { const c = cardOf(e.target); if (c) toggle(c); });
  grid.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest?.('.nfl-r')) { const c = cardOf(e.target); if (c && e.target === c.el) { e.preventDefault(); toggle(c); } } });
  const unfresh = (e) => { const c = cardOf(e.target); if (c) c.el.removeAttribute('data-fresh'); };
  grid.addEventListener('pointerover', unfresh); grid.addEventListener('focusin', unfresh);
  setInterval(() => { if (!document.hidden) for (const c of cards.values()) if (c.open) c.metaAgo.textContent = ago(c.changedAt); }, 15000);
  sync(); if (bridge) { bridge.onChange(receive); bridge.list().then(receive).catch(() => {}); }
  window.ZNEWS = { render: receive, cards };
})();
