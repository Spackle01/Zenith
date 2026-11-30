(() => {
  'use strict';
  // Trader desk graph: the six agents (top row), the deterministic core (middle row) and the helpers (bottom row),
  // joined by the message paths of plan file 03 §2/§4. Entry path: rules → risk pre-check → Signal Reviewer, whose
  // take goes straight back to the risk gate (one model call). The Desk Lead plans and handles exits. While a replay plays, a streak of light runs along a
  // line for each message and the receiving part lights up. Parts that are not built yet are drawn faint.
  // Cards are filled shapes without outlines; the styles live in trader-studio.js (.trg-*).
  const NS = 'http://www.w3.org/2000/svg';
  const W = 1060, H = 386, NW = 152, NH = 50;
  const X = [100, 272, 444, 616, 788, 960];
  const Y = { top: 74, core: 196, low: 306 };
  const STREAK_MS = 650;

  const NODES = {
    admin: { x: X[0], y: Y.top }, chart: { x: X[1], y: Y.top }, news: { x: X[2], y: Y.top },
    reviewer: { x: X[3], y: Y.top }, lead: { x: X[4], y: Y.top }, journal: { x: X[5], y: Y.top },
    data: { x: X[0], y: Y.core }, bars: { x: X[1], y: Y.core }, rules: { x: X[2], y: Y.core },
    risk: { x: X[3], y: Y.core }, oms: { x: X[4], y: Y.core }, paper: { x: X[5], y: Y.core },
    test: { x: X[2], y: Y.low }, manager: { x: X[4], y: Y.low }, audit: { x: X[5], y: Y.low },
  };
  const TEST = { id: 'test', name: 'Test order', does: 'The replay\'s scripted order. Stands in for rules engine and agents until they exist.', kind: 'core', built: true };
  const ROWS = [['Agents', Y.top], ['Engine', Y.core], ['Helpers', Y.low]];

  const top = (n, dx = 0) => [n.x + dx, n.y - NH / 2], bottom = (n, dx = 0) => [n.x + dx, n.y + NH / 2];
  const left = (n) => [n.x - NW / 2, n.y], right = (n) => [n.x + NW / 2, n.y];
  const line = (a, b) => `M${a[0]},${a[1]} L${b[0]},${b[1]}`;
  // vertical S-curve between two points
  const vs = (a, b) => { const m = (a[1] + b[1]) / 2; return `M${a[0]},${a[1]} C${a[0]},${m} ${b[0]},${m} ${b[0]},${b[1]}`; };
  // arc that leaves a card's top and lands on another card's top
  const arc = (a, b, lift) => `M${a[0]},${a[1]} C${a[0]},${a[1] - lift} ${b[0]},${b[1] - lift} ${b[0]},${b[1]}`;
  // key "from>to" → path drawn from → to; label is what travels along it.
  const EDGES = [
    ['admin>data', () => line(bottom(NODES.admin), top(NODES.data)), 'replays'],
    ['data>bars', () => line(right(NODES.data), left(NODES.bars)), 'trades'],
    ['bars>rules', () => line(right(NODES.bars), left(NODES.rules)), 'bar close'],
    ['rules>risk', () => line(right(NODES.rules), left(NODES.risk)), 'best candidate (ranked in code)'],
    ['risk>reviewer', () => line(top(NODES.risk, -36), bottom(NODES.reviewer, -36)), 'risk pre-check'],
    ['reviewer>risk', () => line(bottom(NODES.reviewer, 36), top(NODES.risk, 36)), 'take = the proposal'],
    ['risk>oms', () => line(right(NODES.risk), left(NODES.oms)), 'order ticket'],
    ['oms>paper', () => line(right(NODES.oms), left(NODES.paper)), 'orders / fills'],
    ['bars>chart', () => line(top(NODES.bars), bottom(NODES.chart)), 'chart brief'],
    ['chart>lead', () => arc(top(NODES.chart, 24), top(NODES.lead, 30), 58), 'chart analysis'],
    ['news>lead', () => arc(top(NODES.news, 24), top(NODES.lead, -50), 34), 'news brief / news alarm'],
    ['lead>reviewer', () => line(left(NODES.lead), right(NODES.reviewer)), 'session plan'],
    ['oms>lead', () => line(top(NODES.oms, -36), bottom(NODES.lead, -36)), 'alarm'],
    ['lead>oms', () => line(bottom(NODES.lead, 36), top(NODES.oms, 36)), 'exit request'],
    ['manager>oms', () => line(top(NODES.manager), bottom(NODES.oms)), 'stop moves'],
    ['data>manager', () => { const a = bottom(NODES.data), b = bottom(NODES.manager); return `M${a[0]},${a[1]} C${a[0]},${H - 2} ${b[0]},${H - 2} ${b[0]},${b[1]}`; }, 'prices'],
    ['test>oms', () => vs(top(NODES.test, 44), bottom(NODES.oms, -44)), 'test bracket'],
    ['oms>audit', () => vs(bottom(NODES.oms, 44), top(NODES.audit, -44)), 'every step'],
    ['audit>journal', () => { const a = right(NODES.audit), b = right(NODES.journal); return `M${a[0]},${a[1]} C${W - 4},${a[1]} ${W - 4},${b[1]} ${b[0]},${b[1]}`; }, 'journal'],
  ];

  // "Claude Sonnet 5.5" → "Sonnet 5.5", so it fits under a card's name
  const shortModel = (name) => { const s = String(name || '').replace(/^claude[\s-]+/i, ''); return s.length > 18 ? `${s.slice(0, 17)}…` : s; };

  const el = (tag, attrs, parent) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
    if (parent) parent.appendChild(n);
    return n;
  };

  function create(container) {
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMid meet', class: 'trg', role: 'img', 'aria-label': 'Desk graph: agents and engine parts with the messages between them' }, container);
    const defs = el('defs', {}, svg);
    const glow = el('filter', { id: 'trg-glow', x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs);
    el('feGaussianBlur', { stdDeviation: 3, result: 'b' }, glow);
    const merge = el('feMerge', {}, glow);
    el('feMergeNode', { in: 'b' }, merge);
    el('feMergeNode', { in: 'SourceGraphic' }, merge);
    const gRows = el('g', { class: 'trg-rows' }, svg);
    const gEdges = el('g', { class: 'trg-edges' }, svg);
    const gFlow = el('g', { class: 'trg-flows' }, svg);
    const gNodes = el('g', { class: 'trg-nodes' }, svg);
    const edges = new Map();
    const nodes = new Map();
    let parts = new Map();
    let live = 0;

    for (const [label, y] of ROWS) el('text', { x: 6, y: y - NH / 2 - 8, class: 'trg-row' }, gRows).textContent = label.toUpperCase();

    EDGES.forEach(([key, d, label]) => {
      const [from, to] = key.split('>');
      const path = el('path', { d: d(), class: 'trg-edge' }, gEdges);
      el('title', {}, path).textContent = label;
      edges.set(key, { path, d: d(), from, to, label });
    });

    Object.entries(NODES).forEach(([id, p]) => {
      const g = el('g', { class: 'trg-node', transform: `translate(${p.x - NW / 2},${p.y - NH / 2})`, 'data-id': id }, gNodes);
      el('rect', { width: NW, height: NH, rx: 13, class: 'trg-box' }, g);
      el('circle', { cx: 17, cy: 19, r: 4, class: 'trg-dot' }, g);
      const name = el('text', { x: 29, y: 23.5, class: 'trg-name' }, g);
      const sub = el('text', { x: 29, y: 39.5, class: 'trg-sub' }, g);
      const tip = el('title', {}, g);
      nodes.set(id, { g, name, sub, tip });
    });

    function nodeState(p) {
      if (!p) return { cls: 'is-off', sub: '' };
      if (p.kind === 'agent' && p.fixed) return { cls: 'is-running', sub: 'always on' };
      // a desk agent shows its model; while a call runs it pulses
      const model = p.model && p.model.name ? shortModel(p.model.name) : '';
      if (p.kind === 'agent' && p.thinking) return { cls: 'is-thinking', sub: `working${model ? ` · ${model}` : ''}` };
      if (p.kind === 'agent') return p.on ? { cls: 'is-armed', sub: model || 'on' } : { cls: 'is-off', sub: 'off' };
      if (!p.built) return { cls: 'is-unbuilt', sub: 'not built' };
      return p.running ? { cls: 'is-running', sub: 'running' } : { cls: 'is-ready', sub: 'ready' };
    }

    function setState(snap) {
      parts = new Map();
      for (const p of [...(snap.agents || []), ...(snap.core || [])]) parts.set(p.id, p);
      const running = snap.run && snap.run.status === 'running';
      // The test order only plays in a demo replay; in a rules replay the rules engine and risk gate send orders.
      const demo = snap.run && snap.run.mode === 'demo';
      parts.set('test', { ...TEST, running });
      for (const [id, n] of nodes) {
        if (id === 'test') n.g.style.display = demo ? '' : 'none';
        const p = parts.get(id);
        const st = nodeState(p);
        const hot = n.g.classList.contains('is-hot');
        n.g.setAttribute('class', `trg-node ${st.cls}${hot ? ' is-hot' : ''}`);
        n.name.textContent = p ? p.name : id;
        n.sub.textContent = st.sub;
        n.tip.textContent = p ? `${p.name}: ${p.does || ''}` : id;
      }
      for (const e of edges.values()) {
        if (e.from === 'test') e.path.style.display = demo ? '' : 'none';
        const a = parts.get(e.from), b = parts.get(e.to);
        const idle = [a, b].some((p) => !p || p.built === false || (p.kind === 'agent' && !p.on && !p.fixed));
        e.path.setAttribute('class', `trg-edge${idle ? ' is-idle' : ''}`);
      }
    }

    function hot(id) {
      const n = nodes.get(id);
      if (!n) return;
      n.g.classList.add('is-hot');
      clearTimeout(n.timer);
      n.timer = setTimeout(() => n.g.classList.remove('is-hot'), 700);
    }

    // A short streak of light runs along the line (either direction); the receiver lights up when it lands.
    function flow(key, tone) {
      let e = edges.get(key), reverse = false;
      if (!e) {
        const [a, b] = String(key).split('>');
        e = edges.get(`${b}>${a}`);
        reverse = true;
      }
      if (!e || live > 24) return;
      live++;
      const streak = el('path', { d: e.d, pathLength: 100, class: `trg-streak${tone ? ` is-${tone}` : ''}`, filter: 'url(#trg-glow)' }, gFlow);
      const from = 16, to = -100;
      const frames = reverse ? [{ strokeDashoffset: to }, { strokeDashoffset: from }] : [{ strokeDashoffset: from }, { strokeDashoffset: to }];
      e.path.classList.add('is-hot');
      clearTimeout(e.timer);
      e.timer = setTimeout(() => e.path.classList.remove('is-hot'), STREAK_MS + 150);
      const done = () => { streak.remove(); live--; hot(reverse ? e.from : e.to); };
      try {
        streak.animate(frames, { duration: STREAK_MS, easing: 'cubic-bezier(.45,.05,.35,1)', fill: 'forwards' }).onfinish = done;
      } catch { setTimeout(done, STREAK_MS); }
    }

    return { setState, flow, hot, svg };
  }

  window.ZTraderGraph = { create, aspect: H / W };
})();
