---
id: color
title: Colour
use: A small role-based palette with checked contrast that belongs to the subject
sources: pbakaus/impeccable (Apache-2.0); vercel-labs/web-interface-guidelines; WCAG 2.2
---
- Use 4–6 named colours by role: canvas, surface, text, muted text, line, accent; success, warning and danger only as needed.
- 60–30–10: dominant ground, supporting tone, sparing accent.
- Use `oklch(L C H)`: step lightness at one hue; lower chroma near white and black. Give each a hex fallback.
- Tint neutrals with the main hue. Prefer near-black on off-white to pure #000 on #fff.
- Check contrast: body text against its background 4.5:1; large text (24 px, or 18.7 px bold) and interface parts 3:1. On coloured grounds use a darker or lighter shade of that hue, never grey.
- Design dark themes separately: lighter foreground surfaces, muted accents, no pure white on pure black.
- Pair colour-based meaning with a label, icon or position.
- Use gradients only to depict light, depth, water or similar; never to decorate text or buttons.
- Sample the accent from the main photo.
- Every part uses shared CSS custom properties (`:root { --canvas: …; --ink: …; --accent: …; }`).
