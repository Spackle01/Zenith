---
id: remotion-engineering
title: Deterministic motion engineering
use: Engineer frame-accurate code videos (HTML/Canvas or Remotion) with deterministic timing, preloaded assets, and clean renders
sources: remotion-dev/skills patterns; anthropics/skills algorithmic-art (Apache-2.0)
---
Ensure every rendered frame is reproducible, synchronized, and identical regardless of render concurrency or CPU speed.

- **Pure function of `frame` and `fps`:** Compute every position, opacity, camera offset, and procedural curve strictly from frame number (`t = frame / fps`). Never use CSS transitions/animations, `requestAnimationFrame` drift, `Date.now()`, or unseeded `Math.random()`.
- **Deterministic randomness:** Use a seeded PRNG (Mulberry32 / splitmix32 keyed per element ID) for particles, grain, and variation so multi-worker chunk renders join seamlessly.
- **Isolated scene timelines:** Scope each scene into its own zero-indexed component or timeline slice (`localFrame = globalFrame - startFrame`, clamped `0..durationFrames`) with shared enter/exit overlap tokens.
- **Explicit easing and spring settling:** Replace linear interpolation with calibrated cubic-bezier or critically-damped spring math; compute settle duration upfront so labels finish entering before dialogue or hold beats end.
- **Self-contained offline assets:** Bundle local `.woff2` fonts via `@font-face` (`document.fonts.ready` awaited before capture) and local SVG/raster textures; never fetch remote CDN fonts during render.
- **Smoke-test the full pipeline first:** Render a 3–5 s low-res clip (`libx264`, `-pix_fmt yuv420p`) and verify frame count, color accuracy, and encode speed before parallelizing scenes.
