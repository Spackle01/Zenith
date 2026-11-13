---
version: 1
name: Mantine
description: "A friendly, complete component library: blue filled buttons, 8px radius, generous spacing and a calm grey scale."
kind: React component library
scheme: light and dark
source: https://github.com/mantinedev/mantine
license: MIT
credit: Vitaly Rtishchev and contributors
colors:
  white: "#ffffff"
  gray-0: "#f8f9fa"
  gray-2: "#e9ecef"
  gray-4: "#ced4da"
  gray-6: "#868e96"
  gray-9: "#212529"
  blue-0: "#e7f5ff"
  blue-6: "#228be6"
  blue-7: "#1c7ed6"
  red-6: "#fa5252"
  green-6: "#40c057"
  yellow-6: "#fab005"
  violet-6: "#7950f2"
  dark-7: "#242424"
  dark-9: "#141414"
typography:
  body:
    fontFamily: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif
    fontSize: 16px
    fontWeight: 400
    lineHeight: "1.55"
  h1:
    fontFamily: inherit
    fontSize: 34px
    fontWeight: 700
    lineHeight: "1.3"
  h2:
    fontFamily: inherit
    fontSize: 26px
    fontWeight: 700
    lineHeight: "1.35"
  h3:
    fontFamily: inherit
    fontSize: 22px
    fontWeight: 700
    lineHeight: "1.4"
  h4:
    fontFamily: inherit
    fontSize: 18px
    fontWeight: 700
    lineHeight: "1.45"
  small:
    fontFamily: inherit
    fontSize: 14px
    fontWeight: 400
    lineHeight: "1.45"
  xs:
    fontFamily: inherit
    fontSize: 12px
    fontWeight: 400
    lineHeight: "1.4"
rounded:
  xs: 2px
  sm: 4px
  md: 8px
  lg: 16px
  xl: 32px
spacing:
  xs: 10px
  sm: 12px
  md: 16px
  lg: 20px
  xl: 32px
shadows:
  xs: 0 1px 3px rgba(0,0,0,.05), 0 1px 2px rgba(0,0,0,.1)
  sm: 0 1px 3px rgba(0,0,0,.05), 0 10px 15px -5px rgba(0,0,0,.05), 0 7px 7px -5px rgba(0,0,0,.04)
  md: 0 1px 3px rgba(0,0,0,.05), 0 20px 25px -5px rgba(0,0,0,.05), 0 10px 10px -5px rgba(0,0,0,.04)
---

# Mantine

## Overview

Mantine is a complete React component library with a friendly, neutral look. Its defaults are a blue primary colour, an 8px radius, a 16px body and a grey scale that runs from #f8f9fa to #212529. Everything is driven by a theme (colours with ten shades each, spacing and radius sizes xs to xl, fixed font sizes), so a page built from these tokens feels consistent without any custom design work.

## Colors

Every colour has ten shades (0 lightest to 9 darkest). The primary is blue: shade 6 (#228be6) in light mode, 8 in dark. Filled buttons use shade 6 with 7 on hover; "light" variants use shade 0 as background and shade 7 as text. Greys: gray-0 #f8f9fa page, gray-2 #e9ecef, gray-3 #dee2e6 borders, gray-4 #ced4da input borders, gray-6 #868e96 dimmed text, gray-9 #212529 text. Status: red-6 #fa5252, green-6 #40c057, yellow-6 #fab005, violet-6 #7950f2, teal-6 #12b886, orange-6 #fd7e14. Dark mode: body #242424 (dark-7), cards #2e2e2e (dark-6), text #c9c9c9.

## Typography

The system sans stack (-apple-system, Segoe UI, Roboto, Helvetica) and system monospace. Sizes are fixed: xs 12, sm 14, md 16, lg 18, xl 20px; line heights 1.4 to 1.65. Headings are 700: h1 34px/1.3, h2 26px/1.35, h3 22px/1.4, h4 18px/1.45. Medium weight is 600 (buttons), regular 400, bold 700.

## Layout

Spacing sizes: xs 10, sm 12, md 16, lg 20, xl 32px; use md (16px) inside cards and between fields. Controls are 30 / 36 / 42px tall (sm / md / lg); the default md is 36px. Breakpoints are 36, 48, 62, 75, 88em.

## Depth and shape

Default radius is md = 8px; sizes xs 2, sm 4, md 8, lg 16, xl 32 (badges and pills use xl). Cards and papers are white with a 1px #dee2e6 border and the `sm` shadow: `0 1px 3px rgba(0,0,0,.05), 0 10px 15px -5px rgba(0,0,0,.05), 0 7px 7px -5px rgba(0,0,0,.04)`. Modals and popovers use the `md` / `xl` shadows.

## Motion

Quick and plain: 100-200ms colour and transform transitions; buttons press down 1px on click; popovers fade and slide a few pixels.

## Components

The CSS below defines each component with these class names. Put it in the page and use the markup as shown; change the tokens, not the structure.

### Markup

#### Button

```html
<button class="btn btn-primary">Get started</button>
<button class="btn btn-secondary">Explore components</button>
<button class="btn btn-ghost">Cancel</button>
```

#### Text input

```html
<label class="label" for="f1">Workspace name</label>
<input id="f1" class="input" placeholder="Acme Inc.">
```

#### Card

```html
<div class="card">
  <h3 class="card-title">Create a workspace</h3>
  <p>Short supporting text for the card.</p>
  <button class="btn btn-primary">Get started</button>
</div>
```

#### Badge

```html
<span class="badge">New</span>
```

#### Tabs

```html
<div class="tabs" role="tablist">
  <button class="tab" role="tab" aria-selected="true">General</button>
  <button class="tab" role="tab" aria-selected="false">Members</button>
  <button class="tab" role="tab" aria-selected="false">Billing</button>
</div>
```

#### Stat

```html
<div class="stat"><div class="n">8,204</div><div class="t">Active users</div></div>
```

### Component CSS

```css
.tab { background: none; border: 0; margin: 0; cursor: pointer; font: inherit; color: inherit; }
:root { --bg:#fff; --text:#000; --dimmed:#868e96; --border:#dee2e6; --input-border:#ced4da; --body:#f8f9fa; --primary:#228be6; --primary-hover:#1c7ed6; --primary-light:#e7f5ff; --primary-light-color:#1c7ed6; --radius:8px;
  --font:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; --shadow-sm:0 1px 3px rgba(0,0,0,.05),0 10px 15px -5px rgba(0,0,0,.05),0 7px 7px -5px rgba(0,0,0,.04); }
body { margin:0; background:var(--bg); color:#212529; font:400 16px/1.55 var(--font); }
h1 { font:700 34px/1.3 var(--font); margin:0; } h2 { font:700 26px/1.35 var(--font); margin:0; } h3 { font:700 18px/1.45 var(--font); margin:0; }
.btn { display:inline-flex; align-items:center; justify-content:center; height:36px; padding:0 18px; border:1px solid transparent; border-radius:var(--radius); background:var(--primary); color:#fff; font:600 14px/1 var(--font); cursor:pointer; transition:background 100ms; }
.btn:hover { background:var(--primary-hover); } .btn:active { transform:translateY(1px); }
.btn-primary { }
.btn-secondary { background:var(--primary-light); color:var(--primary-light-color); } .btn-secondary:hover { background:#d0ebff; }
.btn-ghost { background:transparent; color:var(--primary-light-color); } .btn-ghost:hover { background:var(--primary-light); }
.btn:focus-visible { outline:2px solid #339af0; outline-offset:2px; }
.label { display:block; font:500 14px/1.55 var(--font); margin-bottom:4px; color:#212529; }
.input { box-sizing:border-box; width:100%; height:36px; padding:0 12px; border:1px solid var(--input-border); border-radius:var(--radius); background:#fff; font:400 14px/1.55 var(--font); color:#000; outline:none; }
.input:focus { border-color:var(--primary); }
.card { background:#fff; border:1px solid var(--border); border-radius:var(--radius); padding:16px; box-shadow:var(--shadow-sm); }
.card-title { font:600 16px/1.45 var(--font); margin:0 0 12px; }
.badge { display:inline-flex; align-items:center; height:20px; padding:0 8px; border-radius:32px; background:var(--primary-light); color:var(--primary-light-color); font:700 11px/1 var(--font); text-transform:uppercase; letter-spacing:.3px; }
.tabs { display:flex; gap:0; border-bottom:2px solid var(--border); } .tab { padding:10px 16px; color:#495057; font:400 14px/1.55 var(--font); border-bottom:2px solid transparent; margin-bottom:-2px; } .tab[aria-selected="true"] { color:var(--primary); border-bottom-color:var(--primary); }
.stat .n { font:700 26px/1.35 var(--font); } .stat .t { color:var(--dimmed); font:400 12px/1.4 var(--font); }
```

## Do's and Don'ts

### Do

- Use the primary blue (shade 6) for filled buttons and the light variant for secondary actions.
- Keep an 8px radius on controls and cards; use the xl radius only for badges and pills.
- Space with the named sizes (10, 12, 16, 20, 32) rather than arbitrary pixels.
- Use the grey scale for text: gray-9 body, gray-6 dimmed, gray-4 for input borders.
- Give inputs a visible label above them and use the 36px control height.

### Don't

- Do not invent new blues; use the ten-shade scale.
- Do not set headings below 700 weight or text below 14px.
- Do not use heavy shadows on cards; the sm shadow is the maximum for resting surfaces.
- Do not mix several radii in one component.
- Do not use pure black for body text; use #212529.

## Usage

Standalone: copy the tokens and CSS from this document; it uses system fonts, so nothing to load. With npm: `@mantine/core` and `@mantine/core/styles.css` in a React app.

## Source

- Project: https://github.com/mantinedev/mantine
- Licence: MIT
- By: Vitaly Rtishchev and contributors
- This document is a summary written for Zenith from the project's own sources; tokens are the real values of the project's default theme.
