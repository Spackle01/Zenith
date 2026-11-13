---
version: 1
name: Arwes
description: "Sci-fi interface language: near-black teal, glowing cyan frames with cut corners, light grids and text that assembles itself."
kind: Futuristic UI framework
scheme: dark
source: https://github.com/arwes/arwes
license: MIT
credit: Romel Perez
colors:
  background: hsl(180, 20%, 4%)
  primary-low: hsl(180, 24.61%, 37.45%)
  primary-main: hsl(180, 68.14%, 44.31%)
  primary-high: hsl(180, 89.92%, 53.33%)
  primary-text: hsl(180, 88.24%, 90%)
  secondary-main: hsl(60, 68.85%, 47.84%)
  secondary-high: hsl(60, 90.16%, 47.84%)
  neutral: hsl(0, 0%, 74.12%)
  neutral-low: hsl(0, 0%, 37.25%)
typography:
  body:
    fontFamily: "'Titillium Web', 'Segoe UI', sans-serif"
    fontSize: 16px
    fontWeight: 300
    lineHeight: "1.6"
  header:
    fontFamily: "'Titillium Web', 'Segoe UI', sans-serif"
    fontSize: 36px
    fontWeight: 300
    lineHeight: "1.15"
    letterSpacing: 0.04em
  cta:
    fontFamily: "'Titillium Web', 'Segoe UI', sans-serif"
    fontSize: 14px
    fontWeight: 600
    lineHeight: "1"
    letterSpacing: 0.18em
  code:
    fontFamily: "'Source Code Pro', Consolas, monospace"
    fontSize: 13px
    fontWeight: 400
    lineHeight: "1.6"
rounded:
  none: "0"
spacing:
  unit: 0.25rem
  pad-x: 24px
  gap: 16px
shadows:
  glow-small: 0 0 8px hsla(180, 90%, 53%, 0.5)
  glow-large: 0 0 24px hsla(180, 90%, 53%, 0.35)
  text-glow: 0 0 10px hsla(180, 90%, 60%, 0.7)
---

# Arwes

## Overview

Arwes is a web framework for futuristic science-fiction interfaces, influenced by cyberpunk and sci-fi HUDs. The signature is a near-black teal background (hsl(180, 20%, 4%)) with bright cyan (hsl(180, 90%, 53%)) used for lines, frames and text, a rare yellow for warnings and secondary actions, thin frames whose corners are cut or bracketed, subtle dot-grid and line backgrounds, glow on active things, uppercase letter-spaced labels in Titillium Web, and animation: frames draw themselves, text assembles (or deciphers) character by character, and elements enter in sequence.

## Colors

Everything is a scale of thirteen steps in one hue per role. Primary is cyan (hue 180): low hsl(180, 25%, 37%), main hsl(180, 68%, 44%), high hsl(180, 90%, 53%), text-bright hsl(180, 88%, 90%). Secondary is yellow (hue 60): main hsl(60, 69%, 48%), high hsl(60, 90%, 48%). Neutral is grey (hsl 0, 0%, 74% to 37%). The page is hsl(180, 20%, 4%), almost black with a teal cast. Frames are the primary colour at 25-50% opacity with the corners at 100%.

## Typography

Titillium Web for everything (weight 300 for headings and body, 600 for calls to action and labels, 400-700 sparingly) and Source Code Pro for code. Headings and labels are UPPERCASE with wide tracking (0.04em to 0.2em). Body text is 16px light on 1.6.

## Layout

Spacing unit 0.25rem (`space(n)`); panels have 20-28px padding. Content sits in frames (cards, buttons, inputs, tables) laid out on a visible or implied grid; backgrounds add a dot grid (24px) or moving lines.

## Depth and shape

Shapes are rectangles with cut or bracketed corners, never rounded: frame styles are corners (L-shaped brackets), octagon, nefrex, kranox, lines and underline. Depth is light, not shadow: glow (`0 0 8-24px` in the primary colour at 15-50%) on frames and text, brighter on hover and active.

## Motion

Motion is the personality. Frames draw along their edges, backgrounds pulse softly, text is revealed by a "sequence" (typed) or "decipher" (scrambled) effect, lists enter with a stagger of 40-80ms. Durations 200-600ms with ease-out; optional UI sounds (bleeps) on hover and click. Always respect prefers-reduced-motion.

## Components

The CSS below defines each component with these class names. Put it in the page and use the markup as shown; change the tokens, not the structure.

### Markup

#### Button

```html
<button class="btn btn-primary">Initialize</button>
<button class="btn btn-secondary">View logs</button>
<button class="btn btn-ghost">Cancel</button>
```

#### Text input

```html
<label class="label" for="f1">Callsign</label>
<input id="f1" class="input" placeholder="ARW-0042">
```

#### Panel

```html
<div class="card">
  <h3 class="card-title">Uplink</h3>
  <p>Short supporting text for the card.</p>
  <button class="btn btn-primary">Initialize</button>
</div>
```

#### Tag

```html
<span class="badge">Sector 7</span>
```

#### Tabs

```html
<div class="tabs" role="tablist">
  <button class="tab" role="tab" aria-selected="true">Status</button>
  <button class="tab" role="tab" aria-selected="false">Crew</button>
  <button class="tab" role="tab" aria-selected="false">Cargo</button>
</div>
```

#### Stat

```html
<div class="stat"><div class="n">98%</div><div class="t">Hull integrity</div></div>
```

### Component CSS

```css
.tab { background: none; border: 0; margin: 0; cursor: pointer; font: inherit; color: inherit; }
:root { --bg:hsl(180,20%,4%); --c:hsl(180,89.92%,53.33%); --c-main:hsl(180,68.14%,44.31%); --c-low:hsl(180,24.61%,37.45%); --c-text:hsl(180,88.24%,90%); --y:hsl(60,90.16%,47.84%); --n:hsl(0,0%,74.12%);
  --font:'Titillium Web','Segoe UI',sans-serif; --mono:'Source Code Pro',Consolas,monospace; }
body { margin:0; background:var(--bg); color:var(--c-text); font:300 16px/1.6 var(--font);
  background-image:radial-gradient(hsla(180,89%,53%,.13) 1px, transparent 1px); background-size:24px 24px; }
h1 { font:300 40px/1.12 var(--font); letter-spacing:.04em; text-transform:uppercase; margin:0; text-shadow:0 0 12px hsla(180,90%,60%,.55); } h2 { font:300 26px/1.2 var(--font); letter-spacing:.06em; text-transform:uppercase; margin:0; } h3 { font:600 15px/1.3 var(--font); letter-spacing:.14em; text-transform:uppercase; margin:0; color:var(--c); }
/* a frame: a hairline all round and brighter corner brackets, drawn with gradients (no extra elements) */
.frame, .btn, .input, .card { --k:12px; --w:2px; position:relative; border:1px solid hsla(180,89%,53%,.28);
  background:
    linear-gradient(var(--c),var(--c)) 0 0/var(--k) var(--w) no-repeat, linear-gradient(var(--c),var(--c)) 0 0/var(--w) var(--k) no-repeat,
    linear-gradient(var(--c),var(--c)) 100% 0/var(--k) var(--w) no-repeat, linear-gradient(var(--c),var(--c)) 100% 0/var(--w) var(--k) no-repeat,
    linear-gradient(var(--c),var(--c)) 0 100%/var(--k) var(--w) no-repeat, linear-gradient(var(--c),var(--c)) 0 100%/var(--w) var(--k) no-repeat,
    linear-gradient(var(--c),var(--c)) 100% 100%/var(--k) var(--w) no-repeat, linear-gradient(var(--c),var(--c)) 100% 100%/var(--w) var(--k) no-repeat,
    hsla(180,69%,44%,.07); }
.btn { display:inline-flex; align-items:center; justify-content:center; height:44px; padding:0 28px; color:var(--c); font:600 14px/1 var(--font); letter-spacing:.18em; text-transform:uppercase; cursor:pointer; box-shadow:0 0 14px hsla(180,90%,53%,.18); transition:box-shadow .2s, background-color .2s; }
.btn:hover { box-shadow:0 0 24px hsla(180,90%,53%,.45); color:#fff; }
.btn-primary { color:var(--bg); background:
    linear-gradient(#fff,#fff) 0 0/12px 2px no-repeat, linear-gradient(#fff,#fff) 0 0/2px 12px no-repeat, linear-gradient(#fff,#fff) 100% 100%/12px 2px no-repeat, linear-gradient(#fff,#fff) 100% 100%/2px 12px no-repeat, var(--c); font-weight:700; }
.btn-primary:hover { color:var(--bg); }
.btn-secondary { color:var(--y); border-color:hsla(60,90%,48%,.35); background:linear-gradient(var(--y),var(--y)) 0 0/12px 2px no-repeat, linear-gradient(var(--y),var(--y)) 0 0/2px 12px no-repeat, linear-gradient(var(--y),var(--y)) 100% 100%/12px 2px no-repeat, linear-gradient(var(--y),var(--y)) 100% 100%/2px 12px no-repeat, hsla(60,70%,48%,.07); box-shadow:0 0 14px hsla(60,90%,48%,.15); }
.btn-ghost { border-color:transparent; background:none; box-shadow:none; color:var(--c-main); }
.label { display:block; font:600 12px/1 var(--font); letter-spacing:.2em; text-transform:uppercase; color:var(--c-main); margin-bottom:8px; }
.input { box-sizing:border-box; width:100%; height:42px; padding:0 14px; color:var(--c-text); font:400 14px/1 var(--mono); outline:none; }
.input:focus { box-shadow:0 0 16px hsla(180,90%,53%,.4); border-color:var(--c); }
.card { padding:22px; box-shadow:0 0 30px hsla(180,90%,53%,.08); }
.card-title { font:600 14px/1.3 var(--font); letter-spacing:.16em; text-transform:uppercase; color:var(--c); margin:0 0 16px; }
.badge { display:inline-flex; align-items:center; height:22px; padding:0 10px; border:1px solid hsla(60,90%,48%,.6); color:var(--y); font:600 11px/1 var(--font); letter-spacing:.2em; text-transform:uppercase; clip-path:polygon(0 0,calc(100% - 6px) 0,100% 6px,100% 100%,6px 100%,0 calc(100% - 6px)); }
.tabs { display:flex; gap:20px; border-bottom:1px solid hsla(180,89%,53%,.25); } .tab { padding:10px 0; color:var(--c-low); font:600 12px/1 var(--font); letter-spacing:.2em; text-transform:uppercase; } .tab[aria-selected="true"] { color:var(--c); border-bottom:2px solid var(--c); text-shadow:0 0 8px hsla(180,90%,60%,.7); }
.stat .n { font:300 34px/1 var(--font); color:var(--c); text-shadow:0 0 10px hsla(180,90%,60%,.6); } .stat .t { font:600 11px/1.2 var(--font); letter-spacing:.2em; text-transform:uppercase; color:var(--c-low); }
```

## Do's and Don'ts

### Do

- Use the near-black teal background and cyan for lines, frames and key text.
- Frame every container with a hairline and brighter corner brackets (or cut corners).
- Set labels and headings in UPPERCASE with wide letter-spacing.
- Add glow (box-shadow / text-shadow in the primary colour) to active and hovered things.
- Reveal things in sequence: frame first, then text, then content.

### Don't

- Do not round corners or use soft, grey drop shadows.
- Do not use more than one accent besides the cyan; yellow is for warnings and secondary actions only.
- Do not set long paragraphs in glowing or uppercase text.
- Do not use pure white backgrounds or light themes.
- Do not animate everything at once or ignore reduced-motion.

## Usage

Standalone: the CSS here draws frames with gradients, so it needs no library; add Titillium Web and Source Code Pro from Google Fonts. With the real framework: `npm i @arwes/react` (React 18) or the vanilla `arwes` package for frames, animated text, backgrounds and bleeps. The project is no longer maintained but works.

## Source

- Project: https://github.com/arwes/arwes
- Licence: MIT
- By: Romel Perez
- This document is a summary written for Zenith from the project's own sources; tokens are the real values of the project's default theme.
