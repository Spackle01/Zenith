'use strict';
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const { Worker, MessageChannel, receiveMessageOnPort, isMainThread } = require('worker_threads');
const DEFAULT_SYNC_TIMEOUT_MS = 30_000, EXE = process.platform === 'win32' ? 'zenith-backend.exe' : 'zenith-backend';
const asarUnpacked = (p) => String(p).replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
let worker = null, syncLocalPort = null, asyncSeq = 1, exitHooked = false, childPid = 0;
const pendingAsync = new Map();
// JSON.stringify writes a lone UTF-16 surrogate (text cut in the middle of an emoji) as a \udXXX escape,
// which the backend's JSON parser rejects. Paired surrogates are written raw, so the escape only shows up
// when a lone one is present; only then is the text encoded again with every string made well-formed.
const wellFormed = (k, v) => (typeof v === 'string' && !v.isWellFormed() ? v.toWellFormed() : v);
const encode = (obj) => { const s = JSON.stringify(obj); return s.includes('\\ud') ? JSON.stringify(obj, wellFormed) : s; };
// the request is encoded here and the reply parsed here: the worker passes both on as strings
const lineOf = (id, op, params) => encode({ id, op, params: params || {} }) + '\n';
function findBinary() {
  const rustTarget = path.resolve(__dirname, '..', 'rust', 'target');
  const cands = [
    process.env.ZENITH_BACKEND_BIN,
    process.resourcesPath ? path.join(process.resourcesPath, 'bin', EXE) : '',
    ...['release', 'debug'].flatMap((p) => ['aarch64-pc-windows-gnullvm', 'x86_64-pc-windows-gnullvm', '', 'x86_64-pc-windows-gnu'].map((a) => (a ? path.join(rustTarget, a, p, EXE) : path.join(rustTarget, p, EXE)))),
  ];
  for (const c of cands) { try { if (c && fs.existsSync(c)) return c; } catch {} }
  return '';
}
function resetWorker(err) { for (const [, cb] of pendingAsync) cb.reject(err); pendingAsync.clear(); worker = null; syncLocalPort = null; }
function ensureWorker() {
  if (worker) return worker; if (!isMainThread) return null;
  const binPath = findBinary();
  if (!binPath) throw new Error('zenith-backend binary not found; build rust workspace first.');
  const ch = new MessageChannel();
  syncLocalPort = ch.port1; syncLocalPort.unref(); worker = new Worker(path.join(__dirname, 'rust-worker.cjs'), { workerData: { binPath, syncPort: ch.port2 }, transferList: [ch.port2] });
  worker.on('message', (msg) => {
    if (msg && msg.type === 'pid') { childPid = msg.pid || 0; return; }
    if (!msg || msg.type !== 'reply') return;
    const cb = pendingAsync.get(msg.reqId); if (!cb) return;
    pendingAsync.delete(msg.reqId);
    if (pendingAsync.size === 0 && worker) { try { worker.unref(); } catch {} }
    let resp = null; try { resp = JSON.parse(msg.line); } catch {}
    if (resp && resp.ok) cb.resolve(resp.result); else cb.reject(new Error((resp && resp.error) || 'Rust backend RPC error'));
  }); worker.on('error', resetWorker); worker.on('exit', () => resetWorker(new Error('Rust backend worker terminated'))); worker.unref(); syncLocalPort.unref();
  if (!exitHooked) {
    exitHooked = true; process.on('beforeExit', () => { if (pendingAsync.size === 0 && worker) shutdown(); });
    // app.exit() skips will-quit: stop the backend in order here too (killing it under a live worker can hang Electron's exit), and kill it only if it did not stop
    process.once('exit', () => { if (worker) shutdown(); if (childPid) { try { process.kill(childPid); } catch {} childPid = 0; } });
    try { const el = require('electron'); if (el && el.app && typeof el.app.once === 'function') el.app.once('will-quit', () => shutdown()); } catch {}
  }
  return worker;
}
function callSync(op, params = {}, timeoutMs = DEFAULT_SYNC_TIMEOUT_MS) {
  const w = ensureWorker();
  if (!w || !syncLocalPort) {
    const binPath = findBinary();
    if (!binPath) throw new Error('zenith-backend binary not found.');
    const parsed = JSON.parse(execFileSync(binPath, ['call', op], { input: encode(params || {}), encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 }));
    if (!parsed.ok) throw new Error(parsed.error || `Rust RPC ${op} failed`);
    return parsed.result;
  }
  const clientId = asyncSeq++, sab = new SharedArrayBuffer(4), lock = new Int32Array(sab);
  w.postMessage({ type: 'rpc', line: lineOf(clientId, op, params), sab, clientId });
  if (Atomics.wait(lock, 0, 0, timeoutMs) === 'timed-out') throw new Error(`Rust backend RPC timeout on ${op} (${timeoutMs}ms)`);
  let resp = null, wrapped;
  while ((wrapped = receiveMessageOnPort(syncLocalPort)) !== undefined) { if (wrapped.message && wrapped.message.clientId === clientId) { try { resp = JSON.parse(wrapped.message.line); } catch {} break; } }
  if (!resp || !resp.ok) throw new Error((resp && resp.error) || `Rust RPC ${op} failed`);
  return resp.result;
}
function call(op, params = {}) {
  const w = ensureWorker();
  if (!w) return Promise.resolve(callSync(op, params));
  const clientId = asyncSeq++;
  let line; try { line = lineOf(clientId, op, params); } catch (e) { return Promise.reject(e); }
  try { w.ref(); } catch {}
  return new Promise((resolve, reject) => { pendingAsync.set(clientId, { resolve, reject }); w.postMessage({ type: 'rpc', line, clientId }); });
}
// Starts the worker and its backend process without waiting for them, so the first call does not pay for both.
function prewarm() { try { const w = ensureWorker(); if (w) w.postMessage({ type: 'warm' }); } catch {} }
function shutdown() {
  if (!worker) return;
  try {
    const lock = new Int32Array(new SharedArrayBuffer(4));
    worker.postMessage({ type: 'shutdown', sab: lock.buffer }); if (Atomics.wait(lock, 0, 0, 1500) !== 'timed-out') childPid = 0;
  } catch {}
  try { worker.terminate(); } catch {}
  worker = null; syncLocalPort = null;
}
module.exports = { findBinary, asarUnpacked, isAvailable: () => !!findBinary(), callSync, call, prewarm, shutdown };
