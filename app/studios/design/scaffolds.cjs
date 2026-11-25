'use strict';

// Design Studio Scaffolds backed by Rust `zenith-studios::scaffolds`.

const rust = require('../../rust-bridge.cjs');

const readActiveTokens = (root) => rust.callSync('studios.scaffolds.read_tokens', root ? { root } : {});
const buildSlidesScaffold = (opts = {}, root) => rust.callSync('studios.scaffolds.build', { template: 'slides', opts, ...(root ? { root } : {}) });
const buildAnimationScaffold = (opts = {}, root) => rust.callSync('studios.scaffolds.build', { template: 'animation', opts, ...(root ? { root } : {}) });
const buildWebsiteScaffold = (opts = {}, root) => rust.callSync('studios.scaffolds.build', { template: 'website', opts, ...(root ? { root } : {}) });
const buildDocumentScaffold = (opts = {}) => rust.callSync('studios.scaffolds.build', { template: 'document', opts });

module.exports = {
  readActiveTokens,
  buildSlidesScaffold,
  buildAnimationScaffold,
  buildWebsiteScaffold,
  buildDocumentScaffold,
};
