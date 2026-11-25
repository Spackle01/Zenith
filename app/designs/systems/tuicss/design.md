---
version: 1
name: "TuiCss"
description: "MS-DOS and BIOS text-mode interface: deep cobalt screen, cyan dialogs, bright yellow hotkeys and hard black slabs."
kind: Text-mode DOS CSS system
scheme: dark
source: https://github.com/vinibiavatti1/TuiCss
license: MIT
credit: Vinicius Biavatti
colors:
  cobalt: "#0000a8"
  cyan: "#00aaaa"
  silver: "#a8a8a8"
  ink: "#000000"
  white: "#ffffff"
  yellow: "#ffff55"
  green: "#00a800"
  red: "#a80000"
typography:
  body:
    fontFamily: "'Lucida Console', 'IBM Plex Mono', 'Consolas', monospace"
    fontSize: 15px
    fontWeight: 400
    lineHeight: "1.35"
  title:
    fontFamily: "'IBM Plex Mono', 'Consolas', monospace"
    fontSize: 16px
    fontWeight: 700
    lineHeight: "1.2"
rounded:
  none: "0px"
spacing:
  cell-x: 9px
  cell-y: 20px
  pad: 16px
shadows:
  dos: "10px 12px 0 #000000"
  btn: "4px 5px 0 #000000"
---

# TuiCss

## Overview

TuiCss faithfully brings the 16-color VGA text-mode UI of Norton Commander, Turbo Pascal and classic BIOS setups to the web. Windows float over `#0000a8` cobalt or textured shade patterns in solid `#a8a8a8` silver and `#00aaaa` cyan panels, cast crisp zero-blur black block shadows (`10px 12px 0 #000`), and highlight shortcut characters in vivid `#ffff55` yellow.

## Colors

Restricted strictly to the 16 EGA/CGA console colors: `#0000a8` cobalt workspace, `#00aaaa` teal active panels, `#a8a8a8` dialog chrome, `#000000` ink/shadows, `#ffffff` focused window titles, and `#ffff55` accelerator letters and active list selections.

## Typography

Fixed-pitch monospace everywhere (`IBM Plex Mono`, `Lucida Console`, `Consolas`). Alignment uses fixed character columns (`ch`) and line rows rather than organic fluid spacing. Menu shortcuts mark a single letter with accent yellow/red (`F`, `S`, `X`).

## Layout

Screens anchor around a top bar (`F1 Help  File  Edit  Build  Options`), dual split file/data panes or centered overlapping dialog boxes surrounded by box-drawing double borders (`outline` + inner border), and a bottom function-key legend (`F2 Save  F3 Open  F10 Menu`).

## Depth and shape

Strictly `0px` radius. Every floating dialog casts a solid `#000000` drop block offset cleanly to the right and bottom (`10px 12px 0 #000`) as if darkening VGA character cells beneath it.

## Motion

Zero transition blur or slides. Highlighted selections, tabs and push buttons jump immediately on keyboard arrow navigation or click, translating pressed buttons onto their shadow (`transform: translate(3px, 3px); box-shadow: none`).

## Components

Compose authentic full-viewport DOS workstations, split commanders and modal dialogs using box borders and solid block shadows.

### Markup

#### Button

```html
<button class="btn btn-primary">[ OK ]</button>
<button class="btn btn-secondary">[ Setup ]</button>
<button class="btn btn-ghost">Cancel</button>
```

#### Window

```html
<div class="tui-window">
  <fieldset class="tui-fieldset">
    <legend>Compile Options</legend>
    <label class="label" for="t1">Target Binary</label>
    <input id="t1" class="input" value="KERNEL.SYS">
  </fieldset>
</div>
```

### Component CSS

```css
:root { --dos-blue:#0000a8; --dos-cyan:#00aaaa; --dos-gray:#a8a8a8; --dos-yellow:#ffff55; --dos-ink:#000000; --dos-white:#ffffff; --font:'IBM Plex Mono','Consolas',monospace; }
body { margin:0; background:var(--dos-blue); color:var(--dos-white); font:400 15px/1.35 var(--font); }
.tui-window { position:relative; background:var(--dos-cyan); color:var(--dos-ink); padding:10px; box-shadow:10px 12px 0 var(--dos-ink); }
.tui-fieldset { margin:0; padding:12px 14px; border:3px double var(--dos-white); }
.tui-fieldset legend { padding:0 8px; color:var(--dos-yellow); font-weight:700; }
.btn { padding:4px 16px; border:0; border-radius:0; background:var(--dos-gray); color:var(--dos-ink); font:700 14px/1.2 var(--font); box-shadow:4px 5px 0 var(--dos-ink); cursor:pointer; }
.btn-primary { background:var(--dos-cyan); color:var(--dos-yellow); border:1px solid var(--dos-white); }
.btn:active { transform:translate(3px, 4px); box-shadow:none; }
.input { width:100%; height:28px; padding:0 8px; border:0; border-radius:0; background:var(--dos-blue); color:var(--dos-yellow); font:400 14px var(--font); outline:none; }
```

## Do's and Don'ts

### Do

- Restrict the palette strictly to CGA/VGA console hues (`#0000a8`, `#00aaaa`, `#a8a8a8`, `#ffff55`, `#000000`, `#ffffff`).
- Draw window frames with double rules (`border: 3px double`) or inset box borders (`fieldset` legends).
- Cast solid, hard-edged `10px 12px 0 #000` shadows beneath every overlapping window and button.
- Include keyboard function-key hints (`F1`, `Esc`, `Alt+X`) in the bottom bar and highlight hotkey letters in yellow.

### Don't

- Never round corners, soften shadows with blur, or use subtle modern UI grays.
- Never use proportional sans-serif fonts; keep everything strictly monospaced.
- Never fade dialogs in; TUI windows snap onto the grid instantly.
- Avoid pastel colors or gradient backgrounds.
