'use strict';

const os = require('node:os');
const path = require('node:path');
const rust = require('./rust-bridge.cjs');

let cfg = { file: () => null, legacy: () => null, base: () => path.join(os.homedir(), 'Documents', 'Zenith Projects'), notify: () => {} };

function configure(o) {
  if (o && typeof o.file === 'function') cfg.file = o.file;
  if (o && typeof o.legacy === 'function') cfg.legacy = o.legacy;
  if (o && typeof o.base === 'function') cfg.base = o.base;
  if (o && typeof o.notify === 'function') cfg.notify = o.notify;
}

const uid = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const cleanName = (value) => rust.callSync('knowledge.projects.clean_name', { raw: String(value == null ? '' : value) });
const op = (cmd, args = {}) => {
  const res = rust.callSync('knowledge.projects.op', {
    cmd, file: cfg.file() || '', legacy: cfg.legacy() || '', base: cfg.base() || '', uid: uid(), args,
  });
  if (res && typeof res === 'object' && res.notify) {
    delete res.notify;
    try { cfg.notify(); } catch (e) {}
  }
  return res;
};

module.exports = {
  configure,
  cleanName,
  list: () => op('list'),
  active: () => op('active'),
  activePath: () => op('activePath'),
  selectedBrain: () => op('selectedBrain'),
  find: (id) => op('find', { id }),
  create: (name) => op('create', { name }),
  ensure: (name) => op('ensure', { name }),
  add: (dir, name) => op('add', { dir, name }),
  rename: (id, name) => op('rename', { id, name }),
  remove: (id) => op('remove', { id }),
  select: (id) => op('select', { id }),
  pickBrain: (name) => op('pickBrain', { name: typeof name === 'string' ? name : '' }),
};
