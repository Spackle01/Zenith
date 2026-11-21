'use strict';

// The team tools the agents are offered (swarm.cjs runs them; forRole() says who gets which). Descriptions are paid for
// by every request of every agent, so they say what the tool does and when, once, and the parameters carry only what
// is not obvious from their name. The other tools are in fs-tools, shell-tools, view-tools, brain-tools and the rest.

const library = require('./library.cjs');
const news = require('../news.cjs');

const S = {
  str: (description, extra) => ({ type: 'string', description, ...extra }),
  int: (description, extra) => ({ type: 'integer', description, ...extra }),
  bool: (description) => ({ type: 'boolean', description }),
  arr: (items, description) => ({ type: 'array', items, description }),
  obj: (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false }),
};

/* What keeps a team in step. Agents never see each other's conversations, so everything two parts must agree on lives
   in one of three places every agent is given: the blueprint (the lead's plan, and the structure a Composition Manager
   publishes), the board (facts fixed while working) and direct messages. Zenith delivers all three by itself. */
const SHARED = S.arr(S.str('Workspace-relative path.'), 'Paths you own holding shared values; others read them and are notified on change.');
const NOTE = S.str('One-line change note on update.');
const BLUEPRINT_WRITE = {
  name: 'write',
  description: 'Write or replace the job plan (deliverables, form, folder owners, order). Delivered to every agent; updates notify everyone working. Keep short; managers handle structure details.',
  params: S.obj({
    text: S.str('Full plan (replaces previous); ~10 lines.'),
    goal: S.str('Only if the goal changed: new 1-2 sentence goal (replaces old goal and checks).'),
    success_when: S.arr(S.str('One job check.'), 'With new goal: 2-5 checks.'),
    shared: SHARED,
    note: NOTE,
  }, ['text']),
};
// The same tool in the hands of a manager that sets the structure (a Composition Manager).
const STRUCTURE_WRITE = {
  name: 'write',
  description: 'Publish build structure and contract: files and owners, exact exported/used names and signatures, shared values, and visual/spatial coordinates, sizes and meeting points. Waiting managers start once published; update if contract changes.',
  params: S.obj({
    text: S.str('Full structure/contract (replaces previous); exact names and numbers, no prose.'),
    shared: SHARED,
    note: NOTE,
  }, ['text']),
};
const KEY = 'single key this fixes (e.g. "slide.width"). Later post with same key replaces it.';
const EVIDENCE = S.arr(S.str('Path, URL or command output proving it.'), 'Proof.');
const BOARD_POST = {
  name: 'post',
  description: 'Broadcast a fact others build on (position, size, name, signature, data shape, finished file, plan deviation). Delivered at next step. Give a key for a single revisable value; not for progress updates.',
  params: S.obj({
    text: S.str('Self-contained fact (names, numbers, file).'),
    key: S.str('Optional: ' + KEY),
    topic: S.str('Optional 1-2 word topic.'),
    supersedes: S.int('Optional earlier post number to replace.', { minimum: 1 }),
    evidence: EVIDENCE,
  }, ['text']),
};
const BOARD_READ = {
  name: 'read',
  description: 'Read current blueprint, team roster and all board posts.',
  params: S.obj({}),
};
const TEAM_MESSAGE = {
  name: 'message',
  description: 'Message a teammate or lead without stopping: unanswered brief questions, edits in another\'s file, shared problems. Keep working; reply arrives as a message.',
  params: S.obj({
    to: S.str('"lead", teammate id/name, or "all". Default: starter.'),
    text: S.str('Specific message with file and symbol names.'),
  }, ['text']),
};

/* Brain mode: the team talks in the brain. brain_talk and brain_talks take the place of board_post, board_read and
   team_message: one way to say something, one way to read what was said, both kept as notes (Talk/). */
const TALK_POST = {
  name: 'brain_talk',
  description: 'Write to a team brain thread (Talk/<topic>.md). Same topic continues the thread. `to` notifies named recipients ("lead", id, name, "all"); omit to notify thread participants (or starter on a new thread). `decide: true` broadcasts a binding fact others build on; pass `key` to replace a single revisable value. Flag broken plans in topic "Plan" to "lead". Not for progress.',
  params: S.obj({
    topic: S.str('2-5 word subject, e.g. "Plan". Same topic = same thread.'),
    text: S.str('Message with file/symbol names and numbers; decisions include reason.'),
    to: S.str('Recipients: "lead", id/name, comma list, or "all".'),
    decide: S.bool('true if decided and others build on it.'),
    key: S.str('With decide: ' + KEY.replace('post', 'decision')),
    evidence: S.arr(S.str('Path, URL or command proving it.'), 'With decide: proof.'),
  }, ['topic', 'text']),
};
const TALK_READ = {
  name: 'brain_talks',
  description: 'Read team brain talks. Omit topic for plan link, roster, decisions and threads (open first); pass topic for full thread. Check before asking.',
  params: S.obj({ topic: S.str('Thread topic or [[name]]; omit for overview.') }),
};

/* The coach (a preset with coach: true, the Efficiency and Quality Manager) sees what every agent works by and hands a skill to an
   agent that is already working. Nobody else has these: a manager chooses its workers' skills when it starts them. */
const TEAM_SKILLS = {
  name: 'skills',
  description: 'List team agents with id, name, preset, state, current action, skills and task. Check for missing skills, and again after wait.',
  params: S.obj({}),
};
const SKILL_GIVE = {
  name: 'give',
  description: 'Give a skill (from skill_get) to a running or queued agent; applied at its next step without blocking. Give only when it changes its next action.',
  params: S.obj({
    agent: S.str('Agent id (e.g. "m2", "m2.w1") or exact name.'),
    skill: S.str('Skill id.'),
    why: S.str('One line: how to apply this skill first.'),
    pass_on: S.bool('Manager only: add to standard skills passed to new workers.'),
  }, ['agent', 'skill']),
};

/* The news column: what the user reads in the left window while the team works (the agent tree is behind a button).
   The lead and the managers write it; a worker does not. news.cjs keeps it small: one block per key, 10 in all. */
const NUM01 = { type: 'number', description: '0 to 1.' };
const NEWS_POST = {
  name: 'post',
  description: 'Put a block in the user\'s news column or update it: the user follows the job there. One topic = one key; the same key updates the block in place, never a second one. 10 blocks in all (3 per manager, 4 for the lead), at most 2 of one template: vary them, and drop (drop: true) a block once it is outdated or done. Short, concrete, no filler. Pick the template by the news: line, spark (change over time) · donut (shares of a whole) · columns (several values) · compare, ranking · gauge, rings (a score) · dots (x of y) · progress, bars (state of the work) · steps · files · picture, gallery, finding (with pictures) · stat (a figure) · milestone (a finished thing) · alert (needs the user). A template that lacks something is refused with an example that works. Anything that changes while the work runs is live: set from to "workers", "files", or a workspace file the work keeps writing (JSON with number, value, items or values; CSV label,value; a log, its last line; an image), and Zenith keeps the block current. Zenith keeps the whole-task donut ("job") live itself: post key "job" only to give it a title or line.',
  params: S.obj({
    key: S.str('Topic id of 1-3 words, e.g. "hero-image".'),
    template: S.str('Needed for a new block.', { enum: news.TEMPLATES }),
    title: S.str('Up to 64 characters.'),
    text: S.str('One line, up to 160.'),
    detail: S.str('Longer text shown when the block is opened.'),
    tag: S.str('Kicker of 1-2 words: Found, Done, Blocked.'),
    tone: S.str('good = finished, warn = needs the user.', { enum: news.TONES }),
    size: S.str('half sits beside another block (stat, spark, milestone, picture, gauge, dots).', { enum: ['half', 'full'] }),
    image: S.str('Workspace path or https link of a picture.'),
    value: NUM01,
    number: S.str('The big figure: "12", "48%", "6/10".'),
    delta: S.str('A change next to the figure: "+12%", "-0.4 s".'),
    unit: S.str('Unit after chart values: "s", "%".'),
    items: S.arr(S.obj({
      label: S.str('Name, or the step text.'),
      value: { type: 'number', description: 'Bar or ring: 0 to 1. Column, share, ranking, line point: the number.' },
      state: S.str('Bar: done, working, queued, failed. Step: done, active, todo.'),
      src: S.str('Picture or finished file: workspace path or https link.'),
      caption: S.str('Short.'),
      note: S.str('A few words.'),
    }), 'What the template draws (up to 6; 8 columns, 7 steps, 4 pictures, 24 line points). Plain strings or numbers also work.'),
    values: S.arr({ type: 'number' }, 'Numbers over time for line or spark, 2 to 24.'),
    from: S.str('A real output the block follows live: "workers", "files", or a workspace path.'),
    drop: S.bool('true removes the block.'),
  }, ['key']),
};

const TEAM_WAIT = {
  name: 'wait',
  description: 'Wait until a needed teammate finishes (immediate if already done), returning their report and files. Do independent work first; never poll with shell or read.',
  params: S.obj({ for: S.str('Teammate id (e.g. "m2") or exact name.'), timeout: S.int('Seconds, default 300.', { minimum: 5, maximum: 900 }) }, ['for']),
};

const LEVEL = S.str('Reasoning level; omit for preset default. Zenith picks one step higher (medium -> high); never lower to save usage.', { enum: ['low', 'medium', 'high'] });
const MODEL = S.str('Specific model key (e.g. "claude-code/sonnet"); omit to auto-pick least busy at level.');
const EFFORT = S.str('Thinking effort; omit for Zenith\'s +1 default. Use xhigh/max only for very hard work; never lower to save time.', { enum: ['low', 'medium', 'high', 'xhigh', 'max'] });
const DONE_WHEN = S.arr(S.str('Verifiable check.'), '1-4 concrete checks (run, open or read), not vague wishes.');
const FILES = (who) => S.arr(S.str('Workspace-relative path or folder.'), 'Paths this ' + who + ' exclusively owns while running.');
// The goal of the whole job: every agent is given it at the top of the blueprint and works towards it.
const GOAL = S.str('1-2 sentence end-state goal as the user judges it (shared in blueprint).');
const SUCCESS_WHEN = S.arr(S.str('Job check.'), '2-5 concrete checks verified against reports at end.');

// One manager, as the lead describes it (in team_start and in subagent_spawn). The second place only points back to the first:
// the lead reads both in every request, and the fields are the same.
function managerProps(required, brief) {
  const ids = library.presets().map((p) => p.id);
  const props = {
    preset: S.str('Optional preset id from instructions (brings role, method, skills); omit for custom.', ids.length ? { enum: ids } : undefined),
    role: S.str('Without preset: 2-3 word role, e.g. "Sound Manager".'),
    name: S.str('2-4 word work area, e.g. "Deck design".'),
    task: S.str('2-5 sentences: goal first, exclusions and output format; custom managers also need method and done_when.'),
    done_when: DONE_WHEN,
    files: FILES('manager'),
    needs: S.arr(S.str('Manager name in this call or existing id.'), 'Managers that must finish first (Composition ready on structure publish; Kritik waits for final result). Omit if ready now.'),
    skills: S.arr(S.str('Skill id.'), 'Extra skills on top of preset, or full set if custom.'),
    level: LEVEL, model: MODEL, effort: EFFORT,
  };
  if (brief) for (const k of Object.keys(props)) props[k] = { ...props[k], description: 'As in team_start.' };
  return S.obj(props, required);
}

const TEAM_START = () => ({
  name: 'start',
  description: 'Start the job team in one first-step call: plan and all managers. Only for real work with files to build and check; an answer that fits in your reply (a mind map, a table, an explanation) is written in the reply, with no team. Zenith runs unblocked managers now and triggers dependent ones with prerequisite results. Managers do not see your chat; each receives its task, plan, team, board and user request.',
  params: S.obj({
    goal: GOAL,
    success_when: SUCCESS_WHEN,
    plan: S.str('<=10 lines: deliverables, audience, output form (web: index.html from disk), folder owners, order; leave details to managers.'),
    managers: S.arr(managerProps(['name', 'task']), 'Lanes needed (usually 3-6 including independent cleanup/test/research lanes), using presets where suitable.'),
  }, ['goal', 'plan', 'managers']),
});

/* Subagents. The lead starts managers (from presets, or of its own making); a manager starts workers and hands them the skills
   they need; workers do one job and cannot delegate. Who calls decides what is started, so there is no role
   parameter. Every agent has an id (m1, m1.w2) and a short job name; either addresses it. */
function subagentSubtools(role) {
  const lead = role === 'main';
  const kid = lead ? 'manager' : 'worker';
  const agent = S.str('Target ' + kid + ' id (e.g. "' + (lead ? 'm1' : 'm1.w1') + '") or exact name.');
  const worker = () => S.obj({
    name: S.str('2-4 word piece name, e.g. "Slides 1 to 3".'),
    task: S.str('Exact deliverables, files to read first, names and numbers; reference blueprint/board instead of repeating.'),
    done_when: DONE_WHEN,
    files: FILES('worker'),
    skills: S.arr(S.str('Skill id.'), 'Skill ids; omit for your standard set.'),
    needs: S.arr(S.str('Team id or name.'), 'Agents whose results this worker needs first; omit if ready now.'),
    level: S.str('low (simple), medium (default), high (hardest). Zenith picks +1 level; omit unless hardest.', { enum: ['low', 'medium', 'high'] }),
    model: MODEL, effort: EFFORT,
    decision: S.bool('Grant decision_ask (default true; pass false for pure build/write/explore).'),
  }, ['name', 'task', 'done_when']);
  return [
    { name: 'spawn', description: lead
        ? 'Start another manager lane after kick-off (use when <2 lanes are active, starting independent cleanup/test/research/review lanes). Receives goal, plan, team, board. Runs in background; call all independent spawns in one step, never spawn-wait-spawn.'
        : 'Start a worker for an independent piece (runs in background). Call it once per piece, all in the same step, before waiting; use needs for dependencies. Worker does not see your chat; it gets task, checks, files, skills, blueprint, team, board and user request.',
      params: lead ? managerProps(['name', 'task'], true) : worker() },
    { name: 'fork', description: 'Start a ' + kid + ' that begins from your own conversation so far (it already knows everything said and done), then does the task. For a piece that depends on that context; any other: spawn.',
      params: S.obj({
        name: S.str('Short name.'),
        task: S.str('What it does, on top of what it knows.'),
        done_when: S.arr(S.str('Check.'), '1-4 checks.'),
        files: S.arr(S.str('Path.'), 'Paths it owns.'),
      }, ['name', 'task', 'done_when']) },
    { name: 'message', description: 'Steer a ' + kid + ' (correction, info, answer). Running reads at next step; finished resumes.',
      params: S.obj({ agent, text: S.str('Specific message with file/symbol names.') }, ['agent', 'text']) },
    { name: 'status', description: 'Show ' + kid + ' state, step and runtime; omit agent for all.',
      params: S.obj({ agent }) },
    { name: 'wait', description: 'Wait for ' + kid + 's; returns whenever a report or message arrives. Handle it, then wait again. Spawn all ready work first.',
      params: S.obj({ agents: S.arr(agent, 'Subset to wait for; default all.'), timeout: S.int('Seconds, default 600.', { minimum: 5, maximum: 1800 }) }) },
    { name: 'result', description: 'Re-read a ' + kid + '\'s full report.', params: S.obj({ agent }, ['agent']) },
    { name: 'stop', description: 'Stop an unneeded or stuck ' + kid + (lead ? ' and its workers' : '') + '.',
      params: S.obj({ agent, reason: S.str('Short reason.') }, ['agent']) },
  ];
}

const flat = (prefix, list) => list.map((s) => ({ name: prefix + '_' + s.name, description: s.description, parameters: s.params }));

// What an agent role can call. opts.delegate: this manager may start workers. opts.architect: it publishes the structure.
// opts.coach: it sees what every agent works by and hands skills to running ones (the Efficiency and Quality Manager).
// opts.brainTalk (Brain mode with a project open): the team talks in the brain, so brain_talk and brain_talks stand where
// board_post, board_read and team_message stand otherwise.
//   lead      team_start, subagent_*, blueprint_write, news_post, board_post, board_read          (brain_talk, brain_talks)
//   manager   (subagent_*), (blueprint_write), (team_skills, skill_give), news_post, team_message, team_wait, board_post, board_read   (brain_talk, brain_talks, team_wait)
//   worker    team_message, team_wait, board_post, board_read                          (brain_talk, brain_talks, team_wait)
function forRole(role, opts = {}) {
  if (role !== 'main' && role !== 'manager' && role !== 'worker') return [];
  const talk = opts.brainTalk === true;
  const board = talk ? [TALK_POST, TALK_READ].map((t) => ({ name: t.name, description: t.description, parameters: t.params })) : flat('board', [BOARD_POST, BOARD_READ]);
  if (role === 'main') return [...flat('team', [TEAM_START()]), ...flat('subagent', subagentSubtools('main')), ...flat('blueprint', [BLUEPRINT_WRITE]), ...flat('news', [NEWS_POST]), ...board];
  const down = role === 'manager' && opts.delegate ? flat('subagent', subagentSubtools('manager')) : [];
  const plan = role === 'manager' && opts.architect ? flat('blueprint', [STRUCTURE_WRITE]) : [];
  const coach = role === 'manager' && opts.coach ? [...flat('team', [TEAM_SKILLS]), ...flat('skill', [SKILL_GIVE])] : [];
  // the news column is written by the lead and every manager (the coach too), never by a worker: a manager turns what its workers
  // report into a block
  const paper = role === 'manager' ? flat('news', [NEWS_POST]) : [];
  return [...down, ...plan, ...coach, ...paper, ...flat('team', talk ? [TEAM_WAIT] : [TEAM_MESSAGE, TEAM_WAIT]), ...board];
}

module.exports = { forRole };
