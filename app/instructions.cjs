'use strict';
const { app } = require('electron');
const fs = require('node:fs'), path = require('node:path');
const { writeAtomic } = require('./fsutil.cjs');
const MAX_CHARS = 8000;
let text = null;
const listeners = new Set(), file = () => path.join(app.getPath('userData'), 'instructions.md'), clean = (value) => String(value == null ? '' : value).replace(/\r\n?/g, '\n').slice(0, MAX_CHARS);
function get() {
  if (text === null) { try { text = clean(fs.readFileSync(file(), 'utf8')); } catch (e) { text = ''; } }
  return text;
}
function set(value) {
  const next = clean(value);
  if (next === get()) return false; text = next;
  try { writeAtomic(file(), next); } catch (e) { /* kept in memory; written with the next change */ }
  for (const fn of [...listeners]) { try { fn(next); } catch (e) { /* a listener never blocks a save */ } }
  return true;
}
module.exports = { get, set, MAX_CHARS, onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
