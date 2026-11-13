'use strict';

const WORLD = 1004;
const attached = new WeakMap();
const pending = new WeakMap();

function update(contents, contributions, onError = () => {}) {
  const previous = pending.get(contents) || Promise.resolve();
  const next = previous.catch(() => {}).then(async () => {
    if (contents.isDestroyed()) return;
    const old = attached.get(contents) || [];
    for (const entry of old) {
      for (const key of entry.styles) await contents.removeInsertedCSS(key).catch(() => {});
      await contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `globalThis.__zenithMods?.get(${JSON.stringify(entry.id)})?.();` }]).catch(() => {});
    }
    attached.set(contents, []);
    for (const plugin of contributions) {
      if (contents.isDestroyed()) return;
      const entry = { id: plugin.id, styles: [] };
      attached.get(contents).push(entry);
      try {
        for (const css of plugin.styles) entry.styles.push(await contents.insertCSS(css));
        if (!plugin.script) continue;
        const code = `(async () => {
          const id = ${JSON.stringify(plugin.id)};
          const cleanups = [];
          const root = document.createElement('div');
          root.dataset.zenithPlugin = id;
          document.body.appendChild(root);
          cleanups.push(() => root.remove());
          const dispose = () => {
            for (const fn of cleanups.splice(0).reverse()) { try { fn(); } catch {} }
            globalThis.__zenithMods.delete(id);
          };
          globalThis.__zenithMods ||= new Map();
          globalThis.__zenithMods.set(id, dispose);
          const api = {
            id, root,
            onDispose(fn) { if (typeof fn !== 'function') throw new Error('Expected a cleanup function.'); cleanups.push(fn); },
            on(target, event, handler, options) { target.addEventListener(event, handler, options); cleanups.push(() => target.removeEventListener(event, handler, options)); },
            addStyle(css) { const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style); cleanups.push(() => style.remove()); }
          };
          try {
            const mount = (${plugin.script});
            if (typeof mount !== 'function') throw new Error('Plugin renderer must be a function(api) expression.');
            const cleanup = await mount(api);
            if (typeof cleanup === 'function') cleanups.push(cleanup);
            return { ok: true };
          } catch (error) { dispose(); return { error: String(error.message || error) }; }
        })()`;
        const result = await contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]);
        if (result && result.error) throw new Error(result.error);
      } catch (error) {
        for (const key of entry.styles) await contents.removeInsertedCSS(key).catch(() => {});
        entry.styles = [];
        onError(plugin.id, error.message || String(error));
      }
    }
  });
  pending.set(contents, next);
  return next;
}

module.exports = { update };
