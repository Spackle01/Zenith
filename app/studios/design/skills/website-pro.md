---
id: website-pro
title: Pro Websites (Frontend-Design + Hallmark Anti-Slop)
use: Architect distinctive editorial websites avoiding template fingerprints, equal grids, and AI slop
sources: anthropics/skills frontend-design; Nutlope/hallmark anti-ai-slop rules; OpenDesign
---
Follow these quality gates before and during every website or web app build:

1. **Ban Boring SaaS & AI Template Fingerprints (`kinetic-poster-ui` + `Hallmark`)**
   - **FORBIDDEN PATTERN**: Safe narrow `max-width: 1040px` wrapper -> muted centered subtitle -> 3 identical SaaS cards with floating emoji badges -> generic pricing grid -> bloated footer.
   - Commit to ONE bold poster & graphic posture upfront and state it in 1 line before coding:
     *Signal Viewfinder + Kinetic Wave*, *Color-Blocked Specimen Playground*, *Tectonic Blueprint Diagonal Slab*, *Brutalist Swiss Poster*, or active `DESIGN.md` tokens pushed to full-bleed dramatic contrast.
2. **Dynamic Interactivity & Structural Tension**
   - **Make the page alive**: include at least two interactive mechanics (live Weight/Bend/Tempo sliders, reactive `requestAnimationFrame` SVG curves, toggleable specimen panels, or `← 01 / 0N →` state switchers) — never dead static marketing prose.
   - **Heading Scale & Placement**: Poster-sized display heads (`clamp(3.6rem, 9.5vw, 9rem)`), corner viewfinder brackets or drafting coordinate grids, edge-to-edge diagonal or block dividers rather than uniform `p-6` rounded boxes.
3. **Typography & Atmospheric Depth**
   - Pair an expressive display font (`Space Grotesk`, `Instrument Serif`, `Syne`, `Newsreader`, `Fraunces`) with a crisp readable body font and `tabular-nums` mono metadata. Never fall back lazily to plain `Inter` / `Arial`.
   - Give surfaces subtle depth (radial ambient falloff, fine noise texture, crisp contrast `>= 4.5:1`), real domain metrics & copy, and bespoke inline SVG artwork/charts instead of empty gray boxes.
4. **OpenDesign Instrumentation**
   - Use semantic `data-od-id` targets on headings, navs, buttons, forms, and distinct sections; expose primary tokens via `/*EDITMODE-BEGIN*/{...}/*EDITMODE-END*/`.
   - Run `design_validate { path, kind: "html" }` and open via `design_preview { action: "open", path }`.
