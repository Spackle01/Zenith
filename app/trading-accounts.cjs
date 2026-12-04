'use strict';
// Trading accounts (Settings -> Model Providers -> Trading accounts). Paper only for now: Alpaca paper.
// The key ID and secret are typed by the user in Settings, checked against Alpaca's paper account endpoint,
// and stored encrypted with Electron safeStorage, like the model provider keys. They never go back to a renderer:
// `list()` reports only whether an account is connected plus a few non-secret account fields.
const { app, net, safeStorage } = require('electron');
const path = require('node:path');
const { jsonStore } = require('./fsutil.cjs');
const { pnlFrom, startFromHistory, tradesFromFills, summarizeTrades } = require('./trading-pnl.cjs');

const ACCOUNTS = {
  'alpaca-paper': { id: 'alpaca-paper', name: 'Alpaca', mode: 'paper', base: 'https://paper-api.alpaca.markets', data: 'https://data.alpaca.markets' },
};

let cache = new Map();
const { load, save } = jsonStore(() => path.join(app.getPath('userData'), 'trading-accounts.json'), () => { cache = new Map(); });
const live = {};
const startCache = new Map(); // id -> { createdAt, value }
const fillsCache = new Map(); // id -> { byId: Map<string, fill>, newestId: string }

const enc = (s) => safeStorage.encryptString(s).toString('base64');
const dec = (b64) => safeStorage.decryptString(Buffer.from(b64, 'base64'));

function creds(id) {
  if (cache.has(id)) return cache.get(id);
  const e = load()[id];
  if (!e || !e.keyId || !e.secret || !safeStorage.isEncryptionAvailable()) return null;
  try { const c = { keyId: dec(e.keyId), secret: dec(e.secret) }; cache.set(id, c); return c; } catch (err) { return null; }
}

const authHeaders = (c) => ({ 'APCA-API-KEY-ID': c.keyId, 'APCA-API-SECRET-KEY': c.secret, Accept: 'application/json' });
const accountView = (a) => (a ? { status: String(a.status || ''), currency: String(a.currency || ''), cash: String(a.cash || ''), equity: String(a.equity || ''), lastEquity: String(a.last_equity || ''), createdAt: String(a.created_at || ''), tradingBlocked: a.trading_blocked === true } : null);

// GET /v2/account on the paper host. Read-only.
async function fetchAccount(meta, c) {
  let res;
  try { res = await net.fetch(`${meta.base}/v2/account`, { headers: authHeaders(c), signal: AbortSignal.timeout(15000) }); } catch (e) { return { error: 'network' }; }
  if (res.status === 401 || res.status === 403) return { error: 'invalid' };
  if (!res.ok) return { error: 'network' };
  let body = null; try { body = await res.json(); } catch (e) {}
  return body && body.status ? { account: accountView(body) } : { error: 'network' };
}

function list() {
  const data = load();
  return Object.values(ACCOUNTS).map((m) => ({
    id: m.id, name: m.name, mode: m.mode,
    connected: Boolean(data[m.id] && data[m.id].keyId) && live[m.id] !== false,
    account: (data[m.id] && data[m.id].account) || null,
  }));
}

async function connect(id, input) {
  const meta = ACCOUNTS[id];
  if (!meta) return { ok: false, error: 'unknown' };
  const keyId = typeof input?.keyId === 'string' ? input.keyId.trim() : '';
  const secret = typeof input?.secret === 'string' ? input.secret.trim() : '';
  if (!keyId || !secret || keyId.length > 128 || secret.length > 256 || /\s/.test(keyId + secret)) return { ok: false, error: 'invalid' };
  if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: 'storage' };
  const c = { keyId, secret };
  const r = await fetchAccount(meta, c);
  if (r.error) return { ok: false, error: r.error };
  save({ ...load(), [id]: { keyId: enc(keyId), secret: enc(secret), account: r.account, connectedAt: new Date().toISOString() } });
  cache.set(id, c); live[id] = true;
  return { ok: true, account: r.account };
}

function disconnect(id) {
  if (!ACCOUNTS[id]) return { ok: false, error: 'unknown' };
  const data = { ...load() }; delete data[id]; save(data); cache.delete(id); startCache.delete(id); fillsCache.delete(id); delete live[id];
  return { ok: true };
}

// Re-checks stored keys (for example after a key was regenerated in the Alpaca dashboard).
async function verify(id) {
  const meta = ACCOUNTS[id], c = meta ? creds(id) : null;
  if (!c) { delete live[id]; return list(); }
  const r = await fetchAccount(meta, c);
  if (r.error === 'invalid') live[id] = false;
  else if (!r.error) { live[id] = true; const data = load(); if (data[id]) save({ ...data, [id]: { ...data[id], account: r.account } }); }
  return list();
}

// The equity the account started with, from portfolio history since the account was created. It only changes
// when the paper account is reset (new created_at), so it is fetched once and kept, with the date it belongs to.
async function startEquity(id, meta, c, acct) {
  const createdAt = acct && acct.createdAt;
  if (!createdAt) return null;
  const hit = startCache.get(id);
  if (hit && hit.createdAt === createdAt) return hit.value;
  const stored = load()[id];
  if (stored && stored.start && stored.start.createdAt === createdAt && stored.start.value > 0) { startCache.set(id, stored.start); return stored.start.value; }
  const day = createdAt.slice(0, 10);
  let res;
  try { res = await net.fetch(`${meta.base}/v2/account/portfolio/history?timeframe=1D&start=${encodeURIComponent(day)}`, { headers: authHeaders(c), signal: AbortSignal.timeout(15000) }); } catch (e) { return null; }
  if (!res.ok) return null;
  let body = null; try { body = await res.json(); } catch (e) {}
  const value = startFromHistory(body);
  if (value === null) return null;
  const start = { createdAt, value };
  startCache.set(id, start);
  const data = load(); if (data[id]) save({ ...data, [id]: { ...data[id], start } });
  return value;
}

// Fresh account figures for the Trader pane (balance, cash, currency, profit and loss). Read-only; returns no keys.
async function account(id) {
  const meta = ACCOUNTS[id];
  if (!meta) return { ok: false, error: 'unknown' };
  const c = live[id] !== false ? creds(id) : null;
  if (!c) return { ok: false, error: 'not-connected' };
  const r = await fetchAccount(meta, c);
  if (r.error === 'invalid') { live[id] = false; return { ok: false, error: 'invalid' }; }
  if (r.error) return { ok: false, error: r.error };
  live[id] = true;
  const start = await startEquity(id, meta, c, r.account).catch(() => null);
  return { ok: true, account: r.account, pnl: pnlFrom(r.account, start) };
}

// The latest trades (fills) for the Trader history, newest first, up to 100 rows. Read-only; returns no keys.
// Incrementally paginates the full fill history (cached by fill id) so the cost-basis book NEVER truncates
// mid-position (which would invert long positions into fake shorts) while keeping 15s refreshes to 1 fast page.
async function fills(id) {
  const meta = ACCOUNTS[id];
  if (!meta) return { ok: false, error: 'unknown' };
  const c = live[id] !== false ? creds(id) : null;
  if (!c) return { ok: false, error: 'not-connected' };
  const prevCache = fillsCache.get(id);
  const byId = prevCache ? new Map(prevCache.byId) : new Map();
  let token = '';
  const maxPages = prevCache ? 10 : 50;
  for (let page = 0; page < maxPages; page++) {
    const q = new URLSearchParams({ direction: 'desc', page_size: '100' });
    if (token) q.set('page_token', token);
    let res;
    try { res = await net.fetch(`${meta.base}/v2/account/activities/FILL?${q}`, { headers: authHeaders(c), signal: AbortSignal.timeout(15000) }); } catch (e) { return { ok: false, error: 'network' }; }
    if (res.status === 401) { live[id] = false; return { ok: false, error: 'invalid' }; }
    if (!res.ok) return { ok: false, error: 'network' };
    let body = null; try { body = await res.json(); } catch (e) {}
    if (!Array.isArray(body) || !body.length) break;
    let hitKnown = false;
    for (const item of body) {
      const fid = String(item && item.id || '');
      if (!fid) continue;
      if (prevCache && prevCache.byId.has(fid)) {
        hitKnown = true;
      }
      byId.set(fid, item);
    }
    if (hitKnown || body.length < 100) break;
    token = String(body[body.length - 1].id || '');
    if (!token) break;
  }
  fillsCache.set(id, { byId });
  const all = [...byId.values()];
  const allTrades = tradesFromFills(all, Math.max(100, all.length));
  const trades = allTrades.slice(0, 100);
  const nowDate = new Date();
  const todayStartMs = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
  const todayTrades = allTrades.filter((t) => Number(t.time) >= todayStartMs);
  return {
    ok: true,
    trades,
    summary: summarizeTrades(trades),
    todaySummary: summarizeTrades(todayTrades),
    allSummary: summarizeTrades(allTrades),
  };
}

// Main-process only: what a future trader engine uses to call Alpaca. Never send this to a renderer.
const connection = (id) => { const meta = ACCOUNTS[id], c = meta && live[id] !== false ? creds(id) : null; return c ? { ...meta, headers: authHeaders(c) } : null; };

// --- read-only market data for the Trader desk (main process; never returns keys) ---------------------------
async function getJson(id, url) {
  const meta = ACCOUNTS[id];
  if (!meta) return { error: 'unknown' };
  const c = live[id] !== false ? creds(id) : null;
  if (!c) return { error: 'not-connected' };
  let res;
  try { res = await net.fetch(url(meta), { headers: authHeaders(c), signal: AbortSignal.timeout(20000) }); } catch (e) { return { error: 'network' }; }
  if (res.status === 401 || res.status === 403) { if (res.status === 401) live[id] = false; return { error: 'invalid' }; }
  if (res.status === 429) return { error: 'rate-limit' };
  if (!res.ok) return { error: 'network' };
  try { return { body: await res.json() }; } catch (e) { return { error: 'network' }; }
}
const CRYPTO = /\//;
const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : null);

// Bars for one symbol, oldest first: { t (ms), o, h, l, c, v }. Stocks use the free IEX feed; crypto the US feed.
// Fetches newest-first (sort=desc) so the latest bar is ALWAYS live (never truncated in the past), then sorts ascending.
async function bars(id, { symbol, timeframe = '5Min', start, end, pages = 4 } = {}) {
  const sym = String(symbol || '').toUpperCase();
  if (!/^[A-Z]{1,6}(\/[A-Z]{3,4})?$/.test(sym) || !/^\d{1,2}(Min|Hour|Day)$/.test(timeframe)) return { ok: false, error: 'invalid' };
  const out = [];
  let token = '';
  for (let p = 0; p < Math.min(10, Math.max(1, pages)); p++) {
    const q = new URLSearchParams({ symbols: sym, timeframe, limit: '10000', sort: 'desc' });
    if (start) q.set('start', new Date(start).toISOString());
    if (end) q.set('end', new Date(end).toISOString());
    if (!CRYPTO.test(sym)) { q.set('feed', 'iex'); q.set('adjustment', 'raw'); }
    if (token) q.set('page_token', token);
    const r = await getJson(id, (m) => `${m.data}${CRYPTO.test(sym) ? '/v1beta3/crypto/us/bars' : '/v2/stocks/bars'}?${q}`);
    if (r.error) return { ok: false, error: r.error };
    const list = (r.body && r.body.bars && r.body.bars[sym]) || [];
    for (const b of list) {
      const t = Date.parse(b.t), o = num(b.o), h = num(b.h), l = num(b.l), c = num(b.c), v = num(b.v);
      if (Number.isFinite(t) && o !== null && h !== null && l !== null && c !== null) out.push({ t, o, h, l, c, v: v || 0 });
    }
    token = (r.body && r.body.next_page_token) || '';
    if (!token) break;
  }
  out.sort((a, b) => a.t - b.t);
  return { ok: true, bars: out };
}

// News (Benzinga via Alpaca), newest first: { id, time (ms), headline, summary, source, symbols }.
async function news(id, { symbols = [], start, limit = 50 } = {}) {
  const syms = (Array.isArray(symbols) ? symbols : [symbols]).map((s) => String(s).toUpperCase()).filter((s) => /^[A-Z]{1,6}(\/[A-Z]{3,4})?$/.test(s));
  const q = new URLSearchParams({ limit: String(Math.min(50, Math.max(1, Number(limit) || 50))), sort: 'desc' });
  if (syms.length) q.set('symbols', syms.join(','));
  if (start) q.set('start', new Date(start).toISOString());
  const r = await getJson(id, (m) => `${m.data}/v1beta1/news?${q}`);
  if (r.error) return { ok: false, error: r.error };
  const list = (r.body && Array.isArray(r.body.news) ? r.body.news : []).map((n) => ({
    id: String(n.id), time: Date.parse(n.created_at || n.updated_at), headline: String(n.headline || '').slice(0, 400),
    summary: String(n.summary || '').slice(0, 600), source: String(n.source || 'benzinga'), symbols: Array.isArray(n.symbols) ? n.symbols.map(String).slice(0, 12) : [],
  })).filter((n) => n.headline && Number.isFinite(n.time));
  return { ok: true, news: list };
}

// Open paper positions and working orders. Read-only.
async function positions(id) {
  const r = await getJson(id, (m) => `${m.base}/v2/positions`);
  if (r.error) return { ok: false, error: r.error };
  const list = Array.isArray(r.body) ? r.body : [];
  return {
    ok: true,
    positions: list.map((p) => ({
      id: String(p.asset_id || p.symbol),
      symbol: String(p.symbol),
      side: String(p.side),
      qty: num(p.qty),
      entry: num(p.avg_entry_price),
      price: num(p.current_price),
      marketValue: num(p.market_value),
      pnl: num(p.unrealized_pl),
      unrealizedPct: num(p.unrealized_plpc),
    })),
  };
}
async function openOrders(id) {
  const r = await getJson(id, (m) => `${m.base}/v2/orders?status=open&limit=50`);
  if (r.error) return { ok: false, error: r.error };
  const list = Array.isArray(r.body) ? r.body : [];
  return { ok: true, orders: list.map((o) => ({ id: String(o.id), symbol: String(o.symbol), side: String(o.side), type: String(o.type), qty: num(o.qty), limit: num(o.limit_price), stop: num(o.stop_price), status: String(o.status) })) };
}
// NYSE trading days with open and close (New York time), for holidays and early closes.
async function marketDays(id, { start, end } = {}) {
  const q = new URLSearchParams();
  if (start) q.set('start', String(start).slice(0, 10));
  if (end) q.set('end', String(end).slice(0, 10));
  const r = await getJson(id, (m) => `${m.base}/v2/calendar?${q}`);
  if (r.error) return { ok: false, error: r.error };
  return { ok: true, days: (Array.isArray(r.body) ? r.body : []).map((d) => ({ date: String(d.date), open: String(d.open), close: String(d.close) })) };
}

// --- paper orders for the Trader desk's Paper mode (main process only; never returns keys) -----------------------
// Only a paper account, only its paper host, and only these calls: the account, an asset, and orders (place, read,
// replace, cancel). Anything else is refused here, whatever the caller asks for.
const PAPER_HOST = 'https://paper-api.alpaca.markets';
const TRADE_CALLS = [
  ['GET', /^\/v2\/account$/],
  ['GET', /^\/v2\/assets\/[A-Za-z0-9.%/-]{1,24}$/],
  ['POST', /^\/v2\/orders$/],
  ['GET', /^\/v2\/orders\/[0-9a-f-]{36}(\?nested=true)?$/],
  ['PATCH', /^\/v2\/orders\/[0-9a-f-]{36}$/],
  ['DELETE', /^\/v2\/orders\/[0-9a-f-]{36}$/],
  ['DELETE', /^\/v2\/positions\/[A-Za-z0-9.%-]{1,24}(\?(cancel_orders=true|qty=[0-9]+(\.[0-9]+)?))?$/],
];
async function trade(id, { method, path: p, body } = {}) {
  const meta = ACCOUNTS[id];
  if (!meta || meta.mode !== 'paper' || meta.base !== PAPER_HOST) return { ok: false, error: 'paper accounts only' };
  const m = String(method || '').toUpperCase(), route = String(p || '');
  if (!TRADE_CALLS.some(([mm, re]) => mm === m && re.test(route))) return { ok: false, error: `not allowed: ${m} ${route.slice(0, 60)}` };
  const c = live[id] !== false ? creds(id) : null;
  if (!c) return { ok: false, error: 'not-connected' };
  let res;
  try {
    res = await net.fetch(PAPER_HOST + route, { method: m, headers: { ...authHeaders(c), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  } catch (e) { return { ok: false, error: 'network' }; }
  if (res.status === 401) { live[id] = false; return { ok: false, status: 401, error: 'invalid' }; }
  let out = null;
  try { const text = await res.text(); out = text ? JSON.parse(text) : null; } catch (e) { out = null; }
  return res.ok ? { ok: true, status: res.status, body: out } : { ok: false, status: res.status, body: out, error: (out && (out.message || out.error)) || `HTTP ${res.status}` };
}

module.exports = { list, connect, disconnect, verify, account, fills, connection, bars, news, positions, openOrders, marketDays, trade };
