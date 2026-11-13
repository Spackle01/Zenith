---
version: 1
name: Wired Elements
description: "UI that looks drawn with a pen: wobbly lines, hachure fills and a handwriting font. Perfect for wireframes and friendly tools."
kind: Hand-drawn web components
scheme: light
source: https://github.com/rough-stuff/wired-elements
license: MIT
credit: Preet Shihn
colors:
  paper: "#ffffff"
  ink: "#000000"
  ink-soft: "#555555"
  hachure: "#d9d9d9"
  highlight: "#fff3a3"
  accent: "#0f62fe"
  danger: "#e03131"
  ok: "#2f9e44"
typography:
  body:
    fontFamily: "'Patrick Hand', 'Gloria Hallelujah', 'Comic Sans MS', cursive"
    fontSize: 18px
    fontWeight: 400
    lineHeight: "1.45"
  heading:
    fontFamily: "'Gloria Hallelujah', 'Comic Sans MS', cursive"
    fontSize: 34px
    fontWeight: 400
    lineHeight: "1.2"
  label:
    fontFamily: "'Patrick Hand', cursive"
    fontSize: 16px
    fontWeight: 400
    lineHeight: "1.2"
rounded:
  wobble: 255px 15px 225px 15px / 15px 225px 15px 255px
spacing:
  stroke-width: 1.5px
  pad: 12px
  gap: 14px
shadows:
  sketch: "3px 3px 0 -1px #ffffff, 3px 3px 0 0 #000000"
---

# Wired Elements

## Overview

Wired Elements is a set of web components (wired-button, wired-card, wired-input, wired-checkbox, wired-dialog, wired-slider ...) drawn with rough.js so that every line wobbles a little, as if sketched with a pen. Boxes are outlined in black at about 1.5px, filled with transparent paper or pencil hachure, and lifted by sketchy offset lines (an `elevation` from 1 to 5 draws extra stacked outlines). Text is in a handwriting font. It is the right look for wireframes, workshops, children and tools that want to feel friendly and unfinished.

## Colors

Pen and paper. Paper is white, ink is black (strokes use `currentColor`), pencil hachure is light grey (#d9d9d9 lines at 45 degrees), and highlights are a pale marker yellow (#fff3a3). Colour is used sparingly, like a coloured pencil: one accent (a blue #0f62fe), red for errors, green for success. Fills are hachure, zigzag or solid pastel, never gradients.

## Typography

A handwriting font: Gloria Hallelujah for headings and Patrick Hand for body and labels (the library defaults to the page font; its demos use Gloria Hallelujah). Body 18px, labels 16px, headings 24-34px. Fallback Comic Sans MS, cursive.

## Layout

Generous, uneven-feeling spacing: 12-16px padding inside boxes, 14px gaps, controls 44px tall. Alignment can be loose; rotate cards or tags a degree or two for charm.

## Depth and shape

No two lines are perfectly straight: rectangles use an irregular radius (`255px 15px 225px 15px / 15px 225px 15px 255px`) and an SVG displacement filter (feTurbulence + feDisplacementMap, scale 2-3) to wobble the stroke. Strokes are 1.5-2px (`stroke-width: 0.7` thin, `1.5` for emphasis). Depth is a sketched offset line: `3px 3px 0 -1px #fff, 3px 3px 0 0 #000`. Never real blur shadows.

## Motion

Playful and short: a 1px press translation, underline wiggles (`text-decoration: underline wavy`), and sketches that redraw on hover. Keep it light; no long animations.

## Components

The CSS below defines each component with these class names. Put it in the page and use the markup as shown; change the tokens, not the structure.

### Markup

#### Button

```html
<button class="btn btn-primary">Start sketching</button>
<button class="btn btn-secondary">Show examples</button>
<button class="btn btn-ghost">Cancel</button>
```

#### Text input

```html
<label class="label" for="f1">Name your sketch</label>
<input id="f1" class="input" placeholder="login-screen">
```

#### Card

```html
<div class="card">
  <h3 class="card-title">New sketch</h3>
  <p>Short supporting text for the card.</p>
  <button class="btn btn-primary">Start sketching</button>
</div>
```

#### Badge

```html
<span class="badge">v3</span>
```

#### Tabs

```html
<div class="tabs" role="tablist">
  <button class="tab" role="tab" aria-selected="true">Draw</button>
  <button class="tab" role="tab" aria-selected="false">Notes</button>
  <button class="tab" role="tab" aria-selected="false">Share</button>
</div>
```

#### Stat

```html
<div class="stat"><div class="n">128</div><div class="t">Sketches</div></div>
```

The wobble filter (once per page, anywhere in the body):

```html
<svg width="0" height="0" style="position:absolute"><filter id="rough"><feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="2" seed="3"/><feDisplacementMap in="SourceGraphic" scale="2.5"/></filter></svg>
```

### Component CSS

```css
.tab { background: none; border: 0; margin: 0; cursor: pointer; font: inherit; color: inherit; }
:root { --paper:#fff; --ink:#000; --ink-soft:#555; --hachure:#d9d9d9; --hi:#fff3a3; --accent:#0f62fe; --font:'Patrick Hand','Gloria Hallelujah','Comic Sans MS',cursive; --head:'Gloria Hallelujah','Comic Sans MS',cursive; }
body { margin:0; background:var(--paper); color:var(--ink); font:400 18px/1.45 var(--font); }
h1 { font:400 34px/1.2 var(--head); margin:0; } h2 { font:400 24px/1.25 var(--head); margin:0; } h3 { font:400 20px/1.25 var(--head); margin:0; }
/* every box is a wobbling hand-drawn rectangle: a displaced outline layer behind the content */
.btn, .input, .card, .badge, .tab { position:relative; isolation:isolate; }
.btn::before, .input::before, .card::before, .badge::before { content:''; position:absolute; inset:0; z-index:-1; border:2px solid var(--ink); border-radius:255px 15px 225px 15px / 15px 225px 15px 255px; filter:url(#rough); background:var(--paper); }
.btn { display:inline-flex; align-items:center; justify-content:center; height:44px; padding:0 22px; background:none; border:0; font:400 19px/1 var(--font); color:var(--ink); cursor:pointer; }
.btn::before { background:repeating-linear-gradient(-45deg, var(--hachure) 0 1px, transparent 1px 6px), var(--paper); }
.btn:hover::before { background:var(--hi); } .btn:active { transform:translate(1px,1px); }
.btn-primary::before { background:var(--ink); } .btn-primary { color:#fff; } .btn-primary:hover::before { background:#222; }
.btn-secondary { } .btn-ghost::before { border-color:transparent; background:none; } .btn-ghost { text-decoration:underline wavy; text-underline-offset:5px; }
.label { display:block; font:400 17px/1.1 var(--font); margin-bottom:6px; }
.input { box-sizing:border-box; width:100%; height:44px; padding:0 16px; border:0; background:none; font:400 18px/1 var(--font); color:var(--ink); outline:none; }
.input:focus::before { border-width:3px; background:#fffef0; }
.card { padding:22px; background:none; } .card::before { box-shadow:3px 3px 0 -1px #fff, 3px 3px 0 0 var(--ink); }
.card-title { font:400 21px/1.2 var(--head); margin:0 0 14px; }
.badge { display:inline-flex; align-items:center; height:28px; padding:0 14px; font:400 15px/1 var(--font); } .badge::before { background:var(--hi); border-width:1.5px; }
.tabs { display:flex; gap:6px; } .tab { padding:8px 16px; font:400 18px/1 var(--font); color:var(--ink-soft); } .tab[aria-selected="true"] { color:var(--ink); text-decoration:underline wavy var(--ink); text-underline-offset:6px; }
.stat .n { font:400 36px/1.1 var(--head); } .stat .t { font:400 16px/1.2 var(--font); color:var(--ink-soft); }
```

## Do's and Don'ts

### Do

- Outline every box in black with a wobbly stroke and a transparent or hachure fill.
- Set text in a handwriting font and keep it readable (at least 16px).
- Use offset sketch lines for depth instead of soft shadows.
- Use colour like a marker: one highlight yellow, one accent, used sparingly.
- Keep layouts simple, as if drawn on a whiteboard.

### Don't

- Do not use gradients, blur shadows or perfectly straight, crisp borders.
- Do not mix a handwriting font with a second display font.
- Do not fill large areas with solid saturated colour.
- Do not use this look where precision and trust must come first (banking, medical).
- Do not make text smaller than 16px; handwriting needs room.

## Usage

Standalone: the CSS and the inline SVG filter here need nothing else; add the two Google Fonts. With the real components: `npm i wired-elements` and `<wired-button elevation="2">Go</wired-button>` (they draw themselves with rough.js).

## Source

- Project: https://github.com/rough-stuff/wired-elements
- Licence: MIT
- By: Preet Shihn
- This document is a summary written for Zenith from the project's own sources; tokens are the real values of the project's default theme.
