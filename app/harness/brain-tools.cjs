'use strict';

// Brain tools: what an agent needs on the project's brains (Obsidian-style vaults).
// The reading tools are offered in plan mode too; brain_write and brain_new only while Brain mode is on.
// Every tool can name a brain; without a name, reading goes through all brains of the project and
// writing goes to the brain the user has selected.

const brain = require('../brain.cjs');
const tasks = require('../brain-tasks.cjs');

const S = {
  str: (description, extra) => ({ type: 'string', description, ...(extra || {}) }),
  arr: (description, items) => ({ type: 'array', description, items }),
  obj: (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false }),
};

const BRAIN = S.str('Name of the brain. Leave out to use all brains of the project (search) or the selected one (everything else).');

const SEARCH = {
  name: 'brain_search',
  description: 'Search the project\'s brains before you explore, decide or ask: they hold what earlier agents learned, chose and got wrong. Searches every brain of the project at once and returns brain, path, title and a snippet. Query with the nouns of your task: a feature, a file, an error message, a library.',
  parameters: S.obj({
    query: S.str('Words to look for.'),
    brain: BRAIN,
    limit: { type: 'integer', description: 'How many notes to return (1-20, default 8).' },
  }, ['query']),
};

const READ = {
  name: 'brain_read',
  description: 'Read one brain note in full. Notes are short by rule, so this is cheap; read the note before you change it or build on it. Give the brain from the search result, or leave it out and the selected brain is tried first, then the others.',
  parameters: S.obj({
    path: S.str('Note path inside the brain, like Decisions/Refresh tokens rotate on use.md.'),
    brain: BRAIN,
  }, ['path']),
};

const LIST = {
  name: 'brain_list',
  description: 'See the shape of the project\'s brains: which brains exist, their folders, and the notes of one brain with one-line summaries. Use it when you do not know what is there, then brain_read or brain_search what matters.',
  parameters: S.obj({
    brain: S.str('Name of the brain to open. Leave out to see all brains and the selected one in outline.'),
    folder: S.str('Only notes in this folder.'),
    limit: { type: 'integer', description: 'How many notes to list (1-200, default 80).' },
  }),
};

const WRITE = {
  name: 'brain_write',
  description: 'Write or update one short note while you work: a decision and why, a verified fact, a how-to, a gotcha, a source, a concept. The file name is the title (Decisions/Refresh tokens rotate on use.md) and links are [[Refresh tokens rotate on use]]. One note answers one thing and stays under 140 lines / 6000 characters. Search first and update the note that covers it. Link every note to at least two others. A new note is listed in Home.md for you, and the answer names links that point at nothing yet.',
  parameters: S.obj({
    path: S.str('Note path inside the brain; the file name is the title, like Decisions/Refresh tokens rotate on use.md. Reuse the existing path to update.'),
    body: S.str('The Markdown body, without frontmatter: the answer first, the facts, the [[links]].'),
    summary: S.str('One line for retrieval and for the index. Omit to derive it from the body.'),
    brain: BRAIN,
    title: S.str('Only when the title must differ from the file name.'),
    color: S.str('Optional colour of the note\'s dot: red, orange, yellow, green, cyan, blue, purple, pink.'),
    tags: S.arr('Optional Obsidian tags, lowercase, without the #. Most notes need none.', S.str('A tag.')),
    append: { type: 'boolean', description: 'Add the body to the end of the note instead of replacing it (for a log or a table).' },
  }, ['path', 'body']),
};

const NEW = {
  name: 'brain_new',
  description: 'Make a new brain: an empty Obsidian-style vault with a Home.md. Use one brain per subject (the project itself, a research topic, a design system). Check brain_list first; never make a second brain for the same subject. Pass the returned name as brain in brain_write.',
  parameters: S.obj({
    name: S.str('A short name for the subject, without slashes or colons.'),
    purpose: S.str('One line: what this brain is for. It becomes the first line of Home.md.'),
  }, ['name']),
};

const GROUP = {
  name: 'brain_group',
  description: 'Colour a group of a brain. A group is a folder (Decisions, Gotchas, Project…) whose notes share one colour in the graph, so the user and every agent see the vault as coloured clusters and find their way. Every top-level folder gets a colour automatically with its first note; call this to choose colours that mean something (for example red for Gotchas, green for Decisions) or to colour a sub-folder. The answer lists the brain\'s groups.',
  parameters: S.obj({
    folder: S.str('The folder of the group, like Decisions or Decisions/Auth.'),
    color: S.str('red, orange, yellow, green, cyan, blue, purple or pink.', { enum: ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'] }),
    brain: BRAIN,
    remove: { type: 'boolean', description: 'Take the group off instead of colouring it.' },
  }, ['folder']),
};

// The todo list lives in the brain: Tasks/<list>.md, a Markdown checklist (brain-tasks.cjs). One for the job
// (the lead's), one for each manager; workers claim, tick and extend their manager's.
const TASKS = {
  name: 'brain_tasks',
  description: 'Read the team\'s todo lists in the brain (Tasks/): each item with its state, who has it, what is free to take now, and the result of the finished ones. Read it when you start, before you pick the next piece and before you report. Without file you get your own list and the job\'s; with file any list, including unfinished lists from earlier work.',
  parameters: S.obj({
    file: S.str('A task file by name, like Deck look. Leave out for your own list and the job\'s.'),
    show: S.str('open (default: what is not finished), mine (only your items) or all.', { enum: ['open', 'mine', 'all'] }),
  }),
};

const TASK_PLAN = {
  name: 'brain_task_plan',
  description: 'Make a task file in the brain (Tasks/<name>.md): a todo list the team coordinates on. One line per piece of work, each something that can be checked off ("Slide 3 shows the chart and loads without console errors"). A manager makes the list its workers claim, tick and extend; a lead working without a team makes the list of the job. team_start already makes the job\'s list and one per manager, so use this for a list of your own: an area, a phase, a job done alone. The list is linked into the brain and shows in the graph.',
  parameters: S.obj({
    name: S.str('What the list covers, short: the job or the area. It becomes the file name.'),
    goal: S.str('One line: what is done when every item is ticked.'),
    items: S.arr('The pieces of work, in order. Up to 60.', S.obj({
      text: S.str('The item, one imperative line.'),
      owner: S.str('Who takes it: an agent id like m1.w2, lead or user. Leave out for an item anyone can claim.'),
      after: S.arr('Item numbers that must be done first, like ["T1"].', S.str('An item number.')),
    }, ['text'])),
    part_of: S.str('The task file this list belongs to (default: your own list or the job\'s).'),
  }, ['name', 'items']),
};

const TASK = {
  name: 'brain_task',
  description: 'Work the todo list in the brain. claim: take items before you start them (others see you have them). done: tick items you have checked, with the result (a path, a command that passed). block: you cannot go on; say what is in the way. add: put in the items the work shows are missing; anyone may, that is how the list grows. assign: give items to a teammate (they are told). reopen: put a finished item back. drop: take an item off, with the reason. The answer shows the progress and what is free to take next. Without file it works on your own list.',
  parameters: S.obj({
    action: S.str('claim, done, block, add, assign, reopen or drop.', { enum: ['claim', 'done', 'block', 'add', 'assign', 'reopen', 'drop'] }),
    ids: S.arr('Item numbers, like ["T2","T3"] (claim, done, block, assign, reopen, drop).', S.str('An item number.')),
    result: S.str('done: what proves it (a path, a command that passed). block, drop: the reason. reopen: what is wrong.'),
    text: S.str('add: one new item, one imperative line.'),
    items: S.arr('add: several new items at once.', S.obj({
      text: S.str('The item.'),
      owner: S.str('An agent id like m1.w2, lead or user; leave out for an item anyone can claim.'),
      after: S.arr('Item numbers that must be done first.', S.str('An item number.')),
    }, ['text'])),
    owner: S.str('assign: who gets the items (an agent id like m1.w2, lead or user). add with text: who takes the new item.'),
    file: S.str('The task file by name. Leave out for your own list.'),
  }, ['action']),
};

function defsFor(write) {
  return write ? [SEARCH, READ, LIST, TASKS, WRITE, NEW, GROUP, TASK_PLAN, TASK] : [SEARCH, READ, LIST, TASKS];
}

const NAMES = new Set([SEARCH.name, READ.name, LIST.name, WRITE.name, NEW.name, GROUP.name, TASKS.name, TASK_PLAN.name, TASK.name]);

const NO_PROJECT = 'No project is open, so there are no brains. Ask the user to create a project with New Folder.';
const label = (r) => '[' + r.brain + '] ' + r.path;

function outline(data, folder, limit) {
  let notes = data.notes;
  const dir = String(folder || '').replace(/^\/+|\/+$/g, '');
  if (dir) notes = notes.filter((n) => n.path.startsWith(dir + '/'));
  if (!notes.length) return 'No notes' + (dir ? ' in ' + dir + '/' : '') + ' in ' + data.brain + '.';
  const lines = [data.brain + ' — ' + notes.length + ' note' + (notes.length === 1 ? '' : 's') + (dir ? ' in ' + dir + '/' : '') + '.'];
  let last = null;
  for (const note of notes.slice(0, limit)) {
    const at = note.path.includes('/') ? note.path.slice(0, note.path.lastIndexOf('/')) : '';
    if (at !== last && at) lines.push(at + '/');
    last = at;
    lines.push('  ' + note.path + (note.summary ? ' — ' + note.summary : ''));
  }
  if (notes.length > limit) lines.push('… and ' + (notes.length - limit) + ' more; narrow it with folder.');
  return lines.join('\n');
}

function listText(args) {
  const names = brain.brainNames();
  if (!names.length) return 'This project has no brain yet. Make one with brain_new.';
  const limit = Math.max(1, Math.min(200, Number(args && args.limit) || 80));
  const named = String((args && args.brain) || '').trim();
  if (named) {
    const data = brain.list(named);
    if (!data.exists) return { error: 'No brain called “' + named + '”. Brains in this project: ' + names.join(', ') + '.' };
    return outline(data, args && args.folder, limit);
  }
  const selected = brain.resolveName('');
  const head = names.map((n) => {
    const d = brain.list(n);
    return n + ' (' + d.count + ')' + (n === selected ? ' ← selected' : '');
  });
  return 'Brains in this project: ' + head.join(', ') + '.\n\n' + outline(brain.list(selected), args && args.folder, limit);
}

// Which brain holds a note: the one named, else the selected one, else the only other brain that has it.
function whereIs(notePath, named) {
  if (String(named || '').trim()) return { brain: String(named).trim() };
  const names = brain.brainNames();
  const selected = brain.resolveName('');
  const order = [selected, ...names.filter((n) => n !== selected)].filter(Boolean);
  const hits = order.filter((n) => brain.read(n, notePath).ok);
  if (hits.length > 1 && hits[0] !== selected) return { error: 'More than one brain has that note: ' + hits.join(', ') + '. Name the brain.' };
  return { brain: hits[0] || selected || '' };
}

async function call(agent, name, args) {
  const a = args || {};
  if (!NAMES.has(name)) return { error: 'Unknown brain tool.' };
  if (!brain.root()) return { error: NO_PROJECT };
  try {
    if (name === 'brain_list') return listText(a);
    if (name === 'brain_tasks') return tasks.read(agent, a);
    if (name === 'brain_task_plan') return tasks.plan(agent, a);
    if (name === 'brain_task') return tasks.act(agent, a);
    if (name === 'brain_new') {
      const r = brain.createBrain(a.name, { purpose: a.purpose });
      if (!r.ok) return { error: r.error + (r.id ? ' Use it as brain: “' + r.id + '”.' : '') };
      return 'Made the brain “' + r.name + '” with Home.md. Write its notes with brain_write and brain: “' + r.name + '” (seed it as the brain-start skill says). Its folders are its groups: each gets a colour in the graph, and brain_group chooses it.';
    }
    if (name === 'brain_search') {
      const query = String(a.query || '').trim();
      if (!query) return { error: 'Give brain_search a query.' };
      if (!brain.brainNames().length) return 'This project has no brain yet, so nothing is recorded. Make one with brain_new when you have something to keep.';
      const found = brain.search(query, a.limit, a.brain);
      if (!found.length) return 'Nothing recorded in the brains matches “' + query + '”. Use brain_list to see what they hold, or go on and write what you learn.';
      return found.map((n, i) => (i + 1) + '. ' + label(n) + ' — ' + n.title + '\n   ' + (n.snippet || n.summary || '')).join('\n');
    }
    if (name === 'brain_read') {
      const where = whereIs(a.path, a.brain);
      if (where.error) return { error: where.error };
      const r = brain.read(where.brain, a.path);
      if (!r.ok) return { error: r.error + (brain.brainNames().length > 1 ? ' Brains: ' + brain.brainNames().join(', ') + '.' : '') };
      return label(r) + ' — ' + r.title + '\nUpdated ' + r.updated + (r.links.length ? ' · links: ' + r.links.map((l) => '[[' + l + ']]').join(', ') : '') +
        '\n\n' + r.body + (r.body.length > 9000 ? '\n\n[note cut; open it in the brain]' : '');
    }
    if (name === 'brain_write') {
      let body = String(a.body == null ? '' : a.body);
      if (/^---\n/.test(body)) body = brain.splitText(body).body;
      // The plan and the threads are kept by Zenith in their own format: the tools below write them, a note written by hand would break them.
      const rel = String(a.path || '').replace(/\\/g, '/').replace(/^\.?\/+/, '');
      if (brain.isPlanNote(rel)) return { error: 'Plan/ is the job\'s plan, kept by Zenith: the lead changes it with blueprint_write (say what changed and why). To propose a change, write to the lead with brain_talk.' };
      if (brain.isTalkNote(rel)) return { error: 'Talk/ holds the team\'s threads, kept by Zenith: add to one with brain_talk (topic, text), read them with brain_talks.' };
      const r = brain.write({
        brain: a.brain, path: a.path, title: a.title, tags: a.tags, summary: a.summary, color: a.color,
        body, append: a.append === true, autoLink: true, createBrain: true, by: String(agent || 'agent'),
      });
      if (!r.ok) return { error: r.error };
      const lines = [(r.created ? 'Created ' : 'Updated ') + label(r) + ' (' + r.lines + ' lines, ' + r.chars + ' characters).'];
      if (r.indexed) lines.push('Listed in ' + r.indexed + ' because nothing linked to it yet; link it from the notes it belongs with.');
      if (r.dead && r.dead.length) lines.push('Dead links: ' + r.dead.map((l) => '[[' + l + ']]').join(', ') + ' — create those notes or correct the names.');
      if (!r.links || !r.links.length) lines.push('This note links to nothing. Add [[links]] to the notes it relates to.');
      if (r.newGroup) lines.push('New group “' + r.newGroup.folder + '” (' + r.newGroup.color + '). Choose another colour with brain_group if the colour should mean something.');
      if (!r.path.includes('/') && !/^(home|index)\.md$/i.test(r.path)) lines.push('This note is in no group: move it into a folder (Project, Decisions, How-to, Gotchas, Concepts or Sources) so the graph colours it with its kind.');
      return lines.join('\n');
    }
    if (name === 'brain_group') {
      const named = String(a.brain || '').trim();
      const target = named || brain.resolveName('');
      if (!target) return { error: 'This project has no brain yet. Make one with brain_new.' };
      const r = a.remove === true ? brain.removeGroup(target, { folder: a.folder }) : brain.setGroup(target, { folder: a.folder, color: a.color });
      if (!r.ok) return { error: r.error };
      const list = r.groups.map((g) => brain.groupName(g) + ' (' + g.color + ')').join(', ') || 'none';
      return (a.remove === true ? 'Took off the group “' + String(a.folder).replace(/\/+$/, '') + '”. ' : 'Group “' + String(a.folder).replace(/\/+$/, '') + '” is ' + String(a.color).toLowerCase() + '. ') + '[' + r.brain + '] groups: ' + list + '.';
    }
  } catch (e) {
    return { error: (e && e.message) || 'The brain tool failed.' };
  }
  return { error: 'Unknown brain tool.' };
}

module.exports = { defsFor, call, NAMES };
