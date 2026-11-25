'use strict';

// Team / board / subagent / blueprint / news tool declarations served by Rust `zenith-harness::defs`.

const library = require('./library.cjs');
const news = require('../news.cjs');
const rust = require('../rust-bridge.cjs');

function forRole(role, opts = {}) {
  return rust.callSync('harness.defs.declared_for_role', {
    role: String(role || ''),
    delegate: Boolean(opts.delegate),
    architect: Boolean(opts.architect),
    early: Boolean(opts.early),
    coach: Boolean(opts.coach),
    brainTalk: opts.brainTalk === true,
    presetIds: library.presets().map((p) => p.id),
    newsTemplates: news.TEMPLATES,
    newsTones: news.TONES,
  });
}

module.exports = { forRole };
