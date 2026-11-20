'use strict';

// Run log: one JSON line per swarm event (userData/logs/swarm.log), so a slow or tangled run can be
// read back afterwards: who was started on what, how long each agent took, who told whom what.
// Kept small: it rolls over to swarm.log.1 at 4 MB.

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const secrets = require('../renderer/secrets.js');

const MAX = 4 * 1024 * 1024;
let file = null, size = 0;

function open() {
  if (file) return file;
  const dir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(dir, { recursive: true });
  file = path.join(dir, 'swarm.log');
  try { size = fs.statSync(file).size; } catch (e) { size = 0; }
  return file;
}

function log(type, data) {
  try {
    const f = open();
    // The log keeps what was asked and who did what, not the keys a user pasted into a request (renderer/secrets.js).
    const line = secrets.mask(JSON.stringify({ t: new Date().toISOString(), type, ...(data || {}) })) + '\n';
    if (size + line.length > MAX) {
      try { fs.renameSync(f, f + '.1'); } catch (e) {}
      size = 0;
    }
    size += line.length;
    fs.appendFile(f, line, () => {});
  } catch (e) {}
}

module.exports = { log };
