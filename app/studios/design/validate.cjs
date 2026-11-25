'use strict';

// OpenDesign Compliance & Syntax Validation backed by Rust `zenith-studios::validate`.

const rust = require('../../rust-bridge.cjs');

const DESIGN_RULE_GROUPS = [
  { id: 'context', label: 'Context / Product', pattern: /context|product|overview|identity|purpose|direction/i },
  { id: 'color', label: 'Color / Palette', pattern: /colou?r|palette|tokens?/i },
  { id: 'typography', label: 'Typography / Type', pattern: /typography|type\b|fonts?/i },
  { id: 'spacing', label: 'Spacing / Layout', pattern: /spacing|layout|grid|radii|radius|scale/i },
  { id: 'components', label: 'Components', pattern: /components?|elements?|patterns?|kit/i },
  { id: 'motion', label: 'Motion / Interaction', pattern: /motion|interaction|animation|transition|states?/i },
  { id: 'voice', label: 'Voice / Brand', pattern: /voice|brand|tone|copy/i },
  { id: 'anti_pattern', label: 'Anti-patterns / Dos & Donts', pattern: /anti.?pattern|do.?s\s*(?:&|and)\s*don.?ts|avoid|rules?/i },
];

const MIN_DESIGN_MD_BYTES = 800;
const AI_DEFAULT_INDIGO = ['#6366f1', '#4f46e5', '#4338ca', '#3730a3', '#8b5cf6', '#7c3aed', '#a855f7'];

function validateDesignMd(source) {
  return rust.callSync('studios.validate.design_md', { source: String(source || '') });
}

function validateHtmlArtifact(source, opts = {}) {
  const requestedKind = opts && typeof opts.kind === 'string' ? opts.kind : 'auto';
  return rust.callSync('studios.validate.html', {
    html: String(source || ''),
    requestedKind,
  });
}

module.exports = {
  DESIGN_RULE_GROUPS,
  MIN_DESIGN_MD_BYTES,
  AI_DEFAULT_INDIGO,
  validateDesignMd,
  validateHtmlArtifact,
};
