'use strict';
require('./tmpclean.cjs');

const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createBrowserController } = require('../app/browser.cjs');
const browserTools = require('../app/harness/browser-tools.cjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-browser-test-'));
const userData = path.join(tmp, 'userData');
const ws = path.join(tmp, 'workspace');
fs.mkdirSync(userData, { recursive: true });
fs.mkdirSync(ws, { recursive: true });
app.setPath('userData', userData);

// Create a rich interactive HTML page inside workspace to exercise open + snapshot + click + type + select + scroll + eval + screenshot
const demoHtml = path.join(ws, 'demo.html');
fs.writeFileSync(demoHtml, `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Demo App</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; padding: 24px; background: #141414; color: #f2f2f2; min-height: 1600px; }
  button, input, select { margin: 8px 6px 8px 0; padding: 8px 12px; border-radius: 8px; border: 0; background: #262626; color: #f2f2f2; font-size: 14px; }
  #out { margin-top: 12px; padding: 10px 12px; border-radius: 8px; background: #1d1d1d; }
</style>
</head>
<body>
  <h1>Zenith Interactive HTML Test</h1>
  <input id="nameIn" type="text" placeholder="Type name here">
  <select id="tierSel">
    <option value="free">Free Tier</option>
    <option value="pro">Pro Tier</option>
  </select>
  <button id="goBtn" type="button">Apply</button>
  <div id="out">Waiting</div>
  <div style="margin-top: 1000px;"><button id="bottomBtn" type="button">Bottom Control</button></div>
  <script>
    const out = document.getElementById('out');
    document.getElementById('goBtn').addEventListener('click', () => {
      const name = document.getElementById('nameIn').value;
      const tier = document.getElementById('tierSel').value;
      out.textContent = 'Applied: ' + name + ' (' + tier + ')';
    });
  </script>
</body>
</html>`);

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { console.log('  ok   ', name); pass++; }
  else { console.error('  FAIL ', name, detail || ''); fail++; }
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    frame: false,
    show: true,
    paintWhenInitiallyHidden: true,
    backgroundColor: '#070707',
    webPreferences: {
      preload: path.join(__dirname, '..', 'app', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const controller = createBrowserController({
    getRoot: () => ws,
    allowedPath: (p) => path.resolve(p).toLowerCase().startsWith(path.resolve(ws).toLowerCase()),
    spillDir: () => path.join(tmp, 'spill'),
    broadcast: (ch, payload) => { if (!win.isDestroyed()) win.webContents.send(ch, payload); },
    getTheme: () => 'dark',
  });
  controller.attachWindow(win);
  browserTools.setHost(controller);

  // Wire minimal IPC channels that preload.cjs + browser.js use
  ipcMain.handle('browser:state', () => controller.state());
  ipcMain.handle('browser:open', (_e, req) => controller.open(req || {}));
  ipcMain.handle('browser:show', () => controller.show());
  ipcMain.handle('browser:hide', () => controller.hide());
  ipcMain.handle('browser:toggle', () => controller.toggle());
  ipcMain.handle('browser:closeTab', (_e, id) => controller.closeTab(id));
  ipcMain.handle('browser:closeAll', () => controller.closeAll());
  ipcMain.handle('browser:switch', (_e, id) => controller.switchTab(id));
  ipcMain.handle('browser:back', () => controller.back());
  ipcMain.handle('browser:forward', () => controller.forward());
  ipcMain.handle('browser:reload', () => controller.reload());
  ipcMain.on('browser:bounds', (_e, rect) => controller.setBounds(rect));
  ipcMain.handle('workspace:get', () => ({ path: ws, name: 'workspace', home: os.homedir(), sep: path.sep }));
  ipcMain.handle('catalog:get', () => []);
  ipcMain.handle('projects:list', () => ({ active: '', brain: '', base: '', projects: [] }));
  ipcMain.handle('history:list', () => []);
  ipcMain.handle('swarm:list', () => []);
  ipcMain.handle('news:list', () => []);
  ipcMain.handle('plugins:list', () => []);
  ipcMain.handle('designs:list', () => []);
  ipcMain.handle('instructions:get', () => '');
  ipcMain.handle('git:status', () => ({ ok: false }));

  await win.loadFile(path.join(__dirname, '..', 'app', 'renderer', 'index.html'));
  await new Promise((r) => setTimeout(r, 300));

  try {
    // 1. Click #btnBrowser without AI -> opens browser with monochrome New Tab
    await win.webContents.executeJavaScript(`document.getElementById('btnBrowser').click()`);
    await new Promise((r) => setTimeout(r, 500));

    const openUi = await win.webContents.executeJavaScript(`(() => {
      const app = document.querySelector('.app');
      const btn = document.getElementById('btnBrowser');
      const pane = document.getElementById('browserPane');
      const stage = document.getElementById('stage');
      const log = document.getElementById('log');
      const chat = document.querySelector('.chat');
      const view = document.getElementById('browserView');
      const r = view.getBoundingClientRect();
      return {
        dataBrowser: app.hasAttribute('data-browser'),
        ariaPressed: btn.getAttribute('aria-pressed'),
        paneOpacity: getComputedStyle(pane).opacity,
        stageVisibility: getComputedStyle(stage).visibility,
        stageOpacity: getComputedStyle(stage).opacity,
        logVisibility: getComputedStyle(log).visibility,
        logOpacity: getComputedStyle(log).opacity,
        chatBg: getComputedStyle(chat).backgroundColor,
        paneOutline: getComputedStyle(pane).outlineStyle,
        paneBorder: getComputedStyle(pane).borderWidth,
        viewW: Math.round(r.width),
        viewH: Math.round(r.height),
        tabTitles: [...document.querySelectorAll('.bw-tab-title')].map((x) => x.textContent),
      };
    })()`);

    check('clicking #btnBrowser opens browser pane & hides stage blur while keeping chat log visible',
      openUi.dataBrowser && openUi.ariaPressed === 'true' && openUi.paneOpacity === '1' &&
      openUi.stageVisibility === 'hidden' && openUi.logVisibility === 'visible' && openUi.viewW > 400 && openUi.viewH > 400,
      openUi);
    check('browser pane has zero outline/border and monochrome chat bg',
      openUi.paneOutline === 'none' && openUi.paneBorder === '0px' && openUi.chatBg === 'rgb(7, 7, 7)',
      openUi);
    check('clicking #btnBrowser without AI opens New Tab',
      openUi.tabTitles.length === 1 && openUi.tabTitles[0] === 'New Tab',
      openUi.tabTitles);

    // 2. While browser is open: no "Agent working" banner exists and chat stays normal/usable
    await win.webContents.executeJavaScript(`(() => {
      const input = document.querySelector('.pb-input');
      input.value = 'normal chat prompt test';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const chatUi = await win.webContents.executeJavaScript(`(() => ({
      inputVal: document.querySelector('.pb-input').value,
      noWorkOverlay: !document.getElementById('bwWork'),
      logVisible: getComputedStyle(document.getElementById('log')).visibility,
    }))()`);
    check('chat displays normally without Agent working overlay while browser is open',
      chatUi.inputVal === 'normal chat prompt test' && chatUi.noWorkOverlay && chatUi.logVisible === 'visible',
      chatUi);

    // 2b. Search queries resolve to Google cleanly (deterministic check via resolveInput without network dependency)
    const searchResolved = controller.resolveInput('zenith desktop app', '');
    check('default search engine uses Google',
      searchResolved.url === 'https://www.google.com/search?q=zenith%20desktop%20app',
      searchResolved);

    // 3. AI calls browser_open with a workspace HTML file -> opens in Chromium + snapshot indexes elements
    const snapText = await browserTools.call('main', 'browser_open', { path: 'demo.html' });
    check('AI browser_open loads workspace demo.html and returns indexed elements',
      typeof snapText === 'string' && /Title: Demo App/.test(snapText) && /Type name here/.test(snapText) && /Apply/.test(snapText),
      snapText);

    // Find element indices from snapshot
    const snap = await controller.snapshot({});
    const inEl = snap.interactive.find((e) => e.placeholder === 'Type name here');
    const selEl = snap.interactive.find((e) => e.tag === 'select');
    const btnEl = snap.interactive.find((e) => e.label === 'Apply');
    check('snapshot assigns sequential element indices', Boolean(inEl && selEl && btnEl), snap.interactive);

    // 4. AI calls browser_type, browser_select, browser_click, browser_eval, browser_scroll, browser_screenshot
    await browserTools.call('main', 'browser_type', { index: inEl.index, text: 'Zenith User', clear: true });
    await browserTools.call('main', 'browser_select', { index: selEl.index, value: 'pro' });
    const clickRes = JSON.parse(await browserTools.call('main', 'browser_click', { index: btnEl.index }));
    check('browser_click returns updated elements inline for single-turn speed',
      clickRes.ok && Array.isArray(clickRes.elements) && clickRes.elements.length >= 3, clickRes);

    const evalRes = JSON.parse(await browserTools.call('main', 'browser_eval', { expression: 'document.getElementById("out").textContent' }));
    check('AI browser_type + browser_select + browser_click mutate live page DOM via Chrome input events',
      evalRes.ok && evalRes.result === 'Applied: Zenith User (pro)', evalRes);

    // 4b. Verify Shadow DOM + cursor:pointer clickable divs + wait_for + clean Chrome UA
    const uaStr = await browserTools.call('main', 'browser_eval', { expression: 'navigator.userAgent' });
    check('browser session strips Electron/zenith tokens from User-Agent',
      !/Electron|zenith/i.test(JSON.parse(uaStr).result), uaStr);

    await browserTools.call('main', 'browser_eval', {
      expression: `(() => {
        const host = document.createElement('div');
        const sr = host.attachShadow({ mode: 'open' });
        const sb = document.createElement('button');
        sb.textContent = 'Shadow Action';
        sb.onclick = () => { window.__shadowHit = true; };
        sr.appendChild(sb);
        document.body.appendChild(host);
        setTimeout(() => {
          const d = document.createElement('div');
          d.id = 'asyncBadge';
          d.style.cursor = 'pointer';
          d.textContent = 'Async Pointer Control';
          d.onclick = () => { d.dataset.clicked = 'yes'; };
          document.body.appendChild(d);
        }, 120);
      })()`
    });
    const waitSnap = await browserTools.call('main', 'browser_snapshot', { wait_for: '#asyncBadge' });
    check('browser_snapshot wait_for detects async pointer control and Shadow DOM buttons',
      /Shadow Action/.test(waitSnap) && /Async Pointer Control/.test(waitSnap), waitSnap);
    const snap2 = await controller.snapshot({});
    const shIdx = snap2.interactive.find((e) => e.label === 'Shadow Action').index;
    await browserTools.call('main', 'browser_click', { index: shIdx });
    const shHit = JSON.parse(await browserTools.call('main', 'browser_eval', { expression: 'window.__shadowHit === true' }));
    check('browser_click activates Shadow DOM elements via deep index', shHit.ok && shHit.result === true, shHit);

    // 4b2. the page's console errors and warnings reach the agent's snapshot, also from a page that logs in a loop
    let lastTick = Date.now(), stall = 0; const probe = setInterval(() => { const n = Date.now(); stall = Math.max(stall, n - lastTick); lastTick = n; }, 5);
    await browserTools.call('main', 'browser_eval', { expression: '(() => { for (let i = 0; i < 5000; i++) console.warn("loop warning " + i); console.error("demo broke"); return 1; })()' });
    await new Promise((r) => setTimeout(r, 400));
    clearInterval(probe);
    const errSnap = await browserTools.call('main', 'browser_snapshot', {});
    check('browser_snapshot reports the page\'s console error and its latest warnings, without holding the app',
      /console\.error: demo broke/.test(errSnap) && /console\.warn: loop warning 4999/.test(errSnap) && stall < 1500, 'stall ' + stall + ' ms | ' + String(errSnap).slice(-600));

    // 4c. Keyed tab DOM stability + vertical centerline check across updates
    await win.webContents.executeJavaScript(`window.__firstTabNode = document.querySelector('.bw-tab');`);
    await browserTools.call('main', 'browser_open', { path: 'demo.html', new_tab: true });
    await browserTools.call('main', 'browser_eval', { expression: 'document.title = "Updated Demo Title"' });
    await new Promise((r) => setTimeout(r, 120));
    const tabMetrics = await win.webContents.executeJavaScript(`(() => {
      const tabs = [...document.querySelectorAll('.bw-tab')];
      const add = document.getElementById('bwAdd');
      const r0 = tabs[0].getBoundingClientRect();
      const r1 = tabs[1].getBoundingClientRect();
      const ra = add.getBoundingClientRect();
      return {
        count: tabs.length,
        sameNode: tabs[0] === window.__firstTabNode,
        equalWidth: Math.abs(r0.width - r1.width) <= 1,
        vertAligned: Math.abs(r0.top - ra.top) <= 1,
        noReplayAnim: !tabs[0].hasAttribute('data-enter'),
      };
    })()`);
    check('tab strip reuses DOM nodes, keeps uniform tab widths, and aligns vertically with +',
      tabMetrics.count === 2 && tabMetrics.sameNode && tabMetrics.equalWidth && tabMetrics.vertAligned && tabMetrics.noReplayAnim, tabMetrics);

    // 4d. Instant pointerdown tab switch + clean single-tab close
    const instantSwitch = await win.webContents.executeJavaScript(`(() => {
      const tabs = [...document.querySelectorAll('.bw-tab')];
      tabs[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      return {
        firstSelectedNow: tabs[0].getAttribute('aria-selected'),
        secondSelectedNow: tabs[1].getAttribute('aria-selected'),
      };
    })()`);
    await new Promise((r) => setTimeout(r, 120));
    await win.webContents.executeJavaScript(`document.querySelectorAll('.bw-tab-x')[1].click()`);
    await new Promise((r) => setTimeout(r, 220));
    const afterOneClose = await win.webContents.executeJavaScript(`({
      tabsLeft: document.querySelectorAll('.bw-tab').length,
      activeSel: document.querySelector('.bw-tab')?.getAttribute('aria-selected'),
    })`);
    check('tab pointerdown switches optimistically and single-tab close leaves active tab clean',
      instantSwitch.firstSelectedNow === 'true' && instantSwitch.secondSelectedNow === 'false' &&
      afterOneClose.tabsLeft === 1 && afterOneClose.activeSel === 'true',
      { instantSwitch, afterOneClose });

    const scrollRes = JSON.parse(await browserTools.call('main', 'browser_scroll', { direction: 'bottom' }));
    check('AI browser_scroll scrolls page vertically', scrollRes.ok && scrollRes.scrollY > 300, scrollRes);

    const shotRes = JSON.parse(await browserTools.call('main', 'browser_screenshot', {}));
    check('AI browser_screenshot captures valid PNG', shotRes.ok && fs.existsSync(shotRes.path) && fs.statSync(shotRes.path).size > 1000, shotRes);

    // 5. Closing all browser tabs closes the browser and brings stage + log back
    await win.webContents.executeJavaScript(`(() => {
      for (const x of document.querySelectorAll('.bw-tab-x')) x.click();
    })()`);
    await new Promise((r) => setTimeout(r, 350));
    const afterCloseTabs = await win.webContents.executeJavaScript(`(() => ({
      dataBrowser: document.querySelector('.app').hasAttribute('data-browser'),
      stageVis: getComputedStyle(document.getElementById('stage')).visibility,
      logVis: getComputedStyle(document.getElementById('log')).visibility,
      tabsLeft: document.querySelectorAll('.bw-tab').length,
    }))()`);
    check('closing all browser tabs hides browser and restores stage & log',
      !afterCloseTabs.dataBrowser && afterCloseTabs.stageVis === 'visible' && afterCloseTabs.logVis === 'visible' && afterCloseTabs.tabsLeft === 0,
      afterCloseTabs);

    // 6. Clicking #btnBrowser toggles browser open, clicking #btnBrowser again closes it
    await win.webContents.executeJavaScript(`document.getElementById('btnBrowser').click()`);
    await new Promise((r) => setTimeout(r, 350));
    const reopened = await win.webContents.executeJavaScript(`document.querySelector('.app').hasAttribute('data-browser')`);
    await win.webContents.executeJavaScript(`document.getElementById('btnBrowser').click()`);
    await new Promise((r) => setTimeout(r, 350));
    const toggledOff = await win.webContents.executeJavaScript(`!document.querySelector('.app').hasAttribute('data-browser')`);
    check('clicking #btnBrowser toggles browser on and back off', reopened && toggledOff, { reopened, toggledOff });
  } finally {
    controller.dispose();
    if (!win.isDestroyed()) win.close();
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
