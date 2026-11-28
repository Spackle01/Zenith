---
id: remotion-markup
title: Remotion React Markup, Timing, Sequencing & Transitions
use: Frame-accurate Remotion React rules for interpolate, springs, compositions, TransitionSeries, paths, media, and Studio interactivity
sources: remotion-dev/skills (remotion-markup, remotion-interactivity v4.0.547)
---
Follow these exact rules whenever writing or refactoring Remotion React/TSX compositions and scenes.

## 1. Frame-Pure Animation Rules (Strict)
- **Scope `useCurrentFrame()` narrowly**: Put `useCurrentFrame()` in the smallest leaf component that animates (title, badge, audio volume, progress bar) rather than subscribing the entire scene root.
- **Always use `fps` from `useVideoConfig()`**: Express durations and keyframes relative to `fps` (e.g. `[0, 0.5 * fps]`, `from={2 * fps}`, `durationInFrames={3 * fps}`) so changing frame rate never breaks timing.
- **No CSS transitions or animations**: CSS `transition`, `@keyframes`, `animation`, and Tailwind `animate-*` classes WILL NOT render frame-accurately in headless capture. Replace every one with `interpolate()` or `spring()`.
- **No unseeded randomness or wall-clock time**: Never call `Math.random()` or `Date.now()`. Use `random("stable-seed")` from `remotion`.
- **Always clamp `interpolate()`**: Pass `extrapolateLeft: "clamp"` and `extrapolateRight: "clamp"` unless deliberate extrapolation is intended.
- **Compound entrances**: Pair 2–3 properties (e.g., `opacity` + `translate` + `scale` or `clipPath`) with `3–6` frame staggers between sibling items. Never animate everything simultaneously or with raw linear easing.

## 2. Inline `interpolate()`, Easing & Transform Shorthands
Keep `interpolate()` inline inside `style` and prefer individual CSS properties (`scale`, `translate`, `rotate`) over `transform` strings so Remotion Studio can edit keyframes directly:

```tsx
import { useCurrentFrame, useVideoConfig, Easing, interpolate } from "remotion";

export const HeroTitle: React.FC<{ title: string }> = ({ title }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  return (
    <h1
      style={{
        opacity: interpolate(frame, [0, 0.4 * fps], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: Easing.bezier(0.16, 1, 0.3, 1),
        }),
        scale: interpolate(frame, [0, 0.5 * fps], [0.92, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: Easing.spring({ damping: 200 }),
          output: "perceptual-scale", // Compensates perceived speed on scale
        }),
        translate: interpolate(frame, [0, 0.45 * fps], ["0px 44px", "0px 0px"], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: Easing.bezier(0.16, 1, 0.3, 1),
        }),
      }}
    >
      {title}
    </h1>
  );
};
```

- **Spring presets**:
  - Smooth push (no bounce): `Easing.spring({ damping: 200 })`
  - Snappy UI pop: `Easing.spring({ damping: 20, stiffness: 200 })`
  - Expressive bounce: `Easing.spring({ damping: 12, stiffness: 140, mass: 0.9 })`
- **Multi-keyframe arrays**: For `n` keyframes, pass `n - 1` easings in `easing: [...]`.
- **Posterization**: Pass `posterize: 2` or `3` for intentional stop-motion / handmade cadence.

## 3. Compositions, Stills & Zod Parameterization (`src/Root.tsx`)
- Register each `<Composition>` / `<Still>` as its own JSX node with a literal string `id` and inline `width`, `height`, `fps`, `durationInFrames`, and `defaultProps` (do not extract `defaultProps` to a variable or use `as Props`).
- Group related compositions with `<Folder name="Marketing">` (letters, numbers, hyphens only).
- Use `type` (not `interface`) for prop definitions; attach a `z.object(...)` Zod `schema` (plus `zColor()` from `@remotion/zod-types` for colors) so Studio exposes live sidebar controls.
- Use `calculateMetadata` ONLY for genuinely dynamic duration/dimensions/data (never for static constants).

## 4. Sequencing & `<TransitionSeries>` (`@remotion/transitions`)
- Use `<Sequence from={...} durationInFrames={...} layout="none">` to scope local frames (`0..durationInFrames`) without injecting unwanted wrapper layout.
- For consecutive scenes with transitions, use `<TransitionSeries>`:
  - Transitions (`fade()`, `slide({ direction: "from-left" | "from-right" | "from-top" | "from-bottom" })`, `wipe()`, `flip()`, `clockWipe()`) with `linearTiming({ durationInFrames })` or `springTiming({ config: { damping: 200 }, durationInFrames })`.
  - Overlays (`<TransitionSeries.Overlay durationInFrames={...}>`) render over the cut without shortening duration.
  - **Exact duration math**: Transitions overlap adjacent scenes, so:
    `totalDuration = sum(sequenceDurations) - sum(transitionDurations)`
  - **Structural invariants**:
    1. A transition MUST NOT be longer than either adjacent sequence.
    2. Never place two `<TransitionSeries.Transition>` or `<TransitionSeries.Overlay>` elements directly next to each other; always separate them with a `<TransitionSeries.Sequence>`.
  - Motion blur on transitions: pass `motionBlur={{ shutterAngle: 180, samples: 16 }}`.

## 5. Media, Assets, Paths & Effects
- Place static assets in `public/` and reference with `staticFile("file.png")`.
- Use `<Video>` and `<Audio>` from `@remotion/media`, `<CanvasImage>` / `<Img>` / `<AnimatedImage>` from `remotion`. Never use raw HTML `<img>` or `<video>` tags (they cause frame flicker during capture).
- Use `@remotion/paths` (`interpolatePaths`, `evolvePath`) for SVG morphing and stroke reveals (`strokeDasharray` / `strokeDashoffset`).
- Use `@remotion/effects` (`vignette()`, `glow()`, `blur()`, `colorCorrection()`, `lightLeak()`, `halftone()`, `noise()`, `chromaticAberration()`) directly on components that support `effects` (`<Video>`, `<Img>`, `<CanvasImage>`, `<Solid>`, `<HtmlInCanvas>`, `@remotion/shapes`). Wrap ordinary HTML in `<HtmlInCanvas effects={[...]}>`.
- Load fonts deterministically via `@remotion/google-fonts/*` or `@font-face` + `staticFile()` + `delayRender()` / `continueRender()`.
