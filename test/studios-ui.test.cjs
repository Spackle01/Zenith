'use strict';
require('./tmpclean.cjs');

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const OUT_DIR = 'C:\\Users\\pick_\\.gemini\\antigravity\\brain\\a5591885-a200-4f65-9fdc-63a29c0e2aea\\scratch';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-studios-ui-'));
app.setPath('userData', path.join(tmp, 'userData'));

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { console.log('  ok   ', name); pass++; }
  else { console.error('  FAIL ', name, detail || ''); fail++; }
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    show: true,
    frame: false,
    backgroundColor: '#070707',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  });

  await win.loadFile(path.join(__dirname, '..', 'app', 'renderer', 'index.html'));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await sleep(250);

  // 1. Measure closed state
  const closed = await win.webContents.executeJavaScript(`(() => {
    const sw = document.getElementById('studioSw');
    const btn = document.getElementById('btnStudios');
    const tray = document.getElementById('studioTray');
    const lbl = document.getElementById('studioCurrentLabel');
    const r = sw.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    return {
      open: sw.dataset.open,
      expanded: btn.getAttribute('aria-expanded'),
      label: lbl ? lbl.textContent : '',
      swRect: { left: r.left, right: r.right, width: r.width },
      btnRect: { left: br.left, right: br.right, width: br.width },
      trayWidth: tray.getBoundingClientRect().width,
    };
  })()`);

  check('collapsed Studios pill shows Base Studio initially',
    closed.open === '0' && closed.expanded === 'false' && closed.label === 'Base Studio' && closed.trayWidth === 0,
    closed);

  // 2. Click #btnStudios -> expands to the left cleanly
  await win.webContents.executeJavaScript(`document.getElementById('btnStudios').click();`);
  await sleep(460);

  const opened = await win.webContents.executeJavaScript(`(() => {
    const sw = document.getElementById('studioSw');
    const btn = document.getElementById('btnStudios');
    const tray = document.getElementById('studioTray');
    const scroll = document.getElementById('studioScroll');
    const veilL = tray.querySelector('.studio-veil[data-side="left"]');
    const veilR = tray.querySelector('.studio-veil[data-side="right"]');
    const opts = [...document.querySelectorAll('.studio-opt')].map((el) => el.textContent.trim());
    const swRect = sw.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const sideNavRect = document.querySelector('.side-nav').getBoundingClientRect();
    const scrollCS = getComputedStyle(scroll);
    return {
      open: sw.dataset.open,
      expanded: btn.getAttribute('aria-expanded'),
      opts,
      swRect: { left: swRect.left, right: swRect.right, width: swRect.width },
      btnRect: { left: btnRect.left, right: btnRect.right, width: btnRect.width },
      clearOfSideNav: swRect.left >= sideNavRect.right + 8,
      trayWidth: tray.getBoundingClientRect().width,
      overflows: scroll.scrollWidth > scroll.clientWidth + 40,
      scrollWidth: scroll.scrollWidth,
      clientWidth: scroll.clientWidth,
      veilLHidden: veilL.hidden,
      veilRHidden: veilR.hidden,
      kr: veilR.style.getPropertyValue('--k'),
      sr: scrollCS.getPropertyValue('--sr').trim(),
      veilRFirstStripBlur: veilR.querySelector('i') ? veilR.querySelector('i').style.backdropFilter : '',
    };
  })()`);

  if (fs.existsSync(OUT_DIR)) {
    fs.writeFileSync(path.join(OUT_DIR, 'studios_open.png'), (await win.capturePage()).toPNG());
  }

  check('clicking #btnStudios expands to the left while keeping right edge anchored',
    opened.open === '1'
      && opened.expanded === 'true'
      && opened.trayWidth > 160
      && opened.swRect.left < closed.swRect.left - 120
      && Math.abs(opened.swRect.right - closed.swRect.right) < 4
      && Math.abs(opened.btnRect.right - closed.btnRect.right) < 4
      && opened.clearOfSideNav,
    { closed, opened });

  check('studios list has the 6 expected options (with Content Studio) and overflows for horizontal scroll',
    JSON.stringify(opened.opts) === JSON.stringify(['Base Studio', 'Design Studio', 'Content Studio', '3D Studio', 'Trader', 'Automation'])
      && opened.overflows
      && !opened.veilRHidden
      && Number(opened.kr) > 0.9
      && parseFloat(opened.sr) >= 18
      && opened.veilRFirstStripBlur.includes('blur('),
    opened);

  // 3. Scroll sideways via vertical mouse wheel and verify both front and back blur out
  const midScroll = await win.webContents.executeJavaScript(`(async () => {
    const scroll = document.getElementById('studioScroll');
    const tray = document.getElementById('studioTray');
    const veilL = tray.querySelector('.studio-veil[data-side="left"]');
    const veilR = tray.querySelector('.studio-veil[data-side="right"]');
    scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: 95, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 60));
    const cs = getComputedStyle(scroll);
    return {
      scrollLeft: scroll.scrollLeft,
      maxScroll: scroll.scrollWidth - scroll.clientWidth,
      veilLHidden: veilL.hidden,
      veilRHidden: veilR.hidden,
      kl: parseFloat(veilL.style.getPropertyValue('--k') || '0'),
      kr: parseFloat(veilR.style.getPropertyValue('--k') || '0'),
      sl: parseFloat(cs.getPropertyValue('--sl') || '0'),
      sr: parseFloat(cs.getPropertyValue('--sr') || '0'),
      maskImage: cs.webkitMaskImage || cs.maskImage,
      leftBlur: veilL.querySelector('i') ? veilL.querySelector('i').style.backdropFilter : '',
      rightBlur: veilR.querySelector('i') ? veilR.querySelector('i').style.backdropFilter : '',
    };
  })()`);

  if (fs.existsSync(OUT_DIR)) {
    fs.writeFileSync(path.join(OUT_DIR, 'studios_scrolled.png'), (await win.capturePage()).toPNG());
  }

  check('sideways wheel scroll moves list horizontally and blurs both front and back edges',
    midScroll.scrollLeft > 40
      && midScroll.scrollLeft < midScroll.maxScroll - 10
      && !midScroll.veilLHidden
      && !midScroll.veilRHidden
      && midScroll.kl >= 0.9
      && midScroll.kr >= 0.9
      && midScroll.sl >= 18
      && midScroll.sr >= 18
      && midScroll.maskImage.includes('linear-gradient')
      && midScroll.leftBlur.includes('blur(')
      && midScroll.rightBlur.includes('blur('),
    midScroll);

  // 4a. Pick Content Studio -> shows placeholder status
  const pickedContent = await win.webContents.executeJavaScript(`(async () => {
    document.querySelector('.studio-opt[data-studio-opt="content"]').click();
    await new Promise((r) => setTimeout(r, 380));
    return {
      studio: document.querySelector('.app').dataset.studio,
      label: document.getElementById('studioCurrentLabel').textContent,
      toastText: document.querySelector('#toasts .toast')?.textContent || '',
    };
  })()`);
  check('selecting Content Studio marks it as placeholder',
    pickedContent.studio === 'content' && pickedContent.label === 'Content Studio' && pickedContent.toastText.includes('placeholder'),
    pickedContent);

  // 4b. Reopen and pick Design Studio -> active real studio, hides orb/subagents/brain/incognito, shows Components + Preview boards
  const picked = await win.webContents.executeJavaScript(`(async () => {
    document.getElementById('btnStudios').click();
    await new Promise((r) => setTimeout(r, 260));
    const opt = document.querySelector('.studio-opt[data-studio-opt="design"]');
    opt.click();
    await new Promise((r) => setTimeout(r, 520));
    const app = document.querySelector('.app');
    const sw = document.getElementById('studioSw');
    const lbl = document.getElementById('studioCurrentLabel');
    const toasts = [...document.querySelectorAll('#toasts .toast')];
    const disp = (sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el).display : 'missing';
    };
    const compRect = document.getElementById('dsCompBoard').getBoundingClientRect();
    const prevRect = document.getElementById('dsPreviewPane').getBoundingClientRect();
    const chatRect = document.querySelector('.panel.chat').getBoundingClientRect();
    return {
      studio: app.dataset.studio,
      openAfterPick: sw.dataset.open,
      label: lbl.textContent,
      trayWidthAfterPick: Math.round(document.getElementById('studioTray').getBoundingClientRect().width),
      toastText: toasts.length ? toasts[toasts.length - 1].textContent : '',
      stageDisplay: disp('#stage'),
      wmDisplay: disp('.wm'),
      brainDisplay: disp('#btnBrain'),
      incogDisplay: disp('#btnIncognito'),
      mgrDisplay: disp('#btnManager'),
      agentsBtnDisplay: disp('#btnAgents'),
      compVisible: compRect.width > 180 && compRect.height > 200,
      prevVisible: prevRect.width > 300 && prevRect.height > 200,
      noOverlap: compRect.right <= prevRect.left + 2 && prevRect.right <= chatRect.left + 2,
      prevBg: getComputedStyle(document.getElementById('dsPreviewPane')).backgroundColor,
    };
  })()`);

  if (fs.existsSync(OUT_DIR)) {
    fs.writeFileSync(path.join(OUT_DIR, 'design_studio.png'), (await win.capturePage()).toPNG());
  }

  check('selecting Design Studio activates real studio, hides orb/subagents/brain/incognito, shows Components & Preview boards cleanly',
    picked.studio === 'design'
      && picked.openAfterPick === '0'
      && picked.label === 'Design Studio'
      && picked.trayWidthAfterPick === 0
      && picked.toastText.includes('Design Studio')
      && picked.toastText.includes('active')
      && picked.stageDisplay === 'none'
      && picked.wmDisplay === 'none'
      && picked.brainDisplay === 'none'
      && picked.incogDisplay === 'none'
      && picked.mgrDisplay === 'none'
      && picked.agentsBtnDisplay === 'none'
      && picked.compVisible
      && picked.prevVisible
      && picked.noOverlap,
    picked);

  // 4c. Brand Engine removed, Your Design Systems & Create Design System middle windows work cleanly
  const dsViews = await win.webContents.executeJavaScript(`(async () => {
    const noBrand = !document.getElementById('dsActBrand') && !document.getElementById('dsBrandBox');
    document.getElementById('dsActMySystems').click();
    await new Promise((r) => setTimeout(r, 260));
    const mySysMiddle = document.getElementById('dsPreviewPane').dataset.middle;
    const mySysVisible = getComputedStyle(document.getElementById('dsMySystemsView')).visibility === 'visible';
    return { noBrand, mySysMiddle, mySysVisible };
  })()`);

  if (fs.existsSync(OUT_DIR)) {
    fs.writeFileSync(path.join(OUT_DIR, 'design_studio_mysystems.png'), (await win.capturePage()).toPNG());
  }

  const csViewRes = await win.webContents.executeJavaScript(`(async () => {
    document.getElementById('dsActNewSys').click();
    await new Promise((r) => setTimeout(r, 280));
    const pane = document.getElementById('dsPreviewPane');
    const view = document.getElementById('dsCreateView');
    const hasFields = Boolean(document.getElementById('dsCsName'))
      && Boolean(document.getElementById('dsCsDrop'))
      && Boolean(document.getElementById('dsCsInstructions'))
      && Boolean(document.getElementById('dsCsNewFolder'))
      && Boolean(document.getElementById('dsCsPickFolder'))
      && Boolean(document.getElementById('dsCsStartBtn'));
    return {
      middle: pane.dataset.middle,
      visible: getComputedStyle(view).visibility === 'visible',
      hasFields,
    };
  })()`);

  if (fs.existsSync(OUT_DIR)) {
    fs.writeFileSync(path.join(OUT_DIR, 'design_studio_create.png'), (await win.capturePage()).toPNG());
  }

  const sentRes = await win.webContents.executeJavaScript(`(async () => {
    let sent = null;
    document.addEventListener('zenith-send', (e) => { sent = e.detail; }, { once: true });
    document.getElementById('dsCsName').value = 'Monolith UI';
    document.getElementById('dsCsInstructions').value = 'Strictly monochrome, zero outlines, 10px radii';
    document.getElementById('dsCsStartBtn').click();
    await new Promise((r) => setTimeout(r, 120));
    return {
      middleAfter: document.getElementById('dsPreviewPane').dataset.middle,
      sentText: sent ? sent.text : '',
      sentRawHasName: Boolean(sent && sent.rawPrompt && sent.rawPrompt.includes('Monolith UI')),
      sentRawHasInstr: Boolean(sent && sent.rawPrompt && sent.rawPrompt.includes('Strictly monochrome, zero outlines, 10px radii')),
    };
  })()`);

  check('Brand Engine is removed and Your Design Systems opens in middle',
    dsViews.noBrand && dsViews.mySysMiddle === 'my-systems' && dsViews.mySysVisible,
    dsViews);

  check('Create Design System opens in middle with Name, Files dropzone, Custom instructions and Start Creating auto-dispatches',
    csViewRes.middle === 'create-system' && csViewRes.visible && csViewRes.hasFields
      && sentRes.middleAfter === 'canvas' && sentRes.sentRawHasName && sentRes.sentRawHasInstr,
    { csViewRes, sentRes });

  // 4d. Design Studio commands filter out subagents/brain/managers AND viewport numbers are gone
  const cmdFilterRes = await win.webContents.executeJavaScript(`(async () => {
    const vpCount = document.querySelectorAll('[data-vp]').length;
    const inp = document.querySelector('.pb-input');
    const typeAndRead = async (val) => {
      inp.focus();
      inp.value = val;
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));
      return [...document.querySelectorAll('.pb-menu .pb-row-name')].map((n) => n.textContent.trim());
    };
    const modeOpts = await typeAndRead('/mode ');
    const slashOpts = await typeAndRead('/');
    const atOpts = await typeAndRead('@');
    inp.value = '';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return { vpCount, modeOpts, slashOpts, atOpts };
  })()`);

  check('Design Studio hides viewport pills and removes team/subagents/brain/managers from slash & @ menus',
    cmdFilterRes.vpCount === 0
      && !cmdFilterRes.modeOpts.includes('team')
      && !cmdFilterRes.modeOpts.includes('agent')
      && !cmdFilterRes.modeOpts.includes('brain on')
      && cmdFilterRes.modeOpts.includes('turbo')
      && cmdFilterRes.modeOpts.includes('ask')
      && !cmdFilterRes.slashOpts.includes('/managers')
      && !cmdFilterRes.atOpts.includes('Swarm')
      && !cmdFilterRes.atOpts.includes('Memory'),
    cmdFilterRes);

  // 4e. Empty-chat 4 colored creation format buttons (Slides, Website, Animation, Document) + Create folder option
  const modeBarCheck = await win.webContents.executeJavaScript(`(async () => {
    const bar = document.getElementById('chatModes');
    const btns = [...bar.querySelectorAll('.cm-btn')];
    const styles = btns.map((b) => ({
      format: b.dataset.format,
      label: b.querySelector('.cm-lbl').textContent.trim(),
      cm: b.style.getPropertyValue('--cm').trim(),
      icoColor: getComputedStyle(b.querySelector('.cm-ico')).color,
      rect: { h: Math.round(b.getBoundingClientRect().height), w: Math.round(b.getBoundingClientRect().width) },
    }));
    const visibleEmpty = getComputedStyle(bar).visibility === 'visible' && Number(getComputedStyle(bar).opacity) > 0.9;
    // Click Slides (orange) & verify selection + symbol-only background + placeholder update
    btns[0].click();
    await new Promise((r) => setTimeout(r, 40));
    const slidesSelected = btns[0].getAttribute('aria-pressed') === 'true';
    const outerTransparent = getComputedStyle(btns[0]).backgroundColor === 'rgba(0, 0, 0, 0)';
    const placeholder = document.querySelector('.pb-input').placeholder;

    // Adding a chat message hides the empty-chat modes cleanly; New chat brings them back
    const log = document.getElementById('log');
    const dummy = document.createElement('div');
    dummy.className = 'msg me';
    dummy.textContent = 'hello';
    log.appendChild(dummy);
    await new Promise((r) => setTimeout(r, 320));
    const csHide = getComputedStyle(bar);
    const hiddenWithMsg = csHide.visibility === 'hidden' && csHide.pointerEvents === 'none';
    document.getElementById('btnNewChat').click();
    await new Promise((r) => setTimeout(r, 300));
    const visibleAfterNew = getComputedStyle(bar).visibility === 'visible';
    const hasFolderPick = Boolean(document.getElementById('dsCsPickFolder')) && Boolean(document.getElementById('dsCsFolderVal'));
    return { styles, visibleEmpty, slidesSelected, outerTransparent, placeholder, hiddenWithMsg, visibleAfterNew, hasFolderPick };
  })()`);

  check('empty chat displays 4 colored format symbol buttons above composer and hides when messages appear',
    modeBarCheck.styles.length === 4
      && modeBarCheck.styles.map((s) => s.format).join(',') === 'slides,website,animation,document'
      && modeBarCheck.styles.every((s) => s.rect.h >= 72 && s.rect.w >= 72 && s.cm)
      && new Set(modeBarCheck.styles.map((s) => s.icoColor)).size === 4
      && modeBarCheck.visibleEmpty
      && modeBarCheck.slidesSelected
      && modeBarCheck.outerTransparent
      && modeBarCheck.placeholder.toLowerCase().includes('slide')
      && modeBarCheck.hiddenWithMsg
      && modeBarCheck.visibleAfterNew
      && modeBarCheck.hasFolderPick,
    modeBarCheck);

  // 4f. Top-right preview toolbar removed & curved left-panel collapse button works smoothly
  const collapseCheckBefore = await win.webContents.executeJavaScript(`(() => {
    // Ensure clean expanded starting state even if persisted in localStorage
    if (window.ZPANEL && window.ZPANEL.isCollapsed()) window.ZPANEL.setCollapsed(false);
    const noTopRightBtns = !document.querySelector('.ds-pv-seg')
      && !document.querySelector('.ds-pv-subbar')
      && !document.getElementById('dsPvInspectBtn')
      && !document.getElementById('dsPvTweaksBtn')
      && !document.getElementById('dsPvReload')
      && !document.getElementById('dsPvAuditBadge');
    const tab = document.getElementById('btnCollapseFiles');
    const files = document.querySelector('.panel.files');
    const pv = document.getElementById('dsPreviewPane');
    const tr = tab.getBoundingClientRect();
    const fr = files.getBoundingClientRect();
    const pr = pv.getBoundingClientRect();
    return {
      noTopRightBtns,
      hasEarSvg: Boolean(tab.querySelector('.files-edge-ear path')),
      centeredY: Math.abs((tr.top + tr.height / 2) - (fr.top + fr.height / 2)) < 4,
      atSeam: Math.abs(tr.left - fr.right) <= 2,
      initialPanelW: Math.round(fr.width),
      initialPvW: Math.round(pr.width),
      expandedAttr: tab.getAttribute('aria-expanded'),
    };
  })()`);

  const collapsedState = await win.webContents.executeJavaScript(`(async () => {
    document.getElementById('btnCollapseFiles').click();
    await new Promise((r) => setTimeout(r, 420));
    const tab = document.getElementById('btnCollapseFiles');
    const files = document.querySelector('.panel.files');
    const pv = document.getElementById('dsPreviewPane');
    const fr = files.getBoundingClientRect();
    const pr = pv.getBoundingClientRect();
    const tr = tab.getBoundingClientRect();
    return {
      dataAttr: document.querySelector('.app').dataset.filesCollapsed,
      collapsedW: Math.round(fr.width),
      expandedPvLeft: Math.round(pr.left),
      expandedPvW: Math.round(pr.width),
      tabLeft: Math.round(tr.left),
      expandedAttr: tab.getAttribute('aria-expanded'),
    };
  })()`);

  if (fs.existsSync(OUT_DIR)) {
    fs.writeFileSync(path.join(OUT_DIR, 'design_studio_collapsed.png'), (await win.capturePage()).toPNG());
  }

  const restoredState = await win.webContents.executeJavaScript(`(async () => {
    document.getElementById('btnCollapseFiles').click();
    await new Promise((r) => setTimeout(r, 420));
    const files = document.querySelector('.panel.files');
    return {
      dataAttr: document.querySelector('.app').dataset.filesCollapsed || null,
      restoredW: Math.round(files.getBoundingClientRect().width),
      expandedAttr: document.getElementById('btnCollapseFiles').getAttribute('aria-expanded'),
    };
  })()`);

  check('top-right preview buttons removed and curved edge tab collapses/expands left panel smoothly',
    collapseCheckBefore.noTopRightBtns
      && collapseCheckBefore.hasEarSvg
      && collapseCheckBefore.centeredY
      && collapseCheckBefore.atSeam
      && collapseCheckBefore.initialPanelW >= 240
      && collapseCheckBefore.expandedAttr === 'true'
      && collapsedState.dataAttr === '1'
      && collapsedState.collapsedW === 0
      && collapsedState.expandedPvLeft === 0
      && collapsedState.expandedPvW > collapseCheckBefore.initialPvW + 200
      && collapsedState.tabLeft <= 2
      && collapsedState.expandedAttr === 'false'
      && restoredState.dataAttr === null
      && restoredState.restoredW === collapseCheckBefore.initialPanelW
      && restoredState.expandedAttr === 'true',
    { collapseCheckBefore, collapsedState, restoredState });

  // 4g. Showing a preview fills the full Preview Board width instead of splitting with empty state
  const fullStageCheck = await win.webContents.executeJavaScript(`(() => {
    window.ZDESIGNSTUDIO.openComponent({ id: 'test-card', name: 'Test Card', category: 'cards', html: '<div>Preview</div>' });
    const stage = document.getElementById('dsPvStage').getBoundingClientRect();
    const wrap = document.getElementById('dsPvFrameWrap').getBoundingClientRect();
    const emptyStyle = getComputedStyle(document.getElementById('dsPvEmpty'));
    return {
      emptyDisplay: emptyStyle.display,
      stageW: Math.round(stage.width),
      wrapW: Math.round(wrap.width),
      wrapLeft: Math.round(wrap.left),
      stageLeft: Math.round(stage.left),
    };
  })()`);

  check('active preview hides empty state cleanly and takes full Preview Board width',
    fullStageCheck.emptyDisplay === 'none'
      && Math.abs(fullStageCheck.wrapW - fullStageCheck.stageW) <= 1
      && fullStageCheck.wrapLeft === fullStageCheck.stageLeft,
    fullStageCheck);

  // 5. Re-open & check minWidth (980px) clearance + Escape close
  win.setSize(980, 760);
  await sleep(120);
  const narrow = await win.webContents.executeJavaScript(`(async () => {
    document.getElementById('btnStudios').click();
    await new Promise((r) => setTimeout(r, 440));
    const sw = document.getElementById('studioSw');
    const swRect = sw.getBoundingClientRect();
    const sideNavRect = document.querySelector('.side-nav').getBoundingClientRect();
    // Pick back to Base Studio
    document.querySelector('.studio-opt[data-studio-opt="base"]').click();
    await new Promise((r) => setTimeout(r, 420));
    // Reopen and close with Escape
    document.getElementById('btnStudios').click();
    await new Promise((r) => setTimeout(r, 60));
    sw.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 60));
    return {
      clearOfSideNavAt980: swRect.left >= sideNavRect.right + 4,
      backToBase: document.querySelector('.app').dataset.studio === 'base' && document.getElementById('studioCurrentLabel').textContent === 'Base Studio',
      closedOnEscape: sw.dataset.open === '0',
    };
  })()`);

  check('at 980px minWidth stays clear of side-nav, switches back to Base Studio, and closes on Escape',
    narrow.clearOfSideNavAt980 && narrow.backToBase && narrow.closedOnEscape,
    narrow);

  console.log(`\nStudios UI: ${pass} passed, ${fail} failed`);
  win.close();
  app.exit(fail > 0 ? 1 : 0);
});
