'use strict';
// page_check without wait_ms (view-tools.cjs settle): counts the page's short timers that are still pending, so a page
// that starts with setTimeout(init, 800) is read after init. Runs in the page's own world before its scripts.
const { contextBridge } = require('electron');
try {
  contextBridge.executeInMainWorld({
    func: (short) => {
      const st = window.setTimeout, ct = window.clearTimeout, live = new Set();
      window.setTimeout = function (f, ms, ...rest) {
        if (typeof f !== 'function' || !((Number(ms) || 0) <= short)) return st.call(window, f, ms, ...rest);
        const id = st.call(window, function () { live.delete(id); return f.apply(this, arguments); }, ms, ...rest);
        live.add(id); return id;
      };
      window.clearTimeout = function (id) { live.delete(id); return ct.call(window, id); };
      Object.defineProperty(window, '__zenithTimers', { get: () => live.size });
    },
    args: [2000],
  });
} catch (e) { /* without it a page is read after the full default wait (no timer count, view-tools.cjs) */ }
