# Ola, Shifty, TweenJS & Lottie-Web Patterns

## `franciscop/ola` (Continuous Smooth Interpolation)

- Ideal for pointer tracking, camera smoothing, and reactive values where the target changes every frame without restarting a timeline:
  ```js
  import Ola from 'ola';
  const pos = Ola({ x: 0, y: 0 }, 250); // time in ms
  window.addEventListener('pointermove', (e) => { pos.x = e.clientX; pos.y = e.clientY; });
  // Inside rAF: read pos.x, pos.y (automatically interpolated from current velocity)
  ```
- **Trap:** do not recreate `Ola(...)` per frame; mutate properties on the single instance so velocity continuity is preserved.

## `jeremyckahn/shifty` (Headless Promise-Based Tweens)

- Runs anywhere (DOM, Canvas, WebGL, Node.js) with zero DOM dependency:
  ```js
  import { tween } from 'shifty';
  await tween({
    from: { x: 0, color: '#111111' },
    to: { x: 240, color: '#ff5500' },
    duration: 500,
    easing: 'easeOutQuad',
    render: (state) => draw(state.x, state.color),
  });
  ```
- Supports custom `Tweenable` instances and `.cancel(gotoEnd)` for clean interruption.

## `CreateJS/TweenJS` (Chained Object Tweens & Ticker)

- Chain state mutations + waits + callbacks on any JS object (Canvas/EaselJS/WebGL):
  ```js
  createjs.Tween.get(sprite, { override: true })
    .to({ x: 300, alpha: 1 }, 600, createjs.Ease.quadOut)
    .wait(200)
    .call(() => onDone());
  ```
- **Always** pass `{ override: true }` when re-triggering interactive tweens on the same target to prevent competing tweens fighting over properties.

## `airbnb/lottie-web` (After Effects Vector Playback)

- **Renderer choice:**
  - `renderer: 'svg'` — crisp vector scaling, DOM text, best for icons/UI badges (<300 layers).
  - `renderer: 'canvas'` — much faster for complex scenes, masks, or >10 simultaneous animations.
- **Lifecycle & control:**
  ```js
  const anim = lottie.loadAnimation({ container, renderer: 'canvas', loop: false, autoplay: false, animationData });
  anim.playSegments([0, 45], true); // force immediate segment jump
  // On unmount:
  anim.destroy(); // releases canvas/SVG nodes and internal rAF listeners
  ```
- **Bundle size:** import `lottie-web/build/player/lottie_light` when expressions (`eval`) are not used in the AE export.
