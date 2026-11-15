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

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
const LEVEL_RE = /^(.+)-(low|medium|high|xhigh|max)$/;
const LABEL_LEVEL_RE = /\s*\((?:low|medium|high|xhigh|max)\)\s*$/i;
const SERVER = 'zenith';
const AGENT = 'zenith';

// `agy models` -> [{ id, name, efforts, slugs }]. A model offered at several levels becomes one entry (id = the
// slug without its level, efforts = the levels, slugs = level -> slug); a model offered at one level, or none, keeps
// its slug as id and has no efforts. The "Fetching available models..." line and anything else without a slug is skipped.
function parseModels(text) {
  const rows = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^(\S+)\t+(.+)$/.exec(line) || /^([a-z0-9][\w.-]*)\s{2,}(.+)$/i.exec(line);
    if (!m || !/^[a-z0-9][\w.-]*$/i.test(m[1])) continue;
    rows.push({ slug: m[1], label: m[2].trim() });
  }
  const groups = new Map();
  for (const r of rows) {
    const lm = LEVEL_RE.exec(r.slug);
    const base = lm ? lm[1] : r.slug;
    let g = groups.get(base);
    if (!g) { g = { base, rows: [], levels: {} }; groups.set(base, g); }
    g.rows.push(r);
    if (lm) g.levels[lm[2]] = r.slug;
  }
  const out = [];
  for (const g of groups.values()) {
    const levels = LEVELS.filter((l) => g.levels[l]);
    if (levels.length >= 2) {
      out.push({ id: g.base, name: g.rows[0].label.replace(LABEL_LEVEL_RE, '').trim() || g.base, efforts: levels, slugs: { ...g.levels } });
    } else {
      // one level (or none): the slug is the model, nothing to choose
      out.push({ id: g.rows[0].slug, name: g.rows[0].label, efforts: null, slugs: {} });
    }
  }
  return out;
}

// The slug to start for a model and an effort. A fixed model is its own slug. Otherwise the effort asked for, or the
// nearest lower level it offers, or (no effort given) medium, high, low in that order.
function slugFor(models, id, effort) {
  const m = (models || []).find((x) => x.id === id);
  if (!m) return LEVEL_RE.test(id) ? id : id + '-medium';
  if (!m.efforts) return m.id;
  const want = LEVELS.includes(effort) ? effort : null;
  let level = null;
  if (want) for (let i = LEVELS.indexOf(want); i >= 0 && !level; i--) if (m.slugs[LEVELS[i]]) level = LEVELS[i];
  if (!level) level = ['medium', 'high', 'low'].find((l) => m.slugs[l]) || m.efforts[0];
  return m.slugs[level];
}

// The agent file: a header Antigravity reads and the system prompt as its body.
function agentFile(system) {
  return '---\nname: ' + AGENT + '\ndescription: The Zenith agent\ntools: []\nmainAgent: true\nsubagent: false\n---\n# System Prompt\n' + String(system || '') + '\n';
}

// MCP config for the workspace: Zenith's tool bridge, every tool registered eager.
function mcpConfig(o) {
  const tools = {};
  for (const n of o.tools || []) tools[n] = { eager: true };
  return { mcpServers: { [SERVER]: { command: o.command, args: o.args, env: { ELECTRON_RUN_AS_NODE: '1' }, timeoutSeconds: o.timeoutSeconds || 1900, tools } } };
}

// Session-only settings: only Zenith's MCP tools may run without asking (a prompt cannot be answered headless).
const settings = () => ({ permissions: { allow: ['mcp(' + SERVER + '/*)'] } });

// One stdout line of --output-format stream-json -> a plain event, or null.
//   { type: 'init', conversation }
//   { type: 'text', step, text }          a piece of the answer (steps of one answer are numbered)
//   { type: 'end', step }                 the answer step is complete
//   { type: 'tool', name, state }         a tool step (state: ACTIVE | DONE)
//   { type: 'result', status, response, error, conversation, usage }
function parseLine(line) {
  let j;
  try { j = JSON.parse(line); } catch (e) { return null; }
  if (!j || typeof j !== 'object') return null;
  if (j.event === 'init') return { type: 'init', conversation: typeof j.conversation_id === 'string' ? j.conversation_id : '' };
  if (j.event === 'result' && j.result) {
    const r = j.result;
    return {
      type: 'result', status: String(r.status || ''), response: typeof r.response === 'string' ? r.response : '',
      error: typeof r.error === 'string' ? r.error : '', conversation: typeof r.conversation_id === 'string' ? r.conversation_id : '',
      usage: r.usage && typeof r.usage === 'object' ? r.usage : null,
    };
  }
  if (j.event === 'step_update' && j.step_update) {
    const s = j.step_update;
    if (s.step_type === 'agent_response') {
      const text = typeof s.text_delta === 'string' ? s.text_delta : '';
      return s.state === 'DONE' ? { type: 'text', step: s.step_index, text, done: true } : { type: 'text', step: s.step_index, text, done: false };
    }
    if (s.step_type === 'tool') return { type: 'tool', name: String(s.tool_name || (s.tool_info && s.tool_info.name) || ''), state: s.state };
  }
  return null;
}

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
