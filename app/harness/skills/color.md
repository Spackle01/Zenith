---
id: color
title: Colour
use: Build a small palette by role, with checked contrast, that belongs to the subject.
sources: pbakaus/impeccable (Apache-2.0); vercel-labs/web-interface-guidelines; WCAG 2.2
---
- Define roles, not swatches: canvas, surface, text, muted text, line, accent, and only if needed success, warning and danger. Four to six named colours cover a whole piece.
- 60–30–10: one dominant ground, one supporting tone, one accent used sparingly. An accent that appears everywhere is no accent.
- Build in OKLCH (`oklch(L C H)`): steps of lightness at the same hue look even; lower the chroma near white and near black. Give a hex fallback for each.
- Neutrals carry a slight tint of the main hue so that they belong to the piece. Near-black text on an off-white ground reads better than pure #000 on pure #fff.
- Contrast is checked, not guessed: body text 4.5:1 against its background; large text (24 px, or 19 px bold) and interface parts 3:1. Never grey text on a coloured ground; use a darker or lighter shade of that ground.
- Dark themes are designed, not inverted: surfaces get lighter as they come forward, accents less saturated, no pure white text on pure black.
- Meaning never by colour alone: pair it with a label, an icon or a position.
- Gradients only when they depict something (light, depth, water); never as decoration on text or buttons.
- Photographs set the palette: sample the accent from the main picture so that picture and interface belong together.
- All colours live in one place as CSS custom properties (`:root { --canvas: …; --ink: …; --accent: …; }`); every part reads them from there.
