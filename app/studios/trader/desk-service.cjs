'use strict';
// The desk as the app runs it: one runner per app run, off until the user turns it on in the Trader pane.
// Every agent runs on the desk model (roster DESK_MODEL: DeepSeek V4.1 Flash through OpenCode Go; max effort, the
// Signal Reviewer high), so
// the desk needs that provider connected in Settings. Observe mode only: nothing is sent to a broker.
// Status changes go to the renderer as 'trader:desk:changed'.

const harness = require('./harness.cjs');
const { createRunner } = require('./desk/runner.cjs');

const M = harness.roster.DESK_MODEL;
let runner = null, send = () => {}, timer = null, unsub = null;

const connected = () => { try { return require('../../providers.cjs').hasKey(M.provider); } catch (e) { return false; } };
const modelFor = (agentId) => (harness.roster.agent(agentId) && connected() ? { group: M.group, provider: M.provider, id: M.id, name: M.name } : null);

// The pictures code prepared for an order (chart snapshots) go into its first message, so the agent sees them in its
// first step; a model that cannot see gets a description instead.
async function firstMessage(caller, text, model) {
  const vision = require('../../vision.cjs');
  const shown = vision.take(caller);
  if (!shown.length) return text;
  try { if (await vision.sees(model)) return vision.compose(text, shown); } catch (e) {}
  let desc = '';
  try { desc = await vision.describe(shown, '', {}); } catch (e) {}
  return text + (desc ? '\n\n[Zenith: ' + desc + ']' : '\n\n[Zenith: the chart pictures could not be shown.]');
}

function get() {
  if (runner) return runner;
  const engine = require('../../engine.cjs');
  const effortFor = (agentId) => harness.roster.effortOf(harness.roster.agent(agentId));
  runner = createRunner({ harness, turn: engine.turn, registerCaller: engine.registerCaller, unregisterCaller: engine.unregisterCaller, modelFor, effortFor, firstMessage, log: () => {} });
  return runner;
}

// Coalesced status pushes while the desk works.
function changed() {
  if (timer) return;
  timer = setTimeout(() => { timer = null; try { send(status()); } catch (e) {} }, 400);
}

function start() {
  if (!connected()) return { ok: false, error: `Connect OpenCode Go in Settings: every desk agent runs on ${M.name}.`, status: status() };
  const r = get();
  if (!unsub) unsub = harness.desk().onChange(() => changed());
  r.start();
  changed();
  return { ok: true, status: status() };
}
function stop() {
  if (runner) runner.stop();
  if (unsub) { unsub(); unsub = null; }
  changed();
  return { ok: true, status: status() };
}
function status() {
  const v = runner ? runner.view() : { on: false, mode: 'observe', agents: harness.roster.AGENTS.map((a) => ({ id: a.id, busy: false, model: null })) };
  const own = harness.roster.AGENTS.filter((a) => harness.roster.effortOf(a) !== M.effort).map((a) => `${a.name} ${harness.roster.effortOf(a)}`);
  return { ...v, models: `${M.name} · ${M.effort}${own.length ? ` (${own.join(', ')})` : ''} (OpenCode Go)`, connected: connected() };
}

module.exports = { start, stop, status, setSender: (fn) => { send = typeof fn === 'function' ? fn : () => {}; } };
