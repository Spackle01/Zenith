---
id: threejs-interaction
title: Three.js interaction and controls
use: Build smooth 3D camera controls, raycast picking, animation mixing, responsive resize, and clean GPU disposal
sources: CloudAI-X/threejs-skills threejs-interaction & threejs-animation (MIT)
---
Make interactive 3D viewports feel physically grounded without camera clipping, sluggish raycasting, or GPU leaks.

- **Clamped damped camera controls:** Enable `controls.enableDamping = true` (`dampingFactor = 0.05–0.08`) with explicit `minDistance`, `maxDistance`, and `maxPolarAngle` (usually `Math.PI * 0.48` above ground planes) so users never flip under the floor or clip inside meshes. Call `controls.update()` every animation frame.
- **Scoped raycasting:** Test intersections only against an explicit `pickables` array (`raycaster.intersectObjects(pickables, false)` when non-recursive) instead of traversing the entire scene graph with skyboxes and particles; ignore pointer drags (`movedPx > 5`) on click/select.
- **Frame-rate independent motion:** Drive animations and camera focus transitions with clamped `clock.getDelta()` (`Math.min(dt, 0.05)`) and exponential smoothing (`THREE.MathUtils.damp(cur, target, lambda, dt)`), never raw per-frame `+=` steps.
- **Safe resize without distortion:** Observe container bounds with `ResizeObserver`, update `camera.aspect = width / height`, call `camera.updateProjectionMatrix()`, cap `renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))`, and resize composer targets if used.
- **Clean lifecycle disposal:** On view rebuild or unload, cancel `requestAnimationFrame`, detach event listeners, traverse objects to `geometry.dispose()`, `material.dispose()`, `texture.dispose()`, and `renderer.dispose()`.
