'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const inv = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
const snd = (ch) => (...a) => ipcRenderer.send(ch, ...a);
const on = (ch, map) => (fn) => {
  const l = (_e, v) => fn(map ? map(v) : v);
  ipcRenderer.on(ch, l);
  return () => ipcRenderer.removeListener(ch, l);
};
const onceOn = (ch, arg) => (fn) => { ipcRenderer.on(ch, arg ? (_e, v) => fn(v || {}) : () => fn()); };
const noteApi = (pfx) => ({
  context: inv(`${pfx}:context`), list: inv(`${pfx}:list`), read: inv(`${pfx}:read`), write: inv(`${pfx}:write`),
  create: inv(`${pfx}:create`), remove: inv(`${pfx}:remove`), navigate: snd(`${pfx}:navigate`),
  flushed: snd(`${pfx}:flushed`), onFlush: onceOn(`${pfx}:flush`), onEdit: onceOn(`${pfx}:edit`, true),
});

contextBridge.exposeInMainWorld('zenith', {
  window: { minimize: snd('window:minimize'), toggleMaximize: snd('window:toggle-maximize'), close: snd('window:close'), onState: on('window:state') },
  app: { version: inv('app:version'), shownVersion: inv('app:shownVersion') },
  providers: { list: inv('providers:list'), connect: inv('providers:connect'), disconnect: inv('providers:disconnect'), onChange: on('providers:changed') },
  clis: { list: inv('clis:list'), connect: inv('clis:connect'), update: inv('clis:update'), onChange: on('clis:changed') },
  connections: { verify: inv('connections:verify') },
  catalog: { get: inv('catalog:get') },
  access: { set: (mode) => ipcRenderer.send('access:set', mode === 'ask' ? 'ask' : 'turbo') },
  automations: { list: inv('automations:list'), create: inv('automations:create'), toggle: inv('automations:toggle'), remove: inv('automations:remove'), run: inv('automations:run'), settings: inv('automations:settings'), setSettings: inv('automations:setSettings'), onChange: on('automations:changed') },
  subagents: { get: inv('subagents:get'), set: inv('subagents:set'), onChange: on('subagents:changed') },
  decision: { get: inv('decision:get'), set: inv('decision:set'), test: inv('decision:test'), onChange: on('decision:changed') },
  chat: {
    send: inv('chat:send'), cancel: snd('chat:cancel'), note: inv('chat:note'), stats: inv('chat:stats'), compact: inv('chat:compact'),
    approve: (key, ok) => ipcRenderer.send('chat:approve', key, Boolean(ok)), answer: snd('chat:answer'),
    onEvent: on('chat:event'), onApproval: on('chat:approval'), onQuestion: on('chat:question'),
  },
  history: { list: inv('history:list'), get: inv('history:get'), search: inv('history:search'), save: inv('history:save'), remove: inv('history:remove'), onChange: on('history:changed') },
  brain: {
    list: (id) => ipcRenderer.invoke('brain:list', id || ''), read: (id, p) => ipcRenderer.invoke('brain:read', id || '', p),
    write: inv('brain:write'), create: inv('brain:create'), mkdir: (id, f) => ipcRenderer.invoke('brain:mkdir', id || '', f),
    remove: (id, p) => ipcRenderer.invoke('brain:remove', id || '', p), search: (q, limit, id) => ipcRenderer.invoke('brain:search', q, limit, id || ''),
    graph: (id) => ipcRenderer.invoke('brain:graph', id || ''), saveGroups: (id, l) => ipcRenderer.invoke('brain:groups:save', id || '', l),
    onChange: on('brain:changed'),
  },
  attachments: { add: (name, data) => ipcRenderer.invoke('attachments:add', { name: String(name || ''), data }) },
  instructions: { get: inv('instructions:get'), set: (t) => ipcRenderer.invoke('instructions:set', String(t == null ? '' : t)), onChange: on('instructions:changed') },
  projects: { list: inv('projects:list'), create: inv('projects:create'), ensure: inv('projects:ensure'), browse: inv('projects:browse'), rename: inv('projects:rename'), remove: inv('projects:remove'), select: inv('projects:select'), onChange: on('projects:changed') },
  notes: { open: inv('notes:open'), onChange: on('notes:changed') },
  note: { ...noteApi('note'), groups: inv('note:groups') },
  skillWin: noteApi('skillwin'),
  brains: { select: inv('brains:select'), create: (p, n) => ipcRenderer.invoke('brains:create', p, n || ''), rename: inv('brains:rename'), remove: inv('brains:remove'), move: inv('brains:move'), reveal: inv('brains:reveal') },
  plugins: { list: inv('plugins:list'), install: inv('plugins:install'), remove: inv('plugins:remove'), toggle: inv('plugins:toggle'), onChange: on('plugins:changed'), onProgress: on('plugins:progress') },
  designs: { list: inv('designs:list'), get: inv('designs:get'), use: inv('designs:use'), save: inv('designs:save'), update: inv('designs:update'), remove: inv('designs:remove'), onChange: on('designs:changed') },
  studios: { list: inv('studios:list'), set: inv('studios:set') },
  designStudio: {
    state: inv('designStudio:state'), readFile: inv('designStudio:readFile'), writeFile: inv('designStudio:writeFile'),
    tweak: inv('designStudio:tweak'), validate: inv('designStudio:validate'), extractBrand: inv('designStudio:extractBrand'),
    systems: inv('designStudio:systems'), openSystem: inv('designStudio:openSystem'),
    components: { list: inv('designStudio:components:list'), save: inv('designStudio:components:save'), use: inv('designStudio:components:use'), remove: inv('designStudio:components:remove') },
    onComponentsChange: on('designStudio:components'), onPreview: on('designStudio:preview', (v) => v || {}),
  },
  update: { state: inv('update:state'), check: inv('update:check'), install: inv('update:install'), onChange: on('update:changed') },
  fs: { open: inv('fs:open'), reveal: inv('fs:reveal'), saveAs: (text, name) => ipcRenderer.invoke('fs:saveAs', { text, name }), pathFor: (f) => { try { return (webUtils && typeof webUtils.getPathForFile === 'function' ? webUtils.getPathForFile(f) : f && f.path) || ''; } catch (e) { return ''; } } },
  git: { status: inv('git:status'), diff: inv('git:diff'), commit: inv('git:commit'), init: inv('git:init') },
  mdview: { get: inv('mdview:get'), external: inv('mdview:external'), onChange: on('mdview:changed') },
  library: { list: inv('library:list'), open: inv('library:open') },
  swarm: { list: inv('swarm:list'), reset: inv('swarm:reset'), onChange: on('swarm:changed') },
  news: { list: inv('news:list'), onChange: on('news:changed') },
  workspace: { get: inv('workspace:get'), pick: inv('workspace:pick'), onChange: on('workspace:changed') },
  settings: { open: snd('settings:open') },
  theme: { set: snd('theme:set') },
  browser: {
    state: inv('browser:state'), open: inv('browser:open'), show: inv('browser:show'), hide: inv('browser:hide'),
    toggle: inv('browser:toggle'), closeTab: inv('browser:closeTab'), closeAll: inv('browser:closeAll'),
    switchTab: inv('browser:switch'), back: inv('browser:back'), forward: inv('browser:forward'), reload: inv('browser:reload'),
    setBounds: snd('browser:bounds'), onChange: on('browser:changed'),
  },
  managers: {
    list: inv('managers:list'), get: inv('managers:get'), create: inv('managers:create'), saveGraph: inv('managers:saveGraph'),
    delete: inv('managers:delete'), section: inv('managers:section'), node: inv('managers:node'),
    inspectPath: inv('managers:inspectPath'), createFile: inv('managers:createFile'), pickPath: inv('managers:pickPath'),
    openSkill: inv('managers:openSkill'), setActive: snd('managers:active'),
    onChange: on('managers:changed'), onOpen: on('managers:open', (v) => v || {}),
  },
});
