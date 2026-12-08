'use strict';
const { parentPort, workerData } = require('worker_threads');
const { spawn } = require('child_process');
const { binPath, syncPort } = workerData || {};
// Requests arrive as finished NDJSON lines (rust-bridge.cjs encodes them, with the caller's id) and replies
// go back as the backend's raw lines: this thread only reads the id at the front of a reply, so neither side
// clones an object graph across threads, only a string.
let child = null, pending = [], errTail = '';
const inflight = new Map();
const LEAD_ID = /^\{"id":(\d+)[,}]/;
const failLine = (error) => JSON.stringify({ ok: false, error });
function deliver(entry, line) {
  if (entry.sync) {
    if (syncPort) syncPort.postMessage({ clientId: entry.clientId, line });
    const lock = new Int32Array(entry.sab);
    Atomics.store(lock, 0, 1); Atomics.notify(lock, 0, 1);
  } else parentPort.postMessage({ type: 'reply', reqId: entry.clientId, line });
}
function failAll(msg) { const line = failLine(msg); for (const [, e] of inflight) deliver(e, line); inflight.clear(); }
function ensureChild() {
  if (child && !child.killed && child.exitCode === null) return child; pending = []; child = spawn(binPath, ['serve'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  try { parentPort.postMessage({ type: 'pid', pid: child.pid }); } catch {}
  // the backend writes to standard error only when something panics: kept short for the exit message, and read so
  // a full pipe can never stall it
  errTail = ''; child.stderr.setEncoding('utf8'); child.stderr.on('data', (d) => { errTail = (errTail + d).slice(-1500); });
  child.stdout.setEncoding('utf8');
  // a large reply comes in many chunks: they are kept apart until its newline arrives, not rescanned each time
  child.stdout.on('data', (chunk) => {
    let from = 0;
    for (let idx; (idx = chunk.indexOf('\n', from)) !== -1; from = idx + 1) {
      let line = chunk.slice(from, idx);
      if (pending.length) { pending.push(line); line = pending.join(''); pending = []; }
      line = line.trim(); if (!line) continue;
      const m = LEAD_ID.exec(line); let id = m ? Number(m[1]) : null;
      if (id === null) { try { id = JSON.parse(line).id; } catch { continue; } }
      const entry = inflight.get(id);
      if (entry) { inflight.delete(id); deliver(entry, line); }
    }
    if (from < chunk.length) pending.push(chunk.slice(from));
  });
  child.on('error', (err) => { failAll(`Rust backend spawn error: ${err.message}`); child = null; });
  child.on('exit', (code, signal) => { const why = errTail.trim().split('\n').filter((l) => /panicked|error/i.test(l)).slice(-2).join(' | '); failAll(`Rust backend exited unexpectedly (code=${code}, signal=${signal})${why ? ': ' + why.slice(0, 600) : ''}`); child = null; });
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
  if (msg.type === 'warm') { try { ensureChild(); } catch {} return; }
  if (msg.type === 'rpc') {
    const entry = { sync: !!msg.sab, sab: msg.sab, clientId: msg.clientId };
    let proc; try { proc = ensureChild(); } catch (err) { return deliver(entry, failLine(err.message)); }
    inflight.set(msg.clientId, entry);
    try { proc.stdin.write(msg.line); }
    catch (err) { inflight.delete(msg.clientId); deliver(entry, failLine(err.message)); }
  }
});
