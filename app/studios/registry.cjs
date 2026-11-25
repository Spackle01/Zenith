'use strict';

// Master Studio Registry: ordered list of every Studio in Zenith.
// Each entry owns its own capabilities, harness routing, system prompt, tools, and skills directory.

const base = require('./base/index.cjs');
const design = require('./design/index.cjs');
const content = require('./content/index.cjs');
const studio3d = require('./studio3d/index.cjs');
const trader = require('./trader/index.cjs');
const automation = require('./automation/index.cjs');

const STUDIOS = [base, design, content, studio3d, trader, automation];
const BY_ID = new Map(STUDIOS.map((s) => [s.id, s]));

function list() {
  return STUDIOS;
}

function get(id) {
  return BY_ID.get(String(id || '').trim().toLowerCase()) || base;
}

function has(id) {
  return BY_ID.has(String(id || '').trim().toLowerCase());
}

function capabilities(id) {
  return { ...get(id).capabilities };
}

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
