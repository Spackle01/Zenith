---
id: layout-spacing
title: Layout and spacing
use: Clear hierarchy, grouping and alignment on one spacing scale
sources: pbakaus/impeccable (Apache-2.0); vercel-labs/web-interface-guidelines
---
- One spacing scale from a 4 px base: 4, 8, 12, 16, 24, 32, 48, 64, 96, 128. No other values.
- Proximity groups: tight inside a group, at least double between groups.
- Everything aligns to a grid column, a shared edge or a baseline; one odd offset reads as an error. Adjust by a pixel where the eye disagrees (icons next to text, round shapes).
- One dominant element per view, a clear second level, the rest quiet. If everything is emphasised, nothing is.
- 12 columns for pages; a slide gets a margin of 6–8% of the width and two or three columns. Uneven splits (5/7, 4/8) are livelier than 6/6.
- White space is material: generous margins, not decoration.
- Containers only where they group or separate: no card around a single thing, no cards inside cards. Radii from one small scale (4 / 8 / 16); an inner radius equals the outer radius minus the padding.
- Shadows in two layers (tight dark, wide soft), tinted with the background hue; or none.
- Responsive from the narrow layout up, columns added where the content asks (about 640 / 768 / 1024 px); `clamp()` for fluid type and space; click targets at least 24 px, touch targets 44 px.
- Nothing overflows or overlaps by accident: room to grow, `overflow-wrap: anywhere` for long words, set dimensions on pictures.
