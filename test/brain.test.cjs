'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// The brains, without Electron: projects, several vaults per project, names, links, search, the
// short-note cap, the index that keeps the graph connected, moving a brain, and the project list.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const brain = require('../app/brain.cjs');
const projects = require('../app/projects.cjs');

let selected = '';
function workspace() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-brain-'));
  selected = '';
  brain.configure({ root: () => ws, selected: () => selected, onChange: () => {}, trash: async (abs) => fs.rmSync(abs, { recursive: true, force: true }) });
  return ws;
}

function withBrain(name = 'Main') {
  const ws = workspace();
  const made = brain.createBrain(name);
  assert.equal(made.ok, true);
  return ws;
}

test('a brain is a vault folder under the project, started with a Home note', () => {
  const ws = workspace();
  assert.deepEqual(brain.brains(), []);
  const r = brain.createBrain('Research', { purpose: 'Notes on token rotation.' });
  assert.equal(r.ok, true);
  assert.equal(r.id, 'Research');
  assert.ok(fs.existsSync(path.join(ws, 'Brains', 'Research', 'Home.md')));
  const data = brain.list('Research');
  assert.equal(data.exists, true);
  assert.equal(data.count, 1);
  assert.equal(data.notes[0].path, 'Home.md');
  assert.match(fs.readFileSync(path.join(ws, 'Brains', 'Research', 'Home.md'), 'utf8'), /Notes on token rotation\./);
  assert.deepEqual(brain.brains().map((b) => [b.name, b.notes]), [['Research', 1]]);
});

test('brain names are plain, unique and safe', () => {
  workspace();
  assert.equal(brain.createBrain('a/b').ok, false);
  assert.equal(brain.createBrain('..').ok, false);
  assert.equal(brain.createBrain('  ').ok, false);
  assert.equal(brain.createBrain('Design').ok, true);
  assert.equal(brain.createBrain('design').ok, false);
  assert.equal(brain.freshName('Untitled brain'), 'Untitled brain');
  brain.createBrain('Untitled brain');
  assert.equal(brain.freshName('Untitled brain'), 'Untitled brain 2');
});

test('the old single vault (Brain/) becomes the brain Main', () => {
  const ws = workspace();
  fs.mkdirSync(path.join(ws, 'Brain'));
  fs.writeFileSync(path.join(ws, 'Brain', 'Brain.md'), '---\ntitle: Brain\n---\nThe old home.\n');
  fs.writeFileSync(path.join(ws, 'Brain', 'Project.md'), 'The old project note.\n');
  assert.deepEqual(brain.brains().map((b) => [b.name, b.notes]), [['Main', 2]]);
  assert.equal(fs.existsSync(path.join(ws, 'Brain')), false);
  assert.ok(fs.existsSync(path.join(ws, 'Brains', 'Main', 'Home.md')));
  assert.ok(fs.existsSync(path.join(ws, 'Brains', 'Main', 'Project.md')));
  assert.equal(brain.list('Main').notes.find((n) => n.path === 'Home.md').title, 'Home');
});

test('a note carries its title, summary, colour and links; its file name is its title', () => {
  withBrain();
  const r = brain.write({
    path: 'Decisions/Refresh tokens rotate on use',
    title: 'Refresh tokens rotate on use',
    tags: ['Area/Auth', 'bad tag!'],
    color: 'blue',
    summary: 'A refresh token dies after one use.',
    body: 'We rotate refresh tokens on every use. The old token dies.\n\nSee [[Home]] and [[Session service|the service]].',
  });
  assert.equal(r.ok, true);
  assert.equal(r.path, 'Decisions/Refresh tokens rotate on use.md');
  assert.equal(r.brain, 'Main');
  assert.equal(r.color, 'blue');
  assert.deepEqual(r.tags, ['area/auth', 'bad-tag']);
  const read = brain.read('Main', 'Decisions/Refresh tokens rotate on use.md');
  assert.equal(read.title, 'Refresh tokens rotate on use');
  assert.deepEqual(read.links, ['Home', 'Session service']);
  assert.equal(read.summary, 'A refresh token dies after one use.');
});

test('updating a note keeps unknown frontmatter and refreshes the summary', () => {
  const ws = withBrain();
  const abs = path.join(ws, 'Brains', 'Main', 'keeping.md');
  fs.writeFileSync(abs, '---\ntitle: Keeping\nmood: careful\nupdated: 2020-01-01\n---\nold body\n');
  const r = brain.write({ path: 'keeping.md', body: 'A new first paragraph that is the summary now.\n', autoSummary: true });
  assert.equal(r.ok, true);
  const text = fs.readFileSync(abs, 'utf8');
  assert.match(text, /mood: careful/);
  assert.match(text, /summary: A new first paragraph/);
  assert.match(text, /updated: \d{4}-\d{2}-\d{2}/);
  assert.doesNotMatch(text, /updated: 2020-01-01/);
});

test('a note is kept short and paths stay inside the brain', () => {
  const ws = withBrain();
  assert.equal(brain.write({ path: 'huge.md', body: 'x'.repeat(brain.MAX_CHARS + 1) }).ok, false);
  assert.equal(brain.write({ path: 'wide.md', body: Array(brain.MAX_LINES + 1).fill('line').join('\n') }).ok, false);
  assert.equal(brain.write({ path: '../outside.md', body: 'no' }).ok, false);
  assert.equal(brain.write({ path: 'C:\\outside.md', body: 'no' }).ok, false);
  assert.equal(brain.write({ path: '.hidden/note.md', body: 'no' }).ok, false);
  assert.equal(brain.write({ path: 'Bad: name.md', body: 'no' }).ok, false);
  assert.equal(fs.existsSync(path.join(ws, 'Brains', 'outside.md')), false);
  assert.equal(fs.existsSync(path.join(ws, 'Brains', 'Main', 'huge.md')), false);
  // the maps (Home, Index) may be longer than a note
  assert.equal(brain.write({ path: 'Home.md', body: Array(brain.MAX_LINES + 20).fill('- [[x]]').join('\n') }).ok, true);
});

test('writing to a brain that does not exist is refused, and the first write can make one', () => {
  const ws = workspace();
  assert.equal(brain.write({ path: 'a.md', body: 'x' }).ok, false);
  const made = brain.write({ path: 'a.md', body: 'The first note.', createBrain: true });
  assert.equal(made.ok, true);
  assert.equal(made.brain, path.basename(ws));
  assert.equal(brain.write({ brain: 'Nope', path: 'a.md', body: 'x' }).ok, false);
});

test('reads and writes go to the selected brain; search covers every brain', () => {
  workspace();
  brain.createBrain('Alpha');
  brain.createBrain('Beta');
  selected = 'Beta';
  brain.write({ path: 'Facts/Sessions end after twelve hours.md', body: 'Sessions end after twelve hours.' });
  brain.write({ brain: 'Alpha', path: 'Facts/Invoices are monthly.md', body: 'Invoices are monthly and ignore sessions.' });
  assert.ok(brain.list('Beta').notes.some((n) => n.path === 'Facts/Sessions end after twelve hours.md'));
  assert.ok(!brain.list('Alpha').notes.some((n) => n.path === 'Facts/Sessions end after twelve hours.md'));
  const everywhere = brain.search('sessions');
  assert.deepEqual([...new Set(everywhere.map((n) => n.brain))].sort(), ['Alpha', 'Beta']);
  assert.equal(brain.search('sessions', 8, 'Alpha').every((n) => n.brain === 'Alpha'), true);
  assert.equal(brain.search('sessions', 8, 'Alpha').length, 1);
  assert.equal(brain.read('', 'Facts/Sessions end after twelve hours.md').ok, true);
  assert.equal(brain.resolveName(''), 'Beta');
  selected = 'Gone';
  assert.equal(brain.resolveName(''), 'Alpha');
});

test('search ranks titles and words and finds body text', () => {
  withBrain();
  brain.write({ path: 'Auth model.md', body: 'Sessions end after twelve hours.' });
  brain.write({ path: 'Billing model.md', body: 'Invoices are monthly; auth is not involved.' });
  brain.write({ path: 'A note.md', body: 'A stale session is the symptom.' });
  assert.equal(brain.search('stale session')[0].path, 'A note.md');
  assert.equal(brain.search('billing')[0].path, 'Billing model.md');
  assert.equal(brain.search('nothing-here-at-all').length, 0);
});

test('a new note nothing links to is listed in Home under its folder; linked ones are left alone', () => {
  const ws = withBrain();
  const a = brain.write({ path: 'Decisions/Use SQLite.md', summary: 'SQLite holds the local data.', body: 'We use SQLite.', autoLink: true });
  assert.equal(a.indexed, 'Home.md');
  let home = fs.readFileSync(path.join(ws, 'Brains', 'Main', 'Home.md'), 'utf8');
  assert.match(home, /## Decisions\n- \[\[Use SQLite\]\] — SQLite holds the local data\./);
  const b = brain.write({ path: 'Decisions/Use WAL mode.md', summary: 'WAL for concurrent reads.', body: 'Follows [[Use SQLite]].', autoLink: true });
  assert.equal(b.indexed, 'Home.md');
  home = fs.readFileSync(path.join(ws, 'Brains', 'Main', 'Home.md'), 'utf8');
  assert.match(home, /- \[\[Use SQLite\]\][^\n]*\n- \[\[Use WAL mode\]\]/);
  // a note an existing note already links to is not listed again
  brain.write({ path: 'Gotchas/Locked database.md', body: 'Seen with [[Use SQLite]]. See [[Mutex]].', autoLink: true });
  const c = brain.write({ path: 'Mutex.md', body: 'Needed around writes.', autoLink: true });
  assert.equal(c.indexed, null);
  assert.deepEqual(brain.deadLinks({ name: 'Main', dir: path.join(ws, 'Brains', 'Main') }, 'Gotchas/Locked database.md'), []);
  // a folder Index.md takes the entries of its folder
  brain.write({ path: 'How-to/Index.md', body: '# How-to\n' });
  const d = brain.write({ path: 'How-to/Run the tests.md', summary: 'npm test.', body: 'Run `npm test`.', autoLink: true });
  assert.equal(d.indexed, 'How-to/Index.md');
  assert.match(fs.readFileSync(path.join(ws, 'Brains', 'Main', 'How-to', 'Index.md'), 'utf8'), /\[\[Run the tests\]\]/);
});

test('a write reports the links that point at nothing', () => {
  withBrain();
  const r = brain.write({ path: 'Gotchas/Build fails.md', body: 'Caused by [[Missing note]] and [[Home]].', autoLink: true });
  assert.deepEqual(r.dead, ['Missing note']);
});

test('notes are created named after their title, unique, in a folder when asked', () => {
  withBrain();
  brain.mkdir('Main', 'Ideas');
  const a = brain.create({ folder: 'Ideas', title: 'A good idea' });
  const b = brain.create({ folder: 'Ideas', title: 'A good idea' });
  assert.equal(a.ok, true);
  assert.equal(a.path, 'Ideas/A good idea.md');
  assert.equal(b.path, 'Ideas/A good idea 2.md');
  assert.ok(brain.list('Main').folders.includes('Ideas'));
  const odd = brain.create({ title: 'What: why? / how' });
  assert.equal(odd.ok, true);
  assert.equal(odd.path, 'What- why- - how.md');
});

test('appending adds to the body and still respects the cap', () => {
  withBrain();
  brain.write({ path: 'log.md', body: '## 12 Nov\n- first' });
  const r = brain.write({ path: 'log.md', body: '## 13 Nov\n- second', append: true });
  assert.equal(r.ok, true);
  assert.match(brain.read('Main', 'log.md').body, /first[\s\S]*second/);
  assert.equal(brain.write({ path: 'log.md', body: 'x'.repeat(6000), append: true }).ok, false);
});

test('removing a note removes its row from the list', () => {
  withBrain();
  brain.write({ path: 'gone.md', body: 'Temporary.' });
  assert.equal(brain.remove('Main', 'gone.md').ok, true);
  assert.equal(brain.list('Main').notes.some((n) => n.path === 'gone.md'), false);
  assert.equal(brain.remove('Main', 'gone.md').ok, false);
});

test('the digest names every brain, the selected one and a place to start', () => {
  workspace();
  assert.match(brain.digest(), /no brain yet/);
  brain.createBrain('Main');
  brain.createBrain('Research');
  selected = 'Research';
  brain.write({ brain: 'Research', path: 'Facts/One fact.md', body: 'A fact.' });
  const text = brain.digest();
  assert.match(text, /Brains in this project \(2\): Main \(1 note\), Research \(2 notes\)\. Selected: Research\./);
  assert.match(text, /Research — start at Home\.md · groups: Facts \(blue\)/);
  assert.match(text, /Facts\/One fact\.md \(One fact\)/);
  assert.ok(text.length < 1800);
});

test('the graph joins notes by their links once per pair, and shows missing notes as faint nodes', () => {
  withBrain();
  brain.write({ path: 'Alpha.md', body: 'To [[Beta]] and [[Gamma|the third]].' });
  brain.write({ path: 'Beta.md', body: 'Back to [[Alpha]].' });
  brain.write({ path: 'Gamma.md', body: 'Nowhere. [[Missing]]' });
  const g = brain.graph('Main');
  assert.equal(g.brain, 'Main');
  const notes = g.nodes.filter((n) => n.type === 'note');
  assert.equal(notes.length, 4);                           // Home + three
  assert.deepEqual(g.nodes.filter((n) => n.type === 'unresolved').map((n) => n.title), ['Missing']);
  const pair = (x, y) => g.edges.filter((e) => (e.source === x && e.target === y) || (e.source === y && e.target === x));
  assert.equal(pair('Alpha.md', 'Beta.md').length, 1);
  assert.equal(pair('Alpha.md', 'Beta.md')[0].both, true);
  assert.equal(pair('Alpha.md', 'Gamma.md').length, 1);
  assert.equal(pair('Gamma.md', 'unresolved:Missing').length, 1);
  assert.equal(new Set(g.edges.map((e) => [e.source, e.target].sort().join('|'))).size, g.edges.length);
});

test('a brain can be renamed and moved to another project, notes intact', async () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-proj-a-'));
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-proj-b-'));
  brain.configure({ root: () => a, selected: () => '', onChange: () => {}, trash: async (abs) => fs.rmSync(abs, { recursive: true, force: true }) });
  brain.createBrain('Design');
  brain.write({ brain: 'Design', path: 'Concepts/Grid.md', body: 'A twelve column grid.' });
  assert.equal(brain.renameBrain('Design', 'Design system').ok, true);
  assert.deepEqual(brain.brainNames(), ['Design system']);
  assert.equal(brain.renameBrain('Design system', 'bad/name').ok, false);
  const moved = brain.moveBrain('Design system', a, b);
  assert.equal(moved.ok, true);
  assert.deepEqual(brain.brainNames(a), []);
  assert.deepEqual(brain.brainNames(b), ['Design system']);
  assert.ok(fs.existsSync(path.join(b, 'Brains', 'Design system', 'Concepts', 'Grid.md')));
  // a name taken in the target project gets a number
  brain.createBrain('Design system', { project: a });
  const again = brain.moveBrain('Design system', a, b);
  assert.equal(again.id, 'Design system 2');
  assert.equal(brain.moveBrain('Design system', a, a).ok, false);
  const gone = await brain.removeBrain('Design system', b);
  assert.equal(gone.ok, true);
  assert.deepEqual(brain.brainNames(b), ['Design system 2']);
});

test('every top-level folder becomes a group with the next free colour, kept in the vault', () => {
  const ws = withBrain();
  assert.deepEqual(brain.groups('Main').groups, []);
  const a = brain.write({ path: 'Decisions/Use SQLite.md', body: 'We use SQLite.', autoLink: true });
  const b = brain.write({ path: 'Gotchas/Locked database.md', body: 'Seen with [[Use SQLite]].', autoLink: true });
  const c = brain.write({ path: 'Decisions/Use WAL mode.md', body: 'WAL.', autoLink: true });
  assert.deepEqual(a.newGroup, { folder: 'Decisions', color: 'blue' });
  assert.deepEqual(b.newGroup, { folder: 'Gotchas', color: 'green' });
  assert.equal(c.newGroup, null);                                          // the folder already has its group
  assert.equal(brain.write({ path: 'Loose note.md', body: 'x', autoLink: true }).newGroup, null);   // the root has no group
  assert.deepEqual(brain.groups('Main').groups, [{ query: 'path:Decisions/', color: 'blue' }, { query: 'path:Gotchas/', color: 'green' }]);
  const file = path.join(ws, 'Brains', 'Main', '.zenith', 'graph.json');
  assert.ok(fs.existsSync(file));
  // the settings folder is not a note
  assert.equal(brain.list('Main').notes.some((n) => n.path.startsWith('.zenith')), false);
  // the graph carries the groups, and a folder with a space is quoted
  assert.equal(brain.graph('Main').groups.length, 2);
  brain.write({ path: 'Old notes/Idea.md', body: 'x', autoLink: true });
  assert.ok(brain.groups('Main').groups.some((g) => g.query === 'path:"Old notes/"'));
});

test('an agent colours a folder on purpose; a nested folder goes before its parent', () => {
  withBrain();
  brain.write({ path: 'Decisions/Use SQLite.md', body: 'x', autoLink: true });
  assert.equal(brain.setGroup('Main', { folder: 'Decisions', color: 'green' }).ok, true);
  assert.equal(brain.setGroup('Main', { folder: 'Decisions/Auth', color: 'red' }).ok, true);
  const list = brain.groups('Main').groups;
  assert.deepEqual(list.map((g) => g.query + ' ' + g.color), ['path:Decisions/Auth/ red', 'path:Decisions/ green']);
  assert.equal(brain.setGroup('Main', { folder: 'Decisions', color: 'teal' }).ok, false);
  assert.equal(brain.setGroup('Main', { folder: '../x', color: 'red' }).ok, false);
  assert.equal(brain.setGroup('Nope', { folder: 'Decisions', color: 'red' }).ok, false);
  assert.equal(brain.removeGroup('Main', { folder: 'Decisions/Auth' }).ok, true);
  assert.equal(brain.removeGroup('Main', { folder: 'Decisions/Auth' }).ok, false);
  assert.match(brain.digest(), /groups: Decisions \(green\)/);
});

test('a group the user took off the list stays off, and the panel can replace the whole list', () => {
  withBrain();
  brain.write({ path: 'Decisions/A.md', body: 'x', autoLink: true });
  brain.write({ path: 'Gotchas/B.md', body: 'x', autoLink: true });
  const mine = [{ query: 'path:Decisions/', color: 'pink' }, { query: 'tag:#auth', color: 'cyan' }, { query: '  ', color: 'red' }, { query: 'x', color: 'nope' }];
  const saved = brain.saveGroups('Main', mine);
  assert.equal(saved.ok, true);
  assert.deepEqual(saved.groups, [{ query: 'path:Decisions/', color: 'pink' }, { query: 'tag:#auth', color: 'cyan' }]);
  brain.write({ path: 'Gotchas/C.md', body: 'x', autoLink: true });             // Gotchas was taken off: no new group
  assert.equal(brain.groups('Main').groups.some((g) => g.query === 'path:Gotchas/'), false);
  brain.setGroup('Main', { folder: 'Gotchas', color: 'orange' });                // asking for it brings it back
  assert.equal(brain.groups('Main').groups.some((g) => g.query === 'path:Gotchas/'), true);
});

test('a vault met for the first time gets a group per folder that holds notes', () => {
  const ws = withBrain();
  fs.mkdirSync(path.join(ws, 'Brains', 'Main', 'Project'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'Brains', 'Main', 'Project', 'Overview.md'), 'An old note.\n');
  fs.mkdirSync(path.join(ws, 'Brains', 'Main', 'Empty'), { recursive: true });
  assert.deepEqual(brain.groups('Main').groups, [{ query: 'path:Project/', color: 'blue' }]);
});

test('an operation can run against a given project instead of the active one', () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-in-a-'));
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-in-b-'));
  brain.configure({ root: () => a, selected: () => '', onChange: () => {} });
  brain.createBrain('Notes', { project: a });
  brain.createBrain('Notes', { project: b });
  brain.write({ brain: 'Notes', path: 'Only in A.md', body: 'x' });
  const seenInB = brain.inProject(b, () => brain.list('Notes').notes.map((n) => n.path));
  assert.deepEqual(seenInB, ['Home.md']);
  assert.equal(brain.inProject(b, () => brain.write({ brain: 'Notes', path: 'Only in B.md', body: 'y' }).ok), true);
  assert.ok(fs.existsSync(path.join(b, 'Brains', 'Notes', 'Only in B.md')));
  assert.equal(fs.existsSync(path.join(a, 'Brains', 'Notes', 'Only in B.md')), false);
  assert.equal(brain.root(), a);                                           // the active project is back
  assert.throws(() => brain.inProject(b, () => { throw new Error('boom'); }), /boom/);
  assert.equal(brain.root(), a);
});

test('the frontmatter splitter leaves a plain Markdown note alone', () => {
  const plain = brain.splitText('# Title\n\nBody.\n');
  assert.equal(plain.has, false);
  assert.equal(plain.body, '# Title\n\nBody.\n');
  const withHead = brain.splitText('---\ntitle: X\n---\nbody');
  assert.equal(withHead.has, true);
  assert.equal(withHead.body, 'body');
});

/* ---------- projects ---------- */

function registry() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-data-'));
  const base = path.join(data, 'projects');
  const legacy = { value: null };
  projects.configure({ file: () => path.join(data, 'projects.json'), legacy: () => legacy.value, base: () => base, notify: () => {} });
  return { data, base, legacy };
}

test('a project is named by the user and gets its own folder', () => {
  const { base } = registry();
  const r = projects.create('Space Game');
  assert.equal(r.ok, true);
  assert.equal(r.project.name, 'Space Game');
  assert.equal(r.project.path, path.join(base, 'Space Game'));
  assert.ok(fs.existsSync(r.project.path));
  assert.equal(projects.activePath(), r.project.path);
  assert.equal(projects.create('space game').ok, false);
  assert.equal(projects.create('   ').ok, false);
  const odd = projects.create('Plans: 2026 / Q1?');
  assert.equal(odd.ok, true);
  assert.equal(odd.project.name, 'Plans: 2026 / Q1?');
  assert.equal(path.basename(odd.project.path), 'Plans- 2026 - Q1-');
});

test('an existing folder becomes a project; projects can be renamed, selected and taken off the list', () => {
  const { data } = registry();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-existing-'));
  const a = projects.add(folder, 'Website');
  assert.equal(a.ok, true);
  assert.equal(projects.list().projects.length, 1);
  const again = projects.add(folder);
  assert.equal(projects.list().projects.length, 1);
  assert.equal(again.project.id, a.project.id);
  const b = projects.create('App');
  assert.equal(projects.active().name, 'App');
  assert.equal(projects.select(a.project.id).ok, true);
  assert.equal(projects.active().name, 'Website');
  assert.equal(projects.rename(a.project.id, 'App').ok, false);
  assert.equal(projects.rename(a.project.id, 'Site').ok, true);
  projects.pickBrain('Main');
  assert.equal(projects.selectedBrain(), 'Main');
  projects.select(b.project.id);
  assert.equal(projects.selectedBrain(), '');
  projects.select(a.project.id);
  assert.equal(projects.selectedBrain(), 'Main');       // each project remembers its brain
  assert.equal(projects.remove(b.project.id).ok, true);
  assert.ok(fs.existsSync(b.project.path));              // only the list entry goes
  // it all survives a restart
  projects.configure({ file: () => path.join(data, 'projects.json'), legacy: () => null, base: () => path.join(data, 'projects') });
  assert.equal(projects.list().projects.length, 1);
  assert.equal(projects.active().name, 'Site');
  assert.equal(projects.selectedBrain(), 'Main');
});

test('the workspace of an older version is adopted as the first project', () => {
  const { legacy } = registry();
  legacy.value = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-legacy-'));
  const list = projects.list();
  assert.equal(list.projects.length, 1);
  assert.equal(list.projects[0].path, legacy.value);
  assert.equal(list.projects[0].name, path.basename(legacy.value));
  assert.equal(projects.activePath(), legacy.value);
});
