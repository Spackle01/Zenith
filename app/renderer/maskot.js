(() => {
  'use strict';
  const root = document.documentElement;
  const shell = window.zenith || null;
  const byId = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const MIN_SCALE = 0.28;
  const MAX_SCALE = 1.28;

  const mkRoot = byId('mkRoot');
  const orbEl = byId('mkOrb');
  const chatEl = byId('mkChat');
  const logEl = byId('mkLog');
  const formEl = byId('mkForm');
  const inputEl = byId('mkInput');
  const sendBtn = byId('mkSend');
  const newBtn = byId('mkNew');
  const openBtn = byId('mkOpen');

  const ICON_SEND = sendBtn.innerHTML;
  const ICON_STOP = '<svg width="11" height="11" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><rect x="2.5" y="2.5" width="7" height="7" rx="1.6"/></svg>';

  let lightTheme = false;
  function applyTheme(t) {
    if (t === 'light' || t === 'dark') root.dataset.theme = t;
    lightTheme = getComputedStyle(root).colorScheme.includes('light') || root.dataset.theme === 'light';
    wake(300);
  }
  try {
    const saved = localStorage.getItem('zenith-theme');
    if (saved === 'light' || saved === 'dark') root.dataset.theme = saved;
  } catch (e) {}

  let wakeUntil = 0;
  let nap = 0;
  let lastFrame = performance.now();
  const wake = (ms = 400) => {
    const t = performance.now() + ms;
    if (t > wakeUntil) wakeUntil = t;
    if (nap) {
      clearTimeout(nap);
      nap = 0;
      requestAnimationFrame(tick);
    }
  };

  applyTheme();
  shell?.maskot?.onTheme?.(applyTheme);
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => applyTheme());
  addEventListener('storage', (e) => {
    if (e.key === 'zenith-theme') applyTheme(e.newValue);
  });

  const agentOrb = window.AgentOrb(orbEl, () => wake(300));
  agentOrb.setVisible(true);

  // Smooth spring-interpolated orb scale & fixed center inside the transparent window
  let layout = {
    orbCx: 330,
    orbCy: 330,
    winX: 0,
    winY: 0,
    winW: 660,
    winH: 840,
    wa: null,
    docking: false,
  };
  let displayScale = 0.85;
  let targetScale = 0.85;
  let scaleSpeed = 14;
  let scaleGlide = null;
  let saveScaleTimer = 0;
  const easeOutQuint = (t) => 1 - Math.pow(1 - t, 5);

  function placeChat(scale) {
    // Visual sphere radius is ~128 * scale (ORB_R); sit snugly right underneath it, always centered
    const gap = Math.round(134 * scale + 10);
    const chatH = chatEl.offsetHeight || 42;
    let y = Math.round(layout.orbCy + gap);

    if (layout.wa) {
      const wa = layout.wa;
      const pad = 10;
      const waBottom = wa.y + wa.height - pad;
      const waTop = wa.y + pad;

      // If placing below clips the bottom edge / taskbar, flip cleanly above the orb
      if (layout.winY + y + chatH > waBottom) {
        const aboveY = Math.round(layout.orbCy - gap - chatH);
        if (layout.winY + aboveY >= waTop) {
          y = aboveY;
        } else {
          y = Math.round(clamp(y, waTop - layout.winY, waBottom - chatH - layout.winY));
        }
      }
      y = Math.round(clamp(y, 8, Math.max(8, layout.winH - chatH - 8)));
    }

    chatEl.style.left = `${layout.orbCx}px`;
    chatEl.style.transform = `translate3d(-50%, ${y}px, 0)`;
  }

  if (window.ResizeObserver) {
    new ResizeObserver(() => placeChat(displayScale)).observe(chatEl);
  }

  function applyLayout(next) {
    if (!next || typeof next !== 'object') return;
    if (Number.isFinite(next.orbCx)) layout.orbCx = next.orbCx;
    if (Number.isFinite(next.orbCy)) layout.orbCy = next.orbCy;
    if (Number.isFinite(next.winX)) layout.winX = next.winX;
    if (Number.isFinite(next.winY)) layout.winY = next.winY;
    if (Number.isFinite(next.winW)) layout.winW = next.winW;
    if (Number.isFinite(next.winH)) layout.winH = next.winH;
    if (next.wa && typeof next.wa === 'object') layout.wa = next.wa;
    if (typeof next.docking === 'boolean') {
      layout.docking = next.docking;
      mkRoot.dataset.docking = layout.docking ? '1' : '0';
    }
    if (typeof next.fadeOut === 'boolean') {
      orbEl.style.transition = next.fadeOut ? 'opacity 150ms ease' : 'none';
      orbEl.style.opacity = next.fadeOut ? '0' : '1';
    }
    if (Number.isFinite(next.scale)) {
      targetScale = clamp(next.scale, MIN_SCALE, MAX_SCALE);
      if (next.instant) {
        scaleGlide = null;
        displayScale = targetScale;
      } else if (Number.isFinite(next.glideMs) && next.glideMs > 0) {
        scaleGlide = { from: displayScale, to: targetScale, start: performance.now(), dur: next.glideMs };
      } else {
        scaleGlide = null;
        scaleSpeed = 16;
      }
    }
    placeChat(displayScale);
    wake(700);
  }
  placeChat(displayScale);
  shell?.maskot?.onLayout?.(applyLayout);

  let current = null;
  let dragging = false;
  let dragMoved = false;
  let dragRaf = 0;
  let downPt = null;
  let lastOrbClick = 0;
  let orbHovering = false;
  let ignoreState = null;

  function setIgnore(ignore) {
    const next = Boolean(ignore);
    if (next === ignoreState) return;
    ignoreState = next;
    shell?.maskot?.setIgnoreMouse?.(next);
  }

  function inChat(x, y) {
    if (layout.docking) return false;
    const r = chatEl.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  function updateHit(x, y) {
    if (layout.docking) {
      setIgnore(true);
      return false;
    }
    const overOrb = agentOrb.hit(x, y);
    const overChat = inChat(x, y);
    const active = dragging || overOrb || overChat || document.activeElement === inputEl;
    setIgnore(!active);
    if (overOrb !== orbHovering) {
      orbHovering = overOrb;
      wake(450);
    }
    if (overOrb) {
      agentOrb.hover(x, y);
      document.body.style.cursor = dragging ? 'grabbing' : 'grab';
    } else {
      agentOrb.hover(null, null);
      document.body.style.cursor = dragging ? 'grabbing' : 'default';
    }
    return overOrb;
  }

  document.addEventListener('pointermove', (e) => {
    if (dragging) {
      if (downPt && Math.hypot(e.clientX - downPt[0], e.clientY - downPt[1]) > 4) {
        dragMoved = true;
      }
      if (dragMoved && !dragRaf) {
        dragRaf = requestAnimationFrame(() => {
          dragRaf = 0;
          if (dragging) shell?.maskot?.dragMove?.();
        });
        wake(300);
      }
      return;
    }
    updateHit(e.clientX, e.clientY);
  });

  document.addEventListener('pointerleave', () => {
    if (dragging) return;
    agentOrb.hover(null, null);
    orbHovering = false;
    document.body.style.cursor = 'default';
    if (document.activeElement !== inputEl) setIgnore(true);
  });

  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || layout.docking) return;
    if (inChat(e.clientX, e.clientY)) return;
    if (!agentOrb.hit(e.clientX, e.clientY)) return;
    dragging = true;
    dragMoved = false;
    downPt = [e.clientX, e.clientY];
    setIgnore(false);
    document.body.style.cursor = 'grabbing';
    shell?.maskot?.dragStart?.();
    wake(500);
  });

  const endDrag = (e) => {
    if (!dragging) return;
    const wasClick = !dragMoved && e && e.type === 'pointerup';
    dragging = false;
    dragMoved = false;
    downPt = null;
    if (dragRaf) { cancelAnimationFrame(dragRaf); dragRaf = 0; }
    document.body.style.cursor = orbHovering ? 'grab' : 'default';
    shell?.maskot?.dragEnd?.();
    if (wasClick) {
      shell?.maskot?.openApp?.();
    }
  };
  addEventListener('pointerup', endDrag);
  addEventListener('pointercancel', endDrag);
  addEventListener('blur', () => {
    endDrag();
    if (!orbHovering) setIgnore(true);
  });

  document.addEventListener('dblclick', (e) => {
    if (layout.docking || inChat(e.clientX, e.clientY)) return;
    if (agentOrb.hit(e.clientX, e.clientY)) {
      lastOrbClick = 0;
      shell?.maskot?.openApp?.();
    }
  });

  document.addEventListener('wheel', (e) => {
    if (layout.docking || inChat(e.clientX, e.clientY)) return;
    if (!agentOrb.hit(e.clientX, e.clientY)) return;
    e.preventDefault();
    // Smooth exponential scaling works naturally for both mouse wheels and touchpads
    const dy = clamp(e.deltaY, -160, 160);
    targetScale = clamp(targetScale * Math.exp(-dy * 0.0011), MIN_SCALE, MAX_SCALE);
    scaleSpeed = 16;
    wake(700);
    clearTimeout(saveScaleTimer);
    saveScaleTimer = setTimeout(() => {
      shell?.maskot?.resizeScale?.(targetScale).catch(() => {});
    }, 220);
  }, { passive: false });

  function tick(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000));
    lastFrame = now;

    // Smoothly interpolate orb scale & chat bar position at native frame rate
    let scaling = false;
    if (scaleGlide) {
      const t = clamp((now - scaleGlide.start) / scaleGlide.dur, 0, 1);
      displayScale = scaleGlide.from + (scaleGlide.to - scaleGlide.from) * easeOutQuint(t);
      scaling = t < 1;
      placeChat(displayScale);
      if (t >= 1) {
        displayScale = scaleGlide.to;
        scaleGlide = null;
      }
    } else {
      const diff = targetScale - displayScale;
      if (Math.abs(diff) > 0.0005) {
        displayScale += diff * (1 - Math.exp(-scaleSpeed * dt));
        scaling = true;
        placeChat(displayScale);
      } else if (diff !== 0) {
        displayScale = targetScale;
        placeChat(displayScale);
      }
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const active = Boolean(current && !current.finished);
    agentOrb.frame(now, {
      x: layout.orbCx,
      y: layout.orbCy,
      scale: displayScale,
      dpr,
      light: lightTheme,
      active,
      incognito: false,
      dragging,
      expansion: 1,
      growth: 1,
      dotRadius: 8,
    });
    const moving = agentOrb.moving();
    const hot = dragging || scaling || orbHovering || now < wakeUntil;
    const delay = hot || (active && moving) ? 0 : moving ? 38 : 1000;
    if (delay) {
      nap = setTimeout(() => {
        nap = 0;
        requestAnimationFrame(tick);
      }, delay);
    } else {
      requestAnimationFrame(tick);
    }
  }
  requestAnimationFrame(tick);

  // ---------- Main-Studio Connected Mini Chat ----------
  let history = [];
  let session = 'maskot-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  let seq = 0;

  const newId = () => 'mk-' + (++seq) + '-' + Date.now().toString(36);
  const scrollBottom = () => { logEl.scrollTop = logEl.scrollHeight; };
  const syncEmpty = () => {
    const empty = logEl.childElementCount === 0;
    chatEl.dataset.empty = empty ? '1' : '0';
    newBtn.hidden = empty;
  };
  const setBusy = (b) => {
    sendBtn.dataset.busy = b ? '1' : '0';
    sendBtn.innerHTML = b ? ICON_STOP : ICON_SEND;
    sendBtn.setAttribute('aria-label', b ? 'Stop' : 'Send');
  };

  function flattenCatalog(cat) {
    const out = [];
    for (const grp of ['api', 'subs']) {
      for (const prov of (cat && cat[grp]) || []) {
        for (const m of prov.models || []) {
          out.push({ group: grp, provider: prov.id, id: m.id, name: m.name || m.id, key: `${grp}:${prov.id}:${m.id}` });
        }
      }
    }
    return out;
  }

  async function pickModel() {
    let saved = null;
    try {
      const m = JSON.parse(localStorage.getItem('zenith-model') || 'null');
      if (m && m.provider && m.id) saved = m;
    } catch (e) {}
    const cat = await shell?.catalog?.get?.({ enabledOnly: true }).catch(() => null);
    const list = flattenCatalog(cat);
    if (saved) {
      const hit = list.find((m) => m.provider === saved.provider && m.id === saved.id)
        || list.find((m) => m.key === saved.key);
      if (hit) return { group: hit.group, provider: hit.provider, id: hit.id, name: hit.name };
    }
    if (list.length) {
      const first = list[0];
      return { group: first.group, provider: first.provider, id: first.id, name: first.name };
    }
    return saved ? { group: saved.group || 'api', provider: saved.provider, id: saved.id, name: saved.name || saved.id } : null;
  }

  function accessMode() {
    try { return localStorage.getItem('zenith-access') === 'ask' ? 'ask' : 'turbo'; } catch (e) { return 'turbo'; }
  }

  function renderMd(el, text) {
    if (window.ZMD && typeof window.ZMD.render === 'function') {
      el.innerHTML = window.ZMD.render(text);
      if (typeof window.ZMD.paint === 'function') window.ZMD.paint(el);
    } else {
      el.textContent = text;
    }
  }

  function appendMsg(cls, text) {
    const el = document.createElement('div');
    el.className = 'mk-msg ' + cls;
    el.textContent = text;
    logEl.appendChild(el);
    syncEmpty();
    scrollBottom();
    return el;
  }

  function finishTurn(c) {
    if (c !== current) return;
    if (c.stepEl) { c.stepEl.remove(); c.stepEl = null; }
    const text = c.text.trim();
    if (text) history.push({ role: 'assistant', content: text });
    else if (history.length && history[history.length - 1].role === 'user') history.pop();
    current = null;
    setBusy(false);
    wake(400);
  }

  shell?.chat?.onEvent?.((ev) => {
    const c = current;
    if (!c || !ev || ev.id !== c.id) return;
    if (['delta', 'step', 'todo', 'present', 'changes'].includes(ev.type)) {
      agentOrb.poke(ev.type);
      wake(500);
    }
    if (ev.type === 'delta' && ev.text) {
      if (c.stepEl) { c.stepEl.remove(); c.stepEl = null; }
      c.text += ev.text;
      if (!c.el) {
        c.el = document.createElement('div');
        c.el.className = 'mk-msg zen';
        logEl.appendChild(c.el);
        syncEmpty();
      }
      renderMd(c.el, c.text);
      scrollBottom();
    } else if (ev.type === 'step' && ev.text) {
      if (!c.stepEl) {
        c.stepEl = document.createElement('div');
        c.stepEl.className = 'mk-msg step';
        logEl.appendChild(c.stepEl);
        syncEmpty();
      }
      c.stepEl.textContent = ev.text;
      scrollBottom();
    } else if (ev.type === 'done') {
      c.finished = true;
      finishTurn(c);
    } else if (ev.type === 'error') {
      if (c.stepEl) { c.stepEl.remove(); c.stepEl = null; }
      appendMsg('err', ev.text || 'Something went wrong.');
      c.finished = true;
      finishTurn(c);
    }
  });

  async function sendMessage(text) {
    const clean = String(text || '').trim();
    if (!clean || current || !shell?.chat) return;
    const model = await pickModel();
    if (!model) {
      appendMsg('err', 'Connect a model in Zenith Settings first.');
      return;
    }
    appendMsg('user', clean);
    history.push({ role: 'user', content: clean });
    const c = { id: newId(), text: '', el: null, stepEl: null, finished: false };
    current = c;
    setBusy(true);
    agentOrb.poke('step');
    wake(800);
    try {
      await shell.chat.send({
        id: c.id,
        studio: 'base',
        model,
        messages: history.slice(),
        session,
        access: accessMode(),
        effort: 'High',
        work: 'agent',
        brain: false,
        incognito: false,
      });
    } catch (e) {
      appendMsg('err', 'Could not send the message.');
      c.finished = true;
      finishTurn(c);
    }
  }

  formEl.addEventListener('submit', (e) => {
    e.preventDefault();
    if (current) {
      shell?.chat?.cancel?.(current.id);
      current.finished = true;
      finishTurn(current);
      return;
    }
    const text = inputEl.value.trim();
    if (!text) return;
    inputEl.value = '';
    sendMessage(text);
  });

  newBtn.addEventListener('click', () => {
    if (current) {
      shell?.chat?.cancel?.(current.id);
      current.finished = true;
      finishTurn(current);
    }
    history = [];
    session = 'maskot-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
    logEl.innerHTML = '';
    syncEmpty();
    inputEl.focus();
  });

  openBtn.addEventListener('click', () => {
    shell?.maskot?.openApp?.();
  });

  inputEl.addEventListener('focus', () => setIgnore(false));
  syncEmpty();
})();
