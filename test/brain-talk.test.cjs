'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// The team's talk in the brain, without Electron: threads (Talk/), the plan note (Plan/), who may write them, and how
// a hand-made change is told from Zenith's own.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const brain = require('../app/brain.cjs');
const tasks = require('../app/brain-tasks.cjs');
const talk = require('../app/brain-talk.cjs');
const plans = require('../app/brain-plan.cjs');
const brainTools = require('../app/harness/brain-tools.cjs');

const writes = [];
let off = () => {};
function project() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-talk-'));
  brain.configure({ root: () => ws, selected: () => '', onChange: () => {}, trash: async (abs) => fs.rmSync(abs, { recursive: true, force: true }) });
  tasks.reset(); talk.reset(); plans.reset();
  tasks.setBrain('');
  assert.equal(brain.createBrain('P').ok, true);
  tasks.setBrain('P');
  writes.length = 0;
  off();
  off = brain.onWrite((ev) => writes.push({ path: ev.path, by: ev.by }));
  return ws;
}
const noteText = (ws, rel) => brain.read('P', rel + '.md').body.replace(/\s+$/, '');      // the body, without the note's frontmatter
const say = (o) => talk.post({ from: 'm2', name: 'Deck look', who: 'm2 “Deck look”', topic: 'Accent colour', text: 'text', ...o });

test('a thread is a note in Talk/: the topic, who is in it, and one line per entry with who it is for', () => {
  const ws = project();
  const a = say({ from: 'm3.w2', name: 'Slides 1 to 3', text: 'What accent colour should the charts use?', to: ['m2'] });
  assert.equal(a.ok, true);
  assert.equal(a.created, true);
  assert.equal(a.name, 'Accent colour');
  assert.equal(a.status, 'open');
  const b = say({ text: '#7c5cff, from the design tokens.', to: ['m3.w2'] });
  assert.equal(b.created, false);
  assert.equal(b.entries, 2);
  const text = noteText(ws, 'Talk/Accent colour');
  assert.match(text, /Topic: Accent colour\nStatus: open\nPeople: m3\.w2 “Slides 1 to 3”, m2 “Deck look”/);
  assert.match(text, /## Thread\n- \d\d:\d\d m3\.w2 → @m2: What accent colour should the charts use\?\n- \d\d:\d\d m2 → @m3\.w2: #7c5cff, from the design tokens\.$/);
  assert.deepEqual(b.people.sort(), ['m2', 'm3.w2']);
  assert.ok(writes.every((w) => w.by === 'zenith'), 'Zenith\'s own writes are marked, so they are not taken for the user');
});

test('a decision settles the thread until somebody asks again; a decision carries its key', () => {
  const ws = project();
  say({ from: 'm3.w2', text: 'Which accent colour?', to: ['m2'] });
  const d = say({ text: 'The charts use #7c5cff.', to: ['m3.w2'], decide: true, key: 'Accent.Colour' });
  assert.equal(d.status, 'settled');
  assert.match(noteText(ws, 'Talk/Accent colour'), /Status: settled/);
  assert.match(noteText(ws, 'Talk/Accent colour'), /m2 → @m3\.w2 ✔ decided \{accent\.colour\}: The charts use #7c5cff\./);
  assert.match(brain.read('P', 'Talk/Accent colour.md').summary, /^settled · 2 entries · m2: The charts use/);
  const again = say({ from: 'm3.w2', text: 'Is it also the link colour?', to: ['m2'] });
  assert.equal(again.status, 'open');
  assert.equal(talk.parseThread(noteText(ws, 'Talk/Accent colour').split('\n').slice(0).join('\n')).entries.filter((e) => e.decided).length, 1);
});

test('what is asked of an agent stays open until it answers in that thread; an agent that is gone closes its questions', () => {
  project();
  say({ from: 'm3.w2', text: 'Which colour?', to: ['m2'] });
  say({ from: 'm3', name: 'Build', text: 'And the font?', to: ['m2', 'lead'], topic: 'Fonts' });
  assert.deepEqual(talk.unanswered('m2').map((q) => q.name).sort(), ['Accent colour', 'Fonts']);
  assert.deepEqual(talk.unanswered('main').map((q) => q.name), ['Fonts']);
  say({ text: '#7c5cff' });                                         // m2 answers the first thread, to nobody in particular
  assert.deepEqual(talk.unanswered('m2').map((q) => q.name), ['Fonts']);
  const gone = talk.dropAsks('m2');
  assert.deepEqual(gone.map((q) => q.from), ['m3']);
  assert.deepEqual(talk.unanswered('m2'), []);
});

test('an answer to the one who asked, and a decision, ask nothing back', () => {
  project();
  say({ from: 'm3.w2', text: 'Which colour?', to: ['m2'] });
  say({ text: 'Blue.', to: ['m3.w2'] });                                   // the answer, addressed to the asker
  assert.deepEqual(talk.unanswered('m3.w2'), [], 'the asker is told, not asked');
  assert.deepEqual(talk.unanswered('m2'), []);
  say({ topic: 'Fonts', text: 'Serif, then.', to: ['m3.w2', 'lead'], decide: true });
  assert.deepEqual(talk.unanswered('m3.w2'), []);
  assert.deepEqual(talk.unanswered('main'), [], 'a decision is not a question');
  say({ topic: 'Fonts', text: 'And the size?', to: ['m3.w2'] });
  assert.deepEqual(talk.unanswered('m3.w2').map((q) => q.name), ['Fonts'], 'a new question is one');
});

test('an entry may run over several lines; the line the user types by hand is an entry of the user', () => {
  const ws = project();
  say({ from: 'm3', text: 'Two things:\n- the accent\n- the font', to: ['m2'] });
  const doc = talk.parseThread(noteText(ws, 'Talk/Accent colour'));
  assert.equal(doc.entries.length, 1);
  assert.equal(doc.entries[0].text, 'Two things:\n- the accent\n- the font');
  assert.deepEqual(doc.entries[0].to, ['m2']);
  // the user opens the thread in the note window and adds a line: what is new since Zenith wrote it
  const ref = { brain: 'P', path: 'Talk/Accent colour.md' };
  assert.deepEqual(talk.userEntries(ref, noteText(ws, 'Talk/Accent colour')), [], 'nothing new when nothing changed');
  const edited = noteText(ws, 'Talk/Accent colour') + '\n- please keep it blue\n- 14:05 user → @m2 ✔ decided {accent}: Blue it is.';
  const added = talk.userEntries(ref, edited);
  assert.deepEqual(added.map((e) => [e.who, e.text, e.decided]), [['user', 'please keep it blue', false], ['user', 'Blue it is.', true]]);
  assert.deepEqual(talk.userEntries(ref, edited), [], 'each line is heard once');
  // Zenith keeps the user\'s lines when it writes the next entry
  brain.write({ brain: 'P', path: 'Talk/Accent colour.md', body: edited, by: '' });
  say({ from: 'm2', text: 'ok', to: ['m3'] });
  assert.match(noteText(ws, 'Talk/Accent colour'), /- please keep it blue\n- 14:05 user/);
});

test('a thread nobody settles is flagged once, and a thread that is full goes on in a new one', () => {
  project();
  let flagged = 0;
  for (let i = 0; i < 8; i++) if (say({ from: i % 2 ? 'm2' : 'm3', text: 'point ' + i, to: [i % 2 ? 'm3' : 'm2'] }).escalate) flagged++;
  assert.equal(flagged, 1);
  project();
  let last = null;
  for (let i = 0; i < talk.MAX_ENTRIES; i++) last = say({ text: 'entry ' + i });
  assert.equal(last.entries, talk.MAX_ENTRIES);
  const next = say({ text: 'one more' });
  assert.equal(next.continued, 'Accent colour');
  assert.equal(next.name, 'Accent colour 2');
  assert.equal(next.entries, 1);
  assert.match(brain.read('P', 'Talk/Accent colour 2.md').body, /- continues \[\[Accent colour\]\]/);
  assert.match(brain.read('P', 'Talk/Accent colour.md').body, /This thread is full\. The talk goes on in \[\[Accent colour 2\]\]\./);
  assert.equal(say({ text: 'and again' }).name, 'Accent colour 2', 'the topic follows the new thread');
});

test('topics are one thread however they are spelled; threads of this job only, read back as text and as an overview', () => {
  project();
  say({ topic: 'Accent colour', text: 'one', to: ['lead'] });
  assert.equal(say({ topic: '  accent   COLOUR ', text: 'two' }).name, 'Accent colour');
  assert.equal(say({ topic: '[[Accent colour]]', text: 'three' }).entries, 3);
  say({ topic: 'Fonts', text: 'serif', decide: true });
  const r = talk.read('talk/accent colour.md');
  assert.match(r.text, /^\[\[Accent colour\]\] — open · m2 “Deck look”\n/);
  assert.match(r.text, /m2: three$/);
  assert.match(talk.read('nothing').error, /No thread “nothing” in this job\. Threads: Accent colour, Fonts/);
  const ov = talk.overview();
  assert.match(ov, /^# Threads \(Talk\/ in the brain\)\n- \[\[Accent colour\]\] — open · 3 entries · m2 asks the lead · last \d\d:\d\d m2: three\n- \[\[Fonts\]\] — settled · 1 entry/);
  assert.match(talk.openBlock('main', 6, false), /^Open threads:\n- \[\[Accent colour\]\]/);
  assert.equal(talk.openBlock('m2', 6, false).includes('Fonts'), false, 'settled threads are not listed as open');
});

test('the plan is a note with the reason for every change; a hand-made change is read back', () => {
  const ws = project();
  tasks.plan('main', { name: 'Seahorse deck', goal: 'Ten slides.', items: [{ text: 'Build it' }] });
  const ref = plans.save({ request: 'make me a seahorse deck', version: 1, plan: 'Ten slides in index.html.', structure: '', structureBy: '', shared: [], change: 'the first plan', by: 'lead' });
  assert.equal(ref.name, 'Seahorse deck plan');
  assert.equal(plans.name(), 'Seahorse deck plan');
  const first = noteText(ws, 'Plan/Seahorse deck plan');
  assert.match(first, /^Goal: make me a seahorse deck\nVersion: 1\n- tasks \[\[Seahorse deck\]\]\n\n## Plan\nTen slides in index\.html\.\n\n## Changes\n- v1 \d\d:\d\d lead: the first plan$/);
  plans.save({ request: 'make me a seahorse deck', version: 2, plan: 'Ten slides in index.html.', structure: '## Files\n- index.html: m3', structureBy: 'm3 “Deck”', shared: [{ path: 'src/theme.css', owner: 'm3' }], change: 'published the structure', by: 'm3' });
  const second = noteText(ws, 'Plan/Seahorse deck plan');
  assert.match(second, /## Structure\n> By m3 “Deck”\n\n## Files\n- index\.html: m3\n\n## Shared files\n- `src\/theme\.css` \(m3\)\n\n## Changes\n- v1 .*the first plan\n- v2 \d\d:\d\d m3: published the structure$/);
  // the user rewrites the plan in the note window
  const edited = second.replace('Ten slides in index.html.', 'Twelve slides, with a title slide.');
  const parsed = plans.parse(edited);
  assert.equal(parsed.plan, 'Twelve slides, with a title slide.');
  assert.equal(parsed.structure, '## Files\n- index.html: m3');
  assert.equal(plans.isPlan('P', 'Plan/Seahorse deck plan.md'), true);
  assert.equal(plans.isPlan('P', 'Plan/Other.md'), false);
  assert.match(brain.read('P', 'Plan/Seahorse deck plan.md').summary, /^v2 · Ten slides/);
});

test('a long structure keeps the note inside its limit by dropping the oldest changes', () => {
  project();
  tasks.plan('main', { name: 'Big job', items: [{ text: 'x' }] });
  const structure = ('x'.repeat(78) + '\n').repeat(200);       // 15.8k characters
  for (let v = 1; v <= 60; v++) plans.save({ request: 'big', version: v, plan: 'p'.repeat(5900), structure, structureBy: 'm1', shared: [], change: 'change ' + v + ' ' + 'y'.repeat(200), by: 'm1' });
  const r = brain.read('P', 'Plan/Big job plan.md');
  assert.equal(r.ok, true);
  assert.ok(r.chars <= 24000);
  assert.match(r.body, /- v60 .*change 60/);
});

test('the plan and the threads are Zenith\'s: brain_write refuses them; they are not knowledge, and not what a later agent reads first', async () => {
  const ws = project();
  const planRefused = await brainTools.call('m2', 'brain_write', { path: 'Plan/My plan.md', body: 'x' });
  const talkRefused = await brainTools.call('m2', 'brain_write', { path: 'Talk/Chat.md', body: 'x' });
  assert.match(planRefused.error, /blueprint_write/);
  assert.match(talkRefused.error, /brain_talk/);
  assert.equal(fs.existsSync(path.join(ws, 'Brains', 'P', 'Plan', 'My plan.md')), false);
  const before = brain.writeCount();
  say({ text: 'hello', to: ['lead'] });
  assert.equal(brain.writeCount(), before, 'talk is not writing down what was learned');
  brain.write({ brain: 'P', path: 'Decisions/Use blue.md', body: 'Blue.\n\n- part of [[Home]]' });
  assert.ok(!/Talk\/|Plan\//.test(brain.digest().replace(/groups: .*?(?= ·|$)/, '')), 'the digest lists knowledge, not the team\'s talk');
  assert.match(brain.digest(), /Decisions\/Use blue\.md/);
  // a thread may be long, like a task list
  const long = Array.from({ length: 300 }, (_, i) => '- 10:00 m2: line ' + i).join('\n');
  assert.equal(brain.write({ brain: 'P', path: 'Talk/Long.md', body: 'Topic: Long\n\n## Thread\n' + long, bookkeeping: true, by: 'zenith' }).ok, true);
  assert.equal(brain.write({ brain: 'P', path: 'Project/Long.md', body: long }).ok, false, 'an ordinary note stays short');
});

test('the user\'s writes are told from Zenith\'s: only a write without `by` is the hand of the user', () => {
  project();
  say({ text: 'first' });
  brain.write({ brain: 'P', path: 'Talk/Accent colour.md', body: 'Topic: Accent colour\n\n## Thread\n- 10:00 m2: first\n- by hand', by: '' });
  brain.write({ brain: 'P', path: 'Decisions/x.md', body: 'x\n\n- part of [[Home]]', by: 'm2' });
  const mine = writes.filter((w) => w.path === 'Talk/Accent colour.md');
  assert.deepEqual(mine.map((w) => w.by), ['zenith', '']);
  assert.ok(writes.some((w) => w.path === 'Decisions/x.md' && w.by === 'm2'));
});
