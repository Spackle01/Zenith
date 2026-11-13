---
version: 1
name: shadcn/ui
description: "Neutral, quiet and crisp: near-black on white, hairline borders, 10px radius and a 3px focus ring. The look of modern SaaS."
kind: Copy-paste components (Tailwind)
scheme: light and dark
source: https://github.com/shadcn-ui/ui
license: MIT
credit: shadcn
colors:
  background: oklch(1 0 0)
  foreground: oklch(0.145 0 0)
  card: oklch(1 0 0)
  primary: oklch(0.205 0 0)
  primary-foreground: oklch(0.985 0 0)
  secondary: oklch(0.97 0 0)
  muted: oklch(0.97 0 0)
  muted-foreground: oklch(0.556 0 0)
  accent: oklch(0.97 0 0)
  border: oklch(0.922 0 0)
  input: oklch(0.922 0 0)
  ring: oklch(0.708 0 0)
  destructive: oklch(0.577 0.245 27.325)
  dark-background: oklch(0.145 0 0)
  dark-card: oklch(0.205 0 0)
  dark-border: oklch(1 0 0 / 10%)
typography:
  body:
    fontFamily: Geist, Inter, ui-sans-serif, system-ui, sans-serif
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
  h1:
    fontFamily: inherit
    fontSize: 36px
    fontWeight: 800
    lineHeight: 40px
    letterSpacing: -0.025em
  h2:
    fontFamily: inherit
    fontSize: 30px
    fontWeight: 600
    lineHeight: 36px
    letterSpacing: -0.025em
  h3:
    fontFamily: inherit
    fontSize: 24px
    fontWeight: 600
    lineHeight: 32px
    letterSpacing: -0.025em
  lead:
    fontFamily: inherit
    fontSize: 20px
    fontWeight: 400
    lineHeight: 28px
  small:
    fontFamily: inherit
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
  code:
    fontFamily: Geist Mono, ui-monospace, SFMono-Regular, Menlo, monospace
    fontSize: 13px
    fontWeight: 400
    lineHeight: 20px
rounded:
  sm: 6px
  md: 8px
  lg: 10px
  xl: 14px
  full: 9999px
spacing:
  "1": 4px
  "2": 8px
  "3": 12px
  "4": 16px
  "6": 24px
  "8": 32px
shadows:
  xs: 0 1px 2px 0 rgb(0 0 0 / 0.05)
  sm: 0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)
  ring: 0 0 0 3px oklch(0.708 0 0 / 0.5)
---

# shadcn/ui

## Overview

shadcn/ui is not a library you install but a set of well-made components you copy into your project and own, built on Radix UI primitives and Tailwind CSS. Its look has become the default of modern SaaS: white or near-black surfaces, almost-black primary buttons, 1px hairline borders in a light grey, a 10px base radius, tight tracking on headings, and a 3px translucent focus ring. Everything is driven by a handful of CSS variables.

## Colors

Semantic variables in OKLCH. Light: background oklch(1 0 0) (white), foreground oklch(.145 0 0) (near black), primary oklch(.205 0 0) with primary-foreground oklch(.985 0 0), secondary / muted / accent oklch(.97 0 0), muted-foreground oklch(.556 0 0), border and input oklch(.922 0 0), ring oklch(.708 0 0), destructive oklch(.577 .245 27.325). Dark: background oklch(.145 0 0), card oklch(.205 0 0), primary oklch(.922 0 0), borders oklch(1 0 0 / 10%), inputs oklch(1 0 0 / 15%). There is no accent hue: colour comes from content, charts (five blues by default) and destructive red.

## Typography

Geist (or Inter / the system sans) at 14px for UI text, weight 400 to 500. Headings are 600 to 800 with tight tracking (-0.025em): h1 36px (4xl: 800), h2 30px (600, with a bottom border), h3 24px, lead text 20px in muted-foreground, small 12-14px at weight 500. Code uses Geist Mono / system mono at 13px on a muted background.

## Layout

Tailwind spacing (4px unit): controls are h-9 (36px, `h-8` small, `h-10` large), px-4 for buttons, px-3 for inputs; cards have p-6 (24px) with gap-6; sections breathe with 32-64px. Content is centred in a container of about 1280px.

## Depth and shape

Base radius `--radius: 0.625rem` (10px): buttons and inputs use radius - 2px (8px), cards radius + 4px (14px), badges and avatars are full pills. Depth is minimal: cards get `shadow-sm`, inputs `shadow-xs`, popovers `shadow-md`; borders do most of the work. Focus is `border-ring` plus a 3px ring at 50% opacity.

## Motion

Subtle and fast: `transition-all` at 150ms; popovers and dialogs fade and zoom from 95% (animate-in); accordions slide at 200ms. No bounce, no parallax.

## Components

The CSS below defines each component with these class names. Put it in the page and use the markup as shown; change the tokens, not the structure.

### Markup

#### Button

```html
<button class="btn btn-primary">Get started</button>
<button class="btn btn-secondary">Browse components</button>
<button class="btn btn-ghost">Cancel</button>
```

#### Input

```html
<label class="label" for="f1">Project name</label>
<input id="f1" class="input" placeholder="my-app">
```

#### Card

```html
<div class="card">
  <h3 class="card-title">Create project</h3>
  <p>Short supporting text for the card.</p>
  <button class="btn btn-primary">Get started</button>
</div>
```

#### Badge

```html
<span class="badge">New · v4</span>
```

#### Tabs

```html
<div class="tabs" role="tablist">
  <button class="tab" role="tab" aria-selected="true">Account</button>
  <button class="tab" role="tab" aria-selected="false">Password</button>
  <button class="tab" role="tab" aria-selected="false">Team</button>
</div>
```

#### Stat

```html
<div class="stat"><div class="n">$45,231</div><div class="t">Total revenue</div></div>
```

### Component CSS

```css
.tab { background: none; border: 0; margin: 0; cursor: pointer; font: inherit; color: inherit; }
:root { --background:oklch(1 0 0); --foreground:oklch(.145 0 0); --card:oklch(1 0 0); --primary:oklch(.205 0 0); --primary-foreground:oklch(.985 0 0); --secondary:oklch(.97 0 0); --muted-foreground:oklch(.556 0 0); --accent:oklch(.97 0 0);
  --border:oklch(.922 0 0); --input:oklch(.922 0 0); --ring:oklch(.708 0 0); --destructive:oklch(.577 .245 27.325); --radius:.625rem; --font:Geist,Inter,ui-sans-serif,system-ui,sans-serif; }
body { margin:0; background:var(--background); color:var(--foreground); font:400 14px/20px var(--font); }
h1 { font:800 36px/40px var(--font); letter-spacing:-.025em; margin:0; } h2 { font:600 30px/36px var(--font); letter-spacing:-.025em; margin:0; } h3 { font:600 16px/24px var(--font); margin:0; }
.btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; height:36px; padding:0 16px; border:1px solid transparent; border-radius:calc(var(--radius) - 2px); background:var(--primary); color:var(--primary-foreground); font:500 14px/20px var(--font); cursor:pointer; transition:all .15s; }
.btn:hover { background:color-mix(in oklab, var(--primary) 90%, transparent); }
.btn-primary { }
.btn-secondary { background:var(--secondary); color:var(--foreground); } .btn-secondary:hover { background:color-mix(in oklab, var(--secondary) 80%, transparent); }
.btn-ghost { background:transparent; color:var(--foreground); } .btn-ghost:hover { background:var(--accent); }
.btn:focus-visible { outline:none; border-color:var(--ring); box-shadow:0 0 0 3px color-mix(in oklab, var(--ring) 50%, transparent); }
.label { display:block; font:500 14px/14px var(--font); margin-bottom:8px; }
.input { box-sizing:border-box; width:100%; height:36px; padding:4px 12px; border:1px solid var(--input); border-radius:calc(var(--radius) - 2px); background:transparent; font:400 14px/20px var(--font); color:var(--foreground); box-shadow:0 1px 2px 0 rgb(0 0 0 / .05); outline:none; }
.input:focus { border-color:var(--ring); box-shadow:0 0 0 3px color-mix(in oklab, var(--ring) 50%, transparent); }
.card { background:var(--card); color:var(--foreground); border:1px solid var(--border); border-radius:calc(var(--radius) + 4px); padding:24px; box-shadow:0 1px 3px 0 rgb(0 0 0 / .1), 0 1px 2px -1px rgb(0 0 0 / .1); }
.card-title { font:600 16px/16px var(--font); margin:0 0 16px; }
.badge { display:inline-flex; align-items:center; padding:2px 8px; border-radius:9999px; background:var(--primary); color:var(--primary-foreground); font:500 12px/16px var(--font); }
.tabs { display:inline-flex; padding:3px; gap:2px; border-radius:calc(var(--radius) - 2px); background:var(--secondary); } .tab { padding:4px 12px; border-radius:calc(var(--radius) - 4px); font:500 14px/20px var(--font); color:var(--muted-foreground); } .tab[aria-selected="true"] { background:var(--background); color:var(--foreground); box-shadow:0 1px 2px 0 rgb(0 0 0 / .05); }
.stat .n { font:600 24px/32px var(--font); letter-spacing:-.025em; } .stat .t { color:var(--muted-foreground); font:400 12px/16px var(--font); }
```

## Do's and Don'ts

### Do

- Use the semantic variables (background, foreground, primary, muted, border) and never raw hex values.
- Keep surfaces white or near-black with 1px hairline borders; let content provide the colour.
- Use h-9 controls, 14px text, 8px radius, and a 3px translucent focus ring.
- Give headings tight tracking (-0.025em) and weight 600 to 800.
- Group related controls in a card (p-6, gap-6, rounded-xl, shadow-sm).

### Don't

- Do not add a brand colour to buttons; the primary button is near-black (or near-white in dark mode).
- Do not use heavy shadows, gradients or thick borders.
- Do not mix radii: derive them from --radius.
- Do not use pure black (#000) on pure white; use the .145 / .985 pair.
- Do not remove the focus ring.

## Usage

Standalone: copy the variables and CSS here (OKLCH works in current Chromium and Safari); fonts: Inter or Geist from Google Fonts. In a Tailwind project: `npx shadcn@latest init`, then `npx shadcn@latest add button card input`.

## Source

- Project: https://github.com/shadcn-ui/ui
- Licence: MIT
- By: shadcn
- This document is a summary written for Zenith from the project's own sources; tokens are the real values of the project's default theme.
