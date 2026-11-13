'use strict';

// What every agent is told about the brains while Brain mode is on.
// The rules are short and name the moments to act; the four skills carry the detail.

const brain = require('../brain.cjs');
const library = require('./library.cjs');

const SKILLS = ['brain-start', 'brain-notes', 'brain-links', 'brain-keep'];

const RULES = [
  'Brain mode is on. This project keeps its knowledge in brains: Obsidian-style vaults of short Markdown notes joined by [[links]], one per subject. Every agent reads and writes them, and the user watches them grow as a graph. Work with the brain, not around it.',
  'Read first: when you get the task, before you change an area you have not touched in this job, before you decide, before you ask the user, and when an error repeats, brain_search the nouns of the task. It searches every brain of the project at once. Name the notes you used in your plan or first message, or say "nothing recorded".',
  'Write as you work, in the same step, not at the end: a decision and why, a fact you verified, a command that worked, a surprise that cost time, a source that settled a question, how a part is built. brain_write one note per thing; update the note that covers it instead of adding a twin. One note answers one thing and stays under 140 lines.',
  'Name and link like Obsidian: the file name is the title (Decisions/Refresh tokens rotate on use.md), a link is [[Refresh tokens rotate on use]]. Every note links to at least two others, and the answer of brain_write lists dead links to fix.',
  'Build in groups: every note lives in a folder, one folder per kind (Project, Decisions, How-to, Gotchas, Concepts, Sources, or an area of the subject), and each folder is a group with its own colour in the graph, so the user and every agent find their way by colour and by folder. A new folder gets a colour with its first note; brain_group chooses colours that mean something. A note at the root belongs to no group.',
  'No brain yet, or a new subject: brain_new, then seed it from facts you verified. Brains are read and written with the brain tools only, never with read, write or edit. No secrets, no transcripts, no copy of the code.',
].join('\n');

function text(opts) {
  if (!brain.root()) {
    return RULES + '\n\nNo project is open, so there are no brains; ask the user to create one with New Folder first.';
  }
  const parts = [RULES];
  const digest = brain.digest();
  if (digest) parts.push(digest);
  if (opts && opts.full) {
    const skills = library.skillText(SKILLS);
    if (skills) parts.push(skills);
  }
  return parts.join('\n\n');
}

module.exports = { text, SKILLS };
