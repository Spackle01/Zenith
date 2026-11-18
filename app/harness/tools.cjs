'use strict';

// Zenith's own tool set for the agents (the harness). Each tool is split into subtools so a model can
// pick the narrow action it needs instead of one do-everything call.
// Status: team, subagent, blueprint and board work (swarm.cjs runs them; forRole() is what models are
// offered). Artifact, plugin and design are declared only; `call` answers them with "not available yet".
// The brain tools are real and live in brain-tools.cjs.

const library = require('./library.cjs');

const S = {
  str: (description, extra) => ({ type: 'string', description, ...extra }),
  int: (description, extra) => ({ type: 'integer', description, ...extra }),
  bool: (description) => ({ type: 'boolean', description }),
  arr: (items, description) => ({ type: 'array', items, description }),
  obj: (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false }),
};
const id = (what) => S.str('Id of the ' + what + '.');

/* What keeps a team in step. Agents never see each other's conversations, so everything two parts must
   agree on lives in one of three places every agent is given: the blueprint (the lead's plan, and the
   structure a Composition Manager publishes), the board (facts fixed while working, posted by whoever
   fixes them) and direct messages. Zenith delivers all three by itself; nobody has to pass them on. */
const BLUEPRINT_WRITE = {
  name: 'write',
  description: 'Write or replace the plan of the job: what is being made, in which form, who owns which folder, in which order. Every agent gets it word for word; when you write it again, everyone working is told. ' +
    'Keep it short. The details of structure and interfaces belong to the managers.',
  params: S.obj({
    text: S.str('The whole plan (it replaces the previous one). Ten lines are usually enough.'),
    shared: S.arr(S.str('A path relative to the workspace.'), 'Files of yours that hold shared values. Others read them and cannot change them; when you change one, everyone working is told.'),
    note: S.str('On an update: what changed, in one line.'),
  }, ['text']),
};
// The same tool in the hands of a manager that sets the structure (a Composition Manager).
const STRUCTURE_WRITE = {
  name: 'write',
  description: 'Publish the structure and contract of the build: the files and who owns each, the exact names and signatures the parts provide and use, the shared values, and for anything visual or spatial the coordinate system, sizes and the points where parts meet. ' +
    'It becomes part of the blueprint every agent gets word for word. The managers waiting for you start the moment you publish, so publish early; publish again when the contract changes, and everyone working is told.',
  params: S.obj({
    text: S.str('The whole structure and contract (it replaces your previous one). Exact names and numbers, no prose.'),
    shared: S.arr(S.str('A path relative to the workspace.'), 'The files you wrote that hold the shared values (constants, layout, anchors). Others read them and cannot change them; when you change one, everyone working is told.'),
    note: S.str('On an update: what changed, in one line.'),
  }, ['text']),
};
const BOARD_POST = {
  name: 'post',
  description: 'Tell the whole team a fact others build on, the moment you fix it: a position, a size, a name, a signature, a data shape, a file that is ready, a deviation from the blueprint. Everyone working sees it at their next step. ' +
    'A fact that is one value the team may revise (a size, a colour, a signature) gets a key: a later post with the same key replaces it, and the team is told. Not for progress updates.',
  params: S.obj({
    text: S.str('The fact, exact and self-contained (names, numbers, file).'),
    key: S.str('Optional. What single value this fixes, in a word or two (e.g. "slide.width", "accent.colour", "api.token_ttl"). Posting again under the same key replaces the old value.'),
    topic: S.str('Optional, one or two words, for reading (e.g. "anchors" or "design").'),
    supersedes: S.int('Optional. The number of an earlier post that this one replaces.', { minimum: 1 }),
    evidence: S.arr(S.str('A path, URL or command whose output shows it.'), 'Optional: what proves the fact (a file, a URL, a command you ran).'),
  }, ['text']),
};
const BOARD_READ = {
  name: 'read',
  description: 'Read the current blueprint, who is on the team with what, and every board post.',
  params: S.obj({}),
};
const TEAM_MESSAGE = {
  name: 'message',
  description: 'Write to a teammate or the lead without stopping your work: a question your brief does not answer, something you need in a file you do not own, a problem that affects them, a defect in their part. Keep working on what you can; the answer arrives as a message.',
  params: S.obj({
    to: S.str('Who: "lead", a teammate\'s id (e.g. "m2") or exact name, or "all" for everyone on the team. Default: whoever started you.'),
    text: S.str('The message: specific, with file names and exact names where they matter.'),
  }, ['text']),
};

/* Brain mode: the team talks in the brain. brain_talk and brain_talks take the place of board_post, board_read and
   team_message: one way to say something to the team, one way to read what was said, both kept as notes (Talk/). */
const TALK_POST = {
  name: 'brain_talk',
  description: 'Talk to the team in the brain: a question, an answer, a proposal, an objection or a decision, written into a thread (Talk/<topic>.md) that every agent and the user can read. ' +
    'One topic is one thread: use the same topic to answer or to go on. Say who has to answer in `to` (an id like "m2", a name, "lead" or "all"): they are told at once and answer in the thread; with no `to` the others in the thread hear it, and a new thread goes to whoever started you. ' +
    'decide: true is for what others build on (a position, a size, a name, a signature, a finished file, a choice): the whole team is told and builds on it, never changed silently; give it a key when it is one value that may change, and a later decision under the same key replaces it. ' +
    'When what you found makes the plan wrong, say so in a thread "Plan" to the lead. Not for progress: that is your report.',
  params: S.obj({
    topic: S.str('The subject in two to five words, e.g. "Accent colour" or "Plan". The same topic is the same thread.'),
    text: S.str('What you say: specific, with file names, names and numbers where they matter. For a question, the question; for a decision, the decision and why in a line.'),
    to: S.str('Who has to answer or must know: "lead", an id or name ("m2", "Deck look"), several separated by commas, or "all".'),
    decide: S.bool('true when this is decided and the team builds on it.'),
    key: S.str('With decide: what single value this fixes, in a word or two (e.g. "slide.width", "accent.colour"). A later decision with the same key replaces it.'),
    evidence: S.arr(S.str('A path, URL or command whose output shows it.'), 'With decide: what proves it.'),
  }, ['topic', 'text']),
};
const TALK_READ = {
  name: 'brain_talks',
  description: 'Read what the team has said and decided in the brain. Without a topic: where the plan is, who is on the team, what is decided and the threads (open ones first). With a topic: that thread in full. Look here before you ask, so you do not ask what is already answered.',
  params: S.obj({ topic: S.str('A thread: its topic or [[name]]. Leave out for the overview.') }),
};

/* The coach (a preset with coach: true, the Efficiency and Quality Manager) sees what every agent works by and hands a skill to an
   agent that is already working. Nobody else has these: a manager chooses its workers' skills when it starts them. */
const TEAM_SKILLS = {
  name: 'skills',
  description: 'Who is on the team and what each one works by: for every agent its id, name, preset, state (and what it is doing right now), the skills it has and its task. Look here for agents that work without the know-how their task needs, and again after every wait: workers start while you work.',
  params: S.obj({}),
};
const SKILL_GIVE = {
  name: 'give',
  description: 'Hand a skill to an agent of the team, a manager or a worker, while it works: it reads the skill at its next step and keeps it; an agent that has not started yet starts with it. The skill is from skill_get (Zenith\'s library, skills saved with skill_save, plugins). Nobody has to answer or wait for it. Give a skill only when it changes what this agent does next.',
  params: S.obj({
    agent: S.str('The agent\'s id (e.g. "m2" or "m2.w1") or exact name.'),
    skill: S.str('The id of the skill.'),
    why: S.str('One line for the agent: what the skill is for in its task and the first thing to do with it.'),
    pass_on: S.bool('Only for a manager that starts workers: also add the skill to the standard set it passes to the workers it starts from now on.'),
  }, ['agent', 'skill']),
};

const TEAM_WAIT = {
  name: 'wait',
  description: 'Wait for a teammate whose result you cannot go on without: returns the moment they have finished, with their report and their files (at once if they already have). First do everything you can do without it. Never wait by running a shell command or by reading a file again and again.',
  params: S.obj({ for: S.str('The id (e.g. "m2") or exact name of the teammate.'), timeout: S.int('Seconds, default 300.', { minimum: 5, maximum: 900 }) }, ['for']),
};

const LEVEL = S.str('How much intelligence the work needs. Leave it out to take the preset\'s. Zenith picks a model one level above what is set here (medium gets a high-level model); never name a lower level to save usage.', { enum: ['low', 'medium', 'high'] });
const MODEL = S.str('The key (e.g. "claude-code/sonnet") of the model that suits this work best. Leave it out and Zenith takes the least busy model of the level, which spreads the work over models and providers.');
const EFFORT = S.str('How hard the model thinks. Leave it out: Zenith already runs every agent one step above the standard (medium becomes high, low becomes medium). Name xhigh or max only for a piece that is really hard, and never a lower effort to save time.', { enum: ['low', 'medium', 'high', 'xhigh', 'max'] });
const DONE_WHEN = S.arr(S.str('One check.'), '1 to 4 checks that must hold when the work is done: each one something that can be run, opened or read (e.g. "index.html opens without console errors", "content/research.md names a source for every fact"). Not a wish like "good quality".');
const FILES = (who) => S.arr(S.str('A path relative to the workspace; a folder covers everything in it.'), 'The files or folders this ' + who + ' owns. While it works nobody else can change them.');

// One manager, as the lead describes it (in team_start and in subagent_spawn).
function managerProps(required) {
  const ids = library.presets().map((p) => p.id);
  const props = {
    preset: S.str('Optional. The id of a preset from the list in your instructions, when one fits this manager: it then brings that role, method and skills. Leave it out for a manager of your own making.', ids.length ? { enum: ids } : undefined),
    role: S.str('For a manager without a preset: what it is, in two or three words, e.g. "Sound Manager" or "Data Manager". Shown to the user.'),
    name: S.str('What it works on, in 2 to 4 words, e.g. "Seahorse facts" or "Deck design". Shown to the user.'),
    task: S.str('What you want from this manager for this job, in two to five sentences: the outcome, and whatever is special here. A preset brings its own method; a manager of your own making needs its method from you, here, and needs done_when checks.'),
    done_when: DONE_WHEN,
    files: FILES('manager'),
    needs: S.arr(S.str('The name of a manager in this call, or the id of one already on the team.'), 'The managers that must be ready before this one can start; it is then given their results. Leave it empty for everything that can start now. A Composition Manager counts as ready the moment it has published the structure (it assembles the parts afterwards); the Kritik Manager always waits for the finished result.'),
    skills: S.arr(S.str('A skill id.'), 'Skills from the skill list for this manager: on top of those a preset brings, or the whole set of a manager of your own making (e.g. "web-games" for a game, "clear-writing" for text).'),
    level: LEVEL, model: MODEL, effort: EFFORT,
  };
  return S.obj(props, required);
}

const TEAM_START = () => ({
  name: 'start',
  description: 'Kick off the team for a job in one call: the plan, and every manager the job needs. Zenith starts all managers without needs at once, starts each of the others the moment what it needs is ready, and hands it those results. One call sets the whole job in motion; you are not needed in between. ' +
    'Call it in your first step. The managers do not see your conversation: each gets its task, the plan, who else is on the team, the board, and the user\'s request word for word.',
  params: S.obj({
    plan: S.str('The plan in ten lines at most: what is being made and for whom; the form of the result (a web result: index.html that opens from disk by double-click); the folders and which manager owns which; the order of work. No details: the managers work those out.'),
    managers: S.arr(managerProps(['name', 'task']), 'The managers this job needs: from a preset where one fits, of your own making where none does. Only those with real work here; two to five is normal.'),
  }, ['plan', 'managers']),
});

const TOOLS = [
  {
    name: 'artifact',
    title: 'Artifact',
    description: 'Things you make for the user to keep: pages, documents, code files, data and images, shown in the Artifacts view.',
    subtools: [
      { name: 'create', description: 'Create a new artifact.', params: S.obj({
        title: S.str('Short name shown in the Artifacts view.'),
        kind: S.str('What it is.', { enum: ['page', 'document', 'code', 'data', 'image'] }),
        content: S.str('Full content (HTML, Markdown, source code, JSON/CSV, or an image data URL).'),
        language: S.str('Language for code artifacts, e.g. "ts".'),
      }, ['title', 'kind', 'content']) },
      { name: 'update', description: 'Replace an artifact\'s content or apply exact text edits to it.', params: S.obj({
        id: id('artifact'),
        content: S.str('New full content. Use this or edits.'),
        edits: S.arr(S.obj({ find: S.str('Exact text to find.'), replace: S.str('Replacement text.') }, ['find', 'replace']), 'Exact find/replace edits, applied in order.'),
      }, ['id']) },
      { name: 'read', description: 'Read an artifact\'s content and metadata.', params: S.obj({ id: id('artifact') }, ['id']) },
      { name: 'list', description: 'List artifacts, newest first.', params: S.obj({
        query: S.str('Filter by title or content.'), kind: S.str('Only this kind.', { enum: ['page', 'document', 'code', 'data', 'image'] }), limit: S.int('Max results.', { minimum: 1, maximum: 100 }),
      }) },
      { name: 'open', description: 'Show an artifact to the user in the Artifacts view.', params: S.obj({ id: id('artifact') }, ['id']) },
      { name: 'delete', description: 'Delete an artifact. Only when the user asked for it.', params: S.obj({ id: id('artifact') }, ['id']) },
    ],
  },
  {
    name: 'plugin',
    title: 'Plugin',
    description: 'Extensions that add abilities to Zenith (connectors, commands, small apps).',
    subtools: [
      { name: 'list', description: 'List installed plugins and whether each is enabled.', params: S.obj({}) },
      { name: 'search', description: 'Search the plugin catalog.', params: S.obj({ query: S.str('What the plugin should do.'), limit: S.int('Max results.', { minimum: 1, maximum: 50 }) }, ['query']) },
      { name: 'install', description: 'Install a plugin from the catalog. Needs the user\'s approval.', params: S.obj({ id: id('plugin') }, ['id']) },
      { name: 'uninstall', description: 'Remove an installed plugin. Needs the user\'s approval.', params: S.obj({ id: id('plugin') }, ['id']) },
      { name: 'toggle', description: 'Enable or disable an installed plugin.', params: S.obj({ id: id('plugin'), enabled: S.bool('true to enable, false to disable.') }, ['id', 'enabled']) },
      { name: 'run', description: 'Run one action of an enabled plugin.', params: S.obj({
        id: id('plugin'), action: S.str('Action name the plugin exposes.'), input: { type: 'object', description: 'Arguments for the action.', additionalProperties: true },
      }, ['id', 'action']) },
    ],
  },
  {
    name: 'design',
    title: 'Design',
    description: 'Visual work: interface screens, layouts, palettes and design tokens, previewed in the Design view.',
    subtools: [
      { name: 'create', description: 'Start a design from a brief.', params: S.obj({
        brief: S.str('What to design and for whom.'),
        kind: S.str('Type of design.', { enum: ['screen', 'component', 'layout', 'palette', 'icon'] }),
        style: S.str('Style direction, e.g. "monochrome, thin hairlines".'),
      }, ['brief', 'kind']) },
      { name: 'edit', description: 'Change an existing design.', params: S.obj({ id: id('design'), instructions: S.str('What to change.') }, ['id', 'instructions']) },
      { name: 'preview', description: 'Render a design and show it to the user.', params: S.obj({ id: id('design'), theme: S.str('Theme to preview in.', { enum: ['dark', 'light'] }) }, ['id']) },
      { name: 'critique', description: 'Review a design for spacing, contrast, hierarchy and consistency.', params: S.obj({ id: id('design'), focus: S.str('Optional area to focus on.') }, ['id']) },
      { name: 'tokens', description: 'Extract the design tokens (colors, type, spacing, radii).', params: S.obj({ id: id('design') }, ['id']) },
      { name: 'export', description: 'Export a design.', params: S.obj({ id: id('design'), format: S.str('Output format.', { enum: ['html', 'svg', 'png', 'css'] }) }, ['id', 'format']) },
    ],
  },
  {
    name: 'team',
    title: 'Team',
    description: 'The team for a job: managers from presets, started together with the plan, and direct messages between its agents.',
    subtools: [TEAM_START(), TEAM_MESSAGE, TEAM_WAIT],
  },
  {
    name: 'subagent',
    title: 'Subagent',
    description: 'Managers and their workers: start one more, steer it, wait for reports, stop it.',
    subtools: subagentSubtools('main'),
  },
  {
    name: 'blueprint',
    title: 'Blueprint',
    description: 'The shared plan the whole team builds from: the lead\'s plan and the structure and contract of the build.',
    subtools: [BLUEPRINT_WRITE],
  },
  {
    name: 'board',
    title: 'Board',
    description: 'What the team has decided while working: facts every agent posts and every agent sees.',
    subtools: [BOARD_POST, BOARD_READ],
  },
];

/* Subagents. The lead starts managers (from presets, or of its own making); a manager starts workers and hands them the skills
   they need; workers do one job and cannot delegate. Who calls decides what is started, so there is no role
   parameter. Every agent has an id (m1, m1.w2) and a short job name; either addresses it. */
function subagentSubtools(role) {
  const lead = role === 'main';
  const kid = lead ? 'manager' : 'worker';
  const agent = S.str('The ' + kid + '\'s id (e.g. "' + (lead ? 'm1' : 'm1.w1') + '") or its exact name.');
  const worker = () => S.obj({
    name: S.str('What it builds, in 2 to 4 words, e.g. "Slides 1 to 3" or "Stem and leaves". Shown to the user.'),
    task: S.str('The brief for this piece: exactly what to deliver, the files to read first, and the names and numbers it must use. The worker also gets the blueprint and the board; point to them instead of repeating them.'),
    done_when: DONE_WHEN,
    files: FILES('worker'),
    skills: S.arr(S.str('A skill id.'), 'The skills this worker gets with its brief (ids from your skill list). Leave it out to pass on your standard set.'),
    needs: S.arr(S.str('An id or name of someone on the team.'), 'Agents whose finished results this worker must have before it starts (e.g. the Research and Design managers). Zenith starts it the moment they are done and hands it their results. Leave it out when it can start now.'),
    level: S.str('How much intelligence the piece needs: low for simple, well-specified pieces, medium for normal work, high for the hardest. Default medium. Zenith picks a model one level above what is set here, so leave it out unless the piece is the hardest.', { enum: ['low', 'medium', 'high'] }),
    model: MODEL, effort: EFFORT,
    decision: S.bool('Give this worker the decision model (decision_ask) for its piece. On by default; pass false for a piece that is pure building, writing or exploration. It writes no text.'),
  }, ['name', 'task', 'done_when']);
  return [
    { name: 'spawn', description: lead
        ? 'Start one more manager, from a preset or of your own making (after the kick-off, when the job turns out to need it). It gets the plan, the team and the board like the others. It returns at once and the manager works in the background: call it once per manager, all in the same step, never one, wait, next.'
        : 'Hand one sizeable, independent piece of your work to a worker. It returns at once and the worker builds in parallel with you and with the other workers, then reports back to you. Call it once per piece, all in the same step, before you wait: spawn, wait, spawn is one at a time and wastes the team. A piece that needs another worker\'s result starts here too, with needs. The worker does not see your conversation: Zenith gives it your task, its checks, its files, the skills you pass on, the blueprint, the team, the board and the user\'s request.',
      params: lead ? managerProps(['name', 'task']) : worker() },
    { name: 'message', description: 'Steer a ' + kid + ': a correction, new information, an answer to its question. A running one reads it at its next step; a finished one picks the work up again with everything it knows.',
      params: S.obj({ agent, text: S.str('The message: specific, with file names and exact names where they matter.') }, ['agent', 'text']) },
    { name: 'status', description: 'See your ' + kid + 's: state, current step and running time. Omit agent to list all.',
      params: S.obj({ agent }) },
    { name: 'wait', description: 'Wait for your ' + kid + 's. Returns as soon as a report or a message for you is in (not only when all are done), with the reports of those that finished and the state of the rest. Deal with what came in, then call it again. Start everything that can run before you wait: while one piece is being built, no other piece that could be built should be waiting for you.',
      params: S.obj({ agents: S.arr(agent, 'Wait only for these. Default: all of yours.'), timeout: S.int('Seconds, default 600.', { minimum: 5, maximum: 1800 }) }) },
    { name: 'result', description: 'Read a ' + kid + '\'s full report again.', params: S.obj({ agent }, ['agent']) },
    { name: 'stop', description: 'Stop a ' + kid + (lead ? ' (and its workers)' : '') + ' when its work is no longer needed or it is stuck.',
      params: S.obj({ agent, reason: S.str('Why, in a few words.') }, ['agent']) },
  ];
}

const flat = (prefix, list) => list.map((s) => ({ name: prefix + '_' + s.name, description: s.description, parameters: s.params }));

// What an agent role can call. opts.delegate: this manager may start workers. opts.architect: it publishes the structure.
// opts.coach: it sees what every agent works by and hands skills to running ones (the Efficiency and Quality Manager).
// opts.brainTalk (Brain mode with a project open): the team talks in the brain, so brain_talk and brain_talks stand where
// board_post, board_read and team_message stand otherwise.
//   lead      team_start, subagent_*, blueprint_write, board_post, board_read          (brain_talk, brain_talks)
//   manager   (subagent_*), (blueprint_write), (team_skills, skill_give), team_message, team_wait, board_post, board_read   (brain_talk, brain_talks, team_wait)
//   worker    team_message, team_wait, board_post, board_read                          (brain_talk, brain_talks, team_wait)
function forRole(role, opts = {}) {
  if (role !== 'main' && role !== 'manager' && role !== 'worker') return [];
  const talk = opts.brainTalk === true;
  const board = talk ? [TALK_POST, TALK_READ].map((t) => ({ name: t.name, description: t.description, parameters: t.params })) : flat('board', [BOARD_POST, BOARD_READ]);
  if (role === 'main') return [...flat('team', [TEAM_START()]), ...flat('subagent', subagentSubtools('main')), ...flat('blueprint', [BLUEPRINT_WRITE]), ...board];
  const down = role === 'manager' && opts.delegate ? flat('subagent', subagentSubtools('manager')) : [];
  const plan = role === 'manager' && opts.architect ? flat('blueprint', [STRUCTURE_WRITE]) : [];
  const coach = role === 'manager' && opts.coach ? [...flat('team', [TEAM_SKILLS]), ...flat('skill', [SKILL_GIVE])] : [];
  return [...down, ...plan, ...coach, ...flat('team', talk ? [TEAM_WAIT] : [TEAM_MESSAGE, TEAM_WAIT]), ...board];
}

// Flat list of callable subtools: "artifact_create", ...
function subtools() {
  return TOOLS.flatMap((t) => t.subtools.map((s) => ({
    name: t.name + '_' + s.name, tool: t.name, subtool: s.name,
    description: t.title + ': ' + s.description, parameters: s.params,
  })));
}

// Shapes for the two API styles Zenith talks to (not passed to any model yet).
const forOpenAI = () => subtools().map((s) => ({ type: 'function', function: { name: s.name, description: s.description, parameters: s.parameters } }));
const forAnthropic = () => subtools().map((s) => ({ name: s.name, description: s.description, input_schema: s.parameters }));

async function call(name) {
  const s = subtools().find((x) => x.name === name);
  if (!s) return { ok: false, error: 'Unknown tool: ' + name };
  return { ok: false, error: s.description.split(':')[0] + ' is not available yet.' };
}

module.exports = { TOOLS, subtools, forOpenAI, forAnthropic, call, forRole };
