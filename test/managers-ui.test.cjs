'use strict';
require('./tmpclean.cjs');

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const OUT_DIR = 'C:\\Users\\pick_\\.gemini\\antigravity\\brain\\a5591885-a200-4f65-9fdc-63a29c0e2aea\\scratch';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-managers-ui-'));
app.setPath('userData', path.join(tmp, 'userData'));

const managers = require('../app/managers.cjs');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { console.log('  ok   ', name); pass++; }
  else { console.error('  FAIL ', name, detail || ''); fail++; }
}

app.whenReady().then(async () => {
  const sampleFile = path.join(tmp, 'brand-rules.md');
  fs.writeFileSync(sampleFile, '# Monochrome Rules\nZero outlines, pure black/white.');

  for (const ch of ['history:list', 'history:get', 'history:search', 'history:save', 'swarm:list', 'swarm:reset', 'projects:list', 'update:state', 'instructions:get', 'git:status', 'browser:state', 'plugins:list', 'designs:list', 'news:list']) {
    ipcMain.handle(ch, () => ch === 'workspace:get' ? { path: tmp, sep: path.sep, home: os.homedir() }
      : ch === 'browser:state' ? { open: false, activeId: '', aiActive: false, tabs: [] }
        : ch === 'projects:list' ? { projects: [], active: '' }
          : ch === 'news:list' ? { items: [] }
            : []);
  }
  ipcMain.handle('workspace:get', () => ({ path: tmp, sep: path.sep, home: os.homedir() }));
  ipcMain.handle('catalog:get', () => ({ api: [], subs: [] }));
  ipcMain.on('theme:set', () => {});
  ipcMain.on('access:set', () => {});

  const broadcast = (ch, p) => { if (win && !win.isDestroyed()) win.webContents.send(ch, p); };
  managers.onChange(() => broadcast('managers:changed', managers.listState()));
  ipcMain.handle('managers:list', () => managers.listState());
  ipcMain.handle('managers:get', (_e, id) => managers.getGraph(id));
  ipcMain.handle('managers:create', (_e, spec) => managers.createManager(spec));
  ipcMain.handle('managers:saveGraph', (_e, id, g) => managers.saveGraph(id, g));
  ipcMain.handle('managers:delete', (_e, id) => managers.deleteManager(id));
  ipcMain.handle('managers:section', (_e, req) => managers.manageSection(req));
  ipcMain.handle('managers:node', (_e, req) => managers.mutateNode(req));
  ipcMain.handle('managers:inspectPath', (_e, p) => managers.inspectPath(p));
  ipcMain.handle('managers:createFile', (_e, spec) => managers.createFile(spec));
  ipcMain.handle('managers:pickPath', () => [managers.inspectPath(sampleFile)]);

  let skillWinRef = null;
  let skillWinCtx = null;
  ipcMain.handle('managers:openSkill', async (_e, req) => {
    const g = managers.getGraph(req.managerId);
    const doc = managers.skillDocRead(req.managerId, req.nodeId);
    if (!doc || !doc.ok) return { ok: false };
    skillWinCtx = { kind: 'skill', managerId: req.managerId, brain: (g && g.preset && g.preset.title) || req.managerId, path: doc.path, edit: true, fresh: false };
    skillWinRef = new BrowserWindow({
      width: 720, height: 640, show: false, frame: false, backgroundColor: '#070707',
      webPreferences: { preload: path.join(__dirname, '..', 'app', 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: false },
    });
    await skillWinRef.loadFile(path.join(__dirname, '..', 'app', 'renderer', 'note.html'), { query: { mode: 'skill' } });
    return { ok: true };
  });
  ipcMain.handle('skillwin:context', () => skillWinCtx);
  ipcMain.handle('skillwin:list', () => (skillWinCtx ? managers.skillDocList(skillWinCtx.managerId) : { ok: false, notes: [], folders: [], groups: [] }));
  ipcMain.handle('skillwin:read', (_e, p) => (skillWinCtx ? managers.skillDocRead(skillWinCtx.managerId, p) : { ok: false }));
  ipcMain.handle('skillwin:write', (_e, doc) => (skillWinCtx ? managers.skillDocWrite(skillWinCtx.managerId, doc) : { ok: false }));
  ipcMain.handle('skillwin:create', (_e, opts) => (skillWinCtx ? managers.skillDocCreate(skillWinCtx.managerId, opts) : { ok: false }));
  ipcMain.handle('skillwin:remove', (_e, p) => (skillWinCtx ? managers.skillDocRemove(skillWinCtx.managerId, p) : { ok: false }));
  ipcMain.on('skillwin:navigate', () => {});
  ipcMain.on('skillwin:flushed', () => { if (skillWinRef && !skillWinRef.isDestroyed()) skillWinRef.close(); });

  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    show: true,
    frame: false,
    backgroundColor: '#070707',
    webPreferences: {
      preload: path.join(__dirname, '..', 'app', 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  });

  await win.loadFile(path.join(__dirname, '..', 'app', 'renderer', 'index.html'));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await sleep(300);

  // 1. Open Managers via #btnManager
  await win.webContents.executeJavaScript(`document.getElementById('btnManager').click();`);
  await sleep(300);

  const listState = await win.webContents.executeJavaScript(`(async () => {
    const app = document.querySelector('.app');
    const pane = document.getElementById('managersPane');
    const chat = document.querySelector('.chat');
    const secs = [...document.querySelectorAll('.mgr-sec')];
    const firstSec = secs[0];
    // Test collapsing first section
    firstSec.querySelector('.mgr-sec-head').click();
    await new Promise((r) => setTimeout(r, 80));
    const collapsedAfterClick = !firstSec.hasAttribute('data-open');
    firstSec.querySelector('.mgr-sec-head').click();
    await new Promise((r) => setTimeout(r, 80));

    const paneRect = pane.getBoundingClientRect();
    const chatRect = chat.getBoundingClientRect();
    const hitInChatMid = document.elementFromPoint(chatRect.left + chatRect.width * 0.5, chatRect.top + chatRect.height * 0.5);
    const firstCard = document.querySelector('.mgr-card');
    const cardClearOfChat = Boolean(firstCard && firstCard.getBoundingClientRect().right <= chatRect.left - 4);

    return {
      appHasManagers: app.hasAttribute('data-managers'),
      paneVisible: getComputedStyle(pane).visibility === 'visible',
      paneZeroOutline: getComputedStyle(pane).outlineStyle === 'none' && getComputedStyle(pane).borderTopStyle === 'none',
      cardClearOfChat,
      chatVisible: getComputedStyle(chat).display !== 'none',
      chatTransparent: getComputedStyle(chat).backgroundColor === 'rgba(0, 0, 0, 0)',
      paneSpansBehindChat: paneRect.right >= chatRect.right - 1,
      hitPassesThroughChat: Boolean(hitInChatMid && pane.contains(hitInChatMid)),
      sectionsCount: secs.length,
      cardsCount: document.querySelectorAll('.mgr-card').length,
      collapsedAfterClick,
    };
  })()`);

  if (fs.existsSync(OUT_DIR)) {
    const img1 = await win.capturePage();
    fs.writeFileSync(path.join(OUT_DIR, 'managers_list_check.png'), img1.toPNG());
  }

  check('clicking #btnManager opens Managers list clear of transparent floating chat',
    listState.appHasManagers && listState.paneVisible && listState.paneZeroOutline && listState.cardClearOfChat && listState.chatVisible && listState.chatTransparent && listState.paneSpansBehindChat && listState.hitPassesThroughChat && listState.sectionsCount >= 4 && listState.cardsCount >= 10 && listState.collapsedAfterClick,
    listState);

  // 2. Create a custom section & new manager, enter ComfyUI Studio, wire a pasted prompt & picked file + space
  const studioState = await win.webContents.executeJavaScript(`(async () => {
    try {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    document.getElementById('mgrBtnNew').click();
    await sleep(60);
    document.getElementById('mgrNewTitle').value = 'QA Specialist';
    document.getElementById('mgrNewUse').value = 'Choose this manager for deep visual and functional QA passes.';
    document.getElementById('mgrNewPrompt').value = 'Run thorough checks across UI states.';
    document.getElementById('mgrNewForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await sleep(350);

    const pane = document.getElementById('managersPane');
    const inStudio = pane.getAttribute('data-studio') === '1';
    const wrap = document.getElementById('mgrCanvasWrap');
    const studioHeadRect = document.querySelector('.mgr-studio-head').getBoundingClientRect();
    const closeBtnRect = document.getElementById('mgrStudioClose').getBoundingClientRect();
    const createBtnRect = document.getElementById('mgrCreateBtn').getBoundingClientRect();
    const singleRowHeader = studioHeadRect.height <= 42 && Math.abs(closeBtnRect.top - createBtnRect.top) < 6;

    // 2a. Fixed + Create button opens small menu and item sticks to mouse until clicked onto canvas
    const countBeforeStick = document.querySelectorAll('#mgrNodes .mgr-node').length;
    document.getElementById('mgrCreateBtn').click();
    await sleep(60);
    const ctxMenu = document.getElementById('mgrCtxMenu');
    const menuOpenedFromCreateBtn = !ctxMenu.hidden;
    ctxMenu.querySelector('[data-act="pick-file"]').click();
    await sleep(120);
    const ghostEl = wrap.querySelector('.mgr-place-ghost');
    const notPlacedYet = document.querySelectorAll('#mgrNodes .mgr-node').length === countBeforeStick;
    const isSticking = Boolean(wrap.hasAttribute('data-placing') && ghostEl && notPlacedYet);
    const wrapRect = wrap.getBoundingClientRect();
    const p1x = wrapRect.left + 140, p1y = wrapRect.top + 180;
    const p2x = wrapRect.left + 260, p2y = wrapRect.top + 240;
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: p1x, clientY: p1y }));
    const tf1 = ghostEl ? ghostEl.style.transform : '';
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: p2x, clientY: p2y }));
    const tf2 = ghostEl ? ghostEl.style.transform : '';
    const ghostFollowsMouse = Boolean(tf1 && tf2 && tf1 !== tf2);
    // Click on canvas to place the sticky file node down
    wrap.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: p2x, clientY: p2y }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: p2x, clientY: p2y }));
    await sleep(140);
    const placedAfterClick = !wrap.hasAttribute('data-placing') && document.querySelectorAll('#mgrNodes .mgr-node').length === countBeforeStick + 1;

    // 2b. Right-clicking canvas opens same small menu at cursor where user can create a New File directly + Space
    const rx = wrapRect.left + 320, ry = wrapRect.top + 200;
    wrap.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rx, clientY: ry }));
    await sleep(60);
    const openedFromRightClick = !ctxMenu.hidden;
    ctxMenu.querySelector('[data-act="new-file"]').click();
    await sleep(60);
    document.getElementById('mgrCtxFileName').value = 'qa-notes.md';
    document.getElementById('mgrCtxFileBody').value = '# QA Notes\\nAlways verify blur.';
    document.getElementById('mgrCtxNewFile').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await sleep(160);

    wrap.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rx + 60, clientY: ry + 40 }));
    await sleep(60);
    ctxMenu.querySelector('[data-act="space"]').click();
    await sleep(100);

    // 2c. Add a Skill node + Sub Skill node, rebuild look (Name + Instruction + Open button + Sub Skills port), and wire Sub Skill -> Skill
    wrap.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rx + 60, clientY: ry - 110 }));
    await sleep(60);
    ctxMenu.querySelector('[data-act="skill"]').click();
    await sleep(100);
    wrap.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rx - 210, clientY: ry + 40 }));
    await sleep(60);
    ctxMenu.querySelector('[data-act="subskill"]').click();
    await sleep(100);

    const skillNodeEl = document.querySelector('#mgrNodes .mgr-node[data-type="skill"]');
    const subSkillNodeEl = document.querySelector('#mgrNodes .mgr-node[data-type="subskill"]');
    const skillNameInp = skillNodeEl && skillNodeEl.querySelector('.mgr-s-title');
    const skillUseInp = skillNodeEl && skillNodeEl.querySelector('.mgr-s-use');
    const openBtnEl = skillNodeEl && skillNodeEl.querySelector('.mgr-s-open');
    const subSkillsPort = skillNodeEl && skillNodeEl.querySelector('.mgr-port[data-dir="in"][data-port="subskills"]');
    const subOutPort = subSkillNodeEl && subSkillNodeEl.querySelector('.mgr-port[data-dir="out"][data-port="out"]');

    let skillRebuiltOk = false;
    let subSkillWiredOk = false;
    if (skillNameInp && skillUseInp && openBtnEl && subSkillsPort && subOutPort) {
      skillNameInp.value = 'Visual System';
      skillNameInp.dispatchEvent(new Event('input', { bubbles: true }));
      skillUseInp.value = 'Main UI & token skill; read sub-skills per rule.';
      skillUseInp.dispatchEvent(new Event('input', { bubbles: true }));
      const subName = subSkillNodeEl.querySelector('.mgr-s-title');
      const subUse = subSkillNodeEl.querySelector('.mgr-s-use');
      subName.value = 'Contrast Check';
      subName.dispatchEvent(new Event('input', { bubbles: true }));
      subUse.value = 'Read whenever checking dark/light text contrast.';
      subUse.dispatchEvent(new Event('input', { bubbles: true }));

      // Drag wire from Sub Skill Output port -> Skill Sub Skills port
      const or = subOutPort.getBoundingClientRect();
      const tr = subSkillsPort.getBoundingClientRect();
      subOutPort.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: or.left + or.width / 2, clientY: or.top + or.height / 2 }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: tr.left + tr.width / 2, clientY: tr.top + tr.height / 2 }));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: tr.left + tr.width / 2, clientY: tr.top + tr.height / 2 }));
      await sleep(160);

      const refreshedSkill = document.querySelector('#mgrNodes .mgr-node[data-type="skill"]');
      subSkillWiredOk = Boolean(refreshedSkill && refreshedSkill.textContent.includes('Sub Skills (1)'));
      skillRebuiltOk = !skillNodeEl.querySelector('.mgr-s-text') && Boolean(openBtnEl);
      refreshedSkill.querySelector('.mgr-s-open').click();
      await sleep(320);
    }
    const noModelOrEffortSelectors = !document.querySelector('.mgr-n-lvl') && !document.querySelector('.mgr-n-eff') && !document.querySelector('.mgr-n-phase');

    const nodes = [...document.querySelectorAll('#mgrNodes .mgr-node')];
    const spaces = [...document.querySelectorAll('#mgrSpaces .mgr-space')];
    const wires = [...document.querySelectorAll('#mgrWires .mgr-wire')];
    const canvasRect = wrap.getBoundingClientRect();
    const chatRect = document.querySelector('.chat').getBoundingClientRect();
    const canvasSpansBehindChat = canvasRect.right >= chatRect.right - 1;
    const hitInChatCanvas = document.elementFromPoint(chatRect.left + chatRect.width * 0.5, chatRect.top + chatRect.height * 0.5);
    const canvasInteractiveBehindChat = Boolean(hitInChatCanvas && pane.contains(hitInChatCanvas));

    // Drag a node rightwards behind the floating chat, then grab & move it while it is behind the chat!
    const targetNode = nodes[0];
    const leftBefore = parseFloat(targetNode.style.left || '0');
    const nr = targetNode.querySelector('.mgr-node-head').getBoundingClientRect();
    const sx = nr.left + 20, sy = nr.top + 10;
    const pushRight = Math.max(120, Math.round(chatRect.left + 120 - sx));
    targetNode.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: sx, clientY: sy }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: sx + pushRight, clientY: sy + 20 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: sx + pushRight, clientY: sy + 20 }));
    await sleep(60);
    const nrAfter = targetNode.querySelector('.mgr-node-head').getBoundingClientRect();
    const grabBehindX = nrAfter.left + 20, grabBehindY = nrAfter.top + 10;
    const hitBehind = document.elementFromPoint(grabBehindX, grabBehindY);
    const nodeReachableBehindChat = Boolean(hitBehind && targetNode.contains(hitBehind));
    const leftBehind = parseFloat(targetNode.style.left || '0');
    targetNode.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: grabBehindX, clientY: grabBehindY }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: grabBehindX - 40, clientY: grabBehindY + 10 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: grabBehindX - 40, clientY: grabBehindY + 10 }));
    await sleep(60);
    const nodeMovedBehindChat = Math.abs(parseFloat(targetNode.style.left || '0') - leftBehind) > 15 && Math.abs(leftBehind - leftBefore) > 20;

    const noBlurOverlay = !document.getElementById('mgrBlurStage') && !document.getElementById('mgrChatBlur') && !document.getElementById('mgrGlBlur');

    // Auto-grow textarea (zero internal scroll) + manual corner scaling on prompt node
    const pCard = document.querySelector('#mgrNodes .mgr-node[data-type="prompt"]');
    const pTa = pCard && pCard.querySelector('.mgr-p-text');
    let autoGrowNoScroll = false, manualScaleOk = false;
    if (pCard && pTa) {
      const beforeTaH = pTa.clientHeight;
      const beforeCardH = pCard.offsetHeight;
      const beforeCardW = pCard.offsetWidth;
      pTa.value = [
        'Line 1: Audit typography contrast across monochrome surfaces.',
        'Line 2: Verify zero borders, outlines, or colored accents appear.',
        'Line 3: Confirm node height expands cleanly as text grows.',
        'Line 4: Never show vertical scrollbars inside node textareas.',
        'Line 5: Drag the bottom-right corner handle to scale wider.',
        'Line 6: Keep output ports and wires locked to node edges.',
      ].join('\\n');
      pTa.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(50);
      const afterTaH = pTa.clientHeight;
      const afterCardH = pCard.offsetHeight;
      const noScrollAfterType = pTa.scrollHeight <= pTa.clientHeight + 2;
      autoGrowNoScroll = afterTaH > beforeTaH + 30 && afterCardH > beforeCardH + 30 && noScrollAfterType;

      const rHandle = pCard.querySelector('.mgr-node-resize');
      if (rHandle) {
        const rr = rHandle.getBoundingClientRect();
        const rx = rr.left + rr.width / 2, ry = rr.top + rr.height / 2;
        rHandle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: rx, clientY: ry }));
        window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: rx + 90, clientY: ry + 55 }));
        window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: rx + 90, clientY: ry + 55 }));
        await sleep(60);
        manualScaleOk = pCard.offsetWidth > beforeCardW + 60 && pCard.offsetHeight >= afterCardH + 30 && pTa.scrollHeight <= pTa.clientHeight + 2;
      }
    }
    const log = document.getElementById('log');
    const sampleUser = document.createElement('div');
    sampleUser.className = 'msg me';
    sampleUser.textContent = 'Connect the brand rules to the skill.';
    const sampleAi = document.createElement('div');
    sampleAi.className = 'msg zen';
    sampleAi.textContent = 'Wired brand-rules.md into New Skill cleanly.';
    log.append(sampleUser, sampleAi);
    await sleep(600);
    const msgHasBg = (el) => {
      const bg = getComputedStyle(el).backgroundColor;
      return Boolean(bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent');
    };
    const messagesHaveSlightBg = document.querySelector('.app').hasAttribute('data-managers-studio') && msgHasBg(sampleUser) && msgHasBg(sampleAi) && getComputedStyle(log).backgroundColor === 'rgba(0, 0, 0, 0)';

    return {
      inStudio,
      singleRowHeader,
      menuOpenedFromCreateBtn,
      isSticking,
      ghostFollowsMouse,
      placedAfterClick,
      openedFromRightClick,
      skillRebuiltOk,
      subSkillWiredOk,
      noModelOrEffortSelectors,
      hasCreatedNewFileNode: nodes.some((n) => n.dataset.type === 'file' && n.textContent.includes('Always verify blur')),
      autoGrowNoScroll,
      manualScaleOk,
      noBlurOverlay,
      messagesHaveSlightBg,
      canvasSpansBehindChat,
      canvasInteractiveBehindChat,
      nodeReachableBehindChat,
      nodeMovedBehindChat,
      nodeCount: nodes.length,
      spaceCount: spaces.length,
      wireCount: wires.length,
      hubHasSelectionUse: document.querySelector('.mgr-n-use')?.value || '',
      hasFileNode: nodes.some((n) => n.dataset.type === 'file' && n.textContent.includes('Monochrome Rules')),
      otherManagersHidden: getComputedStyle(document.querySelector('.mgr-list-view')).visibility === 'hidden',
    };
    } catch (e) { return { error: String(e && (e.stack || e)) }; }
  })()`);

  if (fs.existsSync(OUT_DIR)) {
    const img2 = await win.capturePage();
    fs.writeFileSync(path.join(OUT_DIR, 'managers_studio_check.png'), img2.toPNG());
  }

  let skillWinOk = false;
  if (skillWinRef && !skillWinRef.isDestroyed()) {
    await new Promise((r) => setTimeout(r, 650));
    const swState = await skillWinRef.webContents.executeJavaScript(`(() => {
      const title = document.querySelector('.nw-title')?.value || '';
      const lp = document.querySelector('.lp');
      const treeTxt = document.querySelector('.nw-tree')?.textContent || '';
      return { title, hasEditor: Boolean(lp), treeTxt };
    })()`);
    if (fs.existsSync(OUT_DIR)) {
      const imgSkill = await skillWinRef.capturePage();
      fs.writeFileSync(path.join(OUT_DIR, 'managers_skill_window.png'), imgSkill.toPNG());
    }
    skillWinOk = Boolean(swState.hasEditor && swState.title.includes('Visual System') && swState.treeTxt.includes('Contrast Check'));
    skillWinRef.destroy();
  }

  check('Node Studio: rebuilt Skill & Sub Skill nodes, subskills port, Brain-style Skill window, per-message chat cards, node scaling & auto-grow',
    studioState.inStudio && studioState.otherManagersHidden && studioState.singleRowHeader && studioState.menuOpenedFromCreateBtn && studioState.isSticking && studioState.ghostFollowsMouse && studioState.placedAfterClick && studioState.openedFromRightClick && studioState.skillRebuiltOk && studioState.subSkillWiredOk && skillWinOk && studioState.noModelOrEffortSelectors && studioState.hasCreatedNewFileNode && studioState.autoGrowNoScroll && studioState.manualScaleOk && studioState.noBlurOverlay && studioState.messagesHaveSlightBg && studioState.canvasSpansBehindChat && studioState.canvasInteractiveBehindChat && studioState.nodeReachableBehindChat && studioState.nodeMovedBehindChat && studioState.nodeCount >= 6 && studioState.spaceCount >= 2 && studioState.wireCount >= 5 && studioState.hasFileNode && /deep visual and functional QA/.test(studioState.hubHasSelectionUse),
    { ...studioState, skillWinOk });

  if (fail) { console.error(fail + ' failed'); app.exit(1); }
  else { console.log(pass + ' passed, 0 failed'); app.exit(0); }
});
