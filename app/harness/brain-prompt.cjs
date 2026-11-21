'use strict';

// What every agent is told about the brain while Brain mode is on. The brain is two things at once: the
// project's memory (notes) and the team's todo list (Tasks/). The rules are short and name the moments to act;
// the four skills carry the detail.

const brain = require('../brain.cjs');
const tasks = require('../brain-tasks.cjs');
const library = require('./library.cjs');

const SKILLS = ['brain-start', 'brain-notes', 'brain-links', 'brain-keep'];

// The rules in two parts: what an agent that reads the four skills (solo, managers) is told again would only repeat them,
// so it gets HEAD and TAIL; the others (lead, workers) get all of it.
const HEAD = [
  'Brain mode is on. This project\'s brain is an Obsidian-style vault of short Markdown notes joined by [[links]]. It holds project knowledge and task lists, and the user watches it grow as a graph.',
  'The brain is the todo list; there is no todo_write. The lists are files in Tasks/, checklists whose lines read `- [ ] T3 what to do @owner (after T1) → result` ([ ] open, [/] being worked on, [x] done, [!] blocked). brain_tasks reads them; brain_task claims an item before you start it, ticks it done with the result once checked, blocks it with the reason and adds missing work. The user sees the lists in the graph and may tick them too.',
];
const MEMORY = [
  'Read first, when you get the task, before you change an area you have not touched, before you decide, before you ask the user and when an error repeats: brain_search the nouns of the task (it covers every brain of the project) and name the notes you used, or say "nothing recorded".',
  'Write as you work, in the same step: a decision and why, a verified fact, a command that worked, a surprise that cost time, a source that settled a question. One brain_write per thing; update the note that covers it; under 140 lines.',
  'The file name is the title (Decisions/Refresh tokens rotate on use.md) and a link is [[Refresh tokens rotate on use]]. Every note lives in a folder (Tasks, Project, Decisions, How-to, Gotchas, Concepts, Sources: each a coloured group in the graph), links to at least two others, and the answer of brain_write lists dead links to fix.',
];
const TAIL = ['Use the brain tools only, never read, write or edit; a different subject gets its own brain (brain_new). No secrets, transcripts or copies of the code.'];
const RULES = [...HEAD, ...MEMORY, ...TAIL].join('\n');
const RULES_WITH_SKILLS = [...HEAD, ...TAIL].join('\n');

const BY_ROLE = {
  main: "You are the lead. team_start makes the job's list (one item per manager, ticked by Zenith when it finishes) and each manager's list. Read via brain_tasks. Add new requests in this chat to the same list (brain_task add). For work you do alone, start with brain_task_plan (3 to 8 items); claim and tick as you go. Before answering, tick, block with reason or drop remaining items.",
  manager: "Your list was made for you (your brief names it) and is your plan. First read it with brain_tasks. Before spawning, brain_task add one item per independently buildable piece, with its check. Spawn in one step, each task naming its items (\"Do T3 and T4 in [[your list]]\"); use needs for items with prerequisites (after T3). Spawns without numbers get their own line. Assign, drop or tick additions from workers. Zenith flags unowned items when you wait. Tick your verified items and reread the list before reporting.",
  worker: "Your items are in your manager's list (your brief names it). Claim them with brain_task; mark done with a verified result or block with reason. Add missing work for your manager to assign. Reread before reporting.",
  solo: "Search the brain for the task's subject before starting substantial work. Reuse a matching task list or start one with brain_task_plan. Claim each item before starting and mark it done with proof, blocked with a reason, or drop it if no longer needed. Record reusable findings and decisions in the brain as you work.",
};

// The team talks in the brain: threads, the plan as a note, decisions. In place of the board and messages, so each role says
// how it uses them (the rules every agent shares are in prompts.cjs, RULES_TALK).
const TALK_BY_ROLE = {
  main: "The team talks in the brain, and so do you: no board, no team_message; threads (brain_talk), what is open in brain_talks. Managers post decisions others build on with decide: true. Answer and settle disagreements in the same thread. If a report, thread or check invalidates the blueprint (Plan/<job> plan), use blueprint_write before directing work; note what changed and why, then tell owners and update lists (brain_task add, reopen, drop). Return flawed work via brain_task reopen with the defect and subagent_message.",
  manager: "First step: brain_talks. Post decisions others need with decide: true before building on them. Answer workers in-thread and decide what they cannot. Update your plan via brain_task add/drop; report job-wide changes to the lead in thread \"Plan\" with facts and proposed changes.",
  worker: "For unresolved shared details, read brain_talks, then ask your manager or owner in a thread and continue independent work. Post changes others build on with decide: true.",
};

function text(opts) {
  const o = opts || {};
  if (o.plan) {
    if (!brain.root()) return 'Brain mode is on, but no project is open.';
    return ['Read existing project knowledge with brain_search, brain_read and brain_list. Use brain_tasks to see the saved plans. Leave the vault and its task lists unchanged.', brain.digest(), tasks.digest({ solo: o.solo })].filter(Boolean).join('\n\n');
  }
  if (!brain.root()) {
    return RULES + '\n\nNo project is open, so there are no brains; ask the user to create one with New Folder first.';
  }
  const skills = o.full ? library.skillText(SKILLS) : '';
  const parts = [skills ? RULES_WITH_SKILLS : RULES];
  const role = o.solo ? 'solo' : o.role;
  if (BY_ROLE[role]) parts.push(BY_ROLE[role]);
  if (!o.solo && TALK_BY_ROLE[role]) parts.push(TALK_BY_ROLE[role]);
  const digest = brain.digest();
  if (digest) parts.push(digest);
  const todo = tasks.digest({ solo: o.solo });
  if (todo) parts.push(todo);
  if (skills) parts.push(skills);
  return parts.join('\n\n');
}

module.exports = { text };
