'use strict';
// Marked chart pictures for the agents, as SVG (pure). The harness turns the SVG into a PNG with vision.prepare and
// attaches it to the agent's next round. Zones blue-violet, FVGs yellow, levels dashed, ids drawn on; a candidate's
// entry, stop and target as lines. Candles only: the picture is for shape, the brief is for numbers.

const chart = require('./chart.cjs');

const W = 1200, H = 640, PAD = { l: 10, r: 78, t: 30, b: 26 };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const VIEWS = {
  context: { tf: 240, bars: 180, title: '4h, about 120 days' },
  today: { tf: 15, bars: 130, title: '15m, the last two sessions' },
  entry: { tf: 5, bars: 90, title: '5m, the last 90 bars' },
};

function svg({ instrument, bars5, view = 'today', brief = null, candidate = null }) {
  const v = VIEWS[view] || VIEWS.today;
  const src = v.tf === 5 ? bars5 : chart.resample(bars5, v.tf);
  const bars = src.slice(-v.bars);
  if (bars.length < 5) return null;
  let lo = Math.min(...bars.map((b) => b.l)), hi = Math.max(...bars.map((b) => b.h));
  const m = (hi - lo) * 0.06 || 1; lo -= m; hi += m;
  const x0 = PAD.l, x1 = W - PAD.r, y0 = PAD.t, y1 = H - PAD.b;
  const cw = (x1 - x0) / bars.length, X = (i) => x0 + i * cw + cw / 2, Y = (p) => y1 - ((p - lo) / (hi - lo)) * (y1 - y0);
  const vis = (a, b) => b >= lo && a <= hi;
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Segoe UI, Arial, sans-serif">`, `<rect width="${W}" height="${H}" fill="#0b0b0f"/>`];
  // Price grid
  const step = chart.niceStep((hi - lo) / 8);
  for (let p = Math.ceil(lo / step) * step; p <= hi; p += step) {
    out.push(`<line x1="${x0}" x2="${x1}" y1="${Y(p).toFixed(1)}" y2="${Y(p).toFixed(1)}" stroke="#1d1d26" stroke-width="1"/>`);
    out.push(`<text x="${x1 + 6}" y="${(Y(p) + 4).toFixed(1)}" fill="#6b6b7a" font-size="12">${esc(Number(p.toFixed(6)))}</text>`);
  }
  if (brief && brief.ok) {
    for (const z of brief.zones) {
      if (!vis(z.lo, z.hi)) continue;
      const ya = Y(Math.min(hi, z.hi)), yb = Y(Math.max(lo, z.lo));
      out.push(`<rect x="${x0}" y="${ya.toFixed(1)}" width="${x1 - x0}" height="${Math.max(2, yb - ya).toFixed(1)}" fill="#6d5dfc" fill-opacity="0.22"/>`);
      out.push(`<text x="${x0 + 6}" y="${(ya + 13).toFixed(1)}" fill="#a99dff" font-size="13" font-weight="600">${esc(z.id)}</text>`);
    }
    for (const g of brief.fvgs) {
      if (!vis(g.lo, g.hi)) continue;
      const ya = Y(Math.min(hi, g.hi)), yb = Y(Math.max(lo, g.lo));
      out.push(`<rect x="${x0 + (x1 - x0) * 0.55}" y="${ya.toFixed(1)}" width="${(x1 - x0) * 0.45}" height="${Math.max(2, yb - ya).toFixed(1)}" fill="#f5c542" fill-opacity="0.16"/>`);
      out.push(`<text x="${x1 - 40}" y="${(ya + 12).toFixed(1)}" fill="#f5c542" font-size="12">${esc(g.id)}</text>`);
    }
    for (const r of brief.levels) {
      if (r.p < lo || r.p > hi) continue;
      out.push(`<line x1="${x0}" x2="${x1}" y1="${Y(r.p).toFixed(1)}" y2="${Y(r.p).toFixed(1)}" stroke="#8a8a99" stroke-dasharray="4 5" stroke-width="1"/>`);
      out.push(`<text x="${x1 - 110}" y="${(Y(r.p) - 4).toFixed(1)}" fill="#8a8a99" font-size="11">${esc(r.id)} ${esc(r.kind)}</text>`);
    }
  }
  bars.forEach((b, i) => {
    const up = b.c >= b.o, col = up ? '#3ecf8e' : '#f06b6b', bw = Math.max(1, cw * 0.62);
    out.push(`<line x1="${X(i).toFixed(1)}" x2="${X(i).toFixed(1)}" y1="${Y(b.h).toFixed(1)}" y2="${Y(b.l).toFixed(1)}" stroke="${col}" stroke-width="1"/>`);
    const top = Y(Math.max(b.o, b.c)), bot = Y(Math.min(b.o, b.c));
    out.push(`<rect x="${(X(i) - bw / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, bot - top).toFixed(1)}" fill="${col}"/>`);
  });
  if (candidate) {
    for (const [k, p, col] of [['entry', candidate.entry, '#e8e8f0'], ['stop', candidate.stop, '#f06b6b'], ['target', candidate.target, '#3ecf8e']]) {
      if (!(p >= lo && p <= hi)) continue;
      out.push(`<line x1="${x0 + (x1 - x0) * 0.7}" x2="${x1}" y1="${Y(p).toFixed(1)}" y2="${Y(p).toFixed(1)}" stroke="${col}" stroke-width="1.5"/>`);
      out.push(`<text x="${x0 + (x1 - x0) * 0.7}" y="${(Y(p) - 4).toFixed(1)}" fill="${col}" font-size="12">${k}</text>`);
    }
  }
  const t0 = new Date(bars[0].t).toISOString().slice(0, 16).replace('T', ' '), t1 = new Date(bars[bars.length - 1].t).toISOString().slice(0, 16).replace('T', ' ');
  out.push(`<text x="${x0 + 4}" y="20" fill="#d8d8e4" font-size="15" font-weight="600">${esc(instrument)} · ${esc(v.title)}</text>`);
  out.push(`<text x="${x0 + 4}" y="${H - 8}" fill="#6b6b7a" font-size="12">${esc(t0)}Z → ${esc(t1)}Z · zones blue-violet, FVGs yellow, levels dashed</text>`);
  out.push('</svg>');
  return out.join('');
}

module.exports = { svg, VIEWS };
