# Performance: what the window costs, and what was done about it

Zenith is a window that is mostly idle: a few dots on a canvas, a chat, a file tree. It used to cost far more than
that, and opening the Design pane stuttered. This is what was measured, what changed, and how to measure again.

Measured on a Snapdragon X laptop (ARM64, Adreno X1-45 integrated GPU, display scale 1.875, window 1455×871).
CPU figures are percent of one core, for the GPU process and the renderer, read from Chromium's own process info.

## What was found, and what changed

| Where | Before | After |
|---|---|---|
| **Idle window** (nothing happening) | GPU 77 %, renderer 9 % | GPU 3 %, renderer 1 % |
| **A long chat that is growing** (a streaming answer, scrolled up) | GPU 52 % | GPU 16 to 22 % |
| **Opening the Design pane** (first time in a process) | 37 to 40 fps, worst frame gap 270 to 370 ms, GPU 1.0 to 1.5 s of work | 48 to 50 fps, worst gap 130 to 210 ms, GPU 0.7 to 0.85 s |
| **Brain mode, graph at rest** | every frame, like the idle window above | ten frames a second until the pointer touches it |

1. **The stage is painted only when something on it changes** (`frame()` in `app/renderer/app.js`). The agent graph
   is a 2D canvas that a WebGL pass uploads as a texture and blurs under the chat (a 37-tap Gaussian, two passes) —
   and it did all of that 60 times a second whether or not anything moved. Now `draw()` says whether anything is still
   moving (a node fading in or out, a highlight or the camera on its way) and `frame()` paints only then, on a hand
   movement, or when something asked for a frame with `wake()` (a new swarm event, a theme change, a resize, a
   selection). While the simulation only drifts (agents at work) it paints every other frame; at rest one a second as
   a safety net, and the frame loop itself sleeps on a timer in between instead of waking 60 times a second.
2. **The blur shader does less per pixel.** The Gaussian weights depend only on the tap, so they are computed once in
   JavaScript instead of 37 `exp()` calls per pixel per pass; a tap and its mirror are fetched together; and the picture
   is uploaded into storage made once (`texSubImage2D`) instead of reallocating the texture every frame.
3. **The scroll-edge veils have three strips, not twelve** (`app/renderer/edges.js`). Each strip is a backdrop blur the
   GPU redoes whenever anything behind it changes, and every scrolling list has two veils. Three strips look the same
   (compared side by side at the chat's top and bottom edge) at a quarter of the cost.
4. **The Design pane opens with less going on at once.** About a dozen rows each blurred on their own inside a list that
   blurs as a whole; now the rows slide and fade in one after another and the list comes into focus as a whole. The rows
   show a 144 px copy of each cover (`app/renderer/designs/thumbs/<id>.jpg`, 2 KB each, listed as `thumb` by
   `app/designs.cjs`) instead of decoding the 640 px original for a 54×34 picture; the large cover loads only for the
   preview beside the pointer.
5. **Streaming text is laid out half as often.** The typewriter re-renders the answer's Markdown (3 to 5 ms for a long
   answer on this machine) on every frame; it now does it every other frame with twice the text, at the same speed.
6. **The tree's timer runs every 1.2 s at rest** (it still runs every 0.4 s while agents work, and a message that starts
   work refreshes it at once).
7. **Brain mode** asks the graph whether it is `calm()` (the simulation is cold, no camera glide, turn, drag or zoom)
   and then paints ten frames a second; the pointer moving over it brings back full rate for a second.

Not changed: Brain mode with a moving graph and the agent graph while it simulates still paint every frame; the
Design pane's open is still the heaviest single animation the window plays (the whole list blurs in, the file tree blurs
out); the canvas resolution is still capped at a scale of 2.

## Measuring again

The numbers came from a scratch copy of the app (its own `--user-data-dir`, `--remote-debugging-port`) driven over the
DevTools protocol:

- CPU per process: `SystemInfo.getProcessInfo` on the browser endpoint (`cpuTime` of the `GPU` and `renderer` rows),
  read before and after a window of a few seconds.
- Smoothness: a `requestAnimationFrame` loop that records every frame time while the pane opens; the gaps between
  frames show stalls the average hides. `Tracing` with the `gpu`, `viz` and `cc` categories shows which GPU task a
  stall was.
- A/B tests of a CSS rule: inject a `<style>` after load and measure again on a fresh instance each time (the first
  use of an effect in a process is the expensive one, so a reused instance hides it).
- "The look did not change": `perf-main-window-before.png` and `perf-main-window-after.png` in this folder are the same
  window (`app/renderer/index.html`) at 1455×871 before and after the renderer pass, with the same 373 elements and the
  same canvas rectangles (1202×825 and 352×82). The final review measured them differing in 1491 of 1,261,170 pixels
  (0.12 %), concentrated in text rows (the top-right icons, "Subagents", the input labels) — sub-pixel text reflow, no
  layout or colour change. Where a window depends on a real project, compare the element count and the rectangle of
  every canvas as well: those are exact, where a screenshot also carries the font rasteriser's jitter.

Things that spoil a measurement:

- **A covered window draws nothing.** Windows marks a window that another window covers as occluded and Chromium stops
  producing frames for it, so a test window with the same size and place as a running Zenith shows no animation at
  all. Start test instances with `--disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows`.
- A fresh profile has no shader cache; the user's real profile does (`GrShaderCache`, `GPUCache`), so a one-time
  compile stall seen in a fresh profile is smaller in real use. Compare like with like.
- The numbers move by a quarter from run to run on a busy machine; trust a difference only when it repeats.
- Creating a project through `window.zenith.projects.create` makes its folder under the user's Documents, not in the
  test profile: remove such a test project afterwards.


# Second pass: what an agent is told, what the main process does, what is installed

Measured on 2026-11-19 on the same kind of machine (a busy, nearly full disk). Every figure is a before and after taken
by the lane that made the change; the numbers behind each line are in the brain notes of the project (Decisions/ and
Project/). Behaviour is unchanged: the tests pin it (`npm test`).

## What every request carries

| | Before | After |
|---|---|---|
| Tool schemas of the lead, Brain mode on (46 tools) | 47 053 chars | 31 782 (−32 %) |
| Tool schemas of the lead, Brain off (38 tools) | 37 929 | 25 953 (−32 %) |
| Tool schemas of a worker / one-agent mode | 20 698 / 23 570 | 15 768 / 17 406 |
| Skills plus presets (Markdown) | 123 270 B | 97 161 B (−21 %) |
| `BASE`, `WORK`, `SOLO`, `PARALLEL`, `REPORT`, `RULES`, `RULES_TALK`, `COMPACT` | 12 139 chars | 8 599 (−29 %) |
| Brain rules for an agent that also gets the four brain skills | rules, then the skills that repeat them | the skills alone carry the detail |

How: `app/harness/tools.cjs` lost the declared-but-never-offered tools (`artifact`, `plugin`, `design`, the `tools:list`
IPC) and its `subagent_spawn` fields point back to `team_start` instead of repeating it; descriptions say what a tool
does once; skills and presets lost what a model does anyway and what another text already says. Rules were not cut:
`test/harness.test.cjs` pins the phrases that matter (see the brain note "Prompt wording pinned by tests").

## What the app does per request and per hour

- **The agent core** (`engine.cjs`, `chat.cjs`, `swarm.cjs`, `vision.cjs`, `catalog.cjs`, `wires.cjs`): the 40 mapped tool
  schemas (28 KB) and the system text are built once per turn, not per model round; one size count per round; the
  wire payload is built without copying the whole history. Mock-provider loop of 100 rounds: 5.15 → 4.23 ms per round
  (−18 %), heap +11.5 → +10.0 MB; a lead with three managers and four workers: heap +7.4 → +4.8 MB (−36 %).
  Caps where memory or disk grew without limit: a report 60 000 chars, files seen per agent 500, chat memory 12
  sessions and 400 000 chars of history, 64 picture queues, and the work folder of the CLIs (`userData/chat`) is swept
  once per process (24 h). A CLI gets a start-up grace (`ZENITH_CLI_START_MS`, 20 s) before the idle watchdog counts.
- **The brain** (`brain.cjs`, `brain-tasks.cjs`, `brain-start.cjs`): a vault is walked and read once per operation
  instead of up to four times per write. 500 notes, cold: `brain.digest()` 9 955 → 498 ms, `tasks.digest()` 14 177 →
  12 ms, `brain.write` with auto links 6 786 → 3 591 ms, `brainStart.ensure()` 1 422 → 4 ms. Nothing is cached across
  calls, so a note written by another program or by the user in Obsidian is seen at once.
- **The tools**: `glob` over 5 500 files 413 → 159 ms (and `.git`, `dist` and `node_modules` are skipped while walking down
  and said so in the result; a `path` inside one still searches it); a `job_output` poll on an 8 MiB shell buffer
  3 800 → 0.3 ms; a cold `page_check` 5 721 → 1 715 ms (the `about:blank` pre-load that stalled in an offscreen window is
  gone) and the hidden browser slots write at most three scratch pages.
- **A server started in the foreground does not hold the agent.** `npm run dev` or `python -m http.server` without
  `background` ran until the shell timeout (two minutes by default) before it became a job. Output that reads like a
  ready server (listening on, ready in, Local: http://…, Serving HTTP on, compiled successfully, a localhost URL), then
  1.5 s of quiet while the process lives on, makes it a job at once: "Ready after 1s and still running"
  (`SERVER_READY` in `shell_tools.rs`). A build that prints and finishes is waited for as before.
  The same for a command that asks a question (stdin stays open for `job_input`): a last line such as `Ok to proceed? (y)`,
  `[y/N]`, `Password:` or `? Project name: ›`, quiet for 2.5 s, returns "Waiting for input (it asks: …)" as a job
  that `job_input` answers, instead of waiting out the timeout.
  Fewer commands ask at all: agent shells run with `npm_config_yes=true`, `GIT_TERMINAL_PROMPT=0`, `PAGER=cat`,
  `GIT_PAGER=cat`, `PIP_NO_INPUT=1`, `DEBIAN_FRONTEND=noninteractive`, `HOMEBREW_NO_AUTO_UPDATE=1` and no npm update
  notice, unless the user's environment sets them (`NON_INTERACTIVE`).
- **Page checks wait for the page, not the clock.** Without `wait_ms`, `page_check` and `page_audit` read a page once it has
  settled instead of after a fixed 1.5 s: no request in flight (CDP Network), no short timer pending (a preload counts
  `setTimeout` up to 2 s, `page-check-preload.cjs`), no finite animation or transition running, fonts and images loaded,
  and the DOM unchanged over two looks 100 ms apart; at least 300 ms, at most the default. A still page 1 600 → 430 ms,
  a page that starts on a 700 ms timer is read after it (~1 000 ms), a 0.8 s fade after it ends. An endless loop of
  timers or animations keeps the old full wait.

## Start

- **Plugins and MCP servers start while the window opens**, not before it. With two MCP servers that never answer the
  old build showed its window after 60.7 s (two 30 s timeouts) and finished loading after 61.1 s; now the window is
  there after 0.2 s and loaded after 1.4 s (`test/startup.test.cjs` checks it). A turn waits for the plugins
  (`plugins.ready()`), the plugin model you chose is kept while the catalog loads, and MCP servers start side by side
  (plugin code still one after another, in the order installed, because the first plugin to claim a tool name keeps it).
- Modules only needed later (plugin runtime, MCP client, design docs, updater) load when first used: main-process heap at
  rest 8.7–10.9 → 6.3 MB.
- **The installed build** is an `app.asar` with one file unpacked (`harness/mcp-bridge.cjs`, run by the CLIs) and the
  English Chromium locale only: 1 009 files / 364.5 MB → 19 files / 316.4 MB, and the time to the first loaded window
  1 817 → 1 384 ms (median of three, −24 %). Proven on a real `electron-builder --win dir` build, not on the source.
  Build only while nobody edits `app/`: a packed file that changes during packing ends up at a wrong offset.

## The windows

- **Main window**: markdown rendering of long answers −33 to −45 % (a `RegExp` built per scanned line is one string test
  now); a finished thought line no longer keeps its ResizeObserver (and its subtree) for the session; the scroll-edge
  veils stopped polling four times a second (they repaint on scroll, size, content or visibility change only); a redraw of
  a streaming answer over 6 ms buys the next frames' skip (38 → 29 full re-renders for a 10 KB answer, −24 %). Rejected
  with a number: `content-visibility` on messages (it collapses the log's scroll height 63 702 → 4 808 px).
- **Brain graph** (500 notes, 1 200 links, medians after warm-up, old file vs new file in one session): a calm frame
  1.7 → 0.6 ms (labels, sizes and fonts are no longer recomputed per node and frame); a note whose text changed but
  whose links did not no longer re-simulates the graph (the graph stays at rest instead of heating to 0.3; one such
  update 4.3 → 2.6 ms, renderer CPU on a burst of edits 31.9 → 7.2 %). The force step uses a Barnes–Hut tree and a
  spatial grid only above 700 nodes: below that the exact pair loop is as fast (a first version used the tree at 500
  nodes and measured twice as slow on a cold 3D tick), so `tick2` 2.5 → 1.9 ms and `tick3` stays 2.6 ms there; the
  heap grows by 1.3 MB for the reused buffers. Quote warmed medians when comparing: a cold first tick is 3 to 4 times
  a warm one in both files.
- **Settings** and the **note window**: duplicate reflows removed (an O(N²) query, a resize observer per frame), the word
  count waits 120 ms after the last key.

## Measuring this again

- Request sizes: a scratch Electron script that calls `harness.defsFor(role, opts)` and takes `JSON.stringify` of
  the `{ name, description, parameters }` list; the prompt constants are `P.<NAME>.length` in `app/harness/prompts.cjs`.
- Start with a hung server: an Electron script with its own `userData` and a `plugins/registry.json` holding two MCP
  records whose command is the electron binary with `ELECTRON_RUN_AS_NODE=1` and `-e setTimeout(()=>{},60000)`; time
  `did-finish-load`, once for the current source and once for an old build.
- A vault: generate 500 notes with 1 200 `[[links]]` in a scratch folder and time `brain.digest()` cold.
- Keep scratch builds and profiles small and delete them when the run ends: the drive filled up once during this work and
  cut two source files to 0 bytes (see the brain note "A full disk truncates files during a parallel edit job").

# Third pass: what the features added after 0.0.23a cost, and what they save

Measured on this machine while they were built.

- **A round of looking calls runs together** (docs/engine.md). In the test (`parity.test.cjs` A) three reads of 120 ms each were done within
  125 ms instead of 360 ms; the gain of a real round is what its slowest call costs against the sum of all of them, so it is largest for page
  fetches and searches. Nothing that writes or waits is overlapped, so there is no new way for two calls to disagree.
- **The listing behind the changes card** (docs/changes.md) is names, sizes and times, no contents. This project (433 files outside `node_modules`,
  `.git` and `dist`) takes 10 to 27 ms; a tree of 25,000 files takes 0.6 to 1.0 s. The first listing runs while the model is still thinking, the one
  that ends a turn is cut off after 3 s, and a folder over 30,000 files is not listed at all. Reading what a file held before a write is only done
  for the first write of a file in a turn.
- **A checkpoint instead of an error or an endless history** (docs/engine.md). A job whose history stays above 416,000 characters after trimming
  is summed up once: one more request, and the next ones carry a few thousand characters instead of hundreds of thousands. Without it the next step
  of a very long job was a provider refusal.
- **The search index of the chats** (`app/history.cjs`): the first search over 150 chats of 10 KB reads them in batches of 12 without blocking the
  app (73 ms), the next costs 15 ms because only a file that changed is read again. Nothing is read until the History panel is searched.
- **What every request carries.** `apply_patch` adds 567 characters (about 140 tokens) to the file tools of every agent, about 2 % of the tool
  schema. The `endpoint` and `headers` of `connect_mcp` are in the lead's request only (about 400 characters more); a server that offers resources
  adds one tool of about 500 characters for that server, others add nothing. The notes of a folder (AGENTS.md) are in a tool result, once per
  agent, not in every request.
- **Hiding keys** scans a message once when it is drawn and a log line once when it is written: 8,000 lines of text with a key at the end take
  under 10 ms.

## Cleanup done in the same pass

Found by scripts (a search for functions copied between modules, one for exports that nothing else uses, one that sizes the tool definitions of each role), then
checked against the whole suite:

- **One way to save data.** Eight modules each wrote `file.tmp` and renamed it, and the notes of the brain, the list of projects and the skills were written in place
  (a crash could cut them). They all go through `app/fsutil.cjs` now (docs/chat-memory.md): crash-safe everywhere, one copy to keep right, and a retry when Windows has the
  target open for a moment.
- **18 identical helpers merged** into `app/textutil.cjs` (`oneLine`, `clock`, `nameOf`, `lower`, `asList`, `slug`, `isDir` were copied between the four brain
  modules, the two plugin modules, `brain.cjs` and `projects.cjs`). Helpers that only look alike (a `cut` that trims and one that does not) were left alone: merging
  those would change what the user reads.
- **33 unused exports removed** from 18 modules (constants and helpers that were only ever used inside their own file); one of them, `expandVars` of the plugin
  format, was put back when the hooks needed it (a survey of what is used goes stale the day a feature uses it). The survey found no function that is
  defined and never called.
- **Tool definitions.** The lead carries 30.4 KB of tool definitions in every request (31.1 KB before), a manager 21.1 KB, a worker 16.4 KB. `news_post`, the
  largest, went from 4.2 to 3.6 KB (its description repeated what its parameters say and what a refused post answers with an example); the rest were already terse. A
  test pins the phrases that agents rely on in these descriptions (`connect_mcp` must still say "command and args" and "outside the workspace is fine").
- **What the new work adds to start-up:** the ten modules added since 0.0.23a load in about 6 ms in total, cold, in one process (the rest of the swarm's dependencies take
  25 to 28 ms); `hooks.cjs` reads the plugin format only when a hook first runs; a tool call with no hooks costs one check of an empty list.
- **The tests no longer fill the disk.** A full `npm test` used to leave over a hundred `zenith-*` folders in the system's temp folder, some of 7 MB (the brain
  tests alone, one per test: 1,500 of them), and a development machine had collected 4,265, 548 MB of them (the removed ones were checked against the test names
  and were all older than half an hour). `test/tmpclean.cjs` (required first by each test) wraps `fs.mkdtempSync` and removes the folders a test made when its process
  ends; the four Electron tests, whose `app.exit()` skips that, call `cleanNow()`, which removes what it can and leaves any file Chromium still holds to a small
  detached process. A full run now leaves none.
- **A test file that was lost twice, and what was found.** `test/plugin-store-formats.test.cjs` twice ended in a full run without a result of its own ("test failed" at file level, nothing else).
  The first loss is still on disk (the run log): the file died **1.6 s in, right after its test "a plugin whose MCP server did not start", before its first git test**; every test of the file before that
  had passed. In some 400 runs since (8 to 24 at a time, the CPU busy, with and without the temp cleanup) it never happened again, so **the cause is not proven**. What was found while looking: the
  MCP client's `killTree` ran `taskkill /pid <pid> /T /F` on a server that had **already ended** (the failing test's server exits on its own), and Windows hands a process id to the next program that
  starts: a stop of an id that has changed hands would stop that program and its children, silently. It fits the picture (a silent death at the next process start), but a test of 320 starts and stops
  did not show an id being reused, so it is a hazard and not a diagnosis. It is closed all the same, in this program as well as in the test (below). Also changed: the file's git repositories are made with
  git that knows nothing of the machine (no system or global configuration, signing, hooks, file-system monitor or background maintenance, no prompt), and the file reports on standard error how its process
  ended (exit code, uncaught exception, SIGTERM, an event loop that emptied with tests pending), so that a third loss comes with its reason.
  **It is not tied to that file.** A later full run lost `test/updater.test.cjs` the same way ("test failed", 0.5 s in; that file starts no program and stops none, and passed 5 of 5 alone and in 8 repeated runs of the whole unit stage
  afterwards), so the cause is something of the machine under the load of a full run, not of the file. Those repeated runs did show two tests that were too tight for a busy machine (the live proxy test waited 8 s for a name that
  does not exist to fail to resolve; it waits 40 s now), which is the kind of thing that makes a run fail with a message.
- **One way to stop a program** (`app/proctree.cjs`). Five modules (`clis`, `engine`, `hooks`, `mcp-client`, `harness/shell-tools`) each had their own copy of "taskkill /T /F, else a signal", and
  four of them also did it to a child that had already ended: its process id may be another program's by then. There is one now: a child with an exit code or a signal recorded is left alone (`alive`), the
  taskkill is handed back so that the shell tool can wait for it, and the delayed hard kill of a job group on other systems checks the same. `test/proctree.test.cjs` plays the other program: it starts one,
  hands the helper an ended child carrying that program's id, and checks that it is still running afterwards.
- **Copies of small helpers merged**, the ones the duplicate scan found: `clip` (engine, view-tools, web-tools had the same one-liner), `squash` (hooks and plugin-claude), `lazy` (the "load it when it is first
  used" wrapper that mcp, plugin-runtime and plugin-store each wrote for crypto and plugin-claude) in `app/textutil.cjs`; and `jsonStore` in `app/fsutil.cjs`: `clis.cjs` and `providers.cjs` had a word for word
  copy of "read a JSON file through a cache keyed by its path and modification time, write it atomically" (now one, with a test; a file that holds a list instead of an object reads as empty).
  In the windows: `app/renderer/dom.js` (`window.ZDOM`: `el`, `svg`, `readJson`, `writeJson`) replaces the copies in `brain.js`, `news.js`, `note-window.js`, `settings.js` and `melt.js`; every page loads it first (all three
  pages were loaded in Electron with the real preload to see that nothing is missing). What is left of the duplicate scan: `shownVersion` and `fileUrl`, one in the program and one in a window (two worlds that share no module),
  and nothing else.
- **What the new tools cost every request.** The lead's and the delegating managers' requests carry the definition of every tool. `subagent_fork` was **1,149 characters** (the seventh largest of the lead's
  41); its description and the repeated schema text are cut to **715**, so the lead's tool definitions are 31,112 characters and a delegating manager's 25,701 (measured with the script that is described
  under "Measuring this again"). The scheduled automations and the new hook events add nothing to a request: they are not tools.