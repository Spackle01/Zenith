'use strict';
/**
 * Open CoDesign Exporters (zero external npm dependencies):
 * - HTML (standalone document with inlined local assets as data URIs)
 * - PDF  (Electron native printToPDF)
 * - PNG  (Electron native capturePage)
 * - ZIP  (pure-Node RFC-1951 DEFLATE ZIP builder: index.html + README.md + manifest.json + DESIGN.md + source/* + assets/*)
 * - Markdown (DESIGN.md or formatted artifact source)
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const runtime = require('./runtime.cjs');
const previewEngine = require('./preview-engine.cjs');
const workspace = require('./workspace.cjs');

const MIME_MAP = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.css': 'text/css',
  '.json': 'application/json',
};

function mimeFor(filePath) {
  return MIME_MAP[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function isLocalRef(raw) {
  const s = String(raw || '').trim();
  if (!s || s.startsWith('#') || s.startsWith('data:') || s.startsWith('blob:') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) {
    return false;
  }
  return true;
}

function collectAndInlineLocalAssets(source, sourceAbs, workspaceRoot) {
  const assets = [];
  const seen = new Map();
  const baseDir = path.dirname(sourceAbs);

  const resolveLocal = (rawRef) => {
    if (!isLocalRef(rawRef)) return null;
    const cleanRef = rawRef.split(/[?#]/)[0];
    const abs = path.resolve(baseDir, cleanRef);
    const rel = path.relative(path.resolve(workspaceRoot), abs).replace(/\\/g, '/');
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return null;
    if (fs.statSync(abs).size > 8 * 1024 * 1024) return null;
    return { abs, rel };
  };

  const replaceRef = (rawRef, mode) => {
    const loc = resolveLocal(rawRef);
    if (!loc) return null;
    if (mode === 'inline') {
      const buf = fs.readFileSync(loc.abs);
      return `data:${mimeFor(loc.abs)};base64,${buf.toString('base64')}`;
    }
    const zipPath = `assets/${loc.rel}`;
    if (!seen.has(zipPath)) {
      seen.set(zipPath, true);
      assets.push({ path: zipPath, content: fs.readFileSync(loc.abs) });
    }
    return zipPath;
  };

  const rewrite = (mode) => String(source || '')
    .replace(/\b(src|href)\s*=\s*(["'])([^"']+)\2/gi, (m, attr, q, val) => {
      const next = replaceRef(val, mode);
      return next ? `${attr}=${q}${next}${q}` : m;
    })
    .replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (m, q, val) => {
      const next = replaceRef(val, mode);
      return next ? `url(${q}${next}${q})` : m;
    });

  return {
    inlinedSource: rewrite('inline'),
    zipRewrittenSource: rewrite('zip'),
    collectedAssets: assets,
  };
}

// Pure-Node RFC-1951 ZIP writer (CRC32 + local headers + central directory + EOCD)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const ent of entries) {
    const nameBuf = Buffer.from(String(ent.path).replace(/\\/g, '/').replace(/^\/+/, ''), 'utf8');
    const rawBuf = Buffer.isBuffer(ent.content) ? ent.content : Buffer.from(String(ent.content), 'utf8');
    const crc = crc32(rawBuf);
    const deflated = zlib.deflateRawSync(rawBuf);
    const useDeflate = deflated.length < rawBuf.length;
    const dataBuf = useDeflate ? deflated : rawBuf;
    const method = useDeflate ? 8 : 0;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(dataBuf.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, dataBuf);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(dataBuf.length, 20);
    ch.writeUInt32LE(rawBuf.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + dataBuf.length;
  }
  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

async function exportArtifact({ workspaceRoot, relPath, format, destinationPath, viewport }) {
  const fmt = String(format || 'html').toLowerCase();
  const loc = workspace.safeInside(workspaceRoot, relPath);
  if (!loc || !fs.existsSync(loc.abs)) return { ok: false, error: `Artifact not found: ${relPath}` };
  const source = fs.readFileSync(loc.abs, 'utf8');
  fs.mkdirSync(path.dirname(destinationPath), { recursive: true });

  if (fmt === 'html') {
    const { inlinedSource } = collectAndInlineLocalAssets(source, loc.abs, workspaceRoot);
    const html = `<!-- Exported by Zenith Design Studio (Open CoDesign Engine) -->\n${runtime.buildStandaloneDocument(inlinedSource, { path: loc.rel })}`;
    fs.writeFileSync(destinationPath, html, 'utf8');
    return { ok: true, format: 'html', path: destinationPath, bytes: fs.statSync(destinationPath).size };
  }

  if (fmt === 'pdf') {
    const r = await previewEngine.renderArtifactPdf({ workspaceRoot, relPath: loc.rel });
    if (!r.ok) return r;
    fs.writeFileSync(destinationPath, r.buffer);
    return { ok: true, format: 'pdf', path: destinationPath, bytes: r.buffer.length };
  }

  if (fmt === 'png') {
    const r = await previewEngine.captureArtifactPng({ workspaceRoot, relPath: loc.rel, viewport });
    if (!r.ok) return r;
    fs.writeFileSync(destinationPath, r.buffer);
    return { ok: true, format: 'png', path: destinationPath, bytes: r.buffer.length };
  }

  if (fmt === 'markdown' || fmt === 'md') {
    const dPath = path.join(workspaceRoot, 'DESIGN.md');
    const md = /\.md$/i.test(loc.rel)
      ? source
      : (fs.existsSync(dPath) ? fs.readFileSync(dPath, 'utf8') + '\n\n---\n\n' : '') +
        `# ${path.basename(loc.rel)}\n\n\`\`\`${path.extname(loc.rel).slice(1) || 'jsx'}\n${source}\n\`\`\`\n`;
    fs.writeFileSync(destinationPath, md, 'utf8');
    return { ok: true, format: 'markdown', path: destinationPath, bytes: fs.statSync(destinationPath).size };
  }

  if (fmt === 'zip') {
    const { zipRewrittenSource, collectedAssets } = collectAndInlineLocalAssets(source, loc.abs, workspaceRoot);
    const indexHtml = runtime.buildStandaloneDocument(zipRewrittenSource, { path: loc.rel });
    const generatedAt = new Date().toISOString();
    const entries = [
      { path: 'index.html', content: indexHtml },
      { path: `source/${loc.rel}`, content: source },
      ...collectedAssets,
    ];
    const dPath = path.join(workspaceRoot, 'DESIGN.md');
    if (fs.existsSync(dPath)) entries.push({ path: 'DESIGN.md', content: fs.readFileSync(dPath, 'utf8') });
    const fileNames = [...new Set([...entries.map((e) => e.path), 'manifest.json', 'README.md'])].sort();
    entries.push({
      path: 'manifest.json',
      content: JSON.stringify({ schemaVersion: 1, generator: 'zenith-open-codesign', generatedAt, sourcePath: loc.rel, files: fileNames }, null, 2) + '\n',
    });
    entries.push({
      path: 'README.md',
      content: `# Zenith Design Studio Export\n\n- Generated: ${generatedAt}\n- Entry: \`index.html\` (open directly in any browser)\n- Editable source: \`source/${loc.rel}\`\n`,
    });
    const zipBuf = buildZipBuffer(entries);
    fs.writeFileSync(destinationPath, zipBuf);
    return { ok: true, format: 'zip', path: destinationPath, bytes: zipBuf.length, files: fileNames.length };
  }

  return { ok: false, error: `Unsupported export format: ${fmt}` };
}

module.exports = { exportArtifact, buildZipBuffer };
