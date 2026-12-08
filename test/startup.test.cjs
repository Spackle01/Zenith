'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// Startup and resource-hygiene regression tests for the main process, plugin stack, and MCP clients.
// Run with: node --test test/startup.test.cjs

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { killTree } = require('../app/proctree.cjs');

const ROOT = path.resolve(__dirname, '..');
const APP = path.join(ROOT, 'app');

function probeLoadedModules(script) {
  const out = execFileSync(process.execPath, ['-e', script], { cwd: ROOT, encoding: 'utf8' });
  return JSON.parse(out.trim());
}

test('heavy dependencies stay lazy on require() of design-docs, plugin-claude, plugin-runtime, plugin-store, updater, and mcp', () => {
  const loaded = probeLoadedModules(`
    require('./app/design-docs.cjs');
    require('./app/plugin-claude.cjs');
    require('./app/plugin-runtime.cjs');
    require('./app/plugin-store.cjs');
    require('./app/updater.cjs');
    require('./app/mcp.cjs');
    const keys = Object.keys(require.cache).map((k) => k.replace(/\\\\/g, '/'));
    const has = (frag) => keys.some((k) => k.includes(frag));
    console.log(JSON.stringify({
      yaml: has('/node_modules/yaml/'),
      ajv: has('/node_modules/ajv/'),
      semver: has('/node_modules/semver/'),
      claudeFromStore: false,
      httpsLoaded: !!process.binding && false,
    }));
  `);
  assert.equal(loaded.yaml, false, 'yaml must not be required eagerly at startup');
  assert.equal(loaded.ajv, false, 'ajv must not be required eagerly at startup');
  assert.equal(loaded.semver, false, 'semver must not be required eagerly at startup');
});

test('main.cjs defers heavy subsystems and harness modules past module load and createWindow()', () => {
  const loaded = probeLoadedModules(`
    const Module = require('node:module');
    const origLoad = Module._load;
    const loadedFiles = [];
    const fakeElectron = {
      app: {
        setAppUserModelId() {},
        requestSingleInstanceLock: () => false,
        quit() {},
        on() {},
        whenReady: () => new Promise(() => {}),
        getVersion: () => '0.0.0-test',
        isPackaged: false,
        getPath: () => process.cwd(),
      },
      BrowserWindow: function () {},
      dialog: {},
      ipcMain: { handle() {}, on() {} },
      nativeTheme: { shouldUseDarkColors: true },
      protocol: { registerSchemesAsPrivileged() {}, handle() {} },
      screen: {},
      session: {},
      shell: {},
    };
    Module._load = function (request, parent, isMain) {
      if (request === 'electron') return fakeElectron;
      return origLoad.apply(this, arguments);
    };
    require('./app/main.cjs');
    const cached = Object.keys(require.cache).map((k) => k.replace(/\\\\/g, '/'));
    const hasApp = (name) => cached.some((k) => k.endsWith('/app/' + name));
    console.log(JSON.stringify({
      chat: hasApp('chat.cjs'),
      swarm: hasApp('swarm.cjs'),
      designs: hasApp('designs.cjs'),
      designDocs: hasApp('design-docs.cjs'),
      updater: hasApp('updater.cjs'),
      providers: hasApp('providers.cjs'),
      clis: hasApp('clis.cjs'),
      catalog: hasApp('catalog.cjs'),
      decision: hasApp('decision.cjs'),
      history: hasApp('history.cjs'),
      attachments: hasApp('attachments.cjs'),
      instructions: hasApp('instructions.cjs'),
      pluginUi: hasApp('plugin-ui.cjs'),
      harnessIndex: hasApp('harness/index.cjs'),
      harnessLibrary: hasApp('harness/library.cjs'),
      pluginRuntime: hasApp('plugin-runtime.cjs'),
    }));
  `);
  for (const [name, wasLoaded] of Object.entries(loaded)) {
    assert.equal(wasLoaded, false, name + ' should be lazy-loaded, not required at main.cjs top level');
  }
});

test('mcp.cjs drops unused inputSchema from stored tools and mcp-client.cjs releases buffers on close()', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-startup-mcp-'));
  try {
    const serverFile = path.join(tmp, 'srv.cjs');
    fs.writeFileSync(serverFile, `
      let buf = '';
      process.stdin.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line) continue;
          const m = JSON.parse(line);
          const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n');
          if (m.method === 'initialize') reply({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'tiny', version: '1' } });
          else if (m.method === 'tools/list') reply({ tools: [{ name: 'ping', description: 'Ping', inputSchema: { type: 'object', properties: { big: { type: 'string', description: 'x'.repeat(200) } } } }] });
          else if (m.method === 'tools/call') reply({ content: [{ type: 'text', text: 'pong' }] });
        }
      });
    `);

    const { McpClient } = require('../app/mcp-client.cjs');
    const client = new McpClient({ name: 'tiny', command: process.execPath, args: [serverFile] });
    await client.start(10000);
    const rawTools = await client.listTools(10000);
    assert.ok(rawTools[0].inputSchema && rawTools[0].inputSchema.properties.big, 'McpClient.listTools preserves inputSchema');
    client.buffer = 'leftover';
    client.stderr = 'some stderr';
    client.close();
    assert.equal(client.buffer, '');
    assert.equal(client.stderr, '');
    assert.equal(client.child, null);
    assert.equal(client.pending.size, 0);

    const { createMcpManager } = require('../app/mcp.cjs');
    const mgr = createMcpManager({ dataRoot: path.join(tmp, 'data') });
    await mgr.activate({ id: 'tiny-srv', name: 'Tiny', mcp: { command: process.execPath, args: [serverFile] } });
    const searchOut = await mgr.call('mcp_tiny_srv_tools', {});
    assert.match(searchOut, /- ping — Ping/);
    assert.equal(await mgr.call('mcp_tiny_srv', { tool: 'ping', arguments: {} }), 'pong');
    await mgr.dispose();
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
});

test('dispose() closes MCP clients that are still starting (quit during startup)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-starting-mcp-'));
  try {
    const pidFile = path.join(tmp, 'child.pid');
    const serverFile = path.join(tmp, 'hung.cjs');
    fs.writeFileSync(serverFile, `
      require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
      setInterval(() => {}, 1000);
    `);
    const { createMcpManager } = require('../app/mcp.cjs');
    const mgr = createMcpManager({ dataRoot: path.join(tmp, 'data') });
    const pending = mgr.activate({ id: 'hung', name: 'Hung', mcp: { command: process.execPath, args: [serverFile] } });
    pending.catch(() => {});
    for (let i = 0; i < 100 && !fs.existsSync(pidFile); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(fs.existsSync(pidFile), 'the hung server process must have started');
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    assert.ok(pid > 0);
    await mgr.dispose();
    await assert.rejects(pending, 'an activate() cut short by dispose() must reject');
    let alive = true;
    for (let i = 0; i < 40 && alive; i++) {
      await new Promise((r) => setTimeout(r, 100));
      try { process.kill(pid, 0); } catch (e) { alive = false; }
    }
    assert.equal(alive, false, 'dispose() during startup must kill the server process, not orphan it');
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
});

test('updater.start() twice keeps one polling chain (no duplicate timers)', async () => {
  const http = require('node:http');
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits++;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('[]');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const updDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-upd-'));
  try {
    const { createUpdater } = require('../app/updater.cjs');
    const up = createUpdater({
      version: '1.0.0', api: 'http://127.0.0.1:' + server.address().port, allowHttp: true,
      firstDelay: 10, every: 60000, dir: updDir,
    });
    up.start();
    up.start();
    await new Promise((r) => setTimeout(r, 400));
    up.stop();
    assert.equal(hits, 1, 'two start() calls must not run two update checks (got ' + hits + ')');
  } finally {
    await new Promise((resolve) => { try { server.closeAllConnections(); } catch (e) {} server.close(resolve); });
    try { fs.rmSync(updDir, { recursive: true, force: true }); } catch {}
  }
});

test('window finishes loading quickly even when two enabled MCP servers never respond', async () => {
  const electronExe = path.join(ROOT, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
  if (!fs.existsSync(electronExe)) return;

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-hung-mcp-'));
  const userData = path.join(tmp, 'userData');
  const pluginsDir = path.join(userData, 'plugins');
  fs.mkdirSync(pluginsDir, { recursive: true });
  // Ignore the handshake, but exit if the app closes its end of the pipe.
  const hungArgs = ['-e', "process.stdin.resume(); process.stdin.on('end', () => process.exit(0)); setTimeout(() => {}, 60000);"];
  const rec = (id) => ({
    id, name: id, version: '1.0.0', description: 'Hung MCP regression fixture',
    repository: '', commit: null, directory: null, enabled: true, status: 'enabled', error: null,
    capabilities: ['mcp'],
    manifest: { mcp: { command: electronExe, args: hungArgs } },
    mcp: { package: '', version: '', args: hungArgs, command: electronExe, env: { ELECTRON_RUN_AS_NODE: '1' } },
    kind: 'mcp',
  });
  fs.writeFileSync(path.join(pluginsDir, 'registry.json'), JSON.stringify({ version: 1, plugins: [rec('hung-1'), rec('hung-2')] }, null, 2));

  const probe = path.join(tmp, 'probe.cjs');
  fs.writeFileSync(probe, `
    'use strict';
    const { app } = require('electron');
    app.setPath('userData', ${JSON.stringify(userData)});
    app.on('browser-window-created', (_e, win) => {
      console.log('PROBE:' + JSON.stringify({ ev: 'window-created', ts: Date.now() }));
      win.webContents.once('did-finish-load', () => {
        console.log('PROBE:' + JSON.stringify({ ev: 'did-finish-load', ts: Date.now() }));
        setTimeout(() => app.quit(), 150);
      });
    });
    require(${JSON.stringify(path.join(APP, 'main.cjs'))});
  `);

  try {
    const res = await new Promise((resolve, reject) => {
      const t0 = Date.now();
      const child = spawn(electronExe, [probe, '--user-data-dir=' + userData], {
        cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      });
      let buf = '', windowCreatedMs = null, didFinishLoadMs = null;
      let stderr = '', timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        killTree(child, { signal: 'SIGKILL' });
        child.stdout.destroy();
        child.stderr.destroy();
      }, 15000);
      child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
      child.stdout.on('data', (d) => {
        buf += d.toString();
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line.startsWith('PROBE:')) continue;
          const ev = JSON.parse(line.slice(6));
          if (ev.ev === 'window-created' && windowCreatedMs == null) windowCreatedMs = ev.ts - t0;
          if (ev.ev === 'did-finish-load' && didFinishLoadMs == null) didFinishLoadMs = ev.ts - t0;
        }
      });
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once('close', (code, signal) => {
        clearTimeout(timer);
        if (timedOut || code !== 0) {
          reject(new Error(`Electron ${timedOut ? 'timed out' : `exited with ${signal || code}`}\n${stderr}`));
          return;
        }
        resolve({ windowCreatedMs, didFinishLoadMs });
      });
    });
    assert.ok(res.windowCreatedMs != null && res.windowCreatedMs < 5000, 'windowCreatedMs=' + res.windowCreatedMs);
    assert.ok(res.didFinishLoadMs != null && res.didFinishLoadMs < 10000, 'didFinishLoadMs=' + res.didFinishLoadMs + ' (MCP servers must not block window load for 30s)');
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
});

test('the backend worker reads standard error, so a backend that writes a lot there never stalls, and a panic names itself', { skip: process.platform === 'win32' }, async () => {
  const { Worker } = require('node:worker_threads');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-stderr-'));
  const bin = path.join(dir, 'backend.sh');
  // more than a pipe holds on standard error before the first reply, then a panic and an exit
  fs.writeFileSync(bin, '#!/bin/sh\nhead -c 300000 /dev/zero | tr "\\000" x >&2\necho >&2\nread line\n'
    + 'echo "thread \'tokio-runtime-worker\' panicked at src/x.rs:1:1: boom" >&2\nexit 101\n', { mode: 0o755 });
  const w = new Worker(path.join(APP, 'rust-worker.cjs'), { workerData: { binPath: bin } });
  try {
    const line = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the worker got no answer: the backend stalled on a full pipe')), 8000);
      w.on('message', (m) => { if (m && m.type === 'reply') { clearTimeout(timer); resolve(m.line); } });
      w.postMessage({ type: 'rpc', clientId: 1, line: JSON.stringify({ id: 1, op: 'system.ping' }) + '\n' });
    });
    const reply = JSON.parse(line);
    assert.equal(reply.ok, false);
    assert.match(reply.error, /exited unexpectedly \(code=101.*panicked at src\/x\.rs:1:1: boom/);
  } finally { await w.terminate(); }
});
