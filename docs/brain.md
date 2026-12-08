# Brains

A project keeps its knowledge in **brains**: Obsidian-style vaults, plain folders of Markdown notes
joined by `[[links]]`. A project can have several, one per subject. Every agent of the project reads and
writes them while **Brain mode** is on, and the user watches them grow as a graph in the middle of the
window.

Open any brain folder as a vault in Obsidian and it works: frontmatter, `[[wiki links]]`, `.md` files,
nothing else.

## Projects

A project is a folder plus the name the user gave it. The list lives in `projects.json` in the app's data
folder (`app/projects.cjs`); one project is active, and its folder is the workspace the agents work in.

- **New Folder** (top left) asks for a name. The folder is made under `Documents/Zenith Projects/<name>`
  (override with the `ZENITH_PROJECTS_DIR` environment variable). The small folder button next to Create
  picks an existing folder instead, and the name typed so far becomes its project name.
- A workspace chosen in an older version becomes the first project the first time the list is read.
- Double-click a project's name to rename it. The cross on hover takes it off the list; its folder stays.

## Where a brain lives

```
<project>/Brains/<brain>/
  Home.md               the map: what this brain is for, and a line for every note
  Project/…             folders group notes by kind
  Decisions/…
  How-to/…
  Gotchas/…
  Concepts/…
  Sources/…
```

A new brain starts with `Home.md` only. A project with the old single vault (`<project>/Brain/`) gets it
back as the brain **Main** the first time it is looked at; nothing is overwritten.

## The left column

The Brain button opens a tree like the one in Settings > Subagent use: **Projects**, each project with its
brains below it, and a plus at the end of every project.

- Click a brain to open it. Clicking a brain of another project also makes that project the active one,
  so the agents work where the brain is. The line to the selected brain lights up as one trail.
- The plus makes a brain right there: type a name and press Enter (Enter on an empty field makes
  "Untitled brain").
- Hold a brain and drag it onto another project to move it there, notes and links untouched.
- Double-click a brain to rename it. On hover a brain shows two small buttons: a folder, which opens the
  brain's folder in the file explorer with its notes showing, and a cross, which sends the brain to the
  recycle bin (it asks twice).
- The count at the right edge and the two buttons share one slot, so names never run under them.

## The middle: the graph

While the Brain button is on, the swarm steps aside and the selected brain is drawn in the shapes of
Obsidian's graph view (`Graph` in `app/renderer/brain.js`), into the same stage canvas as the swarm so it
sits under the chat the same way. Click a dot to open the note, drag a dot to move it, drag the
background to pan, scroll to zoom, double-click the background to fit. A faint dot is a link to a note
that does not exist yet; clicking it makes the note.

The numbers are Obsidian's, read from the installed app: dots are `max(8, min(3·√(links+1), 30))` wide and
scale with `√zoom`; labels fade in with `log2(zoom)`; the hovered dot and its neighbours stay bright and
the rest drop to 20 %; zoom is `1.5^(-wheel/120)`, eased; forces are d3's (centre 0.1, link distance 250,
repulsion −1000, collision radius 60, velocity decay 0.6, alpha cooling over 300 ticks).

The gear (top left of the graph) holds the same four panels as Obsidian:

| panel | controls |
| --- | --- |
| Filters | search (`path:`, `file:`, `tag:`, words, `-` to exclude), Orphans, Existing files only, Local graph with Depth |
| Groups | colour a dot by a search, e.g. `path:Decisions`; first matching group wins |
| Display | **3D**, Arrows, Text fade threshold, Node size, Link thickness, Animate (the vault builds up in order of creation) |
| Forces | Center force, Repel force, Link force, Link distance |

The settings are kept in the browser's storage (`zenith-brain-graph`); the reset icon restores the defaults.
A note's own colour (`color:` in its frontmatter) tints its dot when no group matches.

## 3D

The **3D** switch in Display turns the whole brain into a cloud in space. It is the same picture, not another
one: the dots get a depth, the picture tilts and the perspective grows in, and switching it off flattens the
brain out again (the setting is kept like the others).

- **The left button works as it always did**: drag a dot to move it (in the plane of the screen, at its own
  depth), drag the background to move the picture, scroll to zoom, double-click the background to fit (in 3D
  that also puts the tilt back).
- **The right button turns the brain**: hold it and drag, and the brain turns about its middle like a ball in
  the hand; let go while it is moving and it keeps turning and slows down. A drag to the right brings the front
  of the ball to the right, a drag down brings it down.
- The forces are the same ones in three axes (centre, links, repulsion, collision). Far dots are smaller and
  dimmer, near ones larger; links and dots are drawn from the far to the near; a small highlight makes a dot a
  ball. Labels are the same, only the nearest few dozen are drawn.
- It stays smooth: no allocation per dot per frame, colours are strings made once, the far-to-near order is only
  worked out again while something moves. A 780-note brain (the most a vault holds) draws in 1 to 2 ms a frame
  and keeps 60 frames a second while it is turned.

## Groups

A group colours every note a search matches (`path:Decisions/`, `tag:#x`, plain words, `-` to exclude).
The groups of a brain are kept **in the vault**, in `<brain>/.zenith/graph.json`, so the agents that build the
vault and the user who reads its graph share one set of colours:

- Every top-level folder becomes a group, with the next free colour, the moment its first note is written
  (and for a vault met for the first time, one per folder that holds notes). A folder the user took off the
  list stays off.
- `brain_group` lets an agent choose colours that mean something (green for Decisions, red for Gotchas) or colour
  a sub-folder; a nested folder is placed before its parent because the first match wins.
- The Groups panel of the graph shows the same list; changing a colour, a search or removing a group there
  writes the file, and an agent's change shows up in the panel.
- A note at the root belongs to no group, and `brain_write` says so; the digest lists each brain's groups with
  their colours so agents keep to them.

## A note

```markdown
---
title: Refresh tokens rotate on use
summary: A refresh token dies after one use.
updated: 2026-11-12
---

A refresh token dies after one use, so a stolen one stops working.

- part of [[Auth]]
- uses [[Session service]]
```

- **The file name is the title**, as in Obsidian: `Decisions/Refresh tokens rotate on use.md`, linked as
  `[[Refresh tokens rotate on use]]`. Links also resolve by path and by the `title` key.
- `summary` is one line for search and for the index. `updated` is written on every save. `color` is one of
  `red orange yellow green cyan blue purple pink`. `tags` are read and kept but never required. Unknown
  keys are preserved.
- Typed relation lines (`- part of [[…]]`, `- uses [[…]]`, `- supersedes [[…]]`) keep the graph readable.

## The note window

A click on a dot opens the note in **a real window of the desktop**, not a panel inside the app: it has its own
taskbar entry, it stays open when the main window is minimized, and several can be open side by side.

- **The layout is the app's own**, with its colours and nothing drawn between the parts: the frame and the left
  column are the app's background, the note sits on a card in the pane colour with the same rounded corner, the
  buttons of the title bar are the app's (`.winctl`). The title bar holds a dot with the note's colour, the colour
  picker, delete (it asks twice) and minimize / maximize / close. A narrow window (under 640 px) is the note alone.
- **The left column is the files of this brain**, in the tree of the Brain pane (same rows, elbows and trail to the
  open note): the notes of the top level, then a section per folder with its number of notes and the colour of
  its group, folders inside folders as rows with their own branch. A click opens a note in the same window, the
  line of the open note lights up from the top, a "+" at the end of every folder asks for a name and makes the
  note there. Folders you fold stay folded (per brain).
- **The note is always editable and always looks read** (Obsidian's live preview). The text is split into blocks
  (`ZMD.split` in `md.js`, the same blocks that are drawn): the block with the caret shows its Markdown, every
  other block shows as it reads. A click puts the caret where you clicked, arrow keys move from block to block,
  Backspace and Delete at the edge of a block join it to its neighbour, Enter keeps going in a list or a
  paragraph (an empty item leaves the list). A click on a link follows it, on a task's box ticks it, on the
  empty space below the text goes to its end; Escape leaves the block, and Escape with nothing open closes the
  window. Ctrl+B, Ctrl+I, Ctrl+K and the tools in the footer format the block; Ctrl+Z / Ctrl+Y undo and redo
  across blocks and keep the caret.
- It saves by itself (Ctrl+S saves now) and closing the window in any way saves what is unsaved first. A note an
  agent changes meanwhile shows without closing the window and the caret stays in its text; what you are typing
  is never replaced.
- A note already open is brought forward (and un-minimized) instead of opening twice. Links and backlinks inside
  a note open in the same window; the dot of the note whose window has the focus is tinted in the graph.
- A note window keeps **its own project and brain**, whatever the main window shows afterwards. It closes when
  its brain is renamed, moved or removed, or its project is taken off the list, and when the main window closes.
  The size and place of the last window are remembered (`note-window.json` in the app's data folder), and a new
  window opens a little to the side of it. The theme follows the main window.

**Reading** follows Obsidian's own typography, read from the installed app (a 700 px column, 16 px on a 1.5
line, headings at 1.618 / 1.462 / 1.318 / 1.188 / 1.076 / 1 em, a 2 px quote rule, pill tags, callouts tinted
at 10 %) in Zenith's colours: the app's surface and ink and one purple accent. It shows the inline title, a
Properties block (summary, tags, colour, updated), callouts (`> [!warning] Title`, foldable with `+` / `-`,
fifteen types with their icons), `==highlights==`, `#tags`, task lists, tables, code, `[[Note|alias]]`,
`[[Note#Heading]]` and `![[Note]]` embeds (the note's text shows in place), and hides `%%comments%%` and
`^block-ids`. A link to a note that does not exist yet is dashed; clicking it makes the note.

**The block being typed in** is the Markdown source in the same place, size and spacing as the block reads, with
the markers dimmed and links, tags and list markers in the accent, code in its colours. Weight and size follow
the kind of block (a heading's source is as large as the heading) and never change inside a line, so the caret
and the selection stay exactly on the text. An empty line right below a paragraph, list, quote or table belongs
to it while the caret is on it, so Enter never makes the page jump.

## The brain is also the todo list

While Brain mode is on there is no `todo_write`: the team's checklist is a note in the brain. A **task file** lives
in `Tasks/` and is plain Markdown that Obsidian, the note window and every agent read the same way:

```markdown
Goal: Build the seahorse deck.
Owner: m3 Build the deck
- part of [[Make me a seahorse deck]]

## Tasks
- [x] T1 Slide 1: title and layout @m3.w1 → src/slides/01.html, page_check clean
- [/] T2 Charts slide @m3.w2
- [ ] T3 Speaker notes (after T1, T2)
- [!] T4 Fonts do not load @m3.w4 → blocked: no network for the CDN

## Log
- 14:02 m3.w1 done T1
```

`[ ]` open, `[/]` being worked on, `[x]` done, `[!]` blocked, `[-]` dropped. `@owner` is an agent id (`m3`,
`m3.w2`), `lead` or `user`; `(after T1)` says what comes first; `→ …` is the result or the reason. The file is the
only state (no database), so the user can tick a box in the note window and the agents read the change. The
boxes draw all five marks in the note window and in the chat.

**Who makes the lists.** Zenith does, so it works even when a model forgets:

- `team_start` makes the **job's list** (one line per manager, with its `(after …)` order, ticked by Zenith when the
  manager finishes) and **one list per manager**, linked to the job's list, with the manager's Done-when checks as
  its first items. The graph shows the tree: job list, manager lists, and the notes they link.
- A manager **expands** its list with `brain_task add` (one item per piece that can be built alone) and gives each
  worker its items by number in the task it passes to `subagent_spawn` ("Do T3 and T4"). A worker spawned without
  numbers gets a line of its own. Workers claim, tick, block and add to the same list; an item added for a
  teammate tells that teammate, and finishing an item tells the owner of what was waiting on it.
- When an agent starts, its lines turn to `[/]`; when it ends, what it left open is closed with its report
  (`[x]`), or blocked when it failed, was blocked or was stopped. An agent about to report with open items in its
  list is sent back once (the same nag `todo_write` had); a lead that ends its turn with the job's list open is
  sent back once, too (`BRAIN_OPEN` in `app/chat.cjs`).
- A lead working alone (or in the one-agent mode) makes its own list with `brain_task_plan`.

**Rules.** An agent changes its own items and the free ones; the keeper of a list (the lead, the manager) changes any;
nobody takes an item from a teammate who is still at work. A list holds up to 60 items (then a second list,
`part_of` the first); task files may be longer than notes (400 lines). Keeping a list is not "writing down what
was learned": it does not satisfy the knowledge checkpoint. The digest in every prompt lists the job's lists
with their progress and **earlier lists that still have open items**, so unfinished work is picked up again.

The chat's checklist for the lead is the job's list; the swarm panel's count for a manager is its list.

## The team talks in the brain

With Brain mode on (and a project open) the agents do not talk through a board and messages nobody else can see: the
**plan**, the **conversation** and the **decisions** are notes in the brain, so the team works from one record, the user
reads (and joins) it in the graph, and the next job starts from it. `board_post`, `board_read` and `team_message` are not
offered then; `brain_talk` and `brain_talks` do what they did and keep the record. Without the brain nothing changes.

| Where | What goes there | Who writes it |
| --- | --- | --- |
| `Plan/<job> plan` | the blueprint: what is made, in which form, who owns what, the structure and contract, shared files, and a **change log** with the reason for every version | the lead (`blueprint_write`), the manager that sets the structure; the user |
| `Talk/<topic>` | the conversation: a question, an answer, a proposal, an objection, a decision, one thread per topic | every agent (`brain_talk`); the user |
| `Tasks/<list>` | who does what and in which state | `brain_task` (see above) |
| the report | what is done, when an agent ends: the only thing its boss gets | the agent |
| `subagent_message` | an order down the line: rework, a new instruction, bringing a finished agent back | the lead, a manager |

### The plan, rewritten

```markdown
Goal: make me a seahorse deck
Version: 3
- tasks [[Make me a seahorse deck]]

## Plan
…the lead's plan…

## Structure
> By m3 “Build the deck”
…structure and contract…

## Changes
- v1 14:02 lead: the first plan; started m1 “Facts”, m2 “Look”, m3 “Deck”
- v2 14:21 lead: Charts move to m4: m2 found no data
- v3 14:30 user: the user rewrote the plan
```

The blueprint every agent builds from is still the text Zenith puts into each brief; the note is where it lives and
changes. **A rewrite says what changed and why** (`note`; `blueprint_write` refuses an update without it), and the reason is
a line of the change log. When a report, a thread or a failed check shows the plan is wrong, the lead rewrites it before it
directs anyone; an agent that finds the plan wrong says so in the thread "Plan" (to the lead), keeps to the plan until it is
rewritten, and is told when it is. The user may rewrite the plan in the note window: a moment after the note is saved the lead
and every agent at work are told, the new text is the blueprint from then on, and the log says the user did it.

### Threads

```markdown
Topic: Accent colour
Status: settled
People: m3.w2 “Slides 1 to 3”, m2 “Deck look”
- part of [[Seahorse deck plan]]

## Thread
- 14:02 m3.w2 → @m2: What accent colour should the charts use?
- 14:04 m2 → @m3.w2 ✔ decided {accent.colour}: The charts use #7c5cff.
```

- **One topic is one thread** for the length of a job (same words, any case, `[[link]]` or file name). A topic new to the job
  is a new note, named after it. `to` says who must answer (`lead`, an id or a name, several with commas, `all`); with no
  `to` the others in the thread hear it, and a new thread goes to whoever started the writer.
- **Those asked are told at once** and wake if they were waiting; the other people in the thread hear it at their next step.
  Nobody else is mailed: they find the thread in `brain_talks`, and each brief lists the open threads (those the agent is in
  or asked in first).
- **`decide: true`** is the team's fact (a position, a size, a name, a signature, a finished file): everyone working is told,
  and it is also on the board of facts under its `key`, so a later decision under the same key replaces the old one and every
  agent that starts later begins from it. A thread with a decision and no question after it is **settled**.
- **A question must be answered.** What is asked of an agent stays open until it writes in that thread. An agent about to report
  with questions open is sent back once; if it ends without answering, whoever asked is told (and does not wait).
- **A finished teammate** is brought back by whoever may send work back (the lead, its own boss, a tester); for anyone else the
  entry is still written, and the writer is told that nobody will read it and to tell the lead if something has to change.
- **Stuck talk is seen.** A thread of six entries nobody has settled is shown to the lead once, to decide it; the lead's wake-up
  note lists the open threads. A thread of 80 entries goes on in a new one (`<topic> 2`, `- continues [[…]]`).
- **Plan and threads are Zenith's notes**: `brain_write` refuses `Plan/` and `Talk/` (a hand-written note would break the format),
  they may be as long as an index, they are not "writing down what was learned", and the brain digest in every prompt leaves them out of "latest".
  Each thread is `part of` the plan note, so the graph shows the talk around the plan; `Plan` is a yellow group (with Tasks), `Talk` pink.

### The user takes part

A thread or the plan opened in the note window is a plain note. A line added to a thread (in any form, or the form above) reaches
the people in it and the lead a moment after the note is saved (`ZENITH_HAND_MS`, 1.5 s); a line with `→ @m2` is for them, a line
that says `✔ decided` is a decision. What Obsidian edits on disk while Zenith is not looking is not noticed until an agent reads the
note again.

### Tools

| tool | does |
| --- | --- |
| `brain_talk` | One entry in a thread: `topic`, `text`, `to`, `decide` (with `key`, `evidence`). The answer says who was told and whether the thread is settled. |
| `brain_talks` | Without a topic: the blueprint, who is on the team, what is decided and the threads (open first). With a topic: that thread in full. |

Presets and skills that name `board_post`, `team_message` or `board_read` are read as `brain_talk` / `brain_talks` in Brain mode
(`prompts.cjs` `talkWords`), and each role gets one paragraph on how it talks (`TALK_BY_ROLE` in `brain-prompt.cjs`) next to the
rules every agent shares (`RULES_TALK`).

## The brain is always there

With Brain mode on and a project open, Zenith makes the brain before the first agent starts
(`app/brain-start.cjs`), named after the project folder, unless one exists:

- **Coloured groups** for the kinds of notes: Tasks yellow, Project blue, Decisions green, Gotchas red, How-to
  orange, Concepts purple, Sources cyan (an older brain only gains the Tasks colour; the user's own groups stay).
- **A seed read from the workspace**, once: `Project/Layout` (the top level of the folder), `Project/Stack and
  commands` (name, entry, scripts and dependencies from `package.json`, the other manifests present), and
  `Project/Overview` (the opening of the README, AGENTS.md or ZENITH.md). Only what the files say; an empty
  workspace gets no invented notes. Secrets are not read (`.env` and hidden files are skipped).
- A turn that only plans (plan mode) never makes a brain.

## Rules the tools enforce

- **Short.** A note is capped at 140 lines / 6000 characters; `brain_write` refuses a longer one and says to
  split it. The skills ask for 60 lines. Index notes (`Home.md`, `Index.md`) are maps and may reach 400 lines.
- **Connected.** A note nothing links to is listed in the nearest `Index.md` above it, else `Home.md`, under a
  `## Folder` heading, with its summary. The answer of `brain_write` names `[[links]]` that point at nothing.
- **Inside the vault.** Paths are relative; `..`, hidden folders and the characters Windows forbids are refused.
- **Update, do not duplicate.** Search first; write the existing path. `append: true` adds to a log or table.
- **No secrets.** Keys, tokens, personal data and transcripts do not belong in a brain; the skills say so.
- **Plain files.** UTF-8 Markdown, one file per note, no database or index file. Git-friendly.

## Tools (Brain mode only)

| tool | does |
| --- | --- |
| `brain_search` | Words over **every brain of the project**, or one (`brain`); returns brain, path, title, snippet. |
| `brain_read` | One note in full; the brain is found if not named (selected one first, then the others). |
| `brain_list` | The brains, and the notes of one (or of the selected one) with summaries. |
| `brain_write` | One short note; `brain` names the brain (default: the selected one); `append` adds. |
| `brain_new` | A new brain with a Home note. |
| `brain_group` | Colours a folder of a brain (a group), or takes the group off. |
| `brain_tasks` | The todo lists: items with state and owner, what is free to take, results. Your own list and the job's, or any list by name. |
| `brain_task_plan` | Makes a task file (`Tasks/<name>.md`): a list for the job, an area or a phase, linked into the graph. |
| `brain_task` | Works a list: `claim`, `done` (with the result), `block` (with the reason), `add`, `assign`, `reopen`, `drop`. The answer shows progress and what is free next. |

Plan mode gets the four reading tools (`brain_tasks` included). Every role (lead, manager, worker, and the one-agent
mode) gets the same tools and rules, for API models and for the subscription CLIs (Claude Code, Codex), which reach
them through the same tool list; each role also gets a short paragraph on how it uses the lists
(`BY_ROLE` in `app/harness/brain-prompt.cjs`).

## What the agents are told

`app/harness/brain-prompt.cjs` gives every agent short rules that name the **moments** to act, because a vague
"check the vault" is the instruction that gets skipped:

- **Read first** when the task arrives, before changing an area not yet touched in the job, before deciding,
  before asking the user, and when an error repeats; say which notes were used, or "nothing recorded".
- **Write as you work**, in the same step: a decision and why, a verified fact, a command that worked, a
  surprise that cost time, a source that settled a question, how a part is built.
- **Name and link like Obsidian**, and fix the dead links the tool reports.
- **Build in groups**: every note in a folder, one folder per kind, each folder a coloured group.
- A digest lists the project's brains, which is selected, their folders and latest notes. With the task lists'
  digest it is what the brain holds right now, so it changes with every note and tick. Managers and workers get it in
  their system prompt (each lives one turn). The conversation's lead gets it with the request instead
  (`live` in `brain-prompt.cjs`, `requestNote` in `app/studios/base/index.cjs`), and only when it changed since the
  history last carried it: its system prompt comes before the whole history, and a change there made every turn
  read that history again without the provider's prompt cache.

Managers and the one-agent mode also get four skills in full (`app/harness/skills/`, shown in the manager library only
while Brain mode is on); a worker gets the rules:

- `brain-start`: when to make a brain, what to seed it with.
- `brain-notes`: one idea per note, the file name as the claim, relation lines, the shape of each kind.
- `brain-links`: folders, Home, hub notes, no orphans, no dead links.
- `brain-keep`: the triggers, the lint pass (contradictions, duplicates, missing pages, stale claims), what never goes in.

Their sources are named in each skill's header: Karpathy's "LLM Wiki" idea file, kepano's `obsidian-skills`,
`obsidian-mind`, `claude-obsidian` and Basic Memory.

### The checkpoint

A turn in Brain mode that did real work (four or more tool calls) and wrote nothing to a brain gets one more
step before it ends: a reminder to write down what a later agent should not rediscover. A short turn is left
alone. (`BRAIN_CHECKPOINT` in `app/chat.cjs`.)

## Brain mode

Brain mode is the switch under Subagents and Agent in the work-mode menu. It is a preference, not a mode of
its own: turning it on from the menu opens the Brain pane. The next message carries `brain: true`; Zenith makes the
project's brain if there is none (see "The brain is always there"), and the harness adds the brain tools to lead,
managers and workers, and the rules to their prompts. A job that is already
running keeps the tools it started with. The state is kept in `localStorage` (`zenith-brain`).

## Code

- `app/projects.cjs`: the project list, the active project, the selected brain per project.
- `app/brain.cjs`: the vaults: names, notes, links, search, digest, index, graph, move.
- `app/harness/brain-tools.cjs`, `app/harness/brain-prompt.cjs`: the nine tools, the rules.
- `app/brain-tasks.cjs`: the task files (parse, write, claim/done/block/add/assign, ownership, the job's and the managers' lists, a worker's line, closing an agent's lines, the digest and brief). `app/brain-start.cjs`: the brain that is always there (made, coloured, seeded). `swarm.cjs` calls them at `team_start`, `subagent_spawn`, agent start/finish and for the open-items nag; `chat.cjs` before each Brain-mode turn and for the closing checkpoint.
- `app/brain-talk.cjs`: the threads (`Talk/`: format, post, read, overview, who has been asked what, what the user added). `app/brain-plan.cjs`: the blueprint as a note (`Plan/`: save with its change log, read a hand-made change back). `swarm.cjs` delivers (`brainTalk`, `brainTalks`, `planNote`, `adoptPlan`, `deliverHand`) and `brain.cjs` `onWrite` tells it who wrote a note.
- `test/brain-talk.test.cjs`: threads, the plan note, who may write them, how the user's hand is told from Zenith's, without Electron. Section **X** of `test/harness.test.cjs`: a team that asks, answers, decides, is asked by the lead and answers it, rewrites the plan with a reason, and hears the user.
- `test/brain-tasks.test.cjs`: task files, tools, ownership, bookkeeping and the bootstrap without Electron. Section **R** of `test/harness.test.cjs`: a real turn with a team, a worker and an unfinished list.
- `app/renderer/brain.js`: the tree, the New Folder popover, the graph and its panel.
- `app/renderer/note.html`, `note-window.js`, `note-window.css`: the page inside a note window: the files tree, the live editor (blocks that read, the block with the caret as source), the formatting tools. The tree's styles are the Brain pane's (`.bt-*` in `styles.css`).
- `app/renderer/md.js`: `ZMD.split(text)` gives the blocks `ZMD.render` draws, as ranges of the text.
- `app/main.cjs` (section "Notes"): makes and tracks the note windows; `note:*` IPC works on the window's own project and brain (`brain.inProject`).
- `app/renderer/md.js`: the Markdown renderer; `{ obsidian: true }` turns on callouts, marks, tags, comments, block ids.
- `app/main.cjs`: `projects:*`, `brains:*` and `brain:*` IPC, `brain:changed` / `projects:changed` broadcasts.
- `test/brain.test.cjs`: vaults, groups and projects without Electron. `test/markdown-obsidian.test.cjs`: the reading view's syntax. Section **Q** of `test/harness.test.cjs`: tools,
  prompts, a subagent writing a brain, the checkpoint, Brain mode off.
