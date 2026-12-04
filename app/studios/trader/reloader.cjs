'use strict';
// Validated Full Studio Reload for Trader Studio.
// 1) Pre-reload validation: syntax-checks every Trader Studio backend (.cjs) and frontend (.js) file
//    using vm.Script, validates all .md skills, and verifies Golden Rules risk invariants.
//    If ANY check fails, reload aborts cleanly — a broken edit can NEVER brick the studio.
// 2) Clean reload: stops active runner & timers, flushes require.cache for app/studios/trader/**,
//    reloads studios/registry.cjs 'trader' entry (fresh backend, harness, desk-service, skills),
//    reconnects IPC status pushes, and notifies the renderer to hot-reload trader-studio.js.

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const TRADER_DIR = __dirname;
const APP_DIR = path.resolve(TRADER_DIR, '..', '..');
const SKILLS_DIR = path.join(TRADER_DIR, 'skills');
const FRONTEND_JS = path.join(APP_DIR, 'renderer', 'studios', 'trader', 'trader-studio.js');

function walkFiles(dir, ext) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === 'retired') continue;
      out.push(...walkFiles(full, ext));
    } else if (ent.isFile() && ent.name.endsWith(ext)) {
      out.push(full);
    }
  }
  return out;
}

function validateStudio() {
  const started = Date.now();
  const errors = [];
  const codeFiles = [
    ...walkFiles(TRADER_DIR, '.cjs'),
    ...(fs.existsSync(FRONTEND_JS) ? [FRONTEND_JS] : []),
    ...[path.join(APP_DIR, 'trading-pnl.cjs'), path.join(APP_DIR, 'trading-accounts.cjs')].filter((f) => fs.existsSync(f)),
  ];

  // 1) Syntax-check every backend .cjs and frontend .js file
  for (const file of codeFiles) {
    try {
      const src = fs.readFileSync(file, 'utf8');
      // Wrap CommonJS files like Node does so top-level return/module syntax matches runtime
      const wrapped = file.endsWith('.cjs') ? `(function(exports, require, module, __filename, __dirname) {\n${src}\n});` : src;
      new vm.Script(wrapped, { filename: file });
    } catch (e) {
      errors.push({ file: path.relative(APP_DIR, file), error: String((e && e.message) || e).slice(0, 240) });
    }
  }

  // 2) Validate all Markdown skill files
  const skillFiles = walkFiles(SKILLS_DIR, '.md');
  for (const sf of skillFiles) {
    try {
      const raw = fs.readFileSync(sf, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
      if (!raw.trim()) {
        errors.push({ file: path.relative(APP_DIR, sf), error: 'Skill file is empty.' });
        continue;
      }
      const m = /^---\n([\s\S]*?)\n---\n?/.exec(raw);
      if (!m || !/\bid\s*:/.test(m[1]) || !/\btitle\s*:/.test(m[1])) {
        errors.push({ file: path.relative(APP_DIR, sf), error: 'Skill frontmatter must include id and title.' });
      }
    } catch (e) {
      errors.push({ file: path.relative(APP_DIR, sf), error: String((e && e.message) || e) });
    }
  }

  // 3) Verify deterministic Golden Rules risk invariants if risk.cjs had no syntax errors
  const riskFile = path.join(TRADER_DIR, 'desk', 'risk.cjs');
  if (fs.existsSync(riskFile) && !errors.some((e) => e.file.endsWith('risk.cjs'))) {
    try {
      const tmpCacheKey = require.resolve(riskFile);
      const prev = require.cache[tmpCacheKey];
      delete require.cache[tmpCacheKey];
      const riskMod = require(riskFile);
      if (prev) require.cache[tmpCacheKey] = prev;
      if (!riskMod || !riskMod.HARD_CAPS || riskMod.HARD_CAPS.MAX_RISK_PCT > 0.02 || riskMod.HARD_CAPS.MAX_LEVERAGE > 1.0) {
        errors.push({ file: 'studios/trader/desk/risk.cjs', error: 'Golden Rules HARD_CAPS invariant violated (MAX_RISK_PCT <= 0.02, MAX_LEVERAGE <= 1.0).' });
      }
      if (typeof riskMod.canAddPosition === 'function') {
        const loseAdd = riskMod.canAddPosition({ position: { dir: 'long', entry: 100 }, livePrice: 95 });
        if (loseAdd && loseAdd.ok) {
          errors.push({ file: 'studios/trader/desk/risk.cjs', error: 'Golden Rule 4 invariant violated: canAddPosition allowed adding to a losing position.' });
        }
      }
    } catch (e) {
      errors.push({ file: 'studios/trader/desk/risk.cjs', error: `Risk module load failed: ${String((e && e.message) || e)}` });
    }
  }

  return {
    ok: errors.length === 0,
    checkedFiles: codeFiles.length,
    checkedSkills: skillFiles.length,
    errors,
    ms: Date.now() - started,
  };
}

async function reloadStudio({ webContents = null, resumeIfRunning = false } = {}) {
  const started = Date.now();

  // Step 1: Pre-reload validation — abort cleanly if anything is broken
  const val = validateStudio();
  if (!val.ok) {
    const summary = val.errors.map((e) => `${e.file}: ${e.error}`).join(' | ');
    return {
      ok: false,
      stage: 'validate',
      error: `Reload aborted — validation failed: ${summary}`,
      errors: val.errors,
      checkedFiles: val.checkedFiles,
      checkedSkills: val.checkedSkills,
      ms: Date.now() - started,
    };
  }

  // Step 2: Capture live desk state (Desk 1 + Desk 2) and cleanly tear down timers/listeners
  let prevState = null;
  try {
    const dsPath = require.resolve('./desk-service.cjs');
    if (require.cache[dsPath]) {
      const oldDs = require.cache[dsPath].exports;
      if (oldDs && typeof oldDs.status === 'function') {
        const st = oldDs.status();
        const s2 = st.second || null;
        prevState = {
          desk1: { on: Boolean(st.on), runMode: st.runMode, mode: st.mode, goal: st.goal, maxLoss: st.maxLoss },
          desk2: s2 ? { on: Boolean(s2.on), runMode: s2.runMode, mode: s2.mode, goal: s2.goal, maxLoss: s2.maxLoss } : null,
        };
      }
      // Resuming: keep the open trades (the fresh desk manages them again). Not resuming: a plain Stop, trades close.
      if (oldDs && typeof oldDs.stop === 'function') oldDs.stop('all', { keepPositions: Boolean(resumeIfRunning) });
    }
  } catch (e) {}

  // The meta-agent's auto loop lives in the module being flushed: stop its timer and start it again afterwards, or a
  // reload (which the loop itself asks for after every edit) would switch it off for good.
  let prevAuto = null;
  try {
    const maPath = require.resolve('./meta-agent.cjs');
    if (require.cache[maPath]) {
      const oldMa = require.cache[maPath].exports;
      if (oldMa && typeof oldMa.autoStatus === 'function') { const a = oldMa.autoStatus(); if (a && a.enabled) prevAuto = { intervalMin: a.intervalMin }; }
      if (oldMa && typeof oldMa.stopAutoLoop === 'function') oldMa.stopAutoLoop();
    }
  } catch (e) {}

  // Step 3: Flush require.cache via studios/registry.cjs reload('trader')
  const registry = require('../registry.cjs');
  const regRes = registry.reload('trader');
  if (!regRes || !regRes.ok) {
    return { ok: false, stage: 'registry', error: (regRes && regRes.error) || 'Failed to reload trader studio registry.', ms: Date.now() - started };
  }

  // Step 4: Reconnect fresh desk-service status sender to webContents
  const freshDs = require('./desk-service.cjs');
  if (webContents && !webContents.isDestroyed()) {
    freshDs.setSender((s) => {
      try { if (!webContents.isDestroyed()) webContents.send('trader:desk:changed', s); } catch (e) {}
    });
  }

  // Step 5: Optionally resume desks that were running
  let resumed = false;
  if (resumeIfRunning && prevState) {
    if (prevState.desk1 && prevState.desk1.on) {
      try {
        const r = await freshDs.start({
          deskId: 'desk1',
          runMode: prevState.desk1.runMode === 'automatic' ? 'automatic' : 'start',
          mode: prevState.desk1.mode === 'paper' ? 'paper' : 'observe',
          goal: prevState.desk1.goal,
          maxLoss: prevState.desk1.maxLoss,
          resume: true,
        });
        if (r && r.ok) resumed = true;
      } catch (e) {}
    }
    if (prevState.desk2 && prevState.desk2.on) {
      try {
        const r2 = await freshDs.start({
          deskId: 'desk2',
          runMode: prevState.desk2.runMode === 'automatic' ? 'automatic' : 'start',
          mode: prevState.desk2.mode === 'paper' ? 'paper' : 'observe',
          goal: prevState.desk2.goal,
          maxLoss: prevState.desk2.maxLoss,
          resume: true,
        });
        if (r2 && r2.ok) resumed = true;
      } catch (e) {}
    }
  }

  if (prevAuto) {
    try { require('./meta-agent.cjs').startAutoLoop({ intervalMin: prevAuto.intervalMin, webContents }); } catch (e) {}
  }

  const freshStatus = freshDs.status();
  const payload = {
    ok: true,
    reloadedModules: regRes.cleared,
    checkedFiles: val.checkedFiles,
    checkedSkills: val.checkedSkills,
    resumed,
    ts: Date.now(),
    ms: Date.now() - started,
    status: freshStatus,
  };

  // Step 6: Notify renderer to cleanly tear down and hot-reload trader-studio.js
  if (webContents && !webContents.isDestroyed()) {
    try { webContents.send('trader:studio:reloaded', payload); } catch (e) {}
    try { webContents.send('trader:desk:changed', freshStatus); } catch (e) {}
  }

  return payload;
}

module.exports = { validateStudio, reloadStudio, TRADER_DIR, SKILLS_DIR, FRONTEND_JS };
