---
id: concept-stress-test
title: Concept stress test
use: Adversarial pre-mortem and assumption check before committing to a concept, design direction, or technical approach
sources: Jeffallan/claude-skills the-fool (MIT); obra/superpowers brainstorming (MIT)
---
Challenge a promising direction before builders spend time on it. Keep every user requirement intact while cutting fragility and bloat.

- **Steelman first:** Restate the proposed concept in its strongest one-sentence form so you attack the real idea, never a strawman.
- **Pre-mortem (6 months / first launch failure):** Assume the piece failed completely in front of a first-time user. List the top three concrete reasons (broken critical path, slow load, unclear hierarchy, unbuildable scope in budget).
- **Expose hidden assumptions:** Flag unstated dependencies (network APIs, rare fonts, heavy 3D assets, missing data, browser blocking) and name the fallback if each fails.
- **Constraint inversion:** Ask what breaks if content doubles or shrinks to mobile, if scripts run offline from `file://`, or if a user only reads headlines for 5 seconds.
- **Cut low-leverage weight:** Strip any extra feature that adds complexity without sharpening the core idea; keep one signature upgrade that earns its cost.
- **Verdict format:** Return concrete adjustments (keep, sharpen, replace, drop) — never vague doubt without a better alternative.
