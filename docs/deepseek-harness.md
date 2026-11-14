# DeepSeek Harness 0.2.2-rc.3 and what Zenith takes from it

DeepSeek Harness (the desktop app, MIT, Copyright (c) 2026 DeepSeek) ships its packages with their TypeScript
sources and READMEs inside the installed `app.asar`, so its design can be read directly. This note is what was
found there in November 2026, set against Zenith, with what has been ported and what is left. It is a reading of
the packages' own documentation and source, not a run of the app.

## What it is

An Electron shell around about 340 small packages (`@deepseek-ai/dsh-*`) composed by plugins: agent loop, tools,
subagents, sessions, compaction, goal, plan mode, schedule, workflows, a web UI, and many experiments. The parts
that matter for coordination:

- **Teammates are subagents.** Since 0.2.1-rc.2 a "team" is an ordinary subagent tree: `subagent` (fresh child) and
  `subagent_fork` (child that inherits the parent's completed turns, so the provider's prompt cache is shared),
  `send_message` between any two members by name, `list_agents`, `wait_agent` (inbox only), `interrupt_agent`.
  Children are named (`reviewer`, `reviewer/checker`), continuable, and cold-resume from the session log.
- **A shared task board** (`team_task_create/list/get/update`): numbered tasks, dependencies, an owner, advisory
  write scopes that only warn when two in-progress tasks overlap, compare-and-set revisions so a stale update is
  rejected, a Team mode switch ("Use Agent Teams"), one identical Team policy paragraph for every member.
- **Hand-back by notice.** A finished child's final answer arrives in the parent as a notice ("finished and will do
  no further work unless you send it more"); the child is told the parent receives no transcript, so the evidence
  must be in the answer. The parent is told to start independent children together, keep working, and end its turn
  instead of polling.
- **Limits.** Depth 1 by default, at most 8 live children per tree, no queueing at the cap.
- **Orchestration by code** (`workflow`: `agent()`, `parallel()`, `pipeline()`) and **Ralph** (fresh child per round,
  the workspace as memory), both only on explicit request.
- **Context care.** One-shot pruning of old tool output to head and tail, then a structured model-written
  checkpoint when pressure builds, deterministic replay from the log.
- **Smaller things.** Repeat-call reminders with the count, hierarchical AGENTS.md with removal notices, a
  per-turn changed-files summary, spill of oversized tool output, retry at step boundaries, cooperative tool
  timeouts, an experimental reviewer that judges each tool call.

## Against Zenith

| DeepSeek Harness | Zenith | Decision |
|---|---|---|
| Subagent tree, peer messages, names, wait/interrupt | lead, managers, workers; `subagent_*`, `team_message`, `team_wait`; ids and names | Covered. Missing: fork, a turn-level interrupt, trees deeper than two levels. |
| Task board with dependencies, owners, revisions, write scopes | Task files in the brain (`Tasks/`), `needs` between agents, hard file ownership | Covered (0.0.11a). Zenith's file ownership is stricter than advisory scopes. |
| Hand-back notice and return guidance | Reports through `subagent_wait`, the report rules | Wording ported. |
| Compaction: prune, then structured checkpoint | One-shot trimming of old tool traffic; `/compact` | Checkpoint structure and head-and-tail trimming ported. Automatic summary at pressure is open. |
| Oversized tool output spilled with a preview | Head-only cut at 60K characters | Ported: head and tail, cut at 40K, full text in a file. |
| Repeat-call reminder | Notes at the third and fifth identical call | Covered. |
| Capacity cap, depth cap | Scheduler queues per provider, 10 pending per caller | Different on purpose: Zenith queues instead of refusing. |
| Workflow scripts, Ralph | Managers with workers, `/goal` | Open. A declarative fan-out is the safer form of workflows (no model-written code is run). |
| AGENTS.md hierarchy | Root AGENTS.md / ZENITH.md and the custom instructions | Open, small. |
| Changed-files summary per turn | `present` cards for delivered files | Open, medium: a card of what the turn created, changed and deleted. |
| Durable sessions, children cold-resume after a restart | The swarm lives in memory | Open, large. |
| Auto review of tool calls | Ask and Turbo access | Experimental there; not planned. |
| Code-calling tools (`run_code`), session query, schedule, computer use, office kit, voice, live share | none | Not planned: far from what Zenith is for. |

## Ported now

- `/compact` writes a structured checkpoint (request and intent, files and code, team and open work, errors and
  fixes, current work, next step, critical context). An earlier checkpoint is merged, not copied, and the new one is
  wrapped in `<checkpoint>` with a preamble that tells the model to continue without acknowledging it
  (`COMPACT` in `app/harness/prompts.cjs`).
- A tool result over 40K characters keeps its first 30K and its last 6K with the middle cut and the full text in a
  file; an old tool result that the engine shortens keeps its head and its last 300 characters. The end of a command's
  output is where its verdict is; a head-only cut lost it.
- The report rule says the report reaches its reader without transcript or tool output, so the evidence goes in it;
  the reports message says a finished agent does nothing more unless it is sent a message.

## Next, in the order they pay off

1. **Changed-files card**: snapshot the workspace at the start of a turn, diff at the end, show created, changed and
   deleted files with line counts, each opening on a click.
2. **Summary at pressure** for long-running agents: prune first, then one checkpoint turn, instead of trimming alone.
3. **AGENTS.md hierarchy**: a global file, the project file, and nested files that load when an agent touches that
   folder.
4. **Fork**: a worker that starts from its manager's history and system prompt, so a provider with prompt caching
   (DeepSeek) charges the shared part once. Needs identical prompts and tool lists across the tree.
5. **Durable swarm**: save agent state so a restart can resume a team.
