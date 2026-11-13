---
id: threejs-performance
title: three.js performance
use: Keep a 3D scene smooth: draw calls, instancing, texture sizes, lights, and what to measure.
sources: discoverthreejs.com tips and tricks; emalorenzo/three-agent-skills (MIT)
---
Budget first, then build: a scene that is smooth on an ordinary laptop stays under about 100 draw calls and 200,000 triangles; a phone gets half.

- Draw calls matter more than triangles. Merge static geometry that shares a material into one BufferGeometry; use `InstancedMesh` for anything repeated (petals, leaves, trees, particles) and set `instanceMatrix.needsUpdate = true` after `setMatrixAt`.
- Share materials and textures between meshes; every distinct material is another shader program and another draw call.
- Textures: power-of-two sizes, the smallest that looks right (256–1024 for most things, 2048 only for a hero surface). Generate them once on a canvas and reuse them. Mipmaps on; `anisotropy` 4–8 for surfaces seen at an angle.
- Pixel ratio capped at 2 (1.5 on weak devices). Full-screen post-processing passes are expensive; built-in `antialias: true` is cheaper and looks better than FXAA.
- Lights: three or fewer. Do not add or remove lights while running (shaders recompile); set `intensity = 0` instead. One shadow map at most, fitted tightly; a static scene can set `shadowMap.autoUpdate = false` after the first frame.
- Static objects: `matrixAutoUpdate = false`, then `updateMatrix()` once.
- The render loop allocates nothing: vectors, colours and matrices are created outside and reused.
- Animate in the vertex shader or by updating a few uniforms and matrices, never by rebuilding geometry every frame.
- Render on demand when nothing moves (after input, or while an animation runs); pause when the tab is hidden.
- Dispose what you remove: `geometry.dispose()`, `material.dispose()`, `texture.dispose()`.
- Measure: `renderer.info.render.calls` and `.triangles`, read through page_check, go into the report. No helpers (AxesHelper, GridHelper, Stats) in the result.
