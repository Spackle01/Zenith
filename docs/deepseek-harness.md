# DeepSeek Harness 0.2 and what Zenith takes from it

DeepSeek Harness (`dsh`, MIT, Copyright (c) 2026 DeepSeek) is an agent harness with a web and a desktop app. This note is what was found in it, set
against Zenith, with what has been ported and what is left. It was read twice:

1. **2026-11-19, from the installed desktop app 0.2.2-rc.3**: its packages ship their TypeScript sources and READMEs inside `app.asar`, so the design
   (teammates, task board, compaction, spill) could be read directly.
2. **2026-11-20, from the public repository and its release notes**, the 30 newest releases, from 0.1.3-alpha.2 to 0.2.2-rc.5 (the repository is a monorepo
   of about 14,000 files in `packages/`; `deepseek-ai/deepseek-harness`, license MIT). 0.2.2-rc.4 and rc.5 only fix things and change the default
   web search; what is new since rc.3 is in the lists below. It is a reading of the notes, not a run of the app.

## What it is

An Electron shell around about 340 small packages (`@deepseek-ai/dsh-*`) composed by plugins: agent loop, tools, subagents, sessions, compaction,
goal, plan mode, schedule, workflows, a web UI, and many experiments. The parts that matter for coordination:

- **Teammates are subagents.** A "team" is an ordinary subagent tree: `subagent` (fresh child) and `subagent_fork` (child that inherits the parent's
  completed turns, so the provider's prompt cache is shared), `send_message` between any two members by name, `list_agents`, `wait_agent` (inbox only),
  `interrupt_agent`. Children are named (`reviewer`, `reviewer/checker`), continuable, and cold-resume from the session log.
- **A shared task board** (`team_task_create/list/get/update`): numbered tasks, dependencies, an owner, advisory write scopes that only warn when two
  in-progress tasks overlap, compare-and-set revisions, a Team mode switch, one identical Team policy paragraph for every member.
- **Hand-back by notice.** A finished child's final answer arrives in the parent as a notice; the child is told the parent receives no transcript, so
  the evidence must be in the answer. The parent is told to start independent children together, keep working, and end its turn instead of polling.
- **Limits.** Depth 1 by default, at most 8 live children per tree, no queueing at the cap.
- **Orchestration by code** (`workflow`: `agent()`, `parallel()`, `pipeline()`) and **Ralph** (fresh child per round, the workspace as memory).
- **Context care.** One-shot pruning of old tool output to head and tail, then a structured model-written checkpoint when pressure builds.
- **Around the loop.** Hierarchical AGENTS.md, a per-turn changed-files card, spill of oversized tool output, retry at step boundaries, parallel
  read-only tools, `apply_patch`, MCP over the network with resources, a secret detector for sent messages, session search, copy as Markdown, quotes.

## Against Zenith

| DeepSeek Harness | Zenith | State |
|---|---|---|
| Subagent tree, peer messages, names, wait/interrupt | lead, managers, workers; `subagent_*`, `team_message`, `team_wait`; ids and names | Covered, with `subagent_fork`. Missing: a turn-level interrupt, trees deeper than two levels. |
| Task board with dependencies, owners, revisions, write scopes | Task files in the brain (`Tasks/`), `needs`, hard file ownership | Covered (0.0.11a); ownership is stricter than advisory scopes. |
| Hand-back notice and return guidance | Reports through `subagent_wait`, the report rules | Wording ported. |
| Capacity cap, depth cap | Scheduler queues per provider | Different on purpose: Zenith queues instead of refusing. |
| Repeat-call reminder | Notes at the third and fifth identical call | Covered. |
| Compaction: prune, then structured checkpoint | `/compact`; trimming; **a checkpoint at pressure** | **Done**, docs/engine.md. |
| Oversized tool output spilled with a preview | Head and tail kept, full text in a file | Done, docs/engine.md. |
| More read-only tools run in parallel, results in call order | **A round of looking calls runs together** | **Done**, docs/engine.md. |
| End-of-turn changed-files card with line diffs | **The changes card** | **Done**, docs/changes.md. |
| AGENTS.md: global file, project file, nested files | **Global, project and nested notes** | **Done**, docs/files.md. |
| `apply_patch`: several files in one call | **`apply_patch`** (all or nothing, ownership checked per file) | **Done**, docs/files.md. |
| MCP over HTTP/SSE, resources, URI templates | **Servers by URL with headers, two transports, resources** | **Done**, docs/plugins.md, with the browser sign-in (OAuth 2.1, PKCE). Not tried against a live OAuth server yet (none with a public sign-in was found); tested against a mock that checks what a real one checks. |
| Claude Code plugins with `type: http` MCP servers | read and connected, `${VAR}` in address and headers | **Done**. |
| Detect keys and tokens in sent messages and mask them | **Hidden in the bubble (click to show), kept out of the log, left out of `/copy`** | **Done**, docs/chat-rendering.md. The model still gets the text as written. |
| Copy the whole conversation as Markdown | **`/copy`** | **Done**. |
| Insert chat text as quotes in the composer | **A Quote button over a selection** | **Done**. |
| Continue generating after a failed request without writing a message | **A Continue button under the error** | **Done**. |
| Sidebar search of sessions | **A search field in History** (titles at once, all messages from an index) | **Done**. |
| `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY` for every request | read once at start-up (`app/proxy.cjs`) | **Done**, docs/engine.md. |
| Shell guidance: verify resolved paths before deleting or moving | one sentence in the shell tool | **Done**. |
| Retry conditions, count and wait as settings | Retries (off, 3, 6, 10) and Retry wait (short, normal, long) in Settings > General; `ZENITH_RETRIES` is the default list | **Done**, docs/engine.md. The conditions (which errors) are not user settings. |
| Real usage and cache numbers per turn and step (Developer tools - Statistics) | **The provider's own figures (OpenAI-style, Anthropic, Gemini) with the cache share, and `/stats`** | **Done**, docs/engine.md. `/stats` per agent and `/stats steps` per request, with the time each took; the CLI models (Claude Code, Codex, Antigravity) report their own figures, which are used as they come. |
| Tool-call hooks (Claude Code Mods layer) | **Hooks of Claude Code plugins run for 13 events** (`PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `UserPromptSubmit`, `Stop`, `SubagentStop`, `TeammateIdle`, `TaskCompleted`, `SessionStart`, `SessionEnd`, `Notification`, `PreCompact`, `PermissionRequest`) **as commands, prompts or agents**; a `PreToolUse` hook may change the call (`updatedInput`), a `PostToolUse` hook what an MCP server returned (`updatedMCPToolOutput`), a `PermissionRequest` hook answers for the user | **Done**, docs/plugins.md. A changed call is checked again for ownership and the workspace; a prompt or agent hook asks the lead's model. `http` hooks and other events do not run. |
| Message a subagent directly: queue, edit, steer | notes go to the lead (0.0.23a); **`@name` sends one to an agent of the team** | **Done** (docs/notes.md). No queue or edit of unread notes. |
| Crash-safe saving of settings, keys, projects, chats | **one atomic writer (`app/fsutil.cjs`) for all of Zenith's own data, the brain's notes included** | **Done**, docs/chat-memory.md. |
| Automation tasks (scheduled prompts, reuse or new session) | **`/schedule`: a prompt on a schedule in a project folder, read-only unless `--changes`, run while the window is closed (icon in the notification area), answer filed in History**; `/loop` repeats a prompt in the open window | **Done**, docs/automations.md. Each run is a new chat; a task does not reuse a session. |
| Workflow scripts, Ralph | Managers with workers, `/goal` | Open. A declarative fan-out is the safer form (no model-written code is run). |
| `subagent_fork`: a child that inherits the parent's history | **`subagent_fork`**: the lead and the managers can start an agent that begins from their own conversation (what was said and done so far), then does the task it is given | **Done**, docs/swarm.md. The fork keeps its own role, prompt and tools, so it does not share a provider's prefix cache with its parent (that needs identical prompts, which Zenith's roles do not have); what it gets is the context. |
| Durable sessions, children cold-resume after a restart | **The agents and their histories are saved while a job runs and brought back after a restart**, with an account of the team handed to the lead once | **Done** for the agents, docs/chat-memory.md: they come back as finished or stopped with their histories and can be sent back to work. The blueprint and the board come back too; not anything that was running. |
| Git worktrees, change requests, a review page with PR comments | agents share the folder, files have owners | Not planned: a different model of teamwork. The changes card covers "what did this turn do". |
| Auto review of tool calls | Ask and Turbo access | Experimental there; not planned. |
| Code-calling tools (`run_code`), session query, computer use, office kit, voice, live share, browser terminal, file preview sidebar, 7 languages, phone and tablet layouts, desktop update channels | none | Not planned: far from what Zenith is for, or already covered another way (browser MCP servers, the plugin store). |

## Ported earlier

- `/compact` writes a structured checkpoint (request and intent, files and code, team and open work, errors and fixes, current work, next step,
  critical context). An earlier checkpoint is merged, not copied, and the new one is wrapped in `<checkpoint>` with a preamble that tells the model to
  continue without acknowledging it (`COMPACT` in `app/harness/prompts.cjs`).
- A tool result over 40K characters keeps its first 30K and its last 6K with the middle cut and the full text in a file; an old tool result that the
  engine shortens keeps its head and its last 300 characters. The end of a command's output is where its verdict is; a head-only cut lost it.
- The report rule says the report reaches its reader without transcript or tool output, so the evidence goes in it; the reports message says a finished
  agent does nothing more unless it is sent a message.

## Ported after 0.0.23a (in release 0.0.24a)

Each of these has its own page; the tests are named there.

- **A round of looking calls runs together** (docs/engine.md). Reads, searches, fetches and the like overlap up to eight at a time; anything that
  writes or waits is a barrier, so the order of effects is the order the model wrote; results come back in call order.
- **A checkpoint at pressure** (docs/engine.md). When trimming old tool output is not enough, the old part of the history is written up by the model in
  the structure of `/compact`; the task and the newest messages stay word for word. A request that a provider refuses for its size is answered the same way.
- **The changes card** (docs/changes.md): files created, changed and deleted by the turn, with line counts and diffs; exact for what the file tools
  write, found by a folder listing for what a shell command did.
- **`apply_patch` and the notes in AGENTS.md** (docs/files.md).
- **MCP servers by URL, and MCP resources** (docs/plugins.md).
- **In the chat** (docs/chat-rendering.md): keys hidden, `/copy`, Quote, Continue, search in History, `/stats`.
- **`@name` notes to one agent of the team** (docs/notes.md), **tool hooks** of Claude Code plugins (docs/plugins.md), **the provider's own usage figures** (docs/engine.md) and **crash-safe saving** (docs/chat-memory.md).
- **`HTTP_PROXY` and friends** (docs/engine.md).

Found and fixed on the way: a local MCP server's working folder was not kept in the plugin store's registry, so after a restart it started in a default
folder instead of its own (`sanitize` in `app/plugin-store.cjs` dropped `cwd`).

## Not done, and why

- **Hooks of other events and `http` hooks** (`ConfigChange`, `Elicitation`, a hook that is a web request): nothing in Zenith corresponds to the events, and a web request made on every tool call is a
  way to send the work somewhere without the user seeing it.
- **A command or server that a worker had started is not started again after a restart.** The saved account of the team names it ("Commands that were running when the program closed …") and the lead
  decides. Running a command again that nobody asked for at that moment is the kind of thing that should not happen by itself.
- **A running automation's notification and icon, and starting with Windows,** were not seen by a person (docs/automations.md).

