---
id: motion-sound-sync
title: Motion and sound sync
use: Synchronize visual cuts, motion curves, and procedural audio stems to a shared timing map and loudness target
sources: remotion-dev/skills audio-visualization conventions; ffmpeg ebur128 & WebAudio synthesis standards
---
Lock visual pacing to a measurable audio timeline so impacts, transitions, and voice cadence land on exact frames.

- **Single `timing.json` source of truth:** Record sample rate, FPS, tempo/beat grid frames, drop timestamps, cue frames, and voice in/out ranges before scene builders animate anything.
- **Synthesize clean WAV stems when no track exists:** Generate sample-accurate PCM WAV beds and SFX via Node/Python math or WebAudio offline rendering: sub-bass pulse synced to beat grid, filtered pink/white noise sweeps (150–400 ms) on scene transitions, crisp metallic/wood transients on UI actions.
- **Smooth reactive envelopes (never raw jitter):** Extract RMS or low/mid/high band energy per frame and apply asymmetric attack/decay smoothing (`attack = 0.35`, `release = 0.08`) before driving scale or glow.
- **Frequency separation and ducking:** Keep SFX transients in distinct bands from narration; duck background music by `-6` to `-10 dB` smoothly (`250 ms` ramp) around dialogue segments.
- **Check exact A/V mux and sync:** Combine stems with `ffmpeg`, inspect `ebur128` / `loudnorm` measurements targeting ~`-14 LUFS` integrated and true peak `<= -1 dBTP` (when audio exists), and verify key impact frames match `timing.json` within `<= 1` frame.
