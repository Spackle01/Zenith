//! Content Studio — empty template module separated from Base Studio and Design Studio.
//!
//! Extend this module with Content-specific prompts, tool schemas, and backend logic
//! without coupling to `base`, `design`, `skillcreator`, or `trader`.

use serde_json::Value;

/// Empty template system prompt for Content Studio.
#[must_use]
pub const fn system_prompt() -> &'static str {
    ""
}

/// Empty template tool definitions for Content Studio.
#[must_use]
pub const fn tool_defs() -> Vec<Value> {
    Vec::new()
}

/// Describe a Content Studio tool call (none registered in the empty template).
#[must_use]
pub fn describe(_name: &str, _args: &Value) -> Option<String> {
    None
}

/// Whether a Content Studio tool call is a read-only inspection operation.
#[must_use]
pub fn is_looking(_name: &str, _args: &Value) -> bool {
    false
}

/// Whether a Content Studio tool call may run in parallel.
#[must_use]
pub fn parallel(_name: &str, _args: &Value) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::registry;

    #[test]
    fn content_studio_is_empty_template() {
        let info = registry::get("content");
        assert_eq!(info.id, "content");
        assert_eq!(info.name, "Content Studio");
        assert!(!info.placeholder);
        assert!(!info.capabilities.stage_orb);
        assert!(!info.capabilities.files);
        assert!(!info.capabilities.brain);
        assert!(!info.capabilities.browser);
        assert!(!info.capabilities.incognito);
        assert!(!info.capabilities.managers);
        assert!(!info.capabilities.docs);
        assert!(!info.capabilities.subagents);
        assert!(!info.capabilities.design);
        assert!(system_prompt().is_empty());
        assert!(tool_defs().is_empty());
        assert!(describe("read", &serde_json::json!({})).is_none());
        assert!(!is_looking("read", &serde_json::json!({})));
        assert!(!parallel("read", &serde_json::json!({})));
    }
}
