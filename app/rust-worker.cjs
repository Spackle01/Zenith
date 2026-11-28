'use strict';
const { parentPort, workerData } = require('worker_threads');
const { spawn } = require('child_process');
const { binPath, syncPort } = workerData || {};
let child = null, buf = '', nextId = 1;
const inflight = new Map();
// JSON.stringify writes a lone UTF-16 surrogate (text cut in the middle of an emoji) as a \udXXX escape,
// which the backend's JSON parser rejects. Paired surrogates are written raw, so the escape only shows up
// when a lone one is present; only then is the request encoded again with every string made well-formed.
const wellFormed = (k, v) => (typeof v === 'string' && !v.isWellFormed() ? v.toWellFormed() : v);
const encode = (obj) => { const s = JSON.stringify(obj); return s.includes('\\ud') ? JSON.stringify(obj, wellFormed) : s; };
function deliver(entry, resp) {
  if (entry.sync) {
    if (syncPort) syncPort.postMessage({ clientId: entry.clientId, resp });
    const lock = new Int32Array(entry.sab);
    Atomics.store(lock, 0, 1); Atomics.notify(lock, 0, 1);
  } else parentPort.postMessage({ type: 'reply', reqId: entry.clientId, resp });
}
function failAll(msg) { for (const [, e] of inflight) deliver(e, { ok: false, error: msg }); inflight.clear(); }
function ensureChild() {
  if (child && !child.killed && child.exitCode === null) return child; buf = ''; child = spawn(binPath, ['serve'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  try { parentPort.postMessage({ type: 'pid', pid: child.pid }); } catch {}
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    for (let idx; (idx = buf.indexOf('\n')) !== -1;) {
      const line = buf.slice(0, idx).trim(); buf = buf.slice(idx + 1);
      if (!line) continue;
      let resp; try { resp = JSON.parse(line); } catch { continue; }
      const entry = inflight.get(resp.id);
      if (entry) { inflight.delete(resp.id); deliver(entry, resp); }
    }
  });
  child.on('error', (err) => { failAll(`Rust backend spawn error: ${err.message}`); child = null; });
  child.on('exit', (code, signal) => { failAll(`Rust backend exited unexpectedly (code=${code}, signal=${signal})`); child = null; });
  child.stdin.on('error', () => {}); return child;
}
parentPort.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'shutdown') {
    const proc = child;
    let timer;
    const finish = () => {
      clearTimeout(timer);
      if (msg.sab) { const lock = new Int32Array(msg.sab); Atomics.store(lock, 0, 1); Atomics.notify(lock, 0, 1); }
    };
    if (!proc || proc.killed || proc.exitCode !== null) { finish(); return; }
    proc.once('exit', finish); proc.once('error', finish); timer = setTimeout(() => { try { proc.kill(); } catch {} finish(); }, 1200);
    try { proc.stdin.end(); } catch { finish(); }
    return;
  }
  if (msg.type === 'rpc') {
    let proc; try { proc = ensureChild(); } catch (err) { return deliver({ sync: !!msg.sab, sab: msg.sab, clientId: msg.clientId }, { ok: false, error: err.message }); }
    const id = nextId++; inflight.set(id, { sync: !!msg.sab, sab: msg.sab, clientId: msg.clientId });
    try { proc.stdin.write(encode({ id, op: msg.op, params: msg.params || {} }) + '\n'); }
    catch (err) { inflight.delete(id); deliver({ sync: !!msg.sab, sab: msg.sab, clientId: msg.clientId }, { ok: false, error: err.message }); }
  }
});
