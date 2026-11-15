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

## Deliberately not done

- No self-review loop inside one agent: a fresh-context Kritik manager does that job, and only once.
- No debate or majority voting: no reliable gain over sampling at the same cost.
- No unbounded repair: a second failure on the same check is reported, not retried.
- No work-stealing mesh: the `needs` DAG plus the scheduler already keeps idle capacity low for the
  shapes Zenith builds (research → compose, structure → builders), and a mesh is where most swarms lose.

## Tests

`npm test` covers the scheduler in isolation (`test/scheduler.test.cjs`) and the swarm end to end against
a scripted provider (`test/harness.test.cjs`, section L): board de-duplication and replacement, loop
notes, check accounting, token accounting and the scheduler's limit.

## Two ways of working: Subagents or one Agent

The button next to New chat and History in the chat header switches the AI work mode. The choice is
remembered per window and travels with each message, so a job already running keeps the mode it started
with; the next message uses the new one.

- **Subagents** (default) is everything described above: the lead plans, starts managers from presets, and
  coordinates them while they build side by side. It is the right shape for jobs with separable parts.
- **Agent** is one agent doing the whole job itself, modelled on DeepSeek Harness: a solo prompt
  (identity, look-before-you-change, `todo_write`, smallest change, verify, report), and a harness with no
  `team_start`, `subagent_*`, `blueprint_*` or `board_*` tools. The lead's write guard does not apply, no
  waiting loop runs after the turn, and the model picked in the prompt bar is the only model used. It is
  the right shape for a focused change, a single file, a bug, or work where coordination would cost more
  than it returns.

Where the mode lives: the UI button dispatches `work: "subagents" | "agent"` with `chat:send`; `chat.cjs`
turns that into `opts.solo`; `harness.defsFor('main', opts)` drops the team tools; `swarm.cjs` skips
ownership checks, the lead write guard and the wait loop in that mode. The solo prompt is in
`app/chat.cjs` (`SOLO`); the team prompt next to it (`TEAM`) is untouched.

Tests: `test/harness.test.cjs` section N checks that the team tools appear in subagent mode and disappear in
one-agent mode, that the solo system prompt carries no lead instructions, that the agent writes the file
itself, and that the next message without the mode runs the team harness again.
