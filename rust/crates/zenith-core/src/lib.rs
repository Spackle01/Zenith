//! Core domain errors, filesystem atomic primitives, text helpers, and secret redaction.

pub mod app_meta;
pub mod attachments;
pub mod error;
pub mod fsutil;
pub mod providers;
pub mod secrets;
pub mod textutil;
pub mod updater;
pub mod vision;

pub use error::{Result, ZenithError};
