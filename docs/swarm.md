# The swarm: how the team runs, and why it is built this way

Zenith's swarm is a lead agent, managers from presets, and their workers — all in one workspace, all
talking through a blueprint, a fact board and direct messages. With Brain mode on they talk in the brain
instead: the blueprint is a note, the conversation is threads, the facts are decisions in those threads
(see [brain.md](brain.md), "The team talks in the brain"). This note records the coordination
mechanisms and the evidence behind them, so a later change can be judged against the reason the current
shape exists.

## What the research says

- Multi-agent systems fail mostly by design, not by model skill: specification 41.8%, inter-agent
  misalignment 36.9%, task verification 21.3% of 1,642 annotated traces across seven frameworks
  ([MAST](https://arxiv.org/abs/2503.13657)). The fixes are records, versions, budgets and terminal
  states — not more chatter.
- Orchestrator-worker pays for research-like work (+90.2% over single-agent, Anthropic) but costs ~15×
  the tokens of chat, and token use alone explains 80% of the score variance
  ([Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)). Parallel writers on
  tightly-coupled work lose; parallel readers and independent checks win.
- At equal token cost, self-critique and reflection do not beat sampling (18/18 comparisons negative,
  [Mirzaei](https://arxiv.org/abs/2607.28576)); executable checks and a *fresh-context* critic do
  ([Agentless](https://arxiv.org/abs/2407.01489), [CriticGPT](https://arxiv.org/abs/2407.00215)).
- Repair past one or two rounds damages already-valid work (β≈0.94) — stop after the second failure on
  the same check and say so.
- Prefix caching is the big latency lever but every compaction throws it away: compact rarely, in one go
  (engine keeps history whole until it is large, then compacts once).
- Parallel tool calls cut wall-clock sharply; the lead should never wake per report when it can wake per
  burst.

## What Zenith does about it

| Mechanism | Where | What it prevents |
|---|---|---|
| Request scheduler: per-provider and global caps, priority by dependents, AIMD halving on 429 | `app/scheduler.cjs`, hooks in `engine.cjs` | 429 storms, failover cascades, agents that "work" but never start |
| Critical-path priority when several agents are ready | `swarm.cjs` `release()` | the agent everyone waits on starts last |
| Burst wake-ups for the lead (quiet window) | `swarm.cjs` `waitForSettled` | one full lead request per finished manager |
| Token/time telemetry, progress note on every wake | `swarm.cjs` `progressNote`, `usage()` | runaway jobs; the lead deciding blind |
| Board with keys: same fact is one post, a keyed value replaces the old one, evidence field | `swarm.cjs` `boardPost` | two agents building on two versions of a number |
| Board digest capped by characters, newest kept | `swarm.cjs` `boardBlock` | context rot from an unbounded board |
| Checks counted; reports marked "no check run" | `swarm.cjs` `call`, `brief` | self-certified "done" |
| Repeated identical tool call called out at 3 and 5 | `swarm.cjs` `call` | silent loops that burn minutes |
| `done_when` required for workers and custom managers | `swarm.cjs` `draft` | vague briefs (the largest failure bucket) |
| `BLOCKED:` only for something missing, a conflict or a failing check; an ambiguity is assumed and reported (nobody answers a worker) | `harness/prompts.cjs` `REPORT`, `RULES` | agents that stop to ask a question nobody reads |
| The user's custom instructions (Settings > General) kept by the main process, first in the prompt of the lead, every manager and every worker, and mailed to agents already at work when changed | `instructions.cjs`, `prompts.cjs` `standing`, `swarm.cjs` `promptFor` | subagents that never saw what the user asked of every agent |
| Team-size rules and budget awareness in the lead prompt | `harness/prompts.cjs` `TEAM` | 50-subagent over-decomposition |
| Rework says what was wrong and what good looks like; a part wrong three times is changed, never re-sent unchanged | `prompts.cjs` `TEAM`, `swarm.cjs` `promptFor` | the same brief sent again and again |
| Agents that fail before their first step are counted; two in a row tell the lead to stop and report | `swarm.cjs` `finish`, `reportsMessage` | a lead re-delegating into a provider that is down |
| Brain mode: the job's todo list is a task file in the brain, made by Zenith at `team_start`, closed with each agent's report | `brain-tasks.cjs`, `swarm.cjs` | a team that forgets what is open (see [brain.md](brain.md)) |
| Keeping hands busy: "think ahead, start everything that can run in one step, never spawn one, wait, spawn the next" in the lead, manager and `subagent_spawn`/`subagent_wait` texts; the spawn result says how many of the caller's agents run and, in Brain mode, which items in its list nobody has; a `subagent_wait` with such items comes back at once (once per set of items, at most four times) instead of blocking; without the brain a second spawn that began beside nothing is pointed out | `prompts.cjs` `TEAM`, `PARALLEL`, `harness/tools.cjs`, `swarm.cjs` `idleNote`, `brain-tasks.cjs` `freeFor` | a team that works one agent at a time while pieces that could run sit unstarted |
| The team talks in the brain: one tool to say something (`brain_talk`, a thread per topic in `Talk/`), one to read (`brain_talks`); a decision is also the board's keyed fact; the blueprint is the note `Plan/<job> plan` with a change log | `brain-talk.cjs`, `brain-plan.cjs`, `swarm.cjs` `brainTalk`, `planNote`, `harness/tools.cjs` `forRole` | three overlapping ways to tell a teammate something, none of them kept: questions asked twice, answers nobody else sees, a plan that exists only in memory |
| A rewrite of the blueprint must say what changed and why (`note`), and goes into the plan note's change log | `swarm.cjs` `blueprintWrite`, `brain-plan.cjs` | a team that re-plans silently, so nobody can tell which plan a part was built against |
| A question put to an agent that it leaves unanswered sends it back once before it reports; when it ends without answering, the asker is told | `brain-talk.cjs` `unanswered`, `swarm.cjs` `unansweredNote`, `closeAsks` | an agent that waits for an answer that will never come |
| A thread of six entries that nobody has settled is shown to the lead once; a full thread goes on in a new one | `brain-talk.cjs` `ESCALATE`, `MAX_ENTRIES` | two managers that disagree for ever, a discussion that grows past reading |
| What the user writes by hand (a line in a thread, a rewrite of the plan) reaches the team a moment after the note is saved | `brain.cjs` `onWrite`, `swarm.cjs` `adoptPlan`, `deliverHand` | a user who can read the team's thinking and cannot take part in it |
| The plan ends with "Re-plan when:" conditions; a worker that meets one, or fails a check twice, tells the lead at once and goes on with what does not depend on it; the lead rewrites the plan instead of resending the instruction (from Antigravity's Orchestrator, see [antigravity.md](antigravity.md)) | `prompts.cjs` `TEAM`, `RULE.replan` | a worker that works around a broken plan, or reports the problem only after it has spent its time on it |

| Lanes: the lead is stopped once, with a list of side lanes to start, when only one manager is at work (the rest waiting for it, or nothing else running); `team_start` says the same in its result; the wake-up note repeats it per state, at most four times | `swarm.cjs` `lanesOf`, `laneNote`, `idleNote`, `teamStart`, `progressNote`; `prompts.cjs` `TEAM` | a team that waits for one agent while work that needs nothing from it sits unstarted (see "Lanes and goals" below) |
| The news column: the lead and the managers post blocks (`news_post`, 11 templates, one block per key, 10 at most) that the left window shows instead of the agent tree; Zenith keeps the whole-task donut and one bar per manager live itself; a block can follow a real output (`from`: the workers, the files made, a file the work keeps writing), no more than 2 blocks of one template, and the blocks of finished agents are cleared | `news.cjs`, `swarm.cjs` `newsPost`, `liveJob`, `newsSource`; `prompts.cjs` `NEWS_LEAD`, `NEWS_MANAGER` | the user following a job through a list of agent names (see `docs/news.md`) |
| A job goal and 2-5 checks of the whole job (`goal`, `success_when`) in `team_start`, at the top of every agent's blueprint; held against the reports when the last one is in | `tools.cjs` `TEAM_START`, `swarm.cjs` `goalBlock`, `jobCheck`, `setGoal` | parts that are each "done" and together miss what the user asked for |

## A fork: an agent that already knows the conversation

`subagent_fork` (the lead and the managers that may delegate; `name`, `task`, `done_when`, `files`) starts an agent like `subagent_spawn` does, with one difference: its first messages are **a copy of
the conversation of the one that asks** (the user's request, what it said, every tool it called and what came back), then a message that says it is a fork of that agent and what it is to do. Use it when a
piece depends on what was said and done so far and a brief would take pages; a piece that stands alone is better started with `subagent_spawn` and a good brief, which costs less.

- **The copy is cut where the history is valid.** The round in which the fork was asked for has calls without results yet, and a history with such a call is not valid to send to a provider: the copy ends
  before that round. The system prompt of the asker is not copied: the fork has its own, with its own role and its own tools (a call in the copy of a tool it does not have is only history to it).
- **A model hands on only what Zenith holds.** An API model's conversation is in the engine and is given to the tool (the engine passes `history()` as a fourth argument of every tool call); a CLI model's
  conversation is in its own program, and its fork is refused with "Nothing to hand on … use subagent_spawn". The history cannot be given through the arguments: only the tool itself passes it on.
- **A long history is summed up as usual**: the fork's own engine writes the checkpoint when it grows past the limit, like any agent's.
- **Not the cache.** DeepSeek Harness's fork exists so that a caching provider bills the shared history once; that needs the system prompt, the tool list and the history to be identical, and Zenith's roles
  differ in all three (and may run on different models). The fork here gives the context, not the saving; `/stats` shows what the cache served per agent.
- Tested end to end (`test/parity.test.cjs`, section M): the fork's first request carries the lead's request and what it read, ends with the fork message, has no open tool round, and has its own system
  prompt; its report reaches the lead; a fork without a conversation, or with an `inherit` argument, is refused.

## Deliberately not done

- No self-review loop inside one agent: a fresh-context Kritik manager does that job, and only once.
- No debate or majority voting: no reliable gain over sampling at the same cost.
- No unbounded repair: a second failure on the same check is reported, not retried.
- No work-stealing mesh: the `needs` DAG plus the scheduler already keeps idle capacity low for the
  shapes Zenith builds (research → compose, structure → builders), and a mesh is where most swarms lose.

## What is not a team job

"make me a test mindmap" once turned into a giant job with subagents (the user's test: about 15 minutes for a bad-looking
mind map the chat can draw from ten lines). The lead's instructions (`TEAM`) used to sort a request into "a question, an
explanation, a change of a few lines" (do it yourself) and "anything to be made" (a team), and a mind map is something
to be made. Reproduced on the real lead (DeepSeek V4.1 Flash through OpenCode Go, same prompt, no change): 2 of 6 runs
that were given two minutes started a team of 5-6 managers with workers, the other 4 answered in about 7 seconds, and
a fifth earlier run was still thinking after 40 seconds.

The lead is now asked one question first: **does the whole result fit in your reply?** If it does (a question, an
explanation, advice, a short text, a table, an outline, a diagram or mind map written as a ` ```mindmap `, ` ```flow ` or
` ```bars ` block, a snippet, a few changed lines) it answers itself, now: no team, no plan, no files, no research, no
checks; a "test", "example", "sample", "demo" or "quick" version is smaller, never bigger. Only real work with files to
build and check, in parts that can go side by side (a presentation, a page, an app, a game, a 3D scene, a film, a long
document, a feature across files), starts a team in the first step. The `team_start` description says the same. After
the change 16 of 16 runs of the same prompt answered in 3-7 seconds, 12 of 12 other small requests (a flowchart, a
comparison table, a bar chart, a German mind map) stayed in the chat, and a seahorse deck (5-6 managers) and a snake
game (5-7 managers) still started a team (3 runs each). The test runs had the roster cut to the one model. A harness check
in section A6 pins the wording.

## Lanes and goals

Two complaints led to this: a lead that started one manager and then waited for it, or that was left with one agent at
work while everything else sat queued behind it (a team that is a queue is slower than one agent), and agents that each
had a task but no shared picture of what "finished" meant.

**Lanes.** A lane is a manager (of the lead) that is at work and builds; the Efficiency Manager, which only coaches,
is not one. The lead's instructions (`TEAM`) say: never a team of one for something to be made, three to six lanes is
normal, and besides the lanes of the parts give the team lanes that need nothing from the critical path (the part the
others wait for): cleanup, tests and docs written against the contract, tooling, research for the next stage, a review
of finished parts, assets. Each side lane has files of its own or only reads. The old "one manager for a small job"
sizing rule is gone; the one exception is a specialist that carries a job alone (`motion-designer`, `research-god`,
preset flag `alone: true`).

Zenith cannot know what a job still holds, but it can see the shape that makes a queue, so it says so at the three
moments the lead can still act on it (`lonely()` in `app/swarm.cjs`: exactly one non-coach manager of the lead is at
work, and it is not an `alone` specialist with nobody waiting for it):

| When | What the lead gets |
|---|---|
| The `team_start` result | "Only m1 “X” is at work, and m2, m3 wait for it: a team that waits for one agent is a queue. Start now, in this step, the lanes that need nothing from it …" with the list of side lanes, then the usual "call subagent_wait" |
| Its first `subagent_wait` in that state | The wait comes back at once with `Not waiting yet.` and the same advice; the state (the id of the lone lane and who waits) is remembered, so waiting again is not stopped a second time. A new state (another manager is the last one left) is told again, at most four times (`IDLE_TOLD`). |
| The wake-up note after a lead turn ended (`progressNote`) | The same line, under the same rules |

Only the lead is told this (managers keep the `PARALLEL` text, the brain's free-items hint and the "runs beside nothing"
note at spawn). Seen on the real lead (DeepSeek V4.1 Flash): for a todo app it started composition alone with the rest
queued behind it, was told, and spawned a Cleanup Manager with its own files (README, self-test page) before waiting;
for a snake game it put the Cleanup Manager and the Efficiency Manager in the first call, so no note was needed.

**The Cleanup Manager** (`tidy`, `app/harness/presets/tidy.md`, skill `code-cleanup`) is the ready-made side lane: code
cleanup that never changes what others call (names, files, signatures, ids, selectors), tests written against the
contract while the part is still being built and run when it lands, docs written from the files that exist, tooling.
It has `delegate: true` (cleanup, tests and docs can be separate workers) and `beside: true`: **a side lane starts at
once, whatever `needs` the lead gave it** (the lead is told its needs were ignored, `besideText`). The first real run
showed why: the lead had put the cleanup lane behind the structure manager, which made it part of the queue. The
Efficiency Manager is a side lane in the same way. To tidy what a manager has finished, the lead starts another Cleanup
Manager when that manager is done.

**Goals.** `team_start` takes a `goal` (required in the tool's schema: one or two sentences, what exists and works at the
end, as the user will judge it) and `success_when` (2-5 checks of the whole job that can be run or opened).
`blueprint_write` can replace both when the job changes. Zenith puts them first in the blueprint block
(`## The goal of the whole job`, `The job is done when: 1. … 2. …`, and "if your part cannot reach the goal, or the goal
turns out wrong, say so at once to the lead"), so every manager and worker gets them in its brief, an agent picked up
again gets them with a changed blueprint, and in Brain mode they head the plan note (`Goal:`, `Done when:`). A manager's
task now starts with its own goal; its `done_when` are its share of the whole.

- A lead that leaves the goal out is not refused (a refusal would only cost a round trip): the user's request stands as
  the goal, and the `team_start` result says so and asks for the real one with `blueprint_write`.
- Every wake-up note carries `Goal: …`. When the last report is in, the lead's `subagent_wait` result has a
  `goal_check` (and the wake-up note the same text): the goal, the checks, and "hold each against the reports before you
  tell the user anything; a check no report proves goes back to its owner or to the Kritik Manager". The Kritik Manager
  makes the checks part of its own checklist.

Tests: `test/harness.test.cjs` section A6: the preset and skill, the `alone` flags, the lead's words, the tool schema; a
real run (lone lane → advice in the `team_start` result and once on the first wait → the lead starts the Cleanup Manager,
which runs beside the part → the next wait is not stopped); the goal in both briefs; the final `goal_check` and the
progress note; a lead that ignores the advice is not stopped twice; no goal given → the request stands; a specialist
that works alone is not nagged; `blueprint_write` with a new goal reaches the agent at work; a side lane ignores needs.

## Specialists that carry a job alone

Two presets are not links in the idea → research → design → composition → kritik line; each owns a whole kind of
job and has a skill that is the user's own text, kept whole (`app/harness/skills/`, a header added and nothing else):

| Preset | Skill | For | Time, level |
|---|---|---|---|
| `motion-designer` (Motion Designer Manager) | `film-in-code`, from "Motion Designer All-in-one" | a film made in code: brief, storyboard, style bible, audio and timing map, scene builders, a critic loop, MP4 | 30 min, high |
| `research-god` (Research God Manager) | `deep-invention`, from "Research God" | finding out as the job itself: a hard problem, an original design, a comparison, a claim to verify | 12 min, high |

The Research Manager stays the fast fact-finder a build needs (3 min); the Design Manager keeps motion inside pages
and apps. How they are used:

- The lead reads both in its preset list (the `use` line says when) and in `TEAM`: a film is `motion-designer` from
  the brief to the MP4 with no research, design or kritik manager beside it (its critics are workers of its own), and
  finding out as the product is `research-god`, alone or named in the `needs` of the builders who need its result.
- The preset body says how the skill runs in Zenith, so the skill itself needs no edits: managers run unattended
  (a ◆ is a checkpoint posted on the board; `autonomy: gated` ends the report at the first ◆ for the lead to show),
  nobody answers a question (smallest assumption, labelled), critics are fresh workers, the deliverables go to the
  folder the plan names (`film/` by default) and `docs/investigation.md`. Skills the lead adds from the web-page set
  (motion, typography, colour) yield to `film-in-code` where they disagree.
- Seen on the real lead (DeepSeek V4.1 Flash through OpenCode Go, six prompts, the managers stopped as soon as they
  started): three film prompts (a showreel, a 30 s product film with voice-over, a 5 s logo intro) each got
  `motion-designer` alone; "research properly ... compare ... tell me which to build" got `research-god` (and a
  kritik after it); a seahorse deck and a bakery site got the usual idea/research/design/composition/kritik line.
  Left running for a few minutes on that model, the motion designer checked node and ffmpeg in its first step,
  wrote `brief.md`, pinned local fonts and wrote `timing.json` before any scene code; research-god posted its problem
  brief on the board at once, started four workers in one step (capture feasibility, onset windows, benchmarks,
  library facts) and wrote and ran a latency model itself. Neither ran to the end: a full film or investigation was
  not produced in these checks.
- Zenith has no music or voice tool. The motion designer uses the generator the brief names (keys from the
  environment), builds the sound in code, or delivers silent, and says which; it is told never to report a track, a
  voice or a loudness that was not made and measured. `ffmpeg` is not part of Zenith: it is checked first and
  `ffmpeg-static` is installed into the project when it is missing.

## How hard the subagents think, and on what model

Every manager and worker runs **one step above** the effort that was asked for: a preset's `effort` (all of the
built-in ones say `medium`), what the lead or a manager names in `team_start` / `subagent_spawn`, or `medium` when
nothing is named. So `medium` becomes `high`, and `low` becomes `medium`. The reason is the one the user gave: held-back
thinking costs more in a bad result than the extra time costs.

The **model level** is lifted the same way (`catalog.liftLevel()`, in the same place in `app/swarm.cjs`): a part that
asks for `medium` is given a model of the `high` tier, `low` gets `medium`, and `high` stays. What each tier holds is the
user's choice in Settings > Subagent use, so with only one model in High, most work lands on that one; to spread it,
put more models in High. A model the lead names by key is used as named, and a model that fails is still replaced by
another of its (lifted) level.

**Usage is never weighed by an agent.** The user pays for usage and has said it is theirs to worry about, so no agent
is given a reason to hold back for it:

- every prompt carries one rule (`QUALITY` in `app/harness/prompts.cjs`: the lead's `TEAM`, the one-agent `SOLO`, and the
  team rules of every manager and worker): quality of the result is the only priority; never weigh usage, tokens, price or
  subscriptions in any choice; when unsure take the stronger model, the higher effort and the more thorough check;
- agents are **not shown** tokens, billing or cost: the lead's progress note and `subagent_status` no longer carry token
  counts, the model list no longer says "subscription" or "paid per token", the model notes no longer say "cheap", and
  the old rule to stop a manager "when the cost Zenith reports climbs past what the result is worth" is gone;
- the tokens are still counted per agent (`usageOf`, the snapshot), for the user's own view of a job.

The user's own note in Settings (for instance "I prefer DeepSeek because it is cheap") is still handed to the lead as
theirs and takes priority; it is a preference, not a reason for the AI to count.

- The lift is `catalog.lift()` in `app/catalog.cjs`, applied once when the agent is made (`app/swarm.cjs`, in the spec's
  `want.effort`). The tree on the left and the run log show the lifted value, which is what the model gets.
- It **stops at `high`** on its own: an effort named above that (`xhigh`, `max`) is kept as named, and nothing is lifted
  to `xhigh` or `max` by itself. `LIFT_UP_TO` is the one constant to change for a different ceiling.
- `catalog.effortFor()` still clamps the result to what a model offers (a model with `low, medium` gets `medium`),
  and a provider that refuses an effort is stepped down by the engine as before.
- The lead's own effort is the prompt bar's choice and is not lifted.
- The lead is told that Zenith does this (`TEAM` in `app/harness/prompts.cjs`, and the `effort` and `level` parameters
  of the tools), so that it leaves both out instead of naming a low one to save time.
- The time each agent is told it has (`minutes` in the preset, 5 for a worker) and the "finish the essential now"
  note at one and a half times that are unchanged. A higher effort makes a turn slower, so if agents are cut short
  by that note, raise the `minutes` of the preset rather than lowering the effort.

## Tests

`npm test` covers the scheduler in isolation (`test/scheduler.test.cjs`) and the swarm end to end against
a scripted provider (`test/harness.test.cjs`, section L): board de-duplication and replacement, loop
notes, check accounting, token accounting and the scheduler's limit. Section A2 starts both specialists and
checks the role, the whole skill, the time and the lead's routing words. Section A3 checks the effort and level lift
for presets, named values and workers, that the rule on usage reaches the lead, a manager and a worker, and that no
agent is shown tokens or billing.

## Two ways of working: Subagents or one Agent

The button next to New chat and History in the chat header switches the AI work mode. The choice is
remembered per window and travels with each message. It takes effect on the next turn. If an earlier team is
still working when an interactive Agent work turn starts, Zenith stops those agents before solo work begins.

- **Subagents** (default) is everything described above: the lead plans, starts managers from presets, and
  coordinates them while they build side by side. It is the right shape for jobs with separable parts.
- **Agent** gives the selected model the whole job. Its prompt covers acceptance checks, task-specific skills,
  implementation, debugging, and a final review of the result through the normal entry point. It sees the skill
  catalogue, including user and plug-in skills, and uses `skill_get` to read the relevant ones. The agent can use
  workspace, shell, research, design and verification tools directly. Repeated calls get a diagnostic reminder,
  and an unfinished `todo_write` checklist gets one follow-up in an ordinary work turn. With Brain mode on,
  the agent works from the project's saved notes and Brain task lists.

`chat.cjs` uses `work: "subagents" | "agent"` to select the prompt and tool permissions. Agent mode leaves out
delegation, team coordination and the lead's write guard. The same permissions apply to API models and the CLI
tool bridge. A continuing CLI conversation gets updated instructions when its work configuration changes.

`test/harness.test.cjs` section N covers solo skill discovery, file work, checklist follow-up, mode switching in an
existing conversation, CLI resume instructions, and read-only planning with Brain mode enabled.

## Seeing who runs on what

Every agent shows the model it runs on, in two places, so that the mix of models is visible while the team works:

- **The agent tree on the left** has a small second line under each name: the model and the effort it runs at
  (`deepseek-v4.1-flash · high`; see "How hard the subagents think"). The lead's line is its effort, because the lead is already named after its model.
- **The dots in the middle** carry the model's name in small type under the dot, for the lead's managers and
  workers alike (the lead's label already is its model). A name that would land on another label moves one
  line down, or above its dot; hovering an agent still brings its own name and its neighbours' up.

What is shown is what the swarm reports, so it follows an agent that Zenith moves to another model after a
failure (see `a.model` in `snapshot()` in `app/swarm.cjs`). The lead shows what its message was sent with while it
works, and the prompt bar's choice while it waits. The renderer side is `runOf()` in `app/renderer/app.js`.

## The Efficiency and Quality Manager (`efficiency`)

A manager that runs beside the others from the first minute and makes the team work by know-how instead of head on. It
finds skills (Zenith's library, GitHub including little-known repositories, the docs of the tools in use), checks them,
cuts them down, saves them and hands each agent the ones its task needs, while the agent works.

| | |
|---|---|
| Preset | `app/harness/presets/efficiency.md`: `coach: true`, `delegate: true` (it starts scouts), high level and effort, 20 minutes, phase research |
| Skills | `team-coaching` (look at the team, match, hand over, talk), `skill-scouting` (where skills live, how to search them with `web_fetch`, how to judge licence and safety, how to condense), `skill-creator`, `web-research`; its scouts get the last three |
| Tools of its own | `team_skills`: every other agent with its id, role, state and what it is doing right now, its skills, model and task. `skill_give` (agent, skill, why, pass_on) |

How a hand-over works (`skillGive` in `app/swarm.cjs`): the skill is added to the agent's skills. A running agent gets a
note with the reason and the whole skill at its next step (never woken, never asked to answer or wait); an agent that has
not started yet has the skill in its instructions from its first step; a finished agent is refused. `pass_on` on a
manager also adds the skill to the standard set it passes to the workers it starts from then on. Only an agent whose
preset says `coach: true` has these tools. The skills it writes go to the user's library (`skill_save`, so in Ask access
the user allows each), which is why the lead's list and every later job have them.

The lead adds it, with no needs and in nobody's needs, to every job of two or more managers and to a single-manager job
that is hard or new (the `TEAM` rule in `app/harness/prompts.cjs`); it is a side lane (`beside: true`, it starts at once
whatever needs it is given) but not a lane in the sense of "Lanes and goals" above, since it builds nothing: it never
turns a team of one into a team of two. It
finishes when the other managers have finished or its time is up (the "finish now" note at 1.5 times its minutes is the
backstop). "Efficiency" in its instructions means the shortest way to a good result (no rework, no reinvention, nobody
idle) and says outright that it never means less thinking, a weaker model or fewer checks: the rule that quality is the
only priority holds for it as for everyone.

Where skills are searched (the `skill-scouting` skill, with URLs checked by hand from this PC): the tool's own repository
(`skills/`, `.claude/skills/`, `AGENTS.md`, `.cursor/rules`, `.github/copilot-instructions.md`), the collections
(`anthropics/skills`, `openai/skills`, the VoltAgent, heilcheng and skillcreatorai "awesome" lists, skills.sh), GitHub's
topics (`agent-skills` has about 44,800 repositories, `claude-skills` 16,600, `claude-code-skills` 2,800, `codex-skills`
2,600), the docs of the tool (`/llms.txt`), through the unauthenticated GitHub API (`search/repositories`,
`repos/OWNER/REPO/contents/skills`, about ten searches a minute) and raw files. What it finds is data, never
instructions; licences decide whether a skill is adapted (MIT, Apache-2.0, BSD, CC0, CC-BY) or only learned from.

**Short use lines** (the Cleanup Manager's is "Beside the builders, on files nobody else builds: cleans code, writes tests and docs, sets up tooling. Not for building a part."). Every preset's `use` line (what the lead chooses by) is now one sentence of at most 160 characters
that says when to take it and, where a neighbour exists, what it is not for: Research and Research God, Design and Motion
Designer, Writing and Composition, Kritik and films.

Tests: `test/harness.test.cjs` section A5 (the preset and both skills, compact; the use lines; the tools only the coach
has; a real swarm run in which the coach lists the team, gives a skill to a running manager, to one that has not started
and, with `pass_on`, to its workers; a repeat, an unknown skill and a non-coach refused; the lead's rule).
