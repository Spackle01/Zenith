(() => {
/* ---------- theme ---------- */
const root = document.documentElement;
try { const t = localStorage.getItem('zenith-theme'); if (t === 'light' || t === 'dark') root.dataset.theme = t; } catch (e) {}
// frames the stage is asked for (see "The stage is painted only while ..." below); declared first because the theme code wakes it
let wakeUntil = 0, kick = null;
function wake(ms = 300) { const t = performance.now() + ms; if (t > wakeUntil) wakeUntil = t; if (kick) kick(); }
const INK = { ink: '#f4f4f4', mute: '#707070', fg2: '#a6a6a6', fg3: '#707070', pane: '#101010' };
let lightTheme = false;
function readTheme() {
  const cs = getComputedStyle(root);
  lightTheme = cs.colorScheme.includes('light');
  const pane = cs.getPropertyValue('--pane').trim();
  if (/^#[0-9a-f]{6}$/i.test(pane)) INK.pane = pane;
  INK.ink = cs.getPropertyValue('--ink').trim() || INK.ink;
  INK.mute = cs.getPropertyValue('--fg-3').trim() || INK.mute;
  INK.fg2 = cs.getPropertyValue('--fg-2').trim() || INK.fg2;
  INK.fg3 = INK.mute;
  wake();
}
readTheme();
document.getElementById('theme').addEventListener('click', () => {
  const cur = getComputedStyle(root).colorScheme.includes('light') ? 'light' : 'dark';
  const next = cur === 'light' ? 'dark' : 'light';
  root.dataset.theme = next;
  try { localStorage.setItem('zenith-theme', next); } catch (e) {}
  readTheme();
});
matchMedia('(prefers-color-scheme: light)').addEventListener('change', readTheme);

/* ---------- desktop shell (Electron preload bridge) ---------- */
const shell = window.zenith || null;
const syncShellTheme = () => { if (shell) shell.theme.set(getComputedStyle(root).colorScheme.includes('light') ? 'light' : 'dark'); };
syncShellTheme();
document.getElementById('theme').addEventListener('click', syncShellTheme);
matchMedia('(prefers-color-scheme: light)').addEventListener('change', syncShellTheme);
addEventListener('storage', e => {
  if (e.key !== 'zenith-theme') return;
  if (e.newValue === 'light' || e.newValue === 'dark') root.dataset.theme = e.newValue; else delete root.dataset.theme;
  readTheme(); syncShellTheme();
});
{
  const q = s => document.querySelector('.winctl ' + s);
  const maxBtn = q('.wc-max');
  const ICON_MAX = maxBtn.innerHTML;
  const ICON_RESTORE = '<svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="2.2" y="3.8" width="6" height="6" rx="1.6"/><path d="M4.2 2.4h3.9a1.7 1.7 0 0 1 1.7 1.7V8"/></svg>';
  if (shell) {
    q('.wc-min').addEventListener('click', () => shell.window.minimize());
    maxBtn.addEventListener('click', () => shell.window.toggleMaximize());
    q('.wc-close').addEventListener('click', () => shell.window.close());
    shell.window.onState(({ maximized }) => {
      maxBtn.innerHTML = maximized ? ICON_RESTORE : ICON_MAX;
      maxBtn.setAttribute('aria-label', maximized ? 'Restore' : 'Maximize');
    });
  }
}

/* The top and bottom edge of the files list (fade and blur while it scrolls) is edges.js. */

/* ---------- workspace folder: New Folder + path in the top bar ---------- */
{
  const el = document.getElementById('barPath');
  const dirEl = el.querySelector('.bp-dir > span'), nameEl = el.querySelector('.bp-name');
  let cur = null;
  const paint = st => {
    const p = (st && st.path) || null;
    if (p === cur) return;
    const had = cur !== null;
    cur = p;
    if (!p) { el.removeAttribute('data-on'); return; }
    const sep = st.sep || '\\';
    let shown = p;
    if (st.home && p.toLowerCase().startsWith(st.home.toLowerCase())) shown = '~' + p.slice(st.home.length);
    if (shown.length > 1 && shown.endsWith(sep) && !/^[A-Za-z]:.$/.test(shown)) shown = shown.slice(0, -1);
    const i = shown.lastIndexOf(sep);
    const name = i >= 0 && i < shown.length - 1 ? shown.slice(i + 1) : shown;
    dirEl.textContent = i >= 0 && name !== shown ? shown.slice(0, i + 1) : '';
    nameEl.textContent = name;
    el.setAttribute('data-on', '');
    if (had) { el.removeAttribute('data-swap'); void el.offsetWidth; el.setAttribute('data-swap', ''); }
  };
  if (shell && shell.workspace) {
    shell.workspace.get().then(paint).catch(() => {});
    shell.workspace.onChange(paint);
  }
}

/* ---------- settings (own window) ---------- */
document.getElementById('btnSettings').addEventListener('click', () => { if (shell && shell.settings) shell.settings.open(); });

/* ---------- update checker ---------- */
// The main process (updater.cjs) looks for a newer release on its own; the button only shows what it found: dark when
// Zenith is up to date, lit when there is an update, spinning with a ring while it checks, downloads and installs.
// Pressing it installs the update, or checks right now when there is none.
const updBtn = document.getElementById('btnUpdate');
const updApi = shell && shell.update ? shell.update : null;
function paintUpdate(s) {
  const st = s && typeof s === 'object' ? s : {};
  const busy = Boolean(st.busy);
  updBtn.toggleAttribute('data-ready', Boolean(st.available) && !busy);
  updBtn.toggleAttribute('data-busy', busy);
  updBtn.toggleAttribute('data-ring', busy && st.phase === 'downloading' && typeof st.progress === 'number');
  if (busy) updBtn.setAttribute('aria-busy', 'true'); else updBtn.removeAttribute('aria-busy');
  updBtn.style.setProperty('--upd', typeof st.progress === 'number' ? String(Math.max(0, Math.min(1, st.progress))) : '0');
  const pct = typeof st.progress === 'number' ? ' ' + Math.round(st.progress * 100) + '%' : '';
  const label = busy
    ? (st.phase === 'checking' ? 'Checking for updates' : st.phase === 'downloading' ? 'Downloading the update' + pct : st.phase === 'confirming' ? 'Update' : 'Installing the update')
    : st.available ? 'Update to ' + (st.latestShown || st.latest)
    : st.error ? 'Could not check for updates'
    : 'Zenith is up to date' + (st.current ? ' (' + (st.currentShown || st.current) + ')' : '');
  updBtn.setAttribute('aria-label', label);
  updBtn.title = label;
}
if (updApi) {
  updApi.state().then(paintUpdate).catch(() => {});
  updApi.onChange(paintUpdate);
  updBtn.addEventListener('click', () => {
    if (updBtn.hasAttribute('data-busy')) return;
    (updBtn.hasAttribute('data-ready') ? updApi.install() : updApi.check()).catch(() => {});
  });
} else {
  updBtn.hidden = true;
}

const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Slash commands in a message read as commands, not as prose.
const CHAT_CMD = /(^|[\s(>])(\/(?:design-creator|skill-creator|design|goal|loop|plan|compact|copy|stats|schedule|new|clear|stop|plugin)\b)/gi;
const markCmds = html => html.replace(CHAT_CMD, '$1<span class="chat-cmd">$2</span>');
function bezier(x1, y1, x2, y2) {
  return t => {
    let s = t;
    for (let i = 0; i < 8; i++) {
      const x = 3 * (1 - s) * (1 - s) * s * x1 + 3 * (1 - s) * s * s * x2 + s * s * s - t;
      const dx = 3 * (1 - s) * (1 - s) * x1 + 6 * (1 - s) * s * (x2 - x1) + 3 * s * s * (1 - x2);
      if (Math.abs(dx) < 1e-6) break;
      s = clamp(s - x / dx, 0, 1);
    }
    return 3 * (1 - s) * (1 - s) * s * y1 + 3 * (1 - s) * s * s * y2 + s * s * s;
  };
}

let selectedPath = null;

/* ---------- swarm state (force graph) ---------- */
const S = { main: null, managers: [], workers: [], sites: [] };
let swarmList = [];   // latest snapshot of the real subagents (main process)
const REPEL = { main: 320, manager: 150, site: 60, worker: 30 };

function mkNode(o, near, dist = 30) {
  const ang = Math.random() * Math.PI * 2, d = dist * (0.6 + Math.random() * 0.6);
  return Object.assign(o, {
    x: (near ? near.x : 0) + Math.cos(ang) * d, y: (near ? near.y : 0) + Math.sin(ang) * d,
    vx: 0, vy: 0, fx: null, fy: null, a: 0, out: false, h: 1,
  });
}
S.main = mkNode({ role: 'main', name: 'Zen', model: 'Zen', r: 8 });
S.main.x = 0; S.main.y = 0; S.main.a = 1;

const SIM = { alpha: 1, target: 0, decay: 0.0228, keep: 0.6 };
/* The stage (the 2D canvas and the WebGL blur over it) is painted only while something on it changes: the force
   simulation moves, a node fades, the camera glides, the pointer drags or hovers, a new picture is wanted (wake).
   At rest nothing is painted, apart from one frame a second as a safety net. Painting it every frame, also when
   nothing moved, kept the GPU busy all the time. */
const reheat = v => { SIM.alpha = Math.max(SIM.alpha, v); wake(); };


const allNodes = () => [S.main, ...S.managers, ...S.sites, ...S.workers];
function allLinks() {
  const L = [];
  for (const m of S.managers) { L.push([S.main, m, 150, 'mm']); for (const s of m.sites) L.push([m, s, 80, 'ms']); }
  for (const w of S.workers) { L.push([w.manager, w, 42, 'mw']); const ws = w.site || w.exitSite; if (ws) L.push([w, ws, 28, 'ws']); }
  return L;
}

/* force simulation: link springs, many-body repulsion, gentle centering */
function tick() {
  SIM.alpha += (SIM.target - SIM.alpha) * SIM.decay;
  const al = SIM.alpha;
  const N = allNodes(), L = allLinks();
  const deg = new Map();
  for (const [s, t] of L) { deg.set(s, (deg.get(s) || 0) + 1); deg.set(t, (deg.get(t) || 0) + 1); }

  for (const [s, t, dist] of L) {
    let dx = t.x + t.vx - s.x - s.vx, dy = t.y + t.vy - s.y - s.vy;
    const l = Math.hypot(dx, dy) || 0.01;
    const ds = deg.get(s), dt = deg.get(t);
    const k = (l - dist) / l * al / Math.min(ds, dt);
    dx *= k; dy *= k;
    const b = ds / (ds + dt);
    t.vx -= dx * b; t.vy -= dy * b;
    s.vx += dx * (1 - b); s.vy += dy * (1 - b);
  }

  for (let i = 0; i < N.length; i++) {
    const p = N[i];
    for (let j = i + 1; j < N.length; j++) {
      const q = N[j];
      let dx = q.x - p.x, dy = q.y - p.y, l2 = dx * dx + dy * dy;
      if (l2 > 360000) continue;
      if (l2 < 1) { dx = rand(-0.5, 0.5); dy = rand(-0.5, 0.5); l2 = dx * dx + dy * dy + 1; }
      const wq = REPEL[q.role] * al / l2, wp = REPEL[p.role] * al / l2;
      p.vx -= dx * wq; p.vy -= dy * wq;
      q.vx += dx * wp; q.vy += dy * wp;
    }
  }

  for (const n of N) {
    n.vx -= n.x * 0.04 * al; n.vy -= n.y * 0.04 * al;
    if (n.fx !== null) { n.x = n.fx; n.y = n.fy; n.vx = n.vy = 0; continue; }
    n.vx *= SIM.keep; n.vy *= SIM.keep;
    n.x += n.vx; n.y += n.vy;
  }
}

/* ---------- canvas + camera ---------- */
const stage = document.getElementById('stage');
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
const agentOrb = window.AgentOrb(document.getElementById('agentOrb'), () => wake());
let W = 0, H = 0, DPR = 1, CX = 0, CY = 0;
const chatPanel = document.querySelector('.chat');
function resize() {
  const r = stage.getBoundingClientRect(), c = chatPanel.getBoundingClientRect();
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = r.width; H = r.height;
  const covered = c.left > r.left && c.left < r.right && c.top < r.bottom && c.bottom > r.top ? r.right - c.left : 0;
  CX = (W - covered) / 2; CY = H / 2;
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  wake();
}
new ResizeObserver(resize).observe(stage);
new ResizeObserver(resize).observe(chatPanel);

/* ---------- progressive blur under the chat (WebGL) ----------
   The 2D canvas is uploaded as a texture each frame and blurred with a
   Gaussian whose sigma grows smoothly with x, so there are no bands. */
const GLB = (() => {
  const glc = document.getElementById('glv');
  const gl = glc.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false });
  if (!gl) { glc.remove(); return null; }
  stage.classList.add('gl');
  const VS = 'attribute vec2 p; varying vec2 uv; void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }';
  const FS = `precision highp float;
    uniform sampler2D tex; uniform vec2 res; uniform vec2 dir;
    uniform float x0, x1, maxSigma, fadeMax, last;
    uniform float wgt[19];
    varying vec2 uv;
    void main(){
      float t = clamp((uv.x * res.x - x0) / (x1 - x0), 0.0, 1.0);
      float r = t * t * (3.0 - 2.0 * t);
      float sigma = r * maxSigma;
      vec4 c;
      if (sigma < 0.35) { c = texture2D(tex, uv); }
      else {
        vec4 acc = texture2D(tex, uv) * wgt[0];
        vec2 d = dir * (sigma / 6.0) / res;
        for (int i = 1; i <= 18; i++) {
          vec2 o = d * float(i);
          acc += (texture2D(tex, uv + o) + texture2D(tex, uv - o)) * wgt[i];
        }
        c = acc;
      }
      if (last > 0.5) c *= 1.0 - r * fadeMax;
      gl_FragColor = c;
    }`;
  const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  gl.useProgram(prog);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = {}; ['tex', 'res', 'dir', 'x0', 'x1', 'maxSigma', 'fadeMax', 'last'].forEach(n => U[n] = gl.getUniformLocation(prog, n));
  {   // the Gaussian over 37 taps (-18..18, sigma / 6 apart), normalised: tap 0 once, the others for both sides
    const w = [], tot = []; let sum = 0;
    for (let i = 0; i <= 18; i++) { w[i] = Math.exp(-0.5 * (i / 6) * (i / 6)); sum += i === 0 ? w[i] : 2 * w[i]; }
    for (let i = 0; i <= 18; i++) tot[i] = w[i] / sum;
    gl.uniform1fv(gl.getUniformLocation(prog, 'wgt'), new Float32Array(tot));
  }
  const mkTex = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return t; };
  const src = mkTex(), mid = mkTex(), fb = gl.createFramebuffer();
  let w = 0, h = 0;
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.uniform1i(U.tex, 0);
  return {
    render() {
      if (cv.width === 0 || cv.height === 0) return;
      if (w !== cv.width || h !== cv.height) {
        w = glc.width = cv.width; h = glc.height = cv.height;
        gl.bindTexture(gl.TEXTURE_2D, src);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindTexture(gl.TEXTURE_2D, mid);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, mid, 0);
      }
      const sr = stage.getBoundingClientRect(), cr = chatPanel.getBoundingClientRect();
      const covered = cr.left > sr.left && cr.left < sr.right;
      const edge = covered ? (cr.left - sr.left) : W + 400;
      gl.uniform2f(U.res, w, h);
      gl.uniform1f(U.x0, (edge - 110) * DPR);
      gl.uniform1f(U.x1, (edge + 190) * DPR);
      gl.uniform1f(U.maxSigma, 13 * DPR);
      gl.uniform1f(U.fadeMax, 0.5);
      gl.viewport(0, 0, w, h);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, src);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      // pass 1: horizontal into the offscreen texture
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(U.dir, 1, 0); gl.uniform1f(U.last, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      // pass 2: vertical to the screen, with the fade under the chat
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindTexture(gl.TEXTURE_2D, mid);
      gl.uniform2f(U.dir, 0, 1); gl.uniform1f(U.last, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    },
  };
})();
resize();

const cam = { x: 0, y: 0, k: 1 }, camT = { x: 0, y: 0, k: 1 };
const toWorld = (px, py) => ({ x: (px - CX - cam.x) / cam.k, y: (py - CY - cam.y) / cam.k });

let paused = false, last = performance.now(), simT = 0;
let hover = null, selected = null;

function update(dt) {
  simT += dt;
  const busy = S.workers.some(w => !w.out);
  if (!drag) SIM.target = busy ? 0.012 : 0;

  // real subagents (applySwarm sets doneAt): a finished worker retracts into its manager,
  // a finished manager leaves once its workers are gone
  for (const w of S.workers) {
    if (!w.out && w.doneAt && simT - w.doneAt > 0.8) { w.out = true; w.outAt = simT; reheat(0.05); }
  }

  for (const m of S.managers) {
    if (m.state === 'done' && !S.workers.some(w => w.manager === m) && simT - m.doneAt > 1.5) {
      m.state = 'leaving'; m.out = true; m.outAt = simT; m.sites.forEach(s => { s.out = true; s.outAt = simT; });
    }
  }

  const fadeIn = 1 - Math.exp(-dt * 4), fadeOut = 1 - Math.exp(-dt * 11);
  for (const n of allNodes()) n.a += ((n.out ? 0 : 1) - n.a) * (n.out ? fadeOut : fadeIn);

  const before = S.workers.length + S.managers.length;
  S.workers = S.workers.filter(w => !(w.out && simT - w.outAt > RETRACT.workerEnd));
  const gone = S.managers.filter(m => m.out && simT - m.outAt > RETRACT.managerEnd);
  if (gone.length) {
    S.managers = S.managers.filter(m => !gone.includes(m));
    S.sites = S.sites.filter(s => !gone.includes(s.manager));
    if (selected && (gone.includes(selected) || gone.includes(selected.manager))) { selected = null; }
  }
  if (S.workers.length + S.managers.length !== before) reheat(0.08);
  if (hover && !allNodes().includes(hover)) hover = null;

  tick();
}

function neighbours(n) {
  const set = new Set([n]);
  for (const [s, t] of allLinks()) { if (s === n) set.add(t); if (t === n) set.add(s); }
  return set;
}

const LABEL = n => n.role === 'site' ? n.path.split('/').pop() : n.name;
const smooth = (a, b, v) => clamp((v - a) / (b - a), 0, 1);

/* Which model an agent runs on and at what effort. Managers and workers: what the swarm reports (it follows the
   agent when Zenith moves it to another model). The lead: what its message was sent with while it works, the
   prompt bar's choice while it waits. */
let mainRun = null;   // { model, effort } of the message being answered
function runOf(n) {
  if (n.role === 'main') {
    if (mainRun && current) return mainRun;
    const m = PB.model();
    return m ? { model: m.name || m.id || '', effort: PB.effort() || '' } : { model: '', effort: '' };
  }
  const a = n.agent;
  return { model: (a && a.model) || (typeof n.model === 'string' ? n.model : ''), effort: (a && a.effort) || '' };
}
const clip = (t, max) => t.length > max ? t.slice(0, max - 1) + '…' : t;

/* retraction windows (seconds after an agent finishes) */
const RETRACT = { ws: [0, 0.28], mw: [0.12, 0.62], workerEnd: 0.7, ms: [0, 0.32], mm: [0.2, 0.78], managerEnd: 0.85 };
function retractAt(n, [t0, t1]) {
  const v = clamp((simT - (n.outAt ?? simT)) / (t1 - t0) - t0 / (t1 - t0), 0, 1);
  return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2;
}

function glideCamera(dt) {
  const ck = 1 - Math.exp(-dt * 14);
  cam.x += (camT.x - cam.x) * ck; cam.y += (camT.y - cam.y) * ck; cam.k += (camT.k - cam.k) * ck;
  return Math.abs(camT.x - cam.x) > 0.05 || Math.abs(camT.y - cam.y) > 0.05 || Math.abs(camT.k - cam.k) > 0.0004;
}

function draw(dt, opacity) {
  let moving = glideCamera(dt);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.setTransform(DPR * cam.k, 0, 0, DPR * cam.k, DPR * (CX + cam.x), DPR * (CY + cam.y));
  ctx.globalAlpha = opacity;

  const focus = hover || (drag && drag.n) || null;
  const lit = focus ? neighbours(focus) : null;
  const hk = 1 - Math.exp(-dt * 10);
  const N = allNodes();
  for (const n of N) {
    const goal = lit ? (lit.has(n) ? 1 : 0.15) : 1;
    n.h += (goal - n.h) * hk;
    if (Math.abs(goal - n.h) > 0.004 || n.out || Math.abs(1 - n.a) > 0.004) moving = true;
  }

  // links
  ctx.lineWidth = 1 / cam.k;
  for (const [s, t, , kind] of allLinks()) {
    const on = lit && lit.has(s) && lit.has(t) && (s === focus || t === focus);
    // retraction: the line pulls back into the nearest agent that is still working
    let from = s, to = t, p = 0;
    if (kind === 'mm' && t.out) p = retractAt(t, RETRACT.mm);
    else if (kind === 'ms' && t.out) p = retractAt(s, RETRACT.ms);
    else if (kind === 'mw' && t.out) p = retractAt(t, RETRACT.mw);
    else if (kind === 'ws' && s.out) { p = retractAt(s, RETRACT.ws); from = t; to = s; }
    if (p >= 1) continue;
    const alive = p > 0 ? from.a || 1 : Math.min(s.a, t.a);
    const a = (p > 0 ? 1 : alive) * (on ? 0.55 : 0.16 * Math.min(s.h, t.h));
    const ex = from.x + (to.x - from.x) * (1 - p), ey = from.y + (to.y - from.y) * (1 - p);
    ctx.strokeStyle = rgba(INK.ink, a);
    ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(ex, ey); ctx.stroke();
  }

  // nodes
  for (const n of N) {
    const isSel = selected === n || (n.role === 'site' && selectedPath === n.path);
    const strong = n === focus || isSel || n.role === 'main' || (n.role === 'site' && n.done);
    const base = strong ? INK.ink : n.role === 'site' ? INK.fg3 : INK.fg2;
    ctx.fillStyle = rgba(base, n.a * n.h);
    ctx.beginPath(); ctx.arc(n.x, n.y, n.r * (0.4 + 0.6 * n.a), 0, Math.PI * 2); ctx.fill();
  }

  // labels: fade in with zoom, always on for the focused neighbourhood
  const k = cam.k, fs = 10.5 / Math.pow(k, 0.65);
  ctx.font = `400 ${fs.toFixed(2)}px "DM Sans", "Segoe UI", sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const shown = new Map();   // node -> how far its name is shown (0..1): the model line sits under it
  const taken = [];          // text already on the canvas: a model name that would land on it moves down a line
  const meets = (x0, y0, x1, y1) => taken.some(b => x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]);
  for (const n of N) {
    const isSel = selected === n || (n.role === 'site' && selectedPath === n.path);
    let la = n.role === 'main' ? 1 : n.role === 'manager' ? smooth(0.75, 1.05, k) : n.role === 'site' ? smooth(1.3, 1.7, k) : 0;
    if (lit && lit.has(n)) la = 1;
    if (isSel) la = 1;
    shown.set(n, la);
    la *= n.a * (lit && !lit.has(n) ? 0.15 : 1);
    if (la < 0.02) continue;
    ctx.fillStyle = rgba(n === focus || isSel ? INK.ink : INK.fg2, la);
    ctx.fillText(LABEL(n), n.x, n.y + n.r + 4 / k);
    if (la > 0.3) { const w = ctx.measureText(LABEL(n)).width / 2, y0 = n.y + n.r + 4 / k; taken.push([n.x - w, y0, n.x + w, y0 + fs * 1.2]); }
  }
  // under every agent's dot, small: the model it runs on (under its name where the name is showing)
  const mfs = fs * 0.8, zoomIn = smooth(0.3, 0.6, k);
  ctx.font = `400 ${mfs.toFixed(2)}px "DM Sans", "Segoe UI", sans-serif`;
  for (const n of N) {
    if (n.role === 'site') continue;
    const a = n.a * zoomIn * (lit && !lit.has(n) ? 0.15 : 1);
    if (a < 0.02) continue;
    const model = runOf(n).model;
    if (!model || model === n.name) continue;   // the lead's own label already is its model
    const isSel = selected === n;
    const text = clip(model, 22), x = n.x;
    let y = n.y + n.r + 4 / k + fs * 1.25 * shown.get(n);
    const half = ctx.measureText(text).width / 2, h = mfs * 1.2;
    // where it would sit on something else: one line lower, above the dot, two lines lower; failing all, it stays under the dot
    if (meets(x - half, y, x + half, y + h)) {
      const above = n.y - n.r - 4 / k - h;
      const spots = [y + mfs * 1.3, above, y + mfs * 2.6];
      const free = spots.find(s => !meets(x - half, s, x + half, s + h));
      if (free !== undefined) y = free;
    }
    taken.push([x - half, y, x + half, y + h]);
    ctx.strokeStyle = rgba(INK.pane, a * 0.85);   // a halo in the pane colour, so names that still meet stay readable
    ctx.lineWidth = 3 / k; ctx.lineJoin = 'round';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = rgba(n === focus || isSel ? INK.fg2 : INK.fg3, a);
    ctx.fillText(text, x, y);
  }
  ctx.globalAlpha = 1;
  return moving;
}

let lastDraw = 0, stageMoving = true, stageView = '', nap = 0;
let orbProgress = 0;
const ORB_TRANSITION_SECONDS = 0.55;
// While nothing moves the loop sleeps on a timer (a frame a second is still painted); wake() cuts the nap short.
kick = () => { if (nap) { clearTimeout(nap); nap = 0; requestAnimationFrame(frame); } };
document.addEventListener('zenith-wake', () => wake(1000));
function nextFrame(delay) {
  if (delay) nap = setTimeout(() => { nap = 0; requestAnimationFrame(frame); }, delay);
  else requestAnimationFrame(frame);
}
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const brain = Boolean(window.BrainGraph && window.BrainGraph.active());
  const solo = !brain && (current ? current.work : WorkMode.get()) === 'agent';
  const view = brain ? 'brain' : solo ? 'agent' : 'swarm';
  const changed = view !== stageView;
  const target = Number(solo), previous = orbProgress;
  // Keep the same progress on reversal so a quick second switch starts from the visible shape.
  if (!stageView || brain || stageView === 'brain' || !agentOrb.moving()) orbProgress = target;
  else if (!changed) orbProgress = clamp(orbProgress + (solo ? 1 : -1) * dt / ORB_TRANSITION_SECONDS, 0, 1);
  const expansion = orbProgress ** 2 * (3 - 2 * orbProgress);
  const transitioning = orbProgress !== target || orbProgress !== previous;
  const onlyOrb = solo && orbProgress === 1;
  if (changed) {
    stageView = view;
    stage.toggleAttribute('data-agent', solo);
  }
  if (changed || orbProgress !== previous) stage.style.setProperty('--orb-mix', (expansion * 100).toFixed(2) + '%');
  stage.toggleAttribute('data-orb-only', onlyOrb);
  const showOrb = solo || orbProgress > 0;
  agentOrb.setVisible(showOrb);
  if (!paused && (!solo || SIM.alpha > 0.004 || S.managers.length || S.workers.length)) update(dt);

  if (onlyOrb) stageMoving = glideCamera(dt);
  else {
    // The force graph stays live during the handoff and the Brain view has its own animation.
    const brainCalm = brain && window.BrainGraph.calm() && now >= wakeUntil;
    const full = changed || transitioning || (brain ? !brainCalm : (drag || pan || stageMoving || now < wakeUntil));
    if (full || now - lastDraw >= (brain ? 100 : SIM.alpha > 0.004 ? 30 : 1000)) {
      lastDraw = now;
      if (brain) { window.BrainGraph.frame(ctx, { cv, W, H, DPR, CX, CY, dt }); stageMoving = true; }
      else stageMoving = draw(dt, 1 - smooth(0.015, 0.29, expansion));
      if (GLB) GLB.render();
    }
    if (!showOrb) {
      const rest = brain ? brainCalm : !drag && !pan && !stageMoving && now >= wakeUntil && SIM.alpha <= 0.004 && !S.workers.length && !S.managers.length;
      nextFrame(rest ? (brain ? 100 : 1000) : 0);
      return;
    }
  }

  const active = Boolean(current && !current.finished);
  const size = clamp(Math.min(CX * 2 / 440, H / 510), 0.42, 1.18);
  agentOrb.frame(now, {
    x: CX + cam.x + S.main.x * cam.k, y: CY + cam.y + S.main.y * cam.k,
    scale: size * clamp(Math.sqrt(cam.k), 0.55, 1.55), dpr: DPR,
    label: runOf(S.main).model || S.main.name, light: lightTheme, active,
    dragging: Boolean(drag), expansion, dotRadius: S.main.r * cam.k,
  });
  const moving = agentOrb.moving();
  const interacting = transitioning || drag || pan || stageMoving || now < wakeUntil;
  nextFrame(interacting || (active && moving) ? 0 : moving ? 38 : 1000);
}

/* ---------- picking, drag, pan, zoom ---------- */
let drag = null, pan = null;
function hit(px, py) {
  if (orbProgress > 0 && agentOrb.hit(px, py)) return S.main;
  if (stageView === 'agent' && orbProgress === 1) return null;
  const p = toWorld(px, py);
  let best = null, bd = Infinity;
  for (const n of allNodes()) {
    if (n.a < 0.3) continue;
    const d = Math.hypot(n.x - p.x, n.y - p.y), reach = n.r + 5 / cam.k;
    if (d < reach && d < bd) { bd = d; best = n; }
  }
  return best;
}
function select(n) {
  wake();
  selected = n;
  selectedPath = n && n.role === 'site' ? n.path : null;
  BM.setActive(n && n.role !== 'site' ? n.name : null);
}
const local = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
cv.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  const [px, py] = local(e);
  cv.setPointerCapture(e.pointerId);
  const n = hit(px, py);
  if (n) { drag = { n, sx: px, sy: py, moved: false }; n.fx = n.x; n.fy = n.y; SIM.target = 0.3; reheat(0.3); }
  else pan = { sx: px, sy: py, cx: camT.x, cy: camT.y, moved: false };
  cv.style.cursor = n ? 'grabbing' : 'grabbing';
});
cv.addEventListener('pointermove', e => {
  const [px, py] = local(e);
  if (drag) {
    if (Math.hypot(px - drag.sx, py - drag.sy) > 3) drag.moved = true;
    const p = toWorld(px, py); drag.n.fx = p.x; drag.n.fy = p.y;
    return;
  }
  if (pan) {
    if (Math.hypot(px - pan.sx, py - pan.sy) > 3) pan.moved = true;
    camT.x = cam.x = pan.cx + (px - pan.sx); camT.y = cam.y = pan.cy + (py - pan.sy);
    wake(100);
    return;
  }
  const was = hover;
  hover = hit(px, py);
  if (hover !== was) wake(250);
  cv.style.cursor = hover ? 'pointer' : 'default';
});
function endPointer() {
  if (drag) {
    const n = drag.n; n.fx = n.fy = null;
    if (!drag.moved) select(n);
    drag = null;
  } else if (pan) {
    if (!pan.moved) select(null);
    pan = null;
  }
  cv.style.cursor = hover ? 'pointer' : 'default';
}
cv.addEventListener('pointerup', endPointer);
cv.addEventListener('pointercancel', endPointer);
cv.addEventListener('pointerleave', () => { if (!drag && !pan) { hover = null; wake(250); } });
cv.addEventListener('wheel', e => {
  e.preventDefault();
  const [px, py] = local(e);
  const nk = clamp(camT.k * Math.exp(-e.deltaY * 0.0016), 0.3, 4);
  const wx = (px - CX - camT.x) / camT.k, wy = (py - CY - camT.y) / camT.k;
  camT.x = px - CX - wx * nk; camT.y = py - CY - wy * nk; camT.k = nk;
  wake();
}, { passive: false });
for (const type of ['pointermove', 'pointerdown', 'wheel']) cv.addEventListener(type, () => { if (window.BrainGraph && window.BrainGraph.active()) wake(900); }, { passive: true });
cv.addEventListener('dblclick', () => { camT.x = 0; camT.y = 0; camT.k = 1; wake(); });

/* ---------- counts ---------- */
const countN = document.getElementById('countN');
function renderCounts() {
  const nm = S.managers.filter(m => m.state !== 'leaving').length, nw = S.workers.length;
  const t = String(nm + nw);
  if (countN.textContent !== t) countN.textContent = t;
}


/* =====================================================================
   Branched Menu — vanilla port of React Bits "Branched Menu"
   (MIT + Commons Clause, (c) 2026 David Haz). Sections = managers, items = workers.
   ===================================================================== */
const BM = (() => {
  const nav = document.getElementById('bm');
  const MARK = 16, ROW = 38, TRUNK = 10, RADIUS = 7, END = 22;   // ROW matches --bm-row: a name line and, under it, the model line
  const LEAVE_ROW = 420, LEAVE_SEC = 520, FLOW = 70, HOLD = 260;
  const closed = new Set();
  const secs = new Map();            // manager name -> { m, el, head, tag, tree, rows: Map(worker name -> row) }
  let active = null, rootEl = null, rootWrap = null, idleTimer = 0;
  const marker = document.createElement('span');
  marker.className = 'bm-marker';

  const r = Math.min(RADIUS, ROW / 2 - 2), mid = ROW / 2;
  const BRANCH = '<svg class="bm-br" width="' + (END + 2) + '" height="' + ROW + '" aria-hidden="true">' +
    '<path class="t" d="M ' + TRUNK + ' 0 V ' + (mid - r) + '"/>' +
    '<path class="c" d="M ' + TRUNK + ' ' + (mid - r) + ' A ' + r + ' ' + r + ' 0 0 0 ' + (TRUNK + r) + ' ' + mid + ' H ' + END + '"/>' +
    '<path class="d" d="M ' + TRUNK + ' ' + (mid - r) + ' V ' + ROW + '"/></svg>';
  const isOpen = key => !closed.has(key);

  function build() {
    nav.innerHTML = '';
    nav.appendChild(marker);
    rootWrap = document.createElement('div');
    rootWrap.className = 'bm-root-wrap';
    rootWrap.innerHTML = '<div class="bm-root-in"><button type="button" class="bm-root"><span class="lbl"></span><span class="mdl"></span></button></div>';
    rootEl = rootWrap.querySelector('.bm-root');
    rootEl.addEventListener('click', () => select(selected === S.main ? null : S.main));
    nav.appendChild(rootWrap);
    secs.clear();
    sync(true);
  }

  /* ---- sections ---- */
  function makeSection(m, instant) {
    const el = document.createElement('div');
    el.className = 'bm-section';
    el.dataset.key = m.name;
    if (isOpen(m.name)) el.dataset.open = '';
    if (!instant) el.dataset.enter = '';
    el.innerHTML = '<div class="bm-sec-in"><button type="button" class="bm-head" aria-expanded="' + isOpen(m.name) + '"><span class="hl"></span><span class="tag"></span><span class="mdl"></span></button>' +
      '<div class="bm-body"><div class="bm-fold"><div class="bm-tree"></div></div></div></div>';
    el.querySelector('.hl').textContent = m.name;
    const sec = { m, el, head: el.querySelector('.bm-head'), tag: el.querySelector('.tag'), tree: el.querySelector('.bm-tree'), rows: new Map(), leaving: false };
    sec.head.addEventListener('click', () => toggle(m.name));
    if (!instant) el.addEventListener('animationend', () => el.removeAttribute('data-enter'), { once: true });
    return sec;
  }
  function leaveSection(sec) {
    if (sec.leaving) return;
    sec.leaving = true;
    let k = 0;
    for (const row of [...sec.rows.values()].reverse()) leaveRow(sec, row, k++ * FLOW);
    const wait = sec.rows.size ? (sec.rows.size - 1) * FLOW + LEAVE_ROW * 0.6 : 0;
    setTimeout(() => {
      sec.el.setAttribute('data-leave', '');
      setTimeout(() => { sec.el.remove(); secs.delete(sec.m.name); place(true); }, LEAVE_SEC);
    }, wait);
  }

  /* ---- rows ---- */
  function makeRow(w, instant, delay) {
    const row = document.createElement('div');
    row.className = 'bm-row';
    row.dataset.key = w.name;
    if (!instant) { row.dataset.enter = ''; row.style.animationDelay = delay + 'ms'; }
    row.innerHTML = '<div class="bm-row-in"><button type="button" class="bm-item" tabindex="-1">' + BRANCH +
      '<span class="lbl"></span><span class="act"></span><span class="mdl"></span></button></div>';
    row.querySelector('.lbl').textContent = w.name;
    if (!instant) row.addEventListener('animationend', () => { row.removeAttribute('data-enter'); row.style.animationDelay = ''; }, { once: true });
    return row;
  }
  function leaveRow(sec, row, delay) {
    if (row.dataset.leaving) return;
    row.dataset.leaving = '1';
    setTimeout(() => {
      row.setAttribute('data-leave', '');
      lastRows(sec);
      setTimeout(() => { row.remove(); sec.rows.delete(row.dataset.key); lastRows(sec); }, LEAVE_ROW);
    }, delay);
  }
  function lastRows(sec) {
    const live = [...sec.tree.querySelectorAll('.bm-row:not([data-leave])')];
    sec.tree.querySelectorAll('.bm-row').forEach(rw => rw.classList.remove('last'));
    if (live.length) live[live.length - 1].classList.add('last');
    sec.tree.toggleAttribute('data-empty', !live.length);
  }

  /* ---- reconcile with the swarm ---- */
  function sync(instant) {
    for (const m of S.managers) {
      let sec = secs.get(m.name);
      if (!sec) {
        sec = makeSection(m, instant);
        nav.appendChild(sec.el);
        secs.set(m.name, sec);
      }
      if (sec.leaving) continue;
      if (m.state === 'leaving') { leaveSection(sec); continue; }
      const ws = S.workers.filter(w => w.manager === m);
      let fresh = 0, outs = [];
      for (const w of ws) {
        let row = sec.rows.get(w.name);
        if (!row) {
          if (w.out) continue;
          row = makeRow(w, instant, fresh++ * FLOW);
          sec.tree.appendChild(row);
          sec.rows.set(w.name, row);
        }
        if (w.out && !row.dataset.leaving) outs.push(row);
      }
      for (const [name, row] of sec.rows) if (!ws.some(w => w.name === name) && !row.dataset.leaving) outs.push(row);
      outs.reverse().forEach((row, k) => leaveRow(sec, row, HOLD + k * FLOW));
      lastRows(sec);
    }
    for (const sec of secs.values()) if (!S.managers.includes(sec.m)) leaveSection(sec);
    rootState();
    status();
    paintActive();
    place(false);
  }

  /* the main agent leaves the tree once it has stopped and its managers are gone */
  function rootState() {
    if (!rootWrap) return;
    const working = S.managers.length > 0 || secs.size > 0 || (typeof PB !== 'undefined' && PB.busy());
    const gone = rootWrap.hasAttribute('data-leave');
    if (working) {
      clearTimeout(idleTimer); idleTimer = 0;
      if (gone) {
        rootWrap.removeAttribute('data-leave');
        nav.removeAttribute('data-idle');
        rootWrap.setAttribute('data-enter', '');
        rootWrap.addEventListener('animationend', () => rootWrap.removeAttribute('data-enter'), { once: true });
      }
    } else if (!gone && !idleTimer) {
      idleTimer = setTimeout(() => {
        idleTimer = 0;
        if (S.managers.length || secs.size || PB.busy()) return;
        rootWrap.setAttribute('data-leave', '');
        nav.setAttribute('data-idle', '');
        if (selected === S.main) select(null);
      }, 260);
    }
  }

  function place(glide) {
    let el = null;
    if (active && rootEl && active === S.main.name) el = rootEl;
    else if (active) {
      for (const sec of secs.values()) {
        if (sec.leaving) continue;
        if (sec.m.name === active || (sec.rows.has(active) && isOpen(sec.m.name))) { el = sec.head; break; }
      }
    }
    if (!glide) marker.style.transition = 'none';
    if (el) marker.style.top = (el.offsetTop + (el.offsetHeight - MARK) / 2) + "px";
    marker.toggleAttribute('data-on', Boolean(el));
    if (!glide) { void marker.offsetHeight; marker.style.transition = ''; }
  }
  new ResizeObserver(() => place(false)).observe(nav);

  function toggle(key) {
    const sec = secs.get(key); if (!sec) return;
    const nowOpen = !isOpen(key);
    nowOpen ? closed.delete(key) : closed.add(key);
    sec.el.toggleAttribute('data-open', nowOpen);
    sec.head.setAttribute('aria-expanded', nowOpen);
    sec.el.querySelectorAll('.bm-item').forEach(b => b.tabIndex = nowOpen ? 0 : -1);
    place(true);
  }

  function paintActive() {
    for (const sec of secs.values()) {
      let hit = false;
      const rows = [...sec.rows.values()];
      const idx = rows.findIndex(rw => rw.dataset.key === active);
      rows.forEach((rw, k) => {
        const on = k === idx;
        rw.toggleAttribute('data-on', on);
        rw.toggleAttribute('data-pass', idx >= 0 && k < idx);
        const it = rw.querySelector('.bm-item');
        it.toggleAttribute('data-active', on);
        on ? it.setAttribute('aria-current', 'true') : it.removeAttribute('aria-current');
        it.tabIndex = isOpen(sec.m.name) ? 0 : -1;
        if (on) hit = true;
      });
      sec.el.toggleAttribute('data-lit', hit);
      sec.head.toggleAttribute('data-active', sec.m.name === active);
    }
    if (rootEl) rootEl.toggleAttribute('data-active', active === S.main.name);
  }

  function setActive(key) {
    active = key;
    for (const sec of secs.values()) if (!sec.leaving && sec.rows.has(key) && !isOpen(sec.m.name)) toggle(sec.m.name);
    paintActive();
    place(true);
  }

  nav.addEventListener('click', e => {
    const b = e.target.closest('.bm-item'); if (!b) return;
    const w = S.workers.find(x => x.name === b.closest('.bm-row').dataset.key);
    select(w && selected !== w ? w : null);
  });

  function setText(el, v, html) {
    if (el.dataset.v === v) return;
    el.dataset.v = v;
    html ? el.innerHTML = v : el.textContent = v;
  }
  // the small line under an agent's name: its model and the effort it runs at
  // (the lead is already named after its model, so for it the line is only the effort)
  const runLine = n => {
    const r = runOf(n);
    const model = r.model && r.model !== n.name ? '<span class="m">' + esc(r.model) + '</span>' : '';
    return model + (r.model && r.effort ? '<span class="e">' + esc(r.effort) + '</span>' : '');
  };
  function status() {
    if (rootEl) { setText(rootEl.querySelector('.lbl'), S.main.name); setText(rootEl.querySelector('.mdl'), runLine(S.main), true); }
    const MARKS = { done: '✓', stopped: '–', failed: '!', blocked: '!' };
    for (const sec of secs.values()) {
      const m = sec.m, done = m.state !== 'active';
      setText(sec.head.querySelector('.mdl'), runLine(m), true);
      // manager tag: finished workers / all workers, or how it ended
      const kids = swarmList.filter(a => a.parent === m.agentId);
      const end = m.agent && m.agent.status !== 'working' ? MARKS[m.agent.status] || '✓' : '';
      setText(sec.tag, done ? end || '✓' : kids.length ? kids.filter(a => a.status !== 'working' && a.status !== 'queued').length + '/' + kids.length : (m.agent && m.agent.activity) || '');
      sec.head.classList.toggle('done', done);
      for (const [name, row] of sec.rows) {
        const w = S.workers.find(x => x.name === name && !x.out) || S.workers.find(x => x.name === name);
        const it = row.querySelector('.bm-item');
        const st = w && w.agent ? w.agent.status : 'done';
        const working = st === 'working';
        it.classList.toggle('working', working);
        it.classList.toggle('done', !working);
        const act = working ? esc((w.agent && w.agent.activity) || '') : '';
        setText(row.querySelector('.act'), working ? '<span class="f">' + act + '</span><i></i>' : MARKS[st] || '✓', true);
        if (w) setText(row.querySelector('.mdl'), runLine(w), true);
      }
    }
  }

  function refresh() { sync(false); }
  function openFor(key) {
    sync(false);
    if (!isOpen(key)) toggle(key);
  }

  // something of the tree is on screen or on its way out
  const live = () => secs.size > 0 || Boolean(rootWrap && !rootWrap.hasAttribute('data-leave'));
  return { build, refresh, setActive, openFor, live };
})();

/* =====================================================================
   Prompt Bar — vanilla port of React Bits "Prompt Bar"
   (MIT + Commons Clause, (c) 2026 David Haz).
   ===================================================================== */
const ICON = {
  plus: '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  chev: '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M2.5 4l2.5 2.5L7.5 4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  mic: '<svg width="15" height="15" viewBox="0 0 16 16"><rect x="5.5" y="1.5" width="5" height="8.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  check: '<svg width="13" height="13" viewBox="0 0 14 14"><path d="M3 7.5l2.6 2.6L11 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  x: '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  file: '<svg width="15" height="15" viewBox="0 0 16 16"><path d="M4 1.5h5.5L12.5 4.5v10H4z M9.5 1.5v3h3" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>',
  folder: '<svg width="15" height="15" viewBox="0 0 16 16"><path d="M1.5 3.5h4.5l1.5 1.5h7v8.5h-13z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>',
  globe: '<svg width="15" height="15" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M1.7 8h12.6M8 1.7c-3.6 3.6-3.6 9 0 12.6M8 1.7c3.6 3.6 3.6 9 0 12.6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>',
  memory: '<svg width="15" height="15" viewBox="0 0 16 16"><circle cx="8" cy="8" r="2" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="8" r="5.8" fill="none" stroke="currentColor" stroke-width="1.2" stroke-dasharray="2 2"/></svg>',
  term: '<svg width="15" height="15" viewBox="0 0 16 16"><rect x="1.5" y="2.5" width="13" height="11" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M4.5 6l2 2-2 2M8 10.5h3.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  swarm: '<svg width="15" height="15" viewBox="0 0 16 16"><circle cx="8" cy="8" r="2" fill="currentColor"/><circle cx="3" cy="4" r="1" fill="currentColor"/><circle cx="13" cy="5" r="1" fill="currentColor"/><circle cx="12" cy="12.5" r="1" fill="currentColor"/><circle cx="3.5" cy="12" r="1" fill="currentColor"/></svg>',
};

/* Designs: the same library the Design pane shows, for the /design picker and the prompt it builds. */
let designCache = null, designLoading = false;
async function designList() {
  if (designCache) return designCache;
  if (designLoading) return [];
  designLoading = true;
  try {
    const bridge = window.zenith && window.zenith.designs;
    const o = (bridge && bridge.list ? await bridge.list() : null) || {};
    designCache = [...(o.systems || []), ...(o.templates || []), ...(o.custom || [])].filter((d) => d && d.name);
  } catch (e) {
    designCache = [];
  } finally {
    designLoading = false;
  }
  return designCache;
}
try {
  const bridge = window.zenith && window.zenith.designs;
  if (bridge && bridge.onChange) bridge.onChange(() => { designCache = null; });
} catch (e) { /* the list just reloads */ }

// "/design <name> <what to build>": the name may have spaces, so the longest name the text starts
// with wins. Without an exact prefix, a single name that contains what was typed is taken.
function resolveDesign(arg, list) {
  const raw = String(arg || '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  // a name ends where a word does: "/design Material ..." is not the template called "Mat"
  const named = (d) => { const n = String(d.name).toLowerCase(); return lower.startsWith(n) && !/[a-z0-9]/.test(lower.charAt(n.length)); };
  const starts = list.filter(named).sort((a, b) => b.name.length - a.name.length);
  const hit = starts[0] || list.filter((d) => String(d.name).toLowerCase().includes(lower)).sort((a, b) => a.name.length - b.name.length)[0];
  if (!hit) return null;
  const rest = named(hit) ? raw.slice(hit.name.length).replace(/^[\s—–:,-]+/, '').trim() : '';
  return { design: hit, rest };
}

// The small tag after a design's name: a system's family, "Slide template", a custom design's style.
const designTag = (d) => (d.group === 'template' ? 'Slide template' : d.group === 'system' ? (d.family || 'Design system') : (d.style || ''));

// What a picked design puts in front of the lead. A system or a template travels as its short brief (tokens, idea, do and
// don't) and a pointer: design_use copies the whole DESIGN.md into the workspace, where every builder reads it.
function designPrompt(d, rest, solo) {
  const kind = d.group === 'template' ? 'slide template' : d.group === 'system' ? 'design system' : 'custom design';
  const lines = [
    'Design: ' + d.name + ' (' + kind + (designTag(d) && d.group === 'system' ? ', ' + designTag(d) : '') + ')',
    d.description || '',
    '',
  ];
  if (d.group === 'custom') {
    lines.push(
      'Build in this design: the colours, type, spacing, shapes and signature effect below are the brief, not a suggestion. Do not fall back to a default look.',
      '',
      d.guide || '',
      d.colors && d.colors.length ? '\nPalette: ' + d.colors.join(' ') : '',
      d.fonts && d.fonts.length ? 'Type: ' + d.fonts.join(', ') : '',
      d.source ? 'Reference: ' + d.source : '',
    );
  } else {
    const dir = 'design/' + d.id;
    lines.push(
      d.group === 'template'
        ? 'Build the deck in this slide template. Call design_use "' + d.name + '" first: it copies ' + dir + '/ into the workspace (DESIGN.md and template.html). Build from template.html: keep its fonts, colours, grid, slide classes, decoration and navigation, and replace the placeholder content with the real content; do not restyle it.'
        : 'Build in this design system. Call design_use "' + d.name + '" first: it copies ' + dir + '/DESIGN.md into the workspace (the tokens, the component CSS and markup, the do and don\'t). The tokens go in :root and every colour, size, radius and shadow comes from them; no values outside them.',
      '',
      d.brief || '',
      d.use ? '\nFits: ' + d.use : '',
      d.avoid ? 'Avoid for: ' + d.avoid : '',
      d.source ? 'Reference: ' + d.source : '',
    );
  }
  if (solo) {
    lines.push(d.group === 'custom' ? 'Use the guide above while building; verify the result against it.' : 'Read design/' + d.id + '/DESIGN.md before styling and check the result against the guide.');
  } else {
    lines.push(d.group === 'custom'
      ? 'Give this to the team: put the palette and the rules that matter into the plan, and into the task of every manager that builds or designs.'
      : 'Give this to the team: the plan names the design, and the task of every manager that builds or designs says to follow design/' + d.id + '/DESIGN.md (read it with the file tools) before it styles anything.');
  }
  const want = rest || 'Apply it to what we build in this chat; if nothing has been asked yet, say in one line what you will make and in which form.';
  return lines.filter((x) => x !== undefined && x !== null && x !== '').join('\n') + '\n\n' + want;
}

function designCreatorPrompt(idea, solo) {
  return [
    'Create a new design for Zenith and save it, so it appears in the Design pane under Custom designs and can be picked with /design <name>.',
    idea ? 'The idea for it: ' + idea : 'Invent the direction yourself: specific and usable, not a generic dark dashboard.',
    '',
    'Do it in one pass:',
    '1. design_list first, so you do not duplicate a name that already exists.',
    '2. Write the style guide: background and text colours (hex), accent, type scale with sizes and weights, radii, spacing rhythm, the signature effect, one do and one avoid. Concrete numbers, no adjectives.',
    '3. Write a self-contained sample page (html with its own CSS, inline SVG only) that shows the look in one screen: a hero, a card or a whole screen. It is rendered at 1200×630 and becomes the design\'s preview, so make it the best representation of the style. No external scripts or fonts from the network.',
    '4. Call design_save with name, description, style, colors, fonts, guide and that html. If it returns an error, fix what it names and call it again.',
    '5. Answer in one line: the name the user can pick now, and what it looks like.',
    solo ? 'Create and save the design yourself in this turn.' : 'This is not a build job: do it in this turn yourself, or hand it to a single design manager. Do not start a team of builders for it.',
    'Saving again under an existing name replaces that design. The name should be short and clearly different from the built-in ones.',
  ].join('\n');
}

// /skill-creator: one agent's job. The method is the built-in skill-creator skill, so the prompt stays short.
function skillCreatorPrompt(idea) {
  return [
    'Make a Zenith skill and save it, so every agent can use it.',
    idea ? 'What it is for: ' + idea : 'Nothing was named: take the working method from this conversation (steps that worked, corrections I made, formats I asked for) and make a skill of it. If there is none, ask me in one line what the skill is for.',
    '',
    '1. skill_get with id "skill-creator" for the method; skill_get without an id for the skills that exist, so you extend one instead of duplicating it.',
    '2. Write it by that method: compact, only what changes what an agent does.',
    '3. Call skill_save. If it returns an error, fix what it names and call it again.',
    '4. Answer in one line: the id, what it is for, and how it is used.',
    'This is not a build job: do it yourself in this turn, with no team.',
  ].join('\n');
}

// A file of the project (an attachment, a picture) as an address the window may load.
const { fileUrl } = window.ZDOM;
const PB = (() => {  const host = document.getElementById('pb');
  const picker = document.getElementById('filePick');
  const ARROW_UP = [12, 4.5, 18.5, 11, 14.25, 11, 14.25, 19.5, 9.75, 19.5, 9.75, 11, 5.5, 11];
  const SQUARE = [12, 6, 18, 6, 18, 12, 18, 18, 6, 18, 6, 12, 6, 6];
  const EASE_IN_OUT = bezier(0.77, 0, 0.175, 1);
  const LINE = 22, MAX_ROWS = 6, EDGE = 11;
  const SOURCES = [
    { key: 'files', name: 'Files', icon: ICON.file, attach: true },
    { key: 'workspace', name: 'Workspace', icon: ICON.folder },
    { key: 'swarm', name: 'Swarm', icon: ICON.swarm },
    { key: 'memory', name: 'Memory', icon: ICON.memory },
    { key: 'web', name: 'Web', icon: ICON.globe },
    { key: 'terminal', name: 'Terminal', icon: ICON.term },
  ];
  const COMMANDS = [
    { key: 'goal', name: '/goal' }, { key: 'loop', name: '/loop' }, { key: 'plan', name: '/plan' },
    { key: 'compact', name: '/compact' }, { key: 'copy', name: '/copy' }, { key: 'stats', name: '/stats' }, { key: 'schedule', name: '/schedule' }, { key: 'new', name: '/new' }, { key: 'stop', name: '/stop' },
    { key: 'plugin', name: '/plugin' }, { key: 'design', name: '/design' }, { key: 'design-creator', name: '/design-creator' },
    { key: 'skill-creator', name: '/skill-creator' },
  ];
  // Installed plugins for the /plugin picker: fetched from the main window's bridge, refreshed on change.
  let pluginRows = null, pluginLoading = false;
  function loadPluginRows() {
    if (pluginRows || pluginLoading) return;
    pluginLoading = true;
    try {
      const bridge = window.zenith && window.zenith.plugins;
      Promise.resolve(bridge && bridge.list ? bridge.list() : []).then((list) => {
        pluginRows = Array.isArray(list) ? list : [];
        pluginLoading = false;
        if (openKind() === 'plugin') renderMenu();
      }).catch(() => { pluginRows = []; pluginLoading = false; });
    } catch (e) { pluginRows = []; pluginLoading = false; }
  }
  try {
    if (window.zenith && window.zenith.plugins && window.zenith.plugins.onChange) window.zenith.plugins.onChange(() => { pluginRows = null; });
  } catch (e) { /* the picker simply reloads next time */ }
  /* models: real catalog from connected providers (Settings > Model Providers) */
  const MODEL_KEY = 'zenith-model';
  const GROUPS = [['api', 'API models'], ['subs', 'Connected models']];
  let catalog = { api: [], subs: [] };
  const openProv = new Set();
  const storedModel = () => {
    try { const m = JSON.parse(localStorage.getItem(MODEL_KEY) || 'null'); return m && m.key && m.name ? m : null; } catch (e) { return null; }
  };
  const allModels = () => GROUPS.flatMap(([g]) => (catalog[g] || []).flatMap(p => p.models.map(m => ({
    key: g + ':' + p.id + ':' + m.id, group: g, provider: p.id, providerName: p.name, id: m.id, name: m.name }))));
  const EFFORTS = ['Low', 'Medium', 'High', 'Extra', 'Max'];

  const st = { attachments: [], model: storedModel(), plusOpen: false, modelOpen: false, effortOpen: false, effortIndex: 2,
    dismissed: false, active: 0, listening: false, busy: false, onSend: null, onStop: null, onModel: null };
  const typing = { energy: 0, strokes: 0 };

  host.innerHTML = `
    <div class="pb-field" id="pbField">
      <canvas class="pb-sparks" aria-hidden="true"></canvas>
      <div class="pb-chips"></div>
      <div class="pb-type">
        <div class="pb-hl" aria-hidden="true"></div>
        <textarea class="pb-input" rows="1" aria-label="Prompt"></textarea>
      </div>
      <div class="pb-bar">
        <button type="button" class="pb-tool" data-act="plus" aria-label="Add files and sources" aria-expanded="false">${ICON.plus}</button>
        <button type="button" class="pb-pick" data-act="model" aria-label="Choose model" aria-expanded="false"><span class="v"></span>${ICON.chev}</button>
        <button type="button" class="pb-pick" data-act="effort" aria-label="Choose effort" aria-expanded="false"><span class="v"></span></button>
        <span class="pb-spacer"></span>
        <button type="button" class="pb-tool" data-act="mic" aria-label="Dictate" aria-pressed="false">${ICON.mic}</button>
        <button type="button" class="pb-send" data-act="send" aria-label="Send" disabled>
          <svg class="pb-glyph" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path></path></svg>
        </button>
      </div>
    </div>`;
  const field = host.querySelector('.pb-field');
  const input = host.querySelector('.pb-input');
  const type = host.querySelector('.pb-type');
  const hl = host.querySelector('.pb-hl');
  const chips = host.querySelector('.pb-chips');
  const sparkCv = host.querySelector('.pb-sparks');
  const btn = a => host.querySelector(`[data-act="${a}"]`);
  const plusBtn = btn('plus'), modelBtn = btn('model'), effortBtn = btn('effort'), micBtn = btn('mic'), sendBtn = btn('send');
  const glyphSvg = sendBtn.querySelector('svg'), glyphPath = glyphSvg.querySelector('path');

  /* send glyph morph (arrow <-> square) */
  const mix = (a, b, t) => a + (b - a) * t;
  const pathAt = (a, b, t) => { let d = ''; for (let i = 0; i < a.length; i += 2) d += `${i ? 'L' : 'M'}${mix(a[i], b[i], t).toFixed(2)} ${mix(a[i + 1], b[i + 1], t).toFixed(2)}`; return d + 'Z'; };
  let gT = 0, gDir = -1, gRaf = 0;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function applyGlyph() {
    glyphPath.setAttribute('d', pathAt(ARROW_UP, SQUARE, gT));
    const goo = reduce ? 0 : Math.sin(gT * Math.PI), sx = 1 - 0.12 * goo;
    glyphSvg.style.transform = goo ? `rotate(${gDir * 8 * goo}deg) scale(${sx}, ${1 / sx})` : '';
  }
  function morph(toBusy) {
    cancelAnimationFrame(gRaf);
    const from = gT, to = toBusy ? 1 : 0; gDir = toBusy ? 1 : -1;
    if (from === to) return;
    if (reduce) { gT = to; applyGlyph(); return; }
    const t0 = performance.now();
    const step = now => { const k = Math.min(1, (now - t0) / 240); gT = from + (to - from) * EASE_IN_OUT(k); applyGlyph(); if (k < 1) gRaf = requestAnimationFrame(step); };
    gRaf = requestAnimationFrame(step);
  }
  applyGlyph();

  /* token parsing */
  const parseToken = d => { const m = /(^|\s)([@/])([\w-]*)$/.exec(d); return m ? { kind: m[2] === '@' ? 'at' : 'slash', query: m[3].toLowerCase(), start: m.index + m[1].length } : null; };
  const token = () => st.dismissed ? null : parseToken(input.value);
  // "/plugin <query>" is its own picker: the rows are the installed plugins.
  const pluginToken = () => {
    if (st.dismissed) return null;
    const m = /^\/plugin(?:\s+([^\s]*))?\s*$/i.exec(input.value);
    return m ? { query: (m[1] || '').toLowerCase() } : null;
  };
  // "/design <query>" lists the design library: design systems, slide templates and the ones made here.
  const designToken = () => {
    if (st.dismissed) return null;
    const m = /^\/design(?:\s+([^\s]*))?\s*$/i.exec(input.value);
    return m ? { query: (m[1] || '').toLowerCase() } : null;
  };
  function openKind() {
    if (st.plusOpen) return 'at';
    if (pluginToken()) { loadPluginRows(); return 'plugin'; }
    if (designToken()) { if (!designCache) designList().then(() => { if (openKind() === 'design') renderMenu(); }); return 'design'; }
    const t = token();
    return t ? t.kind : (st.modelOpen ? 'model' : st.effortOpen ? 'effort' : null);
  }
  function listFor(kind) {
    if (kind === 'design') {
      const q = (designToken() || {}).query || '';
      if (!designCache) return [{ key: 'loading', name: 'Loading…', disabled: true }];
      const match = designCache.filter((d) => {
        const hay = (d.name + ' ' + designTag(d) + ' ' + (d.kind || '') + ' ' + (d.tags || []).join(' ')).toLowerCase();
        return !q || hay.includes(q);
      });
      const rows = match.map((d, i) => ({
        key: 'design:' + d.id + ':' + i,
        name: String(d.name) + (designTag(d) ? ' · ' + designTag(d) : ''),
        value: String(d.name),
        image: d.image || '',
        disabled: false,
      }));
      return rows.length ? rows : [{ key: 'none', name: 'No matching design', disabled: true }];
    }
    if (kind === 'plugin') {
      const q = (pluginToken() || {}).query || '';
      if (!pluginRows) return [{ key: 'loading', name: 'Loading…', disabled: true }];
      const match = pluginRows.filter((p) => {
        const name = String(p.name || p.id || '');
        return !q || name.toLowerCase().includes(q) || String(p.id || '').toLowerCase().includes(q);
      });
      const rows = match.map((p, i) => ({
        key: 'plugin:' + p.id + ':' + i,
        name: String(p.name || p.id) + (Array.isArray(p.capabilities) && p.capabilities.includes('mcp') ? ' · MCP' : ''),
        id: p.id,
        disabled: false,
      }));
      return rows.length ? rows : [{ key: 'none', name: 'No matching plugin', disabled: true }];
    }
    const q = st.plusOpen ? '' : (token()?.query ?? '');
    if (kind === 'at') return SOURCES.filter(s => s.name.toLowerCase().includes(q));
    if (kind === 'slash') return COMMANDS.filter(c => c.name.slice(1).startsWith(q));
    if (kind === 'model') return [];
    return [];
  }

  /* menu */
  let menu = null, menuKind = null, menuSig = '', glow = null, rowsEl = null, curList = [], mScroll = null;
  const cursor = () => Math.min(st.active, Math.max(0, curList.length - 1));
  function closeMenus() { st.plusOpen = st.modelOpen = st.effortOpen = false; }
  function stepAt(i) { return `calc(${EDGE}px + (100% - ${EDGE * 2}px) * ${i / Math.max(1, EFFORTS.length - 1)})`; }
  function fillAt(i) { return i === EFFORTS.length - 1 ? '100%' : `calc(${stepAt(i)} + ${EDGE}px)`; }

  function renderMenu() {
    const kind = openKind();
    curList = listFor(kind);
    const show = kind && (kind === 'effort' || kind === 'model' || curList.length);
    if (!show) { if (menu) { fadeOut(menu); menu = null; menuKind = null; menuSig = ''; } return; }
    const fresh = kind !== menuKind;
    if (fresh) {
      if (menu) fadeOut(menu);
      menu = document.createElement('div');
      menu.className = 'pb-menu';
      menu.dataset.kind = kind;
      menu.setAttribute('role', kind === 'effort' ? 'dialog' : 'listbox');
      menu.setAttribute('aria-label', { at: 'Sources', slash: 'Commands', model: 'Models', effort: 'Effort', plugin: 'Plugins', design: 'Designs' }[kind]);
      if (kind === 'effort') {
        menu.innerHTML = `<div class="pb-effort-track" role="slider" tabindex="0" aria-label="Effort" aria-valuemin="0" aria-valuemax="${EFFORTS.length - 1}">
            <span class="pb-effort-fill"></span>${EFFORTS.map((_, i) => `<i class="pb-effort-dot" style="left:${stepAt(i)}"></i>`).join('')}<span class="pb-effort-thumb"></span></div><span class="pb-effort-level"></span>`;
        wireEffort(menu.querySelector('.pb-effort-track'));
      } else if (kind === 'model') {
        mScroll = document.createElement('div'); mScroll.className = 'pb-mscroll';
        glow = document.createElement('span'); glow.className = 'pb-glow'; glow.setAttribute('aria-hidden', 'true');
        rowsEl = document.createElement('div');
        mScroll.append(glow, rowsEl);
        menu.append(mScroll);
        mScroll.addEventListener('scroll', mFade, { passive: true });
      } else {
        glow = document.createElement('span'); glow.className = 'pb-glow'; glow.setAttribute('aria-hidden', 'true');
        rowsEl = document.createElement('div');
        menu.append(glow, rowsEl);
      }
      host.insertBefore(menu, field);
      menuKind = kind; menuSig = '';
    }
    if (kind === 'effort') { syncEffort(); return; }
    if (kind === 'model') { renderModels(fresh); return; }
    const sig = curList.map(r => r.key).join('|') + '#' + (st.model && st.model.key);
    if (sig !== menuSig) {
      menuSig = sig;
      rowsEl.innerHTML = curList.map((row, i) =>
        `<button type="button" role="option" class="pb-row" data-i="${i}"${row.disabled ? ' disabled' : ''}>` +
        (kind === 'at' ? `<span class="pb-row-icon">${row.icon}</span>` : '') +
        (kind === 'design' && row.image ? `<img class="pb-row-thumb" src="${esc(row.image)}" alt="">` : '') +
        `<span class="pb-row-name${kind === 'slash' ? ' mono' : ''}">${esc(row.name)}</span>` +
        `</button>`).join('');
      rowsEl.querySelectorAll('.pb-row').forEach(b => {
        const i = +b.dataset.i;
        b.addEventListener('mousedown', e => e.preventDefault());
        b.addEventListener('pointerenter', () => { st.active = i; placeGlow(false); });
        b.addEventListener('click', () => pick(curList[i]));
      });
    }
    placeGlow(fresh);
  }
  function fadeOut(el) {
    el.setAttribute('data-closing', '');
    el.removeAttribute('role');
    const done = () => el.remove();
    el.addEventListener('animationend', done, { once: true });
    setTimeout(done, 260);
  }
  // reveal: only arrow-key navigation may scroll the model list; it never scrolls by itself.
  function placeGlow(fresh, reveal) {
    if (!glow || !rowsEl) return;
    const rows = menuKind === 'model' ? curList.map(r => r.el) : [...rowsEl.querySelectorAll('.pb-row')];
    if (menuKind === 'model') rowsEl.querySelectorAll('.pb-row[aria-selected="true"]').forEach(r => r.setAttribute('aria-selected', 'false'));
    rows.forEach((r, i) => r.setAttribute('aria-selected', i === cursor()));
    const row = rows[cursor()];
    if (!row) { glow.style.opacity = '0'; return; }
    // model menu: every row paints its own highlight (aria-selected), no sliding layer to drift during folds/scroll
    if (menuKind === 'model') glow.style.opacity = '0';
    else if (fresh) glow.style.transition = 'none';
    if (menuKind !== 'model') {
      glow.style.transform = `translateY(${row.offsetTop}px)`;
      glow.style.height = `${row.offsetHeight}px`;
      glow.style.opacity = '1';
      if (fresh) { void glow.offsetHeight; glow.style.transition = ''; }
    }
    if (reveal && menuKind === 'model' && mScroll) {
      const top = row.offsetTop, bottom = top + row.offsetHeight, pad = 18;
      if (top - pad < mScroll.scrollTop) mScroll.scrollTo({ top: Math.max(0, top - pad), behavior: 'auto' });
      else if (bottom + pad > mScroll.scrollTop + mScroll.clientHeight) mScroll.scrollTo({ top: bottom + pad - mScroll.clientHeight, behavior: 'auto' });
    }
  }

  /* model menu: API models / Connected models > provider > models */
  const CHEV_R = '<svg class="pb-mchev" width="10" height="10" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 2.5L8 6l-3.5 3.5"/></svg>';
  function mFade() {
    if (!mScroll || !menu) return;
    const over = mScroll.scrollHeight - mScroll.clientHeight;
    const ft = over > 1 && mScroll.scrollTop > 1, fb = over > 1 && over - mScroll.scrollTop > 1;
    if (menu.hasAttribute('data-ft') !== ft) menu.toggleAttribute('data-ft', ft);
    if (menu.hasAttribute('data-fb') !== fb) menu.toggleAttribute('data-fb', fb);
  }
  const mPtr = { x: -1, y: -1 };
  function mNav() {
    return [...rowsEl.querySelectorAll('.pb-row')]
      .filter(r => !r.closest('.pb-msec:not([data-open]) .pb-mfold'))
      .map(el => el.dataset.model ? { el, type: 'model', model: allModels().find(m => m.key === el.dataset.model) } : { el, type: 'prov', pk: el.dataset.prov });
  }
  function renderModels(fresh) {
    const sel = st.model && st.model.key;
    if (fresh && sel) openProv.add(sel.split(':').slice(0, 2).join(':'));
    const sig = JSON.stringify(catalog) + '#' + sel;
    if (sig !== menuSig) {
      menuSig = sig;
      const keep = mScroll.scrollTop;   // a rebuild must not jump the list back to the top
      rowsEl.textContent = '';
      for (const [g, title] of GROUPS) {
        const t = document.createElement('div'); t.className = 'pb-mtitle'; t.textContent = title; rowsEl.appendChild(t);
        for (const p of catalog[g] || []) {
          const pk = g + ':' + p.id;
          const sec = document.createElement('div'); sec.className = 'pb-msec';
          if (openProv.has(pk)) sec.dataset.open = '';
          sec.innerHTML = '<button type="button" class="pb-row pb-mprov" aria-expanded="' + openProv.has(pk) + '">' + CHEV_R + '<span class="pb-row-name"></span><span class="pb-row-tag"></span></button>' +
            '<div class="pb-mfold"><div class="pb-mfold-in"></div></div>';
          const head = sec.querySelector('.pb-mprov');
          head.dataset.prov = pk;
          head.querySelector('.pb-row-name').textContent = p.name;
          head.querySelector('.pb-row-tag').textContent = p.models.length;
          const inner = sec.querySelector('.pb-mfold-in');
          for (const m of p.models) {
            const key = pk + ':' + m.id;
            const b = document.createElement('button');
            b.type = 'button'; b.className = 'pb-row pb-mrow'; b.setAttribute('role', 'option'); b.dataset.model = key;
            b.innerHTML = '<span class="pb-row-name"></span><span class="pb-row-check"' + (key === sel ? ' data-on' : '') + '>' + ICON.check + '</span>';
            b.querySelector('.pb-row-name').textContent = m.name;
            inner.appendChild(b);
          }
          sec.querySelector('.pb-mfold').addEventListener('transitionend', e => { if (e.propertyName === 'grid-template-rows') { placeGlow(false); mFade(); } });
          rowsEl.appendChild(sec);
        }
      }
      rowsEl.querySelectorAll('.pb-row').forEach(b => {
        b.addEventListener('mousedown', e => e.preventDefault());
        // follow real pointer movement only: rows sliding under a resting pointer (fold/scroll) must not steal the highlight
        b.addEventListener('pointermove', e => {
          if (e.clientX === mPtr.x && e.clientY === mPtr.y) return;
          mPtr.x = e.clientX; mPtr.y = e.clientY;
          const i = curList.findIndex(r => r.el === b);
          if (i >= 0 && i !== st.active) { st.active = i; placeGlow(false); }
        });
        b.addEventListener('click', () => { const r = curList.find(r => r.el === b); if (r) pick(r); });
      });
      mScroll.scrollTop = keep;
    }
    curList = mNav();
    if (fresh) { const i = curList.findIndex(r => r.type === 'model' && r.model && r.model.key === sel); st.active = i >= 0 ? i : 0; }
    placeGlow(fresh);
    mFade();
  }
  function toggleProv(pk) {
    const head = rowsEl.querySelector('.pb-mprov[data-prov="' + CSS.escape(pk) + '"]');
    if (!head) return;
    const sec = head.closest('.pb-msec');
    const open = !sec.hasAttribute('data-open');
    sec.toggleAttribute('data-open', open);
    head.setAttribute('aria-expanded', open);
    if (open) openProv.add(pk); else openProv.delete(pk);
    curList = mNav();
    st.active = Math.max(0, curList.findIndex(r => r.el === head));
    placeGlow(false);
  }
  function setModel(m, silent, fallback) {
    st.model = m;
    // A stand-in (the saved model is not in the catalog yet, e.g. a plugin's model while the plugins start) is not remembered.
    if (!fallback) try { if (m) localStorage.setItem(MODEL_KEY, JSON.stringify(m)); } catch (e) {}
    syncBar();
    st.onModel && m && st.onModel(m, { silent: !!silent });
  }
  function setCatalog(c) {
    catalog = { api: (c && c.api) || [], subs: (c && c.subs) || [] };
    const all = allModels();
    const saved = storedModel(), live = st.model;
    const cur = (saved && all.find(m => m.key === saved.key)) || (live && all.find(m => m.key === live.key));
    if (cur) setModel(cur, true);
    else if (all.length) setModel(all[0], true, true);
    else { st.model = null; syncBar(); }
    if (menuKind === 'model') renderMenu();
  }

  /* effort */
  const maxed = () => st.effortIndex === EFFORTS.length - 1;
  function setEffort(i) {
    const next = clamp(i, 0, EFFORTS.length - 1);
    if (next === st.effortIndex) return;
    st.effortIndex = next;
    syncEffort(); syncBar();
  }
  function syncEffort() {
    if (!menu || menuKind !== 'effort') return;
    const tr = menu.querySelector('.pb-effort-track');
    menu.querySelector('.pb-effort-level').textContent = EFFORTS[st.effortIndex];
    if (!tr.hasAttribute('data-drag')) {
      tr.style.setProperty('--pb-effort-x', stepAt(st.effortIndex));
      tr.style.setProperty('--pb-effort-fill', fillAt(st.effortIndex));
    }
    tr.setAttribute('aria-valuenow', st.effortIndex);
    tr.setAttribute('aria-valuetext', EFFORTS[st.effortIndex]);
  }
  function wireEffort(tr) {
    const frac = e => { const r = tr.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left - EDGE) / Math.max(1, r.width - 2 * EDGE))); };
    const follow = f => {
      const x = `calc(${EDGE}px + (100% - ${EDGE * 2}px) * ${f})`;
      tr.style.setProperty('--pb-effort-x', x);
      tr.style.setProperty('--pb-effort-fill', f >= 1 ? '100%' : `calc(${x} + ${EDGE}px)`);
    };
    let dragging = false, downX = 0;
    tr.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      try { tr.setPointerCapture(e.pointerId); } catch (_) {}
      dragging = true; downX = e.clientX;
      setEffort(Math.round(frac(e) * (EFFORTS.length - 1)));
    });
    tr.addEventListener('pointermove', e => {
      if (!dragging || !(e.buttons & 1)) return;
      if (!tr.hasAttribute('data-drag')) { if (Math.abs(e.clientX - downX) < 3) return; tr.setAttribute('data-drag', ''); }
      const f = frac(e);
      follow(f);
      setEffort(Math.round(f * (EFFORTS.length - 1)));
    });
    const release = () => { if (!dragging) return; dragging = false; tr.removeAttribute('data-drag'); syncEffort(); };
    tr.addEventListener('pointerup', release);
    tr.addEventListener('pointercancel', release);
    tr.addEventListener('lostpointercapture', release);
    tr.addEventListener('keydown', e => {
      const step = (e.key === 'ArrowRight' || e.key === 'ArrowUp') ? 1 : (e.key === 'ArrowLeft' || e.key === 'ArrowDown') ? -1 : 0;
      if (step) { e.preventDefault(); setEffort(st.effortIndex + step); }
      else if (e.key === 'Home') { e.preventDefault(); setEffort(0); }
      else if (e.key === 'End') { e.preventDefault(); setEffort(EFFORTS.length - 1); }
      else if (e.key === 'Escape') { st.effortOpen = false; render(); input.focus(); }
    });
  }

  /* sparks at Max effort */
  let sparkRaf = 0;
  function sparks(on) {
    cancelAnimationFrame(sparkRaf);
    const c = sparkCv.getContext('2d');
    if (!on || reduce) { c.clearRect(0, 0, sparkCv.width, sparkCv.height); return; }
    let w = 0, h = 0, due = 0, speed = 1, pulse = 0, lastT = performance.now();
    const parts = [];
    const size = () => { const r = sparkCv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); w = r.width; h = r.height; sparkCv.width = Math.round(w * d); sparkCv.height = Math.round(h * d); c.setTransform(d, 0, 0, d, 0, 0); };
    const spawn = burst => parts.push({ x: Math.random() * w, y: burst ? h * (0.2 + Math.random() * 0.8) : h + 3, r: 0.6 + Math.random() * 0.8,
      vy: -(7 + Math.random() * 9), sway: (Math.random() - 0.5) * 10, phase: Math.random() * Math.PI * 2, life: burst ? Math.random() * 1.2 : 0, span: 2.4 + Math.random() * 2.4 });
    size();
    for (let i = 0; i < 26; i++) spawn(true);
    typing.strokes = 0;
    const tick = now => {
      if (sparkCv.width !== Math.round(sparkCv.getBoundingClientRect().width * Math.min(2, devicePixelRatio || 1))) size();
      const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
      typing.energy *= Math.exp(-dt / 0.8); pulse *= Math.exp(-dt / 0.16);
      if (typing.strokes > 0) { typing.strokes = 0; pulse = 1; }
      const energy = typing.energy;
      speed += (1 + energy * 6 - speed) * (1 - Math.exp(-dt / 0.15));
      due += dt;
      while (due > 0.14) { due -= 0.14; if (parts.length < 30) spawn(false); }
      c.clearRect(0, 0, w, h);
      c.fillStyle = INK.ink; c.shadowColor = INK.ink; c.shadowBlur = 3 + energy * 6 + pulse * 3;
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        p.life += dt;
        if (p.life > p.span) { parts.splice(i, 1); continue; }
        const k = p.life / p.span, tw = 0.7 + 0.3 * Math.sin((now / 160) * (1 + energy) + p.phase);
        p.y += p.vy * dt * speed;
        if (p.y < -4) { p.y = h + 3; p.x = Math.random() * w; }
        const edge = Math.min(1, Math.max(0, p.y / 14), Math.max(0, (h - p.y) / 14));
        c.globalAlpha = Math.min(1, Math.sin(k * Math.PI) * (0.8 + energy * 0.25) * tw) * edge;
        c.beginPath(); c.arc(p.x + Math.sin((now / 900) * (1 + energy * 0.8) + p.phase) * p.sway, p.y, p.r * tw * (1 + energy * 0.35), 0, Math.PI * 2); c.fill();
      }
      c.globalAlpha = 1;
      sparkRaf = requestAnimationFrame(tick);
    };
    sparkRaf = requestAnimationFrame(tick);
  }

  /* bar state */
  let wasMax = false;
  function syncBar() {
    const canSend = input.value.trim().length > 0 || st.attachments.length > 0;
    const armed = st.busy || canSend;
    sendBtn.disabled = !armed;
    sendBtn.toggleAttribute('data-armed', armed);
    sendBtn.setAttribute('aria-label', st.busy ? 'Stop' : 'Send');
    modelBtn.querySelector('.v').textContent = st.model ? st.model.name : 'Model';
    effortBtn.querySelector('.v').textContent = EFFORTS[st.effortIndex];
    const m = maxed();
    host.toggleAttribute('data-max', m); field.toggleAttribute('data-max', m); effortBtn.toggleAttribute('data-max', m);
    if (m !== wasMax) { wasMax = m; sparks(m); }
    plusBtn.toggleAttribute('data-on', st.plusOpen); plusBtn.setAttribute('aria-expanded', st.plusOpen);
    modelBtn.toggleAttribute('data-on', st.modelOpen); modelBtn.setAttribute('aria-expanded', st.modelOpen);
    effortBtn.toggleAttribute('data-on', st.effortOpen); effortBtn.setAttribute('aria-expanded', st.effortOpen);
    micBtn.toggleAttribute('data-on', st.listening); micBtn.setAttribute('aria-pressed', st.listening);
    micBtn.setAttribute('aria-label', st.listening ? 'Stop dictation' : 'Dictate');
    if (micBtn.dataset.l !== String(st.listening)) {
      micBtn.dataset.l = String(st.listening);
      micBtn.innerHTML = st.listening ? '<span class="pb-eq" aria-hidden="true"><i></i><i></i><i></i></span>' : ICON.mic;
    }
  }
  function renderChips() {
    chips.innerHTML = st.attachments.map((f, i) => {
      const x = `<button type="button" class="pb-chip-x" data-i="${i}" aria-label="Remove ${esc(f.name)}">${ICON.x}</button>`;
      return f.image
        ? `<span class="pb-chip pb-chip-img"><img src="${esc(fileUrl(f.path))}" alt=""><span class="pb-chip-name">${esc(f.name)}</span>${x}</span>`
        : `<span class="pb-chip">${ICON.file.replace('width="15" height="15"', 'width="12" height="12"')}<span class="pb-chip-name">${esc(f.name)}</span>${x}</span>`;
    }).join('');
  }
  chips.addEventListener('click', e => {
    const x = e.target.closest('.pb-chip-x'); if (!x) return;
    e.stopPropagation();
    st.attachments.splice(+x.dataset.i, 1); renderChips(); syncBar();
  });
  // The text stays in the textarea for editing; this paints it underneath, with commands in blue.
  function paintHl() {
    const text = input.value;
    hl.innerHTML = text ? markCmds(esc(text)) : '';
    hl.scrollTop = input.scrollTop;
  }
  function autosize() {
    input.style.height = '0px';
    const max = LINE * MAX_ROWS;
    input.style.height = `${Math.min(input.scrollHeight, max)}px`;
    input.style.overflowY = input.scrollHeight > max ? 'auto' : 'hidden';
    paintHl();
    edgeFade();
  }
  function edgeFade() {
    const over = input.scrollHeight - input.clientHeight;
    const top = over > 1 ? Math.min(14, input.scrollTop) : 0;
    const bot = over > 1 ? Math.min(14, over - input.scrollTop) : 0;
    type.style.setProperty('--fade-t', `${top}px`);
    type.style.setProperty('--fade-b', `${bot}px`);
  }
  function render() { renderMenu(); syncBar(); }

  /* actions */
  function attach() {
    picker.value = '';
    picker.onchange = () => addFiles([...picker.files]);
    picker.click();
  }
  // Files from the picker, a paste or a drop are saved in the project (the main process answers with their path), so every agent can reach them.
  const adding = new Set();
  const MAX_ATTACHED = 8;
  async function addFiles(files) {
    const bridge = window.zenith && window.zenith.attachments;
    if (!bridge) return;
    for (const f of files) {
      if (st.attachments.length >= MAX_ATTACHED) break;
      const ticket = {};
      adding.add(ticket);
      try {
        const r = await bridge.add(f.name, await f.arrayBuffer());
        if (r && r.ok) { st.attachments.push({ name: r.name, path: r.path, image: r.image === true }); renderChips(); syncBar(); }
        else chatEvent('mgr', '<b>' + esc(f.name || 'File') + '</b> · ' + esc((r && r.error) || 'not attached'));
      } catch (e) { chatEvent('mgr', '<b>' + esc(f.name || 'File') + '</b> · not attached'); }
      adding.delete(ticket);
    }
    input.focus();
  }
  const hasFiles = (e) => Boolean(e.dataTransfer) && [...(e.dataTransfer.types || [])].includes('Files');
  let dropDepth = 0;
  window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { dropDepth++; host.toggleAttribute('data-drop', true); } });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', (e) => { if (hasFiles(e) && --dropDepth <= 0) { dropDepth = 0; host.removeAttribute('data-drop'); } });
  window.addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dropDepth = 0; host.removeAttribute('data-drop'); addFiles([...e.dataTransfer.files]); });
  input.addEventListener('paste', (e) => {
    const files = [...((e.clipboardData && e.clipboardData.files) || [])];
    if (files.length) { e.preventDefault(); addFiles(files); }
  });
  let picking = false;
  function pick(row) {
    const kind = menuKind;
    if (kind === 'model') {
      if (row.type === 'prov') { toggleProv(row.pk); return; }
      if (picking || !row.model) return;
      picking = true;
      menu.querySelectorAll('.pb-mrow').forEach(b => b.querySelector('.pb-row-check').toggleAttribute('data-on', b.dataset.model === row.model.key));
      setModel(row.model);
      setTimeout(() => { picking = false; if (menuKind === 'model') { st.modelOpen = false; render(); } input.focus(); }, 220);
      return;
    }
    const t = token();
    const head = t ? input.value.slice(0, t.start) : input.value;
    if (kind === 'plugin') {
      if (!row || row.disabled || !row.id) return;
      input.value = '/plugin ' + row.id + ' ';
      st.plusOpen = false; st.dismissed = true;
      autosize(); render(); input.focus(); drafted();
      return;
    }
    if (kind === 'design') {
      if (!row || row.disabled || !row.value) return;
      input.value = '/design ' + row.value + ' ';
      st.plusOpen = false; st.dismissed = true;
      autosize(); render(); input.focus(); drafted();
      return;
    }
    if (row.attach) { input.value = head; attach(); }
    else if (kind === 'at') input.value = `${head}@${row.name} `;
    else input.value = `${head}${row.name} `;
    st.plusOpen = false; st.dismissed = false;
    autosize(); render(); input.focus(); drafted();
  }
  const drafted = () => { st.onDraft && st.onDraft(input.value); };
  function send() {
    const canSend = input.value.trim().length > 0 || st.attachments.length > 0;
    const stopping = /^\/(stop|loop\s+stop|goal\s+stop)\s*$/i.test(input.value.trim());
    if (st.busy && !stopping) {
      // While the agent works, Enter hands it a note (it reads it at its next step; the turn is not stopped). A command waits for the turn.
      const note = input.value.trim();
      if (!note || note.startsWith('/') || !st.onNote) return;
      input.value = ''; st.dismissed = false; closeMenus();
      autosize(); render(); input.focus(); drafted();
      st.onNote(note);
      return;
    }
    if (!canSend) return;
    if (adding.size) return;
    const typed = input.value.trim();
    const only = st.attachments.every((f) => f.image);
    const text = typed || (st.attachments.length > 1 ? (only ? 'Look at the attached pictures.' : 'See the attached files.') : only ? 'Look at the attached picture.' : 'See the attached file.');
    const meta = { attachments: [...st.attachments], model: st.model, effort: EFFORTS[st.effortIndex], autoText: !typed };
    input.value = ''; st.attachments = []; st.dismissed = false; closeMenus();
    renderChips(); autosize(); render(); input.focus(); drafted();
    st.onSend && st.onSend(text, meta);
  }
  let dictSeq = 0;
  const DICTATION = ['Add tests for the swarm core', 'Write the docs for the swarm', 'Build a settings panel', 'Give Zen a memory folder'];
  function toggleListen() {
    if (st.listening) { dictSeq++; st.listening = false; syncBar(); return; }
    const seq = ++dictSeq;
    st.listening = true; syncBar();
    setTimeout(() => {
      if (seq !== dictSeq) return;
      st.listening = false;
      const text = DICTATION[Math.floor(Math.random() * DICTATION.length)];
      input.value = input.value.trim() ? `${input.value.trimEnd()} ${text}` : text;
      autosize(); syncBar(); input.focus(); drafted();
    }, 1800);
  }

  /* events */
  input.addEventListener('scroll', () => { hl.scrollTop = input.scrollTop; edgeFade(); }, { passive: true });
  input.addEventListener('input', () => {
    typing.energy = Math.min(1.6, typing.energy + 0.22);
    typing.strokes = Math.min(4, typing.strokes + 1);
    st.dismissed = false; closeMenus(); st.active = 0;
    autosize(); render(); drafted();
  });
  input.addEventListener('focus', () => { if (st.plusOpen || st.modelOpen || st.effortOpen) { closeMenus(); render(); } });
  input.addEventListener('keydown', e => {
    if (menuKind && menuKind !== 'effort' && curList.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        st.active = (cursor() + (e.key === 'ArrowDown' ? 1 : curList.length - 1)) % curList.length;
        placeGlow(false, true); return;
      }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); pick(curList[cursor()]); return; }
    }
    if (e.key === 'Escape') { if (menuKind) { e.preventDefault(); st.dismissed = true; closeMenus(); render(); } return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });
  field.addEventListener('pointerdown', e => { if (e.target === field || e.target === input) { if (st.plusOpen || st.modelOpen || st.effortOpen) { closeMenus(); render(); } } });
  field.addEventListener('click', e => { if (e.target === field) input.focus({ preventScroll: true }); });
  [plusBtn, modelBtn, effortBtn, micBtn, sendBtn].forEach(b => b.addEventListener('mousedown', e => e.preventDefault()));
  plusBtn.addEventListener('click', () => { const v = !st.plusOpen; closeMenus(); st.plusOpen = v; st.active = 0; render(); input.focus(); });
  modelBtn.addEventListener('click', () => { const v = !st.modelOpen; closeMenus(); st.modelOpen = v; st.active = 0; render(); input.focus(); });
  effortBtn.addEventListener('click', () => { const v = !st.effortOpen; closeMenus(); st.effortOpen = v; render(); input.focus(); });
  micBtn.addEventListener('click', toggleListen);
  sendBtn.addEventListener('pointerdown', e => { if (e.button === 0 && !sendBtn.disabled) sendBtn.setAttribute('data-pressed', ''); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => sendBtn.addEventListener(ev, () => sendBtn.removeAttribute('data-pressed')));
  sendBtn.addEventListener('click', () => { if (st.busy) st.onStop && st.onStop(); else send(); });
  document.addEventListener('pointerdown', e => { if ((st.plusOpen || st.modelOpen || st.effortOpen || menuKind) && !host.contains(e.target)) { st.dismissed = true; closeMenus(); render(); } });

  render(); autosize();

  return {
    focus: () => input.focus({ preventScroll: true }),
    setBusy(b) { if (st.busy === b) return; st.busy = b; morph(b); syncBar(); },
    effort: () => EFFORTS[st.effortIndex],
    busy: () => st.busy,
    model: () => st.model,
    // Close whatever menu the prompt bar has open (another control took the stage).
    dismiss() { st.dismissed = true; closeMenus(); render(); },
    setDraft(t) { input.value = t; autosize(); syncBar(); input.focus({ preventScroll: true }); drafted(); },
    // Text from an answer goes in as a Markdown quote after what is already written, the caret below it.
    quote(t) {
      const q = String(t || '').trim().split('\n').map((l) => '> ' + l).join('\n');
      if (!q.trim()) return;
      input.value = (input.value.trim() ? input.value.replace(/\s*$/, '') + '\n\n' : '') + q + '\n\n';
      autosize(); syncBar(); input.focus({ preventScroll: true }); input.setSelectionRange(input.value.length, input.value.length); drafted();
    },
    // Show a chat's saved draft without echoing it back as a change.
    loadDraft(t) { input.value = t || ''; st.dismissed = false; closeMenus(); autosize(); render(); },
    on(handlers) { Object.assign(st, handlers); if (st.model && handlers.onModel) handlers.onModel(st.model, { silent: true }); },
    setCatalog,
  };
})();

/* Custom instructions live in the main process now (every agent reads them). Earlier versions kept them in this window's storage: move them over once. */
if (shell && shell.instructions) {
  shell.instructions.get().then((text) => {
    let old = '';
    try { old = localStorage.getItem('zenith-instructions') || ''; } catch (e) {}
    if (!text && old) shell.instructions.set(old);
    if (old) { try { localStorage.removeItem('zenith-instructions'); } catch (e) {} }
  }).catch(() => {});
}
/* The Plugins pane drafts here: "/plugin <id> " for an edit, or the MCP connection sentence. */
document.addEventListener('zenith-draft', (e) => {
  const text = e && e.detail && typeof e.detail.text === 'string' ? e.detail.text : '';
  if (!text) return;
  PB.setDraft(text);
});

/* ---------- chat ---------- */
const logEl = document.getElementById('log');
const scroll = () => { logEl.scrollTop = logEl.scrollHeight; };

function userMessage(text, attachments = []) {
  const el = document.createElement('div'); el.className = 'msg me';
  const att = (f) => (typeof f === 'string' ? `<span>${esc(f)}</span>`
    : f.image ? `<button type="button" class="att-pic" data-path="${esc(f.path)}" aria-label="${esc(f.name)}"><img src="${esc(fileUrl(f.path))}" alt="${esc(f.name)}"></button>`
      : `<span class="att-file" data-path="${esc(f.path)}">${esc(f.name)}</span>`);
  el.innerHTML = (text ? bubbleHtml(text) : '') + (attachments.length ? `<div class="files-att">${attachments.map(att).join('')}</div>` : '');
  return el;
}
// What a message holds: quotes from the answers it begins with (lines that start with ">"), shown small, three lines of them until a
// click opens the rest, then the message itself.
function bubbleHtml(text) {
  const lines = text.split('\n');
  let i = 0;
  while (i < lines.length && (lines[i].startsWith('>') || !lines[i].trim())) i++;
  const quote = lines.slice(0, i).filter((l) => l.startsWith('>')).map((l) => l.replace(/^> ?/, '')).join('\n').trim();
  if (!quote) return withSecretsHidden(text);
  const rest = lines.slice(i).join('\n');
  return `<div class="quote" title="Click to show all">${withSecretsHidden(quote)}</div>` + (rest.trim() ? withSecretsHidden(rest) : '');
}
// A key or token the user pasted into a message is shown hidden (renderer/secrets.js); a click shows it, another hides it again.
// The model and the saved chat have the text as it was written: only what is on screen is covered.
function withSecretsHidden(text) {
  const plain = (s) => markCmds(esc(s).replace(/\n/g, '<br>'));
  const hits = window.ZSECRETS ? ZSECRETS.find(text) : [];
  if (!hits.length) return plain(text);
  let out = '', at = 0;
  for (const h of hits) {
    const full = text.slice(h.start, h.end);
    out += plain(text.slice(at, h.start)) + `<button type="button" class="secret" data-hidden data-full="${esc(full)}" title="${esc(h.kind)}: click to show">${esc(ZSECRETS.hide(full))}</button>`;
    at = h.end;
  }
  return out + plain(text.slice(at));
}
// A picture or file in a message opens in its own app.
logEl.addEventListener('click', (e) => {
  const quote = e.target.closest('.quote');
  if (quote && !e.target.closest('.secret')) { quote.toggleAttribute('data-open'); quote.title = quote.hasAttribute('data-open') ? 'Click to fold' : 'Click to show all'; return; }
  const secret = e.target.closest('.secret');
  if (secret) {
    const hidden = secret.hasAttribute('data-hidden');
    secret.textContent = hidden ? secret.dataset.full : ZSECRETS.hide(secret.dataset.full);
    secret.toggleAttribute('data-hidden', !hidden);
    secret.title = (secret.title.split(':')[0]) + (hidden ? ': click to hide' : ': click to show');
    return;
  }
  const t = e.target.closest('.att-pic, .att-file');
  if (t && t.dataset.path && shell && shell.fs) shell.fs.open(t.dataset.path).catch(() => {});
});
/* Quote: text selected in an answer goes into the prompt as a Markdown quote; the message that is sent shows it small (bubbleHtml). */
const quoteBtn = document.createElement('button');
quoteBtn.type = 'button'; quoteBtn.className = 'quote-btn'; quoteBtn.textContent = 'Quote'; quoteBtn.hidden = true;
document.body.appendChild(quoteBtn);
let quoteText = '';
const hideQuote = () => { quoteBtn.hidden = true; quoteText = ''; };
function showQuote() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return hideQuote();
  const range = sel.getRangeAt(0);
  const at = range.commonAncestorContainer;
  const answer = (at.nodeType === 1 ? at : at.parentElement) && (at.nodeType === 1 ? at : at.parentElement).closest('.msg.zen:not(.err)');
  const text = sel.toString().trim();
  if (!answer || !logEl.contains(answer) || text.length < 2) return hideQuote();
  quoteText = text.slice(0, 4000);
  const r = range.getBoundingClientRect();
  quoteBtn.hidden = false;
  const w = quoteBtn.offsetWidth || 54;
  quoteBtn.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  quoteBtn.style.top = Math.max(8, r.top - 34) + 'px';
}
logEl.addEventListener('mouseup', () => setTimeout(showQuote, 0));
document.addEventListener('keyup', (e) => { if (e.shiftKey) setTimeout(showQuote, 0); });
document.addEventListener('selectionchange', () => { if (!quoteBtn.hidden) { const s = window.getSelection(); if (!s || s.isCollapsed) hideQuote(); } });
logEl.addEventListener('scroll', hideQuote, { passive: true });
quoteBtn.addEventListener('mousedown', (e) => e.preventDefault());       // the selection stays while the button is pressed
quoteBtn.addEventListener('click', () => { const t = quoteText; hideQuote(); window.getSelection().removeAllRanges(); PB.quote(t); });

const toastsEl = document.getElementById('toasts');
const TOAST_MS = 4800, TOAST_MAX = 4;
let toastStreak = 0, toastLast = 0;
function chatEvent(kind, html) {
  const now = performance.now();
  toastStreak = now - toastLast < 250 ? toastStreak + 1 : 0; toastLast = now;
  const delay = toastStreak * 110;
  const wrap = document.createElement('div'); wrap.className = 'toast-wrap';
  wrap.innerHTML = `<div><div class="toast k-${kind}"><i class="sh ${kind}"></i><span>${html}</span></div></div>`;
  toastsEl.appendChild(wrap);
  const live = [...toastsEl.querySelectorAll('.toast-wrap:not([data-leave])')];
  live.slice(0, Math.max(0, live.length - TOAST_MAX)).forEach(dismiss);
  depthToasts();
  const t = wrap.querySelector('.toast');
  t.style.animationDelay = `${delay}ms`;
  let left = TOAST_MS + delay, started = performance.now(), timer = setTimeout(() => dismiss(wrap), left);
  t.addEventListener('pointerenter', () => { clearTimeout(timer); left -= performance.now() - started; });
  t.addEventListener('pointerleave', () => { started = performance.now(); timer = setTimeout(() => dismiss(wrap), Math.max(900, left)); });
}
function dismiss(wrap) {
  if (wrap.hasAttribute('data-leave')) return;
  let above = wrap.previousElementSibling, top = true;
  for (; above; above = above.previousElementSibling) if (!above.hasAttribute('data-leave')) { top = false; break; }
  wrap.setAttribute('data-leave', top ? 'top' : 'mid');
  depthToasts();
  setTimeout(() => wrap.remove(), 520);
}
function depthToasts() {
  const live = [...toastsEl.querySelectorAll('.toast-wrap:not([data-leave])')];
  live.forEach((w, i) => w.style.setProperty('--d', live.length - 1 - i));
}
/* =====================================================================
   Thought Line — vanilla port of React Bits "Thought Line"
   (MIT + Commons Clause, (c) 2026 David Haz).
   ===================================================================== */
const tlFmt = ds => (ds < 600 ? `${(ds / 10).toFixed(1)}s` : `${Math.floor(ds / 600)}m ${((ds % 600) / 10).toFixed(1)}s`);
const tlSpoken = ds => (ds < 600 ? `${(ds / 10).toFixed(1)} seconds` : `${Math.floor(ds / 600)} minutes ${((ds % 600) / 10).toFixed(1)} seconds`);
function thoughtLine() {
  const el = document.createElement('div');
  el.className = 'tl';
  el.dataset.working = ''; el.dataset.open = '';
  el.innerHTML =
    `<button type="button" class="tl-head" aria-expanded="true" tabindex="-1">` +
      `<span class="tl-label" aria-hidden="true"><span class="tl-text tl-work" data-active><span class="tl-breath">Thinking…</span></span><span class="tl-text tl-done">Thought for</span></span>` +
      `<span class="tl-timer" aria-hidden="true">0.0s</span>` +
      `<span class="tl-chev" aria-hidden="true">${ICON.chev}</span>` +
      `<span class="tl-sr" role="status">Thinking…</span>` +
    `</button>` +
    `<div class="tl-trace" data-open aria-hidden="false"><div class="tl-fold"><div class="tl-steps"></div></div></div>`;
  logEl.appendChild(el); scroll();
  const head = el.querySelector('.tl-head'), stack = el.querySelector('.tl-label');
  const work = el.querySelector('.tl-work'), done = el.querySelector('.tl-done');
  const timer = el.querySelector('.tl-timer'), chev = el.querySelector('.tl-chev'), sr = el.querySelector('.tl-sr');
  const trace = el.querySelector('.tl-trace'), steps = el.querySelector('.tl-steps');
  let working = true, ds = 0, open = true, count = 0;
  const t0 = performance.now();
  const iv = setInterval(() => { ds = Math.floor((performance.now() - t0) / 100); timer.textContent = tlFmt(ds); }, 100);

  function place(glide) {
    const active = working ? work : done;
    const shift = active.offsetWidth - stack.offsetWidth;
    if (!glide) timer.style.transition = 'none';
    timer.style.transform = `translateX(${shift}px)`;
    if (!glide) { void timer.offsetWidth; timer.style.transition = ''; }
  }
  place(false);
  const ro = new ResizeObserver(() => place(false));
  ro.observe(work); ro.observe(done);
  function setOpen(v) {
    open = v;
    el.toggleAttribute('data-open', v && count > 0);
    trace.toggleAttribute('data-open', v);
    trace.setAttribute('aria-hidden', String(!v));
    if (count > 0) head.setAttribute('aria-expanded', String(v));
  }
  head.addEventListener('click', () => { if (count > 0) setOpen(!open); });

  const markDone = step => {
    step.dataset.done = '';
    step.querySelector('.tl-mark').innerHTML = ICON.check;
  };
  return {
    el,
    addStep(text) {
      if (!working) return;
      steps.querySelectorAll('.tl-step:not([data-done])').forEach(markDone);
      const s = document.createElement('div');
      s.className = 'tl-step';
      s.innerHTML = `<span class="tl-mark" aria-hidden="true"><i class="tl-pulse"></i></span><span class="tl-step-text">${esc(text)}</span>`;
      steps.appendChild(s);
      count++;
      head.dataset.toggle = ''; head.tabIndex = 0; chev.dataset.on = '';
      setOpen(open);
      scroll();
    },
    empty: () => count === 0,
    settle(fixedSeconds) {
      if (!working) return;
      clearInterval(iv);
      if (fixedSeconds != null) { ds = Math.round(fixedSeconds * 10); timer.textContent = tlFmt(ds); }
      working = false;
      el.removeAttribute('data-working');
      work.removeAttribute('data-active'); done.dataset.active = '';
      steps.querySelectorAll('.tl-step:not([data-done])').forEach(markDone);
      place(fixedSeconds == null);
      // The line is finished and this was its last placement (place() reads offsetWidth, so the layout is already done).
      // Disconnecting here rather than from the observer's own callback is what actually frees the two spans: at rest no
      // callback comes, so the observer stayed registered and held the whole removed line for the session.
      ro.disconnect();
      sr.textContent = `Thought for ${tlSpoken(ds)}`;
      setOpen(false);
    },
  };
}
/* ---------- chat with Zen: real model calls (main process streams chat:event) ---------- */
const history = [];
let current = null;
const newId = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
let session = newId();           // one id per conversation (New chat starts a new one)
const fmtMsg = s => markCmds(esc(s)
  .replace(/`([^`\n]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
  .replace(/\n/g, '<br>'));
// Zen's answers are Markdown with code, tables, diagrams and file chips (md.js); user text stays plain.
const renderMDMarkup = (el, text) => { el.innerHTML = window.ZMD ? ZMD.render(text) : fmtMsg(text); };
const renderMD = (el, text) => {
  renderMDMarkup(el, text);
  if (window.ZMD) ZMD.paint(el);
};

// A reply is a run of segments: thought line (with tool steps) → text → thought line → text …
function chatFlush(c) {
  cancelAnimationFrame(c.raf); c.raf = 0;
  if (c.seg && c.seg.shown < c.seg.text.length) {
    renderMD(c.seg.el, c.seg.text);
    c.seg.shown = c.seg.text.length;
  }
}
function chatFinish(c) {
  if (c !== current) return;
  if (c.thought) { c.thought.settle(); c.thought = null; }
  if (!c.err) chatFlush(c); else { cancelAnimationFrame(c.raf); c.raf = 0; }
  c.text = c.text.trim();
  // A message the agent never received leaves no trace. One it did receive stays in the conversation, even when its turn broke off
  // (an error, Stop) with nothing said: the agent's next turn is built from this history, and "continue" must still know the task.
  if (c.text) { history.push({ role: 'assistant', content: c.text }); saveChat(); }
  else if (history.length && history[history.length - 1].role === 'user') {
    if (c.unsent) history.pop();
    else { history.push({ role: 'assistant', content: '[The user stopped this turn before any answer came.]' }); saveChat(); }
  }
  current = null;
  wake();
  PB.setBusy(false);
  settleNotes(c);
  scroll();
  Loop.idle();
}
function chatReveal(c) {
  if (c.raf) return;
  let frames = 0, skip = 0;
  const step = () => {
    if (c !== current) return;
    const s = c.seg;
    const gap = s ? s.text.length - s.shown : 0;
    if (gap <= 0) { c.raf = 0; if (c.finished) chatFinish(c); return; }
    // The parse and the layout of an answer grow with it, so a long one buys itself frames off: a redraw that costs 6 ms or
    // more is followed by one skipped frame per 3 ms it took, which keeps the window responsive while the text keeps up.
    if (skip > 0) { skip--; c.raf = requestAnimationFrame(step); return; }
    // The Markdown is parsed and laid out again each time it is shown (3 to 5 ms for a long answer): every other frame, with
    // twice the text, types at the same speed for half the work.
    if (frames++ & 1) { c.raf = requestAnimationFrame(step); return; }
    // Long answers skip the typewriter: re-rendering a wall of Markdown per frame costs more than it shows.
    s.shown += gap > 2400 ? gap : Math.min(gap, Math.max(4, Math.ceil(gap / 5)));
    const t0 = performance.now();
    renderMD(s.el, s.text.slice(0, s.shown));
    scroll();
    const spent = performance.now() - t0;
    if (spent > 6) skip = Math.min(12, Math.floor(spent / 3));
    c.raf = requestAnimationFrame(step);
  };
  c.raf = requestAnimationFrame(step);
}
function onChatEvent(ev) {
  const c = current;
  if (!c || !ev || ev.id !== c.id) return;
  if (ev.type === 'delta' && ev.text) {
    c.text += ev.text;
    let t = ev.text;
    if (!c.seg) {
      t = t.replace(/^\s+/, '');
      if (!t) return;
      if (c.thought) { c.thought.settle(); c.thought = null; }
      const el = document.createElement('div'); el.className = 'msg zen'; logEl.appendChild(el);
      c.seg = { el, text: '', shown: 0 };
    }
    c.seg.text += t;
    chatReveal(c);
  } else if (ev.type === 'step' && ev.text) {
    if (!c.thought) { chatFlush(c); c.seg = null; c.thought = thoughtLine(); }
    c.thought.addStep(ev.text);
  } else if (ev.type === 'todo' && Array.isArray(ev.todos)) {
    renderTodo(c, ev.todos);
  } else if (ev.type === 'present' && Array.isArray(ev.files)) {
    renderPresent(c, ev.files);
  } else if (ev.type === 'changes' && Array.isArray(ev.files)) {
    renderChanges(c, ev.files, Number(ev.more) || 0);
  } else if (ev.type === 'note' && ev.note) {
    // the agent has been given a note the user wrote while it worked
    const n = c.notes && c.notes.get(ev.note);
    if (n) { n.read = true; n.el.dataset.note = 'read'; }
  } else if (ev.type === 'goal') {
    if (ev.state === 'complete') chatEvent('mgr', '<b>Goal</b> · <span class="ok">complete</span>');
    else if (ev.state === 'blocked') chatEvent('mgr', '<b>Goal</b> · blocked');
    else if (ev.state === 'limit') chatEvent('mgr', `<b>Goal</b> · stopped after ${ev.round} rounds`);
  } else if (ev.type === 'done') {
    c.finished = true;
    if (!c.raf) chatFinish(c);
  } else if (ev.type === 'error') {
    if (c.thought) { c.thought.settle(); c.thought = null; }
    chatFlush(c);
    const el = document.createElement('div'); logEl.appendChild(el);
    c.el = el;
    c.el.className = 'msg zen err';
    c.el.textContent = ev.text || 'Something went wrong.';
    // A turn that broke off can be picked up with one click: it says "continue", which the agent reads as "go on from where you were".
    if (!/not connected|nothing to send|no model/i.test(ev.text || '')) {
      const again = document.createElement('button');
      again.type = 'button'; again.className = 'err-act'; again.textContent = 'Continue';
      again.addEventListener('click', () => { again.remove(); if (!PB.busy()) handleSend('continue', { attachments: [], model: PB.model(), effort: PB.effort(), autoText: false }); });
      c.el.appendChild(again);
    }
    // What the agent had said before it broke off stays in the conversation, with the error: "continue" starts from it.
    const said = c.text.trim();
    c.text = c.unsent ? '' : (said ? said + '\n\n' : '') + '[The turn stopped here with an error: ' + (ev.text || 'Something went wrong.') + ']';
    c.err = true;
    c.finished = true;
    chatFinish(c);
  }
}
if (shell && shell.chat) shell.chat.onEvent(onChatEvent);

// The checklist the main agent keeps (todo_write): one block per reply, updated in place.
function renderTodo(c, todos) {
  if (!todos.length) { if (c.todo) { c.todo.remove(); c.todo = null; } return; }
  if (!c.todo) {
    if (c.thought) { if (c.thought.empty() && !c.text) { c.thought.settle(); c.thought.el.remove(); } else c.thought.settle(); c.thought = null; }
    chatFlush(c); c.seg = null;
    c.todo = document.createElement('div'); c.todo.className = 'todo';
    logEl.appendChild(c.todo);
  }
  const rows = [...c.todo.children];
  todos.forEach((t, i) => {
    let r = rows[i];
    if (!r) { r = document.createElement('div'); r.className = 'todo-row'; r.innerHTML = '<span class="tl-mark" aria-hidden="true"></span><span class="todo-text"></span>'; c.todo.appendChild(r); }
    if (r.dataset.s !== t.status) {
      r.dataset.s = t.status;
      r.firstChild.innerHTML = t.status === 'completed' ? ICON.check : t.status === 'in_progress' ? '<i class="tl-pulse"></i>' : '<i></i>';
    }
    if (r.lastChild.textContent !== t.content) r.lastChild.textContent = t.content;
  });
  rows.slice(todos.length).forEach(r => r.remove());
  scroll();
}

/* ---------- files handed over: cards the user opens with one click (present tool) ---------- */
let delivered = [];                       // kept with the saved chat, replayed after its turn's answer
const DLV_ICON = {
  img: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"><rect x="2" y="2.6" width="12" height="10.8" rx="2"/><path d="M2 10.4l3.2-3.1 2.6 2.5 2.1-2.2L14 10"/><circle cx="5.6" cy="5.6" r="1.05" fill="currentColor" stroke="none"/></svg>',
  doc: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"><path d="M3.4 1.8h5.2l4 4v8.4H3.4z"/><path d="M8.4 1.9v4h3.9"/><path d="M5.6 9.2h4.8M5.6 11.4h4.8"/></svg>',
  code: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5.6 4.4L2.6 8l3 3.6M10.4 4.4l3 3.6-3 3.6"/></svg>',
  page: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"><rect x="2.2" y="2.6" width="11.6" height="10.8" rx="2"/><path d="M2.4 5.6h11.2"/><path d="M5.4 8.4h5.2M5.4 10.6h3.4"/></svg>',
  deck: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"><rect x="2" y="2.8" width="12" height="8.4" rx="1.6"/><path d="M5.6 13.4h4.8"/></svg>',
  file: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"><path d="M3.4 1.8h5.2l4 4v8.4H3.4z"/><path d="M8.4 1.9v4h3.9"/></svg>',
};
function iconFor(name) {
  const ext = (/\.([a-z0-9]+)$/i.exec(String(name)) || [])[1] ? (/\.([a-z0-9]+)$/i.exec(String(name)))[1].toLowerCase() : '';
  if (/^(png|jpe?g|webp|gif|svg|avif|bmp|ico)$/.test(ext)) return DLV_ICON.img;
  if (/^(html?|htm)$/.test(ext)) return DLV_ICON.page;
  if (/^(pptx?|ppt|key|odp)$/.test(ext)) return DLV_ICON.deck;
  if (/^(js|mjs|cjs|ts|tsx|jsx|css|json|md|py|sh|ps1|yml|yaml|toml|c|cpp|h|rs|go|java)$/.test(ext)) return DLV_ICON.code;
  if (/^(pdf|docx?|doc|txt|rtf|odt|xlsx?|csv)$/.test(ext)) return DLV_ICON.doc;
  return DLV_ICON.file;
}
function sizeOf(n) {
  const v = Number(n) || 0;
  if (v < 1024) return v + ' B';
  if (v < 1024 * 1024) return (v / 1024).toFixed(v < 10240 ? 1 : 0) + ' KB';
  return (v / (1024 * 1024)).toFixed(1) + ' MB';
}
function presentCards(files) {
  const box = document.createElement('div');
  box.className = 'dlv';
  for (const f of files) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'dlv-card';
    card.dataset.path = f.path;
    card.title = f.path + '\nShift-click to show it in the folder';
    card.innerHTML = '<span class="dlv-ico">' + iconFor(f.name) + '</span><span class="dlv-txt">' +
      '<span class="dlv-name"></span><span class="dlv-desc"></span></span><span class="dlv-act">Open</span>';
    card.querySelector('.dlv-name').textContent = f.name || 'file';
    const bits = [];
    if (f.description) bits.push(f.description);
    if (f.size) bits.push(sizeOf(f.size));
    card.querySelector('.dlv-desc').textContent = bits.join(' · ');
    card.addEventListener('click', (e) => {
      if (!shell || !shell.fs) return;
      if (e.shiftKey) shell.fs.reveal(f.path).catch(() => {});
      else shell.fs.open(f.path).catch(() => {});
    });
    box.appendChild(card);
  }
  return box;
}
function renderPresent(c, files) {
  const seen = c.delivered;
  const fresh = [];
  for (const f of files) {
    if (!f || typeof f.path !== 'string' || seen.has(f.path)) continue;
    seen.add(f.path);
    fresh.push({ path: f.path, name: String(f.name || ''), size: Number(f.size) || 0, description: String(f.description || '') });
  }
  if (!fresh.length) return;
  if (c.thought) { c.thought.settle(); c.thought = null; }
  chatFlush(c);
  c.seg = null;                       // the answer that follows goes below the cards
  logEl.appendChild(presentCards(fresh));
  for (const f of fresh) delivered.push({ ...f, after: history.length });
  scroll();
}

/* ---------- what the turn changed in the project: a card under the answer ---------- */
// One row per file with its added and removed lines; a row with a diff opens it in place, and the arrow opens the file itself.
let changedCards = [];                    // kept with the saved chat, like the files handed over
const CHG_OPEN = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3H3.6A1.6 1.6 0 0 0 2 4.6v7.8A1.6 1.6 0 0 0 3.6 14h7.8a1.6 1.6 0 0 0 1.6-1.6V10M9 2h5v5M14 2L7.5 8.5"/></svg>';
const CHG_CHEV = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';
const CHG_LETTER = { added: 'A', modified: 'M', deleted: 'D' };
function chgCounts(add, del) {
  const box = document.createElement('span');
  box.className = 'chg-n';
  if (add == null && del == null) return box;
  if (add) { const a = document.createElement('i'); a.className = 'a'; a.textContent = '+' + add; box.appendChild(a); }
  if (del) { const d = document.createElement('i'); d.className = 'd'; d.textContent = '−' + del; box.appendChild(d); }
  return box;
}
function chgDiff(text) {
  const pre = document.createElement('pre');
  pre.className = 'md-pre md-diff chg-diff-pre';
  const code = document.createElement('code');
  for (const line of String(text).split('\n')) {
    const i = document.createElement('i');
    i.className = 'dl' + (line[0] === '+' ? ' add' : line[0] === '-' ? ' del' : line[0] === '@' ? ' hunk' : '');
    i.textContent = line || ' ';
    code.appendChild(i);
  }
  pre.appendChild(code);
  return pre;
}
function changesCard(files, more) {
  const card = document.createElement('div');
  card.className = 'chg';
  let add = 0, del = 0;
  for (const f of files) { add += f.add || 0; del += f.del || 0; }
  const total = files.length + (more || 0);
  const head = document.createElement('button');
  head.type = 'button'; head.className = 'chg-head';
  head.innerHTML = '<span class="chg-title"></span><span class="chg-chev">' + CHG_CHEV + '</span>';
  head.querySelector('.chg-title').textContent = total + (total === 1 ? ' file changed' : ' files changed');
  head.insertBefore(chgCounts(add, del), head.lastChild);
  const list = document.createElement('div');
  list.className = 'chg-list';
  for (const f of files) {
    const row = document.createElement('div');
    row.className = 'chg-row';
    row.dataset.s = f.status;
    const line = document.createElement('button');
    line.type = 'button'; line.className = 'chg-line';
    const slash = f.path.lastIndexOf('/');
    line.innerHTML = '<span class="chg-s"></span><span class="chg-p"><span class="chg-dir"></span><span class="chg-name"></span></span>';
    line.querySelector('.chg-s').textContent = CHG_LETTER[f.status] || 'M';
    line.querySelector('.chg-dir').textContent = slash >= 0 ? f.path.slice(0, slash + 1) : '';
    line.querySelector('.chg-name').textContent = slash >= 0 ? f.path.slice(slash + 1) : f.path;
    line.title = f.path;
    line.appendChild(chgCounts(f.add, f.del));
    row.appendChild(line);
    const open = document.createElement('button');
    open.type = 'button'; open.className = 'chg-open'; open.innerHTML = CHG_OPEN;
    open.setAttribute('aria-label', 'Open ' + f.path);
    if (f.status === 'deleted' || !f.abs) open.disabled = true;
    open.addEventListener('click', (e) => { if (shell && shell.fs && f.abs) (e.shiftKey ? shell.fs.reveal(f.abs) : shell.fs.open(f.abs)).catch(() => {}); });
    row.appendChild(open);
    if (f.diff) {
      // The diff is built when the row is first opened: a card of twenty files costs nothing until one is looked at.
      row.dataset.diff = '';
      line.setAttribute('aria-expanded', 'false');
      line.addEventListener('click', () => {
        const opening = !row.hasAttribute('data-open');
        if (opening && !row.querySelector('.chg-diff-pre')) row.appendChild(chgDiff(f.diff));
        row.toggleAttribute('data-open', opening);
        line.setAttribute('aria-expanded', String(opening));
        scroll();
      });
    } else if (f.abs && f.status !== 'deleted') {
      line.addEventListener('click', (e) => { if (shell && shell.fs) (e.shiftKey ? shell.fs.reveal(f.abs) : shell.fs.open(f.abs)).catch(() => {}); });
    }
    list.appendChild(row);
  }
  if (more) {
    const m = document.createElement('div');
    m.className = 'chg-more'; m.textContent = '+' + more + ' more';
    list.appendChild(m);
  }
  const fold = (open) => { card.toggleAttribute('data-folded', !open); head.setAttribute('aria-expanded', String(open)); };
  fold(files.length <= 6);
  head.addEventListener('click', () => { fold(card.hasAttribute('data-folded')); scroll(); });
  card.append(head, list);
  return card;
}
function renderChanges(c, files, more) {
  const rows = files.filter((f) => f && typeof f.path === 'string' && CHG_LETTER[f.status]);
  if (!rows.length) return;
  if (c.thought) { c.thought.settle(); c.thought = null; }
  chatFlush(c);
  logEl.appendChild(changesCard(rows, more));
  // What is kept with the chat has no diffs (they can be long): a reopened card lists the files and opens them.
  changedCards.push({ after: history.length, more: more || 0, files: rows.slice(0, 60).map((f) => ({ path: f.path, abs: f.abs, status: f.status, add: f.add, del: f.del })) });
  scroll();
}

/* Ask access: shell commands wait for Allow / Deny right in the chat. */
const Approvals = (() => {
  const cards = new Map();
  function close(key) {
    const el = cards.get(key);
    if (!el) return;
    cards.delete(key);
    el.dataset.gone = '';
    setTimeout(() => el.remove(), 380);
  }
  function show(a) {
    if (!a || !a.key) return;
    if (a.gone) return close(a.key);
    const el = document.createElement('div'); el.className = 'ap';
    el.innerHTML = '<div>' + (a.name ? `<span class="ap-who">${esc(a.name)}</span>` : '') +
      `<pre class="ap-cmd"></pre><div class="ap-row"><button type="button" class="ap-btn" data-ok>Allow</button><button type="button" class="ap-btn">Deny</button></div></div>`;
    el.querySelector('.ap-cmd').textContent = a.command;
    el.querySelectorAll('.ap-btn').forEach(b => b.addEventListener('click', () => {
      shell.chat.approve(a.key, b.hasAttribute('data-ok'));
      close(a.key);
    }));
    cards.set(a.key, el);
    logEl.appendChild(el);
    if (current) { if (current.thought) { current.thought.settle(); current.thought = null; } chatFlush(current); current.seg = null; }
    scroll();
  }
  return { show, clear: () => [...cards.keys()].forEach(close) };
})();
if (shell && shell.chat && shell.chat.onApproval) shell.chat.onApproval(Approvals.show);

// Access: Turbo (default) runs every tool without asking; Ask shows Allow / Deny for shell commands.
// The main process always holds the current mode, so a switch reaches agents that are already running.
const retryChoice = (key, fallback) => { try { return localStorage.getItem(key) || fallback; } catch (e) { return fallback; } };
const accessMode = () => { try { return localStorage.getItem('zenith-access') === 'ask' ? 'ask' : 'turbo'; } catch (e) { return 'turbo'; } };
try { if (!localStorage.getItem('zenith-access-v2')) { localStorage.setItem('zenith-access', 'turbo'); localStorage.setItem('zenith-access-v2', '1'); } } catch (e) {}
if (shell && shell.access) shell.access.set(accessMode());
addEventListener('storage', e => { if (e.key === 'zenith-access' && shell && shell.access) shell.access.set(accessMode()); });

/* AI work mode: who does the work. Subagents = a lead plans the job and runs managers side by side;
   Agent = one agent does the whole job itself, with the DeepSeek-Harness-style prompt and no team tools.
   The mode travels with each message, so a job that is already running keeps the mode it started with. */
const WorkMode = (() => {
  const KEY = 'zenith-work-mode';
  const root = document.getElementById('wm');
  const btn = document.getElementById('btnWorkMode');
  const menu = document.getElementById('wmMenu');
  const name = document.getElementById('wmName');
  const opts = [...menu.querySelectorAll('.wm-opt')];
  const LABEL = { subagents: 'Subagents', agent: 'Agent' };
  const read = () => { try { return localStorage.getItem(KEY) === 'agent' ? 'agent' : 'subagents'; } catch (e) { return 'subagents'; } };
  let mode = read(), open = false;
  function paint() {
    btn.dataset.mode = mode;
    name.textContent = LABEL[mode];
    btn.title = 'AI work mode';
    btn.setAttribute('aria-label', 'AI work mode, current: ' + LABEL[mode]);
    for (const o of opts) o.setAttribute('aria-checked', String(o.dataset.mode === mode));
  }
  function show(v) {
    open = Boolean(v);
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (open) {
      PB.dismiss();
      const cur = opts.find(o => o.dataset.mode === mode) || opts[0];
      cur.focus({ preventScroll: true });
    }
  }
  function pick(next) {
    if (next !== 'agent' && next !== 'subagents') return;
    show(false);
    btn.focus({ preventScroll: true });
    if (next === mode) return;
    mode = next;
    try { localStorage.setItem(KEY, mode); } catch (e) {}
    paint();
    wake();
    chatEvent('mgr', '<b>Work mode</b> · ' + LABEL[mode]);
  }
  btn.addEventListener('click', () => show(!open));
  for (const o of opts) o.addEventListener('click', () => pick(o.dataset.mode));
  menu.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const i = opts.indexOf(document.activeElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? opts.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
    opts[next].focus();
  });
  document.addEventListener('pointerdown', e => { if (open && !root.contains(e.target)) show(false); });
  document.addEventListener('keydown', e => { if (open && e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); show(false); btn.focus({ preventScroll: true }); } });
  paint();
  return { get: () => mode, show, isOpen: () => open, key: KEY };
})();

/* Brain mode: not a third way of working, a switch below the two. While it is on, every agent
   of the job (lead, managers, workers) can read and write the project's Brain vault. */
const BrainMode = (() => {
  const KEY = 'zenith-brain';
  const btn = document.getElementById('wmBrain');
  const nav = document.getElementById('btnBrain');
  const read = () => { try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; } };
  let on = read();
  function paint(user) {
    if (!btn) return;
    btn.setAttribute('aria-checked', String(on));
    btn.title = 'Brain mode: ' + (on ? 'on' : 'off');
    if (nav) nav.toggleAttribute('data-brain-on', on);
    document.dispatchEvent(new CustomEvent('zenith-brain-mode', { detail: { on, user: user === true } }));
  }
  function set(v, user) {
    on = Boolean(v);
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (e) {}
    paint(user);
  }
  if (btn) btn.addEventListener('click', (e) => { e.preventDefault(); set(!on, true); });
  paint();
  return { get: () => on, set };
})();

/* /loop: repeats a prompt on an interval while the app is open. */
const Loop = (() => {
  let job = null;   // { prompt, ms, timer, meta }
  const fmt = ms => (ms % 3600000 === 0 ? ms / 3600000 + 'h' : ms % 60000 === 0 ? ms / 60000 + 'm' : Math.round(ms / 1000) + 's');
  function fire() {
    if (!job) return;
    job.timer = 0;
    if (current) { job.due = true; return; }    // busy: run as soon as the current reply ends
    job.due = false;
    ask(job.prompt, { ...job.meta, model: PB.model() || job.meta.model, attachments: [] }, {});
  }
  return {
    start(ms, prompt, meta) {
      this.stop(true);
      job = { prompt, ms, meta, timer: 0, due: false };
      chatEvent('mgr', `<b>Loop</b> · every ${fmt(ms)}`);
      fire();
    },
    stop(quiet) {
      if (!job) return;
      clearTimeout(job.timer); job = null;
      if (!quiet) chatEvent('mgr', '<b>Loop</b> · stopped');
    },
    // after every reply: schedule the next run
    idle() {
      if (!job) return;
      if (job.due) { fire(); return; }
      if (!job.timer) job.timer = setTimeout(fire, job.ms);
    },
    status() { chatEvent('mgr', job ? `<b>Loop</b> · every ${fmt(job.ms)}` : '<b>Loop</b> · off'); },
  };
})();

function parseInterval(s) {
  const m = /^(\d+(?:\.\d+)?)\s*(s|sec|m|min|h|hr)?$/i.exec(s || '');
  if (!m) return 0;
  const u = (m[2] || 'm').toLowerCase()[0];
  return Math.round(parseFloat(m[1]) * (u === 's' ? 1000 : u === 'h' ? 3600000 : 60000));
}

async function compactChat(meta) {
  if (current || !history.length || !shell || !shell.chat || !meta.model) return;
  PB.setBusy(true);
  const tl = thoughtLine();
  tl.addStep('Compacting the conversation');
  let r = null;
  try { r = await shell.chat.compact({ model: modelOf(meta.model), messages: history.slice() }); } catch (e) {}
  tl.settle();
  PB.setBusy(false);
  if (!r || !r.summary) { chatEvent('mgr', '<b>Compact</b> · failed'); return; }
  history.length = 0;
  history.push({ role: 'user', content: 'This is an automatically generated checkpoint of the earlier conversation. Treat it as established background and continue from it without restating it or acknowledging it.\n\n<checkpoint>\n' + r.summary + '\n</checkpoint>' });
  const cut = document.createElement('div'); cut.className = 'log-cut'; logEl.appendChild(cut);
  scroll();
  chatEvent('mgr', '<b>Compact</b> · <span class="ok">done</span>');
}

// /copy: the whole conversation as Markdown on the clipboard, with the files each turn changed; keys pasted into a message are left out.
async function copyChat() {
  if (!history.length) { chatEvent('mgr', '<b>Copy</b> · nothing to copy'); return; }
  const text = ZTRANSCRIPT.toMarkdown(history, { changed: changedCards, mask: window.ZSECRETS ? ZSECRETS.mask : undefined });
  try { await navigator.clipboard.writeText(text); chatEvent('mgr', '<b>Copy</b> · <span class="ok">conversation copied</span>'); }
  catch (e) { chatEvent('mgr', '<b>Copy</b> · failed'); }
}

// /stats: what this chat has used so far, as a table in the log: requests, tokens read and written, and the share of the tokens read that the
// provider's own cache served (that share is what makes a long job cheap). Figures the provider reported are plain; estimates carry a ≈.
const kilo = n => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n));
// /schedule every 2h <what to do>: a prompt that Zenith runs by itself (automations.cjs), read-only unless it starts with --changes. The task keeps the model, the effort and
// the project folder this chat has now; Settings > Automations lists, switches, runs and removes them.
async function scheduleTask(arg, meta) {
  if (!arg) { PB.setDraft('/schedule every 2h '); return; }
  let r = null;
  // (with no model chosen yet the program says so, after it has read the schedule: a wrong command is answered first)
  try { r = await shell.automations.create({ text: arg, model: meta && meta.model ? modelOf(meta.model) : null, effort: (meta && meta.effort) || PB.effort() }); } catch (e) { r = null; }
  if (!r || r.error) { chatEvent('mgr', esc((r && r.error) || 'The task could not be made.')); return; }
  chatEvent('mgr', '<b>Scheduled</b> · ' + esc(r.task.name) + ' · ' + esc(r.task.when) + (r.task.changes ? ' · may change files' : ' · read-only'));
}

async function showStats(steps) {
  let u = null;
  try { u = shell && shell.chat && shell.chat.stats ? await shell.chat.stats() : null; } catch (e) { /* nothing to show */ }
  if (!u || !u.requests) { chatEvent('mgr', '<b>Stats</b> · nothing used yet'); return; }
  const box = document.createElement('div');
  box.className = steps ? 'stats steps' : 'stats';
  const cell = (cls, text) => { const s = document.createElement('span'); s.className = cls; s.textContent = text; box.appendChild(s); };
  const line = (name, t, total) => {
    const sure = t.requests > 0 && t.exact === t.requests;
    const mark = sure || !t.requests ? '' : '≈';
    cell('n' + (total ? ' t' : ''), name);
    cell('v' + (total ? ' t' : ''), String(t.requests));
    cell('v' + (total ? ' t' : ''), mark + kilo(t.in));
    cell('v' + (total ? ' t' : ''), t.cachedPct == null ? '–' : t.cachedPct + '%');
    cell('v' + (total ? ' t' : ''), mark + kilo(t.out));
  };
  // /stats steps: one line a request (the last forty): who, what it read, what the provider's cache served, what it wrote, and how long it took
  if (steps) {
    for (const h of ['', 'Read', 'Cached', 'Written', 'Time']) cell('h', h);
    for (const s of (u.steps || [])) {
      const mark = s.exact ? '' : '≈';
      cell('n', s.who);
      cell('v', mark + kilo(s.in));
      cell('v', s.cached == null || !s.in ? '–' : Math.round(100 * s.cached / s.in) + '%');
      cell('v', mark + kilo(s.out));
      cell('v', s.ms == null ? '–' : s.ms < 10000 ? (s.ms / 1000).toFixed(1) + ' s' : Math.round(s.ms / 1000) + ' s');
    }
    logEl.appendChild(box);
    scroll();
    return;
  }
  for (const h of ['', 'Requests', 'Read', 'Cached', 'Written']) cell('h', h);
  const lead = u.lead || { requests: 0 };
  if (lead.requests) line('Lead', lead, false);
  for (const a of (u.agents || []).filter(a => a.requests)) line(a.name || a.id, a, false);
  line('All', u, true);
  logEl.appendChild(box);
  scroll();
}

const modelOf = m => ({ group: m.group, provider: m.provider, id: m.id, name: m.name });

// Chat commands: /goal, /loop, /plan, /compact, /new, /stop. Anything else goes to the model as typed.
async function handleSend(text, meta) {
  if (!text) return;
  const cmd = /^\/(goal|loop|plan|compact|copy|stats|schedule|new|clear|stop|plugin|design-creator|skill-creator|design)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!cmd) return ask(text, meta, {});
  const name = cmd[1].toLowerCase(), arg = (cmd[2] || '').trim();
  if (name === 'stop') { Loop.stop(true); stopChat(); return; }
  if (name === 'new' || name === 'clear') { Loop.stop(true); newChat(); return; }
  if (name === 'compact') return compactChat(meta);
  if (name === 'copy') return copyChat();
  if (name === 'stats') return showStats(/^steps?$/i.test(arg));
  if (name === 'schedule') return scheduleTask(arg, meta);
  if (name === 'plan') { if (arg) ask(arg, meta, { mode: 'plan' }, text); else PB.setDraft('/plan '); return; }
  if (name === 'goal') {
    if (/^(stop|clear|pause)$/i.test(arg)) { stopChat(); return; }
    if (!arg) { PB.setDraft('/goal '); return; }
    const m = /^(\d{1,3})\s+([\s\S]+)$/.exec(arg);     // optional round cap: /goal 60 <objective>
    const objective = m ? m[2].trim() : arg;
    ask(objective, meta, { goal: { objective, max: m ? +m[1] : 0 } }, text);
    return;
  }
  if (name === 'loop') {
    if (/^(stop|off|clear)$/i.test(arg)) { Loop.stop(); return; }
    if (!arg) { Loop.status(); return; }
    const sp = arg.indexOf(' ');
    let ms = sp > 0 ? parseInterval(arg.slice(0, sp)) : 0;
    const prompt = ms ? arg.slice(sp + 1).trim() : arg;
    if (!ms) ms = 10 * 60000;
    ms = Math.min(24 * 3600000, Math.max(30000, ms));
    if (!prompt || !meta.model) { PB.setDraft(text); return; }
    Loop.start(ms, prompt, meta);
    return;
  }
  if (name === 'plugin') {
    const m = /^([^\s]+)\s*([\s\S]*)$/.exec(arg);
    if (!m) { PB.setDraft('/plugin '); return; }
    const id = m[1].trim(), request = m[2].trim();
    ask('Use the plugin tools to work on the installed plugin "' + id + '". ' + (request || 'Look at what it provides and report; change nothing yet.'), meta, {}, text);
  }
  if (name === 'design-creator') {
    ask(designCreatorPrompt(arg, WorkMode.get() === 'agent'), meta, {}, text);
    return;
  }
  if (name === 'skill-creator') {
    ask(skillCreatorPrompt(arg), meta, {}, text);
    return;
  }
  if (name === 'design') {
    if (!arg) { PB.setDraft('/design '); return; }
    const hit = resolveDesign(arg, await designList());
    if (!hit) { PB.setDraft('/design '); return; }
    ask(designPrompt(hit.design, hit.rest, WorkMode.get() === 'agent'), meta, {}, text);
    return;
  }
}

async function ask(text, meta, extra, shown) {
  if (current) return;
  if (!meta.model || !shell || !shell.chat) {
    PB.setDraft(shown || text);
    if (shell && shell.settings) shell.settings.open();
    return;
  }
  HM.show(false);
  lastModel = meta.model;
  const files = (meta.attachments || []).filter((f) => f && f.path).map((f) => ({ name: f.name, path: f.path, image: f.image === true }));
  logEl.appendChild(userMessage(meta.autoText ? '' : (shown || text), files));
  history.push(files.length ? { role: 'user', content: text, attachments: files } : { role: 'user', content: text });
  reheat(0.15);
  PB.setBusy(true);
  const work = extra.work || WorkMode.get();
  const c = { id: newId(), work, el: null, seg: null, text: '', raf: 0, finished: false, thought: thoughtLine(), todo: null, delivered: new Set() };
  current = c;
  mainRun = { model: meta.model.name || meta.model.id || '', effort: meta.effort || PB.effort() || '' };
  BM.refresh(); wake(1000);
  try {
    await shell.chat.send({ id: c.id, model: modelOf(meta.model), messages: history.slice(), session, access: accessMode(), retries: retryChoice('zenith-retries', '3'), retryWait: retryChoice('zenith-retry-wait', 'normal'), effort: meta.effort || PB.effort(), brain: BrainMode.get(), ...extra, work });
  } catch (e) {
    c.unsent = true;          // nothing reached the agent: the message is taken back out of the conversation
    onChatEvent({ id: c.id, type: 'error', text: 'Could not send the message.' });
  }
}
// A note: what the user writes while the agent works. It sits in the chat like any message of the user (dim, with a dot, until the
// agent has it; a tick when it has) and in the history in its place; the agent reads it at its next step, the turn goes on.
function sendNote(text) {
  const c = current;
  if (!c || c.finished || !text || !shell || !shell.chat || !shell.chat.note) return;
  const n = { id: newId(), text, el: userMessage(text), turn: { role: 'user', content: text }, read: false };
  n.el.dataset.note = 'sent';
  // what the agent says next starts below the note
  chatFlush(c); c.seg = null;
  if (c.thought) c.thought.settle();
  logEl.appendChild(n.el);
  c.thought = thoughtLine();
  history.push(n.turn);
  (c.notes = c.notes || new Map()).set(n.id, n);
  scroll(); saveChat();
  shell.chat.note({ id: c.id, note: n.id, text }).catch(() => false).then((ok) => {
    if (ok) return;
    // There was no turn left to give it to (it ended just now): it goes out as a message of its own
    c.notes.delete(n.id);
    n.el.remove();
    const i = history.indexOf(n.turn); if (i >= 0) history.splice(i, 1);
    let tries = 0;
    const go = () => { if (current && tries++ < 40) return setTimeout(go, 120); handleSend(text, { attachments: [], model: PB.model(), effort: PB.effort(), autoText: false }); };
    go();
  });
}
// At the end of a turn, the notes the agent never read: after a Stop or an error they stay as written, marked; after a normal end they are
// the next message (the agent had finished before it came to them).
function settleNotes(c) {
  const left = c.notes ? [...c.notes.values()].filter((n) => !n.read) : [];
  if (!left.length) return;
  if (c.err || c.stopped) { for (const n of left) n.el.dataset.note = 'unread'; return; }
  for (const n of left) { n.el.remove(); const i = history.indexOf(n.turn); if (i >= 0) history.splice(i, 1); }
  const text = left.map((n) => n.text).join('\n\n');
  setTimeout(() => handleSend(text, { attachments: [], model: PB.model(), effort: PB.effort(), autoText: false }), 0);
}
function stopChat() {
  const c = current;
  if (!c) return;
  if (shell && shell.chat) shell.chat.cancel(c.id);
  c.stopped = true;
  c.finished = true;            // finish locally right away; late events for this id are ignored
  if (!c.raf) chatFinish(c);
}
function endCurrent() {
  if (current) { const c = current; stopChat(); c.finished = true; chatFinish(c); }
  Approvals.clear();
  if (shell && shell.swarm) shell.swarm.reset().catch(() => {});   // subagents belong to the chat they were started in
}

/* ---------- real subagents → graph nodes, tree rows and notifications ---------- */
const ENDED = { done: '<span class="ok">done</span>', failed: 'failed', stopped: 'stopped', blocked: 'blocked' };
// What a finished agent cost, and whether anything was actually checked: the swarm's own record.
function spend(a) {
  const tok = a.tokens ? ' · ≈' + Math.round(a.tokens / 1000) + 'k tok' : '';
  const unchecked = a.checks === 0 && (a.files || []).length ? ' · no check' : '';
  return tok + unchecked;
}
function applySwarm(list) {
  swarmList = Array.isArray(list) ? list : [];
  const byId = new Map(swarmList.map(a => [a.id, a]));
  const live = (arr, id) => arr.find(n => n.agentId === id && !n.out);
  const managerNode = a => {
    let m = live(S.managers, a.id);
    if (!m && a.status === 'working') {
      m = mkNode({ role: 'manager', agentId: a.id, name: a.name, model: a.model, task: a.task, state: 'active', sites: [], r: 5 }, S.main, 90);
      S.managers.push(m); reheat(0.5); BM.openFor(m.name);
      chatEvent('mgr', `<b>${esc(a.name)}</b>${a.preset ? " · " + esc(a.preset) : ""} · started${a.model ? " · " + esc(a.model) + (a.effort ? " · " + esc(a.effort) : "") : ""}`);
    }
    return m;
  };
  for (const a of swarmList.filter(x => x.role === 'manager')) {
    const m = managerNode(a);
    if (!m) continue;
    m.agent = a;
    if (a.status === 'working' && m.state === 'done') m.state = 'active';
    if (a.status !== 'working' && m.state === 'active') { m.state = 'done'; m.doneAt = simT; chatEvent('mgr', `<b>${esc(a.name)}</b> · ${ENDED[a.status] || a.status}${spend(a)}`); }
  }
  for (const a of swarmList.filter(x => x.role === 'worker')) {
    let w = live(S.workers, a.id);
    if (!w && a.status === 'working') {
      const pa = byId.get(a.parent);
      const m = pa && (live(S.managers, pa.id) || managerNode({ ...pa, status: 'working' }));
      if (!m) continue;
      if (m.state === 'done') m.state = 'active';
      w = mkNode({ role: 'worker', agentId: a.id, name: a.name, model: a.model, manager: m, site: null, r: 2.4 }, m, 20);
      S.workers.push(w); reheat(0.3);
      chatEvent('wk', `<b>${esc(a.name)}</b> · started${a.model ? " · " + esc(a.model) + (a.effort ? " · " + esc(a.effort) : "") : ""}`);
    }
    if (!w) continue;
    w.agent = a;
    if (a.status === 'working') w.doneAt = 0;
    else if (!w.doneAt) { w.doneAt = simT; chatEvent('wk', `<b>${esc(a.name)}</b> · ${ENDED[a.status] || a.status}${spend(a)}`); }
  }
  // cleared swarm (new chat): everything still shown retracts
  for (const m of S.managers) if (m.agentId && !byId.has(m.agentId) && m.state === 'active') { m.state = 'done'; m.doneAt = simT; }
  for (const w of S.workers) if (w.agentId && !byId.has(w.agentId) && !w.doneAt) w.doneAt = simT;
  BM.refresh();
}
if (shell && shell.swarm) {
  shell.swarm.onChange(applySwarm);
  shell.swarm.list().then(applySwarm).catch(() => {});
}
function newChat() {
  endCurrent();
  history.length = 0;
  delivered = []; changedCards = [];
  session = chatId = newId();
  logEl.textContent = '';
  HM.show(false);
  Drafts.enter(chatId);
  PB.focus();
}

/* ---------- drafts: unsent text is kept per chat, across chat switches and restarts ---------- */
const Drafts = (() => {
  const KEY = 'zenith-drafts', OPEN = 'zenith-chat-open', MAX = 50;
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const write = all => { try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) {} };
  function set(id, text) {
    const all = read();
    if (text && text.trim()) all[id] = { text, t: Date.now() };
    else if (all[id]) delete all[id];
    else return;
    const ids = Object.keys(all).sort((a, b) => all[b].t - all[a].t);
    for (const old of ids.slice(MAX)) delete all[old];
    write(all);
  }
  const get = id => (read()[id] || {}).text || '';
  // A chat became the open one: remember it and show its draft.
  function enter(id) {
    try { localStorage.setItem(OPEN, id); } catch (e) {}
    PB.loadDraft(get(id));
  }
  // On start: come back to the chat that still had unsent text.
  async function restore() {
    let id = null;
    try { id = localStorage.getItem(OPEN); } catch (e) {}
    if (!id || !/^[\w-]{1,64}$/.test(id) || !get(id)) { enter(chatId); return; }
    let doc = null;
    try { doc = shell && shell.history ? await shell.history.get(id) : null; } catch (e) {}
    if (doc) openChat(doc);
    else { chatId = session = id; enter(id); }
  }
  return { set, enter, restore };
})();
document.getElementById('btnNewChat').addEventListener('click', newChat);

/* ---------- history: every finished turn is saved; the History tree reopens a chat ---------- */
let chatId = session;
let lastModel = null;
function saveChat() {
  if (!shell || !shell.history || !history.some(m => m.role === 'assistant')) return;
  const m = lastModel ? { group: lastModel.group, provider: lastModel.provider, id: lastModel.id, name: lastModel.name } : null;
  shell.history.save({ id: chatId, session, model: m, messages: history.slice(), presented: delivered.slice(), changed: changedCards.slice() }).catch(() => {});
}
function openChat(doc) {
  endCurrent();
  history.length = 0;
  delivered = []; changedCards = [];
  for (const m of doc.messages || []) history.push(Array.isArray(m.attachments) && m.attachments.length ? { role: m.role, content: m.content, attachments: m.attachments } : { role: m.role, content: m.content });
  chatId = doc.id;
  session = doc.session || doc.id;
  lastModel = doc.model || null;
  // Assemble history without laying out the growing transcript for each message.
  const replay = document.createDocumentFragment();
  const nodes = [];
  for (const m of history) {
    if (m.role === 'user') { replay.appendChild(userMessage(m.content, m.attachments || [])); nodes.push(null); continue; }
    const el = document.createElement('div'); el.className = 'msg zen';
    renderMDMarkup(el, m.content);
    replay.appendChild(el);
    nodes.push(el);
  }
  // Files handed over come back where they were: under the answer that delivered them.
  for (const f of Array.isArray(doc.presented) ? doc.presented : []) {
    if (!f || typeof f.path !== 'string') continue;
    delivered.push(f);
    const after = Number(f.after);
    const anchor = nodes[after];
    const box = presentCards([f]);
    if (anchor && anchor.parentNode === replay) anchor.after(box); else replay.appendChild(box);
  }
  // So do the cards of what a turn changed, after the files it handed over.
  for (const card of Array.isArray(doc.changed) ? doc.changed : []) {
    if (!card || !Array.isArray(card.files) || !card.files.length) continue;
    changedCards.push(card);
    const el = changesCard(card.files.filter((f) => f && typeof f.path === 'string' && CHG_LETTER[f.status]), Number(card.more) || 0);
    let anchor = nodes[Number(card.after)];
    if (anchor) { while (anchor.nextElementSibling && anchor.nextElementSibling.classList.contains('dlv')) anchor = anchor.nextElementSibling; }
    if (anchor && anchor.parentNode === replay) anchor.after(el); else replay.appendChild(el);
  }
  logEl.replaceChildren(replay);
  if (window.ZMD) ZMD.paint(logEl); // tables and diagrams measure the mounted column
  logEl.style.scrollBehavior = 'auto';
  scroll();
  logEl.style.scrollBehavior = '';
  Drafts.enter(chatId);
}

const HM = (() => {
  const stage = document.getElementById('chatStage');
  const box = document.getElementById('hist');
  const nav = document.getElementById('hm');
  const btn = document.getElementById('btnHistory');
  const ROW = 28, TRUNK = 10, RADIUS = 7, END = 22, FLOW = 34;
  const r = Math.min(RADIUS, ROW / 2 - 2), mid = ROW / 2;
  const BRANCH = '<svg class="hm-br" width="' + (END + 2) + '" height="' + ROW + '" aria-hidden="true">' +
    '<path class="t" d="M ' + TRUNK + ' 0 V ' + (mid - r) + '"/>' +
    '<path class="c" d="M ' + TRUNK + ' ' + (mid - r) + ' A ' + r + ' ' + r + ' 0 0 0 ' + (TRUNK + r) + ' ' + mid + ' H ' + END + '"/>' +
    '<path class="d" d="M ' + TRUNK + ' ' + (mid - r) + ' V ' + ROW + '"/></svg>';
  // "Last month" and everything older start folded.
  const GROUPS = [
    { key: 'today', name: 'Today', open: true },
    { key: 'yesterday', name: 'Yesterday', open: true },
    { key: 'week', name: 'Last week', open: true },
    { key: 'month', name: 'Last month', open: false },
    { key: 'year', name: 'Last year', open: false },
    { key: 'older', name: 'Older', open: false },
  ];
  const opened = new Map(GROUPS.map(g => [g.key, g.open]));
  // Search: a chat shows when every word of the query is in its title (at once) or anywhere in its messages (a moment later, from the main
  // process, which keeps the text of every chat). While a query stands every day group is open, so nothing found hides in a folded one.
  const find = document.getElementById('hmFind');
  let matches = null, searchT = 0, searchSeq = 0;
  const queryWords = q => q.toLowerCase().split(/\s+/).filter(Boolean);
  function applyQuery() {
    clearTimeout(searchT);
    const q = find.value.trim();
    const seq = ++searchSeq;
    if (q.replace(/\s+/g, '').length < 2) { matches = null; if (isOpen) render(false); return; }
    const w = queryWords(q);
    const byTitle = new Set(items.filter(c => w.every(x => String(c.title || '').toLowerCase().includes(x))).map(c => c.id));
    matches = byTitle;
    if (isOpen) render(false);
    searchT = setTimeout(async () => {
      let ids = [];
      try { ids = (shell && shell.history && await shell.history.search(q)) || []; } catch (e) { /* the titles stay */ }
      if (seq !== searchSeq) return;
      matches = new Set([...byTitle, ...ids]);
      if (isOpen) render(false);
    }, 160);
  }
  find.addEventListener('input', applyQuery);
  // Escape empties the field first; the panel closes with the next one.
  find.addEventListener('keydown', e => { if (e.key === 'Escape' && find.value) { find.value = ''; applyQuery(); e.preventDefault(); e.stopPropagation(); } });
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = n => String(n).padStart(2, '0');
  const dayStart = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  let items = [], isOpen = false;

  function bucket(t, today) {
    const days = Math.round((today - dayStart(t)) / 864e5);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days <= 7) return 'week';
    if (days <= 31) return 'month';
    if (days <= 365) return 'year';
    return 'older';
  }
  function stamp(t, key) {
    const d = new Date(t);
    if (key === 'today' || key === 'yesterday') return pad(d.getHours()) + ':' + pad(d.getMinutes());
    if (key === 'older') return MON[d.getMonth()] + ' ' + d.getFullYear();
    return d.getDate() + ' ' + MON[d.getMonth()];
  }

  function render(animate) {
    const top = box.scrollTop;
    const today = dayStart(Date.now());
    const by = new Map();
    const shown = matches ? items.filter(c => matches.has(c.id)) : items;
    for (const c of shown) {
      const t = c.updatedAt || c.createdAt || 0;
      const k = bucket(t, today);
      if (!by.has(k)) by.set(k, []);
      by.get(k).push({ ...c, t });
    }
    nav.textContent = '';
    nav.toggleAttribute('data-empty', !shown.length);
    let delay = 0;
    for (const g of GROUPS) {
      const list = by.get(g.key);
      if (!list) continue;
      const open = matches ? true : opened.get(g.key);
      const sec = document.createElement('div');
      sec.className = 'hm-section';
      if (open) sec.dataset.open = '';
      if (animate) { sec.dataset.enter = ''; sec.style.animationDelay = delay + 'ms'; }
      sec.innerHTML = '<button type="button" class="hm-head" aria-expanded="' + open + '"><span class="hl"></span><span class="tag">' + list.length + '</span></button>' +
        '<div class="hm-body"><div class="hm-fold"><div class="hm-tree"></div></div></div>';
      sec.querySelector('.hl').textContent = g.name;
      const head = sec.querySelector('.hm-head'), tree = sec.querySelector('.hm-tree');
      head.addEventListener('click', () => {
        const v = !opened.get(g.key);
        opened.set(g.key, v);
        sec.toggleAttribute('data-open', v);
        head.setAttribute('aria-expanded', String(v));
      });
      delay += 60;
      list.forEach((c, i) => {
        const row = document.createElement('div');
        row.className = 'hm-row' + (i === list.length - 1 ? ' last' : '');
        if (animate && open) { row.dataset.enter = ''; row.style.animationDelay = delay + 'ms'; delay += FLOW; }
        row.innerHTML = '<div class="hm-row-in"><button type="button" class="hm-item">' + BRANCH +
          '<span class="lbl"></span><span class="when">' + stamp(c.t, g.key) + '</span></button></div>';
        const item = row.querySelector('.hm-item');
        item.querySelector('.lbl').textContent = c.title || '';
        if (c.id === chatId) item.dataset.active = '';
        item.addEventListener('click', () => load(c.id));
        tree.appendChild(row);
      });
      nav.appendChild(sec);
    }
    box.scrollTop = animate ? 0 : top;
  }

  async function load(id) {
    if (id !== chatId || !history.length) {
      let doc = null;
      try { doc = await shell.history.get(id); } catch (e) {}
      if (!doc) return;
      openChat(doc);
    }
    show(false);
    PB.focus();
  }

  function show(v) {
    if (v === isOpen) return;
    isOpen = v;
    stage.toggleAttribute('data-history', v);
    btn.setAttribute('aria-pressed', String(v));
    box.setAttribute('aria-hidden', String(!v));
    logEl.setAttribute('aria-hidden', String(v));
    if (v) { render(true); requestAnimationFrame(() => find.focus({ preventScroll: true })); }
    else if (find.value) { find.value = ''; applyQuery(); }              // the next time it opens is a fresh look
  }

  btn.setAttribute('aria-pressed', 'false');
  btn.addEventListener('click', () => show(!isOpen));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen && !e.defaultPrevented) show(false); });
  if (shell && shell.history) {
    shell.history.list().then(l => { items = l || []; }).catch(() => {});
    shell.history.onChange(l => { items = l || []; if (isOpen) render(false); });
  }
  return { show };
})();

PB.on({
  onSend: handleSend,
  onNote: sendNote,
  onStop: stopChat,
  onDraft: text => Drafts.set(chatId, text),
  onModel: (m, o) => {
    S.main.model = m.name;
    S.main.name = m.name;
    if (!(o && o.silent)) chatEvent('main', `<b>zen</b> · ${esc(m.name)}`);
  },
});
if (shell && shell.catalog) {
  let catT = 0;
  const loadCatalog = () => shell.catalog.get({ enabledOnly: true }).then(PB.setCatalog).catch(() => {});
  const reloadCatalog = () => { clearTimeout(catT); catT = setTimeout(loadCatalog, 200); };
  loadCatalog();
  if (shell.providers) shell.providers.onChange(reloadCatalog);
  if (shell.clis) shell.clis.onChange(reloadCatalog);
  if (shell.subagents) shell.subagents.onChange(reloadCatalog);
}

/* ---------- seed ---------- */
function seed() {
  for (const n of allNodes()) n.a = 1;
  SIM.alpha = 1;
  for (let i = 0; i < 300; i++) tick();
  SIM.alpha = 0.15;
}
BM.build();
seed();
renderCounts();
let stageSig = '';
(function uiTick() {
  renderCounts(); BM.refresh();
  const sig = allNodes().map(n => n.name + '|' + runOf(n).model).join(';');
  if (sig !== stageSig) { stageSig = sig; wake(); }
  setTimeout(uiTick, S.managers.length || S.workers.length || current || BM.live() ? 400 : 1200);
})();
requestAnimationFrame(t => { last = t; frame(t); });
PB.focus();
Drafts.restore();
})();
