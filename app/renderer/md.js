'use strict';
/*
  Markdown and diagrams for chat messages, with no dependencies.

  Everything a model writes is treated as untrusted: text is escaped first, links are
  protocol-checked, raw HTML never reaches the DOM, and every drawing is built from
  numbers. The renderer returns HTML text; ZMD.paint() then draws the diagram fences
  and wires nothing else, so a message can be re-rendered on every streamed chunk.

  Blocks: headings, paragraphs, lists (nested, ordered, task), quotes, rules, tables,
  fenced code (with copy). Diagrams: mindmap, flow, bars. Files and images resolve
  against the workspace and open through the desktop bridge.
*/
window.ZMD = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ESC[c]);
  const unesc = (t) => String(t).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------- workspace paths ---------- */
  let ws = '';
  const setWorkspace = (p) => { ws = typeof p === 'string' ? p : ''; };
  const isWinAbs = (p) => /^[A-Za-z]:[\\/]/.test(p);
  const isAbs = (p) => isWinAbs(p) || /^\/(?!\/)/.test(p);
  const hasScheme = (p) => /^[a-z][a-z0-9+.-]*:/i.test(p) && !isWinAbs(p);
  function resolve(p) {
    const s = String(p || '').trim().replace(/^<|>$/g, '');
    if (!s || isAbs(s)) return s;
    if (!ws) return s;
    const sep = ws.includes('\\') ? '\\' : '/';
    const rel = s.replace(/^\.?[\\/]+/, '').replace(/[\\/]/g, sep);
    return ws.replace(/[\\/]+$/, '') + sep + rel;
  }
  const baseName = (p) => {
    const s = String(p).replace(/[\\/]+$/, '');
    const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
    return i >= 0 ? s.slice(i + 1) : s;
  };
  const mediaUrl = window.ZDOM.fileUrl;

  /* ---------- inline ---------- */
  const SAFE = /^(https?:|mailto:)/i;
  const shortUrl = (u) => {
    const s = String(u).replace(/^https?:\/\//i, '').replace(/\/$/, '');
    return s.length > 46 ? s.slice(0, 44) + '…' : s;
  };
  function fileChip(raw, label) {
    const p = resolve(raw);
    const name = label && !hasScheme(label) ? label : baseName(p);
    const ext = (/\.([a-z0-9]{1,5})$/i.exec(baseName(p)) || [])[1] || '';
    return '<button type="button" class="md-file" data-path="' + esc(p) + '" title="' + esc(p) +
      ' (Shift-click to show in folder)"><span class="md-file-badge">' + esc((ext || 'file').slice(0, 4).toUpperCase()) +
      '</span><span class="md-file-name">' + esc(name) + '</span></button>';
  }
  function link(label, raw) {
    const url = unesc(raw);
    if (/^#/.test(url)) return '<span class="md-ref">' + label + '</span>';
    if (SAFE.test(url)) {
      return '<a class="md-a" href="' + esc(url) + '" target="_blank" rel="noreferrer noopener">' + label + '</a>';
    }
    if (hasScheme(url)) return label;                       // javascript:, file:, data: … text only
    return fileChip(url, unesc(label));
  }
  function image(alt, raw) {
    const url = unesc(raw);
    const src = /^(https?:|data:image\/)/i.test(url) ? url : mediaUrl(resolve(url));
    return '<img class="md-img" src="' + esc(src) + '" alt="' + esc(unesc(alt)) + '" loading="lazy" decoding="async">';
  }

  // Emphasis and links run on escaped text with the finished inline pieces held
  // aside as tokens, so a URL inside an href is never re-read as markup.
  let wiki = false;      // [[Note]] links are only buttons where something can open them (the brain)
  let obs = false;       // Obsidian's reading view: callouts, ==marks==, #tags, %%comments%%, ^block-ids
  function inline(src) {
    const held = [];
    const hold = (html) => { held.push(html); return '\u0001' + (held.length - 1) + '\u0001'; };
    let s = esc(src);
    s = s.replace(/`([^`\n]+)`/g, (_, code) => hold('<code class="md-ic">' + code + '</code>'));
    if (obs) s = s.replace(/%%[^%\n]*%%/g, '');
    if (wiki) s = s.replace(/(!?)\[\[([^\]\n]{1,160})\]\]/g, (_, bang, raw) => {
      const text = unesc(raw);
      const bar = text.indexOf('|');
      const target = (bar >= 0 ? text.slice(0, bar) : text).split('#')[0].split('^')[0].trim();
      const label = bar >= 0 ? text.slice(bar + 1).trim() : text.replace(/\^.*$/, '').trim().replace('#', ' > ');
      return hold('<button type="button" class="md-wikilink' + (bang ? ' md-embed' : '') + '" data-note="' + esc(target) + '">' + esc(label || target) + '</button>');
    });
    s = s.replace(/!\[([^\]]*)\]\(([^()\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, alt, url) => hold(image(alt, url)));
    s = s.replace(/\[([^\]]*)\]\(([^()\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, text, url) => hold(link(text, url)));
    s = s.replace(/&lt;((?:https?|mailto):[^\s&<>]+)&gt;/g, (_, url) => hold(link(esc(url), url)));
    // bare URLs keep trailing punctuation out of the link
    s = s.replace(/(^|[\s(])((?:https?:\/\/)[^\s\u0001<>"]+)/g, (m, pre, url) => {
      const cut = /[.,;:!?)\]]+$/.exec(url);
      const tail = cut ? cut[0] : '';
      const bare = tail ? url.slice(0, -tail.length) : url;
      return pre + hold(link(shortUrl(bare), bare)) + tail;
    });
    // a line break a model writes as HTML is a line break here too (the text is escaped by now, so it is the only tag let through)
    s = s.replace(/&lt;br\s*\/?&gt;/gi, '\n');
    // bold may hold single stars (italic inside it, a product sign) and may wrap onto the next line of its paragraph
    s = s.replace(/\*\*\*([^*\n]+)\*\*\*/g, '<b><i>$1</i></b>')
      .replace(/\*\*((?:[^*\n]|\*(?!\*)|\n(?!\n))+?)\*\*/g, '<b>$1</b>')
      .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>')
      .replace(/__([^_\n]+)__/g, '<b>$1</b>')
      .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>')
      .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    if (obs) {
      s = s.replace(/==([^=\n]+)==/g, '<mark class="md-mark">$1</mark>')
        .replace(/(^|[\s(])#([\p{L}\p{N}][\p{L}\p{N}/_-]*)/gu, (m, pre, tag) => (/^\d+$/.test(tag) ? m : pre + '<span class="md-tag">#' + tag + '</span>'))
        .replace(/[ \t]\^[A-Za-z0-9-]{2,}[ \t]*$/gm, '');
    }
    s = s.replace(/\u0001(\d+)\u0001/g, (_, n) => held[+n] || '');
    return s.replace(/\n/g, '<br>');
  }

  /* ---------- code ---------- */
  const KEYWORDS = new Set(('if else for while return const let var function class new await async import from export default ' +
    'try catch throw type interface extends implements public private static void null true false undefined this super ' +
    'def elif in not and or is None True False lambda pass with as yield raise except finally global nonlocal assert ' +
    'int str float bool list dict set tuple print fn pub impl use mut struct enum match loop break continue switch case ' +
    'package func go defer chan map range select break package').split(' '));
  const LANG = (lang) => {
    const l = String(lang || '').toLowerCase();
    if (/^(js|jsx|ts|tsx|javascript|typescript|json5?|java|c|h|cpp|cs|go|rust|rs|swift|kotlin|scala|php|dart)$/.test(l)) return 'c';
    if (/^(py|python|rb|ruby|sh|bash|zsh|shell|ps1|powershell|yml|yaml|toml|ini|conf)$/.test(l)) return 'h';
    if (/^(html|xml|svg|vue|svelte|css|scss|less)$/.test(l)) return 'm';
    return 'c';
  };
  function highlight(code, lang) {
    const kind = LANG(lang);
    const out = [];
    let i = 0;
    const push = (cls, text) => out.push(cls ? '<span class="tk-' + cls + '">' + esc(text) + '</span>' : esc(text));
    // comments, strings, numbers, words — scanned left to right, so nothing nests wrong
    const re = kind === 'h'
      ? /(#[^\n]*|\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$-]*)/g
      : kind === 'm'
        ? /(<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|(#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$-]*)/g
        : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)/g;
    let m;
    while ((m = re.exec(code))) {
      if (m.index > i) push('', code.slice(i, m.index));
      if (m[1]) push('c', m[1]);
      else if (m[2]) push('s', m[2]);
      else if (m[3]) push('n', m[3]);
      else push(KEYWORDS.has(m[4]) ? 'k' : '', m[4]);
      i = m.index + m[0].length;
    }
    if (i < code.length) push('', code.slice(i));
    return out.join('');
  }
  function codeBlock(code, lang, open) {
    const body = code.length > 24000 || open ? esc(code) : highlight(code, lang);
    return '<div class="md-code" data-lang="' + esc(lang) + '"><div class="md-code-head"><span class="md-code-lang">' +
      esc(lang || 'text') + '</span><button type="button" class="md-copy" aria-label="Copy code">Copy</button></div>' +
      '<pre class="md-pre"><code>' + body + '</code></pre></div>';
  }
  function diffBlock(code) {
    const rows = code.split('\n').map((line) => {
      const cls = /^\+(?!\+\+)/.test(line) ? 'add' : /^-(?!--)/.test(line) ? 'del' : /^@@/.test(line) ? 'hunk' : '';
      return '<i class="dl' + (cls ? ' ' + cls : '') + '">' + esc(line || ' ') + '</i>';
    }).join('');
    return '<div class="md-code" data-lang="diff"><div class="md-code-head"><span class="md-code-lang">diff</span>' +
      '<button type="button" class="md-copy" aria-label="Copy diff">Copy</button></div><pre class="md-pre md-diff"><code>' + rows + '</code></pre></div>';
  }

  /* ---------- diagrams ---------- */
  const DIAGRAMS = new Set(['mindmap', 'flow', 'bars']);
  function diagram(kind, text) {
    return '<div class="md-dg" data-dg="' + kind + '"><pre class="md-dg-src" hidden>' + esc(text) +
      '</pre><div class="md-dg-canvas"></div></div>';
  }
  const indentOf = (raw) => { const m = /^[ \t]*/.exec(String(raw).replace(/\t/g, '  ')); return m ? m[0].length : 0; };
  const svgEl = (tag, attrs) => {
    const el = document.createElementNS(NS, tag);
    for (const k in attrs) if (attrs[k] != null) el.setAttribute(k, String(attrs[k]));
    return el;
  };
  const clip = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));
  // Real text metrics, so a box is exactly as wide as the words in it.
  let measureCtx = null;
  function measure(text, bold) {
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
    measureCtx.font = (bold ? '600' : '500') + ' 12px "DM Sans", "Segoe UI", system-ui, sans-serif';
    return measureCtx.measureText(String(text)).width;
  }
  function fitText(label, natural, room) {
    if (natural <= room) return String(label);
    const per = natural / Math.max(1, String(label).length);
    return clip(label, Math.max(4, Math.floor(room / per)));
  }

  // The same tree as an indented map: one row per node, elbow lines to the parent.
  // Fits any column, however deep the outline goes.
  function treeSvg(rows, avail) {
    const ROW = 27, PAD = 10, INDENT = 17, DOT = 3;
    const list = rows.slice(0, 80);
    let deepest = 0;
    for (const r of list) deepest = Math.max(deepest, r.depth);
    const room = Math.max(160, avail) - PAD * 2 - deepest * INDENT - 18;
    const w = Math.max(180, Math.min(avail, 760, PAD * 2 + deepest * INDENT + 18 + room));
    const h = PAD * 2 + list.length * ROW;
    const svg = svgEl('svg', { viewBox: '0 0 ' + Math.ceil(w) + ' ' + Math.ceil(h), width: Math.ceil(w), height: Math.ceil(h), class: 'md-svg', role: 'img' });
    const lines = svgEl('g', { class: 'md-dg-edges' });
    const nodes = svgEl('g', { class: 'md-dg-nodes' });
    const parentY = [];
    list.forEach((r, i) => {
      const depth = Math.max(0, Math.min(r.depth, deepest));
      const y = PAD + i * ROW + ROW / 2;
      const x = PAD + depth * INDENT;
      if (depth > 0) {
        const py = parentY[depth - 1];
        const px = PAD + (depth - 1) * INDENT + DOT;
        if (py != null) {
          const elbow = y - ROW / 2;
          lines.appendChild(svgEl('path', { d: 'M ' + px + ' ' + py + ' V ' + (elbow + 4) + ' Q ' + px + ' ' + (y - 1) + ' ' + (px + 3) + ' ' + (y - 1) + ' H ' + (x - 6), class: 'md-edge' }));
        }
      }
      parentY[depth] = y;
      const g = svgEl('g', { class: 'md-dg-node t' + Math.min(5, depth) });
      g.appendChild(svgEl('circle', { cx: x - DOT - 2, cy: y, r: DOT, class: 'md-node-dot' }));
      const t = svgEl('text', { x: x, y: y + 1, class: 'md-label' + (depth === 0 ? ' root' : ''), 'dominant-baseline': 'middle' });
      t.textContent = fitText(r.label, measure(r.label, depth === 0), w - x - PAD);
      g.appendChild(t);
      nodes.appendChild(g);
    });
    svg.appendChild(lines);
    svg.appendChild(nodes);
    return svg;
  }

  function mindmapSvg(src, avail) {
    const rows = [];
    for (const raw of src.split('\n')) {
      if (!raw.trim() || /^\s*(%%|\/\/)/.test(raw)) continue;
      const text = raw.replace(/^[ \t]*/, '').replace(/^[-*+•]\s+/, '').trim();
      if (text) rows.push({ depth: Math.round(indentOf(raw) / 2), label: text });
    }
    if (!rows.length) return null;
    if (rows.length > 160) rows.length = 160;
    // An outline pasted with a leading indent still starts at its own root.
    const origin = rows.reduce((min, r) => Math.min(min, r.depth), rows[0].depth);
    for (const r of rows) r.depth = Math.max(0, r.depth - origin);
    const root = { label: rows[0].label, children: [], depth: 0 };
    const level = [root];
    for (let k = 1; k < rows.length; k++) {
      let d = clamp(rows[k].depth, 0, level.length);
      while (level.length > d + 1) level.pop();
      const parent = level[level.length - 1] || root;
      const node = { label: rows[k].label, children: [], depth: 0 };
      parent.children.push(node);
      level.push(node);
    }
    const PAD = 12, ROW = 34, BH = 28, GAP = 20;
    // Measured once per label so a box is exactly as wide as its text, and a
    // column is exactly as wide as the widest box in it: boxes never overlap.
    const levels = [];
    let leaf = 0;
    const walk = (n, depth) => {
      n.d = depth;
      n.tw = measure(n.label, depth === 0) + 18;
      n.w = clamp(n.tw, 46, 190);
      (levels[depth] = levels[depth] || []).push(n);
      if (!n.children.length) n.y = PAD + leaf++ * ROW + BH / 2;
      else {
        n.children.forEach((c) => walk(c, depth + 1));
        n.y = (n.children[0].y + n.children[n.children.length - 1].y) / 2;
      }
    };
    walk(root, 0);
    const depths = levels.length;
    const levelW = levels.map((list) => Math.max.apply(null, list.map((n) => n.w)));
    const natural = PAD * 2 + levelW.reduce((a, b) => a + b, 0) + GAP * (depths - 1);
    // A tree that does not fit the chat column becomes an indented map: it reads
    // top to bottom instead of hiding its right half behind a scrollbar.
    if (natural > avail * 1.02) return treeSvg(rows, avail);
    const xs = [];
    let cursor = PAD;
    for (let d = 0; d < depths; d++) {
      xs[d] = cursor;
      cursor += Math.max.apply(null, levels[d].map((n) => n.w)) + GAP;
    }
    const all = [];
    const place = (n) => { n.x = xs[n.d]; all.push(n); n.children.forEach(place); };
    place(root);
    const w = cursor - GAP + PAD, h = PAD * 2 + Math.max(1, leaf) * ROW - (ROW - BH);
    const svg = svgEl('svg', { viewBox: '0 0 ' + Math.ceil(w) + ' ' + Math.ceil(h), width: Math.ceil(w), height: Math.ceil(h), class: 'md-svg', role: 'img' });
    const edge = svgEl('g', { class: 'md-dg-edges' });
    const boxes = svgEl('g', { class: 'md-dg-nodes' });
    for (const n of all) {
      for (const c of n.children) {
        const x1 = n.x + n.w, y1 = n.y, x2 = c.x, y2 = c.y, dx = Math.max(16, (x2 - x1) * 0.5);
        edge.appendChild(svgEl('path', { d: 'M ' + x1 + ' ' + y1 + ' C ' + (x1 + dx) + ' ' + y1 + ', ' + (x2 - dx) + ' ' + y2 + ', ' + x2 + ' ' + y2, class: 'md-edge' }));
      }
    }
    for (const n of all) {
      const g = svgEl('g', { class: 'md-dg-node d' + Math.min(5, n.d) });
      g.appendChild(svgEl('rect', { x: n.x, y: n.y - BH / 2, width: n.w, height: BH, rx: 8, class: 'md-node' }));
      const t = svgEl('text', { x: n.x + 9, y: n.y + 1, class: 'md-label', 'dominant-baseline': 'middle' });
      t.textContent = fitText(n.label, n.tw - 18, n.w - 16);
      g.appendChild(t);
      boxes.appendChild(g);
    }
    svg.appendChild(edge);
    svg.appendChild(boxes);
    return svg;
  }

  function flowSvg(src, avail) {
    const nodes = new Map();
    const edges = [];
    let order = 0;
    const nodeOf = (token) => {
      const t = String(token).trim();
      const m = /^([^[\](){}]+?)\s*(?:\[([^\]]*)\]|\(([^)]*)\)|\{([^}]*)\})\s*$/.exec(t);
      const id = m ? m[1].trim() : t;
      const label = m ? (m[2] != null ? m[2] : m[3] != null ? m[3] : m[4] != null ? m[4] : id) : id;
      const shape = m && m[4] != null ? 'diamond' : m && m[3] != null ? 'round' : 'box';
      if (!nodes.has(id)) nodes.set(id, { id, label: label.trim() || id, shape, i: order++ });
      else if (m) { const n = nodes.get(id); n.label = label.trim() || id; n.shape = shape; }
      return id;
    };
    for (const raw of src.split('\n')) {
      const line = raw.trim();
      if (!line || /^(%%|\/\/)/.test(line)) continue;
      let m = /^(.+?)\s*-{1,3}>\s*\|([^|]*)\|\s*(.+)$/.exec(line);
      if (m) { edges.push({ from: nodeOf(m[1]), to: nodeOf(m[3]), label: m[2].trim() }); continue; }
      m = /^(.+?)\s*--\s+([^-|>]+?)\s+-->\s*(.+)$/.exec(line);
      if (m) { edges.push({ from: nodeOf(m[1]), to: nodeOf(m[3]), label: m[2].trim() }); continue; }
      m = /^(.+?)\s*(?:-{2,}>|->|={2,}>)\s*(.+)$/.exec(line);
      if (m) { edges.push({ from: nodeOf(m[1]), to: nodeOf(m[2]), label: '' }); continue; }
      nodeOf(line);
    }
    const ids = [...nodes.keys()];
    if (!ids.length) return null;
    if (ids.length > 80) return null;
    const layer = new Map(ids.map((id) => [id, 0]));
    for (let pass = 0; pass < ids.length + 2; pass++) {
      let moved = false;
      for (const e of edges) {
        const want = (layer.get(e.from) || 0) + 1;
        if (want < 20 && (layer.get(e.to) || 0) < want) { layer.set(e.to, want); moved = true; }
      }
      if (!moved) break;
    }
    const BH = 40, HGAP = 22, VGAP = 44, PAD = 14;
    const lanes = [];
    let widest = 1;
    for (const id of ids) {
      const l = layer.get(id);
      (lanes[l] = lanes[l] || []).push(nodes.get(id));
    }
    for (const lane of lanes) if (lane) widest = Math.max(widest, lane.length);
    // Boxes narrow to their lane so a wide graph still fits the chat column.
    const maxBox = clamp(((Number(avail) || 420) - PAD * 2) / widest - HGAP, 70, 172);
    const widths = new Map();
    for (const id of ids) {
      const n = nodes.get(id);
      n.tw = measure(n.label) + 22;
      n.w = clamp(n.tw, 54, maxBox);
      n.lines = n.label.length > 26 ? 2 : 1;
      widths.set(id, n.w);
    }
    const laneW = lanes.map((lane) => (lane || []).reduce((sum, n) => sum + n.w, 0) + Math.max(0, (lane || []).length - 1) * HGAP);
    const w = Math.max.apply(null, laneW.concat([120])) + PAD * 2;
    const h = lanes.length * BH + Math.max(0, lanes.length - 1) * VGAP + PAD * 2;
    const pos = new Map();
    lanes.forEach((lane, l) => {
      if (!lane) return;
      let x = (w - laneW[l]) / 2;
      for (const n of lane) {
        const y = PAD + l * (BH + VGAP);
        pos.set(n.id, { x, y, w: n.w, h: BH });
        x += n.w + HGAP;
      }
    });
    const svg = svgEl('svg', { viewBox: '0 0 ' + Math.ceil(w) + ' ' + Math.ceil(h), width: Math.ceil(w), height: Math.ceil(h), class: 'md-svg', role: 'img' });
    // A graph that would be wider than the chat column is written out instead: the
    // chat never scrolls sideways.
    if (w > avail * 1.02) return flowList(nodes, edges);
    const defs = svgEl('defs', {});
    const marker = svgEl('marker', { id: 'md-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
    marker.appendChild(svgEl('path', { d: 'M 0 0 L 10 5 L 0 10 z', class: 'md-arrow' }));
    defs.appendChild(marker);
    svg.appendChild(defs);
    const gEdges = svgEl('g', { class: 'md-dg-edges' });
    for (const e of edges) {
      const a = pos.get(e.from), b = pos.get(e.to);
      if (!a || !b) continue;
      const x1 = a.x + a.w / 2, y1 = a.y + a.h, x2 = b.x + b.w / 2, y2 = b.y - 2;
      const dy = Math.max(18, Math.abs(y2 - y1) * 0.5);
      gEdges.appendChild(svgEl('path', {
        d: 'M ' + x1 + ' ' + y1 + ' C ' + x1 + ' ' + (y1 + dy) + ', ' + x2 + ' ' + (y2 - dy) + ', ' + x2 + ' ' + y2,
        class: 'md-edge', 'marker-end': 'url(#md-arrow)',
      }));
      if (e.label) {
        const t = svgEl('text', { x: (x1 + x2) / 2 + 6, y: (y1 + y2) / 2, class: 'md-edge-label', 'dominant-baseline': 'middle' });
        t.textContent = clip(e.label, 18);
        gEdges.appendChild(t);
      }
    }
    svg.appendChild(gEdges);
    const gNodes = svgEl('g', { class: 'md-dg-nodes' });
    for (const n of ids.map((id) => nodes.get(id))) {
      const p = pos.get(n.id);
      const g = svgEl('g', { class: 'md-dg-node f-' + n.shape });
      if (n.shape === 'diamond') g.appendChild(svgEl('path', { d: 'M ' + (p.x + p.w / 2) + ' ' + p.y + ' L ' + (p.x + p.w) + ' ' + (p.y + p.h / 2) + ' L ' + (p.x + p.w / 2) + ' ' + (p.y + p.h) + ' L ' + p.x + ' ' + (p.y + p.h / 2) + ' Z', class: 'md-node' }));
      else g.appendChild(svgEl('rect', { x: p.x, y: p.y, width: p.w, height: p.h, rx: n.shape === 'round' ? p.h / 2 : 10, class: 'md-node' }));
      const t = svgEl('text', { x: p.x + p.w / 2, y: p.y + p.h / 2 + 1, class: 'md-label mid', 'text-anchor': 'middle', 'dominant-baseline': 'middle' });
      t.textContent = fitText(n.label, n.tw - 22, p.w - 16);
      g.appendChild(t);
      gNodes.appendChild(g);
    }
    svg.appendChild(gNodes);
    return svg;
  }

  // The same graph as a list of steps, for a column too narrow to draw it.
  function flowList(nodes, edges) {
    const label = (id) => ((nodes.get(id) || {}).label || id);
    const box = document.createElement('div');
    box.className = 'md-edges';
    const rows = edges.length ? edges : [...nodes.keys()].map((id) => ({ from: id, to: null, label: '' }));
    for (const e of rows) {
      const row = document.createElement('div');
      row.className = 'md-edge-row';
      const a = document.createElement('span');
      a.className = 'md-edge-node';
      a.textContent = label(e.from);
      row.appendChild(a);
      if (e.to) {
        const arrow = document.createElement('span');
        arrow.className = 'md-edge-arrow';
        arrow.textContent = e.label ? '— ' + e.label + ' →' : '→';
        const b = document.createElement('span');
        b.className = 'md-edge-node';
        b.textContent = label(e.to);
        row.append(arrow, b);
      }
      box.appendChild(row);
    }
    return box;
  }

  function barsEl(src) {    const rows = [];
    for (const raw of src.split('\n')) {
      const m = /^\s*(.+?)\s*:\s*([-+]?\d+(?:[.,]\d+)?)\s*%?\s*$/.exec(raw);
      if (m) rows.push({ label: m[1].replace(/^[-*+•]\s+/, '').trim(), value: Number(m[2].replace(',', '.')) });
    }
    if (!rows.length) return null;
    const max = Math.max.apply(null, rows.map((r) => Math.abs(r.value)).concat([1]));
    const box = document.createElement('div');
    box.className = 'md-bars';
    for (const r of rows) {
      const row = document.createElement('div');
      row.className = 'md-bar-row';
      const label = document.createElement('span');
      label.className = 'md-bar-label';
      label.textContent = clip(r.label, 40);
      const track = document.createElement('span');
      track.className = 'md-bar-track';
      const fill = document.createElement('i');
      fill.style.width = clamp((Math.abs(r.value) / max) * 100, 1.5, 100).toFixed(1) + '%';
      track.appendChild(fill);
      const val = document.createElement('span');
      val.className = 'md-bar-val';
      val.textContent = String(r.value);
      row.append(label, track, val);
      box.appendChild(row);
    }
    return box;
  }

  // A table wider than the column becomes a stack of labelled rows, so no cell is
  // squeezed and nothing needs to slide sideways.
  function fitTables(root) {
    if (!root.querySelectorAll) return;
    for (const wrap of root.querySelectorAll('.md-table-wrap')) {
      const table = wrap.querySelector('table');
      if (!table || wrap.clientWidth <= 0) continue;
      const prevMax = table.style.maxWidth, prevWidth = table.style.width;
      table.style.maxWidth = 'none';
      table.style.width = 'max-content';
      const natural = table.getBoundingClientRect().width;
      table.style.maxWidth = prevMax;
      table.style.width = prevWidth;
      wrap.classList.toggle('md-table-stack', natural > wrap.clientWidth + 1);
    }
  }

  function paint(node) {
    if (!node) return;
    fitTables(node);
    const boxes = node.querySelectorAll ? node.querySelectorAll('.md-dg[data-dg]:not([data-painted])') : [];
    for (const box of boxes) {
      const kind = box.getAttribute('data-dg');
      const src = box.querySelector('.md-dg-src');
      const canvas = box.querySelector('.md-dg-canvas');
      if (!src || !canvas) continue;
      // A message that is not on screen yet has no width to fit; draw it on the next frame,
      // and after a few tries fall back to a default width so nothing stays blank.
      if (!canvas.clientWidth) {
        const tries = Number(box.getAttribute('data-dg-tries') || 0);
        if (tries < 3) {
          box.setAttribute('data-dg-tries', String(tries + 1));
          if (tries === 0) requestAnimationFrame(() => paint(box.parentNode || box));
          else setTimeout(() => paint(box.parentNode || box), 40);
          continue;
        }
      }
      const text = src.textContent || '';
      const avail = Math.max(200, canvas.clientWidth || box.clientWidth || 320);
      let drawn = null;
      try {
        drawn = kind === 'mindmap' ? mindmapSvg(text, avail) : kind === 'flow' ? flowSvg(text, avail) : kind === 'bars' ? barsEl(text) : null;
      } catch (err) { drawn = null; }
      if (!drawn) { box.setAttribute('data-dg-empty', ''); continue; }
      canvas.replaceChildren(drawn);
      box.setAttribute('data-painted', '');
    }
  }

  /* ---------- blocks ---------- */
  const FENCE = /^(\s*)(`{3,}|~{3,})\s*([^\s`~]*)[ \t]*(.*)$/;
  const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
  // a heading may be indented by up to three spaces, the way models sometimes indent a whole reply
  const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
  const STARTS = (line) => FENCE.test(line) || /^ {0,3}#{1,6}\s/.test(line) || /^\s{0,3}>/.test(line) ||
    /^\s*([-*_])(\s*\1){2,}\s*$/.test(line) || ITEM.test(line);
  const fenceClose = (line, mark) => {
    const m = String(line).match(/^\s*([`~]+)\s*$/);
    return !!(m && m[1][0] === mark[0] && m[1].length >= mark.length);
  };

  function fenceBlock(lines, i) {
    const open = FENCE.exec(lines[i]);
    const mark = open[2];
    const lang = (open[3] || '').toLowerCase();
    const body = [];
    let j = i + 1, closed = false;
    for (; j < lines.length; j++) {
      const line = lines[j];
      if (fenceClose(line, mark)) { closed = true; j++; break; }
      body.push(line);
    }
    const code = body.join('\n');
    let html;
    if (DIAGRAMS.has(lang) && closed) html = diagram(lang, code);
    else if (lang === 'diff' && closed) html = diffBlock(code);
    else html = codeBlock(code, lang, !closed);
    return { html, next: j };
  }

  function tableBlock(lines, i) {
    const cells = (row) => {
      const s = row.trim().replace(/^\|/, '').replace(/\|$/, '');
      const out = [];
      let cur = '';
      for (let k = 0; k < s.length; k++) {
        const ch = s[k];
        if (ch === '\\' && s[k + 1] === '|') { cur += '|'; k++; continue; }
        if (ch === '|') { out.push(cur.trim()); cur = ''; continue; }
        cur += ch;
      }
      out.push(cur.trim());
      return out;
    };
    const head = cells(lines[i]);
    const align = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /^-+:$/.test(c) ? 'right' : /^:-+$/.test(c) ? 'left' : ''));
    let j = i + 2;
    const rows = [];
    while (j < lines.length && lines[j].trim() && /\|/.test(lines[j])) { rows.push(cells(lines[j])); j++; }
    const style = (k) => (align[k] ? ' style="text-align:' + align[k] + '"' : '');
    // Each cell carries its column name: a narrow column stacks the table into rows
    // instead of squeezing the words to one letter per line.
    const plain = (s) => unesc(String(s || '')).replace(/[*`_~[\]]/g, '').trim();
    const labels = head.map((c) => plain(c).slice(0, 40));
    let html = '<div class="md-table-wrap"><table class="md-table"><thead><tr>' +
      head.map((c, k) => '<th' + style(k) + '>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>';
    for (const r of rows) {
      html += '<tr>' + head.map((_, k) => '<td data-label="' + esc(labels[k]) + '"' + style(k) + '>' + inline(r[k] == null ? '' : r[k]) + '</td>').join('') + '</tr>';
    }
    return { html: html + '</tbody></table></div>', next: j };
  }

  // The rows of the list that starts at `start`, and the line after it.
  function listRows(lines, start) {
    const baseIndent = indentOf(lines[start]);
    const rows = [];
    let i = start;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        let j = i + 1;
        while (j < lines.length && !lines[j].trim()) j++;
        if (j >= lines.length) break;
        const nextItem = ITEM.exec(lines[j]);
        if (!nextItem || indentOf(lines[j]) < baseIndent) break;
        i = j;
        continue;
      }
      const ind = indentOf(line);
      if (ind < baseIndent) break;
      if (ind === baseIndent && !ITEM.test(line) && !/^\s{2,}/.test(line)) break;
      rows.push(line);
      i++;
    }
    return { rows, next: i };
  }

  function listBlock(lines, start) {
    const r = listRows(lines, start);
    return { html: renderList(r.rows, indentOf(lines[start])), next: r.next };
  }

  // One list level: items at exactly `baseIndent`; deeper rows belong to the item above.
  // A run of bullet items next to numbered ones is its own list, so numbers never
  // continue into a checklist.
  function renderList(rows, baseIndent) {
    const items = [];
    let cur = null;
    for (const raw of rows) {
      const m = ITEM.exec(raw);
      const ind = indentOf(raw);
      if (m && ind <= baseIndent) {
        cur = { text: m[3], ordered: /^\d/.test(m[2]), body: [] };
        items.push(cur);
        continue;
      }
      if (!cur) continue;
      const strip = Math.min(ind, baseIndent + 2);
      cur.body.push(String(raw).slice(strip));
    }
    const groups = [];
    for (const it of items) {
      let g = groups[groups.length - 1];
      if (!g || g.ordered !== it.ordered) { g = { ordered: it.ordered, items: [] }; groups.push(g); }
      g.items.push(it);
    }
    const itemHtml = (it) => {
      const task = /^\[([ xX/!-])\]\s+(.*)$/.exec(it.text);
      const head = task
        ? '<span class="md-task' + ({ x: ' on', '/': ' doing', '!': ' blocked', '-': ' dropped' }[task[1].toLowerCase()] || '') + '" aria-hidden="true"></span>' + inline(task[2])
        : inline(it.text);
      const nested = it.body.some((l) => ITEM.test(l));
      const rest = it.body.filter((l) => l.trim());
      let extra = '';
      if (nested) {
        const firstItem = it.body.find((l) => ITEM.test(l));
        const sub = renderList(it.body, indentOf(firstItem));
        const loose = rest.filter((l) => !ITEM.test(l));
        extra = (loose.length ? '<span class="md-li-more">' + loose.map(inline).join('<br>') + '</span>' : '') + sub;
      } else if (rest.length) {
        extra = '<span class="md-li-more">' + rest.map(inline).join('<br>') + '</span>';
      }
      return '<li class="md-li' + (task ? ' md-li-task' : '') + '">' + head + extra + '</li>';
    };
    return groups.map((g) => {
      const tag = g.ordered ? 'ol' : 'ul';
      return '<' + tag + ' class="md-list">' + g.items.map(itemHtml).join('') + '</' + tag + '>';
    }).join('');
  }

  // Obsidian's callouts: > [!warning] Title, foldable with a + or - after the type.
  const CALLOUTS = {
    note: 'note', abstract: 'abstract', summary: 'abstract', tldr: 'abstract', info: 'info', todo: 'todo',
    tip: 'tip', hint: 'tip', important: 'tip', success: 'success', check: 'success', done: 'success',
    question: 'question', help: 'question', faq: 'question', warning: 'warning', caution: 'warning', attention: 'warning',
    failure: 'failure', fail: 'failure', missing: 'failure', danger: 'danger', error: 'danger', bug: 'bug',
    example: 'example', quote: 'quote', cite: 'quote',
  };
  const ICON = (d) => '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg>';
  const CALLOUT_ICON = {
    note: ICON('<path d="M10.8 2.7a1.5 1.5 0 0 1 2.1 2.1L5.6 12.1l-3 .8.8-3z"/>'),
    abstract: ICON('<path d="M3 4.5h10M3 8h10M3 11.5h6"/>'),
    info: ICON('<circle cx="8" cy="8" r="5.6"/><path d="M8 7.4v3.4M8 5.3v.1"/>'),
    todo: ICON('<circle cx="8" cy="8" r="5.6"/><path d="M5.6 8.2 7.3 9.9l3.1-3.4"/>'),
    tip: ICON('<path d="M8 1.9c1.4 1.7 3.3 3.1 3.3 5.5A3.3 3.3 0 0 1 4.7 7.4C4.7 5 6.6 3.6 8 1.9z"/><path d="M6.5 12.8h3"/>'),
    success: ICON('<path d="M3 8.5 6.4 12 13 4.6"/>'),
    question: ICON('<circle cx="8" cy="8" r="5.6"/><path d="M6.3 6.4a1.8 1.8 0 1 1 2.6 1.6c-.6.3-.9.7-.9 1.4M8 11.2v.1"/>'),
    warning: ICON('<path d="M8 2.6 14 12.8H2z"/><path d="M8 6.7v2.8M8 11.2v.1"/>'),
    failure: ICON('<circle cx="8" cy="8" r="5.6"/><path d="M6 6l4 4M10 6l-4 4"/>'),
    danger: ICON('<path d="M9 1.9 3.6 9h4l-1 5.1L12.4 7h-4z"/>'),
    bug: ICON('<path d="M5.4 5.6a2.6 2.6 0 0 1 5.2 0v3.2a2.6 2.6 0 0 1-5.2 0zM2.4 7h3M10.6 7h3M3.2 11l2.3-1M12.8 11l-2.3-1M3.2 3.4l2.3 1.4M12.8 3.4l-2.3 1.4"/>'),
    example: ICON('<path d="M3 4h.01M3 8h.01M3 12h.01M6 4h7M6 8h7M6 12h7"/>'),
    quote: ICON('<path d="M3.4 10.5c-.3-3 1-5.2 3.4-6M9.2 10.5c-.3-3 1-5.2 3.4-6"/><path d="M3.4 10.5h2.4v2.4H3.4zM9.2 10.5h2.4v2.4H9.2z"/>'),
  };
  function callout(type, fold, title, lines) {
    const kind = CALLOUTS[type] || 'note';
    const name = title.trim() || (type.charAt(0).toUpperCase() + type.slice(1));
    const folded = fold === '-';
    const body = lines.some((l) => l.trim()) ? '<div class="md-callout-body">' + blocks(lines) + '</div>' : '';
    return '<div class="md-callout" data-callout="' + kind + '"' + (fold ? ' data-fold="' + (folded ? 'closed' : 'open') + '"' : '') + '>' +
      '<div class="md-callout-title"' + (fold ? ' role="button" tabindex="0" aria-expanded="' + (folded ? 'false' : 'true') + '"' : '') + '>' +
      '<span class="md-callout-icon">' + CALLOUT_ICON[kind] + '</span><span class="md-callout-name">' + inline(name) + '</span>' +
      (fold ? '<span class="md-callout-chev" aria-hidden="true"></span>' : '') + '</div>' + body + '</div>';
  }

  function blocks(lines) {
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      if (FENCE.test(line)) { const r = fenceBlock(lines, i); out.push(r.html); i = r.next; continue; }
      const h = HEADING.exec(line);
      if (h) {
        const n = h[1].length;
        out.push('<h' + n + ' class="md-h md-h' + n + '">' + inline(h[2]) + '</h' + n + '>');
        i++;
        continue;
      }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push('<hr class="md-hr">'); i++; continue; }
      if (obs && /^\s*%%/.test(line)) {                       // a comment block: %% ... %%
        const rest = line.replace(/^\s*%%/, '');
        if (!/%%/.test(rest)) { i++; while (i < lines.length && !/%%/.test(lines[i])) i++; }
        i++;
        continue;
      }
      if (/^\s{0,3}>/.test(line)) {
        const inner = [];
        while (i < lines.length && /^\s{0,3}>/.test(lines[i])) {
          inner.push(lines[i].replace(/^\s{0,3}>[ \t]?/, ''));
          i++;
        }
        const head = obs ? /^\[!([A-Za-z-]+)\]([+-]?)[ \t]*(.*)$/.exec(inner[0] || '') : null;
        if (head) out.push(callout(head[1].toLowerCase(), head[2], head[3], inner.slice(1)));
        else out.push('<blockquote class="md-q">' + blocks(inner) + '</blockquote>');
        continue;
      }
      if (/\|/.test(line) && i + 1 < lines.length && /^[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1]) && /-{2,}/.test(lines[i + 1])) {
        const r = tableBlock(lines, i);
        out.push(r.html);
        i = r.next;
        continue;
      }
      if (ITEM.test(line)) { const r = listBlock(lines, i); out.push(r.html); i = r.next; continue; }
      const para = [line];
      i++;
      while (i < lines.length && lines[i].trim() && !STARTS(lines[i])) { para.push(lines[i]); i++; }
      out.push('<p class="md-p">' + inline(para.join('\n')) + '</p>');
    }
    return out.join('');
  }

  // The blocks of a text as ranges of it, the very blocks render() draws: a live editor shows one block as its
  // source while the caret is in it, and the others rendered. Every line belongs to exactly one block and a
  // blank line is a block of its own, so the blocks and the newlines between them tile the text.
  //   { type, from, to, level? }   type: blank, fence, heading, hr, comment, quote, callout, table, list, para
  function split(src, opts) {
    const text = String(src == null ? '' : src);
    const o = Boolean(opts && opts.obsidian);
    const lines = text.split('\n');
    const offs = [];
    let pos = 0;
    for (const l of lines) { offs.push(pos); pos += l.length + 1; }
    const out = [];
    const add = (type, a, b, more) => { out.push(Object.assign({ type, from: offs[a], to: offs[b - 1] + lines[b - 1].length }, more || {})); return b; };
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i = add('blank', i, i + 1); continue; }
      if (FENCE.test(line)) {
        const mark = FENCE.exec(line)[2];
        let j = i + 1;
        while (j < lines.length && !fenceClose(lines[j], mark)) j++;
        i = add('fence', i, Math.min(j + 1, lines.length));
        continue;
      }
      const h = HEADING.exec(line);
      if (h) { i = add('heading', i, i + 1, { level: h[1].length }); continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { i = add('hr', i, i + 1); continue; }
      if (o && /^\s*%%/.test(line)) {
        let j = i;
        if (!/%%/.test(line.replace(/^\s*%%/, ''))) { j++; while (j < lines.length && !/%%/.test(lines[j])) j++; }
        i = add('comment', i, Math.min(j + 1, lines.length));
        continue;
      }
      if (/^\s{0,3}>/.test(line)) {
        let j = i;
        while (j < lines.length && /^\s{0,3}>/.test(lines[j])) j++;
        const callout = o && /^\[!([A-Za-z-]+)\]/.test(line.replace(/^\s{0,3}>[ \t]?/, ''));
        i = add(callout ? 'callout' : 'quote', i, j);
        continue;
      }
      if (/\|/.test(line) && i + 1 < lines.length && /^[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1]) && /-{2,}/.test(lines[i + 1])) {
        let j = i + 2;
        while (j < lines.length && lines[j].trim() && /\|/.test(lines[j])) j++;
        i = add('table', i, j);
        continue;
      }
      if (ITEM.test(line)) { i = add('list', i, listRows(lines, i).next); continue; }
      let j = i + 1;
      while (j < lines.length && lines[j].trim() && !STARTS(lines[j])) j++;
      i = add('para', i, j);
    }
    return out;
  }

  // What a model sometimes does to its own reply, undone before the text is read as Markdown: the whole reply fenced as
  // ```markdown (the file it was asked for, shown as source), written with literal \n instead of line breaks, or indented
  // as one block. Only a reply that is wholly one of these changes; a ```markdown fence inside a longer reply stays a code box.
  function tidy(text) {
    let t = text.replace(/^[﻿​]+/gm, '');
    if (t.indexOf('\n') < 0 && (t.match(/\\n/g) || []).length > 1) t = t.replace(/\\r\\n|\\n/g, '\n').replace(/\\t/g, '  ');
    let lines = t.split('\n');
    let a = 0;
    while (a < lines.length && !lines[a].trim()) a++;
    const open = a < lines.length ? /^\s*(`{3,}|~{3,})[ \t]*(?:markdown|md)[ \t]*$/i.exec(lines[a]) : null;
    if (open) {
      let z = lines.length - 1;
      while (z > a && !lines[z].trim()) z--;
      let c = a + 1;
      while (c < lines.length && !fenceClose(lines[c], open[1])) c++;
      if (c === lines.length) lines = lines.slice(a + 1);                    // not closed (yet): the rest of the reply is the file
      else if (c === z) lines = lines.slice(a + 1, c);                        // closed by the last line: the fence is the whole reply
    }
    let indent = Infinity;
    for (const l of lines) if (l.trim()) indent = Math.min(indent, /^[ \t]*/.exec(l)[0].length);
    if (indent > 0 && indent < Infinity) lines = lines.map((l) => l.slice(Math.min(indent, /^[ \t]*/.exec(l)[0].length)));
    return lines.join('\n');
  }

  function render(src, opts) {
    const plain = String(src == null ? '' : src).replace(/\r\n?/g, '\n');
    // a note keeps its text as written (a ```markdown fence in a note is a code box); only a chat reply is tidied
    const text = opts && (opts.obsidian || opts.wiki) ? plain : tidy(plain);
    const before = wiki, beforeObs = obs;
    wiki = Boolean(opts && opts.wiki);
    obs = Boolean(opts && opts.obsidian);
    try {
      return '<div class="md">' + blocks(text.split('\n')) + '</div>';
    } finally {
      wiki = before;
      obs = beforeObs;
    }
  }

  /* ---------- interactions ---------- */
  const api = () => (window.zenith && window.zenith.fs) || null;
  function openPath(p, reveal) {
    const fsApi = api();
    if (!fsApi || !p) return;
    if (reveal && fsApi.reveal) fsApi.reveal(p).catch(() => {});
    else if (fsApi.open) fsApi.open(p).catch(() => {});
  }
  function zoom(src, alt) {
    const box = document.createElement('div');
    box.className = 'md-zoom';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', alt || 'Image');
    const img = document.createElement('img');
    img.src = src;
    img.alt = alt || '';
    box.appendChild(img);
    const close = () => { box.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    box.addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    document.body.appendChild(box);
  }

  document.addEventListener('click', (e) => {
    const copy = e.target.closest && e.target.closest('.md-copy');
    if (copy) {
      const pre = copy.closest('.md-code') && copy.closest('.md-code').querySelector('code');
      const text = pre ? pre.textContent : '';
      const done = () => { copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1200); };
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, () => {});
      else {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); done(); } catch (err) {}
        ta.remove();
      }
      return;
    }
    const fold = e.target.closest && e.target.closest('.md-callout[data-fold] > .md-callout-title');
    if (fold) {
      const box = fold.parentNode;
      const open = box.getAttribute('data-fold') !== 'open';
      box.setAttribute('data-fold', open ? 'open' : 'closed');
      fold.setAttribute('aria-expanded', String(open));
      return;
    }
    const file = e.target.closest && e.target.closest('.md-file');
    if (file) {
      e.preventDefault();
      openPath(file.getAttribute('data-path'), e.shiftKey);
      return;
    }
    const img = e.target.closest && e.target.closest('.md-img');
    if (img) { zoom(img.src, img.alt); }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target.closest && e.target.closest('.md-callout[data-fold] > .md-callout-title');
    if (t) { e.preventDefault(); t.click(); }
  });

  if (window.zenith && window.zenith.workspace) {
    window.zenith.workspace.get().then((s) => { if (s && s.path) setWorkspace(s.path); }).catch(() => {});
    if (window.zenith.workspace.onChange) window.zenith.workspace.onChange((s) => { setWorkspace(s && s.path); });
  }

  return { render, split, paint, setWorkspace, inline };
})();
