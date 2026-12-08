'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// The brain as the team's todo list, without Electron: the task file format, claim / done / block / add / assign,
// who may change what, Zenith's own bookkeeping (a job's lists, a worker's line, an agent starting and ending),
// and the brain that is always there (made, coloured, seeded).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const brain = require('../app/brain.cjs');
const tasks = require('../app/brain-tasks.cjs');
const start = require('../app/brain-start.cjs');

const events = [];
let alive = new Set();
function project(files) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-tasks-'));
  for (const [rel, text] of Object.entries(files || {})) {
    fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
    fs.writeFileSync(path.join(ws, rel), text);
  }
  brain.configure({ root: () => ws, selected: () => '', onChange: () => {}, trash: async (abs) => fs.rmSync(abs, { recursive: true, force: true }) });
  tasks.reset();
  tasks.setBrain('');
  events.length = 0;
  alive = new Set(['m1', 'm2', 'm1.w1', 'm1.w2']);
  tasks.setAgents({ alive: (id) => id === 'main' || id === 'user' || alive.has(id), resolve: (ref) => ({ 'deck look': 'm2', 'seahorse facts': 'm1' }[String(ref).toLowerCase()] || '') });
  tasks.setHook((ev) => events.push(ev));
  return ws;
}
const file = (ws, rel) => fs.readFileSync(path.join(ws, 'Brains', 'P', 'Tasks', rel + '.md'), 'utf8');
const made = () => { const m = brain.createBrain('P'); assert.equal(m.ok, true); tasks.setBrain('P'); };

test('a task file is a Markdown checklist; every mark, owner, order and result survives a round trip', () => {
  const body = ['Goal: Build it.', '', '## Tasks',
    '- [ ] T1 First @m1',
    '- [/] T2 Second @m1.w1 (after T1)',
    '- [x] T3 Third @lead → src/a.js written',
    '- [!] T4 Fourth @m1.w2 → blocked: no network',
    '- [-] T5 Fifth → not needed',
    '- [ ] a line the user typed',
    '', '## Log', '- 10:00 m1 started'].join('\n');
  const doc = tasks.parseDoc(body);
  assert.deepEqual(doc.items.map((i) => [i.id, i.status, i.owner, i.after.join(',')]),
    [['T1', 'open', 'm1', ''], ['T2', 'doing', 'm1.w1', 'T1'], ['T3', 'done', 'main', ''], ['T4', 'blocked', 'm1.w2', ''], ['T5', 'dropped', '', ''], ['T6', 'open', '', '']]);
  assert.equal(doc.items[2].result, 'src/a.js written');
  const again = tasks.serialize(doc);
  assert.match(again, /- \[ \] T6 a line the user typed/);
  assert.match(again, /- \[x\] T3 Third @lead → src\/a\.js written/);
  assert.match(again, /- \[\/\] T2 Second @m1\.w1 \(after T1\)/);
  assert.equal(tasks.serialize(tasks.parseDoc(again)), again);
});

test('brain_task_plan makes a list in Tasks/, linked into the graph, with the lines the tools read back', () => {
  const ws = project();
  made();
  const r = tasks.plan('main', { name: 'Seahorse deck', goal: 'Ten slides about seahorses.', items: [{ text: 'Research facts' }, { text: 'Design the look' }, { text: 'Build the slides', after: ['T1', 'T2'] }] });
  assert.match(r, /Made Tasks\/Seahorse deck\.md with 3 items \(T1, T2, T3\); it is your list now/);
  const text = file(ws, 'Seahorse deck');
  assert.match(text, /Goal: Ten slides about seahorses\./);
  assert.match(text, /- \[ \] T3 Build the slides \(after T1, T2\)/);
  assert.match(fs.readFileSync(path.join(ws, 'Brains', 'P', 'Home.md'), 'utf8'), /\[\[Seahorse deck\]\]/);
  assert.equal(brain.graph('P').nodes.some((n) => n.path === 'Tasks/Seahorse deck.md'), true);
  assert.match(tasks.read('main', {}), /Seahorse deck.*0 of 3 done/s);
  const none = tasks.plan('main', { name: 'x', items: [] });
  assert.match(none.error, /items/);
});

test('claim, done and block change one line each; the answer shows progress and what is free next', () => {
  const ws = project();
  made();
  tasks.plan('main', { name: 'Job', items: [{ text: 'A' }, { text: 'B', after: ['T1'] }, { text: 'C' }] });
  assert.match(tasks.act('main', { action: 'claim', ids: ['T1'] }), /Took T1 in \[\[Job\]\]: 0 of 3 done\. Free to take: T3 C\./);
  assert.match(file(ws, 'Job'), /- \[\/\] T1 A @lead/);
  const done = tasks.act('main', { action: 'done', ids: ['T1'], result: 'a.txt exists' });
  assert.match(done, /Done T1.*1 of 3 done\. Free to take: T2 B; T3 C/s);
  assert.match(file(ws, 'Job'), /- \[x\] T1 A @lead → a\.txt exists/);
  assert.ok(events.some((e) => e.type === 'ready' && e.id === 'T2'), 'finishing T1 frees T2');
  assert.match(tasks.act('main', { action: 'block', ids: 'T3' }).error, /needs the reason/);
  assert.match(tasks.act('main', { action: 'block', ids: ['T3'], result: 'waiting for the user' }), /Blocked T3.*1 of 3 done, 1 blocked/s);
  assert.match(file(ws, 'Job'), /- \[!\] T3 C @lead → waiting for the user/);
  assert.match(tasks.act('main', { action: 'done', ids: ['T9'] }).error, /T9 is not in “Job”/);
  assert.match(file(ws, 'Job'), /## Log\n- \d\d:\d\d lead claim T1/);
});

test('anyone may add to the list; an added item is numbered after the last, never twice, and may be handed to a teammate', () => {
  const ws = project();
  made();
  tasks.plan('main', { name: 'Job', items: [{ text: 'A' }] });
  const add = tasks.act('main', { action: 'add', items: [{ text: 'B', owner: 'm1' }, { text: 'C', owner: 'Deck look', after: ['T1', 'T7'] }] });
  assert.match(add, /Added T2, T3 in \[\[Job\]\]: 0 of 3 done\./);
  assert.match(add, /T7 is not in this list/);
  assert.match(file(ws, 'Job'), /- \[ \] T2 B @m1\n- \[ \] T3 C @m2 \(after T1\)/);
  assert.deepEqual(events.filter((e) => e.type === 'assigned').map((e) => [e.to, e.id]), [['m1', 'T2'], ['m2', 'T3']]);
  assert.match(tasks.act('main', { action: 'add', text: 'B' }).error, /already/);
  assert.match(tasks.act('main', { action: 'add', text: 'D', owner: 'nobody' }), /nobody on the team/);
});

test('ownership: you change your own items and the free ones; a keeper changes any; nobody takes a live teammate\'s work', () => {
  project();
  made();
  const job = tasks.startJob({ request: 'Make the deck', plan: 'Two managers.', managers: [
    { id: 'm1', name: 'Seahorse facts', title: 'Research Manager', task: 'Collect facts about seahorses.', done: ['facts.md has ten facts'], needs: [] },
    { id: 'm2', name: 'Deck look', title: 'Design Manager', task: 'Design the look.', done: [], needs: ['m1'] }] });
  assert.ok(job && job.files.m1 && job.files.m2);
  tasks.forWorker('m1', { id: 'm1.w1', name: 'Fact finder', task: 'Find facts.', needs: [] });
  tasks.forWorker('m1', { id: 'm1.w2', name: 'Sources', task: 'Find sources.', needs: [] });
  const list = tasks.read('m1.w1', { file: 'Seahorse facts', show: 'all' });
  assert.match(list, /Fact finder.*@m1\.w1/);
  assert.match(list, /Sources.*@m1\.w2/);
  const theirs = tasks.act('m1.w1', { action: 'done', ids: ['T3'], result: 'x' });
  assert.match(theirs.error, /T3 belongs to m1\.w2/);
  assert.match(tasks.act('m1', { action: 'done', ids: ['T3'], result: 'checked by the manager' }), /Done T3/);
  alive.delete('m1.w2');
  assert.match(tasks.act('m1.w1', { action: 'reopen', ids: ['T3'], result: 'redo' }), /Reopened T3/);
  assert.match(tasks.act('m1.w1', { action: 'claim', ids: ['T3'] }), /Took T3/);
});

test('team_start: a job list with a line per manager, a list per manager, and every id is bound to its list', () => {
  const ws = project();
  made();
  const job = tasks.startJob({ request: 'Make a 10 slide presentation of seahorses', plan: 'Facts first.\nThen the deck.', managers: [
    { id: 'm1', name: 'Seahorse facts', title: 'Research Manager', task: 'Collect facts about seahorses. Ten of them.', done: ['facts.md has ten facts', 'each fact has a source'], needs: [] },
    { id: 'm2', name: 'Build the deck', title: 'Composition Manager', task: 'Build the ten slides from the facts.', done: [], needs: ['m1'] }] });
  assert.equal(job.master.name, 'Make a 10 slide presentation of seahorses');
  const master = file(ws, job.master.name);
  assert.match(master, /Goal: Make a 10 slide presentation of seahorses/);
  assert.match(master, /> \[!abstract\] Plan\n> Facts first\./);
  assert.match(master, /- \[ \] T1 \[\[Seahorse facts\]\] Research Manager: Collect facts about seahorses @m1/);
  assert.match(master, /- \[ \] T2 \[\[Build the deck\]\] Composition Manager: Build the ten slides from the facts @m2 \(after T1\)/);
  const m1 = file(ws, 'Seahorse facts');
  assert.match(m1, /- part of \[\[Make a 10 slide presentation of seahorses\]\]/);
  assert.match(m1, /- \[ \] T1 facts\.md has ten facts @m1\n- \[ \] T2 each fact has a source @m1/);
  assert.match(file(ws, 'Build the deck'), /- \[ \] T1 Build the ten slides from the facts @m2/);
  const nodes = brain.graph('P').nodes.map((n) => n.path);
  assert.ok(nodes.includes('Tasks/Seahorse facts.md') && nodes.includes('Tasks/Build the deck.md'));
  assert.equal(tasks.fileOf('main').path, 'Tasks/' + job.master.name + '.md');
  assert.equal(tasks.fileOf('m2').path, 'Tasks/Build the deck.md');
  assert.match(tasks.digest(), /Task lists of this job.*\[\[Make a 10 slide presentation of seahorses\]\] 0 of 2.*\[\[Seahorse facts\]\] 0 of 2/s);
  // a second team_start in the same chat joins the same job
  const more = tasks.startJob({ request: 'later', plan: 'p', managers: [{ id: 'm3', name: 'Polish', title: 'Kritik Manager', task: 'Check the deck.', done: ['it opens'], needs: ['m2'] }] });
  assert.equal(more.master.name, job.master.name);
  assert.match(file(ws, job.master.name), /- \[ \] T3 \[\[Polish\]\].*@m3 \(after T2\)/);
});

test('a worker is spawned: its line goes into the manager\'s list, or it takes the items it was told to', () => {
  const ws = project();
  made();
  tasks.startJob({ request: 'job', plan: 'p', managers: [{ id: 'm1', name: 'Facts', title: 'Research Manager', task: 'Facts.', done: ['one check'], needs: [] }] });
  tasks.act('m1', { action: 'add', items: [{ text: 'Piece A' }, { text: 'Piece B' }] });
  const named = tasks.forWorker('m1', { id: 'm1.w1', name: 'Alpha', task: 'Do T2 and T3 in the list.', needs: [] });
  assert.deepEqual(named.ids, ['T2', 'T3']);
  assert.match(file(ws, 'Facts'), /- \[ \] T2 Piece A @m1\.w1\n- \[ \] T3 Piece B @m1\.w1/);
  const own = tasks.forWorker('m1', { id: 'm1.w2', name: 'Beta', task: 'Check the sources. Then write them down.', needs: ['m1.w1'] });
  assert.deepEqual(own.ids, ['T4']);
  assert.match(file(ws, 'Facts'), /- \[ \] T4 Beta: Check the sources @m1\.w2 \(after T2\)/);
  assert.match(tasks.brief('m1.w2'), /Your items.*T4 Beta: Check the sources/s);
  assert.match(tasks.brief('m1.w2'), /kept by m1/);
  // its first done-when check goes on the line: the list says how the piece is checked without an add first
  const checked = tasks.forWorker('m1', { id: 'm1.w3', name: 'Gamma', task: 'Draw the map. Use the river data.', needs: [], done: ['', 'map.svg opens with all 3 rivers', 'second'] });
  assert.deepEqual(checked.ids, ['T5']);
  assert.match(file(ws, 'Facts'), /- \[ \] T5 Gamma: Draw the map \(check: map\.svg opens with all 3 rivers\) @m1\.w3/);
});

test('Zenith closes what an agent owned when it ends: done with its report, blocked when it did not finish', () => {
  const ws = project();
  made();
  tasks.startJob({ request: 'job', plan: 'p', managers: [{ id: 'm1', name: 'Facts', title: 'Research Manager', task: 'Facts.', done: ['one check'], needs: [] }, { id: 'm2', name: 'Look', title: 'Design Manager', task: 'Look.', done: ['one check'], needs: [] }] });
  tasks.forWorker('m1', { id: 'm1.w1', name: 'Alpha', task: 'Do it.', needs: [] });
  tasks.forWorker('m1', { id: 'm1.w2', name: 'Beta', task: 'Do the other.', needs: [] });
  tasks.begin('m1.w1');
  assert.match(file(ws, 'Facts'), /- \[\/\] T2 Alpha: Do it @m1\.w1/);
  assert.equal(tasks.finish('m1.w1', 'done', 'Wrote facts.md with ten facts. Checked it.'), 1);
  assert.match(file(ws, 'Facts'), /- \[x\] T2 Alpha: Do it @m1\.w1 → Wrote facts\.md with ten facts/);
  assert.equal(tasks.finish('m1.w2', 'failed', 'The model could not be reached'), 1);
  assert.match(file(ws, 'Facts'), /- \[!\] T3 Beta: Do the other @m1\.w2 → failed: The model could not be reached/);
  assert.equal(tasks.finish('m2', 'stopped', 'stopped by the user') >= 1, true);
  const master = file(ws, tasks.fileOf('main').path.replace(/^Tasks\//, '').replace(/\.md$/, ''));
  assert.match(master, /- \[!\] T2 .*@m2 → stopped: stopped by the user/);
  // sent back to work, its line in the job's list is open again
  assert.equal(tasks.resumed('m2'), 1);
  assert.match(file(ws, tasks.fileOf('main').path.replace(/^Tasks\//, '').replace(/\.md$/, '')), /- \[\/\] T2 .*@m2\n/);
  // what a manager has left open is its to settle before it reports
  assert.deepEqual(tasks.openFor('m1').map((i) => i.id), ['T1']);
  assert.deepEqual(tasks.todosOf('m1').map((t) => t.status), ['pending', 'completed', 'pending']);
  assert.deepEqual(tasks.todosOf('main').map((t) => t.status), ['pending', 'in_progress']);   // m1's line is open, m2's was sent back to work
  // a swarm snapshot reads the same, for every agent, in one call
  const ids = ['m1', 'm2', 'm1.w1', 'm1.w2'], v = tasks.views(ids);
  for (const id of ids) {
    assert.deepEqual(v.open[id], tasks.openFor(id));
    assert.deepEqual(v.free[id], tasks.freeFor(id));
    assert.deepEqual(v.todos[id], tasks.todosOf(id));
  }
  assert.deepEqual(v.free.main, tasks.freeFor('main'));
  assert.deepEqual(v.todos.main, tasks.todosOf('main'));
});

test('with the swarm\'s own rule (aliveFromSwarm) the backend knows who works: an owner no agent of the team is counts as gone', () => {
  project();
  made();
  tasks.startJob({ request: 'job', plan: 'p', managers: [{ id: 'm1', name: 'Facts', title: 'Research Manager', task: 'Facts.', done: ['one check'], needs: [] }] });
  tasks.forWorker('m1', { id: 'm1.w1', name: 'Alpha', task: 'Do it.', needs: [] });
  // asked here, the worker works: the manager keeping the list leaves its line alone
  assert.deepEqual(tasks.views(['m1']).open.m1.map((i) => i.id), ['T1']);
  // the backend's orchestrator has no team in this test, so m1.w1 is no agent there: its open line falls to the keeper,
  // without a question back to this side
  let asked = 0;
  tasks.setAgents({ alive: (id) => { asked++; return id === 'main' || id === 'user' || alive.has(id); }, aliveFromSwarm: true });
  assert.deepEqual(tasks.views(['m1']).open.m1.map((i) => i.id), ['T1', 'T2']);
  assert.equal(asked, 0);
});

test('a list that grows past its limit is refused with the way out; task files are longer than notes may be', () => {
  const ws = project();
  made();
  tasks.plan('main', { name: 'Big', items: Array.from({ length: 58 }, (_, i) => ({ text: 'Item number ' + (i + 1) })) });
  const over = tasks.act('main', { action: 'add', items: [{ text: 'x' }, { text: 'y' }, { text: 'z' }] });
  assert.match(over.error, /limit is 60.*second list/s);
  assert.match(tasks.plan('main', { name: 'Area two', goal: 'More', part_of: 'Big', items: [{ text: 'More' }] }), /Made Tasks\/Area two\.md/);
  assert.match(file(ws, 'Big'), /\[\[Area two\]\] More/);
  const long = brain.write({ brain: 'P', path: 'Tasks/long.md', body: Array.from({ length: 300 }, (_, i) => '- [ ] T' + (i + 1) + ' x').join('\n') });
  assert.equal(long.ok, true);
  const note = brain.write({ brain: 'P', path: 'Decisions/long.md', body: Array.from({ length: 300 }, (_, i) => 'line ' + i).join('\n') });
  assert.equal(note.ok, false);
});

test('task bookkeeping does not count as writing down what was learned', () => {
  project();
  made();
  const before = brain.writeCount();
  tasks.plan('main', { name: 'Job', items: [{ text: 'A' }] });
  tasks.act('main', { action: 'done', ids: ['T1'], result: 'ok' });
  assert.equal(brain.writeCount(), before);
  brain.write({ brain: 'P', path: 'Decisions/x.md', body: 'x\n\n- part of [[Home]]' });
  assert.equal(brain.writeCount(), before + 1);
});

test('the brain is always there: made, coloured by kind and seeded with what the project files say', () => {
  const ws = project({
    'README.md': '# Seahorse Atlas\n\n![badge](x.png)\n\nA small atlas of seahorse species.\n\n## Usage\nRun it.\n',
    'package.json': JSON.stringify({ name: 'atlas', version: '1.2.0', description: 'Seahorse atlas', main: 'src/index.js', scripts: { start: 'node src/index.js', test: 'node --test' }, dependencies: { express: '^4' } }),
    'src/index.js': 'console.log(1)\n', '.env': 'SECRET=1\n', 'node_modules/dep/index.js': 'x\n',
  });
  const r = start.ensure();
  assert.equal(r.ok, true);
  assert.equal(r.created, true);
  assert.equal(r.brain, path.basename(ws).replace(/[. ]+$/, ''));
  assert.deepEqual(r.seeded.sort(), ['Project/Layout.md', 'Project/Overview.md', 'Project/Stack and commands.md']);
  const dir = path.join(ws, 'Brains', r.brain);
  const layout = fs.readFileSync(path.join(dir, 'Project', 'Layout.md'), 'utf8');
  assert.match(layout, /`src\/`/);
  assert.match(layout, /`README\.md`/);
  assert.doesNotMatch(layout, /\.env|Brains/);
  const stack = fs.readFileSync(path.join(dir, 'Project', 'Stack and commands.md'), 'utf8');
  assert.match(stack, /`npm run start` — `node src\/index\.js`/);
  assert.match(stack, /`express`/);
  const overview = fs.readFileSync(path.join(dir, 'Project', 'Overview.md'), 'utf8');
  assert.match(overview, /A small atlas of seahorse species\./);
  assert.doesNotMatch(overview, /badge/);
  const groups = JSON.parse(fs.readFileSync(path.join(dir, '.zenith', 'graph.json'), 'utf8')).groups;
  assert.deepEqual(groups.slice(0, 5).map((g) => g.color), ['yellow', 'yellow', 'pink', 'blue', 'green']);
  assert.ok(groups.some((g) => /Tasks/.test(g.query) && g.color === 'yellow'));
  assert.ok(groups.some((g) => /Plan/.test(g.query)) && groups.some((g) => /Talk/.test(g.query) && g.color === 'pink'), 'the plan and the talk are groups of their own');
  // the second turn finds it, changes nothing, and seeds nothing again
  const again = start.ensure();
  assert.equal(again.created, false);
  assert.deepEqual(again.seeded, []);
  assert.equal(brain.list(r.brain).count, 4);
});

test('an empty project gets a brain with no invented notes; an older brain only gains the team\'s own colours (Tasks, Plan, Talk)', () => {
  project();
  const r = start.ensure();
  assert.equal(r.ok, true);
  assert.equal(r.created, true);
  assert.deepEqual(r.seeded, []);
  assert.equal(brain.list(r.brain).count, 1);
  const ws = project();
  brain.createBrain('Old');
  brain.setGroup('Old', { folder: 'Notes', color: 'yellow' });
  brain.write({ brain: 'Old', path: 'Notes/a.md', body: 'a\n\n- part of [[Home]]' });
  const e = start.ensure();
  assert.equal(e.created, false);
  const groups = JSON.parse(fs.readFileSync(path.join(ws, 'Brains', 'Old', '.zenith', 'graph.json'), 'utf8')).groups;
  const tasksGroup = groups.find((g) => /Tasks/.test(g.query));
  assert.ok(tasksGroup && tasksGroup.color !== 'yellow', 'the Tasks group takes a colour that is free');
  assert.equal(groups.find((g) => /Notes/.test(g.query)).color, 'yellow');
  assert.ok(groups.some((g) => /Plan/.test(g.query)) && groups.some((g) => /Talk/.test(g.query)), 'the plan and the talk get colours that are free');
  assert.ok(!groups.some((g) => /Decisions/.test(g.query)), 'an older brain keeps its own groups');
});

test('earlier lists with open items are offered to the next job', () => {
  project();
  made();
  tasks.plan('main', { name: 'Old job', items: [{ text: 'A' }, { text: 'B' }] });
  tasks.act('main', { action: 'done', ids: ['T1'], result: 'ok' });
  tasks.reset();
  assert.match(tasks.digest(), /Earlier task lists with open items: \[\[Old job\]\] \(1 open\)/);
  assert.match(tasks.read('main', {}), /Unfinished lists from earlier: Old job \(1 open\)/);
  assert.match(tasks.read('main', { file: 'Old job' }), /T2 B/);
});
