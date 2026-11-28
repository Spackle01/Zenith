---
id: website-pro
title: Pro Websites (Bespoke Art Direction + Hallmark Anti-Slop)
use: Architect distinctive editorial websites avoiding template fingerprints, recycled gimmicks, equal grids, and AI slop
sources: anthropics/skills frontend-design; Nutlope/hallmark anti-ai-slop rules; OpenDesign
---
Follow these quality gates before and during every website or web app build:

1. **Ban Both Generic SaaS Templates AND Recycled House Clichés**
   - **FORBIDDEN**: Safe narrow `max-width: 1040px` wrapper -> muted centered subtitle -> 3 identical SaaS cards with floating emoji badges -> generic pricing grid.
   - **ALSO FORBIDDEN**: Repeating the same decorative trick across projects (no default moving multi-strand SVG sine waves, no unrequested corner viewfinder brackets, no default blueprint grids).
   - Commit to ONE bespoke visual posture derived from the user's domain and state it in 1 line before coding.
2. **Domain-Authentic Interactivity & Structural Tension**
   - Include interactive mechanics that genuinely serve the subject (live filters, real calculators/configurators, interactive previews, state switchers, or tactile controls) — never meaningless filler animations.
   - Vary section rhythm, scale contrast, and layout density across bands rather than repeating identical `p-6` boxes.
3. **Typography & Atmospheric Depth**
   - Pair an expressive display font (or a bespoke font forged with `design_font`) with a crisp readable body font and `tabular-nums` mono metadata. Never fall back lazily to plain `Inter` / `Arial`.
   - Give surfaces intentional contrast (`>= 4.5:1`), real domain copy & data, and purposeful visual assets.
4. **OpenDesign Instrumentation**
   - Use semantic `data-od-id` targets on headings, navs, buttons, forms, and distinct sections; expose primary tokens via `/*EDITMODE-BEGIN*/{...}/*EDITMODE-END*/`.
   - Run `design_validate { path, kind: "html" }` and open via `design_preview { action: "open", path }`.
