(() => {
  'use strict';
  // Trader price chart. TradingView Lightweight Charts draws it (vendored in renderer/vendor, Apache-2.0,
  // see THIRD_PARTY_NOTICES.md); this file only feeds it. Kept quiet on purpose: one smooth (curved) line with a
  // soft fading fill, green when the price is above the day's first open and red below it, a pulse on the last
  // price; the working orders as faint dotted price lines, fills as small arrows, the New York window as a faint
  // band. No grid, no volume: the header above the chart carries the numbers, and onQuote tells it what to show.
  // In a rules replay an overlay behind the line draws the rules engine's view: the FVGs as green and red blocks
  // from their first candle until filled, the zone a setup used as one soft band, the other zones barely there,
  // and the prior day's POC / high / low as hairlines. It never rescales the price axis.
  // Prices arrive in ticks and are turned into prices here. The library loads the first time a chart is made.
  const LIB = 'vendor/lightweight-charts.standalone.production.js';
  const berlin = (opts) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', ...opts });
  const fmtHM = berlin({ hour: '2-digit', minute: '2-digit' });
  const fmtDay = berlin({ day: '2-digit', month: 'short' });
  const fmtFull = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const sec = (ns) => Math.floor(Number(ns) / 1e9);

  let libPromise = null;
  function loadLib() {
    if (window.LightweightCharts) return Promise.resolve(window.LightweightCharts);
    if (!libPromise) {
      libPromise = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = LIB;
        s.async = true;
        s.onload = () => (window.LightweightCharts ? resolve(window.LightweightCharts) : reject(new Error('Chart library did not start.')));
        s.onerror = () => { libPromise = null; reject(new Error('Chart library could not be loaded.')); };
        document.head.appendChild(s);
      });
    }
    return libPromise;
  }

  function alpha(col, a) {
    const s = String(col || '').trim();
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
    if (hex) {
      let h = hex[1];
      if (h.length === 3) h = [...h].map((x) => x + x).join('');
      const n = parseInt(h, 16);
      return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
    }
    const rgb = /^rgba?\(([^)]+)\)$/i.exec(s);
    if (rgb) { const [r, g, b] = rgb[1].split(/[\s,/]+/); return `rgba(${r}, ${g}, ${b}, ${a})`; }
    return s;
  }

  function colors(node) {
    const cs = getComputedStyle(node);
    const v = (name, fb) => (cs.getPropertyValue(name) || '').trim() || fb;
    const c = {
      fg3: v('--fg-3', '#707070'), fg4: v('--fg-4', '#3f3f3f'),
      up: v('--tr-up', '#22ab94'), down: v('--tr-down', '#f23645'), accent: v('--cmd', '#79adff'),
      sans: v('--f-sans', 'sans-serif'),
    };
    c.cross = alpha(c.fg3, 0.3);
    c.axis = alpha(c.fg3, 0.85);
    return c;
  }

  const div = (cls, parent) => { const n = document.createElement('div'); n.className = cls; parent.appendChild(n); return n; };

  const LEVEL_NAMES = { prev_day_poc: 'PD POC', prev_day_high: 'PD high', prev_day_low: 'PD low' };

  // A series primitive (Lightweight Charts v5) that paints the overlay below the area line.
  function overlay(get) {
    let chartApi = null, seriesApi = null, request = null;
    const paint = (target) => target.useBitmapCoordinateSpace((scope) => {
      if (!chartApi || !seriesApi) return;
      const { context: g, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr } = scope;
      const d = get();
      if (!d || !d.ready) return;
      const W = bitmapSize.width;
      const y = (ticks) => { const v = seriesApi.priceToCoordinate(Number(ticks) * d.tickSize); return v == null ? null : v * vr; };
      const x = (ns) => { const l = d.logical(ns); if (l == null) return null; const v = chartApi.timeScale().logicalToCoordinate(l - 0.5); return v == null ? null : v * hr; };
      const band = (lo, hi) => { const a = y(hi + 0.5), b = y(lo - 0.5); return a == null || b == null ? null : [Math.min(a, b), Math.max(1, Math.abs(b - a))]; };
      const H = bitmapSize.height, lh = 12 * vr;
      const labels = []; // [priority, text, top, color]; placed after the fills, without overlaps
      g.save();
      // zones: the one a setup used is a soft accent band with its name; the rest are barely there, unlabeled
      for (const z of d.zones) {
        const r = band(z.low, z.high);
        if (!r || r[0] > H || r[0] + r[1] < 0) continue;
        const hot = d.hot.has(z.id);
        g.fillStyle = alpha(hot ? d.c.accent : d.c.fg3, hot ? 0.13 : 0.035);
        g.fillRect(0, r[0], W, r[1]);
        if (hot) labels.push([0, z.id, r[0] + 1 * vr, alpha(d.c.accent, 0.9)]);
      }
      // FVGs: green and red blocks with soft corners, stronger while open
      const rad = 3 * hr;
      for (const f of d.fvgs) {
        const r = band(f.low, f.high);
        if (!r) continue;
        const x1 = x(f.start), x2 = f.filled_at ? x(f.filled_at) : W;
        if (x1 == null || x2 == null || x2 <= 0) continue;
        const left = Math.max(0, x1), width = Math.max(1, x2 - left);
        const col = String(f.dir).toLowerCase() === 'bear' ? d.c.down : d.c.up;
        g.fillStyle = alpha(col, f.status === 'open' ? 0.16 : 0.07);
        g.beginPath();
        if (g.roundRect) g.roundRect(left, r[0], width, r[1], Math.min(rad, r[1] / 2, width / 2)); else g.rect(left, r[0], width, r[1]);
        g.fill();
      }
      // the prior day's POC / high / low as hairlines; round numbers stay off the chart
      g.lineWidth = Math.max(1, Math.round(hr));
      g.setLineDash([1 * hr, 4 * hr]);
      for (const lv of d.levels) {
        const named = LEVEL_NAMES[lv.kind];
        if (!named) continue;
        const v = y(lv.price);
        if (v == null || v < 0 || v > H) continue;
        g.strokeStyle = alpha(d.c.fg3, 0.45);
        g.beginPath(); g.moveTo(0, Math.round(v) + 0.5); g.lineTo(W, Math.round(v) + 0.5); g.stroke();
        labels.push([1, named, v - lh - 1 * vr, alpha(d.c.fg3, 0.7)]);
      }
      g.setLineDash([]);
      // Labels sit in the empty strip left of the day; the TradingView mark owns its bottom corner.
      g.font = `500 ${Math.round(10 * vr)}px ${d.c.sans}`;
      g.textBaseline = 'top';
      const taken = [];
      labels.sort((a, b) => a[0] - b[0]);
      for (const [, text, top, col] of labels) {
        if (top < 0 || top + lh > H || taken.some((t) => Math.abs(t - top) < lh)) continue;
        taken.push(top);
        g.fillStyle = col;
        g.fillText(text, (top + lh > H - 30 * vr ? 46 : 6) * hr, top);
      }
      g.restore();
    });
    const renderer = { draw: () => {}, drawBackground: paint };
    const view = { zOrder: () => 'bottom', renderer: () => renderer };
    return {
      attached(p) { chartApi = p.chart; seriesApi = p.series; request = p.requestUpdate; },
      detached() { chartApi = null; seriesApi = null; request = null; },
      updateAllViews() {},
      paneViews() { return [view]; },
      refresh() { if (request) request(); },
    };
  }

  function create(container, opts = {}) {
    const onQuote = typeof opts.onQuote === 'function' ? opts.onQuote : () => {};
    const band = div('trc-band', container);
    const host = div('trc-host', container);
    const bandLabel = div('trc-band-label', container);
    const emptyEl = div('trc-empty', container);
    band.hidden = true; bandLabel.hidden = true;
    bandLabel.textContent = 'New York';

    let bars = [], orders = [], fills = [], win = null, meta = { tickSize: 0.25, decimals: 2 };
    let feat = null, over = null;
    let empty = 'Start a replay to see the chart.';
    let L = null, chart = null, area = null, markers = null, c = colors(container);
    let lines = [], linesKey = '', marked = -1, hover = null, tone = '';
    const barTimes = new Set();
    const price = (t) => Number(t) * meta.tickSize;
    const toPoint = (b) => ({ time: sec(b.start), value: price(b.close) });

    loadLib().then((lib) => { L = lib; init(); }).catch((e) => { empty = String((e && e.message) || e); showEmpty(); });

    function chartOptions() {
      return {
        layout: { background: { type: 'solid', color: 'rgba(0, 0, 0, 0)' }, textColor: c.axis, fontFamily: c.sans, fontSize: 11, attributionLogo: true },
        grid: { vertLines: { visible: false }, horzLines: { visible: false } },
        rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.14, bottom: 0.06 } },
        timeScale: {
          borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 4, barSpacing: 6, minBarSpacing: 1,
          tickMarkFormatter: (t, type) => (type < 3 ? fmtDay : fmtHM).format(new Date(Number(t) * 1000)),
        },
        crosshair: {
          mode: L.CrosshairMode.Magnet,
          vertLine: { color: c.cross, width: 1, style: L.LineStyle.Solid, labelBackgroundColor: c.fg4 },
          horzLine: { visible: false, labelVisible: false },
        },
        localization: {
          timeFormatter: (t) => fmtFull.format(new Date(Number(t) * 1000)),
          priceFormatter: (p) => new Intl.NumberFormat('en-US', { minimumFractionDigits: meta.decimals, maximumFractionDigits: meta.decimals }).format(p),
        },
        handleScale: { axisPressedMouseMove: { time: true, price: false } },
      };
    }
    const areaOptions = () => {
      const col = tone === 'down' ? c.down : c.up;
      return {
        lineColor: col, lineWidth: 2, lineType: L.LineType.Curved, topColor: alpha(col, 0.2), bottomColor: alpha(col, 0),
        crosshairMarkerRadius: 3.5, crosshairMarkerBorderWidth: 0, crosshairMarkerBackgroundColor: col,
        lastPriceAnimation: L.LastPriceAnimationMode.OnDataUpdate,
        priceLineVisible: false, lastValueVisible: true,
        priceFormat: { type: 'price', precision: meta.decimals, minMove: meta.tickSize },
        // keep the working stop and target on screen, not only the line
        autoscaleInfoProvider: (base) => {
          const r = base();
          if (!r || !r.priceRange || !orders.length) return r;
          for (const o of orders) {
            const p = price(o.price);
            r.priceRange.minValue = Math.min(r.priceRange.minValue, p);
            r.priceRange.maxValue = Math.max(r.priceRange.maxValue, p);
          }
          return r;
        },
      };
    };

    function init() {
      chart = L.createChart(host, { autoSize: true, ...chartOptions() });
      area = chart.addSeries(L.AreaSeries, areaOptions());
      markers = L.createSeriesMarkers(area, []);
      over = overlay(overlayData);
      area.attachPrimitive(over);
      chart.subscribeCrosshairMove((p) => {
        hover = p && p.time != null ? bars.find((x) => sec(x.start) === p.time) || null : null;
        quote();
      });
      chart.timeScale().subscribeVisibleLogicalRangeChange(placeBand);
      chart.timeScale().subscribeSizeChange(() => { fit(); placeBand(); });
      new MutationObserver(retheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', retheme);
      renderAll(true);
    }

    function retheme() {
      if (!chart) return;
      c = colors(container);
      chart.applyOptions(chartOptions());
      area.applyOptions(areaOptions());
      linesKey = '';
      renderAll(true); // applying the options resets the zoom, so fit the day again
    }

    // green while the price is at or above the day's first open, red below it
    function retone() {
      const first = bars[0], last = bars[bars.length - 1];
      const next = first && last && last.close < first.open ? 'down' : 'up';
      if (next === tone) return;
      tone = next;
      if (area) area.applyOptions(areaOptions());
    }

    function quote() {
      onQuote({ first: bars[0] || null, last: bars[bars.length - 1] || null, hover, meta });
    }

    function showEmpty() {
      emptyEl.textContent = empty;
      emptyEl.hidden = bars.length > 0 && Boolean(chart);
    }

    function renderAll(scroll) {
      showEmpty();
      retone();
      quote();
      if (!chart) return;
      area.setData(bars.map(toPoint));
      barTimes.clear();
      for (const b of bars) barTimes.add(sec(b.start));
      if (scroll) fit();
      marked = -1;
      renderLines();
      renderMarkers();
      placeBand();
    }

    function renderLines() {
      if (!chart) return;
      const key = JSON.stringify(orders);
      if (key === linesKey) return;
      linesKey = key;
      for (const l of lines) area.removePriceLine(l);
      lines = orders.map((o) => {
        const col = o.leg === 'stop' ? c.down : o.leg === 'target' ? c.up : c.accent;
        return area.createPriceLine({
          price: price(o.price), color: alpha(col, 0.75), axisLabelColor: col, axisLabelTextColor: '#ffffff',
          lineWidth: 1, lineStyle: L.LineStyle.SparseDotted, axisLabelVisible: true,
          title: o.leg === 'stop' ? 'Stop' : o.leg === 'target' ? 'Target' : 'Entry',
        });
      });
    }

    // Fractional bar index of a time: bar i spans [i - 0.5, i + 0.5) in the chart's logical units shifted by 0.5,
    // so a box drawn from logical(start) - 0.5 starts at the left edge of its bar. Outside the bars it extrapolates.
    function logicalOf(ns) {
      const n = bars.length;
      if (!n) return null;
      const t = Number(ns), s0 = Number(bars[0].start), dur = Math.max(1, Number(bars[0].end) - s0);
      if (t <= s0) return (t - s0) / dur;
      const last = bars[n - 1];
      if (t >= Number(last.start)) return n - 1 + (t - Number(last.start)) / Math.max(1, Number(last.end) - Number(last.start));
      let lo = 0, hi = n - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (Number(bars[mid].start) <= t) lo = mid; else hi = mid - 1; }
      return lo + (t - Number(bars[lo].start)) / Math.max(1, Number(bars[lo].end) - Number(bars[lo].start));
    }

    // What the overlay paints: all zones, the FVGs that formed during the day shown, the prior day and round levels.
    function overlayData() {
      if (!feat || !bars.length) return null;
      const from = Number(bars[0].start);
      return {
        ready: true, tickSize: meta.tickSize, c, logical: logicalOf,
        zones: feat.zones || [],
        fvgs: (feat.fvgs || []).filter((f) => Number(f.start) >= from),
        levels: feat.levels || [],
        hot: new Set((feat.candidates || []).map((x) => x.zone_id)),
      };
    }

    function barTimeOf(ts) {
      const t = Number(ts);
      for (let i = bars.length - 1; i >= 0; i--) {
        const b = bars[i];
        if (t >= Number(b.start) && t < Number(b.end)) return sec(b.start);
        if (t >= Number(b.end)) break;
      }
      return null;
    }

    function renderMarkers() {
      if (!chart) return;
      const list = [];
      for (const f of fills) {
        const time = barTimeOf(f.ts);
        if (time == null || !barTimes.has(time)) continue;
        const buy = f.side === 'buy';
        list.push({ time, price: price(f.price), position: buy ? 'atPriceTop' : 'atPriceBottom', shape: buy ? 'arrowUp' : 'arrowDown', color: buy ? c.up : c.down, size: 0.55 });
      }
      // setups on their candle 2: accent when the gate passed it, red when blocked, grey when skipped
      const verdict = new Map(((feat && feat.verdicts) || []).map((v) => [v.candidate_id, v.verdict]));
      for (const s of (feat && feat.candidates) || []) {
        const time = barTimeOf(s.candle2_start);
        if (time == null || !barTimes.has(time)) continue;
        const v = verdict.get(s.id);
        const col = v === 'PASS' ? c.accent : v === 'BLOCK' ? c.down : c.fg3;
        list.push({ time, position: s.side === 'buy' ? 'belowBar' : 'aboveBar', shape: 'circle', color: col, size: 0.45, text: `S${s.id}` });
      }
      list.sort((a, b) => a.time - b.time);
      markers.setMarkers(list);
      marked = list.length; // a fill whose bar has not arrived yet is placed on a later addBars
    }

    // The whole day fits the width, with room on the left for the TradingView mark the license asks for;
    // past 400 bars the chart follows the newest bar instead.
    function fit() {
      if (!chart || !bars.length) return;
      const ts = chart.timeScale(), w = ts.width();
      if (!w) return;
      if (bars.length > 400) { ts.scrollToRealTime(); return; }
      const pad = 64, right = 3, s = Math.max(1, (w - pad) / (bars.length + right));
      ts.setVisibleLogicalRange({ from: -pad / s, to: bars.length - 1 + right });
    }

    // The New York window sits behind the line: the chart's own background is transparent.
    function placeBand() {
      const hide = () => { band.hidden = true; bandLabel.hidden = true; };
      if (!chart || !win || !bars.length) return hide();
      const a = bars.findIndex((b) => Number(b.end) > Number(win.open));
      let z = -1;
      for (let i = bars.length - 1; i >= 0; i--) if (Number(bars[i].start) < Number(win.close)) { z = i; break; }
      if (a < 0 || z < a) return hide();
      const ts = chart.timeScale();
      const x1 = ts.logicalToCoordinate(a), x2 = ts.logicalToCoordinate(z);
      if (x1 == null || x2 == null) return hide();
      const half = (ts.options().barSpacing || 6) / 2, width = ts.width();
      const left = Math.max(0, x1 - half), right = Math.min(width, x2 + half);
      if (right - left < 2) return hide();
      band.hidden = false;
      band.style.left = `${left}px`; band.style.width = `${right - left}px`;
      const h = Math.max(0, host.clientHeight - ts.height());
      band.style.height = `${h}px`;
      // the label sits at the band's foot, out of the line's way
      bandLabel.hidden = right - left < 80;
      bandLabel.style.left = `${left + 8}px`;
      bandLabel.style.top = `${Math.max(6, h - 18)}px`;
      return undefined;
    }

    return {
      setMeta(m) {
        const next = { tickSize: Number(m && m.tickSize) || 0.25, decimals: Number.isFinite(Number(m && m.decimals)) ? Number(m.decimals) : 2 };
        if (next.tickSize === meta.tickSize && next.decimals === meta.decimals) return;
        meta = next;
        if (chart) { chart.applyOptions(chartOptions()); area.applyOptions(areaOptions()); linesKey = ''; }
        renderAll(true);
      },
      setBars(list) { bars = Array.isArray(list) ? list.slice() : []; hover = null; renderAll(true); },
      addBars(list) {
        let added = false;
        for (const b of list || []) {
          const last = bars[bars.length - 1];
          if (last && last.start === b.start) bars[bars.length - 1] = b;
          else if (!last || Number(b.start) > Number(last.start)) { bars.push(b); added = true; }
          else continue;
          barTimes.add(sec(b.start));
          if (chart) area.update(toPoint(b));
        }
        showEmpty();
        retone();
        if (!hover) quote();
        if (!chart) return;
        if (added) fit();
        if (fills.length + (((feat && feat.candidates) || []).length) !== marked) renderMarkers();
        placeBand();
        if (over) over.refresh();
      },
      setOrders(list) {
        orders = (Array.isArray(list) ? list : []).filter((o) => o && o.price != null);
        const before = linesKey;
        renderLines();
        if (chart && linesKey !== before) chart.priceScale('right').applyOptions({ autoScale: true });
      },
      setFills(list) { fills = Array.isArray(list) ? list.slice() : []; renderMarkers(); },
      setFeatures(f) { feat = f && typeof f === 'object' ? f : null; renderMarkers(); if (over) over.refresh(); },
      setWindow(w) { win = w || null; placeBand(); },
      setEmpty(text) { empty = text; showEmpty(); },
      redraw() { retheme(); },
    };
  }

  window.ZTraderChart = { create };
})();
