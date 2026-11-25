---
version: 1
name: "Amber CRT"
description: "Vintage P3 amber phosphor hardware display: deep warm tube obsidian, crisp #ffb000 glowing phosphor vectors, scanlines and monospace grids."
kind: Monochrome phosphor CRT system
scheme: dark
source: https://github.com/Spackle01/Zenith
license: MIT
credit: Vintage P3 amber phosphor terminal craft
colors:
  tube: "#0d0902"
  bezel: "#181104"
  phosphor: "#ffb000"
  dim: "#8c5f00"
  faint: "rgba(255,176,0,0.18)"
typography:
  display:
    fontFamily: "'IBM Plex Mono', 'Courier New', monospace"
    fontSize: 28px
    fontWeight: 600
    lineHeight: "1.1"
    letterSpacing: "0.02em"
  body:
    fontFamily: "'IBM Plex Mono', 'Courier New', monospace"
    fontSize: 13.5px
    fontWeight: 400
    lineHeight: "1.5"
  micro:
    fontFamily: "'IBM Plex Mono', monospace"
    fontSize: 11px
    fontWeight: 600
    lineHeight: "1.2"
rounded:
  none: "0px"
spacing:
  unit: 8px
  pad: 20px
  gap: 12px
shadows:
  phosphor: "0 0 10px rgba(255,176,0,0.28)"
---

# Amber CRT

## Overview

Modeled after monochrome P3 amber phosphor hardware monitors (DEC VT220 / IBM InfoWindow), Amber CRT renders the entire interface inside a single hue spectrum: deep soot tube glass (`#0d0902`), half-bright phosphor borders (`rgba(255,176,0,0.32)`), subtle `2px` horizontal raster scanlines, and razor-sharp `#ffb000` vector blocks and `tabular-nums` data tables.

## Colors

Zero multicolor RGB chaos: `#0d0902` CRT obsidian background pairs strictly with bright phosphor amber `#ffb000`, half-intensity `#8c5f00` labels, and translucent amber scanline tints (`rgba(255,176,0,0.12)`). Active selection inverts sharply to solid `#ffb000` bar with `#0d0902` ink.

## Typography

Uniform hardware monospace end to end: uppercase command headers (`[SYS.TELEMETRY]`), crisp bitmap progress bars (`████░░░░`), and aligned numeric tables with zero variable-width font mixing.

## Layout

Framed CRT vector chambers divided by clean `1px solid rgba(255,176,0,0.35)` rules, top telemetry strip, fixed monospace grid cells, and bracketed key hints (`[F1] EXEC`).

## Depth and shape

Dead-square `0px` CRT screen corners with faint inner phosphor halo (`box-shadow: 0 0 10px rgba(255,176,0,0.28)`) only on primary highlighted modules and cursor blocks.

## Motion

Instant terminal block snaps (`transition: none`) plus optional subtle CRT text phosphor glow—no rubbery SaaS slide transitions.

## Components

Vector amber frame panels and inverted phosphor cursor triggers.

### Markup

#### Button

```html
<button class="btn btn-primary">[EXECUTE]</button>
<button class="btn btn-secondary">[ABORT]</button>
```

#### Vector Frame

```html
<section class="crt-box">
  <header class="crt-head">SIGNAL // CH-04</header>
  <p>SYNC LOCK · 0.04 MS JITTER</p>
</section>
```

### Component CSS

```css
.btn {
  padding: 6px 14px;
  border: 1px solid #ffb000;
  border-radius: 0;
  font: 600 12px/1 var(--font-body, monospace);
  letter-spacing: 0.04em;
  cursor: pointer;
}
.btn-primary {
  background: #ffb000;
  color: #0d0902;
  box-shadow: 0 0 10px rgba(255,176,0,0.28);
}
.btn-secondary {
  background: transparent;
  color: #ffb000;
}
.crt-box {
  padding: 14px 16px;
  border: 1px solid rgba(255,176,0,0.4);
  background: #0d0902;
  color: #ffb000;
}
.crt-head {
  padding-bottom: 6px;
  margin-bottom: 10px;
  border-bottom: 1px solid rgba(255,176,0,0.25);
  color: #8c5f00;
  font-size: 11px;
}
```

## Do's and Don'ts

### Do

- Keep every single pixel strictly inside the P3 amber phosphor spectrum (`#0d0902`, `#8c5f00`, `#ffb000`).
- Use pure monospace typography, `tabular-nums`, and inverted amber-bar cursor highlights.
- Frame panels at exact `0px` corners with crisp `1px` amber vector rules.
- Keep scanlines subtle (`opacity <= 0.08`) so text legibility exceeds `10:1`.

### Don't

- introduce cyan, green, pink, white rounded pills, or modern sans-serif fonts.
- smear text paragraphs in blurry neon `text-shadow`.
- turn square vector containers into `16px` glass cards.
- place heavy animations that jitter readable monospace tables.
