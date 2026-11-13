---
id: threejs-scene
title: three.js scene set-up
use: Renderer, camera framing, light and colour settings that make a three.js scene look right from the first frame.
sources: discoverthreejs.com tips and tricks; emalorenzo/three-agent-skills (MIT); three.js manual (MIT)
---
- Units and axes: 1 unit = 1 metre, +Y up, +X right, +Z toward the viewer; the ground is y = 0 and the piece stands around the origin. Write this at the top of the shared file. Never scale a whole scene to "fix" a size.
- Renderer: `new THREE.WebGLRenderer({ canvas, antialias: true })`, `setPixelRatio(Math.min(devicePixelRatio, 2))`, `outputColorSpace = THREE.SRGBColorSpace`, `toneMapping = THREE.ACESFilmicToneMapping` with `toneMappingExposure` near 1. Drive frames with `renderer.setAnimationLoop(tick)`.
- Colour: colour textures (`map`, `emissiveMap`) get `texture.colorSpace = THREE.SRGBColorSpace`; normal, roughness, metalness and AO maps stay linear.
- Camera: fov 35–50 for objects, 60–75 for first person; near and far as tight as the scene allows (for example 0.1 and 100). After changing fov, aspect, near or far call `updateProjectionMatrix()`.
- Framing: take the subject's box (`new THREE.Box3().setFromObject(obj)`), aim at its centre and set the distance to `radius / Math.sin(fovInRadians / 2)` plus a margin, so that the subject fills about 70% of the view and nothing is cut off.
- Resize: on `resize` set `camera.aspect`, call `updateProjectionMatrix()` and `renderer.setSize()`.
- Light: three lights at most. A key DirectionalLight, a soft fill (HemisphereLight with a sky and a ground colour), optionally a rim light from behind. An environment map on `scene.environment` makes PBR materials look right at once.
- Shadows only where they matter: one shadow-casting light, a map of 1024–2048, the shadow camera fitted closely around the subject, `shadow.bias` about −0.0005. A soft dark disc under an object often does the job for free.
- Orbiting: damped rotation around the subject's centre with limits on distance and on the vertical angle (stay above the ground).
- A blank canvas means: no light, the subject outside the camera's range, the camera inside the subject, or an exception. Read the console first.
- From disk: a page opened by double-click cannot load ES modules. Store a classic build of three.js in `lib/` (r159 is the last release with a global `build/three.min.js`) and write small helpers such as orbit controls yourself (pointer drag changes two angles and a distance; about forty lines).
