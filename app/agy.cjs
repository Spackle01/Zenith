'use strict';

// Antigravity CLI (`agy`, Google) as a subscription model provider: the parts that need no Electron.
//
// What was found out about the real program (v1.5.9, checked by running it):
// - `agy models` prints one `slug<TAB>Display Name (Level)` line per model the account may use. The level is part
//   of the slug (gemini-4-argon-low / -medium / -high); a model without a level (the Orchestrator) is one slug.
// - `agy --input-format stream-json --output-format stream-json` reads one `{"event":"user","message":{"content":…}}`
//   line per turn from stdin (no command-line length limit) and prints init / step_update / result events.
//   `--conversation <id>` resumes an earlier conversation, also from another folder.
// - There is no system-prompt flag. A custom agent file `<workspace>/.agents/agents/<name>.md` (YAML header and a
//   Markdown body that is the system prompt) selected with `--agent` replaces it, and `tools: []` leaves the agent
//   without shell, file, browser and subagent tools, so the only tools it has are Zenith's.
// - MCP servers load from `<workspace>/.agents/mcp_config.json`. A tool is only described to the model when it
//   is registered `eager` (otherwise it has to read a schema file, which this agent cannot); `eager` tools are
//   named mcp_<server>_<tool> and take their real argument names.
// - `--settings '<json>'` is session-only: `permissions.allow: ["mcp(zenith/*)"]` lets those tools run unattended.
// - Answers sometimes begin with a stray "[N] " marker of the harness; it is cut off.

const rust = require('./rust-bridge.cjs');
const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
const SERVER = 'zenith';
const AGENT = 'zenith';

const parseModels = (text) => rust.callSync('codex.engine.agy_parse_models', { text: String(text || '') });
const slugFor = (models, id, effort) => rust.callSync('codex.engine.agy_slug_for', { models: Array.isArray(models) ? models : [], id, effort });
const agentFile = (system) => rust.callSync('codex.engine.agy_agent_file', { system: String(system || '') });
const mcpConfig = (o) => rust.callSync('codex.engine.agy_mcp_config', o || {});
const settings = () => rust.callSync('codex.engine.agy_settings', {});
const parseLine = (line) => rust.callSync('codex.engine.agy_parse_line', { line: String(line || '') });

// The answer arrives in pieces; the harness sometimes starts one with "[N] ". This keeps the first few characters
// of each answer step back until the marker can be told apart, and gives out the rest as it comes.
// emit(text, step) is called for every piece that is part of the answer.
function textFilter(emit) {
  let step = null, head = '', open = false;
  const flush = () => {
    if (!open) return;
    open = false;
    const t = head.replace(/^\[N\]\s*/, '');
    head = '';
    if (t) emit(t, step);
  };
  return {
    push(ev) {
      if (ev.step !== step) { flush(); step = ev.step; head = ''; open = true; }
      if (open) {
        head += ev.text;
        if (head.length >= 4 || ev.done) flush();
      } else if (ev.text) emit(ev.text, step);
      if (ev.done) { flush(); step = null; }
    },
    end() { flush(); step = null; },
  };
}

module.exports = { parseModels, slugFor, agentFile, mcpConfig, settings, parseLine, textFilter, LEVELS, SERVER, AGENT };
