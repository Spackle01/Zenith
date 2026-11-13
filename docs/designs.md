# Designs

The Design pane (the brush in the top bar) is a library of **design systems**: each one is a real document
that holds the tokens (colours, type, spacing, radii, shadows), the idea behind the look, how colour, type,
layout, depth and motion work, the component CSS and markup, and the do's and don'ts. An agent that builds
in one of them works from those values, not from a description of a mood.

## What is in it

| Section | Entries | Where |
| --- | --- | --- |
| Design systems | Zag, Arwes, Mantine, Carbon, Primer, shadcn/ui, daisyUI, Wired Elements, ascii/ui, clay.css, Frontend Slides | `app/designs/systems/<id>/design.md` |
| Slide templates | 34 complete decks (beautiful-html-templates) | `app/designs/templates/<slug>/` (`design.md`, `template.html`, `template.json`, sometimes `deck-stage.js`) |
| Custom designs | the ones made in the app (`/design-creator`) | `userData/designs/` (one JSON and one PNG each) |

`app/designs/library.json` lists the first two (name, family, scheme, palette, fonts, picture, source, licence
and the **brief**); the pictures are in `app/renderer/designs/`. Licences and credits are in
`THIRD_PARTY_NOTICES.md`.

Hovering a row floats its picture with the palette and fonts under it. Picking one puts `/design <name> ` into
the message box; `/design <part of a name>` filters the same list.

## A design system is a DESIGN.md

```
---                      YAML front matter: name, description, source, licence,
colors:                  and the tokens: colors, typography, rounded, spacing, shadows
  ink: "#161616"
---
# Name
## Overview              the idea, in one paragraph
## Colors / Typography / Layout / Depth and shape / Motion
## Components            ### Markup (class names) and ### Component CSS
## Do's and Don'ts       ### Do / ### Don't
## Usage / Source
```

`app/design-docs.cjs` reads that format and nothing else does: `parse`, `outline`, `section`, `tokensCss`
(the tokens as `:root` custom properties; `{colors.ink}` references become `var(--color-ink)`), `rules` and
`brief`. The component CSS uses the same class names in every system (`.btn .btn-primary .btn-secondary
.btn-ghost .label .input .card .card-title .badge .tabs .tab .stat`), so a screen written for one can be
re-skinned by swapping the CSS.

Frontend Slides is the system for decks: the fixed 1920×1080 stage, density modes and the twelve presets. The
slide templates are finished decks to clone.

## How the AI uses a picked design

1. `/design Carbon build a settings page` sends the lead the **brief** of the design: its tokens as `:root`
   variables, the idea and a few do's and don'ts (at most about 3800 characters), plus the instruction to
   call `design_use`.
2. `design_use` copies the whole document into the workspace as `design/<id>/DESIGN.md` (for a slide template
   also `template.html`). Every agent reads files from the workspace, so the managers and workers can read
   the real design, and the lead tells each of them to follow `design/<id>/DESIGN.md`.
3. The Design Manager writes the theme from the real tokens and component CSS and does not invent a direction;
   a slide template is not restyled, the deck is built from its `template.html`.

Tools (`app/harness/design-tools.cjs`):

| Tool | Who | What |
| --- | --- | --- |
| `design_list` | every role, also in plan mode | names and one line each, in three groups |
| `design_get` | every role, also in plan mode | a design system whole (tokens, text); a long template as its brief plus the section list; `section` reads one section |
| `design_use` | every role that builds | copies the design into `design/<id>/` in the workspace |
| `design_save` | the lead and managers | saves a design made here; its sample page is rendered into the preview |

`app/designs.cjs` is the one place that reads the library (`list`, `get`, `use`, `find`) and writes custom
designs (`save`, `remove`). It only reads `app/designs/`, only writes `userData/designs/` and the workspace's
`design/<id>/`, and finds a design by its whole name or by a part of it when that is unambiguous.

## Adding or changing a design system

Write `app/designs/systems/<id>/design.md` in the format above, add its entry (with a cover picture under
`app/renderer/designs/systems/`) to `library.json`, and set `brief` to `brief(entry, markdown)` from
`design-docs.cjs`. `test/design-docs.test.cjs` checks every shipped document: front matter, colours, rules, an
overview, a brief that fits, a picture and credits.
