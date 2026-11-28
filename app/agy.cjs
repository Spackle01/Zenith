'use strict';
const rust = require('./rust-bridge.cjs'), LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'], SERVER = 'zenith', AGENT = 'zenith';
const parseModels = (text) => rust.callSync('codex.engine.agy_parse_models', { text: String(text || '') });
const slugFor = (models, id, effort) => rust.callSync('codex.engine.agy_slug_for', { models: Array.isArray(models) ? models : [], id, effort });
const agentFile = (system) => rust.callSync('codex.engine.agy_agent_file', { system: String(system || '') }), mcpConfig = (o) => rust.callSync('codex.engine.agy_mcp_config', o || {});
const settings = () => rust.callSync('codex.engine.agy_settings', {}), parseLine = (line) => rust.callSync('codex.engine.agy_parse_line', { line: String(line || '') });
function textFilter(emit) {
  let state = null;
  const run = (event) => {
    const result = rust.callSync('codex.engine.agy_filter_text', { state, event });
    state = result.state; for (const piece of result.pieces) emit(...piece);
  }; return { push: run, end: () => run() };
}
module.exports = { parseModels, slugFor, agentFile, mcpConfig, settings, parseLine, textFilter, LEVELS, SERVER, AGENT };
