---
id: ui-craft
title: Interface craft
use: Tactile states, optical geometry, surface elevation and micro-details that feel finished
sources: vercel-labs/web-interface-guidelines; pbakaus/impeccable (Apache-2.0); emilkowalski/skills; jakubkrehel/make-interfaces-feel-better
---
- Keyboard for all actions + crisp `:focus-visible` ring; nothing critical hover-only; native `<button>`, `<a>`, `<label>`, `<input>`, `<dialog>` first.
- Touch/click targets ≥24 px (≥44 px on mobile) even around compact icons; matching stroke weights across sibling SVG icons.
- Optical alignment: nudge play triangles, icon+text badges, and asymmetrically weighted glyphs by 1–2 px where geometric centering looks off.
- Concentric corners: enforce `innerRadius = outerRadius - padding` strictly across nested pills, thumbnails, and cards (never mix competing radii).
- Elevation & surfaces: separate layers with tonal stepping or crisp dual-layer shadows (`tight contact shadow + wide ambient`), plus a `1px` specular top rim highlight (`inset 0 1px 0 rgba(255,255,255,0.08)`) on dark surfaces; avoid heavy muddy outlines.
- Interactive states: distinct rest, hover, active (`transform: scale(0.97)` on tactile presses), focus, loading (keep button label + spinner), empty, and error states (state what failed + next step, no apologies or `!`).
- Type hygiene: `text-wrap: balance` on display headings, `text-wrap: pretty` on prose, `font-variant-numeric: tabular-nums` on numbers/timers/tables, `-webkit-font-smoothing: antialiased` on dark grounds.
- Responsive & media: explicit width/height + `alt` on images, real `object-fit: cover` crops, check 390, 768, 1280, 1440 px viewports cleanly.
