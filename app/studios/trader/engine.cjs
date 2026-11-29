'use strict';
// Trader Studio engine bridge: the renderer's only way into `zenith-trader` (Rust, paper only).
// Ops are allowlisted here; market data and orders never run in renderer JS (plan file 01 §4 rule 1).
const path = require('path');
const rust = require('../../rust-bridge.cjs');

const UI_OPS = new Set([
  'trader.status',
  'trader.instruments',
  'trader.contracts',
  'trader.calendar.windows',
  'trader.data.inspect',
  'trader.data.check_bars',
  'trader.data.front_by_volume',
  'trader.audit.verify',
  'trader.replay.open',
  'trader.replay.demo',
  'trader.replay.step',
  'trader.replay.state',
  'trader.replay.bars',
  'trader.replay.bracket',
  'trader.replay.close',
]);

function userDataDir() {
  try { return require('electron').app.getPath('userData'); } catch { return ''; }
}

// Replay audit logs live apart from the real (future) day audit chain: userData/trader/replays.
function replayDir() {
  const base = userDataDir();
  return base ? path.join(base, 'trader', 'replays') : '';
}

async function call(op, params) {
  const name = String(op || '');
  if (!UI_OPS.has(name)) return { ok: false, error: `Trader op not allowed from the UI: ${name}` };
  const p = { ...(params && typeof params === 'object' && !Array.isArray(params) ? params : {}) };
  if ((name === 'trader.replay.open' || name === 'trader.replay.demo') && !p.auditDir) {
    const dir = replayDir();
    if (dir) p.auditDir = dir;
  }
  try {
    return { ok: true, result: await rust.call(name, p) };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

module.exports = { call, replayDir, UI_OPS };
