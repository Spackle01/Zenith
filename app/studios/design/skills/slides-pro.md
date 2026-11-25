---
id: slides-pro
title: Pro Slide Decks (OpenSlide + Frontend-Slides)
use: Craft crisp 1920x1080 presentations with assertion headlines, visual evidence, and zero AI slop
sources: 1weiho/open-slide (MIT); zarazhangrui/frontend-slides (MIT); anthropics/skills pptx
---
Follow this production contract whenever building slides or pitch decks:

1. **Scaffold First (`design_scaffold { template: "slides", path }`)**
   - Always run inside the vertically scrollable **1920×1080** scaled stage runtime (`.deck-scroll` stacking `.slide-slot > .deck-stage > section.slide` frames scaled cleanly via `--deck-scale` so users can scroll smoothly up & down through every slide).
   - Also keep `window.Deck = { count, current, go, next, prev }`, `#n` hash sync, keyboard navigation (`ArrowDown`/`ArrowUp`/`ArrowRight`/`ArrowLeft`/`Space`/`N`/`F`), progress bar, and `@page { size: 1920px 1080px; margin: 0; }` PDF export rules (which can be exported directly to binary `.pdf` via `design_export_pdf`).
2. **Assertion-Evidence Structure (No Bullet Soup)**
   - **Title = one crisp claim** (`<= 12 words`, display `72–112px`), not a vague topic header like "Architecture".
   - **Visual evidence first**: pair the claim with an inline custom SVG diagram, data chart (`tabular-nums`), comparative table, big single metric (`120–160px`), or crisp split mockup—at most ~35 words of body prose or 3 terse points.
   - Annotate intentional layout notes using `<!-- @slide-comment ... -->` (OpenSlide convention) cleanly in HTML.
3. **Layout Cadence Diversity**
   - Never repeat the same layout twice in a row. Alternate deliberately across:
     - Full-bleed Opening Thesis
     - 55/45 Editorial Split + Custom SVG Diagram
     - Hero Metric Anchor + Contextual Proof
     - Side-by-side Before / After Matrix
     - Hanging Quote / Conviction Slide
     - Crisp Closing CTA / Takeaways
4. **Anti-AI-Slop Presets & Typography**
   - Ban unstyled `Inter` / `Arial` / `Roboto` defaults, purple-to-cyan gradients, decorative accent lines under every title, and placeholder stats (`99.9% uptime`, `Acme Corp`).
   - Pick an intentional direction: **Bold Signal** (deep obsidian `#0b0c0f` + vermilion orange `#ff5722`, `Archivo Black` + `Space Grotesk`), **Editorial Ink** (warm cream `#faf8f4` + deep charcoal, `Newsreader` + `Space Grotesk`), **Creative Voltage** (cobalt + neon citron `#d4ff00`, `Syne` + `IBM Plex Mono`), or active `DESIGN.md` tokens.
5. **Verify**
   - Run `design_validate { path, kind: "slides" }` and open live on the Preview Board with `design_preview { action: "open", path }`.
