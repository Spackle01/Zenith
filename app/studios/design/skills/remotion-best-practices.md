---
id: remotion-best-practices
title: Remotion Best Practices & Video Workflow
use: Router and end-to-end workflow for building, previewing, and rendering programmatic React videos in Remotion
sources: remotion-dev/skills (v4.0.547); remotion-dev/remotion
---
Use this skill whenever the user asks to create, edit, preview, or render a Remotion video, product launch film, promo reel, explainer, kinetic typography video, or multi-scene motion graphic in Design Studio.

## Preserve User Changes
Users may edit code or timing outside the conversation. Never blindly overwrite manual edits; read the existing files first and preserve intentional changes.

## End-to-End Design Studio Remotion Workflow

1. **Inspect & Check Environment**
   - Call `design_remotion { action: "status" }` to inspect whether a Remotion project already exists in the workspace, list registered `<Composition>` IDs, and verify `node`, `npx`, and `ffmpeg`.
   - Check active `DESIGN.md` tokens (`list` / `design_preview { action: "list" }`) so colors, typography, and motion posture match the brand system.

2. **Scaffold or Reuse Project**
   - If no Remotion project exists, call `design_remotion { action: "init", projectDir: "video", title, aspect, duration, fps }` (or `design_scaffold { template: "remotion", path: "video" }`). This generates a runnable TypeScript Remotion 4 project with `src/tokens.ts` synced to active `DESIGN.md`, `src/Root.tsx`, `src/Composition.tsx`, modular scenes, and `Motion.md`.
   - Install missing Remotion packages with exact version matching via `npx remotion add <pkg>` (e.g. `@remotion/transitions`, `@remotion/media`, `@remotion/paths`, `@remotion/effects`, `@remotion/zod-types`, `zod`).

3. **Author Video-First Compositions (`get_skill { id: "remotion-markup" }`)**
   - **You are designing a video, not a webpage.** Decide the single focal point of each scene and build the frame around it.
   - **Safe Area & Minimum Type Sizes** (for 1080px-wide compositions; scale proportionally with width):
     - Keep key text at least `80px` from left/right edges and `100px` from top/bottom edges.
     - Main headline: `>= 84px`. Important supporting text: `>= 44px`.
     - Zero redundant UI chrome or webpage boilerplate.
   - **Frame-Pure Determinism**: Drive every motion with `useCurrentFrame()`, `useVideoConfig()`, and inline `interpolate()` / `Easing.bezier()` / `Easing.spring()`. NEVER use CSS `transition`, CSS `animation`/`@keyframes`, Tailwind `animate-*`, `Date.now()`, or `Math.random()` (use Remotion's seeded `random("seed")`).
   - **Editable Source Structure**: Keep `id`, `width`, `height`, `fps`, `durationInFrames`, and `defaultProps` inline on `<Composition>` / `<Still>` (no extracted constants or type assertions). Prefer CSS `scale`, `translate`, `rotate` over `transform` strings.

4. **Preview & Visual QA (`get_skill { id: "remotion-workflow-render" }`)**
   - Validate static Remotion rules with `design_remotion { action: "validate", projectDir }` (or `design_validate { path, kind: "remotion" }`).
   - For instant visual inspection without waiting for a full encode, render key frames via `design_remotion { action: "frames", compositionId, frames: [0, 30, 60, 90] }` and inspect them with `view_image`.
   - Launch live interactive preview with `design_remotion { action: "studio", projectDir }` (or build an HTML preview mirror on the Preview Board when rapid browser scrubbing is preferred).

5. **Render Final Deliverable**
   - Only run a full MP4/WebM encode when the user asks to render/export or when delivering a finished video.
   - Call `design_remotion { action: "render", projectDir, compositionId, outPath: "out/video.mp4" }` (props are passed safely via JSON file). Once rendered, open the MP4 directly on the Preview Board with `design_preview { action: "open", path: "out/video.mp4" }`.

## Sub-Skills Router
- **`remotion-markup`**: `interpolate()`, `Easing.bezier`, `Easing.spring`, `perceptual-scale`, `<Composition>`, `<Sequence>`, `<TransitionSeries>`, `<Interactive.*>`, `@remotion/media`, `@remotion/paths`, `@remotion/effects`, Zod schemas.
- **`remotion-workflow-render`**: `design_remotion` CLI actions (`status`, `init`, `compositions`, `studio`, `still`, `frames`, `render`), props JSON, transparent videos, FFmpeg audio/loudness, and visual QA checklist.
- **`motion-pro`**: Instant zero-install HTML Preview Board motion engine (using Remotion-compatible `interpolate`, `spring`, `Easing`, `random` in `window.Motion`).
- **`film-in-code`** & **`motion-sound-sync`**: Multi-scene film direction, storyboarding, beat-locked `timing.json`, and critic QA.
