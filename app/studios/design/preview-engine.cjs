'use strict';
/**
 * Electron-native headless Preview & Verification engine.
 * Ports open-codesign's preview-runtime.ts, preview-interactions.ts, and done-verify.ts
 * directly onto Electron's built-in Chromium BrowserWindow — zero system Chrome or Puppeteer needed.
 */
const { BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const runtime = require('./runtime.cjs');
const layout = require('./layout-analysis.cjs');
const workspace = require('./workspace.cjs');

const DEFAULT_VIEWPORT = { width: 1280, height: 800 };
const MAX_PREVIEW_STEPS = 16;
const MAX_CONSOLE = 50;
const MAX_ASSETS = 20;
let seq = 0;

function isConsoleNoise(msg) {
  const s = String(msg || '');
  return (
    s.startsWith('You are using the in-browser Babel transformer.') ||
    (s.includes('Electron Security Warning') && s.includes('Content-Security-Policy'))
  );
}

function validateSteps(steps) {
  if (!Array.isArray(steps)) return null;
  if (steps.length > MAX_PREVIEW_STEPS) {
    return `Too many preview steps (${steps.length}). Hard limit is ${MAX_PREVIEW_STEPS} steps per call (actions + assertions combined). Split into independent short journeys and retry.`;
  }
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    if (!st || typeof st !== 'object') return `Step ${i + 1} must be an object.`;
    if (!['click', 'fill', 'select', 'press', 'assert'].includes(st.action)) {
      return `Step ${i + 1}: unsupported action "${st.action}". Use click, fill, select, press, or assert.`;
    }
    if (typeof st.selector !== 'string' || !st.selector.trim() || st.selector.length > 256) {
      return `Step ${i + 1}: selector must be a non-empty string (<= 256 chars).`;
    }
    if (st.action === 'assert' && st.visible === undefined && st.text === undefined && st.value === undefined) {
      return `Step ${i + 1}: assert requires visible, text, or value.`;
    }
    if ((st.action === 'fill' || st.action === 'select') && (typeof st.value !== 'string' || st.value.length > 2000)) {
      return `Step ${i + 1}: ${st.action} requires string value (<= 2000 chars).`;
    }
    if (st.action === 'press' && !['Enter', 'Escape', 'Tab'].includes(st.key)) {
      return `Step ${i + 1}: press supports only Enter, Escape, or Tab.`;
    }
  }
  return null;
}

function buildStepRunnerScript(step) {
  return `(() => {
    const step = ${JSON.stringify(step)};
    const matches = document.querySelectorAll(step.selector);
    if (matches.length > 1) return { ok: false, reason: 'Ambiguous selector: matched ' + matches.length + ' elements' };
    const el = matches[0];
    if (!el) {
      if (step.action === 'assert' && step.visible === false && step.text === undefined && step.value === undefined) return { ok: true };
      return { ok: false, reason: 'Missing selector: no element matched', retry: true };
    }
    let visible = el.getClientRects().length > 0;
    for (let a = el; a; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) visible = false;
    }
    if (step.action === 'assert') {
      if (step.visible !== undefined && visible !== step.visible) return { ok: false, reason: 'Expected visible=' + step.visible + ', got ' + visible, retry: true };
      if (step.text !== undefined && (!visible || !(el.innerText || '').includes(step.text))) {
        return { ok: false, reason: 'Expected visible text containing ' + JSON.stringify(step.text) + '; got ' + JSON.stringify((el.innerText || '').slice(0, 400)), retry: true };
      }
      if (step.value !== undefined && el.value !== step.value) {
        return { ok: false, reason: 'Expected value ' + JSON.stringify(step.value) + '; got ' + JSON.stringify(el.value), retry: true };
      }
      return { ok: true };
    }
    if (!visible) return { ok: false, reason: 'Element is not visible', retry: true };
    if (el.matches(':disabled') || el.closest('[inert],[aria-disabled="true"]')) return { ok: false, reason: 'Element is disabled or inert' };
    el.scrollIntoView({ block: 'center', inline: 'center' });
    if (step.action === 'click') {
      el.focus && el.focus();
      el.click();
      return { ok: true };
    }
    if (step.action === 'fill') {
      const tag = el.tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA') return { ok: false, reason: 'fill requires an input or textarea' };
      el.focus();
      const proto = tag === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, step.value);
      else el.value = step.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true };
    }
    if (step.action === 'select') {
      if (el.tagName !== 'SELECT' || el.multiple) return { ok: false, reason: 'select requires a single-selection <select>' };
      const opts = Array.from(el.options || []).filter((o) => o.value === step.value);
      if (opts.length !== 1) return { ok: false, reason: 'Option value ' + JSON.stringify(step.value) + ' matched ' + opts.length + ' options' };
      if (opts[0].disabled || opts[0].closest('optgroup[disabled]')) return { ok: false, reason: 'Option is disabled' };
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      if (setter) setter.call(el, step.value);
      else el.value = step.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true };
    }
    if (step.action === 'press') {
      el.focus();
      const evInit = { key: step.key, code: step.key, bubbles: true, cancelable: true };
      el.dispatchEvent(new KeyboardEvent('keydown', evInit));
      el.dispatchEvent(new KeyboardEvent('keypress', evInit));
      el.dispatchEvent(new KeyboardEvent('keyup', evInit));
      if (step.key === 'Enter' && el.form) {
        el.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      }
      return { ok: true };
    }
    return { ok: false, reason: 'Unhandled step action' };
  })()`;
}

const COLLECT_EVIDENCE_SCRIPT = `(() => {
  const rect = document.documentElement.getBoundingClientRect();
  const nodes = document.querySelectorAll('*').length;
  function outline(el, depth) {
    const indent = '  '.repeat(depth);
    const tag = el.tagName.toLowerCase();
    const id = el.id ? '#' + el.id : '';
    const cls = el.classList && el.classList.length ? '.' + Array.from(el.classList).slice(0, 2).join('.') : '';
    const self = indent + tag + id + cls;
    if (depth >= 4) return self;
    const kids = Array.from(el.children || []).slice(0, 18).map((c) => outline(c, depth + 1)).join('\\n');
    return kids ? self + '\\n' + kids : self;
  }
  const controls = Array.from(document.querySelectorAll('button,input,textarea,select,a,[role="button"]'))
    .filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden')
    .slice(0, 50)
    .map((el) => {
      const attrs = ['id', 'name', 'type', 'aria-label', 'placeholder', 'data-testid']
        .map((k) => { const v = el.getAttribute(k); return v ? k + '=' + JSON.stringify(v.slice(0, 80)) : ''; })
        .filter(Boolean).join(' ');
      const val = el.value !== undefined && el.value !== '' ? ' value=' + JSON.stringify(String(el.value).slice(0, 100)) : '';
      return '<' + el.tagName.toLowerCase() + (attrs ? ' ' + attrs : '') + '>' + (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 120) + val;
    });
  return {
    metrics: { nodes, width: Math.round(rect.width), height: Math.round(rect.height) },
    domOutline: outline(document.documentElement, 0).slice(0, 6000),
    visibleText: ('Visible text:\\n' + (document.body ? (document.body.innerText || '').slice(0, 5000) : '') + '\\nControls:\\n' + controls.join('\\n')).slice(0, 10000),
  };
})()`;

async function withHiddenRenderWindow({ html, viewport, workspaceRoot, settleMs = 700, onReady }) {
  const vp = {
    width: Math.max(240, Math.min(2560, Number(viewport && viewport.width) || DEFAULT_VIEWPORT.width)),
    height: Math.max(240, Math.min(1600, Number(viewport && viewport.height) || DEFAULT_VIEWPORT.height)),
  };
  const part = `ocd-preview-${process.pid}-${++seq}`;
  const ses = session.fromPartition(part, { cache: false });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-ocd-preview-'));
  const htmlFile = path.join(tmpDir, 'preview.html');
  fs.writeFileSync(htmlFile, html, 'utf8');

  const consoleErrors = [];
  const assetErrors = [];

  // Scope file:// requests strictly to preview.html or workspaceRoot
  const absWs = workspaceRoot ? path.resolve(workspaceRoot) : null;
  const fold = process.platform === 'win32';
  ses.webRequest.onBeforeRequest((details, cb) => {
    const u = details.url || '';
    if (u.startsWith('file://')) {
      try {
        const fp = decodeURIComponent(new URL(u).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
        const normFp = fold ? path.resolve(fp).toLowerCase() : path.resolve(fp);
        const normHtml = fold ? path.resolve(htmlFile).toLowerCase() : path.resolve(htmlFile);
        const normWs = absWs ? (fold ? absWs.toLowerCase() : absWs) : null;
        const ok = normFp === normHtml || (normWs && (normFp === normWs || normFp.startsWith(normWs + path.sep)));
        if (!ok) {
          if (assetErrors.length < MAX_ASSETS) assetErrors.push({ url: u, status: 403, type: details.resourceType });
          return cb({ cancel: true });
        }
      } catch {
        return cb({ cancel: true });
      }
    }
    cb({});
  });
  ses.webRequest.onErrorOccurred((details) => {
    const u = details.url || '';
    if (u.includes('fonts.googleapis.com') || u.includes('fonts.gstatic.com')) return;
    if (assetErrors.length < MAX_ASSETS) {
      assetErrors.push({ url: u, status: 0, type: details.resourceType, error: details.error });
    }
  });

  const win = new BrowserWindow({
    show: false,
    width: vp.width,
    height: vp.height,
    useContentSize: true,
    frame: false,
    focusable: false,
    skipTaskbar: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      offscreen: false,
      session: ses,
    },
  });
  win.webContents.setAudioMuted(true);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  win.webContents.on('console-message', (ev, levelArg, messageArg) => {
    if (consoleErrors.length >= MAX_CONSOLE) return;
    // Electron gives the level as a word on the event ("error"); the numbers in the extra arguments (3 = error) are
    // deprecated.
    const level = ev && ev.level !== undefined ? ev.level : levelArg, message = ev && typeof ev.message === 'string' ? ev.message : messageArg;
    if (isConsoleNoise(message)) return;
    if (level === 'error' || level === 3) consoleErrors.push({ level: 'error', message: String(message || '').slice(0, 600) });
  });

  const startTs = Date.now();
  try {
    await win.loadFile(htmlFile);
    await win.webContents.executeJavaScript('document.fonts ? document.fonts.ready.catch(() => {}) : null').catch(() => {});
    await new Promise((r) => setTimeout(r, settleMs));
    return await onReady({ win, consoleErrors, assetErrors, startTs, vp });
  } finally {
    try { if (!win.isDestroyed()) win.destroy(); } catch {}
    try { ses.webRequest.onBeforeRequest(null); ses.webRequest.onErrorOccurred(null); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

async function runPreview({ workspaceRoot, relPath, viewport, steps, captureScreenshot = true }) {
  const stepErr = validateSteps(steps);
  if (stepErr) {
    return { ok: false, reason: stepErr, consoleErrors: [], assetErrors: [], metrics: { nodes: 0, width: 0, height: 0, loadMs: 0 } };
  }
  const loc = workspace.safeInside(workspaceRoot, relPath);
  if (!loc || !fs.existsSync(loc.abs)) {
    return { ok: false, reason: `File not found: ${relPath}`, consoleErrors: [], assetErrors: [], metrics: { nodes: 0, width: 0, height: 0, loadMs: 0 } };
  }
  let source = fs.readFileSync(loc.abs, 'utf8');
  let sourcePath = loc.rel;
  let sourceAbs = loc.abs;
  if (/\.html?$/i.test(sourcePath)) {
    const ref = runtime.findArtifactSourceReference(source);
    if (ref) {
      const refLoc = workspace.safeInside(workspaceRoot, path.posix.join(path.posix.dirname(sourcePath), ref));
      if (refLoc && fs.existsSync(refLoc.abs)) {
        source = fs.readFileSync(refLoc.abs, 'utf8');
        sourcePath = refLoc.rel;
        sourceAbs = refLoc.abs;
      }
    }
  }
  const baseHref = pathToFileURL(path.dirname(sourceAbs) + path.sep).href;
  let html;
  try {
    html = runtime.buildPreviewDocument(source, { path: sourcePath, baseHref, interactive: false });
  } catch (err) {
    return { ok: false, reason: err.message, consoleErrors: [], assetErrors: [], metrics: { nodes: 0, width: 0, height: 0, loadMs: 0 } };
  }

  return withHiddenRenderWindow({
    html,
    viewport,
    workspaceRoot,
    settleMs: 750,
    async onReady({ win, consoleErrors, assetErrors, startTs, vp }) {
      const stepResults = [];
      let reason = '';
      if (Array.isArray(steps) && steps.length) {
        const totalDeadline = Date.now() + 20000;
        for (let i = 0; i < steps.length; i++) {
          const st = steps[i];
          const deadline = Math.min(Date.now() + 2000, totalDeadline);
          let attempt = { ok: false, reason: 'Step timed out' };
          while (Date.now() < deadline) {
            try {
              attempt = await win.webContents.executeJavaScript(buildStepRunnerScript(st), true);
            } catch (err) {
              attempt = { ok: false, reason: err && err.message ? err.message : String(err) };
              break;
            }
            if (attempt.ok || !attempt.retry) break;
            await new Promise((r) => setTimeout(r, 80));
          }
          stepResults.push({ index: i, action: st.action, selector: st.selector, ok: Boolean(attempt.ok), ...(attempt.ok ? {} : { reason: attempt.reason }) });
          if (!attempt.ok) {
            reason = `Step ${i + 1} (${st.action} ${st.selector}): ${attempt.reason}`;
            break;
          }
          await new Promise((r) => setTimeout(r, 90));
        }
      }

      const ev = await win.webContents.executeJavaScript(COLLECT_EVIDENCE_SCRIPT, true).catch(() => ({
        metrics: { nodes: 0, width: vp.width, height: vp.height },
        domOutline: '',
        visibleText: '',
      }));

      // Layout probe at requested viewport
      let layoutIssues = [];
      try {
        const samples = await win.webContents.executeJavaScript(layout.buildLayoutProbeScript(), true);
        layoutIssues = layout.selectIssues(layout.analyzeLayoutSamples(samples), 20);
      } catch {}

      let pngBuffer = null;
      if (captureScreenshot) {
        try {
          const img = await win.webContents.capturePage();
          if (img && !img.isEmpty()) pngBuffer = img.toPNG();
        } catch {}
      }

      const ok = !reason && consoleErrors.length === 0 && assetErrors.length === 0;
      return {
        ok,
        ...(reason ? { reason } : {}),
        consoleErrors,
        assetErrors,
        metrics: { ...ev.metrics, loadMs: Date.now() - startTs },
        domOutline: ev.domOutline,
        visibleText: ev.visibleText,
        layoutIssues,
        ...(stepResults.length ? { steps: stepResults } : {}),
        pngBuffer,
      };
    },
  });
}

async function runDoneRuntimeVerify(workspaceRoot, relPath) {
  const res = await runPreview({ workspaceRoot, relPath, viewport: DEFAULT_VIEWPORT, captureScreenshot: false });
  const errors = [];
  const warnings = [];
  if (res.reason) errors.push({ source: 'runtime', message: res.reason });
  for (const c of res.consoleErrors || []) errors.push({ source: 'console.error', message: c.message });
  for (const a of res.assetErrors || []) errors.push({ source: 'asset', message: `Failed to load ${a.url} (${a.error || a.status})` });
  for (const l of res.layoutIssues || []) warnings.push({ source: 'layout', message: `[${l.check}] ${l.message}` });
  return { errors, warnings, metrics: res.metrics };
}

async function captureArtifactPng({ workspaceRoot, relPath, viewport }) {
  const res = await runPreview({ workspaceRoot, relPath, viewport: viewport || DEFAULT_VIEWPORT, captureScreenshot: true });
  if (!res.pngBuffer) return { ok: false, error: res.reason || 'Failed to capture PNG screenshot.' };
  return { ok: true, buffer: res.pngBuffer };
}

async function renderArtifactPdf({ workspaceRoot, relPath, pageSize, landscape }) {
  const loc = workspace.safeInside(workspaceRoot, relPath);
  if (!loc || !fs.existsSync(loc.abs)) return { ok: false, error: `Source file not found: ${relPath}` };
  const source = fs.readFileSync(loc.abs, 'utf8');
  const baseHref = pathToFileURL(path.dirname(loc.abs) + path.sep).href;
  const html = runtime.buildStandaloneDocument(source, { path: loc.rel, baseHref });
  return withHiddenRenderWindow({
    html,
    viewport: { width: 1440, height: 960 },
    workspaceRoot,
    settleMs: 500,
    async onReady({ win }) {
      const pdfBuf = await win.webContents.printToPDF({
        printBackground: true,
        preferCSSPageSize: !pageSize,
        ...(pageSize ? { pageSize } : {}),
        ...(landscape !== undefined ? { landscape: Boolean(landscape) } : {}),
      });
      return { ok: true, buffer: pdfBuf };
    },
  });
}

module.exports = {
  MAX_PREVIEW_STEPS,
  DEFAULT_VIEWPORT,
  runPreview,
  runDoneRuntimeVerify,
  captureArtifactPng,
  renderArtifactPdf,
};
