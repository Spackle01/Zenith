---
id: web-motion-engines
name: web-motion-engines
title: Web Motion, Timeline, Tween & Lottie Animation Engines
use: Use when building animations with Motion, Anime.js v4, Ola, Shifty, TweenJS, Lottie-Web, or Remotion timelines. Do not use for static CSS styling or 3D WebGL shaders.
license: MIT
tags:
  - animation
  - motion
  - animejs
  - lottie
  - tween
  - remotion
triggers:
  - anime.js animation
  - motion scroll inView
  - lottie-web player
  - spring animation timeline
  - tweenjs shifty ola
  - remotion video composition
rules:
  - Animate compositor-only properties (transform, opacity, clip-path); NEVER animate layout properties (top/left/width/height) in 60fps loops.
  - Always clean up animation loops, IntersectionObservers, and Lottie instances (.destroy() / .stop()) on unmount.
  - Respect prefers-reduced-motion for non-essential motion.
---

# Web Motion & Timeline Engines Router

Distills API contracts, version traps, and lifecycle invariants from `motiondivision/motion`, `juliangarnier/anime`, `franciscop/ola`, `jeremyckahn/shifty`, `CreateJS/TweenJS`, `airbnb/lottie-web`, and `remotion-dev/skills`.

## Engine Selection Matrix

| Use Case | Best Engine | Why | Load Reference |
|---|---|---|---|
| UI micro-interactions, scroll-linked progress, viewport triggers | `motion` (`motiondivision/motion`) | Off-main-thread WAAPI + native `ScrollTimeline` / `IntersectionObserver` | `references/motion-and-anime.md` |
| Complex multi-target choreography, SVG morphing, staggered timelines | `animejs` v4 (`juliangarnier/anime`) | Modular `animate()`, `createTimeline()`, `stagger()` | `references/motion-and-anime.md` |
| Deterministic programmatic video (MP4/WebM) | `remotion` (`remotion-dev/skills`) | Pure frame-indexed `useCurrentFrame()`, `interpolate()`, `spring()` | `references/motion-and-anime.md` |
| Smooth continuous target-tracking (mouse/pointer/drag inertia) | `ola` (`franciscop/ola`) | Zero-allocation spring/damped interpolation without keyframes | `references/tween-and-lottie.md` |
| Headless JS numeric/color tweening (Canvas/WebGL/Node) | `shifty` or `TweenJS` | Framework-agnostic value tweens with custom render loops | `references/tween-and-lottie.md` |
| Designer-authored After Effects vector animations | `lottie-web` (`airbnb/lottie-web`) | Native Bodymovin JSON playback (SVG or Canvas renderer) | `references/tween-and-lottie.md` |

## Deterministic Helper Script

- Run `node scripts/spring-lut.mjs --stiffness 260 --damping 24 --mass 1` (via `get_skill { id: "web-motion-engines", file: "scripts/spring-lut.mjs" }`) to compute exact spring settling duration and CSS `linear(...)` / WAAPI keyframe LUTs.

## Hard Rules

- **NEVER** mix Anime.js v3 syntax (`anime({ targets })`, `anime.timeline()`, `'easeOutQuad'`) into v4 (`animate(target, opts)`, `createTimeline({ defaults })`, `'outQuad'`).
- **NEVER** use `setInterval`/`requestAnimationFrame` or CSS transitions inside Remotion compositions — drive 100% of motion from `useCurrentFrame()`.
- **ALWAYS** call `anim.destroy()` on `lottie-web` instances and return cleanup callbacks from `motion`'s `inView()`.
- **AVOID** `lottie-web` SVG renderer for >500-path scenes or mobile heavy loops; switch to `renderer: 'canvas'`.
