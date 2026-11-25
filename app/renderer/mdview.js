'use strict';
(function () {
  const shell = window.zenith || null;
  const { html: mvHtml, max: MAX_IC, restore: RESTORE_IC } = window.ZWASM.call('ui.panel.mdview_shell', {});
  const applyTheme = () => {
    let t = null;
    try { t = localStorage.getItem('zenith-theme'); } catch (e) {}
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
    else delete document.documentElement.dataset.theme;
  };
  applyTheme();
  addEventListener('storage', (e) => { if (e.key === 'zenith-theme') applyTheme(); });

  const root = document.getElementById('mvRoot');
  root.innerHTML = mvHtml;
  const q = (s) => root.querySelector(s);
  const nameEl = q('.mv-name'), card = q('.mv-card'), doc = q('.mv-doc'), maxBtn = q('[data-act="max"]');
  let current = null;

  const draw = (r) => {
    if (!r || !r.ok) { doc.textContent = (r && r.error) || 'This file could not be opened.'; doc.dataset.state = 'error'; return; }
    delete doc.dataset.state;
    current = r; nameEl.textContent = r.name; nameEl.title = r.path; document.title = r.name;
    if (window.ZMD) {
      ZMD.setWorkspace(r.dir);
      const top = card.scrollTop;
      doc.innerHTML = ZMD.render(r.text); ZMD.paint(doc);
      card.scrollTop = top;
    } else doc.textContent = r.text;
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
    maxBtn.innerHTML = maximized ? RESTORE_IC : MAX_IC;
    maxBtn.title = maximized ? 'Restore' : 'Maximize';
    maxBtn.setAttribute('aria-label', maxBtn.title);
  });
  shell.mdview.onChange(draw);
  Promise.resolve(shell.workspace && shell.workspace.get ? shell.workspace.get().catch(() => null) : null)
    .then(() => shell.mdview.get()).then(draw).catch(() => draw(null))
    .then(() => card.focus({ preventScroll: true }));
  let width = 0, timer = 0;
  new ResizeObserver(() => {
    const w = Math.round(doc.clientWidth);
    if (!w || w === width) return;
    const first = !width; width = w;
    if (first || !current || !window.ZMD) return;
    clearTimeout(timer); timer = setTimeout(() => draw(current), 80);
  }).observe(doc);
})();
