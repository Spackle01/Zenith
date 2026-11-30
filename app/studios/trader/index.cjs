'use strict';
const harness = require('./harness.cjs');
const backend = require('./backend.cjs');

module.exports = {
  id: 'trader',
  name: 'Trader',
  placeholder: false,
  tagline: 'A desk of five trading agents (paper only)',
  capabilities: {
    subagents: false,
    brain: false,
    incognito: false,
    stageOrb: false,
    managers: false,
    browser: false,
    files: false,
    componentsBoard: false,
    previewBoard: false,
    design: false,
  },
  harness,
  backend,
  systemPrompt: harness.systemPrompt,
  defsFor: harness.defsFor,
  call: harness.call,
  describe: harness.describe,
  isLooking: harness.isLooking,
  parallel: harness.parallel,
};
