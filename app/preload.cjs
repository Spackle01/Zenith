'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('zenith', {
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
    close: () => ipcRenderer.send('window:close'),
    onState: (fn) => {
      const listener = (_e, state) => fn(state);
      ipcRenderer.on('window:state', listener);
      return () => ipcRenderer.removeListener('window:state', listener);
    },
  },
  app: {
    version: () => ipcRenderer.invoke('app:version'),
    shownVersion: () => ipcRenderer.invoke('app:shownVersion'),
  },
  providers: {
    list: () => ipcRenderer.invoke('providers:list'),
    connect: (id, key) => ipcRenderer.invoke('providers:connect', id, key),
    disconnect: (id) => ipcRenderer.invoke('providers:disconnect', id),
    onChange: (fn) => {
      const listener = (_e, state) => fn(state);
      ipcRenderer.on('providers:changed', listener);
      return () => ipcRenderer.removeListener('providers:changed', listener);
    },
  },
  clis: {
    list: () => ipcRenderer.invoke('clis:list'),
    connect: (id) => ipcRenderer.invoke('clis:connect', id),
    update: (id) => ipcRenderer.invoke('clis:update', id),
    onChange: (fn) => {
      const listener = (_e, state) => fn(state);
      ipcRenderer.on('clis:changed', listener);
      return () => ipcRenderer.removeListener('clis:changed', listener);
    },
  },
  connections: {
    verify: () => ipcRenderer.invoke('connections:verify'),
  },
  catalog: {
    get: (opts) => ipcRenderer.invoke('catalog:get', opts),
  },
  access: {
    set: (mode) => ipcRenderer.send('access:set', mode === 'ask' ? 'ask' : 'turbo'),
  },
  automations: {
    list: () => ipcRenderer.invoke('automations:list'),
    create: (spec) => ipcRenderer.invoke('automations:create', spec),
    toggle: (id, on) => ipcRenderer.invoke('automations:toggle', id, on),
    remove: (id) => ipcRenderer.invoke('automations:remove', id),
    run: (id) => ipcRenderer.invoke('automations:run', id),
    settings: () => ipcRenderer.invoke('automations:settings'),
    setSettings: (patch) => ipcRenderer.invoke('automations:setSettings', patch),
    onChange: (cb) => {
      const listener = (_e, list) => cb(list);
      ipcRenderer.on('automations:changed', listener);
      return () => ipcRenderer.removeListener('automations:changed', listener);
    },
  },
  subagents: {
    get: () => ipcRenderer.invoke('subagents:get'),
    set: (p) => ipcRenderer.invoke('subagents:set', p),
    onChange: (fn) => {
      const listener = (_e, state) => fn(state);
      ipcRenderer.on('subagents:changed', listener);
      return () => ipcRenderer.removeListener('subagents:changed', listener);
    },
  },
  decision: {
    get: () => ipcRenderer.invoke('decision:get'),
    set: (p) => ipcRenderer.invoke('decision:set', p),
    test: () => ipcRenderer.invoke('decision:test'),
    onChange: (fn) => {
      const listener = (_e, state) => fn(state);
      ipcRenderer.on('decision:changed', listener);
      return () => ipcRenderer.removeListener('decision:changed', listener);
    },
  },
  chat: {
    send: (req) => ipcRenderer.invoke('chat:send', req),
    cancel: (id) => ipcRenderer.send('chat:cancel', id),
    note: (req) => ipcRenderer.invoke('chat:note', req),
    stats: () => ipcRenderer.invoke('chat:stats'),
    onEvent: (fn) => {
      const listener = (_e, ev) => fn(ev);
      ipcRenderer.on('chat:event', listener);
      return () => ipcRenderer.removeListener('chat:event', listener);
    },
    compact: (req) => ipcRenderer.invoke('chat:compact', req),
    approve: (key, ok) => ipcRenderer.send('chat:approve', key, Boolean(ok)),
    onApproval: (fn) => {
      const listener = (_e, a) => fn(a);
      ipcRenderer.on('chat:approval', listener);
      return () => ipcRenderer.removeListener('chat:approval', listener);
    },
  },
  history: {
    list: () => ipcRenderer.invoke('history:list'),
    get: (id) => ipcRenderer.invoke('history:get', id),
    search: (query) => ipcRenderer.invoke('history:search', query),
    save: (c) => ipcRenderer.invoke('history:save', c),
    remove: (id) => ipcRenderer.invoke('history:remove', id),
    onChange: (fn) => {
      const listener = (_e, state) => fn(state);
      ipcRenderer.on('history:changed', listener);
      return () => ipcRenderer.removeListener('history:changed', listener);
    },
  },
  brain: {
    list: (id) => ipcRenderer.invoke('brain:list', id || ''),
    read: (id, p) => ipcRenderer.invoke('brain:read', id || '', p),
    write: (note) => ipcRenderer.invoke('brain:write', note),
    create: (opts) => ipcRenderer.invoke('brain:create', opts),
    mkdir: (id, folder) => ipcRenderer.invoke('brain:mkdir', id || '', folder),
    remove: (id, p) => ipcRenderer.invoke('brain:remove', id || '', p),
    search: (q, limit, id) => ipcRenderer.invoke('brain:search', q, limit, id || ''),
    graph: (id) => ipcRenderer.invoke('brain:graph', id || ''),
    saveGroups: (id, list) => ipcRenderer.invoke('brain:groups:save', id || '', list),
    onChange: (fn) => {
      const listener = (_e, state) => fn(state);
      ipcRenderer.on('brain:changed', listener);
      return () => ipcRenderer.removeListener('brain:changed', listener);
    },
  },
  // A file attached to a message: its bytes go to the main process, which saves it in the project and answers with its path.
  attachments: {
    add: (name, data) => ipcRenderer.invoke('attachments:add', { name: String(name || ''), data }),
  },
  instructions: {
    get: () => ipcRenderer.invoke('instructions:get'),
    set: (text) => ipcRenderer.invoke('instructions:set', String(text == null ? '' : text)),
    onChange: (fn) => {
      const listener = (_e, text) => fn(text);
      ipcRenderer.on('instructions:changed', listener);
      return () => ipcRenderer.removeListener('instructions:changed', listener);
    },
  },
  projects: {
    list: () => ipcRenderer.invoke('projects:list'),
    create: (name) => ipcRenderer.invoke('projects:create', name),
    browse: (name) => ipcRenderer.invoke('projects:browse', name),
    rename: (id, name) => ipcRenderer.invoke('projects:rename', id, name),
    remove: (id) => ipcRenderer.invoke('projects:remove', id),
    select: (id) => ipcRenderer.invoke('projects:select', id),
    onChange: (fn) => {
      const listener = (_e, state) => fn(state);
      ipcRenderer.on('projects:changed', listener);
      return () => ipcRenderer.removeListener('projects:changed', listener);
    },
  },
  notes: {
    open: (req) => ipcRenderer.invoke('notes:open', req),
    onChange: (fn) => {
      const listener = (_e, list) => fn(list);
      ipcRenderer.on('notes:changed', listener);
      return () => ipcRenderer.removeListener('notes:changed', listener);
    },
  },
  note: {
    context: () => ipcRenderer.invoke('note:context'),
    list: () => ipcRenderer.invoke('note:list'),
    read: (p) => ipcRenderer.invoke('note:read', p),
    write: (note) => ipcRenderer.invoke('note:write', note),
    create: (opts) => ipcRenderer.invoke('note:create', opts),
    remove: (p) => ipcRenderer.invoke('note:remove', p),
    navigate: (p) => ipcRenderer.send('note:navigate', p),
    groups: () => ipcRenderer.invoke('note:groups'),
    flushed: () => ipcRenderer.send('note:flushed'),
    onFlush: (fn) => { ipcRenderer.on('note:flush', () => fn()); },
    onEdit: (fn) => { ipcRenderer.on('note:edit', (_e, info) => fn(info || {})); },
  },
  brains: {
    select: (projectId, id) => ipcRenderer.invoke('brains:select', projectId, id),
    create: (projectId, name) => ipcRenderer.invoke('brains:create', projectId, name || ''),
    rename: (projectId, id, name) => ipcRenderer.invoke('brains:rename', projectId, id, name),
    remove: (projectId, id) => ipcRenderer.invoke('brains:remove', projectId, id),
    move: (fromId, id, toId) => ipcRenderer.invoke('brains:move', fromId, id, toId),
    reveal: (projectId, id) => ipcRenderer.invoke('brains:reveal', projectId, id),
  },
  plugins: {
    list: () => ipcRenderer.invoke('plugins:list'),
    install: (url, plugin) => ipcRenderer.invoke('plugins:install', url, plugin),
    remove: (id) => ipcRenderer.invoke('plugins:remove', id),
    toggle: (id, enabled) => ipcRenderer.invoke('plugins:toggle', id, enabled),
    onChange: (fn) => {
      const listener = (_e, state) => fn(state);
      ipcRenderer.on('plugins:changed', listener);
      return () => ipcRenderer.removeListener('plugins:changed', listener);
    },
    onProgress: (fn) => {
      const listener = (_e, info) => fn(info);
      ipcRenderer.on('plugins:progress', listener);
      return () => ipcRenderer.removeListener('plugins:progress', listener);
    },
  },
  designs: {
    list: () => ipcRenderer.invoke('designs:list'),
    remove: (id) => ipcRenderer.invoke('designs:remove', id),
    onChange: (fn) => {
      const listener = (_e, state) => fn(state);
      ipcRenderer.on('designs:changed', listener);
      return () => ipcRenderer.removeListener('designs:changed', listener);
    },
  },
  update: {
    state: () => ipcRenderer.invoke('update:state'),
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.invoke('update:install'),
    onChange: (fn) => {
      const listener = (_e, state) => fn(state);
      ipcRenderer.on('update:changed', listener);
      return () => ipcRenderer.removeListener('update:changed', listener);
    },
  },
  fs: {
    open: (p) => ipcRenderer.invoke('fs:open', p),
    reveal: (p) => ipcRenderer.invoke('fs:reveal', p),
  },
  // The window that draws a Markdown file (mdview.html): its file, a redraw when the file changes, and the system's own editor.
  mdview: {
    get: () => ipcRenderer.invoke('mdview:get'),
    external: () => ipcRenderer.invoke('mdview:external'),
    onChange: (fn) => {
      const listener = (_e, doc) => fn(doc);
      ipcRenderer.on('mdview:changed', listener);
      return () => ipcRenderer.removeListener('mdview:changed', listener);
    },
  },
  library: {
    list: () => ipcRenderer.invoke('library:list'),
    open: () => ipcRenderer.invoke('library:open'),
  },
  swarm: {
    list: () => ipcRenderer.invoke('swarm:list'),
    reset: () => ipcRenderer.invoke('swarm:reset'),
    onChange: (fn) => {
      const listener = (_e, list) => fn(list);
      ipcRenderer.on('swarm:changed', listener);
      return () => ipcRenderer.removeListener('swarm:changed', listener);
    },
  },
  news: {
    list: () => ipcRenderer.invoke('news:list'),
    onChange: (fn) => {
      const listener = (_e, list) => fn(list);
      ipcRenderer.on('news:changed', listener);
      return () => ipcRenderer.removeListener('news:changed', listener);
    },
  },
  workspace: {
    get: () => ipcRenderer.invoke('workspace:get'),
    pick: () => ipcRenderer.invoke('workspace:pick'),
    onChange: (fn) => {
      const listener = (_e, state) => fn(state);
      ipcRenderer.on('workspace:changed', listener);
      return () => ipcRenderer.removeListener('workspace:changed', listener);
    },
  },
  settings: {
    open: () => ipcRenderer.send('settings:open'),
  },
  theme: {
    set: (theme) => ipcRenderer.send('theme:set', theme),
  },
});
