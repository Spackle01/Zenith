---
version: 1
name: "Liquid Glass"
description: "Spatial dark glassmorphism: obsidian aurora depth, frosted blur membranes, specular light-catching rims and bento layers."
kind: Spatial frosted glass system
scheme: dark
source: https://github.com/Spackle01/Zenith
license: MIT
credit: Spatial Glass CSS principles
colors:
  cosmos: "#070913"
  surface: "rgba(255, 255, 255, 0.06)"
  surface-hi: "rgba(255, 255, 255, 0.11)"
  rim: "rgba(255, 255, 255, 0.22)"
  iris: "#7c6cff"
  aurora: "#2ee6d6"
  ink: "#f4f6ff"
  muted: "rgba(244, 246, 255, 0.58)"
typography:
  display:
    fontFamily: "'Plus Jakarta Sans', 'SF Pro Display', 'DM Sans', sans-serif"
    fontSize: 38px
    fontWeight: 600
    lineHeight: "1.1"
    letterSpacing: "-0.025em"
  body:
    fontFamily: "'Plus Jakarta Sans', 'DM Sans', system-ui, sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: "1.5"
  mono:
    fontFamily: "'IBM Plex Mono', ui-monospace, monospace"
    fontSize: 12px
    fontWeight: 500
    lineHeight: "1.3"
rounded:
  sm: 12px
  md: 20px
  lg: 28px
  pill: 999px
spacing:
  gap: 14px
  pad: 22px
shadows:
  glass: "0 20px 50px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.24)"
  glow: "0 8px 28px rgba(124, 108, 255, 0.38)"
---

# Liquid Glass

## Overview

Liquid Glass renders translucent spatial surfaces floating over luminous deep-cosmos (`#070913`) color fields. Rather than flat gray cards or opaque white sheets, each pane refracts ambient iris (`#7c6cff`) and aurora (`#2ee6d6`) light through `backdrop-filter: blur(22px) saturate(170%)` and catches an overhead light source via `1px` bright top inset highlights.

## Colors

Dark `#070913` midnight backdrop holds blurred soft radial light sources behind translucent panes (`rgba(255,255,255,0.06)`). Text uses crisp `#f4f6ff` with muted secondary labels at `58%` opacity. Specular top edges catch light at `rgba(255,255,255,0.22–0.32)`.

## Typography

Clean, slightly wide-tracked display faces (`Plus Jakarta Sans` or `SF Pro Display`, weight `600`) balanced with tabular numerals (`font-variant-numeric: tabular-nums`) for live telemetry, clocks and media controls.

## Layout

Compose spacious asymmetric bento grids (`14px` gutters, `22–28px` smooth pill radii) floating comfortably over atmospheric depth layers with generous breathing space around cards.

## Depth and shape

Large optical corners (`20px–28px` cards, full pills for buttons). Depth arises strictly from blur refraction (`backdrop-filter: blur(22px)`), dark ambient shadows below, and bright hairline top/left specular rim reflections (`inset 0 1px 0 rgba(255,255,255,0.25)`).

## Motion

Silky optical fluid (`320ms cubic-bezier(0.22, 1, 0.36, 1)`): hover brightens membrane opacity from `6%` to `11%` while gently lifting specular glare across buttons.

## Components

Use translucent frosted layers paired with bright radial backdrops so the blur physically shows color shifting beneath controls.

### Markup

#### Button

```html
<button class="btn btn-primary">Activate Layer</button>
<button class="btn btn-secondary">Inspect</button>
<button class="btn btn-ghost">Dismiss</button>
```

#### Glass pane

```html
<div class="glass-card">
  <span class="glass-pill">SPATIAL · LIVE</span>
  <h3>Refraction Engine</h3>
</div>
```

### Component CSS

```css
:root { --cosmos:#070913; --glass:rgba(255,255,255,.07); --glass-hi:rgba(255,255,255,.12); --rim:rgba(255,255,255,.22); --iris:#7c6cff; --aurora:#2ee6d6; --ink:#f4f6ff; --font:'Plus Jakarta Sans',system-ui,sans-serif; }
body { margin:0; background:radial-gradient(600px at 20% 25%, rgba(124,108,255,.32), transparent), radial-gradient(520px at 82% 75%, rgba(46,230,214,.22), transparent), var(--cosmos); color:var(--ink); font:400 14px/1.5 var(--font); }
.glass-card { background:linear-gradient(155deg, rgba(255,255,255,.11), rgba(255,255,255,.04)); backdrop-filter:blur(22px) saturate(165%); -webkit-backdrop-filter:blur(22px) saturate(165%); border:1px solid rgba(255,255,255,.13); border-top-color:var(--rim); border-radius:22px; padding:22px; box-shadow:0 20px 48px rgba(0,0,0,.55), inset 0 1px 0 rgba(255,255,255,.26); }
.btn { display:inline-flex; align-items:center; justify-content:center; height:38px; padding:0 18px; border:1px solid rgba(255,255,255,.18); border-radius:999px; background:var(--glass); backdrop-filter:blur(14px); color:var(--ink); font:600 13px/1 var(--font); cursor:pointer; box-shadow:inset 0 1px 0 rgba(255,255,255,.24); transition:background 200ms, transform 200ms; }
.btn-primary { background:linear-gradient(135deg, var(--iris), #5548d9); border-color:rgba(255,255,255,.3); box-shadow:0 8px 26px rgba(124,108,255,.4), inset 0 1px 0 rgba(255,255,255,.4); }
.btn-secondary:hover { background:var(--glass-hi); }
.btn-ghost { background:transparent; border-color:transparent; box-shadow:none; }
.input { width:100%; height:38px; padding:0 14px; border:1px solid rgba(255,255,255,.16); border-radius:12px; background:rgba(0,0,0,.28); color:var(--ink); font:400 14px var(--font); outline:none; }
```

## Do's and Don'ts

### Do

- Always place soft atmospheric light pools behind glass panels so `backdrop-filter: blur(...)` visibly refracts color.
- Add bright top-edge inset highlights (`inset 0 1px 0 rgba(255,255,255,0.25)`) to simulate curved specular rim light.
- Pair generous smooth pill corners (`20–28px` cards, `999px` buttons) with crisp `#f4f6ff` type and tabular numerals.
- Keep opaque ink legible (`>= 7:1` contrast) inside every translucent layer.

### Don't

- Never float glass cards over a flat uniform gray void with nothing to blur behind them.
- Never drop opaque white cards or sharp 0px square boxes inside a spatial glass layout.
- Do not stack heavy opaque borders around frosted panes; rely on subtle light rims.
- Do not overuse neon glow everywhere; keep ambient color pools soft and deep.
