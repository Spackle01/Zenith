(() => {
  'use strict';
  const shell = window.zenith?.designStudio || null, designLib = window.zenith?.designs || null, attachBridge = window.zenith?.attachments || null;
  const W = () => window.ZWASM, q = (id) => document.getElementById(id), appEl = document.querySelector('.app'), compBoard = q('dsCompBoard'), previewPane = q('dsPreviewPane');
  if (!compBoard || !previewPane) return;
  const draftChat = (text) => document.dispatchEvent(new CustomEvent('zenith-draft', { detail: { text } }));
  const sendChat = (text, rawPrompt, attachments) => document.dispatchEvent(new CustomEvent('zenith-send', { detail: { text, rawPrompt, attachments: attachments || [] } }));
  const dsShell = W().call('ui.ds.shell', {});
  compBoard.innerHTML = dsShell.compBoard; previewPane.dataset.middle = 'canvas'; previewPane.innerHTML = dsShell.previewPane;
  const st = { activeStudio: appEl?.dataset.studio || 'base', root: null, middleView: 'canvas', customDesigns: [], editingDesign: null, createFiles: [], components: [], tokensCss: '', htmlFiles: [], pdfFiles: [], videoFiles: [], designFiles: [], category: 'all', activeTarget: null, fileContent: '', viewMode: 'preview', pickedEl: null, tweaksData: null, reloadNonce: 0 };
  const foot = document.querySelector('.files-foot');
  if (foot && !q('dsFootBuildBtn')) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'ds-foot-btn', id: 'dsFootBuildBtn', textContent: '+ Component' });
    b.addEventListener('click', () => draftChat('/component build ')); foot.prepend(b);
  }
  const cbCount = q('dsCbCount'), cbCats = q('dsCbCats'), cbList = q('dsCbList'), actNewSys = q('dsActNewSys'), actMySys = q('dsActMySystems');
  const pvHead = q('dsPvHead'), pvTabs = q('dsPvTabs'), pvEmpty = q('dsPvEmpty'), pvFrameWrap = q('dsPvFrameWrap'), pvIframe = q('dsPvIframe'), pvDoc = q('dsPvDoc');
  const pvInspectBar = q('dsPvInspectBar'), pvInsSel = q('dsPvInsSel'), pvInsMeta = q('dsPvInsMeta');
  const msView = q('dsMySystemsView'), msTitle = q('dsMsTitle'), msBody = q('dsMsBody'), csView = q('dsCreateView'), csForm = q('dsCsForm');
  const csNameInp = q('dsCsName'), csDrop = q('dsCsDrop'), csFilesEl = q('dsCsFiles'), csFilePick = q('dsCsFilePick'), csInstrInp = q('dsCsInstructions');
  const csFolderVal = q('dsCsFolderVal'), csNewFolderBtn = q('dsCsNewFolder'), csPickFolderBtn = q('dsCsPickFolder');
  function setMiddleView(view) {
    st.middleView = view || 'canvas'; previewPane.dataset.middle = st.middleView;
    msView.setAttribute('aria-hidden', String(st.middleView !== 'my-systems')); csView.setAttribute('aria-hidden', String(st.middleView !== 'create-system'));
    actNewSys.setAttribute('aria-pressed', String(st.middleView === 'create-system')); actMySys.setAttribute('aria-pressed', String(st.middleView === 'my-systems'));
    if (st.middleView === 'my-systems') loadCustomDesigns().then(renderMySystems);
    if (st.middleView === 'create-system') { renderCreateFiles(); refreshCreateFolder(); requestAnimationFrame(() => csNameInp.focus({ preventScroll: true })); }
  }
  async function refreshCreateFolder() {
    if (!csFolderVal) return null;
    try {
      const ws = await window.zenith?.workspace?.get();
      if (ws?.path && !ws.isDesignBundle) { csFolderVal.textContent = ws.name ? `${ws.name} (${ws.path})` : ws.path; csFolderVal.title = ws.path; return ws; }
    } catch (e) {}
    csFolderVal.textContent = 'Auto-create folder on start'; csFolderVal.title = 'Creates a folder automatically if none is selected'; return null;
  }
  async function loadCustomDesigns() {
    try {
      st.customDesigns = shell?.systems ? ((await shell.systems())?.systems || []) : designLib?.list ? ((await designLib.list())?.custom || []) : [];
      if (st.editingDesign) st.editingDesign = st.customDesigns.find((d) => d.id === st.editingDesign.id) || null;
    } catch (e) { st.customDesigns = []; }
  }
  async function openCustomSystem(d, opts) {
    if (!d) return false;
    if (shell?.openSystem) {
      const r = await shell.openSystem({ id: d.id, workspacePath: d.workspacePath || '', name: d.name || '', designDir: d.designDir || '' }).catch(() => null);
      if (!r?.ok) return false; st.activeTarget = st.pickedEl = st.editingDesign = null; pvInspectBar.hidden = true; setMiddleView('canvas'); await refreshState();
      if (r.openPath && st.activeTarget?.path !== r.openPath) await openFile(r.openPath);
      if (opts?.draftChat) draftChat(`/design ${d.name} `); return true;
    }
    st.editingDesign = null; setMiddleView('canvas'); if (opts?.draftChat) draftChat(`/design ${d.name} `); return true;
  }
  function renderMySystems() {
    const res = W().call('ui.ds.mysystems_html', { designs: st.customDesigns, editing: st.editingDesign || null });
    msTitle.textContent = res.title; msBody.innerHTML = res.html;
    if (st.editingDesign) {
      const d = st.editingDesign, g = (id) => msBody.querySelector(id);
      g('#dsEditOpenBtn')?.addEventListener('click', () => openCustomSystem(d)); g('#dsEditAllBtn')?.addEventListener('click', () => { st.editingDesign = null; renderMySystems(); });
      g('#dsEditAiBtn')?.addEventListener('click', () => openCustomSystem(d, { draftChat: true }));
      g('#dsEditSaveBtn')?.addEventListener('click', async () => {
        if (!designLib?.update) return;
        const r = await designLib.update(d.id, { name: g('#dsEditName').value.trim(), style: g('#dsEditStyle').value.trim(), description: g('#dsEditDesc').value.trim(), colors: g('#dsEditColors').value.split(/[\s,]+/).filter((c) => /^#[0-9a-f]{3,8}$/i.test(c)), fonts: g('#dsEditFonts').value.split(',').map((s) => s.trim()).filter(Boolean), guide: g('#dsEditGuide').value.trim() }).catch(() => null);
        if (r?.ok) { await loadCustomDesigns(); st.editingDesign = st.customDesigns.find((x) => x.id === d.id) || r.design; renderMySystems(); }
      });
      g('#dsEditDelBtn')?.addEventListener('click', async () => { if (designLib?.remove) { await designLib.remove(d.id).catch(() => null); st.editingDesign = null; await loadCustomDesigns(); renderMySystems(); } });
      return;
    }
    msBody.querySelector('#dsMsEmptyNewBtn')?.addEventListener('click', () => setMiddleView('create-system'));
    const byId = new Map(st.customDesigns.map((d) => [d.id, d]));
    msBody.querySelectorAll('.ds-mysys-card').forEach((card) => {
      const d = byId.get(card.dataset.customDesign); if (!d) return;
      card.querySelector('.ds-mysys-open')?.addEventListener('click', (e) => { e.stopPropagation(); openCustomSystem(d); });
      card.querySelector('.ds-mysys-edit')?.addEventListener('click', (e) => { e.stopPropagation(); st.editingDesign = d; renderMySystems(); });
      card.addEventListener('click', () => (d.workspaceOnly ? openCustomSystem(d) : (st.editingDesign = d, renderMySystems())));
    });
  }
  function renderCreateFiles() { csFilesEl.hidden = !st.createFiles.length; csFilesEl.innerHTML = W().call('ui.ds.create_files_html', { files: st.createFiles }); }
  csFilesEl.addEventListener('click', (e) => { const b = e.target.closest('button[data-rm]'); if (b) { e.stopPropagation(); st.createFiles.splice(Number(b.dataset.rm), 1); renderCreateFiles(); } });
  async function addCreateFiles(files) {
    for (const f of files || []) {
      if (st.createFiles.length >= 8) break;
      if (attachBridge?.add) { try { const r = await attachBridge.add(f.name, await f.arrayBuffer()); if (r?.ok) st.createFiles.push({ name: r.name, path: r.path, image: r.image === true }); } catch (e) {} }
      else if (f.name) st.createFiles.push({ name: f.name, path: window.zenith?.fs?.pathFor?.(f) || f.path || f.name, image: /^image\//i.test(f.type || '') });
    }
    renderCreateFiles();
  }
  function renderCategories() { cbCats.innerHTML = W().call('ui.ds.categories_html', { active: st.category }); }
  cbCats.addEventListener('click', (e) => { const b = e.target.closest('.ds-cb-cat'); if (b) { st.category = b.dataset.cat; renderCategories(); renderComponents(); } });
  function renderComponents() {
    cbCount.textContent = String(st.components.length);
    cbList.innerHTML = W().call('ui.ds.components_html', { components: st.components, category: st.category, activeId: st.activeTarget?.kind === 'component' ? st.activeTarget.id : '', tokensCss: st.tokensCss || '' });
    cbList.querySelector('[data-act="starter"]')?.addEventListener('click', () => draftChat('/component build a cohesive monochrome button, card, and input kit matching the active design system'));
    const byId = new Map(st.components.map((c) => [c.id, c]));
    cbList.querySelectorAll('.ds-comp-card').forEach((card) => {
      const c = byId.get(card.dataset.id); if (!c) return;
      card.querySelector('[data-act="preview"]')?.addEventListener('click', (e) => { e.stopPropagation(); openComponent(c); });
      card.querySelector('[data-act="use"]')?.addEventListener('click', async (e) => { e.stopPropagation(); await shell?.components?.use?.({ id: c.id }).catch(() => null); draftChat('/component use "' + c.name + '" '); });
      card.querySelector('[data-act="del"]')?.addEventListener('click', async (e) => { e.stopPropagation(); if (shell?.components?.remove) { await shell.components.remove(c.id).catch(() => null); refreshState(); } });
      card.addEventListener('click', () => openComponent(c));
    });
  }
  function renderPreview() {
    const tr = W().call('ui.ds.tabs_spec', { htmlFiles: st.htmlFiles, pdfFiles: st.pdfFiles || [], videoFiles: st.videoFiles || [], designFiles: st.designFiles, activeTarget: st.activeTarget });
    if (pvHead) pvHead.hidden = Boolean(tr.empty); pvTabs.innerHTML = tr.html || '';
    const plan = W().call('ui.ds.preview_plan', { activeTarget: st.activeTarget, viewMode: st.viewMode, reloadNonce: st.reloadNonce });
    if (plan.empty) { pvEmpty.hidden = false; pvFrameWrap.hidden = pvDoc.hidden = true; st.tweaksData = null; return; }
    pvEmpty.hidden = true;
    if (plan.mode === 'preview') {
      pvFrameWrap.hidden = false; pvDoc.hidden = true; if (plan.isPdf || plan.isVideo) pvIframe.removeAttribute('sandbox'); else pvIframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
      if (pvIframe.dataset.curUrl !== plan.url) { pvIframe.dataset.curUrl = plan.url; pvIframe.src = plan.url; }
    } else { pvFrameWrap.hidden = true; pvDoc.hidden = false; pvDoc.innerHTML = W().call('ui.ds.spec_html', { content: st.fileContent || '', mode: st.viewMode }); }
  }
  pvTabs.addEventListener('click', (e) => {
    const b = e.target.closest('.ds-pv-tab'); if (!b) return;
    if (b.dataset.kind === 'file') openFile(b.dataset.path); else openComponent(st.components.find((x) => x.id === b.dataset.id));
  });
  async function openFile(relPath, opts = {}) {
    setMiddleView('canvas'); st.activeTarget = { kind: 'file', path: relPath, name: relPath.split('/').pop() || relPath };
    const isMedia = /\.(pdf|mp4|webm|mov|gif)$/i.test(relPath);
    st.viewMode = isMedia ? 'preview' : (opts.mode || (/\.md$/i.test(relPath) ? 'spec' : st.viewMode === 'spec' ? 'preview' : st.viewMode)); st.reloadNonce++;
    if (!isMedia && shell?.readFile) { const r = await shell.readFile(relPath).catch(() => null); st.fileContent = r?.ok ? r.content : ''; st.tweaksData = W().call('ui.ds.tweaks_parse', { source: String(st.fileContent || '') }); }
    else { st.fileContent = ''; st.tweaksData = null; }
    renderComponents(); renderPreview();
  }
  function openComponent(comp) {
    if (!comp) return; setMiddleView('canvas'); st.activeTarget = { kind: 'component', id: comp.id, path: comp.relPath || '', name: comp.name };
    st.viewMode = 'preview'; st.fileContent = comp.html || ''; st.tweaksData = W().call('ui.ds.tweaks_parse', { source: String(st.fileContent || '') });
    st.reloadNonce++; renderComponents(); renderPreview();
  }
  async function refreshState() {
    if (!shell?.state) return;
    try {
      const s = await shell.state(); if (!s) return;
      Object.assign(st, { root: s.root || null, tokensCss: typeof s.tokensCss === 'string' ? s.tokensCss : '', components: Array.isArray(s.components) ? s.components : [], htmlFiles: Array.isArray(s.htmlFiles) ? s.htmlFiles : [], pdfFiles: Array.isArray(s.pdfFiles) ? s.pdfFiles : [], videoFiles: Array.isArray(s.videoFiles) ? s.videoFiles : [], designFiles: Array.isArray(s.designFiles) ? s.designFiles : [] });
      const def = W().call('ui.ds.default_target', { htmlFiles: st.htmlFiles, pdfFiles: st.pdfFiles, videoFiles: st.videoFiles, designFiles: st.designFiles, activeTarget: st.activeTarget });
      if (def.action === 'open') return await openFile(def.path); if (def.action === 'clear') st.activeTarget = null; renderComponents(); renderPreview();
    } catch (e) {}
  }
  q('dsCbBuildBtn').addEventListener('click', () => draftChat('/component build ')); q('dsActSystems').addEventListener('click', () => q('btnDesign')?.click());
  actNewSys.addEventListener('click', () => setMiddleView(st.middleView === 'create-system' ? 'canvas' : 'create-system'));
  actMySys.addEventListener('click', () => { st.editingDesign = null; setMiddleView(st.middleView === 'my-systems' ? 'canvas' : 'my-systems'); });
  q('dsMsBackBtn').addEventListener('click', () => { st.editingDesign = null; setMiddleView('canvas'); }); q('dsMsNewBtn').addEventListener('click', () => setMiddleView('create-system'));
  q('dsCsBackBtn').addEventListener('click', () => setMiddleView('canvas')); q('dsCsCancelBtn').addEventListener('click', () => setMiddleView('canvas'));
  csDrop.addEventListener('click', () => { csFilePick.value = ''; csFilePick.click(); });
  csDrop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); csFilePick.value = ''; csFilePick.click(); } });
  csFilePick.addEventListener('change', () => addCreateFiles([...csFilePick.files]));
  for (const ev of ['dragenter', 'dragover']) csDrop.addEventListener(ev, (e) => { e.preventDefault(); e.stopPropagation(); csDrop.dataset.over = '1'; });
  csDrop.addEventListener('dragleave', (e) => { e.preventDefault(); e.stopPropagation(); delete csDrop.dataset.over; });
  csDrop.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); delete csDrop.dataset.over; if (e.dataTransfer?.files?.length) addCreateFiles([...e.dataTransfer.files]); });
  const ensureNamedProject = async (baseName) => { const p = window.zenith?.projects; if (!p?.create) return; for (let i = 1; i < 50; i++) if ((await p.create(i === 1 ? baseName : `${baseName} ${i}`).catch(() => null))?.ok) break; };
  csNewFolderBtn?.addEventListener('click', async () => { await ensureNamedProject(csNameInp.value.trim() || 'Design System'); st.activeTarget = null; refreshCreateFolder(); refreshState(); });
  csPickFolderBtn?.addEventListener('click', async () => { try { if (window.zenith?.projects?.browse) await window.zenith.projects.browse(csNameInp.value.trim() || undefined); else await window.zenith?.workspace?.pick?.(); } catch (e) {} refreshCreateFolder(); });
  csForm.addEventListener('submit', async (e) => {
    e.preventDefault(); const sysName = csNameInp.value.trim() || 'Untitled Design System', customInstr = csInstrInp.value.trim(), attached = st.createFiles.slice();
    try {
      const ws = await window.zenith?.workspace?.get(), p = window.zenith?.projects;
      if (ws?.isDesignBundle) { await ensureNamedProject(sysName); await refreshCreateFolder(); }
      else if (!ws?.path && p?.ensure) { await p.ensure(sysName); await refreshCreateFolder(); }
    } catch (err) {}
    const { shown: shownText, prompt: promptLines } = W().call('ui.ds.create_prompt', { name: sysName, instr: customInstr, files: attached.map((f) => f.name) });
    csNameInp.value = csInstrInp.value = ''; st.createFiles = []; renderCreateFiles(); setMiddleView('canvas'); sendChat(shownText, promptLines, attached);
  });
  let auditTimer = 0; const auditBtn = q('dsActAudit');
  auditBtn.addEventListener('click', async () => {
    const tp = st.activeTarget?.path || st.designFiles.find((f) => /DESIGN\.md$/i.test(f.path))?.path || st.htmlFiles[0]?.path;
    const r = tp && shell?.validate ? await shell.validate(tp).catch(() => null) : null; if (!r) return;
    const lbl = auditBtn.querySelector('span'), info = W().call('ui.ds.audit_summary', { result: r });
    auditBtn.title = info.title; if (lbl) lbl.textContent = info.summary; clearTimeout(auditTimer); auditTimer = setTimeout(() => { if (lbl) lbl.textContent = 'Validate'; }, 3000);
  }); q('dsPvInsClose').addEventListener('click', () => { st.pickedEl = null; pvInspectBar.hidden = true; });
  q('dsPvInsAsk').addEventListener('click', () => { if (st.pickedEl) draftChat(`Update element \`${st.pickedEl.selector}\`${st.activeTarget?.path ? ' in `' + st.activeTarget.path + '`' : ''}: `); });
  q('dsStartSys').addEventListener('click', () => q('btnDesign')?.click()); q('dsStartNewSys').addEventListener('click', () => setMiddleView('create-system'));
  q('dsStartMySys').addEventListener('click', () => setMiddleView('my-systems')); q('dsStartAnim')?.addEventListener('click', () => draftChat('/remotion ')); q('dsStartComp').addEventListener('click', () => draftChat('/component '));
  window.addEventListener('message', (e) => { const d = e.data; if (d?.type === 'zenith-preview-picked') { st.pickedEl = d; pvInspectBar.hidden = false; pvInsSel.textContent = d.selector || d.tag; pvInsMeta.textContent = [d.styles?.fontFamily, d.styles?.fontSize, d.text].filter(Boolean).join(' · '); } });
  designLib?.onChange?.(() => { if (st.activeStudio === 'design' && st.middleView === 'my-systems') loadCustomDesigns().then(renderMySystems); });
  shell?.onComponentsChange?.(() => { if (st.activeStudio === 'design') refreshState(); });
  shell?.onPreview?.((ev) => { if (st.activeStudio === 'design' && ev?.path) openFile(ev.path, { mode: ev.mode, viewport: ev.viewport }); });
  window.zenith?.workspace?.onChange?.(() => { st.activeTarget = null; refreshCreateFolder(); if (st.activeStudio === 'design') refreshState(); });
  document.addEventListener('zenith-studio-change', (e) => {
    st.activeStudio = e?.detail?.id || 'base'; const on = st.activeStudio === 'design';
    compBoard.setAttribute('aria-hidden', String(!on)); compBoard.inert = !on; previewPane.setAttribute('aria-hidden', String(!on)); previewPane.inert = !on;
    if (on) { appEl?.removeAttribute('data-managers'); appEl?.removeAttribute('data-managers-studio'); appEl?.removeAttribute('data-browser'); refreshState(); }
  }); window.ZDESIGNSTUDIO = { refresh: refreshState, openFile, openComponent, setMiddleView, state: () => ({ ...st }) }; renderCategories(); renderComponents(); renderPreview();
})();
