'use strict';

const brain = require('./brain.cjs');
const tasks = require('./brain-tasks.cjs');
const rust = require('./rust-bridge.cjs');
const { lower, oneLine, clock, nameOf } = require('./textutil.cjs');

const FOLDER = 'Talk', MAX_ENTRIES = 80, ESCALATE = 6;
const state = { plan: '', threads: new Map(), asks: [], known: new Map(), escalated: new Set() };
const keyOf = (ref) => ref.brain + '/' + ref.path;
const topicKey = (t) => rust.callSync('knowledge.talk.topic_key', { topic: String(t == null ? '' : t) });
const parseThread = (body) => rust.callSync('knowledge.talk.parse_thread', { body: String(body || '') });
const statusOf = (entries) => rust.callSync('knowledge.talk.status_of', { entries });
const participantsOf = (doc) => [...new Set((doc.entries || []).map((e) => lower(e.who)))];

function setField(head, name, value) {
  const re = new RegExp('^' + name + ':', 'i'), i = head.findIndex((l) => re.test(l)), line = name + ': ' + value;
  if (i >= 0) head[i] = line;
  else { const at = Math.max(0, head.findIndex((l) => /^- /.test(l))); head.splice(at < 0 ? head.length : at, 0, line); }
}

const load = (ref) => { const r = brain.read(ref.brain, ref.path); return r.ok ? { ref, ...parseThread(r.body) } : null; };
function save(doc) {
  const body = rust.callSync('knowledge.talk.text_of', { doc }), r = brain.write({ ...doc.ref, body, summary: oneLine(rust.callSync('knowledge.talk.summary_of', { doc }), 170), bookkeeping: true, by: 'zenith' });
  if (!r.ok) return { ok: false, error: r.error };
  state.known.set(keyOf(doc.ref), body);
  return { ok: true };
}
function startThread(b, topic, o) {
  const head = ['Topic: ' + topic, 'Status: open', 'People: ', 'Started by: ' + (o.who || o.from)];
  if (state.plan) head.push('- part of [[' + state.plan + ']]');
  if (o.continues) head.push('- continues [[' + o.continues + ']]');
  return { ref: { brain: b, path: FOLDER + '/' + tasks.uniqueName(b, topic) + '.md' }, head, entries: [], topic, people: '' };
}

function post(o) {
  const b = tasks.brainName(); if (!b) return { ok: false, error: 'This project has no brain yet.' };
  const topic = oneLine(String(o.topic || '').replace(/^\s*\[\[|\]\]\s*$/g, '').replace(/^talk\//i, '').replace(/\.md$/i, ''), 60);
  if (!topic) return { ok: false, error: 'Give the thread a topic: its subject in two to five words.' };
  const text = rust.callSync('knowledge.talk.clean_text', { text: String(o.text == null ? '' : o.text) });
  if (!text) return { ok: false, error: 'The text is empty.' };
  const who = o.from === 'main' ? 'lead' : String(o.from), key = topicKey(topic), th = state.threads.get(key);
  let doc = th ? load(th.ref) : null, created = false, continued = '';
  if (doc && doc.entries.length >= MAX_ENTRIES) {
    const before = doc;
    doc = startThread(b, topic + ' 2', { who: o.who, from: who, continues: nameOf(before.ref.path) });
    before.entries.push({ at: clock(), who: 'zenith', to: [], decided: false, key: '', text: 'This thread is full. The talk goes on in [[' + nameOf(doc.ref.path) + ']].' });
    save(before); continued = nameOf(before.ref.path); created = true;
  } else if (!doc) { doc = startThread(b, topic, { who: o.who, from: who }); created = true; }
  const entry = { at: clock(), who, to: [...new Set((o.to || []).map((t) => (lower(t) === 'main' ? 'lead' : lower(t))).filter(Boolean))], decided: o.decide === true, key: oneLine(o.key, 60).toLowerCase(), text };
  doc.entries.push(entry);
  setField(doc.head, 'Status', statusOf(doc.entries));
  setField(doc.head, 'People', rust.callSync('knowledge.talk.people_line', { people: doc.people || '', id: who, name: o.name || '' }));
  doc.people = (/^People:[ \t]*(.*)$/im.exec(doc.head.join('\n')) || [])[1] || '';
  const r = save(doc); if (!r.ok) return { ok: false, error: r.error };
  state.threads.set(key, { ref: doc.ref, topic });
  const answered = [];
  for (const q of state.asks) if (!q.answered && q.to === who && q.name === nameOf(doc.ref.path)) { q.answered = true; answered.push(q.from); }
  if (!entry.decided) for (const to of entry.to) if (to !== who && to !== 'all' && !answered.includes(to)) state.asks.push({ name: nameOf(doc.ref.path), topic, from: who, to, text: oneLine(text, 160), answered: false });
  const status = statusOf(doc.entries), tooLong = !state.escalated.has(key) && status === 'open' && doc.entries.length >= ESCALATE;
  if (tooLong) state.escalated.add(key);
  return { ok: true, name: nameOf(doc.ref.path), topic, created, continued, entry, entries: doc.entries.length, status, people: participantsOf(doc), escalate: tooLong };
}

function find(ref) { const key = topicKey(ref), hit = state.threads.get(key); if (hit) return hit; for (const t of state.threads.values()) if (lower(nameOf(t.ref.path)) === key) return t; return null; }
function read(topic) {
  const t = find(topic); if (!t) return { error: 'No thread “' + oneLine(topic, 60) + '” in this job. Threads: ' + ([...state.threads.values()].map((x) => x.topic).join(', ') || 'none yet') + '.' };
  const doc = load(t.ref); return doc ? { text: rust.callSync('knowledge.talk.thread_text', { path: doc.ref.path, doc }), name: nameOf(t.ref.path) } : { error: 'That thread could not be read.' };
}
const threads = () => [...state.threads.values()].map((t) => load(t.ref)).filter(Boolean).map((doc) => rust.callSync('knowledge.talk.describe_thread', { path: doc.ref.path, doc }));
function dropAsks(agent) { const me = lower(agent === 'main' ? 'lead' : agent), gone = state.asks.filter((q) => !q.answered && q.to === me); for (const q of gone) q.answered = true; return gone; }
function userEntries(ref, body) { const key = keyOf(ref), before = state.known.get(key); if (before === undefined) return []; const out = rust.callSync('knowledge.talk.user_entries', { before, body: String(body || '') }); state.known.set(key, body); return out; }

module.exports = {
  FOLDER, MAX_ENTRIES, post, read, find, threads, dropAsks, userEntries, parseThread,
  overview: () => rust.callSync('knowledge.talk.overview', { list: threads() }),
  openBlock: (agent, limit, header) => rust.callSync('knowledge.talk.open_block', { list: threads(), asks: state.asks, agent, limit: limit || 6, header: header !== false }),
  unanswered: (agent) => state.asks.filter((q) => !q.answered && q.to === lower(agent === 'main' ? 'lead' : agent)),
  isThread: (b, p) => { for (const t of state.threads.values()) if (t.ref.brain === b && t.ref.path === p) return t; return null; },
  peopleOf: (ref) => { const doc = load(ref); return doc ? participantsOf(doc) : []; },
  setPlan: (name) => { state.plan = String(name || ''); },
  reset: () => { state.plan = ''; state.threads.clear(); state.asks.length = 0; state.known.clear(); state.escalated.clear(); },
};
