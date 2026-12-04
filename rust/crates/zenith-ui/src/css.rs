//! Bundled Zenith desktop stylesheets served synchronously into `<head>` by WASM UI runtime.

pub const BASE_CSS: &str = r#"
@font-face { font-family: "DM Sans"; src: url("fonts/DMSans-Variable.woff2") format("woff2"); font-weight: 100 1000; }
@font-face { font-family: "IBM Plex Mono"; src: url("fonts/IBMPlexMono-400.woff2") format("woff2"); font-weight: 400; }
@font-face { font-family: "IBM Plex Mono"; src: url("fonts/IBMPlexMono-500.woff2") format("woff2"); font-weight: 500; }

/* dark (default) */
:root {
  --bg: #070707; --bg-raise: #0c0c0c; --bg-hover: #121212; --bg-sel: #1a1a1a;
  --pane: #101010; --surface: #1a1a1a; --raised: #171717; --bubble: #1e1e1e; --menu: #1a1a1a;
  --line: #1c1c1c; --line-2: #2e2e2e; --line-3: #5a5a5a;
  --ink: #f4f4f4; --fg-2: #a6a6a6; --fg-3: #707070; --fg-4: #3f3f3f;
  --cmd: #79adff;
  --dotgrid: #161616;
  --shadow: 0 12px 32px -12px rgba(0,0,0,.8);
  --f-sans: "DM Sans", "Segoe UI", system-ui, sans-serif;
  --f-mono: "IBM Plex Mono", "Cascadia Mono", Consolas, monospace;
  --ease: cubic-bezier(0.2, 0.8, 0.2, 1);
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  color-scheme: dark;
}
@media (prefers-color-scheme: light) {
  :root:not([data-theme="dark"]) {
    --bg: #ffffff; --bg-raise: #f7f7f7; --bg-hover: #f2f2f2; --bg-sel: #ebebeb;
    --pane: #f4f4f4; --surface: #ffffff; --raised: #ffffff; --bubble: #e8e8e8; --menu: #ffffff;
    --line: #ececec; --line-2: #dcdcdc; --line-3: #9a9a9a;
    --ink: #0a0a0a; --fg-2: #4d4d4d; --fg-3: #8a8a8a; --fg-4: #c4c4c4;
    --cmd: #1f5fce;
    --dotgrid: #e6e6e6;
    --shadow: 0 12px 32px -14px rgba(0,0,0,.18);
    color-scheme: light;
  }
}
:root[data-theme="light"] {
  --bg: #ffffff; --bg-raise: #f7f7f7; --bg-hover: #f2f2f2; --bg-sel: #ebebeb;
  --pane: #f4f4f4; --surface: #ffffff; --raised: #ffffff; --bubble: #e8e8e8; --menu: #ffffff;
  --line: #ececec; --line-2: #dcdcdc; --line-3: #9a9a9a;
  --ink: #0a0a0a; --fg-2: #4d4d4d; --fg-3: #8a8a8a; --fg-4: #c4c4c4;
  --cmd: #1f5fce;
  --dotgrid: #e6e6e6;
  --shadow: 0 12px 32px -14px rgba(0,0,0,.18);
  color-scheme: light;
}

* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { height: 100%; }
body {
  background: var(--bg); color: var(--ink); font: 400 14px/22px var(--f-sans);
  overflow: hidden; -webkit-font-smoothing: antialiased;
  transition: background 200ms, color 200ms;
}
button, input, textarea, select { font: inherit; color: inherit; border: 0; outline: none; }
button { background: none; cursor: pointer; }
::selection { background: var(--ink); color: var(--bg); }
:focus { outline: none; }
:focus-visible { outline: none; }

"#;

pub const STYLES_CSS: &str = r#"
.app { --files-w: 256px; --chat-w: 437px; display: grid; grid-template-rows: 40px 1fr; height: 100vh; }

/* title bar */
.bar { display: flex; align-items: center; gap: 18px; padding-left: 0; -webkit-app-region: drag; user-select: none; }
.bar button, .bar a, .bar input { -webkit-app-region: no-drag; }
.bar .spacer { flex: 1; }
.bar { position: relative; }
.bar-path { --bp-ease: cubic-bezier(0.22, 1, 0.36, 1); position: absolute; top: 0; bottom: 0; left: var(--files-w); right: var(--chat-w); display: flex; align-items: center; justify-content: center; padding: 0 28px; pointer-events: none; font: 400 12px/1 var(--f-sans); letter-spacing: .01em; opacity: 0; filter: blur(3px); transform: translateY(-2px); transition: opacity 360ms ease, filter 360ms ease, transform 420ms var(--bp-ease); }
.bar-path[data-on] { opacity: 1; filter: none; transform: none; }
.bar-path[data-swap] { animation: bp-swap 560ms var(--bp-ease); }
@keyframes bp-swap { from { opacity: 0; filter: blur(3px); transform: translateY(3px); } }
.bp-dir { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: rtl; color: var(--fg-3); }
.bp-dir > span { direction: ltr; unicode-bidi: isolate; }
.bp-name { flex: none; max-width: 70%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink); font-weight: 500; }
.counts { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 13px; border-radius: 13px; background: var(--bg-hover); font: 500 12px/1 var(--f-sans); color: var(--fg-2); white-space: nowrap; }
.counts b { font: 500 12px/1 var(--f-mono); color: var(--ink); font-variant-numeric: tabular-nums; }
.sh { display: inline-block; flex: none; border-radius: 50%; }
.sh.main { width: 8px; height: 8px; background: var(--ink); }
.sh.mgr { width: 5px; height: 5px; background: var(--ink); }
.sh.wk { width: 3px; height: 3px; background: var(--ink); opacity: .85; }
.winctl { --wc-ease: cubic-bezier(0.22, 1, 0.36, 1); display: flex; align-items: center; gap: 2px; padding-right: 8px; }
.winctl button { width: 34px; height: 34px; display: grid; place-items: center; border-radius: 17px; color: var(--fg-3); transition: background 320ms var(--wc-ease), color 240ms ease, transform 160ms var(--ease-out); }
.winctl button svg { transition: transform 420ms var(--wc-ease); }
.winctl button:hover, .winctl button:focus-visible { background: var(--bg-hover); color: var(--ink); }
.winctl button:active { transform: scale(.92); }
.winctl .wc-max:hover svg { transform: scale(1.12); }
.winctl .wc-close:hover, .winctl .wc-close:focus-visible { background: var(--ink); color: #ff4d4f; }
.winctl .wc-close:hover svg { transform: rotate(90deg); }

/* columns */
.main {
  display: grid; grid-template-columns: var(--files-w) 1fr var(--chat-w); min-height: 0;
  transition: grid-template-columns 280ms cubic-bezier(0.22, 1, 0.36, 1);
}
.panel { min-height: 0; display: flex; flex-direction: column; background: var(--bg); }
.panel.files {
  min-width: 0; overflow: hidden;
  transition: opacity 200ms ease, visibility 0s;
}
.panel.files > .files-body,
.panel.files > .files-foot { width: var(--files-w); min-width: var(--files-w); }
.app[data-files-collapsed="1"] .main { grid-template-columns: 0px 1fr var(--chat-w); }
.app[data-files-collapsed="1"] .panel.files {
  opacity: 0; visibility: hidden; pointer-events: none;
  transition: opacity 140ms ease, visibility 0s linear 240ms;
}

.files-edge-tab {
  grid-column: 2; grid-row: 1; justify-self: start; align-self: center;
  position: relative; z-index: 12; width: 18px; height: 96px; margin-left: -1px;
  padding: 0; border: 0; outline: none; background: transparent; cursor: pointer;
  display: flex; align-items: center; justify-content: flex-start;
  color: var(--fg-3); -webkit-app-region: no-drag;
}
.files-edge-ear {
  position: absolute; inset: 0; width: 18px; height: 96px; display: block;
  fill: var(--bg); pointer-events: none;
}
.files-edge-chev {
  position: relative; z-index: 1; margin-left: 2px;
  transition: transform 260ms cubic-bezier(0.22, 1, 0.36, 1), color 160ms ease, opacity 160ms ease;
  opacity: 0.72;
}
.files-edge-tab:hover .files-edge-chev,
.files-edge-tab:focus-visible .files-edge-chev {
  color: var(--ink); opacity: 1; transform: translateX(-1px);
}
.app[data-files-collapsed="1"] .files-edge-chev {
  transform: rotate(180deg);
}
.app[data-files-collapsed="1"] .files-edge-tab:hover .files-edge-chev,
.app[data-files-collapsed="1"] .files-edge-tab:focus-visible .files-edge-chev {
  transform: rotate(180deg) translateX(-1px);
}
.chat { grid-column: 3; grid-row: 1; position: relative; z-index: 3; background: transparent; transition: background 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease 60ms, visibility 0s; }
.app[data-browser] .chat { background: var(--bg); }
.chat-actions { position: relative; z-index: 6; flex: none; display: flex; justify-content: flex-end; align-items: center; gap: 4px; height: 48px; padding: 0 12px; }
.chat-actions .side-btn:hover, .chat-actions .side-btn:focus-visible { background: var(--surface); }

/* ---------- Git commit control above chat ---------- */
.git-ctl { position: relative; display: flex; margin-right: auto; }
.git-btn { gap: 6px; padding: 0 10px; border: 0; outline: none; color: var(--fg-3); }
.git-btn[data-dirty="1"] { color: var(--ink); background: var(--surface); }
.git-btn[aria-expanded="true"] { background: var(--surface); color: var(--ink); }
.git-lbl { font: 500 12.5px/1 var(--f-sans); }
.git-badge { display: inline-flex; align-items: center; justify-content: center; min-width: 18px; height: 17px; padding: 0 5px; border-radius: 999px; background: var(--ink); color: var(--bg); font: 600 10.5px/1 var(--f-mono); font-variant-numeric: tabular-nums; }
.git-btn:not([data-dirty="1"]) .git-badge { background: var(--bg-hover); color: var(--fg-3); }
.git-menu {
  position: absolute; top: calc(100% + 6px); left: 0; z-index: 45; width: 328px; max-width: calc(100vw - 28px);
  padding: 12px; border: 0; outline: none; border-radius: 16px; background: var(--menu); box-shadow: var(--shadow);
  display: flex; flex-direction: column; gap: 9px; transform-origin: top left;
  transition: opacity 150ms ease 20ms, filter 320ms ease, transform 240ms var(--ease-out), visibility 0s;
}
.git-menu[hidden] {
  display: flex; opacity: 0; filter: blur(5px); transform: translateY(-4px) scale(.985); visibility: hidden; pointer-events: none;
  transition: filter 180ms ease-in, opacity 140ms ease 40ms, transform 200ms var(--ease-out), visibility 0s linear 200ms;
}
.git-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.git-branch { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 999px; background: var(--surface); font: 500 11px/1.2 var(--f-mono); color: var(--ink); max-width: 170px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.git-count { font: 400 11px/1.2 var(--f-mono); color: var(--fg-3); }
.git-list { display: flex; flex-direction: column; gap: 2px; max-height: 180px; overflow-y: auto; scrollbar-width: none; }
.git-list::-webkit-scrollbar { display: none; }
.git-file { display: flex; align-items: center; gap: 8px; width: 100%; padding: 5px 8px; border: 0; outline: none; border-radius: 9px; text-align: left; font: 400 11.5px/16px var(--f-mono); color: var(--fg-2); transition: background 140ms, color 140ms; }
.git-file:hover, .git-file[aria-expanded="true"] { background: var(--surface); color: var(--ink); }
.git-code { flex: none; width: 14px; font-weight: 600; text-align: center; color: var(--fg-3); }
.git-code[data-c="A"], .git-code[data-c="?"] { color: #3fb950; }
.git-code[data-c="D"] { color: #f85149; }
.git-code[data-c="M"] { color: #d29922; }
.git-path { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.git-diff { margin: 2px 0 4px; padding: 8px 10px; border-radius: 10px; background: var(--bg-raise); font: 400 10.5px/1.45 var(--f-mono); color: var(--fg-2); max-height: 150px; overflow: auto; white-space: pre-wrap; word-break: break-word; }
.git-form { display: flex; flex-direction: column; gap: 7px; }
.git-input { width: 100%; height: 32px; padding: 0 11px; border: 0; outline: none; border-radius: 10px; background: var(--bg-raise); color: var(--ink); font: 400 12px/1 var(--f-sans); }
.git-input::placeholder { color: var(--fg-3); }
.git-input:focus { background: var(--surface); }
.git-acts { display: flex; align-items: center; gap: 6px; }
.git-act { flex: 1; height: 30px; padding: 0 12px; border: 0; outline: none; border-radius: 10px; background: var(--ink); color: var(--bg); font: 500 12px/1 var(--f-sans); transition: opacity 150ms, transform 140ms; }
.git-act:hover:not(:disabled) { opacity: .88; }
.git-act:active:not(:disabled) { transform: scale(.985); }
.git-act:disabled { opacity: .4; cursor: default; }
.git-sub { height: 30px; padding: 0 11px; border: 0; outline: none; border-radius: 10px; background: var(--bg-raise); color: var(--fg-2); font: 500 11.5px/1 var(--f-sans); transition: background 140ms, color 140ms; }
.git-sub:hover:not(:disabled) { background: var(--surface); color: var(--ink); }
.git-status-msg { font: 400 11px/15px var(--f-sans); color: var(--fg-3); }
.git-status-msg[data-err] { color: #f85149; }
.git-commits { display: flex; flex-direction: column; gap: 3px; padding-top: 4px; }
.git-commit-row { display: flex; align-items: baseline; gap: 7px; font: 400 11px/15px var(--f-sans); color: var(--fg-3); }
.git-commit-row code { flex: none; font: 400 10.5px/15px var(--f-mono); color: var(--fg-2); }
.git-commit-row span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* ---------- AI work mode: Subagents or one Agent ---------- */
.wm { position: relative; display: flex; }
.wm-btn { gap: 0; color: var(--fg-2); }
/* the mode is always readable, unlike the hover labels of the other buttons */
.side-btn.wm-btn .lbl { grid-template-columns: 1fr; }
.side-btn.wm-btn .lbl > span { padding-left: 8px; opacity: 1; transform: none; filter: none; transition: none; }
.side-btn.wm-btn:hover, .side-btn.wm-btn:focus-visible { padding: 0 10px; }
.wm-btn[data-mode="agent"] .wm-team, .wm-btn[data-mode="subagents"] .wm-solo { display: none; }
.wm-chev { margin-left: 6px; color: var(--fg-4); transition: transform 240ms var(--ease-out), color 200ms; }
.wm-btn[aria-expanded="true"] { background: var(--surface); color: var(--ink); }
.wm-btn[aria-expanded="true"] .wm-chev { transform: rotate(180deg); color: var(--fg-2); }
.wm-menu {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 40; width: 182px;
  padding: 5px; border: 0; outline: none; border-radius: 14px; background: var(--menu);
  box-shadow: var(--shadow); transform-origin: top right;
  transition: opacity 140ms ease 20ms, filter 400ms ease, transform 280ms var(--ease-out), visibility 0s;
}
/* closed, it stays in place and blurs away instead of vanishing (the blur goes first, then the fade) */
.wm-menu[hidden] {
  display: block; opacity: 0; filter: blur(5px); transform: translateY(-4px) scale(.985); visibility: hidden; pointer-events: none;
  transition: filter 220ms ease-in, opacity 140ms ease 70ms, transform 220ms var(--ease-out), visibility 0s linear 220ms;
}
.wm-opt {
  display: grid; grid-template-columns: 20px minmax(0, 1fr) 14px; align-items: center; gap: 8px;
  width: 100%; padding: 8px 9px; border-radius: 10px; text-align: left; color: var(--fg-2);
  transition: background 160ms ease, color 160ms ease;
}
.wm-opt:hover:not(:disabled), .wm-opt:focus-visible:not(:disabled) { background: var(--surface); color: var(--ink); }
.wm-opt[aria-checked="true"] { background: var(--bg-hover); color: var(--ink); }
.wm-opt:disabled { color: var(--fg-3); opacity: 0.42; cursor: default; pointer-events: none; }
.wm-opt-ico { display: flex; color: currentColor; }
.wm-opt-name { font: 500 13px/18px var(--f-sans); }
.wm-tick { color: var(--ink); opacity: 0; transform: scale(.7); transition: opacity 180ms, transform 220ms var(--ease-out); }
.wm-opt[aria-checked="true"] .wm-tick { opacity: 1; transform: none; }

/* ---------- top bar actions (left & right) ---------- */
.bar { z-index: 20; }
.bar-nav { flex: none; display: flex; flex-direction: row; align-items: center; gap: 4px; min-width: calc(var(--chat-w) - 144px); }
.side-nav { flex: none; display: flex; flex-direction: row; align-items: center; justify-content: center; gap: 4px; min-width: var(--files-w); padding: 0; }
.side-btn {
  --sb-ease: cubic-bezier(0.22, 1, 0.36, 1);
  display: flex; align-items: center; height: 32px; padding: 0 8.5px; border-radius: 9px;
  color: var(--fg-2); font: 500 13px/1 var(--f-sans); white-space: nowrap;
  transition: background 320ms var(--sb-ease), color 240ms ease, border-radius 420ms var(--sb-ease), padding 420ms var(--sb-ease), transform 160ms var(--ease-out);
}
.side-btn svg { flex: none; }
/* the label animates to its exact width (0fr -> 1fr), so the motion never stalls */
.side-btn .lbl { display: grid; grid-template-columns: 0fr; transition: grid-template-columns 420ms var(--sb-ease); }
.side-btn .lbl > span {
  min-width: 0; overflow: hidden; padding-left: 0; opacity: 0; transform: translateX(-4px); filter: blur(2px);
  transition: padding-left 420ms var(--sb-ease), opacity 220ms ease, transform 420ms var(--sb-ease), filter 300ms ease;
}
.side-btn:hover, .side-btn:focus-visible { background: var(--bg-hover); color: var(--ink); border-radius: 16px; padding: 0 12px 0 10px; }
.side-btn:hover .lbl, .side-btn:focus-visible .lbl { grid-template-columns: 1fr; }
.side-btn:hover .lbl > span, .side-btn:focus-visible .lbl > span {
  padding-left: 9px; opacity: 1; transform: none; filter: blur(0);
  transition: padding-left 420ms var(--sb-ease), opacity 260ms ease 80ms, transform 420ms var(--sb-ease), filter 300ms ease 60ms;
}
.side-btn:active:not(:disabled) { transform: scale(0.97); }
.chat-actions .side-btn:disabled,
.side-btn:disabled { color: var(--fg-3); opacity: 0.48; cursor: default; }
.chat-actions .side-btn:disabled:hover,
.chat-actions .side-btn:disabled:focus-visible,
.side-btn:disabled:hover,
.side-btn:disabled:focus-visible { background: none; color: var(--fg-3); padding: 0 8.5px; border-radius: 9px; }
.side-btn:disabled:hover .lbl,
.side-btn:disabled:focus-visible .lbl { grid-template-columns: 0fr; }

/* fixed-geometry top bar icon buttons reveal floating pills without shifting siblings */
.bar .side-btn:not(.bar-studio) {
  position: relative; width: 32px; height: 32px; padding: 0; justify-content: center; border-radius: 16px;
  color: var(--fg-2); transition: background 180ms var(--sb-ease), color 160ms ease, transform 140ms var(--ease-out);
}
.bar .side-btn:not(.bar-studio):hover,
.bar .side-btn:not(.bar-studio):focus-visible {
  padding: 0; border-radius: 16px; background: var(--bg-hover); color: var(--ink);
}
.bar .side-btn:not(.bar-studio) .lbl {
  position: absolute; top: calc(100% + 2px); left: 50%; display: block; pointer-events: none;
  padding: 4px 9px; border-radius: 999px; background: var(--menu); color: var(--ink); box-shadow: var(--shadow);
  font: 500 11px/1 var(--f-sans); white-space: nowrap; will-change: opacity, transform;
  opacity: 0; transform: translateX(-50%) translateY(-4px) scale(0.96);
  transition: opacity 150ms var(--sb-ease), transform 180ms var(--sb-ease);
}
.bar .side-btn:not(.bar-studio) .lbl > span,
.bar .side-btn:not(.bar-studio):hover .lbl > span,
.bar .side-btn:not(.bar-studio):focus-visible .lbl > span {
  display: inline; padding-left: 0; opacity: 1; transform: none; filter: none; transition: none;
}
.bar .side-btn:not(.bar-studio):hover .lbl,
.bar .side-btn:not(.bar-studio):focus-visible .lbl {
  opacity: 1; transform: translateX(-50%) translateY(0) scale(1);
}
.bar .bar-studio {
  margin-right: 0; padding: 0 11px 0 10px; border-radius: 16px; background: transparent; color: var(--fg-2);
  transition: background 180ms var(--sb-ease), color 160ms ease, padding 300ms var(--sb-ease), transform 140ms var(--ease-out);
}
.bar .bar-studio .lbl { grid-template-columns: 1fr; transition: grid-template-columns 300ms cubic-bezier(0.22, 1, 0.36, 1); }
.bar .bar-studio .lbl > span,
.bar .bar-studio:hover .lbl > span,
.bar .bar-studio:focus-visible .lbl > span {
  padding-left: 7px; opacity: 1; transform: none; filter: none;
  transition: padding-left 300ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease, filter 200ms ease;
}
.bar .bar-studio:hover, .bar .bar-studio:focus-visible { padding: 0 11px 0 10px; background: var(--bg-sel); color: var(--ink); }

/* ---------- expandable horizontal Studios picker ---------- */
.studio-sw {
  --st-ease: cubic-bezier(0.22, 1, 0.36, 1);
  --st-w: min(276px, max(168px, calc(100vw - var(--files-w) - 420px)));
  position: relative; display: inline-flex; align-items: center; flex: none;
  height: 32px; margin-right: 4px; border-radius: 16px;
  background: var(--bg-hover);
  -webkit-app-region: no-drag;
  transition: background 220ms var(--st-ease);
}
.bar[data-studios-open="1"] .bar-path {
  opacity: 0; filter: blur(3px); transform: translateY(-2px);
}
.bar .studio-sw[data-open="1"] .bar-studio {
  padding: 0 9px; color: var(--ink);
}
.bar .studio-sw[data-open="1"] .bar-studio .lbl {
  grid-template-columns: 0fr;
}
.bar .studio-sw[data-open="1"] .bar-studio .lbl > span,
.bar .studio-sw[data-open="1"] .bar-studio:hover .lbl > span,
.bar .studio-sw[data-open="1"] .bar-studio:focus-visible .lbl > span {
  padding-left: 0; opacity: 0; filter: blur(2px);
}
.bar .studio-sw[data-open="1"] .bar-studio:hover,
.bar .studio-sw[data-open="1"] .bar-studio:focus-visible {
  padding: 0 9px; background: var(--bg-sel); color: var(--ink);
}
.studio-tray {
  position: relative; flex: none; width: 0; height: 32px; overflow: hidden;
  border-radius: 16px 6px 6px 16px; opacity: 0; visibility: hidden; pointer-events: none;
  transition: width 360ms var(--st-ease), opacity 180ms ease, visibility 0s linear 360ms;
}
.studio-sw[data-open="1"] .studio-tray {
  width: var(--st-w); opacity: 1; visibility: visible; pointer-events: auto;
  transition: width 380ms var(--st-ease), opacity 220ms ease 50ms, visibility 0s;
}
.studio-scroll {
  width: 100%; height: 100%; display: flex; align-items: center;
  overflow-x: auto; overflow-y: hidden; scrollbar-width: none;
  padding: 0 14px; -webkit-app-region: no-drag; cursor: grab;
}
.studio-scroll:active { cursor: grabbing; }
.studio-scroll::-webkit-scrollbar { display: none; }
.studio-scroll[data-studio-edged] {
  -webkit-mask-image: linear-gradient(
    to right,
    transparent 0,
    transparent calc(var(--sl, 0px) * 0.14),
    rgba(0,0,0,.08) calc(var(--sl, 0px) * 0.34),
    rgba(0,0,0,.34) calc(var(--sl, 0px) * 0.56),
    rgba(0,0,0,.72) calc(var(--sl, 0px) * 0.8),
    #000 var(--sl, 0px),
    #000 calc(100% - var(--sr, 0px)),
    rgba(0,0,0,.72) calc(100% - var(--sr, 0px) * 0.8),
    rgba(0,0,0,.34) calc(100% - var(--sr, 0px) * 0.56),
    rgba(0,0,0,.08) calc(100% - var(--sr, 0px) * 0.34),
    transparent calc(100% - var(--sr, 0px) * 0.14),
    transparent 100%
  );
  mask-image: linear-gradient(
    to right,
    transparent 0,
    transparent calc(var(--sl, 0px) * 0.14),
    rgba(0,0,0,.08) calc(var(--sl, 0px) * 0.34),
    rgba(0,0,0,.34) calc(var(--sl, 0px) * 0.56),
    rgba(0,0,0,.72) calc(var(--sl, 0px) * 0.8),
    #000 var(--sl, 0px),
    #000 calc(100% - var(--sr, 0px)),
    rgba(0,0,0,.72) calc(100% - var(--sr, 0px) * 0.8),
    rgba(0,0,0,.34) calc(100% - var(--sr, 0px) * 0.56),
    rgba(0,0,0,.08) calc(100% - var(--sr, 0px) * 0.34),
    transparent calc(100% - var(--sr, 0px) * 0.14),
    transparent 100%
  );
}
.studio-track {
  display: inline-flex; align-items: center; gap: 3px; flex: none;
}
.studio-opt {
  flex: none; display: inline-flex; align-items: center; gap: 6px;
  height: 24px; padding: 0 10px; border-radius: 12px;
  font: 500 12px/1 var(--f-sans); color: var(--fg-2); white-space: nowrap;
  transition: background 160ms var(--st-ease), color 150ms ease, transform 130ms var(--ease-out);
}
.studio-opt:hover, .studio-opt:focus-visible {
  background: var(--surface); color: var(--ink);
}
.studio-opt:active { transform: scale(.97); }
.studio-opt[aria-selected="true"] {
  background: var(--surface); color: var(--ink);
}
.studio-opt-dot {
  width: 4px; height: 4px; border-radius: 50%; background: var(--ink); flex: none;
  opacity: 0; transform: scale(0.4);
  transition: opacity 160ms ease, transform 180ms var(--st-ease);
}
.studio-opt[aria-selected="true"] .studio-opt-dot {
  opacity: 1; transform: scale(1);
}
.studio-veil {
  position: absolute; top: 0; bottom: 0; width: 34px; pointer-events: none; z-index: 2;
}
.studio-veil[data-side="left"] { left: 0; }
.studio-veil[data-side="right"] { right: 0; }
.studio-veil[hidden] { display: none; }
.studio-veil i { position: absolute; inset: 0; }

/* ---------- Branched Menu (ported from React Bits) ---------- */
.files-foot { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px 12px 14px; }
.foot-btns { display: flex; align-items: center; gap: 2px; }
.theme-btn { width: 32px; height: 32px; flex: none; display: grid; place-items: center; border-radius: 16px; color: var(--fg-3); transition: color 120ms, background 120ms; }
.upd-btn { position: relative; }
.upd-btn svg { transition: color 200ms; }
.upd-btn .upd-dot { position: absolute; top: 4px; right: 3px; width: 5px; height: 5px; border-radius: 50%; background: var(--ink); opacity: 0; transform: scale(.4); transition: opacity 260ms var(--ease-out), transform 260ms var(--ease-out); }
.upd-btn[data-ready] { color: var(--ink); }
.upd-btn[data-ready] .upd-dot { opacity: 1; transform: none; animation: breathe 2.4s var(--ease) infinite; }
.upd-btn[data-busy] { color: var(--ink); pointer-events: none; }
.upd-btn[data-busy] svg:not(.upd-ring) { animation: upd-spin 900ms linear infinite; }
.upd-btn .upd-ring { position: absolute; inset: 1px; opacity: 0; transition: opacity 200ms; pointer-events: none; }
.upd-btn .upd-ring circle { fill: none; stroke: var(--ink); stroke-width: 1.3; stroke-linecap: round; stroke-dasharray: calc(var(--upd, 0) * 100) 100; transform: rotate(-90deg); transform-origin: 50% 50%; transition: stroke-dasharray 200ms linear; }
.upd-btn[data-ring] .upd-ring { opacity: .85; }
@keyframes upd-spin { to { transform: rotate(360deg); } }
.theme-btn:hover { background: var(--bg-hover); color: var(--ink); }
.files-body { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
.files-scroll { flex: 1; min-height: 0; overflow: auto; padding: 14px 14px 60px 20px; scroll-behavior: smooth; overscroll-behavior: contain; }
.bm {
  --bm-row: 38px; --bm-indent: 30px; --bm-draw: 400ms; --bm-fold: 300ms;
  position: relative; display: flex; flex-direction: column; padding-left: 14px; font-size: 13px; line-height: 1.2;
}
.bm::before {
  content: ""; position: absolute; top: 8px; bottom: 0; left: 0; width: 1px;
  background: linear-gradient(to bottom, var(--line-2) 0%, var(--line-2) 60%, transparent 100%);
}
.bm-marker {
  position: absolute; top: -1px; left: 0; z-index: 1; width: 1px; height: 16px; background: var(--ink); opacity: 0;
  transition: top 220ms var(--ease-out), opacity 150ms ease;
}
.bm-marker[data-on] { opacity: 1; }
.bm { --bm-ease: cubic-bezier(0.22, 1, 0.36, 1); }
.bm-section { display: grid; grid-template-rows: 1fr; transition: grid-template-rows 520ms var(--bm-ease), opacity 360ms var(--bm-ease), filter 360ms ease, transform 520ms var(--bm-ease); }
.bm-section[data-enter] { animation: bm-sec-in 420ms var(--bm-ease) backwards, bm-blur 420ms ease backwards; }
.bm-section[data-leave] { grid-template-rows: 0fr; opacity: 0; filter: blur(5px); transform: translateX(-8px); pointer-events: none; transition: filter 240ms ease-in, opacity 180ms ease 70ms, grid-template-rows 380ms var(--bm-ease) 90ms, transform 340ms var(--bm-ease); }
@keyframes bm-sec-in { from { grid-template-rows: 0fr; opacity: 0; transform: translateX(-8px); } }
@keyframes bm-blur { from { filter: blur(5px); } }
.bm-sec-in { min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
.bm-head {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; row-gap: 3px; padding: 8px 0; text-align: left; color: var(--fg-3);
  font: 500 13px/1.2 var(--f-sans); transition: color 260ms ease; outline-offset: 0;
}
.bm-head .hl { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bm-head .tag { font: 400 10px/1 var(--f-mono); color: var(--fg-4); font-variant-numeric: tabular-nums; transition: color 300ms ease; }
/* the small line under an agent's name: its model, and the effort it runs at */
.mdl { grid-column: 1 / -1; display: flex; min-width: 0; font: 400 10px/1.2 var(--f-mono); color: var(--fg-4); font-weight: 400; white-space: nowrap; transition: color 260ms ease; }
.mdl:empty { display: none; }
.mdl .m { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.mdl .e { flex: none; }
.mdl .m + .e::before { content: "·"; margin: 0 5px; }
.bm-head:hover .mdl, .bm-head[data-active] .mdl, .bm-root:hover .mdl, .bm-root[data-active] .mdl, .bm-item:hover .mdl, .bm-item[data-active] .mdl { color: var(--fg-3); }
.bm-head.done .tag { color: var(--ink); }
.bm-head[data-active] { color: var(--ink); }
.bm-root-wrap { display: grid; grid-template-rows: 1fr; transition: grid-template-rows 520ms var(--bm-ease), opacity 360ms var(--bm-ease), filter 360ms ease, transform 520ms var(--bm-ease); }
.bm-root-wrap[data-enter] { animation: bm-sec-in 420ms var(--bm-ease) backwards, bm-blur 420ms ease backwards; }
.bm-root-wrap[data-leave] { grid-template-rows: 0fr; opacity: 0; filter: blur(5px); transform: translateX(-8px); pointer-events: none; transition: filter 240ms ease-in, opacity 180ms ease 70ms, grid-template-rows 380ms var(--bm-ease) 90ms, transform 340ms var(--bm-ease); }
.bm-root-in { min-height: 0; overflow: hidden; }
.bm::before { transition: opacity 520ms var(--bm-ease); }
.bm[data-idle]::before { opacity: 0; }
.bm-root { display: grid; grid-template-columns: minmax(0, 1fr); align-content: center; row-gap: 3px; width: 100%; padding: 8px 0; text-align: left; color: var(--ink); font: 600 13px/1.2 var(--f-sans); outline-offset: 0; }
.bm-root .lbl { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bm-section[data-open] .bm-head { color: var(--ink); }
.bm-head:hover { color: var(--ink); }
.bm-body { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 380ms var(--bm-ease); }
.bm-section[data-open] .bm-body { grid-template-rows: 1fr; }
.bm-fold { min-height: 0; overflow: hidden; }
.bm-tree { position: relative; padding: 4px 0; opacity: 0; transition: opacity 260ms ease; }
.bm-section[data-open] .bm-tree { opacity: 1; transition: opacity 320ms ease 80ms; }
.bm-tree::before { content: ""; position: absolute; top: 0; left: 10px; width: 1px; height: 4px; background: var(--line-2); transition: background-color 300ms ease, opacity 300ms ease; }
.bm-tree[data-empty]::before { opacity: 0; }
.bm-section[data-lit] .bm-tree::before { background: var(--ink); }
.bm-row { display: grid; grid-template-rows: 1fr; transition: grid-template-rows 420ms var(--bm-ease), opacity 320ms var(--bm-ease), filter 320ms ease, transform 420ms var(--bm-ease); }
.bm-row[data-enter] { animation: bm-row-in 350ms var(--bm-ease) backwards, bm-blur 350ms ease backwards; }
.bm-row[data-leave] { grid-template-rows: 0fr; opacity: 0; filter: blur(5px); transform: translateX(-10px); pointer-events: none; transition: filter 220ms ease-in, opacity 160ms ease 60ms, grid-template-rows 330ms var(--bm-ease) 80ms, transform 300ms var(--bm-ease); }
@keyframes bm-row-in { from { grid-template-rows: 0fr; opacity: 0; transform: translateX(-10px); } }
.bm-row-in { min-height: 0; overflow: hidden; }
.bm-br { position: absolute; top: 0; left: 0; overflow: visible; pointer-events: none; }
.bm-br path { fill: none; stroke: var(--line-2); stroke-width: 1; stroke-linecap: round; stroke-linejoin: round; transition: stroke 300ms ease, opacity 360ms var(--bm-ease); }
.bm-row.last .bm-br .d { opacity: 0; }
.bm-row[data-on] .bm-br .t, .bm-row[data-on] .bm-br .c, .bm-row[data-pass] .bm-br .t, .bm-row[data-pass] .bm-br .d { stroke: var(--ink); }
.bm-item {
  position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-content: center; align-items: center; column-gap: 8px; row-gap: 3px; width: 100%; height: var(--bm-row);
  padding: 0 0 0 var(--bm-indent); text-align: left; color: var(--fg-3); white-space: nowrap;
  transition: color 260ms ease; outline-offset: -1px;
}
.bm-item:hover { color: var(--ink); }
.bm-item[data-active] { color: var(--ink); font-weight: 500; }
.bm-item .lbl { overflow: hidden; text-overflow: ellipsis; }
.bm-item.working { color: var(--fg-2); }
.bm-item.done { color: var(--fg-4); }
.bm-item.working:hover, .bm-item.working[data-active] { color: var(--ink); }
.bm-item.fresh .lbl::after { content: ""; display: inline-block; width: 3px; height: 3px; border-radius: 50%; background: var(--ink); margin-left: 6px; vertical-align: middle; }
.bm-item .act { display: flex; align-items: center; gap: 5px; max-width: 86px; overflow: hidden; font: 400 10px/1 var(--f-mono); color: var(--fg-4); font-weight: 400; white-space: nowrap; }
.bm-item .act .f { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.bm-item .act i { flex: none;  width: 4px; height: 4px; border-radius: 50%; background: var(--ink); }
.bm-item.working .act i { animation: blink 1.2s steps(2, end) infinite; }
.bm-item.done .act { color: var(--ink); }
@keyframes blink { 50% { opacity: .15; } }

/* ---------- plugins installer (replaces the tree inside .files-body) ---------- */
/* The file list goes out blurring first and fading after, so the blur is seen; it comes back the other way round. */
.files-scroll { transition: opacity 150ms ease 40ms, filter 520ms ease 30ms, transform 420ms var(--ease-out), visibility 0s; }
.files-body[data-plugins] .files-scroll, .files-body[data-designs] .files-scroll, .files-body[data-brain] .files-scroll {
  opacity: 0; filter: blur(6px); transform: translateX(-12px); pointer-events: none; visibility: hidden;
  transition: filter 280ms ease-in, opacity 170ms ease 90ms, transform 320ms var(--ease-out), visibility 0s linear 320ms;
}
.plugins-pane {
  position: absolute; inset: 0; display: flex; flex-direction: column; gap: 10px;
  padding: 14px 14px 14px 20px; background: var(--bg);
  opacity: 0; transform: translateX(14px); visibility: hidden; pointer-events: none;
  transition: opacity 150ms ease 100ms, transform 320ms var(--ease-out), visibility 0s linear 320ms;
}
.plugins-pane:focus { outline: none; }
.files-body[data-plugins] .plugins-pane {
  opacity: 1; transform: none; visibility: visible; pointer-events: auto;
  transition: opacity 150ms ease 20ms, transform 420ms var(--ease-out), visibility 0s;
}
.pl-form { flex: none; }
.pl-field {
  display: flex; align-items: center; gap: 6px; height: 38px; padding: 0 4px 0 14px;
  border-radius: 19px; background: var(--surface);
  transition: box-shadow 240ms ease, background 240ms ease;
}
.pl-field:focus-within { background: var(--bg-sel); }
.pl-input {
  flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; background: transparent;
  color: var(--ink); font: 400 13px/1 var(--f-sans); outline: none;
}
.pl-input::placeholder { color: var(--fg-3); }
.pl-input:disabled { opacity: .5; }
.pl-install {
  flex: none; height: 28px; padding: 0 13px; border-radius: 14px;
  background: var(--ink); color: var(--bg); font: 500 12px/1 var(--f-sans); white-space: nowrap;
  transition: background 200ms ease, opacity 220ms ease, transform 160ms var(--ease-out);
}
.pl-install:hover { background: color-mix(in srgb, var(--ink) 86%, transparent); }
.pl-install:active { transform: scale(.96); }
.pl-install:disabled { opacity: .32; cursor: default; transform: none; }
.pl-install:disabled:hover { background: var(--ink); }
.pl-form[data-busy] .pl-install { opacity: .55; cursor: progress; }
.pl-status { flex: none; min-height: 0; max-height: 48px; overflow-y: auto; scrollbar-width: none; font: 400 11px/16px var(--f-mono); color: var(--fg-3); overflow-wrap: anywhere; }
.pl-mcp-row { flex: none; display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.pl-mcp {
  height: 28px; padding: 0 8px; border-radius: 14px; color: var(--fg-2); white-space: nowrap;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--surface); font: 500 10.5px/1 var(--f-mono);
  transition: color 200ms ease, background 200ms ease;
}
.pl-mcp:hover { color: var(--ink); background: var(--bg-sel); }
.pl-mcp:active { transform: scale(.97); }
.pl-mcp[disabled] { opacity: .45; cursor: default; pointer-events: none; }
.pl-status::-webkit-scrollbar { display: none; width: 0; height: 0; }
/* A marketplace holds several plugins: one row each, the link stays in the field. */
.pl-choose { flex: none; display: flex; flex-direction: column; max-height: 168px; overflow-y: auto; scrollbar-width: none; border-radius: 8px; background: color-mix(in srgb, var(--ink) 5%, transparent); }
.pl-choose::-webkit-scrollbar { display: none; width: 0; height: 0; }
.pl-choose[hidden] { display: none; }
.pl-pick { display: flex; flex-direction: column; gap: 1px; align-items: flex-start; padding: 7px 10px; text-align: left; color: var(--fg-2); transition: background 140ms ease, color 140ms ease; }
.pl-pick:hover, .pl-pick:focus-visible { background: var(--bg-sel); color: var(--ink); outline: none; }
.pl-pick:disabled { opacity: .42; cursor: default; background: none; color: var(--fg-3); }
.pl-pick-name { font: 500 12px/16px var(--f-sans); }
.pl-pick-desc { font: 400 10.5px/14px var(--f-mono); color: var(--fg-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.pl-status:empty { display: none; }
.pl-status[data-kind="error"], .pl-status[data-kind="load-error"] { color: #ff5a5f; }
.pl-status[data-kind="progress"]::before {
  content: ""; display: inline-block; width: 4px; height: 4px; margin: 0 7px 1px 0; border-radius: 50%;
  background: var(--ink); vertical-align: middle; animation: pl-pulse 1.2s var(--ease) infinite;
}
@keyframes pl-pulse { 50% { opacity: .22; } }
.pl-list { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; }
.pl-list::-webkit-scrollbar { display: none; width: 0; height: 0; }
.pl-list[hidden], .pl-empty[hidden] { display: none; }
.pl-row { display: flex; flex-direction: column; gap: 5px; padding: 11px 0 12px; animation: pl-in 260ms var(--ease-out) both, pl-blur 260ms ease both; }
@keyframes pl-in { from { opacity: 0; transform: translateY(3px); } }
@keyframes pl-blur { from { filter: blur(3.5px); } }
.pl-top { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.pl-name {
  flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--ink); font: 500 13px/1.35 var(--f-sans);
  background: none; border: 0; padding: 0; margin: 0; text-align: left; cursor: pointer;
}
.pl-name:hover, .pl-name:focus-visible { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
.pl-name:focus-visible { outline: none; }
.pl-tag {
  flex: none; padding: 2px 6px 1px; border-radius: 999px; background: var(--surface);
  color: var(--fg-3); font: 500 8.5px/1 var(--f-mono); letter-spacing: .06em;
}
.pl-tag[hidden] { display: none; }
.pl-ver {
  flex: none; max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--fg-4); font: 400 10px/1 var(--f-mono); font-variant-numeric: tabular-nums;
}
.pl-sub { display: flex; align-items: center; gap: 7px; min-width: 0; }
.pl-dot { flex: none; width: 5px; height: 5px; border-radius: 50%; background: var(--fg-4); transition: background 240ms ease; }
.pl-row[data-state="enabled"] .pl-dot { background: var(--ink); }
.pl-row[data-state="error"] .pl-dot { background: #ff5a5f; }
.pl-row[data-state="busy"] .pl-dot { background: var(--ink); animation: pl-pulse 1.2s var(--ease) infinite; }
.pl-state {
  flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--fg-3); font: 400 10px/1 var(--f-mono);
}
.pl-row[data-state="error"] .pl-state { color: #ff5a5f; }
.pl-actions { flex: none; display: flex; align-items: center; gap: 2px; }
.pl-toggle {
  position: relative; flex: none; width: 30px; height: 18px; border-radius: 9px;
  background: var(--bg-hover);
  transition: background 240ms var(--ease-out), opacity 200ms ease;
}
.pl-toggle i {
  position: absolute; top: 3px; left: 3px; width: 12px; height: 12px; border-radius: 50%;
  background: var(--fg-3); transition: transform 260ms var(--ease-out), background 240ms ease;
}
.pl-toggle[aria-checked="true"] { background: var(--ink); box-shadow: none; }
.pl-toggle[aria-checked="true"] i { transform: translateX(12px); background: var(--bg); }
.pl-toggle:hover { background: var(--bg-sel); }
.pl-toggle[aria-checked="true"]:hover { background: var(--ink); opacity: .9; }
.pl-toggle:disabled { opacity: .4; cursor: default; }
.pl-remove {
  flex: none; display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%;
  color: var(--fg-4); transition: color 200ms ease, background 200ms ease, transform 160ms var(--ease-out), opacity 200ms ease;
}
.pl-remove:hover, .pl-remove:focus-visible { color: var(--ink); background: var(--bg-hover); }
.pl-remove:active { transform: scale(.9); }
.pl-remove:disabled { opacity: .35; cursor: default; pointer-events: none; }
.pl-err { color: #ff5a5f; font: 400 10.5px/1.4 var(--f-mono); overflow-wrap: anywhere; }
.pl-err[hidden] { display: none; }
.pl-empty {
  flex: 1; display: flex; align-items: flex-start; justify-content: center; padding-top: 26px;
  color: var(--fg-3); font: 400 11px/1 var(--f-mono); letter-spacing: .01em; text-align: center;
}
.pl-topic {
  flex: none; align-self: flex-start; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  padding: 2px 0; color: var(--fg-3); font: 400 10px/1 var(--f-mono); text-decoration: none;
  transition: color 200ms ease;
}
.pl-topic:hover, .pl-topic:focus-visible { color: var(--ink); }
@media (max-width: 980px) {
  .plugins-pane { padding: 12px 10px 12px 14px; gap: 8px; }
  .pl-field { height: 36px; padding-left: 10px; }
  .pl-input { font-size: 12.5px; }
  .pl-install { padding: 0 10px; }
  .pl-name { font-size: 12.5px; }
}

/* ---------- design library: the same column, a tree with pictures ---------- */
.design-pane {
  position: absolute; inset: 0; display: flex; flex-direction: column;
  padding: 12px 10px 8px 14px; background: var(--bg);
  opacity: 0; transform: translateX(14px); visibility: hidden; pointer-events: none;
  transition: opacity 150ms ease 100ms, transform 320ms var(--ease-out), visibility 0s linear 320ms;
}
.design-pane:focus { outline: none; }
.files-body[data-designs] .design-pane {
  opacity: 1; transform: none; visibility: visible; pointer-events: auto;
  transition: opacity 150ms ease 20ms, transform 420ms var(--ease-out), visibility 0s;
}
.ds-top { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 4px 10px 6px; }
.ds-title { color: var(--fg-2); font: 500 12px/1 var(--f-sans); letter-spacing: .01em; }
.ds-create {
  flex: none; height: 26px; padding: 0 11px; border-radius: 13px; background: var(--surface); color: var(--fg-2);
  font: 500 10.5px/1 var(--f-mono); white-space: nowrap;
  transition: color 200ms ease, background 200ms ease, transform 160ms var(--ease-out);
}
.ds-create:hover { color: var(--ink); background: var(--bg-sel); }
.ds-create:active { transform: scale(.96); }
.ds-list { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; padding-bottom: 12px; }
.ds-list::-webkit-scrollbar { display: none; width: 0; height: 0; }
.ds-sec { display: flex; flex-direction: column; }
.ds-sec + .ds-sec { margin-top: 3px; }
.ds-sec-head {
  display: flex; align-items: center; gap: 7px; width: 100%; height: 30px; padding: 0 6px;
  color: var(--fg-3); font: 500 9.5px/1 var(--f-mono); letter-spacing: .1em; text-transform: uppercase;
  transition: color 180ms ease;
}
.ds-sec-head:hover { color: var(--fg-2); }
.ds-chev { display: inline-flex; transition: transform 220ms var(--ease-out); }
.ds-sec[data-open="false"] .ds-chev { transform: rotate(-90deg); }
.ds-sec[data-open="false"] .ds-rows { display: none; }
.ds-count { margin-left: auto; color: var(--fg-4); font-variant-numeric: tabular-nums; letter-spacing: 0; }
.ds-rows { display: flex; flex-direction: column; gap: 2px; }
.ds-row {
  display: flex; align-items: center; gap: 10px; width: 100%; padding: 5px 8px 5px 6px;
  border-radius: 10px; text-align: left; transition: background 180ms ease;
}
.ds-row:hover, .ds-row:focus-visible { background: var(--bg-hover); }
.ds-thumb {
  flex: none; width: 54px; height: 34px; border-radius: 6px; object-fit: cover; display: block;
  background: var(--surface);
}
.ds-thumb[data-none] { opacity: .35; }
.ds-row-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ds-name {
  color: var(--ink); font: 500 12px/1.25 var(--f-sans);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.ds-sub { color: var(--fg-3); font: 400 9.5px/1.2 var(--f-mono); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ds-x {
  flex: none; display: grid; place-items: center; width: 20px; height: 20px; margin-left: 4px; border-radius: 50%;
  color: var(--fg-4); opacity: 0; transition: opacity 160ms ease, color 160ms ease, background 160ms ease;
}
.ds-row:hover .ds-x, .ds-row:focus-visible .ds-x, .ds-x:focus-visible { opacity: 1; }
.ds-x:hover { color: var(--ink); background: var(--bg-sel); }
.ds-hint { padding: 6px 8px 8px; color: var(--fg-4); font: 400 10px/1.5 var(--f-mono); }
.ds-empty { flex: 1; display: flex; align-items: flex-start; justify-content: center; padding-top: 26px; color: var(--fg-3); font: 400 11px/1 var(--f-mono); }
.ds-empty[hidden] { display: none; }

/* While a pane of the left column opens, what is in it comes into focus one piece after another
   (motion.js sets data-enter on the pane for a moment). The pane itself blurs in and out as a whole. */
/* The blur is on what is in a pane, not on the pane: a blurred box with a solid background gets soft, see-through
   borders, which shows as a hard seam against the window and the card. */
.plugins-pane > :not(.edge-veil), .design-pane > :not(.edge-veil), .brain-pane > :not(.edge-veil) {
  filter: blur(6px); transition: filter 280ms ease-in;
}
.files-body[data-plugins] .plugins-pane > :not(.edge-veil), .files-body[data-designs] .design-pane > :not(.edge-veil), .files-body[data-brain] .brain-pane > :not(.edge-veil) {
  filter: none; transition: filter 520ms ease 20ms;
}
@keyframes pane-in { from { opacity: 0; transform: translateX(16px); } }
@keyframes pane-blur { from { filter: blur(6px); } }
.plugins-pane[data-enter] > * {
  animation: pane-in 280ms var(--ease-out) backwards, pane-blur 640ms ease backwards;
  animation-delay: calc(50ms + (var(--b, 0) + var(--r, 0)) * 28ms);
}
/* The Design pane has a dozen rows or more, and each blurring on its own inside a list that blurs as a whole made opening it
   the most expensive thing the window does (the GPU re-blurs every row, every frame). Its rows slide and fade in one after
   another (cheap, no re-blur); the list as a whole still comes into focus. */
.design-pane[data-enter] .ds-top, .design-pane[data-enter] .ds-sec-head, .design-pane[data-enter] .ds-row, .design-pane[data-enter] .ds-hint {
  animation: pane-in 280ms var(--ease-out) backwards;
  animation-delay: calc(50ms + (var(--b, 0) + var(--r, 0)) * 28ms);
}
.ds-sec:nth-child(2) { --b: 5; }
.ds-sec:nth-child(3) { --b: 10; }
.ds-sec:nth-child(n+4) { --b: 14; }
.ds-sec-head { --r: 0; }
.ds-row:nth-child(1) { --r: 1; } .ds-row:nth-child(2) { --r: 2; } .ds-row:nth-child(3) { --r: 3; } .ds-row:nth-child(4) { --r: 4; }
.ds-row:nth-child(5) { --r: 5; } .ds-row:nth-child(6) { --r: 6; } .ds-row:nth-child(7) { --r: 7; } .ds-row:nth-child(8) { --r: 8; }
.ds-row:nth-child(n+9) { --r: 9; }
.plugins-pane > :nth-child(2) { --r: 1; } .plugins-pane > :nth-child(3) { --r: 2; } .plugins-pane > :nth-child(4) { --r: 3; }
.plugins-pane > :nth-child(5) { --r: 4; } .plugins-pane > :nth-child(6) { --r: 5; } .plugins-pane > :nth-child(n+7) { --r: 6; }

/* the large preview that follows the pointer */
.ds-peek {
  position: fixed; left: 0; top: 0; z-index: 90; width: 384px;
  border-radius: 12px; overflow: hidden; pointer-events: none; background: #0b0b0c;
  opacity: 0; filter: blur(5px); transform: translate3d(-9999px, -9999px, 0);
  transition: opacity 170ms ease, filter 220ms ease, transform 120ms var(--ease-out);
  box-shadow: 0 22px 60px rgba(0,0,0,.5), 0 2px 8px rgba(0,0,0,.4);
}
.ds-peek[data-on] { opacity: 1; filter: none; }
.ds-peek img { width: 100%; height: auto; display: block; min-height: 120px; background: #0b0b0c; }
.ds-peek-meta { display: flex; align-items: center; gap: 5px; padding: 8px 11px 9px; color: rgba(255,255,255,.6); font: 400 9.5px/1 var(--f-mono); }
.ds-peek-meta:empty { display: none; }
.ds-peek-meta .sw { flex: none; width: 12px; height: 12px; border-radius: 50%; }
.ds-peek-meta .fn { margin-left: auto; padding-left: 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
@media (max-width: 980px) {
  .design-pane { padding: 10px 8px 8px 12px; }
  .ds-thumb { width: 46px; height: 29px; }
  .ds-name { font-size: 12px; }
  .ds-peek { width: 320px; }
}

/* stage */
.stage { grid-column: 2 / 4; grid-row: 1; position: relative; min-width: 0; min-height: 0; overflow: hidden; background: color-mix(in srgb, var(--pane), light-dark(var(--pane), #000) var(--orb-mix, 0%)); border-top-left-radius: 14px; transition: opacity 220ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s; }
.app[data-browser] .stage,
.app[data-managers] .stage { opacity: 0; visibility: hidden; pointer-events: none; transition: opacity 180ms ease 40ms, visibility 0s linear 220ms; }
.stage canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.stage.gl #cv { opacity: 0; }
.stage[data-orb-only] #glv { visibility: hidden; }
.stage[data-orb-only] #cv { opacity: 0; }
.agent-orb { position: absolute; top: 0; left: 0; width: 504px; height: 504px; pointer-events: none; transform-origin: 0 0; }

/* built-in browser pane (replaces middle stage; zero outlines, monochrome) */
.browser-pane {
  --bw-ease: cubic-bezier(0.22, 1, 0.36, 1);
  grid-column: 2; grid-row: 1; position: relative; z-index: 2; min-width: 0; min-height: 0;
  display: flex; flex-direction: column; overflow: hidden;
  border-top-left-radius: 14px; border-top-right-radius: 14px; background: var(--pane);
  opacity: 0; transform: translateY(8px) scale(0.992); visibility: hidden; pointer-events: none;
  will-change: opacity, transform;
  transition: opacity 150ms ease, transform 180ms var(--bw-ease), visibility 0s linear 180ms;
}
.app[data-browser] .browser-pane {
  opacity: 1; transform: none; visibility: visible; pointer-events: auto;
  transition: opacity 200ms var(--bw-ease), transform 220ms var(--bw-ease), visibility 0s;
}
.bw-head { flex: none; display: flex; align-items: center; gap: 4px; height: 38px; padding: 5px 8px 5px 10px; background: var(--pane); }
.bw-tabs {
  flex: 0 1 auto; min-width: 0; display: flex; align-items: center; gap: 4px;
  overflow-x: auto; scrollbar-width: none;
}
.bw-tabs[data-sl]:not([data-sr]) {
  -webkit-mask-image: linear-gradient(to right, transparent 0, #000 14px, #000 100%);
  mask-image: linear-gradient(to right, transparent 0, #000 14px, #000 100%);
}
.bw-tabs[data-sr]:not([data-sl]) {
  -webkit-mask-image: linear-gradient(to right, #000 0, #000 calc(100% - 14px), transparent 100%);
  mask-image: linear-gradient(to right, #000 0, #000 calc(100% - 14px), transparent 100%);
}
.bw-tabs[data-sl][data-sr] {
  -webkit-mask-image: linear-gradient(to right, transparent 0, #000 14px, #000 calc(100% - 14px), transparent 100%);
  mask-image: linear-gradient(to right, transparent 0, #000 14px, #000 calc(100% - 14px), transparent 100%);
}
.bw-tabs::-webkit-scrollbar { display: none; }
.bw-tab {
  position: relative; flex: 0 1 156px; width: 156px; min-width: 84px; height: 28px;
  display: flex; align-items: center; gap: 6px; padding: 0 5px 0 10px; overflow: hidden;
  border: 0; outline: none; border-radius: 10px; background: transparent; color: var(--fg-3);
  font: 500 11.5px/16px var(--f-sans); text-align: left; cursor: pointer; user-select: none;
  transition: background 150ms var(--bw-ease), color 150ms ease, max-width 130ms var(--bw-ease), padding 130ms var(--bw-ease), margin 130ms var(--bw-ease), opacity 110ms ease;
}
.bw-tab[data-enter] { animation: bw-tab-in 160ms var(--bw-ease) both; }
@keyframes bw-tab-in { from { opacity: 0; transform: translateY(3px) scale(0.96); } }
.bw-tab[data-closing] {
  flex: 0 0 auto; max-width: 0 !important; min-width: 0 !important; padding: 0 !important; margin-right: -4px;
  opacity: 0 !important; pointer-events: none;
}
.bw-tab:hover { background: color-mix(in srgb, var(--ink) 5%, transparent); color: var(--fg-2); }
.bw-tab[aria-selected="true"] { background: color-mix(in srgb, var(--ink) 9.5%, transparent); color: var(--ink); }
.bw-tab-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--fg-3); opacity: 0.45; pointer-events: none; transition: background 150ms ease, opacity 150ms ease; }
.bw-tab[aria-selected="true"] .bw-tab-dot { background: var(--ink); opacity: 0.85; }
.bw-tab[data-loading] .bw-tab-dot { animation: breathe 1.1s var(--ease) infinite; opacity: 1; }
.bw-tab-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; pointer-events: none; }
.bw-tab-x {
  flex: none; width: 20px; height: 20px; display: grid; place-items: center; border: 0; outline: none; border-radius: 50%;
  background: transparent; color: var(--fg-3); opacity: 0; cursor: pointer;
  transition: opacity 130ms ease, background 130ms ease, color 130ms ease;
}
.bw-tab-x svg, .bw-btn svg { pointer-events: none; }
.bw-tab:hover .bw-tab-x, .bw-tab[aria-selected="true"] .bw-tab-x, .bw-tab-x:focus-visible { opacity: 0.68; }
.bw-tab-x:hover { opacity: 1 !important; background: color-mix(in srgb, var(--ink) 12%, transparent); color: var(--ink); }
.bw-btn {
  flex: none; width: 28px; height: 28px; display: grid; place-items: center; border: 0; outline: none;
  border-radius: 14px; background: transparent; color: var(--fg-3);
  transition: background 170ms var(--bw-ease), color 150ms ease, transform 130ms var(--bw-ease);
}
.bw-btn:hover:not(:disabled), .bw-btn:focus-visible:not(:disabled) { background: color-mix(in srgb, var(--ink) 7%, transparent); color: var(--ink); }
.bw-btn:active:not(:disabled) { transform: scale(0.94); }
.bw-btn:disabled { opacity: 0.3; cursor: default; }
.bw-bar { position: relative; flex: none; display: flex; align-items: center; gap: 4px; height: 40px; padding: 2px 10px 6px; background: var(--pane); }
.bw-bar::after {
  content: ""; position: absolute; left: 14px; right: 14px; bottom: 0; height: 1.5px; border-radius: 1px; pointer-events: none;
  background: linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--ink) 55%, transparent) 50%, transparent 100%);
  background-size: 200% 100%; opacity: 0; transition: opacity 240ms ease;
}
.bw-bar[data-loading]::after { opacity: 1; animation: bw-load 1.2s linear infinite; }
@keyframes bw-load { from { background-position: 100% 0; } to { background-position: -100% 0; } }
.bw-omnibox {
  flex: 1; min-width: 0; height: 30px; margin: 0 4px; padding: 0 11px;
  display: flex; align-items: center; gap: 7px; border-radius: 15px;
  background: color-mix(in srgb, var(--ink) 4.5%, transparent); transition: background 180ms var(--bw-ease);
}
.bw-omnibox:focus-within { background: color-mix(in srgb, var(--ink) 7.5%, transparent); }
.bw-site-ico { flex: none; display: inline-flex; color: var(--fg-3); }
.bw-url {
  flex: 1; min-width: 0; height: 100%; border: 0; outline: none; background: transparent;
  color: var(--fg-2); font: 400 12px/18px var(--f-mono);
}
.bw-url:focus { color: var(--ink); }
.bw-url::placeholder { color: var(--fg-3); }
.bw-ai {
  flex: none; display: inline-flex; align-items: center; gap: 5px; height: 20px; padding: 0 8px;
  border-radius: 10px; background: color-mix(in srgb, var(--ink) 8%, transparent); color: var(--ink); font: 500 10.5px/1 var(--f-sans);
}
.bw-ai[hidden] { display: none; }
.bw-view { flex: 1; min-height: 0; overflow: hidden; background: var(--pane); }
.bar-nav .side-btn[aria-pressed="true"] { background: var(--bg-hover); color: var(--ink); }

/* YouTube Music: takes the chat column while its button is on, framed like a phone app.
   The page itself is a native view laid over .ytm-view, so the frame around it is all the HTML here draws. */
.ytm-nav .ytm-ico * { transition: fill 260ms ease, stroke 260ms ease; }
.ytm-nav[data-playing] .ytm-disc { fill: #ff0033; stroke: #ff0033; }
.ytm-nav[data-playing] .ytm-ring { stroke: #fff; }
.ytm-nav[data-playing] .ytm-play { fill: #fff; }
.ytm-pane {
  --ytm-ease: cubic-bezier(0.22, 1, 0.36, 1);
  grid-column: 3; grid-row: 1; position: relative; z-index: 4; min-width: 0; min-height: 0;
  display: flex; flex-direction: column; padding: 4px 12px 12px; background: transparent;
  opacity: 0; transform: translateY(8px) scale(0.992); visibility: hidden; pointer-events: none;
  will-change: opacity, transform;
  transition: opacity 150ms ease, transform 180ms var(--ytm-ease), visibility 0s linear 180ms;
}
.app[data-ytm] .ytm-pane {
  opacity: 1; transform: none; visibility: visible; pointer-events: auto;
  transition: opacity 200ms var(--ytm-ease), transform 220ms var(--ytm-ease), visibility 0s;
}
.app[data-ytm] .chat { opacity: 0; visibility: hidden; pointer-events: none; transition: opacity 140ms ease, visibility 0s linear 160ms; }
.app[data-browser] .ytm-pane { background: var(--bg); }
.ytm-phone { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 0 7px; }
.ytm-top { flex: none; display: flex; align-items: center; gap: 4px; height: 46px; padding: 0 3px; }
.ytm-btn {
  flex: none; width: 32px; height: 32px; display: grid; place-items: center; border-radius: 50%; color: var(--fg-2);
  transition: background 150ms var(--ytm-ease), color 150ms ease, opacity 150ms ease, transform 160ms var(--ease-out);
}
.ytm-btn svg, .ytm-brand svg { pointer-events: none; }
.ytm-btn:hover:not(:disabled), .ytm-btn:focus-visible { background: var(--bg-hover); color: var(--ink); }
.ytm-btn:active:not(:disabled) { transform: scale(0.94); }
.ytm-btn:disabled { opacity: 0.32; cursor: default; }
.ytm-brand {
  flex: 1; min-width: 0; height: 32px; display: flex; align-items: center; justify-content: center; gap: 8px;
  border-radius: 16px; color: var(--ink); font: 600 13.5px/1 var(--f-sans); letter-spacing: -0.01em;
  transition: background 150ms var(--ytm-ease), transform 160ms var(--ease-out);
}
.ytm-brand span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ytm-brand:hover, .ytm-brand:focus-visible { background: var(--bg-hover); }
.ytm-brand:active { transform: scale(0.98); }
.ytm-shield {
  flex: none; display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 8px 0 7px; border-radius: 11px;
  background: color-mix(in srgb, var(--ink) 6%, transparent); color: var(--fg-3); font: 500 10.5px/1 var(--f-sans); font-variant-numeric: tabular-nums;
  transition: color 200ms ease, background 200ms ease;
}
.ytm-shield[data-hit] { color: var(--fg-2); }
/* the page has no background of its own; on the light theme its white text needs a dark screen under it */
.ytm-screen { position: relative; flex: 1; min-height: 0; border-radius: 22px; overflow: hidden; background: light-dark(#0a0a0a, transparent); }
.ytm-view { position: absolute; inset: 0; }
.ytm-splash { position: absolute; inset: 0; display: grid; place-items: center; transition: opacity 260ms ease; }
.ytm-splash svg { animation: ytm-pulse 1.6s var(--ease) infinite; }
.ytm-pane[data-ready] .ytm-splash { opacity: 0; }
.ytm-pane[data-ready] .ytm-splash svg { animation: none; }
@keyframes ytm-pulse { 50% { opacity: 0.45; transform: scale(0.94); } }
.ytm-home-ind { flex: none; height: 17px; display: grid; place-items: center; }
.ytm-home-ind i { width: 96px; height: 4px; border-radius: 2px; background: var(--line-2); }
@media (prefers-reduced-motion: reduce) { .ytm-splash svg { animation: none; } }


/* chat */
@keyframes breathe { 50% { opacity: .3; } }
.log { flex: 1; overflow: auto; padding: 4px 18px 20px; display: flex; flex-direction: column; gap: 13px; overflow-anchor: none; }
.files-scroll, .log, .pb-input { scrollbar-width: none; }
.files-scroll::-webkit-scrollbar, .log::-webkit-scrollbar, .pb-input::-webkit-scrollbar { display: none; width: 0; height: 0; }

/* chat stage: the log and the history tree share one cell and cross-fade */
.chat-stage { --cs-ease: cubic-bezier(0.22, 1, 0.36, 1); flex: 1; min-height: 0; display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); }
.chat-stage > .log, .chat-stage > .hist {
  grid-area: 1 / 1; min-height: 0;
  transition: opacity 340ms var(--cs-ease), filter 340ms ease, transform 460ms var(--cs-ease), visibility 0s linear 0s;
}
.chat-modes {
  grid-area: 1 / 1; align-self: end; z-index: 1;
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px;
  padding: 0 14px 4px;
  opacity: 0; filter: blur(4px); transform: translateY(8px) scale(0.985); visibility: hidden; pointer-events: none;
  transition: opacity 160ms ease, filter 180ms ease, transform 200ms var(--cs-ease), visibility 0s linear 180ms;
}
.app[data-studio="design"] .chat-stage[data-empty="1"] .chat-modes {
  opacity: 1; filter: none; transform: none; visibility: visible; pointer-events: auto;
  transition: opacity 260ms var(--cs-ease), filter 260ms ease, transform 300ms var(--cs-ease), visibility 0s;
}
.cm-btn {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 7px;
  height: auto; min-height: 76px; padding: 6px 4px; border: 0; outline: none; border-radius: 16px;
  background: transparent; color: var(--fg-3); cursor: pointer;
}
.cm-ico {
  display: grid; place-items: center; width: 52px; height: 48px; border-radius: 15px;
  background: color-mix(in srgb, var(--cm) 14%, var(--bg-raise));
  color: var(--cm);
  transition: transform 200ms var(--cs-ease), background 180ms ease, box-shadow 220ms var(--cs-ease);
}
.cm-ico svg { width: 25px; height: 25px; }
.cm-lbl {
  font: 500 11.5px/1 var(--f-sans); letter-spacing: -0.005em; color: var(--fg-3);
  white-space: nowrap; transition: color 160ms ease;
}
.cm-btn:hover .cm-ico,
.cm-btn:focus-visible .cm-ico {
  background: color-mix(in srgb, var(--cm) 22%, var(--surface));
  transform: translateY(-2px) scale(1.04);
  box-shadow: 0 8px 20px -10px color-mix(in srgb, var(--cm) 55%, transparent);
}
.cm-btn:hover .cm-lbl,
.cm-btn:focus-visible .cm-lbl { color: var(--ink); }
.cm-btn:active .cm-ico { transform: scale(0.95); }
.cm-btn[aria-pressed="true"] .cm-ico {
  background: color-mix(in srgb, var(--cm) 26%, var(--surface));
  transform: translateY(-1px) scale(1.04);
  box-shadow: 0 8px 22px -8px color-mix(in srgb, var(--cm) 70%, transparent);
}
.cm-btn[aria-pressed="true"] .cm-lbl { color: var(--ink); font-weight: 600; }
.chat-stage[data-history] > .log, .chat-stage:not([data-history]) > .hist {
  opacity: 0; filter: blur(2px); visibility: hidden; pointer-events: none;
  transition: opacity 260ms ease, filter 260ms ease, transform 460ms var(--cs-ease), visibility 0s linear 460ms;
}
.chat-stage[data-history] > .log { transform: translateX(-10px); }
.chat-stage:not([data-history]) > .hist { transform: translateX(10px); }
.hist { overflow: auto; overscroll-behavior: contain; padding: 4px 20px 28px 18px; scrollbar-width: none;
  -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 10px, #000 calc(100% - 28px), transparent 100%);
  mask-image: linear-gradient(to bottom, transparent 0, #000 10px, #000 calc(100% - 28px), transparent 100%); }
.hist::-webkit-scrollbar { display: none; width: 0; height: 0; }
.hm-find { display: block; width: 100%; margin: 2px 0 8px; padding: 7px 12px; border: 0; border-radius: 9px; background: color-mix(in srgb, var(--ink) 4%, transparent); color: var(--ink); text-align: right; font: 400 13px/1.2 var(--f-sans); outline: none; transition: background 180ms; -webkit-appearance: none; appearance: none; }
.hm-find::placeholder { color: var(--fg-4); }
.hm-find:focus { background: color-mix(in srgb, var(--ink) 7%, transparent); }
.hm-find::-webkit-search-cancel-button { display: none; }
.chat-actions .side-btn[aria-pressed="true"] { color: var(--ink); }
.side-nav .side-btn[aria-pressed="true"] { color: var(--ink); background: var(--bg-hover); }

/* history tree: the agent tree, mirrored (trunk on the right) */
.hm { --hm-ease: cubic-bezier(0.22, 1, 0.36, 1); position: relative; display: flex; flex-direction: column; padding-right: 14px; font-size: 13px; line-height: 1.2; }
.hm::before {
  content: ""; position: absolute; top: 8px; bottom: 0; right: 0; width: 1px;
  background: linear-gradient(to bottom, var(--line-2) 0%, var(--line-2) 60%, transparent 100%);
  transition: opacity 520ms var(--hm-ease);
}
.hm[data-empty]::before { opacity: 0; }
.hm-section[data-enter] { animation: hm-sec-in 400ms var(--hm-ease) backwards, hm-blur 400ms ease backwards; }
@keyframes hm-sec-in { from { opacity: 0; transform: translateX(8px); } }
@keyframes hm-blur { from { filter: blur(5px); } }
.hm-head {
  display: flex; flex-direction: row-reverse; align-items: baseline; gap: 10px; width: 100%; padding: 8px 0;
  text-align: right; color: var(--fg-3); font: 500 13px/1.2 var(--f-sans); transition: color 260ms ease; outline-offset: 0;
}
.hm-head .hl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hm-head .tag { flex: none; font: 400 10px/1 var(--f-mono); color: var(--fg-4); font-variant-numeric: tabular-nums; }
.hm-section[data-open] .hm-head, .hm-head:hover { color: var(--ink); }
.hm-body { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 380ms var(--hm-ease); }
.hm-section[data-open] .hm-body { grid-template-rows: 1fr; }
.hm-fold { min-height: 0; overflow: hidden; }
.hm-tree { position: relative; padding: 4px 0; opacity: 0; transition: opacity 260ms ease; }
.hm-section[data-open] .hm-tree { opacity: 1; transition: opacity 320ms ease 80ms; }
.hm-tree::before { content: ""; position: absolute; top: 0; right: 10px; width: 1px; height: 4px; background: var(--line-2); }
.hm-row { display: grid; grid-template-rows: 1fr; }
.hm-row[data-enter] { animation: hm-row-in 350ms var(--hm-ease) backwards, hm-blur 350ms ease backwards; }
@keyframes hm-row-in { from { grid-template-rows: 0fr; opacity: 0; transform: translateX(10px); } }
.hm-row-in { min-height: 0; overflow: hidden; }
.hm-br { position: absolute; top: 0; right: 0; overflow: visible; pointer-events: none; transform: scaleX(-1); }
.hm-br path { fill: none; stroke: var(--line-2); stroke-width: 1; stroke-linecap: round; stroke-linejoin: round; transition: stroke 300ms ease, opacity 360ms var(--hm-ease); }
.hm-row.last .hm-br .d { opacity: 0; }
.hm-item {
  position: relative; display: flex; flex-direction: row-reverse; align-items: center; gap: 10px; width: 100%; height: 28px;
  padding: 0 30px 0 0; text-align: right; color: var(--fg-3); white-space: nowrap; transition: color 260ms ease; outline-offset: -1px;
}
.hm-item .lbl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.hm-item .when { flex: none; font: 400 10px/1 var(--f-mono); color: var(--fg-4); font-variant-numeric: tabular-nums; transition: color 260ms ease; }
.hm-item:hover, .hm-item[data-active] { color: var(--ink); }
.hm-item[data-active] { font-weight: 500; }
.hm-item:hover .when, .hm-item[data-active] .when { color: var(--fg-3); }
.hm-item:hover .hm-br .t, .hm-item:hover .hm-br .c, .hm-item[data-active] .hm-br .t, .hm-item[data-active] .hm-br .c { stroke: var(--ink); }
.msg { max-width: 90%; font-size: 12.5px; line-height: 1.52; animation: rise 300ms var(--ease) both, rise-blur 520ms ease both; }
.msg.me { position: relative; align-self: flex-end; padding-right: 13px; color: var(--ink); text-align: right; }
.msg.me::before { content: ""; position: absolute; top: 0; bottom: 0; right: 0; width: 1px; background: linear-gradient(to bottom, transparent 0%, color-mix(in srgb, var(--ink) 65%, transparent) 30%, color-mix(in srgb, var(--ink) 65%, transparent) 70%, transparent 100%); transform: scaleX(0.45); transform-origin: right center; }
.msg.me .secret { display: inline; padding: 0 5px; border-radius: 5px; font: 400 0.92em/1.5 var(--f-mono); color: var(--fg-2); background: color-mix(in srgb, var(--ink) 9%, transparent); cursor: pointer; transition: background 140ms, color 140ms; overflow-wrap: anywhere; white-space: pre-wrap; text-align: left; }
.msg.me .secret:hover { color: var(--ink); background: color-mix(in srgb, var(--ink) 15%, transparent); }
.msg.me .secret:not([data-hidden]) { color: var(--ink); background: color-mix(in srgb, #f85149 16%, transparent); }
.msg.me .files-att { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; margin-top: 6px; }
.msg.me .files-att span { font: 400 11px/18px var(--f-mono); color: var(--fg-2); padding: 0 6px; background: color-mix(in srgb, var(--ink) 7%, transparent); border-radius: 9px; }
/* a note written while the agent works: dim with a breathing dot until the agent has it, then a tick; a dash when the turn ended without it */
.msg.me[data-note] { transition: opacity 360ms ease; }
.msg.me[data-note="sent"] { opacity: .55; }
.msg.me[data-note="unread"] { opacity: .5; }
.msg.me[data-note]::after { content: ""; position: absolute; left: -17px; top: .62em; animation: note-in 280ms var(--ease) both; }
.msg.me[data-note="sent"]::after { width: 5px; height: 5px; margin: 1px 0 0 1px; border-radius: 50%; background: var(--fg-3); animation: breathe 2.2s var(--ease) infinite; }
.msg.me[data-note="read"]::after { width: 8px; height: 4px; border-left: 1.5px solid var(--fg-2); border-bottom: 1.5px solid var(--fg-2); transform: rotate(-45deg); }
.msg.me[data-note="unread"]::after { width: 7px; height: 1.5px; margin-top: 2px; background: var(--fg-3); }
@keyframes note-in { from { opacity: 0; } }
.msg.zen { position: relative; align-self: stretch; padding-left: 13px; color: var(--ink); font-size: 12.5px; line-height: 1.52; }
.msg.zen code { padding: 0 4px; border-radius: 5px; background: color-mix(in srgb, var(--ink) 8%, transparent); font: 400 11.5px/1.45 var(--f-mono); }
.chat-cmd { color: var(--cmd); font-weight: 500; }
.chat-cmd-arg { font-style: italic; font-weight: 400; color: var(--ink); }
.msg.zen.err { color: var(--fg-3); }
.msg.zen.err::before { background: linear-gradient(to bottom, transparent 0%, #ff5a5f 30%, #ff5a5f 70%, transparent 100%); }
.msg.zen.err .err-act { display: block; margin-top: 8px; padding: 5px 12px; border: 0; outline: none; border-radius: 999px; background: var(--bg-raise); font: 500 12px/17px var(--f-sans); color: var(--ink); transition: background 160ms; }
.msg.zen.err .err-act:hover { background: var(--surface); }
/* a quote from an answer, in the prompt's message and under the Quote button */
.msg.me .quote { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; width: fit-content; margin: 0 0 6px auto; max-width: 100%; padding: 5px 9px; border-radius: 8px; background: color-mix(in srgb, var(--ink) 6%, transparent); color: var(--fg-3); font: 400 12px/1.5 var(--f-sans); text-align: left; cursor: pointer; transition: color 140ms, background 140ms; }
.msg.me .quote:hover { color: var(--fg-2); background: color-mix(in srgb, var(--ink) 9%, transparent); }
.msg.me .quote[data-open] { display: block; }
.quote-btn { position: fixed; z-index: 60; padding: 4px 11px; border: 0; outline: none; border-radius: 999px; background: var(--menu); color: var(--ink); font: 500 12px/17px var(--f-sans); box-shadow: var(--shadow); animation: rise 160ms var(--ease) both; }
.quote-btn[hidden] { display: none; }
.quote-btn:hover { background: var(--bg-hover); }
.msg.zen::before { content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 1px; background: linear-gradient(to bottom, transparent 0%, color-mix(in srgb, var(--ink) 65%, transparent) 30%, color-mix(in srgb, var(--ink) 65%, transparent) 70%, transparent 100%); transform: scaleX(0.45); transform-origin: left center; }
/* checklist the main agent keeps with todo_write */
.todo { align-self: flex-start; display: flex; flex-direction: column; gap: 0.5em; max-width: 90%; padding-left: 13px; position: relative; font-size: 12px; color: var(--fg-2); animation: rise 300ms var(--ease) both, rise-blur 520ms ease both; }
.todo::before { content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 1px; background: linear-gradient(to bottom, transparent 0%, var(--fg-4) 30%, var(--fg-4) 70%, transparent 100%); transform: scaleX(0.45); transform-origin: left center; }
.todo-row { display: flex; align-items: flex-start; gap: 0.6em; transition: color 300ms var(--ease-out), opacity 300ms var(--ease-out); }
@starting-style { .todo-row { opacity: 0; } }
.todo-row .tl-mark { margin-top: 0.15em; }
.todo-row[data-s="pending"] { color: var(--fg-3); }
.todo-row[data-s="pending"] .tl-mark i { display: block; width: 0.42em; height: 0.42em; border-radius: 50%; background: color-mix(in srgb, currentColor 45%, transparent); }
.todo-row[data-s="in_progress"] { color: var(--ink); }
.todo-row[data-s="completed"] { color: var(--fg-3); }
.todo-row[data-s="completed"] .todo-text { text-decoration: line-through; text-decoration-thickness: 1px; text-decoration-color: var(--fg-4); }
/* Ask access: one card per shell command waiting for Allow / Deny */
.ap { align-self: flex-start; display: grid; grid-template-rows: 1fr; max-width: 90%; transition: grid-template-rows 360ms var(--ease-out), opacity 300ms var(--ease-out); animation: rise 300ms var(--ease) both, rise-blur 520ms ease both; }
.ap > div { min-height: 0; overflow: hidden; display: flex; flex-direction: column; gap: 8px; padding-left: 13px; position: relative; }
.ap > div::before { content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 1px; background: linear-gradient(to bottom, transparent 0%, color-mix(in srgb, var(--ink) 65%, transparent) 30%, color-mix(in srgb, var(--ink) 65%, transparent) 70%, transparent 100%); transform: scaleX(0.45); transform-origin: left center; }
.ap[data-gone] { grid-template-rows: 0fr; opacity: 0; }
.ap-who { font: 400 10px/1 var(--f-mono); color: var(--fg-4); }
.ap-cmd { margin: 0; font: 400 12px/1.5 var(--f-mono); color: var(--ink); white-space: pre-wrap; word-break: break-word; max-height: 9em; overflow: auto; }
.ap-row { display: flex; gap: 6px; }
.ap-btn { height: 24px; padding: 0 12px; border: 0; outline: none; border-radius: 12px; background: var(--bg-raise); font: 400 11px/1 var(--f-mono); color: var(--fg-2); transition: color 200ms ease, background 200ms ease; }
.ap-btn:hover { color: var(--ink); background: var(--surface); }
.ap-btn[data-ok] { color: var(--bg); background: var(--ink); }
.ap-btn[data-ok]:hover { background: color-mix(in srgb, var(--ink) 85%, transparent); color: var(--bg); }

/* Interactive questions: clickable option pills in chat (ask_user) */
.cmd-card { align-self: stretch; max-width: 96%; display: flex; flex-direction: column; gap: 10px; padding: 11px 13px; border: 0; outline: none; border-radius: 13px; background: var(--raised); animation: rise 300ms var(--ease) both, rise-blur 520ms ease both; }
.cmd-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.cmd-title { font: 500 11px/14px var(--f-mono); letter-spacing: .04em; text-transform: uppercase; color: var(--fg-3); }
.cmd-close { display: inline-grid; place-items: center; width: 20px; height: 20px; border: 0; outline: none; border-radius: 50%; background: transparent; color: var(--fg-3); font: 400 14px/1 var(--f-sans); transition: background 140ms, color 140ms; }
.cmd-close:hover { background: var(--bg-hover); color: var(--ink); }
.cmd-sec { display: flex; flex-direction: column; gap: 5px; }
.cmd-sec-lbl { font: 500 10.5px/14px var(--f-sans); color: var(--fg-3); }
.cmd-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
.cmd-item { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; min-width: 0; padding: 6px 9px; border: 0; outline: none; border-radius: 9px; background: var(--bg-raise); text-align: left; transition: background 140ms, transform 140ms var(--ease-out); }
.cmd-item:hover { background: var(--bg-hover); }
.cmd-item:active { transform: scale(.985); }
.cmd-item-k { font: 500 11.5px/15px var(--f-mono); color: var(--cmd); }
.cmd-item-d { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 400 11px/14px var(--f-sans); color: var(--fg-3); }
.cmd-pills { display: flex; flex-wrap: wrap; gap: 5px; }
.cmd-pill { display: inline-flex; align-items: center; gap: 5px; padding: 5px 10px; border: 0; outline: none; border-radius: 999px; background: var(--bg-raise); font: 500 11.5px/15px var(--f-sans); color: var(--fg-2); transition: background 140ms, color 140ms; }
.cmd-pill:hover:not(:disabled) { background: var(--bg-hover); color: var(--ink); }
.cmd-pill[aria-pressed="true"] { background: var(--ink); color: var(--bg); }
.cmd-pill:disabled { color: var(--fg-3); opacity: 0.45; cursor: default; pointer-events: none; }
.cmd-note { font: 400 11.5px/17px var(--f-sans); color: var(--fg-2); }
.cmd-note code { padding: 1px 5px; border-radius: 5px; background: var(--bg-raise); font: 400 11px/15px var(--f-mono); color: var(--ink); }
.cmd-list { display: flex; flex-direction: column; gap: 4px; }
.cmd-list-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 5px 8px; border-radius: 8px; background: var(--bg-raise); font: 400 11.5px/16px var(--f-sans); color: var(--fg-2); }
.cmd-list-main { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cmd-badge { flex: none; padding: 1px 7px; border-radius: 999px; background: var(--bg-hover); font: 400 10px/15px var(--f-mono); color: var(--fg-3); }

/* Interactive questions & inline workspace prompt (ask_user / request_workspace) */
.qc { align-self: stretch; display: grid; grid-template-rows: 1fr; max-width: 96%; transition: grid-template-rows 360ms var(--ease-out), opacity 300ms var(--ease-out); animation: rise 300ms var(--ease) both, rise-blur 520ms ease both; }
.qc > div { min-height: 0; overflow: hidden; display: flex; flex-direction: column; gap: 13px; padding: 14px 16px; border: 1px solid var(--line-2); outline: none; border-radius: 16px; background: var(--raised); box-shadow: 0 8px 28px -14px rgba(0,0,0,.32); }
.qc[data-gone] { grid-template-rows: 0fr; opacity: 0; }
.qc-head { display: flex; align-items: center; gap: 9px; }
.qc-badge { flex: none; width: 24px; height: 24px; display: grid; place-items: center; border-radius: 8px; background: color-mix(in srgb, var(--ink) 8%, transparent); color: var(--ink); }
.qc-title { font: 600 12.5px/16px var(--f-sans); letter-spacing: -.01em; color: var(--ink); }
.qc-prog { margin-left: auto; padding: 2px 8px; border-radius: 999px; background: color-mix(in srgb, var(--ink) 7%, transparent); font: 500 10.5px/14px var(--f-mono); color: var(--fg-2); font-variant-numeric: tabular-nums; }
.qc-q { display: flex; flex-direction: column; gap: 8px; }
.qc-q + .qc-q { padding-top: 12px; border-top: 1px solid var(--line); }
.qc-q-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.qc-q-title { display: flex; align-items: baseline; gap: 7px; min-width: 0; }
.qc-q-num { flex: none; display: inline-grid; place-items: center; width: 18px; height: 18px; border-radius: 6px; background: color-mix(in srgb, var(--ink) 8%, transparent); font: 600 10.5px/1 var(--f-mono); color: var(--fg-2); }
.qc-q-text { font: 500 13px/18px var(--f-sans); color: var(--ink); }
.qc-q-hint { flex: none; padding: 2px 7px; border-radius: 999px; background: var(--bg-raise); font: 500 10px/14px var(--f-sans); color: var(--fg-3); }
.qc-opts { display: flex; flex-wrap: wrap; gap: 6px; }
.qc-opts-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 7px; }
.qc-opt {
  display: inline-flex; align-items: flex-start; gap: 8px; max-width: 100%; padding: 8px 11px;
  border: 1px solid var(--line); outline: none; border-radius: 11px; background: var(--bg-raise);
  color: var(--fg-2); text-align: left; cursor: pointer;
  transition: background 150ms ease, border-color 150ms ease, color 150ms ease, transform 140ms var(--ease-out);
}
.qc-opt:hover { color: var(--ink); background: var(--bg-hover); border-color: var(--line-2); }
.qc-opt:active { transform: scale(.985); }
.qc-opt[aria-pressed="true"] {
  background: color-mix(in srgb, var(--ink) 9%, var(--bg-raise));
  border-color: color-mix(in srgb, var(--ink) 42%, transparent);
  color: var(--ink);
}
.qc-check {
  flex: none; width: 15px; height: 15px; margin-top: 1px; display: grid; place-items: center;
  border: 1.5px solid var(--fg-4); border-radius: 999px; color: transparent;
  transition: background 150ms ease, border-color 150ms ease, color 150ms ease;
}
.qc-opt[data-kind="box"] .qc-check { border-radius: 4.5px; }
.qc-opt[aria-pressed="true"] .qc-check { background: var(--ink); border-color: var(--ink); color: var(--bg); }
.qc-opt-body { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.qc-opt-lbl { font: 500 12.5px/16px var(--f-sans); }
.qc-opt-desc { font: 400 11px/15px var(--f-sans); color: var(--fg-3); }
.qc-opt[aria-pressed="true"] .qc-opt-desc { color: var(--fg-2); }
.qc-custom-wrap { position: relative; display: flex; align-items: center; }
.qc-custom-ico { position: absolute; left: 10px; color: var(--fg-3); pointer-events: none; transition: color 150ms; }
.qc-custom-wrap:focus-within .qc-custom-ico { color: var(--ink); }
.qc-custom {
  width: 100%; height: 34px; padding: 0 11px 0 30px; border: 1px solid var(--line); outline: none;
  border-radius: 10px; background: var(--bg-raise); color: var(--ink); font: 400 12px/1 var(--f-sans);
  transition: background 150ms, border-color 150ms;
}
.qc-custom:focus { background: var(--surface); border-color: color-mix(in srgb, var(--ink) 32%, transparent); }
.qc-custom::placeholder { color: var(--fg-3); }
.qc-foot { display: flex; align-items: center; gap: 8px; padding-top: 4px; border-top: 1px solid var(--line); }
.qc-foot-gap { flex: 1; }
.qc-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 30px; padding: 0 13px; border: 1px solid transparent; outline: none; border-radius: 9px;
  background: transparent; font: 500 12px/1 var(--f-sans); color: var(--fg-3); cursor: pointer;
  transition: color 150ms, background 150ms, border-color 150ms, opacity 150ms, transform 140ms var(--ease-out);
}
.qc-btn:hover:not(:disabled) { color: var(--ink); background: var(--bg-hover); }
.qc-btn:active:not(:disabled) { transform: scale(.97); }
.qc-btn-sec { background: var(--bg-raise); border-color: var(--line); color: var(--fg-2); }
.qc-btn-sec:hover:not(:disabled) { background: var(--surface); border-color: var(--line-2); color: var(--ink); }
.qc-btn[data-ok] { color: var(--bg); background: var(--ink); border-color: var(--ink); }
.qc-btn[data-ok]:hover:not(:disabled) { opacity: .88; color: var(--bg); background: var(--ink); }
.qc-btn:disabled { opacity: .35; cursor: default; }
.qc[data-done] > div { padding: 10px 13px; gap: 6px; background: var(--bg-raise); border-color: var(--line); box-shadow: none; border-radius: 13px; }
.qc-done-head { display: flex; align-items: center; gap: 6px; }
.qc-done-ico { display: grid; place-items: center; width: 16px; height: 16px; border-radius: 999px; background: color-mix(in srgb, var(--ink) 10%, transparent); color: var(--ink); }
.qc[data-done] .qc-title { font: 500 11.5px/15px var(--f-sans); color: var(--fg-2); }
.qc-ans { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; font: 400 11.5px/16px var(--f-sans); }
.qc-ans-q { color: var(--fg-3); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qc-ans-v { flex: none; max-width: 62%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 2px 9px; border-radius: 999px; background: color-mix(in srgb, var(--ink) 8%, transparent); color: var(--ink); font: 500 11px/16px var(--f-sans); }
.qc-ws-reason { margin: 0; font: 400 12.5px/18px var(--f-sans); color: var(--fg-2); }
.qc-ws-create { display: flex; align-items: center; gap: 7px; }
.qc-ws-input {
  flex: 1; min-width: 0; height: 32px; padding: 0 11px; border: 1px solid var(--line); outline: none;
  border-radius: 9px; background: var(--bg-raise); color: var(--ink); font: 400 12.5px/1 var(--f-sans);
  transition: background 150ms, border-color 150ms;
}
.qc-ws-input:focus { background: var(--surface); border-color: color-mix(in srgb, var(--ink) 32%, transparent); }
.qc-ws-input::placeholder { color: var(--fg-3); }
.qc-ws-sec { display: flex; flex-direction: column; gap: 6px; }
.qc-ws-lbl { font: 500 11px/14px var(--f-sans); color: var(--fg-3); }
.qc-ws-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.qc-ws-chip {
  display: inline-flex; align-items: center; gap: 6px; max-width: 100%; height: 28px; padding: 0 10px;
  border: 1px solid var(--line); border-radius: 9px; background: var(--bg-raise); color: var(--fg-2);
  font: 500 11.5px/1 var(--f-sans); cursor: pointer; transition: background 150ms, border-color 150ms, color 150ms;
}
.qc-ws-chip:hover { background: var(--surface); border-color: var(--line-2); color: var(--ink); }
.qc-ws-chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qc-ws-err { font: 400 11.5px/16px var(--f-sans); color: #f85149; }
.log-cut { align-self: stretch; height: 1px; margin: 4px 0; background: linear-gradient(to right, transparent, var(--fg-4) 30%, var(--fg-4) 70%, transparent); animation: rise 300ms var(--ease) both, rise-blur 520ms ease both; }
/* notifications (stage, bottom left) */
.toasts { --t-ease: cubic-bezier(0.22, 1, 0.36, 1); --lift: 0px; position: absolute; z-index: 2; left: 18px; right: 18px; bottom: 18px; max-width: calc(100% - 36px); display: flex; flex-direction: column; align-items: flex-start; pointer-events: none; transform: translateY(calc(-1 * var(--lift))); transition: transform 420ms var(--t-ease); }
.toast-wrap { --d: 0; display: grid; grid-template-rows: 1fr; transition: grid-template-rows 460ms var(--t-ease); animation: toast-grow 460ms var(--t-ease) backwards; }
@keyframes toast-grow { from { grid-template-rows: 0fr; } }
.toast-wrap[data-leave="mid"] { grid-template-rows: 0fr; }
.toast-wrap > div { min-height: 0; }
.toast-wrap[data-leave="mid"] > div { overflow: hidden; }
.toast { display: flex; align-items: flex-start; gap: 9px; max-width: 100%; margin-top: 4px; padding: 2px 0; font: 400 11px/16px var(--f-mono); color: var(--fg-3); white-space: normal; word-break: break-word; pointer-events: auto; opacity: calc(1 - var(--d) * 0.17); filter: blur(calc(var(--d) * 0.3px)); animation: toast-in 420ms var(--t-ease) backwards; transition: opacity 420ms var(--t-ease), transform 460ms var(--t-ease), filter 420ms var(--t-ease); }
.toast-wrap[data-leave] .toast { opacity: 0; transform: translateY(-14px) scale(.97); filter: blur(3.5px); }
.toast b { color: var(--fg-2); font-weight: 400; }
.toast.k-mgr b { color: var(--ink); font-weight: 700; }
.toast .ok { color: var(--ink); }
@keyframes toast-in { from { opacity: 0; transform: translateY(10px) scale(.96); filter: blur(3.5px); } }
/* ---------- Thought Line (ported from React Bits) ---------- */
.tl {
  --tl-color: var(--fg-2); --tl-settle: 350ms; --tl-blur: 2px; --tl-shimmer: 1.8s;
  --tl-in-out: cubic-bezier(0.77, 0, 0.175, 1);
  align-self: flex-start; max-width: 100%; display: inline-flex; flex-direction: column; align-items: flex-start;
  color: var(--tl-color); font-size: 13px; font-weight: 500; line-height: 1.2; animation: rise 300ms var(--ease) both, rise-blur 520ms ease both;
}
.tl-head { position: relative; display: inline-flex; align-items: center; gap: 0.3em; text-align: left; white-space: nowrap; cursor: default; color: inherit; outline-offset: 2px; }
.tl-head[data-toggle] { cursor: pointer; }
@keyframes tl-breathe { 0%, 100% { opacity: .55; } 50% { opacity: 1; } }
.tl-label { display: inline-grid; }
.tl-text { grid-area: 1 / 1; width: max-content; opacity: 0; filter: blur(var(--tl-blur)); transition: opacity var(--tl-settle) var(--ease-out), filter var(--tl-settle) var(--ease-out); }
.tl-text[data-active] { opacity: 1; filter: blur(0); }
.tl-done[data-active] { opacity: .75; }
.tl-breath { display: inline-block; }
.tl[data-working] .tl-breath {
  background: linear-gradient(100deg, color-mix(in srgb, var(--tl-color) 55%, transparent) 30%, var(--ink) 50%, color-mix(in srgb, var(--tl-color) 55%, transparent) 70%);
  background-size: 250% 100%; background-position: 125% 0;
  -webkit-background-clip: text; background-clip: text; color: transparent; -webkit-text-fill-color: transparent;
  animation: tl-shimmer var(--tl-shimmer) linear infinite;
}
@keyframes tl-shimmer { to { background-position: -125% 0; } }
.tl-timer { font: 400 11px/1 var(--f-mono); font-variant-numeric: tabular-nums; opacity: .55; transition: opacity var(--tl-settle) ease, transform var(--tl-settle) var(--tl-in-out); }
.tl:not([data-working]) .tl-timer { opacity: .75; }
.tl-chev { display: inline-flex; margin-left: 0.1em; opacity: 0; transition: opacity 200ms ease, transform 200ms var(--ease-out); }
.tl-chev[data-on] { opacity: .55; }
.tl[data-open] .tl-chev { transform: rotate(180deg); }
.tl-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.tl-trace { display: grid; grid-template-rows: 0fr; width: 0; min-width: 100%; transition: grid-template-rows var(--tl-settle) var(--ease-out); }
.tl-trace[data-open] { grid-template-rows: 1fr; }
.tl-fold { min-height: 0; overflow-x: visible; overflow-y: clip; }
.tl-steps { display: flex; flex-direction: column; gap: 0.5em; width: max-content; padding: 0.7em 0 0.2em 0.1em; font-size: 12px; font-weight: 400; white-space: nowrap; }
.tl-step { display: flex; align-items: center; gap: 0.6em; opacity: 1; transform: translateY(0); transition: opacity 200ms var(--ease-out), transform 200ms var(--ease-out); }
@starting-style { .tl-step { opacity: 0; transform: translateY(-4px); } }
.tl-mark { display: inline-grid; flex: none; place-items: center; width: 1em; height: 1em; opacity: .55; }
.tl-mark svg { width: 1em; height: 1em; }
.tl-pulse { display: block; width: 0.4em; height: 0.4em; border-radius: 50%; background: currentColor; animation: tl-pulse 1.6s var(--tl-in-out) infinite; }
@keyframes tl-pulse { 0%, 100% { opacity: .55; } 50% { opacity: 1; } }
.tl-step-text { transition: opacity var(--tl-settle) ease; }
.tl-step[data-done] .tl-step-text { opacity: .55; }
@media (prefers-reduced-motion: reduce) { .tl-text { filter: none !important; } .tl-step { transform: none !important; } }
@keyframes tk { 0%, 100% { transform: scaleY(.25); opacity: .3; } 40% { transform: scaleY(1); opacity: 1; } }
@keyframes rise { from { opacity: 0; transform: translateY(4px); } }
@keyframes rise-blur { from { filter: blur(3.5px); } }

/* ---------- Prompt Bar (ported from React Bits) ---------- */
.composer { position: relative; z-index: 8; flex: none; padding: 8px 14px 14px; }
.pb { position: relative; width: 100%; color: var(--ink); font-size: 14px; line-height: 22px;
  --pb-muted: color-mix(in srgb, var(--ink) 55%, transparent);
  --pb-hover: color-mix(in srgb, var(--ink) 8%, transparent); }
.pb-menu {
  position: absolute; right: 0; bottom: calc(100% + 8px); left: 0; z-index: 5; padding: 4px;
  border-radius: 16px; background: var(--menu); box-shadow: var(--shadow);
  transform-origin: bottom center; animation: pb-pop 280ms cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
.pb-menu[data-closing] { pointer-events: none; animation: pb-out 200ms cubic-bezier(0.4, 0, 1, 1) both; }
.pb-menu[data-kind="model"] { right: auto; width: 264px; padding: 0; transform-origin: bottom left; overflow: hidden; }
.pb-menu[data-kind="slash"], .pb-menu[data-kind="arg"], .pb-menu[data-kind="plugin"], .pb-menu[data-kind="design"] { max-height: min(360px, 54vh); overflow-y: auto; scrollbar-width: none; }
.pb-menu[data-kind="slash"]::-webkit-scrollbar, .pb-menu[data-kind="arg"]::-webkit-scrollbar, .pb-menu[data-kind="plugin"]::-webkit-scrollbar, .pb-menu[data-kind="design"]::-webkit-scrollbar { display: none; }
/* no mask on the scroller itself: it keeps scrolling on the compositor, so every line moves in lockstep.
   The edge fades are fixed overlays that only switch on/off. */
.pb-mscroll { position: relative; max-height: min(420px, 60vh); overflow-y: auto; padding: 4px; scrollbar-width: none; overscroll-behavior: contain;
  background: var(--menu); will-change: scroll-position; }
.pb-menu[data-kind="model"]::before, .pb-menu[data-kind="model"]::after {
  content: ""; position: absolute; left: 0; right: 0; z-index: 1; height: 18px; pointer-events: none; opacity: 0; transition: opacity 180ms ease;
}
.pb-menu[data-kind="model"]::before { top: 0; background: linear-gradient(to bottom, var(--menu), transparent); }
.pb-menu[data-kind="model"]::after { bottom: 0; background: linear-gradient(to top, var(--menu), transparent); }
.pb-menu[data-kind="model"][data-ft]::before, .pb-menu[data-kind="model"][data-fb]::after { opacity: 1; }
.pb-mscroll::-webkit-scrollbar { display: none; width: 0; height: 0; }
.pb-mtitle { padding: 10px 10px 4px; color: var(--pb-muted); font: 500 11px/1 var(--f-sans); letter-spacing: .02em; user-select: none; }
.pb-mtitle:first-child { padding-top: 8px; }
.pb-mprov { height: 32px; gap: 8px; }
.pb-mprov .pb-row-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: color-mix(in srgb, var(--ink) 78%, transparent); font-size: 12.5px; transition: color 200ms ease; }
.pb-mprov[aria-expanded="true"] .pb-row-name, .pb-mprov[aria-selected="true"] .pb-row-name { color: var(--ink); }
.pb-mprov .pb-row-tag { margin-left: 0; font-variant-numeric: tabular-nums; }
.pb-mchev { flex: none; color: var(--pb-muted); transition: transform 380ms cubic-bezier(0.22, 1, 0.36, 1), color 200ms ease; }
.pb-mprov[aria-expanded="true"] .pb-mchev { transform: rotate(90deg); color: var(--ink); }
.pb-mfold { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 360ms cubic-bezier(0.22, 1, 0.36, 1); }
.pb-msec[data-open] .pb-mfold { grid-template-rows: 1fr; }
.pb-mfold-in { position: relative; min-height: 0; overflow: hidden; padding-left: 14px; opacity: 0; filter: blur(2px); transition: opacity 240ms ease, filter 240ms ease; }
.pb-msec[data-open] .pb-mfold-in { opacity: 1; filter: none; transition-delay: 50ms; }
.pb-mfold-in::before { content: ""; position: absolute; left: 12px; top: 2px; bottom: 8px; width: 1px; background: linear-gradient(to bottom, var(--line-2), transparent); }
.pb-mrow { height: 30px; padding-left: 12px; }
.pb-mrow .pb-row-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 400; font-size: 12.5px; color: color-mix(in srgb, var(--ink) 72%, transparent); transition: color 200ms ease; }
.pb-mrow[aria-selected="true"] .pb-row-name, .pb-mrow:has(.pb-row-check[data-on]) .pb-row-name { color: var(--ink); }
.pb-mrow:has(.pb-row-check[data-on]) .pb-row-name { font-weight: 500; }
.pb-menu[data-kind="effort"] { right: auto; display: flex; align-items: center; gap: 14px; width: 272px; padding: 10px 12px 10px 10px; border-radius: 20px; transform-origin: bottom left; }
@keyframes pb-pop { from { opacity: 0; transform: translateY(6px) scale(0.97); filter: blur(2px); } }
@keyframes pb-out { to { opacity: 0; transform: translateY(4px) scale(0.98); filter: blur(1px); } }
.pb-glow { position: absolute; top: 0; right: 4px; left: 4px; border-radius: 11px; background: var(--pb-hover); opacity: 0; pointer-events: none; will-change: transform;
  transition: transform 360ms cubic-bezier(0.22, 1, 0.36, 1), height 360ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease; }
.pb-row { position: relative; z-index: 1; display: flex; align-items: center; gap: 10px; width: 100%; height: 34px; padding: 0 8px; border-radius: 11px; text-align: left; outline: none; }
.pb-row-icon { display: inline-flex; flex: none; justify-content: center; width: 18px; color: color-mix(in srgb, var(--ink) 70%, transparent); }
.pb-row-name { flex: none; font-size: 13px; font-weight: 500; }
.pb-row-desc { flex: 1; min-width: 0; margin-left: 10px; text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--pb-muted); font-size: 11px; }
.pb-row-tag { flex: none; margin-left: auto; color: var(--pb-muted); font: 400 10px/1 var(--f-mono); letter-spacing: .04em; }
.pb-row-check { display: inline-flex; flex: none; justify-content: center; width: 16px; opacity: 0; transform: scale(.6); filter: blur(2px); transition: opacity 260ms cubic-bezier(0.22, 1, 0.36, 1), transform 260ms cubic-bezier(0.22, 1, 0.36, 1), filter 260ms ease; }
.pb-row-check[data-on] { opacity: 1; transform: none; filter: none; }
.pb-row-thumb { flex: none; width: 30px; height: 19px; border-radius: 4px; object-fit: cover; background: var(--pb-hover); }
.pb-row .mono { font-family: var(--f-mono); font-size: 12px; font-weight: 400; }

.pb-field {
  position: relative; isolation: isolate; display: flex; flex-direction: column; gap: 8px; padding: 12px;
  border-radius: 22px; background: var(--surface); cursor: text;
}
.pb-field::before {
  content: ""; position: absolute; inset: 0; z-index: -1; border-radius: inherit; pointer-events: none;
  background: radial-gradient(140% 120% at 0% 100%, color-mix(in srgb, var(--ink) 9%, transparent), transparent 62%);
  opacity: 0; transition: opacity 500ms ease;
}
.pb-field[data-max]::before { opacity: 1; }
.pb-sparks { position: absolute; inset: 0; z-index: -1; width: 100%; height: 100%; border-radius: inherit; pointer-events: none; }
.pb-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.pb-chips:empty { display: none; }
.pb-chip { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 3px 0 10px; border-radius: 12px; background: var(--pb-hover); font: 400 11px/1 var(--f-mono); animation: pb-pop 200ms var(--ease-out) both; }
.pb-chip-name { max-width: 150px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.pb-chip-x { display: inline-grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; opacity: .6; transition: opacity 120ms, background-color 120ms; }
.pb-chip-x:hover { background: color-mix(in srgb, var(--ink) 10%, transparent); opacity: 1; }
/* A picture in the prompt bar is a small tile with its thumbnail; in a message it is a thumbnail that opens on a click. */
.pb-chip-img { height: 44px; padding: 3px 4px 3px 3px; gap: 8px; border-radius: 12px; }
.pb-chip-img img { display: block; width: 38px; height: 38px; border-radius: 9px; object-fit: cover; }
.pb-chip-img .pb-chip-name { max-width: 78px; }
#pb[data-drop] .pb-field { background: var(--bg-sel); }
.msg.me .att-pic { padding: 0; border: 0; background: none; cursor: pointer; line-height: 0; border-radius: 10px; }
.msg.me .att-pic img { display: block; max-width: 240px; max-height: 170px; border-radius: 10px; }
.msg.me .att-file { cursor: pointer; }
.pb-type { position: relative; --fade-t: 0px; --fade-b: 0px; }
.pb-input { position: relative; z-index: 2; display: block; width: 100%; padding: 0; border: 0; background: transparent; color: transparent; caret-color: var(--ink); font: inherit; font-size: 14px; line-height: 22px; resize: none; outline: none; overflow-wrap: anywhere; overflow-y: hidden; scroll-behavior: smooth; overscroll-behavior: contain;
  -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 var(--fade-t), #000 calc(100% - var(--fade-b)), transparent 100%);
  mask-image: linear-gradient(to bottom, transparent 0, #000 var(--fade-t), #000 calc(100% - var(--fade-b)), transparent 100%); }
/* the painted copy of the prompt: it shows the textarea's own text, with slash commands in blue */
.pb-hl { position: absolute; inset: 0; z-index: 1; overflow: hidden; pointer-events: none; color: var(--ink); font: inherit; font-size: 14px; line-height: 22px; white-space: pre-wrap; overflow-wrap: anywhere;
  -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 var(--fade-t), #000 calc(100% - var(--fade-b)), transparent 100%);
  mask-image: linear-gradient(to bottom, transparent 0, #000 var(--fade-t), #000 calc(100% - var(--fade-b)), transparent 100%); }
.pb-input::selection { background: color-mix(in srgb, var(--cmd) 30%, transparent); color: transparent; }
.pb-bar { display: flex; align-items: center; gap: 2px; }
.pb-spacer { flex: 1 1 auto; }
.pb-tool, .pb-pick, .pb-send { flex: none; user-select: none; outline-offset: 1px; touch-action: manipulation; }
.pb-tool { display: inline-grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; color: color-mix(in srgb, var(--ink) 60%, transparent);
  transition: background-color 150ms, color 150ms, transform 160ms var(--ease-out); }
.pb-tool:active { transform: scale(0.94); }
.pb-pick { display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 11px; border-radius: 14px; color: color-mix(in srgb, var(--ink) 70%, transparent);
  font-size: 12px; font-weight: 500; transition: background-color 240ms cubic-bezier(0.22, 1, 0.36, 1), color 200ms ease; }
.pb-tool[data-on], .pb-pick[data-on] { background: var(--pb-hover); color: var(--ink); }
.pb-tool:hover, .pb-pick:hover { background: var(--pb-hover); color: var(--ink); }
.pb-pick[data-max] { color: var(--ink); }
.pb-effort-level { flex: none; width: 52px; font-size: 13px; line-height: 18px; font-weight: 500; text-align: left; }
.pb-effort-track { position: relative; flex: 1; height: 22px; border-radius: 11px; background: var(--pb-hover); cursor: pointer; outline: none; touch-action: none; user-select: none; }
.pb-effort-track:focus-visible { background: var(--bg-sel); }
.pb-effort-fill { position: absolute; top: 0; bottom: 0; left: 0; width: var(--pb-effort-fill); border-radius: 11px; background: color-mix(in srgb, var(--ink) 16%, transparent); transition: width 380ms cubic-bezier(0.22, 1, 0.36, 1), background-color 300ms; }
.pb-effort-dot { position: absolute; top: 50%; width: 4px; height: 4px; margin: -2px 0 0 -2px; border-radius: 50%; background: color-mix(in srgb, var(--ink) 30%, transparent); }
.pb-effort-thumb { position: absolute; top: 3px; left: var(--pb-effort-x); width: 16px; height: 16px; margin-left: -8px; border-radius: 50%; background: var(--ink); box-shadow: 0 1px 3px rgba(0,0,0,.25); transition: left 380ms cubic-bezier(0.22, 1, 0.36, 1), transform 220ms cubic-bezier(0.22, 1, 0.36, 1); }
.pb-effort-track[data-drag] .pb-effort-thumb { transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1); transform: scale(1.12); }
.pb-effort-track[data-drag] .pb-effort-fill { transition: background-color 300ms; }
.pb[data-max] .pb-effort-fill { background: color-mix(in srgb, var(--ink) 30%, transparent); }
.pb-eq { display: flex; align-items: center; gap: 2.5px; height: 14px; }
.pb-eq i { display: block; width: 1.5px; height: 100%; border-radius: 999px; background: currentColor; animation: pb-eq 900ms ease-in-out infinite; }
.pb-eq i:nth-child(2) { animation-delay: 150ms; } .pb-eq i:nth-child(3) { animation-delay: 300ms; }
@keyframes pb-eq { 0%, 100% { transform: scaleY(.35); } 50% { transform: scaleY(1); } }
.pb-send { position: relative; display: inline-grid; place-items: center; width: 28px; height: 28px; border-radius: 50%;
  background: color-mix(in srgb, var(--ink) 12%, var(--surface)); color: color-mix(in srgb, var(--ink) 50%, var(--surface));
  transition: background-color 200ms, color 200ms, transform 160ms var(--ease-out); }
.pb-send:disabled { cursor: default; }
.pb-send[data-armed] { background: var(--ink); color: var(--bg); }
.pb-send[data-pressed] { transform: scale(0.96); }
.pb-glyph { display: block; width: 16px; height: 16px; transform-origin: 50% 50%; }

@media (max-width: 980px) { .app { --files-w: 210px; --chat-w: 368px; } }
@media (max-width: 760px) {
  body { overflow: auto; }
  .app { height: auto; min-height: 100vh; }
  .main { grid-template-columns: 1fr; }
  .files-edge-tab { display: none; }
  .stage { grid-column: auto; grid-row: auto; }
  .chat { grid-column: auto; grid-row: auto; background: var(--pane); }
  .files { max-height: 260px; }
  .stage { height: 60vh; border-radius: 14px 14px 0 0; }
  .chat { height: 70vh; }
}
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
.pb-menu[data-kind="model"] .pb-glow { display: none; }
.pb-menu[data-kind="model"] .pb-row { background: transparent; transition: background 220ms cubic-bezier(0.22, 1, 0.36, 1); }
.pb-menu[data-kind="model"] .pb-row[aria-selected="true"] { background: var(--pb-hover); transition-duration: 120ms; }

/* ---------- markdown in messages ---------- */
.md { white-space: normal; overflow-wrap: anywhere; }
.md > :first-child { margin-top: 0; }
.md > :last-child { margin-bottom: 0; }
.md-p { margin: 0 0 9px; }
.md-h { margin: 16px 0 7px; font-weight: 600; line-height: 1.28; letter-spacing: -0.005em; }
.md-h1 { font-size: 19px; } .md-h2 { font-size: 17px; } .md-h3 { font-size: 15px; }
.md-h4, .md-h5, .md-h6 { font-size: 14px; color: var(--fg-2); }
.md-a { color: var(--ink); text-decoration: underline; text-decoration-color: var(--fg-4); text-decoration-thickness: 1px; text-underline-offset: 2px; transition: text-decoration-color 140ms; }
.md-a:hover { text-decoration-color: var(--ink); }
.md-ref { color: var(--fg-2); }
.md-ic { padding: 0 5px; border-radius: 5px; background: color-mix(in srgb, var(--ink) 8%, transparent); font: 400 12px/1.5 var(--f-mono); }
.md-list { margin: 0 0 9px; padding-left: 19px; }
.md-li { margin: 2px 0; }
.md-li::marker { color: var(--fg-3); }
.md-list .md-list { margin: 2px 0 0; }
.md-li-more { display: block; color: var(--fg-2); }
.md-task { display: inline-block; width: 11px; height: 11px; margin-right: 7px; border: 0; border-radius: 3px; background: color-mix(in srgb, var(--ink) 14%, transparent); vertical-align: -1px; position: relative; }
.md-task.on { background: var(--ink); }
.md-task.on::after { content: ""; position: absolute; left: 2.5px; top: 3px; width: 5px; height: 2.5px; border-left: 1.4px solid var(--bg); border-bottom: 1.4px solid var(--bg); transform: rotate(-45deg); }
.md-task.doing { background: linear-gradient(90deg, var(--ink) 50%, color-mix(in srgb, var(--ink) 14%, transparent) 50%); }
.md-task.blocked { background: color-mix(in srgb, #d9605a 26%, transparent); }
.md-task.blocked::before { content: ""; position: absolute; left: 4px; top: 2px; width: 1.4px; height: 4px; background: #d9605a; }
.md-task.blocked::after { content: ""; position: absolute; left: 4px; top: 7px; width: 1.4px; height: 1.4px; background: #d9605a; }
.md-task.dropped { opacity: .55; }
.md-task.dropped::after { content: ""; position: absolute; left: 2px; right: 2px; top: 4.5px; height: 1.4px; background: var(--fg-3); }
.md-q { margin: 0 0 9px; padding: 1px 0 1px 11px; border-left: 1px solid var(--line-2); color: var(--fg-2); }
.md-hr { height: 1px; margin: 14px 0; border: 0; background: var(--line-2); }
.md-table-wrap { margin: 0 0 10px; overflow-x: auto; }
.md-table { border-collapse: collapse; font-size: 13px; line-height: 20px; }
.md-table th, .md-table td { padding: 5px 9px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
.md-table th { font-weight: 500; color: var(--fg-3); border-bottom-color: var(--line-2); }
.md-table tr:last-child td { border-bottom-color: transparent; }

.msg.zen .md-p { margin: 0 0 6px; }
.msg.zen .md-h { margin: 10px 0 4px; font-weight: 600; line-height: 1.28; letter-spacing: -0.005em; }
.msg.zen .md-h1 { font-size: 14.5px; } .msg.zen .md-h2 { font-size: 13.5px; } .msg.zen .md-h3 { font-size: 13px; }
.msg.zen .md-h4, .msg.zen .md-h5, .msg.zen .md-h6 { font-size: 12.5px; color: var(--fg-2); }
.msg.zen .md-ic { padding: 0 4px; font: 400 11.5px/1.45 var(--f-mono); }
.msg.zen .md-list { margin: 0 0 6px; padding-left: 17px; }
.msg.zen .md-li { margin: 1.5px 0; }
.msg.zen .md-q { margin: 0 0 6px; padding: 1px 0 1px 10px; }
.msg.zen .md-hr { margin: 10px 0; }
.msg.zen .md-table-wrap { margin: 0 0 8px; }
.msg.zen .md-table { font-size: 11.5px; line-height: 17px; }
.msg.zen .md-table th, .msg.zen .md-table td { padding: 4px 7px; }
.msg.zen .md-code { margin: 0 0 8px; }
.msg.zen .md-pre { padding: 7px 10px; font: 400 11.5px/1.5 var(--f-mono); }
.msg.zen .md-dg { margin: 0 0 8px; padding: 9px 11px; }

/* code */
.md-code { margin: 0 0 10px; border: 0; border-radius: 11px; background: var(--bg-raise); overflow: hidden; }
.md-code-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 6px 4px 10px; background: color-mix(in srgb, var(--ink) 3%, transparent); }
.md-code-meta { display: flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; }
.md-code-lang { font: 500 10px/18px var(--f-mono); letter-spacing: .04em; color: var(--fg-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.md-code:not([data-file]) .md-code-lang { text-transform: uppercase; letter-spacing: .06em; color: var(--fg-3); }
.md-code-sub { font: 400 9.5px/16px var(--f-mono); text-transform: uppercase; color: var(--fg-4); }
.md-code-lines { font: 400 9.5px/16px var(--f-mono); color: var(--fg-4); font-variant-numeric: tabular-nums; }
.md-code-acts { display: flex; align-items: center; gap: 2px; flex: none; }
.md-copy, .md-code-btn { padding: 1px 7px; border-radius: 6px; font: 400 11px/16px var(--f-sans); color: var(--fg-3); transition: background 120ms, color 120ms; }
.md-copy:hover, .md-code-btn:hover { background: var(--bg-hover); color: var(--ink); }
.md-code-btn[aria-pressed="true"] { background: var(--bg-hover); color: var(--ink); }
.md-code[data-fold="closed"] .md-pre { max-height: 270px; overflow-y: hidden; -webkit-mask-image: linear-gradient(to bottom, #000 72%, transparent 100%); mask-image: linear-gradient(to bottom, #000 72%, transparent 100%); }
.md-code-more { display: block; width: 100%; padding: 5px 10px; border-top: 1px solid var(--line); font: 400 11px/16px var(--f-sans); color: var(--fg-3); text-align: center; transition: background 120ms, color 120ms; }
.md-code-more:hover { background: var(--bg-hover); color: var(--ink); }
.md-svg-preview { padding: 12px; display: grid; place-items: center; background: var(--bg-raise); }
.md-svg-img { display: block; max-width: 100%; max-height: 220px; border-radius: 6px; }
.md-code[data-svg-view="preview"] .md-pre, .md-code[data-svg-view="preview"] .md-code-more { display: none; }
.md-pre { margin: 0; padding: 9px 12px; overflow-x: auto; font: 400 12px/1.62 var(--f-mono); color: var(--ink); tab-size: 2; }
.md-diff { display: flex; flex-direction: column; padding: 6px 0; }
.md-diff .dl { display: block; padding: 0 12px; white-space: pre; }
.md-diff .dl.add { background: color-mix(in srgb, #3fb950 14%, transparent); }
.md-diff .dl.del { background: color-mix(in srgb, #f85149 14%, transparent); }
.md-diff .dl.hunk { color: var(--fg-3); }
.tk-c { color: var(--fg-3); font-style: italic; }
.tk-s { color: color-mix(in srgb, #7ec699 88%, var(--ink)); }
.tk-n { color: color-mix(in srgb, #d0a0ff 85%, var(--ink)); }
.tk-k { color: color-mix(in srgb, #79adff 90%, var(--ink)); }

/* files */
.md-file { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; padding: 2px 8px 2px 4px; border: 0; border-radius: 7px; background: var(--raised); vertical-align: -2px; transition: background 140ms; }
.md-file:hover { background: var(--surface); }
.md-file-badge { flex: none; padding: 0 4px; border-radius: 4px; background: color-mix(in srgb, var(--ink) 9%, transparent); font: 500 9px/15px var(--f-mono); letter-spacing: .04em; color: var(--fg-2); }
.md-file-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 400 12px/16px var(--f-mono); color: var(--ink); }

/* images */
.md-img { display: block; max-width: 100%; margin: 7px 0; border: 0; border-radius: 9px; cursor: zoom-in; }
.md-zoom { position: fixed; inset: 0; z-index: 300; display: grid; place-items: center; padding: 34px; background: color-mix(in srgb, var(--bg) 86%, transparent); backdrop-filter: blur(6px); cursor: zoom-out; animation: md-fade 150ms var(--ease-out); }
.md-zoom img { max-width: 100%; max-height: 100%; border-radius: 12px; box-shadow: var(--shadow); }
@keyframes md-fade { from { opacity: 0; } }
@keyframes md-zoom-in { from { opacity: 0; filter: blur(6px); transform: scale(.96); } }
.md-zoom img { animation: md-zoom-in 240ms var(--ease-out); }

/* diagrams */
.md-dg { position: relative; margin: 0 0 10px; padding: 10px 12px; border: 0; border-radius: 11px; background: var(--bg-raise); overflow-x: auto; }
.md-dg[data-dg-empty] { display: none; }
.md-dg-src { display: none; }
.md-dg[data-dg-raw] .md-dg-src { display: block; margin: 0; font: 400 11.5px/1.5 var(--f-mono); color: var(--fg-2); white-space: pre-wrap; overflow-wrap: anywhere; }
.md-choices { display: flex; flex-wrap: wrap; gap: 5px; }
.md-choice { display: inline-flex; flex-direction: column; align-items: flex-start; gap: 1px; max-width: 100%; padding: 6px 11px; border: 0; outline: none; border-radius: 9px; background: var(--raised); color: var(--fg-2); text-align: left; transition: background 140ms, color 140ms; }
.md-choice:hover { background: var(--bg-hover); color: var(--ink); }
.md-choice[aria-pressed="true"] { background: var(--ink); color: var(--bg); }
.md-choice-lbl { font: 500 12px/16px var(--f-sans); }
.md-choice-desc { font: 400 10.5px/14px var(--f-sans); opacity: .75; }
.md-dg-canvas { min-height: 0; }
.md-svg { display: block; max-width: 100%; height: auto; }
.md-node { fill: color-mix(in srgb, var(--ink) 7%, var(--bg-raise)); stroke: none; }
.md-edge { fill: none; stroke: var(--line-3); stroke-width: 1.25; stroke-linecap: round; }
.md-edge.is-back { stroke-dasharray: 3.5 3; opacity: .75; }
.md-edge-bg { fill: var(--bg-raise); }
.md-arrow { fill: var(--line-3); }
.md-label { fill: var(--ink); font: 500 12px var(--f-sans); }
.md-label.mid { font-weight: 450; }
.md-edge-label { fill: var(--fg-2); font: 400 10px var(--f-mono); }
.md-dg-node.d0 .md-node, .md-dg-node.is-root .md-node { fill: var(--ink); stroke: none; }
.md-dg-node.d0 .md-label, .md-dg-node.is-root .md-label { fill: var(--bg); font-weight: 600; }
.md-dg-node.d1 .md-node { fill: color-mix(in srgb, var(--ink) 11%, var(--bg-raise)); stroke: none; }
.md-dg-node.d2 .md-node { fill: color-mix(in srgb, var(--ink) 6%, var(--bg-raise)); stroke: none; }
.md-dg-node.f-diamond .md-node { fill: color-mix(in srgb, var(--ink) 11%, var(--bg-raise)); stroke: none; }
.md-bars { display: flex; flex-direction: column; gap: 7px; padding: 2px 0; }
.md-bar-row { display: grid; grid-template-columns: minmax(70px, 34%) minmax(0, 1fr) auto; align-items: center; gap: 10px; }
.md-bar-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 400 12px/16px var(--f-sans); color: var(--fg-2); }
.md-bar-track { height: 7px; border-radius: 4px; background: color-mix(in srgb, var(--ink) 7%, transparent); overflow: hidden; }
.md-bar-track > i { display: block; height: 100%; border-radius: 4px; background: var(--ink); opacity: .82; animation: md-grow 420ms var(--ease-out) both; transform-origin: left; }
.md-bar-val { font: 500 11px/16px var(--f-mono); color: var(--fg-2); font-variant-numeric: tabular-nums; }
@keyframes md-grow { from { transform: scaleX(0); } }

/* charts in chat */
.md-ch { display: flex; flex-direction: column; gap: 6px; }
.md-ch-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.md-ch-title { font: 500 12px/16px var(--f-sans); color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.md-ch-meta { flex: none; font: 500 11.5px/16px var(--f-mono); color: var(--fg-2); font-variant-numeric: tabular-nums; }
.md-ch-stage { position: relative; }
.md-ch-svg { display: block; width: 100%; height: auto; color: var(--ink); overflow: visible; }
.md-ch-grid { stroke: var(--line); stroke-width: 1; stroke-dasharray: 2 3; }
.md-ch-line { fill: none; stroke: var(--ink); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.md-ch-cur { stroke: var(--line-3); stroke-width: 1; stroke-dasharray: 2 2; opacity: 0; transition: opacity 140ms; }
.md-ch-halo { fill: var(--ink); opacity: .16; }
.md-ch-dot { fill: var(--ink); }
.md-ch-y { position: absolute; right: 2px; font: 400 9.5px/1 var(--f-mono); color: var(--fg-3); pointer-events: none; font-variant-numeric: tabular-nums; }
.md-ch-y.max { top: 0; }
.md-ch-y.min { bottom: 0; }
.md-ch-tip { position: absolute; top: 2px; transform: translateX(-50%); padding: 2px 7px; border-radius: 6px; background: var(--menu); border: 0; font: 500 10.5px/15px var(--f-mono); color: var(--ink); white-space: nowrap; pointer-events: none; opacity: 0; transition: opacity 120ms; box-shadow: var(--shadow); }
.md-ch-axis { display: flex; justify-content: space-between; font: 400 10px/13px var(--f-mono); color: var(--fg-3); }

/* vertical columns */
.md-cols { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 6px; align-items: end; padding-top: 14px; }
.md-col { display: flex; flex-direction: column; align-items: center; gap: 5px; min-width: 0; }
.md-col-well { position: relative; display: flex; align-items: flex-end; justify-content: center; width: 100%; height: 84px; border-radius: 5px; background: color-mix(in srgb, var(--ink) 4%, transparent); }
.md-col-bar { display: block; width: 100%; height: calc(var(--v, 0) * 100%); border-radius: 5px; background: color-mix(in srgb, var(--ink) 32%, transparent); transition: background 180ms ease, height 420ms var(--ease-out); transform-origin: bottom; animation: md-col-up 420ms var(--ease-out) both; }
.md-col[data-hi] .md-col-bar, .md-col:hover .md-col-bar { background: var(--ink); }
.md-col-val { position: absolute; bottom: calc(var(--v, 0) * 100% + 3px); left: 50%; transform: translateX(-50%); font: 500 9.5px/1 var(--f-mono); color: var(--fg-2); white-space: nowrap; opacity: 0; transition: opacity 150ms; font-variant-numeric: tabular-nums; pointer-events: none; }
.md-cols[data-all] .md-col-val, .md-col[data-hi] .md-col-val, .md-col:hover .md-col-val { opacity: 1; }
.md-col-lbl { width: 100%; text-align: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 400 10px/13px var(--f-sans); color: var(--fg-3); }
.md-col[data-hi] .md-col-lbl, .md-col:hover .md-col-lbl { color: var(--ink); }
@keyframes md-col-up { from { transform: scaleY(0); } }

/* donut */
.md-donut { display: flex; align-items: center; gap: 14px; }
.md-donut-ring { position: relative; flex: none; width: 88px; height: 88px; }
.md-donut-arc { stroke: var(--ink); cursor: pointer; transition: opacity 160ms ease; }
.md-donut-arc.dim, .md-donut-row.dim { opacity: .28; }
.md-donut-mid { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; pointer-events: none; text-align: center; padding: 8px; }
.md-donut-v { font: 600 13px/1.1 var(--f-mono); color: var(--ink); font-variant-numeric: tabular-nums; }
.md-donut-l { font: 400 9.5px/1.2 var(--f-sans); color: var(--fg-3); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.md-donut-leg { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.md-donut-row { display: grid; grid-template-columns: 7px minmax(0, 1fr) auto auto; align-items: center; gap: 7px; font: 400 11px/15px var(--f-sans); cursor: pointer; transition: opacity 160ms ease; }
.md-donut-row > i { width: 7px; height: 7px; border-radius: 50%; background: var(--ink); }
.md-donut-row .n { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--fg-2); }
.md-donut-row .v { font: 500 10.5px/15px var(--f-mono); color: var(--ink); font-variant-numeric: tabular-nums; }
.md-donut-row .p { font: 400 10px/15px var(--f-mono); color: var(--fg-3); font-variant-numeric: tabular-nums; min-width: 26px; text-align: right; }

/* gauge */
.md-gauge { align-items: center; padding: 4px 0 2px; gap: 2px; }
.md-gauge-svg { width: 132px; height: auto; }
.md-gauge-trk { fill: none; stroke: var(--line-2); stroke-width: 8; stroke-linecap: round; }
.md-gauge-val { fill: none; stroke: var(--ink); stroke-width: 8; stroke-linecap: round; stroke-dasharray: 100; stroke-dashoffset: calc(100 - var(--v, 0) * 100); transition: stroke-dashoffset 600ms var(--ease-out); }
.md-gauge-num { margin-top: -18px; font: 600 18px/1.1 var(--f-mono); color: var(--ink); font-variant-numeric: tabular-nums; }
.md-gauge-lbl { font: 400 11px/15px var(--f-sans); color: var(--fg-3); }

/* ---------- files handed over ---------- */
.dlv { display: flex; flex-wrap: wrap; gap: 8px; align-self: flex-start; max-width: 92%; animation: rise 300ms var(--ease) both, rise-blur 520ms ease both; }
.dlv-card {
  display: flex; align-items: stretch; width: 304px; max-width: 100%;
  border-radius: 12px; background: var(--raised); overflow: hidden;
  transition: background 160ms, transform 200ms var(--ease-out);
}
.dlv-card:hover { background: var(--surface); transform: translateY(-1px); }
.dlv-main {
  flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; padding: 9px 10px;
  border: 0; outline: none; background: transparent; text-align: left; cursor: pointer;
}
.dlv-main:active { transform: none; }
.dlv-ico { flex: none; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 8px; background: color-mix(in srgb, var(--ink) 7%, transparent); color: var(--fg-2); }
.dlv-txt { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.dlv-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 500 12.5px/17px var(--f-sans); color: var(--ink); }
.dlv-desc { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 400 11px/15px var(--f-sans); color: var(--fg-3); }
.dlv-act { margin-left: auto; padding-left: 8px; font: 500 11px/16px var(--f-sans); color: var(--fg-3); transition: color 160ms; }
.dlv-main:hover .dlv-act { color: var(--ink); }
.dlv-dl {
  flex: none; width: 36px; display: grid; place-items: center; border: 0; border-left: 1px solid var(--line);
  background: transparent; color: var(--fg-3); cursor: pointer; transition: background 160ms, color 160ms;
}
.dlv-dl:hover { background: color-mix(in srgb, var(--ink) 7%, transparent); color: var(--ink); }
.dlv-dl[data-saved] { color: #3fb950; }

/* ---------- /stats ---------- */
.stats { align-self: flex-start; width: min(520px, 92%); display: grid; grid-template-columns: minmax(0, 1fr) repeat(4, auto); gap: 5px 18px; padding: 11px 14px; border: 0; border-radius: 12px; background: var(--raised); font: 400 12px/17px var(--f-sans); animation: rise 300ms var(--ease) both, rise-blur 520ms ease both; }
.stats .h { text-align: right; color: var(--fg-3); font: 500 11px/16px var(--f-sans); }
.stats .n { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink); }
.stats .v { text-align: right; color: var(--fg-2); font: 400 11.5px/17px var(--f-mono); font-variant-numeric: tabular-nums; }
.stats .t { margin-top: 3px; padding-top: 6px; border-top: 1px solid var(--line); color: var(--ink); }

/* ---------- what a turn changed ---------- */
.chg { --add: #3fb950; --del: #f85149; align-self: flex-start; width: min(560px, 92%); border: 0; border-radius: 12px; background: var(--raised); overflow: hidden; animation: rise 300ms var(--ease) both, rise-blur 520ms ease both; }
:root[data-theme="light"] .chg { --add: #1a7f37; --del: #cf222e; }
@media (prefers-color-scheme: light) { :root:not([data-theme="dark"]) .chg { --add: #1a7f37; --del: #cf222e; } }
.chg-head { display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 12px; text-align: left; font: 500 12.5px/17px var(--f-sans); color: var(--ink); }
.chg-title { margin-right: auto; }
.chg-chev { display: grid; place-items: center; color: var(--fg-3); transition: transform 200ms var(--ease-out); }
.chg[data-folded] .chg-chev { transform: rotate(-90deg); }
.chg-n { display: inline-flex; gap: 7px; font: 500 11.5px/16px var(--f-mono); }
.chg-n .a { color: var(--add); font-style: normal; }
.chg-n .d { color: var(--del); font-style: normal; }
.chg-list { border-top: 1px solid var(--line); max-height: 420px; overflow: auto; }
.chg[data-folded] .chg-list { display: none; }
.chg-row { display: flex; flex-wrap: wrap; align-items: center; }
.chg-row + .chg-row { border-top: 1px solid var(--line); }
.chg-line { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; padding: 6px 4px 6px 12px; text-align: left; font: 400 12px/17px var(--f-sans); transition: background 140ms; }
.chg-line:hover { background: var(--bg-hover); }
.chg-s { flex: none; width: 16px; text-align: center; font: 600 10.5px/16px var(--f-mono); color: var(--fg-3); }
.chg-row[data-s="added"] .chg-s { color: var(--add); }
.chg-row[data-s="deleted"] .chg-s { color: var(--del); }
.chg-p { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chg-dir { color: var(--fg-3); }
.chg-name { color: var(--ink); }
.chg-row[data-s="deleted"] .chg-name { text-decoration: line-through; text-decoration-color: var(--fg-4); }
.chg-open { flex: none; display: grid; place-items: center; width: 30px; height: 29px; color: var(--fg-3); transition: color 140ms; }
.chg-open:hover:not(:disabled) { color: var(--ink); }
.chg-open:disabled { opacity: 0.3; }
.chg .chg-diff-pre { display: none; flex: 1 0 100%; margin: 0; border-top: 1px solid var(--line); max-height: 320px; overflow: auto; white-space: pre; font-size: 11.5px; line-height: 17px; }
.chg .chg-row[data-open] .chg-diff-pre { display: block; }
.chg-diff-pre .dl { font-style: normal; }
.chg-more { padding: 6px 12px; border-top: 1px solid var(--line); font: 400 11.5px/16px var(--f-sans); color: var(--fg-3); }
.md-li-task { list-style: none; margin-left: -15px; }
.md-node-dot { fill: var(--fg-3); }
.md-dg-node.t0 .md-node-dot { fill: var(--ink); }
.md-dg-node.t1 .md-node-dot { fill: var(--line-3); }
.md-label.root { font-weight: 600; }
.md-dg-node.t1 .md-label { font-weight: 500; }
.md-dg-node.t2 .md-label, .md-dg-node.t3 .md-label, .md-dg-node.t4 .md-label, .md-dg-node.t5 .md-label { font-weight: 400; color: var(--fg-2); }

/* the chat never scrolls sideways: whatever is too wide wraps instead */
.log { overflow-x: hidden; }
.md { max-width: 100%; }
.md-code { max-width: 100%; }
.md-pre { white-space: pre-wrap; overflow-wrap: anywhere; overflow-x: hidden; }
.md-table-wrap { overflow-x: hidden; }
.md-table { table-layout: auto; width: auto; max-width: 100%; }
.md-table th, .md-table td { overflow-wrap: anywhere; word-break: normal; hyphens: none; }
.md-dg { overflow: hidden; }
.md-edges { display: flex; flex-direction: column; gap: 5px; padding: 2px 0; }
.md-edge-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.md-edge-node { padding: 1px 8px; border: 0; border-radius: 6px; background: var(--bg-raise); font: 500 12px/18px var(--f-sans); color: var(--ink); }
.md-edge-arrow { color: var(--fg-3); font: 400 11px/16px var(--f-mono); }
/* a table too wide for the column: one block per row, each cell labelled */
.md-table-stack { width: 100%; }
.md-table-stack thead { display: none; }
.md-table-stack tbody, .md-table-stack tr, .md-table-stack td { display: block; width: 100%; }
.md-table-stack tr { padding: 7px 0; border-bottom: 1px solid var(--line); }
.md-table-stack tr:last-child { border-bottom: 0; }
.md-table-stack td { text-align: left; display: grid; grid-template-columns: 92px minmax(0, 1fr); gap: 10px; padding: 1px 0; border: 0; }
.md-table-stack td::before { content: attr(data-label); color: var(--fg-3); font: 400 11.5px/19px var(--f-sans); overflow-wrap: break-word; }
.md-table-stack td[data-label=""]::before { content: none; }

/* ============================================================================
   Brain: the project vault, in the left column, and its note window.
   The tree and the window take Obsidian's shapes: quiet 13px rows with
   indentation guides, a purple selection, and a vault-coloured note.
   ============================================================================ */
:root {
  --brain-accent: #8b7cf6;
  --brain-red: #fb464c;
  --brain-orange: #e9973f;
  --brain-yellow: #e0de71;
  --brain-green: #44cf6e;
  --brain-cyan: #53dfdd;
  --brain-blue: #4c9aff;
  --brain-purple: #a882ff;
  --brain-pink: #fa99cd;
}
:root[data-theme="light"] {
  --brain-accent: #6b57e8;
  --brain-red: #e93147;
  --brain-orange: #ec7500;
  --brain-yellow: #b8860b;
  --brain-green: #08b94e;
  --brain-cyan: #009e9b;
  --brain-blue: #086ddd;
  --brain-purple: #7852ee;
  --brain-pink: #d53984;
}
@media (prefers-color-scheme: light) {
  :root:not([data-theme="dark"]) {
    --brain-accent: #6b57e8;
    --brain-red: #e93147;
    --brain-orange: #ec7500;
    --brain-yellow: #b8860b;
    --brain-green: #08b94e;
    --brain-cyan: #009e9b;
    --brain-blue: #086ddd;
    --brain-purple: #7852ee;
    --brain-pink: #d53984;
  }
}

/* the Brain button: the icon itself says the mode is on; a dot says the agents wrote */
#btnBrain { position: relative; }
#btnBrain[data-brain-on] { color: var(--brain-accent); }
#btnBrain[data-brain-on]:hover, #btnBrain[data-brain-on]:focus-visible { color: var(--brain-accent); }
#btnBrain[data-fresh]::after {
  content: ""; position: absolute; top: 5px; right: 5px; width: 5px; height: 5px; border-radius: 50%;
  background: var(--brain-accent); animation: brain-pulse 2s var(--ease) infinite;
}
@keyframes brain-pulse { 50% { opacity: .35; } }

/* the switch under Subagents / Agent */
.wm-sep { height: 1px; margin: 5px 8px; background: var(--line-2); }
.wm-brain {
  display: grid; grid-template-columns: 20px minmax(0, 1fr) 28px; align-items: center; gap: 8px;
  width: 100%; padding: 8px 9px; border-radius: 10px; text-align: left; color: var(--fg-2);
  transition: background 160ms ease, color 160ms ease;
}
.wm-brain:hover, .wm-brain:focus-visible { background: var(--surface); color: var(--ink); }
.wm-brain[aria-checked="true"] { color: var(--ink); }
.wm-brain[aria-checked="true"] .wm-opt-ico { color: var(--brain-accent); }
.wm-switch {
  position: relative; width: 28px; height: 16px; border-radius: 8px; background: color-mix(in srgb, var(--ink) 14%, transparent);
  transition: background 220ms var(--ease-out);
}
.wm-switch i {
  position: absolute; top: 3px; left: 3px; width: 10px; height: 10px; border-radius: 50%;
  background: var(--fg-3); transition: transform 240ms var(--ease-out), background 200ms ease;
}
.wm-brain[aria-checked="true"] .wm-switch { background: var(--brain-accent); box-shadow: none; }
.wm-brain[aria-checked="true"] .wm-switch i { transform: translateX(12px); background: #ffffff; }

/* the pane in the left column: the projects, and under each its brains.
   The tree is the one of Settings > Subagent use: a title, a rail, a head per project, a branch per brain. */
.brain-pane {
  position: absolute; inset: 0; display: flex; flex-direction: column;
  padding: 0 8px 6px 14px; background: var(--bg);
  opacity: 0; transform: translateX(14px); visibility: hidden; pointer-events: none;
  transition: opacity 150ms ease 100ms, transform 320ms var(--ease-out), visibility 0s linear 320ms;
}
.brain-pane:focus { outline: none; }
.files-body[data-brain] .brain-pane {
  opacity: 1; transform: none; visibility: visible; pointer-events: auto;
  transition: opacity 150ms ease 20ms, transform 420ms var(--ease-out), visibility 0s;
}
.bt {
  --bt-ease: cubic-bezier(0.22, 1, 0.36, 1);
  position: relative; flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain;
  padding: 10px 6px 28px 4px; scrollbar-width: none;
  -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 32px), transparent); mask-image: linear-gradient(to bottom, #000 calc(100% - 32px), transparent);
}
.bt::-webkit-scrollbar { display: none; width: 0; height: 0; }
.bt-title { padding: 8px 0; color: var(--ink); font: 600 13px/1.2 var(--f-sans); user-select: none; }
.bt-group { position: relative; display: flex; flex-direction: column; padding-left: 14px; }
.bt-group::before { content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 1px; background: linear-gradient(to bottom, var(--line-2) 0%, var(--line-2) 60%, transparent 100%); transition: opacity 400ms ease; }
.bt-group[data-empty]::before { opacity: 0; }
.bt-sec { border-radius: 8px; transition: background 180ms ease, box-shadow 180ms ease; }
.bt-sec[data-enter] { animation: bt-in 400ms var(--bt-ease) backwards, bt-blur 400ms ease backwards; }
.bt-sec[data-over] { background: color-mix(in srgb, var(--brain-accent) 14%, transparent); }
.bt-head-wrap { position: relative; }
.bt-head { display: flex; align-items: baseline; gap: 8px; width: 100%; padding: 8px 0; text-align: left; color: var(--fg-3); font: 500 13px/1.2 var(--f-sans); transition: color 260ms ease, opacity 200ms ease; }
.bt-head .hl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bt-head .tag { flex: none; min-width: 44px; text-align: right; font: 400 10px/1 var(--f-mono); color: var(--fg-4); font-variant-numeric: tabular-nums; transition: opacity 160ms ease; }
.bt-head:hover, .bt-head:focus-visible, .bt-sec[data-open] .bt-head, .bt-sec[data-current] .bt-head { outline: none; color: var(--ink); }
.bt-sec[data-current] .bt-head .hl::after { content: ""; display: inline-block; width: 5px; height: 5px; margin-left: 8px; border-radius: 50%; background: var(--brain-accent); vertical-align: 1px; }
.bt-sec[data-missing] .bt-head { opacity: .45; text-decoration: line-through; text-decoration-thickness: 1px; }
.bt-body { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 380ms var(--bt-ease); }
.bt-sec[data-open] .bt-body { grid-template-rows: 1fr; }
.bt-fold { min-height: 0; margin-right: -8px; padding-right: 8px; overflow: hidden; }
.bt-tree { position: relative; padding: 4px 0; opacity: 0; transition: opacity 260ms ease; }
.bt-sec[data-open] .bt-tree { opacity: 1; transition: opacity 320ms ease 80ms; }
.bt-row { position: relative; }
.bt-row[data-enter] { animation: bt-in 350ms var(--bt-ease) backwards, bt-blur 350ms ease backwards; }
@keyframes bt-in { from { opacity: 0; transform: translateX(-8px); } }
@keyframes bt-blur { from { filter: blur(5px); } }
.bt-br { position: absolute; top: 0; left: 0; overflow: visible; pointer-events: none; }
.bt-br path { fill: none; stroke: var(--line-2); stroke-width: 1; stroke-linecap: round; stroke-linejoin: round; transition: stroke 300ms ease; }
.bt-row.last > .bt-item .bt-br .d { opacity: 0; }
.bt-br .s { opacity: 0; }
.bt-row:first-child > .bt-item .bt-br .s { opacity: 1; }
.bt-item { position: relative; display: flex; align-items: center; width: 100%; height: 28px; padding: 0 0 0 30px; text-align: left; color: var(--fg-3); white-space: nowrap; font: 400 13px/1.2 var(--f-sans); cursor: grab; transition: color 260ms ease; }
.bt-item .lbl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.bt-item .lbl:has(.bt-in), .bt-head .hl:has(.bt-in) { overflow: visible; }
.bt-item .lv { flex: none; width: 44px; text-align: right; font: 400 10px/1 var(--f-mono); color: var(--fg-4); font-variant-numeric: tabular-nums; transition: opacity 160ms ease; }
.bt-item:hover, .bt-item:focus-visible { outline: none; color: var(--ink); }
.bt-item[data-active] { color: var(--ink); font-weight: 500; }
.bt-item[data-active] .bt-br .s, .bt-item[data-active] .bt-br .t, .bt-item[data-active] .bt-br .c { stroke: var(--ink); }
.bt-row[data-trail] > .bt-item .bt-br .s, .bt-row[data-trail] > .bt-item .bt-br .t, .bt-row[data-trail] > .bt-item .bt-br .d { stroke: var(--ink); }
.bt-item[data-dragging] { opacity: .35; }
.bt-add { cursor: pointer; color: var(--fg-4); }
.bt-add .lbl { display: flex; align-items: center; }
.bt-add .lbl svg { margin-left: -2px; }
.bt-add:hover, .bt-add:focus-visible { color: var(--ink); }
.bt-in {
  width: calc(100% + 6px); height: 22px; margin-left: -6px; padding: 0 6px; border: 0; border-radius: 6px; outline: 0;
  background: var(--bg-sel); color: var(--ink); font: 400 13px/1 var(--f-sans);
}
.bt-in::placeholder { color: var(--fg-4); }
.bt-acts { position: absolute; right: -6px; top: 50%; display: flex; align-items: center; gap: 0; transform: translateY(-50%); opacity: 0; transition: opacity 160ms ease; }
.bt-act { display: grid; place-items: center; width: 22px; height: 22px; border-radius: 6px; color: var(--fg-4); transition: background 160ms ease, color 160ms ease; }
.bt-head-wrap:hover .bt-acts, .bt-row:hover .bt-acts, .bt-acts:focus-within { opacity: 1; }
.bt-head-wrap:hover .tag, .bt-row:hover .lv, .bt-head-wrap:focus-within .tag, .bt-row:focus-within .lv { opacity: 0; }
.bt-act:hover, .bt-act:focus-visible { background: var(--bg-hover); color: var(--ink); outline: none; }
.bt-x[data-armed] { background: color-mix(in srgb, #ff6b6b 16%, transparent); color: #ff6b6b; }

/* the colour of a note: its dot in the note window, in the colour picker and in a graph group */
.nw-colordot[data-color="red"], .nw-swatch[data-color="red"], .nw-dot[data-color="red"], .nw-prop-dot[data-color="red"], .gv-dot[data-color="red"] { background: var(--brain-red); }
.nw-colordot[data-color="orange"], .nw-swatch[data-color="orange"], .nw-dot[data-color="orange"], .nw-prop-dot[data-color="orange"], .gv-dot[data-color="orange"] { background: var(--brain-orange); }
.nw-colordot[data-color="yellow"], .nw-swatch[data-color="yellow"], .nw-dot[data-color="yellow"], .nw-prop-dot[data-color="yellow"], .gv-dot[data-color="yellow"] { background: var(--brain-yellow); }
.nw-colordot[data-color="green"], .nw-swatch[data-color="green"], .nw-dot[data-color="green"], .nw-prop-dot[data-color="green"], .gv-dot[data-color="green"] { background: var(--brain-green); }
.nw-colordot[data-color="cyan"], .nw-swatch[data-color="cyan"], .nw-dot[data-color="cyan"], .nw-prop-dot[data-color="cyan"], .gv-dot[data-color="cyan"] { background: var(--brain-cyan); }
.nw-colordot[data-color="blue"], .nw-swatch[data-color="blue"], .nw-dot[data-color="blue"], .nw-prop-dot[data-color="blue"], .gv-dot[data-color="blue"] { background: var(--brain-blue); }
.nw-colordot[data-color="purple"], .nw-swatch[data-color="purple"], .nw-dot[data-color="purple"], .nw-prop-dot[data-color="purple"], .gv-dot[data-color="purple"] { background: var(--brain-purple); }
.nw-colordot[data-color="pink"], .nw-swatch[data-color="pink"], .nw-dot[data-color="pink"], .nw-prop-dot[data-color="pink"], .gv-dot[data-color="pink"] { background: var(--brain-pink); }

/* New Folder: the project is named where the button is */
.np {
  position: fixed; z-index: 90; width: 320px; display: flex; flex-wrap: wrap; gap: 6px; padding: 8px; border-radius: 12px;
  background: var(--menu); box-shadow: var(--shadow);
  opacity: 0; filter: blur(3px); transform: translateY(-6px) scale(.98); transform-origin: top left;
  transition: opacity 150ms ease, filter 200ms ease, transform 240ms var(--ease-out);
}
.np[hidden] { display: none; }
.np[data-open] { opacity: 1; filter: none; transform: none; }
.np-in {
  flex: 1; min-width: 0; height: 32px; padding: 0 10px; border: 0; border-radius: 8px; outline: 0;
  background: var(--bg-raise); color: var(--ink); font: 400 13px/1 var(--f-sans);
  transition: background 160ms ease;
}
.np-in:focus { background: var(--bg-sel); }
.np-in::placeholder { color: var(--fg-3); }
.np-go { flex: none; height: 32px; padding: 0 13px; border-radius: 8px; background: var(--ink); color: var(--bg); font: 500 12px/1 var(--f-sans); transition: transform 140ms var(--ease-out), opacity 160ms ease; }
.np-go:hover { opacity: .88; }
.np-go:active { transform: scale(.96); }
.np-browse { flex: none; display: grid; place-items: center; width: 32px; height: 32px; border-radius: 8px; background: var(--surface); color: var(--fg-2); transition: background 160ms ease, color 160ms ease; }
.np-browse:hover, .np-browse:focus-visible { background: var(--bg-sel); color: var(--ink); }
.np-err { flex-basis: 100%; padding: 1px 3px 1px; color: #ff6b6b; font: 400 11.5px/1.35 var(--f-sans); }
.np-err[hidden] { display: none; }
.np[data-shake] { animation: np-shake 320ms ease; }
@keyframes np-shake { 25% { transform: translateX(-4px); } 75% { transform: translateX(4px); } }

/* [[wiki links]] in a note */
.md-wikilink {
  display: inline; padding: 0 2px; border: 0; border-radius: 3px; background: color-mix(in srgb, var(--brain-accent) 13%, transparent);
  color: var(--brain-accent); font: inherit; cursor: pointer; text-decoration: none;
}
.md-wikilink:hover, .md-wikilink:focus-visible { background: color-mix(in srgb, var(--brain-accent) 24%, transparent); }
.md-wikilink[data-missing] { background: transparent; color: var(--fg-2); border-bottom: 1px dashed var(--fg-4); border-radius: 0; }

@media (max-width: 980px) {
  .brain-pane { padding: 8px 6px 4px 12px; }
}

/* ---------- the graph: the selected brain in the middle, in the shapes of Obsidian's graph view ---------- */
:root {
  --gv-node: #b3b3b3;
  --gv-line: #3a3a3a;
  --gv-text: #dadada;
  --gv-faint: #7c7c7c;
}
:root[data-theme="light"] {
  --gv-node: #5c5c5c;
  --gv-line: #d2d2d2;
  --gv-text: #222222;
  --gv-faint: #8a8a8a;
}
@media (prefers-color-scheme: light) {
  :root:not([data-theme="dark"]) {
    --gv-node: #5c5c5c;
    --gv-line: #d2d2d2;
    --gv-text: #222222;
    --gv-faint: #8a8a8a;
  }
}
.gv { position: absolute; inset: 0; z-index: 3; pointer-events: none; transition: opacity 150ms ease 90ms, filter 450ms ease 80ms, visibility 0s; }
.gv[hidden] { display: block; opacity: 0; filter: blur(5px); visibility: hidden; transition: filter 220ms ease-in, opacity 140ms ease 70ms, visibility 0s linear 220ms; }
.gv-top { position: absolute; left: 14px; top: 12px; display: flex; align-items: center; gap: 10px; pointer-events: auto; }
.gv-gear {
  display: grid; place-items: center; width: 30px; height: 30px; border-radius: 9px; color: var(--fg-3);
  background: color-mix(in srgb, var(--pane) 72%, transparent);
  transition: background 160ms ease, color 160ms ease, transform 140ms var(--ease-out);
}
.gv-gear svg { transition: transform 420ms var(--ease-out); }
.gv-gear:hover, .gv-gear:focus-visible, .gv-gear[data-on] { background: var(--bg-hover); color: var(--ink); }
.gv-gear[data-on] svg { transform: rotate(60deg); }
.gv-gear:active { transform: scale(.94); }
.gv-title { display: flex; align-items: baseline; gap: 9px; min-width: 0; pointer-events: none; }
.gv-name { color: var(--fg-2); font: 500 12.5px/1 var(--f-sans); white-space: nowrap; }
.gv-stat { color: var(--fg-4); font: 400 10.5px/1 var(--f-mono); white-space: nowrap; }
.gv-panel {
  position: absolute; left: 14px; top: 50px; width: 244px; max-height: calc(100% - 68px); overflow-y: auto; overscroll-behavior: contain;
  padding: 4px 12px 10px; border-radius: 12px; background: var(--menu); box-shadow: var(--shadow);
  scrollbar-width: none; pointer-events: auto;
  transition: opacity 140ms ease 20ms, filter 420ms ease, transform 280ms var(--ease-out), visibility 0s;
}
.gv-panel::-webkit-scrollbar { display: none; width: 0; height: 0; }
.gv-panel[hidden] {
  display: block; opacity: 0; filter: blur(5px); transform: translateY(-6px); visibility: hidden; pointer-events: none;
  transition: filter 220ms ease-in, opacity 140ms ease 70ms, transform 220ms var(--ease-out), visibility 0s linear 220ms;
}
.gv-bar { display: flex; justify-content: flex-end; gap: 2px; padding: 4px 0 2px; }
.gv-icon { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 6px; color: var(--fg-3); transition: background 140ms ease, color 140ms ease; }
.gv-icon:hover, .gv-icon:focus-visible { background: var(--bg-hover); color: var(--ink); }
.gv-sec { border-top: 1px solid var(--line); }
.gv-head { display: flex; align-items: center; gap: 6px; width: 100%; height: 34px; text-align: left; color: var(--fg-2); font: 500 12.5px/1 var(--f-sans); transition: color 160ms ease; }
.gv-head:hover, .gv-head:focus-visible { outline: none; color: var(--ink); }
.gv-chev { display: grid; place-items: center; width: 12px; color: var(--fg-4); transition: transform 220ms var(--ease-out); }
.gv-sec[data-open] .gv-chev { transform: rotate(90deg); }
.gv-body { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 300ms var(--ease-out); }
.gv-sec[data-open] .gv-body { grid-template-rows: 1fr; }
.gv-inner { min-height: 0; overflow: hidden; display: flex; flex-direction: column; gap: 1px; }
.gv-sec[data-open] .gv-inner { padding-bottom: 8px; }
.gv-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 30px; color: var(--fg-2); font: 400 12px/1.25 var(--f-sans); }
.gv-label { min-width: 0; }
.gv-sw { position: relative; flex: none; width: 28px; height: 16px; border-radius: 8px; background: color-mix(in srgb, var(--ink) 14%, transparent); transition: background 220ms var(--ease-out); }
.gv-sw i { position: absolute; top: 3px; left: 3px; width: 10px; height: 10px; border-radius: 50%; background: var(--fg-3); transition: transform 240ms var(--ease-out), background 200ms ease; }
.gv-sw[aria-checked="true"] { background: var(--brain-accent); box-shadow: none; }
.gv-sw[aria-checked="true"] i { transform: translateX(12px); background: #ffffff; }
.gv-slider input[type="range"] { -webkit-appearance: none; appearance: none; flex: none; width: 108px; height: 18px; background: transparent; cursor: pointer; }
.gv-slider input[type="range"]:focus-visible { outline: none; }
.gv-slider input[type="range"]::-webkit-slider-runnable-track { height: 3px; border-radius: 2px; background: linear-gradient(to right, var(--brain-accent) var(--fill, 50%), var(--line-2) var(--fill, 50%)); }
.gv-slider input[type="range"]::-webkit-slider-thumb { -webkit-appearance: none; width: 12px; height: 12px; margin-top: -4.5px; border-radius: 50%; background: var(--ink); transition: transform 140ms var(--ease-out); }
.gv-slider input[type="range"]:hover::-webkit-slider-thumb, .gv-slider input[type="range"]:focus-visible::-webkit-slider-thumb { transform: scale(1.18); }
.gv-search, .gv-gq {
  width: 100%; height: 28px; padding: 0 9px; border: 0; border-radius: 7px; outline: 0; background: var(--bg-raise); color: var(--ink);
  font: 400 12px/1 var(--f-sans); transition: background 160ms ease;
}
.gv-search { margin: 2px 0 4px; }
.gv-search:focus, .gv-gq:focus { background: var(--bg-sel); }
.gv-search::placeholder, .gv-gq::placeholder { color: var(--fg-4); }
.gv-groups { display: flex; flex-direction: column; gap: 5px; }
.gv-groups:not(:empty) { padding: 2px 0 6px; }
.gv-group { display: flex; align-items: center; gap: 6px; }
.gv-dot { flex: none; width: 14px; height: 14px; border-radius: 50%; transition: transform 120ms var(--ease-out); }
.gv-dot:hover { transform: scale(1.18); }
.gv-gq { flex: 1; min-width: 0; height: 26px; }
.gv-gx { flex: none; width: 22px; height: 22px; }
.gv-btn { width: 100%; height: 28px; margin-top: 4px; border-radius: 7px; background: var(--surface); color: var(--fg-2); font: 500 12px/1 var(--f-sans); transition: background 160ms ease, color 160ms ease, transform 140ms var(--ease-out); }
.gv-btn:hover, .gv-btn:focus-visible { background: var(--bg-sel); color: var(--ink); outline: none; }
.gv-btn:active { transform: scale(.98); }
.gv-empty { position: absolute; inset: 0 var(--chat-w) 0 0; display: flex; align-items: center; justify-content: center; pointer-events: none; }
.gv-empty[hidden] { display: none; }
.gv-make { pointer-events: auto; height: 32px; padding: 0 16px; border-radius: 16px; background: var(--surface); color: var(--fg-2); font: 500 12.5px/1 var(--f-sans); transition: background 160ms ease, color 160ms ease, transform 140ms var(--ease-out); }
.gv-make:hover, .gv-make:focus-visible { background: var(--bg-sel); color: var(--ink); outline: none; }
.gv-make:active { transform: scale(.97); }
.gv-none { color: var(--fg-4); font: 400 11.5px/1.4 var(--f-mono); }
@media (max-width: 980px) { .gv-empty { right: var(--chat-w); } }

/* ---------- the edge of a list that scrolls (edges.js) ----------
   What goes behind the top or the bottom edge blurs and fades first; nothing is drawn at rest. */
.edge-veil { position: absolute; pointer-events: none; }
.edge-veil[hidden] { display: none; }
.edge-veil i { position: absolute; inset: 0; }
[data-edged][data-edged] {
  -webkit-mask-image: linear-gradient(to bottom, transparent 0, transparent calc(var(--et, 0px) * 0.14), rgba(0,0,0,.08) calc(var(--et, 0px) * 0.32), rgba(0,0,0,.3) calc(var(--et, 0px) * 0.52), rgba(0,0,0,.65) calc(var(--et, 0px) * 0.76), #000 var(--et, 0px), #000 calc(100% - var(--eb, 0px)), rgba(0,0,0,.65) calc(100% - var(--eb, 0px) * 0.76), rgba(0,0,0,.3) calc(100% - var(--eb, 0px) * 0.52), rgba(0,0,0,.08) calc(100% - var(--eb, 0px) * 0.32), transparent calc(100% - var(--eb, 0px) * 0.14), transparent 100%);
  mask-image: linear-gradient(to bottom, transparent 0, transparent calc(var(--et, 0px) * 0.14), rgba(0,0,0,.08) calc(var(--et, 0px) * 0.32), rgba(0,0,0,.3) calc(var(--et, 0px) * 0.52), rgba(0,0,0,.65) calc(var(--et, 0px) * 0.76), #000 var(--et, 0px), #000 calc(100% - var(--eb, 0px)), rgba(0,0,0,.65) calc(100% - var(--eb, 0px) * 0.76), rgba(0,0,0,.3) calc(100% - var(--eb, 0px) * 0.52), rgba(0,0,0,.08) calc(100% - var(--eb, 0px) * 0.32), transparent calc(100% - var(--eb, 0px) * 0.14), transparent 100%);
}
.plugins-pane[data-enter] > .edge-veil { animation: none; }


/* ---------- Managers Studio (replaces stage behind floating chat like Subagents; zero outlines) ---------- */
.managers-pane {
  --mg-ease: cubic-bezier(0.22, 1, 0.36, 1);
  grid-column: 2 / 4; grid-row: 1; position: relative; z-index: 2; min-width: 0; min-height: 0;
  display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); overflow: hidden;
  border-top-left-radius: 14px; background: var(--pane);
  opacity: 0; transform: translateY(8px) scale(0.992); visibility: hidden; pointer-events: none;
  will-change: opacity, transform;
  transition: opacity 150ms ease, transform 180ms var(--mg-ease), visibility 0s linear 180ms;
}
.app[data-managers] .managers-pane {
  opacity: 1; transform: none; visibility: visible; pointer-events: auto;
  transition: opacity 200ms var(--mg-ease), transform 220ms var(--mg-ease), visibility 0s;
}
/* Floating chat over Managers: completely transparent visually and click-through in open areas so nodes/cards behind chat remain visible and draggable */
.app[data-managers] .chat,
.app[data-managers] .chat-stage,
.app[data-managers] .log { pointer-events: none; background: transparent; }
.app[data-managers] .chat-actions,
.app[data-managers] .composer,
.app[data-managers] .log > *,
.app[data-managers] .chat-stage[data-history] .hist,
.app[data-managers] .pb-menu { pointer-events: auto; }
/* Slight translucent pill/card surface behind chat messages ONLY while inside Node Studio so messages read crisply over nodes */
.app[data-managers-studio] .log > .msg,
.app[data-managers-studio] .log > .todo,
.app[data-managers-studio] .log > .ap,
.app[data-managers-studio] .log > .tl {
  padding: 8px 13px; border-radius: 13px;
  background: color-mix(in srgb, var(--bg-raise) 84%, transparent);
  -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px);
}
.app[data-managers-studio] .log > .msg.me { padding-right: 15px; }
.app[data-managers-studio] .log > .msg.me::before { right: 6px; top: 8px; bottom: 8px; }
.app[data-managers-studio] .log > .msg.zen { padding-left: 15px; }
.app[data-managers-studio] .log > .msg.zen::before { left: 6px; top: 8px; bottom: 8px; }
.app[data-managers-studio] .log > .todo { padding-left: 15px; }
.app[data-managers-studio] .log > .todo::before { left: 6px; top: 8px; bottom: 8px; }
.mgr-view {
  grid-area: 1 / 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden;
  transition: opacity 240ms var(--mg-ease), filter 240ms ease, transform 280ms var(--mg-ease), visibility 0s linear 0s;
}
.managers-pane[data-studio="1"] .mgr-list-view,
.managers-pane:not([data-studio="1"]) .mgr-studio-view {
  opacity: 0; filter: blur(4px); visibility: hidden; pointer-events: none;
  transition: opacity 180ms ease, filter 180ms ease, transform 240ms var(--mg-ease), visibility 0s linear 240ms;
}
.managers-pane[data-studio="1"] .mgr-list-view { transform: translateX(-14px) scale(0.985); }
.managers-pane:not([data-studio="1"]) .mgr-studio-view { transform: translateX(14px) scale(0.985); }

.mgr-head {
  flex: none; display: flex; align-items: center; gap: 8px; height: 48px; padding: 0 calc(var(--chat-w) + 14px) 0 14px;
  background: transparent;
}
.mgr-title { font: 600 13.5px/1 var(--f-sans); color: var(--ink); letter-spacing: -0.01em; margin-right: 4px; }
.mgr-search {
  flex: 1 0 148px; min-width: 148px; max-width: 260px; height: 30px; padding: 0 11px; border: 0; outline: none; border-radius: 15px;
  background: color-mix(in srgb, var(--ink) 4.5%, transparent); color: var(--ink); font: 400 12px/1 var(--f-sans);
  transition: background 160ms var(--mg-ease);
}
.mgr-search:focus { background: color-mix(in srgb, var(--ink) 8%, transparent); }
.mgr-search::placeholder { color: var(--fg-3); }
.mgr-spacer { flex: 1 999 0; min-width: 0; }
.mgr-pill {
  flex: none; display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 11px;
  border: 0; outline: none; border-radius: 14px; background: color-mix(in srgb, var(--ink) 6%, transparent);
  color: var(--fg-2); font: 500 11.5px/1 var(--f-sans); white-space: nowrap;
  transition: background 160ms var(--mg-ease), color 150ms ease, transform 130ms var(--mg-ease);
}
.mgr-pill:hover { background: color-mix(in srgb, var(--ink) 11%, transparent); color: var(--ink); }
.mgr-pill:active { transform: scale(0.96); }
.mgr-pill.primary { background: var(--ink); color: var(--bg); }
.mgr-pill.primary:hover { opacity: 0.88; background: var(--ink); color: var(--bg); }
.mgr-pill.danger:hover { color: #f85149; background: color-mix(in srgb, #f85149 12%, transparent); }
.mgr-close {
  flex: none; width: 28px; height: 28px; display: grid; place-items: center; border-radius: 14px;
  color: var(--fg-3); transition: background 160ms ease, color 150ms ease;
}
.mgr-close:hover { background: color-mix(in srgb, var(--ink) 8%, transparent); color: var(--ink); }

.mgr-inline-bar {
  flex: none; display: grid; grid-template-rows: 0fr; opacity: 0; overflow: hidden;
  transition: grid-template-rows 220ms var(--mg-ease), opacity 180ms ease;
}
.mgr-inline-bar[data-open="1"] { grid-template-rows: 1fr; opacity: 1; }
.mgr-inline-bar-in { min-height: 0; overflow: hidden; padding: 0 calc(var(--chat-w) + 14px) 0 14px; }
.mgr-creator {
  margin-bottom: 10px; padding: 12px 14px; border-radius: 14px; background: var(--bg-raise);
  box-shadow: var(--shadow); display: flex; flex-direction: column; gap: 8px;
}
.mgr-creator-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.mgr-input, .mgr-textarea, .mgr-select {
  width: 100%; border: 0; outline: none; border-radius: 9px;
  background: color-mix(in srgb, var(--ink) 4.5%, transparent); color: var(--ink);
  font: 400 12px/1.45 var(--f-sans); transition: background 150ms ease;
}
.mgr-input { height: 30px; padding: 0 10px; }
.mgr-textarea { padding: 7px 10px; resize: vertical; min-height: 54px; }
.mgr-select { height: 26px; padding: 0 8px; font-size: 11.5px; cursor: pointer; }
.mgr-select option { background: var(--menu); color: var(--ink); }
.mgr-input:focus, .mgr-textarea:focus, .mgr-select:focus { background: color-mix(in srgb, var(--ink) 8%, transparent); }
.mgr-input::placeholder, .mgr-textarea::placeholder { color: var(--fg-3); }

.mgr-list-scroll {
  flex: 1; min-height: 0; overflow-y: auto; padding: 4px calc(var(--chat-w) + 14px) 28px 14px; display: flex; flex-direction: column; gap: 10px;
  scrollbar-width: none;
}
.mgr-list-scroll::-webkit-scrollbar { display: none; }

.mgr-sec {
  display: flex; flex-direction: column; border-radius: 14px; background: color-mix(in srgb, var(--ink) 2.2%, transparent);
  transition: background 180ms ease;
}
.mgr-sec[data-drop="1"] { background: color-mix(in srgb, var(--ink) 7%, transparent); }
.mgr-sec-head {
  display: flex; align-items: center; gap: 7px; padding: 8px 11px; cursor: pointer; user-select: none;
}
.mgr-sec-chev {
  flex: none; color: var(--fg-3); transition: transform 220ms var(--mg-ease), color 150ms ease;
}
.mgr-sec[data-open="1"] .mgr-sec-chev { transform: rotate(90deg); color: var(--fg-2); }
.mgr-sec-title { flex: 1; min-width: 0; font: 500 12.5px/1.2 var(--f-sans); color: var(--fg-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mgr-sec[data-open="1"] .mgr-sec-title { color: var(--ink); }
.mgr-sec-title-in {
  flex: 1; min-width: 0; height: 24px; padding: 0 7px; border-radius: 7px; background: var(--surface);
  color: var(--ink); font: 500 12.5px/1 var(--f-sans);
}
.mgr-sec-count { font: 400 10.5px/1 var(--f-mono); color: var(--fg-3); padding: 3px 7px; border-radius: 999px; background: color-mix(in srgb, var(--ink) 5%, transparent); }
.mgr-sec-act {
  width: 22px; height: 22px; display: grid; place-items: center; border-radius: 7px; color: var(--fg-3); opacity: 0;
  transition: opacity 140ms ease, background 140ms ease, color 140ms ease;
}
.mgr-sec-head:hover .mgr-sec-act, .mgr-sec-act:focus-visible { opacity: 1; }
.mgr-sec-act:hover { background: color-mix(in srgb, var(--ink) 8%, transparent); color: var(--ink); }

.mgr-sec-body { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 260ms var(--mg-ease); }
.mgr-sec[data-open="1"] .mgr-sec-body { grid-template-rows: 1fr; }
.mgr-sec-fold { min-height: 0; overflow: hidden; }
.mgr-cards { display: flex; flex-direction: column; gap: 6px; padding: 2px 9px 10px; min-height: 12px; }
.mgr-cards-empty { font: 400 11.5px/1.4 var(--f-sans); color: var(--fg-4); padding: 8px 6px; text-align: center; }

.mgr-card {
  position: relative; display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border-radius: 12px;
  background: var(--bg-raise); cursor: pointer; user-select: none;
  transition: background 160ms var(--mg-ease), transform 180ms var(--mg-ease), opacity 140ms ease;
}
.mgr-card:hover { background: var(--surface); transform: translateY(-1px); }
.mgr-card[data-dragging="1"] { opacity: 0.42; transform: scale(0.985); }
.mgr-card[data-drop-before="1"] { box-shadow: inset 0 2px 0 var(--ink); }
.mgr-card[data-drop-file="1"] { background: color-mix(in srgb, var(--ink) 10%, var(--surface)); }
.mgr-grip { flex: none; margin-top: 2px; color: var(--fg-4); cursor: grab; display: flex; padding: 2px; }
.mgr-card:hover .mgr-grip { color: var(--fg-3); }
.mgr-card-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.mgr-card-top { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.mgr-card-name { font: 500 13px/1.25 var(--f-sans); color: var(--ink); }
.mgr-tag {
  padding: 2px 7px; border-radius: 999px; background: color-mix(in srgb, var(--ink) 6%, transparent);
  color: var(--fg-3); font: 500 10px/1.1 var(--f-mono);
}
.mgr-tag.custom { background: color-mix(in srgb, var(--ink) 12%, transparent); color: var(--ink); }
.mgr-card-use { font: 400 12px/1.42 var(--f-sans); color: var(--fg-2); }
.mgr-card-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 2px; }
.mgr-chip {
  padding: 2px 7px; border-radius: 6px; background: color-mix(in srgb, var(--ink) 4%, transparent);
  color: var(--fg-3); font: 400 10.5px/1.2 var(--f-mono);
}

/* ---------- View 2: ComfyUI-style Manager Environment Node Studio ---------- */
.mgr-studio-head {
  position: relative; z-index: 6; flex: none; display: flex; flex-wrap: nowrap; align-items: center; gap: 4px;
  padding: 7px calc(var(--chat-w) + 12px) 7px 12px; background: transparent;
}
.mgr-studio-head .mgr-pill { height: 26px; padding: 0 9px; font-size: 11px; }
.mgr-title-edit {
  flex: 0 1 145px; min-width: 68px; max-width: 155px; height: 26px; padding: 0 7px; border-radius: 8px;
  background: transparent; color: var(--ink); font: 600 13px/1 var(--f-sans);
}
.mgr-title-edit:hover, .mgr-title-edit:focus { background: color-mix(in srgb, var(--ink) 6%, transparent); }
.mgr-save-state { font: 400 11px/1 var(--f-mono); color: var(--fg-3); white-space: nowrap; }

.mgr-studio-body { position: relative; flex: 1; min-height: 0; display: flex; overflow: hidden; }
.mgr-canvas-wrap {
  position: relative; flex: 1; min-width: 0; min-height: 0; overflow: hidden; cursor: grab; user-select: none;
  background-color: var(--pane);
  background-image: radial-gradient(var(--dotgrid) 1.25px, transparent 1.25px);
}
.mgr-canvas-wrap[data-panning="1"] { cursor: grabbing; }
.mgr-canvas-wrap[data-drop-file="1"]::after {
  content: "Drop files, folders, or skills onto the environment";
  position: absolute; inset: 14px; z-index: 20; border-radius: 16px; display: grid; place-items: center;
  background: color-mix(in srgb, var(--bg) 78%, transparent); backdrop-filter: blur(6px);
  color: var(--ink); font: 500 13px/1 var(--f-sans); pointer-events: none;
}

.mgr-world { position: absolute; left: 0; top: 0; width: 0; height: 0; transform-origin: 0 0; will-change: transform; }
.mgr-wires { position: absolute; left: 0; top: 0; width: 1px; height: 1px; overflow: visible; pointer-events: none; z-index: 2; }
.mgr-wire-hit { fill: none; stroke: transparent; stroke-width: 14px; pointer-events: stroke; cursor: pointer; }
.mgr-wire { fill: none; stroke: var(--fg-3); stroke-width: 2px; stroke-linecap: round; opacity: 0.72; transition: stroke 140ms ease, opacity 140ms ease, stroke-width 140ms ease; }
.mgr-wire-group:hover .mgr-wire { stroke: var(--ink); stroke-width: 2.6px; opacity: 1; }
.mgr-wire-draft { fill: none; stroke: var(--ink); stroke-width: 2px; stroke-dasharray: 5 5; opacity: 0.85; pointer-events: none; }
.mgr-wire-del { opacity: 0; pointer-events: none; transition: opacity 120ms ease; cursor: pointer; }
.mgr-wire-group:hover .mgr-wire-del { opacity: 1; pointer-events: auto; }
.mgr-wire-del circle { fill: var(--ink); }
.mgr-wire-del path { stroke: var(--bg); stroke-width: 1.5px; stroke-linecap: round; }

.mgr-space {
  position: absolute; z-index: 1; border-radius: 16px;
  background: color-mix(in srgb, var(--ink) 3.4%, transparent);
  transition: background 150ms ease;
}
.mgr-space:hover { background: color-mix(in srgb, var(--ink) 5%, transparent); }
.mgr-space-head {
  display: flex; align-items: center; gap: 6px; padding: 8px 11px; cursor: grab;
}
.mgr-space-head:active { cursor: grabbing; }
.mgr-space-title {
  flex: 1; min-width: 0; height: 22px; padding: 0 6px; border-radius: 6px; background: transparent;
  color: var(--fg-2); font: 500 11.5px/1 var(--f-sans);
}
.mgr-space-title:focus { background: color-mix(in srgb, var(--ink) 7%, transparent); color: var(--ink); }
.mgr-space-resize {
  position: absolute; right: 4px; bottom: 4px; width: 16px; height: 16px; cursor: nwse-resize;
  display: grid; place-items: center; color: var(--fg-4); border-radius: 6px;
}
.mgr-space-resize:hover { color: var(--ink); }

.mgr-node {
  position: absolute; z-index: 4; width: 236px; border-radius: 14px; background: var(--raised);
  box-shadow: 0 14px 34px -16px rgba(0, 0, 0, 0.72);
  display: flex; flex-direction: column; transition: width 180ms var(--mg-ease), background 140ms ease, box-shadow 160ms ease;
}
.mgr-node[data-resizing="1"] { transition: none; }
.mgr-node[data-type="manager"] { width: 272px; background: var(--surface); }
.mgr-node[data-type="subskill"] { width: 224px; }
.mgr-node:hover { box-shadow: 0 18px 40px -14px rgba(0, 0, 0, 0.85); }
.mgr-node[data-selected="1"] { background: color-mix(in srgb, var(--ink) 4%, var(--surface)); }
.mgr-node[data-drop-file="1"] { background: color-mix(in srgb, var(--ink) 12%, var(--surface)); box-shadow: 0 20px 44px -10px rgba(0, 0, 0, 0.92); }

.mgr-node-head {
  display: flex; align-items: center; gap: 6px; padding: 8px 10px; border-top-left-radius: 14px; border-top-right-radius: 14px;
  background: color-mix(in srgb, var(--ink) 4%, transparent); cursor: grab;
}
.mgr-node-head:active { cursor: grabbing; }
.mgr-node-kind { font: 600 9.5px/1 var(--f-mono); letter-spacing: 0.06em; color: var(--fg-3); text-transform: uppercase; }
.mgr-node[data-type="manager"] .mgr-node-kind { color: var(--ink); }
.mgr-node-htitle { flex: 1; min-width: 0; font: 500 12px/1.2 var(--f-sans); color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mgr-node-toggle {
  flex: none; height: 20px; padding: 0 7px; border: 0; outline: none; border-radius: 999px;
  background: color-mix(in srgb, var(--ink) 7%, transparent); color: var(--fg-2); font: 500 10px/1 var(--f-sans);
  transition: background 120ms ease, color 120ms ease;
}
.mgr-node-toggle:hover { background: color-mix(in srgb, var(--ink) 14%, transparent); color: var(--ink); }
.mgr-node[data-open="1"] .mgr-node-toggle { background: var(--ink); color: var(--bg); }
.mgr-node-x {
  width: 20px; height: 20px; display: grid; place-items: center; border-radius: 10px; color: var(--fg-3);
  transition: background 120ms ease, color 120ms ease;
}
.mgr-node-x:hover { background: color-mix(in srgb, var(--ink) 10%, transparent); color: var(--ink); }

.mgr-node-ports { display: flex; justify-content: space-between; gap: 8px; padding: 6px 0 4px; }
.mgr-ports-col { display: flex; flex-direction: column; gap: 5px; }
.mgr-ports-col.in { align-items: flex-start; }
.mgr-ports-col.out { align-items: flex-end; margin-left: auto; }
.mgr-port-row { display: flex; align-items: center; gap: 6px; height: 20px; }
.mgr-port-row.in { margin-left: -6px; }
.mgr-port-row.out { margin-right: -6px; flex-direction: row-reverse; }
.mgr-port {
  width: 12px; height: 12px; border-radius: 50%; background: var(--fg-3); flex: none; cursor: crosshair;
  transition: transform 130ms var(--mg-ease), background 130ms ease;
}
.mgr-port[data-connected="1"] { background: var(--ink); }
.mgr-port:hover, .mgr-port[data-hot="1"] { transform: scale(1.38); background: var(--ink); }
.mgr-port-lbl { font: 400 10.5px/1 var(--f-sans); color: var(--fg-2); pointer-events: none; }

.mgr-node-body { padding: 4px 10px 14px; flex: 1 0 auto; display: flex; flex-direction: column; gap: 6px; user-select: text; }
.mgr-node .mgr-textarea { overflow: hidden; resize: none; min-height: 44px; flex: 1 0 auto; scrollbar-width: none; }
.mgr-node .mgr-textarea::-webkit-scrollbar { display: none; }
.mgr-fld-lbl { font: 500 10px/1.2 var(--f-sans); color: var(--fg-3); }
.mgr-node-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 2px; }
.mgr-node-substat { font: 400 10.5px/1 var(--f-mono); color: var(--fg-3); }
.mgr-s-open { height: 24px; padding: 0 12px; font-size: 11px; margin-left: auto; }
.mgr-node-preview {
  max-height: 52px; overflow: hidden; padding: 6px 8px; border-radius: 8px;
  background: color-mix(in srgb, var(--ink) 3.5%, transparent); color: var(--fg-2);
  font: 400 10.5px/1.45 var(--f-mono); white-space: pre-wrap; word-break: break-word; scrollbar-width: none;
}
.mgr-node-preview.open { max-height: none; overflow: visible; }
.mgr-node-resize {
  position: absolute; right: 4px; bottom: 4px; width: 16px; height: 16px; cursor: nwse-resize;
  display: grid; place-items: center; color: var(--fg-4); border-radius: 6px; font-size: 10px; line-height: 1;
  user-select: none; transition: color 120ms ease;
}
.mgr-node-resize:hover { color: var(--ink); }
.mgr-node-preview::-webkit-scrollbar { display: none; }
.mgr-node-path {
  display: flex; align-items: center; gap: 6px; padding: 4px 8px; border-radius: 8px;
  background: color-mix(in srgb, var(--ink) 4%, transparent); font: 400 10.5px/1.3 var(--f-mono); color: var(--fg-2);
}
.mgr-node-path span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.mgr-palette {
  position: absolute; top: 4px; right: calc(var(--chat-w) + 12px); bottom: 12px; z-index: 8; width: 244px;
  border-radius: 14px; background: var(--menu); box-shadow: var(--shadow);
  display: flex; flex-direction: column; overflow: hidden;
  transition: opacity 180ms ease, transform 220ms var(--mg-ease), visibility 0s;
}
.mgr-palette[hidden] {
  display: flex; opacity: 0; transform: translateX(10px); visibility: hidden; pointer-events: none;
  transition: opacity 150ms ease, transform 180ms var(--mg-ease), visibility 0s linear 180ms;
}
.mgr-pal-head { padding: 10px 10px 6px; display: flex; flex-direction: column; gap: 6px; }
.mgr-pal-list { flex: 1; min-height: 0; overflow-y: auto; padding: 2px 8px 14px; display: flex; flex-direction: column; gap: 4px; scrollbar-width: none; }
.mgr-pal-list::-webkit-scrollbar { display: none; }
.mgr-pal-item {
  width: 100%; text-align: left; padding: 7px 9px; border-radius: 9px; background: transparent;
  display: flex; flex-direction: column; gap: 2px; cursor: grab; transition: background 140ms ease;
}
.mgr-pal-item:hover { background: color-mix(in srgb, var(--ink) 6%, transparent); }
.mgr-pal-name { font: 500 11.5px/1.2 var(--f-sans); color: var(--ink); }
.mgr-pal-use { font: 400 10.5px/1.35 var(--f-sans); color: var(--fg-3); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }

.mgr-hint {
  position: absolute; left: 12px; bottom: 10px; z-index: 6; pointer-events: none; max-width: calc(100% - var(--chat-w) - 24px);
  padding: 5px 10px; border-radius: 999px; background: color-mix(in srgb, var(--bg) 72%, transparent);
  backdrop-filter: blur(6px); color: var(--fg-3); font: 400 10.5px/1 var(--f-sans); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}

/* Floating Create / Right-Click Context Window & Sticky Placement Ghost */
.mgr-canvas-wrap[data-placing="1"] { cursor: crosshair; }
.mgr-ctx-menu {
  position: absolute; z-index: 12; width: 224px; padding: 6px; border: 0; outline: none; border-radius: 14px;
  background: var(--menu); box-shadow: var(--shadow); transform-origin: top left;
  animation: pb-pop 180ms var(--mg-ease) backwards;
}
.mgr-ctx-menu[hidden] { display: none; }
.mgr-ctx-list { display: flex; flex-direction: column; gap: 2px; }
.mgr-ctx-row {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; height: 32px;
  padding: 0 10px; border: 0; outline: none; border-radius: 9px; background: transparent; text-align: left;
  transition: background 140ms ease, color 140ms ease;
}
.mgr-ctx-row:hover, .mgr-ctx-row:focus-visible { background: color-mix(in srgb, var(--ink) 8%, transparent); }
.mgr-ctx-name { font: 500 12px/1 var(--f-sans); color: var(--ink); }
.mgr-ctx-desc { font: 400 10.5px/1 var(--f-sans); color: var(--fg-3); }
.mgr-ctx-newfile { display: flex; flex-direction: column; gap: 7px; padding: 5px; }
.mgr-ctx-newfile[hidden] { display: none; }

.mgr-place-ghost {
  position: absolute; left: 0; top: 0; z-index: 10; pointer-events: none; transform-origin: 0 0;
  border-radius: 14px; opacity: 0.9; box-shadow: 0 18px 40px -12px rgba(0, 0, 0, 0.88);
}
.mgr-place-ghost.node { background: var(--raised); }
.mgr-place-ghost.space { background: color-mix(in srgb, var(--ink) 4.5%, transparent); }
.mgr-place-sub { padding: 8px 10px 10px; font: 400 11px/1.3 var(--f-sans); color: var(--fg-3); }

"#;

pub const CHATS_SIDEBAR_CSS: &str = r#"
/* ---------- the left window: chat history by project, and the agent tree behind "Display Agents" ---------- */
.disp-btn {
  display: inline-flex; align-items: center; gap: 7px; height: 30px; padding: 0 13px 0 11px; border-radius: 15px;
  background: var(--bg-hover); color: var(--fg-2); font: 500 12px/1 var(--f-sans); white-space: nowrap;
  transition: background 260ms var(--ease-out), color 200ms ease, transform 160ms var(--ease-out);
}
.disp-btn svg { flex: none; }
.disp-btn:hover, .disp-btn:focus-visible { background: var(--bg-sel); color: var(--ink); }
.disp-btn:active { transform: scale(.97); }
.disp-btn[aria-pressed="true"] { background: var(--ink); color: var(--bg); }

/* the count of the agents at work: the first line of the agent tree */
.files-scroll > .counts { margin: 0 0 10px 0; }

/* the agent tree goes out the way the other panes' content does, and comes back when Display Agents is on */
.files-body:not([data-agents]) .files-scroll {
  opacity: 0; filter: blur(6px); transform: translateX(-12px); pointer-events: none; visibility: hidden;
  transition: filter 280ms ease-in, opacity 170ms ease 90ms, transform 320ms var(--ease-out), visibility 0s linear 320ms;
}

.chats-pane {
  position: absolute; inset: 0; display: flex; flex-direction: column; background: var(--bg);
  opacity: 0; transform: translateX(14px); visibility: hidden; pointer-events: none;
  transition: opacity 150ms ease 100ms, transform 320ms var(--ease-out), visibility 0s linear 320ms;
}
.chats-pane:focus { outline: none; }
.files-body:not([data-agents]):not([data-plugins]):not([data-designs]):not([data-brain]) .chats-pane {
  opacity: 1; transform: none; visibility: visible; pointer-events: auto;
  transition: opacity 150ms ease 20ms, transform 420ms var(--ease-out), visibility 0s;
}

.chats-top { flex: none; padding: 10px 12px 8px; }
.ch-new {
  display: flex; align-items: center; gap: 9px; width: 100%; height: 34px; padding: 0 11px;
  border: 1px solid var(--line-2); border-radius: 9px; background: transparent; color: var(--ink);
  font: 500 13px/1 var(--f-sans); letter-spacing: -0.005em; text-align: left; cursor: pointer;
  transition: background 180ms ease, border-color 180ms ease, transform 140ms var(--ease-out);
}
.ch-new svg { flex: none; color: var(--fg-2); transition: color 180ms ease; }
.ch-new:hover, .ch-new:focus-visible { background: var(--bg-hover); border-color: var(--fg-4); }
.ch-new:hover svg, .ch-new:focus-visible svg { color: var(--ink); }
.ch-new:active { transform: scale(.985); }

.chats-head {
  flex: none; display: flex; align-items: center; justify-content: space-between;
  padding: 10px 12px 6px 14px;
}
.ch-sec-title { font: 500 12px/1 var(--f-sans); color: var(--fg-3); letter-spacing: 0.01em; }
.ch-sec-acts { display: flex; align-items: center; gap: 2px; }
.ch-ico-btn {
  display: grid; place-items: center; width: 26px; height: 26px; border: 0; border-radius: 7px;
  background: transparent; color: var(--fg-3); cursor: pointer;
  transition: background 160ms ease, color 160ms ease, transform 140ms var(--ease-out);
}
.ch-ico-btn:hover, .ch-ico-btn:focus-visible { background: var(--bg-hover); color: var(--ink); }
.ch-ico-btn[aria-pressed="true"] { background: var(--bg-sel); color: var(--ink); }
.ch-ico-btn:active { transform: scale(.94); }

.ch-search-wrap { flex: none; padding: 0 12px 6px; }
.ch-find {
  display: block; width: 100%; height: 30px; padding: 0 10px; border: 1px solid var(--line);
  border-radius: 8px; background: var(--pane); color: var(--ink);
  font: 400 12.5px/1 var(--f-sans); outline: none; transition: border-color 180ms ease, background 180ms ease;
  -webkit-appearance: none; appearance: none;
}
.ch-find::placeholder { color: var(--fg-4); }
.ch-find:focus { border-color: var(--fg-4); background: var(--bg-hover); }
.ch-find::-webkit-search-cancel-button { display: none; }

.chats-scroll {
  flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain;
  padding: 2px 10px 44px; scrollbar-width: none;
}
.chats-scroll::-webkit-scrollbar { display: none; width: 0; height: 0; }

.ch-list { display: flex; flex-direction: column; gap: 6px; }
.ch-proj { display: flex; flex-direction: column; }
.ch-proj-top { display: flex; align-items: center; gap: 2px; min-width: 0; }
.ch-proj-head {
  flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 6px;
  border: 0; border-radius: 7px; background: transparent; color: var(--fg-3);
  font: 400 12.5px/1.2 var(--f-sans); text-align: left; cursor: pointer;
  transition: color 160ms ease, background 160ms ease;
}
.ch-proj[data-current] .ch-proj-head { color: var(--fg-2); }
.ch-proj-head:hover, .ch-proj-head:focus-visible { color: var(--ink); background: var(--bg-hover); }
.ch-proj-ico { flex: none; opacity: 0.78; }
.ch-proj-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ch-proj-acts { flex: none; display: flex; align-items: center; gap: 2px; }
.ch-proj-new, .ch-proj-del {
  flex: none; display: grid; place-items: center; width: 22px; height: 22px; border: 0; border-radius: 6px;
  background: transparent; color: var(--fg-4); opacity: 0; pointer-events: none; cursor: pointer;
  transition: opacity 150ms ease, background 150ms ease, color 150ms ease, transform 120ms ease;
}
.ch-proj-top:hover .ch-proj-new, .ch-proj-top:focus-within .ch-proj-new,
.ch-proj-top:hover .ch-proj-del, .ch-proj-top:focus-within .ch-proj-del,
.ch-proj-del[data-armed] { opacity: 1; pointer-events: auto; }
.ch-proj-new:hover, .ch-proj-new:focus-visible,
.ch-proj-del:hover, .ch-proj-del:focus-visible { background: var(--bg-hover); color: var(--ink); }
.ch-proj-del[data-armed] { background: #dc2626; color: #fff; }
.ch-proj-del[data-armed]:hover, .ch-proj-del[data-armed]:focus-visible { background: #ef4444; color: #fff; }

.ch-proj-body { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 240ms var(--ease-out); }
.ch-proj[data-open] > .ch-proj-body { grid-template-rows: 1fr; }
.ch-proj-fold { min-height: 0; overflow: hidden; }
.ch-proj-items { display: flex; flex-direction: column; gap: 1px; padding: 2px 0 4px; }

.ch-row { position: relative; display: flex; align-items: center; min-width: 0; border-radius: 8px; }
.ch-item {
  flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; height: 32px;
  padding: 0 10px 0 22px; border: 1px solid transparent; border-radius: 8px;
  background: transparent; color: var(--fg-2); font: 400 13px/1.2 var(--f-sans);
  text-align: left; cursor: pointer;
  transition: background 150ms ease, color 150ms ease, border-color 150ms ease;
}
.ch-item:hover, .ch-item:focus-visible { background: var(--bg-hover); color: var(--ink); }
.ch-row[data-active] .ch-item {
  background: var(--bg-hover); border-color: var(--line-2); color: var(--ink); font-weight: 500;
}
.ch-t { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ch-age {
  flex: none; font: 400 11.5px/1 var(--f-sans); color: var(--fg-4);
  font-variant-numeric: tabular-nums; transition: opacity 140ms ease;
}
.ch-row[data-active] .ch-age { color: var(--fg-3); }
.ch-row:hover .ch-age, .ch-row:focus-within .ch-age { opacity: 0; }

.ch-del {
  position: absolute; right: 5px; top: 50%; transform: translateY(-50%);
  display: grid; place-items: center; width: 22px; height: 22px; border: 0; border-radius: 6px;
  background: transparent; color: var(--fg-3); opacity: 0; pointer-events: none; cursor: pointer;
  transition: opacity 140ms ease, background 140ms ease, color 140ms ease;
}
.ch-row:hover .ch-del, .ch-row:focus-within .ch-del, .ch-del[data-armed] { opacity: 1; pointer-events: auto; }
.ch-del:hover, .ch-del:focus-visible { background: var(--bg-sel); color: var(--ink); }
.ch-del[data-armed] { background: #dc2626; color: #fff; }

.ch-empty-proj {
  padding: 5px 10px 6px 22px; font: 400 12px/1.3 var(--f-sans); color: var(--fg-4);
}
.ch-none {
  padding: 18px 14px; font: 400 12.5px/1.4 var(--f-sans); color: var(--fg-4); text-align: center;
}
"#;

pub const DESIGN_STUDIO_CSS: &str = r#"
/* ---------- Design Studio (Open CoDesign Engine): Monochrome, Zero-Outline Zenith Aesthetic ---------- */

.app[data-studio="design"] .stage,
.app[data-studio="design"] .wm,
.app[data-studio="design"] #btnBrain,
.app[data-studio="design"] #btnIncognito,
.app[data-studio="design"] #btnManager,
.app[data-studio="design"] #btnBrowser,
.app[data-studio="design"] #btnAgents,
.app[data-studio="design"] .files-scroll,
.app[data-studio="design"] .chats-pane {
  display: none !important;
}
.app[data-studio="design"] .chat { background: var(--bg); }

/* ---------- Left Panel: Workspace Files + Brand/System Controls + Comment Pins ---------- */
.ds-comp-board {
  position: relative; flex: 1; min-height: 0;
  display: none; flex-direction: column;
  padding: 6px 10px 6px 12px; gap: 8px;
  overflow: hidden; background: var(--bg);
}
.app[data-studio="design"] .ds-comp-board { display: flex; }
.files-body[data-designs] .ds-comp-board,
.files-body[data-plugins] .ds-comp-board {
  opacity: 0; filter: blur(5px); transform: translateX(-10px); pointer-events: none; visibility: hidden;
  transition: opacity 150ms ease, filter 280ms ease, transform 240ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 240ms;
}

.ds-sb-head {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 2px 2px 0;
}
.ds-sb-title-wrap { display: flex; align-items: center; gap: 6px; min-width: 0; }
.ds-sb-title {
  font: 600 12.5px/1.1 var(--f-sans); color: var(--ink); letter-spacing: -0.01em;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.ds-sb-count {
  display: inline-flex; align-items: center; justify-content: center; min-width: 18px; height: 17px; padding: 0 5px;
  border-radius: 999px; background: var(--bg-raise); color: var(--fg-3);
  font: 500 10px/1 var(--f-mono); font-variant-numeric: tabular-nums;
}
.ds-sb-btn {
  flex: none; height: 24px; padding: 0 9px; border: 0; outline: none; border-radius: 8px;
  background: var(--surface); color: var(--ink); font: 500 11px/1 var(--f-sans); cursor: pointer;
  transition: background 140ms ease, transform 120ms ease;
}
.ds-sb-btn:hover { background: var(--bg-sel); }
.ds-sb-btn:active { transform: scale(0.96); }

.ds-sb-actions {
  flex: none; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px;
}
.ds-sb-act {
  height: 28px; padding: 0 8px; border: 0; outline: none; border-radius: 9px;
  background: var(--bg-raise); color: var(--fg-2); font: 500 11px/1 var(--f-sans);
  display: flex; align-items: center; gap: 5px; cursor: pointer; text-align: left;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  transition: background 140ms ease, color 140ms ease, transform 120ms ease;
}
.ds-sb-act svg { flex: none; opacity: 0.72; }
.ds-sb-act span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.ds-sb-act:hover { background: var(--bg-hover); color: var(--ink); }
.ds-sb-act[aria-pressed="true"] { background: var(--ink); color: var(--bg); }
.ds-sb-act[aria-pressed="true"] svg { opacity: 1; }
.ds-sb-act:active { transform: scale(0.97); }

.ds-dm-card {
  flex: none; display: flex; flex-direction: column; gap: 6px; padding: 8px 9px;
  border: 0; outline: none; border-radius: 10px; background: var(--bg-raise);
  text-align: left; cursor: pointer; transition: background 140ms ease;
}
.ds-dm-card[hidden] { display: none; }
.ds-dm-card:hover { background: var(--bg-hover); }
.ds-dm-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; width: 100%; }
.ds-dm-name { font: 600 11.5px/1.1 var(--f-sans); color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ds-dm-badge {
  flex: none; padding: 2px 6px; border-radius: 999px; background: var(--surface);
  font: 500 9.5px/1 var(--f-mono); color: var(--fg-2);
}
.ds-dm-badge[data-err="1"] { background: color-mix(in srgb, #f85149 18%, var(--bg)); color: #f85149; }
.ds-dm-swatches { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.ds-dm-swatches i { display: inline-block; width: 11px; height: 11px; border-radius: 50%; }

.ds-sb-sec-lbl {
  flex: none; display: flex; align-items: center; justify-content: space-between;
  padding: 2px 2px 0; color: var(--fg-3); font: 500 10.5px/1 var(--f-sans); letter-spacing: 0.02em;
}
.ds-sb-mini {
  border: 0; outline: none; background: transparent; color: var(--fg-3); cursor: pointer;
  padding: 2px 5px; border-radius: 6px; font: 500 11px/1 var(--f-sans);
  transition: background 140ms ease, color 140ms ease;
}
.ds-sb-mini:hover { background: var(--bg-hover); color: var(--ink); }

.ds-file-scroll {
  flex: 1 1 0%; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 2px;
  padding: 2px 2px 18px 0; scrollbar-width: none;
  -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 8px, #000 calc(100% - 18px), transparent 100%);
  mask-image: linear-gradient(to bottom, transparent 0, #000 8px, #000 calc(100% - 18px), transparent 100%);
}
.ds-file-scroll::-webkit-scrollbar { display: none; }
.ds-file-row {
  flex: none; display: flex; align-items: center; gap: 7px; height: 28px; padding: 0 8px;
  border: 0; outline: none; border-radius: 8px; background: transparent; color: var(--fg-2);
  font: 400 11.5px/1 var(--f-sans); text-align: left; cursor: pointer;
  transition: background 130ms ease, color 130ms ease;
}
.ds-file-row:hover { background: var(--bg-raise); color: var(--ink); }
.ds-file-row[data-active="1"] { background: var(--surface); color: var(--ink); font-weight: 500; }
.ds-file-badge {
  flex: none; padding: 2px 5px; border-radius: 5px; background: var(--bg-raise);
  font: 500 9px/1 var(--f-mono); color: var(--fg-3); text-transform: uppercase;
}
.ds-file-row[data-active="1"] .ds-file-badge { background: var(--bg); color: var(--ink); }
.ds-file-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ds-file-empty {
  padding: 14px 8px; color: var(--fg-3); font: 400 11.5px/1.45 var(--f-sans);
}

/* Comment Pins Tray in Sidebar */
.ds-pins-tray {
  flex: none; max-height: 190px; display: flex; flex-direction: column; gap: 6px;
  padding: 8px; border-radius: 12px; background: var(--bg-raise);
}
.ds-pins-tray[hidden] { display: none; }
.ds-pins-head { display: flex; align-items: center; justify-content: space-between; }
.ds-pins-title { font: 600 11px/1 var(--f-sans); color: var(--ink); display: flex; align-items: center; gap: 5px; }
.ds-pins-title b {
  display: inline-flex; align-items: center; justify-content: center; min-width: 16px; height: 16px; padding: 0 4px;
  border-radius: 999px; background: #f97316; color: #fff; font: 600 9.5px/1 var(--f-mono);
}
.ds-pins-list { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 4px; scrollbar-width: none; }
.ds-pins-list::-webkit-scrollbar { display: none; }
.ds-pin-item {
  display: flex; align-items: flex-start; gap: 6px; padding: 5px 6px; border-radius: 8px; background: var(--bg);
  font: 400 11px/1.3 var(--f-sans); color: var(--fg-2);
}
.ds-pin-num {
  flex: none; width: 16px; height: 16px; border-radius: 50%; background: #f97316; color: #fff;
  display: inline-flex; align-items: center; justify-content: center; font: 600 9.5px/1 var(--f-mono);
}
.ds-pin-body { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.ds-pin-del { border: 0; outline: none; background: transparent; color: var(--fg-4); cursor: pointer; font-size: 10px; padding: 0 2px; }
.ds-pin-del:hover { color: var(--ink); }
.ds-pins-send {
  height: 28px; border: 0; outline: none; border-radius: 8px; background: var(--ink); color: var(--bg);
  font: 600 11.5px/1 var(--f-sans); cursor: pointer; transition: opacity 140ms ease;
}
.ds-pins-send:hover { opacity: 0.88; }

/* ---------- Middle Window: Open CoDesign Canvas & Subviews ---------- */
.ds-preview-pane {
  --dsp-ease: cubic-bezier(0.22, 1, 0.36, 1);
  grid-column: 2; grid-row: 1; position: relative; z-index: 2; min-width: 0; min-height: 0;
  display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); overflow: hidden;
  border-top-left-radius: 14px; border-top-right-radius: 14px; background: var(--pane);
  opacity: 0; transform: translateY(8px) scale(0.992); visibility: hidden; pointer-events: none;
  transition: opacity 150ms ease, transform 200ms var(--dsp-ease), visibility 0s linear 200ms;
}
.app[data-studio="design"] .ds-preview-pane {
  opacity: 1; transform: none; visibility: visible; pointer-events: auto;
  transition: opacity 220ms var(--dsp-ease), transform 240ms var(--dsp-ease), visibility 0s;
}
.ds-preview-pane[data-fullscreen="1"] {
  position: fixed; inset: 40px 8px 8px 8px; z-index: 80; border-radius: 14px; box-shadow: var(--shadow);
}

.ds-mid-layer {
  grid-area: 1 / 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden;
  transition: opacity 200ms var(--dsp-ease), filter 200ms ease, transform 240ms var(--dsp-ease), visibility 0s;
}
.ds-preview-pane:not([data-middle="canvas"]) .ds-mid-canvas,
.ds-preview-pane:not([data-middle="examples"]) .ds-mid-examples,
.ds-preview-pane:not([data-middle="brands"]) .ds-mid-brands,
.ds-preview-pane:not([data-middle="my-systems"]) .ds-mid-mysys,
.ds-preview-pane:not([data-middle="create-system"]) .ds-mid-create {
  opacity: 0; filter: blur(4px); transform: translateY(6px) scale(0.99); visibility: hidden; pointer-events: none;
  transition: opacity 140ms ease, filter 160ms ease, transform 180ms var(--dsp-ease), visibility 0s linear 180ms;
}

/* Canvas Top Bar */
.ds-pv-head {
  flex: none; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px;
  min-height: 42px; padding: 6px 10px 6px 12px; background: var(--pane);
}
.ds-pv-head[hidden] { display: none; }
.ds-pv-tabs {
  flex: 1 1 140px; min-width: 0; display: flex; align-items: center; gap: 3px;
  overflow-x: auto; scrollbar-width: none;
  -webkit-mask-image: linear-gradient(to right, #000 0, #000 calc(100% - 14px), transparent 100%);
  mask-image: linear-gradient(to right, #000 0, #000 calc(100% - 14px), transparent 100%);
}
.ds-pv-tabs::-webkit-scrollbar { display: none; }
.ds-pv-tab {
  flex: 0 0 auto; max-width: 156px; height: 26px; padding: 0 10px; border: 0; outline: none; border-radius: 8px;
  background: transparent; color: var(--fg-3); font: 500 11.5px/1 var(--f-sans); cursor: pointer;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  transition: background 140ms ease, color 140ms ease;
}
.ds-pv-tab:hover { background: var(--bg-raise); color: var(--fg-2); }
.ds-pv-tab[aria-selected="true"] { background: var(--surface); color: var(--ink); }

.ds-pv-tools {
  flex: 0 1 auto; display: flex; align-items: center; flex-wrap: wrap; gap: 4px;
}
.ds-seg {
  display: inline-flex; align-items: center; padding: 2px; border-radius: 999px; background: var(--bg-raise); gap: 1px;
}
.ds-seg-btn {
  height: 21px; padding: 0 8px; border: 0; outline: none; border-radius: 999px;
  background: transparent; color: var(--fg-3); font: 500 10.5px/1 var(--f-sans); cursor: pointer;
  transition: background 130ms ease, color 130ms ease;
}
.ds-seg-btn:hover { color: var(--ink); }
.ds-seg-btn[aria-pressed="true"] { background: var(--surface); color: var(--ink); }

.ds-pv-pill {
  height: 25px; padding: 0 9px; border: 0; outline: none; border-radius: 999px;
  background: var(--bg-raise); color: var(--fg-2); font: 500 11px/1 var(--f-sans);
  display: inline-flex; align-items: center; gap: 5px; cursor: pointer;
  transition: background 140ms ease, color 140ms ease, transform 120ms ease;
}
.ds-pv-pill:hover:not(:disabled) { background: var(--bg-hover); color: var(--ink); }
.ds-pv-pill[aria-pressed="true"] { background: var(--ink); color: var(--bg); }
.ds-pv-pill:active:not(:disabled) { transform: scale(0.96); }
.ds-pill-dot {
  display: inline-flex; align-items: center; justify-content: center; min-width: 14px; height: 14px; padding: 0 3px;
  border-radius: 999px; background: var(--ink); color: var(--bg); font: 600 9px/1 var(--f-mono);
}
.ds-pv-pill[aria-pressed="true"] .ds-pill-dot { background: var(--bg); color: var(--ink); }
.ds-pill-dot[hidden] { display: none; }

.ds-pv-icon {
  width: 25px; height: 25px; padding: 0; border: 0; outline: none; border-radius: 999px;
  background: var(--bg-raise); color: var(--fg-2); font: 500 12px/1 var(--f-sans);
  display: inline-grid; place-items: center; cursor: pointer;
  transition: background 140ms ease, color 140ms ease;
}
.ds-pv-icon:hover { background: var(--bg-hover); color: var(--ink); }
.ds-pv-icon[aria-pressed="true"] { background: var(--ink); color: var(--bg); }

/* Export Menu */
.ds-export-wrap { position: relative; }
.ds-export-menu {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 30; min-width: 158px;
  padding: 5px; border-radius: 12px; background: var(--menu); box-shadow: var(--shadow);
  display: flex; flex-direction: column; gap: 2px;
}
.ds-export-menu[hidden] { display: none; }
.ds-export-menu button {
  height: 29px; padding: 0 10px; border: 0; outline: none; border-radius: 8px;
  background: transparent; color: var(--fg-2); font: 500 11.5px/1 var(--f-sans); text-align: left; cursor: pointer;
  transition: background 130ms ease, color 130ms ease;
}
.ds-export-menu button:hover { background: var(--bg-hover); color: var(--ink); }

/* Stage & Responsive Viewport Frame */
.ds-pv-empty[hidden], .ds-pv-canvas-scroll[hidden], .ds-pv-doc[hidden] { display: none !important; }
.ds-pv-stage {
  position: relative; flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center;
  overflow: hidden; background: var(--pane);
}
.ds-pv-canvas-scroll {
  width: 100%; height: 100%; overflow: auto; display: flex; align-items: flex-start; justify-content: center;
  background: var(--bg); scrollbar-width: none;
}
.ds-pv-canvas-scroll::-webkit-scrollbar { display: none; }
.ds-pv-frame-wrap {
  position: relative; width: 100%; height: 100%; flex: none;
  background: #ffffff; transform-origin: top center;
  transition: width 220ms var(--dsp-ease), height 220ms var(--dsp-ease), border-radius 220ms ease;
}
.ds-pv-frame-wrap[data-vp="tablet"] {
  width: 768px; height: calc(100% - 24px); margin: 12px 0; border-radius: 14px; overflow: hidden; box-shadow: var(--shadow);
}
.ds-pv-frame-wrap[data-vp="mobile"] {
  width: 390px; height: min(844px, calc(100% - 24px)); margin: 12px 0; border-radius: 24px; overflow: hidden; box-shadow: var(--shadow);
}
.ds-pv-iframe { width: 100%; height: 100%; border: 0; display: block; background: #ffffff; }

/* Comment Pin Markers & Floating Popover */
.ds-pin-layer { position: absolute; inset: 0; pointer-events: none; z-index: 12; overflow: hidden; }
.ds-pin-marker {
  position: absolute; pointer-events: auto; width: 22px; height: 22px; margin: -11px 0 0 -11px;
  border: 0; outline: none; border-radius: 50%; background: #f97316; color: #fff;
  font: 700 10.5px/1 var(--f-mono); display: grid; place-items: center; cursor: pointer;
  box-shadow: 0 2px 8px rgba(0,0,0,0.35); transition: transform 120ms ease;
}
.ds-pin-marker:hover { transform: scale(1.14); }
.ds-pin-popover {
  position: absolute; z-index: 25; width: 256px; padding: 10px; border-radius: 12px;
  background: var(--menu); box-shadow: var(--shadow); display: flex; flex-direction: column; gap: 8px;
}
.ds-pin-popover[hidden] { display: none; }
.ds-pin-pop-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.ds-pin-pop-head span { font: 500 11px/1 var(--f-mono); color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ds-pin-pop-head button { border: 0; outline: none; background: transparent; color: var(--fg-3); cursor: pointer; }
.ds-pin-popover textarea {
  width: 100%; padding: 8px 10px; border: 0; outline: none; border-radius: 9px; resize: none;
  background: var(--bg-raise); color: var(--ink); font: 400 12px/1.4 var(--f-sans);
}
.ds-pin-pop-foot { display: flex; justify-content: flex-end; gap: 6px; }

/* Runtime Error Banner */
.ds-err-banner {
  position: absolute; left: 14px; right: 14px; bottom: 14px; z-index: 20;
  padding: 9px 12px; border-radius: 12px; background: color-mix(in srgb, #f85149 16%, var(--menu));
  -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); box-shadow: var(--shadow);
  display: flex; align-items: center; gap: 10px;
}
.ds-err-banner[hidden] { display: none; }
.ds-err-txt { flex: 1; min-width: 0; font: 400 11.5px/1.35 var(--f-mono); color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ds-err-fix {
  flex: none; height: 25px; padding: 0 10px; border: 0; outline: none; border-radius: 8px;
  background: var(--ink); color: var(--bg); font: 600 11px/1 var(--f-sans); cursor: pointer;
}
.ds-err-x { flex: none; border: 0; outline: none; background: transparent; color: var(--fg-2); cursor: pointer; }

/* Source-Backed Tweaks Slide-Over Drawer */
.ds-tweaks-drawer {
  position: absolute; top: 10px; right: 10px; bottom: 10px; width: 264px; z-index: 22;
  border-radius: 14px; background: color-mix(in srgb, var(--menu) 94%, transparent);
  -webkit-backdrop-filter: blur(18px); backdrop-filter: blur(18px); box-shadow: var(--shadow);
  display: flex; flex-direction: column; overflow: hidden;
}
.ds-tweaks-drawer[hidden] { display: none; }
.ds-tw-head { display: flex; align-items: center; justify-content: space-between; padding: 11px 12px 8px; }
.ds-tw-title { font: 600 12.5px/1 var(--f-sans); color: var(--ink); }
.ds-tw-body {
  flex: 1; min-height: 0; overflow-y: auto; padding: 4px 12px 12px; display: flex; flex-direction: column; gap: 12px;
  scrollbar-width: none;
}
.ds-tw-body::-webkit-scrollbar { display: none; }
.ds-tw-ctrl { display: flex; flex-direction: column; gap: 5px; }
.ds-tw-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.ds-tw-lbl { font: 500 11.5px/1.2 var(--f-sans); color: var(--fg-2); }
.ds-tw-val { font: 400 11px/1 var(--f-mono); color: var(--fg-3); font-variant-numeric: tabular-nums; }
.ds-tw-color { display: flex; align-items: center; gap: 6px; }
.ds-tw-color input[type="color"] { width: 26px; height: 26px; border: 0; padding: 0; background: transparent; cursor: pointer; border-radius: 6px; }
.ds-tw-color input[type="text"], .ds-tw-text {
  flex: 1; height: 28px; padding: 0 9px; border: 0; outline: none; border-radius: 8px;
  background: var(--bg-raise); color: var(--ink); font: 400 11.5px/1 var(--f-mono);
}
.ds-tw-range { width: 100%; accent-color: var(--ink); cursor: pointer; }
.ds-tw-enum { display: flex; flex-wrap: wrap; gap: 4px; }
.ds-tw-opt {
  height: 25px; padding: 0 9px; border: 0; outline: none; border-radius: 8px;
  background: var(--bg-raise); color: var(--fg-2); font: 500 11px/1 var(--f-sans); cursor: pointer;
}
.ds-tw-opt[aria-pressed="true"] { background: var(--ink); color: var(--bg); }
.ds-tw-toggle {
  height: 26px; padding: 0 11px; border: 0; outline: none; border-radius: 999px;
  background: var(--bg-raise); color: var(--fg-2); font: 500 11px/1 var(--f-sans); cursor: pointer; align-self: flex-start;
}
.ds-tw-toggle[aria-pressed="true"] { background: var(--ink); color: var(--bg); }
.ds-tw-empty { font: 400 11.5px/1.5 var(--f-sans); color: var(--fg-3); padding: 6px 0; }
.ds-tw-foot {
  flex: none; display: flex; align-items: center; justify-content: flex-end; gap: 6px; padding: 8px 12px 11px;
}
.ds-tw-foot[hidden] { display: none; }

/* Toast */
.ds-toast {
  position: absolute; left: 50%; bottom: 16px; transform: translateX(-50%); z-index: 30;
  padding: 7px 14px; border-radius: 999px; background: var(--ink); color: var(--bg);
  font: 500 11.5px/1 var(--f-sans); box-shadow: var(--shadow); pointer-events: none;
}
.ds-toast[hidden] { display: none; }

/* Spec & Code View */
.ds-pv-doc {
  width: 100%; height: 100%; overflow: auto; padding: 20px 24px 60px;
  background: var(--pane); color: var(--fg-2); font: 400 13px/1.6 var(--f-sans); scrollbar-width: none;
}
.ds-pv-doc::-webkit-scrollbar { display: none; }
.ds-pv-spec-swatches { display: flex; flex-wrap: wrap; gap: 7px; margin-bottom: 14px; }
.ds-pv-sw {
  display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px 4px 6px;
  border-radius: 999px; background: var(--bg-raise); font: 400 11px/1 var(--f-mono); color: var(--ink);
}
.ds-pv-sw i { display: inline-block; width: 13px; height: 13px; border-radius: 50%; }
.ds-pv-pre {
  margin: 0; padding: 16px 18px; border-radius: 12px; background: var(--bg-raise);
  font: 400 12px/1.55 var(--f-mono); color: var(--fg-2); white-space: pre-wrap; word-break: break-word;
}

/* Empty State */
.ds-pv-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center;
  max-width: 440px; padding: 32px; gap: 12px;
}
.ds-pv-empty h2 { margin: 0; font: 600 19px/1.2 var(--f-sans); letter-spacing: -0.02em; color: var(--ink); }
.ds-pv-sub { margin: 0; font: 400 12.5px/1.5 var(--f-sans); color: var(--fg-3); }
.ds-pv-starters { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin-top: 4px; }
.ds-pv-starter {
  height: 30px; padding: 0 13px; border: 0; outline: none; border-radius: 999px;
  background: var(--bg-raise); color: var(--fg-2); font: 500 11.5px/1 var(--f-sans); cursor: pointer;
  transition: background 150ms ease, color 150ms ease, transform 120ms ease;
}
.ds-pv-starter:hover { background: var(--surface); color: var(--ink); }
.ds-pv-starter:active { transform: scale(0.97); }

/* Sub-View Header & Galleries (Examples, Brands, My Systems, Create System) */
.ds-mid-head {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 10px;
  height: 46px; padding: 8px 16px; background: var(--pane);
}
.ds-mid-head-l { display: flex; align-items: center; gap: 10px; min-width: 0; }
.ds-mid-title {
  font: 600 14px/1.2 var(--f-sans); letter-spacing: -0.015em; color: var(--ink);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.ds-search-in {
  width: 190px; height: 28px; padding: 0 11px; border: 0; outline: none; border-radius: 999px;
  background: var(--bg-raise); color: var(--ink); font: 400 12px/1 var(--f-sans);
}
.ds-search-in::placeholder { color: var(--fg-3); }
.ds-mid-body {
  flex: 1; min-height: 0; overflow-y: auto; padding: 12px 18px 44px; scrollbar-width: none;
  -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 10px, #000 calc(100% - 24px), transparent 100%);
  mask-image: linear-gradient(to bottom, transparent 0, #000 10px, #000 calc(100% - 24px), transparent 100%);
}
.ds-mid-body::-webkit-scrollbar { display: none; }

.ds-cards-grid, .ds-mysys-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px;
}
.ds-card, .ds-mysys-card {
  display: flex; flex-direction: column; gap: 8px; padding: 12px; border-radius: 14px;
  background: var(--bg-raise); text-align: left; border: 0; outline: none;
  transition: background 150ms ease, transform 140ms var(--dsp-ease);
}
.ds-card:hover, .ds-mysys-card:hover { background: var(--bg-hover); }
.ds-mysys-card { cursor: pointer; }
.ds-mysys-card[data-active="1"] { background: var(--surface); }
.ds-card-desc { font: 400 11.5px/1.45 var(--f-sans); color: var(--fg-3); margin: 0; flex: 1; }
.ds-card-tags { display: flex; flex-wrap: wrap; gap: 4px; }
.ds-card-tag {
  padding: 2px 7px; border-radius: 6px; background: var(--bg);
  font: 400 10px/1.1 var(--f-mono); color: var(--fg-3);
}
.ds-brand-strip { display: flex; height: 34px; border-radius: 8px; overflow: hidden; background: var(--bg); }
.ds-brand-strip span { flex: 1; height: 100%; }

.ds-mysys-cover {
  width: 100%; height: 110px; border-radius: 9px; overflow: hidden; background: var(--bg);
  display: flex; align-items: center; justify-content: center;
}
.ds-mysys-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
.ds-mysys-swatches { width: 100%; height: 100%; display: flex; }
.ds-mysys-swatches span { flex: 1; height: 100%; }
.ds-mysys-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.ds-mysys-name { font: 600 13px/1.2 var(--f-sans); color: var(--ink); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ds-mysys-style {
  flex: none; padding: 2px 7px; border-radius: 6px; background: var(--bg);
  font: 400 10px/1.1 var(--f-mono); color: var(--fg-2);
}
.ds-mysys-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 14px; }
.ds-mysys-dots { display: flex; align-items: center; gap: 5px; }
.ds-mysys-dots i { display: inline-block; width: 10px; height: 10px; border-radius: 50%; }
.ds-mysys-folder { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 400 10.5px/1.1 var(--f-mono); color: var(--fg-3); }
.ds-mysys-foot { display: flex; align-items: center; gap: 6px; padding-top: 2px; }
.ds-mysys-open, .ds-mysys-edit {
  height: 28px; border: 0; outline: none; border-radius: 9px; font: 500 11.5px/1 var(--f-sans);
  cursor: pointer; transition: opacity 140ms ease, background 140ms ease, transform 120ms ease;
}
.ds-mysys-open { flex: 1; background: var(--ink); color: var(--bg); font-weight: 600; }
.ds-mysys-open:hover { opacity: 0.88; }
.ds-mysys-edit { padding: 0 11px; background: var(--bg); color: var(--fg-2); }
.ds-mysys-edit:hover { background: var(--surface); color: var(--ink); }
.ds-mysys-empty { min-height: 260px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; }
.ds-mysys-empty h3 { margin: 0; font: 600 15px/1.2 var(--f-sans); color: var(--ink); }

/* Forms */
.ds-form-wrap { max-width: 560px; margin: 10px auto 0; display: flex; flex-direction: column; gap: 15px; }
.ds-field { display: flex; flex-direction: column; gap: 6px; }
.ds-field-label { font: 500 11.5px/1.2 var(--f-sans); color: var(--fg-2); }
.ds-input, .ds-textarea {
  width: 100%; padding: 10px 13px; border: 0; outline: none; border-radius: 12px;
  background: var(--bg-raise); color: var(--ink); font: 400 13px/1.45 var(--f-sans);
  transition: background 150ms ease;
}
.ds-input::placeholder, .ds-textarea::placeholder { color: var(--fg-3); }
.ds-input:focus, .ds-textarea:focus { background: var(--bg-hover); }
.ds-textarea { resize: vertical; min-height: 108px; }
.ds-textarea.mono { font: 400 12px/1.5 var(--f-mono); min-height: 150px; }
.ds-form-row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.ds-dropzone {
  position: relative; padding: 16px; border-radius: 14px; background: var(--bg-raise);
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 8px; cursor: pointer; text-align: center; transition: background 150ms ease;
}
.ds-dropzone:hover, .ds-dropzone[data-over="1"] { background: var(--surface); }
.ds-dropzone-lbl { font: 500 12.5px/1.3 var(--f-sans); color: var(--ink); }
.ds-file-chips { display: flex; flex-wrap: wrap; gap: 6px; width: 100%; }
.ds-file-chip {
  display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 8px 0 10px;
  border-radius: 8px; background: var(--surface); color: var(--ink); font: 400 11.5px/1 var(--f-mono);
}
.ds-file-chip button { border: 0; outline: none; background: transparent; color: var(--fg-3); cursor: pointer; }
.ds-folder-row {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 6px 6px 6px 12px; border-radius: 12px; background: var(--bg-raise);
}
.ds-folder-val { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 500 12px/1.3 var(--f-mono); color: var(--fg-2); }
.ds-folder-btns { display: flex; align-items: center; gap: 6px; flex: none; }
.ds-folder-btn { flex: none; height: 28px; padding: 0 12px; border-radius: 9px; font-size: 11.5px; }
.ds-form-actions { display: flex; align-items: center; gap: 8px; padding-top: 4px; }
.ds-btn-primary {
  height: 34px; padding: 0 16px; border: 0; outline: none; border-radius: 10px;
  background: var(--ink); color: var(--bg); font: 600 12px/1 var(--f-sans); cursor: pointer;
  transition: opacity 140ms ease, transform 120ms ease;
}
.ds-btn-primary:hover { opacity: 0.88; }
.ds-btn-primary.ds-sm, .ds-btn-soft.ds-sm { height: 27px; padding: 0 11px; border-radius: 8px; font-size: 11px; }
.ds-btn-soft {
  height: 34px; padding: 0 13px; border: 0; outline: none; border-radius: 10px;
  background: var(--bg-raise); color: var(--fg-2); font: 500 12px/1 var(--f-sans); cursor: pointer;
  transition: background 140ms ease, color 140ms ease;
}
.ds-btn-soft:hover { background: var(--surface); color: var(--ink); }
.ds-btn-danger {
  margin-left: auto; height: 34px; padding: 0 13px; border: 0; outline: none; border-radius: 10px;
  background: color-mix(in srgb, #f85149 14%, var(--bg-raise)); color: #f85149; font: 500 12px/1 var(--f-sans); cursor: pointer;
}
.ds-edit-cover { width: 100%; max-height: 170px; border-radius: 12px; overflow: hidden; background: var(--bg-raise); }
.ds-edit-cover img { width: 100%; height: 100%; max-height: 170px; object-fit: cover; display: block; }
"#;

pub const NOTE_WINDOW_CSS: &str = r#"
/* ============================================================================
   A note in its own window.

   The window is laid out like the app and takes its colours from it: the frame and the left column are
   the app's background, the note sits on a card in the app's pane colour with the same rounded corner,
   and nothing is drawn between the parts. The left column is the tree of the Brain pane (its styles live
   in styles.css: .bt-*); the title bar buttons are the app's own (.winctl).

   The note reads like Obsidian reads it (read from the installed app): a 700 px column, 16 px text on a
   1.5 line, headings at 1.618 / 1.462 / 1.318 / 1.188 / 1.076 / 1 em, 2 px quote rule, pill tags,
   callouts tinted at 10 %, in Zenith's colours. The block the caret is in is the same text as Markdown.
   ============================================================================ */

.nw {
  --nw-side: 232px;
  --nw-accent: var(--brain-accent);
  --nw-ink: color-mix(in srgb, var(--ink) 90%, var(--pane));
  --nw-muted: var(--fg-2);
  --nw-faint: var(--fg-3);
  --nw-field: var(--surface);
  --nw-hover: var(--surface);
  --nw-line: var(--line-2);
  --nw-code: color-mix(in srgb, var(--ink) 6%, var(--pane));
  --nw-ease: cubic-bezier(0.22, 1, 0.36, 1);
}

/* ---------- the window: the app's own layout ---------- */
.nw-page { margin: 0; overflow: hidden; background: var(--bg); }
.nw {
  position: fixed; inset: 0; display: grid; grid-template-rows: 40px minmax(0, 1fr); overflow: hidden; container-type: inline-size;
  background: var(--bg); color: var(--ink); font: 400 14px/1.4 var(--f-sans);
}
.nw:focus { outline: none; }

.nw-bar { position: relative; display: flex; align-items: center; gap: 2px; padding-left: 18px; user-select: none; cursor: default; -webkit-app-region: drag; }
.nw-bar button, .nw-bar input, .nw-colors { -webkit-app-region: no-drag; }
.nw-spacer { flex: 1; }
.nw-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--nw-accent); transition: background 200ms ease; }
.nw-acts { flex: none; display: flex; align-items: center; gap: 2px; margin-right: 4px; }
.nw-icon { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 15px; color: var(--fg-3); transition: background 240ms var(--nw-ease), color 200ms ease, transform 160ms var(--ease-out); }
.nw-icon:hover, .nw-icon:focus-visible { background: var(--bg-hover); color: var(--ink); }
.nw-icon:active { transform: scale(.92); }
.nw-colordot { width: 12px; height: 12px; border-radius: 50%; background: var(--fg-3); }
.nw-del:hover, .nw-del[data-armed] { color: #ff6b6b; }
.nw-del[data-armed] { background: color-mix(in srgb, #ff6b6b 16%, transparent); }

.nw-colors {
  position: absolute; top: 42px; right: 10px; z-index: 6; display: flex; align-items: center; gap: 7px; padding: 9px 10px;
  border-radius: 12px; background: var(--menu); box-shadow: var(--shadow);
  transition: opacity 140ms ease 20ms, filter 400ms ease, transform 280ms var(--ease-out), visibility 0s;
}
/* closed, it blurs away in place instead of vanishing */
.nw-colors[hidden] {
  display: flex; opacity: 0; filter: blur(5px); transform: translateY(-4px) scale(.98); visibility: hidden; pointer-events: none;
  transition: filter 220ms ease-in, opacity 140ms ease 70ms, transform 220ms var(--ease-out), visibility 0s linear 220ms;
}
.nw-swatch { position: relative; width: 20px; height: 20px; border-radius: 50%; transition: transform 120ms var(--ease-out); }
.nw-swatch:hover, .nw-swatch:focus-visible { transform: scale(1.14); }
.nw-swatch[data-on] { transform: scale(1.16); }
.nw-swatch[data-on]::before { content: ""; position: absolute; left: 50%; top: 50%; width: 6px; height: 6px; margin: -3px 0 0 -3px; border-radius: 50%; background: var(--menu); }
.nw-swatch-none { position: relative; background: var(--nw-field); overflow: hidden; }
.nw-swatch-none::after { content: ""; position: absolute; left: 3px; right: 3px; top: 9.25px; height: 1.5px; background: var(--nw-faint); transform: rotate(-45deg); }

.nw-main { display: grid; grid-template-columns: var(--nw-side) minmax(0, 1fr); min-height: 0; }
.nw-side { min-height: 0; display: flex; flex-direction: column; padding: 0 8px 6px 14px; }
.nw-stage { position: relative; min-width: 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden; background: var(--pane); border-top-left-radius: 14px; }

/* ---------- the files of the brain: the Brain pane's tree, here for the files ---------- */
.nw-tree { padding-top: 6px; }
.nw-tree .bt-item { cursor: pointer; }
.nw-tree .bt-title { padding: 8px 0 8px 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nw-tree .bt-head.bt-add .hl { display: flex; align-items: center; overflow: visible; }
.nw-tree .bt-head.bt-add { color: var(--fg-4); cursor: pointer; }
.nw-tree .bt-head.bt-add:hover, .nw-tree .bt-head.bt-add:focus-visible { color: var(--ink); }
.nw-tree .bt-head .hl { display: flex; align-items: center; }
.nw-dir { color: var(--fg-3); }
.nw-dir[data-open] { color: var(--fg-2); }
.nw-dir:hover, .nw-dir:focus-visible { color: var(--ink); }
.bt-item[data-on] .bt-br .s, .bt-item[data-on] .bt-br .t, .bt-item[data-on] .bt-br .c { stroke: var(--ink); }
.bt-item .lv .nw-gdot { margin: 0; }
/* a folder inside a folder: its notes start one step further in, and the line of the folder goes on beside them */
.nw-sub { margin-left: 20px; }
.nw-has-sub::before { content: ""; position: absolute; left: 9.5px; top: 28px; bottom: 0; width: 1px; background: var(--line-2); transition: background 300ms ease; }
.bt-row[data-trail].nw-has-sub::before { background: var(--ink); }
.nw-gdot { display: inline-block; flex: none; width: 6px; height: 6px; margin-right: 8px; border-radius: 50%; background: var(--fg-3); }
.nw-gdot[data-color="red"] { background: var(--brain-red); }
.nw-gdot[data-color="orange"] { background: var(--brain-orange); }
.nw-gdot[data-color="yellow"] { background: var(--brain-yellow); }
.nw-gdot[data-color="green"] { background: var(--brain-green); }
.nw-gdot[data-color="cyan"] { background: var(--brain-cyan); }
.nw-gdot[data-color="blue"] { background: var(--brain-blue); }
.nw-gdot[data-color="purple"] { background: var(--brain-purple); }
.nw-gdot[data-color="pink"] { background: var(--brain-pink); }

/* ---------- the note ---------- */
.nw-doc { flex: 1; min-height: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--line-2) transparent; }
.nw-col { box-sizing: border-box; display: flex; flex-direction: column; min-height: 100%; max-width: 780px; margin: 0 auto; padding: 30px 40px 40px; font-size: 16px; line-height: 1.5; }
.nw-title {
  display: block; flex: none; width: 100%; margin: 0 0 .4em; padding: 0; border: 0; outline: 0; background: transparent; color: var(--nw-ink);
  font: 700 1.618em/1.2 var(--f-sans); letter-spacing: 0; text-overflow: ellipsis;
}
.nw-title::placeholder { color: var(--nw-faint); }

/* properties, as Obsidian shows a note's frontmatter above its text */
.nw-props { flex: none; margin: 0 0 1.25em; }
.nw-props[hidden] { display: none; }
.nw-props-head { display: inline-flex; align-items: center; gap: 6px; padding: 2px 0; color: var(--nw-faint); font: 500 12px/1.4 var(--f-sans); transition: color 150ms ease; }
.nw-props-head:hover { color: var(--nw-ink); }
.nw-props-chev { display: grid; place-items: center; transition: transform 200ms var(--nw-ease); }
.nw-props:not([data-closed]) .nw-props-chev { transform: rotate(90deg); }
.nw-props-list { display: grid; gap: 1px; padding-top: 4px; }
.nw-props[data-closed] .nw-props-list { display: none; }
.nw-prop { display: grid; grid-template-columns: 76px minmax(0, 1fr); gap: 10px; align-items: baseline; padding: 3px 0; font-size: 13px; line-height: 1.45; }
.nw-prop-key { color: var(--nw-faint); }
.nw-prop-val { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 5px; min-width: 0; color: var(--nw-muted); overflow-wrap: anywhere; }
.nw-prop-dot { display: inline-block; width: 8px; height: 8px; margin-right: 5px; border-radius: 50%; background: var(--nw-faint); }

.nw-links { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 2.2em; }
.nw-links[hidden] { display: none; }
.nw-links-label { margin-right: 4px; color: var(--nw-faint); font: 500 10.5px/1 var(--f-mono); letter-spacing: .06em; text-transform: uppercase; }
.nw-backlink { height: 22px; padding: 0 10px; border-radius: 11px; background: var(--nw-field); color: var(--nw-muted); font: 400 12px/1 var(--f-sans); transition: background 150ms ease, color 150ms ease; }
.nw-backlink:hover, .nw-backlink:focus-visible { background: color-mix(in srgb, var(--nw-accent) 16%, transparent); color: var(--nw-accent); outline: none; }

/* ---------- the footer: the tools and the state of the note ---------- */
.nw-foot { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; height: 38px; padding: 0 16px 0 12px; color: var(--nw-faint); font: 400 10.5px/1 var(--f-mono); }
.nw-tools { display: flex; align-items: center; gap: 1px; min-width: 0; overflow: hidden; opacity: .5; transition: opacity 180ms ease; }
.nw-foot:hover .nw-tools, .nw-stage:focus-within .nw-tools { opacity: 1; }
.nw-tool { flex: none; min-width: 24px; height: 24px; padding: 0 5px; border-radius: 12px; color: var(--nw-faint); font: 500 11px/1 var(--f-mono); transition: background 140ms ease, color 140ms ease; }
.nw-tool:hover, .nw-tool:focus-visible { background: var(--nw-hover); color: var(--ink); outline: none; }
.nw-stat { display: flex; align-items: center; gap: 14px; margin-left: auto; white-space: nowrap; font-variant-numeric: tabular-nums; }
.nw-saved[data-kind="pending"] { color: var(--nw-muted); }
.nw-saved[data-kind="error"] { color: #ff6b6b; }

/* ---------- the text: blocks that read, the one with the caret shows its Markdown ---------- */
.lp { flex: 1; min-height: 160px; outline: 0; color: var(--nw-ink); font-size: 1em; line-height: 1.5; overflow-wrap: break-word; cursor: text; }
.lp-b { position: relative; }
.lp-b:not(.lp-edit)[data-type="blank"] { height: 0; }
.lp > .lp-b:first-child > .md > :first-child, .lp > .lp-edit:first-child { margin-top: 0; }
.lp-comment { margin: 0 0 1em; color: var(--nw-faint); font-size: .8125em; }

.lp .md-p { margin: 0 0 1em; }
.lp .md-h { margin: 1.6em 0 .5em; color: var(--nw-ink); font-weight: 600; letter-spacing: 0; }
.lp .md-h1 { font-size: 1.618em; font-weight: 700; line-height: 1.2; }
.lp .md-h2 { font-size: 1.462em; line-height: 1.2; }
.lp .md-h3 { font-size: 1.318em; line-height: 1.3; }
.lp .md-h4 { font-size: 1.188em; line-height: 1.4; }
.lp .md-h5 { font-size: 1.076em; line-height: 1.5; }
.lp .md-h6 { font-size: 1em; line-height: 1.5; color: var(--nw-muted); }
.lp b { font-weight: 700; }
.lp .md-a, .lp .md-wikilink {
  padding: 0; margin: 0; border: 0; border-radius: 0; background: none; color: var(--nw-accent); font: inherit; cursor: pointer;
  text-decoration: underline; text-decoration-color: color-mix(in srgb, var(--nw-accent) 40%, transparent); text-underline-offset: 2px; text-decoration-thickness: 1px;
  transition: text-decoration-color 150ms ease;
}
.lp .md-a:hover, .lp .md-wikilink:hover, .lp .md-wikilink:focus-visible { background: none; text-decoration-color: var(--nw-accent); outline: none; }
.lp .md-wikilink[data-missing] { border: 0; opacity: .7; text-decoration-style: dashed; }
.lp .md-list { margin: 0 0 1em; padding-left: 2em; }
.lp .md-li { margin: .075em 0; }
.lp .md-li::marker { color: var(--nw-faint); }
.lp .md-list .md-list { margin: .075em 0 0; }
.lp .md-li-task { position: relative; list-style: none; }
.lp .md-task { position: absolute; left: -1.5em; top: .3em; width: .95em; height: .95em; margin: 0; border: 0; border-radius: 4px; background: color-mix(in srgb, var(--nw-ink) 14%, transparent); cursor: pointer; }
.lp .md-task.on { background: var(--nw-accent); }
.lp .md-task.on::after { content: ""; position: absolute; left: .29em; top: .08em; width: .24em; height: .5em; border: solid #fff; border-width: 0 2px 2px 0; border-radius: 0; transform: rotate(45deg); }
/* the other marks of a task list: [/] being worked on, [!] blocked, [-] dropped (the brain's todo lists) */
.lp .md-task.doing { background: linear-gradient(90deg, var(--nw-accent) 50%, color-mix(in srgb, var(--nw-ink) 14%, transparent) 50%); }
.lp .md-task.blocked { background: color-mix(in srgb, #d9605a 20%, transparent); }
.lp .md-task.blocked::before { content: ""; position: absolute; left: 50%; top: 17%; width: 1.5px; height: 40%; background: #d9605a; transform: translateX(-50%); }
.lp .md-task.blocked::after { content: ""; position: absolute; left: 50%; bottom: 15%; width: 2px; height: 2px; border-radius: 50%; background: #d9605a; transform: translateX(-50%); }
.lp .md-task.dropped { opacity: .55; }
.lp .md-task.dropped::after { content: ""; position: absolute; left: 22%; right: 22%; top: 50%; height: 1.5px; background: var(--nw-faint); }
.lp .md-q { margin: 1em 0; padding: 0 0 0 1em; border-left: 2px solid var(--nw-accent); color: inherit; }
.lp .md-q .md-p:last-child { margin-bottom: 0; }
.lp .md-hr { height: 0; margin: 2em 0; border: 0; border-top: 2px solid var(--nw-line); background: none; }
.lp .md-ic { padding: .12em .38em; border-radius: 4px; background: var(--nw-code); color: var(--nw-ink); font: 400 .875em/1.4 var(--f-mono); }
.lp .md-code { margin: 1em 0; border: 0; border-radius: 6px; background: var(--nw-code); }
.lp .md-code-head { padding: 4px 8px 0 14px; }
.lp .md-pre { padding: 8px 16px 14px; color: var(--nw-ink); font: 400 .8125em/1.65 var(--f-mono); }
.lp .md-table-wrap { margin: 1em 0; }
.lp .md-table { border-collapse: collapse; font-size: 1em; line-height: 1.5; }
.lp .md-table th, .lp .md-table td { padding: 4px 10px; border: 0; border-bottom: 1px solid var(--nw-line); text-align: left; vertical-align: top; }
.lp .md-table tr:last-child td { border-bottom-color: transparent; }
.lp .md-table th { color: var(--nw-ink); font-weight: 600; }
.lp .md-img { max-width: 100%; height: auto; border-radius: 6px; }
.nw .md-mark { padding: 0 .15em; border-radius: 3px; background: color-mix(in srgb, #ffd000 28%, transparent); color: inherit; }
.nw .md-tag { display: inline-block; padding: .22em .65em; border-radius: 2em; background: color-mix(in srgb, var(--nw-accent) 12%, transparent); color: var(--nw-accent); font-size: .875em; line-height: 1.15; }
.nw-prop-val .md-tag { font-size: 12px; }

/* callouts */
.nw .md-callout { --co: var(--brain-blue); margin: 1em 0; padding: 12px 12px 12px 24px; overflow: hidden; border-radius: 6px; background: color-mix(in srgb, var(--co) 10%, transparent); }
.nw .md-callout[data-callout="abstract"], .nw .md-callout[data-callout="tip"] { --co: var(--brain-cyan); }
.nw .md-callout[data-callout="success"] { --co: var(--brain-green); }
.nw .md-callout[data-callout="question"], .nw .md-callout[data-callout="warning"] { --co: var(--brain-orange); }
.nw .md-callout[data-callout="failure"], .nw .md-callout[data-callout="danger"], .nw .md-callout[data-callout="bug"] { --co: var(--brain-red); }
.nw .md-callout[data-callout="example"] { --co: var(--brain-purple); }
.nw .md-callout[data-callout="quote"] { --co: var(--nw-muted); }
.nw .md-callout-title { display: flex; align-items: center; gap: 8px; color: var(--co); font-weight: 600; line-height: 1.3; }
.nw .md-callout-icon { display: grid; flex: none; }
.nw .md-callout-name { min-width: 0; }
.nw .md-callout-body { padding-top: 8px; color: var(--nw-ink); }
.nw .md-callout-body > :last-child { margin-bottom: 0; }
.nw .md-callout[data-fold] .md-callout-title { cursor: pointer; }
.nw .md-callout[data-fold] .md-callout-title:focus-visible { outline: none; }
.nw .md-callout-chev { flex: none; width: 7px; height: 7px; margin: 0 4px 2px auto; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(45deg); transition: transform 200ms var(--nw-ease); }
.nw .md-callout[data-fold="closed"] .md-callout-chev { transform: rotate(-45deg); margin-bottom: 0; }
.nw .md-callout[data-fold="closed"] .md-callout-body { display: none; }

/* a note embedded in a note */
.nw .md-embed-box { margin: 1em 0; padding: 0 0 0 1.25em; border-left: 2px solid var(--nw-line); }
.nw .md-embed-title { margin-bottom: .35em; color: var(--nw-faint); font-size: .8125em; }

/* ---------- the block being typed in: the same place, size and spacing as when it reads, with its Markdown ---------- */
.lp-edit { margin: 0 0 1em; font: 400 1em/1.5 var(--f-sans); }
.lp-edit[data-type="blank"] { margin: 0; }
.lp-edit[data-type="heading"] { margin: 1.6em 0 .5em; font-weight: 600; }
.lp-edit[data-type="heading"][data-level="1"] { font-size: 1.618em; font-weight: 700; line-height: 1.2; }
.lp-edit[data-type="heading"][data-level="2"] { font-size: 1.462em; line-height: 1.2; }
.lp-edit[data-type="heading"][data-level="3"] { font-size: 1.318em; line-height: 1.3; }
.lp-edit[data-type="heading"][data-level="4"] { font-size: 1.188em; line-height: 1.4; }
.lp-edit[data-type="heading"][data-level="5"] { font-size: 1.076em; line-height: 1.5; }
.lp-edit[data-type="quote"], .lp-edit[data-type="callout"] { margin: 1em 0; }
.lp-edit[data-type="hr"] { margin: 2em 0; }
.lp-edit[data-type="table"] { margin: 1em 0; font: 400 .8125em/1.65 var(--f-mono); }
.lp-edit[data-type="fence"] { --lp-py: 8px; --lp-px: 16px; margin: 1em 0; border-radius: 6px; background: var(--nw-code); font: 400 .8125em/1.65 var(--f-mono); }
.lp-hl, .lp-ta {
  box-sizing: border-box; width: 100%; margin: 0; padding: var(--lp-py, 0) var(--lp-px, 0); border: 0;
  font: inherit; letter-spacing: 0; word-spacing: 0; tab-size: 2; white-space: pre-wrap; overflow-wrap: anywhere; word-break: normal;
}
.lp-hl { position: relative; color: var(--nw-ink); pointer-events: none; }
.lp-ta { position: absolute; inset: 0; height: 100%; resize: none; outline: 0; background: transparent; color: transparent; caret-color: var(--nw-ink); overflow: hidden; }
.lp-ta::selection { background: color-mix(in srgb, var(--nw-accent) 34%, transparent); color: transparent; }
.lp-ghost { position: absolute; top: 0; left: 0; right: 0; width: auto; visibility: hidden; }
.lp-hl .hl-hash, .lp-hl .hl-quotemark, .lp-hl .hl-pipe, .lp-hl .hl-fence, .lp-hl .hl-meta, .lp-hl .hl-hr, .lp-hl .hl-yval { color: var(--nw-faint); }
.lp-hl .hl-head { color: color-mix(in srgb, var(--nw-accent) 55%, var(--nw-ink)); }
.lp-hl .hl-b, .lp-hl .hl-i { color: var(--nw-ink); }
.lp-hl .hl-s { color: var(--nw-faint); text-decoration: line-through; }
.lp-hl .hl-quote { color: var(--nw-muted); }
.lp-hl .hl-list, .lp-hl .hl-task, .lp-hl .hl-ykey { color: var(--nw-accent); }
.lp-hl .hl-wiki, .lp-hl .hl-link, .lp-hl .hl-tag { color: var(--nw-accent); }
.lp-hl .hl-code, .lp-hl .hl-codeline { color: color-mix(in srgb, var(--nw-ink) 72%, var(--nw-accent)); }
.lp-hl .hl-key { color: var(--brain-blue); }
.lp-hl .hl-str { color: var(--brain-orange); }
.lp-hl .hl-num { color: var(--brain-green); }
.lp-hl .hl-com { color: var(--nw-faint); }

/* a narrow window is the note alone */
@container (max-width: 640px) {
  .nw-main { grid-template-columns: minmax(0, 1fr); }
  .nw-side { display: none; }
  .nw-stage { border-top-left-radius: 0; }
}
@container (max-width: 520px) {
  .nw-col { padding: 22px 20px 32px; }
}

"#;

pub const SETTINGS_CSS: &str = r#"
﻿/* settings window: the card fills a transparent frameless window */
html, body { background: transparent; }
body { padding: 16px; --m-ease: cubic-bezier(0.22, 1, 0.36, 1); }
.modal-card { position: relative; display: flex; flex-direction: column; width: 100%; height: 100%; padding: 0 14px 14px; border-radius: 24px; overflow: hidden; background: var(--surface); box-shadow: 0 10px 28px -10px rgba(0,0,0,.55); opacity: 0; transform: translateY(8px) scale(.97); filter: blur(4px); transition: opacity 300ms var(--m-ease), transform 420ms var(--m-ease), filter 300ms ease; }
body[data-open] .modal-card { opacity: 1; transform: none; filter: none; }
.modal-top { position: relative; display: flex; align-items: flex-start; justify-content: center; min-height: 44px; flex: none; -webkit-app-region: drag; user-select: none; }
.modal-top button, .tabs { -webkit-app-region: no-drag; }
.tabs { --tabs-bg: color-mix(in srgb, var(--ink) 5.5%, var(--surface)); position: relative; display: flex; gap: 2px; padding: 6px 8px; border-radius: 0 0 22px 22px; background: var(--tabs-bg); opacity: 0; transform: translateY(-100%); transition: opacity 320ms var(--m-ease), transform 480ms var(--m-ease); }
body[data-open] .tabs { opacity: 1; transform: none; transition-delay: 70ms; }
.tabs::before, .tabs::after { content: ""; position: absolute; top: 0; width: 22px; height: 22px; pointer-events: none; }
.tabs::before { left: -21.5px; background: radial-gradient(circle at 0 100%, transparent 21.5px, var(--tabs-bg) 22px); }
.tabs::after { right: -21.5px; background: radial-gradient(circle at 100% 100%, transparent 21.5px, var(--tabs-bg) 22px); }
.tab { position: relative; z-index: 1; height: 32px; padding: 0 16px; border-radius: 16px; color: var(--fg-3); font: 500 13px/1 var(--f-sans); white-space: nowrap; transition: color 260ms ease; }
.tab:hover { color: var(--fg-2); }
.tab[aria-selected="true"] { color: var(--ink); }
.tab:focus-visible { outline: none; }
.tab-glow { position: absolute; top: 6px; bottom: 6px; left: 0; width: 0; border-radius: 16px; background: var(--bg-sel); box-shadow: 0 1px 2px rgba(0,0,0,.18); transition: transform 420ms var(--m-ease), width 420ms var(--m-ease); }
.modal-x { position: absolute; top: 10px; right: 0; width: 32px; height: 32px; display: grid; place-items: center; border-radius: 16px; color: var(--fg-3); transition: background 260ms var(--m-ease), color 200ms ease, transform 160ms var(--ease-out); }
.modal-x:hover, .modal-x:focus-visible { background: color-mix(in srgb, var(--ink) 7%, transparent); color: var(--ink); }
.modal-x:active { transform: scale(.92); }
.tab-panels { position: relative; flex: 1; min-height: 0; display: grid; margin-top: 14px; }
.tab-panel { grid-area: 1 / 1; display: flex; flex-direction: column; gap: 4px; padding: 6px 6px 0; min-height: 0; overflow-x: hidden; overflow-y: auto; scrollbar-width: none; opacity: 0; transform: translateY(6px); filter: blur(3px); pointer-events: none; transition: opacity 280ms var(--m-ease), transform 380ms var(--m-ease), filter 280ms ease; }
.tab-panel[data-on] { opacity: 1; transform: none; filter: none; pointer-events: auto; transition-delay: 60ms; }
.tab-panel::-webkit-scrollbar { width: 0; height: 0; }
.set-row { position: relative; display: flex; align-items: center; gap: 14px; min-height: 58px; padding: 0 12px; }
.set-row + .set-row::before { content: ""; position: absolute; top: 0; left: 12px; right: 12px; height: 1px; background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--ink) 9%, transparent) 18%, color-mix(in srgb, var(--ink) 9%, transparent) 82%, transparent); }
.set-name { flex: 1; color: var(--fg-2); font: 500 13px/1 var(--f-sans); }
.set-val { color: var(--fg-3); font: 500 13px/1 var(--f-sans); font-variant-numeric: tabular-nums; }
.set-text { flex: 1; min-height: 0; flex-direction: column; align-items: stretch; gap: 12px; padding: 16px 12px 14px; }
.set-text .set-name { flex: none; }
.set-text textarea { flex: 1; min-height: 0; width: 100%; resize: none; padding: 12px 14px; border: 0; border-radius: 16px; outline: none; background: color-mix(in srgb, var(--ink) 4%, transparent); color: var(--ink); font: 400 13px/1.6 var(--f-sans); scrollbar-width: none; }
.set-text textarea::-webkit-scrollbar { display: none; width: 0; height: 0; }
.seg { position: relative; display: flex; gap: 2px; padding: 3px; border-radius: 18px; background: color-mix(in srgb, var(--ink) 5%, transparent); }
.seg button { position: relative; z-index: 1; height: 28px; min-width: 64px; padding: 0 14px; border-radius: 14px; color: var(--fg-3); font: 500 12.5px/1 var(--f-sans); transition: color 260ms ease; }
.seg button:hover { color: var(--fg-2); }
.seg button[aria-checked="true"] { color: var(--ink); }
.seg button:focus-visible { outline: none; }
.seg:has(:focus-visible) .seg-glow { box-shadow: 0 1px 2px rgba(0,0,0,.18); }
.seg-glow { position: absolute; top: 3px; bottom: 3px; left: 0; width: 0; border-radius: 14px; background: var(--bg-sel); box-shadow: 0 1px 2px rgba(0,0,0,.18); transition: transform 420ms var(--m-ease), width 420ms var(--m-ease), box-shadow 260ms ease; }
/* model providers */
.grp + .grp { margin-top: 8px; }
.grp-head { width: 100%; display: flex; align-items: center; gap: 12px; height: 52px; padding: 0 16px 0 18px; border-radius: 18px; color: var(--fg-2); font: 500 13px/1 var(--f-sans); background: color-mix(in srgb, var(--ink) 4%, transparent); transition: background 260ms var(--m-ease), color 200ms ease, transform 160ms var(--ease-out); }
.grp-head span { flex: 1; text-align: left; }
.grp-head:hover { background: color-mix(in srgb, var(--ink) 6%, transparent); color: var(--ink); }
.grp-head:active { transform: scale(.99); }
.grp-head:focus-visible { outline: none; background: color-mix(in srgb, var(--ink) 7%, transparent); }
.grp-head .chev { flex: none; color: var(--fg-3); transition: transform 460ms var(--m-ease), color 200ms ease; }
.grp-head[aria-expanded="true"] .chev { transform: rotate(90deg); color: var(--fg-2); }
.grp-body { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 480ms var(--m-ease); }
.grp[data-open] .grp-body { grid-template-rows: 1fr; }
.grp-inner { min-height: 0; overflow: hidden; padding: 0 4px 0 6px; opacity: 0; filter: blur(3px); transform: translateY(-4px); transition: opacity 280ms ease, filter 280ms ease, transform 480ms var(--m-ease); }
.grp[data-open] .grp-inner { opacity: 1; filter: none; transform: none; transition-delay: 70ms; }
.prov { position: relative; }
.prov + .prov::before { content: ""; position: absolute; top: 0; left: 12px; right: 12px; height: 1px; background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--ink) 8%, transparent) 18%, color-mix(in srgb, var(--ink) 8%, transparent) 82%, transparent); }
.prov-row { display: flex; align-items: center; gap: 12px; height: 54px; padding: 0 8px 0 14px; }
.prov-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: color-mix(in srgb, var(--ink) 22%, transparent); transition: background 360ms ease, box-shadow 360ms ease; }
.prov[data-state="on"] .prov-dot { background: #22c55e; box-shadow: 0 0 8px rgba(34, 197, 94, 0.45); }
[data-theme="light"] .prov[data-state="on"] .prov-dot { background: #16a34a; box-shadow: 0 0 6px rgba(22, 163, 74, 0.35); }
.prov[data-pop] .prov-dot { animation: dot-pop 620ms var(--m-ease); }
@keyframes dot-pop { 0% { transform: scale(.4); } 55% { transform: scale(1.35); } 100% { transform: scale(1); } }
.prov-name { flex: 1; color: var(--fg-2); font: 500 13px/1 var(--f-sans); transition: color 260ms ease; }
.prov[data-state="on"] .prov-name { color: var(--ink); }
.prov-act { display: grid; height: 28px; padding: 0 14px; border-radius: 14px; background: color-mix(in srgb, var(--ink) 6%, transparent); color: var(--fg-2); font: 500 12.5px/28px var(--f-sans); transition: background 260ms var(--m-ease), color 200ms ease, box-shadow 260ms ease, transform 160ms var(--ease-out); }
.prov-act:hover { background: color-mix(in srgb, var(--ink) 9%, transparent); color: var(--ink); }
.prov-act:active { transform: scale(.96); }
.prov-act:focus-visible { outline: none; background: color-mix(in srgb, var(--ink) 10%, transparent); }
.pa { grid-area: 1 / 1; text-align: center; opacity: 0; filter: blur(2px); transition: opacity 220ms ease, filter 220ms ease; }
.prov:not([data-state="on"]) .pa-connect { opacity: 1; filter: none; }
.prov[data-state="form"] .prov-act, .prov[data-state="busy"] .prov-act { background: color-mix(in srgb, var(--ink) 10%, transparent); color: var(--ink); }
.prov[data-state="on"] .prov-act { background: color-mix(in srgb, #22c55e 14%, transparent); color: #4ade80; }
[data-theme="light"] .prov[data-state="on"] .prov-act { background: color-mix(in srgb, #16a34a 12%, transparent); color: #15803d; }
.prov[data-state="on"] .prov-act:not(:hover) .pa-on, .prov[data-state="on"] .prov-act:hover .pa-off { opacity: 1; filter: none; }
.prov[data-state="on"] .prov-act:hover { background: color-mix(in srgb, #ff4d4f 10%, transparent); color: #ff5a5f; }
.prov-form { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 420ms var(--m-ease); }
.prov[data-state="form"] .prov-form, .prov[data-state="busy"] .prov-form { grid-template-rows: 1fr; }
.prov-form-in { min-height: 0; overflow: hidden; opacity: 0; filter: blur(3px); transition: opacity 240ms ease, filter 240ms ease; }
.prov[data-state="form"] .prov-form-in, .prov[data-state="busy"] .prov-form-in { opacity: 1; filter: none; transition-delay: 60ms; }
.prov-field { display: flex; align-items: center; gap: 6px; height: 40px; margin: 0 8px 12px 14px; padding: 0 4px 0 14px; border-radius: 14px; background: color-mix(in srgb, var(--ink) 4%, transparent); transition: background 600ms ease; }
.prov-field[data-err] { background: color-mix(in srgb, #ff4d4f 14%, transparent); transition-duration: 120ms; animation: field-shake 360ms var(--m-ease); }
@keyframes field-shake { 20% { transform: translateX(-4px); } 45% { transform: translateX(3px); } 70% { transform: translateX(-2px); } 100% { transform: none; } }
.prov-key { flex: 1; min-width: 0; height: 100%; border: 0; outline: none; background: transparent; color: var(--ink); font: 400 12.5px/1 var(--f-mono); letter-spacing: .02em; }
.prov-key:focus-visible { outline: none; }
.prov-go { position: relative; flex: none; width: 32px; height: 32px; display: grid; place-items: center; border-radius: 11px; color: var(--fg-2); transition: background 260ms var(--m-ease), color 200ms ease, transform 160ms var(--ease-out); }
.prov-go:hover { background: color-mix(in srgb, var(--ink) 8%, transparent); color: var(--ink); }
.prov-go:active { transform: scale(.92); }
.prov-go:focus-visible { outline: none; background: color-mix(in srgb, var(--ink) 9%, transparent); }
.go-arrow { grid-area: 1 / 1; transition: opacity 200ms ease, transform 300ms var(--m-ease); }
.go-spin { grid-area: 1 / 1; width: 14px; height: 14px; border-radius: 50%; border: 1.2px solid color-mix(in srgb, var(--ink) 18%, transparent); border-top-color: var(--ink); opacity: 0; transition: opacity 200ms ease; animation: go-spin 800ms linear infinite; }
.prov[data-state="busy"] .go-arrow { opacity: 0; transform: translateX(4px); }
.prov[data-state="busy"] .go-spin { opacity: 1; }
.prov-tag { flex: none; height: 20px; padding: 0 8px; border-radius: 10px; background: color-mix(in srgb, var(--ink) 5%, transparent); color: var(--fg-3); font: 500 10.5px/20px var(--f-sans); letter-spacing: .02em; }
.tacct .prov-field:first-child { margin-bottom: 6px; padding-right: 14px; }
.tacct .prov-key::placeholder, .cprov .prov-key::placeholder { color: var(--fg-3); }
.tacct-err, .cprov-err { margin: -4px 8px 12px 14px; padding: 0 14px; color: #ff5a5f; font: 400 11.5px/1.4 var(--f-sans); }
.tacct-err:empty, .cprov-err:empty { display: none; }
.prov-use { display: none; align-items: center; gap: 12px; height: 46px; padding: 0 8px 0 33px; }
.prov[data-state="on"] .prov-use { display: flex; }
.prov-use span { flex: 1; color: var(--fg-2); font: 400 12.5px/1 var(--f-sans); }
.sw { position: relative; flex: none; width: 38px; height: 22px; border-radius: 11px; background: color-mix(in srgb, var(--ink) 14%, transparent); transition: background 280ms var(--m-ease); }
.sw i { position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: var(--bg); box-shadow: 0 1px 2px rgba(0,0,0,.22); transition: transform 340ms var(--m-ease); }
.sw[aria-checked="true"] { background: var(--ink); }
.sw[aria-checked="true"] i { transform: translateX(16px); }
.sw:disabled { opacity: .35; }
.sw:focus-visible { outline: none; }
.cli { position: relative; }
.cli + .cli::before { content: ""; position: absolute; top: 0; left: 12px; right: 12px; height: 1px; background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--ink) 8%, transparent) 18%, color-mix(in srgb, var(--ink) 8%, transparent) 82%, transparent); }
.cli[data-state="on"] .prov-dot, .cli[data-state="updating"] .prov-dot { background: #22c55e; box-shadow: 0 0 8px rgba(34, 197, 94, 0.45); }
[data-theme="light"] .cli[data-state="on"] .prov-dot, [data-theme="light"] .cli[data-state="updating"] .prov-dot { background: #16a34a; box-shadow: 0 0 6px rgba(22, 163, 74, 0.35); }
.cli[data-pop] .prov-dot { animation: dot-pop 620ms var(--m-ease); }
.cli[data-state="on"] .prov-name, .cli[data-state="updating"] .prov-name { color: var(--ink); }
.cli-ver { color: var(--fg-3); font: 400 12px/1 var(--f-sans); font-variant-numeric: tabular-nums; opacity: 0; filter: blur(2px); transition: opacity 320ms ease, filter 320ms ease; }
.cli-ver:not(:empty) { opacity: 1; filter: none; }
.cli-ver[data-swap] { animation: ver-swap 520ms var(--m-ease); }
@keyframes ver-swap { 0% { opacity: 0; filter: blur(3px); transform: translateY(3px); } 100% { opacity: 1; filter: none; transform: none; } }
.cli-act { display: grid; place-items: center; min-width: 84px; height: 28px; padding: 0 14px; border-radius: 14px; background: color-mix(in srgb, var(--ink) 6%, transparent); color: var(--fg-2); font: 500 12.5px/28px var(--f-sans); transition: background 260ms var(--m-ease), color 200ms ease, box-shadow 260ms ease, transform 160ms var(--ease-out); }
.cli-act:hover { background: color-mix(in srgb, var(--ink) 9%, transparent); color: var(--ink); }
.cli-act:active { transform: scale(.96); }
.cli-act:focus-visible { outline: none; background: color-mix(in srgb, var(--ink) 10%, transparent); }
.cli-act .go-spin { animation-play-state: paused; }
.cli[data-state="off"] .ca-connect, .cli[data-state="on"] .ca-update { opacity: 1; filter: none; }
.cli[data-state="on"] .cli-act { background: color-mix(in srgb, var(--ink) 6%, transparent); }
.cli[data-state="on"] .cli-act:hover { background: color-mix(in srgb, var(--ink) 9%, transparent); }
.cli[data-state="finding"] .cli-act, .cli[data-state="updating"] .cli-act { cursor: default; background: color-mix(in srgb, var(--ink) 6%, transparent); }
.cli[data-state="finding"] .go-spin, .cli[data-state="updating"] .go-spin { opacity: 1; animation-play-state: running; }
.cli-act[data-err] { background: color-mix(in srgb, #ff4d4f 14%, transparent); color: #ff5a5f; box-shadow: none; animation: field-shake 360ms var(--m-ease); }
@keyframes go-spin { to { transform: rotate(360deg); } }
/* subagent use: model tree (same language as the app's agent tree) */
.sa { flex: 1; min-height: 0; display: grid; grid-template-columns: 248px 1fr; }
.st { --st-ease: cubic-bezier(0.22, 1, 0.36, 1); position: relative; min-height: 0; overflow-y: auto; padding: 2px 10px 28px 10px; scrollbar-width: none; -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 32px), transparent); mask-image: linear-gradient(to bottom, #000 calc(100% - 32px), transparent); }
.st::-webkit-scrollbar { display: none; width: 0; height: 0; }
.sa-pane { position: relative; min-height: 0; display: flex; flex-direction: column; gap: 6px; overflow-y: auto; padding: 2px 6px 24px 18px; scrollbar-width: none; -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 24px), transparent); mask-image: linear-gradient(to bottom, #000 calc(100% - 24px), transparent); }
.sa-pane::-webkit-scrollbar { display: none; width: 0; height: 0; }
.st-root + .st-root { margin-top: 12px; }
.st-title { padding: 8px 0; color: var(--ink); font: 600 13px/1.2 var(--f-sans); user-select: none; }
.st-group { position: relative; display: flex; flex-direction: column; padding-left: 14px; }
.st-group::before { content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 1px; background: linear-gradient(to bottom, var(--line-2) 0%, var(--line-2) 60%, transparent 100%); transition: opacity 400ms ease; }
.st-group[data-empty]::before { opacity: 0; }
.st-sec[data-enter] { animation: st-in 400ms var(--st-ease) backwards, st-blur 400ms ease backwards; }
.st-head { display: flex; align-items: baseline; gap: 8px; width: 100%; padding: 8px 0; text-align: left; color: var(--fg-3); font: 500 13px/1.2 var(--f-sans); transition: color 260ms ease; }
.st-head .hl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.st-head .tag { flex: none; font: 400 10px/1 var(--f-mono); color: var(--fg-4); font-variant-numeric: tabular-nums; }
.st-head:hover, .st-sec[data-open] .st-head { color: var(--ink); }
.st-head:focus-visible { outline: none; color: var(--ink); }
.st-body { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 380ms var(--st-ease); }
.st-sec[data-open] .st-body { grid-template-rows: 1fr; }
.st-fold { min-height: 0; overflow: hidden; }
.st-tree { position: relative; padding: 4px 0; opacity: 0; transition: opacity 260ms ease; }
.st-sec[data-open] .st-tree { opacity: 1; transition: opacity 320ms ease 80ms; }
.st-tree::before { content: ""; position: absolute; top: 0; left: 10px; width: 1px; height: 4px; background: var(--line-2); }
.st-row[data-enter] { animation: st-in 350ms var(--st-ease) backwards, st-blur 350ms ease backwards; }
@keyframes st-in { from { opacity: 0; transform: translateX(-8px); } }
@keyframes st-blur { from { filter: blur(5px); } }
.st-br { position: absolute; top: 0; left: 0; overflow: visible; pointer-events: none; }
.st-br path { fill: none; stroke: var(--line-2); stroke-width: 1; stroke-linecap: round; stroke-linejoin: round; transition: stroke 300ms ease; }
.st-row.last .st-br .d { opacity: 0; }
.st-item { position: relative; display: flex; align-items: center; width: 100%; height: 28px; padding: 0 0 0 30px; text-align: left; color: var(--fg-3); white-space: nowrap; font: 400 13px/1.2 var(--f-sans); transition: color 260ms ease; cursor: grab; }
.st-item .lbl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; transition: opacity 260ms ease, text-decoration-color 260ms ease; text-decoration: line-through; text-decoration-thickness: 1px; text-decoration-color: transparent; }
.st-item:hover, .st-item:focus-visible { outline: none; color: var(--ink); }
/* subagent use: models are on unless switched off with a click; drag them into the levels on the right */
.st-item .lv { flex: none; margin-left: 8px; font: 400 10px/1 var(--f-mono); color: var(--fg-4); opacity: 0; transform: translateX(-3px); transition: opacity 260ms ease, transform 360ms var(--st-ease), color 260ms ease; }
.st-item .lv:not(:empty) { opacity: 1; transform: none; }
.st-item[data-off] { color: var(--fg-4); }
.st-item[data-off] .lbl { opacity: .7; text-decoration-color: var(--fg-4); }
.st-item[data-dragging] { opacity: .35; }
.st[data-over] .st-group::before { background: linear-gradient(to bottom, var(--line-3) 0%, var(--line-3) 60%, transparent 100%); }
.tier { position: relative; display: flex; flex-direction: column; }
.tier-head { display: flex; align-items: baseline; gap: 8px; padding: 8px 2px; color: var(--ink); font: 600 13px/1.2 var(--f-sans); user-select: none; }
.tier-head .tier-name { flex: 1; }
.tier-head .tag { font: 400 10px/1 var(--f-mono); color: var(--fg-4); font-variant-numeric: tabular-nums; }
.tier-drop { position: relative; display: flex; flex-wrap: wrap; align-content: flex-start; gap: 6px; min-height: 52px; padding: 10px; border-radius: 18px; background: color-mix(in srgb, var(--ink) 4%, transparent); transition: background 300ms var(--m-ease); }
.tier-drop[data-over] { background: color-mix(in srgb, var(--ink) 8%, transparent); }
.chip { position: relative; display: inline-flex; align-items: center; gap: 7px; height: 30px; padding: 0 8px 0 13px; border-radius: 15px; background: var(--bg-sel); color: var(--ink); font: 500 12.5px/1 var(--f-sans); white-space: nowrap; cursor: grab; box-shadow: 0 1px 2px rgba(0,0,0,.14); transition: background 260ms var(--m-ease), color 260ms ease, opacity 260ms ease, transform 220ms var(--m-ease), box-shadow 260ms ease; animation: chip-in 320ms var(--m-ease) backwards, chip-blur 320ms ease backwards; }
@keyframes chip-in { from { opacity: 0; transform: scale(.92); } }
@keyframes chip-blur { from { filter: blur(4px); } }
.chip:hover { background: color-mix(in srgb, var(--ink) 14%, var(--bg-sel)); }
.chip:active { cursor: grabbing; }
.chip .pv { font: 400 10px/1 var(--f-mono); color: var(--fg-3); }
.chip .x { display: grid; place-items: center; width: 18px; height: 18px; margin-left: -2px; border-radius: 9px; color: var(--fg-3); opacity: 0; transition: opacity 200ms ease, background 200ms ease, color 200ms ease; }
.chip:hover .x, .chip:focus-visible .x { opacity: 1; }
.chip .x:hover { background: color-mix(in srgb, var(--ink) 10%, transparent); color: var(--ink); }
.chip:focus-visible { outline: none; }
.chip[data-off] { background: color-mix(in srgb, var(--ink) 5%, transparent); color: var(--fg-4); box-shadow: none; }
.chip[data-off] .nm { text-decoration: line-through; text-decoration-thickness: 1px; }
.chip[data-off] .pv { color: var(--fg-4); }
.chip[data-missing] { opacity: .45; }
.chip[data-dragging] { opacity: .3; transform: scale(.96); }
.tier-notes { margin-top: 4px; }
.tier-notes textarea { width: 100%; min-height: 96px; resize: none; padding: 12px 14px; border: 0; border-radius: 18px; outline: none; background: color-mix(in srgb, var(--ink) 4%, transparent); color: var(--ink); font: 400 13px/1.6 var(--f-sans); scrollbar-width: none; transition: background 300ms var(--m-ease); }
.tier-notes textarea::-webkit-scrollbar { display: none; width: 0; height: 0; }
.tier-notes textarea:focus { background: color-mix(in srgb, var(--ink) 6%, transparent); }

/* ---------- the provider catalogue (built from app/providers.cjs) ---------- */
.prov-search { padding: 4px 6px 6px; }
.prov-search[hidden] { display: none; }
.prov-search input {
  width: 100%; height: 30px; padding: 0 10px; border: 0; outline: none;
  border-radius: 10px; background: color-mix(in srgb, var(--ink) 4%, transparent); color: var(--ink);
  font: 400 12.5px var(--f-sans); transition: background 160ms;
}
.prov-search input::placeholder { color: var(--fg-3); }
.prov-search input:focus-visible { outline: none; background: color-mix(in srgb, var(--ink) 8%, transparent); }
.prov-list { max-height: 264px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; }
.prov-list[data-fade] { -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 30px), transparent); mask-image: linear-gradient(to bottom, #000 calc(100% - 30px), transparent); }
.prov-list::-webkit-scrollbar { width: 0; height: 0; }
.prov[hidden] { display: none !important; }
.prov-none { padding: 10px 14px; color: var(--fg-3); font: 400 12.5px var(--f-sans); }

"#;

pub const MDVIEW_CSS: &str = r#"
/* ============================================================================
   A Markdown file in its own window (mdview.js).

   Laid out like the note window: the bar sits on the app's background, the file on a card in the pane colour with the same
   rounded corner, nothing drawn between them. The text is the chat's own Markdown (the .md-* styles of styles.css), set a
   little larger for reading a whole file.
   ============================================================================ */

.mv-page { margin: 0; overflow: hidden; background: var(--bg); }
.mv {
  position: fixed; inset: 0; display: grid; grid-template-rows: 40px minmax(0, 1fr); overflow: hidden;
  background: var(--bg); color: var(--ink); font: 400 14px/1.4 var(--f-sans);
}

.mv-bar { display: flex; align-items: center; gap: 2px; padding-left: 18px; user-select: none; cursor: default; -webkit-app-region: drag; }
.mv-bar button { -webkit-app-region: no-drag; }
.mv-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: var(--fg-2); }
.mv-spacer { flex: 1; }
.mv-icon {
  display: grid; place-items: center; width: 30px; height: 30px; margin-right: 4px; border-radius: 15px; color: var(--fg-3);
  transition: background 240ms cubic-bezier(0.22, 1, 0.36, 1), color 200ms ease, transform 160ms var(--ease-out);
}
.mv-icon:hover, .mv-icon:focus-visible { background: var(--bg-hover); color: var(--ink); }
.mv-icon:active { transform: scale(.92); }

.mv-card { min-height: 0; margin: 0 8px 8px; border-radius: 14px; background: var(--pane); overflow: auto; outline: none; }
.mv[data-max] .mv-card { margin: 0; border-radius: 0; }
.mv-doc { box-sizing: border-box; max-width: 740px; margin: 0 auto; padding: 30px 32px 64px; font-size: 15px; line-height: 1.65; color: var(--ink); }
.mv-doc[data-state="error"] { color: var(--fg-3); }

.mv-doc .md-p { margin: 0 0 14px; }
.mv-doc .md-h { line-height: 1.25; margin: 26px 0 10px; }
.mv-doc .md-h:first-child { margin-top: 0; }
.mv-doc .md-h1 { font-size: 28px; }
.mv-doc .md-h2 { font-size: 22px; }
.mv-doc .md-h3 { font-size: 18px; }
.mv-doc .md-h4, .mv-doc .md-h5, .mv-doc .md-h6 { font-size: 15px; }
.mv-doc .md-list { margin: 0 0 14px; }
.mv-doc .md-li { margin: 3px 0; }
.mv-doc .md-q { margin: 0 0 14px; }
.mv-doc .md-code, .mv-doc .md-table-wrap { margin: 0 0 16px; }

"#;

pub const NEWTAB_CSS: &str = r#"

  @font-face { font-family: "DM Sans"; src: url("fonts/DMSans-Variable.woff2") format("woff2"); font-weight: 100 1000; }
  @font-face { font-family: "IBM Plex Mono"; src: url("fonts/IBMPlexMono-400.woff2") format("woff2"); font-weight: 400; }
  :root {
    --bg: #101010; --tint: rgba(244, 244, 244, 0.045); --tint-h: rgba(244, 244, 244, 0.08);
    --ink: #f4f4f4; --fg-2: #a6a6a6; --fg-3: #707070; --dotgrid: #181818;
    --font: "DM Sans", "Segoe UI", system-ui, -apple-system, sans-serif;
    --mono: "IBM Plex Mono", "Cascadia Mono", Consolas, monospace;
    --ease: cubic-bezier(0.22, 1, 0.36, 1);
    color-scheme: dark;
  }
  @media (prefers-color-scheme: light) {
    :root:not([data-theme="dark"]) {
      --bg: #f4f4f4; --tint: rgba(10, 10, 10, 0.045); --tint-h: rgba(10, 10, 10, 0.08);
      --ink: #0a0a0a; --fg-2: #4d4d4d; --fg-3: #8a8a8a; --dotgrid: #e4e4e4;
      color-scheme: light;
    }
  }
  :root[data-theme="light"] {
    --bg: #f4f4f4; --tint: rgba(10, 10, 10, 0.045); --tint-h: rgba(10, 10, 10, 0.08);
    --ink: #0a0a0a; --fg-2: #4d4d4d; --fg-3: #8a8a8a; --dotgrid: #e4e4e4;
    color-scheme: light;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; }
  body {
    display: grid; place-items: center; background: var(--bg); color: var(--ink);
    background-image: radial-gradient(var(--dotgrid) 1px, transparent 1px);
    background-size: 24px 24px;
    font: 400 14px/1.4 var(--font); -webkit-font-smoothing: antialiased; user-select: none;
  }
  @keyframes enter { from { opacity: 0; filter: blur(6px); transform: translateY(calc(-6% + 8px)); } }
  .wrap {
    width: min(460px, calc(100% - 48px));
    display: flex; flex-direction: column; align-items: center; gap: 18px;
    transform: translateY(-6%);
    animation: enter 420ms var(--ease) both;
  }
  .mark {
    width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center;
    background: var(--tint); color: var(--fg-2);
  }
  .title { font: 500 14.5px/1.2 var(--font); color: var(--fg-2); letter-spacing: -0.01em; }
  .search {
    width: 100%; height: 42px; display: flex; align-items: center; gap: 10px;
    padding: 0 8px 0 14px; border-radius: 21px; background: var(--tint);
    transition: background 180ms var(--ease);
  }
  .search:focus-within { background: var(--tint-h); }
  .search svg { flex: none; color: var(--fg-3); }
  .search input {
    flex: 1; min-width: 0; height: 100%; border: 0; outline: none; background: transparent;
    color: var(--ink); font: 400 13px/1 var(--font);
  }
  .search input::placeholder { color: var(--fg-3); }
  .go {
    flex: none; height: 28px; padding: 0 12px; border: 0; outline: none; border-radius: 14px;
    background: transparent; color: var(--fg-3); font: 500 12px/1 var(--font); cursor: pointer;
    transition: background 160ms var(--ease), color 160ms ease;
  }
  .go:hover { background: var(--tint-h); color: var(--ink); }
  .links { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; }
  .chip {
    display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px;
    border: 0; outline: none; border-radius: 14px; background: var(--tint); color: var(--fg-2);
    font: 400 12px/1 var(--font); text-decoration: none; cursor: pointer;
    transition: background 160ms var(--ease), color 160ms ease, transform 120ms ease;
  }
  .chip:hover { background: var(--tint-h); color: var(--ink); }
  .chip:active { transform: scale(0.97); }

"#;

pub const TRADER_STUDIO_CSS: &str = r#"
/* ---------- Trader Studio: Clean Empty Template Layout ---------- */
.app[data-studio="trader"] .stage,
.app[data-studio="trader"] .chat,
.app[data-studio="trader"] .wm,
.app[data-studio="trader"] #btnAgents,
.app[data-studio="trader"] .files-scroll,
.app[data-studio="trader"] .chats-pane,
.app[data-studio="trader"] .ds-comp-board,
.app[data-studio="trader"] .ds-preview-pane,
.app[data-studio="trader"] .design-pane,
.app[data-studio="trader"] .brain-pane {
  display: none !important;
}

.app[data-studio="trader"] .main {
  grid-template-columns: var(--files-w) 1fr 0px;
}
.app[data-studio="trader"][data-files-collapsed="1"] .main {
  grid-template-columns: 0px 1fr 0px;
}
.app[data-studio="trader"] .bar-path {
  right: 0;
}

.app[data-studio="trader"] #btnDesign,
.app[data-studio="trader"] #btnBrain,
.app[data-studio="trader"] #btnIncognito,
.app[data-studio="trader"] #btnBrowser {
  opacity: 0.32;
  pointer-events: none;
  cursor: default;
}

.bar .side-btn:not(.bar-studio):disabled:hover,
.bar .side-btn:not(.bar-studio):disabled:focus-visible {
  background: none;
  color: var(--fg-3);
}
.bar .side-btn:not(.bar-studio):disabled:hover .lbl,
.bar .side-btn:not(.bar-studio):disabled:focus-visible .lbl {
  opacity: 0;
  transform: translateX(-50%) translateY(-4px) scale(0.96);
}

.trader-left-pane {
  position: relative;
  flex: 1;
  min-height: 0;
  display: none;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg);
}
.app[data-studio="trader"] .trader-left-pane {
  display: flex;
}
.files-body[data-plugins] .trader-left-pane {
  opacity: 0;
  pointer-events: none;
  visibility: hidden;
}

.trader-mid-pane {
  grid-column: 2;
  grid-row: 1;
  position: relative;
  z-index: 2;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-top-left-radius: 14px;
  border-top-right-radius: 14px;
  background: var(--pane);
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition: opacity 160ms ease, visibility 0s linear 160ms;
}
.app[data-studio="trader"] .trader-mid-pane {
  grid-column: 2 / -1;
  border-top-right-radius: 0;
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transition: opacity 200ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s;
}
"#;

pub const SKILLCREATOR_STUDIO_CSS: &str = r#"
/* ---------- Skillcreator Studio ---------- */
.app[data-studio="skillcreator"] .stage,
.app[data-studio="skillcreator"] .wm,
.app[data-studio="skillcreator"] #btnAgents,
.app[data-studio="skillcreator"] .files-scroll,
.app[data-studio="skillcreator"] .chats-pane,
.app[data-studio="skillcreator"] .ds-comp-board,
.app[data-studio="skillcreator"] .ds-preview-pane,
.app[data-studio="skillcreator"] .design-pane,
.app[data-studio="skillcreator"] .brain-pane,
.app[data-studio="skillcreator"] .trader-left-pane,
.app[data-studio="skillcreator"] .trader-mid-pane {
  display: none !important;
}

.app[data-studio="skillcreator"] #btnDesign,
.app[data-studio="skillcreator"] #btnBrain,
.app[data-studio="skillcreator"] #btnIncognito,
.app[data-studio="skillcreator"] #btnBrowser {
  opacity: 0.32;
  pointer-events: none;
  cursor: default;
}

.app[data-studio="skillcreator"] .files-foot {
  justify-content: center;
  padding: 10px 12px 12px;
}
.app[data-studio="skillcreator"] .foot-btns {
  gap: 8px;
}

.sc-left-pane,
.sc-mid-pane {
  --sc-custom: #c084fc;
  --sc-custom-strong: #e9d5ff;
  --sc-custom-accent: #a855f7;
  --sc-custom-bg: rgba(168, 85, 247, 0.14);
  --sc-custom-bg-h: rgba(168, 85, 247, 0.24);
}
[data-theme="light"] .sc-left-pane,
[data-theme="light"] .sc-mid-pane {
  --sc-custom: #7e22ce;
  --sc-custom-strong: #581c87;
  --sc-custom-accent: #9333ea;
  --sc-custom-bg: rgba(147, 51, 234, 0.11);
  --sc-custom-bg-h: rgba(147, 51, 234, 0.20);
}

.sc-left-pane {
  position: relative;
  flex: 1;
  min-height: 0;
  display: none;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg);
}
.app[data-studio="skillcreator"] .sc-left-pane { display: flex; }
.files-body[data-plugins] .sc-left-pane { opacity: 0; pointer-events: none; visibility: hidden; }

.sc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 10px 10px 8px;
}
.sc-title-wrap { display: flex; align-items: center; gap: 6px; min-width: 0; }
.sc-title { font-size: 12px; font-weight: 600; color: var(--fg); letter-spacing: -0.01em; }
.sc-count {
  font-size: 10px;
  color: var(--fg-3);
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--tint);
}
.sc-head-acts { display: flex; align-items: center; gap: 5px; }
.sc-pill-btn {
  padding: 4px 10px;
  border-radius: 999px;
  border: none;
  outline: none;
  background: var(--tint);
  color: var(--fg);
  font-size: 10.5px;
  font-weight: 500;
  cursor: pointer;
}
.sc-pill-btn:hover { background: var(--tint-h); }
.sc-pill-btn[data-active="true"],
.sc-pill-accent { background: var(--fg); color: var(--bg); }

.sc-inline-bar {
  display: flex;
  gap: 5px;
  padding: 0 10px 8px;
}
.sc-inline-bar input {
  flex: 1;
  min-width: 0;
  padding: 6px 11px;
  border-radius: 12px;
  border: none;
  outline: none;
  background: var(--pane);
  color: var(--fg);
  font-size: 11px;
}

.sc-left-status {
  margin: 0 10px 6px;
  padding: 5px 10px;
  border-radius: 10px;
  font-size: 10.5px;
  background: var(--tint);
  color: var(--fg-3);
}
.sc-left-status[data-err="true"] { color: #f87171; background: rgba(239, 68, 68, 0.12); }
.sc-left-status[data-ok="true"] { color: #34d399; background: rgba(52, 211, 153, 0.12); }

.sc-search-wrap { padding: 0 10px 6px; }
.sc-search {
  width: 100%;
  box-sizing: border-box;
  padding: 7px 11px;
  border-radius: 12px;
  border: none;
  outline: none;
  background: var(--pane);
  color: var(--fg);
  font-size: 11.5px;
}

.sc-filters {
  display: flex;
  gap: 4px;
  padding: 0 10px 8px;
}
.sc-filter {
  padding: 4px 10px;
  border-radius: 999px;
  border: none;
  outline: none;
  background: transparent;
  color: var(--fg-3);
  font-size: 10.5px;
  cursor: pointer;
}
.sc-filter:hover { color: var(--fg); background: var(--tint); }
.sc-filter[data-active="true"] { color: var(--fg); background: var(--tint-h); }
.sc-filter[data-filter="custom"] { color: var(--sc-custom); }
.sc-filter[data-filter="custom"]:hover { background: var(--sc-custom-bg); color: var(--sc-custom-strong); }
.sc-filter[data-filter="custom"][data-active="true"] { color: var(--sc-custom-strong); background: var(--sc-custom-bg-h); }

.sc-tree {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
  padding: 2px 8px 16px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.sc-tree::-webkit-scrollbar,
.sc-doc-scroll::-webkit-scrollbar,
.sc-raw-code::-webkit-scrollbar {
  display: none;
  width: 0;
  height: 0;
}

.sc-group { display: flex; flex-direction: column; gap: 2px; }
.sc-group-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 9px;
  border-radius: 10px;
  border: none;
  outline: none;
  background: transparent;
  color: var(--fg);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  user-select: none;
}
.sc-group-row:hover { background: var(--tint); }
.sc-group-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sc-group-body { display: flex; flex-direction: column; gap: 2px; padding-left: 10px; }

.sc-sub { display: flex; flex-direction: column; gap: 1px; }
.sc-sub-row {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 5px 9px;
  border-radius: 10px;
  border: none;
  outline: none;
  background: transparent;
  color: var(--fg-2, var(--fg));
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  user-select: none;
}
.sc-sub-row:hover { background: var(--tint); }
.sc-sub-row[data-selected="true"] { background: var(--tint-h); color: var(--fg); }
.sc-sub-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sc-sub-cnt {
  font-size: 9.5px;
  color: var(--fg-3);
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--tint);
}
.sc-sub-files { display: flex; flex-direction: column; gap: 1px; padding-left: 12px; }

.sc-chev {
  flex: none;
  color: var(--fg-3);
  opacity: 0.7;
  transition: transform 150ms cubic-bezier(0.22, 1, 0.36, 1), opacity 120ms ease;
}
.sc-group-row[data-open="true"] .sc-chev,
.sc-sub-row[data-open="true"] .sc-chev {
  transform: rotate(90deg);
  opacity: 1;
}
.sc-ico {
  flex: none;
  color: var(--fg-3);
  opacity: 0.85;
}
.sc-group-row:hover .sc-ico,
.sc-sub-row:hover .sc-ico,
.sc-file-row:hover .sc-ico,
.sc-file-row[data-selected="true"] .sc-ico {
  color: var(--fg);
  opacity: 1;
}
.sc-file-row[data-kind="script"] .sc-ico-file { color: #f59e0b; }
.sc-file-row[data-kind="reference"] .sc-ico-file { color: #a78bfa; }
.sc-file-row[data-kind="asset"] .sc-ico-file { color: #34d399; }
.sc-file-row {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 9px;
  border-radius: 10px;
  border: none;
  outline: none;
  background: transparent;
  color: var(--fg-2, var(--fg-3));
  font-size: 11px;
  cursor: pointer;
  user-select: none;
}
.sc-file-row:hover { background: var(--tint); color: var(--fg); }
.sc-file-row[data-selected="true"] { background: var(--tint-h); color: var(--fg); font-weight: 500; }
.sc-file-row[data-custom="true"],
.sc-sub-row[data-custom="true"] {
  color: var(--sc-custom);
}
.sc-file-row[data-custom="true"] .sc-ico,
.sc-sub-row[data-custom="true"] .sc-ico {
  color: var(--sc-custom-accent);
  opacity: 1;
}
.sc-file-row[data-custom="true"]:hover,
.sc-sub-row[data-custom="true"]:hover {
  background: var(--sc-custom-bg);
  color: var(--sc-custom-strong);
}
.sc-file-row[data-custom="true"][data-selected="true"],
.sc-sub-row[data-custom="true"][data-selected="true"] {
  background: var(--sc-custom-bg-h);
  color: var(--sc-custom-strong);
  box-shadow: inset 2px 0 0 var(--sc-custom-accent);
}
.sc-file-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sc-row-acts { display: flex; align-items: center; gap: 2px; opacity: 0; flex: none; }
.sc-file-row:hover .sc-row-acts,
.sc-file-row[data-selected="true"] .sc-row-acts,
.sc-sub-row:hover .sc-row-acts,
.sc-sub-row[data-selected="true"] .sc-row-acts { opacity: 1; }
.sc-mini-act {
  width: 18px;
  height: 18px;
  border-radius: 999px;
  border: none;
  outline: none;
  background: transparent;
  color: var(--fg-3);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.sc-mini-act:hover { background: var(--pane); color: var(--fg); }
.sc-mini-del:hover { color: #f87171; }
.sc-empty { padding: 18px 10px; font-size: 11px; color: var(--fg-3); text-align: center; }

/* ---------- Middle Pane: Top Rounded Tabs + Live Rich Markdown ---------- */
.sc-mid-pane {
  grid-column: 2;
  grid-row: 1;
  position: relative;
  z-index: 2;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-top-left-radius: 16px;
  border-top-right-radius: 16px;
  background: var(--pane);
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition: opacity 160ms ease, visibility 0s linear 160ms;
}
.app[data-studio="skillcreator"] .sc-mid-pane {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transition: opacity 200ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s;
}

.sc-tabs {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 8px 10px 6px;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
  flex: none;
  background: transparent;
}
.sc-tabs:hover { scrollbar-color: var(--tint-h) transparent; }
.sc-tabs::-webkit-scrollbar { height: 4px; }
.sc-tabs::-webkit-scrollbar-track { background: transparent; }
.sc-tabs::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.sc-tabs:hover::-webkit-scrollbar-thumb { background: var(--tint-h); }
.sc-tab {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  padding: 6px 10px 6px 12px;
  border-radius: 12px;
  border: none;
  outline: none;
  background: var(--tint);
  color: var(--fg-3);
  font-size: 11.5px;
  cursor: pointer;
  white-space: nowrap;
  user-select: none;
  transition: background 120ms ease, color 120ms ease;
}
.sc-tab:hover { background: var(--tint-h); color: var(--fg); }
.sc-tab[data-active="true"] {
  background: var(--bg);
  color: var(--fg);
  font-weight: 550;
}
.sc-tab[data-custom="true"] {
  background: var(--sc-custom-bg);
  color: var(--sc-custom);
}
.sc-tab[data-custom="true"]:hover {
  background: var(--sc-custom-bg-h);
  color: var(--sc-custom-strong);
}
.sc-tab[data-custom="true"][data-active="true"] {
  background: var(--sc-custom-bg-h);
  color: var(--sc-custom-strong);
  box-shadow: inset 0 -2px 0 var(--sc-custom-accent);
}
.sc-tab-custom-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--sc-custom-accent);
  flex: none;
}
.sc-tab-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #f59e0b;
  flex: none;
}
.sc-tab-label { max-width: 180px; overflow: hidden; text-overflow: ellipsis; }
.sc-tab-close {
  width: 16px;
  height: 16px;
  border-radius: 999px;
  border: none;
  outline: none;
  background: transparent;
  color: var(--fg-3);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: 0.55;
}
.sc-tab-close:hover { background: var(--tint-h); color: var(--fg); opacity: 1; }

.sc-doc-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 0 4px;
}
.sc-doc-badges { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
.sc-custom-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  background: var(--sc-custom-bg-h);
  color: var(--sc-custom-strong);
}
.sc-doc-del-btn {
  padding: 4px 10px;
  border-radius: 999px;
  border: none;
  outline: none;
  background: rgba(239, 68, 68, 0.12);
  color: #f87171;
  font-size: 10.5px;
  font-weight: 550;
  cursor: pointer;
  flex: none;
}
.sc-doc-del-btn:hover { background: rgba(239, 68, 68, 0.24); color: #fca5a5; }

.sc-confirm-backdrop {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(6px);
}
.sc-confirm-card {
  width: min(380px, calc(100vw - 32px));
  padding: 18px 20px;
  border-radius: 16px;
  background: var(--pane);
  color: var(--fg);
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.45);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.sc-confirm-title { font-size: 14px; font-weight: 650; color: var(--fg); }
.sc-confirm-msg { font-size: 12px; line-height: 1.5; color: var(--fg-2, var(--fg-3)); }
.sc-confirm-name { color: var(--sc-custom); font-weight: 600; }
.sc-confirm-acts { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }
.sc-confirm-btn {
  padding: 6px 14px;
  border-radius: 10px;
  border: none;
  outline: none;
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
  background: var(--tint);
  color: var(--fg);
}
.sc-confirm-btn:hover { background: var(--tint-h); }
.sc-confirm-btn-danger { background: #dc2626; color: #fff; }
.sc-confirm-btn-danger:hover { background: #ef4444; }

.sc-doc-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
  padding: 8px 28px 40px;
}
.sc-doc-inner {
  max-width: 780px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.sc-empty-mid {
  margin-top: 64px;
  text-align: center;
  font-size: 12px;
  color: var(--fg-3);
}

.sc-fm-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border-radius: 14px;
  background: var(--bg);
}
.sc-fm-title {
  width: 100%;
  box-sizing: border-box;
  border: none;
  outline: none;
  background: transparent;
  color: var(--fg);
  font-size: 19px;
  font-weight: 650;
  letter-spacing: -0.02em;
  padding: 0;
}
.sc-fm-use {
  width: 100%;
  box-sizing: border-box;
  border: none;
  outline: none;
  background: transparent;
  color: var(--fg-2, var(--fg-3));
  font-size: 12.5px;
  line-height: 1.45;
  padding: 0;
}
.sc-fm-meta-row {
  display: flex;
  gap: 8px;
  margin-top: 2px;
}
.sc-fm-chip-in {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: var(--tint);
  color: var(--fg-3);
  border-radius: 10px;
  padding: 5px 10px;
  font-size: 11px;
}
.sc-fm-chip-in:focus { color: var(--fg); background: var(--tint-h); }

.sc-live-editor {
  min-height: 420px;
  border: none;
  outline: none;
  font-size: 13.5px;
  line-height: 1.7;
  color: var(--fg);
  padding: 4px 2px;
  word-break: break-word;
}
.sc-live-editor h1 { font-size: 20px; font-weight: 650; margin: 18px 0 8px; letter-spacing: -0.02em; }
.sc-live-editor h2 { font-size: 15.5px; font-weight: 620; margin: 16px 0 6px; letter-spacing: -0.01em; }
.sc-live-editor h3 { font-size: 13.5px; font-weight: 600; margin: 12px 0 4px; }
.sc-live-editor p { margin: 7px 0; }
.sc-live-editor ul, .sc-live-editor ol { margin: 7px 0; padding-left: 22px; }
.sc-live-editor li { margin: 3px 0; }
.sc-live-editor strong { font-weight: 650; color: var(--fg); }
.sc-live-editor em { font-style: italic; }
.sc-live-editor del { opacity: 0.65; }
.sc-live-editor blockquote {
  margin: 10px 0;
  padding: 8px 14px;
  border-radius: 12px;
  background: var(--bg);
  color: var(--fg-2, var(--fg-3));
}
.sc-live-editor code {
  font-family: var(--mono, monospace);
  font-size: 11.5px;
  padding: 2px 6px;
  border-radius: 7px;
  background: var(--tint);
}
.sc-live-editor pre {
  margin: 10px 0;
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--bg);
  overflow-x: auto;
}
.sc-live-editor pre code { background: transparent; padding: 0; font-size: 11.5px; }

.sc-raw-code {
  width: 100%;
  min-height: 520px;
  height: 100%;
  box-sizing: border-box;
  border: none;
  outline: none;
  resize: none;
  overflow-y: auto;
  scrollbar-width: none;
  background: transparent;
  color: var(--fg);
  font-family: var(--mono, monospace);
  font-size: 12px;
  line-height: 1.6;
}
"#;

pub const MASKOT_CSS: &str = r#"
html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: transparent !important;
  user-select: none;
  -webkit-user-select: none;
}

.mk-root {
  position: relative;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.mk-orb-zone {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.mk-orb {
  position: absolute;
  top: 0;
  left: 0;
  width: 504px;
  height: 504px;
  transform-origin: 0 0;
  pointer-events: none;
}

.mk-orb canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}

.mk-chat {
  position: absolute;
  top: 0;
  left: 50%;
  width: 296px;
  max-width: calc(100vw - 24px);
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px 8px;
  border: none;
  outline: none;
  border-radius: 18px;
  background: rgba(7, 7, 9, 0.90);
  backdrop-filter: blur(20px) saturate(1.1);
  -webkit-backdrop-filter: blur(20px) saturate(1.1);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.52);
  pointer-events: auto;
  will-change: transform, opacity;
  transition: opacity 240ms cubic-bezier(0.22, 1, 0.36, 1);
  z-index: 3;
}

[data-theme="light"] .mk-chat {
  background: rgba(245, 245, 247, 0.92);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.16);
}

.mk-root[data-docking="1"] .mk-chat {
  opacity: 0;
  pointer-events: none;
}

.mk-log {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 180px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
  padding: 6px 6px 4px;
  user-select: text;
  -webkit-user-select: text;
}
.mk-log::-webkit-scrollbar { display: none; width: 0; height: 0; }
.mk-chat[data-empty="1"] .mk-log { display: none; }

.mk-msg {
  font: 400 12.5px/1.45 var(--f-sans, "DM Sans", "Segoe UI", sans-serif);
  color: var(--ink, #f4f4f4);
  word-wrap: break-word;
  overflow-wrap: anywhere;
}
.mk-msg.user {
  align-self: flex-end;
  max-width: 88%;
  padding: 6px 10px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.08);
  color: var(--ink, #f4f4f4);
}
[data-theme="light"] .mk-msg.user {
  background: rgba(0, 0, 0, 0.06);
}
.mk-msg.zen {
  align-self: flex-start;
  max-width: 100%;
  padding: 2px 4px;
  color: var(--ink, #f4f4f4);
}
.mk-msg.zen .md p { margin: 0 0 6px; }
.mk-msg.zen .md p:last-child { margin-bottom: 0; }
.mk-msg.zen .md pre {
  margin: 6px 0;
  padding: 7px 9px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.06);
  overflow-x: auto;
  scrollbar-width: none;
  font-size: 11px;
}
.mk-msg.zen .md pre::-webkit-scrollbar { display: none; }
.mk-msg.zen .md code {
  font-family: var(--mono, monospace);
  font-size: 11.5px;
}
.mk-msg.step {
  font-size: 11.5px;
  color: var(--fg-3, #888);
  padding: 0 4px;
}
.mk-msg.err {
  color: #f87171;
  font-size: 12px;
  padding: 2px 4px;
}

.mk-bar {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 2px 2px 2px 8px;
  border: none;
  outline: none;
  background: transparent;
}

.mk-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 28px;
  border: none;
  outline: none;
  box-shadow: none;
  background: transparent;
  color: var(--ink, #f4f4f4);
  font: 400 12.5px/1.2 var(--f-sans, "DM Sans", "Segoe UI", sans-serif);
}
.mk-input:focus {
  border: none;
  outline: none;
  box-shadow: none;
}
.mk-input::placeholder {
  color: rgba(255, 255, 255, 0.36);
}
[data-theme="light"] .mk-input::placeholder {
  color: rgba(0, 0, 0, 0.38);
}

.mk-icon-btn,
.mk-send {
  flex: 0 0 auto;
  width: 26px;
  height: 26px;
  border: none;
  outline: none;
  border-radius: 999px;
  display: grid;
  place-items: center;
  cursor: pointer;
  background: transparent;
  color: var(--fg-3, #888);
  transition: background 140ms ease, color 140ms ease, transform 120ms ease;
}
.mk-icon-btn:hover {
  background: rgba(255, 255, 255, 0.08);
  color: var(--ink, #f4f4f4);
}
[data-theme="light"] .mk-icon-btn:hover {
  background: rgba(0, 0, 0, 0.07);
}
.mk-send {
  background: var(--ink, #f4f4f4);
  color: #08080a;
}
.mk-send:hover {
  opacity: 0.9;
}
.mk-send:active {
  transform: scale(0.94);
}
.mk-send[data-busy="1"] {
  background: rgba(255, 255, 255, 0.14);
  color: var(--ink, #f4f4f4);
}
"#;

pub const CONTENT_STUDIO_CSS: &str = r#"
/* ---------- Content Studio: Clean Empty Template Layout ---------- */
.app[data-studio="content"] .stage,
.app[data-studio="content"] .wm,
.app[data-studio="content"] #gitCtl,
.app[data-studio="content"] #btnAgents,
.app[data-studio="content"] .files-scroll,
.app[data-studio="content"] .chats-pane,
.app[data-studio="content"] .ds-comp-board,
.app[data-studio="content"] .ds-preview-pane,
.app[data-studio="content"] .design-pane,
.app[data-studio="content"] .brain-pane,
.app[data-studio="content"] .trader-left-pane,
.app[data-studio="content"] .trader-mid-pane,
.app[data-studio="content"] .sc-left-pane,
.app[data-studio="content"] .sc-mid-pane {
  display: none !important;
}

.app[data-studio="content"] #btnDesign,
.app[data-studio="content"] #btnBrain,
.app[data-studio="content"] #btnDocs,
.app[data-studio="content"] #btnManager,
.app[data-studio="content"] #btnIncognito,
.app[data-studio="content"] #btnBrowser {
  opacity: 0.32;
  pointer-events: none;
  cursor: default;
}

.app[data-studio="content"] .files-foot {
  justify-content: center;
  padding: 10px 12px 12px;
}

.content-left-pane {
  position: relative;
  flex: 1;
  min-height: 0;
  display: none;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg);
}
.app[data-studio="content"] .content-left-pane {
  display: flex;
}
.files-body[data-plugins] .content-left-pane {
  opacity: 0;
  pointer-events: none;
  visibility: hidden;
}

.content-left-head {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  padding: 10px 10px 8px;
}
.content-new-proj {
  width: 100%;
  height: 32px;
  padding: 0 12px;
  border: 0;
  outline: none;
  border-radius: 10px;
  background: var(--bg-raise);
  color: var(--ink);
  font: 500 12px/1 var(--f-sans);
  letter-spacing: -0.01em;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;
  transition: background 140ms ease, transform 120ms ease;
}
.content-new-proj:hover,
.content-new-proj:focus-visible {
  background: var(--bg-hover);
}
.content-new-proj:active {
  transform: scale(0.98);
}

.content-proj-sec {
  flex: 0 1 auto;
  min-height: 0;
  max-height: clamp(120px, 34%, 250px);
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0 10px 6px;
}

.content-proj-search-wrap {
  flex: none;
  height: 28px;
  padding: 0 9px;
  border-radius: 9px;
  background: var(--pane);
  display: flex;
  align-items: center;
  gap: 6px;
  transition: background 140ms ease;
}
.content-proj-search-wrap:focus-within {
  background: var(--bg-raise);
}
.content-proj-search-ico {
  flex: none;
  color: var(--fg-3);
}
.content-proj-search {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--ink);
  font: 400 11.5px/1 var(--f-sans);
}
.content-proj-search::placeholder {
  color: var(--fg-3);
}
.content-proj-search::-webkit-search-cancel-button {
  -webkit-appearance: none;
}

.content-proj-scroll-wrap {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.content-proj-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 2px 0 24px;
  scrollbar-width: none;
}
.content-proj-list::-webkit-scrollbar {
  display: none;
}
.content-proj-scroll-wrap[data-fade-bottom="1"] .content-proj-list {
  -webkit-mask-image: linear-gradient(to bottom, #000 0, #000 calc(100% - 34px), transparent 100%);
  mask-image: linear-gradient(to bottom, #000 0, #000 calc(100% - 34px), transparent 100%);
}

.content-proj-fade {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 36px;
  pointer-events: none;
  opacity: 0;
  transition: opacity 160ms ease;
  background: linear-gradient(
    to bottom,
    transparent 0%,
    color-mix(in srgb, var(--bg) 72%, transparent) 55%,
    var(--bg) 100%
  );
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  -webkit-mask-image: linear-gradient(to bottom, transparent 0%, #000 65%, #000 100%);
  mask-image: linear-gradient(to bottom, transparent 0%, #000 65%, #000 100%);
}
.content-proj-scroll-wrap[data-fade-bottom="1"] .content-proj-fade {
  opacity: 1;
}

.content-proj-row {
  position: relative;
  flex: none;
  height: 30px;
  padding: 0 8px;
  border: 0;
  outline: none;
  border-radius: 8px;
  background: transparent;
  color: var(--fg-2);
  font: 400 12px/1 var(--f-sans);
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  text-align: left;
  transition: background 130ms ease, color 130ms ease;
}
.content-proj-row:hover {
  background: var(--bg-hover);
  color: var(--ink);
}
.content-proj-row[aria-selected="true"] {
  background: var(--surface);
  color: var(--ink);
  font-weight: 500;
}
.content-proj-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ink);
  box-shadow: 0 0 6px color-mix(in srgb, var(--ink) 55%, transparent);
  animation: content-dot-pulse 1.5s ease-in-out infinite;
}
@keyframes content-dot-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.42; transform: scale(0.82); }
}
.content-proj-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.content-proj-rename {
  flex: 1;
  min-width: 0;
  height: 22px;
  padding: 0 5px;
  border: 0;
  outline: none;
  border-radius: 5px;
  background: var(--pane);
  color: var(--ink);
  font: 500 12px/1 var(--f-sans);
}
.content-proj-del {
  flex: none;
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  border: 0;
  outline: none;
  border-radius: 5px;
  background: transparent;
  color: var(--fg-3);
  font: 500 10px/1 var(--f-sans);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  opacity: 0;
  cursor: pointer;
  transition: opacity 120ms ease, background 120ms ease, color 120ms ease;
}
.content-proj-row:hover .content-proj-del,
.content-proj-row:focus-within .content-proj-del,
.content-proj-del[data-armed="1"] {
  opacity: 1;
}
.content-proj-del:hover {
  background: var(--bg-raise);
  color: var(--ink);
}
.content-proj-del[data-armed="1"] {
  background: rgba(248, 113, 113, 0.18);
  color: #f87171;
}
.content-proj-del[data-armed="1"]:hover {
  background: rgba(248, 113, 113, 0.30);
  color: #fca5a5;
}
[data-theme="light"] .content-proj-del[data-armed="1"] {
  background: rgba(220, 38, 38, 0.12);
  color: #dc2626;
}
[data-theme="light"] .content-proj-del[data-armed="1"]:hover {
  background: rgba(220, 38, 38, 0.22);
  color: #b91c1c;
}

.content-proj-chats {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin: 1px 0 4px 10px;
  padding-left: 10px;
}
.content-proj-chats::before {
  content: "";
  position: absolute;
  top: 4px;
  bottom: 4px;
  left: 0;
  width: 1px;
  background: var(--line, rgba(255, 255, 255, 0.08));
}
.content-chat-row {
  position: relative;
  height: 25px;
  padding: 0 7px;
  border-radius: 7px;
  color: var(--fg-3);
  font: 400 11px/1 var(--f-sans);
  display: flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  transition: background 120ms ease, color 120ms ease;
}
.content-chat-row:hover {
  background: var(--bg-hover);
  color: var(--fg-2);
}
.content-chat-row[aria-selected="true"] {
  background: var(--bg-raise);
  color: var(--ink);
  font-weight: 500;
}
.content-chat-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.content-chat-del {
  flex: none;
  width: 16px;
  height: 16px;
  border: 0;
  outline: none;
  border-radius: 4px;
  background: transparent;
  color: var(--fg-3);
  display: inline-grid;
  place-items: center;
  opacity: 0;
  cursor: pointer;
}
.content-chat-row:hover .content-chat-del {
  opacity: 1;
}
.content-chat-del:hover {
  background: var(--surface);
  color: var(--ink);
}

.content-ctx-menu {
  position: fixed;
  z-index: 90;
  min-width: 132px;
  padding: 4px;
  border-radius: 10px;
  background: var(--pane);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.36);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.content-ctx-item {
  height: 28px;
  padding: 0 10px;
  border: 0;
  outline: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ink);
  font: 400 12px/1 var(--f-sans);
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  text-align: left;
  transition: background 120ms ease;
}
.content-ctx-item:hover,
.content-ctx-item:focus-visible {
  background: var(--bg-hover);
}
.content-ctx-item[data-danger="1"] {
  color: #f87171;
}
[data-theme="light"] .content-ctx-item[data-danger="1"] {
  color: #dc2626;
}

.content-tools-sec {
  flex: 1 1 0%;
  min-height: 126px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 6px;
  padding: 8px 10px;
}
.content-tool-btn {
  width: 100%;
  height: 36px;
  padding: 0 10px;
  border: 0;
  outline: none;
  border-radius: 10px;
  background: var(--pane);
  color: var(--fg-2);
  font: 500 12px/1 var(--f-sans);
  letter-spacing: -0.01em;
  display: flex;
  align-items: center;
  gap: 9px;
  cursor: pointer;
  text-align: left;
  transition: background 140ms ease, color 140ms ease, transform 110ms ease;
}
.content-tool-btn:hover,
.content-tool-btn:focus-visible {
  background: var(--bg-hover);
  color: var(--ink);
  outline: none;
}
.content-tool-btn[aria-pressed="true"] {
  background: var(--surface);
  color: var(--ink);
}
.content-tool-btn:active {
  transform: scale(0.985);
}
.content-tool-ico {
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--ink) 5%, transparent);
  color: var(--fg-2);
  display: inline-grid;
  place-items: center;
  transition: background 140ms ease, color 140ms ease;
}
.content-tool-btn:hover .content-tool-ico,
.content-tool-btn[aria-pressed="true"] .content-tool-ico {
  background: color-mix(in srgb, var(--ink) 10%, transparent);
  color: var(--ink);
}
.content-tool-lbl {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.content-att-sec {
  flex: none;
  height: clamp(128px, 20%, 168px);
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 4px 10px 8px;
  overflow: hidden;
}

.content-att-box {
  --att-bg: #040405;
  --att-bg-drag: #0b0b0d;
  position: relative;
  flex: 1 1 0%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 7px 8px;
  border: 0;
  outline: none;
  border-radius: 11px;
  background: var(--att-bg);
  overflow: hidden;
  transition: background 150ms ease;
}
[data-theme="light"] .content-att-box {
  --att-bg: #ececec;
  --att-bg-drag: #e2e2e2;
}
.content-att-box[data-drag="1"] {
  background: var(--att-bg-drag);
}

.content-att-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.content-att-acts {
  display: flex;
  align-items: center;
  gap: 4px;
}
.content-att-label {
  font: 500 11px/1 var(--f-sans);
  color: var(--fg-3);
  letter-spacing: 0.01em;
}
.content-att-add {
  flex: none;
  width: 22px;
  height: 22px;
  border: 0;
  outline: none;
  border-radius: 7px;
  background: var(--surface);
  color: var(--fg-2);
  display: inline-grid;
  place-items: center;
  cursor: pointer;
  transition: background 130ms ease, color 130ms ease, transform 110ms ease;
}
.content-att-add:hover,
.content-att-add:focus-visible {
  background: var(--bg-hover);
  color: var(--ink);
}
.content-att-add:active {
  transform: scale(0.94);
}

.content-att-scroll-wrap {
  position: relative;
  flex: 1 1 0%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.content-att-grid {
  flex: 1 1 0%;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 2px 0 22px;
  scrollbar-width: none;
}
.content-att-grid::-webkit-scrollbar {
  display: none;
}

.content-att-tiles {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  grid-auto-rows: 48px;
  align-content: start;
  gap: 4px;
  flex: none;
}
.content-att-ungrouped {
  min-height: 24px;
  border-radius: 8px;
  transition: background 130ms ease;
}
.content-att-ungrouped[data-drop="1"] {
  background: var(--bg-hover);
}

.content-att-grp {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 4px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--ink) 3%, transparent);
  transition: background 130ms ease;
}
.content-att-grp[data-drop="1"] {
  background: color-mix(in srgb, var(--ink) 8%, transparent);
}
.content-att-grp-head {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 4px;
  border-radius: 6px;
  cursor: pointer;
  color: var(--fg-2);
  font: 500 11px/1 var(--f-sans);
  user-select: none;
  transition: background 120ms ease, color 120ms ease;
}
.content-att-grp-head:hover {
  background: var(--bg-hover);
  color: var(--ink);
}
.content-att-grp-chev {
  flex: none;
  color: var(--fg-3);
  transition: transform 160ms var(--ease-out, ease);
}
.content-att-grp[data-collapsed="1"] .content-att-grp-chev {
  transform: rotate(-90deg);
}
.content-att-grp[data-collapsed="1"] .content-att-tiles {
  display: none;
}
.content-att-grp-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.content-att-grp-rename {
  flex: 1;
  min-width: 0;
  height: 20px;
  padding: 0 5px;
  border: 0;
  outline: none;
  border-radius: 5px;
  background: var(--pane);
  color: var(--ink);
  font: 500 11px/1 var(--f-sans);
}
.content-att-grp-count {
  flex: none;
  font: 500 9.5px/1 var(--f-mono);
  color: var(--fg-3);
  font-variant-numeric: tabular-nums;
}
.content-att-grp-btn {
  flex: none;
  width: 17px;
  height: 17px;
  border: 0;
  outline: none;
  border-radius: 5px;
  background: transparent;
  color: var(--fg-3);
  display: inline-grid;
  place-items: center;
  opacity: 0;
  cursor: pointer;
  transition: opacity 120ms ease, background 120ms ease, color 120ms ease;
}
.content-att-grp-head:hover .content-att-grp-btn,
.content-att-grp-head:focus-within .content-att-grp-btn {
  opacity: 1;
}
.content-att-grp-btn:hover {
  background: var(--surface);
  color: var(--ink);
}
.content-att-fade-top,
.content-att-fade {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 3;
  pointer-events: none;
  opacity: 0;
  transition: opacity 160ms ease;
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}
.content-att-fade-top {
  top: 0;
  height: 20px;
  background: linear-gradient(
    to top,
    transparent 0%,
    color-mix(in srgb, var(--att-bg) 68%, transparent) 58%,
    var(--att-bg) 100%
  );
  -webkit-mask-image: linear-gradient(to top, transparent 0%, #000 58%, #000 100%);
  mask-image: linear-gradient(to top, transparent 0%, #000 58%, #000 100%);
}
.content-att-fade {
  bottom: 0;
  height: 28px;
  background: linear-gradient(
    to bottom,
    transparent 0%,
    color-mix(in srgb, var(--att-bg) 62%, transparent) 48%,
    var(--att-bg) 100%
  );
  -webkit-mask-image: linear-gradient(to bottom, transparent 0%, #000 52%, #000 100%);
  mask-image: linear-gradient(to bottom, transparent 0%, #000 52%, #000 100%);
}
.content-att-scroll-wrap[data-fade-top="1"] .content-att-fade-top {
  opacity: 1;
}
.content-att-scroll-wrap[data-fade-bottom="1"] .content-att-fade {
  opacity: 1;
}

.content-att-tile {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  border-radius: 7px;
  background: var(--pane);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  cursor: grab;
}
.content-att-tile:active {
  cursor: grabbing;
}
.content-att-img,
.content-att-vid {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  pointer-events: none;
}
.content-att-vid-badge {
  position: absolute;
  left: 4px;
  top: 4px;
  width: 15px;
  height: 15px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.62);
  color: #f4f4f4;
  display: inline-grid;
  place-items: center;
  pointer-events: none;
}
.content-att-doc {
  width: 100%;
  height: 100%;
  padding: 5px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: space-between;
  color: var(--fg-2);
}
.content-att-ext {
  padding: 1.5px 4px;
  border-radius: 4px;
  background: var(--bg-raise);
  color: var(--fg-3);
  font: 600 8px/1 var(--f-mono);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.content-att-doc-name {
  width: 100%;
  font: 400 9.5px/1.2 var(--f-sans);
  color: var(--ink);
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  word-break: break-word;
}
.content-att-cap {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 8px 4px 3px;
  background: linear-gradient(to top, rgba(0, 0, 0, 0.76), transparent);
  color: #f4f4f4;
  font: 400 9px/1.1 var(--f-sans);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: 0;
  pointer-events: none;
  transition: opacity 130ms ease;
}
.content-att-tile:hover .content-att-cap {
  opacity: 1;
}
.content-att-rm {
  position: absolute;
  top: 3px;
  right: 3px;
  width: 15px;
  height: 15px;
  border: 0;
  outline: none;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.65);
  color: #f4f4f4;
  display: inline-grid;
  place-items: center;
  opacity: 0;
  cursor: pointer;
  transition: opacity 120ms ease, background 120ms ease;
}
.content-att-tile:hover .content-att-rm,
.content-att-tile:focus-within .content-att-rm {
  opacity: 1;
}
.content-att-rm:hover {
  background: rgba(0, 0, 0, 0.85);
}

.content-mid-pane {
  grid-column: 2;
  grid-row: 1;
  position: relative;
  z-index: 2;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-top-left-radius: 14px;
  border-top-right-radius: 14px;
  background: var(--pane);
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition: opacity 160ms ease, visibility 0s linear 160ms;
}
.app[data-studio="content"] .content-mid-pane {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transition: opacity 200ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s;
}
"#;

pub fn for_page(page: &str) -> String {
    match page {
        "index" => format!("{BASE_CSS}\n{STYLES_CSS}\n{CHATS_SIDEBAR_CSS}\n{DESIGN_STUDIO_CSS}\n{TRADER_STUDIO_CSS}\n{SKILLCREATOR_STUDIO_CSS}\n{CONTENT_STUDIO_CSS}"),
        "settings" => format!("{BASE_CSS}\n{SETTINGS_CSS}"),
        "note" => format!("{BASE_CSS}\n{STYLES_CSS}\n{NOTE_WINDOW_CSS}"),
        "mdview" => format!("{BASE_CSS}\n{STYLES_CSS}\n{MDVIEW_CSS}"),
        "browser-newtab" => NEWTAB_CSS.to_string(),
        "maskot" => format!("{BASE_CSS}\n{MASKOT_CSS}"),
        _ => BASE_CSS.to_string(),
    }
}
