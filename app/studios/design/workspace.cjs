'use strict';
/**
 * Workspace inspection, safe path containment, templates/scaffolds/brand-refs/demo-packs loader.
 */
const fs = require('node:fs');
const path = require('node:path');
const rust = require('../../rust-bridge.cjs');
const designMd = require('./design-md.cjs');
const editmode = require('./editmode.cjs');

const TEMPLATES_DIR = rust.asarUnpacked(path.join(__dirname, 'templates'));
const SKILLS_DIR = path.join(TEMPLATES_DIR, 'skills');
const BRAND_REFS_DIR = path.join(TEMPLATES_DIR, 'brand-refs');
const SCAFFOLDS_DIR = path.join(TEMPLATES_DIR, 'scaffolds');
const FRAMES_DIR = path.join(TEMPLATES_DIR, 'frames');
const PATTERNS_DIR = path.join(TEMPLATES_DIR, 'design-skills');
const DEMO_INPUTS_DIR = rust.asarUnpacked(path.join(__dirname, 'demo-inputs'));

const IGNORE_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.cache', '.turbo', '.zenith']);

const DEMO_PACKS = [
  {
    id: 'daymark',
    name: 'Daymark',
    category: 'Mobile App',
    summary: 'Daily task & project planner with DESIGN.md, original SVG logo, tasks.json, projects.json, and product brief.',
    tags: ['Mobile', 'DESIGN.md', 'Connected State'],
    prompt: 'Inspect the workspace reference files (`product-brief.md`, `DESIGN.md`, `tasks.json`, `projects.json`, `logo.svg`) and build Daymark as a connected, interactive mobile Todo prototype in `App.jsx` following `DESIGN.md`. Wire adding, completing, editing, and filtering tasks so counts and views stay in sync.',
  },
  {
    id: 'common-ground',
    name: 'Common Ground',
    category: 'Event / Editorial',
    summary: 'Community workshop website with DESIGN.md, schedule.csv, original logo.svg, poster.svg, and product brief.',
    tags: ['Editorial', 'CSV Data', 'Brand System'],
    prompt: 'Inspect the workspace reference files (`product-brief.md`, `DESIGN.md`, `schedule.csv`, `logo.svg`, `poster.svg`) and build the Common Ground workshop site in `App.jsx` with live schedule filtering, session detail views, RSVP flow, and the supplied artwork.',
  },
  {
    id: 'trailhead',
    name: 'Trailhead',
    category: 'Sketch -> Prototype',
    summary: 'Low-fidelity annotated SVG wireframe (`sketch-reference.svg`), trip JSON data, and product brief.',
    tags: ['Wireframe', 'Trips JSON', 'Interactive'],
    prompt: 'Inspect `product-brief.md`, `sketch-reference.svg`, and `trips.json` in the workspace, create a cohesive `DESIGN.md`, and turn the sketch into a polished, interactive Trailhead trip planner in `App.jsx` with itinerary switching, packing checklist state, and route details.',
  },
];

function safeInside(root, relPath) {
  if (!root || typeof relPath !== 'string') return null;
  const clean = relPath.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!clean || clean.split('/').some((seg) => seg === '..')) return null;
  const absRoot = path.resolve(root);
  const abs = path.resolve(absRoot, clean);
  const fold = process.platform === 'win32';
  const r = fold ? absRoot.toLowerCase() : absRoot;
  const a = fold ? abs.toLowerCase() : abs;
  if (a !== r && !a.startsWith(r.endsWith(path.sep) ? r : r + path.sep)) return null;
  return { abs, rel: clean };
}

function walkWorkspace(root, maxFiles = 200) {
  if (!root || !fs.existsSync(root)) return { files: [], truncated: false };
  const files = [];
  let truncated = false;
  function walk(dir, prefix) {
    if (truncated) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const ent of entries) {
      if (ent.name.startsWith('.') && ent.name !== '.env.example') continue;
      if (ent.isDirectory()) {
        if (IGNORE_DIRS.has(ent.name)) continue;
        walk(path.join(dir, ent.name), prefix ? `${prefix}/${ent.name}` : ent.name);
      } else if (ent.isFile()) {
        if (files.length >= maxFiles) { truncated = true; return; }
        const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
        let size = 0, mtimeMs = 0;
        try {
          const st = fs.statSync(path.join(dir, ent.name));
          size = st.size;
          mtimeMs = st.mtimeMs;
        } catch {}
        files.push({ path: rel, name: ent.name, ext: path.extname(ent.name).toLowerCase(), size, mtimeMs });
      }
    }
  }
  walk(root, '');
  return { files, truncated };
}

function classifyWorkspaceFiles(files) {
  const entries = [];
  const sources = [];
  const styles = [];
  const docs = [];
  const data = [];
  const assets = [];
  const uiKits = [];
  for (const f of files) {
    const low = f.path.toLowerCase();
    if (low.startsWith('ui_kits/')) uiKits.push(f.path);
    if (low === 'app.jsx' || low === 'app.tsx' || low === 'index.html' || low.endsWith('/app.jsx') || low.endsWith('/index.html')) {
      entries.push(f.path);
    }
    if (/\.(?:jsx|tsx|html?|js|ts)$/.test(low)) sources.push(f.path);
    else if (/\.(?:css|scss)$/.test(low)) styles.push(f.path);
    else if (/\.(?:md|txt)$/.test(low)) docs.push(f.path);
    else if (/\.(?:json|csv|yaml|yml)$/.test(low)) data.push(f.path);
    else if (/\.(?:png|jpe?g|webp|gif|svg|pdf|mp4|webm|woff2?|ttf)$/.test(low)) assets.push(f.path);
  }
  // Prioritize root App.jsx > index.html > other entries
  entries.sort((a, b) => {
    const rank = (p) => (p === 'App.jsx' ? 0 : p === 'App.tsx' ? 1 : p === 'index.html' ? 2 : 3);
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  return { entries, sources, styles, docs, data, assets, uiKits };
}

function inspectWorkspace(root) {
  if (!root || !fs.existsSync(root)) {
    return {
      ok: false,
      root: root || null,
      totalFiles: 0,
      truncated: false,
      entries: [],
      sources: [],
      styles: [],
      docs: [],
      data: [],
      assets: [],
      uiKits: [],
      designMd: null,
    };
  }
  const { files, truncated } = walkWorkspace(root, 200);
  const grouped = classifyWorkspaceFiles(files);
  let designMdInfo = null;
  const dPath = path.join(root, 'DESIGN.md');
  if (fs.existsSync(dPath)) {
    try {
      const raw = fs.readFileSync(dPath, 'utf8');
      designMdInfo = { path: 'DESIGN.md', ...designMd.extractSummaryFromDesignMd(raw) };
    } catch {}
  }
  return {
    ok: true,
    root,
    totalFiles: files.length,
    truncated,
    files,
    ...grouped,
    designMd: designMdInfo,
  };
}

function summarizeWorkspaceInspection(info) {
  if (!info || !info.ok) return 'No workspace folder is currently open.';
  const lines = [
    `Workspace: ${info.root} (${info.totalFiles} file(s)${info.truncated ? ', truncated' : ''})`,
    `Entry candidates: ${info.entries.length ? info.entries.join(', ') : 'none'}`,
    `Source files: ${info.sources.slice(0, 20).join(', ') || 'none'}`,
    `Style files: ${info.styles.slice(0, 12).join(', ') || 'none'}`,
    `Docs: ${info.docs.slice(0, 12).join(', ') || 'none'}`,
    `Data files: ${info.data.slice(0, 12).join(', ') || 'none'}`,
    `Assets: ${info.assets.slice(0, 16).join(', ') || 'none'}`,
  ];
  if (info.uiKits.length) lines.push(`UI Kits: ${info.uiKits.slice(0, 12).join(', ')}`);
  if (info.designMd) {
    const d = info.designMd;
    lines.push(`DESIGN.md: ${d.name || 'present'} (${d.ok ? 'valid Google DESIGN.md' : `${d.errors.length} error(s)`}${d.colors.length ? ', colors: ' + d.colors.join(' ') : ''})`);
  } else {
    lines.push('DESIGN.md: absent');
  }
  return lines.join('\n');
}

function loadScaffoldManifest() {
  const p = path.join(SCAFFOLDS_DIR, 'manifest.json');
  const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
  return parsed && parsed.scaffolds ? parsed.scaffolds : {};
}

function resolveScaffoldKind(scaffolds, rawKind) {
  const key = String(rawKind || '').trim();
  if (!key) return null;
  if (scaffolds[key]) return { key, entry: scaffolds[key] };
  const low = key.toLowerCase();
  for (const [k, entry] of Object.entries(scaffolds)) {
    if (k.toLowerCase() === low) return { key: k, entry };
    if (Array.isArray(entry.aliases) && entry.aliases.some((a) => String(a).toLowerCase() === low)) {
      return { key: k, entry };
    }
  }
  return null;
}

function runScaffold(kind, destPath, workspaceRoot) {
  if (!workspaceRoot) return { ok: false, error: 'No workspace folder is open.' };
  const scaffolds = loadScaffoldManifest();
  const hit = resolveScaffoldKind(scaffolds, kind);
  if (!hit) {
    return { ok: false, error: `Unknown scaffold kind "${kind}". Available: ${Object.keys(scaffolds).slice(0, 20).join(', ')}` };
  }
  const sourceAbs = path.resolve(SCAFFOLDS_DIR, hit.entry.path);
  const relFromTemplates = path.relative(TEMPLATES_DIR, sourceAbs);
  if (relFromTemplates.startsWith('..') || path.isAbsolute(relFromTemplates) || !fs.existsSync(sourceAbs)) {
    return { ok: false, error: `Scaffold source missing for ${hit.key}` };
  }
  let contents = fs.readFileSync(sourceAbs, 'utf8');
  const norm = editmode.normalizeLegacyEditmodeBlock(contents);
  const normalizedEditmode = norm !== null;
  if (norm !== null) contents = norm;

  const srcExt = path.extname(sourceAbs);
  let targetRel = String(destPath || '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!targetRel) targetRel = path.basename(sourceAbs);
  if (srcExt && path.extname(targetRel).toLowerCase() !== srcExt.toLowerCase()) {
    const parsed = path.posix.parse(targetRel);
    targetRel = path.posix.join(parsed.dir, `${parsed.name}${srcExt}`);
  }
  const loc = safeInside(workspaceRoot, targetRel);
  if (!loc) return { ok: false, error: 'Destination path must be inside the workspace.' };
  fs.mkdirSync(path.dirname(loc.abs), { recursive: true });
  fs.writeFileSync(loc.abs, contents, 'utf8');
  return {
    ok: true,
    kind: hit.key,
    destPath: loc.rel,
    bytes: Buffer.byteLength(contents, 'utf8'),
    normalizedEditmode,
  };
}

let _brandRefsCache = null;
function listBrandRefs() {
  if (_brandRefsCache) return _brandRefsCache;
  const manifestPath = path.join(BRAND_REFS_DIR, 'manifest.json');
  const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const brands = Array.isArray(parsed.brands) ? parsed.brands : [];
  _brandRefsCache = brands.map((b) => {
    const abs = path.join(BRAND_REFS_DIR, b.path);
    let summary = { colors: [], fonts: [], description: '' };
    try {
      const raw = fs.readFileSync(abs, 'utf8');
      summary = designMd.extractSummaryFromDesignMd(raw);
    } catch {}
    return {
      slug: b.slug,
      name: b.name,
      category: b.category || 'Brand',
      path: b.path,
      colors: summary.colors || [],
      fonts: summary.fonts || [],
      description: summary.description || '',
    };
  });
  return _brandRefsCache;
}

function readBrandRef(slug) {
  const clean = String(slug || '').trim().toLowerCase().replace(/^brand:/, '');
  const list = listBrandRefs();
  const hit = list.find((b) => b.slug === clean || b.name.toLowerCase() === clean);
  if (!hit) return null;
  const abs = path.join(BRAND_REFS_DIR, hit.path);
  return { ...hit, content: fs.readFileSync(abs, 'utf8') };
}

function applyBrandRefToWorkspace(slug, workspaceRoot) {
  if (!workspaceRoot) return { ok: false, error: 'Open a workspace folder first.' };
  const ref = readBrandRef(slug);
  if (!ref) return { ok: false, error: `Unknown brand reference: ${slug}` };
  const dest = path.join(workspaceRoot, 'DESIGN.md');
  fs.writeFileSync(dest, ref.content, 'utf8');
  return { ok: true, path: 'DESIGN.md', brand: ref.name, slug: ref.slug };
}

function listMethodSkills() {
  const out = [];
  if (!fs.existsSync(SKILLS_DIR)) return out;
  for (const name of fs.readdirSync(SKILLS_DIR).sort()) {
    if (!name.endsWith('.md')) continue;
    const id = name.replace(/\.md$/i, '');
    const raw = fs.readFileSync(path.join(SKILLS_DIR, name), 'utf8');
    const descMatch = /^description:\s*(.+)$/m.exec(raw);
    out.push({
      id,
      name: id,
      description: descMatch ? descMatch[1].trim().replace(/^["']|["']$/g, '') : id,
      path: path.join(SKILLS_DIR, name),
    });
  }
  return out;
}

function listPatterns() {
  if (!fs.existsSync(PATTERNS_DIR)) return [];
  return fs.readdirSync(PATTERNS_DIR).filter((f) => f.endsWith('.jsx')).sort().map((f) => ({
    id: f.replace(/\.jsx$/i, ''),
    file: f,
    path: path.join(PATTERNS_DIR, f),
  }));
}

function listFrames() {
  if (!fs.existsSync(FRAMES_DIR)) return [];
  return fs.readdirSync(FRAMES_DIR).filter((f) => f.endsWith('.jsx')).sort().map((f) => ({
    id: f.replace(/\.jsx$/i, ''),
    file: f,
    path: path.join(FRAMES_DIR, f),
  }));
}

function loadSkillByName(rawName) {
  const name = String(rawName || '').trim();
  if (!name) return { status: 'not-found', reason: 'Provide a skill name.' };
  if (name.toLowerCase().startsWith('brand:')) {
    const ref = readBrandRef(name.slice(6));
    if (!ref) return { status: 'not-found', reason: `Brand reference not found: ${name}` };
    return { status: 'loaded', name: `brand:${ref.slug}`, body: ref.content, category: 'brand' };
  }
  if (name.toLowerCase().startsWith('pattern:')) {
    const id = name.slice(8).trim().toLowerCase().replace(/\.jsx$/, '');
    const hit = listPatterns().find((p) => p.id.toLowerCase() === id);
    if (!hit) return { status: 'not-found', reason: `Pattern not found: ${name}` };
    return { status: 'loaded', name: `pattern:${hit.id}`, body: fs.readFileSync(hit.path, 'utf8'), category: 'pattern' };
  }
  if (name.toLowerCase().startsWith('frame:')) {
    const id = name.slice(6).trim().toLowerCase().replace(/\.jsx$/, '');
    const hit = listFrames().find((f) => f.id.toLowerCase() === id);
    if (!hit) return { status: 'not-found', reason: `Frame not found: ${name}` };
    return { status: 'loaded', name: `frame:${hit.id}`, body: fs.readFileSync(hit.path, 'utf8'), category: 'frame' };
  }
  const low = name.toLowerCase().replace(/\.md$/, '');
  const skills = listMethodSkills();
  const hit = skills.find((s) => s.id.toLowerCase() === low);
  if (hit) {
    return { status: 'loaded', name: hit.id, body: fs.readFileSync(hit.path, 'utf8'), category: 'design' };
  }
  // Fallback: check brand slug without prefix
  const brandHit = readBrandRef(low);
  if (brandHit) {
    return { status: 'loaded', name: `brand:${brandHit.slug}`, body: brandHit.content, category: 'brand' };
  }
  return { status: 'not-found', reason: `No skill registered as "${name}".` };
}

function listDemoPacks() {
  return DEMO_PACKS.map((p) => {
    const dir = path.join(DEMO_INPUTS_DIR, p.id);
    let files = [];
    try { files = fs.readdirSync(dir).sort(); } catch {}
    return { ...p, files };
  });
}

function copyDemoPackToWorkspace(packId, workspaceRoot) {
  if (!workspaceRoot) return { ok: false, error: 'No workspace root provided.' };
  const pack = DEMO_PACKS.find((p) => p.id === packId);
  if (!pack) return { ok: false, error: `Unknown example pack: ${packId}` };
  const srcDir = path.join(DEMO_INPUTS_DIR, pack.id);
  if (!fs.existsSync(srcDir)) return { ok: false, error: `Demo assets missing for ${pack.id}` };
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const copied = [];
  for (const name of fs.readdirSync(srcDir)) {
    const s = path.join(srcDir, name);
    const d = path.join(workspaceRoot, name);
    if (fs.statSync(s).isFile()) {
      fs.copyFileSync(s, d);
      copied.push(name);
    }
  }
  return { ok: true, pack, copied };
}

module.exports = {
  TEMPLATES_DIR,
  SKILLS_DIR,
  BRAND_REFS_DIR,
  SCAFFOLDS_DIR,
  DEMO_INPUTS_DIR,
  safeInside,
  inspectWorkspace,
  summarizeWorkspaceInspection,
  loadScaffoldManifest,
  runScaffold,
  listBrandRefs,
  readBrandRef,
  applyBrandRefToWorkspace,
  listMethodSkills,
  listPatterns,
  listFrames,
  loadSkillByName,
  listDemoPacks,
  copyDemoPackToWorkspace,
};
