'use strict';
const rust = require('../../rust-bridge.cjs'), generateLadder = (baseHex) => rust.callSync('studios.brand.generate_ladder', { baseHex: String(baseHex || '#2563eb') });
const contrastRatio = (a, b) => rust.callSync('studios.brand.contrast_ratio', { a: String(a || '#000000'), b: String(b || '#ffffff') });
const scrapeCssAndHtml = (html, baseUrl) => rust.callSync('studios.brand.scrape', { src: String(html || ''), baseUrl: String(baseUrl || '') });
const buildSeed = (input) => rust.callSync('studios.brand.generate_system', { opts: { ...(input && typeof input === 'object' ? input : {}), write: false }, fetchedHtml: '' }).seed;
const buildVariablesCss = (seed) => rust.callSync('studios.brand.build_variables_css', { seed });
const buildDesignMd = (seed, cssText) => rust.callSync('studios.brand.build_design_md', { seed, cssText: String(cssText || '') });
const buildKitHtml = (seed, cssText) => rust.callSync('studios.brand.build_kit_html', { seed, cssText: String(cssText || '') });
async function generateBrandSystem(opts = {}, root) {
  let fetchedHtml = '';
  if (opts.url && /^https?:\/\//i.test(String(opts.url))) {
    try {
      const res = await fetch(String(opts.url), { signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'ZenithDesignStudio/1.0' } });
      if (res.ok) fetchedHtml = await res.text();
    } catch {}
  }
  return rust.callSync('studios.brand.generate_system', { opts: opts || {}, fetchedHtml, ...(root ? { root: String(root) } : {}) });
}
module.exports = { generateLadder, contrastRatio, scrapeCssAndHtml, buildSeed, buildVariablesCss, buildDesignMd, buildKitHtml, generateBrandSystem };
