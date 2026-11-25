'use strict';

// Saved conversations and cached keyword search backed by Rust `zenith-knowledge::history`.

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const rust = require('./rust-bridge.cjs');

const dir = () => {
  const d = path.join(app.getPath('userData'), 'chats');
  fs.mkdirSync(d, { recursive: true });
  return d;
};

const list = () => rust.callSync('knowledge.history.list', { chatsDir: dir() });
const get = (id) => (typeof id === 'string' ? rust.callSync('knowledge.history.get', { chatsDir: dir(), id }) : null);
const save = (chat) => ({ ok: !!rust.callSync('knowledge.history.save', { chatsDir: dir(), chat }) });
const remove = (id) => ({ ok: typeof id === 'string' && !!rust.callSync('knowledge.history.remove', { chatsDir: dir(), id }) });
const search = (query, limit = 100) => rust.call('knowledge.history.search', { chatsDir: dir(), query: String(query || ''), limit: Number(limit) || 100 });

module.exports = { list, get, save, remove, search };
