'use strict';
// Preload of the YouTube Music view: puts the in-page ad blocker into the page before YouTube's own scripts run.
const { contextBridge, ipcRenderer, webFrame } = require('electron');

// Runs in the page itself (main world), so it must not use anything from this file.
function pageAdBlock() {
  if (window.__zenithYtmAdBlock) return; window.__zenithYtmAdBlock = true;
  const report = (kind) => { try { window.postMessage({ __zenithYtm: kind }, location.origin); } catch {} };
  // 1. The player is told which ads to play in its responses (adPlacements, playerAds, adSlots); take them out before it reads them.
  const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams'];
  const prune = (o) => {
    try {
      if (!o || typeof o !== 'object') return o;
      let hit = false;
      for (const t of [o, o.playerResponse, o.response && o.response.playerResponse]) {
        if (!t || typeof t !== 'object') continue;
        for (const k of AD_KEYS) if (Object.prototype.hasOwnProperty.call(t, k)) { if (k !== 'adBreakHeartbeatParams' && Array.isArray(t[k]) && t[k].length) hit = true; delete t[k]; }
      }
      if (hit) report('slots');
    } catch {}
    return o;
  };
  JSON.parse = new Proxy(JSON.parse, { apply: (fn, self, args) => prune(Reflect.apply(fn, self, args)) });
  Response.prototype.json = new Proxy(Response.prototype.json, { apply: (fn, self, args) => Reflect.apply(fn, self, args).then(prune) });
  let initial = window.ytInitialPlayerResponse;
  try { Object.defineProperty(window, 'ytInitialPlayerResponse', { configurable: true, get: () => initial, set: (v) => { initial = prune(v); } }); } catch {}
  // 2. An ad that still starts: muted, run to its end, skipped. 3. "Still listening?" is answered so the music does not stop.
  let inAd = false, wasMuted = false;
  setInterval(() => {
    const player = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
    const video = player && player.querySelector('video');
    const ad = Boolean(video && (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting')));
    if (ad) {
      if (!inAd) { inAd = true; wasMuted = video.muted; report('skip'); }
      video.muted = true;
      const skip = player.querySelector('.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, .ytp-ad-skip-button-container button');
      if (skip) skip.click();
      if (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime < video.duration - 0.2) video.currentTime = video.duration;
    } else if (inAd) { inAd = false; if (video) video.muted = wasMuted; }
    const still = document.querySelector('ytmusic-you-there-renderer');
    if (still && still.offsetParent) { const b = still.querySelector('button') || still.querySelector('tp-yt-paper-button'); if (b) b.click(); }
  }, 300);
}

// Google's sign-in pages see the panel as Firefox (ytmusic.cjs sends Firefox's user agent there). Firefox has no
// navigator.userAgentData, so Chromium's is taken away on those pages too; they also get no ad blocker, which patches natives.
function pageAsFirefox() { try { delete Navigator.prototype.userAgentData; } catch {} }
const host = (location.hostname || '').toLowerCase();
const signIn = /^accounts\.(?:google\.[a-z.]+|youtube\.com)$/.test(host);
const skipAdBlock = signIn || /^consent\./.test(host) || /(?:^|\.)google\.[a-z.]+$/.test(host);
const inMain = (func) => {
  try {
    if (typeof contextBridge.executeInMainWorld === 'function') contextBridge.executeInMainWorld({ func });
    else webFrame.executeJavaScript('(' + func.toString() + ')()');
  } catch {}
};
if (signIn) inMain(pageAsFirefox);
else if (!skipAdBlock) inMain(pageAdBlock);
window.addEventListener('message', (e) => { if (e.source === window && e.data && typeof e.data.__zenithYtm === 'string') ipcRenderer.send('ytmusic:adblock', e.data.__zenithYtm.slice(0, 12)); });

// What the music sounds like, for the agent orb. A silent analyser listens to a copy of the player's sound (captureStream), so the
// music itself is never rerouted; while it plays, about 30 times a second: [loudness, bass, mids, highs, beat], each 0..1.
// Muted (an ad) or paused means silence. Nothing leaves the app: the levels go to Zenith's own window only.
function musicLevels() {
  if (location.hostname !== 'music.youtube.com') return;
  let ctx = null, analyser = null, freq = null, wave = null, video = null, stream = null, track = null, source = null;
  let timer = 0, bassAvg = 0, sentZero = true, flat = 0, capturedAt = 0;
  const send = (v) => { try { ipcRenderer.send('ytmusic:level', v); } catch {} };
  function graph() {
    if (ctx) return true;
    try {
      ctx = new AudioContext({ latencyHint: 'playback' }); analyser = ctx.createAnalyser();
      analyser.fftSize = 2048; analyser.smoothingTimeConstant = 0.5; analyser.minDecibels = -90; analyser.maxDecibels = -20;
      freq = new Uint8Array(analyser.frequencyBinCount); wave = new Uint8Array(analyser.fftSize); return true;
    } catch { ctx = null; return false; }
  }
  // A copy taken before a song change can stay "live" and still go silent, so every new song gets a fresh copy, and so does a
  // copy that has no live sound track or stays dead silent (not a single sample) while the player plays out loud.
  function release() {
    try { if (source) source.disconnect(); } catch {}
    try { if (stream) stream.getTracks().forEach((t) => t.stop()); } catch {}
    source = null; track = null; stream = null; flat = 0;
  }
  function capture() {
    release(); capturedAt = performance.now();
    try { stream = video.captureStream(); } catch { stream = null; }
  }
  function hook() {
    if (!stream) capture();
    const live = stream && stream.getAudioTracks().find((t) => t.readyState === 'live');
    if (!live) { if (performance.now() - capturedAt > 1000) capture(); return; }
    if (live === track) return; track = live;
    try { if (source) source.disconnect(); source = ctx.createMediaStreamSource(new MediaStream([live])); source.connect(analyser); } catch { source = null; }
  }
  const band = (lo, hi) => {
    const w = ctx.sampleRate / analyser.fftSize; let s = 0, n = 0;
    for (let i = Math.max(1, Math.floor(lo / w)), end = Math.min(freq.length - 1, Math.ceil(hi / w)); i <= end; i++) { s += freq[i]; n++; }
    return n ? s / n / 255 : 0;
  };
  function tick() {
    if (!video || video.paused || video.ended) { stop(); return; }
    hook(); if (!source) return;
    analyser.getByteFrequencyData(freq); analyser.getByteTimeDomainData(wave);
    let sq = 0; for (let i = 0; i < wave.length; i++) { const d = (wave[i] - 128) / 128; sq += d * d; }
    if (sq === 0 && !video.muted && video.volume > 0) { if (++flat >= 30 && performance.now() - capturedAt > 3000) capture(); } else flat = 0;
    const loud = Math.min(1, Math.sqrt(sq / wave.length) * 2.4), bass = band(30, 150), mids = band(250, 2000), highs = band(3500, 11000);
    bassAvg += (bass - bassAvg) * 0.05; const beat = Math.min(1, Math.max(0, (bass - bassAvg * 1.12) * 5));
    const gain = video.muted ? 0 : Math.sqrt(Math.max(0, Math.min(1, video.volume)));
    const v = [loud, bass, mids, highs, beat].map((x) => Math.round(x * gain * 1000) / 1000), zero = v.every((x) => x === 0);
    if (zero && sentZero) return; sentZero = zero; send(v);
  }
  function start() {
    if (!video || !graph()) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (!timer) timer = setInterval(tick, 33);
  }
  function stop() {
    clearInterval(timer); timer = 0;
    if (ctx && ctx.state === 'running') ctx.suspend().catch(() => {});
    if (!sentZero) { sentZero = true; send([0, 0, 0, 0, 0]); }
  }
  const mine = (fn) => (e) => { if (e.target === video) fn(); };
  function watch() {
    const v = document.querySelector('video.html5-main-video') || document.querySelector('#movie_player video');
    if (v === video) return;
    stop(); release(); video = v || null;
    if (!v) return;
    v.addEventListener('playing', mine(start));
    for (const ev of ['pause', 'ended']) v.addEventListener(ev, mine(stop));
    // a new song (new source): the old copy is dropped and the next tick takes a fresh one
    for (const ev of ['emptied', 'loadstart']) v.addEventListener(ev, mine(() => { stop(); release(); }));
    if (!v.paused) start();
  }
  setInterval(watch, 1500);
}
try { musicLevels(); } catch {}
