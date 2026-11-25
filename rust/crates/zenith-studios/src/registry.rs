//! Studio registry & capability masks matching `app/studios/registry.cjs`.

use serde::{Deserialize, Serialize};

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
    pub browser: bool,
    pub files: bool,
    pub components_board: bool,
    pub preview_board: bool,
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
    browser: true,
    files: true,
    components_board: false,
    preview_board: false,
};

const DESIGN_CAPABILITIES: StudioCapabilities = StudioCapabilities {
    subagents: false,
    brain: false,
    incognito: false,
    stage_orb: false,
    managers: false,
    browser: false,
    files: false,
    components_board: true,
    preview_board: true,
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
        id: "content",
        name: "Content Studio",
        placeholder: true,
        tagline: "Editorial, scriptwriting & multi-channel publishing studio (coming soon)",
        capabilities: BASE_CAPABILITIES,
    },
    StudioInfo {
        id: "studio3d",
        name: "3D Studio",
        placeholder: true,
        tagline: "Procedural 3D scenes, shaders & spatial viewport (coming soon)",
        capabilities: BASE_CAPABILITIES,
    },
    StudioInfo {
        id: "trader",
        name: "Trader",
        placeholder: true,
        tagline: "Systematic market research, backtests & strategy execution (coming soon)",
        capabilities: BASE_CAPABILITIES,
    },
    StudioInfo {
        id: "automation",
        name: "Automation",
        placeholder: true,
        tagline: "Workflow triggers, schedules & background pipelines (coming soon)",
        capabilities: BASE_CAPABILITIES,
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
