'use strict';

// A design system is a DESIGN.md: YAML front matter with the tokens (colors, typography, spacing, shadows, ...)
// and a body of sections (Overview, Colors, Typography, Layout, Components, Do's and Don'ts, ...).
// This module only reads that text (no Electron, no files), so the pane, the chat prompt and the agents'
// design tools all see a design system the same way:
//   parse(md)            { front, body }
//   outline(body)        the headings, in order
//   section(body, name)  the text of one section (and the ones inside it)
//   tokensCss(front)     the tokens as :root custom properties
//   brief(entry, md, n)  what goes into the prompt: tokens, the idea, and the do / don't, in at most n characters

let YAML = null;

function parse(md) {
  const text = String(md == null ? '' : md).replace(/^\uFEFF/, '');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { front: {}, body: text };
  let front = {};
  try {
    YAML ||= require('yaml');
    const v = YAML.parse(m[1]);
    if (v && typeof v === 'object') front = v;
  } catch (e) { front = {}; }
  return { front, body: text.slice(m[0].length) };
}

// Headings outside code fences: { level, title, start, end } with the offsets of the heading line.
function outline(body) {
  const text = String(body || '');
  const out = [];
  let fence = false, pos = 0;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    else if (!fence) {
      const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
      if (m) out.push({ level: m[1].length, title: m[2].replace(/[*_`]/g, '').trim(), start: pos });
    }
    pos += line.length + 1;
  }
  for (let i = 0; i < out.length; i++) out[i].end = i + 1 < out.length ? out[i + 1].start : text.length;
  return out;
}

// One section: the first heading whose title is, or else contains, the name; down to the next heading of the same
// or a higher level.
function section(body, name) {
  const want = String(name || '').toLowerCase().replace(/[*_`]/g, '').trim();
  if (!want) return null;
  const heads = outline(body);
  let at = heads.findIndex((h) => h.title.toLowerCase() === want);
  if (at < 0) at = heads.findIndex((h) => h.title.toLowerCase().includes(want));
  if (at < 0) return null;
  const level = heads[at].level;
  let end = String(body).length;
  for (let i = at + 1; i < heads.length; i++) if (heads[i].level <= level) { end = heads[i].start; break; }
  return String(body).slice(heads[at].start, end).trim();
}

// {colors.ink} in a token or a sentence is the variable --color-ink; {components.card} is just "card".
const GROUPS = { colors: 'color', color: 'color', shadows: 'shadow', shadow: 'shadow', spacing: 'space', rounded: 'radius', radii: 'radius' };
const ref = (v) => String(v).replace(/\{([a-z-]+)\.([\w-]+)\}/gi, (m, g, k) => (GROUPS[g.toLowerCase()] ? 'var(--' + GROUPS[g.toLowerCase()] + '-' + k + ')' : k));
const flat = (v) => (v && typeof v === 'object' ? Object.values(v).map(flat).join(' ') : String(v));
const isCss = (v) => (typeof v === 'string' || typeof v === 'number') && String(v).trim() !== '';

// The tokens as custom properties. Colours, spacing, radii and shadows are CSS values already; the typography
// tokens are listed as comments (a family, a size, a weight), since a font is set with several properties.
function tokensCss(front, opts) {
  const f = front && typeof front === 'object' ? front : {};
  const max = (opts && opts.max) || 60;
  const typeMax = (opts && opts.typeMax) || 99;
  const lines = [];
  const add = (map, prefix) => {
    if (!map || typeof map !== 'object') return;
    for (const [k, v] of Object.entries(map)) {
      if (!isCss(v) || /^description$/i.test(k)) continue;
      lines.push('  --' + prefix + '-' + String(k).replace(/[^\w-]+/g, '-') + ': ' + ref(v) + ';');
    }
  };
  add(f.colors, 'color');
  if (f.typography && typeof f.typography === 'object') {
    let shown = 0;
    for (const [k, t] of Object.entries(f.typography)) {
      if (!t || typeof t !== 'object' || shown >= typeMax) continue;
      shown++;
      const bits = [t.fontFamily, t.fontSize, t.fontWeight != null ? String(t.fontWeight) : '', t.lineHeight ? '/' + t.lineHeight : '', t.letterSpacing ? 'tracking ' + t.letterSpacing : ''].filter(Boolean);
      if (bits.length) lines.push('  /* type ' + k + ': ' + bits.join(' ') + ' */');
    }
  }
  add(f.rounded, 'radius');
  add(f.radii, 'radius');
  add(f.spacing, 'space');
  add(f.shadows, 'shadow');
  return ':root {\n' + lines.slice(0, max).join('\n') + '\n}';
}

const clean = (s) => String(s || '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

// The do's and don'ts of a document, as short lines.
function rules(body) {
  const sec = section(body, "do's and don'ts") || section(body, 'dos and donts') || section(body, "don'ts") || '';
  const out = { dos: [], donts: [] };
  if (!sec) return out;
  let mode = '';
  for (const raw of sec.split('\n')) {
    const h = /^#{2,6}\s+(.*)$/.exec(raw);
    if (h) { const t = h[1].toLowerCase(); mode = /^don.?t|avoid|never/.test(t) ? 'donts' : /^do\b|^do.?s\b|always/.test(t) ? 'dos' : mode; continue; }
    const b = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(raw);
    if (!b) continue;
    const text = ref(clean(b[1]));
    // "Do not use x" and "Don't use x" are don'ts; the lead-in is dropped because the list already says which it is
    const no = /^(don.?t|do not|never|avoid)\b\s*:?\s*/i;
    const lead = no.test(text) ? 'donts' : /^do\b/i.test(text) ? 'dos' : mode || 'dos';
    out[lead].push(text.replace(no, '').replace(/^do\b\s*:?\s*/i, ''));
  }
  return out;
}

// The text a prompt carries for a design system: tokens first, then the idea and the rules. The full document is one
// design_get away, so this stays short.
function brief(entry, md, limit) {
  const n = limit || 3800;
  const { front, body } = parse(md);
  const parts = [];
  const css = tokensCss(front, { max: 30, typeMax: 6 });
  parts.push('Tokens (put these in :root and use the variables, do not invent values):\n' + css);
  const overview = section(body, 'overview');
  const idea = overview ? clean(overview.replace(/^#+.*\n/, '')) : clean(front.description || (entry && entry.description) || '');
  if (idea) parts.push('The idea: ' + cut(idea, 650));
  const r = rules(body);
  if (r.dos.length) parts.push('Do:\n' + r.dos.slice(0, 6).map((l) => '- ' + cut(l, 170)).join('\n'));
  if (r.donts.length) parts.push("Don't:\n" + r.donts.slice(0, 6).map((l) => '- ' + cut(l, 170)).join('\n'));
  let text = parts.join('\n\n');
  // too long: drop what matters least, from the end
  while (text.length > n && parts.length > 2) { parts.pop(); text = parts.join('\n\n'); }
  if (text.length > n) text = text.slice(0, n - 1) + '…';
  return text;
}

module.exports = { parse, outline, section, tokensCss, rules, brief, flat };
