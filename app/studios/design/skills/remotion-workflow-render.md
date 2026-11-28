---
id: remotion-workflow-render
title: Remotion Studio, Rendering & Frame QA Workflow
use: Run Remotion Studio, extract QA frames/stills, and render production MP4/WebM/ProRes videos with design_remotion
sources: remotion-dev/skills (remotion-studio, remotion-render, remotion-create v4.0.547)
---
Use `design_remotion` to drive the entire Remotion lifecycle cleanly from Design Studio without fragile shell quoting.

## 1. Tool Actions (`design_remotion`)
- `design_remotion { action: "status", projectDir }`
  - Checks `node`, `npx`, `ffmpeg`, `package.json`, `src/Root.tsx`, and lists all statically registered `<Composition>` / `<Still>` IDs with their dimensions, FPS, and duration.
- `design_remotion { action: "init", projectDir: "video", title, aspect: "16:9" | "9:16" | "1:1", duration: 8, fps: 60, install: false }`
  - Scaffolds a clean Remotion 4 TypeScript project wired to active workspace `DESIGN.md` tokens (`src/tokens.ts`, `src/Root.tsx`, `src/Composition.tsx`, `src/scenes/*`, `Motion.md`). Set `install: true` to run `npm install` immediately.
- `design_remotion { action: "validate", projectDir }`
  - Runs static Remotion lint checks: inline `<Composition>` metadata, no CSS `transition`/`animation`/`@keyframes`, no Tailwind `animate-*`, no `Math.random()`/`Date.now()`, `interpolate()` clamping, and `<TransitionSeries>` structure.
- `design_remotion { action: "compositions", projectDir }`
  - Lists composition IDs (fast static parse + optional `live: true` via `npx remotion compositions`).
- `design_remotion { action: "still", projectDir, compositionId, frame: 30, outPath: "out/frame-30.png", props }`
  - Renders a single frame PNG/JPEG via `npx remotion still`. Always pass an explicit `compositionId`.
- `design_remotion { action: "frames", projectDir, compositionId, frames: [0, 30, 60, 120], outPath: "out/qa-frames", props }`
  - Renders multiple keyframes in one pass (`npx remotion render --frames=... --image-format=png`) and returns the exact written image paths for immediate `view_image` visual QA.
- `design_remotion { action: "render", projectDir, compositionId, outPath: "out/video.mp4", codec: "h264", crf: 18, scale: 1, concurrency, props }`
  - Renders the final video using a temporary `--props=<file.json>` (safe on Windows & macOS) and `--is-production=false` for local test renders. Automatically opens rendered `.mp4`/`.webm` files on the Preview Board.
- `design_remotion { action: "studio", projectDir, port: 3000 }`
  - Starts `npx remotion studio --no-open` in the background and returns the local preview URL (`http://localhost:<port>`).

## 2. Rendering Best Practices
- **Always pass `compositionId`**: Omitting it triggers an interactive CLI prompt that hangs non-interactive terminals.
- **Use `--props` JSON file**: `design_remotion` writes `props` to a temp JSON file automatically so Windows shell quoting never corrupts JSON.
- **Bundled Browser**: Let Remotion use its bundled headless Chromium; do NOT override `--browser-executable` unless explicitly asked.
- **Smoke-Test First**: For long or complex films, render a fast half-scale preview (`scale: 0.5`) or a 4-frame QA strip (`action: "frames"`) before running a full 1080p60 encode.
- **Transparent Videos**: Use `codec: "vp8"` or `"vp9"` with `.webm` output, or `codec: "prores"` + `proresProfile: "4444"` with `.mov` output (and `pixelFormat: "yuva420p"` / `"yuva444p10le"`).

## 3. Visual QA Loop Before Shipping
1. Run `design_remotion { action: "validate", projectDir }` and fix all errors/warnings.
2. Render 4–6 strategic frames (frame `0`, entrance settle, mid-transition, peak reveal, final hold) with `design_remotion { action: "frames", ... }`.
3. Inspect the rendered PNGs with `view_image`:
   - Frame 0 is already a composed, legible poster (never blank black).
   - Headlines & key copy sit inside safe margins (`80px` X / `100px` Y at 1080p) with contrast `>= 4.5:1`.
   - Zero overlapping text, clipped boxes, or raw unstyled fallback fonts.
4. Once frames pass QA, run `design_remotion { action: "render", ... }` and call `design_preview { action: "open", path }` + `present`.
