'use strict';
const harness = require('./harness.cjs');
const backend = require('./backend.cjs');
const engine = require('./engine.cjs');
const desk = require('./desk.cjs');

module.exports = {
  id: 'trader',
  name: 'Trader',
  placeholder: false,
  tagline: 'Paper trading desk: rules engine, risk gate and five desk agents in replays',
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
  engine,
  desk,
  systemPrompt: harness.systemPrompt,
  defsFor: harness.defsFor,
  call: harness.call,
  describe: harness.describe,
  isLooking: harness.isLooking,
  parallel: harness.parallel,
};
