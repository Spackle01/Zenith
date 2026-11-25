---
id: svg-and-charts
title: SVG and charts
use: Craft crisp vector graphics, diagrams, and data charts with clean axes, direct labels, CVD-safe palettes, and ARIA markup
sources: Community-Access/accessibility-agents data-visualization-accessibility (MIT); anthropics/skills canvas-design (Apache-2.0)
---
Treat diagrams and data charts as edited typography and spatial geometry, never dense unlabelled ink.

- **Crisp vector coordinates:** Set explicit `viewBox` dimensions matching intended aspect ratio (`preserveAspectRatio="xMidYMid meet"`), align hairline strokes on integer/half-pixel steps, and keep inline SVG symbols clean (`width`/`height` + shared palette CSS vars).
- **Direct labeling over hunting:** For <= 4 series, place clear category and value labels directly on lines/bars/slices instead of forcing eyes back and forth to a detached corner legend.
- **Honest readable scales:** Start bar/column quantitative axes at zero unless explicitly comparing narrow deltas (labeled clearly); use round tick intervals (3–6 ticks max) with explicit units in title/subtitle, never crammed angled labels.
- **Color-vision-safe series:** Limit discrete chart hues to <= 5 high-contrast colors distinguishable in grayscale/deuteranopia; pair lines with marker shapes or dash styles when adjacent.
- **No overlapping text:** Reserve safe margins (`padding` inside `viewBox`) around peak labels, tooltips, and callouts so numbers never collide with strokes or edges at desktop or mobile widths.
- **Chart accessibility:** Add `<title>` and `<desc>` inside standalone SVGs (or `role="img"` + `aria-label` on canvas charts), and offer a toggleable or companion structured table for dense datasets.
