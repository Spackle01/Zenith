'use strict';

// Saved conversations: one JSON file per chat in userData/chats.

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { writeJson } = require('./fsutil.cjs');

const ID =/^[\w-]{1,64}$/;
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
  // So do the cards of what a turn changed (the diffs are left out: they can be long and are only there while the turn is fresh).
  const changed = (Array.isArray(c.changed) ? c.changed : []).slice(-40).map((card) => ({
    after: Number(card && card.after) || 0,
    more: Math.max(0, Number(card && card.more) || 0),
    files: (Array.isArray(card && card.files) ? card.files : [])
      .filter((f) => f && typeof f.path === 'string' && ['added', 'modified', 'deleted'].includes(f.status))
      .slice(0, 60)
      .map((f) => ({
        path: f.path.slice(0, 400), abs: typeof f.abs === 'string' ? f.abs.slice(0, 600) : '', status: f.status,
        add: Number.isFinite(f.add) ? f.add : null, del: Number.isFinite(f.del) ? f.del : null,
      })),
  })).filter((card) => card.files.length);
  const doc = {
    id: c.id,
    title: titleOf(messages),
    createdAt: (prev && prev.createdAt) || now,
    updatedAt: now,
    session: typeof c.session === 'string' && ID.test(c.session) ? c.session : c.id,
    model: c.model && typeof c.model === 'object' ? { group: c.model.group, provider: c.model.provider, id: c.model.id, name: c.model.name } : null,
    messages,
    ...(presented.length ? { presented } : {}),
    ...(changed.length ? { changed } : {}),
  };
  writeJson(file(c.id), doc, 0);
  return { ok: true };
}

// Search through the text of every chat: the ids of the chats in which every word of the query is somewhere (any case, in any message).
// The text of each chat is kept in memory, lowercased, and read again only when its file changed (time and size), so the second search and
// the keystrokes after it cost no reading; the first one reads the files, a few at a time, without blocking the app.
const SEARCH_TEXT = 300000;                 // characters of one chat that are searched
const index = new Map();                    // id -> { stamp, text }
async function search(query, limit = 100) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length || words.join('').length < 2) return [];
  let names = [];
  try { names = (await fs.promises.readdir(dir())).filter((n) => n.endsWith('.json')); } catch (e) { return []; }
  const live = new Set(names.map((n) => n.slice(0, -5)));
  for (const id of index.keys()) if (!live.has(id)) index.delete(id);
  const found = [];
  for (let i = 0; i < names.length; i += 12) {
    await Promise.all(names.slice(i, i + 12).map(async (n) => {
      const id = n.slice(0, -5);
      if (!ID.test(id)) return;
      const file = path.join(dir(), n);
      let entry = index.get(id);
      try {
        const st = await fs.promises.stat(file);
        const stamp = st.mtimeMs + ':' + st.size;
        if (!entry || entry.stamp !== stamp) {
          const doc = JSON.parse(await fs.promises.readFile(file, 'utf8'));
          const text = (Array.isArray(doc.messages) ? doc.messages : []).map((m) => (m && typeof m.content === 'string' ? m.content : '')).join('\n').toLowerCase().slice(0, SEARCH_TEXT);
          entry = { stamp, text };
          index.set(id, entry);
        }
      } catch (e) { index.delete(id); return; }
      if (words.every((w) => entry.text.includes(w))) found.push(id);
    }));
  }
  return found.slice(0, Math.max(1, limit));
}

function remove(id) {
  if (typeof id !== 'string' || !ID.test(id)) return { ok: false };
  try { fs.unlinkSync(file(id)); } catch (e) {}
  return { ok: true };
}

module.exports = { list, get: read, save, remove, search };
