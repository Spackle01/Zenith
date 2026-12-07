'use strict';
/**
 * Lean Open CoDesign system prompt adapter backed by Rust `zenith_studios::codesign`.
 * Static instructions only (KV-cache friendly); resources are pre-routed per request via Jev
 * and queryable mid-turn via `smart_call`.
 */
const fs = require('node:fs');
const path = require('node:path');
const shared = require('../shared.cjs');
const rust = require('../../rust-bridge.cjs');
const workspace = require('./workspace.cjs');

const P = shared.prompts;

function buildResourceManifest() {
  return rust.callSync('studios.codesign.resource_manifest', { templatesDir: workspace.TEMPLATES_DIR });
}

function readWorkspaceDesignMdRaw(root) {
  if (!root) return null;
  const p = path.join(root, 'DESIGN.md');
  if (!fs.existsSync(p)) return null;
  try { return fs.readFileSync(p, 'utf8'); } catch { return null; }
}

function systemPrompt(opts = {}, _team, ctx = {}) {
  const parts = [];
  const standing = P.standing(shared.userInstructions.get());
  if (standing && standing.trim()) parts.push(standing);

  if (opts.plan) {
    parts.push(opts.report ? P.REPORT_RUN : P.PLAN);
  }
  const root = typeof ctx.root === 'function' ? ctx.root() : null;
  const designMd = readWorkspaceDesignMdRaw(root);
  parts.push(rust.callSync('studios.codesign.prompt', {
    plan: Boolean(opts.plan),
    report: Boolean(opts.report),
    format: String(opts.format || 'auto'),
    modelName: String(opts.soloModel || ''),
    ...(designMd ? { designMd } : {}),
  }));

  if (P.BASE) parts.push(P.BASE);
  if (opts.goal && P.GOAL) parts.push(P.GOAL);
  const env = typeof ctx.environment === 'function' ? ctx.environment() : '';
  if (env && env.trim()) parts.push(env);
  const notes = typeof ctx.projectNotes === 'function' ? ctx.projectNotes() : '';
  if (notes && notes.trim()) parts.push(notes);

  return parts.join('\n\n');
}

module.exports = { systemPrompt, buildResourceManifest };
