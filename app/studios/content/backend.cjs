'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

const SAFE_ID_RE = /^cp_[a-z0-9_-]{3,48}$/i;
const SAFE_CHAT_RE = /^[a-z0-9_-]{3,80}$/i;

function baseDir() {
  const d = path.join(app.getPath('userData'), 'content-projects');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function indexPath() {
  return path.join(baseDir(), 'projects.json');
}

function readStore() {
  try {
    const raw = JSON.parse(fs.readFileSync(indexPath(), 'utf8'));
    const projects = Array.isArray(raw?.projects)
      ? raw.projects
          .filter((p) => p && typeof p.id === 'string' && SAFE_ID_RE.test(p.id) && typeof p.name === 'string')
          .map((p) => ({
            id: p.id,
            name: p.name.trim() || 'Untitled Project',
            createdAt: Number(p.createdAt) || Date.now(),
            updatedAt: Number(p.updatedAt) || Date.now(),
          }))
      : [];
    const activeId = typeof raw?.activeId === 'string' && projects.some((p) => p.id === raw.activeId)
      ? raw.activeId
      : (projects[0]?.id || '');
    return { projects, activeId };
  } catch {
    return { projects: [], activeId: '' };
  }
}

function writeStore(store) {
  const tmp = indexPath() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ projects: store.projects, activeId: store.activeId }, null, 2), 'utf8');
  fs.renameSync(tmp, indexPath());
}

function projectRoot(id) {
  const clean = String(id || '').trim();
  if (!SAFE_ID_RE.test(clean)) return null;
  return path.join(baseDir(), clean);
}

function projectDir(id) {
  const root = projectRoot(id);
  if (!root) return null;
  const filesDir = path.join(root, 'files');
  fs.mkdirSync(filesDir, { recursive: true });
  return filesDir;
}

function chatsDir(id) {
  const root = projectRoot(id);
  if (!root) return null;
  const d = path.join(root, 'chats');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function listProjects() {
  const store = readStore();
  return { ok: true, projects: store.projects, activeId: store.activeId };
}

function createProject(name) {
  const store = readStore();
  const id = 'cp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  const cleanName = String(name || '').trim().slice(0, 120) || `Project ${store.projects.length + 1}`;
  const now = Date.now();
  const project = { id, name: cleanName, createdAt: now, updatedAt: now };
  projectDir(id);
  chatsDir(id);
  store.projects.unshift(project);
  store.activeId = id;
  writeStore(store);
  return { ok: true, project, projects: store.projects, activeId: store.activeId, workspace: projectDir(id) };
}

function renameProject(id, name) {
  const store = readStore();
  const proj = store.projects.find((p) => p.id === String(id || '').trim());
  if (!proj) return { ok: false, error: 'Project not found' };
  const cleanName = String(name || '').trim().slice(0, 120);
  if (!cleanName) return { ok: false, error: 'Name required' };
  proj.name = cleanName;
  proj.updatedAt = Date.now();
  writeStore(store);
  return { ok: true, project: proj, projects: store.projects, activeId: store.activeId };
}

function selectProject(id) {
  const store = readStore();
  const proj = store.projects.find((p) => p.id === String(id || '').trim());
  if (!proj) return { ok: false, error: 'Project not found' };
  store.activeId = proj.id;
  writeStore(store);
  return { ok: true, project: proj, activeId: store.activeId, workspace: projectDir(proj.id) };
}

function deleteProject(id) {
  const store = readStore();
  const cleanId = String(id || '').trim();
  const idx = store.projects.findIndex((p) => p.id === cleanId);
  if (idx < 0) return { ok: false, error: 'Project not found' };
  store.projects.splice(idx, 1);
  if (store.activeId === cleanId) {
    store.activeId = store.projects[0]?.id || '';
  }
  writeStore(store);
  const root = projectRoot(cleanId);
  if (root && fs.existsSync(root)) {
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  }
  return { ok: true, id: cleanId, projects: store.projects, activeId: store.activeId };
}

function deriveChatTitle(chat) {
  if (typeof chat?.title === 'string' && chat.title.trim()) return chat.title.trim().slice(0, 80);
  const firstUser = Array.isArray(chat?.messages)
    ? chat.messages.find((m) => m && m.role === 'user' && typeof m.content === 'string' && m.content.trim())
    : null;
  if (!firstUser) return 'Untitled chat';
  return firstUser.content.replace(/\s+/g, ' ').trim().slice(0, 64);
}

function listChats(projectId) {
  const dir = chatsDir(projectId);
  if (!dir) return { ok: true, chats: [] };
  const out = [];
  try {
    for (const ent of fs.readdirSync(dir)) {
      if (!ent.endsWith('.json')) continue;
      try {
        const doc = JSON.parse(fs.readFileSync(path.join(dir, ent), 'utf8'));
        if (!doc || typeof doc.id !== 'string') continue;
        out.push({
          id: doc.id,
          projectId,
          title: deriveChatTitle(doc),
          updatedAt: Number(doc.updatedAt) || 0,
          messageCount: Array.isArray(doc.messages) ? doc.messages.length : 0,
        });
      } catch {}
    }
  } catch {}
  out.sort((a, b) => b.updatedAt - a.updatedAt);
  return { ok: true, chats: out };
}

function getChat(projectId, chatId) {
  const dir = chatsDir(projectId);
  const cid = String(chatId || '').trim();
  if (!dir || !SAFE_CHAT_RE.test(cid)) return null;
  const fp = path.join(dir, `${cid}.json`);
  try {
    return JSON.parse(fs.readFileSync(fp, 'utf8'));
  } catch {
    return null;
  }
}

function saveChat(projectId, chat) {
  const dir = chatsDir(projectId);
  const cid = String(chat?.id || '').trim();
  if (!dir || !SAFE_CHAT_RE.test(cid)) return { ok: false, error: 'Invalid chat id' };
  const doc = {
    id: cid,
    session: String(chat?.session || cid),
    studio: 'content',
    projectId: String(projectId),
    title: deriveChatTitle(chat),
    model: chat?.model || null,
    messages: Array.isArray(chat?.messages) ? chat.messages : [],
    presented: Array.isArray(chat?.presented) ? chat.presented : [],
    changed: Array.isArray(chat?.changed) ? chat.changed : [],
    questions: Array.isArray(chat?.questions) ? chat.questions : [],
    updatedAt: Date.now(),
  };
  const fp = path.join(dir, `${cid}.json`);
  const tmp = fp + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8');
  fs.renameSync(tmp, fp);

  const store = readStore();
  const proj = store.projects.find((p) => p.id === String(projectId));
  if (proj) {
    proj.updatedAt = doc.updatedAt;
    writeStore(store);
  }
  return { ok: true, chat: { id: doc.id, projectId: doc.projectId, title: doc.title, updatedAt: doc.updatedAt } };
}

function deleteChat(projectId, chatId) {
  const dir = chatsDir(projectId);
  const cid = String(chatId || '').trim();
  if (!dir || !SAFE_CHAT_RE.test(cid)) return { ok: false };
  const fp = path.join(dir, `${cid}.json`);
  try {
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
    return { ok: true, id: cid };
  } catch {
    return { ok: false };
  }
}

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp', '.svg']);
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v']);
const TEXT_EXTS = new Set(['.txt', '.md']);

function classifyExt(ext) {
  const e = String(ext || '').toLowerCase();
  if (IMAGE_EXTS.has(e)) return 'image';
  if (VIDEO_EXTS.has(e)) return 'video';
  if (TEXT_EXTS.has(e)) return 'text';
  return null;
}

function sanitizeFileName(rawName) {
  const base = path.basename(String(rawName || '').trim()).replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_');
  const ext = path.extname(base).toLowerCase();
  const stem = path.basename(base, path.extname(base)).trim().slice(0, 80) || 'file';
  return { name: `${stem}${ext}`, stem, ext };
}

function uniqueDest(dir, stem, ext) {
  let candidate = `${stem}${ext}`;
  let idx = 1;
  while (fs.existsSync(path.join(dir, candidate))) {
    candidate = `${stem}-${idx}${ext}`;
    idx += 1;
  }
  return candidate;
}

function fileEntry(full, name) {
  const st = fs.statSync(full);
  const ext = path.extname(name).toLowerCase();
  const kind = classifyExt(ext) || 'file';
  return {
    name,
    path: full,
    ext: ext.replace(/^\./, ''),
    kind,
    url: `zenith://local/?p=${encodeURIComponent(full)}`,
    isDir: st.isDirectory(),
    size: st.size,
    updatedAt: st.mtimeMs,
  };
}

const SAFE_GROUP_RE = /^cg_[a-z0-9_-]{3,48}$/i;

function groupsPath(projectId) {
  const root = projectRoot(projectId);
  return root ? path.join(root, 'groups.json') : null;
}

function readGroupsStore(projectId) {
  const gp = groupsPath(projectId);
  if (!gp) return { groups: [], fileGroup: {} };
  try {
    const raw = JSON.parse(fs.readFileSync(gp, 'utf8'));
    const groups = Array.isArray(raw?.groups)
      ? raw.groups
          .filter((g) => g && typeof g.id === 'string' && SAFE_GROUP_RE.test(g.id) && typeof g.name === 'string')
          .map((g) => ({
            id: g.id,
            name: g.name.trim() || 'Untitled Group',
            collapsed: Boolean(g.collapsed),
          }))
      : [];
    const validIds = new Set(groups.map((g) => g.id));
    const fileGroup = {};
    if (raw?.fileGroup && typeof raw.fileGroup === 'object') {
      for (const [fn, gid] of Object.entries(raw.fileGroup)) {
        if (typeof gid === 'string' && validIds.has(gid)) fileGroup[path.basename(fn)] = gid;
      }
    }
    return { groups, fileGroup };
  } catch {
    return { groups: [], fileGroup: {} };
  }
}

function writeGroupsStore(projectId, store) {
  const gp = groupsPath(projectId);
  if (!gp) return;
  const tmp = gp + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ groups: store.groups, fileGroup: store.fileGroup }, null, 2), 'utf8');
  fs.renameSync(tmp, gp);
}

function listProjectFiles(projectId) {
  const dir = projectDir(projectId);
  if (!dir) return { ok: true, files: [], groups: [] };
  const gs = readGroupsStore(projectId);
  const files = [];
  try {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory()) continue;
      const full = path.join(dir, ent.name);
      const entry = fileEntry(full, ent.name);
      entry.groupId = gs.fileGroup[ent.name] || null;
      files.push(entry);
    }
  } catch {}
  files.sort((a, b) => b.updatedAt - a.updatedAt);
  return { ok: true, files, groups: gs.groups, workspace: dir };
}

function addProjectFile(projectId, req) {
  const dir = projectDir(projectId);
  if (!dir) return { ok: false, error: 'Project not found' };
  const sourcePath = typeof req?.sourcePath === 'string' ? req.sourcePath.trim() : '';
  const rawName = typeof req?.name === 'string' && req.name.trim()
    ? req.name.trim()
    : (sourcePath ? path.basename(sourcePath) : '');
  const { stem, ext } = sanitizeFileName(rawName);
  if (!classifyExt(ext)) {
    return { ok: false, error: `Unsupported file type: ${ext || 'unknown'}` };
  }
  const destName = uniqueDest(dir, stem, ext);
  const destPath = path.join(dir, destName);
  try {
    if (sourcePath && fs.existsSync(sourcePath)) {
      fs.copyFileSync(sourcePath, destPath);
    } else if (typeof req?.dataBase64 === 'string') {
      const b64 = req.dataBase64.includes(',') ? req.dataBase64.split(',').pop() : req.dataBase64;
      fs.writeFileSync(destPath, Buffer.from(b64, 'base64'));
    } else {
      return { ok: false, error: 'Missing file data' };
    }
    const gid = typeof req?.groupId === 'string' ? req.groupId.trim() : '';
    if (gid && SAFE_GROUP_RE.test(gid)) {
      const gs = readGroupsStore(projectId);
      if (gs.groups.some((g) => g.id === gid)) {
        gs.fileGroup[destName] = gid;
        writeGroupsStore(projectId, gs);
      }
    }
    const list = listProjectFiles(projectId);
    const entry = list.files.find((f) => f.name === destName) || fileEntry(destPath, destName);
    return { ok: true, file: entry, files: list.files, groups: list.groups };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

function removeProjectFile(projectId, fileName) {
  const dir = projectDir(projectId);
  const safeName = path.basename(String(fileName || '').trim());
  if (!dir || !safeName) return { ok: false, error: 'Invalid file' };
  const target = path.join(dir, safeName);
  try {
    if (fs.existsSync(target)) fs.unlinkSync(target);
    const gs = readGroupsStore(projectId);
    if (gs.fileGroup[safeName]) {
      delete gs.fileGroup[safeName];
      writeGroupsStore(projectId, gs);
    }
    const list = listProjectFiles(projectId);
    return { ok: true, files: list.files, groups: list.groups };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

function createGroup(projectId, name) {
  if (!projectDir(projectId)) return { ok: false, error: 'Project not found' };
  const gs = readGroupsStore(projectId);
  const id = 'cg_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  const cleanName = String(name || '').trim().slice(0, 80) || `Group ${gs.groups.length + 1}`;
  const group = { id, name: cleanName, collapsed: false };
  gs.groups.push(group);
  writeGroupsStore(projectId, gs);
  const list = listProjectFiles(projectId);
  return { ok: true, group, groups: list.groups, files: list.files };
}

function renameGroup(projectId, groupId, name) {
  if (!projectDir(projectId)) return { ok: false, error: 'Project not found' };
  const gs = readGroupsStore(projectId);
  const grp = gs.groups.find((g) => g.id === String(groupId || '').trim());
  if (!grp) return { ok: false, error: 'Group not found' };
  const cleanName = String(name || '').trim().slice(0, 80);
  if (cleanName) {
    grp.name = cleanName;
    writeGroupsStore(projectId, gs);
  }
  const list = listProjectFiles(projectId);
  return { ok: true, group: grp, groups: list.groups, files: list.files };
}

function toggleGroup(projectId, groupId, collapsed) {
  if (!projectDir(projectId)) return { ok: false, error: 'Project not found' };
  const gs = readGroupsStore(projectId);
  const grp = gs.groups.find((g) => g.id === String(groupId || '').trim());
  if (!grp) return { ok: false, error: 'Group not found' };
  grp.collapsed = Boolean(collapsed);
  writeGroupsStore(projectId, gs);
  const list = listProjectFiles(projectId);
  return { ok: true, group: grp, groups: list.groups, files: list.files };
}

function deleteGroup(projectId, groupId) {
  if (!projectDir(projectId)) return { ok: false, error: 'Project not found' };
  const gs = readGroupsStore(projectId);
  const gid = String(groupId || '').trim();
  const idx = gs.groups.findIndex((g) => g.id === gid);
  if (idx < 0) return { ok: false, error: 'Group not found' };
  gs.groups.splice(idx, 1);
  for (const [fn, assigned] of Object.entries(gs.fileGroup)) {
    if (assigned === gid) delete gs.fileGroup[fn];
  }
  writeGroupsStore(projectId, gs);
  const list = listProjectFiles(projectId);
  return { ok: true, groups: list.groups, files: list.files };
}

function setFileGroup(projectId, fileName, groupId) {
  if (!projectDir(projectId)) return { ok: false, error: 'Project not found' };
  const safeName = path.basename(String(fileName || '').trim());
  if (!safeName) return { ok: false, error: 'Invalid file' };
  const gs = readGroupsStore(projectId);
  const gid = typeof groupId === 'string' ? groupId.trim() : '';
  if (gid && gs.groups.some((g) => g.id === gid)) {
    gs.fileGroup[safeName] = gid;
  } else {
    delete gs.fileGroup[safeName];
  }
  writeGroupsStore(projectId, gs);
  const list = listProjectFiles(projectId);
  return { ok: true, groups: list.groups, files: list.files };
}

module.exports = {
  listProjects,
  createProject,
  renameProject,
  selectProject,
  deleteProject,
  projectDir,
  listChats,
  getChat,
  saveChat,
  deleteChat,
  listProjectFiles,
  addProjectFile,
  removeProjectFile,
  createGroup,
  renameGroup,
  toggleGroup,
  deleteGroup,
  setFileGroup,
};
