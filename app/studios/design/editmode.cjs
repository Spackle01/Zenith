'use strict';
/**
 * Open CoDesign EDITMODE + TWEAK-SCHEMA source protocol.
 * Exact port of packages/shared/src/editmode.ts & tweak-source.ts.
 */
const fs = require('node:fs');

function compactMarkerName(value) {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch.trim().length !== 0) out += ch;
  }
  return out;
}

function findMarker(source, marker, from = 0) {
  let start = source.indexOf('/*', from);
  while (start >= 0) {
    const end = source.indexOf('*/', start + 2);
    if (end < 0) return null;
    if (compactMarkerName(source.slice(start + 2, end)) === marker) {
      return { start, end: end + 2 };
    }
    start = source.indexOf('/*', end + 2);
  }
  return null;
}

function findMarkerBlock(source, kind) {
  const begin = findMarker(source, `${kind}-BEGIN`);
  if (!begin) return null;
  const end = findMarker(source, `${kind}-END`, begin.end);
  if (!end) return null;
  return {
    start: begin.start,
    end: end.end,
    innerStart: begin.end,
    innerEnd: end.start,
    inner: source.slice(begin.end, end.start),
  };
}

function replaceMarkerBlock(source, kind, replacement) {
  const block = findMarkerBlock(source, kind);
  if (!block) return source;
  return `${source.slice(0, block.start)}/*${kind}-BEGIN*/${replacement}/*${kind}-END*/${source.slice(block.end)}`;
}

function parseEditmodeBlock(source) {
  const src = String(source || '');
  const block = findMarkerBlock(src, 'EDITMODE');
  if (!block) return null;
  const raw = block.inner.trim();
  if (!raw.length) return { tokens: {}, raw, source: 'marked' };
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`EDITMODE block contains invalid JSON: ${err.message}`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('EDITMODE block must contain a JSON object');
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
      throw new Error(`EDITMODE token "${key}" must be a string, number, or boolean`);
    }
  }
  return { tokens: parsed, raw, source: 'marked' };
}

function replaceEditmodeBlock(source, newTokens) {
  const json = JSON.stringify(newTokens, null, 2);
  return replaceMarkerBlock(String(source || ''), 'EDITMODE', json);
}

function parseLegacyStringLiteral(raw) {
  if (raw.length < 2) return null;
  const quote = raw[0];
  if ((quote !== '"' && quote !== "'") || raw[raw.length - 1] !== quote) return null;
  if (quote === '"') {
    try { return JSON.parse(raw); } catch { return null; }
  }
  return raw.slice(1, -1).replace(/\\'/g, "'").replace(/\\\\/g, '\\');
}

function parseLegacyPrimitive(raw) {
  const text = raw.trim();
  const s = parseLegacyStringLiteral(text);
  if (s !== null) return s;
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return Number(text);
  return null;
}

function parseLegacyKey(raw) {
  const text = raw.trim();
  const quoted = parseLegacyStringLiteral(text);
  if (quoted !== null && quoted.trim().length > 0) return quoted;
  return /^[A-Za-z_$][\w$]*$/.test(text) ? text : null;
}

function parseLegacyEditmodeObject(raw) {
  const text = raw.trim();
  if (!text.startsWith('{') || !text.endsWith('}')) return null;
  const body = text.slice(1, -1).trim();
  if (!body.length) return {};
  const tokens = {};
  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (!line.length) continue;
    const entry = line.endsWith(',') ? line.slice(0, -1).trimEnd() : line;
    const colon = entry.indexOf(':');
    if (colon <= 0) return null;
    const key = parseLegacyKey(entry.slice(0, colon));
    if (key === null) return null;
    const value = parseLegacyPrimitive(entry.slice(colon + 1));
    if (value === null) return null;
    tokens[key] = value;
  }
  return tokens;
}

function normalizeLegacyEditmodeBlock(source) {
  const src = String(source || '');
  const block = findMarkerBlock(src, 'EDITMODE');
  if (!block) return null;
  const raw = block.inner.trim();
  if (!raw.length) return null;
  try {
    JSON.parse(raw);
    return null;
  } catch {}
  const tokens = parseLegacyEditmodeObject(raw);
  if (tokens === null) return null;
  return replaceMarkerBlock(src, 'EDITMODE', JSON.stringify(tokens, null, 2));
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function validateSchemaEntry(value) {
  if (!isPlainObject(value)) return null;
  const kind = value.kind;
  if (kind === 'color' || kind === 'boolean') return { kind };
  if (kind === 'number') {
    const out = { kind: 'number' };
    for (const k of ['min', 'max', 'step']) {
      if (Object.prototype.hasOwnProperty.call(value, k)) {
        if (typeof value[k] !== 'number' || !Number.isFinite(value[k])) return null;
        out[k] = value[k];
      }
    }
    if (Object.prototype.hasOwnProperty.call(value, 'unit')) {
      if (typeof value.unit !== 'string') return null;
      out.unit = value.unit;
    }
    return out;
  }
  if (kind === 'enum') {
    if (!Array.isArray(value.options) || !value.options.length || !value.options.every((o) => typeof o === 'string')) {
      return null;
    }
    return { kind: 'enum', options: value.options.slice() };
  }
  if (kind === 'string') {
    const out = { kind: 'string' };
    if (Object.prototype.hasOwnProperty.call(value, 'placeholder')) {
      if (typeof value.placeholder !== 'string') return null;
      out.placeholder = value.placeholder;
    }
    return out;
  }
  return null;
}

function parseTweakSchema(source) {
  const src = String(source || '');
  const block = findMarkerBlock(src, 'TWEAK-SCHEMA');
  if (!block) return null;
  const raw = block.inner.trim();
  if (!raw.length) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`TWEAK_SCHEMA block contains invalid JSON: ${err.message}`);
  }
  if (!isPlainObject(parsed)) throw new Error('TWEAK_SCHEMA block must contain a JSON object');
  const out = {};
  for (const [key, entry] of Object.entries(parsed)) {
    const valid = validateSchemaEntry(entry);
    if (!valid) throw new Error(`TWEAK_SCHEMA entry "${key}" is invalid`);
    out[key] = valid;
  }
  return out;
}

function replaceTweakSchema(source, schema) {
  const src = String(source || '');
  const json = JSON.stringify(schema, null, 2);
  if (findMarkerBlock(src, 'TWEAK-SCHEMA')) {
    return replaceMarkerBlock(src, 'TWEAK-SCHEMA', json);
  }
  const marked = findMarkerBlock(src, 'EDITMODE');
  if (marked) {
    const semi = src.indexOf(';', marked.end);
    const insertAt = semi >= 0 ? semi + 1 : marked.end;
    const block = `\nconst TWEAK_SCHEMA = /*TWEAK-SCHEMA-BEGIN*/${json}/*TWEAK-SCHEMA-END*/;`;
    return `${src.slice(0, insertAt)}${block}${src.slice(insertAt)}`;
  }
  return src;
}

function inferControlForToken(key, value, schemaEntry) {
  if (schemaEntry) return schemaEntry;
  if (typeof value === 'boolean') return { kind: 'boolean' };
  if (typeof value === 'number') {
    const abs = Math.abs(value);
    const isFloat = !Number.isInteger(value);
    const min = value < 0 ? Math.floor(value * 2) : 0;
    const max = abs <= 2 ? (isFloat ? 3 : 4) : abs <= 24 ? 48 : abs <= 100 ? 120 : Math.ceil(abs * 2);
    const step = isFloat ? 0.05 : 1;
    return { kind: 'number', min, max, step };
  }
  if (typeof value === 'string' && /^#[0-9a-f]{3,8}$/i.test(value.trim())) {
    return { kind: 'color' };
  }
  return { kind: 'string' };
}

function inspectTweakSource(source) {
  const src = String(source || '');
  try {
    const block = parseEditmodeBlock(src);
    const schema = parseTweakSchema(src);
    if (!schema && /\/\*\s*TWEAK-SCHEMA-(?:BEGIN|END)\s*\*\//.test(src)) {
      return { status: 'invalid', block: null, schema: null, controls: [], error: 'TWEAK_SCHEMA requires matching BEGIN and END markers.' };
    }
    if (!block) {
      if (/\/\*\s*EDITMODE-(?:BEGIN|END)\s*\*\//.test(src)) {
        return { status: 'invalid', block: null, schema: null, controls: [], error: 'EDITMODE requires matching BEGIN and END markers.' };
      }
      return { status: 'missing', block: null, schema, controls: [] };
    }
    const controls = [];
    for (const [key, value] of Object.entries(block.tokens)) {
      const entry = schema && schema[key] ? schema[key] : null;
      if (entry) {
        const expectedType = entry.kind === 'number' ? 'number' : entry.kind === 'boolean' ? 'boolean' : 'string';
        if (
          typeof value !== expectedType ||
          (entry.kind === 'enum' && !entry.options.includes(String(value))) ||
          (entry.kind === 'number' && typeof value === 'number' && (
            !Number.isFinite(value) ||
            value < (entry.min ?? -Infinity) ||
            value > (entry.max ?? Infinity) ||
            (entry.step ?? 1) <= 0
          ))
        ) {
          return {
            status: 'invalid',
            block: null,
            schema: null,
            controls: [],
            error: `Tweak "${key}" does not match its declared control type, options, or range.`,
          };
        }
      }
      controls.push({ key, value, ...inferControlForToken(key, value, entry) });
    }
    return {
      status: controls.length > 0 ? 'ready' : 'empty',
      block,
      schema,
      controls,
    };
  } catch (err) {
    return {
      status: 'invalid',
      block: null,
      schema: null,
      controls: [],
      error: err && err.message ? err.message : String(err),
    };
  }
}

function applyTweakPatchToFile(absPath, patchTokens) {
  if (!absPath || !fs.existsSync(absPath)) return { ok: false, error: 'Source file not found.' };
  const raw = fs.readFileSync(absPath, 'utf8');
  const state = inspectTweakSource(raw);
  if (state.status !== 'ready' && state.status !== 'empty') {
    return { ok: false, error: state.error || 'No valid EDITMODE block found in source file.' };
  }
  const next = { ...state.block.tokens };
  const patch = patchTokens && typeof patchTokens === 'object' ? patchTokens : {};
  for (const [key, val] of Object.entries(patch)) {
    if (!Object.prototype.hasOwnProperty.call(next, key)) continue;
    const orig = next[key];
    if (typeof orig === 'number') {
      const n = Number(val);
      if (Number.isFinite(n)) next[key] = n;
    } else if (typeof orig === 'boolean') {
      next[key] = Boolean(val);
    } else if (typeof val === 'string') {
      next[key] = val;
    }
  }
  const updated = replaceEditmodeBlock(raw, next);
  const verify = inspectTweakSource(updated);
  if (verify.status === 'invalid') {
    return { ok: false, error: verify.error || 'Updated tweaks failed validation.' };
  }
  fs.writeFileSync(absPath, updated, 'utf8');
  return { ok: true, tokens: next, controls: verify.controls };
}

module.exports = {
  parseEditmodeBlock,
  replaceEditmodeBlock,
  normalizeLegacyEditmodeBlock,
  parseTweakSchema,
  replaceTweakSchema,
  inspectTweakSource,
  applyTweakPatchToFile,
};
