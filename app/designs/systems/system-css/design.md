---
version: 1
name: "System.css"
description: "Classic Macintosh System 6 monochrome UI: pure #fff/#000 bitmaps, 1-bit checkerboard dithers, pinstriped titlebars and crisp rectangular bevels."
kind: Monochrome 1-bit desktop system
scheme: light
source: https://github.com/sakofchit/system.css
license: MIT
credit: Sakun Acharige (system.css)
colors:
  white: "#ffffff"
  black: "#000000"
  dither: "#dfdfdf"
  slate: "#595959"
typography:
  display:
    fontFamily: "'Chicago', 'Geneva', 'Courier New', monospace"
    fontSize: 18px
    fontWeight: 700
    lineHeight: "1.2"
    letterSpacing: "0em"
  body:
    fontFamily: "'Geneva', 'Monaco', 'Courier New', sans-serif"
    fontSize: 13px
    fontWeight: 400
    lineHeight: "1.4"
  mono:
    fontFamily: "'Monaco', 'IBM Plex Mono', monospace"
    fontSize: 12px
    fontWeight: 400
    lineHeight: "1.35"
rounded:
  none: "0px"
  pill: "6px"
spacing:
  unit: 4px
  pad: 12px
  gap: 8px
shadows:
  window: "2px 2px 0 #000000"
  btn: "inset 0 0 0 1px #000000"
---

# System.css

## Overview

Modeled after Apple's classic System 6 desktop (and `sakofchit/system.css`), System.css builds an entire graphical workspace from two values—pure `#ffffff` paper and crisp `#000000` ink—plus repeating 1-bit bitmap checkerboard dithers (`1px` alternating pixels), 6-line horizontal pinstripes on active window title bars, chunky `2px` drop shadows, and zero color gradients or blur.

## Colors

Strictly monochrome `#ffffff` and `#000000`. Depth, desktop backdrop, disabled controls, and active selections are synthesized exclusively with CSS 1-bit checkerboard patterns and inverted `#000000` fills with `#ffffff` ink—never grey-tinted translucent cards.

## Typography

Dense bitmap clarity: bold compact Chicago-style window headers centered inside notched title-bar gaps (`background: #ffffff`), crisp 12–13px sans body copy, and tabular monospace metrics without heavy tracking or decorative italics.

## Layout

Tiled Finder windows inside a dithered 2px pixel desktop pattern (`background-size: 2px 2px`), compact menu bars (`20px`–`24px` tall), stacked preference checkboxes, and clean dialog sheets centered with `2px solid #000000` outer double-rules for primary focus.

## Depth and shape

Every window and dialog sits flat at `border-radius: 0px` with `border: 2px solid #000000` and a hard unblurred `2px 2px 0 #000000` edge shadow; primary buttons add a distinctive `3px` spaced outer focus outline ring with rounded pill caps (`6px`).

## Motion

Instant 1-bit bitmap snapping (`transition: none`): active press inverts foreground (`#ffffff`) and background (`#000000`) immediately on `:active` with zero spring easing.

## Components

Authentic monochrome 1-bit controls with instant bitmap inversion.

### Markup

#### Button

```html
<button class="btn btn-primary">OK</button>
<button class="btn btn-secondary">Cancel</button>
```

#### Window

```html
<section class="window">
  <div class="title-bar"><button class="close-box" aria-label="Close"></button><span class="title">Macintosh HD</span></div>
  <div class="window-body"><p>1 item · 420K available</p></div>
</section>
```

### Component CSS

```css
.btn {
  padding: 4px 16px;
  border: 1.5px solid #000000;
  border-radius: 6px;
  background: #ffffff;
  color: #000000;
  font: 700 13px/1.2 var(--font-display, monospace);
  cursor: pointer;
}
.btn-primary {
  box-shadow: 0 0 0 2px #ffffff, 0 0 0 4px #000000;
}
.btn:active {
  background: #000000;
  color: #ffffff;
}
.window {
  background: #ffffff;
  border: 2px solid #000000;
  box-shadow: 2px 2px 0 #000000;
}
.title-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  border-bottom: 2px solid #000000;
  background: repeating-linear-gradient(0deg, #000 0 1px, #fff 1px 2px);
}
```

## Do's and Don'ts

### Do

- Build windows, dialogs and desktop canvases strictly out of `#ffffff`, `#000000` and 1-bit pixel checkerboard patterns.
- Frame active title bars with alternating `1px` horizontal pinstripes behind a solid `#ffffff` title badge.
- Invert `#000` and `#fff` cleanly on selected menu items and `:active` buttons.
- Put a double outer border (`box-shadow: 0 0 0 2px #fff, 0 0 0 4px #000`) around the default primary button.

### Don't

- introduce colored gradients, blur, rounded 16px modern SaaS cards, or multi-step cubic-bezier bounce.
- fade text colors into soft `#888` greys for primary controls.
- omit the crisp unblurred `2px 2px 0 #000` window shadow.
