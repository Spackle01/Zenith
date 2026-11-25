//! Isolated postMessage preview bridge injector matching `app/studios/design/bridge.cjs`.

use regex::Regex;
use std::sync::LazyLock;

static BODY_CLOSE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)</body>").expect("body close re"));
static HTML_CLOSE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)</html>").expect("html close re"));

const BRIDGE_SCRIPT: &str = r#"<script data-zenith-preview-bridge="1">
(() => {
  if (window.__zenithPreviewBridge) return;
  window.__zenithPreviewBridge = true;
  let inspectOn = false;
  let hovered = null;
  let styleEl = null;

  function ensureStyle() {
    if (styleEl) return styleEl;
    styleEl = document.createElement('style');
    styleEl.setAttribute('data-zenith-inspect-style', '1');
    styleEl.textContent = [
      'html.__z_inspect, html.__z_inspect * { cursor: crosshair !important; }',
      '.__z_inspect_hit { outline: 1.5px solid #ffffff !important; box-shadow: 0 0 0 1px #000000 !important; outline-offset: 2px !important; }'
    ].join('\n');
    (document.head || document.documentElement).appendChild(styleEl);
    return styleEl;
  }

  function selectorFor(el) {
    if (!el || el.nodeType !== 1) return '';
    const od = el.getAttribute('data-od-id');
    if (od) return '[data-od-id="' + od + '"]';
    if (el.id) return '#' + el.id;
    const tag = el.tagName.toLowerCase();
    const cls = typeof el.className === 'string'
      ? el.className.split(/\s+/).filter((c) => c && !c.startsWith('__z_')).slice(0, 2).join('.')
      : '';
    return cls ? tag + '.' + cls : tag;
  }

  function onMove(e) {
    if (!inspectOn) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === document.documentElement || el === document.body) return;
    if (hovered && hovered !== el) hovered.classList.remove('__z_inspect_hit');
    hovered = el;
    hovered.classList.add('__z_inspect_hit');
  }

  function onClick(e) {
    if (!inspectOn) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === document.documentElement) return;
    e.preventDefault();
    e.stopPropagation();
    const cs = getComputedStyle(el);
    window.parent.postMessage({
      type: 'zenith-preview-picked',
      odId: el.getAttribute('data-od-id') || '',
      tag: el.tagName.toLowerCase(),
      selector: selectorFor(el),
      text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
      styles: {
        color: cs.color,
        backgroundColor: cs.backgroundColor,
        fontFamily: cs.fontFamily.split(',')[0].replace(/['"]/g, '').trim(),
        fontSize: cs.fontSize,
        borderRadius: cs.borderRadius,
        padding: cs.padding,
      },
    }, '*');
  }

  function applyTweaks(patch) {
    if (!patch || typeof patch !== 'object') return;
    const root = document.documentElement;
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'dark') {
        document.body && document.body.classList.toggle('dark', Boolean(v));
      } else if (k === 'accent' || k === 'colorPrimary') {
        root.style.setProperty('--accent', String(v));
        root.style.setProperty('--color-accent', String(v));
        root.style.setProperty('--primary', String(v));
      } else if (k === 'radius') {
        const px = typeof v === 'number' ? v + 'px' : String(v);
        root.style.setProperty('--radius-md', px);
        root.style.setProperty('--radius', px);
      } else if (k === 'fontSize' || k === 'density') {
        if (k === 'fontSize') document.body && (document.body.style.fontSize = (typeof v === 'number' ? v + 'px' : String(v)));
      }
      if (k.startsWith('--')) root.style.setProperty(k, String(v));
    }
  }

  window.addEventListener('message', (e) => {
    const msg = e.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'zenith-inspect-set') {
      inspectOn = Boolean(msg.enabled);
      ensureStyle();
      document.documentElement.classList.toggle('__z_inspect', inspectOn);
      if (!inspectOn && hovered) { hovered.classList.remove('__z_inspect_hit'); hovered = null; }
    } else if (msg.type === 'zenith-tweaks-apply') {
      applyTweaks(msg.tweaks);
    }
  });

  document.addEventListener('pointermove', onMove, true);
  document.addEventListener('click', onClick, true);

  let wheelLock = 0;
  window.addEventListener('wheel', (e) => {
    const isScrollable = (document.documentElement.scrollHeight - window.innerHeight) > 12;
    if (isScrollable) return;
    const dy = Number(e.deltaY) || 0;
    if (Math.abs(dy) < 12) return;
    const deckEl = document.querySelector('deck-stage');
    const deckApi = window.Deck;
    if (!deckEl && !deckApi) return;
    const now = Date.now();
    if (now - wheelLock < 220) return;
    wheelLock = now;
    if (deckApi && typeof deckApi.next === 'function' && typeof deckApi.prev === 'function') {
      if (dy > 0) deckApi.next();
      else deckApi.prev();
    } else if (deckEl) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: dy > 0 ? 'ArrowRight' : 'ArrowLeft', bubbles: true }));
    }
  }, { passive: true });
})();
</script>"#;

/// Inject preview bridge script before closing `</body>` or `</html>` without mutating disk files.
pub fn inject_preview_bridge(html: &str) -> String {
    if BODY_CLOSE_RE.is_match(html) {
        return BODY_CLOSE_RE
            .replacen(html, 1, format!("{BRIDGE_SCRIPT}</body>"))
            .into_owned();
    }
    if HTML_CLOSE_RE.is_match(html) {
        return HTML_CLOSE_RE
            .replacen(html, 1, format!("{BRIDGE_SCRIPT}</html>"))
            .into_owned();
    }
    format!("{html}{BRIDGE_SCRIPT}")
}
