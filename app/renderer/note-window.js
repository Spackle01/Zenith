(() => {
  'use strict';

  // A note in a window of its own: note.html loads this. The window is a real window of the desktop made by
  // the main process; this page is what is inside it, laid out like the app: a title bar, the files of the
  // brain on the left (the tree of the Brain pane), and the note on a card. The note is always editable and
  // always looks read: the block the caret is in shows its Markdown, every other block shows as it reads
  // (Obsidian's live preview). Changes save by themselves.

  const COLORS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'];

  /* ---------- highlighting of the block being typed ---------- */
  const KEYWORDS = new Set(('if else for while return const let var function class new await async import from export default ' +
    'try catch throw typeof instanceof in of switch case break continue yield delete void this super null true false undefined ' +
    'interface type extends implements public private protected static readonly enum namespace declare abstract as satisfies ' +
    'def elif lambda pass with raise except finally global nonlocal assert and or not is None True False fn pub impl use mut struct ' +
    'match loop package func go defer chan map range select').split(' '));

  function hlEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function hlCode(line) {
    const out = [];
    const re = /(\/\/[^\n]*|\/\*[^\n]*?\*\/)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$-]*)/g;
    let i = 0, m;
    while ((m = re.exec(line))) {
      if (m.index > i) out.push(hlEsc(line.slice(i, m.index)));
      if (m[1]) out.push('<span class="hl-com">' + hlEsc(m[1]) + '</span>');
      else if (m[2]) out.push('<span class="hl-str">' + hlEsc(m[2]) + '</span>');
      else if (m[3]) out.push('<span class="hl-num">' + hlEsc(m[3]) + '</span>');
      else out.push(KEYWORDS.has(m[4]) ? '<span class="hl-key">' + hlEsc(m[4]) + '</span>' : hlEsc(m[4]));
      i = m.index + m[0].length;
    }
    return out.join('') + hlEsc(line.slice(i));
  }

  function hlInline(raw) {
    let out = '', i = 0, buf = '';
    const flush = () => { if (buf) { out += hlEsc(buf); buf = ''; } };
    while (i < raw.length) {
      const c = raw[i];
      if (c === '`') {
        const j = raw.indexOf('`', i + 1);
        if (j > i) { flush(); out += '<span class="hl-code">' + hlEsc(raw.slice(i, j + 1)) + '</span>'; i = j + 1; continue; }
      }
      if (c === '[' && raw[i + 1] === '[') {
        const j = raw.indexOf(']]', i + 2);
        if (j > i) { flush(); out += '<span class="hl-wiki">' + hlEsc(raw.slice(i, j + 2)) + '</span>'; i = j + 2; continue; }
      }
      if (c === '[') {
        const m = /^\[([^\]\n]*)\]\(([^)\s]*)\)/.exec(raw.slice(i));
        if (m) { flush(); out += '<span class="hl-link">' + hlEsc(m[0]) + '</span>'; i += m[0].length; continue; }
      }
      if (c === '*' && raw[i + 1] === '*') {
        const j = raw.indexOf('**', i + 2);
        if (j > i) { flush(); out += '<span class="hl-b">' + hlEsc(raw.slice(i, j + 2)) + '</span>'; i = j + 2; continue; }
      }
      if (c === '~' && raw[i + 1] === '~') {
        const j = raw.indexOf('~~', i + 2);
        if (j > i) { flush(); out += '<span class="hl-s">' + hlEsc(raw.slice(i, j + 2)) + '</span>'; i = j + 2; continue; }
      }
      if ((c === '*' || c === '_') && (i === 0 || /[\s([{]/.test(raw[i - 1]))) {
        const j = raw.indexOf(c, i + 1);
        if (j > i + 1 && j - i < 180) { flush(); out += '<span class="hl-i">' + hlEsc(raw.slice(i, j + 1)) + '</span>'; i = j + 1; continue; }
      }
      if (c === '#' && (i === 0 || /[\s([{>]/.test(raw[i - 1]))) {
        const m = /^#[\p{L}\p{N}][\p{L}\p{N}/_-]*/u.exec(raw.slice(i));
        if (m) { flush(); out += '<span class="hl-tag">' + hlEsc(m[0]) + '</span>'; i += m[0].length; continue; }
      }
      buf += c;
      i++;
    }
    flush();
    return out;
  }

  // `block` is one block of a note, not a whole file: a first line of --- is a divider, not front matter.
  function hlMarkdown(src) {
    const lines = String(src || '').split('\n');
    const out = [];
    let fence = null;
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      if (fence !== null) {
        if (/^\s*```/.test(line)) { fence = null; out.push('<span class="hl-fence">' + hlEsc(line) + '</span>'); continue; }
        out.push('<span class="hl-codeline">' + hlCode(line) + '</span>');
        continue;
      }
      if (/^\s*```/.test(line)) {
        fence = (/^\s*```\s*([\w+#.-]+)/.exec(line) || [])[1] || '';
        out.push('<span class="hl-fence">' + hlEsc(line) + '</span>');
        continue;
      }
      if (!line) { out.push(''); continue; }
      const h = /^(#{1,6})(\s+)(.*)$/.exec(line);
      if (h) { out.push('<span class="hl-hash">' + hlEsc(h[1]) + '</span>' + hlEsc(h[2]) + '<span class="hl-head">' + hlInline(h[3]) + '</span>'); continue; }
      if (/^\s*((\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/.test(line)) { out.push('<span class="hl-hr">' + hlEsc(line) + '</span>'); continue; }
      const q = /^(\s*>\s?)(.*)$/.exec(line);
      if (q) { out.push('<span class="hl-quotemark">' + hlEsc(q[1]) + '</span><span class="hl-quote">' + hlInline(q[2]) + '</span>'); continue; }
      const li = /^(\s*)([-*+]|\d+[.)])(\s+)(\[[ xX/!-]\]\s+)?(.*)$/.exec(line);
      if (li) {
        out.push(hlEsc(li[1]) + '<span class="hl-list">' + hlEsc(li[2]) + '</span>' + hlEsc(li[3]) +
          (li[4] ? '<span class="hl-task">' + hlEsc(li[4]) + '</span>' : '') + hlInline(li[5]));
        continue;
      }
      if (/^\s*\|.*\|\s*$/.test(line)) {
        out.push(line.split('|').map((part, k, arr) => hlInline(part) + (k < arr.length - 1 ? '<span class="hl-pipe">|</span>' : '')).join(''));
        continue;
      }
      if (/^\s*%%/.test(line) || /%%\s*$/.test(line)) { out.push('<span class="hl-meta">' + hlEsc(line) + '</span>'); continue; }
      out.push(hlInline(line));
    }
    return out.join('\n');
  }


  /* ---------- the parts ---------- */

  const PROPS = 'zenith-note-props';
  const TREE = 'zenith-note-tree';
  const deps = {
    bridge: null,
    notes: () => [],
    folders: () => [],
    groups: () => [],
    brain: () => '',
    changed() {}, reload() {}, navigate() {}, minimize() {}, maximize() {}, close() {},
  };

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const readJson = (key, fallback) => { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v == null ? fallback : v; } catch (e) { return fallback; } };
  const writeJson = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} };
  // the app saves a note without the empty lines around it; the editor keeps them while the caret may be there
  const trimmed = (s) => String(s || '').replace(/^\n+/, '').replace(/\s+$/, '');
  const lowerName = (n) => ({ title: String(n.title || '').toLowerCase(), name: String(n.name || '').toLowerCase(), path: String(n.path || '').replace(/\.md$/i, '').toLowerCase() });

  const ICON = {
    min: '<svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M2.5 6h7"/></svg>',
    max: '<svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="2.4" y="2.4" width="7.2" height="7.2" rx="2"/></svg>',
    restore: '<svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="2.2" y="3.8" width="6" height="6" rx="1.6"/><path d="M4.2 2.4h3.9a1.7 1.7 0 0 1 1.7 1.7V8"/></svg>',
    close: '<svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>',
    trash: '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M6.7 7v3.8M9.3 7v3.8"/></svg>',
    chev: '<svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 2.5L8 6l-3.5 3.5"/></svg>',
  };
  // the same branch connector and plus as the tree of the Brain pane
  const BRANCH = (() => {
    const ROW = 28, TRUNK = 10, END = 22, r = Math.min(7, ROW / 2 - 2), mid = ROW / 2;
    return '<svg class="bt-br" width="' + (END + 2) + '" height="' + ROW + '" aria-hidden="true">' +
      '<path class="s" d="M ' + TRUNK + ' -4 V 0"/>' +
      '<path class="d" d="M ' + TRUNK + ' ' + (mid - r) + ' V ' + ROW + '"/>' +
      '<path class="t" d="M ' + TRUNK + ' 0 V ' + (mid - r) + '"/>' +
      '<path class="c" d="M ' + TRUNK + ' ' + (mid - r) + ' A ' + r + ' ' + r + ' 0 0 0 ' + (TRUNK + r) + ' ' + mid + ' H ' + END + '"/></svg>';
  })();
  const PLUS = '<svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M6 2.2v7.6M2.2 6h7.6"/></svg>';

  const TEMPLATE =
    '<header class="nw-bar">' +
      '<span class="nw-dot" aria-hidden="true"></span>' +
      '<span class="nw-spacer"></span>' +
      '<div class="nw-acts">' +
        '<button type="button" class="nw-icon" data-act="color" title="Note colour" aria-label="Note colour" aria-expanded="false"><span class="nw-colordot"></span></button>' +
        '<button type="button" class="nw-icon nw-del" data-act="delete" title="Delete note" aria-label="Delete note">' + ICON.trash + '</button>' +
      '</div>' +
      '<div class="winctl">' +
        '<button type="button" class="wc-min" data-act="min" title="Minimize" aria-label="Minimize">' + ICON.min + '</button>' +
        '<button type="button" class="wc-max" data-act="max" title="Maximize" aria-label="Maximize">' + ICON.max + '</button>' +
        '<button type="button" class="wc-close" data-act="close" title="Close" aria-label="Close">' + ICON.close + '</button>' +
      '</div>' +
      '<div class="nw-colors" hidden></div>' +
    '</header>' +
    '<div class="nw-main">' +
      '<aside class="nw-side"><nav class="bt nw-tree" aria-label="Notes of this brain"></nav></aside>' +
      '<main class="nw-stage">' +
        '<div class="nw-doc"><div class="nw-col">' +
          '<input class="nw-title" type="text" aria-label="Note title" autocomplete="off" spellcheck="false">' +
          '<div class="nw-props"></div>' +
          '<div class="lp"></div>' +
          '<div class="nw-links" hidden></div>' +
        '</div></div>' +
        '<footer class="nw-foot"><div class="nw-tools"></div><div class="nw-stat"><span class="nw-words">0 words</span><span class="nw-saved">Saved</span></div></footer>' +
      '</main>' +
    '</div>';

  const TOOLS = [
    ['h1', 'H1', 'Heading 1'], ['h2', 'H2', 'Heading 2'], ['bold', 'B', 'Bold (Ctrl+B)'], ['italic', 'I', 'Italic (Ctrl+I)'],
    ['strike', 'S', 'Strikethrough'], ['code', '<>', 'Code'], ['quote', '“', 'Quote'], ['ul', '•', 'List'],
    ['ol', '1.', 'Numbered list'], ['task', '☐', 'Task'], ['link', '↗', 'Link (Ctrl+K)'], ['wiki', '[[', 'Brain link'],
    ['table', '⊞', 'Table'], ['hr', '—', 'Divider'],
  ];


  /* ================================================================
     The files of the brain, as the tree of the Brain pane draws them
     ================================================================ */
  function createTree(host, api) {
    let closed = new Set();
    let drawn = '', seen = new Set(), editing = '', activePath = '', loadedFor = null;

    const loadClosed = () => {
      const brain = api.brain();
      if (loadedFor === brain) return;
      loadedFor = brain;
      const all = readJson(TREE, {});
      closed = new Set(Array.isArray(all[brain]) ? all[brain] : []);
    };
    const saveClosed = () => { const all = readJson(TREE, {}); all[api.brain()] = [...closed]; writeJson(TREE, all); };

    function model(notes, folders) {
      const root = { name: '', path: '', dirs: new Map(), notes: [] };
      const dirOf = (p) => {
        let n = root, acc = '';
        for (const part of p.split('/').filter(Boolean)) {
          acc = acc ? acc + '/' + part : part;
          if (!n.dirs.has(part)) n.dirs.set(part, { name: part, path: acc, dirs: new Map(), notes: [] });
          n = n.dirs.get(part);
        }
        return n;
      };
      for (const f of folders) dirOf(f);
      for (const n of notes) { const at = n.path.lastIndexOf('/'); dirOf(at < 0 ? '' : n.path.slice(0, at)).notes.push(n); }
      const sort = (d) => {
        d.notes.sort((a, b) => (d === root && /^home\.md$/i.test(a.path) ? -1 : d === root && /^home\.md$/i.test(b.path) ? 1 : 0) || String(a.title).localeCompare(String(b.title), undefined, { sensitivity: 'base' }));
        d.dirs = new Map([...d.dirs.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { sensitivity: 'base' })));
        for (const x of d.dirs.values()) sort(x);
      };
      sort(root);
      return root;
    }
    const count = (d) => d.notes.length + [...d.dirs.values()].reduce((n, x) => n + count(x), 0);

    function groupColor(folderPath) {
      for (const g of api.groups()) {
        const m = /^path:"?(.*?)\/?"?$/i.exec(g.query || '');
        if (m && m[1].toLowerCase() === folderPath.toLowerCase()) return g.color;
      }
      return '';
    }
    const dot = (color) => { const i = el('i', 'nw-gdot'); i.dataset.color = color; return i; };

    function signature() {
      return JSON.stringify([api.brain(), api.notes().map((n) => [n.path, n.title, n.color]), api.folders(), api.groups(), activePath, [...closed], editing]);
    }

    // A line of text that turns into an input; calls back with the typed text, or null when cancelled.
    function typeInto(host2, placeholder, onDone) {
      const input = el('input', 'bt-in');
      input.type = 'text';
      input.placeholder = placeholder;
      input.maxLength = 60;
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.setAttribute('aria-label', placeholder);
      let done = false;
      const finish = (commit) => {
        if (done) return;
        done = true;
        editing = '';
        onDone(commit ? input.value.trim() : null);
      };
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      });
      input.addEventListener('blur', () => finish(input.value.trim() !== ''));
      input.addEventListener('click', (e) => e.stopPropagation());
      host2.textContent = '';
      host2.appendChild(input);
      requestAnimationFrame(() => { input.focus(); input.select(); });
    }

    function paint(force) {
      loadClosed();
      const sig = signature();
      if (!force && sig === drawn) return;
      drawn = sig;
      const scroll = host.scrollTop;
      host.textContent = '';
      const now = new Set();
      const root = model(api.notes(), api.folders());
      const labelOf = (n) => n.title || n.name || n.path.slice(n.path.lastIndexOf('/') + 1).replace(/\.md$/i, '');

      const enter = (node, key, delay) => {
        now.add(key);
        if (seen.has(key)) return;
        node.dataset.enter = '';
        if (delay) node.style.animationDelay = delay + 'ms';
        node.addEventListener('animationend', () => { node.removeAttribute('data-enter'); node.style.animationDelay = ''; }, { once: true });
      };

      const toggleDir = (d) => {
        if (closed.has(d.path)) closed.delete(d.path); else closed.add(d.path);
        saveClosed();
        paint(true);
      };

      // a "+" that asks for a name where it stands and makes the note in that folder
      const addRow = (folder, key) => {
        const row = el('div', 'bt-row last');
        const add = el('button', 'bt-item bt-add');
        add.type = 'button';
        add.setAttribute('aria-label', 'New note' + (folder ? ' in ' + folder : ''));
        add.title = 'New note';
        add.innerHTML = BRANCH;
        const lbl = el('span', 'lbl');
        lbl.innerHTML = PLUS;
        add.appendChild(lbl);
        add.addEventListener('click', () => {
          if (add.querySelector('.bt-in')) return;
          editing = key;
          typeInto(lbl, 'Note name', async (text) => {
            lbl.innerHTML = PLUS;
            if (text) await api.create(folder, text);
            paint(true);
          });
        });
        row.appendChild(add);
        return row;
      };

      const fillRows = (container, d, keyBase, fresh) => {
        const entries = [...[...d.dirs.values()].map((x) => ({ dir: x })), ...d.notes.map((n) => ({ note: n }))];
        // the line down to the open note lights up as one trail, from the top to its elbow
        const lit = entries.findIndex((e) => (e.note ? e.note.path === activePath : activePath.startsWith(e.dir.path + '/')));
        entries.forEach((e, i) => {
          const key = e.note ? 'n:' + e.note.path : 'd:' + e.dir.path;
          const row = el('div', 'bt-row');
          if (i < lit) row.dataset.trail = '';
          enter(row, keyBase + key, (fresh ? 50 : 0) + i * 30);
          const item = el('button', 'bt-item');
          item.type = 'button';
          item.innerHTML = BRANCH;
          if (i < lit) { const svg = item.querySelector('.bt-br'); svg.insertBefore(svg.querySelector('.c'), svg.firstChild); }
          const lbl = el('span', 'lbl');
          const lv = el('span', 'lv');
          if (e.note) {
            lbl.textContent = labelOf(e.note);
            item.title = e.note.summary || e.note.path;
            if (e.note.color) lv.appendChild(dot(e.note.color));
            if (e.note.path === activePath) { item.dataset.active = ''; item.setAttribute('aria-current', 'true'); }
            item.addEventListener('click', () => api.open(e.note.path));
            item.append(lbl, lv);
            row.appendChild(item);
          } else {
            const open = !closed.has(e.dir.path);
            item.classList.add('nw-dir');
            if (open) item.dataset.open = '';
            item.setAttribute('aria-expanded', String(open));
            if (i === lit) item.dataset.on = '';
            const color = groupColor(e.dir.path);
            if (color) lbl.appendChild(dot(color));
            lbl.appendChild(document.createTextNode(e.dir.name));
            lv.textContent = String(count(e.dir));
            item.addEventListener('click', () => toggleDir(e.dir));
            item.append(lbl, lv);
            row.appendChild(item);
            if (open) {
              row.classList.add('nw-has-sub');
              const sub = el('div', 'nw-sub');
              fillRows(sub, e.dir, keyBase + key + '/', false);
              row.appendChild(sub);
            }
          }
          container.appendChild(row);
        });
        const folder = d.path;
        const plusKey = keyBase + 'add:' + folder;
        const plus = addRow(folder, plusKey);
        now.add(plusKey);
        container.appendChild(plus);
      };

      const top = el('div', 'bt-root');
      top.appendChild(el('div', 'bt-title', api.brain() || 'Brain'));
      const group = el('div', 'bt-group');
      group.toggleAttribute('data-empty', !root.notes.length && !root.dirs.size);

      // at the top level a note is a line of its own, a folder opens into its notes
      for (const n of root.notes) {
        const key = 'top:n:' + n.path;
        const sec = el('div', 'bt-sec');
        enter(sec, key, 0);
        if (n.path === activePath) sec.dataset.current = '';
        const wrap = el('div', 'bt-head-wrap');
        const head = el('button', 'bt-head');
        head.type = 'button';
        head.title = n.summary || n.path;
        if (n.path === activePath) head.setAttribute('aria-current', 'true');
        head.appendChild(el('span', 'hl', labelOf(n)));
        head.addEventListener('click', () => api.open(n.path));
        wrap.appendChild(head);
        sec.appendChild(wrap);
        group.appendChild(sec);
      }
      for (const d of root.dirs.values()) {
        const key = 'top:d:' + d.path;
        const fresh = !seen.has(key);
        const open = !closed.has(d.path);
        const sec = el('div', 'bt-sec');
        enter(sec, key, 0);
        if (open) sec.dataset.open = '';
        const wrap = el('div', 'bt-head-wrap');
        const head = el('button', 'bt-head');
        head.type = 'button';
        head.setAttribute('aria-expanded', String(open));
        const label = el('span', 'hl');
        const color = groupColor(d.path);
        if (color) label.appendChild(dot(color));
        label.appendChild(document.createTextNode(d.name));
        head.append(label, el('span', 'tag', String(count(d))));
        head.addEventListener('click', () => {
          const isOpen = sec.hasAttribute('data-open');
          if (isOpen) closed.add(d.path); else closed.delete(d.path);
          saveClosed();
          sec.toggleAttribute('data-open', !isOpen);
          head.setAttribute('aria-expanded', String(!isOpen));
          drawn = signature();
        });
        wrap.appendChild(head);
        sec.appendChild(wrap);
        const body = el('div', 'bt-body');
        const fold = el('div', 'bt-fold');
        const rows = el('div', 'bt-tree');
        fold.appendChild(rows);
        body.appendChild(fold);
        sec.appendChild(body);
        fillRows(rows, d, key + '/', fresh);
        group.appendChild(sec);
      }
      // the plus at the end of the top level: a new note beside Home
      {
        const key = 'top:add';
        now.add(key);
        const sec = el('div', 'bt-sec');
        const wrap = el('div', 'bt-head-wrap');
        const add = el('button', 'bt-head bt-add');
        add.type = 'button';
        add.setAttribute('aria-label', 'New note');
        add.title = 'New note';
        const lbl = el('span', 'hl');
        lbl.innerHTML = PLUS;
        add.appendChild(lbl);
        add.addEventListener('click', () => {
          if (add.querySelector('.bt-in')) return;
          editing = key;
          typeInto(lbl, 'Note name', async (text) => {
            lbl.innerHTML = PLUS;
            if (text) await api.create('', text);
            paint(true);
          });
        });
        wrap.appendChild(add);
        sec.appendChild(wrap);
        group.appendChild(sec);
      }

      top.appendChild(group);
      host.appendChild(top);
      seen = now;
      host.scrollTop = scroll;
      if (editing) requestAnimationFrame(() => { const i = host.querySelector('.bt-in'); if (i) i.focus(); });
    }

    return {
      paint,
      setActive(path) {
        activePath = path || '';
        // the folders around the open note are open
        loadClosed();
        let changed = false;
        const parts = activePath.split('/').slice(0, -1);
        for (let k = 1; k <= parts.length; k++) { const f = parts.slice(0, k).join('/'); if (closed.delete(f)) changed = true; }
        if (changed) saveClosed();
        paint();
        requestAnimationFrame(() => { const row = host.querySelector('[data-active], [data-current]'); if (row) row.scrollIntoView({ block: 'nearest' }); });
      },
    };
  }


  /* ================================================================
     The note: blocks that read, and the one being typed in that shows its Markdown
     ================================================================ */
  const OBS = { wiki: true, obsidian: true };
  // an empty line right below one of these belongs to it while the caret is on it, so Enter does not jump
  const EXTEND = new Set(['para', 'list', 'quote', 'callout', 'table']);

  function createEditor(host, hooks) {
    let src = '', blocks = [], active = -1, caret = -1, selEnd = -1;
    let pool = new Map(), busy = false, pressing = false, forced = null;
    let hist = [], hi = -1, histAt = 0;

    const pre = el('pre', 'lp-hl');
    pre.setAttribute('aria-hidden', 'true');
    const ta = el('textarea', 'lp-ta');
    ta.rows = 1;
    ta.spellcheck = false;
    ta.autocapitalize = 'off';
    ta.autocomplete = 'off';
    ta.setAttribute('aria-label', 'Note text');
    const ghost = el('div', 'lp-hl lp-ghost');                 // measures where the caret is
    ghost.setAttribute('aria-hidden', 'true');
    const edit = el('div', 'lp-b lp-edit');
    edit.append(pre, ta, ghost);
    const scroller = () => host.closest('.nw-doc');

    /* ----- the blocks ----- */
    function parse(text, at) {
      const list = ZMD.split(text, OBS);
      let idx = -1;
      if (at >= 0) {
        const p = Math.min(at, text.length);
        idx = list.findIndex((b) => p >= b.from && p <= b.to);
        if (idx < 0) idx = list.length - 1;
        if (idx > 0 && list[idx].type === 'blank' && EXTEND.has(list[idx - 1].type)) {
          list[idx - 1].to = list[idx].to;
          list.splice(idx, 1);
          idx--;
        }
      }
      return { list, idx };
    }

    const known = () => {
      const set = new Set();
      for (const n of hooks.notes()) { const k = lowerName(n); set.add(k.title); set.add(k.name); set.add(k.path); }
      return set;
    };

    function mark(node, have) {
      for (const a of node.querySelectorAll('.md-wikilink')) {
        const target = String(a.dataset.note || '').toLowerCase();
        if (have.has(target)) { a.removeAttribute('data-missing'); a.removeAttribute('title'); }
        else { a.dataset.missing = ''; a.title = 'Create “' + (a.dataset.note || '') + '”'; }
      }
    }

    // ![[Note]] shows the note's text right where it is embedded
    async function embeds(node) {
      for (const b of [...node.querySelectorAll('.md-embed')].slice(0, 3)) {
        const target = String(b.dataset.note || '').toLowerCase();
        const hit = hooks.notes().find((n) => { const k = lowerName(n); return k.title === target || k.name === target || k.path === target; });
        if (!hit || hit.path === hooks.current()) continue;
        let r = null;
        try { r = await hooks.read(hit.path); } catch (e) { r = null; }
        if (!r || !r.ok || !b.isConnected) continue;
        const box = el('div', 'md-embed-box');
        box.appendChild(el('div', 'md-embed-title', r.title));
        const inner = el('div', 'md-embed-body');
        inner.innerHTML = ZMD.render(r.body || '', OBS);
        box.appendChild(inner);
        b.replaceWith(box);
      }
    }

    function renderNode(b, text) {
      const node = el('div', 'lp-b');
      node.dataset.type = b.type;
      if (b.type === 'blank') return node;
      if (b.type === 'comment') { node.appendChild(el('div', 'lp-comment', '%% … %%')); return node; }
      node.innerHTML = ZMD.render(text, OBS);
      return node;
    }
    function finish(node, have) {
      if (node.dataset.type === 'blank' || node.dataset.type === 'comment') return;
      ZMD.paint(node);
      mark(node, have);
      embeds(node);
    }

    // The block with the caret is the textarea; the others are drawn once and kept while their text stays.
    function paint() {
      busy = true;
      const prev = pool;
      pool = new Map();
      const nodes = [], fresh = [];
      blocks.forEach((b, i) => {
        let node;
        if (i === active) {
          node = edit;
          edit.dataset.type = b.type;
          edit.dataset.level = b.level ? String(b.level) : '';
        } else {
          const text = src.slice(b.from, b.to);
          const key = b.type + '\u0000' + text;
          const stock = prev.get(key);
          node = stock && stock.length ? stock.shift() : null;
          if (!node) { node = renderNode(b, text); fresh.push(node); }
          const bucket = pool.get(key);
          if (bucket) bucket.push(node); else pool.set(key, [node]);
        }
        node.dataset.i = String(i);
        nodes.push(node);
      });
      // put them in order, moving as little as possible (the textarea keeps its focus when it does not move)
      let cur = host.firstChild;
      for (const n of nodes) { if (n === cur) cur = cur.nextSibling; else host.insertBefore(n, cur); }
      while (cur) { const next = cur.nextSibling; cur.remove(); cur = next; }
      if (fresh.length) { const have = known(); for (const n of fresh) finish(n, have); }
      if (active >= 0) fill();
      busy = false;
    }

    function fill() {
      const b = blocks[active];
      const text = src.slice(b.from, b.to);
      if (ta.value !== text) ta.value = text;
      pre.innerHTML = hlMarkdown(text) + '\n';
    }

    function placeCaret() {
      const b = blocks[active];
      if (!b) return;
      const len = ta.value.length;
      const s = clamp(caret - b.from, 0, len), e = clamp(selEnd - b.from, 0, len);
      busy = true;
      if (document.activeElement !== ta) ta.focus({ preventScroll: true });
      if (ta.selectionStart !== s || ta.selectionEnd !== e) ta.setSelectionRange(s, e);
      busy = false;
      reveal();
    }

    // where, in px from the top of the block, the caret line starts
    function measure(upTo) {
      ghost.textContent = ta.value.slice(0, upTo);
      const m = document.createElement('span');
      m.textContent = '​';
      ghost.appendChild(m);
      return m.offsetTop;
    }
    const lineHeight = () => parseFloat(getComputedStyle(ta).lineHeight) || 24;
    const onFirstLine = () => measure(ta.selectionStart) - measure(0) < lineHeight() * 0.5;
    const onLastLine = () => measure(ta.value.length) - measure(ta.selectionStart) < lineHeight() * 0.5;

    // the line of the caret stays in view
    function reveal() {
      const box = scroller();
      if (!box || active < 0) return;
      const lh = lineHeight();
      const top = edit.getBoundingClientRect().top + measure(ta.selectionEnd);
      const r = box.getBoundingClientRect();
      if (top < r.top + 12) box.scrollTop -= r.top + 12 - top;
      else if (top + lh > r.bottom - 28) box.scrollTop += top + lh - (r.bottom - 28);
    }

    /* ----- changing the text ----- */
    function sameShape(old, oa) {
      if (old.length !== blocks.length || oa !== active) return false;
      const delta = oa >= 0 ? blocks[oa].to - old[oa].to : 0;
      for (let i = 0; i < old.length; i++) {
        const a = old[i], b = blocks[i];
        if (a.type !== b.type || (a.level || 0) !== (b.level || 0)) return false;
        if (oa < 0) { if (a.from !== b.from || a.to !== b.to) return false; continue; }
        if (i < oa) { if (a.from !== b.from || a.to !== b.to) return false; }
        else if (i === oa) { if (a.from !== b.from) return false; }
        else if (b.from !== a.from + delta || b.to !== a.to + delta) return false;
      }
      return true;
    }

    // A step of the history: the text and where the caret is. Typing in one run is one step; the step that was
    // left keeps the caret it had, so going back to it puts the caret back.
    function remember(force, left) {
      const snap = { src, caret, end: selEnd };
      const now = Date.now();
      if (!force && hi >= 0 && hi === hist.length - 1 && now - histAt < 700) hist[hi] = snap;
      else {
        if (hi >= 0 && left) { hist[hi].caret = left.caret; hist[hi].end = left.end; }
        hist.length = hi + 1;
        hist.push(snap);
        if (hist.length > 300) hist.shift();
        hi = hist.length - 1;
      }
      histAt = now;
    }

    // The text becomes `next`, with the caret at c..e (or nowhere, -1): the blocks are made again, and only
    // what changed is drawn again.
    function commit(next, c, e, opts) {
      const old = blocks, oa = active;
      const left = { caret, end: selEnd };
      src = next;
      caret = c;
      selEnd = e == null ? c : e;
      const r = parse(src, caret);
      blocks = r.list;
      active = r.idx;
      // typing changes only the block being typed in, and nothing else needs drawing again unless the blocks changed;
      // any other change (a ticked task, an undo, a text that came from outside) draws what differs
      if (opts && opts.typing && sameShape(old, oa)) { if (active >= 0) fill(); }
      else paint();
      if (active >= 0 && !(opts && opts.place === false)) placeCaret();
      if (!opts || !opts.quiet) { remember(opts && opts.step, left); hooks.changed(src); }
    }

    // the caret goes to another place (and so to another block)
    function setCaret(c, e) {
      const old = blocks, oa = active;
      caret = c;
      selEnd = e == null ? c : e;
      const r = parse(src, caret);
      blocks = r.list;
      active = r.idx;
      if (!sameShape(old, oa) || old[oa] === undefined) paint();
      else if (active >= 0) fill();
      if (active >= 0) placeCaret();
    }

    function deactivate() {
      if (active < 0) return;
      caret = selEnd = -1;
      const r = parse(src, -1);
      blocks = r.list;
      active = -1;
      paint();
    }

    function onInput() {
      if (active < 0) return;
      const b = blocks[active];
      if (forced) ta.setSelectionRange(Math.min(forced.s, ta.value.length), Math.min(forced.e, ta.value.length));
      commit(src.slice(0, b.from) + ta.value + src.slice(b.to), b.from + ta.selectionStart, b.from + ta.selectionEnd, { typing: true });
    }

    function restore(snap) {
      commit(snap.src, snap.caret, snap.end, { quiet: true, place: true });
      if (snap.caret < 0) deactivate();
      hooks.changed(src);
    }
    function undo() { if (hi > 0) { hi--; restore(hist[hi]); } }
    function redo() { if (hi < hist.length - 1) { hi++; restore(hist[hi]); } }

    /* ----- keys ----- */
    function column() {
      const v = ta.value, s = ta.selectionStart;
      return s - (v.lastIndexOf('\n', s - 1) + 1);
    }
    function up() {
      const to = blocks[active - 1];
      const t = src.slice(to.from, to.to);
      const nl = t.lastIndexOf('\n') + 1;
      setCaret(to.from + nl + Math.min(column(), t.length - nl));
    }
    function down() {
      const to = blocks[active + 1];
      const t = src.slice(to.from, to.to);
      const nl = t.indexOf('\n');
      setCaret(to.from + Math.min(column(), nl < 0 ? t.length : nl));
    }

    ta.addEventListener('input', onInput);
    ta.addEventListener('beforeinput', (e) => {
      if (e.inputType === 'historyUndo') { e.preventDefault(); undo(); }
      else if (e.inputType === 'historyRedo') { e.preventDefault(); redo(); }
    });
    ta.addEventListener('keydown', (e) => {
      if (e.isComposing || active < 0) return;
      const mod = e.ctrlKey || e.metaKey;
      const s = ta.selectionStart, en = ta.selectionEnd, none = s === en;
      if (mod && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
        else if (k === 'y') { e.preventDefault(); redo(); }
        else if (k === 'b') { e.preventDefault(); act('bold'); }
        else if (k === 'i') { e.preventDefault(); act('italic'); }
        else if (k === 'k') { e.preventDefault(); act('link'); }
        return;
      }
      const plain = !e.shiftKey && !e.altKey && none;
      if (e.key === 'ArrowUp' && plain && onFirstLine()) {
        e.preventDefault();
        if (active > 0) up(); else if (hooks.top) hooks.top();
      } else if (e.key === 'ArrowDown' && plain && onLastLine()) {
        if (active < blocks.length - 1) { e.preventDefault(); down(); }
      } else if (e.key === 'ArrowLeft' && plain && s === 0 && active > 0) {
        e.preventDefault();
        setCaret(blocks[active - 1].to);
      } else if (e.key === 'ArrowRight' && plain && s === ta.value.length && active < blocks.length - 1) {
        e.preventDefault();
        setCaret(blocks[active + 1].from);
      } else if (e.key === 'Backspace' && plain && s === 0 && blocks[active].from > 0) {
        e.preventDefault();
        const p = blocks[active].from;
        commit(src.slice(0, p - 1) + src.slice(p), p - 1, p - 1, { place: true, step: true });
      } else if (e.key === 'Delete' && plain && s === ta.value.length && blocks[active].to < src.length) {
        e.preventDefault();
        const p = blocks[active].to;
        commit(src.slice(0, p) + src.slice(p + 1), p, p, { place: true, step: true });
      } else if (e.key === 'Tab') {
        e.preventDefault();
        if (s !== en && ta.value.slice(s, en).includes('\n')) indentLines(!e.shiftKey);
        else if (!e.shiftKey) replaceRange(s, en, '  ', s + 2, s + 2);
      } else if (e.key === 'Enter' && !e.shiftKey) {
        const v = ta.value;
        const ls = v.lastIndexOf('\n', s - 1) + 1;
        const m = /^(\s*)([-*+]|\d+[.)])(\s+)(\[[ xX/!-]\]\s+)?(.*)$/.exec(v.slice(ls, s));
        if (!m) return;
        e.preventDefault();
        if (!m[5].trim()) { replaceRange(ls, s, '', ls, ls); return; }
        const next = m[2].match(/^\d/) ? (parseInt(m[2], 10) + 1) + '. ' : m[2] + ' ';
        const text = '\n' + m[1] + next + (m[4] ? '[ ] ' : '');
        replaceRange(s, s, text, s + text.length, s + text.length);
      }
    });
    ta.addEventListener('blur', () => {
      if (busy || pressing) return;
      // focus that went to the title or the tree ends the typing; a window that merely lost the focus keeps it
      setTimeout(() => { if (busy || pressing || active < 0 || document.activeElement === ta || !document.hasFocus()) return; deactivate(); }, 0);
    });
    ta.addEventListener('keyup', () => { if (active >= 0) { caret = blocks[active].from + ta.selectionStart; selEnd = blocks[active].from + ta.selectionEnd; } });
    ta.addEventListener('click', () => { if (active >= 0) { caret = blocks[active].from + ta.selectionStart; selEnd = blocks[active].from + ta.selectionEnd; } });

    /* ----- clicking what reads ----- */
    // where in the Markdown of a block a click on its drawn form lands: the text nodes are walked in order
    // against the source, so a repeated word finds its own place
    function sourceOffset(node, text, x, y) {
      let range = null;
      if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(x, y);
      else if (document.caretPositionFromPoint) {
        const p = document.caretPositionFromPoint(x, y);
        if (p) { range = document.createRange(); range.setStart(p.offsetNode, p.offset); }
      }
      if (!range || !node.contains(range.startContainer)) return text.length;
      const target = range.startContainer;
      if (target.nodeType !== 3) return text.length;
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      let cursor = 0, n;
      while ((n = walker.nextNode())) {
        const at = text.indexOf(n.data, cursor);
        if (n === target) return clamp((at < 0 ? cursor : at) + range.startOffset, 0, text.length);
        if (at >= 0) cursor = at + n.data.length;
      }
      return text.length;
    }

    function toggleTask(i, nth) {
      const b = blocks[i];
      const text = src.slice(b.from, b.to);
      let k = -1;
      // A click ticks an open, started or blocked box and clears a done or dropped one.
      const next = text.replace(/^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX/!-])(\]\s)/gm, (m, a, c, d) => (++k === nth ? a + (c === ' ' || c === '/' || c === '!' ? 'x' : ' ') + d : m));
      if (next === text) return;
      commit(src.slice(0, b.from) + next + src.slice(b.to), active >= 0 ? caret : -1, active >= 0 ? selEnd : -1, { place: active >= 0, step: true });
    }

    host.addEventListener('mousedown', () => { pressing = true; document.addEventListener('mouseup', () => setTimeout(() => { pressing = false; }, 0), { once: true }); });
    host.addEventListener('click', (e) => {
      const t = e.target;
      if (t.closest('.lp-edit')) return;
      if (t.closest('.md-callout[data-fold] > .md-callout-title, .md-copy, .md-file, .md-img, .md-dg')) return;
      const link = t.closest('.md-wikilink');
      if (link) { e.preventDefault(); const target = String(link.dataset.note || '').trim(); if (target) hooks.link(target); return; }
      if (t.closest('a')) return;
      const node = t.closest('.lp-b');
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString()) { if (active >= 0 && document.activeElement !== ta) deactivate(); return; }
      if (!node) { if (t === host || host.contains(t)) setCaret(src.length); return; }
      const i = Number(node.dataset.i);
      const b = blocks[i];
      if (!b) return;
      const task = t.closest('.md-task');
      if (task) {
        const all = [...node.querySelectorAll('.md-task')];
        toggleTask(i, all.indexOf(task));
        return;
      }
      setCaret(b.from + sourceOffset(node, src.slice(b.from, b.to), e.clientX, e.clientY));
    });

    /* ----- formatting ----- */
    // Replaces a range of the block's text. Where the caret ends up is given, because a browser does not always
    // leave it where the edit says (after a deletion it may stand before the line break): the input handler
    // takes it from `forced` instead of asking the textarea.
    function replaceRange(start, end, text, selStart, selEnd2) {
      ta.focus();
      ta.setSelectionRange(start, end);
      forced = typeof selStart === 'number' ? { s: selStart, e: selEnd2 == null ? selStart : selEnd2 } : null;
      let ok = false;
      try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
      if (!ok) {
        ta.setRangeText(text, start, end, 'end');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      }
      forced = null;
      if (typeof selStart === 'number') {
        ta.setSelectionRange(selStart, selEnd2 == null ? selStart : selEnd2);
        if (active >= 0) { caret = blocks[active].from + ta.selectionStart; selEnd = blocks[active].from + ta.selectionEnd; }
      }
    }
    function wrap(before, after, placeholder) {
      const s = ta.selectionStart, e = ta.selectionEnd;
      const sel = ta.value.slice(s, e) || placeholder || '';
      replaceRange(s, e, before + sel + after, s + before.length, s + before.length + sel.length);
    }
    function lineSpan() {
      const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
      const ls = v.lastIndexOf('\n', s - 1) + 1;
      let le = v.indexOf('\n', e);
      if (le < 0) le = v.length;
      return { v, ls, le };
    }
    function prefixLines(prefix) {
      const { v, ls, le } = lineSpan();
      const lines = v.slice(ls, le).split('\n');
      const next = lines.every((l) => !l.trim() || l.startsWith(prefix))
        ? lines.map((l) => (l.startsWith(prefix) ? l.slice(prefix.length) : l)).join('\n')
        : lines.map((l, i) => (l.trim() ? (prefix === '1. ' ? (i + 1) + '. ' : prefix) + l : l)).join('\n');
      replaceRange(ls, le, next, ls, ls + next.length);
    }
    function indentLines(add) {
      const { v, ls, le } = lineSpan();
      const next = v.slice(ls, le).split('\n').map((l) => {
        if (!l.trim()) return l;
        if (add) return '  ' + l;
        return l.startsWith('  ') ? l.slice(2) : l.startsWith('\t') ? l.slice(1) : l;
      }).join('\n');
      replaceRange(ls, le, next, ls, ls + next.length);
    }
    function heading(level) {
      const v = ta.value, s = ta.selectionStart;
      const ls = v.lastIndexOf('\n', s - 1) + 1;
      let le = v.indexOf('\n', s);
      if (le < 0) le = v.length;
      const line = v.slice(ls, le);
      const prefix = '#'.repeat(level) + ' ';
      const next = line.startsWith(prefix) ? line.replace(/^#{1,6}\s+/, '') : prefix + line.replace(/^#{1,6}\s+/, '');
      replaceRange(ls, le, next, ls + next.length, ls + next.length);
    }
    function act(fmt) {
      if (active < 0) setCaret(src.length);
      if (active < 0) return;
      const s = ta.selectionStart, e = ta.selectionEnd;
      switch (fmt) {
        case 'h1': heading(1); break;
        case 'h2': heading(2); break;
        case 'bold': wrap('**', '**', 'bold'); break;
        case 'italic': wrap('*', '*', 'italic'); break;
        case 'strike': wrap('~~', '~~', 'text'); break;
        case 'code': {
          const sel = ta.value.slice(s, e);
          if (/\n/.test(sel)) replaceRange(s, e, '```\n' + sel + '\n```', s + 4, s + 4 + sel.length); else wrap('`', '`', 'code');
          break;
        }
        case 'quote': prefixLines('> '); break;
        case 'ul': prefixLines('- '); break;
        case 'ol': prefixLines('1. '); break;
        case 'task': prefixLines('- [ ] '); break;
        case 'link': { const sel = ta.value.slice(s, e) || 'text'; replaceRange(s, e, '[' + sel + '](url)', s + sel.length + 3, s + sel.length + 6); break; }
        case 'wiki': wrap('[[', ']]', 'Note'); break;
        case 'table': { const t = '\n| Column | Column |\n| -- | -- |\n|  |  |\n'; replaceRange(s, e, t, s + t.length, s + t.length); break; }
        case 'hr': replaceRange(s, e, '\n---\n', s + 5, s + 5); break;
        default: break;
      }
    }

    // when the page gets wider or narrower, tables decide again whether they fit
    if (window.ResizeObserver) {
      let t = 0;
      new ResizeObserver(() => { clearTimeout(t); t = setTimeout(() => { for (const n of host.querySelectorAll('.lp-b[data-type="table"]')) ZMD.paint(n); }, 120); }).observe(host);
    }

    return {
      // a whole new text, nothing active
      set(text) {
        src = String(text || '').replace(/\r\n?/g, '\n');
        caret = selEnd = -1;
        active = -1;
        blocks = parse(src, -1).list;
        hist = [{ src, caret: -1, end: -1 }];
        hi = 0;
        paint();
      },
      // the text changed behind the editor's back (an agent wrote): the caret stays where it was
      replace(text) {
        const next = String(text || '').replace(/\r\n?/g, '\n');
        if (next === src) return;
        const had = active >= 0 && document.activeElement === ta;
        // the caret keeps its place in the text it was in: what changed before it moves it along
        let pre = 0;
        while (pre < src.length && pre < next.length && src[pre] === next[pre]) pre++;
        let suf = 0;
        while (suf < src.length - pre && suf < next.length - pre && src[src.length - 1 - suf] === next[next.length - 1 - suf]) suf++;
        const move = (n) => (n <= pre ? n : n >= src.length - suf ? n + next.length - src.length : Math.min(n, next.length - suf));
        commit(next, had ? clamp(move(caret), 0, next.length) : -1, had ? clamp(move(selEnd), 0, next.length) : -1, { quiet: true, place: had });
      },
      value: () => src,
      isActive: () => active >= 0,
      focusEnd: () => setCaret(src.length),
      focusStart: () => setCaret(0),
      blur: () => { if (active >= 0) { ta.blur(); deactivate(); } },
      relink() { const have = known(); for (const n of host.querySelectorAll('.lp-b')) if (n !== edit) mark(n, have); },
      act,
      undo, redo,
    };
  }


  /* ================================================================
     The window
     ================================================================ */
  function createWindow() {
    const root = el('div', 'nw');
    root.id = 'nw';
    root.tabIndex = -1;
    root.setAttribute('aria-label', 'Note');
    root.innerHTML = TEMPLATE;
    const q = (s) => root.querySelector(s);
    const ui = {
      dot: q('.nw-dot'), colorBtn: q('[data-act="color"]'), colorDot: q('.nw-colordot'), colors: q('.nw-colors'),
      delBtn: q('[data-act="delete"]'), maxBtn: q('[data-act="max"]'),
      title: q('.nw-title'), props: q('.nw-props'), lp: q('.lp'), links: q('.nw-links'), doc: q('.nw-doc'),
      tools: q('.nw-tools'), words: q('.nw-words'), saved: q('.nw-saved'), tree: q('.nw-tree'),
    };
    const w = { root, note: null, brain: '', dirty: false, closed: false };
    let saveTimer = 0, saving = false, saveAgain = false, deleteArmed = false, deleteTimer = 0, originalTitle = '';

    const editor = createEditor(ui.lp, {
      notes: () => deps.notes(),
      read: (p) => deps.bridge.read(w.brain, p),
      current: () => (w.note ? w.note.path : ''),
      changed(text) {
        if (!w.note) return;
        w.note.body = text;
        updateStats();
        markDirty();
      },
      link: (target) => followLink(target),
      top() { ui.title.focus(); const n = ui.title.value.length; ui.title.setSelectionRange(n, n); },
    });
    const tree = createTree(ui.tree, {
      brain: () => w.brain || deps.brain(),
      notes: () => deps.notes(),
      folders: () => deps.folders(),
      groups: () => deps.groups(),
      open: (p) => openPath(p),
      create: async (folder, title) => {
        if (w.dirty) await w.save();
        let r = null;
        try { r = await deps.bridge.create({ brain: w.brain, title, folder }); } catch (e) { r = null; }
        if (!r || !r.ok) { setSaved((r && r.error) || 'Not made', 'error'); return; }
        await deps.reload();
        const full = await deps.bridge.read(w.brain, r.path);
        if (full && full.ok) { w.load({ ...full, brain: w.brain }, {}); deps.navigate(r.path); w.focusEditor(false); }
      },
    });
    w.tree = tree;

    // what the page asks of the window
    w.setMaximized = (on) => {
      root.toggleAttribute('data-max', on);
      ui.maxBtn.innerHTML = on ? ICON.restore : ICON.max;
      ui.maxBtn.title = on ? 'Restore' : 'Maximize';
      ui.maxBtn.setAttribute('aria-label', ui.maxBtn.title);
    };
    w.focusEditor = (fresh) => { if (fresh) { ui.title.focus(); ui.title.select(); } else editor.focusEnd(); };

    /* ----- saving ----- */
    function setSaved(text, kind) {
      ui.saved.textContent = text;
      if (kind) ui.saved.dataset.kind = kind; else delete ui.saved.dataset.kind;
      ui.saved.title = kind === 'error' ? text : '';
    }
    function markDirty() {
      if (!w.note) return;
      w.dirty = true;
      setSaved('Saving…', 'pending');
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => w.save(), 600);
    }
    w.save = async () => {
      const note = w.note;
      if (!note) return;
      clearTimeout(saveTimer);
      saveTimer = 0;
      if (!w.dirty) return;
      if (saving) { saveAgain = true; return; }
      const snap = { brain: w.brain, path: note.path, title: ui.title.value.trim(), color: note.color || '', body: editor.value(), autoSummary: true };
      saving = true;
      setSaved('Saving…', 'pending');
      let r = null;
      try { r = await deps.bridge.write(snap); } catch (e) { r = { ok: false, error: 'Could not save.' }; }
      saving = false;
      if (!w.note || w.note.path !== snap.path) return;
      if (r && r.ok) {
        w.dirty = snap.body !== editor.value() || snap.color !== (note.color || '');
        note.updated = r.updated || note.updated;
        note.title = r.title || note.title;
        note.tags = Array.isArray(r.tags) ? r.tags : note.tags;
        note.summary = r.summary || '';
        if (ui.title.value.trim() !== note.title && document.activeElement !== ui.title) ui.title.value = note.title;
        paintMeta();
        setSaved(w.dirty ? 'Saving…' : 'Saved', w.dirty ? 'pending' : '');
        deps.changed();
      } else {
        setSaved((r && r.error) || 'Not saved', 'error');
      }
      if (saveAgain || w.dirty) { saveAgain = false; if (w.dirty && !(r && !r.ok)) w.save(); }
    };

    /* ----- what the window shows ----- */
    w.load = (r, opts) => {
      if (w.note && w.dirty) w.save();
      w.note = {
        path: r.path, title: r.title || '', tags: Array.isArray(r.tags) ? r.tags.slice() : [], color: r.color || '',
        body: r.body || '', updated: r.updated || '', summary: r.summary || '', links: r.links || [],
      };
      w.brain = r.brain || w.brain;
      originalTitle = w.note.title;
      w.dirty = false; saving = false; saveAgain = false;
      deleteArmed = false;
      ui.delBtn.removeAttribute('data-armed');
      ui.delBtn.title = 'Delete note';
      hideColors();
      editor.set(w.note.body);
      paintMeta();
      paintBacklinks();
      updateStats();
      setSaved('Saved');
      paintColors();
      ui.doc.scrollTop = 0;
      swapIn();
      tree.setActive(w.note.path);
      void opts;
    };

    // a note comes into focus: a new window, and a note opened in place of another, both blur in
    function swapIn() {
      const col = root.querySelector('.nw-col');
      if (!col || !col.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      col.animate(
        [{ opacity: 0, filter: 'blur(5px)', transform: 'translateY(6px)' }, { opacity: 1, filter: 'blur(0px)', transform: 'none' }],
        { duration: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    }

    function paintMeta() {
      const n = w.note;
      if (document.activeElement !== ui.title) ui.title.value = n.title;
      root.dataset.color = n.color || '';
      ui.dot.dataset.color = n.color || '';
      ui.colorDot.dataset.color = n.color || '';
      root.setAttribute('aria-label', n.title || 'Note');
      document.title = n.title || 'Note';
      paintProps();
    }

    // Obsidian's properties block: what the note says about itself, above the text
    function paintProps() {
      const n = w.note, box = ui.props;
      box.textContent = '';
      const rows = [];
      if (n.summary) rows.push(['summary', n.summary]);
      if (n.tags && n.tags.length) rows.push(['tags', n.tags]);
      if (n.color) rows.push(['color', n.color]);
      if (n.updated) rows.push(['updated', n.updated]);
      box.hidden = !rows.length;
      if (!rows.length) return;
      const closed = readJson(PROPS, false) === true;
      box.toggleAttribute('data-closed', closed);
      const head = el('button', 'nw-props-head');
      head.type = 'button';
      head.setAttribute('aria-expanded', String(!closed));
      head.innerHTML = '<span class="nw-props-chev">' + ICON.chev + '</span>';
      head.appendChild(el('span', '', 'Properties'));
      head.addEventListener('click', () => {
        const now = !box.hasAttribute('data-closed');
        box.toggleAttribute('data-closed', now);
        head.setAttribute('aria-expanded', String(!now));
        writeJson(PROPS, now);
      });
      box.appendChild(head);
      const list = el('div', 'nw-props-list');
      for (const [key, value] of rows) {
        const row = el('div', 'nw-prop');
        row.appendChild(el('span', 'nw-prop-key', key));
        const val = el('span', 'nw-prop-val');
        if (key === 'tags') for (const t of value) val.appendChild(el('span', 'md-tag', '#' + t));
        else if (key === 'color') { const dot = el('i', 'nw-prop-dot'); dot.dataset.color = value; val.append(dot, document.createTextNode(value)); }
        else val.textContent = value;
        row.appendChild(val);
        list.appendChild(row);
      }
      box.appendChild(list);
    }

    function paintBacklinks() {
      const me = w.note;
      const meName = me.path.slice(me.path.lastIndexOf('/') + 1).replace(/\.md$/i, '').toLowerCase();
      const from = deps.notes().filter((n) => n.path !== me.path && (n.links || []).some((l) => {
        const t = String(l).toLowerCase();
        return t === String(me.title || '').toLowerCase() || t === meName || t === me.path.replace(/\.md$/i, '').toLowerCase();
      }));
      ui.links.textContent = '';
      if (!from.length) { ui.links.hidden = true; return; }
      ui.links.hidden = false;
      ui.links.appendChild(el('span', 'nw-links-label', 'Linked from'));
      for (const n of from.slice(0, 10)) {
        const b = el('button', 'nw-backlink', n.title);
        b.type = 'button';
        b.title = n.summary || n.path;
        b.addEventListener('click', () => openPath(n.path));
        ui.links.appendChild(b);
      }
    }

    // Counting the words of the whole note costs about a quarter of what a keystroke otherwise draws, and the
    // count is the same for every key of a run: it is worked out once, when the typing pauses.
    const STATS_DELAY = 120;
    let statsTimer = 0;
    function updateStats() {
      if (!w.note) return;
      clearTimeout(statsTimer);
      statsTimer = setTimeout(paintStats, STATS_DELAY);
    }
    function paintStats() {
      statsTimer = 0;
      if (!w.note) return;
      const words = (String(editor.value()).match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu) || []).length;
      ui.words.textContent = words + (words === 1 ? ' word' : ' words');
    }

    async function openPath(path) {
      if (!path || !w.note || path === w.note.path) return;
      if (w.dirty) await w.save();
      const r = await deps.bridge.read(w.brain, path);
      if (r && r.ok) { w.load({ ...r, brain: w.brain }, {}); deps.navigate(path); }
    }

    // a [[link]] opens its note; one to a note that does not exist yet makes it
    async function followLink(target) {
      const lower = target.toLowerCase();
      const hit = deps.notes().find((n) => { const k = lowerName(n); return k.title === lower || k.name === lower || k.path === lower; });
      if (hit) { openPath(hit.path); return; }
      let r = null;
      try { r = await deps.bridge.create({ brain: w.brain, title: target }); } catch (err) { r = null; }
      if (r && r.ok) {
        if (w.dirty) await w.save();
        await deps.reload();
        const full = await deps.bridge.read(w.brain, r.path);
        if (full && full.ok) { w.load({ ...full, brain: w.brain }, {}); deps.navigate(r.path); w.focusEditor(false); }
      }
    }

    // the formatting tools
    for (const [id, label, title] of TOOLS) {
      const b = el('button', 'nw-tool', label);
      b.type = 'button';
      b.dataset.fmt = id;
      b.title = title;
      b.setAttribute('aria-label', title);
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => editor.act(id));
      ui.tools.appendChild(b);
    }

    /* ----- the colour of a note ----- */
    function paintColors() {
      ui.colors.textContent = '';
      const none = el('button', 'nw-swatch nw-swatch-none');
      none.type = 'button'; none.title = 'No colour'; none.setAttribute('aria-label', 'No colour');
      none.addEventListener('click', () => applyColor(''));
      ui.colors.appendChild(none);
      for (const color of COLORS) {
        const b = el('button', 'nw-swatch');
        b.type = 'button';
        b.dataset.color = color;
        b.title = color[0].toUpperCase() + color.slice(1);
        b.setAttribute('aria-label', b.title);
        if (w.note && w.note.color === color) b.dataset.on = '';
        b.addEventListener('click', () => applyColor(color));
        ui.colors.appendChild(b);
      }
    }
    function applyColor(color) {
      if (!w.note) return;
      w.note.color = color || '';
      paintMeta();
      paintColors();
      hideColors();
      markDirty();
    }
    function hideColors() { ui.colors.hidden = true; ui.colorBtn.setAttribute('aria-expanded', 'false'); }
    function showColors() { paintColors(); ui.colors.hidden = false; ui.colorBtn.setAttribute('aria-expanded', 'true'); }

    /* ----- events ----- */
    root.addEventListener('click', async (e) => {
      const actEl = e.target.closest('[data-act]');
      if (actEl) {
        const what = actEl.dataset.act;
        if (what === 'min') deps.minimize();
        else if (what === 'max') deps.maximize();
        else if (what === 'close') deps.close();
        else if (what === 'color') { if (ui.colors.hidden) showColors(); else hideColors(); }
        else if (what === 'delete') {
          if (!w.note) return;
          if (!deleteArmed) {
            deleteArmed = true;
            ui.delBtn.dataset.armed = '';
            ui.delBtn.title = 'Click again to delete';
            deleteTimer = setTimeout(() => { deleteArmed = false; ui.delBtn.removeAttribute('data-armed'); ui.delBtn.title = 'Delete note'; }, 2400);
            return;
          }
          clearTimeout(deleteTimer);
          deleteArmed = false;
          ui.delBtn.removeAttribute('data-armed');
          let r = null;
          try { r = await deps.bridge.remove(w.brain, w.note.path); } catch (err) { r = null; }
          if (r && r.ok) { w.dirty = false; deps.close(); }
          else setSaved((r && r.error) || 'Not removed', 'error');
        }
        return;
      }
      // the empty space around the text is part of the text: a click there goes to its end
      if (e.target === ui.doc || e.target.classList.contains('nw-col')) editor.focusEnd();
    });
    ui.title.addEventListener('input', () => { if (w.note) { w.note.title = ui.title.value; markDirty(); } });
    ui.title.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || (e.key === 'ArrowDown' && ui.title.selectionStart === ui.title.value.length)) { e.preventDefault(); editor.focusStart(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ui.title.value = originalTitle; if (w.note) w.note.title = originalTitle; ui.title.blur(); }
    });
    root.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape') {
        if (!ui.colors.hidden) { e.preventDefault(); hideColors(); return; }
        if (e.defaultPrevented) return;
        e.preventDefault();
        if (editor.isActive()) { editor.blur(); root.focus({ preventScroll: true }); return; }
        deps.close();
      } else if (mod && (e.key === 's' || e.key === 'S')) { e.preventDefault(); w.save(); }
    });
    document.addEventListener('pointerdown', (e) => {
      if (ui.colors.hidden || root.hidden) return;
      if (ui.colors.contains(e.target) || ui.colorBtn.contains(e.target)) return;
      hideColors();
    });

    // a re-read of the note: what an agent wrote meanwhile shows without closing the window
    w.refresh = async () => {
      if (!w.note || w.dirty || saving || w.closed) return;
      let r = null;
      try { r = await deps.bridge.read(w.brain, w.note.path); } catch (e) { r = null; }
      if (!w.note || w.dirty || saving || !r || !r.ok) return;
      editor.relink();
      paintBacklinks();
      tree.paint();
      if (trimmed(r.body) === trimmed(editor.value()) && r.title === w.note.title && r.color === w.note.color && r.updated === w.note.updated) return;
      w.note = { ...w.note, title: r.title, tags: r.tags || [], color: r.color || '', body: r.body || '', updated: r.updated || '', summary: r.summary || '', links: r.links || [] };
      if (trimmed(r.body) !== trimmed(editor.value())) editor.replace(r.body || '');
      paintMeta();
      updateStats();
    };

    return w;
  }


  /* ---------- the page ---------- */
  async function start() {
    const shell = window.zenith || null;
    const note = shell && shell.note;
    const html = document.documentElement;
    // the theme follows the main window (they share the browser storage)
    const applyTheme = () => {
      let t = null;
      try { t = localStorage.getItem('zenith-theme'); } catch (e) {}
      if (t === 'light' || t === 'dark') html.dataset.theme = t; else delete html.dataset.theme;
    };
    applyTheme();
    addEventListener('storage', (e) => { if (e.key === 'zenith-theme') applyTheme(); });
    if (!note) return;
    const ctx = await note.context();
    if (!ctx) return;

    let notes = [], folders = [], groups = [], closing = false;
    const loadNotes = async () => {
      const [data, g] = await Promise.all([note.list().catch(() => null), (note.groups ? note.groups() : Promise.resolve(null)).catch(() => null)]);
      if (data && Array.isArray(data.notes)) { notes = data.notes; folders = Array.isArray(data.folders) ? data.folders : []; }
      if (g && Array.isArray(g.groups)) groups = g.groups;
    };
    await loadNotes();
    Object.assign(deps, {
      bridge: { read: (_b, p) => note.read(p), write: (s) => note.write(s), create: (o) => note.create(o), remove: (_b, p) => note.remove(p) },
      notes: () => notes,
      folders: () => folders,
      groups: () => groups,
      brain: () => ctx.brain,
      reload: loadNotes,
      changed: () => { loadNotes().then(() => { w.tree.paint(); }); },
      navigate: (p) => note.navigate(p),
      minimize: () => shell.window.minimize(),
      maximize: () => shell.window.toggleMaximize(),
      // the window blurs away before it closes (the note is saved by the main process as it closes)
      close: () => {
        if (closing) return;
        closing = true;
        const root = w && w.root;
        if (!root || !root.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) { shell.window.close(); return; }
        let done = false;
        const finish = () => { if (!done) { done = true; shell.window.close(); } };
        // the blur is on what is in the window, the fade on the window: a blurred box with a solid background would
        // get soft borders against the edge of the screen
        const timing = { duration: 200, easing: 'ease-in', fill: 'forwards' };
        for (const part of root.querySelectorAll('.nw-bar, .nw-main')) part.animate([{ filter: 'blur(0px)' }, { filter: 'blur(6px)' }], timing);
        const out = root.animate([{ opacity: 1 }, { opacity: 0 }], timing);
        out.onfinish = finish;
        setTimeout(finish, 450);
      },
    });

    const w = createWindow();
    document.getElementById('nwRoot').appendChild(w.root);
    w.brain = ctx.brain;
    const r = await note.read(ctx.path);
    if (!r || !r.ok) {
      document.title = 'Note';
      document.getElementById('nwRoot').textContent = (r && r.error) || 'This note could not be opened.';
      return;
    }
    w.load({ ...r, brain: ctx.brain }, {});
    if (ctx.edit) w.focusEditor(ctx.fresh); else w.root.focus({ preventScroll: true });

    shell.window.onState(({ maximized }) => w.setMaximized(Boolean(maximized)));
    // closing the window (any way) asks for what is unsaved first
    note.onFlush(async () => { try { await w.save(); } catch (e) {} note.flushed(); });
    // the main window asked for this note again, to edit it
    note.onEdit(({ fresh }) => { w.focusEditor(fresh); });
    // what an agent writes meanwhile shows without closing the window
    let t = 0;
    shell.brain.onChange(() => {
      clearTimeout(t);
      t = setTimeout(async () => { await loadNotes(); w.refresh(); }, 160);
    });
  }

  start();
})();
