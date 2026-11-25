'use strict';
require('./tmpclean.cjs');

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-incognito-'));
const userData = path.join(tmp, 'userData');
app.setPath('userData', userData);

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { console.log('  ok   ', name); pass++; }
  else { console.error('  FAIL ', name, detail || ''); fail++; }
}

app.whenReady().then(async () => {
  let historySaveCalls = 0;
  let lastChatReq = null;

  ipcMain.handle('history:list', () => [
    { id: 'prev-chat', title: 'Previous saved chat', createdAt: Date.now() - 10000, updatedAt: Date.now() - 5000 },
  ]);
  ipcMain.handle('history:get', () => ({ id: 'prev-chat', session: 'prev-chat', messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }] }));
  ipcMain.handle('history:search', () => []);
  ipcMain.handle('history:save', () => { historySaveCalls++; return { ok: true }; });
  ipcMain.handle('workspace:get', () => ({ path: '', sep: path.sep, home: os.homedir() }));
  ipcMain.handle('catalog:get', () => ({
    api: [{ id: 'mock', name: 'Mock', models: [{ id: 'mock-1', name: 'Mock Model', efforts: ['High'] }] }],
    subs: [],
  }));
  ipcMain.handle('chat:send', (_e, req) => {
    lastChatReq = req;
    setImmediate(() => {
      win.webContents.send('chat:event', { id: req.id, type: 'delta', text: 'Ephemeral incognito answer.' });
      win.webContents.send('chat:event', { id: req.id, type: 'done' });
    });
    return req.id;
  });
  ipcMain.on('chat:cancel', () => {});
  ipcMain.handle('swarm:list', () => []);
  ipcMain.handle('swarm:reset', () => true);
  ipcMain.handle('projects:list', () => ({ projects: [], active: '' }));
  ipcMain.handle('update:state', () => ({}));
  ipcMain.handle('instructions:get', () => '');
  ipcMain.handle('git:status', () => ({ isRepo: false }));
  ipcMain.handle('browser:state', () => ({ open: false, activeId: '', aiActive: false, tabs: [] }));
  ipcMain.handle('plugins:list', () => []);
  ipcMain.handle('designs:list', () => []);
  ipcMain.handle('news:list', () => ({ items: [] }));
  ipcMain.on('theme:set', () => {});
  ipcMain.on('access:set', () => {});

  const win = new BrowserWindow({
    width: 1220,
    height: 780,
    show: true,
    opacity: 0,
    skipTaskbar: true,
    focusable: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'app', 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  });

  await win.loadFile(path.join(__dirname, '..', 'app', 'renderer', 'index.html'));
  await win.webContents.executeJavaScript(`new Promise((r) => setTimeout(r, 250))`);

  const res = await win.webContents.executeJavaScript(`(async () => {
    const out = {};
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const btnIncog = document.getElementById('btnIncognito');
    const btnHist = document.getElementById('btnHistory');
    const btnWork = document.getElementById('btnWorkMode');
    const wmSub = document.querySelector('#wmMenu .wm-opt[data-mode="subagents"]');
    const stage = document.getElementById('stage');
    const chatStage = document.getElementById('chatStage');
    const toasts = document.getElementById('toasts');
    const pbInput = document.querySelector('.pb-input');
    const pbSend = document.querySelector('.pb-send');
    const log = document.getElementById('log');

    const submitCmd = async (val) => {
      pbInput.value = val;
      pbInput.dispatchEvent(new Event('input', { bubbles: true }));
      pbInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      pbInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await sleep(50);
    };

    // Open History first to ensure enabling Incognito closes it and greys out button.
    btnHist.click();
    await sleep(50);
    out.histOpenedBefore = chatStage.hasAttribute('data-history');

    // Enable Incognito
    btnIncog.click();
    await sleep(220);

    out.incogPressed = btnIncog.getAttribute('aria-pressed');
    out.appDataIncog = document.querySelector('.app').hasAttribute('data-incognito');
    out.histClosedOnIncog = !chatStage.hasAttribute('data-history');
    out.histDisabled = btnHist.disabled;
    out.histOpacity = parseFloat(getComputedStyle(btnHist).opacity);

    // Click disabled History button -> stays closed
    btnHist.click();
    await sleep(50);
    out.histStaysClosed = !chatStage.hasAttribute('data-history');

    // Work mode switched to Agent, Subagents option disabled, and orb shown on stage
    out.workModeAfter = btnWork.dataset.mode;
    out.subOptDisabled = wmSub.disabled;
    out.orbVisible = !document.getElementById('agentOrb').hidden && stage.hasAttribute('data-agent');

    // Try /mode team -> blocked
    await submitCmd('/mode team');
    out.workModeAfterSlashTeam = btnWork.dataset.mode;
    out.blockedMsgShown = toasts.textContent.includes('subagents cannot be used in Incognito');

    // Try /mode bare -> Subagents pill is disabled
    await submitCmd('/mode');
    const subPill = [...document.querySelectorAll('.cmd-card[data-kind="Mode"] .cmd-pill')].find((b) => b.textContent === 'Subagents');
    out.modeCardSubDisabled = Boolean(subPill && subPill.disabled);

    // Type draft text -> Drafts must not persist in localStorage
    pbInput.value = 'secret incognito message';
    pbInput.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(50);
    out.draftsSaved = Object.values(JSON.parse(localStorage.getItem('zenith-drafts') || '{}')).some((v) => v && v.text && v.text.includes('secret incognito'));

    // Select a model if none selected yet and send message
    if (!document.querySelector('.pb-pick[data-act="model"] .v').textContent.includes('Mock')) {
      document.querySelector('.pb-pick[data-act="model"]').click();
      await sleep(40);
      const prov = document.querySelector('.pb-mprov');
      if (prov) prov.click();
      await sleep(40);
      const mdl = document.querySelector('[data-model="api:mock:mock-1"]');
      if (mdl) mdl.click();
      await sleep(40);
    }
    pbSend.click();
    for (let i = 0; i < 30; i++) {
      await sleep(50);
      if (log.textContent.includes('Ephemeral incognito answer.') && !pbInput.disabled) break;
    }
    out.replyRendered = log.textContent.includes('Ephemeral incognito answer.');

    // Exit Incognito -> chat wipes clean, History re-enabled, Subagents option re-enabled, stays in Agent mode
    btnIncog.click();
    await sleep(80);
    out.incogOffPressed = btnIncog.getAttribute('aria-pressed');
    out.histReenabled = !btnHist.disabled;
    out.subOptReenabled = !wmSub.disabled;
    out.workModeAfterExit = btnWork.dataset.mode;
    out.logClearedOnExit = log.textContent.trim() === '';

    // Regression: exiting Incognito mid-stream never flushes the turn to history.save
    btnIncog.click();
    await sleep(60);
    pbInput.value = 'mid-stream secret';
    pbInput.dispatchEvent(new Event('input', { bubbles: true }));
    pbSend.click();
    await sleep(40);
    btnIncog.click();
    await sleep(80);
    return out;
  })()`);

  check('History panel opened before Incognito', res.histOpenedBefore, res);
  check('Incognito button sets aria-pressed=true and data-incognito', res.incogPressed === 'true' && res.appDataIncog, res);
  check('Incognito closes History, disables #btnHistory, and greys it out', res.histClosedOnIncog && res.histDisabled && res.histOpacity <= 0.6 && res.histStaysClosed, res);
  check('Incognito forces Agent mode, disables Subagents option, and shows orb', res.workModeAfter === 'agent' && res.subOptDisabled && res.orbVisible, res);
  check('/mode team blocked and /mode Subagents pill disabled in Incognito', res.workModeAfterSlashTeam === 'agent' && res.blockedMsgShown && res.modeCardSubDisabled, res);
  check('Draft typed in Incognito is never saved to localStorage', res.draftsSaved === false, res);
  check('Sending message in Incognito passes incognito:true, work:agent and never saves history', res.replyRendered && lastChatReq && lastChatReq.incognito === true && lastChatReq.work === 'agent' && historySaveCalls === 0 && !fs.existsSync(path.join(userData, 'chats')), { res, lastChatReq, historySaveCalls });
  check('Exiting Incognito re-enables History and Subagents option, keeps Agent mode, and clears ephemeral chat', res.incogOffPressed === 'false' && res.histReenabled && res.subOptReenabled && res.workModeAfterExit === 'agent' && res.logClearedOnExit, res);

  if (fail) { console.error(fail + ' failed'); app.exit(1); }
  else { console.log(pass + ' passed'); app.exit(0); }
});
