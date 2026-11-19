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
