'use strict';

// The team's talk, in the brain.
//
// Agents do not talk in messages nobody else can see: a question, an answer, a proposal, an objection or a decision
// is an entry in a thread, and a thread is an ordinary note in the brain's Talk/ folder that Obsidian, the note
// window and every agent read the same way:
//
//   Topic: Accent colour
//   Status: open
//   People: m2 “Deck look”, m3.w2 “Slides 1 to 3”
//   - part of [[Seahorse deck plan]]
//
//   ## Thread
//   - 14:02 m3.w2 → @m2: What accent colour should the charts use?
//   - 14:04 m2 → @m3.w2 ✔ decided {accent.colour}: The charts use #7c5cff.
//
// One topic is one thread for the length of a job. `→ @id` says who must answer (an entry that is answered by the one
// it asks counts as answered); `✔ decided` is the team's fact (the swarm also puts it on the board of facts, under
// its key, so a later value replaces it); a thread with a decision and no question after it is `settled`.
// The file is the only state of the conversation, so the user can read a thread, add a line to it and be heard
// (the swarm watches what the user writes, see swarm.cjs). This module is the files; who is told what is the swarm's.

const brain = require('./brain.cjs');
const tasks = require('./brain-tasks.cjs');

const FOLDER = 'Talk';
const MAX_TEXT = 2400;          // characters of one entry
const MAX_ENTRIES = 80;         // entries one thread holds; the next one goes into a continuation
const ESCALATE = 6;             // entries after which a thread nobody has settled is shown to the lead
const READ_CHARS = 7000;        // what brain_talks returns of one thread (the newest entries are kept)

const ENTRY = /^- (\d\d:\d\d) ([^\s:]+)(?: → ((?:@[^\s,:]+)(?:, @[^\s,:]+)*))?( ✔ decided(?: \{([^}]*)\})?)?: ?(.*)$/;

const state = {
  plan: '',                     // the name of the plan note every thread is part of
  threads: new Map(),           // topic key -> { ref, topic }: the threads of this job
  asks: [],                     // { name, topic, from, to, text, answered }: questions that wait for an answer
  known: new Map(),             // "brain/path" -> the text Zenith last wrote, so a hand-made change can be told apart
  escalated: new Set(),         // thread keys the lead has been told about
};

const lower = (s) => String(s == null ? '' : s).trim().toLowerCase();
const oneLine = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return n && s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
const clock = () => { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const nameOf = (rel) => String(rel).replace(/^.*\//, '').replace(/\.md$/i, '');
const keyOf = (ref) => ref.brain + '/' + ref.path;
const topicKey = (t) => lower(String(t == null ? '' : t).replace(/^\s*\[\[|\]\]\s*$/g, '').replace(/\.md$/i, '').replace(/^talk\//i, '').replace(/\s+/g, ' '));
const cleanText = (s) => String(s == null ? '' : s).replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim()).join('\n').trim().slice(0, MAX_TEXT);

/* ---------- reading and writing a thread ---------- */

function parseThread(body) {
  const lines = String(body || '').split('\n');
  const at = lines.findIndex((l) => /^##\s+thread\s*$/i.test(l));
  const head = at >= 0 ? lines.slice(0, at) : lines.slice();
  const entries = [];
  for (const l of at >= 0 ? lines.slice(at + 1) : []) {
    const m = ENTRY.exec(l);
    if (m) entries.push({ at: m[1], who: m[2], to: m[3] ? m[3].split(/,\s*/).map((x) => lower(x.replace(/^@/, ''))) : [], decided: Boolean(m[4]), key: m[5] || '', text: m[6] });
    else if (/^\s{2,}\S/.test(l) && entries.length) entries[entries.length - 1].text += '\n' + l.trim();
    else if (l.trim()) entries.push({ at: '', who: 'user', to: [], decided: false, key: '', text: l.replace(/^\s*[-*+]\s+/, '').trim(), raw: l });   // a line the user typed by hand
  }
  const field = (k) => { const m = new RegExp('^' + k + ':[ \\t]*(.*)$', 'im').exec(head.join('\n')); return m ? m[1].trim() : ''; };
  return { head, entries, topic: field('Topic'), people: field('People') };
}

function entryLine(e) {
  if (e.raw) return e.raw;
  const to = e.to && e.to.length ? ' → ' + e.to.map((t) => '@' + t).join(', ') : '';
  const dec = e.decided ? ' ✔ decided' + (e.key ? ' {' + e.key + '}' : '') : '';
  const text = String(e.text).split('\n');
  return '- ' + e.at + ' ' + e.who + to + dec + ': ' + text[0] + text.slice(1).map((l) => '\n  ' + l).join('');
}

// settled: somebody decided it and nobody has asked anything since.
function statusOf(entries) {
  let d = -1;
  entries.forEach((e, i) => { if (e.decided) d = i; });
  return d >= 0 && !entries.slice(d + 1).some((e) => e.to && e.to.length) ? 'settled' : 'open';
}

function setField(head, name, value) {
  const re = new RegExp('^' + name + ':', 'i');
  const i = head.findIndex((l) => re.test(l));
  const line = name + ': ' + value;
  if (i >= 0) head[i] = line;
  else { const at = Math.max(0, head.findIndex((l) => /^- /.test(l))); head.splice(at < 0 ? head.length : at, 0, line); }
}

function textOf(doc) {
  const head = doc.head.filter((l, i, all) => l.trim() || (i && all[i - 1].trim()));      // one blank line at most
  while (head.length && !head[head.length - 1].trim()) head.pop();
  return [...head, '', '## Thread', ...doc.entries.map(entryLine)].join('\n');
}

const summaryOf = (doc) => {
  const last = doc.entries[doc.entries.length - 1];
  return statusOf(doc.entries) + ' · ' + doc.entries.length + ' entr' + (doc.entries.length === 1 ? 'y' : 'ies') + (last ? ' · ' + last.who + ': ' + oneLine(last.text, 90) : '');
};

function load(ref) {
  const r = brain.read(ref.brain, ref.path);
  if (!r.ok) return null;
  return { ref, ...parseThread(r.body) };
}

function save(doc) {
  const body = textOf(doc);
  const r = brain.write({ ...doc.ref, body, summary: oneLine(summaryOf(doc), 170), bookkeeping: true, by: 'zenith' });
  if (!r.ok) return { ok: false, error: r.error };
  state.known.set(keyOf(doc.ref), body);
  return { ok: true };
}

function peopleLine(doc, id, name) {
  const have = String(doc.people || '').split(/,\s*(?=lead|user|m\d)/).map((s) => s.trim()).filter(Boolean);
  if (have.some((p) => p === id || p.startsWith(id + ' '))) return have.join(', ');
  return [...have, id + (name ? ' “' + oneLine(name, 30) + '”' : '')].join(', ');
}
const participantsOf = (doc) => [...new Set(doc.entries.map((e) => lower(e.who)))];

function startThread(b, topic, o) {
  const name = tasks.uniqueName(b, topic);
  const ref = { brain: b, path: FOLDER + '/' + name + '.md' };
  const head = ['Topic: ' + topic, 'Status: open', 'People: ', 'Started by: ' + (o.who || o.from)];
  if (state.plan) head.push('- part of [[' + state.plan + ']]');
  if (o.continues) head.push('- continues [[' + o.continues + ']]');
  return { ref, head, entries: [], topic, people: '' };
}

/* ---------- post ---------- */

// An entry in a thread. o: { from (agent id or 'main'), name (its name), who (what to write for it), topic, text, to (ids),
// decide, key }. Returns the thread, the entry, and who is in it, or { ok: false, error }.
function post(o) {
  const b = tasks.brainName();
  if (!b) return { ok: false, error: 'This project has no brain yet.' };
  const topic = oneLine(String(o.topic || '').replace(/^\s*\[\[|\]\]\s*$/g, '').replace(/^talk\//i, '').replace(/\.md$/i, ''), 60);
  if (!topic) return { ok: false, error: 'Give the thread a topic: its subject in two to five words.' };
  const text = cleanText(o.text);
  if (!text) return { ok: false, error: 'The text is empty.' };
  const who = o.from === 'main' ? 'lead' : String(o.from);
  const key = topicKey(topic);
  let th = state.threads.get(key);
  let doc = th ? load(th.ref) : null;
  let created = false, continued = '';
  if (doc && doc.entries.length >= MAX_ENTRIES) {
    // a thread that long is a discussion that should have been settled: the talk goes on in a new one that points back
    const before = doc;
    doc = startThread(b, topic + ' 2', { who: o.who, from: who, continues: nameOf(before.ref.path) });
    before.entries.push({ at: clock(), who: 'zenith', to: [], decided: false, key: '', text: 'This thread is full. The talk goes on in [[' + nameOf(doc.ref.path) + ']].' });
    save(before);
    continued = nameOf(before.ref.path);
    created = true;
  } else if (!doc) { doc = startThread(b, topic, { who: o.who, from: who }); created = true; }
  const entry = { at: clock(), who, to: [...new Set((o.to || []).map((t) => (lower(t) === 'main' ? 'lead' : lower(t))).filter(Boolean))], decided: o.decide === true, key: oneLine(o.key, 60).toLowerCase(), text };
  doc.entries.push(entry);
  setField(doc.head, 'Status', statusOf(doc.entries));
  setField(doc.head, 'People', peopleLine(doc, who, o.name));
  doc.people = (/^People:[ \t]*(.*)$/im.exec(doc.head.join('\n')) || [])[1] || '';
  const r = save(doc);
  if (!r.ok) return { ok: false, error: r.error };
  state.threads.set(key, { ref: doc.ref, topic });
  // Questions: an entry that asks someone opens one, an entry by the one asked closes it. An answer (an entry to the one who
  // asked) and a decision ask nothing: the one they are addressed to is told, not made to answer.
  const answered = [];
  for (const q of state.asks) if (!q.answered && q.to === who && q.name === nameOf(doc.ref.path)) { q.answered = true; answered.push(q.from); }
  if (!entry.decided) for (const to of entry.to) if (to !== who && to !== 'all' && !answered.includes(to)) state.asks.push({ name: nameOf(doc.ref.path), topic, from: who, to, text: oneLine(text, 160), answered: false });
  const status = statusOf(doc.entries);
  const tooLong = !state.escalated.has(key) && status === 'open' && doc.entries.length >= ESCALATE;
  if (tooLong) state.escalated.add(key);
  return { ok: true, name: nameOf(doc.ref.path), topic, created, continued, entry, entries: doc.entries.length, status, people: participantsOf(doc), escalate: tooLong };
}

/* ---------- reading ---------- */

function find(ref) {
  const key = topicKey(ref);
  const hit = state.threads.get(key);
  if (hit) return hit;
  for (const t of state.threads.values()) if (lower(nameOf(t.ref.path)) === key) return t;
  return null;
}

function threadText(doc) {
  const lines = doc.entries.map(entryLine);
  let out = lines.join('\n'), cut = 0;
  while (out.length > READ_CHARS && lines.length - cut > 3) { cut++; out = lines.slice(cut).join('\n'); }
  return '[[' + nameOf(doc.ref.path) + ']] — ' + statusOf(doc.entries) + (doc.people ? ' · ' + doc.people : '') + '\n' + (cut ? '… ' + cut + ' earlier entr' + (cut === 1 ? 'y' : 'ies') + ' cut; open the note for them.\n' : '') + out;
}

function read(topic) {
  const t = find(topic);
  if (!t) return { error: 'No thread “' + oneLine(topic, 60) + '” in this job. Threads: ' + ([...state.threads.values()].map((x) => x.topic).join(', ') || 'none yet') + '.' };
  const doc = load(t.ref);
  if (!doc) return { error: 'That thread could not be read.' };
  return { text: threadText(doc), name: nameOf(t.ref.path) };
}

function describeThread(doc) {
  const last = doc.entries[doc.entries.length - 1];
  const asked = doc.entries.filter((e) => e.to && e.to.length).slice(-1)[0];
  return { name: nameOf(doc.ref.path), topic: doc.topic || nameOf(doc.ref.path), status: statusOf(doc.entries), count: doc.entries.length, last, asked, people: participantsOf(doc) };
}

function threads() {
  const out = [];
  for (const t of state.threads.values()) { const doc = load(t.ref); if (doc) out.push(describeThread(doc)); }
  return out;
}

const lineOf = (d) => '- [[' + d.name + ']] — ' + d.status + ' · ' + d.count + ' entr' + (d.count === 1 ? 'y' : 'ies') +
  (d.status === 'open' && d.asked ? ' · ' + d.asked.who + ' asks ' + d.asked.to.map((t) => t === 'lead' ? 'the lead' : t).join(', ') : '') +
  (d.last ? ' · last ' + d.last.at + ' ' + d.last.who + ': ' + oneLine(d.last.text, 100) : '');

// brain_talks without a topic: the open threads first, then the settled ones.
function overview() {
  const list = threads();
  if (!list.length) return '';
  const open = list.filter((d) => d.status === 'open'), settled = list.filter((d) => d.status === 'settled');
  return ['# Threads (Talk/ in the brain)', ...open.map(lineOf), ...settled.slice(-8).map(lineOf)].join('\n');
}

// The open threads for a brief: the ones this agent is part of or is asked in first, a few more after.
function openBlock(agent, limit, header) {
  const me = lower(agent === 'main' ? 'lead' : agent);
  const open = threads().filter((d) => d.status === 'open');
  if (!open.length) return '';
  const mine = (d) => (d.people.includes(me) ? 1 : 0) + (state.asks.some((q) => !q.answered && q.to === me && q.name === d.name) ? 2 : 0);
  open.sort((a, b) => mine(b) - mine(a));
  const n = limit || 6;
  return (header === false ? 'Open threads:\n' : '# Open threads in the brain (Talk/; read one with brain_talks, answer with brain_talk)\n') + open.slice(0, n).map(lineOf).join('\n') + (open.length > n ? '\n… ' + (open.length - n) + ' more.' : '');
}

// Questions put to this agent that it has not answered.
const unanswered = (agent) => state.asks.filter((q) => !q.answered && q.to === lower(agent === 'main' ? 'lead' : agent));
// The agent is gone for good: what was asked of it is closed, and the askers are the ones to tell.
function dropAsks(agent) {
  const me = lower(agent === 'main' ? 'lead' : agent);
  const gone = state.asks.filter((q) => !q.answered && q.to === me);
  for (const q of gone) q.answered = true;
  return gone;
}

/* ---------- what the user wrote by hand ---------- */

// The note window saved a thread: the lines that are new since Zenith last wrote it are the user's entries.
function userEntries(ref, body) {
  const key = keyOf(ref);
  const before = state.known.get(key);
  if (before === undefined) return [];
  const had = new Map();
  for (const l of before.split('\n')) had.set(l.trim(), (had.get(l.trim()) || 0) + 1);
  const doc = { ref, ...parseThread(body) };
  const out = [];
  for (const e of doc.entries) {
    const l = entryLine(e).split('\n')[0].trim();
    const n = had.get(l) || 0;
    if (n > 0) had.set(l, n - 1);
    else out.push({ ...e, who: e.raw ? 'user' : e.who });
  }
  state.known.set(key, body);
  return out;
}
const isThread = (b, p) => { for (const t of state.threads.values()) if (t.ref.brain === b && t.ref.path === p) return t; return null; };
const peopleOf = (ref) => { const doc = load(ref); return doc ? participantsOf(doc) : []; };

function setPlan(name) { state.plan = String(name || ''); }
function reset() { state.plan = ''; state.threads.clear(); state.asks.length = 0; state.known.clear(); state.escalated.clear(); }

module.exports = {
  FOLDER, ESCALATE, MAX_ENTRIES,
  post, read, find, overview, openBlock, threads, unanswered, dropAsks, userEntries, isThread, peopleOf, setPlan, reset,
  // for tests
  parseThread, entryLine, statusOf,
};
