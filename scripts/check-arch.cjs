'use strict';
// After `npm run dist`: every program in the unpacked build must run on a 64-bit Intel/AMD PC.
// electron-builder packages whatever Electron it is pointed at; on an ARM laptop that once produced
// an "x64" installer full of ARM64 files that no x64 PC could start. This stops a build like that.
// Zenith.exe and all DLLs must be x64; the small 32-bit helper electron-builder adds (elevate.exe) is fine.
const fs = require('fs');
const path = require('path');

const WANT = 0x8664; // IMAGE_FILE_MACHINE_AMD64
const X86 = 0x14c;   // IMAGE_FILE_MACHINE_I386, runs on x64 Windows
// An explicit build directory lets smoke checks leave historical dist builds untouched.
const root = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..', 'dist', 'win-unpacked');

function machine(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(4096);
    fs.readSync(fd, head, 0, head.length, 0);
    if (head.readUInt16LE(0) !== 0x5a4d) return null; // not a Windows program
    const pe = head.readUInt32LE(0x3c);
    if (pe + 6 > head.length || head.readUInt32LE(pe) !== 0x4550) return null;
    return head.readUInt16LE(pe + 4);
  } finally { fs.closeSync(fd); }
}

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (/\.(exe|dll|node)$/i.test(e.name)) yield p;
  }
}

if (!fs.existsSync(path.join(root, 'Zenith.exe'))) {
  console.error('check-arch: ' + root + '\\Zenith.exe not found (build first).');
  process.exit(1);
}
const wrong = [];
let n = 0;
for (const f of walk(root)) {
  const m = machine(f);
  if (m === null) continue;
  n++;
  const small32 = m === X86 && /^resources\/elevate\.exe$/i.test(path.relative(root, f).replace(/\\/g, '/'));
  if (m !== WANT && !small32) wrong.push(path.relative(root, f) + ' (0x' + m.toString(16).toUpperCase() + ')');
}
if (wrong.length) {
  console.error('check-arch: NOT x64, do not publish this build:\n  ' + wrong.join('\n  '));
  process.exit(1);
}
console.log('check-arch: all ' + n + ' programs in the build are x64.');
