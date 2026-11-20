'use strict';

// Test helper: a test that makes a folder with fs.mkdtempSync in the system's temp folder under a "zenith-" name gets it removed when it is done.
// The tests used to leave them all behind (a run made over a hundred folders, some of 7 MB each; a development machine had 4,000 of them, more than half a
// gigabyte). Required first by each test file, it wraps fs.mkdtempSync once per process; nothing else about the tests changes.
//
//   - a test run by node: the folders go when the process ends (the "exit" event);
//   - a test run by Electron ends with app.exit(), which skips that event, and Chromium holds files in its user-data folder until the process is gone:
//     such a test calls cleanNow() just before app.exit(). What can be removed then is removed; what is still locked is left to a small detached
//     process that tries again after the app has exited.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const made = [];

function sweep(tries) {
  const left = [];
  for (const dir of made.splice(0).reverse()) {
    for (let i = 0; i < tries; i++) {
      try { fs.rmSync(dir, { recursive: true, force: true }); break; } catch (e) { if (i + 1 < tries) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * (i + 1)); }
    }
    if (fs.existsSync(dir)) left.push(dir);
  }
  return left;
}

function cleanNow() {
  const left = sweep(2);
  if (!left.length) return;
  const code = 'const fs=require("fs");setTimeout(()=>{for(const d of JSON.parse(process.argv[1])){for(let i=0;i<20;i++){try{fs.rmSync(d,{recursive:true,force:true});break}catch(e){Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,500)}}}},2500)';
  try {
    const child = require('node:child_process').spawn(process.execPath, ['-e', code, JSON.stringify(left)], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    child.unref();
  } catch (e) { /* the folders stay; nothing to be done */ }
}

if (!fs.mkdtempSync.zenithTmp) {
  const original = fs.mkdtempSync;
  const wrapped = function (prefix, ...rest) {
    const dir = original.call(this, prefix, ...rest);
    try {
      const parent = path.resolve(path.dirname(dir)).toLowerCase();
      if (parent === path.resolve(os.tmpdir()).toLowerCase() && path.basename(dir).startsWith('zenith-')) made.push(dir);
    } catch (e) { /* not worth failing a test for */ }
    return dir;
  };
  wrapped.zenithTmp = true;
  fs.mkdtempSync = wrapped;
  process.on('exit', () => { sweep(6); });
}

module.exports = { cleanNow };
