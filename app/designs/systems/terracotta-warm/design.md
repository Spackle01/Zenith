---
version: 1
name: "Atelier Stone"
description: "Warm organic limewash & terracotta minimalism: chalky limestone ground, travertine surfaces, burnt sienna ink, architectural arches and zero shadows."
kind: Organic flat earthen minimalism
scheme: light
source: https://github.com/Spackle01/Zenith
license: MIT
credit: Mediterranean plaster & pottery studio craft
colors:
  plaster: "#f3ede2"
  travertine: "#e7dece"
  espresso: "#241e19"
  clay: "#7c6f63"
  terracotta: "#c2410c"
typography:
  display:
    fontFamily: "'Fraunces', 'Newsreader', Georgia, serif"
    fontSize: 44px
    fontWeight: 400
    lineHeight: "1.02"
    letterSpacing: "-0.02em"
  body:
    fontFamily: "'DM Sans', system-ui, sans-serif"
    fontSize: 15px
    fontWeight: 400
    lineHeight: "1.55"
  mono:
    fontFamily: "'IBM Plex Mono', ui-monospace, monospace"
    fontSize: 11px
    fontWeight: 500
    lineHeight: "1.3"
    letterSpacing: "0.06em"
rounded:
  arch: "999px 999px 0 0"
  soft: "20px"
  pill: "999px"
spacing:
  unit: 8px
  pad: 28px
  gap: 16px
shadows:
  none: "none"
---

# Atelier Stone

## Overview

Atelier Stone pairs tactile Mediterranean earth tones with sunlit completely flat geometry: warm matte limewash plaster (`#f3ede2`), soft travertine containers (`#e7dece`), zero borders and zero shadows (`box-shadow: none`), warm dark espresso ink (`#241e19`), burnt terracotta (`#c2410c`) clay highlights, and architectural semicircular arch crops (`border-radius: 999px 999px 0 0`).

## Colors

Warm chalk plaster `#f3ede2` dominates the screen (`75%+`). Secondary tiles shift cleanly one organic step to travertine `#e7dece` without any border or shadow edge. Burnt sienna `#c2410c` appears purely on primary action pills and key studio markings.

## Typography

Warm optical serif titles (`44px`, slight soft curves, zero harsh heavy condensed strokes) paired with calm geometric sans prose and sparse earthy captions.

## Layout

Open editorial split layout combining generous plaster whitespace, matte arched window frames, and flat stepped travertine callouts without gridlines everywhere.

## Depth and shape

Strictly zero drop shadows and zero outlines—elevation happens purely via warm tonal shifts (`#f3ede2` → `#e7dece`) and sculptural top-arch cutouts (`border-radius: 999px 999px 0 0`).

## Motion

Unhurried natural glide (`320ms cubic-bezier(0.16, 1, 0.3, 1)`): smooth opacity/color shifts on hover without synthetic bounce or floating shadows.

## Components

Matte terracotta pill triggers and flat travertine architectural arch tiles.

### Markup

#### Button

```html
<button class="btn btn-primary">Book Studio</button>
<button class="btn btn-secondary">Collection</button>
```

#### Arch Feature

```html
<article class="arch-tile">
  <span class="tag">BATCH 09 · KILN FIRE</span>
  <h3>Raw stoneware vessels</h3>
</article>
```

### Component CSS

```css
.btn {
  padding: 10px 22px;
  border: 0;
  border-radius: 999px;
  font: 500 13px/1 var(--font-body, sans-serif);
  cursor: pointer;
  transition: opacity 180ms ease-out, transform 120ms ease-out;
}
.btn-primary {
  background: #c2410c;
  color: #faf7f2;
}
.btn-secondary {
  background: #e7dece;
  color: #241e19;
}
.btn:active {
  transform: scale(0.975);
}
.arch-tile {
  padding: 28px 22px 22px;
  border: 0;
  border-radius: 20px;
  background: #e7dece;
  color: #241e19;
}
```

## Do's and Don'ts

### Do

- Contrast flat chalky limewash (`#f3ede2`) with warm travertine blocks (`#e7dece`) and burnt terracotta (`#c2410c`).
- Sculpt featured visual containers as classical plaster arches (`border-radius: 999px 999px 0 0`).
- Keep surfaces 100% shadow-free and borderless.
- Anchor copy in warm espresso (`#241e19`) rather than cold digital `#000000`.

### Don't

- apply blurred grey drop shadows, cold `#ffffff` stark backgrounds, or dark borders.
- introduce synthetic neon cyan/purple colors or futuristic HUD grids.
- over-fill warm organic negative space with tiny technical chrome.
- stack glass blur over textured limewash tones.
