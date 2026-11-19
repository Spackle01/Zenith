---
id: threejs-scene
title: three.js scene set-up
use: Renderer, camera, light and colour so a scene looks right from the first frame
sources: discoverthreejs.com tips and tricks; emalorenzo/three-agent-skills (MIT); three.js manual (MIT)
---
- Shared file: 1 unit = 1 m, +Y up, +X right, +Z toward viewer, ground y = 0, subject near origin; never rescale scene.
- `new THREE.WebGLRenderer({ canvas, antialias: true })`, `setPixelRatio(Math.min(devicePixelRatio, 2))`, `outputColorSpace = THREE.SRGBColorSpace`, `toneMapping = THREE.ACESFilmicToneMapping`, `toneMappingExposure` ~1, `setAnimationLoop(tick)`.
- `SRGBColorSpace` on `map`/`emissiveMap`; linear for normal, roughness, metalness, AO.
- FOV 35–50 objects, 60–75 first-person; tight near/far (e.g. 0.1, 100). Call `updateProjectionMatrix()` on changes; on resize set `camera.aspect` and `renderer.setSize()`.
- Frame `new THREE.Box3().setFromObject(obj)`: aim at centre, distance `radius / Math.sin(fovInRadians / 2)` + margin (~70% fill, unclipped).
- ≤3 lights: key DirectionalLight, HemisphereLight (sky/ground), optional rim; `scene.environment` for PBR. ≤1 shadow caster (tight camera, 1024–2048, `shadow.bias` ~−0.0005), or soft dark disc.
- Damp orbit; clamp distance and polar angle above ground. Blank canvas: check console, lights, range, camera inside subject.
- Disk open (no ES modules): classic build in `lib/` (r159 last global `build/three.min.js`) + ~40-line orbit helper (drag updates 2 angles + distance).
