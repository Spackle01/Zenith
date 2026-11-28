---
id: 3d-and-generative-craft
title: 3D WebGL, Generative Modular Systems & Dimensional Type
use: Build real-time 3D Three.js/WebGL2 scenes, Bauhaus/Swiss-Pop modular geometric grids, metaball UI, and beveled 3D-extruded vector typography
sources: Three.js PBR studio craft, Bauhaus/Swiss modular grid systems, dimensional vector typography
---
Use this skill whenever a design calls for **real-time 3D sculpture, generative modular geometric art, playful Swiss-Pop color blocking, or beveled/extruded dimensional lettering** — never settle for flat generic rectangles when the brief wants visual magic.

## 1. Interactive 3D Web Scenes (Three.js PBR + Graceful Fallback)
- Start with `design_scaffold { template: "3d", path: "hero-3d.html", title: "..." }` for a ready-to-customize Three.js ESM studio stage (`PCFSoftShadowMap`, `ACESFilmicToneMapping`, pointer parallax + drag-to-orbit, `prefers-reduced-motion`, and automatic offline Canvas2D lit-3D fallback).
- **Studio Lighting Recipe**: Pair `HemisphereLight` (sky/ground fill) + shadow-casting `DirectionalLight` key + contrasting `PointLight` rim light on a saturated studio cyclorama or matte pedestal (`CylinderGeometry` / curved backdrop).
- **Rich Materials**: Use `MeshPhysicalMaterial` (`clearcoat`, `transmission`, `thickness`, `roughness`, `metalness`, `iridescence`) for frosted glass discs, glossy spheres, anodized rings, ceramic pedestals, or chrome sculptures — customize geometry (`LatheGeometry`, `ExtrudeGeometry`, `TorusKnotGeometry`, `TubeGeometry`, procedural vertex displacement) to match the exact brand!
- **Scroll & Pointer Choreography**: Couple camera orbit, object separation (exploded layers), or lighting shift to pointer position or scroll progress cleanly.

## 2. Bauhaus & Swiss-Pop Generative Modular Vector Systems
- **Quarter-Circle / Semicircle Modular Tiles**: Build crisp interlocking tile grids in inline SVG (`<path d="M x y A r r 0 0 1 ...">`, clipped `<g>` cells) using a deterministic seeded palette (e.g. cobalt + ice blue + charcoal + off-white, or the active `DESIGN.md` ramp).
- **Swiss-Pop Graphic Tiles**: Combine concentric U-arches, diagonal hatch `<pattern>` strips, thick rounded-cap ribbon loops (`stroke-linecap="round"`), 4-lobe clover blooms, split high-contrast typography tiles (`A | a`), and metaball/gooey interactive sliders (SVG `<feGaussianBlur>` + `<feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9" />`).

## 3. Dimensional / Beveled / Extruded Chromatic Typography
- **Beveled 3D Vector Lettering**: Layer crisp inline SVG letterforms with: (1) offset dark extrusion shadow, (2) inner/outer bevel facet polygons filled with complementary palette colors (e.g. coral, teal, mustard, cream), (3) crisp dark structural stroke, and (4) subtle architectural vertical cadence lines or micro-ticks.
- **Custom Installable Fonts**: Whenever a project needs its own playable, typeable display alphabet (geometric, brutalist, liquid, spiky, modular, alien, or 100% hand-drawn SVG letterforms), forge a real `.ttf` with `design_font { action: "build", ... }` and load it via `@font-face`.

## 4. Zero-Sameness Guarantee
- Pick ONE authentic visual world per project (3D PBR studio, Bauhaus modular tile grid, Swiss-Pop graphic collage, beveled dimensional lettering, editorial monograph, tactile hardware, or brutalist monolith) — never mix unrelated gimmicks or recycle the same layout twice.
