'use strict';
const path = require('node:path'), rust = require('./rust-bridge.cjs');
let dir = null;
const last = new Map();
let seq = 0;   // every save and take, in the order made here (see saveAsync)
const where = () => {
  if (dir) return dir;
  try { dir = path.join(require('electron').app.getPath('userData'), 'team-snapshots'); } catch (e) { dir = null; }
  return dir;
};
function configure(folder) { dir = folder || null; last.clear(); }
function save(session, text, state, version) {
  const d = where();
  if (!d) return false;
  const body = String(text || '').trim().slice(0, 12000), key = body + '\n' + (version || '');
  if ((last.get(session) || '') === key) return true;
  const made = typeof state === 'function' ? state() : state, agents = Array.isArray(made) ? made : made && Array.isArray(made.agents) ? made.agents : [];
  const team = made && !Array.isArray(made) && made.team && typeof made.team === 'object' ? made.team : null;
  const ok = rust.callSync('swarm.team_save.save', { dir: d, session: String(session || ''), text: body, agents, team, seq: ++seq });
  if (ok) { if (!body) last.delete(session); else last.set(session, key); }
  return Boolean(ok);
}
function take(session) {
  const d = where();
  if (!d) return { text: '', agents: [], team: null }; last.delete(session); return rust.callSync('swarm.team_save.take', { dir: d, session: String(session || ''), seq: ++seq });
}
// The chat saves the team every few seconds while it works: the agents' histories are megabytes, so those
// saves go through the backend without the main thread waiting (~45 ms each before). Every save and take
// carries a number in the order they were made here; the backend drops a save older than one it already
// wrote or than a take, so a slow save never lands over a newer one (dispatch.rs team_save_turn).
function saveAsync(session, text, state, version) {
  const d = where();
  if (!d) return Promise.resolve(false);
  const body = String(text || '').trim().slice(0, 12000), key = body + '\n' + (version || '');
  if ((last.get(session) || '') === key) return Promise.resolve(true);
  // state() starts its exports now, so what is saved is the team as it is at this call
  const made = typeof state === 'function' ? state() : state, n = ++seq;
  if (body) last.set(session, key); else last.delete(session);
  return (async () => {
    const got = await Promise.resolve(made && !Array.isArray(made) ? made.agents : made);
    const agents = Array.isArray(got) ? got : [], team = made && !Array.isArray(made) && made.team && typeof made.team === 'object' ? made.team : null;
    const ok = Boolean(await rust.call('swarm.team_save.save', { dir: d, session: String(session || ''), text: body, agents, team, seq: n }));
    if (!ok && last.get(session) === key) last.delete(session);
    return ok;
  })().catch(() => { if (last.get(session) === key) last.delete(session); return false; });
}
module.exports = { configure, save, take, saveAsync };
