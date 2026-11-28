#!/usr/bin/env node
// Deterministic damped harmonic spring LUT generator for CSS linear() & WAAPI keyframes.
// Usage: node spring-lut.mjs [--stiffness 260] [--damping 24] [--mass 1] [--samples 32]

const args = process.argv.slice(2);
const num = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] != null ? Number(args[i + 1]) : fallback;
};

const stiffness = Math.max(1, num('--stiffness', 260));
const damping = Math.max(0.1, num('--damping', 24));
const mass = Math.max(0.05, num('--mass', 1));
const samples = Math.max(8, Math.min(120, Math.round(num('--samples', 32))));

const dt = 1 / 240;
let x = 0, v = 0, t = 0;
const trace = [{ t: 0, x: 0 }];
const maxT = 6;

while (t < maxT) {
  const force = -stiffness * (x - 1) - damping * v;
  v += (force / mass) * dt;
  x += v * dt;
  t += dt;
  trace.push({ t, x });
  if (t > 0.08 && Math.abs(1 - x) < 0.001 && Math.abs(v) < 0.005) break;
}

const durationMs = Math.round(t * 1000);
const lut = [];
for (let i = 0; i <= samples; i++) {
  const targetT = (i / samples) * t;
  const idx = Math.min(trace.length - 1, Math.round(targetT / dt));
  lut.push(Number(trace[idx].x.toFixed(4)));
}
lut[0] = 0;
lut[lut.length - 1] = 1;

console.log(JSON.stringify({
  stiffness,
  damping,
  mass,
  durationMs,
  cssLinear: `linear(${lut.join(', ')})`,
  samples: lut,
}, null, 2));
