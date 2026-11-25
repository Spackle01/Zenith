---
id: document-pro
title: Pro Documents (Editorial Print, PDF & DOCX)
use: Craft print-calibrated reports, briefs, whitepapers, and structured documents without bloat
sources: anthropics/skills docx & pdf & brand-guidelines; Swiss editorial typography
---
Follow these standards for reports, briefs, whitepapers, memos, specs, or proposals:

1. **Scaffold Print-First Structure (`design_scaffold { template: "document", path }`)**
   - Build clean HTML with calibrated `@page { size: A4; margin: 20mm 18mm; }` and `@media print` styles so browser Print-to-PDF produces crisp paginated sheets with zero overlapping UI buttons.
   - Keep line length comfortable (`62ch–68ch`), body leading generous (`1.60–1.68`), and clear scale separation between display headings (`Space Grotesk` / `Instrument Serif`), literary prose (`Newsreader` / `Lora` / `DM Sans`), and `IBM Plex Mono` `tabular-nums` metadata.
2. **Editorial Structure & Restraint**
   - Open with an asymmetric top folio bar + left-accented **Executive Summary** box so key decisions are scannable in 10 seconds.
   - Use a sticky side **Table of Contents** (on wide screens, collapsing cleanly on narrow viewports / hidden or formatted cleanly in print), numbered `01 / SECTION` headings, hairline table rules (`th` uppercase tracked monospace, numeric cells right-aligned or `tabular-nums`), and inline custom SVG figures/charts for quantitative points.
   - Never inject fake filler benchmarks, stock Lorem Ipsum, or noisy SaaS marketing cards inside an analytical document.
3. **Native PDF & Document Writing (`design_export_pdf` + Markdown / DOCX)**
   - **Native PDF creation**: Write formatted HTML (via `design_scaffold { template: "document" }` or bespoke markup) and convert it natively on disk to a real binary `.pdf` file via **`design_export_pdf { path: "docs/report.pdf", htmlPath }`** (or pass `html` inline in one call). Zenith prints via Chromium honoring `@page` margins & backgrounds and previews the `.pdf` live on the Preview Board automatically.
   - When the user asks for `.md` / structured specs / `.docx` (e.g. `python-docx`), write cleanly using workspace tools and verify output.
4. **Verify**
   - Audit via `design_validate { path, kind: "document" }` and open live on Preview Board (`design_preview { action: "open", path }`).
