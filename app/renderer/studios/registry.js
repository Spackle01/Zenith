(() => {
  'use strict';
  const W = window.ZWASM;
  const STUDIOS = W.call('ui.studios.list', {});
  window.ZSTUDIOS = {
    list: () => STUDIOS.slice(),
    get: (id) => W.call('ui.studios.get', { id: String(id || 'base') }),
    capabilitiesOf: (id) => W.call('ui.studios.capabilities', { id: String(id || 'base') }),
  };
})();
