'use strict';
// The orb of Agent mode (app/renderer/agent-orb.js), the file-supplied "Dynamic Particle Orb" in the app, run on its own with a stand-in for WebGL 2 that
// only writes down what is asked of it: the dots and their geometry, the four passes, how the agent's work and events change what is drawn, that nothing in
// it can be dragged, and the 2D globe that stands in when there is no WebGL 2.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'app', 'renderer', 'agent-orb.js'), 'utf8');
const DOM_SOURCE = fs.readFileSync(path.join(__dirname, '..', 'app', 'renderer', 'dom.js'), 'utf8');

// A stand-in for a WebGL 2 context: every call is recorded, uniforms by name, and the answers are the ones a working context gives.
function fakeGL() {
  const calls = [], uniforms = {};
  let nextId = 1;
  const constants = new Proxy({}, { get: (t, k) => (k in t ? t[k] : (t[k] = Object.keys(t).length + 1)) });
  const gl = new Proxy({}, {
    get(t, key) {
      if (typeof key === 'symbol') return undefined;
      if (/^[A-Z][A-Z0-9_]+$/.test(key)) return constants[key];
      return (...args) => {
        calls.push([key, ...args]);
        if (key === 'getShaderParameter' || key === 'getProgramParameter') return true;
        if (key === 'checkFramebufferStatus') return constants.FRAMEBUFFER_COMPLETE;
        if (key === 'getExtension') return {};
        if (key === 'isContextLost') return false;
        if (key === 'getUniformLocation') return { name: args[1] };
        if (/^uniform/.test(key)) { if (args[0] && args[0].name) uniforms[args[0].name] = args.length > 2 ? args.slice(1) : args[1]; return undefined; }
        if (/^create/.test(key)) return { id: nextId++ };
        return undefined;
      };
    },
  });
  return { gl, calls, uniforms, count: (name) => calls.filter((c) => c[0] === name).length, constants };
}

// The orb on a page that has `webgl2` (a fake) or only a 2D canvas. `reduced` asks for reduced motion.
function orbOn({ webgl2 = true, reduced = false } = {}) {
  const fake = fakeGL(), listeners = [], asked = [], arcs = [];
  class Path2D { moveTo() {} arc() { arcs.push(1); } }
  const ctx2d = { fillStyle: '', globalCompositeOperation: '', setTransform() {}, clearRect() {}, fill() {} };
  const canvas = {
    width: 0, height: 0, style: {},
    getContext: (kind, options) => { asked.push([kind, options]); return kind === 'webgl2' ? (webgl2 ? fake.gl : null) : kind === '2d' ? ctx2d : null; },
    addEventListener: (type) => listeners.push(type),
  };
  const label = { textContent: '', style: {} };
  const element = { hidden: false, style: {}, querySelector: (s) => (s === 'canvas' ? canvas : label) };
  const win = {}, clock = { t: 1e6 };
  const media = () => ({ matches: Boolean(reduced), addEventListener() {} });
  new Function('window', DOM_SOURCE)(win);
  new Function('window', 'matchMedia', 'Path2D', 'performance', SOURCE)(win, media, Path2D, { now: () => clock.t });
  const orb = win.AgentOrb(element, () => {});
  const P = (o) => Object.assign({ x: 252, y: 252, scale: 1, dpr: 1, label: 'Zen', light: false, active: false, expansion: 1, growth: 1, dotRadius: 7 }, o || {});
  return { orb, P, fake, canvas, element, label, listeners, asked, arcs, win, clock };
}

test('the dots are the file\'s evenly spaced globe: 6 * 54^2 + 2 dots, all on the unit sphere, none twice', () => {
  const { win } = orbOn();
  const geo = win.AgentOrb.geometry();
  assert.equal(geo.dotCount, 6 * 54 * 54 + 2);
  const seen = new Set();
  for (let i = 0; i < geo.dotCount; i++) {
    const x = geo.dotPositions[i * 3], y = geo.dotPositions[i * 3 + 1], z = geo.dotPositions[i * 3 + 2];
    assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 1e-5, 'a dot is off the sphere');
    seen.add(Math.round(x * 1e4) + ',' + Math.round(y * 1e4) + ',' + Math.round(z * 1e4));
  }
  assert.equal(seen.size, geo.dotCount, 'a dot sits twice at a seam');
  assert.equal(geo.numIndices, 6 * 54 * 54 * 6, 'the core is the same grid as triangles');
});

test('the camera is the file\'s: a perspective of 40 degrees and a model-view that is a pure turn and a step back', () => {
  const { win } = orbOn();
  const { makePerspective, makeModelView } = win.AgentOrb.matrices;
  const p = makePerspective(40 * Math.PI / 180, 1, 0.1, 20);
  assert.ok(Math.abs(p[0] - 1 / Math.tan(20 * Math.PI / 180)) < 1e-5 && p[11] === -1);
  const { mv, nm } = makeModelView(0.3, -0.7, 0.05, 4.3);
  assert.ok(Math.abs(mv[14] + 4.3) < 1e-5);
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(Math.hypot(nm[c * 3], nm[c * 3 + 1], nm[c * 3 + 2]) - 1) < 1e-5, 'the turn keeps lengths');
});

test('a frame is the file\'s four passes: the core, the dots twice, the bloom, then the canvas', () => {
  const { orb, P, fake, canvas, win } = orbOn();
  orb.frame(1000, P());
  const geo = win.AgentOrb.geometry();
  assert.equal(canvas.width, 504);
  assert.equal(fake.count('drawElements'), 1, 'the black core');
  const points = fake.calls.filter((c) => c[0] === 'drawArrays' && c[1] === fake.constants.POINTS);
  assert.equal(points.length, 2, 'the dots: the crisp core and the soft edge');
  assert.ok(points.every((c) => c[3] === geo.dotCount));
  const quads = fake.calls.filter((c) => c[0] === 'drawArrays' && c[1] === fake.constants.TRIANGLES);
  assert.equal(quads.length, 1 + 10 + 1, 'bright extract, five blurs of two passes, the composite');
  const last = fake.calls.filter((c) => c[0] === 'bindFramebuffer').pop();
  assert.equal(last[2], null, 'the last pass is onto the canvas');
  assert.ok(fake.calls.some((c) => c[0] === 'texImage2D' && c[3] === fake.constants.RGBA16F), 'half-float targets when the context has them');
});

test('the context is asked for a transparent canvas, so that only the dots cover the stage', () => {
  const { asked } = orbOn();
  const webgl = asked.find((a) => a[0] === 'webgl2');
  assert.ok(webgl && webgl[1].alpha === true && webgl[1].premultipliedAlpha === true && webgl[1].depth === true);
});

test('nothing in the orb can be dragged: it listens to no pointer, wheel or mouse, only to the loss of its graphics', () => {
  const { listeners } = orbOn();
  assert.deepEqual([...new Set(listeners)].sort(), ['webglcontextlost', 'webglcontextrestored']);
  assert.ok(!/pointerdown|pointermove|addEventListener\('wheel|mousedown|dragstart/.test(SOURCE.replace(/\/\/.*$/gm, '')), 'no pointer handler in the code');
});

test('the orb stays where the stage puts it, and its canvas grows only by the app\'s own spring', () => {
  const { orb, P, element, canvas } = orbOn();
  orb.frame(1000, P());
  assert.match(element.style.transform, /^translate3d\(252\.00px,252\.00px,0\)/);
  assert.ok(orb.hit(252, 252) && orb.hit(252 + 140, 252) && !orb.hit(252 + 170, 252), 'a click on the orb is on it, a click beside it is not');
  orb.frame(1100, P({ growth: 0.5, expansion: 0.5, dotRadius: 7 }));
  assert.match(canvas.style.transform, /^scale\(0\.\d+\)$/);
  assert.ok(Number(canvas.style.opacity) <= 1);
  assert.ok(!orb.hit(252 + 140, 252), 'while it is still growing it is smaller to click');
});

test('time runs by the clock, not by the frame rate: the waves are driven by one time that grows with the seconds that passed', () => {
  const a = orbOn(), b = orbOn();
  for (let i = 0; i < 100; i++) a.orb.frame(1000 + i * 50, a.P());          // 5 s at 20 a second
  for (let i = 0; i < 50; i++) b.orb.frame(1000 + i * 100, b.P());           // 5 s at 10 a second
  const ta = a.fake.uniforms.uTime, tb = b.fake.uniforms.uTime;
  assert.ok(Math.abs(ta - tb) < 0.3, 'the same time after the same seconds: ' + ta + ' against ' + tb);
  assert.ok(ta > 3.1 + 1.5, 'and it moved on from the file\'s start');
});

test('while the agent works the flow is faster, the waves deeper and the bloom stronger; resting, it is the file\'s own', () => {
  const rest = orbOn(), work = orbOn();
  for (let i = 0; i < 90; i++) { rest.orb.frame(1000 + i * 60, rest.P()); work.orb.frame(1000 + i * 60, work.P({ active: true })); }
  const BASE = rest.win.AgentOrb.constants.BASE;
  assert.ok(Math.abs(rest.fake.uniforms.uMorphAmp - BASE.morph) < 1e-6 && Math.abs(rest.fake.uniforms.uGlowStrength - BASE.glow) < 0.02, 'at rest the calm settings');
  assert.ok(BASE.speed < 0.5 && BASE.morph < 0.75, 'calmer than the file\'s own defaults (1 and 1)');
  assert.ok(work.fake.uniforms.uMorphAmp > BASE.morph * 1.05, 'deeper waves: ' + work.fake.uniforms.uMorphAmp);
  assert.ok(work.fake.uniforms.uGlowStrength > 0.8, 'stronger bloom: ' + work.fake.uniforms.uGlowStrength);
  assert.ok(work.fake.uniforms.uTime - 3.1 > (rest.fake.uniforms.uTime - 3.1) * 1.1, 'the time runs faster');
});

test('an event of the agent swells the surface toward a place, which then settles; text does it faintly and rarely', () => {
  const { orb, P, fake } = orbOn();
  orb.frame(1000, P());
  assert.equal(fake.uniforms.uPointerStrength, 0, 'nothing swells at the start');
  orb.poke('file');
  orb.frame(1100, P());
  const strong = fake.uniforms.uPointerStrength;
  assert.ok(strong > 1.5, 'a file it hands over swells it strongly: ' + strong);
  for (let i = 0; i < 60; i++) orb.frame(1200 + i * 60, P());
  assert.ok(fake.uniforms.uPointerStrength < 0.1 * strong, 'and it settles');
  const text = orbOn();
  text.orb.frame(1000, text.P()); text.orb.poke('delta'); text.orb.frame(1100, text.P());
  assert.ok(text.fake.uniforms.uPointerStrength < 0.7 && text.fake.uniforms.uPointerStrength > 0.2, 'faint: ' + text.fake.uniforms.uPointerStrength);
  const before = text.fake.uniforms.uPointerStrength;
  text.clock.t += 100; text.orb.poke('delta'); text.orb.frame(1200, text.P());   // within 900 ms of the last: ignored
  assert.ok(text.fake.uniforms.uPointerStrength <= before, 'piece after piece of text does not pile up');
});

test('when the agent starts, a swell runs out of the middle of the orb', () => {
  const { orb, P, fake } = orbOn();
  for (let i = 0; i < 20; i++) orb.frame(1000 + i * 60, P());
  assert.ok(fake.uniforms.uPointerStrength < 0.05);
  orb.frame(2300, P({ active: true }));
  assert.ok(fake.uniforms.uPointerStrength > 2, 'a big swell: ' + fake.uniforms.uPointerStrength);
});

test('a light stage gets ink: the composite is told, the bloom is lower and the colour fringe is off', () => {
  const dark = orbOn(), light = orbOn();
  dark.orb.frame(1000, dark.P()); light.orb.frame(1000, light.P({ light: true }));
  assert.equal(dark.fake.uniforms.uInk, 0);
  assert.equal(light.fake.uniforms.uInk, 1);
  assert.ok(light.fake.uniforms.uGlowStrength < dark.fake.uniforms.uGlowStrength && light.fake.uniforms.uChromaStrength === 0);
});

test('reduced motion is one still frame, the same however long it is looked at, and events do not move it', () => {
  const { orb, P, fake } = orbOn({ reduced: true });
  orb.frame(1000, P());
  const first = { time: fake.uniforms.uTime, strength: fake.uniforms.uPointerStrength };
  orb.poke('file');
  orb.frame(9000, P({ active: true }));
  assert.equal(fake.uniforms.uTime, first.time);
  assert.equal(fake.uniforms.uPointerStrength, first.strength);
});

test('a hidden orb ignores events, and loses nothing when it is shown again', () => {
  const { orb, P, fake } = orbOn();
  orb.setVisible(false);
  assert.doesNotThrow(() => orb.poke('step'));
  orb.setVisible(true);
  orb.frame(1000, P());
  assert.equal(fake.uniforms.uPointerStrength, 0);
});

test('without WebGL 2 the dots are a plain turning globe on a 2D canvas, light and dark', () => {
  for (const light of [false, true]) {
    const { orb, P, arcs } = orbOn({ webgl2: false });
    orb.frame(1000, P({ light }));
    assert.ok(arcs.length > 3000, 'the dots are drawn: ' + arcs.length);
    arcs.length = 0;
    orb.frame(1100, P({ light, active: true }));
    assert.ok(arcs.length > 3000);
  }
});

test('the shader code is the file\'s: its waves, its palette and its bloom, with a transparent background and nothing about a pointer or a panel', () => {
  for (const needle of ['float disp = (n1 * 0.325 + n2 * 0.060) * morphAmp;', 'vec3 colPureWhite = vec3(0.99, 0.99, 0.99);', 'vec3 bloom = (bTight * 0.28 + bMid * 0.36 + bWide * 0.42) * uGlowStrength;', 'float basePt = uViewportHeight * 0.0072 * uDotScale;']) assert.ok(SOURCE.includes(needle), 'missing: ' + needle);
  assert.ok(/fragColor = vec4\(mapped, a\);/.test(SOURCE), 'the composite writes the brightness as opacity');
  assert.ok(!/ctrlSpeed|btnPause|ui-toggle|getElementById/.test(SOURCE), 'no control panel');
});

test('incognito drives per-dot chromatic aberration in both dark and light themes', () => {
  const dark = orbOn(), light = orbOn();
  dark.orb.frame(1000, dark.P({ incognito: true }));
  light.orb.frame(1000, light.P({ light: true, incognito: true }));
  assert.ok(dark.fake.uniforms.uDotChroma > 0.8, 'dark incognito dot chroma: ' + dark.fake.uniforms.uDotChroma);
  assert.ok(light.fake.uniforms.uDotChroma > 0.8, 'light incognito dot chroma: ' + light.fake.uniforms.uDotChroma);
  // Toggling incognito off smoothly decays dot chroma back toward 0
  for (let i = 1; i <= 40; i++) dark.orb.frame(1000 + i * 50, dark.P({ incognito: false }));
  assert.ok(dark.fake.uniforms.uDotChroma < 0.05, 'decayed back: ' + dark.fake.uniforms.uDotChroma);
});
