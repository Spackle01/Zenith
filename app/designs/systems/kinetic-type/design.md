---
version: 1
name: "Poster Giant"
description: "High-impact modern simplistic typography: crisp white ground, towering tight-tracked black headlines, electric cobalt strip and zero cards."
kind: Kinetic typographic brutal minimalism
scheme: light
source: https://github.com/Spackle01/Zenith
license: MIT
credit: Contemporary kinetic type studio style
colors:
  paper: "#ffffff"
  ink: "#09090b"
  muted: "#71717a"
  cobalt: "#3b28ff"
  wash: "#f4f4f5"
typography:
  giant:
    fontFamily: "'Archivo', 'Helvetica Neue', 'Arial Black', sans-serif"
    fontSize: 64px
    fontWeight: 700
    lineHeight: "0.9"
    letterSpacing: "-0.04em"
  body:
    fontFamily: "'DM Sans', system-ui, sans-serif"
    fontSize: 14px
    fontWeight: 500
    lineHeight: "1.4"
  index:
    fontFamily: "'IBM Plex Mono', ui-monospace, monospace"
    fontSize: 12px
    fontWeight: 600
    lineHeight: "1"
rounded:
  none: "0px"
  pill: "999px"
spacing:
  unit: 8px
  pad: 24px
  gap: 8px
shadows:
  none: "none"
---

# Poster Giant

## Overview

Poster Giant eliminates cards, illustrations, icons, and grid chrome completely—replacing them with sheer architectural scale. Headlines set at `64px–120px` fill wide pure `#ffffff` space with crisp negative tracking (`-0.04em`), punctuated strictly by flush-left tabular numerals (`01`, `02`, `03`) and one electric cobalt-indigo (`#3b28ff`) active pill or inverted interactive strip.

## Colors

Stark gallery `#ffffff` ground (`88%`) anchored by crisp charcoal `#09090b` ink. Only `#3b28ff` cobalt accents the single focused index row or primary CTA button, keeping the entire page razor sharp without soft gradients.

## Typography

Everything is type hierarchy (`6:1` scale contrast): tight compressed display rows act as primary navigation/anchors while small `12px` tabular numbers (`01 / 02 / 03`) align cleanly on the left rail.

## Layout

Edge-to-edge full-width stacked statement rows over asymmetric blank bottom-left space—zero enclosed feature boxes, zero multi-column widget tiles, zero rounded panels.

## Depth and shape

Pure ink flatness (`box-shadow: none`). Hovering a headline row slides `#3b28ff` cobalt fill across the line cleanly and shifts text crisp `#ffffff`.

## Motion

Fast graphic snap (`140ms cubic-bezier(0.16, 1, 0.3, 1)`): sharp horizontal ink color flips and clean `translateX(8px)` arrow nudges on row hover.

## Components

Oversized typographic link rows and high-contrast pill triggers.

### Markup

#### Button

```html
<button class="btn btn-primary">View Archive &rarr;</button>
<button class="btn btn-secondary">Manifesto</button>
```

#### Statement Row

```html
<a class="type-row" href="#work">
  <span class="num">01</span>
  <span class="ttl">Spatial Systems</span>
</a>
```

### Component CSS

```css
.btn {
  padding: 11px 22px;
  border: 0;
  border-radius: 999px;
  font: 600 13px/1 var(--font-body, sans-serif);
  cursor: pointer;
  transition: transform 140ms cubic-bezier(0.16, 1, 0.3, 1), background 140ms ease-out;
}
.btn-primary {
  background: #3b28ff;
  color: #ffffff;
}
.btn-secondary {
  background: #f4f4f5;
  color: #09090b;
}
.type-row {
  display: grid;
  grid-template-columns: 44px 1fr;
  align-items: baseline;
  padding: 12px 0;
  color: #09090b;
  text-decoration: none;
  transition: color 140ms ease-out, transform 140ms cubic-bezier(0.16, 1, 0.3, 1);
}
.type-row:hover {
  color: #3b28ff;
  transform: translateX(6px);
}
```

## Do's and Don'ts

### Do

- Let giant (`64px+`) tight-tracked sans typography act as the sole hero visual.
- Anchor rows cleanly on aligned tabular numbers (`01`, `02`, `03`) with generous white ground.
- Reserve electric cobalt `#3b28ff` strictly for the active item and primary trigger.
- Keep backgrounds flat pure `#ffffff` with zero cards or boxes.

### Don't

- enclose rows inside shadowed cards, rounded rectangles, or heavy black borders.
- add decorative illustrations, mesh gradients, or glowing blurs behind type.
- scatter five small badges on every item.
- stretch line lengths or dilute the stark display contrast with medium-sized subheadings everywhere.
