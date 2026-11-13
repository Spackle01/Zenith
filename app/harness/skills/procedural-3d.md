---
id: procedural-3d
title: Procedural shapes and materials
use: Model and texture things in code so that they look real: profiles, variation, PBR materials and canvas textures.
sources: three.js manual (MIT); discoverthreejs.com
---
Shapes and surfaces made in code look real when they have the irregularity of real things.

**Geometry**
- Build from profiles: `LatheGeometry` for anything turned (vases, bottles), `TubeGeometry` along a `CatmullRomCurve3` for anything grown or bent, `ExtrudeGeometry` from a `Shape` for flat cut-outs, a displaced plane for leaves, petals, cloth and terrain.
- Thin things (petals, leaves, paper) are single surfaces with `side: THREE.DoubleSide`, bent in two directions: a cup across and a curl along. A flat plane never looks organic.
- Nature repeats with variation: place repeated parts by rule (the golden angle of 137.5° for petals and seeds, rings with an offset) and vary each one slightly in size, tilt and colour (±5–10%) from a seeded random number generator, so that the result is the same on every load.
- Many segments where the silhouette curves, few where it is straight. Call `computeVertexNormals()` after moving vertices.
- Write UVs on purpose: u across, v along the direction of growth, so that textures follow the form.

**Materials**
- `MeshStandardMaterial`, or `MeshPhysicalMaterial` for sheen, clearcoat and transmission. Roughness does most of the work: almost nothing real is below 0.25 or perfectly even. Metalness is 0 or 1, rarely between.
- Paint textures on a canvas, once: a base colour, then layers of soft variation drawn with low alpha (large blotches, fine speckle, veins or fibres along v). Derive a roughness map and a bump or normal map from the same drawing so that light reacts to the detail.
- Colour changes along a form: darker and more saturated where parts meet or overlap, lighter toward tips and edges.
- Thin translucent parts let a little light through: a lighter, warmer emissive tone at low intensity, or `transmission` and `sheen` on MeshPhysicalMaterial.
- Vertex colours can stand in for ambient occlusion (darker near joints and near the ground) when a real map is too much.
- An environment map gives reflections and soft fill; without one, PBR materials look flat and grey.
