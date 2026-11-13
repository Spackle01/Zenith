---
version: 1
name: Zag
description: "Behaviour without a look: dialogs, menus, tabs, comboboxes and 47 more as state machines. You style them with data attributes."
kind: State machines for accessible components
scheme: unstyled
source: https://github.com/chakra-ui/zag
license: MIT
credit: Chakra UI team
colors:
  background: "#ffffff"
  foreground: "#18181b"
  muted: "#71717a"
  surface: "#f4f4f5"
  border: "#e4e4e7"
  accent: "#2563eb"
  accent-foreground: "#ffffff"
  ring: "#93c5fd"
  danger: "#dc2626"
typography:
  body:
    fontFamily: Inter, ui-sans-serif, system-ui, sans-serif
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
  label:
    fontFamily: inherit
    fontSize: 13px
    fontWeight: 500
    lineHeight: 16px
  heading:
    fontFamily: inherit
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.02em
rounded:
  sm: 4px
  md: 6px
  lg: 10px
  full: 9999px
spacing:
  "1": 4px
  "2": 8px
  "3": 12px
  "4": 16px
  "6": 24px
shadows:
  popover: 0 8px 24px rgb(0 0 0 / 0.12), 0 0 0 1px rgb(0 0 0 / 0.06)
---

# Zag

## Overview

Zag is not a visual design system: it is the behaviour of 51 components (accordion, dialog, menu, combobox, select, tabs, tooltip, date-picker, slider, toast, tour ...) written as finite state machines, with keyboard navigation, focus management and ARIA done to the WAI-ARIA practices. It renders nothing. Every element is yours, and Zag only tells you which attributes it needs: a `data-scope` (the component), a `data-part` (the element inside it) and state attributes such as `data-state="open"`, `data-highlighted`, `data-selected`, `data-disabled`, `data-focus`. In Zenith use it as a contract for accessible, interactive components and pair it with a visual system for the look.

## Colors

Zag has no palette. Use the colours of the visual system you pair it with. The recipes in this document use a neutral zinc palette with one blue accent: background #ffffff, foreground #18181b, muted text #71717a, surface #f4f4f5, border #e4e4e7, accent #2563eb with ring #93c5fd.

## Typography

None of its own. The recipes use Inter (or system-ui) at 14px for UI text with weight 500 for triggers and tabs.

## Layout

Zag defines structure, not spacing. Each machine has an anatomy of parts (for a dialog: trigger, backdrop, positioner, content, title, description, close-trigger). Wrap them in your own layout; overlays are positioned with the `positioner` part.

## Depth and shape

Yours to choose. The recipes use 6px radius on controls, 10px on popovers and dialogs, and one soft shadow for floating parts: `0 8px 24px rgb(0 0 0 / .12), 0 0 0 1px rgb(0 0 0 / .06)`.

## Motion

Zag exposes open / closed as `data-state`, so animations are plain CSS: animate on `[data-state="open"]` and `[data-state="closed"]` (fade and 4-8px slide, 150-200ms). Respect prefers-reduced-motion.

## Components

The CSS below defines each component with these class names. Put it in the page and use the markup as shown; change the tokens, not the structure.

### Markup

#### Button

```html
<button class="btn btn-primary">Get started</button>
<button class="btn btn-secondary">Browse machines</button>
<button class="btn btn-ghost">Cancel</button>
```

#### Text input

```html
<label class="label" for="f1">Search the menu</label>
<input id="f1" class="input" placeholder="Type to filter…">
```

#### Card

```html
<div class="card">
  <h3 class="card-title">Dialog · data-state=&quot;open&quot;</h3>
  <p>Short supporting text for the card.</p>
  <button class="btn btn-primary">Get started</button>
</div>
```

#### Badge

```html
<span class="badge">51 machines</span>
```

#### Tabs

```html
<div class="tabs" role="tablist">
  <button class="tab" role="tab" aria-selected="true">Preview</button>
  <button class="tab" role="tab" aria-selected="false">Anatomy</button>
  <button class="tab" role="tab" aria-selected="false">API</button>
</div>
```

#### Stat

```html
<div class="stat"><div class="n">51</div><div class="t">Machines</div></div>
```

### Component CSS

```css
.tab { background: none; border: 0; margin: 0; cursor: pointer; font: inherit; color: inherit; }
:root { --bg:#fff; --fg:#18181b; --muted:#71717a; --surface:#f4f4f5; --border:#e4e4e7; --accent:#2563eb; --accent-fg:#fff; --ring:#93c5fd; --font:Inter,ui-sans-serif,system-ui,sans-serif; }
body { margin:0; background:var(--bg); color:var(--fg); font:400 14px/20px var(--font); }
h1 { font:700 28px/34px var(--font); letter-spacing:-.02em; margin:0; } h2 { font:600 20px/28px var(--font); margin:0; } h3 { font:600 15px/20px var(--font); margin:0; }
/* the look is attached to Zag's own attributes: data-scope, data-part and the state attributes */
[data-scope][data-part="trigger"], .btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; height:36px; padding:0 14px; border:1px solid var(--border); border-radius:6px; background:var(--bg); color:var(--fg); font:500 14px/20px var(--font); cursor:pointer; }
.btn-primary { background:var(--accent); border-color:var(--accent); color:var(--accent-fg); } .btn-secondary { background:var(--surface); } .btn-ghost { background:transparent; border-color:transparent; }
[data-scope][data-part="trigger"][data-state="open"] { background:var(--surface); }
.btn:focus-visible, [data-scope][data-part="trigger"]:focus-visible, [data-focus-visible] { outline:2px solid var(--ring); outline-offset:2px; }
.btn[data-disabled], [data-disabled] { opacity:.5; pointer-events:none; }
.label { display:block; font:500 13px/16px var(--font); margin-bottom:6px; }
.input, [data-scope="combobox"][data-part="input"] { box-sizing:border-box; width:100%; height:36px; padding:0 12px; border:1px solid var(--border); border-radius:6px; background:var(--bg); font:400 14px/20px var(--font); color:var(--fg); outline:none; }
.input:focus, [data-scope][data-part="input"][data-focus] { border-color:var(--accent); box-shadow:0 0 0 3px var(--ring); }
.card, [data-scope="dialog"][data-part="content"], [data-scope="popover"][data-part="content"] { background:var(--bg); border:1px solid var(--border); border-radius:10px; padding:20px; box-shadow:0 8px 24px rgb(0 0 0 / .12), 0 0 0 1px rgb(0 0 0 / .06); }
.card-title { font:600 16px/24px var(--font); margin:0 0 12px; }
.badge { display:inline-flex; align-items:center; height:22px; padding:0 8px; border-radius:9999px; background:var(--surface); color:var(--muted); font:500 12px/16px var(--font); }
[data-scope="tabs"][data-part="list"], .tabs { display:inline-flex; gap:2px; padding:3px; background:var(--surface); border-radius:8px; }
[data-scope="tabs"][data-part="trigger"], .tab { height:30px; padding:0 12px; border:0; border-radius:6px; background:transparent; color:var(--muted); font:500 13px/16px var(--font); }
[data-scope="tabs"][data-part="trigger"][data-selected], .tab[aria-selected="true"] { background:var(--bg); color:var(--fg); box-shadow:0 1px 2px rgb(0 0 0 / .08); }
[data-scope="switch"][data-part="control"] { width:36px; height:20px; border-radius:9999px; background:var(--border); padding:2px; display:inline-flex; } [data-scope="switch"][data-part="control"][data-state="checked"] { background:var(--accent); }
[data-scope="switch"][data-part="thumb"] { width:16px; height:16px; border-radius:9999px; background:#fff; transition:transform .15s; } [data-scope="switch"][data-part="thumb"][data-state="checked"] { transform:translateX(16px); }
[data-scope="accordion"][data-part="item"] { border-bottom:1px solid var(--border); } [data-scope="accordion"][data-part="item-content"][data-state="closed"] { display:none; }
[data-scope="menu"][data-part="item"][data-highlighted] { background:var(--surface); }
.stat .n { font:700 26px/32px var(--font); letter-spacing:-.02em; } .stat .t { color:var(--muted); font:400 12px/16px var(--font); }
```

## Do's and Don'ts

### Do

- Mark every element with its `data-scope` and `data-part` and style through those attributes and the state attributes.
- Wire the ARIA relationships Zag lists: trigger aria-expanded / aria-controls, content role and labelled-by.
- Support the keyboard of each pattern: Escape closes, arrows move, Enter and Space activate, Tab leaves the widget.
- Keep a visible focus style (2px outline) and do not rely on colour alone for state.
- Animate open and close with CSS on `[data-state]`, not with timers.

### Don't

- Do not build dialogs, menus or selects from plain divs with click handlers.
- Do not hide focus outlines or trap focus without a way out.
- Do not style by index or class names that depend on the markup order; use the data attributes.
- Do not put visual decisions in the behaviour layer.
- Do not forget to restore focus to the trigger when a dialog or menu closes.

## Dialog anatomy

Parts and states of a Zag dialog. The same pattern holds for every machine: a scope, named parts, and state attributes.

```html
<div data-scope="dialog" data-part="backdrop" data-state="open"></div>
<div data-scope="dialog" data-part="positioner">
  <div data-scope="dialog" data-part="content" role="dialog" aria-modal="true" aria-labelledby="t1" data-state="open">
    <h2 data-scope="dialog" data-part="title" id="t1">Delete project</h2>
    <p data-scope="dialog" data-part="description">This cannot be undone.</p>
    <button data-scope="dialog" data-part="close-trigger" aria-label="Close">×</button>
  </div>
</div>
```

## The machines

The 51 component machines: accordion, angle-slider, async-list, avatar, carousel, cascade-select, checkbox, clipboard, collapsible, color-picker, combobox, date-input, date-picker, dialog, drawer, editable, file-upload, floating-panel, hover-card, image-cropper, listbox, marquee, menu, navigation-menu, number-input, pagination, password-input, pin-input, popover, presence, progress, qr-code, radio-group, rating-group, scroll-area, select, signature-pad, slider, splitter, steps, switch, tabs, tags-input, timer, toast, toc, toggle-group, toggle, tooltip, tour, tree-view.

```html

```

## Usage

Standalone HTML: write the markup with the data attributes above and add the small amount of script each pattern needs (or load a machine from a CDN module such as `https://esm.sh/@zag-js/dialog` if a network is available). In a framework: `npm i @zag-js/dialog @zag-js/react` (also Vue, Solid, Svelte, Preact, vanilla).

## Source

- Project: https://github.com/chakra-ui/zag
- Licence: MIT
- By: Chakra UI team
- This document is a summary written for Zenith from the project's own sources; tokens are the real values of the project's default theme.
