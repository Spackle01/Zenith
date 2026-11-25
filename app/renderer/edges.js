(() => {
  'use strict';

  const SELECTOR = '.log, .files-scroll, .news-scroll, .ds-list, .pl-list, .bt, .hist, .nw-doc, .st, .sa-pane, .mg, .tab-panel';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const state = new Map();

  function veil(side) {
    const v = document.createElement('div');
    v.className = 'edge-veil'; v.dataset.side = side; v.hidden = true; v.setAttribute('aria-hidden', 'true');
    v.innerHTML = window.ZWASM.call('ui.panel.edges_veils', { side });
    return v;
  }
  const setVar = (el, name, val, st, k) => { if (st[k] !== val) { st[k] = val; el.style.setProperty(name, val); } };

  function detach(sc, st) {
    st.ro?.disconnect(); st.mo?.disconnect(); st.io?.disconnect();
    if (st.onScroll) sc.removeEventListener('scroll', st.onScroll, { passive: true });
    if (st.onLoad) sc.removeEventListener('load', st.onLoad, true);
    st.top.remove(); st.bot.remove(); state.delete(sc);
  }

  function paint(sc, st) {
    if (!sc.isConnected) return detach(sc, st);
    const f = window.ZWASM.call('ui.panel.edges_frame', {
      clientH: sc.clientHeight, scrollH: sc.scrollHeight, scrollTop: sc.scrollTop,
      offL: sc.offsetLeft, offT: sc.offsetTop, offW: sc.offsetWidth, offH: sc.offsetHeight,
      visible: sc.offsetParent !== null && getComputedStyle(sc).visibility !== 'hidden', reduce: reduce.matches,
    });
    st.top.hidden = f.topHidden; st.bot.hidden = f.botHidden;
    setVar(sc, '--et', f.et, st, 'et'); setVar(sc, '--eb', f.eb, st, 'eb');
    if (!f.shown) return;
    if (f.key !== st.key) { st.key = f.key; st.top.style.cssText = f.topCss; st.bot.style.cssText = f.botCss; }
    setVar(st.top, '--k', f.kt, st, 'kt'); setVar(st.bot, '--k', f.kb, st, 'kb');
  }

  function attach(sc) {
    if (state.has(sc) || !sc.parentElement) return;
    const st = { top: veil('top'), bot: veil('bottom'), key: '', raf: 0, queue: null, ro: null, mo: null, io: null, onScroll: null, onLoad: null, et: null, eb: null, kt: null, kb: null };
    st.queue = () => { if (!st.raf) st.raf = requestAnimationFrame(() => { st.raf = 0; paint(sc, st); }); };
    state.set(sc, st); sc.setAttribute('data-edged', ''); sc.after(st.top, st.bot);
    st.onScroll = st.onLoad = st.queue;
    sc.addEventListener('scroll', st.onScroll, { passive: true });
    sc.addEventListener('load', st.onLoad, true);
    if (window.ResizeObserver) { st.ro = new ResizeObserver(st.queue); st.ro.observe(sc); st.ro.observe(sc.parentElement); }
    st.mo = new MutationObserver(st.queue); st.mo.observe(sc, { childList: true, subtree: true });
    if (window.IntersectionObserver) { st.io = new IntersectionObserver(st.queue); st.io.observe(sc); }
    st.queue();
  }

  const scan = () => { for (const sc of document.querySelectorAll(SELECTOR)) attach(sc); };
  let timer = 0;
  new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(scan, 250); }).observe(document.body, { childList: true, subtree: true });
  addEventListener('resize', () => { for (const st of state.values()) st.queue(); });
  scan();
})();
