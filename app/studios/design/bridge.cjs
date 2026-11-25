'use strict';

// Design Studio preview bridge injector served by Rust `zenith-studios::bridge`.

const rust = require('../../rust-bridge.cjs');

module.exports = {
  injectPreviewBridge: (html) => rust.callSync('studios.bridge.inject', { html: String(html || '') }),
};
