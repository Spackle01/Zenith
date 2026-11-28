---
name: custom-font-foundry
description: Create fully custom TrueType (.ttf) fonts from scratch in Design Studio using SVG paths, parametric styles, and extreme/absurd mutations (spikes, drip, glitch, alien, pixel, wireframe) with automatic @font-face CSS and live specimen preview.
---
# Custom Font Foundry

When creating a bespoke, experimental, absurd, or extreme typeface in Design Studio, use the native `design_font` tool to compile a real TrueType (`.ttf`) binary, `@font-face` CSS, and live `specimen.html`.

## Workflow
1. **Choose strategy**:
   - **Full custom alphabet**: Author SVG `d` paths (`M/L/H/V/Q/T/C/S/A/Z`) in `glyphs` (or write a workspace JSON `specFile` in chunks for 26+ glyphs).
   - **Extreme/absurd procedural font**: Set `fillAscii: true`, choose a base `style` (`geometric`, `brutalist`, `modular`, `pixel`, `stencil`, `calligraphic`, `grotesk`, `blackletter`, `alien`, `liquid`, `wireframe`), and push knobs (`weight`, `width`, `slant`, `contrast`, `roundness`, `spikes`, `drip`, `jitter`, `glitch`, `pixelate`, `outline`, `seed`).
   - **Hybrid brand display font**: Combine `fillAscii: true` + `glyphs: { ... }` to override hero letters with bespoke vector geometry while keeping full A–Z/0–9 typing coverage.
2. **Compile**: Call `design_font { action: "build", name, ... }`. Pass `embedBase64: true` if embedding into standalone HTML or `design_save`.
3. **Inspect & wire**: Verify `checksumValid: true` via `design_font { action: "inspect", path }`, preview `specimen.html` on the Preview Board, and wire `fontFaceCss` into `variables.css` / `kit.html` / `DESIGN.md`.

For concrete extreme font recipes and SVG path winding examples, load `get_skill { id: "custom-font-foundry", file: "references/glyph-recipes.md" }`.
