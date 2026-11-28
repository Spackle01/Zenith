# Proton Particle Systems & `gifenc` GIF Encoding

## `drawcall/Proton` (2D Particle Engine)

- **Architecture:** `Proton` -> `Emitter` (with `Rate`, `Initializers`, `Behaviours`) -> `Renderer` (`CanvasRenderer`, `WebGLRenderer`, `DomRenderer`).
- **Lifecycle & memory hygiene:**
  ```js
  const proton = new Proton();
  const emitter = new Proton.Emitter();
  emitter.rate = new Proton.Rate(new Proton.Span(6, 10), new Proton.Span(0.05, 0.1));
  emitter.addInitialize(new Proton.Mass(1), new Proton.Radius(2, 6), new Proton.Life(1, 2.5));
  emitter.addBehaviour(new Proton.Alpha(1, 0), new Proton.Gravity(2));
  emitter.emit();
  proton.addEmitter(emitter);
  proton.addRenderer(new Proton.CanvasRenderer(canvas));
  // In rAF: proton.update(dtSec);  On unmount: emitter.stop(); proton.destroy();
  ```
- **Performance rule:** cap active particles (<1,500 on Canvas2D; use `WebGLRenderer` above that) and pass delta time (`dtSec <= 0.05`) to `proton.update(dtSec)` so tab-backgrounding does not spawn a particle explosion.

## `mattdesl/gifenc` (Fast Streaming GIF Encoder)

- **Exact 4-step pipeline:**
  ```js
  import { GIFEncoder, quantize, applyPalette } from 'gifenc';
  const gif = GIFEncoder();
  for (const frame of frames) {
    const { data, width, height } = frame; // Uint8ClampedArray RGBA
    const palette = quantize(data, 256, { format: 'rgba4444' });
    const index = applyPalette(data, palette, 'rgba4444');
    gif.writeFrame(index, width, height, { palette, delay: 50, repeat: 0 });
  }
  gif.finish();
  const bytes = gif.bytes(); // Uint8Array
  ```
- **Transparency:** use `format: 'rgba4444'`, `oneBitAlpha: true`, find transparent index via `palette.findIndex((c) => c[3] === 0)`, and pass `{ transparent: true, transparentIndex, dispose: 2 }` so previous frames clear cleanly.
- **Browser delay trap:** GIF89a stores delay in 10ms ticks; delays `< 20ms` (>50 fps) are clamped to `100ms` (10 fps) by Chrome/Safari! Keep `delay >= 30` (<=33 fps) or `40-50ms` (20-25 fps).
- **Global vs local palette:** if colors stay consistent across frames, compute `quantize()` once on a sampled montage and pass `palette` only on frame 0 to cut file size 20-40%.
