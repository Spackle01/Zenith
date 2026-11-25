'use strict';

// DESIGN.md parser, heading outliner, CSS custom property emitter & prompt brief backed by Rust `zenith-studios::design_docs`.

const rust = require('./rust-bridge.cjs');

const flat = (v) => (v && typeof v === 'object' ? Object.values(v).map(flat).join(' ') : String(v));
const parse = (md) => rust.callSync('studios.docs.parse', { md: String(md == null ? '' : md) });
const outline = (body) => rust.callSync('studios.docs.outline', { body: String(body || '') });
const section = (body, name) => rust.callSync('studios.docs.section', { body: String(body || ''), name: String(name || '') });
const tokensCss = (front, opts) => rust.callSync('studios.docs.tokens_css', {
  front: front && typeof front === 'object' ? front : {},
  max: (opts && opts.max) || 60,
  typeMax: (opts && opts.typeMax) || 99,
});
const rules = (body) => rust.callSync('studios.docs.rules', { body: String(body || '') });
const brief = (entry, md, limit) => rust.callSync('studios.docs.brief', {
  entryDescription: String((entry && entry.description) || ''),
  md: String(md || ''),
  limit: Number(limit) || 3800,
});

module.exports = { parse, outline, section, tokensCss, rules, brief, flat };
