'use strict';
const { app, dialog } = require('electron');
const fs = require('node:fs'), path = require('node:path'), MAX_BYTES = 2 * 1024 * 1024;
const RELOAD_WINDOW_MS = 60 * 1000, RELOAD_MAX = 3;   // a window that crashes three times in a minute stays down
let shown = false;
const reloads = new Map();
function logFile() {
  const dir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(dir, { recursive: true }); return path.join(dir, 'app.log');
}
function write(kind, detail) {
  try {
    const file = logFile();
    try { if (fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, file + '.1'); } catch (e) { /* no log yet */ }
    const text = detail && detail.stack ? detail.stack : typeof detail === 'string' ? detail : JSON.stringify(detail);
    fs.appendFileSync(file, new Date().toISOString() + ' ' + kind + ' ' + String(text).slice(0, 4000) + '\n');
  } catch (e) { /* a log that cannot be written must never become the next crash */ }
}
function install() {
  process.on('uncaughtException', (err) => {
    write('uncaughtException', err);
    if (!shown && app.isReady()) {
      shown = true;
      dialog.showMessageBox({ type: 'warning', title: 'Zenith', message: 'Something went wrong inside Zenith.', detail: 'It keeps running. If it misbehaves, restart it. The details are in logs/app.log in the Zenith data folder.', buttons: ['OK'] }).catch(() => {});
    }
  }); process.on('unhandledRejection', (reason) => write('unhandledRejection', reason)); app.on('child-process-gone', (_e, details) => write('child-process-gone', details));
  app.on('render-process-gone', (_e, contents, details) => {
    write('render-process-gone', { url: contents && !contents.isDestroyed() ? contents.getURL() : '', ...details }); if (details.reason === 'clean-exit' || !contents || contents.isDestroyed()) return;
    const now = Date.now(), recent = (reloads.get(contents.id) || []).filter((t) => now - t < RELOAD_WINDOW_MS);
    if (recent.length >= RELOAD_MAX) return; reloads.set(contents.id, [...recent, now]);
    setTimeout(() => { try { if (!contents.isDestroyed()) contents.reload(); } catch (e) { /* closed meanwhile */ } }, 400);
  });
}
module.exports = { install, write };
