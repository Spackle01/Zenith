'use strict';

// Builds `zenith-ui-wasm` (`wasm32-unknown-unknown --release`), embeds the compact binary cleanly
// into `app/renderer/dom.js` (`ZWASM` + `ZDOM` + `mountPage`), so it works in all Electron HTML
// pages (CSP `'wasm-unsafe-eval'`), Node `require()`, and isolated `vm` test contexts.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const RUST = path.join(ROOT, 'rust');
const TARGET_DIR = path.resolve(RUST, process.env.CARGO_TARGET_DIR || 'target');
const WASM_PATH = path.join(TARGET_DIR, 'wasm32-unknown-unknown', 'release', 'zenith_ui_wasm.wasm');
const OUT_JS = path.join(ROOT, 'app', 'renderer', 'dom.js');
const OLD_WASM_JS = path.join(ROOT, 'app', 'renderer', 'zenith-wasm.js');

const cargoEnv = { ...process.env };
const cargoBin = path.join(process.env.USERPROFILE || process.env.HOME || '', '.cargo', 'bin');
if (fs.existsSync(cargoBin)) cargoEnv.PATH = cargoBin + path.delimiter + (cargoEnv.PATH || '');

execFileSync(
  'cargo',
  ['build', '--release', '--locked', '--target', 'wasm32-unknown-unknown', '--package', 'zenith-ui-wasm'],
  { cwd: RUST, env: cargoEnv, stdio: 'inherit' },
);

const wasmBytes = fs.readFileSync(WASM_PATH);
const b64 = wasmBytes.toString('base64');

const runtimeJs = `/* Generated from rust/crates/zenith-ui-wasm + ZDOM helpers */
(function (root, factory) {
  var built = factory();
  root.ZWASM = root.ZWASM || built.wasm;
  root.ZDOM = root.ZDOM || built.dom;
  if (typeof window !== 'undefined') {
    window.ZWASM = root.ZWASM;
    window.ZDOM = root.ZDOM;
  }
  if (typeof module === 'object' && module.exports) module.exports = built.wasm;
  if (typeof document !== 'undefined' && document.currentScript) {
    var page = document.currentScript.getAttribute('data-page');
    if (page) root.ZWASM.mountPage(page);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var B64 = ${JSON.stringify(b64)};
  function b64Bytes(s) {
    var T = new Int16Array(128).fill(-1);
    var A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    for (var i = 0; i < 64; i++) T[A.charCodeAt(i)] = i;
    var n = s.length, pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
    var out = new Uint8Array(((n * 3) >> 2) - pad), p = 0;
    for (var i = 0; i < n; i += 4) {
      var c0 = T[s.charCodeAt(i)], c1 = T[s.charCodeAt(i + 1)], c2 = T[s.charCodeAt(i + 2)], c3 = T[s.charCodeAt(i + 3)];
      var v = (c0 << 18) | (c1 << 12) | ((c2 > 0 ? c2 : 0) << 6) | (c3 > 0 ? c3 : 0);
      out[p++] = (v >> 16) & 255;
      if (p < out.length) out[p++] = (v >> 8) & 255;
      if (p < out.length) out[p++] = v & 255;
    }
    return out;
  }
  function utf8Encode(str) {
    var out = [], len = str.length;
    for (var i = 0; i < len; i++) {
      var c = str.charCodeAt(i);
      if (c < 128) out.push(c);
      else if (c < 2048) out.push(192 | (c >> 6), 128 | (c & 63));
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < len) {
        var c2 = str.charCodeAt(++i);
        var cp = 65536 + (((c & 1023) << 10) | (c2 & 1023));
        out.push(240 | (cp >> 18), 128 | ((cp >> 12) & 63), 128 | ((cp >> 6) & 63), 128 | (cp & 63));
      } else out.push(224 | (c >> 12), 128 | ((c >> 6) & 63), 128 | (c & 63));
    }
    return new Uint8Array(out);
  }
  function utf8Decode(bytes) {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(bytes);
    var out = '', i = 0, n = bytes.length;
    while (i < n) {
      var b = bytes[i++];
      if (b < 128) out += String.fromCharCode(b);
      else if (b < 224) out += String.fromCharCode(((b & 31) << 6) | (bytes[i++] & 63));
      else if (b < 240) out += String.fromCharCode(((b & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63));
      else {
        var cp = ((b & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
        cp -= 65536;
        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023));
      }
    }
    return out;
  }
  var mod = new WebAssembly.Module(b64Bytes(B64));
  var inst = new WebAssembly.Instance(mod, {});
  var ex = inst.exports;
  function writeBuf(bytes) {
    var ptr = ex.zui_alloc(bytes.length || 1);
    if (bytes.length) new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
    return ptr;
  }
  function call(op, params) {
    var opB = utf8Encode(op), argB = utf8Encode(JSON.stringify(params === undefined ? {} : params));
    var opP = writeBuf(opB), argP = writeBuf(argB);
    var rc;
    try { rc = ex.zui_call(opP, opB.length, argP, argB.length); }
    finally { ex.zui_free(opP, opB.length || 1); ex.zui_free(argP, argB.length || 1); }
    var rPtr = ex.zui_result_ptr(), rLen = ex.zui_result_len();
    var text = utf8Decode(new Uint8Array(ex.memory.buffer, rPtr, rLen));
    if (rc !== 0) throw new Error(text);
    return JSON.parse(text);
  }
  function mountPage(page) {
    if (typeof document === 'undefined') return;
    if (!document.getElementById('zcss')) {
      var st = document.createElement('style');
      st.id = 'zcss';
      st.textContent = call('ui.css.page', { page: page });
      (document.head || document.documentElement).appendChild(st);
    }
    var html = call('ui.html.body', { page: page });
    if (html && document.body) document.body.insertAdjacentHTML('afterbegin', html);
    if (page === 'browser-newtab') {
      var sp = new URLSearchParams(location.search), th = sp.get('theme');
      if (th === 'dark' || th === 'light') document.documentElement.setAttribute('data-theme', th);
      var f = document.getElementById('f'), q = document.getElementById('q');
      if (f && q) f.addEventListener('submit', function (e) {
        e.preventDefault();
        var s = String(q.value || '').trim();
        if (!s) return;
        var u = /^[a-zA-Z][a-zA-Z0-9+.-]*:\\/\\//.test(s) ? s
          : /^(localhost|127\\.0\\.0\\.1|\\[::1\\])(:\\d+)?(\\/.*)?$/i.test(s) ? 'http://' + s
          : (!/\\s/.test(s) && /\\.[a-z]{2,}(\\/|$)/i.test(s)) ? 'https://' + s
          : 'https://www.google.com/search?q=' + encodeURIComponent(s);
        location.href = u;
      });
    }
  }
  var SVG = 'http://www.w3.org/2000/svg';
  var dom = {
    el: function (tag, cls, text) {
      var n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text !== undefined && text !== null) n.textContent = text;
      return n;
    },
    svg: function (tag, attrs) {
      var n = document.createElementNS(SVG, tag);
      if (attrs) for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) n.setAttribute(k, String(attrs[k]));
      return n;
    },
    fileUrl: function (p) {
      var s = String(p || '');
      return s ? 'zenith://local/?p=' + encodeURIComponent(s) : '';
    },
    readJson: function (k, fb) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? fb : v; } catch (e) { return fb; } },
    writeJson: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };
  return { wasm: { call: call, mountPage: mountPage, decode: b64Bytes, bytes: function () { return (B64.length * 3) >> 2; } }, dom: dom };
});
`;

fs.writeFileSync(OUT_JS, runtimeJs);
try { fs.unlinkSync(OLD_WASM_JS); } catch (e) {}
console.log('Wrote ' + OUT_JS + ' (' + Math.round(wasmBytes.length / 1024) + ' KB raw WASM)');
