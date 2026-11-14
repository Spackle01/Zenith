---
id: visual-qa
title: Visual checks by measurement
use: Find visual defects by measuring (overflow, overlap, contrast, broken pictures, misplaced 3D), then look once
sources: WCAG 2.2 contrast definition; vercel-labs/web-interface-guidelines; pbakaus/impeccable (Apache-2.0)
---
The page can tell you where everything is, and one look confirms it.

**Start with page_audit.** One call measures every view (for a deck `slides: 10`; otherwise `views: [...]`) and returns the findings: text outside the window or cut off, overlapping texts, contrast, very small text, pictures that fail or are stretched, sideways scrolling, empty views, console errors. Run it once at the default size and, if the result must work on small screens, once more at 1280×720. That replaces dozens of single looks.

**Then look once.** page_check with `screenshot: true` shows you the page; a model that cannot see pictures is given a description written by one that can. The numbers find what is broken, the look finds what is plain, unbalanced or off in a way no number shows. One look at the finished page, not one after every change.

What the audit cannot measure you measure yourself with a page_check expression (`getBoundingClientRect()` and `getComputedStyle()` answer most questions). The full list, for reference:

- **Overflow**: `scrollWidth > clientWidth` or `scrollHeight > clientHeight` on a text block or container means clipped content. `document.documentElement.scrollWidth > innerWidth` means the page scrolls sideways.
- **Off stage**: a visible element whose box leaves the stage or the window.
- **Overlap**: two text elements whose boxes intersect although neither contains the other.
- **Too small**: a computed font size below 16 px on a page, below 20 px on a slide stage 1080 px high; click targets below 24 px.
- **Contrast**: from the computed `color` and the real background, ratio = (L1 + 0.05) / (L2 + 0.05) with relative luminance. Below 4.5 for text, or below 3 for large text, is a defect. Text over a picture needs a plain area or a scrim.
- **Pictures**: broken (`img.complete && img.naturalWidth === 0`); stretched (the ratio of the box differs from the natural ratio by more than 2% without `object-fit`).
- **Empty views**: a slide or section with no visible text and no picture; a canvas that page_check reports as not drawn.
- **Sameness and leftovers**: the same layout on every view; placeholder text ("Lorem", "TODO", "Title here"); the tells listed in design-direction.
- **Motion**: once the entrance has played (check again after 1.5 s) every element is at full opacity and inside the stage; nothing keeps moving that should rest.
- **3D**: each part's box (`new THREE.Box3().setFromObject(part)`) against the anchors and sizes in the shared file; the lowest point sits on the ground; the subject is inside the camera's view.

A finding of the audit is a measurement, not a verdict: judge each one (a decorative page number may be faint on purpose) and report the ones that harm the user.
