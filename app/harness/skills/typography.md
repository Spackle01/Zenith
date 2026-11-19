---
id: typography
title: Typography
use: Typefaces, sizes, line lengths and details that make text look set, not typed
sources: pbakaus/impeccable (Apache-2.0); vercel-labs/web-interface-guidelines; anthropics/skills frontend-design (Apache-2.0)
---
- 1–2 families, 1 per role (serif display, sans text). Serif: Fraunces, Newsreader, Instrument Serif, Playfair Display, Cormorant. Sans: Manrope, Outfit, Sora, Plus Jakarta Sans, Work Sans, DM Sans, Archivo, Syne. Code/data only: JetBrains Mono, IBM Plex Mono.
- Few sizes, 1 ratio (1.25 or 1.333: 16/20/25/31/39/49/61). Web body ≥16 px; 1920×1080 slides: text 28–40 px, headlines 72–120 px.
- Body: 45–75 chars/line, line-height ~1.5 (more for wide lines); display 1.05–1.2, tracking −0.01 to −0.03em (never < −0.04em); don't track lowercase.
- 2–3 weights (regular, medium/semibold, heavy display); contrast via size/weight, not colour. Headings: `text-wrap: balance` + extra space above; body: `text-wrap: pretty`.
- Curly quotes (“ ”), …, en-dash ranges (3–5), NBSP between numbers and units, `font-variant-numeric: tabular-nums` in columns.
- Offline fallbacks (e.g. `"Fraunces", "Iowan Old Style", Georgia, serif`; `"Manrope", "Segoe UI", system-ui, sans-serif`). Link Google Fonts or use `assets/fonts` (open-design-resources).
