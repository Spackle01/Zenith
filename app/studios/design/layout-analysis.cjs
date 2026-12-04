'use strict';
/**
 * Layout & Accessibility analysis engine.
 * Exact port of apps/desktop/src/main/layout-samples.ts & layout-analysis.ts.
 */

const PHONE_VIEWPORT = { width: 390, height: 844 };
const OVERFLOW_TOLERANCE_PX = 1;
const MIN_CONTRAST_RATIO = 4.5;
const MIN_LARGE_TEXT_CONTRAST_RATIO = 3;
const MIN_TARGET_SIZE_PX = 24;

const formatPx = (v) => `${Math.round(v).toLocaleString('en-US')} px`;

function compositeOver(top, base) {
  const [r, g, b, a] = top;
  return [r * a + base[0] * (1 - a), g * a + base[1] * (1 - a), b * a + base[2] * (1 - a)];
}

function relativeLuminance([r, g, b]) {
  const lin = (c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(first, second) {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function toHex([r, g, b]) {
  const part = (c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

function measureTextContrast(group) {
  let backdrop = [255, 255, 255];
  const layers = Array.isArray(group.layers) ? group.layers : [];
  for (let i = layers.length - 1; i >= 0; i--) {
    if (layers[i]) backdrop = compositeOver(layers[i], backdrop);
  }
  const text = compositeOver(group.foreground, backdrop);
  return { ratio: contrastRatio(text, backdrop), text, backdrop };
}

function analyzeLayoutSamples(samples) {
  const issues = [];
  if (!samples) return issues;
  const vw = samples.viewportWidth || 1280;
  const dw = samples.documentWidth || vw;

  // 1. Horizontal overflow
  if (!samples.rootClipsX && dw - vw > OVERFLOW_TOLERANCE_PX) {
    if (!samples.overflowing || !samples.overflowing.length) {
      issues.push({
        check: 'horizontal-overflow',
        viewportWidth: vw,
        selector: 'html',
        message: `Page is ${formatPx(dw)} wide at a ${formatPx(vw)} viewport, causing horizontal scroll.`,
        measured: dw,
        limit: vw,
      });
    } else {
      for (const el of samples.overflowing) {
        issues.push({
          check: 'horizontal-overflow',
          viewportWidth: vw,
          selector: el.selector,
          message: `${el.selector} reaches ${formatPx(el.right)}, past the ${formatPx(vw)} viewport edge.`,
          measured: el.right,
          limit: vw,
        });
      }
    }
  }

  // 2. Clipped text
  for (const t of samples.clipped || []) {
    issues.push({
      check: 'clipped-text',
      viewportWidth: vw,
      selector: t.selector,
      message: `${t.selector} clips its text on the ${t.side} edge (${formatPx(t.textEdge)} vs box ${formatPx(t.boxEdge)}).`,
      measured: t.textEdge,
      limit: t.boxEdge,
    });
  }

  // 3. Low contrast (WCAG AA)
  const failingContrast = (samples.textGroups || [])
    .map((group) => ({ group, ...measureTextContrast(group) }))
    .filter(({ group, ratio }) => ratio < (group.large ? MIN_LARGE_TEXT_CONTRAST_RATIO : MIN_CONTRAST_RATIO))
    .sort((a, b) => a.ratio - b.ratio);
  for (const { group, ratio, text, backdrop } of failingContrast) {
    const needed = group.large ? MIN_LARGE_TEXT_CONTRAST_RATIO : MIN_CONTRAST_RATIO;
    const shown = Math.floor(ratio * 100) / 100;
    const shared = group.count > 1 ? ` (${group.count} elements)` : '';
    issues.push({
      check: 'low-contrast',
      viewportWidth: vw,
      selector: group.selector,
      message: `${group.selector} has low contrast: ${shown}:1 for ${toHex(text)} on ${toHex(backdrop)} (needs ${needed}:1)${shared}.`,
      measured: shown,
      limit: needed,
    });
  }

  // 4. Small tap targets
  for (const target of samples.smallTargets || []) {
    issues.push({
      check: 'small-target',
      viewportWidth: vw,
      selector: target.selector,
      message: `${target.selector} is ${target.width}×${target.height}px (tap target should be at least ${MIN_TARGET_SIZE_PX}×${MIN_TARGET_SIZE_PX}px).`,
      measured: Math.min(target.width, target.height),
      limit: MIN_TARGET_SIZE_PX,
    });
  }

  // 5. Unnamed interactive controls
  for (const ctrl of samples.unnamedControls || []) {
    issues.push({
      check: 'missing-name',
      viewportWidth: vw,
      selector: ctrl.selector,
      message: `${ctrl.selector} (${ctrl.kind}) has no accessible name (no text, aria-label, label, or title).`,
    });
  }

  return issues;
}

function selectIssues(issues, max = 20) {
  if (!Array.isArray(issues) || issues.length <= max) return issues || [];
  const queues = new Map();
  for (const issue of issues) {
    const q = queues.get(issue.check) || [];
    q.push(issue);
    queues.set(issue.check, q);
  }
  const picked = new Set();
  while (picked.size < max) {
    let added = false;
    for (const q of queues.values()) {
      const next = q.shift();
      if (next) { picked.add(next); added = true; }
      if (picked.size === max) break;
    }
    if (!added) break;
  }
  return issues.filter((i) => picked.has(i));
}

// Browser-side measurement function serialized into Electron's executeJavaScript
function buildLayoutProbeScript(checks = { overflow: true, clipped: true, contrast: true, targets: true, names: true }) {
  return `(() => {
    const checks = ${JSON.stringify(checks)};
    const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    const dw = Math.max(document.documentElement.scrollWidth || 0, document.body ? document.body.scrollWidth : 0);
    const rootStyle = getComputedStyle(document.documentElement);
    const bodyStyle = document.body ? getComputedStyle(document.body) : null;
    const rootClipsX = rootStyle.overflowX === 'hidden' || rootStyle.overflowX === 'clip'
      || (bodyStyle && (bodyStyle.overflowX === 'hidden' || bodyStyle.overflowX === 'clip'));

    function selFor(el) {
      if (!el || el.nodeType !== 1) return 'html';
      if (el.id) return '#' + el.id;
      const tag = el.tagName.toLowerCase();
      const cls = typeof el.className === 'string'
        ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2).join('.')
        : '';
      return cls ? tag + '.' + cls : tag;
    }

    function parseRgba(str) {
      if (!str || str === 'transparent') return [0, 0, 0, 0];
      const m = str.match(/rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:[,/\\s]+([\\d.]+))?\\s*\\)/i);
      if (!m) return null;
      return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    }

    const overflowing = [];
    const clipped = [];
    const textGroupMap = new Map();
    const smallTargets = [];
    const unnamedControls = [];
    const all = document.querySelectorAll('*');
    const limit = Math.min(all.length, 2500);

    for (let i = 0; i < limit; i++) {
      const el = all[i];
      if (!el || el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'LINK' || el.tagName === 'META') continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

      if (checks.overflow && !rootClipsX && overflowing.length < 3 && rect.right > vw + 1.5 && el !== document.documentElement && el !== document.body) {
        overflowing.push({ selector: selFor(el), right: Math.round(rect.right) });
      }

      if (checks.clipped && clipped.length < 5 && (cs.overflowX === 'hidden' || cs.overflowY === 'hidden')) {
        if (el.scrollWidth > el.clientWidth + 3 && el.innerText && el.innerText.trim()) {
          clipped.push({ selector: selFor(el), side: 'right', textEdge: Math.round(rect.left + el.scrollWidth), boxEdge: Math.round(rect.right) });
        }
      }

      if (checks.contrast && textGroupMap.size < 120) {
        let hasDirectText = false;
        for (let c = 0; c < el.childNodes.length; c++) {
          if (el.childNodes[c].nodeType === 3 && el.childNodes[c].textContent.trim().length > 0) { hasDirectText = true; break; }
        }
        if (hasDirectText && Number(cs.opacity) >= 0.99) {
          const fg = parseRgba(cs.color);
          if (fg && fg[3] > 0.1) {
            const layers = [];
            let cur = el, skipGrad = false;
            while (cur && cur.nodeType === 1) {
              const s = getComputedStyle(cur);
              if (s.backgroundImage && s.backgroundImage !== 'none') { skipGrad = true; break; }
              const bg = parseRgba(s.backgroundColor);
              if (bg && bg[3] > 0.01) {
                layers.push(bg);
                if (bg[3] >= 0.99) break;
              }
              cur = cur.parentElement;
            }
            if (!skipGrad) {
              const fs = parseFloat(cs.fontSize) || 16;
              const fw = parseInt(cs.fontWeight, 10) || 400;
              const large = fs >= 24 || (fs >= 18.66 && fw >= 700);
              const key = fg.join(',') + '|' + layers.map((l) => l.join(',')).join(';') + '|' + (large ? 'L' : 'N');
              const existing = textGroupMap.get(key);
              if (existing) existing.count++;
              else textGroupMap.set(key, { selector: selFor(el), count: 1, foreground: fg, layers, large });
            }
          }
        }
      }

      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute('role') || '';
      const isControl = tag === 'button' || tag === 'a' || tag === 'input' || tag === 'select' || tag === 'textarea' || role === 'button' || role === 'link';
      if (isControl) {
        if (checks.targets && smallTargets.length < 5 && (rect.width < 24 || rect.height < 24)) {
          smallTargets.push({ selector: selFor(el), width: Math.round(rect.width), height: Math.round(rect.height) });
        }
        if (checks.names && unnamedControls.length < 5) {
          const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || el.innerText || '').trim();
          const hasLabelledBy = Boolean(el.getAttribute('aria-labelledby'));
          const hasForLabel = Boolean(el.id && document.querySelector('label[for="' + el.id.replace(/"/g, '\\\\"') + '"]'));
          if (!label && !hasLabelledBy && !hasForLabel && !(tag === 'input' && el.type === 'hidden')) {
            unnamedControls.push({ selector: selFor(el), kind: role ? tag + '[role=' + role + ']' : tag });
          }
        }
      }
    }

    return {
      viewportWidth: vw,
      documentWidth: dw,
      rootClipsX,
      overflowing,
      clipped,
      textGroups: Array.from(textGroupMap.values()),
      smallTargets,
      unnamedControls,
    };
  })()`;
}

module.exports = {
  PHONE_VIEWPORT,
  analyzeLayoutSamples,
  selectIssues,
  measureTextContrast,
  buildLayoutProbeScript,
};
