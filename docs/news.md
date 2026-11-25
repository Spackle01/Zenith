# The news column

The left window shows what the team is doing as news, not as a list of agents. The lead and the managers write blocks while
they work; Zenith draws them from templates and keeps the whole-task block itself. The agent tree is still there behind the
**Display Agents** button at the bottom left (with "Agents active: N" on top of it).

| Piece | Where |
|---|---|
| The store: one block per topic, the caps, the whole-task block, reading the list forgivingly | `app/news.cjs` |
| The tool `news_post` (the lead and every manager, the Efficiency Manager too; never a worker, and not one agent working alone) | `app/harness/tools.cjs` `NEWS_POST`, `app/swarm.cjs` `newsPost` |
| The whole-task numbers from the real agents | `app/swarm.cjs` `liveJob`, `partValue` |
| What the lead and the managers are told | `app/harness/prompts.cjs` `NEWS_LEAD`, `NEWS_MANAGER`; the `team_start` result |
| Pictures made small, files, the IPC | `app/main.cjs` `newsImage`, `newsFile`, `news:list`, `news:changed`; `app/preload.cjs` |
| The window: the button, the cards, the templates | `app/renderer/news.js`, `news.css`, `index.html` |
| Live sources: `workers` and `files` of the swarm, what each agent has written | `app/swarm.cjs` `newsSource`, `noteWritten`; files: `app/main.cjs` `newsStat`, `newsRead` |
| Tests | `test/news.test.cjs` (the store), `test/news-live.test.cjs` (variety, live blocks, tidiness), `test/harness.test.cjs` sections A7 and A7b |

## Who writes it

The lead and the managers, never a worker. A worker builds one piece and reports to its manager; the manager turns what its
workers report into news (or connects a block to them with `from: "workers"`).

- **The tool is not offered to a worker** (`forRole`), and a worker's instructions do not mention the news at all.
- **A call is refused anyway:** every tool call is checked against the caller's own tool list (`The tool news_post is not available
  here`), and `newsPost` itself only accepts the lead and a manager.
- **The reminder goes where the reports go.** A `subagent_wait` that returns reports adds `News: if these reports change what the
  user should see, update your news block now (news_post)`. Only the lead and the delegating managers wait for reports, so only
  they hear it, and only when one arrived. The `team_start` result asks the lead for the first block.
- The Efficiency Manager is a manager and may post (what it scouted, what it handed over); it is not one of the bars of the
  whole-task block, because it builds nothing.

## Small by construction

The column is a state, not a feed.

- **One block per topic.** `news_post` takes a `key`; posting the same key again updates that block in place (a new value, a
  better picture, one more step done). Two managers can use the same key without meeting: a block's identity is its author and
  its key.
- **Ten blocks at most**, four from the lead and three from each manager. Past its share an author's oldest block is replaced,
  and the tool result says which one, so the agent learns to update instead of adding. The whole-task block is not one of the ten.
- **No more than two blocks of one template.** A third `finding` is refused with the templates the column does not show yet
  (the charts first, each with what it needs), so the column is not ten findings. Updating a block, or turning it into another
  template, is not a new block.
- **It clears itself.** The blocks of an author that has finished are cleared after 15 minutes, and after 2 while the column is
  crowded (8 blocks or more); when the column is full the oldest block of a finished author is replaced before one of an author
  at work. Every tool result lists what the author holds (`Yours: plan, speed`) and, from 8 blocks, asks it to drop what is
  outdated or done with (`drop: true`); the instructions say the same.
- **Drawn rarely.** The window draws a burst of changes at most five times a second, patches a card instead of building it again
  (rings, bars and columns glide to the new value, a figure counts up, a line draws itself again, changed words come into
  focus), and draws nothing at all while the tree or another pane is on screen; it catches up when the column comes back.
- **In memory, for the chat that is open.** A new chat (`swarm.reset`) starts an empty column.

## The whole task

The first block, `job`, is Zenith's own. The donut is the weighted progress of the lead's managers (the Efficiency Manager
coaches and is not counted), with one bar per manager (six at most). A manager with workers is as far as its workers are and is
never full before it has finished itself, because it still assembles; one without workers is as far as its todo list says; a
manager that failed or was stopped keeps what its workers had finished, so the donut does not reach 100 % over a failure. A bar
with nothing to measure yet stays at nothing and moves.

The numbers cannot be posted. The lead may post key `job` to give it a title, a line and a detail (the default title is the goal).

## Live blocks

Anything that changes while the work runs is not reposted: the block is connected to a real output with `from`, and Zenith
keeps it current. A live block carries a small breathing ring in its corner.

| `from` | What the block follows |
|---|---|
| `"workers"` | the author's workers as bars (done, working, queued, failed; a working one as far as its todo list says); for the lead, all workers (six at most) |
| `"files"` | the files the author and its team have written, newest first (five at most); `files` template |
| a workspace path | a file the work keeps writing, read again when it changes (looked at every 2.5 s, the last 256 KB) |

A file is read by its kind: **JSON** is the fields of a post (`number`, `value`, `items`, `values`, `title`, `text`, `delta`,
`unit` ...; an array is `items`), **CSV** is rows of `label,value` (a header is skipped; one column of numbers is the values),
a **log or note** gives its last line (as the text of a finding, milestone or alert) and the figure in it (`6/10`, `72 %`, a
number), an **image** becomes a live picture whose thumbnail is made again when the file changes. So a worker can write
`out/tests.json` with `{"number":"31/40"}`, a benchmark can append to `out/speed.csv`, a script can overwrite `out/preview.png`,
and the block on the left keeps up with no agent posting anything.

- A file that is not there yet makes the block wait; it appears when the file does, and the tool result says so.
- A file that does not fit the template is refused at the post (`The source "x" does not fit a columns block: columns needs
  items ...`); a later change that does not fit leaves the block as it was.
- Dropping or replacing a block ends its connection; nothing is watched when there is no block.
- The whole-task block `job` is live in the same way, from the swarm.

## Easy for the agent

The data of every template is the same few fields: `title`, `text`, `tag`, `detail`, `tone`, `size`, `image`, `number`,
`value`, `delta`, `unit`, and **one list, `items`**, whose entries mean what the template needs (a bar, a step, a column, a
file, a picture; `values` is the same list for a line when the points need no names).

- **The list is read forgivingly:** objects `{label, value}`, plain strings (`"Mon: 4"` is a label and a number, `"files/a.html"`
  a path), bare numbers (`[4.2, 3.9, 3.1]`), a map (`{Mon: 4, Tue: 7}`), a comma list (`"Facts, Build, Check"`), and the older names
  `bars`, `steps`, `files`, `images`, `points`. Other words for the same thing are taken too (`name`, `text`, `title` for `label`;
  `v`, `y`, `count`, `amount`, `score` for `value`). `value` of a bar or ring is 0 to 1 (a plain 62 is read as 62 %).
- **A refusal says what is missing and gives an example that works**, copied from the same table the tests post from:
  `columns needs items: [{label, value}]. Example: {"key":"week","template":"columns", ...}`.
- **The instructions say the rules once:** a different template for each block, numbers as charts, live things connected with
  `from`, the column kept to six or seven blocks (`NEWS_LEAD`, `NEWS_MANAGER`).
- **The tool description says which template fits which news** (over time → line or spark, shares → donut, several values →
  columns, compare or ranking, one score → gauge or rings, x of y → dots, finished → milestone, needs the user → alert).
- Lists are cut to what the template can draw (6 bars, 7 steps, 4 pictures, 8 columns, 3 rings, the newest 24 points).

## Templates

| Template | Fields | Looks like |
|---|---|---|
| `progress` | `value` or `items` [{label, value}] | the percentage, one bar cut into done / at work / waiting / failed, the goal, and only the parts that still matter (the done ones are one line; the open card lists them all) |
| `bars` | `items` [{label, value}] | the bars alone; `done` bars are in full ink, `queued` ones dashed |
| `picture` | `image`, `title`, `text` | a picture with the words below |
| `gallery` | `items` [{src, caption}] (up to 4) | a grid of pictures with captions |
| `stat` | `number`, `delta`, optional `value` | a big figure that counts up, a trend chip (▲ 3, ▼ 4.5 %), a thin bar |
| `milestone` | `title`, `text` | a check mark that draws itself, the words (a finished thing) |
| `finding` | `title`, `text`, optional `image` | a headline, a line, a small picture |
| `steps` | `items` [{text, state: done, active, todo}] | a rail of steps, the current one blinks |
| `files` | `items` (paths, or {path, label, note}) | a row per file the user can open with a click: a chip with its ending (or the note: SKILL), the name (or the label the agent gave it) and its size |
| `alert` | `title`, `text` | what needs the user, outlined in red, always first |
| `line` | `items` / `values` (≥ 2, labels optional), `unit`, `number`, `delta` | a smooth curve with the latest value and the change, the highest and the lowest value named at the right, the first and the last label under it; the pointer reads the value under it |
| `spark` | `values`, `number` | a figure, the change from the first point to the last, and a small curve (half width) |
| `columns` | `items` [{label, value}] (up to 8), `unit` | columns that grow, every value on top of its column (up to 6 columns; with more, the highest and the one under the pointer), the highest in full ink |
| `donut` | `items` [{label, value}] (shares, up to 6), `unit` | one bar cut into the shares, the total on top, and under it each share with its own figure and percentage; the pointer lights one share |
| `gauge` | `value` or `number: "72%"` | a half circle and the figure, nothing else (half width) |
| `dots` | `number: "6/10"` (up to 24 cells) | the figure and one row of segments, the done ones filled in turn, the next one blinks (half width) |
| `rings` | `items` (up to 3) [{label, value 0-1}] | a small ring each, side by side, the percentage in it and the name under it |
| `compare` | `items` (two: before, after), `unit`, `delta` | two bars and what changed (▼ 50 %) |
| `ranking` | `items` [{label, value}] (up to 6) | the highest first, each bar against the best |

Every block also takes `tag` (a one- or two-word kicker), `tone` (`good`, `warn`), `size` (`half` sits beside another block: stat,
spark, milestone, picture, gauge and dots only) and `detail`, which shows when the block is opened. A change of template starts
the block over; `drop: true` removes it. The charts use shades of ink (the parts of a donut or rings are 100, 66, 42 … %), red
only for `warn`.

## In the window

- **Numbers first, few words.** A card is its kicker, one figure or picture, and a title and a text of two lines at most (one beside a figure). Who wrote it is not on the card: it is in the open card with the time. In the corner of the card a small count says how far it is (`3/6` parts, `2/4` steps, `4` files). The text of a block is cut at 100 characters, its title at 64; the lead and the managers are asked for a figure and two to four words instead of a sentence.
- A card opens in place on a click (or Enter): the detail, a larger picture, the author and "12 s ago". Several can be open.
- A dot on a card says it changed since you last pointed at it; an update also draws a hairline that fades.
- Nothing to tell yet shows Zenith's waiting mark and no text: a core dot with three drops of one liquid. The drops leave the core one
  by one, hang from it by a thin neck, and flow back in one by one, melting into it like drops of water; every join is a smooth
  curve. It is drawn by `app/renderer/melt.js` (`ZMELT.make()` gives an `<svg>` in the current text colour, `frame(t)` draws any
  moment of the 6.1 s loop, `play()` / `stop()` run it), only moves while the column is on screen and empty, goes out with a blur
  when the first news arrives, and is a still picture under reduced motion. Test: `test/melt.test.cjs`.
- **Display Agents** is a toggle (remembered). On, the tree takes the place of the news with "Agents active: N" on top; off, the
  news comes back. The Plugins, Design and Brain panes still replace either.
- Two half-width blocks sit side by side and are as tall as each other.

## Files the user should look at (the shelf)

A skill an agent saved (`skill_save`) and a file it handed over (`present`) are what the user should open, so Zenith puts them on the
column itself (`shelve` in `swarm.cjs`, `shelf` in `news.cjs`) and no agent has to remember to post them. It is one `files` block,
key `shelf`, of the author: the lead's, a manager's, for a worker its manager's (a worker writes no news), and for one agent working alone the
lead's, so Agent mode has news too. The newest file is first, a file that is there already moves to the front, the shelf holds the last six, and a
skill is a row with a SKILL chip and the title it was given. A file that is not there, or a column that cannot take one more files block, is left out
without an error: the shelf is a courtesy and never makes a tool call fail. A click opens the file the way every file card of the chat does (a Markdown
file in its own window, drawn). An agent can still post a `files` block by hand for other finished files (`items` are paths, or `{path, label, note}`); its
size comes from the file itself. Tests: `test/news.test.cjs` (the shelf), `test/harness.test.cjs` section A4 (a worker's skill, the lead's `present`).

## Pictures

`image` is a path in the workspace (or the home folder) or an https link. A file is made small in the main process (560 px wide,
JPEG, or PNG when it has see-through parts) and served as `zenith://news/<id>`, so a screenshot of 4000 pixels is never decoded
in the window for a card of 220; the last 40 stay in memory. An svg, gif, webp or avif that Electron cannot shrink goes through
as it is if it is under 700 KB.

## Seeing it without a team

`scratchpad` scripts are not part of the app. To look at the column: start the app on a scratch profile with
`--remote-debugging-port` and `--inspect`, and from the inspector call `process.mainModule.require('<app>/news.cjs')`:
`setLive({ value, title, text, bars })` for the whole task and `post('m1', 'Deck look', { key, template, … })` for a block;
the window reacts exactly as it does to agents. A running app has the store it started with: restart it after changing
`news.cjs`; the renderer files only need a reload.
