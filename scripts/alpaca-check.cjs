#!/usr/bin/env node
// Checks an Alpaca PAPER key pair without ever printing it.
// Reads APCA_API_KEY_ID and APCA_API_SECRET_KEY from the environment, then makes two read-only calls:
//   1. GET https://paper-api.alpaca.markets/v2/account   (does the key pair work, is the paper account active)
//   2. GET https://data.alpaca.markets/v2/stocks/bars    (does the free IEX market data answer)
// No orders are placed. Usage: node scripts/alpaca-check.cjs
'use strict';

const keyId = (process.env.APCA_API_KEY_ID || '').trim();
const secret = (process.env.APCA_API_SECRET_KEY || '').trim();

if (!keyId || !secret) {
  console.log(`Missing: ${[!keyId && 'APCA_API_KEY_ID', !secret && 'APCA_API_SECRET_KEY'].filter(Boolean).join(', ')}`);
  console.log('Set both as environment variables, open a new terminal, and run this again.');
  process.exit(2);
}

const headers = { 'APCA-API-KEY-ID': keyId, 'APCA-API-SECRET-KEY': secret, Accept: 'application/json' };
const hide = (text) => String(text).split(keyId).join('<key id>').split(secret).join('<secret>');

async function call(url) {
  const res = await fetch(url, { headers });
  const body = await res.text();
  let json = null;
  try { json = JSON.parse(body); } catch { /* not JSON */ }
  return { status: res.status, json, body: hide(body).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) };
}

(async () => {
  let ok = true;

  const acct = await call('https://paper-api.alpaca.markets/v2/account');
  if (acct.status === 200 && acct.json) {
    const a = acct.json;
    console.log('Paper account:  OK');
    console.log(`  status          ${a.status}`);
    console.log(`  currency        ${a.currency}`);
    console.log(`  cash            ${a.cash}`);
    console.log(`  equity          ${a.equity}`);
    console.log(`  buying power    ${a.buying_power}`);
    console.log(`  trading blocked ${a.trading_blocked}`);
  } else {
    ok = false;
    console.log(`Paper account:  FAILED (HTTP ${acct.status})`);
    console.log(`  ${acct.body}`);
    if (acct.status === 401 || acct.status === 403) {
      console.log('  The key pair was refused. Check that both values are the PAPER key and secret from the same generation.');
    }
  }

  // Free plan: IEX feed only. Ask for bars that ended over 20 minutes ago so no plan limit applies.
  const end = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  const bars = await call(`https://data.alpaca.markets/v2/stocks/bars?symbols=AAPL&timeframe=1Day&limit=5&feed=iex&end=${encodeURIComponent(end)}`);
  const list = bars.json && bars.json.bars && bars.json.bars.AAPL;
  if (bars.status === 200 && Array.isArray(list)) {
    const last = list[list.length - 1];
    console.log(`Market data:    OK (${list.length} daily AAPL bars from IEX${last ? `, last close ${last.c} on ${String(last.t).slice(0, 10)}` : ''})`);
  } else {
    ok = false;
    console.log(`Market data:    FAILED (HTTP ${bars.status})`);
    console.log(`  ${bars.body}`);
  }

  process.exit(ok ? 0 : 1);
})().catch((e) => {
  console.log(`Network error: ${hide(e && e.message ? e.message : e)}`);
  process.exit(1);
});
