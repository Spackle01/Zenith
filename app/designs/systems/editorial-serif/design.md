---
version: 1
name: "Broadsheet"
description: "Archival museum & print editorial: warm cream vellum, oversized high-contrast serif headlines, oxblood ink accent and razor-thin rules."
kind: Archival serif editorial system
scheme: light
source: https://github.com/Spackle01/Zenith
license: MIT
credit: Print Broadsheet & Museum Catalog tradition
colors:
  vellum: "#faf7f0"
  stone: "#f0ebe0"
  ink: "#1b1815"
  muted: "#6d665c"
  rule: "#ddd5c7"
  oxblood: "#8b261d"
typography:
  display:
    fontFamily: "'Instrument Serif', 'Playfair Display', Georgia, serif"
    fontSize: 56px
    fontWeight: 400
    lineHeight: "0.96"
    letterSpacing: "-0.025em"
  body:
    fontFamily: "'DM Sans', system-ui, sans-serif"
    fontSize: 15px
    fontWeight: 400
    lineHeight: "1.55"
  caption:
    fontFamily: "'IBM Plex Mono', ui-monospace, monospace"
    fontSize: 11px
    fontWeight: 500
    lineHeight: "1.3"
    letterSpacing: "0.08em"
rounded:
  none: "0px"
  pill: "999px"
spacing:
  unit: 8px
  pad: 32px
  gap: 24px
shadows:
  none: "none"
---

# Broadsheet

## Overview

Broadsheet brings magazine and gallery monograph poise to web pages and catalogs: sunlit vellum paper (`#faf7f0`), dramatic `5:1` scale jump between delicate `400`-weight display serifs and quiet sans-serif prose, asymmetric editorial splits divided cleanly by hairline `#ddd5c7` rules, and deep oxblood (`#8b261d`) reserved purely for edition numbers, active links, and primary buttons.

## Colors

Sunlit vellum `#faf7f0` carries text set in deep warm charcoal `#1b1815` (never stark digital `#000000` on `#ffffff`). Tinted `#f0ebe0` stone recesses inset quotes or secondary plates, while `#8b261d` oxblood punctuates one focal mark per view.

## Typography

High-craft contrast: regular-weight condensed editorial serif display titles (`56px+`, italic flourishes allowed sparingly on one key phrase) paired with neutral humanist sans body (`15px`) and crisp small-caps metadata tags (`ISSUE NO. 14`).

## Layout

Unequal asymmetric editorial columns (`5 / 7` or `4 / 8`) framed by `1px` vertical and horizontal rules (`#ddd5c7`). Generous open whitespace (`25–35%` quiet ground) replaces boxed containers completely.

## Depth and shape

Zero drop shadows and crisp sharp `0px` image crops and plates (`999px` pill reserved strictly for one compact action button if desired).

## Motion

Unhurried editorial pacing: `420ms cubic-bezier(0.16, 1, 0.3, 1)` image reveals and subtle `opacity` text crossfades without spring overshoot or bouncy card lifts.

## Components

Clean pill-or-square ink triggers and borderless editorial column plates.

### Markup

#### Button

```html
<button class="btn btn-primary">Read Essay</button>
<button class="btn btn-secondary">Index</button>
```

#### Plate

```html
<article class="plate">
  <span class="kicker">AUTUMN · VOL. IV</span>
  <h2>Quiet rooms in Kyoto</h2>
</article>
```

### Component CSS

```css
.btn {
  padding: 10px 20px;
  border: 1px solid #1b1815;
  border-radius: 999px;
  font: 500 12.5px/1 var(--font-body, sans-serif);
  transition: background 180ms ease-out, color 180ms ease-out;
}
.btn-primary {
  background: #8b261d;
  border-color: #8b261d;
  color: #faf7f0;
}
.btn-secondary {
  background: transparent;
  color: #1b1815;
}
.plate {
  padding: 20px 0;
  border-top: 1px solid #ddd5c7;
}
```

## Do's and Don'ts

### Do

- Let oversized light-weight serif display titles sit beside crisp sans prose over sunlit vellum (`#faf7f0`).
- Use `1px` rules (`#ddd5c7`) and generous blank margins instead of shadowed cards.
- Reserve oxblood (`#8b261d`) for one accent signal per view.
- Leave uneven editorial column ratios (`4/8` or `5/7`) intact with intentional empty space.

### Don't

- apply drop shadows, glass blur, neon gradients, or bubbly rounded white cards.
- make every display headline extra-bold `800` weight or set everything in uppercase sans.
- add five pastel category pills onto every article entry.
- shrink margins tight against viewport edges.
