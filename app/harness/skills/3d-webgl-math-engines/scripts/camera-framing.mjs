#!/usr/bin/env node
// Deterministic 3D camera framing & clip-plane calculator from bounding-sphere radius.
// Usage: node camera-framing.mjs [--radius 2.5] [--fov 45] [--aspect 1.7778] [--fill 0.72]

const args = process.argv.slice(2);
const num = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] != null ? Number(args[i + 1]) : fallback;
};

const radius = Math.max(0.001, num('--radius', 2.5));
const fovDeg = Math.max(10, Math.min(120, num('--fov', 45)));
const aspect = Math.max(0.25, Math.min(4, num('--aspect', 16 / 9)));
const fill = Math.max(0.2, Math.min(0.95, num('--fill', 0.72)));

const vFovRad = (fovDeg * Math.PI) / 180;
const hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * aspect);
const limitingHalfFov = Math.min(vFovRad, hFovRad) / 2;

const distance = radius / (fill * Math.sin(limitingHalfFov));
const near = Math.max(0.01, Number(((distance - radius * 1.35) * 0.25).toFixed(4)));
const far = Number((distance + radius * 8).toFixed(3));

console.log(JSON.stringify({
  radius,
  fovDeg,
  aspect: Number(aspect.toFixed(4)),
  fill,
  distance: Number(distance.toFixed(4)),
  near,
  far,
  depthRatio: Number((far / near).toFixed(1)),
}, null, 2));
