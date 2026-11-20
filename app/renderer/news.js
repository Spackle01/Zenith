(() => {
  'use strict';

  // The left window. By default it shows the news column: blocks that the lead and the managers write while the team works
  // (news.cjs, the news_post tool), drawn here from nineteen templates. The button at the bottom left, "Display Agents", swaps it
  // for the agent tree (app.js) with the count of the agents at work on top.
  //   - One card per topic, kept by its id: a change patches the card in place (rings, bars and columns glide to their new value,
  //     a figure counts up, a line draws itself again, changed words come into focus) instead of building it again, so the column
  //     never grows into a feed.
  //   - A burst of changes is drawn at most five times a second, and nothing is drawn while another pane or the tree is shown;
  //     the latest list is drawn when the column comes back.
  //   - A card opens in place for more (the detail, a larger picture, who and when); the dot on it says it changed since you looked.
  //     The charts answer the pointer: the line shows the value under it, the donut lights one share.
  // Every text goes in with textContent: what an agent wrote is never read as markup.

  const bridge = window.zenith && window.zenith.news ? window.zenith.news : null;
  const body = document.querySelector('.files-body');
  const pane = document.getElementById('newsPane');
  const grid = document.getElementById('newsGrid');
  const btn = document.getElementById('btnAgents');
  if (!body || !pane || !grid || !btn) return;

  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const NS = 'http://www.w3.org/2000/svg';
  const KEY = 'zenith.displayAgents';
  const PANES = ['data-agents', 'data-plugins', 'data-designs', 'data-brain'];
  const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const TINT = [1, 0.66, 0.42, 0.26, 0.16, 0.1];     // the shades of ink that tell the parts of a chart apart

  /* ---------- Display Agents ---------- */
  let agents = false;
  try { agents = localStorage.getItem(KEY) === '1'; } catch (e) { /* off is the default */ }
  const shown = () => !PANES.some((a) => body.hasAttribute(a));
  let mark = null, empty = null;   // the waiting mark and the element that holds it
  function liven() {
    if (!mark || !empty) return;
    if (!shown() || empty.classList.contains('off')) mark.stop();
    else if (reduce.matches) { mark.stop(); mark.frame(2.6); }
    else mark.play();
  }
  function sync() {
    body.toggleAttribute('data-agents', agents);
    btn.setAttribute('aria-pressed', String(agents));
    const on = shown();
    pane.inert = !on;
    pane.setAttribute('aria-hidden', String(!on));
    liven();
    if (on && dirty) schedule();
  }
  btn.addEventListener('click', () => {
    agents = !agents;
    try { localStorage.setItem(KEY, agents ? '1' : '0'); } catch (e) { /* the choice just is not remembered */ }
    sync();
  });
  new MutationObserver(sync).observe(body, { attributes: true, attributeFilter: PANES.filter((a) => a !== 'data-agents') });

  /* ---------- small helpers ---------- */
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const svg = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  const setText = (node, v, flash) => {
    v = v == null ? '' : String(v);
    if (node.textContent === v) return;
    node.textContent = v;
    if (flash && v) { node.classList.remove('chg'); void node.offsetWidth; node.classList.add('chg'); }
  };
  const pct = (v) => Math.round((v || 0) * 100);
  // a number for a chart: 4.2, 12, 3.4k; a unit follows it (a percent sign directly, a word after a space)
  const fmt = (v, u) => {
    const a = Math.abs(v);
    const s = a >= 10000 ? (v / 1000).toFixed(a >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'k' : String(Math.round(v * 100) / 100);
    return s + (u ? (u === '%' ? '%' : ' ' + u) : '');
  };
  const sum = (list) => list.reduce((s, i) => s + i.value, 0);
  let uid = 0;

  // A figure counts up to its new value; a text that is not a number is just set.
  function countTo(node, to, f) {
    const from = typeof node._n === 'number' ? node._n : 0;
    node._n = to;
    cancelAnimationFrame(node._raf);
    if (reduce.matches || from === to || !node.isConnected) { node.textContent = f(to); return; }
    const t0 = performance.now(), dur = 750;
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      node.textContent = f(from + (to - from) * e);
      if (k < 1) node._raf = requestAnimationFrame(tick);
    };
    node._raf = requestAnimationFrame(tick);
  }
  function setFigure(node, s, flash) {
    const m = /^(-?\d+(?:\.\d+)?)(.*)$/.exec(String(s || ''));
    if (!m || m[2].length > 5) { node._n = undefined; setText(node, s, flash); return; }
    const dec = (m[1].split('.')[1] || '').length;
    countTo(node, Number(m[1]), (v) => v.toFixed(dec) + m[2]);
  }

  // a change next to a figure: an arrow that points the way it went
  function setChip(chip, text, tone) {
    const t = String(text || '').trim();
    chip.hidden = !t;
    if (!t) return;
    setText(chip, t.replace(/^[+\-−]\s*/, ''));
    chip.dataset.dir = /^\+/.test(t) ? 'up' : /^[-−]/.test(t) ? 'down' : '';
    chip.dataset.tone = tone || '';
  }
  // the change between two values, when the agent gave none
  const change = (a, b) => {
    if (!a) return '';
    const p = ((b - a) / Math.abs(a)) * 100, m = Math.abs(p);
    return (p >= 0 ? '+' : '−') + (m < 10 ? m.toFixed(1).replace(/\.0$/, '') : String(Math.round(m))) + '%';
  };

  // A picture comes in blurred and sharpens when it has loaded; one that cannot load leaves a quiet frame.
  function frame(src) {
    const f = el('div', 'nm-frame');
    const img = el('img');
    img.alt = ''; img.draggable = false; img.decoding = 'async'; img.loading = 'lazy';
    f.append(img);
    f._img = img;
    setFrame(f, src);
    return f;
  }
  function setFrame(f, src) {
    if (f._src === src) return;
    f._src = src;
    f.removeAttribute('data-broken');
    f.setAttribute('data-load', '');
    f._img.onload = () => f.removeAttribute('data-load');
    f._img.onerror = () => { f.removeAttribute('data-load'); f.setAttribute('data-broken', ''); };
    f._img.src = src;
  }

  function ring(r) {
    const s = svg('svg', { viewBox: '0 0 44 44', class: 'ring', 'aria-hidden': 'true' });
    s.append(svg('circle', { class: 'trk', cx: 22, cy: 22, r: r || 18 }), svg('circle', { class: 'arc', cx: 22, cy: 22, r: r || 18, pathLength: 100 }));
    return s;
  }

  // bars: one row each, kept while the labels stay the same
  function barsMake(list) {
    const box = el('div', 'nb-list');
    const rows = list.map(() => {
      const row = el('div', 'nb');
      const top = el('div', 'nb-top');
      const l = el('span', 'nb-l'), n = el('span', 'nb-n');
      top.append(l, n);
      const track = el('div', 'nb-track'), fill = el('i');
      track.append(fill);
      row.append(top, track);
      box.append(row);
      return { row, l, n, fill };
    });
    return { box, rows };
  }
  function barsFill(rows, list) {
    list.forEach((b, i) => {
      const r = rows[i];
      if (!r) return;
      r.row.dataset.state = b.state;
      r.row.toggleAttribute('data-zero', b.state === 'working' && b.value <= 0);
      r.fill.style.setProperty('--v', String(b.value));
      setText(r.l, b.label);
      setText(r.n, b.note || (b.state === 'done' ? '✓' : b.state === 'queued' ? '' : pct(b.value) + '%'));
    });
  }

  const copy = (cls) => { const c = el('div', cls || 'nc-copy'); const title = el('h4', 'nc-title'), text = el('p', 'nc-text'); c.append(title, text); return { c, title, text }; };
  const chipEl = () => { const c = el('span', 'nx-chip'); c.hidden = true; return c; };

  // a smooth line through points (Catmull-Rom as cubic curves), kept inside the chart
  function smooth(pts, lo, hi) {
    const f = (n) => n.toFixed(1), cl = (y) => Math.max(lo, Math.min(hi, y));
    let d = 'M' + f(pts[0][0]) + ' ' + f(pts[0][1]);
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      d += ' C' + f(p1[0] + (p2[0] - p0[0]) / 6) + ' ' + f(cl(p1[1] + (p2[1] - p0[1]) / 6)) + ' ' + f(p2[0] - (p3[0] - p1[0]) / 6) + ' ' + f(cl(p2[1] - (p3[1] - p1[1]) / 6)) + ' ' + f(p2[0]) + ' ' + f(p2[1]);
    }
    return d;
  }
  const draw = (path) => { if (path.animate && !reduce.matches) path.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 900, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }); };

  /* ---------- the templates ---------- */
  // sig: what, when it changes, makes the card's inside be built again (the number of rows, the pictures);
  // make: builds it once and returns the parts to fill; fill: sets what changed.
  const T = {
    progress: {
      sig: (d) => d.items.map((b) => b.label).join('\u0001'),
      make(d) {
        const root = el('div');
        const top = el('div', 'npg');
        const box = el('div', 'npg-ring'), r = ring();
        const mid = el('div', 'npg-pct'), v = el('div', 'npg-v'), num = el('span'), small = el('small', null, '%'), ck = el('div', 'npg-ck');
        ck.innerHTML = CHECK;
        v.append(num, small); mid.append(v, ck); box.append(r, mid);
        const cp = copy('npg-copy');
        top.append(box, cp.c);
        const bars = barsMake(d.items);
        root.append(top, bars.box);
        return { root, ring: r, num, title: cp.title, text: cp.text, rows: bars.rows };
      },
      fill(p, d) {
        const v = d.value != null ? d.value : d.items.length ? d.items.reduce((s, b) => s + b.value, 0) / d.items.length : 0;
        p.ring.style.setProperty('--v', String(v));
        countTo(p.num, pct(v), (x) => String(Math.round(x)));
        barsFill(p.rows, d.items);
      },
    },
    picture: {
      sig: (d) => d.size,
      make() { const root = el('div'); const f = frame(''); const cp = copy('nc-copy'); root.append(f, cp.c); return { root, frame: f, title: cp.title, text: cp.text }; },
      fill(p, d) { setFrame(p.frame, d.image); },
    },
    gallery: {
      sig: (d) => String(d.items.length),
      make(d) {
        const root = el('div'); const g = el('div', 'ng');
        const caps = d.items.map(() => { const i = el('div', 'ng-i'); const f = frame(''); const c = el('div', 'ng-c'); i.append(f, c); g.append(i); return { f, c }; });
        const cp = copy('nc-copy');
        root.append(g, cp.c);
        return { root, caps, title: cp.title, text: cp.text };
      },
      fill(p, d) { d.items.forEach((im, i) => { setFrame(p.caps[i].f, im.src); setText(p.caps[i].c, im.caption); }); },
    },
    stat: {
      sig: () => '',
      make() {
        const root = el('div', 'nn'); const row = el('div', 'nn-row'); const num = el('div', 'nn-num'), chip = chipEl(); row.append(num, chip);
        const bar = el('div', 'nn-bar'), fill = el('i'); bar.append(fill);
        const title = el('h4', 'nc-title'), text = el('p', 'nc-text');
        root.append(row, bar, title, text);
        return { root, num, chip, bar, fill, title, text };
      },
      fill(p, d) {
        setFigure(p.num, d.number || (d.value == null ? '' : pct(d.value) + '%'), true);
        setChip(p.chip, d.delta, d.tone);
        p.bar.hidden = d.value == null;
        p.fill.style.setProperty('--v', String(d.value == null ? 0 : d.value));
      },
    },
    bars: {
      sig: (d) => d.items.map((b) => b.label).join('\u0001'),
      make(d) { const root = el('div'); const cp = copy('nc-copy'); const bars = barsMake(d.items); root.append(cp.c, bars.box); return { root, title: cp.title, text: cp.text, rows: bars.rows }; },
      fill(p, d) { barsFill(p.rows, d.items); },
    },
    milestone: {
      sig: () => '',
      make() {
        const root = el('div', 'nk'); const mark = el('div', 'nk-mark'); mark.innerHTML = CHECK; const cp = copy('nk-copy');
        root.append(mark, cp.c);
        return { root, title: cp.title, text: cp.text };
      },
      fill() { /* nothing beyond the words */ },
    },
    finding: {
      sig: (d) => (d.image ? 'i' : ''),
      make(d) {
        const root = el('div', 'nf'); const cp = copy('nf-copy');
        const f = d.image ? frame('') : null;
        root.append(cp.c); if (f) root.append(f);
        return { root, frame: f, title: cp.title, text: cp.text };
      },
      fill(p, d) { if (p.frame) setFrame(p.frame, d.image); },
    },
    steps: {
      sig: (d) => String(d.items.length),
      make(d) {
        const root = el('div'); const cp = copy('nc-copy'); const list = el('div', 'ns');
        const rows = d.items.map(() => { const r = el('div', 'ns-r'); const dot = el('i', 'ns-d'), t = el('span', 'ns-t'); r.append(dot, t); list.append(r); return { r, t }; });
        root.append(cp.c, list);
        return { root, rows, title: cp.title, text: cp.text };
      },
      fill(p, d) { d.items.forEach((s, i) => { p.rows[i].r.dataset.state = s.state; setText(p.rows[i].t, s.label); }); },
    },
    files: {
      sig: (d) => d.items.map((f) => f.path).join('\u0001'),
      make(d) {
        const root = el('div'); const cp = copy('nc-copy'); const list = el('div', 'nfl');
        const rows = d.items.map((f) => {
          const b = el('button', 'nfl-r'); b.type = 'button';
          const x = el('span', 'nfl-x', (f.name.split('.').pop() || 'file').slice(0, 4)), n = el('span', 'nfl-n', f.name);
          b.title = f.name; b._path = f.path; b.append(x, n); list.append(b);
          return b;
        });
        root.append(cp.c, list);
        return { root, title: cp.title, text: cp.text, rows };
      },
      fill() { /* the rows are made from the paths */ },
    },
    alert: {
      sig: () => '',
      make() { const root = el('div', 'na'); const mark = el('i', 'na-mark'); const cp = copy('nk-copy'); root.append(mark, cp.c); return { root, title: cp.title, text: cp.text }; },
      fill() { /* nothing beyond the words */ },
    },

    /* ---- charts ---- */
    // the small line: a figure and the way it went, no axes
    spark: {
      sig: () => '',
      make() {
        const root = el('div', 'nn'); const num = el('div', 'nn-num');
        const s = svg('svg', { class: 'nsp', viewBox: '0 0 100 30', 'aria-hidden': 'true' });
        const area = svg('path', { class: 'area' }), line = svg('path', { pathLength: 1 });
        s.append(area, line);
        const title = el('h4', 'nc-title'), text = el('p', 'nc-text');
        root.append(num, s, title, text);
        return { root, num, area, line, title, text, last: '' };
      },
      fill(p, d) {
        const pts = d.items.map((i) => i.value), lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1;
        const xy = pts.map((v, i) => [(i / (pts.length - 1)) * 100, 27 - ((v - lo) / span) * 24]);
        const path = smooth(xy, 2, 29);
        if (p.last !== path) { p.last = path; p.line.setAttribute('d', path); p.area.setAttribute('d', path + ' L100 30 L0 30 Z'); draw(p.line); }
        setFigure(p.num, d.number || fmt(pts[pts.length - 1], d.unit), true);
      },
    },
    // the full line: a smooth curve with a soft fill, the value under the pointer, the way it went
    line: {
      sig: () => '',
      make() {
        const W = 220, H = 78, root = el('div', 'nl');
        const head = el('div', 'nl-head'); const num = el('div', 'nn-num'), chip = chipEl(); head.append(num, chip);
        const box = el('div', 'nl-chart');
        const id = 'nlg' + (++uid);
        const s = svg('svg', { class: 'nl-svg', viewBox: '0 0 ' + W + ' ' + H, 'aria-hidden': 'true' });
        const defs = svg('defs', {}), g = svg('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 });
        g.append(svg('stop', { offset: '0%', 'stop-color': 'currentColor', 'stop-opacity': 0.22 }), svg('stop', { offset: '100%', 'stop-color': 'currentColor', 'stop-opacity': 0 }));
        defs.append(g); s.append(defs);
        for (const y of [10, 40, 70]) s.append(svg('line', { class: 'nl-grid', x1: 0, x2: W, y1: y, y2: y }));
        const area = svg('path', { class: 'nl-area', fill: 'url(#' + id + ')' }), line = svg('path', { class: 'nl-line', pathLength: 1 });
        const cur = svg('line', { class: 'nl-cur', y1: 4, y2: H - 4 }), halo = svg('circle', { class: 'nl-halo', r: 6 }), dot = svg('circle', { class: 'nl-dot', r: 3 });
        s.append(area, line, cur, halo, dot);
        const tip = el('div', 'nl-tip');
        box.append(s, tip);
        const axis = el('div', 'nl-axis'); const a0 = el('span'), a1 = el('span'); axis.append(a0, a1);
        const cp = copy('nc-copy');
        root.append(head, box, axis, cp.c);
        const p = { root, num, chip, area, line, cur, halo, dot, tip, a0, a1, title: cp.title, text: cp.text, pts: [], d: null, W, H, last: '' };
        const at = (i) => {
          if (i == null || !p.pts.length) { p.cur.style.opacity = 0; p.tip.style.opacity = 0; const q = p.pts[p.pts.length - 1]; if (q) { p.dot.setAttribute('cx', q[0]); p.dot.setAttribute('cy', q[1]); p.halo.setAttribute('cx', q[0]); p.halo.setAttribute('cy', q[1]); } return; }
          const q = p.pts[i], it = p.d.items[i];
          p.cur.setAttribute('x1', q[0]); p.cur.setAttribute('x2', q[0]); p.cur.style.opacity = 1;
          p.dot.setAttribute('cx', q[0]); p.dot.setAttribute('cy', q[1]); p.halo.setAttribute('cx', q[0]); p.halo.setAttribute('cy', q[1]);
          p.tip.textContent = (it.label ? it.label + '  ' : '') + fmt(it.value, p.d.unit);
          p.tip.style.left = Math.max(16, Math.min(84, (q[0] / W) * 100)) + '%';
          p.tip.style.opacity = 1;
        };
        box.addEventListener('pointermove', (e) => {
          const r = s.getBoundingClientRect(), n = p.pts.length;
          if (n < 2) return;
          at(Math.max(0, Math.min(n - 1, Math.round((((e.clientX - r.left) / r.width) * W - 6) / ((W - 12) / (n - 1))))));
        });
        box.addEventListener('pointerleave', () => at(null));
        p.at = at;
        return p;
      },
      fill(p, d) {
        const v = d.items.map((i) => i.value), n = v.length, lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
        p.d = d;
        p.pts = v.map((x, i) => [6 + (i / (n - 1)) * (p.W - 12), p.H - 10 - ((x - lo) / span) * (p.H - 26)]);
        const path = smooth(p.pts, 6, p.H - 6);
        if (p.last !== path) {
          p.last = path;
          p.line.setAttribute('d', path);
          p.area.setAttribute('d', path + ' L' + p.pts[n - 1][0].toFixed(1) + ' ' + p.H + ' L' + p.pts[0][0].toFixed(1) + ' ' + p.H + ' Z');
          draw(p.line);
        }
        p.at(null);
        setFigure(p.num, d.number || fmt(v[n - 1], d.unit), true);
        setChip(p.chip, d.delta || change(v[n - 2], v[n - 1]), d.tone);
        setText(p.a0, d.items[0].label);
        setText(p.a1, d.items[n - 1].label);
      },
    },
    // columns: one bar for each, the highest (or the one marked active) in full ink, the value shows under the pointer
    columns: {
      sig: (d) => String(d.items.length),
      make(d) {
        const root = el('div'); const cp = copy('nc-copy'); const bars = el('div', 'nco');
        const cols = d.items.map(() => {
          const c = el('div', 'nco-c'), w = el('div', 'nco-w'), b = el('i', 'nco-b'), v = el('span', 'nco-v'), l = el('span', 'nco-l');
          w.append(b, v); c.append(w, l); bars.append(c);
          return { c, b, v, l };
        });
        root.append(cp.c, bars);
        return { root, cols, title: cp.title, text: cp.text };
      },
      fill(p, d) {
        const max = Math.max(...d.items.map((i) => i.value), 1e-9), marked = d.items.findIndex((i) => i.state === 'active');
        const hi = marked >= 0 ? marked : d.items.findIndex((i) => i.value === max);
        d.items.forEach((it, i) => {
          const c = p.cols[i];
          c.b.style.setProperty('--v', String(it.value / max));
          c.v.style.setProperty('--v', String(it.value / max));
          setText(c.v, fmt(it.value, d.unit));
          setText(c.l, it.label);
          c.c.toggleAttribute('data-hi', i === hi);
        });
      },
    },
    // shares of a whole: the segments take their size, the pointer lights one and the middle tells its figure
    donut: {
      sig: (d) => String(d.items.length),
      make(d) {
        const root = el('div'); const cp = copy('nc-copy'); const row = el('div', 'ndn');
        const box = el('div', 'ndn-ring'), s = svg('svg', { viewBox: '0 0 44 44', class: 'ring', 'aria-hidden': 'true' });
        s.append(svg('circle', { class: 'trk', cx: 22, cy: 22, r: 16 }));
        const segs = d.items.map((_, i) => { const c = svg('circle', { class: 'ndn-seg', cx: 22, cy: 22, r: 16, pathLength: 100 }); c.style.setProperty('--t', String(TINT[i % TINT.length])); s.append(c); return c; });
        const mid = el('div', 'ndn-mid'), big = el('span', 'ndn-big'), sub = el('span', 'ndn-sub');
        mid.append(big, sub); box.append(s, mid);
        const leg = el('div', 'ndn-leg');
        const rows = d.items.map((_, i) => { const r = el('div', 'ndn-r'), dot = el('i'), l = el('span', 'ndn-l'), n = el('span', 'ndn-n'); dot.style.opacity = String(TINT[i % TINT.length]); r.append(dot, l, n); leg.append(r); return r; });
        row.append(box, leg);
        root.append(cp.c, row);
        const p = { root, segs, rows, big, sub, d: null, title: cp.title, text: cp.text };
        const hot = (i) => {
          segs.forEach((c, k) => c.classList.toggle('dim', i != null && k !== i));
          rows.forEach((r, k) => r.classList.toggle('dim', i != null && k !== i));
          if (!p.d) return;
          const tot = sum(p.d.items) || 1;
          if (i == null) { big.textContent = p.d.number || fmt(tot, p.d.unit); sub.textContent = ''; }
          else { big.textContent = pct(p.d.items[i].value / tot) + '%'; sub.textContent = p.d.items[i].label; }
        };
        segs.forEach((c, i) => { c.addEventListener('pointerenter', () => hot(i)); c.addEventListener('pointerleave', () => hot(null)); });
        rows.forEach((r, i) => { r.addEventListener('pointerenter', () => hot(i)); r.addEventListener('pointerleave', () => hot(null)); });
        p.hot = hot;
        return p;
      },
      fill(p, d) {
        p.d = d;
        const tot = sum(d.items) || 1, gap = d.items.length > 1 ? 1.6 : 0;
        let at = 0;
        d.items.forEach((it, i) => {
          const share = (it.value / tot) * 100;
          p.segs[i].style.setProperty('--l', String(Math.max(0, share - gap)));
          p.segs[i].style.setProperty('--o', String(at));
          at += share;
          setText(p.rows[i].children[1], it.label);
          setText(p.rows[i].children[2], pct(it.value / tot) + '%');
        });
        p.hot(null);
      },
    },
    // a half circle with a figure, for one score
    gauge: {
      sig: () => '',
      make() {
        const root = el('div', 'ngg'); const box = el('div', 'ngg-box');
        const s = svg('svg', { viewBox: '0 0 120 70', class: 'ngg-svg', 'aria-hidden': 'true' });
        for (let i = 0; i <= 10; i++) {
          const a = Math.PI + (i / 10) * Math.PI, r1 = 56, r2 = i % 5 === 0 ? 63 : 60;
          s.append(svg('line', { class: 'ngg-tick', x1: (60 + r1 * Math.cos(a)).toFixed(1), y1: (62 + r1 * Math.sin(a)).toFixed(1), x2: (60 + r2 * Math.cos(a)).toFixed(1), y2: (62 + r2 * Math.sin(a)).toFixed(1) }));
        }
        const arc = 'M 14 62 A 46 46 0 0 1 106 62';
        const trk = svg('path', { class: 'ngg-trk', d: arc }), val = svg('path', { class: 'ngg-val', d: arc, pathLength: 100 });
        s.append(trk, val);
        const mid = el('div', 'ngg-n'), num = el('span'); mid.append(num);
        box.append(s, mid);
        const title = el('h4', 'nc-title'), text = el('p', 'nc-text');
        root.append(box, title, text);
        return { root, val, num, title, text };
      },
      fill(p, d) {
        const v = d.value == null ? 0 : d.value;
        p.val.style.setProperty('--v', String(v));
        if (d.number && !/^\d+(\.\d+)?\s*%$/.test(d.number)) { p.num._n = undefined; setText(p.num, d.number, true); } else countTo(p.num, pct(v), (x) => Math.round(x) + '%');
      },
    },
    // x of y: a row of cells, the done ones filled in turn, the next one blinks
    dots: {
      sig: (d) => String(d.items.length),
      make(d) {
        const root = el('div', 'ndt'); const num = el('div', 'nn-num'); const g = el('div', 'ndt-g');
        const cells = d.items.map((_, i) => { const c = el('i'); c.style.transitionDelay = i * 28 + 'ms'; g.append(c); return c; });
        const title = el('h4', 'nc-title'), text = el('p', 'nc-text');
        root.append(num, g, title, text);
        return { root, num, cells, title, text };
      },
      fill(p, d) {
        const done = d.items.filter((i) => i.state === 'done').length;
        d.items.forEach((it, i) => { p.cells[i].dataset.s = it.state; });
        setFigure(p.num, done + '/' + d.items.length, true);
      },
    },
    // up to three goals as concentric rings
    rings: {
      sig: (d) => String(d.items.length),
      make(d) {
        const root = el('div'); const cp = copy('nc-copy'); const row = el('div', 'nri');
        const box = el('div', 'nri-ring'), s = svg('svg', { viewBox: '0 0 88 88', class: 'ring', 'aria-hidden': 'true' });
        const arcs = d.items.map((_, i) => {
          const r = 38 - i * 10;
          s.append(svg('circle', { class: 'trk', cx: 44, cy: 44, r }));
          const a = svg('circle', { class: 'arc', cx: 44, cy: 44, r, pathLength: 100 });
          a.style.opacity = String(TINT[i * 2] || 0.3);
          s.append(a);
          return a;
        });
        box.append(s);
        const leg = el('div', 'nri-leg');
        const rows = d.items.map((_, i) => { const r = el('div', 'nri-r'), dot = el('i'), l = el('span', 'nri-l'), n = el('span', 'nri-n'); dot.style.opacity = String(TINT[i * 2] || 0.3); r.append(dot, l, n); leg.append(r); return { l, n }; });
        row.append(box, leg);
        root.append(cp.c, row);
        return { root, arcs, rows, title: cp.title, text: cp.text };
      },
      fill(p, d) {
        d.items.forEach((it, i) => { p.arcs[i].style.setProperty('--v', String(it.value)); setText(p.rows[i].l, it.label); setText(p.rows[i].n, pct(it.value) + '%'); });
      },
    },
    // before and after, side by side, and what changed
    compare: {
      sig: () => '',
      make() {
        const root = el('div'); const head = el('div', 'ncp-head'); const cp = copy('nc-copy'); const chip = chipEl(); head.append(cp.c, chip);
        const rows = [0, 1].map(() => {
          const r = el('div', 'ncp-r'), top = el('div', 'nb-top'), l = el('span', 'nb-l'), n = el('span', 'nb-n'), t = el('div', 'nb-track'), i = el('i');
          top.append(l, n); t.append(i); r.append(top, t); return { r, l, n, i };
        });
        const list = el('div', 'nb-list'); list.append(rows[0].r, rows[1].r);
        root.append(head, list);
        return { root, rows, chip, title: cp.title, text: cp.text };
      },
      fill(p, d) {
        const [a, b] = d.items, max = Math.max(a.value, b.value, 1e-9);
        [a, b].forEach((it, i) => { setText(p.rows[i].l, it.label); setText(p.rows[i].n, fmt(it.value, d.unit)); p.rows[i].i.style.setProperty('--v', String(it.value / max)); });
        setChip(p.chip, d.delta || change(a.value, b.value), d.tone);
      },
    },
    // the highest first, each against the best
    ranking: {
      sig: (d) => String(d.items.length),
      make(d) {
        const root = el('div'); const cp = copy('nc-copy'); const list = el('div', 'nrk');
        const rows = d.items.map((_, i) => {
          const r = el('div', 'nrk-r'), k = el('span', 'nrk-k', String(i + 1)), mid = el('div', 'nrk-m'), top = el('div', 'nb-top'), l = el('span', 'nb-l'), n = el('span', 'nb-n'), t = el('div', 'nb-track'), f = el('i');
          top.append(l, n); t.append(f); mid.append(top, t); r.append(k, mid); list.append(r);
          return { r, l, n, f };
        });
        root.append(cp.c, list);
        return { root, rows, title: cp.title, text: cp.text };
      },
      fill(p, d) {
        const sorted = d.items.slice().sort((a, b) => b.value - a.value), max = Math.max(sorted[0].value, 1e-9);
        sorted.forEach((it, i) => { const r = p.rows[i]; setText(r.l, it.label); setText(r.n, fmt(it.value, d.unit)); r.f.style.setProperty('--v', String(it.value / max)); r.r.toggleAttribute('data-top', i === 0); });
      },
    },
  };

  /* ---------- the cards ---------- */
  const cards = new Map();        // id -> card
  let first = true;               // the cards of the first list are not "new"
  let latest = null, dirty = false, timer = 0, lastRun = 0;

  empty = el('div', 'news-empty');
  // Zenith's own waiting mark (melt.js): a core dot and three drops of one liquid that leave it one by one and flow back one by one.
  // It only moves while it can be seen.
  mark = window.ZMELT ? window.ZMELT.make() : null;
  if (mark) empty.append(mark.el);
  pane.append(empty);
  liven();

  function ago(ms) {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    return s < 8 ? 'now' : s < 60 ? s + ' s ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago';
  }

  function create(d) {
    const c = { id: d.id, el: el('article', 'nc'), tpl: '', sig: null, parts: null, json: '', changedAt: Date.now(), open: false, flashT: 0 };
    c.el.tabIndex = 0;
    c.el.setAttribute('role', 'button');
    c.el.setAttribute('aria-expanded', 'false');
    const top = el('div', 'nc-top');
    c.tag = el('span', 'nc-tag'); c.who = el('span', 'nc-who'); c.live = el('i', 'nc-live'); c.dot = el('i', 'nc-dot');
    top.append(c.tag, c.who, c.live, c.dot);
    c.main = el('div', 'nc-main');
    const more = el('div', 'nc-more'), inner = el('div', 'nc-more-in');
    c.detail = el('p', 'nc-detail');
    const meta = el('div', 'nc-meta'); c.metaWho = el('span'); c.metaAgo = el('span');
    meta.append(c.metaWho, c.metaAgo);
    inner.append(c.detail, meta); more.append(inner);
    c.el.append(top, c.main, more);
    return c;
  }

  // what a card shows before its values arrive: the rings, bars and columns at nothing, so they grow to the real ones
  const zero = (d) => {
    if (d.template === 'dots') return { ...d, items: d.items.map((i) => ({ ...i, state: 'todo' })) };
    if (['progress', 'stat', 'bars', 'columns', 'donut', 'ranking', 'rings', 'compare', 'gauge'].includes(d.template)) {
      return { ...d, value: d.value == null ? null : 0, number: '', items: d.items.map((i) => ({ ...i, value: 0 })) };
    }
    return d;
  };

  function fill(c, d, isNew, grow) {
    const e = c.el;
    c.data = d;
    e.dataset.t = d.template; e.dataset.tone = d.tone; e.dataset.size = d.size;
    e.toggleAttribute('data-done', d.template === 'progress' && d.value != null && d.value >= 1);
    e.toggleAttribute('data-live', Boolean(d.live || d.bound));
    setText(c.tag, d.tag || d.who, !isNew);
    setText(c.who, d.tag ? d.who : '');
    const tpl = T[d.template];
    if (!tpl) return;
    const sig = d.template + '|' + tpl.sig(d);
    if (c.sig !== sig) {
      c.sig = sig;
      c.parts = tpl.make(d);
      c.main.replaceChildren(c.parts.root);
      if (d.template === 'files') for (const b of c.parts.rows) b.addEventListener('click', (ev) => { ev.stopPropagation(); if (window.zenith && window.zenith.fs) window.zenith.fs.open(b._path); });
    }
    const p = c.parts;
    if (p.title) setText(p.title, d.title, !isNew);
    if (p.text) setText(p.text, d.text, !isNew);
    tpl.fill(p, grow && !reduce.matches ? zero(d) : d);
    setText(c.detail, d.detail);
    setText(c.metaWho, d.who);
    c.metaAgo.textContent = ago(c.changedAt);
  }

  function render(list) {
    dirty = false;
    const seen = new Set();
    list.forEach((d, i) => {
      seen.add(d.id);
      let c = cards.get(d.id);
      const json = JSON.stringify(d);
      if (!c) {
        c = create(d);
        cards.set(d.id, c);
        fill(c, d, true, true);
        const born = c;
        // two frames later the card is in the page: its values go in, and the rings, bars and figures grow to them
        requestAnimationFrame(() => requestAnimationFrame(() => { if (cards.get(born.id) === born && born.parts && born.data) T[born.data.template].fill(born.parts, born.data); }));
        if (!reduce.matches) {
          c.el.setAttribute('data-enter', '');
          if (first) c.el.style.animationDelay = Math.min(i, 6) * 70 + 'ms';
          c.el.addEventListener('animationend', () => { c.el.removeAttribute('data-enter'); c.el.style.animationDelay = ''; }, { once: true });
        }
        if (!first) c.el.setAttribute('data-fresh', '');
      } else if (c.json !== json) {
        fill(c, d, false);
        c.changedAt = Date.now();
        if (!c.open) c.el.setAttribute('data-fresh', '');
        if (!reduce.matches) {
          c.el.removeAttribute('data-flash'); void c.el.offsetWidth; c.el.setAttribute('data-flash', '');
          clearTimeout(c.flashT);
          c.flashT = setTimeout(() => c.el.removeAttribute('data-flash'), 1500);
        }
      }
      c.json = json;
    });
    for (const [id, c] of cards) {
      if (seen.has(id)) continue;
      cards.delete(id);
      c.el.setAttribute('data-leave', '');
      setTimeout(() => c.el.remove(), reduce.matches ? 0 : 340);
    }
    // the order the list has; a card that leaves stays where it is until it is gone
    let anchor = null;
    for (const d of list) {
      const c = cards.get(d.id);
      const next = anchor ? anchor.nextElementSibling : grid.firstElementChild;
      if (next !== c.el) grid.insertBefore(c.el, next);
      anchor = c.el;
    }
    empty.classList.toggle('off', list.length > 0);
    liven();
    first = false;
  }

  function schedule() {
    if (timer) return;
    const wait = Math.max(0, 200 - (performance.now() - lastRun));
    timer = setTimeout(() => { timer = 0; lastRun = performance.now(); if (latest) render(latest); }, wait);
  }
  function receive(list) {
    latest = Array.isArray(list) ? list : [];
    if (!shown()) { dirty = true; return; }
    schedule();
  }

  /* ---------- opening a card ---------- */
  function toggle(c) {
    c.open = !c.open;
    c.el.toggleAttribute('data-open', c.open);
    c.el.setAttribute('aria-expanded', String(c.open));
    c.el.removeAttribute('data-fresh');
    c.metaAgo.textContent = ago(c.changedAt);
    if (c.open) setTimeout(() => { if (c.open && c.el.isConnected) c.el.scrollIntoView({ block: 'nearest', behavior: reduce.matches ? 'auto' : 'smooth' }); }, 220);
  }
  const cardOf = (node) => { const a = node.closest && node.closest('.nc'); if (!a) return null; for (const c of cards.values()) if (c.el === a) return c; return null; };
  grid.addEventListener('click', (e) => { const c = cardOf(e.target); if (c) toggle(c); });
  grid.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest && e.target.closest('.nfl-r')) return;
    const c = cardOf(e.target);
    if (c && e.target === c.el) { e.preventDefault(); toggle(c); }
  });
  const unfresh = (e) => { const c = cardOf(e.target); if (c) c.el.removeAttribute('data-fresh'); };
  grid.addEventListener('pointerover', unfresh);
  grid.addEventListener('focusin', unfresh);
  // "12 s ago" on the open cards stays true without anything redrawing
  setInterval(() => { if (document.hidden) return; for (const c of cards.values()) if (c.open) c.metaAgo.textContent = ago(c.changedAt); }, 15000);

  /* ---------- start ---------- */
  sync();
  if (bridge) {
    bridge.onChange(receive);
    bridge.list().then(receive).catch(() => {});
  }
  window.ZNEWS = { render: receive, cards };
})();
