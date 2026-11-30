//! Renderer Studio Registry mirroring `app/renderer/studios/registry.js`.

use serde::Serialize;

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_excessive_bools)]
pub struct StudioCapabilities {
    pub subagents: bool,
    pub brain: bool,
    pub incognito: bool,
    pub stage_orb: bool,
    pub managers: bool,
    pub docs: bool,
    pub browser: bool,
    pub files: bool,
    pub components_board: bool,
    pub preview_board: bool,
    pub design: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct StudioEntry {
    pub id: &'static str,
    pub name: &'static str,
    pub placeholder: bool,
    pub tagline: &'static str,
    pub capabilities: StudioCapabilities,
}

const BASE_CAPS: StudioCapabilities = StudioCapabilities {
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

const DESIGN_CAPS: StudioCapabilities = StudioCapabilities {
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

const TRADER_CAPS: StudioCapabilities = StudioCapabilities {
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

const SKILLCREATOR_CAPS: StudioCapabilities = StudioCapabilities {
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

const CONTENT_CAPS: StudioCapabilities = StudioCapabilities {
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

const STUDIOS: [StudioEntry; 6] = [
    StudioEntry {
        id: "base",
        name: "Base Studio",
        placeholder: false,
        tagline: "Full multi-agent coding, research & orchestration workspace",
        capabilities: BASE_CAPS,
    },
    StudioEntry {
        id: "design",
        name: "Design Studio",
        placeholder: false,
        tagline: "OpenDesign + Claude Design system architect, components & live preview board",
        capabilities: DESIGN_CAPS,
    },
    StudioEntry {
        id: "skillcreator",
        name: "Skillcreator",
        placeholder: false,
        tagline: "Browse, smart-search, preview & scaffold Zenith agent skills",
        capabilities: SKILLCREATOR_CAPS,
    },
    StudioEntry {
        id: "trader",
        name: "Trader",
        placeholder: false,
        tagline: "Empty Trader studio template",
        capabilities: TRADER_CAPS,
    },
    StudioEntry {
        id: "content",
        name: "Content Studio",
        placeholder: false,
        tagline: "Empty Content studio template",
        capabilities: CONTENT_CAPS,
    },
    StudioEntry {
        id: "automation",
        name: "Automation",
        placeholder: true,
        tagline: "Workflow triggers, schedules & background pipelines (coming soon)",
        capabilities: BASE_CAPS,
    },
];

pub fn list() -> &'static [StudioEntry] {
    &STUDIOS
}

pub fn get(id: &str) -> &'static StudioEntry {
    let key = id.trim().to_ascii_lowercase();
    STUDIOS.iter().find(|s| s.id == key).unwrap_or(&STUDIOS[0])
}
