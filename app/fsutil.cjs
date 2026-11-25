'use strict';

// Atomic crash-safe file writes backed by Rust `zenith-core::fsutil` via `rust-bridge.cjs`.

const fs = require('node:fs');
const rust = require('./rust-bridge.cjs');

function writeAtomic(file, data) {
  if (Buffer.isBuffer(data)) {
    rust.callSync('core.write_atomic', { path: file, dataBase64: data.toString('base64') });
  } else {
    rust.callSync('core.write_atomic', { path: file, text: String(data) });
  }
}

const writeJson = (file, value, space = 2) => {
  rust.callSync('core.write_json', { path: file, value, pretty: space !== 0 });
};

function jsonStore(fileOf, onReload) {
  let cache = null;
  const stamp = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return -1; } };
  return {
    load() {
      const f = fileOf();
      const mtimeMs = stamp(f);
      if (cache && cache.file === f && cache.mtimeMs === mtimeMs) return cache.data;
      let data = {};
      if (mtimeMs >= 0) {
        try {
          const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed;
        } catch {}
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
