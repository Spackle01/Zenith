---
version: 1
name: "Void & Silk"
description: "Extreme simplistic monochrome: pitch #000000 void, zero boxes or shadows, hairlines, huge empty space and bare typographic links."
kind: Extreme simplistic monochrome UI
scheme: dark
source: https://github.com/Spackle01/Zenith
license: MIT
credit: Extreme minimalism tradition
colors:
  void: "#000000"
  hairline: "#1f1f1f"
  muted: "#6b6b6b"
  ink: "#f5f5f5"
typography:
  display:
    fontFamily: "'DM Sans', 'Helvetica Neue', sans-serif"
    fontSize: 40px
    fontWeight: 400
    lineHeight: "1.12"
    letterSpacing: "-0.03em"
  body:
    fontFamily: "'DM Sans', system-ui, sans-serif"
    fontSize: 15px
    fontWeight: 400
    lineHeight: "1.6"
  mono:
    fontFamily: "'IBM Plex Mono', ui-monospace, monospace"
    fontSize: 11px
    fontWeight: 400
    lineHeight: "1.3"
rounded:
  none: "0px"
spacing:
  unit: 8px
  pad: 40px
  gap: 32px
shadows:
  none: "none"
---

# Void & Silk

## Overview

Void & Silk strips an interface down to absolute essentials: zero cards, zero background containers, zero rounded pills, zero shadows, and zero color accents. Pure light-weight type floats across an endless `#000000` void with `50%+` empty breathing room, structured solely by typography scale, single `1px solid #1f1f1f` divider hairlines, and crisp underlined links.

## Colors

Absolute monochrome `#000000` ground with crisp `#f5f5f5` ink (`19:1` contrast) and muted `#6b6b6b` secondary metadata. Interactive triggers appear either as thin underlined text or a stark inverted `#f5f5f5` / `#000000` micro-rectangle—zero chromatic hues anywhere.

## Typography

Restrained `400`-weight grotesque headings paired with generous vertical rhythm (`40–64px` section gaps) and quiet monospace index markers (`01`, `2026`). Let blank space hold tension rather than bold weights.

## Layout

Narrow single-column spine (`max-width: 640px`) aligned flush left or gracefully off-center inside wide darkness. Zero card wrappers, zero multi-column widget grids, and zero decorative borders.

## Depth and shape

Purely flat two-dimensional space (`border-radius: 0px`, `box-shadow: none`). Hovering a list row lifts opacity from `0.55` to `1.0` cleanly.

## Motion

Featherlight `200ms ease-out` opacity shifts only—zero scaling, sliding, bounce, or parallax motion.

## Components

Zero-chrome text links and bare hairline action rows.

### Markup

#### Button

```html
<button class="btn btn-primary">Continue</button>
<button class="btn btn-secondary">Index</button>
```

#### Entry Row

```html
<a class="void-row" href="#entry">
  <span>Notes on Quiet Software</span>
  <span class="void-meta">04 · OCT</span>
</a>
```

### Component CSS

```css
.btn {
  padding: 0 0 3px;
  border: 0;
  border-bottom: 1px solid #f5f5f5;
  border-radius: 0;
  background: transparent;
  color: #f5f5f5;
  font: 400 14px/1.2 var(--font-body, sans-serif);
  cursor: pointer;
  transition: opacity 180ms ease-out;
}
.btn-primary {
  padding: 8px 16px;
  border: 0;
  background: #f5f5f5;
  color: #000000;
}
.btn-secondary {
  color: #6b6b6b;
  border-bottom-color: #1f1f1f;
}
.void-row {
  display: flex;
  justify-content: space-between;
  padding: 14px 0;
  border-bottom: 1px solid #1f1f1f;
  color: #f5f5f5;
  text-decoration: none;
}
```

## Do's and Don'ts

### Do

- Leave at least half the viewport bare `#000000` emptiness so every word reads deliberately.
- Separate items strictly with spacing and rare `1px solid #1f1f1f` horizontal hairlines.
- Rely cleanly on `100%` `#f5f5f5` vs `#6b6b6b` opacity hierarchy instead of wrapping content in boxes.
- Strip decorative badges, icons, counters, and shadows completely.

### Don't

- add cards, surface fills, rounded corners, drop shadows, or colored accents.
- pack dense multi-column widgets across the full width.
- paint borders around list rows or text paragraphs.
- use gradients, blur, or bouncy animations.
