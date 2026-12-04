'use strict';
const harness = require('./harness.cjs');

module.exports = {
  id: 'trader',
  name: 'Trader',
  placeholder: false,
  tagline: 'A desk of five trading agents (paper only)',
  capabilities: {
    chat: false,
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
  backend: null,
  systemPrompt: harness.systemPrompt,
  defsFor: harness.defsFor,
  call: harness.call,
  describe: harness.describe,
  isLooking: harness.isLooking,
  parallel: harness.parallel,
};
