(() => {
  'use strict';

  const STORAGE_KEY = 'zenith.content.projects.v1';
  const ACTIVE_KEY = 'zenith.content.activeProject.v1';
  const api = window.zenith?.content || null;

  const leftPane = document.getElementById('contentLeftPane');
  const midPane = document.getElementById('contentMidPane');
  const newProjectBtn = document.getElementById('contentNewProjectBtn');
  const searchInput = document.getElementById('contentProjSearch');
  const scrollWrap = document.getElementById('contentProjScrollWrap');
  const listEl = document.getElementById('contentProjList');
  const attBox = document.getElementById('contentAttBox');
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
  let armedDeleteId = null;
  let armedTimer = 0;
  let busyProjects = new Set();
  const chatsByProject = new Map();
  const filesByProject = new Map();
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
        filesByProject.set(projectId, list);
        return list;
      } catch {
        return filesByProject.get(projectId) || [];
      }
    }
    return filesByProject.get(projectId) || [];
  }

  async function addFilesToProject(fileList) {
    const incoming = [...(fileList || [])].filter((f) => f && ALLOWED_EXTS.has(extOf(f.name)));
    if (!incoming.length) return;
    const pid = await ensureActiveProject();
    if (!pid) return;
    for (const file of incoming) {
      const sourcePath = window.zenith?.fs?.pathFor ? window.zenith.fs.pathFor(file) : '';
      if (api?.projects?.addFile) {
        let req = { name: file.name };
        if (sourcePath) req.sourcePath = sourcePath;
        else req.dataBase64 = await readFileAsBase64(file);
        const res = await api.projects.addFile(pid, req).catch(() => null);
        if (res?.ok && Array.isArray(res.files)) {
          filesByProject.set(pid, res.files);
        }
      } else {
        const ext = extOf(file.name);
        const kind = IMG_EXTS.has(ext) ? 'image' : (VID_EXTS.has(ext) ? 'video' : 'text');
        const url = kind === 'image' || kind === 'video' ? await readFileAsBase64(file) : '';
        const list = filesByProject.get(pid) || [];
        list.unshift({ name: file.name, ext, kind, url, size: file.size || 0, updatedAt: Date.now() });
        filesByProject.set(pid, list);
      }
    }
    renderAttachments();
  }

  async function removeAttachment(fileName) {
    if (!activeId || !fileName) return;
    if (api?.projects?.removeFile) {
      const res = await api.projects.removeFile(activeId, fileName).catch(() => null);
      if (res?.ok && Array.isArray(res.files)) {
        filesByProject.set(activeId, res.files);
      }
    } else {
      const list = (filesByProject.get(activeId) || []).filter((f) => f.name !== fileName);
      filesByProject.set(activeId, list);
    }
    renderAttachments();
  }

  function renderAttachments() {
    if (!attGrid) return;
    const files = activeId ? (filesByProject.get(activeId) || []) : [];
    attGrid.textContent = '';

    for (const f of files) {
      const tile = document.createElement('div');
      tile.className = 'content-att-tile';
      tile.dataset.kind = f.kind || 'file';
      tile.dataset.name = f.name || '';
      tile.title = f.name || '';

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
        badge.innerHTML = '<svg width="8" height="8" viewBox="0 0 12 12" fill="currentColor"><path d="M3.2 2.2 10 6 3.2 9.8z"/></svg>';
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
      rm.innerHTML = '<svg width="9" height="9" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>';
      rm.addEventListener('click', (e) => {
        e.stopPropagation();
        removeAttachment(f.name);
      });
      tile.appendChild(rm);

      attGrid.appendChild(tile);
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

  attAddBtn?.addEventListener('click', () => attInput?.click());
  attInput?.addEventListener('change', async () => {
    const files = attInput.files ? [...attInput.files] : [];
    attInput.value = '';
    if (files.length) await addFilesToProject(files);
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
      const files = e.dataTransfer?.files ? [...e.dataTransfer.files] : [];
      if (files.length) await addFilesToProject(files);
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

  document.addEventListener('zenith-studio-change', (e) => {
    sync(e?.detail?.id || document.querySelector('.app')?.dataset?.studio || 'base');
  });

  window.ZCONTENT_STUDIO = {
    listProjects: () => projects.map((p) => ({ ...p })),
    activeProject: () => projects.find((p) => p.id === activeId) || null,
    activeProjectId: () => activeId,
    listFiles: () => (activeId ? (filesByProject.get(activeId) || []).map((f) => ({ ...f })) : []),
    addFiles: addFilesToProject,
    removeFile: removeAttachment,
    ensureActiveProject,
    createProject,
    selectProject,
    renameProject,
    deleteProject,
  };

  refreshProjects(false);
  sync(document.querySelector('.app')?.dataset?.studio || 'base');
})();
