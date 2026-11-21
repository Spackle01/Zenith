'use strict';
/*
  A Markdown file in a window of its own: the file drawn the way the chat draws a reply (md.js), read only, redrawn when
  the file changes on disk. It opens from a card or a chip in the chat (main.cjs "Markdown files the chat hands over").
*/
(function () {
  const shell = window.zenith || null;
  const ICON = {
    min: '<svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M2.5 6h7"/></svg>',
    max: '<svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="2.4" y="2.4" width="7.2" height="7.2" rx="2"/></svg>',
    restore: '<svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="2.2" y="3.8" width="6" height="6" rx="1.6"/><path d="M4.2 2.4h3.9a1.7 1.7 0 0 1 1.7 1.7V8"/></svg>',
    close: '<svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>',
    out: '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2.5h4v4M13.5 2.5L7.5 8.5M12 9.5v2.2a1.8 1.8 0 0 1-1.8 1.8H4.3a1.8 1.8 0 0 1-1.8-1.8V5.8A1.8 1.8 0 0 1 4.3 4h2.2"/></svg>',
  };

  // the theme follows the main window (they share the browser storage)
  const html = document.documentElement;
  const applyTheme = () => {
    let t = null;
    try { t = localStorage.getItem('zenith-theme'); } catch (e) { /* storage may be blocked */ }
    if (t === 'light' || t === 'dark') html.dataset.theme = t; else delete html.dataset.theme;
  };
  applyTheme();
  addEventListener('storage', (e) => { if (e.key === 'zenith-theme') applyTheme(); });

  const root = document.getElementById('mvRoot');
  root.innerHTML =
    '<div class="mv">' +
      '<header class="mv-bar">' +
        '<span class="mv-name"></span>' +
        '<span class="mv-spacer"></span>' +
        '<button type="button" class="mv-icon" data-act="out" title="Open in editor" aria-label="Open in editor">' + ICON.out + '</button>' +
        '<div class="winctl">' +
          '<button type="button" class="wc-min" data-act="min" title="Minimize" aria-label="Minimize">' + ICON.min + '</button>' +
          '<button type="button" class="wc-max" data-act="max" title="Maximize" aria-label="Maximize">' + ICON.max + '</button>' +
          '<button type="button" class="wc-close" data-act="close" title="Close" aria-label="Close">' + ICON.close + '</button>' +
        '</div>' +
      '</header>' +
      '<main class="mv-card" tabindex="-1"><article class="mv-doc"></article></main>' +
    '</div>';
  const q = (s) => root.querySelector(s);
  const nameEl = q('.mv-name'), card = q('.mv-card'), doc = q('.mv-doc'), maxBtn = q('[data-act="max"]');
  let current = null;

  const draw = (r) => {
    if (!r || !r.ok) {
      doc.textContent = (r && r.error) || 'This file could not be opened.';
      doc.dataset.state = 'error';
      return;
    }
    delete doc.dataset.state;
    current = r;
    nameEl.textContent = r.name;
    nameEl.title = r.path;
    document.title = r.name;
    // what the file refers to (a picture, another file) is relative to the file's own folder
    if (window.ZMD) {
      ZMD.setWorkspace(r.dir);
      const top = card.scrollTop;
      doc.innerHTML = ZMD.render(r.text);
      ZMD.paint(doc);
      card.scrollTop = top;
    } else {
      doc.textContent = r.text;
    }
  };

  root.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('button[data-act]');
    if (!b || !shell) return;
    const act = b.dataset.act;
    if (act === 'min') shell.window.minimize();
    else if (act === 'max') shell.window.toggleMaximize();
    else if (act === 'close') shell.window.close();
    else if (act === 'out') shell.mdview.external().catch(() => {});
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && shell) shell.window.close(); });

  if (!shell || !shell.mdview) { doc.textContent = 'This file could not be opened.'; return; }
  shell.window.onState(({ maximized }) => {
    root.toggleAttribute('data-max', Boolean(maximized));
    maxBtn.innerHTML = maximized ? ICON.restore : ICON.max;
    maxBtn.title = maximized ? 'Restore' : 'Maximize';
    maxBtn.setAttribute('aria-label', maxBtn.title);
  });
  shell.mdview.onChange(draw);
  // md.js points its paths at the workspace once that answers; the file's own folder is set after it
  Promise.resolve(shell.workspace && shell.workspace.get ? shell.workspace.get().catch(() => null) : null)
    .then(() => shell.mdview.get())
    .then(draw)
    .catch(() => draw(null))
    .then(() => card.focus({ preventScroll: true }));
  // the drawings measure the column: they are drawn again when its width changes
  let width = 0, timer = 0;
  new ResizeObserver(() => {
    const w = Math.round(doc.clientWidth);
    if (!w || w === width) return;
    const first = !width;
    width = w;
    if (first) return;
    clearTimeout(timer);
    timer = setTimeout(() => { if (current) draw(current); }, 120);
  }).observe(doc);
})();
