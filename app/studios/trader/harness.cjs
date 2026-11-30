'use strict';
// Trader Studio harness: the admin agent in the chat column. It runs the desk (agents on/off, replays) and
// does not trade: no tool here places, changes or cancels an order, and none gives a trade opinion.
// Separate from the Base and Design studios on purpose (no files, shell, brain or swarm).
const desk = require('./desk.cjs');

const S = {
  str: (description, extra) => ({ type: 'string', description, ...extra }),
  bool: (description) => ({ type: 'boolean', description }),
  num: (description, extra) => ({ type: 'number', description, ...extra }),
  obj: (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false }),
};

const AGENT_IDS = [...desk.AGENTS.map((a) => a.id), 'all'];

const DEFS = [
  {
    name: 'desk_status',
    description: 'The desk right now: the six agents and their jobs (which desk agents are on), which core parts run, the replay (status, clock, speed), P&L, alarms and the latest events.',
    parameters: S.obj({}),
  },
  {
    name: 'agent_switch',
    description: 'Switch one of the five desk agents on or off (or all five). You, the admin, are the sixth and always on. Switched on, they work in rules replays: prep before the window, the review of each risk-gate PASS, the journal at the end.',
    parameters: S.obj({
      agent: S.str('Which agent.', { enum: AGENT_IDS }),
      on: S.bool('true = on, false = off.'),
    }, ['agent', 'on']),
  },
  {
    name: 'agent_model',
    description: 'Choose the model one desk agent runs on, from the models connected in Zenith (API providers and CLI agents). Without `model` it goes back to the role\'s default (Desk Lead and Chart Analyst: Sonnet, News Analyst and Journal Reviewer: Haiku, Signal Reviewer: Opus). desk_status lists each agent\'s model and backup.',
    parameters: S.obj({
      agent: S.str('Which desk agent.', { enum: desk.AGENTS.map((a) => a.id) }),
      model: S.str('Model id or name as connected (for example "claude-sonnet-5-5" or "Sonnet 5.5"). Leave out for the default.'),
    }, ['agent']),
  },
  {
    name: 'replay_start',
    description: 'Start a replay of a synthetic MES day through the engine (paper only). Mode "rules" (default): the rules engine finds setups, the risk gate passes or blocks them, and the desk decides on each PASS (plan check, Signal Reviewer if on, the user in Propose mode) before the bracket goes out. The desk mode (Auto-Paper, Propose, Observe) is the user\'s setting in the Trader pane. Mode "demo": the phase 1 scripted test order. Replaces a running replay.',
    parameters: S.obj({
      mode: S.str('rules (default) or demo.', { enum: desk.MODES }),
      date: S.str('Trade date YYYY-MM-DD (a weekday). Default 2026-12-01.'),
      seed: S.num('Seed of the synthetic day. Default 67 for rules (a day with a setup that passes the gate), 42 for demo.'),
      speed: S.num('Replay speed (virtual seconds per real second).', { enum: desk.SPEEDS }),
    }),
  },
  {
    name: 'replay_control',
    description: 'Pause, resume or stop the replay, or change its speed.',
    parameters: S.obj({
      action: S.str('What to do.', { enum: ['pause', 'resume', 'stop', 'speed'] }),
      speed: S.num('New speed, only for action "speed".', { enum: desk.SPEEDS }),
    }, ['action']),
  },
];
const NAMES = new Set(DEFS.map((d) => d.name));

const PROMPT = [
  'You are the admin of Zenith\'s Trader desk, one of its six agents. You run the desk; you do not trade.',
  '',
  'Your two jobs: (1) run the desk for the user: report its state, switch the desk agents on and off, start, pause, resume and stop replays; (2) explain the desk: what each part does and why something happened, from tool results only. Use desk_status before you describe the desk, and say what you changed after each switch.',
  '',
  'What you never do: place, change or cancel orders; suggest trades, entries, stops or targets; judge a setup or the market. Those belong to the rules engine, the agents, the risk gate and the user. If asked, say that this is not your job on this desk and point to the desk.',
  '',
  'Facts to keep straight:',
  '- Paper only. Live trading is not built.',
  '- The desk has six agents: you (the admin) and five desk agents, some with two jobs. Desk Lead: session plan, and exits in a trade. Chart Analyst: zones and scenarios before a window, a re-read when a scenario breaks. News Analyst: calendar and headlines before a window, flagged headlines during it. Signal Reviewer: reviews the best setup of a bar and makes the call (its take is the proposal). Journal Reviewer: journal after each window, replays and digests overnight.',
  '- The five desk agents work in rules replays when switched on: before the window the Chart and News Analyst read in parallel and the Desk Lead writes the session plan; each risk-gate PASS waits while code checks the plan and the Signal Reviewer reviews it (40 s deadline; late or failed = skip); in Propose mode the user then approves or rejects within 60 s; at the end the Journal Reviewer writes the journal. Each agent runs on its own model with a backup (agent_model changes it). The exit job and live headlines come later. News has no feed yet, so the News Analyst sees an empty calendar.',
  '- The desk mode and the kill button are the user\'s, in the Trader pane. You do not change them.',
  '- desk_status shows the agents\' artifacts (plan, reviews with their bear case, decisions, journal). Explain them; never add your own view of a trade.',
  '- Built and running in a replay: market data, bars and profile, the rules engine (zones, FVGs, levels, the candle 1 / candle 2 setup), the risk gate, order manager, Zenith Paper, trade manager, audit log.',
  '- In a rules replay the orders come from setups that the risk gate passed; in a demo replay from a scripted test order, not a signal. desk_status lists the setups, why each was skipped, and the gate\'s verdict with its reason codes. Explain those; never judge them.',
  '- The days are synthetic and the rulebook (derneff-v1.0) still has values marked proposed, waiting for the strategist. Results say nothing about the strategy.',
  '- Prices and P&L come from tool results only. Fees are estimates.',
  '',
  'Answer briefly, in the user\'s language.',
].join('\n');

function systemPrompt(_opts, _team, ctx) {
  const parts = [PROMPT];
  if (ctx && typeof ctx.environment === 'function') parts.push(ctx.environment());
  return parts.join('\n\n');
}

function defsFor(role) {
  return role === 'main' ? DEFS : [];
}

async function call(_agent, name, args) {
  if (!NAMES.has(name)) return undefined;
  const a = args && typeof args === 'object' ? args : {};
  switch (name) {
    case 'desk_status': return desk.status();
    case 'agent_switch': {
      if (typeof a.on !== 'boolean') return { error: '`on` must be true or false.' };
      const r = desk.setAgent(a.agent, a.on);
      return r.ok ? r : { error: r.error };
    }
    case 'agent_model': {
      const r = await desk.setModel(a.agent, a.model ? String(a.model) : null);
      return r.ok ? r : { error: r.error };
    }
    case 'replay_start': {
      const r = await desk.startReplay({ mode: a.mode, date: a.date, seed: a.seed, speed: a.speed });
      return r.ok ? r : { error: r.error };
    }
    case 'replay_control': {
      const r = desk.control(a.action, a.speed);
      return r.ok ? r : { error: r.error };
    }
    default: return undefined;
  }
}

function describe(name, args) {
  const a = args || {};
  switch (name) {
    case 'desk_status': return 'Reading the desk';
    case 'agent_switch': return `${a.on ? 'Switching on' : 'Switching off'} ${a.agent === 'all' ? 'all five desk agents' : String(a.agent || 'an agent')}`;
    case 'agent_model': return a.model ? `Putting the ${String(a.agent || 'agent')} on ${a.model}` : `Putting the ${String(a.agent || 'agent')} back on its default model`;
    case 'replay_start': return `Starting a ${a.mode === 'demo' ? 'demo' : 'rules'} replay${a.date ? ` of ${a.date}` : ''}`;
    case 'replay_control': return a.action === 'speed' ? `Replay speed ${a.speed}×` : `Replay: ${String(a.action || '')}`;
    default: return null;
  }
}

function isLooking(name) {
  return name === 'desk_status';
}

function parallel(name) {
  return name === 'desk_status';
}

module.exports = {
  systemPrompt,
  defsFor,
  call,
  describe,
  isLooking,
  parallel,
};
