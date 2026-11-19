'use strict';

// Task files: the brain as the team's todo list.
//
// A task file is an ordinary note in the brain's Tasks/ folder, a Markdown checklist that Obsidian, the note
// window and the agents all read the same way:
//
//   Goal: Build the seahorse deck.
//   - part of [[Seahorse presentation]]
//
//   ## Tasks
//   - [x] T1 Slide 1: title and layout @m3.w1 → src/slides/01.html, page_check clean
//   - [/] T2 Charts slide @m3.w2
//   - [ ] T3 Speaker notes @m3.w3 (after T1, T2)
//   - [!] T4 Fonts do not load @m3.w4 → blocked: no network for the CDN
//
//   ## Log
//   - 14:02 m3.w1 done T1
//
// [ ] open, [/] being worked on, [x] done, [!] blocked, [-] dropped. @owner is an agent id (m3, m3.w2), lead or
// user; (after T1) says what must be done first; "→ …" is the result or the reason. The file is the only state:
// no database, a user who ticks a box in the note window changes the same list the agents read.
//
// One file per job (the lead's list: one line per manager) and one per manager (its pieces, which its workers
// claim, tick and extend). Zenith makes them when a team starts, adds a worker's line when it is spawned, and
// closes an agent's lines when it finishes, so the list is true even when a model forgets to tick.

const brain = require('./brain.cjs');

const FOLDER = 'Tasks';
const MAX_ITEMS = 60;
const MAX_NEW = 30;           // items one call may add
const MAX_TEXT = 220;
const MAX_RESULT = 180;
const LOG_KEEP = 12;

const STATUS_OF = { ' ': 'open', '/': 'doing', x: 'done', X: 'done', '!': 'blocked', '-': 'dropped' };
const MARK_OF = { open: ' ', doing: '/', done: 'x', blocked: '!', dropped: '-' };
const TASK_LINE = /^(\s*)[-*+]\s+\[([ xX/!-])\]\s+(.*)$/;
const OWNER = /(?:^|\s)@(lead|user|m\d+(?:\.w\d+)?)(?=$|[\s,.;)])/i;

const state = {
  brain: '',                        // the brain the job's lists live in (the one Zenith made or the user selected)
  master: null,                     // { brain, path }: the job's list (the lead's)
  byAgent: new Map(),               // agent id -> { brain, path }: the list it works in
  fileOwner: new Map(),             // "brain/path" -> agent id that keeps the file
  alive: () => true,                // is this agent still at work? (set by the swarm)
  resolve: null,                    // (name or id) -> agent id or '' (set by the swarm)
  hook: () => {},                   // ({ type: 'changed' | 'assigned' | 'ready', … }) -> void
};

const lower = (s) => String(s == null ? '' : s).trim().toLowerCase();
const oneLine = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return n && s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
const tokenOf = (agent) => (agent === 'main' ? 'lead' : String(agent || ''));
const agentOf = (token) => (/^lead$/i.test(token) ? 'main' : lower(token));
const keyOf = (ref) => ref.brain + '/' + ref.path;
const nameOf = (rel) => String(rel).replace(/^.*\//, '').replace(/\.md$/i, '');
const clock = () => { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const firstSentence = (s, n) => {
  const t = oneLine(String(s || '').split(/\n/)[0], 400);
  const cut = t.search(/[.!?](\s|$)/);
  return oneLine((cut >= 8 ? t.slice(0, cut) : t).replace(/[.!?:;,\s]+$/, ''), n);
};

/* ---------- reading and writing the list ---------- */

function parseItem(line, no) {
  const m = TASK_LINE.exec(line);
  if (!m) return null;
  let rest = m[3], result = '', owner = '';
  const arrow = rest.indexOf(' → ');
  if (arrow >= 0) { result = rest.slice(arrow + 3).trim(); rest = rest.slice(0, arrow); }
  const om = OWNER.exec(rest);
  if (om) { owner = agentOf(om[1]); rest = rest.slice(0, om.index) + rest.slice(om.index + om[0].length); }
  let after = [];
  const am = /\s*\(after ([^)]*)\)/i.exec(rest);
  if (am) { after = [...new Set(am[1].split(/[,\s]+/).filter((t) => /^T\d+$/i.test(t)).map((t) => t.toUpperCase()))]; rest = rest.slice(0, am.index) + rest.slice(am.index + am[0].length); }
  rest = rest.trim();
  const im = /^(T\d+)\s+/i.exec(rest + ' ');
  const id = im ? im[1].toUpperCase() : '';
  return { no, indent: m[1], status: STATUS_OF[m[2]] || 'open', id, text: im ? rest.slice(im[0].length - 1).trim() : rest, owner, after, result };
}

const lineOf = (it) => (it.indent || '') + '- [' + MARK_OF[it.status] + '] ' + (it.id ? it.id + ' ' : '') + it.text +
  (it.owner ? ' @' + tokenOf(it.owner) : '') + (it.after && it.after.length ? ' (after ' + it.after.join(', ') + ')' : '') + (it.result ? ' → ' + it.result : '');

function parseDoc(body) {
  const lines = String(body || '').split('\n');
  const items = [];
  lines.forEach((l, i) => { const it = parseItem(l, i); if (it) items.push(it); });
  // A line the user added by hand has no id yet: it gets the next free one the first time the list is saved.
  let n = items.reduce((m, it) => Math.max(m, Number((it.id || 'T0').slice(1)) || 0), 0);
  const seen = new Set();
  for (const it of items) {
    if (!it.id || seen.has(it.id)) { it.id = 'T' + (++n); it.fresh = true; }
    seen.add(it.id);
  }
  return { lines, items };
}

function serialize(doc, log) {
  const lines = doc.lines.slice();
  for (const it of doc.items) if (it.no >= 0) lines[it.no] = lineOf(it);
  const added = doc.items.filter((it) => it.no < 0).map(lineOf);
  if (added.length) {
    const last = doc.items.reduce((m, it) => Math.max(m, it.no), -1);
    let at = last + 1;
    if (last < 0) {
      const h = lines.findIndex((l) => /^##\s+tasks\s*$/i.test(l));
      if (h >= 0) at = h + 1;
      else { lines.push('', '## Tasks'); at = lines.length; }
    }
    lines.splice(at, 0, ...added);
  }
  if (log) {
    let h = lines.findIndex((l) => /^##\s+log\s*$/i.test(l));
    if (h < 0) { while (lines.length && !lines[lines.length - 1].trim()) lines.pop(); lines.push('', '## Log'); h = lines.length - 1; }
    let end = lines.length;
    for (let i = h + 1; i < lines.length; i++) if (/^#{1,2}\s/.test(lines[i])) { end = i; break; }
    let tail = end;
    while (tail > h + 1 && !lines[tail - 1].trim()) tail--;
    lines.splice(tail, 0, '- ' + clock() + ' ' + log);
    // only the last few log lines are kept
    const entries = [];
    for (let i = h + 1; i < lines.length && !/^#{1,2}\s/.test(lines[i]); i++) if (/^- /.test(lines[i])) entries.push(i);
    for (const i of entries.slice(0, Math.max(0, entries.length - LOG_KEEP)).reverse()) lines.splice(i, 1);
  }
  return lines.join('\n');
}

const countOf = (items) => {
  const live = items.filter((it) => it.status !== 'dropped');
  return { total: live.length, done: live.filter((it) => it.status === 'done').length, doing: live.filter((it) => it.status === 'doing').length, blocked: live.filter((it) => it.status === 'blocked').length, open: live.filter((it) => it.status === 'open').length };
};
const progress = (items) => { const c = countOf(items); return c.done + ' of ' + c.total + ' done' + (c.blocked ? ', ' + c.blocked + ' blocked' : ''); };

function goalOf(lines) {
  const g = lines.find((l) => /^goal:\s*/i.test(l));
  return g ? g.replace(/^goal:\s*/i, '').trim() : '';
}

/* ---------- files ---------- */

function brainName() {
  const names = brain.brainNames();
  if (!names.length) return '';
  if (state.brain && names.includes(state.brain)) return state.brain;
  return brain.resolveName('') || '';
}

function filesIn(b) {
  return brain.list(b, { folder: FOLDER }).notes.filter((n) => !/\/index\.md$/i.test(n.path));
}

function findIn(list, ref, b) {
  const want = lower(String(ref || '').replace(/^\[\[|\]\]$/g, '').replace(/\.md$/i, '').replace(/^tasks\//i, ''));
  if (!want) return null;
  const hit = list.find((n) => lower(nameOf(n.path)) === want || lower(n.title) === want);
  return hit ? { brain: b, path: hit.path } : null;
}

// A task file by name: "Tasks/Deck look.md", "Deck look", "[[Deck look]]", any case.
function find(ref, b) {
  const name = b || brainName();
  if (!name) return null;
  return findIn(filesIn(name), ref, name);
}

function load(ref) {
  const r = brain.read(ref.brain, ref.path);
  if (!r.ok) return null;
  return { ref, title: r.title || nameOf(ref.path), ...parseDoc(r.body) };
}

function commit(doc, log, summary) {
  const body = serialize(doc, log);
  const live = doc.items.filter((it) => it.status !== 'dropped');
  const r = brain.write({
    brain: doc.ref.brain, path: doc.ref.path, body,
    summary: summary || (progress(doc.items) + (goalOf(doc.lines) ? ' · ' + oneLine(goalOf(doc.lines), 110) : '')),
    autoLink: true, bookkeeping: true,
  });
  if (!r.ok) return { ok: false, error: r.error };
  state.hook({ type: 'changed', ref: doc.ref, count: live.length });
  return { ok: true, doc, written: r };
}

function takenNames(b) {
  return new Set(brain.list(b, { namesOnly: true }).notes.map((n) => lower(n.name || nameOf(n.path))));
}

function uniqueName(b, wanted, taken) {
  const base = brain.fileNameOf(wanted) || 'Task list';
  const used = taken || takenNames(b);
  for (let n = 1; n < 100; n++) {
    const name = n === 1 ? base : base + ' ' + n;
    if (!used.has(lower(name))) { used.add(lower(name)); return name; }
  }
  const fallback = base + ' ' + Date.now().toString(36);
  used.add(lower(fallback));
  return fallback;
}

// New lines for a list: cleaned, numbered after the ones that exist, and only the owners and "after"s that are real.
function newItems(input, existing, owner) {
  const have = new Set(existing.map((it) => it.id));
  let n = existing.reduce((m, it) => Math.max(m, Number(it.id.slice(1)) || 0), 0);
  const out = [], problems = [];
  for (const raw of input) {
    const spec = typeof raw === 'string' ? { text: raw } : raw && typeof raw === 'object' ? raw : null;
    if (!spec) continue;
    let text = oneLine(String(spec.text || '').replace(/^\s*[-*+]\s+(\[[ xX/!-]\]\s+)?/, '').replace(/^T\d+[\s.:)-]+/i, ''), MAX_TEXT);
    if (!text) continue;
    text = text.replace(/\s+→\s+/g, ' - ');
    let who = '';
    if (spec.owner !== undefined && spec.owner !== null && String(spec.owner).trim()) {
      who = ownerId(spec.owner);
      if (!who) problems.push('“' + oneLine(spec.owner, 30) + '” is nobody on the team (use an id like m1.w2, lead or user)');
    } else if (owner) who = owner;
    const after = (Array.isArray(spec.after) ? spec.after : String(spec.after || '').split(/[,\s]+/)).map((t) => String(t).toUpperCase().trim()).filter((t) => /^T\d+$/.test(t));
    const it = { no: -1, indent: '', status: 'open', id: 'T' + (++n), text, owner: who, after: [], result: '' };
    for (const a of after) if (have.has(a) || out.some((o) => o.id === a)) { if (!it.after.includes(a)) it.after.push(a); } else problems.push(a + ' is not in this list (after)');
    out.push(it);
    have.add(it.id);
  }
  return { items: out, problems };
}

function ownerId(ref) {
  const s = lower(ref).replace(/^@/, '');
  if (!s) return '';
  if (s === 'lead' || s === 'main') return 'main';
  if (s === 'user') return 'user';
  if (/^m\d+(\.w\d+)?$/.test(s)) return s;
  const r = state.resolve ? state.resolve(String(ref)) : '';
  return r || '';
}

/* ---------- the job: the lead's list and one per manager ---------- */

function jobTitle(text) {
  const t = oneLine(String(text || '').replace(/[“”"'`*_#<>|\\/:?]+/g, ' ').replace(/^(please|pls|ok|okay|now)\b[\s,]*/i, ''), 200);
  if (!t) return 'Job';
  let s = t.slice(0, 44);
  if (t.length > 44) s = s.replace(/\s+\S*$/, '') || s;
  s = s.replace(/[.,;:!\s-]+$/, '');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function bind(agent, ref) { if (agent && ref) state.byAgent.set(agent, ref); }
function fileOf(agent) { return state.byAgent.get(agent) || (agent === 'main' ? state.master : null) || null; }

// The lead's list: made once per chat (a second team_start in the same chat adds its managers to it).
function ensureMaster(o, taken) {
  if (state.master && load(state.master)) return state.master;
  const b = brainName();
  if (!b) return null;
  const title = uniqueName(b, o.title || jobTitle(o.request || o.plan), taken);
  const head = ['Goal: ' + oneLine(o.request || o.plan || title, 400), 'Owner: lead'];
  if (o.plan) head.push('', '> [!abstract] Plan', ...String(o.plan).trim().slice(0, 700).split('\n').filter((l) => l.trim()).slice(0, 8).map((l) => '> ' + oneLine(l, 160)));
  head.push('', '## Tasks');
  const ref = { brain: b, path: FOLDER + '/' + title + '.md' };
  const r = brain.write({ ...ref, body: head.join('\n'), summary: 'Job list: ' + oneLine(o.request || o.plan || title, 120), autoLink: true, bookkeeping: true });
  if (!r.ok) return null;
  state.master = ref;
  state.fileOwner.set(keyOf(ref), 'main');
  bind('main', ref);
  return ref;
}

// Called by team_start: a list for the job and one for each manager. Returns { master, files: { managerId: { name, path } } }.
function startJob(o) {
  const b0 = brainName();
  const taken = b0 ? takenNames(b0) : null;
  const master = ensureMaster(o, taken);
  if (!master) return null;
  const b = master.brain;
  const doc = load(master);
  if (!doc) return null;
  const usedNames = b === b0 && taken ? taken : takenNames(b);
  const plan = o.managers.map((m) => ({ m, name: uniqueName(b, m.name, usedNames) }));
  // names must differ inside this call too
  const used = new Set([lower(nameOf(master.path))]);
  for (const p of plan) { let n = p.name, k = 2; while (used.has(lower(n))) n = p.name + ' ' + k++; p.name = n; used.add(lower(n)); }
  const lineFor = new Map();
  let n = doc.items.reduce((mx, it) => Math.max(mx, Number(it.id.slice(1)) || 0), 0);
  for (const p of plan) lineFor.set(p.m.id, 'T' + (++n));
  const added = [];
  for (const p of plan) {
    const after = (p.m.needs || []).map((id) => lineFor.get(id) || (doc.items.find((it) => it.owner === id) || {}).id).filter(Boolean);
    added.push({ no: -1, indent: '', status: 'open', id: lineFor.get(p.m.id), text: '[[' + p.name + ']] ' + oneLine(p.m.title || p.m.name, 40) + ': ' + firstSentence(p.m.task, 110), owner: p.m.id, after: [...new Set(after)], result: '' });
  }
  doc.items.push(...added);
  const masterTitle = nameOf(master.path);
  const files = {};
  for (const p of plan) {
    const m = p.m;
    const checks = (m.done && m.done.length ? m.done : [firstSentence(m.task, 160)]).slice(0, 12);
    const head = ['Goal: ' + oneLine(m.task, 400), 'Owner: ' + m.id + ' ' + oneLine(m.name, 40), '- part of [[' + masterTitle + ']]', '', '## Tasks'];
    const items = checks.map((c, i) => lineOf({ indent: '', status: 'open', id: 'T' + (i + 1), text: oneLine(c, MAX_TEXT).replace(/\s+→\s+/g, ' - '), owner: m.id, after: [], result: '' }));
    const ref = { brain: b, path: FOLDER + '/' + p.name + '.md' };
    const r = brain.write({ ...ref, body: [...head, ...items].join('\n'), summary: '0 of ' + items.length + ' done · ' + oneLine(m.task, 110), autoLink: true, bookkeeping: true });
    if (!r.ok) continue;
    state.fileOwner.set(keyOf(ref), m.id);
    bind(m.id, ref);
    files[m.id] = { name: p.name, path: ref.path };
  }
  const c = commit(doc, 'lead started ' + plan.map((p) => p.m.id).join(', '));
  if (!c.ok) return null;
  return { master: { name: masterTitle, path: master.path }, files };
}

// A manager spawns a worker: the worker's line goes into the manager's list (or the lines it was told to take).
function forWorker(manager, w) {
  const ref = state.byAgent.get(manager);
  if (!ref) return null;
  const doc = load(ref);
  if (!doc) return null;
  bind(w.id, ref);
  const asked = [...new Set((String(w.task || '').match(/\bT\d+\b/g) || []).map((t) => t.toUpperCase()))].filter((id) => doc.items.some((it) => it.id === id && it.status === 'open'));
  const ids = [];
  for (const id of asked) {
    const it = doc.items.find((x) => x.id === id);
    if (!it.owner || it.owner === manager) { it.owner = w.id; ids.push(id); }
  }
  if (!ids.length) {
    const after = (w.needs || []).map((id) => (doc.items.find((it) => it.owner === id && it.status !== 'dropped') || {}).id).filter(Boolean);
    const made = newItems([{ text: oneLine(w.name, 40) + ': ' + firstSentence(w.task, 140), owner: w.id, after }], doc.items, '');
    doc.items.push(...made.items);
    ids.push(...made.items.map((it) => it.id));
  }
  const c = commit(doc, manager + ' gave ' + ids.join(', ') + ' to ' + w.id);
  return c.ok ? { ref, ids, name: nameOf(ref.path) } : null;
}

/* ---------- Zenith's own bookkeeping: an agent starts, an agent ends ---------- */

function touchOwned(agent, ref, from, to, result, log) {
  const doc = load(ref);
  if (!doc) return 0;
  let n = 0;
  for (const it of doc.items) if (it.owner === agent && from.includes(it.status)) { it.status = to; if (result !== null) it.result = oneLine(result, MAX_RESULT); n++; }
  if (!n) return 0;
  commit(doc, log);
  return n;
}

// The agent starts working: its lines in the list it takes pieces from turn to "being worked on".
function begin(agent) {
  const refs = [];
  if (state.master) refs.push(state.master);
  const own = state.byAgent.get(agent);
  if (own && !refs.some((r) => keyOf(r) === keyOf(own)) && state.fileOwner.get(keyOf(own)) !== agent) refs.push(own);
  for (const ref of refs) touchOwned(agent, ref, ['open'], 'doing', null, agent + ' started');
}

// The agent ends. What it owned and left open is closed with its report, or blocked when it did not finish.
function finish(agent, status, report) {
  const refs = [];
  if (state.master) refs.push(state.master);
  const own = state.byAgent.get(agent);
  if (own && !refs.some((r) => keyOf(r) === keyOf(own))) refs.push(own);
  const line = firstSentence(String(report || '').replace(/^BLOCKED:\s*/i, ''), 140);
  let n = 0;
  for (const ref of refs) {
    if (status === 'done') n += touchOwned(agent, ref, ['open', 'doing'], 'done', line || 'finished', agent + ' finished');
    else n += touchOwned(agent, ref, ['open', 'doing'], 'blocked', (status === 'failed' ? 'failed: ' : status === 'blocked' ? 'blocked: ' : 'stopped: ') + (line || status), agent + ' ' + status);
  }
  return n;
}

// A finished agent is brought back (a message sent it back to fix something): its line in the job's list is open again.
function resumed(agent) {
  if (!state.master) return 0;
  return touchOwned(agent, state.master, ['done', 'blocked'], 'doing', '', agent + ' picked the work up again');
}

// Items an agent should still settle before it reports: its own, and for a file's keeper everything open in it.
function openFor(agent) {
  const out = [];
  // The lead answers for the job's list; a manager or worker for the list it works in (its line in the job's list is Zenith's to tick).
  const own = agent === 'main' ? state.master : state.byAgent.get(agent);
  const refs = own ? [own] : [];
  for (const ref of refs) {
    const doc = load(ref);
    if (!doc) continue;
    const keeper = state.fileOwner.get(keyOf(ref)) === agent;
    for (const it of doc.items) {
      if (it.status !== 'open' && it.status !== 'doing') continue;
      if (it.owner === agent || (keeper && (!it.owner || !state.alive(it.owner)))) out.push({ file: nameOf(ref.path), id: it.id, text: it.text, status: it.status });
    }
  }
  return out;
}

// Work in the agent's own list that can start now and that nobody has: open, nothing it waits for, no owner.
// A lead or manager that waits while such items exist leaves hands idle.
function freeFor(agent) {
  const ref = agent === 'main' ? state.master : state.byAgent.get(agent);
  if (!ref || (agent !== 'main' && state.fileOwner.get(keyOf(ref)) !== agent)) return [];
  const doc = load(ref);
  if (!doc) return [];
  return ready(doc.items).filter((it) => !it.owner).map((it) => ({ file: nameOf(ref.path), id: it.id, text: it.text }));
}

/* ---------- what agents see ---------- */

const UI_STATUS = { open: 'pending', doing: 'in_progress', done: 'completed', blocked: 'pending', dropped: 'completed' };

// The same shape as todo_write's list, so the chat's checklist and the swarm panel show the brain's list.
function todosOf(agent) {
  const ref = agent === 'main' ? state.master : state.byAgent.get(agent);
  if (!ref) return [];
  const doc = load(ref);
  if (!doc) return [];
  const mine = agent !== 'main' && state.fileOwner.get(keyOf(ref)) !== agent;
  return doc.items
    .filter((it) => it.status !== 'dropped' && (!mine || it.owner === agent))
    .slice(0, 50)
    .map((it) => ({ content: (it.status === 'blocked' ? 'Blocked: ' : '') + oneLine(it.text.replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, '$1'), 120), status: UI_STATUS[it.status] }));
}

function ready(items) {
  const done = new Set(items.filter((it) => it.status === 'done' || it.status === 'dropped').map((it) => it.id));
  return items.filter((it) => it.status === 'open' && it.after.every((a) => done.has(a)));
}

function itemText(it) {
  return '- [' + MARK_OF[it.status] + '] ' + it.id + ' ' + oneLine(it.text, 160) + (it.owner ? ' @' + tokenOf(it.owner) : '') + (it.after.length ? ' (after ' + it.after.join(', ') + ')' : '') + (it.result ? ' → ' + oneLine(it.result, 100) : '');
}

// Which lists this agent should see first: its own, the job's, then the managers' (for the lead).
function jobRefs(agent) {
  const seen = new Set(), out = [];
  const add = (ref) => { if (ref && !seen.has(keyOf(ref))) { seen.add(keyOf(ref)); out.push(ref); } };
  add(state.byAgent.get(agent));
  add(state.master);
  if (agent === 'main' || agent === undefined) for (const [id, ref] of state.byAgent) if (/^m\d+$/.test(id)) add(ref);
  return out;
}

// brain_tasks: the lists as text.
function read(agent, args) {
  const a = args || {};
  const b = brainName();
  if (!b) return { error: 'This project has no brain yet.' };
  const mode = ['open', 'mine', 'all'].includes(a.show) ? a.show : 'open';
  let refs;
  if (String(a.file || '').trim()) {
    const list = filesIn(b);
    const ref = findIn(list, a.file, b);
    if (!ref) return { error: 'No task file “' + oneLine(a.file, 60) + '”. Task files: ' + (list.map((n) => nameOf(n.path)).join(', ') || 'none yet; make one with brain_task_plan') + '.' };
    refs = [ref];
  } else {
    refs = jobRefs(agent);
    if (!refs.length) {
      const open = unfinished(b, 6);
      return 'You have no task file yet.' + (open.length ? ' Unfinished lists from earlier: ' + open.map((o) => o.name + ' (' + o.open + ' open)').join(', ') + '. Read one with brain_tasks and file.' : '') +
        (agent === 'main' ? ' team_start makes the job’s list and one per manager; for a job you do alone, make it with brain_task_plan.' : ' Ask your manager, or look for a file with brain_tasks and file.');
    }
  }
  const out = [];
  let chars = 0;
  for (const ref of refs) {
    const doc = load(ref);
    if (!doc) continue;
    const mineFirst = ref === refs[0];
    const items = doc.items.filter((it) => (mode === 'all' || (it.status !== 'done' && it.status !== 'dropped')) && (mode !== 'mine' || it.owner === agent));
    const head = '[[' + nameOf(ref.path) + ']] (' + ref.path + ') — ' + progress(doc.items) + (state.fileOwner.get(keyOf(ref)) ? ' · kept by ' + tokenOf(state.fileOwner.get(keyOf(ref))) : '');
    const free = ready(doc.items).filter((it) => !it.owner);
    const shown = items.slice(0, mineFirst ? 40 : 12).map(itemText);
    const more = items.length > shown.length ? ['… ' + (items.length - shown.length) + ' more; read it with file: “' + nameOf(ref.path) + '”.'] : [];
    const text = [head, ...shown, ...(shown.length ? [] : ['(nothing open)']), ...more, ...(free.length && mode !== 'mine' ? ['Free to take now: ' + free.slice(0, 8).map((it) => it.id).join(', ')] : [])].join('\n');
    if (chars + text.length > 7000 && out.length) { out.push('… more lists: ' + refs.slice(out.length).map((r) => nameOf(r.path)).join(', ') + ' (read one with file).'); break; }
    out.push(text);
    chars += text.length;
  }
  return out.join('\n\n') || 'Nothing to show.';
}

// Lists with open items that are not part of this chat's job (earlier work), newest first.
function unfinished(b, limit) {
  const mine = new Set([...state.byAgent.values(), state.master].filter(Boolean).map(keyOf));
  const out = [];
  const notes = filesIn(b).sort((x, y) => (y.mtimeMs || 0) - (x.mtimeMs || 0));
  for (const n of notes) {
    if (mine.has(b + '/' + n.path)) continue;
    const r = brain.read(b, n.path);
    if (!r.ok) continue;
    const open = parseDoc(r.body).items.filter((it) => it.status === 'open' || it.status === 'doing').length;
    if (open) out.push({ name: nameOf(n.path), open, owner: '' });
    if (out.length >= limit) break;
  }
  return out;
}

// For the system prompt of every agent: where the job's lists stand, and what earlier jobs left open.
function digest() {
  const b = brainName();
  if (!b) return '';
  const lines = [];
  const refs = [];
  if (state.master) refs.push(state.master);
  for (const [id, ref] of state.byAgent) if (/^m\d+$/.test(id) && !refs.some((r) => keyOf(r) === keyOf(ref))) refs.push(ref);
  const parts = [];
  for (const ref of refs.slice(0, 8)) {
    const doc = load(ref);
    if (doc) parts.push('[[' + nameOf(ref.path) + ']] ' + progress(doc.items).replace(' done', ''));
  }
  if (parts.length) lines.push('Task lists of this job (the team’s todo, in the brain): ' + parts.join(' · ') + '.');
  const old = unfinished(b, 3);
  if (old.length) lines.push('Earlier task lists with open items: ' + old.map((o) => '[[' + o.name + ']] (' + o.open + ' open)').join(', ') + ' — continue one instead of starting it again.');
  return lines.join('\n');
}

// What an agent is told in its first message: its list, its lines, what is free.
function brief(agent) {
  const ref = state.byAgent.get(agent);
  if (!ref) return '';
  const doc = load(ref);
  if (!doc) return '';
  const keeper = state.fileOwner.get(keyOf(ref)) === agent;
  const mine = doc.items.filter((it) => it.owner === agent && it.status !== 'done' && it.status !== 'dropped');
  const free = ready(doc.items).filter((it) => !it.owner);
  const lines = ['# The team’s task list (in the brain, Tasks/)',
    (keeper ? 'Your list: ' : 'The list you work in, kept by ' + (tokenOf(state.fileOwner.get(keyOf(ref))) || 'your manager') + ': ') + '[[' + nameOf(ref.path) + ']] — ' + progress(doc.items) + '.' +
      (state.master && keyOf(state.master) !== keyOf(ref) ? ' The job’s list is [[' + nameOf(state.master.path) + ']].' : '')];
  if (mine.length) lines.push(keeper ? 'Your items:' : 'Your items (claim each before you start it):', ...mine.slice(0, 12).map(itemText));
  if (free.length) lines.push('Free to take: ' + free.slice(0, 10).map((it) => it.id + ' ' + oneLine(it.text, 70)).join('; '));
  lines.push('Use brain_task: claim before you start a piece, done with the result when you have checked it, block with the reason, add what is missing (the list grows as the work shows what it needs). brain_tasks reads the list.');
  return lines.join('\n');
}

/* ---------- the tools: brain_task_plan, brain_task ---------- */

function plan(agent, args) {
  const a = args || {};
  const b = brainName();
  if (!b) return { error: 'This project has no brain yet.' };
  const name = oneLine(a.name, 60);
  if (!name) return { error: 'Give the task file a name (the job or the area it covers).' };
  const items = Array.isArray(a.items) ? a.items : [];
  if (!items.length) return { error: 'Give it items: one line per piece of work, each something that can be checked off.' };
  if (items.length > MAX_ITEMS) return { error: 'At most ' + MAX_ITEMS + ' items in one list. Make a second list for another area.' };
  // A list for the job when this agent has none yet; otherwise a list for an area, linked to its own.
  const up = a.part_of ? find(a.part_of, b) : null;
  if (a.part_of && !up) return { error: 'No task file “' + oneLine(a.part_of, 60) + '” to link it to.' };
  const parentRef = up || fileOf(agent);
  const first = !parentRef;
  const title = uniqueName(b, name);
  const made = newItems(items, [], '');
  if (!made.items.length) return { error: 'The items were empty.' };
  const head = ['Goal: ' + oneLine(a.goal || name, 400), 'Owner: ' + tokenOf(agent)];
  if (parentRef) head.push('- part of [[' + nameOf(parentRef.path) + ']]');
  head.push('', '## Tasks');
  const ref = { brain: b, path: FOLDER + '/' + title + '.md' };
  const r = brain.write({ ...ref, body: [...head, ...made.items.map(lineOf)].join('\n'), summary: progress(made.items) + ' · ' + oneLine(a.goal || name, 110), autoLink: true, bookkeeping: true });
  if (!r.ok) return { error: r.error };
  state.fileOwner.set(keyOf(ref), agent);
  if (first) { if (agent === 'main') state.master = ref; bind(agent, ref); }
  // the new list is linked from the one it belongs to, so the graph shows the tree
  if (parentRef) {
    const pd = load(parentRef);
    if (pd && !pd.lines.some((l) => l.includes('[[' + title + ']]'))) {
      const added = newItems([{ text: '[[' + title + ']] ' + oneLine(a.goal || name, 120), owner: agent }], pd.items, agent);
      pd.items.push(...added.items);
      commit(pd, agent + ' made [[' + title + ']]');
    }
  }
  state.hook({ type: 'changed', ref, count: made.items.length });
  return 'Made ' + ref.path + ' with ' + made.items.length + ' item' + (made.items.length === 1 ? '' : 's') + ' (' + made.items.map((it) => it.id).join(', ') + ')' + (first ? '; it is your list now' : '') + '. ' +
    'Claim an item with brain_task before you start it, tick it with the result when it is checked, and add items as the work shows what is missing.' + (made.problems.length ? ' Left out: ' + made.problems.join('; ') + '.' : '');
}

const idsOf = (v) => [...new Set((Array.isArray(v) ? v.join(' ') : String(v == null ? '' : v)).match(/\d+/g) || [])].map((n) => 'T' + Number(n));

function mayTouch(agent, ref, it) {
  if (agent === 'main' || !it.owner || it.owner === agent) return true;
  if (state.fileOwner.get(keyOf(ref)) === agent) return true;
  return !state.alive(it.owner);
}

function act(agent, args) {
  const a = args || {};
  const b = brainName();
  if (!b) return { error: 'This project has no brain yet.' };
  const action = lower(a.action);
  if (!['claim', 'done', 'block', 'add', 'assign', 'reopen', 'drop'].includes(action)) return { error: 'action is one of: claim, done, block, add, assign, reopen, drop.' };
  let ref;
  if (String(a.file || '').trim()) {
    const list = filesIn(b);
    ref = findIn(list, a.file, b);
    if (!ref) return { error: 'No task file “' + oneLine(a.file, 60) + '”. Task files: ' + (list.map((n) => nameOf(n.path)).join(', ') || 'none') + '.' };
  } else {
    ref = fileOf(agent);
    if (!ref) return { error: 'You have no task file. ' + (agent === 'main' ? 'Make one with brain_task_plan, or start a team (team_start makes the lists).' : 'Name one with file (brain_tasks lists them).') };
  }
  const doc = load(ref);
  if (!doc) return { error: 'That task file could not be read.' };
  const who = tokenOf(agent);
  const note = [], events = [];
  let touched = [];

  if (action === 'add') {
    const list = Array.isArray(a.items) && a.items.length ? a.items : a.text ? [{ text: a.text, owner: a.owner, after: a.after }] : [];
    if (!list.length) return { error: 'add needs text, or items: [{ text, owner?, after? }].' };
    if (list.length > MAX_NEW) return { error: 'At most ' + MAX_NEW + ' items at once.' };
    if (doc.items.filter((it) => it.status !== 'dropped').length + list.length > MAX_ITEMS) return { error: 'This list has ' + doc.items.length + ' items; the limit is ' + MAX_ITEMS + '. Make a second list for another area with brain_task_plan (part_of this one).' };
    const dupes = list.filter((l) => { const t = lower(oneLine(typeof l === 'string' ? l : l && l.text, MAX_TEXT)); return t && doc.items.some((it) => lower(it.text) === t && it.status !== 'dropped'); });
    const made = newItems(list.filter((l) => !dupes.includes(l)), doc.items, '');
    if (!made.items.length) return { error: dupes.length ? 'Those items are in the list already.' : 'The items were empty.' };
    doc.items.push(...made.items);
    touched = made.items;
    for (const it of made.items) if (it.owner && it.owner !== agent && it.owner !== 'user') events.push({ type: 'assigned', to: it.owner, by: agent, ref, id: it.id, text: it.text });
    if (made.problems.length) note.push('Left out: ' + made.problems.join('; ') + '.');
    if (dupes.length) note.push(dupes.length + ' already in the list.');
    const c = commit(doc, who + ' added ' + made.items.map((it) => it.id).join(', '));
    if (!c.ok) return { error: c.error };
    for (const ev of events) state.hook(ev);
    return finishText(action, ref, doc, touched, note);
  }

  const ids = idsOf(a.ids !== undefined ? a.ids : a.id);
  if (!ids.length) return { error: action + ' needs ids: the T numbers, like ["T2","T3"].' };
  const missing = ids.filter((id) => !doc.items.some((it) => it.id === id));
  if (missing.length) return { error: missing.join(', ') + ' ' + (missing.length > 1 ? 'are' : 'is') + ' not in “' + nameOf(ref.path) + '”. Its items: ' + doc.items.map((it) => it.id).join(', ') + '.' };
  const result = oneLine(a.result || a.reason || '', MAX_RESULT);
  const target = action === 'assign' ? ownerId(a.owner) : '';
  if (action === 'assign' && !target) return { error: 'assign needs owner: an agent id like m1.w2, lead or user.' };
  if ((action === 'block' || action === 'drop') && !result) return { error: action + ' needs the reason (result): what is in the way, or why the item goes.' };
  if (action === 'done' && !result) note.push('A result (a path, a command that passed, a number) makes the tick checkable; add one next time.');
  const refused = [];
  for (const id of ids) {
    const it = doc.items.find((x) => x.id === id);
    if (!mayTouch(agent, ref, it)) { refused.push(id + ' belongs to ' + tokenOf(it.owner) + ' (brain_talk them, or ask the keeper of the list)'); continue; }
    if (action === 'claim') {
      if (it.status === 'done' || it.status === 'dropped') { refused.push(id + ' is ' + it.status); continue; }
      if (it.owner && it.owner !== agent && state.alive(it.owner) && it.status === 'doing') { refused.push(id + ' is taken by ' + tokenOf(it.owner)); continue; }
      it.owner = agent; it.status = 'doing'; it.result = '';
    } else if (action === 'done') {
      if (!it.owner) it.owner = agent;
      it.status = 'done'; it.result = result;
    } else if (action === 'block') { it.status = 'blocked'; it.result = result; if (!it.owner) it.owner = agent; }
    else if (action === 'drop') { it.status = 'dropped'; it.result = result; }
    else if (action === 'reopen') { it.status = 'open'; it.result = result; }
    else if (action === 'assign') {
      it.owner = target; if (it.status === 'doing' || it.status === 'blocked') it.status = 'open';
      if (target !== agent && target !== 'user') events.push({ type: 'assigned', to: target, by: agent, ref, id: it.id, text: it.text });
    }
    touched.push(it);
  }
  if (!touched.length) return { error: refused.join('; ') + '.' };
  if (refused.length) note.push('Not changed: ' + refused.join('; ') + '.');
  if (action === 'done' || action === 'drop') {
    // what the finished items were holding up
    const done = new Set(doc.items.filter((it) => it.status === 'done' || it.status === 'dropped').map((it) => it.id));
    for (const it of doc.items) {
      if (it.status !== 'open' || !it.after.length || !it.after.every((x) => done.has(x)) || !it.after.some((x) => touched.some((t) => t.id === x))) continue;
      events.push({ type: 'ready', to: it.owner || state.fileOwner.get(keyOf(ref)) || '', ref, id: it.id, text: it.text, because: touched.map((t) => t.id) });
    }
  }
  const c = commit(doc, who + ' ' + action + ' ' + touched.map((it) => it.id).join(', ') + (result && action !== 'done' ? ' (' + oneLine(result, 60) + ')' : ''));
  if (!c.ok) return { error: c.error };
  for (const ev of events) state.hook(ev);
  return finishText(action, ref, doc, touched, note);
}

const VERB = { claim: 'Took', done: 'Done', block: 'Blocked', add: 'Added', assign: 'Gave', reopen: 'Reopened', drop: 'Dropped' };
function finishText(action, ref, doc, touched, note) {
  const free = ready(doc.items).filter((it) => !it.owner);
  const c = countOf(doc.items);
  const lines = [VERB[action] + ' ' + touched.map((it) => it.id).join(', ') + ' in [[' + nameOf(ref.path) + ']]: ' + progress(doc.items) + '.'];
  if (c.total && c.done === c.total) lines.push('Every item is done.');
  else if (free.length) lines.push('Free to take: ' + free.slice(0, 6).map((it) => it.id + ' ' + oneLine(it.text, 60)).join('; ') + '.');
  return lines.concat(note).join(' ');
}

function setHook(fn) { state.hook = typeof fn === 'function' ? fn : () => {}; }
function setAgents(o) {
  if (o && typeof o.alive === 'function') state.alive = o.alive;
  if (o && typeof o.resolve === 'function') state.resolve = o.resolve;
}
function forget(agent) { state.byAgent.delete(agent); }
function reset() { state.master = null; state.byAgent.clear(); state.fileOwner.clear(); }

module.exports = {
  FOLDER,
  setBrain(name) { state.brain = String(name || ''); },
  setHook, setAgents, forget, reset,
  startJob, forWorker, begin, finish, resumed, openFor, freeFor, todosOf, digest, brief, read, plan, act,
  fileOf, find, brainName, uniqueName,
  // for tests
  parseDoc, serialize, ready, progress,
};
