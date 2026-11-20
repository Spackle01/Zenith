'use strict';
// The waiting mark (app/renderer/melt.js): a core dot and three drops. The drops leave one by one, hang from the core by a neck (they
// are never cut off), flow back one by one and are one with the core again; no number is ever broken and nothing jumps.
// Run with: node --test test/melt.test.cjs

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// a document that is only attributes: enough to draw into
function element(tag) {
  const attrs = {};
  return { tag, kids: [], setAttribute: (k, v) => { attrs[k] = String(v); }, getAttribute: (k) => attrs[k], append(...k) { this.kids.push(...k); } };
}
const sandbox = { document: { createElementNS: (ns, tag) => element(tag) }, performance: { now: () => 0 }, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, Math };
sandbox.window = sandbox;
vm.createContext(sandbox);
// the page loads dom.js (the shared helpers) before melt.js
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app', 'renderer', 'dom.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app', 'renderer', 'melt.js'), 'utf8'), sandbox);
const { make, LOOP } = sandbox.window.ZMELT;

// what a frame draws: the core, the three drops and the three necks
function look(m, t) {
  m.frame(t);
  const g = m.el.kids[0];
  const necks = g.kids.slice(0, 3), [core, ...drops] = g.kids.slice(3);
  return {
    core: Number(core.getAttribute('r')),
    drops: drops.map((c) => ({ x: Number(c.getAttribute('cx')), y: Number(c.getAttribute('cy')), r: Number(c.getAttribute('r')) })),
    necks: necks.map((n) => n.getAttribute('d')),
  };
}
const away = (f, i) => Math.hypot(f.drops[i].x - 40, f.drops[i].y - 40);

test('a round of the loop never draws a broken number', () => {
  const m = make();
  for (let t = 0; t <= LOOP * 2; t += 0.05) {
    const f = look(m, t);
    const text = JSON.stringify(f);
    assert.doesNotMatch(text, /NaN|undefined|Infinity/, 'at ' + t.toFixed(2) + ' s');
    assert.ok(f.core > 6 && f.core < 11, 'the core keeps its size');
    for (const n of f.necks) assert.ok(n === 'M0 0' || /^M[-\d. ]+C[-\d. ]+L[-\d. ]+C[-\d. ]+Z$/.test(n), 'a neck is a closed curve: ' + n);
  }
});

test('the drops leave the core one by one and come back one by one', () => {
  const m = make();
  const out = look(m, 0.9), back = look(m, 4.2);
  assert.ok(away(out, 0) > away(out, 1) && away(out, 1) > away(out, 2), 'the first drop is farthest on the way out');
  assert.ok(away(back, 0) < away(back, 1) && away(back, 1) < away(back, 2), 'the first drop is nearest home on the way back');
});

test('at rest it is one dot; with the drops out each hangs from the core by a neck', () => {
  const m = make();
  for (const t of [0, 5.8, 6.0]) {
    const f = look(m, t);
    for (let i = 0; i < 3; i++) assert.ok(away(f, i) < 0.01, 'the drop is inside the core at ' + t + ' s');
    assert.deepEqual(f.necks, ['M0 0', 'M0 0', 'M0 0'], 'there is nothing to see but the core');
  }
  // all three out: from the moment the last one is out to the moment the first one turns back
  for (let t = 2.35; t <= 3.25; t += 0.05) {
    const f = look(m, t);
    for (let i = 0; i < 3; i++) {
      assert.ok(away(f, i) > 15, 'the drop is out at ' + t.toFixed(2) + ' s');
      assert.notEqual(f.necks[i], 'M0 0', 'the drop is still joined to the core at ' + t.toFixed(2) + ' s');
    }
  }
});

test('nothing jumps: from one frame (1/60 s) to the next a drop moves a little and a neck is there or is not for a good reason', () => {
  const m = make();
  let prev = look(m, 0);
  for (let t = 1 / 60; t <= LOOP * 2; t += 1 / 60) {
    const f = look(m, t);
    for (let i = 0; i < 3; i++) {
      assert.ok(Math.hypot(f.drops[i].x - prev.drops[i].x, f.drops[i].y - prev.drops[i].y) < 1.1, 'a drop moves smoothly at ' + t.toFixed(2) + ' s');
      // a neck never appears or goes while the drop is out in the open: it is part of the way a drop leaves the core, not a cut
      if ((f.necks[i] === 'M0 0') !== (prev.necks[i] === 'M0 0')) assert.ok(away(f, i) < 9.5, 'a neck came or went at ' + t.toFixed(2) + ' s with the drop ' + away(f, i).toFixed(1) + ' away');
    }
    assert.ok(Math.abs(f.core - prev.core) < 0.2, 'the core changes smoothly');
    prev = f;
  }
});

test('it can be shown as a still picture and driven', () => {
  const m = make();
  assert.equal(m.el.getAttribute('class'), 'melt');
  assert.equal(m.el.getAttribute('aria-hidden'), 'true');
  assert.equal(m.playing, false);
  m.play(); assert.equal(m.playing, true);
  m.stop(); assert.equal(m.playing, false);
});
