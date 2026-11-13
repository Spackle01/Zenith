(() => {
  'use strict';

  // The blur that goes with a change of place, where CSS alone cannot tell that something just opened.
  //   - A pane of the left column (Design, Plugins) opens: the old tree blurs away (styles.css) and what is in
  //     the new pane comes into focus one piece after another. The pane carries data-enter for a moment so rows
  //     that are drawn again later do not play it again.
  //   - Brain mode turns on or off: the picture of the middle comes into focus.
  // Nothing moves for people who asked their system for less motion.

  const reduce = matchMedia('(prefers-reduced-motion: reduce)');

  const body = document.querySelector('.files-body');
  if (body) {
    const panes = { 'data-designs': '#designPane', 'data-plugins': '#pluginsPane' };
    const timers = new Map();
    new MutationObserver((list) => {
      for (const m of list) {
        const pane = document.querySelector(panes[m.attributeName]);
        if (!pane) continue;
        clearTimeout(timers.get(pane));
        if (!body.hasAttribute(m.attributeName)) { pane.removeAttribute('data-enter'); continue; }
        pane.setAttribute('data-enter', '');
        timers.set(pane, setTimeout(() => pane.removeAttribute('data-enter'), 1100));
      }
    }).observe(body, { attributes: true, attributeFilter: Object.keys(panes) });
  }

  // what the middle shows is drawn on the blurred WebGL canvas when there is one
  const stage = document.getElementById('stage');
  const view = document.getElementById('glv') || document.getElementById('cv');
  if (stage && view && view.animate) {
    new MutationObserver(() => {
      if (reduce.matches) return;
      // the picture is there quickly and sharpens slowly, so the blur is what you see
      view.animate(
        [{ opacity: 0, filter: 'blur(10px)' }, { opacity: 1, filter: 'blur(5.5px)', offset: 0.28 }, { opacity: 1, filter: 'blur(0px)' }],
        { duration: 560, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    }).observe(stage, { attributes: true, attributeFilter: ['data-brain'] });
  }
})();
