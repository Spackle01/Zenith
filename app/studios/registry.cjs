'use strict';
const path = require('node:path');
const base = require('./base/index.cjs'), design = require('./design/index.cjs'), trader = require('./trader/index.cjs');
const skillcreator = require('./skillcreator/index.cjs'), content = require('./content/index.cjs'), automation = require('./automation/index.cjs');
const STUDIOS = [base, design, skillcreator, trader, content, automation];
const BY_ID = new Map(STUDIOS.map((s) => [s.id, s]));

function list() { return STUDIOS; }
function get(id) { return BY_ID.get(String(id || '').trim().toLowerCase()) || base; }
function has(id) { return BY_ID.has(String(id || '').trim().toLowerCase()); }
function capabilities(id) { return { ...get(id).capabilities }; }
function rendererList() {
  return STUDIOS.map((s) => ({
    id: s.id,
    name: s.name,
    placeholder: Boolean(s.placeholder),
    tagline: s.tagline || '',
    capabilities: { ...s.capabilities },
  }));
}

function reload(id) {
  const key = String(id || '').trim().toLowerCase();
  if (!key || !BY_ID.has(key)) return { ok: false, error: `Unknown studio "${key}".` };
  const studioDir = path.resolve(__dirname, key) + path.sep;
  let cleared = 0;
  for (const k of Object.keys(require.cache)) {
    if (k.startsWith(studioDir)) {
      delete require.cache[k];
      cleared += 1;
    }
  }
  const fresh = require(`./${key}/index.cjs`);
  BY_ID.set(key, fresh);
  const idx = STUDIOS.findIndex((s) => s.id === key);
  if (idx >= 0) STUDIOS[idx] = fresh;
  return { ok: true, id: key, cleared, studio: fresh };
}

module.exports = {
  list,
  get,
  has,
  capabilities,
  rendererList,
  reload,
};
