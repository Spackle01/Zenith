---
version: 1
name: "NeoBrutalism"
description: "High-voltage zine brutalism: acid lime, hot coral, thick 3px black borders and hard unblurred offset slabs."
kind: Bold neo-brutalist CSS system
scheme: light
source: https://github.com/matifandy8/NeoBrutalismCSS
license: MIT
credit: NeoBrutalismCSS contributors
colors:
  cream: "#fffdf5"
  lime: "#b8ff57"
  coral: "#ff5c8a"
  yellow: "#ffe600"
  sky: "#62b6ff"
  ink: "#000000"
  white: "#ffffff"
typography:
  display:
    fontFamily: "'Space Grotesk', 'Syne', 'Arial Black', sans-serif"
    fontSize: 42px
    fontWeight: 800
    lineHeight: "0.98"
    letterSpacing: "-0.03em"
  body:
    fontFamily: "'Space Grotesk', 'DM Sans', system-ui, sans-serif"
    fontSize: 15px
    fontWeight: 500
    lineHeight: "1.45"
  mono:
    fontFamily: "'Space Mono', ui-monospace, monospace"
    fontSize: 12px
    fontWeight: 700
    lineHeight: "1.3"
rounded:
  sharp: "0px"
  chip: "6px"
  pill: "999px"
spacing:
  unit: 8px
  pad: 20px
  gap: 16px
shadows:
  slab-sm: "3px 3px 0 #000000"
  slab-md: "6px 6px 0 #000000"
  slab-lg: "10px 10px 0 #000000"
---

# NeoBrutalism

## Overview

NeoBrutalism rejects timid gray SaaS design with unapologetic high contrast: bold geometric shapes wrapped in thick `3px solid #000` ink frames, unblurred hard offset slabs (`6px 6px 0 #000`), punchy acid-lime (`#b8ff57`), coral (`#ff5c8a`) and safety-yellow (`#ffe600`) fills on warm paper `#fffdf5`, and heavy compressed headings.

## Colors

Warm chalk canvas (`#fffdf5`) anchors pure `#000000` typography and structural frames. Cards and primary actions pop in electric lime (`#b8ff57`), hot coral (`#ff5c8a`), highlighter yellow (`#ffe600`), or bright cyan-sky (`#62b6ff`) with crisp `#000000` labels—never soft muted pastels with low-contrast text.

## Typography

Heavy geometric display headlines (`700–900` weight, tight `-0.03em` tracking) paired with crisp medium (`500`) sans-serif body and uppercase monospace stamp badges (`transform: rotate(-2deg)`).

## Layout

Dynamic asymmetric bento blocks and stacked poster strips separated by `3px solid #000` seams. Mix solid colored feature tiles with clean white/cream cards and tilted stamp labels without cramped clutter.

## Depth and shape

All depth comes from zero-blur hard black offset slabs (`box-shadow: 6px 6px 0 #000`). Corners stay sharp (`0px`) or chunky (`6px`), never delicately subtle (`border: 1px solid #eee`).

## Motion

Physical mechanical stamps: on `:hover`, elements lift up-left (`translate(-2px, -2px)`) while widening the slab shadow; on `:active`, controls slam flat onto the shadow (`translate(4px, 4px); box-shadow: none`).

## Components

Keep markup clean and expressive: thick outlines, bright fills, hard physical shadows.

### Markup

#### Button

```html
<button class="btn btn-primary">LAUNCH NOW</button>
<button class="btn btn-secondary">VIEW REPO</button>
<button class="btn btn-ghost">SKIP</button>
```

#### Card

```html
<div class="card">
  <span class="badge">HOT RELEASE</span>
  <h3 class="card-title">ZERO BLUR. ZERO APOLOGY.</h3>
</div>
```

### Component CSS

```css
:root { --paper:#fffdf5; --lime:#b8ff57; --coral:#ff5c8a; --yellow:#ffe600; --sky:#62b6ff; --ink:#000000; --font:'Space Grotesk',sans-serif; }
body { margin:0; background:var(--paper); color:var(--ink); font:500 15px/1.45 var(--font); }
.card { background:#fff; border:3px solid var(--ink); border-radius:0; padding:20px; box-shadow:6px 6px 0 var(--ink); }
.card-title { margin:8px 0 0; font:800 20px/1.1 var(--font); text-transform:uppercase; letter-spacing:-.02em; }
.btn { display:inline-flex; align-items:center; justify-content:center; height:42px; padding:0 18px; border:3px solid var(--ink); border-radius:0; background:#fff; color:var(--ink); font:800 13px/1 var(--font); text-transform:uppercase; letter-spacing:.04em; box-shadow:4px 4px 0 var(--ink); cursor:pointer; transition:transform 100ms, box-shadow 100ms; }
.btn-primary { background:var(--lime); }
.btn-secondary { background:var(--coral); }
.btn-ghost { background:var(--yellow); }
.btn:hover { transform:translate(-2px, -2px); box-shadow:6px 6px 0 var(--ink); }
.btn:active { transform:translate(4px, 4px); box-shadow:0 0 0 var(--ink); }
.badge { display:inline-block; padding:3px 9px; border:2px solid var(--ink); background:var(--yellow); font:700 11px/1.2 monospace; text-transform:uppercase; }
.input { width:100%; height:40px; padding:0 12px; border:3px solid var(--ink); background:#fff; color:var(--ink); font:600 14px var(--font); box-shadow:3px 3px 0 var(--ink); outline:none; }
```

## Do's and Don'ts

### Do

- Frame interactive cards, buttons and inputs with crisp `2–3px solid #000` black borders.
- Offset every raised block with an unblurred black slab shadow (`4px 4px 0 #000` or `6px 6px 0 #000`).
- Anchor copy on pure `#000000` so bright fills (`#b8ff57`, `#ffe600`, `#ff5c8a`) hit maximum readability.
- Slam buttons flat into their shadow on `:active` for tactile click feedback.

### Don't

- Never use blurred drop shadows (`rgba(0,0,0,0.12)`), frosted blur or subtle 1px light-gray SaaS borders.
- Never write pale white text on acid lime or yellow fills.
- Never pair NeoBrutalism shapes with delicate thin serif hairlines everywhere.
- Never use gradients when bold flat color blocks carry higher impact.
