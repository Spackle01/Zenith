#!/usr/bin/env node
// Deterministic GIF timing & palette budget calculator for gifenc pipelines.
// Usage: node gif-encode-helper.mjs [--fps 20] [--frames 60] [--width 640] [--height 360] [--colors 128]

const args = process.argv.slice(2);
const num = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] != null ? Number(args[i + 1]) : fallback;
};

const rawFps = Math.max(1, Math.min(50, num('--fps', 20)));
const frames = Math.max(1, Math.round(num('--frames', 60)));
const width = Math.max(16, Math.round(num('--width', 640)));
const height = Math.max(16, Math.round(num('--height', 360)));
const colors = Math.max(2, Math.min(256, Math.round(num('--colors', 128))));

// GIF89a stores centiseconds (10ms ticks); browsers clamp < 20ms to 100ms.
let delayMs = Math.round(1000 / rawFps / 10) * 10;
let clampedWarning = null;
if (delayMs < 20) {
  delayMs = 20;
  clampedWarning = 'Requested FPS > 50 produces <20ms delay, which browsers clamp to 100ms; clamped to 20ms (50fps max, 20-25fps recommended).';
}
const effectiveFps = Number((1000 / delayMs).toFixed(2));
const durationSec = Number(((frames * delayMs) / 1000).toFixed(2));
const bitsPerPixel = Math.ceil(Math.log2(colors));
const rawIndexedKB = Math.round((width * height * frames) / 1024);
const estLzwKB = Math.round(rawIndexedKB * (0.18 + (bitsPerPixel / 8) * 0.25));

console.log(JSON.stringify({
  width,
  height,
  frames,
  colors,
  delayMs,
  effectiveFps,
  durationSec,
  estGifSizeKB: estLzwKB,
  recommendedFormat: colors <= 128 ? 'rgb444' : 'rgb565',
  ...(clampedWarning ? { warning: clampedWarning } : {}),
}, null, 2));
