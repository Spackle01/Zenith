'use strict';
/**
 * Google DESIGN.md parser, validator, serializer, and CSS token extractor.
 * Exact port of packages/shared/src/design-md.ts + packages/core/src/brand/.
 */
const { parse: parseYaml, stringify: stringifyYaml } = require('yaml');

const FRONTMATTER_MAX_CHARS = 64 * 1024;
const BODY_PROMPT_MAX_CHARS = 2200;

const FRONTMATTER_FIELDS = [
  'version', 'name', 'description', 'colors', 'typography', 'rounded', 'spacing', 'components',
];
const ALLOWED_TOP_LEVEL = new Set(FRONTMATTER_FIELDS);
const TYPOGRAPHY_KEYS = new Set([
  'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'fontFeature', 'fontVariation',
]);
const COMPONENT_KEYS = new Set([
  'backgroundColor', 'textColor', 'typography', 'rounded', 'padding', 'size', 'height', 'width',
]);
const KNOWN_SECTION_ORDER = [
  'Overview', 'Colors', 'Typography', 'Layout', 'Elevation & Depth', 'Shapes', 'Components', "Do's and Don'ts",
];
const SECTION_ALIASES = new Map([
  ['Brand & Style', 'Overview'],
  ['Layout & Spacing', 'Layout'],
  ['Elevation', 'Elevation & Depth'],
]);
const KNOWN_SECTION_INDEX = new Map(KNOWN_SECTION_ORDER.map((h, i) => [h, i]));

const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const canonicalHeading = (h) => SECTION_ALIASES.get(h) || h;

function frontmatterBlock(raw) {
  const normalized = String(raw || '').replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    throw new Error('DESIGN.md must start with YAML frontmatter delimited by ---');
  }
  const end = normalized.indexOf('\n---', 4);
  if (end < 0) throw new Error('DESIGN.md frontmatter closing --- delimiter is missing');
  const afterEnd = normalized[end + 4] === '\n' ? end + 5 : end + 4;
  const frontmatterText = normalized.slice(4, end);
  if (frontmatterText.length > FRONTMATTER_MAX_CHARS) {
    throw new Error('DESIGN.md YAML frontmatter exceeds 64KB');
  }
  return { frontmatterText, body: normalized.slice(afterEnd).trim() };
}

function parseBodySections(body) {
  const sections = [];
  const matches = [...String(body || '').matchAll(/^##\s+(.+?)\s*$/gm)];
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    const next = matches[i + 1];
    const heading = (match[1] || '').trim();
    const start = match.index + match[0].length;
    const end = next ? next.index : body.length;
    sections.push({ heading, content: body.slice(start, end).trim() });
  }
  return sections;
}

function parseDesignMd(raw) {
  const { frontmatterText, body } = frontmatterBlock(raw);
  const parsed = parseYaml(frontmatterText);
  if (!isRecord(parsed)) throw new Error('DESIGN.md frontmatter must be a YAML object');
  return { frontmatter: parsed, frontmatterText, body, bodySections: parseBodySections(body) };
}

function errFinding(path, message) {
  return { severity: 'error', path, message };
}

function validateDimension(findings, value, p) {
  if (value === 0 || value === '0') return;
  if (typeof value !== 'string' || !/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:px|em|rem)$/.test(value)) {
    findings.push(errFinding(p, 'Expected 0 or a dimension with px, em, or rem unit, e.g. "8px" or "0.02em"'));
  }
}

function validateDimensionOrNumber(findings, value, p) {
  if (typeof value === 'number' && Number.isFinite(value)) return;
  validateDimension(findings, value, p);
}

function validateDesignMd(raw) {
  const findings = [];
  let doc;
  try {
    doc = parseDesignMd(raw);
  } catch (err) {
    return [errFinding('frontmatter', err && err.message ? err.message : String(err))];
  }
  for (const key of Object.keys(doc.frontmatter)) {
    if (!ALLOWED_TOP_LEVEL.has(key)) {
      const hint = key === 'radius'
        ? 'Prefer "rounded" for portable corner-radius tokens'
        : key === 'shadows'
          ? 'Describe shadows in the Markdown "Elevation & Depth" section'
          : 'Prefer supported token groups for portable design data';
      findings.push({ severity: 'warning', path: key, message: `Unknown top-level field "${key}" preserved as extension; ${hint}.` });
    }
  }
  if (typeof doc.frontmatter.name !== 'string' || !doc.frontmatter.name.trim()) {
    findings.push(errFinding('name', 'name is required'));
  }
  if ('version' in doc.frontmatter && typeof doc.frontmatter.version !== 'string') {
    findings.push(errFinding('version', 'version must be a string'));
  }
  if ('description' in doc.frontmatter && typeof doc.frontmatter.description !== 'string') {
    findings.push(errFinding('description', 'description must be a string'));
  }
  if ('colors' in doc.frontmatter) {
    if (!isRecord(doc.frontmatter.colors)) {
      findings.push(errFinding('colors', 'colors must be a map of token names to hex colors'));
    } else {
      for (const [name, color] of Object.entries(doc.frontmatter.colors)) {
        if (typeof color !== 'string' || !/^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/.test(color)) {
          findings.push(errFinding(`colors.${name}`, 'Color tokens must be sRGB hex values'));
        }
      }
    }
  }
  if ('typography' in doc.frontmatter) {
    if (!isRecord(doc.frontmatter.typography)) {
      findings.push(errFinding('typography', 'typography must be a map of token names to typography objects'));
    } else {
      for (const [tokenName, rawToken] of Object.entries(doc.frontmatter.typography)) {
        if (!isRecord(rawToken)) {
          findings.push(errFinding(`typography.${tokenName}`, 'Typography token must be an object, e.g. { fontFamily: "system-ui", fontSize: "16px" }'));
          continue;
        }
        for (const k of Object.keys(rawToken)) {
          if (!TYPOGRAPHY_KEYS.has(k)) findings.push(errFinding(`typography.${tokenName}.${k}`, 'Unknown typography property'));
        }
        if (typeof rawToken.fontFamily !== 'string' || !rawToken.fontFamily.trim()) {
          findings.push(errFinding(`typography.${tokenName}.fontFamily`, 'fontFamily is required'));
        }
        if ('fontSize' in rawToken) validateDimension(findings, rawToken.fontSize, `typography.${tokenName}.fontSize`);
        if ('fontWeight' in rawToken && (typeof rawToken.fontWeight !== 'number' || !Number.isFinite(rawToken.fontWeight))) {
          findings.push(errFinding(`typography.${tokenName}.fontWeight`, 'fontWeight must be a number'));
        }
        if ('lineHeight' in rawToken) validateDimensionOrNumber(findings, rawToken.lineHeight, `typography.${tokenName}.lineHeight`);
        if ('letterSpacing' in rawToken) validateDimension(findings, rawToken.letterSpacing, `typography.${tokenName}.letterSpacing`);
      }
    }
  }
  if ('rounded' in doc.frontmatter) {
    if (!isRecord(doc.frontmatter.rounded)) findings.push(errFinding('rounded', 'rounded must be a map'));
    else for (const [k, v] of Object.entries(doc.frontmatter.rounded)) validateDimension(findings, v, `rounded.${k}`);
  }
  if ('spacing' in doc.frontmatter) {
    if (!isRecord(doc.frontmatter.spacing)) findings.push(errFinding('spacing', 'spacing must be a map'));
    else for (const [k, v] of Object.entries(doc.frontmatter.spacing)) validateDimensionOrNumber(findings, v, `spacing.${k}`);
  }
  if ('components' in doc.frontmatter) {
    if (!isRecord(doc.frontmatter.components)) {
      findings.push(errFinding('components', 'components must be a map'));
    } else {
      for (const [compName, comp] of Object.entries(doc.frontmatter.components)) {
        if (!isRecord(comp)) {
          findings.push(errFinding(`components.${compName}`, 'Component token group must be an object'));
          continue;
        }
        for (const [prop, val] of Object.entries(comp)) {
          if (!COMPONENT_KEYS.has(prop) && typeof val === 'string') {
            findings.push({ severity: 'warning', path: `components.${compName}.${prop}`, message: 'Unknown component property preserved as extension.' });
          }
          if (typeof val !== 'string') {
            findings.push(errFinding(`components.${compName}.${prop}`, 'Expected a string or token reference'));
          }
        }
      }
    }
  }
  const seen = new Set();
  let lastKnown = -1;
  for (const s of doc.bodySections) {
    const canon = canonicalHeading(s.heading);
    const idx = KNOWN_SECTION_INDEX.get(canon);
    if (idx === undefined) continue;
    if (seen.has(canon)) {
      findings.push(errFinding(`body.${canon}`, `Duplicate DESIGN.md section "${canon}"`));
      continue;
    }
    seen.add(canon);
    if (idx < lastKnown) findings.push(errFinding(`body.${canon}`, `Section "${canon}" appears out of order`));
    lastKnown = Math.max(lastKnown, idx);
  }
  return findings;
}

function orderedSections(sections) {
  const known = [], unknown = [];
  for (const s of sections || []) {
    const canon = canonicalHeading(s.heading);
    if (KNOWN_SECTION_INDEX.has(canon)) known.push({ ...s, heading: canon });
    else unknown.push(s);
  }
  known.sort((a, b) => (KNOWN_SECTION_INDEX.get(a.heading) ?? 99) - (KNOWN_SECTION_INDEX.get(b.heading) ?? 99));
  return [...known, ...unknown];
}

function serializeDesignMd({ frontmatter, sections = [] }) {
  const fields = {};
  for (const k of FRONTMATTER_FIELDS) {
    if (frontmatter && frontmatter[k] !== undefined) fields[k] = frontmatter[k];
  }
  const fm = stringifyYaml(fields, { lineWidth: 0 }).trimEnd();
  const body = orderedSections(sections).map((s) => `## ${s.heading}\n\n${s.content}`.trimEnd()).join('\n\n');
  return body ? `---\n${fm}\n---\n\n${body}\n` : `---\n${fm}\n---\n`;
}

function formatDesignMdForPrompt(raw) {
  try {
    const doc = parseDesignMd(raw);
    const rendered = doc.bodySections.length
      ? orderedSections(doc.bodySections).map((s) => `## ${s.heading}\n\n${s.content}`.trimEnd()).join('\n\n')
      : doc.body;
    const body = rendered.length > BODY_PROMPT_MAX_CHARS
      ? `${rendered.slice(0, BODY_PROMPT_MAX_CHARS).trimEnd()}\n\n[DESIGN.md body truncated to ${BODY_PROMPT_MAX_CHARS} chars]`
      : rendered;
    return `---\n${doc.frontmatterText.trimEnd()}\n---\n\n${body}`;
  } catch {
    const s = String(raw || '');
    return s.length > 3000 ? s.slice(0, 3000) + '\n[truncated]' : s;
  }
}

function extractSummaryFromDesignMd(raw) {
  const findings = validateDesignMd(raw);
  const errors = findings.filter((f) => f.severity === 'error');
  const warnings = findings.filter((f) => f.severity === 'warning');
  let name = '', description = '', colors = [], fonts = [];
  try {
    const doc = parseDesignMd(raw);
    name = String(doc.frontmatter.name || '');
    description = String(doc.frontmatter.description || '');
    if (isRecord(doc.frontmatter.colors)) {
      colors = Object.values(doc.frontmatter.colors).filter((v) => typeof v === 'string' && /^#[0-9a-f]{3,6}$/i.test(v)).slice(0, 8);
    }
    if (isRecord(doc.frontmatter.typography)) {
      fonts = [...new Set(Object.values(doc.frontmatter.typography).map((t) => t && t.fontFamily).filter((v) => typeof v === 'string'))].slice(0, 5);
    }
  } catch {
    const hexes = String(raw || '').match(/#[0-9a-fA-F]{6}\b/g) || [];
    colors = [...new Set(hexes.map((h) => h.toLowerCase()))].slice(0, 8);
  }
  return { ok: errors.length === 0, name, description, colors, fonts, errors, warnings };
}

function extractFromCssVars(cssText) {
  const vars = {};
  const re = /--([a-zA-Z0-9_-]+)\s*:\s*([^;}{]+);/g;
  let m;
  while ((m = re.exec(String(cssText || ''))) !== null) {
    vars[m[1]] = m[2].trim();
  }
  return vars;
}

module.exports = {
  parseDesignMd,
  validateDesignMd,
  serializeDesignMd,
  formatDesignMdForPrompt,
  extractSummaryFromDesignMd,
  extractFromCssVars,
};
