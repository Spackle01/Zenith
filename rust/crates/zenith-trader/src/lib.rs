//! Trader Studio engine (roadmap phase 1).
//!
//! Everything that touches market data or orders lives here, in deterministic Rust:
//!
//! - [`instruments`]: contract specs, CME month codes, expiry and roll dates.
//! - [`calendar`]: CME Globex sessions and the strategy's Europe/Berlin windows (DST-aware).
//! - [`bars`] and [`profile`]: trades → 1m/5m/15m/1h bars with "bar closed" events, footprint
//!   cells (bid/ask volume per price) and daily volume profiles at 1-tick bins.
//! - [`data`]: Databento DBN loaders (plain or zstd), symbol mapping, the per-day history cache,
//!   continuous-contract selection and the bar check against Databento's `ohlcv-1m`.
//! - [`oms`] and [`broker`]: the order state machine, brackets, protection watchdog,
//!   reconciliation, and the `BrokerAdapter` trait every broker implements.
//! - [`paper`]: Zenith Paper, the fill simulator (latency, queue position, stop slippage, fees).
//! - [`audit`]: the hash-chained JSONL audit log.
//! - [`manager`]: break-even at 1/3, lock at 2/3 and the time exit (the trade manager's core).
//! - [`features`] (phase 2): indicators, the zone detector and market memory, FVGs and price levels.
//! - [`rulebook`], [`rules`] and [`risk`] (phase 2): the strategy as data, the setup state machine and the
//!   risk gate that rebuilds and sizes every ticket.
//! - [`replay`]: one time-ordered event loop that runs a stored day through all of the above.
//! - [`rpc`]: the `trader.*` JSON operations that `zenith-backend` exposes to the app.
//!
//! Models never call into this crate directly. The future trading harness reaches it only through
//! typed tools, and the order paths here refuse anything that would widen risk (file 04 of the plan).

pub mod audit;
pub mod bars;
pub mod broker;
pub mod calendar;
pub mod data;
pub mod features;
pub mod instruments;
pub mod manager;
pub mod oms;
pub mod paper;
pub mod profile;
pub mod replay;
pub mod risk;
pub mod rpc;
pub mod rulebook;
pub mod rules;
pub mod synthetic;
pub mod types;

/// Version stamp written into audit logs, caches and replay results.
pub const CODE_VERSION: &str = concat!("zenith-trader/", env!("CARGO_PKG_VERSION"));
