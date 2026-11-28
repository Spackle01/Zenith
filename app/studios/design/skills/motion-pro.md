---
id: motion-pro
title: Pro Animation (Remotion + Deterministic Motion Engine)
use: Author Remotion React videos and seek-deterministic Preview Board HTML animations with spring physics, interpolate(), and storyboarded Motion.md specs
sources: remotion-dev/skills (v4.0.547); nexu-io/openmotion; emilkowalski motion physics
---
Design Studio supports two complementary, 100% frame-deterministic animation workflows:

### Mode A: Remotion React Video Engine (Best for MP4/WebM export, multi-scene films, reels, product launches)
1. Call `get_skill { id: "remotion-best-practices" }` and `get_skill { id: "remotion-markup" }`.
2. Check environment with `design_remotion { action: "status" }`, then scaffold with `design_remotion { action: "init", projectDir: "video", title, aspect, duration, fps }` (auto-synced to active `DESIGN.md` tokens).
3. Author modular scenes using `useCurrentFrame()`, `useVideoConfig()`, inline `interpolate()` with `Easing.bezier` / `Easing.spring` / `perceptual-scale`, `<TransitionSeries>`, and safe-area video typography (`>= 84px` headline at 1080p).
4. Audit via `design_remotion { action: "validate" }`, inspect keyframes via `design_remotion { action: "frames" }` + `view_image`, and export MP4 via `design_remotion { action: "render" }` (opens directly on Preview Board).

### Mode B: Instant Preview Board HTML Motion (Best for zero-install interactive scrubbing & live UI choreography)
1. **Plan with `Motion.md` Storyboard (When multi-scene)**
   - Outline composition aspect (`1920×1080` landscape, `1080×1920` vertical Reels/Shorts, `1080×1080` square), target FPS (`60`), total duration (`s`), and a shot table with exact timecodes (`0.0s–2.2s`), focal subject, kinetic verb, and continuity bridge between cuts.
2. **Scaffold Deterministic Motion Engine (`design_scaffold { template: "animation", path }`)**
   - Root container `#stage` declares `data-composition-id`, `data-width`, `data-height`, `data-duration`, `data-fps`.
   - Scene/layer elements carry `data-start` (seconds) and `data-duration` (seconds).
   - Exposes a **Remotion-compatible** `window.Motion` runtime:
     - `window.Motion = { duration, fps, frame(), time(), playing(), rate(), seek(t), seekFrame(f), play(), pause(), setRate(r), interpolate, spring, Easing, random, math }`
     - `interpolate(frame, inputRange, outputRange, { easing, extrapolateLeft, extrapolateRight, output })` supports multi-keyframe ranges, clamping, and `output: "perceptual-scale"`.
     - `spring({ frame, fps, config: { damping, stiffness, mass } })` solves a real damped harmonic oscillator deterministically per frame.
     - `random(seed)` provides seeded deterministic randomness (never call `Math.random()` or `Date.now()`).
   - Use rich multi-track choreography: clipped kinetic typography (`clip-path: inset(...)` / overflow mask wipes), SVG stroke-drawing (`getTotalLength()` + `strokeDashoffset`), spring follow-through, staggered sibling cards (`3–6` frame offsets), parallax depth grids, and subtle continuous hold micro-motion (nothing freezes dead).
3. **Physics & Compositor Craft**
   - Entrances use fast snap `Easing.bezier(0.16, 1, 0.3, 1)` or critically-damped springs (`damping: 200`), never linear or slow `ease-in`. Exits run ~30% faster via `scale`, `translate`, `rotate`, `clip-path`, and `opacity` only (zero layout thrash, zero CSS `transition` on animated stage elements).
   - Include `@media (prefers-reduced-motion: reduce)` fallbacks and safe-area margins (`80px` X / `100px` Y at 1080p).
4. **Verify**
   - Validate via `design_validate { path, kind: "animation" }` and launch live on Preview Board (`design_preview { action: "open", path }`).
