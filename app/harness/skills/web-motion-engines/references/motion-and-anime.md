# Motion, Anime.js v4 & Remotion API Patterns

## `motiondivision/motion` (Vanilla & React)

- **Core:** `animate(target, keyframes, options)` runs on WAAPI when possible (GPU compositor).
- **Scroll-triggered (`inView`):** uses `IntersectionObserver`. Return a cleanup function to reverse/stop on exit:
  ```js
  import { inView, animate } from 'motion';
  inView('.card', (el) => {
    const a = animate(el, { opacity: [0, 1], y: [16, 0] }, { duration: 0.45 });
    return () => a.stop();
  }, { margin: '-80px' });
  ```
- **Scroll-linked (`scroll`):** binds animation progress directly to scroll offset (native `ScrollTimeline` where supported). Never confuse `inView` (discrete trigger) with `scroll` (continuous scrub).

## `juliangarnier/anime` v4 (Critical v3 -> v4 Breaking Changes)

| Feature | v3 (Legacy — DO NOT MIX) | v4 (Current Modular API) |
|---|---|---|
| Core call | `anime({ targets: '.box', translateX: 100 })` | `import { animate } from 'animejs'; animate('.box', { x: 100 })` |
| Timeline | `anime.timeline({ easing: 'easeOutQuad' }).add({ targets: '.a' })` | `createTimeline({ defaults: { ease: 'outQuad' } }).add('.a', { x: 100 })` |
| Easing names | `'easeOutQuad'`, `'easeInOutCubic'` | `'outQuad'`, `'inOutCubic'` |
| Stagger opts | `{ direction: 'reverse', easing: '...' }` | `{ reversed: true, ease: '...' }` |
| Playback | `.reverse()` toggled direction | `.play()` always forward; `.reverse()` always backward; `.alternate()` toggles |

## `remotion-dev/skills` (Deterministic Video Compositions)

- **Frame-only determinism:** every visual property must be a pure function of `useCurrentFrame()` and `useVideoConfig()` (`fps`, `width`, `height`, `durationInFrames`).
- **Curves:** use `interpolate(frame, [0, 30], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })` and `spring({ frame, fps, config: { damping: 200 } })`.
- **Workflow rule:** preview in Studio (`npx remotion studio --no-open`) before rendering; only run `npx remotion render` when the user explicitly requests an export/MP4.
- **Metadata:** compute dynamic durations/dimensions via `calculateMetadata` instead of hardcoding magic frame counts.
