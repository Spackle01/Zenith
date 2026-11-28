//! Zenith Plugin Engine: Claude Code plugin/marketplace loader, GitHub repository validation,
//! tree inspection, and hook identity/verdict judging matching `app/plugin-*.cjs` and `app/hooks.cjs`.

pub mod approval;
pub mod claude;
pub mod hooks;
pub mod inspect;
pub mod llm;
pub mod native_assets;
pub mod runtime_helpers;
pub mod store;
