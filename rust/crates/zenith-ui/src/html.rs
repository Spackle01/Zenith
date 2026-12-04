//! Renderer HTML shell DOM fragments mounted synchronously via WASM.

pub const INDEX_BODY: &str = r#"
<div class="app">
  <header class="bar">
    <nav class="side-nav" aria-label="Workspace">
      <button type="button" class="side-btn" id="btnMaskot" aria-pressed="false" title="Maskot: off">
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4.8" width="11" height="8.4" rx="3.4"/><path d="M8 4.8V3.1M1.3 7.8v2.4M14.7 7.8v2.4"/><circle cx="8" cy="2.4" r="0.85" fill="currentColor" stroke="none"/><path d="M6.1 8.1v1.8M9.9 8.1v1.8" stroke-width="1.45"/></svg>
        <span class="lbl"><span>Maskot</span></span>
      </button>
      <button type="button" class="side-btn" id="btnArtifacts">
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="9" y="2" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="2" y="9" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="9" y="9" width="5" height="5" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>
        <span class="lbl"><span>Artifacts</span></span>
      </button>
      <button type="button" class="side-btn" id="btnPlugins" aria-pressed="false" aria-controls="pluginsPane">
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 1.5v3M10.5 1.5v3M3.5 4.5h9v3a4.5 4.5 0 0 1-9 0z M8 12v2.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <span class="lbl"><span>Plugins</span></span>
      </button>
      <button type="button" class="side-btn" id="btnDesign">
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><g transform="rotate(45 8 8)" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><rect x="6.65" y="0.4" width="2.7" height="7" rx="1.35" fill="none"/><rect x="5.6" y="7.4" width="4.8" height="2.3" rx="0.6" fill="none"/><path d="M5.9 9.7c-.2 2.1.6 3.9 2.1 5.5 1.5-1.6 2.3-3.4 2.1-5.5z" fill="currentColor"/></g></svg>
        <span class="lbl"><span>Design</span></span>
      </button>
      <button type="button" class="side-btn" id="btnBrain">
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3.6C7.3 2.5 5.5 2.3 4.7 3.4 3.2 3.2 2 4.5 2.3 6 1.2 6.7 1.1 8.5 2.1 9.3 1.9 10.8 3.2 12 4.7 11.8 5.4 12.9 7.2 13.1 8 12.1"/><path d="M8 3.6C8.7 2.5 10.5 2.3 11.3 3.4 12.8 3.2 14 4.5 13.7 6 14.8 6.7 14.9 8.5 13.9 9.3 14.1 10.8 12.8 12 11.3 11.8 10.6 12.9 8.8 13.1 8 12.1"/><path d="M8 3.6v8.5"/><path d="M5.9 5.4c-.9.2-1.4 1-1.2 1.9M6.1 9.3c-.8-.4-1.8-.2-2.3.5"/><path d="M10.1 5.4c.9.2 1.4 1 1.2 1.9M9.9 9.3c.8-.4 1.8-.2 2.3.5"/></g></svg>
        <span class="lbl"><span>Brain</span></span>
      </button>
    </nav>
    <div class="bar-path" id="barPath" aria-live="polite"><span class="bp-dir"><span></span></span><span class="bp-name"></span></div>
    <span class="spacer"></span>
    <nav class="bar-nav" aria-label="Tools">
      <div class="studio-sw" id="studioSw" data-open="0">
        <div class="studio-tray" id="studioTray" aria-hidden="true">
          <div class="studio-scroll" id="studioScroll" role="listbox" aria-label="Studios" data-studio-edged>
            <div class="studio-track" id="studioTrack"></div>
          </div>
          <div class="studio-veil" data-side="left" aria-hidden="true" hidden></div>
          <div class="studio-veil" data-side="right" aria-hidden="true" hidden></div>
        </div>
        <button type="button" class="side-btn bar-studio" id="btnStudios" aria-expanded="false" aria-controls="studioTray" aria-label="Studios: Base Studio">
          <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M6.2 2.5v11M6.2 8h7.8" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>
          <span class="lbl"><span id="studioCurrentLabel">Base Studio</span></span>
        </button>
      </div>
      <button type="button" class="side-btn" id="btnDocs">
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2h6l3 3v9h-9z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M9.5 2v3h3M5.5 8h5M5.5 10.7h3.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <span class="lbl"><span>Docs</span></span>
      </button>
      <button type="button" class="side-btn ytm-nav" id="btnYtMusic" aria-pressed="false" aria-controls="ytmPane" title="YouTube Music">
        <svg class="ytm-ico" width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><circle class="ytm-disc" cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" stroke-width="1.2"/><circle class="ytm-ring" cx="8" cy="8" r="3.4" fill="none" stroke="currentColor" stroke-width="1.1"/><path class="ytm-play" d="M7.15 6.55v2.9L9.6 8z" fill="currentColor"/></svg>
        <span class="lbl"><span>YouTube Music</span></span>
      </button>
      <button type="button" class="side-btn" id="btnManager">
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><rect x="6" y="1.8" width="4" height="3.2" rx="0.9" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="1.8" y="10.8" width="4" height="3.2" rx="0.9" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="10.2" y="10.8" width="4" height="3.2" rx="0.9" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M8 5v2.8M3.8 10.8V7.8h8.4v3" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <span class="lbl"><span>Managers</span></span>
      </button>
      <button type="button" class="side-btn" id="btnIncognito">
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 7.5h12M4.3 7.5l1.1-4h5.2l1.1 4" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="5.2" cy="11.2" r="1.8" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="10.8" cy="11.2" r="1.8" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M7 11.2h2" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>
        <span class="lbl"><span>Incognito</span></span>
      </button>
      <button type="button" class="side-btn" id="btnBrowser">
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.2"/><ellipse cx="8" cy="8" rx="2.5" ry="5.6" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M2.4 8h11.2" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>
        <span class="lbl"><span>Browser</span></span>
      </button>
    </nav>
    <div class="winctl">
      <button class="wc-min" aria-label="Minimize"><svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M2.5 6h7"/></svg></button>
      <button class="wc-max" aria-label="Maximize"><svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="2.4" y="2.4" width="7.2" height="7.2" rx="2"/></svg></button>
      <button class="wc-close" aria-label="Close"><svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg></button>
    </div>
  </header>

  <div class="main">
    <aside class="panel files">
      <div class="files-body">
        <div class="files-scroll">
          <div class="counts" id="counts">Agents active: <b id="countN">0</b></div>
          <nav class="bm" id="bm" aria-label="Agents"></nav>
        </div>
        <section class="chats-pane" id="chatsPane" aria-label="Conversations">
          <div class="chats-top">
            <button type="button" class="ch-new" id="btnFastNewChat">
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>
              <span>New Conversation</span>
            </button>
          </div>
          <div class="chats-head">
            <span class="ch-sec-title">Projects</span>
            <div class="ch-sec-acts">
              <button type="button" class="ch-ico-btn" id="btnChatsFilter" aria-pressed="false" aria-label="Filter conversations" title="Filter conversations">
                <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3"/></svg>
              </button>
              <button type="button" class="ch-ico-btn" id="btnProject" aria-label="New Project" title="New Project">
                <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="M1.5 3.5h4.5l1.5 1.5h7v8.5h-13z"/><path d="M8 7.5v4M6 9.5h4" stroke-linecap="round"/></svg>
              </button>
            </div>
          </div>
          <div class="ch-search-wrap" id="chSearchWrap" hidden>
            <input type="search" class="ch-find" id="chFind" aria-label="Filter conversations" placeholder="Search conversations" autocomplete="off" spellcheck="false">
          </div>
          <div class="chats-scroll" id="chatsScroll">
            <nav class="ch-list" id="chList" aria-label="Projects and conversations"></nav>
          </div>
        </section>
        <section class="plugins-pane" id="pluginsPane" aria-label="Plugins" aria-hidden="true" inert>
          <form class="pl-form" id="plForm" novalidate>
            <div class="pl-field">
              <input class="pl-input" id="plUrl" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="Enter a GitHub link" aria-label="GitHub link">
              <button class="pl-install" id="plInstall" type="submit">Install</button>
            </div>
          </form>
          <div class="pl-mcp-row">
            <button class="pl-mcp" id="plMcp" type="button">Connect MCP</button>
            <button class="pl-mcp pl-api" id="plApi" type="button" disabled>Connect API</button>
          </div>
          <div class="pl-status" id="plStatus" role="status" aria-live="polite"></div>
          <nav class="pl-choose" id="plChoose" aria-label="Plugins in this marketplace" hidden></nav>
          <nav class="pl-list" id="plList" aria-label="Installed plugins"></nav>
          <div class="pl-empty" id="plEmpty" hidden>No plugins or MCP servers</div>
          <a class="pl-topic" href="https://github.com/topics/dsh-plugin" target="_blank" rel="noopener noreferrer">https://github.com/topics/dsh-plugin</a>
        </section>
        <section class="design-pane" id="designPane" aria-label="Designs" aria-hidden="true" inert>
          <div class="ds-top">
            <span class="ds-title">Designs</span>
            <button class="ds-create" id="dsCreate" type="button" title="Make a design of your own with Zen">Create your own</button>
          </div>
          <nav class="ds-list" id="dsList" aria-label="Design library"></nav>
          <div class="ds-empty" id="dsEmpty" hidden>Loading designs…</div>
        </section>
        <section class="ds-comp-board" id="dsCompBoard" aria-label="Components" aria-hidden="true" inert></section>
        <section class="brain-pane" id="brainPane" aria-label="Brain" aria-hidden="true" inert>
          <nav class="bt" id="btTree" aria-label="Projects and brains"></nav>
        </section>
        <section class="trader-left-pane" id="traderLeftPane" aria-label="Trader Sidebar" aria-hidden="true" inert></section>
        <section class="sc-left-pane" id="skillcreatorLeftPane" aria-label="Skillcreator Library" aria-hidden="true" inert></section>
        <section class="content-left-pane" id="contentLeftPane" aria-label="Content Sidebar" aria-hidden="true" inert>
          <div class="content-left-head">
            <button type="button" class="content-new-proj" id="contentNewProjectBtn">
              <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>
              <span>New Project</span>
            </button>
          </div>
          <div class="content-proj-sec" id="contentProjSec">
            <div class="content-proj-search-wrap">
              <svg class="content-proj-search-ico" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="7" cy="7" r="4.6"/><path d="M10.5 10.5 13.8 13.8"/></svg>
              <input type="search" class="content-proj-search" id="contentProjSearch" placeholder="Search projects…" aria-label="Search projects" autocomplete="off" spellcheck="false">
            </div>
            <div class="content-proj-scroll-wrap" id="contentProjScrollWrap">
              <div class="content-proj-list" id="contentProjList" role="listbox" aria-label="Projects"></div>
              <div class="content-proj-fade" aria-hidden="true"></div>
            </div>
          </div>
          <div class="content-tools-sec" id="contentToolsSec" role="group" aria-label="Content workspaces">
            <button type="button" class="content-tool-btn" id="contentToolImage" data-tool="image" aria-pressed="false">
              <span class="content-tool-ico" aria-hidden="true">
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.8" width="12" height="10.4" rx="2.2"/><circle cx="5.6" cy="6.1" r="1.05" fill="currentColor" stroke="none"/><path d="M2.6 11.4 6 8l2.5 2.4 2-1.8 2.9 2.8"/></svg>
              </span>
              <span class="content-tool-lbl">Image</span>
            </button>
            <button type="button" class="content-tool-btn" id="contentTool3d" data-tool="3d-workspace" aria-pressed="false">
              <span class="content-tool-ico" aria-hidden="true">
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2 13.4 5v6L8 14 2.6 11V5z"/><path d="M8 8 13.4 5M8 8 2.6 5M8 8v6"/></svg>
              </span>
              <span class="content-tool-lbl">3D Workspace</span>
            </button>
            <button type="button" class="content-tool-btn" id="contentToolScript" data-tool="script" aria-pressed="false">
              <span class="content-tool-ico" aria-hidden="true">
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.2h5.4l2.8 2.8v8.8H4z"/><path d="M9.4 2.2V5h2.8M5.8 7.8h4.4M5.8 10.4h3.2"/></svg>
              </span>
              <span class="content-tool-lbl">Script</span>
            </button>
          </div>
          <div class="content-att-sec" id="contentAttSec">
            <div class="content-att-box" id="contentAttBox" aria-label="Project attachments">
              <div class="content-att-head">
                <span class="content-att-label">Attachments</span>
                <div class="content-att-acts">
                  <button type="button" class="content-att-add" id="contentAttAddGroupBtn" aria-label="New group" title="New group">
                    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8l1.4 1.5h4.8A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z"/><path d="M8 7v3.6M6.2 8.8h3.6"/></svg>
                  </button>
                  <button type="button" class="content-att-add" id="contentAttAddBtn" aria-label="Add attachment" title="Add file">
                    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>
                  </button>
                </div>
              </div>
              <input type="file" id="contentAttInput" hidden multiple accept="image/*,video/*,.txt,.md,text/plain,text/markdown">
              <div class="content-att-scroll-wrap" id="contentAttScrollWrap">
                <div class="content-att-fade-top" aria-hidden="true"></div>
                <div class="content-att-grid" id="contentAttGrid"></div>
                <div class="content-att-fade" aria-hidden="true"></div>
              </div>
            </div>
          </div>
        </section>
      </div>
      <div class="files-foot">
        <button type="button" class="disp-btn" id="btnAgents" aria-pressed="false"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="3.1" r="1.7"/><circle cx="3.2" cy="12.2" r="1.7"/><circle cx="12.8" cy="12.2" r="1.7"/><path d="M7.1 4.5 4 10.5M8.9 4.5 12 10.5M4.9 12.2h6.2"/></svg><span>Display Agents</span></button>
        <div class="foot-btns">
          <button class="theme-btn upd-btn" id="btnUpdate" aria-label="Zenith is up to date" title="Zenith is up to date"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M13.2 8A5.2 5.2 0 1 1 11.6 4.3"/><path d="M11.9 1.6v2.9H9"/></svg><svg class="upd-ring" width="30" height="30" viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="13" pathLength="100"/></svg><i class="upd-dot"></i></button>
          <button class="theme-btn" id="theme" aria-label="Toggle theme"><svg width="15" height="15" viewBox="0 0 12 12"><circle cx="6" cy="6" r="5.5" fill="none" stroke="currentColor"/><path d="M6 .5a5.5 5.5 0 0 1 0 11z" fill="currentColor"/></svg></button>
          <button class="theme-btn" id="btnSettings" aria-label="Settings"><svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M2.5 4h11M2.5 8h11M2.5 12h11"/></svg></button>
        </div>
      </div>
    </aside>

    <button type="button" class="files-edge-tab" id="btnCollapseFiles" aria-label="Collapse left panel" aria-expanded="true" title="Collapse sidebar">
      <svg class="files-edge-ear" width="18" height="96" viewBox="0 0 18 96" aria-hidden="true" preserveAspectRatio="none">
        <path d="M0 0 H1 C1 20 17 30 17 48 C17 66 1 76 1 96 H0 Z"/>
      </svg>
      <svg class="files-edge-chev" width="10" height="10" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M7.5 2.5L4 6l3.5 3.5"/>
      </svg>
    </button>

    <section class="stage" id="stage">
      <canvas id="glv" aria-hidden="true"></canvas>
      <canvas id="cv"></canvas>
      <div class="agent-orb" id="agentOrb" aria-hidden="true" hidden>
        <canvas></canvas>
      </div>
      <div class="gv" id="gv" hidden></div>
      <div class="toasts" id="toasts" role="status" aria-live="polite"></div>
    </section>

    <section class="browser-pane" id="browserPane" aria-label="Browser" aria-hidden="true" inert>
      <div class="bw-head">
        <div class="bw-tabs" id="bwTabs" role="tablist" aria-label="Browser tabs"></div>
        <button type="button" class="bw-btn bw-add" id="bwAdd" aria-label="New tab" title="New tab">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>
        </button>
      </div>
      <div class="bw-bar">
        <button type="button" class="bw-btn" id="bwBack" aria-label="Back" disabled>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M9.8 3.5 5.3 8l4.5 4.5"/></svg>
        </button>
        <button type="button" class="bw-btn" id="bwFwd" aria-label="Forward" disabled>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M6.2 3.5 10.7 8l-4.5 4.5"/></svg>
        </button>
        <button type="button" class="bw-btn" id="bwReload" aria-label="Reload">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8a5 5 0 1 1-1.5-3.5"/><path d="M11.8 1.9v2.8H9"/></svg>
        </button>
        <form class="bw-omnibox" id="bwForm" autocomplete="off">
          <span class="bw-site-ico" aria-hidden="true">
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2"><circle cx="8" cy="8" r="5.4"/><ellipse cx="8" cy="8" rx="2.3" ry="5.4"/><path d="M2.6 8h10.8" stroke-linecap="round"/></svg>
          </span>
          <input class="bw-url" id="bwUrl" type="text" placeholder="Search or enter URL or file.html" aria-label="Address" spellcheck="false">
          <span class="bw-ai" id="bwAi" hidden><i class="tl-pulse"></i><span>Agent</span></span>
        </form>
        <button type="button" class="bw-btn bw-close-all" id="bwClose" aria-label="Close browser" title="Close browser">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>
        </button>
      </div>
      <div class="bw-view" id="browserView"></div>
    </section>

    <section class="managers-pane" id="managersPane" aria-label="Managers" aria-hidden="true" inert></section>

    <section class="ds-preview-pane" id="dsPreviewPane" aria-label="Design Preview Board" aria-hidden="true" inert></section>

    <section class="trader-mid-pane" id="traderMidPane" aria-label="Trader Workspace" aria-hidden="true" inert></section>
    <section class="sc-mid-pane" id="skillcreatorMidPane" aria-label="Skillcreator Workspace" aria-hidden="true" inert></section>
    <section class="content-mid-pane" id="contentMidPane" aria-label="Content Workspace" aria-hidden="true" inert></section>

    <section class="ytm-pane" id="ytmPane" aria-label="YouTube Music" aria-hidden="true" inert>
      <div class="ytm-phone">
        <div class="ytm-top">
          <button type="button" class="ytm-btn" id="ytmBack" aria-label="Back" title="Back" disabled>
            <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M9.8 3.5 5.3 8l4.5 4.5"/></svg>
          </button>
          <button type="button" class="ytm-brand" id="ytmHome" title="YouTube Music home">
            <svg class="ytm-logo" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9.2" fill="rgb(255,0,51)"/><circle cx="10" cy="10" r="5" fill="none" stroke="white" stroke-width="1.15"/><path d="M8.55 7.75v4.5L12.3 10z" fill="white"/></svg>
            <span>YouTube Music</span>
          </button>
          <span class="ytm-shield" id="ytmShield" title="Ad blocker on">
            <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M8 1.8 3 3.7v3.9c0 3 2.1 5.5 5 6.6 2.9-1.1 5-3.6 5-6.6V3.7z"/><path d="M5.9 8.1 7.4 9.6l2.8-3"/></svg>
            <span id="ytmBlocked">0</span>
          </span>
          <button type="button" class="ytm-btn" id="ytmReload" aria-label="Reload" title="Reload">
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8a5 5 0 1 1-1.5-3.5"/><path d="M11.8 1.9v2.8H9"/></svg>
          </button>
        </div>
        <div class="ytm-screen">
          <div class="ytm-splash" aria-hidden="true">
            <svg width="46" height="46" viewBox="0 0 20 20"><circle cx="10" cy="10" r="9.2" fill="rgb(255,0,51)"/><circle cx="10" cy="10" r="5" fill="none" stroke="white" stroke-width="1.15"/><path d="M8.55 7.75v4.5L12.3 10z" fill="white"/></svg>
          </div>
          <div class="ytm-view" id="ytmView"></div>
        </div>
        <div class="ytm-home-ind" aria-hidden="true"><i></i></div>
      </div>
    </section>

    <aside class="panel chat">
      <div class="chat-actions">
        <div class="git-ctl" id="gitCtl">
          <button type="button" class="side-btn git-btn" id="btnGit" aria-haspopup="dialog" aria-expanded="false" aria-controls="gitMenu" title="Review and commit changes">
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="3.5" r="1.6"/><circle cx="5" cy="12.5" r="1.6"/><circle cx="11" cy="7.5" r="1.6"/><path d="M5 5.1v5.8M6.4 4.2l3.3 2.3"/></svg>
            <span class="git-lbl" id="gitBtnLbl">Commit</span>
            <span class="git-badge" id="gitBadge" hidden>0</span>
          </button>
          <div class="git-menu" id="gitMenu" role="dialog" aria-label="Git commit" hidden></div>
        </div>
        <button type="button" class="side-btn" id="btnNewChat"><svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8.6v3.4a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 12V4A1.5 1.5 0 0 1 4 2.5h3.4"/><path d="M11.6 2.1a1.27 1.27 0 0 1 1.8 1.8L8.3 9l-2.3.5.5-2.3z"/></svg><span class="lbl"><span>New chat</span></span></button>
        <div class="wm" id="wm">
          <button type="button" class="side-btn wm-btn" id="btnWorkMode" data-mode="subagents" aria-haspopup="menu" aria-expanded="false" aria-controls="wmMenu" title="AI work mode: who does the work">
            <svg class="wm-ico wm-team" width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="3.1" r="1.7"/><circle cx="3.2" cy="12.2" r="1.7"/><circle cx="12.8" cy="12.2" r="1.7"/><path d="M7.1 4.5 4 10.5M8.9 4.5 12 10.5M4.9 12.2h6.2"/></svg>
            <svg class="wm-ico wm-solo" width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2"><circle cx="8" cy="8" r="4.6"/><circle cx="8" cy="8" r="1.3" fill="currentColor" stroke="none"/></svg>
            <span class="lbl"><span id="wmName">Subagents</span></span>
            <svg class="wm-chev" width="9" height="9" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2.8 4.6 6 7.8l3.2-3.2"/></svg>
          </button>
          <div class="wm-menu" id="wmMenu" role="menu" aria-label="AI work mode" hidden>
            <button type="button" class="wm-opt" role="menuitemradio" data-mode="subagents" aria-checked="true">
              <span class="wm-opt-ico" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="3.1" r="1.7"/><circle cx="3.2" cy="12.2" r="1.7"/><circle cx="12.8" cy="12.2" r="1.7"/><path d="M7.1 4.5 4 10.5M8.9 4.5 12 10.5M4.9 12.2h6.2"/></svg></span>
              <span class="wm-opt-name">Subagents</span>
              <span class="wm-tick" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.4 6.4 4.9 8.9 9.6 3.6"/></svg></span>
            </button>
            <button type="button" class="wm-opt" role="menuitemradio" data-mode="agent" aria-checked="false">
              <span class="wm-opt-ico" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2"><circle cx="8" cy="8" r="4.6"/><circle cx="8" cy="8" r="1.3" fill="currentColor" stroke="none"/></svg></span>
              <span class="wm-opt-name">Agent</span>
              <span class="wm-tick" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.4 6.4 4.9 8.9 9.6 3.6"/></svg></span>
            </button>
            <div class="wm-sep" aria-hidden="true"></div>
            <button type="button" class="wm-brain" id="wmBrain" role="menuitemcheckbox" aria-checked="false">
              <span class="wm-opt-ico" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3.6C7.3 2.5 5.5 2.3 4.7 3.4 3.2 3.2 2 4.5 2.3 6 1.2 6.7 1.1 8.5 2.1 9.3 1.9 10.8 3.2 12 4.7 11.8 5.4 12.9 7.2 13.1 8 12.1"/><path d="M8 3.6C8.7 2.5 10.5 2.3 11.3 3.4 12.8 3.2 14 4.5 13.7 6 14.8 6.7 14.9 8.5 13.9 9.3 14.1 10.8 12.8 12 11.3 11.8 10.6 12.9 8.8 13.1 8 12.1"/><path d="M8 3.6v8.5"/></svg></span>
              <span class="wm-opt-name">Brain</span>
              <span class="wm-switch" aria-hidden="true"><i></i></span>
            </button>
          </div>
        </div>
      </div>
      <div class="chat-stage" id="chatStage" data-empty="1">
        <div class="log" id="log"></div>
        <div class="chat-modes" id="chatModes" role="group" aria-label="Creation format">
          <button type="button" class="cm-btn" data-format="slides" aria-pressed="false" style="--cm:#ff7a1a">
            <span class="cm-ico" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="12.5" rx="3" fill="currentColor" fill-opacity="0.14"/><path d="M9.8 8.6l4.8 2.15-4.8 2.15V8.6z" fill="currentColor" stroke="none"/><path d="M8.5 20h7M12 17v3"/></svg>
            </span>
            <span class="cm-lbl">Slides</span>
          </button>
          <button type="button" class="cm-btn" data-format="website" aria-pressed="false" style="--cm:#22c55e">
            <span class="cm-ico" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3.2" fill="currentColor" fill-opacity="0.12"/><path d="M3 8.8h18"/><rect x="6" y="11.6" width="5.2" height="5.4" rx="1.2" fill="currentColor" fill-opacity="0.28" stroke="none"/><path d="M13.8 12.2h4.2M13.8 15.8h2.8"/></svg>
            </span>
            <span class="cm-lbl">Website</span>
          </button>
          <button type="button" class="cm-btn" data-format="animation" aria-pressed="false" style="--cm:#3b82f6">
            <span class="cm-ico" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17.5C7 17.5 8 6.5 12 6.5s5 11 8 11" opacity="0.45"/><path d="M12 5.2l3.8 3.8-3.8 3.8-3.8-3.8 3.8-3.8z" fill="currentColor" fill-opacity="0.22"/><circle cx="5.2" cy="17.5" r="1.7" fill="currentColor" stroke="none"/><circle cx="18.8" cy="17.5" r="1.7" fill="currentColor" stroke="none"/></svg>
            </span>
            <span class="cm-lbl">Animation</span>
          </button>
          <button type="button" class="cm-btn" data-format="document" aria-pressed="false" style="--cm:#eab308">
            <span class="cm-ico" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 3.5h7.2l4.3 4.3v12.7a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 20.5V5A1.5 1.5 0 0 1 6.5 3.5z" fill="currentColor" fill-opacity="0.12"/><path d="M13.5 3.5v4.5H18"/><path d="M8.5 11.5h7M8.5 15h7M8.5 18.2h4.2"/></svg>
            </span>
            <span class="cm-lbl">Document</span>
          </button>
        </div>
      </div>
      <div class="composer"><div class="pb" id="pb"></div></div>
      <input type="file" id="filePick" multiple hidden>
    </aside>
  </div>
</div>


<div class="ds-peek" id="dsPeek" aria-hidden="true"><img alt=""><div class="ds-peek-meta"></div></div>
"#;

pub const SETTINGS_BODY: &str = r#"
<div class="modal-card" role="dialog" aria-label="Settings">
    <div class="modal-top">
      <div class="tabs" role="tablist" aria-label="Settings">
        <span class="tab-glow" aria-hidden="true"></span>
        <button type="button" class="tab" role="tab" id="tab-general" data-tab="general" aria-controls="panel-general" aria-selected="true">General</button>
        <button type="button" class="tab" role="tab" id="tab-providers" data-tab="providers" aria-controls="panel-providers" aria-selected="false" tabindex="-1">Model Providers</button>
        <button type="button" class="tab" role="tab" id="tab-subagents" data-tab="subagents" aria-controls="panel-subagents" aria-selected="false" tabindex="-1">Subagent use</button>
      </div>
      <button type="button" class="modal-x" data-close aria-label="Close"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg></button>
    </div>
    <div class="tab-panels">
      <section class="tab-panel" id="panel-general" role="tabpanel" aria-labelledby="tab-general" data-panel="general" data-on>
        <div class="set-row"><span class="set-name">Theme</span><div class="seg" role="radiogroup" aria-label="Theme" data-key="zenith-theme"><span class="seg-glow"></span><button type="button" role="radio" data-v="dark">Dark</button><button type="button" role="radio" data-v="light">Light</button></div></div>
        <div class="set-row"><span class="set-name">Access</span><div class="seg" role="radiogroup" aria-label="Access" data-key="zenith-access"><span class="seg-glow"></span><button type="button" role="radio" data-v="turbo">Turbo</button><button type="button" role="radio" data-v="ask">Ask</button></div></div>
        <div class="set-row"><span class="set-name">Retries</span><div class="seg" role="radiogroup" aria-label="Retries" data-key="zenith-retries"><span class="seg-glow"></span><button type="button" role="radio" data-v="0">Off</button><button type="button" role="radio" data-v="3">3</button><button type="button" role="radio" data-v="6">6</button><button type="button" role="radio" data-v="10">10</button></div></div>
        <div class="set-row"><span class="set-name">Retry wait</span><div class="seg" role="radiogroup" aria-label="Retry wait" data-key="zenith-retry-wait"><span class="seg-glow"></span><button type="button" role="radio" data-v="short">Short</button><button type="button" role="radio" data-v="normal">Normal</button><button type="button" role="radio" data-v="long">Long</button></div></div>
        <div class="set-row set-text"><label class="set-name" for="instructions">Custom instructions</label><textarea id="instructions" maxlength="8000" spellcheck="false"></textarea></div>
        <div class="set-row"><span class="set-name">Version</span><span class="set-val" id="appVersion"></span></div>
      </section>
      <section class="tab-panel" id="panel-providers" role="tabpanel" aria-labelledby="tab-providers" data-panel="providers">
        <div class="grp">
          <button type="button" class="grp-head" aria-expanded="false" aria-controls="apiList"><span>API model providers</span><svg class="chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 2.5L8 6l-3.5 3.5"/></svg></button>
          <div class="grp-body" id="apiList"><div class="grp-inner">
            <div class="prov-search" id="provSearchWrap"><input id="provSearch" type="search" placeholder="Search providers" aria-label="Search providers" autocomplete="off" spellcheck="false"></div>
            <div class="prov-list" id="provList"></div>
            <div class="prov-none" id="provNone" hidden>No provider with that name</div>
          </div></div>
        </div>
        <div class="grp">
          <button type="button" class="grp-head" aria-expanded="false" aria-controls="decisionList"><span>Decision model</span><svg class="chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 2.5L8 6l-3.5 3.5"/></svg></button>
          <div class="grp-body" id="decisionList"><div class="grp-inner">
            <div class="prov" data-id="typesafe" data-state="off">
              <div class="prov-row"><i class="prov-dot" aria-hidden="true"></i><span class="prov-name">TypeSafe Jev</span><span class="prov-tag">Decisions</span><button type="button" class="prov-act" aria-expanded="false" aria-label="Connect TypeSafe Jev"><span class="pa pa-connect">Connect</span><span class="pa pa-on">Connected</span><span class="pa pa-off">Disconnect</span></button></div>
              <div class="prov-form"><div class="prov-form-in"><div class="prov-field"><input type="password" class="prov-key" aria-label="TypeSafe API key" autocomplete="off" spellcheck="false" maxlength="512"><button type="button" class="prov-go" aria-label="Connect TypeSafe Jev"><svg class="go-arrow" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6h7M6.5 3l3 3-3 3"/></svg><i class="go-spin" aria-hidden="true"></i></button></div></div></div>
              <div class="prov-use"><span>Agents may ask it</span><button type="button" class="sw" id="decisionUse" role="switch" aria-checked="false" aria-label="Let agents use the decision model"><i aria-hidden="true"></i></button></div>
            </div>
          </div></div>
        </div>
        <div class="grp">
          <button type="button" class="grp-head" aria-expanded="false" aria-controls="subList"><span>Subscription connections</span><svg class="chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 2.5L8 6l-3.5 3.5"/></svg></button>
          <div class="grp-body" id="subList"><div class="grp-inner">
            <div class="cli" data-id="claude-code" data-state="off">
              <div class="prov-row"><i class="prov-dot" aria-hidden="true"></i><span class="prov-name">Claude Code CLI</span><span class="cli-ver"></span><button type="button" class="cli-act" aria-label="Connect Claude Code CLI"><span class="pa ca-connect">Connect</span><span class="pa ca-update">Update</span><i class="go-spin" aria-hidden="true"></i></button></div>
            </div>
            <div class="cli" data-id="codex" data-state="off">
              <div class="prov-row"><i class="prov-dot" aria-hidden="true"></i><span class="prov-name">Codex CLI</span><span class="cli-ver"></span><button type="button" class="cli-act" aria-label="Connect Codex CLI"><span class="pa ca-connect">Connect</span><span class="pa ca-update">Update</span><i class="go-spin" aria-hidden="true"></i></button></div>
            </div>
            <div class="cli" data-id="agy" data-state="off">
              <div class="prov-row"><i class="prov-dot" aria-hidden="true"></i><span class="prov-name">Antigravity CLI</span><span class="cli-ver"></span><button type="button" class="cli-act" aria-label="Connect Antigravity CLI"><span class="pa ca-connect">Connect</span><span class="pa ca-update">Update</span><i class="go-spin" aria-hidden="true"></i></button></div>
            </div>
          </div></div>
        </div>
        <div class="grp">
          <button type="button" class="grp-head" aria-expanded="false" aria-controls="tradeList"><span>Trading accounts</span><svg class="chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 2.5L8 6l-3.5 3.5"/></svg></button>
          <div class="grp-body" id="tradeList"><div class="grp-inner">
            <div class="prov tacct" data-trading="" data-id="alpaca-paper" data-state="off">
              <div class="prov-row"><i class="prov-dot" aria-hidden="true"></i><span class="prov-name">Alpaca</span><span class="prov-tag">Paper</span><button type="button" class="prov-act" aria-expanded="false" aria-label="Connect Alpaca"><span class="pa pa-connect">Connect</span><span class="pa pa-on">Connected</span><span class="pa pa-off">Disconnect</span></button></div>
              <div class="prov-form"><div class="prov-form-in">
                <div class="prov-field"><input type="text" class="prov-key tacct-id" placeholder="Key ID" aria-label="Alpaca paper key ID" autocomplete="off" spellcheck="false" maxlength="128"></div>
                <div class="prov-field"><input type="password" class="prov-key tacct-secret" placeholder="Secret key" aria-label="Alpaca paper secret key" autocomplete="off" spellcheck="false" maxlength="256"><button type="button" class="prov-go" aria-label="Connect Alpaca"><svg class="go-arrow" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6h7M6.5 3l3 3-3 3"/></svg><i class="go-spin" aria-hidden="true"></i></button></div>
                <div class="tacct-err" role="status" aria-live="polite"></div>
              </div></div>
            </div>
          </div></div>
        </div>
        <div class="grp">
          <button type="button" class="grp-head" aria-expanded="false" aria-controls="contentProvList"><span>Content providers</span><svg class="chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 2.5L8 6l-3.5 3.5"/></svg></button>
          <div class="grp-body" id="contentProvList"><div class="grp-inner">
            <div class="prov cprov" data-content-prov="" data-id="fal" data-state="off">
              <div class="prov-row"><i class="prov-dot" aria-hidden="true"></i><span class="prov-name">fal.ai</span><span class="prov-tag">Image &amp; Video</span><button type="button" class="prov-act" aria-expanded="false" aria-label="Connect fal.ai"><span class="pa pa-connect">Connect</span><span class="pa pa-on">Connected</span><span class="pa pa-off">Disconnect</span></button></div>
              <div class="prov-form"><div class="prov-form-in">
                <div class="prov-field"><input type="password" class="prov-key" placeholder="API key" aria-label="fal.ai API key" autocomplete="off" spellcheck="false" maxlength="512"><button type="button" class="prov-go" aria-label="Connect fal.ai"><svg class="go-arrow" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6h7M6.5 3l3 3-3 3"/></svg><i class="go-spin" aria-hidden="true"></i></button></div>
                <div class="cprov-err" role="status" aria-live="polite"></div>
              </div></div>
            </div>
          </div></div>
        </div>
      </section>
      <section class="tab-panel" id="panel-subagents" role="tabpanel" aria-labelledby="tab-subagents" data-panel="subagents"><div class="sa"><nav class="st" id="saTree" aria-label="Models"></nav><div class="sa-pane" id="saPane">
          <div class="tier" data-level="high"><div class="tier-head"><span class="tier-name">High intelligence</span><span class="tag"></span></div><div class="tier-drop" role="list" aria-label="High intelligence"></div></div>
          <div class="tier" data-level="medium"><div class="tier-head"><span class="tier-name">Medium intelligence</span><span class="tag"></span></div><div class="tier-drop" role="list" aria-label="Medium intelligence"></div></div>
          <div class="tier" data-level="low"><div class="tier-head"><span class="tier-name">Low intelligence</span><span class="tag"></span></div><div class="tier-drop" role="list" aria-label="Low intelligence"></div></div>
          <div class="tier tier-notes"><label class="tier-head" for="saNotes"><span class="tier-name">Custom instructions</span></label><textarea id="saNotes" maxlength="4000" spellcheck="false"></textarea></div>
        </div></div></section>
    </div>
  </div>
"#;

pub const NOTE_BODY: &str = r#"<div id="nwRoot"></div>"#;

pub const MDVIEW_BODY: &str = r#"<div id="mvRoot"></div>"#;

pub const NEWTAB_BODY: &str = r#"
<main class="wrap">
    <div class="mark" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2">
        <circle cx="8" cy="8" r="5.6"/>
        <ellipse cx="8" cy="8" rx="2.5" ry="5.6"/>
        <path d="M2.4 8h11.2" stroke-linecap="round"/>
      </svg>
    </div>
    <div class="title">Zenith Browser</div>
    <form class="search" id="f" autocomplete="off">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
        <circle cx="7" cy="7" r="4.4"/><path d="M10.2 10.2 13.6 13.6" stroke-linecap="round"/>
      </svg>
      <input id="q" type="text" placeholder="Search Google or enter URL" spellcheck="false" autofocus>
      <button class="go" type="submit">Go</button>
    </form>
    <nav class="links" aria-label="Quick links">
      <a class="chip" href="https://www.google.com">Google</a>
      <a class="chip" href="https://github.com">GitHub</a>
      <a class="chip" href="https://developer.mozilla.org">MDN Docs</a>
      <a class="chip" href="https://news.ycombinator.com">Hacker News</a>
    </nav>
  </main>
"#;

pub const MASKOT_BODY: &str = r#"
<div class="mk-root" id="mkRoot">
  <div class="mk-orb-zone" id="mkOrbZone">
    <div class="agent-orb mk-orb" id="mkOrb" aria-label="Zenith Maskot — drag to move, scroll to resize, double-click to open Zenith">
      <canvas></canvas>
    </div>
  </div>
  <div class="mk-chat" id="mkChat" data-empty="1">
    <div class="mk-log" id="mkLog" aria-live="polite"></div>
    <form class="mk-bar" id="mkForm" autocomplete="off">
      <input class="mk-input" id="mkInput" type="text" placeholder="Ask Zenith…" spellcheck="false" autocomplete="off">
      <button type="button" class="mk-icon-btn" id="mkNew" title="New chat" aria-label="New chat" hidden>
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg>
      </button>
      <button type="button" class="mk-icon-btn" id="mkOpen" title="Open Zenith" aria-label="Open Zenith">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2.5h4v4M13.5 2.5L7.5 8.5M12.5 9.5v3a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 4 3.5h3"/></svg>
      </button>
      <button type="submit" class="mk-send" id="mkSend" aria-label="Send">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 12.5V3.5M4.5 7L8 3.5 11.5 7"/></svg>
      </button>
    </form>
  </div>
</div>
"#;

pub fn body_for_page(page: &str) -> &'static str {
    match page {
        "index" => INDEX_BODY,
        "settings" => SETTINGS_BODY,
        "note" => NOTE_BODY,
        "mdview" => MDVIEW_BODY,
        "browser-newtab" => NEWTAB_BODY,
        "maskot" => MASKOT_BODY,
        _ => "",
    }
}
