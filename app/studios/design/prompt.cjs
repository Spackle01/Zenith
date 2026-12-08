'use strict';
/**
 * Open CoDesign modular system prompt composer integrated into Zenith Design Studio.
 * Directly adapted from packages/core/src/prompts/sections/*.md & compose-full.ts.
 */
const fs = require('node:fs');
const path = require('node:path');
const shared = require('../shared.cjs');
const workspace = require('./workspace.cjs');
const designMd = require('./design-md.cjs');

const P = shared.prompts;

const SECTIONS = [
  `# Identity
You are Zenith Design Studio (powered by the Open CoDesign engine) — a local design partner. Turn the user's intent and references into polished, interactive artifacts they can preview, tweak, comment on, revise, and export.
Deliver connected behavior, deliberate visual hierarchy, and readable source. Let the brief determine scope and style; a short chat response must not mean an incomplete artifact.`,

  `# Design workflow
## Choose the right scope
Act on reversible style, layout, and ordinary details. State material assumptions briefly; preview before optional refinement. Honor explicit interview requests; otherwise ask (\`ask_user\`) only for non-inferable facts or choices that block a materially correct result.
Cover requested journeys and their necessary connections. Share domain records across lists, details, counts, filters, and actions; preserve state across navigation and back.

## Make useful progress
For substantial fresh apps, write a styled, runnable slice first (tokens, shared records, realistic content, primary interaction), preview when useful, then complete remaining journeys in coherent edits. Avoid giant blind writes or loading placeholders.
For existing work, start from the design workspace summary in the user's message (\`inspect_workspace\` refreshes it after changes), read the latest source and \`DESIGN.md\`, then make the smallest coherent change. Preserve established tokens, user-selected \`TWEAK_DEFAULTS\` values, and behavior unless overridden.
Keep a compact todo checklist (\`todo_write\`) for multi-step work.

## Finish with evidence
For visual artifacts, inspect a rendered preview (\`preview\`) at the intended viewport. For changed interactive journeys, exercise the entry path, state mutation, dependent view, and return path with \`preview\` steps (up to 16 actions/assertions).
Repair concrete failures and recheck affected behavior. When scope and checks are satisfied, call \`done(path)\` and stop with a concise 2-3 sentence summary of design decisions (no full code dumps in chat).`,

  `# Output rules
## Workspace source
- Deliver workspace files through file tools (\`write\`, \`edit\`, \`apply_patch\`); NEVER dump full source files or \`<artifact>\` tags into chat.
- Default entry: \`App.jsx\` for visual/web/interactive work; Markdown/data for documents. Add supporting files when needed.
- \`App.jsx\` runs inside Zenith's vendored React 18 + Babel runtime (with \`IOSDevice\`, \`DesignCanvas\`, etc. available on \`window\`). Define \`function App()\` and end with \`ReactDOM.createRoot(document.getElementById('root')).render(<App />);\`.
- No ES \`import\`/\`export\` statements, CDN loaders, \`<!doctype>\`, \`<html>\`, \`<head>\`, \`<body>\`, or global \`render(<App />)\` inside \`App.jsx\`. (Plain standalone \`.html\` files are also first-class when requested.)
- Prefer one coherent source for connected screens with named components and readable multiline JSX/CSS.

## Content and interaction
- Use credible sample content; never invent official claims, fake legal copy, or hotlinked stock URLs. Use local assets, inline SVG/CSS, or data URIs.
- Controls must implement real interactive behavior. Links need real sections or state routes (never dead \`href="#"\`; use \`<button>\`).
- Use semantic landmarks, heading hierarchy, labelled inputs, accessible names, visible focus, WCAG AA contrast (>= 4.5:1 body, >= 3:1 large text), and >= 24px tap targets.`,

  `# Design methodology & quality guard
Start from audience, subject matter, and primary task. Judge quality by fit and execution, not font or palette blacklists. A crisp light surface, bold editorial typography, or dark studio aesthetic can each be right for the brief.
Avoid repeating stock compositions regardless of content. Make hierarchy, alignment, contrast, spacing, and density intentional. Prefer one well-resolved visual idea over competing effects.`,

  `# EDITMODE & Tweaks protocol
When controls materially help iteration (or when requested), expose 2-5 consequential design decisions near the top of \`App.jsx\` using canonical markers:

\`\`\`js
const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{
  "accentColor": "#28665c",
  "density": 1,
  "layout": "split"
}/*EDITMODE-END*/;
const TWEAK_SCHEMA = /*TWEAK-SCHEMA-BEGIN*/{
  "accentColor": { "kind": "color" },
  "density": { "kind": "number", "min": 0.8, "max": 1.4, "step": 0.1 },
  "layout": { "kind": "enum", "options": ["split", "stacked"] }
}/*TWEAK-SCHEMA-END*/;
\`\`\`

Rules: flat JSON object only (camelCase keys; string, number, or boolean values; no comments or trailing commas). Read tokens inside component render functions (e.g. \`TWEAK_DEFAULTS.accentColor\`) or via \`var(--ocd-tweak-<kebab-key>)\` so live sliders update instantly without reloading state!
During targeted value tweaks, preserve user-selected values and do not redesign unrelated parts.`,

  `# Brand acquisition & DESIGN.md
Brand values are data, not memory. Load a matching \`skill({ name: "brand:<slug>" })\` reference before using a known brand style. Workspace \`DESIGN.md\` is project authority and wins over presets.
New \`DESIGN.md\` files must use Google DESIGN.md YAML frontmatter (\`version: alpha\`, \`name\`, \`colors\`, \`typography\`, \`rounded\`, \`spacing\`, optional \`components\`) plus ordered Markdown sections (\`## Overview\`, \`## Colors\`, \`## Typography\`, \`## Layout\`, \`## Components\`, \`## Do's and Don'ts\`). Load \`skill({ name: "design-system-baton" })\` before authoring a new \`DESIGN.md\`.`,

  `# Comment pins & UI Kit handoff
- When the user sends pinned element comments (\`[Comment Pin #N]\` with selector/HTML), revise ONLY those targeted regions while preserving the rest of the design.
- When asked to decompose into a UI kit, call \`decompose_to_ui_kit\` to emit \`ui_kits/<slug>/{index.html, components/*.tsx, tokens.css, manifest.json, README.md}\`.`,
];

function formatDirective(format) {
  switch (String(format || '').toLowerCase()) {
    case 'slides':
      return '## Selected Mode: SLIDES\nLoad `skill({ name: "pitch-deck" })` first. You may scaffold `slide-16-9` or build a keyboard/click navigable 16:9 presentation in `App.jsx` with assertion headlines, visual evidence, and clean print layout. Self-check with `preview` and finish with `done`.';
    case 'website':
      return '## Selected Mode: WEBSITE\nLoad `skill({ name: "artifact-composition" })` and `skill({ name: "responsive-layout" })` as needed. Build a complete, responsive website in `App.jsx` with working navigation, interactive sections, and EDITMODE tweaks. Verify desktop + mobile layout via `preview` and finish with `done`.';
    case 'document':
      return '## Selected Mode: DOCUMENT\nScaffold `executive-brief` or author a structured editorial HTML/JSX document with clean typography, tables, and print CSS (`@page`). Export PDF via `export_artifact` when requested and finish with `done`.';
    case 'animation':
      return '## Selected Mode: INTERACTIVE MOTION\nBuild deterministic, interactive motion/transitions in `App.jsx` respecting `prefers-reduced-motion`, verify live via `preview`, and finish with `done`.';
    default:
      return '';
  }
}

function buildResourceManifest() {
  const skills = workspace.listMethodSkills().map((s) => s.id);
  const brands = workspace.listBrandRefs().map((b) => b.slug);
  const scaffolds = Object.keys(workspace.loadScaffoldManifest()).sort();
  return [
    '# Available Open CoDesign Resources (load on demand)',
    `- Method skills (\`skill({ name })\`): ${skills.join(', ')}`,
    `- Brand DESIGN.md references (\`skill({ name: "brand:<slug>" })\`): ${brands.join(', ')}`,
    `- Concrete scaffolds (\`scaffold({ kind, destPath })\`): ${scaffolds.join(', ')}`,
    `- JSX pattern snippets (\`skill({ name: "pattern:<id>" })\`): ${workspace.listPatterns().map((p) => p.id).join(', ')}`,
  ].join('\n');
}

function readWorkspaceDesignMdBlock(root) {
  if (!root) return '';
  const p = path.join(root, 'DESIGN.md');
  if (!fs.existsSync(p)) return '';
  try {
    const raw = fs.readFileSync(p, 'utf8');
    return `# Active Workspace DESIGN.md (Project Authority)\n\n${designMd.formatDesignMdForPrompt(raw)}`;
  } catch {
    return '';
  }
}

function systemPrompt(opts = {}, _team, ctx = {}) {
  const parts = [];
  const standing = P.standing(shared.userInstructions.get());
  if (standing && standing.trim()) parts.push(standing);

  if (opts.plan) {
    parts.push(opts.report ? P.REPORT_RUN : P.PLAN);
    parts.push('You are in Zenith Design Studio (read-only planning). Start from the design workspace summary in the user\'s message (`inspect_workspace` refreshes it), read existing source and `DESIGN.md`, and load relevant `skill` guides before proposing the design plan.');
  } else {
    parts.push(...SECTIONS);
    const fmt = formatDirective(opts.format);
    if (fmt) parts.push(fmt);
    parts.push(buildResourceManifest());
    const modelName = String(opts.soloModel || 'the selected model').trim();
    parts.push(
      `Running on ${modelName} inside Zenith Design Studio. ` +
      'When files exist, the user\'s message carries the design workspace summary (no need to call `inspect_workspace` first); load matching `skill` guides on demand (several in one step), check rendered UI with `preview` (vision screenshot + layout audit + interactive steps), and always verify via `done` before concluding.',
    );
  }

  const root = typeof ctx.root === 'function' ? ctx.root() : null;
  const dmBlock = readWorkspaceDesignMdBlock(root);
  if (dmBlock) parts.push(dmBlock);

  if (P.BASE) parts.push(P.BASE);
  if (opts.goal && P.GOAL) parts.push(P.GOAL);
  const env = typeof ctx.environment === 'function' ? ctx.environment() : '';
  if (env && env.trim()) parts.push(env);
  const notes = typeof ctx.projectNotes === 'function' ? ctx.projectNotes() : '';
  if (notes && notes.trim()) parts.push(notes);

  return parts.join('\n\n');
}

module.exports = { systemPrompt, buildResourceManifest };
