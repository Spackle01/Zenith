'use strict';
// Trader Studio — empty template harness.
// Separated from Base Studio and Design Studio so Trader can define its own
// system prompt, tools, and execution policy from scratch.

function systemPrompt(_opts, _team, _ctx) {
  return '';
}

function defsFor(_role, _opts, _baseCtx) {
  return [];
}

async function call(_agent, name, _args, _signal, _baseCtx) {
  return { error: `Trader studio harness is an empty template; tool "${String(name || '')}" is not implemented.` };
}

function describe(_name, _args) {
  return null;
}

function isLooking(_name, _args) {
  return false;
}

function parallel(_name, _args) {
  return false;
}

module.exports = {
  systemPrompt,
  defsFor,
  call,
  describe,
  isLooking,
  parallel,
};
