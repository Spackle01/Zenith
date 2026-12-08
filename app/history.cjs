'use strict';
const { app } = require('electron');
const fs = require('node:fs'), path = require('node:path'), rust = require('./rust-bridge.cjs');
const dir = () => {
  const d = path.join(app.getPath('userData'), 'chats');
  fs.mkdirSync(d, { recursive: true }); return d;
};
const list = () => rust.callSync('knowledge.history.list', { chatsDir: dir() }), get = (id) => (typeof id === 'string' ? rust.callSync('knowledge.history.get', { chatsDir: dir(), id }) : null);
const save = (chat) => ({ ok: !!rust.callSync('knowledge.history.save', { chatsDir: dir(), chat }) });
const remove = (id) => ({ ok: typeof id === 'string' && !!rust.callSync('knowledge.history.remove', { chatsDir: dir(), id }) });
const search = (query, limit = 100) => rust.call('knowledge.history.search', { chatsDir: dir(), query: String(query || ''), limit: Number(limit) || 100 });
// The renderer's calls (a whole conversation on every save) go off the main thread; automations keep the sync ones.
const listAsync = () => rust.call('knowledge.history.list', { chatsDir: dir() }), getAsync = (id) => (typeof id === 'string' ? rust.call('knowledge.history.get', { chatsDir: dir(), id }) : Promise.resolve(null));
const saveAsync = async (chat) => ({ ok: !!(await rust.call('knowledge.history.save', { chatsDir: dir(), chat })) });
module.exports = { list, get, save, remove, search, listAsync, getAsync, saveAsync };
