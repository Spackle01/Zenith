(() => {
  'use strict';

  const W = () => window.ZWASM, SH = W().call('ui.note.shell', {}), { el, readJson, writeJson } = window.ZDOM;
  const PROPS = 'zenith-note-props', TREE = 'zenith-note-tree', OBS = { wiki: true, obsidian: true };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const trimmed = (s) => String(s || '').replace(/^\n+/, '').replace(/\s+$/, '');
  const { max: ICON_MAX, restore: ICON_RESTORE, plus: PLUS } = SH.icons;
  const deps = { bridge: null, notes: () => [], folders: () => [], groups: () => [], brain: () => '', changed() {}, reload() {}, navigate() {}, minimize() {}, maximize() {}, close() {} };

  function typeInto(host, placeholder, initial, onDone) {
    const input = el('input', 'bt-in');
    Object.assign(input, { type: 'text', value: initial || '', placeholder, maxLength: 60, autocomplete: 'off', spellcheck: false });
    input.setAttribute('aria-label', placeholder);
    let done = false;
    const finish = (ok) => { if (!done) { done = true; onDone(ok ? input.value.trim() : null); } };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); } });
    input.addEventListener('blur', () => finish(input.value.trim() !== ''));
    input.addEventListener('click', (e) => e.stopPropagation());
    host.textContent = ''; host.appendChild(input);
    requestAnimationFrame(() => { input.focus(); input.select(); });
  }

  function createTree(host, api) {
    let closed = new Set(), drawn = '', seen = new Set(), editing = '', activePath = '', loadedFor = null;
    const loadClosed = () => { const b = api.brain(); if (loadedFor !== b) { loadedFor = b; closed = new Set(readJson(TREE, {})[b] || []); } };
    const saveClosed = () => { const all = readJson(TREE, {}); all[api.brain()] = [...closed]; writeJson(TREE, all); };
    const sig = () => JSON.stringify([api.brain(), api.notes().map((n) => [n.path, n.title, n.color]), api.folders(), api.groups(), activePath, [...closed], editing]);

    function paint(force) {
      loadClosed();
      const nextSig = sig(); if (!force && nextSig === drawn) return;
      drawn = nextSig;
      const scroll = host.scrollTop;
      const res = W().call('ui.note.tree_html', { brain: api.brain() || '', activePath, notes: api.notes(), folders: api.folders(), groups: api.groups(), closed: [...closed], seen: [...seen] });
      host.innerHTML = res.html || ''; seen = new Set(res.seen || []);
      host.querySelectorAll('[data-enter]').forEach((n) => n.addEventListener('animationend', () => { n.removeAttribute('data-enter'); n.style.animationDelay = ''; }, { once: true }));
      host.querySelectorAll('[data-open-path]').forEach((b) => b.addEventListener('click', () => api.open(b.dataset.openPath)));
      host.querySelectorAll('[data-dir]').forEach((b) => b.addEventListener('click', () => { const d = b.dataset.dir; if (!closed.delete(d)) closed.add(d); saveClosed(); paint(true); }));
      host.querySelectorAll('[data-toggle-top-dir]').forEach((b) => b.addEventListener('click', () => {
        const sec = b.closest('[data-top-dir]'), d = b.dataset.toggleTopDir, open = sec?.hasAttribute('data-open');
        if (open) closed.add(d); else closed.delete(d);
        saveClosed(); sec?.toggleAttribute('data-open', !open); b.setAttribute('aria-expanded', String(!open)); drawn = sig();
      }));
      host.querySelectorAll('[data-add-folder]').forEach((b) => b.addEventListener('click', () => {
        if (b.querySelector('.bt-in')) return;
        editing = b.dataset.editKey || '';
        const lbl = b.querySelector('.lbl, .hl'); if (!lbl) return;
        typeInto(lbl, 'Note name', '', async (t) => { editing = ''; lbl.innerHTML = PLUS; if (t) await api.create(b.dataset.addFolder || '', t); paint(true); });
      }));
      host.scrollTop = scroll;
      if (editing) requestAnimationFrame(() => host.querySelector('.bt-in')?.focus());
    }
    return {
      paint,
      setActive(path) {
        activePath = path || ''; loadClosed();
        let ch = false;
        const parts = activePath.split('/').slice(0, -1);
        for (let k = 1; k <= parts.length; k++) if (closed.delete(parts.slice(0, k).join('/'))) ch = true;
        if (ch) saveClosed(); paint();
        requestAnimationFrame(() => host.querySelector('[data-active], [data-current]')?.scrollIntoView({ block: 'nearest' }));
      },
    };
  }

  function createEditor(host, hooks) {
    let src = '', blocks = [], active = -1, caret = -1, selEnd = -1, pool = new Map(), busy = false, pressing = false, forced = null, hist = [], hi = -1, histAt = 0;
    const pre = el('pre', 'lp-hl'), ta = el('textarea', 'lp-ta'), ghost = el('div', 'lp-hl lp-ghost'), edit = el('div', 'lp-b lp-edit');
    pre.setAttribute('aria-hidden', 'true'); ghost.setAttribute('aria-hidden', 'true');
    Object.assign(ta, { rows: 1, spellcheck: false, autocapitalize: 'off', autocomplete: 'off' }); ta.setAttribute('aria-label', 'Note text');
    edit.append(pre, ta, ghost);
    const parse = (text, at) => W().call('ui.note.parse', { text, at });
    const sameShape = (old, oa) => W().call('ui.note.same_shape', { old, oa, blocks, active });

    function mark(node) {
      const links = [...node.querySelectorAll('.md-wikilink')]; if (!links.length) return;
      const st = W().call('ui.note.wikilink_states', { targets: links.map((a) => a.dataset.note || ''), notes: hooks.notes() });
      links.forEach((a, i) => { if (st[i]?.missing) { a.dataset.missing = ''; a.title = st[i].title; } else { a.removeAttribute('data-missing'); a.removeAttribute('title'); } });
    }
    async function embeds(node) {
      for (const b of [...node.querySelectorAll('.md-embed')].slice(0, 3)) {
        const hitPath = W().call('ui.note.resolve_link', { target: b.dataset.note || '', notes: hooks.notes() });
        if (!hitPath || hitPath === hooks.current()) continue;
        const r = await hooks.read(hitPath).catch(() => null);
        if (!r?.ok || !b.isConnected) continue;
        const box = el('div', 'md-embed-box'), inner = el('div', 'md-embed-body');
        inner.innerHTML = ZMD.render(r.body || '', OBS);
        box.append(el('div', 'md-embed-title', r.title), inner);
        b.replaceWith(box);
      }
    }
    function paint() {
      busy = true; const prev = pool; pool = new Map(); const nodes = [], fresh = [];
      blocks.forEach((b, i) => {
        let node;
        if (i === active) { node = edit; edit.dataset.type = b.type; edit.dataset.level = b.level ? String(b.level) : ''; }
        else {
          const text = src.slice(b.from, b.to), key = b.type + '\u0000' + text, stock = prev.get(key);
          node = stock?.length ? stock.shift() : null;
          if (!node) {
            node = el('div', 'lp-b'); node.dataset.type = b.type;
            if (b.type === 'comment') node.appendChild(el('div', 'lp-comment', '%% … %%'));
            else if (b.type !== 'blank') node.innerHTML = ZMD.render(text, OBS);
            fresh.push(node);
          }
          (pool.get(key) || (pool.set(key, []), pool.get(key))).push(node);
        }
        node.dataset.i = String(i); nodes.push(node);
      });
      let cur = host.firstChild;
      for (const n of nodes) if (n === cur) cur = cur.nextSibling; else host.insertBefore(n, cur);
      while (cur) { const nx = cur.nextSibling; cur.remove(); cur = nx; }
      for (const n of fresh) if (n.dataset.type !== 'blank' && n.dataset.type !== 'comment') { ZMD.paint(n); mark(n); embeds(n); }
      if (active >= 0) fill();
      busy = false;
    }
    function fill() { const b = blocks[active], t = src.slice(b.from, b.to); if (ta.value !== t) ta.value = t; pre.innerHTML = W().call('ui.note.hl_markdown', { src: t }) + '\n'; }
    function measure(upTo) {
      ghost.textContent = ta.value.slice(0, upTo);
      const m = document.createElement('span'); m.textContent = '\u200B'; ghost.appendChild(m); return m.offsetTop;
    }
    const lineHeight = () => parseFloat(getComputedStyle(ta).lineHeight) || 24;
    function reveal() {
      const box = host.closest('.nw-doc'); if (!box || active < 0) return;
      const lh = lineHeight(), top = edit.getBoundingClientRect().top + measure(ta.selectionEnd), r = box.getBoundingClientRect();
      if (top < r.top + 12) box.scrollTop -= r.top + 12 - top; else if (top + lh > r.bottom - 28) box.scrollTop += top + lh - (r.bottom - 28);
    }
    function placeCaret() {
      const b = blocks[active]; if (!b) return;
      const s = clamp(caret - b.from, 0, ta.value.length), e = clamp(selEnd - b.from, 0, ta.value.length);
      busy = true; if (document.activeElement !== ta) ta.focus({ preventScroll: true });
      if (ta.selectionStart !== s || ta.selectionEnd !== e) ta.setSelectionRange(s, e);
      busy = false; reveal();
    }
    function remember(force, left) {
      const snap = { src, caret, end: selEnd }, now = Date.now();
      if (!force && hi >= 0 && hi === hist.length - 1 && now - histAt < 700) hist[hi] = snap;
      else {
        if (hi >= 0 && left) Object.assign(hist[hi], left);
        hist.length = hi + 1; hist.push(snap); if (hist.length > 300) hist.shift(); hi = hist.length - 1;
      }
      histAt = now;
    }
    function commit(next, c, e, opts) {
      const old = blocks, oa = active, left = { caret, end: selEnd };
      src = next; caret = c; selEnd = e == null ? c : e;
      const r = parse(src, caret); blocks = r.list; active = r.idx;
      if (opts?.typing && sameShape(old, oa)) { if (active >= 0) fill(); } else paint();
      if (active >= 0 && opts?.place !== false) placeCaret();
      if (!opts?.quiet) { remember(opts?.step, left); hooks.changed(src); }
    }
    function setCaret(c, e) {
      const old = blocks, oa = active; caret = c; selEnd = e == null ? c : e;
      const r = parse(src, caret); blocks = r.list; active = r.idx;
      if (!sameShape(old, oa) || old[oa] === undefined) paint(); else if (active >= 0) fill();
      if (active >= 0) placeCaret();
    }
    const deactivate = () => { if (active >= 0) { caret = selEnd = -1; blocks = parse(src, -1).list; active = -1; paint(); } };
    const restore = (snap) => { commit(snap.src, snap.caret, snap.end, { quiet: true, place: true }); if (snap.caret < 0) deactivate(); hooks.changed(src); };
    const undo = () => { if (hi > 0) restore(hist[--hi]); }, redo = () => { if (hi < hist.length - 1) restore(hist[++hi]); };
    const col = () => ta.selectionStart - (ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1);
    const navBlk = (delta, dir) => { const to = blocks[active + delta]; setCaret(to.from + W().call('ui.note.nav_offset', { text: src.slice(to.from, to.to), dir, col: col() })); };

    function replaceRange(start, end, text, ss, se) {
      ta.focus(); ta.setSelectionRange(start, end);
      forced = typeof ss === 'number' ? { s: ss, e: se ?? ss } : null;
      let ok = false; try { ok = document.execCommand('insertText', false, text); } catch (e) {}
      if (!ok) { ta.setRangeText(text, start, end, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
      forced = null;
      if (typeof ss === 'number') { ta.setSelectionRange(ss, se ?? ss); if (active >= 0) { caret = blocks[active].from + ta.selectionStart; selEnd = blocks[active].from + ta.selectionEnd; } }
    }
    function act(fmt) {
      if (active < 0) setCaret(src.length); if (active < 0) return;
      const r = W().call('ui.note.format_edit', { value: ta.value, start: ta.selectionStart, end: ta.selectionEnd, fmt });
      if (r && typeof r.text === 'string') replaceRange(r.start, r.end, r.text, r.selStart, r.selEnd);
    }

    ta.addEventListener('input', () => {
      if (active < 0) return; const b = blocks[active];
      if (forced) ta.setSelectionRange(Math.min(forced.s, ta.value.length), Math.min(forced.e, ta.value.length));
      commit(src.slice(0, b.from) + ta.value + src.slice(b.to), b.from + ta.selectionStart, b.from + ta.selectionEnd, { typing: true });
    });
    ta.addEventListener('beforeinput', (e) => { if (e.inputType === 'historyUndo') { e.preventDefault(); undo(); } else if (e.inputType === 'historyRedo') { e.preventDefault(); redo(); } });
    ta.addEventListener('keydown', (e) => {
      if (e.isComposing || active < 0) return;
      const mod = e.ctrlKey || e.metaKey, s = ta.selectionStart, en = ta.selectionEnd, plain = !e.shiftKey && !e.altKey && s === en;
      if (mod && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'z') { e.preventDefault(); (e.shiftKey ? redo : undo)(); }
        else if (k === 'y') { e.preventDefault(); redo(); }
        else if (k === 'b' || k === 'i' || k === 'k') { e.preventDefault(); act(k === 'b' ? 'bold' : k === 'i' ? 'italic' : 'link'); }
        return;
      }
      if (e.key === 'ArrowUp' && plain && measure(s) - measure(0) < lineHeight() * 0.5) { e.preventDefault(); if (active > 0) navBlk(-1, 'up'); else hooks.top?.(); }
      else if (e.key === 'ArrowDown' && plain && measure(ta.value.length) - measure(s) < lineHeight() * 0.5 && active < blocks.length - 1) navBlk(1, 'down');
      else if (e.key === 'ArrowLeft' && plain && s === 0 && active > 0) { e.preventDefault(); setCaret(blocks[active - 1].to); }
      else if (e.key === 'ArrowRight' && plain && s === ta.value.length && active < blocks.length - 1) { e.preventDefault(); setCaret(blocks[active + 1].from); }
      else if (e.key === 'Backspace' && plain && s === 0 && blocks[active].from > 0) { e.preventDefault(); const p = blocks[active].from; commit(src.slice(0, p - 1) + src.slice(p), p - 1, p - 1, { place: true, step: true }); }
      else if (e.key === 'Delete' && plain && s === ta.value.length && blocks[active].to < src.length) { e.preventDefault(); const p = blocks[active].to; commit(src.slice(0, p) + src.slice(p + 1), p, p, { place: true, step: true }); }
      else if (e.key === 'Tab') { e.preventDefault(); if (s !== en && ta.value.slice(s, en).includes('\n')) act(!e.shiftKey ? 'indent' : 'outdent'); else if (!e.shiftKey) replaceRange(s, en, '  ', s + 2, s + 2); }
      else if (e.key === 'Enter' && !e.shiftKey) { const r = W().call('ui.note.enter_list', { value: ta.value, s }); if (r?.handled) { e.preventDefault(); replaceRange(r.start, r.end, r.text, r.sel, r.sel); } }
    });
    ta.addEventListener('blur', () => { if (!busy && !pressing) setTimeout(() => { if (!busy && !pressing && active >= 0 && document.activeElement !== ta && document.hasFocus()) deactivate(); }, 0); });
    const syncSel = () => { if (active >= 0) { caret = blocks[active].from + ta.selectionStart; selEnd = blocks[active].from + ta.selectionEnd; } };
    ta.addEventListener('keyup', syncSel); ta.addEventListener('click', syncSel);

    function sourceOffset(node, text, x, y) {
      let r = document.caretRangeFromPoint?.(x, y) || null;
      if (!r && document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(x, y); if (p) { r = document.createRange(); r.setStart(p.offsetNode, p.offset); } }
      if (!r || !node.contains(r.startContainer) || r.startContainer.nodeType !== 3) return text.length;
      const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT); let cur = 0, n;
      while ((n = w.nextNode())) { const at = text.indexOf(n.data, cur); if (n === r.startContainer) return clamp((at < 0 ? cur : at) + r.startOffset, 0, text.length); if (at >= 0) cur = at + n.data.length; }
      return text.length;
    }

    host.addEventListener('mousedown', () => { pressing = true; document.addEventListener('mouseup', () => setTimeout(() => { pressing = false; }, 0), { once: true }); });
    host.addEventListener('click', (e) => {
      const t = e.target; if (t.closest('.lp-edit, .md-callout[data-fold] > .md-callout-title, .md-copy, .md-file, .md-img, .md-dg')) return;
      const link = t.closest('.md-wikilink'); if (link) { e.preventDefault(); const trg = String(link.dataset.note || '').trim(); if (trg) hooks.link(trg); return; }
      if (t.closest('a')) return;
      const node = t.closest('.lp-b'), sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString()) { if (active >= 0 && document.activeElement !== ta) deactivate(); return; }
      if (!node) { if (t === host || host.contains(t)) setCaret(src.length); return; }
      const i = Number(node.dataset.i), b = blocks[i]; if (!b) return;
      const task = t.closest('.md-task');
      if (task) {
        const text = src.slice(b.from, b.to), next = W().call('ui.note.toggle_task', { text, nth: [...node.querySelectorAll('.md-task')].indexOf(task) });
        if (next !== text) commit(src.slice(0, b.from) + next + src.slice(b.to), active >= 0 ? caret : -1, active >= 0 ? selEnd : -1, { place: active >= 0, step: true });
        return;
      }
      setCaret(b.from + sourceOffset(node, src.slice(b.from, b.to), e.clientX, e.clientY));
    });
    if (window.ResizeObserver) { let rt = 0; new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(() => host.querySelectorAll('.lp-b[data-type="table"]').forEach((n) => ZMD.paint(n)), 120); }).observe(host); }

    return {
      set(text) { src = String(text || '').replace(/\r\n?/g, '\n'); caret = selEnd = active = -1; blocks = parse(src, -1).list; hist = [{ src, caret: -1, end: -1 }]; hi = 0; paint(); },
      replace(text) { const nx = String(text || '').replace(/\r\n?/g, '\n'); if (nx === src) return; const had = active >= 0 && document.activeElement === ta, c = W().call('ui.note.diff_caret', { src, next: nx, had, caret, selEnd }); commit(nx, c.caret, c.selEnd, { quiet: true, place: had }); },
      value: () => src, isActive: () => active >= 0, focusEnd: () => setCaret(src.length), focusStart: () => setCaret(0),
      blur: () => { if (active >= 0) { ta.blur(); deactivate(); } },
      relink: () => host.querySelectorAll('.lp-b').forEach((n) => { if (n !== edit) mark(n); }),
      act, undo, redo,
    };
  }

  function createWindow() {
    const root = el('div', 'nw'); root.id = 'nw'; root.tabIndex = -1; root.setAttribute('aria-label', 'Note'); root.innerHTML = SH.template;
    const q = (s) => root.querySelector(s);
    const ui = { dot: q('.nw-dot'), colorBtn: q('[data-act="color"]'), colorDot: q('.nw-colordot'), colors: q('.nw-colors'), delBtn: q('[data-act="delete"]'), maxBtn: q('[data-act="max"]'), title: q('.nw-title'), props: q('.nw-props'), lp: q('.lp'), links: q('.nw-links'), doc: q('.nw-doc'), tools: q('.nw-tools'), words: q('.nw-words'), saved: q('.nw-saved'), tree: q('.nw-tree') };
    const w = { root, note: null, brain: '', dirty: false, closed: false };
    let saveTimer = 0, saving = false, saveAgain = false, deleteArmed = false, deleteTimer = 0, originalTitle = '', lastPL = null, statsTimer = 0;

    const setSaved = (t, kind) => { ui.saved.textContent = t; if (kind) ui.saved.dataset.kind = kind; else delete ui.saved.dataset.kind; ui.saved.title = kind === 'error' ? t : ''; };
    const markDirty = () => { if (w.note) { w.dirty = true; setSaved('Saving…', 'pending'); clearTimeout(saveTimer); saveTimer = setTimeout(() => w.save(), 600); } };
    const syncPL = () => (lastPL = W().call('ui.note.props_links', { note: w.note, notes: deps.notes(), closed: readJson(PROPS, false) === true }));
    const updateStats = () => { if (w.note) { clearTimeout(statsTimer); statsTimer = setTimeout(() => { statsTimer = 0; if (w.note) ui.words.textContent = W().call('ui.note.words_label', { src: String(editor.value() || '') }); }, 120); } };
    const hideColors = () => { ui.colors.hidden = true; ui.colorBtn.setAttribute('aria-expanded', 'false'); };
    const paintColors = () => { ui.colors.innerHTML = W().call('ui.note.swatches_html', { activeColor: w.note?.color || '' }); };

    function paintMeta() {
      const n = w.note; if (document.activeElement !== ui.title) ui.title.value = n.title;
      root.dataset.color = ui.dot.dataset.color = ui.colorDot.dataset.color = n.color || '';
      root.setAttribute('aria-label', n.title || 'Note'); document.title = n.title || 'Note';
      const pl = syncPL(); ui.props.hidden = !pl.hasProps; ui.props.textContent = '';
      if (pl.hasProps) { ui.props.toggleAttribute('data-closed', readJson(PROPS, false) === true); ui.props.innerHTML = pl.propsHtml || ''; }
    }
    function paintBacklinks() {
      const pl = lastPL || syncPL(); ui.links.textContent = ''; ui.links.hidden = !pl.hasLinks;
      if (pl.hasLinks) ui.links.innerHTML = pl.linksHtml || '';
    }
    async function openPath(path) {
      if (!path || !w.note || path === w.note.path) return;
      if (w.dirty) await w.save();
      const r = await deps.bridge.read(w.brain, path);
      if (r?.ok) { w.load({ ...r, brain: w.brain }, {}); deps.navigate(path); }
    }

    const editor = createEditor(ui.lp, {
      notes: () => deps.notes(), read: (p) => deps.bridge.read(w.brain, p), current: () => w.note?.path || '',
      changed: (t) => { if (w.note) { w.note.body = t; updateStats(); markDirty(); } },
      link: async (target) => {
        const hit = W().call('ui.note.resolve_link', { target, notes: deps.notes() });
        if (hit) return openPath(hit);
        const r = await deps.bridge.create({ brain: w.brain, title: target }).catch(() => null);
        if (r?.ok) { if (w.dirty) await w.save(); await deps.reload(); const f = await deps.bridge.read(w.brain, r.path); if (f?.ok) { w.load({ ...f, brain: w.brain }, {}); deps.navigate(r.path); w.focusEditor(false); } }
      },
      top: () => { ui.title.focus(); const n = ui.title.value.length; ui.title.setSelectionRange(n, n); },
    });
    w.tree = createTree(ui.tree, {
      brain: () => w.brain || deps.brain(), notes: () => deps.notes(), folders: () => deps.folders(), groups: () => deps.groups(), open: openPath,
      create: async (folder, title) => {
        if (w.dirty) await w.save();
        const r = await deps.bridge.create({ brain: w.brain, title, folder }).catch(() => null);
        if (!r?.ok) return setSaved(r?.error || 'Not made', 'error');
        await deps.reload(); const full = await deps.bridge.read(w.brain, r.path);
        if (full?.ok) { w.load({ ...full, brain: w.brain }, {}); deps.navigate(r.path); w.focusEditor(false); }
      },
    });
    w.setMaximized = (on) => { root.toggleAttribute('data-max', on); ui.maxBtn.innerHTML = on ? ICON_RESTORE : ICON_MAX; ui.maxBtn.title = on ? 'Restore' : 'Maximize'; ui.maxBtn.setAttribute('aria-label', ui.maxBtn.title); };
    w.focusEditor = (fresh) => { if (fresh) { ui.title.focus(); ui.title.select(); } else editor.focusEnd(); };
    w.save = async () => {
      const note = w.note; if (!note) return; clearTimeout(saveTimer); saveTimer = 0; if (!w.dirty) return; if (saving) { saveAgain = true; return; }
      const snap = { brain: w.brain, path: note.path, title: ui.title.value.trim(), color: note.color || '', body: editor.value(), autoSummary: true };
      saving = true; setSaved('Saving…', 'pending');
      const r = await deps.bridge.write(snap).catch(() => ({ ok: false, error: 'Could not save.' }));
      saving = false; if (!w.note || w.note.path !== snap.path) return;
      if (r?.ok) {
        w.dirty = snap.body !== editor.value() || snap.color !== (note.color || '');
        Object.assign(note, { updated: r.updated || note.updated, title: r.title || note.title, tags: Array.isArray(r.tags) ? r.tags : note.tags, summary: r.summary || '' });
        if (ui.title.value.trim() !== note.title && document.activeElement !== ui.title) ui.title.value = note.title;
        paintMeta(); setSaved(w.dirty ? 'Saving…' : 'Saved', w.dirty ? 'pending' : ''); deps.changed();
      } else setSaved(r?.error || 'Not saved', 'error');
      if (saveAgain || w.dirty) { saveAgain = false; if (w.dirty && r?.ok !== false) w.save(); }
    };
    w.load = (r) => {
      if (w.note && w.dirty) w.save();
      w.note = { path: r.path, title: r.title || '', tags: Array.isArray(r.tags) ? r.tags.slice() : [], color: r.color || '', body: r.body || '', updated: r.updated || '', summary: r.summary || '', links: r.links || [] };
      w.brain = r.brain || w.brain; originalTitle = w.note.title; w.dirty = saving = saveAgain = deleteArmed = false;
      ui.delBtn.removeAttribute('data-armed'); ui.delBtn.title = 'Delete note'; hideColors();
      editor.set(w.note.body); paintMeta(); paintBacklinks(); updateStats(); setSaved('Saved'); paintColors(); ui.doc.scrollTop = 0;
      const col = root.querySelector('.nw-col');
      if (col?.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) col.animate([{ opacity: 0, filter: 'blur(5px)', transform: 'translateY(6px)' }, { opacity: 1, filter: 'blur(0px)', transform: 'none' }], { duration: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
      w.tree.setActive(w.note.path);
    };
    w.refresh = async () => {
      if (!w.note || w.dirty || saving || w.closed) return;
      const r = await deps.bridge.read(w.brain, w.note.path).catch(() => null);
      if (!w.note || w.dirty || saving || !r?.ok) return;
      editor.relink(); paintBacklinks(); w.tree.paint();
      if (trimmed(r.body) === trimmed(editor.value()) && r.title === w.note.title && r.color === w.note.color && r.updated === w.note.updated) return;
      Object.assign(w.note, { title: r.title, tags: r.tags || [], color: r.color || '', body: r.body || '', updated: r.updated || '', summary: r.summary || '', links: r.links || [] });
      if (trimmed(r.body) !== trimmed(editor.value())) editor.replace(r.body || '');
      paintMeta(); updateStats();
    };

    ui.tools.innerHTML = W().call('ui.note.tools_html', {});
    ui.tools.addEventListener('mousedown', (e) => { if (e.target.closest('.nw-tool')) e.preventDefault(); });
    ui.tools.addEventListener('click', (e) => { const b = e.target.closest('.nw-tool'); if (b) editor.act(b.dataset.fmt); });
    ui.colors.addEventListener('click', (e) => { const b = e.target.closest('.nw-swatch'); if (b && w.note) { w.note.color = b.dataset.color || ''; paintMeta(); paintColors(); hideColors(); markDirty(); } });
    ui.props.addEventListener('click', (e) => { const h = e.target.closest('.nw-props-head'); if (h) { const now = !ui.props.hasAttribute('data-closed'); ui.props.toggleAttribute('data-closed', now); h.setAttribute('aria-expanded', String(!now)); writeJson(PROPS, now); } });
    ui.links.addEventListener('click', (e) => { const b = e.target.closest('.nw-backlink'); if (b) openPath(b.dataset.path); });
    root.addEventListener('click', async (e) => {
      const actEl = e.target.closest('[data-act]');
      if (actEl) {
        const what = actEl.dataset.act;
        if (what === 'min') deps.minimize(); else if (what === 'max') deps.maximize(); else if (what === 'close') deps.close();
        else if (what === 'color') { if (ui.colors.hidden) { paintColors(); ui.colors.hidden = false; ui.colorBtn.setAttribute('aria-expanded', 'true'); } else hideColors(); }
        else if (what === 'delete' && w.note) {
          if (!deleteArmed) { deleteArmed = true; ui.delBtn.dataset.armed = ''; ui.delBtn.title = 'Click again to delete'; deleteTimer = setTimeout(() => { deleteArmed = false; ui.delBtn.removeAttribute('data-armed'); ui.delBtn.title = 'Delete note'; }, 2400); return; }
          clearTimeout(deleteTimer); deleteArmed = false; ui.delBtn.removeAttribute('data-armed');
          const r = await deps.bridge.remove(w.brain, w.note.path).catch(() => null);
          if (r?.ok) { w.dirty = false; deps.close(); } else setSaved(r?.error || 'Not removed', 'error');
        }
        return;
      }
      if (e.target === ui.doc || e.target.classList.contains('nw-col')) editor.focusEnd();
    });
    ui.title.addEventListener('input', () => { if (w.note) { w.note.title = ui.title.value; markDirty(); } });
    ui.title.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || (e.key === 'ArrowDown' && ui.title.selectionStart === ui.title.value.length)) { e.preventDefault(); editor.focusStart(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ui.title.value = originalTitle; if (w.note) w.note.title = originalTitle; ui.title.blur(); }
    });
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!ui.colors.hidden) { e.preventDefault(); hideColors(); return; }
        if (e.defaultPrevented) return; e.preventDefault();
        if (editor.isActive()) { editor.blur(); root.focus({ preventScroll: true }); } else deps.close();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); w.save(); }
    });
    document.addEventListener('pointerdown', (e) => { if (!ui.colors.hidden && !root.hidden && !ui.colors.contains(e.target) && !ui.colorBtn.contains(e.target)) hideColors(); });
    return w;
  }

  async function start() {
    const shell = window.zenith || null, isSkill = new URLSearchParams(location.search).get('mode') === 'skill';
    const note = isSkill ? shell?.skillWin : shell?.note, html = document.documentElement;
    const applyTheme = () => { let t = null; try { t = localStorage.getItem('zenith-theme'); } catch (e) {} if (t === 'light' || t === 'dark') html.dataset.theme = t; else delete html.dataset.theme; };
    applyTheme(); addEventListener('storage', (e) => { if (e.key === 'zenith-theme') applyTheme(); });
    const ctx = note ? await note.context() : null; if (!ctx) return;

    let notes = [], folders = [], groups = [], closing = false;
    const loadNotes = async () => {
      const [data, g] = await Promise.all([note.list().catch(() => null), (!isSkill && note.groups ? note.groups() : Promise.resolve(null)).catch(() => null)]);
      if (data && Array.isArray(data.notes)) { notes = data.notes; folders = Array.isArray(data.folders) ? data.folders : []; }
      if (g && Array.isArray(g.groups)) groups = g.groups;
    };
    await loadNotes();
    Object.assign(deps, {
      bridge: { read: (_b, p) => note.read(p), write: (s) => note.write(s), create: (o) => note.create(o), remove: (_b, p) => note.remove(p) },
      notes: () => notes, folders: () => folders, groups: () => groups, brain: () => ctx.brain, reload: loadNotes,
      changed: () => loadNotes().then(() => w.tree.paint()), navigate: (p) => note.navigate(p),
      minimize: () => shell.window.minimize(), maximize: () => shell.window.toggleMaximize(),
      close: () => {
        if (closing) return; closing = true;
        const root = w?.root; if (!root?.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return shell.window.close();
        let done = false; const fin = () => { if (!done) { done = true; shell.window.close(); } }, tm = { duration: 200, easing: 'ease-in', fill: 'forwards' };
        root.querySelectorAll('.nw-bar, .nw-main').forEach((p) => p.animate([{ filter: 'blur(0px)' }, { filter: 'blur(6px)' }], tm));
        root.animate([{ opacity: 1 }, { opacity: 0 }], tm).onfinish = fin; setTimeout(fin, 450);
      },
    });
    const w = createWindow();
    if (isSkill) {
      const cb = w.root.querySelector('[data-act="color"]'); if (cb) { cb.hidden = true; cb.style.display = 'none'; }
      w.root.querySelector('.nw-tree')?.setAttribute('aria-label', 'Skills of this manager');
      w.root.querySelector('.nw-title')?.setAttribute('aria-label', 'Skill title');
    }
    document.getElementById('nwRoot').appendChild(w.root); w.brain = ctx.brain;
    const r = await note.read(ctx.path);
    if (!r?.ok) { document.title = isSkill ? 'Skill' : 'Note'; document.getElementById('nwRoot').textContent = r?.error || (isSkill ? 'This skill could not be opened.' : 'This note could not be opened.'); return; }
    w.load({ ...r, brain: ctx.brain }, {});
    if (ctx.edit) w.focusEditor(ctx.fresh); else w.root.focus({ preventScroll: true });
    shell.window.onState(({ maximized }) => w.setMaximized(Boolean(maximized)));
    note.onFlush(async () => { try { await w.save(); } catch (e) {} note.flushed(); });
    note.onEdit(async (info) => {
      if (isSkill && info?.path && (!w.note || info.path !== w.note.path)) {
        if (w.dirty) await w.save();
        const nd = await note.read(info.path).catch(() => null);
        if (nd?.ok) { w.load({ ...nd, brain: ctx.brain }, {}); note.navigate(nd.path); }
      }
      w.focusEditor(Boolean(info?.fresh));
    });
    let t = 0; const sub = isSkill ? shell.managers?.onChange : shell.brain?.onChange;
    sub?.(() => { clearTimeout(t); t = setTimeout(async () => { await loadNotes(); if (!w.dirty) w.refresh(); else w.tree.paint(); }, 160); });
  }
  start();
})();
