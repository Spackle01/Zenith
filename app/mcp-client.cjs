'use strict';

// One MCP server over stdio: newline-delimited JSON-RPC 2.0, as the MCP spec defines it.
// Nothing here is specific to rea; any server that speaks the protocol can be driven.

const { spawn } = require('node:child_process');
const { killTree } = require('./proctree.cjs');
const fs = require('node:fs');
const path = require('node:path');

const PROTOCOL_VERSION = '2025-06-18';
const MAX_LINE = 4 * 1024 * 1024;
let _clientVersion = '';
const clientVersion = () => (_clientVersion ||= require('../package.json').version);

function cleanupStreams(child) {
  if (!child) return;
  for (const s of [child.stdout, child.stderr, child.stdin]) {
    if (!s) continue;
    try { s.removeAllListeners(); } catch (e) {}
    try { s.destroy(); } catch (e) {}
  }
}

// On Windows a command such as npx or a globally installed program is usually a .cmd shim, which cannot be
// spawned directly (Node refuses .cmd/.bat without a shell). It is run through cmd.exe with every argument
// quoted; an argument cmd.exe cannot carry safely is refused instead of being passed through.
function findOnPath(command, env) {
  const exts = String(env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const dirs = /[\\/]/.test(command) ? [''] : String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  const names = path.extname(command) ? [command] : [...exts.map((e) => command + e), command];
  for (const dir of dirs) {
    for (const name of names) {
      const p = dir ? path.join(dir, name) : path.resolve(name);
      try { if (fs.statSync(p).isFile()) return p; } catch (e) { /* next */ }
    }
  }
  return null;
}
function resolveCommand(command, args, env) {
  if (process.platform !== 'win32') return { command, args, verbatim: false };
  const found = findOnPath(command, env);
  if (!found) return { command, args, verbatim: false };
  if (!/\.(?:cmd|bat)$/i.test(found)) return { command: found, args, verbatim: false };
  const bad = [found, ...args].find((a) => /["%\r\n]/.test(String(a)));
  if (bad !== undefined) throw new Error('"' + command + '" is a .cmd program and an argument has characters (quotes or %) that cannot be passed to it safely.');
  const quoted = [found, ...args].map((a) => '"' + String(a) + '"').join(' ');
  return { command: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', '"' + quoted + '"'], verbatim: true };
}

class McpClient {
  constructor(options) {
    this.name = options.name || 'mcp';
    this.command = options.command;
    this.args = Array.isArray(options.args) ? options.args : [];
    this.env = options.env || {};
    this.cwd = options.cwd;
    this.child = null;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.stderr = '';
    this.closed = false;
    this.serverInfo = null;
    this.protocolVersion = '';
    this.instructions = '';
    this.capabilities = {};
  }

  start(timeoutMs = 30000) {
    if (this.child) return Promise.resolve(this);
    return new Promise((resolve, reject) => {
      // close() while the handshake is in flight must settle this promise, or a quitting app waits on it forever.
      this._startReject = reject;
      const env = { ...process.env, ...this.env };
      let run;
      try { run = resolveCommand(this.command, this.args, env); } catch (e) { reject(new Error('MCP server "' + this.name + '" could not start: ' + e.message)); return; }
      const child = spawn(run.command, run.args, {
        cwd: this.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false, windowsVerbatimArguments: run.verbatim,
      });
      this.child = child;
      const fail = (error) => {
        if (!this.closed) {
          this.closed = true;
          this._startReject = null;
          this.buffer = '';
          this.stderr = '';
          cleanupStreams(child);
          killTree(child);
          this.child = null;
          reject(error);
        }
      };
      child.on('error', (e) => fail(new Error('MCP server "' + this.name + '" could not start: ' + (e && e.code === 'ENOENT'
        ? 'the program "' + this.command + '" was not found on this computer. Install the program that provides it, then turn the plugin off and on again.'
        : e.message))));
      child.on('exit', (code, signal) => {
        const tail = this.stderr ? ': ' + this.stderr.slice(-300) : '';
        const reason = 'MCP server "' + this.name + '" stopped (' + (signal || 'exit ' + code) + ')' + tail;
        for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error(reason)); }
        this.pending.clear();
        this.buffer = '';
        this.stderr = '';
        cleanupStreams(child);
        if (this.child === child) this.child = null;
        if (!this.closed) { this.closed = true; reject(new Error(reason)); }
      });
      child.stdout.on('data', (chunk) => this._data(chunk));
      child.stderr.on('data', (chunk) => { this.stderr = (this.stderr + chunk.toString()).slice(-4000); });
      child.stdin.on('error', () => {});

      this.request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'Zenith', version: clientVersion() },
      }, timeoutMs).then((result) => {
        this._startReject = null;
        this.serverInfo = result && result.serverInfo ? result.serverInfo : null;
        this.protocolVersion = (result && result.protocolVersion) || PROTOCOL_VERSION;
        this.instructions = result && typeof result.instructions === 'string' ? result.instructions : '';
        this.capabilities = (result && result.capabilities) || {};
        this._write({ jsonrpc: '2.0', method: 'notifications/initialized' });
        resolve(this);
      }).catch(fail);
    });
  }

  _data(chunk) {
    this.buffer += chunk.toString();
    if (this.buffer.length > MAX_LINE) {
      this.buffer = '';
      for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('MCP server output exceeded line limit.')); }
      this.pending.clear();
      return;
    }
    let index;
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch (e) { continue; }
      if (message && message.id !== undefined && this.pending.has(message.id)) {
        const entry = this.pending.get(message.id);
        this.pending.delete(message.id);
        clearTimeout(entry.timer);
        if (message.error) entry.reject(new Error(message.error.message || ('MCP error ' + message.error.code)));
        else entry.resolve(message.result);
      }
    }
  }

  _write(message) {
    if (!this.child || this.closed) throw new Error('MCP server "' + this.name + '" is not running.');
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  request(method, params, timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('MCP request "' + method + '" timed out.')); }, Math.max(1000, timeoutMs));
      if (timer.unref) timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      try { this._write({ jsonrpc: '2.0', id, method, params: params || {} }); }
      catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e); }
    });
  }

  async listTools(timeoutMs = 60000) {
    const tools = [];
    let cursor;
    for (let page = 0; page < 50; page++) {
      const result = await this.request('tools/list', cursor ? { cursor } : {}, timeoutMs);
      const batch = result && Array.isArray(result.tools) ? result.tools : [];
      for (const tool of batch) {
        if (tool && typeof tool.name === 'string' && tool.name) tools.push({
          name: tool.name,
          description: typeof tool.description === 'string' ? tool.description : '',
          inputSchema: tool.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema : { type: 'object', properties: {} },
        });
      }
      cursor = result && typeof result.nextCursor === 'string' ? result.nextCursor : '';
      if (!cursor) break;
    }
    return tools;
  }

  callTool(name, args, timeoutMs = 300000) {
    return this.request('tools/call', { name, arguments: args && typeof args === 'object' ? args : {} }, timeoutMs);
  }

  // What the server offers to read (files, records, pages): [{ uri, name, description, mimeType }], all pages.
  async listResources(timeoutMs = 60000) {
    const out = [];
    let cursor;
    for (let page = 0; page < 20; page++) {
      const result = await this.request('resources/list', cursor ? { cursor } : {}, timeoutMs);
      for (const r of (result && Array.isArray(result.resources) ? result.resources : [])) {
        if (r && typeof r.uri === 'string' && r.uri) out.push({ uri: r.uri, name: String(r.name || ''), description: String(r.description || ''), mimeType: String(r.mimeType || '') });
      }
      cursor = result && typeof result.nextCursor === 'string' ? result.nextCursor : '';
      if (!cursor) break;
    }
    return out;
  }
  async listResourceTemplates(timeoutMs = 60000) {
    const result = await this.request('resources/templates/list', {}, timeoutMs);
    return (result && Array.isArray(result.resourceTemplates) ? result.resourceTemplates : [])
      .filter((t) => t && typeof t.uriTemplate === 'string')
      .map((t) => ({ uriTemplate: t.uriTemplate, name: String(t.name || ''), description: String(t.description || '') }));
  }
  // The contents of one resource: [{ uri, mimeType, text }] (a binary blob is named, not carried).
  async readResource(uri, timeoutMs = 120000) {
    const result = await this.request('resources/read', { uri: String(uri) }, timeoutMs);
    return (result && Array.isArray(result.contents) ? result.contents : []).map((c) => ({
      uri: String((c && c.uri) || uri), mimeType: String((c && c.mimeType) || ''),
      text: c && typeof c.text === 'string' ? c.text : c && typeof c.blob === 'string' ? '[binary content, ' + Math.round(c.blob.length * 0.75) + ' bytes, not shown]' : '',
    }));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this._startReject) { const reject = this._startReject; this._startReject = null; try { reject(new Error('MCP server "' + this.name + '" was closed.')); } catch (e) {} }
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('MCP server closed.')); }
    this.pending.clear();
    this.buffer = '';
    this.stderr = '';
    const child = this.child;
    this.child = null;
    cleanupStreams(child);
    killTree(child);
  }
}

/* ---------- a server on the network ---------- */
// An MCP server that is reached by URL. The current transport (Streamable HTTP, spec 2025-03-26 and later) is a POST per message that is
// answered with JSON or with an event stream; the older one (HTTP+SSE, 2024-11-05) is a GET that opens a stream, whose first event names
// the URL to POST to, with every answer coming back on the stream. A server is tried with the current one first and, if it does not
// know it (HTTP 400, 404 or 405 for the first POST), with the older one. Sign-in is by headers (an API key or a bearer token the user
// gave); there is no browser sign-in flow.
const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)$/i;

// The URL of a remote server, or an Error saying what is wrong with it: https, or http for a server on this computer; no sign-in in
// the address (that goes in headers, where it is not shown in a dialog and not logged).
function checkEndpoint(value) {
  let u;
  try { u = new URL(String(value || '').trim()); } catch (e) { throw new Error('The address of the MCP server is not a valid URL.'); }
  if (String(value).length > 2000) throw new Error('The address of the MCP server is too long.');
  if (u.username || u.password) throw new Error('The address must not hold a user name or password: give them as headers.');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOOPBACK.test(u.hostname))) throw new Error('A remote MCP server must be reached over https (http is only for a server on this computer).');
  u.hash = '';
  return u.toString();
}
// Header names and values as they may travel: a token name, one line of text. At most 20.
function checkHeaders(input) {
  const out = {};
  const given = input && typeof input === 'object' && !Array.isArray(input) ? Object.entries(input) : [];
  if (given.length > 20) throw new Error('At most 20 headers.');
  for (const [k, v] of given) {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/.test(k) || typeof v !== 'string' || v.length > 4000 || /[\r\n\u0000]/.test(v)) throw new Error('headers: names like Authorization with one-line text values.');
    out[k] = v;
  }
  return out;
}

// Electron's network stack where there is one (it follows the system proxy, see proxy.cjs), Node's own fetch otherwise (the tests).
function netFetch() {
  try { const e = require('electron'); if (e && e.net && typeof e.net.fetch === 'function') return e.net.fetch.bind(e.net); } catch (e) { /* not in Electron */ }
  return globalThis.fetch;
}

// Events of a text/event-stream body: onEvent(name, data) for each; returning false stops reading.
async function readSse(res, onEvent) {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '', name = 'message', data = [];
  const dispatch = () => {
    const had = data.length > 0, n = name, d = data.join('\n');
    name = 'message'; data = [];
    return had ? onEvent(n, d) !== false : true;
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      if (buf.length > MAX_LINE * 2) throw new Error('MCP server output exceeded line limit.');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (line === '') { if (!dispatch()) return; continue; }
        if (line.startsWith(':')) continue;
        const c = line.indexOf(':');
        const field = c < 0 ? line : line.slice(0, c);
        const text = c < 0 ? '' : line.slice(c + 1).replace(/^ /, '');
        if (field === 'event') name = text; else if (field === 'data') data.push(text);
      }
    }
    dispatch();
  } finally { try { await reader.cancel(); } catch (e) { /* closed already */ } }
}

class HttpMcpClient extends McpClient {
  constructor(options) {
    super({ name: options.name, command: '' });
    this.url = checkEndpoint(options.url);
    this.headers = checkHeaders(options.headers);
    this.fetchImpl = typeof options.fetch === 'function' ? options.fetch : null;
    this.sessionId = '';
    this.postUrl = this.url;
    this.legacy = false;              // true once the older transport is in use: answers come back on a stream
    this.life = new AbortController();
    this.oauth = options.oauth || null;       // { token(), signIn(header) } when the server may ask for a sign-in (mcp-oauth.cjs)
    this.started = false;
  }

  // The request goes out through a plain call (not as a method of this object, which fetch does not accept as `this`).
  _out(url, init) { return (this.fetchImpl || netFetch())(url, init); }
  _headers() {
    const h = { ...this.headers, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': this.protocolVersion || PROTOCOL_VERSION };
    if (this.sessionId) h['Mcp-Session-Id'] = this.sessionId;
    return h;
  }

  async start(timeoutMs = 30000) {
    if (this.started) return this;
    this.started = true;
    const init = { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'Zenith', version: clientVersion() } };
    let result;
    try {
      try { result = await this._initialize(init, timeoutMs); }
      catch (e) {
        if (this.closed || ![400, 404, 405].includes(e && e.status)) throw e;
        await this._startStream(timeoutMs);                                  // the older transport
        result = await this.request('initialize', init, timeoutMs);
      }
      this.serverInfo = result && result.serverInfo ? result.serverInfo : null;
      this.protocolVersion = (result && result.protocolVersion) || PROTOCOL_VERSION;
      this.instructions = result && typeof result.instructions === 'string' ? result.instructions : '';
      this.capabilities = (result && result.capabilities) || {};
      await this._notify({ jsonrpc: '2.0', method: 'notifications/initialized' });
    } catch (e) {
      this.close();
      throw new Error('MCP server "' + this.name + '" could not be reached: ' + ((e && e.message) || String(e)));
    }
    return this;
  }

  async _initialize(params, timeoutMs) {
    const m = await this._post({ jsonrpc: '2.0', id: this.nextId++, method: 'initialize', params }, timeoutMs);
    if (m.error) throw new Error(m.error.message || 'MCP error ' + m.error.code);
    return m.result;
  }

  // One message to the server; the answer to a request is read from this very response (JSON, or an event stream that ends with it).
  async _post(message, timeoutMs) {
    if (this.closed) throw new Error('MCP server "' + this.name + '" is not running.');
    const ctl = new AbortController();
    const abort = () => ctl.abort();
    this.life.signal.addEventListener('abort', abort, { once: true });
    const arm = () => setTimeout(() => { ctl.timedOut = true; ctl.abort(); }, Math.max(1000, timeoutMs));
    let timer = arm();
    try {
      const send = (token) => { const headers = this._headers(); if (token) headers.Authorization = 'Bearer ' + token; return this._out(this.postUrl, { method: 'POST', headers, body: JSON.stringify(message), signal: ctl.signal }); };
      // A sign-in the server asks for (mcp-oauth.cjs): the token we have goes along; a 401 gets one sign-in, outside the time limit of the request, and the request again.
      const own = Object.keys(this.headers).some((k) => k.toLowerCase() === 'authorization');
      const oauth = this.oauth && !own ? this.oauth : null;
      let res = await send(oauth ? await oauth.token() : null);
      if (res.status === 401 && oauth) {
        const header = res.headers.get('www-authenticate');
        await res.text().catch(() => '');
        clearTimeout(timer);
        const token = await oauth.signIn(header);
        timer = arm();
        res = await send(token);
      }
      const sid = res.headers.get('mcp-session-id');
      if (sid) this.sessionId = sid;
      if (!res.ok) {
        const text = String(await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
        throw Object.assign(new Error('HTTP ' + res.status + (text ? ': ' + text : '')), { status: res.status });
      }
      if (message.id === undefined) { await res.text().catch(() => ''); return null; }
      const type = String(res.headers.get('content-type') || '');
      const mine = (m) => m && typeof m === 'object' && m.id === message.id && (m.result !== undefined || m.error !== undefined);
      let found = null;
      if (/text\/event-stream/i.test(type)) {
        await readSse(res, (name, data) => {
          let m; try { m = JSON.parse(data); } catch (e) { return true; }
          for (const x of Array.isArray(m) ? m : [m]) if (mine(x)) { found = x; return false; }
          return true;
        });
      } else {
        let m; try { m = await res.json(); } catch (e) { throw new Error('The server answered with something that is not JSON.'); }
        found = (Array.isArray(m) ? m : [m]).find(mine) || null;
      }
      if (!found) throw new Error('The server did not answer "' + (message.method || 'the request') + '".');
      return found;
    } catch (e) {
      // An abort that the timer caused (while connecting, or while an answer streamed) says what it was.
      if (ctl.timedOut && !this.closed) throw new Error('MCP request "' + (message.method || '') + '" timed out.');
      throw e;
    } finally {
      clearTimeout(timer);
      this.life.signal.removeEventListener('abort', abort);
    }
  }

  async _notify(message) {
    if (this.legacy) await this._postLegacy(message, 30000);
    else await this._post(message, 30000);
  }

  request(method, params, timeoutMs = 60000) {
    if (this.legacy) return this._legacyRequest(method, params, timeoutMs);
    const send = () => this._post({ jsonrpc: '2.0', id: this.nextId++, method, params: params || {} }, timeoutMs);
    return send().catch(async (e) => {
      // The server forgot the session (it restarted, or it expired): start a new one, once, and ask again.
      if (!(e && e.status === 404 && this.sessionId && method !== 'initialize' && !this.closed)) throw e;
      this.sessionId = '';
      await this._initialize({ protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'Zenith', version: clientVersion() } }, timeoutMs);
      await this._post({ jsonrpc: '2.0', method: 'notifications/initialized' }, timeoutMs);
      return send();
    }).then((m) => {
      if (m.error) throw new Error(m.error.message || 'MCP error ' + m.error.code);
      return m.result;
    });
  }

  /* the older transport: a stream for answers, a POST address for questions */
  async _startStream(timeoutMs) {
    this.legacy = true;
    const res = await this._out(this.url, { method: 'GET', headers: { ...this.headers, Accept: 'text/event-stream' }, signal: this.life.signal });
    if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { status: res.status });
    let got, bad;
    const endpoint = new Promise((resolve, reject) => { got = resolve; bad = reject; });
    readSse(res, (name, data) => {
      if (name === 'endpoint') {
        let u; try { u = new URL(data.trim(), this.url); } catch (e) { bad(new Error('The server named an address that is not a URL.')); return false; }
        // Questions are only ever sent to the server that was asked to open the stream.
        if (u.origin !== new URL(this.url).origin) { bad(new Error('The server named an address on another host.')); return false; }
        got(u.toString());
        return true;
      }
      let m; try { m = JSON.parse(data); } catch (e) { return true; }
      if (m && m.id !== undefined && this.pending.has(m.id)) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        clearTimeout(p.timer);
        if (m.error) p.reject(new Error(m.error.message || 'MCP error ' + m.error.code)); else p.resolve(m.result);
      }
      return true;
    }).catch((e) => bad(e)).then(() => {
      bad(new Error('The server closed its stream.'));
      for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('MCP server "' + this.name + '" closed its stream.')); }
      this.pending.clear();
    });
    const timer = setTimeout(() => bad(new Error('The server did not name an address to send to.')), Math.max(1000, timeoutMs));
    try { this.postUrl = await endpoint; } finally { clearTimeout(timer); }
  }
  async _postLegacy(message, timeoutMs) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), Math.max(1000, timeoutMs));
    try {
      const res = await this._out(this.postUrl, { method: 'POST', headers: this._headers(), body: JSON.stringify(message), signal: AbortSignal.any([ctl.signal, this.life.signal]) });
      if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { status: res.status });
      await res.text().catch(() => '');
    } finally { clearTimeout(timer); }
  }
  _legacyRequest(method, params, timeoutMs) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('MCP request "' + method + '" timed out.')); }, Math.max(1000, timeoutMs));
      if (timer.unref) timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      this._postLegacy({ jsonrpc: '2.0', id, method, params: params || {} }, timeoutMs).catch((e) => { clearTimeout(timer); this.pending.delete(id); reject(e); });
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('MCP server closed.')); }
    this.pending.clear();
    // A server that gave out a session is told it is over (best effort; the answer does not matter).
    if (this.sessionId && !this.legacy) {
      try { this._out(this.postUrl, { method: 'DELETE', headers: { ...this.headers, 'Mcp-Session-Id': this.sessionId, 'MCP-Protocol-Version': this.protocolVersion || PROTOCOL_VERSION }, signal: AbortSignal.timeout(3000) }).catch(() => {}); } catch (e) { /* nothing to tell */ }
    }
    this.life.abort();
  }
}

module.exports = { McpClient, HttpMcpClient, resolveCommand, checkEndpoint, checkHeaders };
