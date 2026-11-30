(() => {
  'use strict';
  const W = () => window.ZWASM, root = document.documentElement, shell = window.zenith || null, q = (id) => document.getElementById(id);
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };
  const applyTheme = () => { const t = store.get('zenith-theme'); if (t === 'light' || t === 'dark') root.dataset.theme = t; else delete root.dataset.theme; };
  applyTheme(); addEventListener('storage', (e) => { if (e.key === 'zenith-theme') applyTheme(); });
  const pulseAttr = (el, attr, ms) => { el.removeAttribute(attr); void el.offsetWidth; el.setAttribute(attr, ''); if (ms) { clearTimeout(el._pt); el._pt = setTimeout(() => el.removeAttribute(attr), ms); } };
  const slideGlow = (glow, target, instant) => { if (!glow || !target) return; if (instant) glow.style.transition = 'none'; glow.style.width = target.offsetWidth + 'px'; glow.style.transform = `translateX(${target.offsetLeft}px)`; if (instant) { void glow.offsetWidth; glow.style.transition = ''; } };
  const SEG_DEFS = W().call('ui.panel.settings_seg_defaults', {}), segDefault = (k) => (k === 'zenith-theme' ? (getComputedStyle(root).colorScheme.includes('light') ? 'light' : 'dark') : SEG_DEFS[k]);
  const segs = [...document.querySelectorAll('.seg')].map((el) => ({ el, key: el.dataset.key, glow: el.querySelector('.seg-glow'), opts: [...el.querySelectorAll('button')] }));
  const segValue = (s) => { const v = store.get(s.key); return s.opts.some((o) => o.dataset.v === v) ? v : segDefault(s.key); };
  function segPaint(s, instant) {
    const v = segValue(s);
    s.opts.forEach((o) => { const on = o.dataset.v === v; o.setAttribute('aria-checked', on); o.tabIndex = on ? 0 : -1; }); slideGlow(s.glow, s.opts.find((o) => o.dataset.v === v), instant);
  }
  function segPick(s, v, focus) {
    store.set(s.key, v); if (s.key === 'zenith-theme') applyTheme(); if (s.key === 'zenith-access') shell?.access?.set(v);
    segPaint(s); if (focus) s.opts.find((o) => o.dataset.v === v)?.focus();
  }
  segs.forEach((s) => {
    s.opts.forEach((o) => o.addEventListener('click', () => segPick(s, o.dataset.v)));
    s.el.addEventListener('keydown', (e) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { e.preventDefault(); e.stopPropagation(); const i = s.opts.findIndex((o) => o.dataset.v === segValue(s)); segPick(s, s.opts[(i + d + s.opts.length) % s.opts.length].dataset.v, true); } });
  }); addEventListener('storage', (e) => { const s = segs.find((x) => x.key === e.key); if (s) segPaint(s); });
  const instr = q('instructions'); let instrTimer = 0;
  const instrSave = () => { clearTimeout(instrTimer); instrTimer = 0; shell?.instructions?.set(instr.value); };
  if (shell?.instructions) {
    shell.instructions.get().then((t) => { const old = store.get('zenith-instructions') || ''; if (!t && old) { instr.value = old; shell.instructions.set(old); store.set('zenith-instructions', ''); } else instr.value = t || ''; }).catch(() => {});
    shell.instructions.onChange((t) => { if (document.activeElement !== instr) instr.value = t || ''; });
  }
  instr.addEventListener('input', () => { clearTimeout(instrTimer); instrTimer = setTimeout(instrSave, 300); }); addEventListener('pagehide', () => { if (instrTimer) instrSave(); });
  document.querySelectorAll('.grp').forEach((g) => {
    if (!g.querySelector('.grp-body')) return;
    const h = g.querySelector('.grp-head'); h.addEventListener('click', () => { const on = !g.hasAttribute('data-open'); g.toggleAttribute('data-open', on); h.setAttribute('aria-expanded', on); });
  });
  const provList = q('provList'), provSearch = q('provSearch'), provSearchWrap = q('provSearchWrap'), provNone = q('provNone'), provs = [];
  const GO_ICON = '<svg class="go-arrow" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6h7M6.5 3l3 3-3 3"/></svg><i class="go-spin" aria-hidden="true"></i>';
  function provState(p, s) { p.el.dataset.state = s; p.act.setAttribute('aria-expanded', s === 'form' || s === 'busy'); p.act.setAttribute('aria-label', (s === 'on' ? 'Disconnect ' : 'Connect ') + p.name); p.key.tabIndex = p.go.tabIndex = (s === 'form' || s === 'busy') ? 0 : -1; }
  function provPaint(list) { (list || []).forEach(({ id, connected }) => { const p = provs.find((x) => x.id === id); if (p && p.el.dataset.state !== 'busy') { if (connected) provState(p, 'on'); else if (p.el.dataset.state === 'on') provState(p, 'off'); } }); }
  async function provSubmit(p) {
    if (p.el.dataset.state !== 'form') return; const key = p.key.value.trim();
    if (!key || !shell?.providers) { pulseAttr(p.field, 'data-err', 900); return p.key.focus(); }
    provState(p, 'busy'); const r = await shell.providers.connect(p.id, key).catch(() => ({ ok: false }));
    if (r?.ok) { p.key.value = ''; provState(p, 'on'); pulseAttr(p.el, 'data-pop'); p.act.focus({ preventScroll: true }); }
    else { provState(p, 'form'); pulseAttr(p.field, 'data-err', 900); p.key.focus(); }
  }
  function adoptProv(el) {
    const p = { el, id: el.dataset.id, name: el.querySelector('.prov-name').textContent, act: el.querySelector('.prov-act'), key: el.querySelector('.prov-key'), go: el.querySelector('.prov-go'), field: el.querySelector('.prov-field') };
    provState(p, 'off');
    p.act.addEventListener('click', async () => {
      const s = p.el.dataset.state;
      if (s === 'off') { provState(p, 'form'); requestAnimationFrame(() => p.key.focus({ preventScroll: true })); }
      else if (s === 'form') { p.key.value = ''; provState(p, 'off'); }
      else if (s === 'on' && shell?.providers) { const r = await shell.providers.disconnect(p.id).catch(() => null); if (r?.ok) provState(p, 'off'); }
    }); p.go.addEventListener('click', () => provSubmit(p));
    p.key.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); provSubmit(p); } else if (e.key === 'Escape' && p.el.dataset.state === 'form') { e.stopPropagation(); p.key.value = ''; provState(p, 'off'); p.act.focus(); } });
    provs.push(p); return p;
  }
  function filterProvs() {
    const qr = (provSearch?.value || '').trim().toLowerCase(); let shown = 0;
    for (const p of provs) if (provList?.contains(p.el)) { const hit = !qr || p.name.toLowerCase().includes(qr); p.el.hidden = !hit; if (hit) shown++; }
    if (provNone) provNone.hidden = !(qr && shown === 0); if (provList) provList.toggleAttribute('data-fade', provList.scrollHeight > provList.clientHeight + 2);
  }
  document.querySelectorAll('.prov:not([data-trading]):not([data-content-prov])').forEach(adoptProv); provSearch?.addEventListener('input', filterProvs);
  let fQ = false; if (provList && 'ResizeObserver' in window) new ResizeObserver(() => { if (!fQ) { fQ = true; requestAnimationFrame(() => { fQ = false; filterProvs(); }); } }).observe(provList);
  if (shell?.providers) {
    shell.providers.list().then((list) => {
      const items = Array.isArray(list) ? list : [];
      for (const item of items) if (item.kind !== 'decision' && provList && !provs.some((p) => p.id === item.id)) { const w = document.createElement('div'); w.innerHTML = W().call('ui.panel.prov_card_html', { item, goIcon: GO_ICON }); provList.appendChild(w.firstElementChild); adoptProv(provList.lastElementChild); }
      if (provSearchWrap) provSearchWrap.hidden = provs.length <= 6; filterProvs(); provPaint(items);
    }).catch(() => {}); shell.providers.onChange((l) => { provPaint(l); refreshDecision(); });
  }
  // Trading accounts: two fields (key ID + secret). Keys go straight to the main process, which checks them
  // against the broker's paper endpoint and stores them encrypted; they are never read back into this window.
  const TACCT_ERR = { invalid: 'Alpaca refused these keys. Use the paper key ID and secret from the same generation.', network: 'Could not reach Alpaca. Check the connection and try again.', storage: 'This computer cannot store keys securely right now.', unknown: 'Unknown account.' };
  const taccts = [...document.querySelectorAll('.prov[data-trading]')].map((el) => ({ el, id: el.dataset.id, name: el.querySelector('.prov-name').textContent, act: el.querySelector('.prov-act'), keyId: el.querySelector('.tacct-id'), secret: el.querySelector('.tacct-secret'), go: el.querySelector('.prov-go'), fields: [...el.querySelectorAll('.prov-field')], err: el.querySelector('.tacct-err'), tag: el.querySelector('.prov-tag') }));
  const money = (v, cur) => { const n = Number(v); if (!Number.isFinite(n)) return ''; try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: cur || 'USD', maximumFractionDigits: 0 }).format(n); } catch (e) { return String(Math.round(n)); } };
  function taState(t, s) { t.el.dataset.state = s; t.act.setAttribute('aria-expanded', s === 'form' || s === 'busy'); t.act.setAttribute('aria-label', (s === 'on' ? 'Disconnect ' : 'Connect ') + t.name); [t.keyId, t.secret, t.go].forEach((n) => { n.tabIndex = (s === 'form' || s === 'busy') ? 0 : -1; }); if (s !== 'form' && s !== 'busy') t.err.textContent = ''; }
  const taClear = (t) => { t.keyId.value = ''; t.secret.value = ''; };
  const taTag = (t, item) => { const eq = item?.connected && item.account ? money(item.account.equity || item.account.cash, item.account.currency) : ''; t.tag.textContent = eq ? `Paper · ${eq}` : 'Paper'; };
  function taPaint(list) { (list || []).forEach((item) => { const t = taccts.find((x) => x.id === item.id); if (!t) return; taTag(t, item); if (t.el.dataset.state === 'busy' || t.el.dataset.state === 'form') return; taState(t, item.connected ? 'on' : 'off'); }); }
  async function taSubmit(t) {
    if (t.el.dataset.state !== 'form') return;
    const keyId = t.keyId.value.trim(), secret = t.secret.value.trim();
    if (!keyId || !secret || !shell?.trading) { const f = !keyId ? t.fields[0] : t.fields[1]; pulseAttr(f, 'data-err', 900); return (!keyId ? t.keyId : t.secret).focus(); }
    t.err.textContent = ''; taState(t, 'busy');
    const r = await shell.trading.connect(t.id, { keyId, secret }).catch(() => ({ ok: false, error: 'network' }));
    if (r?.ok) { taClear(t); taState(t, 'on'); taTag(t, { connected: true, account: r.account }); pulseAttr(t.el, 'data-pop'); t.act.focus({ preventScroll: true }); }
    else { taState(t, 'form'); t.fields.forEach((f) => pulseAttr(f, 'data-err', 900)); t.err.textContent = TACCT_ERR[r?.error] || TACCT_ERR.network; t.secret.focus(); }
  }
  taccts.forEach((t) => {
    taState(t, 'off');
    t.act.addEventListener('click', async () => {
      const s = t.el.dataset.state;
      if (s === 'off') { taState(t, 'form'); requestAnimationFrame(() => t.keyId.focus({ preventScroll: true })); }
      else if (s === 'form') { taClear(t); taState(t, 'off'); }
      else if (s === 'on' && shell?.trading) { const r = await shell.trading.disconnect(t.id).catch(() => null); if (r?.ok) { taState(t, 'off'); taTag(t, null); } }
    });
    t.go.addEventListener('click', () => taSubmit(t));
    t.keyId.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); t.secret.focus(); } });
    t.secret.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); taSubmit(t); } });
    [t.keyId, t.secret].forEach((n) => n.addEventListener('keydown', (e) => { if (e.key === 'Escape' && t.el.dataset.state === 'form') { e.stopPropagation(); taClear(t); taState(t, 'off'); t.act.focus(); } }));
  });
  if (shell?.trading && taccts.length) { shell.trading.list().then(taPaint).catch(() => {}); shell.trading.onChange(taPaint); }
  // Content providers (e.g. fal.ai). API keys go straight to the main process, verified and stored encrypted.
  const CPROV_ERR = { invalid: 'Invalid API key. Check your key and try again.', network: 'Could not reach provider. Check your connection and try again.', storage: 'This computer cannot store keys securely right now.', unknown: 'Unknown provider.' };
  const cprovs = [...document.querySelectorAll('.prov[data-content-prov]')].map((el) => ({ el, id: el.dataset.id, name: el.querySelector('.prov-name').textContent, act: el.querySelector('.prov-act'), key: el.querySelector('.prov-key'), go: el.querySelector('.prov-go'), field: el.querySelector('.prov-field'), err: el.querySelector('.cprov-err') }));
  function cpState(c, s) { c.el.dataset.state = s; c.act.setAttribute('aria-expanded', s === 'form' || s === 'busy'); c.act.setAttribute('aria-label', (s === 'on' ? 'Disconnect ' : 'Connect ') + c.name); c.key.tabIndex = c.go.tabIndex = (s === 'form' || s === 'busy') ? 0 : -1; if (s !== 'form' && s !== 'busy' && c.err) c.err.textContent = ''; }
  function cpPaint(list) { (list || []).forEach((item) => { const c = cprovs.find((x) => x.id === item.id); if (!c || c.el.dataset.state === 'busy' || c.el.dataset.state === 'form') return; cpState(c, item.connected ? 'on' : 'off'); }); }
  async function cpSubmit(c) {
    if (c.el.dataset.state !== 'form') return;
    const key = c.key.value.trim();
    if (!key || !shell?.content?.providers) { pulseAttr(c.field, 'data-err', 900); return c.key.focus(); }
    if (c.err) c.err.textContent = '';
    cpState(c, 'busy');
    const r = await shell.content.providers.connect(c.id, key).catch(() => ({ ok: false, error: 'network' }));
    if (r?.ok) { c.key.value = ''; cpState(c, 'on'); pulseAttr(c.el, 'data-pop'); c.act.focus({ preventScroll: true }); }
    else { cpState(c, 'form'); pulseAttr(c.field, 'data-err', 900); if (c.err) c.err.textContent = CPROV_ERR[r?.error] || CPROV_ERR.network; c.key.focus(); }
  }
  cprovs.forEach((c) => {
    cpState(c, 'off');
    c.act.addEventListener('click', async () => {
      const s = c.el.dataset.state;
      if (s === 'off') { cpState(c, 'form'); requestAnimationFrame(() => c.key.focus({ preventScroll: true })); }
      else if (s === 'form') { c.key.value = ''; cpState(c, 'off'); }
      else if (s === 'on' && shell?.content?.providers) { const r = await shell.content.providers.disconnect(c.id).catch(() => null); if (r?.ok) cpState(c, 'off'); }
    });
    c.go.addEventListener('click', () => cpSubmit(c));
    c.key.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); cpSubmit(c); } else if (e.key === 'Escape' && c.el.dataset.state === 'form') { e.stopPropagation(); c.key.value = ''; cpState(c, 'off'); c.act.focus(); } });
  });
  if (shell?.content?.providers && cprovs.length) { shell.content.providers.list().then(cpPaint).catch(() => {}); shell.content.providers.onChange(cpPaint); }
  const useSw = q('decisionUse'), paintDecision = (s) => { if (useSw) { useSw.setAttribute('aria-checked', String(Boolean(s?.enabled))); useSw.disabled = !(s?.connected); } };
  const refreshDecision = () => shell?.decision?.get().then(paintDecision).catch(() => {});
  useSw?.addEventListener('click', async () => { if (!shell?.decision || useSw.disabled) return; const on = useSw.getAttribute('aria-checked') !== 'true'; useSw.setAttribute('aria-checked', String(on)); try { paintDecision(await shell.decision.set({ enabled: on })); } catch (e) { useSw.setAttribute('aria-checked', String(!on)); } });
  if (shell?.decision) { refreshDecision(); shell.decision.onChange(paintDecision); }
  const clis = [...document.querySelectorAll('.cli')].map((el) => ({ el, id: el.dataset.id, name: el.querySelector('.prov-name').textContent, act: el.querySelector('.cli-act'), ver: el.querySelector('.cli-ver') }));
  const cliState = (c, s) => { c.el.dataset.state = s; c.act.setAttribute('aria-busy', s === 'finding' || s === 'updating'); c.act.setAttribute('aria-label', (s === 'off' || s === 'finding' ? 'Connect ' : 'Update ') + c.name); };
  const cliVer = (c, v) => { const t = v || ''; if (c.ver.textContent !== t) { c.ver.textContent = t; pulseAttr(c.ver, 'data-swap'); } };
  const cliPaint = (l) => (l || []).forEach(({ id, connected, version }) => { const c = clis.find((x) => x.id === id); if (c && c.el.dataset.state !== 'finding' && c.el.dataset.state !== 'updating') { cliState(c, connected ? 'on' : 'off'); cliVer(c, connected ? version : ''); } });
  clis.forEach((c) => {
    cliState(c, 'off');
    c.act.addEventListener('click', async () => {
      const s = c.el.dataset.state; if (!shell?.clis || s === 'finding' || s === 'updating') return;
      if (s === 'off') { cliState(c, 'finding'); const r = await shell.clis.connect(c.id).catch(() => null); if (r?.ok) { cliState(c, 'on'); cliVer(c, r.version); pulseAttr(c.el, 'data-pop'); } else { cliState(c, 'off'); pulseAttr(c.act, 'data-err', 900); } }
      else { cliState(c, 'updating'); const r = await shell.clis.update(c.id).catch(() => null); cliState(c, 'on'); if (r?.version) cliVer(c, r.version); if (r?.ok) { if (r.changed) pulseAttr(c.el, 'data-pop'); } else pulseAttr(c.act, 'data-err', 900); }
    });
  });
  if (shell?.clis) { shell.clis.list().then(cliPaint).catch(() => {}); shell.clis.onChange(cliPaint); }
  const saTree = q('saTree'), saPane = q('saPane'), saNotes = q('saNotes'), stClosed = new Set();
  let stSeen = new Set(), stDrawn = '', stTimer = 0, stBusy = false, stAgain = false;
  const Tiers = (() => {
    const LEVELS = ['low', 'medium', 'high'], SHORT = { low: 'low', medium: 'med', high: 'high' }, names = new Map();
    const drops = Object.fromEntries(LEVELS.map((lv) => [lv, saPane.querySelector(`.tier[data-level="${lv}"] .tier-drop`)]));
    const tags = Object.fromEntries(LEVELS.map((lv) => [lv, saPane.querySelector(`.tier[data-level="${lv}"] .tag`)]));
    let state = { tiers: { low: [], medium: [], high: [] }, off: [], notes: '' }, drag = null, notesT = 0;
    const levelOf = (r) => LEVELS.find((lv) => state.tiers[lv].includes(r)) || null, isOff = (r) => state.off.includes(r);
    const save = () => { state.notes = saNotes.value; paint(); shell?.subagents?.set(state).catch(() => {}); };
    const toggle = (r) => { state.off = isOff(r) ? state.off.filter((k) => k !== r) : [...state.off, r]; save(); };
    const place = (r, lv, bf) => { state = W().call('ui.panel.tiers_place', { state, ref: r, lv: lv || null, before: bf || null }); save(); };
    const dragStart = (e, ref, el) => { drag = { ref, el }; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', ref); } catch (err) {} requestAnimationFrame(() => { if (drag?.el === el) el.dataset.dragging = ''; }); };
    const dragEnd = () => { drag?.el?.removeAttribute('data-dragging'); drag = null; LEVELS.forEach((lv) => drops[lv].removeAttribute('data-over')); saTree.removeAttribute('data-over'); };
    function chip(ref) {
      const w = document.createElement('div'); w.innerHTML = W().call('ui.panel.tiers_chip_html', { ref, info: names.get(ref) || null });
      const el = w.firstElementChild;
      el.addEventListener('click', (e) => (e.target.closest('.x') ? place(ref, null) : toggle(ref)));
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(ref); } else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); place(ref, null); } });
      el.addEventListener('dragstart', (e) => dragStart(e, ref, el)); el.addEventListener('dragend', dragEnd); return el;
    }
    function paint() {
      for (const lv of LEVELS) {
        const box = drops[lv], want = state.tiers[lv], have = new Map([...box.querySelectorAll('.chip')].map((c) => [c.dataset.ref, c]));
        for (const [r, el] of have) if (!want.includes(r)) el.remove();
        want.forEach((r, i) => {
          let el = have.get(r); if (el?.hasAttribute('data-missing') && names.has(r)) { const fr = chip(r); fr.style.animation = 'none'; el.replaceWith(fr); el = fr; }
          if (!el) el = chip(r); const at = box.querySelectorAll('.chip')[i]; if (at !== el) box.insertBefore(el, at || null);
          el.toggleAttribute('data-off', isOff(r)); el.setAttribute('aria-pressed', String(!isOff(r)));
        }); tags[lv].textContent = want.length ? want.filter((r) => !isOff(r)).length + '/' + want.length : '';
      }
      saTree.querySelectorAll('.st-item[data-ref]').forEach((it) => { const r = it.dataset.ref, lv = levelOf(r), t = it.querySelector('.lv'); it.toggleAttribute('data-off', isOff(r)); it.setAttribute('aria-pressed', String(!isOff(r))); if (t.textContent !== (lv ? SHORT[lv] : '')) t.textContent = lv ? SHORT[lv] : ''; });
    }
    for (const lv of LEVELS) {
      const box = drops[lv];
      box.addEventListener('dragover', (e) => { if (drag) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; LEVELS.forEach((l) => drops[l].toggleAttribute('data-over', l === lv)); saTree.removeAttribute('data-over'); } });
      box.addEventListener('dragleave', (e) => { if (!box.contains(e.relatedTarget)) box.removeAttribute('data-over'); });
      box.addEventListener('drop', (e) => { if (!drag) return; e.preventDefault(); const b = [...box.querySelectorAll('.chip')].find((c) => c.dataset.ref !== drag.ref && ((r) => e.clientY < r.top || (e.clientY <= r.bottom && e.clientX < r.left + r.width / 2))(c.getBoundingClientRect())); const ref = drag.ref; dragEnd(); place(ref, lv, b ? b.dataset.ref : null); });
    }
    saTree.addEventListener('dragover', (e) => { if (drag && levelOf(drag.ref) && drag.el.classList.contains('chip')) { e.preventDefault(); LEVELS.forEach((lv) => drops[lv].removeAttribute('data-over')); saTree.dataset.over = ''; } });
    saTree.addEventListener('dragleave', (e) => { if (!saTree.contains(e.relatedTarget)) saTree.removeAttribute('data-over'); });
    saTree.addEventListener('drop', (e) => { if (drag?.el.classList.contains('chip')) { e.preventDefault(); const r = drag.ref; dragEnd(); place(r, null); } });
    const saveNotes = () => { clearTimeout(notesT); notesT = 0; state.notes = saNotes.value; shell?.subagents?.set(state).catch(() => {}); };
    saNotes.addEventListener('input', () => { clearTimeout(notesT); notesT = setTimeout(saveNotes, 400); });
    saNotes.addEventListener('blur', () => { if (notesT) saveNotes(); }); addEventListener('beforeunload', () => { if (notesT) saveNotes(); });
    shell?.subagents?.get().then((s) => { if (s?.tiers) { state = { tiers: { low: [...(s.tiers.low || [])], medium: [...(s.tiers.medium || [])], high: [...(s.tiers.high || [])] }, off: [...(s.off || [])], notes: typeof s.notes === 'string' ? s.notes : '' }; if (document.activeElement !== saNotes) saNotes.value = state.notes; paint(); } }).catch(() => {});
    shell?.subagents?.onChange((s) => { if (s?.tiers) { state = { tiers: { low: [...(s.tiers.low || [])], medium: [...(s.tiers.medium || [])], high: [...(s.tiers.high || [])] }, off: [...(s.off || [])], notes: typeof s.notes === 'string' ? s.notes : '' }; if (document.activeElement !== saNotes) saNotes.value = state.notes; paint(); } });
    return { toggle, known: (r, n, p) => names.set(r, { name: n, provider: p }), paint, dragStart, dragEnd };
  })();
  function stRender(cat) {
    const sig = JSON.stringify(cat); if (sig === stDrawn) return; stDrawn = sig;
    const sc = saTree.scrollTop, out = W().call('ui.panel.settings_tree_html', { cat, closed: [...stClosed], seen: [...stSeen] });
    saTree.innerHTML = out.html; (out.known || []).forEach((k) => Tiers.known(k.ref, k.name, k.provider));
    saTree.querySelectorAll('.st-sec').forEach((sec) => { const h = sec.querySelector('.st-head'); if (sec.hasAttribute('data-enter')) sec.addEventListener('animationend', () => sec.removeAttribute('data-enter'), { once: true }); h.addEventListener('click', () => { const now = !sec.hasAttribute('data-open'); sec.toggleAttribute('data-open', now); h.setAttribute('aria-expanded', now); if (now) stClosed.delete(sec.dataset.key); else stClosed.add(sec.dataset.key); }); });
    saTree.querySelectorAll('.st-row[data-enter]').forEach((r) => r.addEventListener('animationend', () => { r.removeAttribute('data-enter'); r.style.animationDelay = ''; }, { once: true }));
    saTree.querySelectorAll('.st-item').forEach((it) => { const ref = it.dataset.ref; it.addEventListener('click', () => Tiers.toggle(ref)); it.addEventListener('dragstart', (e) => Tiers.dragStart(e, ref, it)); it.addEventListener('dragend', Tiers.dragEnd); });
    stSeen = new Set(out.seen || []); saTree.scrollTop = sc; Tiers.paint();
  }
  async function stLoad() { if (!shell?.catalog) return stRender({ api: [], subs: [] }); if (stBusy) { stAgain = true; return; } stBusy = true; try { stRender(await shell.catalog.get()); } catch (e) {} stBusy = false; if (stAgain) { stAgain = false; stLoad(); } }
  const stReload = () => { clearTimeout(stTimer); stTimer = setTimeout(stLoad, 150); };
  shell?.providers?.onChange(stReload); shell?.clis?.onChange(stReload); stLoad(); shell?.connections?.verify?.().catch(() => {});
  if (shell?.app) shell.app.shownVersion().then((v) => { q('appVersion').textContent = v; }).catch(() => {});
  const tabs = [...document.querySelectorAll('.tab')], glow = document.querySelector('.tab-glow'), panels = [...document.querySelectorAll('.tab-panel')];
  let current = 'general', closing = false;
  function show(name, focus) {
    current = name; tabs.forEach((b) => { const on = b.dataset.tab === name; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); });
    panels.forEach((p) => p.toggleAttribute('data-on', p.dataset.panel === name)); segs.forEach((s) => { if (s.el.closest('.tab-panel').dataset.panel === name) segPaint(s, true); });
    slideGlow(glow, tabs.find((b) => b.dataset.tab === current), false);
  }
  const close = () => { if (!closing) { closing = true; document.body.removeAttribute('data-open'); setTimeout(() => (shell ? shell.window.close() : window.close()), 260); } };
  tabs.forEach((b) => b.addEventListener('click', () => show(b.dataset.tab)));
  document.querySelector('.tabs').addEventListener('keydown', (e) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { e.preventDefault(); const i = tabs.findIndex((b) => b.dataset.tab === current); show(tabs[(i + d + tabs.length) % tabs.length].dataset.tab, true); } });
  document.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); }); document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  document.fonts.ready.then(() => { slideGlow(glow, tabs.find((b) => b.dataset.tab === current), true); segs.forEach((s) => segPaint(s, true)); requestAnimationFrame(() => requestAnimationFrame(() => document.body.setAttribute('data-open', ''))); tabs[0].focus({ preventScroll: true }); });
})();
