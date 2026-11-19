(() => {
  'use strict';

  // The edge of a list that scrolls. What moves behind the top or the bottom edge blurs and fades before it is
  // gone, in proportion to how far it has gone, and comes back sharp. At rest, and in a list that fits, nothing
  // is drawn.
  //   - A veil of strips on each edge: a backdrop blur that grows toward the edge (the strips are masked into one
  //     smooth ramp), its strength `--k` follows the scroll.
  //   - The list itself fades into the edge: a mask sized by `--et` / `--eb` (styles.css, [data-edged]).
  // The veils are siblings placed over the list, so a list that redraws its rows does not lose them.

  const SELECTOR = '.log, .files-scroll, .news-scroll, .ds-list, .pl-list, .bt, .hist, .nw-doc, .st, .sa-pane, .mg, .tab-panel';
  // px of blur at the very edge, one per strip: steps that overlap into one smooth ramp, and a small maximum (the content
  // has faded out well before it gets there, see styles.css). Every strip is a backdrop blur that the GPU redoes each time
  // anything behind it changes (a streaming answer, a scroll): twelve of them per list took half a core of the GPU in a
  // long chat, three look the same to the eye at a quarter of the cost.
  const BLUR = [0.9, 2.5, 4.2];
  const ZONE = 48;                                              // px of the list the effect covers at most
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const state = new Map();
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function veil(side) {
    const v = document.createElement('div');
    v.className = 'edge-veil';
    v.dataset.side = side;
    v.hidden = true;
    v.setAttribute('aria-hidden', 'true');
    const dir = side === 'top' ? 'to top' : 'to bottom';
    const n = BLUR.length, step = 100 / (n + 2);
    const pc = (v) => v.toFixed(2) + '%';
    BLUR.forEach((px, i) => {
      const s = document.createElement('i');
      const a = i * step;
      // each strip is a bump of the ramp; the last two stay on to the edge
      const mask = i < n - 2
        ? 'linear-gradient(' + dir + ', transparent ' + pc(a) + ', #000 ' + pc(a + step) + ', #000 ' + pc(a + 2 * step) + ', transparent ' + pc(a + 3 * step) + ')'
        : 'linear-gradient(' + dir + ', transparent ' + pc(a) + ', #000 ' + pc(a + step) + ')';
      const blur = 'blur(calc(var(--k, 0) * ' + px + 'px))';
      s.style.cssText = '-webkit-backdrop-filter:' + blur + ';backdrop-filter:' + blur + ';-webkit-mask-image:' + mask + ';mask-image:' + mask;
      v.appendChild(s);
    });
    return v;
  }

  // A value is written only when it changed: at rest the scroll and the sizes do not move, so a wake-up that finds
  // nothing new costs no style invalidation at all.
  function setVar(el, name, value, st, field) {
    if (st[field] === value) return;
    st[field] = value;
    el.style.setProperty(name, value);
  }

  function detach(sc, st) {
    if (st.ro) st.ro.disconnect();
    if (st.mo) st.mo.disconnect();
    if (st.io) st.io.disconnect();
    if (st.onScroll) sc.removeEventListener('scroll', st.onScroll, { passive: true });
    // a picture inside an already-mounted row grows the list without a scroll, a box change or a mutation
    if (st.onLoad) sc.removeEventListener('load', st.onLoad, true);
    st.top.remove();
    st.bot.remove();
    state.delete(sc);
  }

  function paint(sc, st) {
    if (!sc.isConnected) { detach(sc, st); return; }
    const h = Math.round(Math.min(ZONE, sc.clientHeight * 0.28));
    const max = sc.scrollHeight - sc.clientHeight;
    const shown = sc.offsetParent !== null && h >= 12 && max > 2 && getComputedStyle(sc).visibility !== 'hidden';
    if (!shown) {
      st.top.hidden = true;
      st.bot.hidden = true;
      setVar(sc, '--et', '0px', st, 'et');
      setVar(sc, '--eb', '0px', st, 'eb');
      return;
    }
    const kt = clamp(sc.scrollTop / h, 0, 1);
    const kb = clamp((max - sc.scrollTop) / h, 0, 1);
    // where the veils sit: over the first and the last stretch of the list (they share its containing block)
    const key = [sc.offsetLeft, sc.offsetTop, sc.offsetWidth, sc.offsetHeight, h].join(',');
    if (key !== st.key) {
      st.key = key;
      const box = 'left:' + sc.offsetLeft + 'px;width:' + sc.offsetWidth + 'px;height:' + h + 'px;';
      st.top.style.cssText = box + 'top:' + sc.offsetTop + 'px;';
      st.bot.style.cssText = box + 'top:' + (sc.offsetTop + sc.offsetHeight - h) + 'px;';
    }
    const blur = !reduce.matches;
    st.top.hidden = !blur || kt < 0.01;
    st.bot.hidden = !blur || kb < 0.01;
    setVar(st.top, '--k', kt.toFixed(3), st, 'kt');
    setVar(st.bot, '--k', kb.toFixed(3), st, 'kb');
    setVar(sc, '--et', (kt * h).toFixed(1) + 'px', st, 'et');
    setVar(sc, '--eb', (kb * h).toFixed(1) + 'px', st, 'eb');
  }

  function attach(sc) {
    if (state.has(sc) || !sc.parentElement) return;
    const st = { top: veil('top'), bot: veil('bottom'), key: '', raf: 0, queue: null, ro: null, mo: null, io: null,
      onScroll: null, onLoad: null, et: null, eb: null, kt: null, kb: null };
    st.queue = () => { if (!st.raf) st.raf = requestAnimationFrame(() => { st.raf = 0; paint(sc, st); }); };
    state.set(sc, st);
    sc.setAttribute('data-edged', '');
    sc.after(st.top, st.bot);
    st.onScroll = st.queue;
    sc.addEventListener('scroll', st.onScroll, { passive: true });
    // A picture in a row that is already mounted finishes loading and the list grows: no scroll, no size change of the
    // list or its parent and no child mutation, so it would keep a missing fade until the user scrolled. `load` does not
    // bubble, but it is caught on the way down in the capture phase, once per picture, with no timer of any kind.
    st.onLoad = st.queue;
    sc.addEventListener('load', st.onLoad, true);
    if (window.ResizeObserver) {
      st.ro = new ResizeObserver(st.queue);
      st.ro.observe(sc);
      st.ro.observe(sc.parentElement);
    }
    // rows that come and go change how far there is to scroll
    st.mo = new MutationObserver(st.queue);
    st.mo.observe(sc, { childList: true, subtree: true });
    // a list that a pane or a menu shows or hides is noticed when that happens, instead of being polled together
    // with every other list four times a second (each poll read layout and repainted the veils while nothing moved)
    if (window.IntersectionObserver) {
      st.io = new IntersectionObserver(st.queue);
      st.io.observe(sc);
    }
    st.queue();
  }

  function scan() { for (const sc of document.querySelectorAll(SELECTOR)) attach(sc); }

  let timer = 0;
  new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(scan, 250); }).observe(document.body, { childList: true, subtree: true });
  addEventListener('resize', () => { for (const st of state.values()) st.queue(); });
  scan();
})();
