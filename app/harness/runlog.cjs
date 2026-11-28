'use strict';
const { app } = require('electron');
const fs = require('node:fs'), path = require('node:path'), secrets = require('../renderer/secrets.js'), MAX = 4 * 1024 * 1024;
let file = null, size = 0;
function open() {
  if (file) return file;
  const dir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(dir, { recursive: true }); file = path.join(dir, 'swarm.log');
  try { size = fs.statSync(file).size; } catch (e) { size = 0; }
  return file;
}
function log(type, data) {
  try {
    const f = open(), line = secrets.mask(JSON.stringify({ t: new Date().toISOString(), type, ...(data || {}) })) + '\n';
    if (size + line.length > MAX) {
      try { fs.renameSync(f, f + '.1'); } catch (e) {}
      size = 0;
    }
    size += line.length; fs.appendFile(f, line, () => {});
  } catch (e) {}
}
module.exports = { log };
