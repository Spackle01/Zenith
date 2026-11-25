//! Zenith Swarm orchestration core: Manager Studio state & node-graph compiler,
//! LLM wire adapters & SSE delta reducer, team snapshot persistence, and decision validation.

pub mod decision;
pub mod managers;
pub mod orchestrator;
pub mod team_save;
pub mod wires;
