---
id: procedural-3d
title: Procedural shapes and materials
use: Model and texture in code: profiles, variation, PBR materials, canvas textures
sources: three.js manual (MIT); discoverthreejs.com
---
Code-made shapes look real when they have the irregularity of real things.

**Geometry**
- Build from profiles: `LatheGeometry` for anything turned (vases, bottles), `TubeGeometry` along a `CatmullRomCurve3` for anything grown or bent, `ExtrudeGeometry` from a `Shape` for flat cut-outs, a displaced plane for leaves, petals, cloth and terrain.
- Thin things (petals, leaves, paper) are single surfaces with `side: THREE.DoubleSide`, bent across and along; a flat plane never looks organic.
- Repeat by rule, with variation: the golden angle of 137.5° for petals and seeds, rings with an offset, each part ±5–10% in size, tilt and colour from a seeded random number generator, so the result is the same on every load.
- Many segments where the silhouette curves, few where it is straight; `computeVertexNormals()` after moving vertices. UVs on purpose: u across, v along the growth, so textures follow the form.

**Materials**
- `MeshStandardMaterial`, or `MeshPhysicalMaterial` for sheen, clearcoat and transmission. Roughness does most of the work: almost nothing real is below 0.25 or perfectly even. Metalness is 0 or 1, rarely between.
- Paint on a canvas once: a base colour, then soft variation at low alpha (large blotches, fine speckle, veins or fibres along v); derive the roughness map and a bump or normal map from the same drawing.
- Darker and more saturated where parts meet or overlap, lighter toward tips and edges. Thin translucent parts: a lighter, warmer emissive tone at low intensity, or `transmission` and `sheen`.
- Vertex colours can stand in for ambient occlusion (darker near joints and the ground) when a real map is too much.
- An environment map gives reflections and soft fill; without one, PBR materials look flat and grey.
