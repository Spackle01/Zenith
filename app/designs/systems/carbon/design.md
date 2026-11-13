---
version: 1
name: Carbon
description: "IBM's design system: square corners, a strict 2x grid, IBM Plex type and one electric blue for everything interactive."
kind: Design system (IBM)
scheme: light and dark
source: https://github.com/carbon-design-system/carbon
license: Apache-2.0
credit: IBM
colors:
  background: "#ffffff"
  layer-01: "#f4f4f4"
  layer-accent: "#e0e0e0"
  border-subtle: "#c6c6c6"
  border-strong: "#8d8d8d"
  text-primary: "#161616"
  text-secondary: "#525252"
  text-helper: "#6f6f6f"
  interactive: "#0f62fe"
  interactive-hover: "#0353e9"
  interactive-active: "#002d9c"
  support-error: "#da1e28"
  support-success: "#24a148"
  support-warning: "#f1c21b"
  support-info: "#0043ce"
  highlight: "#d0e2ff"
  dark-background: "#161616"
  dark-layer-01: "#262626"
  dark-layer-02: "#393939"
  dark-text-primary: "#f4f4f4"
  dark-interactive: "#4589ff"
typography:
  body-compact:
    fontFamily: "'IBM Plex Sans', 'Helvetica Neue', Arial, sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0.16px
  body:
    fontFamily: "'IBM Plex Sans', 'Helvetica Neue', Arial, sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0.16px
  label:
    fontFamily: "'IBM Plex Sans', sans-serif"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0.32px
  heading-03:
    fontFamily: "'IBM Plex Sans', sans-serif"
    fontSize: 20px
    fontWeight: 400
    lineHeight: 28px
  heading-04:
    fontFamily: "'IBM Plex Sans', sans-serif"
    fontSize: 28px
    fontWeight: 400
    lineHeight: 36px
  heading-05:
    fontFamily: "'IBM Plex Sans', sans-serif"
    fontSize: 32px
    fontWeight: 400
    lineHeight: 40px
  heading-06:
    fontFamily: "'IBM Plex Sans', sans-serif"
    fontSize: 42px
    fontWeight: 300
    lineHeight: 50px
  code:
    fontFamily: "'IBM Plex Mono', Menlo, Consolas, monospace"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
rounded:
  none: "0"
  tag: 24px
spacing:
  "10": 64px
  "11": 80px
  "12": 96px
  "01": 2px
  "02": 4px
  "03": 8px
  "04": 12px
  "05": 16px
  "06": 24px
  "07": 32px
  "08": 40px
  "09": 48px
shadows:
  overlay: 0 2px 6px rgba(0, 0, 0, 0.3)
---

# Carbon

## Overview

Carbon is IBM's open source design system. It is built for products where people work with a lot of data for a long time: tables, forms, dashboards. Everything is rectangular, aligned to a strict grid, set in IBM Plex, with a single blue (#0f62fe) reserved for interactive things. The calm comes from restraint: neutral greys for surfaces, one accent, no decoration.

## Colors

Surfaces stack in layers, never in shadows: the page is `background`, a tile or panel sits on `layer-01` (#f4f4f4), the next level on `layer-02` (#ffffff), and so on, flipping back and forth. Blue (#0f62fe) is the only accent: primary buttons, links, focus, the selected tab. Status colours are `support-*` and are used for status only (error #da1e28, success #24a148, warning #f1c21b, info #0043ce). The dark theme (Gray 100) keeps the same roles on #161616 / #262626 / #393939 with a lighter blue (#4589ff for interactive, #78a9ff for links).

## Typography

IBM Plex Sans for everything, IBM Plex Mono for code. Productive type is small and tight: body 14px on 20px with +0.16px tracking, labels 12px with +0.32px, headings 20 / 28 / 32px regular and 42px light. Weight is 400 almost everywhere (600 for emphasis and the selected tab); large display type is Light (300).

## Layout

A 2x grid: every size is a multiple of 8px (the mini unit is 8, the grid unit 16). The spacing scale is 2, 4, 8, 12, 16, 24, 32, 40, 48, 64, 80, 96. Controls are 48px tall by default (40px medium, 32px small). The page grid is 16 columns with 16px gutters on large screens (4 columns on small).

## Depth and shape

Corners are square (radius 0) on buttons, inputs, tiles, modals. The only rounded things are tags (24px, fully round). Depth comes from layering greys, not from shadows; the one shadow is for overlays (menus, tooltips): `0 2px 6px rgba(0,0,0,.3)`. Inputs are filled boxes with only a bottom border (1px #8d8d8d); focus is a 2px blue outline drawn inside the box.

## Motion

Productive motion for UI: 110ms with `cubic-bezier(.2,0,.38,.9)` for most state changes. Expressive motion (240ms, `cubic-bezier(.4,.14,.3,1)`) only for large moments such as a modal entering. Never bounce.

## Components

The CSS below defines each component with these class names. Put it in the page and use the markup as shown; change the tokens, not the structure.

### Markup

#### Button

```html
<button class="btn btn-primary">Get started</button>
<button class="btn btn-secondary">Read the docs</button>
<button class="btn btn-ghost">Cancel</button>
```

#### Text input

```html
<label class="label" for="f1">Deployment name</label>
<input id="f1" class="input" placeholder="prod-eu-west">
```

#### Tile

```html
<div class="card">
  <h3 class="card-title">Create a deployment</h3>
  <p>Short supporting text for the card.</p>
  <button class="btn btn-primary">Get started</button>
</div>
```

#### Tag

```html
<span class="badge">Carbon</span>
```

#### Tabs

```html
<div class="tabs" role="tablist">
  <button class="tab" role="tab" aria-selected="true">Overview</button>
  <button class="tab" role="tab" aria-selected="false">Logs</button>
  <button class="tab" role="tab" aria-selected="false">Access</button>
</div>
```

#### Stat

```html
<div class="stat"><div class="n">99.98%</div><div class="t">Uptime</div></div>
```

### Component CSS

```css
.tab { background: none; border: 0; margin: 0; cursor: pointer; font: inherit; color: inherit; }
:root { --bg:#fff; --layer:#f4f4f4; --layer-accent:#e0e0e0; --border:#e0e0e0; --border-strong:#8d8d8d; --text:#161616; --text-2:#525252; --text-3:#6f6f6f;
  --interactive:#0f62fe; --interactive-hover:#0353e9; --interactive-active:#002d9c; --focus:#0f62fe; --error:#da1e28; --success:#24a148; --warning:#f1c21b; --info:#0043ce; --highlight:#d0e2ff;
  --font:'IBM Plex Sans','Helvetica Neue',Arial,sans-serif; --mono:'IBM Plex Mono',Menlo,Consolas,monospace; }
body { margin:0; background:var(--bg); color:var(--text); font:400 14px/20px var(--font); letter-spacing:.16px; }
h1 { font:300 42px/50px var(--font); margin:0; } h2 { font:400 28px/36px var(--font); margin:0; } h3 { font:400 20px/28px var(--font); margin:0; }
.btn { display:inline-flex; align-items:center; justify-content:space-between; gap:48px; min-width:0; height:48px; padding:0 15px; border:1px solid transparent; border-radius:0; font:400 14px/18px var(--font); letter-spacing:.16px; cursor:pointer; background:var(--layer-accent); color:var(--text); transition:background 110ms cubic-bezier(.2,0,.38,.9); }
.btn-primary { background:var(--interactive); color:#fff; } .btn-primary:hover { background:var(--interactive-hover); } .btn-primary:active { background:var(--interactive-active); }
.btn-secondary { background:#393939; color:#fff; } .btn-secondary:hover { background:#4c4c4c; }
.btn-ghost { background:transparent; color:var(--interactive); padding:0 16px; } .btn-ghost:hover { background:#e8e8e8; }
.btn:focus-visible { outline:2px solid var(--focus); outline-offset:-3px; box-shadow:inset 0 0 0 1px #fff; }
.label { display:block; font:400 12px/16px var(--font); letter-spacing:.32px; color:var(--text-2); margin-bottom:8px; }
.input { box-sizing:border-box; width:100%; height:40px; padding:0 16px; border:0; border-bottom:1px solid var(--border-strong); background:var(--layer); font:400 14px/18px var(--font); letter-spacing:.16px; color:var(--text); outline:none; }
.input:focus { outline:2px solid var(--focus); outline-offset:-2px; }
.card { background:var(--layer); padding:16px; border:0; border-radius:0; }
.card-title { font:400 20px/28px var(--font); margin:0 0 16px; }
.badge { display:inline-flex; align-items:center; height:24px; padding:0 8px; border-radius:24px; background:var(--highlight); color:var(--info); font:400 12px/16px var(--font); letter-spacing:.32px; }
.tabs { display:flex; border-bottom:1px solid var(--border); } .tab { height:40px; padding:0 16px; display:inline-flex; align-items:center; color:var(--text-2); border-bottom:2px solid transparent; font:400 14px/18px var(--font); } .tab[aria-selected="true"] { color:var(--text); border-bottom-color:var(--interactive); font-weight:600; }
.stat .n { font:300 32px/40px var(--font); } .stat .t { color:var(--text-2); font:400 12px/16px var(--font); letter-spacing:.32px; }
```

## Do's and Don'ts

### Do

- Use the layer tokens to separate surfaces: page, then layer-01, then layer-02.
- Keep one blue for every interactive element, and nothing else blue.
- Align everything to the 8px grid; controls are 48, 40 or 32px tall.
- Left-align text and labels; buttons put their label on the left and an optional icon on the right.
- Draw focus as a 2px blue outline inside the control.

### Don't

- Do not round corners, except tags.
- Do not use shadows to separate surfaces; use the next layer colour.
- Do not add a second accent colour or gradients.
- Do not centre button labels or use bold for body text.
- Do not set body text below 14px or labels below 12px.

## Usage

Standalone: copy the tokens and the component CSS from this document; IBM Plex is on Google Fonts (`family=IBM+Plex+Sans:wght@300;400;600`). With npm: `@carbon/react` (React) or `@carbon/web-components`; the CSS-only starting point is `@carbon/styles`.

## Source

- Project: https://github.com/carbon-design-system/carbon
- Licence: Apache-2.0
- By: IBM
- This document is a summary written for Zenith from the project's own sources; tokens are the real values of the project's default theme.
