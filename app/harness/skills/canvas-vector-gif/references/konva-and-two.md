# Konva & Two.js Scene-Graph Patterns

## `konvajs/konva` (Interactive Retained 2D Canvas)

- **Layer budget:** 2-4 `Konva.Layer` instances max (e.g. `bgLayer`, `mainLayer`, `uiLayer`). Each Layer creates up to 2 full-size canvases (scene + hit graph).
- **Performance switches:**
  - Set `listening: false` on non-interactive shapes and static layers (`bgLayer.listening(false)`).
  - Set `perfectDrawEnabled: false` on stroked+filled semi-transparent shapes unless exact composite blending is required.
  - Cache complex static groups with `group.cache({ pixelRatio: 2 })` and call `group.clearCache()` only when children change.
- **Interactive transforms (`Konva.Transformer`):**
  - Keep a single `Konva.Transformer` on the overlay layer and attach via `tr.nodes([selected])`.
  - Normalize scale into width/height on `transformend` (`node.width(node.width() * node.scaleX()); node.scaleX(1);`) so strokes and text do not distort.
- **HiDPI:** `Konva.pixelRatio = Math.min(window.devicePixelRatio || 1, 2)` prevents 4x GPU fill-rate blowup on 3x mobile displays.

## `jonobr1/two.js` (Unified SVG / Canvas / WebGL Vector Engine)

- **Renderer selection:**
  - `Two.Types.svg`: crispest vector output, exportable DOM, best for <500 shapes.
  - `Two.Types.canvas`: balanced for 500-3,000 animated paths.
  - `Two.Types.webgl`: highest throughput for thousands of textured/vector primitives.
- **Scene graph & update loop:**
  ```js
  import Two from 'two.js';
  const two = new Two({ type: Two.Types.canvas, fitted: true, autostart: true }).appendTo(el);
  const group = two.makeGroup(two.makeCircle(0, 0, 40));
  group.translation.set(two.width / 2, two.height / 2);
  two.bind('update', (frameCount, timeDelta) => { group.rotation += timeDelta * 0.002; });
  // Teardown: two.pause(); two.unbind('update'); two.release(group);
  ```
- **Trap:** use `timeDelta` (ms since last frame) instead of `frameCount` for frame-rate-independent motion.
