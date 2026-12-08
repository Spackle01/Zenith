'use strict';
const { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, protocol, screen, session, shell, Tray } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { shownVersion } = require('./textutil.cjs');
const rust = require('./rust-bridge.cjs'), plugins = require('./plugins.cjs'), automations = require('./automations.cjs'), projects = require('./projects.cjs'), brain = require('./brain.cjs');
require('./crash-guard.cjs').install(); if (process.platform === 'win32') app.setAppUserModelId('app.zenith.desktop');
require('./proxy.cjs').apply(app); protocol.registerSchemesAsPrivileged([{ scheme: 'zenith', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
const BG = { dark: '#000000', light: '#ffffff' }, SETTINGS = { width: 692, height: 600 };
const APP_ICON = path.join(__dirname, 'icon.png'), WEB_PREFS = { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false };
const SETTINGS_CHANNELS = new Set(['plugins:changed', 'providers:changed', 'clis:changed', 'subagents:changed', 'decision:changed', 'instructions:changed', 'automations:changed', 'trading:changed']);
const denied = { ok: false, error: 'Not allowed.' }, emptyBrain = { root: null, brain: '', exists: false, notes: [], folders: [], tags: [], truncated: false, count: 0 };
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const sameDir = (a, b) => { if (!a || !b) return false; try { return path.resolve(String(a)).toLowerCase() === path.resolve(String(b)).toLowerCase(); } catch { return false; } };
let win = null, settingsWin = null, tray = null, themeNow = null, quitting = false, pluginsDisposed = false, pluginsDisposing = false;
let _pluginUi = null, _updater = null, _providers = null, _clis = null, _catalog = null, _chat = null, _swarm = null, _swarmListened = false;
let _git = null, _instructions = null, _attachments = null, _history = null, _designs = null, _studios = null, _designStudio = null, _library = null, _decision = null;
let _ytm = null, ytmWinAttached = null;
let _browser = null, browserWinAttached = null, _managers = null, activeManagerUiId = '', harnessHostsReady = false, verifying = null, activeDesignBundle = null, _maskot = null;
const noteWins = new Map(), noteCtx = new Map(), skillWins = new Map(), skillCtx = new Map(), mdWins = new Map(), mdCtx = new Map();
const pluginUiAttached = new WeakSet(), pluginUiErrors = new Map(), wsPath = () => (activeDesignBundle && fs.existsSync(activeDesignBundle.dir) ? activeDesignBundle.dir : projects.activePath());
const wsState = () => {
  if (activeDesignBundle && fs.existsSync(activeDesignBundle.dir)) return { path: activeDesignBundle.dir, name: activeDesignBundle.name, home: os.homedir(), sep: path.sep, isDesignBundle: true, designId: activeDesignBundle.id };
  const p = projects.active();
  return { path: p ? p.path : null, name: p ? p.name : '', home: os.homedir(), sep: path.sep };
};
const mimeFor = (p) => rust.callSync('core.meta.mime', { ext: path.extname(String(p || '')) });
const allowedPath = (p) => (typeof p === 'string' && p.trim() ? rust.callSync('core.meta.allowed_path', { path: p, workspace: wsPath() || '', home: os.homedir() }) : null);
const safeStudioPath = (root, relPath) => rust.callSync('core.meta.safe_studio_path', { root: root || '', path: typeof relPath === 'string' ? relPath : '' });
const pickOpenPath = (root, preferDir) => (root ? rust.callSync('studios.designs.pick_open_path', { workspaceRoot: String(root), preferDir: String(preferDir || '') }) : '');
const getPluginUi = () => (_pluginUi ||= require('./plugin-ui.cjs')), getProviders = () => (_providers ||= require('./providers.cjs'));
let _trading = null; const getTrading = () => (_trading ||= require('./trading-accounts.cjs'));
const getClis = () => (_clis ||= require('./clis.cjs')), getCatalog = () => (_catalog ||= require('./catalog.cjs'));
const getGit = () => (_git ||= require('./git.cjs')), getAttachments = () => (_attachments ||= require('./attachments.cjs'));
const getHistory = () => (_history ||= require('./history.cjs')), getStudios = () => (_studios ||= require('./studios/registry.cjs'));
const getLibrary = () => (_library ||= (() => { const l = require('./harness/library.cjs'); l.onChange((ev) => broadcast('skills:changed', ev)); return l; })()), getDecision = () => (_decision ||= require('./decision.cjs'));
const broadcastDecision = () => { const s = getDecision().status(); broadcast('decision:changed', s); return s; };
const broadcastProviders = () => { if (_catalog) _catalog.invalidate(); broadcast('providers:changed', getProviders().list()); };
const broadcastClis = () => { if (_catalog) _catalog.invalidate(); broadcast('clis:changed', getClis().list()); };
const broadcastHistory = () => getHistory().listAsync().then((l) => broadcast('history:changed', l), () => {});
const pluginState = (records) => rust.callSync('core.meta.project_plugin_state', { records: records || plugins.list(), uiErrors: Object.fromEntries(pluginUiErrors) });
function applyPluginUi(contents) {
  const ui = plugins.ui();
  if (!ui.length && !pluginUiAttached.has(contents)) return Promise.resolve(); if (ui.length) pluginUiAttached.add(contents); else pluginUiAttached.delete(contents);
  return getPluginUi().update(contents, ui, (id, message) => { pluginUiErrors.set(id, 'Appearance: ' + message); broadcast('plugins:changed', pluginState()); });
}
const focusWin = (w) => { if (w.isMinimized()) w.restore(); w.show(); w.focus(); };
const bgNow = () => BG[themeNow || (nativeTheme.shouldUseDarkColors ? 'dark' : 'light')], senderWin = (e) => BrowserWindow.fromWebContents(e.sender);
const updateSender = (e) => win && !win.isDestroyed() && e.sender === win.webContents, brainSender = (e) => [win, settingsWin].some((w) => w && !w.isDestroyed() && w.webContents === e.sender);
const backgroundWanted = () => !quitting && ((automations.getSettings().background && automations.activeCount() > 0) || Boolean(_maskot && _maskot.isEnabled()));
function getMaskot() {
  if (_maskot) return _maskot;
  _maskot = require('./maskot.cjs').createMaskotController({
    userDataDir: app.getPath('userData'),
    preloadPath: WEB_PREFS.preload,
    iconPath: APP_ICON,
    rendererHtmlPath: path.join(__dirname, 'renderer', 'maskot.html'),
    harden,
    getMainWin: () => win,
    getTheme: () => themeNow || (nativeTheme.shouldUseDarkColors ? 'dark' : 'light'),
    onStateChange: (s) => broadcast('maskot:changed', s),
    onEnterBackground: () => {
      if (!tray || tray.isDestroyed()) {
        tray = new Tray(nativeImage.createFromPath(APP_ICON).resize({ width: 16, height: 16 }));
        tray.setToolTip('Zenith');
        tray.on('click', openWindow);
      }
      refreshTray();
    },
    onLeaveBackground: () => {
      if (tray && !tray.isDestroyed() && !(automations.getSettings().background && automations.activeCount() > 0)) {
        tray.destroy();
        tray = null;
      }
    },
  });
  return _maskot;
}
function harden(contents) {
  contents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  contents.on('will-navigate', (e) => e.preventDefault());
}
function wireWinState(w) {
  const push = () => { if (w && !w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('window:state', { maximized: w.isMaximized() }); };
  w.on('maximize', push); w.on('unmaximize', push); w.webContents.on('did-finish-load', push);
}
function wireFlushClose(w, ctx, chan) {
  w.on('close', (ev) => {
    if (ctx.flushed || w.webContents.isDestroyed()) return; ev.preventDefault(); if (ctx.flushing) return; ctx.flushing = true;
    ctx.timer = setTimeout(() => { ctx.flushed = true; if (!w.isDestroyed()) w.close(); }, 1500);
    try { w.webContents.send(chan); } catch (err) { ctx.flushed = true; w.close(); }
  });
}
function makeAuxWin(bounds, title) {
  const w = new BrowserWindow({ ...bounds, minWidth: 380, minHeight: 280, frame: false, show: false, backgroundColor: bgNow(), title, icon: APP_ICON, webPreferences: WEB_PREFS });
  harden(w.webContents); wireWinState(w); w.once('ready-to-show', () => w.show()); return w;
}
const flushDone = (contextOf) => (e) => {
  const ctx = contextOf(e), w = senderWin(e);
  if (!ctx || !w) return; clearTimeout(ctx.timer); ctx.flushed = true; if (!w.isDestroyed()) w.close();
};
const bindHandles = (guard, fallback, routes) => { for (const [ch, fn] of routes) ipcMain.handle(ch, (e, ...a) => (guard(e) ? fn(e, ...a) : (typeof fallback === 'function' ? fallback() : fallback))); };
const bindRaw = (routes) => { for (const [ch, fn] of routes) ipcMain.handle(ch, fn); };
function broadcast(channel, payload) {
  const targets = channel === 'brain:changed' ? [win, settingsWin, ...noteWins.values()]
    : channel === 'managers:changed' ? [win, ...skillWins.values()]
    : SETTINGS_CHANNELS.has(channel) ? [win, settingsWin] : [win];
  for (const w of targets) if (w && !w.isDestroyed() && !w.webContents.isDestroyed()) { try { w.webContents.send(channel, payload); } catch (e) {} }
}
function createWindow(readyBeforeLoad) {
  if (tray && !tray.isDestroyed()) { tray.destroy(); tray = null; }
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 980, minHeight: 620, frame: false, show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? BG.dark : BG.light, title: 'Zenith', icon: APP_ICON, webPreferences: WEB_PREFS,
  }); Promise.resolve(readyBeforeLoad).catch(() => {}).then(() => { if (win && !win.isDestroyed()) win.loadFile(path.join(__dirname, 'renderer', 'index.html')); });
  win.once('ready-to-show', () => win && win.show()); wireWinState(win);
  win.webContents.once('did-finish-load', () => { ensureHarnessHosts(); getUpdater().start(); getMaskot().prewarm(); setTimeout(() => verifyConnections(), 400).unref(); });
  win.webContents.on('did-finish-load', () => applyPluginUi(win.webContents)); harden(win.webContents);
  win.on('close', (ev) => {
    if (quitting || !getMaskot().isEnabled()) return;
    ev.preventDefault();
    getMaskot().onMainClose(win);
  });
  win.on('minimize', () => {
    if (!quitting && getMaskot().isEnabled() && !getMaskot().isVisible()) {
      getMaskot().onMainMinimize(win);
    }
  });
  win.on('restore', () => {
    if (_maskot && _maskot.isVisible() && !_maskot.isDocking()) {
      _maskot.onMainOpen(win);
    }
  });
  win.on('closed', () => {
    win = null;
    try { if (_browser) _browser.closeAll(); } catch (e) {}
    for (const w of [...noteWins.values(), ...skillWins.values()]) if (!w.isDestroyed()) w.close();
    try { if (_chat) _chat.cancelAll({ keepAutomation: backgroundWanted() }); } catch (e) {}
    try { const vp = require.resolve('./vision.cjs'); if (require.cache[vp]) require(vp).dispose(); } catch (e) {}
    setTimeout(() => {
      if ((win && !win.isDestroyed()) || backgroundWanted()) return; if (!BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isVisible())) app.quit();
    }, 3000);
  });
}
function openSettings() {
  if (settingsWin) return focusWin(settingsWin);
  const bounds = rust.callSync('core.meta.settings_window_bounds', { parent: win ? win.getBounds() : null, width: SETTINGS.width, height: SETTINGS.height });
  settingsWin = new BrowserWindow({
    ...bounds,
    parent: win || undefined, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    show: false, title: 'Settings', icon: APP_ICON, webPreferences: WEB_PREFS,
  }); settingsWin.webContents.on('did-finish-load', () => applyPluginUi(settingsWin.webContents));
  settingsWin.loadFile(path.join(__dirname, 'renderer', 'settings.html')); settingsWin.once('ready-to-show', () => settingsWin && settingsWin.show());
  harden(settingsWin.webContents); settingsWin.on('closed', () => { settingsWin = null; });
}
function openWindow() {
  if (tray && !tray.isDestroyed()) { tray.destroy(); tray = null; }
  if (!win || win.isDestroyed()) { if (app.isReady()) createWindow(); return; }
  if (_maskot && _maskot.isVisible()) { _maskot.onMainOpen(win); return; }
  focusWin(win);
}
function refreshTray() {
  if (!tray || tray.isDestroyed()) return; if ((!win || !win.isVisible()) && !backgroundWanted()) return app.quit();
  const n = automations.activeCount();
  const items = [
    { label: 'Open Zenith', click: openWindow },
    { label: rust.callSync('core.meta.tray_automation_label', { count: n }), enabled: false },
  ];
  if (_maskot && _maskot.isEnabled()) {
    items.push({ type: 'separator' });
    items.push({ label: 'Reset Maskot Position', click: () => _maskot.resetPosition() });
    items.push({ label: 'Turn Off Maskot', click: () => { _maskot.setEnabled(false); if (!win || !win.isVisible()) openWindow(); } });
  }
  items.push({ type: 'separator' });
  items.push({ label: 'Quit Zenith', click: () => { quitting = true; app.quit(); } });
  tray.setContextMenu(Menu.buildFromTemplate(items));
}
function enterBackground() {
  if (!tray || tray.isDestroyed()) { tray = new Tray(nativeImage.createFromPath(APP_ICON).resize({ width: 16, height: 16 })); tray.setToolTip('Zenith'); tray.on('click', openWindow); }
  refreshTray();
  if (!automations.getSettings().told && Notification.isSupported()) {
    try { new Notification({ title: 'Zenith keeps running', body: 'It runs your automations while the window is closed. Open it or quit it from the icon in the notification area.' }).show(); } catch (e) {}
    automations.setSettings({ told: true });
  }
}
function applyLogin() {
  if (!app.isPackaged) return;
  const s = automations.getSettings();
  try { app.setLoginItemSettings({ openAtLogin: s.login && automations.activeCount() > 0, args: s.login ? ['--hidden'] : [] }); } catch (e) {}
}
function setupAutomations() {
  automations.configure({
    file: path.join(app.getPath('userData'), 'automations.json'),
    run: (job) => getChat().runHeadless(job),
    saveChat: ({ task, text, at }) => {
      const id = 'auto-' + task.id + '-' + at.toString(36);
      const r = require('./history.cjs').save({ id, session: id, model: task.model, messages: [{ role: 'user', content: task.prompt }, { role: 'assistant', content: text }], presented: [], changed: [] });
      return r && r.ok ? id : '';
    },
    notify: (task, last) => {
      if (!Notification.isSupported()) return;
      const n = new Notification(rust.callSync('core.meta.automation_notification', { name: task.name, ok: Boolean(last.ok), summary: String(last.summary || '') }));
      n.on('click', openWindow); n.show();
    },
    changed: (list) => { broadcast('automations:changed', list); refreshTray(); applyLogin(); },
  }); automations.start(); applyLogin();
}
const updateView = (s) => ({ ...s, currentShown: shownVersion(s.current), latestShown: shownVersion(s.latest) });
function getUpdater() {
  if (_updater) return _updater;
  _updater = require('./updater.cjs').createUpdater({
    version: app.getVersion(), packaged: app.isPackaged, dir: path.join(app.getPath('temp'), 'zenith-update'),
    api: process.env.ZENITH_UPDATE_API || undefined, allowHttp: Boolean(process.env.ZENITH_UPDATE_API),
    firstDelay: Number(process.env.ZENITH_UPDATE_FIRST_MS) || undefined,
    onChange: (state) => broadcast('update:changed', updateView(state)),
    openExternal: (url) => shell.openExternal(url),
    confirm: async (info) => {
      const opts = rust.callSync('core.meta.updater_confirm_spec', { current: info.current || '', version: info.version || '', size: Number(info.size) || 0, notes: info.notes || '' });
      return (win && !win.isDestroyed() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)).response === 1;
    },
    launch: (file) => new Promise((resolve, reject) => {
      let child; try { child = require('node:child_process').spawn(file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }); } catch (e) { return reject(e); }
      child.once('error', () => shell.openPath(file).then((p) => (p ? reject(new Error(p)) : resolve()), reject)); child.once('spawn', () => { child.unref(); resolve(); });
    }),
    quit: () => app.quit(),
  }); return _updater;
}
projects.configure({
  file: () => path.join(app.getPath('userData'), 'projects.json'),
  legacy: () => { try { const d = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'workspace.json'), 'utf8')); return d && typeof d.path === 'string' ? d.path : null; } catch (e) { return null; } },
  base: () => process.env.ZENITH_PROJECTS_DIR || path.join(app.getPath('documents'), 'Zenith Projects'),
  notify: () => {
    broadcast('workspace:changed', wsState()); broadcast('projects:changed', { at: Date.now() }); broadcast('brain:changed', { at: Date.now() });
    if (_designStudio) broadcast('designStudio:files', { root: wsPath() });
  },
});
async function browseProject(e, name) {
  const owner = senderWin(e) || win, r = await dialog.showOpenDialog(owner, { defaultPath: wsPath() || app.getPath('documents'), properties: ['openDirectory', 'createDirectory', 'promptToCreate'] });
  const picked = !r.canceled && r.filePaths && r.filePaths[0];
  if (!picked) return { ok: false, cancelled: true };
  try { fs.mkdirSync(picked, { recursive: true }); } catch (err) { return { ok: false, error: 'That folder could not be opened.' }; }
  activeDesignBundle = null; return projects.add(picked, name);
}
brain.configure({ root: wsPath, selected: projects.selectedBrain, onChange: () => broadcast('brain:changed', { at: Date.now() }), trash: (abs) => shell.trashItem(abs) });
const projectOf = (id) => { const p = projects.find(str(id)); return p && fs.existsSync(p.path) ? p : null; };
const withProj = (fn) => (_e, pid, ...rest) => { const p = projectOf(pid); return p ? fn(p, ...rest) : { ok: false, error: 'That project does not exist.' }; };
const noteGeoFile = () => path.join(app.getPath('userData'), 'note-window.json');
const readNoteGeo = () => { try { const g = JSON.parse(fs.readFileSync(noteGeoFile(), 'utf8')); return g && typeof g === 'object' ? g : null; } catch (e) { return null; } };
const noteKey = (projectId, brainName, notePath) => [projectId, brainName.toLowerCase(), notePath.toLowerCase()].join('|');
const notifyNotes = () => { if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('notes:changed', [...noteCtx.values()].map((c) => ({ project: c.projectId, brain: c.brain, path: c.path, focused: c.focused }))); };
function noteBounds() {
  const geo = readNoteGeo(), base = rust.callSync('core.meta.note_bounds', { geo, count: noteWins.size });
  if (base.x == null || base.y == null) return base; return rust.callSync('core.meta.note_bounds', { geo, count: noteWins.size, area: screen.getDisplayMatching(base).workArea });
}
function openNoteWindow(req) {
  const p = projectOf(req && req.projectId); if (!p) return { ok: false, error: 'That project does not exist.' };
  const name = brain.brainNames(p.path).find((n) => n.toLowerCase() === str(req.brain, 80).toLowerCase()), notePath = str(req.path, 300);
  if (!name || !notePath) return { ok: false, error: 'That note does not exist.' };
  const found = brain.inProject(p.path, () => brain.read(name, notePath)); if (!found.ok) return found;
  const key = noteKey(p.id, name, found.path), have = noteWins.get(key);
  if (have && !have.isDestroyed()) { focusWin(have); if (req.edit === true) have.webContents.send('note:edit', { fresh: req.fresh === true }); return { ok: true }; }
  const w = makeAuxWin(noteBounds(), found.title || 'Note'), id = w.webContents.id;
  const ctx = { key, projectId: p.id, brain: name, path: found.path, edit: req.edit === true, fresh: req.fresh === true, focused: false, flushed: false, flushing: false, timer: 0 };
  noteWins.set(key, w); noteCtx.set(id, ctx); wireFlushClose(w, ctx, 'note:flush');
  let geoT = 0;
  const remember = () => { clearTimeout(geoT); geoT = setTimeout(() => { if (!w.isDestroyed() && !w.isMinimized()) try { fs.writeFileSync(noteGeoFile(), JSON.stringify(w.getNormalBounds())); } catch (e) {} }, 400); };
  for (const ev of ['resize', 'move', 'resized', 'moved']) w.on(ev, remember);
  w.on('focus', () => { ctx.focused = true; for (const c of noteCtx.values()) if (c !== ctx) c.focused = false; notifyNotes(); }); w.on('blur', () => { ctx.focused = false; notifyNotes(); });
  w.on('closed', () => { clearTimeout(ctx.timer); clearTimeout(geoT); noteWins.delete(ctx.key); noteCtx.delete(id); notifyNotes(); }); w.loadFile(path.join(__dirname, 'renderer', 'note.html'));
  notifyNotes(); return { ok: true };
}
function closeNoteWindows(projectId, brainName) {
  for (const c of [...noteCtx.values()]) {
    if (c.projectId !== projectId || (brainName && c.brain.toLowerCase() !== String(brainName).toLowerCase())) continue;
    const w = noteWins.get(c.key); if (w && !w.isDestroyed()) { c.flushed = true; w.close(); }
  }
}
const readMarkdown = (abs) => rust.callSync('core.meta.read_markdown', { abs });
function openMarkdownWindow(abs) {
  const first = readMarkdown(abs); if (!first.ok) return first;
  const key = abs.toLowerCase(), have = mdWins.get(key);
  if (have && !have.isDestroyed()) { focusWin(have); return { ok: true }; }
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea, w = makeAuxWin(rust.callSync('core.meta.md_window_bounds', { area, count: mdWins.size }), first.name);
  const id = w.webContents.id, ctx = { path: abs, watcher: null, timer: 0 }, base = path.basename(abs).toLowerCase();
  mdWins.set(key, w); mdCtx.set(id, ctx);
  try {
    ctx.watcher = fs.watch(path.dirname(abs), { persistent: false }, (_ev, name) => {
      if (name && String(name).toLowerCase() !== base) return;
      clearTimeout(ctx.timer); ctx.timer = setTimeout(() => { if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('mdview:changed', readMarkdown(abs)); }, 150);
    }); ctx.watcher.on('error', () => {});
  } catch (e) {}
  w.on('closed', () => { clearTimeout(ctx.timer); try { if (ctx.watcher) ctx.watcher.close(); } catch (e) {} mdWins.delete(key); mdCtx.delete(id); });
  w.loadFile(path.join(__dirname, 'renderer', 'mdview.html')); return { ok: true };
}
function getSwarm() {
  if (!_swarm) _swarm = require('./swarm.cjs');
  if (!_swarmListened) { _swarmListened = true; _swarm.onChange((list) => broadcast('swarm:changed', list)); }
  return _swarm;
}
function getChat() {
  if (_chat) return _chat; ensureHarnessHosts(); getSwarm(); getLibrary();
  _chat = require('./chat.cjs'); _chat.configure({ root: wsPath, onTurnComplete: async ({ studio, root }) => { if (studio === 'design' && root) { broadcast('designStudio:files', { root }); await getDesigns().syncFromWorkspace(root).catch(() => {}); } } });
  return _chat;
}
const getInstructions = () => (_instructions ||= (() => { const i = require('./instructions.cjs'); i.onChange((t) => broadcast('instructions:changed', t)); return i; })());
const getDesigns = () => (_designs ||= (() => { const d = require('./designs.cjs'); d.onChange(() => broadcast('designs:changed', d.list())); return d; })());
function getDesignStudio() {
  if (_designStudio) return _designStudio; _designStudio = getStudios().get('design');
  _designStudio.tools.onPreview((ev) => broadcast('designStudio:preview', ev));
  _designStudio.tools.onFilesChanged((ev) => broadcast('designStudio:files', ev));
  return _designStudio;
}
function verifyConnections() {
  if (!verifying) verifying = Promise.all([getProviders().verifyAll(), getClis().verifyAll()]).catch(() => {}).then(() => { broadcastProviders(); broadcastClis(); }).finally(() => { verifying = null; });
  return verifying;
}
function ensureBrowser() {
  if (!_browser) _browser = require('./browser.cjs').createBrowserController({ getRoot: wsPath, allowedPath, spillDir: () => path.join(app.getPath('userData'), 'spill'), broadcast, getTheme: () => themeNow });
  if (win && !win.isDestroyed() && browserWinAttached !== win) { browserWinAttached = win; _browser.attachWindow(win); }
  return _browser;
}
function ensureYtm() {
  if (!_ytm) _ytm = require('./ytmusic.cjs').createYtMusic({ broadcast, openExternal: (url) => { shell.openExternal(url).catch(() => {}); } });
  if (win && !win.isDestroyed() && ytmWinAttached !== win) { ytmWinAttached = win; _ytm.attachWindow(win); }
  return _ytm;
}
const ensureManagers =() => (_managers ||= (() => { const m = require('./managers.cjs'); m.onChange(() => broadcast('managers:changed', m.listState())); return m; })());
const skillKey = (managerId, nodeId) => [String(managerId || '').toLowerCase(), String(nodeId || '')].join('|'), skillOf = (e) => skillCtx.get(e.sender.id) || null;
const noteOf = (e) => noteCtx.get(e.sender.id) || null;
const inNote = (e, fn, fb) => { const c = noteOf(e); if (!c) return fb || denied; const p = projectOf(c.projectId); return p ? brain.inProject(p.path, () => fn(c)) : { ok: false, error: 'That project does not exist.' }; };
function openSkillWindow(req) {
  const managerId = str(req && req.managerId, 60).toLowerCase(), nodeId = str(req && req.nodeId, 80);
  if (!managerId || !nodeId) return { ok: false, error: 'Missing skill target.' };
  const found = ensureManagers().skillDocRead(managerId, nodeId);
  if (!found || !found.ok) return { ok: false, error: (found && found.error) || 'Skill not found.' };
  for (const [k, wExisting] of skillWins.entries()) {
    if (!wExisting || wExisting.isDestroyed()) continue;
    const cExisting = skillCtx.get(wExisting.webContents.id);
    if (cExisting && (k === skillKey(managerId, found.nodeId) || cExisting.managerId === managerId)) {
      focusWin(wExisting); cExisting.nodeId = found.nodeId; skillWins.delete(cExisting.key); cExisting.key = skillKey(managerId, found.nodeId); skillWins.set(cExisting.key, wExisting);
      wExisting.webContents.send('skillwin:edit', { path: found.path }); return { ok: true };
    }
  }
  const key = skillKey(managerId, found.nodeId), w = makeAuxWin(noteBounds(), found.title || 'Skill'), wid = w.webContents.id;
  const ctx = { key, managerId, nodeId: found.nodeId, docPath: found.path, edit: true, fresh: false, flushed: false, flushing: false, timer: 0 };
  skillWins.set(key, w); skillCtx.set(wid, ctx); wireFlushClose(w, ctx, 'skillwin:flush');
  w.on('closed', () => { clearTimeout(ctx.timer); skillWins.delete(ctx.key); skillCtx.delete(wid); }); w.loadFile(path.join(__dirname, 'renderer', 'note.html'), { query: { mode: 'skill' } });
  return { ok: true };
}
function ensureHarnessHosts() {
  if (harnessHostsReady) return; harnessHostsReady = true;
  const harness = require('./harness/index.cjs');
  harness.setBrowserHost(ensureBrowser());
  harness.setManagerHost({
    open: (id, opts) => {
      if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.webContents.send('managers:open', { id: String(id || ''), ...(opts || {}) }); }
      if (id && opts && opts.nodeId) openSkillWindow({ managerId: id, nodeId: opts.nodeId });
    },
    active: () => activeManagerUiId,
    changed: () => { if (_managers) broadcast('managers:changed', _managers.listState()); },
  });
  harness.setDesignHost({ list: () => getDesigns().list(), get: (name, sec) => getDesigns().get(name, sec), use: (name, root) => getDesigns().use(name, root), save: (input) => getDesigns().save(input) });
  harness.setPluginHost({
    list: () => plugins.catalog(), read: (id, rel) => plugins.readFile(id, rel), write: (id, rel, content) => plugins.writeFile(id, rel, content),
    reload: (id) => plugins.reload(id), connectUrl: (url, plugin) => plugins.install(url, { plugin: plugin || '' }), connectPackage: (input) => plugins.connectMcp(input),
  });
}
/* ---------- IPC Bindings ---------- */
bindHandles(brainSender, [], [['automations:list', () => automations.list()], ['plugins:list', () => pluginState()]]);
bindHandles(brainSender, {}, [['automations:settings', () => automations.getSettings()]]);
bindHandles(brainSender, denied, [
  ['automations:create', (_e, spec) => automations.create({ text: str(spec && spec.text, 4200), model: spec && spec.model, effort: str(spec && spec.effort, 20), folder: wsPath() || '' })],
  ['automations:toggle', (_e, id, on) => automations.setEnabled(str(id, 40), on === true)],
  ['automations:remove', (_e, id) => automations.remove(str(id, 40))],
  ['automations:run', (_e, id) => automations.runNow(str(id, 40))],
  ['automations:setSettings', (_e, patch) => { const s = automations.setSettings({ background: patch && patch.background, login: patch && patch.login }); applyLogin(); return s; }],
  ['plugins:install', (_e, url, plugin) => plugins.install(url, { plugin: typeof plugin === 'string' ? plugin : '' })],
  ['plugins:remove', (_e, id) => plugins.remove(id)],
  ['plugins:toggle', (_e, id, enabled) => plugins.toggle(id, enabled === true)],
]);
bindHandles(brainSender, () => ({ active: '', brain: '', base: '', projects: [] }), [['projects:list', () => { const s = projects.list(); return { ...s, projects: s.projects.map((p) => ({ ...p, brains: p.exists ? brain.brains(p.path) : [] })) }; }]]);
bindHandles(brainSender, denied, [
  ['projects:create', (_e, name) => { activeDesignBundle = null; return projects.create(str(name, 120)); }],
  ['projects:ensure', (_e, name) => { activeDesignBundle = null; return projects.ensure(str(name, 120)); }],
  ['projects:browse', (e, name) => browseProject(e, str(name, 120))],
  ['projects:rename', (_e, id, name) => projects.rename(str(id), str(name, 120))],
  ['projects:remove', async (_e, id) => { const p = projects.find(str(id)); if (p && fs.existsSync(p.path)) try { await getDesigns().syncFromWorkspace(p.path); } catch (err) {} activeDesignBundle = null; const r = projects.remove(str(id)); if (r.ok) closeNoteWindows(str(id)); return r; }],
  ['projects:select', (_e, id) => { activeDesignBundle = null; return projects.select(str(id)); }],
  ['brains:select', withProj((p, id) => { const sel = projects.select(p.id); return sel.ok ? projects.pickBrain(str(id, 80)) : sel; })],
  ['brains:create', withProj((p, name) => { const r = brain.createBrain(str(name, 80).trim() || brain.freshName('Untitled brain', p.path), { project: p.path }); if (r.ok) { projects.select(p.id); projects.pickBrain(r.id); } return r; })],
  ['brains:rename', withProj((p, id, name) => { const r = brain.renameBrain(str(id, 80), str(name, 80), p.path); if (r.ok) closeNoteWindows(p.id, str(id, 80)); if (r.ok && projects.list().active === p.id && projects.selectedBrain().toLowerCase() === str(id, 80).toLowerCase()) projects.pickBrain(r.id); return r; })],
  ['brains:remove', withProj(async (p, id) => { const r = await brain.removeBrain(str(id, 80), p.path); if (r.ok) closeNoteWindows(p.id, str(id, 80)); if (r.ok && projects.list().active === p.id && projects.selectedBrain().toLowerCase() === r.id.toLowerCase()) projects.pickBrain(''); return r; })],
  ['brains:reveal', withProj(async (p, id) => { const n = brain.brainNames(p.path).find((x) => x.toLowerCase() === str(id, 80).toLowerCase()); if (!n) return { ok: false, error: 'That brain does not exist.' }; const f = await shell.openPath(path.join(brain.brainsRoot(p.path), n)); return f ? { ok: false, error: f } : { ok: true }; })],
  ['brains:move', (_e, fromId, id, toId) => { const from = projectOf(fromId), to = projectOf(toId); if (!from || !to) return { ok: false, error: 'That project does not exist.' }; const r = brain.moveBrain(str(id, 80), from.path, to.path); if (r.ok) { closeNoteWindows(from.id, str(id, 80)); if (projects.list().active === from.id && projects.selectedBrain().toLowerCase() === r.from.toLowerCase()) { projects.select(to.id); projects.pickBrain(r.id); } } return r; }],
]); bindHandles(brainSender, () => emptyBrain, [['brain:list', (_e, id) => brain.list(str(id, 80))]]);
bindHandles(brainSender, () => [], [['brain:search', (_e, q, limit, id) => brain.search(q, limit, str(id, 80))]]);
bindHandles(brainSender, () => ({ brain: '', nodes: [], edges: [], folders: [] }), [['brain:graph', (_e, id) => brain.graph(str(id, 80))]]);
bindHandles(brainSender, denied, [
  ['brain:read', (_e, id, p) => brain.read(str(id, 80), p)],
  ['brain:write', (_e, note) => brain.write({ ...(note && typeof note === 'object' ? note : {}), by: '' })],
  ['brain:create', (_e, opts) => brain.create(opts && typeof opts === 'object' ? opts : {})],
  ['brain:mkdir', (_e, id, folder) => brain.mkdir(str(id, 80), folder)],
  ['brain:remove', (_e, id, p) => brain.remove(str(id, 80), p)],
  ['brain:groups:save', (_e, id, list) => brain.saveGroups(str(id, 80), Array.isArray(list) ? list.slice(0, 24) : [])],
  ['git:status', () => getGit().status(wsPath())],
  ['git:diff', (_e, file) => getGit().diff(wsPath(), typeof file === 'string' ? file : '')],
  ['git:commit', (_e, req) => getGit().commit(wsPath(), req && req.message, req)],
  ['git:init', () => getGit().init(wsPath())],
  ['attachments:add', (_e, f) => getAttachments().add(wsPath(), f)],
]); bindHandles(brainSender, '', [['instructions:get', () => getInstructions().get()]]);
bindHandles(brainSender, false, [['instructions:set', (_e, text) => typeof text === 'string' && getInstructions().set(text)]]);
bindHandles(updateSender, denied, [
  ['browser:state', () => ensureBrowser().state()], ['browser:open', (_e, req) => ensureBrowser().open(req && typeof req === 'object' ? req : {})],
  ['browser:show', () => ensureBrowser().show()], ['browser:hide', () => ensureBrowser().hide()], ['browser:toggle', () => ensureBrowser().toggle()],
  ['browser:closeTab', (_e, id) => ensureBrowser().closeTab(str(id, 40))], ['browser:closeAll', () => ensureBrowser().closeAll()],
  ['browser:switch', (_e, id) => ensureBrowser().switchTab(str(id, 40))], ['browser:back', () => ensureBrowser().back()],
  ['browser:forward', () => ensureBrowser().forward()], ['browser:reload', () => ensureBrowser().reload()],
  ['ytmusic:state', () => ensureYtm().state()], ['ytmusic:toggle', () => ensureYtm().toggle()], ['ytmusic:hide', () => ensureYtm().hide()],
  ['ytmusic:back', () => ensureYtm().back()], ['ytmusic:home', () => ensureYtm().home()], ['ytmusic:reload', () => ensureYtm().reload()],
  ['managers:create', (_e, spec) => ensureManagers().createManager(spec && typeof spec === 'object' ? spec : {})],
  ['managers:saveGraph', (_e, id, graph) => ensureManagers().saveGraph(str(id, 60), graph)],
  ['managers:delete', (_e, id) => ensureManagers().deleteManager(str(id, 60))],
  ['managers:section', (_e, req) => ensureManagers().manageSection(req && typeof req === 'object' ? req : {})],
  ['managers:node', (_e, req) => ensureManagers().mutateNode(req && typeof req === 'object' ? req : {})],
  ['managers:inspectPath', (_e, p) => ensureManagers().inspectPath(str(p, 600))],
  ['managers:createFile', (_e, spec) => ensureManagers().createFile(spec && typeof spec === 'object' ? spec : {})],
]); bindHandles(updateSender, () => ({ sections: [], managers: [], skills: [] }), [['managers:list', () => ensureManagers().listState()]]);
bindHandles(updateSender, null, [['managers:get', (_e, id) => ensureManagers().getGraph(str(id, 60))]]);
bindRaw([
  ['app:version', () => app.getVersion()], ['app:shownVersion', () => shownVersion(app.getVersion())],
  ['update:state', (e) => (updateSender(e) ? updateView(getUpdater().state()) : null)],
  ['update:check', async (e) => (updateSender(e) ? updateView(await getUpdater().check(true)) : null)],
  ['update:install', (e) => (updateSender(e) ? getUpdater().install() : denied)],
  ['providers:list', () => getProviders().list()], ['clis:list', () => getClis().list()],
  ['clis:connect', async (_e, id) => { const r = await getClis().connect(id); if (r.ok) broadcastClis(); return r; }],
  ['clis:update', async (_e, id) => { const r = await getClis().update(id); broadcastClis(); return r; }],
  ['workspace:get', () => wsState()],
  ['workspace:pick', async (e) => { const r = await browseProject(e); return r.ok ? wsState() : null; }],
  ['notes:open', (e, req) => (brainSender(e) && req && typeof req === 'object' ? openNoteWindow(req) : denied)],
  ['note:context', (e) => { const c = noteOf(e); return c ? { project: c.projectId, brain: c.brain, path: c.path, edit: c.edit, fresh: c.fresh } : null; }],
  ['note:list', (e) => inNote(e, (c) => brain.list(c.brain), emptyBrain)],
  ['note:groups', (e) => inNote(e, (c) => brain.groups(c.brain), { ok: false, groups: [] })],
  ['note:read', (e, p) => inNote(e, (c) => brain.read(c.brain, str(p, 300)))],
  ['note:write', (e, note) => inNote(e, (c) => brain.write({ ...(note && typeof note === 'object' ? note : {}), brain: c.brain, by: '' }))],
  ['note:create', (e, opts) => inNote(e, (c) => brain.create({ ...(opts && typeof opts === 'object' ? opts : {}), brain: c.brain }))],
  ['note:remove', (e, p) => inNote(e, (c) => brain.remove(c.brain, str(p, 300)))],
  ['fs:open', async (_e, p) => {
    const target = allowedPath(p); if (!target) return denied;
    const kind = rust.callSync('core.meta.classify_open_target', { path: target });
    if (kind === 'browser' && win && !win.isDestroyed()) return ensureBrowser().open({ path: target, newTab: true });
    if (kind === 'markdown') { const d = openMarkdownWindow(target); if (d.ok) return d; }
    const err = await shell.openPath(target); return err ? { ok: false, error: err } : { ok: true };
  }],
  ['fs:reveal', (_e, p) => { const t = allowedPath(p); if (!t) return denied; shell.showItemInFolder(t); return { ok: true }; }],
  ['fs:download', async (e, p) => {
    const src = allowedPath(p); if (!src) return denied;
    const rawName = rust.callSync('core.meta.sanitize_save_filename', { name: path.basename(src) || 'file' });
    const owner = senderWin(e) || win;
    const r = await dialog.showSaveDialog(owner && !owner.isDestroyed() ? owner : undefined, { defaultPath: path.join(app.getPath('downloads') || app.getPath('documents') || os.homedir(), rawName) });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    try { await fs.promises.copyFile(src, r.filePath); return { ok: true, path: r.filePath }; } catch (err) { return { ok: false, error: (err && err.message) || 'Could not save file.' }; }
  }],
  ['fs:saveAs', async (e, req) => {
    const text = req && typeof req.text === 'string' ? req.text : '', rawName = rust.callSync('core.meta.sanitize_save_filename', { name: String((req && req.name) || 'snippet.txt') });
    const owner = senderWin(e) || win;
    const r = await dialog.showSaveDialog(owner && !owner.isDestroyed() ? owner : undefined, { defaultPath: path.join(wsPath() || app.getPath('documents') || os.homedir(), rawName) });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    try { require('./fsutil.cjs').writeAtomic(r.filePath, text); return { ok: true, path: r.filePath }; } catch (err) { return { ok: false, error: (err && err.message) || 'Could not save file.' }; }
  }],
  ['mdview:get', (e) => { const c = mdCtx.get(e.sender.id); return c ? readMarkdown(c.path) : { ok: false, error: 'No file.' }; }],
  ['mdview:external', async (e) => { const c = mdCtx.get(e.sender.id); if (!c) return { ok: false }; const err = await shell.openPath(c.path); return err ? { ok: false, error: err } : { ok: true }; }],
  ['chat:send', (e, req) => getChat().send(e.sender, req)],
  ['chat:note', (_e, req) => Boolean(_chat && req && _chat.note(String(req.id || ''), req.text, req.note))],
  ['chat:compact', (_e, req) => getChat().compact(req)],
  ['chat:stats', () => require('./swarm.cjs').usage()],
  ['swarm:list', () => getSwarm().list()],
  ['swarm:reset', () => { if (_chat) _chat.sessionEnd('clear', 3000); getSwarm().reset(); return true; }],
  ['history:list', () => getHistory().listAsync()],
  ['history:get', (_e, id) => getHistory().getAsync(id)],
  ['history:search', (_e, q) => getHistory().search(typeof q === 'string' ? q.slice(0, 200) : '')],
  ['history:save', async (_e, c) => { const r = await getHistory().saveAsync(c); if (r.ok) broadcastHistory(); return r; }],
  ['history:remove', (_e, id) => { const r = getHistory().remove(id); if (r.ok) broadcastHistory(); return r; }],
  ['designs:list', () => getDesigns().list()],
  ['designs:get', (_e, n, sec) => getDesigns().get(String(n || ''), sec ? String(sec) : undefined)],
  ['designs:use', (_e, n) => getDesigns().use(String(n || ''), wsPath())],
  ['designs:save', (_e, input) => getDesigns().save(input || {})],
  ['designs:update', (_e, id, patch) => getDesigns().update(String(id || ''), patch || {})],
  ['designs:remove', (_e, id) => getDesigns().remove(String(id || ''))],
  ['studios:list', () => getStudios().rendererList()],
  ['studios:set', (_e, id) => { const s = getStudios().get(String(id || 'base')); require('./harness/index.cjs').setStudio(s.id); return { id: s.id, name: s.name, placeholder: Boolean(s.placeholder), capabilities: s.capabilities }; }],
  ['designStudio:state', () => {
    const ds = getDesignStudio(), root = wsPath();
    return { ...ds.workspace.inspectWorkspace(root), brandRefs: ds.workspace.listBrandRefs(), examples: ds.workspace.listDemoPacks() };
  }],
  ['designStudio:readFile', (_e, rel) => {
    const ds = getDesignStudio(), root = wsPath() || '';
    const loc = ds.workspace.safeInside(root, String(rel || ''));
    if (!loc || !fs.existsSync(loc.abs)) return { ok: false, error: 'File not found.' };
    try {
      const content = fs.readFileSync(loc.abs, 'utf8');
      const tweaks = /\.(?:jsx|tsx|html?|css|js)$/i.test(loc.rel) ? ds.editmode.inspectTweakSource(content) : null;
      return { ok: true, path: loc.rel, content, tweaks };
    } catch (err) { return { ok: false, error: err && err.message ? err.message : 'Read failed.' }; }
  }],
  ['designStudio:writeFile', (_e, req) => {
    const ds = getDesignStudio(), root = wsPath() || '';
    const loc = ds.workspace.safeInside(root, String((req && req.path) || ''));
    if (!loc || typeof (req && req.content) !== 'string') return { ok: false, error: 'Invalid file write.' };
    try {
      fs.mkdirSync(path.dirname(loc.abs), { recursive: true });
      fs.writeFileSync(loc.abs, req.content, 'utf8');
      broadcast('designStudio:files', { root });
      return { ok: true, path: loc.rel };
    } catch (err) { return { ok: false, error: err && err.message ? err.message : 'Write failed.' }; }
  }],
  ['designStudio:saveTweaks', (_e, req) => {
    const ds = getDesignStudio(), root = wsPath() || '';
    const loc = ds.workspace.safeInside(root, String((req && req.path) || ''));
    if (!loc) return { ok: false, error: 'Invalid source path.' };
    const r = ds.editmode.applyTweakPatchToFile(loc.abs, req && req.tokens);
    if (r.ok) broadcast('designStudio:files', { root });
    return r;
  }],
  ['designStudio:validate', async (_e, rel) => {
    const ds = getDesignStudio(), root = wsPath() || '';
    const raw = await ds.tools.call('main', 'done', { path: rel || '' }, null, { root });
    try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return { status: 'ok', raw }; }
  }],
  ['designStudio:export', async (e, req) => {
    const ds = getDesignStudio(), root = wsPath() || '';
    const srcRel = String((req && req.path) || '').trim() || 'App.jsx';
    const fmt = String((req && req.format) || 'html').toLowerCase();
    const extMap = { html: 'html', pdf: 'pdf', png: 'png', zip: 'zip', markdown: 'md' };
    const ext = extMap[fmt] || 'html';
    const base = path.basename(srcRel, path.extname(srcRel)) || 'design';
    const owner = senderWin(e) || win;
    const picked = await dialog.showSaveDialog(owner, {
      defaultPath: path.join(root || app.getPath('desktop'), `${base}.${ext}`),
      filters: [{ name: fmt.toUpperCase(), extensions: [ext] }],
    });
    if (picked.canceled || !picked.filePath) return { ok: false, cancelled: true };
    return ds.exporters.exportArtifact({ workspaceRoot: root, relPath: srcRel, format: fmt, destinationPath: picked.filePath, viewport: req && req.viewport });
  }],
  ['designStudio:applyBrandRef', (_e, req) => {
    const ds = getDesignStudio();
    let root = wsPath();
    const slug = String((req && req.slug) || '').trim();
    if (!root) {
      const created = projects.ensure(`Brand ${slug || 'Design'}`);
      if (created && created.ok && created.project) root = created.project.path;
    }
    const r = ds.workspace.applyBrandRefToWorkspace(slug, root);
    if (r.ok) broadcast('designStudio:files', { root });
    return r;
  }],
  ['designStudio:loadExample', (_e, req) => {
    const ds = getDesignStudio();
    const packId = String((req && req.id) || '').trim();
    const packs = ds.workspace.listDemoPacks();
    const pack = packs.find((p) => p.id === packId);
    if (!pack) return { ok: false, error: 'Unknown example pack.' };
    let proj = null;
    for (let i = 1; i < 50 && !proj; i++) {
      const a = projects.create(i === 1 ? pack.name : `${pack.name} ${i}`);
      if (a && a.ok && a.project) proj = a.project;
    }
    if (!proj) return { ok: false, error: 'Could not create workspace for example.' };
    activeDesignBundle = null;
    const copied = ds.workspace.copyDemoPackToWorkspace(pack.id, proj.path);
    if (!copied.ok) return copied;
    broadcast('designStudio:files', { root: proj.path });
    return { ok: true, workspacePath: proj.path, projectName: proj.name, pack: copied.pack, copied: copied.copied };
  }],
  ['designStudio:systems', () => { const d = getDesigns(); return rust.callSync('studios.designs.systems_list', { custom: d.list().custom || [], projects: projects.list().projects || [], customDir: d.customDir(), activeRoot: wsPath() || '' }); }],
  ['designStudio:openSystem', (_e, req) => {
    const designsApi = getDesigns(), projs = projects.list().projects || [];
    const plan = rust.callSync('studios.designs.plan_open_system', { custom: designsApi.list().custom || [], projects: projs, customDir: designsApi.customDir(), req: req || {} });
    if (plan.action === 'error') return { ok: false, error: plan.error };
    if (plan.action === 'bundle') {
      activeDesignBundle = { id: plan.id, name: plan.name, dir: plan.bundlePath };
      broadcast('workspace:changed', wsState()); broadcast('designStudio:files', { root: plan.bundlePath });
      return { ok: true, workspacePath: plan.bundlePath, projectName: plan.name, openPath: plan.openPath, isDesignBundle: true };
    }
    activeDesignBundle = null; let proj = null, targetRoot = '';
    if (plan.action === 'workspace') {
      targetRoot = plan.workspacePath; const hit = projs.find((p) => sameDir(p.path, targetRoot));
      if (hit) { projects.select(hit.id); proj = hit; } else { const added = projects.add(targetRoot, plan.name || path.basename(targetRoot)); if (!added.ok) return added; proj = added.project; }
    } else {
      const baseName = String(plan.name || 'Design System').slice(0, 50);
      for (let i = 1; i < 50 && !proj; i++) { const a = projects.create(i === 1 ? baseName : `${baseName} ${i}`); if (a && a.ok && a.project) proj = a.project; }
      if (!proj) return { ok: false, error: 'Could not create workspace folder for this design system.' }; targetRoot = proj.path; designsApi.use(plan.id, targetRoot);
    }
    if (plan.id) { designsApi.ensureBundle(plan.id, targetRoot); if (!plan.hasWorkspacePath) try { designsApi.update(plan.id, { workspacePath: targetRoot }); } catch {} }
    const activeRoot = wsPath() || targetRoot;
    broadcast('designStudio:files', { root: activeRoot });
    return { ok: true, workspacePath: activeRoot, projectName: proj ? proj.name : path.basename(activeRoot), openPath: pickOpenPath(activeRoot, plan.designDir) };
  }],
  ['library:list', () => { const l = getLibrary(); l.reload(); const sk = (id) => { const k = l.skill(id); return k ? { id: k.id, title: k.title, own: k.source === 'extension' } : null; }; return l.presets().map((p) => ({ id: p.id, title: p.title, own: p.source === 'extension', phase: p.phase, skills: [...p.skills, ...(p.deepSkills || [])].map(sk).filter(Boolean) })); }],
  ['skills:list', () => getStudios().get('skillcreator').backend.listSkills()],
  ['skills:tree', () => getStudios().get('skillcreator').backend.tree()],
  ['skills:get', (_e, id) => getStudios().get('skillcreator').backend.getSkill(id)],
  ['skills:search', (_e, query, opts) => getStudios().get('skillcreator').backend.searchSkills(query, opts || {})],
  ['skills:readFile', (_e, id, relPath) => getStudios().get('skillcreator').backend.readFile(id, relPath)],
  ['skills:writeFile', (_e, id, relPath, content) => getStudios().get('skillcreator').backend.writeFile(id, relPath, content, { source: 'ui' })],
  ['skills:patchFile', (_e, id, relPath, oldStr, newStr, replaceAll) => getStudios().get('skillcreator').backend.patchFile(id, relPath, oldStr, newStr, Boolean(replaceAll), { source: 'ui' })],
  ['skills:rename', (_e, req) => getStudios().get('skillcreator').backend.renameEntry(req || {}, { source: 'ui' })],
  ['skills:delete', (_e, id, relPath) => getStudios().get('skillcreator').backend.deleteEntry(id, relPath, { source: 'ui' })],
  ['skills:validate', (_e, id) => getStudios().get('skillcreator').backend.validate(id)],
  ['skills:importGithub', (_e, url, opts) => getStudios().get('skillcreator').backend.importGithub(url, { ...(opts || {}), source: 'ui' })],
  ['skills:save', (_e, spec, replace) => getStudios().get('skillcreator').backend.saveSkill(spec, Boolean(replace))],
  ['skills:scaffold', (_e, opts) => getStudios().get('skillcreator').backend.scaffoldDraft(opts || {})],
  ['skills:observations', () => getLibrary().governance.scanObservations()],
  ['skills:proposeUpdate', (_e, obsId) => getLibrary().governance.proposeUpdate(obsId)],
  ['skills:approveProposal', (_e, obsId) => getLibrary().governance.approveProposal(obsId)],
  ['skills:dismissProposal', (_e, obsId, reason) => getLibrary().governance.dismissProposal(obsId, reason)],
  ['content:projects:list', () => getStudios().get('content').backend.listProjects()],
  ['content:projects:create', (_e, name) => getStudios().get('content').backend.createProject(name)],
  ['content:projects:rename', (_e, id, name) => getStudios().get('content').backend.renameProject(id, name)],
  ['content:projects:select', (_e, id) => getStudios().get('content').backend.selectProject(id)],
  ['content:projects:delete', (_e, id) => getStudios().get('content').backend.deleteProject(id)],
  ['content:projects:files', (_e, id) => getStudios().get('content').backend.listProjectFiles(id)],
  ['content:projects:addFile', (_e, id, req) => getStudios().get('content').backend.addProjectFile(id, req)],
  ['content:projects:removeFile', (_e, id, name) => getStudios().get('content').backend.removeProjectFile(id, name)],
  ['content:groups:create', (_e, pid, name) => getStudios().get('content').backend.createGroup(pid, name)],
  ['content:groups:rename', (_e, pid, gid, name) => getStudios().get('content').backend.renameGroup(pid, gid, name)],
  ['content:groups:toggle', (_e, pid, gid, collapsed) => getStudios().get('content').backend.toggleGroup(pid, gid, collapsed)],
  ['content:groups:delete', (_e, pid, gid) => getStudios().get('content').backend.deleteGroup(pid, gid)],
  ['content:groups:assign', (_e, pid, fileName, gid) => getStudios().get('content').backend.setFileGroup(pid, fileName, gid)],
  ['content:chats:list', (_e, projectId) => getStudios().get('content').backend.listChats(projectId)],
  ['content:chats:get', (_e, projectId, chatId) => getStudios().get('content').backend.getChat(projectId, chatId)],
  ['content:chats:save', (_e, projectId, chat) => getStudios().get('content').backend.saveChat(projectId, chat)],
  ['content:chats:delete', (_e, projectId, chatId) => getStudios().get('content').backend.deleteChat(projectId, chatId)],
  ['content:providers:list', () => require('./studios/content/providers.cjs').list()],
  ['content:providers:connect', async (_e, id, key) => { const p = require('./studios/content/providers.cjs'); const r = await p.connect(id, key); if (r.ok) broadcast('content:providers:changed', p.list()); return r; }],
  ['content:providers:disconnect', (_e, id) => { const p = require('./studios/content/providers.cjs'); const r = p.disconnect(id); if (r.ok) broadcast('content:providers:changed', p.list()); return r; }],
  ['maskot:state', () => getMaskot().state()],
  ['maskot:setEnabled', (_e, on) => getMaskot().setEnabled(Boolean(on))],
  ['maskot:reset', () => getMaskot().resetPosition()],
  ['maskot:resizeScale', (_e, sc) => getMaskot().resizeScale(sc)],
  ['library:open', async () => { const dir = path.join(app.getPath('userData'), 'extensions'); try { for (const d of ['presets', 'skills']) fs.mkdirSync(path.join(dir, d), { recursive: true }); const rm = path.join(dir, 'README.md'); if (!fs.existsSync(rm)) fs.writeFileSync(rm, rust.callSync('core.meta.extensions_readme', {})); } catch { return false; } return !(await shell.openPath(dir)); }],
  ['connections:verify', () => verifyConnections()],
  ['catalog:get', (_e, opts) => getCatalog().get({ enabledOnly: Boolean(opts && opts.enabledOnly) })],
  ['subagents:get', () => getCatalog().prefs()],
  ['subagents:set', (_e, p) => { const s = getCatalog().setPrefs(p); broadcast('subagents:changed', s); return s; }],
  ['providers:connect', async (_e, id, key) => { const r = await getProviders().connect(id, key); if (r.ok) { broadcastProviders(); if (id === 'typesafe' && !getDecision().prefs().enabled) { getDecision().setPrefs({ enabled: true }); broadcastDecision(); } } return r; }],
  ['providers:disconnect', (_e, id) => { const r = getProviders().disconnect(id); if (r.ok) broadcastProviders(); return r; }],
  ['trading:list', () => getTrading().list()],
  ['trader:agent', (_e, id) => require('./studios/trader/harness.cjs').agentCard(str(id, 40))],
  ['trader:desk:start', (_e, opts) => { const d = require('./studios/trader/desk-service.cjs'); d.setSender((s) => broadcast('trader:desk:changed', s)); return d.start({ deskId: opts && opts.deskId ? str(opts.deskId, 16) : undefined, mode: opts && opts.mode === 'observe' ? 'observe' : 'paper', runMode: opts && opts.runMode === 'automatic' ? 'automatic' : 'start', goal: opts && opts.goal != null ? Number(opts.goal) : undefined, maxLoss: opts && opts.maxLoss != null ? Number(opts.maxLoss) : undefined }); }],
  ['trader:desk:stop', (_e, deskId) => require('./studios/trader/desk-service.cjs').stop(deskId ? str(deskId, 16) : undefined)],
  ['trader:desk:pause', (_e, deskId) => { const d = require('./studios/trader/desk-service.cjs'); d.setSender((s) => broadcast('trader:desk:changed', s)); return d.pause(deskId ? str(deskId, 16) : undefined); }],
  ['trader:desk:resume', (_e, deskId) => { const d = require('./studios/trader/desk-service.cjs'); d.setSender((s) => broadcast('trader:desk:changed', s)); return d.resume(deskId ? str(deskId, 16) : undefined); }],
  ['trader:desk:restart', (_e, opts) => { const d = require('./studios/trader/desk-service.cjs'); d.setSender((s) => broadcast('trader:desk:changed', s)); return d.restart(opts || {}); }],
  ['trader:desk:sellNow', (_e, sym, deskId) => { const d = require('./studios/trader/desk-service.cjs'); d.setSender((s) => broadcast('trader:desk:changed', s)); return d.sellNow(sym ? str(sym, 60) : '', deskId ? str(deskId, 16) : undefined); }],
  ['trader:desk:positions', () => require('./studios/trader/desk-service.cjs').livePositions()],
  ['trader:studio:validate', () => require('./studios/trader/reloader.cjs').validateStudio()],
  ['trader:studio:reload', (e, opts) => require('./studios/trader/reloader.cjs').reloadStudio({ webContents: e && e.sender ? e.sender : null, resumeIfRunning: Boolean(opts && opts.resumeIfRunning) })],
  ['trader:meta:status', () => require('./studios/trader/meta-agent.cjs').autoStatus()],
  ['trader:meta:autoStart', (e, opts) => require('./studios/trader/meta-agent.cjs').startAutoLoop({ intervalMin: opts && opts.intervalMin ? Number(opts.intervalMin) : 15, webContents: e && e.sender ? e.sender : null })],
  ['trader:meta:autoStop', () => require('./studios/trader/meta-agent.cjs').stopAutoLoop()],
  ['trader:meta:runNow', (e) => require('./studios/trader/meta-agent.cjs').runAutoCycle({ webContents: e && e.sender ? e.sender : null })],
  ['trader:desk:setGoal', (_e, amount) => { const d = require('./studios/trader/desk-service.cjs'); d.setSender((s) => broadcast('trader:desk:changed', s)); return d.setGoal(Number(amount)); }],
  ['trader:desk:setMaxLoss', (_e, amount) => { const d = require('./studios/trader/desk-service.cjs'); d.setSender((s) => broadcast('trader:desk:changed', s)); return d.setMaxLoss(Number(amount)); }],
  ['trader:desk:setJevLoopSec', (_e, sec) => { const d = require('./studios/trader/desk-service.cjs'); d.setSender((s) => broadcast('trader:desk:changed', s)); return d.setJevLoopSec(Number(sec)); }],
  ['trader:desk:setAggression', (_e, level) => { const d = require('./studios/trader/desk-service.cjs'); d.setSender((s) => broadcast('trader:desk:changed', s)); return d.setAggression(str(level, 16)); }],
  ['trader:desk:setAgentModel', (_e, agentId, model, deskId) => { const d = require('./studios/trader/desk-service.cjs'); d.setSender((s) => broadcast('trader:desk:changed', s)); return d.setAgentModel(str(agentId, 40), model && typeof model === 'object' ? { group: str(model.group, 20), provider: str(model.provider, 60), id: str(model.id, 120), name: str(model.name, 120), effort: model.effort ? str(model.effort, 20) : undefined } : null, deskId ? str(deskId, 16) : undefined); }],
  ['trader:desk:clearErrors', (_e, deskId) => require('./studios/trader/desk-service.cjs').clearErrors(deskId ? str(deskId, 16) : undefined)],
  ['trader:desk:models', () => require('./studios/trader/desk-service.cjs').availableModels()],
  ['trader:desk:status', () => { const d = require('./studios/trader/desk-service.cjs'); d.setSender((s) => broadcast('trader:desk:changed', s)); return d.status(); }],
  ['trader:desk:handoffs', (_e, deskId) => require('./studios/trader/desk-service.cjs').handoffs(deskId ? str(deskId, 16) : undefined)],
  ['trader:desk:handoff', (_e, id, deskId) => require('./studios/trader/desk-service.cjs').handoff(str(id, 160), deskId ? str(deskId, 16) : undefined)],
  ['trader:desk:chart', (_e, symbol, tf) => require('./studios/trader/desk-service.cjs').chart(str(symbol, 40), tf ? str(tf, 8) : undefined)],
  ['trading:fills', async (_e, id) => { const r = await getTrading().fills(str(id, 40)); if (r.error === 'invalid') broadcast('trading:changed', getTrading().list()); return r; }],
  ['trading:account', async (_e, id) => { const r = await getTrading().account(str(id, 40)); if (r.error === 'invalid') broadcast('trading:changed', getTrading().list()); return r; }],
  ['trading:verify', async (_e, id) => { const l = await getTrading().verify(str(id, 40)); broadcast('trading:changed', l); return l; }],
  ['trading:connect', async (_e, id, input) => { const r = await getTrading().connect(str(id, 40), input && typeof input === 'object' ? { keyId: input.keyId, secret: input.secret } : {}); if (r.ok) broadcast('trading:changed', getTrading().list()); return r; }],
  ['trading:disconnect', (_e, id) => { const r = getTrading().disconnect(str(id, 40)); if (r.ok) broadcast('trading:changed', getTrading().list()); return r; }],
  ['decision:get', () => getDecision().status()],
  ['decision:set', (_e, p) => { getDecision().setPrefs(p); return broadcastDecision(); }],
  ['decision:test', () => getDecision().test()],
  ['managers:pickPath', async (e, kind) => {
    if (!updateSender(e)) return [];
    const opts = { properties: [kind === 'folder' ? 'openDirectory' : 'openFile', 'multiSelections'], ...(wsPath() ? { defaultPath: wsPath() } : {}) };
    const r = win && !win.isDestroyed() ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return r.canceled || !Array.isArray(r.filePaths) ? [] : r.filePaths.map((fp) => ensureManagers().inspectPath(fp)).filter((x) => x && x.ok);
  }],
  ['managers:openSkill', (e, req) => (updateSender(e) ? openSkillWindow(req && typeof req === 'object' ? req : {}) : denied)],
  ['skillwin:context', (e) => { const c = skillOf(e); if (!c) return null; const g = ensureManagers().getGraph(c.managerId); return { kind: 'skill', managerId: c.managerId, brain: (g && g.preset && g.preset.title) || c.managerId, path: c.docPath, edit: c.edit, fresh: c.fresh }; }],
  ['skillwin:list', (e) => { const c = skillOf(e); return c ? ensureManagers().skillDocList(c.managerId) : { ok: false, notes: [], folders: [], groups: [] }; }],
  ['skillwin:read', (e, p) => { const c = skillOf(e); return c ? ensureManagers().skillDocRead(c.managerId, str(p, 300)) : denied; }],
  ['skillwin:write', (e, doc) => { const c = skillOf(e); return c ? ensureManagers().skillDocWrite(c.managerId, doc && typeof doc === 'object' ? doc : {}) : denied; }],
  ['skillwin:create', (e, opts) => { const c = skillOf(e); return c ? ensureManagers().skillDocCreate(c.managerId, opts && typeof opts === 'object' ? opts : {}) : denied; }],
  ['skillwin:remove', (e, p) => { const c = skillOf(e); return c ? ensureManagers().skillDocRemove(c.managerId, str(p, 300)) : denied; }],
]); ipcMain.on('settings:open', openSettings);
ipcMain.on('note:navigate', (e, p) => { const c = noteOf(e); if (!c || typeof p !== 'string') return; const w = noteWins.get(c.key); noteWins.delete(c.key); c.path = str(p, 300); c.key = noteKey(c.projectId, c.brain, c.path); if (w) noteWins.set(c.key, w); notifyNotes(); });
ipcMain.on('note:flushed', flushDone(noteOf)); ipcMain.on('chat:cancel', (_e, id) => { if (_chat) _chat.cancel(id); });
ipcMain.on('chat:approve', (_e, key, ok) => { if (_chat) _chat.approve(String(key || ''), ok === true); });
ipcMain.on('chat:answer', (_e, key, resp) => { if (_chat) _chat.answer(String(key || ''), resp); }); ipcMain.on('access:set', (_e, mode) => getChat().setAccess(mode));
ipcMain.on('browser:bounds', (e, rect) => { if (updateSender(e)) ensureBrowser().setBounds(rect); });
ipcMain.on('ytmusic:bounds', (e, rect) => { if (updateSender(e)) ensureYtm().setBounds(rect); });
ipcMain.on('ytmusic:backdrop', (e, color) => { if (updateSender(e)) ensureYtm().setBackdrop(color); });
ipcMain.on('ytmusic:adblock', (e) => { if (_ytm) _ytm.countFrom(e.sender); });
ipcMain.on('ytmusic:level', (e, v) => { if (_ytm) _ytm.levelFrom(e.sender, v); });
ipcMain.on('managers:active', (e, id) => { if (updateSender(e)) activeManagerUiId = str(id, 60).toLowerCase(); });
ipcMain.on('skillwin:navigate', (e, p) => { const c = skillOf(e); if (!c || typeof p !== 'string') return; const w = skillWins.get(c.key); skillWins.delete(c.key); c.docPath = str(p, 300); const idx = c.docPath.lastIndexOf('/'); c.nodeId = idx >= 0 ? c.docPath.slice(idx + 1) : c.docPath; c.key = skillKey(c.managerId, c.nodeId); if (w) skillWins.set(c.key, w); });
ipcMain.on('skillwin:flushed', flushDone(skillOf)); ipcMain.on('window:minimize', (e) => {
  const w = senderWin(e);
  if (!w || !w.isMinimizable()) return;
  if (w === win && getMaskot().isEnabled()) { getMaskot().onMainMinimize(win); return; }
  w.minimize();
});
ipcMain.on('window:toggle-maximize', (e) => { const w = senderWin(e); if (w && w.isMaximizable()) w.isMaximized() ? w.unmaximize() : w.maximize(); });
ipcMain.on('window:close', (e) => { const w = senderWin(e); if (w) w.close(); });
ipcMain.on('maskot:openApp', () => openWindow());
ipcMain.on('maskot:anchor', (_e, data) => { if (_maskot) _maskot.receiveAnchor(data); });
ipcMain.on('maskot:dragStart', () => { if (_maskot) _maskot.dragBegin(); });
ipcMain.on('maskot:dragMove', () => { if (_maskot) _maskot.dragMove(); });
ipcMain.on('maskot:dragEnd', () => { if (_maskot) _maskot.dragEnd(); });
ipcMain.on('maskot:ignoreMouse', (_e, ignore) => { if (_maskot) _maskot.setIgnoreMouse(ignore); });
ipcMain.on('theme:set', (_e, theme) => {
  if (theme !== 'dark' && theme !== 'light') return; themeNow = theme; if (_browser) _browser.setTheme(theme); if (_maskot) _maskot.setTheme(theme); if (win) win.setBackgroundColor(BG[theme]);
  for (const w of [...noteWins.values(), ...skillWins.values(), ...mdWins.values()]) if (!w.isDestroyed()) w.setBackgroundColor(BG[theme]);
});
app.on('before-quit', (event) => {
  quitting = true; automations.stop();
  try { require('./studios/trader/desk-service.cjs').stop('all'); } catch {}
  if (_maskot) _maskot.destroy();
  if (tray && !tray.isDestroyed()) { tray.destroy(); tray = null; }
  if (_chat) _chat.cancelAll(); if (_updater) _updater.stop(); if (pluginsDisposed) return; event.preventDefault(); if (pluginsDisposing) return; pluginsDisposing = true;
  let timeout;
  Promise.race([(_chat ? _chat.sessionEnd('other', 3000) : Promise.resolve()).then(() => plugins.dispose()), new Promise((r) => { timeout = setTimeout(r, 5000); })])
    .catch(() => {})
    .finally(() => { clearTimeout(timeout); try { require('./rust-bridge.cjs').shutdown(); } catch {} pluginsDisposed = true; app.quit(); });
});
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // the backend's worker thread and process start now, while Electron gets ready (~40 ms the first call would block on)
  rust.prewarm();
  app.on('second-instance', () => openWindow());
  app.whenReady().then(() => {
    const cacheCleared = session.defaultSession.clearCache().catch(() => {});
    protocol.handle('zenith', async (req) => {
      const parsed = rust.callSync('core.meta.parse_zenith_url', { url: String(req.url || ''), workspace: wsPath() || '', home: os.homedir() });
      if (parsed.kind !== 'preview' && parsed.kind !== 'local') return new Response('Not allowed', { status: 403 });
      try {
        const raw = await fs.promises.readFile(parsed.abs);
        const dest = (req.headers.get('sec-fetch-dest') || '').toLowerCase();
        const isDoc = !dest || dest === 'document' || dest === 'iframe';
        if (parsed.kind === 'preview' && isDoc && (parsed.isHtml || /\.(?:jsx|tsx)$/i.test(parsed.rel || ''))) {
          const ds = getDesignStudio();
          let src = raw.toString('utf8');
          let srcPath = parsed.rel || 'App.jsx';
          if (parsed.isHtml) {
            const ref = ds.runtime.findArtifactSourceReference(src);
            if (ref) {
              const refLoc = ds.workspace.safeInside(wsPath() || '', path.posix.join(path.posix.dirname(srcPath), ref));
              if (refLoc && fs.existsSync(refLoc.abs)) {
                src = await fs.promises.readFile(refLoc.abs, 'utf8');
                srcPath = refLoc.rel;
              }
            }
          }
          const doc = ds.runtime.buildPreviewDocument(src, { path: srcPath, interactive: true });
          return new Response(doc, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } });
        }
        return new Response(raw, { headers: { 'content-type': parsed.mime, 'cache-control': 'no-cache' } });
      } catch { return new Response('Not found', { status: 404 }); }
    }); setupAutomations(); if (process.argv.includes('--hidden') && backgroundWanted()) enterBackground(); else createWindow(cacheCleared);
    setImmediate(() => {
      if (quitting) return;
      plugins.init({
        getRoot: wsPath,
        openExternal: (url) => (/^https?:\/\//.test(String(url)) ? shell.openExternal(String(url)) : Promise.reject(new Error('Not an address a browser can open.'))),
        callTool: (...args) => getSwarm().call(...args),
        reservedRoutes: () => [...getProviders().catalog().map((p) => p.id), 'claude-code', 'codex', 'agy'],
        modelsChanged: (() => { let timer = null; return () => { clearTimeout(timer); timer = setTimeout(broadcastProviders, 400); }; })(),
        approve: async (info) => {
          const d = require('./plugin-approval.cjs').describe(info);
          const opts = { type: 'warning', title: d.title, message: d.message, detail: d.detail, buttons: ['Cancel', d.confirm], defaultId: 0, cancelId: 0, noLink: true };
          return (win && !win.isDestroyed() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)).response === 1;
        },
        changed: (list) => { pluginUiErrors.clear(); broadcast('plugins:changed', pluginState(list)); for (const w of [win, settingsWin]) if (w && !w.isDestroyed()) applyPluginUi(w.webContents); },
        progress: (info) => broadcast('plugins:progress', info),
      }).catch((error) => { if (!quitting) dialog.showErrorBox('Plugins could not start', error.message || String(error)); });
    });
  }); app.on('window-all-closed', () => { if (backgroundWanted()) enterBackground(); else app.quit(); });
}
