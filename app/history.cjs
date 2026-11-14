'use strict';

// Saved conversations: one JSON file per chat in userData/chats.

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const ID = /^[\w-]{1,64}$/;
const dir = () => {
  const d = path.join(app.getPath('userData'), 'chats');
  fs.mkdirSync(d, { recursive: true });
  return d;
};
const file = (id) => path.join(dir(), id + '.json');

function read(id) {
  if (typeof id !== 'string' || !ID.test(id)) return null;
  try { return JSON.parse(fs.readFileSync(file(id), 'utf8')); } catch (e) { return null; }
}

function titleOf(messages) {
  const first = messages.find((m) => m.role === 'user');
  const t = first ? first.content.replace(/\s+/g, ' ').trim() : '';
  return t.length > 80 ? t.slice(0, 79).trimEnd() + '…' : t;
}

function list() {
  let names = [];
  try { names = fs.readdirSync(dir()).filter((n) => n.endsWith('.json')); } catch (e) { return []; }
  const out = [];
  for (const n of names) {
    const c = read(n.slice(0, -5));
    if (c && c.id) out.push({ id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt });
  }
  return out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function save(c) {
  if (!c || typeof c.id !== 'string' || !ID.test(c.id)) return { ok: false };
  const messages = (Array.isArray(c.messages) ? c.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => {
      const o = { role: m.role, content: m.content.slice(0, 50000) };
      // The files a message came with (pictures show as thumbnails when the chat is opened again).
      if (m.role === 'user' && Array.isArray(m.attachments) && m.attachments.length) {
        o.attachments = m.attachments.slice(0, 8)
          .filter((a) => a && typeof a.path === 'string' && a.path)
          .map((a) => ({ path: a.path.slice(0, 600), name: String(a.name || '').slice(0, 160), image: a.image === true }));
      }
      return o;
    });
  if (!messages.length) return { ok: false };
  const prev = read(c.id);
  const now = Date.now();
  // Files an answer handed over travel with the chat, so a reopened one shows the same cards.
  const presented = (Array.isArray(c.presented) ? c.presented : [])
    .filter((f) => f && typeof f.path === 'string')
    .slice(0, 40)
    .map((f) => ({
      path: f.path.slice(0, 400), name: String(f.name || '').slice(0, 200), size: Number(f.size) || 0,
      description: String(f.description || '').slice(0, 300), after: Number(f.after) || 0,
    }));
  const doc = {
    id: c.id,
    title: titleOf(messages),
    createdAt: (prev && prev.createdAt) || now,
    updatedAt: now,
    session: typeof c.session === 'string' && ID.test(c.session) ? c.session : c.id,
    model: c.model && typeof c.model === 'object' ? { group: c.model.group, provider: c.model.provider, id: c.model.id, name: c.model.name } : null,
    messages,
    ...(presented.length ? { presented } : {}),
  };
  const tmp = file(c.id) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(doc));
  fs.renameSync(tmp, file(c.id));
  return { ok: true };
}

function remove(id) {
  if (typeof id !== 'string' || !ID.test(id)) return { ok: false };
  try { fs.unlinkSync(file(id)); } catch (e) {}
  return { ok: true };
}

module.exports = { list, get: read, save, remove };
