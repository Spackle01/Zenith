---
id: threejs-shaders-fx
title: Three.js shaders and post-fx
use: Write custom GLSL shaders, uniforms, and selective EffectComposer post-processing without blowing budgets or washing out frames
sources: CloudAI-X/threejs-skills threejs-shaders & threejs-postprocessing (MIT)
---
Use shaders and post-processing deliberately to add physical depth or signature effects while keeping frame times fast and readable.

- **Linear color space alignment:** Match `ShaderMaterial` uniforms and vertex/fragment conversions to `renderer.outputColorSpace` (`THREE.Color` hex values convert automatically to linear space inside uniforms; apply output color space conversion only at the final composite pass).
- **Minimal clean GLSL:** Keep fragment loops bounded with constants, avoid branch divergence per pixel, pass precomputed values through `varying`, and guard divide-by-zero (`max(len, 1e-5)`) so drivers across Intel/NVIDIA/Apple compile cleanly.
- **Extend PBR cleanly with `onBeforeCompile`:** Inject custom vertex displacement or rim lighting into `MeshStandardMaterial` chunks instead of rebuilding shadow maps and PBR lighting from scratch.
- **Single output tone-mapping discipline:** When using `EffectComposer`, set `renderer.toneMapping = THREE.NoToneMapping` (or use `OutputPass` once at chain end) so tone mapping and sRGB gamma never apply twice.
- **Restrained selective bloom:** Set high luminance threshold (`>= 0.85`) and low strength (`0.25–0.45`) with `HalfFloatType` render targets so only emissive highlights glow and crisp text/geometry never turn milky.
- **Clean up render targets:** Dispose custom `ShaderMaterial`, `EffectComposer`, `WebGLRenderTarget`, and pass resources when views unmount or rebuild.
