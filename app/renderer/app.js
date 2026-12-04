(() => {
const root = document.documentElement, W = window.ZWASM, SH = W.call('ui.app.shell', {}), ICON = SH.icons, shell = window.zenith || null;
const q = (s, p = document) => p.querySelector(s), byId = (id) => document.getElementById(id), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
try { const t = localStorage.getItem('zenith-theme'); if (t === 'light' || t === 'dark') root.dataset.theme = t; } catch (e) {}
let wakeUntil = 0, kick = null;
const wake = (ms = 300) => { const t = performance.now() + ms; if (t > wakeUntil) wakeUntil = t; kick?.(); };
const INK = { ink: '#f4f4f4', mute: '#707070', fg2: '#a6a6a6', fg3: '#707070', pane: '#101010' };
let lightTheme = false;
function readTheme() {
  const cs = getComputedStyle(root), pane = cs.getPropertyValue('--pane').trim();
  lightTheme = cs.colorScheme.includes('light'); if (/^#[0-9a-f]{6}$/i.test(pane)) INK.pane = pane;
  INK.ink = cs.getPropertyValue('--ink').trim() || INK.ink; INK.fg2 = cs.getPropertyValue('--fg-2').trim() || INK.fg2; INK.mute = INK.fg3 = cs.getPropertyValue('--fg-3').trim() || INK.mute; wake();
}
const syncShellTheme = () => shell?.theme?.set(getComputedStyle(root).colorScheme.includes('light') ? 'light' : 'dark');
readTheme(); syncShellTheme();
byId('theme').addEventListener('click', () => { const nx = getComputedStyle(root).colorScheme.includes('light') ? 'dark' : 'light'; root.dataset.theme = nx; try { localStorage.setItem('zenith-theme', nx); } catch (e) {} readTheme(); syncShellTheme(); });
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { readTheme(); syncShellTheme(); });
addEventListener('storage', (e) => { if (e.key === 'zenith-theme') { if (e.newValue === 'light' || e.newValue === 'dark') root.dataset.theme = e.newValue; else delete root.dataset.theme; readTheme(); syncShellTheme(); } });
{
  const maxBtn = q('.winctl .wc-max'), ICON_MAX = maxBtn.innerHTML;
  if (shell) {
    q('.winctl .wc-min').addEventListener('click', () => shell.window.minimize()); maxBtn.addEventListener('click', () => shell.window.toggleMaximize());
    q('.winctl .wc-close').addEventListener('click', () => shell.window.close());
    shell.window.onState(({ maximized }) => { maxBtn.innerHTML = maximized ? ICON.restore : ICON_MAX; maxBtn.setAttribute('aria-label', maximized ? 'Restore' : 'Maximize'); });
  }
}
{
  const el = byId('barPath'), dirEl = q('.bp-dir > span', el), nameEl = q('.bp-name', el); let cur = null;
  const paint = (st) => {
    const p = st?.path || null; if (p === cur) return; const had = cur !== null; cur = p;
    const r = W.call('ui.app.bar_path', st || {}); if (!r.on) return el.removeAttribute('data-on');
    dirEl.textContent = r.dir; nameEl.textContent = r.name; el.setAttribute('data-on', '');
    if (had) { el.removeAttribute('data-swap'); void el.offsetWidth; el.setAttribute('data-swap', ''); }
  }; shell?.workspace?.get().then(paint).catch(() => {}); shell?.workspace?.onChange(paint);
}
byId('btnSettings').addEventListener('click', () => shell?.settings?.open());
const updBtn = byId('btnUpdate'), updApi = shell?.update || null;
function paintUpdate(s) {
  const u = W.call('ui.app.update_btn', s && typeof s === 'object' ? s : {});
  updBtn.toggleAttribute('data-ready', u.ready); updBtn.toggleAttribute('data-busy', u.busy); updBtn.toggleAttribute('data-ring', u.ring);
  if (u.busy) updBtn.setAttribute('aria-busy', 'true'); else updBtn.removeAttribute('aria-busy');
  updBtn.style.setProperty('--upd', u.upd); updBtn.setAttribute('aria-label', u.label); updBtn.title = u.label;
}
if (updApi) {
  updApi.state().then(paintUpdate).catch(() => {}); updApi.onChange(paintUpdate);
  updBtn.addEventListener('click', () => { if (!updBtn.hasAttribute('data-busy')) (updBtn.hasAttribute('data-ready') ? updApi.install() : updApi.check()).catch(() => {}); });
} else updBtn.hidden = true;
const pickedCmdArgs = new Map();
function rememberCmdArg(cmd, arg) { const k = String(cmd || '').toLowerCase(), v = String(arg || '').trim(); if (k && v) (pickedCmdArgs.get(k) || pickedCmdArgs.set(k, new Set()).get(k)).add(v); }
const pickedJson = () => Object.fromEntries([...pickedCmdArgs].map(([k, s]) => [k, [...s]])), markCmds = (html) => { const studio = document.querySelector('.app')?.dataset?.studio || 'base', caps = window.ZSTUDIOS?.capabilitiesOf?.(studio) || {}; return W.call('ui.app.cmd.mark', { html, picked: pickedJson(), studio, caps }); };
const bezier = (x1, y1, x2, y2) => (t) => W.call('ui.app.state.bezier', { x1, y1, x2, y2, t });
let swarmList = [];
const reheat = (v) => { W.call('ui.app.swarm.reheat', { v }); wake(); };
const stage = byId('stage'), cv = byId('cv'), ctx = cv.getContext('2d'), agentOrb = window.AgentOrb(byId('agentOrb'), () => wake());
const appEl = q('.app'), chatPanel = q('.chat'); let W_W = 0, H_H = 0, DPR = 1, CX = 0, CY = 0;
function resize() {
  const r = stage.getBoundingClientRect(), c = chatPanel.getBoundingClientRect();
  DPR = Math.min(devicePixelRatio || 1, 2); W_W = r.width; H_H = r.height;
  const cov = c.left > r.left && c.left < r.right && c.top < r.bottom && c.bottom > r.top ? r.right - c.left : 0;
  CX = (W_W - cov) / 2; CY = H_H / 2; cv.width = Math.round(W_W * DPR); cv.height = Math.round(H_H * DPR); W.call('ui.app.swarm.resize', { w: W_W, h: H_H, cx: CX, cy: CY, dpr: DPR }); wake();
}
new ResizeObserver(resize).observe(stage); new ResizeObserver(resize).observe(chatPanel);
const GLB = (() => {
  const glc = byId('glv'), gl = glc.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false });
  if (!gl) { glc.remove(); return null; }
  stage.classList.add('gl');
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, SH.glb.vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, SH.glb.fs)); gl.linkProgram(prog); gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = Object.fromEntries(['tex', 'res', 'dir', 'x0', 'x1', 'maxSigma', 'fadeMax', 'last'].map((n) => [n, gl.getUniformLocation(prog, n)]));
  gl.uniform1fv(gl.getUniformLocation(prog, 'wgt'), new Float32Array(SH.glb.weights));
  const mkTex = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return t; };
  const src = mkTex(), mid = mkTex(), fb = gl.createFramebuffer(); let w = 0, h = 0;
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.uniform1i(U.tex, 0);
  return {
    render() {
      if (!cv.width || !cv.height) return;
      if (w !== cv.width || h !== cv.height) {
        w = glc.width = cv.width; h = glc.height = cv.height;
        for (const t of [src, mid]) { gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); }
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, mid, 0);
      }
      const sr = stage.getBoundingClientRect(), cr = chatPanel.getBoundingClientRect(), edge = cr.left > sr.left && cr.left < sr.right ? cr.left - sr.left : W_W + 400;
      gl.uniform2f(U.res, w, h); gl.uniform1f(U.x0, (edge - 110) * DPR); gl.uniform1f(U.x1, (edge + 190) * DPR);
      gl.uniform1f(U.maxSigma, 13 * DPR); gl.uniform1f(U.fadeMax, 0.5); gl.viewport(0, 0, w, h);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.uniform2f(U.dir, 1, 0); gl.uniform1f(U.last, 0); gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.clear(gl.COLOR_BUFFER_BIT); gl.bindTexture(gl.TEXTURE_2D, mid); gl.uniform2f(U.dir, 0, 1); gl.uniform1f(U.last, 1); gl.drawArrays(gl.TRIANGLES, 0, 6);
    },
  };
})(); resize();
let paused = false, last = performance.now(), mainName = 'Zen', incognitoOn = false, lastDraw = 0, stageMoving = true, stageView = '', nap = 0;
let orbProgress = 0, orbGrowth = 0, orbSpeed = 0, orbLocked = false, interactingPtr = false, maskotSuppressOrb = false;
let lastOrbMetrics = { x: 0, y: 0, scale: 0.85 };
const smooth = (a, b, v) => clamp((v - a) / (b - a), 0, 1);
function syncMainAgentToWasm() {
  const m = PB.model(), ac = typeof activeChat === 'function' ? activeChat() : null, cur = ac?.current || null, mr = ac?.mainRun || null;
  W.call('ui.app.swarm.set_main', { name: mainName, model: mr && cur ? mr.model : (m?.name || m?.id || ''), effort: mr && cur ? mr.effort : (m ? (PB.effort() || '') : '') });
}
function paintSwarm(res) {
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
  const tr = res.transform; ctx.setTransform(tr[0], tr[1], tr[2], tr[3], tr[4], tr[5]); ctx.globalAlpha = res.opacity; ctx.lineWidth = res.lineW;
  for (const [a, x0, y0, x1, y1] of res.lines || []) { ctx.strokeStyle = rgba(INK.ink, a); ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); }
  const tones = [INK.ink, INK.fg2, INK.fg3];
  for (const [tone, al, x, y, r] of res.dots || []) { ctx.fillStyle = rgba(tones[tone] || INK.fg2, al); ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
  ctx.font = `400 ${res.fs.toFixed(2)}px "DM Sans", "Segoe UI", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (const [lbl, tone, la, x, y] of res.labels || []) { ctx.fillStyle = rgba(tone === 0 ? INK.ink : INK.fg2, la); ctx.fillText(lbl, x, y); }
  ctx.font = `400 ${res.mfs.toFixed(2)}px "DM Sans", "Segoe UI", sans-serif`; ctx.lineWidth = res.haloW; ctx.lineJoin = 'round';
  for (const [txt, tone, a, x, y] of res.modelLabels || []) { ctx.strokeStyle = rgba(INK.pane, a * 0.85); ctx.strokeText(txt, x, y); ctx.fillStyle = rgba(tone === 0 ? INK.fg2 : INK.fg3, a); ctx.fillText(txt, x, y); }
  ctx.globalAlpha = 1;
}
kick = () => { if (nap) { clearTimeout(nap); nap = 0; requestAnimationFrame(frame); } }; document.addEventListener('zenith-wake', () => wake(1000));
document.addEventListener('zenith-music', () => { if (orbLocked) kick(); });
const nextFrame = (d) => { if (d) nap = setTimeout(() => { nap = 0; requestAnimationFrame(frame); }, d); else requestAnimationFrame(frame); };
let lastMainPos = { x: CX, y: CY, camK: 1, mainR: 8 };
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if ((typeof Studios !== 'undefined' && Studios.capabilities && !Studios.capabilities().stageOrb) || appEl?.hasAttribute('data-browser') || appEl?.hasAttribute('data-managers')) {
    agentOrb.setVisible(false); return nextFrame(1000);
  }
  const curJob = typeof activeChat === 'function' ? activeChat().current : null;
  const brain = Boolean(window.BrainGraph?.active()), solo = !brain && (curJob ? curJob.work : WorkMode.get()) === 'agent';
  const stp = W.call('ui.app.state.orb_step', { dt, solo, brain, stageView, orbMoving: agentOrb.moving(), orbProgress, orbGrowth, orbSpeed });
  orbProgress = stp.orbProgress; orbGrowth = stp.orbGrowth; orbSpeed = stp.orbSpeed;
  const { view, changed, expansion, transitioning, onlyOrb, showOrb, opacity } = stp;
  if (changed) { stageView = view; stage.toggleAttribute('data-agent', solo); }
  if (stp.mixChanged) stage.style.setProperty('--orb-mix', stp.orbMix); stage.toggleAttribute('data-orb-only', onlyOrb);
  agentOrb.setVisible(showOrb); orbLocked = showOrb; if (orbLocked) W.call('ui.app.swarm.lock_release', {});
  if (onlyOrb) stageMoving = W.call('ui.app.swarm.draw', { dt, opacity, paused, solo, onlyOrb: true }).moving;
  else {
    const brainCalm = brain && window.BrainGraph.calm() && now >= wakeUntil, full = changed || transitioning || (brain ? !brainCalm : (interactingPtr || stageMoving || now < wakeUntil));
    if (full || now - lastDraw >= (brain ? 100 : 30)) {
      lastDraw = now;
      if (brain) { window.BrainGraph.frame(ctx, { cv, W: W_W, H: H_H, DPR, CX, CY, dt }); stageMoving = true; }
      else { const res = W.call('ui.app.swarm.draw', { dt, opacity, paused, solo, onlyOrb: false }); stageMoving = res.moving; if (res.mainPos) lastMainPos = res.mainPos; paintSwarm(res); }
      GLB?.render();
    }
    if (!showOrb) return nextFrame((brain ? brainCalm : !interactingPtr && !stageMoving && now >= wakeUntil) ? (brain ? 100 : 1000) : 0);
  }
  const active = Boolean(curJob && !curJob.finished), size = clamp(Math.min(CX * 2 / 440, H_H / 510), 0.42, 1.18);
  const orbX = CX + (lastMainPos.x - CX) * (1 - expansion), orbY = CY + (lastMainPos.y - CY) * (1 - expansion), orbScale = size * clamp(Math.sqrt(lastMainPos.camK), 0.55, 1.55);
  lastOrbMetrics = { x: orbX, y: orbY, scale: orbScale };
  // music from the YouTube Music panel (ytmusic.js): the orb swells and spikes with it, so it draws every frame while it plays
  const music = window.ZenithMusic ? window.ZenithMusic.levels(now) : null;
  agentOrb.frame(now, { x: orbX, y: orbY, scale: orbScale, dpr: DPR, light: lightTheme, active, incognito: incognitoOn, dragging: interactingPtr, expansion, growth: orbGrowth, dotRadius: lastMainPos.mainR * lastMainPos.camK, audio: music });
  const moving = agentOrb.moving(), interacting = transitioning || interactingPtr || stageMoving || now < wakeUntil;
  nextFrame(interacting || ((active || music) && moving) ? 0 : moving ? 38 : 1000);
}
function selectByName(name) { wake(); W.call('ui.app.swarm.select', { name: name || null }); BM.setActive(name || null); }
const local = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
const ptrArgs = (e) => { const [px, py] = local(e); return { px, py, orbHit: orbProgress > 0 && agentOrb.hit(px, py), onlyOrb: stageView === 'agent' && orbProgress === 1, orbLocked }; };
let orbHovering = false;
cv.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; const r = W.call('ui.app.swarm.pointer_down', ptrArgs(e)); if (r.capture) { cv.setPointerCapture(e.pointerId); interactingPtr = true; } if (r.cursor) cv.style.cursor = r.cursor; });
cv.addEventListener('pointermove', (e) => {
  const a = ptrArgs(e);
  if (orbProgress > 0) { agentOrb.hover(a.px, a.py); if (a.orbHit || orbHovering) { orbHovering = a.orbHit; wake(450); } }
  const r = W.call('ui.app.swarm.pointer_move', a); if (r.wakeMs) wake(r.wakeMs); if (r.cursor) cv.style.cursor = r.cursor;
});
const endPointer = (e) => { interactingPtr = false; const r = W.call('ui.app.swarm.pointer_up', { isUp: e?.type === 'pointerup' }); if (r.selectedChanged) { wake(); BM.setActive(r.selectedName || null); } cv.style.cursor = r.cursor || 'default'; };
cv.addEventListener('pointerup', endPointer); cv.addEventListener('pointercancel', endPointer);
cv.addEventListener('pointerleave', () => { agentOrb.hover(null, null); if (orbHovering) { orbHovering = false; wake(500); } const r = W.call('ui.app.swarm.pointer_leave', {}); if (r.wakeMs) wake(r.wakeMs); });
cv.addEventListener('wheel', (e) => { e.preventDefault(); if (!orbLocked) { const [px, py] = local(e); W.call('ui.app.swarm.wheel', { px, py, dy: e.deltaY }); wake(); } }, { passive: false });
['pointermove', 'pointerdown', 'wheel'].forEach((t) => cv.addEventListener(t, () => { if (window.BrainGraph?.active()) wake(900); }, { passive: true }));
cv.addEventListener('dblclick', () => { if (!orbLocked) { W.call('ui.app.swarm.dblclick', {}); wake(); } });
const countN = byId('countN');
const BM = (() => {
  const nav = byId('bm'), closed = new Set(), secs = new Map(), marker = Object.assign(document.createElement('span'), { className: 'bm-marker' });
  const isOpen = (k) => !closed.has(k), setText = (el, v, html) => { if (el.dataset.v !== v) { el.dataset.v = v; html ? (el.innerHTML = v) : (el.textContent = v); } };
  let active = null, rootEl = null, rootWrap = null, idleTimer = 0;
  function build() {
    nav.innerHTML = ''; nav.appendChild(marker); rootWrap = document.createElement('div'); rootWrap.className = 'bm-root-wrap';
    rootWrap.innerHTML = '<div class="bm-root-in"><button type="button" class="bm-root"><span class="lbl"></span><span class="mdl"></span></button></div>';
    rootEl = q('.bm-root', rootWrap); rootEl.addEventListener('click', () => selectByName(active === mainName ? null : mainName)); nav.appendChild(rootWrap); secs.clear(); sync(true);
  }
  function makeSection(m, instant) {
    const el = document.createElement('div'); el.className = 'bm-section'; el.dataset.key = m.name;
    if (isOpen(m.name)) el.dataset.open = ''; if (!instant) el.dataset.enter = '';
    el.innerHTML = `<div class="bm-sec-in"><button type="button" class="bm-head" aria-expanded="${isOpen(m.name)}"><span class="hl"></span><span class="tag"></span><span class="mdl"></span></button><div class="bm-body"><div class="bm-fold"><div class="bm-tree"></div></div></div></div>`;
    q('.hl', el).textContent = m.name;
    const sec = { name: m.name, el, head: q('.bm-head', el), tag: q('.tag', el), tree: q('.bm-tree', el), rows: new Map(), leaving: false };
    sec.head.addEventListener('click', () => toggle(m.name)); if (!instant) el.addEventListener('animationend', () => el.removeAttribute('data-enter'), { once: true }); return sec;
  }
  function leaveRow(sec, row, delay) {
    if (row.dataset.leaving) return; row.dataset.leaving = '1';
    setTimeout(() => { row.setAttribute('data-leave', ''); lastRows(sec); setTimeout(() => { row.remove(); sec.rows.delete(row.dataset.key); lastRows(sec); }, 420); }, delay);
  }
  function leaveSection(sec) {
    if (sec.leaving) return; sec.leaving = true; let k = 0; for (const row of [...sec.rows.values()].reverse()) leaveRow(sec, row, k++ * 70);
    setTimeout(() => { sec.el.setAttribute('data-leave', ''); setTimeout(() => { sec.el.remove(); secs.delete(sec.name); place(true); }, 520); }, sec.rows.size ? (sec.rows.size - 1) * 70 + 420 * 0.6 : 0);
  }
  function lastRows(sec) {
    const live = [...sec.tree.querySelectorAll('.bm-row:not([data-leave])')];
    sec.tree.querySelectorAll('.bm-row').forEach((r) => r.classList.remove('last')); live[live.length - 1]?.classList.add('last'); sec.tree.toggleAttribute('data-empty', !live.length);
  }
  function sync(instant, snapIn) {
    const snap = snapIn || W.call('ui.app.swarm.bm', { list: swarmList }), ct = String((snap.managersCount || 0) + (snap.workersCount || 0)), liveSecs = snap.sections || [], seenM = new Set(liveSecs.map((s) => s.name));
    if (countN.textContent !== ct) countN.textContent = ct;
    for (const m of liveSecs) {
      let sec = secs.get(m.name); if (!sec) { sec = makeSection(m, instant); nav.appendChild(sec.el); secs.set(m.name, sec); }
      if (sec.leaving) continue; if (m.leaving) { leaveSection(sec); continue; }
      let fresh = 0, outs = []; const wNames = new Set((m.workers || []).map((w) => w.name));
      for (const w of m.workers || []) {
        let row = sec.rows.get(w.name);
        if (!row) {
          if (w.out) continue; row = document.createElement('div'); row.className = 'bm-row'; row.dataset.key = w.name;
          if (!instant) { row.dataset.enter = ''; row.style.animationDelay = fresh++ * 70 + 'ms'; row.addEventListener('animationend', () => { row.removeAttribute('data-enter'); row.style.animationDelay = ''; }, { once: true }); }
          row.innerHTML = `<div class="bm-row-in"><button type="button" class="bm-item" tabindex="-1">${ICON.bm_branch}<span class="lbl"></span><span class="act"></span><span class="mdl"></span></button></div>`;
          q('.lbl', row).textContent = w.name; sec.tree.appendChild(row); sec.rows.set(w.name, row);
        }
        if (w.out && !row.dataset.leaving) outs.push(row);
      }
      for (const [nm, row] of sec.rows) if (!wNames.has(nm) && !row.dataset.leaving) outs.push(row); outs.reverse().forEach((row, k) => leaveRow(sec, row, 260 + k * 70)); lastRows(sec);
      setText(q('.mdl', sec.head), m.runLine, true); setText(sec.tag, m.tag); sec.head.classList.toggle('done', m.done);
      for (const w of m.workers || []) {
        const row = sec.rows.get(w.name); if (!row) continue;
        const it = q('.bm-item', row); it.classList.toggle('working', w.working); it.classList.toggle('done', !w.working);
        setText(q('.act', row), w.actHtml, true); setText(q('.mdl', row), w.runLine, true);
      }
    }
    for (const sec of secs.values()) if (!seenM.has(sec.name)) leaveSection(sec);
    if (rootWrap) {
      const working = liveSecs.length > 0 || secs.size > 0 || (typeof PB !== 'undefined' && PB.busy()), gone = rootWrap.hasAttribute('data-leave');
      if (working) { clearTimeout(idleTimer); idleTimer = 0; if (gone) { rootWrap.removeAttribute('data-leave'); nav.removeAttribute('data-idle'); rootWrap.setAttribute('data-enter', ''); rootWrap.addEventListener('animationend', () => rootWrap.removeAttribute('data-enter'), { once: true }); } }
      else if (!gone && !idleTimer) idleTimer = setTimeout(() => { idleTimer = 0; if (!secs.size && !PB.busy()) { rootWrap.setAttribute('data-leave', ''); nav.setAttribute('data-idle', ''); setTimeout(() => { if (active === mainName) selectByName(null); }, 260); } }, 2600);
    }
    if (rootEl) { setText(q('.lbl', rootEl), snap.mainName); setText(q('.mdl', rootEl), snap.mainRunLine, true); }
    paintActive(); place(false); return snap;
  }
  function place(glide) {
    let el = active && rootEl && active === mainName ? rootEl : null;
    if (!el && active) for (const sec of secs.values()) if (!sec.leaving && (sec.name === active || (sec.rows.has(active) && isOpen(sec.name)))) { el = sec.head; break; }
    if (!glide) marker.style.transition = 'none'; if (el) marker.style.top = (el.offsetTop + (el.offsetHeight - 16) / 2) + 'px'; marker.toggleAttribute('data-on', Boolean(el));
    if (!glide) { void marker.offsetHeight; marker.style.transition = ''; }
  }
  new ResizeObserver(() => place(false)).observe(nav);
  function toggle(k) { const s = secs.get(k); if (!s) return; const on = !isOpen(k); on ? closed.delete(k) : closed.add(k); s.el.toggleAttribute('data-open', on); s.head.setAttribute('aria-expanded', on); s.el.querySelectorAll('.bm-item').forEach((b) => (b.tabIndex = on ? 0 : -1)); place(true); }
  function paintActive() {
    for (const s of secs.values()) {
      let hit = false; const rows = [...s.rows.values()], idx = rows.findIndex((rw) => rw.dataset.key === active);
      rows.forEach((rw, k) => { const on = k === idx; rw.toggleAttribute('data-on', on); rw.toggleAttribute('data-pass', idx >= 0 && k < idx); const it = q('.bm-item', rw); it.toggleAttribute('data-active', on); on ? it.setAttribute('aria-current', 'true') : it.removeAttribute('aria-current'); it.tabIndex = isOpen(s.name) ? 0 : -1; if (on) hit = true; });
      s.el.toggleAttribute('data-lit', hit); s.head.toggleAttribute('data-active', s.name === active);
    }
    rootEl?.toggleAttribute('data-active', active === mainName);
  }
  nav.addEventListener('click', (e) => { const b = e.target.closest('.bm-item'); if (b) { const k = b.closest('.bm-row').dataset.key; selectByName(active !== k ? k : null); } });
  return { build, refresh: (s) => sync(false, s), setActive(k) { active = k; for (const s of secs.values()) if (!s.leaving && s.rows.has(k) && !isOpen(s.name)) toggle(s.name); paintActive(); place(true); }, openFor(k) { sync(false); if (!isOpen(k)) toggle(k); }, live: () => secs.size > 0 || Boolean(rootWrap && !rootWrap.hasAttribute('data-leave')) };
})();
let designCache = null, designLoading = false;
async function designList() {
  if (designCache || designLoading) return designCache || []; designLoading = true;
  try { const o = (await window.zenith?.designs?.list?.()) || {}; designCache = [...(o.systems || []), ...(o.templates || []), ...(o.custom || [])].filter((d) => d?.name); } catch (e) { designCache = []; } finally { designLoading = false; }
  return designCache;
}
window.zenith?.designs?.onChange?.(() => { designCache = null; });
const PB = (() => {
  const host = byId('pb'), picker = byId('filePick'), EASE = bezier(0.77, 0, 0.175, 1), SOURCES = SH.sources, EFFORTS = ['Low', 'Medium', 'High', 'Extra', 'Max'], MODEL_KEY = 'zenith-model';
  const studioCaps = () => { const studio = appEl?.dataset?.studio || 'base'; return { ...(window.ZSTUDIOS?.capabilitiesOf?.(studio) || { subagents: true, brain: true, incognito: true, managers: true, docs: true }), studio }; };
  const storedModel = () => { try { const m = JSON.parse(localStorage.getItem(MODEL_KEY) || 'null'); return m?.key && m.name ? m : null; } catch (e) { return null; } };
  let catalog = { api: [], subs: [] }, pluginRows = null, pluginLoading = false, menu = null, menuKind = null, menuSig = '', glow = null, rowsEl = null, curList = [], mScroll = null;
  const openProv = new Set(), st = { attachments: [], model: storedModel(), plusOpen: false, modelOpen: false, effortOpen: false, effortIndex: 2, dismissed: false, active: 0, listening: false, busy: false, onSend: null, onStop: null, onModel: null }, typing = { energy: 0, strokes: 0 };
  let flatModels = [];
  const allModels = () => flatModels;
  window.zenith?.plugins?.onChange?.(() => { pluginRows = null; }); host.innerHTML = SH.pb_html;
  const field = q('.pb-field', host), input = q('.pb-input', host), type = q('.pb-type', host), hl = q('.pb-hl', host), chips = q('.pb-chips', host), sparkCv = q('.pb-sparks', host);
  const btn = (a) => q(`[data-act="${a}"]`, host), plusBtn = btn('plus'), modelBtn = btn('model'), effortBtn = btn('effort'), micBtn = btn('mic'), sendBtn = btn('send');
  const glyphSvg = q('svg', sendBtn), glyphPath = q('path', glyphSvg), reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let gT = 0, gDir = -1, gRaf = 0;
  const applyGlyph = () => {
    const g = W.call('ui.app.state.morph_glyph', { t: gT, dir: gDir, reduce });
    glyphPath.setAttribute('d', g.d); glyphSvg.style.transform = g.transform;
  };
  const morph = (toBusy) => {
    cancelAnimationFrame(gRaf); const from = gT, to = toBusy ? 1 : 0; gDir = toBusy ? 1 : -1; if (from === to) return;
    if (reduce) { gT = to; return applyGlyph(); }
    const t0 = performance.now(), step = (n) => { const k = Math.min(1, (n - t0) / 240); gT = from + (to - from) * EASE(k); applyGlyph(); if (k < 1) gRaf = requestAnimationFrame(step); };
    gRaf = requestAnimationFrame(step);
  }; applyGlyph();
  const parsedTokens = () => W.call('ui.app.cmd.tokens', { val: input.value, dismissed: st.dismissed });
  function argSuggestions(cmd, rest) {
    const snap = typeof GitUI !== 'undefined' ? GitUI.snapshot() : null;
    return W.call('ui.app.cmd.args', { cmd, rest, caps: studioCaps(), work: WorkMode.get(), access: accessMode(), brain: BrainMode.get(), incognito: incognitoOn, gitAuto: snap?.isRepo && snap.total > 0 ? GitUI.suggest() : '', gitTotal: snap?.total || 0, gitFiles: snap?.files || [] });
  }
  function openKind() {
    if (st.plusOpen) return 'at'; const tok = parsedTokens(), caps = studioCaps();
    if (tok.plugin && W.call('ui.app.cmd.available', caps).some((c) => c.key === 'plugin')) { if (!pluginRows && !pluginLoading) { pluginLoading = true; Promise.resolve(window.zenith?.plugins?.list?.() || []).then((l) => { pluginRows = Array.isArray(l) ? l : []; pluginLoading = false; if (openKind() === 'plugin') renderMenu(); }).catch(() => { pluginRows = []; pluginLoading = false; }); } return 'plugin'; }
    if (tok.design && caps.design !== false) { if (!designCache) designList().then(() => { if (openKind() === 'design') renderMenu(); }); return 'design'; }
    if (tok.arg && argSuggestions(tok.arg.cmd, tok.arg.rest).length) return 'arg'; return tok.token ? tok.token.kind : (st.modelOpen ? 'model' : st.effortOpen ? 'effort' : null);
  }
  function listFor(kind) {
    const tok = parsedTokens();
    if (kind === 'design') { designCache?.forEach((d) => rememberCmdArg('design', d.name)); return W.call('ui.app.pb.menu_list', { kind, query: tok.design?.query || '', designs: designCache }); }
    if (kind === 'plugin') { pluginRows?.forEach((p) => rememberCmdArg('plugin', p.id)); return W.call('ui.app.pb.menu_list', { kind, query: tok.plugin?.query || '', plugins: pluginRows }); }
    const qStr = st.plusOpen ? '' : (tok.token?.query || '');
    if (kind === 'at') { const c = studioCaps(); return SOURCES.filter((s) => !(s.key === 'swarm' && !c.subagents) && !(s.key === 'memory' && !c.brain) && !((s.key === 'workspace' || s.key === 'terminal') && c.files === false) && s.name.toLowerCase().includes(qStr)); }
    if (kind === 'slash') return W.call('ui.app.cmd.available', studioCaps()).filter((c) => c.name.slice(1).startsWith(qStr));
    return kind === 'arg' && tok.arg ? argSuggestions(tok.arg.cmd, tok.arg.rest) : [];
  }
  const cursor = () => Math.min(st.active, Math.max(0, curList.length - 1)), closeMenus = () => { st.plusOpen = st.modelOpen = st.effortOpen = false; };
  function renderMenu() {
    const kind = openKind(); curList = listFor(kind);
    if (!(kind && (kind === 'effort' || kind === 'model' || curList.length))) { if (menu) { menu.setAttribute('data-closing', ''); menu.removeAttribute('role'); const d = () => menu?.remove(); const m = menu; m.addEventListener('animationend', () => m.remove(), { once: true }); setTimeout(() => m.remove(), 260); menu = menuKind = null; menuSig = ''; } return; }
    const fresh = kind !== menuKind;
    if (fresh) {
      menu?.remove(); menu = document.createElement('div'); menu.className = 'pb-menu'; menu.dataset.kind = kind; menu.setAttribute('role', kind === 'effort' ? 'dialog' : 'listbox');
      menu.setAttribute('aria-label', { at: 'Sources', slash: 'Commands', arg: 'Options', model: 'Models', effort: 'Effort', plugin: 'Plugins', design: 'Designs' }[kind] || 'Options');
      if (kind === 'effort') { menu.innerHTML = W.call('ui.app.pb.effort_html', { count: 5 }); wireEffort(q('.pb-effort-track', menu)); }
      else {
        glow = Object.assign(document.createElement('span'), { className: 'pb-glow' }); glow.setAttribute('aria-hidden', 'true'); rowsEl = document.createElement('div');
        if (kind === 'model') { mScroll = document.createElement('div'); mScroll.className = 'pb-mscroll'; mScroll.append(glow, rowsEl); menu.append(mScroll); mScroll.addEventListener('scroll', mFade, { passive: true }); }
        else menu.append(glow, rowsEl);
      }
      host.insertBefore(menu, field); menuKind = kind; menuSig = '';
    }
    if (kind === 'effort') return syncEffort(); if (kind === 'model') return renderModels(fresh);
    const sig = curList.map((r) => r.key).join('|') + '#' + st.model?.key;
    if (sig !== menuSig) {
      menuSig = sig; rowsEl.innerHTML = W.call('ui.app.pb.rows', { kind, rows: curList }).html;
      rowsEl.querySelectorAll('.pb-row').forEach((b) => { const i = +b.dataset.i; b.addEventListener('mousedown', (e) => e.preventDefault()); b.addEventListener('pointerenter', () => { st.active = i; placeGlow(false); }); b.addEventListener('click', () => pick(curList[i])); });
    }
    placeGlow(fresh);
  }
  function placeGlow(fresh, reveal) {
    if (!glow || !rowsEl) return;
    const rows = menuKind === 'model' ? curList.map((r) => r.el) : [...rowsEl.querySelectorAll('.pb-row')];
    if (menuKind === 'model') rowsEl.querySelectorAll('.pb-row[aria-selected="true"]').forEach((r) => r.setAttribute('aria-selected', 'false'));
    rows.forEach((r, i) => r.setAttribute('aria-selected', i === cursor()));
    const row = rows[cursor()]; if (!row) return (glow.style.opacity = '0');
    if (menuKind === 'model') glow.style.opacity = '0';
    else {
      if (fresh) glow.style.transition = 'none';
      glow.style.transform = `translateY(${row.offsetTop}px)`; glow.style.height = `${row.offsetHeight}px`; glow.style.opacity = '1';
      if (fresh) { void glow.offsetHeight; glow.style.transition = ''; }
    }
    const sc = reveal && (menuKind === 'model' ? mScroll : menu);
    if (sc) { const t = row.offsetTop, bt = t + row.offsetHeight; if (t - 18 < sc.scrollTop) sc.scrollTo({ top: Math.max(0, t - 18), behavior: 'auto' }); else if (bt + 18 > sc.scrollTop + sc.clientHeight) sc.scrollTo({ top: bt + 18 - sc.clientHeight, behavior: 'auto' }); }
  }
  const mFade = () => { if (mScroll && menu) { const ov = mScroll.scrollHeight - mScroll.clientHeight, ft = ov > 1 && mScroll.scrollTop > 1, fb = ov > 1 && ov - mScroll.scrollTop > 1; if (menu.hasAttribute('data-ft') !== ft) menu.toggleAttribute('data-ft', ft); if (menu.hasAttribute('data-fb') !== fb) menu.toggleAttribute('data-fb', fb); } };
  const mPtr = { x: -1, y: -1 }, mNav = () => [...rowsEl.querySelectorAll('.pb-row')].filter((r) => !r.closest('.pb-msec:not([data-open]) .pb-mfold')).map((el) => (el.dataset.model ? { el, type: 'model', model: allModels().find((m) => m.key === el.dataset.model) } : { el, type: 'prov', pk: el.dataset.prov }));
  function renderModels(fresh) {
    const sel = st.model?.key || ''; if (fresh && sel) openProv.add(sel.split(':').slice(0, 2).join(':'));
    const sig = JSON.stringify(catalog) + '#' + sel;
    if (sig !== menuSig) {
      menuSig = sig; const keep = mScroll.scrollTop; rowsEl.innerHTML = W.call('ui.app.pb.models', { catalog, sel, open_prov: [...openProv] }).html;
      rowsEl.querySelectorAll('.pb-mfold').forEach((f) => f.addEventListener('transitionend', (e) => { if (e.propertyName === 'grid-template-rows') { placeGlow(false); mFade(); } }));
      rowsEl.querySelectorAll('.pb-row').forEach((b) => {
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('pointermove', (e) => { if (e.clientX !== mPtr.x || e.clientY !== mPtr.y) { mPtr.x = e.clientX; mPtr.y = e.clientY; const i = curList.findIndex((r) => r.el === b); if (i >= 0 && i !== st.active) { st.active = i; placeGlow(false); } } });
        b.addEventListener('click', () => { const r = curList.find((x) => x.el === b); if (r) pick(r); });
      }); mScroll.scrollTop = keep;
    }
    curList = mNav(); if (fresh) { const i = curList.findIndex((r) => r.type === 'model' && r.model?.key === sel); st.active = i >= 0 ? i : 0; }
    placeGlow(fresh); mFade();
  }
  const setModel = (m, silent, fb) => { st.model = m; if (!fb) try { if (m) localStorage.setItem(MODEL_KEY, JSON.stringify(m)); } catch (e) {} syncBar(); m && st.onModel?.(m, { silent: !!silent }); };
  const setCatalog = (c) => {
    catalog = { api: c?.api || [], subs: c?.subs || [] };
    const r = W.call('ui.app.state.pb_catalog', { catalog, stored: storedModel(), current: st.model });
    flatModels = r.all || [];
    if (r.picked) setModel(r.picked, true, Boolean(r.fallback)); else { st.model = null; syncBar(); }
    if (menuKind === 'model') renderMenu();
  };
  const setEffort = (i) => { const n = clamp(i, 0, 4); if (n !== st.effortIndex) { st.effortIndex = n; syncEffort(); syncBar(); } };
  function syncEffort() {
    if (!menu || menuKind !== 'effort') return; const tr = q('.pb-effort-track', menu), ef = W.call('ui.app.state.pb_effort', { index: st.effortIndex });
    q('.pb-effort-level', menu).textContent = ef.label;
    if (!tr.hasAttribute('data-drag')) { tr.style.setProperty('--pb-effort-x', ef.x); tr.style.setProperty('--pb-effort-fill', ef.fill); }
    tr.setAttribute('aria-valuenow', ef.index); tr.setAttribute('aria-valuetext', ef.label);
  }
  function wireEffort(tr) {
    const frac = (e) => { const r = tr.getBoundingClientRect(); return clamp((e.clientX - r.left - 11) / Math.max(1, r.width - 22), 0, 1); };
    let dragging = false, downX = 0;
    tr.addEventListener('pointerdown', (e) => { if (e.button === 0) { try { tr.setPointerCapture(e.pointerId); } catch (_) {} dragging = true; downX = e.clientX; setEffort(Math.round(frac(e) * 4)); } });
    tr.addEventListener('pointermove', (e) => { if (!dragging || !(e.buttons & 1) || (!tr.hasAttribute('data-drag') && Math.abs(e.clientX - downX) < 3)) return; tr.setAttribute('data-drag', ''); const f = frac(e), ef = W.call('ui.app.state.pb_effort', { index: Math.round(f * 4), frac: f }); tr.style.setProperty('--pb-effort-x', ef.x); tr.style.setProperty('--pb-effort-fill', ef.fill); setEffort(ef.index); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => tr.addEventListener(ev, () => { if (dragging) { dragging = false; tr.removeAttribute('data-drag'); syncEffort(); } }));
    tr.addEventListener('keydown', (e) => { const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0; if (d) { e.preventDefault(); setEffort(st.effortIndex + d); } else if (e.key === 'Home') { e.preventDefault(); setEffort(0); } else if (e.key === 'End') { e.preventDefault(); setEffort(4); } else if (e.key === 'Escape') { st.effortOpen = false; render(); input.focus(); } });
  }
  let sparkRaf = 0, wasMax = false;
  function sparks(on) {
    cancelAnimationFrame(sparkRaf); const c = sparkCv.getContext('2d'); if (!on || reduce) return c.clearRect(0, 0, sparkCv.width, sparkCv.height);
    let w = 0, h = 0, lt = performance.now();
    const size = () => { const r = sparkCv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); w = r.width; h = r.height; sparkCv.width = Math.round(w * d); sparkCv.height = Math.round(h * d); c.setTransform(d, 0, 0, d, 0, 0); };
    size(); W.call('ui.app.sparks', { init: true, w, h }); typing.strokes = 0;
    const step = (now) => {
      if (sparkCv.width !== Math.round(sparkCv.getBoundingClientRect().width * Math.min(2, devicePixelRatio || 1))) size();
      const dt = Math.min(0.05, (now - lt) / 1000); lt = now; const out = W.call('ui.app.sparks', { init: false, dt, nowMs: now, energy: typing.energy, strokes: typing.strokes, w, h });
      typing.energy = out.energy; typing.strokes = 0; c.clearRect(0, 0, w, h); c.fillStyle = INK.ink; c.shadowColor = INK.ink; c.shadowBlur = out.blur;
      for (const [al, x, y, r] of out.pts || []) { c.globalAlpha = al; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); }
      c.globalAlpha = 1; sparkRaf = requestAnimationFrame(step);
    }; sparkRaf = requestAnimationFrame(step);
  }
  function syncBar() {
    const armed = st.busy || input.value.trim().length > 0 || st.attachments.length > 0, m = st.effortIndex === 4;
    sendBtn.disabled = !armed; sendBtn.toggleAttribute('data-armed', armed); sendBtn.setAttribute('aria-label', st.busy ? 'Stop' : 'Send');
    q('.v', modelBtn).textContent = st.model ? st.model.name : 'Model'; q('.v', effortBtn).textContent = EFFORTS[st.effortIndex];
    host.toggleAttribute('data-max', m); field.toggleAttribute('data-max', m); effortBtn.toggleAttribute('data-max', m); if (m !== wasMax) { wasMax = m; sparks(m); }
    plusBtn.toggleAttribute('data-on', st.plusOpen); plusBtn.setAttribute('aria-expanded', st.plusOpen);
    modelBtn.toggleAttribute('data-on', st.modelOpen); modelBtn.setAttribute('aria-expanded', st.modelOpen);
    effortBtn.toggleAttribute('data-on', st.effortOpen); effortBtn.setAttribute('aria-expanded', st.effortOpen);
    micBtn.toggleAttribute('data-on', st.listening); micBtn.setAttribute('aria-pressed', st.listening); micBtn.setAttribute('aria-label', st.listening ? 'Stop dictation' : 'Dictate');
    if (micBtn.dataset.l !== String(st.listening)) { micBtn.dataset.l = String(st.listening); micBtn.innerHTML = st.listening ? '<span class="pb-eq" aria-hidden="true"><i></i><i></i><i></i></span>' : ICON.mic; }
  }
  const renderChips = () => { chips.innerHTML = W.call('ui.app.pb.chips', { attachments: st.attachments }).html; };
  chips.addEventListener('click', (e) => { const x = e.target.closest('.pb-chip-x'); if (x) { e.stopPropagation(); st.attachments.splice(+x.dataset.i, 1); renderChips(); syncBar(); } });
  const edgeFade = () => { const ov = input.scrollHeight - input.clientHeight; type.style.setProperty('--fade-t', `${ov > 1 ? Math.min(14, input.scrollTop) : 0}px`); type.style.setProperty('--fade-b', `${ov > 1 ? Math.min(14, ov - input.scrollTop) : 0}px`); };
  const autosize = () => { input.style.height = '0px'; input.style.height = `${Math.min(input.scrollHeight, 132)}px`; input.style.overflowY = input.scrollHeight > 132 ? 'auto' : 'hidden'; hl.innerHTML = input.value ? markCmds(esc(input.value)) : ''; hl.scrollTop = input.scrollTop; edgeFade(); };
  const render = () => { renderMenu(); syncBar(); }, drafted = () => st.onDraft?.(input.value);
  const adding = new Set();
  async function addFiles(files) {
    const br = window.zenith?.attachments; if (!br) return;
    for (const f of files) {
      if (st.attachments.length >= 8) break; const tk = {}; adding.add(tk);
      try { const r = await br.add(f.name, await f.arrayBuffer()); if (r?.ok) { st.attachments.push({ name: r.name, path: r.path, image: r.image === true }); renderChips(); syncBar(); } else chatEvent('mgr', `<b>${esc(f.name || 'File')}</b> · ${esc(r?.error || 'not attached')}`); } catch (e) { chatEvent('mgr', `<b>${esc(f.name || 'File')}</b> · not attached`); }
      adding.delete(tk);
    }
    input.focus();
  }
  const hasF = (e) => Boolean(e.dataTransfer) && [...(e.dataTransfer.types || [])].includes('Files'), ownDrop = (e) => Boolean(e?.target?.closest?.('#managersPane, #dsPreviewPane, #contentAttBox'));
  let dropDepth = 0, picking = false, dictSeq = 0;
  window.addEventListener('dragenter', (e) => { if (hasF(e) && !ownDrop(e)) { dropDepth++; host.toggleAttribute('data-drop', true); } });
  window.addEventListener('dragover', (e) => { if (hasF(e) && !ownDrop(e)) e.preventDefault(); });
  window.addEventListener('dragleave', (e) => { if (hasF(e) && !ownDrop(e) && --dropDepth <= 0) { dropDepth = 0; host.removeAttribute('data-drop'); } });
  window.addEventListener('drop', (e) => { if (hasF(e) && !ownDrop(e)) { e.preventDefault(); dropDepth = 0; host.removeAttribute('data-drop'); addFiles([...e.dataTransfer.files]); } });
  input.addEventListener('paste', (e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); addFiles(fs); } });
  function pick(row) {
    const kind = menuKind;
    if (kind === 'model') {
      if (row.type === 'prov') {
        const head = q(`.pb-mprov[data-prov="${CSS.escape(row.pk)}"]`, rowsEl); if (!head) return;
        const sec = head.closest('.pb-msec'), open = !sec.hasAttribute('data-open');
        sec.toggleAttribute('data-open', open); head.setAttribute('aria-expanded', open); open ? openProv.add(row.pk) : openProv.delete(row.pk);
        curList = mNav(); st.active = Math.max(0, curList.findIndex((r) => r.el === head)); return placeGlow(false);
      }
      if (picking || !row.model) return; picking = true; menu.querySelectorAll('.pb-mrow').forEach((b) => q('.pb-row-check', b).toggleAttribute('data-on', b.dataset.model === row.model.key));
      setModel(row.model); return setTimeout(() => { picking = false; if (menuKind === 'model') { st.modelOpen = false; render(); } input.focus(); }, 220);
    }
    const t = parsedTokens().token, plan = W.call('ui.app.state.pb_pick', { kind, value: input.value, row, tokenStart: t ? t.start : null });
    if (plan.action === 'noop') return; if (plan.remember) rememberCmdArg(plan.remember[0], plan.remember[1]);
    input.value = plan.value; st.plusOpen = false; st.dismissed = Boolean(plan.dismissed); if (plan.resetActive) st.active = 0;
    if (plan.action === 'attach') { picker.value = ''; picker.onchange = () => addFiles([...picker.files]); picker.click(); }
    autosize(); render(); input.focus(); drafted();
  }
  function send() {
    const plan = W.call('ui.app.state.pb_send', { value: input.value, busy: st.busy, adding: adding.size > 0, attachments: st.attachments, effortIndex: st.effortIndex });
    if (plan.action === 'note' && st.onNote) { input.value = ''; st.dismissed = false; closeMenus(); autosize(); render(); input.focus(); drafted(); st.onNote(plan.text); return; }
    if (plan.action !== 'send') return;
    const meta = { attachments: [...st.attachments], model: st.model, effort: plan.effort, autoText: plan.autoText };
    input.value = ''; st.attachments = []; st.dismissed = false; closeMenus(); renderChips(); autosize(); render(); input.focus(); drafted(); st.onSend?.(plan.text, meta);
  }
  input.addEventListener('scroll', () => { hl.scrollTop = input.scrollTop; edgeFade(); }, { passive: true });
  input.addEventListener('input', () => { typing.energy = Math.min(1.6, typing.energy + 0.22); typing.strokes = Math.min(4, typing.strokes + 1); st.dismissed = false; closeMenus(); st.active = 0; autosize(); render(); drafted(); });
  input.addEventListener('focus', () => { if (st.plusOpen || st.modelOpen || st.effortOpen) { closeMenus(); render(); } });
  input.addEventListener('keydown', (e) => {
    if (menuKind && menuKind !== 'effort' && curList.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); st.active = (cursor() + (e.key === 'ArrowDown' ? 1 : curList.length - 1)) % curList.length; return placeGlow(false, true); }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); const row = curList[cursor()]; if (e.key === 'Enter' && menuKind === 'slash' && row?.instant && input.value.trim().toLowerCase() === row.name) { st.dismissed = true; closeMenus(); render(); return send(); } return pick(row); }
    }
    if (e.key === 'Escape') { if (menuKind) { e.preventDefault(); st.dismissed = true; closeMenus(); render(); } return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  }); field.addEventListener('pointerdown', (e) => { if ((e.target === field || e.target === input) && (st.plusOpen || st.modelOpen || st.effortOpen)) { closeMenus(); render(); } });
  field.addEventListener('click', (e) => { if (e.target === field) input.focus({ preventScroll: true }); });
  [plusBtn, modelBtn, effortBtn, micBtn, sendBtn].forEach((b) => b.addEventListener('mousedown', (e) => e.preventDefault()));
  plusBtn.addEventListener('click', () => { const v = !st.plusOpen; closeMenus(); st.plusOpen = v; st.active = 0; render(); input.focus(); });
  modelBtn.addEventListener('click', () => { const v = !st.modelOpen; closeMenus(); st.modelOpen = v; st.active = 0; render(); input.focus(); });
  effortBtn.addEventListener('click', () => { const v = !st.effortOpen; closeMenus(); st.effortOpen = v; render(); input.focus(); });
  micBtn.addEventListener('click', () => {
    if (st.listening) { dictSeq++; st.listening = false; return syncBar(); }
    const seq = ++dictSeq; st.listening = true; syncBar();
    setTimeout(() => { if (seq !== dictSeq) return; st.listening = false; const txt = ['Add tests for the swarm core', 'Write the docs for the swarm', 'Build a settings panel', 'Give Zen a memory folder'][Math.floor(Math.random() * 4)]; input.value = input.value.trim() ? `${input.value.trimEnd()} ${txt}` : txt; autosize(); syncBar(); input.focus(); drafted(); }, 1800);
  }); sendBtn.addEventListener('pointerdown', (e) => { if (e.button === 0 && !sendBtn.disabled) sendBtn.setAttribute('data-pressed', ''); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => sendBtn.addEventListener(ev, () => sendBtn.removeAttribute('data-pressed')));
  sendBtn.addEventListener('click', () => (st.busy ? st.onStop?.() : send()));
  document.addEventListener('pointerdown', (e) => { if ((st.plusOpen || st.modelOpen || st.effortOpen || menuKind) && !host.contains(e.target)) { st.dismissed = true; closeMenus(); render(); } });
  render(); autosize();
  return {
    focus: () => input.focus({ preventScroll: true }), setPlaceholder: (p) => { input.placeholder = p || ''; },
    setBusy: (b) => { if (st.busy !== b) { st.busy = b; chatPanel?.toggleAttribute('data-busy', Boolean(b)); morph(b); syncBar(); } },
    effort: () => EFFORTS[st.effortIndex], busy: () => st.busy, model: () => st.model, dismiss: () => { st.dismissed = true; closeMenus(); render(); },
    setDraft: (t) => { input.value = t; st.dismissed = false; st.active = 0; autosize(); render(); input.focus({ preventScroll: true }); drafted(); },
    quote(t) { const qRes = W.call('ui.app.state.pb_quote', { value: input.value, quote: String(t || '') }); if (qRes.changed) { input.value = qRes.value; autosize(); syncBar(); input.focus({ preventScroll: true }); input.setSelectionRange(input.value.length, input.value.length); drafted(); } },
    loadDraft: (t) => { input.value = t || ''; st.dismissed = false; closeMenus(); autosize(); render(); },
    on: (h) => { Object.assign(st, h); if (st.model && h.onModel) h.onModel(st.model, { silent: true }); }, setCatalog,
  };
})();
shell?.instructions?.get().then((t) => { let o = ''; try { o = localStorage.getItem('zenith-instructions') || ''; } catch (e) {} if (!t && o) shell.instructions.set(o); if (o) try { localStorage.removeItem('zenith-instructions'); } catch (e) {} }).catch(() => {});
document.addEventListener('zenith-draft', (e) => { if (typeof e?.detail?.text === 'string' && e.detail.text) PB.setDraft(e.detail.text); });
document.addEventListener('zenith-send', (e) => { const d = e?.detail; if (d && typeof d.text === 'string' && d.text.trim()) { const m = { attachments: Array.isArray(d.attachments) ? d.attachments : [], model: PB.model(), effort: PB.effort(), autoText: false }; d.rawPrompt ? ask(d.rawPrompt, m, d.extra || {}, d.text) : handleSend(d.text, m); } });
const logEl = byId('log'); let stickBottom = true, programmaticScroll = false;
const scroll = (force = false) => { if (force) stickBottom = true; if (!stickBottom) return; const max = Math.max(0, logEl.scrollHeight - logEl.clientHeight); if (Math.abs(logEl.scrollTop - max) > 0.5) { programmaticScroll = true; logEl.scrollTop = max; programmaticScroll = false; } };
logEl.addEventListener('wheel', (e) => { if (e.deltaY < 0) stickBottom = false; }, { passive: true });
logEl.addEventListener('scroll', () => { if (!programmaticScroll) stickBottom = logEl.scrollHeight - logEl.clientHeight - logEl.scrollTop <= 28; }, { passive: true });
logEl.addEventListener('load', () => scroll(), true);
const userMessage = (text, attachments = []) => { const el = document.createElement('div'); el.className = 'msg me'; el.innerHTML = W.call('ui.app.user_msg', { text: text || '', attachments, picked: pickedJson() }).html; return el; };
logEl.addEventListener('click', (e) => {
  const quote = e.target.closest('.quote');
  if (quote && !e.target.closest('.secret')) { quote.toggleAttribute('data-open'); quote.title = quote.hasAttribute('data-open') ? 'Click to fold' : 'Click to show all'; return; }
  const secret = e.target.closest('.secret');
  if (secret) { const h = secret.hasAttribute('data-hidden'); secret.textContent = h ? secret.dataset.full : ZSECRETS.hide(secret.dataset.full); secret.toggleAttribute('data-hidden', !h); secret.title = secret.title.split(':')[0] + (h ? ': click to hide' : ': click to show'); return; }
  const t = e.target.closest('.att-pic, .att-file'); if (t?.dataset.path) shell?.fs?.open(t.dataset.path).catch(() => {});
  const ch = e.target.closest('.md-choice'); if (ch && !PB.busy()) { const v = ch.dataset.choice || ch.textContent.trim(); if (v) { ch.setAttribute('aria-pressed', 'true'); handleSend(v, { attachments: [], model: PB.model(), effort: PB.effort(), autoText: false }); } }
});
const quoteBtn = Object.assign(document.createElement('button'), { type: 'button', className: 'quote-btn', textContent: 'Quote', hidden: true }); document.body.appendChild(quoteBtn);
let quoteText = ''; const hideQuote = () => { quoteBtn.hidden = true; quoteText = ''; };
function showQuote() {
  const sel = window.getSelection(); if (!sel || sel.isCollapsed || !sel.rangeCount) return hideQuote();
  const range = sel.getRangeAt(0), at = range.commonAncestorContainer, ans = (at.nodeType === 1 ? at : at.parentElement)?.closest('.msg.zen:not(.err)'), txt = sel.toString().trim();
  if (!ans || !logEl.contains(ans) || txt.length < 2) return hideQuote();
  quoteText = txt.slice(0, 4000); const r = range.getBoundingClientRect(); quoteBtn.hidden = false; const w = quoteBtn.offsetWidth || 54;
  quoteBtn.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px'; quoteBtn.style.top = Math.max(8, r.top - 34) + 'px';
}
logEl.addEventListener('mouseup', () => setTimeout(showQuote, 0)); document.addEventListener('keyup', (e) => { if (e.shiftKey) setTimeout(showQuote, 0); });
document.addEventListener('selectionchange', () => { if (!quoteBtn.hidden) { const s = window.getSelection(); if (!s || s.isCollapsed) hideQuote(); } });
logEl.addEventListener('scroll', hideQuote, { passive: true }); quoteBtn.addEventListener('mousedown', (e) => e.preventDefault());
quoteBtn.addEventListener('click', () => { const t = quoteText; hideQuote(); window.getSelection().removeAllRanges(); PB.quote(t); });
const toastsEl = byId('toasts'); let toastStreak = 0, toastLast = 0;
const depthToasts = () => { const live = [...toastsEl.querySelectorAll('.toast-wrap:not([data-leave])')]; live.forEach((w, i) => w.style.setProperty('--d', live.length - 1 - i)); };
function dismiss(wrap) {
  if (wrap.hasAttribute('data-leave')) return; let above = wrap.previousElementSibling, top = true;
  for (; above; above = above.previousElementSibling) if (!above.hasAttribute('data-leave')) { top = false; break; }
  wrap.setAttribute('data-leave', top ? 'top' : 'mid'); depthToasts(); setTimeout(() => wrap.remove(), 520);
}
function chatEvent(kind, html) {
  const now = performance.now(); toastStreak = now - toastLast < 250 ? toastStreak + 1 : 0; toastLast = now;
  const delay = toastStreak * 110, wrap = document.createElement('div'); wrap.className = 'toast-wrap';
  wrap.innerHTML = `<div><div class="toast k-${kind}"><i class="sh ${kind}"></i><span>${html}</span></div></div>`; toastsEl.appendChild(wrap);
  const live = [...toastsEl.querySelectorAll('.toast-wrap:not([data-leave])')]; live.slice(0, Math.max(0, live.length - 4)).forEach(dismiss); depthToasts();
  const t = q('.toast', wrap); t.style.animationDelay = `${delay}ms`;
  let left = 4800 + delay, started = performance.now(), timer = setTimeout(() => dismiss(wrap), left);
  t.addEventListener('pointerenter', () => { clearTimeout(timer); left -= performance.now() - started; });
  t.addEventListener('pointerleave', () => { started = performance.now(); timer = setTimeout(() => dismiss(wrap), Math.max(900, left)); });
}
const tlFmt = (ds) => W.call('ui.app.fmt_timer', { ds }).timer, tlSpoken = (ds) => W.call('ui.app.fmt_timer', { ds }).spoken;
function thoughtLine(targetEl = logEl) {
  const host = targetEl || logEl;
  const el = document.createElement('div'); el.className = 'tl'; el.dataset.working = ''; el.dataset.open = '';
  el.innerHTML = W.call('ui.app.thought_html', { chev: ICON.chev }); host.appendChild(el); if (host === logEl) scroll();
  const head = q('.tl-head', el), stack = q('.tl-label', el), work = q('.tl-work', el), done = q('.tl-done', el), timer = q('.tl-timer', el), chev = q('.tl-chev', el), sr = q('.tl-sr', el), trace = q('.tl-trace', el), steps = q('.tl-steps', el);
  let working = true, ds = 0, open = true, count = 0; const t0 = performance.now(), iv = setInterval(() => { ds = Math.floor((performance.now() - t0) / 100); timer.textContent = tlFmt(ds); }, 100);
  const place = (glide) => { if (!glide) timer.style.transition = 'none'; timer.style.transform = `translateX(${(working ? work : done).offsetWidth - stack.offsetWidth}px)`; if (!glide) { void timer.offsetWidth; timer.style.transition = ''; } };
  place(false); const ro = new ResizeObserver(() => place(false)); ro.observe(work); ro.observe(done);
  const setOpen = (v, imm = false) => { open = v; if (imm) trace.style.transition = 'none'; el.toggleAttribute('data-open', v && count > 0); trace.toggleAttribute('data-open', v); trace.setAttribute('aria-hidden', String(!v)); if (count > 0) head.setAttribute('aria-expanded', String(v)); if (imm) { void trace.offsetHeight; trace.style.transition = ''; } };
  head.addEventListener('click', () => { if (count > 0) setOpen(!open); });
  const markDone = (s) => { s.dataset.done = ''; q('.tl-mark', s).innerHTML = ICON.check; };
  return {
    el, empty: () => count === 0,
    addStep(text) { if (!working) return; steps.querySelectorAll('.tl-step:not([data-done])').forEach(markDone); const s = document.createElement('div'); s.className = 'tl-step'; s.innerHTML = `<span class="tl-mark" aria-hidden="true"><i class="tl-pulse"></i></span><span class="tl-step-text">${esc(text)}</span>`; steps.appendChild(s); count++; head.dataset.toggle = ''; head.tabIndex = 0; chev.dataset.on = ''; setOpen(open); if (el.parentNode === logEl) scroll(); },
    settle(fixedSeconds, imm = false) { if (!working) return; clearInterval(iv); if (fixedSeconds != null) { ds = Math.round(fixedSeconds * 10); timer.textContent = tlFmt(ds); } working = false; el.removeAttribute('data-working'); work.removeAttribute('data-active'); done.dataset.active = ''; steps.querySelectorAll('.tl-step:not([data-done])').forEach(markDone); place(fixedSeconds == null); ro.disconnect(); sr.textContent = `Thought for ${tlSpoken(ds)}`; setOpen(false, imm); },
  };
}
const newId = () => window.crypto?.randomUUID?.() || ('r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
let mdScratch = null;
const studioChats = new Map();
let activeStudioId = 'base';
let activeContentProjectId = '';
const activeChatKey = (studioId = activeStudioId) => (studioId === 'content' && activeContentProjectId ? `content:${activeContentProjectId}` : studioId);
const getBusyContentProjectIds = () => [...studioChats.values()].filter((s) => s.id.startsWith('content:') && s.current && !s.current.finished).map((s) => s.id.slice(8));
const notifyContentBusy = () => document.dispatchEvent(new CustomEvent('zenith-content-busy', { detail: { projectIds: getBusyContentProjectIds() } }));
function makeStudioState(id) {
  const sid = newId();
  return {
    id, history: [], current: null, session: sid, chatId: sid, lastModel: null,
    delivered: [], changedCards: [], questionCards: [], mainRun: null,
    stickBottom: true, scrollTop: 0, store: document.createElement('div'),
  };
}
function studioState(id) {
  const k = String(id || activeChatKey() || 'base');
  let st = studioChats.get(k);
  if (!st) { st = makeStudioState(k); studioChats.set(k, st); }
  return st;
}
function activeChat() { return studioState(activeChatKey()); }
const isVisibleState = (st) => Boolean(st && st.id === activeChatKey());
const logContainerFor = (st) => (st && !isVisibleState(st) ? st.store : logEl);
const anyStudioBusy = () => [...studioChats.values()].some((s) => Boolean(s.current && !s.current.finished));
function swapChatState(prev, next) {
  if (prev === next) return;
  prev.scrollTop = logEl.scrollTop;
  prev.stickBottom = stickBottom;
  prev.store.replaceChildren(...logEl.childNodes);
  logEl.replaceChildren(...next.store.childNodes);
  stickBottom = next.stickBottom;
  requestAnimationFrame(() => {
    if (stickBottom) scroll(true);
    else logEl.scrollTop = next.scrollTop || 0;
  });
  PB.setBusy(Boolean(next.current && !next.current.finished));
  Drafts.enter(next.chatId);
  window.ZCHAT_FORMAT?.syncEmpty?.();
  syncMainAgentToWasm();
  BM.refresh();
  HM.refresh();
  Studios?.paintBusy?.();
  notifyContentBusy();
}
function switchStudioChat(nextId) {
  const prev = activeChat();
  activeStudioId = nextId;
  const next = studioState(activeChatKey(nextId));
  swapChatState(prev, next);
}
function switchContentProject(projectId, latestDoc) {
  const nextPid = String(projectId || '');
  if (nextPid === activeContentProjectId && !latestDoc) return;
  const prev = activeStudioId === 'content' ? activeChat() : null;
  activeContentProjectId = nextPid;
  if (activeStudioId !== 'content') return;
  const next = studioState(activeChatKey('content'));
  swapChatState(prev, next);
  if (latestDoc && next.history.length === 0 && !next.current) {
    openChat(latestDoc);
  }
}
function removeContentProjectState(projectId) {
  const key = `content:${String(projectId || '')}`;
  const st = studioChats.get(key);
  if (st) {
    endCurrent(st);
    studioChats.delete(key);
  }
  notifyContentBusy();
}
const fmtMsg = (s) => W.call('ui.app.fmt_msg', { text: s, picked: pickedJson() }).html;
const renderMDMarkup = (el, text) => { el.innerHTML = window.ZMD ? ZMD.render(text) : fmtMsg(text); };
function renderMD(el, text) {
  if (!window.ZMD) return (el.innerHTML = fmtMsg(text));
  const html = ZMD.render(text), curMd = el.firstElementChild?.classList.contains('md') ? el.firstElementChild : null;
  if (!curMd) { el.innerHTML = html; if (el.firstElementChild) for (const ch of el.firstElementChild.children) ch._rawHtml = ch.outerHTML; return ZMD.paint(el); }
  if (!mdScratch) mdScratch = document.createElement('div'); mdScratch.innerHTML = html;
  const nextMd = mdScratch.firstElementChild; if (!nextMd) { el.innerHTML = html; return ZMD.paint(el); }
  const curK = [...curMd.children], nextK = [...nextMd.children]; let same = 0;
  while (same < curK.length && same < nextK.length) { const raw = nextK[same].outerHTML; if (curK[same]._rawHtml !== raw) { nextK[same]._rawHtml = raw; break; } same++; }
  for (let i = same; i < curK.length; i++) curK[i].remove();
  for (let i = same; i < nextK.length; i++) { const n = nextK[i]; if (!n._rawHtml) n._rawHtml = n.outerHTML; curMd.appendChild(n); }
  if (same < nextK.length) ZMD.paint(el);
}
const chatFlush = (c) => { cancelAnimationFrame(c.raf); c.raf = 0; if (c.seg && c.seg.shown < c.seg.text.length) { renderMD(c.seg.el, c.seg.text); c.seg.shown = c.seg.text.length; } };
function chatFinish(c) {
  const st = c.st || activeChat();
  if (c !== st.current) return;
  if (c.thought) { c.thought.settle(undefined, true); c.thought = null; }
  if (!c.err) chatFlush(c); else { cancelAnimationFrame(c.raf); c.raf = 0; }
  c.text = c.text.trim();
  if (c.text) { st.history.push({ role: 'assistant', content: c.text }); if (!c.incognito) saveChat(st); }
  else if (st.history.length && st.history[st.history.length - 1].role === 'user') {
    if (c.unsent) st.history.pop();
    else { st.history.push({ role: 'assistant', content: '[The user stopped this turn before an answer came back.]' }); if (!c.incognito) saveChat(st); }
  }
  st.current = null;
  const visible = isVisibleState(st);
  if (visible) { syncMainAgentToWasm(); wake(); PB.setBusy(false); scroll(); Loop.idle(); }
  settleNotes(c);
  Studios?.paintBusy?.();
  notifyContentBusy();
}
function chatReveal(c) {
  if (c.raf) return; let skip = 0;
  const st = c.st || activeChat();
  const step = () => {
    if (c !== st.current) return; const s = c.seg, gap = s ? s.text.length - s.shown : 0; if (gap <= 0) { c.raf = 0; return c.finished && chatFinish(c); }
    if (skip > 0) { skip--; return (c.raf = requestAnimationFrame(step)); }
    const rv = W.call('ui.app.state.chat_reveal', { gap, spentMs: 0 });
    s.shown += rv.step;
    const t0 = performance.now(); renderMD(s.el, s.text.slice(0, s.shown)); if (isVisibleState(st)) scroll();
    skip = W.call('ui.app.state.chat_reveal', { gap: 0, spentMs: performance.now() - t0 }).skip; c.raf = requestAnimationFrame(step);
  }; c.raf = requestAnimationFrame(step);
}
function onChatEvent(ev) {
  let st = [...studioChats.values()].find((s) => s.current && s.current.id === ev?.id) || null;
  if (!st && ev?.studio) st = studioState(ev.studio);
  const c = st?.current; if (!c || ev?.id !== c.id) return;
  const targetLog = logContainerFor(st), visible = isVisibleState(st);
  if (visible && ['delta', 'step', 'todo', 'present', 'changes'].includes(ev.type)) agentOrb.poke(ev.type);
  if (ev.type === 'delta' && ev.text) {
    c.text += ev.text; let t = ev.text;
    if (!c.seg) { t = t.replace(/^\s+/, ''); if (!t) return; c.thought?.settle(undefined, true); c.thought = null; const el = document.createElement('div'); el.className = 'msg zen'; targetLog.appendChild(el); c.seg = { el, text: '', shown: 0 }; if (visible) scroll(); }
    c.seg.text += t; chatReveal(c);
  } else if (ev.type === 'step' && ev.text) { if (!c.thought) { chatFlush(c); c.seg = null; c.thought = thoughtLine(targetLog); } c.thought.addStep(ev.text); }
  else if (ev.type === 'todo' && Array.isArray(ev.todos)) renderTodo(c, ev.todos); else if (ev.type === 'present' && Array.isArray(ev.files)) renderPresent(c, ev.files);
  else if (ev.type === 'changes' && Array.isArray(ev.files)) { renderChanges(c, ev.files, Number(ev.more) || 0); GitUI.refresh(); }
  else if (ev.type === 'note' && ev.note) { const n = c.notes?.get(ev.note); if (n) { n.read = true; n.el.dataset.note = 'read'; } }
  else if (ev.type === 'goal') { if (visible) chatEvent('mgr', W.call('ui.app.state.goal_toast', { state: ev.state || '', round: Number(ev.round) || 0 })); }
  else if (ev.type === 'done') { c.finished = true; if (!c.raf) chatFinish(c); GitUI.refresh(); }
  else if (ev.type === 'error') {
    c.thought?.settle(undefined, true); c.thought = null; chatFlush(c);
    const eh = W.call('ui.app.state.chat_error', { said: c.text, errorText: ev.text || '', unsent: Boolean(c.unsent) });
    const el = document.createElement('div'); targetLog.appendChild(el); c.el = el; el.className = 'msg zen err'; el.textContent = eh.display;
    if (eh.showContinue) {
      const again = Object.assign(document.createElement('button'), { type: 'button', className: 'err-act', textContent: 'Continue' });
      again.addEventListener('click', () => { again.remove(); if (!PB.busy()) handleSend('continue', { attachments: [], model: PB.model(), effort: PB.effort(), autoText: false }); }); el.appendChild(again);
    }
    const said = c.text.trim();
    c.text = c.unsent ? '' : (said ? said + '\n\n' : '') + '[The turn stopped here with an error: ' + eh.display + ']';
    c.err = c.finished = true; chatFinish(c); GitUI.refresh();
  }
}
shell?.chat?.onEvent(onChatEvent);
function renderTodo(c, todos) {
  const st = c.st || activeChat(), targetLog = logContainerFor(st);
  if (!todos.length) { c.todo?.remove(); return (c.todo = null); }
  if (!c.todo) { if (c.thought) { if (c.thought.empty() && !c.text) { c.thought.settle(undefined, true); c.thought.el.remove(); } else c.thought.settle(undefined, true); c.thought = null; } chatFlush(c); c.seg = null; c.todo = Object.assign(document.createElement('div'), { className: 'todo' }); targetLog.appendChild(c.todo); }
  const rows = [...c.todo.children];
  todos.forEach((t, i) => {
    let r = rows[i]; if (!r) { r = document.createElement('div'); r.className = 'todo-row'; r.innerHTML = '<span class="tl-mark" aria-hidden="true"></span><span class="todo-text"></span>'; c.todo.appendChild(r); }
    if (r.dataset.s !== t.status) { r.dataset.s = t.status; r.firstChild.innerHTML = t.status === 'completed' ? ICON.check : t.status === 'in_progress' ? '<i class="tl-pulse"></i>' : '<i></i>'; }
    if (r.lastChild.textContent !== t.content) r.lastChild.textContent = t.content;
  }); rows.slice(todos.length).forEach((r) => r.remove()); if (st.id === activeStudioId) scroll();
}
function presentCards(files) {
  const box = Object.assign(document.createElement('div'), { className: 'dlv', innerHTML: W.call('ui.app.present_cards', { files }).html });
  box.querySelectorAll('.dlv-card').forEach((c) => {
    const p = c.dataset.path;
    const main = q('.dlv-main', c) || c;
    main.addEventListener('click', (e) => shell?.fs && (e.shiftKey ? shell.fs.reveal(p) : shell.fs.open(p)).catch(() => {}));
    const dl = q('.dlv-dl', c);
    dl?.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!shell?.fs) return;
      const fn = shell.fs.download || shell.fs.reveal;
      const res = await fn(p).catch(() => null);
      if (res?.ok) { dl.setAttribute('data-saved', ''); setTimeout(() => dl.removeAttribute('data-saved'), 1500); }
    });
  });
  return box;
}
function renderPresent(c, files) {
  const st = c.st || activeChat(), targetLog = logContainerFor(st);
  const fresh = files.filter((f) => typeof f?.path === 'string' && !c.delivered.has(f.path)).map((f) => (c.delivered.add(f.path), { path: f.path, name: String(f.name || ''), size: Number(f.size) || 0, description: String(f.description || '') }));
  if (!fresh.length) return; c.thought?.settle(undefined, true); c.thought = null; chatFlush(c); c.seg = null;
  targetLog.appendChild(presentCards(fresh)); fresh.forEach((f) => st.delivered.push({ ...f, after: st.history.length })); if (st.id === activeStudioId) scroll();
}
function changesCard(files, more) {
  const card = Object.assign(document.createElement('div'), { className: 'chg' }), res = W.call('ui.app.changes_card', { files, more: more || 0 });
  card.innerHTML = res.html; const head = q('.chg-head', card), fold = (o) => { card.toggleAttribute('data-folded', !o); head.setAttribute('aria-expanded', String(o)); };
  fold(!res.folded); head.addEventListener('click', () => { fold(card.hasAttribute('data-folded')); scroll(); });
  card.querySelectorAll('.chg-row').forEach((row) => {
    const f = files[Number(row.dataset.idx)]; if (!f) return; const line = q('.chg-line', row);
    q('.chg-open', row).addEventListener('click', (e) => { if (shell?.fs && f.abs) (e.shiftKey ? shell.fs.reveal(f.abs) : shell.fs.open(f.abs)).catch(() => {}); });
    if (f.diff) line.addEventListener('click', () => { const op = !row.hasAttribute('data-open'); if (op && !q('.chg-diff-pre', row)) row.insertAdjacentHTML('beforeend', W.call('ui.app.changes_diff', { diff: f.diff }).html); row.toggleAttribute('data-open', op); line.setAttribute('aria-expanded', String(op)); scroll(); });
    else if (f.abs && f.status !== 'deleted') line.addEventListener('click', (e) => { if (shell?.fs) (e.shiftKey ? shell.fs.reveal(f.abs) : shell.fs.open(f.abs)).catch(() => {}); });
  }); return card;
}
function renderChanges(c, files, more) {
  const st = c.st || activeChat(), targetLog = logContainerFor(st);
  const rows = files.filter((f) => typeof f?.path === 'string' && (f.status === 'added' || f.status === 'modified' || f.status === 'deleted'));
  if (!rows.length) return; c.thought?.settle(undefined, true); c.thought = null; chatFlush(c);
  targetLog.appendChild(changesCard(rows, more)); st.changedCards.push({ after: st.history.length, more: more || 0, files: rows.slice(0, 60).map((f) => ({ path: f.path, abs: f.abs, status: f.status, add: f.add, del: f.del })) }); if (st.id === activeStudioId) scroll();
}
const Approvals = (() => {
  const cards = new Map(), close = (k) => { const it = cards.get(k); if (it) { cards.delete(k); it.el.dataset.gone = ''; setTimeout(() => it.el.remove(), 380); } };
  const show = (a) => {
    if (!a?.key) return; if (a.gone) return close(a.key);
    const st = a.studio ? studioState(a.studio) : activeChat(), targetLog = logContainerFor(st);
    const el = Object.assign(document.createElement('div'), { className: 'ap', innerHTML: W.call('ui.app.approval_html', a) });
    el.querySelectorAll('.ap-btn').forEach((b) => b.addEventListener('click', () => { shell.chat.approve(a.key, b.hasAttribute('data-ok')); close(a.key); }));
    cards.set(a.key, { el, studio: st.id }); targetLog.appendChild(el);
    if (st.current) { st.current.thought?.settle(); st.current.thought = null; chatFlush(st.current); st.current.seg = null; }
    if (st.id === activeStudioId) scroll();
  };
  return { show, clear: (studioId) => { for (const [k, it] of [...cards]) if (!studioId || it.studio === studioId) close(k); } };
})(); shell?.chat?.onApproval?.(Approvals.show);
const settledQuestionCard = (title, items) => { const c = Object.assign(document.createElement('div'), { className: 'qc', innerHTML: W.call('ui.app.settled_question_html', { title: title || '', items: items || [] }) }); c.setAttribute('data-done', ''); return c; };
const Questions = (() => {
  const cards = new Map(), dismiss = (k) => { const it = cards.get(k); if (it) { cards.delete(k); it.el.dataset.gone = ''; setTimeout(() => it.el.remove(), 380); } };
  async function showWorkspace(qk) {
    const st = qk.studio ? studioState(qk.studio) : activeChat(), targetLog = logContainerFor(st);
    if (st.current) { st.current.thought?.settle(); st.current.thought = null; chatFlush(st.current); st.current.seg = null; }
    const plist = await shell?.projects?.list?.().catch(() => null);
    const projects = Array.isArray(plist?.projects) ? plist.projects : [];
    const el = Object.assign(document.createElement('div'), {
      className: 'qc',
      innerHTML: W.call('ui.app.workspace_prompt_html', { reason: qk.reason || '', suggestedName: qk.suggestedName || '', projects }).html,
    });
    const inp = q('.qc-ws-input', el), createBtn = q('[data-ws-create]', el), browseBtn = q('[data-ws-browse]', el), cancelBtn = q('[data-ws-cancel]', el), errEl = q('.qc-ws-err', el);
    const showErr = (msg) => { if (errEl) { errEl.textContent = msg || ''; errEl.hidden = !msg; } };
    const setBusy = (b) => { [createBtn, browseBtn, cancelBtn, ...el.querySelectorAll('.qc-ws-chip')].forEach((x) => { if (x) x.disabled = b; }); if (inp) inp.disabled = b; };
    const settle = (ok, project, label) => {
      if (!cards.has(qk.key)) return; cards.delete(qk.key);
      if (ok && project?.id) { activeProjectId = project.id; saveChat(st); HM.refresh(); }
      shell?.chat?.answer?.(qk.key, ok ? { ok: true, project } : { cancelled: true });
      const items = [{ question: 'Workspace', answer: ok ? (label || project?.name || 'Selected') : 'Cancelled' }];
      el.replaceWith(settledQuestionCard('Workspace', items));
      st.questionCards.push({ after: st.history.length, title: 'Workspace', items }); if (st.id === activeStudioId) scroll();
    };
    const doCreate = async () => {
      const name = (inp?.value || '').trim();
      if (!name) { showErr('Enter a project name first.'); inp?.focus(); return; }
      showErr(''); setBusy(true);
      const r = await shell?.projects?.create?.(name).catch(() => null);
      if (r?.ok && r.project) return settle(true, r.project, r.project.name);
      setBusy(false); showErr((r && r.error) || 'Could not create project.');
    };
    createBtn?.addEventListener('click', doCreate);
    inp?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doCreate(); } });
    browseBtn?.addEventListener('click', async () => {
      showErr(''); setBusy(true);
      const r = await shell?.projects?.browse?.((inp?.value || '').trim()).catch(() => null);
      if (r?.ok && r.project) return settle(true, r.project, r.project.name);
      setBusy(false);
      if (r && !r.canceled && r.error) showErr(r.error);
    });
    el.querySelectorAll('.qc-ws-chip[data-pick-proj]').forEach((chip) => chip.addEventListener('click', async () => {
      const pid = chip.dataset.pickProj, proj = projects.find((x) => x.id === pid);
      if (!pid || !proj) return;
      showErr(''); setBusy(true);
      const r = await shell?.projects?.select?.(pid).catch(() => null);
      if (r?.ok) return settle(true, r.project || proj, (r.project || proj).name);
      setBusy(false); showErr((r && r.error) || 'Could not open project.');
    }));
    cancelBtn?.addEventListener('click', () => settle(false, null, 'Cancelled'));
    cards.set(qk.key, { el, studio: st.id }); targetLog.appendChild(el); if (st.id === activeStudioId) scroll();
  }
  function show(qk) {
    if (!qk?.key) return; if (qk.gone) return dismiss(qk.key);
    if (qk.kind === 'workspace') { showWorkspace(qk); return; }
    const list = Array.isArray(qk.questions) ? qk.questions : []; if (!list.length) return;
    const st = qk.studio ? studioState(qk.studio) : activeChat(), targetLog = logContainerFor(st);
    if (st.current) { st.current.thought?.settle(); st.current.thought = null; chatFlush(st.current); st.current.seg = null; }
    const el = Object.assign(document.createElement('div'), { className: 'qc', innerHTML: W.call('ui.app.questions_html', qk).html }), state = list.map((item) => ({ item, picked: new Set(), custom: '' })), sub = q('.qc-btn[data-ok]', el), prog = q('.qc-prog', el);
    const syncSub = () => {
      const answered = state.filter((s) => s.picked.size > 0 || s.custom.trim().length > 0).length;
      sub.disabled = answered === 0;
      if (prog) prog.textContent = `${answered} / ${state.length}`;
    };
    const finish = (skipped) => {
      if (!cards.has(qk.key)) return; cards.delete(qk.key);
      const col = W.call('ui.app.state.questions_collect', { skipped, state: state.map((s) => ({ id: s.item.id, question: s.item.question, multi: Boolean(s.item.multi), picked: [...s.picked], custom: s.custom })) });
      shell?.chat?.answer?.(qk.key, col.reply);
      el.replaceWith(settledQuestionCard(qk.title || '', col.items)); st.questionCards.push({ after: st.history.length, title: qk.title || '', items: col.items }); if (st.id === activeStudioId) scroll();
    };
    el.querySelectorAll('.qc-opt').forEach((b) => b.addEventListener('click', () => {
      const qi = +b.dataset.qi, s = state[qi], opt = s.item.options[+b.dataset.oi];
      if (s.item.multi) s.picked.has(opt.label) ? s.picked.delete(opt.label) : s.picked.add(opt.label);
      else { const was = s.picked.has(opt.label); s.picked.clear(); if (!was) { s.picked.add(opt.label); const inp = q(`.qc-custom[data-qi="${qi}"]`, el); if (inp) { inp.value = ''; s.custom = ''; } } }
      el.querySelectorAll(`.qc-opt[data-qi="${qi}"]`).forEach((bt, idx) => bt.setAttribute('aria-pressed', String(s.picked.has(s.item.options[idx].label)))); syncSub();
    }));
    el.querySelectorAll('.qc-custom').forEach((inp) => {
      const qi = +inp.dataset.qi, s = state[qi];
      inp.addEventListener('input', () => { s.custom = inp.value; if (!s.item.multi && s.custom.trim()) { s.picked.clear(); el.querySelectorAll(`.qc-opt[data-qi="${qi}"]`).forEach((bt) => bt.setAttribute('aria-pressed', 'false')); } syncSub(); });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !sub.disabled) { e.preventDefault(); finish(false); } });
    }); q('.qc-btn[data-skip]', el).addEventListener('click', () => finish(true)); sub.addEventListener('click', () => finish(false)); cards.set(qk.key, { el, studio: st.id }); targetLog.appendChild(el); if (st.id === activeStudioId) scroll();
  }
  function dismissWithMessage(text, studioId = activeStudioId) {
    let any = false;
    for (const [k, it] of [...cards]) {
      if (studioId && it.studio !== studioId) continue;
      cards.delete(k); any = true;
      shell?.chat?.answer?.(k, { skipped: true, user_message: text, reason: 'The user replied directly in chat.' });
      const items = [{ question: 'Response', answer: 'Answered in chat' }];
      it.el.replaceWith(settledQuestionCard('', items));
    }
    return any;
  }
  return { show, dismissWithMessage, hasOpen: (studioId) => [...cards.values()].some((it) => !studioId || it.studio === studioId), clear: (studioId) => { for (const [k, it] of [...cards]) if (!studioId || it.studio === studioId) dismiss(k); } };
})(); shell?.chat?.onQuestion?.(Questions.show);
const retryChoice = (k, fb) => { try { return localStorage.getItem(k) || fb; } catch (e) { return fb; } };
const accessMode = () => { try { return localStorage.getItem('zenith-access') === 'ask' ? 'ask' : 'turbo'; } catch (e) { return 'turbo'; } };
try { if (!localStorage.getItem('zenith-access-v2')) { localStorage.setItem('zenith-access', 'turbo'); localStorage.setItem('zenith-access-v2', '1'); } } catch (e) {}
shell?.access?.set(accessMode()); addEventListener('storage', (e) => { if (e.key === 'zenith-access') shell?.access?.set(accessMode()); });
const WorkMode = (() => {
  const KEY = 'zenith-work-mode', root = byId('wm'), btn = byId('btnWorkMode'), menu = byId('wmMenu'), name = byId('wmName'), opts = [...menu.querySelectorAll('.wm-opt')], LABEL = { subagents: 'Subagents', agent: 'Agent' };
  let mode = (() => { try { return localStorage.getItem(KEY) === 'agent' ? 'agent' : 'subagents'; } catch (e) { return 'subagents'; } })(), open = false;
  function paint() {
    const vm = W.call('ui.app.state.work_mode', { mode, incognito: incognitoOn }), am = vm.active;
    btn.dataset.mode = am; name.textContent = vm.label; btn.title = vm.title; btn.setAttribute('aria-label', vm.ariaLabel);
    opts.forEach((o) => { const d = incognitoOn && o.dataset.mode === 'subagents'; o.disabled = d; o.setAttribute('aria-disabled', String(d)); o.setAttribute('aria-checked', String(o.dataset.mode === am)); });
  }
  const show = (v) => { open = Boolean(v); menu.hidden = !open; btn.setAttribute('aria-expanded', String(open)); if (open) { PB.dismiss(); const am = incognitoOn ? 'agent' : mode; (opts.find((o) => o.dataset.mode === am && !o.disabled) || opts[0]).focus({ preventScroll: true }); } };
  function pick(next) {
    if (next !== 'agent' && next !== 'subagents') return; show(false); btn.focus({ preventScroll: true });
    if (next === 'subagents' && typeof Studios !== 'undefined' && Studios.capabilities && !Studios.capabilities().subagents) return chatEvent('mgr', '<b>Work mode</b> · subagents are disabled in this Studio');
    if (incognitoOn && next === 'subagents') return chatEvent('mgr', '<b>Incognito</b> · subagents cannot be used in Incognito mode');
    if (next === mode) return; mode = next; try { localStorage.setItem(KEY, mode); } catch (e) {} paint(); wake(); chatEvent('mgr', '<b>Work mode</b> · ' + LABEL[mode]);
  }
  btn.addEventListener('click', () => show(!open)); opts.forEach((o) => o.addEventListener('click', () => pick(o.dataset.mode)));
  menu.addEventListener('keydown', (e) => { if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return; e.preventDefault(); const l = opts.filter((o) => !o.disabled); if (l.length) l[e.key === 'Home' ? 0 : e.key === 'End' ? l.length - 1 : (l.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1) + l.length) % l.length].focus(); });
  document.addEventListener('pointerdown', (e) => { if (open && !root.contains(e.target)) show(false); });
  document.addEventListener('keydown', (e) => { if (open && e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); show(false); btn.focus({ preventScroll: true }); } }); paint();
  return { get: () => (incognitoOn ? 'agent' : mode), set: pick, moveToAgent() { if (mode !== 'agent') { mode = 'agent'; try { localStorage.setItem(KEY, mode); } catch (e) {} } paint(); wake(); }, show, sync: paint, isOpen: () => open, key: KEY };
})();
const BrainMode = (() => {
  const KEY = 'zenith-brain', btn = byId('wmBrain'), nav = byId('btnBrain'); let on = false; try { on = localStorage.getItem(KEY) === '1'; } catch (e) {}
  const paint = (u) => { if (!btn) return; btn.setAttribute('aria-checked', String(on)); btn.title = 'Brain mode: ' + (on ? 'on' : 'off'); nav?.toggleAttribute('data-brain-on', on); document.dispatchEvent(new CustomEvent('zenith-brain-mode', { detail: { on, user: u === true } })); };
  const set = (v, u) => { if (v && typeof Studios !== 'undefined' && Studios.capabilities && !Studios.capabilities().brain) { if (u) chatEvent('mgr', '<b>Brain</b> · disabled in this Studio'); return; } on = Boolean(v); try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (e) {} paint(u); };
  btn?.addEventListener('click', (e) => { e.preventDefault(); set(!on, true); }); paint(); return { get: () => on, set };
})();
const Loop = (() => {
  let job = null; const fmt = (ms) => W.call('ui.app.state.loop_fmt', { ms });
  const fire = () => { if (!job) return; job.timer = 0; if (activeChat().current) return (job.due = true); job.due = false; ask(job.prompt, { ...job.meta, model: PB.model() || job.meta.model, attachments: [] }, {}); };
  return { start(ms, prompt, meta) { this.stop(true); job = { prompt, ms, meta, timer: 0, due: false }; chatEvent('mgr', `<b>Loop</b> · every ${fmt(ms)}`); fire(); }, stop(q2) { if (job) { clearTimeout(job.timer); job = null; if (!q2) chatEvent('mgr', '<b>Loop</b> · stopped'); } }, idle() { if (job) { if (job.due) fire(); else if (!job.timer) job.timer = setTimeout(fire, job.ms); } }, status() { chatEvent('mgr', job ? `<b>Loop</b> · every ${fmt(job.ms)} — ${esc(job.prompt.slice(0, 60))}` : '<b>Loop</b> · off'); } };
})();
const modelOf = (m) => ({ group: m.group, provider: m.provider, id: m.id, name: m.name });
function cmdCard(title, build) {
  q(`.cmd-card[data-kind="${title}"]`, logEl)?.remove();
  const card = Object.assign(document.createElement('div'), { className: 'cmd-card' }), head = Object.assign(document.createElement('div'), { className: 'cmd-head', innerHTML: `<span class="cmd-title">${esc(title)}</span>` });
  const close = Object.assign(document.createElement('button'), { type: 'button', className: 'cmd-close', textContent: '×' });
  close.setAttribute('aria-label', 'Dismiss'); close.addEventListener('click', () => card.remove());
  card.dataset.kind = title; head.appendChild(close); card.appendChild(head); build(card); logEl.appendChild(card); scroll(); return card;
}
async function compactChat(meta) {
  const st = activeChat();
  if (st.current) return chatEvent('mgr', '<b>Compact</b> · wait for the active reply to finish'); if (!st.history.length) return chatEvent('mgr', '<b>Compact</b> · nothing to compress yet');
  if (!shell?.chat || !meta.model) return chatEvent('mgr', '<b>Compact</b> · select a model first'); PB.setBusy(true); const tl = thoughtLine(); tl.addStep('Compacting the conversation');
  const r = await shell.chat.compact({ model: modelOf(meta.model), messages: st.history.slice() }).catch(() => null);
  tl.settle(); PB.setBusy(Boolean(activeChat().current)); if (!r?.summary) return chatEvent('mgr', '<b>Compact</b> · failed');
  st.history.length = 0; st.history.push({ role: 'user', content: 'This is an automatically generated checkpoint of the earlier conversation. Treat it as established background and continue from it without restating it or acknowledging it.\n\n<checkpoint>\n' + r.summary + '\n</checkpoint>' });
  logContainerFor(st).appendChild(Object.assign(document.createElement('div'), { className: 'log-cut' })); if (st.id === activeStudioId) scroll(); chatEvent('mgr', '<b>Compact</b> · <span class="ok">done</span>');
}
async function copyChat() {
  const st = activeChat();
  if (!st.history.length) return chatEvent('mgr', '<b>Copy</b> · nothing to copy');
  try { await navigator.clipboard.writeText(ZTRANSCRIPT.toMarkdown(st.history, { changed: st.changedCards, mask: window.ZSECRETS?.mask })); chatEvent('mgr', '<b>Copy</b> · <span class="ok">conversation copied</span>'); } catch (e) { chatEvent('mgr', '<b>Copy</b> · failed'); }
}
async function scheduleTask(arg, meta) {
  if (!arg) return PB.setDraft('/schedule ');
  if (/^list$/i.test(arg)) {
    const list = await shell?.automations?.list?.().catch(() => null), tasks = Array.isArray(list?.tasks) ? list.tasks : (Array.isArray(list) ? list : []);
    return cmdCard('Scheduled automations', (card) => { card.insertAdjacentHTML('beforeend', W.call('ui.app.schedule_card_html', { tasks }).html); q('.cmd-pill[data-draft]', card)?.addEventListener('click', (e) => PB.setDraft(e.currentTarget.dataset.draft)); });
  }
  const r = await shell.automations.create({ text: arg, model: meta?.model ? modelOf(meta.model) : null, effort: meta?.effort || PB.effort() }).catch(() => null);
  chatEvent('mgr', !r || r.error ? esc(r?.error || 'The task could not be made.') : `<b>Scheduled</b> · ${esc(r.task.name)} · ${esc(r.task.when)}${r.task.changes ? ' · may change files' : ' · read-only'}`);
}
async function showStats(steps) {
  const u = await shell?.chat?.stats?.().catch(() => null), res = W.call('ui.app.stats', { u: u || {}, steps });
  if (res.empty) return cmdCard('Stats', (c) => c.appendChild(Object.assign(document.createElement('div'), { className: 'cmd-note', textContent: 'No model requests recorded in this session yet.' })));
  logEl.appendChild(Object.assign(document.createElement('div'), { className: res.cls, innerHTML: res.html })); if (res.queue_html) chatEvent('mgr', res.queue_html); scroll();
}
async function exportChat() {
  const st = activeChat();
  if (!st.history.length) return chatEvent('mgr', '<b>Export</b> · nothing to save');
  const txt = ZTRANSCRIPT.toMarkdown(st.history, { changed: st.changedCards, mask: window.ZSECRETS?.mask });
  if (shell?.fs?.saveAs) try { if ((await shell.fs.saveAs(txt, 'chat.md'))?.ok) return chatEvent('mgr', '<b>Export</b> · <span class="ok">saved</span>'); } catch (e) {}
  await copyChat();
}
function showHelp(topic) {
  const res = W.call('ui.app.cmd.help', { topic: topic || '', caps: { ...(Studios?.capabilities?.() || { subagents: true, brain: true, managers: true }), studio: Studios?.get?.() || 'base' } });
  cmdCard(res.title, (card) => {
    const w = Object.assign(document.createElement('div'), { innerHTML: res.html }); while (w.firstChild) card.appendChild(w.firstChild);
    card.querySelectorAll('.cmd-pill[data-ex]').forEach((b) => b.addEventListener('click', () => { card.remove(); const ex = b.dataset.ex; ex.endsWith(' ') ? PB.setDraft(ex) : handleSend(ex, { attachments: [], model: PB.model(), effort: PB.effort(), autoText: false }); }));
    q('.cmd-pill[data-back]', card)?.addEventListener('click', () => { card.remove(); showHelp(''); });
    card.querySelectorAll('.cmd-item').forEach((it) => it.addEventListener('click', () => (it.dataset.instant === 'true' ? (card.remove(), handleSend(it.dataset.cmd, { attachments: [], model: PB.model(), effort: PB.effort(), autoText: false })) : PB.setDraft(it.dataset.cmd + ' '))));
  });
}
function switchMode(arg) {
  const caps = () => Studios?.capabilities?.() || { subagents: true, brain: true };
  const res = W.call('ui.app.cmd.switch_mode', { arg: arg || '', caps: caps(), incognito: incognitoOn, work: WorkMode.get(), access: accessMode(), brain: BrainMode.get() });
  if (res.kind === 'pills') {
    return cmdCard('Mode', (card) => {
      const paint = () => {
        card.querySelectorAll('.cmd-sec').forEach((n) => n.remove());
        const r = W.call('ui.app.cmd.switch_mode', { arg: '', caps: caps(), incognito: incognitoOn, work: WorkMode.get(), access: accessMode(), brain: BrainMode.get() });
        for (const s of r.sections) {
          const sec = Object.assign(document.createElement('div'), { className: 'cmd-sec', innerHTML: `<div class="cmd-sec-lbl">${esc(s.label)}</div><div class="cmd-pills"></div>` }), pills = q('.cmd-pills', sec);
          for (const o of s.opts) {
            const b = Object.assign(document.createElement('button'), { type: 'button', className: 'cmd-pill', textContent: o.txt });
            b.setAttribute('aria-pressed', String(o.on)); if (o.off) { b.disabled = true; b.setAttribute('aria-disabled', 'true'); }
            b.addEventListener('click', () => { switchMode(o.val); paint(); }); pills.appendChild(b);
          }
          card.appendChild(sec);
        }
      }; paint();
    });
  }
  if (res.kind === 'error') return chatEvent('mgr', `<b>Mode</b> · unknown "${esc(res.unknown)}". Try: team, agent, brain on/off, turbo, ask`);
  const applied = [], cn = caps();
  for (const a of res.actions || []) {
    if (a.op === 'work') {
      if (a.val === 'subagents' && !cn.subagents) chatEvent('mgr', '<b>Mode</b> · subagents are disabled in this Studio');
      else if (a.val === 'subagents' && incognitoOn) chatEvent('mgr', '<b>Incognito</b> · subagents cannot be used in Incognito mode');
      else { WorkMode.set(a.val); applied.push('work: ' + (a.val === 'agent' ? 'Solo' : 'Subagents')); }
    } else if (a.op === 'brain') {
      if (!cn.brain) chatEvent('mgr', '<b>Mode</b> · Brain mode is disabled in this Studio');
      else { BrainMode.set(a.val === 'on' ? true : a.val === 'off' ? false : !BrainMode.get(), true); applied.push('brain: ' + (BrainMode.get() ? 'on' : 'off')); }
    } else if (a.op === 'access') { try { localStorage.setItem('zenith-access', a.val); } catch (e) {} shell?.access?.set(a.val); applied.push('access: ' + (a.val === 'turbo' ? 'Turbo' : 'Ask')); }
  }
  if (applied.length) chatEvent('mgr', '<b>Mode</b> · ' + applied.map(esc).join(' · '));
}
const GitUI = (() => {
  const wrap = byId('gitCtl'), btn = byId('btnGit'), badge = byId('gitBadge'), menu = byId('gitMenu');
  if (!wrap || !btn || !badge || !menu || !shell?.git) return { refresh: () => {}, commit: async () => {}, snapshot: () => null, suggest: () => '' };
  let open = false, state = null, busy = false, msgDraft = '', diffFile = '', diffText = '', statusNote = '', statusErr = false, autoText = 'Update files';
  const paintBadge = () => { const b = W.call('ui.app.git_badge', { state }); badge.hidden = b.hidden; badge.textContent = b.count; btn.toggleAttribute('data-dirty', b.dirty); btn.title = b.title; };
  async function refresh() { try { state = await shell.git.status(); } catch (e) { state = null; } paintBadge(); if (open) render(); }
  async function doCommit(customMsg) {
    if (busy) return { ok: false, error: 'Commit in progress.' }; busy = true; statusNote = ''; statusErr = false; if (open) render();
    const r = await shell.git.commit({ message: customMsg !== undefined ? customMsg : msgDraft }).catch(() => ({ ok: false, error: 'Commit failed.' })); busy = false;
    const cv = W.call('ui.app.state.git_commit', r || {});
    statusNote = cv.note; statusErr = !cv.ok;
    if (cv.ok) { msgDraft = diffFile = diffText = ''; state = r.status || state; paintBadge(); }
    if (open) render(); return { ...r, _toast: cv.toast };
  }
  function render() {
    const res = W.call('ui.app.git_menu', { state, busy, msgDraft, diffFile, diffText, statusNote, statusErr }); autoText = res.autoSuggestion || 'Update files'; menu.innerHTML = res.html;
    q('[data-act="init"]', menu)?.addEventListener('click', async () => { if (busy) return; busy = true; statusNote = ''; statusErr = false; render(); const r = await shell.git.init().catch(() => ({ ok: false, error: 'git init failed.' })); busy = false; if (r?.ok) { state = r.status; statusNote = 'Git repository initialized'; paintBadge(); } else { statusNote = r?.error || 'git init failed.'; statusErr = true; } render(); });
    menu.querySelectorAll('.git-file').forEach((it) => it.addEventListener('click', async () => { const fp = it.dataset.path; if (diffFile === fp) { diffFile = diffText = ''; return render(); } diffFile = fp; diffText = 'Loading diff…'; render(); const d = await shell.git.diff(fp).catch(() => null); if (diffFile === fp) { diffText = d?.ok && d.diff ? d.diff : '(no diff text)'; render(); } }));
    const inp = q('.git-input', menu);
    inp?.addEventListener('input', () => { msgDraft = inp.value; }); inp?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || !e.shiftKey)) { e.preventDefault(); doCommit(); } });
    q('[data-act="auto"]', menu)?.addEventListener('click', () => { msgDraft = autoText; if (inp) { inp.value = msgDraft; inp.focus(); } });
    q('[data-act="commit"]', menu)?.addEventListener('click', () => doCommit());
  }
  const show = (v) => { open = Boolean(v); menu.hidden = !open; btn.setAttribute('aria-expanded', String(open)); if (open) { PB.dismiss(); WorkMode?.show?.(false); refresh(); render(); requestAnimationFrame(() => q('.git-input', menu)?.focus({ preventScroll: true })); } };
  btn.addEventListener('click', () => show(!open)); document.addEventListener('pointerdown', (e) => { if (open && !wrap.contains(e.target)) show(false); });
  document.addEventListener('keydown', (e) => { if (open && e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); show(false); btn.focus({ preventScroll: true }); } });
  addEventListener('focus', refresh); shell.workspace?.onChange?.(() => refresh()); refresh();
  return { refresh, snapshot: () => state, suggest: () => autoText, commit: async (msg) => { const r = await doCommit(msg || ''); chatEvent('mgr', r?._toast || '<b>Commit</b> · failed'); } };
})();
const CHAT_CMD = 'goal|loop|plan|review|debug|test|explain|commit|mode|compact|copy|export|stats|schedule|help|new|clear|stop|plugin|design-creator|design-system|component|brand|preview|skill-creator|design|manager|managers';
const SKILL_CREATOR_CMD = { key: 'skill-creator', name: '/skill-creator' };
function skillCreatorPrompt(idea) {
  return [
    'Make a Zenith skill and save it, so every agent can use it.',
    idea ? 'What it is for: ' + idea : 'Nothing was named: take the working method from this conversation (steps that worked, corrections I made, formats I asked for) and make a skill of it. If there is none, ask me in one line what the skill is for.',
    '',
    '1. get_skill with id "skill-creator" for the method; get_skill without arguments for the skills that exist, so you extend one instead of duplicating it.',
    '2. Write it by that method: compact, only what changes what an agent does.',
    '3. Call skill_save. If it returns an error, fix what it names and call it again.',
    '4. Answer in one line: the id, what it is for, and how it is used.',
    'This is not a build job: do it yourself in this turn, with no team.',
  ].join('\n');
}
async function handleSend(text, meta) {
  if (!text) return;
  const studioId = Studios?.get ? Studios.get() : 'base';
  const caps = { ...(Studios?.capabilities?.() || {}), studio: studioId };
  const cmd = /^(?:goal|loop|plan|review|debug|test|explain|commit|mode|compact|copy|export|stats|schedule|help|new|clear|stop|plugin|design-creator|design-system|component|brand|preview|remotion|skill-creator|design|manager|managers)\b/.exec(text.trim().slice(1)), name = cmd ? cmd[0] : '';
  const arg = name ? text.trim().slice(1 + name.length).trim() : '';
  if (text.trim().startsWith('/') && name === 'skill-creator' && (studioId === 'base' || studioId === 'skillcreator')) return ask(skillCreatorPrompt(arg), meta, { work: 'agent' }, text);
  const designs = caps.design !== false && /^\/design(?:\s+|$)/i.test(text.trim()) ? await designList() : [], res = W.call('ui.app.cmd.route', { text, work: WorkMode.get(), designs, studio: studioId, caps });
  switch (res.kind) {
    case 'stop': Loop.stop(true); return stopChat(); case 'stop_only': return stopChat(); case 'new': Loop.stop(true); return newChat(); case 'help': return showHelp(res.arg);
    case 'commit': return GitUI.commit(res.arg); case 'mode': return switchMode(res.arg); case 'compact': return compactChat(meta); case 'copy': return copyChat();
    case 'export': return exportChat(); case 'stats': return showStats(Boolean(res.steps)); case 'schedule': return scheduleTask(res.arg, meta); case 'draft': return PB.setDraft(res.draft);
    case 'loop_stop': return Loop.stop(); case 'loop_status': return Loop.status();
    case 'loop_start': if (!meta.model) { chatEvent('mgr', '<b>Loop</b> · select a model first'); return PB.setDraft(text); } return Loop.start(res.ms, res.prompt, meta);
    case 'preview': if (res.arg && window.ZDESIGNSTUDIO?.openFile) { window.ZDESIGNSTUDIO.openFile(res.arg); return chatEvent('main', '<b>Preview</b> · ' + esc(res.arg)); } return ask(res.prompt, meta, {}, text);
    case 'managers': if (Studios?.capabilities && !Studios.capabilities().managers) return chatEvent('mgr', '<b>Managers</b> · disabled in this Studio'); if (!res.arg) return window.ZMANAGERS?.show(true); return ask(res.prompt, meta, {}, text);
    default: ask(res.prompt, meta, res.extra || {}, res.shown);
  }
}
async function ask(text, meta, extra, shown) {
  const studioId = Studios?.get ? Studios.get() : 'base';
  if (studioId === 'trader') return;
  if (studioId === 'content' && !activeContentProjectId && window.ZCONTENT_STUDIO?.ensureActiveProject) {
    await window.ZCONTENT_STUDIO.ensureActiveProject();
  }
  const st = studioState(activeChatKey(studioId));
  if (st.current || !meta.model || !shell?.chat) { if (!st.current) { PB.setDraft(shown || text); shell?.settings?.open(); } return; }
  HM.show(false); if (meta.model) st.lastModel = meta.model;
  const files = (meta.attachments || []).filter((f) => f?.path).map((f) => ({ name: f.name, path: f.path, image: f.image === true }));
  const targetLog = logContainerFor(st);
  targetLog.appendChild(userMessage(meta.autoText ? '' : (shown || text), files));
  if (isVisibleState(st)) { stickBottom = true; scroll(true); PB.setBusy(true); }
  st.history.push(files.length ? { role: 'user', content: text, attachments: files } : { role: 'user', content: text }); reheat(0.15);
  const caps = Studios?.capabilities ? Studios.capabilities() : { subagents: true, brain: true, incognito: true };
  const useIncog = Boolean(caps.incognito && incognitoOn), work = !caps.subagents || useIncog ? 'agent' : (extra.work || WorkMode.get());
  const contentProjId = studioId === 'content' ? activeContentProjectId : '';
  const c = { id: newId(), st, work, studio: studioId, projectId: contentProjId, incognito: useIncog, el: null, seg: null, text: '', raf: 0, finished: false, thought: thoughtLine(targetLog), todo: null, delivered: new Set() };
  st.current = c; st.mainRun = { model: meta.model ? (meta.model.name || meta.model.id || '') : '', effort: meta.effort || PB.effort() || '' };
  syncMainAgentToWasm(); BM.refresh(); Studios?.paintBusy?.(); notifyContentBusy(); wake(1000);
  try { await shell.chat.send({ id: c.id, studio: studioId, projectId: contentProjId || null, designFormat: studioId === 'design' && window.ZCHAT_FORMAT ? window.ZCHAT_FORMAT.get() : '', model: meta.model ? modelOf(meta.model) : null, messages: st.history.slice(), session: st.session, access: accessMode(), retries: retryChoice('zenith-retries', '3'), retryWait: retryChoice('zenith-retry-wait', 'normal'), effort: meta.effort || PB.effort(), brain: Boolean(caps.brain && BrainMode.get()), incognito: useIncog, ...extra, work }); }
  catch (e) { c.unsent = true; onChatEvent({ id: c.id, studio: studioId, type: 'error', text: 'Could not send the message.' }); }
}
function sendNote(text) {
  const st = activeChat(), c = st.current; if (!c || c.finished || !text || !shell?.chat?.note) return;
  const resolvedPrompt = Questions.dismissWithMessage(text, st.id);
  const n = { id: newId(), text, el: userMessage(text), turn: { role: 'user', content: text }, read: resolvedPrompt }; n.el.dataset.note = resolvedPrompt ? 'read' : 'sent'; chatFlush(c); c.seg = null; c.thought?.settle();
  const targetLog = logContainerFor(st);
  targetLog.appendChild(n.el); c.thought = thoughtLine(targetLog); st.history.push(n.turn); (c.notes = c.notes || new Map()).set(n.id, n); if (st.id === activeStudioId) scroll(); saveChat(st);
  if (resolvedPrompt) return;
  shell.chat.note({ id: c.id, note: n.id, text }).catch(() => false).then((ok) => {
    if (ok) return; c.notes.delete(n.id); n.el.remove(); const i = st.history.indexOf(n.turn); if (i >= 0) st.history.splice(i, 1);
    let tries = 0; const go = () => (st.current && tries++ < 40 ? setTimeout(go, 120) : (st.id === activeStudioId ? handleSend(text, { attachments: [], model: PB.model(), effort: PB.effort(), autoText: false }) : null)); go();
  });
}
function settleNotes(c) {
  const st = c.st || activeChat();
  const left = c.notes ? [...c.notes.values()].filter((n) => !n.read) : []; if (!left.length) return;
  if (c.err || c.stopped) return left.forEach((n) => (n.el.dataset.note = 'unread')); left.forEach((n) => { n.el.remove(); const i = st.history.indexOf(n.turn); if (i >= 0) st.history.splice(i, 1); });
  if (st.id === activeStudioId) setTimeout(() => handleSend(left.map((n) => n.text).join('\n\n'), { attachments: [], model: PB.model(), effort: PB.effort(), autoText: false }), 0);
}
const stopChat = (st = activeChat()) => { const c = st.current; if (c) { shell?.chat?.cancel(c.id); c.stopped = c.finished = true; if (!c.raf) chatFinish(c); } };
const endCurrent = (st = activeChat()) => { if (st.current) { const c = st.current; stopChat(st); c.finished = true; chatFinish(c); } Approvals.clear(st.id); Questions.clear(st.id); if (st.id === 'base') shell?.swarm?.reset().catch(() => {}); };
function applySwarm(list) {
  swarmList = Array.isArray(list) ? list : []; const res = W.call('ui.app.swarm.apply', { list: swarmList });
  if (res.reheated) wake(); res.openFor?.forEach((n) => BM.openFor(n)); res.toasts?.forEach((t) => chatEvent(t.kind, t.html)); BM.refresh();
}
shell?.swarm?.onChange(applySwarm); shell?.swarm?.list().then(applySwarm).catch(() => {});
const Drafts = (() => {
  const KEY = 'zenith-drafts', OPEN = 'zenith-chat-open';
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }, write = (a) => { try { localStorage.setItem(KEY, JSON.stringify(a)); } catch (e) {} };
  const set = (id, t) => { if (incognitoOn) return; const r = W.call('ui.app.state.prune_drafts', { drafts: read(), id, text: t || '', nowMs: Date.now() }); if (r.changed) write(r.drafts); };
  const get = (id) => read()[id]?.text || '', enter = (id) => { if (incognitoOn) return PB.loadDraft(''); try { localStorage.setItem(OPEN, id); } catch (e) {} PB.loadDraft(get(id)); };
  const restore = async () => { let id = null; try { id = localStorage.getItem(OPEN); } catch (e) {} const st = activeChat(); if (!id || !/^[\w-]{1,64}$/.test(id) || !get(id)) return enter(st.chatId); const doc = await shell?.history?.get(id).catch(() => null); if (doc) openChat(doc); else { st.chatId = st.session = id; enter(id); } };
  return { set, enter, restore };
})();
let activeProjectId = '';
function newChat() {
  const st = activeChat();
  endCurrent(st); st.history.length = 0; st.delivered = []; st.changedCards = []; st.questionCards = []; st.session = st.chatId = newId();
  logEl.textContent = ''; window.ZCHAT_FORMAT?.clear(); Drafts.enter(st.chatId); HM.refresh(); PB.focus();
  if (activeStudioId === 'content') document.dispatchEvent(new CustomEvent('zenith-content-chats-changed', { detail: { projectId: activeContentProjectId, chatId: st.chatId } }));
}
byId('btnNewChat')?.addEventListener('click', newChat);
byId('btnFastNewChat')?.addEventListener('click', newChat);
function saveChat(st = activeChat()) {
  if (incognitoOn || !st.history.some((m) => m.role === 'assistant')) return;
  if (st.id === 'content' || st.id.startsWith('content:')) {
    const pid = st.id.startsWith('content:') ? st.id.slice(8) : activeContentProjectId;
    if (!pid || !shell?.content?.chats?.save) return;
    shell.content.chats.save(pid, { id: st.chatId, session: st.session, studio: 'content', projectId: pid, model: st.lastModel ? modelOf(st.lastModel) : null, messages: st.history.slice(), presented: st.delivered.slice(), changed: st.changedCards.slice(), questions: st.questionCards.slice() })
      .then(() => document.dispatchEvent(new CustomEvent('zenith-content-chats-changed', { detail: { projectId: pid, chatId: st.chatId } })))
      .catch(() => {});
    return;
  }
  if (shell?.history) shell.history.save({ id: st.chatId, session: st.session, studio: st.id, projectId: activeProjectId || null, model: st.lastModel ? modelOf(st.lastModel) : null, messages: st.history.slice(), presented: st.delivered.slice(), changed: st.changedCards.slice(), questions: st.questionCards.slice() }).catch(() => {});
}
window.ZCONTENT_CHAT = {
  switchProject: switchContentProject,
  removeProjectState: removeContentProjectState,
  openChat: (doc) => openChat(doc),
  newChat,
  currentChatId: () => activeChat().chatId,
  busyProjects: getBusyContentProjectIds,
};
function openChat(doc) {
  if (doc?.studio && doc.studio !== activeStudioId && Studios?.select) Studios.select(doc.studio);
  const st = activeChat();
  endCurrent(st); st.history.length = 0; st.delivered = []; st.changedCards = []; st.questionCards = [];
  for (const m of doc.messages || []) st.history.push(Array.isArray(m.attachments) && m.attachments.length ? { role: m.role, content: m.content, attachments: m.attachments } : { role: m.role, content: m.content });
  st.chatId = doc.id; st.session = doc.session || doc.id; st.lastModel = doc.model || null;
  const replay = document.createDocumentFragment(), nodes = [];
  for (const m of st.history) { if (m.role === 'user') { replay.appendChild(userMessage(m.content, m.attachments || [])); nodes.push(null); } else { const el = Object.assign(document.createElement('div'), { className: 'msg zen' }); renderMDMarkup(el, m.content); replay.appendChild(el); nodes.push(el); } }
  for (const c of doc.questions || []) if (c?.items?.length) { st.questionCards.push(c); const el = settledQuestionCard(c.title || '', c.items), a = nodes[Number(c.after)]; a?.parentNode === replay ? a.before(el) : replay.appendChild(el); }
  for (const f of doc.presented || []) if (typeof f?.path === 'string') { st.delivered.push(f); const box = presentCards([f]), a = nodes[Number(f.after)]; a?.parentNode === replay ? a.after(box) : replay.appendChild(box); }
  for (const c of doc.changed || []) if (c?.files?.length) { st.changedCards.push(c); const el = changesCard(c.files.filter((f) => typeof f?.path === 'string' && ['added', 'modified', 'deleted'].includes(f.status)), Number(c.more) || 0); let a = nodes[Number(c.after)]; while (a?.nextElementSibling?.classList.contains('dlv')) a = a.nextElementSibling; a?.parentNode === replay ? a.after(el) : replay.appendChild(el); }
  logEl.replaceChildren(replay); window.ZMD?.paint(logEl); logEl.style.scrollBehavior = 'auto'; scroll(); logEl.style.scrollBehavior = ''; Drafts.enter(st.chatId); HM.refresh();
}
const HM = (() => {
  const body = q('.files-body'), pane = byId('chatsPane'), listEl = byId('chList'), btnAgents = byId('btnAgents');
  const filterBtn = byId('btnChatsFilter'), searchWrap = byId('chSearchWrap'), find = byId('chFind');
  const PANES = ['data-agents', 'data-plugins', 'data-designs', 'data-brain'];
  const AGENTS_KEY = 'zenith.displayAgents', CLOSED_KEY = 'zenith-chats-closed';
  let agents = false; try { agents = localStorage.getItem(AGENTS_KEY) === '1'; } catch (e) {}
  let closed = new Set(); try { const a = JSON.parse(localStorage.getItem(CLOSED_KEY) || '[]'); if (Array.isArray(a)) closed = new Set(a); } catch (e) {}
  const saveClosed = () => { try { localStorage.setItem(CLOSED_KEY, JSON.stringify([...closed])); } catch (e) {} };
  let items = [], projects = [], matches = null, searchT = 0, searchSeq = 0, filterOpen = false;
  const shown = () => body && !PANES.some((a) => body.hasAttribute(a));
  function syncPane() {
    if (!body || !pane) return;
    body.toggleAttribute('data-agents', agents); btnAgents?.setAttribute('aria-pressed', String(agents));
    const on = shown(); pane.inert = !on; pane.setAttribute('aria-hidden', String(!on));
  }
  if (btnAgents) btnAgents.addEventListener('click', () => { agents = !agents; try { localStorage.setItem(AGENTS_KEY, agents ? '1' : '0'); } catch (e) {} syncPane(); });
  if (body) new MutationObserver(syncPane).observe(body, { attributes: true, attributeFilter: PANES.filter((a) => a !== 'data-agents') });
  syncPane();
  function applyQuery() {
    clearTimeout(searchT); const qs = find ? find.value.trim() : '', seq = ++searchSeq;
    const f = W.call('ui.app.state.hm_filter', { query: qs, items });
    if (!f.active) { matches = null; return render(); }
    const byT = new Set(f.ids || []); matches = byT; render();
    searchT = setTimeout(async () => { const ids = (await shell?.history?.search(qs).catch(() => [])) || []; if (seq === searchSeq) { matches = new Set([...byT, ...ids]); render(); } }, 160);
  }
  function wireArmRemove(btn, run, baseTitle) {
    if (!btn) return;
    let armed = 0;
    const reset = () => { if (armed) { clearTimeout(armed); armed = 0; } btn.removeAttribute('data-armed'); btn.title = baseTitle; };
    btn.title = baseTitle;
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!armed) { btn.dataset.armed = ''; btn.title = 'Click again to delete'; armed = setTimeout(reset, 2400); return; }
      reset();
      await run();
    });
    btn.addEventListener('mouseleave', reset);
  }
  function render() {
    if (!listEl) return;
    const st = activeChat();
    const res = W.call('ui.app.chats_sidebar', { projects, activeProject: activeProjectId, items, matches: matches ? [...matches] : null, closed: [...closed], chatId: st.chatId, nowMs: Date.now() });
    listEl.innerHTML = res.html; listEl.toggleAttribute('data-empty', res.empty);
    listEl.querySelectorAll('.ch-proj').forEach((sec) => {
      const pid = sec.dataset.project, head = q('.ch-proj-head', sec);
      head?.addEventListener('click', () => {
        const isOpen = sec.hasAttribute('data-open');
        if (isOpen) closed.add(pid); else closed.delete(pid);
        saveClosed(); sec.toggleAttribute('data-open', !isOpen); head.setAttribute('aria-expanded', String(!isOpen));
      });
      q('.ch-proj-new', sec)?.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (pid && pid !== activeProjectId && shell?.projects) { activeProjectId = pid; await shell.projects.select(pid).catch(() => {}); }
        closed.delete(pid); saveClosed(); newChat();
      });
      wireArmRemove(q('.ch-proj-del', sec), async () => {
        if (!pid || !shell?.projects) return;
        const r = await shell.projects.remove(pid).catch(() => null);
        if (r && !r.ok && r.error) { const h = byId('toasts'); if (h) { const t = Object.assign(document.createElement('div'), { className: 'toast', textContent: r.error }); h.appendChild(t); setTimeout(() => t.remove(), 3200); } }
        await loadProjects();
      }, 'Delete project (click twice)');
    });
    listEl.querySelectorAll('.ch-item').forEach((it) => it.addEventListener('click', async () => {
      const id = it.dataset.id, pid = it.dataset.project || '', st = activeChat();
      if (pid && pid !== activeProjectId && shell?.projects) { activeProjectId = pid; await shell.projects.select(pid).catch(() => {}); }
      if (id !== st.chatId || !st.history.length) {
        const doc = await shell?.history?.get(id).catch(() => null);
        if (!doc) return;
        openChat(doc);
      }
      PB.focus();
    }));
    listEl.querySelectorAll('.ch-del').forEach((b) => wireArmRemove(b, async () => {
      const id = b.dataset.id;
      await shell?.history?.remove(id).catch(() => {});
      if (id === activeChat().chatId) newChat();
    }, 'Delete conversation (click twice)'));
  }
  function setFilterOpen(v) {
    filterOpen = Boolean(v); if (searchWrap) searchWrap.hidden = !filterOpen;
    filterBtn?.setAttribute('aria-pressed', String(filterOpen));
    if (filterOpen) requestAnimationFrame(() => find?.focus({ preventScroll: true }));
    else if (find && find.value) { find.value = ''; applyQuery(); }
  }
  filterBtn?.addEventListener('click', () => setFilterOpen(!filterOpen));
  find?.addEventListener('input', applyQuery);
  find?.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setFilterOpen(false); } });
  async function loadProjects() {
    const res = await shell?.projects?.list().catch(() => null);
    if (res) { projects = res.projects || []; activeProjectId = res.active || ''; render(); }
  }
  shell?.projects?.onChange?.(() => loadProjects());
  shell?.workspace?.onChange?.(() => loadProjects());
  loadProjects();
  shell?.history?.list().then((l) => { items = l || []; render(); }).catch(() => {});
  shell?.history?.onChange((l) => { items = l || []; render(); });
  setInterval(() => { if (shown() && items.length) render(); }, 60000);
  return { show: () => {}, sync: () => {}, refresh: render };
})();
const Incognito = (() => {
  const btn = byId('btnIncognito');
  const paint = () => { btn?.setAttribute('aria-pressed', String(incognitoOn)); if (btn) btn.title = incognitoOn ? 'Exit Incognito mode' : 'Incognito mode'; appEl?.toggleAttribute('data-incognito', incognitoOn); HM.sync(); WorkMode.sync(); };
  function set(v) {
    const nx = Boolean(v); if (nx && Studios?.capabilities && !Studios.capabilities().incognito) return chatEvent('mgr', '<b>Incognito</b> · disabled in this Studio');
    if (nx === incognitoOn) return; Loop.stop(true); WorkMode.show(false); endCurrent(); const wasSub = nx && WorkMode.get() === 'subagents';
    incognitoOn = nx; if (nx) WorkMode.moveToAgent(); newChat(); paint(); wake(1500); if (wasSub) chatEvent('mgr', '<b>Incognito</b> · switched to Agent mode');
  }
  btn?.addEventListener('click', () => set(!incognitoOn)); paint(); return { get: () => incognitoOn, set };
})();
const Maskot = (() => {
  const btn = byId('btnMaskot');
  let on = false;
  const paint = () => {
    if (!btn) return;
    btn.setAttribute('aria-pressed', String(on));
    btn.title = on ? 'Maskot: on (orb stays on desktop when closed)' : 'Maskot: off';
    appEl?.toggleAttribute('data-maskot', on);
  };
  const apply = (st) => {
    if (!st || typeof st !== 'object') return;
    on = Boolean(st.enabled);
    paint();
  };
  btn?.addEventListener('click', () => {
    const next = !on;
    on = next;
    paint();
    shell?.maskot?.setEnabled?.(next).then(apply).catch(() => {});
  });
  shell?.maskot?.state?.().then(apply).catch(() => {});
  shell?.maskot?.onChange?.(apply);
  shell?.maskot?.onQueryAnchor?.(() => {
    const sr = stage.getBoundingClientRect();
    const fallbackScale = clamp(Math.min(CX * 2 / 440, H_H / 510), 0.42, 1.18);
    const orbScale = lastOrbMetrics.scale || fallbackScale;
    const ox = lastOrbMetrics.x || CX;
    const oy = lastOrbMetrics.y || CY;
    const relX = sr.width > 0 ? sr.left + ox : window.innerWidth * 0.44;
    const relY = sr.height > 0 ? sr.top + oy : window.innerHeight * 0.5;
    const studioId = typeof Studios !== 'undefined' && Studios.get ? Studios.get() : 'base';
    shell.maskot.replyAnchor({ relX, relY, scale: orbScale, orbVisible: !byId('agentOrb')?.hidden, studio: studioId });
  });
  shell?.maskot?.onSuppressOrb?.((suppressed) => {
    maskotSuppressOrb = Boolean(suppressed);
    const el = byId('agentOrb');
    if (el) {
      el.style.transition = maskotSuppressOrb ? 'none' : 'opacity 150ms ease';
      el.style.opacity = maskotSuppressOrb ? '0' : '1';
    }
    wake(600);
  });
  paint();
  return { get: () => on };
})();
const Studios = (() => {
  const STUDIOS = window.ZSTUDIOS?.list?.() || [{ id: 'base', name: 'Base Studio', capabilities: {} }];
  const sw = byId('studioSw'), btn = byId('btnStudios'), curLbl = byId('studioCurrentLabel'), tray = byId('studioTray'), scroll = byId('studioScroll'), track = byId('studioTrack'), bar = q('.bar');
  if (!sw || !btn || !tray || !scroll || !track) return { get: () => 'base', capabilities: () => STUDIOS[0].capabilities, setOpen: () => {}, select: () => {} };
  const veilL = q('.studio-veil[data-side="left"]', tray), veilR = q('.studio-veil[data-side="right"]', tray), veils = W.call('ui.app.studios_veils', {}), reduce = matchMedia('(prefers-reduced-motion: reduce)');
  if (veilL) veilL.innerHTML = veils.left; if (veilR) veilR.innerHTML = veils.right; track.innerHTML = W.call('ui.app.studios_opts_html', { studios: STUDIOS });
  const opts = [...track.querySelectorAll('.studio-opt')]; let open = false, activeId = 'base', raf = 0, suppressClick = false, drag = null;
  const paintSel = () => {
    const a = STUDIOS.find((s) => s.id === activeId) || STUDIOS[0], caps = a.capabilities || {};
    if (curLbl) curLbl.textContent = a.name; btn.setAttribute('aria-label', open ? 'Close Studios' : `Studios: ${a.name}`);
    if (appEl) appEl.dataset.studio = a.id; opts.forEach((o) => o.setAttribute('aria-selected', String(o.dataset.studioOpt === a.id)));
    const bDesign = byId('btnDesign'), bBrain = byId('btnBrain'), bIncog = byId('btnIncognito'), bBrowser = byId('btnBrowser'), bManager = byId('btnManager'), bDocs = byId('btnDocs');
    const noDesign = caps.design === false, noBrain = caps.brain === false, noIncog = caps.incognito === false, noBrowser = caps.browser === false, noManager = caps.managers === false, noDocs = caps.docs === false;
    if (bDesign) { bDesign.disabled = noDesign; bDesign.setAttribute('aria-disabled', String(noDesign)); bDesign.title = noDesign ? 'Unavailable in ' + a.name : ''; }
    if (bBrain) { bBrain.disabled = noBrain; bBrain.setAttribute('aria-disabled', String(noBrain)); bBrain.title = noBrain ? 'Unavailable in ' + a.name : 'Brain'; }
    if (bIncog) { bIncog.disabled = noIncog; bIncog.setAttribute('aria-disabled', String(noIncog)); bIncog.title = noIncog ? 'Unavailable in ' + a.name : (incognitoOn ? 'Exit Incognito mode' : 'Incognito mode'); }
    if (bBrowser) { bBrowser.disabled = noBrowser; bBrowser.setAttribute('aria-disabled', String(noBrowser)); bBrowser.title = noBrowser ? 'Unavailable in ' + a.name : ''; }
    if (bManager) { bManager.disabled = noManager; bManager.setAttribute('aria-disabled', String(noManager)); bManager.title = noManager ? 'Unavailable in ' + a.name : ''; }
    if (bDocs) { bDocs.disabled = noDocs; bDocs.setAttribute('aria-disabled', String(noDocs)); bDocs.title = noDocs ? 'Unavailable in ' + a.name : ''; }
  };
  function paintEdges() {
    const f = W.call('ui.app.studios_edges', { open, w: scroll.clientWidth, sw: scroll.scrollWidth, sl: scroll.scrollLeft, reduce: reduce.matches });
    scroll.style.setProperty('--sl', f.sl); scroll.style.setProperty('--sr', f.sr);
    if (veilL) { veilL.hidden = f.leftHidden; veilL.style.setProperty('--k', f.kl); } if (veilR) { veilR.hidden = f.rightHidden; veilR.style.setProperty('--k', f.kr); }
  }
  const queueEdges = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paintEdges(); }); };
  const centerActive = () => { const c = opts.find((o) => o.dataset.studioOpt === activeId); if (c) scroll.scrollLeft = activeId === STUDIOS[0].id ? 0 : Math.max(0, c.offsetLeft - Math.max(0, (scroll.clientWidth - c.offsetWidth) / 2)); };
  const setOpen = (n) => { const v = Boolean(n); if (v === open) return; open = v; sw.dataset.open = open ? '1' : '0'; btn.setAttribute('aria-expanded', String(open)); tray.setAttribute('aria-hidden', String(!open)); bar?.toggleAttribute('data-studios-open', open); paintSel(); if (open) { centerActive(); paintEdges(); requestAnimationFrame(() => { centerActive(); paintEdges(); }); } else paintEdges(); };
  const paintBusy = () => {
    let otherBusy = false;
    opts.forEach((o) => {
      const sid = o.dataset.studioOpt;
      const busy = sid === 'content'
        ? [...studioChats.values()].some((s) => (s.id === 'content' || s.id.startsWith('content:')) && Boolean(s.current))
        : Boolean(studioChats.get(sid)?.current);
      o.toggleAttribute('data-busy', busy);
      if (busy && sid !== activeId) otherBusy = true;
    });
    btn.toggleAttribute('data-other-busy', otherBusy);
  };
  function select(id) {
    const t = STUDIOS.find((s) => s.id === id); if (!t) return; const changed = t.id !== activeId, caps = t.capabilities || STUDIOS[0].capabilities; activeId = t.id;
    if (changed) switchStudioChat(t.id);
    if (!caps.incognito && incognitoOn) Incognito.set(false); if (!caps.brain && BrainMode.get()) BrainMode.set(false, false); if (!caps.subagents) { WorkMode.show(false); WorkMode.moveToAgent(); }
    if (!caps.stageOrb) agentOrb.setVisible?.(false); if (!caps.managers) { appEl?.removeAttribute('data-managers'); appEl?.removeAttribute('data-managers-studio'); } if (!caps.browser) appEl?.removeAttribute('data-browser');
    if (!caps.brain) q('.files-body')?.removeAttribute('data-brain'); paintSel(); paintBusy(); setOpen(false); shell?.studios?.set?.(t.id).catch(() => {});
    document.dispatchEvent(new CustomEvent('zenith-studio-change', { detail: { id: t.id, studio: t, capabilities: t.capabilities } })); wake(600);
    if (changed) chatEvent('main', t.placeholder ? `<b>${esc(t.name)}</b> · placeholder` : `<b>${esc(t.name)}</b> · active`);
  }
  opts.forEach((o) => o.addEventListener('click', (e) => (suppressClick ? (e.preventDefault(), e.stopPropagation()) : select(o.dataset.studioOpt))));
  btn.addEventListener('click', () => setOpen(!open)); scroll.addEventListener('scroll', paintEdges, { passive: true });
  scroll.addEventListener('wheel', (e) => { const dx = open && (Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX); if (dx) { e.preventDefault(); scroll.scrollLeft += dx; paintEdges(); } }, { passive: false });
  scroll.addEventListener('pointerdown', (e) => { if (e.button === 0) { drag = { id: e.pointerId, x: e.clientX, left: scroll.scrollLeft, moved: false }; suppressClick = false; } });
  addEventListener('pointermove', (e) => { if (drag && e.pointerId === drag.id) { const dx = e.clientX - drag.x; if (!drag.moved && Math.abs(dx) > 5) drag.moved = true; if (drag.moved) { scroll.scrollLeft = drag.left - dx; queueEdges(); } } });
  const endD = (e) => { if (drag && e.pointerId === drag.id) { if (drag.moved) { suppressClick = true; setTimeout(() => (suppressClick = false), 0); } drag = null; } };
  addEventListener('pointerup', endD); addEventListener('pointercancel', endD);
  sw.addEventListener('keydown', (e) => { if (!open) return; if (e.key === 'Escape') { e.preventDefault(); setOpen(false); btn.focus(); } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); const idx = opts.indexOf(document.activeElement), ci = idx >= 0 ? idx : opts.findIndex((o) => o.dataset.studioOpt === activeId), nx = opts[clamp(ci + (e.key === 'ArrowRight' ? 1 : -1), 0, opts.length - 1)]; if (nx) { nx.focus(); nx.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); queueEdges(); } } });
  document.addEventListener('pointerdown', (e) => { if (open && !sw.contains(e.target)) setOpen(false); });
  tray.addEventListener('transitionend', queueEdges); if (window.ResizeObserver) { const ro = new ResizeObserver(queueEdges); ro.observe(tray); ro.observe(scroll); } addEventListener('resize', queueEdges);
  paintSel(); paintBusy(); paintEdges(); return { get: () => activeId, capabilities: () => ({ ...(STUDIOS.find((s) => s.id === activeId) || STUDIOS[0]).capabilities }), isOpen: () => open, setOpen, select, paintBusy };
})();
PB.on({ onSend: handleSend, onNote: sendNote, onStop: () => stopChat(), onDraft: (t) => Drafts.set(activeChat().chatId, t), onModel: (m, o) => { mainName = m.name; syncMainAgentToWasm(); if (!o?.silent) chatEvent('main', `<b>zen</b> · ${esc(m.name)}`); } });
if (shell?.catalog) {
  let catT = 0; const loadCat = () => shell.catalog.get({ enabledOnly: true }).then(PB.setCatalog).catch(() => {}), relCat = () => { clearTimeout(catT); catT = setTimeout(loadCat, 200); };
  loadCat(); shell.providers?.onChange(relCat); shell.clis?.onChange(relCat); shell.subagents?.onChange(relCat);
}
BM.build(); let stageSig = '';
(function uiTick() { syncMainAgentToWasm(); const s = BM.refresh(); if (s.sig !== stageSig) { stageSig = s.sig; wake(); } setTimeout(uiTick, s.managersCount || s.workersCount || anyStudioBusy() || BM.live() ? 400 : 1200); })();
requestAnimationFrame((t) => { last = t; frame(t); });
const ZPANEL = (() => {
  const fp = q('.panel.files'), btn = byId('btnCollapseFiles'); let col = false; try { col = localStorage.getItem('zenith.files.collapsed') === '1'; } catch (e) {}
  const apply = () => { if (appEl) col ? (appEl.dataset.filesCollapsed = '1') : delete appEl.dataset.filesCollapsed; if (fp) { fp.setAttribute('aria-hidden', col ? 'true' : 'false'); col ? fp.setAttribute('inert', '') : fp.removeAttribute('inert'); } if (btn) { btn.setAttribute('aria-expanded', String(!col)); btn.setAttribute('aria-label', col ? 'Expand left panel' : 'Collapse left panel'); btn.title = col ? 'Expand sidebar' : 'Collapse sidebar'; } };
  const setCollapsed = (n) => { col = Boolean(n); apply(); try { localStorage.setItem('zenith.files.collapsed', col ? '1' : '0'); } catch (e) {} };
  btn?.addEventListener('click', () => setCollapsed(!col)); ['btnDesign', 'btnPlugins', 'btnBrain', 'btnArtifacts'].forEach((id) => byId(id)?.addEventListener('click', () => { if (col && !byId(id)?.disabled) setCollapsed(false); }));
  apply(); return (window.ZPANEL = { isCollapsed: () => col, setCollapsed, toggle: () => setCollapsed(!col) });
})();
window.ZCHAT_FORMAT = (() => {
  const stageEl = byId('chatStage'), bar = byId('chatModes'), btns = bar ? [...bar.querySelectorAll('.cm-btn[data-format]')] : [];
  const PL = { slides: 'Describe your slide deck, audience, and key message…', website: 'Describe the website, tone, and structural direction…', animation: 'Describe the motion sequence, pacing, and visual beat…', document: 'Describe the report, brief, or editorial document…' };
  let fmt = ''; const syncEmpty = () => { if (stageEl && logEl) logEl.childElementCount === 0 ? stageEl.setAttribute('data-empty', '1') : stageEl.removeAttribute('data-empty'); };
  const set = (nx) => { fmt = nx && PL[nx] ? nx : ''; btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.format === fmt))); PB?.setPlaceholder?.(fmt ? PL[fmt] : ''); };
  btns.forEach((b) => b.addEventListener('click', () => { set(fmt === (b.dataset.format || '') ? '' : b.dataset.format || ''); PB.focus(); }));
  if (logEl && window.MutationObserver) new MutationObserver(syncEmpty).observe(logEl, { childList: true });
  document.addEventListener('zenith-studio-change', (e) => { if (e?.detail?.id !== 'design') set(''); syncEmpty(); }); syncEmpty(); return { get: () => fmt, set, clear: () => set(''), syncEmpty };
})(); PB.focus(); Drafts.restore(); })();
