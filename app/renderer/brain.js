(() => {
  'use strict';
  const shell = window.zenith || null, bridge = shell?.brain || null, W = window.ZWASM, q = (id) => document.getElementById(id);
  const btn = q('btnBrain'), body = document.querySelector('.files-body'), pane = q('brainPane');
  const treeEl = q('btTree'), newProjectBtn = q('btnProject'), stageEl = q('stage'), cv = q('cv'), gv = q('gv');
  if (!btn || !body || !pane || !treeEl || !stageEl || !cv || !gv) return;
  const COLORS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'], state = { open: false, projects: [], active: '', brain: '' }, { readJson, writeJson, el } = window.ZDOM;
  const closedProjects = new Set(readJson('zenith-brain-closed', [])), saveClosed = () => writeJson('zenith-brain-closed', [...closedProjects]);
  const activeProject = () => state.projects.find((p) => p.id === state.active) || null, SH = W.call('ui.brain.shell', {});
  let seen = new Set(), drawn = '', drag = null, editing = '', projectsBusy = false, projectsQueued = false, brainBusy = false, brainQueued = false, lastBrain = '', lastProject = '', refreshT = 0;
  const signature = () => JSON.stringify([state.projects.map((p) => [p.id, p.name, p.exists, (p.brains || []).map((b) => [b.id, b.notes])]), state.active, state.brain, [...closedProjects], editing]);
  const clearOver = () => treeEl.querySelectorAll('[data-over]').forEach((s) => s.removeAttribute('data-over'));
  function toast(msg) { const h = q('toasts'); if (msg && h) { const t = el('div', 'toast', msg); h.appendChild(t); setTimeout(() => t.remove(), 3200); } }
  function typeInto(host, value, placeholder, onDone) {
    const input = Object.assign(el('input', 'bt-in'), { type: 'text', value: value || '', placeholder: placeholder || '', maxLength: 60, autocomplete: 'off', spellcheck: false });
    input.setAttribute('aria-label', placeholder || 'Name'); let done = false;
    const finish = (ok) => { if (!done) { done = true; editing = ''; onDone(ok ? input.value.trim() : null); } };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); } });
    input.addEventListener('blur', () => finish(input.value.trim() !== '' && input.value.trim() !== (value || '').trim())); input.addEventListener('click', (e) => e.stopPropagation());
    host.textContent = ''; host.appendChild(input); requestAnimationFrame(() => { input.focus(); input.select(); });
  }
  function wireArmRemove(x, run) {
    let armed = 0;
    x.addEventListener('click', (e) => { e.stopPropagation(); if (!armed) { x.dataset.armed = ''; armed = setTimeout(() => { armed = 0; x.removeAttribute('data-armed'); }, 2400); } else { clearTimeout(armed); armed = 0; x.removeAttribute('data-armed'); run(); } });
    x.addEventListener('mouseleave', () => { if (armed) { clearTimeout(armed); armed = 0; x.removeAttribute('data-armed'); } });
  }
  function paintTree(force) {
    const nextSig = signature(); if (!force && nextSig === drawn) return; drawn = nextSig;
    const scroll = treeEl.scrollTop, res = W.call('ui.brain.tree_html', { projects: state.projects, active: state.active, brain: state.brain, closed: [...closedProjects], seen: [...seen] });
    treeEl.innerHTML = res.html; seen = new Set(res.seen || []); treeEl.scrollTop = scroll;
    const projMap = new Map(state.projects.map((p) => [p.id, p]));
    treeEl.querySelectorAll('[data-enter]').forEach((n) => n.addEventListener('animationend', () => { n.removeAttribute('data-enter'); n.style.animationDelay = ''; }, { once: true }));
    treeEl.querySelectorAll('.bt-sec').forEach((sec) => {
      const p = projMap.get(sec.dataset.project); if (!p) return;
      const head = sec.querySelector('.bt-head'), label = head.querySelector('.hl');
      head.addEventListener('click', () => {
        const isOpen = sec.hasAttribute('data-open');
        if (p.id !== state.active && p.exists) { activate(p.id); if (!isOpen) closedProjects.delete(p.id); saveClosed(); return; }
        if (isOpen) closedProjects.add(p.id); else closedProjects.delete(p.id);
        saveClosed(); sec.toggleAttribute('data-open', !isOpen); head.setAttribute('aria-expanded', String(!isOpen)); drawn = signature();
      });
      head.addEventListener('dblclick', (e) => { e.preventDefault(); editing = 'p:' + p.id; typeInto(label, p.name, 'Project name', async (t) => { if (t && t !== p.name && shell?.projects) { const r = await shell.projects.rename(p.id, t).catch(() => null); if (r && !r.ok) toast(r.error); } loadProjects(true); }); });
      wireArmRemove(sec.querySelector('.bt-head-wrap .bt-x'), async () => { const r = await shell.projects.remove(p.id).catch(() => null); if (r && !r.ok) toast(r.error); loadProjects(true); });
      const brMap = new Map((p.brains || []).map((b) => [b.id, b]));
      sec.querySelectorAll('.bt-row').forEach((row) => {
        const item = row.querySelector('.bt-item[data-brain]'), b = item && brMap.get(item.dataset.brain); if (!b) return;
        const isActive = p.id === state.active && b.id === state.brain;
        item.addEventListener('click', () => selectBrain(p.id, b.id));
        item.addEventListener('dblclick', (e) => { e.preventDefault(); editing = 'p:' + p.id + ':b:' + b.id; typeInto(item.querySelector('.lbl'), b.name, 'Brain name', async (t) => { if (t && t !== b.name) { const r = await shell.brains.rename(p.id, b.id, t).catch(() => null); if (r && !r.ok) toast(r.error); } loadProjects(true); }); });
        item.addEventListener('dragstart', (e) => { drag = { project: p.id, brain: b.id, el: item }; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', b.id); } catch (err) {} requestAnimationFrame(() => { if (drag?.el === item) item.dataset.dragging = ''; }); });
        item.addEventListener('dragend', () => { item.removeAttribute('data-dragging'); drag = null; clearOver(); });
        row.querySelector('.bt-open')?.addEventListener('click', async (e) => { e.stopPropagation(); const r = await shell.brains.reveal(p.id, b.id).catch(() => null); if (r && !r.ok) toast(r.error); });
        const rm = row.querySelector('.bt-x');
        if (rm) wireArmRemove(rm, async () => { const r = await shell.brains.remove(p.id, b.id).catch(() => null); if (r && !r.ok) toast(r.error); loadProjects(true); if (isActive) loadBrain(); });
      });
      const add = sec.querySelector('.bt-add');
      if (add) add.addEventListener('click', () => {
        if (!p.exists || add.querySelector('.bt-in')) return; editing = 'p:' + p.id + ':add'; const al = add.querySelector('.lbl');
        typeInto(al, '', 'Brain name', async (t) => { al.innerHTML = SH.plus_svg; if (t === null) return loadProjects(true); const r = await shell.brains.create(p.id, t).catch(() => null); if (r && !r.ok) toast(r.error); await loadProjects(true); if (r?.ok) { closedProjects.delete(p.id); saveClosed(); loadBrain(); } });
      }); sec.addEventListener('dragover', (e) => { if (drag && drag.project !== p.id && p.exists) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; clearOver(); sec.dataset.over = ''; } });
      sec.addEventListener('dragleave', (e) => { if (!sec.contains(e.relatedTarget)) sec.removeAttribute('data-over'); });
      sec.addEventListener('drop', async (e) => { if (!drag || drag.project === p.id) return; e.preventDefault(); const { project: from, brain: id } = drag; drag = null; clearOver(); const r = await shell.brains.move(from, id, p.id).catch(() => null); if (r && !r.ok) toast(r.error); else { closedProjects.delete(p.id); saveClosed(); } await loadProjects(true); loadBrain(); });
    }); if (editing) requestAnimationFrame(() => treeEl.querySelector('.bt-in')?.focus());
  }
  async function loadProjects(force) {
    if (!shell?.projects) return; if (projectsBusy) { projectsQueued = true; return; } projectsBusy = true;
    const next = await shell.projects.list().catch(() => null); projectsBusy = false;
    if (next) {
      state.projects = next.projects || []; state.active = next.active || ''; state.brain = next.brain || '';
      const a = activeProject();
      if (state.open && a?.exists && a.brains?.length && !a.brains.some((b) => b.id === state.brain)) { state.brain = a.brains[0].id; shell.brains.select(a.id, state.brain).catch(() => {}); }
    }
    paintTree(force); Graph.paintEmpty(); if (projectsQueued) { projectsQueued = false; loadProjects(); }
  }
  async function loadBrain() {
    if (!bridge) return; if (brainBusy) { brainQueued = true; return; } brainBusy = true;
    const want = state.brain, g = want ? await bridge.graph(want).catch(() => null) : null; brainBusy = false;
    const fresh = want !== lastBrain || state.active !== lastProject; lastBrain = want; lastProject = state.active;
    Graph.setData(g?.brain ? g : { brain: '', nodes: [], edges: [] }, fresh);
    if (brainQueued) { brainQueued = false; loadBrain(); }
  }
  const refreshSoon = () => { if (state.open && !refreshT) refreshT = setTimeout(async () => { refreshT = 0; if (state.open) { await loadProjects(); if (state.open) loadBrain(); } }, 140); };
  async function selectBrain(pid, bid) {
    if (!shell?.brains) return; if (pid === state.active && bid === state.brain && state.open) return Graph.fit();
    state.active = pid; state.brain = bid; paintTree(true); await shell.brains.select(pid, bid).catch(() => {}); await loadProjects(); await loadBrain();
  }
  async function activate(pid) { if (shell?.projects) { state.active = pid; await shell.projects.select(pid).catch(() => {}); await loadProjects(true); loadBrain(); } }
  function showPane(open) {
    if (open && btn.disabled) return;
    if (open === state.open) return; state.open = open; document.dispatchEvent(new CustomEvent('zenith-wake'));
    btn.setAttribute('aria-pressed', String(open)); body.toggleAttribute('data-brain', open); stageEl.toggleAttribute('data-brain', open);
    pane.setAttribute('aria-hidden', String(!open)); pane.inert = !open;
    const files = body.querySelector('.files-scroll'); if (files) files.inert = open || body.hasAttribute('data-plugins') || body.hasAttribute('data-designs');
    gv.hidden = !open;
    if (open) { btn.removeAttribute('data-fresh'); btn.title = 'Brain'; document.dispatchEvent(new CustomEvent('zenith-pane', { detail: 'brain' })); loadProjects().then(loadBrain); }
    else Graph.hidden();
  }
  btn.setAttribute('aria-pressed', 'false'); btn.title = 'Brain'; btn.addEventListener('click', () => showPane(!state.open));
  document.addEventListener('zenith-pane', (e) => { if (e.detail !== 'brain' && state.open) showPane(false); });
  document.addEventListener('zenith-studio-change', (e) => { if (e?.detail?.capabilities?.brain === false && state.open) showPane(false); });
  bridge?.onChange?.(() => { if (!state.open) { btn.setAttribute('data-fresh', ''); btn.title = 'Brain — new notes'; } refreshSoon(); });
  shell?.projects?.onChange?.(refreshSoon); shell?.workspace?.onChange?.(refreshSoon);
  document.addEventListener('zenith-brain-mode', (e) => { const on = Boolean(e.detail?.on); btn.toggleAttribute('data-brain-on', on); pane.toggleAttribute('data-brain-on', on); if (on && e.detail?.user && !state.open) showPane(true); });
  if (localStorage.getItem('zenith-brain') === '1') { btn.setAttribute('data-brain-on', ''); pane.setAttribute('data-brain-on', ''); }
  const np = el('form', 'np'); np.hidden = true; np.setAttribute('aria-label', 'New project'); np.innerHTML = SH.np_html; document.body.appendChild(np);
  const npIn = np.querySelector('.np-in'), npErr = np.querySelector('.np-err');
  const placeNp = () => { const r = newProjectBtn.getBoundingClientRect(); np.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 330)) + 'px'; np.style.top = r.bottom + 8 + 'px'; };
  const showNp = (o) => { if (o !== !np.hidden) { if (o) { placeNp(); np.hidden = false; npErr.hidden = true; npIn.value = ''; void np.offsetWidth; np.setAttribute('data-open', ''); newProjectBtn.setAttribute('aria-expanded', 'true'); npIn.focus(); } else { np.removeAttribute('data-open'); np.hidden = true; newProjectBtn.setAttribute('aria-expanded', 'false'); } } };
  const finishNp = async (r) => { if (r?.ok) { showNp(false); await loadProjects(true); if (state.open) loadBrain(); } else if (r && !r.cancelled) { npErr.textContent = r.error || 'That did not work.'; npErr.hidden = false; np.removeAttribute('data-shake'); void np.offsetWidth; np.setAttribute('data-shake', ''); } };
  newProjectBtn.setAttribute('aria-haspopup', 'dialog'); newProjectBtn.setAttribute('aria-expanded', 'false');
  newProjectBtn.addEventListener('click', () => { if (shell?.projects) showNp(np.hidden); });
  np.addEventListener('submit', async (e) => { e.preventDefault(); const nm = npIn.value.trim(); if (!nm) { npIn.focus(); return finishNp({ ok: false, error: 'Give the project a name.' }); } finishNp(await shell.projects.create(nm).catch(() => null)); });
  np.querySelector('.np-browse').addEventListener('click', async () => finishNp(await shell.projects.browse(npIn.value.trim()).catch(() => null)));
  npIn.addEventListener('input', () => { npErr.hidden = true; }); np.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); showNp(false); newProjectBtn.focus(); } });
  document.addEventListener('pointerdown', (e) => { if (!np.hidden && !np.contains(e.target) && !newProjectBtn.contains(e.target)) showNp(false); });
  window.addEventListener('resize', () => { if (!np.hidden) placeNp(); });
  const Graph = (() => {
    const STORE = 'zenith-brain-graph', DEFAULTS = () => W.call('ui.brain.defaults', {});
    const merge = (b, o) => { for (const k of Object.keys(b)) if (o && typeof o[k] === typeof b[k]) { if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k])) merge(b[k], o[k]); else b[k] = o[k]; } return b; };
    let opts = merge(DEFAULTS(), readJson(STORE, null)); opts.groups = [];
    const saveOpts = () => writeJson(STORE, { ...opts, groups: undefined });
    let C = {}, groupSig = '[]', groupT = 0, lastStat = { brain: '', stat: '', nodes_len: 0, raw_nodes_len: 0, free_color: 'blue' }, lastAnimating = false, ui = null;
    function commitGroups() {
      clearTimeout(groupT); groupT = setTimeout(() => {
        const list = opts.groups.filter((g) => g.query.trim()).map((g) => ({ query: g.query.trim(), color: g.color })), s = JSON.stringify(list);
        if (s !== groupSig) { groupSig = s; if (state.brain) bridge?.saveGroups?.(state.brain, list).catch(() => {}); }
      }, 300);
    }
    function readColors() {
      const css = getComputedStyle(document.documentElement), palette = Object.fromEntries(COLORS.map((n) => [n, css.getPropertyValue('--brain-' + n)]));
      C = W.call('ui.brain.parse_colors', { node: css.getPropertyValue('--gv-node'), line: css.getPropertyValue('--gv-line'), text: css.getPropertyValue('--gv-text'), faint: css.getPropertyValue('--gv-faint'), accent: css.getPropertyValue('--brain-accent'), palette });
    }
    readColors(); new MutationObserver(readColors).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', readColors); q('theme')?.addEventListener('click', () => setTimeout(readColors, 30));
    const updateStat = (st) => { if (st) lastStat = st; if (ui) { ui.name.textContent = lastStat.brain || ''; ui.stat.textContent = lastStat.stat || ''; } };
    const pushOpts = (extra) => { updateStat(W.call('ui.brain.set_opts', { ...opts, nowMs: performance.now(), ...(extra || {}) })); if (extra?.refilter) paintEmpty(); };
    function setData(g, fresh) {
      const typing = document.activeElement?.classList?.contains('gv-gq');
      const res = W.call('ui.brain.set_data', { graph: g || { brain: '', nodes: [], edges: [] }, opts, colors: C, fresh, canAdopt: !typing, nowMs: performance.now() });
      if (!typing && Array.isArray(res.adoptedGroups) && JSON.stringify(res.adoptedGroups) !== groupSig) {
        groupSig = JSON.stringify(res.adoptedGroups); opts.groups = res.adoptedGroups; ui?.controls.forEach((f) => f());
      }
      updateStat(res.stat); paintEmpty(); if (res.sameTopology && state.open) document.dispatchEvent(new CustomEvent('zenith-wake'));
    }
    function frame(c, env) {
      const res = W.call('ui.brain.frame', { w: env.W, h: env.H, cx: env.CX, cy: env.CY, dpr: env.DPR, dt: env.dt, nowMs: performance.now() }), PI2 = Math.PI * 2;
      lastAnimating = Boolean(res.animating); if (res.statChanged) { updateStat(W.call('ui.brain.stat', {})); paintEmpty(); }
      c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, env.cv.width, env.cv.height); if (res.empty) return (lastAnimating = false);
      const tr = res.transform; c.setTransform(tr[0], tr[1], tr[2], tr[3], tr[4], tr[5]); c.lineCap = 'butt';
      if (res.d3) {
        for (const op of res.ops3d || []) {
          c.beginPath();
          if (op[0] === 0) { c.lineWidth = op[1]; c.strokeStyle = op[2]; c.moveTo(op[3], op[4]); c.lineTo(op[5], op[6]); c.stroke(); }
          else if (op[0] === 1) { c.fillStyle = op[1]; c.moveTo(op[2], op[3]); c.lineTo(op[4], op[5]); c.lineTo(op[6], op[7]); c.lineTo(op[8], op[9]); c.closePath(); c.fill(); }
          else { c.fillStyle = op[1]; c.arc(op[2], op[3], op[4], 0, PI2); c.fill(); }
        }
        if (res.hoverRing) { c.strokeStyle = res.hoverRing.style; c.lineWidth = res.hoverRing.width; c.beginPath(); c.arc(res.hoverRing.x, res.hoverRing.y, res.hoverRing.r, 0, PI2); c.stroke(); }
      } else {
        c.lineWidth = res.lineW;
        for (const l of res.lines || []) { c.strokeStyle = l.style; c.beginPath(); for (let i = 0; i < l.coords.length; i += 4) { c.moveTo(l.coords[i], l.coords[i + 1]); c.lineTo(l.coords[i + 2], l.coords[i + 3]); } c.stroke(); }
        for (const l of res.incidentLines || []) { c.strokeStyle = l.style; c.beginPath(); c.moveTo(l.coords[0], l.coords[1]); c.lineTo(l.coords[2], l.coords[3]); c.stroke(); }
        for (const a of res.arrows || []) { c.fillStyle = a.style; const pts = a.pts; for (let i = 0; i < pts.length; i += 8) { c.beginPath(); c.moveTo(pts[i], pts[i + 1]); c.lineTo(pts[i + 2], pts[i + 3]); c.lineTo(pts[i + 4], pts[i + 5]); c.lineTo(pts[i + 6], pts[i + 7]); c.closePath(); c.fill(); } }
        for (const b of res.dots || []) { c.fillStyle = b.style; c.beginPath(); const d = b.coords; for (let i = 0; i < d.length; i += 3) { c.moveTo(d[i] + d[i + 2], d[i + 1]); c.arc(d[i], d[i + 1], d[i + 2], 0, PI2); } c.fill(); }
        if (res.hover) {
          if (res.hover.dot) { c.fillStyle = res.hover.dot.style; c.beginPath(); c.arc(res.hover.dot.x, res.hover.dot.y, res.hover.dot.r, 0, PI2); c.fill(); }
          const r = res.hover.ring; c.strokeStyle = r.style; c.lineWidth = r.width; c.beginPath(); c.arc(r.x, r.y, r.r, 0, PI2); c.stroke();
        }
      }
      if (res.labels?.length) { c.textAlign = 'center'; c.textBaseline = 'top'; for (const b of res.labels) { c.font = b.font; c.fillStyle = b.style; for (let i = 0; i < b.items.length; i += 3) c.fillText(b.items[i], b.items[i + 1], b.items[i + 2]); } }
      c.setTransform(1, 0, 0, 1, 0, 0);
    }
    const active = () => state.open, local = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cv.addEventListener('pointerdown', (e) => { if (!active()) return; e.stopImmediatePropagation(); const [px, py] = local(e), r = W.call('ui.brain.pointer_down', { px, py, button: e.button, nowMs: performance.now() }); if (r.capture) cv.setPointerCapture(e.pointerId); if (r.cursor) cv.style.cursor = r.cursor; }, true);
    cv.addEventListener('contextmenu', (e) => { if (active() && opts.display.d3) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
    cv.addEventListener('pointermove', (e) => { if (!active()) return; e.stopImmediatePropagation(); const [px, py] = local(e), r = W.call('ui.brain.pointer_move', { px, py, nowMs: performance.now() }); if (r.cursor) cv.style.cursor = r.cursor; }, true);
    const release = (e) => { if (!active()) return; e.stopImmediatePropagation(); const [px, py] = local(e), r = W.call('ui.brain.pointer_up', { px, py, nowMs: performance.now() }); if (r.cursor) cv.style.cursor = r.cursor; if (r.click) (async (n) => { if (n.type === 'unresolved') { const cr = await bridge.create({ brain: state.brain, title: n.title }).catch(() => null); if (cr?.ok) { await loadBrain(); openNote(cr.path, { edit: true, fresh: true }); } } else openNote(n.path); })(r.click); };
    cv.addEventListener('pointerup', release, true); cv.addEventListener('pointercancel', release, true);
    cv.addEventListener('pointerleave', (e) => { if (active()) { e.stopImmediatePropagation(); W.call('ui.brain.pointer_leave', {}); } }, true);
    cv.addEventListener('wheel', (e) => { if (active()) { e.stopImmediatePropagation(); e.preventDefault(); const [px, py] = local(e); W.call('ui.brain.wheel', { px, py, deltaY: e.deltaY, deltaMode: e.deltaMode }); } }, { capture: true, passive: false });
    cv.addEventListener('dblclick', (e) => { if (active()) { e.stopImmediatePropagation(); const [px, py] = local(e); W.call('ui.brain.dblclick', { px, py }); } }, true); gv.innerHTML = SH.gv_html;
    const gear = gv.querySelector('.gv-gear'), panel = q('gvPanel'), controls = [], getBy = (k) => k.split('.').reduce((o, p) => o[p], opts), setBy = (k, v) => { const [s, f] = k.split('.'); opts[s][f] = v; }, refilter = () => pushOpts({ refilter: true });
    gv.querySelectorAll('.gv-sec').forEach((sec) => { const id = sec.dataset.sec, h = sec.querySelector('.gv-head'); sec.toggleAttribute('data-open', Boolean(opts.open[id])); h.setAttribute('aria-expanded', String(Boolean(opts.open[id]))); h.addEventListener('click', () => { const o = !sec.hasAttribute('data-open'); sec.toggleAttribute('data-open', o); h.setAttribute('aria-expanded', String(o)); opts.open[id] = o; saveOpts(); }); });
    const search = gv.querySelector('.gv-search'); let st = 0; search.addEventListener('input', () => { opts.filters.search = search.value; saveOpts(); clearTimeout(st); st = setTimeout(refilter, 120); });
    controls.push(() => { if (document.activeElement !== search) search.value = opts.filters.search; });
    gv.querySelectorAll('.gv-sw').forEach((sw) => { const k = sw.dataset.key; sw.addEventListener('click', () => { const v = !getBy(k); setBy(k, v); sw.setAttribute('aria-checked', String(v)); saveOpts(); if (k === 'display.d3') pushOpts({ sync3d: true }); else if (k.startsWith('filters.')) refilter(); else pushOpts(); }); controls.push(() => sw.setAttribute('aria-checked', String(Boolean(getBy(k))))); });
    gv.querySelectorAll('.gv-slider input').forEach((inp) => { const k = inp.dataset.key, min = Number(inp.min), max = Number(inp.max), pt = () => inp.style.setProperty('--fill', ((Number(inp.value) - min) / (max - min) * 100).toFixed(1) + '%'); inp.addEventListener('input', () => { setBy(k, Number(inp.value)); pt(); saveOpts(); if (k === 'filters.depth') (opts.filters.local ? refilter : pushOpts)(); else pushOpts(k.startsWith('forces.') ? { reheat: 0.3 } : undefined); }); controls.push(() => { inp.value = String(getBy(k)); pt(); }); });
    const grpList = gv.querySelector('.gv-groups');
    const paintGroups = () => {
      grpList.innerHTML = W.call('ui.brain.groups_html', { groups: opts.groups }).html;
      grpList.querySelectorAll('.gv-group').forEach((row) => {
        const i = Number(row.dataset.idx), g = opts.groups[i], dot = row.querySelector('.gv-dot'), qEl = row.querySelector('.gv-gq'); let gt = 0;
        dot.addEventListener('click', () => { g.color = COLORS[(COLORS.indexOf(g.color) + 1) % COLORS.length]; dot.dataset.color = g.color; commitGroups(); refilter(); });
        qEl.addEventListener('input', () => { g.query = qEl.value; commitGroups(); clearTimeout(gt); gt = setTimeout(refilter, 150); });
        row.querySelector('.gv-gx').addEventListener('click', () => { opts.groups.splice(i, 1); commitGroups(); paintGroups(); refilter(); });
      });
    };
    gv.querySelector('[data-act="new-group"]').addEventListener('click', () => { if (opts.groups.length < 16) { opts.groups.push({ query: '', color: lastStat.free_color || 'blue' }); paintGroups(); const ins = grpList.querySelectorAll('.gv-gq'); ins[ins.length - 1]?.focus(); } });
    controls.push(paintGroups);
    gv.querySelector('[data-act="animate"]').addEventListener('click', () => { const r = W.call('ui.brain.animate', { nowMs: performance.now() }); if (r.started) { updateStat(r.stat); paintEmpty(); } });
    const showPanel = (open) => { panel.hidden = !open; gear.setAttribute('aria-expanded', String(open)); gear.toggleAttribute('data-on', open); if (open) controls.forEach((f) => f()); };
    gear.addEventListener('click', () => showPanel(panel.hidden)); gv.querySelector('[data-act="close"]').addEventListener('click', () => { showPanel(false); gear.focus(); });
    gv.querySelector('[data-act="reset"]').addEventListener('click', () => { const keep = opts.open, groups = opts.groups; opts = { ...DEFAULTS(), open: keep, groups }; saveOpts(); controls.forEach((f) => f()); pushOpts({ sync3d: true, refilter: true }); });
    panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); showPanel(false); gear.focus(); } });
    ui = { name: gv.querySelector('.gv-name'), stat: gv.querySelector('.gv-stat'), empty: gv.querySelector('.gv-empty'), panel, gear, controls }; updateStat(W.call('ui.brain.stat', {}));
    function paintEmpty() {
      if (!ui) return; const a = activeProject(), sp = W.call('ui.brain.empty_spec', { open: state.open, projCount: state.projects.length, activeExists: Boolean(a?.exists), brainCount: a?.brains?.length || 0, nodesLen: lastStat.nodes_len, rawNodesLen: lastStat.raw_nodes_len });
      ui.empty.textContent = ''; ui.empty.hidden = sp.hidden; if (sp.hidden) return; if (sp.kind === 'filtered') return ui.empty.appendChild(el('span', 'gv-none', sp.label));
      const b = Object.assign(el('button', 'gv-make', sp.label), { type: 'button' });
      b.addEventListener('click', async () => { if (sp.kind === 'folder') return newProjectBtn.click(); if (a) { const r = await shell.brains.create(a.id, '').catch(() => null); if (r && !r.ok) toast(r.error); await loadProjects(true); loadBrain(); } });
      ui.empty.appendChild(b);
    }
    return { frame, calm: () => !lastAnimating && W.call('ui.brain.calm', {}).calm, setData, paintEmpty, fit: () => W.call('ui.brain.fit', {}), hidden: () => { W.call('ui.brain.hidden', {}); showPanel(false); }, focus: (path) => updateStat(W.call('ui.brain.focus', { path: path || '', nowMs: performance.now() })) };
  })();
  async function openNote(path, opts) {
    if (!shell?.notes || !path || !state.active || !state.brain) return;
    const r = await shell.notes.open({ projectId: state.active, brain: state.brain, path, edit: Boolean(opts?.edit), fresh: Boolean(opts?.fresh) }).catch(() => null);
    if (!r?.ok) toast(r?.error || 'That note could not be opened.');
  }
  shell?.notes?.onChange((list) => {
    const here = (list || []).filter((n) => n.project === state.active && n.brain === state.brain), f = here.find((n) => n.focused);
    Graph.focus(f ? f.path : here.some((n) => n.path === '') ? '' : '');
  }); window.BrainGraph = { active: () => state.open, frame: (c, e) => Graph.frame(c, e), calm: () => Graph.calm() }; window.BrainPane = { refresh: loadBrain, refreshSoon, openNote }; loadProjects();
})();
