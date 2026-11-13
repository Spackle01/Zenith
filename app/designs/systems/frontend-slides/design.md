---
version: 1
name: Frontend Slides
description: "How to build a presentation as one HTML file: a fixed 1920x1080 stage scaled to the window, density rules and 12 curated style presets."
kind: Slide deck system (HTML)
scheme: light and dark
source: https://github.com/zarazhangrui/frontend-slides
license: MIT
credit: Zara Zhang
colors:
  stage-bg: "#000000"
  slide-bg: "#1a1a1a"
  bg-primary: "#1a1a1a"
  card-bg: "#ff5722"
  text-primary: "#ffffff"
  text-secondary: "#9ca3af"
  text-on-card: "#1a1a1a"
  accent: "#ff5722"
typography:
  title:
    fontFamily: "'Archivo Black', sans-serif"
    fontSize: 112px
    fontWeight: 900
    lineHeight: "1.0"
  subtitle:
    fontFamily: "'Space Grotesk', sans-serif"
    fontSize: 34px
    fontWeight: 500
    lineHeight: "1.3"
  body:
    fontFamily: "'Space Grotesk', sans-serif"
    fontSize: 28px
    fontWeight: 400
    lineHeight: "1.45"
rounded:
  card: 24px
spacing:
  slide-padding: 72px
  content-gap: 32px
  stage-width: 1920px
  stage-height: 1080px
shadows:
  card: 0 24px 60px rgba(0, 0, 0, 0.45)
---

# Frontend Slides

## Overview

Frontend Slides builds a presentation as one self-contained HTML file with no dependencies. The central rule is a fixed 16:9 stage: every slide is authored at 1920x1080 and the whole stage is scaled uniformly (transform: translate + scale) to fit the browser window, letterboxed rather than re-laid-out, so a deck looks the same on a laptop, a projector and a phone. On top of that come two density modes (speaker-led and reading-first), a no-scroll no-overflow rule, curated style presets (12) with real font pairings, and animation patterns triggered by a `.visible` / `.active` class on the current slide.

## Stage

Include the base CSS below in full in every deck. `html, body` are locked to the viewport (overflow hidden); `.deck-viewport` fills the window; `.deck-stage` is exactly 1920x1080 with `transform-origin: 0 0` and JavaScript sets `translate(...) scale(...)` to fit; each `.slide` is absolutely stacked at 1920x1080. Slides switch with `.active` / `.visible` using `visibility`, `opacity` and `pointer-events` only, never `display`, because later layout classes such as `.slide-content { display: flex }` would otherwise make every slide visible at once. Printing outputs one 1920x1080 slide per page.

## Typography

All sizes are authored in stage pixels, not viewport units: title 112px (headlines 72-112px), subtitle 34px, body 28px, nothing below about 24px. Use a distinctive display + body pairing from the presets and load it from Google Fonts or Fontshare; never rely on system fonts, Inter, Roboto or Arial as the display face.

## Layout

One idea per slide in speaker-led decks: 1-3 bullets, big type, plenty of negative space, more slides rather than more words. In reading-first decks slides are self-contained: 4-8 bullets or 4-6 cards, grids, tables and annotations, tighter but still deliberate. Slide padding 72px, content gap 32px. Never scroll, never overflow, never overlap panels; when content exceeds the limit, split the slide instead of shrinking the text.

## Density

Choose a mode first and keep it for the whole deck. Low density / speaker-led: public talks, keynotes, live explanation; large type, statement and quote slides, section beats. High density / reading-first: reports, handouts, async review; structured grids, comparison tables, captions. Mixed needs: pick the closer mode (live audience persuasion defaults to low, async circulation to high).

## Motion

Entrances are triggered by the `.visible`/`.active` class on the current slide: fade + slide up (opacity 0 and translateY(30px) to none, 0.6s, cubic-bezier(0.16, 1, 0.3, 1)), scale in (0.9 to 1), slide from the side, blur in. Match motion to feeling: dramatic = slow fades and large scale changes; techy = glow and scramble text; playful = springy easing; corporate = subtle 200-300ms; calm = very slow gentle fades; editorial = staggered text reveals. Stop everything under prefers-reduced-motion.

## Navigation

Arrow keys, space, page keys and click/tap move between slides; a small progress bar or counter sits in `.deck-controls` outside the stage; the stage fit function runs on load and resize: `scale = Math.min(innerWidth / 1920, innerHeight / 1080)` and the stage is centred with translate.

## Gotchas

CSS never allows a minus sign before a function: `right: -clamp(28px, 3.5vw, 44px)` is silently dropped. Write `calc(-1 * clamp(...))` instead. Keep media inside the stage (`max-width: 100%`). Avoid generic AI looks: purple gradients on white (#6366f1), centred everything, identical card grids, realistic illustrations, gratuitous glassmorphism and shadows without purpose; use abstract CSS shapes only.

## Components

### Stage and slide CSS

The base CSS (stage, slides, print, reduced motion) is mandatory. The rest is the Bold Signal preset as an example of a themed slide.

```css
/* ===========================================
   FIXED 16:9 STAGE: MANDATORY BASE STYLES
   Include this ENTIRE file in every presentation.
   Slides are authored at 1920×1080 and scaled as a whole.
   =========================================== */

/* 1. Lock the browser viewport */
html,
body {
    width: 100%;
    height: 100%;
    margin: 0;
    overflow: hidden;
    background: var(--stage-bg, #000);
}

/* 2. Full-window deck viewport */
.deck-viewport {
    position: fixed;
    inset: 0;
    overflow: hidden;
    background: var(--stage-bg, #000);
}

/* 3. Fixed 16:9 design canvas.
   JavaScript sets transform: translate(...) scale(...). */
.deck-stage {
    position: absolute;
    left: 0;
    top: 0;
    width: 1920px;
    height: 1080px;
    overflow: hidden;
    transform-origin: 0 0;
    background: var(--slide-bg, #fff);
}

/* 4. Slides stack inside the fixed stage.
   Content must be laid out at 1920×1080, not reflowed per device. */
.slide {
    position: absolute;
    inset: 0;
    width: 1920px;
    height: 1080px;
    overflow: hidden;
    display: block;
    visibility: hidden;
    opacity: 0;
    pointer-events: none;
    background: var(--slide-bg, #fff);
}

.slide.active,
.slide.visible {
    visibility: visible;
    opacity: 1;
    pointer-events: auto;
    z-index: 1;
}

/* 5. Keep media inside authored slide bounds */
img,
video,
canvas,
svg {
    max-width: 100%;
    max-height: 100%;
}

/* 6. Presentation chrome stays outside the slide design system */
.deck-controls {
    position: fixed;
    left: 50%;
    bottom: 22px;
    transform: translateX(-50%);
    z-index: 1000;
}

/* 7. Print one fixed-size slide per page */
@media print {
    html,
    body {
        width: 1920px;
        height: auto;
        overflow: visible;
        background: #fff;
    }

    .deck-viewport {
        position: static;
        overflow: visible;
        background: #fff;
    }

    .deck-stage {
        position: static;
        width: auto;
        height: auto;
        transform: none !important;
        background: none;
    }

    .slide {
        position: relative;
        display: block !important;
        visibility: visible !important;
        opacity: 1 !important;
        pointer-events: auto !important;
        width: 1920px;
        height: 1080px;
        break-after: page;
        page-break-after: always;
    }

    .slide:last-child {
        break-after: auto;
        page-break-after: auto;
    }

    .deck-controls {
        display: none !important;
    }
}

/* 8. Reduced motion */
@media (prefers-reduced-motion: reduce) {
    *,
    *::before,
    *::after {
        animation-duration: 0.01ms !important;
        transition-duration: 0.2s !important;
    }
}

:root { --bg-primary:#1a1a1a; --card-bg:#ff5722; --text-primary:#fff; --text-secondary:#9ca3af; --text-on-card:#1a1a1a; --font-display:'Archivo Black',sans-serif; --font-body:'Space Grotesk',sans-serif;
  --title-size:112px; --subtitle-size:34px; --body-size:28px; --slide-padding:72px; --content-gap:32px; --ease-out-expo:cubic-bezier(.16,1,.3,1); --duration-normal:.6s; }
.slide { background:linear-gradient(135deg,#1a1a1a,#2d2d2d 50%,#1a1a1a); color:var(--text-primary); font:400 var(--body-size)/1.45 var(--font-body); }
.slide-content { position:absolute; inset:0; padding:var(--slide-padding); display:flex; flex-direction:column; justify-content:flex-end; gap:var(--content-gap); }
.slide h1 { font:900 var(--title-size)/1 var(--font-display); margin:0; } .slide h2 { font:900 72px/1.05 var(--font-display); margin:0; }
.slide .lead { font:500 var(--subtitle-size)/1.3 var(--font-body); color:var(--text-secondary); max-width:1100px; }
.slide .card { background:var(--card-bg); color:var(--text-on-card); border-radius:24px; padding:48px; }
.reveal { opacity:0; transform:translateY(30px); transition:opacity var(--duration-normal) var(--ease-out-expo), transform var(--duration-normal) var(--ease-out-expo); }
.slide.active .reveal { opacity:1; transform:none; }
```

## Do's and Don'ts

### Do

- Author at 1920x1080 and scale the whole stage uniformly to the window.
- Choose a density mode first and keep to its limits; split slides instead of shrinking text.
- Pair a distinctive display font with a readable body font, loaded from Google Fonts or Fontshare.
- Switch slides with visibility/opacity/pointer-events and the .active class, never display.
- Use abstract CSS shapes, strong hierarchy and purposeful motion; respect reduced-motion.

### Don't

- Do not reflow slide content per device, or let it scroll or overflow the stage.
- Do not use Inter, Roboto, Arial or system fonts as the display face.
- Do not fill slides with long paragraphs or more than 4-6 bullets.
- Do not use stock illustrations, generic indigo gradients or identical card grids.
- Do not negate CSS functions (-clamp(), -min()); wrap them in calc(-1 * ...).

## Style presets

The 12 presets (pick one by mood; each has a font pairing and a palette). Use the colours as :root variables.

```text
Bold Signal [dark]
  mood:   confident, bold, modern, high-impact
  fonts:  Archivo Black 900 + Space Grotesk 400/500
  colors: --bg-primary #1a1a1a; --card-bg #FF5722; --text-primary #ffffff; --text-on-card #1a1a1a
  look:   a vivid coloured card on a dark gradient; large section numbers (01, 02); breadcrumb navigation at top right; grid-based alignment

Electric Studio [light and dark]
  mood:   bold, clean, professional, high contrast
  fonts:  Manrope 800 + Manrope 400/500
  colors: --bg-dark #0a0a0a; --bg-white #ffffff; --accent-blue #4361ee
  look:   two panels split vertically (white above, blue below); an accent bar on the panel edge; the quote as hero; minimal confident spacing

Creative Voltage [dark]
  mood:   bold, creative, energetic, retro-modern
  fonts:  Syne 700/800 + Space Mono 400/700
  colors: --bg-primary #0066ff; --bg-dark #1a1a2e; --accent-neon #d4ff00
  look:   electric blue left and dark right; neon yellow badges; halftone texture; script accents

Dark Botanical [dark]
  mood:   elegant, sophisticated, artistic, premium
  fonts:  Cormorant 400/600 + IBM Plex Sans 300/400
  colors: --bg-primary #0f0f0f; --text-primary #e8e4df; --accent-warm #d4a574; --accent-pink #e8b4b8; --accent-gold #c9b896
  look:   centred content; soft overlapping blurred gradient circles in a corner; thin vertical accent lines; italic signature type; no illustrations

Notebook Tabs [light]
  mood:   editorial, organised, elegant, tactile
  fonts:  Bodoni Moda 400/700 + DM Sans 400/500
  colors: --bg-outer #2d2d2d; --bg-page #f8f6f1; --tab-1 #98d4bb; --tab-2 #c7b8ea; --tab-3 #f4b8c5; --tab-4 #a8d8ea; --tab-5 #ffe6a7
  look:   a cream paper card on dark; coloured section tabs with vertical text on the right edge; binder holes on the left

Pastel Geometry [light]
  mood:   friendly, organised, modern, approachable
  fonts:  Plus Jakarta Sans 700/800 + 400/500
  colors: --bg-primary #c8d9e6; --card-bg #faf9f7; --pill-pink #f0b4d4; --pill-mint #a8d4c4; --pill-sage #5a7c6a; --pill-lavender #9b8dc4; --pill-violet #7c6aad
  look:   a rounded white card with a soft shadow on a pastel page; vertical pills on the right edge in varying heights (short, medium, tall, medium, short)

Split Pastel [light]
  mood:   playful, modern, friendly, creative
  fonts:  Outfit 700/800 + 400/500
  colors: --bg-peach #f5e6dc; --bg-lavender #e4dff0; --badge-mint #c8f0d8; --badge-yellow #f0f0c8; --badge-pink #f0d4e0
  look:   two-colour vertical split (peach and lavender); playful badge pills with icons; a grid overlay on the right; rounded CTA buttons

Vintage Editorial [light]
  mood:   witty, confident, editorial, personality-driven
  fonts:  Fraunces 700/900 + Work Sans 400/500
  colors: --bg-cream #f5f3ee; --text-primary #1a1a1a; --text-secondary #555; --accent-warm #e8d4c0
  look:   centred content on cream; abstract geometric shapes (circle outline, a line, a dot); bold bordered CTA boxes; conversational copy; no illustrations

Neon Cyber [dark]
  mood:   futuristic, techy, confident
  fonts:  Clash Display + Satoshi (Fontshare)
  colors: deep navy #0a0f1c; cyan #00ffcc; magenta #ff00aa
  look:   particle backgrounds, neon glow, grid patterns

Terminal Green [dark]
  mood:   developer-focused, hacker
  fonts:  JetBrains Mono (monospace only)
  colors: GitHub dark #0d1117; terminal green #39d353
  look:   scan lines, a blinking cursor, code-syntax styling

Swiss Modern [light]
  mood:   clean, precise, Bauhaus-inspired
  fonts:  Archivo 800 + Nunito 400
  colors: white #ffffff; black #000000; red #ff3300
  look:   a visible grid, asymmetric layouts, geometric shapes

Paper & Ink [light]
  mood:   editorial, literary, thoughtful
  fonts:  Cormorant Garamond + Source Serif 4
  colors: warm cream #faf9f7; charcoal #1a1a1a; crimson #c41e3a
  look:   drop caps, pull quotes, elegant horizontal rules
```

## Stage fit script

Scale the fixed stage to the window and switch slides:

```html
<script>
const stage = document.querySelector(".deck-stage");
const slides = [...document.querySelectorAll(".slide")];
let i = 0;
function fit() {
  const s = Math.min(innerWidth / 1920, innerHeight / 1080);
  const x = (innerWidth - 1920 * s) / 2, y = (innerHeight - 1080 * s) / 2;
  stage.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
}
function show(n) {
  i = Math.max(0, Math.min(slides.length - 1, n));
  slides.forEach((el, k) => el.classList.toggle("active", k === i));
}
addEventListener("resize", fit); fit(); show(0);
addEventListener("keydown", (e) => {
  if (["ArrowRight", "ArrowDown", " ", "PageDown"].includes(e.key)) show(i + 1);
  if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) show(i - 1);
});
</script>
```

## Usage

Output is a single .html file: inline the viewport base CSS, the style preset as :root variables, one `<section class="slide">` per slide inside `.deck-viewport > .deck-stage`, and the stage-fit script. Reference: https://github.com/zarazhangrui/frontend-slides (its SKILL.md defines the full workflow). For ready-made complete decks, use the slide templates in this library.

## Source

- Project: https://github.com/zarazhangrui/frontend-slides
- Licence: MIT
- By: Zara Zhang
- This document is a summary written for Zenith from the project's own sources; tokens are the real values of the project's default theme.
