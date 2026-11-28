---
id: 3d-webgl-math-engines
name: 3d-webgl-math-engines
title: 3D WebGL, Math Video & Offline Rendering Engines
use: Use when building 3D scenes, math animations, or headless renders with Three.js, Babylon.js, Lume, Manim, Blender bpy, or Godot. Do not use for 2D DOM animations or static SVG diagrams.
license: MIT
tags:
  - 3d
  - webgl
  - threejs
  - babylonjs
  - lume
  - manim
  - blender
  - godot
triggers:
  - three.js scene
  - babylon.js engine
  - lume html 3d
  - manim math animation
  - blender python bpy headless
  - godot gdscript scene
rules:
  - Always dispose GPU geometries, materials, textures, and render targets on teardown; never leak WebGL contexts.
  - Set camera near/far clip planes tightly around scene bounds to avoid z-fighting; never use near=0.0001 with far=100000.
  - Drive real-time loops with clamped delta time (dt <= 0.05s) and headless renders with explicit frame counts.
---

# 3D, WebGL & Math/Offline Rendering Router

Distills scene abstractions, GPU/memory invariants, and CLI workflows from `mrdoob/three.js`, `BabylonJS/Babylon.js`, `lume/lume`, `ManimCommunity/manim`, `blender/blender`, and `godotengine/godot`.

## Engine Selection Matrix

| Goal | Engine | Core Abstraction | Load Reference |
|---|---|---|---|
| Lightweight custom WebGL/WebGPU scenes, shaders, product viewers | `three.js` (`mrdoob/three.js`) | `Scene` + `PerspectiveCamera` + `WebGLRenderer` + `InstancedMesh` | `references/three-babylon-lume.md` |
| Full web 3D engine (PBR, physics, shadows, GUI, NodeMaterial) | `Babylon.js` (`BabylonJS/Babylon.js`) | `Engine` + `Scene` + `TransformNode` + `ThinInstance` | `references/three-babylon-lume.md` |
| Declarative 3D mixed with HTML/CSS/DOM elements | `lume` (`lume/lume`) | `<lume-scene>` + `<lume-node>` + `<lume-box>` custom elements | `references/three-babylon-lume.md` |
| Programmatic math/algorithm explainer videos | `manim` (`ManimCommunity/manim`) | `Scene.construct()` + `VGroup` + `ValueTracker` + `Transform` | `references/manim-blender-godot.md` |
| Photoreal offline renders, procedural meshes, glTF/FBX baking | `blender` (`blender/blender`) | `blender --background --python script.py` + `bpy` / `bmesh` | `references/manim-blender-godot.md` |
| Native/web 2D+3D games & interactive simulations | `godot` (`godotengine/godot`) | Node Scene Tree + `.tscn` + GDScript signals/`Tween` | `references/manim-blender-godot.md` |

## Deterministic Helper Script

- Run `node scripts/camera-framing.mjs --radius 2.5 --fov 45 --fill 0.72` (via `get_skill { id: "3d-webgl-math-engines", file: "scripts/camera-framing.mjs" }`) to compute exact camera distance, near/far clip planes, and vertical/horizontal frustum span from a bounding sphere radius.

## Hard Rules

- **NEVER** allocate `Vector3`, `Matrix4`, or geometries inside the `requestAnimationFrame` / `_process` loop — hoist scratch objects outside.
- **ALWAYS** enable ACES filmic tone mapping + sRGB output color space for PBR scenes (Three.js: `ACESFilmicToneMapping` + `SRGBColorSpace`; Babylon: `imageProcessing.toneMappingEnabled = true`).
- **ALWAYS** iterate Manim at low quality (`manim -pql`) first, then final render at `-pqh` / `-pqk`.
- **NEVER** call `bpy.ops.*` in tight loops in Blender — mutate `bmesh` or `mesh.vertices` directly (100x faster, no context-poll errors in headless mode).
