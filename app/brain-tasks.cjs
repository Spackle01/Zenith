'use strict';
const brain = require('./brain.cjs'), rust = require('./rust-bridge.cjs');
const { clock } = require('./textutil.cjs');
const FOLDER = 'Tasks', state = { brain: '', master: null, byAgent: new Map(), fileOwner: new Map(), alive: () => true, aliveFromSwarm: false, resolve: null, hook: () => {} };
const snapState = () => ({ brain: state.brain, master: state.master, byAgent: Object.fromEntries(state.byAgent), fileOwner: Object.fromEntries(state.fileOwner) });
const applyState = (next) => { if (!next) return; state.master = next.master || null; state.byAgent = new Map(Object.entries(next.byAgent || {})); state.fileOwner = new Map(Object.entries(next.fileOwner || {})); };
function collectResolves(cmd, opts) {
  if (typeof state.resolve !== 'function' || (cmd !== 'act' && cmd !== 'plan') || !opts) return {};
  const out = {}, refs = [...(cmd === 'act' && opts.owner ? [String(opts.owner)] : []), ...(Array.isArray(opts.items) ? opts.items : []).filter((i) => i && i.owner).map((i) => String(i.owner))];
  for (const r of refs) { const v = r && state.resolve(r); if (v) out[r.toLowerCase()] = v; }
  return out;
}
function runOp(cmd, payload, optsOrArgs) {
  const root = brain.root() || '', selected = typeof brain._selected === 'function' ? brain._selected() : '', aliveMap = {}, resolveMap = collectResolves(cmd, optsOrArgs);
  for (;;) {
    const res = rust.callSync('knowledge.tasks.run', { cmd, projectRoot: root, selected, state: snapState(), clock: clock(), aliveMap, aliveFromSwarm: state.aliveFromSwarm, resolveMap, ...(payload || {}) });
    if (res && res.result && Array.isArray(res.result.needAlive) && res.result.needAlive.length) { for (const id of res.result.needAlive) aliveMap[id] = Boolean(state.alive(id)); continue; }
    applyState(res && res.state);
    if (res && Array.isArray(res.events)) { for (const ev of res.events) { if (ev && ev.type === 'changed' && ev.ref && typeof brain._taskWrote === 'function') brain._taskWrote(ev.ref); state.hook(ev); } }
    return res ? res.result : null;
  }
}
module.exports = {
  FOLDER,
  setBrain: (name) => { state.brain = String(name || ''); },
  setHook: (fn) => { state.hook = typeof fn === 'function' ? fn : () => {}; },
  // aliveFromSwarm: the backend answers from the swarm's own agents, so whether an owner still works costs no trip back
  setAgents: (o) => { if (o && typeof o.alive === 'function') { state.alive = o.alive; state.aliveFromSwarm = Boolean(o.aliveFromSwarm); } if (o && typeof o.resolve === 'function') state.resolve = o.resolve; },
  forget: (agent) => state.byAgent.delete(agent),
  reset: () => { state.master = null; state.byAgent.clear(); state.fileOwner.clear(); },
  parseDoc: (body) => rust.callSync('knowledge.tasks.parse_doc', { body: String(body || '') }),
  serialize: (doc, log) => rust.callSync('knowledge.tasks.serialize_doc', { doc, ...(log ? { log } : {}), clock: clock() }),
  progress: (items) => rust.callSync('knowledge.tasks.progress', { items: items || [] }),
  ready: (items) => runOp('ready', { items: items || [] }),
  startJob: (opts) => runOp('startJob', { opts: opts || {} }),
  forWorker: (manager, w) => runOp('forWorker', { manager: String(manager || ''), worker: w || {} }),
  begin: (agent) => runOp('begin', { agent: String(agent || '') }),
  finish: (agent, status, report) => runOp('finish', { agent: String(agent || ''), status: String(status || ''), report: String(report || '') }),
  resumed: (agent) => runOp('resumed', { agent: String(agent || '') }),
  openFor: (agent) => ((runOp('openFor', { agent: String(agent || '') }) || {}).items || []),
  freeFor: (agent) => runOp('freeFor', { agent: String(agent || '') }),
  // Open items, free work and to-dos of these agents (free work and to-dos of main too) in one call.
  views: (agents) => runOp('views', { agents: (agents || []).map(String) }),
  todosOf: (agent) => runOp('todosOf', { agent: String(agent || '') }),
  digest: (opts) => runOp('digest', { solo: Boolean(opts && opts.solo) }),
  brief: (agent) => runOp('brief', { agent: String(agent || '') }),
  read: (agent, args) => runOp('read', { agent: String(agent || 'main'), args: args || {} }),
  plan: (agent, args) => runOp('plan', { agent: String(agent || 'main'), args: args || {} }, args),
  act: (agent, args) => runOp('act', { agent: String(agent || 'main'), args: args || {} }, args),
  fileOf: (agent) => state.byAgent.get(agent) || (agent === 'main' ? state.master : null) || null,
  find: (ref, b) => runOp('find', { ref: String(ref || ''), ...(b ? { brainOverride: String(b) } : {}) }),
  brainName: () => runOp('brainName', {}),
  uniqueName: (b, wanted, taken) => {
    const n = runOp('uniqueName', { brainOverride: String(b || ''), wanted: String(wanted || ''), ...(taken ? { taken: [...taken] } : {}) });
    if (taken && n) taken.add(String(n).toLowerCase()); return n;
  },
};
