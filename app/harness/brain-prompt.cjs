'use strict';

// What every agent is told about the brain while Brain mode is on. The brain is two things at once: the
// project's memory (notes) and the team's todo list (Tasks/). The rules are short and name the moments to act;
// the four skills carry the detail.

const brain = require('../brain.cjs');
const tasks = require('../brain-tasks.cjs');
const library = require('./library.cjs');

const SKILLS = ['brain-start', 'brain-notes', 'brain-links', 'brain-keep'];

const RULES = [
  'Brain mode is on. Zenith made this project\'s brain: an Obsidian-style vault of short Markdown notes joined by [[links]], the team\'s shared memory and its todo list. Every agent reads and writes it and the user watches it grow as a graph. Work with the brain, not around it.',
  'The brain is the todo list; there is no todo_write. The lists are files in Tasks/, checklists whose lines read `- [ ] T3 what to do @owner (after T1) → result` ([ ] open, [/] being worked on, [x] done, [!] blocked). brain_tasks reads them; brain_task claims an item before you start it, ticks it done with the result once checked, blocks it with the reason, adds the items the work shows are missing (anyone may: that is how the list grows) and hands items to a teammate. The user sees the lists in the graph and may tick them too.',
  'Read first, when you get the task, before you change an area you have not touched, before you decide, before you ask the user and when an error repeats: brain_search the nouns of the task (it covers every brain of the project) and name the notes you used, or say "nothing recorded".',
  'Write as you work, in the same step: a decision and why, a verified fact, a command that worked, a surprise that cost time, a source that settled a question. One brain_write per thing; update the note that covers it; under 140 lines.',
  'The file name is the title (Decisions/Refresh tokens rotate on use.md) and a link is [[Refresh tokens rotate on use]]. Every note lives in a folder (Tasks, Project, Decisions, How-to, Gotchas, Concepts, Sources: each a coloured group in the graph), links to at least two others, and the answer of brain_write lists dead links to fix.',
  'Use the brain tools only, never read, write or edit; a different subject gets its own brain (brain_new). No secrets, transcripts or copies of the code.',
].join('\n');

const BY_ROLE = {
  main: 'You are the lead. team_start makes the job\'s list (a line per manager, ticked by Zenith when the manager finishes) and a list for each manager; read it with brain_tasks. A new request in the same chat goes into the same list with brain_task add. For a job you do alone, make the list first with brain_task_plan (3 to 8 items), then claim and tick as you go. Do not end your answer with an item open and no reason: tick it, block it with the reason or drop it.',
  manager: 'Your list was made for you (your brief names it) and is your plan. First step: brain_tasks, then brain_task add: one item per piece that can be built alone, each with the check that proves it, all before the first spawn. Then start a worker for every item that can run beside the others, all in one step, each told its items by number in the task you pass to subagent_spawn ("Do T3 and T4 in [[your list]]"); items that follow another (after T3) go to a worker started with needs. A worker started without numbers gets a line of its own. What workers add lands in your list: assign, drop or tick it. An item nobody has while you wait is idle hands: Zenith points it out. Tick your own items once checked, and read the list again before you report.',
  worker: 'Your items are in your manager\'s list (your brief names it). brain_task claim them before you start, done with the result once checked, block with the reason when stuck. Work you see is missing goes into the list with brain_task add; your manager gives it out. Read the list again before you report.',
  solo: 'You work alone: make your list first with brain_task_plan (3 to 8 items), claim each item before you start it, tick it with the result once checked, and add what turns up. Do not end your answer with an item open and no reason.',
};

function text(opts) {
  if (!brain.root()) {
    return RULES + '\n\nNo project is open, so there are no brains; ask the user to create one with New Folder first.';
  }
  const o = opts || {};
  const parts = [RULES];
  const role = o.solo ? 'solo' : o.role;
  if (BY_ROLE[role]) parts.push(BY_ROLE[role]);
  const digest = brain.digest();
  if (digest) parts.push(digest);
  const todo = tasks.digest();
  if (todo) parts.push(todo);
  if (o.full) {
    const skills = library.skillText(SKILLS);
    if (skills) parts.push(skills);
  }
  return parts.join('\n\n');
}

module.exports = { text, SKILLS };
