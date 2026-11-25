'use strict';
require('./tmpclean.cjs');

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-chat-stream-ui-'));
app.setPath('userData', path.join(tmp, 'userData'));

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { console.log('  ok   ', name); pass++; }
  else { console.error('  FAIL ', name, detail || ''); fail++; }
}

app.whenReady().then(async () => {
  for (const ch of ['history:list', 'history:get', 'history:search', 'history:save', 'swarm:list', 'swarm:reset', 'projects:list', 'update:state', 'instructions:get', 'git:status', 'browser:state', 'plugins:list', 'designs:list', 'news:list', 'managers:list']) {
    ipcMain.handle(ch, () => ch === 'browser:state' ? { open: false, activeId: '', aiActive: false, tabs: [] }
      : ch === 'projects:list' ? { projects: [], active: '' }
        : ch === 'news:list' ? { items: [] }
          : ch === 'managers:list' ? { sections: [], managers: [], skills: [] }
            : []);
  }
  ipcMain.handle('workspace:get', () => ({ path: tmp, sep: path.sep, home: os.homedir() }));
  ipcMain.handle('catalog:get', () => ({
    api: [{ id: 'mock', name: 'Mock', models: [{ id: 'm1', name: 'Mock 1' }] }],
    subs: [],
  }));
  ipcMain.on('theme:set', () => {});
  ipcMain.on('access:set', () => {});
  ipcMain.on('managers:active', () => {});

  let win;
  ipcMain.handle('chat:send', (_e, req) => {
    const id = req.id;
    const send = (ev) => {
      if (win && !win.isDestroyed()) win.webContents.send('chat:event', { id, ...ev });
    };
    // Simulate a multi-step tool trace followed by streaming Markdown chunks (paragraphs, code block, list).
    const chunks = [
      '## First Section\n\nOpening paragraph that stays stable while the rest of the answer streams cleanly.\n\n',
      '```js\nfunction hello(name) {\n  return "Hello, " + name;\n}\n```\n\n',
      '### Details & Checklist\n\n- Item one with **bold** emphasis and inline `code`.\n',
      '- Item two continuing smoothly at the bottom.\n',
      '- Item three adding enough height to push scroll further down.\n',
      '- Item four ensuring overflow keeps growing cleanly.\n',
      '- Item five testing bottom stability.\n',
      '- Item six finalizing the response cleanly.\n\n',
      'Conclusion paragraph wrapping up the streamed output without glitches.\n',
    ];
    setTimeout(() => send({ type: 'step', text: 'Inspecting project files' }), 30);
    setTimeout(() => send({ type: 'step', text: 'Checking chat log renderer' }), 70);
    setTimeout(() => send({ type: 'step', text: 'Preparing detailed summary' }), 110);
    chunks.forEach((txt, idx) => {
      setTimeout(() => send({ type: 'delta', text: txt }), 160 + idx * 55);
    });
    setTimeout(() => send({ type: 'done' }), 160 + chunks.length * 55 + 60);
    return { ok: true };
  });

  win = new BrowserWindow({
    width: 1180,
    height: 760,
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
  await sleep(250);

  const metrics = await win.webContents.executeJavaScript(`(async () => {
    const log = document.getElementById('log');
    // Pre-fill older messages so #log overflows cleanly as soon as the agent streams.
    for (let i = 0; i < 8; i++) {
      const m = document.createElement('div');
      m.className = 'msg zen';
      m.innerHTML = '<div class="md"><p class="md-p">Prior turn message ' + i + ' occupying vertical space so #log already overflows before streaming.</p></div>';
      log.appendChild(m);
    }
    log.scrollTop = log.scrollHeight;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    const input = document.querySelector('.pb-input');
    input.value = 'Stream a detailed answer';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    let done = false;
    let firstHeadingRef = null;
    let firstCodeRef = null;
    let firstHeadingReused = true;
    let firstCodeReused = true;
    let reversals = 0;
    let prevScrollTop = log.scrollTop;
    let maxLagWhileStreaming = 0;
    let bottomVeilFlickers = 0;
    let frames = 0;

    await new Promise((resolve) => {
      const sample = () => {
        frames++;
        const msg = [...log.querySelectorAll('.msg.zen')].pop();
        const busy = document.querySelector('.pb-send') && document.getElementById('pb');
        const h2 = msg && msg.querySelector('h2.md-h2');
        const h3 = msg && msg.querySelector('h3.md-h3');
        const code = msg && msg.querySelector('.md-code');
        if (h2 && h3) {
          if (!firstHeadingRef) firstHeadingRef = h2;
          else if (h2 !== firstHeadingRef) firstHeadingReused = false;
        }
        if (code && h3) {
          if (!firstCodeRef) firstCodeRef = code;
          else if (code !== firstCodeRef) firstCodeReused = false;
        }
        const curTop = log.scrollTop;
        const maxTop = Math.max(0, log.scrollHeight - log.clientHeight);
        const lag = maxTop - curTop;
        // Once text starts appearing below the collapsed thought trace, scroll should track cleanly with zero oscillation.
        if (h2) {
          if (curTop < prevScrollTop - 2) reversals++;
          if (lag > maxLagWhileStreaming) maxLagWhileStreaming = lag;
          const botVeil = log.parentElement.querySelector('.edge-veil[data-side="bottom"]');
          if (botVeil && !botVeil.hidden && lag <= 2) bottomVeilFlickers++;
        }
        prevScrollTop = curTop;

        const isDone = msg && msg.textContent.includes('Conclusion paragraph') && document.querySelectorAll('.msg.zen').length >= 9;
        if (isDone && frames > 45) { done = true; resolve(); return; }
        if (frames > 160) { resolve(); return; }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });

    const cs = getComputedStyle(log);
    const tlTrace = document.querySelector('.tl-trace');

    // Also test user wheel-up pause: scrolling up disables sticky bottom until scrolled back down.
    log.scrollTop = Math.max(0, log.scrollTop - 160);
    log.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
    log.dispatchEvent(new Event('scroll'));
    await new Promise((r) => setTimeout(r, 40));
    const userTopAfterWheelUp = log.scrollTop;
    const scrolledAway = (log.scrollHeight - log.clientHeight - userTopAfterWheelUp) > 60;

    return {
      done,
      scrollBehavior: cs.scrollBehavior,
      overflowAnchor: cs.overflowAnchor,
      tlCollapsed: Boolean(tlTrace && !tlTrace.hasAttribute('data-open')),
      reversals,
      maxLagWhileStreaming: Math.round(maxLagWhileStreaming * 10) / 10,
      firstHeadingReused,
      firstCodeReused,
      bottomVeilFlickers,
      scrolledAway,
      finalGap: Math.round((log.scrollHeight - log.clientHeight - log.scrollTop) * 10) / 10,
    };
  })()`);

  check('chat log disables smooth-scroll animation fighting and scroll anchoring',
    metrics.scrollBehavior === 'auto' && metrics.overflowAnchor === 'none',
    metrics);
  check('streaming multi-step response stays pinned with zero scroll reversals or lag',
    metrics.done && metrics.tlCollapsed && metrics.reversals === 0 && metrics.maxLagWhileStreaming <= 2,
    metrics);
  check('completed Markdown headings and code blocks keep stable DOM nodes across streamed updates (zero reflow flash)',
    metrics.firstHeadingReused && metrics.firstCodeReused && metrics.bottomVeilFlickers === 0 && metrics.scrolledAway,
    metrics);

  if (fail) { console.error(fail + ' failed'); app.exit(1); }
  else { console.log(pass + ' passed, 0 failed'); app.exit(0); }
});
