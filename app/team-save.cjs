'use strict';

// Interrupted-team snapshots backed directly by Rust (`zenith-swarm::team_save`).

const path = require('node:path');
const rust = require('./rust-bridge.cjs');

let dir = null;
const last = new Map();

const where = () => {
  if (dir) return dir;
  try { dir = path.join(require('electron').app.getPath('userData'), 'team-snapshots'); } catch (e) { dir = null; }
  return dir;
};
function configure(folder) { dir = folder || null; last.clear(); }

function save(session, text, state, version) {
  const d = where();
  if (!d) return false;
  const body = String(text || '').trim().slice(0, 12000);
  const key = body + '\n' + (version || '');
  if ((last.get(session) || '') === key) return true;
  const made = typeof state === 'function' ? state() : state;
  const agents = Array.isArray(made) ? made : made && Array.isArray(made.agents) ? made.agents : [];
  const team = made && !Array.isArray(made) && made.team && typeof made.team === 'object' ? made.team : null;
  const ok = rust.callSync('swarm.team_save.save', { dir: d, session: String(session || ''), text: body, agents, team });
  if (ok) {
    if (!body) last.delete(session);
    else last.set(session, key);
  }
  return Boolean(ok);
}

function take(session) {
  const d = where();
  if (!d) return { text: '', agents: [], team: null };
  last.delete(session);
  return rust.callSync('swarm.team_save.take', { dir: d, session: String(session || '') });
}

module.exports = { configure, save, take };
