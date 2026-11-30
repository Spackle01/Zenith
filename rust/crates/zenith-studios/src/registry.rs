//! Studio registry & capability masks matching `app/studios/registry.cjs`.

use serde::{Deserialize, Serialize};

fn default_true() -> bool {
    true
}

/// Studio UI & harness capability flags.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_excessive_bools)]
pub struct StudioCapabilities {
    pub subagents: bool,
    pub brain: bool,
    pub incognito: bool,
    pub stage_orb: bool,
    pub managers: bool,
    #[serde(default = "default_true")]
    pub docs: bool,
    pub browser: bool,
    pub files: bool,
    pub components_board: bool,
    pub preview_board: bool,
    #[serde(default)]
    pub design: bool,
}

/// Studio definition metadata returned to renderer and IPC handlers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StudioInfo {
    pub id: &'static str,
    pub name: &'static str,
    pub placeholder: bool,
    pub tagline: &'static str,
    pub capabilities: StudioCapabilities,
}

const BASE_CAPABILITIES: StudioCapabilities = StudioCapabilities {
    subagents: true,
    brain: true,
    incognito: true,
    stage_orb: true,
    managers: true,
    docs: true,
    browser: true,
    files: true,
    components_board: false,
    preview_board: false,
    design: true,
};

const DESIGN_CAPABILITIES: StudioCapabilities = StudioCapabilities {
    subagents: false,
    brain: false,
    incognito: false,
    stage_orb: false,
    managers: false,
    docs: true,
    browser: false,
    files: false,
    components_board: true,
    preview_board: true,
    design: true,
};

const TRADER_CAPABILITIES: StudioCapabilities = StudioCapabilities {
    subagents: false,
    brain: false,
    incognito: false,
    stage_orb: false,
    managers: false,
    docs: true,
    browser: false,
    files: false,
    components_board: false,
    preview_board: false,
    design: false,
};

const SKILLCREATOR_CAPABILITIES: StudioCapabilities = StudioCapabilities {
    subagents: false,
    brain: false,
    incognito: false,
    stage_orb: false,
    managers: false,
    docs: true,
    browser: false,
    files: false,
    components_board: false,
    preview_board: false,
    design: false,
};

const CONTENT_CAPABILITIES: StudioCapabilities = StudioCapabilities {
    subagents: false,
    brain: false,
    incognito: false,
    stage_orb: false,
    managers: false,
    docs: false,
    browser: false,
    files: false,
    components_board: false,
    preview_board: false,
    design: false,
};

const AUTOMATION_CAPABILITIES: StudioCapabilities = StudioCapabilities {
    subagents: false,
    brain: false,
    incognito: false,
    stage_orb: false,
    managers: false,
    docs: true,
    browser: true,
    files: true,
    components_board: false,
    preview_board: false,
    design: false,
};

const STUDIOS: [StudioInfo; 6] = [
    StudioInfo {
        id: "base",
        name: "Base Studio",
        placeholder: false,
        tagline: "Full multi-agent coding, research & orchestration workspace",
        capabilities: BASE_CAPABILITIES,
    },
    StudioInfo {
        id: "design",
        name: "Design Studio",
        placeholder: false,
        tagline: "OpenDesign + Claude Design system architect, components & live preview board",
        capabilities: DESIGN_CAPABILITIES,
    },
    StudioInfo {
        id: "skillcreator",
        name: "Skillcreator",
        placeholder: false,
        tagline: "Browse, smart-search, preview & scaffold Zenith agent skills",
        capabilities: SKILLCREATOR_CAPABILITIES,
    },
    StudioInfo {
        id: "trader",
        name: "Trader",
        placeholder: false,
        tagline: "Empty Trader studio template",
        capabilities: TRADER_CAPABILITIES,
    },
    StudioInfo {
        id: "content",
        name: "Content Studio",
        placeholder: false,
        tagline: "Empty Content studio template",
        capabilities: CONTENT_CAPABILITIES,
    },
    StudioInfo {
        id: "automation",
        name: "Automation",
        placeholder: true,
        tagline: "Workflow triggers, schedules & background pipelines (coming soon)",
        capabilities: AUTOMATION_CAPABILITIES,
    },
];

/// Return ordered studio list.
pub fn list() -> &'static [StudioInfo] {
    &STUDIOS
}

/// Resolve a studio by ID, defaulting cleanly to `base`.
pub fn get(id: &str) -> &'static StudioInfo {
    let key = id.trim().to_ascii_lowercase();
    STUDIOS.iter().find(|s| s.id == key).unwrap_or(&STUDIOS[0])
}
