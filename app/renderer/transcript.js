(function (root, factory) {
  var W = (typeof root !== 'undefined' && root.ZWASM) || (typeof require === 'function' ? require('./dom.js') : null);
  var api = factory(W);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ZTRANSCRIPT = api;
})(typeof window !== 'undefined' ? window : globalThis, function (W) {
  'use strict';
  return {
    toMarkdown: function (messages, opts) {
      var o = opts && typeof opts === 'object' ? opts : {};
      var msgs = Array.isArray(messages) ? messages : [];
      var useRustMask = Boolean(o.mask);
      if (typeof o.mask === 'function') {
        msgs = msgs.map(function (m) {
          return m && typeof m === 'object' && typeof m.content === 'string'
            ? Object.assign({}, m, { content: o.mask(m.content) })
            : m;
        });
        useRustMask = false;
      }
      return W.call('ui.transcript.to_markdown', {
        messages: msgs,
        opts: { changed: Array.isArray(o.changed) ? o.changed : [], mask: useRustMask },
      });
    },
  };
});
