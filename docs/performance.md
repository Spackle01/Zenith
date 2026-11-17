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

Things that spoil a measurement:

- **A covered window draws nothing.** Windows marks a window that another window covers as occluded and Chromium stops
  producing frames for it, so a test window with the same size and place as a running Zenith shows no animation at
  all. Start test instances with `--disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows`.
- A fresh profile has no shader cache; the user's real profile does (`GrShaderCache`, `GPUCache`), so a one-time
  compile stall seen in a fresh profile is smaller in real use. Compare like with like.
- The numbers move by a quarter from run to run on a busy machine; trust a difference only when it repeats.
- Creating a project through `window.zenith.projects.create` makes its folder under the user's Documents, not in the
  test profile: remove such a test project afterwards.
