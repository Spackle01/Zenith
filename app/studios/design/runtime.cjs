'use strict';
/**
 * Open CoDesign Sandboxed Preview Runtime.
 * Exact port of packages/runtime/src/{index,editmode-runtime,tweaks-bridge,overlay}.ts
 * using MIT-licensed vendored React 18 UMD + Babel Standalone + design-canvas + ios-frame.
 */
const fs = require('node:fs');
const path = require('node:path');
const rust = require('../../rust-bridge.cjs');

const VENDOR_DIR = rust.asarUnpacked(path.join(__dirname, 'vendor'));

let _vendorCache = null;
function loadVendor() {
  if (_vendorCache) return _vendorCache;
  const read = (name) => fs.readFileSync(path.join(VENDOR_DIR, name), 'utf8');
  _vendorCache = {
    react: read('react.umd.js'),
    reactDom: read('react-dom.umd.js'),
    babel: read('babel.standalone.js'),
    iosFrame: read('ios-frame.jsx'),
    designCanvas: read('design-canvas.jsx'),
  };
  return _vendorCache;
}

const JSX_TEMPLATE_BEGIN = '<!-- AGENT_BODY_BEGIN -->';
const JSX_TEMPLATE_END = '<!-- AGENT_BODY_END -->';
const OVERLAY_MARKER = '<!-- CODESIGN_OVERLAY_SCRIPT -->';
const JSX_RUNTIME_MARKER = '<!-- CODESIGN_JSX_RUNTIME -->';
const STANDALONE_RUNTIME_MARKER = '<!-- CODESIGN_STANDALONE_RUNTIME -->';
const PREVIEW_VIEWPORT_MARKER = '<!-- OPEN-CODESIGN-PREVIEW-VIEWPORT -->';

function escapeForScriptLiteral(str) {
  return JSON.stringify(String(str || '')).replaceAll('<', '\\u003c');
}

function escapeHtmlAttr(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function extensionKind(relPath) {
  const low = String(relPath || '').toLowerCase();
  if (low.endsWith('.tsx')) return 'tsx';
  if (low.endsWith('.jsx')) return 'jsx';
  if (low.endsWith('.html') || low.endsWith('.htm')) return 'html';
  return 'unknown';
}

function looksLikeFullHtmlDocument(source) {
  const head = String(source || '').trimStart().slice(0, 2048).toLowerCase();
  return head.startsWith('<!doctype') || head.startsWith('<html');
}

function containsNamedDeclaration(source, name) {
  const re = new RegExp(`(?:^|[^A-Za-z0-9_$])(?:function|const|let)\\s+${name}(?=$|[^A-Za-z0-9_$])`);
  return re.test(source);
}

function looksLikeJsxSource(source) {
  return (
    source.includes(JSX_TEMPLATE_BEGIN) ||
    source.includes('EDITMODE-BEGIN') ||
    source.includes('ReactDOM.createRoot') ||
    containsNamedDeclaration(source, 'App') ||
    containsNamedDeclaration(source, '_App') ||
    /<[A-Z][A-Za-z0-9]*(?:\s|>|\/)/.test(source)
  );
}

function classifyRenderableSource(source, relPath) {
  const src = String(source || '');
  if (looksLikeFullHtmlDocument(src)) return 'html';
  const ext = extensionKind(relPath);
  if (ext === 'tsx' || ext === 'jsx') return ext;
  if (looksLikeJsxSource(src)) return 'jsx';
  if (ext === 'html') return 'html';
  return 'unknown';
}

function isRenderablePath(relPath) {
  const ext = extensionKind(relPath);
  return ext === 'html' || ext === 'jsx' || ext === 'tsx';
}

function findArtifactSourceReference(source) {
  const m = /<!--\s*artifact source lives in\s+([^>]+?)\s*-->/i.exec(String(source || ''));
  if (!m) return null;
  const ref = m[1].trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!ref || ref.startsWith('/') || ref.includes('..') || !/\.(?:jsx|tsx)$/i.test(ref)) return null;
  return ref;
}

function bindEditmodeTokensToRuntime(source) {
  const beginRe = /\/\*\s*EDITMODE-BEGIN\s*\*\//g;
  const endRe = /\/\*\s*EDITMODE-END\s*\*\//g;
  const chunks = [];
  let cursor = 0;
  while (cursor < source.length) {
    beginRe.lastIndex = cursor;
    const begin = beginRe.exec(source);
    if (!begin) break;
    endRe.lastIndex = beginRe.lastIndex;
    const end = endRe.exec(source);
    if (!end) break;
    chunks.push(source.slice(cursor, begin.index), 'window.__codesign_tweaks__.tokens');
    cursor = endRe.lastIndex;
  }
  if (!chunks.length) return source;
  chunks.push(source.slice(cursor));
  return chunks.join('');
}

function autoMountJsxIfNeeded(source) {
  if (source.includes('ReactDOM.createRoot')) return source;
  const comp = containsNamedDeclaration(source, 'App') ? 'App' : containsNamedDeclaration(source, '_App') ? '_App' : null;
  if (!comp) return source;
  return `${source.trimEnd()}\n\nReactDOM.createRoot(document.getElementById('root')).render(<${comp} />);`;
}

function removeCspMetaTags(html) {
  return String(html || '').replace(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, '');
}

function needsJsxRuntimeInHtml(html) {
  return (
    /type\s*=\s*["']text\/babel["']/i.test(html) ||
    html.includes('ReactDOM.createRoot') ||
    html.includes('React.createElement') ||
    html.includes('IOSDevice') ||
    html.includes('DesignCanvas') ||
    html.includes('AppleWatchUltra') ||
    html.includes('AndroidPhone') ||
    html.includes('MacOSSafari')
  );
}

function runtimeFontLinks(source) {
  const families = [
    { re: /(?<![\w-])Fraunces(?=\s*(?:['"`,;}\]]|$))/i, q: 'Fraunces:ital,opsz,wght@0,9..144,300;0,9..144,400;0,9..144,500;1,9..144,300;1,9..144,400' },
    { re: /(?<![\w-])DM[ _]+Serif[ _]+Display(?=\s*(?:['"`,;}\]]|$))/i, q: 'DM+Serif+Display:ital@0;1' },
    { re: /(?<![\w-])DM[ _]+Sans(?=\s*(?:['"`,;}\]]|$))/i, q: 'DM+Sans:opsz,wght@9..40,300;9..40,400;9..40,500' },
    { re: /(?<![\w-])JetBrains[ _]+Mono(?=\s*(?:['"`,;}\]]|$))/i, q: 'JetBrains+Mono:wght@400;500' },
  ].filter((f) => f.re.test(source)).map((f) => `family=${f.q}`);
  if (!families.length) return '';
  const url = `https://fonts.googleapis.com/css2?${families.join('&')}&display=swap`;
  return `<link data-codesign-runtime-fonts href="${escapeHtmlAttr(url)}" rel="stylesheet" />\n`;
}

const TWEAKS_BRIDGE_SETUP = `(function() {
  'use strict';
  if (!window.ReactDOM || typeof window.ReactDOM.createRoot !== 'function') return;
  var EDITMODE_RE = /\\/\\*\\s*EDITMODE-BEGIN\\s*\\*\\/[\\s\\S]*?\\/\\*\\s*EDITMODE-END\\s*\\*\\//;
  var state = { root: null, tokens: {}, element: null, render: null, module: null, moduleRunning: false, replayReason: null, renderPending: false };
  var liveTokens = {};
  function defineToken(key, value) {
    state.tokens[key] = value;
    Object.defineProperty(liveTokens, key, {
      enumerable: true, configurable: true,
      get: function() { if (state.moduleRunning) state.replayReason = 'token captured at module scope'; return state.tokens[key]; },
      set: function(next) { state.tokens[key] = next; }
    });
  }
  ['useMemo', 'useCallback'].forEach(function(name) {
    var orig = window.React[name];
    window.React[name] = function() { state.replayReason = 'memoization hook'; return orig.apply(this, arguments); };
  });
  var origCreateRoot = window.ReactDOM.createRoot;
  window.ReactDOM.createRoot = function(el) {
    if (state.root) return state.root;
    var root = origCreateRoot.call(this, el);
    state.root = root;
    state.render = root.render.bind(root);
    root.render = function(element) { state.element = element; return state.render(element); };
    return root;
  };
  function toKebab(key) {
    return String(key).replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[_\\s]+/g, '-').replace(/[^A-Za-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  }
  function applyCssVars(tokens) {
    if (!tokens || typeof tokens !== 'object') return;
    var root = document.documentElement;
    for (var key in tokens) {
      if (!Object.prototype.hasOwnProperty.call(tokens, key)) continue;
      var name = toKebab(key);
      var v = tokens[key];
      var s = typeof v === 'string' || typeof v === 'number' ? String(v) : typeof v === 'boolean' ? (v ? '1' : '0') : null;
      if (name && s !== null) root.style.setProperty('--ocd-tweak-' + name, s);
    }
  }
  function replaceTokens(tokens) {
    for (var k in state.tokens) { delete state.tokens[k]; delete liveTokens[k]; }
    if (tokens && typeof tokens === 'object') {
      for (var key in tokens) { if (Object.prototype.hasOwnProperty.call(tokens, key)) defineToken(key, tokens[key]); }
    }
    applyCssVars(state.tokens);
  }
  function parseInitialTokens(source) {
    var m = String(source || '').match(EDITMODE_RE);
    if (!m) return null;
    var body = m[0].replace(/^\\/\\*\\s*EDITMODE-BEGIN\\s*\\*\\//, '').replace(/\\/\\*\\s*EDITMODE-END\\s*\\*\\/$/, '').trim();
    if (!body) return {};
    try { return JSON.parse(body); } catch (_) { return null; }
  }
  function scheduleRender() {
    if (state.renderPending || typeof state.render !== 'function') return;
    state.renderPending = true;
    (window.requestAnimationFrame || function(cb) { setTimeout(cb, 0); })(function() {
      state.renderPending = false;
      if (state.replayReason && state.module) { state.module(); return; }
      var el = state.element;
      if (window.React.isValidElement(el)) el = window.React.cloneElement(el);
      state.render(el);
    });
  }
  window.__codesign_tweaks__ = {
    tokens: liveTokens,
    applyCssVars: applyCssVars,
    applyTokens: function(tokens) { replaceTokens(tokens); scheduleRender(); },
    applyInitial: function(source) { replaceTokens(parseInitialTokens(source)); },
    runModule: function(run) { state.module = run; state.moduleRunning = true; try { run(); } finally { state.moduleRunning = false; } }
  };
})();`;

const TWEAKS_BRIDGE_LISTENER = `(function() {
  'use strict';
  window.addEventListener('message', function(event) {
    var data = event && event.data;
    if (!data || data.type !== 'codesign:tweaks:update') return;
    if (!data.tokens || typeof data.tokens !== 'object') return;
    if (window.__codesign_tweaks__ && typeof window.__codesign_tweaks__.applyTokens === 'function') {
      window.__codesign_tweaks__.applyTokens(data.tokens);
    } else {
      var root = document.documentElement;
      for (var k in data.tokens) {
        if (!Object.prototype.hasOwnProperty.call(data.tokens, k)) continue;
        var kebab = String(k).replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[_\\s]+/g, '-').toLowerCase();
        var v = data.tokens[k];
        if (typeof v === 'string' || typeof v === 'number') root.style.setProperty('--ocd-tweak-' + kebab, String(v));
        else if (typeof v === 'boolean') root.style.setProperty('--ocd-tweak-' + kebab, v ? '1' : '0');
      }
    }
  });
})();`;

const OVERLAY_SCRIPT = `(function() {
  'use strict';
  if (window.__codesignOverlayInstalled) return;
  window.__codesignOverlayInstalled = true;
  var mode = 'default';
  var hovered = null;
  var pinned = null;
  var watchedSelectors = [];
  var hudHost = null, hudLayer = null;
  var rafId = 0;

  function post(payload) {
    try { window.parent.postMessage(Object.assign({ __codesign: true }, payload), '*'); } catch (_) {}
  }

  window.addEventListener('error', function(e) {
    post({ type: 'IFRAME_ERROR', message: (e && e.message) || 'Runtime error', lineno: e && e.lineno ? e.lineno : 0 });
  });
  window.addEventListener('unhandledrejection', function(e) {
    var r = e && e.reason;
    post({ type: 'IFRAME_ERROR', message: (r && r.message) ? r.message : String(r || 'Unhandled promise rejection') });
  });
  window.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      post({ type: 'PREVIEW_ESCAPE' });
    }
  });

  function isHudNode(node) {
    var cur = node;
    while (cur) {
      if (cur === hudHost) return true;
      if (cur.nodeType === 1 && cur.hasAttribute && cur.hasAttribute('data-codesign-hud')) return true;
      cur = cur.parentNode || cur.parentElement;
    }
    return false;
  }

  function ensureHud() {
    if (hudHost && hudHost.isConnected && hudLayer) return hudLayer;
    var host = document.createElement('div');
    host.setAttribute('data-codesign-hud', '1');
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646;';
    var shadow = host.attachShadow({ mode: 'open' });
    var st = document.createElement('style');
    st.textContent =
      '.layer{position:fixed;inset:0;pointer-events:none;}' +
      '.box{position:fixed;box-sizing:border-box;pointer-events:none;border-radius:3px;}' +
      '.hover{border:1.5px solid #f59e0b;background:rgba(245,158,11,0.06);}' +
      '.pinned{border:2px solid #f97316;background:rgba(249,115,22,0.08);}' +
      '.pill{position:fixed;background:#111113;color:#ffffff;font:600 10px/1.2 ui-monospace,monospace;padding:2px 6px;border-radius:4px;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.35);}';
    var layer = document.createElement('div');
    layer.className = 'layer';
    shadow.appendChild(st);
    shadow.appendChild(layer);
    (document.documentElement || document.body).appendChild(host);
    hudHost = host;
    hudLayer = layer;
    return hudLayer;
  }

  function clearHud() {
    if (hudHost && hudHost.remove) { try { hudHost.remove(); } catch (_) {} }
    hudHost = null; hudLayer = null;
  }

  function drawBox(layer, cls, r, label) {
    var b = document.createElement('div');
    b.className = 'box ' + cls;
    b.style.left = r.left + 'px'; b.style.top = r.top + 'px';
    b.style.width = r.width + 'px'; b.style.height = r.height + 'px';
    layer.appendChild(b);
    if (label) {
      var p = document.createElement('div');
      p.className = 'pill';
      p.textContent = label;
      p.style.left = Math.max(4, Math.min(window.innerWidth - 160, r.left)) + 'px';
      p.style.top = (r.top > 24 ? r.top - 22 : r.bottom + 4) + 'px';
      layer.appendChild(p);
    }
  }

  function renderHud() {
    if (mode === 'default') { clearHud(); return; }
    var layer = ensureHud();
    while (layer.firstChild) layer.removeChild(layer.firstChild);
    if (hovered && hovered !== pinned && hovered.isConnected) {
      var hr = hovered.getBoundingClientRect();
      if (hr.width > 0 && hr.height > 0) drawBox(layer, 'hover', hr, hovered.tagName.toLowerCase() + ' · ' + Math.round(hr.width) + '×' + Math.round(hr.height));
    }
    if (pinned && pinned.isConnected) {
      var pr = pinned.getBoundingClientRect();
      if (pr.width > 0 && pr.height > 0) drawBox(layer, 'pinned', pr, pinned.tagName.toLowerCase() + ' · ' + Math.round(pr.width) + '×' + Math.round(pr.height));
    }
  }

  function getSelector(el) {
    if (!el || el.nodeType !== 1) return '/';
    if (el.dataset && el.dataset.codesignId) return '[data-codesign-id="' + CSS.escape(el.dataset.codesignId) + '"]';
    if (el.id && document.querySelectorAll('#' + CSS.escape(el.id)).length === 1) return '#' + CSS.escape(el.id);
    var parts = [];
    var cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body) {
      var idx = 1, sib = cur.previousElementSibling;
      while (sib) { if (sib.tagName === cur.tagName) idx++; sib = sib.previousElementSibling; }
      parts.unshift(cur.tagName.toLowerCase() + '[' + idx + ']');
      cur = cur.parentElement;
    }
    return '/' + parts.join('/');
  }

  function resolveSelector(sel) {
    if (!sel) return null;
    if (sel === '/') return document.body;
    try {
      if (sel.charAt(0) === '/') {
        var cur = document.body;
        var segs = sel.slice(1).split('/');
        for (var i = 0; i < segs.length; i++) {
          var m = /^([a-zA-Z0-9-]+)\\[(\\d+)\\]$/.exec(segs[i]);
          if (!m || !cur) return null;
          var wantTag = m[1].toUpperCase(), wantIdx = Number(m[2]), seen = 0, next = null;
          for (var j = 0; j < cur.children.length; j++) {
            if (cur.children[j].tagName.toUpperCase() === wantTag) {
              seen++;
              if (seen === wantIdx) { next = cur.children[j]; break; }
            }
          }
          cur = next;
        }
        return cur;
      }
      return document.querySelector(sel);
    } catch (_) { return null; }
  }

  function broadcastRects() {
    rafId = 0;
    if (mode !== 'default') renderHud();
    if (!watchedSelectors.length) return;
    var entries = [];
    for (var i = 0; i < watchedSelectors.length; i++) {
      var sel = watchedSelectors[i];
      var el = resolveSelector(sel);
      if (!el || !el.getBoundingClientRect) continue;
      var r = el.getBoundingClientRect();
      entries.push({ selector: sel, rect: { top: r.top, left: r.left, width: r.width, height: r.height } });
    }
    post({ type: 'ELEMENT_RECTS', entries: entries });
  }

  function scheduleRects() {
    if (rafId) return;
    rafId = (window.requestAnimationFrame || function(cb) { return setTimeout(cb, 16); })(broadcastRects);
  }

  function onPointerMove(e) {
    if (mode === 'default') return;
    var el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || isHudNode(el) || el === document.documentElement || el === document.body) {
      if (hovered) { hovered = null; renderHud(); }
      return;
    }
    if (hovered !== el) { hovered = el; renderHud(); }
  }

  function onClick(e) {
    if (mode === 'default') return;
    var el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || isHudNode(el) || el === document.documentElement) return;
    e.preventDefault();
    e.stopPropagation();
    pinned = el;
    renderHud();
    var r = el.getBoundingClientRect();
    var cs = getComputedStyle(el);
    post({
      type: 'ELEMENT_SELECTED',
      mode: mode,
      selector: getSelector(el),
      tag: el.tagName.toLowerCase(),
      text: (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 140),
      outerHTML: String(el.outerHTML || '').slice(0, 800),
      parentOuterHTML: el.parentElement ? String(el.parentElement.outerHTML || '').slice(0, 500) : '',
      rect: { top: r.top, left: r.left, width: r.width, height: r.height },
      styles: {
        color: cs.color,
        backgroundColor: cs.backgroundColor,
        fontFamily: (cs.fontFamily || '').split(',')[0].replace(/['"]/g, '').trim(),
        fontSize: cs.fontSize,
        borderRadius: cs.borderRadius,
        padding: cs.padding
      }
    });
  }

  function attachListeners() {
    document.addEventListener('pointermove', onPointerMove, true);
    document.addEventListener('click', onClick, true);
  }
  attachListeners();
  setInterval(attachListeners, 400);
  window.addEventListener('scroll', scheduleRects, { passive: true, capture: true });
  window.addEventListener('resize', scheduleRects, { passive: true });

  window.addEventListener('message', function(e) {
    var msg = e && e.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'codesign:mode') {
      mode = msg.mode === 'comment' || msg.mode === 'inspect' ? msg.mode : 'default';
      document.documentElement.style.cursor = mode === 'default' ? '' : 'crosshair';
      if (mode === 'default') { hovered = null; pinned = null; clearHud(); }
      else renderHud();
    } else if (msg.type === 'codesign:watch-rects') {
      watchedSelectors = Array.isArray(msg.selectors) ? msg.selectors.slice(0, 50) : [];
      scheduleRects();
    } else if (msg.type === 'codesign:clear-pin') {
      pinned = null; renderHud();
    } else if (msg.type === 'codesign:highlight') {
      var target = resolveSelector(msg.selector);
      if (target && target.scrollIntoView) target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      pinned = target; renderHud(); scheduleRects();
    }
  });
})();`;

function compileAndRunScript(source, kind, opts = {}) {
  const runtimeSource = opts.liveTweaks ? bindEditmodeTokensToRuntime(source) : source;
  const sourceLiteral = escapeForScriptLiteral(runtimeSource);
  const optionsLiteral = JSON.stringify(
    kind === 'tsx'
      ? { filename: 'artifact.tsx', presets: [['typescript', { allExtensions: true, isTSX: true }], 'react'] }
      : { filename: 'artifact.jsx', presets: ['react'] },
  );
  const execute = opts.liveTweaks
    ? 'window.__codesign_tweaks__.runModule(function() { execute(window.React, window.ReactDOM); });'
    : 'execute(window.React, window.ReactDOM);';
  return `<script>
(function() {
  var source = ${sourceLiteral};
  var options = ${optionsLiteral};
  try {
    var compiled = window.Babel.transform(source, options).code;
    var execute = new Function('React', 'ReactDOM', compiled);
    ${execute}
  } catch (err) {
    setTimeout(function() { throw err; }, 0);
  }
})();
</script>`;
}

function vendorStackScripts(includeTweaks) {
  const v = loadVendor();
  const parts = [
    `<script>${v.react}</script>`,
    `<script>${v.reactDom}</script>`,
    `<script>${v.babel}</script>`,
  ];
  if (includeTweaks) parts.push(`<script>${TWEAKS_BRIDGE_SETUP}</script>`);
  parts.push(compileAndRunScript(v.iosFrame, 'jsx'));
  parts.push(compileAndRunScript(v.designCanvas, 'jsx'));
  return parts.join('\n');
}

function baseTag(baseHref) {
  return baseHref ? `<base href="${escapeHtmlAttr(baseHref)}" />\n` : '';
}

function injectIntoHtml(html, tag, target) {
  if (target === 'head-start') {
    const m = /<head\b[^>]*>/i.exec(html);
    if (m) return html.slice(0, m.index + m[0].length) + '\n' + tag + html.slice(m.index + m[0].length);
  } else if (target === 'head-end') {
    const idx = html.search(/<\/head>/i);
    if (idx >= 0) return html.slice(0, idx) + tag + '\n' + html.slice(idx);
  } else if (target === 'body-start') {
    const m = /<body\b[^>]*>/i.exec(html);
    if (m) return html.slice(0, m.index + m[0].length) + '\n' + tag + html.slice(m.index + m[0].length);
  } else if (target === 'body-end') {
    const idx = html.search(/<\/body>/i);
    if (idx >= 0) return html.slice(0, idx) + tag + '\n' + html.slice(idx);
    const hIdx = html.search(/<\/html>/i);
    if (hIdx >= 0) return html.slice(0, hIdx) + tag + '\n' + html.slice(hIdx);
  }
  return target.endsWith('start') ? `${tag}\n${html}` : `${html}\n${tag}`;
}

function wrapJsxAsPreviewDocument(jsx, opts = {}) {
  const kind = opts.kind === 'tsx' ? 'tsx' : 'jsx';
  const normalized = autoMountJsxIfNeeded(jsx);
  const applyInitial = `<script>if(window.__codesign_tweaks__){window.__codesign_tweaks__.applyInitial(${escapeForScriptLiteral(normalized)});}</script>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
${baseTag(opts.baseHref)}${runtimeFontLinks(jsx)}<style>*,*::before,*::after{box-sizing:border-box;margin:0;padding:0;}html,body,#root{min-height:100%;}body{font-family:system-ui,-apple-system,sans-serif;background:var(--color-artifact-bg,#ffffff);}</style>
</head>
<body>
<div id="root"></div>
${vendorStackScripts(true)}
${applyInitial}
${JSX_TEMPLATE_BEGIN}
${compileAndRunScript(normalized, kind, { liveTweaks: true })}
${JSX_TEMPLATE_END}
<script>${TWEAKS_BRIDGE_LISTENER}</script>
${opts.interactive !== false ? `${OVERLAY_MARKER}<script>${OVERLAY_SCRIPT}</script>` : ''}
</body>
</html>`;
}

function wrapJsxAsStandaloneDocument(jsx, opts = {}) {
  const kind = opts.kind === 'tsx' ? 'tsx' : 'jsx';
  const normalized = autoMountJsxIfNeeded(jsx);
  const applyInitial = `<script>if(window.__codesign_tweaks__){window.__codesign_tweaks__.applyInitial(${escapeForScriptLiteral(normalized)});}</script>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
${baseTag(opts.baseHref)}${runtimeFontLinks(jsx)}<style>*,*::before,*::after{box-sizing:border-box;margin:0;padding:0;}html,body,#root{min-height:100%;}body{font-family:system-ui,-apple-system,sans-serif;background:var(--color-artifact-bg,#ffffff);}</style>
</head>
<body>
<div id="root"></div>
${STANDALONE_RUNTIME_MARKER}
${vendorStackScripts(true)}
${applyInitial}
${compileAndRunScript(normalized, kind)}
</body>
</html>`;
}

function buildPreviewDocument(userSource, opts = {}) {
  const stripped = removeCspMetaTags(String(userSource || ''));
  if (stripped.includes(JSX_TEMPLATE_BEGIN)) {
    let out = stripped;
    if (opts.baseHref && !/<base\b/i.test(out)) out = injectIntoHtml(out, baseTag(opts.baseHref).trim(), 'head-start');
    if (opts.interactive !== false && !out.includes(OVERLAY_MARKER)) {
      out = injectIntoHtml(out, `${OVERLAY_MARKER}<script>${OVERLAY_SCRIPT}</script>`, 'body-end');
    }
    return out;
  }
  const classified = classifyRenderableSource(stripped, opts.path);
  const kind = classified === 'unknown' && !opts.path ? 'jsx' : classified;
  if (kind === 'unknown') throw new Error(`Unsupported preview file type: ${opts.path || 'unknown'}`);
  if (kind === 'html') {
    let html = stripped;
    if (opts.baseHref && !/<base\b/i.test(html)) html = injectIntoHtml(html, baseTag(opts.baseHref).trim(), 'head-start');
    if (!html.includes(PREVIEW_VIEWPORT_MARKER)) {
      const vp = `${PREVIEW_VIEWPORT_MARKER}<style data-open-codesign="preview-viewport">*,*::before,*::after{box-sizing:border-box;}html,body{max-width:100%;}</style>`;
      html = injectIntoHtml(html, vp, 'head-end');
    }
    if (needsJsxRuntimeInHtml(html) && !html.includes(JSX_RUNTIME_MARKER)) {
      html = injectIntoHtml(html, `${JSX_RUNTIME_MARKER}\n${vendorStackScripts(true)}`, 'body-start');
    }
    if (!html.includes('codesign:tweaks:update')) {
      html = injectIntoHtml(html, `<script>${TWEAKS_BRIDGE_LISTENER}</script>`, 'body-end');
    }
    if (opts.interactive !== false && !html.includes(OVERLAY_MARKER)) {
      html = injectIntoHtml(html, `${OVERLAY_MARKER}<script>${OVERLAY_SCRIPT}</script>`, 'body-end');
    }
    return html;
  }
  return wrapJsxAsPreviewDocument(stripped, { kind, baseHref: opts.baseHref, interactive: opts.interactive });
}

function buildStandaloneDocument(userSource, opts = {}) {
  const stripped = removeCspMetaTags(String(userSource || ''));
  const classified = classifyRenderableSource(stripped, opts.path);
  const kind = classified === 'unknown' && !opts.path ? 'jsx' : classified;
  if (kind === 'html') {
    let html = stripped;
    if (needsJsxRuntimeInHtml(html) && !html.includes(STANDALONE_RUNTIME_MARKER)) {
      html = injectIntoHtml(html, `${STANDALONE_RUNTIME_MARKER}\n${vendorStackScripts(true)}`, 'body-start');
    }
    return html;
  }
  return wrapJsxAsStandaloneDocument(stripped, { kind, baseHref: opts.baseHref });
}

module.exports = {
  VENDOR_DIR,
  classifyRenderableSource,
  isRenderablePath,
  findArtifactSourceReference,
  bindEditmodeTokensToRuntime,
  buildPreviewDocument,
  buildStandaloneDocument,
};
