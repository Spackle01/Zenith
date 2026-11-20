'use strict';

// Writes of the user's data that never leave a half-written file: the text goes to a file beside the target and is renamed over it, so a
// crash, a killed process or a full disk leaves the old file whole. Eight modules each had their own copy of this (and several notes of
// the brain, the list of projects and the skills were written in place); this is the one.
//
// On Windows the rename can fail for a moment when another program has the target open (an indexer, a virus scanner, an editor that watches the
// vault): it is tried again a few times before it counts as a failure.

const fs = require('node:fs');
const path = require('node:path');

let seq = 0;
const sleepSync = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (e) { /* no waiting: the retry just comes sooner */ } };
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);

// Writes `data` (a string or a Buffer) to `file`, making its folder first. Throws what the file system throws; the target is then as it was.
function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '-' + (++seq) + '.tmp';
  try { fs.writeFileSync(tmp, data); }
  catch (e) { try { fs.rmSync(tmp, { force: true }); } catch (e2) { /* nothing to clean */ } throw e; }
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(tmp, file); return; }
    catch (e) {
      if (attempt < 5 && BUSY.has(e && e.code)) { sleepSync(20 * (attempt + 1)); continue; }
      try { fs.rmSync(tmp, { force: true }); } catch (e2) { /* nothing to clean */ }
      throw e;
    }
  }
}

const writeJson = (file, value, space = 2) => writeAtomic(file, JSON.stringify(value, null, space));

// A JSON object kept in a file and read through a cache keyed by the file's path and modification time: a path that changes (a test setting another userData) or an edit
// from outside is never answered from a stale copy, while the hot paths that ask many times skip the disk. `fileOf` is asked each time (the path may change);
// `onReload` runs when the data was read from disk, not when it came from the cache. A file that is missing, damaged or not an object is {}.
function jsonStore(fileOf, onReload) {
  let cache = null;
  const stamp = (f) => { try { return fs.statSync(f).mtimeMs; } catch (e) { return -1; } };
  return {
    load() {
      const f = fileOf();
      const mtimeMs = stamp(f);
      if (cache && cache.file === f && cache.mtimeMs === mtimeMs) return cache.data;
      let data = {};
      if (mtimeMs >= 0) {
        try { const parsed = JSON.parse(fs.readFileSync(f, 'utf8')); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed; } catch (e) { /* damaged: empty */ }
      }
      cache = { file: f, mtimeMs, data };
      if (onReload) onReload(data);
      return data;
    },
    save(data) {
      const f = fileOf();
      writeJson(f, data);
      cache = { file: f, mtimeMs: stamp(f), data };
    },
  };
}

module.exports = { writeAtomic, writeJson, jsonStore };
