---
id: threejs-performance
title: three.js performance
use: A smooth 3D scene: draw calls, instancing, texture sizes, lights
sources: discoverthreejs.com tips and tricks; emalorenzo/three-agent-skills (MIT)
---
- Cap ~100 draw calls, 200,000 triangles on laptop (half phone); calls matter more. Merge same-material static meshes into one BufferGeometry; batch repeats with `InstancedMesh` (`instanceMatrix.needsUpdate = true` after `setMatrixAt`). Share materials/textures.
- Bake canvas textures once; reuse smallest power-of-two (256–1024, 2048 hero only), mipmaps, `anisotropy` 4–8 angled.
- Cap pixel ratio at 2 (1.5 weak). Skip full-screen post passes; prefer `antialias: true` over FXAA.
- ≤3 lights (`intensity = 0` to hide, not add/remove); ≤1 tight shadow map (`shadowMap.autoUpdate = false` after frame 1 if static).
- Static meshes: `matrixAutoUpdate = false`, `updateMatrix()` once. Zero per-frame allocations (reuse vectors/colours/matrices); animate via vertex shader or uniforms/matrices, never rebuild geometry.
- Render on input/animation; pause hidden. Dispose removed `geometry`, `material`, `texture`.
- Report `renderer.info.render.calls` and `.triangles` via page_check; strip AxesHelper, GridHelper, Stats.
