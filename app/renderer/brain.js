(() => {
  'use strict';

  // Brains in the left column and in the middle.
  //   - The left column is a tree like the one in Settings > Subagent use: the projects, and under
  //     each project its brains, with a plus to make another. A brain can be dragged onto another
  //     project to move it there.
  //   - While the Brain button is on, the middle of the window shows the selected brain as a graph
  //     in the shapes of Obsidian's graph view, and the swarm steps aside.
  //   - A note opens in its own window (read and edit).
  // A brain is a plain Markdown vault (see app/brain.cjs).

  const shell = window.zenith || null;
  const bridge = shell && shell.brain ? shell.brain : null;
  const btn = document.getElementById('btnBrain');
  const body = document.querySelector('.files-body');
  const pane = document.getElementById('brainPane');
  const treeEl = document.getElementById('btTree');
  const newProjectBtn = document.getElementById('btnProject');
  const stageEl = document.getElementById('stage');
  const cv = document.getElementById('cv');
  const gv = document.getElementById('gv');
  if (!btn || !body || !pane || !treeEl || !stageEl || !cv || !gv) return;

  const COLORS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'];
  const state = { open: false, projects: [], active: '', brain: '' };
  const readJson = (key, fallback) => { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v == null ? fallback : v; } catch (e) { return fallback; } };
  const writeJson = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} };
  const closedProjects = new Set(readJson('zenith-brain-closed', []));
  const saveClosed = () => writeJson('zenith-brain-closed', [...closedProjects]);

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const activeProject = () => state.projects.find((p) => p.id === state.active) || null;

  /* ================================================================
     The tree: projects, and under each its brains
     ================================================================ */

  // The same branch connector as the model tree in Settings.
  const BRANCH = (() => {
    const ROW = 28, TRUNK = 10, END = 22, r = Math.min(7, ROW / 2 - 2), mid = ROW / 2;
    return '<svg class="bt-br" width="' + (END + 2) + '" height="' + ROW + '" aria-hidden="true">' +
      '<path class="s" d="M ' + TRUNK + ' -4 V 0"/>' +
      '<path class="d" d="M ' + TRUNK + ' ' + (mid - r) + ' V ' + ROW + '"/>' +
      '<path class="t" d="M ' + TRUNK + ' 0 V ' + (mid - r) + '"/>' +
      '<path class="c" d="M ' + TRUNK + ' ' + (mid - r) + ' A ' + r + ' ' + r + ' 0 0 0 ' + (TRUNK + r) + ' ' + mid + ' H ' + END + '"/></svg>';
  })();
  const PLUS = '<svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M6 2.2v7.6M2.2 6h7.6"/></svg>';
  const FOLDER = '<svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" stroke-linecap="round"><path d="M1.8 4.2c0-.7.5-1.2 1.2-1.2h3l1.5 1.7H13c.7 0 1.2.5 1.2 1.2v5.9c0 .7-.5 1.2-1.2 1.2H3c-.7 0-1.2-.5-1.2-1.2z"/></svg>';
  const CROSS = '<svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M2 2l6 6M8 2L2 8"/></svg>';

  let seen = new Set();
  let drawn = '';
  let drag = null;           // { project, brain, el }
  let editing = '';          // the key of the row whose name is being typed

  function signature() {
    return JSON.stringify([state.projects.map((p) => [p.id, p.name, p.exists, (p.brains || []).map((b) => [b.id, b.notes])]), state.active, state.brain, [...closedProjects], editing]);
  }

  // A line of text that turns into an input; resolves with the typed text, or null when cancelled.
  function typeInto(host, value, placeholder, onDone) {
    const input = el('input', 'bt-in');
    input.type = 'text';
    input.value = value || '';
    input.placeholder = placeholder || '';
    input.maxLength = 60;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', placeholder || 'Name');
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      editing = '';
      onDone(commit ? input.value.trim() : null);
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(input.value.trim() !== '' && input.value.trim() !== (value || '').trim()));
    input.addEventListener('click', (e) => e.stopPropagation());
    host.textContent = '';
    host.appendChild(input);
    requestAnimationFrame(() => { input.focus(); input.select(); });
  }

  function paintTree(force) {
    const sig = signature();
    if (!force && sig === drawn) return;
    drawn = sig;
    const scroll = treeEl.scrollTop;
    treeEl.textContent = '';
    const now = new Set();

    const root = el('div', 'bt-root');
    root.appendChild(el('div', 'bt-title', 'Projects'));
    const group = el('div', 'bt-group');
    group.toggleAttribute('data-empty', !state.projects.length);

    for (const p of state.projects) {
      const key = 'p:' + p.id;
      const open = !closedProjects.has(p.id);
      const fresh = !seen.has(key);
      now.add(key);
      const sec = el('div', 'bt-sec');
      sec.dataset.project = p.id;
      if (open) sec.dataset.open = '';
      if (p.id === state.active) sec.dataset.current = '';
      if (!p.exists) sec.dataset.missing = '';
      if (fresh) { sec.dataset.enter = ''; sec.addEventListener('animationend', () => sec.removeAttribute('data-enter'), { once: true }); }

      const headWrap = el('div', 'bt-head-wrap');
      const head = el('button', 'bt-head');
      head.type = 'button';
      head.setAttribute('aria-expanded', String(open));
      head.title = p.path;
      const label = el('span', 'hl', p.name);
      const tag = el('span', 'tag', String((p.brains || []).length));
      head.append(label, tag);
      head.addEventListener('click', () => {
        const isOpen = sec.hasAttribute('data-open');
        // the first click on a project makes it the one the agents work in; the next ones fold it
        if (p.id !== state.active && p.exists) { activate(p.id); if (!isOpen) closedProjects.delete(p.id); saveClosed(); return; }
        if (isOpen) closedProjects.add(p.id); else closedProjects.delete(p.id);
        saveClosed();
        sec.toggleAttribute('data-open', !isOpen);
        head.setAttribute('aria-expanded', String(!isOpen));
        drawn = signature();
      });
      head.addEventListener('dblclick', (e) => {
        e.preventDefault();
        editing = key;
        typeInto(label, p.name, 'Project name', async (text) => {
          if (text && text !== p.name && shell && shell.projects) {
            const r = await shell.projects.rename(p.id, text).catch(() => null);
            if (r && !r.ok) toast(r.error);
          }
          loadProjects(true);
        });
      });
      headWrap.appendChild(head);
      headWrap.appendChild(rowActions([removeButton('Remove project', async () => {
        const r = await shell.projects.remove(p.id).catch(() => null);
        if (r && !r.ok) toast(r.error);
        loadProjects(true);
      })]));
      sec.appendChild(headWrap);

      const bodyEl = el('div', 'bt-body');
      const fold = el('div', 'bt-fold');
      const rows = el('div', 'bt-tree');
      fold.appendChild(rows);
      bodyEl.appendChild(fold);
      sec.appendChild(bodyEl);

      const brains = p.brains || [];
      // the line to the selected brain lights up as one trail, from the project down to its elbow
      const lit = p.id === state.active ? brains.findIndex((b) => b.id === state.brain) : -1;
      if (lit >= 0) sec.dataset.lit = '';
      brains.forEach((b, i) => {
        const bk = key + ':b:' + b.id;
        now.add(bk);
        const row = el('div', 'bt-row');
        if (i < lit) row.dataset.trail = '';
        if (!seen.has(bk)) { row.dataset.enter = ''; row.style.animationDelay = (fresh ? 50 : 0) + i * 30 + 'ms'; row.addEventListener('animationend', () => { row.removeAttribute('data-enter'); row.style.animationDelay = ''; }, { once: true }); }
        const item = el('button', 'bt-item');
        item.type = 'button';
        item.draggable = true;
        item.dataset.project = p.id;
        item.dataset.brain = b.id;
        item.innerHTML = BRANCH;
        if (i < lit) { const svg = item.querySelector('.bt-br'); svg.insertBefore(svg.querySelector('.c'), svg.firstChild); }
        const lbl = el('span', 'lbl', b.name);
        const count = el('span', 'lv', String(b.notes));
        item.append(lbl, count);
        const isActive = p.id === state.active && b.id === state.brain;
        if (isActive) { item.dataset.active = ''; item.setAttribute('aria-current', 'true'); }
        item.addEventListener('click', () => selectBrain(p.id, b.id));
        item.addEventListener('dblclick', (e) => {
          e.preventDefault();
          editing = bk;
          typeInto(lbl, b.name, 'Brain name', async (text) => {
            if (text && text !== b.name) {
              const r = await shell.brains.rename(p.id, b.id, text).catch(() => null);
              if (r && !r.ok) toast(r.error);
            }
            loadProjects(true);
          });
        });
        item.addEventListener('dragstart', (e) => {
          drag = { project: p.id, brain: b.id, el: item };
          e.dataTransfer.effectAllowed = 'move';
          try { e.dataTransfer.setData('text/plain', b.id); } catch (err) {}
          requestAnimationFrame(() => { if (drag && drag.el === item) item.dataset.dragging = ''; });
        });
        item.addEventListener('dragend', () => { item.removeAttribute('data-dragging'); drag = null; clearOver(); });
        row.appendChild(item);
        row.appendChild(rowActions([
          revealButton(async () => {
            const r = await shell.brains.reveal(p.id, b.id).catch(() => null);
            if (r && !r.ok) toast(r.error);
          }),
          removeButton('Remove brain', async () => {
            const r = await shell.brains.remove(p.id, b.id).catch(() => null);
            if (r && !r.ok) toast(r.error);
            loadProjects(true);
            if (isActive) loadBrain();
          }),
        ]));
        rows.appendChild(row);
      });

      // the plus: a new brain in this project, named right where it stands
      const addKey = key + ':add';
      now.add(addKey);
      const addRow = el('div', 'bt-row last');
      const add = el('button', 'bt-item bt-add');
      add.type = 'button';
      add.setAttribute('aria-label', 'New brain in ' + p.name);
      add.title = 'New brain';
      add.innerHTML = BRANCH;
      const addLbl = el('span', 'lbl');
      addLbl.innerHTML = PLUS;
      add.appendChild(addLbl);
      add.addEventListener('click', () => {
        if (!p.exists || add.querySelector('.bt-in')) return;
        editing = addKey;
        typeInto(addLbl, '', 'Brain name', async (text) => {
          addLbl.innerHTML = PLUS;
          if (text === null) { loadProjects(true); return; }
          const r = await shell.brains.create(p.id, text).catch(() => null);
          if (r && !r.ok) toast(r.error);
          await loadProjects(true);
          if (r && r.ok) { closedProjects.delete(p.id); saveClosed(); loadBrain(); }
        });
      });
      addRow.appendChild(add);
      rows.appendChild(addRow);

      // a brain dropped on a project moves there
      sec.addEventListener('dragover', (e) => {
        if (!drag || drag.project === p.id || !p.exists) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        clearOver();
        sec.dataset.over = '';
      });
      sec.addEventListener('dragleave', (e) => { if (!sec.contains(e.relatedTarget)) sec.removeAttribute('data-over'); });
      sec.addEventListener('drop', async (e) => {
        if (!drag || drag.project === p.id) return;
        e.preventDefault();
        const from = drag.project, id = drag.brain;
        drag = null;
        clearOver();
        const r = await shell.brains.move(from, id, p.id).catch(() => null);
        if (r && !r.ok) toast(r.error);
        else { closedProjects.delete(p.id); saveClosed(); }
        await loadProjects(true);
        loadBrain();
      });

      group.appendChild(sec);
    }

    root.appendChild(group);
    treeEl.appendChild(root);
    seen = now;
    treeEl.scrollTop = scroll;
    if (editing) requestAnimationFrame(() => { const i = treeEl.querySelector('.bt-in'); if (i) i.focus(); });
  }

  function clearOver() {
    for (const s of treeEl.querySelectorAll('[data-over]')) s.removeAttribute('data-over');
  }

  // The buttons of a row, in the gutter at its right edge.
  function rowActions(buttons) {
    const box = el('div', 'bt-acts');
    box.append(...buttons);
    return box;
  }

  // A folder: opens the brain's folder in the file explorer.
  function revealButton(run) {
    const b = el('button', 'bt-act bt-open');
    b.type = 'button';
    b.title = 'Open folder';
    b.setAttribute('aria-label', 'Open folder');
    b.innerHTML = FOLDER;
    b.addEventListener('click', (e) => { e.stopPropagation(); run(); });
    return b;
  }

  // A small cross that asks twice: the first press arms it, the second removes.
  function removeButton(title, run) {
    const x = el('button', 'bt-act bt-x');
    x.type = 'button';
    x.title = title;
    x.setAttribute('aria-label', title);
    x.innerHTML = CROSS;
    let armed = 0;
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!armed) {
        x.dataset.armed = '';
        armed = setTimeout(() => { armed = 0; x.removeAttribute('data-armed'); }, 2400);
        return;
      }
      clearTimeout(armed);
      armed = 0;
      x.removeAttribute('data-armed');
      run();
    });
    x.addEventListener('mouseleave', () => { if (armed) { clearTimeout(armed); armed = 0; x.removeAttribute('data-armed'); } });
    return x;
  }

  function toast(message) {
    if (!message) return;
    const host = document.getElementById('toasts');
    if (!host) return;
    const t = el('div', 'toast', message);
    host.appendChild(t);
    setTimeout(() => t.remove(), 3200);
  }

  /* ---------- loading ---------- */

  let projectsBusy = false, projectsQueued = false;
  async function loadProjects(force) {
    if (!shell || !shell.projects) return;
    if (projectsBusy) { projectsQueued = true; return; }
    projectsBusy = true;
    let next = null;
    try { next = await shell.projects.list(); } catch (e) { next = null; }
    projectsBusy = false;
    if (next) {
      state.projects = next.projects || [];
      state.active = next.active || '';
      state.brain = next.brain || '';
      const a = activeProject();
      // a brain is always selected while the pane is open and the project has one
      if (state.open && a && a.exists && (a.brains || []).length && !(a.brains || []).some((b) => b.id === state.brain)) {
        const first = a.brains[0].id;
        state.brain = first;
        shell.brains.select(a.id, first).catch(() => {});
      }
    }
    paintTree(force);
    Graph.paintEmpty();
    if (projectsQueued) { projectsQueued = false; loadProjects(); }
  }

  let brainBusy = false, brainQueued = false, lastBrain = '', lastProject = '';
  async function loadBrain() {
    if (!bridge) return;
    if (brainBusy) { brainQueued = true; return; }
    brainBusy = true;
    let g = null;
    const want = state.brain;
    try {
      if (want) g = await bridge.graph(want);
    } catch (e) { g = null; }
    brainBusy = false;
    const fresh = want !== lastBrain || state.active !== lastProject;
    lastBrain = want;
    lastProject = state.active;
    Graph.setData(g && g.brain ? g : { brain: '', nodes: [], edges: [] }, fresh);
    if (brainQueued) { brainQueued = false; loadBrain(); }
  }

  let refreshT = 0;
  function refreshSoon() {
    if (!state.open || refreshT) return;
    refreshT = setTimeout(async () => {
      refreshT = 0;
      if (!state.open) return;
      await loadProjects();
      if (state.open) loadBrain();
    }, 140);
  }

  async function selectBrain(projectId, brainId) {
    if (!shell || !shell.brains) return;
    if (projectId === state.active && brainId === state.brain && state.open) { Graph.fit(); return; }
    state.active = projectId;
    state.brain = brainId;
    paintTree(true);
    await shell.brains.select(projectId, brainId).catch(() => {});
    await loadProjects();
    await loadBrain();
  }

  async function activate(projectId) {
    if (!shell || !shell.projects) return;
    state.active = projectId;
    await shell.projects.select(projectId).catch(() => {});
    await loadProjects(true);
    loadBrain();
  }

  /* ---------- the pane ---------- */

  function showPane(open) {
    if (open === state.open) return;
    state.open = open;
    document.dispatchEvent(new CustomEvent('zenith-wake'));   // the stage changes hands (app.js paints it)
    btn.setAttribute('aria-pressed', String(open));
    body.toggleAttribute('data-brain', open);
    stageEl.toggleAttribute('data-brain', open);
    pane.setAttribute('aria-hidden', String(!open));
    pane.inert = !open;
    const files = body.querySelector('.files-scroll');
    if (files) files.inert = open || body.hasAttribute('data-plugins') || body.hasAttribute('data-designs');
    gv.hidden = !open;
    if (open) {
      btn.removeAttribute('data-fresh');
      btn.title = 'Brain';
      document.dispatchEvent(new CustomEvent('zenith-pane', { detail: 'brain' }));
      loadProjects().then(() => loadBrain());
    } else {
      Graph.hidden();
    }
  }

  btn.setAttribute('aria-pressed', 'false');
  btn.title = 'Brain';
  btn.addEventListener('click', () => showPane(!state.open));
  document.addEventListener('zenith-pane', (e) => { if (e.detail !== 'brain' && state.open) showPane(false); });

  if (bridge && bridge.onChange) {
    bridge.onChange(() => {
      if (!state.open) { btn.setAttribute('data-fresh', ''); btn.title = 'Brain — new notes'; }
      refreshSoon();
    });
  }
  if (shell && shell.projects && shell.projects.onChange) shell.projects.onChange(() => refreshSoon());
  if (shell && shell.workspace && shell.workspace.onChange) {
    shell.workspace.onChange(() => refreshSoon());
  }

  document.addEventListener('zenith-brain-mode', (e) => {
    const on = Boolean(e.detail && e.detail.on);
    btn.toggleAttribute('data-brain-on', on);
    pane.toggleAttribute('data-brain-on', on);
    // switching the mode on from the menu takes you to the brain
    if (on && e.detail && e.detail.user && !state.open) showPane(true);
  });
  if (localStorage.getItem('zenith-brain') === '1') { btn.setAttribute('data-brain-on', ''); pane.setAttribute('data-brain-on', ''); }

  /* ================================================================
     New Folder: a project is named when it is made
     ================================================================ */

  const np = el('form', 'np');
  np.hidden = true;
  np.setAttribute('aria-label', 'New project');
  np.innerHTML = '<input class="np-in" type="text" maxlength="60" placeholder="Project name" aria-label="Project name" autocomplete="off" spellcheck="false">' +
    '<button class="np-go" type="submit">Create</button>' +
    '<button class="np-browse" type="button" title="Use a folder from your computer" aria-label="Use a folder from your computer">' +
    '<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"><path d="M1.5 3.5h4.5l1.5 1.5h7v8.5h-13z"/></svg></button>' +
    '<div class="np-err" role="alert" hidden></div>';
  document.body.appendChild(np);
  const npIn = np.querySelector('.np-in');
  const npErr = np.querySelector('.np-err');

  function placeNp() {
    const r = newProjectBtn.getBoundingClientRect();
    np.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 330)) + 'px';
    np.style.top = r.bottom + 8 + 'px';
  }
  function showNp(open) {
    if (open === !np.hidden) return;
    if (open) {
      placeNp();
      np.hidden = false;
      npErr.hidden = true;
      npIn.value = '';
      void np.offsetWidth;
      np.setAttribute('data-open', '');
      newProjectBtn.setAttribute('aria-expanded', 'true');
      npIn.focus();
    } else {
      np.removeAttribute('data-open');
      np.hidden = true;
      newProjectBtn.setAttribute('aria-expanded', 'false');
    }
  }
  function npFail(message) {
    npErr.textContent = message || 'That did not work.';
    npErr.hidden = false;
    np.removeAttribute('data-shake'); void np.offsetWidth; np.setAttribute('data-shake', '');
  }
  async function finishNp(r) {
    if (r && r.ok) {
      showNp(false);
      await loadProjects(true);
      if (state.open) loadBrain();
      return;
    }
    if (r && r.cancelled) return;
    npFail(r && r.error);
  }
  newProjectBtn.setAttribute('aria-haspopup', 'dialog');
  newProjectBtn.setAttribute('aria-expanded', 'false');
  newProjectBtn.addEventListener('click', () => { if (shell && shell.projects) showNp(np.hidden); });
  np.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = npIn.value.trim();
    if (!name) { npFail('Give the project a name.'); npIn.focus(); return; }
    finishNp(await shell.projects.create(name).catch(() => null));
  });
  np.querySelector('.np-browse').addEventListener('click', async () => {
    finishNp(await shell.projects.browse(npIn.value.trim()).catch(() => null));
  });
  npIn.addEventListener('input', () => { npErr.hidden = true; });
  np.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); showNp(false); newProjectBtn.focus(); } });
  document.addEventListener('pointerdown', (e) => {
    if (np.hidden) return;
    if (np.contains(e.target) || newProjectBtn.contains(e.target)) return;
    showNp(false);
  });
  window.addEventListener('resize', () => { if (!np.hidden) placeNp(); });

  /* ================================================================
     The graph: the selected brain as dots and lines, in the middle of the window.

     A reverse-engineered copy of Obsidian's graph view, drawn into the app's own stage canvas so
     it sits under the chat the way the swarm does. The numbers are Obsidian's:
       - a dot is max(8, min(3·√(links+1), 30)) wide, and dots scale with √zoom so they stay
         readable when zoomed out; a line is one screen pixel;
       - labels fade in with zoom (log2 of the scale), the hovered dot and its neighbours stay
         bright and everything else drops to 20 %, the hovered label drops 15 px;
       - zoom is 1.5^(-wheel/120), eased, toward the pointer when zooming in and toward the
         middle when zooming out;
       - forces are d3's: pull to the centre (0.1), links (distance 250, strength 1/min(degree)),
         many-body repulsion (-1000, min distance 30), collision (radius 60, 0.5), velocity
         decay 0.6, alpha cooling over 300 ticks; dragging a dot holds alpha at 0.3.
     ================================================================ */
  const Graph = (() => {
    const jne = (p, t = 0.01) => (Math.pow(t, 1 - p) - t) / (1 - t);                 // slider -> strength
    const gne = (v, t = 0.01) => 1 - Math.log(v * (1 - t) + t) / Math.log(t);        // strength -> slider
    const ALPHA_MIN = 0.001, ALPHA_DECAY = 1 - Math.pow(ALPHA_MIN, 1 / 300), VEL_DECAY = 0.6;
    const DIM = 0.2;                                                                   // Obsidian's C3
    const STORE = 'zenith-brain-graph';

    const DEFAULTS = () => ({
      filters: { search: '', orphans: true, existingOnly: false, local: false, depth: 1 },
      groups: [],
      display: { arrows: false, textFade: 0, nodeSize: 1, linkSize: 1, d3: false },
      forces: { center: gne(0.1), repel: 10, link: 1, distance: 250 },
      open: { filters: false, groups: false, display: false, forces: false },
    });
    const merge = (base, over) => {
      for (const k of Object.keys(base)) {
        if (over && typeof over[k] === typeof base[k] && base[k] !== null && typeof base[k] === 'object' && !Array.isArray(base[k])) merge(base[k], over[k]);
        else if (over && typeof over[k] === typeof base[k]) base[k] = over[k];
      }
      return base;
    };
    // The display, forces and filters are the user's own and stay in this browser. The groups belong to
    // the brain: they are kept in its vault, so the agents that build it and the user who reads it share them.
    let opts = merge(DEFAULTS(), readJson(STORE, null));
    opts.groups = [];
    const saveOpts = () => writeJson(STORE, { ...opts, groups: undefined });
    let groupSig = '[]', groupT = 0;
    const groupList = () => opts.groups.filter((g) => g.query.trim()).map((g) => ({ query: g.query.trim(), color: g.color }));
    function commitGroups() {
      clearTimeout(groupT);
      groupT = setTimeout(() => {
        const list = groupList();
        const sig = JSON.stringify(list);
        if (sig === groupSig) return;
        groupSig = sig;
        if (state.brain && bridge && bridge.saveGroups) bridge.saveGroups(state.brain, list).catch(() => {});
      }, 300);
    }
    // what the brain says; false when the panel already holds it or the user is typing in it
    function adoptGroups(list) {
      const next = (Array.isArray(list) ? list : []).filter((g) => g && typeof g.query === 'string')
        .map((g) => ({ query: g.query, color: COLORS.includes(g.color) ? g.color : 'blue' }));
      const sig = JSON.stringify(next);
      if (sig === groupSig) return false;
      const typing = document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('gv-gq');
      if (typing) return false;
      groupSig = sig;
      opts.groups = next;
      return true;
    }
    const freeColor = () => COLORS.find((c) => !opts.groups.some((g) => g.color === c)) || COLORS[opts.groups.length % COLORS.length];

    /* ---------- colours ---------- */
    const C = { node: [179, 179, 179], line: [63, 63, 63], text: [218, 218, 218], accent: [139, 124, 246], faint: [124, 124, 124], palette: {} };
    function rgbOf(value, fallback) {
      const s = String(value || '').trim();
      let m = /^#([0-9a-f]{6})$/i.exec(s);
      if (m) { const n = parseInt(m[1], 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
      m = /^#([0-9a-f]{3})$/i.exec(s);
      if (m) return [...m[1]].map((c) => parseInt(c + c, 16));
      m = /^rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/i.exec(s);
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : fallback;
    }
    function readColors() {
      const css = getComputedStyle(document.documentElement);
      const v = (name) => css.getPropertyValue(name);
      C.node = rgbOf(v('--gv-node'), C.node);
      C.line = rgbOf(v('--gv-line'), C.line);
      C.text = rgbOf(v('--gv-text'), C.text);
      C.faint = rgbOf(v('--gv-faint'), C.faint);
      C.accent = rgbOf(v('--brain-accent'), C.accent);
      for (const name of COLORS) C.palette[name] = rgbOf(v('--brain-' + name), C.node);
    }
    readColors();
    new MutationObserver(readColors).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', readColors);
    const themeBtn = document.getElementById('theme');
    if (themeBtn) themeBtn.addEventListener('click', () => setTimeout(readColors, 30));
    function rgbaQ(col, a) {
      const q = Math.max(0, Math.min(32, Math.round(a * 32)));
      const cache = col.q || (col.q = []);
      return cache[q] || (cache[q] = 'rgba(' + col[0] + ',' + col[1] + ',' + col[2] + ',' + (q / 32).toFixed(3) + ')');
    }

    /* ---------- data ---------- */
    let raw = { brain: '', nodes: [], edges: [] };
    let nodes = [], links = [], byId = new Map();
    const nearSet = new Set();
    let focusPath = '';
    let timelapse = null;
    let wantFit = false;
    const view = { W: 800, H: 600, CX: 400, CY: 300, DPR: 1 };

    // camera: the screen position of a world point is (CX + panX + x·scale, CY + panY + y·scale)
    let scale = 1, targetScale = 1, panX = 0, panY = 0, zoomX = 0, zoomY = 0;
    let hover = null, dragNode = null, dragMoved = false, panning = null, camGoal = null;
    let alpha = 1, alphaTarget = 0, acc = 0;
    let animating = true;   // set by every frame: does anything of the picture still move by itself (see calm())

    // 3D: the same picture, in space. The dots get a depth (z) and the forces work on it; what is drawn is a
    // perspective view of the cloud, turned about its middle like a ball in the hand. Flat and 3D are one
    // picture: it tilts into space (and the perspective grows) when 3D is switched on, and flattens out again.
    let R = [1, 0, 0, 0, 1, 0, 0, 0, 1];       // world -> camera (row major); the camera looks along +z: a larger z is further away
    let Rgoal = null;                           // a matrix R eases toward: the tilt on the way in, the flat one on the way out
    let mix3 = 0;                               // 0 flat .. 1 in space (eased): the perspective and the depth cue follow it
    let flatten = false;                        // leaving 3D: the depth runs out of the dots
    let pivoted = false;                        // the pan is measured from the pivot while the 3D picture is up
    let rot = null;                             // a drag that turns the brain
    let spinX = 0, spinY = 0;                   // the turning that goes on after a drag, rad/s about the screen's axes
    let gen = 0, sortedGen = -1;                // changes when the dots or links change
    const pivot = { x: 0, y: 0, z: 0 };
    let bound = 400;                            // radius of the cloud about the pivot

    const sizeOf = (n) => opts.display.nodeSize * (n.baseSize || 8);

    /* ---------- queries (the search of Filters and Groups) ---------- */
    function parseQuery(text) {
      const tokens = [];
      const re = /(-?)(path|file|tag):("[^"]*"|\S+)|(-?)"([^"]*)"|(-?)(\S+)/gi;
      let m;
      while ((m = re.exec(String(text || '')))) {
        if (m[2]) tokens.push({ op: m[2].toLowerCase(), neg: m[1] === '-', value: m[3].replace(/^"|"$/g, '').replace(/^#/, '').toLowerCase() });
        else if (m[5] !== undefined) tokens.push({ op: 'text', neg: m[4] === '-', value: m[5].toLowerCase() });
        else if (m[7]) tokens.push({ op: 'text', neg: m[6] === '-', value: m[7].toLowerCase() });
      }
      return tokens.filter((t) => t.value);
    }
    const queryCache = new Map();
    function matches(node, text) {
      let tokens = queryCache.get(text);
      if (!tokens) { tokens = parseQuery(text); queryCache.set(text, tokens); if (queryCache.size > 40) queryCache.delete(queryCache.keys().next().value); }
      if (!tokens.length) return false;
      const title = (node.title || '').toLowerCase(), path = (node.path || '').toLowerCase();
      for (const t of tokens) {
        let hit;
        if (t.op === 'path') hit = path.includes(t.value);
        else if (t.op === 'file') hit = (node.name || title).toLowerCase().includes(t.value);
        else if (t.op === 'tag') hit = (node.tags || []).some((x) => x === t.value || x.startsWith(t.value + '/'));
        else hit = title.includes(t.value) || path.includes(t.value) || (node.summary || '').toLowerCase().includes(t.value);
        if (hit === t.neg) return false;
      }
      return true;
    }

    function groupColor(rn) {
      for (const g of opts.groups) if (g.query.trim() && matches(rn, g.query)) return C.palette[g.color] || null;
      if (rn.color && C.palette[rn.color]) return C.palette[rn.color];
      return null;
    }

    /* ---------- building the simulation from the data and the filters ---------- */
    function visible() {
      const f = opts.filters;
      let ns = raw.nodes;
      let es = raw.edges;
      if (timelapse) {
        const shown = new Set(ns.filter((n) => n.type === 'note' && timelapse.order.get(n.path) < timelapse.count).map((n) => n.path));
        ns = ns.filter((n) => shown.has(n.path) || (n.type === 'unresolved' && es.some((e) => e.target === n.path && shown.has(e.source))));
      }
      if (f.existingOnly) ns = ns.filter((n) => n.type === 'note');
      if (f.search.trim()) ns = ns.filter((n) => matches(n, f.search));
      let keep = new Set(ns.map((n) => n.path));
      es = es.filter((e) => keep.has(e.source) && keep.has(e.target));
      const centre = keep.has(focusPath) ? focusPath : keep.has('Home.md') ? 'Home.md' : '';
      if (f.local && centre) {
        const near = new Set([centre]);
        let ring = [centre];
        for (let d = 0; d < f.depth; d++) {
          const next = [];
          for (const e of es) {
            if (near.has(e.source) && !near.has(e.target)) { near.add(e.target); next.push(e.target); }
            if (near.has(e.target) && !near.has(e.source)) { near.add(e.source); next.push(e.source); }
          }
          ring = next;
          if (!ring.length) break;
        }
        ns = ns.filter((n) => near.has(n.path));
        keep = new Set(ns.map((n) => n.path));
        es = es.filter((e) => keep.has(e.source) && keep.has(e.target));
      }
      if (!f.orphans) {
        const linked = new Set();
        for (const e of es) { linked.add(e.source); linked.add(e.target); }
        ns = ns.filter((n) => linked.has(n.path));
        keep = new Set(ns.map((n) => n.path));
      }
      return { ns, es };
    }

    function sameTopology(ns, es) {
      if (ns.length !== nodes.length || es.length !== links.length) return false;
      for (let i = 0; i < ns.length; i++) {
        if (!byId.has(ns[i].path)) return false;
      }
      let ordered = true;
      for (let i = 0; i < es.length; i++) {
        const e = es[i], l = links[i];
        if (l.s.id !== e.source || l.t.id !== e.target || l.both !== Boolean(e.both)) { ordered = false; break; }
      }
      if (ordered) return true;
      const linkKeys = new Set();
      for (let i = 0; i < links.length; i++) {
        const l = links[i];
        linkKeys.add(l.s.id + '\u0000' + l.t.id + '\u0000' + (l.both ? 1 : 0));
      }
      if (linkKeys.size !== links.length) return false;
      for (let i = 0; i < es.length; i++) {
        const e = es[i];
        if (!linkKeys.has(e.source + '\u0000' + e.target + '\u0000' + (e.both ? 1 : 0))) return false;
      }
      return true;
    }

    function rebuild() {
      const { ns, es } = visible();
      const prev = byId;
      const now = performance.now();
      const next = new Map();
      let fresh = 0;
      for (const rn of ns) {
        let n = prev.get(rn.path);
        if (!n) {
          n = { id: rn.path, x: NaN, y: NaN, z: 0, vx: 0, vy: 0, vz: 0, fx: null, fy: null, fz: null, fade: 1, moveText: 0, born: now + fresh * 6, deg: 0, baseSize: 8 };
          fresh++;
        }
        n.title = rn.title; n.name = rn.name; n.type = rn.type; n.color = rn.color; n.summary = rn.summary; n.tags = rn.tags; n.path = rn.path;
        n.tint = groupColor(rn);
        next.set(rn.path, n);
      }
      // new dots start next to a dot they link to, else on d3's spiral
      if (fresh) {
        const neighbours = new Map();
        for (const e of es) {
          const s = next.get(e.source), t = next.get(e.target);
          if (!s || !t) continue;
          if (!Number.isFinite(s.x)) (neighbours.get(s.id) || neighbours.set(s.id, []).get(s.id)).push(t);
          if (!Number.isFinite(t.x)) (neighbours.get(t.id) || neighbours.set(t.id, []).get(t.id)).push(s);
        }
        let i = 0;
        for (const n of next.values()) {
          i++;
          if (Number.isFinite(n.x)) continue;
          const nearList = neighbours.get(n.id);
          let sx = 0, sy = 0, sz = 0, cnt = 0;
          if (nearList) {
            for (let j = 0; j < nearList.length; j++) {
              const m = nearList[j];
              if (Number.isFinite(m.x)) { sx += m.x; sy += m.y; sz += m.z; cnt++; }
            }
          }
          if (cnt) {
            n.x = sx / cnt + (Math.random() - 0.5) * 40;
            n.y = sy / cnt + (Math.random() - 0.5) * 40;
            n.z = opts.display.d3 ? sz / cnt + (Math.random() - 0.5) * 40 : 0;
          } else {
            const r = 10 * Math.sqrt(0.5 + i), a = i * Math.PI * (3 - Math.sqrt(5));
            n.x = r * Math.cos(a); n.y = r * Math.sin(a);
            n.z = opts.display.d3 ? (Math.random() - 0.5) * opts.forces.distance * 0.5 : 0;
          }
        }
      }
      byId = next;
      gen++;
      nodes = [...next.values()];
      links = [];
      for (const n of nodes) n.deg = 0;
      for (const e of es) {
        const s = next.get(e.source), t = next.get(e.target);
        if (!s || !t) continue;
        links.push({ s, t, a: 1, both: Boolean(e.both) });
        s.deg++; t.deg++;
      }
      for (const n of nodes) {
        n.deg = Math.max(0, n.deg);
        n.baseSize = Math.max(8, Math.min(Math.sqrt(n.deg + 1) * 3, 30));
      }
      if (hover && !byId.has(hover.id)) hover = null;
      if (dragNode && !byId.has(dragNode.id)) dragNode = null;
      stat();
    }

    function stat() {
      if (!ui) return;
      ui.name.textContent = raw.brain || '';
      const n = nodes.filter((x) => x.type === 'note').length;
      ui.stat.textContent = nodes.length ? n + (n === 1 ? ' note' : ' notes') + ' · ' + links.length + (links.length === 1 ? ' link' : ' links') : '';
    }

    function setData(g, fresh) {
      raw = g && Array.isArray(g.nodes) ? g : { brain: '', nodes: [], edges: [] };
      if (fresh) { byId = new Map(); nodes = []; links = []; hover = null; dragNode = null; timelapse = null; focusPath = ''; groupSig = ''; }
      if (adoptGroups(raw.groups) && ui) ui.controls.forEach((f) => f());
      if (!fresh && nodes.length && !timelapse) {
        const { ns, es } = visible();
        if (sameTopology(ns, es)) {
          for (let i = 0; i < ns.length; i++) {
            const rn = ns[i], n = byId.get(rn.path);
            n.title = rn.title; n.name = rn.name; n.type = rn.type; n.color = rn.color; n.summary = rn.summary; n.tags = rn.tags; n.path = rn.path;
            n.tint = groupColor(rn);
          }
          stat();
          paintEmpty();
          if (state.open) document.dispatchEvent(new CustomEvent('zenith-wake'));
          return;
        }
      }
      rebuild();
      if (fresh) {
        rot = null; spinX = spinY = 0;
        if (opts.display.d3) { mix3 = 1; R = tiltMatrix(); Rgoal = null; flatten = false; pivoted = true; }
        alpha = 1; alphaTarget = 0;
        // settle the layout before the first picture, within a small time budget
        const t0 = performance.now();
        for (let i = 0; i < 260 && nodes.length && alpha > 0.015 && performance.now() - t0 < 160; i++) tick();
        wantFit = true;
        const t = performance.now();
        nodes.forEach((n, i) => { n.born = t + Math.min(i, 60) * 7; });
      } else {
        alpha = Math.max(alpha, 0.3);
      }
      paintEmpty();
    }

    /* ---------- the forces ---------- */
    const THETA2 = 0.81; // Barnes-Hut theta = 0.9
    const COLLIDE_D = 120, COLLIDE_D2 = 14400, INV_CELL = 1 / COLLIDE_D, BH_MAX_DEPTH = 24;
    // Below this many nodes the exact pair loop is cheaper than building a tree or a hash grid every tick
    // (measured at 500 nodes in 3D: 18 ms exact vs 36 ms with the tree, so the tree only earns its keep higher up).
    const EXACT_MAX = 700;
    let bhCap = 4096;
    let qtX = new Float64Array(bhCap), qtY = new Float64Array(bhCap), qtZ = new Float64Array(bhCap);
    let qtHalf = new Float64Array(bhCap);
    let qtMx = new Float64Array(bhCap), qtMy = new Float64Array(bhCap), qtMz = new Float64Array(bhCap);
    let qtMass = new Int32Array(bhCap), qtHead = new Int32Array(bhCap), qtChild = new Int32Array(bhCap * 8);
    const bhStack = new Int32Array(512);
    let nodeCap = 1024;
    let qNext = new Int32Array(nodeCap);
    let gridNext = new Int32Array(nodeCap), gxArr = new Int32Array(nodeCap), gyArr = new Int32Array(nodeCap), gzArr = new Int32Array(nodeCap);
    let gridHead = new Int32Array(4096);

    function ensureSpatialBufs(n) {
      if (n <= nodeCap) return;
      while (nodeCap < n) nodeCap *= 2;
      qNext = new Int32Array(nodeCap);
      gridNext = new Int32Array(nodeCap);
      gxArr = new Int32Array(nodeCap);
      gyArr = new Int32Array(nodeCap);
      gzArr = new Int32Array(nodeCap);
      let h = gridHead.length;
      while (h < nodeCap * 4) h *= 2;
      if (h > gridHead.length) gridHead = new Int32Array(h);
    }

    function growBh() {
      const nextCap = bhCap * 2;
      const growF = (a, len) => { const b = new Float64Array(len); b.set(a); return b; };
      const growI = (a, len) => { const b = new Int32Array(len); b.set(a); return b; };
      qtX = growF(qtX, nextCap); qtY = growF(qtY, nextCap); qtZ = growF(qtZ, nextCap);
      qtHalf = growF(qtHalf, nextCap);
      qtMx = growF(qtMx, nextCap); qtMy = growF(qtMy, nextCap); qtMz = growF(qtMz, nextCap);
      qtMass = growI(qtMass, nextCap); qtHead = growI(qtHead, nextCap);
      qtChild = growI(qtChild, nextCap * 8);
      bhCap = nextCap;
    }

    function repel2(n, kAlpha) {
      if (n <= EXACT_MAX) {
        for (let i = 0; i < n; i++) {
          const a = nodes[i];
          for (let j = i + 1; j < n; j++) {
            const b = nodes[j];
            let x = b.x - a.x, y = b.y - a.y;
            if (x === 0) x = jiggle();
            if (y === 0) y = jiggle();
            let d2 = x * x + y * y;
            if (d2 < 900) d2 = Math.sqrt(900 * d2);
            const w = kAlpha / d2;
            a.vx += x * w; a.vy += y * w;
            b.vx -= x * w; b.vy -= y * w;
          }
        }
        return;
      }
      ensureSpatialBufs(n);
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let i = 0; i < n; i++) {
        const a = nodes[i];
        if (a.x < minX) minX = a.x; if (a.x > maxX) maxX = a.x;
        if (a.y < minY) minY = a.y; if (a.y > maxY) maxY = a.y;
      }
      const half = Math.max(maxX - minX, maxY - minY, 1) * 0.501;
      let cellCount = 1;
      qtX[0] = (minX + maxX) * 0.5; qtY[0] = (minY + maxY) * 0.5; qtHalf[0] = half;
      qtMx[0] = 0; qtMy[0] = 0; qtMass[0] = 0; qtHead[0] = -1;

      const alloc2 = (cx, cy, h) => {
        if (cellCount >= bhCap) growBh();
        const c = cellCount++;
        qtX[c] = cx; qtY[c] = cy; qtHalf[c] = h;
        qtMx[c] = 0; qtMy[c] = 0; qtMass[c] = 0; qtHead[c] = -1;
        return c;
      };

      for (let i = 0; i < n; i++) {
        const ax = nodes[i].x, ay = nodes[i].y;
        let c = 0, depth = 0;
        while (true) {
          qtMx[c] += ax; qtMy[c] += ay; qtMass[c]++;
          const head = qtHead[c];
          if (head === -1) { qtHead[c] = i; qNext[i] = -1; break; }
          if (head >= 0) {
            const first = nodes[head];
            if (depth >= BH_MAX_DEPTH || (Math.abs(first.x - ax) < 1e-6 && Math.abs(first.y - ay) < 1e-6)) {
              qNext[i] = head; qtHead[c] = i; break;
            }
            const base = c * 4;
            qtChild[base] = qtChild[base + 1] = qtChild[base + 2] = qtChild[base + 3] = -1;
            qtHead[c] = -2;
            const chHalf = qtHalf[c] * 0.5, cx = qtX[c], cy = qtY[c];
            let cur = head;
            while (cur !== -1) {
              const nxt = qNext[cur], cn = nodes[cur];
              const q = (cn.x >= cx ? 1 : 0) | (cn.y >= cy ? 2 : 0);
              let ch = qtChild[base + q];
              if (ch === -1) {
                ch = alloc2(cx + (q & 1 ? chHalf : -chHalf), cy + (q & 2 ? chHalf : -chHalf), chHalf);
                qtChild[base + q] = ch;
              }
              qtMx[ch] += cn.x; qtMy[ch] += cn.y; qtMass[ch]++;
              qNext[cur] = qtHead[ch]; qtHead[ch] = cur;
              cur = nxt;
            }
          }
          const base = c * 4, cx = qtX[c], cy = qtY[c], chHalf = qtHalf[c] * 0.5;
          const q = (ax >= cx ? 1 : 0) | (ay >= cy ? 2 : 0);
          let ch = qtChild[base + q];
          if (ch === -1) {
            ch = alloc2(cx + (q & 1 ? chHalf : -chHalf), cy + (q & 2 ? chHalf : -chHalf), chHalf);
            qtChild[base + q] = ch;
          }
          c = ch; depth++;
        }
      }

      for (let c = 0; c < cellCount; c++) {
        const m = qtMass[c];
        if (m > 0) { qtMx[c] /= m; qtMy[c] /= m; }
      }

      for (let i = 0; i < n; i++) {
        const a = nodes[i], ax = a.x, ay = a.y;
        let sp = 0;
        bhStack[sp++] = 0;
        while (sp > 0) {
          const c = bhStack[--sp];
          const mass = qtMass[c];
          if (!mass) continue;
          const head = qtHead[c];
          if (head === -2) {
            const x = qtMx[c] - ax, y = qtMy[c] - ay;
            const size = qtHalf[c] * 2;
            let d2 = x * x + y * y;
            if (size * size < THETA2 * d2) {
              if (d2 < 900) d2 = Math.sqrt(900 * d2);
              const w = mass * kAlpha / d2;
              a.vx += x * w; a.vy += y * w;
            } else {
              const base = c * 4;
              if (qtChild[base] >= 0) bhStack[sp++] = qtChild[base];
              if (qtChild[base + 1] >= 0) bhStack[sp++] = qtChild[base + 1];
              if (qtChild[base + 2] >= 0) bhStack[sp++] = qtChild[base + 2];
              if (qtChild[base + 3] >= 0) bhStack[sp++] = qtChild[base + 3];
            }
          } else {
            for (let j = head; j !== -1; j = qNext[j]) {
              if (j === i) continue;
              const b = nodes[j];
              let x = b.x - ax, y = b.y - ay;
              if (x === 0) x = jiggle();
              if (y === 0) y = jiggle();
              let d2 = x * x + y * y;
              if (d2 < 900) d2 = Math.sqrt(900 * d2);
              const w = kAlpha / d2;
              a.vx += x * w; a.vy += y * w;
            }
          }
        }
      }
    }

    function collide2(n) {
      if (n <= EXACT_MAX) {
        for (let i = 0; i < n; i++) {
          const a = nodes[i], xi = a.x + a.vx, yi = a.y + a.vy;
          for (let j = i + 1; j < n; j++) {
            const b = nodes[j];
            let x = xi - b.x - b.vx, y = yi - b.y - b.vy;
            let l = x * x + y * y;
            if (l >= COLLIDE_D2) continue;
            if (x === 0) { x = jiggle(); l += x * x; }
            if (y === 0) { y = jiggle(); l += y * y; }
            l = Math.sqrt(l);
            l = (COLLIDE_D - l) / l * 0.5;
            x *= l; y *= l;
            a.vx += x * 0.5; a.vy += y * 0.5;
            b.vx -= x * 0.5; b.vy -= y * 0.5;
          }
        }
        return;
      }
      ensureSpatialBufs(n);
      const mask = gridHead.length - 1;
      gridHead.fill(-1);
      for (let i = n - 1; i >= 0; i--) {
        const a = nodes[i];
        const gx = Math.floor((a.x + a.vx) * INV_CELL), gy = Math.floor((a.y + a.vy) * INV_CELL);
        gxArr[i] = gx; gyArr[i] = gy;
        const h = (Math.imul(gx, 73856093) ^ Math.imul(gy, 19349663)) & mask;
        gridNext[i] = gridHead[h];
        gridHead[h] = i;
      }
      for (let i = 0; i < n; i++) {
        const a = nodes[i], xi = a.x + a.vx, yi = a.y + a.vy;
        const gxi = gxArr[i], gyi = gyArr[i];
        for (let dx = -1; dx <= 1; dx++) {
          const nx = gxi + dx;
          for (let dy = -1; dy <= 1; dy++) {
            const ny = gyi + dy;
            const h = (Math.imul(nx, 73856093) ^ Math.imul(ny, 19349663)) & mask;
            for (let j = gridHead[h]; j !== -1; j = gridNext[j]) {
              if (j <= i || gxArr[j] !== nx || gyArr[j] !== ny) continue;
              const b = nodes[j];
              let x = xi - b.x - b.vx, y = yi - b.y - b.vy;
              let l = x * x + y * y;
              if (l >= COLLIDE_D2) continue;
              if (x === 0) { x = jiggle(); l += x * x; }
              if (y === 0) { y = jiggle(); l += y * y; }
              l = Math.sqrt(l);
              l = (COLLIDE_D - l) / l * 0.5;
              x *= l; y *= l;
              a.vx += x * 0.5; a.vy += y * 0.5;
              b.vx -= x * 0.5; b.vy -= y * 0.5;
            }
          }
        }
      }
    }

    function repel3(n, kAlpha) {
      if (n <= EXACT_MAX) {
        for (let i = 0; i < n; i++) {
          const a = nodes[i];
          for (let j = i + 1; j < n; j++) {
            const b = nodes[j];
            let x = b.x - a.x, y = b.y - a.y, z = b.z - a.z;
            if (x === 0) x = jiggle();
            if (y === 0) y = jiggle();
            if (z === 0) z = jiggle();
            let d2 = x * x + y * y + z * z;
            if (d2 < 900) d2 = Math.sqrt(900 * d2);
            const w = kAlpha / d2;
            a.vx += x * w; a.vy += y * w; a.vz += z * w;
            b.vx -= x * w; b.vy -= y * w; b.vz -= z * w;
          }
        }
        return;
      }
      ensureSpatialBufs(n);
      let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < n; i++) {
        const a = nodes[i];
        if (a.x < minX) minX = a.x; if (a.x > maxX) maxX = a.x;
        if (a.y < minY) minY = a.y; if (a.y > maxY) maxY = a.y;
        if (a.z < minZ) minZ = a.z; if (a.z > maxZ) maxZ = a.z;
      }
      const half = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1) * 0.501;
      let cellCount = 1;
      qtX[0] = (minX + maxX) * 0.5; qtY[0] = (minY + maxY) * 0.5; qtZ[0] = (minZ + maxZ) * 0.5; qtHalf[0] = half;
      qtMx[0] = 0; qtMy[0] = 0; qtMz[0] = 0; qtMass[0] = 0; qtHead[0] = -1;

      const alloc3 = (cx, cy, cz, h) => {
        if (cellCount >= bhCap) growBh();
        const c = cellCount++;
        qtX[c] = cx; qtY[c] = cy; qtZ[c] = cz; qtHalf[c] = h;
        qtMx[c] = 0; qtMy[c] = 0; qtMz[c] = 0; qtMass[c] = 0; qtHead[c] = -1;
        return c;
      };

      for (let i = 0; i < n; i++) {
        const a = nodes[i], ax = a.x, ay = a.y, az = a.z;
        let c = 0, depth = 0;
        while (true) {
          qtMx[c] += ax; qtMy[c] += ay; qtMz[c] += az; qtMass[c]++;
          const head = qtHead[c];
          if (head === -1) { qtHead[c] = i; qNext[i] = -1; break; }
          if (head >= 0) {
            const first = nodes[head];
            if (depth >= BH_MAX_DEPTH || (Math.abs(first.x - ax) < 1e-6 && Math.abs(first.y - ay) < 1e-6 && Math.abs(first.z - az) < 1e-6)) {
              qNext[i] = head; qtHead[c] = i; break;
            }
            const base = c * 8;
            for (let k = 0; k < 8; k++) qtChild[base + k] = -1;
            qtHead[c] = -2;
            const chHalf = qtHalf[c] * 0.5, cx = qtX[c], cy = qtY[c], cz = qtZ[c];
            let cur = head;
            while (cur !== -1) {
              const nxt = qNext[cur], cn = nodes[cur];
              const q = (cn.x >= cx ? 1 : 0) | (cn.y >= cy ? 2 : 0) | (cn.z >= cz ? 4 : 0);
              let ch = qtChild[base + q];
              if (ch === -1) {
                ch = alloc3(cx + (q & 1 ? chHalf : -chHalf), cy + (q & 2 ? chHalf : -chHalf), cz + (q & 4 ? chHalf : -chHalf), chHalf);
                qtChild[base + q] = ch;
              }
              qtMx[ch] += cn.x; qtMy[ch] += cn.y; qtMz[ch] += cn.z; qtMass[ch]++;
              qNext[cur] = qtHead[ch]; qtHead[ch] = cur;
              cur = nxt;
            }
          }
          const base = c * 8, cx = qtX[c], cy = qtY[c], cz = qtZ[c], chHalf = qtHalf[c] * 0.5;
          const q = (ax >= cx ? 1 : 0) | (ay >= cy ? 2 : 0) | (az >= cz ? 4 : 0);
          let ch = qtChild[base + q];
          if (ch === -1) {
            ch = alloc3(cx + (q & 1 ? chHalf : -chHalf), cy + (q & 2 ? chHalf : -chHalf), cz + (q & 4 ? chHalf : -chHalf), chHalf);
            qtChild[base + q] = ch;
          }
          c = ch; depth++;
        }
      }

      for (let c = 0; c < cellCount; c++) {
        const m = qtMass[c];
        if (m > 0) { qtMx[c] /= m; qtMy[c] /= m; qtMz[c] /= m; }
      }

      for (let i = 0; i < n; i++) {
        const a = nodes[i], ax = a.x, ay = a.y, az = a.z;
        let sp = 0;
        bhStack[sp++] = 0;
        while (sp > 0) {
          const c = bhStack[--sp];
          const mass = qtMass[c];
          if (!mass) continue;
          const head = qtHead[c];
          if (head === -2) {
            const x = qtMx[c] - ax, y = qtMy[c] - ay, z = qtMz[c] - az;
            const size = qtHalf[c] * 2;
            let d2 = x * x + y * y + z * z;
            if (size * size < THETA2 * d2) {
              if (d2 < 900) d2 = Math.sqrt(900 * d2);
              const w = mass * kAlpha / d2;
              a.vx += x * w; a.vy += y * w; a.vz += z * w;
            } else {
              const base = c * 8;
              for (let k = 0; k < 8; k++) if (qtChild[base + k] >= 0) bhStack[sp++] = qtChild[base + k];
            }
          } else {
            for (let j = head; j !== -1; j = qNext[j]) {
              if (j === i) continue;
              const b = nodes[j];
              let x = b.x - ax, y = b.y - ay, z = b.z - az;
              if (x === 0) x = jiggle();
              if (y === 0) y = jiggle();
              if (z === 0) z = jiggle();
              let d2 = x * x + y * y + z * z;
              if (d2 < 900) d2 = Math.sqrt(900 * d2);
              const w = kAlpha / d2;
              a.vx += x * w; a.vy += y * w; a.vz += z * w;
            }
          }
        }
      }
    }

    function collide3(n) {
      if (n <= EXACT_MAX) {
        for (let i = 0; i < n; i++) {
          const a = nodes[i], xi = a.x + a.vx, yi = a.y + a.vy, zi = a.z + a.vz;
          for (let j = i + 1; j < n; j++) {
            const b = nodes[j];
            let x = xi - b.x - b.vx, y = yi - b.y - b.vy, z = zi - b.z - b.vz;
            let l = x * x + y * y + z * z;
            if (l >= COLLIDE_D2) continue;
            if (x === 0) { x = jiggle(); l += x * x; }
            if (y === 0) { y = jiggle(); l += y * y; }
            if (z === 0) { z = jiggle(); l += z * z; }
            l = Math.sqrt(l);
            l = (COLLIDE_D - l) / l * 0.5;
            x *= l; y *= l; z *= l;
            a.vx += x * 0.5; a.vy += y * 0.5; a.vz += z * 0.5;
            b.vx -= x * 0.5; b.vy -= y * 0.5; b.vz -= z * 0.5;
          }
        }
        return;
      }
      ensureSpatialBufs(n);
      const mask = gridHead.length - 1;
      gridHead.fill(-1);
      for (let i = n - 1; i >= 0; i--) {
        const a = nodes[i];
        const gx = Math.floor((a.x + a.vx) * INV_CELL), gy = Math.floor((a.y + a.vy) * INV_CELL), gz = Math.floor((a.z + a.vz) * INV_CELL);
        gxArr[i] = gx; gyArr[i] = gy; gzArr[i] = gz;
        const h = (Math.imul(gx, 73856093) ^ Math.imul(gy, 19349663) ^ Math.imul(gz, 83492791)) & mask;
        gridNext[i] = gridHead[h];
        gridHead[h] = i;
      }
      for (let i = 0; i < n; i++) {
        const a = nodes[i], xi = a.x + a.vx, yi = a.y + a.vy, zi = a.z + a.vz;
        const gxi = gxArr[i], gyi = gyArr[i], gzi = gzArr[i];
        for (let dx = -1; dx <= 1; dx++) {
          const nx = gxi + dx;
          for (let dy = -1; dy <= 1; dy++) {
            const ny = gyi + dy;
            for (let dz = -1; dz <= 1; dz++) {
              const nz = gzi + dz;
              const h = (Math.imul(nx, 73856093) ^ Math.imul(ny, 19349663) ^ Math.imul(nz, 83492791)) & mask;
              for (let j = gridHead[h]; j !== -1; j = gridNext[j]) {
                if (j <= i || gxArr[j] !== nx || gyArr[j] !== ny || gzArr[j] !== nz) continue;
                const b = nodes[j];
                let x = xi - b.x - b.vx, y = yi - b.y - b.vy, z = zi - b.z - b.vz;
                let l = x * x + y * y + z * z;
                if (l >= COLLIDE_D2) continue;
                if (x === 0) { x = jiggle(); l += x * x; }
                if (y === 0) { y = jiggle(); l += y * y; }
                if (z === 0) { z = jiggle(); l += z * z; }
                l = Math.sqrt(l);
                l = (COLLIDE_D - l) / l * 0.5;
                x *= l; y *= l; z *= l;
                a.vx += x * 0.5; a.vy += y * 0.5; a.vz += z * 0.5;
                b.vx -= x * 0.5; b.vy -= y * 0.5; b.vz -= z * 0.5;
              }
            }
          }
        }
      }
    }

    function jiggle() { return (Math.random() - 0.5) * 1e-6; }
    function tick() { if (opts.display.d3) tick3(); else tick2(); }
    function tick2() {
      alpha += (alphaTarget - alpha) * ALPHA_DECAY;
      const n = nodes.length;
      if (!n) return;
      const F = opts.forces;
      const centre = jne(F.center), linkK = jne(F.link), distance = F.distance;
      let repel = F.repel * F.repel * F.repel; if (Math.abs(repel) < 1) repel = 1; repel = -repel;

      for (let i = 0; i < n; i++) {              // pull to the centre (forceX, forceY)
        const a = nodes[i];
        a.vx += (0 - a.x) * centre * alpha;
        a.vy += (0 - a.y) * centre * alpha;
      }
      for (let i = 0; i < links.length; i++) {   // links (forceLink)
        const l = links[i], s = l.s, t = l.t;
        let x = t.x + t.vx - s.x - s.vx || jiggle();
        let y = t.y + t.vy - s.y - s.vy || jiggle();
        let d = Math.sqrt(x * x + y * y);
        const cs = s.deg, ct = t.deg;
        d = (d - distance) / d * alpha * linkK / Math.min(cs, ct);
        x *= d; y *= d;
        const b = cs / (cs + ct);
        t.vx -= x * b; t.vy -= y * b;
        s.vx += x * (1 - b); s.vy += y * (1 - b);
      }
      repel2(n, repel * alpha);
      collide2(n);
      for (let i = 0; i < n; i++) {               // move, with velocity decay
        const a = nodes[i];
        if (a.fx == null) { a.vx *= VEL_DECAY; a.x += a.vx; } else { a.x = a.fx; a.vx = 0; }
        if (a.fy == null) { a.vy *= VEL_DECAY; a.y += a.vy; } else { a.y = a.fy; a.vy = 0; }
      }
    }
    const reheat = (a = 0.3) => { alpha = Math.max(alpha, a); };

    /* ---------- 3D ---------- */
    // The same forces in three axes: the pull to the centre, the links, the repulsion and the collision all take z.
    function tick3() {
      alpha += (alphaTarget - alpha) * ALPHA_DECAY;
      const n = nodes.length;
      if (!n) return;
      const F = opts.forces;
      const centre = jne(F.center), linkK = jne(F.link), distance = F.distance;
      let repel = F.repel * F.repel * F.repel; if (Math.abs(repel) < 1) repel = 1; repel = -repel;

      for (let i = 0; i < n; i++) {
        const a = nodes[i];
        a.vx -= a.x * centre * alpha; a.vy -= a.y * centre * alpha; a.vz -= a.z * centre * alpha;
      }
      for (let i = 0; i < links.length; i++) {
        const l = links[i], s = l.s, t = l.t;
        let x = t.x + t.vx - s.x - s.vx || jiggle();
        let y = t.y + t.vy - s.y - s.vy || jiggle();
        let z = t.z + t.vz - s.z - s.vz || jiggle();
        let d = Math.sqrt(x * x + y * y + z * z);
        const cs = s.deg, ct = t.deg;
        d = (d - distance) / d * alpha * linkK / Math.min(cs, ct);
        x *= d; y *= d; z *= d;
        const b = cs / (cs + ct);
        t.vx -= x * b; t.vy -= y * b; t.vz -= z * b;
        s.vx += x * (1 - b); s.vy += y * (1 - b); s.vz += z * (1 - b);
      }
      repel3(n, repel * alpha);
      collide3(n);
      for (let i = 0; i < n; i++) {
        const a = nodes[i];
        if (a.fx == null) { a.vx *= VEL_DECAY; a.x += a.vx; } else { a.x = a.fx; a.vx = 0; }
        if (a.fy == null) { a.vy *= VEL_DECAY; a.y += a.vy; } else { a.y = a.fy; a.vy = 0; }
        if (a.fz == null) { a.vz *= VEL_DECAY; a.z += a.vz; } else { a.z = a.fz; a.vz = 0; }
      }
    }

    // Turning: R is the picture's rotation, turned about the screen's own axes (so a drag to the right brings the
    // front of the ball to the right) and kept orthonormal.
    const TM = new Array(9);
    const TILT_X = 0.34, TILT_Y = -0.62;
    function orthonormal(M) {
      let l = Math.hypot(M[0], M[1], M[2]) || 1;
      M[0] /= l; M[1] /= l; M[2] /= l;
      const d = M[0] * M[3] + M[1] * M[4] + M[2] * M[5];
      M[3] -= d * M[0]; M[4] -= d * M[1]; M[5] -= d * M[2];
      l = Math.hypot(M[3], M[4], M[5]) || 1;
      M[3] /= l; M[4] /= l; M[5] /= l;
      M[6] = M[1] * M[5] - M[2] * M[4]; M[7] = M[2] * M[3] - M[0] * M[5]; M[8] = M[0] * M[4] - M[1] * M[3];
    }
    function turnMat(M, ay, ax) {              // M = Rx(ax)·Ry(ay)·M
      const cy = Math.cos(ay), sy = Math.sin(ay), cx = Math.cos(ax), sx = Math.sin(ax);
      const a0 = cy, a2 = sy, b0 = sx * sy, b1 = cx, b2 = -sx * cy, c0 = -cx * sy, c1 = sx, c2 = cx * cy;
      for (let j = 0; j < 3; j++) {
        TM[j] = a0 * M[j] + a2 * M[6 + j];
        TM[3 + j] = b0 * M[j] + b1 * M[3 + j] + b2 * M[6 + j];
        TM[6 + j] = c0 * M[j] + c1 * M[3 + j] + c2 * M[6 + j];
      }
      for (let i = 0; i < 9; i++) M[i] = TM[i];
      orthonormal(M);
    }
    function tiltMatrix() { const o = [1, 0, 0, 0, 1, 0, 0, 0, 1]; turnMat(o, TILT_Y, TILT_X); return o; }
    const camDist = () => Math.max(500, bound * 3.4);

    // the middle of the cloud and how far it reaches
    function measure3() {
      const n = nodes.length;
      if (!n) return { x: 0, y: 0, z: 0, r: 200 };
      let sx = 0, sy = 0, sz = 0;
      for (let i = 0; i < n; i++) { const a = nodes[i]; sx += a.x; sy += a.y; sz += a.z; }
      const x = sx / n, y = sy / n, z = sz / n;
      let r2 = 0;
      for (let i = 0; i < n; i++) {
        const a = nodes[i];
        const d = (a.x - x) * (a.x - x) + (a.y - y) * (a.y - y) + (a.z - z) * (a.z - z);
        if (d > r2) r2 = d;
      }
      return { x, y, z, r: Math.max(120, Math.sqrt(r2)) };
    }

    const in3d = () => opts.display.d3 || mix3 > 0.002 || flatten;

    function seedDepth() {
      const spread = opts.forces.distance * 0.9;
      for (const a of nodes) { if (!a.z) a.z = (Math.random() - 0.5) * 2 * spread; a.vz = 0; a.fz = null; }
    }
    // switch on or off: the picture does not jump, it tilts into space or flattens out
    function sync3d() {
      if (opts.display.d3) {
        if (mix3 >= 0.999 && !flatten && !Rgoal && pivoted) return;
        seedDepth();
        if (!pivoted) {                         // the middle of the brain becomes the pivot, the pan makes up for it
          const c = measure3();
          pivot.x = c.x; pivot.y = c.y; pivot.z = c.z; bound = c.r;
          panX += c.x * scale; panY += c.y * scale;
          pivoted = true;
        }
        flatten = false;
        Rgoal = tiltMatrix();
        spinX = spinY = 0;
        reheat(0.6);
        camGoal = true;
      } else if (in3d()) {
        Rgoal = [1, 0, 0, 0, 1, 0, 0, 0, 1];
        flatten = true;
        spinX = spinY = 0;
        rot = null;
        reheat(0.3);
        camGoal = true;
      }
    }

    // once a frame: the picture eases into or out of space, and the depth runs out of the dots when it leaves
    function step3(dt) {
      const k = 1 - Math.pow(0.92, dt * 60);
      const goal = opts.display.d3 ? 1 : 0;
      mix3 += (goal - mix3) * k;
      if (Math.abs(goal - mix3) < 0.002) mix3 = goal;
      if (flatten) {
        const z = Math.pow(0.88, dt * 60);
        let left = 0;
        for (let i = 0; i < nodes.length; i++) {
          const a = nodes[i];
          a.vz = 0;
          if (a.fz != null) a.fz = null;
          a.z *= z;
          if (Math.abs(a.z) < 0.4) a.z = 0; else left++;
        }
        if (!left) flatten = false;
      }
      if (!opts.display.d3 && mix3 === 0 && !flatten && !Rgoal && pivoted) {
        // flat again: the pivot goes back into the pan and the flat picture takes over
        panX -= pivot.x * scale; panY -= pivot.y * scale;
        pivot.x = pivot.y = pivot.z = 0;
        pivoted = false;
        R = [1, 0, 0, 0, 1, 0, 0, 0, 1];
        spinX = spinY = 0;
      }
    }

    let order = [], depthArr = new Float32Array(512), fontPx = 0, cvW = 0, cvH = 0, lastCtx = null;
    const byDepth = (a, b) => depthArr[b] - depthArr[a];
    const linkBuckets = new Map(), dotBuckets = new Map();

    // The picture in space. Every dot is projected, then the lines and dots are drawn from the far to the near,
    // the far ones smaller and dimmer. Nothing is allocated per dot per frame.
    function draw3d(c, env, dt, ease) {
      const D = view.DPR, n = nodes.length, m = links.length, W = view.W, H = view.H;
      const e3 = 1 - Math.pow(0.92, dt * 60);

      // the middle and the reach of the cloud follow the dots
      const mid = measure3();
      const settling = Math.abs(mid.x - pivot.x) + Math.abs(mid.y - pivot.y) + Math.abs(mid.z - pivot.z) + Math.abs(mid.r - bound) > 0.05;
      pivot.x += (mid.x - pivot.x) * e3; pivot.y += (mid.y - pivot.y) * e3; pivot.z += (mid.z - pivot.z) * e3;
      bound += (mid.r - bound) * e3;

      // turning: a drag turns it directly, the tilt eases, and after a let-go it keeps turning and slows down
      let turning = false;
      if (rot) turning = true;
      else if (Rgoal) {
        let diff = 0;
        for (let i = 0; i < 9; i++) { const d = Rgoal[i] - R[i]; R[i] += d * e3; if (Math.abs(d) > diff) diff = Math.abs(d); }
        orthonormal(R);
        turning = true;
        if (diff < 0.0015) { R = Rgoal; Rgoal = null; }
      } else if (spinX !== 0 || spinY !== 0) {
        if (Math.abs(spinX) + Math.abs(spinY) < 0.03) { spinX = 0; spinY = 0; }
        else {
          turnMat(R, spinY * dt, spinX * dt);
          const f = Math.pow(0.965, dt * 60);
          spinX *= f; spinY *= f;
          turning = true;
        }
      }
      const changing = turning || settling || flatten || alpha > ALPHA_MIN || (mix3 > 0 && mix3 < 1) || dragNode !== null || timelapse !== null;
      animating = changing || camGoal !== null || panning !== null || Math.abs(scale / targetScale - 1) >= 0.01;

      // project
      const persp = mix3, camD = camDist(), ox = view.CX + panX, oy = view.CY + panY;
      const r00 = R[0], r01 = R[1], r02 = R[2], r10 = R[3], r11 = R[4], r12 = R[5], r20 = R[6], r21 = R[7], r22 = R[8];
      for (let i = 0; i < n; i++) {
        const a = nodes[i];
        const vx = a.x - pivot.x, vy = a.y - pivot.y, vz = a.z - pivot.z;
        const cz = r20 * vx + r21 * vy + r22 * vz;
        const f = camD / Math.max(camD * 0.2, camD + cz * persp);
        a.sx = ox + (r00 * vx + r01 * vy + r02 * vz) * f * scale;
        a.sy = oy + (r10 * vx + r11 * vy + r12 * vz) * f * scale;
        a.sz = cz; a.sf = f;
      }

      // what is lit and what is dimmed
      const hl = dragNode || hover;
      if (hl) {
        nearSet.clear();
        nearSet.add(hl);
        for (let i = 0; i < m; i++) { const l = links[i]; if (l.s === hl) nearSet.add(l.t); else if (l.t === hl) nearSet.add(l.s); }
      }
      for (let i = 0; i < n; i++) { const a = nodes[i]; a.fade += (((!hl || nearSet.has(a)) ? 1 : DIM) - a.fade) * ease; }
      for (let i = 0; i < m; i++) { const l = links[i]; const inc = hl && (l.s === hl || l.t === hl); l.a += (((!hl || inc) ? 1 : DIM) - l.a) * ease; }

      // far to near; only sorted again when something moved
      const total = n + m;
      if (changing || sortedGen !== gen || order.length !== total) {
        if (depthArr.length < total) depthArr = new Float32Array(Math.ceil(total * 1.5));
        for (let i = 0; i < n; i++) depthArr[i] = nodes[i].sz;
        for (let j = 0; j < m; j++) depthArr[n + j] = (links[j].s.sz + links[j].t.sz) / 2 + 0.5;
        order.length = total;
        for (let i = 0; i < total; i++) order[i] = i;
        order.sort(byDepth);
        sortedGen = gen;
      }

      const sc = Math.sqrt(scale);
      const now = performance.now();
      const B = Math.max(60, bound);
      const cue = (z) => 1 - 0.5 * persp * Math.max(0, Math.min(1, (z + B) / (2 * B)));
      const lineK = opts.display.linkSize;
      c.setTransform(D, 0, 0, D, 0, 0);
      c.lineCap = 'butt';
      for (let k = 0; k < total; k++) {
        const id = order[k];
        if (id >= n) {
          const l = links[id - n], s = l.s, t = l.t;
          if ((s.sx < -80 && t.sx < -80) || (s.sx > W + 80 && t.sx > W + 80) || (s.sy < -80 && t.sy < -80) || (s.sy > H + 80 && t.sy > H + 80)) continue;
          const dx = t.sx - s.sx, dy = t.sy - s.sy, d = Math.sqrt(dx * dx + dy * dy);
          const rs = sizeOf(s) * sc * s.sf * grow(s, now), rt = sizeOf(t) * sc * t.sf * grow(t, now);
          if (d <= rs + rt + 0.5) continue;
          const incident = hl && (s === hl || t === hl);
          c.strokeStyle = rgbaQ(incident ? C.accent : C.line, l.a * Math.min(s.fade, t.fade) * cue((s.sz + t.sz) / 2));
          c.lineWidth = lineK * (0.55 + 0.45 * (s.sf + t.sf) / 2);
          c.beginPath();
          c.moveTo(s.sx + dx * rs / d, s.sy + dy * rs / d);
          c.lineTo(t.sx - dx * rt / d, t.sy - dy * rt / d);
          c.stroke();
          if (opts.display.arrows && d > 12) {
            const k2 = 2 * Math.sqrt(lineK) * t.sf, ang = Math.atan2(dy, dx), tip = rt + 1;
            const ax = t.sx - dx * tip / d, ay = t.sy - dy * tip / d, ca = Math.cos(ang), sa = Math.sin(ang);
            c.fillStyle = rgbaQ(C.text, 0.5 * l.a * cue(t.sz));
            c.beginPath();
            c.moveTo(ax, ay);
            c.lineTo(ax + (-4 * ca + 2 * sa) * k2, ay + (-4 * sa - 2 * ca) * k2);
            c.lineTo(ax + (-3 * ca) * k2, ay + (-3 * sa) * k2);
            c.lineTo(ax + (-4 * ca - 2 * sa) * k2, ay + (-4 * sa + 2 * ca) * k2);
            c.closePath();
            c.fill();
          }
        } else {
          const a = nodes[id];
          const r = sizeOf(a) * sc * a.sf * grow(a, now);
          a.r = r;
          if (r <= 0.01 || a.sx < -r || a.sx > W + r || a.sy < -r || a.sy > H + r) continue;
          let col, al = a.fade * cue(a.sz);
          if (a === hl) col = C.accent;
          else if (a.path === focusPath && a.type === 'note') col = C.accent;
          else if (a.type === 'unresolved') { col = C.faint; al *= 0.5; }
          else col = a.tint || C.node;
          c.fillStyle = rgbaQ(col, al);
          c.beginPath(); c.arc(a.sx, a.sy, r, 0, Math.PI * 2); c.fill();
          if (r > 4 && persp > 0.05) {          // a small highlight: a ball, not a disc
            c.fillStyle = rgbaQ(C.text, 0.13 * al * persp);
            c.beginPath(); c.arc(a.sx - r * 0.28, a.sy - r * 0.3, r * 0.42, 0, Math.PI * 2); c.fill();
          }
        }
      }

      // the ring of the hovered dot
      if (hl && hl.r > 0) {
        c.strokeStyle = rgbaQ(C.accent, 1);
        c.lineWidth = 1;
        c.beginPath(); c.arc(hl.sx, hl.sy, hl.r + 1.5, 0, Math.PI * 2); c.stroke();
      }

      // labels, from the near ones, and not more than a few dozen
      const fade = opts.display.textFade;
      c.textAlign = 'center';
      c.textBaseline = 'top';
      let drawn = 0;
      for (let i = 0; i < n; i++) { const a = nodes[i]; a.moveText += (((a === hl) ? 15 : 0) - a.moveText) * ease; }
      for (let k = total - 1; k >= 0 && drawn < 120; k--) {
        const id = order[k];
        if (id >= n) continue;
        const a = nodes[id];
        const isHl = a === hl;
        let v = a.fade * clamp(Math.log2(scale * a.sf) + 1 - fade, 0, 1) * cue(a.sz);
        if (isHl) v = 1;
        if (v < 0.03 || !(a.r > 0.01)) continue;
        if (a.sx < -200 || a.sx > W + 200 || a.sy < -40 || a.sy > H + 60) continue;
        const size = sizeOf(a);
        let px = Math.round((14 + size / 4) * sc * a.sf * 2) / 2;
        if (isHl && px < 13) px = 13;                // the label of the dot under the pointer stays readable when zoomed out
        if (px !== fontPx) { c.font = '400 ' + px + 'px ' + FONT; fontPx = px; }
        c.fillStyle = rgbaQ(C.text, v * (a.type === 'unresolved' ? 0.6 : 1));
        const title = a.title.length > 38 ? a.title.slice(0, 37) + '…' : a.title;
        c.fillText(title, a.sx, a.sy + (size + 5) * sc * a.sf + a.moveText);
        drawn++;
      }
      c.setTransform(1, 0, 0, 1, 0, 0);
    }

    // a dot being dragged stays where the pointer holds it, at its own depth
    const camOf = (a) => {
      const vx = a.x - pivot.x, vy = a.y - pivot.y, vz = a.z - pivot.z;
      return [R[0] * vx + R[1] * vy + R[2] * vz, R[3] * vx + R[4] * vy + R[5] * vz, R[6] * vx + R[7] * vy + R[8] * vz];
    };
    function camAt(px, py, cz) {
      const cd = camDist(), f = cd / Math.max(cd * 0.2, cd + cz * mix3);
      return [(px - view.CX - panX) / (scale * f), (py - view.CY - panY) / (scale * f)];
    }
    function grabOffset(a, px, py) {
      const c = camOf(a), p = camAt(px, py, c[2]);
      return { ox: c[0] - p[0], oy: c[1] - p[1], cz: c[2] };
    }
    function moveGrabbed(a, g, px, py) {
      const p = camAt(px, py, g.cz), cx = p[0] + g.ox, cy = p[1] + g.oy, cz = g.cz;
      a.fx = R[0] * cx + R[3] * cy + R[6] * cz + pivot.x;
      a.fy = R[1] * cx + R[4] * cy + R[7] * cz + pivot.y;
      a.fz = R[2] * cx + R[5] * cy + R[8] * cz + pivot.z;
    }

    /* ---------- the camera ---------- */
    function fitGoal() {
      if (!nodes.length) return { scale: 1, panX: 0, panY: 0 };
      if (opts.display.d3) {                   // in space: the whole ball in view, its middle in the middle
        const m = measure3();
        const aw = Math.max(160, view.CX * 2 - 260), ah = Math.max(160, view.H - 170);
        return { scale: clamp(Math.min(aw, ah) / (2 * m.r * 1.3), 1 / 16, 1.1), panX: 0, panY: 0 };
      }
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const n of nodes) { minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x); minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y); }
      const bw = Math.max(80, maxX - minX), bh = Math.max(80, maxY - minY);
      const availW = Math.max(160, view.CX * 2 - 260), availH = Math.max(160, view.H - 170);
      const s = clamp(Math.min(availW / bw, availH / bh), 1 / 16, 1.1);
      return { scale: s, panX: -((minX + maxX) / 2) * s, panY: -((minY + maxY) / 2) * s };
    }
    function fitNow() {
      if (opts.display.d3) { const m = measure3(); pivot.x = m.x; pivot.y = m.y; pivot.z = m.z; bound = m.r; pivoted = true; }
      const g = fitGoal();
      scale = targetScale = g.scale; panX = g.panX; panY = g.panY; camGoal = null;
    }

    function stepZoom(k) {
      targetScale = clamp(targetScale, 1 / 128, 8);
      if ((scale > targetScale ? scale / targetScale : targetScale / scale) - 1 >= 0.01) {
        const wx = (zoomX - panX) / scale, wy = (zoomY - panY) / scale;
        scale = scale * (1 - k) + targetScale * k;
        panX = zoomX - wx * scale;
        panY = zoomY - wy * scale;
      }
    }

    /* ---------- drawing ---------- */
    const FONT = '"DM Sans", "Segoe UI", system-ui, sans-serif';
    function frame(ctx, env) {
      view.W = env.W; view.H = env.H; view.CX = env.CX; view.CY = env.CY; view.DPR = env.DPR;
      const dt = Math.min(0.05, env.dt || 0.016);
      const k60 = (a) => 1 - Math.pow(a, dt * 60);          // Obsidian eases per 60 Hz frame
      const ease = k60(0.9), zoomEase = k60(0.85);
      if (wantFit) { wantFit = false; fitNow(); }
      if (camGoal) {
        const g = fitGoal(), e = k60(0.9);
        // flattening out, the pan is measured from the pivot until the flat picture takes over
        const back = in3d() && !opts.display.d3;
        const gx = g.panX + (back ? pivot.x * g.scale : 0), gy = g.panY + (back ? pivot.y * g.scale : 0);
        scale += (g.scale - scale) * e; targetScale = scale; panX += (gx - panX) * e; panY += (gy - panY) * e;
        if (Math.abs(g.scale / scale - 1) < 0.004 && Math.abs(gx - panX) < 0.5 && Math.abs(gy - panY) < 0.5) camGoal = null;
      }

      if (timelapse) {
        timelapse.t += dt * 1000;
        if (timelapse.t >= timelapse.every) {
          timelapse.t = 0;
          timelapse.count++;
          if (timelapse.count > timelapse.total) timelapse = null;
          rebuild();
          reheat(0.3);
          camGoal = true;
        }
      }
      acc += dt;
      let steps = 0;
      while (acc >= 1 / 60 && steps < 3) { if (alpha > ALPHA_MIN) tick(); acc -= 1 / 60; steps++; }
      if (acc > 0.1) acc = 0;
      stepZoom(zoomEase);
      step3(dt);

      animating = alpha > ALPHA_MIN || camGoal !== null || timelapse !== null || dragNode !== null || panning !== null || mix3 > 0 || Math.abs(scale / targetScale - 1) >= 0.01;
      const c = ctx;
      const cw = env.cv.width, ch = env.cv.height;
      if (cw !== cvW || ch !== cvH || c !== lastCtx || (fontPx && c.font === '10px sans-serif')) {
        cvW = cw; cvH = ch; lastCtx = c; fontPx = 0;
      }
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, cw, ch);
      if (!nodes.length) { animating = false; return; }
      if (in3d()) { draw3d(c, env, dt, ease); return; }
      const D = view.DPR;
      c.setTransform(D * scale, 0, 0, D * scale, D * (view.CX + panX), D * (view.CY + panY));
      const nodeScale = Math.sqrt(1 / scale);
      const margin = 80 / scale;
      const x0 = (-view.CX - panX) / scale - margin, x1 = (view.W - view.CX - panX) / scale + margin;
      const y0 = (-view.CY - panY) / scale - margin, y1 = (view.H - view.CY - panY) / scale + margin;
      const hl = dragNode || hover;
      if (hl) {
        nearSet.clear();
        nearSet.add(hl);
        for (let i = 0; i < links.length; i++) { const l = links[i]; if (l.s === hl) nearSet.add(l.t); else if (l.t === hl) nearSet.add(l.s); }
      }
      const now = performance.now();
      const lineW = opts.display.linkSize / scale;
      const arrowA = clamp((scale - 0.3) * 2, 0, 1);
      const showArrows = opts.display.arrows && arrowA > 0.01 && lineW > 0;
      const PI2 = Math.PI * 2;

      // update node fades/radii once and bucket visible dots
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        n.fade += (((!hl || nearSet.has(n)) ? 1 : DIM) - n.fade) * ease;
        const r = sizeOf(n) * nodeScale * grow(n, now);
        n.r = r;
        if (n === hl || n.x < x0 - r || n.x > x1 + r || n.y < y0 - r || n.y > y1 + r || r <= 0.01) continue;
        let col, a = n.fade;
        if (n.path === focusPath && n.type === 'note') col = C.accent;
        else if (n.type === 'unresolved') { col = C.faint; a *= 0.5; }
        else col = n.tint || C.node;
        const style = rgbaQ(col, a);
        let b = dotBuckets.get(style);
        if (!b) { b = { d: [], len: 0 }; dotBuckets.set(style, b); }
        const idx = b.len; b.d[idx] = n.x; b.d[idx + 1] = n.y; b.d[idx + 2] = r; b.len = idx + 3;
      }

      // lines (batched by strokeStyle; incident accent links drawn on top)
      c.lineCap = 'butt';
      c.lineWidth = lineW;
      let hasIncident = false;
      for (let i = 0; i < links.length; i++) {
        const l = links[i], s = l.s, t = l.t;
        const incident = hl && (s === hl || t === hl);
        l.a += (((!hl || incident) ? 1 : DIM) - l.a) * ease;
        if ((s.x < x0 && t.x < x0) || (s.x > x1 && t.x > x1) || (s.y < y0 && t.y < y0) || (s.y > y1 && t.y > y1)) continue;
        const dx = t.x - s.x, dy = t.y - s.y, d = Math.sqrt(dx * dx + dy * dy);
        const rs = s.r, rt = t.r;
        if (d <= rs + rt + 0.5) continue;
        const sx = s.x + dx * rs / d, sy = s.y + dy * rs / d;
        const tx = t.x - dx * rt / d, ty = t.y - dy * rt / d;
        if (incident) {
          hasIncident = true;
        } else {
          const style = rgbaQ(C.line, l.a * (s.fade < t.fade ? s.fade : t.fade));
          let b = linkBuckets.get(style);
          if (!b) { b = { d: [], len: 0 }; linkBuckets.set(style, b); }
          const idx = b.len; b.d[idx] = sx; b.d[idx + 1] = sy; b.d[idx + 2] = tx; b.d[idx + 3] = ty; b.len = idx + 4;
        }
        if (showArrows && d > lineW) {
          const k = 2 * Math.sqrt(opts.display.linkSize) / scale, invD = 1 / d, tip = rt + 1;
          const ca = dx * invD, sa = dy * invD;
          const ax = t.x - dx * tip * invD, ay = t.y - dy * tip * invD;
          c.fillStyle = rgbaQ(C.text, 0.5 * arrowA * l.a);
          c.beginPath();
          c.moveTo(ax, ay);
          c.lineTo(ax + (-4 * ca + 2 * sa) * k, ay + (-4 * sa - 2 * ca) * k);
          c.lineTo(ax + (-3 * ca) * k, ay + (-3 * sa) * k);
          c.lineTo(ax + (-4 * ca - 2 * sa) * k, ay + (-4 * sa + 2 * ca) * k);
          c.closePath();
          c.fill();
        }
      }
      for (const [style, b] of linkBuckets) {
        if (!b.len) continue;
        c.strokeStyle = style;
        c.beginPath();
        const d = b.d, len = b.len;
        for (let i = 0; i < len; i += 4) { c.moveTo(d[i], d[i + 1]); c.lineTo(d[i + 2], d[i + 3]); }
        c.stroke();
        b.len = 0;
      }
      if (hasIncident) {
        for (let i = 0; i < links.length; i++) {
          const l = links[i], s = l.s, t = l.t;
          if (s !== hl && t !== hl) continue;
          if ((s.x < x0 && t.x < x0) || (s.x > x1 && t.x > x1) || (s.y < y0 && t.y < y0) || (s.y > y1 && t.y > y1)) continue;
          const dx = t.x - s.x, dy = t.y - s.y, d = Math.sqrt(dx * dx + dy * dy);
          const rs = s.r, rt = t.r;
          if (d <= rs + rt + 0.5) continue;
          c.strokeStyle = rgbaQ(C.accent, l.a * (s.fade < t.fade ? s.fade : t.fade));
          c.beginPath();
          c.moveTo(s.x + dx * rs / d, s.y + dy * rs / d);
          c.lineTo(t.x - dx * rt / d, t.y - dy * rt / d);
          c.stroke();
        }
      }

      // dots
      for (const [style, b] of dotBuckets) {
        if (!b.len) continue;
        c.fillStyle = style;
        c.beginPath();
        const d = b.d, len = b.len;
        for (let i = 0; i < len; i += 3) {
          const x = d[i], y = d[i + 1], r = d[i + 2];
          c.moveTo(x + r, y);
          c.arc(x, y, r, 0, PI2);
        }
        c.fill();
        b.len = 0;
      }

      // the hovered dot and its ring
      if (hl && hl.r > 0.01) {
        if (hl.x >= x0 - hl.r && hl.x <= x1 + hl.r && hl.y >= y0 - hl.r && hl.y <= y1 + hl.r) {
          c.fillStyle = rgbaQ(C.accent, hl.fade);
          c.beginPath(); c.arc(hl.x, hl.y, hl.r, 0, PI2); c.fill();
        }
        const ring = Math.max(1, 1 / scale / nodeScale);
        c.strokeStyle = rgbaQ(C.accent, 1);
        c.lineWidth = ring * nodeScale;
        c.beginPath(); c.arc(hl.x, hl.y, (sizeOf(hl) + ring / 2) * nodeScale * grow(hl, now), 0, PI2); c.stroke();
      }

      // labels
      const textAlpha = clamp(Math.log2(scale) + 1 - opts.display.textFade, 0, 1);
      c.textAlign = 'center';
      c.textBaseline = 'top';
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const isHl = n === hl;
        let v = n.fade * textAlpha;
        if (isHl) v = 1;
        n.moveText += ((isHl ? 15 : 0) - n.moveText) * ease;
        if (v < 0.01 || n.r <= 0.01) continue;
        if (n.x < x0 - 300 || n.x > x1 + 300 || n.y < y0 - 40 || n.y > y1 + 200) continue;
        const size = sizeOf(n);
        const fs = (14 + size / 4) * nodeScale * (isHl && scale < 1 ? 1 / nodeScale / scale : 1);
        const px = Math.round(fs * 4) / 4;
        if (px !== fontPx) { c.font = '400 ' + px + 'px ' + FONT; fontPx = px; }
        c.fillStyle = rgbaQ(C.text, v * (n.type === 'unresolved' ? 0.6 : 1));
        const title = n.title.length > 38 ? n.title.slice(0, 37) + '…' : n.title;
        c.fillText(title, n.x, n.y + (size + 5) * nodeScale + n.moveText / scale);
      }
      c.setTransform(1, 0, 0, 1, 0, 0);
    }

    // a new dot grows in over about half a second
    function grow(n, now) {
      const t = (now - n.born) / 520;
      if (t >= 1) return 1;
      if (t <= 0) return 0;
      const u = 1 - t;
      return 1 - u * u * u;
    }

    /* ---------- the pointer ---------- */
    const active = () => state.open;
    const local = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const toWorld = (px, py) => ({ x: (px - view.CX - panX) / scale, y: (py - view.CY - panY) / scale });
    function pick(px, py) {
      const p = toWorld(px, py), nodeScale = Math.sqrt(1 / scale);
      let best = null, bd = Infinity;
      for (const n of nodes) {
        const reach = sizeOf(n) * nodeScale + 3 / scale;
        const d = Math.hypot(n.x - p.x, n.y - p.y);
        if (d <= reach && d < bd) { bd = d; best = n; }
      }
      return best;
    }

    // 3D: the dot under the pointer, the nearest of the ones that reach it
    function pick3(px, py) {
      const sc = Math.sqrt(scale);
      let best = null, bz = Infinity;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (!(n.sf > 0) || !Number.isFinite(n.sx)) continue;
        const reach = sizeOf(n) * sc * n.sf + 3;
        const d = Math.hypot(n.sx - px, n.sy - py);
        if (d <= reach && n.sz < bz) { bz = n.sz; best = n; }
      }
      return best;
    }
    const pickAt = (px, py) => (in3d() ? pick3(px, py) : pick(px, py));
    const TURN = 0.0062;                          // radians of turn for a pixel of drag
    let grab = null;

    cv.addEventListener('pointerdown', (e) => {
      if (!active()) return;
      e.stopImmediatePropagation();
      const [px, py] = local(e);
      // 3D: the right button turns the brain. The left button does what it always did: it drags a dot
      // or moves the picture.
      if (e.button === 2) {
        if (!opts.display.d3 || dragNode || panning) return;
        cv.setPointerCapture(e.pointerId);
        camGoal = null; Rgoal = null; spinX = 0; spinY = 0;
        rot = { x: px, y: py, t: performance.now(), vx: 0, vy: 0 };
        cv.style.cursor = 'grabbing';
        return;
      }
      if (e.button !== 0 || rot) return;
      cv.setPointerCapture(e.pointerId);
      camGoal = null;
      const d3 = in3d();
      const n = pickAt(px, py);
      if (n) {
        dragNode = n; dragMoved = false;
        n.fx = n.x; n.fy = n.y;
        if (d3) { n.fz = n.z; grab = grabOffset(n, px, py); }
        else { const p = toWorld(px, py); dragNode.grabX = p.x - n.x; dragNode.grabY = p.y - n.y; }
        alphaTarget = 0.3; reheat(0.3);
        dragStart = [px, py];
      } else {
        panning = { x: px, y: py, panX, panY, moved: false };
      }
      cv.style.cursor = 'grabbing';
    }, true);
    // no menu on a right-click while it turns the brain
    cv.addEventListener('contextmenu', (e) => { if (active() && opts.display.d3) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
    let dragStart = [0, 0];
    cv.addEventListener('pointermove', (e) => {
      if (!active()) return;
      e.stopImmediatePropagation();
      const [px, py] = local(e);
      if (dragNode) {
        if (Math.hypot(px - dragStart[0], py - dragStart[1]) > 3) dragMoved = true;
        if (in3d() && grab) moveGrabbed(dragNode, grab, px, py);
        else { const p = toWorld(px, py); dragNode.fx = p.x - dragNode.grabX; dragNode.fy = p.y - dragNode.grabY; }
        return;
      }
      if (rot) {
        const now = performance.now(), dt = Math.max(0.004, (now - rot.t) / 1000);
        const dx = px - rot.x, dy = py - rot.y;
        const ay = -dx * TURN, ax = dy * TURN;
        turnMat(R, ay, ax);
        // the speed it keeps after the let-go, smoothed over a few moves
        rot.vy += (ay / dt - rot.vy) * 0.5;
        rot.vx += (ax / dt - rot.vx) * 0.5;
        rot.x = px; rot.y = py; rot.t = now;
        return;
      }
      if (panning) {
        if (Math.hypot(px - panning.x, py - panning.y) > 3) panning.moved = true;
        panX = panning.panX + (px - panning.x);
        panY = panning.panY + (py - panning.y);
        return;
      }
      hover = pickAt(px, py);
      cv.style.cursor = hover ? 'pointer' : 'default';
    }, true);
    function release(e) {
      if (!active()) return;
      e.stopImmediatePropagation();
      if (dragNode) {
        const n = dragNode;
        n.fx = null; n.fy = null; n.fz = null;
        dragNode = null; grab = null;
        alphaTarget = 0;
        if (!dragMoved) clickNode(n);
      }
      if (rot) {
        // let go while it was turning: it goes on turning and slows down
        if (performance.now() - rot.t < 90) { spinY = clamp(rot.vy, -9, 9); spinX = clamp(rot.vx, -9, 9); }
        rot = null;
      }
      panning = null;
      const [px, py] = local(e);
      hover = pickAt(px, py);
      cv.style.cursor = hover ? 'pointer' : 'default';
    }
    cv.addEventListener('pointerup', release, true);
    cv.addEventListener('pointercancel', release, true);
    cv.addEventListener('pointerleave', (e) => {
      if (!active()) return;
      e.stopImmediatePropagation();
      if (!dragNode && !panning && !rot) hover = null;
    }, true);
    cv.addEventListener('wheel', (e) => {
      if (!active()) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 40; else if (e.deltaMode === 2) dy *= 800;
      const next = targetScale * Math.pow(1.5, -dy / 120);
      const [px, py] = local(e);
      if (in3d() || next < scale) { zoomX = 0; zoomY = 0; } else { zoomX = px - view.CX; zoomY = py - view.CY; }
      targetScale = next;
      camGoal = null;
    }, { capture: true, passive: false });
    cv.addEventListener('dblclick', (e) => {
      if (!active()) return;
      e.stopImmediatePropagation();
      if (!pickAt(...local(e))) { wantFit = true; if (opts.display.d3) { Rgoal = tiltMatrix(); spinX = 0; spinY = 0; } }
    }, true);

    async function clickNode(n) {
      if (n.type === 'unresolved') {
        let r = null;
        try { r = await bridge.create({ brain: state.brain, title: n.title }); } catch (e) { r = null; }
        if (r && r.ok) {
          await loadBrain();
          openNote(r.path, { edit: true, fresh: true });
        }
        return;
      }
      openNote(n.path);
    }

    /* ---------- the settings panel ---------- */
    let ui = null;
    const GEAR = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>';
    const RESET = '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8a5 5 0 1 1-1.6-3.7"/><path d="M11.6 1.8v2.8H8.8"/></svg>';
    const CLOSE = '<svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
    const CHEV = '<svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 2.5L8 6l-3.5 3.5"/></svg>';

    function buildUI() {
      gv.innerHTML = '';
      const top = el('div', 'gv-top');
      const gear = el('button', 'gv-gear');
      gear.type = 'button';
      gear.setAttribute('aria-label', 'Graph settings');
      gear.setAttribute('aria-expanded', 'false');
      gear.title = 'Graph settings';
      gear.innerHTML = GEAR;
      const title = el('div', 'gv-title');
      const name = el('span', 'gv-name'), statEl = el('span', 'gv-stat');
      title.append(name, statEl);
      top.append(gear, title);

      const panel = el('div', 'gv-panel');
      panel.hidden = true;
      panel.id = 'gvPanel';
      gear.setAttribute('aria-controls', 'gvPanel');
      const bar = el('div', 'gv-bar');
      const reset = el('button', 'gv-icon');
      reset.type = 'button'; reset.title = 'Restore default settings'; reset.setAttribute('aria-label', 'Restore default settings'); reset.innerHTML = RESET;
      const close = el('button', 'gv-icon');
      close.type = 'button'; close.title = 'Close'; close.setAttribute('aria-label', 'Close'); close.innerHTML = CLOSE;
      bar.append(reset, close);
      panel.appendChild(bar);

      const controls = [];                       // functions that put the stored options back on screen
      const section = (id, label, fill) => {
        const sec = el('section', 'gv-sec');
        sec.toggleAttribute('data-open', Boolean(opts.open[id]));
        const head = el('button', 'gv-head');
        head.type = 'button';
        head.setAttribute('aria-expanded', String(Boolean(opts.open[id])));
        head.innerHTML = '<span class="gv-chev">' + CHEV + '</span>';
        head.appendChild(el('span', '', label));
        head.addEventListener('click', () => {
          const o = !sec.hasAttribute('data-open');
          sec.toggleAttribute('data-open', o);
          head.setAttribute('aria-expanded', String(o));
          opts.open[id] = o;
          saveOpts();
        });
        const bodyEl = el('div', 'gv-body');
        const inner = el('div', 'gv-inner');
        bodyEl.appendChild(inner);
        sec.append(head, bodyEl);
        fill(inner);
        panel.appendChild(sec);
      };
      const toggle = (host, label, get, set) => {
        const row = el('div', 'gv-row');
        row.appendChild(el('span', 'gv-label', label));
        const sw = el('button', 'gv-sw');
        sw.type = 'button'; sw.setAttribute('role', 'switch'); sw.setAttribute('aria-label', label);
        sw.innerHTML = '<i></i>';
        sw.addEventListener('click', () => { const v = !get(); set(v); sw.setAttribute('aria-checked', String(v)); saveOpts(); });
        row.appendChild(sw);
        host.appendChild(row);
        controls.push(() => sw.setAttribute('aria-checked', String(Boolean(get()))));
      };
      const slider = (host, label, min, max, step, get, set) => {
        const row = el('div', 'gv-row gv-slider');
        row.appendChild(el('span', 'gv-label', label));
        const input = el('input');
        input.type = 'range'; input.min = String(min); input.max = String(max); input.step = String(step);
        input.setAttribute('aria-label', label);
        const paint = () => input.style.setProperty('--fill', ((Number(input.value) - min) / (max - min) * 100).toFixed(1) + '%');
        input.addEventListener('input', () => { set(Number(input.value)); paint(); saveOpts(); });
        row.appendChild(input);
        host.appendChild(row);
        controls.push(() => { input.value = String(get()); paint(); });
      };

      const refilter = () => { timelapse = null; rebuild(); reheat(0.3); stat(); paintEmpty(); };

      section('filters', 'Filters', (host) => {
        const search = el('input', 'gv-search');
        search.type = 'text'; search.placeholder = 'Search files…'; search.setAttribute('aria-label', 'Search files');
        search.autocomplete = 'off'; search.spellcheck = false;
        let st = 0;
        search.addEventListener('input', () => { opts.filters.search = search.value; saveOpts(); clearTimeout(st); st = setTimeout(refilter, 120); });
        host.appendChild(search);
        controls.push(() => { if (document.activeElement !== search) search.value = opts.filters.search; });
        toggle(host, 'Orphans', () => opts.filters.orphans, (v) => { opts.filters.orphans = v; refilter(); });
        toggle(host, 'Existing files only', () => opts.filters.existingOnly, (v) => { opts.filters.existingOnly = v; refilter(); });
        toggle(host, 'Local graph', () => opts.filters.local, (v) => { opts.filters.local = v; refilter(); });
        slider(host, 'Depth', 1, 5, 1, () => opts.filters.depth, (v) => { opts.filters.depth = v; if (opts.filters.local) refilter(); });
      });

      section('groups', 'Groups', (host) => {
        const list = el('div', 'gv-groups');
        host.appendChild(list);
        const paintGroups = () => {
          list.textContent = '';
          opts.groups.forEach((g, i) => {
            const row = el('div', 'gv-group');
            const dot = el('button', 'gv-dot');
            dot.type = 'button'; dot.title = 'Colour'; dot.setAttribute('aria-label', 'Colour');
            dot.dataset.color = g.color;
            dot.addEventListener('click', () => { g.color = COLORS[(COLORS.indexOf(g.color) + 1) % COLORS.length]; dot.dataset.color = g.color; commitGroups(); refilter(); });
            const q = el('input', 'gv-gq');
            q.type = 'text'; q.value = g.query; q.placeholder = 'path:Decisions/'; q.setAttribute('aria-label', 'Group search');
            q.autocomplete = 'off'; q.spellcheck = false;
            let gt = 0;
            q.addEventListener('input', () => { g.query = q.value; commitGroups(); clearTimeout(gt); gt = setTimeout(refilter, 150); });
            const x = el('button', 'gv-icon gv-gx');
            x.type = 'button'; x.title = 'Remove group'; x.setAttribute('aria-label', 'Remove group'); x.innerHTML = CLOSE;
            x.addEventListener('click', () => { opts.groups.splice(i, 1); commitGroups(); paintGroups(); refilter(); });
            row.append(dot, q, x);
            list.appendChild(row);
          });
        };
        const add = el('button', 'gv-btn', 'New group');
        add.type = 'button';
        add.addEventListener('click', () => {
          if (opts.groups.length >= 16) return;
          opts.groups.push({ query: '', color: freeColor() });
          paintGroups();
          const inputs = list.querySelectorAll('.gv-gq');
          if (inputs.length) inputs[inputs.length - 1].focus();
        });
        host.appendChild(add);
        controls.push(paintGroups);
      });

      section('display', 'Display', (host) => {
        toggle(host, '3D', () => opts.display.d3, (v) => { opts.display.d3 = v; sync3d(); });
        toggle(host, 'Arrows', () => opts.display.arrows, (v) => { opts.display.arrows = v; });
        slider(host, 'Text fade threshold', -3, 3, 0.1, () => opts.display.textFade, (v) => { opts.display.textFade = v; });
        slider(host, 'Node size', 0.1, 5, 0.05, () => opts.display.nodeSize, (v) => { opts.display.nodeSize = v; });
        slider(host, 'Link thickness', 0.1, 5, 0.05, () => opts.display.linkSize, (v) => { opts.display.linkSize = v; });
        const anim = el('button', 'gv-btn', 'Animate');
        anim.type = 'button';
        anim.addEventListener('click', () => animate());
        host.appendChild(anim);
      });

      section('forces', 'Forces', (host) => {
        slider(host, 'Center force', 0, 1, 0.001, () => opts.forces.center, (v) => { opts.forces.center = v; reheat(0.3); });
        slider(host, 'Repel force', 0, 20, 0.05, () => opts.forces.repel, (v) => { opts.forces.repel = v; reheat(0.3); });
        slider(host, 'Link force', 0, 1, 0.001, () => opts.forces.link, (v) => { opts.forces.link = v; reheat(0.3); });
        slider(host, 'Link distance', 30, 500, 1, () => opts.forces.distance, (v) => { opts.forces.distance = v; reheat(0.3); });
      });

      const empty = el('div', 'gv-empty');
      empty.hidden = true;
      gv.append(top, panel, empty);

      const showPanel = (open) => {
        panel.hidden = !open;
        gear.setAttribute('aria-expanded', String(open));
        gear.toggleAttribute('data-on', open);
        if (open) controls.forEach((f) => f());
      };
      gear.addEventListener('click', () => showPanel(panel.hidden));
      close.addEventListener('click', () => { showPanel(false); gear.focus(); });
      reset.addEventListener('click', () => {
        const keep = opts.open;
        const groups = opts.groups;
        opts = DEFAULTS();
        opts.open = keep;
        opts.groups = groups;
        saveOpts();
        controls.forEach((f) => f());
        sync3d();
        refilter();
      });
      panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); showPanel(false); gear.focus(); } });
      ui = { name, stat: statEl, empty, panel, gear, controls };
      stat();
    }

    function animate() {
      const order = new Map(raw.nodes.filter((n) => n.type === 'note').sort((a, b) => a.ctime - b.ctime).map((n, i) => [n.path, i]));
      if (!order.size) return;
      byId = new Map(); nodes = []; links = [];
      timelapse = { order, count: 0, total: order.size, t: 0, every: clamp(4800 / order.size, 30, 420) };
      alpha = 1;
      rebuild();
      camGoal = true;
    }

    function paintEmpty() {
      if (!ui) return;
      const e = ui.empty;
      e.textContent = '';
      let want = '';
      if (state.open) {
        const a = activeProject();
        if (!state.projects.length) want = 'folder';
        else if (a && a.exists && !(a.brains || []).length) want = 'brain';
        else if (a && !a.exists) want = 'missing';
        else if (!nodes.length && raw.nodes.length) want = 'filtered';
      }
      e.hidden = !want || want === 'missing';
      if (!want) return;
      if (want === 'filtered') { e.appendChild(el('span', 'gv-none', 'Nothing in this view')); return; }
      const b = el('button', 'gv-make', want === 'folder' ? 'New Folder' : 'New brain');
      b.type = 'button';
      b.addEventListener('click', async () => {
        if (want === 'folder') { newProjectBtn.click(); return; }
        const a = activeProject();
        if (!a) return;
        const r = await shell.brains.create(a.id, '').catch(() => null);
        if (r && !r.ok) toast(r.error);
        await loadProjects(true);
        loadBrain();
      });
      e.appendChild(b);
    }

    buildUI();

    // Nothing moves by itself: the sim is cold, no camera glide, turn, drag or zoom is on its way. The window then
    // paints the picture a few times a second (and at full rate again as soon as the pointer touches it).
    const calm = () => !animating;
    return {
      frame, calm, setData, paintEmpty,
      fit: () => { wantFit = true; },
      hidden: () => { hover = null; dragNode = null; panning = null; rot = null; grab = null; if (ui) { ui.panel.hidden = true; ui.gear.setAttribute('aria-expanded', 'false'); ui.gear.removeAttribute('data-on'); } },
      focus: (path) => { const changed = path !== focusPath; focusPath = path || ''; if (changed && opts.filters.local) { rebuild(); reheat(0.3); } },
    };
  })();

  /* ================================================================
     Glue: opening a note, and the stage handing its canvas to the graph
     ================================================================ */

  // A note opens in a real window of its own, made by the main process; it keeps the project and the brain it
  // was opened from, whatever this window shows afterwards.
  async function openNote(path, opts) {
    if (!shell || !shell.notes || !path || !state.active || !state.brain) return;
    const r = await shell.notes.open({ projectId: state.active, brain: state.brain, path, edit: Boolean(opts && opts.edit), fresh: Boolean(opts && opts.fresh) }).catch(() => null);
    if (!r || !r.ok) toast((r && r.error) || 'That note could not be opened.');
  }

  // The graph tints the note whose window has the focus.
  if (shell && shell.notes) {
    let noteFocus = '';
    shell.notes.onChange((list) => {
      const here = (list || []).filter((n) => n.project === state.active && n.brain === state.brain);
      const focused = here.find((n) => n.focused);
      if (focused) noteFocus = focused.path;
      else if (!here.some((n) => n.path === noteFocus)) noteFocus = '';
      Graph.focus(noteFocus);
    });
  }

  window.BrainGraph = { active: () => state.open, frame: (ctx, env) => Graph.frame(ctx, env), calm: () => Graph.calm() };
  window.BrainPane = { refresh: loadBrain, refreshSoon, openNote };

  loadProjects();
})();
