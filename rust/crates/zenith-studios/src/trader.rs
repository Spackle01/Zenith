//! Trader Studio — empty template module separated from Base Studio and Design Studio.
//!
//! Extend this module with Trader-specific prompts, tool schemas, and backend logic
//! without coupling to `base` or `design`.

use serde_json::Value;

/// Empty template system prompt for Trader Studio.
#[must_use]
pub const fn system_prompt() -> &'static str {
    ""
}

/// Empty template tool definitions for Trader Studio.
#[must_use]
pub const fn tool_defs() -> Vec<Value> {
    Vec::new()
}

/// Describe a Trader Studio tool call (none registered in the empty template).
#[must_use]
pub fn describe(_name: &str, _args: &Value) -> Option<String> {
    None
}

/// Whether a Trader Studio tool call is a read-only inspection operation.
#[must_use]
pub fn is_looking(_name: &str, _args: &Value) -> bool {
    false
}

/// Whether a Trader Studio tool call may run in parallel.
#[must_use]
pub fn parallel(_name: &str, _args: &Value) -> bool {
    false
}
