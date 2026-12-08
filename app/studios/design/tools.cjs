'use strict';
/**
 * Open CoDesign Agent Tool Suite for Zenith Design Studio:
 * - inspect_workspace
 * - scaffold
 * - skill (17 method skills + 25 brand:<slug> refs + 12 pattern:<id> + 5 frame:<id>, per-session dedup)
 * - preview (Electron headless render + viewport + up to 16 steps + layout analysis + vision screenshot push + live UI refresh)
 * - tweaks (scan workspace EDITMODE / TWEAK_SCHEMA blocks)
 * - decompose_to_ui_kit (emit ui_kits/<slug>/ handoff bundle)
 * - done (static JSX/HTML/DESIGN.md lint + live Electron headless verification + live Preview Board open)
 * - export_artifact (HTML, PDF, PNG, ZIP, Markdown)
 */
const fs = require('node:fs');
const path = require('node:path');
const vision = require('../../vision.cjs');
const workspace = require('./workspace.cjs');
const editmode = require('./editmode.cjs');
const designMd = require('./design-md.cjs');
const previewEngine = require('./preview-engine.cjs');
const exporters = require('./exporters.cjs');

const previewListeners = new Set();
const filesListeners = new Set();
const emitPreview = (ev) => { for (const fn of previewListeners) { try { fn(ev); } catch {} } };
const emitFilesChanged = (root) => { for (const fn of filesListeners) { try { fn({ root }); } catch {} } };

// A skill already loaded in this turn is not sent again. The set belongs to the turn (the harness session
// passes it as ctx.loaded): a set kept per agent name outlived the conversation, and a new chat was told
// "already loaded" about a skill it had never seen.

const DEFS = [
  {
    name: 'inspect_workspace',
    description: 'Inspect the current design workspace and return a bounded inventory: entry candidates (App.jsx / index.html), source files, styles, DESIGN.md validation summary, data files, assets, and UI kits. Call first when files already exist.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'scaffold',
    description: 'Copy a concrete Open CoDesign starter/scaffold (device frame, browser chrome, app shell, UI primitive, background, deck, report, landing, or DESIGN.md) into the workspace. Preserves source extension and normalizes legacy EDITMODE blocks.',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', description: 'Scaffold key from the resource manifest (e.g. "saas-sidebar-shell", "iphone-16-pro-frame", "slide-16-9", "design-system", "hero", "kanban-board", "cmdk-palette").' },
        destPath: { type: 'string', description: 'Workspace-relative destination path (e.g. "App.jsx", "frames/iphone.jsx", "DESIGN.md").' },
      },
      required: ['kind', 'destPath'],
      additionalProperties: false,
    },
  },
  {
    name: 'skill',
    description: 'Load an Open CoDesign method skill (e.g. "artifact-composition", "design-system-baton", "craft-polish", "pitch-deck", "responsive-layout", "accessibility-states"), a brand DESIGN.md reference ("brand:linear", "brand:stripe", "brand:vercel"), a JSX pattern ("pattern:dashboard"), or a device frame ("frame:iphone"). Deduplicated per session.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Skill name, "brand:<slug>", "pattern:<id>", or "frame:<id>".' },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'preview',
    description: 'Render a workspace artifact (.jsx, .tsx, or .html) in an isolated headless Chromium viewport, run layout/WCAG contrast/accessibility checks, optionally execute up to 16 declarative interaction steps (click, fill, select, press, assert), capture a screenshot for visual inspection, and display it live on the Preview Board.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative artifact path (e.g. "App.jsx" or "index.html").' },
        viewport: {
          type: 'object',
          properties: {
            width: { type: 'integer', minimum: 240, maximum: 2560 },
            height: { type: 'integer', minimum: 240, maximum: 1600 },
          },
          additionalProperties: false,
        },
        steps: {
          type: 'array',
          maxItems: 16,
          description: 'Up to 16 ordered actions/assertions: click {selector}, fill {selector, value}, select {selector, value}, press {selector, key: Enter|Escape|Tab}, assert {selector, visible?, text?, value?}.',
          items: {
            type: 'object',
            properties: {
              action: { type: 'string', enum: ['click', 'fill', 'select', 'press', 'assert'] },
              selector: { type: 'string' },
              value: { type: 'string' },
              key: { type: 'string', enum: ['Enter', 'Escape', 'Tab'] },
              visible: { type: 'boolean' },
              text: { type: 'string' },
            },
            required: ['action', 'selector'],
            additionalProperties: false,
          },
        },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'tweaks',
    description: 'Inspect /*EDITMODE-BEGIN*/.../*EDITMODE-END*/ and /*TWEAK-SCHEMA-BEGIN*/ declarations across workspace source files. Read-only diagnostic scan.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Optional specific workspace-relative file to inspect; omits to scan all html/jsx/tsx/css/js files.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'decompose_to_ui_kit',
    description: 'Emit a structured, coding-agent-ready componentized UI Kit bundle under ui_kits/<slug>/ containing index.html, components/*.tsx, tokens.css, manifest.json, and README.md.',
    parameters: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Kebab-case slug for ui_kits/<slug>/.' },
        indexHtml: { type: 'string', description: 'Page-level showcase HTML parity-matched to the source artifact.' },
        components: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              filename: { type: 'string' },
              source: { type: 'string' },
              propsSummary: { type: 'string' },
            },
            required: ['name', 'filename', 'source'],
            additionalProperties: false,
          },
        },
        tokens: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              value: { type: 'string' },
              category: { type: 'string', enum: ['color', 'spacing', 'typography', 'radius', 'shadow'] },
            },
            required: ['name', 'value', 'category'],
            additionalProperties: false,
          },
        },
        readmeNotes: { type: 'string' },
      },
      required: ['slug', 'indexHtml', 'components', 'tokens'],
      additionalProperties: false,
    },
  },
  {
    name: 'done',
    description: 'Final self-check before finishing. Runs static JSX/HTML/DESIGN.md validation AND headless runtime verification (console errors, broken local assets, layout advice), then opens the verified artifact on the Preview Board. If status is "has_errors", fix issues and call done again (max 3 rounds).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative entry path (defaults to App.jsx or index.html).' },
        summary: { type: 'string', description: 'Short summary of completed design.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'export_artifact',
    description: 'Export a workspace artifact to a standalone file inside the workspace (html, pdf, png, zip, or markdown).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Source artifact path (e.g. "App.jsx").' },
        format: { type: 'string', enum: ['html', 'pdf', 'png', 'zip', 'markdown'] },
        outPath: { type: 'string', description: 'Workspace-relative output path (e.g. "exports/design.pdf").' },
      },
      required: ['path', 'format'],
      additionalProperties: false,
    },
  },
];

const NAMES = new Set(DEFS.map((d) => d.name));
const LOOK_NAMES = new Set(['inspect_workspace', 'skill', 'tweaks']);

// ---------- Static lint ported from packages/core/src/tools/done.ts ----------
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

function isFullHtml(src) {
  return /<!doctype\s+html/i.test(src) || /<html[\s>]/i.test(src) || (/<head[\s>]/i.test(src) && /<body[\s>]/i.test(src));
}

function isJsxShaped(src) {
  if (isFullHtml(src)) return false;
  return /ReactDOM\.createRoot\s*\(/.test(src) || /\/\*\s*EDITMODE-BEGIN\s*\*\//.test(src) || /(?:^|\n)\s*(?:function|const|let)\s+App\b/.test(src) || /<[A-Z][A-Za-z0-9]*(?:\s|>|\/)/.test(src);
}

function lintJsxStructure(src) {
  if (!isJsxShaped(src)) return [];
  const issues = [];
  if (/^```/m.test(src)) issues.push({ source: 'syntax', message: 'Leftover markdown code fence (```) inside JSX — remove it.' });
  if (!/ReactDOM\.createRoot\s*\(/.test(src)) {
    issues.push({ source: 'syntax', message: 'Missing ReactDOM.createRoot(document.getElementById(\'root\')).render(<App />) mount call.' });
  }
  if (!/(?:function\s+App\s*\(|(?:const|let)\s+App\s*=)/.test(src)) {
    issues.push({ source: 'syntax', message: 'Missing `function App()` or `const App = ...` declaration.' });
  }
  if (/^\s*import\s+[^'"]+from\s+['"]/m.test(src)) {
    issues.push({ source: 'syntax', message: 'Remove ES `import` statements — React, ReactDOM, IOSDevice, and DesignCanvas are global in the host runtime.' });
  }
  return issues;
}

function lintHtmlBasic(src) {
  const issues = [];
  if (!isJsxShaped(src)) {
    const stack = [];
    const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(\/)?>/g;
    let m;
    while ((m = tagRe.exec(src)) !== null) {
      const name = m[1].toLowerCase();
      const close = m[0].startsWith('</');
      if (m[2] === '/' || VOID_TAGS.has(name)) continue;
      if (close) {
        if (stack.length && stack[stack.length - 1] === name) stack.pop();
        else issues.push({ source: 'html', message: `Closing </${name}> without matching open tag.` });
      } else {
        stack.push(name);
      }
    }
    for (const tag of stack.slice(-5)) issues.push({ source: 'html', message: `Unclosed <${tag}>.` });
  }
  // Missing alt on <img>
  const imgRe = /<img\b[^>]*>/gi;
  let im;
  while ((im = imgRe.exec(src)) !== null) {
    if (!/\balt\s*=/i.test(im[0])) { issues.push({ source: 'html', message: '<img> missing alt attribute.' }); break; }
  }
  // Dead href="#"
  if (/\bhref\s*=\s*["']#["']/.test(src)) {
    issues.push({ source: 'html', message: 'Anchor href="#" has no destination; use a <button> for interactive actions.' });
  }
  return issues;
}

function sanitizeSlug(slug) {
  return String(slug || '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'untitled';
}

function runDecompose(a, root) {
  if (!root) return { error: 'Open a workspace folder first.' };
  const slug = sanitizeSlug(a.slug);
  const baseDir = `ui_kits/${slug}`;
  const comps = Array.isArray(a.components) ? a.components : [];
  const tokens = Array.isArray(a.tokens) ? a.tokens : [];
  const written = [];
  const writeRel = (rel, content) => {
    const loc = workspace.safeInside(root, rel);
    if (!loc) throw new Error(`Unsafe output path: ${rel}`);
    fs.mkdirSync(path.dirname(loc.abs), { recursive: true });
    fs.writeFileSync(loc.abs, content, 'utf8');
    written.push(loc.rel);
  };

  writeRel(`${baseDir}/index.html`, String(a.indexHtml || ''));
  for (const c of comps) {
    const fname = path.basename(String(c.filename || `${c.name || 'Component'}.tsx`));
    writeRel(`${baseDir}/components/${fname}`, String(c.source || ''));
  }
  const grouped = {};
  for (const t of tokens) {
    const cat = t.category || 'color';
    (grouped[cat] ||= []).push(t);
  }
  const cssLines = [':root {'];
  for (const [cat, list] of Object.entries(grouped)) {
    cssLines.push(`  /* ${cat} */`);
    for (const t of list) {
      const k = String(t.name || '').startsWith('--') ? t.name : `--${t.name}`;
      cssLines.push(`  ${k}: ${t.value};`);
    }
  }
  cssLines.push('}\n');
  writeRel(`${baseDir}/tokens.css`, cssLines.join('\n'));

  const tokenCounts = {};
  for (const t of tokens) tokenCounts[t.category] = (tokenCounts[t.category] || 0) + 1;
  writeRel(`${baseDir}/manifest.json`, JSON.stringify({
    schemaVersion: 1,
    generator: 'zenith-open-codesign decompose_to_ui_kit',
    generatedAt: new Date().toISOString(),
    slug,
    components: comps.map((c) => c.name),
    tokens: tokenCounts,
  }, null, 2) + '\n');

  const readme = [
    `# UI Kit: ${slug}`,
    '',
    'Generated by Zenith Design Studio (Open CoDesign `decompose_to_ui_kit`).',
    '',
    '## Components',
    ...comps.map((c) => `- **${c.name}** (\`components/${path.basename(c.filename)}\`)${c.propsSummary ? ` — ${c.propsSummary}` : ''}`),
    '',
    ...(a.readmeNotes ? ['## Handoff Notes', '', String(a.readmeNotes), ''] : []),
  ].join('\n');
  writeRel(`${baseDir}/README.md`, readme);

  emitFilesChanged(root);
  emitPreview({ type: 'open', path: `${baseDir}/index.html`, root });
  return {
    ok: true,
    slug,
    componentCount: comps.length,
    tokenCount: tokens.length,
    outputPaths: written,
  };
}

function describe(name, args) {
  if (!NAMES.has(name)) return null;
  const a = args || {};
  switch (name) {
    case 'inspect_workspace': return 'Inspected design workspace';
    case 'scaffold': return `Scaffolded ${a.kind || 'starter'} -> ${a.destPath || ''}`.trim();
    case 'skill': return `Loaded design skill ${a.name || ''}`.trim();
    case 'preview': return `Previewed ${a.path || 'artifact'}${Array.isArray(a.steps) && a.steps.length ? ` (${a.steps.length} steps)` : ''}`;
    case 'tweaks': return `Checked EDITMODE tweaks${a.path ? ' in ' + a.path : ''}`;
    case 'decompose_to_ui_kit': return `Decomposed UI kit ${a.slug || ''}`.trim();
    case 'done': return `Verified ${a.path || 'design artifact'}`;
    case 'export_artifact': return `Exported ${a.path || 'artifact'} as ${String(a.format || 'html').toUpperCase()}`;
    default: return null;
  }
}

const isLooking = (name) => LOOK_NAMES.has(String(name || ''));

// "script" nine times under body is one line: "script ×9".
function collapseOutline(outline) {
  if (typeof outline !== 'string') return outline;
  const out = [];
  let prev = null, n = 0;
  const flush = () => { if (prev !== null) out.push(n > 1 ? `${prev} ×${n}` : prev); };
  for (const line of outline.split('\n')) {
    if (line === prev) { n++; continue; }
    flush(); prev = line; n = 1;
  }
  flush();
  return out.join('\n');
}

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
    const seen = ctx.loaded instanceof Set ? ctx.loaded : null;
    const loaded = workspace.loadSkillByName(a.name);
    if (loaded.status === 'not-found') return { error: loaded.reason };
    if (seen && seen.has(loaded.name)) return `Skill "${loaded.name}" is already loaded above in this turn; use that result.`;
    if (seen) seen.add(loaded.name);
    return loaded.body;
  }

  if (name === 'tweaks') {
    if (!root) return { error: 'Open a workspace folder first.' };
    const info = workspace.inspectWorkspace(root);
    const targets = a.path
      ? [a.path]
      : [...info.sources, ...info.styles].filter((p) => /\.(?:jsx|tsx|html?|css|js)$/i.test(p)).slice(0, 20);
    const blocks = [], missing = [], invalid = [];
    for (const rel of targets) {
      const loc = workspace.safeInside(root, rel);
      if (!loc || !fs.existsSync(loc.abs)) continue;
      const state = editmode.inspectTweakSource(fs.readFileSync(loc.abs, 'utf8'));
      if (state.status === 'invalid') invalid.push({ file: rel, error: state.error });
      else if (state.status === 'ready' || state.status === 'empty') blocks.push({ file: rel, tokens: state.block.tokens, controls: state.controls });
      else missing.push(rel);
    }
    return JSON.stringify({ scanned: targets.length, blocks, missing, invalid });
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
    // Push rendered screenshot into Zenith vision context so the model sees its own UI!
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
    // Live-open on Zenith Preview Board
    emitPreview({ type: 'open', path: targetPath, root });
    const summary = res.ok
      ? `preview ok: ${res.metrics.nodes} nodes (${res.metrics.width}x${res.metrics.height}, ${res.metrics.loadMs}ms), 0 console errors, 0 asset errors${res.layoutIssues && res.layoutIssues.length ? `, ${res.layoutIssues.length} layout advice item(s)` : ''}${pushedImage ? ' [screenshot attached to vision]' : ''}`
      : `preview failed${res.reason ? ': ' + res.reason : ''} (${(res.consoleErrors || []).length} console errors, ${(res.assetErrors || []).length} asset errors)`;
    // The model reads this result in every later round: one line per layout finding (its message says what, where
    // and by how much), identical siblings in the outline once with a count, and no indentation.
    return JSON.stringify({
      summary,
      ok: res.ok,
      reason: res.reason,
      metrics: res.metrics,
      consoleErrors: res.consoleErrors,
      assetErrors: res.assetErrors,
      steps: res.steps,
      layoutIssues: (res.layoutIssues || []).map((l) => `[${l.check}] ${l.message}${l.viewportWidth && res.metrics && l.viewportWidth !== res.metrics.width ? ` (at ${l.viewportWidth}px)` : ''}`),
      domOutline: collapseOutline(res.domOutline),
      visibleText: res.visibleText,
    });
  }

  if (name === 'decompose_to_ui_kit') {
    return runDecompose(a, root);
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
      const findings = designMd.validateDesignMd(content);
      const errors = findings.filter((f) => f.severity === 'error');
      const warnings = findings.filter((f) => f.severity === 'warning');
      emitPreview({ type: 'open', path: loc.rel, root });
      return JSON.stringify({ status: errors.length ? 'has_errors' : 'ok', path: loc.rel, errors, warnings });
    }
    const errors = [...lintJsxStructure(content), ...lintHtmlBasic(content)];
    const warnings = [];
    const dmPath = path.join(root, 'DESIGN.md');
    if (fs.existsSync(dmPath)) {
      const dmFindings = designMd.validateDesignMd(fs.readFileSync(dmPath, 'utf8'));
      for (const f of dmFindings) {
        if (f.severity === 'error') errors.push({ source: 'DESIGN.md', message: `${f.path}: ${f.message}` });
        else if (f.severity === 'warning') warnings.push({ source: 'DESIGN.md', message: `${f.path}: ${f.message}` });
      }
    }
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
    return JSON.stringify({ status, path: loc.rel, note, errors, warnings });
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
  NAMES,
  describe,
  isLooking,
  call,
  onPreview(fn) { previewListeners.add(fn); return () => previewListeners.delete(fn); },
  onFilesChanged(fn) { filesListeners.add(fn); return () => filesListeners.delete(fn); },
  emitPreview,
  emitFilesChanged,
};
