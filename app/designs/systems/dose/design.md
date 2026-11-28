---
version: 1
name: "Dose"
description: "Translucent morning daylight & pharmacy craft: warm grained paper, tinted plastic organiser bands, green-black ink, Schibsted Grotesk, Instrument Sans and DM Mono."
kind: Daylight frosted plastic & pharmacy utility
scheme: light
source: https://www.usehallmark.com/themes/dose/
license: MIT
credit: Hallmark — Dose theme
colors:
  paper: "#f9f6ee"
  paper-2: "#eef6f2"
  paper-3: "#e2ece6"
  ink: "#121c19"
  muted: "#58635e"
  rule: "#cdd5cc"
  accent: "#0c7c59"
  mint: "#bfe8d6"
typography:
  display:
    fontFamily: "'Schibsted Grotesk', ui-sans-serif, sans-serif"
    fontSize: 48px
    fontWeight: 700
    lineHeight: "1.02"
    letterSpacing: "-0.03em"
  body:
    fontFamily: "'Instrument Sans', ui-sans-serif, sans-serif"
    fontSize: 16px
    fontWeight: 400
    lineHeight: "1.5"
  mono:
    fontFamily: "'DM Mono', ui-monospace, monospace"
    fontSize: 13px
    fontWeight: 500
    lineHeight: "1.35"
rounded:
  card: "14px"
  control: "10px"
  pill: "999px"
spacing:
  unit: 8px
  pad: 24px
  gap: 16px
shadows:
  card: "0 1px 2px rgba(24,42,36,0.08), 0 24px 48px -24px rgba(14,76,58,0.28)"
  lift: "0 1px 1px rgba(24,42,36,0.10), 8px 18px 28px -14px rgba(16,64,50,0.24)"
---

# Dose

## Overview

Dose is translucent frosted plastic in warm morning daylight (`https://www.usehallmark.com/themes/dose/`): warm cream paper (`#f9f6ee` / `oklch(97.6% 0.011 88)`), faint fibre grain texture, bands of translucent organizer-tinted plastic (`--p-mon` through `--p-sun`) with crisp white top bevels (`--glint`), deep green-black ink (`#121c19`), and a single committed pharmacy green (`#0c7c59`) that performs every positive signal. Trustworthy and unhurried—built like a real home kitchen utility rather than a sterile blue hospital portal.

## Colors

- **Paper:** `#f9f6ee` (`oklch(97.6% 0.011 88)`) — warm daylight paper ground
- **Paper-2 / Paper-3:** `#eef6f2` (`oklch(96.5% 0.02 160)`), `#e2ece6` (`oklch(93% 0.036 160)`)
- **Ink / Ink-2:** `#121c19` (`oklch(21% 0.025 170)`), `#273430` (`oklch(31% 0.02 170)`)
- **Muted / Hairline Rule:** `#58635e` (`oklch(49% 0.024 165)`), `#cdd5cc` (`oklch(86.5% 0.022 140)`)
- **Pharmacy Green Accent:** `#0c7c59` (`oklch(50% 0.13 160)`) primary, `#096246` (`oklch(42% 0.11 162)`) deep lip, `#bfe8d6` (`oklch(88% 0.08 160)`) mint checked fill

## Typography

- **Display:** `Schibsted Grotesk` 700, `-0.03em` tracking, `line-height: 1.02`, sentence case, lining tabular figures.
- **Body & Controls:** `Instrument Sans` 400 and 500, `16–18px`, `line-height: 1.5`. Labels a step smaller in medium weight, sentence case.
- **Times, Doses & Pharmacy Labels:** `DM Mono` 400 and 500 (`08:00`, `500 mg`), `font-variant-numeric: tabular-nums` inside sentences, schedules, and tear-off slips—never used as decorative UI chrome tabs or headings.

## Layout

Functional schedule & log workflows lead the page: full-width translucent plastic organizer compartments (`14px` radius), side-by-side record slips (`10px` paper cards on dashed tear-off stubs), ink statement bands (`#121c19` ground with bright mint subline), and tactile tray option keys arranged around real tasks instead of SaaS 3-card grids.

## Depth and shape

Frosted matte plastic (`color-mix(..., 62%, transparent)`) with a crisp top highlight edge (`inset 0 1.5px 0 #ffffff`), soft pooled underside shade, and physical moulded 52px buttons (`10px` radius, `0 3px 0` tactile bottom lip sinking `translateY(3px)` on `:active`).

## Motion

Slow natural window-light drift (paused off-screen and suppressed under `prefers-reduced-motion: reduce`), paired with snappy 120ms cubic-bezier(`0.16, 1, 0.3, 1`) lid opens, stamp landings, and physical button key-press depression.

## Components

Moulded plastic triggers, frosted organiser trays, and stamped schedule labels.

### Markup

```html
<button class="btn btn-primary">Confirm Dose</button>
<button class="btn btn-secondary">Skip Today</button>
<section class="dose-plastic" data-od-id="schedule-tray">
  <span class="dose-mono">08:00 · MORNING</span>
  <h3>Routine confirmed in green, missed items stay quiet grey.</h3>
</section>
```

### Component CSS

```css
.btn {
  height: 52px; padding: 0 24px; border: 0; border-radius: 10px;
  font: 500 15px/1 'Instrument Sans', system-ui, sans-serif;
  transition: transform 120ms cubic-bezier(0.16, 1, 0.3, 1);
  cursor: pointer;
}
.btn-primary {
  background: linear-gradient(#0c7c59, #096246); color: #fbfefd;
  box-shadow: 0 0 0 1px #096246, 0 3px 0 #096246;
}
.btn-secondary {
  background: #f9f6ee; color: #121c19;
  box-shadow: inset 0 1px 0 #ffffff, 0 0 0 1px #cdd5cc, 0 3px 0 #cdd5cc;
}
.btn:active { transform: translateY(3px); }
.dose-plastic {
  border-radius: 14px; padding: 24px;
  background: linear-gradient(rgba(255,255,255,0.34), transparent 22%), color-mix(in oklab, oklch(86.5% 0.075 160) 62%, transparent);
  box-shadow: inset 0 1.5px 0 #ffffff, inset 0 -24px 36px -28px rgba(18,28,25,0.22);
}
.dose-mono { font: 500 13px/1.3 'DM Mono', ui-monospace, monospace; font-variant-numeric: tabular-nums; }
```

## Do's and Don'ts

### Do

- Keep warm paper (`#f9f6ee`) + deep green-black ink (`#121c19`) paired strictly with pharmacy green (`#0c7c59`) for signals.
- Use `DM Mono` with `tabular-nums` for times, counts, doses, and record metadata.
- Model buttons and keys as tangible moulded 10px plastic controls with a crisp 3px press sink.
- Represent missed or incomplete items in neutral grey rather than clinical red alarms.

### Don't

- use red or amber alert badges on missed schedules, or second conflicting brand colors.
- render plastic compartments as loud neon glossy gradients or SaaS glassmorphism over dark blobs.
- substitute generic sterile blue medical portals or clinic stock clichés.
- overuse bold monospace tags on navigation bars or display headings.
