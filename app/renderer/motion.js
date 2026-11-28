(() => {
  'use strict';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)'), body = document.querySelector('.files-body');
  if (body) {
    const panes = { 'data-designs': '#designPane', 'data-plugins': '#pluginsPane' }, timers = new Map();
    new MutationObserver((list) => {
      for (const m of list) {
        const pane = document.querySelector(panes[m.attributeName]);
        if (!pane) continue; clearTimeout(timers.get(pane));
        if (!body.hasAttribute(m.attributeName)) { pane.removeAttribute('data-enter'); continue; }
        pane.setAttribute('data-enter', ''); timers.set(pane, setTimeout(() => pane.removeAttribute('data-enter'), 1100));
      }
    }).observe(body, { attributes: true, attributeFilter: Object.keys(panes) });
  }
  const stage = document.getElementById('stage'), view = document.getElementById('glv') || document.getElementById('cv');
  if (stage && view && view.animate) {
    new MutationObserver(() => {
      if (reduce.matches) return;
      view.animate(
        [{ opacity: 0, filter: 'blur(10px)' }, { opacity: 1, filter: 'blur(5.5px)', offset: 0.28 }, { opacity: 1, filter: 'blur(0px)' }],
        { duration: 560, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    }).observe(stage, { attributes: true, attributeFilter: ['data-brain'] });
  }
})();
