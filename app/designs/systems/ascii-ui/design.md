---
version: 1
name: ascii/ui
description: "A design system drawn in characters: monospace on warm paper, magenta that acts, cyan that focuses, scanlines and a bad signal."
kind: Component kit drawn in ASCII
scheme: light and dark
source: https://github.com/fedekotek/Ascii-ui
license: MIT
credit: Fede Kotek
colors:
  paper: "#ecebe4"
  ink: "#111110"
  muted: "#5c5b55"
  hot: "#c91468"
  pink: "#e8478f"
  cyan: "#0a7287"
  ok: "#3f6b00"
  warn: "#8a5a00"
  deep: "#2b2bd1"
  violet: "#6a45d9"
  dark-paper: "#0a0612"
  dark-ink: "#f3eef7"
  dark-hot: "#ff3d9a"
  dark-cyan: "#35e6f0"
  dark-ok: "#c8f02c"
  dark-warn: "#ffd23f"
typography:
  body:
    fontFamily: "'Geist Mono', ui-monospace, Menlo, Consolas, monospace"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 21px
  title:
    fontFamily: "'Geist Mono', monospace"
    fontSize: 28px
    fontWeight: 600
    lineHeight: 42px
    letterSpacing: -0.02em
  label:
    fontFamily: "'Geist Mono', monospace"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 21px
    letterSpacing: 0.08em
rounded:
  none: "0"
spacing:
  char-width: 1ch
  row-height: 21px
shadows:
  slab: 4px 4px 0 {colors.ink}
  slab-pink: 6px 6px 0 {colors.pink}
---

# ascii/ui

## Overview

ascii/ui is a component kit with a brutalist skin: shadcn-style components whose frames, fills and shadows are strings of characters, set in one monospace face (Geist Mono) on warm paper, with a deliberate bad signal (scanlines, small glitches on state change). Everything snaps to a character grid (1ch wide, 21px tall rows). The colours have jobs: magenta acts, cyan focuses, lime confirms, yellow warns. Under the paint it is plain, accessible HTML (native controls, visible focus, keyboard) in two files with no dependencies.

## Colors

Light (paper): background #ecebe4, ink #111110, muted #5c5b55; hot magenta #c91468 (actions), pink #e8478f (marks, halftone, never text), cyan #0a7287 (focus only), ok #3f6b00, warn #8a5a00 (a dark amber), deep blue #2b2bd1, violet #6a45d9. Dark: background #0a0612, ink #f3eef7, hot #ff3d9a, pink #ffb3d9, cyan #35e6f0, ok #c8f02c, warn #ffd23f. Cyan means focus and nothing else; magenta and yellow must stay clearly distinct. Scanlines (1 line in 4, 4-6% ink) lie over the page.

## Typography

One monospace face, Geist Mono: 14px on a 21px row (1.5), labels 12px uppercase with +0.08em tracking, section titles 21-30px weight 600 UPPERCASE. Poster titles are drawn in characters. Never use a second typeface; weight and density of characters carry the hierarchy.

## Layout

The character grid: widths are in `ch` (1ch wide columns), heights are multiples of the 21px row. No free pixel sizes for layout. Controls are 2 rows (42px) tall; blocks are separated by whole rows; interactive hit areas are at least 44px.

## Depth and shape

Square corners and 1px ink lines. Depth is a hard offset slab (`4px 4px 0` in ink or pink), never blur: a button presses into its slab (`translate(3px,3px)` with the slab shrinking to 1px). Titles and frames are built from box-drawing and block characters (┌─┐ ┤ ├ ░▒▓█) so surfaces look typeset.

## Motion

Every state change glitches a little: a 1-2 frame jitter, a character scramble, a quick colour flicker (80-150ms). Frames "rot" after 14 seconds idle and repair on touch. Everything animated stops under prefers-reduced-motion, including sounds.

## Components

The CSS below defines each component with these class names. Put it in the page and use the markup as shown; change the tokens, not the structure.

### Markup

#### Button

```html
<button class="btn btn-primary">Get the kit</button>
<button class="btn btn-secondary">Read the docs</button>
<button class="btn btn-ghost">Cancel</button>
```

#### Text input

```html
<label class="label" for="f1">Command</label>
<input id="f1" class="input" placeholder="run --glitch">
```

#### Card

```html
<div class="card">
  <h3 class="card-title">System status</h3>
  <p>Short supporting text for the card.</p>
  <button class="btn btn-primary">Get the kit</button>
</div>
```

#### Badge

```html
<span class="badge">36 components</span>
```

#### Tabs

```html
<div class="tabs" role="tablist">
  <button class="tab" role="tab" aria-selected="true">Preview</button>
  <button class="tab" role="tab" aria-selected="false">Code</button>
  <button class="tab" role="tab" aria-selected="false">Usage</button>
</div>
```

#### Stat

```html
<div class="stat"><div class="n">36</div><div class="t">Components</div></div>
```

### Component CSS

```css
.tab { background: none; border: 0; margin: 0; cursor: pointer; font: inherit; color: inherit; }
:root { --bg:#ecebe4; --ink:#111110; --muted:#5c5b55; --hot:#c91468; --pink:#e8478f; --cy:#0a7287; --ok:#3f6b00; --warn:#8a5a00; --deep:#2b2bd1; --r:21px; --font:'Geist Mono',ui-monospace,Menlo,Consolas,monospace; }
body { margin:0; background:var(--bg); color:var(--ink); font:400 14px/21px var(--font); position:relative; }
body::before { content:''; position:fixed; inset:0; pointer-events:none; background:repeating-linear-gradient(to bottom, transparent 0 3px, rgba(17,17,16,.05) 3px 4px); z-index:9; }
h1 { font:600 30px/42px var(--font); letter-spacing:-.02em; margin:0; text-transform:uppercase; } h2 { font:600 21px/21px var(--font); margin:0; text-transform:uppercase; } h3 { font:600 14px/21px var(--font); margin:0; text-transform:uppercase; letter-spacing:.08em; }
/* everything snaps to the character grid: 1ch wide, 21px tall; frames are 1px ink lines with square corners */
.btn { display:inline-flex; align-items:center; justify-content:center; height:42px; padding:0 2ch; border:1px solid var(--ink); background:var(--bg); color:var(--ink); font:600 14px/21px var(--font); text-transform:uppercase; letter-spacing:.04em; cursor:pointer; box-shadow:4px 4px 0 var(--ink); }
.btn::before { content:'[ '; } .btn::after { content:' ]'; }
.btn:hover { transform:translate(-1px,-1px); box-shadow:5px 5px 0 var(--ink); } .btn:active { transform:translate(3px,3px); box-shadow:1px 1px 0 var(--ink); }
.btn-primary { background:var(--hot); color:#fff; border-color:var(--ink); box-shadow:4px 4px 0 var(--ink); }
.btn-secondary { background:var(--pink); color:var(--ink); }
.btn-ghost { background:transparent; border-color:transparent; box-shadow:none; text-decoration:underline; text-underline-offset:4px; }
.btn:focus-visible, .input:focus { outline:2px solid var(--cy); outline-offset:2px; }
.label { display:block; font:600 12px/21px var(--font); letter-spacing:.08em; text-transform:uppercase; color:var(--muted); }
.label::before { content:'> '; color:var(--hot); }
.input { box-sizing:border-box; width:100%; height:42px; padding:0 1.5ch; border:1px solid var(--ink); background:#f7f6f0; font:400 14px/21px var(--font); color:var(--ink); outline:none; border-radius:0; }
.card { border:1px solid var(--ink); background:var(--bg); padding:21px 2ch; position:relative; box-shadow:6px 6px 0 var(--pink); }
.card-title { font:600 14px/21px var(--font); text-transform:uppercase; letter-spacing:.08em; margin:0 0 21px; padding-bottom:0; border-bottom:1px dashed var(--ink); }
.card-title::before { content:'┤ '; } .card-title::after { content:' ├'; }
.badge { display:inline-flex; align-items:center; height:21px; padding:0 1ch; background:var(--ink); color:var(--bg); font:600 11px/21px var(--font); text-transform:uppercase; letter-spacing:.1em; }
.tabs { display:flex; gap:2ch; border-bottom:1px solid var(--ink); } .tab { padding:0 0 4px; font:600 13px/21px var(--font); text-transform:uppercase; color:var(--muted); } .tab[aria-selected="true"] { color:var(--ink); box-shadow:inset 0 -3px 0 var(--hot); }
.stat .n { font:600 30px/42px var(--font); color:var(--hot); } .stat .t { font:600 11px/21px var(--font); text-transform:uppercase; letter-spacing:.1em; color:var(--muted); }
```

## Do's and Don'ts

### Do

- Set everything in Geist Mono on the 21px row and size layout in `ch` and rows.
- Use magenta for the one action, cyan only for focus, lime for confirm, yellow for warn.
- Draw depth with hard offset slabs and frames with 1px ink lines and characters.
- Keep native, labelled, keyboard-friendly controls under the paint.
- Lay scanlines over the page and let state changes glitch briefly.

### Don't

- Do not use rounded corners, blur shadows or gradients.
- Do not use cyan for anything but focus.
- Do not add a second typeface or free pixel sizes for layout.
- Do not use emojis or em dashes in copy; write plain, dry, short sentences.
- Do not make the glitch continuous: it happens on state changes only.

## Usage

Standalone: copy the tokens and CSS here and load Geist Mono. With the real kit: link `ascii-ui.css` and `ascii-ui.js` (two files, no dependencies) from https://ascii.fedekotek.design/kit/ or copy them next to the page; components are wired with `data-aui` attributes.

## Source

- Project: https://github.com/fedekotek/Ascii-ui
- Licence: MIT
- By: Fede Kotek
- This document is a summary written for Zenith from the project's own sources; tokens are the real values of the project's default theme.
