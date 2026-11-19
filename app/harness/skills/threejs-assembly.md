---
id: threejs-assembly
title: 3D assembly and placement
use: Parts built by different agents sit exactly right: space, anchors, pivots, measuring
sources: discoverthreejs.com (transformations, scene graph); three.js manual (MIT)
---
- Metres, +Y up, ground y = 0. Deliver identity-transform Group unless contracted; only assembler places it.
- Origin at attachment point; place with `group.position.copy(anchor)`.
- Put exact anchors/directions in shared file (`ANCHORS.stemTop = [0, 0.62, 0]`, `azimuthDeg`). Owners end geometry at anchors; dependents read, never copy, numbers. Share computed-shape functions (`stemPoint(t)`), height, radii, thickness; derive other sizes.
- Group co-moving parts (relative child transforms). Hinges: origin at pivot via `geometry.translate` or pivot Group.
- Overlap or offset touching parts by 0.001 (avoid coplanar flicker).
- Expose read-only `window.__scene = { THREE, scene, camera, parts }`. Check via page_check (`new THREE.Box3().setFromObject(part)`): lowest y = 0 (±0.005), origins ≤0.005 of anchors, no stray nested boxes, full model in frame; report numbers.
