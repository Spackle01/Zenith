---
version: 1
name: "Monograph E-Ink"
description: "Calm e-paper reader aesthetic: warm matte parchment, pure carbon ink, sharp 1px rules, literary serif prose and zero drop shadows or motion."
kind: E-paper monochrome reader system
scheme: light
source: https://github.com/Spackle01/Zenith
license: MIT
credit: Boox / reMarkable e-paper craft
colors:
  paper: "#f2efe4"
  ink: "#141412"
  graphite: "#5d5a50"
  hairline: "#cbc5b5"
  tint: "#e6e1d3"
typography:
  display:
    fontFamily: "'Newsreader', 'Iowan Old Style', Georgia, serif"
    fontSize: 36px
    fontWeight: 500
    lineHeight: "1.12"
    letterSpacing: "-0.02em"
  body:
    fontFamily: "'Newsreader', Georgia, serif"
    fontSize: 17px
    fontWeight: 400
    lineHeight: "1.65"
  mono:
    fontFamily: "'IBM Plex Mono', ui-monospace, monospace"
    fontSize: 11px
    fontWeight: 500
    lineHeight: "1.3"
    letterSpacing: "0.05em"
rounded:
  none: "0px"
  tab: "3px"
spacing:
  unit: 8px
  pad: 24px
  gap: 16px
shadows:
  none: "none"
---

# Monograph E-Ink

## Overview

Built around reflective matte e-paper readers (reMarkable / Kindle Oasis), Monograph E-Ink eliminates light glare, motion, gradients, and blurred elevation completely. Content reads like crisp ink pressed into unbleached archival stock (`#f2efe4`), organized strictly by generous reading margins, `1px` graphite divider rules (`#cbc5b5`), and inverted solid ink selection pills.

## Colors

Warm unbleached matte paper (`#f2efe4`) dominates `90%+` of the viewport. Active pills and primary actions invert directly to solid carbon `#141412` with `#f2efe4` ink, while secondary sections step down to understated `#e6e1d3` wash or hairline `#cbc5b5` rules—zero chromatic saturation anywhere.

## Typography

Set for sustained reading (`60–68ch` measure): luminous serif headlines and `17px / 1.65` literary prose paired with tiny crisp uppercase monospace folio numbers, page counts (`PAGE 04 / 18`), and reading timestamps (`4 MIN READ`).

## Layout

Single-column or asymmetric annotation-margin layout (`68%` reading column + `32%` marginalia column) divided cleanly by full-bleed `1px` rules (`#cbc5b5`), with zero nested cards or floating toolbars.

## Depth and shape

Flat matte physical paper (`box-shadow: none` everywhere). Active state uses solid ink inversion or a crisp `1.5px solid #141412` underline rather than hover lift or glow.

## Motion

Zero transition blur or float (`transition: none`): instant e-paper page turn and crisp solid-ink highlight swaps tailored for zero eye strain.

## Components

Minimal inverted-ink buttons and hairline-divided folio cards.

### Markup

#### Button

```html
<button class="btn btn-primary">Export PDF</button>
<button class="btn btn-secondary">Bookmark</button>
```

#### Folio Note

```html
<article class="folio">
  <span class="folio-k">CH. 03 · FIELD NOTES</span>
  <h3>Tidal patterns along the outer shelf</h3>
</article>
```

### Component CSS

```css
.btn {
  padding: 7px 15px;
  border: 1.25px solid #141412;
  border-radius: 3px;
  font: 500 11.5px/1 var(--font-mono, monospace);
  letter-spacing: 0.05em;
  cursor: pointer;
}
.btn-primary {
  background: #141412;
  color: #f2efe4;
}
.btn-secondary {
  background: transparent;
  color: #141412;
}
.folio {
  padding: 16px 0;
  border-top: 1px solid #cbc5b5;
}
```

## Do's and Don'ts

### Do

- Keep surfaces completely matte (`box-shadow: none`), organized with `1px` hairlines and quiet whitespace.
- Pair warm archival `#f2efe4` ground with sharp `#141412` serif typography (`60–68ch` comfortable line width).
- Indicate primary focus cleanly via solid `#141412` inverted ink fills or crisp borders.
- Keep animation instant without blurs, glows, or parallax drift.

### Don't

- add neon accents, drop shadows, glass blur, or bouncy entrance animations.
- wrap every paragraph or metric inside shadowed white floating SaaS cards.
- cram text wider than `75ch` across full ultra-wide screens.
- use gradients on backgrounds or buttons.
