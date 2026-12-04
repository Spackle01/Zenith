(() => {
  'use strict';
  const shell = window.zenith?.designStudio || null;
  const designLib = window.zenith?.designs || null;
  const attachBridge = window.zenith?.attachments || null;
  const W = () => window.ZWASM;
  const q = (id) => document.getElementById(id);
  const appEl = document.querySelector('.app');
  const compBoard = q('dsCompBoard');
  const previewPane = q('dsPreviewPane');
  if (!compBoard || !previewPane) return;

  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const draftChat = (text) => document.dispatchEvent(new CustomEvent('zenith-draft', { detail: { text } }));
  const sendChat = (text, rawPrompt, attachments) => document.dispatchEvent(new CustomEvent('zenith-send', { detail: { text, rawPrompt, attachments: attachments || [] } }));

  const dsShell = W().call('ui.ds.shell', {});
  compBoard.innerHTML = dsShell.compBoard;
  previewPane.dataset.middle = 'canvas';
  previewPane.innerHTML = dsShell.previewPane;

  const ZOOMS = [1, 1.25, 0.75, 0.5];
  const st = {
    activeStudio: appEl?.dataset.studio || 'base',
    root: null,
    middleView: 'canvas',
    files: [],
    entries: [],
    designMd: null,
    brandRefs: [],
    examples: [],
    customDesigns: [],
    editingDesign: null,
    createFiles: [],
    activePath: '',
    fileContent: '',
    tweaks: null,
    liveTokens: {},
    viewMode: 'preview',
    viewport: 'desktop',
    zoomIdx: 0,
    commentMode: false,
    tweaksOpen: false,
    fullscreen: false,
    pins: [],
    pendingPin: null,
    pinRects: new Map(),
    reloadNonce: 0,
    lastError: '',
  };

  // DOM refs
  const wsNameEl = q('dsWsName'), fileCountEl = q('dsFileCount'), fileListEl = q('dsFileList');
  const dmCard = q('dsDesignMdCard'), dmNameEl = q('dsDmName'), dmBadgeEl = q('dsDmBadge'), dmSwatchesEl = q('dsDmSwatches');
  const actExamples = q('dsActExamples'), actBrands = q('dsActBrands'), actMySys = q('dsActMySystems'), actNewSys = q('dsActNewSys');
  const pinsTray = q('dsPinsTray'), pinsCountEl = q('dsPinsCount'), pinsListEl = q('dsPinsList');
  const pvHead = q('dsPvHead'), pvTabs = q('dsPvTabs'), pvEmpty = q('dsPvEmpty');
  const pvCanvasScroll = q('dsPvCanvasScroll'), pvFrameWrap = q('dsPvFrameWrap'), pvIframe = q('dsPvIframe'), pvDoc = q('dsPvDoc');
  const pinLayer = q('dsPinLayer'), pinPopover = q('dsPinPopover'), pinPopTag = q('dsPinPopTag'), pinPopInput = q('dsPinPopInput');
  const modePreviewBtn = q('dsModePreview'), modeCodeBtn = q('dsModeCode'), zoomBtn = q('dsZoomBtn');
  const commentBtn = q('dsCommentBtn'), tweaksBtn = q('dsTweaksBtn'), tweaksCountEl = q('dsTweaksCount');
  const uiKitBtn = q('dsUiKitBtn'), verifyBtn = q('dsVerifyBtn'), exportBtn = q('dsExportBtn'), exportMenu = q('dsExportMenu');
  const reloadBtn = q('dsReloadBtn'), fullscreenBtn = q('dsFullscreenBtn');
  const errBanner = q('dsErrBanner'), errTxt = q('dsErrTxt');
  const tweaksDrawer = q('dsTweaksDrawer'), twBody = q('dsTwBody'), twFoot = q('dsTwFoot');
  const toastEl = q('dsToast');
  const exView = q('dsExamplesView'), exBody = q('dsExBody');
  const brView = q('dsBrandsView'), brBody = q('dsBrBody'), brSearch = q('dsBrSearch');
  const msView = q('dsMySystemsView'), msTitle = q('dsMsTitle'), msBody = q('dsMsBody');
  const csView = q('dsCreateView'), csForm = q('dsCsForm'), csNameInp = q('dsCsName'), csDrop = q('dsCsDrop');
  const csFilesEl = q('dsCsFiles'), csFilePick = q('dsCsFilePick'), csInstrInp = q('dsCsInstructions'), csFolderVal = q('dsCsFolderVal');

  let toastTimer = 0;
  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = String(msg || '');
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2600);
  }

  function postToIframe(msg) {
    try { pvIframe?.contentWindow?.postMessage(msg, '*'); } catch {}
  }

  function setMiddleView(view) {
    st.middleView = view || 'canvas';
    if (st.middleView !== 'canvas' && st.fullscreen) setFullscreen(false);
    previewPane.dataset.middle = st.middleView;
    exView.setAttribute('aria-hidden', String(st.middleView !== 'examples'));
    brView.setAttribute('aria-hidden', String(st.middleView !== 'brands'));
    msView.setAttribute('aria-hidden', String(st.middleView !== 'my-systems'));
    csView.setAttribute('aria-hidden', String(st.middleView !== 'create-system'));
    actExamples.setAttribute('aria-pressed', String(st.middleView === 'examples'));
    actBrands.setAttribute('aria-pressed', String(st.middleView === 'brands'));
    actMySys.setAttribute('aria-pressed', String(st.middleView === 'my-systems'));
    actNewSys.setAttribute('aria-pressed', String(st.middleView === 'create-system'));
    if (st.middleView === 'examples') renderExamples();
    if (st.middleView === 'brands') renderBrands();
    if (st.middleView === 'my-systems') loadCustomDesigns().then(renderMySystems);
    if (st.middleView === 'create-system') { renderCreateFiles(); refreshCreateFolder(); requestAnimationFrame(() => csNameInp.focus({ preventScroll: true })); }
  }

  function setFullscreen(on) {
    st.fullscreen = Boolean(on);
    previewPane.dataset.fullscreen = st.fullscreen ? '1' : '0';
    fullscreenBtn.setAttribute('aria-pressed', String(st.fullscreen));
  }

  function isRenderable(p) {
    return /\.(?:jsx|tsx|html?|pdf|mp4|webm|gif)$/i.test(String(p || ''));
  }

  function previewUrlFor(rel) {
    const encoded = String(rel || '').split('/').map(encodeURIComponent).join('/');
    return `zenith://preview/${encoded}?v=${st.reloadNonce}`;
  }

  function renderSidebar() {
    const folderName = st.root ? st.root.split(/[\\/]/).filter(Boolean).pop() : 'Design Workspace';
    wsNameEl.textContent = folderName || 'Design Workspace';
    wsNameEl.title = st.root || 'No workspace open';
    fileCountEl.textContent = String(st.files.length);

    if (st.designMd) {
      dmCard.hidden = false;
      dmNameEl.textContent = st.designMd.name || 'DESIGN.md';
      const errN = (st.designMd.errors || []).length;
      dmBadgeEl.textContent = errN === 0 ? 'Valid' : `${errN} err`;
      dmBadgeEl.dataset.err = errN > 0 ? '1' : '0';
      dmSwatchesEl.innerHTML = (st.designMd.colors || []).slice(0, 7).map((c) => `<i style="background:${esc(c)}" title="${esc(c)}"></i>`).join('');
    } else {
      dmCard.hidden = true;
    }

    if (!st.files.length) {
      fileListEl.innerHTML = '<div class="ds-file-empty">No files yet. Describe a design in chat or pick an Example Pack.</div>';
    } else {
      const sorted = [...st.files].sort((a, b) => {
        const ra = a.path === 'App.jsx' ? 0 : a.path === 'index.html' ? 1 : a.path === 'DESIGN.md' ? 2 : isRenderable(a.path) ? 3 : 4;
        const rb = b.path === 'App.jsx' ? 0 : b.path === 'index.html' ? 1 : b.path === 'DESIGN.md' ? 2 : isRenderable(b.path) ? 3 : 4;
        return ra - rb || a.path.localeCompare(b.path);
      });
      fileListEl.innerHTML = sorted.map((f) => {
        const ext = (f.ext || '').replace(/^\./, '') || 'file';
        const active = f.path === st.activePath ? ' data-active="1"' : '';
        return `<button type="button" class="ds-file-row" data-path="${esc(f.path)}"${active} title="${esc(f.path)}"><span class="ds-file-badge">${esc(ext.slice(0, 4))}</span><span class="ds-file-name">${esc(f.path)}</span></button>`;
      }).join('');
    }
    renderPinsTray();
  }

  function renderTabs() {
    const candidates = [...st.files]
      .filter((f) => {
        if (f.path === st.activePath) return true;
        if (f.path.toLowerCase().includes('/components/')) return false;
        return isRenderable(f.path) || f.path === 'DESIGN.md';
      })
      .sort((a, b) => {
        const ra = a.path === 'App.jsx' ? 0 : a.path === 'App.tsx' ? 1 : a.path === 'index.html' ? 2 : a.path === 'DESIGN.md' ? 3 : 4;
        const rb = b.path === 'App.jsx' ? 0 : b.path === 'App.tsx' ? 1 : b.path === 'index.html' ? 2 : b.path === 'DESIGN.md' ? 3 : 4;
        return ra - rb || a.path.localeCompare(b.path);
      })
      .slice(0, 10);
    pvHead.hidden = !st.activePath && !candidates.length;
    pvTabs.innerHTML = candidates.map((f) => {
      const sel = f.path === st.activePath ? 'true' : 'false';
      return `<button type="button" class="ds-pv-tab" data-path="${esc(f.path)}" aria-selected="${sel}" title="${esc(f.path)}">${esc(f.name || f.path)}</button>`;
    }).join('');
  }

  function syncToolbar() {
    modePreviewBtn.setAttribute('aria-pressed', String(st.viewMode === 'preview'));
    modeCodeBtn.setAttribute('aria-pressed', String(st.viewMode === 'code'));
    previewPane.querySelectorAll('[data-vp]').forEach((b) => {
      if (b.tagName === 'BUTTON') b.setAttribute('aria-pressed', String(b.dataset.vp === st.viewport));
    });
    const z = ZOOMS[st.zoomIdx] || 1;
    zoomBtn.textContent = `${Math.round(z * 100)}%`;
    pvFrameWrap.dataset.vp = st.viewport;
    pvFrameWrap.style.transform = z === 1 ? '' : `scale(${z})`;
    commentBtn.setAttribute('aria-pressed', String(st.commentMode));
    tweaksBtn.setAttribute('aria-pressed', String(st.tweaksOpen));
    const ctrlCount = st.tweaks && st.tweaks.status === 'ready' ? st.tweaks.controls.length : 0;
    tweaksCountEl.hidden = ctrlCount === 0;
    tweaksCountEl.textContent = String(ctrlCount);
  }

  function renderCanvas() {
    renderTabs();
    syncToolbar();
    if (!st.activePath) {
      pvEmpty.hidden = false;
      pvCanvasScroll.hidden = true;
      pvDoc.hidden = true;
      errBanner.hidden = true;
      tweaksDrawer.hidden = true;
      return;
    }
    pvEmpty.hidden = true;
    const renderable = isRenderable(st.activePath);
    const showPreview = renderable && st.viewMode === 'preview';
    if (showPreview) {
      pvCanvasScroll.hidden = false;
      pvDoc.hidden = true;
      const isMedia = /\.(?:pdf|mp4|webm|gif)$/i.test(st.activePath);
      if (isMedia) pvIframe.removeAttribute('sandbox');
      else pvIframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
      const url = previewUrlFor(st.activePath);
      if (pvIframe.dataset.curUrl !== url) {
        st.lastError = '';
        errBanner.hidden = true;
        pvIframe.dataset.curUrl = url;
        pvIframe.src = url;
      }
    } else {
      pvCanvasScroll.hidden = true;
      pvDoc.hidden = false;
      pvDoc.innerHTML = W().call('ui.ds.spec_html', { content: st.fileContent || '', mode: /\.md$/i.test(st.activePath) ? 'spec' : 'code' });
    }
    tweaksDrawer.hidden = !st.tweaksOpen;
    if (st.tweaksOpen) renderTweaksDrawer();
  }

  function renderTweaksDrawer() {
    const tw = st.tweaks;
    if (!tw || tw.status === 'missing') {
      twBody.innerHTML = '<div class="ds-tw-empty">No <code>/*EDITMODE-BEGIN*/</code> tokens declared in this file yet. Ask chat to add tweak controls.</div>';
      twFoot.hidden = true;
      return;
    }
    if (tw.status === 'invalid') {
      twBody.innerHTML = `<div class="ds-tw-empty">Invalid EDITMODE declaration: ${esc(tw.error || 'parse error')}</div>`;
      twFoot.hidden = true;
      return;
    }
    if (!tw.controls || !tw.controls.length) {
      twBody.innerHTML = '<div class="ds-tw-empty">EDITMODE block is empty.</div>';
      twFoot.hidden = true;
      return;
    }
    twFoot.hidden = false;
    twBody.innerHTML = tw.controls.map((c) => {
      const cur = Object.prototype.hasOwnProperty.call(st.liveTokens, c.key) ? st.liveTokens[c.key] : c.value;
      const unit = c.unit ? String(c.unit) : '';
      if (c.kind === 'color') {
        const hex = /^#[0-9a-f]{6}$/i.test(String(cur)) ? String(cur) : '#111111';
        return `<div class="ds-tw-ctrl" data-key="${esc(c.key)}"><div class="ds-tw-row"><span class="ds-tw-lbl">${esc(c.key)}</span></div><div class="ds-tw-color"><input type="color" value="${esc(hex)}" data-tw-in="${esc(c.key)}"><input type="text" value="${esc(String(cur))}" data-tw-hex="${esc(c.key)}"></div></div>`;
      }
      if (c.kind === 'number') {
        const min = c.min ?? 0, max = c.max ?? 100, step = c.step ?? 1;
        return `<div class="ds-tw-ctrl" data-key="${esc(c.key)}"><div class="ds-tw-row"><span class="ds-tw-lbl">${esc(c.key)}</span><span class="ds-tw-val" data-tw-val="${esc(c.key)}">${esc(String(cur))}${esc(unit)}</span></div><input type="range" class="ds-tw-range" min="${min}" max="${max}" step="${step}" value="${Number(cur)}" data-tw-num="${esc(c.key)}" data-unit="${esc(unit)}"></div>`;
      }
      if (c.kind === 'enum') {
        const opts = (c.options || []).map((o) => `<button type="button" class="ds-tw-opt" data-tw-enum="${esc(c.key)}" data-val="${esc(o)}" aria-pressed="${String(cur === o)}">${esc(o)}</button>`).join('');
        return `<div class="ds-tw-ctrl" data-key="${esc(c.key)}"><span class="ds-tw-lbl">${esc(c.key)}</span><div class="ds-tw-enum">${opts}</div></div>`;
      }
      if (c.kind === 'boolean') {
        return `<div class="ds-tw-ctrl" data-key="${esc(c.key)}"><div class="ds-tw-row"><span class="ds-tw-lbl">${esc(c.key)}</span><button type="button" class="ds-tw-toggle" data-tw-bool="${esc(c.key)}" aria-pressed="${String(Boolean(cur))}">${cur ? 'On' : 'Off'}</button></div></div>`;
      }
      return `<div class="ds-tw-ctrl" data-key="${esc(c.key)}"><span class="ds-tw-lbl">${esc(c.key)}</span><input type="text" class="ds-tw-text" value="${esc(String(cur))}" data-tw-str="${esc(c.key)}"></div>`;
    }).join('');
  }

  function pushLiveTokens() {
    postToIframe({ type: 'codesign:tweaks:update', tokens: { ...st.liveTokens } });
  }

  twBody.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.twIn) {
      const k = t.dataset.twIn;
      st.liveTokens[k] = t.value;
      const hexInp = twBody.querySelector(`[data-tw-hex="${CSS.escape(k)}"]`);
      if (hexInp) hexInp.value = t.value;
      pushLiveTokens();
    } else if (t.dataset.twHex) {
      const k = t.dataset.twHex;
      st.liveTokens[k] = t.value;
      if (/^#[0-9a-f]{6}$/i.test(t.value)) {
        const col = twBody.querySelector(`[data-tw-in="${CSS.escape(k)}"]`);
        if (col) col.value = t.value;
      }
      pushLiveTokens();
    } else if (t.dataset.twNum) {
      const k = t.dataset.twNum;
      const n = Number(t.value);
      st.liveTokens[k] = n;
      const lbl = twBody.querySelector(`[data-tw-val="${CSS.escape(k)}"]`);
      if (lbl) lbl.textContent = `${n}${t.dataset.unit || ''}`;
      pushLiveTokens();
    } else if (t.dataset.twStr) {
      st.liveTokens[t.dataset.twStr] = t.value;
      pushLiveTokens();
    }
  });
  twBody.addEventListener('click', (e) => {
    const eb = e.target.closest('[data-tw-enum]');
    if (eb) {
      const k = eb.dataset.twEnum;
      st.liveTokens[k] = eb.dataset.val;
      twBody.querySelectorAll(`[data-tw-enum="${CSS.escape(k)}"]`).forEach((b) => b.setAttribute('aria-pressed', String(b === eb)));
      pushLiveTokens();
      return;
    }
    const bb = e.target.closest('[data-tw-bool]');
    if (bb) {
      const k = bb.dataset.twBool;
      const next = !Boolean(st.liveTokens[k]);
      st.liveTokens[k] = next;
      bb.setAttribute('aria-pressed', String(next));
      bb.textContent = next ? 'On' : 'Off';
      pushLiveTokens();
    }
  });

  // Comment Pins rendering & overlay sync
  function renderPinsTray() {
    pinsTray.hidden = !st.pins.length;
    pinsCountEl.textContent = String(st.pins.length);
    pinsListEl.innerHTML = st.pins.map((p, idx) => `
      <div class="ds-pin-item" data-pin-idx="${idx}">
        <span class="ds-pin-num">${idx + 1}</span>
        <div class="ds-pin-body"><div><b>&lt;${esc(p.tag)}&gt;</b> ${esc(p.note)}</div></div>
        <button type="button" class="ds-pin-del" data-pin-del="${idx}" title="Remove pin">\u{2715}</button>
      </div>`).join('');
    renderPinMarkers();
    postToIframe({ type: 'codesign:watch-rects', selectors: st.pins.map((p) => p.selector) });
  }

  function renderPinMarkers() {
    pinLayer.innerHTML = st.pins.map((p, idx) => {
      const r = st.pinRects.get(p.selector) || p.rect;
      if (!r) return '';
      const x = Math.max(12, Math.min(pvFrameWrap.clientWidth - 12, r.left + r.width - 8));
      const y = Math.max(12, Math.min(pvFrameWrap.clientHeight - 12, r.top + 8));
      return `<button type="button" class="ds-pin-marker" data-pin-jump="${idx}" style="left:${x}px;top:${y}px" title="${esc(p.note)}">${idx + 1}</button>`;
    }).join('');
  }

  function openPinPopover(sel) {
    st.pendingPin = sel;
    pinPopTag.textContent = `<${sel.tag}> ${sel.selector}`;
    pinPopInput.value = '';
    const r = sel.rect || { left: 40, top: 40, width: 100, height: 30 };
    const maxL = Math.max(10, pvFrameWrap.clientWidth - 270);
    const maxT = Math.max(10, pvFrameWrap.clientHeight - 140);
    pinPopover.style.left = `${Math.max(10, Math.min(maxL, r.left + 12))}px`;
    pinPopover.style.top = `${Math.max(10, Math.min(maxT, r.top + r.height + 8))}px`;
    pinPopover.hidden = false;
    requestAnimationFrame(() => pinPopInput.focus());
  }

  function closePinPopover() {
    st.pendingPin = null;
    pinPopover.hidden = true;
    postToIframe({ type: 'codesign:clear-pin' });
  }

  function commitPin() {
    const note = pinPopInput.value.trim();
    if (!st.pendingPin || !note) return;
    st.pins.push({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      path: st.activePath,
      selector: st.pendingPin.selector,
      tag: st.pendingPin.tag,
      text: st.pendingPin.text || '',
      outerHTML: st.pendingPin.outerHTML || '',
      rect: st.pendingPin.rect,
      note,
    });
    closePinPopover();
    renderPinsTray();
  }

  function sendPinsToChat() {
    if (!st.pins.length) return;
    const lines = [`Revise ONLY the pinned elements in \`${st.activePath || 'App.jsx'}\` while preserving everything else:`];
    st.pins.forEach((p, i) => {
      lines.push(`\n[Comment Pin #${i + 1}] Selector: \`${p.selector}\` (<${p.tag}>)`);
      lines.push(`Feedback: ${p.note}`);
      if (p.outerHTML) lines.push(`Snippet: \`${p.outerHTML.slice(0, 260)}\``);
    });
    const shown = `Apply ${st.pins.length} comment pin${st.pins.length > 1 ? 's' : ''} to ${st.activePath || 'App.jsx'}`;
    st.pins = [];
    st.commentMode = false;
    postToIframe({ type: 'codesign:mode', mode: 'default' });
    renderPinsTray();
    syncToolbar();
    sendChat(shown, lines.join('\n'), []);
  }

  // Examples, Brands, My Systems renderers
  function renderExamples() {
    const packs = st.examples || [];
    exBody.innerHTML = `<div class="ds-cards-grid">${packs.map((p) => `
      <div class="ds-card">
        <div class="ds-mysys-row"><span class="ds-mysys-name">${esc(p.name)}</span><span class="ds-mysys-style">${esc(p.category)}</span></div>
        <p class="ds-card-desc">${esc(p.summary)}</p>
        <div class="ds-card-tags">${(p.files || []).map((f) => `<span class="ds-card-tag">${esc(f)}</span>`).join('')}</div>
        <div class="ds-mysys-foot"><button type="button" class="ds-mysys-open" data-load-example="${esc(p.id)}">Load Starter Pack</button></div>
      </div>`).join('')}</div>`;
  }

  function renderBrands() {
    const qStr = (brSearch?.value || '').trim().toLowerCase();
    const list = (st.brandRefs || []).filter((b) => !qStr || b.name.toLowerCase().includes(qStr) || b.slug.includes(qStr) || (b.category || '').toLowerCase().includes(qStr));
    brBody.innerHTML = `<div class="ds-cards-grid">${list.map((b) => {
      const cols = b.colors && b.colors.length ? b.colors.slice(0, 5) : ['#111111', '#f4f4f4'];
      const strip = cols.map((c) => `<span style="background:${esc(c)}"></span>`).join('');
      return `
        <div class="ds-card">
          <div class="ds-brand-strip">${strip}</div>
          <div class="ds-mysys-row"><span class="ds-mysys-name">${esc(b.name)}</span><span class="ds-mysys-style">${esc(b.category)}</span></div>
          <div class="ds-mysys-meta"><span class="ds-mysys-folder">${esc((b.fonts || []).slice(0, 2).join(' · ') || 'System UI')}</span></div>
          <div class="ds-mysys-foot">
            <button type="button" class="ds-mysys-open" data-apply-brand="${esc(b.slug)}">Apply DESIGN.md</button>
            <button type="button" class="ds-mysys-edit" data-chat-brand="${esc(b.slug)}">Prompt</button>
          </div>
        </div>`;
    }).join('')}</div>`;
  }

  async function loadCustomDesigns() {
    try {
      st.customDesigns = shell?.systems ? ((await shell.systems())?.systems || []) : designLib?.list ? ((await designLib.list())?.custom || []) : [];
      if (st.editingDesign) st.editingDesign = st.customDesigns.find((d) => d.id === st.editingDesign.id) || null;
    } catch { st.customDesigns = []; }
  }

  async function openCustomSystem(d, opts) {
    if (!d || !shell?.openSystem) return false;
    const r = await shell.openSystem({ id: d.id, workspacePath: d.workspacePath || '', name: d.name || '', designDir: d.designDir || '' }).catch(() => null);
    if (!r?.ok) return false;
    st.editingDesign = null;
    setMiddleView('canvas');
    await refreshState();
    if (r.openPath) await openFile(r.openPath);
    if (opts?.draftChat) draftChat(`Update the active design system "${d.name}": `);
    return true;
  }

  function renderMySystems() {
    const res = W().call('ui.ds.mysystems_html', { designs: st.customDesigns, editing: st.editingDesign || null });
    msTitle.textContent = res.title;
    msBody.innerHTML = res.html;
    if (st.editingDesign) {
      const d = st.editingDesign, g = (id) => msBody.querySelector(id);
      g('#dsEditOpenBtn')?.addEventListener('click', () => openCustomSystem(d));
      g('#dsEditAllBtn')?.addEventListener('click', () => { st.editingDesign = null; renderMySystems(); });
      g('#dsEditAiBtn')?.addEventListener('click', () => openCustomSystem(d, { draftChat: true }));
      g('#dsEditSaveBtn')?.addEventListener('click', async () => {
        if (!designLib?.update) return;
        const r = await designLib.update(d.id, {
          name: g('#dsEditName').value.trim(),
          style: g('#dsEditStyle').value.trim(),
          description: g('#dsEditDesc').value.trim(),
          colors: g('#dsEditColors').value.split(/[\s,]+/).filter((c) => /^#[0-9a-f]{3,8}$/i.test(c)),
          fonts: g('#dsEditFonts').value.split(',').map((s) => s.trim()).filter(Boolean),
          guide: g('#dsEditGuide').value.trim(),
        }).catch(() => null);
        if (r?.ok) { await loadCustomDesigns(); st.editingDesign = st.customDesigns.find((x) => x.id === d.id) || r.design; renderMySystems(); showToast('Saved changes'); }
      });
      g('#dsEditDelBtn')?.addEventListener('click', async () => {
        if (designLib?.remove) { await designLib.remove(d.id).catch(() => null); st.editingDesign = null; await loadCustomDesigns(); renderMySystems(); }
      });
      return;
    }
    msBody.querySelector('#dsMsEmptyNewBtn')?.addEventListener('click', () => setMiddleView('create-system'));
    const byId = new Map(st.customDesigns.map((d) => [d.id, d]));
    msBody.querySelectorAll('.ds-mysys-card').forEach((card) => {
      const d = byId.get(card.dataset.customDesign);
      if (!d) return;
      card.querySelector('.ds-mysys-open')?.addEventListener('click', (e) => { e.stopPropagation(); openCustomSystem(d); });
      card.querySelector('.ds-mysys-edit')?.addEventListener('click', (e) => { e.stopPropagation(); st.editingDesign = d; renderMySystems(); });
      card.addEventListener('click', () => (d.workspaceOnly ? openCustomSystem(d) : (st.editingDesign = d, renderMySystems())));
    });
  }

  function renderCreateFiles() {
    csFilesEl.hidden = !st.createFiles.length;
    csFilesEl.innerHTML = W().call('ui.ds.create_files_html', { files: st.createFiles });
  }
  async function refreshCreateFolder() {
    if (!csFolderVal) return;
    try {
      const ws = await window.zenith?.workspace?.get();
      if (ws?.path && !ws.isDesignBundle) { csFolderVal.textContent = ws.name ? `${ws.name} (${ws.path})` : ws.path; csFolderVal.title = ws.path; return; }
    } catch {}
    csFolderVal.textContent = 'Auto-create folder on start';
  }
  async function addCreateFiles(files) {
    for (const f of files || []) {
      if (st.createFiles.length >= 8) break;
      if (attachBridge?.add) {
        try { const r = await attachBridge.add(f.name, await f.arrayBuffer()); if (r?.ok) st.createFiles.push({ name: r.name, path: r.path, image: r.image === true }); } catch {}
      }
    }
    renderCreateFiles();
  }

  async function openFile(relPath, opts = {}) {
    if (!relPath) return;
    setMiddleView('canvas');
    st.activePath = relPath;
    st.viewMode = opts.mode || (isRenderable(relPath) ? 'preview' : 'code');
    st.reloadNonce++;
    closePinPopover();
    const isMedia = /\.(?:pdf|mp4|webm|gif|png|jpe?g|webp)$/i.test(relPath);
    if (!isMedia && shell?.readFile) {
      const r = await shell.readFile(relPath).catch(() => null);
      st.fileContent = r?.ok ? r.content : '';
      st.tweaks = r?.ok ? r.tweaks : null;
      st.liveTokens = st.tweaks?.block?.tokens ? { ...st.tweaks.block.tokens } : {};
    } else {
      st.fileContent = '';
      st.tweaks = null;
      st.liveTokens = {};
    }
    renderSidebar();
    renderCanvas();
  }

  async function refreshState(forceReload = false) {
    if (!shell?.state) return;
    try {
      const s = await shell.state();
      if (!s) return;
      st.root = s.root || null;
      st.files = Array.isArray(s.files) ? s.files : [];
      st.entries = Array.isArray(s.entries) ? s.entries : [];
      st.designMd = s.designMd || null;
      st.brandRefs = Array.isArray(s.brandRefs) ? s.brandRefs : st.brandRefs;
      st.examples = Array.isArray(s.examples) ? s.examples : st.examples;

      const exists = st.activePath && st.files.some((f) => f.path === st.activePath);
      if (!exists) {
        const next = st.entries[0] || st.files.find((f) => isRenderable(f.path))?.path || (st.designMd ? 'DESIGN.md' : '');
        if (next) return await openFile(next);
        st.activePath = '';
        st.fileContent = '';
        st.tweaks = null;
        st.liveTokens = {};
      } else if (forceReload && st.activePath) {
        return await openFile(st.activePath, { mode: st.viewMode });
      }
      renderSidebar();
      renderCanvas();
    } catch {}
  }

  // Event wiring
  const ensureNamedProject = async (baseName) => {
    const p = window.zenith?.projects;
    if (!p?.create) return;
    for (let i = 1; i < 50; i++) if ((await p.create(i === 1 ? baseName : `${baseName} ${i}`).catch(() => null))?.ok) break;
  };

  q('dsNewProjBtn').addEventListener('click', async () => {
    await ensureNamedProject('Design');
    st.activePath = '';
    st.pins = [];
    await refreshState();
    showToast('New design workspace created');
  });
  q('dsRefreshFilesBtn').addEventListener('click', () => refreshState(true));
  dmCard.addEventListener('click', () => openFile('DESIGN.md', { mode: 'code' }));
  fileListEl.addEventListener('click', (e) => {
    const row = e.target.closest('.ds-file-row');
    if (row?.dataset.path) openFile(row.dataset.path);
  });
  pvTabs.addEventListener('click', (e) => {
    const tab = e.target.closest('.ds-pv-tab');
    if (tab?.dataset.path) openFile(tab.dataset.path);
  });

  actExamples.addEventListener('click', () => setMiddleView(st.middleView === 'examples' ? 'canvas' : 'examples'));
  actBrands.addEventListener('click', () => setMiddleView(st.middleView === 'brands' ? 'canvas' : 'brands'));
  actMySys.addEventListener('click', () => { st.editingDesign = null; setMiddleView(st.middleView === 'my-systems' ? 'canvas' : 'my-systems'); });
  actNewSys.addEventListener('click', () => setMiddleView(st.middleView === 'create-system' ? 'canvas' : 'create-system'));
  q('dsStartExamples').addEventListener('click', () => setMiddleView('examples'));
  q('dsStartBrands').addEventListener('click', () => setMiddleView('brands'));
  q('dsStartNewSys').addEventListener('click', () => setMiddleView('create-system'));
  q('dsStartMySys').addEventListener('click', () => setMiddleView('my-systems'));
  q('dsExBackBtn').addEventListener('click', () => setMiddleView('canvas'));
  q('dsBrBackBtn').addEventListener('click', () => setMiddleView('canvas'));
  q('dsMsBackBtn').addEventListener('click', () => { st.editingDesign = null; setMiddleView('canvas'); });
  q('dsMsNewBtn').addEventListener('click', () => setMiddleView('create-system'));
  q('dsCsBackBtn').addEventListener('click', () => setMiddleView('canvas'));
  q('dsCsCancelBtn').addEventListener('click', () => setMiddleView('canvas'));

  brSearch.addEventListener('input', renderBrands);
  brBody.addEventListener('click', async (e) => {
    const applyBtn = e.target.closest('[data-apply-brand]');
    if (applyBtn && shell?.applyBrandRef) {
      const r = await shell.applyBrandRef({ slug: applyBtn.dataset.applyBrand }).catch(() => null);
      if (r?.ok) {
        showToast(`Applied ${r.brand} DESIGN.md`);
        setMiddleView('canvas');
        await refreshState();
        await openFile('DESIGN.md', { mode: 'code' });
      }
      return;
    }
    const chatBtn = e.target.closest('[data-chat-brand]');
    if (chatBtn) {
      const slug = chatBtn.dataset.chatBrand;
      setMiddleView('canvas');
      draftChat(`Load \`skill({ name: "brand:${slug}" })\` and design a `);
    }
  });

  exBody.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-load-example]');
    if (!btn || !shell?.loadExample) return;
    const r = await shell.loadExample({ id: btn.dataset.loadExample }).catch(() => null);
    if (r?.ok) {
      st.pins = [];
      st.activePath = '';
      setMiddleView('canvas');
      await refreshState();
      if (r.pack?.prompt) draftChat(r.pack.prompt);
      showToast(`Loaded ${r.pack?.name || 'example'} workspace (${(r.copied || []).length} files)`);
    }
  });

  // Toolbar controls
  modePreviewBtn.addEventListener('click', () => { st.viewMode = 'preview'; renderCanvas(); });
  modeCodeBtn.addEventListener('click', () => { st.viewMode = 'code'; renderCanvas(); });
  previewPane.querySelectorAll('.ds-seg-btn[data-vp]').forEach((b) => {
    b.addEventListener('click', () => { st.viewport = b.dataset.vp; syncToolbar(); });
  });
  zoomBtn.addEventListener('click', () => { st.zoomIdx = (st.zoomIdx + 1) % ZOOMS.length; syncToolbar(); });
  commentBtn.addEventListener('click', () => {
    st.commentMode = !st.commentMode;
    if (!st.commentMode) closePinPopover();
    postToIframe({ type: 'codesign:mode', mode: st.commentMode ? 'comment' : 'default' });
    syncToolbar();
  });
  tweaksBtn.addEventListener('click', () => { st.tweaksOpen = !st.tweaksOpen; renderCanvas(); });
  q('dsTwCloseBtn').addEventListener('click', () => { st.tweaksOpen = false; renderCanvas(); });
  q('dsTwResetBtn').addEventListener('click', () => {
    if (st.tweaks?.block?.tokens) {
      st.liveTokens = { ...st.tweaks.block.tokens };
      renderTweaksDrawer();
      pushLiveTokens();
      showToast('Tweaks reset');
    }
  });
  q('dsTwSaveBtn').addEventListener('click', async () => {
    if (!shell?.saveTweaks || !st.activePath) return;
    const r = await shell.saveTweaks({ path: st.activePath, tokens: st.liveTokens }).catch(() => null);
    if (r?.ok) {
      if (st.tweaks?.block) st.tweaks.block.tokens = { ...r.tokens };
      if (r.controls) st.tweaks.controls = r.controls;
      showToast('Saved tweaks to source');
    } else {
      showToast(r?.error || 'Could not save tweaks');
    }
  });

  uiKitBtn.addEventListener('click', () => {
    const p = st.activePath || 'App.jsx';
    sendChat(
      `Decompose ${p} into a UI Kit`,
      `Read \`${p}\` (and \`DESIGN.md\` if present) and call \`decompose_to_ui_kit\` to emit a clean, typed \`ui_kits/<slug>/\` handoff bundle (index.html, components/*.tsx, tokens.css, manifest.json, README.md) matching the design's exact palette, spacing, and components.`,
      [],
    );
  });

  verifyBtn.addEventListener('click', async () => {
    if (!shell?.validate || !st.activePath) return;
    verifyBtn.textContent = 'Checking…';
    const r = await shell.validate(st.activePath).catch(() => null);
    verifyBtn.textContent = 'Verify';
    if (!r) return;
    const errs = (r.errors || []).length;
    const warns = (r.warnings || []).length;
    showToast(errs === 0 ? `Verified OK${warns ? ` (${warns} layout advice)` : ''}` : `${errs} error(s) found`);
    if (errs > 0) {
      st.lastError = r.errors.map((x) => x.message).join(' | ');
      errTxt.textContent = st.lastError;
      errBanner.hidden = false;
    }
  });

  exportBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = exportMenu.hidden;
    exportMenu.hidden = !open;
    exportBtn.setAttribute('aria-expanded', String(open));
  });
  exportMenu.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-fmt]');
    if (!btn || !shell?.exportArtifact) return;
    exportMenu.hidden = true;
    exportBtn.setAttribute('aria-expanded', 'false');
    const fmt = btn.dataset.fmt;
    showToast(`Exporting ${fmt.toUpperCase()}…`);
    const vp = st.viewport === 'mobile' ? { width: 390, height: 844 } : st.viewport === 'tablet' ? { width: 768, height: 1024 } : { width: 1280, height: 800 };
    const r = await shell.exportArtifact({ path: st.activePath || 'App.jsx', format: fmt, viewport: vp }).catch(() => null);
    if (r?.ok) showToast(`Exported ${fmt.toUpperCase()} (${Math.max(1, Math.round((r.bytes || 0) / 1024))} KB)`);
    else if (!r?.cancelled) showToast(r?.error || 'Export failed');
  });
  document.addEventListener('click', () => { if (!exportMenu.hidden) { exportMenu.hidden = true; exportBtn.setAttribute('aria-expanded', 'false'); } });

  reloadBtn.addEventListener('click', () => {
    st.reloadNonce++;
    if (st.activePath) openFile(st.activePath, { mode: st.viewMode });
  });
  fullscreenBtn.addEventListener('click', () => setFullscreen(!st.fullscreen));

  // Pins popover & tray buttons
  q('dsPinPopClose').addEventListener('click', closePinPopover);
  q('dsPinPopCancel').addEventListener('click', closePinPopover);
  q('dsPinPopAdd').addEventListener('click', commitPin);
  pinPopInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitPin(); } });
  pinsListEl.addEventListener('click', (e) => {
    const del = e.target.closest('[data-pin-del]');
    if (del) { st.pins.splice(Number(del.dataset.pinDel), 1); renderPinsTray(); return; }
    const item = e.target.closest('[data-pin-idx]');
    if (item) {
      const p = st.pins[Number(item.dataset.pinIdx)];
      if (p) postToIframe({ type: 'codesign:highlight', selector: p.selector });
    }
  });
  pinLayer.addEventListener('click', (e) => {
    const mk = e.target.closest('[data-pin-jump]');
    if (mk) {
      const p = st.pins[Number(mk.dataset.pinJump)];
      if (p) postToIframe({ type: 'codesign:highlight', selector: p.selector });
    }
  });
  q('dsPinsClearBtn').addEventListener('click', () => { st.pins = []; renderPinsTray(); });
  q('dsPinsSendBtn').addEventListener('click', sendPinsToChat);

  // Runtime error banner
  q('dsErrCloseBtn').addEventListener('click', () => { errBanner.hidden = true; });
  q('dsErrFixBtn').addEventListener('click', () => {
    if (!st.lastError) return;
    sendChat(`Fix preview error in ${st.activePath}`, `Fix this runtime/verification error in \`${st.activePath}\`:\n\n${st.lastError}\n\nVerify with \`preview\` and \`done\`.`, []);
  });

  // Create system form
  csFilesEl.addEventListener('click', (e) => { const b = e.target.closest('button[data-rm]'); if (b) { st.createFiles.splice(Number(b.dataset.rm), 1); renderCreateFiles(); } });
  csDrop.addEventListener('click', () => { csFilePick.value = ''; csFilePick.click(); });
  csFilePick.addEventListener('change', () => addCreateFiles([...csFilePick.files]));
  for (const ev of ['dragenter', 'dragover']) csDrop.addEventListener(ev, (e) => { e.preventDefault(); csDrop.dataset.over = '1'; });
  csDrop.addEventListener('dragleave', () => { delete csDrop.dataset.over; });
  csDrop.addEventListener('drop', (e) => { e.preventDefault(); delete csDrop.dataset.over; if (e.dataTransfer?.files?.length) addCreateFiles([...e.dataTransfer.files]); });
  q('dsCsNewFolder')?.addEventListener('click', async () => { await ensureNamedProject(csNameInp.value.trim() || 'Design System'); refreshCreateFolder(); refreshState(); });
  q('dsCsPickFolder')?.addEventListener('click', async () => { try { if (window.zenith?.projects?.browse) await window.zenith.projects.browse(csNameInp.value.trim() || undefined); else await window.zenith?.workspace?.pick?.(); } catch {} refreshCreateFolder(); });
  csForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const sysName = csNameInp.value.trim() || 'Untitled Design System';
    const customInstr = csInstrInp.value.trim();
    const attached = st.createFiles.slice();
    try {
      const ws = await window.zenith?.workspace?.get(), p = window.zenith?.projects;
      if (ws?.isDesignBundle) { await ensureNamedProject(sysName); await refreshCreateFolder(); }
      else if (!ws?.path && p?.ensure) { await p.ensure(sysName); await refreshCreateFolder(); }
    } catch {}
    const { shown, prompt } = W().call('ui.ds.create_prompt', { name: sysName, instr: customInstr, files: attached.map((f) => f.name) });
    csNameInp.value = csInstrInp.value = '';
    st.createFiles = [];
    renderCreateFiles();
    setMiddleView('canvas');
    sendChat(shown, prompt, attached);
  });

  // Iframe postMessage & keyboard Escape
  pvIframe.addEventListener('load', () => {
    if (st.commentMode) postToIframe({ type: 'codesign:mode', mode: 'comment' });
    if (st.pins.length) postToIframe({ type: 'codesign:watch-rects', selectors: st.pins.map((p) => p.selector) });
    if (Object.keys(st.liveTokens).length) pushLiveTokens();
  });

  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'ELEMENT_SELECTED' && st.commentMode) {
      openPinPopover(d);
    } else if (d.type === 'ELEMENT_RECTS' && Array.isArray(d.entries)) {
      for (const ent of d.entries) st.pinRects.set(ent.selector, ent.rect);
      renderPinMarkers();
    } else if (d.type === 'IFRAME_ERROR' && d.message) {
      st.lastError = String(d.message);
      errTxt.textContent = st.lastError;
      errBanner.hidden = false;
    } else if (d.type === 'PREVIEW_ESCAPE') {
      if (!pinPopover.hidden) closePinPopover();
      else if (st.fullscreen) setFullscreen(false);
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || st.activeStudio !== 'design') return;
    if (!exportMenu.hidden) { exportMenu.hidden = true; exportBtn.setAttribute('aria-expanded', 'false'); }
    else if (!pinPopover.hidden) closePinPopover();
    else if (st.fullscreen) setFullscreen(false);
  });

  // IPC events
  designLib?.onChange?.(() => { if (st.activeStudio === 'design' && st.middleView === 'my-systems') loadCustomDesigns().then(renderMySystems); });
  shell?.onFilesChanged?.(() => { if (st.activeStudio === 'design') refreshState(true); });
  shell?.onPreview?.((ev) => { if (st.activeStudio === 'design' && ev?.path) openFile(ev.path); });
  window.zenith?.workspace?.onChange?.(() => { st.activePath = ''; st.pins = []; refreshCreateFolder(); if (st.activeStudio === 'design') refreshState(); });

  document.addEventListener('zenith-studio-change', (e) => {
    st.activeStudio = e?.detail?.id || 'base';
    const on = st.activeStudio === 'design';
    compBoard.setAttribute('aria-hidden', String(!on));
    compBoard.inert = !on;
    previewPane.setAttribute('aria-hidden', String(!on));
    previewPane.inert = !on;
    if (on) {
      appEl?.removeAttribute('data-managers');
      appEl?.removeAttribute('data-managers-studio');
      appEl?.removeAttribute('data-browser');
      refreshState();
    } else if (st.fullscreen) {
      setFullscreen(false);
    }
  });

  window.ZDESIGNSTUDIO = { refresh: refreshState, openFile, setMiddleView, state: () => ({ ...st }) };
  renderSidebar();
  renderCanvas();
})();
