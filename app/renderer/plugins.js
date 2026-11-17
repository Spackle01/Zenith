(() => {
  'use strict';

  const bridge = window.zenith && window.zenith.plugins ? window.zenith.plugins : null;

  const btn = document.getElementById('btnPlugins');
  const body = document.querySelector('.files-body');
  const pane = document.getElementById('pluginsPane');
  const form = document.getElementById('plForm');
  const input = document.getElementById('plUrl');
  const installBtn = document.getElementById('plInstall');
  const statusEl = document.getElementById('plStatus');
  const listEl = document.getElementById('plList');
  const emptyEl = document.getElementById('plEmpty');
  const mcpBtn = document.getElementById('plMcp');
  const chooseEl = document.getElementById('plChoose');

  const REMOVE_ICON = '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';

  let open = false;
  let loaded = false;
  let loading = false;
  let reload = false;
  let installing = false;
  let items = [];
  const rows = new Map();
  const busy = new Set();

  listEl.hidden = true;
  emptyEl.hidden = true;

  /* ---------- helpers ---------- */
  const text = v => (typeof v === 'string' ? v : v == null ? '' : String(v));
  const errText = (e, fallback) => {
    const m = e && typeof e.message === 'string' ? e.message.trim() : '';
    return m || fallback;
  };

  function setStatus(message, kind) {
    statusEl.textContent = message || '';
    if (kind) statusEl.dataset.kind = kind; else delete statusEl.dataset.kind;
  }

  function normalize(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    const id = text(o.id);
    if (!id) return null;
    return {
      id,
      name: text(o.name) || text(o.repository) || id,
      version: text(o.version),
      status: text(o.status),
      error: text(o.error),
      enabled: Boolean(o.enabled),
      capabilities: Array.isArray(o.capabilities) ? o.capabilities.map(text) : [],
      kind: text(o.kind),
      notes: Array.isArray(o.notes) ? o.notes.map(text).filter(Boolean) : [],
    };
  }

  function setItems(next) {
    items = (Array.isArray(next) ? next : []).map(normalize).filter(Boolean);
    loaded = true;
    paint();
  }

  /* ---------- rows ---------- */
  function makeRow(id) {
    const row = document.createElement('div');
    row.className = 'pl-row';
    row.dataset.id = id;

    const top = document.createElement('div');
    top.className = 'pl-top';
    const name = document.createElement('button');
    name.type = 'button';
    name.className = 'pl-name';
    const ver = document.createElement('span');
    ver.className = 'pl-ver';
    const tag = document.createElement('span');
    tag.className = 'pl-tag';
    tag.hidden = true;
    top.append(name, ver, tag);

    const sub = document.createElement('div');
    sub.className = 'pl-sub';
    const dot = document.createElement('i');
    dot.className = 'pl-dot';
    dot.setAttribute('aria-hidden', 'true');
    const state = document.createElement('span');
    state.className = 'pl-state';
    const actions = document.createElement('div');
    actions.className = 'pl-actions';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'pl-toggle';
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-checked', 'false');
    const knob = document.createElement('i');
    knob.setAttribute('aria-hidden', 'true');
    toggle.appendChild(knob);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'pl-remove';
    remove.innerHTML = REMOVE_ICON;
    actions.append(toggle, remove);
    sub.append(dot, state, actions);

    const err = document.createElement('div');
    err.className = 'pl-err';
    err.hidden = true;

    row.append(top, sub, err);

    toggle.addEventListener('click', () => onToggle(id));
    remove.addEventListener('click', () => onRemove(id));
    name.addEventListener('click', () => editPlugin(id));
    row.addEventListener('animationend', e => { if (e.animationName === 'pl-in') row.style.animation = 'none'; });

    rows.set(id, { row, name, ver, tag, state, toggle, remove, err, id });
    return rows.get(id);
  }

  // Put a prompt into the chat composer: /plugin <id> or the MCP connection template.
  function draft(value) {
    document.dispatchEvent(new CustomEvent('zenith-draft', { detail: { text: value } }));
  }
  function editPlugin(id) {
    draft('/plugin ' + id + ' ');
    show(false);
  }

  function paintRow(r, item) {
    r.name.textContent = item.name;
    r.name.title = 'Change ' + item.name + ' with Zen';
    r.ver.textContent = item.version ? (/^v/i.test(item.version) ? item.version : 'v' + item.version) : '';
    r.ver.hidden = !item.version;
    const isMcp = item.capabilities.includes('mcp');
    const label = isMcp ? 'MCP' : item.capabilities.includes('provider') ? 'Models' : item.kind === 'claude' ? 'Claude' : item.kind === 'skill' ? 'Skill' : '';
    r.tag.textContent = label;
    r.tag.hidden = !label;
    r.row.title = item.notes.length ? item.notes.join('\n') : '';

    const stateText = item.status || (item.error ? 'Error' : item.enabled ? 'Enabled' : 'Disabled');
    r.state.textContent = stateText;
    r.state.title = stateText;

    r.toggle.setAttribute('aria-checked', item.enabled ? 'true' : 'false');
    r.toggle.setAttribute('aria-label', (item.enabled ? 'Disable ' : 'Enable ') + item.name);

    const isBusy = busy.has(item.id);
    r.row.dataset.state = isBusy ? 'busy' : item.error ? 'error' : item.enabled ? 'enabled' : 'disabled';
    r.toggle.disabled = isBusy;
    r.remove.disabled = isBusy;

    r.err.textContent = item.error || '';
    r.err.hidden = !item.error;
    r.remove.setAttribute('aria-label', 'Remove ' + item.name);
  }

  function paint() {
    const ids = new Set(items.map(p => p.id));
    for (const [id, r] of rows) {
      if (!ids.has(id)) { r.row.remove(); rows.delete(id); busy.delete(id); }
    }

    let cursor = listEl.firstChild;
    for (const item of items) {
      const r = rows.get(item.id) || makeRow(item.id);
      paintRow(r, item);
      if (r.row === cursor) cursor = cursor.nextSibling;
      else listEl.insertBefore(r.row, cursor);
    }

    listEl.hidden = items.length === 0;
    emptyEl.hidden = !loaded || items.length > 0;
  }

  /* ---------- data ---------- */
  async function refresh() {
    if (!bridge) return;
    if (loading) { reload = true; return; }
    loading = true;
    try {
      const list = await bridge.list();
      setItems(list);
      if (statusEl.dataset.kind === 'load-error') setStatus('');
    } catch (e) {
      if (!loaded) emptyEl.hidden = true;
      setStatus('Could not load plugins', 'load-error');
    } finally {
      loading = false;
      if (reload) { reload = false; refresh(); }
    }
  }

  /* ---------- operations ---------- */
  function githubUrl(value) {
    let v = value;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = 'https://' + v;
    try {
      const u = new URL(v);
      if (u.protocol !== 'https:' || u.hostname.toLowerCase() !== 'github.com') return null;
      if (u.username || u.password || u.port || u.search || u.hash) return null;
      if (!/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/tree\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)?\/?$/.test(u.pathname)) return null;
      return v;
    } catch (e) {
      return null;
    }
  }

  function setInstalling(on) {
    installing = on;
    form.toggleAttribute('data-busy', on);
    installBtn.disabled = on || !bridge;
    if (on) installBtn.setAttribute('aria-busy', 'true');
    else installBtn.removeAttribute('aria-busy');
  }

  // A marketplace names several plugins: they are listed under the field and one is installed on a click.
  function hideChoices() { chooseEl.hidden = true; chooseEl.textContent = ''; }
  function showChoices(url, list) {
    chooseEl.textContent = '';
    for (const p of list) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pl-pick';
      b.disabled = !p.ok;
      const n = document.createElement('span');
      n.className = 'pl-pick-name';
      n.textContent = text(p.name);
      const d = document.createElement('span');
      d.className = 'pl-pick-desc';
      d.textContent = p.ok ? text(p.description) : text(p.why) || 'Cannot be installed here';
      d.title = d.textContent;
      b.append(n, d);
      b.addEventListener('click', () => doInstall(url, text(p.name)));
      chooseEl.append(b);
    }
    chooseEl.hidden = list.length === 0;
  }

  async function onInstall(e) {
    if (e) e.preventDefault();
    if (!open || installing || !bridge) return;
    const url = githubUrl(input.value.trim());
    if (!url) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      setStatus('Enter a GitHub link', 'error');
      return;
    }
    input.removeAttribute('aria-invalid');
    hideChoices();
    await doInstall(url, '');
  }

  async function doInstall(url, plugin) {
    if (installing || !bridge) return;
    const typed = input.value;
    setInstalling(true);
    setStatus('Installing', 'progress');

    let res = null;
    try { res = await bridge.install(url, plugin); }
    catch (err) { res = { ok: false, error: errText(err, 'Install failed') }; }

    const ok = Boolean(res && res.ok);
    setInstalling(false);
    if (ok) {
      hideChoices();
      if (input.value === typed) input.value = '';
      setStatus('');
      await refresh();
    } else if (res && Array.isArray(res.choose) && res.choose.length) {
      showChoices(url, res.choose.map(p => ({ name: text(p && p.name), description: text(p && p.description), ok: Boolean(p && p.ok), why: text(p && p.why) })).filter(p => p.name));
      setStatus('Choose a plugin', '');
    } else if (res && res.record && res.record.id) {
      hideChoices();
      await refresh();
      setStatus('');
    } else {
      setStatus(text(res && res.error) || 'Install failed', 'error');
    }
    if (open) input.focus();
  }

  async function onToggle(id) {
    if (!bridge || busy.has(id)) return;
    const item = items.find(p => p.id === id);
    if (!item) return;
    const target = !item.enabled;
    busy.add(id);
    paint();

    let res = null;
    try { res = await bridge.toggle(id, target); }
    catch (err) { res = { ok: false, error: errText(err, '') }; }

    busy.delete(id);
    if (res && res.ok) {
      item.enabled = target;
      item.error = '';
      item.status = target ? 'Enabled' : 'Disabled';
      paint();
      refresh();
    } else {
      item.error = text(res && res.error) || 'Could not update plugin';
      paint();
    }
  }

  async function onRemove(id) {
    if (!bridge || busy.has(id)) return;
    const item = items.find(p => p.id === id);
    if (!item) return;
    const hadFocus = rows.has(id) && rows.get(id).row.contains(document.activeElement);
    busy.add(id);
    paint();

    let res = null;
    try { res = await bridge.remove(id); }
    catch (err) { res = { ok: false, error: errText(err, '') }; }

    busy.delete(id);
    if (res && res.ok !== false) {
      const index = items.findIndex(p => p.id === id);
      items = items.filter(p => p.id !== id);
      paint();
      if (hadFocus) {
        const next = items[index] || items[index - 1];
        const target = next && rows.has(next.id) ? rows.get(next.id).remove : installBtn;
        target.focus();
      }
      refresh();
    } else {
      item.error = text(res && res.error) || 'Could not remove plugin';
      paint();
    }
  }

  /* ---------- panel ---------- */
  function show(v) {
    if (v === open) return;
    const hadFocus = document.activeElement && pane.contains(document.activeElement);
    open = v;
    btn.setAttribute('aria-pressed', String(v));
    body.toggleAttribute('data-plugins', v);
    pane.setAttribute('aria-hidden', String(!v));
    pane.inert = !v;
    body.querySelector('.files-scroll').inert = v || body.hasAttribute('data-designs') || body.hasAttribute('data-brain');
    if (v) {
      document.dispatchEvent(new CustomEvent('zenith-pane', { detail: 'plugins' }));
      refresh();
      input.focus();
    } else if (hadFocus) {
      btn.focus();
    }
  }

  btn.setAttribute('aria-pressed', 'false');
  btn.addEventListener('click', () => show(!open));
  // The Design pane and this one share the same left column.
  document.addEventListener('zenith-pane', e => { if (e.detail !== 'plugins' && open) show(false); });
  mcpBtn.addEventListener('click', () => { draft('connect the mcp server from '); });
  form.addEventListener('submit', onInstall);
  input.addEventListener('input', () => {
    input.removeAttribute('aria-invalid');
    hideChoices();
    if (statusEl.dataset.kind === 'error') setStatus('');
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !open || e.defaultPrevented) return;
    const a = document.activeElement;
    if (a !== btn && !pane.contains(a)) return;
    e.preventDefault();
    show(false);
  });

  if (!bridge) {
    input.disabled = true;
    installBtn.disabled = true;
    setStatus('Plugins unavailable', 'error');
    return;
  }

  try { bridge.onChange(payload => { if (Array.isArray(payload)) setItems(payload); }); } catch (e) {}
  try { bridge.onProgress(p => {
    if (!installing) return;
    const m = text(p && p.message);
    if (m) setStatus(m, 'progress');
  }); } catch (e) {}

  refresh();
})();
