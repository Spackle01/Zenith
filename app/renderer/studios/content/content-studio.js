(() => {
  'use strict';

  const STORAGE_KEY = 'zenith.content.projects.v1';
  const ACTIVE_KEY = 'zenith.content.activeProject.v1';
  const TOOLS = ['image', '3d-workspace', 'script'];
  const api = window.zenith?.content || null;

  const leftPane = document.getElementById('contentLeftPane');
  const midPane = document.getElementById('contentMidPane');
  const toolsSec = document.getElementById('contentToolsSec');
  const toolBtns = toolsSec ? [...toolsSec.querySelectorAll('.content-tool-btn[data-tool]')] : [];
  const newProjectBtn = document.getElementById('contentNewProjectBtn');
  const searchInput = document.getElementById('contentProjSearch');
  const scrollWrap = document.getElementById('contentProjScrollWrap');
  const listEl = document.getElementById('contentProjList');
  const attBox = document.getElementById('contentAttBox');
  const attAddGroupBtn = document.getElementById('contentAttAddGroupBtn');
  const attAddBtn = document.getElementById('contentAttAddBtn');
  const attInput = document.getElementById('contentAttInput');
  const attScrollWrap = document.getElementById('contentAttScrollWrap');
  const attGrid = document.getElementById('contentAttGrid');
  if (!leftPane || !midPane) return;

  const ALLOWED_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'svg', 'mp4', 'mov', 'webm', 'mkv', 'm4v', 'txt', 'md']);
  const IMG_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'svg']);
  const VID_EXTS = new Set(['mp4', 'mov', 'webm', 'mkv', 'm4v']);

  let projects = [];
  let activeId = '';
  let query = '';
  let renamingId = null;
  let renamingGroupId = null;
  let pendingUploadGroupId = null;
  let draggingFileName = null;
  let armedDeleteId = null;
  let armedTimer = 0;
  let busyProjects = new Set();
  const chatsByProject = new Map();
  const filesByProject = new Map();
  const groupsByProject = new Map();
  let ctxMenu = null;
  let dragDepth = 0;

  function loadFallbackProjects() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      if (!Array.isArray(raw)) return [];
      return raw
        .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string')
        .map((p) => ({ id: p.id, name: p.name, updatedAt: Number(p.updatedAt) || Date.now() }));
    } catch {
      return [];
    }
  }

  function saveFallback() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
      if (activeId) localStorage.setItem(ACTIVE_KEY, activeId);
      else localStorage.removeItem(ACTIVE_KEY);
    } catch {}
  }

  function closeCtxMenu() {
    if (ctxMenu) {
      ctxMenu.remove();
      ctxMenu = null;
    }
  }

  function disarmDelete() {
    if (armedTimer) {
      clearTimeout(armedTimer);
      armedTimer = 0;
    }
    if (armedDeleteId) {
      armedDeleteId = null;
      render();
    }
  }

  function armDelete(id) {
    if (armedTimer) clearTimeout(armedTimer);
    armedDeleteId = id;
    render();
    armedTimer = setTimeout(() => {
      armedTimer = 0;
      if (armedDeleteId === id) {
        armedDeleteId = null;
        render();
      }
    }, 3000);
  }

  function syncFade() {
    if (scrollWrap && listEl) {
      const moreBelow = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight > 2;
      scrollWrap.dataset.fadeBottom = moreBelow ? '1' : '0';
    }
    if (attScrollWrap && attGrid) {
      const moreAtt = attGrid.scrollHeight - attGrid.scrollTop - attGrid.clientHeight > 2;
      attScrollWrap.dataset.fadeBottom = moreAtt ? '1' : '0';
      attScrollWrap.dataset.fadeTop = attGrid.scrollTop > 2 ? '1' : '0';
    }
  }

  function extOf(name) {
    const s = String(name || '');
    const i = s.lastIndexOf('.');
    return i >= 0 ? s.slice(i + 1).toLowerCase() : '';
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('Read failed'));
      reader.readAsDataURL(file);
    });
  }

  async function loadProjectFiles(projectId) {
    if (!projectId) return [];
    if (api?.projects?.files) {
      try {
        const res = await api.projects.files(projectId);
        const list = Array.isArray(res?.files) ? res.files : [];
        const groups = Array.isArray(res?.groups) ? res.groups : [];
        filesByProject.set(projectId, list);
        groupsByProject.set(projectId, groups);
        return list;
      } catch {
        return filesByProject.get(projectId) || [];
      }
    }
    return filesByProject.get(projectId) || [];
  }

  async function addFilesToProject(fileList, groupId = null) {
    const incoming = [...(fileList || [])].filter((f) => f && ALLOWED_EXTS.has(extOf(f.name)));
    if (!incoming.length) return;
    const pid = await ensureActiveProject();
    if (!pid) return;
    for (const file of incoming) {
      const sourcePath = window.zenith?.fs?.pathFor ? window.zenith.fs.pathFor(file) : '';
      if (api?.projects?.addFile) {
        const req = { name: file.name, groupId: groupId || null };
        if (sourcePath) req.sourcePath = sourcePath;
        else req.dataBase64 = await readFileAsBase64(file);
        const res = await api.projects.addFile(pid, req).catch(() => null);
        if (res?.ok) {
          if (Array.isArray(res.files)) filesByProject.set(pid, res.files);
          if (Array.isArray(res.groups)) groupsByProject.set(pid, res.groups);
        }
      } else {
        const ext = extOf(file.name);
        const kind = IMG_EXTS.has(ext) ? 'image' : (VID_EXTS.has(ext) ? 'video' : 'text');
        const url = kind === 'image' || kind === 'video' ? await readFileAsBase64(file) : '';
        const list = filesByProject.get(pid) || [];
        list.unshift({ name: file.name, ext, kind, url, groupId: groupId || null, size: file.size || 0, updatedAt: Date.now() });
        filesByProject.set(pid, list);
      }
    }
    renderAttachments();
  }

  async function removeAttachment(fileName) {
    if (!activeId || !fileName) return;
    if (api?.projects?.removeFile) {
      const res = await api.projects.removeFile(activeId, fileName).catch(() => null);
      if (res?.ok) {
        if (Array.isArray(res.files)) filesByProject.set(activeId, res.files);
        if (Array.isArray(res.groups)) groupsByProject.set(activeId, res.groups);
      }
    } else {
      const list = (filesByProject.get(activeId) || []).filter((f) => f.name !== fileName);
      filesByProject.set(activeId, list);
    }
    renderAttachments();
  }

  async function createGroup(name, { inlineRename } = {}) {
    const pid = await ensureActiveProject();
    if (!pid) return null;
    const trimmed = String(name || '').trim();
    let grp = null;
    if (api?.groups?.create) {
      const res = await api.groups.create(pid, trimmed).catch(() => null);
      if (res?.ok && res.group) {
        grp = res.group;
        if (Array.isArray(res.groups)) groupsByProject.set(pid, res.groups);
        if (Array.isArray(res.files)) filesByProject.set(pid, res.files);
      }
    }
    if (!grp) {
      const list = groupsByProject.get(pid) || [];
      grp = { id: 'cg_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6), name: trimmed || `Group ${list.length + 1}`, collapsed: false };
      list.push(grp);
      groupsByProject.set(pid, list);
    }
    renamingGroupId = (inlineRename !== undefined ? Boolean(inlineRename) : !trimmed) ? grp.id : null;
    renderAttachments();
    return grp;
  }

  async function renameGroup(groupId, nextName) {
    renamingGroupId = null;
    if (!activeId || !groupId) { renderAttachments(); return; }
    const clean = String(nextName || '').trim();
    if (clean) {
      if (api?.groups?.rename) {
        const res = await api.groups.rename(activeId, groupId, clean).catch(() => null);
        if (res?.ok && Array.isArray(res.groups)) groupsByProject.set(activeId, res.groups);
      } else {
        const grp = (groupsByProject.get(activeId) || []).find((g) => g.id === groupId);
        if (grp) grp.name = clean;
      }
    }
    renderAttachments();
  }

  async function toggleGroup(groupId) {
    if (!activeId || !groupId) return;
    const list = groupsByProject.get(activeId) || [];
    const grp = list.find((g) => g.id === groupId);
    if (!grp) return;
    const next = !grp.collapsed;
    grp.collapsed = next;
    renderAttachments();
    if (api?.groups?.toggle) {
      const res = await api.groups.toggle(activeId, groupId, next).catch(() => null);
      if (res?.ok && Array.isArray(res.groups)) {
        groupsByProject.set(activeId, res.groups);
        renderAttachments();
      }
    }
  }

  async function deleteGroup(groupId) {
    if (!activeId || !groupId) return;
    if (renamingGroupId === groupId) renamingGroupId = null;
    if (api?.groups?.delete) {
      const res = await api.groups.delete(activeId, groupId).catch(() => null);
      if (res?.ok) {
        if (Array.isArray(res.groups)) groupsByProject.set(activeId, res.groups);
        if (Array.isArray(res.files)) filesByProject.set(activeId, res.files);
      }
    } else {
      groupsByProject.set(activeId, (groupsByProject.get(activeId) || []).filter((g) => g.id !== groupId));
      for (const f of filesByProject.get(activeId) || []) {
        if (f.groupId === groupId) f.groupId = null;
      }
    }
    renderAttachments();
  }

  async function assignFileGroup(fileName, groupId) {
    if (!activeId || !fileName) return;
    if (api?.groups?.assign) {
      const res = await api.groups.assign(activeId, fileName, groupId || null).catch(() => null);
      if (res?.ok) {
        if (Array.isArray(res.files)) filesByProject.set(activeId, res.files);
        if (Array.isArray(res.groups)) groupsByProject.set(activeId, res.groups);
      }
    } else {
      const f = (filesByProject.get(activeId) || []).find((x) => x.name === fileName);
      if (f) f.groupId = groupId || null;
    }
    renderAttachments();
  }

  function openMenuAt(e, items) {
    e.preventDefault();
    e.stopPropagation();
    closeCtxMenu();
    const menu = document.createElement('div');
    menu.className = 'content-ctx-menu';
    menu.setAttribute('role', 'menu');
    for (const it of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'content-ctx-item';
      btn.setAttribute('role', 'menuitem');
      if (it.danger) btn.dataset.danger = '1';
      btn.textContent = it.label;
      btn.addEventListener('click', () => { closeCtxMenu(); it.onClick(); });
      menu.appendChild(btn);
    }
    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    menu.style.left = Math.min(e.clientX, Math.max(8, window.innerWidth - rect.width - 8)) + 'px';
    menu.style.top = Math.min(e.clientY, Math.max(8, window.innerHeight - rect.height - 8)) + 'px';
    ctxMenu = menu;
  }

  function makeAttachmentTile(f, groups) {
    const tile = document.createElement('div');
    tile.className = 'content-att-tile';
    tile.dataset.kind = f.kind || 'file';
    tile.dataset.name = f.name || '';
    tile.title = f.name || '';
    tile.draggable = true;

    tile.addEventListener('dragstart', (e) => {
      draggingFileName = f.name;
      e.dataTransfer?.setData('application/x-zenith-content-file', f.name);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    tile.addEventListener('dragend', () => {
      draggingFileName = null;
      attGrid?.querySelectorAll('[data-drop="1"]').forEach((el) => delete el.dataset.drop);
    });
    tile.addEventListener('contextmenu', (e) => {
      const items = [];
      for (const g of groups) {
        if (g.id !== f.groupId) {
          items.push({ label: `Move to ${g.name}`, onClick: () => assignFileGroup(f.name, g.id) });
        }
      }
      if (f.groupId) {
        items.push({ label: 'Remove from group', onClick: () => assignFileGroup(f.name, null) });
      }
      items.push({ label: 'Delete', danger: true, onClick: () => removeAttachment(f.name) });
      openMenuAt(e, items);
    });

    if (f.kind === 'image' && f.url) {
      const img = document.createElement('img');
      img.className = 'content-att-img';
      img.src = f.url;
      img.alt = f.name || '';
      img.loading = 'lazy';
      img.addEventListener('load', syncFade, { once: true });
      tile.appendChild(img);

      const cap = document.createElement('span');
      cap.className = 'content-att-cap';
      cap.textContent = f.name || '';
      tile.appendChild(cap);
    } else if (f.kind === 'video' && f.url) {
      const vid = document.createElement('video');
      vid.className = 'content-att-vid';
      vid.src = f.url;
      vid.muted = true;
      vid.preload = 'metadata';
      vid.playsInline = true;
      tile.appendChild(vid);

      const badge = document.createElement('span');
      badge.className = 'content-att-vid-badge';
      badge.setAttribute('aria-hidden', 'true');
      badge.innerHTML = '<svg width="7" height="7" viewBox="0 0 12 12" fill="currentColor"><path d="M3.2 2.2 10 6 3.2 9.8z"/></svg>';
      tile.appendChild(badge);

      const cap = document.createElement('span');
      cap.className = 'content-att-cap';
      cap.textContent = f.name || '';
      tile.appendChild(cap);
    } else {
      const doc = document.createElement('div');
      doc.className = 'content-att-doc';
      const ext = document.createElement('span');
      ext.className = 'content-att-ext';
      ext.textContent = (f.ext || extOf(f.name) || 'file').toUpperCase();
      const nm = document.createElement('span');
      nm.className = 'content-att-doc-name';
      nm.textContent = f.name || '';
      doc.append(ext, nm);
      tile.appendChild(doc);
    }

    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'content-att-rm';
    rm.setAttribute('aria-label', `Remove ${f.name || 'file'}`);
    rm.title = 'Remove';
    rm.innerHTML = '<svg width="8" height="8" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>';
    rm.addEventListener('click', (e) => {
      e.stopPropagation();
      removeAttachment(f.name);
    });
    tile.appendChild(rm);

    return tile;
  }

  function wireDropTarget(el, groupId) {
    el.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = draggingFileName ? 'move' : 'copy';
      el.dataset.drop = '1';
    });
    el.addEventListener('dragleave', (e) => {
      if (!el.contains(e.relatedTarget)) delete el.dataset.drop;
    });
    el.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      delete el.dataset.drop;
      dragDepth = 0;
      if (attBox) delete attBox.dataset.drag;
      const moved = draggingFileName || e.dataTransfer?.getData('application/x-zenith-content-file') || '';
      draggingFileName = null;
      if (moved) {
        await assignFileGroup(moved, groupId);
        return;
      }
      const dropped = e.dataTransfer?.files ? [...e.dataTransfer.files] : [];
      if (dropped.length) await addFilesToProject(dropped, groupId);
    });
  }

  function renderAttachments() {
    if (!attGrid) return;
    const files = activeId ? (filesByProject.get(activeId) || []) : [];
    const groups = activeId ? (groupsByProject.get(activeId) || []) : [];
    attGrid.textContent = '';

    for (const grp of groups) {
      const grpFiles = files.filter((f) => f.groupId === grp.id);
      const sec = document.createElement('div');
      sec.className = 'content-att-grp';
      sec.dataset.groupId = grp.id;
      if (grp.collapsed) sec.dataset.collapsed = '1';
      wireDropTarget(sec, grp.id);

      const head = document.createElement('div');
      head.className = 'content-att-grp-head';
      head.setAttribute('role', 'button');
      head.setAttribute('tabindex', '0');
      head.setAttribute('aria-expanded', String(!grp.collapsed));

      const chev = document.createElement('span');
      chev.className = 'content-att-grp-chev';
      chev.setAttribute('aria-hidden', 'true');
      chev.innerHTML = '<svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5 6 7.5 9 4.5"/></svg>';
      head.appendChild(chev);

      if (renamingGroupId === grp.id) {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'content-att-grp-rename';
        inp.value = grp.name;
        inp.setAttribute('aria-label', 'Group name');
        let done = false;
        const commit = () => {
          if (done) return;
          done = true;
          renameGroup(grp.id, inp.value);
        };
        inp.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') { e.preventDefault(); commit(); }
          else if (e.key === 'Escape') { e.preventDefault(); done = true; renamingGroupId = null; renderAttachments(); }
        });
        inp.addEventListener('blur', commit);
        inp.addEventListener('click', (e) => e.stopPropagation());
        head.appendChild(inp);
        requestAnimationFrame(() => { inp.focus(); inp.select(); });
      } else {
        const nm = document.createElement('span');
        nm.className = 'content-att-grp-name';
        nm.textContent = grp.name;
        nm.title = grp.name;
        head.appendChild(nm);

        const cnt = document.createElement('span');
        cnt.className = 'content-att-grp-count';
        cnt.textContent = String(grpFiles.length);
        head.appendChild(cnt);

        const addToGrp = document.createElement('button');
        addToGrp.type = 'button';
        addToGrp.className = 'content-att-grp-btn';
        addToGrp.title = `Add files to ${grp.name}`;
        addToGrp.setAttribute('aria-label', `Add files to ${grp.name}`);
        addToGrp.innerHTML = '<svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>';
        addToGrp.addEventListener('click', (e) => {
          e.stopPropagation();
          pendingUploadGroupId = grp.id;
          attInput?.click();
        });
        head.appendChild(addToGrp);

        const delGrp = document.createElement('button');
        delGrp.type = 'button';
        delGrp.className = 'content-att-grp-btn';
        delGrp.title = 'Delete group (keeps files)';
        delGrp.setAttribute('aria-label', `Delete group ${grp.name}`);
        delGrp.innerHTML = '<svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>';
        delGrp.addEventListener('click', (e) => {
          e.stopPropagation();
          deleteGroup(grp.id);
        });
        head.appendChild(delGrp);
      }

      head.addEventListener('click', () => {
        if (renamingGroupId !== grp.id) toggleGroup(grp.id);
      });
      head.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        renamingGroupId = grp.id;
        renderAttachments();
      });
      head.addEventListener('contextmenu', (e) => {
        openMenuAt(e, [
          { label: 'Rename', onClick: () => { renamingGroupId = grp.id; renderAttachments(); } },
          { label: grp.collapsed ? 'Expand' : 'Collapse', onClick: () => toggleGroup(grp.id) },
          { label: 'Delete group', danger: true, onClick: () => deleteGroup(grp.id) },
        ]);
      });
      head.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleGroup(grp.id); }
      });

      sec.appendChild(head);

      const tiles = document.createElement('div');
      tiles.className = 'content-att-tiles';
      for (const f of grpFiles) {
        tiles.appendChild(makeAttachmentTile(f, groups));
      }
      sec.appendChild(tiles);
      attGrid.appendChild(sec);
    }

    const ungrouped = files.filter((f) => !f.groupId || !groups.some((g) => g.id === f.groupId));
    if (ungrouped.length > 0 || groups.length > 0) {
      const ungWrap = document.createElement('div');
      ungWrap.className = 'content-att-ungrouped';
      wireDropTarget(ungWrap, null);
      if (ungrouped.length > 0) {
        const tiles = document.createElement('div');
        tiles.className = 'content-att-tiles';
        for (const f of ungrouped) {
          tiles.appendChild(makeAttachmentTile(f, groups));
        }
        ungWrap.appendChild(tiles);
      }
      attGrid.appendChild(ungWrap);
    }

    syncFade();
    requestAnimationFrame(syncFade);
  }

  async function loadProjectChats(projectId) {
    if (!projectId) return [];
    if (api?.chats?.list) {
      try {
        const res = await api.chats.list(projectId);
        const list = Array.isArray(res?.chats) ? res.chats : [];
        chatsByProject.set(projectId, list);
        return list;
      } catch {
        return chatsByProject.get(projectId) || [];
      }
    }
    return chatsByProject.get(projectId) || [];
  }

  async function refreshProjects(switchChat = false) {
    if (api?.projects?.list) {
      try {
        const res = await api.projects.list();
        if (res && res.ok) {
          projects = Array.isArray(res.projects) ? res.projects : [];
          activeId = res.activeId || projects[0]?.id || '';
        }
      } catch {}
    } else if (!projects.length) {
      projects = loadFallbackProjects();
      try { activeId = localStorage.getItem(ACTIVE_KEY) || projects[0]?.id || ''; } catch {}
    }
    if (activeId) {
      const [chats] = await Promise.all([loadProjectChats(activeId), loadProjectFiles(activeId)]);
      if (switchChat) {
        let latestDoc = null;
        if (chats.length && api?.chats?.get) {
          latestDoc = await api.chats.get(activeId, chats[0].id).catch(() => null);
        }
        window.ZCONTENT_CHAT?.switchProject?.(activeId, latestDoc);
      }
    } else if (switchChat) {
      window.ZCONTENT_CHAT?.switchProject?.('', null);
    }
    render();
    renderAttachments();
  }

  async function selectProject(id, emit = true) {
    const found = projects.find((p) => p.id === id);
    if (!found) return;
    disarmDelete();
    activeId = found.id;
    if (api?.projects?.select) {
      await api.projects.select(found.id).catch(() => {});
    } else {
      saveFallback();
    }
    const [chats] = await Promise.all([loadProjectChats(found.id), loadProjectFiles(found.id)]);
    let latestDoc = null;
    if (chats.length && api?.chats?.get) {
      latestDoc = await api.chats.get(found.id, chats[0].id).catch(() => null);
    }
    window.ZCONTENT_CHAT?.switchProject?.(found.id, latestDoc);
    render();
    renderAttachments();
    if (emit) {
      document.dispatchEvent(new CustomEvent('zenith-content-project-select', { detail: { project: { ...found } } }));
    }
  }

  async function createProject(name, { inlineRename } = {}) {
    const trimmed = String(name || '').trim();
    disarmDelete();
    let item = null;
    if (api?.projects?.create) {
      const res = await api.projects.create(trimmed).catch(() => null);
      if (res?.ok && res.project) {
        item = res.project;
        projects = Array.isArray(res.projects) ? res.projects : [item, ...projects];
        activeId = res.activeId || item.id;
      }
    }
    if (!item) {
      const id = 'cp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
      item = { id, name: trimmed || `Project ${projects.length + 1}`, updatedAt: Date.now() };
      projects.unshift(item);
      activeId = id;
      saveFallback();
    }
    chatsByProject.set(item.id, []);
    filesByProject.set(item.id, []);
    groupsByProject.set(item.id, []);
    if (query) {
      query = '';
      if (searchInput) searchInput.value = '';
    }
    const shouldRename = inlineRename !== undefined ? Boolean(inlineRename) : !trimmed;
    renamingId = shouldRename ? item.id : null;
    window.ZCONTENT_CHAT?.switchProject?.(item.id, null);
    render();
    renderAttachments();
    if (listEl) listEl.scrollTop = 0;
    syncFade();
    document.dispatchEvent(new CustomEvent('zenith-content-new-project', { detail: { project: { ...item }, source: 'sidebar' } }));
    return item;
  }

  async function ensureActiveProject() {
    if (activeId && projects.some((p) => p.id === activeId)) return activeId;
    if (projects.length) {
      await selectProject(projects[0].id);
      return activeId;
    }
    const created = await createProject('Project 1', { inlineRename: false });
    return created?.id || '';
  }

  async function renameProject(id, nextName) {
    const item = projects.find((p) => p.id === id);
    renamingId = null;
    const clean = String(nextName || '').trim();
    if (item && clean) {
      if (api?.projects?.rename) {
        const res = await api.projects.rename(id, clean).catch(() => null);
        if (res?.ok) {
          projects = Array.isArray(res.projects) ? res.projects : projects;
        }
      } else {
        item.name = clean;
        item.updatedAt = Date.now();
        saveFallback();
      }
    }
    render();
  }

  async function deleteProject(id) {
    disarmDelete();
    const idx = projects.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const wasActive = activeId === id;
    if (api?.projects?.delete) {
      const res = await api.projects.delete(id).catch(() => null);
      if (res?.ok) {
        projects = Array.isArray(res.projects) ? res.projects : projects.filter((p) => p.id !== id);
        activeId = res.activeId || projects[0]?.id || '';
      }
    } else {
      projects.splice(idx, 1);
      if (wasActive) activeId = projects[0]?.id || '';
      saveFallback();
    }
    chatsByProject.delete(id);
    filesByProject.delete(id);
    groupsByProject.delete(id);
    busyProjects.delete(id);
    if (renamingId === id) renamingId = null;
    window.ZCONTENT_CHAT?.removeProjectState?.(id);
    if (wasActive) {
      if (activeId) {
        const [chats] = await Promise.all([loadProjectChats(activeId), loadProjectFiles(activeId)]);
        let latestDoc = null;
        if (chats.length && api?.chats?.get) {
          latestDoc = await api.chats.get(activeId, chats[0].id).catch(() => null);
        }
        window.ZCONTENT_CHAT?.switchProject?.(activeId, latestDoc);
      } else {
        window.ZCONTENT_CHAT?.switchProject?.('', null);
      }
    }
    render();
    renderAttachments();
    document.dispatchEvent(new CustomEvent('zenith-content-project-delete', { detail: { id } }));
  }

  async function openProjectChat(projectId, chatId) {
    if (!api?.chats?.get) return;
    const doc = await api.chats.get(projectId, chatId).catch(() => null);
    if (!doc) return;
    if (activeId !== projectId) {
      activeId = projectId;
      if (api?.projects?.select) await api.projects.select(projectId).catch(() => {});
      window.ZCONTENT_CHAT?.switchProject?.(projectId, null);
    }
    window.ZCONTENT_CHAT?.openChat?.(doc);
    render();
  }

  async function deleteProjectChat(projectId, chatId) {
    if (api?.chats?.delete) {
      await api.chats.delete(projectId, chatId).catch(() => {});
    }
    const chats = await loadProjectChats(projectId);
    if (window.ZCONTENT_CHAT?.currentChatId?.() === chatId) {
      if (chats.length && api?.chats?.get) {
        const doc = await api.chats.get(projectId, chats[0].id).catch(() => null);
        if (doc) window.ZCONTENT_CHAT?.openChat?.(doc);
        else window.ZCONTENT_CHAT?.newChat?.();
      } else {
        window.ZCONTENT_CHAT?.newChat?.();
      }
    }
    render();
  }

  function showContextMenu(e, proj) {
    e.preventDefault();
    e.stopPropagation();
    closeCtxMenu();

    const menu = document.createElement('div');
    menu.className = 'content-ctx-menu';
    menu.setAttribute('role', 'menu');

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'content-ctx-item';
    renameBtn.setAttribute('role', 'menuitem');
    renameBtn.textContent = 'Rename';
    renameBtn.addEventListener('click', () => {
      closeCtxMenu();
      renamingId = proj.id;
      render();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'content-ctx-item';
    delBtn.dataset.danger = '1';
    delBtn.setAttribute('role', 'menuitem');
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', () => {
      closeCtxMenu();
      armDelete(proj.id);
    });

    menu.append(renameBtn, delBtn);
    document.body.appendChild(menu);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = menu.getBoundingClientRect();
    menu.style.left = Math.min(e.clientX, Math.max(8, vw - rect.width - 8)) + 'px';
    menu.style.top = Math.min(e.clientY, Math.max(8, vh - rect.height - 8)) + 'px';
    ctxMenu = menu;
  }

  function render() {
    if (!listEl) return;
    const q = query.trim().toLowerCase();
    const visible = q ? projects.filter((p) => p.name.toLowerCase().includes(q)) : projects;
    const currentChatId = window.ZCONTENT_CHAT?.currentChatId?.() || '';
    listEl.textContent = '';

    for (const proj of visible) {
      const isActive = proj.id === activeId;
      const isBusy = busyProjects.has(proj.id);
      const isArmed = armedDeleteId === proj.id;

      const row = document.createElement('div');
      row.className = 'content-proj-row';
      row.setAttribute('role', 'option');
      row.setAttribute('tabindex', '0');
      row.setAttribute('aria-selected', String(isActive));
      row.dataset.id = proj.id;
      if (isBusy) row.dataset.busy = '1';

      if (isBusy) {
        const dot = document.createElement('span');
        dot.className = 'content-proj-dot';
        dot.setAttribute('aria-hidden', 'true');
        row.appendChild(dot);
      }

      if (renamingId === proj.id) {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'content-proj-rename';
        inp.value = proj.name;
        inp.setAttribute('aria-label', 'Project name');
        let done = false;
        const commit = () => {
          if (done) return;
          done = true;
          renameProject(proj.id, inp.value);
        };
        inp.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') { e.preventDefault(); commit(); }
          else if (e.key === 'Escape') { e.preventDefault(); done = true; renamingId = null; render(); }
        });
        inp.addEventListener('blur', commit);
        inp.addEventListener('click', (e) => e.stopPropagation());
        row.appendChild(inp);
        requestAnimationFrame(() => { inp.focus(); inp.select(); });
      } else {
        const nameEl = document.createElement('span');
        nameEl.className = 'content-proj-name';
        nameEl.textContent = proj.name;
        nameEl.title = proj.name;
        row.appendChild(nameEl);

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'content-proj-del';
        if (isArmed) delBtn.dataset.armed = '1';
        delBtn.setAttribute('aria-label', isArmed ? `Confirm delete ${proj.name}` : `Delete ${proj.name}`);
        delBtn.title = isArmed ? 'Click again to delete' : 'Delete project';
        delBtn.innerHTML = '<svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>';
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (armedDeleteId === proj.id) deleteProject(proj.id);
          else armDelete(proj.id);
        });
        row.appendChild(delBtn);
      }

      row.addEventListener('click', () => {
        if (renamingId !== proj.id) selectProject(proj.id);
      });
      row.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        renamingId = proj.id;
        render();
      });
      row.addEventListener('contextmenu', (e) => showContextMenu(e, proj));
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectProject(proj.id);
        }
      });

      listEl.appendChild(row);

      if (isActive) {
        const chats = chatsByProject.get(proj.id) || [];
        if (chats.length > 0) {
          const sub = document.createElement('div');
          sub.className = 'content-proj-chats';
          sub.setAttribute('aria-label', `${proj.name} chats`);
          for (const ch of chats) {
            const cRow = document.createElement('div');
            cRow.className = 'content-chat-row';
            cRow.setAttribute('role', 'button');
            cRow.setAttribute('tabindex', '0');
            cRow.setAttribute('aria-selected', String(ch.id === currentChatId));
            cRow.dataset.chatId = ch.id;

            const titleEl = document.createElement('span');
            titleEl.className = 'content-chat-title';
            titleEl.textContent = ch.title || 'Untitled chat';
            titleEl.title = ch.title || 'Untitled chat';
            cRow.appendChild(titleEl);

            const cDel = document.createElement('button');
            cDel.type = 'button';
            cDel.className = 'content-chat-del';
            cDel.setAttribute('aria-label', `Delete chat ${ch.title || ''}`);
            cDel.innerHTML = '<svg width="9" height="9" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>';
            cDel.addEventListener('click', (e) => {
              e.stopPropagation();
              deleteProjectChat(proj.id, ch.id);
            });
            cRow.appendChild(cDel);

            cRow.addEventListener('click', () => openProjectChat(proj.id, ch.id));
            cRow.addEventListener('keydown', (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openProjectChat(proj.id, ch.id);
              }
            });
            sub.appendChild(cRow);
          }
          listEl.appendChild(sub);
        }
      }
    }

    syncFade();
    requestAnimationFrame(syncFade);
  }

  function sync(studioId) {
    const active = studioId === 'content';
    for (const pane of [leftPane, midPane]) {
      pane.setAttribute('aria-hidden', active ? 'false' : 'true');
      if (active) pane.removeAttribute('inert');
      else pane.setAttribute('inert', '');
    }
    if (active) {
      refreshProjects(true);
    } else {
      closeCtxMenu();
      disarmDelete();
    }
  }

  let activeTool = '';

  function setTool(nextTool, emit = true) {
    const t = TOOLS.includes(nextTool) ? nextTool : '';
    const changed = t !== activeTool;
    activeTool = t;
    for (const btn of toolBtns) {
      btn.setAttribute('aria-pressed', String(btn.dataset.tool === t));
    }
    if (t) {
      leftPane.dataset.tool = t;
      midPane.dataset.tool = t;
    } else {
      delete leftPane.dataset.tool;
      delete midPane.dataset.tool;
    }
    if (emit && changed) {
      document.dispatchEvent(new CustomEvent('zenith-content-tool-change', { detail: { tool: t } }));
    }
    return t;
  }

  for (const btn of toolBtns) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.tool === activeTool ? '' : btn.dataset.tool;
      setTool(next);
    });
  }

  newProjectBtn?.addEventListener('click', () => createProject(''));
  searchInput?.addEventListener('input', () => {
    query = searchInput.value;
    render();
  });
  searchInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && searchInput.value) {
      e.preventDefault();
      searchInput.value = '';
      query = '';
      render();
    }
  });
  listEl?.addEventListener('scroll', () => { closeCtxMenu(); syncFade(); }, { passive: true });
  attGrid?.addEventListener('scroll', syncFade, { passive: true });
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(syncFade);
    if (listEl) ro.observe(listEl);
    if (attGrid) ro.observe(attGrid);
  }

  attAddGroupBtn?.addEventListener('click', () => createGroup(''));
  attAddBtn?.addEventListener('click', () => { pendingUploadGroupId = null; attInput?.click(); });
  attInput?.addEventListener('change', async () => {
    const files = attInput.files ? [...attInput.files] : [];
    const targetGroup = pendingUploadGroupId;
    pendingUploadGroupId = null;
    attInput.value = '';
    if (files.length) await addFilesToProject(files, targetGroup);
  });

  if (attBox) {
    attBox.addEventListener('dragenter', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepth += 1;
      attBox.dataset.drag = '1';
    });
    attBox.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      attBox.dataset.drag = '1';
    });
    attBox.addEventListener('dragleave', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) delete attBox.dataset.drag;
    });
    attBox.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepth = 0;
      delete attBox.dataset.drag;
      const moved = draggingFileName || e.dataTransfer?.getData('application/x-zenith-content-file') || '';
      draggingFileName = null;
      if (moved) {
        await assignFileGroup(moved, null);
        return;
      }
      const files = e.dataTransfer?.files ? [...e.dataTransfer.files] : [];
      if (files.length) await addFilesToProject(files, null);
    });
  }

  document.addEventListener('pointerdown', (e) => {
    if (ctxMenu && !ctxMenu.contains(e.target)) closeCtxMenu();
    if (armedDeleteId && !e.target.closest?.('.content-proj-del')) disarmDelete();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeCtxMenu();
      disarmDelete();
    }
  });

  document.addEventListener('zenith-content-busy', (e) => {
    const ids = Array.isArray(e?.detail?.projectIds) ? e.detail.projectIds : [];
    busyProjects = new Set(ids);
    render();
  });

  document.addEventListener('zenith-content-chats-changed', async (e) => {
    const pid = e?.detail?.projectId || activeId;
    if (pid) {
      await loadProjectChats(pid);
      render();
    }
  });

  document.addEventListener('zenith-content-files-changed', async (e) => {
    const pid = e?.detail?.projectId || activeId;
    if (!pid) return;
    if (Array.isArray(e?.detail?.files)) {
      filesByProject.set(pid, e.detail.files);
      if (Array.isArray(e?.detail?.groups)) groupsByProject.set(pid, e.detail.groups);
    } else {
      await loadProjectFiles(pid);
    }
    if (pid === activeId) renderAttachments();
  });

  document.addEventListener('zenith-studio-change', (e) => {
    sync(e?.detail?.id || document.querySelector('.app')?.dataset?.studio || 'base');
  });

  window.ZCONTENT_STUDIO = {
    tool: () => activeTool,
    setTool,
    listProjects: () => projects.map((p) => ({ ...p })),
    activeProject: () => projects.find((p) => p.id === activeId) || null,
    activeProjectId: () => activeId,
    listFiles: () => (activeId ? (filesByProject.get(activeId) || []).map((f) => ({ ...f })) : []),
    listGroups: () => (activeId ? (groupsByProject.get(activeId) || []).map((g) => ({ ...g })) : []),
    addFiles: addFilesToProject,
    removeFile: removeAttachment,
    createGroup,
    renameGroup,
    toggleGroup,
    deleteGroup,
    assignFileGroup,
    ensureActiveProject,
    createProject,
    selectProject,
    renameProject,
    deleteProject,
  };

  setTool('', false);
  refreshProjects(false);
  sync(document.querySelector('.app')?.dataset?.studio || 'base');
})();
