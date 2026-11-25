// Runs inside the page that page_audit opens (see view-tools.cjs): measures what a person would see as a
// visual defect and returns a short list. __FITS__ is replaced by true when the whole view must fit the window.
const FITS = __FITS__;
const W = innerWidth, H = innerHeight, out = [];
const cs = (el) => getComputedStyle(el);
const shown = (el) => {
  for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const s = cs(e); if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity < 0.05) return false; }
  const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1;
};
const name = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '');
const say = (el) => { const t = (el.textContent || '').replace(/\s+/g, ' ').trim(); return name(el) + (t ? ' "' + (t.length > 28 ? t.slice(0, 27) + '…' : t) + '"' : ''); };
const rgb = (v) => { const m = /rgba?\(([^)]+)\)/.exec(v || ''); if (!m) return null; const p = m[1].split(/[,\/ ]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
const lum = (c) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
const hex = (c) => '#' + [c.r, c.g, c.b].map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
const all = [...document.querySelectorAll('body *')].filter((el) => !/^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(el.tagName));
const texts = all.filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1) && shown(el)).slice(0, 160);
for (const el of texts) {
  const r = el.getBoundingClientRect(), s = cs(el);
  const over = Math.max(-r.left, r.right - W, -r.top, FITS ? r.bottom - H : 0);
  if (over > 3) out.push('outside the window by ' + Math.round(over) + ' px: ' + say(el));
  if (s.overflow !== 'visible' && (el.scrollWidth > el.clientWidth + 3 || el.scrollHeight > el.clientHeight + 6)) out.push('text cut off inside its own box (needs ' + el.scrollWidth + '×' + el.scrollHeight + ', has ' + el.clientWidth + '×' + el.clientHeight + '): ' + say(el));
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const ps = cs(p);
    if (ps.overflow === 'visible' && ps.overflowX === 'visible' && ps.overflowY === 'visible') continue;
    const pr = p.getBoundingClientRect();
    const cut = Math.max(pr.left - r.left, r.right - pr.right, pr.top - r.top, r.bottom - pr.bottom);
    if (cut > 3) { out.push('cut off by ' + name(p) + ' (' + Math.round(cut) + ' px hidden): ' + say(el)); break; }
  }
  const k = el.offsetHeight ? r.height / el.offsetHeight : 1;
  const size = parseFloat(s.fontSize) * (k > 0.05 && k < 20 ? k : 1);
  if (size < 11) out.push('text only ' + size.toFixed(1) + ' px high on screen: ' + say(el));
  const fg = rgb(s.color);
  let bg = null, picture = false;
  for (let p = el; p; p = p.parentElement) {
    const ps = cs(p);
    if (ps.backgroundImage && ps.backgroundImage !== 'none') { picture = true; break; }
    const c = rgb(ps.backgroundColor);
    if (c && c.a > 0.6) { bg = c; break; }
  }
  if (!bg && !picture) bg = { r: 255, g: 255, b: 255, a: 1 };
  if (fg && bg && fg.a > 0.6) {
    const a = lum(fg), b = lum(bg), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const large = size >= 24 || (size >= 18.6 && +s.fontWeight >= 700);
    if (ratio < (large ? 3 : 4.5)) out.push('contrast ' + ratio.toFixed(1) + ':1 (needs ' + (large ? '3' : '4.5') + '): ' + say(el) + ' ' + hex(fg) + ' on ' + hex(bg));
  }
}
const boxes = texts.slice(0, 70).map((el) => ({ el, r: el.getBoundingClientRect() }));
let overlaps = 0;
for (let i = 0; i < boxes.length && overlaps < 4; i++) for (let j = i + 1; j < boxes.length && overlaps < 4; j++) {
  const a = boxes[i], b = boxes[j];
  if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
  const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
  if (w <= 2 || h <= 2) continue;
  if (w * h > 0.3 * Math.min(a.r.width * a.r.height, b.r.width * b.r.height)) { overlaps++; out.push('texts overlap: ' + say(a.el) + ' and ' + say(b.el)); }
}
const media = all.filter((el) => /^(IMG|CANVAS|SVG|VIDEO)$/i.test(el.tagName) && shown(el));
for (const img of document.images) {
  if (!shown(img)) continue;
  const src = (img.getAttribute('src') || '').split('/').pop();
  if (img.complete && img.naturalWidth === 0) { out.push('picture does not load: ' + src); continue; }
  const r = img.getBoundingClientRect(), fit = cs(img).objectFit;
  if (img.naturalWidth && (fit === 'fill' || !fit) && Math.abs(r.width / r.height - img.naturalWidth / img.naturalHeight) / (img.naturalWidth / img.naturalHeight) > 0.03) out.push('picture stretched out of proportion: ' + src);
}
const de = document.documentElement;
if (de.scrollWidth > W + 3) out.push('the page scrolls sideways (' + de.scrollWidth + ' px wide in a ' + W + ' px window)');
if (FITS && de.scrollHeight > H + 3) out.push('the page is taller than the window (' + de.scrollHeight + ' px in ' + H + ' px) although it should fit');
if (!texts.length && !media.length) out.push('nothing visible on this view');
const slopRe = /\b(lorem ipsum|dolor sit amet|title here|your headline|acme corp|coming soon placeholder)\b/i;
for (const el of texts) {
  const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
  if (slopRe.test(txt)) { out.push('placeholder copy found: ' + say(el)); break; }
}
const words = texts.reduce((n, el) => n + [...el.childNodes].filter((x) => x.nodeType === 3).map((x) => x.textContent.trim()).join(' ').split(/\s+/).filter(Boolean).length, 0);
return { texts: texts.length, words, media: media.length, issues: [...new Set(out)].slice(0, 14), more: Math.max(0, new Set(out).size - 14) };
