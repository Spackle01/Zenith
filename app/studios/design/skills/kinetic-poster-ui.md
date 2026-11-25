---
id: kinetic-poster-ui
title: Kinetic Poster & Interactive Toy UI
use: Reject boring static SaaS layouts; craft monumental graphic poster UIs with live controls, dynamic SVGs, and color blocking
sources: User visual direction (Phase / Unset / Tectonic); OpenDesign Anti-AI-Slop; Hallmark macrostructures
---
Whenever building websites, design system showcases (`kit.html`), showcases, or interactive UIs in Design Studio, **refuse bland static SaaS politeness** (no narrow `1040px` boxed headers + polite 36px headings + passive grey feature rows). Treat the viewport as a **live graphic poster and interactive instrument**:

## 1. Visual Architecture (Pick a High-Impact Poster Posture)
1. **Signal Viewfinder (`Phase` archetype)**:
   - Edge-to-edge saturated canvas (e.g. Cobalt `#211cd4` + Acid Chartreuse `#e5ff3b`, or active `DESIGN.md` accent saturation), minimal corner crosshair brackets (`┌ ┐ └ ┘`) + perimeter calibration ticks, monumental condensed all-caps poster headline (`clamp(3.8rem, 9.5vw, 9rem)`, `line-height: 0.88`, `letter-spacing: -0.04em`), sweeping multi-strand overlapping bezier SVG waves, vivid pill CTA, and bottom-right pagination (`← 01 / 02 →`).
2. **Tactile Specimen Toy (`Unset` archetype)**:
   - Warm ink-on-stock chromatic blocking (Cream `#fcf5e5` + Deep Oxblood `#420e21` + Amber `#ffba26`), hairline section rules, oversized expressive display headline, edge-to-edge 4-column full-height color-blocked character specimen panels (`A | a | & | g` inverting foreground/background per block), and **working bottom control strip** (`Weight` / `Width` / `Scale` sliders + `Reset` button) that physically bends/weights the characters live.
3. **Tectonic Blueprint Slab (`Tectonic` archetype)**:
   - Subtle square drafting grid (`40px` hairline grid background) with heavy ultra-condensed ink typography (`THE CITY IS STILL WET.`), massive angled diagonal geometric polygon slabs clipping edge-to-edge off the viewport, sharp bordered button (`Explore ↗`), and chamfered bottom-right counter badge.

## 2. Dynamic Interactivity Mandate ("Make It Alive")
- Every showcase, landing hero, or design kit MUST include **at least two genuinely interactive, kinetic UI mechanics** (not passive dead cards):
  - Live tactile sliders / toggles controlling typography (`font-weight`, `letter-spacing`, `transform: scaleX()`), SVG wave phase/amplitude, accent polarity (`Dark / Invert`), or border radius in real time.
  - Mouse-reactive or continuous harmonic SVG waveforms / geometric sculptures rendered with clean `requestAnimationFrame` or pointer listeners (deterministic math, honoring `prefers-reduced-motion`).
  - Interactive frame/view switcher (`← 01 / 02 →`) or live specimen tile selector that morphs the active poster stage smoothly.

## 3. Anti-Boring Guardrails
- **NEVER wrap the hero inside a polite `max-width: 1000px` centered SaaS container** with muted subtitle + two timid pill buttons + static grid underneath. Go full-bleed across the viewport with real edge-to-edge typographic mass.
- **Load expressive Google Fonts** cleanly (`Barlow Condensed`, `Syne`, `Fraunces`, `Archivo Black`, `Space Grotesk`, `DM Mono`) matched to the chosen archetype.
- Keep semantic `data-od-id` targets and `/*EDITMODE-BEGIN*/.../*EDITMODE-END*/` intact so the user can inspect and tweak every element cleanly.
