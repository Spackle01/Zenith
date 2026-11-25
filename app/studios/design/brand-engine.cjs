'use strict';

// OpenDesign Brand Engine backed by Rust `zenith-studios::brand_engine`.

const fs = require('node:fs');
const path = require('node:path');
const rust = require('../../rust-bridge.cjs');

const generateLadder = (baseHex) => rust.callSync('studios.brand.generate_ladder', { baseHex: String(baseHex || '#2563eb') });
const contrastRatio = (a, b) => rust.callSync('studios.brand.contrast_ratio', { a: String(a || '#000000'), b: String(b || '#ffffff') });
const scrapeCssAndHtml = (html, baseUrl) => rust.callSync('studios.brand.scrape', { src: String(html || ''), baseUrl: String(baseUrl || '') });

function buildSeed(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const colors = Array.isArray(raw.colors) ? raw.colors.filter((c) => /^#[0-9a-f]{3,6}$/i.test(String(c))) : [];
  const fonts = Array.isArray(raw.fonts) ? raw.fonts.filter(Boolean) : [];
  const seed = rust.callSync('studios.brand.build_seed', {
    name: String(raw.name || ''),
    tagline: String(raw.tagline || raw.description || ''),
    url: String(raw.url || ''),
    colors,
    fonts,
    ...(raw.accent ? { accent: String(raw.accent) } : {}),
    ...(raw.background ? { background: String(raw.background) } : {}),
    ...(raw.foreground ? { foreground: String(raw.foreground) } : {}),
    ...(raw.scheme ? { scheme: String(raw.scheme) } : {}),
    ...(Number.isFinite(Number(raw.radius)) ? { radius: Number(raw.radius) } : {}),
    ...(Number.isFinite(Number(raw.spaceUnit)) ? { spaceUnit: Number(raw.spaceUnit) } : {}),
  });
  if (raw.surface) seed.colorSurface = String(raw.surface);
  if (raw.muted) seed.colorMuted = String(raw.muted);
  if (raw.border) seed.colorBorder = String(raw.border);
  if (raw.fontDisplay && !fonts[0]) seed.fontDisplay = String(raw.fontDisplay);
  if (raw.fontBody && !fonts[1] && !fonts[0]) seed.fontBody = String(raw.fontBody);
  if (raw.fontMono) seed.fontMono = String(raw.fontMono);
  return seed;
}

const buildVariablesCss = (seed) => rust.callSync('studios.brand.build_variables_css', { seed });
const buildDesignMd = (seed, cssText) => rust.callSync('studios.brand.build_design_md', { seed, cssText: String(cssText || '') });
const buildKitHtml = (seed, cssText) => rust.callSync('studios.brand.build_kit_html', { seed, cssText: String(cssText || '') });

async function generateBrandSystem(opts = {}, root) {
  let scraped = {};
  if (opts.url && /^https?:\/\//i.test(String(opts.url))) {
    try {
      const res = await fetch(String(opts.url), { signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'ZenithDesignStudio/1.0' } });
      if (res.ok) scraped = scrapeCssAndHtml(await res.text(), String(opts.url));
    } catch {}
  }
  if (opts.css || opts.html) {
    const extra = scrapeCssAndHtml((opts.html || '') + '\n' + (opts.css || ''), opts.url || '');
    scraped = {
      ...scraped,
      colors: [...(scraped.colors || []), ...(extra.colors || [])],
      fonts: [...(scraped.fonts || []), ...(extra.fonts || [])],
      title: scraped.title || extra.title,
      description: scraped.description || extra.description,
    };
  }
  const seed = buildSeed({
    name: opts.name || scraped.title || 'Custom Design System',
    tagline: opts.tagline || opts.description || scraped.description,
    url: opts.url || '',
    colors: [...(Array.isArray(opts.colors) ? opts.colors : []), ...(scraped.colors || [])],
    fonts: [...(Array.isArray(opts.fonts) ? opts.fonts : []), ...(scraped.fonts || [])],
    accent: opts.accent,
    background: opts.background,
    foreground: opts.foreground,
    scheme: opts.scheme,
    radius: opts.radius,
    spaceUnit: opts.spaceUnit,
  });
  const variablesCss = buildVariablesCss(seed);
  const designMd = buildDesignMd(seed, variablesCss);
  const kitHtml = buildKitHtml(seed, variablesCss);
  const tokensJson = rust.callSync('studios.brand.build_tokens_json', { seed });
  const written = [];
  if (root && opts.write !== false) {
    const dirRel = String(opts.outDir || ('design/' + seed.slug)).replace(/^[\\/]+/, '');
    const outAbs = path.resolve(root, dirRel);
    if (outAbs.toLowerCase().startsWith(path.resolve(root).toLowerCase())) {
      fs.mkdirSync(outAbs, { recursive: true });
      for (const [f, content] of [['DESIGN.md', designMd], ['variables.css', variablesCss], ['tokens.json', tokensJson], ['kit.html', kitHtml]]) {
        fs.writeFileSync(path.join(outAbs, f), content, 'utf8');
        written.push(dirRel.replace(/\\/g, '/') + '/' + f);
      }
    }
  }
  return { ok: true, seed, files: written, variablesCss, designMd, kitHtml, tokensJson };
}

module.exports = { generateLadder, contrastRatio, scrapeCssAndHtml, buildSeed, buildVariablesCss, buildDesignMd, buildKitHtml, generateBrandSystem };
