'use strict';
const rust = require('../../rust-bridge.cjs');
module.exports = { injectPreviewBridge: (html) => rust.callSync('studios.bridge.inject', { html: String(html || '') }), };
