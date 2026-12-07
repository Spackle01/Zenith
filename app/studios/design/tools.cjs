'use strict';
/**
 * Open CoDesign Tool Adapter for Zenith Design Studio:
 * - Schemas, descriptions, static lint, and UI kit decomposition live in Rust (`studios.codesign.*`).
 * - Electron BrowserWindow verification (`previewEngine`), exporters (`exporters`), `vision`,
 *   and live board listeners stay at the JS runtime boundary.
 */
const fs = require('node:fs');
const path = require('node:path');
const rust = require('../../rust-bridge.cjs');
const vision = require('../../vision.cjs');
const workspace = require('./workspace.cjs');
const editmode = require('./editmode.cjs');
const previewEngine = require('./preview-engine.cjs');
const exporters = require('./exporters.cjs');

const TOOL_BUNDLE = rust.callSync('studios.codesign.tool_defs', {});
const DEFS = Array.isArray(TOOL_BUNDLE && TOOL_BUNDLE.defs) ? TOOL_BUNDLE.defs : [];
const CORE_DEFS = Array.isArray(TOOL_BUNDLE && TOOL_BUNDLE.coreDefs) ? TOOL_BUNDLE.coreDefs : DEFS;
const PLAN_DEFS = Array.isArray(TOOL_BUNDLE && TOOL_BUNDLE.planDefs) ? TOOL_BUNDLE.planDefs : [];
const GROUPS = (TOOL_BUNDLE && TOOL_BUNDLE.groups) || {};
const NAMES = new Set(DEFS.map((d) => d.name));

const previewListeners = new Set();
const filesListeners = new Set();
const emitPreview = (ev) => { for (const fn of previewListeners) { try { fn(ev); } catch {} } };
const emitFilesChanged = (root) => { for (const fn of filesListeners) { try { fn({ root }); } catch {} } };

const loadedSkillsByAgent = new Map();
function skillSetFor(agent) {
  const k = String(agent || 'main');
  let s = loadedSkillsByAgent.get(k);
  if (!s) { s = new Set(); loadedSkillsByAgent.set(k, s); }
  return s;
}
function markLoaded(agent, name) {
  if (!name) return;
  skillSetFor(agent).add(String(name).trim());
}

const describe = (name, args) => rust.callSync('studios.codesign.describe', {
  name: String(name || ''),
  args: args || {},
});

const isLooking = (name, args) => rust.callSync('studios.codesign.is_looking', {
  name: String(name || ''),
  args: args || {},
});

async function call(agent, name, args, _signal, ctx = {}) {
  const a = args && typeof args === 'object' ? args : {};
  const root = typeof ctx.root === 'function' ? ctx.root() : ctx.root || null;

  if (name === 'inspect_workspace') {
    const info = workspace.inspectWorkspace(root);
    return workspace.summarizeWorkspaceInspection(info);
  }

  if (name === 'scaffold') {
    const res = workspace.runScaffold(a.kind, a.destPath, root);
    if (!res.ok) return { error: res.error };
    emitFilesChanged(root);
    if (/\.(?:jsx|tsx|html?)$/i.test(res.destPath)) {
      emitPreview({ type: 'open', path: res.destPath, root });
    }
    return `Scaffolded ${res.kind} -> ${res.destPath} (${res.bytes} bytes)${res.normalizedEditmode ? ' [normalized EDITMODE]' : ''}`;
  }

  if (name === 'skill') {
    const seen = skillSetFor(agent);
    const loaded = workspace.loadSkillByName(a.name);
    if (loaded.status === 'not-found') return { error: loaded.reason };
    if (seen.has(loaded.name)) {
      return `Skill "${loaded.name}" was already loaded earlier in this session — refer to the earlier tool result.`;
    }
    seen.add(loaded.name);
    return loaded.body;
  }

  if (name === 'tweaks') {
    if (!root) return { error: 'Open a workspace folder first.' };
    const info = workspace.inspectWorkspace(root);
    const targets = a.path
      ? [a.path]
      : [...(info.sources || []), ...(info.styles || [])].filter((p) => /\.(?:jsx|tsx|html?|css|js)$/i.test(p)).slice(0, 20);
    const blocks = [], missing = [], invalid = [];
    for (const rel of targets) {
      const loc = workspace.safeInside(root, rel);
      if (!loc || !fs.existsSync(loc.abs)) continue;
      const state = editmode.inspectTweakSource(fs.readFileSync(loc.abs, 'utf8'));
      if (state.status === 'invalid') invalid.push({ file: rel, error: state.error });
      else if (state.status === 'ready' || state.status === 'empty') blocks.push({ file: rel, tokens: state.block.tokens, controls: state.controls });
      else missing.push(rel);
    }
    return JSON.stringify({ scanned: targets.length, blocks, missing, invalid }, null, 2);
  }

  if (name === 'preview') {
    if (!root) return { error: 'Open a workspace folder first.' };
    const targetPath = String(a.path || '').trim() || 'App.jsx';
    const res = await previewEngine.runPreview({
      workspaceRoot: root,
      relPath: targetPath,
      viewport: a.viewport,
      steps: a.steps,
      captureScreenshot: true,
    });
    let pushedImage = false;
    if (res.pngBuffer) {
      try {
        const prepared = await vision.prepare(res.pngBuffer);
        if (prepared && !prepared.error) {
          vision.push(agent, {
            name: `preview:${targetPath}`,
            mediaType: prepared.mediaType,
            data: prepared.data,
            width: prepared.width,
            height: prepared.height,
            question: `Inspect rendered preview of ${targetPath} (${res.metrics.width}x${res.metrics.height}) for visual polish, alignment, contrast, and layout defects.`,
          });
          pushedImage = true;
        }
      } catch {}
    }
    emitPreview({ type: 'open', path: targetPath, root });
    const summary = res.ok
      ? `preview ok: ${res.metrics.nodes} nodes (${res.metrics.width}x${res.metrics.height}, ${res.metrics.loadMs}ms), 0 console errors, 0 asset errors${res.layoutIssues && res.layoutIssues.length ? `, ${res.layoutIssues.length} layout advice item(s)` : ''}${pushedImage ? ' [screenshot attached to vision]' : ''}`
      : `preview failed${res.reason ? ': ' + res.reason : ''} (${(res.consoleErrors || []).length} console errors, ${(res.assetErrors || []).length} asset errors)`;
    return JSON.stringify({
      summary,
      ok: res.ok,
      reason: res.reason,
      metrics: res.metrics,
      consoleErrors: res.consoleErrors,
      assetErrors: res.assetErrors,
      steps: res.steps,
      layoutIssues: res.layoutIssues,
      domOutline: res.domOutline,
      visibleText: res.visibleText,
    }, null, 2);
  }

  if (name === 'decompose_to_ui_kit') {
    const res = rust.callSync('studios.codesign.decompose_ui_kit', {
      args: a,
      root: root || '',
      generatedAt: new Date().toISOString(),
    });
    if (res && res.ok) {
      emitFilesChanged(root);
      emitPreview({ type: 'open', path: `ui_kits/${res.slug}/index.html`, root });
    }
    return res;
  }

  if (name === 'done') {
    if (!root) return { error: 'Open a workspace folder first.' };
    let targetPath = String(a.path || '').trim();
    if (!targetPath) {
      targetPath = fs.existsSync(path.join(root, 'App.jsx')) ? 'App.jsx' : fs.existsSync(path.join(root, 'index.html')) ? 'index.html' : 'App.jsx';
    }
    const loc = workspace.safeInside(root, targetPath);
    if (!loc || !fs.existsSync(loc.abs)) {
      return JSON.stringify({ status: 'has_errors', path: targetPath, errors: [{ source: 'fs', message: `File not found: ${targetPath}` }] });
    }
    const content = fs.readFileSync(loc.abs, 'utf8');
    if (loc.rel.toLowerCase() === 'design.md') {
      const lint = rust.callSync('studios.codesign.lint_artifact', { source: '', designMd: content });
      const errors = Array.isArray(lint && lint.errors) ? lint.errors : [];
      const warnings = Array.isArray(lint && lint.warnings) ? lint.warnings : [];
      emitPreview({ type: 'open', path: loc.rel, root });
      return JSON.stringify({ status: errors.length ? 'has_errors' : 'ok', path: loc.rel, errors, warnings });
    }
    const dmPath = path.join(root, 'DESIGN.md');
    const dmRaw = fs.existsSync(dmPath) ? fs.readFileSync(dmPath, 'utf8') : null;
    const lint = rust.callSync('studios.codesign.lint_artifact', {
      source: content,
      ...(dmRaw !== null ? { designMd: dmRaw } : {}),
    });
    const errors = Array.isArray(lint && lint.errors) ? lint.errors.slice() : [];
    const warnings = Array.isArray(lint && lint.warnings) ? lint.warnings.slice() : [];
    if (/\.(?:jsx|tsx|html?)$/i.test(loc.rel)) {
      const rt = await previewEngine.runDoneRuntimeVerify(root, loc.rel);
      errors.push(...rt.errors);
      warnings.push(...rt.warnings);
    }
    emitFilesChanged(root);
    emitPreview({ type: 'open', path: loc.rel, root });
    const status = errors.length === 0 ? 'ok' : 'has_errors';
    const note = status === 'ok'
      ? 'STOP. The design is verified and live on the Preview Board. Give a concise 2-3 sentence summary of design decisions — do not dump code in chat.'
      : 'Fix the errors listed below and call `done` again.';
    return JSON.stringify({ status, path: loc.rel, note, errors, warnings }, null, 2);
  }

  if (name === 'export_artifact') {
    if (!root) return { error: 'Open a workspace folder first.' };
    const srcRel = String(a.path || '').trim() || 'App.jsx';
    const fmt = String(a.format || 'html').toLowerCase();
    const ext = fmt === 'markdown' ? 'md' : fmt;
    const defaultOut = `exports/${path.basename(srcRel, path.extname(srcRel))}.${ext}`;
    const outLoc = workspace.safeInside(root, a.outPath || defaultOut);
    if (!outLoc) return { error: 'Output path must be inside the workspace.' };
    const res = await exporters.exportArtifact({ workspaceRoot: root, relPath: srcRel, format: fmt, destinationPath: outLoc.abs });
    if (!res.ok) return { error: res.error };
    emitFilesChanged(root);
    return { ok: true, format: res.format, path: outLoc.rel, bytes: res.bytes };
  }

  return undefined;
}

module.exports = {
  defs: DEFS,
  coreDefs: CORE_DEFS,
  planDefs: PLAN_DEFS,
  groups: GROUPS,
  NAMES,
  describe,
  isLooking,
  call,
  markLoaded,
  onPreview(fn) { previewListeners.add(fn); return () => previewListeners.delete(fn); },
  onFilesChanged(fn) { filesListeners.add(fn); return () => filesListeners.delete(fn); },
  emitPreview,
  emitFilesChanged,
};
