---
version: 1
name: "NES.css"
description: "8-bit Nintendo cartridge interface: stepped pixel corners, chunky black frames, coin yellow, 1-up green and bitmap UI."
kind: 8-bit pixel CSS framework
scheme: light and dark
source: https://github.com/nostalgic-css/NES.css
license: MIT
credit: B.C.Rikko
colors:
  canvas: "#ffffff"
  dark-canvas: "#212529"
  ink: "#212529"
  dark-ink: "#ffffff"
  primary: "#209cee"
  success: "#92cc41"
  warning: "#f7d51d"
  error: "#e76e55"
  shadow: "#000000"
typography:
  display:
    fontFamily: "'Press Start 2P', ui-monospace, monospace"
    fontSize: 18px
    fontWeight: 400
    lineHeight: "1.5"
  body:
    fontFamily: "'Press Start 2P', 'VT323', ui-monospace, monospace"
    fontSize: 12px
    fontWeight: 400
    lineHeight: "1.7"
  small:
    fontFamily: "'Press Start 2P', monospace"
    fontSize: 10px
    fontWeight: 400
    lineHeight: "1.4"
rounded:
  none: "0px"
spacing:
  pixel: 4px
  pad: 16px
  gap: 16px
shadows:
  pixel: "0 -4px #000, 4px 0 #000, 0 4px #000, -4px 0 #000"
  btn-inset: "inset -4px -4px #adafbc"
---

# NES.css

## Overview

NES.css brings classic 8-bit console RPG menus, dialog balloons and inventory screens to HTML using stepped pixel borders, hard 4px bitmap shadows and saturated arcade accents (`#209cee` coin blue, `#92cc41` 1-up green, `#f7d51d` gold, `#e76e55` brick red). Every corner notches inward by `4px` rather than curving cleanly.

## Colors

Pair high-contrast `#212529` pixel ink on crisp `#ffffff` dialogs—or flip into `#212529` dark cave mode with `#ffffff` pixel borders. Interactive states use primary blue (`#209cee`), HP/confirm green (`#92cc41`), gold highlights (`#f7d51d`), and danger red (`#e76e55`).

## Typography

Use `Press Start 2P` everywhere (falling back to crisp bitmap monospace). Pixel fonts need generous line height (`1.6–1.8`) and slightly wider padding inside containers so uppercase letters and chunky serifs breathe.

## Layout

Group screens like RPG party menus: framed stat containers with titles floating across the top border line, stepped progress meters (HP/XP bars), pixel heart/star icons, and speech-balloon boxes.

## Depth and shape

Never use CSS `border-radius`. Stepped corners come from layered `4px` pixel shadows or 4px borders, plus an inset bottom-right shade strip inside buttons (`inset -4px -4px`) that visually pops upward at rest and flattens when pressed.

## Motion

Stepwise hardware response (`steps(2)` or `0ms`): buttons shift the inner highlight shadow from `4px` to `6px` on press; menu cursors (`▶`) blink cleanly beside the focused option.

## Components

Build modular pixel-framed containers, dialogs, progress meters and buttons aligned to strict `4px` pixel multiples.

### Markup

#### Button

```html
<button class="btn btn-primary">START GAME</button>
<button class="btn btn-secondary">OPTIONS</button>
<button class="btn btn-ghost">PASS</button>
```

#### Container

```html
<div class="nes-container with-title">
  <p class="title">PLAYER STATUS</p>
  <progress class="nes-progress" value="78" max="100"></progress>
</div>
```

### Component CSS

```css
:root { --color-bg:#212529; --color-paper:#ffffff; --color-ink:#212529; --color-primary:#209cee; --color-ok:#92cc41; --color-warn:#f7d51d; --color-err:#e76e55; --px:4px; --font:'Press Start 2P',ui-monospace,monospace; }
body { margin:0; background:var(--color-bg); color:var(--color-paper); font:400 11px/1.7 var(--font); }
.nes-container { position:relative; padding:20px 18px 16px; border:4px solid var(--color-paper); background:var(--color-bg); }
.nes-container .title { display:inline-block; margin:-30px 0 12px; padding:0 8px; background:var(--color-bg); color:var(--color-warn); font-size:12px; }
.btn { position:relative; display:inline-block; padding:9px 14px; border:4px solid #000; border-radius:0; background:var(--color-paper); color:var(--color-ink); font:400 11px/1 var(--font); box-shadow:inset -4px -4px #adafbc; cursor:pointer; }
.btn-primary { background:var(--color-primary); color:#fff; box-shadow:inset -4px -4px #006bb3; }
.btn-secondary { background:var(--color-ok); color:#212529; box-shadow:inset -4px -4px #4aa52e; }
.btn:active { box-shadow:inset 4px 4px rgba(0,0,0,.25); }
.nes-progress { width:100%; height:20px; border:4px solid var(--color-paper); appearance:none; background:#14171a; }
```

## Do's and Don'ts

### Do

- Snap every border, shadow, margin and progress notch strictly to multiples of `4px`.
- Give buttons the bottom-right `inset -4px -4px` darker shade strip and flip it on `:active`.
- Use RPG dialogue frames with floating titles on the top border line (`margin-top: -1.6rem`).
- Reserve saturated primary hues (`#209cee`, `#92cc41`, `#f7d51d`, `#e76e55`) for arcade state indicators.

### Don't

- Never round corners (`border-radius: 0`), blur shadows or use gradients on UI containers.
- Never mix sans-serif body text like Inter or Arial inside an 8-bit screen.
- Do not make font sizes tiny (`< 9px`); bitmap glyphs become illegible.
- Do not soften hard black outlines with subtle transparent grays.
