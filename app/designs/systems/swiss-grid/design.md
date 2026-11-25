---
version: 1
name: "Swiss International"
description: "Zürich modernist grid & poster typography: bone paper, vermilion red, obsidian ink, hairline rules and zero shadows."
kind: Editorial Swiss grid system
scheme: light
source: https://github.com/Spackle01/Zenith
license: MIT
credit: Zürich International Typographic tradition
colors:
  bone: "#f2efe9"
  paper: "#faf8f4"
  ink: "#111111"
  muted: "#65615a"
  rule: "#cfcac0"
  vermilion: "#e63922"
  charcoal: "#1b1b1b"
typography:
  poster:
    fontFamily: "'Helvetica Neue', 'DM Sans', 'Inter', Arial, sans-serif"
    fontSize: 56px
    fontWeight: 700
    lineHeight: "0.94"
    letterSpacing: "-0.04em"
  heading:
    fontFamily: "'Helvetica Neue', 'DM Sans', sans-serif"
    fontSize: 22px
    fontWeight: 700
    lineHeight: "1.1"
    letterSpacing: "-0.02em"
  body:
    fontFamily: "'Helvetica Neue', 'DM Sans', sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: "1.45"
  index:
    fontFamily: "'IBM Plex Mono', ui-monospace, monospace"
    fontSize: 11px
    fontWeight: 500
    lineHeight: "1.3"
    letterSpacing: "0.08em"
rounded:
  none: "0px"
spacing:
  grid: 20px
  gutter: 1px
  pad: 24px
shadows:
  none: "none"
---

# Swiss International

## Overview

Inspired by Josef Müller-Brockmann's Zürich poster grids and Dieter Rams's Braun hardware manuals, Swiss International builds clarity purely from mathematical column tension, scale contrast and stark ink restraint. There are zero rounded corners, zero drop shadows and zero decorative boxes: content sits inside hairline-divided architectural cells on warm bone paper (`#f2efe9`) punctuated by one International vermilion red (`#e63922`).

## Colors

Warm uncoated stock `#f2efe9` holds crisp `#111111` ink and `1px` structural grid dividers `#cfcac0`. Vermilion red (`#e63922`) marks strictly the primary focal zone or index key; secondary solid bands flip into matte `#1b1b1b` charcoal with bone typography.

## Typography

Extreme size contrast is the hero: tight-tracked grotesque headlines (`-0.04em`, line-height `0.94`) collide cleanly against `11px` uppercase tabular index markers (`01 / 04 · 2026`). Flush-left alignment everywhere; never center-align paragraphs.

## Layout

Expose the grid itself (`gap: 1px; background: var(--rule)`) so every module feels precision-engineered inside an architectural table or specimen sheet. Reserve empty grid cells intentionally as rhythmic whitespace.

## Depth and shape

Strictly `0px` corner radius and `box-shadow: none`. Hierarchy flows strictly through scale, weight, rule lines (`1px` and `2px` black bars), and vermilion accents.

## Motion

Fast crisp color inversion (`110ms linear`): hairline controls invert smoothly from bone to obsidian ink or vermilion red without bouncing or blurring.

## Components

Treat UI controls like engraved German industrial hardware markings and museum specimen tables.

### Markup

#### Button

```html
<button class="btn btn-primary">01 / Execute</button>
<button class="btn btn-secondary">Index</button>
<button class="btn btn-ghost">Clear</button>
```

#### Grid cell

```html
<div class="swiss-cell">
  <span class="index">01 · ARCHIVE</span>
  <h2 class="title">Modular Proportion</h2>
</div>
```

### Component CSS

```css
:root { --bone:#f2efe9; --ink:#111111; --muted:#65615a; --rule:#cfcac0; --red:#e63922; --font:'Helvetica Neue','DM Sans',Arial,sans-serif; --mono:'IBM Plex Mono',monospace; }
body { margin:0; background:var(--bone); color:var(--ink); font:400 14px/1.45 var(--font); }
.swiss-grid { display:grid; gap:1px; background:var(--rule); border-top:2px solid var(--ink); border-bottom:1px solid var(--rule); }
.swiss-cell { background:var(--bone); padding:20px; }
.index { display:block; font:500 11px/1.3 var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--muted); }
.btn { display:inline-flex; align-items:center; height:36px; padding:0 16px; border:1px solid var(--ink); border-radius:0; background:transparent; color:var(--ink); font:600 12px/1 var(--font); letter-spacing:.03em; text-transform:uppercase; cursor:pointer; transition:background 110ms linear, color 110ms linear; }
.btn-primary { background:var(--red); border-color:var(--red); color:#fff; }
.btn-secondary:hover { background:var(--ink); color:var(--bone); }
.btn-ghost { border-color:transparent; border-bottom:1px solid var(--ink); padding:0 2px; }
.input { width:100%; height:36px; padding:0; border:0; border-bottom:1px solid var(--ink); border-radius:0; background:transparent; color:var(--ink); font:500 15px var(--font); outline:none; }
```

## Do's and Don'ts

### Do

- Let an exposed `1px` mathematical grid and flush-left grotesque typography organize the entire screen.
- Pair oversized tight-tracked display headings with small tabular monospace index codes (`01 / 04`).
- Leave whole grid cells empty on purpose so asymmetric negative space shapes the layout.
- Use International vermilion `#e63922` with surgical discipline for one focal signal at a time.

### Don't

- Never add rounded corners, box shadows, gradients or decorative stickers.
- Never center headlines inside cards or wrap everything in floating soft-gray rounded boxes.
- Do not add a second vivid hue alongside vermilion red.
- Do not pack cells tight without breathing margins.
