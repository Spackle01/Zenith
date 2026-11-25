---
version: 1
name: "98.css"
description: "Classic Windows 98 desktop chrome: silver bevels, navy gradient title bars, inset 3D pixel frames and crisp 11px UI."
kind: Retro desktop CSS system
scheme: light
source: https://github.com/jdan/98.css
license: MIT
credit: Jordan Scales
colors:
  desktop: "#008080"
  surface: "#c0c0c0"
  highlight: "#ffffff"
  bevel-light: "#dfdfdf"
  shadow: "#808080"
  ink: "#0a0a0a"
  titlebar: "#000080"
  titlebar-end: "#1084d0"
  field: "#ffffff"
  muted: "#5f5f5f"
typography:
  body:
    fontFamily: "'Pixelated MS Sans Serif', 'Tahoma', 'Arial', sans-serif"
    fontSize: 11px
    fontWeight: 400
    lineHeight: "1.35"
  title:
    fontFamily: "'Pixelated MS Sans Serif', 'Tahoma', sans-serif"
    fontSize: 11px
    fontWeight: 700
    lineHeight: "1.2"
  heading:
    fontFamily: "'Tahoma', 'Arial', sans-serif"
    fontSize: 18px
    fontWeight: 700
    lineHeight: "1.2"
rounded:
  none: "0px"
spacing:
  gap: 8px
  pad: 10px
  frame: 3px
shadows:
  window: "inset -1px -1px #0a0a0a, inset 1px 1px #dfdfdf, inset -2px -2px #808080, inset 2px 2px #ffffff"
  raised: "inset -1px -1px #0a0a0a, inset 1px 1px #ffffff, inset -2px -2px #808080, inset 2px 2px #dfdfdf"
  sunken: "inset -1px -1px #ffffff, inset 1px 1px #808080, inset -2px -2px #dfdfdf, inset 2px 2px #0a0a0a"
---

# 98.css

## Overview

98.css recreates classic Windows 98 desktop interfaces without JavaScript: square-corner `#c0c0c0` windows framed by four-edge 3D pixel bevels, deep `#000080` title-bar gradients, sunken white inputs and crisp `11px` bitmap-style controls. Depth comes strictly from directional light/shadow edges (`#ffffff` top-left, `#808080` and `#0a0a0a` bottom-right), never from blur or border radius.

## Colors

The desktop canvas sits on `#008080` teal (or `#c0c0c0` for embedded panels). Window bodies and buttons share `#c0c0c0` silver; active title bars sweep `#000080` to `#1084d0` with `#ffffff` bold labels. Sunken inputs and list boxes use `#ffffff` with `#0a0a0a` text.

## Typography

Use `Tahoma`, `MS Sans Serif`, or pixelated `11px` bitmap fonts with font-smoothing disabled (`-webkit-font-smoothing: none`) for authentic sharp edges. Labels and buttons sit at `11px–12px`; headings stay compact (`16px–20px` bold).

## Layout

Organize interfaces into draggable/framed `.window` panels with `.title-bar`, toolbar strips, sunken list boxes, fieldsets (`groupbox`), and status bars split into sunken panes at the bottom. Tight 6–10px spacing keeps tools dense and utilitarian.

## Depth and shape

Zero border-radius (`0px`) everywhere. Raised buttons, tabs and windows use 2px directional bevel box-shadows; active buttons invert the bevel (`sunken`). Focus is a 1px black dotted ring inset inside the button face.

## Motion

Instant discrete press states (`0ms`): buttons shift `1px 1px` down-right when active with inverted bevels. No ease-out springs or fades.

## Components

Use semantic HTML wrapped in beveled OS window frames; keep styles faithful to classic desktop UI.

### Markup

#### Button

```html
<button class="btn btn-primary">OK</button>
<button class="btn btn-secondary">Apply</button>
<button class="btn btn-ghost">Cancel</button>
```

#### Window card

```html
<div class="window card">
  <div class="title-bar"><span>System Properties</span></div>
  <div class="card-body">
    <label class="label" for="host">Computer name</label>
    <input id="host" class="input" value="WORKSTATION-01">
  </div>
</div>
```

### Component CSS

```css
:root { --bg:#008080; --silver:#c0c0c0; --ink:#0a0a0a; --hi:#ffffff; --lt:#dfdfdf; --dk:#808080; --navy:#000080; --navy-2:#1084d0; --font:'Tahoma','MS Sans Serif',sans-serif; }
body { margin:0; background:var(--bg); color:var(--ink); font:400 12px/1.4 var(--font); -webkit-font-smoothing:none; }
.window, .card { background:var(--silver); padding:3px; box-shadow:inset -1px -1px var(--ink), inset 1px 1px var(--lt), inset -2px -2px var(--dk), inset 2px 2px var(--hi); border-radius:0; }
.title-bar { display:flex; align-items:center; justify-content:space-between; padding:3px 6px; background:linear-gradient(90deg, var(--navy), var(--navy-2)); color:var(--hi); font:700 11px/1.2 var(--font); letter-spacing:.02em; }
.btn { min-width:75px; height:23px; padding:0 12px; border:0; border-radius:0; background:var(--silver); color:var(--ink); font:400 11px/1 var(--font); box-shadow:inset -1px -1px var(--ink), inset 1px 1px var(--hi), inset -2px -2px var(--dk), inset 2px 2px var(--lt); cursor:pointer; }
.btn-primary { outline:1px solid var(--ink); outline-offset:-4px; }
.btn:active { padding:1px 11px 0 13px; box-shadow:inset -1px -1px var(--hi), inset 1px 1px var(--ink), inset -2px -2px var(--lt), inset 2px 2px var(--dk); }
.btn:focus-visible { outline:1px dotted var(--ink); outline-offset:-4px; }
.input { height:23px; padding:3px 5px; border:0; border-radius:0; background:var(--hi); color:var(--ink); font:400 11px var(--font); box-shadow:inset -1px -1px var(--hi), inset 1px 1px var(--dk), inset -2px -2px var(--lt), inset 2px 2px var(--ink); }
```

## Do's and Don'ts

### Do

- Build every window, button and panel bevel from exact 4-edge inset pixel shadows (`#ffffff`, `#dfdfdf`, `#808080`, `#0a0a0a`).
- Use classic `#000080` to `#1084d0` horizontal title-bar gradients with crisp white bold text.
- Invert bevels on inputs, list wells, progress tracks and pressed buttons (`sunken` shadow).
- Keep controls compact (`21–24px` tall) with `11–12px` sans-serif labels and crisp `0px` corners.

### Don't

- Never round corners (`border-radius > 0`) or add blurred modern drop shadows.
- Never swap `#c0c0c0` silver panels for pure white cards or translucent glass.
- Do not animate transitions slowly; desktop chrome snaps instantly on click.
- Do not add modern pill tags or minimalist thin gray hairlines.
