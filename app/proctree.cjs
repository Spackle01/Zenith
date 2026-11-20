'use strict';

// Stopping a program that was started here together with everything it started in turn: taskkill /T on Windows (a signal does not reach its children there),
// a signal elsewhere. Five places had their own copy of this, and four of them would also "stop" a program that had already ended. That is not harmless: a process id
// is given to the next program that starts, and taskkill /F on an id that has changed hands stops that program (and its children), whatever it is. A child that has ended
// (an exit code or a signal is recorded) is left alone.

const { spawn } = require('node:child_process');

const alive = (child) => Boolean(child && child.pid != null && child.exitCode === null && child.signalCode === null);

// Returns the taskkill process on Windows (so that a caller may wait for it), null otherwise or when there was nothing to stop.
function killTree(child, options) {
  if (!alive(child)) return null;
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.on('error', () => { try { child.kill(); } catch (e) { /* gone */ } });
      return killer;
    } catch (e) { /* taskkill is not there: the child alone */ }
  }
  try { child.kill((options && options.signal) || 'SIGTERM'); } catch (e) { /* gone */ }
  return null;
}

module.exports = { killTree, alive };
