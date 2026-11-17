(() => {
  'use strict';

  // The edge of a list that scrolls. What moves behind the top or the bottom edge blurs and fades before it is
  // gone, in proportion to how far it has gone, and comes back sharp. At rest, and in a list that fits, nothing
  // is drawn.
  //   - A veil of strips on each edge: a backdrop blur that grows toward the edge (the strips are masked into one
  //     smooth ramp), its strength `--k` follows the scroll.
  //   - The list itself fades into the edge: a mask sized by `--et` / `--eb` (styles.css, [data-edged]).
  // The veils are siblings placed over the list, so a list that redraws its rows does not lose them.

  const SELECTOR = '.log, .files-scroll, .ds-list, .pl-list, .bt, .hist, .nw-doc, .st, .sa-pane, .mg, .tab-panel';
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

  function paint(sc, st) {
    if (!sc.isConnected) { st.top.remove(); st.bot.remove(); state.delete(sc); return; }
    const h = Math.round(Math.min(ZONE, sc.clientHeight * 0.28));
    const max = sc.scrollHeight - sc.clientHeight;
    const shown = sc.offsetParent !== null && h >= 12 && max > 2 && getComputedStyle(sc).visibility !== 'hidden';
    if (!shown) {
      st.top.hidden = true;
      st.bot.hidden = true;
      sc.style.setProperty('--et', '0px');
      sc.style.setProperty('--eb', '0px');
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
    st.top.style.setProperty('--k', kt.toFixed(3));
    st.bot.style.setProperty('--k', kb.toFixed(3));
    sc.style.setProperty('--et', (kt * h).toFixed(1) + 'px');
    sc.style.setProperty('--eb', (kb * h).toFixed(1) + 'px');
  }

  function attach(sc) {
    if (state.has(sc) || !sc.parentElement) return;
    const st = { top: veil('top'), bot: veil('bottom'), key: '', raf: 0, queue: null };
    st.queue = () => { if (!st.raf) st.raf = requestAnimationFrame(() => { st.raf = 0; paint(sc, st); }); };
    state.set(sc, st);
    sc.setAttribute('data-edged', '');
    sc.after(st.top, st.bot);
    sc.addEventListener('scroll', st.queue, { passive: true });
    if (window.ResizeObserver) { const ro = new ResizeObserver(st.queue); ro.observe(sc); ro.observe(sc.parentElement); }
    // rows that come and go change how far there is to scroll
    new MutationObserver(st.queue).observe(sc, { childList: true, subtree: true });
    st.queue();
  }

  function scan() { for (const sc of document.querySelectorAll(SELECTOR)) attach(sc); }

  let timer = 0;
  new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(scan, 250); }).observe(document.body, { childList: true, subtree: true });
  // a list that is shown or hidden by a pane or a menu is noticed within half a second
  setInterval(() => { for (const st of state.values()) st.queue(); }, 500);
  addEventListener('resize', () => { for (const st of state.values()) st.queue(); });
  scan();
})();
