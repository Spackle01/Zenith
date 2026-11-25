(function (root, factory) {
  var W = (typeof root !== 'undefined' && root.ZWASM) || (typeof require === 'function' ? require('./dom.js') : null);
  var api = factory(W);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ZSECRETS = api;
})(typeof window !== 'undefined' ? window : globalThis, function (W) {
  'use strict';
  return {
    find: function (text) { return W.call('ui.secrets.find', { text: String(text == null ? '' : text) }); },
    hide: function (secret) { return W.call('ui.secrets.hide', { secret: String(secret == null ? '' : secret) }); },
    mask: function (text) { return text == null ? '' : W.call('ui.secrets.mask', { text: String(text) }); },
  };
});
