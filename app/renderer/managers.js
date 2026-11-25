(() => {
  'use strict';

  const shell = window.zenith || null, api = shell?.managers || null, W = window.ZWASM;
  const appEl = document.querySelector('.app'), navBtn = document.getElementById('btnManager'), pane = document.getElementById('managersPane');
  if (!appEl || !navBtn || !pane) return;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const uid = (p) => p + '-' + Math.random().toString(36).slice(2, 8);
  const DEFAULT_HINT = 'Drag nodes or spaces · Drag port to port to connect · Right-click to create · Wheel to zoom';
  const SH = W.call('ui.mgr.shell', {}); pane.innerHTML = SH.html;
  const $ = (id) => document.getElementById(id);
  const el = {
    search: $('mgrSearch'), btnSec: $('mgrBtnSec'), btnNew: $('mgrBtnNew'), close: $('mgrClose'),
    secBar: $('mgrSecBar'), secForm: $('mgrSecForm'), secInput: $('mgrSecInput'), secCancel: $('mgrSecCancel'),
    newBar: $('mgrNewBar'), newForm: $('mgrNewForm'), newTitle: $('mgrNewTitle'), newSection: $('mgrNewSection'),
    newUse: $('mgrNewUse'), newPrompt: $('mgrNewPrompt'), newCancel: $('mgrNewCancel'),
    listScroll: $('mgrListScroll'), back: $('mgrBack'), editTitle: $('mgrEditTitle'), saveState: $('mgrSaveState'),
    createBtn: $('mgrCreateBtn'), togglePal: $('mgrTogglePal'), fit: $('mgrFit'), deleteBtn: $('mgrDeleteBtn'),
    studioClose: $('mgrStudioClose'), studioBody: pane.querySelector('.mgr-studio-body'),
    canvasWrap: $('mgrCanvasWrap'), world: $('mgrWorld'), spacesLayer: $('mgrSpaces'), wiresSvg: $('mgrWires'),
    nodesLayer: $('mgrNodes'), hint: $('mgrHint'), palette: $('mgrPalette'), palSearch: $('mgrPalSearch'),
    palList: $('mgrPalList'), ctxMenu: $('mgrCtxMenu'), ctxList: $('mgrCtxList'), ctxNewFile: $('mgrCtxNewFile'),
    ctxFileName: $('mgrCtxFileName'), ctxFileBody: $('mgrCtxFileBody'), ctxFileBack: $('mgrCtxFileBack'),
  };

  let isOpen = false, state = { sections: [], managers: [], skills: [] }, activeId = '', activeGraph = null, activeBuiltIn = false;
  let query = '', paletteOpen = false, palQuery = '', secFormOpen = false, mgrFormOpen = false, dragCardId = '';
  let saveTimer = 0, savingNow = false, interactingNow = false, wireDrag = null, ctxState = null, pendingPlace = null, lastPtrX = 0, lastPtrY = 0;

  function startDrag(onMove, onUp) {
    interactingNow = true;
    const wrapUp = (e) => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', wrapUp); interactingNow = false; onUp?.(e); };
    window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', wrapUp);
  }
  const hasFiles = (dt) => dt && [...(dt.types || [])].includes('Files');
  const fileNodeSpec = (info, fp, fbName, forceDir) => ({ type: forceDir || info?.isDir ? 'folder' : 'file', path: info?.ok ? info.path : fp, name: info?.ok ? info.name : (fbName || 'File'), isDir: forceDir ? true : Boolean(info?.isDir), preview: info?.ok ? info.preview : '', note: '' });

  async function refresh() {
    if (!api) return;
    try { const nx = await api.list(); if (nx && Array.isArray(nx.sections)) state = nx; } catch (e) {}
    renderList(); renderPalette();
    if (activeId) {
      const got = await api.get(activeId).catch(() => null);
      if (got?.graph && !savingNow && !interactingNow) {
        activeGraph = got.graph; activeBuiltIn = Boolean(state.managers.find((m) => m.id === activeId && m.builtIn)); renderStudio();
      }
    }
  }
  function show(v) {
    const next = Boolean(v); if (next === isOpen) return; isOpen = next;
    if (next && appEl.hasAttribute('data-browser')) shell?.browser?.hide().catch(() => {});
    appEl.toggleAttribute('data-managers', next); appEl.toggleAttribute('data-managers-studio', Boolean(next && activeId));
    navBtn.setAttribute('aria-pressed', String(next)); pane.setAttribute('aria-hidden', String(!next)); pane.inert = !next;
    if (next) { refresh(); api?.setActive?.(activeId || ''); }
    else { closeCreateMenu(); cancelStickyPlacement(); flushSave(); api?.setActive?.(''); }
    document.dispatchEvent(new CustomEvent('zenith-wake'));
  }
  async function openManager(id) {
    if (!api) return; const cleanId = String(id || '').trim().toLowerCase(); closeCreateMenu(); cancelStickyPlacement();
    if (!cleanId) { activeId = ''; activeGraph = null; pane.removeAttribute('data-studio'); appEl.removeAttribute('data-managers-studio'); api.setActive?.(''); return show(true); }
    const same = activeId === cleanId && pane.hasAttribute('data-studio'), got = await api.get(cleanId).catch(() => null);
    if (!got?.graph) return;
    activeId = cleanId; activeGraph = got.graph; activeBuiltIn = Boolean(state.managers.find((m) => m.id === cleanId)?.builtIn);
    if (!isOpen) show(true); api.setActive?.(cleanId);
    pane.setAttribute('data-studio', '1'); appEl.setAttribute('data-managers-studio', '1');
    renderStudio(); if (!same) requestAnimationFrame(fitView);
  }
  function closeStudio() {
    closeCreateMenu(); cancelStickyPlacement(); flushSave(); activeId = ''; activeGraph = null;
    pane.removeAttribute('data-studio'); appEl.removeAttribute('data-managers-studio'); api?.setActive?.(''); refresh();
  }

  navBtn.addEventListener('click', () => show(!isOpen)); el.close.addEventListener('click', () => show(false));
  el.studioClose.addEventListener('click', () => show(false)); el.back.addEventListener('click', closeStudio);

  function renderList() {
    const res = W.call('ui.mgr.list_html', { sections: state.sections || [], managers: state.managers || [], query });
    el.newSection.innerHTML = res.options_html; if (res.default_section) el.newSection.value = res.default_section; el.listScroll.innerHTML = res.list_html;
    const secMap = new Map((state.sections || []).map((s) => [s.id, s]));
    el.listScroll.querySelectorAll('.mgr-sec').forEach((secEl) => {
      const sec = secMap.get(secEl.dataset.secId); if (!sec) return;
      const head = secEl.querySelector('.mgr-sec-head');
      head.addEventListener('click', (e) => { if (!e.target.closest('button, input')) { const now = !secEl.hasAttribute('data-open'); secEl.toggleAttribute('data-open', now); api?.section({ action: 'toggle', section_id: sec.id, id: sec.id, collapsed: !now }).catch(() => {}); } });
      const rename = () => {
        const sp = head.querySelector('.mgr-sec-title'); if (!sp) return;
        const inp = Object.assign(document.createElement('input'), { type: 'text', className: 'mgr-sec-title-in', value: sec.title });
        sp.replaceWith(inp); inp.focus(); inp.select(); let done = false;
        const commit = async (ok) => { if (done) return; done = true; const nt = ok ? inp.value.trim() : sec.title; if (ok && nt && nt !== sec.title && api) await api.section({ action: 'rename', id: sec.id, section_id: sec.id, title: nt }).catch(() => {}); refresh(); };
        inp.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); commit(true); } if (ev.key === 'Escape') { ev.preventDefault(); commit(false); } });
        inp.addEventListener('blur', () => commit(true));
      };
      head.querySelector('.mgr-sec-ren').addEventListener('click', (e) => { e.stopPropagation(); rename(); });
      head.querySelector('.mgr-sec-title').addEventListener('dblclick', (e) => { e.stopPropagation(); rename(); });
      head.querySelector('.mgr-sec-del')?.addEventListener('click', async (e) => { e.stopPropagation(); await api?.section({ action: 'delete', id: sec.id, section_id: sec.id }).catch(() => {}); refresh(); });
      secEl.addEventListener('dragover', (e) => { if (dragCardId) { e.preventDefault(); secEl.setAttribute('data-drop', '1'); } });
      secEl.addEventListener('dragleave', () => secEl.removeAttribute('data-drop'));
      secEl.addEventListener('drop', async (e) => { if (!dragCardId) return; e.preventDefault(); secEl.removeAttribute('data-drop'); const mid = dragCardId; dragCardId = ''; await api?.section({ action: 'move_manager', sectionId: sec.id, section_id: sec.id, managerId: mid, manager_id: mid }).catch(() => {}); refresh(); });
    });
    el.listScroll.querySelectorAll('.mgr-card').forEach((card) => {
      const mid = card.dataset.id, secId = card.closest('.mgr-sec')?.dataset.secId || '';
      card.addEventListener('click', (e) => { if (!e.defaultPrevented) openManager(mid); });
      card.addEventListener('dragstart', (e) => { dragCardId = mid; card.setAttribute('data-dragging', '1'); try { e.dataTransfer.setData('text/plain', mid); e.dataTransfer.effectAllowed = 'move'; } catch (err) {} });
      card.addEventListener('dragend', () => { dragCardId = ''; card.removeAttribute('data-dragging'); pane.querySelectorAll('[data-drop],[data-drop-before],[data-drop-file]').forEach((x) => { x.removeAttribute('data-drop'); x.removeAttribute('data-drop-before'); x.removeAttribute('data-drop-file'); }); });
      card.addEventListener('dragover', (e) => { if (hasFiles(e.dataTransfer)) { e.preventDefault(); e.stopPropagation(); card.setAttribute('data-drop-file', '1'); } else if (dragCardId && dragCardId !== mid) { e.preventDefault(); e.stopPropagation(); card.setAttribute('data-drop-before', '1'); } });
      card.addEventListener('dragleave', () => { card.removeAttribute('data-drop-before'); card.removeAttribute('data-drop-file'); });
      card.addEventListener('drop', async (e) => {
        card.removeAttribute('data-drop-before'); card.removeAttribute('data-drop-file');
        const files = e.dataTransfer?.files ? [...e.dataTransfer.files] : [];
        if (files.length && api && shell?.fs) { e.preventDefault(); e.stopPropagation(); for (const f of files) { const p = shell.fs.pathFor(f); if (p) await api.node({ managerId: mid, action: 'add_node', node: { type: 'file', path: p }, toPort: 'context' }).catch(() => {}); } return refresh(); }
        if (dragCardId && dragCardId !== mid && api) { e.preventDefault(); e.stopPropagation(); const moved = dragCardId; dragCardId = ''; await api.section({ action: 'move_manager', sectionId: secId, section_id: secId, managerId: moved, manager_id: moved, beforeId: mid }).catch(() => {}); refresh(); }
      });
    });
  }

  el.search.addEventListener('input', () => { query = el.search.value; renderList(); });
  el.btnSec.addEventListener('click', () => { secFormOpen = !secFormOpen; if (secFormOpen) mgrFormOpen = false; el.secBar.toggleAttribute('data-open', secFormOpen); el.newBar.removeAttribute('data-open'); if (secFormOpen) requestAnimationFrame(() => el.secInput.focus()); });
  el.secCancel.addEventListener('click', () => { secFormOpen = false; el.secBar.removeAttribute('data-open'); });
  el.secForm.addEventListener('submit', async (e) => { e.preventDefault(); const t = el.secInput.value.trim(); if (!t || !api) return; await api.section({ action: 'create', title: t }).catch(() => {}); el.secInput.value = ''; secFormOpen = false; el.secBar.removeAttribute('data-open'); refresh(); });
  el.btnNew.addEventListener('click', () => { mgrFormOpen = !mgrFormOpen; if (mgrFormOpen) secFormOpen = false; el.newBar.toggleAttribute('data-open', mgrFormOpen); el.secBar.removeAttribute('data-open'); if (mgrFormOpen) requestAnimationFrame(() => el.newTitle.focus()); });
  el.newCancel.addEventListener('click', () => { mgrFormOpen = false; el.newBar.removeAttribute('data-open'); });
  el.newForm.addEventListener('submit', async (e) => {
    e.preventDefault(); const title = el.newTitle.value.trim(); if (!title || !api) return;
    const cr = await api.create({ title, use: el.newUse.value.trim() || `Use when task involves ${title}.`, prompt: el.newPrompt.value.trim() || `You are ${title}. Inspect relevant files first, verify your work, and report clearly.`, sectionId: el.newSection.value }).catch(() => null);
    el.newTitle.value = el.newUse.value = el.newPrompt.value = ''; mgrFormOpen = false; el.newBar.removeAttribute('data-open');
    if (cr?.id) { await refresh(); openManager(cr.id); }
  });

  function scheduleSave(imm) {
    if (!activeId || !activeGraph || !api) return; clearTimeout(saveTimer); el.saveState.textContent = 'Saving…';
    const commit = async () => { if (!activeId || !activeGraph) return; savingNow = true; try { await api.saveGraph(activeId, activeGraph); el.saveState.textContent = 'Saved'; } catch (e) { el.saveState.textContent = 'Save error'; } finally { savingNow = false; } };
    if (imm) commit(); else saveTimer = setTimeout(commit, 260);
  }
  const flushSave = () => { if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; if (activeId && activeGraph && api) api.saveGraph(activeId, activeGraph).catch(() => {}); } };
  function applyWorldTransform(cssOverride) {
    if (!activeGraph) return; const css = cssOverride || W.call('ui.mgr.world_css', { pan: activeGraph.pan || (activeGraph.pan = { x: 0, y: 0, k: 1 }) });
    el.world.style.transform = css.transform; el.canvasWrap.style.backgroundSize = css.bgSize; el.canvasWrap.style.backgroundPosition = css.bgPos;
  }
  const screenToWorld = (cx, cy) => { const r = el.canvasWrap.getBoundingClientRect(), p = activeGraph?.pan || { x: 0, y: 0, k: 1 }; return { x: (cx - r.left - p.x) / p.k, y: (cy - r.top - p.y) / p.k }; };
  function fitView() {
    if (!activeGraph?.nodes?.length) return;
    const wr = el.canvasWrap.getBoundingClientRect(), cr = document.querySelector('.chat')?.getBoundingClientRect();
    const covered = cr && cr.left > wr.left && cr.left < wr.right ? Math.max(0, wr.right - cr.left) : 0;
    const pan = W.call('ui.mgr.fit', { nodes: activeGraph.nodes, spaces: activeGraph.spaces || [], width: Math.max(220, wr.width - covered), height: wr.height });
    if (pan) { activeGraph.pan = pan; applyWorldTransform(); renderWires(); }
  }
  function renderWires() {
    if (!activeGraph) return;
    const p = activeGraph.pan || { x: 0, y: 0, k: 1 }, wr = el.canvasWrap.getBoundingClientRect(), ports = {};
    el.nodesLayer.querySelectorAll('.mgr-port').forEach((d) => { const dr = d.getBoundingClientRect(); ports[`${d.dataset.node}|${d.dataset.dir}|${d.dataset.port}`] = { x: (dr.left + dr.width / 2 - wr.left - p.x) / p.k, y: (dr.top + dr.height / 2 - wr.top - p.y) / p.k }; });
    const res = W.call('ui.mgr.wires', { edges: activeGraph.edges || [], nodes: activeGraph.nodes || [], ports, wire_drag: wireDrag }), conn = new Set(res.connected || []);
    el.nodesLayer.querySelectorAll('.mgr-port').forEach((d) => d.toggleAttribute('data-connected', conn.has(`${d.dataset.node}|${d.dataset.dir}|${d.dataset.port}`)));
    el.wiresSvg.innerHTML = res.svgHtml || '';
    el.wiresSvg.querySelectorAll('.mgr-wire-group').forEach((g) => {
      const rm = (e) => { e.stopPropagation(); activeGraph.edges = activeGraph.edges.filter((x) => x.id !== g.dataset.wid); renderWires(); scheduleSave(true); };
      g.querySelector('.mgr-wire-hit').addEventListener('click', rm); g.querySelector('.mgr-wire-del').addEventListener('click', rm);
    });
  }
  const autoSizeNodeText = (card) => card.querySelectorAll('.mgr-textarea').forEach((ta) => { ta.style.flexGrow = '0'; ta.style.height = '1px'; ta.style.height = Math.max(44, ta.scrollHeight) + 'px'; ta.style.flexGrow = ''; });

  function bindPortDot(dot) {
    const { node: nodeId, dir, port } = dot.dataset;
    dot.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return; e.preventDefault(); e.stopPropagation();
      const wp = screenToWorld(e.clientX, e.clientY); wireDrag = { nodeId, dir, port, worldX: wp.x, worldY: wp.y }; renderWires();
      const findTarget = (cx, cy) => {
        const direct = document.elementFromPoint(cx, cy)?.closest?.('.mgr-port');
        if (direct && wireDrag && direct.dataset.node !== wireDrag.nodeId && direct.dataset.dir !== wireDrag.dir) return direct;
        let best = null, bestD = 18;
        if (wireDrag) for (const c of el.nodesLayer.querySelectorAll('.mgr-port')) {
          if (c.dataset.node === wireDrag.nodeId || c.dataset.dir === wireDrag.dir) continue;
          const r = c.getBoundingClientRect(), d = Math.hypot(cx - (r.left + r.width / 2), cy - (r.top + r.height / 2));
          if (d <= bestD) { bestD = d; best = c; }
        }
        return best;
      };
      startDrag(
        (me) => { if (!wireDrag) return; const m = screenToWorld(me.clientX, me.clientY); Object.assign(wireDrag, { worldX: m.x, worldY: m.y }); el.nodesLayer.querySelectorAll('.mgr-port[data-hot]').forEach((p) => p.removeAttribute('data-hot')); findTarget(me.clientX, me.clientY)?.setAttribute('data-hot', '1'); renderWires(); },
        (ue) => {
          el.nodesLayer.querySelectorAll('.mgr-port[data-hot]').forEach((p) => p.removeAttribute('data-hot'));
          const tgt = findTarget(ue.clientX, ue.clientY);
          const edge = tgt ? W.call('ui.mgr.connect_edge', { drag: wireDrag, tgt: tgt.dataset, edges: activeGraph.edges || [] }) : null;
          if (edge) { activeGraph.edges.push({ id: uid('e'), ...edge }); scheduleSave(true); }
          wireDrag = null; renderStudio();
        },
      );
    });
  }

  function renderStudio() {
    if (!activeGraph) return;
    const out = W.call('ui.mgr.studio_html', { graph: activeGraph, active_id: activeId, active_built_in: activeBuiltIn });
    el.editTitle.value = out.title; el.deleteBtn.textContent = out.delete_label; el.saveState.textContent = 'Saved';
    applyWorldTransform(); el.spacesLayer.innerHTML = out.spaces_html; el.nodesLayer.innerHTML = out.nodes_html;
    const spMap = new Map((activeGraph.spaces || []).map((s) => [s.id, s])), nodeMap = new Map((activeGraph.nodes || []).map((n) => [n.id, n]));

    el.spacesLayer.querySelectorAll('.mgr-space').forEach((box) => {
      const sp = spMap.get(box.dataset.id); if (!sp) return;
      const ti = box.querySelector('.mgr-space-title');
      ti.addEventListener('pointerdown', (e) => e.stopPropagation());
      ti.addEventListener('input', () => { sp.title = ti.value; scheduleSave(false); });
      box.querySelector('.mgr-node-x').addEventListener('click', (e) => { e.stopPropagation(); activeGraph.spaces = activeGraph.spaces.filter((x) => x.id !== sp.id); renderStudio(); scheduleSave(true); });
      box.querySelector('.mgr-space-head').addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.target.closest('input, button')) return; e.preventDefault(); e.stopPropagation();
        const start = screenToWorld(e.clientX, e.clientY), ox = sp.x, oy = sp.y, kidIds = new Set(W.call('ui.mgr.space_kids', { nodes: activeGraph.nodes, sp }));
        const kids = activeGraph.nodes.filter((n) => kidIds.has(n.id)).map((n) => ({ n, ox: n.x, oy: n.y, el: el.nodesLayer.querySelector(`.mgr-node[data-id="${CSS.escape(n.id)}"]`) }));
        startDrag((me) => { const c = screenToWorld(me.clientX, me.clientY), dx = Math.round(c.x - start.x), dy = Math.round(c.y - start.y); sp.x = ox + dx; sp.y = oy + dy; box.style.left = sp.x + 'px'; box.style.top = sp.y + 'px'; kids.forEach((k) => { k.n.x = k.ox + dx; k.n.y = k.oy + dy; if (k.el) { k.el.style.left = k.n.x + 'px'; k.el.style.top = k.n.y + 'px'; } }); renderWires(); }, () => scheduleSave(false));
      });
      box.querySelector('.mgr-space-resize').addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return; e.preventDefault(); e.stopPropagation();
        const start = screenToWorld(e.clientX, e.clientY), ow = sp.w, oh = sp.h;
        startDrag((me) => { const c = screenToWorld(me.clientX, me.clientY); sp.w = Math.max(180, Math.round(ow + c.x - start.x)); sp.h = Math.max(120, Math.round(oh + c.y - start.y)); box.style.width = sp.w + 'px'; box.style.height = sp.h + 'px'; }, () => scheduleSave(false));
      });
    });

    el.nodesLayer.querySelectorAll('.mgr-node').forEach((card) => {
      const node = nodeMap.get(card.dataset.id); if (!node) return;
      const head = card.querySelector('.mgr-node-head'), body = card.querySelector('.mgr-node-body');
      head.querySelector('.mgr-node-toggle')?.addEventListener('click', (e) => { e.stopPropagation(); node._open = !node._open; renderStudio(); });
      head.querySelector('.mgr-node-x')?.addEventListener('click', (e) => { e.stopPropagation(); activeGraph.nodes = activeGraph.nodes.filter((x) => x.id !== node.id); activeGraph.edges = activeGraph.edges.filter((x) => x.from !== node.id && x.to !== node.id); renderStudio(); scheduleSave(true); });
      card.addEventListener('dragover', (e) => { if (hasFiles(e.dataTransfer)) { e.preventDefault(); e.stopPropagation(); card.setAttribute('data-drop-file', '1'); } });
      card.addEventListener('dragleave', (e) => { if (!card.contains(e.relatedTarget)) card.removeAttribute('data-drop-file'); });
      card.addEventListener('drop', async (e) => {
        card.removeAttribute('data-drop-file'); const files = e.dataTransfer?.files ? [...e.dataTransfer.files] : [];
        if (!files.length || !api || !shell?.fs) return; e.preventDefault(); e.stopPropagation(); let dy = 0;
        for (const f of files) {
          const fp = shell.fs.pathFor(f); if (!fp) continue;
          const info = await api.inspectPath(fp).catch(() => null), sp = fileNodeSpec(info, fp, f.name, false);
          if (node.type === 'file' || node.type === 'folder') { Object.assign(node, sp); break; }
          const nid = uid('n-ctx'); activeGraph.nodes.push({ id: nid, x: Math.round(node.x - 260), y: Math.round(node.y + dy), ...sp });
          activeGraph.edges.push({ id: uid('e'), from: nid, fromPort: 'out', to: node.id, toPort: 'context' }); dy += 120;
        }
        renderStudio(); scheduleSave(true);
      });
      card.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.target.closest('input, textarea, select, button, label, .mgr-port, .mgr-node-preview, .mgr-node-path, .mgr-node-resize')) return;
        e.preventDefault(); e.stopPropagation(); const start = screenToWorld(e.clientX, e.clientY), ox = node.x, oy = node.y;
        startDrag((me) => { const c = screenToWorld(me.clientX, me.clientY); node.x = Math.round(ox + c.x - start.x); node.y = Math.round(oy + c.y - start.y); card.style.left = node.x + 'px'; card.style.top = node.y + 'px'; renderWires(); }, () => scheduleSave(false));
      });
      card.querySelectorAll('.mgr-port').forEach(bindPortDot);
      body.addEventListener('pointerdown', (e) => { if (e.target.closest('input, textarea, select, button, label, .mgr-node-preview, .mgr-node-path')) e.stopPropagation(); });
      body.addEventListener('wheel', (e) => { if (e.target.closest('textarea, .mgr-node-preview')) e.stopPropagation(); }, { passive: true });
      if (node.type === 'manager') {
        body.querySelector('.mgr-n-title').addEventListener('input', (ev) => { node.title = ev.target.value; el.editTitle.value = node.title; head.querySelector('.mgr-node-htitle').textContent = node.title || activeId; scheduleSave(false); });
        body.querySelector('.mgr-n-use').addEventListener('input', (ev) => { node.use = ev.target.value; autoSizeNodeText(card); renderWires(); scheduleSave(false); });
      } else if (node.type === 'prompt') {
        body.querySelector('.mgr-p-text').addEventListener('input', (ev) => { node.text = ev.target.value; autoSizeNodeText(card); renderWires(); scheduleSave(false); });
      } else if (node.type === 'skill' || node.type === 'subskill') {
        body.querySelector('.mgr-s-title').addEventListener('input', (ev) => { node.title = ev.target.value; node.dirty = true; head.querySelector('.mgr-node-htitle').textContent = node.title || (node.type === 'subskill' ? 'Sub Skill' : 'Skill'); scheduleSave(false); });
        body.querySelector('.mgr-s-use').addEventListener('input', (ev) => { node.use = ev.target.value; node.dirty = true; autoSizeNodeText(card); renderWires(); scheduleSave(false); });
        body.querySelector('.mgr-s-open').addEventListener('click', async (e) => { e.stopPropagation(); if (!api || !activeId) return; clearTimeout(saveTimer); saveTimer = 0; await api.saveGraph(activeId, activeGraph).catch(() => {}); api.openSkill?.({ managerId: activeId, nodeId: node.id }).catch(() => {}); });
      } else {
        body.querySelector('.mgr-f-note')?.addEventListener('input', (ev) => { node.note = ev.target.value; scheduleSave(false); });
        body.querySelector('button').addEventListener('click', async () => { const picked = await api?.pickPath(node.type === 'folder' || node.isDir ? 'folder' : 'file').catch(() => []); if (picked?.[0]) { Object.assign(node, { path: picked[0].path, name: picked[0].name, isDir: picked[0].isDir, preview: picked[0].preview }); renderStudio(); scheduleSave(true); } });
      }
      card.querySelector('.mgr-node-resize').addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); card.setAttribute('data-resizing', '1');
        const start = screenToWorld(e.clientX, e.clientY), ow = node.w || card.offsetWidth || 236, oh = node.h || card.offsetHeight || 140;
        startDrag(
          (me) => { const c = screenToWorld(me.clientX, me.clientY); node.w = clamp(Math.round(ow + c.x - start.x), 190, 760); node.h = clamp(Math.round(oh + c.y - start.y), 90, 960); card.style.width = node.w + 'px'; card.style.minHeight = node.h + 'px'; autoSizeNodeText(card); renderWires(); },
          () => { card.removeAttribute('data-resizing'); renderWires(); scheduleSave(false); },
        );
      });
      autoSizeNodeText(card);
    });
    requestAnimationFrame(() => { el.nodesLayer.querySelectorAll('.mgr-node').forEach(autoSizeNodeText); renderWires(); });
  }

  function addNodeAtCenter(spec, autoPort) {
    if (!activeGraph) return;
    const pt = W.call('ui.mgr.center_coords', { nodes: activeGraph.nodes || [], type: spec.type });
    const node = { ...spec, id: uid('n'), x: spec.x ?? pt.x, y: spec.y ?? pt.y }, hub = activeGraph.nodes.find((n) => n.type === 'manager');
    activeGraph.nodes.push(node); if (hub && autoPort) activeGraph.edges.push({ id: uid('e'), from: node.id, fromPort: 'out', to: hub.id, toPort: autoPort });
    renderStudio(); fitView(); scheduleSave(true);
  }
  el.editTitle.addEventListener('input', () => {
    if (!activeGraph) return; const hub = activeGraph.nodes.find((n) => n.type === 'manager'); if (hub) hub.title = el.editTitle.value;
    const ht = el.nodesLayer.querySelector('.mgr-node[data-type="manager"] .mgr-node-htitle'), nt = el.nodesLayer.querySelector('.mgr-node[data-type="manager"] .mgr-n-title');
    if (ht) ht.textContent = el.editTitle.value || activeId; if (nt) nt.value = el.editTitle.value; scheduleSave(false);
  });

  function placeItemsAtWorld(items, wx, wy) {
    if (!activeGraph || !items?.length) return;
    const res = W.call('ui.mgr.place_items', { items, wx, wy }), hub = activeGraph.nodes.find((n) => n.type === 'manager');
    for (const sp of res.spaces) activeGraph.spaces.push({ id: uid('sp'), ...sp });
    for (const nd of res.nodes) { const node = { ...nd.spec, id: uid('n'), x: nd.x, y: nd.y }; activeGraph.nodes.push(node); if (hub && nd.autoPort) activeGraph.edges.push({ id: uid('e'), from: node.id, fromPort: 'out', to: hub.id, toPort: nd.autoPort }); }
    renderStudio(); scheduleSave(true);
  }
  function cancelStickyPlacement() {
    if (!pendingPlace) return; pendingPlace.ghostEl?.remove(); pendingPlace = null; interactingNow = false;
    el.canvasWrap.removeAttribute('data-placing'); if (el.hint) el.hint.textContent = DEFAULT_HINT;
  }
  function positionPlaceGhost(cx, cy) {
    if (!pendingPlace?.ghostEl) return;
    const r = el.canvasWrap.getBoundingClientRect(), p = activeGraph?.pan || { x: 0, y: 0, k: 1 };
    pendingPlace.ghostEl.style.transform = `translate3d(${(cx - r.left - ((pendingPlace.w || 258) / 2) * p.k).toFixed(1)}px, ${(cy - r.top - 22 * p.k).toFixed(1)}px, 0) scale(${p.k})`;
  }
  function startStickyPlacement(items, cx, cy) {
    if (!activeGraph || !items?.length) return; cancelStickyPlacement(); interactingNow = true;
    const spec = W.call('ui.mgr.ghost_html', { items }), ghost = document.createElement('div');
    ghost.className = spec.cls; ghost.style.width = spec.w + 'px'; if (spec.h) ghost.style.height = spec.h + 'px'; ghost.innerHTML = spec.html;
    el.canvasWrap.appendChild(ghost); el.canvasWrap.setAttribute('data-placing', '1');
    if (el.hint) el.hint.textContent = 'Move onto canvas and click to place · Esc or right-click to cancel';
    pendingPlace = { items, w: spec.w, ghostEl: ghost }; const r = el.canvasWrap.getBoundingClientRect();
    positionPlaceGhost(cx > 0 ? cx : (lastPtrX > 0 ? lastPtrX : r.left + r.width * 0.35), cy > 0 ? cy : (lastPtrY > 0 ? lastPtrY : r.top + r.height * 0.4));
  }
  function closeCreateMenu() {
    if (!el.ctxMenu || el.ctxMenu.hidden) return; el.ctxMenu.hidden = true; el.createBtn.setAttribute('aria-expanded', 'false');
    el.ctxList.hidden = false; el.ctxNewFile.hidden = true; el.ctxFileName.value = el.ctxFileBody.value = ''; ctxState = null;
  }
  function openCreateMenu({ mode, anchorEl, clientX, clientY }) {
    if (!activeGraph) return; cancelStickyPlacement(); el.ctxList.hidden = false; el.ctxNewFile.hidden = true; el.ctxFileName.value = el.ctxFileBody.value = '';
    const br = el.studioBody.getBoundingClientRect(), pos = W.call('ui.mgr.ctx_pos', { bl: br.left, bt: br.top, bw: br.width, bh: br.height, ar: anchorEl?.getBoundingClientRect() || null, cx: clientX, cy: clientY });
    el.ctxMenu.style.left = pos.left; el.ctxMenu.style.top = pos.top;
    const wp = typeof clientX === 'number' ? screenToWorld(clientX, clientY) : { x: 240, y: 180 };
    ctxState = { mode, worldX: wp.x, worldY: wp.y }; el.ctxMenu.hidden = false; el.createBtn.setAttribute('aria-expanded', String(Boolean(anchorEl)));
  }
  const commitItems = (items, cx, cy) => { const snap = ctxState; closeCreateMenu(); if (items?.length) { if (snap?.mode === 'at') placeItemsAtWorld(items, snap.worldX, snap.worldY); else startStickyPlacement(items, cx, cy); } };

  el.createBtn.addEventListener('click', (e) => { e.stopPropagation(); if (!el.ctxMenu.hidden && ctxState?.mode === 'sticky') closeCreateMenu(); else openCreateMenu({ mode: 'sticky', anchorEl: el.createBtn }); });
  el.ctxList.addEventListener('click', async (e) => {
    const btn = e.target.closest('.mgr-ctx-row'); if (!btn) return; const act = btn.dataset.act, snap = ctxState, preset = W.call('ui.mgr.ctx_items', { act });
    if (preset.length) return commitItems(preset, e.clientX, e.clientY);
    if (act === 'new-file') { el.ctxList.hidden = true; el.ctxNewFile.hidden = false; requestAnimationFrame(() => el.ctxFileName.focus()); }
    else if ((act === 'pick-file' || act === 'folder') && api) {
      closeCreateMenu(); const picked = await api.pickPath(act === 'folder' ? 'folder' : 'file').catch(() => []);
      if (picked?.length) { ctxState = snap; commitItems(picked.map((f) => ({ kind: 'node', spec: fileNodeSpec(f, f.path, f.name, act === 'folder'), autoPort: 'context' })), e.clientX, e.clientY); }
    }
  });
  el.ctxFileBack.addEventListener('click', () => { el.ctxNewFile.hidden = true; el.ctxList.hidden = false; });
  el.ctxNewFile.addEventListener('submit', async (e) => {
    e.preventDefault(); if (!api) return; const snap = ctxState, content = el.ctxFileBody.value;
    const res = await api.createFile({ managerId: activeId, name: el.ctxFileName.value.trim() || 'notes.md', content: content !== '' ? content : undefined }).catch(() => null);
    closeCreateMenu(); if (!res?.ok) return; ctxState = snap;
    commitItems([{ kind: 'node', spec: { type: 'file', path: res.path, name: res.name, isDir: false, preview: res.preview, note: '' }, autoPort: 'context' }]);
  });
  el.canvasWrap.addEventListener('contextmenu', (e) => { if (isOpen && activeGraph && pane.hasAttribute('data-studio') && !e.target.closest('input, textarea, select')) { e.preventDefault(); e.stopPropagation(); if (pendingPlace) cancelStickyPlacement(); else openCreateMenu({ mode: 'at', clientX: e.clientX, clientY: e.clientY }); } });
  window.addEventListener('pointermove', (e) => { lastPtrX = e.clientX; lastPtrY = e.clientY; if (pendingPlace) positionPlaceGhost(e.clientX, e.clientY); });
  el.canvasWrap.addEventListener('pointerdown', (e) => { if (!pendingPlace) return; if (e.button === 2) { e.preventDefault(); e.stopPropagation(); return cancelStickyPlacement(); } if (e.button === 0) { e.preventDefault(); e.stopPropagation(); const wp = screenToWorld(e.clientX, e.clientY), it = pendingPlace.items; cancelStickyPlacement(); placeItemsAtWorld(it, wp.x, wp.y); } }, true);
  window.addEventListener('pointerdown', (e) => {
    if (!el.ctxMenu.hidden && !e.target.closest('#mgrCtxMenu, #mgrCreateBtn')) closeCreateMenu();
    if (e.target.closest('.chat')) flushSave();
    if (pendingPlace && e.button === 0 && !e.target.closest('#mgrCanvasWrap, #mgrCtxMenu, #mgrCreateBtn')) cancelStickyPlacement();
  });
  window.addEventListener('blur', flushSave); el.fit.addEventListener('click', fitView);
  el.deleteBtn.addEventListener('click', async () => {
    if (!activeId || !api) return; await api.delete(activeId).catch(() => {});
    if (activeBuiltIn) { const g = await api.get(activeId).catch(() => null); if (g?.graph) { activeGraph = g.graph; renderStudio(); return refresh(); } }
    closeStudio();
  });

  function renderPalette() {
    el.palList.innerHTML = W.call('ui.mgr.palette_html', { skills: state.skills || [], query: palQuery }).html;
    const skMap = new Map((state.skills || []).map((s) => [s.id, s]));
    el.palList.querySelectorAll('.mgr-pal-item').forEach((item) => {
      const sk = skMap.get(item.dataset.skillId); if (!sk) return;
      item.addEventListener('click', (ev) => startStickyPlacement([{ kind: 'node', spec: { type: 'skill', skillId: sk.id, title: sk.title, use: sk.use, text: sk.body || '' }, autoPort: 'skills' }], ev.clientX, ev.clientY));
      item.addEventListener('dragstart', (e) => { try { e.dataTransfer.setData('application/x-zenith-skill', sk.id); } catch (err) {} });
    });
  }
  el.togglePal.addEventListener('click', () => { paletteOpen = !paletteOpen; el.palette.hidden = !paletteOpen; if (paletteOpen) { renderPalette(); requestAnimationFrame(() => el.palSearch.focus()); } });
  el.palSearch.addEventListener('input', () => { palQuery = el.palSearch.value; renderPalette(); });

  el.canvasWrap.addEventListener('pointerdown', (e) => {
    if ((e.target !== el.canvasWrap && e.target !== el.world && e.target !== el.spacesLayer && e.target !== el.nodesLayer && e.target !== el.wiresSvg && !e.target.classList?.contains('mgr-space')) || (e.button !== 0 && e.button !== 1)) return;
    e.preventDefault(); el.canvasWrap.focus({ preventScroll: true }); el.canvasWrap.setAttribute('data-panning', '1');
    const p = activeGraph.pan || (activeGraph.pan = { x: 0, y: 0, k: 1 }), sx = e.clientX - p.x, sy = e.clientY - p.y;
    startDrag((me) => { p.x = me.clientX - sx; p.y = me.clientY - sy; applyWorldTransform(); }, () => { el.canvasWrap.removeAttribute('data-panning'); scheduleSave(false); });
  });
  el.canvasWrap.addEventListener('wheel', (e) => {
    if (!activeGraph) return; e.preventDefault();
    const r = el.canvasWrap.getBoundingClientRect(), z = W.call('ui.mgr.wheel_zoom', { pan: activeGraph.pan || { x: 0, y: 0, k: 1 }, mx: e.clientX - r.left, my: e.clientY - r.top, deltaY: e.deltaY });
    activeGraph.pan = z.pan; applyWorldTransform(z); scheduleSave(false);
  }, { passive: false });
  el.canvasWrap.addEventListener('dragover', (e) => { if (activeGraph) { e.preventDefault(); e.stopPropagation(); el.canvasWrap.setAttribute('data-drop-file', '1'); } });
  el.canvasWrap.addEventListener('dragleave', (e) => { if (!el.canvasWrap.contains(e.relatedTarget)) el.canvasWrap.removeAttribute('data-drop-file'); });
  el.canvasWrap.addEventListener('drop', async (e) => {
    if (!activeGraph) return; e.preventDefault(); e.stopPropagation(); el.canvasWrap.removeAttribute('data-drop-file');
    const pt = screenToWorld(e.clientX, e.clientY), hub = activeGraph.nodes.find((n) => n.type === 'manager');
    let skillId = ''; try { skillId = e.dataTransfer.getData('application/x-zenith-skill'); } catch (err) {}
    if (skillId) {
      const sk = (state.skills || []).find((k) => k.id === skillId);
      if (sk) { const nid = uid('n-sk'); activeGraph.nodes.push({ id: nid, type: 'skill', x: Math.round(pt.x - 120), y: Math.round(pt.y - 40), skillId: sk.id, title: sk.title, use: sk.use, text: sk.body || '' }); if (hub) activeGraph.edges.push({ id: uid('e'), from: nid, fromPort: 'out', to: hub.id, toPort: 'skills' }); renderStudio(); scheduleSave(true); }
      return;
    }
    const files = e.dataTransfer?.files ? [...e.dataTransfer.files] : [];
    if (files.length && api && shell?.fs) {
      let dy = 0;
      for (const f of files) { const fp = shell.fs.pathFor(f); if (!fp) continue; const info = await api.inspectPath(fp).catch(() => null), nid = uid('n-ctx'); activeGraph.nodes.push({ id: nid, x: Math.round(pt.x - 120), y: Math.round(pt.y - 40 + dy), ...fileNodeSpec(info, fp, f.name, false) }); if (hub) activeGraph.edges.push({ id: uid('e'), from: nid, fromPort: 'out', to: hub.id, toPort: 'context' }); dy += 120; }
      renderStudio(); scheduleSave(true);
    }
  });
  document.addEventListener('paste', async (e) => {
    if (!isOpen || !activeGraph || !pane.hasAttribute('data-studio') || e.target?.closest?.('input, textarea, select') || !e.clipboardData) return;
    const files = e.clipboardData.files ? [...e.clipboardData.files] : [];
    if (files.length && api && shell?.fs) { e.preventDefault(); for (const f of files) { const fp = shell.fs.pathFor(f), info = fp ? await api.inspectPath(fp).catch(() => null) : null; if (info?.ok) addNodeAtCenter(fileNodeSpec(info, info.path, info.name, false), 'context'); } return; }
    const text = e.clipboardData.getData('text/plain').trim(); if (!text) return; e.preventDefault();
    if (!/\r|\n/.test(text) && text.length < 320 && api) { const info = await api.inspectPath(text).catch(() => null); if (info?.ok) return addNodeAtCenter(fileNodeSpec(info, info.path, info.name, false), 'context'); }
    const sk = (state.skills || []).find((k) => k.id === text.toLowerCase());
    if (sk) addNodeAtCenter({ type: 'skill', skillId: sk.id, title: sk.title, use: sk.use, text: sk.body || '' }, 'skills');
    else addNodeAtCenter({ type: 'prompt', title: 'Pasted Instruction', text }, 'prompt');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen && !e.defaultPrevented) {
      if (pendingPlace) cancelStickyPlacement(); else if (el.ctxMenu && !el.ctxMenu.hidden) closeCreateMenu(); else if (activeId) closeStudio(); else show(false);
    }
  });
  if (api) {
    api.onChange((nx) => { if (nx && Array.isArray(nx.sections)) state = nx; if (isOpen) { renderList(); renderPalette(); } const ed = pane.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName); if (isOpen && activeId && !interactingNow && !savingNow && !ed) openManager(activeId); });
    api.onOpen((info) => { if (info?.id) openManager(info.id); else show(true); });
  }
  window.ZMANAGERS = { show, openManager, refresh, state: () => state };
})();
