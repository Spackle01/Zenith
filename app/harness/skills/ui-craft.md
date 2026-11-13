---
id: ui-craft
title: Interface craft
use: The details of states, focus, feedback and wording that make an interface feel finished.
sources: vercel-labs/web-interface-guidelines; pbakaus/impeccable (Apache-2.0)
---
- Keyboard: every action can be reached by keyboard; a visible focus ring (`:focus-visible`) that is never removed.
- Targets: at least 24 px, 44 px for touch; enlarge the hit area when the visual is smaller.
- States: every control has rest, hover, active, focus and disabled; hover and active have more contrast than rest. A loading button keeps its label and shows an indicator.
- Feedback within 100 ms of every press; anything longer than 300 ms shows progress.
- Destructive actions ask for confirmation or offer undo.
- Words: a button names its action ("Save changes", not "OK" or "Submit"); an error says what failed, why, and what to do next; no apologies and no exclamation marks.
- Empty, loading and error states are designed, not left blank.
- Forms: a label for every field (clicking it focuses the field); 16 px input text on mobile; never block paste or zoom.
- Native elements first (`button`, `a`, `label`, `input`, `dialog`); ARIA only where no native element exists.
- Pictures have width and height set (no layout jump) and alt text; decoration is hidden from screen readers.
- Borders and shadows together give crisp edges; on dark grounds a semi-transparent border.
- Nested corners are concentric: inner radius = outer radius − padding.
- Nothing essential is revealed by hover alone.
- Check at 375, 768, 1280 and 1920 px wide before calling it done.
