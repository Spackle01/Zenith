(() => {
  'use strict';
  const q = (id) => document.getElementById(id);
  const appEl = document.querySelector('.app');
  const leftPane = q('skillcreatorLeftPane');
  const midPane = q('skillcreatorMidPane');
  if (!leftPane || !midPane) return;

  const api = () => window.zenith && window.zenith.skills;
  let activeStudio = appEl?.dataset.studio || 'base';
  let allSkills = [];
  let visibleSkills = [];
  let expandedGroups = new Set(['Engineering', 'Design & Media', 'Workflow & Planning']);
  let filterKind = 'all';
  let searchQuery = '';

  // Multi-tab state: [{ key, id, path, displayName, content, savedContent, fm, bodyHtml, isMd, isCustom, dirty }]
  let openTabs = [];
  let activeTabKey = null;
  let tabsScrollLeft = 0;
  let shouldScrollActiveTab = false;

  const isCustomSkill = (k) => Boolean(k && k.source === 'extension' && !k.plugin);
  const isCustomId = (id) => isCustomSkill(allSkills.find((s) => s.id === id));

  let showGithubBar = false;
  let githubUrl = '';
  let showNewBar = false;
  let newSkillName = '';
  let statusMsg = '';
  let statusKind = '';
  let searchTimer = null;
  let autosaveTimer = null;

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const ICO_CHEV = '<svg class="sc-chev" width="11" height="11" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 2.5 8 6 4.5 9.5"/></svg>';
  const ICO_FOLDER = '<svg class="sc-ico sc-ico-folder" width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4.2A1.7 1.7 0 0 1 3.7 2.5h2.6l1.5 1.6h4.5A1.7 1.7 0 0 1 14 5.8v5.9a1.8 1.8 0 0 1-1.8 1.8H3.8A1.8 1.8 0 0 1 2 11.7z"/></svg>';
  const ICO_FILE = '<svg class="sc-ico sc-ico-file" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.2h5.2L12.5 5.5v8.3H4z"/><path d="M9 2.2v3.5h3.5"/></svg>';

  const tabKey = (id, relPath) => `${id}::${relPath || 'SKILL.md'}`;

  function displayFileName(id, relPath) {
    const p = String(relPath || 'SKILL.md');
    if (p.toLowerCase() === 'skill.md') return `${id}.md`;
    const parts = p.split('/');
    return parts[parts.length - 1] || `${id}.md`;
  }

  function isMarkdownPath(relPath) {
    return /\.md$/i.test(String(relPath || 'SKILL.md'));
  }

  // Categorize ALL skills (built-in + custom) into clean domain folders (never a separate "Custom" bucket)
  function parseCategoryString(raw) {
    const parts = String(raw || '')
      .split('/')
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    if (!parts.length) return null;
    if (/^(custom|custom skills|customs|my skills)$/i.test(parts[0])) return null;
    return { group: parts[0], sub: parts[1] || '' };
  }

  function categorizeSkill(k) {
    if (k.plugin) return { group: 'Plugins', sub: String(k.plugin) };
    const explicit = parseCategoryString(k.explicitCategory || k.category);
    if (explicit) return explicit;
    const hay = `${k.id} ${k.title || ''} ${(k.tags || []).join(' ')} ${k.use || ''}`.toLowerCase();
    if (/\b(brain|memory|vault|recall|wikilinks?|notes?)\b/.test(hay)) {
      return { group: 'Brain & Memory', sub: '' };
    }
    if (/\b(remotion|motion|video|film|animat\w*|audio|3d|three|threejs|shaders?|webgl)\b/.test(hay)) {
      return { group: 'Design & Media', sub: 'Motion & Video' };
    }
    if (/\b(slides?|decks?|demos?|stageshow|pptx|present\w*|mockups?)\b/.test(hay)) {
      return { group: 'Design & Media', sub: 'Decks & Demos' };
    }
    if (/\b(design|ui|ux|css|colors?|typo\w*|fonts?|poster|brand|visual|a11y|accessib\w*|layout|components?|svg|icons?|canvas)\b/.test(hay)) {
      return { group: 'Design & Media', sub: 'UI & Systems' };
    }
    if (/\b(debug\w*|tests?|testing|verif\w*|audit|security|qa|errors?|fix|bugs?)\b/.test(hay)) {
      return { group: 'Engineering', sub: 'Debugging & QA' };
    }
    if (/\b(arch\w*|clean|refactor\w*|deepen\w*|code\w*|module|api|backend|data|sql|db|database|perf\w*|cli|git|scripts?|rust|python|typescript|javascript)\b/.test(hay)) {
      return { group: 'Engineering', sub: 'Architecture & Code' };
    }
    if (/\b(skill-creator|skills?|author\w*|triggers?|eval\w*|prompts?|context-engineering|grill|spec|plan\w*|workflows?|usage|cost|tokens?|governance)\b/.test(hay)) {
      return { group: 'Workflow & Planning', sub: '' };
    }
    if (/\b(writ\w*|edit\w*|docs?|copy\w*|research|report|summar\w*|slop|story|content)\b/.test(hay)) {
      return { group: 'Writing & Research', sub: '' };
    }
    return { group: 'General', sub: '' };
  }

  function buildHierarchy(skills) {
    const CORE_ORDER = ['Workflow & Planning', 'Engineering', 'Design & Media', 'Brain & Memory', 'Writing & Research'];
    const TAIL_ORDER = ['Plugins', 'General'];
    const groups = new Map();
    for (const k of skills) {
      const { group, sub } = categorizeSkill(k);
      if (!groups.has(group)) groups.set(group, { name: group, direct: [], subs: new Map() });
      const g = groups.get(group);
      if (sub) {
        if (!g.subs.has(sub)) g.subs.set(sub, []);
        g.subs.get(sub).push(k);
      } else {
        g.direct.push(k);
      }
    }
    const rankOf = (name) => {
      const ci = CORE_ORDER.indexOf(name);
      if (ci !== -1) return ci;
      const ti = TAIL_ORDER.indexOf(name);
      if (ti !== -1) return 100 + ti;
      return 50; // Custom / newly created domain folders sit cleanly between core and Plugins/General
    };
    return [...groups.values()].sort((a, b) => {
      const diff = rankOf(a.name) - rankOf(b.name);
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    });
  }

  // ---------- Frontmatter + Rich Markdown <-> HTML ----------
  function splitFrontmatter(raw) {
    const text = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
    if (!m) return { fmRaw: '', fm: null, body: text };
    const fm = { id: '', title: '', category: '', use: '', tags: '', triggers: '', sources: '', extra: [] };
    for (const line of m[1].split('\n')) {
      const idx = line.indexOf(':');
      if (idx > 0) {
        const k = line.slice(0, idx).trim().toLowerCase();
        const v = line.slice(idx + 1).trim();
        if (k === 'folder') fm.category = v;
        else if (k in fm && k !== 'extra') fm[k] = v;
        else fm.extra.push(line);
      } else if (line.trim()) {
        fm.extra.push(line);
      }
    }
    return { fmRaw: m[1], fm, body: m[2] };
  }

  function serializeFrontmatter(fm, bodyMd) {
    if (!fm) return bodyMd;
    const lines = ['---'];
    if (fm.id) lines.push(`id: ${fm.id}`);
    if (fm.title) lines.push(`title: ${fm.title}`);
    if (fm.category) lines.push(`category: ${fm.category}`);
    if (fm.use) lines.push(`use: ${fm.use}`);
    if (fm.tags) lines.push(`tags: ${fm.tags}`);
    if (fm.triggers) lines.push(`triggers: ${fm.triggers}`);
    if (fm.sources) lines.push(`sources: ${fm.sources}`);
    for (const ex of fm.extra || []) lines.push(ex);
    lines.push('---');
    return lines.join('\n') + '\n' + String(bodyMd || '').replace(/^\n+/, '') + '\n';
  }

  function inlineMdToHtml(s) {
    return esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/~~([^~]+)~~/g, '<del>$1</del>')
      .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
  }

  function markdownBodyToHtml(md) {
    const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let inCode = false;
    let codeBuf = [];
    let inList = null;
    const closeList = () => { if (inList) { out.push(inList === 'ol' ? '</ol>' : '</ul>'); inList = null; } };

    for (const line of lines) {
      if (line.trim().startsWith('```')) {
        closeList();
        if (inCode) {
          out.push('<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>');
          codeBuf = [];
          inCode = false;
        } else {
          inCode = true;
        }
        continue;
      }
      if (inCode) { codeBuf.push(line); continue; }
      const t = line.trim();
      if (!t) { closeList(); continue; }
      const h = t.match(/^(#{1,3})\s+(.+)$/);
      if (h) { closeList(); out.push(`<h${h[1].length}>${inlineMdToHtml(h[2])}</h${h[1].length}>`); continue; }
      const bq = t.match(/^>\s+(.+)$/);
      if (bq) { closeList(); out.push(`<blockquote>${inlineMdToHtml(bq[1])}</blockquote>`); continue; }
      const ul = t.match(/^[-*]\s+(.+)$/);
      if (ul) {
        if (inList !== 'ul') { closeList(); out.push('<ul>'); inList = 'ul'; }
        out.push(`<li>${inlineMdToHtml(ul[1])}</li>`);
        continue;
      }
      const ol = t.match(/^\d+\.\s+(.+)$/);
      if (ol) {
        if (inList !== 'ol') { closeList(); out.push('<ol>'); inList = 'ol'; }
        out.push(`<li>${inlineMdToHtml(ol[1])}</li>`);
        continue;
      }
      closeList();
      out.push(`<p>${inlineMdToHtml(t)}</p>`);
    }
    if (inCode) out.push('<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>');
    closeList();
    return out.length ? out.join('') : '<p><br></p>';
  }

  function serializeInlineNode(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || '';
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = node.tagName.toLowerCase();
    const inner = [...node.childNodes].map(serializeInlineNode).join('');
    if (tag === 'strong' || tag === 'b') return inner ? `**${inner}**` : '';
    if (tag === 'em' || tag === 'i') return inner ? `*${inner}*` : '';
    if (tag === 'del' || tag === 's' || tag === 'strike') return inner ? `~~${inner}~~` : '';
    if (tag === 'code') return inner ? `\`${inner}\`` : '';
    if (tag === 'br') return '\n';
    return inner;
  }

  function htmlToMarkdownBody(rootEl) {
    const blocks = [];
    for (const child of rootEl.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const t = (child.nodeValue || '').trim();
        if (t) blocks.push(t);
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = child.tagName.toLowerCase();
      if (tag === 'h1') blocks.push('# ' + serializeInlineNode(child).trim());
      else if (tag === 'h2') blocks.push('## ' + serializeInlineNode(child).trim());
      else if (tag === 'h3') blocks.push('### ' + serializeInlineNode(child).trim());
      else if (tag === 'blockquote') blocks.push('> ' + serializeInlineNode(child).trim());
      else if (tag === 'pre') blocks.push('```\n' + (child.textContent || '').replace(/\n$/, '') + '\n```');
      else if (tag === 'ul') {
        const items = [...child.querySelectorAll(':scope > li')].map((li) => '- ' + serializeInlineNode(li).trim());
        if (items.length) blocks.push(items.join('\n'));
      } else if (tag === 'ol') {
        const items = [...child.querySelectorAll(':scope > li')].map((li, i) => `${i + 1}. ` + serializeInlineNode(li).trim());
        if (items.length) blocks.push(items.join('\n'));
      } else {
        const txt = serializeInlineNode(child).replace(/\u00A0/g, ' ').trim();
        if (txt) blocks.push(txt);
      }
    }
    return blocks.join('\n\n');
  }

  // Live auto-conversion of Markdown symbols (**bold**, *italic*, `code`, ~~strike~~, # headings, - lists, > quote)
  function applyLiveMarkdownTransform(editorEl) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    if (!node || node.nodeType !== Node.TEXT_NODE || !editorEl.contains(node)) return false;

    const text = node.nodeValue || '';
    const offset = range.startOffset;
    const before = text.slice(0, offset);
    const after = text.slice(offset);

    // 1. Block-level triggers at the start of a paragraph/div
    const block = node.parentElement && node.parentElement.closest('p, div, li');
    if (block && editorEl.contains(block) && block !== editorEl && block.textContent === text) {
      const hMatch = before.match(/^(#{1,3})\s$/);
      if (hMatch) {
        const h = document.createElement('h' + hMatch[1].length);
        h.textContent = after || '';
        if (!after) h.appendChild(document.createElement('br'));
        block.replaceWith(h);
        const r = document.createRange();
        r.setStart(h, 0);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        return true;
      }
      if (/^[-*]\s$/.test(before) && block.tagName.toLowerCase() !== 'li') {
        const ul = document.createElement('ul');
        const li = document.createElement('li');
        li.textContent = after || '';
        if (!after) li.appendChild(document.createElement('br'));
        ul.appendChild(li);
        block.replaceWith(ul);
        const r = document.createRange();
        r.setStart(li, 0);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        return true;
      }
      if (/^1\.\s$/.test(before) && block.tagName.toLowerCase() !== 'li') {
        const ol = document.createElement('ol');
        const li = document.createElement('li');
        li.textContent = after || '';
        if (!after) li.appendChild(document.createElement('br'));
        ol.appendChild(li);
        block.replaceWith(ol);
        const r = document.createRange();
        r.setStart(li, 0);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        return true;
      }
      if (/^>\s$/.test(before)) {
        const bq = document.createElement('blockquote');
        bq.textContent = after || '';
        if (!after) bq.appendChild(document.createElement('br'));
        block.replaceWith(bq);
        const r = document.createRange();
        r.setStart(bq, 0);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        return true;
      }
    }

    // 2. Inline triggers: **bold**, ~~strike~~, `code`, *italic*
    const rules = [
      { re: /\*\*([^*\n]+)\*\*$/, tag: 'strong' },
      { re: /~~([^~\n]+)~~$/, tag: 'del' },
      { re: /`([^`\n]+)`$/, tag: 'code' },
      { re: /(?:^|[^*])\*([^*\n]+)\*$/, tag: 'em', hasLead: true },
    ];
    for (const rule of rules) {
      const m = before.match(rule.re);
      if (!m) continue;
      const fullMatch = m[0];
      const lead = rule.hasLead && fullMatch.length > m[1].length + 2 ? fullMatch[0] : '';
      const prefix = before.slice(0, before.length - fullMatch.length) + lead;
      const el = document.createElement(rule.tag);
      el.textContent = m[1];
      const frag = document.createDocumentFragment();
      if (prefix) frag.appendChild(document.createTextNode(prefix));
      frag.appendChild(el);
      const trail = document.createTextNode('\u200B' + after);
      frag.appendChild(trail);
      node.parentNode.replaceChild(frag, node);
      const r = document.createRange();
      r.setStart(trail, 1);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      return true;
    }
    return false;
  }

  function activeTab() {
    return openTabs.find((t) => t.key === activeTabKey) || null;
  }

  async function refreshTree() {
    if (!api()) return;
    try {
      const res = await api().tree();
      allSkills = Array.isArray(res && res.skills) ? res.skills : [];
    } catch (_e) {
      allSkills = [];
    }
    for (const t of openTabs) {
      t.isCustom = isCustomId(t.id);
    }
    await applyQuery();
    if (!openTabs.length && visibleSkills.length) {
      await openFileTab(visibleSkills[0].id, 'SKILL.md');
    } else {
      renderMid();
    }
  }

  async function applyQuery() {
    const query = searchQuery.trim();
    if (query && api()) {
      try {
        const res = await api().search(query, { limit: 25 });
        const hitIds = new Set((res && res.hits || []).map((h) => h.skill.id));
        const byId = new Map(allSkills.map((s) => [s.id, s]));
        visibleSkills = [...hitIds].map((id) => byId.get(id)).filter(Boolean);
        if (!visibleSkills.length) {
          const ql = query.toLowerCase();
          visibleSkills = allSkills.filter((s) => s.id.includes(ql) || (s.title || '').toLowerCase().includes(ql));
        }
      } catch (_e) {
        visibleSkills = allSkills.slice();
      }
    } else {
      visibleSkills = allSkills.slice();
    }
    if (filterKind === 'builtin') visibleSkills = visibleSkills.filter((k) => k.source !== 'extension' && !k.plugin);
    if (filterKind === 'custom') visibleSkills = visibleSkills.filter((k) => k.source === 'extension' && !k.plugin);
    renderLeft();
  }

  async function openFileTab(id, relPath, opts = {}) {
    if (!api() || !id) return;
    const path = relPath || 'SKILL.md';
    const key = tabKey(id, path);
    const existing = openTabs.find((t) => t.key === key);
    if (existing && !opts.reload) {
      activeTabKey = key;
      shouldScrollActiveTab = true;
      renderLeft();
      renderMid();
      return;
    }
    try {
      const res = await api().readFile(id, path);
      if (!res || !res.ok) {
        statusMsg = (res && res.error) || 'Could not open file.';
        statusKind = 'err';
        renderLeft();
        return;
      }
      const raw = res.content || '';
      const isMd = isMarkdownPath(path);
      const parsed = isMd ? splitFrontmatter(raw) : { fm: null, body: raw };
      const tab = {
        key,
        id,
        path,
        displayName: displayFileName(id, path),
        content: raw,
        savedContent: raw,
        fm: parsed.fm,
        bodyHtml: isMd ? markdownBodyToHtml(parsed.body) : '',
        isMd,
        isCustom: res.source === 'extension' || isCustomId(id),
        dirty: false,
      };
      if (existing) {
        Object.assign(existing, tab);
      } else {
        openTabs.push(tab);
      }
      activeTabKey = key;
      shouldScrollActiveTab = true;
      statusMsg = '';
      statusKind = '';
    } catch (e) {
      statusMsg = String(e && e.message || e);
      statusKind = 'err';
    }
    renderLeft();
    renderMid();
  }

  function closeTab(key) {
    const idx = openTabs.findIndex((t) => t.key === key);
    if (idx === -1) return;
    openTabs.splice(idx, 1);
    if (activeTabKey === key) {
      const next = openTabs[idx] || openTabs[idx - 1] || null;
      activeTabKey = next ? next.key : null;
    }
    renderLeft();
    renderMid();
  }

  async function saveTab(tab) {
    if (!tab || !api()) return;
    const res = await api().writeFile(tab.id, tab.path, tab.content);
    if (res && res.error) {
      statusMsg = res.error;
      statusKind = 'err';
      renderLeft();
      return;
    }
    tab.savedContent = tab.content;
    tab.dirty = false;
    updateTabDirtyUI(tab);
    await refreshTree();
  }

  function scheduleAutosave(tab) {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      if (tab && tab.dirty) saveTab(tab);
    }, 650);
  }

  function updateTabDirtyUI(tab) {
    const el = midPane.querySelector(`.sc-tab[data-tab-key="${CSS.escape(tab.key)}"] .sc-tab-dot`);
    if (el) el.style.display = tab.dirty ? '' : 'none';
  }

  function expandSkillFolder(id) {
    const sk = allSkills.find((s) => s.id === id);
    if (!sk) return;
    const { group, sub } = categorizeSkill(sk);
    expandedGroups.add(group);
    if (sub) expandedGroups.add(`${group}::${sub}`);
  }

  async function createNewSkill(rawId) {
    if (!api()) return;
    const clean = String(rawId || '').trim();
    if (!clean) return;
    const draft = await api().scaffold({ id: clean, title: '', domain: clean.replace(/[-_]+/g, ' ') });
    const id = (draft && draft.id) || 'new-skill';
    const md = (draft && draft.markdown) || `---\nid: ${id}\ntitle: ${id}\ncategory: General\nuse: Use when working on ${id}.\n---\n## Workflow\n1. Inspect files first.\n`;
    const res = await api().writeFile(id, 'SKILL.md', md);
    if (res && res.error) {
      statusMsg = res.error;
      statusKind = 'err';
      renderLeft();
      return;
    }
    showNewBar = false;
    newSkillName = '';
    await refreshTree();
    expandSkillFolder(id);
    renderLeft();
    await openFileTab(id, 'SKILL.md', { reload: true });
  }

  async function addCompanionFile(id) {
    const rel = window.prompt(`Add file inside "${id}/" (e.g. references/guide.md, scripts/check.py):`, 'references/guide.md');
    if (!rel || !rel.trim() || !api()) return;
    const clean = rel.trim().replace(/^\/+/, '');
    const starter = clean.endsWith('.md') ? `# ${clean.split('/').pop().replace(/\.md$/i, '')}\n\n` : '';
    const res = await api().writeFile(id, clean, starter);
    if (res && res.error) {
      statusMsg = res.error;
      statusKind = 'err';
      renderLeft();
      return;
    }
    expandedGroups.add('skill:' + id);
    await refreshTree();
    await openFileTab(id, clean, { reload: true });
  }

  function confirmDeleteModal({ title, name, detail, confirmLabel = 'Delete' }) {
    return new Promise((resolve) => {
      const existing = document.getElementById('scDeleteModal');
      if (existing) existing.remove();
      const backdrop = document.createElement('div');
      backdrop.id = 'scDeleteModal';
      backdrop.className = 'sc-confirm-backdrop';
      backdrop.innerHTML =
        '<div class="sc-confirm-card" role="dialog" aria-modal="true" aria-labelledby="scConfirmTitle">' +
          '<div class="sc-confirm-title" id="scConfirmTitle">' + esc(title) + '</div>' +
          '<div class="sc-confirm-msg">Are you sure you want to delete <span class="sc-confirm-name">' + esc(name) + '</span>? ' + esc(detail) + '</div>' +
          '<div class="sc-confirm-acts">' +
            '<button type="button" class="sc-confirm-btn" id="scConfirmCancel">Cancel</button>' +
            '<button type="button" class="sc-confirm-btn sc-confirm-btn-danger" id="scConfirmOk">' + esc(confirmLabel) + '</button>' +
          '</div>' +
        '</div>';
      const done = (val) => {
        document.removeEventListener('keydown', onKey, true);
        backdrop.remove();
        resolve(val);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); done(false); }
        else if (e.key === 'Enter' && document.activeElement && document.activeElement.id === 'scConfirmOk') { e.preventDefault(); done(true); }
      };
      backdrop.addEventListener('click', (e) => { if (e.target === backdrop) done(false); });
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(backdrop);
      const cancelBtn = backdrop.querySelector('#scConfirmCancel');
      const okBtn = backdrop.querySelector('#scConfirmOk');
      if (cancelBtn) { cancelBtn.addEventListener('click', () => done(false)); cancelBtn.focus(); }
      if (okBtn) okBtn.addEventListener('click', () => done(true));
    });
  }

  async function deleteSkillItem(id, relPath) {
    if (!api() || !id) return;
    const isEntry = !relPath || relPath.toLowerCase() === 'skill.md';
    const confirmed = await confirmDeleteModal({
      title: isEntry ? 'Delete custom skill?' : 'Delete companion file?',
      name: isEntry ? id : `${id}/${relPath}`,
      detail: isEntry
        ? 'This permanently removes your custom skill folder (or reverts to the built-in skill if it was an override).'
        : 'This permanently removes this companion file from the custom skill.',
      confirmLabel: isEntry ? 'Delete Skill' : 'Delete File',
    });
    if (!confirmed) return;
    const res = await api().delete(id, isEntry ? '' : relPath);
    if (res && res.error) {
      statusMsg = res.error;
      statusKind = 'err';
      renderLeft();
      return;
    }
    if (isEntry) {
      for (const t of openTabs.filter((x) => x.id === id)) {
        closeTab(t.key);
      }
      statusMsg = res && res.reverted ? `Reverted "${id}" to built-in.` : `Deleted custom skill "${id}".`;
    } else {
      closeTab(tabKey(id, relPath));
      statusMsg = `Deleted "${id}/${relPath}".`;
    }
    statusKind = 'ok';
    await refreshTree();
  }

  async function runGithubImport() {
    const url = githubUrl.trim();
    if (!url || !api()) return;
    statusMsg = 'Importing from GitHub...';
    statusKind = '';
    renderLeft();
    const res = await api().importGithub(url, {});
    if (res && res.error) {
      statusMsg = res.error;
      statusKind = 'err';
      renderLeft();
      return;
    }
    showGithubBar = false;
    githubUrl = '';
    statusMsg = `Imported ${res.id} (${(res.filesWritten || []).length} files)`;
    statusKind = 'ok';
    await refreshTree();
    expandSkillFolder(res.id);
    renderLeft();
    await openFileTab(res.id, 'SKILL.md', { reload: true });
  }

  function renderSkillNode(k, curTab) {
    const files = Array.isArray(k.files) && k.files.length ? k.files : [{ path: 'SKILL.md', kind: 'entry' }];
    const hasCompanions = files.length > 1;
    const isCustom = isCustomSkill(k);
    const activeHere = curTab && curTab.id === k.id;
    const customAttr = isCustom ? ' data-custom="true"' : '';

    if (!hasCompanions) {
      return '<div class="sc-file-row" data-id="' + esc(k.id) + '" data-path="SKILL.md"' + customAttr + ' data-selected="' + Boolean(activeHere && curTab.path === 'SKILL.md') + '">' +
        ICO_FILE +
        '<span class="sc-file-name">' + esc(k.id) + '.md</span>' +
        '<span class="sc-row-acts">' +
          '<button type="button" class="sc-mini-act" data-add-file="' + esc(k.id) + '" title="Add companion file">+</button>' +
          (isCustom ? '<button type="button" class="sc-mini-act sc-mini-del" data-del-id="' + esc(k.id) + '" title="Delete custom skill">×</button>' : '') +
        '</span>' +
      '</div>';
    }

    const skKey = 'skill:' + k.id;
    const isOpen = expandedGroups.has(skKey);
    return '<div class="sc-sub">' +
      '<div class="sc-sub-row" data-toggle="' + esc(skKey) + '"' + customAttr + ' data-open="' + isOpen + '" data-selected="' + Boolean(activeHere) + '">' +
        ICO_CHEV + ICO_FOLDER +
        '<span class="sc-sub-name">' + esc(k.id) + '</span>' +
        '<span class="sc-row-acts">' +
          '<button type="button" class="sc-mini-act" data-add-file="' + esc(k.id) + '" title="Add file">+</button>' +
          (isCustom ? '<button type="button" class="sc-mini-act sc-mini-del" data-del-id="' + esc(k.id) + '" title="Delete custom skill">×</button>' : '') +
        '</span>' +
      '</div>' +
      (isOpen ? '<div class="sc-sub-files">' + files.map((f) => {
        const isMain = f.path.toLowerCase() === 'skill.md';
        const label = isMain ? `${k.id}.md` : f.path;
        return '<div class="sc-file-row" data-id="' + esc(k.id) + '" data-path="' + esc(f.path) + '" data-kind="' + esc(f.kind || 'file') + '"' + customAttr + ' data-selected="' + Boolean(activeHere && curTab.path === f.path) + '">' +
          ICO_FILE +
          '<span class="sc-file-name">' + esc(label) + '</span>' +
          (!isMain && isCustom ? '<span class="sc-row-acts"><button type="button" class="sc-mini-act sc-mini-del" data-del-id="' + esc(k.id) + '" data-del-path="' + esc(f.path) + '" title="Delete file">×</button></span>' : '') +
        '</div>';
      }).join('') + '</div>' : '') +
    '</div>';
  }

  function renderLeft() {
    const curTab = activeTab();
    const groups = buildHierarchy(visibleSkills);
    const searching = Boolean(searchQuery.trim());
    const expandAll = searching || filterKind === 'custom';
    const customCount = allSkills.filter(isCustomSkill).length;

    leftPane.innerHTML =
      '<div class="sc-head">' +
        '<div class="sc-title-wrap"><span class="sc-title">Library</span><span class="sc-count">' + allSkills.length + '</span></div>' +
        '<div class="sc-head-acts">' +
          '<button type="button" class="sc-pill-btn" id="scGhToggle" data-active="' + showGithubBar + '">GitHub</button>' +
          '<button type="button" class="sc-pill-btn" id="scNewToggle" data-active="' + showNewBar + '">+ New</button>' +
        '</div>' +
      '</div>' +
      (showNewBar ? '<div class="sc-inline-bar"><input id="scNewInput" placeholder="new-name..." value="' + esc(newSkillName) + '" spellcheck="false"><button type="button" class="sc-pill-btn sc-pill-accent" id="scNewGo">Add</button></div>' : '') +
      (showGithubBar ? '<div class="sc-inline-bar"><input id="scGhInput" placeholder="GitHub URL..." value="' + esc(githubUrl) + '" spellcheck="false"><button type="button" class="sc-pill-btn sc-pill-accent" id="scGhGo">Import</button></div>' : '') +
      (statusMsg ? '<div class="sc-left-status" data-err="' + (statusKind === 'err') + '" data-ok="' + (statusKind === 'ok') + '">' + esc(statusMsg) + '</div>' : '') +
      '<div class="sc-search-wrap"><input type="search" class="sc-search" id="scSearch" placeholder="Search..." value="' + esc(searchQuery) + '" spellcheck="false"></div>' +
      '<div class="sc-filters">' +
        '<button type="button" class="sc-filter" data-filter="all" data-active="' + (filterKind === 'all') + '">All</button>' +
        '<button type="button" class="sc-filter" data-filter="custom" data-active="' + (filterKind === 'custom') + '">Custom' + (customCount ? ' (' + customCount + ')' : '') + '</button>' +
        '<button type="button" class="sc-filter" data-filter="builtin" data-active="' + (filterKind === 'builtin') + '">Built-in</button>' +
      '</div>' +
      '<div class="sc-tree" id="scTree">' +
        (groups.length ? groups.map((g) => {
          const open = expandAll || expandedGroups.has(g.name);
          const totalInGroup = g.direct.length + [...g.subs.values()].reduce((n, arr) => n + arr.length, 0);
          let inner = '';
          if (open) {
            const directHtml = g.direct.map((k) => renderSkillNode(k, curTab)).join('');
            const subsHtml = [...g.subs.entries()].map(([subName, arr]) => {
              const subKey = `${g.name}::${subName}`;
              const subOpen = expandAll || expandedGroups.has(subKey);
              return '<div class="sc-sub">' +
                '<div class="sc-sub-row" data-toggle="' + esc(subKey) + '" data-open="' + subOpen + '">' +
                  ICO_CHEV + ICO_FOLDER +
                  '<span class="sc-sub-name">' + esc(subName) + '</span>' +
                  '<span class="sc-sub-cnt">' + arr.length + '</span>' +
                '</div>' +
                (subOpen ? '<div class="sc-sub-files">' + arr.map((k) => renderSkillNode(k, curTab)).join('') + '</div>' : '') +
              '</div>';
            }).join('');
            inner = '<div class="sc-group-body">' + directHtml + subsHtml + '</div>';
          }
          return '<div class="sc-group">' +
            '<div class="sc-group-row" data-toggle="' + esc(g.name) + '" data-open="' + open + '">' +
              ICO_CHEV + ICO_FOLDER +
              '<span class="sc-group-name">' + esc(g.name) + '</span>' +
              '<span class="sc-sub-cnt">' + totalInGroup + '</span>' +
            '</div>' +
            inner +
          '</div>';
        }).join('') : '<div class="sc-empty">' + (filterKind === 'custom' ? 'No custom skills yet.' : 'No matching files.') + '</div>') +
      '</div>';

    const sIn = q('scSearch');
    if (sIn) {
      sIn.addEventListener('input', () => {
        searchQuery = sIn.value;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => applyQuery(), 100);
      });
    }
    const newTog = q('scNewToggle');
    if (newTog) newTog.addEventListener('click', () => { showNewBar = !showNewBar; if (showNewBar) showGithubBar = false; renderLeft(); const el = q('scNewInput'); if (el) el.focus(); });
    const ghTog = q('scGhToggle');
    if (ghTog) ghTog.addEventListener('click', () => { showGithubBar = !showGithubBar; if (showGithubBar) showNewBar = false; renderLeft(); const el = q('scGhInput'); if (el) el.focus(); });
    const newIn = q('scNewInput');
    if (newIn) {
      newIn.addEventListener('input', () => { newSkillName = newIn.value; });
      newIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') createNewSkill(newSkillName); });
    }
    const newGo = q('scNewGo');
    if (newGo) newGo.addEventListener('click', () => createNewSkill(newSkillName));
    const ghIn = q('scGhInput');
    if (ghIn) {
      ghIn.addEventListener('input', () => { githubUrl = ghIn.value; });
      ghIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') runGithubImport(); });
    }
    const ghGo = q('scGhGo');
    if (ghGo) ghGo.addEventListener('click', () => runGithubImport());

    leftPane.querySelectorAll('.sc-filter').forEach((btn) => {
      btn.addEventListener('click', () => { filterKind = btn.dataset.filter || 'all'; applyQuery(); });
    });
    leftPane.querySelectorAll('[data-toggle]').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target && e.target.closest('.sc-mini-act')) return;
        const key = row.dataset.toggle;
        if (expandedGroups.has(key)) expandedGroups.delete(key);
        else expandedGroups.add(key);
        renderLeft();
      });
    });
    leftPane.querySelectorAll('.sc-file-row').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target && e.target.closest('.sc-mini-act')) return;
        openFileTab(row.dataset.id, row.dataset.path);
      });
    });
    leftPane.querySelectorAll('[data-add-file]').forEach((btn) => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); addCompanionFile(btn.dataset.addFile); });
    });
    leftPane.querySelectorAll('[data-del-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); deleteSkillItem(btn.dataset.delId, btn.dataset.delPath || ''); });
    });
  }

  function renderMid() {
    const prevTabs = q('scTabs');
    if (prevTabs) tabsScrollLeft = prevTabs.scrollLeft;

    const tab = activeTab();
    const tabsHtml =
      '<div class="sc-tabs" id="scTabs">' +
        openTabs.map((t) =>
          '<div class="sc-tab" data-tab-key="' + esc(t.key) + '" data-active="' + (t.key === activeTabKey) + '"' + (t.isCustom ? ' data-custom="true"' : '') + '>' +
            (t.isCustom ? '<span class="sc-tab-custom-dot" title="Custom skill"></span>' : '') +
            '<span class="sc-tab-dot" style="' + (t.dirty ? '' : 'display:none') + '"></span>' +
            '<span class="sc-tab-label">' + esc(t.displayName) + '</span>' +
            '<button type="button" class="sc-tab-close" data-close-tab="' + esc(t.key) + '" aria-label="Close">×</button>' +
          '</div>'
        ).join('') +
      '</div>';

    if (!tab) {
      midPane.innerHTML = tabsHtml +
        '<div class="sc-doc-scroll"><div class="sc-empty-mid">Select a file on the left to start editing.</div></div>';
      bindTabs();
      return;
    }

    const docBarHtml = tab.isCustom ? (
      '<div class="sc-doc-bar">' +
        '<div class="sc-doc-badges"><span class="sc-custom-badge">Custom Skill</span></div>' +
        '<button type="button" class="sc-doc-del-btn" id="scDocDeleteBtn" title="Delete custom skill">Delete</button>' +
      '</div>'
    ) : '';

    if (tab.isMd) {
      const fm = tab.fm;
      const fmHtml = fm ? (
        '<div class="sc-fm-wrap">' +
          '<input class="sc-fm-title" id="scFmTitle" value="' + esc(fm.title || tab.id) + '" placeholder="Title">' +
          '<input class="sc-fm-use" id="scFmUse" value="' + esc(fm.use || '') + '" placeholder="Use when...">' +
          '<div class="sc-fm-meta-row">' +
            '<input class="sc-fm-chip-in" id="scFmCategory" value="' + esc(fm.category || '') + '" placeholder="folder: e.g. Engineering / Architecture & Code">' +
            '<input class="sc-fm-chip-in" id="scFmTags" value="' + esc(fm.tags || '') + '" placeholder="tags: comma, separated">' +
            '<input class="sc-fm-chip-in" id="scFmTriggers" value="' + esc(fm.triggers || '') + '" placeholder="triggers: phrase one, phrase two">' +
          '</div>' +
        '</div>'
      ) : '';

      midPane.innerHTML = tabsHtml +
        '<div class="sc-doc-scroll">' +
          '<div class="sc-doc-inner">' +
            docBarHtml +
            fmHtml +
            '<div class="sc-live-editor" id="scLiveEditor" contenteditable="true" spellcheck="false">' + tab.bodyHtml + '</div>' +
          '</div>' +
        '</div>';

      bindTabs();
      const delBtn = q('scDocDeleteBtn');
      if (delBtn) delBtn.addEventListener('click', () => deleteSkillItem(tab.id, tab.path));
      const editorEl = q('scLiveEditor');
      const syncFromEditor = () => {
        if (!editorEl) return;
        const bodyMd = htmlToMarkdownBody(editorEl);
        tab.bodyHtml = editorEl.innerHTML;
        tab.content = tab.fm ? serializeFrontmatter(tab.fm, bodyMd) : bodyMd + '\n';
        tab.dirty = tab.content !== tab.savedContent;
        updateTabDirtyUI(tab);
        scheduleAutosave(tab);
      };

      if (fm) {
        const bindFm = (id, key) => {
          const el = q(id);
          if (!el) return;
          el.addEventListener('input', () => {
            tab.fm[key] = el.value;
            syncFromEditor();
          });
          el.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveTab(tab); }
          });
        };
        bindFm('scFmTitle', 'title');
        bindFm('scFmCategory', 'category');
        bindFm('scFmUse', 'use');
        bindFm('scFmTags', 'tags');
        bindFm('scFmTriggers', 'triggers');
      }

      if (editorEl) {
        editorEl.addEventListener('input', () => {
          applyLiveMarkdownTransform(editorEl);
          syncFromEditor();
        });
        editorEl.addEventListener('keydown', (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            saveTab(tab);
          } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
            e.preventDefault();
            document.execCommand('bold');
            syncFromEditor();
          } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
            e.preventDefault();
            document.execCommand('italic');
            syncFromEditor();
          }
        });
      }
    } else {
      midPane.innerHTML = tabsHtml +
        '<div class="sc-doc-scroll">' +
          '<div class="sc-doc-inner">' +
            docBarHtml +
            '<textarea class="sc-raw-code" id="scRawCode" spellcheck="false">' + esc(tab.content) + '</textarea>' +
          '</div>' +
        '</div>';
      bindTabs();
      const delBtn = q('scDocDeleteBtn');
      if (delBtn) delBtn.addEventListener('click', () => deleteSkillItem(tab.id, tab.path));
      const rawEl = q('scRawCode');
      if (rawEl) {
        rawEl.addEventListener('input', () => {
          tab.content = rawEl.value;
          tab.dirty = tab.content !== tab.savedContent;
          updateTabDirtyUI(tab);
          scheduleAutosave(tab);
        });
        rawEl.addEventListener('keydown', (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveTab(tab); }
        });
      }
    }
  }

  function bindTabs() {
    const tabsEl = q('scTabs');
    if (tabsEl) {
      tabsEl.scrollLeft = tabsScrollLeft;
      tabsEl.addEventListener('scroll', () => {
        tabsScrollLeft = tabsEl.scrollLeft;
      }, { passive: true });
      tabsEl.addEventListener('wheel', (e) => {
        if (tabsEl.scrollWidth <= tabsEl.clientWidth) return;
        const dx = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        if (dx !== 0) {
          e.preventDefault();
          tabsEl.scrollLeft += dx;
          tabsScrollLeft = tabsEl.scrollLeft;
        }
      }, { passive: false });
      if (shouldScrollActiveTab) {
        shouldScrollActiveTab = false;
        const activeEl = tabsEl.querySelector('.sc-tab[data-active="true"]');
        if (activeEl && typeof activeEl.scrollIntoView === 'function') {
          activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        }
      }
    }
    midPane.querySelectorAll('.sc-tab').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target && e.target.closest('.sc-tab-close')) return;
        activeTabKey = el.dataset.tabKey;
        shouldScrollActiveTab = true;
        renderLeft();
        renderMid();
      });
      el.addEventListener('auxclick', (e) => {
        if (e.button === 1) {
          e.preventDefault();
          closeTab(el.dataset.tabKey);
        }
      });
    });
    midPane.querySelectorAll('.sc-tab-close').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeTab(btn.dataset.closeTab);
      });
    });
  }

  // Live sync when the Skill Creator AI agent modifies files on disk
  if (api() && typeof api().onChange === 'function') {
    api().onChange(async (ev) => {
      if (!ev || ev.source === 'ui') return;
      if (activeStudio !== 'skillcreator') return;

      if (ev.action === 'delete') {
        const key = tabKey(ev.id, ev.path || 'SKILL.md');
        if (!ev.reverted) closeTab(key);
        await refreshTree();
        return;
      }
      if (ev.action === 'rename' && ev.oldId && ev.id) {
        for (const t of openTabs) {
          if (t.id === ev.oldId) {
            t.id = ev.id;
            t.key = tabKey(ev.id, t.path);
            t.displayName = displayFileName(ev.id, t.path);
            if (activeTabKey === tabKey(ev.oldId, t.path)) activeTabKey = t.key;
          }
        }
        await refreshTree();
        return;
      }
      await refreshTree();
      if (ev.id) {
        const targetPath = ev.path || 'SKILL.md';
        const key = tabKey(ev.id, targetPath);
        if (openTabs.some((t) => t.key === key) || ev.action === 'import' || !openTabs.length) {
          await openFileTab(ev.id, targetPath, { reload: true });
        }
      }
    });
  }

  function sync(id) {
    activeStudio = id || 'base';
    const on = activeStudio === 'skillcreator';
    leftPane.setAttribute('aria-hidden', String(!on));
    leftPane.inert = !on;
    midPane.setAttribute('aria-hidden', String(!on));
    midPane.inert = !on;
    if (on) {
      appEl?.removeAttribute('data-managers');
      appEl?.removeAttribute('data-managers-studio');
      appEl?.removeAttribute('data-browser');
      document.dispatchEvent(new CustomEvent('zenith-pane', { detail: 'skillcreator' }));
      refreshTree();
    }
  }

  document.addEventListener('zenith-studio-change', (e) => sync(e?.detail?.id || 'base'));
  sync(activeStudio);
  window.ZSKILLCREATOR = {
    active: () => activeStudio === 'skillcreator',
    refresh: refreshTree,
    openFile: openFileTab,
    leftPane,
    midPane,
  };
})();
