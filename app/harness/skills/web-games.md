---
id: web-games
title: Browser games
use: Loop, state, input, collisions and feedback for a browser game
sources: Zenith harness; common game-loop practice (fixed order update, delta time)
---
- Loop: `requestAnimationFrame` or `setAnimationLoop` → `dt = min(elapsed, 0.05)` → update(dt) → render.
- State: `menu`, `playing`, `paused`, `over` (update world only in `playing`); functions for start, pause, lose, restart (resets all).
- Input handlers only record keys/pointer/buttons; read in update, clear on `blur`. First-person: pointer lock, Esc exits.
- Order: input → player → enemies → projectiles → collisions → spawning → camera → HUD.
- Simple hit shapes (circle/sphere/box), distance check first; enforce bounds. Sweep dead entities once/frame; pool bullets/particles.
- Same-frame feedback (sound, flash, shake, number) on hit, shot, pickup, injury. Gentle difficulty ramp (first 30 s easy); show loss reason.
- HTML HUD over canvas (health, ammo, score, wave); update changed values only. Init Web Audio on first input (generated tones fine).
- Centralise tuning in 1 file (speeds, health, damage, spawn rates).
- page_check: start from `menu`, wait, confirm enemies spawn, score changes, losing shows `over`.
