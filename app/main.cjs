'use strict';

const { app, BrowserWindow, dialog, ipcMain, nativeTheme, protocol, screen, session, shell } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Logs what would otherwise open Electron's raw error box, and brings a crashed window back.
require('./crash-guard.cjs').install();
// Taskbar grouping and notifications on Windows follow the installer's app id.
if (process.platform === 'win32') app.setAppUserModelId('app.zenith.desktop');

// zenith:// serves a workspace file to a chat message (images in an answer, a picture a
// manager made). It reads files only, and only from the workspace or the home folder.
protocol.registerSchemesAsPrivileged([
  { scheme: 'zenith', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
  '.pdf': 'application/pdf', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mp4': 'video/mp4', '.webm': 'video/webm',
};

// A path a window may ask the desktop to open: inside the workspace or the home folder.
const inside = (root, target) => {
  const r = path.resolve(root).toLowerCase(), t = path.resolve(target).toLowerCase();
  return t === r || t.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
};
function allowedPath(p) {
  if (typeof p !== 'string' || !p.trim()) return null;
  const abs = path.resolve(p);
  const ws = wsPath();
  return (ws && inside(ws, abs)) || inside(os.homedir(), abs) ? abs : null;
}

const BG = { dark: '#000000', light: '#ffffff' };
let win = null;
let settingsWin = null;
const noteWins = new Map();          // a note's key -> its window (see "Notes" below)
const noteCtx = new Map();           // a note window's webContents id -> what it shows
const plugins = require('./plugins.cjs');
const pluginUi = require('./plugin-ui.cjs');
const pluginUiErrors = new Map();
const pluginState = () => plugins.list().map(({ id, name, version, description, repository, enabled, status, error, capabilities }) => ({
  id, name, version, description, repository, enabled, status: pluginUiErrors.has(id) ? 'error' : status,
  error: pluginUiErrors.get(id) || error, capabilities,
}));
function applyPluginUi(contents) {
  return pluginUi.update(contents, plugins.ui(), (id, message) => {
    pluginUiErrors.set(id, 'Appearance: ' + message);
    broadcast('plugins:changed', pluginState());
  });
}

const WEB_PREFS = {
  preload: path.join(__dirname, 'preload.cjs'),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  spellcheck: false,
};

// Links never open inside an app window.
function harden(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (e) => e.preventDefault());
}

// The icon of every window (the taskbar, Alt+Tab). An installed copy also has it in its .exe (build/icon.png).
const APP_ICON = path.join(__dirname, 'icon.png');

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 620,
    frame: false,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? BG.dark : BG.light,
    title: 'Zenith',
    icon: APP_ICON,
    webPreferences: WEB_PREFS,
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());

  const pushState = () => {
    if (!win || win.isDestroyed()) return;
    win.webContents.send('window:state', { maximized: win.isMaximized() });
  };
  win.on('maximize', pushState);
  win.on('unmaximize', pushState);
  win.webContents.on('did-finish-load', pushState);
  win.webContents.once('did-finish-load', () => verifyConnections());
  win.webContents.on('did-finish-load', () => applyPluginUi(win.webContents));

  harden(win.webContents);

  // Closing the window ends the work: running agents stop and the hidden page_check windows close, so the app can quit.
  win.on('closed', () => {
    win = null;
    for (const w of [...noteWins.values()]) if (!w.isDestroyed()) w.close();
    try { require('./chat.cjs').cancelAll(); } catch (e) {}
    try { require('./vision.cjs').dispose(); } catch (e) {}
    // A window nobody can see (a helper that was not closed) would keep the app alive for good, holding the single-instance
    // lock, so that the next start of Zenith ends at once and never shows up. With no window to look at the app is over.
    setTimeout(() => {
      if (win && !win.isDestroyed()) return;                                   // the user started it again meanwhile
      if (!BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isVisible())) app.quit();
    }, 3000);
  });
}

// Settings: its own frameless window, transparent so the rounded card is the window.
const SETTINGS = { width: 692, height: 600 };
function openSettings() {
  if (settingsWin) {
    if (settingsWin.isMinimized()) settingsWin.restore();
    settingsWin.focus();
    return;
  }
  const b = win ? win.getBounds() : null;
  settingsWin = new BrowserWindow({
    ...SETTINGS,
    ...(b ? {
      x: Math.round(b.x + (b.width - SETTINGS.width) / 2),
      y: Math.round(b.y + (b.height - SETTINGS.height) / 2),
    } : { center: true }),
    parent: win || undefined,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    title: 'Settings',
    icon: APP_ICON,
    webPreferences: WEB_PREFS,
  });
  settingsWin.webContents.on('did-finish-load', () => applyPluginUi(settingsWin.webContents));
  settingsWin.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  settingsWin.once('ready-to-show', () => settingsWin && settingsWin.show());
  harden(settingsWin.webContents);
  settingsWin.on('closed', () => { settingsWin = null; });
}

const senderWin = (e) => BrowserWindow.fromWebContents(e.sender);

// To the app's own windows only: page_check opens hidden windows for a moment, and those are not ours to talk to.
function broadcast(channel, payload) {
  for (const w of [win, settingsWin, ...noteWins.values()]) {
    if (!w || w.isDestroyed() || w.webContents.isDestroyed()) continue;
    try { w.webContents.send(channel, payload); } catch (e) {}
  }
}

const pluginSender = (e) => [win, settingsWin].some((w) => w && !w.isDestroyed() && w.webContents === e.sender);
ipcMain.handle('plugins:list', (e) => pluginSender(e) ? pluginState() : []);
ipcMain.handle('plugins:install', (e, url) => pluginSender(e) ? plugins.install(url) : { ok: false, error: 'Not allowed.' });
ipcMain.handle('plugins:remove', (e, id) => pluginSender(e) ? plugins.remove(id) : { ok: false, error: 'Not allowed.' });
ipcMain.handle('plugins:toggle', (e, id, enabled) => pluginSender(e) ? plugins.toggle(id, enabled === true) : { ok: false, error: 'Not allowed.' });

ipcMain.on('settings:open', openSettings);
ipcMain.handle('app:version', () => app.getVersion());

// Updates: the button in the corner lights up by itself when a newer Zenith has been released (updater.cjs).
// 0.0.15-a is written the way the releases are named: 0.0.15a.
const shownVersion = (v) => String(v || '').replace(/-(?=[a-z])/i, '');
const updater = require('./updater.cjs').createUpdater({
  version: app.getVersion(),
  packaged: app.isPackaged,
  dir: path.join(app.getPath('temp'), 'zenith-update'),
  // a local fake of the releases API, for trying the button without publishing anything (loopback addresses only)
  api: process.env.ZENITH_UPDATE_API || undefined,
  allowHttp: Boolean(process.env.ZENITH_UPDATE_API),
  firstDelay: Number(process.env.ZENITH_UPDATE_FIRST_MS) || undefined,
  onChange: (state) => broadcast('update:changed', state),
  openExternal: (url) => shell.openExternal(url),
  confirm: async (info) => {
    const mb = info.size ? ' (' + Math.max(1, Math.round(info.size / 1048576)) + ' MB)' : '';
    const notes = String(info.notes || '').replace(/\r/g, '').trim().slice(0, 700);
    const options = {
      type: 'question', title: 'Update Zenith', message: 'Update to ' + shownVersion(info.version) + '?',
      detail: 'You have ' + shownVersion(info.current) + '. Zenith downloads the new version' + mb + ', closes, installs it and opens again. Agents that are working are stopped.' + (notes ? '\n\n' + notes : ''),
      buttons: ['Later', 'Update'], defaultId: 1, cancelId: 0, noLink: true,
    };
    const result = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
    return result.response === 1;
  },
  // the installer runs silently and starts the new version; if Windows wants more rights than a silent start has,
  // it opens the installer's own window instead
  launch: (file) => new Promise((resolve, reject) => {
    let child;
    try { child = require('node:child_process').spawn(file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }); } catch (e) { reject(e); return; }
    child.once('error', () => { shell.openPath(file).then((problem) => (problem ? reject(new Error(problem)) : resolve()), reject); });
    child.once('spawn', () => { child.unref(); resolve(); });
  }),
  quit: () => app.quit(),
});
const updateSender = (e) => win && !win.isDestroyed() && e.sender === win.webContents;
ipcMain.handle('update:state', (e) => (updateSender(e) ? updater.state() : null));
ipcMain.handle('update:check', (e) => (updateSender(e) ? updater.check(true) : null));
ipcMain.handle('update:install', (e) => (updateSender(e) ? updater.install() : { ok: false, error: 'Not allowed.' }));

const providers = require('./providers.cjs');
const broadcastProviders = () => {
  require('./catalog.cjs').invalidate();
  const state = providers.list();
  broadcast('providers:changed', state);
};
ipcMain.handle('providers:list', () => providers.list());

const clis = require('./clis.cjs');
const broadcastClis = () => {
  require('./catalog.cjs').invalidate();
  const state = clis.list();
  broadcast('clis:changed', state);
};
ipcMain.handle('clis:list', () => clis.list());
ipcMain.handle('clis:connect', async (_e, id) => {
  const r = await clis.connect(id);
  if (r.ok) broadcastClis();
  return r;
});
ipcMain.handle('clis:update', async (_e, id) => {
  const r = await clis.update(id);
  broadcastClis();
  return r;
});

// Projects: the folders Zenith works in, each with the name the user gave it. The active
// project's folder is the workspace; its brains live in <folder>/Brains/.
const projects = require('./projects.cjs');
const brain = require('./brain.cjs');
projects.configure({
  file: () => path.join(app.getPath('userData'), 'projects.json'),
  legacy: () => {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'workspace.json'), 'utf8'));
      return d && typeof d.path === 'string' ? d.path : null;
    } catch (e) { return null; }
  },
  base: () => process.env.ZENITH_PROJECTS_DIR || path.join(app.getPath('documents'), 'Zenith Projects'),
  notify: () => {
    broadcast('workspace:changed', wsState());
    broadcast('projects:changed', { at: Date.now() });
    broadcast('brain:changed', { at: Date.now() });
  },
});
const wsPath = () => projects.activePath();
const wsState = () => {
  const p = projects.active();
  return { path: p ? p.path : null, name: p ? p.name : '', home: os.homedir(), sep: path.sep };
};
ipcMain.handle('workspace:get', () => wsState());
// Choosing an existing folder in the file explorer: it becomes a project (named as asked, else by its folder).
async function browseProject(e, name) {
  const owner = BrowserWindow.fromWebContents(e.sender) || win;
  const r = await dialog.showOpenDialog(owner, {
    defaultPath: wsPath() || app.getPath('documents'),
    properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
  });
  const picked = !r.canceled && r.filePaths && r.filePaths[0];
  if (!picked) return { ok: false, cancelled: true };
  try { fs.mkdirSync(picked, { recursive: true }); } catch (err) { return { ok: false, error: 'That folder could not be opened.' }; }
  return projects.add(picked, name);
}
ipcMain.handle('workspace:pick', async (e) => { const r = await browseProject(e); return r.ok ? wsState() : null; });

const brainSender = (e) => [win, settingsWin].some((w) => w && !w.isDestroyed() && w.webContents === e.sender);
const denied = { ok: false, error: 'Not allowed.' };
const emptyBrain = { root: null, brain: '', exists: false, notes: [], folders: [], tags: [], truncated: false, count: 0 };
brain.configure({
  root: wsPath,
  selected: projects.selectedBrain,
  onChange: () => broadcast('brain:changed', { at: Date.now() }),
  trash: (abs) => shell.trashItem(abs),
});

const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const projectView = () => {
  const state = projects.list();
  return { ...state, projects: state.projects.map((p) => ({ ...p, brains: p.exists ? brain.brains(p.path) : [] })) };
};
ipcMain.handle('projects:list', (e) => brainSender(e) ? projectView() : { active: '', brain: '', base: '', projects: [] });
ipcMain.handle('projects:create', (e, name) => brainSender(e) ? projects.create(str(name, 120)) : denied);
ipcMain.handle('projects:browse', (e, name) => brainSender(e) ? browseProject(e, str(name, 120)) : denied);
ipcMain.handle('projects:rename', (e, id, name) => brainSender(e) ? projects.rename(str(id), str(name, 120)) : denied);
ipcMain.handle('projects:remove', (e, id) => {
  if (!brainSender(e)) return denied;
  const r = projects.remove(str(id));
  if (r.ok) closeNoteWindows(str(id));
  return r;
});
ipcMain.handle('projects:select', (e, id) => brainSender(e) ? projects.select(str(id)) : denied);

// Brains, as the project tree needs them: any project's, not only the active one.
const projectOf = (id) => { const p = projects.find(str(id)); return p && fs.existsSync(p.path) ? p : null; };
ipcMain.handle('brains:select', (e, projectId, id) => {
  if (!brainSender(e)) return denied;
  const p = projectOf(projectId);
  if (!p) return { ok: false, error: 'That project does not exist.' };
  const sel = projects.select(p.id);
  if (!sel.ok) return sel;
  return projects.pickBrain(str(id, 80));
});
ipcMain.handle('brains:create', (e, projectId, name) => {
  if (!brainSender(e)) return denied;
  const p = projectOf(projectId);
  if (!p) return { ok: false, error: 'That project does not exist.' };
  const wanted = str(name, 80).trim();
  const r = brain.createBrain(wanted || brain.freshName('Untitled brain', p.path), { project: p.path });
  if (r.ok) { projects.select(p.id); projects.pickBrain(r.id); }
  return r;
});
ipcMain.handle('brains:rename', (e, projectId, id, name) => {
  if (!brainSender(e)) return denied;
  const p = projectOf(projectId);
  if (!p) return { ok: false, error: 'That project does not exist.' };
  const r = brain.renameBrain(str(id, 80), str(name, 80), p.path);
  if (r.ok) closeNoteWindows(p.id, str(id, 80));
  if (r.ok && projects.list().active === p.id && projects.selectedBrain().toLowerCase() === str(id, 80).toLowerCase()) projects.pickBrain(r.id);
  return r;
});
ipcMain.handle('brains:remove', async (e, projectId, id) => {
  if (!brainSender(e)) return denied;
  const p = projectOf(projectId);
  if (!p) return { ok: false, error: 'That project does not exist.' };
  const r = await brain.removeBrain(str(id, 80), p.path);
  if (r.ok) closeNoteWindows(p.id, str(id, 80));
  if (r.ok && projects.list().active === p.id && projects.selectedBrain().toLowerCase() === r.id.toLowerCase()) projects.pickBrain('');
  return r;
});
// The brain's folder, opened in the file explorer with its notes showing.
ipcMain.handle('brains:reveal', async (e, projectId, id) => {
  if (!brainSender(e)) return denied;
  const p = projectOf(projectId);
  if (!p) return { ok: false, error: 'That project does not exist.' };
  const name = brain.brainNames(p.path).find((n) => n.toLowerCase() === str(id, 80).toLowerCase());
  if (!name) return { ok: false, error: 'That brain does not exist.' };
  const failed = await shell.openPath(path.join(brain.brainsRoot(p.path), name));
  return failed ? { ok: false, error: failed } : { ok: true };
});
ipcMain.handle('brains:move', (e, fromId, id, toId) => {
  if (!brainSender(e)) return denied;
  const from = projectOf(fromId), to = projectOf(toId);
  if (!from || !to) return { ok: false, error: 'That project does not exist.' };
  const r = brain.moveBrain(str(id, 80), from.path, to.path);
  if (r.ok) closeNoteWindows(from.id, str(id, 80));
  if (r.ok) {
    const state = projects.list();
    if (state.active === from.id && projects.selectedBrain().toLowerCase() === r.from.toLowerCase()) {
      projects.select(to.id);
      projects.pickBrain(r.id);
    }
  }
  return r;
});

/* ---------- Notes: a note in a window of its own ----------
   A note opens as a real window of the desktop, not as a panel inside the app: it has its own
   taskbar entry, it stays open when the main window is minimized, and it keeps its own project and
   brain whatever the main window shows. It is a frameless window with the app's own title bar
   (note.html); the window controls, the dragging and the resizing are the system's. */
const noteGeoFile = () => path.join(app.getPath('userData'), 'note-window.json');
const readNoteGeo = () => {
  try { const g = JSON.parse(fs.readFileSync(noteGeoFile(), 'utf8')); return g && typeof g === 'object' ? g : null; } catch (e) { return null; }
};
const bgNow = () => BG[themeNow || (nativeTheme.shouldUseDarkColors ? 'dark' : 'light')];
const noteKey = (projectId, brainName, notePath) => [projectId, brainName.toLowerCase(), notePath.toLowerCase()].join('|');

// What the main window needs to know: which notes are open, and which one has the focus.
function notifyNotes() {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  win.webContents.send('notes:changed', [...noteCtx.values()].map((c) => ({ project: c.projectId, brain: c.brain, path: c.path, focused: c.focused })));
}

function noteBounds() {
  const g = readNoteGeo();
  const n = noteWins.size;
  const out = { width: 760, height: 720 };
  if (g && g.width && g.height) { out.width = g.width; out.height = g.height; }
  if (g && Number.isFinite(g.x) && Number.isFinite(g.y)) {
    out.x = g.x + (n % 6) * 28;
    out.y = g.y + (n % 6) * 28;
    // a window whose saved place is on a screen that is gone opens centred instead
    const area = screen.getDisplayMatching({ x: out.x, y: out.y, width: out.width, height: out.height }).workArea;
    if (out.x < area.x - out.width + 120 || out.x > area.x + area.width - 120 || out.y < area.y || out.y > area.y + area.height - 60) { delete out.x; delete out.y; }
  }
  return out;
}

function openNoteWindow(req) {
  const p = projectOf(req && req.projectId);
  if (!p) return { ok: false, error: 'That project does not exist.' };
  const name = brain.brainNames(p.path).find((n) => n.toLowerCase() === str(req.brain, 80).toLowerCase());
  const notePath = str(req.path, 300);
  if (!name || !notePath) return { ok: false, error: 'That note does not exist.' };
  const found = brain.inProject(p.path, () => brain.read(name, notePath));
  if (!found.ok) return found;
  const key = noteKey(p.id, name, found.path);
  const have = noteWins.get(key);
  if (have && !have.isDestroyed()) {
    if (have.isMinimized()) have.restore();
    have.show();
    have.focus();
    if (req.edit === true) have.webContents.send('note:edit', { fresh: req.fresh === true });
    return { ok: true };
  }
  const w = new BrowserWindow({
    ...noteBounds(),
    minWidth: 380,
    minHeight: 280,
    frame: false,
    show: false,
    backgroundColor: bgNow(),
    title: found.title || 'Note',
    icon: APP_ICON,
    webPreferences: WEB_PREFS,
  });
  const ctx = { key, projectId: p.id, brain: name, path: found.path, edit: req.edit === true, fresh: req.fresh === true, focused: false, flushed: false, flushing: false, timer: 0 };
  noteWins.set(key, w);
  noteCtx.set(w.webContents.id, ctx);
  const id = w.webContents.id;
  w.loadFile(path.join(__dirname, 'renderer', 'note.html'));
  w.once('ready-to-show', () => w.show());
  harden(w.webContents);

  let geoT = 0;
  const remember = () => {
    clearTimeout(geoT);
    geoT = setTimeout(() => {
      if (w.isDestroyed() || w.isMinimized()) return;
      try { fs.writeFileSync(noteGeoFile(), JSON.stringify(w.getNormalBounds())); } catch (e) {}
    }, 400);
  };
  for (const ev of ['resize', 'move', 'resized', 'moved']) w.on(ev, remember);
  const push = () => { if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('window:state', { maximized: w.isMaximized() }); };
  w.on('maximize', push);
  w.on('unmaximize', push);
  w.webContents.on('did-finish-load', push);
  w.on('focus', () => { ctx.focused = true; for (const c of noteCtx.values()) if (c !== ctx) c.focused = false; notifyNotes(); });
  w.on('blur', () => { ctx.focused = false; notifyNotes(); });

  // closing asks the page to save what is unsaved first
  w.on('close', (e) => {
    if (ctx.flushed || w.webContents.isDestroyed()) return;
    e.preventDefault();
    if (ctx.flushing) return;
    ctx.flushing = true;
    ctx.timer = setTimeout(() => { ctx.flushed = true; if (!w.isDestroyed()) w.close(); }, 1500);
    try { w.webContents.send('note:flush'); } catch (err) { ctx.flushed = true; w.close(); }
  });
  w.on('closed', () => {
    clearTimeout(ctx.timer);
    clearTimeout(geoT);
    noteWins.delete(ctx.key);
    noteCtx.delete(id);
    notifyNotes();
  });
  notifyNotes();
  return { ok: true };
}

// Windows of one brain (or of a whole project) close when the brain goes away or moves.
function closeNoteWindows(projectId, brainName) {
  for (const c of [...noteCtx.values()]) {
    if (c.projectId !== projectId) continue;
    if (brainName && c.brain.toLowerCase() !== String(brainName).toLowerCase()) continue;
    const w = noteWins.get(c.key);
    if (w && !w.isDestroyed()) { c.flushed = true; w.close(); }
  }
}

ipcMain.handle('notes:open', (e, req) => brainSender(e) && req && typeof req === 'object' ? openNoteWindow(req) : denied);

// A note window works on its own project and brain, whatever the main window has selected.
const noteOf = (e) => noteCtx.get(e.sender.id) || null;
function inNote(e, fn, fallback) {
  const c = noteOf(e);
  if (!c) return fallback || denied;
  const p = projectOf(c.projectId);
  if (!p) return { ok: false, error: 'That project does not exist.' };
  return brain.inProject(p.path, () => fn(c));
}
ipcMain.handle('note:context', (e) => { const c = noteOf(e); return c ? { project: c.projectId, brain: c.brain, path: c.path, edit: c.edit, fresh: c.fresh } : null; });
ipcMain.handle('note:list', (e) => inNote(e, (c) => brain.list(c.brain), emptyBrain));
ipcMain.handle('note:read', (e, p) => inNote(e, (c) => brain.read(c.brain, str(p, 300))));
ipcMain.handle('note:write', (e, note) => inNote(e, (c) => brain.write({ ...(note && typeof note === 'object' ? note : {}), brain: c.brain, by: '' })));
ipcMain.handle('note:create', (e, opts) => inNote(e, (c) => brain.create({ ...(opts && typeof opts === 'object' ? opts : {}), brain: c.brain })));
ipcMain.handle('note:remove', (e, p) => inNote(e, (c) => brain.remove(c.brain, str(p, 300))));
ipcMain.handle('note:groups', (e) => inNote(e, (c) => brain.groups(c.brain), { ok: false, groups: [] }));
// a link inside the note opened the next note in the same window
ipcMain.on('note:navigate', (e, p) => {
  const c = noteOf(e);
  if (!c || typeof p !== 'string') return;
  const w = noteWins.get(c.key);
  noteWins.delete(c.key);
  c.path = str(p, 300);
  c.key = noteKey(c.projectId, c.brain, c.path);
  if (w) noteWins.set(c.key, w);
  notifyNotes();
});
ipcMain.on('note:flushed', (e) => {
  const c = noteOf(e);
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!c || !w) return;
  clearTimeout(c.timer);
  c.flushed = true;
  if (!w.isDestroyed()) w.close();
});

// The brain of the active project: notes are read and written by the app and by the brain tools
// the agents get in Brain mode. The first argument names the brain ('' for the selected one).
ipcMain.handle('brain:list', (e, id) => brainSender(e) ? brain.list(str(id, 80)) : emptyBrain);
ipcMain.handle('brain:read', (e, id, p) => brainSender(e) ? brain.read(str(id, 80), p) : denied);
ipcMain.handle('brain:write', (e, note) => brainSender(e) ? brain.write({ ...(note && typeof note === 'object' ? note : {}), by: '' }) : denied);
ipcMain.handle('brain:create', (e, opts) => brainSender(e) ? brain.create(opts && typeof opts === 'object' ? opts : {}) : denied);
ipcMain.handle('brain:mkdir', (e, id, folder) => brainSender(e) ? brain.mkdir(str(id, 80), folder) : denied);
ipcMain.handle('brain:remove', (e, id, p) => brainSender(e) ? brain.remove(str(id, 80), p) : denied);
ipcMain.handle('brain:search', (e, q, limit, id) => brainSender(e) ? brain.search(q, limit, str(id, 80)) : []);
ipcMain.handle('brain:graph', (e, id) => brainSender(e) ? brain.graph(str(id, 80)) : { brain: '', nodes: [], edges: [], folders: [] });
ipcMain.handle('brain:groups:save', (e, id, list) => brainSender(e) ? brain.saveGroups(str(id, 80), Array.isArray(list) ? list.slice(0, 24) : []) : denied);

// A chat message's file chip: open the file in its own app, or show it in the folder.
ipcMain.handle('fs:open', async (_e, p) => {
  const target = allowedPath(p);
  if (!target) return { ok: false, error: 'Not allowed.' };
  const error = await shell.openPath(target);
  return error ? { ok: false, error } : { ok: true };
});
ipcMain.handle('fs:reveal', (_e, p) => {
  const target = allowedPath(p);
  if (!target) return { ok: false, error: 'Not allowed.' };
  shell.showItemInFolder(target);
  return { ok: true };
});

// Chat with Zen (real model calls, streamed back as chat:event).
const chat = require('./chat.cjs');
chat.configure({ root: wsPath });
ipcMain.handle('chat:send', (e, req) => chat.send(e.sender, req));
ipcMain.on('chat:cancel', (_e, id) => chat.cancel(id));
ipcMain.handle('chat:compact', (_e, req) => chat.compact(req));
ipcMain.on('chat:approve', (_e, key, ok) => chat.approve(String(key || ''), ok === true));
ipcMain.on('access:set', (_e, mode) => chat.setAccess(mode));
let pluginsDisposed = false, pluginsDisposing = false;
app.on('before-quit', (event) => {
  chat.cancelAll();
  updater.stop();
  if (pluginsDisposed) return;
  event.preventDefault();
  if (pluginsDisposing) return;
  pluginsDisposing = true;
  let timeout;
  Promise.race([plugins.dispose(), new Promise((resolve) => { timeout = setTimeout(resolve, 5000); })])
    .catch(() => {})
    .finally(() => { clearTimeout(timeout); pluginsDisposed = true; app.quit(); });
});

// The swarm (real subagents): snapshots for the tree and graph.
const swarm = require('./swarm.cjs');
swarm.onChange((list) => { broadcast('swarm:changed', list); });
ipcMain.handle('swarm:list', () => swarm.list());
ipcMain.handle('swarm:reset', () => { swarm.reset(); return true; });

// The user's standing instructions (Settings > General): kept here and read by every agent (instructions.cjs).
const standingInstructions = require('./instructions.cjs');
ipcMain.handle('instructions:get', (e) => (brainSender(e) ? standingInstructions.get() : ''));
ipcMain.handle('instructions:set', (e, text) => (brainSender(e) && typeof text === 'string' ? standingInstructions.set(text) : false));
standingInstructions.onChange((text) => broadcast('instructions:changed', text));

// Files attached to a message (a button, a paste, a drop): saved into the project so that every agent can reach them (attachments.cjs).
const fileAttachments = require('./attachments.cjs');
ipcMain.handle('attachments:add', (e, f) => (brainSender(e) ? fileAttachments.add(wsPath(), f) : denied));

// Chat history (saved conversations).
const history = require('./history.cjs');
const broadcastHistory = () => {
  const state = history.list();
  broadcast('history:changed', state);
};
ipcMain.handle('history:list', () => history.list());
ipcMain.handle('history:get', (_e, id) => history.get(id));
ipcMain.handle('history:save', (_e, c) => {
  const r = history.save(c);
  if (r.ok) broadcastHistory();
  return r;
});
ipcMain.handle('history:remove', (_e, id) => {
  const r = history.remove(id);
  if (r.ok) broadcastHistory();
  return r;
});

// Designs: the styles and skills shipped with the app, and the ones made here (each with a preview).
const designs = require('./designs.cjs');
designs.onChange(() => broadcast('designs:changed', designs.list()));
ipcMain.handle('designs:list', () => designs.list());
ipcMain.handle('designs:remove', (_e, id) => {
  const r = designs.remove(String(id || ''));
  if (r.ok) broadcast('designs:changed', designs.list());
  return r;
});

// Zen's own tools (declared, not functional yet).
const tools = require('./harness/tools.cjs');
ipcMain.handle('tools:list', () => tools.TOOLS.map((t) => ({
  name: t.name, title: t.title, description: t.description,
  subtools: t.subtools.map((s) => ({ name: s.name, description: s.description })),
})));

// Manager presets and skills (Settings > Managers): what there is, and the folder for the user's own.
const library = require('./harness/library.cjs');
const EXTENSIONS_README = "# Your own manager presets and skills\n\nZenith reads the files in this folder next to its built-in ones and marks them as extensions.\nA file with the id of a built-in preset or skill replaces it. A change takes effect the next time an agent starts.\n\n## A skill: skills/<id>.md\n\n    ---\n    id: house-style\n    title: House style\n    use: One line that says when this skill helps.\n    ---\n    The rules and methods, as plain Markdown. Keep it under a page.\n\n## A manager preset: presets/<id>.md\n\n    ---\n    id: sound\n    title: Sound Manager\n    use: One or two sentences: when the lead should pick this manager, and what it delivers.\n    skills: house-style, clean-code\n    worker_skills: clean-code\n    level: medium\n    effort: medium\n    minutes: 5\n    delegate: true\n    ---\n    How this manager works, written as instructions to it: what it does first,\n    what it delivers and where, what it hands to workers.\n\n## Header fields of a preset\n\n- skills: the skills the manager works by (ids, comma separated).\n- worker_skills: what its workers get when the manager names none.\n- level (low, medium, high) and effort (low, medium, high, xhigh, max): the defaults for its model.\n- minutes: how long its work should take.\n- delegate: false for a manager that works alone.\n- after: the presets it waits for when the lead gives no order, for example \"idea, design\".\n- architect: true for a manager that publishes the structure others build into.\n- tests: true for a manager that only starts on finished results.\n- reopen: true for a manager that may send finished work back to its owner.\n- phase (concept, research, design, build, compose, review): the section of Settings > Managers it is listed under. Anything else is listed under build.\n";
ipcMain.handle('library:list', () => {
  library.reload();
  const skill = (id) => { const k = library.skill(id); return k ? { id: k.id, title: k.title, own: k.source === 'extension' } : null; };
  return library.presets().map((p) => ({ id: p.id, title: p.title, own: p.source === 'extension', phase: p.phase, skills: p.skills.map(skill).filter(Boolean) }));
});
ipcMain.handle('library:open', async () => {
  const dir = path.join(app.getPath('userData'), 'extensions');
  try {
    for (const d of ['presets', 'skills']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    const readme = path.join(dir, 'README.md');
    if (!fs.existsSync(readme)) fs.writeFileSync(readme, EXTENSIONS_README);
  } catch (e) { return false; }
  return !(await shell.openPath(dir));
});

// Re-check every stored connection for real (key still accepted, CLI still installed and signed in).
let verifying = null;
function verifyConnections() {
  if (!verifying) {
    verifying = Promise.all([providers.verifyAll(), clis.verifyAll()])
      .catch(() => {})
      .then(() => { broadcastProviders(); broadcastClis(); })
      .finally(() => { verifying = null; });
  }
  return verifying;
}
ipcMain.handle('connections:verify', () => verifyConnections());

// Models per connected provider, for the model picker, the Subagent use tree and the team roster.
const catalog = require('./catalog.cjs');
ipcMain.handle('catalog:get', (_e, opts) => catalog.get({ enabledOnly: Boolean(opts && opts.enabledOnly) }));
// Subagent use preferences: model levels and switched-off models (Settings > Subagent use).
ipcMain.handle('subagents:get', () => catalog.prefs());
ipcMain.handle('subagents:set', (_e, p) => {
  const state = catalog.setPrefs(p);
  broadcast('subagents:changed', state);
  return state;
});
ipcMain.handle('providers:connect', async (_e, id, key) => {
  const r = await providers.connect(id, key);
  if (r.ok) {
    broadcastProviders();
    // A decision model is useless until agents may ask it: switch it on with the key, once.
    if (id === 'typesafe' && !decision.prefs().enabled) { decision.setPrefs({ enabled: true }); broadcastDecision(); }
  }
  return r;
});
ipcMain.handle('providers:disconnect', (_e, id) => {
  const r = providers.disconnect(id);
  if (r.ok) broadcastProviders();
  return r;
});

// The decision model (TypeSafe Jev): a key is stored by providers.cjs, the switch lives here.
const decision = require('./decision.cjs');
const broadcastDecision = () => { const s = decision.status(); broadcast('decision:changed', s); return s; };
ipcMain.handle('decision:get', () => decision.status());
ipcMain.handle('decision:set', (_e, p) => { decision.setPrefs(p); return broadcastDecision(); });
ipcMain.handle('decision:test', () => decision.test());
ipcMain.on('window:minimize', (e) => { const w = senderWin(e); if (w && w.isMinimizable()) w.minimize(); });
ipcMain.on('window:toggle-maximize', (e) => {
  const w = senderWin(e);
  if (!w || !w.isMaximizable()) return;
  w.isMaximized() ? w.unmaximize() : w.maximize();
});
ipcMain.on('window:close', (e) => { const w = senderWin(e); if (w) w.close(); });
let themeNow = null;
ipcMain.on('theme:set', (_e, theme) => {
  if (theme !== 'dark' && theme !== 'light') return;
  themeNow = theme;
  if (win) win.setBackgroundColor(BG[theme]);
  for (const w of noteWins.values()) if (!w.isDestroyed()) w.setBackgroundColor(BG[theme]);
});

const single = app.requestSingleInstanceLock();
if (!single) {
  app.quit();
} else {
  app.on('second-instance', () => {
    // A copy that has lost its window (it is on its way out) opens a new one: starting Zenith always shows Zenith.
    if (!win || win.isDestroyed()) { if (app.isReady()) createWindow(); return; }
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app.whenReady().then(async () => {
    // A file:// resource can stay in the HTTP cache across launches: after an update the
    // window would run yesterday's renderer. Start every launch with an empty cache.
    try { await session.defaultSession.clearCache(); } catch (e) {}
    protocol.handle('zenith', async (req) => {
      let target = null;
      try { target = allowedPath(new URL(req.url).searchParams.get('p') || ''); } catch (e) { target = null; }
      if (!target) return new Response('Not allowed', { status: 403 });
      try {
        const data = await fs.promises.readFile(target);
        return new Response(data, {
          headers: {
            'content-type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
            'cache-control': 'no-cache',
          },
        });
      } catch (e) {
        return new Response('Not found', { status: 404 });
      }
    });
    try {
      await plugins.init({
        getRoot: wsPath,
        callTool: (...args) => swarm.call(...args),
        approve: async (info) => {
          const facts = [];
          if (info.repository) facts.push(String(info.repository));
          if (info.version) facts.push('Version ' + info.version + (info.commit ? ' · ' + String(info.commit).slice(0, 7) : ''));
          if (info.mcp) facts.push('MCP server: runs npx -y ' + info.mcp.package + (info.mcp.version ? '@' + info.mcp.version : '') + (info.mcp.args && info.mcp.args.length ? ' ' + info.mcp.args.join(' ') : ''));
          const caps = Array.isArray(info.capabilities) ? info.capabilities.filter((c) => c !== 'mcp') : [];
          if (caps.length) facts.push('Adds: ' + caps.join(', '));
          if (info.requiresDependencies) facts.push('Installs npm dependencies: ' + Object.keys(info.dependencies || {}).join(', '));
          const warning = info.mcp
            ? 'This adds tools from an external MCP server: Zenith runs it with Node/npx on this computer, with your access. Only connect servers you trust.'
            : 'Plugins run code with access to your computer and may change Zenith’s appearance and agent behaviour. Install only from a source you trust. Dependency lifecycle scripts are not run.';
          const options = {
            type: 'warning', title: info.mcp ? 'Connect MCP server?' : 'Install plugin?',
            message: (info.mcp ? 'Connect ' : 'Trust and install ') + info.name + '?',
            detail: facts.join('\n') + '\n\n' + warning,
            buttons: ['Cancel', info.mcp ? 'Connect' : 'Trust & install'], defaultId: 0, cancelId: 0, noLink: true,
          };
          const result = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
          return result.response === 1;
        },
        changed: () => {
          pluginUiErrors.clear();
          broadcast('plugins:changed', pluginState());
          for (const window of [win, settingsWin]) if (window && !window.isDestroyed()) applyPluginUi(window.webContents);
        },
        progress: (info) => broadcast('plugins:progress', info),
      });
      // The lead's plugin tools read/edit the installed plugins and connect MCP servers through this host.
      require('./harness/index.cjs').setPluginHost({
        list: () => plugins.catalog(),
        read: (id, rel) => plugins.readFile(id, rel),
        write: (id, rel, content) => plugins.writeFile(id, rel, content),
        reload: (id) => plugins.reload(id),
        connectUrl: (url) => plugins.install(url),
        connectPackage: (input) => plugins.connectMcp(input),
      });
    } catch (error) {
      dialog.showErrorBox('Plugins could not start', error.message || String(error));
    }
    // The agents' design tools list the library, read a design in full, copy one into the workspace and save a design
    // made here (its sample page becomes the preview).
    require('./harness/index.cjs').setDesignHost({
      list: () => designs.list(),
      get: (name, section) => designs.get(name, section),
      use: (name, root) => designs.use(name, root),
      save: (input) => designs.save(input),
    });
    createWindow();
    updater.start();
  });
  app.on('window-all-closed', () => app.quit());
}
