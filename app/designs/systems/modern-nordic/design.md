---
version: 1
name: "Nordic Paper"
description: "Modern simplistic Scandinavian UI: pale mist stone ground, whisper-soft white cards without borders, calm spacing and subtle sage accent."
kind: Modern simplistic light system
scheme: light
source: https://github.com/Spackle01/Zenith
license: MIT
credit: Scandinavian serene product craft
colors:
  mist: "#f6f6f3"
  white: "#ffffff"
  wash: "#ededeb"
  ink: "#1c1e1b"
  muted: "#6e726b"
  sage: "#3f6212"
typography:
  display:
    fontFamily: "'Plus Jakarta Sans', 'DM Sans', system-ui, sans-serif"
    fontSize: 32px
    fontWeight: 500
    lineHeight: "1.15"
    letterSpacing: "-0.025em"
  body:
    fontFamily: "'DM Sans', system-ui, sans-serif"
    fontSize: 14.5px
    fontWeight: 400
    lineHeight: "1.5"
  mono:
    fontFamily: "'IBM Plex Mono', ui-monospace, monospace"
    fontSize: 11.5px
    fontWeight: 500
    lineHeight: "1.3"
rounded:
  card: "16px"
  control: "10px"
  pill: "999px"
spacing:
  unit: 8px
  pad: 24px
  gap: 12px
shadows:
  whisper: "0 1px 3px rgba(28,30,27,0.04), 0 8px 24px -12px rgba(28,30,27,0.06)"
---

# Nordic Paper

## Overview

Nordic Paper is modern Scandinavian minimalism built for calm everyday tools: warm pale mist (`#f6f6f3`) replaces sterile `#f8fafc`, borderless pure `#ffffff` islands lift gently on barely-there ambient shadows (`0 1px 3px rgba(0,0,0,0.04)`), muted forest sage (`#3f6212`) replaces flashy electric blue, and generous padding keeps every screen unhurried.

## Colors

Muted limestone mist `#f6f6f3` forms a serene matte canvas behind bright crisp `#ffffff` surfaces—zero borders around cards! Slate charcoal `#1c1e1b` anchors type cleanly above soft muted `#6e726b`, punctuated sparingly by botanical sage `#3f6212`.

## Typography

Medium-weight geometric headings (`500`, zero screaming bold `800`!) paired with clean breathable `14.5px / 1.5` body copy and `tabular-nums` alignment on counts and schedules.

## Layout

Quiet balanced columns with wide gutters (`16–24px`), concentric card/button corners (`16px` surface → `10px` inner controls), and zero crowded toolbars or visual noise.

## Depth and shape

Borderless depth (`border: 0`) created softly by stepping `#f6f6f3` ground -> `#ffffff` card + whisper ambient shadow.

## Motion

Silky, quiet transitions (`180ms cubic-bezier(0.16, 1, 0.3, 1)`) fading surface tint `#ffffff -> #ededeb` gently on hover without jumpy vertical translation.

## Components

Soft matte pill triggers and borderless serene panels.

### Markup

#### Button

```html
<button class="btn btn-primary">Save Note</button>
<button class="btn btn-secondary">Archive</button>
```

#### Calm Panel

```html
<section class="nordic-card">
  <h3>Morning Checklist</h3>
  <p>Water plants · Check release notes</p>
</section>
```

### Component CSS

```css
.btn {
  height: 36px;
  padding: 0 16px;
  border: 0;
  border-radius: 999px;
  font: 500 13px/1 var(--font-body, sans-serif);
  cursor: pointer;
  transition: background 180ms ease-out, transform 120ms ease-out;
}
.btn-primary {
  background: #3f6212;
  color: #ffffff;
}
.btn-secondary {
  background: #ededeb;
  color: #1c1e1b;
}
.btn:active {
  transform: scale(0.975);
}
.nordic-card {
  padding: 20px;
  border: 0;
  border-radius: 16px;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(28,30,27,0.04), 0 8px 24px -12px rgba(28,30,27,0.06);
}
```

## Do's and Don'ts

### Do

- Separate pure `#ffffff` borderless cards from pale `#f6f6f3` ground with whisper-soft shadows and generous padding.
- Keep font weights gentle (`400–500`) and use botanical sage `#3f6212` strictly for primary actions.
- Keep corners concentric (`16px` card outer, `10px` inner chips/inputs).
- Trim redundant labels so screens breathe like calm paper tools.

### Don't

- add thick black outlines, crisp drop shadows, neon electric colors, or dark chrome chrome.
- cover cards with hard `1px solid #d1d5db` lines.
- bounce or scale cards dramatically on hover.
- overload screens with saturated gradient badges.
