---
id: web-games
title: Browser games
use: The loop, state, input, collisions and feedback that make a browser game work and feel right.
sources: Zenith harness; common game-loop practice (fixed order update, delta time)
---
- One loop: `requestAnimationFrame` (or `renderer.setAnimationLoop`) → `dt = min(seconds since the last frame, 0.05)` → update → render. Everything that moves is multiplied by dt, so speed does not depend on the frame rate.
- One state object with clear phases (`menu`, `playing`, `paused`, `over`). The world updates only while playing. Starting, pausing, losing and restarting each have one function, and restart really resets everything.
- Input is collected in handlers (the set of pressed keys, pointer position, buttons) and read in update; nothing moves inside an event handler. Release all keys on `blur`. Pointer lock for a first-person view, with Esc to leave.
- A fixed order in update: input → player → enemies → projectiles → collisions → spawning → camera → HUD.
- Collisions with simple shapes (circles, spheres, boxes), a distance check before anything finer; everything stays inside the bounds of the world.
- Entities live in arrays; dead ones are marked and removed once per frame. Bullets and particles are reused from a pool.
- Feel comes from feedback: every hit, shot, pick-up and injury gets a sound, a flash, a shake or a number in the same frame. Nothing important happens silently.
- Difficulty rises in small steps, the first thirty seconds are easy, and the player always knows why they lost.
- The HUD is HTML over the canvas (health, ammunition, score, wave), updated only when a value changes.
- Sound through the Web Audio API, started on the first input of the user (browsers block it before that). Generated tones are enough for effects.
- Numbers to tune are in one place, the shared file: speeds, health, damage, spawn rates.
- Check by playing through code: start a game from the menu in page_check, let a few seconds pass, and read back that the state moved on (enemies spawned, the score can change, losing leads to the end screen).
