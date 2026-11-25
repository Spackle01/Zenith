'use strict';

const { app } = require('electron');
const { decodeText } = require('./textutil.cjs');
const rust = require('./rust-bridge.cjs');

const MAX_PER_MESSAGE = 8;
const userData = () => app.getPath('userData');
const dir = (root) => rust.callSync('core.attachments.dir', { ...(root ? { root } : {}), userData: userData() });

function add(root, f) {
  if (!f || typeof f !== 'object') return { ok: false, error: 'Nothing to attach.' };
  let buf;
  if (Buffer.isBuffer(f.data)) buf = f.data;
  else if (f.data instanceof ArrayBuffer) buf = Buffer.from(f.data);
  else if (ArrayBuffer.isView(f.data)) buf = Buffer.from(f.data.buffer, f.data.byteOffset, f.data.byteLength);
  else return { ok: false, error: 'Nothing to attach.' };
  return rust.callSync('core.attachments.add', {
    ...(root ? { root } : {}),
    userData: userData(),
    name: String(f.name || ''),
    dataBase64: buf.toString('base64'),
    stamp: new Date().toISOString().slice(0, 19).replace(/[-:T]/g, ''),
  });
}

const resolve = (root, list) => rust.callSync('core.attachments.resolve', {
  ...(root ? { root } : {}),
  userData: userData(),
  list: Array.isArray(list) ? list : [],
});
const note = (files) => rust.callSync('core.attachments.note', { files: Array.isArray(files) ? files : [] });
const inlineText = (files, opts) => rust.callSync('core.attachments.inline_text', {
  files: Array.isArray(files) ? files : [],
  ...(opts && opts.maxPerFile ? { maxPerFile: Number(opts.maxPerFile) } : {}),
  ...(opts && opts.maxTotal ? { maxTotal: Number(opts.maxTotal) } : {}),
});

module.exports = { add, resolve, note, inlineText, decodeText, dir, MAX_PER_MESSAGE };
