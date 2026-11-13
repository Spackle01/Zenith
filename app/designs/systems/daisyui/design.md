---
version: 1
name: daisyUI
description: "Semantic component classes and 35 ready themes: one class name per component and every colour named by its role."
kind: Tailwind CSS component classes
scheme: 35 themes
source: https://github.com/saadeghi/daisyui
license: MIT
credit: Pouya Saadeghi
colors:
  base-100: oklch(100% 0 0)
  base-200: oklch(98% 0 0)
  base-300: oklch(95% 0 0)
  base-content: oklch(21% 0.006 285.885)
  primary: oklch(45% 0.24 277.023)
  primary-content: oklch(93% 0.034 272.788)
  secondary: oklch(65% 0.241 354.308)
  accent: oklch(77% 0.152 181.912)
  neutral: oklch(14% 0.005 285.823)
  info: oklch(74% 0.16 232.661)
  success: oklch(76% 0.177 163.223)
  warning: oklch(82% 0.189 84.429)
  error: oklch(71% 0.194 13.428)
typography:
  body:
    fontFamily: ui-sans-serif, system-ui, sans-serif
    fontSize: 16px
    fontWeight: 400
    lineHeight: "1.5"
  btn:
    fontFamily: inherit
    fontSize: 14px
    fontWeight: 600
    lineHeight: "1"
  badge:
    fontFamily: inherit
    fontSize: 12px
    fontWeight: 400
    lineHeight: "1"
  h1:
    fontFamily: inherit
    fontSize: 48px
    fontWeight: 900
    lineHeight: "1"
  h2:
    fontFamily: inherit
    fontSize: 30px
    fontWeight: 700
    lineHeight: 36px
rounded:
  selector: 0.5rem
  field: 0.25rem
  box: 0.5rem
spacing:
  size-selector: 0.25rem
  size-field: 0.25rem
  border: 1px
  depth: "1"
shadows:
  card: 0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)
---

# daisyUI

## Overview

daisyUI is a Tailwind CSS plugin that gives every component a single semantic class (btn, card, badge, navbar, hero, stats, menu, modal) and names every colour by its role instead of its hue. Because the whole interface only refers to roles (primary, base-100, base-content ...), switching `data-theme` re-skins the entire page. It ships 35 themes, from the crisp default `light` to `cupcake`, `retro`, `cyberpunk`, `synthwave`, `nord` and `dracula`.

## Colors

Roles, not hues. Surfaces: `base-100` (page and cards), `base-200`, `base-300` (stepped greys), text `base-content`. Brand: `primary`, `secondary`, `accent`, `neutral`, each with a matching `-content` colour for text on top of it. Status: `info`, `success`, `warning`, `error` (also with `-content`). Default `light` theme: base-100 oklch(100% 0 0), primary oklch(45% .24 277) (indigo), secondary oklch(65% .241 354) (pink), accent oklch(77% .152 182) (teal), neutral oklch(14% .005 286). Always put text on a coloured surface in its `-content` colour.

## Typography

daisyUI does not set a typeface: it inherits the page font (system sans by default). Buttons are 14px / weight 600; badges 14px (small 12px); card titles 18-20px bold; hero titles up to 48px weight 900. Use `text-base-content` for text and 60-70% opacity of it for secondary text.

## Layout

Everything is sized by two variables: `--size-field` (0.25rem) times 10 gives the 2.5rem (40px) control height; `--size-selector` does the same for checkboxes, toggles and badges. Cards use 1.5rem (24px) padding; gaps are 0.5rem to 1.5rem. Sizes come in xs, sm, md (default), lg, xl modifiers (btn-sm, input-lg).

## Depth and shape

Three radius variables per theme: `--radius-box` (cards, modals, alerts: 0.5rem), `--radius-field` (buttons, inputs: 0.25rem) and `--radius-selector` (checkboxes, toggles, badges: 0.5rem). `--border` is the border width (1px; 2px in cupcake) and `--depth` (0 or 1) switches the subtle inner highlight and drop shadow on buttons and cards. `--noise` adds a grain. Themes like cyberpunk set every radius to 0.

## Motion

Short transitions (about 200ms) on colour and background; buttons shift 1px down when pressed; modals, drawers and dropdowns use the platform `open` state. Animated extras (loading spinners, skeleton, swap, countdown) are class-based.

## Components

The CSS below defines each component with these class names. Put it in the page and use the markup as shown; change the tokens, not the structure.

### Markup

#### Button

```html
<button class="btn btn-primary">Get started</button>
<button class="btn btn-secondary">See themes</button>
<button class="btn btn-ghost">Cancel</button>
```

#### Text input

```html
<label class="label" for="f1">Project name</label>
<input id="f1" class="input" placeholder="my-site">
```

#### Card

```html
<div class="card">
  <h3 class="card-title">Pick a theme</h3>
  <p>Short supporting text for the card.</p>
  <button class="btn btn-primary">Get started</button>
</div>
```

#### Badge

```html
<span class="badge">v5 · Tailwind 4</span>
```

#### Tabs

```html
<div class="tabs" role="tablist">
  <button class="tab" role="tab" aria-selected="true">light</button>
  <button class="tab" role="tab" aria-selected="false">dark</button>
  <button class="tab" role="tab" aria-selected="false">cupcake</button>
</div>
```

#### Stat

```html
<div class="stat"><div class="n">1.4M</div><div class="t">Downloads</div></div>
```

### Component CSS

```css
.tab { background: none; border: 0; margin: 0; cursor: pointer; font: inherit; color: inherit; }
:root { --b1:oklch(100% 0 0); --b2:oklch(98% 0 0); --b3:oklch(95% 0 0); --bc:oklch(21% 0.006 285.885); --p:oklch(45% 0.24 277.023); --pc:oklch(93% 0.034 272.788); --s:oklch(65% 0.241 354.308); --sc:oklch(94% 0.028 342.258); --a:oklch(77% 0.152 181.912); --ac:oklch(38% 0.063 188.416); --n:oklch(14% 0.005 285.823); --nc:oklch(92% 0.004 286.32);
  --info:oklch(74% 0.16 232.661); --success:oklch(76% 0.177 163.223); --warning:oklch(82% 0.189 84.429); --error:oklch(71% 0.194 13.428); --r-box:.5rem; --r-field:.25rem; --r-selector:.5rem; --font:ui-sans-serif,system-ui,sans-serif; }
body { margin:0; background:var(--b1); color:var(--bc); font:400 16px/1.5 var(--font); }
h1 { font:900 48px/1 var(--font); margin:0; } h2 { font:700 30px/36px var(--font); margin:0; } h3 { font:700 18px/28px var(--font); margin:0; }
.btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; height:40px; padding:0 16px; border:1px solid color-mix(in oklab,var(--bc) 10%,transparent); border-radius:var(--r-field); background:var(--b2); color:var(--bc); font:600 14px/1 var(--font); cursor:pointer; box-shadow:0 .5px 0 0 rgb(255 255 255 / .2) inset, 0 3px 2px -2px color-mix(in oklab,var(--bc) 20%,transparent); }
.btn:hover { background:var(--b3); } .btn:active { transform:translateY(1px); }
.btn-primary { background:var(--p); color:var(--pc); border-color:color-mix(in oklab,var(--p) 80%,#000); box-shadow:0 .5px 0 0 rgb(255 255 255 / .2) inset, 0 3px 2px -2px color-mix(in oklab,var(--p) 60%,transparent); } .btn-primary:hover { background:color-mix(in oklab,var(--p) 90%,#000); }
.btn-secondary { background:var(--s); color:var(--sc); border-color:color-mix(in oklab,var(--s) 80%,#000); }
.btn-ghost { background:transparent; border-color:transparent; box-shadow:none; } .btn-ghost:hover { background:color-mix(in oklab,var(--bc) 10%,transparent); }
.btn:focus-visible { outline:2px solid var(--bc); outline-offset:2px; }
.label { display:block; font:400 14px/20px var(--font); margin-bottom:6px; color:color-mix(in oklab,var(--bc) 70%,transparent); }
.input { box-sizing:border-box; width:100%; height:40px; padding:0 12px; border:1px solid color-mix(in oklab,var(--bc) 20%,transparent); border-radius:var(--r-field); background:var(--b1); font:400 14px/1 var(--font); color:var(--bc); outline:none; }
.input:focus { outline:2px solid color-mix(in oklab,var(--bc) 40%,transparent); outline-offset:2px; border-color:var(--bc); }
.card { background:var(--b1); border:1px solid var(--b3); border-radius:var(--r-box); padding:24px; box-shadow:0 1px 3px 0 rgb(0 0 0 / .1), 0 1px 2px -1px rgb(0 0 0 / .1); }
.card-title { font:700 18px/28px var(--font); margin:0 0 12px; }
.badge { display:inline-flex; align-items:center; height:24px; padding:0 8px; border-radius:var(--r-selector); background:var(--p); color:var(--pc); font:400 14px/1 var(--font); }
.tabs { display:inline-flex; padding:4px; gap:2px; background:var(--b2); border-radius:var(--r-field); } .tab { padding:6px 14px; border-radius:var(--r-field); font:500 14px/1 var(--font); color:color-mix(in oklab,var(--bc) 60%,transparent); } .tab[aria-selected="true"] { background:var(--b1); color:var(--bc); box-shadow:0 1px 2px rgb(0 0 0 / .1); }
.stat .n { font:800 30px/36px var(--font); } .stat .t { font:400 12px/16px var(--font); color:color-mix(in oklab,var(--bc) 60%,transparent); }
```

## Do's and Don'ts

### Do

- Use the role colours (primary, secondary, accent, base-100/200/300) and never hard-coded hex values.
- Put text on coloured surfaces in the matching `-content` colour (primary with primary-content).
- Pick one theme for the page and set it once on the html element: `<html data-theme="light">`.
- Use one class per component, with size and colour modifiers: `btn btn-primary btn-sm`.
- Keep controls at the default 40px height and let `--size-field` scale them.

### Don't

- Do not mix hard-coded colours with theme colours; the page will not switch themes.
- Do not stack many accent colours in one view; one primary and at most one secondary.
- Do not override radius per component; change the theme variables instead.
- Do not write long utility lists where a component class exists.
- Do not use `primary-content` text on a base-100 background.

## Themes at a glance

The theme variables of a few of the 35 themes (base-100, base-content, primary, secondary, accent, radius-box, border, depth):

```text
light      #fff / dark ink / indigo, pink, teal / 0.5rem / 1px / depth 1
dark       slate #1d232a / light ink / violet, pink, teal / 0.5rem / 1px / depth 1
cupcake    cream #faf7f5 / plum ink / teal, pink, peach / 1rem / 2px / depth 1 (very round)
retro      sand #e4d8b4 / brown ink / coral, mint, amber / 0.5rem / 1px / depth 0
cyberpunk  yellow #fff248 / black ink / pink, cyan, purple / 0 radius / 1px / depth 0
synthwave  night #1a103d / lilac ink / hot pink, sky, orange / 1rem / 1px / depth 0
nord       frost #eceff4 / slate ink / steel blue, ice, cyan / 0.5rem / 1px / depth 0
dracula    #282a36 / off-white ink / pink, purple, orange / 1rem / 1px / depth 0
```

## Usage

Standalone: copy the CSS here (it reproduces the light theme with plain CSS variables). With the real library: `<link href="https://cdn.jsdelivr.net/npm/daisyui@5" rel="stylesheet">` and `<script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4"></script>` (needs a network); or `npm i -D daisyui` in a Tailwind 4 project and `@plugin "daisyui";`.

## Source

- Project: https://github.com/saadeghi/daisyui
- Licence: MIT
- By: Pouya Saadeghi
- This document is a summary written for Zenith from the project's own sources; tokens are the real values of the project's default theme.
