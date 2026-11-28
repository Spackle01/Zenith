'use strict';
const fs = require('node:fs'), path = require('node:path'), brain = require('./brain.cjs'), rust = require('./rust-bridge.cjs');
function ensure() {
  const root = brain.root();
  if (!root) return { ok: false, error: 'No project is open.' };
  let name = brain.resolveName('');
  let created = false;
  if (!name) {
    const made = brain.createBrain(brain.brainName(path.basename(root)) || 'Main', {
      purpose: 'What the agents of ' + (path.basename(root) || 'this project') + ' know and are doing: decisions, how-tos, gotchas and the task lists (Tasks/) the team works from.',
    }); if (!made.ok) return { ok: false, error: made.error }; name = made.id; created = true;
  }
  brain.ensureKindGroups(name);
  const seeded = [], rootDir = path.join(brain.brainsRoot(), name), marker = path.join(rootDir, '.zenith', 'seeded.json');
  if (!fs.existsSync(marker) && brain.list(name).count <= 1) {
    const notes = rust.callSync('knowledge.brain.seed_notes', { root, today: new Date().toISOString().slice(0, 10) });
    if (Array.isArray(notes) && notes.length) {
      for (const n of notes) {
        const r = brain.write({ brain: name, path: n.path, body: n.body, summary: n.summary, autoLink: true, bookkeeping: true });
        if (r.ok) seeded.push(n.path);
      }
      try { fs.mkdirSync(path.dirname(marker), { recursive: true }); fs.writeFileSync(marker, JSON.stringify({ at: new Date().toISOString(), notes: seeded }) + '\n'); } catch (e) { /* the seed is simply tried again next time */ }
    }
  }
  return { ok: true, brain: name, created, seeded };
}
module.exports = { ensure };
