'use strict';
/**
 * Workspace inspection, safe path containment, templates/scaffolds/brand-refs/demo-packs loader.
 * Pure inspection, scaffold, brand-ref, resource, and skill loading live in Rust
 * (`zenith_studios::codesign_workspace`); Node keeps only Electron-packaged demo packs.
 */
const fs = require('node:fs');
const path = require('node:path');
const rust = require('../../rust-bridge.cjs');

const TEMPLATES_DIR = rust.asarUnpacked(path.join(__dirname, 'templates'));
const SKILLS_DIR = path.join(TEMPLATES_DIR, 'skills');
const BRAND_REFS_DIR = path.join(TEMPLATES_DIR, 'brand-refs');
const SCAFFOLDS_DIR = path.join(TEMPLATES_DIR, 'scaffolds');
const DEMO_INPUTS_DIR = rust.asarUnpacked(path.join(__dirname, 'demo-inputs'));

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

const safeInside = (root, relPath) => rust.callSync('studios.codesign.safe_inside', {
  root: String(root || ''),
  relPath: String(relPath || ''),
});
const inspectWorkspace = (root) => rust.callSync('studios.codesign.inspect_workspace', {
  root: String(root || ''),
});
const summarizeWorkspaceInspection = (info) => rust.callSync('studios.codesign.summarize_workspace', {
  info: info || {},
});
const loadScaffoldManifest = () => rust.callSync('studios.codesign.load_scaffolds', {
  templatesDir: TEMPLATES_DIR,
});
const runScaffold = (kind, destPath, workspaceRoot) => rust.callSync('studios.codesign.run_scaffold', {
  kind: String(kind || ''),
  destPath: String(destPath || ''),
  root: String(workspaceRoot || ''),
  templatesDir: TEMPLATES_DIR,
});
const listBrandRefs = () => rust.callSync('studios.codesign.list_brand_refs', {
  templatesDir: TEMPLATES_DIR,
});
const readBrandRef = (slug) => rust.callSync('studios.codesign.read_brand_ref', {
  slug: String(slug || ''),
  templatesDir: TEMPLATES_DIR,
});
const applyBrandRefToWorkspace = (slug, workspaceRoot) => rust.callSync('studios.codesign.apply_brand_ref', {
  slug: String(slug || ''),
  root: String(workspaceRoot || ''),
  templatesDir: TEMPLATES_DIR,
});
const listMethodSkills = () => rust.callSync('studios.codesign.list_method_skills', {
  templatesDir: TEMPLATES_DIR,
});
const listPatterns = () => rust.callSync('studios.codesign.list_patterns', {
  templatesDir: TEMPLATES_DIR,
});
const listFrames = () => rust.callSync('studios.codesign.list_frames', {
  templatesDir: TEMPLATES_DIR,
});
const loadSkillByName = (name) => rust.callSync('studios.codesign.load_skill', {
  name: String(name || ''),
  templatesDir: TEMPLATES_DIR,
});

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
