'use strict';

// What a restart would lose of a team. The agents of a job live in the memory of the program: when it is closed they are gone, and the lead of the next turn
// would start without knowing there had been a team. While a job runs, and when it ends, the team is written down in words (who, in what state, which files,
// what each reported); the next turn of the same conversation that finds the lead without its memory is handed that text once, and the file is removed.
// The work itself is on disk and in the brain as before; this is only the account of who was doing what.
//
//   save(session, text, state, version)   '' removes the file. `state` is { agents: [records of the agents themselves], team: the blueprint and board } or just the list of
//                                          agents; or a function that makes it, called only when something is written; the same text and version twice is not written again
//   take(session)         { text, agents, team }, once ({ text: '', agents: [], team: null } when there is none or it is old)

const fs = require('node:fs');
const path = require('node:path');
const { writeAtomic } = require('./fsutil.cjs');

const MAX_AGE_MS = 14 * 24 * 3600 * 1000;     // a team that old is not what the user means by "continue"
const MAX_FILES = 60;
let dir = null;
let pruned = false;
const last = new Map();                       // session -> the text written last

const where = () => {
  if (dir) return dir;
  try { dir = path.join(require('electron').app.getPath('userData'), 'team-snapshots'); } catch (e) { dir = null; }
  return dir;
};
// Tests (and anything else without the app) name the folder.
function configure(folder) { dir = folder || null; pruned = false; last.clear(); }
const fileOf = (session) => { const d = where(); return d && /^[\w-]{1,64}$/.test(String(session)) ? path.join(d, session + '.json') : null; };

// Old files and, beyond a number, the oldest of the rest: once a run.
function prune() {
  pruned = true;
  const d = where();
  if (!d) return;
  try {
    const files = fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => { const p = path.join(d, f); let t = 0; try { t = fs.statSync(p).mtimeMs; } catch (e) { /* gone */ } return { p, t }; }).sort((a, b) => b.t - a.t);
    files.forEach((f, i) => { if (i >= MAX_FILES - 1 || Date.now() - f.t > MAX_AGE_MS) { try { fs.rmSync(f.p, { force: true }); } catch (e) { /* in use: next run */ } } });
  } catch (e) { /* no folder yet */ }
}

const MAX_BYTES = 8 * 1024 * 1024;            // what is written for one conversation at most; beyond it the histories are left out
function save(session, text, state, version) {
  const file = fileOf(session);
  if (!file) return false;
  const body = String(text || '').trim().slice(0, 12000);
  const key = body + '\n' + (version || '');
  if ((last.get(session) || '') === key) return true;
  try {
    if (!body) { fs.rmSync(file, { force: true }); last.delete(session); return true; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!pruned) prune();
    const made = typeof state === 'function' ? state() : state;
    const list = Array.isArray(made) ? made : made && Array.isArray(made.agents) ? made.agents : [];
    const team = made && !Array.isArray(made) && made.team && typeof made.team === 'object' ? made.team : null;
    // The histories hold what the tools returned: what looks like a key is masked, as in the run log.
    let json = require('./renderer/secrets.js').mask(JSON.stringify({ at: Date.now(), text: body, agents: list, team }));
    if (json.length > MAX_BYTES) json = JSON.stringify({ at: Date.now(), text: body, agents: [], team: null });
    writeAtomic(file, json);
    last.set(session, key);
    return true;
  } catch (e) { return false; }                // the account of a team is not worth failing a turn over
}

function take(session) {
  const none = { text: '', agents: [], team: null };
  const file = fileOf(session);
  if (!file) return none;
  let rec = null;
  try { rec = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return none; }
  try { fs.rmSync(file, { force: true }); } catch (e) { /* the text is still given once */ }
  last.delete(session);
  return rec && typeof rec.text === 'string' && Date.now() - Number(rec.at) < MAX_AGE_MS ? { text: rec.text, agents: Array.isArray(rec.agents) ? rec.agents : [], team: rec.team && typeof rec.team === 'object' ? rec.team : null } : none;
}

module.exports = { configure, save, take };
