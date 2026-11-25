---
version: 1
name: "Precision Studio"
description: "Matte dark OLED workbench: layered obsidian planes, subtle specular top rims, cobalt focus rings, ⌘K keycaps and tabular precision."
kind: Matte dark command studio
scheme: dark
source: https://github.com/Spackle01/Zenith
license: MIT
credit: Precision developer studio craft
colors:
  void: "#090a0d"
  panel: "#111318"
  raised: "#181b22"
  rim: "rgba(255,255,255,0.08)"
  ink: "#f3f4f6"
  muted: "#8a919e"
  cobalt: "#4c8bf5"
typography:
  display:
    fontFamily: "'Plus Jakarta Sans', 'DM Sans', system-ui, sans-serif"
    fontSize: 32px
    fontWeight: 600
    lineHeight: "1.1"
    letterSpacing: "-0.025em"
  body:
    fontFamily: "'DM Sans', system-ui, sans-serif"
    fontSize: 13.5px
    fontWeight: 400
    lineHeight: "1.45"
  mono:
    fontFamily: "'IBM Plex Mono', ui-monospace, monospace"
    fontSize: 11.5px
    fontWeight: 500
    lineHeight: "1.3"
rounded:
  sm: "6px"
  md: "10px"
  lg: "14px"
spacing:
  unit: 4px
  pad: 16px
  gap: 8px
shadows:
  rim: "inset 0 1px 0 rgba(255,255,255,0.08), 0 8px 24px -10px rgba(0,0,0,0.7)"
---

# Precision Studio

## Overview

Built for serious dark developer workstations and fast keyboard-driven web apps without neon cyberpunk kitsch or aurora blur blobs. Precision Studio steps surfaces deliberately across three close matte dark planes (`#090a0d` void → `#111318` panel → `#181b22` raised control) separated by subtle `inset 0 1px 0 rgba(255,255,255,0.08)` overhead specular hairlines, cobalt `#4c8bf5` active focus rings, crisp `⌘K` keycaps, and tabular metrics.

## Colors

Deep matte obsidian `#090a0d` base keeps eye fatigue zero while stepped `#111318` / `#181b22` tiers establish clear depth cleanly without bright gray outlines. Cobalt `#4c8bf5` acts solely as selection, active indicator, and primary commit button.

## Typography

Tight crisp geometric sans (`-0.025em` display tracking) with `-webkit-font-smoothing: antialiased` on dark grounds, paired with `tabular-nums` monospace timestamps, latency pills (`18 ms`), and keyboard shortcut hints (`⌘K`).

## Layout

Split command rail + dense keyboard-navigable workspace pane + command palette modal. Nested elements maintain strict concentric corners (`inner = outer - padding`: `14px` outer shell → `10px` cards → `6px` inner rows/keycaps).

## Depth and shape

Depth comes strictly from tonal stepping plus overhead `1px` specular highlights (`inset 0 1px 0 rgba(255,255,255,0.08)`) and quiet ambient contact shadows—never neon colored border glows.

## Motion

Fast interruptible micro-transitions (`150ms cubic-bezier(0.16, 1, 0.3, 1)`), subtle `:active` press scale (`0.98`), instant command filtering without staggered row fade-ins delaying input.

## Components

Concentric command bars, specular surface panels, and keyboard shortcut badges.

### Markup

#### Button

```html
<button class="btn btn-primary">Deploy Release</button>
<button class="btn btn-secondary">Commands <kbd>⌘K</kbd></button>
```

#### Specular Panel

```html
<section class="studio-panel">
  <div class="row"><span>api-edge-fra</span><span class="lat">14 ms</span></div>
</section>
```

### Component CSS

```css
.btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 13px;
  border: 0;
  border-radius: 7px;
  font: 500 12.5px/1 var(--font-body, sans-serif);
  transition: transform 110ms ease-out, filter 140ms ease-out;
}
.btn-primary {
  background: #4c8bf5;
  color: #ffffff;
  box-shadow: inset 0 1px 0 rgba(255,255,255,0.28);
}
.btn-secondary {
  background: #181b22;
  color: #f3f4f6;
  box-shadow: inset 0 1px 0 rgba(255,255,255,0.08);
}
.btn:active {
  transform: scale(0.975);
}
.studio-panel {
  padding: 10px;
  border-radius: 12px;
  background: #111318;
  box-shadow: inset 0 1px 0 rgba(255,255,255,0.08), 0 8px 24px -10px rgba(0,0,0,0.7);
}
kbd {
  padding: 2px 5px;
  border-radius: 4px;
  background: rgba(255,255,255,0.08);
  font: 500 10.5px/1 var(--font-mono, monospace);
}
```

## Do's and Don'ts

### Do

- Step dark surfaces strictly between matte obsidian `#090a0d`, `#111318`, and `#181b22` with top-rim specular highlights.
- Maintain concentric border radii across every shell (`14px` → `10px` → `6px`).
- Set numbers and timings in `tabular-nums` and enable `-webkit-font-smoothing: antialiased`.
- Support fast keyboard navigation with clear `:focus-visible` cobalt `#4c8bf5` rings.

### Don't

- add purple-to-cyan neon glow halos, floating aurora gradients, or glassmorphism noise everywhere.
- drop stark bright white borders around dark cards.
- make buttons giant rounded `999px` capsules when tight `6–7px` tool geometry fits the studio.
- block fast input behind slow entrance animations.
