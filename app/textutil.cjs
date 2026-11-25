'use strict';

// Text helpers backed by Zenith's Rust `zenith-core::textutil` engine via `rust-bridge.cjs`.

const fs = require('node:fs');
const rust = require('./rust-bridge.cjs');

const oneLine = (s, n) =>
  rust.callSync('core.one_line', n ? { text: String(s == null ? '' : s), maxChars: Number(n) } : { text: String(s == null ? '' : s) });

const clock = () => {
  const d = new Date();
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
};

const nameOf = (rel) => rust.callSync('core.name_of', { rel: String(rel) });
const lower = (s) => String(s == null ? '' : s).trim().toLowerCase();
const asList = (v) =>
  (typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [])
    .map((x) => x.trim())
    .filter(Boolean);
const slug = (s) => rust.callSync('core.slug', { text: String(s == null ? '' : s) });
const clip = (s, n) => rust.callSync('core.clip', { text: String(s == null ? '' : s), maxChars: Number(n) || 0 });
const squash = (s, n) => rust.callSync('core.squash', { text: String(s || ''), maxChars: Number(n) || 0 });
const lazy = (load) => {
  let value, loaded = false;
  return () => {
    if (!loaded) { value = load(); loaded = true; }
    return value;
  };
};
const shownVersion = (v) => rust.callSync('core.shown_version', { version: String(v || '') });
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

function decodeText(buf) {
  if (!Buffer.isBuffer(buf)) return null;
  return rust.callSync('core.decode_text', { bytesBase64: buf.toString('base64') });
}

module.exports = { oneLine, clip, squash, lazy, shownVersion, clock, nameOf, lower, asList, slug, isDir, decodeText };
