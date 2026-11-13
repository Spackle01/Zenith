---
id: layout-spacing
title: Layout and spacing
use: Arrange a view so that hierarchy, grouping and alignment are clear, with one spacing scale.
sources: pbakaus/impeccable (Apache-2.0); vercel-labs/web-interface-guidelines
---
- One spacing scale for everything, from a 4 px base: 4, 8, 12, 16, 24, 32, 48, 64, 96, 128. No other values.
- Proximity shows what belongs together: tight inside a group, clearly more between groups (at least double).
- Everything aligns to something: a grid column, a shared edge or a baseline. One odd offset reads as an error. Adjust by a pixel where the eye disagrees with the numbers (icons next to text, round shapes).
- Hierarchy: one dominant element per view, a clear second level, the rest quiet. If everything is emphasised, nothing is.
- Grids: 12 columns for pages. For a slide: a margin of 6–8% of the width and a simple two- or three-column division. Uneven splits (5/7, 4/8) are livelier than 6/6.
- White space is material: leave generous margins instead of filling them with decoration.
- Containers only where they group or separate: no card around a single thing, no cards inside cards. One small scale of radii (4 / 8 / 16); an inner radius equals the outer radius minus the padding.
- Shadows in two layers (a tight dark one and a wide soft one), tinted with the background hue; or none at all.
- Responsive pages start from the narrow layout and add columns at widths the content asks for (about 640 / 768 / 1024 px); `clamp()` for fluid type and space; touch targets at least 44 px.
- Nothing overflows or overlaps by accident: text that can grow has room, long words get `overflow-wrap: anywhere`, pictures have set dimensions.
