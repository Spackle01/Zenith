# Custom Font Foundry — Extreme & Custom SVG Recipes

## 1. Extreme "Acid Melt Thorn" (Procedural Absurd Display)
```json
{
  "action": "build",
  "name": "Acid Melt Thorn",
  "style": "alien",
  "fillAscii": true,
  "weight": 120,
  "width": 1.35,
  "slant": -18,
  "spikes": 1.2,
  "drip": 1.1,
  "glitch": 0.45,
  "seed": 777,
  "embedBase64": true
}
```

## 2. Razor-Condensed Brutalist Wireframe
```json
{
  "action": "build",
  "name": "Razor Wire",
  "style": "wireframe",
  "fillAscii": true,
  "weight": 95,
  "width": 0.48,
  "slant": 0,
  "outline": true
}
```

## 3. Hand-Crafted SVG Path Glyphs with Inner Counter (Hole)
Outer contour winds clockwise (`yUp: true`, baseline `0`, capHeight `700`); inner hole winds counter-clockwise:
```json
{
  "action": "build",
  "name": "Monolith Custom",
  "fillAscii": true,
  "style": "brutalist",
  "glyphs": {
    "O": {
      "path": "M 80 0 L 80 720 L 560 720 L 560 0 Z M 220 140 L 420 140 L 420 580 L 220 580 Z",
      "width": 640
    },
    "A": {
      "path": "M 40 0 L 320 740 L 600 0 L 460 0 L 390 180 L 250 180 L 180 0 Z M 280 300 L 360 300 L 320 460 Z",
      "width": 640
    }
  },
  "kerning": { "AO": -40, "OA": -40 }
}
```
