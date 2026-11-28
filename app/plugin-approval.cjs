'use strict';
const rust = require('./rust-bridge.cjs'), describe = (info) => rust.callSync('plugins.approval.describe', { info: info && typeof info === 'object' ? info : {} });
module.exports = { describe };
