# Three.js, Babylon.js & Lume Web 3D Patterns

## `mrdoob/three.js`

- **Renderer & PBR baseline:**
  - `renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))`
  - `renderer.outputColorSpace = THREE.SRGBColorSpace`
  - `renderer.toneMapping = THREE.ACESFilmicToneMapping`
  - Use `PMREMGenerator` + `RoomEnvironment` (or HDR envMap) so metallic/roughness PBR materials do not render black.
- **Draw-call discipline:** merge static geometry or use `THREE.InstancedMesh` for >50 repeated meshes (target <100 draw calls on web).
- **Dispose contract:** on unmount, traverse the scene and call `.dispose()` on every `geometry`, `material`, and `texture`, then `renderer.dispose()`.

## `BabylonJS/Babylon.js`

- **Lifecycle:**
  ```js
  const engine = new BABYLON.Engine(canvas, true, { preserveDrawingBuffer: false, stencil: true });
  const scene = new BABYLON.Scene(engine);
  engine.runRenderLoop(() => scene.render());
  window.addEventListener('resize', () => engine.resize());
  // Teardown: scene.dispose(); engine.dispose();
  ```
- **Performance:** use `mesh.thinInstanceAdd(matrix)` for static/instanced crowds, `scene.freezeActiveMeshes()` for static architectural scenes, and `scene.createDefaultEnvironment()` for instant IBL lighting.
- **Coordinate system:** Babylon defaults to **left-handed** (`+Z` into screen); set `scene.useRightHandedSystem = true` when matching glTF/Three.js math directly.

## `lume/lume` (Declarative HTML 3D Custom Elements)

- Register elements once with `lume.defineAllElements()`.
- Compose scenes in HTML/JSX without imperative Three.js boilerplate:
  ```html
  <lume-scene webgl shadowmap-type="pcfsoft" style="width:100%;height:100vh">
    <lume-camera-rig active distance="600"></lume-camera-rig>
    <lume-ambient-light intensity="0.5"></lume-ambient-light>
    <lume-point-light position="200 -200 300" intensity="800"></lume-point-light>
    <lume-box size="120 120 120" rotation="20 45 0" color="#38bdf8" roughness="0.25"></lume-box>
  </lume-scene>
  ```
- **Trap:** `<lume-scene>` needs an explicit non-zero CSS width & height; use `align-point="0.5 0.5 0.5"` and `mount-point="0.5 0.5 0.5"` to center children cleanly.
