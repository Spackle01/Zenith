---
id: typography
title: Typography
use: Typefaces, sizes, line lengths and the small typographic details that make text look set, not typed.
sources: pbakaus/impeccable (Apache-2.0); vercel-labs/web-interface-guidelines; anthropics/skills frontend-design (Apache-2.0)
---
- Families: one or two. A second family only for a role the first cannot fill (a serif for display, a sans for text). Open families with character: Fraunces, Newsreader, Instrument Serif, Playfair Display, Cormorant (serif); Manrope, Outfit, Sora, Plus Jakarta Sans, Work Sans, DM Sans, Archivo, Syne (sans); JetBrains Mono, IBM Plex Mono (only for real code or data).
- Scale: take sizes from one ratio and use few of them (1.25 or 1.333: 16 / 20 / 25 / 31 / 39 / 49 / 61). Body text at least 16 px on the web. On a slide stage of 1920×1080: text 28–40 px, headlines 72–120 px.
- Measure: 45–75 characters per line for running text. Line height about 1.5 for text and 1.05–1.2 for large display type; wider lines need more leading.
- Tracking: tighten large display type slightly (−0.01 to −0.03em), never tighter than −0.04em; do not letter-space lowercase text.
- Weights: two or three (regular, medium or semibold, one heavy for display). Contrast comes from size and weight, not from colour.
- Headings `text-wrap: balance`, body `text-wrap: pretty`. More space above a heading than below it.
- Details: curly quotes (“ ”), the … character, an en dash for ranges (3–5), a non-breaking space between a number and its unit, `font-variant-numeric: tabular-nums` where numbers line up.
- Loading: a page opened from disk may have no network. Give every family a fallback stack of similar proportions, for example `"Fraunces", "Iowan Old Style", Georgia, serif` and `"Manrope", "Segoe UI", system-ui, sans-serif`. Fonts can be linked from Google Fonts or stored in `assets/fonts` (see open-design-resources).
