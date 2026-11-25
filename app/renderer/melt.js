(() => {
  'use strict';
  const LOOP = 6.1;

  function make() {
    const mk = window.ZDOM.svg;
    const root = mk('svg', { class: 'melt', viewBox: '0 0 80 80', 'aria-hidden': 'true' });
    const g = mk('g', { fill: 'currentColor' });
    const necks = [0, 1, 2].map(() => mk('path', { d: 'M0 0' }));
    const core = mk('circle', { cx: 40, cy: 40, r: 9.3 });
    const drops = [0, 1, 2].map(() => mk('circle', { cx: 40, cy: 40, r: 0 }));
    g.append(...necks, core, ...drops);
    root.append(g);

    function frame(t) {
      const f = window.ZWASM.call('ui.melt.frame', { t: Number(t) || 0, cx: 40, cy: 40 });
      core.setAttribute('r', f.core_r);
      for (let i = 0; i < 3; i++) {
        drops[i].setAttribute('cx', f.drops[i].cx);
        drops[i].setAttribute('cy', f.drops[i].cy);
        drops[i].setAttribute('r', f.drops[i].r);
        necks[i].setAttribute('d', f.necks[i] || 'M0 0');
      }
    }

    let raf = 0, clock = 0, at = 0, start = 0;
    function loop(now) {
      at = clock + (now - start) / 1000;
      frame(at);
      raf = requestAnimationFrame(loop);
    }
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
