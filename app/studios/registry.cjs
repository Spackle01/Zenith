'use strict';
const base = require('./base/index.cjs'), design = require('./design/index.cjs'), trader = require('./trader/index.cjs');
const skillcreator = require('./skillcreator/index.cjs'), content = require('./content/index.cjs'), automation = require('./automation/index.cjs');
const STUDIOS = [base, design, skillcreator, trader, content, automation], BY_ID = new Map(STUDIOS.map((s) => [s.id, s]));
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
module.exports = {
  list,
  get,
  has,
  capabilities,
  rendererList,
};
