---
id: custom-font-foundry
title: Custom Font Foundry
use: Forge real installable TrueType (.ttf) fonts from nothing — custom SVG-path letterforms, absurd/extreme mutations, and @font-face integration
sources: opentype.js, byrishi/punchcutter, TrueType SFNT specification
---
Use `design_font` to invent and compile **real, browser-rendered, OS-installable TrueType (`.ttf`) fonts** directly inside the workspace — from refined brand display faces to absurd, extreme, spiky, melting, glitched, alien, pixelated, or 100% bespoke SVG-path alphabets.

### Two Creation Modes (Combine Freely!)
1. **100% Custom Vector Glyphs from Nothing (`glyphs` or `specFile`)**:
   - Pass any Unicode character or codepoint (`"A"`, `"C"`, `"?"`, `"U+2605"`) mapped to an SVG path `d` string (`M/L/H/V/Q/T/C/S/A/Z`, absolute or relative) or `{ "path": "...", "width": 640, "yUp": true }`.
   - **Coordinate System**: `unitsPerEm = 1000`, `ascender = 800`, `descender = -200`, baseline `y = 0`, capHeight ≈ `700`. (Or pass `yUp: false` to author in standard top-down SVG coordinates `0..800`.)
   - **Winding Rule**: Outer contours wind **clockwise**; inner holes/counters (like the inside of `O`, `A`, `B`, `8`) wind **counter-clockwise**.
   - For large custom alphabets (26+ hand-drawn glyphs), write a JSON file (e.g. `fonts/my-font-spec.json` with `{ "glyphs": {...}, "kerning": {...} }`) in chunks and pass `specFile: "fonts/my-font-spec.json"` to `design_font`.
2. **Parametric + Extreme / Absurd Synthesis (`fillAscii: true`)**:
   - Synthesizes a full 95-glyph printable ASCII typeface in one call using `style`:
     `geometric` | `brutalist` | `modular` | `pixel` | `stencil` | `calligraphic` | `grotesk` | `blackletter` | `alien` | `liquid` | `wireframe`
   - Push any combination of extreme knobs:
     - `weight` (`20` hairline .. `300` ultra-blob), `width` (`0.35` razor condensed .. `2.5` billboard wide)
     - `slant` (`-40` extreme backslant .. `+40` hyper italic), `contrast` (`0.0` .. `0.95` Didone ribbon)
     - `roundness` (`0.0` sharp .. `1.0` inflated pill), `outline: true` (hollow wireframe)
     - `spikes` (`0..1.5` jagged metal thorns), `drip` (`0..1.5` melting gooey teardrops)
     - `jitter` (`0..1.5` punk/ransom chaos), `glitch` (`0..1.5` horizontal slice fractures), `pixelate` (`16..120` chunky grid)
   - **Hybrid Mode (Recommended for Brand Systems)**: Set `fillAscii: true` + base `style`/knobs so every typed character works, AND override hero wordmark letters in `glyphs: { ... }` with bespoke hand-crafted SVG paths! Set `mutateCustom: true` if you want spikes/drip/glitch applied to your custom glyphs too.

### Output & Wiring
- `design_font { action: "build", ... }` writes `fonts/<slug>/<slug>.ttf`, `fonts/<slug>/<slug>.css`, and opens an interactive `fonts/<slug>/specimen.html` live on the Preview Board.
- Set `embedBase64: true` when building standalone single-file HTML posters/kits or archiving with `design_save` so the font renders even without external relative files.
- Always verify with `design_font { action: "inspect", path: "fonts/<slug>/<slug>.ttf" }` (`checksumValid: true`) and import `<link rel="stylesheet" href="../fonts/<slug>/<slug>.css">` (or inline `fontFaceCss`) into `variables.css` / `kit.html`.
