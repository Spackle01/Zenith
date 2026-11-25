---
id: component-library
title: Design Studio Component Library
use: Build and compose modular UI components for the Left Components Board
sources: OpenDesign components architecture & shadcn/Radix patterns
---
In Design Studio, reusable UI parts belong on the **Components Board** (`design_component`):

1. **Focused scope**: Build one crisp UI piece per component (`Primary Button Set`, `Pricing Tier Card`, `Command Bar Input`, `KPI Metric Row`, `Side Navigation`, `Confirm Modal`).
2. **Token-driven styling**: Reference `--bg`, `--surface`, `--fg`, `--muted`, `--border`, `--accent`, `--radius-md` so components drop cleanly into any active design system or light/dark theme.
3. **Complete interactive states**: Cover default, hover, active press (`scale(0.98)`), `:focus-visible`, and disabled cleanly.
4. **Inspectable hooks**: Include `data-od-id` on primary interactive nodes inside the component HTML.
5. **Save & reveal**: Call `design_component { action: "save", name, category, description, html, css, variants, tokens }`. Categories: `buttons | cards | inputs | navigation | data | overlays | sections | other`. Saving automatically refreshes the Left Components Board and opens the component in the Preview Board if useful.
