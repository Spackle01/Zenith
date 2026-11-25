(() => {
  'use strict';

  const bridge = window.zenith && window.zenith.plugins ? window.zenith.plugins : null;
  const W = () => window.ZWASM;
  const q = (id) => document.getElementById(id);
  const btn = q('btnPlugins'), body = document.querySelector('.files-body'), pane = q('pluginsPane');
  const form = q('plForm'), input = q('plUrl'), installBtn = q('plInstall'), statusEl = q('plStatus');
  const listEl = q('plList'), emptyEl = q('plEmpty'), mcpBtn = q('plMcp'), chooseEl = q('plChoose');

  let open = false, loaded = false, loading = false, reload = false, installing = false, items = [];
  const rows = new Map(), busy = new Set();
  listEl.hidden = emptyEl.hidden = true;

  const text = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
  const errText = (e, fb) => (e && typeof e.message === 'string' && e.message.trim()) || fb;
  const setStatus = (msg, kind) => { statusEl.textContent = msg || ''; if (kind) statusEl.dataset.kind = kind; else delete statusEl.dataset.kind; };
  const draft = (value) => document.dispatchEvent(new CustomEvent('zenith-draft', { detail: { text: value } }));
  const setItems = (next) => { items = W().call('ui.panel.plugin_normalize', { list: Array.isArray(next) ? next : [] }); loaded = true; paint(); };
  const hideChoices = () => { chooseEl.hidden = true; chooseEl.textContent = ''; };
  function setInstalling(on) {
    installing = on; form.toggleAttribute('data-busy', on); installBtn.disabled = on || !bridge;
    if (on) installBtn.setAttribute('aria-busy', 'true'); else installBtn.removeAttribute('aria-busy');
  }

  function paint() {
    const a = document.activeElement, focusId = a && listEl.contains(a) ? a.closest('.pl-row')?.dataset.id : null;
    const focusCls = focusId && a.className ? a.className.split(' ')[0] : null;
    rows.clear();
    listEl.innerHTML = items.map((item) => W().call('ui.panel.plugin_row_html', { item, busy: busy.has(item.id) })).join('');
    listEl.querySelectorAll('.pl-row').forEach((row) => {
      const id = row.dataset.id, remove = row.querySelector('.pl-remove'), toggle = row.querySelector('.pl-toggle');
      row.querySelector('.pl-name').addEventListener('click', () => { draft('/plugin ' + id + ' '); show(false); });
      toggle.addEventListener('click', () => onToggle(id));
      remove.addEventListener('click', () => onRemove(id));
      rows.set(id, { row, toggle, remove, id });
    });
    if (focusId && focusCls) listEl.querySelector(`.pl-row[data-id="${CSS.escape(focusId)}"] .${CSS.escape(focusCls)}`)?.focus({ preventScroll: true });
    listEl.hidden = items.length === 0; emptyEl.hidden = !loaded || items.length > 0;
  }

  async function refresh() {
    if (!bridge) return;
    if (loading) { reload = true; return; }
    loading = true;
    try {
      setItems(await bridge.list());
      if (statusEl.dataset.kind === 'load-error') setStatus('');
    } catch (e) { if (!loaded) emptyEl.hidden = true; setStatus('Could not load plugins', 'load-error'); }
    finally { loading = false; if (reload) { reload = false; refresh(); } }
  }

  async function doInstall(url, plugin) {
    if (installing || !bridge) return;
    const typed = input.value;
    setInstalling(true); setStatus('Installing', 'progress');
    let res = null;
    try { res = await bridge.install(url, plugin); } catch (err) { res = { ok: false, error: errText(err, 'Install failed') }; }
    setInstalling(false);
    const out = W().call('ui.panel.plugin_install_outcome', { res });
    if (out.mode === 'ok' || out.mode === 'record') {
      hideChoices(); if (out.mode === 'ok' && input.value === typed) input.value = '';
      setStatus(''); await refresh();
    } else if (out.mode === 'choose') {
      chooseEl.innerHTML = out.choicesHtml;
      chooseEl.querySelectorAll('.pl-pick').forEach((b) => b.addEventListener('click', () => doInstall(url, b.dataset.plugin || '')));
      chooseEl.hidden = false; setStatus(out.status, '');
    } else setStatus(out.status, out.statusKind);
    if (open) input.focus();
  }

  async function onToggle(id) {
    if (!bridge || busy.has(id)) return;
    const item = items.find((p) => p.id === id); if (!item) return;
    const target = !item.enabled; busy.add(id); paint();
    let res = null;
    try { res = await bridge.toggle(id, target); } catch (err) { res = { ok: false, error: errText(err, '') }; }
    busy.delete(id);
    if (res && res.ok) { Object.assign(item, { enabled: target, error: '', status: target ? 'Enabled' : 'Disabled' }); paint(); refresh(); }
    else { item.error = text(res && res.error) || 'Could not update plugin'; paint(); }
  }

  async function onRemove(id) {
    if (!bridge || busy.has(id)) return;
    const item = items.find((p) => p.id === id); if (!item) return;
    const hadFocus = rows.has(id) && rows.get(id).row.contains(document.activeElement);
    busy.add(id); paint();
    let res = null;
    try { res = await bridge.remove(id); } catch (err) { res = { ok: false, error: errText(err, '') }; }
    busy.delete(id);
    if (res && res.ok !== false) {
      const idx = items.findIndex((p) => p.id === id);
      items = items.filter((p) => p.id !== id); paint();
      if (hadFocus) ((next) => (next && rows.has(next.id) ? rows.get(next.id).remove : installBtn))(items[idx] || items[idx - 1]).focus();
      refresh();
    } else { item.error = text(res && res.error) || 'Could not remove plugin'; paint(); }
  }

  function show(v) {
    if (v === open) return;
    const hadFocus = document.activeElement && pane.contains(document.activeElement);
    open = v; btn.setAttribute('aria-pressed', String(v)); body.toggleAttribute('data-plugins', v);
    pane.setAttribute('aria-hidden', String(!v)); pane.inert = !v;
    body.querySelector('.files-scroll').inert = v || body.hasAttribute('data-designs') || body.hasAttribute('data-brain');
    if (v) { document.dispatchEvent(new CustomEvent('zenith-pane', { detail: 'plugins' })); refresh(); input.focus(); }
    else if (hadFocus) btn.focus();
  }

  btn.setAttribute('aria-pressed', 'false');
  btn.addEventListener('click', () => show(!open));
  document.addEventListener('zenith-pane', (e) => { if (e.detail !== 'plugins' && open) show(false); });
  mcpBtn.addEventListener('click', () => draft('connect the mcp server from '));
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); if (!open || installing || !bridge) return;
    const url = W().call('ui.panel.github_url', { value: input.value.trim() });
    if (!url) { input.setAttribute('aria-invalid', 'true'); input.focus(); setStatus('Enter a GitHub link', 'error'); return; }
    input.removeAttribute('aria-invalid'); hideChoices(); await doInstall(url, '');
  });
  input.addEventListener('input', () => { input.removeAttribute('aria-invalid'); hideChoices(); if (statusEl.dataset.kind === 'error') setStatus(''); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open && !e.defaultPrevented && (document.activeElement === btn || pane.contains(document.activeElement))) {
      e.preventDefault(); show(false);
    }
  });
  if (!bridge) { input.disabled = installBtn.disabled = true; setStatus('Plugins unavailable', 'error'); return; }
  try { bridge.onChange((p) => { if (Array.isArray(p)) setItems(p); }); } catch (e) {}
  try { bridge.onProgress((p) => { const m = installing && text(p && p.message); if (m) setStatus(m, 'progress'); }); } catch (e) {}
  refresh();
})();
