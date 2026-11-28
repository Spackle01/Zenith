# Manim, Blender (`bpy`) & Godot Patterns

## `ManimCommunity/manim` (Math & Algorithm Animation)

- **Scene pattern:**
  ```python
  from manim import *
  class Demo(Scene):
      def construct(self):
          t = ValueTracker(0)
          dot = always_redraw(lambda: Dot(RIGHT * t.get_value()))
          self.play(Create(dot))
          self.play(t.animate.set_value(3), run_time=1.5, rate_func=smooth)
          self.wait(0.5)
  ```
- **Key distinction:** `Transform(a, b)` mutates `a` into `b`'s shape while keeping `a` in the scene; `ReplacementTransform(a, b)` swaps `a` out for `b` (prefer `ReplacementTransform` for chained morphs so later references to `b` work).
- **CLI workflow:** preview fast with `manim -pql scene.py Demo` (480p15), render final with `manim -pqh scene.py Demo` (1080p60) or `-s` for last-frame PNG check.

## `blender/blender` (Headless Python `bpy`)

- **Headless invocation:** `blender --background --python render.py -- --out frame.png` (parse custom args after `--`).
- **Fast procedural geometry:** build meshes with `bmesh.new()` -> `bm.to_mesh(mesh)` -> `bm.free()` instead of `bpy.ops.mesh.*` (avoids UI context errors and O(N^2) scene updates).
- **Render setup:**
  - Set `scene.render.engine = 'BLENDER_EEVEE_NEXT'` for fast previews or `'CYCLES'` (`scene.cycles.samples = 64`, `use_denoising = True`) for photoreal stills.
  - Always clear default cube/light explicitly (`bpy.data.objects.remove(obj, do_unlink=True)`) rather than relying on `bpy.ops.object.select_all()`.

## `godotengine/godot` (GDScript & Scene Tree)

- **Architecture:** "Call down, signal up" — parents call child methods directly; children emit typed `signal`s to parents (never `get_parent().get_parent()`).
- **Procedural animation:** use `create_tween()` (auto-freed with the node):
  ```gdscript
  var tw := create_tween().set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
  tw.tween_property(self, "position:y", target_y, 0.35)
  ```
- **Physics vs visual:** put movement/collisions in `_physics_process(delta)` (fixed tick) and camera/UI interpolation in `_process(delta)`.
- **Headless CLI:** `godot --headless --path . --script res://tools/check.gd` for automated verification or asset export.
