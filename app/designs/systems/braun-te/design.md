---
version: 1
name: "Field Hardware"
description: "Dieter Rams & Teenage Engineering industrial hardware: anodized warm stone chassis, matte charcoal wells, tactile switches and Signal Orange accents."
kind: Industrial hardware & synth UI
scheme: light
source: https://github.com/Spackle01/Zenith
license: MIT
credit: Braun / Teenage Engineering industrial tradition
colors:
  chassis: "#eae7e0"
  well: "#dcd8cf"
  console: "#1b1c1f"
  ink: "#16171a"
  muted: "#6b6963"
  orange: "#ff4d00"
  led: "#16a34a"
typography:
  display:
    fontFamily: "'Space Grotesk', 'Helvetica Neue', system-ui, sans-serif"
    fontSize: 28px
    fontWeight: 600
    lineHeight: "1.08"
    letterSpacing: "-0.02em"
  body:
    fontFamily: "'DM Sans', system-ui, sans-serif"
    fontSize: 13.5px
    fontWeight: 500
    lineHeight: "1.4"
  mono:
    fontFamily: "'IBM Plex Mono', ui-monospace, monospace"
    fontSize: 11px
    fontWeight: 500
    lineHeight: "1.2"
    letterSpacing: "0.06em"
rounded:
  housing: "14px"
  key: "6px"
  cap: "999px"
spacing:
  unit: 4px
  pad: 16px
  gap: 10px
shadows:
  key: "0 2px 0 rgba(0,0,0,0.22), inset 0 1px 0 rgba(255,255,255,0.65)"
  recess: "inset 0 2px 4px rgba(0,0,0,0.14)"
---

# Field Hardware

## Overview

Drawing directly from Dieter Rams's Braun instruments and Teenage Engineering's field synthesizers, Field Hardware turns software interfaces into machined aluminum and matte polycarbonate hardware. Every surface alternates deliberately between warm stone aluminum (`#eae7e0`), recessed mechanical channels (`#dcd8cf`), high-contrast OLED instrument readouts (`#1b1c1f`), and surgical Signal Orange (`#ff4d00`) triggers.

## Colors

Warm stone `#eae7e0` acts as the unpolished metal deck (`65%`), recessed matte wells `#dcd8cf` seat sliders and key grids, matte black OLED windows `#1b1c1f` carry live telemetry and waveforms, and `#ff4d00` Signal Orange marks exclusively the primary record/execute switch and active indicator.

## Typography

Precision Silkscreen labels: short uppercase tabular micro-captions (`10–11px` monospace with `0.06em` tracking) etched beside keys, oversized tabular numeric counters (`120.0 BPM`, `-4.2 dB`), and crisp clean grotesque headings with `font-variant-numeric: tabular-nums`.

## Layout

Grid-punched hardware deck seams (`1px` engraved lines `#c8c3b8`), circular dot-matrix speaker grilles rendered cleanly with CSS `radial-gradient`, recessed mechanical slider tracks, and distinct split OLED display bay vs tactile key panel.

## Depth and shape

Keys sit slightly proud of recessed wells via crisp `0 2px 0` mechanical travel depth + bright top chamfer highlight; pressed switches depress downward `translateY(2px)` into flush contact.

## Motion

Short mechanical detents (`90ms cubic-bezier(0.2, 0, 0, 1)`) mimicking real scissor/tactile key travel, with smooth instantaneous scrub feedback on dials and faders.

## Components

Anodized deck modules, OLED readout bays, and mechanical key triggers.

### Markup

#### Button

```html
<button class="btn btn-primary">REC</button>
<button class="btn btn-secondary">PLAY</button>
```

#### Hardware Bay

```html
<div class="module">
  <div class="oled"><span>128.0 BPM</span><span>48KHZ · LOCK</span></div>
  <div class="grille" aria-hidden="true"></div>
</div>
```

### Component CSS

```css
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 36px;
  padding: 0 16px;
  border: 0;
  border-radius: 6px;
  font: 600 11px/1 var(--font-mono, monospace);
  letter-spacing: 0.08em;
  box-shadow: 0 2px 0 rgba(0,0,0,0.22), inset 0 1px 0 rgba(255,255,255,0.65);
  transition: transform 90ms ease-out, box-shadow 90ms ease-out;
}
.btn-primary {
  background: #ff4d00;
  color: #ffffff;
}
.btn-secondary {
  background: #ffffff;
  color: #16171a;
}
.btn:active {
  transform: translateY(2px);
  box-shadow: none;
}
.oled {
  display: flex;
  justify-content: space-between;
  padding: 12px 14px;
  border-radius: 8px;
  background: #1b1c1f;
  color: #eae7e0;
  font: 500 13px/1.2 var(--font-mono, monospace);
  font-variant-numeric: tabular-nums;
}
```

## Do's and Don'ts

### Do

- Contrast warm stone anodized panels (`#eae7e0`) against recessed key wells (`#dcd8cf`) and dark OLED readout strips (`#1b1c1f`).
- Reserve Signal Orange (`#ff4d00`) strictly for the single primary trigger, playhead, or active detent.
- Label controls with etched micro-monospace abbreviations and align numerals with `tabular-nums`.
- Give physical buttons a tactile downward press (`translateY(2px)`) clearing their bottom shadow.

### Don't

- turn controls into puffy translucent glass pills or pastel SaaS gradients.
- decorate every headline with glowing LED shadows.
- scatter five bright accent colors across keys—stick to aluminum stone, black OLED, and Signal Orange.
- let numeric readouts shift width as values tick.
