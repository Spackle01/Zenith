(() => {
  'use strict';

  // Zenith's waiting mark: a core dot with three drops of the same liquid. The drops leave the core one by one, hang from it by a
  // thin neck, and flow back in one by one. Every join is a smooth curve (no corner anywhere), and a drop that comes close melts
  // into the core the way two drops of water do.
  //
  //   const m = ZMELT.make();   // { el, frame(t), play(), stop() }: el is an <svg> that takes its colour from the CSS colour
  //   parent.append(m.el); m.play();
  //
  // frame(t) draws the mark t seconds into its loop (a loop is 6.1 s), so a still picture of any moment can be made; play() runs it.
  // The neck between two circles is drawn the metaball way (Hiroyuki Sato): from each circle a curve leaves at a tangent, so the join
  // is smooth, and the farther apart the circles are, the thinner it gets, until it lets go.

  const NS = 'http://www.w3.org/2000/svg';
  const TAU = Math.PI * 2;
  const LOOP = 6.1;            // seconds for one round
  const STAGGER = 0.45;        // one drop after the other
  const CORE = 9.3, DROP = 5.2, REACH = 18.5;
  const BASE = [-90, 30, 150].map((a) => a * Math.PI / 180);

  const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (x * 6 - 15) + 10));
  // how far a drop is out (0 = inside the core, 1 = all the way) p seconds into its own round
  function out(p) {
    if (p < 1.4) return smooth(p / 1.4);                                    // leaves the core
    if (p < 3.3) { const s = Math.sin(Math.PI * (p - 1.4) / 1.9); return 1 - 0.04 * s * s; }   // hangs there and breathes
    if (p < 4.7) return 1 - smooth((p - 3.3) / 1.4);                        // flows back
    return 0;                                                               // is one with the core again
  }

  // the neck between circle 1 (centre a, radius r1) and circle 2 (centre b, radius r2): a closed path, or '' when there is none
  function neck(a, r1, b, r2) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.hypot(dx, dy);
    const far = r1 + r2 * 2.5;                                               // the distance at which the neck lets go
    if (r1 === 0 || r2 === 0 || d > far || d <= Math.abs(r1 - r2) + 0.01) return '';
    // the neck is full while the circles touch, and thins to a thread as they move apart, so it never snaps
    const V = 0.5 * (d <= r1 + r2 ? 1.5 : Math.max(0.42, (far - d) / (far - r1 - r2))), HANDLE = 2.4;
    let u1 = 0, u2 = 0;
    if (d < r1 + r2) {
      u1 = Math.acos(Math.max(-1, Math.min(1, (r1 * r1 + d * d - r2 * r2) / (2 * r1 * d))));
      u2 = Math.acos(Math.max(-1, Math.min(1, (r2 * r2 + d * d - r1 * r1) / (2 * r2 * d))));
    }
    const base = Math.atan2(dy, dx);                                         // the angle from a to b
    const spread = Math.acos(Math.max(-1, Math.min(1, (r1 - r2) / d)));
    const a1 = base + u1 + (spread - u1) * V;
    const a2 = base - u1 - (spread - u1) * V;
    const a3 = base + Math.PI - u2 - (Math.PI - u2 - spread) * V;
    const a4 = base - Math.PI + u2 + (Math.PI - u2 - spread) * V;
    const at = (c, ang, r) => ({ x: c.x + Math.cos(ang) * r, y: c.y + Math.sin(ang) * r });
    const p1a = at(a, a1, r1), p1b = at(a, a2, r1), p2a = at(b, a3, r2), p2b = at(b, a4, r2);
    let k = Math.min(V * HANDLE, Math.hypot(p1a.x - p2a.x, p1a.y - p2a.y) / (r1 + r2));
    k *= Math.min(1, (d * 2) / (r1 + r2));
    const h = Math.PI / 2;
    const h1 = at(p1a, a1 - h, r1 * k), h2 = at(p2a, a3 + h, r2 * k), h3 = at(p2b, a4 - h, r2 * k), h4 = at(p1b, a2 + h, r1 * k);
    const f = (p) => p.x.toFixed(2) + ' ' + p.y.toFixed(2);
    return 'M' + f(p1a) + 'C' + f(h1) + ' ' + f(h2) + ' ' + f(p2a) + 'L' + f(p2b) + 'C' + f(h3) + ' ' + f(h4) + ' ' + f(p1b) + 'Z';
  }

  function make() {
    const mk = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
    const root = mk('svg', { class: 'melt', viewBox: '0 0 80 80', 'aria-hidden': 'true' });
    const g = mk('g', { fill: 'currentColor' });
    const necks = [0, 1, 2].map(() => mk('path', { d: 'M0 0' }));
    const core = mk('circle', { cx: 40, cy: 40, r: CORE });
    const drops = [0, 1, 2].map(() => mk('circle', { cx: 40, cy: 40, r: 0 }));
    g.append(...necks, core, ...drops);
    root.append(g);

    const C = { x: 40, y: 40 };
    function frame(t) {
      const ks = [0, 1, 2].map((i) => out((((t - i * STAGGER) % LOOP) + LOOP) % LOOP));
      const turn = (t * TAU) / 44;                                          // the whole mark turns, very slowly
      // the core gives up some of itself while the drops are out; each drop that comes home sets it swelling a little
      let swell = 0;
      for (let i = 0; i < 3; i++) { const p = (((t - i * STAGGER) % LOOP) + LOOP) % LOOP; swell += Math.exp(-(((p - 4.6) / 0.3) ** 2)); }
      const r0 = CORE - (1.1 * (ks[0] + ks[1] + ks[2])) / 3 + 0.45 * swell;
      core.setAttribute('r', r0.toFixed(2));
      for (let i = 0; i < 3; i++) {
        const k = ks[i];
        const p = (((t - i * STAGGER) % LOOP) + LOOP) % LOOP;
        const ang = BASE[i] + turn;
        const sway = 1.7 * Math.sin((TAU * p) / LOOP) * smooth(k);          // a sideways drift, so nothing moves on a rail
        const pos = { x: C.x + Math.cos(ang) * REACH * k - Math.sin(ang) * sway, y: C.y + Math.sin(ang) * REACH * k + Math.cos(ang) * sway };
        const r = DROP * (0.72 + 0.28 * Math.min(1, k));
        drops[i].setAttribute('cx', pos.x.toFixed(2));
        drops[i].setAttribute('cy', pos.y.toFixed(2));
        drops[i].setAttribute('r', r.toFixed(2));
        necks[i].setAttribute('d', neck(C, r0, pos, r) || 'M0 0');
      }
    }

    let raf = 0, clock = 0, at = 0;
    function loop(now) {
      at = clock + (now - start) / 1000;
      frame(at);
      raf = requestAnimationFrame(loop);
    }
    let start = 0;
    function play() {
      if (raf) return;
      start = performance.now();
      clock = at;
      raf = requestAnimationFrame(loop);
    }
    function stop() { if (raf) cancelAnimationFrame(raf); raf = 0; }

    frame(0);
    return { el: root, frame, play, stop, get playing() { return raf !== 0; } };
  }

  window.ZMELT = { make, LOOP };
})();
