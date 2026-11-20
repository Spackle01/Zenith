(() => {
/* theme follows the main window (shared localStorage) */
const root = document.documentElement;
const applyTheme = () => {
  let t = null;
  try { t = localStorage.getItem('zenith-theme'); } catch (e) {}
  if (t === 'light' || t === 'dark') root.dataset.theme = t; else delete root.dataset.theme;
};
applyTheme();
addEventListener('storage', e => { if (e.key === 'zenith-theme') applyTheme(); });

const shell = window.zenith || null;

/* ---------- segmented choices (theme, access) ---------- */
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
};
const DEFAULTS = {
  'zenith-theme': () => getComputedStyle(root).colorScheme.includes('light') ? 'light' : 'dark',
  'zenith-access': () => 'turbo',
  'zenith-retries': () => '3',
  'zenith-retry-wait': () => 'normal',
  'zenith-au-background': () => 'on',
  'zenith-au-login': () => 'off',
};
const segs = [...document.querySelectorAll('.seg')].map(el => ({
  el, key: el.dataset.key, glow: el.querySelector('.seg-glow'), opts: [...el.querySelectorAll('button')],
}));
function segValue(s) {
  const v = store.get(s.key);
  return s.opts.some(o => o.dataset.v === v) ? v : DEFAULTS[s.key]();
}
function segPaint(s, instant) {
  const v = segValue(s);
  s.opts.forEach(o => { const on = o.dataset.v === v; o.setAttribute('aria-checked', on); o.tabIndex = on ? 0 : -1; });
  const o = s.opts.find(o => o.dataset.v === v);
  if (instant) s.glow.style.transition = 'none';
  s.glow.style.width = o.offsetWidth + 'px';
  s.glow.style.transform = 'translateX(' + o.offsetLeft + 'px)';
  if (instant) { void s.glow.offsetWidth; s.glow.style.transition = ''; }
}
function segPick(s, v, focus) {
  store.set(s.key, v);
  if (s.key === 'zenith-theme') applyTheme();
  if (s.key === 'zenith-access' && shell && shell.access) shell.access.set(v);
  if (s.key.startsWith('zenith-au-') && shell && shell.automations) shell.automations.setSettings({ background: store.get('zenith-au-background') !== 'off', login: store.get('zenith-au-login') === 'on' }).catch(() => {});
  segPaint(s);
  if (focus) s.opts.find(o => o.dataset.v === v).focus();
}
segs.forEach(s => {
  s.opts.forEach(o => o.addEventListener('click', () => segPick(s, o.dataset.v)));
  s.el.addEventListener('keydown', e => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault(); e.stopPropagation();
    const i = s.opts.findIndex(o => o.dataset.v === segValue(s));
    segPick(s, s.opts[(i + step + s.opts.length) % s.opts.length].dataset.v, true);
  });
});
addEventListener('storage', e => { const s = segs.find(s => s.key === e.key); if (s) segPaint(s); });

/* ---------- custom instructions (every agent reads them first) ---------- */
// The text lives in the main process, which hands it to the lead, every manager and every worker.
const instr = document.getElementById('instructions');
let instrTimer = 0;
const instrSave = () => { clearTimeout(instrTimer); instrTimer = 0; if (shell && shell.instructions) shell.instructions.set(instr.value); };
if (shell && shell.instructions) {
  shell.instructions.get().then((text) => {
    const old = store.get('zenith-instructions') || '';
    if (!text && old) { instr.value = old; shell.instructions.set(old); store.set('zenith-instructions', ''); }   // moved from the browser storage of earlier versions
    else instr.value = text || '';
  }).catch(() => {});
  shell.instructions.onChange((text) => { if (document.activeElement !== instr) instr.value = text || ''; });
}
instr.addEventListener('input', () => { clearTimeout(instrTimer); instrTimer = setTimeout(instrSave, 300); });
addEventListener('pagehide', () => { if (instrTimer) instrSave(); });

/* ---------- model providers ---------- */
document.querySelectorAll('.grp').forEach(g => {
  const head = g.querySelector('.grp-head');
  if (!g.querySelector('.grp-body')) return; // subscription connections: not wired yet
  head.addEventListener('click', () => {
    const open = !g.hasAttribute('data-open');
    g.toggleAttribute('data-open', open);
    head.setAttribute('aria-expanded', open);
  });
});
// The API providers come from the main process catalogue (app/providers.cjs), so a
// provider added there shows up here without touching this file.
const provList = document.getElementById('provList');
const provSearch = document.getElementById('provSearch');
const provSearchWrap = document.getElementById('provSearchWrap');
const provNone = document.getElementById('provNone');
const provs = [];
const GO_ICON = '<svg class="go-arrow" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6h7M6.5 3l3 3-3 3"/></svg><i class="go-spin" aria-hidden="true"></i>';

function provState(p, s) {
  p.el.dataset.state = s;
  p.act.setAttribute('aria-expanded', s === 'form' || s === 'busy');
  p.act.setAttribute('aria-label', (s === 'on' ? 'Disconnect ' : 'Connect ') + p.name);
  p.key.tabIndex = p.go.tabIndex = (s === 'form' || s === 'busy') ? 0 : -1;
}
function provPaint(list) {
  (list || []).forEach(({ id, connected }) => {
    const p = provs.find(x => x.id === id);
    if (!p || p.el.dataset.state === 'busy') return;
    if (connected) provState(p, 'on');
    else if (p.el.dataset.state === 'on') provState(p, 'off');
  });
}
function provError(p) {
  p.field.removeAttribute('data-err');
  void p.field.offsetWidth;
  p.field.setAttribute('data-err', '');
  clearTimeout(p.errT);
  p.errT = setTimeout(() => p.field.removeAttribute('data-err'), 900);
}
async function provSubmit(p) {
  if (p.el.dataset.state !== 'form') return;
  const key = p.key.value.trim();
  if (!key || !shell || !shell.providers) { provError(p); p.key.focus(); return; }
  provState(p, 'busy');
  let r;
  try { r = await shell.providers.connect(p.id, key); } catch (e) { r = { ok: false }; }
  if (r && r.ok) {
    p.key.value = '';
    provState(p, 'on');
    p.el.removeAttribute('data-pop'); void p.el.offsetWidth; p.el.setAttribute('data-pop', '');
    p.act.focus({ preventScroll: true });
  } else {
    provState(p, 'form');
    provError(p);
    p.key.focus();
  }
}
// One provider row: same markup the settings page used to spell out by hand.
function typify(p) {
  provState(p, 'off');
  p.act.addEventListener('click', async () => {
    const s = p.el.dataset.state;
    if (s === 'off') { provState(p, 'form'); requestAnimationFrame(() => p.key.focus({ preventScroll: true })); }
    else if (s === 'form') { p.key.value = ''; provState(p, 'off'); }
    else if (s === 'on' && shell && shell.providers) {
      try { const r = await shell.providers.disconnect(p.id); if (r && r.ok) provState(p, 'off'); } catch (e) {}
    }
  });
  p.go.addEventListener('click', () => provSubmit(p));
  p.key.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); provSubmit(p); }
    else if (e.key === 'Escape' && p.el.dataset.state === 'form') { e.stopPropagation(); p.key.value = ''; provState(p, 'off'); p.act.focus(); }
  });
  provs.push(p);
  return p;
}
function adoptProv(el) {
  return typify({
    el, id: el.dataset.id, name: el.querySelector('.prov-name').textContent,
    act: el.querySelector('.prov-act'), key: el.querySelector('.prov-key'),
    go: el.querySelector('.prov-go'), field: el.querySelector('.prov-field'),
  });
}
function buildProv(item) {
  const el = document.createElement('div');
  el.className = 'prov';
  el.dataset.id = item.id;
  el.innerHTML = '<div class="prov-row"><i class="prov-dot" aria-hidden="true"></i><span class="prov-name"></span>' +
    '<button type="button" class="prov-act" aria-expanded="false"><span class="pa pa-connect">Connect</span>' +
    '<span class="pa pa-on">Connected</span><span class="pa pa-off">Disconnect</span></button></div>' +
    '<div class="prov-form"><div class="prov-form-in"><div class="prov-field"><input type="password" class="prov-key" ' +
    'autocomplete="off" spellcheck="false" maxlength="512"><button type="button" class="prov-go">' + GO_ICON + '</button></div></div></div>';
  el.querySelector('.prov-name').textContent = item.name;
  el.querySelector('.prov-act').setAttribute('aria-label', 'Connect ' + item.name);
  el.querySelector('.prov-key').setAttribute('aria-label', item.name + ' API key');
  el.querySelector('.prov-go').setAttribute('aria-label', 'Connect ' + item.name);
  provList.appendChild(el);
  return adoptProv(el);
}
function filterProvs() {
  const q = (provSearch && provSearch.value || '').trim().toLowerCase();
  let shown = 0;
  for (const p of provs) {
    if (!provList || !provList.contains(p.el)) continue;   // the decision card has its own group
    const hit = !q || p.name.toLowerCase().includes(q);
    p.el.hidden = !hit;
    if (hit) shown++;
  }
  if (provNone) provNone.hidden = !(q && shown === 0);
  // The list scrolls without a scrollbar; the fade says so only while it actually overflows.
  if (provList) provList.toggleAttribute('data-fade', provList.scrollHeight > provList.clientHeight + 2);
}
// The decision provider keeps its own card (it has a switch); everything else is built.
document.querySelectorAll('.prov').forEach(adoptProv);
if (provSearch) provSearch.addEventListener('input', filterProvs);
// The observer fires on every frame the list's height changes; one filter per frame is enough,
// and it keeps filterProvs from forcing a layout inside each observer callback.
let filterQueued = false;
const queueFilter = () => {
  if (filterQueued) return;
  filterQueued = true;
  requestAnimationFrame(() => { filterQueued = false; filterProvs(); });
};
if (provList && 'ResizeObserver' in window) new ResizeObserver(queueFilter).observe(provList);
if (shell && shell.providers) {
  shell.providers.list().then((list) => {
    const items = Array.isArray(list) ? list : [];
    for (const item of items) if (item.kind !== 'decision' && provList && !provs.some(p => p.id === item.id)) buildProv(item);
    if (provSearchWrap) provSearchWrap.hidden = provs.length <= 6;
    filterProvs();
    provPaint(items);
  }).catch(() => {});
  shell.providers.onChange((list) => { provPaint(list); refreshDecision(); });
}

/* ---------- decision model (TypeSafe Jev) ---------- */
const useSw = document.getElementById('decisionUse');
function paintDecision(s) {
  if (!useSw) return;
  useSw.setAttribute('aria-checked', String(Boolean(s && s.enabled)));
  useSw.disabled = !(s && s.connected);
}
const refreshDecision = () => { if (shell && shell.decision) shell.decision.get().then(paintDecision).catch(() => {}); };
if (useSw) useSw.addEventListener('click', async () => {
  if (!shell || !shell.decision || useSw.disabled) return;
  const on = useSw.getAttribute('aria-checked') !== 'true';
  useSw.setAttribute('aria-checked', String(on));
  try { paintDecision(await shell.decision.set({ enabled: on })); } catch (e) { useSw.setAttribute('aria-checked', String(!on)); }
});
if (shell && shell.decision) { refreshDecision(); shell.decision.onChange(paintDecision); }

/* ---------- subscription connections (local CLIs) ---------- */
const clis = [...document.querySelectorAll('.cli')].map(el => ({
  el, id: el.dataset.id, name: el.querySelector('.prov-name').textContent,
  act: el.querySelector('.cli-act'), ver: el.querySelector('.cli-ver'),
}));
function cliState(c, s) {
  c.el.dataset.state = s;
  c.act.setAttribute('aria-busy', s === 'finding' || s === 'updating');
  c.act.setAttribute('aria-label', (s === 'off' || s === 'finding' ? 'Connect ' : 'Update ') + c.name);
}
function cliVersion(c, v) {
  const text = v || '';
  if (c.ver.textContent === text) return;
  c.ver.textContent = text;
  c.ver.removeAttribute('data-swap'); void c.ver.offsetWidth; c.ver.setAttribute('data-swap', '');
}
function cliPop(c) { c.el.removeAttribute('data-pop'); void c.el.offsetWidth; c.el.setAttribute('data-pop', ''); }
function cliError(c) {
  c.act.removeAttribute('data-err'); void c.act.offsetWidth;
  c.act.setAttribute('data-err', '');
  clearTimeout(c.errT);
  c.errT = setTimeout(() => c.act.removeAttribute('data-err'), 900);
}
function cliPaint(list) {
  (list || []).forEach(({ id, connected, version }) => {
    const c = clis.find(c => c.id === id);
    if (!c || c.el.dataset.state === 'finding' || c.el.dataset.state === 'updating') return;
    cliState(c, connected ? 'on' : 'off');
    cliVersion(c, connected ? version : '');
  });
}
clis.forEach(c => {
  cliState(c, 'off');
  c.act.addEventListener('click', async () => {
    const s = c.el.dataset.state;
    if (!shell || !shell.clis || s === 'finding' || s === 'updating') return;
    if (s === 'off') {
      cliState(c, 'finding');
      let r; try { r = await shell.clis.connect(c.id); } catch (e) { r = { ok: false }; }
      if (r && r.ok) { cliState(c, 'on'); cliVersion(c, r.version); cliPop(c); }
      else { cliState(c, 'off'); cliError(c); }
    } else {
      cliState(c, 'updating');
      let r; try { r = await shell.clis.update(c.id); } catch (e) { r = { ok: false }; }
      cliState(c, 'on');
      if (r && r.version) cliVersion(c, r.version);
      if (r && r.ok) { if (r.changed) cliPop(c); }
      else cliError(c);
    }
  });
});
if (shell && shell.clis) {
  shell.clis.list().then(cliPaint).catch(() => {});
  shell.clis.onChange(cliPaint);
}

/* ---------- subagent use: model tree ---------- */
const saTree = document.getElementById('saTree');
const ST_BRANCH = (() => {
  const ROW = 28, TRUNK = 10, END = 22, r = Math.min(7, ROW / 2 - 2), mid = ROW / 2;
  return '<svg class="st-br" width="' + (END + 2) + '" height="' + ROW + '" aria-hidden="true">' +
    '<path class="t" d="M ' + TRUNK + ' 0 V ' + (mid - r) + '"/>' +
    '<path class="c" d="M ' + TRUNK + ' ' + (mid - r) + ' A ' + r + ' ' + r + ' 0 0 0 ' + (TRUNK + r) + ' ' + mid + ' H ' + END + '"/>' +
    '<path class="d" d="M ' + TRUNK + ' ' + (mid - r) + ' V ' + ROW + '"/></svg>';
})();
const stClosed = new Set();
let stDrawn = '', stSeen = new Set();
const stEl = (tag, cls) => { const e = document.createElement(tag); e.className = cls; return e; };
function stRender(cat) {
  const sig = JSON.stringify(cat);
  if (sig === stDrawn) return;
  stDrawn = sig;
  const scroll = saTree.scrollTop;
  saTree.textContent = '';
  const seen = new Set();
  [['api', 'API models', cat.api || []], ['subs', 'Connected models', cat.subs || []]].forEach(([tk, title, provs]) => {
    const root = stEl('div', 'st-root');
    const t = stEl('div', 'st-title'); t.textContent = title; root.appendChild(t);
    const group = stEl('div', 'st-group');
    group.toggleAttribute('data-empty', !provs.length);
    provs.forEach(p => {
      const key = tk + ':' + p.id;
      const open = !stClosed.has(key);
      const sec = stEl('div', 'st-sec');
      if (open) sec.dataset.open = '';
      const fresh = !stSeen.has(key);
      seen.add(key);
      if (fresh) { sec.dataset.enter = ''; sec.addEventListener('animationend', () => sec.removeAttribute('data-enter'), { once: true }); }
      sec.innerHTML = '<button type="button" class="st-head" aria-expanded="' + open + '"><span class="hl"></span><span class="tag"></span></button>' +
        '<div class="st-body"><div class="st-fold"><div class="st-tree"></div></div></div>';
      sec.querySelector('.hl').textContent = p.name;
      sec.querySelector('.tag').textContent = p.models.length;
      const head = sec.querySelector('.st-head');
      head.addEventListener('click', () => {
        const now = !sec.hasAttribute('data-open');
        sec.toggleAttribute('data-open', now);
        head.setAttribute('aria-expanded', now);
        if (now) stClosed.delete(key); else stClosed.add(key);
      });
      const tree = sec.querySelector('.st-tree');
      p.models.forEach((m, i) => {
        const mk = key + ':' + m.id;
        const row = stEl('div', 'st-row' + (i === p.models.length - 1 ? ' last' : ''));
        if (!stSeen.has(mk)) {
          row.dataset.enter = ''; row.style.animationDelay = (fresh ? 80 : 0) + i * 45 + 'ms';
          row.addEventListener('animationend', () => { row.removeAttribute('data-enter'); row.style.animationDelay = ''; }, { once: true });
        }
        seen.add(mk);
        row.innerHTML = '<button type="button" class="st-item" draggable="true">' + ST_BRANCH + '<span class="lbl"></span><span class="lv"></span></button>';
        const item = row.querySelector('.st-item');
        item.querySelector('.lbl').textContent = m.name;
        const ref = p.id + '/' + m.id;
        item.dataset.key = mk;
        item.dataset.ref = ref;
        Tiers.known(ref, m.name, p.name);
        item.addEventListener('click', () => Tiers.toggle(ref));
        item.addEventListener('dragstart', e => Tiers.dragStart(e, ref, item));
        item.addEventListener('dragend', () => Tiers.dragEnd());
        tree.appendChild(row);
      });
      group.appendChild(sec);
    });
    root.appendChild(group);
    saTree.appendChild(root);
  });
  stSeen = seen;
  saTree.scrollTop = scroll;
  Tiers.paint();
}

/* ---------- subagent use: levels (drag models in) and switched-off models (click) ---------- */
const Tiers = (() => {
  const LEVELS = ['low', 'medium', 'high'];
  const SHORT = { low: 'low', medium: 'med', high: 'high' };
  const pane = document.getElementById('saPane');
  const drops = Object.fromEntries(LEVELS.map(lv => [lv, pane.querySelector('.tier[data-level="' + lv + '"] .tier-drop')]));
  const tags = Object.fromEntries(LEVELS.map(lv => [lv, pane.querySelector('.tier[data-level="' + lv + '"] .tag')]));
  const names = new Map();         // "provider/id" -> { name, provider }
  let state = { tiers: { low: [], medium: [], high: [] }, off: [], notes: '' };
  let drag = null;                 // { ref, el }

  const levelOf = ref => LEVELS.find(lv => state.tiers[lv].includes(ref)) || null;
  const isOff = ref => state.off.includes(ref);
  function save() {
    state.notes = document.getElementById('saNotes').value;
    paint();
    if (shell && shell.subagents) shell.subagents.set(state).catch(() => {});
  }
  function toggle(ref) {
    state.off = isOff(ref) ? state.off.filter(k => k !== ref) : [...state.off, ref];
    save();
  }
  function place(ref, lv, before) {
    for (const l of LEVELS) state.tiers[l] = state.tiers[l].filter(k => k !== ref);
    if (lv) {
      const list = state.tiers[lv];
      const i = before ? list.indexOf(before) : -1;
      list.splice(i < 0 ? list.length : i, 0, ref);
    }
    save();
  }

  function chip(ref) {
    const info = names.get(ref);
    const el = document.createElement('div');
    el.className = 'chip'; el.draggable = true; el.tabIndex = 0;
    el.setAttribute('role', 'listitem');
    el.dataset.ref = ref;
    el.innerHTML = '<span class="nm"></span><span class="pv"></span><button type="button" class="x" tabindex="-1" aria-label="Remove"><svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"><path d="M1.5 1.5l5 5M6.5 1.5l-5 5"/></svg></button>';
    el.querySelector('.nm').textContent = info ? info.name : ref.split('/').slice(1).join('/');
    el.querySelector('.pv').textContent = info ? info.provider : ref.split('/')[0];
    if (!info) el.dataset.missing = '';
    el.addEventListener('click', e => { if (e.target.closest('.x')) place(ref, null); else toggle(ref); });
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(ref); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); place(ref, null); }
    });
    el.addEventListener('dragstart', e => dragStart(e, ref, el));
    el.addEventListener('dragend', dragEnd);
    return el;
  }

  // Redraw only what changed, so chips keep their place (and their entry animation runs once).
  function paint() {
    for (const lv of LEVELS) {
      const box = drops[lv], want = state.tiers[lv];
      const have = new Map([...box.querySelectorAll('.chip')].map(c => [c.dataset.ref, c]));
      for (const [ref, el] of have) if (!want.includes(ref)) el.remove();
      want.forEach((ref, i) => {
        let el = have.get(ref);
        if (el && el.hasAttribute('data-missing') && names.has(ref)) { const fresh = chip(ref); fresh.style.animation = 'none'; el.replaceWith(fresh); el = fresh; }
        if (!el) el = chip(ref);
        const at = box.querySelectorAll('.chip')[i];
        if (at !== el) box.insertBefore(el, at || null);
        el.toggleAttribute('data-off', isOff(ref));
        el.setAttribute('aria-pressed', String(!isOff(ref)));
      });
      tags[lv].textContent = want.length ? want.filter(r => !isOff(r)).length + '/' + want.length : '';
    }
    saTree.querySelectorAll('.st-item[data-ref]').forEach(it => {
      const ref = it.dataset.ref, lv = levelOf(ref);
      it.toggleAttribute('data-off', isOff(ref));
      it.setAttribute('aria-pressed', String(!isOff(ref)));
      const t = it.querySelector('.lv');
      if (t.textContent !== (lv ? SHORT[lv] : '')) t.textContent = lv ? SHORT[lv] : '';
    });
  }

  /* drag and drop: tree -> level, level -> level (with order), level -> tree removes */
  function dragStart(e, ref, el) {
    drag = { ref, el };
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', ref); } catch (err) {}
    requestAnimationFrame(() => { if (drag && drag.el === el) el.dataset.dragging = ''; });
  }
  function clearOver() {
    for (const lv of LEVELS) drops[lv].removeAttribute('data-over');
    saTree.removeAttribute('data-over');
  }
  function dragEnd() {
    if (drag && drag.el) drag.el.removeAttribute('data-dragging');
    drag = null;
    clearOver();
  }
  // the chip the drop lands before (by pointer position), or null for the end
  function beforeAt(box, x, y) {
    for (const c of box.querySelectorAll('.chip')) {
      if (drag && c.dataset.ref === drag.ref) continue;
      const r = c.getBoundingClientRect();
      if (y < r.top) return c;
      if (y <= r.bottom && x < r.left + r.width / 2) return c;
    }
    return null;
  }
  for (const lv of LEVELS) {
    const box = drops[lv];
    box.addEventListener('dragover', e => {
      if (!drag) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      for (const l of LEVELS) drops[l].toggleAttribute('data-over', l === lv);
      saTree.removeAttribute('data-over');
    });
    box.addEventListener('dragleave', e => { if (!box.contains(e.relatedTarget)) box.removeAttribute('data-over'); });
    box.addEventListener('drop', e => {
      if (!drag) return;
      e.preventDefault();
      const b = beforeAt(box, e.clientX, e.clientY);
      const ref = drag.ref;
      dragEnd();
      place(ref, lv, b ? b.dataset.ref : null);
    });
  }
  saTree.addEventListener('dragover', e => {
    if (!drag || !levelOf(drag.ref) || !drag.el.classList.contains('chip')) return;
    e.preventDefault();
    clearOver();
    saTree.dataset.over = '';
  });
  saTree.addEventListener('dragleave', e => { if (!saTree.contains(e.relatedTarget)) saTree.removeAttribute('data-over'); });
  saTree.addEventListener('drop', e => {
    if (!drag || !drag.el.classList.contains('chip')) return;
    e.preventDefault();
    const ref = drag.ref;
    dragEnd();
    place(ref, null);
  });

  function known(ref, name, provider) { names.set(ref, { name, provider }); }
  function load(s) {
    if (!s || !s.tiers) return;
    state = { tiers: { low: [...(s.tiers.low || [])], medium: [...(s.tiers.medium || [])], high: [...(s.tiers.high || [])] }, off: [...(s.off || [])], notes: typeof s.notes === 'string' ? s.notes : '' };
    if (document.activeElement !== notes && notes.value !== state.notes) notes.value = state.notes;
    paint();
  }
  // custom instructions for how the models are used (saved shortly after typing stops)
  const notes = document.getElementById('saNotes');
  let notesT = 0;
  const saveNotes = () => { clearTimeout(notesT); notesT = 0; state.notes = notes.value; if (shell && shell.subagents) shell.subagents.set(state).catch(() => {}); };
  notes.addEventListener('input', () => { clearTimeout(notesT); notesT = setTimeout(saveNotes, 400); });
  notes.addEventListener('blur', () => { if (notesT) saveNotes(); });
  window.addEventListener('beforeunload', () => { if (notesT) saveNotes(); });
  if (shell && shell.subagents) {
    shell.subagents.get().then(load).catch(() => {});
    shell.subagents.onChange(load);
  }
  return { toggle, known, paint, dragStart, dragEnd };
})();
let stTimer = 0, stBusy = false, stAgain = false;
async function stLoad() {
  if (!shell || !shell.catalog) { stRender({ api: [], subs: [] }); return; }
  if (stBusy) { stAgain = true; return; }
  stBusy = true;
  try { stRender(await shell.catalog.get()); } catch (e) {}
  stBusy = false;
  if (stAgain) { stAgain = false; stLoad(); }
}
const stReload = () => { clearTimeout(stTimer); stTimer = setTimeout(stLoad, 150); };
if (shell && shell.providers) shell.providers.onChange(stReload);
if (shell && shell.clis) shell.clis.onChange(stReload);
stLoad();
if (shell && shell.connections) shell.connections.verify().catch(() => {});

/* ---------- managers: the presets, in the section they belong to, and the skills each one brings ---------- */
const mgList = document.getElementById('mgList');
const MG_CHEV = '<svg class="chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 2.5L8 6l-3.5 3.5"/></svg>';
const MG_PHASES = [['concept', 'Concept'], ['research', 'Research'], ['design', 'Design'], ['build', 'Build'], ['compose', 'Compose'], ['review', 'Review']];
let mgDrawn = '';
let mgBusy = false;
async function mgLoad() {
  // window focus fires this on every focus; one list in flight is enough, the next focus re-checks.
  if (!shell || !shell.library || mgBusy) return;
  mgBusy = true;
  let list = null;
  try { list = await shell.library.list(); } catch (e) {}
  mgBusy = false;
  if (!Array.isArray(list)) return;
  const sig = JSON.stringify(list);
  if (sig === mgDrawn) return;
  mgDrawn = sig;
  const open = new Set([...mgList.querySelectorAll('.grp[data-open]')].map(g => g.dataset.id));
  mgList.textContent = '';
  const section = (title, items) => {
    if (!items.length) return;
    const box = document.createElement('div');
    box.className = 'mg-sec';
    const h = document.createElement('div');
    h.className = 'mg-sec-head';
    h.textContent = title;
    box.appendChild(h);
    const order = MG_PHASES.map(p => p[0]).concat([...new Set(items.map(p => p.phase).filter(p => !MG_PHASES.some(x => x[0] === p)))]);
    for (const key of order) {
      const inPhase = items.filter(p => p.phase === key);
      if (!inPhase.length) continue;
      const ph = document.createElement('div');
      ph.className = 'mg-phase';
      ph.textContent = (MG_PHASES.find(x => x[0] === key) || [key, key])[1];
      box.appendChild(ph);
      inPhase.forEach(p => box.appendChild(mgRow(p, open)));
    }
    mgList.appendChild(box);
  };
  section('Built-in', list.filter(p => !p.own));
  section('Extensions', list.filter(p => p.own));
}
const mgRow = (p, open) => {
  const g = document.createElement('div');
  g.className = 'grp';
  g.dataset.id = p.id;
  g.innerHTML = '<button type="button" class="grp-head" aria-expanded="false"><span></span><i class="mg-n"></i>' + MG_CHEV + '</button><div class="grp-body"><div class="grp-inner"><div class="mg-skills"></div></div></div>';
  const head = g.querySelector('.grp-head');
  head.querySelector('span').textContent = p.title;
  head.querySelector('.mg-n').textContent = p.skills.length;
  const box = g.querySelector('.mg-skills');
  p.skills.forEach(k => {
    const c = document.createElement('span');
    c.className = 'mg-chip';
    c.textContent = k.title;
    if (k.own) c.dataset.own = '';
    box.appendChild(c);
  });
  const set = on => { g.toggleAttribute('data-open', on); head.setAttribute('aria-expanded', on); };
  head.addEventListener('click', () => set(!g.hasAttribute('data-open')));
  if (open.has(p.id)) set(true);
  return g;
};
mgLoad();
addEventListener('focus', mgLoad);          // back from the folder: show what was added
if (shell && shell.plugins) shell.plugins.onChange(mgLoad);
document.getElementById('mgOpen').addEventListener('click', () => { if (shell && shell.library) shell.library.open().catch(() => {}); });

/* ---------- automations: the tasks that /schedule made, and whether the program stays when the window is closed ---------- */
const Automations = (() => {
  const listEl = document.getElementById('auList');
  const byId = new Map();
  const make = window.ZDOM.el;
  const when = (ms) => (ms ? new Date(ms).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '');
  function paint(rows) {
    byId.clear();
    listEl.textContent = '';
    if (!rows.length) { listEl.appendChild(make('div', 'au-empty', '/schedule every 2h …')); return; }
    for (const t of rows) {
      byId.set(t.id, t);
      const row = make('div', 'au-row');
      row.dataset.id = t.id;
      if (!t.enabled) row.dataset.off = '';
      const main = make('div', 'au-main');
      main.appendChild(make('span', 'au-name', t.name));
      main.appendChild(make('span', 'au-sub', [t.when, t.changes ? 'may change files' : 'read-only', t.model].join(' · ')));
      const bad = Boolean(t.lastRun && !t.lastRun.ok);
      const last = t.running ? 'Running…' : t.queued ? 'Waiting' : t.lastRun ? (bad ? 'Failed · ' : '') + when(t.lastRun.at) + ' · ' + t.lastRun.summary : t.enabled ? 'Next ' + when(t.next) : 'Off';
      main.appendChild(make('span', 'au-last' + (bad && !t.running ? ' bad' : ''), last));
      row.appendChild(main);
      for (const [act, label] of [['run', 'Run now'], ['toggle', t.enabled ? 'Switch off' : 'Switch on'], ['remove', 'Remove']]) {
        const b = make('button', 'au-btn', label);
        b.type = 'button'; b.dataset.act = act;
        row.appendChild(b);
      }
      listEl.appendChild(row);
    }
  }
  listEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    const row = b && b.closest('.au-row');
    if (!b || !row || !shell || !shell.automations) return;
    const t = byId.get(row.dataset.id);
    if (!t) return;
    if (b.dataset.act === 'run') shell.automations.run(t.id).catch(() => {});
    else if (b.dataset.act === 'toggle') shell.automations.toggle(t.id, !t.enabled).catch(() => {});
    else shell.automations.remove(t.id).catch(() => {});
  });
  function settings(s) {
    if (!s) return;
    store.set('zenith-au-background', s.background === false ? 'off' : 'on');
    store.set('zenith-au-login', s.login ? 'on' : 'off');
    segs.filter((x) => x.key.startsWith('zenith-au-')).forEach((x) => segPaint(x, true));
  }
  if (shell && shell.automations) {
    shell.automations.list().then(paint).catch(() => {});
    shell.automations.settings().then(settings).catch(() => {});
    shell.automations.onChange(paint);
  }
  return { settings };
})();

/* ---------- version ---------- */
const verEl = document.getElementById('appVersion');
if (shell && shell.app) shell.app.version().then(v => { verEl.textContent = String(v).replace(/-(\w+)$/, '$1'); }).catch(() => {});
const tabs = [...document.querySelectorAll('.tab')];
const glow = document.querySelector('.tab-glow');
const panels = [...document.querySelectorAll('.tab-panel')];
let current = 'general', closing = false;

function placeGlow(instant) {
  const t = tabs.find(b => b.dataset.tab === current);
  if (!t) return;
  if (instant) glow.style.transition = 'none';
  glow.style.width = t.offsetWidth + 'px';
  glow.style.transform = 'translateX(' + t.offsetLeft + 'px)';
  if (instant) { void glow.offsetWidth; glow.style.transition = ''; }
}
function show(name, focus) {
  current = name;
  tabs.forEach(b => {
    const on = b.dataset.tab === name;
    b.setAttribute('aria-selected', on);
    b.tabIndex = on ? 0 : -1;
    if (on && focus) b.focus();
  });
  panels.forEach(p => p.toggleAttribute('data-on', p.dataset.panel === name));
  segs.forEach(s => { if (s.el.closest('.tab-panel').dataset.panel === name) segPaint(s, true); });      // (a switch in a panel that was hidden has no width until it is shown)
  placeGlow(false);
}
function close() {
  if (closing) return;
  closing = true;
  document.body.removeAttribute('data-open');
  setTimeout(() => { if (shell) shell.window.close(); else window.close(); }, 260);
}

tabs.forEach(b => b.addEventListener('click', () => show(b.dataset.tab)));
document.querySelector('.tabs').addEventListener('keydown', e => {
  const i = tabs.findIndex(b => b.dataset.tab === current);
  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
  if (!step) return;
  e.preventDefault();
  show(tabs[(i + step + tabs.length) % tabs.length].dataset.tab, true);
});
document.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });

document.fonts.ready.then(() => {
  placeGlow(true);
  segs.forEach(s => segPaint(s, true));
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.setAttribute('data-open', '')));
  tabs[0].focus({ preventScroll: true });
});
})();
