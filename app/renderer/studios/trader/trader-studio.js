(() => {
  'use strict';
  const q = (id) => document.getElementById(id);
  const appEl = document.querySelector('.app');
  const leftPane = q('traderLeftPane');
  const midPane = q('traderMidPane');
  if (!leftPane || !midPane) return;

  let activeStudio = appEl?.dataset.studio || 'base';

  function sync(id) {
    activeStudio = id || 'base';
    const on = activeStudio === 'trader';
    leftPane.setAttribute('aria-hidden', String(!on));
    leftPane.inert = !on;
    midPane.setAttribute('aria-hidden', String(!on));
    midPane.inert = !on;
    if (on) {
      appEl?.removeAttribute('data-managers');
      appEl?.removeAttribute('data-managers-studio');
      appEl?.removeAttribute('data-browser');
      document.dispatchEvent(new CustomEvent('zenith-pane', { detail: 'trader' }));
    }
  }

  document.addEventListener('zenith-studio-change', (e) => sync(e?.detail?.id || 'base'));
  sync(activeStudio);
  window.ZTRADERSTUDIO = {
    active: () => activeStudio === 'trader',
    leftPane,
    midPane,
  };
})();
