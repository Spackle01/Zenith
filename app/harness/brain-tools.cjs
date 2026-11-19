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

const BRAIN = S.str('Brain name. Default: selected (search: all).');

const SEARCH = {
  name: 'brain_search',
  description: 'Search project brains before exploring, deciding or asking (captures prior lessons and choices). Query with task nouns; returns brain, path, title, snippet.',
  parameters: S.obj({
    query: S.str('Search words.'),
    brain: BRAIN,
    limit: { type: 'integer', description: 'Max notes (1-20, default 8).' },
  }, ['query']),
};

const READ = {
  name: 'brain_read',
  description: 'Read one brain note in full before editing or building on it. Omit brain to try selected first, then others.',
  parameters: S.obj({
    path: S.str('Note path, e.g. Decisions/Refresh tokens rotate on use.md.'),
    brain: BRAIN,
  }, ['path']),
};

const LIST = {
  name: 'brain_list',
  description: 'List project brains and note summaries. Use to discover contents before brain_read/brain_search.',
  parameters: S.obj({
    brain: S.str('Brain to list; default all brains in outline plus selected.'),
    folder: S.str('Filter to folder.'),
    limit: { type: 'integer', description: 'Max notes (1-200, default 80).' },
  }),
};

const WRITE = {
  name: 'brain_write',
  description: 'Write or update one short note (<140 lines / 6000 chars): decision, fact, how-to, gotcha, source or concept. Filename is title, links are [[Title]]. Search and update existing notes first; link >=2 notes. Updates Home.md and reports dead links.',
  parameters: S.obj({
    path: S.str('Note path, e.g. Decisions/Refresh tokens rotate on use.md (reuse to update).'),
    body: S.str('Markdown body without frontmatter: answer first, facts, [[links]].'),
    summary: S.str('One-line index summary; omit to auto-derive.'),
    brain: BRAIN,
    title: S.str('Only if title differs from filename.'),
    color: S.str('Optional dot colour (red, orange, yellow, green, cyan, blue, purple, pink).'),
    tags: S.arr('Optional lowercase tags without #.', S.str('Tag.')),
    append: { type: 'boolean', description: 'Append to note instead of replacing (for logs/tables).' },
  }, ['path', 'body']),
};

const NEW = {
  name: 'brain_new',
  description: 'Create a new brain vault (with Home.md), one per subject; check brain_list first to avoid duplicates.',
  parameters: S.obj({
    name: S.str('Short subject name (no slashes/colons).'),
    purpose: S.str('One line for Home.md.'),
  }, ['name']),
};

const GROUP = {
  name: 'brain_group',
  description: 'Colour a brain folder group in the graph (e.g. red Gotchas, green Decisions) or sub-folder; returns group list.',
  parameters: S.obj({
    folder: S.str('Group folder, e.g. Decisions or Decisions/Auth.'),
    color: S.str('red, orange, yellow, green, cyan, blue, purple or pink.', { enum: ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'] }),
    brain: BRAIN,
    remove: { type: 'boolean', description: 'Remove group colouring.' },
  }, ['folder']),
};

// The todo list lives in the brain: Tasks/<list>.md, a Markdown checklist (brain-tasks.cjs). One for the job
// (the lead's), one for each manager; workers claim, tick and extend their manager's.
const TASKS = {
  name: 'brain_tasks',
  description: 'Read team brain todo lists (Tasks/): states, owners, unblocked items and results. Check at start, between tasks and before reporting.',
  parameters: S.obj({
    file: S.str('Task file name, e.g. Deck look; omit for yours and job\'s.'),
    show: S.str('open (default), mine, or all.', { enum: ['open', 'mine', 'all'] }),
  }),
};

const TASK_PLAN = {
  name: 'brain_task_plan',
  description: 'Create a linked todo list (Tasks/<name>.md) for an area, phase or solo job (team_start already creates job and manager lists).',
  parameters: S.obj({
    name: S.str('Short list/file name.'),
    goal: S.str('One-line completion goal.'),
    items: S.arr('Ordered work items (up to 60).', S.obj({
      text: S.str('Imperative checkable item.'),
      owner: S.str('Agent id (m1.w2), lead or user; omit if open.'),
      after: S.arr('Prerequisite item ids, e.g. ["T1"].', S.str('Item id.')),
    }, ['text'])),
    part_of: S.str('Parent task file; default yours or job\'s.'),
  }, ['name', 'items']),
};

const TASK = {
  name: 'brain_task',
  description: 'Update brain todo list: claim, done (with proof), block (reason), add, assign, reopen or drop. Returns progress and free items. Defaults to your list.',
  parameters: S.obj({
    action: S.str('claim, done, block, add, assign, reopen, or drop.', { enum: ['claim', 'done', 'block', 'add', 'assign', 'reopen', 'drop'] }),
    ids: S.arr('Item ids, e.g. ["T2","T3"].', S.str('Item id.')),
    result: S.str('done: proof (path/command). block/drop: reason. reopen: defect.'),
    text: S.str('add: single imperative item.'),
    items: S.arr('add: batch of items.', S.obj({
      text: S.str('Item.'),
      owner: S.str('Agent id, lead or user; omit if open.'),
      after: S.arr('Prerequisite ids.', S.str('Item id.')),
    }, ['text'])),
    owner: S.str('assign/add: target owner (agent id, lead or user).'),
    file: S.str('Task file name; omit for your list.'),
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
