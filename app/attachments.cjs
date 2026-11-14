'use strict';

// Files the user attaches to a message (a button, a paste, a drop). They are saved as they are into the project,
// in .zenith/attachments, so that every agent can reach them by an ordinary path: read a text file, copy a
// logo into the page, look at a picture with view_image. Without a project they go to the app's own folder.
// What a message carries is a list of { path, name }; the chat checks each path again before it uses it.

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const vision = require('./vision.cjs');

const MAX_FILE = 25 * 1024 * 1024;
const MAX_PER_MESSAGE = 8;
const NOT_ALLOWED = /\.(exe|dll|bat|cmd|ps1|msi|lnk|scr|com|vbs|jar|sys)$/i;   // nothing here is ever run, but nobody needs these either

const dir = (root) => (root ? path.join(root, '.zenith', 'attachments') : path.join(app.getPath('userData'), 'attachments'));
const within = (base, abs) => {
  const fold = process.platform === 'win32';
  const b = fold ? path.resolve(base).toLowerCase() : path.resolve(base);
  const a = fold ? path.resolve(abs).toLowerCase() : path.resolve(abs);
  return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
};

function safeName(raw, type) {
  let base = path.basename(String(raw || '')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim().slice(0, 120);
  if (!base || /^image\.(png|jpe?g)$/i.test(base)) {
    // A picture pasted from the clipboard has no name of its own.
    const ext = type === 'image/jpeg' ? '.jpg' : '.png';
    base = 'pasted-' + new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '') + (/^image\./i.test(base) ? path.extname(base) : ext);
  }
  return base;
}

// { name, data } -> { ok, path, name, size, image } or { ok: false, error }. data: bytes (ArrayBuffer, typed array or Buffer).
function add(root, f) {
  if (!f || typeof f !== 'object') return { ok: false, error: 'Nothing to attach.' };
  let buf;
  if (Buffer.isBuffer(f.data)) buf = f.data;
  else if (f.data instanceof ArrayBuffer) buf = Buffer.from(f.data);
  else if (ArrayBuffer.isView(f.data)) buf = Buffer.from(f.data.buffer, f.data.byteOffset, f.data.byteLength);
  else return { ok: false, error: 'Nothing to attach.' };
  if (!buf.length) return { ok: false, error: 'The file is empty.' };
  if (buf.length > MAX_FILE) return { ok: false, error: 'Files over ' + Math.round(MAX_FILE / 1048576) + ' MB are not attached.' };
  const name0 = safeName(f.name, vision.sniff(buf));
  if (NOT_ALLOWED.test(name0)) return { ok: false, error: 'This kind of file is not attached.' };
  const folder = dir(root);
  try { fs.mkdirSync(folder, { recursive: true }); } catch (e) { return { ok: false, error: 'The folder for attachments could not be made.' }; }
  // The same name with other content gets a number; the same bytes are not saved twice.
  const ext = path.extname(name0), stem = name0.slice(0, name0.length - ext.length);
  let name = name0;
  for (let n = 2; ; n++) {
    const abs = path.join(folder, name);
    let have = null;
    try { have = fs.readFileSync(abs); } catch (e) { /* free */ }
    if (!have || have.equals(buf)) break;
    name = stem + '-' + n + ext;
    if (n > 200) return { ok: false, error: 'Too many files with this name.' };
  }
  const abs = path.join(folder, name);
  try { fs.writeFileSync(abs, buf); } catch (e) { return { ok: false, error: 'The file could not be saved.' }; }
  return { ok: true, path: abs, name, size: buf.length, image: vision.isImageName(name) };
}

// What a message says it carries, checked: files inside the project or the attachments folder, that exist.
function resolve(root, list) {
  const out = [];
  for (const a of (Array.isArray(list) ? list : []).slice(0, MAX_PER_MESSAGE)) {
    const p = a && typeof a.path === 'string' ? a.path : '';
    if (!p || !path.isAbsolute(p)) continue;
    const abs = path.resolve(p);
    if (!((root && within(root, abs)) || within(dir(null), abs))) continue;
    let st = null;
    try { st = fs.statSync(abs); } catch (e) { /* gone */ }
    if (!st || !st.isFile()) continue;
    const rel = root && within(root, abs) ? path.relative(root, abs).split(path.sep).join('/') : abs;
    out.push({ abs, rel, name: path.basename(abs), image: vision.isImageName(abs) });
  }
  return out;
}

// The line that tells an agent what came with the message.
function note(files) {
  if (!files.length) return '';
  const pics = files.filter((f) => f.image).length;
  return '\n\n[Attached by the user: ' + files.map((f) => f.rel + (f.image ? ' (picture)' : '')).join(', ') + '. ' +
    (pics ? 'Look at a picture with view_image' + (files.length > pics ? '; read the other files with read' : '') + '.' : 'Read them with read.') + ']';
}

module.exports = { add, resolve, note, dir, MAX_PER_MESSAGE };
