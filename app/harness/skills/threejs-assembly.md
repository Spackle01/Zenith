---
id: threejs-assembly
title: 3D assembly and placement
use: Make parts built by different agents sit exactly where they belong: shared space, anchors, pivots, and measuring the result.
sources: discoverthreejs.com (transformations, scene graph); three.js manual (MIT)
---
Parts built by different people fit only if they agree on where things are. Decide it once, in numbers, and measure the result.

- One world: every part is authored in the same space (metres, +Y up, ground at y = 0) and hands over a Group whose own position, rotation and scale stay at identity unless the contract says otherwise. Whoever assembles the scene places the groups; a part never places itself "about right".
- Local origin = attachment point. Build each part so that its origin is where it attaches: a leaf's origin is where it joins the stem, a wheel's origin is its axle, a character's origin is between the feet. Placing it is then one `group.position.copy(anchor)`.
- Anchors: the shared file lists every meeting point by name with exact coordinates and, where direction matters, a direction or rotation: `ANCHORS.stemTop = [0, 0.62, 0]`, `ANCHORS.leaf[1] = { at: [0.004, 0.31, 0], azimuthDeg: 140 }`. The part that owns an anchor guarantees that its geometry really ends there; the part that attaches reads the anchor and never repeats the number.
- When a shape is computed (a curved stem, a terrain), provide a function for its points as well (`stemPoint(t)` returns the centre at height fraction t), so that others attach to the real curve and not to an assumption.
- Sizes are in the shared file too: overall height, radii, thickness. Everything else is derived from them.
- Hierarchy: what moves together hangs on a common Group. A child's transform is relative to its parent; moving the parent moves the assembly.
- Pivots: rotation happens around the local origin. To hinge a door, shift the geometry (`geometry.translate`) so that the hinge lies at the origin, or wrap it in a Group placed at the hinge.
- Touching parts overlap by a millimetre or are offset by 0.001; faces in the same plane flicker.
- Measure, do not look. After assembly, read in the running page (page_check expression) `new THREE.Box3().setFromObject(part)` for each part and compare with the contract: the lowest point of the model is at y = 0 (±0.005); each attached part's origin is within 0.005 of its anchor; no part's box sits unexpectedly inside another's; the whole is inside the camera's frame. Put the numbers into the report.
- For that, the page exposes a read-only handle such as `window.__scene = { THREE, scene, camera, parts }`.
