'use strict';
const harness = require('./harness.cjs');
const backend = require('./backend.cjs');

module.exports = {
  id: 'content',
  name: 'Content Studio',
  placeholder: false,
  tagline: 'Empty Content studio template',
  capabilities: {
    subagents: false,
    brain: false,
    incognito: false,
    stageOrb: false,
    managers: false,
    docs: false,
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
