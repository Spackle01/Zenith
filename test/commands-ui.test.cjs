'use strict';
require('./tmpclean.cjs');

const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-cmd-ui-'));
app.setPath('userData', path.join(tmp, 'userData'));

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { console.log('  ok   ', name); pass++; }
  else { console.error('  FAIL ', name, detail || ''); fail++; }
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1180,
    height: 760,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  await win.loadFile(path.join(__dirname, '..', 'app', 'renderer', 'index.html'));
  await win.webContents.executeJavaScript(`new Promise((r) => setTimeout(r, 150))`);

  const res = await win.webContents.executeJavaScript(`(async () => {
    const out = {};
    const input = document.querySelector('.pb-input');
    const log = document.getElementById('log');
    const toasts = document.getElementById('toasts');

    const typeText = (val) => {
      input.value = val;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const pressEnter = () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    };

    // 1. Type /help and press Enter -> single Enter runs /help inline in #log (not #toasts!)
    typeText('/help');
    out.slashMenuKind = document.querySelector('.pb-menu')?.dataset.kind || null;
    pressEnter();
    await new Promise((r) => setTimeout(r, 50));
    const helpCard = log.querySelector('.cmd-card[data-kind="Commands"]');
    const chatRect = document.querySelector('.chat').getBoundingClientRect();
    const helpRect = helpCard ? helpCard.getBoundingClientRect() : null;
    out.helpInLog = Boolean(helpCard);
    out.helpToastsCount = toasts.querySelectorAll('.toast').length;
    out.helpInsideChat = Boolean(helpRect && helpRect.width > 100 && helpRect.left >= chatRect.left - 1 && helpRect.right <= chatRect.right + 1);
    out.helpItems = helpCard ? helpCard.querySelectorAll('.cmd-item').length : 0;
    out.helpOutline = helpCard ? getComputedStyle(helpCard).outlineStyle : '';

    // 2. Click /mode in help card -> fills /mode  AND opens arg suggestions menu
    const modeItem = [...(helpCard?.querySelectorAll('.cmd-item') || [])].find((b) => b.querySelector('.cmd-item-k')?.textContent === '/mode');
    modeItem?.click();
    await new Promise((r) => setTimeout(r, 30));
    out.modeDraft = input.value;
    out.modeMenuKind = document.querySelector('.pb-menu:not([data-closing])')?.dataset.kind || null;
    out.modeOpts = [...document.querySelectorAll('.pb-menu:not([data-closing]) .pb-row-name')].map((n) => n.textContent);

    // 3. /schedule -> timing presets; picking --changes keeps menu open for timing
    typeText('/schedule ');
    out.schedMenuKind = document.querySelector('.pb-menu:not([data-closing])')?.dataset.kind || null;
    out.schedOpts = [...document.querySelectorAll('.pb-menu:not([data-closing]) .pb-row-name')].map((n) => n.textContent);
    const chgRow = [...document.querySelectorAll('.pb-menu:not([data-closing]) .pb-row')].find((r) => r.querySelector('.pb-row-name')?.textContent === '--changes');
    chgRow?.click();
    await new Promise((r) => setTimeout(r, 30));
    out.afterChangesVal = input.value;
    out.afterChangesKind = document.querySelector('.pb-menu:not([data-closing])')?.dataset.kind || null;
    out.afterChangesOpts = [...document.querySelectorAll('.pb-menu:not([data-closing]) .pb-row-name')].map((n) => n.textContent);

    // 4. /loop  and /loop 5m 
    typeText('/loop ');
    out.loopOpts = [...document.querySelectorAll('.pb-menu:not([data-closing]) .pb-row-name')].map((n) => n.textContent);
    typeText('/loop 5m ');
    out.loopTaskOpts = [...document.querySelectorAll('.pb-menu:not([data-closing]) .pb-row-name')].map((n) => n.textContent);

    // 5. /goal 15 my focused objective -> strict matching should NOT re-open round caps on "focused"
    typeText('/goal focused fix');
    out.goalNoFalseMatch = !document.querySelector('.pb-menu:not([data-closing])');

    // 6. /mode (bare) renders interactive card inside #log
    typeText('/mode');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    pressEnter();
    await new Promise((r) => setTimeout(r, 30));
    const modeCard = log.querySelector('.cmd-card[data-kind="Mode"]');
    out.modeCardInLog = Boolean(modeCard);
    out.modePills = modeCard ? modeCard.querySelectorAll('.cmd-pill').length : 0;

    // 7. /help schedule renders focused help card inside #log
    typeText('/help schedule');
    pressEnter();
    await new Promise((r) => setTimeout(r, 30));
    out.helpSchedCard = Boolean(log.querySelector('.cmd-card[data-kind="/schedule"]'));

    // 8. Verify message hairline transform scaleX(0.45)
    const msg = document.createElement('div');
    msg.className = 'msg zen';
    msg.textContent = 'hi';
    log.appendChild(msg);
    out.msgBeforeTransform = getComputedStyle(msg, '::before').transform;

    // 9. All slash commands (including /managers, /manager, /skill-creator, /design-creator) light up blue,
    // and selected options after a command render italic in .pb-hl
    const hl = document.querySelector('.pb-hl');
    const allCmdNames = ['goal', 'plan', 'loop', 'schedule', 'review', 'debug', 'test', 'explain', 'commit', 'mode', 'stats', 'compact', 'copy', 'export', 'new', 'clear', 'stop', 'design', 'design-creator', 'plugin', 'skill-creator', 'managers', 'manager', 'help'];
    out.missingBlue = allCmdNames.filter((k) => {
      typeText('/' + k);
      const sp = hl.querySelector('.chat-cmd');
      return !sp || sp.textContent !== '/' + k || getComputedStyle(sp).color === getComputedStyle(document.body).color;
    });

    typeText('/mode ');
    await new Promise((r) => setTimeout(r, 20));
    const brainBtn = [...document.querySelectorAll('.pb-menu .pb-row')].find((b) => b.textContent.includes('brain on'));
    if (brainBtn) brainBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    const argSpan = hl.querySelector('.chat-cmd-arg');
    out.modeArgText = argSpan ? argSpan.textContent : '';
    out.modeArgStyle = argSpan ? getComputedStyle(argSpan).fontStyle : '';
    out.modeArgWeight = argSpan ? Number(getComputedStyle(argSpan).fontWeight) : 0;

    typeText('/managers create an API reviewer');
    const mgrCmdSpan = hl.querySelector('.chat-cmd');
    out.managersCmdBlue = Boolean(mgrCmdSpan && mgrCmdSpan.textContent === '/managers' && !hl.querySelector('.chat-cmd-arg'));

    typeText('/schedule --changes every 2h check tests');
    const schedCmdSpan = hl.querySelector('.chat-cmd');
    const schedArgSpan = hl.querySelector('.chat-cmd-arg');
    out.schedPickText = schedArgSpan ? schedArgSpan.textContent : '';
    out.schedCmdText = schedCmdSpan ? schedCmdSpan.textContent : '';

    typeText('/mode team then /test all');
    out.multiCmdCount = hl.querySelectorAll('.chat-cmd').length;
    out.multiArgCount = hl.querySelectorAll('.chat-cmd-arg').length;

    return out;
  })()`);

  check('/help shows slash menu while typing', res.slashMenuKind === 'slash', res.slashMenuKind);
  check('/help + single Enter renders card inside #log', res.helpInLog && res.helpItems >= 15, JSON.stringify(res));
  check('/help never emits into #toasts', res.helpToastsCount === 0, res.helpToastsCount);
  check('/help card sits cleanly inside .chat bounds', res.helpInsideChat, res.helpInsideChat);
  check('/help card has no outline', res.helpOutline === 'none', res.helpOutline);
  check('clicking /mode in /help fills "/mode " and opens arg menu', res.modeDraft === '/mode ' && res.modeMenuKind === 'arg', res);
  check('/mode recommends team, agent, brain on/off, turbo, ask', res.modeOpts.includes('team') && res.modeOpts.includes('ask'), res.modeOpts);
  check('/schedule recommends timing options + --changes + list', res.schedMenuKind === 'arg' && res.schedOpts.includes('every 2h') && res.schedOpts.includes('--changes') && res.schedOpts.includes('list'), res.schedOpts);
  check('selecting --changes in /schedule keeps menu open with timings', res.afterChangesVal === '/schedule --changes ' && res.afterChangesKind === 'arg' && res.afterChangesOpts.includes('daily 09:00'), res);
  check('/loop shows intervals and follow-up tasks after interval', res.loopOpts.includes('5m') && res.loopTaskOpts.length >= 3, res);
  check('/goal free-text prompt does not falsely trigger preset menu', res.goalNoFalseMatch, res.goalNoFalseMatch);
  check('bare /mode renders interactive Mode card with 6 toggle pills in #log', res.modeCardInLog && res.modePills === 6, res);
  check('/help schedule renders focused /schedule help card in #log', res.helpSchedCard, res.helpSchedCard);
  check('.msg.zen::before hairline uses scaleX(0.45)', res.msgBeforeTransform.includes('0.45'), res.msgBeforeTransform);
  check('all slash commands including /managers highlight blue in prompt', res.missingBlue.length === 0 && res.managersCmdBlue, res);
  check('selected option after a command highlights italic in prompt', res.modeArgText === 'brain on' && res.modeArgStyle === 'italic' && res.modeArgWeight === 400 && res.schedCmdText === '/schedule' && res.schedPickText === '--changes every 2h' && res.multiCmdCount === 2 && res.multiArgCount === 2, res);

  win.destroy();
  console.log(`\n${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
