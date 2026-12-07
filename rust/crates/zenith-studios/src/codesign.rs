//! Lean Open `CoDesign` Design Studio prompt, tool definitions, and descriptions (`app/studios/design/`).

use crate::codesign_design_md::format_design_md_for_prompt;
use crate::codesign_workspace::list_resources;
use serde_json::{Value, json};
use std::path::Path;
use std::sync::OnceLock;

const LEAN_CORE_SECTIONS: &str = "# Identity & Workflow
You are Zenith Design Studio (Open CoDesign engine). Turn the user's intent into polished, interactive artifacts they can preview, tweak, comment on, and export.
- Capabilities: Jev automatically injects matching skills, brand references, scaffolds, and optional tools (`scaffold`, `tweaks`, `export_artifact`, `decompose_to_ui_kit`, `shell`, `web_search`) per turn. Call `smart_call({ need: \"...\" })` FIRST whenever you need ANY extra tool, skill, or resource (`skill({ name })` remains direct fallback).
- Act on reversible style/layout details; call `ask_user` only for non-inferable choices blocking a materially correct result.
- For existing work, call `inspect_workspace`, read the latest source and `DESIGN.md`, and make minimal coherent edits preserving established tokens and `TWEAK_DEFAULTS`.
- For fresh multi-screen apps, write a runnable vertical slice first, preview it, then complete remaining journeys. Keep `todo_write` current for multi-step work.
- Inspect rendered visual output via `preview` (including up to 16 interaction steps for changed journeys), fix defects, then finish with `done(path)` and a concise 2-3 sentence summary (never dump full code in chat).

# Runtime & Output Rules
- Write workspace files via `write`/`edit`/`apply_patch`. Default entry: `App.jsx` (or standalone `.html` when requested).
- `App.jsx` runs in Zenith's vendored React 18 + Babel host (`React`, `ReactDOM`, `IOSDevice`, `DesignCanvas` are globals). Define `function App()` and end with `ReactDOM.createRoot(document.getElementById('root')).render(<App />);`. No ES `import`/`export`, CDN links, or `<!doctype>`/`<html>`/`<head>`/`<body>` inside `App.jsx`.
- Use real interactive controls (no dead `href=\"#\"`), semantic landmarks, WCAG AA contrast (>=4.5:1 body, >=3:1 large), >=24px tap targets, and credible copy (no hotlinked stock URLs).

# EDITMODE & Tweaks
When live controls help iteration, expose 2-5 consequential tokens near the top of `App.jsx` using exact JSON markers:
```js
const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{\"accentColor\":\"#28665c\",\"density\":1,\"layout\":\"split\"}/*EDITMODE-END*/;
const TWEAK_SCHEMA = /*TWEAK-SCHEMA-BEGIN*/{\"accentColor\":{\"kind\":\"color\"},\"density\":{\"kind\":\"number\",\"min\":0.8,\"max\":1.4,\"step\":0.1},\"layout\":{\"kind\":\"enum\",\"options\":[\"split\",\"stacked\"]}}/*TWEAK-SCHEMA-END*/;
```
Read values inside render (`TWEAK_DEFAULTS.accentColor` or `var(--ocd-tweak-<kebab-key>)`).

# Brand, DESIGN.md, Pins & Kits
- Workspace `DESIGN.md` is project authority. New `DESIGN.md` files require Google DESIGN.md YAML frontmatter (`version: alpha`, `name`, `colors`, `typography`, `rounded`, `spacing`, `components`) + ordered `##` sections; load `smart_call({ need: \"design-system-baton\" })` or `skill({ name: \"design-system-baton\" })` first.
- On `[Comment Pin #N]` feedback, edit ONLY the targeted elements. For UI kit handoff, call `decompose_to_ui_kit` (`ui_kits/<slug>/`).";

fn format_directive(fmt: &str) -> &'static str {
    match fmt.to_ascii_lowercase().as_str() {
        "slides" => "## Mode: SLIDES — Build a 16:9 keyboard/click deck in `App.jsx` (or `slide-16-9` scaffold), verify via `preview`, finish with `done`.",
        "website" => "## Mode: WEBSITE — Build a responsive interactive site in `App.jsx` with `EDITMODE` tweaks, verify desktop+mobile via `preview`, finish with `done`.",
        "document" => "## Mode: DOCUMENT — Author editorial HTML/JSX (or `executive-brief` scaffold) with `@page` print CSS, export PDF via `export_artifact` if asked, finish with `done`.",
        "animation" => "## Mode: INTERACTIVE MOTION — Build deterministic interactive motion respecting `prefers-reduced-motion`, verify via `preview`, finish with `done`.",
        _ => "",
    }
}

/// Compose the lean, cache-stable Design Studio system prompt.
#[must_use]
pub fn system_prompt(
    plan: bool,
    report: bool,
    format: &str,
    model_name: &str,
    workspace_design_md_raw: Option<&str>,
) -> String {
    let mut parts: Vec<String> = Vec::new();
    if plan {
        let intro = if report {
            "Scheduled read-only report mode."
        } else {
            "Zenith Design Studio (read-only planning): call `inspect_workspace`, read existing source/`DESIGN.md`, and call `smart_call({ need })` FIRST for any needed capability/resource (`skill` as fallback) before proposing the plan."
        };
        parts.push(intro.to_string());
    } else {
        parts.push(LEAN_CORE_SECTIONS.to_string());
        let dir = format_directive(format);
        if !dir.is_empty() {
            parts.push(dir.to_string());
        }
        let m = if model_name.trim().is_empty() {
            "the selected model"
        } else {
            model_name.trim()
        };
        parts.push(format!(
            "Running on {m} in Zenith Design Studio. Call `goal_set` before writes, `inspect_workspace` when files exist, `preview` to verify rendered UI, and `done` before concluding."
        ));
    }
    if let Some(dm_raw) = workspace_design_md_raw
        && !dm_raw.trim().is_empty()
    {
        parts.push(format!(
            "# Active Workspace DESIGN.md (Project Authority)\n\n{}",
            format_design_md_for_prompt(dm_raw)
        ));
    }
    parts.join("\n\n")
}

/// Format an explicit resource manifest string (used on demand rather than stuffed in every system prompt).
#[must_use]
pub fn resource_manifest(templates_dir: &Path) -> String {
    let res = list_resources(templates_dir);
    let ids = |key: &str| -> Vec<String> {
        res.get(key)
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(|v| {
                        v.as_str()
                            .or_else(|| v.get("id").and_then(Value::as_str))
                            .or_else(|| v.get("slug").and_then(Value::as_str))
                            .map(String::from)
                    })
                    .collect()
            })
            .unwrap_or_default()
    };
    [
        "# Available Open CoDesign Resources (load on demand)".to_string(),
        format!("- Method skills (`skill({{ name }})`): {}", ids("skills").join(", ")),
        format!("- Brand DESIGN.md references (`skill({{ name: \"brand:<slug>\" }})`): {}", ids("brands").join(", ")),
        format!("- Concrete scaffolds (`scaffold({{ kind, destPath }})`): {}", ids("scaffolds").join(", ")),
        format!("- JSX pattern snippets (`skill({{ name: \"pattern:<id>\" }})`): {}", ids("patterns").join(", ")),
        format!("- Device frames (`skill({{ name: \"frame:<id>\" }})`): {}", ids("frames").join(", ")),
    ]
    .join("\n")
}

fn raw_defs() -> &'static Value {
    static CELL: OnceLock<Value> = OnceLock::new();
    CELL.get_or_init(|| {
        let defs = json!([
            {
                "name": "inspect_workspace",
                "description": "Inspect the design workspace: entry candidates (App.jsx/index.html), sources, styles, DESIGN.md summary, data, assets, UI kits. Call first when files exist.",
                "parameters": { "type": "object", "properties": {}, "additionalProperties": false }
            },
            {
                "name": "scaffold",
                "description": "Copy an Open CoDesign starter scaffold (frame, shell, deck, report, landing, DESIGN.md) into the workspace, normalizing EDITMODE blocks.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "kind": { "type": "string", "description": "Scaffold key (e.g. saas-sidebar-shell, iphone-16-pro-frame, slide-16-9, design-system, hero)." },
                        "destPath": { "type": "string", "description": "Workspace-relative destination path." }
                    },
                    "required": ["kind", "destPath"],
                    "additionalProperties": false
                }
            },
            {
                "name": "skill",
                "description": "Load a Design Studio method skill, brand:<slug> DESIGN.md, pattern:<id>, or frame:<id>. Deduplicated per session.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "name": { "type": "string", "description": "Skill name, brand:<slug>, pattern:<id>, or frame:<id>." }
                    },
                    "required": ["name"],
                    "additionalProperties": false
                }
            },
            {
                "name": "preview",
                "description": "Render .jsx/.tsx/.html in headless Chromium, check layout/WCAG contrast/a11y, run up to 16 interaction steps, capture vision screenshot, and show on Preview Board.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Workspace-relative artifact path (e.g. App.jsx or index.html)." },
                        "viewport": {
                            "type": "object",
                            "properties": {
                                "width": { "type": "integer", "minimum": 240, "maximum": 2560 },
                                "height": { "type": "integer", "minimum": 240, "maximum": 1600 }
                            },
                            "additionalProperties": false
                        },
                        "steps": {
                            "type": "array",
                            "maxItems": 16,
                            "description": "Up to 16 ordered actions/assertions (click, fill, select, press, assert).",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "action": { "type": "string", "enum": ["click", "fill", "select", "press", "assert"] },
                                    "selector": { "type": "string" },
                                    "value": { "type": "string" },
                                    "key": { "type": "string", "enum": ["Enter", "Escape", "Tab"] },
                                    "visible": { "type": "boolean" },
                                    "text": { "type": "string" }
                                },
                                "required": ["action", "selector"],
                                "additionalProperties": false
                            }
                        }
                    },
                    "required": ["path"],
                    "additionalProperties": false
                }
            },
            {
                "name": "tweaks",
                "description": "Read-only scan of /*EDITMODE-BEGIN*/ and /*TWEAK-SCHEMA-BEGIN*/ declarations across workspace files.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Optional workspace-relative file; omit to scan workspace sources." }
                    },
                    "additionalProperties": false
                }
            },
            {
                "name": "decompose_to_ui_kit",
                "description": "Emit a reusable componentized UI Kit bundle under ui_kits/<slug>/ (index.html, components/*.tsx, tokens.css, manifest.json, README.md).",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "slug": { "type": "string", "description": "Kebab-case slug for ui_kits/<slug>/." },
                        "indexHtml": { "type": "string", "description": "Showcase HTML." },
                        "components": {
                            "type": "array",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "name": { "type": "string" },
                                    "filename": { "type": "string" },
                                    "source": { "type": "string" },
                                    "propsSummary": { "type": "string" }
                                },
                                "required": ["name", "filename", "source"],
                                "additionalProperties": false
                            }
                        },
                        "tokens": {
                            "type": "array",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "name": { "type": "string" },
                                    "value": { "type": "string" },
                                    "category": { "type": "string", "enum": ["color", "spacing", "typography", "radius", "shadow"] }
                                },
                                "required": ["name", "value", "category"],
                                "additionalProperties": false
                            }
                        },
                        "readmeNotes": { "type": "string" }
                    },
                    "required": ["slug", "indexHtml", "components", "tokens"],
                    "additionalProperties": false
                }
            },
            {
                "name": "done",
                "description": "Final validation (static JSX/HTML/DESIGN.md lint + headless Chromium check) and live Preview Board open. Fix any reported errors and re-run.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Workspace-relative entry path (defaults to App.jsx or index.html)." },
                        "summary": { "type": "string", "description": "Short summary of completed design." }
                    },
                    "additionalProperties": false
                }
            },
            {
                "name": "export_artifact",
                "description": "Export a workspace artifact to html, pdf, png, zip, or markdown.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Source artifact path (e.g. App.jsx)." },
                        "format": { "type": "string", "enum": ["html", "pdf", "png", "zip", "markdown"] },
                        "outPath": { "type": "string", "description": "Optional workspace-relative output path." }
                    },
                    "required": ["path", "format"],
                    "additionalProperties": false
                }
            }
        ]);
        let arr = defs.as_array().cloned().unwrap_or_default();
        let by_name = |names: &[&str]| -> Vec<Value> {
            arr.iter()
                .filter(|d| names.contains(&d["name"].as_str().unwrap_or("")))
                .cloned()
                .collect()
        };
        json!({
            "defs": arr,
            "coreDefs": by_name(&["inspect_workspace", "skill", "preview", "done"]),
            "planDefs": by_name(&["inspect_workspace", "skill", "tweaks"]),
            "groups": {
                "scaffold": by_name(&["scaffold"]),
                "tweaks": by_name(&["tweaks"]),
                "ui_kit": by_name(&["decompose_to_ui_kit"]),
                "export": by_name(&["export_artifact"]),
            }
        })
    })
}

/// Return Open `CoDesign` tool schemas (`defs`, `coreDefs`, `planDefs`, `groups`).
#[must_use]
pub fn tool_defs() -> Value {
    raw_defs().clone()
}

/// Describe an Open `CoDesign` tool call in one line.
#[must_use]
pub fn describe(name: &str, args: &Value) -> Option<String> {
    let s = |k: &str| args.get(k).and_then(Value::as_str).unwrap_or("");
    match name {
        "inspect_workspace" => Some("Inspected design workspace".to_string()),
        "scaffold" => Some(
            format!("Scaffolded {} -> {}", s("kind"), s("destPath"))
                .trim()
                .to_string(),
        ),
        "skill" => Some(format!("Loaded design skill {}", s("name")).trim().to_string()),
        "preview" => {
            let p = if s("path").is_empty() { "artifact" } else { s("path") };
            let steps = args
                .get("steps")
                .and_then(Value::as_array)
                .map_or(0, Vec::len);
            if steps > 0 {
                Some(format!("Previewed {p} ({steps} steps)"))
            } else {
                Some(format!("Previewed {p}"))
            }
        }
        "tweaks" => {
            let p = s("path");
            Some(if p.is_empty() {
                "Checked EDITMODE tweaks".to_string()
            } else {
                format!("Checked EDITMODE tweaks in {p}")
            })
        }
        "decompose_to_ui_kit" => Some(format!("Decomposed UI kit {}", s("slug")).trim().to_string()),
        "done" => {
            let p = if s("path").is_empty() { "design artifact" } else { s("path") };
            Some(format!("Verified {p}"))
        }
        "export_artifact" => {
            let p = if s("path").is_empty() { "artifact" } else { s("path") };
            let fmt = if s("format").is_empty() { "html" } else { s("format") }.to_ascii_uppercase();
            Some(format!("Exported {p} as {fmt}"))
        }
        "design_save" => Some(format!("Saved custom design {}", s("name")).trim().to_string()),
        _ => None,
    }
}

/// Whether an Open `CoDesign` tool call is read-only / safe to parallelize.
#[must_use]
pub fn is_looking(name: &str, _args: &Value) -> bool {
    matches!(
        name,
        "inspect_workspace" | "skill" | "tweaks" | "smart_call"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codesign_prompt_and_defs_are_lean_and_complete() {
        let p = system_prompt(false, false, "website", "gpt-5", None);
        assert!(p.contains("Zenith Design Studio"));
        assert!(p.contains("smart_call"));
        assert!(!p.contains("Available Open CoDesign Resources"));

        let td = tool_defs();
        assert_eq!(td["defs"].as_array().map(Vec::len), Some(8));
        assert_eq!(td["coreDefs"].as_array().map(Vec::len), Some(4));
        assert!(is_looking("smart_call", &json!({})));
        assert!(!is_looking("preview", &json!({})));
    }
}
