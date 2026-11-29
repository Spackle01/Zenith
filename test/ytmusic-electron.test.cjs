'use strict';
require('./tmpclean.cjs');

// The in-page ad blocker of the YouTube Music panel (app/ytmusic-preload.cjs), on a local stand-in page: ad slots are taken out of
// what the player reads, an ad that still shows is muted and skipped, and each removal is reported to the main process.

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-ytm-test-'));
app.setPath('userData', path.join(tmp, 'userData'));

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>stand-in</title></head><body>
<div id="movie_player" class="html5-video-player"><video></video><button class="ytp-skip-ad-button">Skip</button></div>
<script>
  window.skipped = 0;
  document.querySelector('.ytp-skip-ad-button').addEventListener('click', () => { window.skipped++; });
  window.parsed = JSON.parse('{"adPlacements":[{"a":1}],"playerAds":[1],"adSlots":[2],"videoDetails":{"videoId":"x"}}');
  window.ytInitialPlayerResponse = { adPlacements: [1], streamingData: { ok: true } };
</script></body></html>`;

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { console.log('  ok   ', name); pass++; }
  else { console.error('  FAIL ', name, detail === undefined ? '' : JSON.stringify(detail)); fail++; }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const server = http.createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end(PAGE); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const reports = []; ipcMain.on('ytmusic:adblock', (_e, kind) => reports.push(kind));
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, '..', 'app', 'ytmusic-preload.cjs'), contextIsolation: true, sandbox: true } });
  try {
    await win.loadURL('http://127.0.0.1:' + server.address().port + '/');
    const js = (code) => win.webContents.executeJavaScript(code, true);
    const parsed = await js('window.parsed');
    check('JSON.parse: ad slots removed, the rest kept', parsed && !('adPlacements' in parsed) && !('playerAds' in parsed) && !('adSlots' in parsed) && parsed.videoDetails.videoId === 'x', parsed);
    const initial = await js('window.ytInitialPlayerResponse');
    check('ytInitialPlayerResponse: ad slots removed on assignment', initial && !('adPlacements' in initial) && initial.streamingData.ok === true, initial);
    const fetched = await js(`new Response(JSON.stringify({ playerResponse: { adPlacements: [1], playabilityStatus: { status: 'OK' } } })).json()`);
    check('Response.json: ad slots removed from a nested playerResponse', fetched && !('adPlacements' in fetched.playerResponse) && fetched.playerResponse.playabilityStatus.status === 'OK', fetched);
    const plain = await js(`JSON.parse('[1,"a",null]')`);
    check('JSON.parse: anything without ads comes back unchanged', JSON.stringify(plain) === '[1,"a",null]', plain);

    await js(`document.getElementById('movie_player').classList.add('ad-showing')`);
    await sleep(800);
    const during = await js(`({ skipped: window.skipped, muted: document.querySelector('video').muted })`);
    check('an ad that shows is muted and its skip button pressed', during.skipped > 0 && during.muted === true, during);
    await js(`document.getElementById('movie_player').classList.remove('ad-showing')`);
    await sleep(500);
    const after = await js(`document.querySelector('video').muted`);
    check('after the ad the sound comes back as it was', after === false, after);
    await sleep(100);
    check('removals are reported to the main process', reports.includes('slots') && reports.includes('skip'), reports);
  } catch (e) {
    check('no error', false, String(e && e.stack || e));
  } finally {
    if (!win.isDestroyed()) win.close(); server.close();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  require("./tmpclean.cjs").cleanNow();
  app.exit(fail ? 1 : 0);
});
