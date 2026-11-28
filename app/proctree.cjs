'use strict';
const { spawn } = require('node:child_process');
const alive = (child) => Boolean(child && child.pid != null && child.exitCode === null && child.signalCode === null);
function killTree(child, options) {
  if (!alive(child)) return null;
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.on('error', () => { try { child.kill(); } catch (e) { /* gone */ } }); return killer;
    } catch (e) { /* taskkill is not there: the child alone */ }
  }
  try { child.kill((options && options.signal) || 'SIGTERM'); } catch (e) { /* gone */ }
  return null;
}
module.exports = { killTree, alive };
