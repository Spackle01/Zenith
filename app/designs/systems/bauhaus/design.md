---
version: 1
name: "Bauhaus Dessau"
description: "Modernist constructivist geometry: warm parchment, stark black structural bars, ultramarine blue, cadmium yellow and crimson primary forms."
kind: Bauhaus geometric constructivism
scheme: light
source: https://github.com/Spackle01/Zenith
license: MIT
credit: Dessau Bauhaus modernist school
colors:
  parchment: "#f4efe2"
  ink: "#121212"
  ultramarine: "#1d4ed8"
  yellow: "#eab308"
  crimson: "#dc2626"
typography:
  display:
    fontFamily: "'Futura', 'Space Grotesk', 'DM Sans', sans-serif"
    fontSize: 44px
    fontWeight: 800
    lineHeight: "0.96"
    letterSpacing: "-0.02em"
  body:
    fontFamily: "'DM Sans', 'Helvetica Neue', sans-serif"
    fontSize: 14.5px
    fontWeight: 500
    lineHeight: "1.45"
  mono:
    fontFamily: "'IBM Plex Mono', ui-monospace, monospace"
    fontSize: 11px
    fontWeight: 600
    lineHeight: "1.25"
    letterSpacing: "0.08em"
rounded:
  none: "0px"
  circle: "9999px"
spacing:
  unit: 8px
  pad: 24px
  gap: 0px
shadows:
  hard: "4px 4px 0 #121212"
---

# Bauhaus Dessau

## Overview

Rooted in 1920s Dessau workshop typography and poster geometry (Herbert Bayer / Joost Schmidt), Bauhaus Dessau constructs interfaces from pure primary blocks—ultramarine `#1d4ed8`, cadmium yellow `#eab308`, crimson `#dc2626`, and carbon black `#121212`—locked tightly inside a `3px`-ruled warm archival parchment (`#f4efe2`) grid with pure geometric discs and quarter-arcs.

## Colors

Warm parchment paper `#f4efe2` balances full-saturation primary solids: `#1d4ed8` ultramarine (white ink), `#eab308` cadmium yellow (`#121212` ink strictly—never white!), and `#dc2626` crimson (white ink). Zero gradients, pastel tints, or translucent layers.

## Typography

Geometric heavy sans-serif headlines paired cleanly with crisp horizontal/vertical structural rules and uppercase exhibition labels (`WERKSTATT 1925`). Contrast comes sharply from scale + primary color fills.

## Layout

Seamless edge-to-edge poster compartments sharing `3px solid #121212` structural beams (diagonal and quarter-circle SVG plates fit tightly into square cells alongside clean typographic copy blocks).

## Depth and shape

Pure geometric duality: dead-sharp `0px` rectangular blocks contrasted directly against full `9999px` geometric circles or `90deg` quarter-circle sweeps (`border-radius: 100% 0 0 0`).

## Motion

Brisk crisp snaps (`140ms cubic-bezier(0.2, 0.8, 0.2, 1)`): sharp geometric fills flip or stamp decisively without soft elastic bounce.

## Components

Primary geometric action slabs and partitioned constructivist grid tiles.

### Markup

#### Button

```html
<button class="btn btn-primary">EXHIBITION</button>
<button class="btn btn-secondary">ARCHIVE</button>
```

#### Constructivist Cell

```html
<section class="tile-grid">
  <div class="tile tile-blue"><h3>Form follows function</h3></div>
  <div class="tile tile-yellow"><span class="disc" aria-hidden="true"></span></div>
</section>
```

### Component CSS

```css
.btn {
  padding: 10px 18px;
  border: 2.5px solid #121212;
  border-radius: 0;
  font: 700 12px/1 var(--font-display, sans-serif);
  letter-spacing: 0.06em;
  text-transform: uppercase;
  box-shadow: 4px 4px 0 #121212;
  transition: transform 120ms ease-out, box-shadow 120ms ease-out;
}
.btn-primary {
  background: #dc2626;
  color: #f4efe2;
}
.btn-secondary {
  background: #eab308;
  color: #121212;
}
.btn:active {
  transform: translate(3px, 3px);
  box-shadow: none;
}
.tile-grid {
  display: grid;
  grid-template-columns: 2fr 1fr;
  border: 3px solid #121212;
}
```

## Do's and Don'ts

### Do

- Divide canvases cleanly with thick `#121212` structural lines into primary ultramarine, cadmium yellow, crimson, and parchment cells.
- Enforce `#121212` ink on cadmium `#eab308` yellow (and `#f4efe2` ink on blue/crimson/black) for high contrast.
- Contrast strict `0px` grids with pure circles (`border-radius: 9999px`) and clean SVG quarter-arcs.
- Keep backgrounds flat and solid—no gradients, noise overlays, or blurs.

### Don't

- set white text on `#eab308` cadmium yellow.
- round standard card corners to `12px` or apply soft grey diffused SaaS shadows.
- introduce extra neon magentas, purples, or mint greens outside the primary triad.
- overcrowd every single geometric tile with paragraphs of tiny copy.
