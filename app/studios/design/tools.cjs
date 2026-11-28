'use strict';
const { BrowserWindow } = require('electron'), { spawn } = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const rust = require('../../rust-bridge.cjs'), brandEngine = require('./brand-engine.cjs'), components = require('./components.cjs');
const previewListeners = new Set(), emitPreview = (ev) => { for (const fn of previewListeners) { try { fn(ev); } catch {} } };
const libDir = () => { try { return path.join(require('electron').app.getPath('userData'), 'design-components'); } catch { return path.join(process.cwd(), '.design-components'); } };
const safeInside = (root, relPath) => {
  if (!root || typeof relPath !== 'string') return null;
  const clean = relPath.trim().replace(/^[\\/]+/, ''); if (!clean) return null;
  const abs = path.resolve(root, clean);
  return abs.toLowerCase().startsWith(path.resolve(root).toLowerCase()) ? { abs, rel: clean.replace(/\\/g, '/') } : null;
};
let _defs = null;
const getDefs = () => (_defs ||= rust.callSync('harness.defs.design_studio', {}));
const DEFS = new Proxy([], {
  get(_t, p) { const a = getDefs(), v = Reflect.get(a, p); return typeof v === 'function' ? v.bind(a) : v; },
  has(_t, p) { return p in getDefs(); }, ownKeys: () => Reflect.ownKeys(getDefs()), getOwnPropertyDescriptor: (_t, p) => Object.getOwnPropertyDescriptor(getDefs(), p),
});
const NAMES = new Set(['design_brand_extract', 'design_validate', 'design_scaffold', 'design_export_pdf', 'design_component', 'design_preview', 'design_remotion', 'design_font']);
const studioProcs = new Map();
const winCmd = (c) => (process.platform === 'win32' && (c === 'npm' || c === 'npx') ? `${c}.cmd` : c);
function runProc(cmd, args, cwd, timeoutMs = 180000) {
  return new Promise((resolve) => {
    let out = '', err = '', done = false;
    const child = spawn(winCmd(cmd), args, { cwd, windowsHide: true, env: { ...process.env, CI: '1' } });
    const timer = setTimeout(() => { if (!done) { done = true; try { child.kill(); } catch {} resolve({ ok: false, code: -1, out, err: err || 'Command timed out.' }); } }, timeoutMs);
    child.stdout?.on('data', (d) => { out = (out + d).slice(-12000); });
    child.stderr?.on('data', (d) => { err = (err + d).slice(-12000); });
    child.on('error', (e) => { if (!done) { done = true; clearTimeout(timer); resolve({ ok: false, code: -1, out, err: e.message }); } });
    child.on('close', (code) => { if (!done) { done = true; clearTimeout(timer); resolve({ ok: code === 0, code, out: out.trim(), err: err.trim() }); } });
  });
}
async function callRemotion(a, root) {
  const act = String(a.action || 'status').toLowerCase();
  if (!root) return { error: 'Open a workspace folder first to use design_remotion.' };
  if (act === 'status') {
    const st = rust.callSync('studios.remotion.status', { root, projectDir: a.projectDir || '' });
    const [nv, ff] = await Promise.all([runProc('node', ['-v'], root, 5000), runProc('ffmpeg', ['-version'], root, 5000)]);
    return { ...st, toolchain: { node: nv.ok ? nv.out.split(/\r?\n/)[0] : null, ffmpeg: ff.ok ? ff.out.split(/\r?\n/)[0] : null } };
  }
  if (act === 'init') {
    const rep = rust.callSync('studios.remotion.init', { root, args: a });
    if (rep.ok) emitPreview({ type: 'open', path: `${rep.projectDir}/Motion.md`, mode: 'spec', root });
    return rep;
  }
  if (act === 'validate') return rust.callSync('studios.remotion.validate', { root, projectDir: a.projectDir || '' });
  if (act === 'compositions' && !a.live) {
    const st = rust.callSync('studios.remotion.status', { root, projectDir: a.projectDir || '' });
    return { ok: st.found, projectDir: st.projectDir, entryPoint: st.entryPoint, compositions: st.compositions };
  }
  const planned = rust.callSync('studios.remotion.plan_cli', { action: act, root, args: a });
  if (!planned.ok || !planned.plan) return { error: planned.error || 'Could not plan Remotion command.' };
  const { plan } = planned;
  if (act === 'studio') {
    const key = `${plan.cwd}:${plan.port}`;
    const url = `http://localhost:${plan.port}${plan.compositionId ? '/' + encodeURIComponent(plan.compositionId) : ''}`;
    if (studioProcs.has(key) && !studioProcs.get(key).killed) return { ok: true, running: true, url, projectDir: plan.projectDir };
    const child = spawn(winCmd(plan.command), plan.args, { cwd: plan.cwd, windowsHide: true, stdio: 'ignore' });
    studioProcs.set(key, child);
    child.on('exit', () => studioProcs.delete(key));
    return { ok: true, running: true, url, pid: child.pid, projectDir: plan.projectDir, note: 'Remotion Studio started in background.' };
  }
  let propsFile = null;
  const argv = [...plan.args];
  if (plan.propsJson) {
    propsFile = path.join(os.tmpdir(), `zenith-remotion-props-${Date.now().toString(36)}.json`);
    fs.writeFileSync(propsFile, plan.propsJson, 'utf8');
    argv.push(`--props=${propsFile}`);
  }
  if (plan.outAbs) fs.mkdirSync(act === 'frames' ? plan.outAbs : path.dirname(plan.outAbs), { recursive: true });
  try {
    const res = await runProc(plan.command, argv, plan.cwd, act === 'install' || act === 'render' ? 300000 : 120000);
    if (!res.ok) return { ok: false, error: res.err || res.out || `Remotion ${act} failed (exit ${res.code}).`, exitCode: res.code };
    const extra = {};
    if (act === 'frames' && plan.outAbs && fs.existsSync(plan.outAbs)) {
      extra.frameFiles = fs.readdirSync(plan.outAbs).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).sort().map((f) => `${plan.outRel}/${f}`);
    } else if (plan.outAbs && fs.existsSync(plan.outAbs)) {
      extra.bytes = fs.statSync(plan.outAbs).size;
      if (act === 'render' && /\.(mp4|webm|gif)$/i.test(plan.outRel || '')) emitPreview({ type: 'open', path: plan.outRel, mode: 'preview', root });
    }
    return { ok: true, action: act, projectDir: plan.projectDir, compositionId: plan.compositionId, outPath: plan.outRel, ...extra, output: res.out.slice(-2000) };
  } finally { if (propsFile) { try { fs.unlinkSync(propsFile); } catch {} } }
}
const scanWorkspacePreviews = (root) => rust.callSync('studios.preview.scan', root ? { root } : {});
const inspectHtmlFile = (html) => rust.callSync('studios.preview.inspect', { html: String(html || '') });
const isLooking = (name, args) => rust.callSync('harness.is_looking', { studio: 'design', name: String(name || ''), args: args || {} });
const describe = (name, args) => (NAMES.has(name) ? rust.callSync('harness.describe', { studio: 'design', name: String(name || ''), args: args || {} }) : null);
async function call(name, args, ctx) {
  const a = args && typeof args === 'object' ? args : {}, root = ctx && ctx.root ? ctx.root : null;
  if (name === 'design_remotion') return callRemotion(a, root);
  if (name === 'design_brand_extract') {
    const res = await brandEngine.generateBrandSystem(a, root);
    if (res.files && res.files.length) emitPreview({ type: 'open', path: res.files.find((f) => f.endsWith('/kit.html')) || res.files[0], mode: 'preview', root });
    return {
      ok: res.ok, name: res.seed.name, scheme: res.seed.scheme,
      colors: { bg: res.seed.colorBg, surface: res.seed.colorSurface, fg: res.seed.colorFg, accent: res.seed.colorPrimary, ladder: res.seed.ladder },
      fonts: { display: res.seed.fontDisplay, body: res.seed.fontBody, mono: res.seed.fontMono }, writtenFiles: res.files,
      ...(res.files.length ? { note: 'Generated variables.css, tokens.json, DESIGN.md, and kit.html; opened kit.html on Preview Board.' } : { designMd: res.designMd.slice(0, 4000) }),
    };
  }
  if (name === 'design_export_pdf') {
    const rawOut = typeof a.path === 'string' && a.path.trim() ? (a.path.trim().toLowerCase().endsWith('.pdf') ? a.path.trim() : a.path.trim() + '.pdf') : (a.htmlPath ? a.htmlPath.replace(/\.html?$/i, '') + '.pdf' : 'document.pdf');
    const outLoc = safeInside(root, rawOut);
    if (!outLoc) return { error: 'Provide a valid workspace-relative PDF output path (and open a workspace folder first).' };
    let srcFile = null, tmpHtml = null;
    if (a.htmlPath) { const sLoc = safeInside(root, a.htmlPath); if (!sLoc || !fs.existsSync(sLoc.abs)) return { error: 'Source HTML file not found: ' + a.htmlPath }; srcFile = sLoc.abs; }
    else if (typeof a.html === 'string' && a.html.trim()) { tmpHtml = path.join(os.tmpdir(), 'zenith-pdf-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6) + '.html'); fs.writeFileSync(tmpHtml, a.html, 'utf8'); srcFile = tmpHtml; }
    else return { error: 'Provide either `htmlPath` or `html` content to render into PDF.' };
    const pdfWin = new BrowserWindow({ show: false, width: 1440, height: 960, webPreferences: { sandbox: true, contextIsolation: true } });
    try {
      await pdfWin.loadFile(srcFile);
      await pdfWin.webContents.executeJavaScript('document.fonts ? document.fonts.ready.catch(() => {}) : null').catch(() => {});
      await new Promise((r) => setTimeout(r, 80));
      const pdfBuf = await pdfWin.webContents.printToPDF({ printBackground: true, preferCSSPageSize: !a.pageSize, ...(a.pageSize ? { pageSize: a.pageSize } : {}), ...(a.landscape !== undefined ? { landscape: Boolean(a.landscape) } : {}) });
      fs.mkdirSync(path.dirname(outLoc.abs), { recursive: true }); fs.writeFileSync(outLoc.abs, pdfBuf);
      emitPreview({ type: 'open', path: outLoc.rel, mode: 'preview', root });
      return { ok: true, path: outLoc.rel, bytes: pdfBuf.length, isPdf: pdfBuf.slice(0, 4).toString('latin1') === '%PDF' };
    } catch (e) { return { error: 'PDF export failed: ' + (e && e.message ? e.message : String(e)) }; }
    finally { try { if (!pdfWin.isDestroyed()) pdfWin.destroy(); } catch {} if (tmpHtml) { try { fs.unlinkSync(tmpHtml); } catch {} } }
  }
  const out = rust.callSync('studios.tools.call', { name, args: a, libDir: libDir(), ...(root ? { root } : {}) });
  if (out.notifyComponents) components.notify();
  if (out.preview && typeof out.preview === 'object') emitPreview({ ...out.preview, root });
  return out.result;
}
module.exports = { defs: DEFS, NAMES, isLooking, describe, call, scanWorkspacePreviews, inspectHtmlFile, onPreview(fn) { previewListeners.add(fn); return () => previewListeners.delete(fn); } };
