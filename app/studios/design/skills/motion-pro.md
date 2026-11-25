---
id: motion-pro
title: Pro Animation (OpenMotion + Hyperframes + Physics)
use: Author storyboarded Motion.md specs and seek-deterministic HTML/CSS/SVG animations
sources: nexu-io/openmotion; Hyperframes HTML standard; emilkowalski motion physics
---
Follow OpenMotion + Hyperframes standards for every motion sequence, kinetic typography piece, promo reel, or UI choreography artifact:

1. **Plan with `Motion.md` Storyboard (When multi-scene)**
   - Outline composition aspect (`1920×1080` landscape, `1080×1920` vertical Reels/Shorts, `1080×1080` square), target FPS (`60`), total duration (`s`), and a shot table with exact timecodes (`0.0s–2.2s`), focal subject, kinetic verb, and continuity bridge between cuts.
2. **Scaffold Deterministic Motion Engine (`design_scaffold { template: "animation", path }`)**
   - Root container `#stage` must declare `data-composition-id`, `data-width`, `data-height`, `data-duration`, `data-fps`.
   - Scene/layer elements carry `data-start` (seconds) and `data-duration` (seconds).
   - Expose `window.Motion = { duration, fps, time, playing, rate, seek(t), play(), pause(), setRate(r), math: { clamp01, easeOutExpo, easeInOutQuart, springOut, stagger } }`.
   - Use rich multi-track motion design choreography: clipped kinetic typography (`clip-path: inset(...)` / overflow mask wipes), SVG stroke-drawing (`getTotalLength()` + `strokeDashoffset`), spring follow-through (`springOut`), staggered sibling cards (`40–70ms` offsets), parallax depth grids, and subtle continuous hold micro-motion (nothing freezes dead between beats).
   - Every visual change reads purely from deterministic elapsed/normalized time (`--scene-t`, `curTime`)—NEVER call `Math.random()` or wall-clock `Date.now()` inside frame updates. For complex audio-synced films or Remotion pipelines, also consult `skill_get { id: "film-in-code" }` and `skill_get { id: "motion-sound-sync" }`.
3. **Physics & Compositor Craft**
   - Entrances ALWAYS use fast snap `ease-out` (`cubic-bezier(0.16, 1, 0.3, 1)`), never `ease-in`. Exits run ~30% faster cleanly via `clip-path`, `transform`, and `opacity` only (zero `width`/`height`/`top`/`left` layout thrash).
   - Anchor typography reveals with staggered delays (`40–70ms`), masked line wipes (`clip-path: inset(...)`), SVG stroke `stroke-dashoffset` draws, and camera depth parallax.
   - Include `@media (prefers-reduced-motion: reduce)` fallbacks.
4. **Verify**
   - Validate via `design_validate { path, kind: "animation" }` and launch live on Preview Board (`design_preview { action: "open", path }`).
