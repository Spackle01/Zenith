---
version: 1
name: Primer
description: "GitHub's design system: quiet greys, a 6px radius, 14px type and green for the one action that matters."
kind: Design system (GitHub)
scheme: light and dark
source: https://github.com/primer/react
license: MIT
credit: GitHub
colors:
  canvas: "#ffffff"
  canvas-subtle: "#f6f8fa"
  canvas-inset: "#f6f8fa"
  fg-default: "#1f2328"
  fg-muted: "#59636e"
  border: "#d1d9e0"
  border-emphasis: "#818b98"
  accent: "#0969da"
  success: "#1f883d"
  danger: "#cf222e"
  attention: "#9a6700"
  done: "#8250df"
  dark-canvas: "#0d1117"
  dark-canvas-subtle: "#151b23"
  dark-fg-default: "#f0f6fc"
  dark-accent: "#4493f8"
  dark-border: "#3d444d"
typography:
  body:
    fontFamily: "'Mona Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: "1.5"
  title-large:
    fontFamily: inherit
    fontSize: 32px
    fontWeight: 600
    lineHeight: "1.25"
  title-medium:
    fontFamily: inherit
    fontSize: 20px
    fontWeight: 600
    lineHeight: "1.25"
  caption:
    fontFamily: inherit
    fontSize: 12px
    fontWeight: 400
    lineHeight: "1.5"
  code:
    fontFamily: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace
    fontSize: 13px
    fontWeight: 400
    lineHeight: "1.5"
rounded:
  small: 3px
  medium: 6px
  large: 12px
  full: 9999px
spacing:
  "1": 4px
  "2": 8px
  "3": 16px
  "4": 24px
  "5": 32px
  "6": 40px
  "7": 48px
shadows:
  resting-small: "0 1px 1px 0 #1f23280a, 0 1px 2px 0 #1f232808"
  floating-small: "0 0 0 1px #d1d9e040, 0 6px 12px -3px #25292e0a, 0 6px 18px 0 #25292e1f"
---

# Primer

## Overview

Primer is the design system behind GitHub. It is made for tools people use all day: dense but readable, neutral so the content (code, issues, diffs) carries the colour. Almost everything is a 14px label in a 32px control with a 1px border and a 6px radius. Colour is functional: blue for links and selection, green for the primary call to action and "success", red for danger, purple for "done".

## Colors

Functional tokens, not a palette: `bgColor-default` #ffffff, `bgColor-muted` #f6f8fa, `fgColor-default` #1f2328, `fgColor-muted` #59636e, `borderColor-default` #d1d9e0, accent #0969da, success #1f883d, danger #cf222e, attention #9a6700, done #8250df. Dark theme: #0d1117 canvas, #151b23 muted, #f0f6fc text, #3d444d borders, accent #4493f8 (emphasis #1f6feb). The primary button is GREEN (#1f883d, hover #1c8139), not blue: blue is for links and selected state.

## Typography

Mona Sans with the system sans stack behind it; monospace for code. Body is 14px / 1.5, captions 12px, titles 20 and 32px at weight 600. Weight is 400 for text, 500 for buttons, 600 for headings and labels.

## Layout

Controls are 28 / 32 / 40px tall (small / medium / large), default 32px. Spacing steps are 4, 8, 16, 24, 32, 40, 48. Stacks use gaps of 8px (condensed), 16px (normal) and 24px (spacious). Page content is a centred column with a max width around 1280px and 24-32px side padding.

## Depth and shape

Radius is 6px for controls, boxes and menus (3px small, 12px large, full for pills and avatars). Borders do the separation: 1px #d1d9e0 around boxes and between rows. Shadows are tiny and only for things that float: `0 1px 1px #1f23280a, 0 1px 2px #1f232808` at rest, a larger two-layer shadow for menus and dialogs.

## Motion

Almost none. State changes are 80-120ms colour transitions; menus appear without a long animation. Focus is a 2px accent outline, never removed.

## Components

The CSS below defines each component with these class names. Put it in the page and use the markup as shown; change the tokens, not the structure.

### Markup

#### Button

```html
<button class="btn btn-primary">Create repository</button>
<button class="btn btn-secondary">Import</button>
<button class="btn btn-ghost">Cancel</button>
```

#### Text input

```html
<label class="label" for="f1">Repository name</label>
<input id="f1" class="input" placeholder="my-project">
```

#### Box

```html
<div class="card">
  <h3 class="card-title">New repository</h3>
  <p>Short supporting text for the card.</p>
  <button class="btn btn-primary">Create repository</button>
</div>
```

#### Label

```html
<span class="badge">Primer</span>
```

#### Tabs

```html
<div class="tabs" role="tablist">
  <button class="tab" role="tab" aria-selected="true">Code</button>
  <button class="tab" role="tab" aria-selected="false">Issues 12</button>
  <button class="tab" role="tab" aria-selected="false">Pull requests</button>
</div>
```

#### Stat

```html
<div class="stat"><div class="n">12.4k</div><div class="t">Stars</div></div>
```

### Component CSS

```css
.tab { background: none; border: 0; margin: 0; cursor: pointer; font: inherit; color: inherit; }
:root { --bg:#fff; --subtle:#f6f8fa; --text:#1f2328; --muted:#59636e; --border:#d1d9e0; --accent:#0969da; --success:#1f883d; --success-hover:#1c8139; --danger:#cf222e; --done:#8250df;
  --font:'Mona Sans',-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif; --mono:ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,monospace; --radius:6px; }
body { margin:0; background:var(--bg); color:var(--text); font:400 14px/1.5 var(--font); }
h1 { font:600 32px/1.25 var(--font); margin:0; } h2 { font:600 20px/1.25 var(--font); margin:0; } h3 { font:600 16px/1.25 var(--font); margin:0; }
.btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; height:32px; padding:0 12px; border:1px solid var(--border); border-radius:var(--radius); background:var(--subtle); color:#25292e; font:500 14px/20px var(--font); box-shadow:0 1px 0 #1f23280a; cursor:pointer; }
.btn:hover { background:#eff2f5; }
.btn-primary { background:var(--success); color:#fff; border-color:#1f232826; } .btn-primary:hover { background:var(--success-hover); }
.btn-secondary { background:var(--subtle); } .btn-ghost { background:transparent; border-color:transparent; box-shadow:none; color:var(--muted); }
.btn:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
.label { display:block; font:600 14px/20px var(--font); margin-bottom:6px; }
.input { box-sizing:border-box; width:100%; height:32px; padding:0 12px; border:1px solid var(--border); border-radius:var(--radius); background:var(--bg); font:400 14px/20px var(--font); color:var(--text); box-shadow:inset 0 1px 0 #d0d7de33; outline:none; }
.input:focus { border-color:var(--accent); box-shadow:0 0 0 1px var(--accent); }
.card { border:1px solid var(--border); border-radius:var(--radius); background:var(--bg); padding:16px; }
.card-title { font:600 14px/20px var(--font); margin:0 0 12px; }
.badge { display:inline-flex; align-items:center; height:20px; padding:0 7px; border:1px solid var(--border); border-radius:2em; font:500 12px/18px var(--font); color:var(--muted); }
.tabs { display:flex; gap:8px; border-bottom:1px solid var(--border); } .tab { padding:8px 12px; color:var(--text); font:400 14px/20px var(--font); border-bottom:2px solid transparent; } .tab[aria-selected="true"] { font-weight:600; border-bottom-color:#fd8c73; }
.stat .n { font:600 24px/1.25 var(--font); } .stat .t { color:var(--muted); font:400 12px/1.5 var(--font); }
```

## Do's and Don'ts

### Do

- Use the green button once per view, for the primary action.
- Keep controls at 32px and 14px type; use borders, not shadows, to group.
- Let content carry the colour: code, labels and status chips are the colourful parts.
- Show counts and states in small pill labels (20px tall, 12px text).
- Keep the 6px radius on every control and box.

### Don't

- Do not make the primary button blue; blue is for links and selection.
- Do not use large shadows or gradients on regular surfaces.
- Do not mix radii; stay at 6px (3px small, 12px large).
- Do not set body text above 16px in tool views.
- Do not remove the focus outline.

## Usage

Standalone: copy the tokens and the CSS; use system-ui fonts if Mona Sans is not available. With npm: `@primer/react` (React) and `@primer/primitives` (CSS variables).

## Source

- Project: https://github.com/primer/react
- Licence: MIT
- By: GitHub
- This document is a summary written for Zenith from the project's own sources; tokens are the real values of the project's default theme.
