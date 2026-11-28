---
id: canvas-vector-gif
name: canvas-vector-gif
title: 2D Canvas, Vector Scene Graphs, Particles & GIF Encoding
use: Use when building interactive 2D canvases, vector graphics, particle systems, or programmatic GIF exports with Konva, Two.js, Proton, or gifenc. Do not use for 3D WebGL scenes or plain HTML/CSS layouts.
license: MIT
tags:
  - canvas
  - konva
  - twojs
  - particles
  - proton
  - gifenc
  - 2d-graphics
triggers:
  - konva canvas editor
  - two.js vector animation
  - proton particle system
  - gifenc encode gif
  - export canvas to gif
  - 2d scene graph
rules:
  - Keep Konva layers <= 5; disable listening/perfectDraw on non-interactive shapes and cache static groups.
  - Quantize RGBA frames to <= 256 colors (quantize + applyPalette) before gifenc writeFrame; never pass raw RGBA as indexed pixels.
  - Always destroy/stop render loops and particle emitters on teardown to avoid canvas memory leaks.
---

# 2D Canvas, Vector, Particles & GIF Encoding Router

Distills high-leverage API patterns and performance invariants from `konvajs/konva`, `jonobr1/two.js`, `drawcall/Proton`, and `mattdesl/gifenc`.

## Library Selection Matrix

| Need | Engine | Key Strength | Load Reference |
|---|---|---|---|
| Interactive 2D editor, drag/drop, hit-testing, resize/rotate handles | `konva` (`konvajs/konva`) | Retained scene graph, `Transformer`, per-layer canvas + hit graph | `references/konva-and-two.md` |
| Procedural vector art & motion across SVG, Canvas2D, or WebGL | `two.js` (`jonobr1/two.js`) | Renderer-agnostic `Two.Group`/`Two.Path`, unified `bind('update')` | `references/konva-and-two.md` |
| Real-time 2D particle effects (fire, confetti, trails, physics) | `Proton` (`drawcall/Proton`) | Composable initializers + behaviors + pluggable Canvas/WebGL/DOM renderers | `references/particles-and-gifenc.md` |
| Fast client/Node GIF encoding from Canvas or raw RGBA buffers | `gifenc` (`mattdesl/gifenc`) | Zero-dependency, fast NeuQuant/rgb444 quantization + streaming frames | `references/particles-and-gifenc.md` |

## Deterministic Helper Script

- Run `node scripts/gif-encode-helper.mjs --fps 20 --frames 40 --colors 128` (via `get_skill { id: "canvas-vector-gif", file: "scripts/gif-encode-helper.mjs" }`) to compute exact GIF centisecond frame delays, palette bit-depth, and estimated payload budget before encoding.

## Hard Rules

- **NEVER** create one Konva `Layer` per shape — each Layer allocates a full-screen offscreen `<canvas>` (plus a hit canvas); group into 2-4 semantic layers (background, interactive, overlay).
- **ALWAYS** set `listening: false` and `perfectDrawEnabled: false` on decorative/background Konva shapes.
- **ALWAYS** round GIF delays to multiples of 10ms (GIF89a stores centiseconds) and cap FPS <= 25-30 (browsers clamp delays < 20ms to 100ms!).
- **NEVER** allocate new `Proton.Behaviour` or `Two.Path` objects inside the per-frame update callback.
