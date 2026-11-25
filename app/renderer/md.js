'use strict';
window.ZMD = (() => {
  const NS = 'http://www.w3.org/2000/svg', W = () => window.ZWASM;
  let ws = '', uid = 0;
  const setWorkspace = (p) => { ws = typeof p === 'string' ? p : ''; };
  const render = (src, opts) => W().call('ui.md.render', { src: String(src ?? ''), ws, wiki: Boolean(opts?.wiki), obs: Boolean(opts?.obsidian) });
  const inline = (src, opts) => W().call('ui.md.inline', { src: String(src ?? ''), ws, wiki: Boolean(opts?.wiki), obs: Boolean(opts?.obsidian) });
  const split = (src, opts) => W().call('ui.md.split', { src: String(src ?? ''), obs: Boolean(opts?.obsidian) });

  function buildDom(spec, refs) {
    if (!spec) return null;
    const el = spec.svg ? document.createElementNS(NS, spec.t) : document.createElement(spec.t);
    if (spec.a) for (const [k, v] of spec.a) el.setAttribute(k, v);
    if (spec.s && el.style) for (const [k, v] of spec.s) k.startsWith('--') && el.style.setProperty ? el.style.setProperty(k, v) : (el.style[k] = v);
    if (spec.txt != null) el.textContent = spec.txt;
    if (spec.tag_id) (spec.tag_id === 'arc' ? refs.arcs : spec.tag_id === 'leg' ? refs.legs : null)?.push(el) ?? (refs[spec.tag_id] = el);
    if (spec.c) for (const ch of spec.c) el.appendChild(buildDom(ch, refs));
    return el;
  }

  function wireHover(hover, refs) {
    if (!hover) return;
    if (hover.kind === 'line' && refs.stage && refs.svg && refs.cur && refs.halo && refs.dot && refs.tip) {
      const { width, pad_x, pts, tips } = hover;
      const at = (i) => {
        if (i == null) {
          refs.cur.style.opacity = refs.tip.style.opacity = 0;
          const q = pts[pts.length - 1];
          refs.dot.setAttribute('cx', q[0]); refs.dot.setAttribute('cy', q[1]); refs.halo.setAttribute('cx', q[0]); refs.halo.setAttribute('cy', q[1]);
          return;
        }
        const q = pts[i], wd = refs.svg.getBoundingClientRect?.().width || width;
        refs.cur.setAttribute('x1', q[0]); refs.cur.setAttribute('x2', q[0]); refs.cur.style.opacity = 1;
        refs.dot.setAttribute('cx', q[0]); refs.dot.setAttribute('cy', q[1]); refs.halo.setAttribute('cx', q[0]); refs.halo.setAttribute('cy', q[1]);
        refs.tip.textContent = tips[i] || '';
        refs.tip.style.left = Math.max(26, Math.min(Math.max(26, wd - 26), (q[0] / width) * wd)) + 'px'; refs.tip.style.opacity = 1;
      };
      at(null);
      if (refs.stage.addEventListener) {
        refs.stage.addEventListener('pointermove', (e) => {
          const r = refs.svg.getBoundingClientRect?.(); if (!r || !r.width) return;
          const x = ((e.clientX - r.left) / r.width) * width;
          at(Math.max(0, Math.min(pts.length - 1, Math.round(((x - pad_x) / Math.max(1, width - pad_x * 2)) * (pts.length - 1)))));
        });
        refs.stage.addEventListener('pointerleave', () => at(null));
      }
    } else if (hover.kind === 'donut' && refs.midV && refs.midL) {
      const hot = (idx) => {
        refs.arcs.forEach((a, k) => a.classList?.toggle('dim', idx != null && k !== idx));
        refs.legs.forEach((lr, k) => lr.classList?.toggle('dim', idx != null && k !== idx));
        const it = idx == null ? null : (hover.items[idx] || {});
        refs.midV.textContent = idx == null ? hover.total : (it.pct || ''); refs.midL.textContent = idx == null ? 'total' : (it.label || '');
      };
      hot(null);
      for (const [list] of [[refs.arcs], [refs.legs]]) list.forEach((el, i) => el.addEventListener && (el.addEventListener('pointerenter', () => hot(i)), el.addEventListener('pointerleave', () => hot(null))));
    }
  }

  function paint(node) {
    if (!node || !node.querySelectorAll) return;
    for (const wrap of node.querySelectorAll('.md-table-wrap')) {
      const table = wrap.querySelector('table'); if (!table || wrap.clientWidth <= 0) continue;
      const pm = table.style.maxWidth, pw = table.style.width;
      table.style.maxWidth = 'none'; table.style.width = 'max-content';
      const nat = table.getBoundingClientRect().width;
      table.style.maxWidth = pm; table.style.width = pw;
      wrap.classList.toggle('md-table-stack', nat > wrap.clientWidth + 1);
    }
    for (const box of node.querySelectorAll('.md-code[data-lang="svg"]:not([data-svg-ready])')) {
      const pre = box.querySelector('code'), preview = box.querySelector('.md-svg-preview'), btn = box.querySelector('.md-svg-toggle');
      if (!pre || !preview) continue;
      box.setAttribute('data-svg-ready', '');
      const uri = W().call('ui.md.svg_data_uri', { raw: pre.textContent || '' });
      if (!uri) continue;
      const img = document.createElement('img'); img.className = 'md-svg-img'; img.alt = box.getAttribute('data-file') || 'SVG preview'; img.src = uri;
      preview.replaceChildren(img); preview.hidden = false; box.setAttribute('data-svg-view', 'preview');
      if (btn) { btn.textContent = 'Code'; btn.setAttribute('aria-pressed', 'true'); }
    }
    for (const box of node.querySelectorAll('.md-dg[data-dg]:not([data-painted])')) {
      const kind = box.getAttribute('data-dg'), src = box.querySelector('.md-dg-src'), canvas = box.querySelector('.md-dg-canvas');
      if (!src || !canvas) continue;
      if (!canvas.clientWidth) {
        const tries = Number(box.getAttribute('data-dg-tries') || 0);
        if (tries < 3) {
          box.setAttribute('data-dg-tries', String(tries + 1));
          (tries === 0 ? requestAnimationFrame : (fn) => setTimeout(fn, 40))(() => paint(box.parentNode || box));
          continue;
        }
      }
      const text = src.textContent || '', avail = Math.max(200, canvas.clientWidth || box.clientWidth || 320);
      let out = null; try { out = W().call('ui.md.diagram', { kind, src: text, avail, uid: ++uid }); } catch (e) { out = null; }
      if (!out || !out.root) {
        if (text.trim()) { src.hidden = false; box.setAttribute('data-dg-raw', ''); box.setAttribute('data-painted', ''); } else box.setAttribute('data-dg-empty', '');
        continue;
      }
      const refs = { arcs: [], legs: [] }; canvas.replaceChildren(buildDom(out.root, refs)); wireHover(out.hover, refs); box.setAttribute('data-painted', '');
    }
  }

  const fsApi = () => (window.zenith && window.zenith.fs) || null;
  function zoom(src, alt) {
    const box = document.createElement('div'), img = document.createElement('img');
    box.className = 'md-zoom'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', alt || 'Image');
    img.src = src; img.alt = alt || ''; box.appendChild(img);
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const close = () => { box.remove(); document.removeEventListener('keydown', onKey); };
    box.addEventListener('click', close); document.addEventListener('keydown', onKey); document.body.appendChild(box);
  }

  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target : null; if (!t) return;
    const copy = t.closest('.md-copy');
    if (copy) {
      const text = copy.closest('.md-code')?.querySelector('code')?.textContent || '', done = () => { copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1200); };
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, () => {});
      else { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (err) {} ta.remove(); }
      return;
    }
    const save = t.closest('.md-save'), api = fsApi();
    if (save) {
      const text = save.closest('.md-code')?.querySelector('code')?.textContent || '';
      if (api?.saveAs && text) api.saveAs(text, save.getAttribute('data-name') || 'snippet.txt').then((r) => { if (r?.ok) { save.textContent = 'Saved'; setTimeout(() => { save.textContent = 'Save'; }, 1400); } }).catch(() => {});
      return;
    }
    const svgT = t.closest('.md-svg-toggle');
    if (svgT) {
      const box = svgT.closest('.md-code'), preview = box?.querySelector('.md-svg-preview'); if (!box || !preview) return;
      const show = box.getAttribute('data-svg-view') === 'preview';
      if (show) box.removeAttribute('data-svg-view'); else box.setAttribute('data-svg-view', 'preview');
      preview.hidden = show; svgT.textContent = show ? 'Preview' : 'Code'; svgT.setAttribute('aria-pressed', String(!show)); return;
    }
    const more = t.closest('.md-code-more');
    if (more) {
      const box = more.closest('.md-code'); if (!box) return;
      const open = box.getAttribute('data-fold') !== 'open';
      box.setAttribute('data-fold', open ? 'open' : 'closed'); more.setAttribute('aria-expanded', String(open));
      more.textContent = open ? 'Collapse' : 'Show all (' + (box.querySelector('code')?.textContent.split('\n').length || 0) + ' lines)'; return;
    }
    const fold = t.closest('.md-callout[data-fold] > .md-callout-title');
    if (fold) { const b = fold.parentNode, o = b.getAttribute('data-fold') !== 'open'; b.setAttribute('data-fold', o ? 'open' : 'closed'); fold.setAttribute('aria-expanded', String(o)); return; }
    const file = t.closest('.md-file');
    if (file) { e.preventDefault(); const p = file.getAttribute('data-path'); if (api && p) (e.shiftKey && api.reveal ? api.reveal(p) : api.open ? api.open(p) : Promise.resolve()).catch(() => {}); return; }
    const img = t.closest('.md-img'); if (img) zoom(img.src, img.alt);
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { const t = e.target?.closest?.('.md-callout[data-fold] > .md-callout-title'); if (t) { e.preventDefault(); t.click(); } }
  });
  if (window.zenith && window.zenith.workspace) {
    window.zenith.workspace.get().then((s) => { if (s && s.path) setWorkspace(s.path); }).catch(() => {});
    window.zenith.workspace.onChange?.((s) => setWorkspace(s && s.path));
  }
  return { render, split, paint, setWorkspace, inline };
})();
