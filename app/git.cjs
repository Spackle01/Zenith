'use strict';

// Workspace Git helpers backed by Rust `zenith-vcs::git` via `rust-bridge.cjs`.

const rust = require('./rust-bridge.cjs');

async function status(root) {
  return rust.call('vcs.git.status', root ? { root } : {});
}

async function init(root) {
  try {
    const st = await rust.call('vcs.git.init', root ? { root } : {});
    return { ok: true, status: st };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function diff(root, filePath) {
  try {
    const res = await rust.call('vcs.git.diff', {
      ...(root ? { root } : {}),
      ...(filePath ? { file: filePath } : {}),
    });
    return { ok: true, diff: res.diff || '' };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function commit(root, message, opts = {}) {
  try {
    const res = await rust.call('vcs.git.commit', {
      ...(root ? { root } : {}),
      message: String(message || ''),
      stagedOnly: !!(opts && opts.stagedOnly),
    });
    if (res && res.ok) {
      try { require('./workspace-map.cjs').forget(); } catch {}
    }
    return res;
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function log(root, limit = 6) {
  const st = await status(root);
  return Array.isArray(st.commits) ? st.commits.slice(0, Math.max(1, Number(limit) || 6)) : [];
}

function suggestMessage(files) {
  const clean = (Array.isArray(files) ? files : []).map((f) =>
    typeof f === 'string'
      ? { path: f, code: 'M', label: 'Modified', staged: false, unstaged: true }
      : {
          path: String(f.path || ''),
          code: String(f.code || 'M'),
          label: String(f.label || 'Modified'),
          staged: !!f.staged,
          unstaged: f.unstaged !== false,
        }
  );
  return rust.callSync('vcs.git.suggest_message', { files: clean });
}

module.exports = { status, diff, commit, init, log, suggestMessage };
