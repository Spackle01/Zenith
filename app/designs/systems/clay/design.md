---
version: 1
name: clay.css
description: "Claymorphism: puffy, rounded shapes that look moulded from soft clay, with an outer shadow and two inner shadows for volume."
kind: Soft 3D style (CSS)
scheme: light
source: https://github.com/codeAdrian/clay.css
license: none published (technique described here, no code copied)
credit: Adrian Bece
colors:
  page: "#e9e4f5"
  clay: "#ffffff"
  ink: "#2c2a4a"
  muted: "#6e6a8f"
  coral: "#ff8a7a"
  mint: "#7be0b8"
  sky: "#7cc4ff"
  lemon: "#ffd96b"
  lilac: "#b9a7ff"
typography:
  body:
    fontFamily: "'Nunito', 'Baloo 2', system-ui, sans-serif"
    fontSize: 17px
    fontWeight: 600
    lineHeight: "1.5"
  heading:
    fontFamily: "'Nunito', system-ui, sans-serif"
    fontSize: 44px
    fontWeight: 900
    lineHeight: "1.1"
  label:
    fontFamily: "'Nunito', sans-serif"
    fontSize: 15px
    fontWeight: 800
    lineHeight: "1.2"
rounded:
  sm: 14px
  md: 22px
  lg: 32px
  pill: 999px
spacing:
  pad: 22px
  gap: 20px
shadows:
  outer: 10px 10px 24px rgba(60, 50, 110, 0.22)
  inset-dark: inset -8px -8px 14px rgba(60, 50, 110, 0.18)
  inset-light: inset 8px 8px 14px rgba(255, 255, 255, 0.75)
---

# clay.css

## Overview

Claymorphism is a soft, playful 3D style: shapes look as if they were moulded from clay, with very large radii, a pastel palette on a tinted page, one big soft outer shadow and two inset shadows (a darker one at the bottom-right edge and a lighter one at the top-left) that make a surface feel puffy. clay.css popularised it as a single reusable class (`.clay`) and a mixin: background, border radius and three box-shadows, all adjustable through custom properties. Written here from the technique, not copied from the project (which publishes no licence).

## Colors

A tinted pastel page (#e9e4f5, soft lilac) with white or pastel clay shapes on it, and candy accents: coral #ff8a7a (primary), mint #7be0b8, sky #7cc4ff, lemon #ffd96b, lilac #b9a7ff. Ink is deep indigo #2c2a4a, muted text #6e6a8f. Shadows are tinted with the page hue (rgba(60,50,110,x)), never pure black, and highlights are white at 70-90%.

## Typography

A rounded, heavy sans: Nunito (or Baloo 2): body 17px at weight 600, labels 15px at 800, headings 28-46px at weight 900 with a tight 1.1 line height. Round letterforms echo the round shapes.

## Layout

Roomy: 22-30px padding inside cards, 20px gaps, controls 54px tall (touch friendly), lots of empty space so the shadows can breathe. Shapes are laid out loosely; overlapping and slight rotations add charm.

## Depth and shape

Radius is huge: 22-36px for cards, 999px (pill) for buttons, inputs, tags and tabs. The three-layer recipe for a raised element: `box-shadow: 10px 10px 24px rgba(60,50,110,.22), inset -8px -8px 14px rgba(60,50,110,.18), inset 8px 8px 14px rgba(255,255,255,.75)`. A pressed element shrinks the outer shadow and the insets. A sunken element (inputs, tab bars) uses only inner shadows (`inset 6px 6px 12px dark, inset -6px -6px 12px light`). Vary the size of the shadows with the size of the shape.

## Motion

Squishy and quick: hover lifts 2px, press sinks 2px and flattens the shadows (120ms); toggles and badges spring slightly (cubic-bezier(.34,1.56,.64,1)). Avoid long animations.

## Components

The CSS below defines each component with these class names. Put it in the page and use the markup as shown; change the tokens, not the structure.

### Markup

#### Button

```html
<button class="btn btn-primary">Start playing</button>
<button class="btn btn-secondary">See how</button>
<button class="btn btn-ghost">Cancel</button>
```

#### Text input

```html
<label class="label" for="f1">Your name</label>
<input id="f1" class="input" placeholder="Pico">
```

#### Card

```html
<div class="card">
  <h3 class="card-title">Join the club</h3>
  <p>Short supporting text for the card.</p>
  <button class="btn btn-primary">Start playing</button>
</div>
```

#### Badge

```html
<span class="badge">Soft launch</span>
```

#### Tabs

```html
<div class="tabs" role="tablist">
  <button class="tab" role="tab" aria-selected="true">Daily</button>
  <button class="tab" role="tab" aria-selected="false">Weekly</button>
  <button class="tab" role="tab" aria-selected="false">All</button>
</div>
```

#### Stat

```html
<div class="stat"><div class="n">12 days</div><div class="t">Streak</div></div>
```

### Component CSS

```css
.tab { background: none; border: 0; margin: 0; cursor: pointer; font: inherit; color: inherit; }
:root { --page:#e9e4f5; --ink:#2c2a4a; --muted:#6e6a8f; --coral:#ff8a7a; --mint:#7be0b8; --sky:#7cc4ff; --lemon:#ffd96b; --lilac:#b9a7ff; --clay:#ffffff;
  --font:'Nunito','Baloo 2',system-ui,sans-serif; }
body { margin:0; background:var(--page); color:var(--ink); font:600 17px/1.5 var(--font); }
h1 { font:900 46px/1.08 var(--font); margin:0; } h2 { font:900 28px/1.15 var(--font); margin:0; } h3 { font:800 19px/1.2 var(--font); margin:0; }
/* clay: one big outer shadow, a dark inner shadow bottom-right, a light inner shadow top-left, and a very round shape */
.clay, .btn, .card, .input, .badge, .tab[aria-selected="true"] { --bgc:var(--clay); background:var(--bgc); border:0; box-shadow:10px 10px 24px rgba(60,50,110,.22), inset -8px -8px 14px rgba(60,50,110,.18), inset 8px 8px 14px rgba(255,255,255,.75); }
.btn { display:inline-flex; align-items:center; justify-content:center; height:54px; padding:0 30px; border-radius:999px; font:900 17px/1 var(--font); color:var(--ink); cursor:pointer; transition:transform .12s, box-shadow .12s; --bgc:var(--lemon); }
.btn:hover { transform:translateY(-2px); } .btn:active { transform:translateY(2px); box-shadow:4px 4px 10px rgba(60,50,110,.22), inset -4px -4px 8px rgba(60,50,110,.16), inset 4px 4px 8px rgba(255,255,255,.7); }
.btn-primary { --bgc:var(--coral); color:#fff; } .btn-secondary { --bgc:var(--sky); color:#fff; } .btn-ghost { --bgc:transparent; box-shadow:none; color:var(--muted); }
.btn:focus-visible { outline:3px solid var(--lilac); outline-offset:3px; }
.label { display:block; font:800 15px/1.2 var(--font); margin:0 0 8px 8px; color:var(--muted); }
.input { box-sizing:border-box; width:100%; height:54px; padding:0 24px; border-radius:999px; font:700 17px/1 var(--font); color:var(--ink); outline:none; --bgc:#f6f3ff; box-shadow:inset 6px 6px 12px rgba(60,50,110,.16), inset -6px -6px 12px rgba(255,255,255,.9); }
.input:focus { outline:3px solid var(--lilac); }
.card { padding:26px; border-radius:36px; }
.card-title { font:900 21px/1.15 var(--font); margin:0 0 18px; }
.badge { display:inline-flex; align-items:center; height:32px; padding:0 16px; border-radius:999px; font:800 14px/1 var(--font); color:var(--ink); --bgc:var(--mint); box-shadow:5px 5px 12px rgba(60,50,110,.2), inset -4px -4px 8px rgba(60,50,110,.14), inset 4px 4px 8px rgba(255,255,255,.7); }
.tabs { display:inline-flex; gap:8px; padding:8px; border-radius:999px; background:#f1edfb; box-shadow:inset 6px 6px 12px rgba(60,50,110,.14), inset -6px -6px 12px rgba(255,255,255,.9); } .tab { padding:10px 20px; border-radius:999px; font:800 15px/1 var(--font); color:var(--muted); } .tab[aria-selected="true"] { color:var(--ink); box-shadow:5px 5px 10px rgba(60,50,110,.2), inset -3px -3px 6px rgba(60,50,110,.12), inset 3px 3px 6px rgba(255,255,255,.8); }
.stat .n { font:900 36px/1.05 var(--font); } .stat .t { font:800 14px/1.2 var(--font); color:var(--muted); }
```

## Do's and Don'ts

### Do

- Use pastel clay surfaces on a page tinted in the same family.
- Build every raised surface from one outer shadow plus a dark and a light inner shadow.
- Round everything: 22px or more for cards, full pills for buttons and inputs.
- Tint shadows with the page colour and keep the light source top-left everywhere.
- Use a heavy, rounded typeface and plenty of space.

### Don't

- Do not use hard borders, sharp corners or pure black shadows.
- Do not mix light directions (all highlights top-left, all shades bottom-right).
- Do not use clay for dense data tables or long text; it needs space.
- Do not use more than two or three candy colours on one screen.
- Do not give text a shadow: only shapes are puffy.

## Usage

Standalone: copy the CSS here; add Nunito from Google Fonts. The reusable pattern is `.clay { background; border-radius; box-shadow: outer, inset dark, inset light }` with the parts exposed as custom properties.

## Source

- Project: https://github.com/codeAdrian/clay.css
- Licence: none published (technique described here, no code copied)
- By: Adrian Bece
- This document is a summary written for Zenith from the project's own sources; tokens are the real values of the project's default theme.
