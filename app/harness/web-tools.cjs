'use strict';
const fs = require('node:fs'), path = require('node:path'), rust = require('../rust-bridge.cjs');
const TIMEOUT = 20000, MAX_TEXT_BYTES = 3 * 1024 * 1024, MAX_FILE_BYTES = 12 * 1024 * 1024, TEXT_DEFAULT = 12000;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36', APP_UA = 'ZenithDesktop/0.1 (desktop agent app)';
const defs = rust.callSync('tools.defs.get', { group: 'web' });
// pages and result lists are parsed off the main thread: a fetched page is up to megabytes of HTML
const parseDuck = (html) => rust.call('tools.web.parse_duck', { html: String(html || '') });
const parseBing = (html) => rust.call('tools.web.parse_bing', { html: String(html || '') });
const parseWikimedia = (raw, limit) => rust.call('tools.web.parse_wikimedia', { raw: String(raw || ''), limit });
const rewriteGitHubBlob = (u) => rust.callSync('tools.web.rewrite_github_blob', { url: typeof u === 'string' ? u : (u && u.href) || '' });
const compactGitHubJson = (u, raw) => rust.callSync('tools.web.compact_github_json', { url: typeof u === 'string' ? u : (u && u.href) || '', raw: String(raw || '') });
const htmlToText = (html) => rust.callSync('tools.web.html_to_text', { html: String(html || '') });
function publicUrl(raw) {
  let u; try { u = new URL(String(raw || '').trim()); } catch { return { error: 'Not a valid address.' }; }
  const chk = rust.callSync('tools.web.validate_public_url', { url: String(raw || '').trim() });
  return chk && chk.ok ? { url: u } : { error: (chk && chk.error) || 'Invalid URL.' };
}
// Fetched page bodies, shared by every agent: reading a long page in parts (offset) fetched all of it again for
// each part, and teammates often read the same docs. A later part may come from a copy up to 10 minutes old; the
// start of a page only from one under 90 s, so a check after a deploy sees the new page.
const pages = new Map(), PAGE_KEEP = 10 * 60000, PAGE_FRESH = 90000, PAGE_BYTES = 16 * 1024 * 1024;
function pageFromCache(key, offset) {
  const hit = pages.get(key);
  if (!hit || Date.now() - hit.at > (offset > 0 ? PAGE_KEEP : PAGE_FRESH)) return null;
  pages.delete(key); pages.set(key, hit); return hit.res;
}
function pageToCache(key, res) {
  pages.delete(key); pages.set(key, { at: Date.now(), res });
  let total = 0; for (const v of pages.values()) total += v.res.buf.length;
  for (const [k, v] of pages) { if (total <= PAGE_BYTES || pages.size <= 1) break; total -= v.res.buf.length; pages.delete(k); }
}
// The same search from several agents of a team (or again in a later round) is answered from memory for ten minutes,
// and DuckDuckGo, which turns automated queries away in bursts, is asked second for ten minutes after it found
// nothing that Bing then found, instead of costing every search a round trip first.
const searches = new Map(), SEARCH_KEEP = 10 * 60000; let duckOffUntil = 0;
function createWebTools(options) {
  const o = options || {}, getRoot = typeof o.getRoot === 'function' ? o.getRoot : () => null, approve = typeof o.approve === 'function' ? o.approve : async () => true;
  const doFetch = (url, init) => { let f = null; try { f = require('electron').net.fetch; } catch {} return (f || fetch)(url, init); };
  async function get(url, { ua, signal, accept, maxBytes }) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), TIMEOUT), onAbort = () => ctl.abort();
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await doFetch(url, { headers: { 'User-Agent': ua || BROWSER_UA, Accept: accept || 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.8' }, redirect: 'follow', signal: ctl.signal });
      const type = String(res.headers.get('content-type') || '').toLowerCase(), declared = Number(res.headers.get('content-length')) || 0;
      if (declared > maxBytes) return { status: res.status, type, tooBig: declared, url: res.url || url };
      const buf = Buffer.from(await res.arrayBuffer());
      return buf.length > maxBytes ? { status: res.status, type, tooBig: buf.length, url: res.url || url } : { status: res.status, ok: res.ok, type, buf, url: res.url || url };
    } catch { return signal && signal.aborted ? { error: 'Stopped.' } : { error: ctl.signal.aborted ? 'The site did not answer within ' + TIMEOUT / 1000 + ' s.' : 'The site could not be reached.' }; }
    finally { clearTimeout(t); if (signal) signal.removeEventListener('abort', onAbort); }
  }
  const allowed = async (agent, what, signal) => (!(signal && signal.aborted) && Boolean(await approve(agent, { command: what, description: 'Web access' }).catch(() => false)));
  async function webSearch(agent, a, signal) {
    const q = typeof a.query === 'string' ? a.query.trim().slice(0, 300) : '';
    if (!q) return { error: 'query is required.' }; if (!(await allowed(agent, 'web_search ' + q, signal))) return { error: 'The user denied this web search.' };
    const limit = Math.min(15, Math.max(1, Number(a.limit) || 8)), key = q.toLowerCase() + '|' + limit, kept = searches.get(key);
    if (kept && Date.now() - kept.at < SEARCH_KEEP) return kept.out;
    const engines = [['duck', 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(q), parseDuck], ['bing', 'https://www.bing.com/search?q=' + encodeURIComponent(q), parseBing]];
    if (Date.now() < duckOffUntil) engines.reverse();
    let hits = [];
    for (const [name, url, fn] of engines) {
      const r = await get(url, { signal, maxBytes: MAX_TEXT_BYTES }); if (r.error === 'Stopped.') return r;
      if (r.buf && r.status === 200) hits = await fn(r.buf.toString('utf8')).catch(() => []);
      if (hits.length) { if (name === 'bing' && engines[0][0] === 'duck') duckOffUntil = Date.now() + SEARCH_KEEP; else if (name === 'duck') duckOffUntil = 0; break; }
    }
    const out = await rust.call('tools.web.format_search', { query: q, hits, limit });
    if (hits.length) { searches.delete(key); searches.set(key, { at: Date.now(), out }); if (searches.size > 200) searches.delete(searches.keys().next().value); }
    return out;
  }
  async function webFetch(agent, a, signal) {
    const p = publicUrl(a.url); if (p.error) return p;
    const saveAs = typeof a.save_as === 'string' && a.save_as.trim() ? a.save_as.trim() : ''; let dest = null;
    if (saveAs) {
      const root = getRoot(); if (!root) return { error: 'No workspace folder is open.' };
      dest = path.resolve(root, saveAs); const r = path.resolve(root), fold = process.platform === 'win32';
      if (!(fold ? dest.toLowerCase() : dest).startsWith((fold ? r.toLowerCase() : r) + path.sep)) return { error: 'save_as must be a path inside the workspace.' };
    }
    if (!(await allowed(agent, 'web_fetch ' + p.url.href, signal))) return { error: 'The user denied this web request.' };
    const rawBlobUrl = !dest ? rewriteGitHubBlob(p.url) : null, targetUrl = rawBlobUrl || p.url.href, targetHost = new URL(targetUrl).hostname.toLowerCase();
    const isGhApi = targetHost === 'api.github.com', ua = isGhApi || /wiki(pedia|media)\.org$/.test(targetHost) ? APP_UA : BROWSER_UA;
    const offset = Math.max(0, Number(a.offset) || 0), cached = dest ? null : pageFromCache(targetUrl, offset);
    let res = cached || await get(targetUrl, { signal, maxBytes: dest ? MAX_FILE_BYTES : MAX_TEXT_BYTES, accept: isGhApi ? 'application/vnd.github+json' : dest ? '*/*' : undefined, ua });
    if (!cached && rawBlobUrl && (res.error || !res.ok)) res = await get(p.url.href, { signal, maxBytes: MAX_TEXT_BYTES, ua: BROWSER_UA });
    if (res.error) return res;
    if (!dest && !cached && res.ok && res.buf) pageToCache(targetUrl, res); if (res.tooBig) return { error: 'The file is too large (' + Math.round(res.tooBig / 1024 / 1024) + ' MB).' };
    if (!res.ok) return { error: isGhApi && res.status === 403 ? 'GitHub API rate limit or access block (403). Use web_search ("site:github.com SKILL.md ...") or fetch raw.githubusercontent.com directly.' : 'The site answered ' + res.status + '.' };
    if (dest) {
      if (/text\/html/.test(res.type) && !/\.html?$/i.test(dest)) return { error: 'That address is a web page, not a file (' + res.type + '). Use the direct address of the file.' };
      fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, res.buf); require('../workspace-map.cjs').forget();
      return 'Saved ' + saveAs.replace(/\\/g, '/') + ' (' + Math.max(1, Math.round(res.buf.length / 1024)) + ' KB, ' + (res.type.split(';')[0] || 'unknown type') + ').';
    }
    return rust.call('tools.web.format_fetch_page', { reqUrl: p.url.href, finalUrl: res.url, contentType: res.type, raw: res.buf.toString('utf8'), maxChars: Number(a.max_chars) || TEXT_DEFAULT, offset });
  }
  async function imageSearch(agent, a, signal) {
    const q = typeof a.query === 'string' ? a.query.trim().slice(0, 200) : '';
    if (!q) return { error: 'query is required.' }; if (!(await allowed(agent, 'image_search ' + q, signal))) return { error: 'The user denied this web search.' };
    const limit = Math.min(12, Math.max(1, Number(a.limit) || 6));
    const res = await get('https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=' + (limit * 2) + '&gsrsearch=' + encodeURIComponent(q + ' filetype:bitmap') + '&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1600', { signal, ua: APP_UA, accept: 'application/json', maxBytes: MAX_TEXT_BYTES });
    return res.error ? res : rust.call('tools.web.format_image', { query: q, items: await parseWikimedia(res.buf.toString('utf8'), limit) });
  }
  return {
    defs, rewriteGitHubBlob, compactGitHubJson,
    call: async (agent, name, args, signal) => {
      const a = args && typeof args === 'object' ? args : {};
      try {
        if (name === 'web_search') return await webSearch(agent, a, signal);
        if (name === 'web_fetch') return await webFetch(agent, a, signal);
        if (name === 'image_search') return await imageSearch(agent, a, signal);
        return { error: 'Unknown tool: ' + name };
      } catch (e) { return { error: 'The web request failed: ' + ((e && e.message) || e) }; }
    },
  };
}
module.exports = { createWebTools, htmlToText };
