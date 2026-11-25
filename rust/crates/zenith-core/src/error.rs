//! Closed domain error types for `zenith-core` and sibling library crates.

use std::path::PathBuf;
use thiserror::Error;

/// Canonical error enum shared across Zenith core backend operations.
#[derive(Debug, Error)]
#[non_exhaustive]
pub enum ZenithError {
    /// I/O error with operation context and path.
    #[error("failed to {op} at {}", .path.display())]
    Io {
        op: &'static str,
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },

    /// JSON serialization or deserialization failure.
    #[error("JSON error during {context}: {source}")]
    Json {
        context: &'static str,
        #[source]
        source: serde_json::Error,
    },

    /// Path escapes sandboxed workspace or extra root bounds.
    #[error("path `{path}` is outside allowed workspace bounds")]
    PathOutsideBounds { path: String },

    /// Malformed or rejected input argument from IPC or tool call.
    #[error("{0}")]
    InvalidInput(String),

    /// Regular expression pattern failed to compile.
    #[error("invalid regular expression: {0}")]
    InvalidRegex(#[from] regex::Error),

    /// Patch parse or application failure.
    #[error("{0}")]
    Patch(String),
}

/// Library result alias using [`ZenithError`].
pub type Result<T> = std::result::Result<T, ZenithError>;
