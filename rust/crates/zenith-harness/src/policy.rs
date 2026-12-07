//! Harness tool unlocking, per-session loop/error-streak guards, and studio tool gating policies.

use serde_json::{Value, json};
use std::collections::{BTreeSet, VecDeque};

const MAX_SIGS: usize = 40;
const GATED_BASE: &[&str] = &["page_check", "page_audit", "skill_save"];
const GATED_DESIGN: &[&str] = &[
    "shell",
    "web_search",
    "web_fetch",
    "image_search",
    "design_list",
    "design_get",
    "design_use",
    "design_save",
    "scaffold",
    "tweaks",
    "decompose_to_ui_kit",
    "export_artifact",
];
const GATED_SKILLCREATOR: &[&str] = &[
    "web_search",
    "web_fetch",
    "github_search",
    "skill_import_github",
    "skill_rename",
    "skill_delete",
];

fn is_web_file_mention(text: &str) -> bool {
    let bytes = text.as_bytes();
    let lower = text.to_ascii_lowercase();
    for ext in [
        ".html", ".htm", ".css", ".jsx", ".tsx", ".vue", ".svelte", ".svg",
    ] {
        let mut idx = 0usize;
        while let Some(pos) = lower[idx..].find(ext) {
            let abs = idx + pos + ext.len();
            let boundary = abs >= bytes.len()
                || !(bytes[abs].is_ascii_alphanumeric() || bytes[abs] == b'_');
            if boundary {
                return true;
            }
            idx = abs;
        }
    }
    false
}

/// Detect newly unlocked tools from a completed tool call (`app/harness/index.cjs` `unlockFrom`).
#[must_use]
pub fn unlock_from(studio: &str, name: &str, args: &Value, result: &Value) -> Vec<String> {
    let mut out = Vec::new();
    let looks = matches!(name, "read" | "list" | "glob" | "grep");
    let writes = matches!(name, "write" | "edit" | "apply_patch");
    if studio == "base" && (looks || writes) {
        let mut text = args.to_string();
        if text.len() > 4000 {
            text.truncate(4000);
        }
        if looks {
            let r_str = match result {
                Value::String(s) => s.clone(),
                other => other.to_string(),
            };
            let snippet: String = r_str.chars().take(8000).collect();
            text.push(' ');
            text.push_str(&snippet);
        }
        if is_web_file_mention(&text) {
            out.push("page_check".to_string());
            out.push("page_audit".to_string());
        }
    } else if matches!(name, "get_skill" | "skill_get" | "skill")
        && result.get("error").is_none()
    {
        let text = match result {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        };
        let candidates = match studio {
            "design" => GATED_DESIGN,
            "skillcreator" => GATED_SKILLCREATOR,
            _ => GATED_BASE,
        };
        for &g in candidates {
            if text.contains(g) {
                out.push(g.to_string());
            }
        }
    }
    out
}

fn args_sig(args: &Value) -> String {
    let s = args.to_string();
    s.chars().take(500).collect()
}

/// Per-session loop & consecutive error guard matching `SwarmEngine` rules.
#[derive(Debug, Clone, Default)]
pub struct SessionGuard {
    sigs: VecDeque<(String, u32)>,
    err_tool: String,
    err_streak: u32,
}

impl SessionGuard {
    fn sig_count(&self, sig: &str) -> u32 {
        self.sigs
            .iter()
            .find(|(k, _)| k == sig)
            .map_or(0, |(_, c)| *c)
    }

    fn bump_sig(&mut self, sig: String) -> u32 {
        if let Some((_, c)) = self.sigs.iter_mut().find(|(k, _)| *k == sig) {
            *c += 1;
            return *c;
        }
        if self.sigs.len() >= MAX_SIGS {
            self.sigs.pop_front();
        }
        self.sigs.push_back((sig, 1));
        1
    }

    /// Pre-call gate: blocks on identical repeat #6+.
    #[must_use]
    pub fn pre_call(&self, agent: &str, name: &str, args: &Value) -> Value {
        if agent != "main" || matches!(name, "job_output" | "team_wait" | "subagent_wait") {
            return json!({ "blocked": false });
        }
        let sig = format!("{name} {}", args_sig(args));
        let prev = self.sig_count(&sig);
        if prev >= 5 {
            return json!({
                "blocked": true,
                "repeat": prev + 1,
                "error": format!(
                    "Circuit breaker: blocked identical repeat #{} of `{name}` with the same arguments. Change your approach, inspect the underlying state, or call `smart_call` to pull another skill/tool.",
                    prev + 1
                ),
            });
        }
        json!({ "blocked": false })
    }

    /// Post-call recorder: emits repeat warnings at 3/5 and error streak hints at 2/4+.
    pub fn post_call(&mut self, agent: &str, name: &str, args: &Value, err_msg: Option<&str>) -> Value {
        let mut notes = Vec::new();
        if agent == "main" && !matches!(name, "job_output" | "team_wait" | "subagent_wait") {
            let sig = format!("{name} {}", args_sig(args));
            let n = self.bump_sig(sig);
            if n == 3 {
                notes.push(format!(
                    "Note from Zenith: third time you have made exactly this call ({name}). If the result is unchanged, try a different diagnostic or approach before repeating it."
                ));
            } else if n >= 5 {
                notes.push(format!(
                    "Note from Zenith (circuit breaker): {n}th identical call to `{name}` with the same arguments. Do NOT repeat this call again; change your approach, inspect the underlying state, or report the blocker."
                ));
            }
        }

        let mut error_suffix = String::new();
        if let Some(err) = err_msg.filter(|s| !s.is_empty()) {
            self.err_streak = if self.err_tool == name {
                self.err_streak + 1
            } else {
                1
            };
            self.err_tool = name.to_string();
            if self.err_streak >= 4 {
                error_suffix = format!(
                    "\n\n[Zenith]: `{name}` has failed {} times in a row. Stop repeating it the same way: re-read the error, check the arguments against the tool's description, and take another route (a smaller write with append: true, a targeted edit, another tool).",
                    self.err_streak
                );
            } else if self.err_streak == 2 {
                error_suffix = format!(
                    "\n\n[Zenith]: `{name}` failed twice in a row. Check the required arguments, or split large content into smaller pieces, before you retry."
                );
            }
            let _ = err;
        } else {
            self.err_tool.clear();
            self.err_streak = 0;
        }

        json!({
            "notes": notes,
            "errorSuffix": error_suffix,
        })
    }
}

/// Compute active tool-group flags across `base`, `design`, and `skillcreator`.
#[must_use]
#[allow(clippy::too_many_lines)]
pub fn studio_tool_policy(params: &Value) -> Value {
    let studio = params
        .get("studio")
        .and_then(Value::as_str)
        .unwrap_or("base");
    let role = params
        .get("role")
        .and_then(Value::as_str)
        .unwrap_or("main");
    let opts = params.get("opts").unwrap_or(&Value::Null);
    let scoped = opts.get("scoped").and_then(Value::as_bool) == Some(true);
    let plan = opts.get("plan").and_then(Value::as_bool) == Some(true);
    let solo = opts.get("solo").and_then(Value::as_bool) == Some(true);
    let portion = opts.get("portion").and_then(Value::as_bool) == Some(true);
    let browser_open = params
        .get("browserOpen")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let mut unlocked: BTreeSet<String> = BTreeSet::new();
    for key in ["unlockedTools", "jevUnlocked"] {
        if let Some(arr) = params.get(key).and_then(Value::as_array) {
            for v in arr {
                if let Some(s) = v.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                    unlocked.insert(s.to_ascii_lowercase());
                }
            }
        }
    }
    if let Some(arr) = opts.get("jevUnlocked").and_then(Value::as_array) {
        for v in arr {
            if let Some(s) = v.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                unlocked.insert(s.to_ascii_lowercase());
            }
        }
    }

    let opt_flag = |k: &str| opts.get(k).and_then(Value::as_bool) == Some(true);
    let has_tool = |t: &str| unlocked.contains(&t.to_ascii_lowercase());
    let has_any = |tools: &[&str]| tools.iter().any(|t| has_tool(t));

    let smart_call = matches!(studio, "base" | "design" | "skillcreator") && !portion;

    match studio {
        "design" => {
            let shell = !scoped || opt_flag("shell") || has_any(&["shell", "job_output", "job_input", "job_kill"]);
            let web = !scoped || opt_flag("web") || has_any(&["web_search", "web_fetch", "image_search"]);
            let design_lib = !scoped || opt_flag("design_lib") || opt_flag("design") || has_any(&["design_list", "design_get", "design_use", "design_save"]);
            let scaffold = !scoped || opt_flag("scaffold") || has_tool("scaffold");
            let tweaks = !scoped || opt_flag("tweaks") || has_tool("tweaks");
            let ui_kit = !scoped || opt_flag("ui_kit") || has_tool("decompose_to_ui_kit");
            let export = !scoped || opt_flag("export") || has_tool("export_artifact");
            json!({
                "studio": "design",
                "smartCall": smart_call,
                "shell": shell && !plan,
                "web": web && !plan,
                "designLib": design_lib,
                "scaffold": scaffold && !plan,
                "tweaks": tweaks || plan,
                "uiKit": ui_kit && !plan,
                "export": export && !plan,
            })
        }
        "skillcreator" => {
            let research = !scoped || opt_flag("research") || has_any(&["web_search", "web_fetch", "github_search"]);
            let github_import = !scoped || opt_flag("github_import") || has_tool("skill_import_github");
            let manage = !scoped || opt_flag("manage") || has_any(&["skill_rename", "skill_delete"]);
            json!({
                "studio": "skillcreator",
                "smartCall": smart_call,
                "research": research,
                "githubImport": github_import && !plan,
                "manage": manage && !plan,
            })
        }
        _ => {
            let web = !scoped || opt_flag("web") || has_any(&["page_check", "page_audit"]);
            let browser = !scoped || opt_flag("browser") || browser_open || has_tool("browser_snapshot");
            let design = !scoped || opt_flag("design") || has_any(&["design_list", "design_get", "design_use", "design_save"]);
            let plugins = !scoped || opt_flag("plugins") || has_any(&["plugin_list", "plugin_read", "plugin_write", "plugin_reload", "connect_mcp"]);
            let managers = !scoped || opt_flag("managers") || has_any(&["manager_list", "manager_get", "manager_save"]);
            let skill_save = !scoped || opt_flag("skills") || opt_flag("skillWriter") || has_tool("skill_save");
            let portions = !scoped || opt_flag("portions") || has_tool("team_portions");
            let decision = opt_flag("decision") || (!plan && has_tool("decision_ask") && opt_flag("hasDecision"));
            json!({
                "studio": "base",
                "role": role,
                "smartCall": smart_call,
                "web": web && !plan,
                "browser": browser && !plan,
                "design": design,
                "plugins": plugins && role == "main" && !plan,
                "managers": managers && role == "main",
                "skillSave": skill_save && !plan,
                "portions": portions && role == "main" && !solo && !plan,
                "decision": decision && !plan,
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unlock_from_detects_web_files_and_skill_mentions() {
        let unlocked = unlock_from("base", "write", &json!({ "path": "index.html" }), &json!("ok"));
        assert!(unlocked.contains(&"page_check".to_string()));
        assert!(unlocked.contains(&"page_audit".to_string()));

        let design_unlocked = unlock_from(
            "design",
            "skill",
            &json!({ "name": "pitch-deck" }),
            &json!("Use export_artifact to write PDF"),
        );
        assert!(design_unlocked.contains(&"export_artifact".to_string()));
    }

    #[test]
    fn session_guard_warns_at_3_and_5_then_blocks_at_6() {
        let mut g = SessionGuard::default();
        let args = json!({ "path": "foo.txt" });
        for step in 1..=5 {
            let pre = g.pre_call("main", "read", &args);
            assert_eq!(pre["blocked"], false, "step {step} should not block");
            let post = g.post_call("main", "read", &args, None);
            let notes = post["notes"].as_array().expect("notes array");
            if step == 3 {
                assert!(notes[0].as_str().unwrap_or("").contains("third time"));
            } else if step == 5 {
                assert!(notes[0].as_str().unwrap_or("").contains("circuit breaker"));
            } else {
                assert_eq!(notes.as_slice(), &[] as &[Value]);
            }
        }
        let blocked = g.pre_call("main", "read", &args);
        assert_eq!(blocked["blocked"], true);
        assert!(blocked["error"].as_str().unwrap_or("").contains("repeat #6"));
    }
}
