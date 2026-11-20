'use strict';

// The small helpers that the scripts of the windows (the brain, the news column, the note window, settings, the loading mark) each wrote out for themselves.
// Loaded before them: window.ZDOM.
window.ZDOM = (() => {
  const SVG = 'http://www.w3.org/2000/svg';
  // An element with a class and a text (set as text, never as markup).
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  // An SVG element with its attributes.
  const svg = (tag, attrs) => { const e = document.createElementNS(SVG, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  // A JSON value kept in this window's local storage; a missing, damaged or blocked store gives the fallback.
  const readJson = (key, fallback) => { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v == null ? fallback : v; } catch (e) { return fallback; } };
  const writeJson = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage blocked or full */ } };
  // The address under which the program serves a file of the workspace to a window (main.cjs, the zenith: protocol).
  const fileUrl = (p) => 'zenith://local/?p=' + encodeURIComponent(p);
  return { el, svg, readJson, writeJson, fileUrl };
})();
